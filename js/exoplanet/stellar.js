// js/exoplanet/stellar.js — how bright the host star was, and will be (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-history.mjs` checks it.
//
// A planet's climate history starts with its star's: the Sun was ~30 %
// fainter when the Earth formed (the "faint young Sun"), and every star
// spends its first tens of millions — for a red dwarf, its first BILLION —
// years contracting toward the main sequence, far brighter than it will be
// for the rest of its life. Two laws, joined at the zero-age main sequence:
//
//   PRE-MAIN SEQUENCE (the Hayashi track): a fully convective star contracts
//     at nearly constant surface temperature, so L ∝ R². Its age is the
//     Kelvin–Helmholtz time t ∝ GM²/(R·L) ∝ R⁻³, so R ∝ t^(−1/3) and
//     L ∝ t^(−2/3) — DERIVED here, and the gate measures the slope.
//   MAIN SEQUENCE (Gough 1981): L(t) = L_ZAMS / (1 − 0.4·(t − t_ZAMS)/t_scale),
//     written here through TODAY's luminosity, which is what the catalogue
//     gives: L(t) = L_now / (1 + 0.4·(t_now − t)/t_scale). For the Sun
//     (t_scale = 4.57 Gyr) that gives 0.716 L☉ at the zero-age main sequence.
//     Other stars: t_scale = 4.57 Gyr × t_MS(M)/t_MS(M☉) with t_MS ∝ M^−2.5 —
//     the Sun's law stretched to the star's own lifetime, an ASSUMPTION.
//
// THE DISCLOSED LIMITS: the time to reach the main sequence (t_ZAMS ≈
// 40 Myr × M^−1.4) is a fit FROM MEMORY to evolutionary tracks; no radiative
// (Henyey) phase is modelled for stars above ~0.5 M☉, whose real pre-main-
// sequence luminosity dips before the ZAMS; the star's TEMPERATURE is held
// at today's (only its luminosity moves); nothing past the main sequence is
// modelled — after `msLifetimeGyr` the star leaves the model (`beyond`).

export const SUN_AGE_GYR = 4.57;
export const GOUGH = 0.4;
export const SOURCES = {
    gough: { cite: 'Gough 1981, Solar Physics 74, 21 — L(t) = L☉/(1 + 0.4(1 − t/t☉))', verified: 'search',
        evidence: 'the same form with β = 2/5 and t☉ = 4.57 Gyr quoted in search results from Feulner 2012 (Rev. Geophys., the faint-young-Sun review) and a helioseismology review, both citing Gough 1981; the 2/5 is itself a fit to stellar models' },
    zams: { cite: 't_ZAMS ≈ 40 Myr·M^−1.4, a fit to pre-main-sequence tracks (e.g. Baraffe et al. 2015) written from memory', verified: false },
    lifetime: { cite: 't_MS ≈ 10 Gyr·M^−2.5, the textbook main-sequence lifetime scaling', verified: false },
};

/** Main-sequence lifetime (Gyr). */
export function msLifetimeGyr(massSun) { return 10 * Math.max(massSun, 0.08) ** -2.5; }
/** Age at the zero-age main sequence (Gyr). */
export function zamsAgeGyr(massSun) { return 0.04 * Math.max(massSun, 0.08) ** -1.4; }
/** Gough's time scale for this star (Gyr). */
export function goughScaleGyr(massSun) { return SUN_AGE_GYR * msLifetimeGyr(massSun) / msLifetimeGyr(1); }

/**
 * A star's luminosity history, anchored on TODAY's luminosity at today's age.
 * Returns { at(ageGyr) → { L (L☉), phase: 'pre-ms'|'ms'|'beyond' }, tZams, tMs, LZams }.
 */
export function luminosityHistory({ massSun = 1, luminosityNow = 1, ageNowGyr = SUN_AGE_GYR }) {
    const tZ = zamsAgeGyr(massSun), tMs = msLifetimeGyr(massSun), sc = goughScaleGyr(massSun);
    const ms = t => luminosityNow / (1 + GOUGH * (ageNowGyr - t) / sc);
    const LZ = ms(tZ);
    const at = ageGyr => {
        const t = Math.max(ageGyr, 1e-4);
        if (t < tZ) return { L: LZ * (t / tZ) ** (-2 / 3), phase: 'pre-ms' };
        const L = ms(t);
        // Gough's denominator reaches zero 2.5 scales past today; the star has
        // left the main sequence long before that for any real star.
        if (t > tMs || !(L > 0) || 1 + GOUGH * (ageNowGyr - t) / sc < 0.2) return { L: null, phase: 'beyond' };
        return { L, phase: 'ms' };
    };
    return { at, tZams: tZ, tMs, LZams: LZ, scaleGyr: sc };
}
