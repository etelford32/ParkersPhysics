/**
 * tests/ovation-power.mjs — gate for js/ovation-power.js
 * (hemispheric auroral power for /api/noaa/aurora + /api/noaa/aurora-grid —
 * AurOracle's drivers and ensemble — AND js/swpc-feed.js, which feeds
 * earth.html, sun.html, solar-system.html and space-weather.html).
 *
 * Fixtures in tests/fixtures/aurora/ are REAL SWPC files fetched 2026-12-07 —
 * never hand-edit them. Run: node tests/ovation-power.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as K from '../js/ovation-power.js';
import * as API_RE from '../api/_lib/ovation-power.js';
const {
    parseHemiPower, parsePlanetaryK, kpAt, seriesWithKp, gridEstimateGw, gridIntegral,
    GRID_GW_PER_UNIT, activityFor, auroraPowerNorm, currentHemiPower,
    POWER_NORM_FLOOR_GW, POWER_NORM_FULL_GW,
} = K;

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

// 4. ONE copy: the routes' api/_lib module is a pure re-export of js/.
ok('api/_lib/ovation-power.js re-exports the js/ kernel (same functions, nothing extra)', () => {
    assert.deepEqual(Object.keys(API_RE).sort(), Object.keys(K).sort());
    for (const k of Object.keys(K)) assert.equal(API_RE[k], K[k], k);
});

// 5. The current row is the newest OBSERVATION at or before now.
ok('currentHemiPower takes the newest observation ≤ now, never a future one', () => {
    const last = rows[rows.length - 1];
    assert.equal(currentHemiPower(rows, last.obsMs + 60e3), last);
    const prev = currentHemiPower(rows, last.obsMs - 1);
    assert.ok(prev && prev.obsMs < last.obsMs);
    assert.equal(currentHemiPower(rows, rows[0].obsMs - 1), null);
    assert.equal(currentHemiPower(null, Date.now()), null);
});

// 6. Display brightness. The visuals were tuned on `grid_GW / 600` with the
//    ~20× grid number; the replacement must keep a QUIET day in that range,
//    stop saturating storms, and a naive linear /600 on REAL GW must fail.
ok('auroraPowerNorm anchors: floor 0, full 1, 20 GW ≈ 0.5, monotone, null on unknown', () => {
    assert.equal(auroraPowerNorm(POWER_NORM_FLOOR_GW), 0);
    assert.equal(auroraPowerNorm(0), 0);
    assert.equal(auroraPowerNorm(POWER_NORM_FULL_GW), 1);
    assert.equal(auroraPowerNorm(900), 1);
    assert.ok(Math.abs(auroraPowerNorm(20) - 0.5) < 1e-12);
    let prev = -1;
    for (let g = 2; g <= 200; g += 0.5) { const v = auroraPowerNorm(g); assert.ok(v > prev); prev = v; }
    for (const bad of [null, undefined, NaN, 'x']) assert.equal(auroraPowerNorm(bad), null);
});
ok('a real quiet day lands where the old visuals sat; storms keep headroom', () => {
    const pub = rows[rows.length - 1].north;                           // 11 GW
    const oldNorm = Math.min(1, integ.sum_north * 0.025 / 600);        // what the shaders saw
    const newNorm = auroraPowerNorm(pub);
    assert.ok(newNorm > 0.25 && newNorm < 0.6, `quiet day ${newNorm.toFixed(2)}`);
    assert.ok(oldNorm > 0.25, `old quiet-day norm ${oldNorm.toFixed(2)}`);
    // The old pipeline saturated at grid 600 GW ≡ this many REAL GW:
    const satReal = (600 / 0.025) * GRID_GW_PER_UNIT;
    assert.ok(satReal < 40, `old saturation at ~${satReal.toFixed(0)} real GW`);
    assert.ok(auroraPowerNorm(50) < 0.75 && auroraPowerNorm(100) < 0.9);
});
ok('NEGATIVE CONTROL: linear /600 on the real number makes a quiet oval vanish', () => {
    assert.ok(rows[rows.length - 1].north / 600 < 0.05);
});

// 7. js/swpc-feed.js reads THIS kernel — no private scale, no /600 left.
ok('swpc-feed reads the published file and the kernel, with no private scale', () => {
    const src = readFileSync(new URL('../js/swpc-feed.js', import.meta.url), 'utf8');
    assert.match(src, /from '\.\/ovation-power\.js'/);
    assert.match(src, /fetchNoaa\(HEMI_POWER_URL, 'text'\)/);
    assert.doesNotMatch(src, /aurora_power_(north|south)\s*\/\s*600/);
    assert.doesNotMatch(src, /_OVATION_PROB_TO_GW|\* 0\.025/, 'no private grid scale');
    assert.match(src, /auroraPowerNorm\(raw\.aurora_power_north\)/);
    const pass = readFileSync(new URL('../api/noaa/passthrough.js', import.meta.url), 'utf8');
    assert.ok(pass.includes("'text/aurora-nowcast-hemi-power.txt'"), 'mirror allows the file');
    const earth = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    assert.doesNotMatch(earth, /aurNorth[^;\n]*\/ 600/, 'earth.html no longer divides power by 600');
    assert.match(earth, /aurora_power_source === 'swpc-published'/, 'only published power is stored');
});
// 8. The feed boots with a 2 GW PLACEHOLDER (aurora_power_source 'none');
// no page may print it as a measurement (solar-system.html did, caught by
// tests/aurora-power-pages.spec.js).
ok('no readout prints the boot placeholder as a measured power', () => {
    const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.match(rd('js/swpc-feed.js'), /aurora_power_source: 'none'/);
    assert.match(rd('earth.html'), /aurNorth = sw\.aurora_power_source === 'none' \? null/);
    assert.match(rd('solar-system.html'), /aN = sw\.aurora_power_source === 'none' \? null/);
    assert.match(rd('space-weather.html'), /hpi > 0 && d\.aurora_power_source !== 'none'/);
});
ok('the grid fallback estimate is positive per hemisphere', () => {
    // a tiny real-shaped grid
    const g = [[0, 65, 40], [10, 70, 20], [0, -68, 30]];
    const est = gridEstimateGw(gridIntegral(g));
    assert.ok(est.north > 0 && est.south > 0);
});

console.log(`ovation-power: ${n} checks passed`);
