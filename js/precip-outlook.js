/**
 * precip-outlook.js — the precipitation outlook's evaluator and its wording rules.
 * PURE: no DOM, no fetch, no ambient time. Node-gated by tests/precip-outlook.mjs.
 *
 * Plan: EARTHVIEW_PRECIP_OUTLOOK_PLAN.md (§4 calibration, §5 what may be shown).
 * Coefficients: data/precip/calibration.json, baked by
 * scripts/build-precip-calibration.py. That script also writes
 * tests/fixtures/precip/calibration-check.json — its OWN evaluation of the same
 * formulas — and the gate requires this file to reproduce it. Change a formula
 * here and the script together, or the gate fails.
 *
 * WHAT IS EVALUATED (one shape each, copied from the bake):
 *   daily P(≥1 mm), P(≥10 mm)  σ(w · [1, ln(1+ensMean), logit(normal frequency)])
 *                               — per lead day 1–10, per latitude zone only where
 *                               the zone split won OUT OF SAMPLE (`row.zoned`)
 *   daily amount                linear interpolation on the baked quantile map
 *                               (ensemble mean → observed), clamped at its ends
 *   weekly terciles, weeks 1–4  above = σ(a · x), below = σ(b · x),
 *                               x = [1, ln(1+ensWeek) − ln(1+normalWeek)],
 *                               near = max(0, 1 − above − below), renormalised
 *
 * THE RULES (plan §5 — each is a refusal or a word, never a number invented):
 *   - NO daily value past day 10. `dailyOutlook` returns null with reason
 *     'beyond-daily-skill' — the measured calibrated BSS is ~0.03 at day 10 and
 *     zero by ~day 12, so a daily number there is the normal in disguise.
 *   - Days 1–5 are a "forecast", 6–10 an "outlook" (`leadWord`).
 *   - A week gets a HEADLINE ("Odds tilt wetter") only when its top tercile
 *     reaches that week's MEASURED threshold `row.tilt_min` — the smallest
 *     probability at which, out of sample, the called tercile was right at least
 *     half the time on at least one week in twenty (the bake's
 *     `top_tercile_reliability` table). A week whose `tilt_min` is null has no
 *     threshold that earns a headline: it shows the three odds and no phrase.
 *     (A calibration without the field falls back to TILT_MIN 40 % — the rule
 *     plan §5 measured as too loose: a tilt on 3 weeks in 4, right 42 % in week 4.)
 *     Calibrated probabilities shrink to ⅓ by themselves as skill fades; never
 *     truncate them by hand.
 *   - A missing input is a refusal with a reason, never a 0 (no rain ≠ no data).
 *   - Every value carries its OUT-OF-SAMPLE skill (`skillFor`), read from the
 *     bake; the plan's ledger replaces those numbers once it has its own.
 *
 * TWO FORECAST MODELS (calibration v3, the 2026-12-21 bake-off): a row's coefficients
 * were fitted on ONE model's ensemble mean, named in `row.forecast` ('ecmwf' | 'gefs';
 * absent = 'gefs'). Where ECMWF won, the row also carries `fallback` — the better GEFS
 * candidate, whole, with its own skill — for a reader with no ECMWF run. The caller
 * passes `model: 'fallback'` to evaluate it and must feed THAT model's mean: ECMWF
 * coefficients applied to a GEFS mean (or the reverse) is a different, unscored model.
 * `forecastFor(cal, …)` says which mean a lead/week wants; every answer says which
 * model it used (`forecast`, `fallback`).
 */

export const DAILY_MAX_LEAD = 10;
export const WEEKS_MAX = 4;
export const TILT_MIN = 0.40;
export const FORECAST_MAX_LEAD = 5;   // 1–5 "forecast", 6–10 "outlook"

const LOGIT_CLIP = 1e-3;               // the bake's logit clip — keep equal

export function sigmoid(z) { return 1 / (1 + Math.exp(-z)); }

export function logit(p) {
    const q = Math.min(1 - LOGIT_CLIP, Math.max(LOGIT_CLIP, p));
    return Math.log(q / (1 - q));
}

/** The bake's zone boundaries: |lat| < 23.5 tropics, else by hemisphere. */
export function zoneOf(lat) {
    if (Math.abs(lat) < 23.5) return 'tropics';
    return lat >= 23.5 ? 'nh_extratropics' : 'sh_extratropics';
}

/**
 * numpy.interp, exactly: below the first x → ys[0]; otherwise j = the LAST
 * index with xs[j] ≤ x; j at the end → ys[n−1]; an exact hit → ys[j] (so at a
 * TIED x the last tie's value wins — the amount map's many zero quantiles);
 * else linear between j and j+1. xs ascending.
 */
export function interp(x, xs, ys) {
    const n = xs.length;
    if (x < xs[0]) return ys[0];
    let lo = 0, hi = n;                      // invariant: xs[lo] <= x < xs[hi] (hi = n means +∞)
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    if (lo === n - 1) return ys[n - 1];
    if (xs[lo] === x) return ys[lo];
    return ys[lo] + (x - xs[lo]) * (ys[lo + 1] - ys[lo]) / (xs[lo + 1] - xs[lo]);
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const refuse = (reason) => ({ ok: false, reason });

function pick(row, model) {
    if (!row) return null;
    if (model === 'fallback') return row.fallback ? { ...row.fallback, lead_day: row.lead_day, week: row.week, days: row.days } : null;
    return row;
}
function dailyRow(cal, lead, model) {
    return pick(cal?.daily?.find((r) => r.lead_day === lead) ?? null, model);
}
function weeklyRow(cal, week, model) {
    return pick(cal?.weekly?.find((r) => r.week === week) ?? null, model);
}

/** Which model's ensemble mean a lead day / week is calibrated on: { primary, fallback }
 *  ('ecmwf' | 'gefs'; fallback null when the row has none). */
export function forecastFor(cal, { lead, week } = {}) {
    const row = Number.isInteger(lead) ? dailyRow(cal, lead) : Number.isInteger(week) ? weeklyRow(cal, week) : null;
    if (!row) return null;
    return { primary: row.forecast ?? 'gefs', fallback: row.fallback ? (row.fallback.forecast ?? 'gefs') : null };
}

export function leadWord(lead) {
    if (!(lead >= 1)) return null;
    if (lead <= FORECAST_MAX_LEAD) return 'forecast';
    if (lead <= DAILY_MAX_LEAD) return 'outlook';
    return null;
}

/**
 * Daily outlook at one place for one lead day.
 * @param {object} cal   the baked calibration
 * @param {object} q     { lead, lat, ensMeanMm, climWet, climHeavy[, model] }
 *   ensMeanMm  ensemble-mean calendar-day total at the place (mm)
 *   climWet    the place's normal frequency of a ≥ 1 mm day for this date (0–1)
 *   climHeavy  the same for ≥ 10 mm (optional — no heavy-rain odds without it)
 */
export function dailyOutlook(cal, q = {}) {
    const lead = q.lead;
    if (!Number.isInteger(lead) || lead < 1) return refuse('bad-lead');
    if (lead > DAILY_MAX_LEAD) return refuse('beyond-daily-skill');
    const row = dailyRow(cal, lead, q.model);
    if (!row?.wet) return refuse(q.model === 'fallback' ? 'no-fallback' : 'no-calibration');
    const f = num(q.ensMeanMm), cw = num(q.climWet);
    if (f === null || f < 0) return refuse('no-forecast');
    if (cw === null) return refuse('no-normal');
    const lat = num(q.lat);
    if (row.zoned && lat === null) return refuse('no-location');
    const key = row.zoned ? zoneOf(lat) : 'all';
    const x = Math.log1p(f);
    const lin = (w, clim) => sigmoid(w[0] + w[1] * x + w[2] * logit(clim));
    const pWet = lin(row.wet[key], cw);
    const ch = num(q.climHeavy);
    const pHeavy = ch === null ? null : lin(row.heavy[key], ch);
    const amountMm = interp(f, row.amount_map.fcst_mm, row.amount_map.obs_mm);
    return {
        ok: true, lead, word: leadWord(lead), zone: row.zoned ? key : null,
        pWet, pHeavy, amountMm, normalWet: cw,
        forecast: row.forecast ?? 'gefs', fallback: q.model === 'fallback',
        skill: skillFor(cal, { lead, model: q.model }),
    };
}

/**
 * Weekly tercile outlook.
 * @param {object} q  { week, ensWeekMm, climWeekMm[, model] }
 *   ensWeekMm   ensemble-mean 7-day total for that week (mm)
 *   climWeekMm  the place's normal 7-day total for that week (mm)
 */
export function weeklyOutlook(cal, q = {}) {
    const week = q.week;
    if (!Number.isInteger(week) || week < 1) return refuse('bad-week');
    if (week > WEEKS_MAX) return refuse('beyond-weekly-range');
    const row = weeklyRow(cal, week, q.model);
    if (!row?.above) return refuse(q.model === 'fallback' ? 'no-fallback' : 'no-calibration');
    const f = num(q.ensWeekMm), cm = num(q.climWeekMm);
    if (f === null || f < 0) return refuse('no-forecast');
    if (cm === null || cm < 0) return refuse('no-normal');
    const x = Math.log1p(f) - Math.log1p(cm);
    const a = sigmoid(row.above[0] + row.above[1] * x);
    const b = sigmoid(row.below[0] + row.below[1] * x);
    const n = Math.min(1, Math.max(0, 1 - a - b));
    const s = a + b + n;
    const probs = { below: b / s, near: n / s, above: a / s };
    const tiltMin = 'tilt_min' in row ? row.tilt_min : TILT_MIN;
    return { ok: true, week, days: row.days, ...probs, normalMm: cm, tiltMin, ...tiltOf(probs, tiltMin),
             forecast: row.forecast ?? 'gefs', fallback: q.model === 'fallback',
             skill: skillFor(cal, { week, model: q.model }) };
}

/**
 * The §5 wording: a headline only when the top tercile reaches `tiltMin` (the
 * week's measured threshold; null = this week never earns one). Ties go to
 * 'near' (the cautious reading). `headline` says whether a phrase may lead.
 */
export const NO_HEADLINE_PHRASE = 'No call this far out — the three odds as measured';
export function tiltOf({ below, near, above }, tiltMin = TILT_MIN) {
    if (tiltMin === null) return { tilt: null, headline: false, phrase: NO_HEADLINE_PHRASE };
    const top = Math.max(below, near, above);
    if (!(top >= tiltMin)) return { tilt: null, headline: true, phrase: 'Close to normal — no strong signal' };
    if (near === top) return { tilt: 'near', headline: true, phrase: 'Odds favour near normal' };
    if (above === top) return { tilt: 'wetter', headline: true, phrase: 'Odds tilt wetter' };
    return { tilt: 'drier', headline: true, phrase: 'Odds tilt drier' };
}

/** Out-of-sample skill for a lead day or a week, straight from the bake. */
export function skillFor(cal, { lead, week, model } = {}) {
    if (Number.isInteger(lead)) {
        const r = dailyRow(cal, lead, model);
        if (!r) return null;
        return { kind: 'daily', lead, forecast: r.forecast ?? 'gefs', bss: r.skill_oos.bss_wet, hitRate: r.skill_oos.hit_rate_wet,
                 hitRateNormal: r.skill_oos.hit_rate_wet_normal, n: r.n_oos,
                 basis: 'out-of-sample, ' + (cal.training?.inits?.join(' → ') ?? '') };
    }
    if (Number.isInteger(week)) {
        const r = weeklyRow(cal, week, model);
        if (!r) return null;
        return { kind: 'weekly', week, forecast: r.forecast ?? 'gefs', rpss: r.skill_oos.rpss, hitRate: r.skill_oos.tercile_hit_rate,
                 hitRateChance: 1 / 3, n: r.n_oos,
                 basis: 'out-of-sample, ' + (cal.training?.inits?.join(' → ') ?? '') };
    }
    return null;
}

/** The skill chip's sentence (plan §5). Percentages are whole numbers. */
export function skillPhrase(skill) {
    if (!skill) return null;
    const pc = (v) => `${Math.round(v * 100)} %`;
    if (skill.kind === 'daily') {
        return `Day ${skill.lead} · right about rain ${pc(skill.hitRate)} of the time (the normal alone: ${pc(skill.hitRateNormal)})`;
    }
    const weak = skill.rpss < 0.05;
    return `Week ${skill.week} · ${weak ? 'weak signal' : 'useful signal'} (tercile right ${pc(skill.hitRate)} vs 33 % by chance)`;
}
