// js/exoplanet/star.js — THE HOST STAR AS A MODELLED BODY (PURE, no three.js)
//
// The page used to know a star as four numbers (temperature, radius, mass,
// age) plus a luminosity. This kernel describes it the way the Sun is
// described: what kind of star it is, how its surface pulls, how long it
// lives and how far through that life it is, how fast it spins, and how
// magnetically active that spin makes it. Every quantity is computed by the
// same rules for every star, so THE SUN IS THE CHECK: run on the IAU's
// nominal Sun it must give back the Sun's own measured numbers (gated in
// tests/exoplanet-star.mjs).
//
// Sources, each READ from the paper on arXiv unless its flag says otherwise:
//   * IAU 2015 Resolution B3 (Prša et al. 2016, arXiv 1510.07674) — the
//     nominal Sun: R 6.957e8 m, L 3.828e26 W, Teff 5772 K, GM 1.3271244e20.
//     model.js already uses these constants; they are imported, not retyped.
//   * Barnes & Kim 2010 (ApJ 721, 675; arXiv 1104.2350) Table 1 — the GLOBAL
//     convective turnover time of solar-metallicity main-sequence models at
//     500 Myr, 0.15–1.25 M☉ (`TURNOVER_BK10`). It feeds the spin-down only.
//   * Barnes 2010 (ApJ 722, 222) — the spin-down law in closed form,
//     t = (τ/kC)·ln(P/P0) + (kI/2τ)(P² − P0²), kC 0.646 d/Myr, kI 452 Myr/d,
//     P0 = 1.1 d typical, 0.12 d and 3.4 d the observed extremes. The paper
//     itself was not reachable; the form, constants and P0 values are as
//     quoted by later papers (verified: 'search').
//   * Wright et al. 2011 (ApJ 743, 48; arXiv 1109.4634) — the activity law:
//     Ro = P/τ with τ from THEIR eq. 11, log τ = 1.16 − 1.49 log M −
//     0.54 log² M (days, valid 0.09–1.36 M☉); saturated at Ro ≤ 0.13 with
//     log R_X = −3.13, and R_X ∝ Ro^−2.70 beyond (their unbiased-sample
//     slope; the canonical −2 is the gate's negative control — Wright note it
//     over-predicts the Sun).
//
// TWO TURNOVER TIMES, ON PURPOSE. Barnes' constants were fitted with Barnes &
// Kim's GLOBAL τ (35 d for the Sun) and Wright's saturation threshold with
// their OWN empirical τ (14.5 d for the Sun). Mixing them puts the Sun's
// Rossby number at 0.75 or 1.8 and the saturation edge in the wrong place, so
// each law is evaluated with the τ it was fitted with and only Wright's Ro
// is printed (as "Rossby number, Wright et al. 2011 convention").
//
// THIS IS NOT THE ESCAPE'S ACTIVITY MODEL. The water-loss history reads
// stellar.js `xuvHistory` (one copy, unchanged here). The X-ray level below
// is a SECOND, independent estimate from rotation; the card prints both and
// the plan records how far apart they are. Neither is fed into the other.
//
// Outside its ranges a law is REFUSED, never extrapolated: no rotation for a
// star the turnover table does not cover (above 1.25 M☉ the convective
// envelope vanishes and such stars stay fast; below 0.15 M☉ there is no
// row), no Rossby number outside 0.09–1.36 M☉.

import { R_SUN_M, M_SUN_KG, G, T_SUN_K, AU_M, habitableZone, resolveStar, semiMajorFromPeriod, instellation } from './model.js';
import { SUN_AGE_GYR, msLifetimeGyr, zamsAgeGyr, xuvHistory } from './stellar.js';
import { limbDarkeningEB, LAMBDA_RGB_M, C2_M_K, MU_FLOOR } from '../sun-disc.js';

const L_SUN_W = 3.828e26;
const ERG_PER_J = 1e7;

export const SOURCES = {
    iauNominal: { cite: 'IAU 2015 Resolution B3 (Prša et al. 2016): nominal solar radius 6.957e8 m, luminosity 3.828e26 W, effective temperature 5772 K, GM 1.3271244e20 m³ s⁻²', verified: true,
        evidence: 'read 2026-12-11 from arXiv 1510.07674, the resolution text ("SOLAR CONVERSION CONSTANTS") and its endnotes (L = 3.8275e26 W from 1361 W m⁻² at 1 au; Teff = 5772.0 ± 0.8 K)' },
    turnoverBK10: { cite: 'Barnes & Kim 2010, ApJ 721, 675, Table 1: global convective turnover time of solar-metallicity main-sequence models at 500 Myr', verified: true,
        evidence: 'read 2026-12-11 from arXiv 1104.2350, Table 1 "Calculated Properties of Solar Metallicity Main-sequence Stellar Models at 500 Myr", column "Global τc (d)", copied for 0.15–1.25 M☉' },
    spinDown: { cite: 'Barnes 2010, ApJ 722, 222: t = (τ/kC) ln(P/P0) + (kI/2τ)(P² − P0²), kC = 0.646 d/Myr, kI = 452 Myr/d, P0 = 1.1 d (extremes 0.12 and 3.4 d)', verified: 'search',
        evidence: 'search results 2026-12-11 quoting the relation as used by later papers (a 2012 CoRoT paper gives it as its Eq. 6 with P0 = 1.1 d; an M48 study and others give kC ≈ 0.646 d/Myr and kI = 452 Myr/d, adopted from Barnes & Kim 2010, and the 0.12 / 3.4 d bounding initial periods). Barnes & Kim 2010 (read) gives kC = 0.65 d/Myr at solar mass. The 2010 paper itself was not reachable' },
    turnoverW11: { cite: 'Wright et al. 2011, ApJ 743, 48, eq. 11: log τ = 1.16 − 1.49 log(M/M☉) − 0.54 log²(M/M☉), days, valid 0.09 < M/M☉ < 1.36', verified: true,
        evidence: 'read 2026-12-11 from arXiv 1109.4634, Section 5, eq. (11), rms 0.028 dex, "valid over the range 0.09 < M/M⊙ < 1.36"' },
    activity: { cite: 'Wright et al. 2011: L_X/L_bol saturated at log −3.13 for Ro ≤ 0.13; unsaturated slope β = −2.70 ± 0.13 (unbiased sample)', verified: true,
        evidence: 'read 2026-12-11 from arXiv 1109.4634: "log RXsat = −3.13 ± 0.08 and Rosat = 0.13 ± 0.02"; abstract and §3.1.1: unbiased-sample slope β = −2.70 ± 0.13; the β = −2.18 all-sample fit "over-predicts the Sun\'s mean X-ray luminosity by a factor of 2-3"' },
    spectralBands: { cite: 'Harvard classes by effective temperature: O > 30 000 K, B 10 000–30 000, A 7 500–10 000, F 6 000–7 500, G 5 200–6 000, K 3 700–5 200, M 2 400–3 700, L/T/Y below', verified: false },
    sunRotation: { cite: 'the Sun\'s sidereal rotation, ~25 d at the equator to ~35 d near the poles (Carrington period 25.38 d)', verified: false },
};

// Barnes & Kim 2010 Table 1, [mass M☉, global τc days] — copied, never refit.
export const TURNOVER_BK10 = Object.freeze([
    [0.15, 339.8], [0.20, 367.9], [0.25, 408.6], [0.30, 493.0], [0.35, 358.4], [0.40, 222.1],
    [0.45, 176.9], [0.50, 146.8], [0.55, 125.4], [0.60, 106.8], [0.65, 93.05], [0.70, 81.17],
    [0.75, 70.89], [0.80, 62.54], [0.85, 55.01], [0.90, 47.90], [0.95, 41.24], [1.00, 34.87],
    [1.05, 28.64], [1.10, 21.93], [1.15, 14.67], [1.20, 8.141], [1.25, 2.394],
].map(r => Object.freeze(r)));

export const SPIN = Object.freeze({ kC: 0.646, kI: 452, P0: { fast: 0.12, typical: 1.1, slow: 3.4 } });
export const ACTIVITY = Object.freeze({ roSat: 0.13, logRxSat: -3.13, beta: -2.70, massRange: [0.09, 1.36] });

/** The Sun as the IAU defines it, plus the two numbers this kernel predicts for it. */
export const SUN = Object.freeze({
    teffK: T_SUN_K, radiusSun: 1, massSun: 1, luminositySun: 1, ageGyr: SUN_AGE_GYR,
    // measured, for the comparison column — not inputs
    rotationDays: [24.5, 35], carringtonDays: 25.38,
});

// ── classification ──────────────────────────────────────────────────────────
const BANDS = [
    ['O', 30000, Infinity], ['B', 10000, 30000], ['A', 7500, 10000], ['F', 6000, 7500],
    ['G', 5200, 6000], ['K', 3700, 5200], ['M', 2400, 3700], ['L', 1300, 2400], ['T', 550, 1300], ['Y', 0, 550],
];
const CLASS_TEXT = {
    O: 'a blue giant-class star', B: 'a blue-white star', A: 'a white star', F: 'a yellow-white star',
    G: 'a yellow star like the Sun', K: 'an orange dwarf', M: 'a red dwarf', L: 'a brown dwarf', T: 'a brown dwarf', Y: 'a brown dwarf',
};
/** Harvard class letter plus a 0–9 subclass by linear position in the band (approximate). */
export function spectralClass(teffK) {
    if (!(teffK > 0)) return null;
    const b = BANDS.find(([, lo, hi]) => teffK >= lo && teffK < hi);
    const [letter, lo, hi] = b;
    const top = Number.isFinite(hi) ? hi : 50000;
    const sub = Math.min(9, Math.max(0, Math.floor(10 * (top - teffK) / (top - lo))));
    return { letter, subclass: sub, label: `${letter}${sub}`, text: CLASS_TEXT[letter] };
}

// ── turnover times and rotation ─────────────────────────────────────────────
/** Barnes & Kim global τc (days), linear in mass between rows; null outside the table. */
export function turnoverBK10(massSun) {
    const t = TURNOVER_BK10;
    if (!(massSun >= t[0][0] && massSun <= t[t.length - 1][0])) return null;
    for (let i = 1; i < t.length; i++) {
        if (massSun <= t[i][0]) {
            const [m0, a] = t[i - 1], [m1, b] = t[i];
            return a + (b - a) * (massSun - m0) / (m1 - m0);
        }
    }
    return t[t.length - 1][1];
}
/** Wright et al. 2011 eq. 11 (days); null outside 0.09–1.36 M☉. */
export function turnoverW11(massSun) {
    const [lo, hi] = ACTIVITY.massRange;
    if (!(massSun > lo && massSun < hi)) return null;
    const x = Math.log10(massSun);
    return 10 ** (1.16 - 1.49 * x - 0.54 * x * x);
}

/** Barnes 2010 age (Myr) for rotation period P (d), turnover τ (d), initial period P0. */
export function gyroAgeMyr(P, tau, P0 = SPIN.P0.typical) {
    if (!(P > P0) || !(tau > 0)) return 0;
    return (tau / SPIN.kC) * Math.log(P / P0) + (SPIN.kI / (2 * tau)) * (P * P - P0 * P0);
}
/** Its inverse: the rotation period (d) at age t (Myr). Monotone in P, so bisected. */
export function rotationPeriodDays(ageMyr, tau, P0 = SPIN.P0.typical) {
    if (!(tau > 0) || !(ageMyr >= 0)) return null;
    if (ageMyr === 0) return P0;
    let lo = P0, hi = P0 + 1;
    while (gyroAgeMyr(hi, tau, P0) < ageMyr) hi *= 2;
    for (let i = 0; i < 100; i++) {
        const m = 0.5 * (lo + hi);
        if (gyroAgeMyr(m, tau, P0) < ageMyr) lo = m; else hi = m;
    }
    return 0.5 * (lo + hi);
}

/**
 * Rotation at an age, for the three initial periods (slow / typical / fast).
 * Refused (`ok: false`, with the reason) where the turnover table has no row.
 */
export function rotation(massSun, ageGyr) {
    const tau = turnoverBK10(massSun);
    if (tau == null) {
        return { ok: false, reason: massSun > TURNOVER_BK10[TURNOVER_BK10.length - 1][0]
            ? 'too massive for the spin-down law: its outer convection zone is thin or absent, and such stars keep spinning fast'
            : 'below the lightest star in the turnover table (0.15 M☉)' };
    }
    const t = ageGyr * 1000;
    const P = {};
    for (const [k, P0] of Object.entries(SPIN.P0)) P[k] = rotationPeriodDays(t, tau, P0);
    return { ok: true, tauBK10: tau, periodDays: P.typical, rangeDays: [P.fast, P.slow] };
}

// ── activity ────────────────────────────────────────────────────────────────
/** L_X / L_bol from the Rossby number (Wright et al. 2011). */
export function xrayRatio(ro, beta = ACTIVITY.beta) {
    if (!(ro > 0)) return null;
    const sat = 10 ** ACTIVITY.logRxSat;
    return ro <= ACTIVITY.roSat ? sat : sat * (ro / ACTIVITY.roSat) ** beta;
}

/**
 * The age (Gyr) at which a TYPICAL rotator's Rossby number reaches the
 * saturation edge — the rotation route to the same question the escape's
 * XUV model answers from Johnstone et al. 2021's curve. Null where either
 * turnover law refuses the mass.
 */
export function saturationEndGyr(massSun, P0 = SPIN.P0.typical) {
    const tw = turnoverW11(massSun), tb = turnoverBK10(massSun);
    if (tw == null || tb == null) return null;
    return gyroAgeMyr(ACTIVITY.roSat * tw, tb, P0) / 1000;
}

/**
 * Everything the card prints about a star. `star` is model.js resolveStar's
 * output plus `ageGyr` (null when the catalogue gives none — then 'assumed').
 */
export function describeStar(star, { ageGyr = null, ageAssumedGyr = 5 } = {}) {
    if (!star || !(star.massSun > 0) || !(star.radiusSun > 0) || !(star.teffK > 0)) return { ok: false };
    const M = star.massSun, R = star.radiusSun, L = star.luminositySun;
    const age = ageGyr > 0 ? ageGyr : ageAssumedGyr;
    const g = G * M * M_SUN_KG / (R * R_SUN_M) ** 2;                   // m s⁻²
    const rho = 3 * M * M_SUN_KG / (4 * Math.PI * (R * R_SUN_M) ** 3);   // kg m⁻³
    const tMs = msLifetimeGyr(M);
    const rot = rotation(M, age);
    const tauW = turnoverW11(M);
    let activity = { ok: false, reason: 'outside the 0.09–1.36 M☉ range of the activity law' };
    if (rot.ok && tauW != null) {
        const ro = rot.periodDays / tauW;
        const rx = xrayRatio(ro);
        activity = { ok: true, rossby: ro, saturated: ro <= ACTIVITY.roSat, xrayRatio: rx,
            xrayErgS: rx * L * L_SUN_W * ERG_PER_J, rossbyRange: rot.rangeDays.map(p => p / tauW) };
    } else if (!rot.ok) activity = { ok: false, reason: 'no rotation period to set it' };
    const xuv = xuvHistory({ massSun: M, luminosityNow: L, ageNowGyr: age });
    const hz = habitableZone(star.teffK, L);
    return {
        ok: true,
        spectral: spectralClass(star.teffK),
        logg: Math.log10(g * 100),                    // cgs, as astronomers quote it
        gravityG: g / 9.80665,
        densityGcc: rho / 1000,
        escapeKms: Math.sqrt(2 * G * M * M_SUN_KG / (R * R_SUN_M)) / 1000,
        peakNm: 2.897771955e6 / star.teffK,           // Wien, nm
        age: { gyr: age, assumed: !(ageGyr > 0), msLifetimeGyr: tMs, fraction: age / tMs, zamsMyr: zamsAgeGyr(M) * 1000 },
        earthEquivalentAU: Math.sqrt(L),
        hzAU: hz ? { inner: hz.au.runaway ?? null, outer: hz.au.maxGreenhouse ?? null, extrapolated: hz.extrapolated } : null,
        rotation: rot,
        turnoverW11Days: tauW,
        activity,
        xuvNowRatio: xuv.ratioAt(age),
        xuvSatGyr: xuv.tSatGyr,
        rotationSatGyr: saturationEndGyr(M),
    };
}

export const SUN_DESCRIPTION = () => describeStar(SUN, { ageGyr: SUN.ageGyr });
export const UNITS = Object.freeze({ L_SUN_W, AU_M });

// ── S3 · SWAP THE STAR (a what-if) ─────────────────────────────────────────
// The reader puts a different star at the centre of the planet's system.
// Every preset is a REAL star read from the baked catalogue BY NAME (its
// temperature, mass, radius and age are the catalogue's own numbers — no
// value is typed here), so a swapped star is as measured as the planet's own.
// Two modes, and the difference between them is the point of the feature:
//   * 'orbit'    — the planet stays at its distance; the light changes by
//                  L_new / L_old. The year changes too (Kepler III, new mass).
//   * 'sunlight' — the planet moves to a·√(L_new / L_old), so the starlight
//                  it receives is EXACTLY what it had (gated as an identity);
//                  what still changes is the star's colour, its tides (a
//                  closer orbit locks sooner), its year and its X-ray /
//                  extreme-UV history — which is why a planet in the same
//                  light around a red dwarf is a different world.
// THE AGE. The system keeps its own age (the planet's, catalogued or the
// assumed 5 Gyr), because the planet's history is told at that age — UNLESS
// that age is past the new star's main-sequence lifetime (an A star at the
// Earth's 4.57 Gyr is already dead), in which case the new star's own
// catalogued age is used, else half its lifetime, and `ageNote` says which.
export const STAR_PRESETS = Object.freeze([
    { id: 'sun', name: 'Sun', kind: 'G dwarf', blurb: 'the yardstick' },
    { id: 'a', name: 'KELT-19 A', kind: 'A dwarf', blurb: 'hot, white and short-lived' },
    { id: 'f', name: 'Upsilon Andromedae A', kind: 'F dwarf', blurb: 'a little hotter and brighter than the Sun' },
    { id: 'k', name: 'HD 219134', kind: 'K dwarf', blurb: 'cooler, orange, long-lived' },
    { id: 'm-early', name: 'GJ 887', kind: 'early M dwarf', blurb: 'a bright red dwarf' },
    { id: 'm-mid', name: 'Proxima Centauri', kind: 'mid M dwarf', blurb: 'the nearest star, small and flaring' },
    { id: 'm-late', name: 'TRAPPIST-1', kind: 'late M dwarf', blurb: 'barely a star' },
]);
export const SWAP_MODES = Object.freeze(['sunlight', 'orbit']);

/**
 * planet: model inputs { aAU?, periodDays?, e? }; star: { teffK, massSun?,
 * radiusSun?, ageGyr? } — the planet's own; newHost: a catalogue host record.
 * Returns { ok, planet, star, factor, ageNote, sOld, sNew } or { ok:false, reason }.
 */
export function swapStar({ planet, star }, newHost, mode = 'sunlight') {
    if (!SWAP_MODES.includes(mode)) throw new Error(`unknown swap mode ${mode}`);
    if (!newHost || !(newHost.teffK > 0)) return { ok: false, reason: 'that star is not in the catalogue' };
    const old = resolveStar(star);
    const nu = resolveStar({ teffK: newHost.teffK, massSun: newHost.massSun, radiusSun: newHost.radiusSun });
    if (!(old.luminositySun > 0) || !(nu.luminositySun > 0) || !(nu.massSun > 0)) return { ok: false, reason: 'not enough is known about one of the two stars' };
    const a0 = planet.aAU > 0 ? planet.aAU : semiMajorFromPeriod(planet.periodDays, old.massSun);
    if (!(a0 > 0)) return { ok: false, reason: 'the planet has no orbit to keep' };
    const factor = mode === 'sunlight' ? Math.sqrt(nu.luminositySun / old.luminositySun) : 1;
    const aAU = a0 * factor;
    const sysAge = star.ageGyr > 0 ? star.ageGyr : null;
    const life = msLifetimeGyr(nu.massSun);
    let ageGyr = sysAge, ageNote = sysAge ? 'system' : 'assumed';
    if ((sysAge ?? 5) > life) {
        ageGyr = newHost.ageGyr > 0 && newHost.ageGyr < life ? newHost.ageGyr : life / 2;
        ageNote = newHost.ageGyr > 0 && newHost.ageGyr < life ? 'star' : 'half-life';
    }
    return {
        ok: true, factor, ageNote, mode,
        planet: { ...planet, aAU, periodDays: null },
        star: { teffK: newHost.teffK, massSun: nu.massSun, radiusSun: nu.radiusSun, ageGyr },
        sOld: instellation(old.luminositySun, a0, planet.e),
        sNew: instellation(nu.luminositySun, aAU, planet.e),
    };
}

// ── S2 · HOW THE STAR IS DRAWN ─────────────────────────────────────────────
// LIMB DARKENING is the Eddington–Barbier law of a GREY atmosphere, per colour
// channel: the intensity at μ is the Planck function at the temperature found
// at optical depth τ = μ, T⁴ = ¾·T_eff⁴(τ + ⅔), divided by the same at disc
// centre. It is sun.html's law (`limbDarkeningEB` in js/sun-disc.js, imported,
// never retyped) evaluated at THIS star's temperature, so a cool star darkens
// more and goes redder at the limb than a hot one — the trend real stars show
// in visible light. It is a MODEL, and a rough one: MEASURED on the Sun at
// 550 nm it gives 0.667 at μ = 0.5 where Neckel & Labs' observed law gives
// 0.731 (it over-darkens by ~9 %, pinned in the gate), and real M-dwarf
// atmospheres are not grey. So it DRAWS the star; the transit's depth keeps
// its own disclosed law (transit.js `LIMB`) until published coefficients can
// be read (Claret's tables sit behind VizieR, which refused this machine).
export const LIMB_MODEL = Object.freeze({ lambdaM: LAMBDA_RGB_M, measuredSun550: { mu: 0.5, model: 0.667, observed: 0.731 } });

/** Per-channel [r, g, b] intensity at μ relative to disc centre. */
export function limbRGB(mu, teffK) { return LAMBDA_RGB_M.map(l => limbDarkeningEB(mu, l, teffK)); }

const glf = x => x.toExponential(9);
/** The same law in GLSL, generated from sun-disc.js's own constants (scalar-only, transliterable). */
export const STAR_LIMB_GLSL = `
float ebRatio(float mu, float lam, float teff) {
  float m = max(mu, ${glf(MU_FLOOR)});
  float t1 = teff * pow(0.75 * (1.0 + 2.0 / 3.0), 0.25);
  float tm = teff * pow(0.75 * (m + 2.0 / 3.0), 0.25);
  float x1 = ${glf(C2_M_K)} / (lam * t1);
  float xm = ${glf(C2_M_K)} / (lam * tm);
  return (exp(x1) - 1.0) / (exp(xm) - 1.0);
}
vec3 limbRGB(float mu, float teff) {
  return vec3(ebRatio(mu, ${glf(LAMBDA_RGB_M[0])}, teff), ebRatio(mu, ${glf(LAMBDA_RGB_M[1])}, teff), ebRatio(mu, ${glf(LAMBDA_RGB_M[2])}, teff));
}`;

// SPOTS are a DISPLAY of the activity the card computes, not a measured
// coverage: their level runs on a log scale from a decade below the Sun's
// X-ray level (0) to a saturated star's (1) — the Sun sits at ~0.25 — their pattern and latitudes are invented, and a
// star whose activity cannot be computed (outside the laws' mass ranges) is
// drawn WITHOUT spots rather than with guessed ones. They turn with the
// star's own modelled spin, so a young K dwarf's spots visibly race round
// while the Sun's crawl. The page says all of this beside the stage.
export function starLook(star, d) {
    const look = { teffK: star.teffK, spinDays: null, spots: null };
    if (!d || !d.ok) return look;
    if (d.rotation.ok) look.spinDays = d.rotation.periodDays;
    if (d.activity.ok) {
        const lo = Math.log10(xrayRatio(SUN_ROSSBY_W11)) - 1, hi = ACTIVITY.logRxSat;
        look.spots = Math.min(Math.max((Math.log10(d.activity.xrayRatio) - lo) / (hi - lo), 0), 1);
    }
    return look;
}
const SUN_ROSSBY_W11 = (() => { const rot = rotation(1, SUN_AGE_GYR); return rot.periodDays / turnoverW11(1); })();
