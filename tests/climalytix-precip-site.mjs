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
    const m = buildPrecipOutlook({ body, site, gauge, samples, cal, today: '2026-12-08' });
    assert.equal(m.state, 'ok');
    assert.equal(m.shiftH, 6);
    assert.equal(m.days.length, 10);
    assert.equal(m.days[0].date, '2026-12-07');
    assert.equal(m.days[0].past, true, 'a day before the site’s today is marked past');
    assert.equal(m.days[1].past, false);
    for (const d of m.days) {
        const want = dailyOutlook(cal, { lead: d.lead, lat: 40, ensMeanMm: 4, climWet: 0.3, climHeavy: 0.04 });
        assert.equal(d.ensMeanMm, 4);
        assert.deepEqual(d.outlook, want, `day ${d.lead} must be precip-outlook's own answer`);
        assert.deepEqual(d.membersWet, { wet: 2, of: 5 }, 'members 3 and 4 (1.2, 1.6 mm) reach 1 mm');
        assert.ok(d.skillText.startsWith(`Day ${d.lead} ·`));
    }
    for (const w of m.weeks) {
        assert.equal(w.ensWeekMm, 28);
        assert.equal(w.normalMm, 12);
        assert.deepEqual(w.normalRange, [4, 15]);
        assert.deepEqual(w.outlook, weeklyOutlook(cal, { week: w.week, ensWeekMm: 28, climWeekMm: 12 }));
    }
    assert.equal(m.weeks[3].from, '2026-12-28');
    assert.equal(m.weeks[3].to, '2027-01-03');
    assert.equal(isoDate(runMs), '2026-12-06');
    ok('days and weeks are precip-outlook.js on exactly the summed inputs; dates from the run date');
}

// 4 ── refusals carry through, never a zero ──────────────────────────────────
{
    const none = buildPrecipOutlook({ body, site, gauge: null, samples, cal, today: '2026-12-08' });
    assert.ok(none.days.every((d) => !d.outlook.ok && d.outlook.reason === 'no-normal'));
    assert.ok(none.weeks.every((w) => !w.outlook.ok && w.outlook.reason === 'no-normal'));
    assert.ok(none.days.every((d) => d.ensMeanMm === 4), 'the ensemble total is still there to show');
    const holed = { ...body, series: { ...series, precipMm: series.precipMm.map((v, i) => (i === 30 ? null : v)) } };
    const h = buildPrecipOutlook({ body: holed, site, gauge, samples, cal, today: '2026-12-08' });
    const gapDay = h.days.find((d) => d.ensMeanMm == null);
    assert.equal(gapDay.outlook.reason, 'no-forecast');
    assert.equal(h.weeks[0].outlook.reason, 'no-forecast', 'a week with a missing day refuses');
    assert.ok(h.weeks[1].outlook.ok);
    const down = buildPrecipOutlook({ body: { series: null, reasons: ['no_run_published'] }, site, gauge, samples, cal });
    assert.deepEqual([down.state, down.reasons[0]], ['down', 'no_run_published']);
    const noMembers = { ...body, series: { precipMm: series.precipMm } };
    assert.equal(buildPrecipOutlook({ body: noMembers, site, gauge, samples, cal }).days[0].membersWet, null);
    ok('no gauge ⇒ no-normal; a hole ⇒ no-forecast for that day and its week; archive down ⇒ state down');
}

console.log(`climalytix-precip-site: ${n} checks passed`);
