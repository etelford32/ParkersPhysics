// earth-rain-model.mjs — gate for EarthView's Rain odds layer (js/earth-rain-model.js) and
// for the ingest's gauge-weeks product it draws (scripts/climalytix_ingest/gauge_weeks.py).
//
//   node tests/earth-rain-model.mjs
//
// THE CROSS-LANGUAGE CHECK: tests/fixtures/precip/gauge-weeks/ was WRITTEN by
// tests/climalytix_ingest_test.py (a synthetic GEFS cube with planted gaps, real gauges).
// Here every gauge's weekly total and normal is re-derived through the SITE PATH — the
// point-tile reader /api/climalytix/nwp uses, its siteBody rounding, and
// js/climalytix/precip-site.js — and must equal the product to the stored hundredth.
// Negative controls: the same arithmetic on UTC days, and a stencil one cell off, must
// NOT match.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locate, stencilRanges, readStencil, siteBody } from '../js/climalytix/point-tile.js';
import { buildPrecipOutlook } from '../js/climalytix/precip-site.js';
import { shardName } from '../js/precip-normals.js';
import { weeklyOutlook } from '../js/precip-outlook.js';
import * as M from '../js/earth-rain-model.js';

const FIX = new URL('./fixtures/precip/gauge-weeks/', import.meta.url);
const man = JSON.parse(readFileSync(new URL('manifest.json', FIX)));
const tile = new Uint8Array(readFileSync(new URL('r00-c00.i16', FIX)));
const prod = JSON.parse(readFileSync(new URL('product.json', FIX)));
const cal = JSON.parse(readFileSync(new URL('../data/precip/calibration.json', import.meta.url)));
const index = JSON.parse(readFileSync(new URL('../data/precip/normals/index.json', import.meta.url)));
const samples = typeof index.samples === 'string' ? JSON.parse(index.samples) : index.samples;
const shardCache = new Map();
const shard = (name) => {
    if (!shardCache.has(name)) shardCache.set(name, JSON.parse(readFileSync(new URL(`../data/precip/normals/${name}.json`, import.meta.url))));
    return shardCache.get(name);
};
function gaugeObj(id, lat, lon) {
    const sh = shard(shardName(lat, lon));
    const i = sh.ids.indexOf(id);
    assert.ok(i >= 0, `${id} in its shard`);
    return { id, lat, lon, km: 0, wet: sh.wet[i], heavy: sh.heavy[i], wkm: sh.wkm[i], q1: sh.q1[i], q2: sh.q2[i] };
}
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };

function sitePath(lat, lon, { nudge = 0, shiftLon = null } = {}) {
    const loc = locate(man, lat - nudge, lon);
    const [r1, r2] = stencilRanges(man, loc);
    const vals = readStencil(man, loc, tile.subarray(...r1), tile.subarray(...r2));
    return siteBody(man, loc, vals, { lat, lon, nowMs: man.runMs });
}
const h = (x) => (x == null ? null : Math.round(x * 100));

ok('the product equals the site path for every fixture gauge, every week (forecast AND normal)', () => {
    let gaps = 0;
    for (let i = 0; i < prod.n; i++) {
        const body = sitePath(prod.lat[i], prod.lon[i]);
        const out = buildPrecipOutlook({ body, site: { lat: prod.lat[i], lon: prod.lon[i] },
            gauge: gaugeObj(prod.ids[i], prod.lat[i], prod.lon[i]), samples, cal, today: null });
        assert.equal(out.state, 'ok');
        for (let w = 0; w < 4; w++) {
            assert.equal(h(out.weeks[w].ensWeekMm), prod.fc[w][i], `${prod.ids[i]} week ${w + 1} forecast`);
            assert.equal(h(out.weeks[w].normalMm), prod.clim[w][i], `${prod.ids[i]} week ${w + 1} normal`);
            assert.equal(out.weeks[w].from, prod.weeks[w].from);
            if (prod.fc[w][i] == null) gaps++;
        }
    }
    assert.ok(gaps > 0, 'the planted gaps reached some weeks as null');
});

ok('negative controls: UTC days, and a stencil one cell off, do not reproduce the product', () => {
    let utcMiss = 0, offMiss = 0;
    for (let i = 0; i < prod.n; i++) {
        const g = gaugeObj(prod.ids[i], prod.lat[i], prod.lon[i]);
        // UTC days: pretend the gauge sits on the Greenwich meridian for the day rule only
        const body = sitePath(prod.lat[i], prod.lon[i]);
        const utc = buildPrecipOutlook({ body, site: { lat: prod.lat[i], lon: 0 }, gauge: g, samples, cal, today: null });
        const off = buildPrecipOutlook({ body: sitePath(prod.lat[i], prod.lon[i], { nudge: 15 }),
            site: { lat: prod.lat[i], lon: prod.lon[i] }, gauge: g, samples, cal, today: null });
        for (let w = 0; w < 4; w++) {
            if (h(utc.weeks[w].ensWeekMm) !== prod.fc[w][i]) utcMiss++;
            if (h(off.weeks[w].ensWeekMm) !== prod.fc[w][i]) offMiss++;
        }
    }
    assert.ok(utcMiss > 20, `UTC days must miss (${utcMiss})`);
    assert.ok(offMiss > 100, `an offset stencil must miss (${offMiss})`);
});

ok('decode: hundredths → mm, null → NaN (never 0); a wrong schema throws', () => {
    const d = M.decodeGaugeWeeks(prod);
    assert.equal(d.n, prod.n);
    const w = prod.fc.findIndex((row) => row.includes(null));
    const i = prod.fc[w].indexOf(null);
    assert.ok(Number.isNaN(d.fc[w][i]));
    assert.equal(d.fc[0][0], prod.fc[0][0] / 100);
    assert.throws(() => M.decodeGaugeWeeks({ ...prod, schema: 'x' }), /not a gauge-weeks body/);
    assert.throws(() => M.decodeGaugeWeeks({ ...prod, lat: prod.lat.slice(1) }), /lat length/);
});

ok('weekAt: lead day k from the run 00 UT; week = ceil(k / 7); before day 1 and after day 28 draw nothing', () => {
    const run = Date.UTC(2026, 11, 6, 0);
    const at = (d, hr = 12) => M.weekAt(run, run + d * M.DAY_MS + hr * 3_600_000);
    assert.equal(at(0).state, 'before');
    assert.deepEqual([at(1).week, at(7).week, at(8).week, at(28).week], [1, 1, 2, 4]);
    assert.equal(at(29).state, 'beyond');
    assert.equal(M.weekAt(run + 6 * 3_600_000, run + M.DAY_MS).week, 1, 'the run HOUR does not move the day origin');
    assert.equal(M.resolveWeek(3, run, run).week, 3);
    assert.equal(M.resolveWeek('follow', run, run + 9 * M.DAY_MS).week, 2);
});

ok('calls: the class IS weeklyOutlook\'s tilt; a week with no measured headline is all "no call"', () => {
    const d = M.decodeGaugeWeeks(prod);
    for (const week of [1, 2, 3, 4]) {
        const calls = M.gaugeCalls(d, cal, week);
        const row = cal.weekly.find((r) => r.week === week);
        for (let i = 0; i < d.n; i++) {
            const o = weeklyOutlook(cal, { week, ensWeekMm: Number.isNaN(d.fc[week - 1][i]) ? null : d.fc[week - 1][i],
                climWeekMm: d.clim[week - 1][i], model: M.gefsModel(cal, week) });
            const want = !o.ok ? M.CLS.NONE : (!o.headline || !o.tilt) ? M.CLS.NOCALL
                : { wetter: M.CLS.WETTER, drier: M.CLS.DRIER, near: M.CLS.NEAR }[o.tilt];
            assert.equal(calls.cls[i], want);
        }
        const total = Object.values(calls.counts).reduce((a, b) => a + b, 0);
        assert.equal(total, d.n);
        if (row.tilt_min == null) {
            assert.equal(calls.counts.wetter + calls.counts.drier + calls.counts.near, 0, `week ${week} has no headline`);
            assert.equal(calls.headlineWeek, false);
        }
    }
    // the synthetic fixture is wet against real normals: week 1 must produce real calls
    const w1 = M.gaugeCalls(d, cal, 1);
    assert.ok(w1.counts.wetter + w1.counts.drier > 0, JSON.stringify(w1.counts));
    assert.ok(M.gaugeCalls(d, cal, 4).counts.refused > 0, 'a planted gap is a refusal, not a colour');
});

ok('GEFS totals take GEFS coefficients: a week fitted on ECMWF is drawn from its GEFS fallback, never the ECMWF row', () => {
    const d = M.decodeGaugeWeeks(prod);
    const v3 = JSON.parse(JSON.stringify(cal));
    const w1 = v3.weekly[0];
    w1.fallback = { source: w1.source, above: w1.above, below: w1.below, skill_oos: w1.skill_oos,
                    top_tercile_reliability: w1.top_tercile_reliability, tilt_min: w1.tilt_min, forecast: 'gefs' };
    Object.assign(w1, { forecast: 'ecmwf', above: [w1.above[0] + 1.5, w1.above[1]], below: [w1.below[0] - 1.5, w1.below[1]] });
    assert.equal(M.gefsModel(v3, 1), 'fallback'); assert.equal(M.gefsModel(v3, 2), 'primary');
    const got = M.gaugeCalls(d, v3, 1), base = M.gaugeCalls(d, cal, 1);
    assert.deepEqual([...got.cls], [...base.cls], 'the fallback IS the GEFS row: same calls as the v2 calibration');
    // NEGATIVE CONTROL: the ECMWF row on the same GEFS totals calls a different map
    let diff = 0;
    for (let i = 0; i < d.n; i++) {
        const f = d.fc[0][i]; if (Number.isNaN(f)) continue;
        const a = weeklyOutlook(v3, { week: 1, ensWeekMm: f, climWeekMm: d.clim[0][i] });
        if (a.ok && a.tilt !== weeklyOutlook(v3, { week: 1, ensWeekMm: f, climWeekMm: d.clim[0][i], model: 'fallback' }).tilt) diff++;
    }
    assert.ok(diff > 0, 'the control must change some calls');
    // no GEFS row at all for a week ⇒ every gauge refused, never the ECMWF row
    delete w1.fallback;
    assert.equal(M.gefsModel(v3, 1), null);
    assert.equal(M.gaugeCalls(d, v3, 1).counts.refused, d.n);
});

ok('dots: refused is not drawn, a stronger call is larger, no call is small', () => {
    assert.equal(M.dotPx(M.CLS.NONE, 0.9), 0);
    assert.ok(M.dotPx(M.CLS.WETTER, 0.8) > M.dotPx(M.CLS.WETTER, 0.45));
    assert.ok(M.dotPx(M.CLS.NOCALL, 0.9) < M.dotPx(M.CLS.DRIER, 0.4));
});

ok('colours are the time-strip lane\'s picks (one palette for rain on this page)', () => {
    const src = readFileSync(new URL('../js/verdict-rain-model.js', import.meta.url), 'utf8');
    for (const [k, rgb] of [['wetter', '80,155,235'], ['drier', '230,160,60'], ['nocall', '150,160,175']]) {
        assert.ok(src.includes(`rgba(${rgb},`), `lane carries ${rgb}`);
        assert.ok(M.DOT_CSS[k].includes(rgb), `${k} dot carries ${rgb}`);
    }
    assert.deepEqual([...M.DOT_RGB[M.CLS.WETTER]].map((x) => Math.round(x * 255)), [80, 155, 235]);
    assert.deepEqual([...M.DOT_RGB[M.CLS.DRIER]].map((x) => Math.round(x * 255)), [230, 160, 60]);
});

ok('scene colours: through three r160 ACES + the sRGB encode, every dot lands on its key colour (±0.5/255)', () => {
    for (const k of [M.CLS.DRIER, M.CLS.NEAR, M.CLS.WETTER, M.CLS.NOCALL]) {
        const pick = [...M.DOT_RGB[k]];
        const back = M.acesFilmic(M.sceneColorFor(pick, 1.15), 1.15).map(M.srgbEncode);
        back.forEach((v, i) => assert.ok(Math.abs(v - pick[i]) * 255 < 0.5, `class ${k} ch ${i}: ${v * 255} vs ${pick[i] * 255}`));
    }
    // negative control: writing the sRGB pick straight into the linear scene washes it out
    const raw = M.acesFilmic([...M.DOT_RGB[M.CLS.DRIER]], 1.15).map(M.srgbEncode);
    assert.ok(raw[2] * 255 > 120, `amber's blue channel lifts to ${Math.round(raw[2] * 255)} — the pale cream first seen`);
    // a full-255 blue beside red 80 is out of ACES's reach (why wetter is 235)
    const out = M.acesFilmic(M.sceneColorFor([80 / 255, 160 / 255, 1], 1.15), 1.15).map(M.srgbEncode);
    assert.ok(Math.abs(out[0] * 255 - 80) > 20);
    assert.deepEqual(M.sceneColorFor([0.2, 0.3, 0.4], null), [0.2, 0.3, 0.4], '?hdr=0: the pick as written');
});

ok('picking: the nearest DRAWN gauge within the radius; refused gauges are skipped', () => {
    const lat = Float64Array.from([10, 10.5, -30]), lon = Float64Array.from([20, 20, 150]);
    const u = M.unitVectors(lat, lon);
    const cls = Uint8Array.from([M.CLS.WETTER, M.CLS.NONE, M.CLS.DRIER]);
    const p = M.unitVectors(Float64Array.from([10.45]), Float64Array.from([20]));
    assert.equal(M.nearestDrawn(u, cls, p[0], p[1], p[2], 0.02), 0, 'gauge 1 is closer but refused');
    assert.equal(M.nearestDrawn(u, cls, p[0], p[1], p[2], 0.001), -1);
    // the canonical frame: 90°E is −Z
    const e = M.unitVectors(Float64Array.from([0]), Float64Array.from([90]));
    assert.ok(Math.abs(e[2] + 1) < 1e-12);
});

ok('status line names the run, the week and its dates, and says when there is no call', () => {
    const d = M.decodeGaugeWeeks({ ...prod, run: '2026-12-06T00:00Z' });
    const s1 = M.statusLine(d, M.gaugeCalls(d, cal, 1), { state: 'in', week: 1 });
    assert.match(s1, /GEFS 2026-12-06 · week 1 \(2026-12-07 → 2026-12-13\): .* wetter/);
    const s3 = M.statusLine(d, M.gaugeCalls(d, cal, 3), { state: 'in', week: 3 });
    assert.match(s3, /no call this far out/);
    assert.match(M.statusLine(d, null, { state: 'before' }), /before this run's week 1/);
});

console.log(`\n${passed} passed`);
