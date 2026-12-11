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
    lifetime: { cite: 't_MS ≈ 10 Gyr·M^−2.5, the textbook main-sequence lifetime scaling', verified: 'search',
        evidence: 'search results 2026-12-11 quote τ* ≈ 1.0×10¹⁰ yr (m/M☉)^−2.5 adopted for 0.75–3 M☉ (arXiv 1606.08448), with steeper/shallower slopes below 0.75 and 0.25 M☉ — the single power law is an approximation outside that range' },
    xuvSun: { cite: 'Ribas et al. 2005, ApJ 622, 680 — the Sun\'s 1–1200 Å flux at 1 AU, F(t) = 29.7·t^−1.23 erg cm⁻² s⁻¹ (t in Gyr), today 4.64', verified: 'search',
        evidence: 'the fit F(t) = 29.7 t^-1.23 erg s^-1 cm^-2 (t in Gyr, 1-1200 A) and the adopted present-day 4.64 erg cm^-2 s^-1 quoted in search results from papers citing Ribas et al. 2005; 29.7/4.64 = 6.4 matches the normalised form 6.40 t^-1.23 in a 2006 MNRAS letter. The original paper was not read' },
    xuvSaturation: { cite: 'saturated activity L_X/L_bol ≈ 10⁻³ for fast rotators (Jackson et al. 2012; Pizzolato et al. 2003) — applied here to the whole XUV band', verified: 'search',
        evidence: 'search results citing Jackson et al. 2012 give a constant L_X/L_bol ~ 1e-3 for Ro < 0.1, and a solar-mass model using 10^(-3.2 +/- 0.3) from Pizzolato et al. 2003; applying the X-ray ratio to the whole 1-1200 A band is this model\'s own choice' },
    xuvSatMass: { cite: 'Johnstone, Bartel & Güdel 2021 (A&A 649, A96), Fig. 10: the age a MEDIUM (median) rotator leaves X-ray saturation, 0.1–0.6 M☉; log-log from 0.6 M☉ to the Sun\'s solved t_sat; above 1 M☉ the old M^−1.4 (from memory)', verified: true,
        evidence: 'digitised 2026-12-11 from the green (medium-rotator) curve of Fig. 10 in the arXiv preprint (2009.07695, page 13, rendered at 200 dpi; axis ticks located in pixels, log axis below 1000 Myr and linear above as the caption says): 4480 Myr at 0.1, 1120 at 0.35, 505 at 0.5, 305 at 0.6 Msun. The paper\'s own 1 Msun median is 23 Myr; ours is solved from today\'s solar flux (59 Myr) and kept, so the join between 0.6 and 1 Msun is this model\'s. Slow/fast rotators span ~0.3–2x the median at 0.35 Msun and are not modelled' },
};

// ── THE STAR'S XUV (1–1200 Å) — what drives a planet's water to space ──────
// L_XUV = XUV_SAT·L_bol while the star is saturated, then the Sun's measured
// slope L_XUV ∝ t^−1.23 (Ribas 2005). The SUN's saturation time is NOT typed:
// it is SOLVED so the curve passes through today's measured 4.64 erg cm⁻² s⁻¹
// at 1 AU (`XUV_SUN_TSAT_GYR`, ~60 Myr). Below the Sun, t_sat follows
// Johnstone et al. 2021's Fig. 10 MEDIUM-rotator curve (`XUV_SAT_ANCHORS`,
// digitised: ~4.5 Gyr at 0.1 M☉, ~1.1 Gyr at 0.35 M☉, 0.3 Gyr at 0.6 M☉) by
// log-log interpolation, then log-log from 0.6 M☉ to the Sun; below 0.1 M☉
// (the figure's edge) it is HELD; above 1 M☉ it keeps the old M^−1.4 (from
// memory). The single M^−1.4 law it replaced gave ~0.26 Gyr at 0.35 M☉,
// four times short (the gate's negative control).
export const XUV = { sat: 1e-3, slope: 1.23, sunNowErgCm2s: 4.64, satMassExp: 1.4 };
/** medium-rotator saturation times (Gyr), increasing mass — Johnstone et al. 2021 Fig. 10, digitised */
export const XUV_SAT_ANCHORS = Object.freeze([
    [0.10, 4.48], [0.12, 3.93], [0.15, 2.73], [0.20, 2.04], [0.25, 1.70], [0.30, 1.47],
    [0.35, 1.12], [0.40, 0.83], [0.45, 0.64], [0.50, 0.505], [0.60, 0.305],
].map(([massSun, tSatGyr]) => Object.freeze({ massSun, tSatGyr })));
const L_SUN_W = 3.828e26, AU_M = 1.495978707e11;
/** today's solar XUV over today's solar luminosity */
export const XUV_SUN_RATIO_NOW = XUV.sunNowErgCm2s * 1e-3 * 4 * Math.PI * AU_M * AU_M / L_SUN_W;
export const XUV_SUN_TSAT_GYR = (() => {
    const sun = luminosityHistory({ massSun: 1, luminosityNow: 1, ageNowGyr: SUN_AGE_GYR });
    // XUV.sat · L(ts) · (t☉/ts)^−slope = ratio_now · 1, monotone in ts: bisect
    const f = ts => XUV.sat * sun.at(ts).L * (SUN_AGE_GYR / ts) ** -XUV.slope - XUV_SUN_RATIO_NOW;
    let lo = 1e-3, hi = 1;
    for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (f(m) < 0) lo = m; else hi = m; }
    return Math.sqrt(lo * hi);
})();
/** the law this replaced — one power law from the Sun (kept as the gate's negative control) */
export function xuvSaturationGyrPowerLaw(massSun) { return XUV_SUN_TSAT_GYR * Math.max(massSun, 0.08) ** -XUV.satMassExp; }
/** how long this star stays saturated (Gyr) */
export function xuvSaturationGyr(massSun) {
    const m = Number.isFinite(massSun) ? massSun : 1;
    if (m >= 1) return xuvSaturationGyrPowerLaw(m);
    const pts = [...XUV_SAT_ANCHORS, { massSun: 1, tSatGyr: XUV_SUN_TSAT_GYR }];
    if (m <= pts[0].massSun) return pts[0].tSatGyr;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (m <= b.massSun) {
            const f = Math.log(m / a.massSun) / Math.log(b.massSun / a.massSun);
            return Math.exp(Math.log(a.tSatGyr) + f * Math.log(b.tSatGyr / a.tSatGyr));
        }
    }
    return XUV_SUN_TSAT_GYR;
}

/**
 * A star's XUV through time, on its own luminosity track. Returns
 * { ratioAt(ageGyr) → L_XUV/L_bol (null past the main sequence), tSatGyr }.
 * The planet's XUV flux is then S(t) × 1361 W m⁻² × ratioAt(t).
 */
export function xuvHistory({ massSun = 1, luminosityNow = 1, ageNowGyr = SUN_AGE_GYR }) {
    const lum = luminosityHistory({ massSun, luminosityNow, ageNowGyr });
    const tSat = xuvSaturationGyr(massSun);
    const Lsat = lum.at(tSat).L;
    const ratioAt = ageGyr => {
        const t = Math.max(ageGyr, 1e-4);
        const a = lum.at(t);
        if (a.L == null) return null;
        if (t <= tSat || !(Lsat > 0)) return XUV.sat;
        return XUV.sat * Lsat * (t / tSat) ** -XUV.slope / a.L;
    };
    return { ratioAt, tSatGyr: tSat };
}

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
