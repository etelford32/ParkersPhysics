// tests/precip-normals.mjs — js/precip-normals.js against its own bake.
//
//   node tests/precip-normals.mjs
//
// 1. Every read scripts/build-precip-normals.py made (tests/fixtures/precip/normals-check.json)
//    is reproduced to 1e-9 from the shard files — the Python reader and the JS reader are one.
// 2. At the sample days the served value is the EXACT daily normal to the quantisation step;
//    between them it stays inside the sampling error the bake measured and published.
//    Negative control: a 1-based day of year (the off-by-one pandas invites) misses.
// 3. The shard index is complete, and the nearest-gauge search equals brute force,
//    including across a shard edge and the antimeridian; past NORMAL_MAX_KM there is none.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { shardName, shardsNear, nearestGauge, normalAt, doyIndex, distanceKm, NORMAL_MAX_KM } from '../js/precip-normals.js';

const DIR = new URL('../data/precip/normals/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', DIR)));
const fix = JSON.parse(readFileSync(new URL('./fixtures/precip/normals-check.json', import.meta.url)));
const shard = (n) => JSON.parse(readFileSync(new URL(`${n}.json`, DIR)));
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };

// 1 ── the bake's own reads ───────────────────────────────────────────────────
{
    let worst = 0, reads = 0;
    for (const g of fix.gauges) {
        const sh = shard(shardName(g.lat, g.lon));
        const i = sh.ids.indexOf(g.id);
        assert.ok(i >= 0, `${g.id} is in its shard`);
        const gauge = { wet: sh.wet[i], heavy: sh.heavy[i], wkm: sh.wkm[i], q1: sh.q1[i], q2: sh.q2[i] };
        for (const r of g.read) {
            const got = normalAt(gauge, fix.samples, r.doy);
            for (const k of ['wet', 'heavy', 'wkm', 'q1', 'q2']) {
                if (r[k] == null) { assert.equal(got[k], null); continue; }
                worst = Math.max(worst, Math.abs(got[k] - r[k])); reads++;
            }
        }
    }
    assert.ok(reads >= 300, `too few reads (${reads})`);
    assert.ok(worst < 1e-9, `JS differs from the bake by ${worst}`);
    ok(`${reads} baked reads reproduced (worst ${worst.toExponential(1)})`);
}

// 2 ── against the EXACT daily normal ─────────────────────────────────────────
{
    const se = index.sampling_error;
    let atSample = 0, between = 0, ctrl = 0;
    for (const g of fix.gauges) {
        const sh = shard(shardName(g.lat, g.lon));
        const i = sh.ids.indexOf(g.id);
        const gauge = { wet: sh.wet[i], heavy: sh.heavy[i], wkm: sh.wkm[i], q1: sh.q1[i], q2: sh.q2[i] };
        for (let d = 0; d < 366; d++) {
            const got = normalAt(gauge, fix.samples, d);
            for (const k of ['wet', 'heavy', 'wkm']) {
                const ex = g.exact[k][d];
                if (ex == null || got[k] == null) continue;
                const e = Math.abs(got[k] - ex);
                if (fix.samples.includes(d)) atSample = Math.max(atSample, e / (k === 'wkm' ? 0.05 : 0.0005));
                else between = Math.max(between, e / se[k].max);
            }
            if (d < 365 && g.exact.wet[d] != null) {
                const off = normalAt(gauge, fix.samples, d + 1).wet;          // the 1-based reading
                if (off != null) ctrl = Math.max(ctrl, Math.abs(off - g.exact.wet[d]));
            }
        }
    }
    assert.ok(atSample <= 1 + 1e-9, `at a sample day the served normal is off by ${atSample} half-steps`);
    assert.ok(between <= 1 + 1e-9, 'between samples the error stays inside the published maximum');
    assert.ok(ctrl > 0.0005, 'the 1-based day-of-year control must miss by more than a quantisation step');
    assert.ok(se.wet.p99 < 0.03 && se.heavy.p99 < 0.03, `sampling error p99 grew: ${JSON.stringify(se)}`);
    ok(`exact at the sample days; ≤ published error between (wet p99 ${se.wet.p99}); 1-based control misses by ${ctrl.toFixed(4)}`);
}

// 3 ── index, shards, nearest gauge ──────────────────────────────────────────
{
    const files = readdirSync(DIR).filter((f) => f !== 'index.json').map((f) => f.replace(/\.json$/, '')).sort();
    assert.deepEqual(files, Object.keys(index.shards).sort(), 'the index lists exactly the shard files');
    let total = 0;
    for (const f of files) {
        const s = shard(f);
        assert.equal(s.ids.length, index.shards[f]);
        assert.ok(s.ids.every((_, i) => shardName(s.lat[i], s.lon[i]) === f), `${f}: every gauge sits in its own shard`);
        total += s.ids.length;
    }
    assert.equal(total, index.n_gauges);
    assert.deepEqual(index.period, ['2016-01-01', '2024-12-31'], 'the calibration’s normal years');
    assert.equal(index.samples.length, 74);
    assert.equal(doyIndex('2024-02-29'), 59);

    assert.equal(shardName(40.015, -105.271), 'N40W110');
    assert.equal(shardName(-0.1, 0.1), 'S10E000');
    assert.ok(shardsNear(40.2, -100.1).includes('N40W110') && shardsNear(40.2, -100.1).includes('N40W100'), 'an edge reaches across');
    assert.ok(shardsNear(10, 179.9).some((s) => s.endsWith('W180')), 'the antimeridian reaches across');
    assert.deepEqual(shardsNear(40, -105, { available: ['N40W110'] }), ['N40W110']);

    // nearest == brute force over every gauge, for points around the US, Europe, and an edge
    const all = files.map(shard);
    let checked = 0;
    for (const [la, lo] of [[40.015, -105.271], [40.2, -100.05], [51.5, -0.12], [35.0, 139.7], [-33.9, 151.2], [64.1, -21.9], [-12, -140]]) {
        const near = shardsNear(la, lo, { available: Object.keys(index.shards) }).map(shard);
        const got = nearestGauge(near, la, lo);
        let best = null;
        for (const s of all) s.ids.forEach((id, i) => {
            const d = distanceKm(la, lo, s.lat[i], s.lon[i]);
            if (d <= NORMAL_MAX_KM && (!best || d < best.km || (d === best.km && id < best.id))) best = { id, km: d };
        });
        assert.equal(got?.id ?? null, best?.id ?? null, `${la},${lo}`);
        checked++;
    }
    assert.equal(nearestGauge(all.map((x) => x), -12, -140), null, 'mid-Pacific: no gauge within reach');
    ok(`${files.length} shards, ${total} gauges; nearest gauge equals brute force at ${checked} places`);
}

console.log(`precip-normals: ${n} checks passed`);
