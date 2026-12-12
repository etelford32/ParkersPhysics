#!/usr/bin/env node
// Gate for js/de440-moon.js (JPL DE440's own Moon: position, librations,
// nutation, 2025–2035) and its consumers: the Moon page's ephemeris and the
// Orbit Precision Lab's laser shot.
//
// Oracles, none of them this reader's own output:
//   • JPL's testpo.440 — the values JPL publishes for checking any reader of
//     the ASCII ephemeris (librations, nutations; machine precision).
//   • The lab's live.f64 — the geocentric Moon decoded from the BINARY
//     de440s.bsp by jplephem (a different file and a different decoder of the
//     same ephemeris): must agree to a millimetre at every weekly row.
//   • The IAU 2009 lunar axes and the 4-term nutation series — the
//     approximations DE440 replaces; they must agree to their stated accuracy
//     (that bounds the reader, and checks those old budget lines).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeDe440Moon, eulerMatrix, paToIcrf, icrfToPa, paToMe, PA_TO_ME } from '../js/de440-moon.js';

const R = new URL('../', import.meta.url);
const json = p => JSON.parse(readFileSync(new URL(p, R), 'utf8'));
const bin = p => Uint8Array.from(readFileSync(new URL(p, R))).buffer;
const de = decodeDe440Moon(json('data/moon/de440-moon.json'), bin('data/moon/de440-moon.f64'));
let passed = 0;
const ok = m => { console.log('  ✓ ' + m); passed++; };
const between = (x, lo, hi, m) => assert.ok(x >= lo && x <= hi, `${m}: ${x} outside [${lo}, ${hi}]`);
const AS = 206264.80624709636;

// 1. JPL's own test points.
{
    const T = json('tests/fixtures/de440-moon/testpo.json');
    assert.ok(T.rows.length >= 10, 'test points inside the window');
    for (const r of T.rows) {
        let v;
        if (r.target === 10) { const m = de.moon(r.jd); v = (r.coord <= 3 ? m.pos[r.coord - 1] : m.vel[r.coord - 4]) / T.AU_km; }
        if (r.target === 14) { const n = de.nutation(r.jd); v = [n.dPsi, n.dEps, n.dPsiDot, n.dEpsDot][r.coord - 1]; }
        if (r.target === 15) { const l = de.libration(r.jd); v = [l.phi, l.theta, l.psi, ...l.rates][r.coord - 1]; }
        const want = Number(r.value);
        between(Math.abs(v - want), 0, 1e-13 * Math.max(1, Math.abs(want)), `testpo ${r.jd} t${r.target} x${r.coord}`);
    }
    ok(`${T.rows.length} JPL testpo.440 values reproduced (librations, nutations) to 1e-13`);
}

// 2. The geocentric Moon against the lab's SPK decoding (live.f64), every weekly row.
{
    const L = await import('../js/orbit-precision/live.js');
    const meta = json('data/orbit-precision/ladder.json'), table = L.decodeLive(bin('data/orbit-precision/live.f64'), meta);
    const { first, last, stepDays } = L.liveRange(meta), p = L.createLive(meta, table);
    let worst = 0, n = 0;
    for (let row = 0; first + row * stepDays <= last; row++) {
        const jd = first + row * stepDays; if (!de.covers(jd)) continue;
        const ref = p.reference(row), m = de.moon(jd);
        worst = Math.max(worst, Math.hypot(m.pos[0] * 1e3 - ref[0], m.pos[1] * 1e3 - ref[1], m.pos[2] * 1e3 - ref[2]));
        n++;
    }
    assert.ok(n > 500, 'weekly rows compared');
    between(worst, 0, 1e-3, 'ASCII vs SPK geocentric Moon (m)');
    ok(`geocentric Moon = the SPK decoding to ${(worst * 1e6).toFixed(1)} µm at ${n} weekly rows`);
}

// 3. Orientation: R is a rotation; R3(ψ)R1(θ)R3(φ) puts the PA pole within a few
//    arcminutes of the IAU 2009 pole and the axes within the ~150 m the IAU model
//    was budgeted at; the TRANSPOSED matrix (the frame read backwards) is far off.
{
    const F = await import('../js/orbit-precision/forces.js');
    let worst = 0, worstT = Infinity;
    for (let jd = de.jdFrom + 1; jd < de.jdTo - 1; jd += 37.3) {
        const P = de.paMatrix(jd), A = F.moonAxes(jd);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
            const d = P[i][0] * P[j][0] + P[i][1] * P[j][1] + P[i][2] * P[j][2];
            between(Math.abs(d - (i === j)), 0, 1e-14, 'orthonormal');
        }
        const ang = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * AS;
        const iau = [[A[0], A[1], A[2]], [A[3], A[4], A[5]], [A[6], A[7], A[8]]];
        for (let k = 0; k < 3; k++) worst = Math.max(worst, ang(P[k], iau[k]));
        const T = [0, 1, 2].map(k => [P[0][k], P[1][k], P[2][k]]);
        worstT = Math.min(worstT, Math.max(...[0, 1, 2].map(k => ang(T[k], iau[k]))));
    }
    between(worst, 0, 200, 'DE440 PA axes vs IAU 2009 (arcsec)');
    assert.ok(worstT > 3600, 'control: the transposed rotation misses by degrees');
    const v = [1, 2, 3], P = eulerMatrix(0.1, 0.4, 1.3), back = paToIcrf(P, icrfToPa(P, v));
    between(Math.hypot(back[0] - 1, back[1] - 2, back[2] - 3), 0, 1e-14, 'paToIcrf ∘ icrfToPa');
    // The libration rate: ψ̇ + φ̇ cos θ is the Moon's spin, one turn per sidereal month.
    const l = de.libration(2461386.5), spin = l.rates[2] + l.rates[0] * Math.cos(l.theta);
    between(2 * Math.PI / spin, 27.0, 27.7, 'spin period from the libration rates (days)');
    ok(`PA axes within ${worst.toFixed(0)}″ of IAU 2009 (the PA–mean-Earth offset plus the IAU model's error); transposed control misses`);
    // PA → ME: DE430's x and y angles as quoted, a length-preserving rotation.
    assert.equal(PA_TO_ME.x, 0.285); assert.equal(PA_TO_ME.y, 78.580);
    const me = paToMe([1737400, 0, 0]);
    between(Math.abs(Math.hypot(...me) - 1737400), 0, 1e-6, 'PA → ME keeps length');
}

// 4. Nutation vs the 4-term series the lab used: within its stated ±0.5″ / ±0.1″.
{
    const { nutation } = await import('../js/sun-precise.js');
    let wp = 0, we = 0;
    for (let jd = de.jdFrom + 1; jd < de.jdTo - 1; jd += 5.1) {
        const n = nutation((jd - 2451545) / 36525), d = de.nutation(jd);
        wp = Math.max(wp, Math.abs(n.dPsi - d.dPsi) * AS); we = Math.max(we, Math.abs(n.eps - n.eps0 - d.dEps) * AS);
    }
    between(wp, 0, 0.5, '4-term Δψ vs DE440 (arcsec)'); between(we, 0, 0.1, '4-term Δε vs DE440 (arcsec)');
    ok(`4-term nutation inside its budget: Δψ ${wp.toFixed(3)}″, Δε ${we.toFixed(3)}″ worst`);
}

// 5. The Moon page (js/moon-ephemeris.js): the DE440 path agrees with the Meeus
//    path to the Meeus series' accuracy plus the physical libration it omits,
//    and says which path answered.
{
    const { lunarGeometry } = await import('../js/moon-ephemeris.js');
    let dKm = 0, dLib = 0, dSun = 0, dIll = 0;
    for (let jd = 2460700.5; jd < 2464600; jd += 3.7) {
        const a = lunarGeometry(jd), b = lunarGeometry(jd, { de });
        assert.equal(a.source, 'meeus'); assert.equal(b.source, 'de440');
        dKm = Math.max(dKm, Math.abs(a.distanceKm - b.distanceKm));
        dLib = Math.max(dLib, Math.abs(a.subEarth.lonDeg - b.subEarth.lonDeg), Math.abs(a.subEarth.latDeg - b.subEarth.latDeg));
        dSun = Math.max(dSun, Math.abs(((a.subSolar.lonDeg - b.subSolar.lonDeg + 540) % 360) - 180), Math.abs(a.subSolar.latDeg - b.subSolar.latDeg));
        dIll = Math.max(dIll, Math.abs(a.illumination - b.illumination));
    }
    between(dKm, 0, 600, 'Meeus vs DE440 distance (km)');
    between(dLib, 0, 0.35, 'Meeus vs DE440 sub-Earth point (deg)');
    between(dSun, 0, 0.35, 'Meeus vs DE440 sub-solar point (deg)');
    between(dIll, 0, 0.01, 'Meeus vs DE440 illuminated fraction');
    assert.equal(lunarGeometry(2470000.5, { de }).source, 'meeus', 'outside the data: Meeus');
    ok(`Moon page: Meeus vs DE440 — distance ${dKm.toFixed(0)} km, sub-Earth ${dLib.toFixed(3)}°, sub-solar ${dSun.toFixed(3)}°, illumination ${dIll.toFixed(4)}`);
}

// 6. The live integration's lunar SHAPE forces barely care which orientation
//    they use: a week with DE440's axes lands within a few millimetres of a week with
//    the IAU 2009 axes (measured 2026-12-12 — orientation does not limit the
//    orbit, so the live integration stays on the IAU axes the ladder pins).
{
    const L = await import('../js/orbit-precision/live.js');
    const meta = json('data/orbit-precision/ladder.json'), table = L.decodeLive(bin('data/orbit-precision/live.f64'), meta);
    const { first, stepDays } = L.liveRange(meta);
    const deAxes = (jd, out) => { const P = de.paMatrix(jd); out.set([...P[0], ...P[1], ...P[2]]); return out; };
    let worst = 0;
    for (const row of [10, 200, 450]) {
        const jd = first + row * stepDays;
        const a = L.createLive(meta, table), b = L.createLive(meta, table, { moonAxes: deAxes });
        const sa = a.advanceTo(jd + stepDays - 1e-9), sb = b.advanceTo(jd + stepDays - 1e-9);
        worst = Math.max(worst, Math.hypot(sa.moon[0] - sb.moon[0], sa.moon[1] - sb.moon[1], sa.moon[2] - sb.moon[2]));
    }
    between(worst, 0, 5e-3, 'IAU vs DE440 axes in the shape forces, one week (m)');
    ok(`shape forces: IAU 2009 vs DE440 orientation moves a week's Moon by ${(worst * 1e3).toFixed(2)} mm`);
}

// 7. The laser shot (js/orbit-precision/observe.js): with DE440's orientation and
//    nutation the reflector moves by less than the old IAU-path budget said it
//    could (that budget was honest), and the new budget is about a metre.
{
    const L = await import('../js/orbit-precision/live.js'), O = await import('../js/orbit-precision/observe.js');
    const meta = json('data/orbit-precision/ladder.json'), E = json('data/orbit-precision/eop.json');
    const live = L.createLive(meta, L.decodeLive(bin('data/orbit-precision/live.f64'), meta));
    let shots = 0, worstShift = 0, worstBudget = 0, worstRow = '';
    for (let h = 0; h < 72; h += 1.5) {
        const ms = Date.UTC(2026, 11, 1) + h * 36e5, jdUtc = L.utcMsToJd(ms), jdTdb = L.tdbFromUtcMs(ms);
        const s = live.advanceTo(jdTdb), e = O.eopAt(E, jdUtc - 2400000.5);
        for (const refl of O.REFLECTORS) {
            const shot = { bary: s.bary, jdTdb, jdUtc, site: O.STATIONS[0], refl };
            const base = { ut1MinusUtc: e.ut1, polar: [e.xp, e.yp], eop: e, moonModel: 0.1 };
            const a = O.roundTrip(shot, base); if (!a.visible) continue;
            const b = O.roundTrip(shot, { ...base, lunar: de });
            const old = O.errorBudget(shot, base), now = O.errorBudget(shot, { ...base, lunar: de });
            const shift = Math.abs(b.roundTrip - a.roundTrip) * O.C / 2;
            between(shift, 0, old.total, 'IAU → DE440 shift inside the old budget (m)');
            assert.ok(now.rows.find(r => r.id === 'lunarFrame').label.includes('DE440'), 'budget names DE440');
            if (now.total > worstBudget) worstRow = now.rows.reduce((x, y) => y.m > x.m ? y : x).id + ' at ' + (a.elevation * 180 / Math.PI).toFixed(1) + '°';
            worstShift = Math.max(worstShift, shift); worstBudget = Math.max(worstBudget, now.total); shots++;
        }
    }
    assert.ok(shots > 20, 'shots seen from Apache Point');
    between(worstBudget, 0, 5, 'budget with DE440 (m)');
    ok(`laser shot: IAU → DE440 moves the range by up to ${worstShift.toFixed(1)} m (inside the old budget); new budget ≤ ${worstBudget.toFixed(2)} m (largest: ${worstRow}) over ${shots} shots`);
}

console.log(`de440-moon: ${passed} groups passed`);
