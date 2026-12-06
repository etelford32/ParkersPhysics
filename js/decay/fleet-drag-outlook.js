/**
 * fleet-drag-outlook.js — the next 72 h of drag for each fleet asset,
 * driven by the FORECAST, not by today's indices held constant.
 * ═══════════════════════════════════════════════════════════════════════════
 * Until this module the Operations risk outlook projected perigee at
 * 6 / 24 / 72 h by holding the orbit-averaged decay rate of ONE index
 * state (the sim-time F10.7 / Ap) constant across the horizon. A storm
 * forecast for tomorrow therefore changed nothing in tonight's 72 h row.
 * This module walks the SAME decay integrator (js/operations/msis-drag.js
 * `integrateDecay`, through js/decay/scheduled-decay.js) through a driver
 * schedule assembled from the feeds NOAA already publishes:
 *
 *   ap,     priority order  1. observed 3-hourly Ap (planetary K → Ap)
 *                           2. SWPC 3-day Kp forecast (3-hourly)
 *                           3. SWPC 45-day Ap forecast (daily)
 *   F10.7,  priority order  1. observed daily flux
 *                           2. SWPC 45-day F10.7 forecast
 *   + an optional STORM SCENARIO (the console's what-if presets), spliced
 *     over the forecast as max(scenario, forecast) and labelled as such.
 *
 * The SWPC 3-day forecast is issued by forecasters who already fold in
 * WSA–Enlil CME arrivals; that is the CME information in this outlook.
 * Our own flux-rope ensemble is NOT a driver here (it predicts Bz, and no
 * verified Bz → Ap mapping exists in this repo).
 *
 * WHAT IS REPORTED, per asset (all in the integrator's own units):
 *   • perigee at each horizon, with a band;
 *   • ALONG-TRACK DRIFT: how far the satellite runs ahead of (or behind)
 *     a prediction that holds TODAY's space weather — the error an
 *     operator's stale-drag propagation accumulates. From the mean
 *     motion n = √(μ/a³): δn = −(3n/2a)·δa, so
 *         Δs(t) = a·∫ δn dt = −(3/2)·n₀·∫₀ᵗ [a(τ) − a_ref(τ)] dτ,
 *     where a_ref is a SECOND integration of the same orbit with the
 *     drivers held at their t = 0 state on the same step boundaries — so
 *     it keeps the satellite sinking into denser air (a straight line
 *     a₀ + ȧ₀·τ does not, and read a quiet day as tens of metres of
 *     drift). Positive = AHEAD (more drag → lower orbit → faster).
 *     Δs ≡ 0 when the drivers do not change (gated, bit-exact).
 *   • the peak drag rate over the window relative to the rate at t = 0,
 *     and when it occurs.
 *
 * THE BAND combines two spreads in quadrature on each derived quantity:
 *   • ballistic coefficient: B from TLE B* carries ±35 % (±60 % default
 *     B) — msis-drag.js `ballisticFromTle`. Over 72 h the perigee loss
 *     and the drift are LINEAR in B to well under 1 %, so this term is
 *     analytic (gated against a direct re-run);
 *   • forecast drivers: every FORECAST and SCENARIO Ap slot shifted by
 *     ±DRIVER_SPREAD.kp Kp units (observed slots untouched). The ±1 Kp
 *     is an ASSUMPTION (verified: false), not a published SWPC error.
 *
 * PURE: no fetch, no DOM, no WASM, no ambient time. The MSIS provider is
 * injected (js/decay/msis-profile.js wraps the committed WASM).
 * Gate: node tests/fleet-drag-outlook.mjs
 */

import { buildDriverSchedule, SLOT_MS, DAY_MS } from './driver-schedule.js';
import { scheduledDecay } from './scheduled-decay.js';
import { RE_KM } from '../operations/msis-drag.js';
import { kpToAp } from '../ring-current-model.js';

export const OUTLOOK_HORIZONS_H = Object.freeze([6, 24, 72]);
export const OUTLOOK_WINDOW_H = 72;

const MU_KM3_S2 = 398600.8;          // WGS-72, matches msis-drag.js MU_SI

/** The driver-forecast spread. An ASSUMPTION, disclosed on the page. */
export const DRIVER_SPREAD = Object.freeze({
    kp: 1,
    verified: false,
    note: 'Forecast and scenario Ap slots shifted by ±1 Kp unit. A stated ' +
          'assumption for the band, not SWPC\'s published forecast error.',
});

/* ─── Kp ⇄ Ap on the standard thirds table ──────────────────────── */

// ring-current-model.js kpToAp is the ONE table (Kp in thirds → Ap).
const AP_THIRDS = Array.from({ length: 28 }, (_, i) => kpToAp(i / 3));

/** Ap → Kp, linear between the thirds of the standard table. */
export function apToKp(ap) {
    if (!Number.isFinite(ap)) return null;
    if (ap <= AP_THIRDS[0]) return 0;
    for (let i = 1; i < AP_THIRDS.length; i++) {
        if (ap <= AP_THIRDS[i]) {
            const f = (ap - AP_THIRDS[i - 1]) / (AP_THIRDS[i] - AP_THIRDS[i - 1]);
            return (i - 1 + f) / 3;
        }
    }
    return 9;
}

/** Ap → Kp (linear in thirds), clamped to [0, 9], back to Ap the same way. */
function kpToApLinear(kp) {
    const x = Math.max(0, Math.min(9, kp)) * 3;
    const i = Math.min(26, Math.floor(x));
    const f = x - i;
    return AP_THIRDS[i] * (1 - f) + AP_THIRDS[i + 1] * f;
}

/** Shift an Ap value by dKp Kp units on the standard table. */
export function shiftApByKp(ap, dKp) {
    if (!Number.isFinite(ap)) return ap;
    return kpToApLinear(apToKp(ap) + dKp);
}

/* ─── Feed normalisers (route body OR the raw SWPC product) ─────── */

function toMs(v) {
    if (v == null) return NaN;
    if (Number.isFinite(v)) return v;
    const s = String(v).trim();
    if (!s) return NaN;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(`${s}T00:00:00Z`);
    const iso = s.replace(' ', 'T');
    return Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`);
}

/**
 * /api/noaa/ap-history body → { observed, predicted } point lists
 * ([{ tMs, value }], value = Ap). Unknown shapes return empty lists.
 */
export function normalizeApHistory(body) {
    const rows = body?.data?.rows ?? body?.rows;
    const out = { observed: [], predicted: [] };
    if (!Array.isArray(rows)) return out;
    for (const r of rows) {
        const tMs = toMs(r?.t);
        const v = Number(r?.ap);
        if (!Number.isFinite(tMs) || !Number.isFinite(v) || v < 0 || v > 400) continue;
        (r.kind === 'predicted' ? out.predicted : out.observed).push({ tMs, value: v });
    }
    out.observed.sort((a, b) => a.tMs - b.tMs);
    out.predicted.sort((a, b) => a.tMs - b.tMs);
    return out;
}

/**
 * The SWPC 3-day Kp forecast → { forecast, observed, issuedMs }, values
 * converted to Ap. Accepts /api/noaa/forecast-3day's body
 * ({ data: { entries: [{ t_utc, kp }] } }, forecast bins only) or SWPC's
 * own products table (noaa-planetary-k-index-forecast.json: a header row
 * then [time_tag, kp, observed|estimated|predicted, scale] rows), which is
 * CORS-open and is the browser-direct fallback when the edge is refused.
 * The OBSERVED planetary K table (noaa-planetary-k-index.json) has no
 * observed/predicted column: pass { defaultKind: 'observed' } and its rows
 * land in `observed`.
 */
export function normalizeKpForecast(body, { defaultKind = 'predicted' } = {}) {
    const out = { forecast: [], observed: [], issuedMs: null };
    const push = (list, tMs, kp) => {
        if (Number.isFinite(tMs) && Number.isFinite(kp) && kp >= 0 && kp <= 9) {
            // SWPC prints thirds to two decimals (6.67 = 7−); snap those
            // back onto the third so the table's own Ap comes out.
            const x = kp * 3, r = Math.round(x);
            const k = Math.abs(x - r) < 0.05 ? r / 3 : kp;
            list.push({ tMs, value: kpToApLinear(k), kp });
        }
    };
    if (Array.isArray(body) && Array.isArray(body[0])) {
        const head = body[0].map(h => String(h).toLowerCase());
        const tI = head.findIndex(h => h.includes('time') || h.includes('tag'));
        const kI = head.findIndex(h => h === 'kp' || h.includes('k_index'));
        const oI = head.findIndex(h => h.includes('observed'));
        if (tI < 0 || kI < 0) return out;
        for (const row of body.slice(1)) {
            if (!Array.isArray(row)) continue;
            const kind = oI >= 0 ? String(row[oI] ?? '').toLowerCase() : defaultKind;
            push(kind === 'predicted' ? out.forecast : out.observed, toMs(row[tI]), parseFloat(row[kI]));
        }
    } else if (Array.isArray(body) && body[0] && typeof body[0] === 'object') {
        // SWPC's JSON-format products (SCN 26-21) as objects.
        for (const row of body) {
            const kind = String(row.observed ?? row.kind ?? defaultKind).toLowerCase();
            const kp = parseFloat(row.kp ?? row.Kp ?? row.kp_index);
            push(kind === 'predicted' ? out.forecast : out.observed, toMs(row.time_tag ?? row.t_utc), kp);
        }
    } else {
        const entries = body?.data?.entries ?? body?.entries;
        if (Array.isArray(entries)) for (const e of entries) push(out.forecast, toMs(e?.t_utc), Number(e?.kp));
        const issued = toMs(body?.data?.issued);
        if (Number.isFinite(issued)) out.issuedMs = issued;
    }
    out.forecast.sort((a, b) => a.tMs - b.tMs);
    out.observed.sort((a, b) => a.tMs - b.tMs);
    return out;
}

/** /api/noaa/f107-history body → { observed, predicted } daily points. */
export function normalizeF107History(body) {
    const rows = body?.data?.rows ?? body?.rows;
    const out = { observed: [], predicted: [] };
    if (!Array.isArray(rows)) return out;
    for (const r of rows) {
        const tMs = toMs(r?.date ?? r?.t);
        const v = Number(r?.flux_sfu ?? r?.f107);
        if (!Number.isFinite(tMs) || !Number.isFinite(v) || v < 40 || v > 500) continue;
        (r.kind === 'predicted' ? out.predicted : out.observed).push({ tMs, value: v });
    }
    out.observed.sort((a, b) => a.tMs - b.tMs);
    out.predicted.sort((a, b) => a.tMs - b.tMs);
    return out;
}

/* ─── Schedules ─────────────────────────────────────────────────── */

export const SOURCE_LABELS = Object.freeze({
    'ap-observed':    'observed Ap',
    'kp-observed':    'observed Kp (3-day product)',
    'kp-3day':        'SWPC 3-day Kp forecast',
    'ap-45day':       'SWPC 45-day Ap forecast',
    'f107-observed':  'observed F10.7',
    'f107-45day':     'SWPC 45-day F10.7 forecast',
    'scenario':       'storm scenario (what-if)',
    'held':           'held (no data)',
});

const FORECAST_SOURCES = new Set(['kp-3day', 'ap-45day', 'scenario']);

// First source in priority order that has a point covering tMs.
function lookupAp(sources, tMs) {
    for (const s of sources) {
        const span = s.apSpanMs ?? SLOT_MS;
        for (const p of s.ap ?? []) {
            if (p.tMs <= tMs && tMs < p.tMs + span) return { value: p.value, name: s.name };
        }
    }
    return null;
}

/**
 * Assemble the mid / lo / hi driver schedules over [nowMs, nowMs + window].
 *
 * @param {object}   o
 * @param {number}   o.nowMs
 * @param {object}   [o.ap]    normalizeApHistory output
 * @param {object}   [o.kp]    normalizeKpForecast output
 * @param {object}   [o.f107]  normalizeF107History output
 * @param {object}   [o.storm] { name, startMs, ap: number[] 3-hourly } — a
 *                   scenario series; spliced as max(storm, forecast)
 * @param {number}   [o.windowH=72]
 * @returns {null | { mid, lo, hi, startMs, endMs, coverage }}
 *   coverage: hours of the window per ap / F10.7 source (mid schedule).
 *   null when no source supplies any ap or any F10.7.
 */
export function buildOutlookSchedules({ nowMs, ap = null, kp = null, f107 = null, storm = null, windowH = OUTLOOK_WINDOW_H }) {
    if (!Number.isFinite(nowMs)) return null;
    const startMs = nowMs;
    // One spare slot past the window so the last horizon lands inside it.
    const endMs = nowMs + windowH * 3600e3 + SLOT_MS;

    const apSources = [
        { name: 'ap-observed', ap: ap?.observed ?? [] },
        { name: 'kp-observed', ap: kp?.observed ?? [] },
        { name: 'kp-3day',     ap: kp?.forecast ?? [] },
        { name: 'ap-45day',    ap: ap?.predicted ?? [], apSpanMs: SLOT_MS },
    ].filter(s => s.ap.length);
    const f107Sources = [
        { name: 'f107-observed', f107: f107?.observed ?? [] },
        { name: 'f107-45day',    f107: f107?.predicted ?? [] },
    ].filter(s => s.f107.length);
    if (!apSources.length || !f107Sources.length) return null;

    // The scenario becomes the top-priority ap source, max'd against what
    // the forecast already says in each slot — a what-if storm never
    // LOWERS a forecast storm.
    let scenario = null;
    if (storm && Number.isFinite(storm.startMs) && Array.isArray(storm.ap) && storm.ap.length) {
        const s0 = Math.floor(storm.startMs / SLOT_MS) * SLOT_MS;
        scenario = {
            name: 'scenario',
            ap: storm.ap.map((v, k) => {
                const tMs = s0 + k * SLOT_MS;
                const under = lookupAp(apSources, tMs);
                return { tMs, value: Math.max(v, under?.value ?? 0) };
            }).filter(p => Number.isFinite(p.value)),
        };
    }
    const ordered = scenario ? [scenario, ...apSources] : apSources;

    const shifted = (dKp) => ordered.map(s => FORECAST_SOURCES.has(s.name)
        ? { ...s, ap: s.ap.map(p => ({ tMs: p.tMs, value: shiftApByKp(p.value, dKp) })) }
        : s);
    const build = (apSrc) => buildDriverSchedule({
        startMs, endMs,
        sources: [...apSrc.map(s => ({ name: s.name, ap: s.ap, apSpanMs: s.apSpanMs })), ...f107Sources],
        f107Step: 1, apStep: 1,
    });
    const mid = build(ordered);
    const lo = build(shifted(-DRIVER_SPREAD.kp));
    const hi = build(shifted(+DRIVER_SPREAD.kp));
    if (!mid || !lo || !hi) return null;

    // Coverage inside the window only (the schedule's own provenance
    // already counts exactly [startMs, endMs), minus the spare slot).
    const coverage = { ap: {}, f107: {} };
    for (const seg of mid.segments) {
        const t0 = seg.t0Ms, t1 = Math.min(seg.t1Ms, nowMs + windowH * 3600e3);
        if (t1 <= t0) continue;
        const h = (t1 - t0) / 3600e3;
        coverage.ap[seg.src.ap] = (coverage.ap[seg.src.ap] ?? 0) + h;
        coverage.f107[seg.src.f107] = (coverage.f107[seg.src.f107] ?? 0) + h;
    }
    return { mid, lo, hi, startMs, endMs, windowH, coverage, hasScenario: !!scenario };
}

/**
 * Memoise an MSIS provider by driver state + season bucket so a whole
 * fleet × three schedules costs one provider call per DISTINCT state
 * (scheduledDecay keeps its cache per call).
 */
export function memoProfileProvider(profileFor) {
    const cache = new Map();
    const fn = (args) => {
        const key = `${args.f107}|${args.f107a}|${(args.apArray ?? [args.ap]).join(',')}|${Math.floor(args.dateMs / (15 * DAY_MS))}`;
        if (cache.has(key)) return cache.get(key);
        const p = profileFor(args);
        cache.set(key, p);
        return p;
    };
    fn.calls = () => cache.size;
    return fn;
}

/* ─── Per-asset outlook ─────────────────────────────────────────── */

// Linear interpolation of the integrator's track at tDays; past its end
// (re-entry) the last point holds.
function trackAt(track, tDays, key) {
    if (tDays <= track[0].tDays) return track[0][key];
    for (let i = 1; i < track.length; i++) {
        if (track[i].tDays >= tDays) {
            const a = track[i - 1], b = track[i];
            const f = (tDays - a.tDays) / (b.tDays - a.tDays || 1);
            return a[key] + (b[key] - a[key]) * f;
        }
    }
    return track[track.length - 1][key];
}

/**
 * Run one schedule for one asset; returns the trajectory sampled at the
 * horizons plus the along-track drift. `track` points carry aKm.
 */
/**
 * The schedule with every segment's driver STATE replaced by the first
 * segment's, keeping its time cuts — "today's space weather, held".
 * Identical segment keys mean the reference walks the same profile; when
 * the drivers really are constant the two integrations are bit-identical.
 */
export function heldSchedule(schedule) {
    const s0 = schedule.segments[0];
    const { t0Ms: _a, t1Ms: _b, ...state } = s0;
    return {
        ...schedule,
        segments: schedule.segments.map(g => ({ ...state, t0Ms: g.t0Ms, t1Ms: g.t1Ms })),
    };
}

const withA = (track) => track.map(p => ({ ...p, aKm: RE_KM + (p.perigeeKm + p.apogeeKm) / 2 }));

function runOne({ perigeeKm, apogeeKm, bc, schedule, profileFor, horizonsH, windowH }) {
    const run = (sched) => scheduledDecay({
        perigeeKm, apogeeKm, bc, schedule: sched, profileFor,
        maxDays: windowH / 24, record: true,
    });
    const res = run(schedule);
    const ref = res ? run(heldSchedule(schedule)) : null;
    if (!res || !ref) return null;
    const track = withA(res.track);
    const refTrack = withA(ref.track);
    const a0 = track[0].aKm;
    const adot0 = res.dadtKmDay;              // km/day at t = 0 (≤ 0)
    const n0 = Math.sqrt(MU_KM3_S2 / (a0 * a0 * a0)) * 86400;    // rad/day
    const aRef = (tDays) => trackAt(refTrack, tDays, 'aKm');

    // Cumulative ∫(a − a_ref) dτ on the integrator's own steps (km·day).
    const cum = [0];
    for (let i = 1; i < track.length; i++) {
        const p = track[i - 1], q = track[i];
        const dp = p.aKm - aRef(p.tDays);
        const dq = q.aKm - aRef(q.tDays);
        cum.push(cum[i - 1] + 0.5 * (dp + dq) * (q.tDays - p.tDays));
    }
    const lastT = track[track.length - 1].tDays;
    const driftKm = (tDays) => {
        // Past a re-entry the drift is undefined — report null.
        if (res.reentered && tDays > lastT) return null;
        // No measurable drag: the integrator stopped at t = 0 and the
        // orbit is unchanged, so there is nothing to drift against.
        if (track.length < 2) return 0;
        let i = 1;
        while (i < track.length && track[i].tDays < tDays) i++;
        if (i >= track.length) i = track.length - 1;
        const p = track[i - 1], q = track[i];
        const f = q.tDays > p.tDays ? Math.min(1, Math.max(0, (tDays - p.tDays) / (q.tDays - p.tDays))) : 0;
        const dp = p.aKm - aRef(p.tDays);
        const dAt = dp + ((q.aKm - aRef(q.tDays)) - dp) * f;
        const integral = cum[i - 1] + 0.5 * (dp + dAt) * (tDays - p.tDays);
        return -1.5 * n0 * integral + 0;        // + 0 turns −0 into 0
    };

    // Peak instantaneous drag rate across the window, from the step-wise
    // ȧ — relative to the t = 0 rate.
    let peak = { ratio: 1, tDays: 0 };
    if (adot0 < -1e-12) {
        for (let i = 1; i < track.length; i++) {
            const dt = track[i].tDays - track[i - 1].tDays;
            if (dt <= 0) continue;
            const rate = (track[i].aKm - track[i - 1].aKm) / dt;
            const ratio = rate / adot0;
            if (ratio > peak.ratio) peak = { ratio, tDays: track[i - 1].tDays };
        }
    }

    const horizons = horizonsH.map(h => {
        const tDays = h / 24;
        const reached = !res.reentered || tDays <= lastT;
        return {
            hours: h,
            perigeeKm: reached ? trackAt(track, tDays, 'perigeeKm') : null,
            driftKm: driftKm(tDays),
            reentered: !reached,
        };
    });
    return {
        horizons, perigee0Km: track[0].perigeeKm, adot0KmDay: adot0,
        peakRateRatio: peak.ratio, peakRateAtH: peak.tDays * 24,
        reentered: res.reentered, reentryMs: res.reentryMs,
        profiles: res.profiles, heldDays: res.heldDays,
        stable: !(adot0 < -1e-12),
    };
}

const quad = (...xs) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0));

/**
 * The storm-driven outlook for one asset.
 *
 * @param {object} o
 * @param {number} o.perigeeKm, o.apogeeKm, o.bc       B = C_D·A/m, m²/kg
 * @param {number} [o.bcSigmaFrac=0.35]
 * @param {object} o.schedules   buildOutlookSchedules output
 * @param {Function} o.profileFor   injected MSIS provider (memoised)
 * @param {number[]} [o.horizonsH]
 * @returns {null | {
 *   horizons: [{ hours, perigeeKm, perigeeLowKm, perigeeHighKm, lossM,
 *                lossLowM, lossHighM, driftKm, driftLowKm, driftHighKm,
 *                reentered }],
 *   adot0KmDay, peakRateRatio, peakRateAtH, reentered, reentryMs, stable
 * }}  `Low/High` are the band edges (low perigee = more loss).
 */
export function assetDragOutlook({
    perigeeKm, apogeeKm, bc, bcSigmaFrac = 0.35, schedules, profileFor,
    horizonsH = OUTLOOK_HORIZONS_H,
}) {
    if (!schedules || !Number.isFinite(perigeeKm) || !(bc > 0) || typeof profileFor !== 'function') return null;
    const apo = Number.isFinite(apogeeKm) ? apogeeKm : perigeeKm;
    const common = { perigeeKm, apogeeKm: apo, bc, profileFor, horizonsH, windowH: schedules.windowH };
    const mid = runOne({ ...common, schedule: schedules.mid });
    if (!mid) return null;
    const lo = runOne({ ...common, schedule: schedules.lo });
    const hi = runOne({ ...common, schedule: schedules.hi });
    const sB = Math.max(0, Math.min(1, bcSigmaFrac));

    const horizons = mid.horizons.map((h, i) => {
        const p0 = mid.perigee0Km;
        const loss = h.perigeeKm == null ? null : Math.max(0, p0 - h.perigeeKm);
        const lossHiDrv = hi?.horizons[i].perigeeKm == null ? null : Math.max(0, p0 - hi.horizons[i].perigeeKm);
        const lossLoDrv = lo?.horizons[i].perigeeKm == null ? null : Math.max(0, p0 - lo.horizons[i].perigeeKm);
        let lossLow = null, lossHigh = null;
        if (loss != null) {
            const up = quad(loss * sB, lossHiDrv == null ? 0 : lossHiDrv - loss);
            const dn = quad(loss * sB, lossLoDrv == null ? 0 : loss - lossLoDrv);
            lossHigh = loss + up;
            lossLow = Math.max(0, loss - dn);
        }
        const d = h.driftKm;
        const dHi = hi?.horizons[i].driftKm, dLo = lo?.horizons[i].driftKm;
        let driftLow = null, driftHigh = null;
        if (d != null) {
            const spread = (x) => (x == null ? 0 : x - d);
            const a = spread(dHi), b = spread(dLo);
            driftHigh = d + quad(Math.abs(d) * sB, Math.max(a, b, 0));
            driftLow = d - quad(Math.abs(d) * sB, Math.max(-a, -b, 0));
        }
        return {
            hours: h.hours,
            perigeeKm: h.perigeeKm,
            perigeeLowKm: lossHigh == null ? null : p0 - lossHigh,
            perigeeHighKm: lossLow == null ? null : p0 - lossLow,
            lossM: loss == null ? null : loss * 1000,
            lossLowM: lossLow == null ? null : lossLow * 1000,
            lossHighM: lossHigh == null ? null : lossHigh * 1000,
            driftKm: d,
            driftLowKm: driftLow,
            driftHighKm: driftHigh,
            reentered: h.reentered || (hi?.horizons[i].reentered ?? false),
        };
    });
    return {
        horizons,
        perigee0Km: mid.perigee0Km,
        adot0KmDay: mid.adot0KmDay,
        peakRateRatio: mid.peakRateRatio,
        peakRateAtH: mid.peakRateAtH,
        reentered: mid.reentered,
        reentryMs: mid.reentryMs,
        stable: mid.stable,
        bcSigmaFrac: sB,
    };
}

/**
 * One line naming where the window's drivers came from, e.g.
 * "ap: 3 h observed Ap · 69 h SWPC 3-day Kp forecast · F10.7: …".
 */
export function describeCoverage(coverage) {
    const part = (bucket) => Object.entries(bucket ?? {})
        .sort((a, b) => b[1] - a[1])
        .map(([k, h]) => `${Math.round(h)} h ${SOURCE_LABELS[k] ?? k}`)
        .join(' · ');
    return `Ap: ${part(coverage?.ap) || 'none'}. F10.7: ${part(coverage?.f107) || 'none'}.`;
}

/** Hours of the window whose Ap is a held value (no source covered it). */
export function heldApHours(coverage) {
    return coverage?.ap?.held ?? 0;
}

/**
 * The driver schedule over a FIT window [startMs, endMs) — what the space
 * weather actually was while the tracking measured the satellite's decay
 * (js/decay/ballistic-fit.js). Same sources and priority as the outlook,
 * minus any scenario; `observedFrac` is the share of the window's Ap that
 * came from an OBSERVED source (a fit against forecast Ap is refused by
 * the caller below its threshold).
 */
export function buildFitSchedule({ startMs, endMs, ap = null, kp = null, f107 = null }) {
    if (!(Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs)) return null;
    const sources = [
        { name: 'ap-observed', ap: ap?.observed ?? [] },
        { name: 'kp-observed', ap: kp?.observed ?? [] },
        { name: 'kp-3day',     ap: kp?.forecast ?? [] },
        { name: 'ap-45day',    ap: ap?.predicted ?? [] },
        { name: 'f107-observed', f107: f107?.observed ?? [] },
        { name: 'f107-45day',    f107: f107?.predicted ?? [] },
    ].filter(s => (s.ap ?? s.f107).length);
    const schedule = buildDriverSchedule({ startMs, endMs, sources, f107Step: 1, apStep: 1 });
    if (!schedule) return null;
    let obs = 0, all = 0;
    for (const seg of schedule.segments) {
        const w = seg.t1Ms - seg.t0Ms;
        all += w;
        if (seg.src.ap === 'ap-observed' || seg.src.ap === 'kp-observed') obs += w;
    }
    return { schedule, observedFrac: all > 0 ? obs / all : 0 };
}
