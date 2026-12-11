/**
 * weather-derived.js — closed-form physics on the weather cube's own channels
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * PURE. No DOM, no three.js, no fetch, no ambient time. The EarthView rain
 * shafts (js/precip-shafts.js) draw the numbers this module computes, and its
 * GLSL twin `PRECIP_SHAFT_GLSL` is GENERATED here so the shader can never
 * re-type a constant. `tests/weather-derived.mjs` transliterates that GLSL
 * back to JS and runs it against the functions below.
 *
 * Plan: EARTHVIEW_WEATHER_TIME_ENGINE_PLAN.md §7 (T5), "Rain shafts + virga".
 *
 * WHAT IS COMPUTED, FROM WHAT
 * ───────────────────────────
 * Inputs are the three surface fields every weather frame already carries:
 * 2 m temperature T, 2 m relative humidity RH, and the precipitation rate R
 * (mm/h). Nothing here reads an upper-air level, so anything that needs one
 * (a warm nose aloft, freezing rain) is NOT modelled and the page says so.
 *
 *  1. CLOUD BASE = the lifting condensation level. In a well-mixed layer the
 *     parcel cools at the dry adiabatic rate (9.8 K/km) while its dew point
 *     falls at ~1.8 K/km, so they meet (T − T_d) / 8 K/km above the ground:
 *     ESPY_M_PER_K = 125 m per kelvin of dew-point depression. Derived from
 *     those two rates, not typed.
 *
 *  2. HOW FAR THE RAIN FALLS BEFORE IT IS GONE. One drop of the median-volume
 *     diameter of a Marshall–Palmer distribution, falling at its terminal
 *     speed through the sub-cloud layer, evaporating by the diffusional law
 *     r·dr/dt = G·f·S (Rogers & Yau ch. 7; f the ventilation factor):
 *       • S, the sub-saturation, is 0 at cloud base (the air there is
 *         saturated by definition) and grows LINEARLY to (1 − RH_sfc) at the
 *         ground — the leading term of a well-mixed layer's profile.
 *       • v(r) = c·r^b (Atlas & Ulbrich), f(r) = f0·(r/r0)^q with
 *         q = (1 + b)/2 (f ∝ √Re at Re ≫ 1). Then r^p falls linearly in
 *         ∫S dz with p = (3 + b)/2, and the depth below base where the drop
 *         is gone is the closed form
 *             d_evap² = 2·H·c·r0^(2+b) / (p·G·f0·(1 − RH))
 *         with H the cloud-base height. The surviving MASS fraction at depth
 *         d is (1 − (d/d_evap)²)^(3/p).
 *       • d_evap < H ⇒ the shaft never reaches the ground: VIRGA.
 *     The single-size drop, the linear sub-saturation profile, ventilation
 *     taken as a power law of r, and the rain law applied to snow are all
 *     approximations; the gate MEASURES the first three against a numerical
 *     integration of the exact ODE and pins the error.
 *
 *  3. PHASE from the surface WET-BULB temperature (Stull 2011): snow at or
 *     below 0 °C, rain at or above `PHASE.rainAtC`, a linear mix between.
 *
 *  4. HOW OPAQUE THE SHAFT IS: a visible-light extinction coefficient per
 *     rain rate (and a larger one for snow, whose flakes are big and slow).
 *
 *  5. THE LOW CLOUD DECK STANDS ON THE SAME BASE (`lowDeckKm`,
 *     `lowDeckProfile`): the 3-D cloud march draws the low deck from the
 *     LCL up, keeping the deck's nominal depth, with a sharp condensation
 *     edge at the bottom and the old soft fade at the top. So the drawn
 *     cloud base and the top of the rain shaft are ONE number.
 *
 *  6. AN OBSERVED CLOUD TOP OUTRANKS THE LCL (`reconcileLowBase`). The IR
 *     top (brightness temperature against 2 m T at 6.5 K/km — the march's
 *     own decode) is a MEASUREMENT of this pixel; the LCL is an INFERENCE
 *     from the 2 m air of a coarse weather cell. Where the observed top sits
 *     below LCL + OBS_TOP_FADE_KM a surface parcel cannot have made that
 *     cloud (fog or stratus under an inversion, or a semi-transparent top
 *     that reads warm), and the fixed rule — cap the column at the top —
 *     deleted the observed cloud. The base is lowered to sit
 *     OBS_TOP_FADE_KM under the observed top, weighted by the observation's
 *     confidence so a feathered disc edge relaxes back to the LCL. The
 *     thickness under an observed top is a DISPLAY CHOICE (IR sees only the
 *     top): it is the cap's own lower ramp, one number for both.
 *
 * Every coefficient below is FROM MEMORY of the cited source (`SOURCES`,
 * all `verified: false`) — no paper host was reachable when this was built.
 * Checking a row against its paper and flipping the flag is real work.
 */

import { dewPointC } from './composite-indices.js';
import { DECK_ALTITUDE_KM, SURFACE_CLEARANCE_R, R_EARTH_KM, VOLUME_TOP_KM } from './atmo-scale.js';

export const SOURCES = Object.freeze([
    { id: 'espy',        cite: 'Espy rule; dry adiabat 9.8 K/km, dew-point lapse ~1.8 K/km', verified: false },
    { id: 'mp1948',      cite: 'Marshall & Palmer 1948: Λ = 4.1 R^−0.21 mm⁻¹, D0 = 3.67/Λ', verified: false },
    { id: 'au1977',      cite: 'Atlas & Ulbrich 1977: v = 3.778 D^0.67 m/s (D in mm)', verified: false },
    { id: 'ry1989',      cite: 'Rogers & Yau 1989 ch. 7: r dr/dt = G S, G = 1/(F_k + F_d)', verified: false },
    { id: 'bp1971',      cite: 'Beard & Pruppacher 1971: f = 0.78 + 0.308 Sc^1/3 Re^1/2', verified: false },
    { id: 'stull2011',   cite: 'Stull 2011: wet-bulb temperature from T and RH', verified: false },
    { id: 'extinction',  cite: 'visible extinction in rain ~0.3 R^0.67 km⁻¹; snow several × denser', verified: false },
    { id: 'twostream',   cite: 'two-stream conservative scattering: diffuse T = 1 / (1 + 0.75 (1 − g) τ), R = 1 − T', verified: false },
    { id: 'deck-tau',    cite: 'overcast stratocumulus / nimbostratus visible optical depth ~ 10–50; full cover drawn as τ = 30', verified: false },
]);

// ── Constants ────────────────────────────────────────────────────────────────
export const DRY_LAPSE_K_PER_KM = 9.8;
export const DEW_LAPSE_K_PER_KM = 1.8;
/** m of cloud-base height per K of dew-point depression — DERIVED. */
export const ESPY_M_PER_K = 1000 / (DRY_LAPSE_K_PER_KM - DEW_LAPSE_K_PER_KM);

/** Drop size distribution and fall speed. */
export const DROP = Object.freeze({
    mpLambdaA: 4.1,     // Λ = A·R^−B  (mm⁻¹)
    mpLambdaB: 0.21,
    d0PerInvLambda: 3.67,
    vA: 3.778,          // v = vA·D^vB  (m/s, D in mm)
    vB: 0.67,
    snowFallMs: 1.0,    // aggregates, ~1 m/s
    rateFloor: 0.02,    // mm/h below which nothing is drawn
});

/** Diffusional growth / evaporation (SI). */
export const DIFFUSION = Object.freeze({
    latent: 2.5e6,      // J/kg
    rv: 461.5,          // J/(kg K)
    rhoW: 1000,         // kg/m³
    k: 2.4e-2,          // thermal conductivity of air, W/(m K)
    dv0: 2.11e-5,       // vapour diffusivity at 273.15 K, 1013.25 hPa (m²/s)
    dvExp: 1.94,
    nuAir: 1.5e-5,      // kinematic viscosity, m²/s
    schmidt: 0.71,
    ventA: 0.78,
    ventB: 0.308,
});

/** Wet-bulb phase thresholds (°C). */
export const PHASE = Object.freeze({ snowAtC: 0.0, rainAtC: 1.5 });

/** Visible extinction, km⁻¹ = A·R^B; snow multiplies by `snowGain`. */
export const EXTINCTION = Object.freeze({ a: 0.31, b: 0.67, snowGain: 4.0 });

/** Cloud base never drawn lower than this (fog is not a shaft). */
export const BASE_MIN_KM = 0.15;
/** …nor higher: past ~4.5 km a surface-based parcel is not the cloud the
 *  rain falls from, and a deeper dry layer would be all virga anyway. */
export const BASE_MAX_KM = 4.5;

// ── Kernel ───────────────────────────────────────────────────────────────────

/** Lifting condensation level above the ground, km (Espy). */
export function lclKm(tC, tdC) {
    if (!Number.isFinite(tC) || !Number.isFinite(tdC)) return NaN;
    return Math.max(0, tC - tdC) * ESPY_M_PER_K / 1000;
}

/** The cloud base a shaft hangs from: LCL clamped to the drawable band. */
export function cloudBaseKm(tC, rhPct) {
    const l = lclKm(tC, dewPointC(tC, rhPct));
    if (!Number.isFinite(l)) return NaN;
    return Math.min(BASE_MAX_KM, Math.max(BASE_MIN_KM, l));
}

/** The low deck's nominal depth (the WMO étage table in atmo-scale.js);
 *  the LCL moves the deck, it does not change how deep it is. */
export const LOW_DECK_DEPTH_KM = DECK_ALTITUDE_KM.low.top - DECK_ALTITUDE_KM.low.base;
/** Width of the condensation edge at the base — a DISPLAY softening (a real
 *  cumulus base is sharp to tens of metres; drawn that sharp it aliases). */
export const BASE_EDGE_KM = 0.12;

/** The observed-top cap fades the column in over this depth below the IR
 *  top (js/cloud-volume.js reads it), and a reconciled base sits this far
 *  under an observed top. A display choice: IR sees only the top. */
export const OBS_TOP_FADE_KM = 0.9;

/**
 * The low deck's base where an IR cloud top was observed. `topKm` <= 0 or
 * `conf` 0 => the LCL unchanged. Where the LCL leaves the observed top less
 * than OBS_TOP_FADE_KM of cloud, the base comes down to top - fade (never
 * below BASE_MIN_KM), weighted by `conf`. Returns { base, conflict } —
 * `conflict` says the parcel and the observation disagreed.
 */
export function reconcileLowBase(lclBase, topKm, conf) {
    if (!(topKm > 0) || !(conf > 0)) return { base: lclBase, conflict: false };
    const ceiling = topKm - OBS_TOP_FADE_KM;
    if (lclBase <= ceiling) return { base: lclBase, conflict: false };
    const obsBase = Math.max(BASE_MIN_KM, ceiling);
    const w = Math.min(1, conf);
    return { base: lclBase + (obsBase - lclBase) * w, conflict: true };
}

/**
 * The 2 m relative humidity (%) of the WELL-MIXED layer that is saturated
 * exactly at `baseKm` — the inverse of the Espy base: its dew point sits
 * baseKm·1000/ESPY_M_PER_K below tC (the same Magnus pair dewPointC inverts,
 * so subCloudRhPct(t, cloudBaseKm(t, rh)) === rh to rounding inside the
 * drawable band).
 */
export function saturatedAtBaseRhPct(tC, baseKm) {
    const td = tC - Math.max(0, baseKm) * 1000 / ESPY_M_PER_K;
    return 100 * satVaporPa(td) / satVaporPa(tC);
}

/**
 * The humidity the sub-cloud evaporation runs on. With the base on the LCL it
 * IS the measured 2 m RH. Where an observed top brought the base BELOW the
 * LCL (`reconcileLowBase` conflict), the measured 2 m air would leave the air
 * at the drawn base unsaturated — the closed form assumes S = 0 there and its
 * own reference ODE (`evaporationByIntegration`, a well-mixed layer) would
 * start the drop evaporating at the base — so the layer is taken to be the
 * well-mixed one saturated at the drawn base: RH = saturatedAtBaseRhPct, never
 * drier than measured. The observation says the column is moister than the
 * 2 m air of its ~500 km weather cell; this is the least it can be.
 */
export function subCloudRhPct(tC, rhPct, baseKm, lclBaseKm) {
    if (!(baseKm < lclBaseKm)) return rhPct;
    return Math.max(rhPct, Math.min(100, saturatedAtBaseRhPct(tC, baseKm)));
}

/**
 * THE DECAL PATH'S SHELLS, BENT TO THE CLOUD BASE (2026-12-11). Where the
 * page cannot afford the 3-D march (software GL, phones, a GPU still arming)
 * the clouds are drawn on flat shells; this is the altitude each shell is
 * drawn at, PER COLUMN, so the flat path stands on the same cloud base the
 * march draws and the rain shafts leave:
 *   - 'split' (the low deck's own shell): its centroid on the LCL deck —
 *     LCL + half the deck depth. With the LCL at the fixed deck's 0.4 km base
 *     this IS the old 1.2 km shell, so nothing changed where the air says so.
 *     Capped at DECAL_LOW_CEIL_KM to stay under the mid shell (the shells are
 *     drawn in altitude order; one crossing another would composite them in
 *     the wrong order).
 *   - 'composite' (ONE shell carrying every deck, at the mid-deck centroid):
 *     it sinks from 4.5 km toward that low height by the share of the
 *     column's MEASURED cover that is low cloud. Where the data have no cover
 *     it stays at 4.5 km.
 * Gated on a loaded frame (an empty buffer reads 0 % RH) and on `bend`
 * (0 = the old fixed shells, the A/B and the gates' negative control). The
 * shell is drawn from vertices ~4.5° apart, so between vertices the drawn
 * surface is this function interpolated, not evaluated — the shafts evaluate
 * it per sample. Derived structure, so research mode turns it off.
 */
export const DECAL_LOW_CEIL_KM = DECK_ALTITUDE_KM.mid.mid - 0.3;
export const DECAL_FIXED_KM = Object.freeze({ split: DECK_ALTITUDE_KM.low.mid, composite: DECK_ALTITUDE_KM.mid.mid });
export function decalShellAltKm({ tC, rhPct, low = 0, mid = 0, high = 0, mode = 'composite', bend = true }) {
    const fixed = mode === 'split' ? DECAL_FIXED_KM.split : DECAL_FIXED_KM.composite;
    if (!bend || !(rhPct >= 0.05)) return fixed;
    const lowAlt = Math.min(cloudBaseKm(tC, rhPct) + 0.5 * LOW_DECK_DEPTH_KM, DECAL_LOW_CEIL_KM);
    if (mode === 'split') return lowAlt;
    const sum = low + mid + high;
    if (!(sum > 1e-4)) return fixed;
    return fixed + (lowAlt - fixed) * (low / sum);
}
/** Drawn radius of an altitude (atmo-scale's radiusForAltitude, the one law). */
export function decalRadius(altKm, exag) {
    return SURFACE_CLEARANCE_R + (altKm / R_EARTH_KM) * exag;
}

/**
 * THE MID AND HIGH SHELLS FOLLOW THE OBSERVED TOP (2026-12-11). The low
 * shell has a physical base to stand on (the LCL, from the 2 m air); the mid
 * and high decks do not — their base would need the humidity ALOFT, which
 * the page does not load. What the page DOES have about where they are is
 * the satellite's IR cloud top, and the 3-D march already uses it: it caps
 * every deck at the observed top (fading over OBS_TOP_FADE_KM below it,
 * MARCH_CAP.aboveKm above) and thickens an anvil under a tall top. So on the
 * flat path the mid and high shells stand where the march draws that deck's
 * cloud — the CENTROID of the deck's profile as the march draws it at unit
 * cover, under the observed cap (and, for the high deck, with the anvil) —
 * SHIFTED by how far the observation moves that centroid from the free one.
 * With no IR top (or no confidence, or `bend` off) the shell is exactly its
 * fixed altitude; a deck the cap removes entirely (mass below DECK_VANISH, 1 %, of
 * the free deck's) eases back to its fixed altitude, because the march draws none
 * of it there. Coverage weighting is NOT in it (each deck at unit cover;
 * the anvil at the march's own 0.35) — disclosed. The march's cap and anvil
 * constants are interpolated from MARCH_CAP into js/cloud-volume.js, so the
 * two cannot drift. The integral is a fixed midpoint rule (DECK_QUAD) in
 * both languages; DECK_FREE carries the free deck's centroid and mass from
 * the SAME rule, so the GLSL compares like with like.
 */
export const MARCH_CAP = Object.freeze({ aboveKm: 0.35, anvilFromKm: 7.0, anvilFullKm: 13.0, anvilDepthKm: 3.0, anvilGain: 0.35 });
export const DECK_QUAD = Object.freeze({ fromKm: DECK_ALTITUDE_KM.mid.base, toKm: VOLUME_TOP_KM, n: 96 });
const smooth01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The march's deckProfile (js/cloud-volume.js), the one shape of a deck. */
export function marchDeckProfile(altKm, base, top) {
    const mid = 0.5 * (base + top);
    const hs = Math.max(0.5 * (top - base), 0.001);
    return 1 - smooth01(0.65, 1, Math.abs(altKm - mid) / hs);
}
/** One deck's density as the march draws it at unit cover under an observed top. */
export function marchDeckDensity(altKm, deck, topKm = -1, conf = 0) {
    const d = DECK_ALTITUDE_KM[deck];
    let p = marchDeckProfile(altKm, d.base, d.top);
    if (topKm > 0 && conf > 0) {
        const capped = 1 - smooth01(topKm - OBS_TOP_FADE_KM, topKm + MARCH_CAP.aboveKm, altKm);
        p += (p * capped - p) * conf;
        if (deck === 'high') {
            const anvil = smooth01(MARCH_CAP.anvilFromKm, MARCH_CAP.anvilFullKm, topKm) * conf;
            p += anvil * marchDeckProfile(altKm, topKm - MARCH_CAP.anvilDepthKm, topKm) * MARCH_CAP.anvilGain;
        }
    }
    return p;
}
export function deckCentroid(deck, topKm = -1, conf = 0) {
    const { fromKm, toKm, n } = DECK_QUAD;
    const dz = (toKm - fromKm) / n;
    let m = 0, mz = 0;
    for (let i = 0; i < n; i++) {
        const z = fromKm + (i + 0.5) * dz;
        const p = marchDeckDensity(z, deck, topKm, conf);
        m += p; mz += p * z;
    }
    return { km: m > 0 ? mz / m : NaN, mass: m * dz };
}
/** Below this share of the free deck's mass the march draws ~none of the
 *  deck, and the shell eases back to its fixed altitude. */
export const DECK_VANISH = 0.01;
export const DECK_FREE = Object.freeze({ mid: Object.freeze(deckCentroid('mid')), high: Object.freeze(deckCentroid('high')) });
export function deckShellAltKm({ deck, topKm = -1, conf = 0, bend = true }) {
    const nominal = DECK_ALTITUDE_KM[deck].mid;
    if (!bend || !(topKm > 0) || !(conf > 0)) return nominal;
    const free = DECK_FREE[deck];
    const obs = deckCentroid(deck, topKm, conf);
    if (!(obs.mass > 0)) return nominal;
    const w = smooth01(0, DECK_VANISH, obs.mass / free.mass);
    return nominal + (obs.km - free.km) * w;
}

// ── The underside of a deck ──────────────────────────────────────────────────
// A cloud lit from above sends back the light it does not let through: in the
// two-stream approximation for conservative scattering (no absorption) the
// diffuse transmission of a slab of optical depth τ is T = 1/(1 + ¾(1 − g)τ)
// and its reflectance R = 1 − T. Seen from below, a deck's base is lit by T,
// its top (seen from above) by R — so the BASE IS DARKER THAN THE TOP BY
// T/R, which is 1 for a thin wisp and ~0.3 for an overcast deck (τ 30). That
// ratio, capped at 1 (a wisp's base is not brighter than it is drawn), is
// what the decal shells multiply into their colour where the camera sees a
// deck from beneath. The drawn deck alpha stands in for the optical depth,
// scaled so a full deck is `DECK_OPTICS.tauFull` — a DISCLOSED display
// mapping (the data carry cover, not τ). Both numbers are from memory.
export const DECK_OPTICS = Object.freeze({ g: 0.85, tauFull: 30, verified: false });

/** Two-stream diffuse transmission of a conservative slab. */
export function diffuseTransmission(tau, g = DECK_OPTICS.g) {
    return 1 / (1 + 0.75 * (1 - g) * Math.max(0, tau));
}

/** How much darker a deck of drawn alpha `cover` is from below than from
 *  above: min(1, T/R). 1 = no dimming (thin), → 0 for an opaque deck. */
export function cloudBaseDimming(cover, { tauFull = DECK_OPTICS.tauFull, g = DECK_OPTICS.g } = {}) {
    const T = diffuseTransmission(tauFull * Math.min(1, Math.max(0, cover)), g);
    return T >= 0.5 ? 1 : T / (1 - T);
}

/** The low deck a column's cloud stands on: [LCL, LCL + nominal depth]. */
export function lowDeckKm(tC, rhPct) {
    const base = cloudBaseKm(tC, rhPct);
    return { base, top: base + LOW_DECK_DEPTH_KM };
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Vertical membership of the LCL-based deck: 0 below the base, a sharp
 *  BASE_EDGE_KM condensation edge, 1 through the body, and the fixed-deck
 *  law's soft fade over the top 35 % of the half-depth. */
export function lowDeckProfile(altKm, baseKm, topKm) {
    const half = Math.max(0.5 * (topKm - baseKm), 0.001);
    const mid = 0.5 * (baseKm + topKm);
    return smooth(baseKm, baseKm + BASE_EDGE_KM, altKm) * (1 - smooth(mid + 0.65 * half, topKm, altKm));
}

/** Stull (2011) wet-bulb temperature, °C. Valid ~−20…50 °C, 5…99 % RH. */
export function wetBulbC(tC, rhPct) {
    const rh = Math.max(5, Math.min(99, rhPct));
    return tC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
        + Math.atan(tC + rh) - Math.atan(rh - 1.676331)
        + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
        - 4.686035;
}

/** 0 = rain … 1 = snow, from the wet bulb. */
export function snowFraction(twC) {
    const s = (PHASE.rainAtC - twC) / (PHASE.rainAtC - PHASE.snowAtC);
    return Math.max(0, Math.min(1, s));
}

export function phaseOf(twC) {
    const s = snowFraction(twC);
    return s >= 1 ? 'snow' : s <= 0 ? 'rain' : 'mixed';
}

/** Median-volume drop diameter, mm (Marshall–Palmer). */
export function medianDropMm(rateMmH) {
    const r = Math.max(DROP.rateFloor, rateMmH);
    return DROP.d0PerInvLambda / (DROP.mpLambdaA * Math.pow(r, -DROP.mpLambdaB));
}

/** Terminal fall speed of a raindrop, m/s (Atlas & Ulbrich). */
export function fallSpeedMs(dMm) {
    return DROP.vA * Math.pow(Math.max(dMm, 1e-3), DROP.vB);
}

/** Saturation vapour pressure over water, Pa (the Magnus form composite-indices
 *  inverts for the dew point, so the two stay consistent). */
export function satVaporPa(tC) {
    return 611.2 * Math.exp(17.62 * tC / (243.12 + tC));
}

/** Diffusional growth parameter G = 1/(F_k + F_d), m²/s, at 1000 hPa. */
export function growthG(tC) {
    const T = tC + 273.15;
    const { latent: L, rv, rhoW, k, dv0, dvExp } = DIFFUSION;
    const dv = dv0 * Math.pow(T / 273.15, dvExp);
    const fk = (L / (rv * T) - 1) * L * rhoW / (k * T);
    const fd = rhoW * rv * T / (dv * satVaporPa(tC));
    return 1 / (fk + fd);
}

/** Ventilation factor of a drop of diameter dMm falling at its terminal speed. */
export function ventilation(dMm) {
    const re = fallSpeedMs(dMm) * dMm * 1e-3 / DIFFUSION.nuAir;
    return DIFFUSION.ventA + DIFFUSION.ventB * Math.cbrt(DIFFUSION.schmidt) * Math.sqrt(re);
}

/**
 * Depth below cloud base (km) at which the median drop has fully evaporated.
 * Infinity in saturated air. `baseKm` is the sub-cloud depth H.
 */
export function evaporationDepthKm(tC, rhPct, rateMmH, baseKm) {
    const deficit = 1 - Math.max(0, Math.min(100, rhPct)) / 100;
    if (!(deficit > 1e-4)) return Infinity;
    const b  = DROP.vB;
    const p  = (3 + b) / 2;
    const d0 = medianDropMm(rateMmH);
    const r0 = d0 * 5e-4;                                   // radius, m
    const c  = DROP.vA * Math.pow(2000, b);                 // v = c·r^b, r in m
    // G at the middle of the sub-cloud layer (the parcel is warmer below).
    const tMid = tC - DRY_LAPSE_K_PER_KM * baseKm * 0.5;
    const G  = growthG(tMid);
    const f0 = ventilation(d0);
    const H  = baseKm * 1000;
    const d2 = 2 * H * c * Math.pow(r0, 2 + b) / (p * G * f0 * deficit);
    return Math.sqrt(d2) / 1000;
}

/** Surviving mass fraction at depth dKm below base. */
export function survivingMass(dKm, evapKm) {
    if (!Number.isFinite(evapKm)) return 1;
    const x = 1 - (dKm / evapKm) * (dKm / evapKm);
    if (x <= 0) return 0;
    return Math.pow(x, 3 / ((3 + DROP.vB) / 2));
}

/** Visible extinction per km of the precipitation at the cloud base. */
export function extinctionPerKm(rateMmH, snowFrac = 0) {
    const r = Math.max(0, rateMmH);
    if (r < DROP.rateFloor) return 0;
    return EXTINCTION.a * Math.pow(r, EXTINCTION.b) * (1 + (EXTINCTION.snowGain - 1) * snowFrac);
}

/**
 * How extinction falls as the drops shrink. Per unit volume it is
 * (number density) × (cross-section): the number FLUX is conserved, so
 * density ∝ 1/v ∝ r^−b, and the cross-section ∝ r². With the mass fraction
 * m = (r/r0)³ that is m^((2 − b)/3) — DERIVED from the fall-speed law.
 */
export const EXTINCTION_MASS_EXP = (2 - DROP.vB) / 3;

/** Extinction per km at a depth where a fraction `mass` of the base mass survives. */
export function shaftExtinctionPerKm(rateMmH, snowFrac, mass) {
    if (!(mass > 0)) return 0;
    return extinctionPerKm(rateMmH, snowFrac) * Math.pow(mass, EXTINCTION_MASS_EXP);
}

/** Fall speed of the hydrometeors, m/s — raindrop speed mixed toward snow. */
export function hydrometeorFallMs(rateMmH, snowFrac = 0) {
    const vr = fallSpeedMs(medianDropMm(rateMmH));
    return vr + (DROP.snowFallMs - vr) * Math.max(0, Math.min(1, snowFrac));
}

/**
 * Everything the page says about one column.
 * @returns {{ baseKm, lclKm, dewPointC, wetBulbC, snowFrac, phase,
 *   evapDepthKm, reachesGround, virga, groundMassFrac, fallMs, extinctionPerKm }}
 */
export function shaftProfile({ tC, rhPct, rateMmH, topKm = -1, conf = 0, drawnBaseKm = -1, decal = null }) {
    // `decal` ({ mode, low, mid, high, bend }) is the decal path's drawn shell
    // at this column (decalShellAltKm); a number in drawnBaseKm pins it.
    if (decal) drawnBaseKm = decalShellAltKm({ tC, rhPct, ...decal });
    const td   = dewPointC(tC, rhPct);
    const lcl  = lclKm(tC, td);
    // An observed IR top below the LCL brings the base down (reconcileLowBase,
    // the same rule the cloud march draws with); with no observation this is
    // the LCL base exactly. The sub-cloud evaporation then runs over the
    // SHORTER column in the well-mixed layer saturated at that base
    // (subCloudRhPct) — the measured 2 m air would leave the drawn base dry.
    const lclBase = cloudBaseKm(tC, rhPct);
    // THE DECAL PATH (software GL, phones): the clouds are drawn as flat
    // shells at a FIXED altitude, so the shaft is drawn from THAT shell
    // (`drawnBaseKm`) — rain must leave the cloud the reader sees. It falls
    // through cloud (saturated, no loss) down to the LCL and evaporates from
    // the lower of the two; under a shell BELOW the LCL it evaporates in the
    // layer saturated at the shell, the volumetric path's rule. No satellite
    // read: a decal draws no vertical structure to reconcile.
    const onDecal = drawnBaseKm >= 0;
    const rec  = onDecal ? { base: Math.min(drawnBaseKm, lclBase), conflict: false }
                       : reconcileLowBase(lclBase, topKm, conf);
    const base = rec.base;
    const drawnTop = onDecal ? drawnBaseKm : base;
    const evapRh = subCloudRhPct(tC, rhPct, base, lclBase);
    const tw   = wetBulbC(tC, rhPct);
    const sf   = snowFraction(tw);
    const wet  = rateMmH >= DROP.rateFloor;
    const evap = wet ? evaporationDepthKm(tC, evapRh, rateMmH, base) : 0;
    const ground = wet ? survivingMass(base, evap) : 0;
    return {
        baseKm: base, drawnTopKm: drawnTop, lclBaseKm: lclBase, obsConflict: rec.conflict, evapRhPct: evapRh, lclKm: lcl, dewPointC: td, wetBulbC: tw,
        snowFrac: sf, phase: phaseOf(tw),
        evapDepthKm: evap,
        reachesGround: wet && ground > 0,
        virga: wet && !(ground > 0),
        groundMassFrac: ground,
        fallMs: wet ? hydrometeorFallMs(rateMmH, sf) : 0,
        extinctionPerKm: extinctionPerKm(rateMmH, sf),
    };
}

/**
 * The exact single-drop ODE, integrated numerically: S(z) from the real
 * saturation vapour pressures of a well-mixed layer (not the linear term),
 * f from the full Beard–Pruppacher form at the CURRENT radius, G at the
 * current temperature. The gate measures the closed form against this.
 * Returns the depth below base (km) where the drop is gone, or Infinity if it
 * reaches the ground; plus the surviving mass fraction at the ground.
 */
export function evaporationByIntegration(tC, rhPct, rateMmH, baseKm, nSteps = 4000) {
    const td = dewPointC(tC, rhPct);
    const H  = baseKm * 1000;
    const d0 = medianDropMm(rateMmH);
    let r = d0 * 5e-4;
    const r0 = r;
    // Parcel at depth d below base: T = T_base + Γd·d, T_d = T_dbase + Γdew·d,
    // where at the base T = T_d (saturated).
    const tBase = tC - DRY_LAPSE_K_PER_KM * baseKm;
    const tdBase = td - DEW_LAPSE_K_PER_KM * baseKm;
    const dz = H / nSteps;
    for (let i = 0; i < nSteps; i++) {
        const d = (i + 0.5) * dz;
        const T  = tBase + DRY_LAPSE_K_PER_KM * d / 1000;
        const Td = tdBase + DEW_LAPSE_K_PER_KM * d / 1000;
        const S  = satVaporPa(Td) / satVaporPa(T) - 1;     // ≤ 0 below base
        const dMm = 2000 * r;
        const v  = fallSpeedMs(dMm);
        const f  = ventilation(dMm);
        const drdz = growthG(T) * f * S / (r * v);          // per metre of fall
        r += drdz * dz;
        if (r <= r0 * 1e-3) return { evapDepthKm: (i + 1) * dz / 1000, groundMassFrac: 0 };
    }
    return { evapDepthKm: Infinity, groundMassFrac: Math.pow(r / r0, 3) };
}

// ── GLSL twin ────────────────────────────────────────────────────────────────
// Scalar-only, `float x = …;` declarations, so tests/weather-derived.mjs can
// transliterate it back to JS. Every number is interpolated from the tables
// above — never type one into the shader.
const f = (x) => {
    const s = Number(x).toPrecision(9);
    return /[.eE]/.test(s) ? s : s + '.0';
};

/** The cloud base, shared by the rain shafts AND the 3-D cloud march
 *  (js/cloud-volume.js) — one copy, so the shaft hangs from the drawn base. */
export const CLOUD_BASE_GLSL = /* glsl */`
float pdDewPointC(float tC, float rhPct) {
    float rh = clamp(rhPct, 0.1, 100.0);
    float g = log(rh / 100.0) + (17.62 * tC) / (243.12 + tC);
    return (243.12 * g) / (17.62 - g);
}
float pdCloudBaseKm(float tC, float rhPct) {
    float td = pdDewPointC(tC, rhPct);
    float l = max(0.0, tC - td) * ${f(ESPY_M_PER_K / 1000)};
    return clamp(l, ${f(BASE_MIN_KM)}, ${f(BASE_MAX_KM)});
}
float pdReconciledBaseKm(float lclBase, float topKm, float conf) {
    if (topKm <= 0.0 || conf <= 0.0) return lclBase;
    float ceil0 = topKm - ${f(OBS_TOP_FADE_KM)};
    if (lclBase <= ceil0) return lclBase;
    float obsBase = max(${f(BASE_MIN_KM)}, ceil0);
    return lclBase + (obsBase - lclBase) * min(1.0, conf);
}
float pdSubCloudRhPct(float tC, float rhPct, float baseKm, float lclBaseKm) {
    if (baseKm >= lclBaseKm) return rhPct;
    float td = tC - max(0.0, baseKm) * ${f(1000 / ESPY_M_PER_K)};
    float rs = 100.0 * exp(17.62 * td / (243.12 + td)) / exp(17.62 * tC / (243.12 + tC));
    return max(rhPct, min(100.0, rs));
}
float pdDecalShellAltKm(float tC, float rhPct, float low, float mid, float high, float mode, float bend) {
    float fixedKm = mode < 0.5 ? ${f(DECAL_FIXED_KM.split)} : ${f(DECAL_FIXED_KM.composite)};
    if (bend < 0.5 || rhPct < 0.05) return fixedKm;
    float lowAlt = min(pdCloudBaseKm(tC, rhPct) + ${f(0.5 * LOW_DECK_DEPTH_KM)}, ${f(DECAL_LOW_CEIL_KM)});
    if (mode < 0.5) return lowAlt;
    float sum = low + mid + high;
    if (sum <= 0.0001) return fixedKm;
    return fixedKm + (lowAlt - fixedKm) * (low / sum);
}
float pdDecalRadius(float altKm, float exag) {
    return ${f(SURFACE_CLEARANCE_R)} + altKm / ${f(R_EARTH_KM)} * exag;
}
float pdLowDeckTopKm(float baseKm) {
    return baseKm + ${f(LOW_DECK_DEPTH_KM)};
}
float pdLowDeckProfile(float altKm, float baseKm, float topKm) {
    float hs = max(0.5 * (topKm - baseKm), 0.001);
    float md = 0.5 * (baseKm + topKm);
    return smoothstep(baseKm, baseKm + ${f(BASE_EDGE_KM)}, altKm) * (1.0 - smoothstep(md + 0.65 * hs, topKm, altKm));
}
`;

/** The rain shafts' kernel: the cloud base above, then the fall. */
export const PRECIP_SHAFT_GLSL = CLOUD_BASE_GLSL + /* glsl */`
float pdWetBulbC(float tC, float rhPct) {
    float rh = clamp(rhPct, 5.0, 99.0);
    return tC * atan(0.151977 * sqrt(rh + 8.313659)) + atan(tC + rh) - atan(rh - 1.676331)
        + 0.00391838 * pow(rh, 1.5) * atan(0.023101 * rh) - 4.686035;
}
float pdSnowFraction(float twC) {
    return clamp((${f(PHASE.rainAtC)} - twC) / ${f(PHASE.rainAtC - PHASE.snowAtC)}, 0.0, 1.0);
}
float pdMedianDropMm(float rate) {
    float r = max(${f(DROP.rateFloor)}, rate);
    return ${f(DROP.d0PerInvLambda / DROP.mpLambdaA)} * pow(r, ${f(DROP.mpLambdaB)});
}
float pdFallMs(float rate, float snowFrac) {
    float vr = ${f(DROP.vA)} * pow(max(pdMedianDropMm(rate), 0.001), ${f(DROP.vB)});
    return vr + (${f(DROP.snowFallMs)} - vr) * clamp(snowFrac, 0.0, 1.0);
}
float pdGrowthG(float tC) {
    float T = tC + 273.15;
    float dv = ${f(DIFFUSION.dv0)} * pow(T / 273.15, ${f(DIFFUSION.dvExp)});
    float es = 611.2 * exp(17.62 * tC / (243.12 + tC));
    float fk = (${f(DIFFUSION.latent / DIFFUSION.rv)} / T - 1.0) * ${f(DIFFUSION.latent * DIFFUSION.rhoW / DIFFUSION.k)} / T;
    float fd = ${f(DIFFUSION.rhoW * DIFFUSION.rv)} * T / (dv * es);
    return 1.0 / (fk + fd);
}
float pdEvapDepthKm(float tC, float rhPct, float rate, float baseKm) {
    float deficit = 1.0 - clamp(rhPct, 0.0, 100.0) / 100.0;
    if (deficit <= 0.0001) return 1.0e6;
    float d0 = pdMedianDropMm(rate);
    float v0 = ${f(DROP.vA)} * pow(d0, ${f(DROP.vB)});
    float re = v0 * d0 * 0.001 / ${f(DIFFUSION.nuAir)};
    float f0 = ${f(DIFFUSION.ventA)} + ${f(DIFFUSION.ventB * Math.cbrt(DIFFUSION.schmidt))} * sqrt(re);
    float r0 = d0 * 0.0005;
    float g = pdGrowthG(tC - ${f(DRY_LAPSE_K_PER_KM * 0.5)} * baseKm);
    float d2 = 2.0 * baseKm * 1000.0 * ${f(DROP.vA * Math.pow(2000, DROP.vB))} * pow(r0, ${f(2 + DROP.vB)})
             / (${f((3 + DROP.vB) / 2)} * g * f0 * deficit);
    return sqrt(d2) * 0.001;
}
float pdSurvivingMass(float dKm, float evapKm) {
    float q = dKm / evapKm;
    float x = 1.0 - q * q;
    if (x <= 0.0) return 0.0;
    return pow(x, ${f(3 / ((3 + DROP.vB) / 2))});
}
float pdExtinctionPerKm(float rate, float snowFrac) {
    if (rate < ${f(DROP.rateFloor)}) return 0.0;
    return ${f(EXTINCTION.a)} * pow(rate, ${f(EXTINCTION.b)}) * (1.0 + ${f(EXTINCTION.snowGain - 1)} * snowFrac);
}
float pdShaftExtinctionPerKm(float rate, float snowFrac, float mass) {
    if (mass <= 0.0) return 0.0;
    return pdExtinctionPerKm(rate, snowFrac) * pow(mass, ${f(EXTINCTION_MASS_EXP)});
}
`;

/** The underside dimming for the decal FRAGMENT shader (earth-skin.js
 *  CLOUD_FRAG under DECAL_BEND). Kept apart from CLOUD_BASE_GLSL so the
 *  fragment stage does not compile the LCL code it never calls. */
export const CLOUD_UNDERSIDE_GLSL = /* glsl */`
float pdCloudBaseDimming(float cover) {
    float tau = ${f(DECK_OPTICS.tauFull)} * clamp(cover, 0.0, 1.0);
    float T = 1.0 / (1.0 + 0.75 * (1.0 - ${f(DECK_OPTICS.g)}) * tau);
    if (T >= 0.5) return 1.0;
    return T / (1.0 - T);
}
`;

/** The mid/high shells' altitude (deckShellAltKm), for CLOUD_VERT. Loops over
 *  a fixed count; `deck` 1 = mid, 2 = high. Kept apart from CLOUD_BASE_GLSL
 *  (whose transliteration is scalar-only). */
export const DECK_SHELL_GLSL = /* glsl */`
float pdDeckProfile(float altKm, float base, float top) {
    float md = 0.5 * (base + top);
    float hs = max(0.5 * (top - base), 0.001);
    return 1.0 - smoothstep(0.65, 1.0, abs(altKm - md) / hs);
}
float pdDeckDensity(float altKm, float deck, float topKm, float conf) {
    float base = deck < 1.5 ? ${f(DECK_ALTITUDE_KM.mid.base)} : ${f(DECK_ALTITUDE_KM.high.base)};
    float top = deck < 1.5 ? ${f(DECK_ALTITUDE_KM.mid.top)} : ${f(DECK_ALTITUDE_KM.high.top)};
    float p = pdDeckProfile(altKm, base, top);
    if (topKm > 0.0 && conf > 0.0) {
        float capped = 1.0 - smoothstep(topKm - ${f(OBS_TOP_FADE_KM)}, topKm + ${f(MARCH_CAP.aboveKm)}, altKm);
        p = p + (p * capped - p) * conf;
        if (deck > 1.5) {
            float anvil = smoothstep(${f(MARCH_CAP.anvilFromKm)}, ${f(MARCH_CAP.anvilFullKm)}, topKm) * conf;
            p = p + anvil * pdDeckProfile(altKm, topKm - ${f(MARCH_CAP.anvilDepthKm)}, topKm) * ${f(MARCH_CAP.anvilGain)};
        }
    }
    return p;
}
float pdDeckShellAltKm(float deck, float topKm, float conf, float bend) {
    float nominal = deck < 1.5 ? ${f(DECK_ALTITUDE_KM.mid.mid)} : ${f(DECK_ALTITUDE_KM.high.mid)};
    if (bend < 0.5 || topKm <= 0.0 || conf <= 0.0) return nominal;
    float m = 0.0;
    float mz = 0.0;
    for (int i = 0; i < ${DECK_QUAD.n}; i++) {
        float z = ${f(DECK_QUAD.fromKm)} + (float(i) + 0.5) * ${f((DECK_QUAD.toKm - DECK_QUAD.fromKm) / DECK_QUAD.n)};
        float p = pdDeckDensity(z, deck, topKm, conf);
        m = m + p;
        mz = mz + p * z;
    }
    if (m <= 0.0) return nominal;
    float freeKm = deck < 1.5 ? ${f(DECK_FREE.mid.km)} : ${f(DECK_FREE.high.km)};
    float freeMass = deck < 1.5 ? ${f(DECK_FREE.mid.mass)} : ${f(DECK_FREE.high.mass)};
    float w = smoothstep(0.0, ${f(DECK_VANISH)}, m * ${f((DECK_QUAD.toKm - DECK_QUAD.fromKm) / DECK_QUAD.n)} / freeMass);
    return nominal + (mz / m - freeKm) * w;
}
`;
