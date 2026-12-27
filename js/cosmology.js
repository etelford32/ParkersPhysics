/**
 * cosmology.js — the site's one background universe, and distances through it
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE. `COSMOLOGY` is the ONE parameter set (it lived in bootes-void-model.js
 * until 2026-12 and is re-exported there). The distances below add what that
 * page never needed: radiation (0.04 % at z = 8, half a per cent for the CMB).
 *
 * TWO DISTANCES, NEVER ONE. For anything past a few hundred million light-years
 * "how far" has two true answers and they differ by up to ×3.3:
 *   comovingGly  — where the object is NOW (the space in between has grown);
 *   lookbackGyr  — how long its light has been travelling.
 * A page that prints one of them must say which.
 *
 * Checked by tests/galaxy-far.mjs against numbers other people published with
 * the same parameters (Planck 2018's sound-horizon distance and age, the
 * luminosity distance in the AT 2022cmc paper, the cosmic age in the z = 8.13
 * quasar paper) — never against itself.
 */

/**
 * The background. Everything h-dependent in the data file reads `h` from here,
 * so switching to a different H₀ rescales the void CONSISTENTLY instead of
 * leaving the radius in one convention and the density in another.
 */
export const COSMOLOGY = Object.freeze({
    h: 0.6766,
    H0_kms_Mpc: 67.66,
    omegaM: 0.3111,
    omegaLambda: 0.6889,
    omegaB: 0.0490,
    sigma8: 0.8102,
    ns: 0.9665,
    /** Linear growth index. f ≈ Ωm(z)^γ; γ = 0.55 for GR + ΛCDM. */
    growthIndex: 0.55,
    source: 'Planck 2018 results VI, A&A 641 A6 (2020)',
});

const C_KMS = 299792.458;
/** Light-years in a parsec. */
export const LY_PER_PC = 3.261563777;

/**
 * Photons (T = 2.7255 K) plus three light neutrinos, Ωr h² = 4.183e-5. Taken
 * out of ΩΛ so the universe stays exactly flat. From memory of the standard
 * expression, and checked by consequence: with it the CMB's distance matches
 * Planck's published one to 0.1 %, without it the CMB is 0.5 % too far.
 */
export const OMEGA_R = 4.183e-5 / COSMOLOGY.h ** 2;

/** Redshift of last scattering (Planck 2018, table 2). */
export const Z_LAST_SCATTERING = 1089.80;

const E = (a) => Math.sqrt(OMEGA_R / a ** 4 + COSMOLOGY.omegaM / a ** 3
    + (1 - COSMOLOGY.omegaM - OMEGA_R));
/** Hubble length c/H₀ in billions of light-years. */
export const HUBBLE_GLY = C_KMS / COSMOLOGY.H0_kms_Mpc * LY_PER_PC / 1000;

/** ∫ f(a) da between two scale factors, Simpson in ln a. */
function overLnA(f, a0, a1, n = 2000) {
    const x0 = Math.log(a0), h = (Math.log(a1) - x0) / n;
    let s = 0;
    for (let i = 0; i <= n; i++) {
        const a = Math.exp(x0 + i * h);
        s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * f(a) * a;
    }
    return s * h / 3;
}

/** Distance today, in billions of light-years. */
export function comovingGly(z) {
    return z > 0 ? HUBBLE_GLY * overLnA((a) => 1 / (a * a * E(a)), 1 / (1 + z), 1) : 0;
}
/** Light-travel time, in billions of years. */
export function lookbackGyr(z) {
    return z > 0 ? HUBBLE_GLY * overLnA((a) => 1 / (a * E(a)), 1 / (1 + z), 1) : 0;
}
/** Age of the universe when light of redshift z set out, in billions of years. */
export function ageGyr(z = 0) {
    return HUBBLE_GLY * overLnA((a) => 1 / (a * E(a)), 1e-8, 1 / (1 + z), 6000);
}
/** Luminosity distance, billions of light-years. */
export function luminosityGly(z) { return comovingGly(z) * (1 + z); }

/** The edge of the observable universe: the farthest anything can be seen from. */
export const PARTICLE_HORIZON_GLY =
    HUBBLE_GLY * overLnA((a) => 1 / (a * a * E(a)), 1e-9, 1, 8000);
/**
 * The cosmic event horizon today: a signal sent now never arrives at anything
 * farther than this, however long it travels, and nothing happening there now
 * will ever be seen here.
 */
export const EVENT_HORIZON_GLY =
    HUBBLE_GLY * overLnA((a) => 1 / (a * a * E(a)), 1, 1e7, 6000);
