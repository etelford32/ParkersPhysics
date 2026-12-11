#!/usr/bin/env node
/**
 * fleet-drag-outlook.mjs — gate for js/decay/fleet-drag-outlook.js, the
 * storm-driven 72 h drag + along-track outlook on operations.html.
 *
 * Part A (analytic atmosphere — exact expectations):
 *   1. Feed normalisers: route bodies and SWPC's raw table, kinds split,
 *      garbage rejected.
 *   2. Kp ⇄ Ap on the ONE table (ring-current-model.js): exact at thirds,
 *      monotonic shift, clamped.
 *   3. Constant drivers ⇒ along-track drift is ZERO and the perigee loss
 *      is the constant-rate projection (the old panel's number).
 *   4. A forecast storm ⇒ more loss, positive drift (ahead), a peak rate
 *      inside the storm window.
 *   5. The drift formula against an independent brute-force integration
 *      of the mean motion n(a) (not the linearised δn).
 *   6. The band: B linearity (analytic B term vs a direct re-run), band
 *      brackets the mid line, and observed-only drivers carry no driver
 *      spread.
 *   7. Source priority + coverage accounting (observed beats forecast,
 *      held hours counted, coverage sums to the window).
 *   8. A scenario never LOWERS a forecast storm; it is labelled.
 *   9. The memoised provider: a fleet costs one call per distinct state.
 *  10. Re-entry inside the window: perigee withheld after it, flagged.
 *
 * Part B (committed NRLMSISE-00 WASM): a G4-class forecast storm on a
 * 400 km CubeSat costs measurably more than quiet and puts it km ahead.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
    normalizeApHistory, normalizeKpForecast, normalizeF107History,
    apToKp, shiftApByKp, buildOutlookSchedules, assetDragOutlook,
    memoProfileProvider, describeCoverage, heldApHours, DRIVER_SPREAD,
} from '../js/decay/fleet-drag-outlook.js';
import { kpToAp } from '../js/ring-current-model.js';
import { integrateDecay, makeRhoInterp, RE_KM } from '../js/operations/msis-drag.js';
import { SLOT_MS, DAY_MS } from '../js/decay/driver-schedule.js';
import { makeMsisProfileProvider } from '../js/decay/msis-profile.js';

let passed = 0;
const ok = (name) => { console.log(`  ✓ ${name}`); passed++; };
const approx = (a, b, rel, msg) =>
    assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b)), `${msg}: ${a} vs ${b}`);

const NOW = Date.UTC(2026, 10, 20, 7, 30);     // 2026-11-20 07:30 UTC, mid-slot on purpose
const H = 3600e3;

// Analytic atmosphere: exponential in altitude, scaled by F10.7 and the
// CURRENT ap only. No date dependence, so constant drivers are exact.
const H_KM = 55, RHO400 = 3e-12;
const analytic = ({ f107, ap }) => {
    const n = 151, alt0 = 90, step = 10;
    const rho = new Float64Array(n);
    const k = (f107 / 150) * (1 + ap / 40);
    for (let i = 0; i < n; i++) rho[i] = RHO400 * k * Math.exp(-(alt0 + i * step - 400) / H_KM);
    return { alt0, step, rho };
};

// Point series helpers (3-hourly Ap, daily F10.7).
const apSeries = (t0, t1, fn) => {
    const out = [];
    for (let t = Math.floor(t0 / SLOT_MS) * SLOT_MS; t < t1; t += SLOT_MS) out.push({ tMs: t, value: fn(t) });
    return out;
};
const f107Daily = (value) => {
    const out = [];
    for (let d = Math.floor(NOW / DAY_MS) - 60; d < Math.floor(NOW / DAY_MS) + 50; d++) out.push({ tMs: d * DAY_MS, value });
    return { observed: out.filter(p => p.tMs <= NOW), predicted: out.filter(p => p.tMs > NOW) };
};
const QUIET_AP = 12;
const quietAp = {
    observed:  apSeries(NOW - 4 * DAY_MS, NOW, () => QUIET_AP),
    predicted: apSeries(NOW, NOW + 45 * DAY_MS, () => QUIET_AP),
};
const CUBESAT = { perigeeKm: 400, apogeeKm: 410, bc: 0.02, bcSigmaFrac: 0.35 };

console.log('Part A — analytic atmosphere');

/* ── 1. Normalisers ── */
{
    const ap = normalizeApHistory({ data: { rows: [
        { t: '2026-11-20T00:00:00.000Z', ap: 15, kind: 'observed' },
        { t: '2026-11-20T03:00:00.000Z', ap: 999, kind: 'observed' },     // implausible
        { t: 'garbage', ap: 5, kind: 'observed' },
        { t: '2026-11-21T00:00:00.000Z', ap: 27, kind: 'predicted' },
    ] } });
    assert.equal(ap.observed.length, 1);
    assert.equal(ap.predicted.length, 1);
    assert.equal(ap.observed[0].tMs, Date.UTC(2026, 10, 20));

    const route = normalizeKpForecast({ data: { issued: '2026-11-20T00:30:00Z', entries: [
        { t_utc: '2026-11-20T09:00:00Z', kp: 5 },
        { t_utc: '2026-11-20T12:00:00Z', kp: 'x' },
    ] } });
    assert.equal(route.forecast.length, 1);
    assert.equal(route.forecast[0].value, kpToAp(5), 'Kp 5 → Ap 48');
    assert.equal(route.issuedMs, Date.UTC(2026, 10, 20, 0, 30));

    const raw = normalizeKpForecast([
        ['time_tag', 'kp', 'observed', 'noaa_scale'],
        ['2026-11-20 00:00:00', '2.33', 'observed', null],
        ['2026-11-20 03:00:00', '3.00', 'estimated', null],
        ['2026-11-20 06:00:00', '6.67', 'predicted', 'G2'],
    ]);
    assert.equal(raw.observed.length, 2, 'observed + estimated rows are not forecast');
    assert.equal(raw.forecast.length, 1);
    assert.equal(raw.forecast[0].tMs, Date.UTC(2026, 10, 20, 6));
    approx(raw.forecast[0].value, kpToAp(20 / 3), 1e-9, 'Kp 6.67 → Ap of the 6+ third');

    const f = normalizeF107History({ data: { rows: [
        { date: '2026-11-19', flux_sfu: 142, kind: 'observed' },
        { date: '2026-11-25', flux_sfu: 150, kind: 'predicted' },
        { date: '2026-11-26', flux_sfu: 9000, kind: 'predicted' },
    ] } });
    assert.equal(f.observed.length, 1);
    assert.equal(f.predicted.length, 1);
    assert.deepEqual(normalizeApHistory(null), { observed: [], predicted: [] });
    assert.deepEqual(normalizeKpForecast({}).forecast, []);
    ok('normalisers read the route bodies and SWPC\'s raw table, reject garbage');
}

/* ── 2. Kp ⇄ Ap ── */
{
    for (let i = 0; i <= 27; i++) approx(apToKp(kpToAp(i / 3)), i / 3, 1e-9, `thirds ${i}`);
    assert.equal(shiftApByKp(kpToAp(4), 1), kpToAp(5));
    assert.equal(shiftApByKp(kpToAp(4), -1), kpToAp(3));
    assert.equal(shiftApByKp(400, 1), 400, 'clamped at Kp 9');
    assert.equal(shiftApByKp(0, -1), 0, 'clamped at Kp 0');
    let prev = -1;
    for (let ap = 0; ap <= 400; ap += 3) { const s = shiftApByKp(ap, 1); assert.ok(s >= prev); prev = s; }
    ok('Kp ⇄ Ap uses the one table, exact at thirds, monotonic, clamped');
}

const scheds = (over = {}) => buildOutlookSchedules({
    nowMs: NOW, ap: quietAp, kp: { forecast: [], observed: [] }, f107: f107Daily(150), ...over,
});

/* ── 3. Constant drivers ── */
{
    const s = scheds();
    assert.ok(s, 'schedules built');
    const profileFor = memoProfileProvider(analytic);
    // Circular, so perigee loss IS the semi-major-axis loss (on an
    // eccentric orbit e also decays and perigee falls less than a).
    const out = assetDragOutlook({ ...CUBESAT, apogeeKm: 400, schedules: s, profileFor });
    const rhoAt = makeRhoInterp(analytic({ f107: 150, ap: QUIET_AP }));
    const ref = integrateDecay({ perigeeKm: 400, apogeeKm: 400, bc: 0.02, rhoAt, maxDays: 3 });
    for (const h of out.horizons) {
        assert.equal(h.driftKm, 0, `constant drivers ⇒ zero drift, exactly (${h.hours} h)`);
        assert.ok(h.lossM > 0);
    }
    // Loss over 72 h vs the constant-rate projection ȧ₀·t (perigee ≈ a − ae).
    const proj72 = -ref.dadtKmDay * 3 * 1000;
    approx(out.horizons[2].lossM, proj72, 0.03, 'constant drivers ≈ the constant-rate projection');
    assert.ok(out.horizons[2].lossM >= proj72, 'sinking into denser air: loss ≥ the straight line');
    approx(out.peakRateRatio, 1, 0.03, 'no driver change ⇒ peak rate ≈ initial rate');
    ok(`constant drivers: drift 0, loss ${out.horizons[2].lossM.toFixed(0)} m ≈ constant-rate ${proj72.toFixed(0)} m`);
}

/* ── 4. A forecast storm ── */
const STORM_T0 = NOW + 24 * H, STORM_T1 = NOW + 48 * H;
const stormKp = {
    forecast: apSeries(NOW, NOW + 72 * H, (t) => (t >= STORM_T0 && t < STORM_T1 ? kpToAp(7) : QUIET_AP)),
    observed: [],
};
{
    const profileFor = memoProfileProvider(analytic);
    const quiet = assetDragOutlook({ ...CUBESAT, schedules: scheds(), profileFor });
    const storm = assetDragOutlook({ ...CUBESAT, schedules: scheds({ kp: stormKp }), profileFor });
    approx(storm.horizons[0].lossM, quiet.horizons[0].lossM, 1e-4, 'nothing changes before the storm (6 h; step cuts differ)');
    // Analytic ρ ∝ 1 + Ap/40: a day at Kp 7 (Ap 132) is ×3.3 the quiet
    // day's drag, so the 72 h loss is (1 + 3.3 + 1)/3 ≈ ×1.77.
    approx(storm.horizons[2].lossM / quiet.horizons[2].lossM, (1 + (1 + 132 / 40) / (1 + 12 / 40) + 1) / 3, 0.03, 'a Kp 7 day costs what its density says');
    assert.ok(Math.abs(storm.horizons[0].driftKm) < 1e-3, 'no drift before the storm');
    assert.ok(storm.horizons[2].driftKm > 1, `the storm puts it AHEAD (${storm.horizons[2].driftKm} km)`);
    assert.ok(storm.horizons[2].driftKm > storm.horizons[1].driftKm, 'drift grows after the storm');
    assert.ok(storm.peakRateRatio > 3, `peak drag rate ×${storm.peakRateRatio}`);
    assert.ok(storm.peakRateAtH >= 23 && storm.peakRateAtH < 48, `peak inside the storm (${storm.peakRateAtH} h)`);
    ok(`forecast storm: 72 h loss ${quiet.horizons[2].lossM.toFixed(0)} → ${storm.horizons[2].lossM.toFixed(0)} m, ` +
       `drift +${storm.horizons[2].driftKm.toFixed(1)} km, peak ×${storm.peakRateRatio.toFixed(1)} at +${storm.peakRateAtH.toFixed(0)} h`);
}

/* ── 5. Drift vs brute force on the exact mean motion ── */
{
    const s = scheds({ kp: stormKp });
    const out = assetDragOutlook({ ...CUBESAT, schedules: s, profileFor: memoProfileProvider(analytic) });
    // Independent: fine fixed-step Euler on ȧ(t) with the slot's ρ, then
    // Δs = a₀·∫ [n(a) − n(a_ref)] dt with n = √(μ/a³) evaluated exactly.
    const MU = 398600.8;
    const apAt = (t) => (t >= STORM_T0 && t < STORM_T1 ? kpToAp(7) : QUIET_AP);
    let a = RE_KM + 405, e = 5 / (2 * a), t = 0, s0 = 0;
    const a0 = a;
    const dt = 0.002;                                   // days
    const rate = (aa, ee, tt) => {
        // Use the same ap the schedule would: the slot value, ap(now).
        const tMs = NOW + tt * DAY_MS;
        const rhoAt = makeRhoInterp(analytic({ f107: 150, ap: apAt(Math.floor(tMs / SLOT_MS) * SLOT_MS) }));
        // Orbit-averaged ȧ via the integrator's own one-step evaluation.
        const r = integrateDecay({ perigeeKm: aa * (1 - ee) - RE_KM, apogeeKm: aa * (1 + ee) - RE_KM, bc: 0.02, rhoAt, maxDays: 1e-9, maxSteps: 1 });
        return r.dadtKmDay;
    };
    const adot0 = rate(a, e, 0);
    const n = (aa) => Math.sqrt(MU / (aa * aa * aa)) * 86400;
    while (t < 3 - 1e-12) {
        const ad = rate(a, e, t);
        const aRef = a0 + adot0 * t;
        s0 += a0 * (n(a) - n(aRef)) * dt;
        a += ad * dt;
        t += dt;
    }
    approx(out.horizons[2].driftKm, s0, 0.05, 'drift matches a brute-force n(a) integration');
    ok(`drift ${out.horizons[2].driftKm.toFixed(2)} km vs brute force ${s0.toFixed(2)} km`);
}

/* ── 6. The band ── */
{
    const s = scheds({ kp: stormKp });
    const profileFor = memoProfileProvider(analytic);
    const mid = assetDragOutlook({ ...CUBESAT, bcSigmaFrac: 0, schedules: s, profileFor });
    const big = assetDragOutlook({ ...CUBESAT, bc: 0.02 * 1.35, bcSigmaFrac: 0, schedules: s, profileFor });
    approx(big.horizons[2].lossM, mid.horizons[2].lossM * 1.35, 0.01, 'loss is linear in B over 72 h');
    approx(big.horizons[2].driftKm, mid.horizons[2].driftKm * 1.35, 0.01, 'drift is linear in B over 72 h');

    const banded = assetDragOutlook({ ...CUBESAT, schedules: s, profileFor });
    for (const h of banded.horizons) {
        assert.ok(h.lossLowM <= h.lossM && h.lossM <= h.lossHighM, `loss band brackets mid (${h.hours} h)`);
        assert.ok(h.driftLowKm <= h.driftKm && h.driftKm <= h.driftHighKm, `drift band brackets mid (${h.hours} h)`);
        assert.ok(h.perigeeLowKm <= h.perigeeKm && h.perigeeKm <= h.perigeeHighKm);
    }
    // Driver spread only: a 72 h band wider than the B-only band.
    const bOnly = mid.horizons[2].lossM * 0.35;
    assert.ok(banded.horizons[2].lossHighM - banded.horizons[2].lossM > bOnly, 'the driver spread widens the band');

    // Observed-only drivers carry no driver spread: lo = mid = hi.
    const allObs = buildOutlookSchedules({
        nowMs: NOW, ap: { observed: apSeries(NOW - 4 * DAY_MS, NOW + 80 * H, () => QUIET_AP), predicted: [] },
        f107: f107Daily(150),
    });
    const o = assetDragOutlook({ ...CUBESAT, bcSigmaFrac: 0, schedules: allObs, profileFor });
    assert.equal(o.horizons[2].lossHighM, o.horizons[2].lossM, 'no forecast slots ⇒ no driver spread');
    assert.equal(DRIVER_SPREAD.verified, false, 'the ±1 Kp spread stays labelled an assumption');
    ok('band: B term analytic (linear to 1 %), brackets the mid line, driver spread only on forecast slots');
}

/* ── 7. Priority + coverage ── */
{
    // Observed Ap runs to NOW + 6 h (a late-arriving file); the 3-day
    // forecast says Kp 7 for that same window — observed must win.
    const ap = { observed: apSeries(NOW - 4 * DAY_MS, NOW + 6 * H, () => QUIET_AP), predicted: [] };
    const kp = { forecast: apSeries(NOW, NOW + 30 * H, () => kpToAp(7)), observed: [] };
    const s = buildOutlookSchedules({ nowMs: NOW, ap, kp, f107: f107Daily(150) });
    const first = s.mid.segments[0];
    assert.equal(first.src.ap, 'ap-observed', 'observed Ap beats the forecast for the same slot');
    const total = Object.values(s.coverage.ap).reduce((a, b) => a + b, 0);
    approx(total, 72, 1e-9, 'coverage sums to the 72 h window');
    assert.ok(heldApHours(s.coverage) > 30, 'past the forecast the Ap is HELD and counted');
    assert.match(describeCoverage(s.coverage), /held \(no data\)/);
    assert.match(describeCoverage(s.coverage), /SWPC 3-day Kp forecast/);
    assert.equal(buildOutlookSchedules({ nowMs: NOW, ap: null, kp: null, f107: f107Daily(150) }), null, 'no Ap at all ⇒ null');
    assert.equal(buildOutlookSchedules({ nowMs: NOW, ap: quietAp, f107: null }), null, 'no F10.7 at all ⇒ null');
    ok(`priority + coverage: ${describeCoverage(s.coverage)}`);
}

/* ── 8. Scenario ── */
{
    // A mild scenario (Ap 20) laid over a forecast Kp 7 storm must not
    // lower it; outside the forecast storm it raises the quiet slots.
    const storm = { name: 'test', startMs: NOW, ap: Array.from({ length: 24 }, () => 20) };
    const s = scheds({ kp: stormKp, storm });
    assert.equal(s.hasScenario, true);
    const at = (t) => s.mid.segments.find(g => g.t0Ms <= t && t < g.t1Ms);
    assert.equal(at(STORM_T0 + 3 * H).ap, kpToAp(7), 'scenario never lowers a forecast storm');
    assert.equal(at(NOW + 9 * H).ap, 20, 'scenario raises a quiet slot');
    assert.equal(at(NOW + 9 * H).src.ap, 'scenario', 'and is labelled');
    ok('scenario: max(scenario, forecast), labelled');
}

/* ── 9. Memo ── */
{
    const s = scheds({ kp: stormKp });
    const cost = (nAssets) => {
        let raw = 0;
        const profileFor = memoProfileProvider((a) => { raw++; return analytic(a); });
        for (let i = 0; i < nAssets; i++) {
            assetDragOutlook({ perigeeKm: 380 + 5 * i, apogeeKm: 400 + 5 * i, bc: 0.01 + 0.002 * i, schedules: s, profileFor });
        }
        assert.equal(raw, profileFor.calls(), 'one raw call per memo entry');
        return raw;
    };
    const one = cost(1), ten = cost(10);
    assert.equal(ten, one, 'the MSIS cost does not grow with the fleet');
    ok(`memo: one asset or ten → ${ten} provider calls (distinct driver states over three schedules + the held reference)`);
}

/* ── 10. Re-entry inside the window ── */
{
    const out = assetDragOutlook({ perigeeKm: 130, apogeeKm: 140, bc: 0.03, schedules: scheds({ kp: stormKp }), profileFor: memoProfileProvider(analytic) });
    assert.equal(out.reentered, true);
    assert.ok(Number.isFinite(out.reentryMs) && out.reentryMs < NOW + 72 * H);
    const h72 = out.horizons[2];
    assert.equal(h72.perigeeKm, null, 'no perigee is invented past re-entry');
    assert.equal(h72.driftKm, null, 'no drift is invented past re-entry');
    assert.equal(h72.reentered, true);
    ok(`re-entry at +${((out.reentryMs - NOW) / H).toFixed(1)} h: later horizons withheld`);
}

/* ═══ Part B — real NRLMSISE-00 ═══ */
console.log('Part B — committed NRLMSISE-00 WASM');
{
    const { default: initWasm, nrlmsise00_density_profile, nrlmsise00_profile_stride } =
        await import('../js/sgp4-wasm/sgp4_wasm.js');
    await initWasm({ module_or_path: await readFile(new URL('../js/sgp4-wasm/sgp4_wasm_bg.wasm', import.meta.url)) });
    const msis = memoProfileProvider(makeMsisProfileProvider({
        densityProfile: nrlmsise00_density_profile, profileStride: nrlmsise00_profile_stride,
    }));
    const t0 = performance.now();
    const quiet = assetDragOutlook({ ...CUBESAT, schedules: scheds(), profileFor: msis });
    const storm = assetDragOutlook({ ...CUBESAT, schedules: scheds({ kp: stormKp }), profileFor: msis });
    const ms = performance.now() - t0;
    assert.ok(quiet.horizons[2].lossM > 10 && quiet.horizons[2].lossM < 2000, `quiet 72 h loss plausible (${quiet.horizons[2].lossM} m)`);
    // NRLMSISE-00's storm response at 400 km is milder than the analytic
    // toy's (one Kp 7 day: peak drag ×~1.5, 72 h loss ×~1.2) — that is
    // the model, recorded here rather than tuned.
    assert.ok(storm.horizons[2].lossM > 1.1 * quiet.horizons[2].lossM, 'MSIS: the storm costs more');
    assert.ok(storm.peakRateRatio > 1.3, `MSIS: peak drag rate rises (×${storm.peakRateRatio})`);
    assert.ok(storm.horizons[2].driftKm > 0.5, `MSIS: the storm puts it ahead (${storm.horizons[2].driftKm} km)`);
    assert.ok(Math.abs(quiet.horizons[2].driftKm) < 0.5, `quiet drivers do not drift (${quiet.horizons[2].driftKm} km)`);
    ok(`MSIS 400 km CubeSat, B 0.02: 72 h loss ${quiet.horizons[2].lossM.toFixed(0)} m quiet → ` +
       `${storm.horizons[2].lossM.toFixed(0)} m with a Kp 7 day; drift +${storm.horizons[2].driftKm.toFixed(1)} km ` +
       `(band ${storm.horizons[2].driftLowKm.toFixed(0)}…${storm.horizons[2].driftHighKm.toFixed(0)} km) ` +
       `(${msis.calls()} MSIS profiles, ${ms.toFixed(0)} ms)`);
}

console.log(`\n${passed} checks passed`);
