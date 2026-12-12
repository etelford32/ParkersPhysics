#!/usr/bin/env node
// Gate for js/orbit-precision/timeline.js — the Moon's phases, perigees,
// apogees and eclipses that the Orbit Precision Lab's time sliders mark.
//
// Oracles, none of them the finder's own output:
//   1. Closed forms: two circular orbits whose longitudes meet at exactly
//      known instants, and a Kepler ellipse with a known time of perigee.
//   2. The same finder on DE440-seeded states sampled every 15 min: the
//      6-hourly bench spacing must reproduce it (that bounds the display
//      interpolation, and is why apsides are quoted to ~20 s).
//   3. Published almanac times (NASA eclipse pages, USNO phases) for
//      2025–2026, written from memory and so held to ±2 min — they agree to
//      seconds. verified: false.
// Negative controls (each must FAIL the property the method is chosen for):
//   · linear interpolation between samples (phases 30× worse),
//   · geometric instead of apparent longitudes (phases ~45 s late),
//   · the Sun–Moon angle's minimum as "new moon" (up to ~34 min off).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeLive, createLive, tdbFromUtcMs } from '../js/orbit-precision/live.js';
import {
    findEvents, elongation, stateAt, hermite6, kindsForSpan, eventNear, stepEvent,
    OBLIQUITY_J2000, KINDS,
} from '../js/orbit-precision/timeline.js';

const R = new URL('../', import.meta.url);
let passed = 0;
const ok = m => { console.log('  ✓ ' + m); passed++; };
const DAY = 86400;

// 1a. Two circular orbits on the ecliptic (geometric longitudes, so the phase
// instants are exact): λ = ω t + φ, written into the equatorial frame.
{
    const ce = Math.cos(OBLIQUITY_J2000), se = Math.sin(OBLIQUITY_J2000);
    const toEq = (x, y, vx, vy) => [x, y * ce, y * se, vx, vy * ce, vy * se];
    const wm = 2 * Math.PI / (27.321661 * DAY), ws = 2 * Math.PI / (365.25636 * DAY);
    const pm = 0.3, ps = 2.1, rm = 3.844e8, rs = 1.496e11;
    const at = t => ({
        t,
        moon: toEq(rm * Math.cos(wm * t + pm), rm * Math.sin(wm * t + pm), -rm * wm * Math.sin(wm * t + pm), rm * wm * Math.cos(wm * t + pm)),
        sun: toEq(rs * Math.cos(ws * t + ps), rs * Math.sin(ws * t + ps), -rs * ws * Math.sin(ws * t + ps), rs * ws * Math.cos(ws * t + ps)),
    });
    const S = []; for (let t = 0; t <= 60 * DAY; t += DAY / 4) S.push(at(t));
    const ev = findEvents(S, { geometric: true, kinds: ['new', 'first', 'full', 'last'] });
    const dw = wm - ws, angle = { new: 0, first: Math.PI / 2, full: Math.PI, last: 1.5 * Math.PI };
    let worst = 0;
    for (const e of ev) {
        let x = (ps - pm + angle[e.kind]) / dw;
        x = x - Math.round((x - e.t) / (2 * Math.PI / dw)) * (2 * Math.PI / dw);
        worst = Math.max(worst, Math.abs(x - e.t));
    }
    assert.equal(ev.length, 8, 'two synodic months hold eight phases');
    assert.ok(worst < 0.2, `phase instants: worst ${worst} s`);
    assert.deepEqual(ev.map(e => e.kind).slice(0, 4).sort(), ['first', 'full', 'last', 'new']);
    ok(`circular orbits: 8 phases at their closed-form instants (worst ${worst.toFixed(3)} s)`);
}
// 1b. A Kepler ellipse with perigee at a known instant.
{
    const mu = 4.0350e14, a = 3.844e8, e = 0.0549, n = Math.sqrt(mu / a ** 3), tp = 3.3 * DAY;
    const at = t => {
        const M = n * (t - tp); let E = M;
        for (let i = 0; i < 30; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
        const r = a * (1 - e * Math.cos(E)), x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
        const Ed = n / (1 - e * Math.cos(E)), vx = -a * Math.sin(E) * Ed, vy = a * Math.sqrt(1 - e * e) * Math.cos(E) * Ed;
        return { t, r, moon: [x, y, 0, vx, vy, 0], sun: [1.5e11, 0, 0, 0, 0, 0] };
    };
    const S = []; for (let t = 0; t <= 40 * DAY; t += DAY / 16) S.push(at(t));
    const ev = findEvents(S, { kinds: ['perigee', 'apogee'] });
    const T = 2 * Math.PI / n, per = ev.filter(x => x.kind === 'perigee'), apo = ev.filter(x => x.kind === 'apogee');
    assert.ok(per.length >= 1 && apo.length >= 1);
    for (const p of per) assert.ok(Math.abs(((p.t - tp) % T + T + T / 2) % T - T / 2) < 2, `perigee at ${p.t}`);
    for (const p of apo) assert.ok(Math.abs(((p.t - tp - T / 2) % T + T + T / 2) % T - T / 2) < 2, `apogee at ${p.t}`);
    assert.ok(Math.abs(per[0].distanceM - a * (1 - e)) < 50, 'perigee distance a(1 − e)');
    ok(`Kepler ellipse: ${per.length} perigees, ${apo.length} apogees within 2 s of the closed form, distance a(1 − e)`);
}

// 2. DE440-seeded states, as live mode samples them.
const meta = JSON.parse(readFileSync(new URL('data/orbit-precision/ladder.json', R), 'utf8'));
const buf = readFileSync(new URL('data/orbit-precision/live.f64', R));
const live = createLive(meta, decodeLive(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), meta));
const JD0 = tdbFromUtcMs(Date.parse('2025-01-01T00:00:00Z'));
const sample = (jd0, days, step) => {
    const S = [];
    for (let k = 0; k <= Math.round(days / step); k++) { const s = live.advanceTo(jd0 + k * step); S.push({ t: k * step * DAY, moon: s.moon, sun: s.sun }); }
    return S;
};
const fine = sample(JD0, 366, 1 / 96), bench = sample(JD0, 366, 0.25);
const ref = findEvents(fine);
const worstBy = (A, B, kinds) => {
    let w = 0;
    for (const a of A.filter(x => kinds.includes(x.kind))) {
        const b = B.filter(x => x.kind === a.kind).sort((p, q) => Math.abs(p.t - a.t) - Math.abs(q.t - a.t))[0];
        assert.ok(b, `${a.label} at ${a.t} missing`);
        w = Math.max(w, Math.abs(a.t - b.t));
    }
    return w;
};
const PH = ['new', 'first', 'full', 'last'], APS = ['perigee', 'apogee'], ECL = ['solar-eclipse', 'lunar-eclipse'];
{
    const ev6 = findEvents(bench);
    assert.equal(ev6.length, ref.length, 'same events at 6 h spacing');
    const ph = worstBy(ref, ev6, PH), ap = worstBy(ref, ev6, APS), ec = worstBy(ref, ev6, ECL);
    assert.ok(ph < 1, `phases at 6 h: ${ph} s`);
    assert.ok(ec < 1, `eclipses at 6 h: ${ec} s`);
    assert.ok(ap < 30, `apsides at 6 h: ${ap} s`);
    // 2025: 12–13 of each phase, 13–14 perigees and apogees, two lunar + two solar eclipses.
    for (const k of PH) assert.ok(ref.filter(e => e.kind === k).length >= 12);
    assert.deepEqual(ref.filter(e => ECL.includes(e.kind)).map(e => e.label),
        ['Total lunar eclipse', 'Partial solar eclipse', 'Total lunar eclipse', 'Partial solar eclipse']);
    ok(`2025 at the bench's 6 h spacing vs 15 min: phases ${ph.toFixed(2)} s, eclipses ${ec.toFixed(2)} s, apsides ${ap.toFixed(1)} s`);

    // Negative controls.
    const lin = findEvents(bench, { interp: (a, b, u) => a.map((x, k) => x + u * (b[k] - x)) });
    const phLin = worstBy(ref, lin, PH);
    assert.ok(phLin > 20 * ph && phLin > 0.5, `linear interpolation must be clearly worse: ${phLin} vs ${ph}`);
    const geo = findEvents(bench, { geometric: true });
    const phGeo = worstBy(ref, geo, PH);
    assert.ok(phGeo > 20 && phGeo < 90, `geometric longitudes shift phases by the aberration: ${phGeo} s`);
    let elong = 0;
    for (const e of ref.filter(x => x.kind === 'new')) {
        let best = null;
        for (const s of fine) if (Math.abs(s.t - e.t) < 2 * DAY) { const v = elongation(s); if (!best || v < best.v) best = { v, t: s.t }; }
        elong = Math.max(elong, Math.abs(best.t - e.t));
    }
    assert.ok(elong > 15 * 60, `the Sun–Moon angle's minimum is not new moon: ${elong} s`);
    ok(`controls: linear ${phLin.toFixed(1)} s, geometric ${phGeo.toFixed(0)} s, minimum Sun–Moon angle ${(elong / 60).toFixed(0)} min off`);
}

// 3. Published times (UT), from memory: verified: false, so ±2 min.
{
    const PUBLISHED = [
        ['2025-03-14T06:58:43Z', 'Total lunar eclipse'], ['2025-03-29T10:47:25Z', 'Partial solar eclipse'],
        ['2025-09-07T18:11:47Z', 'Total lunar eclipse'], ['2025-09-21T19:41:59Z', 'Partial solar eclipse'],
        ['2026-02-17T12:12:06Z', 'Annular solar eclipse'], ['2026-03-03T11:33:39Z', 'Total lunar eclipse'],
        ['2026-08-12T17:46:06Z', 'Total solar eclipse'], ['2026-08-28T04:13:00Z', 'Partial lunar eclipse'],
        ['2025-03-14T06:55:00Z', 'Full Moon'], ['2025-03-29T10:58:00Z', 'New Moon'],
        ['2025-09-07T18:09:00Z', 'Full Moon'], ['2025-09-21T19:54:00Z', 'New Moon'],
        ['2026-08-12T17:37:00Z', 'New Moon'], ['2026-08-28T04:18:00Z', 'Full Moon'],
    ];
    let worst = 0;
    for (const [iso, label] of PUBLISHED) {
        const jd = tdbFromUtcMs(Date.parse(iso)), S = sample(jd - 1, 2, 1 / 16), ev = findEvents(S);
        const e = ev.find(x => x.label === label);
        assert.ok(e, `${label} near ${iso}: found ${ev.map(x => x.label)}`);
        const d = Math.abs(e.t - DAY);
        assert.ok(d < 120, `${label} ${iso}: ${d.toFixed(0)} s off`);
        worst = Math.max(worst, d);
    }
    ok(`${PUBLISHED.length} published eclipse and phase times, worst ${worst.toFixed(0)} s (from memory, ±2 min)`);
}

// 4. The slider helpers.
{
    assert.deepEqual(kindsForSpan(30), KINDS);
    assert.deepEqual(kindsForSpan(365), ['new', 'full', 'solar-eclipse', 'lunar-eclipse']);
    assert.deepEqual(kindsForSpan(3652), ['solar-eclipse', 'lunar-eclipse']);
    const ev = [{ kind: 'new', t: 100 }, { kind: 'solar-eclipse', t: 160 }, { kind: 'full', t: 1000 }];
    assert.equal(eventNear(ev, 110, 100).kind, 'solar-eclipse', 'an eclipse outranks the phase beside it');
    assert.equal(eventNear(ev, 500, 100), null);
    assert.equal(stepEvent(ev, 100, 1).t, 160);
    assert.equal(stepEvent(ev, 160.5, 1).t, 1000, 'within a second counts as being on the event');
    assert.equal(stepEvent(ev, 160, -1).t, 100);
    assert.equal(stepEvent(ev, 1000, 1), null);
    assert.equal(stateAt(fine, -1), null);
    const mid = stateAt(fine, fine[10].t);
    assert.deepEqual(mid.moon.slice(0, 3), fine[10].moon.slice(0, 3));
    // hermite6's velocity is the derivative of its position.
    const a = fine[3], b = fine[4], h = b.t - a.t, u = 0.37, e = 1e-4;
    const p1 = hermite6(a.moon, b.moon, u + e, h), p0 = hermite6(a.moon, b.moon, u - e, h), v = hermite6(a.moon, b.moon, u, h);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs((p1[k] - p0[k]) / (2 * e * h) - v[k + 3]) < 1e-6);
    ok('slider helpers: spans, nearest (eclipses first), stepping, Hermite velocity = d(position)/dt');
}

console.log(`\norbit-precision-timeline: ${passed} groups passed`);
