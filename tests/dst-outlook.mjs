/**
 * tests/dst-outlook.mjs — gate for the 1–7 day Dst outlook (js/dst-outlook.js),
 * its bake (scripts/build-dst-outlook.mjs) and its history route's pure half.
 *
 *   node tests/dst-outlook.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
    HOUR, OUTLOOK_DEFAULTS as O, hourlySeries, hourlyFromRows, features, ols, rng,
    anchorRows, crossValidate, fitLead, forecast, cdfFromQuantiles, thin,
} from '../js/dst-outlook.js';
import { daysParam, body, STALE_AFTER_MIN } from '../api/ring-current/dst-hourly.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const T0 = Date.parse('2026-01-01T00:00:00Z');

console.log('dst-outlook');

ok('hourlySeries: floors to the hour, gaps are NaN never 0', () => {
    const s = hourlySeries([[T0 + 30 * 60e3, -5], [T0 + 3 * HOUR, -9], [T0 + HOUR, NaN]]);
    assert.equal(s.t0, T0);
    assert.equal(s.d.length, 4);
    assert.equal(s.d[0], -5); assert.ok(Number.isNaN(s.d[1])); assert.ok(Number.isNaN(s.d[2])); assert.equal(s.d[3], -9);
});

ok('hourlyFromRows: 60 minutes of one value collapse to one hour, keyed by dst_t; gaps dropped', () => {
    const rows = [];
    for (let m = 0; m < 120; m++) {
        const t = new Date(T0 + m * 60e3).toISOString();
        const hour = m < 60 ? 0 : 1;
        rows.push({ t, dst_nt: hour ? '-12' : -3, dst_t: new Date(T0 + hour * HOUR).toISOString(), dst_flag: 'ok' });
    }
    rows.push({ t: new Date(T0 + 2 * HOUR).toISOString(), dst_nt: null, dst_t: null, dst_flag: 'gap' });
    rows.push({ t: new Date(T0 + 2 * HOUR).toISOString(), dst_nt: 0, dst_t: new Date(T0 + 2 * HOUR).toISOString(), dst_flag: 'gap' });
    assert.deepEqual(hourlyFromRows(rows), [[T0, -3], [T0 + HOUR, -12]]);
});

ok('ols recovers known coefficients exactly (noise-free)', () => {
    const r = rng(1), X = [], y = [];
    for (let i = 0; i < 200; i++) { const a = r() * 10, b = r() * 10; X.push([1, a, b]); y.push(2 - 0.5 * a + 3 * b); }
    const c = ols(X, y);
    assert.ok(Math.abs(c[0] - 2) < 1e-3 && Math.abs(c[1] + 0.5) < 1e-4 && Math.abs(c[2] - 3) < 1e-4, String(c));
});

ok('features: recurrence never reads the future (R window ends at or before the anchor)', () => {
    const d = Float64Array.from({ length: 2000 }, (_, i) => i);
    for (const L of [1, 24, 168]) {
        const a = 1500, f = features(d, a, L);
        const c = a + L - O.periodH;
        assert.equal(f.r, c, `L=${L}`);
        assert.ok(c + O.recurHalfH <= a);
    }
    // At a lead longer than P − half, the window would reach past the anchor → NaN, not a peek.
    assert.ok(Number.isNaN(features(d, 1500, O.periodH).r));
});

// Synthetic Dst: AR(1) noise around −8 nT, with or without a planted 27.3-day wave.
function synthetic(withWave, seed) {
    const r = rng(seed), N = 24 * 140, d = new Float64Array(N);
    let x = 0;
    for (let i = 0; i < N; i++) {
        const g = Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
        x = 0.97 * x + 3 * g;
        d[i] = -8 + x + (withWave ? 12 * Math.sin(2 * Math.PI * i / O.periodH) : 0);
    }
    return { t0: T0, d };
}
const small = { ...O, bootstrapN: 300, controlPeriodsH: [] };

ok('a planted 27-day wave is FOUND by the recurrence test at 7 days (where the current Dst says nothing about a 27-day wave)', () => {
    const r = fitLead(synthetic(true, 7), 168, small);
    assert.equal(r.recurrence_gain.verdict, 'ahead', JSON.stringify(r.recurrence_gain));
    assert.equal(r.model, 'recur');
});

ok('NEGATIVE CONTROL: with no wave the recurrence term is not shipped', () => {
    const r = fitLead(synthetic(false, 7), 168, small);
    assert.notEqual(r.recurrence_gain.verdict, 'ahead', JSON.stringify(r.recurrence_gain));
    assert.equal(r.model, 'relax');
});

ok('cross-validation purges every training row whose window reaches the test fold', () => {
    const s = synthetic(false, 3), L = 48, rows = anchorRows(s, L, small);
    const blockH = small.blockDays * 24, fold = (h) => Math.floor(h / blockH) % small.folds;
    // Re-derive the training set the way crossValidate does and check the purge rule by brute force.
    for (let k = 0; k < small.folds; k++) {
        for (const r of rows) {
            if (fold(r.absH) === k) continue;
            let touches = false;
            for (let h = r.absH - 24; h <= r.absH + L; h++) if (fold(h) === k) touches = true;
            let kept = true;
            for (let h = r.absH - 24; h <= r.absH + L; h += 24) if (fold(h) === k) kept = false;
            if (fold(r.absH + L) === k) kept = false;
            if (kept) assert.ok(!touches, `row ${r.absH} reaches fold ${k}`);
        }
    }
    const p = crossValidate(rows, L, small);
    assert.ok(p.relax.every(Number.isFinite), 'every row predicted out of sample');
});

ok('cdfFromQuantiles inverts thin()', () => {
    const s = Array.from({ length: 1001 }, (_, i) => i - 500), q = thin(s, 41);
    assert.ok(Math.abs(cdfFromQuantiles(q, 0) - 0.5) < 0.01);
    assert.equal(cdfFromQuantiles(q, -1e9), 0); assert.equal(cdfFromQuantiles(q, 1e9), 1);
});

const bake = JSON.parse(readFileSync(new URL('../data/ring-current/dst-outlook.json', import.meta.url)));

ok('the bake is current (scripts/build-dst-outlook.mjs --check)', () => {
    execFileSync(process.execPath, [new URL('../scripts/build-dst-outlook.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
});

ok('bake: recurrence shipped only where resolved, and the period controls do not resolve', () => {
    for (const L of bake.leads) {
        assert.equal(L.model === 'recur', L.recurrence_gain.verdict === 'ahead', `lead ${L.lead_h}`);
        if (L.model === 'recur') for (const c of L.recurrence_control) assert.ok(c.ci95[0] <= 0, `control ${c.period_h} h at lead ${L.lead_h} resolved`);
    }
    assert.ok(bake.leads.some((L) => L.model === 'recur'), 'the archive shows recurrence at some lead');
});

ok('bake: held-out band coverage is near its nominal 80 %', () => {
    for (const L of bake.leads) assert.ok(L.band.coverage_held_out > 0.72 && L.band.coverage_held_out < 0.88, `lead ${L.lead_h}: ${L.band.coverage_held_out}`);
});

ok('bake: a lead is shown only when behind neither reference', () => {
    for (const L of bake.leads) assert.equal(L.shown, L.all.vs_persistence.verdict !== 'behind' && L.all.vs_climatology.verdict !== 'behind');
});

// Real archive tail as live history.
const { loadArchive } = await import('../scripts/bz-hindcast.mjs');
const arch = hourlySeries(loadArchive().archive.dst);

ok('forecast: 168 hourly points from the last observed hour; median equals the coefficients by hand', () => {
    const f = forecast(bake, arch);
    assert.ok(f.ok);
    assert.equal(f.points.length, 168);
    assert.equal(f.points[0].t, f.anchorMs + HOUR);
    const a = Math.round((f.anchorMs - arch.t0) / HOUR);
    const L = bake.leads.find((x) => x.lead_h === 72), fe = features(arch.d, a, 72, O, bake.settings.period_h);
    const c = L.coef[L.model], x = L.model === 'recur' ? [1, fe.d0, fe.m24, fe.r] : [1, fe.d0, fe.m24];
    const byHand = x.reduce((s, v, i) => s + v * c[i], 0);
    assert.ok(Math.abs(f.points[71].median - byHand) < 1e-9);
    for (const p of f.points) assert.ok(p.p10 <= p.median && p.median <= p.p90 && p.p_storm >= 0 && p.p_storm <= 1);
});

ok('forecast: with under 27 days of history it falls back to decay and says so', () => {
    const short = { t0: arch.t0 + (arch.d.length - 10 * 24) * HOUR, d: arch.d.slice(arch.d.length - 10 * 24) };
    const f = forecast(bake, short);
    assert.ok(f.ok);
    assert.ok(f.points.some((p) => p.fell_back));
    assert.ok(f.points.filter((p) => p.lead_h >= 48).every((p) => p.model === 'relax'));
});

ok('forecast: no Dst → refused, never a number', () => {
    assert.equal(forecast(bake, { t0: T0, d: new Float64Array(5).fill(NaN) }).ok, false);
    assert.equal(forecast(bake, { t0: T0, d: Float64Array.from([-10]) }).why, 'short_history');
});

ok('route: days clamp and freshness (empty = expired, old = stale)', () => {
    assert.equal(daysParam(new URLSearchParams('')), 30);
    assert.equal(daysParam(new URLSearchParams('days=999')), 35);
    assert.equal(daysParam(new URLSearchParams('days=1')), 2);
    assert.equal(daysParam(new URLSearchParams('days=abc')), 30);
    const now = T0 + 100 * HOUR;
    assert.equal(body([], now, { days: 30 }).freshness, 'expired');
    assert.deepEqual(body([], now, { days: 30 }).reasons, ['no_dst_in_window']);
    const fresh = body([[now - HOUR, -4]], now, { days: 30 });
    assert.equal(fresh.freshness, 'fresh'); assert.equal(fresh.age_min, 60); assert.deepEqual(fresh.data.hours, [[new Date(now - HOUR).toISOString().slice(0, 13), -4]]);
    assert.equal(body([[now - (STALE_AFTER_MIN + 1) * 60e3, -4]], now, { days: 30 }).freshness, 'stale');
});

console.log(`dst-outlook: ${n} checks passed`);
