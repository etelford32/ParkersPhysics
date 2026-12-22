// tests/climalytix-precip-site.mjs — js/climalytix/precip-site.js, the Rain outlook's assembly.
//
//   node tests/climalytix-precip-site.mjs
//
// Closed-form inputs (a 6-hourly series whose every bucket is known) through the REAL
// calibration: the assembly must add up exactly the four buckets of each local day,
// hand precip-outlook.js exactly those numbers, and refuse — never zero — where an
// input is missing. Negative control: summing buckets by their END hour (the
// off-by-one a 6-h archive invites) must give different days.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localShiftH, dailyTotals, buildPrecipOutlook, isoDate, MEMBER_KEYS } from '../js/climalytix/precip-site.js';
import { dailyOutlook, weeklyOutlook } from '../js/precip-outlook.js';
import { doyIndex } from '../js/precip-normals.js';

const cal = JSON.parse(readFileSync(new URL('../data/precip/calibration.json', import.meta.url)));
// The SHIPPED calibration (v3: ECMWF rows with GEFS fallbacks) and its GEFS-only view —
// every ECMWF row replaced by its own fallback — for the single-model checks below.
const shipped = cal;
const gcal = JSON.parse(JSON.stringify(cal));
for (const list of [gcal.daily, gcal.weekly]) {
    list.forEach((r, i) => {
        if (r.forecast !== 'ecmwf') return;
        list[i] = r.fallback ? { ...r, ...r.fallback } : { ...r, forecast: 'gefs' };
        delete list[i].fallback;
    });
}
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };

// 1 ── the local day ──────────────────────────────────────────────────────────
assert.equal(localShiftH(0), 0);
assert.equal(localShiftH(-105), 6);       // midnight at 07 UT → 06
assert.equal(localShiftH(-45), 6);        // 03 UT: half rounds later
assert.equal(localShiftH(45), 0);         // −03 UT: half rounds later
assert.equal(localShiftH(150), -12);
assert.equal(localShiftH(-180), 12);
assert.equal(localShiftH(180), -12);
assert.equal(doyIndex('2025-12-31'), 364);
assert.equal(doyIndex('2024-12-31'), 365);
assert.equal(doyIndex('2026-01-01'), 0);
ok('local midnight to the nearest 6 h; day of year is pandas dayofyear − 1');

// 2 ── daily totals ───────────────────────────────────────────────────────────
const leads = Array.from({ length: 140 }, (_, i) => 6 * (i + 1));          // 6 … 840
const byStart = leads.map((L) => L - 6);                                     // bucket value = its start hour
{
    const d0 = dailyTotals(leads, byStart, 0, 3);
    assert.deepEqual(d0.map((d) => d.mm), [24 + 30 + 36 + 42, 48 + 54 + 60 + 66, 72 + 78 + 84 + 90]);
    const d6 = dailyTotals(leads, byStart, 6, 1);
    assert.equal(d6[0].mm, 30 + 36 + 42 + 48);
    const dm = dailyTotals(leads, byStart, -12, 1);
    assert.equal(dm[0].mm, 12 + 18 + 24 + 30);
    // one missing bucket is a missing DAY, never a smaller one
    const holed = byStart.slice(); holed[5] = null;                          // bucket 30–36 h
    assert.deepEqual(dailyTotals(leads, holed, 0, 2).map((d) => d.mm), [null, 48 + 54 + 60 + 66]);
    // negative control: keyed by bucket END, day 1 would be 30+36+42+48
    const byEnd = new Map(leads.map((L, i) => [L, byStart[i]]));
    let wrong = 0; for (let h = 24; h < 48; h += 6) wrong += byEnd.get(h);
    assert.notEqual(wrong, d0[0].mm, 'the end-keyed sum must differ (else the control proves nothing)');
    ok('a day is the four buckets that START in it; a hole is a missing day');
}

// 3 ── the whole outlook, through the real calibration ───────────────────────
const runMs = Date.UTC(2026, 11, 6);
const series = { precipMm: leads.map(() => 1.0) };                           // 4 mm a day, every day
MEMBER_KEYS.forEach((k, j) => { series[k] = leads.map(() => 0.1 * j); });    // member j: 0.4·j mm a day
const body = { run: '2026-12-06T00:00Z', runMs, leadsH: leads, freshness: 'fresh', series };
const samples = Array.from({ length: 74 }, (_, i) => 5 * i);
const flat = (v) => samples.map(() => v);
const gauge = { id: 'TEST0000001', km: 12.5, lat: 40, lon: -105, elev: 1600,
                wet: flat(300), heavy: flat(40), wkm: flat(120), q1: flat(40), q2: flat(150) };
const site = { lat: 40, lon: -105 };
{
    const m = buildPrecipOutlook({ body, site, gauge, samples, cal: gcal, today: '2026-12-08' });
    assert.equal(m.state, 'ok');
    assert.equal(m.shiftH, 6);
    assert.equal(m.days.length, 10);
    assert.equal(m.days[0].date, '2026-12-07');
    assert.equal(m.days[0].past, true, 'a day before the site’s today is marked past');
    assert.equal(m.days[1].past, false);
    for (const d of m.days) {
        const want = dailyOutlook(gcal, { lead: d.lead, lat: 40, ensMeanMm: 4, climWet: 0.3, climHeavy: 0.04 });
        assert.equal(d.ensMeanMm, 4);
        assert.deepEqual(d.outlook, want, `day ${d.lead} must be precip-outlook's own answer`);
        assert.deepEqual(d.membersWet, { wet: 2, of: 5 }, 'members 3 and 4 (1.2, 1.6 mm) reach 1 mm');
        assert.ok(d.skillText.startsWith(`Day ${d.lead} ·`));
    }
    for (const w of m.weeks) {
        assert.equal(w.ensWeekMm, 28);
        assert.equal(w.normalMm, 12);
        assert.deepEqual(w.normalRange, [4, 15]);
        assert.deepEqual(w.outlook, weeklyOutlook(gcal, { week: w.week, ensWeekMm: 28, climWeekMm: 12 }));
    }
    assert.equal(m.weeks[3].from, '2026-12-28');
    assert.equal(m.weeks[3].to, '2027-01-03');
    assert.equal(isoDate(runMs), '2026-12-06');
    ok('days and weeks are precip-outlook.js on exactly the summed inputs; dates from the run date');
}

// 4 ── refusals carry through, never a zero ──────────────────────────────────
{
    const none = buildPrecipOutlook({ body, site, gauge: null, samples, cal: gcal, today: '2026-12-08' });
    assert.ok(none.days.every((d) => !d.outlook.ok && d.outlook.reason === 'no-normal'));
    assert.ok(none.weeks.every((w) => !w.outlook.ok && w.outlook.reason === 'no-normal'));
    assert.ok(none.days.every((d) => d.ensMeanMm === 4), 'the ensemble total is still there to show');
    const holed = { ...body, series: { ...series, precipMm: series.precipMm.map((v, i) => (i === 30 ? null : v)) } };
    const h = buildPrecipOutlook({ body: holed, site, gauge, samples, cal: gcal, today: '2026-12-08' });
    const gapDay = h.days.find((d) => d.ensMeanMm == null);
    assert.equal(gapDay.outlook.reason, 'no-forecast');
    assert.equal(h.weeks[0].outlook.reason, 'no-forecast', 'a week with a missing day refuses');
    assert.ok(h.weeks[1].outlook.ok);
    const down = buildPrecipOutlook({ body: { series: null, reasons: ['no_run_published'] }, site, gauge, samples, cal: gcal });
    assert.deepEqual([down.state, down.reasons[0]], ['down', 'no_run_published']);
    const noMembers = { ...body, series: { precipMm: series.precipMm } };
    assert.equal(buildPrecipOutlook({ body: noMembers, site, gauge, samples, cal: gcal }).days[0].membersWet, null);
    ok('no gauge ⇒ no-normal; a hole ⇒ no-forecast for that day and its week; archive down ⇒ state down');
}

// 5 ── two models (calibration v3): each answers only on its own mean, at its own lead ──
{
    // A v3-shaped calibration from the real one: days 1–10 and week 1 "fitted on ECMWF"
    // (the real coefficients, nudged so the two models give DIFFERENT odds for the same
    // total), with the real GEFS rows kept whole as the fallback.
    const v3 = JSON.parse(JSON.stringify(gcal));
    const nudge = (w) => Object.fromEntries(Object.entries(w).map(([z, c]) => [z, [c[0] + 0.7, c[1], c[2]]]));
    for (const r of v3.daily.filter((r) => r.wet)) {
        const fb = { source: r.source, zoned: r.zoned, skill_oos: { ...r.skill_oos, bss_wet: r.skill_oos.bss_wet - 0.04 },
                     wet: r.wet, heavy: r.heavy, amount_map: r.amount_map, forecast: 'gefs' };
        Object.assign(r, { forecast: 'ecmwf', source: 'ecmwf', wet: nudge(r.wet), heavy: nudge(r.heavy), fallback: fb });
    }
    const w1 = v3.weekly[0];
    w1.fallback = { source: w1.source, above: w1.above, below: w1.below, skill_oos: w1.skill_oos,
                    top_tercile_reliability: w1.top_tercile_reliability, tilt_min: w1.tilt_min, forecast: 'gefs' };
    Object.assign(w1, { forecast: 'ecmwf', source: 'ecmwf', above: [w1.above[0] + 0.5, w1.above[1]] });

    const eLeads = Array.from({ length: 60 }, (_, i) => 6 * (i + 1));          // 6 … 360
    const ecmwfBody = (dayOffset, mm) => ({ run: 'e', runMs: runMs + dayOffset * 86_400_000, leadsH: eLeads, freshness: 'fresh',
                                            series: { precipMm: eLeads.map(() => mm) } });
    // ECMWF one day NEWER than GEFS (the usual case: it lands ~08:30 UT the same day), 2 mm / 6 h
    const m = buildPrecipOutlook({ body, ecmwf: ecmwfBody(1, 2.0), site, gauge, samples, cal: v3, today: '2026-12-08' });
    assert.equal(m.days[0].date, '2026-12-08', 'days are anchored on the ECMWF run (Dec 7) + 1');
    for (const d of m.days) {
        assert.equal(d.forecast, 'ecmwf'); assert.equal(d.fallback, false); assert.equal(d.modelLead, d.lead);
        assert.equal(d.ensMeanMm, 8, 'ECMWF\'s own daily total');
        assert.deepEqual(d.outlook, dailyOutlook(v3, { lead: d.lead, lat: 40, ensMeanMm: 8, climWet: 0.3, climHeavy: 0.04, model: 'primary' }));
        // NEGATIVE CONTROL: the same lead's ECMWF coefficients on the GEFS total is a different number
        const cross = dailyOutlook(v3, { lead: d.lead, lat: 40, ensMeanMm: 4, climWet: 0.3, climHeavy: 0.04 });
        assert.ok(Math.abs(cross.pWet - d.outlook.pWet) > 1e-3, 'the control must differ');
    }
    // weeks stay on GEFS's run dates; week 1's ECMWF leads would be 0–6 (not the bake's week), so GEFS's fallback answers
    assert.equal(m.weeks[0].from, '2026-12-07');
    assert.equal(m.weeks[0].forecast, 'gefs'); assert.equal(m.weeks[0].fallback, true);
    assert.deepEqual(m.weeks[0].outlook, weeklyOutlook(v3, { week: 1, ensWeekMm: 28, climWeekMm: 12, model: 'fallback' }));
    assert.equal(m.weeks[1].forecast, 'gefs'); assert.equal(m.weeks[1].fallback, false);
    assert.equal(m.runs.ecmwf.runMs, runMs + 86_400_000); assert.equal(m.runs.gefs.runMs, runMs);

    // Same run date: week 1 is ECMWF's own 7 days
    const same = buildPrecipOutlook({ body, ecmwf: ecmwfBody(0, 2.0), site, gauge, samples, cal: v3, today: '2026-12-08' });
    assert.equal(same.weeks[0].forecast, 'ecmwf'); assert.equal(same.weeks[0].fallback, false);
    assert.deepEqual(same.weeks[0].outlook, weeklyOutlook(v3, { week: 1, ensWeekMm: 56, climWeekMm: 12, model: 'primary' }));

    // ECMWF down: GEFS answers every day from its own fallback rows, at its own leads, and says so
    const down = buildPrecipOutlook({ body, ecmwf: { series: null, reasons: ['no_run_published'] }, site, gauge, samples, cal: v3, today: '2026-12-08' });
    assert.equal(down.days[0].date, '2026-12-07', 'anchored on the GEFS run when ECMWF has none');
    for (const d of down.days) {
        assert.equal(d.forecast, 'gefs'); assert.equal(d.fallback, true);
        assert.deepEqual(d.outlook, dailyOutlook(v3, { lead: d.lead, lat: 40, ensMeanMm: 4, climWet: 0.3, climHeavy: 0.04, model: 'fallback' }));
        assert.equal(d.skill.bss, v3.daily[d.lead - 1].fallback.skill_oos.bss_wet, 'the fallback carries its OWN (lower) skill');
    }
    assert.deepEqual(down.down.ecmwf, ['no_run_published']);
    // GEFS down, ECMWF up: days still answered; weeks 2–4 refuse (ECMWF's open data stops at 360 h)
    const gdown = buildPrecipOutlook({ body: { series: null, reasons: ['no_run_published'] }, ecmwf: ecmwfBody(0, 2.0), site, gauge, samples, cal: v3, today: '2026-12-08' });
    assert.equal(gdown.state, 'ok');
    assert.ok(gdown.days.every((d) => d.forecast === 'ecmwf' && d.outlook.ok));
    assert.equal(gdown.weeks[0].forecast, 'ecmwf');
    assert.ok(gdown.weeks.slice(1).every((w) => !w.outlook.ok && w.outlook.reason === 'no-forecast'));
    // A v2 (all-GEFS) calibration with an ECMWF body: ECMWF is never used — nothing is calibrated on it
    const v2 = buildPrecipOutlook({ body, ecmwf: ecmwfBody(1, 2.0), site, gauge, samples, cal: gcal, today: '2026-12-08' });
    assert.ok(v2.days.every((d) => d.forecast === 'gefs' && !d.fallback && d.modelLead === d.lead), 'anchored on GEFS, every day its own lead');
    assert.deepEqual(v2.days.map((d) => d.outlook), m.days.map((_, i) => dailyOutlook(gcal, { lead: i + 1, lat: 40, ensMeanMm: 4, climWet: 0.3, climHeavy: 0.04 })));
    // and where days ARE anchored on ECMWF but a lead's row is GEFS-fitted, GEFS answers at ITS lead for that date
    const mixed = JSON.parse(JSON.stringify(v3));
    const r5 = mixed.daily[4]; Object.assign(r5, r5.fallback); delete r5.fallback;     // lead 5: GEFS-fitted only
    const mm = buildPrecipOutlook({ body, ecmwf: ecmwfBody(1, 2.0), site, gauge, samples, cal: mixed, today: '2026-12-08' });
    const d4 = mm.days[3];                                                              // Dec 11: ECMWF lead 4 (ECMWF-fitted)
    assert.equal(d4.forecast, 'ecmwf');
    const d12 = mm.days.find((x) => x.date === '2026-12-12');                           // ECMWF lead 5 is GEFS-fitted ⇒ not ECMWF;
    assert.deepEqual([d12.forecast, d12.fallback, d12.modelLead], ['gefs', true, 6]);   // GEFS lead 6's fallback row answers
    assert.deepEqual(d12.outlook, dailyOutlook(mixed, { lead: 6, lat: 40, ensMeanMm: 4, climWet: 0.3, climHeavy: 0.04, model: 'fallback' }));
    ok('two models: ECMWF rows only on ECMWF totals, GEFS rows (or the fallback) only on GEFS totals, each at its own lead');
}

// 6 ── the SHIPPED calibration: ECMWF answers days 1–10 when it has a run, GEFS's fallback when not ──
{
    const eLeads = Array.from({ length: 60 }, (_, i) => 6 * (i + 1));
    const E = { run: 'e', runMs: runMs + 86_400_000, leadsH: eLeads, freshness: 'fresh', series: { precipMm: eLeads.map(() => 2.0) } };
    const withE = buildPrecipOutlook({ body, ecmwf: E, site, gauge, samples, cal: shipped, today: '2026-12-08' });
    assert.ok(withE.days.every((d) => d.forecast === 'ecmwf' && !d.fallback && d.outlook.ok));
    const noE = buildPrecipOutlook({ body, site, gauge, samples, cal: shipped, today: '2026-12-08' });
    assert.ok(noE.days.every((d) => d.forecast === 'gefs' && d.fallback && d.outlook.ok), 'no ECMWF run: every day from GEFS\'s own rows');
    assert.deepEqual(noE.days.map((d) => d.outlook.pWet), buildPrecipOutlook({ body, site, gauge, samples, cal: gcal, today: '2026-12-08' }).days.map((d) => d.outlook.pWet),
        'the fallback IS the GEFS calibration');
    assert.ok(withE.days[1].skill.bss > noE.days[1].skill.bss, 'the ECMWF row carries the higher measured skill');
    ok('shipped calibration: ECMWF days when it has a run; otherwise GEFS\'s own rows, at GEFS\'s skill');
}

console.log(`climalytix-precip-site: ${n} checks passed`);
