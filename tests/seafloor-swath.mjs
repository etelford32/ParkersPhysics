/**
 * seafloor-swath.mjs — gates for the ship instrument (js/seafloor/swath.js, SEA_FLOOR_EARTH_PLAN.md S4).
 *
 *   node tests/seafloor-swath.mjs
 *
 * Independent paths and identities, never the kernel against itself:
 *  1. rays: the exact arc layers against a brute-force quadrature of dx = tanθ dz, dt = dz/(c cosθ);
 *     zero gradient is the straight line exactly; a vertical ray is sounder.js's echo time; Snell's p is
 *     kept to the floor; a turning ray is refused; solveBeam inverts traceRay;
 *  2. the straight-ray processor: exact on an isovelocity column, metres wrong on a real one (the
 *     negative control the page shows);
 *  3. absorption: the formula's STRUCTURE (coefficients are from memory and not gated);
 *  4. range: loss monotonic, the fitted figure of merit recovers a planted one, and the spreading-only
 *     control cannot fit a planted absorption cruise;
 *  5. the baked real cruises: the layout decodes exactly, the residuals reproduce the Python bake's
 *     own numbers, the replay paints every cell, and the measured findings are pinned as measured.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as SW from '../js/seafloor/swath.js';
import { buildColumn } from '../js/seafloor/profile.js';
import { travelTime } from '../js/seafloor/sounder.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`); n++; };
const D2R = Math.PI / 180;

// a real-shaped column: warm mixed layer, thermocline, sound channel, adiabatic deep water (UNESCO c)
const Z = [0, 50, 100, 200, 400, 700, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 7000];
const T = [26, 25.5, 22, 15, 9, 5.5, 4.2, 3.0, 2.3, 1.7, 1.5, 1.5, 1.55, 1.65];
const S = Z.map((z) => (z < 200 ? 35.0 : 34.6));
const col = buildColumn({ z: Z, t: T, s: S, lat: 20, floorDepthM: 7000 });
// isovelocity column: every level the same speed (a synthetic c, not through UNESCO)
const iso = { levels: Z.map((z) => ({ z, c: 1500, t: 4, s: 35 })) };
// a single strong linear gradient
const lin = { levels: [{ z: 0, c: 1480 }, { z: 6000, c: 1580 }] };

/** brute-force quadrature of the ray integrals on a piecewise-linear c(z) */
function quad(column, launchDeg, depthM, N = 400000) {
    const L = column.levels, c0 = L[0].c, p = Math.sin(launchDeg * D2R) / c0;
    const cAt = (z) => { if (z <= L[0].z) return L[0].c; for (let i = 1; i < L.length; i++) if (z <= L[i].z) return L[i - 1].c + (L[i].c - L[i - 1].c) * (z - L[i - 1].z) / (L[i].z - L[i - 1].z); return L[L.length - 1].c; };
    let x = 0, t = 0; const h = depthM / N;
    for (let k = 0; k < N; k++) { const z = (k + 0.5) * h, c = cAt(z), s = p * c, ct = Math.sqrt(1 - s * s); x += h * s / ct; t += h / (c * ct); }
    return { x, t };
}

console.log('1. rays');
{
    for (const [name, c] of [['linear', lin], ['real', col]]) for (const a of [0, 20, 45, 60, 70]) {
        const r = SW.traceRay(c, a, 5000), q = quad(c, a, 5000);
        near(r.acrossM, q.x, 1e-3 * Math.max(1, q.x / 1000), `${name} ${a}°: across = quadrature`);
        near(r.oneWayS, q.t, 1e-8 * 1e3, `${name} ${a}°: time = quadrature`);
    }
    for (const a of [0, 30, 65]) {
        const r = SW.traceRay(iso, a, 4000);
        near(r.acrossM, 4000 * Math.tan(a * D2R), 1e-9, `isovelocity ${a}°: straight line`);
        near(r.oneWayS, 4000 / (1500 * Math.cos(a * D2R)), 1e-12, `isovelocity ${a}°: straight time`);
    }
    for (const d of [1000, 4000, 6900]) near(SW.traceRay(col, 0, d).twoWayS, travelTime(col, d), 2e-5 * travelTime(col, d), `vertical ray ≡ sounder.js echo time at ${d} m (trapezoid error only)`);
    const r = SW.traceRay(col, 55, 6000), cb = col.levels.find((l) => l.z === 6000).c;
    near(Math.sin(r.arrivalDeg * D2R) / cb, r.p, 1e-12, "Snell's p kept to the floor");
    ok(SW.traceRay(lin, 85, 6000) === null, 'a ray launched at 85° in a strong gradient turns and is refused, not extrapolated');
    ok(SW.traceRay(col, 30, 8000) === null, 'no ray below the column');
    for (const a of [0, 40, 68]) { const t = SW.traceRay(col, a, 5321); const s = SW.solveBeam(col, a, t.twoWayS); near(s.depthM, 5321, 1e-5, `solveBeam inverts traceRay at ${a}°`); near(s.acrossM, t.acrossM, 1e-5, `… and its across-track at ${a}°`); }
}

console.log('2. straight-ray processing');
{
    for (const a of [0, 45, 70]) { const e = SW.straightRayError(iso, a, 5000); near(e.dz, 0, 1e-9, `isovelocity ${a}°: straight processing exact (dz)`); near(e.dx, 0, 1e-9, `… (dx)`); }
    const e0 = SW.straightRayError(col, 0, 6000), e60 = SW.straightRayError(col, 60, 6000);
    ok(Math.abs(e60.dz) > 50 && Math.abs(e60.dz) > 3 * Math.abs(e0.dz) * Math.cos(60 * D2R),
        `NEGATIVE CONTROL: a real column makes straight-ray processing wrong by ${e60.dz.toFixed(0)} m deep / ${e60.dx.toFixed(0)} m out at 60°, 6 km`);
    ok(e0.dx === 0, 'nadir has no across-track error');
    const fan = SW.rayFan(col, 6000, [-60, -30, 0, 30, 60]);
    ok(fan.every((f) => !f.turned && f.pts.length === 41), 'a fan of five rays reaches a 6 km floor');
    near(fan[0].pts[40][0], -fan[4].pts[40][0], 1e-9, 'the fan is symmetric');
}

console.log('3. absorption (structure only — coefficients unverified)');
{
    ok(SW.SOURCES.francoisGarrison.verified === false, 'Francois–Garrison is marked from memory');
    const a = (f, z = 0, T = 4) => SW.absorptionDbPerKm(f, T, 35, z);
    near(a(0.02) / a(0.01), 4, 0.01, 'well below every relaxation α ∝ f²');
    const t = SW.absorptionDbPerKm(12, 4, 35, 0, 8, true);
    ok(t.f1 > 0.3 && t.f1 < 3 && t.f2 > 20 && t.f2 < 200, `relaxation frequencies boric ${t.f1.toFixed(2)} kHz, MgSO₄ ${t.f2.toFixed(0)} kHz`);
    near(t.total, t.boric + t.mgso4 + t.water, 1e-12, 'total is the three terms');
    let prev = 0, mono = true; for (const f of [1, 3, 10, 30, 100, 300, 1000]) { const v = a(f); if (!(v > prev)) mono = false; prev = v; }
    ok(mono, 'α rises with frequency');
    ok(a(30, 5000) < a(30, 0), 'pressure lowers α');
    const hi = SW.absorptionDbPerKm(5000, 4, 35, 0, 8, true);
    ok(hi.water / hi.total > 0.5, 'at MHz the pure-water term dominates');
    ok(SW.columnAbsorption(col, 12, 5000) > 0, 'a column path mean exists');
}

console.log('4. range-limited swath');
{
    let prev = -Infinity, mono = true; for (let th = 0; th < 85; th += 5) { const L = SW.swathLoss(th, 4000, 2); if (!(L > prev)) mono = false; prev = L; } ok(mono, 'loss rises with angle');
    ok(SW.outerAngle(8000, 2, 125, 75) < SW.outerAngle(3000, 2, 125, 75), 'deeper water → narrower swath');
    // a planted cruise: outer angles generated from a known fom and absorption
    const fom = 140, alpha = 1.2, mk = (al) => {
        const P = { n: 0, px: [], pz: [], sx: [], sz: [], nadir: [] };
        for (let d = 1500; d <= 8000; d += 10) { const th = SW.outerAngle(d, al, fom, 70); const x = Math.round(d * Math.tan(th * D2R)); P.px.push(-x); P.sx.push(x); P.pz.push(d); P.sz.push(d); P.nadir.push(d); P.n++; }
        return { pings: P };
    };
    const planted = mk(alpha);
    const m = SW.swathModel(planted, () => alpha);
    near(m.fom, fom, 0.3, 'the fitted figure of merit recovers the planted one');
    ok(m.testRmsDeg < 0.5, `deep half predicted from the shallow half (rms ${m.testRmsDeg.toFixed(2)}°)`);
    const ctl = SW.swathModel(planted, () => 0);
    ok(ctl.testRmsDeg > 3 * m.testRmsDeg + 0.5, `NEGATIVE CONTROL: spreading only cannot predict an absorbing cruise (rms ${ctl.testRmsDeg.toFixed(2)}°)`);
}

console.log('5. the baked cruises');
{
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seafloor/multibeam-index.json'), 'utf8'));
    ok(idx.sites.length >= 8, `${idx.sites.length} sites have a decoded cruise`);
    for (const meta of idx.sites) {
        ok(meta.files.every((f) => f.sha256 && f.sha256.length === 64), `${meta.id}: every file pinned`);
        const acc = meta.files.filter((f) => f.accepted);
        ok(acc.length && acc.every((f) => f.check.good === f.check.inf_good && f.check.null === f.check.inf_zero && f.check.flagged === f.check.inf_flagged),
            `${meta.id}: every accepted file's beam counts equal MB-System's .inf (${acc.length}/${meta.files.length})`);
        const mb = SW.decodeMultibeam(meta, zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/seafloor', meta.file))));
        const R = SW.residuals(mb), ref = meta.reference;
        assert.equal(R.all.n, ref.ocean_cells, `${meta.id}: residual cells`);
        near(R.all.median, ref.median_residual_m, 1e-9, `${meta.id}: median residual reproduces the bake`);
        near(R.all.mad, ref.mad_m, 2e-3, `${meta.id}: robust spread reproduces the bake`);
        let meas = 0, cred = 0; for (let k = 0; k < mb.cells.n; k++) { meas += SW.isMeasuredInSrtm(mb, k); cred += SW.isCreditedInSrtm(mb, k); }
        assert.equal(meas, ref.srtm_measured); assert.equal(cred, ref.srtm_credited); n += 2;
        const rp = SW.replayIndex(mb);
        assert.equal(rp.paintedBy(Number.MAX_SAFE_INTEGER), mb.cells.n); assert.equal(rp.paintedBy(-1), 0); n += 2;
        let ascending = true; for (let i = 1; i < mb.pings.n; i++) if (mb.pings.ord[i] <= mb.pings.ord[i - 1]) ascending = false;
        ok(ascending, `${meta.id}: the track is in time order`);
        console.log(`   ${meta.id.padEnd(12)} ${meta.cruise.padEnd(9)} cells ${String(mb.cells.n).padStart(6)}  ship − grid ${R.all.median} m ± ${R.all.mad.toFixed(1)}  `
            + `(credited ${R.credited.n} ${R.credited.median} · other source ${R.otherSource.n} ${R.otherSource.median} · predicted ${R.predicted.n} ${R.predicted.median})`);
    }
}

// MEASURED 2026-11-30 (pinned as measured, not a target): where a cruise mapped cells SRTM15+ marks
// 'predicted', the grid agrees on average but scatters more than on the cells it credits — at every
// site with ≥ 100 such cells.
{
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seafloor/multibeam-index.json'), 'utf8'));
    let s100 = 0, w = 0;
    for (const meta of idx.sites) {
        const R = SW.residuals(SW.decodeMultibeam(meta, zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/seafloor', meta.file)))));
        if (R.predicted.n >= 100) { s100++; if (R.predicted.mad > R.credited.mad && Math.abs(R.predicted.median) < 20) w++; }
    }
    ok(s100 >= 8 && w === s100, `MEASURED: 'predicted' cells a ship mapped agree on average but scatter more, at ${w} of ${s100} sites`);
}

// MEASURED 2026-11-30 (pinned as measured, never a target): on every hull-mounted cruise whose sonar the
// archive names, the Lambert + absorption range model fitted on the shallow half does NOT predict the
// deep half better than spreading alone (2–15° rms) — the operator's angle settings and the nadir echo
// the model lacks govern real swaths. Evaluated on one standard column so the gate is reproducible.
{
    const Zs = [0, 50, 100, 200, 400, 700, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000];
    const Ts = [26, 25.5, 22, 15, 9, 5.5, 4.2, 3.0, 2.3, 1.7, 1.5, 1.5, 1.55, 1.65, 1.75, 1.85, 1.95, 2.05];
    const std = buildColumn({ z: Zs, t: Ts, s: Zs.map((q) => (q < 200 ? 35 : 34.6)), lat: 20, floorDepthM: 11000 });
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seafloor/multibeam-index.json'), 'utf8'));
    let tried = 0, beaten = 0;
    for (const meta of idx.sites) {
        const k = SW.sonarKHz(meta); if (!k || /MR1/i.test(meta.sonar || '')) continue;
        const mb = SW.decodeMultibeam(meta, zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/seafloor', meta.file))));
        const a = SW.swathModel(mb, (d) => SW.columnAbsorption(std, k.kHz, d)), c = SW.swathModel(mb, () => 0);
        if (!a || a.fom == null) continue;
        tried++; if (a.testRmsDeg + 0.5 < c.testRmsDeg) beaten++;
    }
    ok(tried >= 6 && beaten === 0, `MEASURED: absorption beats spreading alone on ${beaten} of ${tried} real cruises`);
}

console.log(`\n${n} checks passed`);
