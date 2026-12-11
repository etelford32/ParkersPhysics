/**
 * Vercel Edge Function: /api/climalytix/rain-gauges
 *
 * The newest GEFS run's four weekly precipitation totals and weekly normals at every rain
 * gauge (11,659) — the ingest's `gauge-weeks` product (scripts/climalytix_ingest/gauge_weeks.py,
 * named in the run manifest as `products.gaugeWeeks`). EarthView's Rain odds layer turns
 * them into calibrated tercile odds in the browser with js/precip-outlook.js, the same kernel
 * as the Rain odds card. No input: one answer for the whole globe (~280 KB gzipped).
 *
 * NEVER A 5xx FOR A DEGRADED ANSWER: R2 not configured, no run published, a run without the
 * product (one ingested before it existed, or a short dry run), or an unreadable object is a
 * 200 with `freshness: 'expired'`, `gauges: null` and `reasons` (js/earth-rain-model.js
 * `degradedRainGauges`). An old run is graded by AGE with the GEFS limits (point-tile.js
 * RUN_LIMITS.gefs) — the same as /api/climalytix/nwp?source=gefs.
 */
import { jsonOk } from '../_lib/responses.js';
import { R2_CONFIGURED, getGzText } from '../_lib/r2-archive.js';
import { CACHE_TTL, CACHE_SWR, manifestFor } from '../_lib/climalytix-r2.js';
import { runFreshness, NWP_SOURCES } from '../../js/climalytix/point-tile.js';
import { SCHEMA, degradedRainGauges } from '../../js/earth-rain-model.js';

export const config = { runtime: 'edge' };

export default async function handler() {
    const now = Date.now();
    const short = { maxAge: 120, swr: 0 };
    const down = (reason) => jsonOk(degradedRainGauges(reason, now), short);
    if (!R2_CONFIGURED) return down('r2_not_configured');
    let man;
    try {
        man = await manifestFor(NWP_SOURCES.gefs.grid, now, 'gefs');
    } catch (e) {
        return down(`manifest_read_failed: ${String(e?.message || e).slice(0, 120)}`);
    }
    if (!man) return down('no_run_published');
    const key = man.products?.gaugeWeeks;
    if (!key) return down('no_gauge_product');
    let body;
    try {
        const text = await getGzText(key, { timeoutMs: 15_000 });
        if (!text) return down('gauge_product_missing');
        body = JSON.parse(text);
    } catch (e) {
        return down(`gauge_product_read_failed: ${String(e?.message || e).slice(0, 120)}`);
    }
    if (body?.schema !== SCHEMA || body.runMs !== man.runMs) return down('gauge_product_mismatch');
    const out = { ...body, source: 'climalytix-gefs', role: 'archive', ...runFreshness(man.runMs, now, 'gefs') };
    return jsonOk(out, out.freshness === 'fresh' ? { maxAge: CACHE_TTL, swr: CACHE_SWR } : short);
}
