// tests/ovation-grid.mjs — the COMPLETE OVATION band and how it is drawn.
//
//   node tests/ovation-grid.mjs
//
// Pins js/ovation-grid.js (encode ⇄ decode, the texture layout normalToUV
// reads, the display rule and its GENERATED GLSL), proves on a planted storm
// that the route's capped `cells` list loses the oval's equatorward edge while
// `band` keeps it (the reason the band exists), runs the real route handler on
// a stubbed NOAA, and checks by source text that EarthView draws its oval from
// the band and that the shader's OVATION branch does not re-boost by
// hemispheric power.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import {
    GRID_W, GRID_H, gridRow, rowLat, encodeBand, decodeBand,
    probabilityTexture, ovationDisplay, OVATION_DISPLAY_GLSL, OVATION_DISPLAY_GLSL_EARTH,
    OVATION_GAMMA_EARTH, ovationDisplayGlsl, P_FULL, capReport,
    cellsFromBand, bandField,
} from '../js/ovation-grid.js';
import {
    P_FULL as HERO_P_FULL, auroraProduct, dipoleFrame, curtainDirection, canonToLatLon,
    sampleGrid, TH_MIN, TH_MAX, TH_STEP, P_VALID,
} from '../js/hero-aurora.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓', name); };
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

/** A whole-planet NOAA grid (every 1° cell, as ovation_aurora_latest ships). */
function noaaGrid(probAt) {
    const coords = [];
    for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) {
        coords.push([lon, lat, Math.round(probAt(lat, lon))]);
    }
    return coords;
}
/** Planted storm: a ring 50–72° N/S, brightest (60 %) at 66°, fading to 4–8 % at 50–54°. */
const storm = (lat) => {
    const a = Math.abs(lat);
    if (a < 50 || a > 72) return 0;
    return 60 * Math.exp(-(((a - 66) / 6.5) ** 2));
};

ok('row index ⇄ latitude round-trips over the whole planet (south first)', () => {
    for (let r = 0; r < GRID_H; r++) assert.equal(gridRow(rowLat(r)), r);
    assert.equal(gridRow(-90), 0); assert.equal(gridRow(90), GRID_H - 1); assert.equal(gridRow(91), -1);
    assert.equal(GRID_W, 360); assert.equal(GRID_H, 181);
});

ok('encode → decode is exact for every cell of the planet (no floor, no cap)', () => {
    const coords = noaaGrid((lat, lon) => (((lat * 7 + lon * 3) % 101) + 101) % 101);
    const u8 = decodeBand(encodeBand(coords));
    assert.ok(u8);
    for (const [lon, lat, p] of coords) assert.equal(u8[gridRow(lat) * GRID_W + lon], p, `lat ${lat} lon ${lon}`);
    // A malformed band is refused, never half-read.
    assert.equal(decodeBand({ ...encodeBand(coords), w: 359 }), null);
    assert.equal(decodeBand({ encoding: 'u8-b64', w: 360, h: GRID_H, lat0: -90, data: 'AAAA' }), null);
    assert.equal(decodeBand(null), null);
});

ok('texture layout is normalToUV\'s: row 0 = north, column 0 = lon −180, value = p/100', () => {
    // One hot cell at 70° N, 100° E.
    const coords = noaaGrid((lat, lon) => (lat === 70 && lon === 100 ? 80 : 0));
    const tex = probabilityTexture(decodeBand(encodeBand(coords)));
    let best = -1, at = -1;
    for (let i = 0; i < tex.length; i++) if (tex[i] > best) { best = tex[i]; at = i; }
    const r = Math.floor(at / 360), c = at % 360;
    const lat = 90 - (r + 0.5), lon = -180 + (c + 0.5);
    assert.ok(Math.abs(lat - 70) <= 1, `peak lat ${lat}`);
    assert.ok(Math.abs(lon - 100) <= 1, `peak lon ${lon}`);
    // normalToUV: u = (lon + 180)/360, v = 0.5 − lat/180  → the same texel.
    const u = (100 + 180) / 360, v = 0.5 - 70 / 180;
    assert.ok(Math.abs(Math.floor(u * 360) - c) <= 1); assert.ok(Math.abs(Math.floor(v * 180) - r) <= 1);
    // NEGATIVE CONTROL: the flipped layout (row 0 = south) puts it at 70° S.
    const flippedLat = -90 + (r + 0.5);
    assert.ok(Math.abs(flippedLat + 70) <= 1);
    // Value is the probability: an 80 % cell reads 80 % on its own texel centre.
    const anchor = probabilityTexture(decodeBand(encodeBand(noaaGrid((la) => (la >= 60 && la <= 80 ? 80 : 0)))));
    assert.equal(anchor[(90 - 70 - 1) * 360 + 0], Math.round(80 * 2.55));
});

ok('display rule: √(p/P_FULL) clamped, ONE P_FULL shared with the hero', () => {
    assert.equal(P_FULL, HERO_P_FULL);
    assert.equal(ovationDisplay(0), 0);
    assert.equal(ovationDisplay(P_FULL), 1);
    assert.equal(ovationDisplay(100), 1);
    assert.ok(Math.abs(ovationDisplay(P_FULL / 4) - 0.5) < 1e-12);
    assert.ok(ovationDisplay(5) < ovationDisplay(10) && ovationDisplay(10) < ovationDisplay(20));
});

function runGlsl(text) {
    const body = text.match(/\{([\s\S]*)\}/)[1]
        .replace(/float\s+/g, 'let ')
        .replace(/sqrt\(/g, 'Math.sqrt(')
        .replace(/pow\(/g, 'Math.pow(')
        .replace(/clamp\(([^,]+),\s*([^,]+),\s*([^)]+)\)/g, 'Math.min(Math.max($1, $2), $3)');
    return new Function('tex01', body);
}

ok('the generated GLSL computes the same display weight (transliterated back and run, every gamma)', () => {
    for (const [text, gamma] of [[OVATION_DISPLAY_GLSL, 0.5], [OVATION_DISPLAY_GLSL_EARTH, OVATION_GAMMA_EARTH],
                                 [ovationDisplayGlsl(0.7), 0.7]]) {
        const glsl = runGlsl(text);
        for (let p = 0; p <= 100; p += 0.5) {
            const tex01 = Math.round(p * 2.55) / 255;
            assert.ok(Math.abs(glsl(tex01) - ovationDisplay(tex01 * 100, gamma)) < 1e-6, `gamma ${gamma} p ${p}`);
        }
        assert.ok(text.includes(P_FULL.toFixed(1)), 'P_FULL is interpolated, not typed');
    }
    // The hero's rule is byte-identical to the constant it was before gamma existed.
    assert.match(OVATION_DISPLAY_GLSL, /return sqrt\(clamp\(pPct \/ 30\.0, 0\.0, 1\.0\)\);/);
});

ok('EarthView QUIET-DAY DIMMING: linear draws a 5–15 % oval at ≤ half √; storms unchanged', () => {
    assert.equal(OVATION_GAMMA_EARTH, 1);
    for (const p of [5, 10, 15]) {
        const lin = ovationDisplay(p, OVATION_GAMMA_EARTH), sq = ovationDisplay(p);
        assert.ok(lin < 0.71 * sq, `p ${p}: ${lin.toFixed(3)} vs √ ${sq.toFixed(3)}`);
    }
    for (const p of [P_FULL, 50, 100]) assert.equal(ovationDisplay(p, OVATION_GAMMA_EARTH), 1);
});

ok('STORM: the capped `cells` list loses the equatorward edge; `band` keeps it', () => {
    const coords = noaaGrid(storm);
    // The route's legacy list: |lat| ≥ 40, p ≥ 4, even longitudes, brightest 700.
    const cells = [];
    for (const [lon, lat, p] of coords) {
        if (Math.abs(lat) < 40 || p < 4 || lon % 2) continue;
        cells.push([lon, lat, p]);
    }
    cells.sort((a, b) => b[2] - a[2]);
    const capped = cells.slice(0, 700);
    const rep = capReport(coords);
    assert.equal(rep.qualifying, cells.length);
    assert.ok(rep.dropped > 2000, `planted storm drops ${rep.dropped} cells`);
    const lowestCells = Math.min(...capped.filter(c => c[1] > 0).map(c => c[1]));
    const u8 = decodeBand(encodeBand(coords));
    let lowestBand = 90;
    for (let lat = 0; lat <= 90; lat++) {
        const r = gridRow(lat);
        for (let lon = 0; lon < 360; lon++) if (u8[r * GRID_W + lon] >= 4) { lowestBand = Math.min(lowestBand, lat); break; }
    }
    // The planted oval is ≥ 4 % down to 56° N (60·e^(−(10/6.5)²) = 5.6 %);
    // the capped list stops well short of that.
    console.log(`    storm edge: band ${lowestBand}° N, capped cells ${lowestCells}° N, dropped ${rep.dropped}`);
    assert.equal(lowestBand, 56, `band reaches ${lowestBand}° N`);
    assert.ok(lowestCells - lowestBand >= 7, `cells stop at ${lowestCells}° N vs band ${lowestBand}° N`);
});

// ── REAL DATA: NOAA's own grid, 2026-12-09 15:14 UT (a quiet day) ────────
// tests/fixtures/aurora/ovation-latest-2026-12-09.json.gz is the file exactly
// as services.swpc.noaa.gov served it (gzipped; sha256 of the JSON pinned
// below) — never hand-edit it.
const realRaw = gunzipSync(readFileSync(new URL('./fixtures/aurora/ovation-latest-2026-12-09.json.gz', import.meta.url)));
const real = JSON.parse(realRaw.toString('utf8'));

ok('REAL grid: the fixture is NOAA\'s file byte for byte', () => {
    assert.equal(createHash('sha256').update(realRaw).digest('hex'),
        '0e82a800e3bae46b7a084fdffefffe0b660b9e058ada5d4c2bc7efa052793098');
    assert.equal(real.coordinates.length, 65160);
});

ok('REAL quiet day: EarthView\'s linear oval is dimmer than the hero\'s √ (the control)', () => {
    // On NOAA's REAL quiet-day map: the oval's mean display weight over cells ≥ 4 %.
    const band = decodeBand(encodeBand(real.coordinates));
    let nLin = 0, nSq = 0, n = 0;
    for (const p of band) if (p >= 4) { n++; nLin += ovationDisplay(p, 1); nSq += ovationDisplay(p); }
    const mLin = nLin / n, mSq = nSq / n;
    assert.ok(mLin < 0.75 * mSq, `real quiet oval: linear ${mLin.toFixed(3)} vs √ ${mSq.toFixed(3)}`);
    // Negative control: the hero's √ rule is NOT dim (≥ 0.4 mean on the same map).
    assert.ok(mSq > 0.4, `√ control ${mSq.toFixed(3)}`);
});

ok('REAL grid, a QUIET day: the cap still drops most of the oval and its equatorward edge', () => {
    const rep = capReport(real.coordinates);
    assert.equal(rep.qualifying, 4593);
    assert.equal(rep.dropped, 3893);
    const q = real.coordinates.filter(([lon, lat, p]) => Math.abs(lat) >= 40 && p >= 4 && lon % 2 === 0)
        .sort((a, b) => b[2] - a[2]);
    const capped = q.slice(0, 700);
    const edge = (arr) => Math.min(...arr.filter(c => c[1] > 0).map(c => c[1]));
    assert.equal(edge(q), 60);
    assert.equal(edge(capped), 67);
    let empty = 0;
    for (let lon = 0; lon < 360; lon += 2) if (!capped.some(c => c[0] === lon && c[1] > 0)) empty++;
    assert.equal(empty, 111, 'northern longitudes with no capped cell');
    // The complete grid keeps every one of them, and costs ~3 KB gzipped.
    const band = encodeBand(real.coordinates);
    const u8 = decodeBand(band);
    for (const [lon, lat, p] of real.coordinates) assert.equal(u8[gridRow(lat) * GRID_W + lon], Math.round(p));
    const gz = gzipSync(Buffer.from(band.data)).length;
    assert.ok(gz < 6000, `grid gzips to ${gz} B`);
});

// ── the real route on a stubbed NOAA ─────────────────────────────────────
const realFetch = globalThis.fetch;
const coords = noaaGrid(storm);
globalThis.fetch = async (url) => {
    const u = String(url);
    if (/ovation_aurora_latest/.test(u)) {
        return new Response(JSON.stringify({ 'Forecast Time': '2026-12-08T10:00:00Z', coordinates: coords }),
            { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('down', { status: 503 });
};
const { default: route } = await import('../api/noaa/aurora-grid.js');
const res = await route(new Request('https://x/api/noaa/aurora-grid'));
const body = await res.json();
globalThis.fetch = realFetch;

ok('the route ships the complete band beside the legacy list and says how much the cap dropped', () => {
    assert.equal(res.status, 200);
    const u8 = decodeBand(body.data.band);
    assert.ok(u8, 'band decodes');
    for (const [lon, lat, p] of coords) assert.equal(u8[gridRow(lat) * GRID_W + lon], p);
    assert.equal(body.data.cell_count, 700);
    assert.equal(body.data.cells_dropped, capReport(coords).dropped);
    assert.ok(body.data.band.nonzero > 0);
    assert.ok(gzipSync(Buffer.from(body.data.band.data)).length < 10_000, 'the grid stays a few KB on the wire');
});

ok('EarthView draws the oval from `band` and the shader does not re-boost by hemispheric power', () => {
    const earth = src('earth.html');
    assert.match(earth, /decodeBand\(j\?\.data\?\.band\)/);
    assert.doesNotMatch(earth, /probabilityTexture\([^)]*cells/);
    assert.match(earth, /earthU\.u_ovation_on\.value\s*=\s*on/);
    assert.match(earth, /auroraU\.u_ovation_on\.value\s*=\s*on/);
    const skin = src('js/earth-skin.js');
    const branch = skin.slice(skin.indexOf('if (u_ovation_on > 0.5) {'));
    const block = branch.slice(0, branch.indexOf('}') + 1);
    assert.match(block, /ovationDisplay\(texture2D\(u_ovation, vUv\)\.r\)/);
    assert.doesNotMatch(block, /powerBoost|u_aurora_power|kpGate|substorm/);
    assert.match(skin, /\$\{OVATION_DISPLAY_GLSL_EARTH\}/);
    assert.doesNotMatch(skin, /\$\{OVATION_DISPLAY_GLSL\}/, 'EarthView draws the linear rule, not the hero\'s √');
    assert.doesNotMatch(skin, /float ovationDisplay\(/, 'the GLSL is interpolated, never retyped');
    // The shared surface shader declares the sampler ONLY on the physical path
    // (earth.html); the six other pages that compile EARTH_FRAG are untouched.
    const decl = skin.indexOf('uniform sampler2D u_ovation;');
    const ifdef = skin.lastIndexOf('#ifdef EARTH_PHYSICAL_LIGHT', decl);
    const endif = skin.indexOf('#endif', ifdef);
    assert.ok(ifdef >= 0 && decl < endif, 'u_ovation is inside #ifdef EARTH_PHYSICAL_LIGHT');
});

// ── 2026-12-10: AurOracle's globe and the hero read `band` too ─────────────
const REAL = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/aurora/ovation-latest-2026-12-09.json.gz', import.meta.url))).toString());
const realBand = encodeBand(REAL.coordinates);
/** Southernmost northern latitude with p ≥ 4 and the number of empty 2° northern longitudes. */
function northEdge(cells) {
    let edge = 90; const byLon = new Set();
    for (const [lon, lat, p] of cells) if (lat > 0 && p >= 4) { edge = Math.min(edge, lat); byLon.add(lon); }
    return { edge, lonsCovered: byLon.size };
}

ok('cellsFromBand keeps the real quiet day\'s equatorward edge the capped list lost', () => {
    const all = cellsFromBand(realBand, { minProb: 4, lonStride: 1 });
    const drawn = cellsFromBand(realBand, { minProb: 4, lonStride: 2 });
    assert.ok(all && drawn);
    const full = northEdge(drawn);
    assert.equal(full.edge, 60, 'the band reaches 60° N');
    assert.equal(full.lonsCovered, 180, 'no northern 2° longitude is empty');
    assert.ok(all.length > drawn.length * 1.8, 'stride 2 is half the 1° list');
    for (const [lon, lat, p] of drawn) assert.ok(lon % 2 === 0 && lat >= -90 && lat <= 90 && p >= 4);
    // Negative control: the route's capped list (700 brightest, |lat| ≥ 40, 2° stride).
    const capped = REAL.coordinates.filter(([lon, lat, p]) => lon % 2 === 0 && Math.abs(lat) >= 40 && p >= 4)
        .sort((a, b) => b[2] - a[2]).slice(0, 700);
    const c = northEdge(capped);
    assert.ok(c.edge > full.edge + 4 && c.lonsCovered < 120, `capped edge ${c.edge}°, ${c.lonsCovered} lons`);
});

ok('cellsFromBand / bandField refuse a missing or malformed band', () => {
    for (const bad of [null, undefined, {}, { w: 360, h: 181, lat0: -90, data: 'AAAA' }, 'x']) {
        assert.equal(cellsFromBand(bad), null);
        assert.equal(bandField(bad), null);
    }
    const f = bandField(realBand);
    assert.equal(f.length, GRID_W * GRID_H);
    const i = gridRow(65) * GRID_W + 100;
    const want = REAL.coordinates.find(([lon, lat]) => lon === 100 && lat === 65)[2];
    assert.equal(f[i], Math.round(want), 'field index = gridRow(lat)·360 + lonEast');
});

ok('the hero draws its oval on NOAA\'s crest from the band; the capped list misplaced it', () => {
    const now = new Date(REAL['Observation Time']);
    const updated = now.toISOString();
    const capped = REAL.coordinates.filter(([lon, lat, p]) => lon % 2 === 0 && Math.abs(lat) >= 40 && p >= 4)
        .sort((a, b) => b[2] - a[2]).slice(0, 700);
    const withBand = auroraProduct({ data: { updated, band: realBand, cells: capped } }, now);
    const cellsOnly = auroraProduct({ data: { updated, cells: capped } }, now);
    assert.ok(withBand.ok && cellsOnly.ok);
    assert.equal(withBand.source, 'band');
    assert.equal(cellsOnly.source, 'cells', 'no band ⇒ the capped list');
    // The truth: per magnetic azimuth, the colatitude of the brightest cell
    // of the COMPLETE grid, averaged over azimuths that have an oval.
    const f = bandField(realBand), frame = dipoleFrame(now);
    let sum = 0, cnt = 0;
    for (let k = 0; k < 180; k++) {
        const phi = (k / 180) * 2 * Math.PI;
        let best = -1, bt = 0;
        for (let th = TH_MIN; th <= TH_MAX + 1e-9; th += TH_STEP) {
            const { lat, lon } = canonToLatLon(curtainDirection(frame, phi, th, true));
            const p = sampleGrid(f, lat, lon);
            if (p > best) { best = p; bt = th; }
        }
        if (best >= P_VALID) { sum += bt; cnt++; }
    }
    const crest = sum / cnt;
    const eb = Math.abs(withBand.north.meanColatDeg - crest);
    const ec = Math.abs(cellsOnly.north.meanColatDeg - crest);
    assert.ok(eb < 1, `band oval ${withBand.north.meanColatDeg.toFixed(2)}° vs crest ${crest.toFixed(2)}°`);
    assert.ok(ec > 3, `negative control: capped oval ${cellsOnly.north.meanColatDeg.toFixed(2)}° misses the crest by > 3°`);
    // A malformed band falls back rather than drawing nothing.
    const fb = auroraProduct({ data: { updated, band: { data: 'zz' }, cells: capped } }, now);
    assert.equal(fb.source, 'cells');
});

ok('AurOracle reads the band for its globe and city lookups', () => {
    const a = src('js/auroracle.js');
    assert.match(a, /cellsFromBand\(d\?\.band, \{ ?minProb: 4, lonStride: 1 ?\}\)/);
    assert.match(a, /cellsFromBand\(d\?\.band, \{ ?minProb: 4, lonStride: 2 ?\}\)/);
    assert.match(a, /state\.cells = full \?\? d\.cells/);
    const h = src('js/hero-aurora.js');
    assert.match(h, /bandField\(d\?\.band\)/);
});

console.log(`ovation-grid: ${n} checks passed`);
