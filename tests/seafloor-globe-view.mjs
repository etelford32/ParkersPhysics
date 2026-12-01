/**
 * seafloor-globe-view.mjs — gates for the globe's zoom and close-range rules (js/seafloor/globe-view.js).
 *
 *   node tests/seafloor-globe-view.mjs
 *
 *  1. drag rotation is the OLD law over the old range (the owner asked for no change to it);
 *  2. the drawn exaggeration: the reader's above the ramp, continuous, monotone, never under 1×, and the
 *     drawn relief span stays under a third of the camera height (the 12 km/× first try is the control);
 *  3. the wheel: symmetric log steps, line/page modes, an exact exponential ease that lands on its target;
 *  4. tile zoom: the first zoom whose pixel is no coarser than the grid;
 *  5. the patch plan: covers the nadir view, square on the ground, on the √2 ladder, snapped, wraps the
 *     date line, refuses the poles and the far field; patchElevationAt is bilinear exactly;
 *  6. the colours: worldTexture is byte-identical to before the refactor (sha pinned), and gridTexture
 *     paints the same pixels as worldTexture where the two grids coincide.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as GV from '../js/seafloor/globe-view.js';
import { decodeWorld } from '../js/seafloor/bathy.js';
import { worldTexture, gridTexture } from '../js/seafloor/page-model.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`); n++; };

console.log('1. drag rotation unchanged over the old range');
{
    const old = (d) => Math.max(0.08, Math.min(1, (d - 1) / 1.6));
    let worst = 0;
    for (let d = 1.22; d <= 14; d += 0.01) worst = Math.max(worst, Math.abs(GV.rotateSpeedFor(d) - old(d)));
    ok(worst === 0, `rotateSpeedFor ≡ the old law for d ≥ 1.22 (worst ${worst})`);
    ok(GV.rotateSpeedFor(GV.MIN_DIST_R) < 0.01 && GV.rotateSpeedFor(GV.MIN_DIST_R) > 0, 'below the old range it keeps falling with height (the old 0.08 floor would sweep 3 000 km per drag at 25 km)');
}

console.log('2. the drawn exaggeration');
{
    for (const u of [1, 5, 30, 60]) {
        const r = GV.rampKm(u);
        ok(GV.effectiveExaggeration(u, r * 1.01) === u && GV.effectiveExaggeration(u, 5e4) === u, `×${u}: the reader's value above ${r} km`);
        near(GV.effectiveExaggeration(u, r * (1 - 1e-9)), u, 1e-6, `×${u}: continuous at the ramp`);
        let prev = 0, mono = true, floor = true;
        for (let a = GV.FLOOR_KM; a < 2 * r; a *= 1.01) { const e = GV.effectiveExaggeration(u, a); if (e < prev - 1e-12) mono = false; if (e < 1) floor = false; prev = e; }
        ok(mono && floor, `×${u}: monotone in height, never under 1×`);
    }
    const SPAN_KM = 20;                                   // −11 km trench to +9 km summit
    let worst = 0;
    for (let a = GV.FLOOR_KM; a <= GV.rampKm(60); a *= 1.01) if (GV.effectiveExaggeration(60, a) > 1) worst = Math.max(worst, SPAN_KM * GV.effectiveExaggeration(60, a) / a);
    ok(worst <= 1 / 3 + 1e-9, `wherever the relief is exaggerated, its drawn span is ≤ a third of the camera height (worst ${worst.toFixed(3)}); below 60 km it is true scale`);
    ok(GV.EVEREST_M / 1000 * GV.effectiveExaggeration(30, GV.FLOOR_KM) < GV.FLOOR_KM, 'Everest stays under the camera at the floor');
    const firstTry = (u, a) => Math.min(u, Math.max(1, a / 12));
    ok(SPAN_KM * firstTry(30, 400) / 400 > 1, 'NEGATIVE CONTROL: the 12 km/× first try draws a relief span taller than the camera height at 400 km');
}

console.log('3. the wheel');
{
    near(GV.wheelLogStep(100) + GV.wheelLogStep(-100), 0, 1e-15, 'in and out by one notch cancel');
    near(GV.wheelLogStep(3, 1), GV.wheelLogStep(120), 1e-15, 'line mode = 40 px a line');
    ok(GV.wheelLogStep(1e6) === GV.WHEEL_MAX_LOG && GV.wheelLogStep(-1e6) === -GV.WHEEL_MAX_LOG, 'one event is capped');
    ok(GV.clampLogAlt(-99) === Math.log(GV.FLOOR_KM) && GV.clampLogAlt(99) === GV.LOG_ALT_MAX, 'the target stays between 25 km and 14 R');
    near((GV.easeLogAlt(1, 0, GV.ZOOM_TAU_MS) - 0) / 1, Math.exp(-1), 1e-12, 'after one time constant e⁻¹ of the step is left');
    const a = GV.easeLogAlt(GV.easeLogAlt(1, 0, 40), 0, 60), b = GV.easeLogAlt(1, 0, 100);
    near(a, b, 1e-12, 'frame-rate independent: 40 + 60 ms = 100 ms');
    let L = 2; for (let i = 0; i < 200; i++) L = GV.easeLogAlt(L, 0, 16);
    ok(L === 0, 'the ease LANDS on its target (the page then marks the zoom finished)');
}

console.log('4. tile zoom');
{
    for (const step of [0.002, 0.004, 0.01, 0.05, 0.1]) {
        const z = GV.tileZoomFor(step), px = (zz) => 360 / (GV.TERRAIN_TILE_PX * 2 ** zz);
        ok(px(z) <= step * (1 + 1e-9) && (z === GV.TILE_Z_MIN || px(z - 1) > step), `step ${step}°: z ${z} is the first zoom no coarser than the grid`);
    }
}

console.log('5. the patch plan');
{
    ok(GV.patchPlan(0, 0, GV.PATCH_ALT_KM) === null && GV.patchPlan(85, 0, 100) === null, 'none above 1 500 km or past 80°');
    const fovHalf = 16 * Math.PI / 180;
    for (const alt of [30, 80, 200, 600, 1400]) for (const lat of [0, 40, 70]) {
        const p = GV.patchPlan(lat, 30, alt);
        ok(p.halfLat * 111.2 >= alt * Math.tan(fovHalf) * 0.99, `alt ${alt} km, lat ${lat}: covers the nadir view (±${(alt * Math.tan(fovHalf)).toFixed(0)} km)`);
        near(p.halfLon * Math.cos(p.centre.lat * Math.PI / 180), p.halfLat, p.step_deg * Math.cos(p.centre.lat * Math.PI / 180) + 1e-9, `alt ${alt}, lat ${lat}: square on the ground`);
        near(Math.log(p.halfLat / GV.PATCH_MIN_HALF_DEG) / Math.log(Math.SQRT2) % 1, 0, 1e-9, 'on the √2 ladder');
        ok(p.ny === GV.PATCH_ROWS + 1 && p.nx % 2 === 1 && p.nx <= GV.PATCH_MAX_NX, 'node counts');
    }
    const a = GV.patchPlan(10, 20, 300), b = GV.patchPlan(10 + a.step_deg, 20 + a.step_deg, 300);
    ok(a.key === b.key, 'a one-cell move keeps the same patch (8-cell snap)');
    const w = GV.patchPlan(0.2, 179.95, 100);
    ok(GV.patchCovers(w, 0.2, -179.9) && GV.patchCovers(w, 0.2, 179.9) && !GV.patchCovers(w, 0.2, 170), 'the date line: covered on both sides');
    ok(GV.patchPlan(0, 0, 100).source === 'srtm15' && GV.patchPlan(0, 0, 1000).source === 'terrain', 'the 15″ archive only for the small patches');
    // bilinear identity on a plane, across the date line
    const z = new Int16Array(w.nx * w.ny); for (let j = 0; j < w.ny; j++) for (let i = 0; i < w.nx; i++) z[j * w.nx + i] = 3 * i - 2 * j;
    const at = (lat, lon) => { let dl = ((lon - w.west) % 360 + 360) % 360; return 3 * dl / w.step_deg - 2 * (w.north - lat) / w.step_deg; };
    for (const [lat, lon] of [[0.2, 179.95], [0.1, -179.93], [0.5, 179.7]]) near(GV.patchElevationAt({ plan: w, z }, lat, lon), at(lat, lon), 1e-6, `patchElevationAt bilinear at ${lat}, ${lon}`);
    ok(GV.patchElevationAt({ plan: w, z }, 5, 0) === null, 'outside the patch: null');
}

console.log('6. the colours');
{
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seafloor/index.json'), 'utf8'));
    const world = decodeWorld(idx.world, zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/seafloor', idx.world.file))));
    const wt = worldTexture(world);
    ok(crypto.createHash('sha256').update(wt).digest('hex') === 'dd0987a9b06f658be5a06025fe560dfec88d061b1354df9d81d2c6df0aca0c14', 'worldTexture is byte-identical to before the gridTexture refactor');
    // a node-centred sub-grid lying exactly on world cells: interior pixels must match
    const i0 = 400, j0 = 300, nx = 60, ny = 40, sub = new Int16Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sub[j * nx + i] = world.z[(j0 + j) * world.nx + i0 + i];
    const gt = gridTexture({ z: sub, nx, ny, step: world.step, north: 90 - (j0 + 0.5) * world.step });
    let diff = 0;
    for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) for (let c = 0; c < 4; c++) if (gt[(j * nx + i) * 4 + c] !== wt[((j0 + j) * world.nx + i0 + i) * 4 + c]) diff++;
    ok(diff === 0, 'gridTexture paints the same ramp + hillshade as the globe where the grids coincide');
}

console.log(`\n${n} checks passed`);
