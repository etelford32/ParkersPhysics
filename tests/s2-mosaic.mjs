// node tests/s2-mosaic.mjs — the 10 m Sentinel-2 mosaic kernel (js/s2-mosaic.js)
// Oracles: ESA's own tile corners (tests/fixtures/s2/tile-corners.json, REAL
// STAC + tileinfo of four tiles) and an independent numpy decode of real
// TCI/SCL tiles (tests/fixtures/s2/decode-oracle.json). Each has a negative control.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { parseTiffIfds } from '../js/glo30.js';
import {
    utmZone, utmForward, mgrsSquare, latBand, bandsFor, parseSceneName, parseListing, sceneUrl,
    periodFor, periodWindow, windowMonths, scenesInWindow, tileBounds, validTile, planTile, sourceBox,
    tilesForBox, unpredictBytes, checkS2Cog, clearFraction, sampleLook, pickScenes, compositeLooks,
    r2Key, S2_TILE_PX, S2_WINDOW_DAYS, monthPrefix, listUrl, neighbourZone, regroupInZone, buildS2Tile,
} from '../js/s2-mosaic.js';

let passed = 0;
const check = (name, fn) => { const t0 = Date.now(); fn(); passed++; console.log("  ✓ " + name + (process.env.S2_TIMING ? ` (${Date.now() - t0} ms)` : "")); };
const FIX = new URL('./fixtures/s2/', import.meta.url);
const corners = JSON.parse(fs.readFileSync(new URL('tile-corners.json', FIX)));

check('UTM forward reproduces ESA\'s own tile corners to 0.1 mm (the STAC footprint is the tile inset by exactly 1 m); a wrong central meridian misses by km', () => {
    let n = 0;
    for (const t of corners.filter(c => c.nodata_pct < 0.01)) {
        const zone = t.epsg % 100, south = t.epsg > 32700;
        const xs = t.utm.map(c => c[0]), ys = t.utm.map(c => c[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        for (const [lon, lat] of t.lonlat.slice(0, 4)) {
            const p = utmForward(lat, lon, zone, south);
            const dx = Math.min(Math.abs(p.E - x0), Math.abs(p.E - x1)), dy = Math.min(Math.abs(p.N - y0), Math.abs(p.N - y1));
            assert.ok(Math.abs(dx - 1) < 1e-4 && Math.abs(dy - 1) < 1e-4, `${t.scene} corner ${dx}, ${dy}`);
            assert.ok(p.E > x0 && p.E < x1 && p.N > y0 && p.N < y1, 'inset, not outset');
            const q = utmForward(lat, lon, zone + 1, south);
            assert.ok(Math.abs(q.E - p.E) > 1000, 'control: neighbouring zone must miss');
            n++;
        }
    }
    assert.equal(n, 12);
});

check('MGRS square ids of four real tiles (two zone parities, both hemispheres); the real corner is 0–40 m outside the square', () => {
    for (const t of corners) {
        const pts = t.lonlat.slice(0, 4);
        const lon = pts.reduce((s, p) => s + p[0], 0) / 4, lat = pts.reduce((s, p) => s + p[1], 0) / 4;
        const sq = mgrsSquare(lat, lon);
        const id = t.scene.split('_')[1];
        assert.equal(sq.id, id);
        assert.equal(sq.epsg, t.epsg);
        const [x0, y0] = t.utm[0];
        assert.ok(sq.x0 - x0 >= 0 && sq.x0 - x0 <= 40, `${id} x offset ${sq.x0 - x0}`);
        assert.ok(y0 - sq.y0 >= 0 && y0 - sq.y0 <= 40, `${id} y offset ${y0 - sq.y0}`);
    }
    // control: the row-letter offset applied to the wrong zone parity names the wrong square
    const ROWS = 'ABCDEFGHJKLMNPQRSTUV';
    const t = corners.find(c => c.scene.includes('56HLH'));
    const [lon, lat] = t.lonlat[0];
    const { N } = utmForward(lat, lon, 56, true);
    assert.notEqual(ROWS[Math.floor(N / 1e5) % 20], mgrsSquare(lat, lon).id.slice(-1));
});

check('zone exceptions: Norway 32V, Svalbard 31/33/35/37X; band letters; bands to try', () => {
    assert.equal(utmZone(60, 4), 32);
    assert.equal(utmZone(60, 2), 31);
    assert.equal(utmZone(78, 10), 33);
    assert.equal(utmZone(78, 22), 35);
    assert.equal(utmZone(39, -105.5), 13);
    assert.equal(latBand(39), 'S'); assert.equal(latBand(-33.9), 'H'); assert.equal(latBand(83), 'X');
    assert.deepEqual(bandsFor(40.1), ['T', 'S']); assert.deepEqual(bandsFor(44), ['T']);
});

check('real TCI and SCL tiles decode bit-identically to numpy; no predictor / wrong samples-per-pixel are the controls', () => {
    const oracle = JSON.parse(fs.readFileSync(new URL('decode-oracle.json', FIX)));
    for (const [f, spp] of [['TCI', 3], ['SCL', 1]]) {
        const b = new Uint8Array(fs.readFileSync(new URL(`13SDD_20261206_${f}_head.bin`, FIX)));
        const levels = parseTiffIfds(b);
        const lv = levels.at(-1);
        assert.equal(lv.spp, spp); assert.equal(lv.predictor, 2); assert.equal(lv.bits, 8);
        lv.offsets.forEach((o, i) => {
            const raw = () => new Uint8Array(zlib.inflateSync(b.subarray(o, o + lv.counts[i])));
            const sha = (u) => crypto.createHash('sha256').update(u).digest('hex');
            assert.equal(sha(unpredictBytes(raw(), lv.tileW, lv.tileH, spp)), oracle.tiles[f][i].sha256, `${f} tile ${i}`);
            assert.notEqual(sha(raw()), oracle.tiles[f][i].sha256, 'control: undifferenced');
            if (spp === 3) assert.notEqual(sha(unpredictBytes(raw(), lv.tileW * 3, lv.tileH, 1)), oracle.tiles[f][i].sha256, 'control: spp 1');
        });
    }
});

check('the file\'s own header: tie point, pixel size, EPSG checked against the square; a wrong square is refused', () => {
    const b = new Uint8Array(fs.readFileSync(new URL('13SDD_20261206_TCI_head.bin', FIX)));
    const sq = mgrsSquare(39.25, -105.5);
    assert.equal(sq.id, '13SDD');
    const { geo } = checkS2Cog(parseTiffIfds(b), sq, { spp: 3, res: 10 });
    assert.deepEqual(geo, { x0: 399960, y0: 4400040, res: 10 });
    assert.throws(() => checkS2Cog(parseTiffIfds(b), mgrsSquare(39.25, -104.3), { spp: 3, res: 10 }));
    assert.throws(() => checkS2Cog(parseTiffIfds(b), sq, { spp: 1, res: 10 }));
    const s = new Uint8Array(fs.readFileSync(new URL('13SDD_20261206_SCL_head.bin', FIX)));
    assert.equal(checkS2Cog(parseTiffIfds(s), sq, { spp: 1, res: 20 }).geo.res, 20);
});

check('scene names, listings, URLs', () => {
    const s = parseSceneName('S2B_13SDD_20261206_0_L2A');
    assert.deepEqual([s.sat, s.tile, s.date, s.seq], ['S2B', '13SDD', '2026-12-06', 0]);
    assert.equal(parseSceneName('S2B_13SDD_20261206_0_L1C'), null);
    assert.equal(sceneUrl(s, 'TCI.tif'),
        'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/13/S/DD/2026/12/S2B_13SDD_20261206_0_L2A/TCI.tif');
    assert.equal(monthPrefix(13, 'S', 'DD', 2026, 9), 'sentinel-s2-l2a-cogs/13/S/DD/2026/9/');
    assert.ok(listUrl('a/b/').includes('prefix=a%2Fb%2F'));
    const xml = '<ListBucketResult><CommonPrefixes><Prefix>sentinel-s2-l2a-cogs/13/S/DD/2026/12/S2A_13SDD_20261204_0_L2A/</Prefix></CommonPrefixes>' +
        '<CommonPrefixes><Prefix>sentinel-s2-l2a-cogs/13/S/DD/2026/12/S2B_13SDD_20261206_0_L2A/</Prefix></CommonPrefixes>' +
        '<NextContinuationToken>a&amp;b</NextContinuationToken></ListBucketResult>';
    const L = parseListing(xml);
    assert.deepEqual(L.names, ['S2A_13SDD_20261204_0_L2A', 'S2B_13SDD_20261206_0_L2A']);
    assert.equal(L.next, 'a&b');
});

check('periods: the 1st/16th a day back, a 75-day window, its months newest first; scenes in it, re-processings collapsed', () => {
    assert.equal(periodFor(Date.parse('2026-12-21T05:00Z')), '2026-12-16');
    assert.equal(periodFor(Date.parse('2026-12-16T05:00Z')), '2026-12-01');
    assert.equal(periodFor(Date.parse('2026-12-01T05:00Z')), '2026-11-16');
    assert.equal(periodWindow('2026-12-15'), null);
    const w = periodWindow('2026-12-16');
    assert.equal((w.endMs - w.startMs) / 86400000, S2_WINDOW_DAYS);
    assert.deepEqual(windowMonths(w), [[2026, 12], [2026, 11], [2026, 10]]);
    assert.deepEqual(windowMonths(periodWindow('2027-01-16')), [[2027, 1], [2026, 12], [2026, 11]]);
    const sc = scenesInWindow(['S2A_13SDD_20261215_0_L2A', 'S2A_13SDD_20261215_1_L2A', 'S2B_13SDD_20261216_0_L2A',
        'S2C_13SDD_20260901_0_L2A', 'junk'], w);
    assert.deepEqual(sc.map(s => s.name), ['S2A_13SDD_20261215_1_L2A']);
    assert.equal(r2Key('2026-12-16', 13, 1, 2), 'imagery/s2/v1/2026-12-16/13/1/2.png');
});

check('tiles served: z 12–13 only, inside the grid', () => {
    assert.ok(validTile(13, 0, 0)); assert.ok(validTile(12, 0, 0));
    assert.ok(!validTile(11, 0, 0)); assert.ok(!validTile(13, -1, 0));
    assert.ok(!validTile(13, 0, Math.round(360 / (288 / 8192)))); assert.ok(!validTile(13, 1.5, 0));
});

check('a tile across a zone line splits into two squares that own every pixel once', () => {
    // −102° is the 13/14 zone line; find the z12 tile holding (39.2, −102)
    const span = 288 / 4096, row = Math.floor((90 - 39.2) / span), col = Math.floor((-102 + 180) / span);
    const { squares, bounds } = planTile(12, row, col);
    assert.ok(bounds.lon0 < -102 && bounds.lon0 + bounds.span > -102);
    assert.equal(new Set(squares.map(g => g.square.zone)).size, 2);
    const seen = new Uint8Array(S2_TILE_PX * S2_TILE_PX);
    for (const g of squares) for (const i of g.idx) seen[i]++;
    assert.ok(seen.every(v => v === 1));
});

// ── a synthetic scene stack over one real square ──
function fakeLevel(width, tileW, spp) {
    const across = Math.ceil(width / tileW);
    return { width, height: width, tileW, tileH: tileW, spp, tilesAcross: across, tilesDown: across };
}
function fakeScene(group, x0, y0, rgbAt, sclAt) {
    const tciLv = fakeLevel(10980, 1024, 3), sclLv = fakeLevel(5490, 512, 1);
    const tci = { lv: tciLv, geo: { x0, y0, res: 10 } }, scl = { lv: sclLv, geo: { x0, y0, res: 20 } };
    const box = sourceBox(group, tci.geo, 10), sbox = sourceBox(group, scl.geo, 20);
    const tTiles = new Map(), sTiles = new Map();
    for (const t of tilesForBox(tciLv, box.minX, box.minY, box.maxX, box.maxY)) {
        const a = new Uint8Array(1024 * 1024 * 3);
        if (rgbAt.length === 0) {                      // a constant colour: fill, don't call
            const c = rgbAt();
            for (let o = 0; o < a.length; o += 3) { a[o] = c[0]; a[o + 1] = c[1]; a[o + 2] = c[2]; }
            tTiles.set(t.i, a);
            continue;
        }
        for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
            const c = rgbAt(t.tx * 1024 + x, t.ty * 1024 + y), o = (y * 1024 + x) * 3;
            a[o] = c[0]; a[o + 1] = c[1]; a[o + 2] = c[2];
        }
        tTiles.set(t.i, a);
    }
    for (const t of tilesForBox(sclLv, sbox.minX, sbox.minY, sbox.maxX, sbox.maxY)) {
        const a = new Uint8Array(512 * 512);
        if (sclAt.length === 0) a.fill(sclAt());
        else for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) a[y * 512 + x] = sclAt(t.tx * 512 + x, t.ty * 512 + y);
        sTiles.set(t.i, a);
    }
    return { tci, scl, getTci: i => tTiles.get(i) || null, getScl: i => sTiles.get(i) || null };
}

const span13 = 288 / 8192;
const front = planTile(13, Math.floor((90 - 39.4) / span13), Math.floor((-105.2 + 180) / span13));
const g0 = front.squares[0];

check('bilinear between pixel centres: a ramp in x reads back its own coordinate', () => {
    const sc = fakeScene(g0, 399960, 4400040, (x) => [x % 256, 100, 100], () => 4);
    const rgba = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
    const n = sampleLook(g0, sc.tci, sc.getTci, sc.scl, sc.getScl, rgba);
    assert.equal(n, g0.idx.length);
    let worst = 0;
    for (let k = 0; k < g0.idx.length; k += 997) {
        const fx = (g0.E[k] - 399960) / 10 - 0.5;
        const want = fx;                                   // value = column index; centre of column c is c + 0.5
        if (Math.floor(fx) % 256 === 255) continue;        // the wrap is not linear
        worst = Math.max(worst, Math.abs(rgba[g0.idx[k] * 4] - (want % 256)));
    }
    assert.ok(worst <= 0.51, `ramp off by ${worst}`);
});

check('a file edge ON the square edge: pixels within half a source pixel of it are held to the edge (the Venice hairline); a file 6 m short is the control', () => {
    const edgeX = Math.floor(g0.minE / 10) * 10;            // the file starts on the square's westmost pixel's 10 m column
    const flush = fakeScene(g0, edgeX, 4400040, () => [90, 100, 110], () => 4);
    const a = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
    assert.equal(sampleLook(g0, flush.tci, flush.getTci, flush.scl, flush.getScl, a), g0.idx.length, 'every pixel sampled');
    // control: a file starting 6 m EAST of the westmost pixel centre really does not cover it
    const short = fakeScene(g0, g0.minE + 6, 4400040, () => [90, 100, 110], () => 4);
    const b = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
    assert.ok(sampleLook(g0, short.tci, short.getTci, short.scl, short.getScl, b) < g0.idx.length, 'beyond half a pixel is not invented');
});

check('clouds out: two cloudy scenes and three clear ones composite to the ground; SCL-blind is the control', () => {
    const ground = [40, 120, 50], cloud = [250, 250, 250];
    const scenes = [
        fakeScene(g0, 399960, 4400040, () => cloud, () => 9),
        fakeScene(g0, 399960, 4400040, () => cloud, () => 8),
        fakeScene(g0, 399960, 4400040, () => ground, () => 4),
        fakeScene(g0, 399960, 4400040, () => [44, 124, 54], () => 4),
        fakeScene(g0, 399960, 4400040, () => [36, 116, 46], () => 5),
    ];
    const ranked = scenes.map((s, k) => ({ s, clear: clearFraction(g0, s.scl, s.getScl), scene: { ms: k } }));
    assert.deepEqual(ranked.map(r => r.clear), [0, 0, 1, 1, 1]);
    const picked = pickScenes(ranked, { maxLooks: 5 });
    assert.equal(picked.length, 3);
    const stack = picked.map(r => {
        const a = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
        sampleLook(g0, r.s.tci, r.s.getTci, r.s.scl, r.s.getScl, a);
        return a;
    });
    const out = compositeLooks(stack);
    const p = g0.idx[1234] * 4;
    assert.deepEqual([...out.data.slice(p, p + 3)], ground);
    // control: without the SCL mask the median of 5 picks a brighter look than the ground
    const allGround = new Uint8Array(512 * 512).fill(4);
    const blind = scenes.map(s => {
        const a = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
        sampleLook(g0, s.tci, s.getTci, s.scl, () => allGround, a);
        return a;
    });
    const b = compositeLooks(blind);
    assert.deepEqual([...b.data.slice(p, p + 3)], [44, 124, 54], 'control: the cloud pulls the median up a rank');
    // one clear look is not enough
    assert.equal(compositeLooks(stack.slice(0, 1)).coverage, 0);
});

check('nodata (0,0,0) at a stencil corner is not a look', () => {
    const sc = fakeScene(g0, 399960, 4400040, (x) => (x % 7 === 0 ? [0, 0, 0] : [10, 20, 30]), () => 4);
    const rgba = new Uint8ClampedArray(S2_TILE_PX * S2_TILE_PX * 4);
    const n = sampleLook(g0, sc.tci, sc.getTci, sc.scl, sc.getScl, rgba);
    assert.ok(n > 0 && n < g0.idx.length * 0.8, `${n} of ${g0.idx.length}`);
});


// ── a square ESA never published: its ground is filed under the neighbouring zone ──
// Measured 2026-12-21: Venice (12.2–12.4° E, zone 33) is square 33TTL, which has NO
// scenes; 32TQR covers it. The first bake drew 0 % there and 100 % one tile east.
{
    const z = 13, span = 288 / 8192, row = Math.floor((90 - 45.44) / span), col = Math.floor((12.25 + 180) / span);
    const plan = planTile(z, row, col);
    const listed = [];
    const io = {
        fetchText: async (url) => {
            listed.push(decodeURIComponent(url));
            const m = decodeURIComponent(url).match(/prefix=([^&]*)/)[1];
            const hasData = /\/32\/T\/QR\//.test(m);
            const name = hasData ? `${m}S2B_32TQR_20261210_0_L2A/` : null;
            return `<ListBucketResult>${name ? `<CommonPrefixes><Prefix>${name}</Prefix></CommonPrefixes>` : ''}</ListBucketResult>`;
        },
        fetchRange: async () => null, inflate: (b) => b, parseTiffIfds, cache: new Map(),
    };
    const out = await buildS2Tile({ z, row, col, period: '2026-12-16' }, io);
    check('a square with no published scenes falls back to the neighbouring zone\'s square (Venice: 33TTL → 32TQR); a wrong-way fallback is the control', () => {
        assert.deepEqual(plan.squares.map((g) => g.square.id), ['33TTL']);
        assert.equal(neighbourZone(33, plan.squares[0].square.E), 32);
        assert.equal(neighbourZone(1, 2e5), 60);             // the zone numbers wrap
        const alt = regroupInZone(plan.squares[0], plan.bounds, 32);
        assert.deepEqual(alt.map((g) => g.square.id), ['32TQR']);
        assert.equal(alt[0].idx.length, plan.squares[0].idx.length, 'every pixel moves');
        const moved = out.squares.find((q) => q.id === '33TTL');
        assert.deepEqual(moved?.movedTo, ['32TQR']);
        assert.equal(out.squares.find((q) => q.id === '32TQR')?.candidates, 1);
        assert.ok(listed.some((u) => /\/32\/T\/QR\//.test(u)), 'the neighbour square was listed');
        // control: the other way (zone 34) is beyond its lettered columns here — nothing to fall back to
        assert.equal(regroupInZone(plan.squares[0], plan.bounds, 34).length, 0);
    });
}

// ── the route, with the archive unreachable (no network in the gate) ──
const { default: route } = await import('../api/imagery/s2.js');
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('offline'); };
const call = async (qs) => route(new Request(`http://localhost/api/imagery/s2${qs}`));
const results = {
    bad: await call('?z=11&row=1&col=1'),
    future: await call(`?z=13&row=1429&col=2133&period=2099-01-01`),
    badPeriod: await call(`?z=13&row=1429&col=2133&period=2026-12-02`),
    probe: await call(''),
    down: await call('?z=13&row=1429&col=2133'),
};
globalThis.fetch = realFetch;
const pj = await results.probe.json();
check('route: bad tile / future or malformed period are 400; a dead archive is a stale probe and an UNCACHED 502, never a cached hole', () => {
    assert.equal(results.bad.status, 400);
    assert.equal(results.future.status, 400);
    assert.equal(results.badPeriod.status, 400);
    assert.equal(results.probe.status, 200);
    assert.equal(pj.freshness, 'stale'); assert.ok(pj.reasons.includes('upstream_error'));
    assert.match(pj.attribution, /Copernicus Sentinel/);
    assert.equal(results.down.status, 502);
    assert.equal(results.down.headers.get('cache-control'), 'no-store');
});

console.log(`\ns2-mosaic: ${passed} checks passed`);
