/**
 * seafloor-srtm15.mjs — gates for the 15″ sea-floor archive and the coverage numbers
 * (SEA_FLOOR_EARTH_PLAN.md S1 + S2; js/seafloor/srtm15-tile.js, js/seafloor/coverage.js, /api/seafloor/tile).
 *
 *   node tests/seafloor-srtm15.mjs
 *
 * ORACLES, each independent of the code under test:
 *  - tests/fixtures/seafloor/srtm15-tile-78-322.bin.gz is a REAL tile and srtm15-oracle.json the same
 *    cells read a SECOND way (raw HDF5 chunks, inflated and un-shuffled by hand) by
 *    tests/seafloor_srtm15_test.py — the JS reader must reproduce them exactly;
 *  - the coverage percentages are re-derived from the 0.125° grid by `areaStats` and must equal the
 *    bake's own 15″ sums (an identity up to the grid's 1/250 quantisation), with an unweighted sum as
 *    the NEGATIVE CONTROL; and the fixture tile's own measured share must equal the coverage grid's
 *    cells over the same square degree — the tile archive and the coverage grid are one bake.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from '../js/seafloor/srtm15-tile.js';
import * as C from '../js/seafloor/coverage.js';
import { diveWindow } from '../js/seafloor/free-dive.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p));
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`); n++; };

// ── 1. a REAL tile against the independent read ─────────────────────────────
console.log('1. the real tile against the raw-chunk oracle');
const oracle = JSON.parse(rd('tests/fixtures/seafloor/srtm15-oracle.json'));
const tile = T.decodeTile(new Uint8Array(zlib.gunzipSync(rd(`tests/fixtures/seafloor/srtm15-tile-${oracle.ty}-${oracle.tx}.bin.gz`))));
for (const s of oracle.samples) {
    const k = s.row * T.TILE_PX + s.col;
    assert.equal(tile.elev[k], s.elev, `elevation at ${s.row},${s.col}`);
    assert.equal(tile.cls[k], s.cls, `class at ${s.row},${s.col}`);
    if (s.elev < 0) ok((s.sid === 0) === (s.cls === T.C_PRED), 'a predicted cell is exactly an ocean cell with source id 0');
    n += 2;
}
const reader = T.srtmReader((ty, tx) => (ty === oracle.ty && tx === oracle.tx ? tile : null));
for (const s of oracle.samples) {
    if (s.row === 0 || s.col === 0 || s.row === T.TILE_PX - 1 || s.col === T.TILE_PX - 1) continue;
    near(reader.elevationAt(s.lat, s.lon), s.elev, 1e-3, 'at a pixel centre the bilinear reader returns the pixel (oracle coordinates are rounded to 1e-9°)');
    assert.equal(reader.classAt(s.lat, s.lon), s.cls); n++;
}
for (const b of oracle.bilinear) near(reader.elevationAt(b.lat, b.lon), b.elev, 1e-6, 'bilinear between centres matches the oracle');
ok(T.tileOf(oracle.samples[0].lat, oracle.samples[0].lon).ty === oracle.ty && T.tileOf(oracle.samples[0].lat, oracle.samples[0].lon).tx === oracle.tx, 'tileOf finds the tile');
const dk = oracle.deepest.row * T.TILE_PX + oracle.deepest.col;
assert.equal(-tile.elev[dk], oracle.deepest.depth_m); n++;
console.log(`   tile ${oracle.ty}/${oracle.tx}: deepest ${oracle.deepest.depth_m} m; ${oracle.samples.length} cells and ${oracle.bilinear.length} bilinear points agree`);
// NEGATIVE CONTROL: reading the tile south-up (as the netCDF stores it) misplaces the cells
{ let miss = 0; for (const s of oracle.samples) if (tile.elev[(T.TILE_PX - 1 - s.row) * T.TILE_PX + s.col] !== s.elev) miss++; ok(miss > oracle.samples.length / 2, `NEGATIVE CONTROL: a south-up read misses ${miss} of ${oracle.samples.length} cells`); }
assert.throws(() => T.decodeTile(new Uint8Array(100)), /bytes/); n++;

// ── 2. windows, tiles and holes ─────────────────────────────────────────────
console.log('2. windows: the tiles they need, holes, the 15″ survey');
for (const [la, lo] of [[11.35, 142.4], [-23.2, -174.7], [10, 179.2], [-10, -179.9], [60, 0.1], [-60, 120]]) {
    const w = diveWindow(la, lo), need = new Set(T.tilesForWindow(w).map((t) => `${t.ty}/${t.tx}`));
    let missing = 0;
    for (let j = 0; j < w.ny; j += 7) for (let i = 0; i < w.nx; i += 7) {
        const lat = w.north - j * w.step_deg, lon = w.west + i * w.step_deg;
        for (const [dl, dn] of [[0, 0], [T.PX_DEG, T.PX_DEG], [-T.PX_DEG, -T.PX_DEG]]) { const t = T.tileOf(lat + dl, lon + dn); if (!need.has(`${t.ty}/${t.tx}`)) missing++; }
    }
    ok(missing === 0, `window at ${la},${lo}: every node and its bilinear stencil lies in the ${need.size} listed tiles (dateline wrap included)`);
}
{
    const win = { north: 11.9, west: 142.1, step_deg: 1 / 60, nx: 31, ny: 31 };
    const g = T.gridFromSrtm(win, reader);
    ok(g.holes === 0, 'a window inside the tile has no holes');
    const none = T.gridFromSrtm(win, T.srtmReader(() => null));
    ok(none.holes === win.nx * win.ny, 'NEGATIVE CONTROL: with no tile every node is a hole, never sea level');
    // the survey, against a brute count over the pixel centres inside the window
    const v = T.windowSurvey(win, reader);
    let o = 0, m = 0, deep = 0;
    const south = win.north - (win.ny - 1) * win.step_deg, east = win.west + (win.nx - 1) * win.step_deg;
    for (let r = 0; r < T.TILE_PX; r++) for (let c = 0; c < T.TILE_PX; c++) {
        const lat = 90 - oracle.ty - (r + 0.5) * T.PX_DEG, lon = -180 + oracle.tx + (c + 0.5) * T.PX_DEG;
        if (lat > win.north || lat < south || lon < win.west || lon > east) continue;
        const cl = tile.cls[r * T.TILE_PX + c]; if (cl === T.C_LAND || cl === T.C_LAKE) continue;
        const w = Math.cos(lat * Math.PI / 180); o += w; if (cl !== T.C_PRED) m += w; deep = Math.min(deep, tile.elev[r * T.TILE_PX + c]);
    }
    near(v.measuredShare, m / o, 1e-12, 'the window survey counts the measured 15″ cells it contains');
    ok(v.deepest15s.depth_m === -deep && v.holes === 0, `and finds the deepest 15″ cell (${-deep} m)`);
    ok(v.deepest15s.depth_m >= g.deepest.depth_m, 'the 15″ deepest cell is at least as deep as the 1′ bilinear grid says');
}

// ── 3. the route's request validation (no passthrough) ───────────────────────
console.log('3. /api/seafloor/tile');
assert.deepEqual(T.parseTileQuery({ ty: '78', tx: '322' }), { ty: 78, tx: 322 }); n++;
for (const q of [{ ty: '180', tx: '0' }, { ty: '0', tx: '360' }, { ty: '-1', tx: '2' }, { ty: '1.5', tx: '2' }, { ty: '1', tx: '2', url: 'http://x' }, { ty: '1' }, { ty: '1e2', tx: '3' }])
    ok(T.parseTileQuery(q).error, `refused: ${JSON.stringify(q)}`);
ok(T.tileKey(78, 322) === 'seafloor/srtm15/v2.7/15s/78/322.bin.gz', 'the key is the baker\'s');
const bakeSrc = rd('scripts/build-seafloor-srtm15.py').toString();
ok(bakeSrc.includes("f'{R2_ROOT}/15s/{ty}/{tx}.bin.gz'") && bakeSrc.includes("R2_ROOT = f'seafloor/srtm15/{VERSION}'") && bakeSrc.includes("VERSION = 'v2.7'"), 'the baker writes the key the reader asks for');
ok(bakeSrc.includes("SCHEMA = 'seafloor-srtm15-tile-v1'"), 'one schema name on both sides');
{
    const route = rd('api/seafloor/tile.js').toString();
    ok(!/searchParams\.get\(['"]url|fetch\(q\.|fetch\(url\b/.test(route) && route.includes('tileKey(t.ty, t.tx)'), 'the route rebuilds the key from two integers: no passthrough');
    for (const k of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) delete process.env[k];
    const { default: handler } = await import('../api/seafloor/tile.js');
    const probe = await handler(new Request('https://x/api/seafloor/tile'));
    const body = await probe.json();
    ok(probe.status === 200 && body.freshness === 'expired' && body.reasons.includes('r2_not_configured'), 'R2 unset: the probe is 200 + expired + a reason, never a 5xx');
    ok((await handler(new Request('https://x/api/seafloor/tile?ty=999&tx=1'))).status === 400, 'a bad tile request is 400');
    ok((await handler(new Request('https://x/api/seafloor/tile?ty=1&tx=1'))).status === 503, 'a tile with R2 unset is 503 (the page falls back to ETOPO1 and says so)');
}

// ── 4. coverage: the bake's 15″ sums re-derived from the grid ────────────────
console.log('4. coverage: identities');
const doc = JSON.parse(rd('data/seafloor/coverage.json'));
const cov = C.decodeCoverage(doc.coverage_grid, new Uint8Array(zlib.gunzipSync(rd('data/seafloor/' + doc.coverage_grid.file))));
{
    const w = C.areaStats(cov);
    near(w.fraction, doc.world.fraction, 0.002, 'world: the grid re-derives the bake\'s measured share');
    for (const r of doc.by_latitude) {
        const [a, b] = r.band.split('..').map(Number);
        if (r.ocean_km2 < 2e6) continue;
        near(C.areaStats(cov, { latMin: a, latMax: b }).fraction, r.fraction, 0.004, `latitude ${r.band}`);
    }
    // NEGATIVE CONTROL: the same sum without spherical areas (every cell equal) is not the planet's
    let o = 0, m = 0; for (let k = 0; k < cov.frac.length; k++) { if (cov.frac[k] === 255) continue; o += cov.share[k]; m += cov.share[k] * cov.frac[k] / 250; }
    ok(Math.abs(m / o - doc.world.fraction) > 0.005, `NEGATIVE CONTROL: unweighted by area the share reads ${(100 * m / o).toFixed(2)} % vs ${(100 * doc.world.fraction).toFixed(2)} %`);
    ok(doc.by_cell_size['15s'].fraction <= doc.by_cell_size['1m'].fraction && doc.by_cell_size['1m'].fraction <= doc.by_cell_size['5m'].fraction, 'coarser cells can only count MORE of the ocean as measured');
    near(doc.by_cell_size['15s'].fraction, doc.world.fraction, 1e-9, 'the headline is the 15″ definition');
    const sumDepth = doc.by_depth.reduce((a, r) => a + r.ocean_km2, 0), sumBasin = Object.values(doc.by_basin).reduce((a, r) => a + r.ocean_km2, 0);
    near(sumDepth / doc.world.ocean_km2, 1, 1e-4, 'the depth bands partition the ocean');
    near(sumBasin / doc.world.ocean_km2, 1, 1e-4, 'the basins partition the ocean');
    near(doc.world.ocean_km2 / 1e6, 361, 8, 'the ocean is ~361 million km² (Earth\'s, from any atlas)');
    const classSum = Object.values(doc.by_class_km2).reduce((a, v) => a + v, 0);
    near(classSum / doc.world.measured_km2, 1, 1e-4, 'the classes partition the measured area');
    ok(doc.basin_rule && doc.definition && doc.class_rule.metadata, 'the definitions travel with the numbers');
    console.log(`   world ${(100 * doc.world.fraction).toFixed(2)} % measured at 15″, ${(100 * doc.by_cell_size['1m'].fraction).toFixed(1)} % at 1′, ${(100 * doc.by_cell_size['5m'].fraction).toFixed(1)} % at 5′`);
}
// the fixture tile and the coverage grid are one bake: its square degree, cell by cell
{
    const step = cov.step, j0 = oracle.ty / step, i0 = oracle.tx / step, per = 1 / step;
    let o = 0, m = 0;
    for (let j = j0; j < j0 + per; j++) for (let i = i0; i < i0 + per; i++) { const k = j * cov.nx + i; if (cov.frac[k] === 255) continue; o += cov.share[k]; m += cov.share[k] * cov.frac[k] / 250; }
    let to = 0, tm = 0; for (let k = 0; k < tile.cls.length; k++) { const c = tile.cls[k]; if (c === T.C_LAND || c === T.C_LAKE) continue; to++; if (c !== T.C_PRED) tm++; }
    near(m / o, tm / to, 0.004, 'the tile archive and the coverage grid agree over the fixture\'s square degree');
    const at = C.coverageAt(cov, 11.35, 142.2); ok(at.measured > 0.5 && at.cls === 0, 'Challenger Deep is mostly measured, by multibeam');
}
// ── 5. the globe's grid is SRTM15+ now ──────────────────────────────────────
{
    const index = JSON.parse(rd('data/seafloor/index.json'));
    ok(/SRTM15\+ V2\.7/.test(index.world.source) && !('polar_cap_deg' in index.world), 'the globe grid says it is SRTM15+ (and has no Mercator cap any more)');
    const tex = C.coverageTexture({ nx: 4, ny: 1, frac: new Uint8Array([255, 0, 250, 125]), share: new Uint8Array([0, 250, 250, 250]), dom: new Uint8Array([255, 255, 0, 0]) });
    ok(tex[0] === C.LAND_COLOR[0] && tex[4] === C.PREDICTED_COLOR[0] && tex[8] === C.CLASS_COLORS[0][0], 'the layer colours: land, predicted, fully measured by multibeam');
    const p = C.PREDICTED_COLOR[2], m = C.CLASS_COLORS[0][2], half = tex[14];
    near((half - p) / (m - p), C.MEASURED_FLOOR + (1 - C.MEASURED_FLOOR) * 0.5, 0.01, 'brightness is LINEAR in the measured share above its floor (no √ stretch)');
}
console.log(`seafloor-srtm15: ${n} checks passed`);
