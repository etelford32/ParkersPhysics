#!/usr/bin/env node
/**
 * fleet-drag-outlook-fit.mjs — gate for js/decay/ballistic-fit.js (the drag
 * coefficient calibrated from each element set's own ṅ) and
 * buildFitSchedule in js/decay/fleet-drag-outlook.js.
 *
 *   1. ṅ/2 and mean motion parse from an OMM record and from TLE lines.
 *   2. ȧ_obs = −(2/3)·a·ṅ/n is the derivative of n²a³ = μ (finite difference).
 *   3. Synthetic recovery: an orbit decayed by a KNOWN B through the
 *      model, its ṅ written down, and the fit — started from a B three
 *      times too small — returns that B to 1e-9 (the closed form is exact
 *      because ȧ is linear in B).
 *   4. Every guard refuses and SAYS why, returning the reference B.
 *   5. REAL DATA (the reason this exists): six element sets from
 *      production's /api/celestrak/tle on 2026-12-01 and the real NOAA
 *      Kp / F10.7 bodies of that day, through the committed NRLMSISE-00:
 *      the B*-derived B under-predicts the decay each element set reports
 *      on 6 of 6 (×1.4–3.6 — the table is printed), and the fitted B
 *      reproduces it.
 *   6. The 72 h outlook flown with B_fit loses ratio × the B* loss.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
    ndotHalf, meanMotionRevDay, smaFromMeanMotion, observedAdotKmDay,
    fitBallisticFromNdot, modelAdotOverSchedule, NDOT_FIT, FIT_REASONS,
} from '../js/decay/ballistic-fit.js';
import {
    buildFitSchedule, buildOutlookSchedules, assetDragOutlook, memoProfileProvider,
    normalizeKpForecast,
} from '../js/decay/fleet-drag-outlook.js';
import { bstarToBallistic, RE_KM } from '../js/operations/msis-drag.js';
import { makeMsisProfileProvider } from '../js/decay/msis-profile.js';

let passed = 0;
const ok = (name) => { console.log(`  ✓ ${name}`); passed++; };
const approx = (a, b, rel, msg) =>
    assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b)), `${msg}: ${a} vs ${b}`);
const DAY = 86400e3, H = 3600e3, SLOT = 3 * H;

/* ── 1. Parsing ── */
{
    assert.equal(ndotHalf({ mean_motion_dot: 0.00004085 }), 0.00004085);
    const l1 = '1 25544U 98067A   26217.50000000  .00012000  00000+0  22000-3 0  9991';
    const l2 = '2 25544  51.6400 120.0000 0007000  40.0000  30.0000 15.50000000400001';
    assert.equal(ndotHalf({ line1: l1 }), 0.00012);
    assert.equal(ndotHalf({ line1: l1.replace(' .00012000', '-.00000123') }), -0.00000123);
    assert.equal(ndotHalf({ line1: 'short' }), null);
    assert.equal(meanMotionRevDay({ line2: l2 }), 15.5);
    assert.equal(meanMotionRevDay({ mean_motion: 15.49666438 }), 15.49666438);
    ok('ṅ/2 and n parse from OMM and TLE');
}

/* ── 2. ȧ_obs is the derivative of n²a³ = μ ── */
{
    const n = 15.5, nd2 = 1e-4;
    const dn = 1e-6;
    const dadn = (smaFromMeanMotion(n + dn) - smaFromMeanMotion(n - dn)) / (2 * dn);
    approx(observedAdotKmDay({ meanMotion: n, ndotHalf: nd2 }), dadn * 2 * nd2, 1e-6, 'ȧ = (da/dn)·ṅ');
    ok('ȧ_obs = −(2/3)·a·ṅ/n matches da/dn·ṅ');
}

// Analytic atmosphere (scale height 55 km, ∝ F10.7 and 1 + Ap/40).
const analytic = ({ f107, ap }) => {
    const nP = 151, alt0 = 90, step = 10, rho = new Float64Array(nP);
    const k = (f107 / 150) * (1 + ap / 40);
    for (let i = 0; i < nP; i++) rho[i] = 3e-12 * k * Math.exp(-(alt0 + i * step - 400) / 55);
    return { alt0, step, rho };
};
const EPOCH = Date.UTC(2026, 10, 30, 12);
const series = (t0, t1, v, span = SLOT) => {
    const out = [];
    for (let t = Math.floor(t0 / span) * span; t < t1; t += span) out.push({ tMs: t, value: typeof v === 'function' ? v(t) : v });
    return out;
};
const f107Flat = (v) => ({ observed: series(EPOCH - 90 * DAY, EPOCH, v, DAY), predicted: series(EPOCH, EPOCH + 60 * DAY, v, DAY) });

/* ── 3. Synthetic recovery ── */
const fitWin = (ap) => buildFitSchedule({
    startMs: EPOCH - NDOT_FIT.windowDays * DAY, endMs: EPOCH,
    ap: { observed: ap, predicted: [] }, f107: f107Flat(140),
});
{
    const apObs = series(EPOCH - 5 * DAY, EPOCH, (t) => (t > EPOCH - 10 * H ? 48 : 7));
    const { schedule, observedFrac } = fitWin(apObs);
    assert.equal(observedFrac, 1);
    const nRev = 15.6, e = 0.0008;
    const aKm = smaFromMeanMotion(nRev);
    const B_TRUE = 0.021;
    const adot = modelAdotOverSchedule({ aKm, e, bc: B_TRUE, schedule, profileFor: analytic });
    // Invert ȧ_obs = −(2/3)·a·(2·nd2)/n for the element set's ṅ/2.
    const nd2 = -adot * nRev / ((2 / 3) * aKm * 2);
    const tle = { mean_motion: nRev, mean_motion_dot: nd2, eccentricity: e, epoch_ms: EPOCH };
    const fit = fitBallisticFromNdot({
        tle, bRef: B_TRUE / 3, schedule, observedFrac, profileFor: analytic, nowMs: EPOCH + DAY,
    });
    assert.equal(fit.source, 'ndot-fit');
    approx(fit.bc, B_TRUE, 1e-9, 'recovers the true B exactly');
    approx(fit.ratio, 3, 1e-9, 'ratio = B_true / B_ref');
    assert.equal(fit.sigmaFrac, NDOT_FIT.sigmaFrac);
    assert.equal(NDOT_FIT.verified, false, 'ṅ σ stays labelled an assumption');
    // The window's real drivers matter: fitted against a QUIET window the
    // same ṅ would imply a larger B (the storm hour is in the window).
    const quiet = fitWin(series(EPOCH - 5 * DAY, EPOCH, 7));
    const fq = fitBallisticFromNdot({ tle, bRef: B_TRUE / 3, ...quiet, profileFor: analytic, nowMs: EPOCH });
    assert.ok(fq.bc > fit.bc * 1.2, 'ignoring the window\'s storm would over-fit B');
    ok(`synthetic: B ${B_TRUE} recovered from ṅ to 1e-9 starting at B/3; a quiet-window fit would read ×${(fq.bc / fit.bc).toFixed(2)} high`);
}

/* ── 4. Guards ── */
{
    const { schedule, observedFrac } = fitWin(series(EPOCH - 5 * DAY, EPOCH, 7));
    const base = { mean_motion: 15.6, mean_motion_dot: 1e-4, eccentricity: 0.001, epoch_ms: EPOCH };
    const run = (tle, extra = {}) => fitBallisticFromNdot({
        tle, bRef: 0.01, schedule, observedFrac, profileFor: analytic, nowMs: EPOCH + DAY, ...extra,
    });
    const cases = [
        [run({ ...base, mean_motion_dot: null }), 'no-ndot'],
        [run({ ...base, mean_motion_dot: -2e-5 }), 'no-decay-signal'],
        [run({ ...base, mean_motion_dot: 0 }), 'no-decay-signal'],
        [run(base, { nowMs: EPOCH + 9 * DAY }), 'stale-elements'],
        [run(base, { observedFrac: 0.3 }), 'no-observed-drivers'],
        [run({ ...base, mean_motion_dot: 1e-1 }), 'inconsistent-ndot'],
        [run(base, { schedule: null }), 'no-drivers'],
    ];
    for (const [r, reason] of cases) {
        assert.equal(r.reason, reason);
        assert.equal(r.bc, 0.01, `${reason}: falls back to the reference B`);
        assert.notEqual(r.source, 'ndot-fit');
        assert.ok(FIT_REASONS[reason], `${reason} has a sentence`);
    }
    ok('guards refuse and name the reason; the reference B is kept');
}

/* ── 5. Real data ── */
console.log('Real data — production element sets + NOAA drivers, 2026-12-01');
const { default: initWasm, nrlmsise00_density_profile, nrlmsise00_profile_stride } =
    await import('../js/sgp4-wasm/sgp4_wasm.js');
await initWasm({ module_or_path: await readFile(new URL('../js/sgp4-wasm/sgp4_wasm_bg.wasm', import.meta.url)) });
const msis = memoProfileProvider(makeMsisProfileProvider({
    densityProfile: nrlmsise00_density_profile, profileStride: nrlmsise00_profile_stride,
}));
const readJson = async (p) => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf8'));
// REAL bodies, byte-exact from services.swpc.noaa.gov on 2026-12-01 — never hand-edit.
const kpBody = await readJson('./fixtures/decay/noaa-planetary-k-index-2026-12-01.json');
const f107Body = await readJson('./fixtures/decay/noaa-f107-cm-flux-2026-12-01.json');
const kp = normalizeKpForecast(kpBody, { defaultKind: 'observed' });
// The daily F10.7 is the Noon (20 UT) Penticton reading.
const f107 = {
    observed: f107Body.filter(r => r.reporting_schedule === 'Noon')
        .map(r => ({ tMs: Math.floor(Date.parse(`${r.time_tag}Z`) / DAY) * DAY, value: r.flux }))
        .sort((a, b) => a.tMs - b.tMs),
    predicted: [],
};
assert.ok(kp.observed.length >= 50, 'real Kp body read as observed');
assert.ok(f107.observed.length >= 30, 'real F10.7 body read');
const elements = await readJson('./fixtures/decay/celestrak-stations-2026-12-01.json');
{
    const NOW = Date.parse(elements.fetched);
    const rows = [];
    for (const s of elements.satellites) {
        const { schedule, observedFrac } = buildFitSchedule({
            startMs: s.epoch_ms - NDOT_FIT.windowDays * DAY, endMs: s.epoch_ms, kp, f107,
        });
        const bRef = bstarToBallistic(s.bstar);
        const fit = fitBallisticFromNdot({ tle: s, bRef, schedule, observedFrac, profileFor: msis, nowMs: NOW });
        assert.equal(fit.source, 'ndot-fit', `${s.name}: fitted (${fit.reason})`);
        // The fitted B reproduces the element set's own decay (identity).
        const aKm = smaFromMeanMotion(s.mean_motion);
        const again = modelAdotOverSchedule({ aKm, e: s.eccentricity, bc: fit.bc, schedule, profileFor: msis });
        approx(again, fit.adotObsKmDay, 1e-9, `${s.name}: B_fit reproduces ȧ_obs`);
        rows.push({ name: s.name, alt: aKm - RE_KM, obs: fit.adotObsKmDay, model: fit.adotModelKmDay, ratio: fit.ratio });
    }
    for (const r of rows) {
        console.log(`    ${r.name.padEnd(16)} ${r.alt.toFixed(0)} km  observed ${(r.obs * 1000).toFixed(1).padStart(7)} m/d  ` +
            `B* model ${(r.model * 1000).toFixed(1).padStart(7)} m/d  ×${r.ratio.toFixed(2)}`);
    }
    // MEASURED, pinned as measured: B* under-predicts every one.
    assert.equal(rows.filter(r => r.ratio > 1.2).length, rows.length, 'B* under-predicts on every real object');
    for (const r of rows) assert.ok(r.ratio > 1.4 && r.ratio < 3.6, `${r.name} ratio ${r.ratio} in the measured band`);
    ok(`B*-derived B under-predicts the element sets' own decay on ${rows.length} of ${rows.length} (×${Math.min(...rows.map(r => r.ratio)).toFixed(2)}–${Math.max(...rows.map(r => r.ratio)).toFixed(2)}); B_fit reproduces it`);

    /* ── 6. The outlook flown with B_fit ── */
    const iss = elements.satellites.find(s => s.norad_id === 25544);
    const sched = buildOutlookSchedules({ nowMs: NOW, ap: { observed: [], predicted: [] }, kp, f107: { ...f107, predicted: [{ tMs: Math.floor(NOW / DAY) * DAY + DAY, value: 103 }] } });
    const { schedule, observedFrac } = buildFitSchedule({ startMs: iss.epoch_ms - DAY, endMs: iss.epoch_ms, kp, f107 });
    const bRef = bstarToBallistic(iss.bstar);
    const fit = fitBallisticFromNdot({ tle: iss, bRef, schedule, observedFrac, profileFor: msis, nowMs: NOW });
    const common = { perigeeKm: iss.perigee_km, apogeeKm: iss.apogee_km, schedules: sched, profileFor: msis };
    const withRef = assetDragOutlook({ ...common, bc: bRef });
    const withFit = assetDragOutlook({ ...common, bc: fit.bc, bcSigmaFrac: fit.sigmaFrac });
    approx(withFit.horizons[2].lossM / withRef.horizons[2].lossM, fit.ratio, 0.01, 'loss scales with the fitted ratio');
    ok(`ISS 72 h loss ${withRef.horizons[2].lossM.toFixed(0)} m with B* → ${withFit.horizons[2].lossM.toFixed(0)} m with B from ṅ (×${fit.ratio.toFixed(2)})`);
}

console.log(`\n${passed} checks passed`);
