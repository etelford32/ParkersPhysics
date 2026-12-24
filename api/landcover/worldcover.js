/**
 * Vercel Function (Node): /api/landcover/worldcover
 *
 *   GET /api/landcover/worldcover              → JSON capability probe (reads one file header)
 *   GET /api/landcover/worldcover?z=&x=&y=     → one Web-Mercator tile (PNG, RGBA) of MATERIAL FRACTIONS
 *
 * What the ground is made of, for EarthView's 3D terrain (plan 4.4): ESA WorldCover
 * v200 (2021, 10 m, CC BY 4.0) read from its public cloud-optimised GeoTIFFs by HTTP
 * RANGE — the header, then only the compressed 1024² tiles the output needs, at the
 * coarsest overview that still puts two source pixels across an output pixel — and
 * written as R water · G snow/ice · B tree · A coverage (js/worldcover.js, PURE,
 * gated by tests/worldcover.mjs; this file only does I/O).
 *
 * A tile with no WorldCover file under it (open ocean) is a 404, which the client
 * treats as "no land cover" — the globe's own water mask decides there. An upstream
 * failure is a 502 with a no-store cache, never a cached hole.
 *
 * Validated z/x/y are the only input; every URL is rebuilt from the frozen host (no
 * passthrough). Node runtime for node:zlib, with the dual-mode default export (the
 * trojans scar: Vercel's Node runtime calls (req, res) and ignores a returned Response).
 */
import zlib from 'node:zlib';
import { WorldCoverReader, parseWcTile, WC_ATTRIBUTION, wcUrl, WC_HEADER_BYTES, parseWorldCover } from '../../js/worldcover.js';
import { encodePng } from '../../js/glo30.js';
import { TILE_PX } from '../../js/climalytix/terrain.js';
import { fetchWithTimeout, jsonOk, jsonError } from '../_lib/responses.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

const TILE_HEADERS = {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
};

/** A range of a WorldCover file: bytes, null for "no such file", throws on anything else. */
async function fetchRange(url, start, end) {
    const r = await fetchWithTimeout(url, { timeoutMs: 15_000, headers: { Range: `bytes=${start}-${end}` } });
    if (r.status === 404 || r.status === 403) return null;      // S3 answers 403 for a missing key on a list-denied prefix
    if (r.status !== 206) throw new Error(`upstream HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
}

let _reader = null;
const reader = () => (_reader ||= new WorldCoverReader({ fetchRange, inflate: (b) => zlib.inflateSync(b) }));

const PROBE = { lat0: 39, lon0: -105 };      // the Front Range: a file the release has always carried

async function handler(req) {
    const url = new URL(req.url, 'http://localhost');
    const hasTile = ['z', 'x', 'y'].some((k) => url.searchParams.has(k));
    if (!hasTile) {
        try {
            const b = await fetchRange(wcUrl(PROBE.lat0, PROBE.lon0), 0, WC_HEADER_BYTES - 1);
            const cog = b ? parseWorldCover(b) : null;
            return jsonOk({
                source: 'esa-worldcover-v200', probe: wcUrl(PROBE.lat0, PROBE.lon0).replace(/^https:\/\//, ''),
                ok: !!cog, levels: cog ? cog.levels.map((l) => l.width) : null,
                raster_type: cog ? (cog.geo.rasterType === 2 ? 'point' : 'area') : null,
                freshness: cog ? 'fresh' : 'stale', reasons: cog ? [] : ['probe_file_missing'], attribution: WC_ATTRIBUTION,
            }, { maxAge: 3600, swr: 600 });
        } catch (e) {
            return jsonOk({ source: 'esa-worldcover-v200', ok: false, freshness: 'stale',
                reasons: ['upstream_error'], note: String(e?.message || e).slice(0, 80), attribution: WC_ATTRIBUTION },
            { maxAge: 300, swr: 60 });
        }
    }
    const t = parseWcTile(Object.fromEntries(url.searchParams));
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
    return new Response(png, { status: 200, headers: { ...TILE_HEADERS, 'X-WorldCover-Level': String(out.level), 'X-WorldCover-Files': String(out.files) } });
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
