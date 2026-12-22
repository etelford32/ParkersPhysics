/**
 * mercury/solar-wind.js — the solar wind as it arrives at Mercury. PURE.
 * Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The wind is specified the way it is measured — at 1 AU — and carried in to
 * Mercury's distance by the steady radial-expansion laws:
 *   • density n ∝ r⁻² (mass flux conserved, speed constant inside 1 AU);
 *   • speed held constant (the wind has finished accelerating by ~0.1 AU);
 *   • the field as a PARKER SPIRAL: B_r ∝ r⁻², B_φ = −B_r·Ω☉ r / v, so the
 *     spiral angle at Mercury is atan(Ω☉ r / v) ≈ 20° against Earth's 45°,
 *     and |B| at 0.31–0.47 AU is 3–7 × the 1 AU value;
 *   • the out-of-ecliptic component B_z (the one that sets reconnection) is
 *     transverse, so it scales as r⁻¹ like B_φ;
 *   • proton temperature T ∝ r^(−TEMP_EXPONENT) — an empirical fit (Helios),
 *     from memory, verified: false.
 * At 0.307 AU a quiet 1 AU wind of 7 cm⁻³ arrives at ~74 cm⁻³: an ordinary
 * day at Mercury is a compression an Earth-orbiting satellite sees only in a
 * storm. That is the whole reason Mercury's magnetosphere is so small.
 *
 * Alpha particles ride along at `alphaFraction` of the protons by number —
 * they carry 4× the mass per particle and, for sputtering, roughly ten times
 * the yield. Heavier minor ions (O⁶⁺, Fe¹⁰⁺…) are NOT modelled; their
 * potential sputtering of insulators can be large and the page says so.
 *
 * THE LIVE OPTION IS A SAMPLE, NOT MERCURY'S WIND. The L1 monitors sit on the
 * Sun–Earth line; Mercury is usually tens of degrees of heliolongitude away,
 * so its stream structure is different and arrives at a different time.
 * `fromL1` scales the measured numbers honestly and `liveCaveat` states the
 * angular separation; the page prints it.
 */

import { AU_KM, DEG } from './orbit.js';

export const M_P_KG = 1.67262192e-27;
export const MU0 = 4e-7 * Math.PI;
export const K_B = 1.380649e-23;
export const OMEGA_SUN_RAD_S = 2 * Math.PI / (25.38 * 86400);   // sidereal (Carrington)

export const SCALING = Object.freeze({
    tempExponent: 0.74,
    verified: false,
    source: 'Helios proton temperature fall-off T ∝ r^−0.7…0.8 (Totten et al. 1995 class) — from memory',
});

/** 1 AU presets. Representative numbers, disclosed as such on the page. */
export const PRESETS = Object.freeze({
    slow: Object.freeze({ label: 'Slow wind', n1: 7, v: 380, B1: 5, bz1: 0, tK1: 5e4, alphaFraction: 0.04,
        note: 'A typical slow-wind day at 1 AU.' }),
    fast: Object.freeze({ label: 'Fast stream', n1: 3, v: 700, B1: 5, bz1: 0, tK1: 2.5e5, alphaFraction: 0.045,
        note: 'A high-speed stream from a coronal hole: thin, fast and hot.' }),
    north: Object.freeze({ label: 'Northward IMF', n1: 7, v: 400, B1: 6, bz1: 5, tK1: 6e4, alphaFraction: 0.04,
        note: 'The field tipped north: reconnection at the nose stalls.' }),
    south: Object.freeze({ label: 'Southward IMF', n1: 7, v: 400, B1: 6, bz1: -5, tK1: 6e4, alphaFraction: 0.04,
        note: 'The field tipped south: the cusps open wide.' }),
    icme: Object.freeze({ label: 'CME strike', n1: 30, v: 750, B1: 25, bz1: -20, tK1: 1e5, alphaFraction: 0.08,
        note: 'An interplanetary CME at 1 AU: dense, fast, a strong southward field — alpha-rich.' }),
});

/**
 * The wind at heliocentric distance r (AU) from its 1 AU description.
 * @returns n (cm⁻³), v (km/s), B components in the local spiral frame (nT),
 *          pressure, Mach numbers, fluxes.
 */
export function windAt(rAU, w) {
    const { n1, v, B1, bz1 = 0, tK1 = 5e4, alphaFraction = 0.04 } = w;
    const n = n1 / (rAU * rAU);
    // Split the 1 AU field into its in-ecliptic spiral part and B_z.
    const bz1c = Math.max(-B1, Math.min(B1, bz1));
    const bInPlane1 = Math.sqrt(Math.max(0, B1 * B1 - bz1c * bz1c));
    const tan1 = OMEGA_SUN_RAD_S * AU_KM / v;            // tan ψ at 1 AU
    const br1 = bInPlane1 / Math.sqrt(1 + tan1 * tan1);
    const br = br1 / (rAU * rAU);
    const tanPsi = OMEGA_SUN_RAD_S * rAU * AU_KM / v;
    const bphi = br * tanPsi;
    const bz = bz1c / rAU;
    const B = Math.sqrt(br * br + bphi * bphi + bz * bz);
    const tK = tK1 * Math.pow(rAU, -SCALING.tempExponent);
    const nM3 = n * 1e6, vMs = v * 1e3;
    const rho = nM3 * M_P_KG * (1 + 4 * alphaFraction);
    const pdynNPa = rho * vMs * vMs * 1e9;
    const bT = B * 1e-9;
    const vA = bT / Math.sqrt(MU0 * rho) / 1e3;                                   // km/s
    const cs = Math.sqrt(2 * (5 / 3) * K_B * tK / (M_P_KG * (1 + 4 * alphaFraction))) / 1e3;   // p+e
    const vms = Math.sqrt(vA * vA + cs * cs);
    return {
        rAU, n, v, tK, alphaFraction,
        Br: br, Bphi: bphi, Bz: bz, B,
        spiralDeg: Math.atan(tanPsi) / DEG,
        pdynNPa,
        pMagNPa: bT * bT / (2 * MU0) * 1e9,
        vA, cs, MA: v / vA, Ms: v / cs, Mms: v / vms,
        protonFluxCm2s: n * v * 1e5,
        alphaFluxCm2s: alphaFraction * n * v * 1e5,
        protonEnergyEv: 0.5 * M_P_KG * vMs * vMs / 1.602176634e-19,
        // Solar-wind electric field −v×B: the dawn–dusk part is v·B_z
        eyMvM: v * Math.abs(bz) * 1e-3,
    };
}

/** Scale an L1 sample (density cm⁻³, speed km/s, Bt nT, Bz nT, T K) to r. */
export function fromL1(sample, rAU, earthAU = 1) {
    const s = earthAU;   // the sample is at (1 AU × earthAU); bring it to 1 AU first
    const one = {
        n1: sample.density * s * s,
        v: sample.speed,
        B1: sample.bt * s * s,          // dominated by B_r near 1 AU: approximate as r⁻²…
        bz1: sample.bz * s,             // …and the transverse part as r⁻¹
        tK1: sample.tempK * Math.pow(s, SCALING.tempExponent),
        alphaFraction: 0.04,
    };
    one.B1 = Math.max(one.B1, Math.abs(one.bz1));
    return { oneAU: one, at: windAt(rAU, one) };
}

/** The sentence the page prints beside a live wind. */
export function liveCaveat(separationDeg) {
    const s = Math.abs(separationDeg);
    if (s < 15) return `Mercury is ${s.toFixed(0)}° from the Sun–Earth line — close enough that the L1 wind is a fair sample of what reaches it, give or take a day.`;
    return `Mercury is ${s.toFixed(0)}° of heliolongitude from the Sun–Earth line, so the L1 wind is a sample of the heliosphere, not Mercury’s own wind — streams and CMEs reach it at other times, or miss it.`;
}
