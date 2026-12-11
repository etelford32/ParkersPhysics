// js/exoplanet/orbit.js — how the planet's orbit changes with time (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-orbit.mjs` checks it.
//
// The tides the star raises in a planet take energy out of its orbit and
// heat its interior. For a planet spinning in step with its orbit (tidally
// locked) and a small eccentricity, the classic constant-Q result is
//
//     de/dt = −e/τ_e,   1/τ_e = (21/2)(k₂/Q)(M*/M_p)(R_p/a)⁵ n
//     Ė_heat = (21/2)(k₂/Q) G M*² R_p⁵ n e² / a⁶
//
// (Goldreich & Soter 1966 and later; from memory, `SOURCES`). The planet's
// tides conserve the orbit's ANGULAR MOMENTUM, so a(1 − e²) stays fixed: as
// e falls, the orbit shrinks to a circle of the same angular momentum. The
// heating above is exactly the orbital energy that shrink releases — the
// gate checks that identity, not a remembered number.
//
// WHAT THE STARLIGHT DOES: the orbit-averaged flux is L/(a²√(1 − e²)), and
// at fixed a(1 − e²) that is ∝ (1 − e²)^(3/2). A planet whose e was larger
// in the past was FARTHER out on average and got LESS light. `fluxFactor`
// is that ratio against today's orbit; it is exactly 1 for a circular orbit
// (the gate's bit-for-bit identity with the old history).
//
// FREE OR FORCED: run backwards, damping is an exponential that grows into
// the past (e(t) = e_now·exp((t_now − t)/τ_e)). Where that would need a
// past eccentricity above `E_FREE_MAX`, today's e cannot be what is left of
// a primordial one — something keeps pumping it (a sibling planet, an unseen
// companion), as Jupiter's moons keep Io's. Such an orbit is `forced`: e is
// held at today's value through the whole history, and the planet keeps
// being heated (Io's case, TRAPPIST-1's). Which companion does it is not
// modelled. A `free` eccentricity decays into the future.
//
// NOT MODELLED, and said on the page: tides raised on the STAR (which move a
// for close-in giants), the spin before the planet locks (the formulas
// assume synchronous rotation throughout), resonances, and migration. k₂ and
// Q are model.js's ASSUMED values per bulk kind (`TIDAL`), the same ones the
// tidal-lock time uses.

import { G, AU_M, M_SUN_KG, M_EARTH_KG, R_EARTH_M, YEAR_DAYS, DAY_S, TIDAL, T_INTERNAL_K, SIGMA } from './model.js';

export const E_FREE_MAX = 0.5;     // a past e above this ⇒ today's e is forced, not primordial (an assumption)
export const SOURCES = {
    tides: { cite: 'constant-Q tidal damping of eccentricity and tidal heating of a synchronously rotating planet, de/dt = −(21/2)(k₂/Q)(M*/M_p)(R_p/a)⁵ n e (Goldreich & Soter 1966; Peale, Cassen & Reynolds 1979 for Io) — written from memory', verified: 'search',
        evidence: 'search results 2026-12-11: Goldreich & Soter’s rate (21/2) n (k₂/Q)(M*/Mp)(R/a)⁵ for a body tidally distorted by its star; arXiv 2110.05628 writes τ_e = (4/63)(Q′/n)(Mp/M*)(a/R)⁵ with Q′ = 3Q/2k₂, which is the same — first order in e only' },
};
const SEC_PER_MYR = 1e6 * YEAR_DAYS * DAY_S;

/** The tidal time scales of a planet on its orbit today. */
export function tidalTimescales({ aAU, starMassSun, mE, rE, solidSurface = true }) {
    if (!(aAU > 0 && starMassSun > 0 && mE > 0 && rE > 0)) return null;
    const k = solidSurface ? TIDAL.solid : TIDAL.giant;
    const a = aAU * AU_M, Ms = starMassSun * M_SUN_KG, Mp = mE * M_EARTH_KG, R = rE * R_EARTH_M;
    const n = Math.sqrt(G * (Ms + Mp) / a ** 3);
    const rate = 10.5 * (k.k2 / k.Q) * (Ms / Mp) * (R / a) ** 5 * n;          // 1/τ_e, s⁻¹
    // heating per e²: (21/2)(k₂/Q) G M*² R⁵ n / a⁶  (W)
    const heatPerE2 = 10.5 * (k.k2 / k.Q) * G * Ms * Ms * R ** 5 * n / a ** 6;
    return { tauEMyr: 1 / rate / SEC_PER_MYR, n, heatPerE2, areaM2: 4 * Math.PI * R * R, a, Ms, Mp };
}

/**
 * The orbit through time (t in Myr since the star formed).
 *   aAU, e        today's orbit; starMassSun, mE, rE, solidSurface; tNowMyr
 * Returns { mode: 'circular'|'free'|'forced', tauEMyr, e0, eAt, aAt, fluxFactor, heatWm2, internalKAt }.
 */
export function orbitHistory({ aAU, e = 0, starMassSun, mE, rE, solidSurface = true, tNowMyr }) {
    const eNow = Math.min(Math.max(e || 0, 0), 0.95);
    const ts = tidalTimescales({ aAU, starMassSun, mE, rE, solidSurface });
    if (!(eNow > 0) || !ts) {
        // a circular orbit (or one the tides cannot act on): nothing changes, exactly
        return {
            mode: 'circular', tauEMyr: ts?.tauEMyr ?? null, e0: eNow,
            eAt: () => eNow, aAt: () => aAU, fluxFactor: () => 1, heatWm2: () => 0, internalKAt: () => T_INTERNAL_K,
        };
    }
    const tau = ts.tauEMyr;
    const e0Free = eNow * Math.exp(Math.min(tNowMyr / tau, 700));
    const mode = e0Free > E_FREE_MAX ? 'forced' : 'free';
    const eAt = mode === 'forced' ? () => eNow
        : tMyr => Math.min(0.95, eNow * Math.exp((tNowMyr - tMyr) / tau));
    const p = aAU * (1 - eNow * eNow);                                         // the semi-latus rectum: fixed
    const aAt = tMyr => { const ee = eAt(tMyr); return p / (1 - ee * ee); };
    const one = 1 - eNow * eNow;
    const fluxFactor = tMyr => { const ee = eAt(tMyr); return ((1 - ee * ee) / one) ** 1.5; };
    // the heat at that time's orbit: heatPerE2 scales as n/a⁶ ∝ a^(−7.5)
    const heatW = tMyr => { const ee = eAt(tMyr), r = aAt(tMyr) / aAU; return ts.heatPerE2 * r ** -7.5 * ee * ee; };
    const heatWm2 = tMyr => heatW(tMyr) / ts.areaM2;
    const internalKAt = tMyr => (T_INTERNAL_K ** 4 + heatWm2(tMyr) / SIGMA) ** 0.25;
    return { mode, tauEMyr: tau, e0: mode === 'forced' ? eNow : e0Free, eAt, aAt, fluxFactor, heatWm2, internalKAt };
}
