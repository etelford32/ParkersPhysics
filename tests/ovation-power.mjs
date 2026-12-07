/**
 * tests/ovation-power.mjs — gate for api/_lib/ovation-power.js
 * (hemispheric auroral power for /api/noaa/aurora + /api/noaa/aurora-grid,
 * which AurOracle's drivers and ensemble run on).
 *
 * Fixtures in tests/fixtures/aurora/ are REAL SWPC files fetched 2026-12-07 —
 * never hand-edit them. Run: node tests/ovation-power.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    parseHemiPower, parsePlanetaryK, kpAt, seriesWithKp, gridEstimateGw,
    GRID_GW_PER_UNIT, activityFor,
} from '../api/_lib/ovation-power.js';

const fx = (f) => new URL(`./fixtures/aurora/${f}`, import.meta.url);
const hpText = readFileSync(fx('hemi-power-2026-12-07.txt'), 'utf8');
const kpJson = JSON.parse(readFileSync(fx('planetary-k-2026-12-07.json'), 'utf8'));
const integ  = JSON.parse(readFileSync(fx('ovation-integral-2026-12-07.json'), 'utf8'));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓', name); };

// 1. The published file parses: every data line, oldest-first, real values.
const rows = parseHemiPower(hpText);
const dataLines = hpText.split('\n').filter(l => l && l[0] !== '#' && l.trim()).length;
ok('every data line of the real file parses', () => {
    assert.equal(rows.length, dataLines);
    assert.ok(rows.length > 150);
});
ok('rows are oldest-first and valid time follows observation', () => {
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].validMs >= rows[i - 1].validMs);
    for (const r of rows) assert.ok(r.validMs > r.obsMs && r.validMs - r.obsMs < 2 * 3600e3);
});
ok('the newest row is the one the file ends with (14:05 obs → 14:50 valid, 11/11 GW)', () => {
    const last = rows[rows.length - 1];
    assert.equal(new Date(last.obsMs).toISOString(), '2026-12-07T14:05:00.000Z');
    assert.equal(new Date(last.validMs).toISOString(), '2026-12-07T14:50:00.000Z');
    assert.equal(last.north, 11); assert.equal(last.south, 11);
});
ok('n/a and junk lines are skipped, never zero-filled', () => {
    const t = '# hdr\n2026-12-07_00:00    2026-12-07_00:45      n/a      n/a\n' +
              '2026-12-07_00:05    2026-12-07_00:50      12      n/a\nnot a row\n';
    const r = parseHemiPower(t);
    assert.equal(r.length, 1);
    assert.equal(r[0].north, 12); assert.equal(r[0].south, null);
    assert.deepEqual(parseHemiPower(null), []);
});

// 2. The grid scale: the REAL grid integral at the same forecast time as the
//    file's last row must land near SWPC's published value…
ok('grid estimate is within 25 % of SWPC\'s published GW at the same instant', () => {
    assert.equal(integ.forecast_time, '2026-12-07T14:50:00Z');
    const est = gridEstimateGw({ north: integ.sum_north, south: integ.sum_south });
    for (const [e, pub] of [[est.north, 11], [est.south, 11]]) {
        assert.ok(Math.abs(e / pub - 1) < 0.25, `estimate ${e.toFixed(1)} vs published ${pub}`);
    }
});
// …and the scale that shipped until 2026-12-07 must FAIL the same check
// (negative control: it read ~20× high — 510 GW "extreme" on a Kp 2.7 day).
ok('NEGATIVE CONTROL: the old 0.025 scale is rejected by the same check', () => {
    const old = integ.sum_north * 0.025;
    assert.ok(old / 11 > 10, `old scale gave ${old.toFixed(0)} GW`);
    assert.equal(activityFor(old), 'extreme');
    assert.equal(activityFor(integ.sum_north * GRID_GW_PER_UNIT), 'moderate');
});

// 3. Observed Kp joins by the block CONTAINING the instant, never the nearest.
const kpRows = parsePlanetaryK(kpJson);
ok('planetary Kp parses oldest-first in 0..9', () => {
    assert.ok(kpRows.length >= 50);
    for (let i = 1; i < kpRows.length; i++) assert.ok(kpRows[i].tMs > kpRows[i - 1].tMs);
    for (const r of kpRows) assert.ok(r.kp >= 0 && r.kp <= 9);
});
ok('kpAt takes the containing 3-h block; past the newest block it is null', () => {
    const last = kpRows[kpRows.length - 1];                 // 2026-12-07T09:00 Kp 1.67
    assert.equal(new Date(last.tMs).toISOString(), '2026-12-07T09:00:00.000Z');
    assert.equal(kpAt(kpRows, last.tMs + 2.9 * 3600e3), last.kp);
    assert.equal(kpAt(kpRows, last.tMs + 3.1 * 3600e3), null);  // nearest would say 1.67
    assert.equal(kpAt(kpRows, last.tMs - 1), kpRows[kpRows.length - 2].kp);
    assert.equal(kpAt(kpRows, kpRows[0].tMs - 1), null);
});
ok('series rows are [validMs, N, S, kp|null] and the tail after the last block has no Kp', () => {
    const s = seriesWithKp(rows, kpRows);
    assert.equal(s.length, rows.length);
    assert.ok(s.every(r => r.length === 4));
    assert.ok(s.filter(r => r[3] != null).length > 100);
    assert.equal(s[s.length - 1][3], null);
});
ok('the header-row table form of planetary-k parses the same', () => {
    const table = [['time_tag', 'Kp', 'a_running'], ...kpJson.map(r => [r.time_tag.replace('T', ' '), String(r.Kp), r.a_running])];
    assert.deepEqual(parsePlanetaryK(table), kpRows);
});

console.log(`ovation-power: ${n} checks passed`);
