/**
 * The I/O half of our Sentinel-2 10 m mosaic, shared by the route
 * (api/imagery/s2.js — builds a tile the first time someone looks) and the
 * showcase bake (scripts/build-s2-showcase.mjs — builds chosen places ahead
 * of time). ONE copy of how a tile is read, encoded and kept, so a baked tile
 * is byte-for-byte what the route would have built. The science is the PURE
 * js/s2-mosaic.js; nothing here decides what a pixel is.
 */
import zlib from 'node:zlib';
import { parseTiffIfds, encodePng } from '../../js/glo30.js';
import { buildS2Tile, r2Key, S2_TILE_PX } from '../../js/s2-mosaic.js';
import { fetchWithTimeout } from './responses.js';
import { R2_CONFIGURED, getSignedUrl, putObject, headObject } from './r2-client.js';

// A network error (not an HTTP status) is retried once after a short pause: one dropped
// request out of the ~350 a tile makes otherwise costs the whole tile (measured on the
// first showcase bake: 7 of 412 tiles lost to transient "fetch failed").
async function fetchRetry(url, init) {
    try { return await fetchWithTimeout(url, init); }
    catch { await new Promise((r) => setTimeout(r, 400)); return fetchWithTimeout(url, init); }
}
async function fetchText(url) {
    const r = await fetchRetry(url, { timeoutMs: 15_000 });
    if (!r.ok) throw new Error(`listing HTTP ${r.status}`);
    return r.text();
}
async function fetchRange(url, start, end) {
    const r = await fetchRetry(url, { timeoutMs: 20_000, headers: { Range: `bytes=${start}-${end}` } });
    if (r.status === 404 || r.status === 403) return null;          // S3 says 403 for a missing key without list rights
    if (r.status !== 206 && r.status !== 200) throw new Error(`upstream HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
}

/** An io for js/s2-mosaic.js. One header cache per instance: neighbouring tiles share scenes. */
export function s2Io(cache = new Map(), limit = 400) {
    return {
        fetchText, fetchRange, inflate: (b) => zlib.inflateSync(b), parseTiffIfds,
        get cache() { if (cache.size > limit) cache.clear(); return cache; },
    };
}

/** Build + encode one tile. `storable` is false when any square's read failed (the next try may do better). */
export async function buildEncoded(t, io) {
    const out = await buildS2Tile(t, io);
    const dates = [...new Set(out.looks.map((l) => l.date))].sort();
    const empty = out.coverage <= 0;
    const png = empty ? new Uint8Array(0)
        : encodePng(out.rgba, S2_TILE_PX, S2_TILE_PX, (raw) => zlib.deflateSync(raw, { level: 9 }), { paeth: true, rgbIfOpaque: true });
    return {
        png, empty, looks: dates.join(','), coverage: out.coverage.toFixed(3),
        storable: !out.squares.some((s) => s.failed), squares: out.squares,
    };
}

export { R2_CONFIGURED };

/** The stored tile, or undefined (not stored / R2 off / unreadable). An empty object means "no clear pixels". */
export async function readStored(t) {
    if (!R2_CONFIGURED) return undefined;
    try {
        const r = await fetch(await getSignedUrl(r2Key(t.period, t.z, t.row, t.col), { expiresIn: 300 }), { signal: AbortSignal.timeout(8000) });
        if (!r.ok) return undefined;
        return { bytes: new Uint8Array(await r.arrayBuffer()), looks: r.headers.get('x-amz-meta-looks') || '', coverage: r.headers.get('x-amz-meta-coverage') || '' };
    } catch { return undefined; }
}

/** Is the tile already kept? (HEAD only — the bake skips what is there.) */
export async function isStored(t) {
    if (!R2_CONFIGURED) return false;
    return !!(await headObject(r2Key(t.period, t.z, t.row, t.col)));
}

/**
 * Round-trip one small object BEFORE any building: a bad key, bucket or a
 * token that may not write fails here in seconds, not after hundreds of tiles.
 */
export async function preflight() {
    const key = `imagery/s2/${'_preflight'}.txt`, body = new TextEncoder().encode(new Date().toISOString());
    await putObject(key, body, { contentType: 'text/plain' });
    const h = await headObject(key);
    if (!h || h.size !== body.length) throw new Error('store_preflight_failed: wrote an object and could not read it back');
}

/** Keep a built tile. Throws on a refused write; the caller decides whether that matters. */
export async function store(t, enc) {
    await putObject(r2Key(t.period, t.z, t.row, t.col), enc.png, { contentType: 'image/png', metadata: { looks: enc.looks, coverage: enc.coverage } });
}
