/**
 * Node gate for js/earth-terrain-light.js — Climalytix's terrain light on
 * EarthView's 3D patch. Every check is an identity against an independent
 * definition, and each orientation rule has a negative control:
 *
 *   · the local frame is the patch's own latLonToLocal: up IS the vertex
 *     direction, east IS ∂p/∂λ, north IS ∂p/∂φ (finite differences)
 *   · the Sun read off a direction lands at the right altitude/azimuth
 *     (straight up, due east, due north; a WEST-pointing frame is the control)
 *   · the slope normal's Lambert cosine IS Climalytix's `incidence()` for the
 *     same slope and Sun (an UPHILL-tilted normal is the control)
 *   · the patch's south-to-north rows are flipped into Climalytix's
 *     north-to-south grid: a ridge's shadow falls on the side AWAY from the
 *     Sun, H / tan α long (passing the rows UNflipped is the control: the
 *     shadow lands on the sunward side)
 *   · night shades nothing; a hole has no slope and casts nothing
 */
import assert from 'node:assert/strict';
import {
    localFrame, sunAltAz, terrainNormal, patchGrid, lightAttributes, sunMoved,
} from '../js/earth-terrain-light.js';
import { latLonToLocal } from '../js/earth-terrain-patch.js';
import { incidence, slopeAspect } from '../js/climalytix/terrain.js';
import { shadowGrid } from '../js/climalytix/sun-terrain.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const D2R = Math.PI / 180, M_PER_DEG = 111_195;
let pass = 0;
const ok = (msg) => { pass++; console.log('  ✓', msg); };

// ── 1. The frame is the patch's own ─────────────────────────────────────────
for (const [lat, lon] of [[0, 0], [46.5, 8], [-33, 151], [70, -150]]) {
    const { up, east, north } = localFrame(lat, lon);
    const p = latLonToLocal(lat, lon);
    for (let k = 0; k < 3; k++) near(up[k], p[k], 1e-12, `up = latLonToLocal (${lat},${lon})`);
    const h = 1e-6;
    const pe = latLonToLocal(lat, lon + h), pn = latLonToLocal(lat + h, lon);
    const de = pe.map((c, k) => c - p[k]), dn = pn.map((c, k) => c - p[k]);
    const le = Math.hypot(...de), ln = Math.hypot(...dn);
    for (let k = 0; k < 3; k++) {
        near(east[k], de[k] / le, 1e-5, `east = ∂p/∂λ (${lat},${lon})`);
        near(north[k], dn[k] / ln, 1e-5, `north = ∂p/∂φ (${lat},${lon})`);
    }
}
ok('local frame: up / east / north are the patch geometry’s own');

// ── 2. The Sun read off a direction ─────────────────────────────────────────
{
    const lat = 46.5, lon = 8;
    const { up, east, north } = localFrame(lat, lon);
    near(sunAltAz(up, lat, lon).altitudeDeg, 90, 1e-9, 'Sun overhead');
    const e = sunAltAz(east, lat, lon), n = sunAltAz(north, lat, lon);
    near(e.altitudeDeg, 0, 1e-9, 'Sun on the east horizon: altitude');
    near(e.azimuthDeg, 90, 1e-9, 'Sun on the east horizon: azimuth');
    near(n.azimuthDeg, 0, 1e-9, 'Sun due north: azimuth');
    const a = 25 * D2R, z = 135 * D2R;                  // altitude 25°, azimuth SE
    const s = [0, 1, 2].map(k => Math.sin(a) * up[k] + Math.cos(a) * (Math.sin(z) * east[k] + Math.cos(z) * north[k]));
    const r = sunAltAz(s, lat, lon);
    near(r.altitudeDeg, 25, 1e-9, 'altitude 25°'); near(r.azimuthDeg, 135, 1e-9, 'azimuth 135°');
    // NEGATIVE CONTROL: a frame whose "east" points west puts the morning Sun in the west.
    const west = east.map(c => -c);
    const wrong = (Math.atan2(s[0] * west[0] + s[1] * west[1] + s[2] * west[2],
        s[0] * north[0] + s[1] * north[1] + s[2] * north[2]) / D2R + 360) % 360;
    assert.ok(Math.abs(wrong - 135) > 45, 'control: a west-pointing east axis must misplace the Sun');
}
ok('Sun altitude/azimuth from the shader’s own direction (west-axis control fails)');

// ── 3. Lambert on the slope normal IS Climalytix's incidence ────────────────
{
    let worst = 0, worstCtl = 0;
    for (const [lat, lon] of [[10, 20], [46.5, 8], [-40, -70]]) {
        for (const [gx, gy] of [[0.3, 0], [0, -0.5], [0.4, 0.4], [-0.2, 0.7]]) {
            const slope = Math.atan(Math.hypot(gx, gy)) / D2R;
            const aspect = (Math.atan2(-gx, -gy) / D2R + 360) % 360;   // terrain.js's own definition
            const nrm = terrainNormal(lat, lon, gx, gy);
            const ctl = terrainNormal(lat, lon, -gx, -gy);             // tilted UPHILL
            const { up, east, north } = localFrame(lat, lon);
            for (const [alt, az] of [[15, 90], [40, 200], [65, 315], [8, 0]]) {
                const a = alt * D2R, z = az * D2R;
                const s = [0, 1, 2].map(k => Math.sin(a) * up[k] + Math.cos(a) * (Math.sin(z) * east[k] + Math.cos(z) * north[k]));
                const want = incidence(slope, aspect, alt, az);
                const got = Math.max(0, nrm[0] * s[0] + nrm[1] * s[1] + nrm[2] * s[2]);
                const bad = Math.max(0, ctl[0] * s[0] + ctl[1] * s[1] + ctl[2] * s[2]);
                worst = Math.max(worst, Math.abs(got - want));
                worstCtl = Math.max(worstCtl, Math.abs(bad - want));
            }
        }
    }
    assert.ok(worst < 1e-9, `normal ≡ incidence(): worst ${worst}`);
    assert.ok(worstCtl > 0.2, `control (uphill normal) must disagree: ${worstCtl}`);
}
ok('n·L ≡ Climalytix incidence(slope, aspect, Sun) to 1e-9 (uphill-normal control fails)');

// ── A patch and its vertex heights ──────────────────────────────────────────
const segs = 64;
const box = { latMin: -0.5, latMax: 0.5, lonMin: -0.5, lonSpan: 1, segs };
const nv = segs + 1;
const cellM = (1 / segs) * M_PER_DEG;
function heights(fn) {
    const h = new Float32Array(nv * nv), w = new Float32Array(nv * nv);
    for (let i = 0; i < nv; i++) {
        const lat = box.latMin + (box.latMax - box.latMin) * i / segs;
        for (let j = 0; j < nv; j++) {
            const lon = box.lonMin + box.lonSpan * j / segs;
            const v = fn(lat, lon, i, j);
            if (v == null) continue;
            h[i * nv + j] = v; w[i * nv + j] = 1;
        }
    }
    return { h, w };
}
const sunAt = (alt, az, lat = 0, lon = 0) => {
    const { up, east, north } = localFrame(lat, lon);
    const a = alt * D2R, z = az * D2R;
    return [0, 1, 2].map(k => Math.sin(a) * up[k] + Math.cos(a) * (Math.sin(z) * east[k] + Math.cos(z) * north[k]));
};

// ── 4. A tilted plane's gradient comes through in patch order ──────────────
{
    const gx0 = 0.12, gy0 = -0.07;          // rises east, falls north
    const { h, w } = heights((lat, lon) => 2000 + gx0 * lon * M_PER_DEG * Math.cos(lat * D2R) + gy0 * lat * M_PER_DEG);
    const r = lightAttributes(h, w, box, sunAt(30, 120));
    const k = 32 * nv + 32;
    near(r.grad[3 * k], gx0, 2e-3, 'gx at the centre'); near(r.grad[3 * k + 1], gy0, 2e-3, 'gy at the centre');
    assert.equal(r.grad[3 * k + 2], 1, 'weight 1 inside');
    assert.equal(r.grad[2], 0, 'border vertex: no Sobel slope, weight 0');
    assert.equal(r.withSlope, (nv - 2) * (nv - 2), 'every interior vertex has a slope');
}
ok('a planted plane’s east/north rise comes back per vertex; the border keeps the globe’s bump');

// ── 5. Cast shadows land AWAY from the Sun, H / tan α long ─────────────────
{
    const H = 3000, alt = 20;
    const L = H / Math.tan(alt * D2R) / cellM;             // shadow length in cells
    // A wall along the meridian at j = 40: shadow to the WEST with the Sun in the east.
    const wallEW = heights((lat, lon, i, j) => (j === 40 ? H : 0));
    const east = lightAttributes(wallEW.h, wallEW.w, box, sunAt(alt, 90));
    let westRun = 0, eastRun = 0;
    for (let j = 39; j >= 0 && east.shadow[32 * nv + j] === 1; j--) westRun++;
    for (let j = 41; j < nv && east.shadow[32 * nv + j] === 1; j++) eastRun++;
    near(westRun, L, 1.5, 'shadow length west of a N–S wall (cells)');
    assert.equal(eastRun, 0, 'nothing shaded on the sunward (east) side');

    // A wall along the parallel at i = 20: Sun in the SOUTH, shadow to the NORTH (larger i).
    const wallNS = heights((lat, lon, i) => (i === 20 ? H : 0));
    const south = lightAttributes(wallNS.h, wallNS.w, box, sunAt(alt, 180));
    let northRun = 0, southRun = 0;
    for (let i = 21; i < nv && south.shadow[i * nv + 32] === 1; i++) northRun++;
    for (let i = 19; i >= 0 && south.shadow[i * nv + 32] === 1; i--) southRun++;
    near(northRun, L, 1.5, 'shadow length north of an E–W wall (cells)');
    assert.equal(southRun, 0, 'nothing shaded on the sunward (south) side');

    // NEGATIVE CONTROL: the patch rows passed to Climalytix UNflipped.
    const raw = { ...patchGrid(wallNS.h, wallNS.w, box) };
    raw.values = new Float32Array(nv * nv);
    for (let k = 0; k < nv * nv; k++) raw.values[k] = wallNS.w[k] ? wallNS.h[k] : NaN;
    const ctl = shadowGrid(raw, { altitudeDeg: alt, azimuthDeg: 180 });
    let ctlNorth = 0;
    for (let i = 21; i < nv && ctl.mask[i * nv + 32] === 1; i++) ctlNorth++;
    assert.equal(ctlNorth, 0, 'control: unflipped rows must put the shadow on the wrong side');
}
ok('a wall’s shadow falls away from the Sun, H/tan α long, both axes (unflipped-rows control fails)');

// ── 6. Night, holes ─────────────────────────────────────────────────────────
{
    const wall = heights((lat, lon, i, j) => (j === 40 ? 3000 : 0));
    const night = lightAttributes(wall.h, wall.w, box, sunAt(-5, 90));
    assert.ok(night.night, 'Sun below the horizon reads as night');
    assert.equal(night.shadow.reduce((a, b) => a + b, 0), 0, 'night shades nothing');

    const holed = heights((lat, lon, i, j) => (j === 40 ? 3000 : (i === 32 && j === 20 ? null : 0)));
    const r = lightAttributes(holed.h, holed.w, box, sunAt(20, 90));
    assert.equal(r.grad[3 * (32 * nv + 20) + 2], 0, 'a hole has no slope');
    assert.equal(r.shadow[32 * nv + 20], 0, 'a hole is never called shaded');
    assert.equal(r.grad[3 * (32 * nv + 21) + 2], 0, 'its Sobel neighbours have no slope either');
}
ok('night shades nothing; a hole has no slope and is never shaded');

// ── 7. Re-evaluation rule ───────────────────────────────────────────────────
assert.ok(sunMoved(null, [1, 0, 0]), 'first Sun always computes');
assert.ok(!sunMoved([1, 0, 0], [Math.cos(0.05 * D2R), Math.sin(0.05 * D2R), 0]), '0.05° is not a move');
assert.ok(sunMoved([1, 0, 0], [Math.cos(0.2 * D2R), Math.sin(0.2 * D2R), 0]), '0.2° is a move');
ok('shadows recompute only when the Sun moves > 0.1°');

// ── 8. Cost at the shipped ring (SEGS cells, a mountain range at low sun) ──
{
    const { SEGS } = await import('../js/earth-terrain-lod.js');
    const s = SEGS, n = s + 1;
    const b = { latMin: 45, latMax: 47, lonMin: 7, lonSpan: 2.9, segs: s };
    const h = new Float32Array(n * n), w = new Float32Array(n * n).fill(1);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
        h[i * n + j] = 1500 + 1500 * Math.sin(i * 0.21) * Math.cos(j * 0.17) + 800 * Math.sin(j * 0.05);
    const t0 = performance.now();
    const r = lightAttributes(h, w, b, (() => {
        const { up, east } = localFrame(46, 8.45);
        const a = 6 * D2R; return [0, 1, 2].map(k => Math.sin(a) * up[k] + Math.cos(a) * east[k]);
    })());
    const ms = performance.now() - t0;
    console.log(`    (${s}-cell ring, Sun 6° up: ${ms.toFixed(1)} ms, ${r.shaded} of ${n * n} vertices shaded)`);
    assert.ok(r.shaded > 0, 'a range at low sun shades something');
}
ok('cost at the shipped mesh measured');

// ── 9. One switch, the patch's only ─────────────────────────────────────────
{
    const { readFileSync } = await import('node:fs');
    const skin = readFileSync(new URL('../js/earth-skin.js', import.meta.url), 'utf8');
    const patch = readFileSync(new URL('../js/earth-terrain-patch.js', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    // The hook lives in EARTH_FRAG behind the define …
    assert.equal((skin.match(/#ifdef EARTH_TERRAIN_DEM/g) || []).length, 4, 'EARTH_FRAG: declarations, normal, shadow, drainage (js/earth-drainage.js)');
    // … which only the patch material sets: the globe and the six other pages compile the same text as before.
    assert.ok(!/#define EARTH_TERRAIN_DEM/.test(skin), 'earth-skin.js never defines it');
    assert.ok(!/EARTH_TERRAIN_DEM/.test(page), 'earth.html never defines it');
    assert.ok(/'#define EARTH_TERRAIN_DEM\\n' \+ this\._detailFrag\(\)/.test(patch) && /return this\._frag\.replace\(anchor, DETAIL_GLSL \+ anchor\)/.test(patch), 'the patch material prepends it (EARTH_FRAG + the detail lookup)');
    // The vertex shader's normal is terrainNormal's expression (up − gx·east − gy·north, east from (z, 0, −x)),
    // on the ring's own slope blended toward its parent ring's over the morph band (the nested rings).
    assert.ok(/vec3  grad  = mix\(aDemGrad, aDemGradC, alpha\);/.test(patch), 'the slope morphs with the height');
    assert.ok(/normalize\(dir - grad\.x \* tEast - grad\.y \* tNorth\)/.test(patch), 'GLSL twin of terrainNormal');
    assert.ok(/vec3\(dir\.z, 0\.0, -dir\.x\)/.test(patch) && /cross\(dir, tEast\)/.test(patch), 'GLSL frame = localFrame');
    // and (z, 0, −x) / dir × east really are localFrame's east / north:
    for (const [lat, lon] of [[46.5, 8], [-33, 151]]) {
        const { up: d, east, north } = localFrame(lat, lon);
        const e = [d[2], 0, -d[0]], m = Math.hypot(...e);
        const n = [d[1] * e[2] / m - d[2] * e[1] / m, d[2] * e[0] / m - d[0] * e[2] / m, d[0] * e[1] / m - d[1] * e[0] / m];
        for (let k = 0; k < 3; k++) { near(e[k] / m, east[k], 1e-12, 'GLSL east'); near(n[k], north[k], 1e-12, 'GLSL north'); }
    }
}
ok('the light hook is the patch’s alone; its GLSL normal is terrainNormal');

console.log(`earth-terrain-light: ${pass} checks passed`);
