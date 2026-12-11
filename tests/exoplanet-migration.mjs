// tests/exoplanet-migration.mjs — gates for js/exoplanet/migration.js (F3: disk migration).
//   node tests/exoplanet-migration.mjs
// The type I law's scalings against its closed form, the backward drift
// re-integrated FORWARD lands on today's orbit (the catalogue is never moved),
// no gas / no mass ⇒ no drift, Crida's gap criterion against the thermal-only
// control, and resonances read off real period ratios.

import assert from 'node:assert/strict';
import * as G from '../js/exoplanet/migration.js';
import { DISK } from '../js/exoplanet/formation.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg}: ${a} vs ${b} (rel ${rel})`);

ok('type I: τ ∝ 1/m, ∝ 1/gas, ∝ a^1.5 on the β = 3/2 disk (closed-form scalings)', () => {
    const t = G.migrationTimescaleYr(1, 1);
    near(G.migrationTimescaleYr(2, 1), t / 2, 1e-12, 'mass');
    near(G.migrationTimescaleYr(1, 1, 1, 1, 0.5), 2 * t, 1e-12, 'gas');
    near(G.migrationTimescaleYr(1, 4), 8 * t, 1e-12, 'a⁽¹·⁵⁾');
    assert.equal(G.migrationTimescaleYr(1, 1, 1, 1, 0), Infinity, 'no gas, no drift');
    assert.ok(t > 1e5 && t < 1e7, `Earth at 1 AU: ${t} yr with the efficiency`);
});

ok('gaps: Jupiter opens one, an Earth does not, and TRAPPIST-1 e does not (the thermal-only rule said it did)', () => {
    assert.ok(G.opensGap(318, 5.2));
    assert.ok(!G.opensGap(1, 1));
    const q = 0.69 * 5.9722e24 / (0.0898 * 1.98892e30), h = G.diskAt(0.029, 0.0898, 5.5e-4).hOverA;
    assert.ok(q > 3 * h ** 3, 'thermal criterion alone: a gap (the control)');
    assert.ok(!G.opensGap(0.69, 0.029, 0.0898, 5.5e-4), 'Crida: viscosity fills it');
});

ok('the drift ends EXACTLY on today\'s orbit: backward, then forward again, lands there', () => {
    for (const [aNow, mE, Ms, L] of [[1, 1, 1, 1], [0.029, 0.69, 0.0898, 5.5e-4], [5.2, 318, 1, 1]]) {
        const massAt = t => mE * Math.min(1, t / 2);
        const m = G.migrationHistory({ aNowAU: aNow, massEarthAt: massAt, starMassSun: Ms, luminositySun: L });
        assert.equal(m.aAt(DISK.gasMyr), aNow);
        assert.ok(m.aFormAU >= aNow);
        // forward RK4 in log t from the start with the same law
        let la = Math.log(m.aFormAU), u = Math.log(0.1);
        const u1 = Math.log(DISK.gasMyr), steps = 4000, du = (u1 - u) / steps;
        const f = (uu, l) => { const t = Math.exp(uu), g = G.gasFraction(t); return g > 0 ? -t / (G.migrationTimescaleYr(massAt(t), Math.exp(l), Ms, L, g) / 1e6) : 0; };
        for (let i = 0; i < steps; i++) { const k1 = f(u, la), k2 = f(u + du / 2, la + du / 2 * k1), k3 = f(u + du / 2, la + du / 2 * k2), k4 = f(u + du, la + du * k3); la += du / 6 * (k1 + 2 * k2 + 2 * k3 + k4); u += du; }
        if (!m.capped) near(Math.exp(la), aNow, 2e-3, `forward from ${m.aFormAU}`);
    }
    // no mass ⇒ no drift
    const still = G.migrationHistory({ aNowAU: 1, massEarthAt: () => 0 });
    near(still.aFormAU, 1, 1e-12, 'a massless body stays');
});

ok('resonances: TRAPPIST-1\'s chain read off its periods; an off-resonance pair is the control', () => {
    const P = [['b', 1.51087], ['c', 2.42182], ['d', 4.04961], ['e', 6.09962], ['f', 9.20669], ['g', 12.35294], ['h', 18.767]].map(([name, p]) => ({ name, p }));
    const r = G.resonances(P), lab = k => r.find(x => x.inner === k)?.label;
    assert.equal(lab('d'), '3:2'); assert.equal(lab('e'), '3:2'); assert.equal(lab('f'), '4:3'); assert.equal(lab('c'), '5:3');
    assert.equal(G.resonances([{ name: 'x', p: 10 }, { name: 'y', p: 14.3 }]).length, 0);
});

console.log(`exoplanet-migration: ${n} checks passed`);
