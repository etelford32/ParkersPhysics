/**
 * sgra-orbits.mjs — the S-star kernel against published values and closed forms.
 *   node tests/sgra-orbits.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as O from '../js/sgra/orbits.js';
import { STARS } from '../js/sgra/stars-data.js';

let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} ± ${tol}`);
const S = Object.fromEntries(O.makeStars().map((s) => [s.name, s]));
const newton = Object.fromEntries(O.makeStars(undefined, { pn: 0 }).map((s) => [s.name, s]));
const mas = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * O.MAS_PER_AU;
const len = (v) => Math.hypot(v[0], v[1], v[2]);

{ // 1. constants
    assert.equal(STARS.length, 39);
    near(O.RG_AU * O.MAS_PER_AU * 1000, 5.125, 0.02, 'GM/c² on the sky, μas (GRAVITY 2022: 5.125)');
    near(O.C_AU_YR / 365.25, 173.1446, 1e-3, 'c in AU/day');
    ok('39 bound stars; GM/c² spans 5.13 μas, as GRAVITY publish');
}
{ // 2. Kepler solver: residual at high eccentricity, all phases
    let w = 0;
    for (const e of [0, 0.3, 0.88, 0.9761, 0.9867]) for (let M = -9; M < 9; M += 0.0137) {
        const E = O.solveKepler(M, e); let d = E - e * Math.sin(E) - M; d -= 2 * Math.PI * Math.round(d / 2 / Math.PI); w = Math.max(w, Math.abs(d));
    }
    assert.ok(w < 1e-13, `residual ${w}`); ok(`Kepler's equation solved to ${w.toExponential(1)} up to e = 0.9867`);
}
{ // 3. S2 against what was measured in 2018, none of it an input except the elements
    const p = O.nextPericentre(S.S2, 2018), q = O.skyAt(S.S2, p.t);
    const day = new Date(O.msOfYear(p.t)).toISOString();
    assert.ok(day.startsWith('2018-05-19'), day);
    near(q.r, 120, 1.5, 'S2 closest approach, AU'); near(q.speed, 7700, 100, 'S2 speed at closest approach, km/s');
    near(q.rvRelativity, 200, 15, 'S2 relativistic velocity shift, km/s (GRAVITY 2018: about 200)');
    near(S.S2.el.period, 16.05, 0.01, 'S2 period from M and D');
    ok(`S2: closest ${day.slice(0, 16)}Z at ${q.r.toFixed(1)} AU, ${q.speed.toFixed(0)} km/s, relativity adds ${q.rvRelativity.toFixed(0)} km/s`);
}
{ // 4. precession comes out of the equation of motion; Newton gives none (the control)
    const advance = (s) => {
        const a = O.nextPericentre(s, s.el.tPeri - 1), b = O.nextPericentre(s, a.t + 0.1), u = s.stateAt(a.t), v = s.stateAt(b.t);
        const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        return Math.atan2(len(c), u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) * 180 / Math.PI * 60;
    };
    for (const k of ['S2', 'S29', 'S38', 'S55']) near(advance(S[k]) / S[k].precession, 1, 3e-3, `${k} advance / 6πGM/a(1−e²)c²`);
    assert.ok(advance(newton.S2) < 0.02, 'Newton precesses'); near(S.S2.precession, 12.1, 0.15, 'S2 arcmin per orbit (GRAVITY 2020)');
    ok(`S2 turns ${advance(S.S2).toFixed(2)}′ per orbit from the integration, ${S.S2.precession.toFixed(2)}′ by formula; Newton ${advance(newton.S2).toFixed(3)}′`);
    const L = (s, t) => { const q = s.stateAt(t); return 0.5 * (q[3] ** 2 + q[4] ** 2 + q[5] ** 2) - O.GM / len(q); };
    near(L(newton.S2, 2060) / L(newton.S2, 2010.35), 1, 1e-7, 'Newtonian energy after three orbits');
    const kep = O.keplerState(newton.S2.el, 2050); assert.ok(mas(kep, newton.S2.stateAt(2050)) < 0.002);
    ok('with relativity off the integration is the Kepler ellipse to 2 μas after 40 years');
}
{ // 5. the published ellipse drawn as printed is NOT the orbit near closest approach
    let w = 0; for (let t = 2018.2; t < 2018.6; t += 0.002) w = Math.max(w, mas(O.keplerState(S.S2.el, t), S.S2.stateAt(t)));
    assert.ok(w > 0.1 && w < 1, `${w}`); ok(`drawing the osculating ellipse instead would miss by ${w.toFixed(2)} mas in 2018 (control)`);
}
{ // 6. sky orientation: velocity is the derivative, node and sense of motion are as published
    for (const k of ['S2', 'S29', 'S21', 'S1']) {
        const t = 2026.9, h = 1e-4, a = S[k].stateAt(t - h), b = S[k].stateAt(t + h), c = S[k].stateAt(t);
        for (let j = 0; j < 3; j++) near((b[j] - a[j]) / 2 / h, c[j + 3], 1e-3 * len(c.slice(3)), `${k} v${j}`);
    }
    const cross = (k) => { const s = S[k].stateAt(2025); return s[0] * s[4] - s[1] * s[3]; }; // N×vE − E×vN > 0: PA grows, anticlockwise with E left
    for (const s of Object.values(S)) assert.equal(Math.sign(cross(s.name)), s.el.i < 90 ? 1 : -1, `${s.name} sense on the sky`);
    let crossings = 0;
    for (let t = 2010; t < 2043; t += 0.001) {
        const a = S.S2.stateAt(t), b = S.S2.stateAt(t + 0.001);
        if (a[2] < 0 && b[2] >= 0) { crossings++; const pa = Math.atan2(b[1], b[0]) * 180 / Math.PI; near(((pa - S.S2.el.node + 540) % 360) - 180, 0, 0.5, 'node: crossing away from us'); }
    }
    assert.ok(crossings >= 2); ok('stars cross the sky plane going away at their published node; i > 90° runs clockwise');
}
{ // 7. light delay
    const q = O.skyAt(S.S2, 2026.99), raw = O.skyAt(S.S2, 2026.99, { delay: false });
    near(q.delayDays, q.away / O.C_AU_YR * 365.25, 1e-9, 'delay'); assert.ok(Math.abs(q.delayDays) > 1 && Math.abs(q.delayDays) < 11);
    const moved = Math.hypot(q.dRA - raw.dRA, q.dDec - raw.dDec); assert.ok(moved > 0.01 && moved < 1);
    ok(`S2's light left ${q.delayDays.toFixed(1)} days later or earlier than Sgr A*'s; it moves the star ${moved.toFixed(2)} mas`);
}
{ // 8. uncertainty: GRAVITY stars tight, the 2017 stars loose
    const a = O.skySigmaMas(S.S2, 2027), b = O.skySigmaMas(S.S21, 2027);
    assert.ok(a < 0.5 && b > 3); ok(`position known to about ${a.toFixed(1)} mas (S2) and ${b.toFixed(0)} mas (S21)`);
}
{ // 9. the COMMITTED WASM (Galaxy Map) is the same orbits in [East, North, away]; swapped axes are the control
    const W = await import('../js/sstar-wasm/sstar_wasm.js');
    await W.default({ module_or_path: fs.readFileSync(new URL('../js/sstar-wasm/sstar_wasm_bg.wasm', import.meta.url)) });
    let worst = 0, swapped = 1e9;
    for (let k = 0; k < W.get_star_count(); k++) {
        const s = S[W.get_star_name(k)]; assert.ok(s, `${W.get_star_name(k)} has no published orbit`);
        for (let t = 2000; t < 2050; t += 0.37) {
            const q = W.propagate_sstar(k, 2451545 + (t - 2000) * 365.25), p = s.stateAt(t);
            worst = Math.max(worst, mas([q[1], q[0], q[2]], p));
        }
        const q = W.propagate_sstar(k, 2451545 + 27 * 365.25); swapped = Math.min(swapped, mas([q[0], q[1], q[2]], s.stateAt(2027)));
    }
    assert.ok(worst < 0.1, `WASM differs by ${worst} mas`); assert.ok(swapped > 3);
    ok(`the Galaxy Map's WASM agrees to ${worst.toFixed(3)} mas over 2000–2050 (axes swapped, as before 2026-12: at least ${swapped.toFixed(0)} mas)`);
}
{ // 10. the Galaxy Map's own S-star entries and the deploy script
    const h = fs.readFileSync(new URL('../galactic-map.html', import.meta.url), 'utf8');
    const { galacticToEquatorial } = await import('../js/skyview/galactic-frame.js');
    const D = Math.PI / 180, a = galacticToEquatorial(359.9442, -0.0462), b = galacticToEquatorial(359.9442, -0.0362);
    const pa = Math.atan2((b.raDeg - a.raDeg) * Math.cos(a.decDeg * D), b.decDeg - a.decDeg);
    let seen = 0;
    for (const m of h.matchAll(/abbr: '(S\d+)'[^]*?gcOffset: \[([^\]]+)\]/g)) {
        const [x, y, z] = m[2].split(',').map(Number), s = S[m[1]].stateAt(2027), f = 1 / 63241.077; seen++;
        const want = [-s[2], s[0] * Math.cos(pa) + s[1] * Math.sin(pa), -s[0] * Math.sin(pa) + s[1] * Math.cos(pa)].map((v) => v * f);
        near(Math.hypot(x - want[0], y - want[1], z - want[2]) / Math.hypot(...want), 0, 0.02, `${m[1]} static offset`);
    }
    assert.equal(seen, 8); assert.ok(!/id: 's62'/.test(h), 'S62 is back on an orbit nobody confirmed');
    const sh = fs.readFileSync(new URL('../build-wasm.sh', import.meta.url), 'utf8');
    assert.ok(!/cp [^\n]*sstar_wasm\.wasm/.test(sh), 'build-wasm.sh overwrites the committed S-star WASM with an unloadable one');
    ok('the Galaxy Map carries 8 published orbits, and the deploy no longer overwrites their engine');
}
console.log(`sgra-orbits: ${n} checks passed`);
