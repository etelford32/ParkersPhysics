/**
 * tests/worldcover.mjs — the ESA WorldCover land-cover reader (js/worldcover.js), plan 4.4.
 *
 *   node tests/worldcover.mjs
 *
 * Runs on REAL bytes: tests/fixtures/worldcover/chatfield-ranges.* are the exact byte
 * ranges WorldCoverReader read from the public v200 file N39W108 to render Mercator tile
 * 12/852/1557 (Chatfield Reservoir, south of Denver) on 2026-12-22 — never hand-edit.
 * The REGISTRATION is checked against an INDEPENDENT dataset: a reservoir is flat, so the
 * AWS Terrain Tiles elevation (tests/fixtures/worldcover/aws-terrarium-12-852-1557.png,
 * fetched the same day) is flattest under the pixels WorldCover calls water — at zero
 * offset, and worse at every shift of 1–6 pixels (the negative controls).
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {
    wcName, wcSquare, wcUrl, parseWorldCover, wcLevel, parseWcTile, samplePoints, countMaterials,
    WorldCoverReader, wcAlpha, wcAlphaWater, WC_ALPHA_GLSL, WC_NONE, WC_CLASS, WC_SAMPLES,
} from '../js/worldcover.js';
import { tileLatLon, TILE_PX } from '../js/climalytix/terrain.js';
import { decodePng } from '../scripts/lib/sdo-synth.mjs';

let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const FIX = new URL('./fixtures/worldcover/', import.meta.url);

// ── 1. Names follow the dataset's south-west-corner convention ──────────────
ok(wcName(39, -108) === 'ESA_WorldCover_10m_2021_v200_N39W108_Map', 'N39W108');
ok(wcName(-3, 0) === 'ESA_WorldCover_10m_2021_v200_S03E000_Map', 'S03E000');
ok(JSON.stringify(wcSquare(39.55, -105.06)) === '{"lat0":39,"lon0":-108}', 'Chatfield is in N39W108 (−105.06 is west of −105)');
ok(JSON.stringify(wcSquare(-0.5, 179.9)) === '{"lat0":-3,"lon0":177}', 'south of the equator, east edge');
ok(JSON.stringify(wcSquare(10, 180)) === '{"lat0":9,"lon0":-180}', '180° is −180°');
ok(wcUrl(39, -108).endsWith('/v200/2021/map/ESA_WorldCover_10m_2021_v200_N39W108_Map.tif'), 'url');

// ── 2. The real header ───────────────────────────────────────────────────────
const idx = JSON.parse(fs.readFileSync(new URL('chatfield-ranges.json', FIX)));
const blob = fs.readFileSync(new URL('chatfield-ranges.bin', FIX));
const head = idx.ranges.find((r) => r.start === 0);
const headBytes = new Uint8Array(blob.subarray(head.at, head.at + head.length));
const cog = parseWorldCover(headBytes);
ok(cog.geo.rasterType === 1, 'PixelIsArea, read from GeoKey 1025');
ok(cog.geo.lonW === -108 && cog.geo.latN === 42, 'NW corner of pixel (0,0) is the tie point: 108°W, 42°N');
ok(Math.abs(cog.geo.dLon - 3 / 36000) < 1e-15 && Math.abs(cog.geo.dLat - 3 / 36000) < 1e-15, '0.3″ spacing');
ok(cog.levels.map((l) => l.width).join() === '36000,18000,9000,4500,2250,1125,562', 'seven levels');
ok(cog.levels.every((l) => l.tileW === 1024 && l.predictor === 1 && l.bits === 8), '8-bit, 1024² tiles, predictor 1');
// Negative control: the same file declared PixelIsPoint reads half a pixel further NW.
{
    const b = Uint8Array.from(headBytes);
    const dv = new DataView(b.buffer);
    let patched = false;
    for (let i = 0; i < b.length - 8; i += 2) {
        if (dv.getUint16(i, true) === 1025 && dv.getUint16(i + 2, true) === 0 && dv.getUint16(i + 4, true) === 1) {
            dv.setUint16(i + 6, 2, true); patched = true; break;
        }
    }
    ok(patched, 'found GeoKey 1025 to patch');
    const p = parseWorldCover(b);
    ok(p.geo.rasterType === 2 && Math.abs(p.geo.lonW - (-108 - cog.geo.dLon / 2)) < 1e-12, 'PixelIsPoint moves the corner by half a pixel');
}
// A non-8-bit file is refused, never guessed.
assert.throws(() => parseWorldCover(fs.readFileSync(new URL('./fixtures/glo30/N46E007-head-ov8.bin', import.meta.url))), /8-bit/);
passed++;

// ── 3. Level choice and tile validation ─────────────────────────────────────
ok(wcLevel(cog.levels, 3.5, 40) === 0, 'finer than the data: full resolution');
ok(wcLevel(cog.levels, 75, 40) === 3, '75 m: the 74 m overview');
ok(parseWcTile({ z: 12, x: 852, y: 1557 }).z === 12, 'valid tile');
ok(parseWcTile({ z: 7, x: 1, y: 1 }).error, 'below z8 refused');
ok(parseWcTile({ z: 15, x: 1, y: 1 }).error, 'above z14 refused');
ok(parseWcTile({ z: 12, x: 4096, y: 0 }).error, 'x outside');

// ── 4. Samples stay inside their own output pixel ───────────────────────────
{
    const [z, x, y, r, c] = [12, 852, 1557, 100, 37];
    const nw = tileLatLon(x + c / TILE_PX, y + r / TILE_PX, z), se = tileLatLon(x + (c + 1) / TILE_PX, y + (r + 1) / TILE_PX, z);
    const pts = samplePoints(z, x, y, r, c);
    let inside = true;
    for (let i = 0; i < pts.length; i += 2) inside &&= pts[i] < nw.lat && pts[i] > se.lat && pts[i + 1] > nw.lon && pts[i + 1] < se.lon;
    ok(pts.length === 2 * WC_SAMPLES * WC_SAMPLES && inside, 'K×K samples, all inside the pixel footprint');
}
ok(JSON.stringify(countMaterials([80, 80, 10, 70, 0, null, 50, 80])) === '[3,1,1,6]', 'counts: water, snow, tree, classified');

// ── 5. The real tile, rendered from the recorded bytes ──────────────────────
const served = new Map(idx.ranges.map((r) => [`${r.file}:${r.start}`, r]));
const fetchRange = async (url, s, e) => {
    const r = served.get(`${url.split('/').pop()}:${s}`);
    if (!r) return null;                                           // a file the fixture never read: "no such file"
    assert.equal(e - s + 1, r.length, 'the reader asks for the same range it asked for on 2026-12-22');
    return new Uint8Array(blob.subarray(r.at, r.at + r.length));
};
const reader = new WorldCoverReader({ fetchRange, inflate: (b) => zlib.inflateSync(b) });
const out = await reader.renderTile(12, 852, 1557);
ok(out.valid === TILE_PX * TILE_PX && out.level === 0 && out.files === 1, 'every pixel classified, from full resolution, one file');
const S = TILE_PX, water = new Float64Array(S * S);
let wSum = 0, cov = 0, snow = 0;
for (let i = 0; i < S * S; i++) { water[i] = out.rgba[4 * i] / 255; wSum += water[i]; cov += out.rgba[4 * i + 3]; snow += out.rgba[4 * i + 1]; }
const wMean = wSum / (S * S);
console.log(`MEASURE worldcover_chatfield_water ${wMean.toFixed(4)}`);
ok(Math.abs(wMean - 0.1184) < 0.002, `Chatfield tile is ${(100 * wMean).toFixed(1)} % water (the reservoir and its ponds)`);
ok(cov === 255 * S * S && snow === 0, 'full coverage, no permanent snow at 1 650 m in Colorado');
// Partial pixels exist (fractions, not classes) on the shoreline.
{
    let partial = 0;
    for (let i = 0; i < S * S; i++) if (water[i] > 0.05 && water[i] < 0.95) partial++;
    ok(partial > 200, `${partial} shoreline pixels carry a fraction between 0 and 1`);
}

// ── 6. Registration against an independent dataset: the reservoir is flat ───
{
    const png = decodePng(fs.readFileSync(new URL('aws-terrarium-12-852-1557.png', FIX)));
    const h = new Float64Array(S * S);
    for (let i = 0; i < S * S; i++) h[i] = png.rgba[4 * i] * 256 + png.rgba[4 * i + 1] + png.rgba[4 * i + 2] / 256 - 32768;
    const flatness = (dy, dx) => {
        const v = [];
        for (let r = 0; r < S; r++) for (let c = 0; c < S; c++) {
            const rr = r - dy, cc = c - dx;
            if (rr < 0 || cc < 0 || rr >= S || cc >= S) continue;
            if (water[rr * S + cc] > 0.9) v.push(h[r * S + c]);
        }
        v.sort((a, b) => a - b);
        const med = v[v.length >> 1];
        const dev = v.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
        return dev[dev.length >> 1];
    };
    const zero = flatness(0, 0);
    let worstShift = Infinity;
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) if (dy || dx) worstShift = Math.min(worstShift, flatness(dy, dx));
    console.log(`MEASURE worldcover_flat_water_m ${zero.toFixed(3)} best_shift ${worstShift.toFixed(3)}`);
    ok(zero < worstShift, `elevation under WorldCover's water is flattest at zero offset (MAD ${zero.toFixed(2)} m vs ${worstShift.toFixed(2)} m at the best shift)`);
    ok(flatness(5, 0) > 2 * zero && flatness(-5, 0) > 2 * zero, 'a 5-pixel (~150 m) shift doubles it — the gate can see a misregistration');
}

// ── 7. A tile over open ocean (no file) is "no land cover" ───────────────────
{
    const none = await reader.renderTile(12, 0, 2048);
    ok(none.valid === 0 && none.rgba === null && none.missing >= 1, 'no file under the tile ⇒ valid 0 (the route answers 404)');
}

// ── 8. The detail texture's alpha, and its GLSL twin ────────────────────────
ok(wcAlpha(1, 1) === 1 && wcAlpha(0, 1) === 0 && wcAlpha(0.3, 0) === WC_NONE, 'known water / known land / no land cover');
ok(wcAlphaWater(wcAlpha(0.4, 1), 1) === 0.4, 'known: the fraction wins over the globe mask');
ok(wcAlphaWater(WC_NONE, 0.7) === 0.7, 'unknown: the globe mask decides');
ok(wcAlphaWater((1 + WC_NONE) / 2, 1) === 1, 'filtered between known water and no data over the open sea: still water');
{
    const src = WC_ALPHA_GLSL.replace(/float wcAlphaWater\(float a, float globalWater\)/, 'function g(a, globalWater)')
        .replace(/float t =/, 'const t =').replace(/clamp\(([^,]+), 0\.0, 1\.0\)/, 'Math.min(Math.max($1, 0), 1)')
        .replace(/mix\(min\(a, 1\.0\), globalWater, t\)/, '(Math.min(a, 1) * (1 - t) + globalWater * t)');
    const g = new Function(`${src}; return g;`)();
    let worst = 0;
    for (let a = 0; a <= 2; a += 0.05) for (let gw = 0; gw <= 1; gw += 0.25) worst = Math.max(worst, Math.abs(g(a, gw) - wcAlphaWater(a, gw)));
    ok(worst < 1e-12, 'the GLSL transliterated back matches the JS');
}
ok(WC_CLASS.water === 80 && WC_CLASS.snow === 70 && WC_CLASS.tree === 10, 'ESA legend codes');

// ── 9. Into the terrain's detail texture (js/earth-terrain-detail.js): alpha carries it ─────
{
    const { landcoverSampler } = await import('../js/worldcover.js');
    const { detailTexture, fromHalf } = await import('../js/earth-terrain-detail.js');
    const wcTiles = [{ x: 852, y: 1557, data: out.rgba }];
    const get = (z, x, y) => (x === 852 && y === 1557 ? out.rgba : null);
    const lc = landcoverSampler(12, get);
    // A reservoir pixel and a land pixel, found in the tile itself, read back at their centres.
    let iw = -1, il = -1;
    for (let i = 0; i < S * S && (iw < 0 || il < 0); i++) {
        if (iw < 0 && out.rgba[4 * i] === 255 && i % S > 2 && i % S < S - 3) {
            const r = Math.floor(i / S), c = i % S;
            let all = true; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) all &&= out.rgba[4 * ((r + a) * S + c + b)] === 255;
            if (all && r > 2 && r < S - 3) iw = i;
        }
        if (il < 0 && out.rgba[4 * i] === 0 && i > 3 * S + 3) il = i;
    }
    const at = (i) => tileLatLon(852 + (i % S + 0.5) / S, 1557 + (Math.floor(i / S) + 0.5) / S, 12);
    const pw = at(iw), pl = at(il);
    ok(Math.abs(lc(pw.lat, pw.lon) - 1) < 1e-9 && Math.abs(lc(pl.lat, pl.lon)) < 1e-9, 'sampler: water pixel → 1, land pixel → 0');
    const off = tileLatLon(853 + 0.5, 1557.5, 12);
    ok(Math.abs(lc(off.lat, off.lon) - WC_NONE) < 1e-9, 'a missing tile reads as "no land cover", not as land');
    const nw = tileLatLon(852, 1557, 12), se = tileLatLon(853, 1558, 12);
    const box = { latMin: se.lat + 0.01, latMax: nw.lat - 0.01, lonMin: nw.lon + 0.01, lonSpan: (se.lon - nw.lon) - 0.02, segs: 32 };
    const demTiles = { z: 12, aws: [{ x: 852, y: 1557, data: decodePng(fs.readFileSync(new URL('aws-terrarium-12-852-1557.png', FIX))).rgba }] };
    const withLc = detailTexture(box, { ...demTiles, wc: wcTiles });
    const without = detailTexture(box, demTiles);
    const alphas = (t) => Array.from({ length: t.n }, (_, k) => fromHalf(t.tex[4 * k + 3]));
    const aW = alphas(withLc), aN = alphas(without);
    ok(aN.every((a) => a === WC_NONE) && without.landcover === null, 'no land-cover tiles: alpha is "none" everywhere (the globe mask decides)');
    const wet = aW.filter((a) => a > 0.5 && a <= 1).length / aW.length;
    // The tile's own water share over the same box (pixel centres inside it).
    let inBox = 0, wetBox = 0;
    for (let i = 0; i < S * S; i++) {
        const p = at(i);
        if (p.lat < box.latMin || p.lat > box.latMax || p.lon < box.lonMin || p.lon > box.lonMin + box.lonSpan) continue;
        inBox++; wetBox += water[i] > 0.5 ? 1 : 0;
    }
    const tileWet = wetBox / inBox;
    console.log(`MEASURE worldcover_detail_water ${wet.toFixed(4)} tile ${tileWet.toFixed(4)}`);
    ok(aW.every((a) => a >= 0 && a <= 1.0005) && Math.abs(wet - tileWet) < 0.02 && withLc.landcover.known === withLc.n,
        `with them: every node known, ${(100 * wet).toFixed(1)} % of nodes water (the tile's own pixels in the box: ${(100 * tileWet).toFixed(1)} %)`);
    // The slope channels are untouched by the land cover.
    let same = true;
    for (let k = 0; k < withLc.n * 4; k++) if (k % 4 !== 3 && withLc.tex[k] !== without.tex[k]) { same = false; break; }
    ok(same, 'the slope (rgb) is bit-identical with and without land cover');
    // The canopy BRDF's inputs (plan 4.4 slice 2): the tree / snow fractions on the detail grid
    // must be the tile's own share over the same box — and absent without land cover.
    ok(without.mat === null && withLc.mat && withLc.mat.length === withLc.n * 4, 'material texture only with land-cover tiles');
    const meanCh = (ch) => { let t = 0; for (let k = 0; k < withLc.n; k++) t += withLc.mat[4 * k + ch] / 255; return t / withLc.n; };
    let trBox = 0, snBox = 0;
    for (let i = 0; i < S * S; i++) {
        const p = at(i);
        if (p.lat < box.latMin || p.lat > box.latMax || p.lon < box.lonMin || p.lon > box.lonMin + box.lonSpan) continue;
        const c = out.rgba[4 * i + 3] / 255;
        trBox += (out.rgba[4 * i + 2] / 255) * c; snBox += (out.rgba[4 * i + 1] / 255) * c;
    }
    const trT = trBox / inBox, snT = snBox / inBox, trD = meanCh(0), snD = meanCh(1);
    console.log(`MEASURE worldcover_detail_tree ${trD.toFixed(4)} tile ${trT.toFixed(4)} snow ${snD.toFixed(4)} tile ${snT.toFixed(4)}`);
    ok(Math.abs(trD - trT) < 0.01 && Math.abs(snD - snT) < 0.005, `tree ${(100 * trD).toFixed(1)} % (tile ${(100 * trT).toFixed(1)} %), snow ${(100 * snD).toFixed(2)} %`);
    ok(trT > 0.01, 'the real tile carries some tree cover, so the check means something');
    const mS = (await import('../js/worldcover.js')).materialSampler(12, get);
    const offT = mS(off.lat, off.lon);
    ok(offT[0] === 0 && offT[1] === 0, 'a missing tile reads as no tree and no snow (Lambert), not as a guess');
}

console.log(`worldcover: ${passed} checks passed`);
