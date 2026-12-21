/**
 * climalytix/precip-site.js — one place's calibrated rain outlook, assembled from
 * OUR GEFS archive, the baked gauge normals and the baked calibration.
 * PURE: no fetch, no DOM, no ambient time (`today` is passed in).
 * Node-gated by tests/climalytix-precip-site.mjs.
 *
 *   GEFS 6-hourly amounts  ── /api/climalytix/nwp?source=gefs (scripts/climalytix_ingest/gefs.py)
 *   gauge normal            ── js/precip-normals.js over data/precip/normals/
 *   coefficients + skill    ── data/precip/calibration.json via js/precip-outlook.js
 *
 * This module only ADDS UP and LOOKS UP — every probability is precip-outlook.js's,
 * every refusal is too. What it decides, each a stated choice:
 *
 *   THE DAY. Lead day k of run date D is the calendar date D + k (the bake's
 *   convention), summed over the 24 h from that date's LOCAL midnight — taken to the
 *   nearest 6 h because the archive is 6-hourly (`localShiftH`). The calibration was
 *   fitted on each gauge's own REPORTING day (the shift that best matched its record);
 *   a local calendar day is what a reader means, and the difference is disclosed.
 *   A day needs all four 6-h amounts; one missing is a missing day, never a smaller one.
 *
 *   THE MEAN. `precipMm` is the published 31-member mean — what the operational fit
 *   was trained on. The reforecast fit (shipped for some leads, `row.source`) was
 *   trained on a 5-member mean; feeding it the 31-member one is a disclosed mismatch.
 *
 *   THE MEMBERS. The five stored members (c00 + p01..p04) are counted per day
 *   (`membersWet`: how many reach 1 mm). That count is NOT calibrated and has no track
 *   record — the spread term it feeds is measured (+0.012 BSS days 1–5) but not yet
 *   fitted on operational members — so it is returned as a count, never a probability.
 *
 *   THE WEEK. Week w is lead days 7(w−1)+1 … 7w (the bake's), its normal the 7-day
 *   total starting on its first date. Any missing day ⇒ the week refuses.
 *
 *   TWO MODELS (calibration v3, the 2026-12-21 bake-off). `ecmwf` is the
 *   /api/climalytix/nwp?source=ecmwf answer (the ECMWF ensemble's 50-member mean to
 *   360 h). A row whose `forecast` is 'ecmwf' is evaluated ONLY on ECMWF's mean, a
 *   'gefs' row (or a row's GEFS `fallback`) only on GEFS's — never one model's
 *   coefficients on the other's mean. EACH MODEL AT ITS OWN LEAD: a date is lead
 *   (date − that model's run date) for that model, and the row for THAT lead is used,
 *   because the two archives' newest runs are often a day apart (ECMWF's 00z is complete
 *   ~08:30 UT the same day, GEFS's ~03:30 UT the next). The days are anchored on the
 *   ECMWF run when it answers (it is the primary model for days 1–10 and the newer run),
 *   else on GEFS; the weeks on the GEFS run (it is the only model past day 15). Per day
 *   and week, the first that works: ECMWF on its primary row → GEFS on its primary row
 *   → GEFS on the row's `fallback`; none ⇒ a refusal. Each answer says which model and
 *   whether it was the fallback.
 */

import { dailyOutlook, weeklyOutlook, skillFor, skillPhrase, leadWord, forecastFor, DAILY_MAX_LEAD, WEEKS_MAX } from '../precip-outlook.js';
import { normalAt, NORMAL_MAX_KM } from '../precip-normals.js';

export const STEP_H = 6;
export const MEMBER_KEYS = Object.freeze(['precipMm_c00', 'precipMm_p01', 'precipMm_p02', 'precipMm_p03', 'precipMm_p04']);
const DAY_MS = 86_400_000;

/** Hours from 00 UT of a date to local midnight there, to the nearest 6 h (half rounds later). */
export function localShiftH(lon) {
    const h = -lon / 15;                       // UTC hour of local mean midnight
    return STEP_H * Math.floor(h / STEP_H + 0.5) + 0;
}

/** 'YYYY-MM-DD' of a UTC-midnight ms. */
export function isoDate(ms) { return new Date(ms).toISOString().slice(0, 10); }

/**
 * Calendar-day totals of one 6-hourly series. `leadsH[i]` ends the bucket
 * (L − 6, L]; day k covers bucket STARTS in [24k + shift, 24k + shift + 24).
 * Returns [{ k, mm | null }] for k = 1 … maxDay.
 */
export function dailyTotals(leadsH, values, shiftH, maxDay) {
    const byStart = new Map();
    leadsH.forEach((L, i) => byStart.set(L - STEP_H, values?.[i]));
    const out = [];
    for (let k = 1; k <= maxDay; k++) {
        let sum = 0, ok = true;
        for (let h = 24 * k + shiftH; h < 24 * k + shiftH + 24; h += STEP_H) {
            const v = byStart.get(h);
            if (v == null || !Number.isFinite(v)) { ok = false; break; }
            sum += v;
        }
        out.push({ k, mm: ok ? sum : null });
    }
    return out;
}

/**
 * The whole outlook. Inputs:
 *   body    the /api/climalytix/nwp?source=gefs answer (series null ⇒ that model is down)
 *   ecmwf   the /api/climalytix/nwp?source=ecmwf answer (optional; same rule)
 *   site    { lat, lon }
 *   gauge   precip-normals.js nearestGauge(…) or null; `samples` the index's sample days
 *   cal     data/precip/calibration.json
 *   today   the site's local date 'YYYY-MM-DD' (days before it are marked past)
 */
export function buildPrecipOutlook({ body, ecmwf = null, site, gauge, samples, cal, today }) {
    const up = (b) => !!b?.series && Array.isArray(b.leadsH) && Array.isArray(b.series.precipMm) && Number.isFinite(b.runMs);
    const G = up(body) ? body : null, E = up(ecmwf) ? ecmwf : null;
    if (!G && !E) {
        return { state: 'down', reasons: body?.reasons ?? ecmwf?.reasons ?? ['no_answer'], days: [], weeks: [] };
    }
    if (!cal) return { state: 'down', reasons: ['no_calibration'], days: [], weeks: [] };
    const shiftH = localShiftH(site.lon);
    const nDays = WEEKS_MAX * 7;
    const day0 = (b) => Math.floor(b.runMs / DAY_MS) * DAY_MS;          // 00 UT of the run date
    const model = (b) => b && {
        day0: day0(b), mean: dailyTotals(b.leadsH, b.series.precipMm, shiftH, nDays),
        run: b.run, runMs: b.runMs, freshness: b.freshness, age_seconds: b.age_seconds,
    };
    const M = { gefs: model(G), ecmwf: model(E) };
    const members = G ? MEMBER_KEYS.filter((k) => Array.isArray(G.series[k]))
        .map((k) => dailyTotals(G.leadsH, G.series[k], shiftH, nDays)) : [];
    const leadOf = (m, dateMs) => Math.round((dateMs - m.day0) / DAY_MS);
    const totalAt = (m, lead) => (lead >= 1 && lead <= nDays ? m.mean[lead - 1].mm : null);
    const normalOn = (date) => (gauge && samples ? normalAt(gauge, samples, date) : null);

    // Which model answers lead `lead` of model `name`: its primary row, else (GEFS only)
    // the row's GEFS fallback. Returns the outlook-kernel `model` argument or null.
    const rowFor = (name, q) => {
        const f = forecastFor(cal, q);
        if (!f) return null;
        if (f.primary === name) return 'primary';
        if (f.fallback === name) return 'fallback';
        return null;
    };

    // anchored on ECMWF only when some daily row is calibrated on it (a v2 calibration never is)
    const ecmwfDays = !!M.ecmwf && (cal.daily || []).some((r) => r.forecast === 'ecmwf');
    const anchorD = (ecmwfDays ? M.ecmwf : (M.gefs ?? M.ecmwf)).day0;
    const days = [];
    for (let k = 1; k <= DAILY_MAX_LEAD; k++) {
        const dateMs = anchorD + k * DAY_MS, date = isoDate(dateMs);
        const n = normalOn(date);
        let used = null;
        for (const name of ['ecmwf', 'gefs']) {
            const m = M[name];
            if (!m) continue;
            const lead = leadOf(m, dateMs), which = lead >= 1 && lead <= DAILY_MAX_LEAD ? rowFor(name, { lead }) : null;
            const f = which ? totalAt(m, lead) : null;
            if (which && f != null) { used = { name, lead, which, f }; break; }
        }
        const out = used
            ? dailyOutlook(cal, { lead: used.lead, lat: site.lat, ensMeanMm: used.f, climWet: n?.wet, climHeavy: n?.heavy, model: used.which })
            : dailyOutlook(cal, { lead: k, lat: site.lat, ensMeanMm: null, climWet: n?.wet, climHeavy: n?.heavy });
        const lg = M.gefs ? leadOf(M.gefs, dateMs) : null;
        const counted = lg >= 1 && lg <= nDays ? members.map((mm) => mm[lg - 1].mm) : [];
        const membersWet = counted.length && counted.every((x) => x != null)
            ? { wet: counted.filter((x) => x >= 1).length, of: counted.length } : null;
        const sk = used ? skillFor(cal, { lead: used.lead, model: used.which }) : skillFor(cal, { lead: k });
        days.push({
            lead: k, date, past: today ? date < today : false, word: leadWord(k),
            forecast: used?.name ?? null, fallback: used?.which === 'fallback', modelLead: used?.lead ?? null,
            ensMeanMm: used?.f ?? null, membersWet, normalWet: n?.wet ?? null, normalHeavy: n?.heavy ?? null,
            outlook: out, skill: sk, skillText: skillPhrase(sk),
        });
    }
    const anchorW = (M.gefs ?? M.ecmwf).day0;
    const weeks = [];
    for (let w = 1; w <= WEEKS_MAX; w++) {
        const startMs = anchorW + (7 * (w - 1) + 1) * DAY_MS;
        const from = isoDate(startMs), to = isoDate(startMs + 6 * DAY_MS);
        const n = normalOn(from);
        let used = null;
        for (const name of ['ecmwf', 'gefs']) {
            const m = M[name];
            if (!m) continue;
            const l1 = leadOf(m, startMs);
            if ((l1 - 1) % 7 !== 0 || l1 < 1) continue;               // the bake's weeks only: leads 1–7, 8–14, …
            const wk = (l1 - 1) / 7 + 1;
            const which = wk <= WEEKS_MAX ? rowFor(name, { week: wk }) : null;
            if (!which) continue;
            const vals = Array.from({ length: 7 }, (_, i) => totalAt(m, l1 + i));
            if (vals.every((x) => x != null)) { used = { name, wk, which, f: vals.reduce((a, b) => a + b, 0) }; break; }
        }
        const out = used
            ? weeklyOutlook(cal, { week: used.wk, ensWeekMm: used.f, climWeekMm: n?.wkm, model: used.which })
            : weeklyOutlook(cal, { week: w, ensWeekMm: null, climWeekMm: n?.wkm });
        const sk = used ? skillFor(cal, { week: used.wk, model: used.which }) : skillFor(cal, { week: w });
        weeks.push({
            week: w, from, to, ensWeekMm: used?.f ?? null,
            forecast: used?.name ?? null, fallback: used?.which === 'fallback',
            normalMm: n?.wkm ?? null, normalRange: n && n.q1 != null && n.q2 != null ? [n.q1, n.q2] : null,
            outlook: out, skill: sk, skillText: skillPhrase(sk),
        });
    }
    const lead = M.ecmwf ?? M.gefs;
    const runInfo = (m) => (m ? { run: m.run, runMs: m.runMs, freshness: m.freshness, age_seconds: m.age_seconds } : null);
    return {
        state: 'ok', run: lead.run, runMs: lead.runMs, freshness: lead.freshness, age_seconds: lead.age_seconds,
        runs: { ecmwf: runInfo(M.ecmwf), gefs: runInfo(M.gefs) },
        down: { ecmwf: E ? null : (ecmwf ? (ecmwf.reasons ?? ['no_answer']) : ['not_requested']), gefs: G ? null : (body?.reasons ?? ['no_answer']) },
        shiftH, gauge: gauge ? { id: gauge.id, km: gauge.km, lat: gauge.lat, lon: gauge.lon, elev: gauge.elev } : null,
        normalMaxKm: NORMAL_MAX_KM, members: members.length, days, weeks,
    };
}
