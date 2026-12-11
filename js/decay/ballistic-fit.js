/**
 * ballistic-fit.js — calibrate a satellite's drag coefficient B = C_D·A/m
 * from the decay rate its OWN element set reports (DECAY_BRIEF_PLAN.md §3,
 * gap B, without the element-set history that plan assumed it needed).
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY: msis-drag.js turns TLE B* into B with the SGP4 reference conversion
 * (B = 12.74·B*). B* is a fit parameter of SGP4's STATIC power-law
 * atmosphere, so when the real thermosphere is thinner than SGP4's (low
 * solar flux), the fit drives B* down — and that B, put through
 * NRLMSISE-00, under-predicts the decay. MEASURED on 2026-12-01 on six
 * real element sets from production's /api/celestrak/tle (F10.7 ≈ 103):
 * the B*-derived B reproduced 31–61 % of the decay each element set itself
 * reports (ISS 7 vs 24 m/day, CSS 27 vs 81 m/day) — the console's 72 h
 * numbers were low by ×1.6–3.3. (tests/fleet-drag-outlook-fit.mjs keeps
 * that table as a fixture.)
 *
 * WHAT: every GP element set carries MEAN_MOTION_DOT = ṅ/2 (rev/day²),
 * the mean-motion rate the orbit determination saw. Mean motion and
 * semi-major axis are tied by n² a³ = μ, so the decay the tracking saw is
 *     ȧ_obs = −(2/3) · a · ṅ / n.
 * The orbit-averaged decay rate is EXACTLY linear in B at a fixed orbit
 * and density (msis-drag.js `orbitAverageRates`: ȧ ∝ ρ·B), so the B that
 * makes NRLMSISE-00 reproduce ȧ_obs under the space weather that actually
 * prevailed over the fit window is closed-form:
 *     B_fit = B_ref · ȧ_obs / ȧ_model(B_ref),
 * with ȧ_model the duration-weighted mean over the window's driver
 * segments. No iteration, no history. B_fit also ABSORBS NRLMSISE-00's
 * level bias for this orbit at these conditions (latitude, local time,
 * the model's own error) — which is why a geometry-aware density was
 * measured and NOT built first (the level effect it fixes, 5–19 %, is
 * absorbed here; the part B_fit cannot absorb is the RELATIVE storm
 * response, which geometry changed by only a few %).
 *
 * WHAT IT IS NOT: ṅ is itself an orbit-determination output over some
 * fit span (typically a day or two) and its error is not published.
 * `NDOT_FIT.sigmaFrac` is an ASSUMPTION (`verified: false`) until the
 * Decay Brief backtest measures it on re-entered satellites. A
 * manoeuvring satellite (a raise inside the fit span) reports a
 * meaningless ṅ — the guards below refuse what they can see, and the
 * fit is always reported with its source so a refused one says why.
 *
 * PURE: no fetch, no DOM, no WASM, no ambient time. The MSIS provider and
 * the fit-window schedule are injected.
 * Gate: node tests/fleet-drag-outlook-fit.mjs
 */

import { orbitAverageRates, makeRhoInterp, RE_KM } from '../operations/msis-drag.js';

const MU_KM3_S2 = 398600.8;          // WGS-72, matches msis-drag.js / SGP4

/** The fit's assumptions — every one is printed beside the result. */
export const NDOT_FIT = Object.freeze({
    windowDays: 1,          // ṅ describes ~the day before epoch
    maxAgeDays: 7,          // older elements: the fit describes another week
    ratioMin: 0.2,          // B_fit / B_TLE outside this ⇒ refuse (manoeuvre,
    ratioMax: 8,            //   bad fit); measured real range 1.6–3.3
    minObservedFrac: 0.5,   // at least half the window's Ap must be observed
    sigmaFrac: 0.2,         // ASSUMPTION — ṅ's error is not published
    verified: false,
});

/**
 * ṅ/2 in rev/day² from a normalised OMM record (`mean_motion_dot`) or a
 * TLE line 1 (columns 34–43, e.g. " .00012000" or "-.00000123").
 * null when absent or unparseable.
 */
export function ndotHalf(tle) {
    const v = Number(tle?.mean_motion_dot);
    if (tle?.mean_motion_dot != null && Number.isFinite(v)) return v;
    const l1 = tle?.line1;
    if (typeof l1 !== 'string' || l1.length < 43) return null;
    const f = l1.substring(33, 43).trim();
    if (!/^[+-]?\d*\.\d+$/.test(f)) return null;
    const x = Number(f);
    return Number.isFinite(x) ? x : null;
}

/** Mean motion (rev/day) from an OMM record or TLE line 2 (cols 53–63). */
export function meanMotionRevDay(tle) {
    const v = Number(tle?.mean_motion);
    if (tle?.mean_motion != null && Number.isFinite(v) && v > 0) return v;
    const l2 = tle?.line2;
    if (typeof l2 !== 'string' || l2.length < 63) return null;
    const x = Number(l2.substring(52, 63));
    return Number.isFinite(x) && x > 0 ? x : null;
}

/** Semi-major axis (km) from mean motion (rev/day). */
export function smaFromMeanMotion(nRevDay) {
    const nRad = nRevDay * 2 * Math.PI / 86400;
    return Math.cbrt(MU_KM3_S2 / (nRad * nRad));
}

/** The decay the tracking saw: ȧ = −(2/3)·a·ṅ/n, km/day (negative = decay). */
export function observedAdotKmDay({ meanMotion, ndotHalf: nd2 }) {
    if (!(meanMotion > 0) || !Number.isFinite(nd2)) return null;
    const a = smaFromMeanMotion(meanMotion);
    return -(2 / 3) * a * (2 * nd2) / meanMotion;
}

/**
 * Duration-weighted mean of the model's orbit-averaged ȧ over a schedule
 * at a FIXED orbit (the fit window is a day: the orbit barely moves).
 */
export function modelAdotOverSchedule({ aKm, e, bc, schedule, profileFor }) {
    let sumW = 0, sumA = 0;
    for (const seg of schedule.segments) {
        const w = seg.t1Ms - seg.t0Ms;
        if (!(w > 0)) continue;
        const p = profileFor({
            f107: seg.f107, f107a: seg.f107a, ap: seg.ap, apArray: seg.apArray,
            dateMs: (seg.t0Ms + seg.t1Ms) / 2,
        });
        if (!p) return null;
        const { adotKmDay } = orbitAverageRates(aKm, e, bc, makeRhoInterp(p));
        sumW += w; sumA += w * adotKmDay;
    }
    return sumW > 0 ? sumA / sumW : null;
}

/**
 * Fit B from ṅ. Returns the B to fly and SAYS where it came from.
 *
 * @param {object} o
 * @param {object} o.tle           normalised record (OMM) or {line1,line2}
 * @param {number} o.bRef          the B*-derived B (msis-drag ballisticFromTle)
 * @param {number} o.bRefSigmaFrac its σ (0.35 TLE / 0.60 default)
 * @param {object} o.schedule      driver schedule over the fit window
 *                                 [epoch − windowDays, epoch]
 * @param {number} o.observedFrac  share of that window's Ap that is OBSERVED
 * @param {Function} o.profileFor  injected MSIS provider
 * @param {number} o.nowMs         for the element-age guard
 * @param {number} [o.epochMs]
 * @returns {{ bc, sigmaFrac, source: 'ndot-fit'|'tle-bstar'|'omm-bstar'|'default',
 *            ratio: number|null, adotObsKmDay: number|null,
 *            adotModelKmDay: number|null, reason: string|null }}
 */
export function fitBallisticFromNdot({
    tle, bRef, bRefSigmaFrac = 0.35, bRefSource = 'tle-bstar',
    schedule, observedFrac = 1, profileFor, nowMs, epochMs,
}) {
    const fallback = (reason, extra = {}) => ({
        bc: bRef, sigmaFrac: bRefSigmaFrac, source: bRefSource,
        ratio: null, adotObsKmDay: null, adotModelKmDay: null, reason, ...extra,
    });
    if (!(bRef > 0)) return fallback('no-reference-b');
    const n = meanMotionRevDay(tle);
    const nd2 = ndotHalf(tle);
    if (n == null || nd2 == null) return fallback('no-ndot');
    if (!(nd2 > 0)) return fallback('no-decay-signal');
    const ep = Number.isFinite(epochMs) ? epochMs : Number(tle?.epoch_ms);
    if (Number.isFinite(ep) && Number.isFinite(nowMs) && (nowMs - ep) / 86400e3 > NDOT_FIT.maxAgeDays) {
        return fallback('stale-elements');
    }
    if (!schedule?.segments?.length || typeof profileFor !== 'function') return fallback('no-drivers');
    if (!(observedFrac >= NDOT_FIT.minObservedFrac)) return fallback('no-observed-drivers');

    const adotObs = observedAdotKmDay({ meanMotion: n, ndotHalf: nd2 });
    const aKm = smaFromMeanMotion(n);
    // Eccentricity from perigee/apogee when given, else 0 (near-circular).
    const per = Number(tle?.perigee_km), apo = Number(tle?.apogee_km);
    const ecc = Number.isFinite(Number(tle?.eccentricity))
        ? Number(tle.eccentricity)
        : (Number.isFinite(per) && Number.isFinite(apo) ? Math.max(0, (apo - per) / (2 * aKm)) : 0);
    const adotModel = modelAdotOverSchedule({ aKm, e: ecc, bc: bRef, schedule, profileFor });
    if (!(adotModel < -1e-12)) return fallback('model-no-drag', { adotObsKmDay: adotObs });
    const ratio = adotObs / adotModel;
    if (!(ratio >= NDOT_FIT.ratioMin && ratio <= NDOT_FIT.ratioMax)) {
        return fallback('inconsistent-ndot', { ratio, adotObsKmDay: adotObs, adotModelKmDay: adotModel });
    }
    return {
        bc: bRef * ratio,
        sigmaFrac: NDOT_FIT.sigmaFrac,
        source: 'ndot-fit',
        ratio,
        adotObsKmDay: adotObs,
        adotModelKmDay: adotModel,
        reason: null,
        perigeeKm: aKm * (1 - ecc) - RE_KM,
    };
}

export const FIT_REASONS = Object.freeze({
    'no-reference-b': 'no usable B* to start from',
    'no-ndot': 'the element set carries no mean-motion rate',
    'no-decay-signal': 'the element set reports no decay (ṅ ≤ 0 — manoeuvring, or above the drag)',
    'stale-elements': `elements older than ${NDOT_FIT.maxAgeDays} days`,
    'no-drivers': 'no space-weather history for the fit window',
    'no-observed-drivers': 'less than half the fit window has observed Ap',
    'model-no-drag': 'the model has no measurable drag at this altitude',
    'inconsistent-ndot': `ṅ implies a drag coefficient outside ${NDOT_FIT.ratioMin}–${NDOT_FIT.ratioMax}× the B* value (a manoeuvre or a poor fit)`,
});
