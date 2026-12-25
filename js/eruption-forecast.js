/**
 * js/eruption-forecast.js — ERUPTION SCENARIOS: CMEs that have NOT happened
 * yet, drawn from today's active regions, in the shape the flux-rope kernel
 * already flies. The solar half of the prediction engine: the CME outlook
 * (js/cme-outlook.js) integrates the same rates into a probability per day;
 * this module SAMPLES them into concrete launches so a simulation can show
 * new ropes leaving the Sun, and so their Earth-impact odds can be flown.
 *
 * PURE. No DOM, no fetch, no ambient time (`nowMs` is an argument), seeded.
 * Node gate: tests/eruption-forecast.mjs.
 *
 * ── The chain (every link is the outlook's own — imported, never copied) ──
 *
 *   1. FLARE RATE — SWPC's per-region 24 h M/X probabilities → Poisson
 *      rates (`bandRates`, after `carryForwardProbabilities`), HELD CONSTANT
 *      over the horizon (persistence).
 *   2. CME ASSOCIATION — `CME_ASSOCIATION` thins flares to CMEs.
 *   3. SPEED — log-normal about the class median (`CME_SPEED`).
 *   4. WHERE — the region's position AT ITS LAUNCH TIME: synodic
 *      differential rotation (`hero-sun-model.regionAt`, the site's one
 *      law). The CME leaves radially from there and is ballistic afterwards
 *      (regions co-rotate, ropes do not). A region past the limb
 *      (|lon| > 90°) launches nothing here — the outlook's rule.
 *   5. THE ROPE — a DONKI-shaped analysis (`scenarioCmes`), so
 *      `donkiToTrainPreset` seeds it exactly as it seeds a catalogued CME
 *      (cone defaults, tilt and chirality unknown).
 *
 * ── What a scenario is, and is not ─────────────────────────────────────────
 *
 * ONE scenario is ONE possible future: a seeded draw of a Poisson process.
 * Most individual eruptions in it will not happen as drawn. It is a picture,
 * not a forecast; the forecast is the ODDS, which come from many draws
 * (`planScenarioEnsemble` → `flyPredicted` → `combineScenarioOdds`).
 *
 * Streams are keyed by (seed, region, band) and anchored at the UTC day's
 * start, so a scenario does not reshuffle as the clock advances or when
 * another region is added — launches the wall clock has passed are dropped.
 *
 * NOT SCORED. No ledger locks these yet (the outlook's own ledger scores the
 * per-day probability, a different quantity). Every surface that shows a
 * scenario or its odds must say so.
 *
 * Limits, disclosed: persistence of today's odds; only regions on the disc
 * now (new and far-side regions are missing ⇒ later hours are LOWER
 * bounds); no filament eruptions; C-class flares launch nothing; the
 * association and speed laws are the outlook's unverified ones.
 */

import { latestRegions, regionAt } from './hero-sun-model.js';
import {
    bandRates, carryForwardProbabilities, CME_ASSOCIATION, CME_SPEED, RESPONSE_GRID,
} from './cme-outlook.js';
import { donkiToTrainPreset } from './flux-rope-live.js';

export const ERUPTION_MODEL_ID = 'eruption-scenarios-v0';

const HOUR = 3600e3;
const DAY = 86400e3;
const RSUN_KM = 695_700;

/** Launch horizon: SWPC's region probabilities are a 1–3 day product. */
export const HORIZON_H = 72;
/** Cone half-angle given to a predicted CME — the outlook table's. */
export const HALF_ANGLE_DEG = RESPONSE_GRID.halfAngleDeg;
/** Speed draws are clamped to the catalogue's plausible range. */
export const SPEED_CLAMP_KMS = Object.freeze([300, 3000]);
/** Integration step for expected counts (the outlook's). */
const STEP_H = 3;

// ── Seeded randomness ───────────────────────────────────────────────────────

function hashStr(s, h = 0x811c9dc5) {
    let x = h >>> 0;
    for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
    return x >>> 0;
}

function mulberry32(a) {
    let s = a >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function utcMidnight(ms) {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** A scenario seed that is stable through one UTC day; `roll` picks another future. */
export function scenarioSeed(nowMs, roll = 0) {
    return hashStr(`${new Date(utcMidnight(nowMs)).toISOString().slice(0, 10)}|${roll | 0}`) || 1;
}

// ── Sources ────────────────────────────────────────────────────────────────

/**
 * Today's eruption sources from /api/noaa/regions rows.
 *
 * @returns {{ ok:false, reason:string } | { ok:true, sources:Array, carriedFromDay:string|null }}
 *   source = { region, latDeg, lonDeg (now), cmePerDay:{M,X}, pCme24, reg }
 *   Refuses (never an empty "quiet Sun"): 'no-time' | 'no-regions' | 'no-probabilities'.
 */
export function eruptionSources(regionRows, nowMs) {
    if (!Number.isFinite(nowMs)) return { ok: false, reason: 'no-time' };
    const carried = carryForwardProbabilities(regionRows ?? []);
    const regions = latestRegions(carried.rows, { fallbackAnchorMs: nowMs });
    if (!regions.length) return { ok: false, reason: 'no-regions' };
    const sources = [];
    for (const reg of regions) {
        const rates = bandRates(reg);
        if (!rates) continue;
        const cmePerDay = { M: rates.M * CME_ASSOCIATION.M, X: rates.X * CME_ASSOCIATION.X };
        const pos = regionAt(reg, nowMs);
        sources.push({
            region: reg.region,
            latDeg: pos.latDeg,
            lonDeg: pos.lonDeg,
            cmePerDay,
            pCme24: 1 - Math.exp(-(cmePerDay.M + cmePerDay.X)),
            pM: reg.pM, pX: reg.pX,
            reg,
        });
    }
    if (!sources.length) return { ok: false, reason: 'no-probabilities' };
    return { ok: true, sources, carriedFromDay: carried.fromDay };
}

/**
 * Expected number of CMEs launched in the horizon, per region and in all —
 * the mean of what `drawScenario` samples (gated against it).
 */
export function expectedEruptions(sources, { nowMs, horizonH = HORIZON_H } = {}) {
    const byRegion = [];
    let total = 0;
    for (const s of sources ?? []) {
        let mu = 0;
        const rate = s.cmePerDay.M + s.cmePerDay.X;
        for (let h = 0; h < horizonH; h += STEP_H) {
            const dt = Math.min(STEP_H, horizonH - h);
            const pos = regionAt(s.reg, nowMs + (h + dt / 2) * HOUR);
            if (Math.abs(pos.lonDeg) <= 90) mu += rate * dt / 24;
        }
        byRegion.push({ region: s.region, mu });
        total += mu;
    }
    return { byRegion, total, pAny: 1 - Math.exp(-total), horizonH };
}

// ── Scenario draws ─────────────────────────────────────────────────────────

/** Is a CME from (lat, lon) aimed at Earth by the cone rule the live pages use? */
export function earthDirectedAt(latDeg, lonDeg, halfAngleDeg = HALF_ANGLE_DEG) {
    return Math.hypot(latDeg, lonDeg) <= halfAngleDeg;
}

/**
 * Draw ONE scenario: the predicted eruptions between now and now + horizon.
 * Sorted by launch. Each event is a DONKI-shaped analysis plus provenance:
 *   { id, predicted:true, region, band, flareMs, timeIso (21.5 R☉ crossing),
 *     speedKms, latDeg, lonDeg (AT LAUNCH), halfAngleDeg, earthDirected }
 */
export function drawScenario(sources, { nowMs, horizonH = HORIZON_H, seed = 1 } = {}) {
    const out = [];
    if (!Number.isFinite(nowMs)) return out;
    const anchor = utcMidnight(nowMs);
    const endMs = nowMs + horizonH * HOUR;
    for (const s of sources ?? []) {
        for (const band of ['M', 'X']) {
            const rate = s.cmePerDay?.[band];
            if (!(rate > 0) || !Number.isFinite(rate)) continue;
            const rnd = mulberry32(hashStr(`${seed}|${s.region}|${band}`));
            let t = anchor, n = 0;
            for (let guard = 0; guard < 500; guard++) {
                t += -Math.log(1 - rnd()) / rate * DAY;
                // Speed is drawn for EVERY arrival so later events do not
                // shift when an earlier one falls before `now`.
                const u1 = Math.max(rnd(), 1e-12), u2 = rnd();
                const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
                if (t >= endMs) break;
                n++;
                if (t < nowMs) continue;
                const pos = regionAt(s.reg, t);
                if (!(Math.abs(pos.lonDeg) <= 90)) continue;
                const sp = CME_SPEED[band];
                const v = Math.min(SPEED_CLAMP_KMS[1], Math.max(SPEED_CLAMP_KMS[0],
                    sp.medianKms * Math.exp(sp.sigLn * z)));
                // Flare → 21.5 R☉ crossing: the kernel's t = 0 (the outlook's rule).
                const launchMs = t + (20.5 * RSUN_KM / v) * 1000;
                const lonDeg = Math.round(pos.lonDeg * 10) / 10;
                out.push({
                    id: `pred-${seed}-${s.region}-${band}-${n}`,
                    predicted: true,
                    region: s.region,
                    band,
                    flareMs: t,
                    timeIso: new Date(launchMs).toISOString(),
                    speedKms: Math.round(v),
                    latDeg: pos.latDeg,
                    lonDeg,
                    halfAngleDeg: HALF_ANGLE_DEG,
                    // From the RECORDED direction (0.1°), so an event's flag
                    // and its own numbers cannot disagree on the cone's edge.
                    earthDirected: earthDirectedAt(pos.latDeg, lonDeg),
                    note: `predicted · AR ${s.region} · ${band}-class`,
                });
            }
        }
    }
    out.sort((a, b) => Date.parse(a.timeIso) - Date.parse(b.timeIso));
    return out;
}

/**
 * Catalogued CMEs + a scenario's predicted ones, capped at the kernel's
 * train size. Catalogued CMEs are never dropped for a predicted one; the
 * earliest predicted fill what room is left.
 */
export function mergeTrain(catalogued, predicted, maxRopes = 6) {
    const cat = (catalogued ?? []).slice(0, maxRopes);
    const room = Math.max(0, maxRopes - cat.length);
    const pred = (predicted ?? []).slice(0, room);
    return {
        cmes: [...cat, ...pred],
        predictedShown: pred.length,
        predictedDropped: Math.max(0, (predicted?.length ?? 0) - pred.length),
    };
}

// ── Odds over many scenarios ───────────────────────────────────────────────

/**
 * Plan a Monte-Carlo over scenarios. Empty draws need no flight (nothing
 * launches ⇒ probability 0); of the non-empty ones at most `maxFlown` are
 * flown and stand for all of them.
 */
export function planScenarioEnsemble(sources, {
    nowMs, horizonH = HORIZON_H, seed = 1, draws = 200, maxFlown = 40, maxRopes = 6,
} = {}) {
    const flown = [];
    let nonEmpty = 0;
    for (let k = 0; k < draws; k++) {
        const ev = drawScenario(sources, { nowMs, horizonH, seed: hashStr(`mc|${seed}|${k}`) || 1 });
        if (!ev.length) continue;
        nonEmpty++;
        if (flown.length < maxFlown) flown.push(ev.slice(0, maxRopes));
    }
    return { draws, nonEmpty, flown };
}

/**
 * Fly ONE scenario's predicted CMEs alone through the kernel's ensemble.
 * The kernel is INJECTED (js/flux-rope-kernel.js instance — use one that no
 * page state depends on: this overwrites its train).
 */
export function flyPredicted(kernel, cmes, {
    ambientWKms = 400, members = 64, dtS = 1800, tailH = 132, seed = 1, axisFromWidth = false,
} = {}) {
    const preset = donkiToTrainPreset(cmes, { ambientWKms, axisFromWidth });
    if (!preset) return { pHit: 0, p10: 0, p20: 0 };
    kernel.setRopes(preset.ropes);
    kernel.setInteraction({ enabled: true });
    kernel.setSpreads(preset.spreads);
    const lastS = preset.ropes[preset.ropes.length - 1].launchOffsetS || 0;
    const n = Math.min(kernel.maxSteps, Math.ceil((lastS + tailH * 3600) / dtS));
    const ens = kernel.ensembleRun(seed, members, 0, dtS, n);
    return { pHit: ens.pHit, p10: ens.pMinBzBelow(-10), p20: ens.pMinBzBelow(-20) };
}

/** Average the flown scenarios over ALL draws (empty draws count as 0). */
export function combineScenarioOdds(plan, results) {
    const share = plan.draws > 0 ? plan.nonEmpty / plan.draws : 0;
    const mean = (k) => (results.length
        ? results.reduce((a, r) => a + (Number.isFinite(r[k]) ? r[k] : 0), 0) / results.length : 0);
    return {
        pHit: share * mean('pHit'),
        p10: share * mean('p10'),
        p20: share * mean('p20'),
        pAnyLaunch: share,
        draws: plan.draws,
        flown: results.length,
    };
}

/**
 * P(A or B) for independent A, B — how a page joins the odds of the CMEs
 * already in flight with the odds from eruptions not yet seen. Independence
 * is an ASSUMPTION (a predicted rope can interact with a catalogued one;
 * that is shown in the scenario, not counted here).
 */
export function blendIndependent(pA, pB) {
    const a = Number.isFinite(pA) ? Math.min(1, Math.max(0, pA)) : 0;
    const b = Number.isFinite(pB) ? Math.min(1, Math.max(0, pB)) : 0;
    return 1 - (1 - a) * (1 - b);
}
