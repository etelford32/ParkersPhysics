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
// but stops and CO₂ piles up at the outgassing rate (`accumulate`: MOLES
// added, turned into partial pressure exactly — see `CO2_INVENTORY`) until the
// ice melts. That asymmetry is what makes a snowball an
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
// THE PRESSURE A MOLE OF CO₂ ADDS (2026-12-10, ledger row 9). The model's pCO₂
// is a PARTIAL pressure (the τ law is anchored at 280 ppm in Earth's air and at
// 92 bar of pure CO₂ on Venus), and n mol of CO₂ over b mol of background gas
// has p = n/(n+b)·(n·μ_CO₂ + b·μ_bg)·g/A. Per mole that is μ_bg·g/A while CO₂
// is a trace gas (1.80e20 mol/bar on Earth) and μ_CO₂·g/A once it dominates
// (1.18e20) — the earlier constant (0.033 bar/Myr, "2e20 mol per bar") was the
// trace value everywhere, so the dry hothouse filled ~1.5× too slowly. The
// geometry is Earth's (area, g); another planet's volcanoes are scaled by V,
// the disclosed g/g⊕ heat-flow assumption.
export const CO2_INVENTORY = {
    molPerYr: 6e12,          // Marty & Tolstikhin 1998: global magmatic CO₂, 6 (4–10)×10¹² mol/yr
    areaM2: 5.1007e14, g: 9.80665, muCO2: 0.044010, muBg: 0.028965,
};
const PA_PER_BAR = 1e5;
const bgMoles = bgBar => Math.max(bgBar, 0) * PA_PER_BAR * CO2_INVENTORY.areaM2 / (CO2_INVENTORY.g * CO2_INVENTORY.muBg);
/** CO₂ partial pressure (bar) of n mol of CO₂ over a background of bgBar. */
export function pressureFromMoles(n, bgBar = 1) {
    const c = CO2_INVENTORY, b = bgMoles(bgBar);
    if (!(n > 0)) return 0;
    return n / (n + b) * (n * c.muCO2 + b * c.muBg) * c.g / (c.areaM2 * PA_PER_BAR);
}
/** The inverse: moles of CO₂ that give partial pressure p (bar). Monotonic, so bisection in log n. */
export function molesFromPressure(p, bgBar = 1) {
    if (!(p > 0)) return 0;
    let lo = Math.log(1e-30 + p * 1e18), hi = Math.log(p * 1e21 + 1);
    for (let i = 0; i < 200 && hi - lo > 1e-13; i++) {
        const m = 0.5 * (lo + hi);
        if (pressureFromMoles(Math.exp(m), bgBar) < p) lo = m; else hi = m;
    }
    return Math.exp(0.5 * (lo + hi));
}
/** Partial pressure after adding `relRate` × today's Earth outgassing for dtMyr. */
export function accumulate(p, relRate, dtMyr, bgBar = 1) {
    const dn = CO2_INVENTORY.molPerYr * 1e6 * Math.max(relRate, 0) * Math.max(dtMyr, 0);
    if (!(dn > 0)) return p;
    return pressureFromMoles(molesFromPressure(p, bgBar) + dn, bgBar);
}
export const DRY = { capBar: 92 };          // the greenhouse law's Venus anchor
export const SOURCES = {
    forcing: { cite: 'Myhre et al. 1998: ΔF = 5.35 ln(C/C₀) W m⁻²', verified: 'search',
        evidence: 'IPCC TAR WG1 Table 6.2 (archive.ipcc.ch) lists ΔF = 5.35 ln(C/C₀) citing Myhre et al. 1998b, GRL 25, 2715 — quoted in search results 2026-12-09' },
    weathering: { cite: 'Walker, Hays & Kasting 1981 (β ≈ 0.3, T_e ≈ 13.7 K); sea-floor weathering after Sleep & Zahnle 2001 — exponents written from memory', verified: 'search',
        evidence: 'β = 0.3 (feldspar kinetics) and T_e = 13.7 K quoted in search results from later papers citing WHAK 1981; 13.7 K FOLDS the runoff term q ∝ e^((T−T₀)/60 K) into the temperature term (17.7 K without it). The original paper was not read; the sea-floor term (Sleep & Zahnle) is UNCHECKED' },
    outgassing: { cite: 'an exponential decline of mantle outgassing with a ~2.5 Gyr time scale — a common parameterisation, written from memory', verified: false },
    accumulation: { cite: 'Marty & Tolstikhin 1998, Chem. Geol. 145, 233: global magmatic CO₂ 6 (4–10)×10¹² mol/yr; the moles-per-bar is DERIVED (Earth area, g, molar masses)', verified: 'search',
        evidence: 'search results quote Marty & Tolstikhin 1998: ridges (2.2 ± 0.9)×10¹² mol/a, plumes ≤ 3×10¹², global magmatic 6 (4–10)×10¹² mol/a. The value written from memory was 7×10¹² (inside the range; replaced by the published central value). Its "1 bar ≈ 2×10²⁰ mol" was neither convention: 1.80×10²⁰ for trace CO₂ in air, 1.18×10²⁰ for pure CO₂ — now exact (`pressureFromMoles`). Subaerial-only flux, measured: 1.2×10¹² mol/yr (Fischer et al. 2019)' },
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
export function dryStep({ prev, V, dtMyr, bgBar = 1 }) {
    const p0 = prev?.p > 0 ? prev.p : P0_BAR;
    const p = Math.min(DRY.capBar, accumulate(p0, V, dtMyr, bgBar));
    return { p, capped: p >= DRY.capBar, snowball: false, dry: true, V };
}

/**
 * One time step of the cycle.
 *   climate(p, start) → { meanK, iceFraction, snowball } — the planet's own EBM at that CO₂
 *   prev: { p, snowball } | null; V outgassing; land fraction; dtMyr
 * Returns { p, snowball, event?: 'freeze'|'thaw', W, V, sol }.
 */
export function cycleStep({ climate, prev, V, landFraction, dtMyr, pMin = 1e-7, pMax = 10, bgBar = 1 }) {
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
        let p = accumulate(prev.p, V - weathering({ p: prev.p, meanK: 230, iceFraction: 1, landFraction }), dtMyr, bgBar);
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
