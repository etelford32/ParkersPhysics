/**
 * verdict-rain-model.js — PURE layout for EarthView's rain outlook: the verdict card's
 * "Rain odds" section and the rain lane on the time strip under the slider. No DOM, no
 * fetch, no ambient time. Node-gated by tests/verdict-rain-model.mjs.
 *
 * Every number comes from js/climalytix/precip-site.js `buildPrecipOutlook` (precip-outlook.js
 * on our ECMWF and GEFS archives + the nearest gauge's normal); this module only places and words them.
 * The rules it keeps (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md §5):
 *   · daily odds for days 1–10 only, never a past day; past day 10 the lane turns WEEKLY —
 *     the same ladder the cloud layer has (cloud-time.js: a nowcast that fades into
 *     model-only): skill decides what kind of claim a lead may carry, never the screen;
 *   · a refusal is drawn as nothing and said in words, never as a 0 % bar;
 *   · a week leads with a phrase only when precip-outlook.js says it may (`headline`);
 *   · the lane shares the slider's time axis exactly (the strip's own timeToX).
 */

export const DAY_MS = 86_400_000;
const MM_PER_IN = 25.4;
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** UTC ms of local midnight on `iso` (YYYY-MM-DD) for a site at `offsetS` east of UTC. */
export function localMidnightMs(iso, offsetS) {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d) - offsetS * 1000;
}

export function dayLabel(iso) {
    const d = new Date(`${iso}T00:00:00Z`);
    return `${WD[d.getUTCDay()]} ${d.getUTCDate()}`;
}

const pc = (p) => (p == null ? '—' : `${Math.round(p * 100)}%`);
export function fmtAmount(mm, units = 'imperial') {
    if (mm == null) return '—';
    if (units === 'metric') return mm < 10 ? `${mm.toFixed(1)} mm` : `${Math.round(mm)} mm`;
    const inch = mm / MM_PER_IN;
    return inch < 0.1 ? `${inch.toFixed(2)}″` : `${inch.toFixed(1)}″`;
}

export const REFUSAL_TEXT = {
    'beyond-daily-skill': 'no daily skill this far out',
    'no-forecast': 'forecast missing',
    'no-normal': 'no long-record rain gauge within 75 km',
    'beyond-weekly-range': 'beyond week 4',
    'no-calibration': 'calibration not loaded',
};
export const ARCHIVE_TEXT = {
    r2_not_configured: 'our forecast archive is not published yet',
    no_run_published: 'no ensemble run has been ingested yet',
};

/** The two models by name, as a reader sees them. ECMWF's open data is CC BY 4.0: the
 *  credit is part of the name wherever it is shown. */
export const MODEL_NAME = Object.freeze({
    ecmwf: 'the ECMWF ensemble (ECMWF open data, CC BY 4.0)',
    gefs: "NOAA's GEFS ensemble",
});
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function runText(r) {
    if (!r || !Number.isFinite(r.runMs)) return null;
    const d = new Date(r.runMs);
    return `${WDS[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]} 00 UTC`
        + (r.freshness && r.freshness !== 'fresh' ? ` (${r.freshness})` : '');
}

/**
 * Which model served the days and which the weeks, in one sentence — and, where a day or
 * week fell back to GEFS because ECMWF had no run, that it did. Every surface that shows
 * the odds prints this; a model is never implied.
 */
export function sourcesLine(model) {
    if (!model || model.state !== 'ok') return null;
    const used = (list) => [...new Set(list.filter((x) => x.forecast).map((x) => x.forecast))];
    const part = (label, list) => {
        const names = used(list);
        if (!names.length) return null;
        return `${label}: ${names.map((n) => `${MODEL_NAME[n]}, run of ${runText(model.runs?.[n]) ?? '—'}`).join('; ')}`;
    };
    const live = model.days.filter((d) => !d.past);
    const bits = [part('Days', live), part('Weeks', model.weeks)].filter(Boolean);
    const fell = [...live, ...model.weeks].filter((x) => x.fallback);
    if (fell.length && !model.runs?.ecmwf) bits.push('ECMWF had no run, so GEFS answers with its own (lower) calibration');
    else if (fell.length) {
        // ECMWF ran, but its newest run is a day off the GEFS weeks' dates (a week is the bake's 7 lead days)
        const what = fell.map((x) => (x.week ? `week ${x.week}` : `day ${x.lead}`)).join(', ');
        bits.push(`${what[0].toUpperCase()}${what.slice(1)}: GEFS with its own (lower) calibration, because ECMWF's newest run does not cover those dates as a calibrated lead`);
    }
    return bits.length ? `${bits.join('. ')}.` : null;
}

/**
 * The card's view of a buildPrecipOutlook model.
 * @returns {{state:string, why?:string, gauge?:object|null, run?:string,
 *           days:object[], weeks:object[], anyOk:boolean}}
 */
export function rainCardView(model, { units = 'imperial' } = {}) {
    if (!model) return { state: 'loading', days: [], weeks: [], anyOk: false };
    if (model.state !== 'ok') {
        const why = (model.reasons || [])[0] || 'unavailable';
        return { state: 'down', why, text: ARCHIVE_TEXT[why] || `forecast unavailable (${why})`, days: [], weeks: [], anyOk: false };
    }
    const days = model.days.filter((d) => !d.past).map((d) => {
        const o = d.outlook;
        if (!o.ok) return { lead: d.lead, date: d.date, label: dayLabel(d.date), ok: false, reason: o.reason, text: REFUSAL_TEXT[o.reason] || o.reason };
        return {
            lead: d.lead, date: d.date, label: dayLabel(d.date), ok: true, word: d.word,
            pWet: o.pWet, pHeavy: o.pHeavy, normalWet: d.normalWet,
            amount: o.pWet >= 0.5 ? fmtAmount(o.amountMm, units) : null,
            text: `${pc(o.pWet)}`, skillText: d.skillText,
        };
    });
    const weeks = model.weeks.map((w) => {
        const o = w.outlook;
        const span = `${dayLabel(w.from)} – ${dayLabel(w.to)}`;
        if (!o.ok) return { week: w.week, span, ok: false, reason: o.reason, text: REFUSAL_TEXT[o.reason] || o.reason };
        return {
            week: w.week, span, ok: true, below: o.below, near: o.near, above: o.above,
            tilt: o.tilt, headline: o.headline !== false, phrase: o.phrase,
            normal: w.normalRange ? `${fmtAmount(w.normalRange[0], units)}–${fmtAmount(w.normalRange[1], units)}` : null,
            skillText: w.skillText,
        };
    });
    return { state: 'ok', gauge: model.gauge, run: model.run, days, weeks, sources: sourcesLine(model),
             anyOk: days.some((d) => d.ok) || weeks.some((w) => w.ok) };
}

/**
 * The time strip's rain lane: one cell per LOCAL day for days 1–10 (calibrated chance of a
 * ≥ 1 mm day), then — where the slider reaches past day 10 — the WEEK the remaining days
 * belong to, coloured by its tercile call. Cells outside the slider's domain are clipped;
 * a refused day draws nothing.
 *
 * @param {object} model   buildPrecipOutlook's answer
 * @param {{t0:number,t1:number}} domain  the slider's time span (ms)
 * @param {number} x0      thumb-travel start (px)
 * @param {number} x1      thumb-travel end (px)
 * @param {number} offsetS the site's UTC offset (s)
 * @returns {{kind:'day'|'week', t0:number, t1:number, x0:number, x1:number, p?:number, tilt?:string|null, headline?:boolean, lead?:number, week?:number}[]}
 */
export function rainLane(model, domain, x0, x1, offsetS) {
    if (!model || model.state !== 'ok' || !(domain.t1 > domain.t0)) return [];
    const X = (t) => x0 + ((t - domain.t0) / (domain.t1 - domain.t0)) * (x1 - x0);
    const out = [];
    const push = (cell) => {
        const t0 = Math.max(cell.t0, domain.t0), t1 = Math.min(cell.t1, domain.t1);
        if (!(t1 > t0)) return;
        out.push({ ...cell, t0, t1, x0: X(t0), x1: X(t1) });
    };
    let dailyEnd = -Infinity;
    for (const d of model.days) {
        const t0 = localMidnightMs(d.date, offsetS);
        dailyEnd = Math.max(dailyEnd, t0 + DAY_MS);
        if (d.past || !d.outlook.ok) continue;
        push({ kind: 'day', lead: d.lead, t0, t1: t0 + DAY_MS, p: d.outlook.pWet, forecast: d.forecast ?? 'gefs' });
    }
    for (const w of model.weeks) {
        if (!w.outlook.ok) continue;
        const t0 = Math.max(localMidnightMs(w.from, offsetS), dailyEnd);
        const t1 = localMidnightMs(w.to, offsetS) + DAY_MS;
        if (!(t1 > t0)) continue;
        push({ kind: 'week', week: w.week, t0, t1, tilt: w.outlook.tilt, headline: w.outlook.headline !== false,
               below: w.outlook.below, near: w.outlook.near, above: w.outlook.above });
    }
    return out;
}

/** The lane cell under instant t, or null. */
export function laneAt(lane, t) {
    return lane.find((c) => t >= c.t0 && t < c.t1) || null;
}

/** One line for the strip's tooltip. */
export function laneText(cell) {
    if (!cell) return null;
    if (cell.kind === 'day') return `Rain odds (calibrated ${cell.forecast === 'ecmwf' ? 'ECMWF' : 'GEFS'}) · ${pc(cell.p)} chance of ≥ 1 mm`;
    const odds = `drier ${pc(cell.below)} · near ${pc(cell.near)} · wetter ${pc(cell.above)}`;
    return `Week ${cell.week} rain vs normal · ${odds}`;
}

/** Lane cell fill — the strip's precip blue, opacity = the odds; weeks by their call. */
export function laneColor(cell) {
    if (cell.kind === 'day') return `rgba(80,155,235,${(0.12 + 0.78 * cell.p).toFixed(3)})`;
    if (!cell.headline || !cell.tilt) return 'rgba(150,160,175,0.30)';
    if (cell.tilt === 'wetter') return 'rgba(80,155,235,0.55)';
    if (cell.tilt === 'drier') return 'rgba(230,160,60,0.55)';
    return 'rgba(150,160,175,0.45)';
}

/** The local noon of a lead day — where a tap on its cell moves the clock. */
export function dayNoonMs(iso, offsetS) {
    return localMidnightMs(iso, offsetS) + DAY_MS / 2;
}

/**
 * UTC offset (s) of IANA zone `tz` at `ms`, or null when the zone is unknown. The site's
 * local DAY is what the calibration was fitted on (each gauge's reporting day), so the
 * card asks the location's own zone, not the viewer's.
 */
export function tzOffsetS(tz, ms) {
    if (!tz) return null;
    try {
        const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
        const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
        return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 1000);
    } catch { return null; }
}
