// js/exoplanet/model.js — the Exoplanet Simulator's physics kernel (PURE).
//
// No DOM, no fetch, no three.js, no ambient time. Every number the page draws
// comes from here, and `node tests/exoplanet-model.mjs` checks it.
//
// WHAT THIS IS: a chain of first-order planetary physics that turns a
// catalogue row (a host star's temperature and size, an orbit, a mass and/or
// a radius) into a best guess at what the planet is like — how much light it
// gets, how warm it would be under a stated atmosphere, whether it is likely
// tidally locked, whether it can plausibly keep an atmosphere, where on it
// water could be liquid. WHAT IT IS NOT: a climate model, an interior model,
// or an observation. Nobody has imaged the surface of any exoplanet. Three
// kinds of number, kept apart everywhere (the page badges each one):
//
//   MEASURED   copied from the catalogue (the star, the orbit, the mass or
//              radius). A 'msini' mass is a MINIMUM and is flagged as one.
//   DERIVED    exact consequences of measured numbers (luminosity from
//              R² T⁴, instellation, period ↔ semi-major axis via Kepler III,
//              equilibrium temperature for a STATED albedo, transit depth).
//   MODELLED   an empirical fit or an assumption (the mass–radius relation,
//              the habitable-zone fit, the grey greenhouse, the tidal-lock
//              timescale, the cosmic shoreline, the surface temperature
//              pattern). Every fit carries a SOURCES entry with
//              `verified: false` when its coefficients were written from
//              memory — the paper hosts were not reachable at build time.
//              Checking one against its paper and flipping the flag is real
//              work, not a formality.
//
// ONE greenhouse, CALIBRATED, not invented: the surface is a grey radiative
// equilibrium T_s⁴ = T_eq⁴ (1 + ¾τ). τ for the "Earth-like", "Venus-like" and
// "Mars-like" atmospheres is SOLVED from those planets' own instellation,
// Bond albedo and mean surface temperature (CALIBRATION), so each preset
// reproduces its own planet exactly and the gate checks it. Applying an
// Earth's τ to TRAPPIST-1e is a what-if, and the page says "assumed".
//
// THE SURFACE TEMPERATURE PATTERN is AREA-MEAN PRESERVING by construction:
// T⁴(x) = T_s⁴ · (ε + (1 − ε) · w(x)), where w is the planet's own insolation
// pattern normalised to a global mean of 1 (4·max(cos z, 0) on a tidally
// locked planet, 4·cos φ / π zonally on a fast rotator at zero obliquity) and
// ε ∈ [0, 1] is the heat-redistribution efficiency (Cowan & Agol 2011's ε in
// spirit). ε = 0 on an airless locked planet gives the √2·T_eq substellar
// point exactly; ε = 1 gives a uniform planet. ε is an ASSUMPTION per
// atmosphere preset (a GCM would compute it) and is a slider on the page.

import { solveBothStarts, temperatureAt as ebmTemperatureAt, transportFor, EBM_CALIBRATION } from './ebm.js';

// ── Units and constants ────────────────────────────────────────────────────
export const SIGMA = 5.670374419e-8;          // W m⁻² K⁻⁴ (CODATA 2018, exact-derived)
export const G = 6.67430e-11;                 // m³ kg⁻¹ s⁻²
export const K_B = 1.380649e-23;              // J K⁻¹ (exact)
export const M_H = 1.6735575e-27;             // kg (hydrogen atom)
export const AU_M = 1.495978707e11;           // m (IAU 2012, exact)
export const R_SUN_M = 6.957e8;               // m (IAU 2015 nominal)
export const M_SUN_KG = 1.98847e30;           // kg (GM☉ / G)
export const T_SUN_K = 5772;                  // K (IAU 2015 nominal)
export const S_EARTH = 1361;                  // W m⁻² (IAU 2015 nominal solar constant)
export const R_EARTH_M = 6.371e6;             // m (mean radius)
export const M_EARTH_KG = 5.9722e24;          // kg
export const YEAR_DAYS = 365.25636;           // sidereal year
export const DAY_S = 86400;

// The catalogue's units (Jupiter masses / radii) are converted with ratios
// taken from the CATALOGUE'S OWN EARTH ROW, so Earth round-trips exactly:
// OEC lists Earth as 0.0031457007 M_J and 0.091130294 R_J.
export const ME_PER_MJ = 1 / 0.0031457007;    // 317.89
export const RE_PER_RJ = 1 / 0.091130294;     // 10.973

// ── Sources (each fit, its paper, and whether it was checked) ──────────────
export const SOURCES = {
    blackbody: { ref: 'Wyman, Sloan & Shirley 2013, JCGT 2(2) — analytic CIE 1931 fits', verified: false },
    habitableZone: { ref: 'Kopparapu et al. 2013, ApJ 765, 131 (with erratum) — Seff(Teff) quartics, valid 2600–7200 K', verified: 'search',
        evidence: 'Sun-star terms READ in Kasting, Kopparapu, Ramirez & Harman 2014, PNAS 111, 12641 (PMC4156685): recent Venus 1.78, runaway 1.04, moist 1.01, maximum greenhouse 0.35, early Mars 0.32 — all five match. The a-terms of runaway (1.2456e-4) and recent Venus (1.4335e-4) were quoted in a search result reproducing Table 3; the b, c, d terms and the other a-terms are still UNCHECKED' },
    massRadius: { ref: 'Chen & Kipping 2017, ApJ 834, 17 — Forecaster mean relation (Terran / Neptunian / Jovian)', verified: false },
    rockyRadius: { ref: 'Zeng, Sasselov & Jacobsen 2016, ApJ 819, 127 — Earth-like R ≈ M^(1/3.7)', verified: 'search',
        evidence: 'search results 2026-12-11 quote R/R⊕ = (1.07 − 0.21·CMF)(M/M⊕)^(1/3.7), valid 1–8 M⊕; at Earth’s core fraction (0.33) the prefactor is 1.00; Valencia et al. 2006 independently give R ∝ M^0.267–0.272' },
    redistribution: { ref: 'Cowan & Agol 2011, ApJ 729, 54 — the MEANING of ε (0 none, 1 full); the pattern here, T⁴ = T_s⁴(ε + (1 − ε)w), is this page’s own area-mean-preserving law, NOT their formula', verified: false },
    tidalLock: { ref: 'Gladman et al. 1996, Icarus 122, 166 — despinning timescale', verified: 'search',
        evidence: 'search results 2026-12-11 quote τ_lock = ω a⁶ I Q / (3 G M² k₂ R⁵) attributed to Gladman et al. 1996 (arXiv 1407.1214) — the form tidalLockTimeYears uses; the k₂, Q, initial spin and α in TIDAL are separate and unchecked' },
    shoreline: { ref: 'Zahnle & Catling 2017, ApJ 843, 122 — the cosmic shoreline (I ∝ v_esc⁴), here on BOLOMETRIC instellation, calibrated on Solar System bodies', verified: 'search',
        evidence: 'search results 2026-12-11 quote the I ∝ v_esc⁴ power law, which the paper says is drawn by eye on Solar System bodies (an energy-limited line would go as v_esc³√ρ); a 2025 test finds a steeper index, p ≈ 5.9' },
    calibration: { ref: 'NASA planetary fact sheets — Bond albedo and mean surface temperature of Venus, Earth, Mars', verified: 'search',
        evidence: 'search results 2026-12-11: NASA fact sheets give Venus 737 K (464 °C) and Earth 15 °C mean; Mars −65 °C = 208 K (was 210 here — corrected); Bond albedo Earth 0.306 and Mars 0.250 confirmed; Venus 0.76 sits between the 0.75 and 0.77 of two fact-sheet copies' },
    stellarMR: { ref: 'main-sequence R ∝ M^0.8 (M < 1 M☉), M^0.57 above — textbook approximation', verified: 'search',
        evidence: 'search results 2026-12-11: arXiv 1407.2281 gives R as a piecewise power law with exponent 0.80 below 1 M☉ and 0.57 above, citing Kippenhahn & Weigert and Salaris & Cassisi — a statistical relation, not exact for any one star' },
    rockMelt: { ref: 'mantle-rock (peridotite) solidus at the surface ≈ 1400 K (Hirschmann 2000)', verified: 'search',
        evidence: 'search results 2026-12-11 quote Hirschmann 2000’s fit T(°C) = −5.104P² + 132.899P + 1120.661 (P in GPa): 1120.7 °C = 1394 K at the surface; a later analysis would lower it ~35 K. The old label said basalt, which was not what 1400 K is' },
    giantColours: { ref: 'Sudarsky, Burrows & Hubeny 2000/2003 — cloud classes by temperature (colours are illustrative)', verified: false },
};

// ── Stars ──────────────────────────────────────────────────────────────────
/** L/L☉ from Stefan–Boltzmann: (R/R☉)² (T/T☉)⁴. DERIVED. */
export function stellarLuminosity(teffK, radiusSun) {
    if (!(teffK > 0) || !(radiusSun > 0)) return null;
    return radiusSun * radiusSun * (teffK / T_SUN_K) ** 4;
}

/**
 * Fill in a missing stellar mass or radius from the other with a main-sequence
 * relation, and SAY so. Giants and white dwarfs break it — `estimated` lists
 * what was filled so the page can badge it.
 */
export function resolveStar({ teffK, massSun = null, radiusSun = null }) {
    const estimated = [];
    let m = massSun > 0 ? massSun : null;
    let r = radiusSun > 0 ? radiusSun : null;
    if (r == null && m != null) { r = m < 1 ? m ** 0.8 : m ** 0.57; estimated.push('radius'); }
    if (m == null && r != null) { m = r < 1 ? r ** (1 / 0.8) : r ** (1 / 0.57); estimated.push('mass'); }
    const L = stellarLuminosity(teffK, r);
    return { teffK, massSun: m, radiusSun: r, luminositySun: L, estimated };
}

// CIE 1931 2° colour matching functions, Wyman et al. 2013 multi-lobe fit.
function lobe(l, mu, s1, s2) {
    const t = (l - mu) / (l < mu ? s1 : s2);
    return Math.exp(-0.5 * t * t);
}
function cmf(l) {
    return [
        1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2),
        0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1),
        1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8),
    ];
}
function planck(lNm, T) {
    const l = lNm * 1e-9;
    const c1 = 3.741771852e-16, c2 = 1.438776877e-2;
    return c1 / (l ** 5 * (Math.exp(c2 / (l * T)) - 1));
}
/**
 * The colour of a blackbody, LINEAR sRGB with the largest channel = 1 (a hue,
 * not a brightness). Negative channels (outside the sRGB gamut — every
 * blackbody hotter than ~1e4 K or cooler than ~1900 K is slightly out) are
 * clamped to 0.
 */
export function blackbodyRGB(T) {
    let X = 0, Y = 0, Z = 0;
    for (let l = 380; l <= 780; l += 5) {
        const p = planck(l, T);
        const [x, y, z] = cmf(l);
        X += p * x; Y += p * y; Z += p * z;
    }
    const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
    const g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
    const b = 0.0557 * X - 0.2040 * Y + 1.0570 * Z;
    const c = [Math.max(r, 0), Math.max(g, 0), Math.max(b, 0)];
    const mx = Math.max(...c) || 1;
    return c.map(v => v / mx);
}

// ── Orbits ─────────────────────────────────────────────────────────────────
/** Kepler III with the planet's mass neglected (≤ 0.1 % for a Jupiter). */
export function semiMajorFromPeriod(periodDays, starMassSun) {
    if (!(periodDays > 0) || !(starMassSun > 0)) return null;
    return Math.cbrt(starMassSun * (periodDays / YEAR_DAYS) ** 2);
}
export function periodFromSemiMajor(aAU, starMassSun) {
    if (!(aAU > 0) || !(starMassSun > 0)) return null;
    return YEAR_DAYS * Math.sqrt(aAU ** 3 / starMassSun);
}

/** Solve E − e sin E = M (Newton; e < 1). */
export function eccentricAnomaly(M, e) {
    let E = e < 0.8 ? M : Math.PI;
    for (let i = 0; i < 30; i++) {
        const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
        E -= d;
        if (Math.abs(d) < 1e-13) break;
    }
    return E;
}
/** Position in the orbital plane at phase ∈ [0,1) from periastron: {x, y, r} in units of a. */
export function orbitPosition(phase, e) {
    const M = 2 * Math.PI * (phase - Math.floor(phase));
    const E = eccentricAnomaly(M, e);
    const x = Math.cos(E) - e;
    const y = Math.sqrt(1 - e * e) * Math.sin(E);
    return { x, y, r: 1 - e * Math.cos(E) };
}

/** Orbit-averaged instellation, Earth units: L / (a² √(1 − e²)). DERIVED. */
export function instellation(luminositySun, aAU, e = 0) {
    if (!(luminositySun > 0) || !(aAU > 0)) return null;
    return luminositySun / (aAU * aAU * Math.sqrt(1 - Math.min(e || 0, 0.99) ** 2));
}

/** Global-mean equilibrium temperature for instellation S (Earth units) and Bond albedo A. */
export function equilibriumTemperature(S, albedo) {
    if (!(S > 0)) return null;
    return ((S * S_EARTH * (1 - albedo)) / (4 * SIGMA)) ** 0.25;
}

// ── Habitable zone (Kopparapu et al. 2013) ─────────────────────────────────
// Seff = Seff☉ + aT + bT² + cT³ + dT⁴, T = Teff − 5780 K; d = √(L / Seff).
const HZ_COEFFS = {
    recentVenus:   [1.7763, 1.4335e-4, 3.3954e-9, -7.6364e-12, -1.1950e-15],
    runaway:       [1.0385, 1.2456e-4, 1.4612e-8, -7.6345e-12, -1.7511e-15],
    moist:         [1.0146, 8.1884e-5, 1.9394e-9, -4.3618e-12, -6.8260e-16],
    maxGreenhouse: [0.3507, 5.9578e-5, 1.6707e-9, -3.0058e-12, -5.1925e-16],
    earlyMars:     [0.3207, 5.4471e-5, 1.5275e-9, -2.1709e-12, -3.8282e-16],
};
export const HZ_TEFF_RANGE = [2600, 7200];

/**
 * Habitable-zone edges in AU and Earth-instellation units. Outside the fit's
 * Teff range the temperature is CLAMPED to the nearest edge and `extrapolated`
 * is true — the page says so rather than pretending the fit holds.
 * Conservative = runaway → maximum greenhouse; optimistic = recent Venus →
 * early Mars.
 */
export function habitableZone(teffK, luminositySun) {
    if (!(teffK > 0) || !(luminositySun > 0)) return null;
    const Tc = Math.min(Math.max(teffK, HZ_TEFF_RANGE[0]), HZ_TEFF_RANGE[1]);
    const t = Tc - 5780;
    const out = { extrapolated: Tc !== teffK, seff: {}, au: {} };
    for (const [k, [s0, a, b, c, d]] of Object.entries(HZ_COEFFS)) {
        const s = s0 + a * t + b * t * t + c * t ** 3 + d * t ** 4;
        out.seff[k] = s;
        out.au[k] = Math.sqrt(luminositySun / s);
    }
    return out;
}

/** Where an instellation S sits relative to the zone: 'too-hot' | 'optimistic-inner' | 'conservative' | 'optimistic-outer' | 'too-cold'. */
export function hzPlacement(S, hz) {
    if (!(S > 0) || !hz) return null;
    const s = hz.seff;
    if (S > s.recentVenus) return 'too-hot';
    if (S > s.runaway) return 'optimistic-inner';
    if (S >= s.maxGreenhouse) return 'conservative';
    if (S >= s.earlyMars) return 'optimistic-outer';
    return 'too-cold';
}

// ── Mass ↔ radius (Chen & Kipping 2017) ────────────────────────────────────
// Mean relation R = C·M^S (Earth units) in three segments; C for the later
// segments is set by CONTINUITY at the published transition masses so the
// curve has no jumps (the paper's fit is continuous by construction).
const MR_T1 = 2.04;               // M⊕, Terran → Neptunian
const MR_T2 = 0.414 * ME_PER_MJ;  // M⊕, Neptunian → Jovian (0.414 M_J)
const MR_S = [0.279, 0.589, -0.044];
const MR_C0 = 1.008;
const MR_C1 = MR_C0 * MR_T1 ** MR_S[0] / MR_T1 ** MR_S[1];
const MR_C2 = MR_C1 * MR_T2 ** MR_S[1] / MR_T2 ** MR_S[2];
export const MR_BREAKS = [MR_T1, MR_T2];

export function radiusFromMass(mE) {
    if (!(mE > 0)) return null;
    if (mE < MR_T1) return MR_C0 * mE ** MR_S[0];
    if (mE < MR_T2) return MR_C1 * mE ** MR_S[1];
    return MR_C2 * mE ** MR_S[2];
}
/**
 * Inverse of the mean relation. The Jovian branch is nearly flat (radius
 * barely moves over three decades of mass) so a radius above the Neptunian
 * branch's top has NO useful mass inverse — returns null there rather than a
 * number with an error bar of 1000×.
 */
// The Jovian branch FALLS from 13.8 R⊕ at 0.414 M_J to ~11.3 R⊕ at the
// relation's 0.08 M☉ end, so every radius above that floor is ALSO reached on
// the Neptunian branch — the inverse is two-valued there and returns null.
const MR_AMBIGUOUS_RE = MR_C2 * (0.08 * 332946) ** MR_S[2];
export function massFromRadius(rE) {
    if (!(rE > 0) || rE >= MR_AMBIGUOUS_RE) return null;
    if (rE < radiusFromMass(MR_T1)) return (rE / MR_C0) ** (1 / MR_S[0]);
    return (rE / MR_C1) ** (1 / MR_S[1]);
}

/** Earth-like (32 % iron core) rock: R ≈ M^(1/3.7) (Zeng et al. 2016). */
export function rockyRadius(mE) { return mE > 0 ? mE ** (1 / 3.7) : null; }

/**
 * Bulk class from mass and radius (Earth units). Ratio to an Earth-like rock
 * of the same mass decides the small planets; size decides the giants.
 * Returns { kind, label, solidSurface }.
 */
export function bulkClass(mE, rE) {
    if (rE >= 6 || mE >= 60) return { kind: 'giant', label: 'Gas giant', solidSurface: false };
    const q = rE / rockyRadius(mE);
    if (q < 0.9) return { kind: 'iron', label: 'Iron-rich rocky planet', solidSurface: true };
    if (q <= 1.15) return { kind: 'rocky', label: 'Rocky planet', solidSurface: true };
    if (q <= 1.4) return { kind: 'volatile', label: 'Water-rich or thin-envelope world', solidSurface: true };
    return { kind: 'envelope', label: rE < 4 ? 'Sub-Neptune (gas envelope)' : 'Neptune-like (gas envelope)', solidSurface: false };
}

export function surfaceGravity(mE, rE) { return 9.80665 * mE / (rE * rE); }               // m s⁻²
export function escapeVelocity(mE, rE) { return 11.186 * Math.sqrt(mE / rE); }            // km s⁻¹
export function bulkDensity(mE, rE) { return 5.514 * mE / (rE ** 3); }                   // g cm⁻³
export function transitDepth(rE, starRadiusSun) {
    return ((rE * R_EARTH_M) / (starRadiusSun * R_SUN_M)) ** 2;
}

// ── Tidal locking (Gladman et al. 1996) ────────────────────────────────────
// t = ω a⁶ I Q / (3 G M*² k₂ R⁵), I = α M_p R². Initial spin, Q and k₂ are
// ASSUMED per bulk kind; the answer is an order of magnitude and is quoted
// as one.
export const TIDAL = {
    solid: { spinH: 12, Q: 100, k2: 0.3, alpha: 0.33 },
    giant: { spinH: 10, Q: 1e5, k2: 0.5, alpha: 0.25 },
};
export function tidalLockTimeYears({ aAU, starMassSun, mE, rE, solidSurface }) {
    if (!(aAU > 0 && starMassSun > 0 && mE > 0 && rE > 0)) return null;
    const p = solidSurface ? TIDAL.solid : TIDAL.giant;
    const w = 2 * Math.PI / (p.spinH * 3600);
    const a = aAU * AU_M, Ms = starMassSun * M_SUN_KG, Mp = mE * M_EARTH_KG, R = rE * R_EARTH_M;
    const t = w * a ** 6 * (p.alpha * Mp * R * R) * p.Q / (3 * G * Ms * Ms * p.k2 * R ** 5);
    return t / (YEAR_DAYS * DAY_S);
}

// ── Atmospheres ────────────────────────────────────────────────────────────
// Each preset: Bond albedo, heat-redistribution ε (an ASSUMPTION), surface
// pressure (bar), mean molecular weight, cloud cover (drawn only), and the
// calibration body its τ is solved from.
export const CALIBRATION = {
    venus: { S: 1.911, albedo: 0.76, surfaceK: 737 },
    earth: { S: 1.000, albedo: 0.306, surfaceK: 288 },
    mars:  { S: 0.431, albedo: 0.25, surfaceK: 208 },
};
export function greenhouseTauFor({ S, albedo, surfaceK }) {
    const teq = equilibriumTemperature(S, albedo);
    return Math.max(0, (4 / 3) * ((surfaceK / teq) ** 4 - 1));
}

export const ATMOSPHERES = {
    airless: { label: 'No atmosphere', albedo: 0.12, tau: 0, epsilon: 0, pressureBar: 0, mu: 0, clouds: 0, haze: null },
    mars:    { label: 'Thin CO₂ (Mars-like)', albedo: CALIBRATION.mars.albedo, tau: greenhouseTauFor(CALIBRATION.mars), epsilon: 0.15, pressureBar: 0.006, mu: 44, clouds: 0.03, haze: 'dust', calibratedOn: 'Mars' },
    earth:   { label: 'N₂–O₂ with water (Earth-like)', albedo: CALIBRATION.earth.albedo, tau: greenhouseTauFor(CALIBRATION.earth), epsilon: 0.6, pressureBar: 1, mu: 29, clouds: 0.55, haze: 'rayleigh', calibratedOn: 'Earth' },
    venus:   { label: 'Thick CO₂ (Venus-like)', albedo: CALIBRATION.venus.albedo, tau: greenhouseTauFor(CALIBRATION.venus), epsilon: 1.0, pressureBar: 92, mu: 44, clouds: 1, haze: 'sulfur', calibratedOn: 'Venus' },
    envelope:{ label: 'Hydrogen–helium envelope', albedo: 0.3, tau: 0, epsilon: 0.5, pressureBar: null, mu: 2.3, clouds: 1, haze: 'hydrogen' },
};

// The atmospheres we actually KNOW: the calibration planets themselves (and
// airless Mercury). For these the page's default is a measurement, not an
// assumption. Keyed by catalogue name.
export const KNOWN_ATMOSPHERES = {
    // dayHours: the sidereal rotation period (Venus turns backwards; only its length matters here)
    Mercury: { atmosphere: 'airless', water: 'none', obliquityDeg: 0.03, dayHours: 1407.5 },
    Venus: { atmosphere: 'venus', water: 'none', obliquityDeg: 2.6, dayHours: 5832.5 },
    Earth: { atmosphere: 'earth', water: 'seas', obliquityDeg: 23.44, dayHours: 23.9345 },
    Mars: { atmosphere: 'mars', water: 'none', obliquityDeg: 25.19, dayHours: 24.6229 },
};

/** Grey surface temperature: T_s⁴ = T_eq⁴ (1 + ¾τ). */
export function greyGreenhouse(teqK, tau) {
    return teqK * (1 + 0.75 * tau) ** 0.25;
}

/** Atmospheric scale height, km. */
export function scaleHeightKm(tempK, muAmu, gMs2) {
    if (!(muAmu > 0) || !(gMs2 > 0)) return null;
    return (K_B * tempK) / (muAmu * M_H * gMs2) / 1000;
}

// The cosmic shoreline on bolometric instellation: atmospheres sit where
// S / v_esc⁴ is SMALL. The threshold is the geometric mean of the largest
// value among bodies WITH atmospheres and the smallest among bodies WITHOUT
// one in SHORELINE_BODIES — a calibration, gated against that table.
export const SHORELINE_BODIES = [
    { name: 'Mercury', S: 6.67, vEsc: 4.25, atmosphere: false },
    { name: 'Moon', S: 1.0, vEsc: 2.38, atmosphere: false },
    { name: 'Venus', S: 1.91, vEsc: 10.36, atmosphere: true },
    { name: 'Earth', S: 1.0, vEsc: 11.19, atmosphere: true },
    { name: 'Mars', S: 0.431, vEsc: 5.03, atmosphere: true },
    { name: 'Titan', S: 0.0110, vEsc: 2.64, atmosphere: true },
];
const shoreIndex = b => b.S / b.vEsc ** 4;
const SHORE_HAVE = Math.max(...SHORELINE_BODIES.filter(b => b.atmosphere).map(shoreIndex));
const SHORE_NONE = Math.min(...SHORELINE_BODIES.filter(b => !b.atmosphere).map(shoreIndex));
export const SHORELINE_K = Math.sqrt(SHORE_HAVE * SHORE_NONE);

/**
 * Where a body sits relative to the shoreline. `ratio` > 1 means more light
 * per unit gravity than the line allows. ±×4 of the line is 'marginal'. The
 * line is BOLOMETRIC: around an M dwarf, whose early XUV is far stronger for
 * the same bolometric light, this is OPTIMISTIC, and the result says so.
 */
export function shoreline(S, vEscKms, teffK) {
    if (!(S > 0) || !(vEscKms > 0)) return null;
    const ratio = (S / vEscKms ** 4) / SHORELINE_K;
    const verdict = ratio < 0.25 ? 'likely-retains' : ratio > 4 ? 'likely-stripped' : 'marginal';
    return { ratio, verdict, mDwarfCaveat: teffK > 0 && teffK < 3900 };
}

// Water: triple point and Clausius–Clapeyron boiling curve up to the
// critical point. Below the triple-point pressure there is no liquid at all.
export const WATER = { tripleBar: 0.006117, freezeK: 273.15, boil1atmK: 373.15, criticalK: 647.1, criticalBar: 220.64, L: 40650, R: 8.314462618 };
export function boilingPointK(pressureBar) {
    if (!(pressureBar >= WATER.tripleBar)) return null;
    if (pressureBar >= WATER.criticalBar) return WATER.criticalK;
    const inv = 1 / WATER.boil1atmK - (WATER.R / WATER.L) * Math.log(pressureBar / 1.01325);
    return Math.min(1 / inv, WATER.criticalK);
}
export const ROCK_MELT_K = 1400;

// ── The surface temperature pattern ────────────────────────────────────────
/** Insolation weight w (global mean 1). Locked: cos z = cos(lat)cos(lon) about the substellar point at (0, 0). */
export function insolationWeight(latRad, lonRad, locked) {
    if (locked) return 4 * Math.max(Math.cos(latRad) * Math.cos(lonRad), 0);
    return (4 / Math.PI) * Math.cos(latRad);
}
// Internal heat keeps a night side off absolute zero: an Earth-like
// geothermal flux (0.09 W m⁻²) is T_int = (F/σ)^¼ ≈ 35 K. An ASSUMPTION for
// every planet (young or tidally heated worlds run far hotter); it adds in
// T⁴, so the area-mean T⁴ is T_s⁴ + T_int⁴ exactly.
export const GEOTHERMAL_W_M2 = 0.09;
export const T_INTERNAL_K = (GEOTHERMAL_W_M2 / SIGMA) ** 0.25;
export function localTemperature(meanK, epsilon, w) {
    return (meanK ** 4 * Math.max(epsilon + (1 - epsilon) * w, 0) + T_INTERNAL_K ** 4) ** 0.25;
}

// ── How bright a hot surface glows, next to the starlight it reflects ─────
// Thermal emission is drawn on the SAME exposure as reflected light, at one
// visible wavelength (600 nm): a surface at T emits B_λ(T); the starlight
// arriving at the substellar point has radiance B_λ(T*)·(R⋆/d)² per unit
// solid angle-averaged disc. Their ratio is what the renderer multiplies its
// glow colour by (the shader mirrors B_λ through HC_OVER_LK_600, interpolated).
export const HC_OVER_LK_600 = 6.62607015e-34 * 2.99792458e8 / (600e-9 * K_B);   // ≈ 23 980 K
export function planck600(T) { return T > 0 ? 1 / Math.expm1(HC_OVER_LK_600 / T) : 0; }
/** 1 / (B₆₀₀(T*) · (R⋆/a)²): multiply by B₆₀₀(T_surface) to get glow ÷ incident starlight. */
export function glowNormalisation(teffK, rStarOverA) {
    return 1 / (planck600(teffK) * rStarOverA * rStarOverA);
}

// Surface classes (the renderer colours by these; it never thresholds T itself).
export const SURFACE = { frozen: 0, temperate: 1, dry: 2, hot: 3, molten: 4, none: 5 };

export const HOT_ROCK_K = 600;
export function surfaceClass(T, boilK) {
    if (T >= ROCK_MELT_K) return SURFACE.molten;
    if (boilK == null) return T < WATER.freezeK ? SURFACE.frozen : (T > HOT_ROCK_K ? SURFACE.hot : SURFACE.dry);
    if (T < WATER.freezeK) return SURFACE.frozen;
    if (T <= boilK) return SURFACE.temperate;
    return T > HOT_ROCK_K ? SURFACE.hot : SURFACE.dry;
}
/**
 * surfaceClass in GLSL, generated from the same constants, so the renderer
 * can classify the INTERPOLATED temperature per pixel (a class looked up
 * nearest-neighbour drew every climate edge as a staircase of grid cells, and
 * interpolated it invents a regime between two). boilK < 0 means "none".
 * Scalar-only on purpose: the node gate transliterates it back to JS.
 */
export const SURFACE_CLASS_GLSL = `
float surfaceClassGL(float T, float boilK) {
  if (T >= ${ROCK_MELT_K.toFixed(2)}) return ${SURFACE.molten.toFixed(1)};
  if (boilK < 0.0) { if (T < ${WATER.freezeK.toFixed(2)}) return ${SURFACE.frozen.toFixed(1)}; if (T > ${HOT_ROCK_K.toFixed(2)}) return ${SURFACE.hot.toFixed(1)}; return ${SURFACE.dry.toFixed(1)}; }
  if (T < ${WATER.freezeK.toFixed(2)}) return ${SURFACE.frozen.toFixed(1)};
  if (T <= boilK) return ${SURFACE.temperate.toFixed(1)};
  if (T > ${HOT_ROCK_K.toFixed(2)}) return ${SURFACE.hot.toFixed(1)};
  return ${SURFACE.dry.toFixed(1)};
}`;

/**
 * Area fractions of the surface in each class, by quadrature over latitude ×
 * longitude with cos-latitude weights. They sum to 1 (gated).
 */
// `tempAt(lat, lon)` is the one way a climate is read: the simple pattern
// (`patternTempAt`) or the energy-balance model (ebm.js `temperatureAt`).
export function patternTempAt(meanK, epsilon, locked) {
    return (lat, lon) => localTemperature(meanK, epsilon, insolationWeight(lat, lon, locked));
}
export function surfaceFractions({ tempAt, meanK, epsilon, locked, boilK, n = 180 }) {
    const at = tempAt || patternTempAt(meanK, epsilon, locked);
    const f = new Array(6).fill(0);
    let tot = 0, tmin = Infinity, tmax = -Infinity;
    for (let i = 0; i < n; i++) {
        const lat = -Math.PI / 2 + (i + 0.5) * Math.PI / n;
        const wLat = Math.cos(lat);
        for (let j = 0; j < 2 * n; j++) {
            const lon = -Math.PI + (j + 0.5) * Math.PI / n;
            const T = at(lat, lon);
            tmin = Math.min(tmin, T); tmax = Math.max(tmax, T);
            f[surfaceClass(T, boilK)] += wLat;
            tot += wLat;
        }
    }
    return { fractions: f.map(v => v / tot), minK: tmin, maxK: tmax };
}

/**
 * The texture the renderer draws: equirectangular W×H, planet-fixed frame
 * with the substellar point (when locked) at lon 0, lat 0 — u = 0.5. Per
 * texel: R = HIGH byte and B = LOW byte of the temperature on a 16-bit log
 * scale (`encodeTemp16`, decode with `TEMP_TEXEL_GLSL`), G = surface class ×
 * 40. Rendering colour comes from the class; glow from the temperature.
 * Nothing in the shader re-derives either.
 *
 * WHY 16 BITS (2026-12-01, measured on TRAPPIST-1 e's night-side ice edge):
 * one log byte over 20–4000 K is a 2.1 % step — 5.7 K at 273 K — while the
 * EBM's field changes ~0.7 K per texel of the 512-wide texture there, so the
 * decoded field was flat for ~8 texels and then jumped, and the freeze line
 * (which the shader finds on the INTERPOLATED temperature) was drawn as a
 * staircase up to 6.6 texels off the kernel's own contour. Two bytes make the
 * step 0.022 K. Bilinear filtering is LINEAR, so filtering R and B separately
 * (the same weights) and recombining is exactly filtering the 16-bit value —
 * across a carry too. R alone still decodes to within one 8-bit step
 * (`decodeTemp`), for anything that reads only R.
 */
export const TEMP_TEX_RANGE = [20, 4000];  // K, log-encoded
export function encodeTemp(T) {
    const [lo, hi] = TEMP_TEX_RANGE;
    const x = Math.log(Math.min(Math.max(T, lo), hi) / lo) / Math.log(hi / lo);
    return Math.round(x * 255);
}
export function decodeTemp(byte) {
    const [lo, hi] = TEMP_TEX_RANGE;
    return lo * (hi / lo) ** (byte / 255);
}
export const TEMP_TEX_LEVELS = 65535;
/** 16-bit log code of T, an integer 0…TEMP_TEX_LEVELS (high byte → R, low → B). */
export function encodeTemp16(T) {
    const [lo, hi] = TEMP_TEX_RANGE;
    const x = Math.log(Math.min(Math.max(T, lo), hi) / lo) / Math.log(hi / lo);
    return Math.round(x * TEMP_TEX_LEVELS);
}
/** The (possibly bilinearly mixed) R and B bytes back to kelvin — `TEMP_TEXEL_GLSL` in JS. */
export function decodeTemp16(rByte, bByte) {
    const [lo, hi] = TEMP_TEX_RANGE;
    return lo * (hi / lo) ** ((rByte * 256 + bByte) / TEMP_TEX_LEVELS);
}
/**
 * The shader's decoder, generated from the same constants. `t` is the
 * texture sample (components in 0…1, i.e. byte/255). Scalar arithmetic only:
 * the node gate transliterates it back.
 */
export const TEMP_TEXEL_GLSL = `
float decodeTexelT(vec4 t) {
  float b = (t.r * ${(255 * 256).toFixed(1)} + t.b * 255.0) / ${TEMP_TEX_LEVELS.toFixed(1)};
  return ${TEMP_TEX_RANGE[0].toFixed(1)} * pow(${(TEMP_TEX_RANGE[1] / TEMP_TEX_RANGE[0]).toFixed(6)}, b);
}`;
// ── The temperature MAP's colours (display; the ONE copy) ──────────────────
// The stage's "Temperature" view and its legend read these. A diverging
// blue–white–red ramp (ColorBrewer RdBu, reversed: cold is blue). Its white
// middle is put ON water's freezing point when the planet has water and the
// range straddles it — the one temperature on the map that changes what the
// surface IS — and at the middle of the range otherwise. The ramp is a
// DISPLAY choice; the temperatures it colours are the kernel's.
export const TEMP_RAMP = Object.freeze([
    [0x05, 0x30, 0x61], [0x21, 0x66, 0xac], [0x43, 0x93, 0xc3], [0x92, 0xc5, 0xde], [0xd1, 0xe5, 0xf0], [0xf7, 0xf7, 0xf7],
    [0xfd, 0xdb, 0xc7], [0xf4, 0xa5, 0x82], [0xd6, 0x60, 0x4d], [0xb2, 0x18, 0x2b], [0x67, 0x00, 0x1f],
].map(c => Object.freeze(c.map(v => v / 255))));
/** Position on the ramp (0…1) of a temperature: piecewise linear, `midK` at 0.5. */
export function tempRampU(T, loK, midK, hiK) {
    const c = x => Math.min(Math.max(x, 0), 1);
    return T < midK ? 0.5 * c((T - loK) / (midK - loK)) : 0.5 + 0.5 * c((T - midK) / (hiK - midK));
}
/** The ramp's colour (sRGB, 0…1) at u ∈ [0, 1]. */
export function tempRampColour(u) {
    const n = TEMP_RAMP.length - 1, x = Math.min(Math.max(u, 0), 1) * n, i = Math.min(Math.floor(x), n - 1), f = x - i;
    return TEMP_RAMP[i].map((v, k) => v + (TEMP_RAMP[i + 1][k] - v) * f);
}
/**
 * The range a map is drawn over, from the coldest and hottest temperature it
 * has to show: rounded outward to 10 K, the white point (above), and an
 * isotherm spacing that gives at most a dozen lines.
 */
export function tempRampRange(minK, maxK, { water = false } = {}) {
    let loK = Math.floor(minK / 10) * 10, hiK = Math.ceil(maxK / 10) * 10;
    if (hiK - loK < 20) { loK -= 10; hiK += 10; }
    const straddles = water && WATER.freezeK > loK + 5 && WATER.freezeK < hiK - 5;
    const isoStepK = [5, 10, 20, 50, 100, 200, 500, 1000].find(s => (hiK - loK) / s <= 12) || 1000;
    return { loK, midK: straddles ? WATER.freezeK : (loK + hiK) / 2, hiK, isoStepK, onFreeze: straddles };
}
/** `tempRampU` and `tempRampColour` for the shader, generated from the same table. */
export const TEMP_RAMP_GLSL = `
float tempRampU(float T, float lo, float mid, float hi) {
  return T < mid ? 0.5 * clamp((T - lo) / (mid - lo), 0.0, 1.0) : 0.5 + 0.5 * clamp((T - mid) / (hi - mid), 0.0, 1.0);
}
vec3 tempRamp(float u) {
  float x = clamp(u, 0.0, 1.0) * ${(TEMP_RAMP.length - 1).toFixed(1)};
  vec3 c = vec3(${TEMP_RAMP[0].map(v => v.toFixed(4)).join(', ')});
${TEMP_RAMP.slice(1).map((s, i) => `  c = mix(c, vec3(${s.map(v => v.toFixed(4)).join(', ')}), clamp(x - ${i.toFixed(1)}, 0.0, 1.0));`).join('\n')}
  return c;
}`;

/** The orbit phase (0…1 from periapsis) at which the planet stands at true anomaly ν — `orbitPosition`'s inverse. */
export function phaseOfTrueAnomaly(nu, e = 0) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    const Mn = E - e * Math.sin(E);
    return ((Mn / (2 * Math.PI)) % 1 + 1) % 1;
}

export function temperatureTexture({ tempAt, meanK, epsilon, locked, boilK, solidSurface, width = 256, height = 128 }) {
    const at = tempAt || patternTempAt(meanK, epsilon, locked);
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        const lat = Math.PI / 2 - (y + 0.5) * Math.PI / height;     // row 0 = north
        for (let x = 0; x < width; x++) {
            const lon = -Math.PI + (x + 0.5) * 2 * Math.PI / width;
            const T = at(lat, lon);
            const k = 4 * (y * width + x);
            const v = encodeTemp16(T);
            data[k] = v >> 8;
            data[k + 1] = (solidSurface ? surfaceClass(T, boilK) : SURFACE.none) * 40;
            data[k + 2] = v & 255;
            data[k + 3] = 255;
        }
    }
    return { data, width, height };
}

// ── The whole assessment ───────────────────────────────────────────────────
/**
 * Turn one planet (catalogue row + host star) and the reader's what-if
 * choices into everything the page shows. Every output field is tagged with
 * its kind in `provenance`.
 *
 * planet: { massME?, radiusRE?, massIsMinimum?, aAU?, periodDays?, e? }
 * star:   { teffK, massSun?, radiusSun?, ageGyr? }
 * opts:   { atmosphere?: key of ATMOSPHERES | 'auto', albedo?, tau?, epsilon?,
 *           pressureBar?, mu?, water?: 'none'|'seas'|'ocean', locked?: 'auto'|true|false }
 */
export function assessPlanet(planet, starIn, opts = {}) {
    const prov = {};
    const notes = [];
    const star = resolveStar(starIn);
    if (!(star.luminositySun > 0)) return { ok: false, reason: 'The host star has no radius or mass, so its brightness cannot be computed.' };
    prov.luminosity = star.estimated.length ? 'modelled' : 'derived';

    // Orbit
    let a = planet.aAU > 0 ? planet.aAU : null;
    let P = planet.periodDays > 0 ? planet.periodDays : null;
    prov.a = a ? 'measured' : 'derived';
    prov.period = P ? 'measured' : 'derived';
    if (!a) a = semiMajorFromPeriod(P, star.massSun);
    if (!P) P = periodFromSemiMajor(a, star.massSun);
    if (!(a > 0)) return { ok: false, reason: 'No orbit: neither a semi-major axis nor a period with a host mass.' };
    const e = Math.min(Math.max(planet.e || 0, 0), 0.95);

    // Size
    let mE = planet.massME > 0 ? planet.massME : null;
    let rE = planet.radiusRE > 0 ? planet.radiusRE : null;
    prov.mass = mE ? (planet.massIsMinimum ? 'minimum' : 'measured') : 'modelled';
    prov.radius = rE ? 'measured' : 'modelled';
    if (!rE && mE) rE = radiusFromMass(mE);
    if (!mE && rE) {
        mE = massFromRadius(rE);
        if (mE == null) { mE = 0.5 * ME_PER_MJ; notes.push('Radius is on the flat giant branch of the mass–radius relation, which fixes no mass; half a Jupiter mass is assumed for gravity only.'); }
    }
    if (!(mE > 0 && rE > 0)) return { ok: false, reason: 'No mass or radius.' };
    if (planet.massIsMinimum) notes.push('The mass is a minimum (M sin i): the true mass is larger unless the orbit is seen edge-on.');

    const bulk = bulkClass(mE, rE);
    prov.bulk = 'modelled';
    const g = surfaceGravity(mE, rE), vEsc = escapeVelocity(mE, rE), rho = bulkDensity(mE, rE);

    // Light
    const S = instellation(star.luminositySun, a, e);
    const hz = habitableZone(star.teffK, star.luminositySun);
    const placement = hzPlacement(S, hz);

    // Tidal lock
    const ageGyr = starIn.ageGyr > 0 ? starIn.ageGyr : 5;
    const tLock = tidalLockTimeYears({ aAU: a, starMassSun: star.massSun, mE, rE, solidSurface: bulk.solidSurface });
    const lockedModel = tLock != null && tLock < ageGyr * 1e9;
    const locked = opts.locked === true || opts.locked === false ? opts.locked : lockedModel;
    if (locked && e > 0.1) notes.push('An eccentric orbit can capture the spin into a resonance (Mercury turns 3 times per 2 orbits) instead of 1:1 locking; it is drawn 1:1.');

    // Atmosphere: an explicit choice, else a default that is ALWAYS labelled assumed.
    const shore = shoreline(S, vEsc, star.teffK);
    let atmKey = opts.atmosphere && opts.atmosphere !== 'auto' ? opts.atmosphere : null;
    if (!atmKey) {
        // The default is a labelled ASSUMPTION, chosen so it is not absurd:
        // an envelope for a gas planet; bare rock where the shoreline says the
        // air is likely or possibly gone; a Venus-like CO₂ atmosphere inside
        // the zone's inner edge (where water is expected to have been lost);
        // otherwise an Earth-like one.
        const placementNow = hzPlacement(instellation(star.luminositySun, a, e), habitableZone(star.teffK, star.luminositySun));
        if (!bulk.solidSurface) atmKey = 'envelope';
        else if (!shore || shore.verdict !== 'likely-retains') atmKey = 'airless';
        else if (placementNow === 'too-hot') atmKey = 'venus';
        else atmKey = 'earth';
    }
    const preset = ATMOSPHERES[atmKey];
    const albedo = opts.albedo ?? preset.albedo;
    const tau = bulk.solidSurface ? (opts.tau ?? preset.tau) : 0;
    const epsilon = opts.epsilon ?? preset.epsilon;
    const pressureBar = bulk.solidSurface ? (opts.pressureBar ?? preset.pressureBar) : null;
    // the mean molecular mass: the preset's, unless the caller's air is a mixture (history: CO₂ / steam added)
    const mu = opts.mu ?? preset.mu;
    const water = bulk.solidSurface ? (opts.water ?? (atmKey === 'earth' ? 'seas' : 'none')) : 'none';

    const boilK = water !== 'none' ? boilingPointK(pressureBar || 0) : null;
    const obliquityDeg = locked ? 0 : (opts.obliquityDeg ?? 0);

    // THE CLIMATE. Solid planets default to the energy-balance model
    // (ebm.js: heat transport from the air's own pressure, ice that brightens
    // the surface, and the possibility of two climates); the simple ε pattern
    // stays selectable as the comparison. A planet with no solid surface keeps
    // the cloud-top equilibrium temperature.
    const climateModel = bulk.solidSurface ? (opts.climateModel || 'ebm') : 'none';
    let teq = equilibriumTemperature(S, albedo);
    let meanK, tempAt, ebm = null, effectiveAlbedo = albedo;
    if (climateModel === 'ebm') {
        const openAlbedo = opts.albedo ?? (atmKey === 'earth' ? EBM_CALIBRATION.openAlbedo : preset.albedo);
        const both = solveBothStarts({
            S, tau, openAlbedo, water: water !== 'none', D: transportFor(pressureBar, mu),
            locked, obliquityDeg, internalK: opts.internalK ?? T_INTERNAL_K,
        });
        const start = opts.climateStart === 'cold' ? 'cold' : 'warm';
        const sol = both[start];
        ebm = {
            start, bistable: both.bistable, sol, other: both[start === 'warm' ? 'cold' : 'warm'],
            D: transportFor(pressureBar, mu), openAlbedo, obliquityDeg,
        };
        tempAt = (lat, lon) => ebmTemperatureAt(sol, lat, lon);
        meanK = sol.meanK;
        effectiveAlbedo = 1 - sol.balance.absorbed / (S * S_EARTH / 4);
        teq = equilibriumTemperature(S, effectiveAlbedo);
    } else {
        meanK = bulk.solidSurface ? greyGreenhouse(teq, tau) : teq;
        tempAt = patternTempAt(meanK, epsilon, locked);
    }
    const pattern = surfaceFractions({ tempAt, boilK, n: 90 });
    const dayK = locked ? tempAt(0, 0) : tempAt(0, 0);
    const nightK = locked ? tempAt(0, Math.PI) : tempAt(Math.PI / 2 - 1e-6, 0);
    const H = scaleHeightKm(meanK, mu, g);

    return {
        ok: true,
        star,
        orbit: { aAU: a, periodDays: P, e, aOverRstar: (a * AU_M) / (star.radiusSun * R_SUN_M) },
        size: { mE, rE, gravity: g, vEscKms: vEsc, densityGcc: rho, bulk },
        light: { S, hz, placement, transitDepth: transitDepth(rE, star.radiusSun) },
        rotation: { locked, lockedModel, tLockYears: tLock, ageGyrUsed: ageGyr, ageAssumed: !(starIn.ageGyr > 0) },
        atmosphere: {
            key: atmKey, preset, assumed: !opts.atmosphereKnown && (!opts.atmosphere || opts.atmosphere === 'auto'),
            known: !!opts.atmosphereKnown,
            albedo, tau, epsilon, pressureBar, mu, water, scaleHeightKm: H, shoreline: shore,
        },
        climate: {
            teqK: teq, meanK, dayK, nightK, boilK, tempAt,
            model: climateModel, ebm, effectiveAlbedo, obliquityDeg,
            minK: pattern.minK, maxK: pattern.maxK,
            fractions: pattern.fractions,
            solidSurface: bulk.solidSurface,
        },
        provenance: prov,
        notes,
    };
}
