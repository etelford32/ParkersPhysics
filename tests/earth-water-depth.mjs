/**
 * tests/earth-water-depth.mjs — the water drawn by its depth on the 3D terrain (plan 3.4),
 * js/earth-water-depth.js.
 *
 *   node tests/earth-water-depth.mjs
 *
 * On REAL tiles: tests/fixtures/water-depth/keys-terrarium-* are the public AWS Terrain Tiles
 * over the Florida Keys as fetched on 2026-12-23 — never hand-edit. They pin WHY depths are read
 * at BATHY_Z = 10: the z12 tile (the close-up terrain's zoom) has NO sea floor (every pixel 0 m —
 * the negative control), the z10 tile over the same place has real depths.
 * The optics are identities: the ratio is exactly 1 straight down and at zero depth, falls with
 * depth and with view angle, never below the critical-angle bound (Snell caps the path), red
 * fades fastest, and the GLSL is the JS.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {
    BATHY_Z, N_WATER, WATER_K, MAX_DEPTH_M, refractedCos, upwellRatio, bathyPlan, sampleDepths,
    bathySampler, WATER_DEPTH_GLSL,
} from '../js/earth-water-depth.js';
import { decodePng } from '../scripts/lib/sdo-synth.mjs';
import { tileLatLon, TILE_PX } from '../js/climalytix/terrain.js';

let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const FIX = new URL('./fixtures/water-depth/', import.meta.url);

// ── 1. Optics ───────────────────────────────────────────────────────────────
for (const d of [0, 1, 10, 80]) ok(upwellRatio(d, 1).every((v) => v === 1), `nadir: the photo as published (d ${d} m)`);
for (const mu of [1, 0.6, 0.1]) ok(upwellRatio(0, mu).every((v) => v === 1), `zero depth: nothing to fade (μ ${mu})`);
for (const mu of [0.9, 0.5, 0.2]) {
    const s = Math.sqrt(1 - mu * mu) / N_WATER;
    ok(Math.abs(refractedCos(mu) - Math.sqrt(1 - s * s)) < 1e-15, `Snell: sin θw = sin θ / n (μ ${mu})`);
}
{
    let mono = true, prev = null;
    for (let d = 0; d <= 60; d += 2) for (let mu = 1; mu >= 0; mu -= 0.05) {
        const a = upwellRatio(d, mu), b = upwellRatio(d + 2, mu), c = upwellRatio(d, Math.max(0, mu - 0.05));
        for (let k = 0; k < 3; k++) mono &&= b[k] <= a[k] + 1e-15 && c[k] <= a[k] + 1e-15;
    }
    ok(mono, 'falls with depth and with view angle, every channel');
    const extraMax = 1 / Math.sqrt(1 - 1 / (N_WATER * N_WATER)) - 1;
    const g = upwellRatio(20, 0);
    ok(Math.abs(g[2] - Math.exp(-WATER_K.b * 20 * extraMax)) < 1e-12, `a grazing view is capped by the critical angle (extra path ${(100 * extraMax).toFixed(0)} %)`);
    const t = upwellRatio(10, 0.5);
    ok(t[0] < t[1] && t[1] < t[2], 'red fades first, blue last');
    ok(upwellRatio(MAX_DEPTH_M * 3, 0.5).every((v, k) => v === upwellRatio(MAX_DEPTH_M, 0.5)[k]), 'depth clamped (display)');
}
ok(WATER_K.verified === false, 'the attenuation coefficients say they are from memory');

// ── 2. The GLSL is the JS ───────────────────────────────────────────────────
{
    const src = WATER_DEPTH_GLSL
        .replace(/vec3 waterUpwellRatio\(float depthM, float muV\)/, 'function f(depthM, muV)')
        .replace(/float (\w+)\s+=/g, 'let $1 =')
        .replace(/return vec3\(/, 'return [').replace(/\);\s*\n\}/, '];\n}')
        .replace(/\b(exp|sqrt|max|min)\(/g, 'Math.$1(').replace(/clamp\(/g, 'cl(');
    const f = new Function(`const cl = (x, a, b) => Math.min(Math.max(x, a), b);\n${src}\nreturn f;`)();
    let worst = 0;
    for (let d = 0; d <= 250; d += 5) for (let mu = 0; mu <= 1.0001; mu += 0.05) {
        const a = f(d, mu), b = upwellRatio(d, mu);
        for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(a[k] - b[k]));
    }
    ok(worst < 1e-12, `the GLSL transliterated back matches the JS (worst ${worst.toExponential(1)})`);
}

// ── 3. Real tiles: why z10, and what it gives ───────────────────────────────
const tile = (z, x, y) => decodePng(fs.readFileSync(new URL(`keys-terrarium-${z}-${x}-${y}.png`, FIX))).rgba;
const heights = (rgba) => { const h = []; for (let i = 0; i < rgba.length; i += 4) h.push(rgba[i] * 256 + rgba[i + 1] + rgba[i + 2] / 256 - 32768); return h; };
{
    const h12 = heights(tile(12, 1121, 1759)), h10 = heights(tile(10, 280, 439));
    const neg12 = h12.filter((v) => v < -0.5).length / h12.length, neg10 = h10.filter((v) => v < -0.5).length / h10.length;
    const shallow10 = h10.filter((v) => v < -0.5 && v > -30).length / h10.length;
    console.log(`MEASURE water_depth_keys z12 sea-floor px ${(100 * neg12).toFixed(1)} % · z10 ${(100 * neg10).toFixed(1)} % (0–30 m deep ${(100 * shallow10).toFixed(1)} %)`);
    ok(neg12 < 0.01, 'the close-up zoom (z12) carries NO sea floor off the Keys (the reason for BATHY_Z — the control)');
    ok(neg10 > 0.5 && shallow10 > 0.5, 'z10 over the same place carries real, mostly shallow depths');
    ok(BATHY_Z === 10, 'depths read at z10');
}
{
    // A ring over the z12 tile's square, sampled through the z10 tile.
    const nw = tileLatLon(1121, 1759, 12), se = tileLatLon(1122, 1760, 12);
    const box = { north: nw.lat, south: se.lat, west: nw.lon, east: se.lon };
    const bp = bathyPlan(box, 13);
    ok(bp.z === 10 && bp.tiles.length === 1 && bp.tiles[0].x === 280 && bp.tiles[0].y === 439, 'a z13 ring reads its depths from the one z10 tile over it');
    ok(bathyPlan(box, 8).z === 8, 'a coarser ring reads its own zoom (≤ z10 already carries the sea floor)');
    const t10 = tile(10, 280, 439);
    const sample = bathySampler(10, (z, x, y) => (z === 10 && x === 280 && y === 439 ? t10 : null));
    const N = 33, latLon = [], drawn = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const lat = box.south + (box.north - box.south) * (i + 0.5) / N, lon = box.west + (box.east - box.west) * (j + 0.5) / N;
        latLon.push(lat, lon); drawn.push(0);
    }
    const r = sampleDepths(latLon, Float32Array.from(drawn), sample);
    console.log(`MEASURE water_depth_ring wet ${r.wet}/${r.n} deeper-than-30m ${r.deep}`);
    ok(r.wet > 0.5 * r.n && r.depth.every((d) => d >= 0 && d <= MAX_DEPTH_M), 'most of the drawn sea gets a depth, all ≥ 0');
    const landed = sampleDepths(latLon, Float32Array.from(drawn.map(() => 5)), sample);
    ok(landed.wet === 0, 'where the ground is drawn above sea level no depth is read (land stays land)');
    const none = sampleDepths(latLon, Float32Array.from(drawn), bathySampler(10, () => null));
    ok(none.wet === 0, 'no tile ⇒ no depth (unknown, never a guess)');
    // A depth read is the tile's own value at that point.
    const lat = latLon[2 * 500], lon = latLon[2 * 500 + 1];
    ok(Math.abs(r.depth[500] - Math.max(0, -sample(lat, lon))) < 1e-4, 'the depth is the tile\'s own (bilinear) value');
}

console.log(`earth-water-depth: ${passed} checks passed`);
