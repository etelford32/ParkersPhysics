// js/exoplanet/accretion.js — F1: the giant impacts that build a rocky planet, with physics (PURE).
//
// formation.js decides WHEN the giant impacts happen (assembly ∝ orbital
// period) and how big each impactor is as a share of the final planet. This
// kernel turns each one into an impact with numbers:
//
//   * the two bodies: the target is the planet as assembled by then
//     (formation.js `massFraction`), the impactor its share; radii by the
//     page's rocky law R ∝ M^(1/3.7) about the planet's own radius;
//   * the speed: v_imp² = v_esc² + v∞², v_esc the MUTUAL escape speed and v∞
//     the embryos' random speed, e·v_Kepler with e drawn about `E_RANDOM`
//     (assumed) — at 1 AU that is ~1 km/s against ~10 km/s of escape speed,
//     so giant impacts arrive just above escape speed (as in N-body runs);
//   * the angle: P(θ) ∝ sin 2θ (Shoemaker; a mean of 45°);
//   * the energy: ½·μ·v_imp² in the centre-of-mass frame (μ the reduced mass);
//   * the melt: a share `HEAT_SHARE` (assumed) of it heats the mantle from
//     cold to melting and melts it, giving a melt FRACTION of the planet and
//     the depth of the magma ocean that makes (a shell from the surface down);
//   * the atmosphere a single impact blows off by ground motion, as a share
//     of what was there: Schlichting, Sari & Yalinewich 2015's fit in
//     x = v_imp·m_i/(v_esc·M) (coefficients recalled — `verified: false`);
//   * the WATER each impactor brings: material formed beyond the snow line
//     is wet (`W_OUTER`), inside it nearly dry (`W_INNER`). The planet's own
//     material has the water of WHERE IT FORMED (migration.js decides that);
//     each impactor comes from beyond the snow line with probability
//     `P_OUTER` (assumed). So the starting water is an OUTPUT, and a range:
//     one wet impactor can bring tens of oceans to a planet that formed dry
//     (`waterRange` runs the seeds and gives the spread).
//
// Every coefficient is from memory and `verified: false`; the page labels
// the whole opening act "modelled (schematic)". Gates:
// `node tests/exoplanet-accretion.mjs` (energy and mass closed per impact,
// the Moon-forming impact inside 10³¹–10³² J, the sin 2θ draw against a
// uniform-angle control).

import { G, M_EARTH_KG, R_EARTH_M } from './model.js';
import { rng } from './geology.js';

export const E_RANDOM = 0.03;        // embryos' typical eccentricity → v∞ = e·v_K (assumed)
export const HEAT_SHARE = 0.3;       // share of the impact energy that heats the mantle (assumed)
export const MANTLE = Object.freeze({ cp: 1200, dT: 1500, latent: 4e5, mantleShare: 0.67, rho: 4000 });
export const W_INNER = 5e-4;         // water mass fraction of rock formed inside the snow line (assumed)
export const W_OUTER = 0.1;          // ... beyond it (carbonaceous-chondrite-like; assumed)
export const P_OUTER = 0.15;         // chance a giant impactor came from beyond the snow line (assumed)
export const SURFACE_WATER_SHARE = 0.5; // share of the delivered water that ends at the surface (the rest in the mantle; assumed)
export const SNOW_LINE_AU_SUN = 2.7; // the snow line for the Sun's luminosity, ∝ √L (Hayashi 1981; recalled)
const AU = 1.495978707e11, M_SUN = 1.98892e30, OCEAN_KG = 1.4e21;
export const SOURCES = [
    { what: 'giant impacts arrive just above the mutual escape speed (v∞ ≈ e·v_K, e ~ 0.03)', verified: false },
    { what: 'impact angles P ∝ sin 2θ', ref: 'Shoemaker 1962', verified: false },
    { what: '30 % of the impact energy heats the mantle; cp 1200, ΔT 1500 K, L 4×10⁵ J/kg', verified: false },
    { what: 'atmosphere loss by ground motion: 0.4x + 1.4x² − 0.8x³, x = v_imp m/(v_esc M)', ref: 'Schlichting, Sari & Yalinewich 2015, Icarus 247, 81', verified: 'search',
      evidence: 'search results 2026-12-11 quote the arXiv 1406.6435 abstract: X_loss ≈ 0.4x + 1.4x² − 0.8x³ for an ISOTHERMAL atmosphere (0.4x + 1.8x² − 1.2x³ adiabatic), x = v_imp·m/(v_esc·M) — the isothermal form is the one used' },
    { what: 'water: 5×10⁻⁴ inside / 10 % beyond the snow line; 15 % of impactors from beyond; half at the surface', verified: false },
    { what: 'snow line 2.7 AU × √(L/L☉)', ref: 'Hayashi 1981', verified: 'search',
      evidence: 'search results 2026-12-11 quote a_ice = 2.7 (L*/L☉)^½ AU attributed to Hayashi 1981 (the 170 K line of an optically thin disk); later disk models put it nearer 1–2 AU for the Sun, which this simple law does not capture' },
];

/** The snow line (AU) for a star of luminosity L (L☉). */
export function snowLineAU(luminositySun) { return SNOW_LINE_AU_SUN * Math.sqrt(Math.max(luminositySun, 0)); }

/** Mutual escape speed (m/s) of two bodies of masses m1, m2 (kg) and radii r1, r2 (m). */
export function mutualEscape(m1, m2, r1, r2) { return Math.sqrt(2 * G * (m1 + m2) / (r1 + r2)); }

/** Impact energy (J) in the centre-of-mass frame. */
export function impactEnergy(mTarget, mImpactor, vImp) {
    const mu = mTarget * mImpactor / (mTarget + mImpactor);
    return 0.5 * mu * vImp * vImp;
}

/** Melt fraction (0–1) of the merged body from an energy E (J). */
export function meltFraction(E, mTotal) {
    const perKg = MANTLE.cp * MANTLE.dT + MANTLE.latent;
    return Math.min(1, HEAT_SHARE * E / (MANTLE.mantleShare * mTotal * perKg));
}

/** Magma-ocean depth (km): the outer shell holding that share of the mantle (uniform density). */
export function magmaDepthKm(melt, radiusM, coreRadiusShare = 0.55) {
    if (!(melt > 0)) return 0;
    const R = radiusM, rc = coreRadiusShare * R;
    const shellVol = melt * (R ** 3 - rc ** 3);
    const r = Math.cbrt(R ** 3 - shellVol);
    return (R - r) / 1000;
}

/** Share of the atmosphere a single impact blows off (Schlichting et al. 2015 fit, recalled). */
export function atmosphereLoss(vImp, vEsc, mImpactor, mTarget) {
    const x = Math.min(1, vImp * mImpactor / (vEsc * mTarget));
    return Math.max(0, Math.min(1, 0.4 * x + 1.4 * x * x - 0.8 * x ** 3));
}

/**
 * The giant impacts with numbers, and the water the planet ends with.
 *   asm:   formation.js assembly (impacts with tMyr and massFraction = impactor / final mass)
 *   planet: { massEarth, radiusEarth, aAU (where it was during assembly), starMassSun, luminositySun }
 *   aFormAU: where the planet's own material formed (migration.js; defaults to aAU)
 */
export function giantImpacts({ asm, planet, aFormAU = null, seed = 1 }) {
    const rand = rng(seed + 3.17);
    const M = planet.massEarth * M_EARTH_KG, R = planet.radiusEarth * R_EARTH_M;
    const radiusOf = m => R * (m / M) ** (1 / 3.7);
    const snow = snowLineAU(planet.luminositySun);
    const aForm = aFormAU ?? planet.aAU;
    const wLocal = aForm >= snow ? W_OUTER : W_INNER;
    const vK = Math.sqrt(G * planet.starMassSun * M_SUN / (planet.aAU * AU));
    let impactorWater = 0, impactorMass = 0;
    const list = (asm.impacts || []).map(im => {
        const mi = im.massFraction * M;
        const mt = Math.max(asm.massFraction(im.tMyr) * M - mi, 0.05 * M);    // the target is what was there BEFORE this impactor
        const ve = mutualEscape(mt, mi, radiusOf(mt), radiusOf(mi));
        const e = E_RANDOM * (0.5 + rand());
        const vInf = e * vK;
        const vImp = Math.hypot(ve, vInf);
        const angleDeg = Math.asin(Math.sqrt(rand())) * 180 / Math.PI;
        const energyJ = impactEnergy(mt, mi, vImp);
        const melt = meltFraction(energyJ, mt + mi);
        const fromOuter = rand() < P_OUTER;
        const w = fromOuter ? W_OUTER : wLocal;
        impactorWater += w * mi; impactorMass += mi;
        return {
            tMyr: im.tMyr, last: !!im.last, impactorEarth: mi / M_EARTH_KG, targetEarth: mt / M_EARTH_KG, massRatio: mi / mt,
            vEscKms: ve / 1000, vInfKms: vInf / 1000, vImpKms: vImp / 1000, angleDeg, energyJ, melt,
            magmaDepthKm: magmaDepthKm(melt, radiusOf(mt + mi)), atmosphereLoss: atmosphereLoss(vImp, ve, mi, mt),
            fromOuter, waterKg: w * mi, contactRadiusP: (radiusOf(mt) + radiusOf(mi)) / R,
        };
    });
    const localWater = wLocal * Math.max(M - impactorMass, 0);
    const totalWaterKg = localWater + impactorWater;
    const area = 4 * Math.PI * R * R;
    const gelM = SURFACE_WATER_SHARE * totalWaterKg / (1000 * area);
    return { list, snowLineAU: snow, aFormAU: aForm, formedWet: aForm >= snow, localWaterKg: localWater, impactorWaterKg: impactorWater, totalWaterKg, oceans: totalWaterKg / OCEAN_KG, gelM };
}

/** The spread of the delivered surface water over `n` seeds (the assembly's own draw included). */
export function waterRange({ assemblyOf, planet, aFormAU = null, n = 200, seed0 = 1 }) {
    const gels = [];
    for (let s = 0; s < n; s++) {
        const sd = seed0 + s * 7.31;
        gels.push(giantImpacts({ asm: assemblyOf(sd), planet, aFormAU, seed: sd }).gelM);
    }
    gels.sort((a, b) => a - b);
    const q = f => gels[Math.min(n - 1, Math.max(0, Math.round(f * (n - 1))))];
    return { p05: q(0.05), p50: q(0.5), p95: q(0.95), wetShare: gels.filter(g => g > gels[0] * 3).length / n };
}
