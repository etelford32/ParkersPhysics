// tests/exoplanet-orbit.mjs — gates for js/exoplanet/orbit.js (F2: tidal orbital evolution).
//   node tests/exoplanet-orbit.mjs
// Identities, not remembered numbers: the tidal heat IS the orbital energy the
// damping removes (leading order in e²), a(1−e²) is conserved, a circular orbit
// changes nothing EXACTLY, and τ_e scales as the closed form says. Each check
// carries a negative control.

import assert from 'node:assert/strict';
import * as O from '../js/exoplanet/orbit.js';
import { G, T_INTERNAL_K, SIGMA } from '../js/exoplanet/model.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg}: ${a} vs ${b} (rel ${rel})`);
const SEC_PER_MYR = 1e6 * 365.25 * 86400;

// a close-in, eccentric, free planet (Proxima-b-like at e 0.02 so the leading order is tight)
const close = { aAU: 0.0485, e: 0.02, starMassSun: 0.122, mE: 1.07, rE: 1.03, solidSurface: true, tNowMyr: 4800 };

ok('a circular orbit changes NOTHING, exactly (flux ×1, internal heat = the geothermal floor)', () => {
    const o = O.orbitHistory({ ...close, e: 0 });
    assert.equal(o.mode, 'circular');
    for (const t of [0, 10, 1000, 4800, 9000]) {
        assert.ok(Object.is(o.fluxFactor(t), 1));
        assert.ok(Object.is(o.internalKAt(t), T_INTERNAL_K));
        assert.equal(o.heatWm2(t), 0);
    }
    // missing inputs (no semi-major axis) also fall back to circular, never NaN
    assert.equal(O.orbitHistory({ ...close, aAU: undefined }).mode, 'circular');
});

ok('the semi-latus rectum a(1−e²) is conserved along the damping', () => {
    const o = O.orbitHistory(close);
    assert.equal(o.mode, 'free');
    const p0 = close.aAU * (1 - close.e ** 2);
    for (const t of [0, 500, 2000, 4800]) {
        const a = o.aAt(t), e = o.eAt(t);
        near(a * (1 - e * e), p0, 1e-14, `p at ${t} Myr`);
    }
    // negative control: holding a fixed while e damps does NOT conserve it
    const e0 = o.eAt(0);
    assert.ok(Math.abs(close.aAU * (1 - e0 * e0) - p0) > 1e-6 * p0);
});

ok('tidal heat ≡ the orbital energy the damping removes (finite difference, leading order in e²)', () => {
    const o = O.orbitHistory(close);
    const ts = O.tidalTimescales(close);
    const E = t => -G * ts.Ms * ts.Mp / (2 * o.aAt(t) * 1.495978707e11);
    for (const t of [1000, 4800]) {
        const h = o.tauEMyr * 1e-4;
        const dEdt = (E(t + h) - E(t - h)) / (2 * h * SEC_PER_MYR);   // W, negative
        const heatW = o.heatWm2(t) * ts.areaM2;
        // exact relation: heat = −dE/dt · (1 − e²)
        const e = o.eAt(t);
        // today exact; in the past the kernel holds τ at today's orbit while a moves by O(e²),
        // so the identity there holds to O(e²) (τ ∝ a^6.5, Δa/a ≈ Δe²) — the documented approximation, bounded at 8e²
        near(heatW, -dEdt * (1 - e * e), t === close.tNowMyr ? 1e-4 : 8 * e * e, `t=${t}`);
    }
    // negative control: heat with the e² factor dropped (a "constant tidal heating") is not the energy lost
    const t = close.tNowMyr, h = o.tauEMyr * 1e-4;
    const dEdt = (E(t + h) - E(t - h)) / (2 * h * SEC_PER_MYR);
    assert.ok(Math.abs(ts.heatPerE2 - -dEdt) > 100 * Math.abs(dEdt), 'e-independent heat must fail the identity');
});

ok('τ_e scales as (a/R)⁵·n⁻¹ ∝ a^6.5 and as Mp/M*', () => {
    const base = O.tidalTimescales(close).tauEMyr;
    near(O.tidalTimescales({ ...close, aAU: close.aAU * 2 }).tauEMyr / base, 2 ** 6.5, 1e-12, 'a×2');
    // mass: τ ∝ Mp/M* × n⁻¹, n ∝ √M* (planet mass negligible) ⇒ τ ∝ M*^−1.5
    const r = O.tidalTimescales({ ...close, starMassSun: close.starMassSun * 4 }).tauEMyr / base;
    near(r, 4 ** -1.5, 1e-4, 'M*×4');
    near(O.tidalTimescales({ ...close, mE: close.mE * 3 }).tauEMyr / base, 3, 1e-4, 'Mp×3');
    // negative control: a law going as a⁵ (forgetting n) is off by 2^1.5
    assert.ok(Math.abs(2 ** 5 - O.tidalTimescales({ ...close, aAU: close.aAU * 2 }).tauEMyr / base) > 10);
});

ok('flux factor = [(1−e²)/(1−e_now²)]^{3/2}, and is exactly 1 today', () => {
    const o = O.orbitHistory(close);
    assert.ok(Math.abs(o.fluxFactor(close.tNowMyr) - 1) < 1e-14);
    const e = o.eAt(0);
    near(o.fluxFactor(0), ((1 - e * e) / (1 - close.e ** 2)) ** 1.5, 1e-14, 'flux at t=0');
    assert.ok(o.fluxFactor(0) < 1, 'a more eccentric past orbit at fixed p is FARTHER on average');
});

ok('free vs forced: a past e past E_FREE_MAX means today\'s e is held, not primordial', () => {
    const trappistB = { aAU: 0.01154, e: 0.006, starMassSun: 0.0898, mE: 1.374, rE: 1.116, solidSurface: true, tNowMyr: 7600 };
    const o = O.orbitHistory(trappistB);
    assert.equal(o.mode, 'forced');
    assert.equal(o.eAt(0), 0.006);
    assert.ok(o.heatWm2(100) > 1, `TRAPPIST-1b-like heat ${o.heatWm2(100)} W/m²`);
    near(o.internalKAt(100), (T_INTERNAL_K ** 4 + o.heatWm2(100) / SIGMA) ** 0.25, 1e-14, 'T_int');
    // Earth is free, with a damping time far longer than the universe — nothing moves
    const earth = O.orbitHistory({ aAU: 1, e: 0.0167, starMassSun: 1, mE: 1, rE: 1, solidSurface: true, tNowMyr: 4570 });
    assert.equal(earth.mode, 'free');
    assert.ok(Math.abs(earth.fluxFactor(0) - 1) < 1e-6);
    assert.ok(earth.heatWm2(0) < 1e-6);
});

console.log(`exoplanet-orbit: ${n} checks passed`);
