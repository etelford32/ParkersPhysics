/**
 * seafloor-survey.mjs — gates for the survey simulator (js/seafloor/survey.js, SEA_FLOOR_EARTH_PLAN.md S5).
 *
 *   node tests/seafloor-survey.mjs
 *
 * Identities, independent paths and negative controls:
 *  1. the lawnmower on a RASTERISED flat floor (an independent painter, not the kernel): the strips
 *     cover exactly swath × track length with zero overlap, leave no gap for any overlap ≥ 0, and
 *     DO leave gaps at negative overlap (the control); line length × spacing = area;
 *  2. a deeper band needs fewer lines (constant swath ratio ⇒ line length ∝ 1/depth);
 *  3. a drawn line over a synthetic constant-depth ocean sweeps swath × length and its NEW area is
 *     the unmeasured share of that; land sweeps nothing;
 *  4. the fleet timeline conserves area and never decreases; an unlimited fleet finishes in year 1;
 *  5. the baked inputs reproduce from the repo and their totals equal coverage.json's 15″ totals;
 *     the swath law comes from the real cruises and outside their depths is HELD, flagged;
 *  6. the gravity-error grid against the site windows' own error plane (two bakes, one source);
 *  7. measured results pinned as measured, and the published comparison stays unverified.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as SV from '../js/seafloor/survey.js';
import { decodeWindow } from '../js/seafloor/gravity-depth.js';
import { build } from '../scripts/build-seafloor-survey.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`); n++; };
const inputs = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seafloor/survey-inputs.json'), 'utf8'));

console.log('1. lawnmower on a rasterised flat floor');
{
    // independent painter: an L km square at depth d, lines run north–south, each paints a strip of width W
    const paint = (L, W, spacing, res = 0.05) => {
        const N = Math.round(L / res), hit = new Uint8Array(N * N);
        for (let x = W / 2 - 1e-9; x - W / 2 < L; x += spacing) {
            const i0 = Math.max(0, Math.ceil((x - W / 2) / res - 0.5)), i1 = Math.min(N - 1, Math.floor((x + W / 2) / res - 0.5));
            for (let i = i0; i <= i1; i++) for (let j = 0; j < N; j++) hit[j * N + i]++;
        }
        let covered = 0, sum = 0; for (const h of hit) { if (h) covered++; sum += h; }
        return { gapShare: 1 - covered / hit.length, paintedKm2: sum * res * res };
    };
    const L = 20, W = 2;                                   // km
    for (const ov of [0, 0.1, 0.4]) {
        const lm = SV.lawnmower({ areaKm2: L * L, swathM: W * 1000, overlap: ov, transitShare: 0 });
        near(lm.lineKm * lm.spacingKm, L * L, 1e-9, `line length × spacing = area (overlap ${ov})`);
        const r = paint(L, W, lm.spacingKm);
        ok(r.gapShare === 0, `overlap ${ov}: no gap anywhere`);
        if (ov === 0) near(r.paintedKm2, W * L * (L / W), 0.02 * L * L, 'overlap 0: painted area = swath × track length');
    }
    const neg = paint(L, W, W * 1.2);
    ok(neg.gapShare > 0.1, `NEGATIVE CONTROL: overlap −0.2 leaves gaps (${(neg.gapShare * 100).toFixed(0)} %)`);
    const a = SV.lawnmower({ areaKm2: 1000, swathM: 10000, speedKn: 10, transitShare: 0 }), b = SV.lawnmower({ areaKm2: 1000, swathM: 10000, speedKn: 5, transitShare: 0 });
    near(b.days / a.days, 2, 1e-12, 'half the speed, twice the days');
    ok(SV.lawnmower({ areaKm2: 1, swathM: 1000, overlap: 1 }) === null, 'overlap 1 refused (no progress)');
}

console.log('2. deeper water, fewer lines');
{
    const law = [{ fromM: 0, toM: 11000, ratio: 3, p25: 2.5, p75: 3.5 }];
    const l2 = SV.lawnmower({ areaKm2: 1e4, swathM: SV.swathWidthM(law, 2000) }), l6 = SV.lawnmower({ areaKm2: 1e4, swathM: SV.swathWidthM(law, 6000) });
    near(l2.lineKm / l6.lineKm, 3, 1e-12, 'line length ∝ 1/depth at a constant swath ratio');
    const t = inputs.swathLaw.law['12kHz'];
    ok(SV.swathRatio(t, 500).held && !SV.swathRatio(t, 4200).held && SV.swathRatio(t, 10500).held, 'outside the cruises\' depths the law is HELD and flagged');
    near(SV.swathRatio(t, 500).ratio, t[0].ratio, 0, 'held value is the nearest measured bin');
}

console.log('3. a drawn line');
{
    const nx = 360, ny = 180, depth = 4000;
    const world = { nx, ny, step: 1, z: new Int16Array(nx * ny).fill(-depth) };
    for (let j = 0; j < ny; j++) for (let i = 180; i < 200; i++) world.z[j * nx + i] = 500;    // a land strip 0–20°E
    const cov = { nx: 2880, ny: 1440, step: 0.125, frac: new Uint8Array(2880 * 1440).fill(50), share: new Uint8Array(2880 * 1440).fill(250), dom: new Uint8Array(2880 * 1440).fill(0) };
    const law = [{ fromM: 0, toM: 11000, ratio: 3, p25: 3, p75: 3 }];
    const r = SV.surveyLine(world, cov, { lat: 0, lon: -40 }, { lat: 0, lon: -20 }, { law, stepKm: 1 });
    near(r.sweptKm2, 12 * r.lengthKm, 1e-6 * r.sweptKm2, 'swept = swath × length over a flat floor');
    near(r.newKm2, r.sweptKm2 * 0.8, 1e-6 * r.sweptKm2, 'new = swept × unmeasured share (cells 20 % measured)');
    const land = SV.surveyLine(world, cov, { lat: 0, lon: 2 }, { lat: 0, lon: 18 }, { law, stepKm: 1 });
    ok(land.sweptKm2 === 0 && land.oceanKm === 0, 'a line over land sweeps nothing');
    near(r.days * 24 * 10 * SV.KNOT_KMH, r.oceanKm, 1e-9, 'hours × speed = ocean distance');
}

console.log('4. the fleet timeline');
{
    const t = SV.fleetTimeline(inputs, [{ platform: 'ship', count: 10 }]);
    let mono = true; for (let i = 1; i < t.series.length; i++) if (t.series[i].fraction < t.series[i - 1].fraction - 1e-12) mono = false;
    ok(mono, 'measured share never decreases');
    near(t.series[0].fraction, inputs.ocean.measuredKm2 / inputs.ocean.oceanKm2, 1e-12, 'year 0 is today\'s measured share');
    const huge = SV.fleetTimeline(inputs, [{ platform: 'ship', count: 1e6 }], { years: 3 });
    const deepLeft = inputs.bands.filter((b) => b.toM > 200).reduce((s, b) => s + Math.max(0, b.oceanKm2 - b.measuredKm2), 0);
    ok(huge.doneYear === 1, 'an unlimited fleet finishes in year 1');
    near(huge.series[1].fraction, (inputs.ocean.measuredKm2 + deepLeft) / inputs.ocean.oceanKm2, 1e-9, 'area conserved: done = measured + everything deeper than 200 m');
    const deep = SV.fleetTimeline(inputs, [{ platform: 'ship', count: 10 }], { order: 'deep-first', years: 5 }), shallow = SV.fleetTimeline(inputs, [{ platform: 'ship', count: 10 }], { order: 'shallow-first', years: 5 });
    ok(deep.series[5].fraction > shallow.series[5].fraction, 'deep-first maps more in 5 years (wider swaths)');
    ok(SV.NOT_PLATFORMS.some((p) => p.id === 'argo'), 'Deep Argo floats are not a mapping platform, and the module says why');
}

console.log('5. the baked inputs');
{
    const fresh = JSON.stringify(build(), null, 1) + '\n';
    ok(fresh === fs.readFileSync(path.join(ROOT, 'data/seafloor/survey-inputs.json'), 'utf8'), 'survey-inputs.json reproduces from the repo');
    const o = inputs.ocean;
    near(o.oceanKm2 / o.bake15sOceanKm2, 1, 1e-4, 'ocean total = the 15″ bake\'s');
    near(o.measuredKm2 / o.bake15sMeasuredKm2, 1, 2e-3, 'measured total = the 15″ bake\'s (the 1/250 quantisation)');
    const law = inputs.swathLaw;
    ok(law.cruises.filter((c) => c.used).length >= 5 && law.cruises.some((c) => !c.used && c.why === 'towed sonar'), 'law from the real cruises; the towed MR1 left out');
    ok(law.law['12kHz'].every((b) => b.ratio > 1 && b.ratio < 6 && b.pings >= 50), 'every 12 kHz bin is a real swath ratio from ≥ 50 pings');
}

console.log('6. the gravity-error grid against the site windows');
{
    const ge = SV.decodeGravError(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/seafloor/survey-grav-error.bin.gz'))));
    const gi = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seafloor/gravity-index.json'), 'utf8'));
    const ratios = [];
    for (const m of gi.sites) {
        const w = decodeWindow(m, zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/seafloor', m.file))));
        let a = 0, an = 0, b = 0, bn = 0;
        for (let k = 0; k < w.nx * w.ny; k++) if (Number.isFinite(w.err[k])) { a += w.err[k]; an++; }
        for (let j = 0; j < w.ny; j += 5) for (let i = 0; i < w.nx; i += 5) { const v = ge.at(m.north - (j + 0.5) * m.step_deg, m.west + (i + 0.5) * m.step_deg); if (v != null) { b += v; bn++; } }
        if (an && bn) ratios.push((a / an) / (b / bn));
    }
    ratios.sort((x, y) => x - y);
    const med = ratios[ratios.length >> 1];
    // the windows store the MAX of 2×2 one-minute errors, the grid the MEAN of 15×15: the windows must read a little higher
    ok(med >= 1 && med < 1.6, `windows (max of 2×2) / grid (mean of 15×15) = ${med.toFixed(2)} median over ${ratios.length} sites`);
}

console.log('7. measured, and the comparison');
{
    const p = SV.oceanPlan(inputs);
    const raw = SV.oceanPlan(inputs, { overlap: 0, transitShare: 0, surveyDaysPerYear: 365 });
    console.log(`   deep ocean (> 200 m): ${(p.unmeasuredKm2 / 1e6).toFixed(0)} M km² unmeasured; ${p.shipYears.toFixed(0)} ship-years with the defaults, ${raw.shipYears.toFixed(0)} with no overlap, no transit, year-round`);
    ok(raw.shipYears > 450 && raw.shipYears < 800, 'MEASURED (pinned): ~600 bare ship-years on the ships\' own swaths');
    ok(SV.PUBLISHED.every((r) => r.verified === false), 'the published fleet estimate is marked unverified');
    console.log(`   ${(p.heldTimeShare * 100).toFixed(0)} % of the ship time is on a HELD width (shallower than the cruises sailed)`);
    ok(p.heldTimeShare > p.heldShare, 'MEASURED (pinned): held-width water costs more than its area share (narrow shallow swaths)');
    ok(p.heldShare > 0 && p.heldShare < 0.5, `the share of area on a HELD swath law is reported (${(p.heldShare * 100).toFixed(0)} %)`);
}

console.log(`\n${n} checks passed`);
