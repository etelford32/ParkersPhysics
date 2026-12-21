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
    hourlyWind, windSamplesFromRows, attachWind, ridge, fitModel, purgedSplit, WIND_KEYS, MODELS,
} from '../js/dst-outlook.js';
import { couplingVBs, dynamicPressure } from '../js/ring-current-model.js';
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

ok('hourlyWind: one rule for bake and route — VBs only southward, ≥ 30 of 60 minutes, gaps NaN never 0', () => {
    const smp = [];
    for (let m = 0; m < 60; m++) smp.push({ t: T0 + m * 60e3, v: 500, n: 4, bz: m < 40 ? -5 : 3 });       // hour 0: full
    for (let m = 0; m < 29; m++) smp.push({ t: T0 + HOUR + m * 60e3, v: 400, n: 2, bz: -10 });          // hour 1: 29 minutes
    const h = hourlyWind(smp);
    assert.equal(h.length, 2);
    const vbs0 = (40 * couplingVBs(500, -5) + 20 * 0) / 60;
    assert.ok(Math.abs(h[0][1] - vbs0) < 1e-12);
    assert.ok(Math.abs(h[0][2] - Math.sqrt(dynamicPressure(4, 500))) < 1e-12);
    assert.equal(h[0][3], 500);
    assert.ok(h[1].slice(1).every(Number.isNaN), 'a 29-minute hour is a gap');
});

ok('windSamplesFromRows: speed/density only where sw_flag = ok, Bz also where mag_only (the archive\'s own rule)', () => {
    const t = new Date(T0).toISOString();
    const [a, b, c] = windSamplesFromRows([
        { t, sw_v_km_s: '450', sw_n_cc: 3, sw_bz_nt: -2, sw_flag: 'ok' },
        { t, sw_v_km_s: 450, sw_n_cc: 3, sw_bz_nt: -2, sw_flag: 'mag_only' },
        { t, sw_v_km_s: 450, sw_n_cc: 3, sw_bz_nt: -2, sw_flag: 'gap' },
    ]);
    assert.deepEqual([a.v, a.n, a.bz], [450, 3, -2]);
    assert.deepEqual([b.v, b.n, b.bz], [null, null, -2]);
    assert.deepEqual([c.v, c.n, c.bz], [null, null, null]);
});

ok('wind features never read the anchor hour or later (wind from that hour on is poison and changes nothing)', () => {
    const N = 2000, d = Float64Array.from({ length: N }, (_, i) => -i / 100);
    const mk = () => ({ vbs: Float64Array.from({ length: N }, (_, i) => i), sqp: Float64Array.from({ length: N }, (_, i) => 2 * i), v: Float64Array.from({ length: N }, (_, i) => 3 * i) });
    for (const L of [1, 6, 36, 168]) {
        const a = 1500, clean = features(d, a, L, O, O.periodH, mk());
        assert.equal(clean.b1, a - 1);
        const w = mk(); for (let i = a; i < N; i++) { w.vbs[i] = 1e9; w.sqp[i] = 1e9; w.v[i] = 1e9; }
        assert.deepEqual(features(d, a, L, O, O.periodH, w), clean, `L=${L}`);
        for (const k of WIND_KEYS) assert.ok(Number.isFinite(clean[k]), `${k} at L=${L}`);
    }
});

ok('ridge: λ = 0 recovers exact coefficients on the RAW scale (even for a tiny-valued column); a large λ shrinks toward the mean', () => {
    const r = rng(5), X = [], y = [];
    for (let i = 0; i < 300; i++) { const a = 100 + r() * 50, b = r() * 0.01; X.push([1, a, b]); y.push(7 + 0.2 * a - 300 * b); }
    const g = ridge(X, y, 0), want = [7, 0.2, -300];
    for (let j = 0; j < 3; j++) assert.ok(Math.abs(want[j] - g[j]) < 1e-5 * (1 + Math.abs(want[j])), `${j}: ${g[j]}`);
    for (let i = 0; i < 300; i++) y[i] += r() - 0.5;
    const big = ridge(X, y, 1e6), mean = y.reduce((s, v) => s + v, 0) / y.length;
    assert.ok(Math.abs(big[1]) < 1e-4 && Math.abs(big[2]) < 1e-1);
    assert.ok(Math.abs(X[0].reduce((s, v, j) => s + v * big[j], 0) - mean) < 0.05);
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

// Synthetic Dst DRIVEN by a synthetic wind (a Burton-type response two hours later),
// or — the negative control — the same Dst beside a wind it never saw.
function driven(coupled, seed) {
    const r = rng(seed), N = 24 * 140, d = new Float64Array(N), vbs = new Float64Array(N), sqp = new Float64Array(N).fill(1.4), v = new Float64Array(N);
    let s = 0, x = -10;
    const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    for (let i = 0; i < N; i++) { s = 0.9 * s + gauss(); vbs[i] = Math.max(0, s) * 1.5; v[i] = 420 + 40 * gauss(); }
    const other = Float64Array.from(vbs).reverse();
    for (let i = 0; i < N; i++) {
        x += -(x + 10) / 9 - 4.8 * (i >= 2 ? vbs[i - 2] : 0) + 1.2 * gauss(); // decay to −10 nT, injection 2 h after the wind
        d[i] = x;
    }
    return { t0: T0, d, w: { vbs: coupled ? vbs : other, sqp, v } };
}

ok('a planted wind response is FOUND at 3 h and the wind model ships', () => {
    const r = fitLead(driven(true, 11), 3, small);
    assert.equal(r.wind_gain.verdict, 'ahead', JSON.stringify(r.wind_gain));
    assert.equal(r.model, 'wind');
    assert.equal(r.fallback, 'relax');
});

ok('NEGATIVE CONTROL: with a wind the Dst never saw, the wind model is not shipped', () => {
    const r = fitLead(driven(false, 11), 3, small);
    assert.notEqual(r.wind_gain.verdict, 'ahead', JSON.stringify(r.wind_gain));
    assert.notEqual(r.model, 'wind');
});

ok('the ridge strength is chosen from the training rows ALONE (corrupting every other row changes nothing)', () => {
    const s = driven(true, 4), L = 6, rows = anchorRows(s, L, small);
    const idx = rows.map((_, i) => i).filter((i) => i % 4 !== 0 && MODELS.wind && WIND_KEYS.every((k) => Number.isFinite(rows[i].f[k])));
    const a = fitModel(rows, idx, 'wind', L, small);
    const bad = rows.map((r, i) => (idx.includes(i) ? r : { ...r, y: r.y + 1e4 * Math.sin(i) }));
    const b = fitModel(bad, idx, 'wind', L, small);
    assert.equal(a.lambda, b.lambda);
    assert.deepEqual(a.coef, b.coef);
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
    // purgedSplit is the one split, and it agrees with the brute-force rule above.
    for (let k = 0; k < small.folds; k++) {
        const { train } = purgedSplit(rows, L, fold, k);
        for (const i of train) for (let h = rows[i].absH - 24; h <= rows[i].absH + L; h++) assert.notEqual(fold(h), k);
    }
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

ok('bake: each rung shipped only where its gain was resolved, and the period controls do not resolve', () => {
    for (const L of bake.leads) {
        const base = L.recurrence_gain.verdict === 'ahead' ? 'recur' : 'relax';
        const want = L.wind_gain?.verdict === 'ahead' ? 'wind' : base;
        assert.equal(L.model, want, `lead ${L.lead_h}`);
        if (L.model === 'wind') assert.equal(L.wind_gain.against, base);
        assert.equal(L.fallback, L.model === 'wind' ? base : L.model === 'recur' ? 'relax' : null);
        if (base === 'recur') for (const c of L.recurrence_control) assert.ok(c.ci95[0] <= 0, `control ${c.period_h} h at lead ${L.lead_h} resolved`);
    }
    assert.ok(bake.leads.some((L) => L.model === 'recur'), 'the archive shows recurrence at some lead');
    assert.ok(bake.leads.some((L) => L.model === 'wind'), 'the archive shows a wind gain at some lead');
});

ok('bake: held-out band coverage is near its nominal 80 % for every rung a lead can fall back to', () => {
    for (const L of bake.leads) for (const [m, c] of Object.entries(L.candidates)) {
        assert.ok(c.band.coverage_held_out > 0.72 && c.band.coverage_held_out < 0.88, `lead ${L.lead_h} ${m}: ${c.band.coverage_held_out}`);
    }
});

ok('bake: a lead is shown only when behind neither reference', () => {
    for (const L of bake.leads) assert.equal(L.shown, L.all.vs_persistence.verdict !== 'behind' && L.all.vs_climatology.verdict !== 'behind');
});

// Real archive tail as live history.
const { loadArchive } = await import('../scripts/bz-hindcast.mjs');
const A = loadArchive().archive;
const arch = hourlySeries(A.dst);
const archW = attachWind(arch, hourlyWind((function* () {
    for (let i = 0; i < A.speed.length; i++) yield { t: A.t0Ms + i * A.stepMs, v: A.speed[i], n: A.density[i], bz: A.bz[i] };
})()));

ok('forecast: 168 hourly points from the last observed hour; median equals the coefficients by hand', () => {
    const f = forecast(bake, archW);
    assert.ok(f.ok);
    assert.equal(f.points.length, 168);
    assert.ok(f.points.filter((p) => p.lead_h <= 36).every((p) => p.model === 'wind' && !p.fell_back), 'the wind rung runs where it shipped');
    assert.equal(f.points[0].t, f.anchorMs + HOUR);
    const a = Math.round((f.anchorMs - arch.t0) / HOUR);
    const L = bake.leads.find((x) => x.lead_h === 72), fe = features(arch.d, a, 72, O, bake.settings.period_h);
    const c = L.coef[L.model], x = L.model === 'recur' ? [1, fe.d0, fe.m24, fe.r] : [1, fe.d0, fe.m24];
    const byHand = x.reduce((s, v, i) => s + v * c[i], 0);
    assert.ok(Math.abs(f.points[71].median - byHand) < 1e-9);
    for (const p of f.points) assert.ok(p.p10 <= p.median && p.median <= p.p90 && p.p_storm >= 0 && p.p_storm <= 1);
    // And the wind rung by hand at 6 h.
    const L6 = bake.leads.find((x) => x.lead_h === 6), f6 = features(archW.d, a, 6, O, bake.settings.period_h, archW.w);
    assert.equal(L6.model, 'wind');
    assert.ok(Math.abs(f.points[5].median - MODELS.wind(f6).reduce((s, v, i) => s + v * L6.coef.wind[i], 0)) < 1e-9);
});

ok('forecast: with no wind the wind leads fall back one rung, with that rung\'s own band, and say so', () => {
    const f = forecast(bake, arch), fw = forecast(bake, archW);
    const p = f.points[5], L6 = bake.leads.find((x) => x.lead_h === 6);
    assert.equal(p.model, L6.fallback); assert.ok(p.fell_back);
    assert.ok(Math.abs((p.p90 - p.median) - L6.candidates[L6.fallback].band.p90) < 1e-9);
    assert.notEqual(p.median, fw.points[5].median);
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
    assert.deepEqual(fresh.reasons, ['no_wind_in_window'], 'Dst without wind says so (the outlook falls back)');
    const withWind = body([[now - HOUR, -4]], now, { days: 30, wind: [[now - 2 * HOUR, 1.23456, NaN, 401], [now - 3 * HOUR, NaN, NaN, NaN]] });
    assert.deepEqual(withWind.data.wind, [[new Date(now - 2 * HOUR).toISOString().slice(0, 13), 1.235, null, 401]]);
    assert.equal(withWind.reasons, undefined);
});

console.log(`dst-outlook: ${n} checks passed`);
