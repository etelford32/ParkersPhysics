/**
 * Vercel Function (Node): /api/elevation/glo30
 *
 *   GET /api/elevation/glo30              → JSON capability probe (reads one file header)
 *   GET /api/elevation/glo30?z=&x=&y=     → one Terrarium tile (PNG, RGBA) from Copernicus GLO-30
 *
 * The close-up elevation for EarthView's 3D terrain. It reads the public
 * Copernicus DEM GLO-30 cloud-optimised GeoTIFFs by HTTP RANGE (headers, then
 * only the compressed 1024² tiles the output needs, at the coarsest overview
 * that still out-resolves the output pixel) and writes the SAME Terrarium
 * encoding as /api/climalytix/dem, so js/dem-tiles.js and the sampler in
 * js/climalytix/terrain.js read it unchanged. All the parsing, the predictor,
 * the resampling and the PNG live in the PURE js/glo30.js (gated by
 * tests/glo30.mjs); this file only does I/O.
 *
 * Holes are ALPHA 0 (a pixel in a 1° square GLO-30 has no file for — open sea,
 * withheld areas); a tile with no file under it at all is a 404, which the
 * client treats as a hole and fills from the Terrain Tiles. An upstream
 * failure is a 502 with a short no-store cache, never a cached hole.
 *
 * Validated z/x/y are the only input; every URL is rebuilt from the frozen
 * host (no passthrough). Node runtime for node:zlib, with the dual-mode
 * default export (the trojans scar: Vercel's Node runtime calls (req, res)
 * and ignores a returned Response).
 */
import zlib from 'node:zlib';
import { Glo30Reader, parseGlo30Tile, encodePng, GLO30_ATTRIBUTION, glo30Url } from '../../js/glo30.js';
import { TILE_PX } from '../../js/climalytix/terrain.js';
import { fetchWithTimeout, jsonOk, jsonError } from '../_lib/responses.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

const TILE_HEADERS = {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
};

/** A range of a GLO-30 file: bytes, null for "no such file", throws on anything else. */
async function fetchRange(url, start, end) {
    const r = await fetchWithTimeout(url, { timeoutMs: 15_000, headers: { Range: `bytes=${start}-${end}` } });
    if (r.status === 404) return null;
    if (r.status !== 206) throw new Error(`upstream HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
}

// One reader per warm instance: file headers and decoded tiles stay cached
// between tiles of the same view.
let _reader = null;
const reader = () => (_reader ||= new Glo30Reader({ fetchRange, inflate: (b) => zlib.inflateSync(b) }));

const PROBE = { lat0: 46, lon0: 7 };     // Bernese Alps: a file every GLO-30 release carries

async function handler(req) {
    const url = new URL(req.url, 'http://localhost');
    const hasTile = ['z', 'x', 'y'].some((k) => url.searchParams.has(k));
    if (!hasTile) {
        try {
            const h = await new Glo30Reader({ fetchRange, inflate: (b) => zlib.inflateSync(b) }).head(PROBE.lat0, PROBE.lon0);
            const ok = !!h;
            return jsonOk({
                source: 'copernicus-dem-30m', probe: glo30Url(PROBE.lat0, PROBE.lon0).replace(/^https:\/\//, ''),
                ok, levels: h ? h.levels.map((l) => l.width) : null, raster_type: h ? (h.geo.rasterType === 2 ? 'point' : 'area') : null,
                freshness: ok ? 'fresh' : 'stale', reasons: ok ? [] : ['probe_file_missing'], attribution: GLO30_ATTRIBUTION,
            }, { maxAge: 3600, swr: 600 });
        } catch (e) {
            return jsonOk({ source: 'copernicus-dem-30m', ok: false, freshness: 'stale',
                reasons: ['upstream_error'], note: String(e?.message || e).slice(0, 80), attribution: GLO30_ATTRIBUTION },
            { maxAge: 300, swr: 60 });
        }
    }
    const t = parseGlo30Tile(Object.fromEntries(url.searchParams));
    if (t.error) return jsonError('bad_request', t.error, { status: 400 });
    let out;
    try {
        out = await reader().renderTile(t.z, t.x, t.y);
    } catch (e) {
        return new Response(JSON.stringify({ error: 'upstream', detail: String(e?.message || e).slice(0, 80) }), {
            status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
        });
    }
    if (!out.valid) {
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=86400, s-maxage=2592000', 'Access-Control-Allow-Origin': '*' } });
    }
    const png = encodePng(out.rgba, TILE_PX, TILE_PX, (raw) => zlib.deflateSync(raw, { level: 6 }));
    return new Response(png, { status: 200, headers: { ...TILE_HEADERS, 'X-GLO30-Level': String(out.level), 'X-GLO30-Holes': String(out.holes) } });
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
