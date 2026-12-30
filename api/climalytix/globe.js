/**
 * Vercel Edge Function: /api/climalytix/globe
 *
 *   GET /api/climalytix/globe                        → the newest run's index (variables, leads, sizes)
 *   GET /api/climalytix/globe?run=&var=&lead=&res=   → one whole-globe field (gzip bytes, js/globe-field.js reads it)
 *
 * Our own GFS 0.25° run laid out for a planet instead of a site (scripts/climalytix_ingest/globe.py).
 * EarthView draws its temperature, wind, pressure, rain and forecast cloud from it. OUR ARCHIVE ONLY:
 * nothing stands in for it here. R2 unset, no run, or a run ingested before this layout existed is a
 * 200 with `freshness: 'expired'` and `reasons`; EarthView then draws the 5° frame and says so.
 *
 * A file belongs to one run and never changes, so it is cached for a week. A missing one is a 404 that
 * is not cached for long, never an empty field. No passthrough parameter: the key is rebuilt from
 * validated parts.
 */
import { jsonOk, jsonError } from '../_lib/responses.js';
import { R2_CONFIGURED, getSignedUrl } from '../_lib/r2-client.js';
import { manifestFor } from '../_lib/climalytix-r2.js';
import { runFreshness } from '../../js/climalytix/point-tile.js';
import { parseFileQuery, fileKey, describeRun, degradedRun } from '../../js/globe-field.js';

export const config = { runtime: 'edge' };

const FILE_HEADERS = {
    'Content-Type': 'application/gzip',
    'Cache-Control': 'public, max-age=86400, s-maxage=604800, immutable',
    'Access-Control-Allow-Origin': '*',
};

export default async function handler(req) {
    const q = Object.fromEntries(new URL(req.url).searchParams), now = Date.now();
    if (!('var' in q) && !('lead' in q) && !('run' in q)) {
        const down = (reason) => jsonOk(degradedRun(reason, now), { maxAge: 120, swr: 0 });
        if (!R2_CONFIGURED) return down('r2_not_configured');
        let man;
        try { man = await manifestFor('0p25', now); } catch (e) { return down(`manifest_read_failed: ${String(e?.message || e).slice(0, 120)}`); }
        if (!man) return down('no_run_published');
        const index = describeRun(man);
        if (!index) return down('no_globe_layout');
        // Short: a new run has to be seen within minutes, and the answer is a few KB.
        return jsonOk({ ...index, ...runFreshness(man.runMs, now) }, { maxAge: 600, swr: 600 });
    }
    const f = parseFileQuery(q);
    if (f.error) return jsonError('bad_request', f.error, { status: 400 });
    if (!R2_CONFIGURED) return jsonError('r2_not_configured', 'the forecast archive is not configured here', { status: 503, maxAge: 60 });
    try {
        const r = await fetch(await getSignedUrl(fileKey(f), { expiresIn: 300 }), { signal: AbortSignal.timeout(15_000) });
        if (r.status === 404) return jsonError('not_found', `no ${f.var} at +${f.lead} h in run ${f.run}`, { status: 404, maxAge: 60 });
        if (!r.ok) return jsonError('field_unavailable', `R2 HTTP ${r.status}`, { status: 502, maxAge: 30 });
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return jsonError('field_unavailable', 'not a gzip object', { status: 502, maxAge: 30 });
        return new Response(bytes, { status: 200, headers: FILE_HEADERS });
    } catch (e) {
        return jsonError('field_unavailable', String(e?.message || e).slice(0, 120), { status: 502, maxAge: 30 });
    }
}
