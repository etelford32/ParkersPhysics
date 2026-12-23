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
import { shadowGrid, horizonGrid, sunDiscVisible, SUN_DISC_GLSL, SUN_RADIUS_DEG } from '../js/climalytix/sun-terrain.js';
import { externalShadow, externalHorizon, HORIZON_WINDOW_DEG } from '../js/earth-terrain-light.js';
import { readFileSync } from 'node:fs';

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
    assert.equal((skin.match(/#ifdef EARTH_TERRAIN_DEM/g) || []).length, 8, 'EARTH_FRAG: declarations, normal, shadow, drainage (js/earth-drainage.js), the cloud-shadow map without the legacy shade (js/cloud-shadow-map.js), WorldCover water (js/worldcover.js), the canopy BRDF (js/earth-canopy-brdf.js) and the sky-view factor');
    // … which only the patch material sets: the globe and the six other pages compile the same text as before.
    assert.ok(!/#define EARTH_TERRAIN_DEM/.test(skin), 'earth-skin.js never defines it');
    assert.ok(!/EARTH_TERRAIN_DEM/.test(page), 'earth.html never defines it');
    assert.ok(/'#define EARTH_TERRAIN_DEM\\n' \+ this\._detailFrag\(\)/.test(patch) && /return this\._frag\.replace\(anchor, DETAIL_GLSL \+ SUN_DISC_GLSL \+ WC_ALPHA_GLSL \+ CANOPY_BRDF_GLSL \+ WATER_DEPTH_GLSL \+ FINE_MARGIN_GLSL \+ anchor\)/.test(patch), 'the patch material prepends it (EARTH_FRAG + the detail lookup + the Sun disc + the land-cover reading)');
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


// ── 9. SOFT SHADOWS (plan 4.2): the horizon march, the Sun's disc, the edge between vertices ──
{
    // (a) horizonGrid IS shadowGrid's geometry: horizon > Sun altitude ⇔ shadowGrid's mask, on
    //     the REAL Grand Canyon window and a synthetic range, at several Suns, floored or not.
    const fx = JSON.parse(readFileSync(new URL('./fixtures/earth-drainage/grand-canyon.json', import.meta.url)));
    const fb = fx.box, fn = fb.segs + 1;
    const fh = Float32Array.from(fx.heights), fw = new Float32Array(fn * fn).fill(1);
    const sb = { latMin: 45, latMax: 46, lonMin: 7, lonSpan: 1.4, segs: 96 }, sn = sb.segs + 1;
    const sh = new Float32Array(sn * sn), sw = new Float32Array(sn * sn).fill(1);
    for (let i = 0; i < sn; i++) for (let j = 0; j < sn; j++) sh[i * sn + j] = 1500 + 1400 * Math.sin(i * 0.23) * Math.cos(j * 0.19) + 600 * Math.sin(j * 0.07);
    let nodes = 0, mismatch = 0;
    for (const [h, w, b] of [[fh, fw, fb], [sh, sw, sb]]) {
        const g = patchGrid(h, w, b);
        for (const [alt, az] of [[2, 100], [6, 180], [14, 250], [35, 40]]) {
            const m = shadowGrid(g, { altitudeDeg: alt, azimuthDeg: az }).mask;
            for (const floorDeg of [0, Math.max(0, alt - HORIZON_WINDOW_DEG)]) {
                const H = horizonGrid(g, az, { floorDeg, refine: 1 });    // the march alone
                for (let k = 0; k < m.length; k++) { nodes++; if ((H[k] > alt ? 1 : 0) !== m[k]) mismatch++; }
            }
        }
    }
    assert.equal(mismatch, 0, `horizon > Sun disagrees with shadowGrid at ${mismatch} of ${nodes} nodes`);
    ok(`horizon above the Sun ⇔ shadowGrid's shadow at all ${nodes} node-Sun cases (real Grand Canyon + synthetic, floored or not)`);

    // The refinement finds the crest between steps: against a reference march at 1/16 of a step
    // over the whole ray (written here, bilinear on the same grid), the refined horizon is closer
    // than the plain march — on the real canyon, at two Suns.
    const bil = (g, fi, fj) => {
        if (fi < 0 || fj < 0 || fi > g.nRows - 1 || fj > g.nCols - 1) return NaN;
        const i0 = Math.min(g.nRows - 2, Math.floor(fi)), j0 = Math.min(g.nCols - 2, Math.floor(fj)), a = fi - i0, b = fj - j0, v = g.values, c = g.nCols;
        return v[i0 * c + j0] * (1 - a) * (1 - b) + v[i0 * c + j0 + 1] * (1 - a) * b + v[(i0 + 1) * c + j0] * a * (1 - b) + v[(i0 + 1) * c + j0 + 1] * a * b;
    };
    const ref = (g, az, i, j) => {
        const lat = g.latN - i * g.dlat, my = g.dlat * M_PER_DEG, mx = g.dlon * M_PER_DEG * Math.cos(lat * D2R);
        const step = Math.min(mx, my) / 16, di = -Math.cos(az * D2R) * step / my, dj = Math.sin(az * D2R) * step / mx;
        let best = 0;
        for (let s = 16; ; s++) {                    // from one whole step out: nearer is the node's own facet
            const z = bil(g, i + s * di, j + s * dj); if (Number.isNaN(z)) break;
            const d = s * step; best = Math.max(best, (z - g.values[i * g.nCols + j] - d * d / (2 * 6_371_000)) / d);
        }
        return Math.atan(best) / D2R;
    };
    const g = patchGrid(fh, fw, fb);
    let eRef = 0, ePlain = 0, cnt = 0;
    for (const az of [137, 250]) {
        const A = horizonGrid(g, az), B = horizonGrid(g, az, { refine: 1 });
        for (let i = 2; i < g.nRows - 2; i += 9) for (let j = 2; j < g.nCols - 2; j += 9) {
            const k = i * g.nCols + j, r = ref(g, az, i, j);
            eRef += Math.abs(A[k] - r); ePlain += Math.abs(B[k] - r); cnt++;
        }
    }
    eRef /= cnt; ePlain /= cnt;
    assert.ok(eRef < ePlain / 3, `refined ${eRef.toFixed(4)}° vs march ${ePlain.toFixed(4)}°`);
    ok(`refining the crest: mean horizon error ${eRef.toFixed(4)}° vs the plain march ${ePlain.toFixed(4)}° (a 1/16-step reference, real canyon, ${cnt} nodes)`);

    // externalHorizon ⇔ externalShadow (the hand-down between rings), same rule.
    const hole = { i0: 30, j0: 30, size: 32 };
    let ext = 0;
    for (const az of [60, 200]) {
        const { up, east, north } = localFrame(45.5, 7.7), a = 5 * D2R, z = az * D2R;
        const sun = [0, 1, 2].map(k => Math.sin(a) * up[k] + Math.cos(a) * (Math.sin(z) * east[k] + Math.cos(z) * north[k]));
        const { horizon, sun: s2 } = externalHorizon(sh, sw, sb, sun, hole);
        const es = externalShadow(sh, sw, sb, sun, hole);
        for (let q = 0; q < es.length; q++) assert.equal(horizon[q] > s2.altitudeDeg ? 1 : 0, es[q]);
        ext += es.reduce((p, v) => p + v, 0);
    }
    assert.ok(ext > 0, 'the outside terrain shades something into the hole');
    ok('the outside horizon handed to an inner ring gives externalShadow exactly');

    // (b) the visible share of the Sun's disc: 0 / ½ / 1, complementary, and the exact segment
    //     area (numerical quadrature over the disc); the GLSL twin is the same arithmetic.
    near(sunDiscVisible(-1), 0, 0, 'well below: none'); near(sunDiscVisible(1), 1, 0, 'well above: all');
    near(sunDiscVisible(0), 0.5, 1e-15, 'centre on the ridge: half');
    let worst = 0;
    for (let m = -0.3; m <= 0.3; m += 0.01) {
        near(sunDiscVisible(m) + sunDiscVisible(-m), 1, 1e-12, 'complementary');
        // quadrature: fraction of the disc (radius R) with y > −m
        const R = SUN_RADIUS_DEG, N = 4000; let inside = 0, above = 0;
        for (let a = 0; a < N; a++) {
            const y = -R + (a + 0.5) * 2 * R / N, wdt = 2 * Math.sqrt(R * R - y * y);
            inside += wdt; if (y > -m) above += wdt;
        }
        worst = Math.max(worst, Math.abs(above / inside - sunDiscVisible(m)));
    }
    assert.ok(worst < 1e-3, `disc share vs quadrature ${worst}`);
    const glsl = SUN_DISC_GLSL.match(/float x = clamp\(marginDeg \/ ([\d.]+), -1\.0, 1\.0\);\s*return 0\.5 \+ \(x \* sqrt\(1\.0 - x \* x\) \+ asin\(x\)\) \/ 3\.14159265;/);
    assert.ok(glsl, 'SUN_DISC_GLSL has the transliterated form');
    const gR = Number(glsl[1]);
    for (let m = -0.4; m <= 0.4; m += 0.013) {
        const x = Math.max(-1, Math.min(1, m / gR));
        near(0.5 + (x * Math.sqrt(1 - x * x) + Math.asin(x)) / 3.14159265, sunDiscVisible(m), 1e-7, 'GLSL twin');
    }
    const patchSrc = readFileSync(new URL('../js/earth-terrain-patch.js', import.meta.url), 'utf8');
    const skinSrc = readFileSync(new URL('../js/earth-skin.js', import.meta.url), 'utf8');
    assert.ok(patchSrc.includes('DETAIL_GLSL + SUN_DISC_GLSL + WC_ALPHA_GLSL + CANOPY_BRDF_GLSL + WATER_DEPTH_GLSL + FINE_MARGIN_GLSL + anchor'), 'the patch prepends SUN_DISC_GLSL');
    assert.ok(!/float sunDiscVisible\(/.test(skinSrc), 'EARTH_FRAG carries no second copy');
    assert.ok(/#ifdef EARTH_TERRAIN_DEM[\s\S]*sunDiscVisible\(vSunMargin\)[\s\S]*#endif/.test(skinSrc), 'only the terrain path reads it');
    ok(`the visible share of the Sun's disc is the exact segment area (quadrature ${worst.toExponential(1)}); the GLSL is its twin`);

    // (c) WHERE THE EDGE LANDS. A straight east–west cliff, plateau H above the plain to its south,
    //     the Sun due south at α: the shadow runs H / tan α north of the cliff. Along a column, the
    //     margin interpolated linearly between vertices crosses 0 at the edge; the 0/1 mask
    //     interpolated the same way crosses ½ half way between the last shaded and first lit
    //     vertex (the per-vertex A/B). Errors in cells, against the closed form, over many α.
    // Cells a shade WIDER east–west than tall, so the march's step (the smaller spacing) is
    // exactly one row and a due-south ray samples the cliff top itself — the march's own
    // discretisation then cannot pass for an interpolation error.
    const cb = { latMin: 46, latMax: 46.08, lonMin: 8, lonSpan: 0.0812 / Math.cos(46.04 * D2R), segs: 256 }, cn = cb.segs + 1;
    const dLatM = (cb.latMax - cb.latMin) / cb.segs * M_PER_DEG;
    const cliffRow = 64, H = 400;
    const ch = new Float32Array(cn * cn), cw = new Float32Array(cn * cn).fill(1);
    for (let i = 0; i < cn; i++) for (let j = 0; j < cn; j++) ch[i * cn + j] = i <= cliffRow ? H : 0;
    let softWorst = 0, hardWorst = 0, softMean = 0, hardMean = 0, cases = 0;
    for (let alt = 6; alt <= 30; alt += 0.37) {
        const { up, north } = localFrame(46.04, cb.lonMin + cb.lonSpan / 2), a = alt * D2R;
        const sun = [0, 1, 2].map(k => Math.sin(a) * up[k] - Math.cos(a) * north[k]);   // due SOUTH
        const L = lightAttributes(ch, cw, cb, sun);
        const sunAlt = L.sun.altitudeDeg, j = cn >> 1;
        // the cliff top as seen from distance d sits d²/2R lower (the march's own curvature):
        // d·tan α = H − d²/2R, the small root
        const ta = Math.tan(sunAlt * D2R), R2 = 2 * 6_371_008.8;
        const dEdge = (-ta + Math.sqrt(ta * ta + 4 * H / R2)) / (2 / R2);
        const truthRow = cliffRow + dEdge / dLatM;
        if (truthRow > cb.segs - 4) continue;
        let soft = null, hard = null;
        for (let i = cliffRow + 1; i < cb.segs; i++) {
            const m0 = sunAlt - L.horizon[i * cn + j], m1 = sunAlt - L.horizon[(i + 1) * cn + j];
            if (soft === null && m0 <= 0 && m1 > 0) soft = i + (-m0) / (m1 - m0);
            const s0 = L.shadow[i * cn + j], s1 = L.shadow[(i + 1) * cn + j];
            if (hard === null && s0 === 1 && s1 === 0) hard = i + 0.5;
        }
        assert.ok(soft !== null && hard !== null, `the edge is found at α ${alt.toFixed(2)}`);
        const es = Math.abs(soft - truthRow), eh = Math.abs(hard - truthRow);
        softWorst = Math.max(softWorst, es); hardWorst = Math.max(hardWorst, eh);
        softMean += es; hardMean += eh; cases++;
    }
    softMean /= cases; hardMean /= cases;
    console.log(`MEASURE terrain_soft_shadow_edge_cells ${softWorst.toFixed(3)}`);
    console.log(`MEASURE terrain_vertex_shadow_edge_cells ${hardWorst.toFixed(3)}`);
    assert.ok(softWorst < 0.12, `soft edge within ${softWorst.toFixed(3)} cell`);
    assert.ok(hardWorst > 0.4, `control: the per-vertex mask's edge is off by up to half a cell (${hardWorst.toFixed(3)})`);
    ok(`a cliff's shadow edge lands within ${softWorst.toFixed(3)} cell of H / tan α (mean ${softMean.toFixed(3)}) over ${cases} Suns; the per-vertex mask within ${hardWorst.toFixed(3)} (mean ${hardMean.toFixed(3)})`);

    // (d) The floor below the Sun moves no edge: on the real canyon and the synthetic range the
    //     interpolated zero crossings of the floored and unfloored margins agree.
    let moved = 0, edges = 0;
    for (const [h, w, b] of [[fh, fw, fb], [sh, sw, sb]]) {
        const g = patchGrid(h, w, b);
        for (const [alt, az] of [[14, 250], [25, 130], [40, 200]]) {
            const A = horizonGrid(g, az), F = horizonGrid(g, az, { floorDeg: Math.max(0, alt - HORIZON_WINDOW_DEG) });
            for (let r = 0; r < g.nRows; r++) for (let c = 0; c + 1 < g.nCols; c++) {
                const k = r * g.nCols + c, a0 = alt - A[k], a1 = alt - A[k + 1];
                if ((a0 > 0) === (a1 > 0)) continue;
                edges++;
                const f0 = alt - F[k], f1 = alt - F[k + 1];
                const xa = a0 / (a0 - a1), xf = f0 / (f0 - f1);
                moved = Math.max(moved, Math.abs(xa - xf));
            }
        }
    }
    console.log(`    (floor ${HORIZON_WINDOW_DEG}° under the Sun: ${edges} shadow edges, the largest moved ${moved.toFixed(3)} cell)`);
    assert.ok(edges > 100 && moved < 0.2, `the floor moves an edge by ${moved.toFixed(3)} cell`);
    ok(`the ${HORIZON_WINDOW_DEG}° floor under the Sun moves no shadow edge by more than ${moved.toFixed(3)} cell (${edges} edges)`);
}

// ── 11. The sky the terrain leaves (plan 4.2, horizon AO) ──────────────────
{
    const { skyViewRings, SKY_VIEW } = await import('../js/earth-terrain-light.js');
    const M = 111_195;
    // A ring at the equator (cos φ = 1) whose heights are f(x_east_m, y_north_m).
    const ringOf = (segs, spanDeg, f, lat0 = 0, lon0 = 0) => {
        const box = { latMin: lat0 - spanDeg / 2, latMax: lat0 + spanDeg / 2, lonMin: lon0 - spanDeg / 2, lonSpan: spanDeg, segs };
        const nv = segs + 1, h = new Float32Array(nv * nv), w = new Float32Array(nv * nv).fill(1);
        for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) {
            const y = (box.latMin + i * spanDeg / segs - lat0) * M, x = (box.lonMin + j * spanDeg / segs - lon0) * M;
            h[i * nv + j] = f(x, y);
        }
        return { h, w, box };
    };
    const centre = (r) => { const nv = r.box.segs + 1, c = (nv * nv - 1) / 2; return c; };
    const V = (res, i, k) => res.rings[i].view[2 * k];
    const opt = { curvature: false };

    // (a) Flat open ground is exactly 1, everywhere.
    {
        const r = ringOf(64, 0.05, () => 1234);
        const res = skyViewRings([r], opt);
        assert.ok(res.rings[0].view.every((v) => v === 1), 'flat ground: V = 1 at every vertex');
    }
    // (b) A node on an infinite plane of slope α reads the tilted surface's own view factor (1 + cos α)/2.
    let worstPlane = 0;
    for (const aDeg of [10, 25, 40]) {
        const t = Math.tan(aDeg * D2R);
        const r = ringOf(64, 0.05, (x) => 2000 + t * x);
        const v = V(skyViewRings([r], opt), 0, centre(r)), want = (1 + Math.cos(aDeg * D2R)) / 2;
        worstPlane = Math.max(worstPlane, Math.abs(v - want));
    }
    assert.ok(worstPlane < 2e-3, `plane: |V − (1+cos α)/2| ${worstPlane.toExponential(2)}`);
    // (c) The floor of an infinite V-trough whose walls rise at β reads cos β.
    let worstTrough = 0, trough40 = 0;
    for (const bDeg of [20, 40, 60]) {
        const t = Math.tan(bDeg * D2R);
        const r = ringOf(64, 0.05, (x) => 1500 + t * Math.abs(x));
        const v = V(skyViewRings([r], opt), 0, centre(r));
        worstTrough = Math.max(worstTrough, Math.abs(v - Math.cos(bDeg * D2R)));
        if (bDeg === 40) trough40 = v;
    }
    assert.ok(worstTrough < 5e-3, `trough floor: |V − cos β| ${worstTrough.toExponential(2)}`);
    ok(`sky view: flat ground exactly 1; a slope reads (1 + cos α)/2 to ${worstPlane.toExponential(1)}; a V-trough floor cos β to ${worstTrough.toExponential(1)} (β 40°: ${trough40.toFixed(4)} vs ${Math.cos(40 * D2R).toFixed(4)}), ${SKY_VIEW.azimuths} azimuths`);

    // (d) THE RINGS: a valley wider than the finest ring. Alone, the finest ring sees open sky at
    //     the valley floor (the control); with its parent's horizon it sees the walls, and agrees
    //     with the parent at the shared ground.
    {
        const t = Math.tan(35 * D2R), W = 1500;
        const f = (x) => 800 + t * Math.max(0, Math.abs(x) - W);
        const fine = ringOf(128, 0.02, f), coarse = ringOf(128, 0.08, f);
        const alone = V(skyViewRings([fine], opt), 0, centre(fine));
        const both = skyViewRings([coarse, fine], opt);
        const withParent = V(both, 1, centre(fine)), parentHere = V(both, 0, centre(coarse));
        assert.equal(alone, 1, 'control: the finest ring alone cannot see walls outside it');
        assert.ok(withParent < 0.97, `with its parent the valley floor is shaded (V ${withParent.toFixed(3)})`);
        assert.ok(Math.abs(withParent - parentHere) < 0.01, `the two rings agree at the shared ground (${withParent.toFixed(4)} vs ${parentHere.toFixed(4)})`);
        assert.ok(Math.abs(both.rings[1].view[2 * centre(fine) + 1] - parentHere) < 1e-6, 'viewC is the parent\'s V at the vertex (the morph target)');
        ok(`a 3 km valley floor in a 2.2 km ring: V ${alone} alone (control), ${withParent.toFixed(3)} with its parent's horizon (parent ${parentHere.toFixed(3)})`);
    }
    // (e) Cost: the shipped clipmap (7 rings of 256 cells) over real-looking relief, in the worker.
    {
        const rings = [6, 5, 4, 3, 2, 1, 0].map((k) => ringOf(256, 0.01 * 2 ** k,
            (x, y) => 2000 + 800 * Math.sin(y / 9000) * Math.cos(x / 8000) + 200 * Math.sin(y / 700 + x / 900), 39.5, -105.5));
        const t0 = performance.now();
        const res = skyViewRings(rings);
        const ms = performance.now() - t0;
        console.log(`MEASURE terrain_sky_view_7_rings_ms ${ms.toFixed(0)}`);
        assert.ok(res.rings.every((r) => r.min > 0.2 && r.min <= 1), 'V stays in (0.2, 1]');
        ok(`cost: 7 rings of 256 cells ${ms.toFixed(0)} ms in the worker (once per change of heights, never per Sun move)`);
    }
}

// ── 12. Shadows finer than the mesh (plan 4.2 slice 3) ──────────────────────
{
    const { detailHorizon, fineMarginBytes, encodeMargin, decodeMargin, FINE_MARGIN_GLSL, FINE_SHADOW } = await import('../js/earth-terrain-light.js');
    const { DETAIL, detailBox } = await import('../js/earth-terrain-detail.js');
    // (a) the 16-bit margin: round trip and the shader's decode.
    let worst = 0;
    for (let m = -FINE_SHADOW.range; m <= FINE_SHADOW.range; m += 0.0137) {
        const q = encodeMargin(m), d = decodeMargin(q >> 8, q & 255);
        worst = Math.max(worst, Math.abs(d - m));
    }
    const body = FINE_MARGIN_GLSL.match(/return (.*);/)[1].replace(/ba\.x/g, 'bx').replace(/ba\.y/g, 'by');
    const glsl = new Function('bx', 'by', `return ${body};`);
    let glslWorst = 0;
    for (const m of [-31.5, -3.2, -0.2665, 0, 0.11, 7.7, 31.9]) {
        const q = encodeMargin(m);
        glslWorst = Math.max(glslWorst, Math.abs(glsl((q >> 8) / 255, (q & 255) / 255) - decodeMargin(q >> 8, q & 255)));
    }
    assert.ok(worst < 6e-4 && glslWorst < 1e-9, `margin round trip ${worst}, GLSL ${glslWorst}`);
    ok(`fine margin: 16 bits over ±${FINE_SHADOW.range}° round-trips to ${worst.toExponential(1)}°; the GLSL decode is the JS one`);

    // (b) A WALL THINNER THAN A MESH CELL: a triangular fin 1 mesh cell wide at the base, its crest
    //     half-way between two mesh columns, so every mesh vertex stands at its foot (height 0) and
    //     the mesh margin sees no wall at all — the control. The detail grid (DETAIL × finer) has a
    //     node on the crest. Sun from the west at 20°; truth: shaded where 0 < x − crest < H / tan α.
    const segs = 32, cellDeg = 0.001, span = segs * cellDeg, M = 111_195;
    const box = { latMin: -span / 2, latMax: span / 2, lonMin: -span / 2, lonSpan: span, segs };
    const crestX = (0.5 - 4) * cellDeg * M, halfW = 0.5 * cellDeg * M, H = 200;
    const fin = (x) => Math.max(0, H * (1 - Math.abs(x - crestX) / halfW));
    const heights = (b) => {
        const nv = b.segs + 1, h = new Float32Array(nv * nv), w = new Float32Array(nv * nv).fill(1);
        for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) h[i * nv + j] = fin((b.lonMin + j * b.lonSpan / b.segs) * M);
        return { h, w };
    };
    const { up, east } = localFrame(0, 0), alt = 20, a = alt * D2R;
    const sun = [0, 1, 2].map((k) => Math.sin(a) * up[k] - Math.cos(a) * east[k]);     // from the WEST
    const mesh = heights(box), dbox = detailBox(box), det = heights(dbox);
    const meshL = lightAttributes(mesh.h, mesh.w, box, sun, { curvature: false });
    const fineH = detailHorizon(det.h, det.w, dbox, sun, { curvature: false }).horizon;
    const bytes = fineMarginBytes(new Uint8Array(fineH.length * 4), fineH, meshL.sun.altitudeDeg, false, null, segs, DETAIL);
    const dn = dbox.segs + 1, L = H / Math.tan(a);
    let fineWrong = 0, meshWrong = 0, cases = 0;
    for (let i = 0; i < dn; i++) for (let j = 0; j < dn; j++) {
        const x = (dbox.lonMin + j * dbox.lonSpan / dbox.segs) * M - crestX;
        if (x <= halfW || x > 2 * L) continue;                         // the plain east of the fin, out past the shadow
        const truth = x < L;
        const k = i * dn + j, fm = decodeMargin(bytes[4 * k + 2], bytes[4 * k + 3]);
        // the vertex margin, bilinear at this detail node (what the shader interpolates)
        const fj = j / DETAIL, j0 = Math.min(segs - 1, Math.floor(fj)), t = fj - j0, ii = Math.min(segs, Math.round(i / DETAIL));
        const hz = (1 - t) * meshL.horizon[ii * (segs + 1) + j0] + t * meshL.horizon[ii * (segs + 1) + j0 + 1];
        const mm = meshL.sun.altitudeDeg - hz;
        cases++;
        if ((fm < 0) !== truth) fineWrong++;
        if ((mm < 0) !== truth) meshWrong++;
    }
    const fShare = fineWrong / cases, mShare = meshWrong / cases;
    console.log(`MEASURE terrain_fine_shadow_wrong ${fShare.toFixed(4)}`);
    console.log(`MEASURE terrain_mesh_shadow_wrong ${mShare.toFixed(4)}`);
    assert.ok(mShare > 0.4, `control: the mesh cannot see a fin narrower than its cell (${mShare.toFixed(3)} wrong)`);
    assert.ok(fShare < 0.06, `the detail grid casts its shadow (${fShare.toFixed(3)} wrong)`);
    ok(`a fin narrower than a mesh cell: its shadow ${(100 * (1 - fShare)).toFixed(1)} % right on the detail grid, ${(100 * (1 - mShare)).toFixed(1)} % from the mesh (the control) over ${cases} nodes`);

    // (c) night is not a shadow; an outside horizon handed in shades the whole ring.
    const nb = fineMarginBytes(new Uint8Array(fineH.length * 4), fineH, -5, true, null, segs, DETAIL);
    assert.ok(decodeMargin(nb[2], nb[3]) === FINE_SHADOW.range, 'night: +range');
    const inh = new Float32Array((segs + 1) ** 2).fill(alt + 5);
    const ib = fineMarginBytes(new Uint8Array(fineH.length * 4), fineH, alt, false, inh, segs, DETAIL);
    let allShaded = true;
    for (let k = 0; k < fineH.length; k++) if (decodeMargin(ib[4 * k + 2], ib[4 * k + 3]) > -4.99) allShaded = false;
    assert.ok(allShaded, 'a horizon handed in from outside shades every detail node');
    ok('night reads +range; a horizon handed in from outside the ring shades every detail node');

    // (d) cost: one shipped ring's detail grid (513²) at a low Sun.
    const big = { latMin: 39.4, latMax: 39.6, lonMin: -105.6, lonSpan: 0.2, segs: 512 };
    const nb2 = 513, bh = new Float32Array(nb2 * nb2), bw = new Float32Array(nb2 * nb2).fill(1);
    for (let i = 0; i < nb2; i++) for (let j = 0; j < nb2; j++) bh[i * nb2 + j] = 2000 + 600 * Math.sin(i / 23) * Math.cos(j / 31) + 80 * Math.sin(i / 3.1 + j / 4.3);
    const { up: u2, east: e2 } = localFrame(39.5, -105.5), a2 = 8 * D2R;
    const t0 = performance.now();
    detailHorizon(bh, bw, big, [0, 1, 2].map((k) => Math.sin(a2) * u2[k] + Math.cos(a2) * e2[k]));
    const ms = performance.now() - t0;
    console.log(`MEASURE terrain_fine_shadow_ms ${ms.toFixed(0)}`);
    ok(`cost: one ring's 513² detail grid at a Sun 8° up: ${ms.toFixed(0)} ms in the worker (the finest ${FINE_SHADOW.rings} rings only)`);
}

console.log(`earth-terrain-light: ${pass} checks passed`);
