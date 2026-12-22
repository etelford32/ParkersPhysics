/**
 * mercury/sputtering.js — what a solar-wind ion does when it hits the ground.
 * PURE: no DOM, no three.js. Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A 1 keV proton or a 4 keV alpha particle stops in the top ~10–50 nm of a
 * silicate grain. On the way it knocks target atoms out of place, and where
 * that collision cascade reaches the surface with more than the binding
 * energy, atoms leave: SPUTTERING. This kernel is the textbook model of it:
 *
 * ── HOW MANY ATOMS PER ION: Sigmund–Bohdansky ─────────────────────────────
 *   Y(E) = 0.042·α(M₂/M₁)·S_n(E)/U_s · [1 − (E_th/E)^⅔]·[1 − E_th/E]²
 *   • S_n is the NUCLEAR stopping cross-section with the ZBL universal
 *     interatomic potential (Ziegler, Biersack & Littmark 1985): reduced
 *     energy ε = 32.53·M₂E/(Z₁Z₂(M₁+M₂)(Z₁^0.23 + Z₂^0.23)) (E in keV) and
 *     s_n(ε) = ln(1 + 1.1383ε)/[2(ε + 0.01321ε^0.21226 + 0.19593ε^0.5)]
 *     below ε = 30, ln ε / 2ε above.
 *   • α(M₂/M₁) is Sigmund's energy-sharing factor in Matsunami's fit.
 *   • The threshold factor and E_th are Bohdansky's (1984) for light ions:
 *     E_th = U_s/(γ(1 − γ)), γ = 4M₁M₂/(M₁+M₂)² the maximum energy transfer.
 * The regolith is one EFFECTIVE target averaged over MESSENGER's surface
 * composition (atom-fraction mean M₂, Z₂). Every coefficient above is FROM
 * MEMORY (`YIELD_MODEL.verified` false) — the gate checks the structure
 * (threshold, the nuclear-stopping maximum, the ε → ∞ limit), not the
 * numbers. WHAT IS KNOWN TO BE WRONG WITH IT: Sigmund's linear-cascade
 * normalisation over-predicts light-ion yields; SDTrimSP-class calculations
 * for 1 keV H⁺ on silicate analogues give ~0.01–0.02 atoms/ion against this
 * formula's ~0.05 (recalled, `REFERENCE_YIELDS`), so absolute sputter rates
 * here are an UPPER estimate by a factor of a few. The page prints both.
 * Potential sputtering by multiply-charged heavy ions, which can dominate on
 * insulators, is NOT modelled.
 *
 * ── WHICH ATOMS: stoichiometric ──────────────────────────────────────────
 * In steady state a multi-component surface sputters in proportion to its
 * composition (the altered layer adjusts until it does), so the sodium
 * yield is Y·x_Na. Sodium is ~2.6 % of surface atoms on MESSENGER's numbers.
 *
 * ── HOW FAST THEY LEAVE: the Thompson distribution ───────────────────────
 *   f(E) dE = 2U·E/(E + U)³ dE      (normalised on 0…∞)
 * with U the surface binding energy of the sputtered atom (~2 eV for Na).
 * Its CDF is E²/(E + U)² — so it can be sampled EXACTLY by inversion,
 * E = U√u/(1 − √u), and the fraction faster than escape is exactly
 * 1 − E_esc²/(E_esc + U)². At Mercury E_esc(Na) = 2.15 eV, so ~70 % of
 * sputtered sodium never comes back: sputtering feeds the TAIL, where the
 * desorbed (≈1200 K) population mostly hops and lands again.
 *
 * ── HOW FAST THE GROUND WEARS AWAY ────────────────────────────────────────
 * Erosion = (ion flux × total yield)/(atom density of the solid). At a cusp
 * that is of order an ångström a year — a metre in ten million years; but
 * gardening by micrometeorites stirs the top centimetres far faster, so the
 * surface is not stripped, it is SPACE-WEATHERED.
 *
 * ── THE OTHER SODIUM SOURCES, FOR SCALE ──────────────────────────────────
 * Photon-stimulated desorption (PSD) and micrometeoroid impact
 * vaporisation (MIV) are computed beside sputtering so the page can say
 * how big a share the solar wind has. PSD is quoted twice — the
 * photon-limited ceiling Φ_UV(r)·σ_PSD·N_Na·cos z (Yakshinskiy & Madey 1999
 * cross-section, a monolayer of 7.5e14 atoms/cm² scaled by the Na fraction)
 * and the SUPPLY-limited rate the exosphere actually shows, ~100× lower,
 * which is the one used; MIV is a disclosed globally-averaged rate.
 * All of their numbers are `SOURCES.verified` false.
 */

import { ESCAPE_V_KMS } from './orbit.js';

export const AMU_KG = 1.66053907e-27;
export const EV_J = 1.602176634e-19;

/** MESSENGER-era surface composition, weight %, normalised in code. */
export const COMPOSITION_WT = Object.freeze({
    O: 42.0, Si: 25.5, Mg: 13.0, Al: 6.5, Ca: 4.5, Na: 2.9, S: 2.3, Fe: 1.2, Ti: 0.4, K: 0.12,
});
export const COMPOSITION_META = Object.freeze({
    verified: false,
    source: 'MESSENGER XRS/GRS surface averages (Nittler 2011; Peplowski 2014; Weider 2015) — rounded, from memory',
});
const ELEMENT = {
    O: [8, 15.999], Si: [14, 28.085], Mg: [12, 24.305], Al: [13, 26.982], Ca: [20, 40.078],
    Na: [11, 22.990], S: [16, 32.06], Fe: [26, 55.845], Ti: [22, 47.867], K: [19, 39.098],
};

/** Atom fractions and the effective target (mean Z, mean M). */
export function effectiveTarget(wt = COMPOSITION_WT) {
    let nTot = 0;
    const moles = {};
    for (const [el, w] of Object.entries(wt)) { moles[el] = w / ELEMENT[el][1]; nTot += moles[el]; }
    const x = {};
    let Z = 0, M = 0;
    for (const el of Object.keys(moles)) {
        x[el] = moles[el] / nTot;
        Z += x[el] * ELEMENT[el][0];
        M += x[el] * ELEMENT[el][1];
    }
    return { x, Z2: Z, M2: M };
}
export const TARGET = effectiveTarget();

export const YIELD_MODEL = Object.freeze({
    UsEv: 4.5,                 // effective surface binding energy of the oxide
    verified: false,
    source: 'Sigmund 1969 + Matsunami 1984 α + Bohdansky 1984 threshold + ZBL stopping — forms and coefficients from memory',
});
export const REFERENCE_YIELDS = Object.freeze([
    Object.freeze({ ion: 'H', energyKeV: 1, yield: [0.01, 0.02] }),
    Object.freeze({ ion: 'He', energyKeV: 4, yield: [0.1, 0.25] }),
]);
export const REFERENCE_META = Object.freeze({
    verified: false,
    source: 'SDTrimSP-class silicate-analogue yields (Szabo et al. 2018; Schaible et al. 2017) — recalled ranges',
});

export const IONS = Object.freeze({
    H: Object.freeze({ Z1: 1, M1: 1.008 }),
    He: Object.freeze({ Z1: 2, M1: 4.0026 }),
});

// ── Nuclear stopping (ZBL universal) ─────────────────────────────────────────
export function reducedEnergy(EkeV, Z1, M1, Z2 = TARGET.Z2, M2 = TARGET.M2) {
    return 32.53 * M2 * EkeV / (Z1 * Z2 * (M1 + M2) * (Math.pow(Z1, 0.23) + Math.pow(Z2, 0.23)));
}
export function reducedNuclearStopping(eps) {
    if (eps > 30) return Math.log(eps) / (2 * eps);
    return Math.log(1 + 1.1383 * eps) / (2 * (eps + 0.01321 * Math.pow(eps, 0.21226) + 0.19593 * Math.sqrt(eps)));
}
/** S_n in eV·Å² (= 10 × eV per 10¹⁵ atoms cm⁻²). */
export function nuclearStoppingEvA2(EkeV, Z1, M1, Z2 = TARGET.Z2, M2 = TARGET.M2) {
    const eps = reducedEnergy(EkeV, Z1, M1, Z2, M2);
    const sn15 = 8.462 * Z1 * Z2 * M1 * reducedNuclearStopping(eps) / ((M1 + M2) * (Math.pow(Z1, 0.23) + Math.pow(Z2, 0.23)));
    return 10 * sn15;
}
export function sigmundAlpha(ratio) {
    return 0.08 + 0.164 * Math.pow(ratio, 0.4) + 0.0145 * Math.pow(ratio, 1.29);
}
export function thresholdEv(M1, M2 = TARGET.M2, Us = YIELD_MODEL.UsEv) {
    const g = 4 * M1 * M2 / ((M1 + M2) ** 2);
    return M1 / M2 <= 0.3 ? Us / (g * (1 - g)) : 8 * Us * Math.pow(M1 / M2, 0.4);
}
/** Total sputtering yield (atoms per ion) at normal incidence. */
export function sputterYield(ion, EkeV, { Us = YIELD_MODEL.UsEv, Z2 = TARGET.Z2, M2 = TARGET.M2 } = {}) {
    const { Z1, M1 } = IONS[ion];
    const Eth = thresholdEv(M1, M2, Us) / 1000;
    if (!(EkeV > Eth)) return 0;
    const sn = nuclearStoppingEvA2(EkeV, Z1, M1, Z2, M2);
    const r = Eth / EkeV;
    return 0.042 * sigmundAlpha(M2 / M1) * sn / Us * (1 - Math.pow(r, 2 / 3)) * (1 - r) * (1 - r);
}
/** The energy an ion of the solar wind arrives with (flow energy, keV). */
export function ionEnergyKeV(ion, vKms) {
    const m = IONS[ion].M1 * AMU_KG;
    return 0.5 * m * (vKms * 1e3) ** 2 / EV_J / 1000;
}

// ── Thompson distribution ────────────────────────────────────────────────────
export const THOMPSON = Object.freeze({
    UNaEv: 2.0,
    verified: false,
    source: 'Na surface binding ~2 eV for sputtering (Killen et al. 2001/2007 modelling) — from memory',
});
export function thompsonPdf(E, U) { return 2 * U * E / Math.pow(E + U, 3); }
export function thompsonCdf(E, U) { return (E * E) / ((E + U) * (E + U)); }
/** Exact inverse-CDF sample; uMax < 1 truncates at a maximum energy. */
export function thompsonSample(u, U) { const s = Math.sqrt(u); return U * s / (1 - s); }
export function escapeEnergyEv(amu, vEscKms = ESCAPE_V_KMS) {
    return 0.5 * amu * AMU_KG * (vEscKms * 1e3) ** 2 / EV_J;
}
/** Fraction of a Thompson population faster than escape (energy criterion). */
export function thompsonEscapeFraction(amu, U, vEscKms = ESCAPE_V_KMS) {
    const Ee = escapeEnergyEv(amu, vEscKms);
    return 1 - thompsonCdf(Ee, U);
}
/** Fraction of a flux-weighted Maxwellian at T faster than escape: (1+λ)e^−λ. */
export function maxwellFluxEscapeFraction(amu, tK, vEscKms = ESCAPE_V_KMS) {
    const lam = escapeEnergyEv(amu, vEscKms) * EV_J / (1.380649e-23 * tK);
    return (1 + lam) * Math.exp(-lam);
}

// ── Source rates and erosion ─────────────────────────────────────────────────
export const SOURCES = Object.freeze({
    uvPhotonFlux1AU: 3.31e14,      // photons cm⁻² s⁻¹ above the PSD threshold, at 1 AU
    psdCrossSectionCm2: 3e-20,     // Yakshinskiy & Madey 1999 (Na on silicate)
    monolayerCm2: 7.5e14,          // surface sites per cm²
    psdSupplyLimitedRef: 1e7,      // Na cm⁻² s⁻¹ at the subsolar point, r = 0.387 AU (supply-limited)
    psdTempK: 1200,
    mivNaFlux: 4e5,                // Na cm⁻² s⁻¹, day-side mean impact vapour (order of magnitude)
    regolithAtomsCm3: 9.0e22,      // ~3 g cm⁻³ at the mean atomic mass
    verified: false,
    source: 'Killen et al. 2004/2007 source-rate modelling inputs — order-of-magnitude, from memory',
});

/**
 * The yield scaled to the recalled reference at its reference energy:
 * Y_ref(E) = Y(E) · Y_refMid / Y(E_ref). The shape stays Sigmund–Bohdansky;
 * only the normalisation moves. For protons it cuts the yield ~3×, for
 * alphas it raises it slightly. Disclosed as a choice on the page.
 */
export function referenceScale(ion) {
    const ref = REFERENCE_YIELDS.find(r => r.ion === ion);
    return (ref.yield[0] + ref.yield[1]) / 2 / sputterYield(ion, ref.energyKeV);
}
export function yieldFor(ion, EkeV, mode = 'reference') {
    const y = sputterYield(ion, EkeV);
    return mode === 'reference' ? y * referenceScale(ion) : y;
}

/**
 * Per-ion-flux sputter numbers for a given wind speed and alpha fraction.
 * Returns yields and, per unit proton flux, the total and sodium sputter
 * fluxes (atoms per incident proton, alphas folded in).
 */
export function sputterPerProton(vKms, alphaFraction = 0.04, mode = 'reference') {
    const EH = ionEnergyKeV('H', vKms), EHe = ionEnergyKeV('He', vKms);
    const YH = yieldFor('H', EH, mode), YHe = yieldFor('He', EHe, mode);
    const total = YH + alphaFraction * YHe;
    return {
        EHkeV: EH, EHekeV: EHe, YH, YHe,
        totalPerProton: total,
        naPerProton: total * TARGET.x.Na,
        alphaShare: alphaFraction * YHe / total,
    };
}

/**
 * Na flux from photon-stimulated desorption (cm⁻² s⁻¹) at cos z and r.
 * TWO NUMBERS ON PURPOSE. The PHOTON-LIMITED rate (every UV photon acting on
 * a surface with its bulk sodium) is ~100× what the observed exosphere needs:
 * PSD empties the outermost grain surfaces faster than sodium diffuses back
 * to them, so the real rate is SUPPLY-limited (Killen et al. 2004 class).
 * The page uses the supply-limited rate and prints the photon-limited one
 * beside it as the ceiling.
 */
export function psdNaFluxPhotonLimited(cosZ, rAU) {
    if (cosZ <= 0) return 0;
    const { uvPhotonFlux1AU, psdCrossSectionCm2, monolayerCm2 } = SOURCES;
    return uvPhotonFlux1AU / (rAU * rAU) * psdCrossSectionCm2 * monolayerCm2 * TARGET.x.Na * cosZ;
}
export function psdNaFlux(cosZ, rAU) {
    if (cosZ <= 0) return 0;
    return SOURCES.psdSupplyLimitedRef * (0.387 / rAU) ** 2 * cosZ;
}
/** Erosion rate (Å per year) from a total sputter flux (atoms cm⁻² s⁻¹). */
export function erosionAngstromPerYear(sputterFluxCm2s) {
    return sputterFluxCm2s * 3.15576e7 / SOURCES.regolithAtomsCm3 * 1e8;
}
