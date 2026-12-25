/**
 * chicxulub/sea-air.js — where the sea, the hot rock and the air meet. PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * Three small pieces of physics the stage and the page read; nothing here is
 * fitted, and every assumed number says so (`verified: false`).
 *
 * 1. THE SEA ON THE MELT. When the sea comes back over the crater's floor
 *    (scene-model.js `seaTimeline`) it lands on impact melt. The heat that
 *    crosses a cooled crust into the water is the classical cooling
 *    half-space: with the surface held at the boiling point,
 *        q(t) = k ΔT / √(π κ t),      ∫q dt = 2 k ΔT √(t / π κ)
 *    (exact; gated against a finite-difference column). A convecting melt
 *    under a thin crust gives MORE — this is the crusted-floor lower bound.
 *    Per square metre the heat drawn in the hours the basin takes to fill
 *    boils only a FILM of water (centimetres), so deep water just warms:
 *    steam rises only where the water is still a thin sheet — the floor the
 *    inflow has crossed but the rising pool has not yet covered. The melt
 *    is taken to line the floor inside the peak ring (`meltShare` of the
 *    basin's area: assumed). The sheet is taken to cover the floor in the
 *    time its front needs to cross the basin (seaTimeline's own speed).
 *
 * 2. HOW HIGH THE STEAM RISES. A buoyant plume in stably stratified air
 *    tops out at z = c · F^¼ · N^-¾ (Morton, Taylor & Turner 1956), with
 *    F = g P / (π ρ c_p T) the buoyancy flux of a heat source P. The
 *    coefficient (5 for the top) and N are from memory (`verified: false`);
 *    Wilson et al.'s volcanic-column fit 8.2 P^¼ (also recalled) is the
 *    independent check in the gate. Above ~30 km neither law was ever
 *    calibrated; the height is capped there and flagged.
 *
 * 3. THE SEA UNDER THE GLOWING SKY. The re-entry pulse (glow.js) is thermal
 *    infrared, which water absorbs in its top fraction of a millimetre: the
 *    energy goes into boiling the skin, not warming the sea. With HALF the
 *    pulse radiated downward, all of it reaching the surface (no shading by
 *    the air, the steam or earlier spherules — so an UPPER bound), the depth
 *    boiled off is fluence / (ρ (c ΔT + L)).
 *
 * 4. THE SKY UNDER THE DUST, at one place: the dust model's optical depth
 *    once the debris front has passed overhead (atmosphere.js `veilState`'s
 *    own numbers), so the local sky and the veil seen from space are one
 *    statement. The ramp while the front passes is the spread between the
 *    30° and 60° launches' landing distances — display-smoothed.
 */

import { G0 } from './impact-model.js';
import { AIR } from './atmosphere.js';
import { MEAN_COS_ZENITH } from './impact-model.js';
import { reentryPulse } from './glow.js';
import { seaTimeline } from './scene-model.js';

/** Sea water (the climate box's own density and heat capacity) and its boiling. */
export const WATER = Object.freeze({
    density: 1025, heatCapacity: 3990,     // kg m⁻³, J kg⁻¹ K⁻¹ — impact-model.js OCEAN_W_YR_PER_M's values
    latentJkg: 2.257e6,                    // at 100 °C, 1 atm
    boilK: 373.15,
    seaK: 300,                             // a warm Cretaceous Gulf (assumed)
    verified: false,
});
/** J per kg of sea water taken from the sea's temperature to steam. */
export const STEAM_J_KG = WATER.heatCapacity * (WATER.boilK - WATER.seaK) + WATER.latentJkg;

/** The crusted melt the sea lands on (all recalled or assumed). */
export const QUENCH = Object.freeze({
    verified: false,
    conductivity: 2.0,        // W m⁻¹ K⁻¹, solid silicate crust
    density: 2600, heatCapacity: 1100,
    meltK: 1700,              // the melt sheet near its liquidus when the sea returns (assumed)
    meltShare: null,          // derived per impact: the floor inside the peak ring ÷ the basin
    filmM: 1,                 // a patch stops steaming once the pool stands this deep over it (≈ the film the heat can boil)
});
export const KAPPA = QUENCH.conductivity / (QUENCH.density * QUENCH.heatCapacity);
const DT = QUENCH.meltK - WATER.boilK;

/** Heat flux into the water (W/m²) t seconds after a patch is wetted. */
export function quenchFluxWm2(tS, { dT = DT, k = QUENCH.conductivity, kappa = KAPPA } = {}) {
    return tS > 0 ? k * dT / Math.sqrt(Math.PI * kappa * tS) : 0;
}
/** Heat drawn per m² in the first t seconds (J/m²): the exact integral of the flux. */
export function quenchHeatJm2(tS, { dT = DT, k = QUENCH.conductivity, kappa = KAPPA } = {}) {
    return tS > 0 ? 2 * k * dT * Math.sqrt(tS / (Math.PI * kappa)) : 0;
}
/** The same heat from an explicit finite-difference column (the gate's independent check). */
export function quenchHeatNumeric(tS, { dT = DT, k = QUENCH.conductivity, kappa = KAPPA, n = 400 } = {}) {
    const L = 8 * Math.sqrt(kappa * tS), dz = L / n, dt = 0.4 * dz * dz / kappa, steps = Math.ceil(tS / dt), h = tS / steps;
    let T = new Float64Array(n + 1).fill(dT), U = new Float64Array(n + 1); T[0] = 0;
    let J = 0;
    for (let s = 0; s < steps; s++) {
        // flux at the surface from the half-cell gradient, second order
        const q0 = k * (-3 * T[0] + 4 * T[1] - T[2]) / (2 * dz);
        U[0] = 0; U[n] = dT;
        for (let i = 1; i < n; i++) U[i] = T[i] + kappa * h * (T[i - 1] - 2 * T[i] + T[i + 1]) / (dz * dz);
        const q1 = k * (-3 * U[0] + 4 * U[1] - U[2]) / (2 * dz);
        if (s > 0) J += 0.5 * (q0 + q1) * h;
        else J += quenchHeatJm2(h, { dT, k, kappa });      // the first step holds the integrable singularity: take it in closed form
        [T, U] = [U, T];
    }
    return J;
}
/** Depth of sea water (m) that J/m² can take from the sea's temperature to steam. */
export function boiledDepthM(jM2) { return jM2 / (WATER.density * STEAM_J_KG); }

// ── the steam plume ─────────────────────────────────────────────────────────
export const PLUME_RISE = Object.freeze({
    verified: false,
    topCoeff: 5.0,            // z_top = 5.0 F^¼ N^-¾ (MTT 1956 / Briggs), recalled
    N: 0.012,                 // s⁻¹, a mean buoyancy frequency for the lower atmosphere, recalled
    airK: 288, cpAir: 1005,
    wilsonCoeff: 8.2,         // H = 8.2 P^¼ (m, W): Wilson et al. 1978, recalled — the gate's check, not used
    capM: 30e3,               // neither law is calibrated above about here
});
/** Buoyancy flux (m⁴ s⁻³) of a heat source of P watts at the surface. */
export function buoyancyFlux(powerW) { return G0 * powerW / (Math.PI * AIR.rho0 * PLUME_RISE.cpAir * PLUME_RISE.airK); }
/** Top of a buoyant plume (m) fed by P watts; `capped` when the law has left its range. */
export function plumeTop(powerW, { N = PLUME_RISE.N } = {}) {
    if (!(powerW > 0)) return { topM: 0, rawM: 0, capped: false };
    const rawM = PLUME_RISE.topCoeff * buoyancyFlux(powerW) ** 0.25 * N ** -0.75;
    return { topM: Math.min(rawM, PLUME_RISE.capM), rawM, capped: rawM > PLUME_RISE.capM };
}

const STEAM_CACHE = new WeakMap();
/**
 * The steam over the crater through the hours the sea takes to fill it.
 * `at(t)` → { powerW, steamKgS, areaKm2, topM, capped, wetS } ; totals and the
 * peak beside it. Before the inflow and after the floor is under the pool
 * everything is 0.
 */
export function steamHistory(tl) {
    if (STEAM_CACHE.has(tl)) return STEAM_CACHE.get(tl);
    const sea = seaTimeline(tl), hyp = sea.hypsometry;
    const basinKm2 = Math.PI * tl.finalRadiusKm ** 2;
    const meltShare = Math.min(1, (tl.peakRingRadiusKm / tl.finalRadiusKm) ** 2);
    const crossS = sea.sheetKms > 0 ? 2 * tl.finalRadiusKm / sea.sheetKms : Infinity;
    const t0 = sea.inflowS;
    const ok = Number.isFinite(t0) && Number.isFinite(crossS);
    /** floor the sheet has crossed (share 0–1) and floor the pool has not yet covered (km²). */
    const crossed = (t) => Math.max(0, Math.min(1, (t - t0) / crossS));
    const uncovered = (t) => { const h = sea.levelAt(t); return h === null ? basinKm2 : Math.max(0, basinKm2 - hyp.area(h + QUENCH.filmM / 1000)); };
    function at(t) {
        if (!ok || !(t > t0)) return { powerW: 0, steamKgS: 0, areaKm2: 0, radiusKm: 0, topM: 0, capped: false, wetS: 0 };
        // the floor is wetted evenly over the crossing time: average the flux over the wetting ages present
        const c = crossed(t), age1 = t - t0, age0 = Math.max(0, age1 - crossS);
        // mean of q over ages [age0, age1] = (H(age1) − H(age0)) / (age1 − age0), H the cumulative heat
        const qMean = (quenchHeatJm2(age1) - quenchHeatJm2(age0)) / (age1 - age0);
        const areaKm2 = meltShare * c * uncovered(t);
        const powerW = qMean * areaKm2 * 1e6, top = plumeTop(powerW);
        return { powerW, steamKgS: powerW / STEAM_J_KG, areaKm2, radiusKm: Math.sqrt(areaKm2 / Math.PI), topM: top.topM, capped: top.capped, wetS: age1 };
    }
    let totalJ = 0, peak = { t: t0, powerW: 0 }, endS = t0;
    if (ok) {
        // log-spaced in the time since the inflow began: the flux falls as t^-½
        const tEnd = Number.isFinite(sea.fullS) ? sea.fullS : t0 + 86400;
        let prevT = t0, prevP = 0;
        for (let i = 1; i <= 600; i++) {
            const t = t0 + (tEnd - t0) * (i / 600) ** 3, p = at(t).powerW;
            totalJ += 0.5 * (p + prevP) * (t - prevT);
            if (p > peak.powerW) peak = { t, powerW: p };
            if (p > 0) endS = t;
            prevT = t; prevP = p;
        }
    }
    const out = {
        ok, startS: t0, endS, crossS, meltShare, basinKm2, at,
        totalJ, totalSteamKg: totalJ / STEAM_J_KG, peak: { ...peak, ...(ok ? at(peak.t) : {}) },
        /** heat drawn per m² over the whole filling, and the film of sea that boils (m) */
        perM2J: ok ? quenchHeatJm2(endS - t0) : 0, filmBoiledM: ok ? boiledDepthM(quenchHeatJm2(endS - t0)) : 0,
        /** a kilometre of water over the same floor warms by this much instead (K) */
        poolWarmingK: ok ? quenchHeatJm2(endS - t0) / (WATER.density * WATER.heatCapacity * 1000) : 0,
    };
    STEAM_CACHE.set(tl, out);
    return out;
}
/** Display stretch of the steam's power, 0–1 (log: 10¹² W faint, 10¹⁵ W full). */
export const STEAM_SHOW = Object.freeze({ loW: 1e12, hiW: 1e15 });
export function steamShow(powerW) { return powerW > STEAM_SHOW.loW ? Math.min(1, Math.log(powerW / STEAM_SHOW.loW) / Math.log(STEAM_SHOW.hiW / STEAM_SHOW.loW)) : 0; }

// ── the sea under the glowing sky ───────────────────────────────────────────
export const SKIN = Object.freeze({ verified: false, downShare: 0.5 });
/** Sea boiled off by the re-entry pulse at distance rKm (an upper bound): { jM2, boiledMm, durationS } or null. */
export function seaSkinBoil(rKm) {
    const p = reentryPulse(rKm);
    if (!p) return null;
    const jM2 = SKIN.downShare * p.jM2;
    return { jM2, boiledMm: 1000 * boiledDepthM(jM2), durationS: p.durationS, peakWm2: SKIN.downShare * p.peakWm2 };
}

// ── the sky under the dust, at one place ────────────────────────────────────
export const UNDER = Object.freeze({ rampShare: 0.25 });
/**
 * Sunlight left at the ground `atKm` from the crater at time t under the dust
 * model `dm` (dustModel / runColumn / runZonal: anything with tauAt), once the
 * debris front (`frontKm`, scene-model.js frontsAt(t).debris.km) has passed.
 */
export function underVeil(dm, t, frontKm, atKm = 0) {
    if (!(t > 0)) return { tau: 0, light: 1, covered: 0 };
    const lead = Math.max(atKm, 50) * UNDER.rampShare;
    const x = (frontKm - atKm) / lead, covered = x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
    const tau = dm.tauAt(t) * covered;
    return { tau, light: Math.exp(-tau / MEAN_COS_ZENITH), covered };
}
