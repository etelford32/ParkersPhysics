/**
 * Vercel Edge Function: /api/climalytix/nwp?lat=&lon=[&grid=0p25][&source=gfs|gefs|ecmwf]
 *
 * One site's forecast from OUR OWN archive — the newest GFS run the ingest
 * worker (scripts/climalytix_ingest/gfs.py, on GitHub Actions) wrote to R2 as
 * point tiles (CLIMALYTIX_PLAN.md §17, P-1). This is the first route that
 * serves Climalytix from the data engine instead of a bootstrap API.
 *
 * Per request: the `latest` pointer and the run manifest (cached in the
 * isolate for MANIFEST_TTL_MS), then TWO byte-range GETs on one tile — the
 * 2×2 bilinear stencil (js/climalytix/point-tile.js, the pure half, gated by
 * tests/climalytix-point-tile.mjs against tiles Python wrote).
 *
 * NEVER A 5xx FOR A DEGRADED ANSWER (CLAUDE.md §8): R2 not configured, no run
 * published yet, or a failed tile read is a 200 with `freshness: 'expired'`,
 * `series: null` and `reasons`; an old run is `stale`/`expired` by AGE
 * (`age_seconds` = now − run time, which status.html reads as the ingest lag).
 * Bad input is a 400.
 *
 * `source=gefs` reads the GEFS precipitation archive (scripts/climalytix_ingest/gefs.py:
 * the 31-member mean + five members, 6-hourly to 840 h, 0.5°) through the SAME
 * reader — the precipitation outlook's input. Its freshness limits are its own
 * (point-tile.js RUN_LIMITS: a GEFS 00z run is ~27 h old when it is complete).
 *
 * `source=ecmwf` reads the ECMWF ensemble precipitation archive
 * (scripts/climalytix_ingest/ecmwf.py: the 50-member mean, 6-hourly to 360 h, 0.5°,
 * ECMWF open data CC BY 4.0) — the daily rain outlook's input since it beat GEFS in
 * the 2026-12-21 bake-off.
 */
import { jsonOk, jsonError } from '../_lib/responses.js';
import { R2_CONFIGURED } from '../_lib/r2-archive.js';
import { GRIDS, CACHE_TTL, CACHE_SWR, manifestFor, getRange } from '../_lib/climalytix-r2.js';
import { locate, tileKey, stencilRanges, readStencil, siteBody, parseSite, degradedNwp, NWP_SOURCES } from '../../js/climalytix/point-tile.js';

export const config = { runtime: 'edge' };

export { NWP_ROOT, _resetCache } from '../_lib/climalytix-r2.js';


export default async function handler(req) {
    const url = new URL(req.url);
    const q = parseSite({ lat: url.searchParams.get('lat'), lon: url.searchParams.get('lon') });
    if (q.error) return jsonError('bad_request', q.error, { status: 400 });
    const source = url.searchParams.get('source') || 'gfs';
    const src = NWP_SOURCES[source];
    if (!src) return jsonError('bad_request', 'source must be gfs, gefs or ecmwf', { status: 400 });
    const grid = url.searchParams.get('grid') || src.grid;
    if (!GRIDS.has(grid) || !src.grids.includes(grid)) {
        return jsonError('bad_request', `grid must be one of ${src.grids.join(', ')} for ${source}`, { status: 400 });
    }
    const now = Date.now();
    const degraded = (site, g, reason, t) => degradedNwp(site, g, reason, t, source);
    const short = { maxAge: 120, swr: 0 };
    if (!R2_CONFIGURED) return jsonOk(degraded(q, grid, 'r2_not_configured', now), short);

    let man;
    try {
        man = await manifestFor(grid, now, source);
    } catch (e) {
        return jsonOk(degraded(q, grid, `manifest_read_failed: ${String(e?.message || e).slice(0, 120)}`, now), short);
    }
    if (!man) return jsonOk(degraded(q, grid, 'no_run_published', now), short);

    try {
        const loc = locate(man, q.lat, q.lon);
        const key = tileKey(man, loc.tr, loc.tc);
        const [r1, r2] = stencilRanges(man, loc);
        const [top, bottom] = await Promise.all([getRange(key, r1), getRange(key, r2)]);
        const body = siteBody(man, loc, readStencil(man, loc, top, bottom), { ...q, nowMs: now });
        return jsonOk(body, body.freshness === 'fresh' ? { maxAge: CACHE_TTL, swr: CACHE_SWR } : short);
    } catch (e) {
        return jsonOk(degraded(q, grid, `tile_read_failed: ${String(e?.message || e).slice(0, 120)}`, now), short);
    }
}
