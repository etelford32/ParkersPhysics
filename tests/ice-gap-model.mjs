// tests/ice-gap-model.mjs — the MODEL of the flow in ITS_LIVE's Antarctic hole (js/ice-gap-model.js).
// Run: node tests/ice-gap-model.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as F from '../js/ice-sheet-flow.js';
import * as M from '../js/ice-gap-model.js';
import { build, HOLDOUTS } from '../scripts/build-ice-gap-model.mjs';

const ROOT = new URL('../', import.meta.url), rd = (p) => readFileSync(new URL(p, ROOT));
let groups = 0; const ok = (name) => { groups++; console.log(`ok  ${name}`); };

// ── 1. the harmonic fill is harmonic ─────────────────────────────────────────
{
    // a linear field is harmonic: a hole cut in it must come back as the same plane
    const nx = 60, ny = 50, val = new Float32Array(nx * ny), fill = new Uint8Array(nx * ny), truth = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; truth[k] = val[k] = 0.03 * i - 0.02 * j + 1; if (Math.hypot(i - 30, j - 25) < 15) { fill[k] = 1; val[k] = NaN; } }
    const run = M.harmonicFill(val, fill, nx, ny, { tol: 2e-6 });
    let worst = 0; for (let k = 0; k < nx * ny; k++) if (fill[k]) worst = Math.max(worst, Math.abs(val[k] - truth[k]));
    assert.ok(worst < 2e-4, `plane recovered (worst ${worst})`); assert.ok(run.iterations < M.GAP_MODEL.maxIter, 'converged');
    // and x² − y² (harmonic, curved)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i, x = i / 30 - 1, y = j / 30 - 0.8; truth[k] = x * x - y * y; val[k] = fill[k] ? NaN : truth[k]; }
    M.harmonicFill(val, fill, nx, ny, { tol: 2e-6 });
    worst = 0; for (let k = 0; k < nx * ny; k++) if (fill[k]) worst = Math.max(worst, Math.abs(val[k] - truth[k]));
    assert.ok(worst < 2e-3, `x²−y² recovered (worst ${worst})`);
    // NEGATIVE CONTROL: a NON-harmonic field (x² + y²) must NOT come back — the fill is not a general interpolator
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i, x = i / 30 - 1, y = j / 30 - 0.8; truth[k] = x * x + y * y; val[k] = fill[k] ? NaN : truth[k]; }
    M.harmonicFill(val, fill, nx, ny, { tol: 2e-6 });
    worst = 0; for (let k = 0; k < nx * ny; k++) if (fill[k]) worst = Math.max(worst, Math.abs(val[k] - truth[k]));
    assert.ok(worst > 0.1, `control: x²+y² is not recovered (worst ${worst})`);
    // a hole with no boundary stays NaN, never a number
    const v2 = new Float32Array(16).fill(NaN), f2 = new Uint8Array(16).fill(1); M.harmonicFill(v2, f2, 4, 4);
    assert.ok(v2.every(Number.isNaN));
    ok('harmonic fill: planes and x²−y² recovered, x²+y² not, an unbounded hole stays empty');
}

// ── 2. downslope direction and its conventions ───────────────────────────────
{
    const nx = 40, ny = 30, h = new Float32Array(nx * ny), dx = 1000, dy = 1000;
    // surface falling toward +x (east on the grid) and toward the TOP rows (+y): downslope = atan2(+1, +1) = 45°
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = -2 * i + 2 * j;
    const a = M.downslope(h, nx, ny, dx, dy)[15 * nx + 20];
    assert.ok(Math.abs(a - Math.PI / 4) < 1e-6, `45° (${a})`);
    assert.ok(Number.isNaN(M.downslope(new Float32Array(nx * ny), nx, ny, dx, dy)[15 * nx + 20]), 'flat → NaN');
    assert.equal(M.dirByte(0), 0); assert.equal(M.dirByte(Math.PI), 128); assert.equal(M.dirByte(-Math.PI / 2), 192); assert.equal(M.dirByte(2 * Math.PI - 1e-9), 0);
    assert.ok(Math.abs(M.angleBetweenDeg(0.1, 2 * Math.PI - 0.1) - 0.2 * 180 / Math.PI) < 1e-9);
    // EPSG:3031: +y runs toward 0° E, +x toward 90° E, −x toward 90° W
    assert.equal(M.headingMeridianDeg(Math.PI / 2), 0); assert.equal(M.headingMeridianDeg(0), 90); assert.equal(M.headingMeridianDeg(Math.PI), -90); assert.equal(M.headingMeridianDeg(-Math.PI / 2), 180);
    for (const lon of [-140, -39, 0, 77, 180]) {      // …checked against the projection itself: a step from the pole toward lon
        const [x, y] = F.project(3031, -89, lon); const got = M.headingMeridianDeg(Math.atan2(y, x));
        assert.ok(Math.abs(((got - lon + 540) % 360) - 180) < 1e-6, `meridian ${lon} → ${got}`);
    }
    // blur keeps a constant and the total of an interior bump
    const c = new Float32Array(nx * ny).fill(7); assert.ok(M.blur(c, nx, ny, 2).every(v => Math.abs(v - 7) < 1e-5));
    const b = new Float32Array(nx * ny); b[15 * nx + 20] = 100; const bb = M.blur(b, nx, ny, 1.5); let s = 0; for (const v of bb) s += v;
    assert.ok(Math.abs(s - 100) < 1e-3 && bb[15 * nx + 20] < 20);
    ok('downslope direction, direction bytes, heading meridian against the projection, blur');
}

// ── 3. the committed model is the kernel's, and it never touches the measurement ──
const index = JSON.parse(rd('data/glaciers/icesheets/index.json')), meta = index.sheets.find(s => s.id === 'antarctica');
const sheet = F.decodeSheet(meta, new Uint8Array(gunzipSync(rd('data/glaciers/icesheets/antarctica.bin.gz'))), index.encoding);
const mj = JSON.parse(rd('data/glaciers/icesheets/antarctica-model.json')), model = M.decodeModel(mj, new Uint8Array(gunzipSync(rd('data/glaciers/icesheets/antarctica-model.bin.gz'))));
{
    const fresh = build();
    assert.deepEqual(fresh.json, mj, 'committed model JSON is stale — run node scripts/build-ice-gap-model.mjs');
    let n = 0, overlap = 0, outside = 0; const gap = F.poleGap(sheet);
    for (let b = 0; b < model.h; b++) for (let a = 0; a < model.w; a++) {
        if (!model.speed[b * model.w + a]) continue; n++;
        const i = a + model.i0, j = b + model.j0, k = j * sheet.nx + i; if (sheet.speed[k]) overlap++;
        const [x, y] = F.xyOfPixel(sheet, i + 0.5, j + 0.5); if (Math.hypot(x, y) >= gap.rhoM * M.GAP_MODEL.reach) outside++;
    }
    assert.equal(n, mj.cells); assert.equal(overlap, 0, 'a modelled cell never overlaps a measured one'); assert.equal(outside, 0);
    // every cell inside the gap circle is modelled (the hole is filled, not partly)
    let inGap = 0, inGapModelled = 0;
    for (let j = 0; j < sheet.ny; j++) for (let i = 0; i < sheet.nx; i++) {
        const [x, y] = F.xyOfPixel(sheet, i + 0.5, j + 0.5); if (Math.hypot(x, y) >= gap.rhoM) continue;
        inGap++; if (M.modelAtCell(model, sheet.logMax, i, j)) inGapModelled++;
    }
    assert.ok(inGapModelled / inGap > 0.999, `gap filled ${inGapModelled}/${inGap}`);
    // flowView is a COPY: the sheet's own arrays are byte-identical afterwards, measured cells unchanged in the view
    const before = Buffer.from(sheet.speed).toString('base64').length, sp0 = Uint8Array.from(sheet.speed), v = M.flowView(sheet, model);
    assert.deepEqual(sheet.speed, sp0); assert.ok(before > 0); assert.notEqual(v.speed, sheet.speed);
    let changed = 0, wrong = 0; for (let k = 0; k < sp0.length; k++) { if (v.speed[k] !== sp0[k]) { changed++; if (sp0[k] || !v.modelled[k]) wrong++; } }
    assert.equal(changed, mj.cells); assert.equal(wrong, 0);
    assert.equal(F.sampleAt(sheet, -90, 0).v >= 0, false, 'the kernel still reports the pole as unmeasured');
    assert.throws(() => M.decodeModel({ format: 'x' }, new Uint8Array(2)));
    ok(`the committed model: ${mj.cells} cells, reproduced by the kernel, no overlap with a measurement, measured arrays untouched`);
}

// ── 4. the scores are what the page prints, and they have teeth ─────────────
{
    const s = mj.scores, int = s.interior;
    console.log(`MEASURE gap_dir_ring_median_deg ${s.direction_ring.median_deg}`);
    console.log(`MEASURE gap_holdout_speed_factor ${int.speed_factor}`);
    console.log(`MEASURE gap_holdout_speed_factor_worst ${int.speed_factor_worst}`);
    console.log(`MEASURE gap_pole_speed_m_yr ${mj.modelled.pole.v_m_yr}`);
    assert.ok(s.direction_ring.n > 50000 && s.direction_ring.median_deg < 20 && s.direction_ring.within_30deg > 0.6);
    assert.equal(s.holdouts.length, HOLDOUTS.length);
    for (const h of s.holdouts) {
        assert.ok(h.n > 30000, `${h.id}: enough measured cells`);
        assert.ok(h.speed_factor < h.flat_factor, `${h.id}: the fill beats one flat speed (${h.speed_factor} vs ${h.flat_factor})`);
    }
    assert.ok(int.speed_factor_worst < 2 && int.dir_median_deg < 20, 'interior hold-outs');
    // pinned as MEASURED, not a target: West Antarctica (fast, channelled) is where the smooth fill is poor
    const west = s.holdouts.find(h => h.id === 'west-antarctica'); assert.ok(west.speed_factor > 2, 'the hard case stays recorded as hard');
    // NEGATIVE CONTROLS for the direction: uphill (reversed) and a mirrored surface must score far worse
    const gap = F.poleGap(sheet);
    const { decodeRelief, reliefAt } = await import('../js/earth-relief.js');
    const relief = decodeRelief(JSON.parse(rd('assets/earth/relief16-5m.json')), new Uint8Array(gunzipSync(rd('assets/earth/relief16-5m.bin.gz'))));
    const ang = M.slopeDirection(sheet, (la, lo) => reliefAt(relief, la, lo));
    const good = M.directionScore(sheet, ang, gap.rhoM, gap.rhoM * 2.2);
    assert.ok(Math.abs(good.medianDeg - s.direction_ring.median_deg) < 0.06);
    const up = M.directionScore(sheet, ang.map(a => a + Math.PI), gap.rhoM, gap.rhoM * 2.2);
    const mir = M.directionScore(sheet, M.slopeDirection(sheet, (la, lo) => reliefAt(relief, la, -lo)), gap.rhoM, gap.rhoM * 2.2);
    assert.ok(up.medianDeg > 150, `control: uphill ${up.medianDeg}`); assert.ok(mir.medianDeg > 60, `control: east–west mirrored surface ${mir.medianDeg}`);
    // the words the pages print come from the scores
    const d = M.describeModel({ v: mj.modelled.pole.v_m_yr, towardLonDeg: mj.modelled.pole.toward_lon_deg, scores: s });
    assert.ok(d.score.includes(`×${int.speed_factor}`) && d.score.includes(`${s.direction_ring.median_deg}°`) && /Modelled, not measured/.test(d.method));
    assert.equal(M.describeModel({ v: 12.3, towardLonDeg: -39 }).toward, '39° W'); assert.equal(M.describeModel({ v: 3.21, towardLonDeg: 120 }).speed, '≈ 3.2 m/yr');
    ok(`scores: direction ${s.direction_ring.median_deg}° beside the hole (uphill ${up.medianDeg.toFixed(0)}°, mirrored ${mir.medianDeg.toFixed(0)}°); interior hold-outs ×${int.speed_factor} (worst ×${int.speed_factor_worst}); West Antarctica ×${west.speed_factor}`);
}

// ── 5. the kernel stays pure and apart from the measurement ─────────────────
{
    const src = readFileSync(new URL('../js/ice-gap-model.js', import.meta.url), 'utf8');
    assert.ok(!/\bdocument\b|\bfetch\(|from 'three'/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'pure');
    const flow = readFileSync(new URL('../js/ice-sheet-flow.js', import.meta.url), 'utf8');
    assert.ok(!/ice-gap-model/.test(flow), 'the measured kernel never imports the model');
    assert.equal(M.GAP_MODEL.verified, false);
    ok('kernel is pure; the measurement kernel does not know the model');
}
console.log(`\n${groups} groups passed`);
