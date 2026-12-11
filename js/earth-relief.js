/**
 * earth-relief.js — EarthView's 16-bit global relief map (SRTM15+, 5′). PURE: no three.js, no DOM.
 *
 * The globe's relief texture `u_topology` was `earth-topology.png`: 2048×1024, EIGHT BITS, 25.14 m a
 * level (MEASURED). This module reads its replacement, baked by scripts/build-earth-relief-srtm15.py
 * from SRTM15+ V2.7 (Tozer et al. 2019): 4320×2160 cells of 5′, each the mean of its 20×20 15″
 * cells with everything below sea level counted as 0, quantised to 1 m.
 *
 * ONE MEANING FOR `u_topology`, TWO RESOLUTIONS. Every consumer reads `u_topology.r × TOPO_M_PER_UNIT`
 * as metres above sea level (EARTH_FRAG's topoGradient, the 3D terrain patch's vertex shader). So
 * this file's metres are divided by that same constant and uploaded as a HALF-FLOAT texture
 * (11-bit mantissa: 4 m steps at 8 km, 0.25 m at 500 m, instead of 25 m everywhere) — the units do
 * not change, only the precision and the texel size. The texel size reaches the shader as
 * `u_topo_texel` (default 1/2048 × 1/1024, the old map, so every page that never calls this keeps
 * its picture bit for bit), and topoGradient rescales its per-texel derivative back to the old
 * 0.176° step so the bump gain downstream keeps its meaning.
 *
 * The decoder is the sea-floor world grid's (`decodeWorld`, js/seafloor/bathy.js) — one format,
 * one reader. Gates: tests/earth-relief.mjs.
 */
import { decodeWorld, worldElevationAt } from './seafloor/bathy.js';
import { TOPO_M_PER_UNIT } from './earth-terrain-patch.js';   // the ONE copy: metres at u_topology = 1 (measured for the 8-bit map)

export { TOPO_M_PER_UNIT };
/** The old map's texel (u, v) — the default of `u_topo_texel`. */
export const TOPO_TEXEL_8BIT = Object.freeze([1 / 2048, 1 / 1024]);

export const RELIEF16 = Object.freeze({
    meta: 'assets/earth/relief16-5m.json',
    bin:  'assets/earth/relief16-5m.bin.gz',
});

/** Decode the baked file into { nx, ny, step, z: Int16Array metres, row 0 = NORTH }. */
export function decodeRelief(meta, u8) {
    if (meta.rows !== 'north-to-south') throw new Error(`relief: unexpected row order ${meta.rows}`);
    return decodeWorld(meta, u8);
}

/** Texture texels (Float32, row 0 = north = v 0 with flipY false) in u_topology units. */
export function reliefTexels(grid, mPerUnit = TOPO_M_PER_UNIT) {
    const out = new Float32Array(grid.nx * grid.ny), k = 1 / mPerUnit;
    for (let i = 0; i < out.length; i++) out[i] = Math.max(0, grid.z[i]) * k;
    return out;
}

/** `u_topo_texel` for a grid. */
export const reliefTexel = (grid) => [1 / grid.nx, 1 / grid.ny];

/** Metres at a point (bilinear; longitude wraps). */
export const reliefAt = (grid, lat, lon) => worldElevationAt(grid, lat, lon);

async function gunzipBytes(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;     // a host that sent Content-Encoding already inflated it
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Fetch + decode. `base` is the page's root ('' on the site). Throws on any failure (caller keeps the 8-bit map). */
export async function loadRelief({ fetchFn = fetch, base = '' } = {}) {
    const rm = await fetchFn(base + RELIEF16.meta);
    if (!rm.ok) throw new Error(`relief meta: HTTP ${rm.status}`);
    const meta = await rm.json();
    const rb = await fetchFn(base + RELIEF16.bin);
    if (!rb.ok) throw new Error(`relief grid: HTTP ${rb.status}`);
    const grid = decodeRelief(meta, await gunzipBytes(await rb.arrayBuffer()));
    return { meta, grid };
}
