/**
 * Vercel Edge Function: /api/seafloor/tile
 *
 *   GET /api/seafloor/tile              → JSON probe: is the SRTM15+ archive published? (manifest)
 *   GET /api/seafloor/tile?ty=&tx=      → one 1° × 1° tile (gzip bytes; js/seafloor/srtm15-tile.js reads it)
 *
 * The archive is baked into Cloudflare R2 by scripts/build-seafloor-srtm15.py
 * (.github/workflows/seafloor-srtm15.yml). The client names two integers; the key is rebuilt from
 * `tileKey` — there is no passthrough parameter (the api/mars/tiles.js SSRF rule).
 *
 * Every one of the 64 800 tiles exists, so a missing one is an ERROR (502), never "land". The probe
 * never 5xx's: R2 unset or no manifest is 200 + `freshness: 'expired'` + `reasons`, so status.html
 * flags it, and sea-floor.html falls back to ETOPO1 tiles and SAYS so. A tile is archival data under a
 * versioned key: cached immutable for a year.
 */
import { jsonOk, jsonError } from '../_lib/responses.js';
import { R2_CONFIGURED, getSignedUrl } from '../_lib/r2-client.js';
import { getGzText } from '../_lib/r2-archive.js';
import { parseTileQuery, tileKey, MANIFEST_KEY, SCHEMA, VERSION, SOURCE_LABEL } from '../../js/seafloor/srtm15-tile.js';

export const config = { runtime: 'edge' };

const TILE_HEADERS = {
    'Content-Type': 'application/gzip',
    'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'X-Seafloor-Source': `srtm15-${VERSION}`,
};
const short = { maxAge: 60, swr: 60 };

export default async function handler(req) {
    const url = new URL(req.url);
    const q = Object.fromEntries(url.searchParams);
    if (!('ty' in q) && !('tx' in q)) {
        const base = { source: SOURCE_LABEL, schema: SCHEMA, version: VERSION };
        if (!R2_CONFIGURED) return jsonOk({ ...base, published: false, freshness: 'expired', reasons: ['r2_not_configured'] }, short);
        try {
            const text = await getGzText(MANIFEST_KEY);
            if (!text) return jsonOk({ ...base, published: false, freshness: 'expired', reasons: ['no_archive_published'] }, short);
            const man = JSON.parse(text);
            if (man.schema !== SCHEMA) return jsonOk({ ...base, published: false, freshness: 'expired', reasons: [`unknown_schema: ${man.schema}`] }, short);
            return jsonOk({ ...base, published: true, freshness: 'fresh', reasons: [], baked: man.baked, tiles: man.tiles, bytes: man.bytes }, { maxAge: 3600, swr: 3600 });
        } catch (e) {
            return jsonOk({ ...base, published: false, freshness: 'expired', reasons: [`manifest_read_failed: ${String(e?.message || e).slice(0, 120)}`] }, short);
        }
    }
    const t = parseTileQuery(q);
    if (t.error) return jsonError('bad_request', t.error, { status: 400 });
    if (!R2_CONFIGURED) return jsonError('r2_not_configured', 'the sea-floor archive is not configured here', { status: 503, maxAge: 60 });
    try {
        const signed = await getSignedUrl(tileKey(t.ty, t.tx), { expiresIn: 300 });
        const r = await fetch(signed, { signal: AbortSignal.timeout(10_000) });
        if (!r.ok) return jsonError('tile_unavailable', `tile ${t.ty}/${t.tx}: R2 HTTP ${r.status}`, { status: 502, maxAge: 60 });
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return jsonError('tile_unavailable', 'not a gzip object', { status: 502, maxAge: 60 });
        return new Response(bytes, { status: 200, headers: TILE_HEADERS });
    } catch (e) {
        return jsonError('tile_unavailable', String(e?.message || e).slice(0, 120), { status: 502, maxAge: 60 });
    }
}
