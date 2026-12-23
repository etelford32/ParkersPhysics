/**
 * Node gate for js/earth-terrain-detail.js — EarthView's per-ring detail slope (the light finer
 * than the mesh). Each claim against an independent definition, each with a negative control:
 *
 *   1. half floats: bit for bit three.js's own DataUtils.toHalfFloat over normals, subnormals,
 *      overflow and every rounding tie (a truncating encoder is the control)
 *   2. the shader's texel address puts grid node j at the CENTRE of texel j, so LINEAR filtering
 *      IS bilinear interpolation between nodes (GLSL transliterated; an edge-aligned address —
 *      u·cells / cells — is the control: it is off by up to half a texel)
 *   3. the detail grid reads the SAME heights the mesh's vertices read, at the shared nodes
 *   4. THE POINT: on real-scale synthetic terrain with features smaller than a mesh cell, the
 *      per-pixel slope tracks the true slope far better than the per-vertex slope interpolated
 *      across a triangle (factor 1 — the old picture — is the control)
 *   5. the child→parent uv affine lands on the same lat/lon (a date-line ring included); at a
 *      ring's edge the fragment blend draws exactly the parent's slope
 *   6. source: the lookup is ONE copy (the patch inserts DETAIL_GLSL; EARTH_FRAG defines no second
 *      detailTexel), the detail code is inside the EARTH_TERRAIN_DEM hook only, and the worker's
 *      job is the kernel's function
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    DETAIL, DETAIL_GLSL, detailBox, gridLatLon, detailHeights, detailTexture, toHalf, fromHalf,
    parentUvAffine, detailTexelUv,
} from '../js/earth-terrain-detail.js';
import { DataUtils } from '../js/vendor/three-0.160.0/three.module.js';
import { tileSampler, terrariumEncode, tileLatLon, tileXY, TILE_PX } from '../js/climalytix/terrain.js';
import { sampleHeights } from '../js/earth-dem-inset.js';
import { slopeGradient } from '../js/earth-terrain-light.js';
import { runTerrainJob } from '../js/earth-terrain-worker.js';

let pass = 0;
const ok = (m) => { pass++; console.log('  ✓', m); };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} (±${tol})`);

// ── 1. half floats ─────────────────────────────────────────────────────────
// Reference: the NEAREST binary16 by exhaustive search over every finite half, decoded by
// three.js's own DataUtils.fromHalfFloat, ties to the even code. (three's toHalfFloat TRUNCATES
// the mantissa — it is the control: it disagrees wherever rounding matters.)
{
    const table = [];
    for (let b = 0; b < 0x7c00; b++) table.push(DataUtils.fromHalfFloat(b));
    const nearest = (v) => {
        if (Number.isNaN(v)) return null;
        const a = Math.abs(v), sign = v < 0 || Object.is(v, -0) ? 0x8000 : 0;
        if (a >= 65520) return sign | 0x7c00;
        let lo = 0, hi = table.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (table[m] <= a) lo = m; else hi = m; }
        const dl = a - table[lo], dh = table[hi] - a;
        return sign | (dl < dh ? lo : dh < dl ? hi : (lo % 2 === 0 ? lo : hi));
    };
    const f32 = (v) => Math.fround(v);
    const vals = [0, -0, 1, -1, 0.5, 65504, 65519, 65520, 1e6, -1e6, 6.1e-5, 5.96e-8, 2.98e-8, 1e-9, 3.14159, 0.1, -2.5, Infinity, -Infinity];
    for (let k = 0; k < 20000; k++) vals.push((Math.random() - 0.5) * 10 ** (Math.random() * 12 - 8));
    for (let m = 0; m < 1024; m++) vals.push(1 + (m + 0.5) / 1024, (m + 0.5) * 2 ** -24);
    let bad = 0, badThree = 0;
    for (const v0 of vals) {
        const v = f32(v0), want = nearest(v);
        if (toHalf(v) !== want) bad++;
        if (DataUtils.toHalfFloat(v) !== want) badThree++;
    }
    assert.equal(bad, 0, 'toHalf is the nearest half, ties to even');
    assert.ok(badThree > 1000, `control: a truncating encoder misses (${badThree})`);
    assert.equal(toHalf(NaN) & 0x7c00, 0x7c00); assert.ok(toHalf(NaN) & 0x3ff);
    for (let b = 0; b < 0x7c00; b += 37) assert.equal(fromHalf(b), DataUtils.fromHalfFloat(b));
    ok(`half floats: nearest-even over ${vals.length} values (three's truncating encoder, the control, misses ${badThree})`);
}

// ── 2. the texel address ──────────────────────────────────────────────────
{
    // Transliterate the GLSL (one line) back to JS.
    const m = DETAIL_GLSL.match(/vec2 detailTexel\(vec2 uv, float cells\) \{ return \(uv \* cells \+ 0\.5\) \/ \(cells \+ 1\.0\); \}/);
    assert.ok(m, 'DETAIL_GLSL is the documented one-liner');
    const glsl = (u, cells) => (u * cells + 0.5) / (cells + 1.0);
    // LINEAR filtering on a 1-D texture of `cells + 1` texels: value at texture coordinate t.
    const linear = (tex, t) => {
        const x = t * tex.length - 0.5, i = Math.max(0, Math.min(tex.length - 2, Math.floor(x))), f = Math.max(0, Math.min(1, x - i));
        return tex[i] * (1 - f) + tex[i + 1] * f;
    };
    const cells = 512, nodes = Array.from({ length: cells + 1 }, (_, j) => Math.sin(j * 0.37) * 100 + j);
    let worst = 0, worstCtl = 0;
    for (let s = 0; s <= 4 * cells; s++) {
        const u = s / (4 * cells), x = u * cells, j = Math.min(cells - 1, Math.floor(x)), f = x - j;
        const truth = nodes[j] * (1 - f) + nodes[j + 1] * f;
        assert.equal(glsl(u, cells), detailTexelUv(u, cells));
        worst = Math.max(worst, Math.abs(linear(nodes, glsl(u, cells)) - truth));
        worstCtl = Math.max(worstCtl, Math.abs(linear(nodes, u) - truth));
    }
    assert.ok(worst < 1e-9, `node-centred address is exact bilinear (${worst})`);
    assert.ok(worstCtl > 10, `control: edge-aligned address is off (${worstCtl.toFixed(1)})`);
    ok(`texel address: exact bilinear between nodes (${worst.toExponential(1)}); edge-aligned control off by ${worstCtl.toFixed(1)}`);
}

// ── synthetic real-scale terrain on Terrarium tiles ─────────────────────────
// A box ~11 km across at 46.5°N on z = 13 tiles (a tile pixel ≈ 19 m); a 64-cell ring there has
// ~43 m cells, so a tile pixel ≈ ½ a cell — what planDemZoom picks for a real ring.
const Z = 13, BOX = { latMin: 46.50, latMax: 46.60, lonMin: 8.00, lonSpan: 0.10 * 1.4544, segs: 64 };
const M_LAT = 111_195;                                        // m per degree of latitude (Climalytix's)
/** Ridges `L` mesh cells apart, north–south and east–west. */
function terrain(L) {
    const la = L * (BOX.latMax - BOX.latMin) / BOX.segs, lo = L * 0.87 * BOX.lonSpan / BOX.segs;
    return {
        H: (lat, lon) => 1500 + 40 * Math.sin(2 * Math.PI * lat / la) + 25 * Math.cos(2 * Math.PI * lon / lo),
        grad: (lat, lon) => [
            -25 * 2 * Math.PI / lo * Math.sin(2 * Math.PI * lon / lo) / (M_LAT * Math.cos(lat * Math.PI / 180)),
            40 * 2 * Math.PI / la * Math.cos(2 * Math.PI * lat / la) / M_LAT,
        ],
    };
}
function makeTiles(box, H) {
    const a = tileXY(box.latMax + 0.01, box.lonMin - 0.01, Z), b = tileXY(box.latMin - 0.01, box.lonMin + box.lonSpan + 0.01, Z);
    const out = [];
    for (let x = Math.floor(a.x); x <= Math.floor(b.x); x++) for (let y = Math.floor(a.y); y <= Math.floor(b.y); y++) {
        const data = new Uint8ClampedArray(TILE_PX * TILE_PX * 4);
        for (let py = 0; py < TILE_PX; py++) for (let px = 0; px < TILE_PX; px++) {
            const { lat, lon } = tileLatLon(x + (px + 0.5) / TILE_PX, y + (py + 0.5) / TILE_PX, Z);
            const [r, g, bb] = terrariumEncode(H(lat, lon)), o = 4 * (py * TILE_PX + px);
            data[o] = r; data[o + 1] = g; data[o + 2] = bb; data[o + 3] = 255;
        }
        out.push({ x, y, data });
    }
    return out;
}
const T3 = terrain(3);
const TILES = { z: Z, glo: null, aws: makeTiles(BOX, T3.H) };

// ── 3. the shared nodes read the vertices' own heights ─────────────────────
{
    const d = detailHeights(BOX, TILES);
    assert.equal(d.box.segs, BOX.segs * DETAIL);
    const vLatLon = gridLatLon(BOX);
    const get = new Map(TILES.aws.map((t) => [`${t.x},${t.y}`, t.data]));
    const v = sampleHeights(vLatLon, tileSampler(Z, (z, x, y) => get.get(`${x},${y}`) || null));
    assert.equal(v.valid, v.n);
    const nv = BOX.segs + 1, nd = d.box.segs + 1;
    let worst = 0;
    for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) worst = Math.max(worst, Math.abs(v.h[i * nv + j] - d.h[(DETAIL * i) * nd + DETAIL * j]));
    assert.ok(worst < 1e-3, `shared nodes equal (${worst})`);
    // and the vertex grid IS the patch's buildPatchArrays order (row 0 south, column 0 west)
    assert.equal(vLatLon[0], BOX.latMin); assert.equal(vLatLon[1], BOX.lonMin);
    near(vLatLon[2 * (nv * nv - 1)], BOX.latMax, 1e-12, 'last node is NE');
    ok(`detail grid reads the vertices' own heights at every shared node (worst ${worst.toExponential(1)} m)`);
}

// ── 4. the light resolves finer than the mesh ──────────────────────────────
// Slope error per pixel against the analytic slope, as a share of the slope signal: the shipped
// detail texture vs the per-vertex slope interpolated across the cell (factor 1 — what the mesh
// carried before; the control). Ridges 2 cells apart are invisible to a Sobel on the vertices
// (it straddles a whole wavelength); 3 cells apart it keeps ~¼ of them. MEASURED (2026-12-11):
// L 1.5 → 76 / 104 %, L 2 → 53 / 101 %, L 3 → 27 / 76 %, L 4 → 17 / 53 % (detail / vertex).
function slopeError(L, tiles) {
    const T = terrain(L);
    const det = detailTexture(BOX, tiles), vtx = detailTexture(BOX, tiles, { factor: 1 });
    const sample = (t, u, v) => {                              // LINEAR on the half-float texture
        const n = t.size, x = u * t.cells, y = v * t.cells;
        const i = Math.min(t.cells - 1, Math.floor(y)), j = Math.min(t.cells - 1, Math.floor(x)), fx = x - j, fy = y - i;
        const at = (ii, jj, c) => fromHalf(t.tex[4 * (ii * n + jj) + c]);
        const bil = (c) => (at(i, j, c) * (1 - fx) + at(i, j + 1, c) * fx) * (1 - fy) + (at(i + 1, j, c) * (1 - fx) + at(i + 1, j + 1, c) * fx) * fy;
        return [bil(0), bil(1), bil(2)];
    };
    let eD = 0, eV = 0, sig = 0;
    for (let k = 0; k < 4000; k++) {
        const u = 0.05 + 0.9 * ((k * 0.6180339887) % 1), v = 0.05 + 0.9 * ((k * 0.7548776662) % 1);
        const lat = BOX.latMin + v * (BOX.latMax - BOX.latMin), lon = BOX.lonMin + u * BOX.lonSpan;
        const [tx, ty] = T.grad(lat, lon), a = sample(det, u, v), b = sample(vtx, u, v);
        assert.equal(a[2], 1); assert.equal(b[2], 1);
        eD += (a[0] - tx) ** 2 + (a[1] - ty) ** 2; eV += (b[0] - tx) ** 2 + (b[1] - ty) ** 2; sig += tx * tx + ty * ty;
    }
    return { d: Math.sqrt(eD / sig), v: Math.sqrt(eV / sig) };
}
{
    const e2 = slopeError(2, { z: Z, glo: null, aws: makeTiles(BOX, terrain(2).H) });
    const e3 = slopeError(3, TILES);
    assert.ok(e2.v > 0.9, `control: ridges 2 cells apart are invisible per vertex (${e2.v.toFixed(2)})`);
    assert.ok(e2.d < 0.6, `…and seen per pixel (${e2.d.toFixed(2)})`);
    assert.ok(e3.v > 0.65 && e3.d < 0.35 && e3.d < 0.45 * e3.v, `3 cells apart: ${e3.d.toFixed(2)} vs ${e3.v.toFixed(2)}`);
    ok(`slope error vs truth, ridges 2 cells apart: ${(100 * e2.d).toFixed(0)} % per pixel, ${(100 * e2.v).toFixed(0)} % per vertex (the old picture); 3 cells: ${(100 * e3.d).toFixed(0)} % vs ${(100 * e3.v).toFixed(0)} %`);
}

// ── 5. ring to ring ───────────────────────────────────────────────────────
{
    const parent = { latMin: 46.0, latMax: 47.0, lonMin: 7.5, lonSpan: 1.5, segs: 256 };
    const child = { latMin: 46.25, latMax: 46.75, lonMin: 7.875, lonSpan: 0.75, segs: 256 };
    const [sx, sy, ox, oy] = parentUvAffine(parent, child);
    for (const [u, v] of [[0, 0], [1, 1], [0, 1], [0.3, 0.7]]) {
        const lat = child.latMin + v * (child.latMax - child.latMin), lon = child.lonMin + u * child.lonSpan;
        near(parent.latMin + (v * sy + oy) * (parent.latMax - parent.latMin), lat, 1e-12, 'lat');
        near(parent.lonMin + (u * sx + ox) * parent.lonSpan, lon, 1e-12, 'lon');
    }
    // across the date line: parent stored at 179°, child at −180.5° ≡ 179.5°
    const pD = { latMin: 0, latMax: 2, lonMin: 179, lonSpan: 2, segs: 256 }, cD = { latMin: 0.5, latMax: 1.5, lonMin: -180.5, lonSpan: 1, segs: 256 };
    const aD = parentUvAffine(pD, cD);
    near(aD[2], 0.25, 1e-12, 'date-line ring lands on the same longitude');
    // The fragment blend at the ring's edge (vMorph = 1): the parent's slope exactly; with no
    // parent texture the detail weight goes to 0 (the morphing vertex slope takes over).
    const src = fs.readFileSync(new URL('../js/earth-skin.js', import.meta.url), 'utf8');
    assert.ok(/vec3\s+g\s*=\s*mix\(gO\.xyz, gP\.xyz, vMorph \* u_tdet_pon\);/.test(src));
    assert.ok(/g\.z \*= 1\.0 - vMorph \* \(1\.0 - u_tdet_pon\);/.test(src));
    const blend = (gO, gP, vMorph, pon) => { const a = vMorph * pon, g = gO.map((c, k) => c * (1 - a) + gP[k] * a); g[2] *= 1 - vMorph * (1 - pon); return g; };
    assert.deepEqual(blend([0.3, -0.1, 1], [0.05, 0.2, 1], 1, 1), [0.05, 0.2, 1]);
    assert.equal(blend([0.3, -0.1, 1], [0, 0, 0], 1, 0)[2], 0);
    assert.deepEqual(blend([0.3, -0.1, 1], [0.05, 0.2, 1], 0, 1), [0.3, -0.1, 1]);
    ok('child uv → parent uv is exact (date line included); at the edge the child draws the parent\'s slope');
}

// ── 6. source ─────────────────────────────────────────────────────────────
{
    const skin = fs.readFileSync(new URL('../js/earth-skin.js', import.meta.url), 'utf8');
    const patch = fs.readFileSync(new URL('../js/earth-terrain-patch.js', import.meta.url), 'utf8');
    assert.ok(!/vec2\s+detailTexel\s*\(/.test(skin), 'EARTH_FRAG defines no second detailTexel');
    assert.ok(/this\._frag\.replace\(anchor, DETAIL_GLSL \+ SUN_DISC_GLSL \+ WC_ALPHA_GLSL \+ CANOPY_BRDF_GLSL \+ WATER_DEPTH_GLSL \+ FINE_MARGIN_GLSL \+ anchor\)/.test(patch), 'the patch inserts DETAIL_GLSL');
    // every detail uniform/use sits inside an EARTH_TERRAIN_DEM block
    const blocks = [...skin.matchAll(/#ifdef EARTH_TERRAIN_DEM([\s\S]*?)#endif/g)].map((m) => m[1]).join('\n');
    const outside = skin.replace(/#ifdef EARTH_TERRAIN_DEM[\s\S]*?#endif/g, '');
    assert.ok(/u_tdet/.test(blocks) && !/u_tdet|vMorph|vTEastW/.test(outside), 'detail is the patch\'s alone');
    const viaWorker = runTerrainJob({ kind: 'detail', box: BOX, tiles: TILES }).result;
    const direct = detailTexture(BOX, TILES);
    assert.deepEqual(viaWorker.tex, direct.tex);
    ok('one copy of the lookup; the detail hook is the patch\'s alone; the worker job IS detailTexture');
}

// ── cost (informational, the shipped 256-cell ring) ─────────────────────────
{
    const big = { ...BOX, segs: 256 };
    const tiles = { z: Z, glo: null, aws: makeTiles(big, T3.H) };
    const t0 = performance.now(); const r = detailTexture(big, tiles); const ms = performance.now() - t0;
    assert.equal(r.size, 513);
    ok(`cost: one 256-cell ring's detail (513² samples + slope + pack) ${ms.toFixed(0)} ms in the worker`);
}
console.log(`earth-terrain-detail: ${pass} checks passed`);
