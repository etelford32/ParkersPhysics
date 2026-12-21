// tests/precip-outlook.mjs — js/precip-outlook.js against its own bake.
//
//   node tests/precip-outlook.mjs
//
// 1. Every case scripts/build-precip-calibration.py evaluated (the fixture) is
//    reproduced by the JS kernel to 1e-9 — the Python fit and the JS evaluator
//    are one model. Negative control: dropping the logit on the normal (a
//    plausible transcription slip) must miss.
// 2. The refusals of plan §5: no daily value past day 10, no number without a
//    forecast or a normal, no weekly past week 4.
// 3. The wording rule: a tilt only at ≥ 40 %; probabilities sum to 1.
// 4. The bake's honesty: shipped skill numbers are the OUT-OF-SAMPLE ones and
//    fall with lead; the weekly calibrations shrink toward ⅓ for a forecast
//    equal to the normal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    dailyOutlook, weeklyOutlook, tiltOf, interp, sigmoid, logit, skillFor, skillPhrase,
    leadWord, zoneOf, DAILY_MAX_LEAD,
} from '../js/precip-outlook.js';

const cal = JSON.parse(readFileSync(new URL('../data/precip/calibration.json', import.meta.url)));
const fix = JSON.parse(readFileSync(new URL('./fixtures/precip/calibration-check.json', import.meta.url)));
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };

// 1 ── the JS evaluator IS the bake's ────────────────────────────────────────
{
    let worst = 0, cases = 0;
    for (const c of fix.cases) {
        if (c.kind === 'daily') {
            const r = dailyOutlook(cal, { lead: c.lead, lat: c.lat, ensMeanMm: c.ensMeanMm, climWet: c.climWet, climHeavy: c.climHeavy, model: c.model });
            assert.ok(r.ok, `daily case refused: ${r.reason}`);
            if (c.forecast) assert.equal(r.forecast, c.forecast);
            worst = Math.max(worst, Math.abs(r.pWet - c.pWet), Math.abs(r.pHeavy - c.pHeavy), Math.abs(r.amountMm - c.amountMm));
        } else {
            const r = weeklyOutlook(cal, { week: c.week, ensWeekMm: c.ensWeekMm, climWeekMm: c.climWeekMm, model: c.model });
            assert.ok(r.ok, `weekly case refused: ${r.reason}`);
            if (c.forecast) assert.equal(r.forecast, c.forecast);
            worst = Math.max(worst, Math.abs(r.below - c.below), Math.abs(r.near - c.near), Math.abs(r.above - c.above));
        }
        cases++;
    }
    assert.ok(cases >= 60, `fixture too small (${cases})`);
    assert.ok(worst < 1e-9, `JS differs from the bake by ${worst}`);
    // Negative control: the normal entered as a probability, not its logit.
    let ctrl = 0;
    for (const c of fix.cases.filter((c) => c.kind === 'daily' && c.model !== 'fallback')) {
        const row = cal.daily.find((r) => r.lead_day === c.lead);
        const w = row.wet[row.zoned ? zoneOf(c.lat) : 'all'];
        ctrl = Math.max(ctrl, Math.abs(sigmoid(w[0] + w[1] * Math.log1p(c.ensMeanMm) + w[2] * c.climWet) - c.pWet));
    }
    assert.ok(ctrl > 0.05, `the no-logit control should miss (it missed by only ${ctrl})`);
    ok(`${cases} baked cases reproduced (worst ${worst.toExponential(1)}; no-logit control misses by ${ctrl.toFixed(2)})`);
}

// numpy.interp semantics, including the clamps and ties
assert.equal(interp(-1, [0, 1, 2], [10, 20, 30]), 10);
assert.equal(interp(5, [0, 1, 2], [10, 20, 30]), 30);
assert.equal(interp(1.5, [0, 1, 2], [10, 20, 30]), 25);
// Values printed by numpy 2.x for these exact calls (ties: the last tie wins).
assert.equal(interp(0, [0, 0, 0, 1], [0, 0, 5, 6]), 5);
assert.equal(interp(0.5, [0, 0, 0, 1], [0, 0, 5, 6]), 5.5);
assert.equal(interp(1, [0, 1, 1, 2], [0, 3, 7, 9]), 7);
assert.equal(interp(1, [0, 1, 1, 1], [0, 3, 7, 9]), 9);
assert.equal(interp(2, [0, 1, 1, 2], [0, 3, 7, 9]), 9);
{   // the baked amount maps start with tied zeros — the case that matters
    const row = cal.daily[0].amount_map;
    const ties = row.fcst_mm.filter((v) => v === row.fcst_mm[0]).length;
    assert.equal(interp(row.fcst_mm[0], row.fcst_mm, row.obs_mm), row.obs_mm[ties - 1]);
}
assert.equal(logit(0), logit(1e-3));
ok('interp + logit clip match numpy');

// 2 ── refusals ──────────────────────────────────────────────────────────────
{
    const base = { lat: 40, ensMeanMm: 3, climWet: 0.3, climHeavy: 0.05 };
    assert.equal(dailyOutlook(cal, { ...base, lead: DAILY_MAX_LEAD + 1 }).reason, 'beyond-daily-skill');
    assert.equal(dailyOutlook(cal, { ...base, lead: 30 }).reason, 'beyond-daily-skill');
    assert.equal(dailyOutlook(cal, { ...base, lead: 3, ensMeanMm: null }).reason, 'no-forecast');
    assert.equal(dailyOutlook(cal, { ...base, lead: 3, ensMeanMm: NaN }).reason, 'no-forecast');
    assert.equal(dailyOutlook(cal, { ...base, lead: 3, climWet: undefined }).reason, 'no-normal');
    assert.equal(dailyOutlook(cal, { ...base, lead: 0 }).reason, 'bad-lead');
    assert.equal(dailyOutlook(null, { ...base, lead: 3 }).reason, 'no-calibration');
    const noHeavy = dailyOutlook(cal, { ...base, lead: 3, climHeavy: null });
    assert.ok(noHeavy.ok && noHeavy.pHeavy === null, 'no heavy-rain odds without a heavy normal');
    assert.equal(weeklyOutlook(cal, { week: 5, ensWeekMm: 10, climWeekMm: 10 }).reason, 'beyond-weekly-range');
    assert.equal(weeklyOutlook(cal, { week: 2, ensWeekMm: null, climWeekMm: 10 }).reason, 'no-forecast');
    assert.equal(weeklyOutlook(cal, { week: 2, ensWeekMm: 10 }).reason, 'no-normal');
    ok('no daily past day 10, no number without a forecast or a normal');
}
assert.equal(leadWord(1), 'forecast'); assert.equal(leadWord(5), 'forecast');
assert.equal(leadWord(6), 'outlook'); assert.equal(leadWord(10), 'outlook'); assert.equal(leadWord(11), null);
ok('days 1–5 "forecast", 6–10 "outlook"');

// 3 ── wording ───────────────────────────────────────────────────────────────
assert.equal(tiltOf({ below: 0.30, near: 0.31, above: 0.39 }).tilt, null);
assert.equal(tiltOf({ below: 0.30, near: 0.30, above: 0.40 }).tilt, 'wetter');
assert.equal(tiltOf({ below: 0.45, near: 0.30, above: 0.25 }).tilt, 'drier');
assert.equal(tiltOf({ below: 0.20, near: 0.42, above: 0.38 }).tilt, 'near');
assert.equal(tiltOf({ below: 0.30, near: 0.31, above: 0.39 }).phrase, 'Close to normal — no strong signal');
// the week's MEASURED threshold (calibration `tilt_min`) replaces 40 %; null = no headline ever
assert.equal(tiltOf({ below: 0.30, near: 0.25, above: 0.45 }, 0.50).tilt, null);
assert.equal(tiltOf({ below: 0.30, near: 0.20, above: 0.50 }, 0.50).tilt, 'wetter');
assert.equal(tiltOf({ below: 0.10, near: 0.10, above: 0.80 }, null).headline, false);
assert.equal(tiltOf({ below: 0.10, near: 0.10, above: 0.80 }, null).tilt, null);
assert.equal(tiltOf({ below: 0.30, near: 0.30, above: 0.40 }).headline, true);
let tiltFloor = 0, tiltStopped = false;
for (const row of cal.weekly) {
    if (!('tilt_min' in row)) continue;
    // skill does not come back with lead: thresholds never loosen, and none after the first null
    if (tiltStopped) assert.equal(row.tilt_min, null, `week ${row.week}: no headline after a week that earned none`);
    if (row.tilt_min !== null) assert.ok(row.tilt_min >= tiltFloor, `week ${row.week}: never called more readily than an earlier week`);
    const ownNull = row.tilt_min === null && !tiltStopped && !('tilt_min_measured' in row);
    tiltStopped ||= row.tilt_min === null; tiltFloor = row.tilt_min ?? tiltFloor;
    const r = row.top_tercile_reliability;
    assert.ok(Array.isArray(r) && r.length >= 3, `week ${row.week}: the reliability table the threshold was read from`);
    const pick = r.find((x) => x.p_min === row.tilt_min);
    if (ownNull) assert.ok(r.every((x) => x.hit_rate == null || x.hit_rate < 0.5 || x.share < 0.05), `week ${row.week}: null only when no threshold earns it`);
    else if (row.tilt_min !== null && !('tilt_min_measured' in row)) {
        assert.ok(pick && pick.hit_rate >= 0.5 && pick.share >= 0.05, `week ${row.week}: tilt_min ${row.tilt_min} must earn its headline`);
        assert.ok(r.filter((x) => x.p_min < row.tilt_min).every((x) => x.hit_rate < 0.5 || x.share < 0.05), `week ${row.week}: the SMALLEST such threshold`);
    }
    const o = weeklyOutlook(cal, { week: row.week, ensWeekMm: 30, climWeekMm: 12 });
    assert.equal(o.tiltMin, row.tilt_min);
}
for (const w of [1, 2, 3, 4]) {
    for (const f of [0, 2, 20, 200]) {
        const r = weeklyOutlook(cal, { week: w, ensWeekMm: f, climWeekMm: 20 });
        assert.ok(Math.abs(r.below + r.near + r.above - 1) < 1e-12);
        assert.ok(r.below >= 0 && r.near >= 0 && r.above >= 0);
    }
}
ok('tilt only at ≥ 40 %; tercile probabilities sum to 1');

// 4 ── the bake's honesty ────────────────────────────────────────────────────
{
    assert.match(cal.training.skill, /out of sample/);
    const d = (k) => cal.daily.find((r) => r.lead_day === k).skill_oos.bss_wet;
    assert.ok(d(1) > 0.25, `day-1 BSS ${d(1)}`);
    assert.ok(d(1) > d(5) && d(5) > d(10), 'daily skill falls with lead');
    assert.ok(cal.daily.every((r) => r.lead_day > DAILY_MAX_LEAD ? !r.wet : !!r.wet),
        'coefficients ship for days 1–10 only (skill rows go further)');
    // The wetter forecast must raise P(wet): monotone in the ensemble mean.
    for (let k = 1; k <= DAILY_MAX_LEAD; k++) {
        const lo = dailyOutlook(cal, { lead: k, lat: 40, ensMeanMm: 0.1, climWet: 0.3 });
        const hi = dailyOutlook(cal, { lead: k, lat: 40, ensMeanMm: 15, climWet: 0.3 });
        assert.ok(hi.pWet > lo.pWet, `day ${k}: more forecast rain must mean higher odds`);
    }
    // The signal fades: a forecast at the normal reads closer to ⅓ in week 4
    // than a strongly wet forecast does in week 1.
    const w1 = weeklyOutlook(cal, { week: 1, ensWeekMm: 80, climWeekMm: 20 });
    const w4 = weeklyOutlook(cal, { week: 4, ensWeekMm: 80, climWeekMm: 20 });
    assert.ok(w1.above > w4.above, 'the same wet signal is trusted less in week 4');
    assert.ok(cal.weekly.every((r) => r.skill_oos.rpss > -0.02), 'no shipped week is worse than chance out of sample');
    ok(`skill falls with lead (BSS d1 ${d(1)}, d5 ${d(5)}, d10 ${d(10)}); week 4 trusts a signal less than week 1`);
}
// 5 ── the candidate rule (slice 2: two GEFS fits; v3: + ECMWF) ─────────────
{
    assert.ok(cal.training.candidates?.reforecast && cal.training.candidates?.operational, 'both GEFS candidates recorded');
    const gefsBest = (s) => Math.max(s.bss_wet_reforecast_fit, s.bss_wet_operational_fit);
    for (const r of cal.daily) {
        const s = r.skill_oos;
        const fit = { ecmwf: s.bss_wet_ecmwf_fit ?? -Infinity, gefs: gefsBest(s) };
        assert.equal(r.forecast, fit.ecmwf > fit.gefs ? 'ecmwf' : 'gefs', `day ${r.lead_day}: the better model ships`);
        assert.equal(s.bss_wet, Math.max(fit.ecmwf, fit.gefs), `day ${r.lead_day}: the shipped score must be the better candidate's`);
        if (r.forecast === 'ecmwf') {
            assert.equal(r.source, 'ecmwf');
            assert.equal(s.bss_wet_gefs, gefsBest(s), 'the GEFS score beside it is the better GEFS fit');
            assert.ok(r.lead_day <= 13, 'ECMWF open data stops at 360 h: no ECMWF row past day 13');
            if (r.wet) {
                const fb = r.fallback;
                assert.ok(fb?.wet && fb.amount_map && fb.forecast === 'gefs', `day ${r.lead_day}: an ECMWF row keeps its GEFS fallback whole`);
                assert.equal(fb.skill_oos.bss_wet, gefsBest(s), 'the fallback carries its OWN score');
                assert.equal(fb.source, s.bss_wet_reforecast_fit >= s.bss_wet_operational_fit ? 'reforecast' : 'operational');
            }
        } else {
            assert.equal(r.source, s.bss_wet_reforecast_fit >= s.bss_wet_operational_fit ? 'reforecast' : 'operational');
            assert.ok(!r.fallback, 'a GEFS row has no fallback');
        }
        assert.equal(r.amount_source, r.source, 'the amount map follows the probability model, never chosen by MAE');
        if (r.lead_day <= DAILY_MAX_LEAD) {
            assert.ok(s.bss_wet > s.bss_wet_no_forecast_control + 0.01,
                `day ${r.lead_day}: shipped BSS ${s.bss_wet} must clear the forecast-free control ${s.bss_wet_no_forecast_control}`);
        }
        assert.ok(Number.isFinite(r.skill_reforecast.spread_gain_oos), 'spread gain measured');
    }
    for (const r of cal.weekly) {
        const s = r.skill_oos;
        const g = Math.max(s.rpss_reforecast_fit, s.rpss_operational_fit);
        assert.equal(s.rpss, Math.max(g, s.rpss_ecmwf_fit ?? -Infinity));
        if (r.forecast === 'ecmwf') assert.ok(r.fallback?.above && r.fallback.skill_oos.rpss === g && r.week === 1);
        assert.ok(Number.isFinite(s.rpss_no_forecast_control), 'the forecast-free control is recorded');
    }
    // The control is the honest floor: week 4's margin over it is small. If a re-bake
    // ever shows week 4 far above its control, look for leakage before celebrating.
    const w4 = cal.weekly.find((r) => r.week === 4).skill_oos;
    assert.ok(w4.rpss - w4.rpss_no_forecast_control < 0.05, 'week 4 margin over the forecast-free control is implausibly large');
    // MEASURED 2026-12-21 (the bake-off, re-run inside the bake): ECMWF wins every day 1–13 and week 1.
    if (cal.version >= 3) {
        assert.ok(cal.daily.filter((r) => r.lead_day <= 10).every((r) => r.forecast === 'ecmwf'));
        assert.equal(cal.weekly[0].forecast, 'ecmwf');
        assert.ok(cal.weekly.slice(1).every((r) => r.forecast === 'gefs'), 'weeks 2–4 are past ECMWF open data');
    }
    ok('shipped = the better of three candidates on 2025–26; an ECMWF row keeps its GEFS fallback; controls cleared');
}

const chip = skillPhrase(skillFor(cal, { lead: 7 }));
assert.match(chip, /^Day 7 · right about rain \d+ % of the time/);
assert.match(skillPhrase(skillFor(cal, { week: 3 })), /^Week 3 · (weak|useful) signal/);
ok('skill chips read the bake');

console.log(`precip-outlook: ${n} checks passed`);
