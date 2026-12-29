/**
 * sgra-flow.mjs — the Sagittarius A* gas model: relativity, radiation, and the
 * published measurements it was fitted to.      node tests/sgra-flow.mjs
 */
import assert from 'node:assert/strict';
import * as F from '../js/sgra/flow.js';
import * as Ob from '../js/sgra/observables.js';
import { CONSTRAINTS as K, verdict } from '../js/sgra/constraints.js';
import { makeRasters, predict, geometry, misfit, INC, SPIN_PA } from '../js/sgra/model.js';
import { FITS, DEFAULT_SPIN } from '../js/sgra/fit-data.js';

let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} ± ${tol}`);
const rel = (a, b, tol, m) => near(a / b, 1, tol, m);

{ // scale and closed forms
    near(F.RG_MUAS, 5.125, 0.02, 'GM/c² in μas'); near(F.TG_S, 21.18, 0.05, 'GM/c³ in s');
    near(F.isco(0), 6, 1e-12, 'isco a=0'); near(F.isco(0.94), 2.0239, 1e-3, 'isco a=0.94');
    const e = F.shadowEdge({ a: 0, inc: INC, mix: 0.7 }, 12); for (const r of e.r) near(r, Math.sqrt(27), 2e-3, 'shadow radius, spin 0');
    const s = F.shadowEdge({ a: 0.94, inc: 90, mix: 0.7 }, 4); // edge-on Kerr: impact parameters of the two equatorial photon orbits
    const b = (sg) => { const a = sg * 0.94, r = 2 * (1 + Math.cos(2 / 3 * Math.acos(-a))); return -(r ** 3 - 3 * r * r + a * a * r + a * a) / (a * (r - 1)); };
    const lo = Math.min(Math.abs(b(1)), Math.abs(b(-1))), hi = Math.max(Math.abs(b(1)), Math.abs(b(-1)));
    const L = Math.abs(s.cx - s.r[2]), Rr = Math.abs(s.cx + s.r[0]); near(Math.min(L, Rr), lo, 0.02, 'edge-on Kerr shadow, near side'); near(Math.max(L, Rr), hi, 0.02, 'edge-on Kerr shadow, far side');
    ok(`shadow radius √27 at spin 0; edge-on at spin 0.94 its sides stand at ${lo.toFixed(2)} and ${hi.toFixed(2)} GM/c², the photon-orbit values`);
}
{ // the gas: circular orbits have the textbook energy; a face-on ring is shifted by √(1−3/r)
    for (const [a, r] of [[0, 8], [0.5, 7], [0.94, 5]]) {
        const u = F.gasFlow(a, 1)(r, 1, 0), E = (1 - 2 / r) * u[0] + 2 * a / r * u[2];
        rel(E, (1 - 2 / r + a / r ** 1.5) / Math.sqrt(1 - 3 / r + 2 * a / r ** 1.5), 1e-9, `orbital energy a=${a}`);
    }
    const tr = F.makeTracer({ a: 0, inc: 0.02, mix: 1, fine: 3 }); let seen = 0;
    for (const b of [7, 9, 12]) {
        const q = tr(b, 0), P = q.path; for (let k = 1; k < q.n; k++) { const o = k * F.STRIDE, z0 = P[o + 1 - F.STRIDE], z1 = P[o + 1]; if (z0 > 0 && z1 <= 0) { const f = z0 / (z0 - z1), r = P[o - F.STRIDE] * (1 - f) + P[o] * f, inv = P[o + 2 - F.STRIDE] * (1 - f) + P[o + 2] * f; near(1 / inv, Math.sqrt(1 - 3 / r), 2e-3, `face-on shift at r=${r.toFixed(2)}`); seen++; break; } }
    }
    assert.equal(seen, 3); ok('orbiting gas has the textbook energy, and a face-on orbit is reddened by √(1−3/r)');
}
{ // sense of rotation and light delay
    const angle = (inc) => { const tr = F.makeTracer({ a: 0.5, inc, mix: 0.7 }); const phi = (al, be) => { const q = tr(al, be), P = q.path; for (let k = 1; k < q.n; k++) { const o = k * F.STRIDE; if (P[o + 1 - F.STRIDE] * P[o + 1] <= 0) return P[o + 4]; } }; const a = phi(10, 0), b = phi(10 * Math.cos(0.3), 10 * Math.sin(0.3)); return Math.atan2(Math.sin(b - a), Math.cos(b - a)); };
    assert.ok(angle(25) > 0.2 && angle(155) < -0.2); ok('seen from 155° the gas runs clockwise; from 25° anticlockwise');
    const tr = F.makeTracer({ a: 0, inc: 90, mix: 0.7, fine: 2 }), q = tr(0.02, 0.02), P = q.path, at = (r0) => { for (let k = 0; k < q.n; k++) if (P[k * F.STRIDE] < r0) return k * F.STRIDE; };
    const i = at(40), j = at(6), tb = (r) => r + 2 * Math.log(r / 2 - 1), tc = (r) => 2 * Math.log(r / 2 - 1);
    // path delay is stored for the falling-in clock: Schwarzschild time less 2 ln(r/2−1) once more
    rel((P[j + 5] - P[i + 5]), (tb(P[i]) - tb(P[j])) - (tc(P[j]) - tc(P[i])), 0.01, 'radial light travel time');
    // and it is counted from the hole, not from the camera: seen face-on, gas at 6 and at 14 is seen at nearly the same moment
    const fo = F.makeTracer({ a: 0, inc: 0.5, mix: 0.7 }), seen = [7, 15].map((b) => { const g = fo(b, 0), A = g.path; for (let k = 1; k < g.n; k++) if (A[(k - 1) * F.STRIDE + 1] > 0 && A[k * F.STRIDE + 1] <= 0) return [A[k * F.STRIDE], A[k * F.STRIDE + 5]]; }), wind = Math.abs(F.orbitRate(seen[0][0], 0) * seen[0][1] - F.orbitRate(seen[1][0], 0) * seen[1][1]);
    assert.ok(wind < 1.2, `delay winds the pattern by ${wind} rad between r = ${seen[0][0]} and ${seen[1][0]}`); assert.ok(Math.abs(F.orbitRate(seen[0][0], 0) * (seen[0][1] + 1000) - F.orbitRate(seen[1][0], 0) * (seen[1][1] + 1000)) > 20);
    ok('light travel time along a radial ray is r + 2 ln(r/2 − 1), counted from the hole');
}
{ // radiation: the emission fit against the exact integral; transfer against its closed form
    const Fx = (x) => { let s = 0; for (let k = 0; k < 400; k++) { const t = (k + 0.5) * 12 / 400, e = x * Math.cosh(t); if (e > 700) break; s += Math.exp(-e) * Math.cosh(5 * t / 3) / Math.cosh(t); } return x * s * 12 / 400; };
    let w = 0; for (const x of [0.1, 1, 10, 100, 1000]) { let s = 0; for (let k = 0; k < 3000; k++) { const z = (k + 0.5) * 0.02; s += z * z * Math.exp(-z) * Fx(x / z / z); } w = Math.max(w, Math.abs(F.synchI(x) / (s * 0.02 / x) - 1)); }
    assert.ok(w < 0.006, `${w}`); ok(`synchrotron formula within ${(100 * w).toFixed(2)} % of the exact integral over four decades`);
    const m = { ...FITS[2].m }, g = F.plasma(m, 5, 0), inv = 1.3, N = 400, path = new Float64Array(N * F.STRIDE); for (let k = 0; k < N; k++) path.set([5, 0, inv, 0.05, 0, 0], k * F.STRIDE);
    const nu = 230e9, j = F.emissivity(nu * inv, g.ne, g.Th, g.B), B = F.planck(nu * inv, g.Th), tau = j / B * inv * N * 0.05 * F.RG_CM;
    rel(F.rayIntensity({ n: N, path }, m, nu), B / inv ** 3 * -Math.expm1(-tau), 2e-6, 'uniform slab'); ok('radiative transfer through a uniform slab is B(1−e^−τ)/(1+z)³ (cut off at τ = 14)');
}
{ // Fourier side: a thin ring's first null is at 0.7655/d
    const N = 160, fov = 40, I = new Float64Array(N * N), d = 52 / F.RG_MUAS; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const r = Math.hypot((i + 0.5) / N - 0.5, (j + 0.5) / N - 0.5) * fov; I[j * N + i] = Math.exp(-(((r - d / 2) / 0.35) ** 2)); }
    const im = { N, fov, I }; let best = [9, 0]; for (let u = 2; u < 4; u += 0.02) { const v = Ob.visAmp(im, u, 0); if (v < best[0]) best = [v, u]; }
    near(best[1], 2.4048 / (Math.PI * 52 * F.MUAS_RAD) / 1e9, 0.04, 'ring null'); near(Ob.ring(im).d, 52, 1.2, 'ring finder'); ok(`a 52 μas ring dips first at ${best[1].toFixed(2)} Gλ and is measured as ${Ob.ring(im).d.toFixed(1)} μas`);
    // north up, east left: a point 20 μas EAST has phase +2π u l for u east
    const pt = new Float64Array(N * N); const px = fov * F.RG_MUAS / N; pt[(N / 2) * N + Math.round(N / 2 - 0.5 - 20 / px)] = 1; const [re, ii] = Ob.visibility({ N, fov, I: pt }, 2, 0); assert.ok(Math.sign(ii) === -Math.sign(Math.sin(2 * Math.PI * 2e9 * 20 * F.MUAS_RAD)) && Number.isFinite(re));
}
const lines = [];
{ // the shipped fits against the published values
    const R = makeRasters({ a: DEFAULT_SPIN, inc: INC, mix: FITS[2].mix }), q = predict(R, FITS[2].m);
    for (const k in q.v) if (k in FITS[2].v && FITS[2].v[k] > 1e-9) rel(+q.v[k].toPrecision(5), FITS[2].v[k], 1e-3, `fit-data.js is stale: ${k}`);
    for (const f of FITS) for (const k of Object.keys(K).filter((x) => K[x].role === 'fit')) assert.notEqual(verdict(K[k], f.v[k]), 'out', `spin ${f.a}: ${K[k].name} = ${f.v[k]}`);
    for (const f of FITS) for (const k of ['shadow', 'spotPeriod']) assert.equal(verdict(K[k], f.v[k]), 'in', `spin ${f.a}: ${k} ${f.v[k]}`);
    const c = FITS.map((f) => f.misfit); assert.ok(Math.max(...c) / Math.min(...c) < 2, 'one spin now wins: the page says none does');
    ok(`all three spins fit about equally (misfit ${c.map((x) => x.toFixed(1)).join(' / ')}); no row is out of range`);
    const miss = Object.keys(K).filter((x) => K[x].role === 'fit' && verdict(K[x], FITS[2].v[x]) === 'near'); lines.push(`just outside its published range at spin 0.94: ${miss.map((x) => K[x].name).join(', ') || 'none'}`);
    // resolution
    const hi = F.raster(F.traceRaster({ a: 0.94, inc: INC, mix: FITS[2].mix }, 84, 40), FITS[2].m, 230e9); rel(hi.flux, q.v.flux230, 0.02, 'flux against a finer grid');
    // control: the same gas with light going straight
    const flat = predict(makeRasters({ a: DEFAULT_SPIN, inc: INC, mix: FITS[2].mix, bend: false }), { ...FITS[2].m, n0: undefined }, { nir: false }), cf = misfit({ ...flat.v, nirCap: 0 });
    assert.ok(cf > 4 * FITS[2].misfit, `${cf}`); assert.equal(verdict(K.ringD, flat.v.ringD), 'out');
    ok(`without light bending the same gas shows a ${flat.v.ringD.toFixed(0)} μas ring and misses by ${(cf / FITS[2].misfit).toFixed(0)}× more (control)`);
}
{ near(SPIN_PA, 267.3, 1e-9, 'spin direction'); const g = geometry({ a: 0.5, inc: INC, mix: 0.7 }); near(g.spotPeriod, 60, 1.5, 'period at 8.9'); }
for (const l of lines) console.log('  ·', l);
console.log(`sgra-flow: ${n} checks passed`);
