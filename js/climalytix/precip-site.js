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
 */

import { dailyOutlook, weeklyOutlook, skillFor, skillPhrase, leadWord, DAILY_MAX_LEAD, WEEKS_MAX } from '../precip-outlook.js';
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
 *   body    the /api/climalytix/nwp?source=gefs answer (series null ⇒ state 'down')
 *   site    { lat, lon }
 *   gauge   precip-normals.js nearestGauge(…) or null; `samples` the index's sample days
 *   cal     data/precip/calibration.json
 *   today   the site's local date 'YYYY-MM-DD' (days before it are marked past)
 */
export function buildPrecipOutlook({ body, site, gauge, samples, cal, today }) {
    if (!body?.series || !Array.isArray(body.leadsH)) {
        return { state: 'down', reasons: body?.reasons ?? ['no_answer'], days: [], weeks: [] };
    }
    if (!cal) return { state: 'down', reasons: ['no_calibration'], days: [], weeks: [] };
    const shiftH = localShiftH(site.lon);
    const runDay0 = Math.floor(body.runMs / DAY_MS) * DAY_MS;        // 00 UT of the run date
    const nDays = WEEKS_MAX * 7;
    const mean = dailyTotals(body.leadsH, body.series.precipMm, shiftH, nDays);
    const members = MEMBER_KEYS.filter((k) => Array.isArray(body.series[k]))
        .map((k) => dailyTotals(body.leadsH, body.series[k], shiftH, DAILY_MAX_LEAD));
    const dateOf = (k) => isoDate(runDay0 + k * DAY_MS);
    const normalOn = (date) => (gauge && samples ? normalAt(gauge, samples, date) : null);

    const days = [];
    for (let k = 1; k <= DAILY_MAX_LEAD; k++) {
        const date = dateOf(k);
        const n = normalOn(date);
        const f = mean[k - 1].mm;
        const out = dailyOutlook(cal, { lead: k, lat: site.lat, ensMeanMm: f, climWet: n?.wet, climHeavy: n?.heavy });
        const counted = members.map((m) => m[k - 1].mm);
        const membersWet = counted.length && counted.every((x) => x != null)
            ? { wet: counted.filter((x) => x >= 1).length, of: counted.length } : null;
        days.push({
            lead: k, date, past: today ? date < today : false, word: leadWord(k),
            ensMeanMm: f, membersWet, normalWet: n?.wet ?? null, normalHeavy: n?.heavy ?? null,
            outlook: out, skill: skillFor(cal, { lead: k }), skillText: skillPhrase(skillFor(cal, { lead: k })),
        });
    }
    const weeks = [];
    for (let w = 1; w <= WEEKS_MAX; w++) {
        const ks = Array.from({ length: 7 }, (_, i) => 7 * (w - 1) + 1 + i);
        const vals = ks.map((k) => mean[k - 1].mm);
        const f = vals.every((x) => x != null) ? vals.reduce((a, b) => a + b, 0) : null;
        const n = normalOn(dateOf(ks[0]));
        weeks.push({
            week: w, from: dateOf(ks[0]), to: dateOf(ks[6]), ensWeekMm: f,
            normalMm: n?.wkm ?? null, normalRange: n && n.q1 != null && n.q2 != null ? [n.q1, n.q2] : null,
            outlook: weeklyOutlook(cal, { week: w, ensWeekMm: f, climWeekMm: n?.wkm }),
            skill: skillFor(cal, { week: w }), skillText: skillPhrase(skillFor(cal, { week: w })),
        });
    }
    return {
        state: 'ok', run: body.run, runMs: body.runMs, freshness: body.freshness, age_seconds: body.age_seconds,
        shiftH, gauge: gauge ? { id: gauge.id, km: gauge.km, lat: gauge.lat, lon: gauge.lon, elev: gauge.elev } : null,
        normalMaxKm: NORMAL_MAX_KM, members: members.length, days, weeks,
    };
}
