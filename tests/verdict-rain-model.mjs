// tests/verdict-rain-model.mjs — js/verdict-rain-model.js: EarthView's rain-odds card and
// the rain lane on the time strip.
//
//   node tests/verdict-rain-model.mjs
//
// A closed-form GEFS body (dry, except 16 mm a day in bucket starts [72, 120) h) through
// the REAL calibration and precip-site.js, for a site at Boulder (local day starts 06 UT):
//  1. the lane's day cells run local midnight → midnight, sit on the slider's own axis
//     (time-strip-model.js timeToX), and the WET cells are exactly the local days the
//     wet buckets fall in. NEGATIVE CONTROL: cells laid on UTC midnights miss them.
//  2. past day 10 the lane carries WEEK cells, never a day cell; cells never overlap,
//     are clipped to the slider's domain, and a refused day draws nothing.
//  3. the card view drops past days, keeps refusals as words, and a week whose measured
//     threshold is null shows its three odds with no headline.
//  4. an archive that is down draws no lane and says why; tzOffsetS reads the zone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPrecipOutlook, MEMBER_KEYS } from '../js/climalytix/precip-site.js';
import { rainLane, rainCardView, laneAt, laneText, localMidnightMs, dayNoonMs, tzOffsetS, DAY_MS, sourcesLine } from '../js/verdict-rain-model.js';
import { timeToX } from '../js/time-strip-model.js';
import { weeklyOutlook, NO_HEADLINE_PHRASE } from '../js/precip-outlook.js';

const cal = JSON.parse(readFileSync(new URL('../data/precip/calibration.json', import.meta.url)));
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };

const runMs = Date.UTC(2026, 11, 6);                                   // 00z 6 Dec
const leads = Array.from({ length: 140 }, (_, i) => 6 * (i + 1));
const wetStart = (L) => L - 6 >= 72 && L - 6 < 120;                    // bucket START in [72, 120)
const series = { precipMm: leads.map((L) => (wetStart(L) ? 4 : 0)) };
MEMBER_KEYS.forEach((k, j) => { series[k] = series.precipMm.map((v) => v * 0.5 * j); });
const body = { run: '2026-12-06T00:00Z', runMs, leadsH: leads, freshness: 'fresh', series };
const samples = Array.from({ length: 74 }, (_, i) => 5 * i);
const flat = (v) => samples.map(() => v);
const gauge = { id: 'TEST0000001', km: 12.5, lat: 40, lon: -105, elev: 1600,
                wet: flat(250), heavy: flat(30), wkm: flat(100), q1: flat(40), q2: flat(150) };
const site = { lat: 40.015, lon: -105.271 };
const model = buildPrecipOutlook({ body, site, gauge, samples, cal, today: '2026-12-06' });
assert.equal(model.state, 'ok');
const OFF = -7 * 3600;                                                  // Denver, December
const domain = { t0: runMs - 7 * DAY_MS, t1: runMs + 14 * DAY_MS };
const X0 = 30, X1 = 830;

// 1 ── local days on the slider's axis ────────────────────────────────────────
{
    const lane = rainLane(model, domain, X0, X1, OFF);
    const days = lane.filter((c) => c.kind === 'day');
    assert.ok(days.length >= 9, `${days.length} day cells`);
    for (const c of days) {
        const d = model.days.find((x) => x.lead === c.lead);
        assert.equal(c.t0, localMidnightMs(d.date, OFF));
        assert.equal(c.t1 - c.t0, DAY_MS);
        assert.equal(new Date(c.t0).getUTCHours(), 7, 'a Denver day starts at 07 UT');
        assert.ok(Math.abs(c.x0 - timeToX(c.t0, domain, X0, X1)) < 1e-9, 'the strip’s own axis');
        assert.equal(c.p, d.outlook.pWet, 'the lane draws precip-outlook’s number, nothing else');
    }
    // Which local days hold wet buckets? (the archive's bucket at L covers [L−6, L) after run)
    const wetDays = new Set();
    for (const L of leads) if (wetStart(L)) {
        const tMid = runMs + (L - 3) * 3_600_000;
        const c = laneAt(days, tMid); if (c) wetDays.add(c.lead);
    }
    const top = [...days].sort((a, b) => b.p - a.p).slice(0, wetDays.size).map((c) => c.lead).sort();
    assert.deepEqual(top, [...wetDays].sort(), 'the wettest cells are exactly the days the rain falls in');
    // NEGATIVE CONTROL: cells on UTC midnights put part of the rain in the wrong cells.
    const utc = rainLane(model, domain, X0, X1, 0).filter((c) => c.kind === 'day');
    let moved = 0;
    for (const L of leads) if (wetStart(L)) {
        const t = runMs + (L - 3) * 3_600_000;
        if (laneAt(utc, t)?.lead !== laneAt(days, t)?.lead) moved++;
    }
    assert.ok(moved > 0, 'a UTC-midnight lane must disagree with the local one (else the control proves nothing)');
    ok(`day cells are local midnights on the slider axis; rain lands in its own days (${wetDays.size}); UTC control moves ${moved} buckets`);
}

// 2 ── weeks past day 10, no overlap, clipped ─────────────────────────────────
{
    const lane = rainLane(model, domain, X0, X1, OFF);
    const lastDay = Math.max(...lane.filter((c) => c.kind === 'day').map((c) => c.t1));
    const weeks = lane.filter((c) => c.kind === 'week');
    assert.ok(weeks.length >= 1, 'the slider reaches past day 10: a week cell is drawn there');
    assert.ok(weeks.every((c) => c.t0 >= lastDay), 'no week cell under a day cell');
    assert.ok(lane.every((c) => c.kind === 'week' || c.lead <= 10), 'no day cell past day 10');
    const sorted = [...lane].sort((a, b) => a.t0 - b.t0);
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].t0 >= sorted[i - 1].t1, 'cells never overlap');
    assert.ok(lane.every((c) => c.t0 >= domain.t0 && c.t1 <= domain.t1 && c.x1 <= X1 + 1e-9), 'clipped to the slider');
    const short = rainLane(model, { t0: domain.t0, t1: runMs + 5 * DAY_MS }, X0, X1, OFF);
    assert.ok(short.every((c) => c.kind === 'day'), 'a slider that ends before day 10 carries no week');
    // a refused day draws nothing
    const holed = buildPrecipOutlook({ body: { ...body, series: { ...series, precipMm: series.precipMm.map((v, i) => (i === 20 ? null : v)) } },
        site, gauge, samples, cal, today: '2026-12-06' });
    const gap = holed.days.find((d) => !d.outlook.ok);
    assert.ok(gap, 'a hole refuses a day');
    assert.ok(!rainLane(holed, domain, X0, X1, OFF).some((c) => c.kind === 'day' && c.lead === gap.lead), 'a refused day draws no cell');
    assert.match(laneText(weeks[0]), /^Week \d · drier|^Week \d rain vs normal/);
    ok('weeks only past day 10; no overlap; clipped; a refusal draws nothing');
}

// 3 ── the card view ──────────────────────────────────────────────────────────
{
    const later = buildPrecipOutlook({ body, site, gauge, samples, cal, today: '2026-12-08' });
    const v = rainCardView(later);
    assert.equal(v.state, 'ok');
    assert.ok(v.days.every((d) => d.date >= '2026-12-08'), 'no past day on the card');
    assert.equal(v.days.length, later.days.filter((d) => !d.past).length);
    assert.ok(v.days.every((d) => !d.ok || (d.pWet >= 0 && d.pWet <= 1)));
    assert.equal(v.weeks.length, 4);
    const dry = v.days.find((d) => d.ok && d.pWet < 0.5);
    if (dry) assert.equal(dry.amount, null, 'no amount quoted on a day that is more likely dry');
    assert.equal(dayNoonMs('2026-12-08', OFF) - localMidnightMs('2026-12-08', OFF), DAY_MS / 2);
    // a week whose measured threshold is null: three odds, no headline
    const noCall = { ...cal, weekly: cal.weekly.map((r) => ({ ...r, tilt_min: null })) };
    const o = weeklyOutlook(noCall, { week: 4, ensWeekMm: 60, climWeekMm: 10 });
    assert.equal(o.headline, false);
    assert.equal(o.phrase, NO_HEADLINE_PHRASE);
    assert.equal(o.tilt, null);
    const m3 = { ...later, weeks: later.weeks.map((w) => ({ ...w, outlook: weeklyOutlook(noCall, { week: w.week, ensWeekMm: w.ensWeekMm, climWeekMm: w.normalMm }) })) };
    assert.ok(rainCardView(m3).weeks.every((w) => w.headline === false));
    const none = rainCardView(buildPrecipOutlook({ body, site, gauge: null, samples, cal, today: '2026-12-08' }));
    assert.ok(none.days.every((d) => !d.ok && /gauge/.test(d.text)), 'no gauge: every day refused, in words');
    assert.equal(none.gauge, null);
    ok('card: no past days, refusals in words, no amount on a likely-dry day, no headline where none is earned');
}
{
    // which model answered is SAID, and a fallback to GEFS is said too
    const line = sourcesLine(model);
    // this model has only a GEFS run, and the shipped calibration's days are ECMWF-fitted: GEFS's fallback, said
    assert.match(line, /^Days: NOAA's GEFS ensemble, run of .+\. Weeks: NOAA's GEFS ensemble/);
    assert.match(line, /ECMWF had no run, so GEFS answers with its own \(lower\) calibration\.$/);
    const clean = { ...model, days: model.days.map((d) => ({ ...d, fallback: false })), weeks: model.weeks.map((w) => ({ ...w, fallback: false })) };
    assert.ok(!/ECMWF/.test(sourcesLine(clean)), 'nothing from ECMWF, no fallback: ECMWF is not named');
    const fake = { ...model, runs: { gefs: model.runs.gefs, ecmwf: { runMs: model.runMs + DAY_MS, freshness: 'fresh' } },
                   days: model.days.map((d) => ({ ...d, forecast: 'ecmwf', fallback: false })) };
    assert.match(sourcesLine(fake), /Days: the ECMWF ensemble \(ECMWF open data, CC BY 4\.0\), run of /);
    const fell = { ...model, days: model.days.map((d) => ({ ...d, fallback: true })) };
    assert.match(sourcesLine(fell), /ECMWF had no run, so GEFS answers with its own \(lower\) calibration/);
    const offByADay = { ...fake, weeks: model.weeks.map((w) => ({ ...w, fallback: w.week === 1 })) };
    assert.match(sourcesLine(offByADay), /Week 1: GEFS with its own \(lower\) calibration, because ECMWF's newest run does not cover those dates/);
    assert.ok(!/had no run/.test(sourcesLine(offByADay)), 'ECMWF did run: never say it did not');
    assert.equal(rainCardView(model).sources, line);
    const lane = rainLane(fake, { t0: model.runMs, t1: model.runMs + 30 * DAY_MS }, 0, 1000, 0);
    assert.match(laneText(lane.find((c) => c.kind === 'day')), /calibrated ECMWF/);
    ok('the serving model is named on the card and the lane; ECMWF carries its CC BY credit; a fallback says so');
}

// 4 ── down archive, time zones ───────────────────────────────────────────────
{
    const down = buildPrecipOutlook({ body: { series: null, reasons: ['no_run_published'] }, site, gauge, samples, cal });
    assert.deepEqual(rainLane(down, domain, X0, X1, OFF), []);
    const v = rainCardView(down);
    assert.equal(v.state, 'down');
    assert.match(v.text, /no ensemble run/);
    assert.equal(rainCardView(null).state, 'loading');
    assert.equal(tzOffsetS('America/Denver', Date.UTC(2026, 11, 8, 12)), -7 * 3600);
    assert.equal(tzOffsetS('America/Denver', Date.UTC(2026, 6, 8, 12)), -6 * 3600);
    assert.equal(tzOffsetS('Asia/Kolkata', Date.UTC(2026, 11, 8, 12)), 19800);
    assert.equal(tzOffsetS('Not/AZone', 0), null);
    assert.equal(tzOffsetS(null, 0), null);
    ok('archive down ⇒ no lane, the card says why; zone offsets read from the IANA zone');
}

console.log(`verdict-rain-model: ${n} checks passed`);
