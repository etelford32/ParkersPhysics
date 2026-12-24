/**
 * Vercel Function (Node): /api/mercury/tile
 *
 *   GET /api/mercury/tile                         → JSON capability probe (reads both file headers)
 *   GET /api/mercury/tile?layer=dem|image&ppd=&x=&y=
 *       → one gzip'd tile: heights int16 m 512² (row-differenced, byte-shuffled) or LOI
 *         brightness uint8 256² (0 = no image) — js/mercury/tiles.js encodeTileBody
 *
 * MERCURY_MESSENGER_PLAN.md M2: the close-ups under mercury.html's camera. It range-reads the
 * USGS MESSENGER cloud-optimised GeoTIFFs on USGS Astrogeology's public bucket (headers, the
 * tile tables in 4 KB blocks, then only the compressed tiles the output needs) — all parsing,
 * LZW and assembly live in the PURE js/mercury/cog.js + tiles.js (gated by
 * tests/mercury-tiles.mjs); this file only does I/O.
 *
 * Validated layer / ppd / x / y are the only input; the file URLs are FROZEN in tiles.js
 * (no passthrough). An upstream failure is a 502 with no-store, never a cached hole. Tiles are
 * archival (MESSENGER ended in 2015): immutable at the edge for a year. Node runtime for
 * node:zlib, with the dual-mode default export (the trojans scar: Vercel's Node runtime calls
 * (req, res) and ignores a returned Response).
 */
import zlib from 'node:zlib';
import { CogReader } from '../../js/mercury/cog.js';
import { LAYERS, layerUrl, parseTileQuery, renderTile, encodeTileBody } from '../../js/mercury/tiles.js';
import { fetchWithTimeout, jsonOk, jsonError } from '../_lib/responses.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

const CREDIT = 'NASA / Johns Hopkins APL / Carnegie Institution of Washington; USGS Astrogeology (DEM: Becker et al. 2016)';
const TILE_HEADERS = {
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'X-Mercury-Tile',
};

const rangeFor = (url) => async (start, end) => {
    const r = await fetchWithTimeout(url, { timeoutMs: 15_000, headers: { Range: `bytes=${start}-${end}` } });
    if (r.status !== 206) throw new Error(`upstream HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
};

// One reader per file per warm instance: headers, table blocks and decoded tiles stay cached
// between the tiles of one window.
const _readers = {};
const reader = (layer) => (_readers[layer] ||= new CogReader({ fetchRange: rangeFor(layerUrl(layer)) }));

async function handler(req) {
    const url = new URL(req.url, 'http://localhost');
    const q = Object.fromEntries(url.searchParams);
    if (!['layer', 'ppd', 'x', 'y'].some((k) => k in q)) {
        const layers = {};
        const reasons = [];
        await Promise.all(Object.keys(LAYERS).map(async (layer) => {
            try {
                const t = await new CogReader({ fetchRange: rangeFor(layerUrl(layer)) }).open();
                layers[layer] = { ok: true, levels: t.levels.map((l) => l.width), ppd: t.frame.ppd, tile: t.levels[0].tileW };
            } catch (e) {
                layers[layer] = { ok: false, note: String(e?.message || e).slice(0, 80) };
                reasons.push(`${layer}_unreadable`);
            }
        }));
        return jsonOk({ source: 'asc-pds-services (USGS Astrogeology)', layers, freshness: reasons.length ? 'stale' : 'fresh',
            reasons, credit: CREDIT }, { maxAge: reasons.length ? 300 : 3600, swr: 600 });
    }
    const t = parseTileQuery(q);
    if (t.error) return jsonError('bad_request', t.error, { status: 400 });
    let arr;
    try {
        arr = await renderTile(reader(t.layer), t.layer, t.ppd, t.x, t.y);
    } catch (e) {
        return new Response(JSON.stringify({ error: 'upstream', detail: String(e?.message || e).slice(0, 80) }), {
            status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
        });
    }
    const body = zlib.gzipSync(encodeTileBody(t.layer, arr), { level: 6 });
    return new Response(body, { status: 200, headers: { ...TILE_HEADERS, 'X-Mercury-Tile': `${t.layer} ${t.ppd} ${t.x} ${t.y}` } });
}

export default async function entry(req, res) {
    const response = await handler(req);
    if (res && typeof res.setHeader === 'function' && typeof res.end === 'function') {
        res.statusCode = response.status;
        response.headers.forEach((v, k) => { if (k !== 'content-length') res.setHeader(k, v); });
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
    }
    return response;
}
