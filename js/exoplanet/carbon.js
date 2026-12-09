// js/exoplanet/carbon.js — the carbonate–silicate thermostat (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-history.mjs` checks it.
//
// Volcanoes put CO₂ into the air; rain dissolves it and weathers silicate
// rock, and the carbon ends up as limestone on the sea floor. Weathering runs
// faster when it is warm, so the loop is a thermostat (Walker, Hays & Kasting
// 1981): a fainter star → colder → slower weathering → CO₂ builds up → warmer.
// That is how this page's planets get through their star's faint youth.
//
// THREE PIECES, each with its basis:
//
//   THE GREENHOUSE OF CO₂ — τ(p) = τ_E + c·(p^γ − p₀^γ) with c and γ SOLVED
//     (`GREENHOUSE`) from three anchors the page already holds: τ(p₀) is the
//     calibrated Earth greenhouse (model.js), τ(92 bar) is the calibrated
//     Venus greenhouse, and a doubling of CO₂ adds 5.35·ln 2 W m⁻² (Myhre
//     et al. 1998) converted to grey τ at 288 K. The textbook logarithmic law
//     alone needs ~900 bar to warm the faint young Sun (it under-reads at high
//     CO₂, as it is known to); the power law needs ~0.02 bar. Venus's τ
//     includes its clouds, so this is a fit between anchors, not a radiative
//     transfer model, and the total pressure is held at the preset's.
//
//   WEATHERING — W = [ a·(A_land/A_land,⊕)·(p/p₀)^β·e^((T−288)/T_e)·(1 − ice)
//                    + (1 − a)·(p/p₀)^β_sf ], normalised to 1 for Earth today.
//     Continental weathering (share a = 0.8) needs exposed, unfrozen land;
//     sea-floor weathering keeps going under ice (weaker, and almost
//     temperature-blind). Exponents FROM MEMORY (`SOURCES`, verified: false).
//
//   OUTGASSING — V(t) = (g/g⊕)·e^((4.57 − t)/2.5 Gyr): Earth's declining
//     volcanic output at the same age, scaled by heat flow per area ∝ M/R² ∝ g
//     (an ASSUMPTION; disclosed).
//
// The CO₂ cycle turns over in ~10⁵ yr, so between this page's time steps it
// sits at STEADY STATE (W = V) — EXCEPT in a snowball, where weathering all
// but stops and CO₂ piles up at the outgassing rate (`ACCUMULATION`, bar per
// Myr) until the ice melts. That asymmetry is what makes a snowball an
// EPISODE with an end, and the solver keeps it as a state, not a steady
// state: the warm branch is the one solved from a warm start, a snowball is
// left only when a FROZEN start at the accumulated CO₂ melts.
//
// THE DRY HOTHOUSE (2026-12-08) is the same asymmetry with no end: once the
// last surface water is gone there is no rain, so no weathering at all, and
// the volcanoes' CO₂ piles up at the SAME accumulation rate the snowball uses
// (`dryStep`) — the road Venus took. It is held at `DRY.capBar`, the Venus
// anchor the greenhouse law is fitted through (beyond it τ would be an
// extrapolation). NOT modelled, each making the real path FASTER: carbonate
// rock breaking down as the crust heats, and a thick atmosphere's own heat
// transport (the total pressure stays the preset's — see above).

import { SIGMA } from './model.js';

export const P0_BAR = 280e-6;                // pre-industrial CO₂ (bar)
export const WEATHERING = { landShare: 0.8, beta: 0.3, betaSeafloor: 0.25, Te: 13.7, landRef: 0.29 };
export const OUTGASSING = { tauGyr: 2.5, earthAgeGyr: 4.57 };
export const ACCUMULATION = 0.033;           // bar/Myr at today's Earth outgassing, no sink
export const DRY = { capBar: 92 };          // the greenhouse law's Venus anchor
export const SOURCES = {
    forcing: { cite: 'Myhre et al. 1998: ΔF = 5.35 ln(C/C₀) W m⁻²', verified: 'search',
        evidence: 'IPCC TAR WG1 Table 6.2 (archive.ipcc.ch) lists ΔF = 5.35 ln(C/C₀) citing Myhre et al. 1998b, GRL 25, 2715 — quoted in search results 2026-12-09' },
    weathering: { cite: 'Walker, Hays & Kasting 1981 (β ≈ 0.3, T_e ≈ 13.7 K); sea-floor weathering after Sleep & Zahnle 2001 — exponents written from memory', verified: 'search',
        evidence: 'β = 0.3 (feldspar kinetics) and T_e = 13.7 K quoted in search results from later papers citing WHAK 1981; 13.7 K FOLDS the runoff term q ∝ e^((T−T₀)/60 K) into the temperature term (17.7 K without it). The original paper was not read; the sea-floor term (Sleep & Zahnle) is UNCHECKED' },
    outgassing: { cite: 'an exponential decline of mantle outgassing with a ~2.5 Gyr time scale — a common parameterisation, written from memory', verified: false },
    accumulation: { cite: '≈ 7×10¹² mol C/yr outgassing into an atmosphere where 1 bar of CO₂ ≈ 2×10²⁰ mol — written from memory', verified: false },
};

/**
 * Solve the CO₂ greenhouse law between the page's anchors.
 * tauEarth, tauVenus: the calibrated greys; returns { c, gamma, at(p) }.
 */
export function greenhouseLaw(tauEarth, tauVenus, pVenusBar = 92) {
    const dTau2x = 5.35 * Math.LN2 * (1 + 0.75 * tauEarth) ** 2 / (0.75 * SIGMA * 288 ** 4);
    const want = (tauVenus - tauEarth) / dTau2x;
    const ratio = g => ((pVenusBar / P0_BAR) ** g - 1) / (2 ** g - 1);
    let lo = 0.05, hi = 2;
    for (let i = 0; i < 100; i++) { const m = 0.5 * (lo + hi); if (ratio(m) < want) lo = m; else hi = m; }
    const gamma = 0.5 * (lo + hi);
    const c = dTau2x / (P0_BAR ** gamma * (2 ** gamma - 1));
    return { c, gamma, dTau2x, at: p => Math.max(0, tauEarth + c * (Math.max(p, 0) ** gamma - P0_BAR ** gamma)) };
}

/** Volcanic CO₂ supply relative to Earth today. */
export function outgassing(ageGyr, gravity = 9.80665) {
    return (gravity / 9.80665) * Math.exp((OUTGASSING.earthAgeGyr - ageGyr) / OUTGASSING.tauGyr);
}

/** Silicate weathering relative to Earth today. */
export function weathering({ p, meanK, iceFraction = 0, landFraction = WEATHERING.landRef }) {
    const w = WEATHERING, x = Math.max(p, 1e-12) / P0_BAR;
    const land = w.landShare * (landFraction / w.landRef) * x ** w.beta * Math.exp((meanK - 288) / w.Te) * (1 - iceFraction);
    return land + (1 - w.landShare) * x ** w.betaSeafloor;
}

/**
 * One time step on a planet with no surface water: no rain, no weathering,
 * CO₂ accumulates at the outgassing rate (the snowball's own law) up to the
 * Venus anchor. prev: { p } | null (null starts from today's Earth level).
 */
export function dryStep({ prev, V, dtMyr }) {
    const p0 = prev?.p > 0 ? prev.p : P0_BAR;
    const p = Math.min(DRY.capBar, p0 + ACCUMULATION * Math.max(V, 0) * Math.max(dtMyr, 0));
    return { p, capped: p >= DRY.capBar, snowball: false, dry: true, V };
}

/**
 * One time step of the cycle.
 *   climate(p, start) → { meanK, iceFraction, snowball } — the planet's own EBM at that CO₂
 *   prev: { p, snowball } | null; V outgassing; land fraction; dtMyr
 * Returns { p, snowball, event?: 'freeze'|'thaw', W, V, sol }.
 */
export function cycleStep({ climate, prev, V, landFraction, dtMyr, pMin = 1e-7, pMax = 10 }) {
    const f = (lp, start) => {
        const p = Math.exp(lp), sol = climate(p, start);
        return { d: weathering({ p, meanK: sol.meanK, iceFraction: sol.iceFraction, landFraction }) - V, sol, p };
    };
    const warmSteady = () => {
        let lo = Math.log(pMin), hi = Math.log(pMax);
        let a, b;
        // between time steps the answer moves little: bracket near the last one first
        if (prev?.p > 0 && !prev.snowball) {
            const l = Math.max(lo, Math.log(prev.p) - 1.5), h = Math.min(hi, Math.log(prev.p) + 1.5);
            const A = f(l, 'warm'), B = f(h, 'warm');
            if (A.d < 0 && B.d > 0) { lo = l; hi = h; a = A; b = B; }
        }
        if (!a) {
            a = f(lo, 'warm'); b = f(hi, 'warm');
            if (a.d >= 0) return a;               // even almost no CO₂ weathers faster than it comes in
            if (b.d <= 0) return b;               // outgassing wins at any pressure the model allows
        }
        while (hi - lo > 0.004) {
            const m = 0.5 * (lo + hi), c = f(m, 'warm');
            if (c.d < 0) { lo = m; a = c; } else { hi = m; b = c; }
        }
        return Math.abs(a.d) < Math.abs(b.d) ? a : b;
    };
    if (prev?.snowball) {
        // CO₂ piles up (sea-floor weathering is the only sink) until a frozen start melts.
        let p = prev.p + ACCUMULATION * Math.max(V - weathering({ p: prev.p, meanK: 230, iceFraction: 1, landFraction }), 0) * dtMyr;
        p = Math.min(p, pMax);
        const sol = climate(p, 'cold');
        if (!sol.snowball) {
            const s = warmSteady();
            return { p: s.p, snowball: false, event: 'thaw', V, sol: s.sol };
        }
        return { p, snowball: true, V, sol };
    }
    const s = warmSteady();
    if (s.sol.snowball) return { p: s.p, snowball: true, event: prev ? 'freeze' : undefined, V, sol: s.sol };
    return { p: s.p, snowball: false, V, sol: s.sol };
}
