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
import { WINTERS, takesOver, YEAR } from './after.js';
import { MEAN_COS_ZENITH } from './impact-model.js';
import { reentryPulse } from './glow.js';
import { seaTimeline } from './scene-model.js';
import { fallSpeedMs, medianDropMm } from '../weather-derived.js';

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

// ── the rain the steam comes back as ────────────────────────────────────────
/**
 * RAIN-OUT. The steam does not stay up. A plume is a column of air that mixes in the air around it as it rises
 * (Morton, Taylor & Turner 1956: the inflow speed is a fixed share α of the plume's own speed). With the plume's
 * radius b, speed w and buoyancy g′ gathered into Q = b²w, M = b²w², F = b²w g′:
 *       dQ/dz = 2 α √M        dM/dz = F Q / M        dF/dz = −N² Q
 * `plumeColumn` integrates these (the gate holds it to the closed form in still unstratified air, and reads the top
 * it gives against the recalled 5 F^¼ N^-¾). It gives where the plume stops being lighter than its surroundings
 * (the level it spreads out at), how much air it has mixed in by then, and how long the climb took.
 *
 * The water: the steam itself, plus the vapour already in the air mixed in (humid sea air; RH assumed). At the
 * spreading level that air is cold and can hold almost none of it: what it cannot hold condenses. ALL of the
 * condensed water is taken to fall as rain (an upper bound: real storms rain out a third to a half, and nothing is
 * taken off for drops that evaporate on the way down). It falls under the spreading cloud, whose radius grows as a
 * gravity current at its own level, R³ = (3λN/2π)·V·t (Woods & Kienle 1994's law for a steady source, written with
 * the volume V delivered so far; λ recalled), evenly (assumed). The drops' fall speed is EarthView's own law
 * (js/weather-derived.js), so the rain arrives late by the climb plus the fall.
 */
export const RAIN = Object.freeze({
    verified: false,
    alpha: 0.1,               // entrainment coefficient, top-hat profiles (recalled: 0.09–0.13)
    rh: 0.7,                  // relative humidity of the air mixed in (assumed: sea air)
    lapseKm: 6.5, tropoKm: 11, // the air's temperature with height (standard atmosphere shape on PLUME_RISE.airK)
    magnus: Object.freeze({ e0: 611.2, a: 17.62, b: 243.12 }),   // saturation pressure over water, Pa (WMO form, recalled)
    lambda: 0.8,              // umbrella-cloud spreading constant (recalled)
    efficiency: 1,            // share of the condensed water that reaches the ground (upper bound)
});
const RV = 461.5, EPS = 0.622;
/** Air temperature (K) at height z (m). */
export function airTempK(zM) { return PLUME_RISE.airK - RAIN.lapseKm * Math.min(zM / 1000, RAIN.tropoKm); }
/** Saturation vapour pressure (Pa) at T (K). */
export function saturationPa(TK) { const c = TK - 273.15, m = RAIN.magnus; return m.e0 * Math.exp(m.a * c / (m.b + c)); }
/** Water vapour (kg per kg of dry air) that saturated air holds at height z. */
export function saturationMix(zM) { const e = saturationPa(airTempK(zM)), p = AIR.p0 * Math.exp(-zM / AIR.scaleHeightM); return EPS * e / Math.max(1, p - e); }

/** The closed form in still, unstratified air: { b, w, Q } at height z for buoyancy flux F (π-divided). */
export function plumeUniform(F, zM, alpha = RAIN.alpha) {
    const b = 1.2 * alpha * zM, w = (5 / (6 * alpha)) * Math.cbrt(0.9 * alpha * F) / Math.cbrt(zM);
    return { b, w, Q: b * b * w, M: b * b * w * w };
}
/**
 * Integrate the plume up through stratified air. Returns the spreading level (where F = 0), the top (where M = 0),
 * the volume flux there (m³/s, the real one: π b² w), the time the climb to the spreading level takes, and the
 * vapour the mixed-in air carried (kg/s, for relative humidity `rh`).
 */
export function plumeColumn(powerW, { N = PLUME_RISE.N, alpha = RAIN.alpha, rh = RAIN.rh, dz = null } = {}) {
    if (!(powerW > 0)) return null;
    const F0 = buoyancyFlux(powerW);
    const scale = Math.pow(F0, 0.25) * Math.pow(N, -0.75);
    const h = dz ?? scale / 400;
    let z = 20 * h; const u0 = plumeUniform(F0, z, alpha);
    let Q = u0.Q, M = u0.M, F = F0, tRise = 0, vap = 0, nbl = null;
    // the vapour mixed in below the starting height (closed form Q ∝ z^(5/3), taken at the sea surface's humidity)
    vap += AIR.rho0 * Math.PI * Q * rh * saturationMix(0.5 * z);
    const f = (q, m, ff) => [2 * alpha * Math.sqrt(Math.max(m, 0)), m > 0 ? ff * q / m : 0, -N * N * q];
    for (let guard = 0; guard < 200000; guard++) {
        const k1 = f(Q, M, F), k2 = f(Q + 0.5 * h * k1[0], M + 0.5 * h * k1[1], F + 0.5 * h * k1[2]);
        const k3 = f(Q + 0.5 * h * k2[0], M + 0.5 * h * k2[1], F + 0.5 * h * k2[2]), k4 = f(Q + h * k3[0], M + h * k3[1], F + h * k3[2]);
        const dQ = h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]), dM = h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]), dF = h / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
        const Mn = M + dM;
        if (nbl === null) {
            tRise += h * Q / Math.max(M, 1e-30);                    // dz / w, w = M / Q
            vap += AIR.rho0 * Math.PI * dQ * rh * saturationMix(z + 0.5 * h);
            if (F + dF <= 0) { const a = F / (F - (F + dF)); nbl = { zM: z + a * h, Q: Math.PI * (Q + a * dQ), b: (Q + a * dQ) / Math.sqrt(Math.max(M + a * dM, 1e-30)), w: (M + a * dM) / (Q + a * dQ) }; }
        }
        if (!(Mn > 0)) { z += h * M / (M - Mn); break; }
        Q += dQ; M = Mn; F += dF; z += h;
    }
    return { F0, scaleM: scale, topM: z, topCoeff: z / scale, nblM: nbl.zM, nblCoeff: nbl.zM / scale, volumeFlux: nbl.Q, radiusNblM: nbl.b, riseS: tRise, entrainedVapourKgS: vap, airKgS: AIR.rho0 * nbl.Q };
}

const RAIN_CACHE = new WeakMap();
/**
 * The rain through the hours the crater steams. `at(t)` → what is falling at the ground then:
 *   rateMmH (under the cloud), radiusKm (the cloud's), baseKm / topKm (the spreading level and the plume's top, both
 *   scaled down together when the top is capped), condensedKgS, steamKgS, entrainedKgS, share (condensed ÷ water in),
 *   delayS (climb + fall).
 * Totals: rainKg, depthCentreM, depthAt(rKm) (m of rain at that distance over the whole event), endRadiusKm.
 */
export function rainHistory(tl) {
    if (RAIN_CACHE.has(tl)) return RAIN_CACHE.get(tl);
    const st = steamHistory(tl);
    const none = { rateMmH: 0, radiusKm: 0, baseKm: 0, topKm: 0, thickKm: 0, condensedKgS: 0, steamKgS: 0, entrainedKgS: 0, share: 0, delayS: 0, capped: false };
    if (!st.ok) { const o = { ok: false, at: () => none, cloudAt: () => ({ radiusKm: 0, baseKm: 0, thickKm: 0, ageS: 0, on: false }), rainKg: 0, depthCentreM: 0, depthAt: () => 0, endRadiusKm: 0, peak: none, samples: [] }; RAIN_CACHE.set(tl, o); return o; }
    // sample the source: what leaves the floor at time te, and what the column does with it
    const NS = 240, src = [];
    let V = 0, prev = null;
    for (let i = 0; i <= NS; i++) {
        const te = st.startS + (st.endS - st.startS) * (i / NS) ** 2, s = st.at(te);
        const col = s.powerW > 0 ? plumeColumn(s.powerW, { dz: null }) : null;
        let e = { te, steamKgS: s.steamKgS, condensedKgS: 0, entrainedKgS: 0, share: 0, baseKm: 0, topKm: 0, flux: 0, riseS: 0, b: 0, capped: false };
        if (col) {
            const k = col.topM > PLUME_RISE.capM ? PLUME_RISE.capM / col.topM : 1;       // neither law is calibrated above the cap: heights scaled down together
            const zN = col.nblM * k, hold = col.airKgS * saturationMix(zN), waterIn = s.steamKgS + col.entrainedVapourKgS;
            const cond = Math.max(0, waterIn - hold) * RAIN.efficiency;
            e = { te, steamKgS: s.steamKgS, condensedKgS: cond, entrainedKgS: col.entrainedVapourKgS, share: cond / waterIn, baseKm: zN / 1000, topKm: col.topM * k / 1000, flux: col.volumeFlux, riseS: col.riseS * k, b: col.radiusNblM / 1000, capped: k < 1 };
        }
        if (prev) V += 0.5 * (e.flux + prev.flux) * (te - prev.te);
        e.V = V;
        // the cloud: a gravity current at its own level, never narrower than the plume that feeds it
        const tau = te - st.startS;
        e.radiusKm = Math.max(e.b, Math.cbrt(3 * RAIN.lambda * PLUME_RISE.N * V * tau / (2 * Math.PI)) / 1000);
        e.thickKm = e.radiusKm > 0 ? V / (Math.PI * (e.radiusKm * 1000) ** 2) / 1000 : 0;
        e.rate = e.radiusKm > 0 ? e.condensedKgS / (Math.PI * (e.radiusKm * 1000) ** 2) : 0;     // kg m⁻² s⁻¹ = mm/s
        // the fall: EarthView's drop law at this rain rate, from the spreading level
        const mmH = e.rate * 3600, v = mmH > 0 ? fallSpeedMs(medianDropMm(Math.max(0.1, mmH))) : 0;
        e.fallS = v > 0 ? e.baseKm * 1000 / v : 0; e.delayS = e.riseS + e.fallS; e.tg = te + e.delayS;
        src.push(e); prev = e;
    }
    // the first sample has no plume yet (no power): its rain is as late as the first plume's
    if (src.length > 1 && !(src[0].delayS > 0)) { src[0].delayS = src[1].delayS; src[0].tg = src[0].te + src[0].delayS; }
    // arrival times must not run backwards (a later, lower cloud's rain cannot overtake in this picture)
    for (let i = 1; i < src.length; i++) if (src[i].tg < src[i - 1].tg) src[i].tg = src[i - 1].tg;
    function at(t) {
        if (!(t > src[0].tg) || t >= src[src.length - 1].tg) return none;
        let lo = 0, hi = src.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (src[m].tg <= t) lo = m; else hi = m; }
        const a = src[lo], b = src[hi], f = b.tg > a.tg ? (t - a.tg) / (b.tg - a.tg) : 0, mix = (k) => (1 - f) * a[k] + f * b[k];
        const win = (b.te - a.te) / Math.max(1e-9, b.tg - a.tg);        // rain sent over Δte lands over Δtg
        const condensedKgS = mix('condensedKgS') * win, radiusKm = mix('radiusKm');
        return { rateMmH: 3600 * condensedKgS / (Math.PI * (radiusKm * 1000) ** 2), radiusKm, baseKm: mix('baseKm'), topKm: mix('topKm'), thickKm: mix('thickKm'), condensedKgS, steamKgS: mix('steamKgS'), entrainedKgS: mix('entrainedKgS'), share: mix('share'), delayS: mix('delayS'), capped: a.capped || b.capped };
    }
    let rainKg = 0, steamKg = 0, entrKg = 0, peak = none;
    for (let i = 1; i < src.length; i++) { const a = src[i - 1], b = src[i], dt = b.te - a.te; rainKg += 0.5 * (a.condensedKgS + b.condensedKgS) * dt; steamKg += 0.5 * (a.steamKgS + b.steamKgS) * dt; entrKg += 0.5 * (a.entrainedKgS + b.entrainedKgS) * dt; }
    /** metres of rain at rKm over the whole event (the cloud must have reached it) */
    const depthAt = (rKm) => { let d = 0; for (let i = 1; i < src.length; i++) { const a = src[i - 1], b = src[i]; d += 0.5 * ((a.radiusKm >= rKm ? a.rate : 0) + (b.radiusKm >= rKm ? b.rate : 0)) * (b.te - a.te); } return d / 1000; };
    for (let i = 1; i < 400; i++) { const t = src[0].tg + (src[src.length - 1].tg - src[0].tg) * i / 400, r = at(t); if (r.rateMmH > peak.rateMmH) peak = { ...r, t }; }
    /** the cloud itself at time t (it is there from the moment the steam rises; it lingers after the source stops): { radiusKm, baseKm, thickKm, ageS } */
    const cloudAt = (t) => {
        if (!(t > src[0].te)) return { radiusKm: 0, baseKm: 0, thickKm: 0, ageS: 0, on: false };
        const last = src[src.length - 1];
        if (t >= last.te) { let k = src.length - 1; while (k > 0 && !(src[k].baseKm > 0)) k--; return { radiusKm: last.radiusKm, baseKm: src[k].baseKm, thickKm: last.thickKm, ageS: t - last.te, on: true }; }
        let lo = 0, hi = src.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (src[m].te <= t) lo = m; else hi = m; }
        const a = src[lo], b = src[hi], f = (t - a.te) / (b.te - a.te);
        return { radiusKm: (1 - f) * a.radiusKm + f * b.radiusKm, baseKm: (b.baseKm > 0 ? (a.baseKm > 0 ? (1 - f) * a.baseKm + f * b.baseKm : b.baseKm) : a.baseKm), thickKm: (1 - f) * a.thickKm + f * b.thickKm, ageS: 0, on: true };
    };
    const out = { ok: true, at, cloudAt, startS: src[0].tg, endS: src[src.length - 1].tg, rainKg, steamKg, entrainedKg: entrKg, depthCentreM: depthAt(0), depthAt, endRadiusKm: src[src.length - 1].radiusKm, peak, samples: src };
    RAIN_CACHE.set(tl, out);
    return out;
}
/** Display stretch of a rain rate, 0–1 (log: 1 mm/h faint, 300 mm/h full). */
export const RAIN_SHOW = Object.freeze({ loMmH: 1, hiMmH: 300, lingerS: 3600 });
/** DISPLAY: how solid the spreading cloud is drawn — full while it is fed, fading over `lingerS` once the steam stops. */
export function cloudShow(c) { return !c.on ? 0 : Math.max(0, 1 - c.ageS / RAIN_SHOW.lingerS); }
export function rainShow(mmH) { return mmH > RAIN_SHOW.loMmH ? Math.min(1, Math.log(mmH / RAIN_SHOW.loMmH) / Math.log(RAIN_SHOW.hiMmH / RAIN_SHOW.loMmH)) : 0; }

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
export const UNDER = Object.freeze({ ownDays: 30, rampShare: 0.25 });
/**
 * Sunlight left at the ground `atKm` from the crater at time t under the dust
 * model `dm` (dustModel / runColumn / runZonal: anything with tauAt), once the
 * debris front (`frontKm`, scene-model.js frontsAt(t).debris.km) has passed.
 * `winter` (after.js): which published run says how long it stays dark.
 */
export function underVeil(dm, t, frontKm, atKm = 0, winter = WINTERS.soot) {
    if (!(t > 0)) return { tau: 0, light: 1, covered: 0 };
    const lead = Math.max(atKm, 50) * UNDER.rampShare;
    const x = (frontKm - atKm) / lead, covered = x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
    const tau = dm.tauAt(t) * covered;
    // when the light comes back is the published models' to say (after.js: under 1 % for 20 months), not this page's dust alone, which taken by
    // itself clears sooner or later than that depending on how it is stirred; for the first month the two agree that there is none
    const own = Math.exp(-tau / MEAN_COS_ZENITH), run = 1 - covered * (1 - winter.clearing(t / YEAR));
    if (winter.key !== 'soot') { const w = takesOver(t); return { tau, light: own + (run - own) * w, covered }; }
    return { tau, light: t < UNDER.ownDays * 86400 ? own : run, covered };
}
