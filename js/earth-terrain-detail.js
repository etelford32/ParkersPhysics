/**
 * earth-terrain-detail.js — EarthView's 3D terrain: the slope at TWICE the mesh's resolution,
 * drawn per pixel, so the light on the ground is finer than the triangles it is drawn on.
 * PURE (no DOM, no three.js); `node tests/earth-terrain-detail.mjs`.
 *
 * WHY. Each nested ring (js/earth-terrain-lod.js) is 256 cells across, and its light came from a
 * slope per VERTEX (js/earth-terrain-light.js) interpolated across each triangle — so the shading
 * could resolve nothing smaller than a mesh cell, while the elevation tiles it was read from are
 * already TWICE as fine (planDemZoom picks a tile pixel ≤ half a mesh cell). This module samples
 * each ring's heights on a grid of DETAIL × segs cells (513² for a 256-cell ring) from the SAME
 * tiles the vertices were read from (no extra download), takes Climalytix's own slope on it
 * (`slopeGradient` → `slopeAspect`, one copy), and packs (rise east, rise north, weight) into a
 * half-float RGBA texture the fragment shader reads with LINEAR filtering (DETAIL_GLSL).
 *
 * What it does NOT do: the GEOMETRY is still the mesh (the silhouette and the parallax are the
 * mesh's); cast SHADOWS are still per vertex; and nothing finer than the tile's own pixel exists,
 * so the shading resolution is max(texel, tile pixel) — the readout prints that number.
 *
 * Rings meet without a seam in the light: near a ring's outer edge the geometry morphs to the
 * ring outside it (TERRAIN_VERT's alpha), and the fragment shader blends the slope the same way,
 * reading the PARENT ring's detail texture through `parentUvAffine` — at the edge itself the
 * child draws exactly the parent's slope (gated).
 */
import { tileSampler } from './climalytix/terrain.js';
import { sampleHeights, fillHeights } from './earth-dem-inset.js';
import { slopeGradient } from './earth-terrain-light.js';
import { landcoverSampler, materialSampler, WC_NONE } from './worldcover.js';

/** Detail cells per mesh cell. 2 = the elevation tiles' own pixel (planDemZoom: pixel ≤ ½ cell). */
export const DETAIL = 2;

/** The detail grid's box: the ring's box with `factor` × its cells. */
export function detailBox(box, factor = DETAIL) {
    return { latMin: box.latMin, latMax: box.latMax, lonMin: box.lonMin, lonSpan: box.lonSpan, segs: box.segs * factor };
}

/** Node lat/lons in PATCH order (row 0 = SOUTH, column 0 = WEST), as buildPatchArrays lays out vertices. */
export function gridLatLon(box) {
    const nv = box.segs + 1, out = new Float64Array(nv * nv * 2);
    for (let i = 0; i < nv; i++) {
        const lat = box.latMin + (box.latMax - box.latMin) * (i / box.segs);
        for (let j = 0; j < nv; j++) {
            const k = 2 * (i * nv + j);
            out[k] = lat; out[k + 1] = box.lonMin + box.lonSpan * (j / box.segs);
        }
    }
    return out;
}

/** A getTile for tileSampler over a list of { x, y, data } at one zoom. */
function tileGetter(list) {
    const m = new Map();
    for (const t of list || []) if (t?.data) m.set(`${t.x},${t.y}`, t.data);
    return (z, x, y) => m.get(`${x},${y}`) || null;
}

/**
 * Heights on the detail grid from the ring's own tiles, with the SAME source rule the vertices
 * used (GLO-30 first where it has a file, the Terrain Tiles fill the rest — fillHeights).
 * @param tiles { z, glo: [{x,y,data}]|null, aws: [{x,y,data}]|null }
 */
export function detailHeights(box, tiles, { factor = DETAIL } = {}) {
    const db = detailBox(box, factor), latLon = gridLatLon(db);
    const glo = tiles.glo?.length ? tileSampler(tiles.z, tileGetter(tiles.glo)) : null;
    const aws = tiles.aws?.length ? tileSampler(tiles.z, tileGetter(tiles.aws)) : null;
    let r;
    if (glo) r = fillHeights(latLon, sampleHeights(latLon, glo), aws);
    else if (aws) r = sampleHeights(latLon, aws);
    else { const n = latLon.length / 2; r = { h: new Float32Array(n), w: new Float32Array(n), valid: 0, n }; }
    return { box: db, h: r.h, w: r.w, valid: r.valid, n: r.n, latLon };
}

// ── half floats (the texture's storage; WebGL2 filters half floats linearly everywhere) ─────
const _f32 = new Float32Array(1), _u32 = new Uint32Array(_f32.buffer);
/** IEEE 754 binary16 bits of `v`, round to nearest even (three's DataUtils.toHalfFloat, written out). */
export function toHalf(v) {
    _f32[0] = v;
    const x = _u32[0], sign = (x >>> 16) & 0x8000, e = (x >>> 23) & 0xff;
    let m = x & 0x7fffff;
    if (e === 0xff) return sign | 0x7c00 | (m ? 0x200 : 0);
    let he = e - 127 + 15;
    if (he >= 0x1f) return sign | 0x7c00;
    if (he <= 0) {
        if (he < -10) return sign;
        m |= 0x800000;
        const shift = 14 - he, half = m >>> shift, rem = m & ((1 << shift) - 1), mid = 1 << (shift - 1);
        return sign | (half + (rem > mid || (rem === mid && (half & 1)) ? 1 : 0));
    }
    let hm = m >>> 13;
    const rem = m & 0x1fff;
    if (rem > 0x1000 || (rem === 0x1000 && (hm & 1))) { hm++; if (hm === 0x400) { hm = 0; he++; if (he >= 0x1f) return sign | 0x7c00; } }
    return sign | (he << 10) | hm;
}
/** The value of binary16 bits (for the gate and for reading the texture back). */
export function fromHalf(b) {
    const s = b & 0x8000 ? -1 : 1, e = (b >>> 10) & 0x1f, m = b & 0x3ff;
    if (e === 0) return s * m * 2 ** -24;
    if (e === 0x1f) return m ? NaN : s * Infinity;
    return s * (1 + m / 1024) * 2 ** (e - 15);
}

/**
 * The whole detail pass for one ring: heights → Climalytix slope → RGBA half-float texels
 * (gx, gy, weight, land cover) in patch order (texture row 0 = SOUTH, which is what an un-flipped
 * DataTexture's v = 0 is — the same orientation as aPatchUv).
 */
export function detailTexture(box, tiles, { factor = DETAIL } = {}) {
    const d = detailHeights(box, tiles, { factor });
    const { grad, withSlope } = slopeGradient(d.h, d.w, d.box);
    // ALPHA = the land cover (plan 4.4, js/worldcover.js): wcAlpha(water fraction, coverage) —
    // ≤ 1 the water fraction where WorldCover knows the ground, WC_NONE (2) where it does not
    // (no tiles yet, open sea, or ?landcover=0), so the globe's own mask decides there.
    const n = d.n, tex = new Uint16Array(n * 4), none = toHalf(WC_NONE);
    const lc = tiles.wc?.length ? landcoverSampler(tiles.z, tileGetter(tiles.wc)) : null;
    // The canopy BRDF's inputs (plan 4.4 slice 2): tree and snow/ice fractions, 8-bit, one texel
    // per detail texel (R tree, G snow; B, A unused) — the terrain's ONE material texture.
    const ms = tiles.wc?.length ? materialSampler(tiles.z, tileGetter(tiles.wc)) : null;
    const mat = ms ? new Uint8Array(n * 4) : null;
    let lcKnown = 0, lcWater = 0, lcTree = 0, lcSnow = 0;
    for (let k = 0; k < n; k++) {
        tex[4 * k] = toHalf(grad[3 * k]); tex[4 * k + 1] = toHalf(grad[3 * k + 1]);
        tex[4 * k + 2] = toHalf(grad[3 * k + 2]);
        if (lc) {
            const a = lc(d.latLon[2 * k], d.latLon[2 * k + 1]);
            tex[4 * k + 3] = toHalf(a);
            if (a < 1.5) { lcKnown++; if (a > 0.5) lcWater++; }
        } else tex[4 * k + 3] = none;
        if (ms) {
            const [tr, sn] = ms(d.latLon[2 * k], d.latLon[2 * k + 1]);
            mat[4 * k] = Math.round(tr * 255); mat[4 * k + 1] = Math.round(sn * 255);
            if (tr > 0.5) lcTree++;
            if (sn > 0.5) lcSnow++;
        }
    }
    // The heights themselves go back too: the finest rings' shadows are marched on them
    // (js/earth-terrain-light.js detailHorizon, plan 4.2 slice 3).
    return { tex, size: d.box.segs + 1, cells: d.box.segs, valid: d.valid, n, withSlope, h: d.h, w: d.w, box: d.box,
        mat, landcover: lc ? { known: lcKnown, water: lcWater, tree: lcTree, snow: lcSnow } : null };
}

/**
 * The affine taking a CHILD ring's patch uv to its PARENT's: [sx, sy, ox, oy] with
 * uParent = u·sx + ox, vParent = v·sy + oy. (Rings share one lat/lon lattice, so it is exact.)
 */
export function parentUvAffine(parent, child) {
    const sx = child.lonSpan / parent.lonSpan, sy = (child.latMax - child.latMin) / (parent.latMax - parent.latMin);
    let dLon = child.lonMin - parent.lonMin;
    dLon = ((dLon % 360) + 540) % 360 - 180;        // the same ring across the date line
    return [sx, sy, dLon / parent.lonSpan, (child.latMin - parent.latMin) / (parent.latMax - parent.latMin)];
}

/**
 * The shader's lookup: a node-centred grid of `cells` cells across [0, 1] lives in a texture of
 * cells + 1 texels, so node j sits at the CENTRE of texel j, (j + ½) / (cells + 1). LINEAR
 * filtering between texel centres is then exactly bilinear interpolation between grid nodes.
 * Transliterated and run against the JS by the node gate.
 */
export function detailTexelUv(u, cells) { return (u * cells + 0.5) / (cells + 1); }

export const DETAIL_GLSL = /* glsl */`
vec2 detailTexel(vec2 uv, float cells) { return (uv * cells + 0.5) / (cells + 1.0); }
`;
