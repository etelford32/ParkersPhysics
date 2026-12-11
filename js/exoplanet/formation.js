// js/exoplanet/formation.js — how the planet was made, and where its water went (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-history.mjs` checks it.
//
// The opening act of the history: a disk of gas and dust around the young
// star, a planet assembled from it, a surface melted by its last giant
// impact, and an ocean that either condenses as the magma freezes or is
// boiled away. Every number here is a SCHEMATIC of results from the planet-
// formation literature — orders of magnitude, written from memory
// (`SOURCES`, verified: false) — and the page labels this whole phase
// "modelled (schematic)". What it gets RIGHT by construction:
//
//   * the gas disk is gone in a few Myr (`DISK.gasMyr`), so a gas giant must
//     have its envelope by then; rocky planets keep growing for tens of Myr
//     by giant impacts, faster closer in (assembly time ∝ the orbital period:
//     ~50 Myr at 1 yr, the Earth–Moon impact's era; under a Myr in TRAPPIST-1);
//   * the magma ocean's fate depends on the starlight at that moment
//     (Hamano, Abe & Genda 2013): below the runaway-greenhouse limit it
//     freezes in a few Myr and the steam rains out as an ocean (TYPE I);
//     above it the steam blanket keeps the surface molten for ~100 Myr while
//     the water escapes to space (TYPE II, Venus's likely history);
//   * water escapes ONLY while the starlight is above the runaway limit (a
//     steam atmosphere reaches high enough to be photolysed), at the ENERGY-
//     LIMITED rate driven by the star's XUV (`escapeRate`):
//         dM_H/dt = ε·π·R³·F_XUV/(G·M) = ε·π·R·F_XUV/g,
//     the hydrogen of the water escaping and its oxygen left behind, so the
//     water lost is 9× that mass; as a global layer that is 9·ε·F_XUV/(4ρ_w·g·R).
//     F_XUV is the star's OWN XUV history (stellar.js `xuvHistory`): saturated
//     early, then fading as t^−1.23 — so most of the loss happens young, and a
//     red dwarf, saturated for Gyr, loses far more (Luger & Barnes 2015).
//     Earth at today's solar XUV: ~0.8 m per Myr. Not modelled, and disclosed:
//     the oxygen's fate (dragged along, or an abiotic O₂ atmosphere), a
//     diffusion limit, and any tidal (Roche-lobe) enhancement.
//
// The water LEDGER (`waterHistory`) is calibrated by default: it finds the
// starting inventory that leaves TODAY's chosen ocean (the reader's world),
// so the present-day planet is the reader's; 'forward' starts from a chosen
// inventory and reports what survives.

import { rng } from './geology.js';

export const DISK = { gasMyr: 3, assemblyMyrAt1yr: 50, assemblyMinMyr: 0.3, assemblyMaxMyr: 150 };
export const MAGMA = { typeIMyr: 4, typeIIMyr: 100, surfaceK: 2400, solidusK: 1400 };
// solarConst is DERIVED from the same L☉ and AU stellar.js anchors the XUV on, so today's 4.64 lands exactly
export const ESCAPE = { efficiency: 0.15, waterPerH: 18.015 / 2.016, rhoWater: 1000, solarConst: 3.828e26 / (4 * Math.PI * 1.495978707e11 ** 2) };
const SEC_PER_MYR = 3.15576e13;
export const DEGASSING = { atSolid: 0.6, tauGyr: 0.5 };
export const SOURCES = {
    disk: { cite: 'protoplanetary gas disks disperse in ~3 Myr (Haisch, Lada & Lada 2001)', verified: 'search',
        evidence: 'search results 2026-12-11: later reviews attribute a mean disk lifetime of ~3 Myr with a large dispersion to Haisch, Lada & Lada 2001 (ApJ 553, 153), and a maximum near 6 Myr; the fraction lost by 3 Myr was not quoted' },
    assembly: { cite: 'terrestrial assembly by giant impacts in ~10–100 Myr at 1 AU (Chambers 2004), scaled ∝ orbital period — a schematic', verified: 'search',
        evidence: 'search results 2026-12-11: simulations and radiometric dating put Earth’s last giant impact ~30–150 Myr after CAIs; in one N-body set 56 % of Earth analogues have it within 50 Myr and 75 % within 100 Myr (arXiv 1511.03663) — the ∝-period scaling to other orbits is ours and unchecked' },
    magma: { cite: 'Hamano, Abe & Genda 2013, Nature 497, 607 — type I ~Myr vs type II ~100 Myr magma oceans', verified: 'search',
        evidence: 'search results 2026-12-11 quote the abstract: type I planets (such as Earth) solidify within several million years and retain most of their water; type II magma oceans last up to ~100 Myr if formed with about an Earth ocean, the split near 0.75 AU for the Sun' },
    escape: { cite: 'energy-limited escape dM/dt = ε·π·R³·F_XUV/(G·M) with ε = 0.15, the form and default efficiency used by Luger & Barnes 2015 (Astrobiology 15, 119) for water loss around M dwarfs', verified: false },
    degassing: { cite: 'most water out of the mantle at solidification, the rest over ~0.5 Gyr — schematic', verified: false },
};

/**
 * The planet's assembly. Returns times in Myr since the star formed.
 *   periodDays, seed, gasGiant
 */
export function assembly({ periodDays, seed = 1, gasGiant = false }) {
    const rand = rng(seed + 9.1);
    const tAsm = gasGiant ? DISK.gasMyr * 0.8
        : Math.min(DISK.assemblyMaxMyr, Math.max(DISK.assemblyMinMyr, DISK.assemblyMyrAt1yr * periodDays / 365.25));
    // A few giant impacts in the last two thirds of assembly, the last at tAsm.
    const impacts = [];
    if (!gasGiant) {
        const nImp = 2 + Math.floor(rand() * 4);
        for (let i = 0; i < nImp - 1; i++) impacts.push({ tMyr: tAsm * (0.3 + 0.65 * rand()), massFraction: 0.02 + 0.1 * rand() });
        impacts.push({ tMyr: tAsm, massFraction: 0.05 + 0.1 * rand(), last: true });
        impacts.sort((a, b) => a.tMyr - b.tMyr);
    }
    return {
        tAssemblyMyr: tAsm, impacts, gasGiant,
        /** fraction of the final mass in place at t (Myr) — 95 % by the last impact */
        massFraction: tMyr => Math.min(1, Math.max(0, 1 - Math.exp(-3 * tMyr / tAsm)) / 0.9502129316),
    };
}

/**
 * The magma ocean after the last giant impact. S(tMyr) is the starlight
 * (× Earth's); runawayS the limit for this star.
 */
export function magmaOcean({ tImpactMyr, S, runawayS }) {
    const sAt = S(tImpactMyr);
    const type = sAt > runawayS ? 'II' : 'I';
    const dur = type === 'I' ? MAGMA.typeIMyr : MAGMA.typeIIMyr;
    return {
        type, startMyr: tImpactMyr, endMyr: tImpactMyr + dur, sAtImpact: sAt,
        /** a schematic surface temperature cooling from the impact to the solidus */
        surfaceK: tMyr => (tMyr < tImpactMyr || tMyr > tImpactMyr + dur) ? null
            : MAGMA.solidusK + (MAGMA.surfaceK - MAGMA.solidusK) * (1 - (tMyr - tImpactMyr) / dur) ** 2,
    };
}

/**
 * Water escape rate (m of global layer per Myr) while above the runaway limit.
 *   S          starlight (× Earth's) at that moment
 *   xuvRatio   the star's L_XUV/L_bol at that moment (stellar.js xuvHistory)
 *   gravity    m/s², radiusEarth (R⊕)
 */
export function escapeRate({ S, runawayS, gravity, radiusEarth, xuvRatio }) {
    if (!(S > runawayS) || !(xuvRatio > 0) || !(gravity > 0) || !(radiusEarth > 0)) return 0;
    const fXuv = S * ESCAPE.solarConst * xuvRatio;                        // W m⁻²
    const R = radiusEarth * 6.371e6;
    // hydrogen mass flux per unit area, then the water it came from, as a layer
    const mPerS = ESCAPE.waterPerH * ESCAPE.efficiency * fXuv / (4 * ESCAPE.rhoWater * gravity * R);
    return mPerS * SEC_PER_MYR;
}

/**
 * The surface water through time on a grid of times (Myr), from the moment the
 * magma ocean freezes. Mode 'calibrated' (default) solves the total inventory
 * so the time `nowMyr` (default: the last) holds `gelNowM`; 'forward' starts from `gelStartM`.
 * Returns { totalM, at: Float64Array (m), lostM, lostBeforeSolidM, mode }.
 */
export function waterHistory({ times, solidMyr, S, runawayS, gravity, radiusEarth = 1, xuvRatio = () => 0, gelNowM = 0, gelStartM = null, mode = 'calibrated', nowMyr = null }) {
    let iNow = times.length - 1;
    if (nowMyr != null) { iNow = 0; for (let i = 0; i < times.length; i++) if (times[i] <= nowMyr) iNow = i; }
    const run = totalM => {
        const at = new Float64Array(times.length);
        let w = 0, lost = 0, prevDeg = 0, lostEarly = 0;
        for (let i = 0; i < times.length; i++) {
            const t = times[i];
            const dt = i ? t - times[i - 1] : 0;
            // degassed share: DEGASSING.atSolid at solidification, → 1 later
            const deg = t < solidMyr ? 0 : 1 - (1 - DEGASSING.atSolid) * Math.exp(-(t - solidMyr) / (DEGASSING.tauGyr * 1000));
            w += totalM * Math.max(0, deg - prevDeg); prevDeg = deg;
            // before solidification the water sits in a steam atmosphere: it
            // escapes there too (that is the type-II magma ocean's fate)
            const rate = escapeRate({ S: S(t), runawayS, gravity, radiusEarth, xuvRatio: xuvRatio(t) });
            if (t < solidMyr && rate > 0 && dt > 0) { const l = Math.min(totalM - lostEarly, rate * dt); lostEarly += l; }
            else if (rate > 0 && dt > 0) { const l = Math.min(w, rate * dt); w -= l; lost += l; }
            at[i] = w;
        }
        // water that escaped as steam never reaches the surface
        if (lostEarly > 0) {
            const share = Math.max(0, 1 - lostEarly / Math.max(totalM, 1e-9));
            for (let i = 0; i < at.length; i++) at[i] *= share;
        }
        return { at, lost, lostEarly, final: at[iNow] };
    };
    if (mode === 'forward') {
        const r = run(Math.max(0, gelStartM ?? gelNowM));
        return { mode, totalM: Math.max(0, gelStartM ?? gelNowM), at: r.at, lostM: r.lost + r.lostEarly, lostBeforeSolidM: r.lostEarly, reachable: true };
    }
    if (!(gelNowM > 0)) { const r = run(0); return { mode, totalM: 0, at: r.at, lostM: 0, lostBeforeSolidM: 0, reachable: true }; }
    // final(total) is monotone non-decreasing; bisect in log space
    let lo = gelNowM, hi = gelNowM;
    for (let i = 0; i < 60 && run(hi).final < gelNowM; i++) hi *= 2;
    const reachable = run(hi).final >= gelNowM * 0.999;
    for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (run(m).final < gelNowM) lo = m; else hi = m; }
    const r = run(hi);
    return { mode, totalM: hi, at: r.at, lostM: r.lost + r.lostEarly, lostBeforeSolidM: r.lostEarly, reachable };
}
