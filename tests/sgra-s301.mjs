/**
 * sgra-s301.mjs — S301's orbit against its measured points, and the spin's effect
 * on it against exact motion round a spinning hole. Every check has a control.
 *   node tests/sgra-s301.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as O from '../js/sgra/orbits.js';
import * as K from '../js/sgra/s301.js';
import * as L from '../js/sgra/starlight.js';
import { STARS } from '../js/sgra/stars-data.js';
import { PAGE_AXIS_CHECK } from './helpers/sgra-page-axis.mjs';

let n = 0; const ok = (m) => { n++; console.log('  ✓', m); }, D = 180 / Math.PI, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} ± ${tol}`), sum = (v) => v.reduce((s, x) => s + x * x, 0);

// ── the orbit ────────────────────────────────────────────────────────
const TIGHT = 14; // one of the 40 numbers has an error bar of 0.02 mas, finer than the printed orbit
{
    assert.equal(K.POINTS.length, 20);
    for (const [k, row, paper] of [['far end behind', K.ROWS[0], 25.86], ['far end in front', K.ROWS[1], 25.53]]) {
        const f = K.refit(row), left = sum(f.given.filter((_, i) => i !== TIGHT)); assert.ok(left > 20 && left < 29, `${k}: ${left}`);
        const late = K.POINTS.flatMap(([t, x, y, a, b]) => { const q = O.skyAt(O.makeStar({ ...row, tOsc: row.tOsc + 8.68 }), t); return [(x - q.dRA) / a, (y - q.dDec) / b]; }), kep = K.POINTS.flatMap(([t, x, y, a, b]) => { const q = O.skyAt(O.makeStar({ ...row, tOsc: undefined }), t); return [(x - q.dRA) / a, (y - q.dDec) / b]; });
        assert.ok(sum(late.filter((_, i) => i !== TIGHT)) > 1000 && sum(kep.filter((_, i) => i !== TIGHT)) > 200, 'controls');
        // fitted again from the points alone, the error bars are the paper's
        const printed = [row.aAs, row.e, row.iDeg, row.nodeDeg, row.argDeg, row.tPeri].map((v) => v[1]); f.errors.forEach((e, i) => assert.ok(e / printed[i] > 0.75 && e / printed[i] < 1.15, `${f.names[i]}: ${e} vs ${printed[i]}`)); assert.ok(f.chi2 < 30);
        ok(`${k}: chi-square ${left.toFixed(1)} on 39 numbers (paper ${paper} on 40); read as the orbit after the pass ${sum(late.filter((_, i) => i !== TIGHT)).toFixed(0)}, with no relativity ${sum(kep.filter((_, i) => i !== TIGHT)).toFixed(0)}; refitted error bars within 25 % of the printed ones`);
    }
    const a = O.makeStar(K.ROWS[0]), b = O.makeStar(K.ROWS[1]); near(a.rPeri / O.RG_AU / 2, 136, 0.6, 'closest approach, Schwarzschild radii'); near(b.rPeri / O.RG_AU / 2, 142, 0.6, 'the other orbit');
    const top = (s) => { const p = O.nextPericentre(s, 2023); return O.skyAt(s, p.t, { delay: false }).speed; }; near(top(a), 25600, 250, 'top speed'); near(top(b), 25000, 250, 'top speed, the other orbit'); near(a.precession / 60, 2, 0.02, 'gravity, degrees a pass'); near(360 / (a.precession / 60) * a.el.period, 1560, 5, 'years to go right round');
    let same = 0, apart = 0; for (let t = 2017; t < 2030; t += 0.1) { same = Math.max(same, K.apart(a, b, t) / 1000); apart = Math.max(apart, Math.abs(a.stateAt(t)[2] - b.stateAt(t)[2])); } assert.ok(same < 2 && apart > 1900, `${same} ${apart}`);
    const nx = O.nextPericentre(a, 2027); near(nx.t, 2031.81, 0.02, 'next pass'); near(nx.sigma, 0.11, 0.005, 'its error'); assert.ok(K.skyError(K.ROWS[0], 2027) < 0.6 && O.skySigmaMas(a, 2027) > 3, 'errors tied together, and the control that treats them apart');
    ok(`closest ${a.rPeri.toFixed(1)} or ${b.rPeri.toFixed(1)} AU, ${top(a).toFixed(0)} or ${top(b).toFixed(0)} km/s, next in ${nx.t.toFixed(2)}; the two orbits stay within ${same.toFixed(1)} mas on the sky and up to ${apart.toFixed(0)} AU apart in depth`);
    const e = L.emission(STARS.find((s) => s.name === 'S301'), STARS); assert.ok(e.R > 1.4 && e.R < 1.6 && e.how === 'expected' && e.wind === null); ok(`its size from its brightness, ${e.R.toFixed(2)} Suns, is inside the 1.4–1.6 its discoverers give`);
}

// ── the referee: a Kerr geodesic in Kerr–Schild axes, spin along z, G = M = c = 1 ─────────────
const hole = (x, y, z, a) => { const q = x * x + y * y + z * z - a * a, r2 = (q + Math.sqrt(q * q + 4 * a * a * z * z)) / 2, r = Math.sqrt(r2), S = r2 * r2 + a * a * z * z, A = r2 + a * a; return { r, r2, S, A, f: 2 * r2 * r / S, l: [(r * x + a * y) / A, (r * y - a * x) / A, z / r], dr: [x * r2 * r / S, y * r2 * r / S, z * r * A / S] }; };
function rates(q, a, o) {
    const [x, y, z, px, py, pz, pt] = q, { r, r2, S, A, f, l, dr } = hole(x, y, z, a), w = -pt + l[0] * px + l[1] * py + l[2] * pz, ut = -pt + f * w, p = [px, py, pz];
    for (let i = 0; i < 3; i++) { const d = dr[i], dS = 4 * r2 * r * d + (i === 2 ? 2 * a * a * z : 0), df = 6 * r2 * d / S - 2 * r2 * r * dS / (S * S), dl = [(d * x + (i === 0 ? r : 0) + (i === 1 ? a : 0) - (r * x + a * y) * 2 * r * d / A) / A, (d * y + (i === 1 ? r : 0) - (i === 0 ? a : 0) - (r * y - a * x) * 2 * r * d / A) / A, (i === 2 ? 1 / r : 0) - z * d / r2]; o[i] = (p[i] - f * w * l[i]) / ut; o[3 + i] = (0.5 * df * w * w + f * w * (dl[0] * px + dl[1] * py + dl[2] * pz)) / ut; } o[6] = 0;
}
function exact(x, v, a) { // from the far end once round to the far end again
    const F = hole(...x, a), lv = 1 + dot(F.l, v), ut = 1 / Math.sqrt(1 - dot(v, v) - F.f * lv * lv); let q = [...x, ...v.map((c, i) => ut * (c + F.f * lv * F.l[i])), ut * (F.f * lv - 1)], passed = false; const k = [0, 1, 2, 3].map(() => new Float64Array(7)), y = new Float64Array(7), rv = (s) => { rates(s, a, k[0]); return s[0] * k[0][0] + s[1] * k[0][1] + s[2] * k[0][2]; }; let was = rv(q);
    for (;;) { const h = 0.012 * Math.hypot(q[0], q[1], q[2]) ** 1.5; rates(q, a, k[0]); for (const [j, c] of [[1, h / 2], [2, h / 2], [3, h]]) { for (let i = 0; i < 7; i++) y[i] = q[i] + c * k[j - 1][i]; rates(y, a, k[j]); } const o = q; q = q.map((c, i) => c + h / 6 * (k[0][i] + 2 * k[1][i] + 2 * k[2][i] + k[3][i])); const now = rv(q); if (was < 0 && now >= 0) passed = true; if (passed && was > 0 && now <= 0) { const u = was / (was - now); return o.slice(0, 3).map((c, i) => c + u * (q[i] - c)); } was = now; }
}
{
    const row = K.ROWS[0], A = K.axesOf(row), r0 = Math.hypot(...A.s.slice(0, 3)), xh = A.s.slice(0, 3).map((c) => c / r0), v = A.s.slice(3).map((c) => c / O.C_AU_YR), P = O.elementsOf(row).period, look = (x) => ({ round: Math.atan2(-dot(x, A.side), -dot(x, A.near)) * D, out: Math.asin(dot(x, A.up) / Math.hypot(...x)) * D });
    const kerr = (chi, s) => { let e1 = Math.abs(dot(s, xh)) > 0.9 ? A.side : xh; const d = dot(e1, s); e1 = e1.map((c, k) => c - d * s[k]); const m = Math.hypot(...e1); e1 = e1.map((c) => c / m); const e2 = O.cross(s, e1), to = (u) => [dot(u, e1), dot(u, e2), dot(u, s)], R = r0 / O.RG_AU, q = exact(to(xh).map((c) => c * (R + 1)), to(v).map((c) => c * (R + 1) / R), chi); return look([0, 1, 2].map((k) => q[0] * e1[k] + q[1] * e2[k] + q[2] * s[k])); };
    const page = (spin, way = 1) => { const s = O.makeStar(row, { spin: spin && spin.map((c) => c * way), start: A }); let lo = A.t + 0.8 * P, hi = A.t + 1.2 * P; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2, q = s.stateAt(m); if (dot(q.slice(0, 3), q.slice(3)) > 0) lo = m; else hi = m; } return look(s.stateAt(lo).slice(0, 3)); };
    const base = kerr(0, A.up), mine = page(null); near(mine.round, base.round, 0.012, 'gravity alone, degrees'); let worst = 0;
    for (const [chi, tilt, lean] of [[0.94, 0, 0], [0.94, 180, 0], [0.94, 90, 90], [0.94, 90, 0], [0.7, 60, 40], [0.5, 120, 200]]) {
        const spin = K.spinFrom(row, { chi, tilt, lean }), e = kerr(chi, spin.map((c) => c / chi)), p = page(spin), wrong = page(spin, -1), size = 0.115 * chi;
        for (const [a, b, w] of [[e.round - base.round, p.round - mine.round, wrong.round - mine.round], [e.out, p.out, wrong.out]]) { worst = Math.max(worst, Math.abs(a - b) / size); if (Math.abs(a) > 0.2 * size) assert.ok(Math.abs(a - w) / size > 0.3, 'control: the hole spinning the other way'); }
        const f = K.perPass(row, { chi, tilt }); near(p.round - mine.round, f.spin, 0.06 * size + 0.0009, `formula, tilt ${tilt}`);
    }
    assert.ok(worst < 0.01, `${worst}`); near(-K.perPass(row, { chi: 1, tilt: 0 }).spin, 0.11, 0.006, 'the paper’s 0.11° a pass');
    ok(`one pass against exact motion round a spinning hole, six spins: the spin’s part right to ${(100 * worst).toFixed(1)} % (spun the other way: wrong by over 30 %); gravity’s ${mine.round.toFixed(3)}° vs ${base.round.toFixed(3)}°`);
    near(O.C_AU_YR, 63241.077, 0.01, 'c');
}
{ // spin is additive: without it nothing changed, and only it can tip the plane
    const row = K.ROWS[0], a = O.makeStar(row), b = O.makeStar(row, { spin: null, fine: 1 }), c = O.makeStar(row, { spin: [0, 0, 0] }), f = O.makeStar(row, { fine: 4 }); for (const t of [2017.3, 2023.1, 2031.85, 2044]) { a.stateAt(t).forEach((v, i) => { assert.ok(Object.is(v, b.stateAt(t)[i])); assert.ok(Object.is(v, c.stateAt(t)[i]) || Math.abs(v - c.stateAt(t)[i]) < 1e-9); }); near(K.apart(a, f, t), 0, 0.6, 'step size, μas'); }
    const N = 100, flat = K.turning(row, null, N), up = K.turning(row, K.spinFrom(row, { chi: 0.94 }), N), side = K.turning(row, K.spinFrom(row, { chi: 0.94, tilt: 90 }), N);
    assert.ok(flat[N].tipped < 1e-4 && up[N].tipped < 1e-4); near(side[N].tipped, N * K.perPass(row, { chi: 0.94, tilt: 90 }).plane, 0.25, 'tipped'); near(flat[N].turned, 202.65, 0.1, 'turned'); near(up[N].turned - flat[N].turned, -11.1, 0.1, 'with spin'); near(flat[1].t, 2031.81, 0.02, 'pass 1 is the next one'); assert.equal(flat[0].turned, 0);
    const A = K.axesOf(row), s = O.makeStar(row).stateAt(2026.99); assert.ok(dot(O.cross(s.slice(0, 3), s.slice(3)), A.up) > 0 && s[2] > 900, 'today: behind the hole'); assert.ok(A.up[2] > 0.5, 'it goes clockwise on our sky, so its axis points away from us');
    ok(`after ${N} passes gravity has turned the orbit ${flat[N].turned.toFixed(0)}° and tipped it by nothing; a sideways spin tips it ${side[N].tipped.toFixed(1)}°`);
    const back = K.spinAngles(row, K.spinFrom(row, { chi: 1, tilt: 57, lean: -120 })); near(back.tilt, 57, 1e-6, 'tilt'); near(back.lean, -120, 1e-6, 'lean'); PAGE_AXIS_CHECK(row, near);
}
{ // when it could be known, against the discoverers' own forecast
    const row = K.ROWS[0], z = K.onward(row, K.spinFrom(row, { chi: 0.94 })), a = K.onward(row, null); assert.equal(K.apart(a, z, 2025), 0); assert.ok(K.apart(a, z, 2031.5) < 1 && K.apart(a, z, 2035) > 200 && K.apart(a, z, 2045) > 400);
    const at = (o, y, plan) => K.forecast(row, o, [y], plan)[0].sigma, s35 = at({ chi: 1 }, 2035); assert.ok(s35 > 0.05 && s35 < 0.2, `${s35}`); assert.ok(at({ chi: 1 }, 2031) > 1, 'nothing before the pass'); const worst = at({ chi: 1, tilt: 90, lean: 0 }, 2035); assert.ok(worst > 4 * s35, `${worst}`); assert.ok(at({ chi: 1 }, 2035, { speed: 0 }) > 1.4 * s35, 'without its speed'); near(at({ chi: 1, tilt: 180 }, 2035) / s35, 1, 0.1, 'against the spin');
    const f = K.forecast(row, { chi: 0.5 }, [2030, 2033, 2036, 2041]); for (let k = 1; k < f.length; k++) assert.ok(f[k].sigma < f[k - 1].sigma);
    ok(`the two predictions part only after the pass of 2031 (${K.apart(a, z, 2035).toFixed(0)} μas by 2035); on the paper’s plan the spin is known to ± ${s35.toFixed(2)} by 2035 (paper: better than 0.2), and worst, ± ${worst.toFixed(2)}, for a spin along the orbit’s length, as the paper finds`);
}
{ // the panel computes no motion of its own
    const src = fs.readFileSync(new URL('../js/sgra/s301-panel.js', import.meta.url), 'utf8'); assert.ok(!/\b(GM|C_AU_YR|RG_AU)\b|1\.5\b.*\*\*|Math\.PI \*\* /.test(src)); assert.match(src, /K\.forecast\(/); ok('the panel asks the kernel for everything it draws');
}
console.log(`sgra-s301: ${n} checks passed`);
