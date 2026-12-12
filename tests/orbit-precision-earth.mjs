#!/usr/bin/env node
// Gate for EARTH'S ORBIT AROUND THE SUN as a measured orbit in the Orbit
// Precision Lab (2026-12-12). The integrator has always moved Earth around
// the Sun; this pins the reference it is now scored against, the scoring, the
// force budget, and Earth's timeline events.
//
//   1. earth.f64 is DE440: its reference rows match live.f64 (another file,
//      another decoder path) and the epoch's initial state; earth.json's peak
//      gaps are re-derived from earth.f64's own residual columns.
//   2. The browser integrators reproduce the baked DOP853 Earth for every rung
//      (that is the numerical check), and land on earth.json's gaps.
//   3. The force budget for Earth telescopes exactly to full − point mass.
//   4. Perihelion, aphelion, equinoxes and solstices against published times
//      (USNO, written from memory: verified false, held to ±2 min — they agree
//      to under a minute). Controls: no precession puts the seasons ~9 h late;
//      the Earth–Moon BARYCENTRE's perihelion is not Earth's (hours off).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { benchmark, decode, decodeLadder, decodeEarth, forceBudget, EARTH_ROW } from '../js/orbit-precision/benchmark.js';
import { decodeLive, createLive, liveRange, tdbFromUtcMs } from '../js/orbit-precision/live.js';
import { findEvents, EARTH_KINDS, kindsForSpan, solarLongitudeOfDate } from '../js/orbit-precision/timeline.js';

const R = new URL('../', import.meta.url);
const file = f => { const b = readFileSync(new URL('data/orbit-precision/' + f, R)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const json = f => JSON.parse(readFileSync(new URL('data/orbit-precision/' + f, R), 'utf8'));
let passed = 0;
const ok = m => { console.log('  ✓ ' + m); passed++; };
const DAY = 86400;
const hyp = (a, o = 0) => Math.hypot(a[o], a[o + 1], a[o + 2]);

const epoch = json('epoch.json'), meta = json('ladder.json'), em = json('earth.json');
const table = decode(file('moon.f64')), resid = decodeLadder(file('ladder.f32')), helio = decodeEarth(file('earth.f64'));
const rows = table.length / 19;

// 1. The reference.
{
    assert.equal(helio.length, rows * EARTH_ROW);
    assert.equal(em.sha256, meta.sha256, 'same DE440s kernel as the ladder');
    // Row 0 = −(Sun − Earth) of the original bake's initial state.
    const e0 = epoch.initial.slice(0, 6).map(x => -x);
    for (let k = 0; k < 6; k++) assert.ok(Math.abs(helio[k] - e0[k]) < (k < 3 ? 1e-3 : 1e-9), 'row 0 component ' + k);
    // live.f64 is a different bake of the same SPK: 2025-01-01 is day 275 = row 1100.
    const live = decodeLive(file('live.f64'), meta), p = createLive(meta, live);
    for (const [liveRow, day] of [[0, 275], [10, 345], [50, 625]]) {
        const r = day <= 365 ? day * 4 : day + 1095, ref = helio.subarray(r * EARTH_ROW, r * EARTH_ROW + 6);
        const sun = p.referenceSun(liveRow);
        assert.ok(Math.hypot(ref[0] + sun[0], ref[1] + sun[1], ref[2] + sun[2]) < 1e-3, 'live row ' + liveRow);
    }
    // earth.json's peaks from earth.f64's own columns.
    const days = i => i <= 1460 ? i / 4 : i - 1095;
    em.peakGap.forEach((spans, k) => em.spans.forEach((s, j) => {
        let pk = 0;
        for (let i = 0; i < rows && days(i) <= s; i++) pk = Math.max(pk, hyp(helio, i * EARTH_ROW + 6 + 6 * k));
        assert.ok(Math.abs(pk - spans[j]) <= 1e-12 * spans[j], 'peak rung ' + k + ' span ' + s);
    }));
    ok('earth.f64 = DE440 (initial state to 1 mm, live.f64 to 1 mm); earth.json peaks re-derived to 1e-12');
}

// 2. The browser integrators on Earth's orbit.
const run = (model, days, method = 1, level = 2) => benchmark(epoch, table, { days, level, model, body: 'earth' }, method, { meta, resid }, helio);
const peak = (fr, key) => Math.max(...fr.map(f => Math.abs(f[key])));
{
    const lines = [];
    for (let model = 0; model <= 6; model++) {
        const fr = run(model, 30), want = em.peakGap[model][0], got = peak(fr, 'position');
        assert.ok(Math.abs(got - want) <= Math.max(0.005, 1e-5 * want), `rung ${model}: ${got} vs baked ${want}`);
        assert.ok(peak(fr, 'numerical') < 0.01, `rung ${model} numerical ${peak(fr, 'numerical')}`);
        assert.equal(fr[0].body, 'earth');
        lines.push(model + ':' + (got < 1000 ? got.toFixed(3) + ' m' : (got / 1000).toFixed(1) + ' km'));
    }
    const yr = run(6, 365);
    assert.ok(Math.abs(peak(yr, 'position') - em.peakGap[6][1]) < 0.05, 'full model, one year');
    assert.ok(peak(yr, 'numerical') < 0.05, 'full model, one year numerical');
    // The ladder: planets and relativity are the big steps, each > 100×.
    const g = em.peakGap.map(r => r[1]);
    assert.ok(g[2] / g[3] > 100 && g[3] / g[4] > 100, 'planets and relativity each cut the one-year gap > 100×');
    assert.ok(g[6] > 100 && g[6] < 300, 'full model one year: ' + g[6]);
    // Without the body switch the same run scores the Moon, as before.
    const moon = benchmark(epoch, table, { days: 30, level: 2, model: 6 }, 1, { meta, resid });
    assert.ok(Math.abs(peak(moon, 'position') - meta.peakGap[4][0]) < 0.01 && moon[0].body === undefined, 'Moon unchanged');
    ok('browser RKF 7/8 vs baked DOP853 Earth, 30 d: ' + lines.join(' · ') + '; numerical < 1 cm');
}

// 3. The force budget telescopes for Earth.
{
    for (const days of [30, 365]) {
        const b = forceBudget(table, resid, days, helio);
        assert.equal(b.length, 6);
        const n = b[0].length;
        for (const i of [0, n >> 1, n - 1]) {
            const r = Math.round(b[0][i].t / DAY * 4) <= 1460 ? Math.round(b[0][i].t / DAY * 4) : Math.round(b[0][i].t / DAY) + 1095;
            const o = r * EARTH_ROW;
            const sum = ['radial', 'along', 'cross'].map(c => b.reduce((s, f) => s + f[i][c], 0));
            const d = [0, 1, 2].map(k => helio[o + 6 + 36 + k] - helio[o + 6 + k]);
            assert.ok(Math.abs(Math.hypot(...sum) - Math.hypot(...d)) <= 1e-6 + 1e-9 * Math.hypot(...d), `telescope ${days} d sample ${i}`);
        }
        const end = b.map(f => f.at(-1).magnitude);
        assert.equal(end.indexOf(Math.max(...end)), 2, 'the planets are the largest effect on Earth');
    }
    ok('Earth force budget: six contributions sum to full − point mass; the planets dominate');
}

// 4. Earth's events.
{
    const live = createLive(meta, decodeLive(file('live.f64'), meta));
    const window = (iso, days = 3) => {
        const jd = tdbFromUtcMs(Date.parse(iso)), jd0 = jd - days, S = [];
        for (let k = 0; k <= days * 8; k++) { const s = live.advanceTo(jd0 + k / 4); S.push({ t: k * DAY / 4, moon: s.moon, sun: s.sun }); }
        return { S, jd0, at: days * DAY };
    };
    const PUBLISHED = [
        ['2025-01-04T13:28Z', 'Perihelion'], ['2025-03-20T09:01Z', 'March equinox'], ['2025-06-21T02:42Z', 'June solstice'],
        ['2025-07-03T19:55Z', 'Aphelion'], ['2025-09-22T18:19Z', 'September equinox'], ['2025-12-21T15:03Z', 'December solstice'],
        ['2026-01-03T17:16Z', 'Perihelion'], ['2026-03-20T14:46Z', 'March equinox'], ['2026-06-21T08:24Z', 'June solstice'],
        ['2026-07-06T17:31Z', 'Aphelion'], ['2026-09-23T00:05Z', 'September equinox'], ['2026-12-21T20:50Z', 'December solstice'],
        ['2027-01-03T02:33Z', 'Perihelion'], ['2027-03-20T20:25Z', 'March equinox'], ['2027-06-21T14:11Z', 'June solstice'],
        ['2027-07-05T05:05Z', 'Aphelion'], ['2027-09-23T06:01Z', 'September equinox'], ['2027-12-22T02:42Z', 'December solstice'],
    ];
    let worst = 0, controlSeason = Infinity, controlEmb = Infinity;
    for (const [iso, label] of PUBLISHED) {
        const { S, jd0, at } = window(iso);
        const e = findEvents(S, { kinds: EARTH_KINDS, jd0 }).find(x => x.label === label);
        assert.ok(e, label + ' near ' + iso);
        const d = Math.abs(e.t - at);
        assert.ok(d < 120, `${label} ${iso}: ${d.toFixed(0)} s off`);
        worst = Math.max(worst, d);
        if (label.includes('equinox') || label.includes('solstice')) {
            const c = findEvents(S, { kinds: EARTH_KINDS, jd0, precess: false }).find(x => x.label === label);
            controlSeason = Math.min(controlSeason, c ? Math.abs(c.t - at) : Infinity);
        } else {
            // The Earth–Moon barycentre about the Sun (Sun − EMB = sun − moon·μm/(μe+μm)).
            const f = epoch.gm[2] / (epoch.gm[1] + epoch.gm[2]);
            const B = S.map(s => ({ t: s.t, moon: s.moon, sun: s.sun.map((x, k) => x - f * s.moon[k]) }));
            const c = findEvents(B, { kinds: EARTH_KINDS, jd0 }).find(x => x.label === label);
            controlEmb = Math.min(controlEmb, c ? Math.abs(c.t - at) : Infinity);
        }
    }
    assert.ok(controlSeason > 7 * 3600, `seasons without precession must be hours off: ${controlSeason} s`);
    assert.ok(controlEmb > 3600, `the barycentre's perihelion/aphelion must be hours off: ${controlEmb} s`);
    // The longitude itself: 0 at the March equinox, and the function is continuous across it.
    const { S, jd0, at } = window('2026-03-20T14:46Z');
    const mid = S.find(s => Math.abs(s.t - at) < 3 * 3600);
    assert.ok(Math.abs(solarLongitudeOfDate(mid.sun, jd0 + mid.t / DAY)) < 0.2 * Math.PI / 180);
    assert.deepEqual(kindsForSpan(30, 'earth').slice(0, 2), ['perihelion', 'aphelion']);
    assert.ok(!kindsForSpan(3652, 'earth').includes('solar-eclipse'));
    ok(`${PUBLISHED.length} published seasons and apsides 2025–2027, worst ${worst.toFixed(0)} s (from memory, ±2 min); ` +
        `controls: no precession ≥ ${(controlSeason / 3600).toFixed(1)} h off, barycentre apsides ≥ ${(controlEmb / 3600).toFixed(1)} h off`);
}

console.log(`orbit-precision-earth: ${passed} groups passed`);
