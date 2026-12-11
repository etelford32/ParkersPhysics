#!/usr/bin/env node
/**
 * tests/glo30.mjs — the GLO-30 close-up elevation reader (js/glo30.js) and its route.
 *
 * Pinned against an INDEPENDENT reader on a REAL file, never against itself:
 *   tests/fixtures/glo30/N46E007-head-ov8.bin — the first 597,064 bytes of
 *     Copernicus_DSM_COG_10_N46_00_E007_00_DEM.tif as served by
 *     copernicus-dem-30m.s3.amazonaws.com on 2026-12-11 (sha in the oracle):
 *     the IFDs and the whole 8× overview tile. Never hand-edit.
 *   tests/fixtures/glo30/N46E007-oracle.json — tifffile + imagecodecs on the
 *     whole file: the overview's sha256, samples, tiepoint, scale, geokeys.
 *   tests/fixtures/glo30/aws-terrarium-9-266-181.png — the AWS Terrain Tile
 *     over the same ground (the georeference check).
 * Every check carries a negative control that must fail.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
    glo30Name, glo30Url, parseCog, decodeTile, unpredictFloat, chooseLevel, mercPixelM, Glo30Reader,
    SourcePixels, encodePng, crc32, parseGlo30Tile, glo30Path, GLO30_MIN_Z, GLO30_MAX_Z,
} from '../js/glo30.js';
import { tileSampler, terrariumDecode, terrariumEncode, tileLatLon, tileXY, DEM_MAX_Z } from '../js/climalytix/terrain.js';
import { DemTileStore, tileKey } from '../js/dem-tiles.js';
import { fillHeights, sampleHeights } from '../js/earth-dem-inset.js';
import { decodePng } from './helpers/cloud-source.mjs';

const FIX = fileURLToPath(new URL('./fixtures/glo30/', import.meta.url));
const head = new Uint8Array(fs.readFileSync(FIX + 'N46E007-head-ov8.bin'));
const oracle = JSON.parse(fs.readFileSync(FIX + 'N46E007-oracle.json', 'utf8'));
let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
const sha = (f32) => crypto.createHash('sha256').update(Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength)).digest('hex');
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// ── A synthetic GLO-30-shaped COG (one level, PixelIsPoint, predictor 3) ─────
function makeCog(lat0, lon0, W, field, { tile = 16 } = {}) {
    const H = W, d = 1 / W;
    const tilesA = Math.ceil(W / tile), tilesD = Math.ceil(H / tile);
    const blobs = [];
    for (let tr = 0; tr < tilesD; tr++) for (let tc = 0; tc < tilesA; tc++) {
        const raw = new Uint8Array(tile * tile * 4), f = new Float32Array(1), b = new Uint8Array(f.buffer);
        for (let r = 0; r < tile; r++) {
            const row = new Uint8Array(tile * 4);
            for (let c = 0; c < tile; c++) {
                const i = tr * tile + r, j = tc * tile + c;
                f[0] = i < H && j < W ? field(lat0 + 1 - i * d, lon0 + j * d) : 0;
                for (let k = 0; k < 4; k++) row[k * tile + c] = b[3 - k];          // planes, most significant first
            }
            for (let k = row.length - 1; k > 0; k--) row[k] = (row[k] - row[k - 1]) & 255;
            raw.set(row, r * tile * 4);
        }
        blobs.push(zlib.deflateSync(raw));
    }
    const nT = blobs.length;
    const entries = [[256, 3, 1, [W]], [257, 3, 1, [H]], [258, 3, 1, [32]], [259, 3, 1, [8]], [277, 3, 1, [1]], [317, 3, 1, [3]],
        [322, 3, 1, [tile]], [323, 3, 1, [tile]], [324, 4, nT, null], [325, 4, nT, blobs.map((x) => x.length)], [339, 3, 1, [3]],
        [33550, 12, 3, [d, d, 0]], [33922, 12, 6, [0, 0, 0, lon0, lat0 + 1, 0]],
        [34735, 3, 12, [1, 1, 0, 2, 1024, 0, 1, 2, 1025, 0, 1, 2]]];
    const size = { 3: 2, 4: 4, 12: 8 };
    const ifdAt = 8, ifdLen = 2 + 12 * entries.length + 4;
    let extra = ifdAt + ifdLen;
    const ext = [];
    for (const e of entries) { const n = e[2] * size[e[1]]; if (n > 4) { ext.push([e, extra]); extra += n; } }
    let dataAt = extra;
    const offs = blobs.map((x) => { const o = dataAt; dataAt += x.length; return o; });
    entries.find((e) => e[0] === 324)[3] = offs;
    const buf = new Uint8Array(dataAt), dv = new DataView(buf.buffer);
    buf.set([0x49, 0x49]); dv.setUint16(2, 42, true); dv.setUint32(4, ifdAt, true);
    dv.setUint16(ifdAt, entries.length, true);
    const put = (type, at, vals) => vals.forEach((v, i) => type === 3 ? dv.setUint16(at + 2 * i, v, true)
        : type === 4 ? dv.setUint32(at + 4 * i, v, true) : dv.setFloat64(at + 8 * i, v, true));
    entries.forEach((e, k) => {
        const at = ifdAt + 2 + 12 * k;
        dv.setUint16(at, e[0], true); dv.setUint16(at + 2, e[1], true); dv.setUint32(at + 4, e[2], true);
        const x = ext.find((q) => q[0] === e);
        if (x) { dv.setUint32(at + 8, x[1], true); put(e[1], x[1], e[3]); } else put(e[1], at + 8, e[3]);
    });
    blobs.forEach((b, i) => buf.set(b, offs[i]));
    return buf;
}
const syntheticReader = (files) => new Glo30Reader({
    fetchRange: async (url, a, b) => { const f = files.get(url); return f ? f.subarray(a, b + 1) : null; },
    inflate: (b) => zlib.inflateSync(b),
});

console.log('glo30 — Copernicus GLO-30 close-up elevation');

await check('file names follow the bucket (hemisphere letters, zero padding)', () => {
    assert.equal(glo30Name(46, 7), 'Copernicus_DSM_COG_10_N46_00_E007_00_DEM');
    assert.equal(glo30Name(-79, -86), 'Copernicus_DSM_COG_10_S79_00_W086_00_DEM');
    assert.equal(glo30Name(0, -140), 'Copernicus_DSM_COG_10_N00_00_W140_00_DEM');
    assert.match(glo30Url(46, 7), /^https:\/\/copernicus-dem-30m\.s3\.amazonaws\.com\/(Copernicus_DSM_COG_10_N46_00_E007_00_DEM)\/\1\.tif$/);
});

const cog = parseCog(head);
await check('the real header parses: 4 levels, float32 · deflate · predictor 3, tiepoint/scale as tifffile reads them', () => {
    assert.deepEqual(cog.levels.map((l) => l.width), [3600, 1800, 900, 450]);
    for (const l of cog.levels) { assert.equal(l.predictor, 3); assert.equal(l.compression, 8); assert.equal(l.tileW, 1024); }
    assert.deepEqual([...cog.levels[0].tags[33922]], oracle.tiepoint);
    assert.deepEqual([...cog.levels[0].tags[33550]], oracle.pixel_scale);
    assert.deepEqual([...cog.levels[0].tags[34735]], oracle.geokeys);
});

await check('RasterPixelIsPoint: pixel (0,0) is CENTRED on the tiepoint (7°E, 47°N); read as PixelIsArea it is 15 m off (control)', () => {
    assert.equal(cog.geo.rasterType, 2);
    assert.equal(cog.levels[0].lonC0, 7); assert.equal(cog.levels[0].latC0, 47);
    // overview pixel k covers full-res pixels [8k, 8k+8): its centre is 3.5 full-res pixels on
    assert.ok(Math.abs(cog.levels[3].lonC0 - (7 + 3.5 / 3600)) < 1e-12);
    // control: the same bytes with the RasterType key set to Area
    const patched = head.slice(0, 2048);
    const dv = new DataView(patched.buffer);
    let at = -1;                                       // find the key "1025, 0, 1, 2" in the bytes and make it 1
    for (let o = 0; o + 8 <= patched.length; o += 2) if (dv.getUint16(o, true) === 1025 && dv.getUint16(o + 2, true) === 0 && dv.getUint16(o + 4, true) === 1 && dv.getUint16(o + 6, true) === 2) { at = o; break; }
    assert.ok(at > 0);
    dv.setUint16(at + 6, 1, true);
    const area = parseCog(patched);
    const offM = (area.levels[0].lonC0 - 7) * 111_320 * Math.cos(46.5 * Math.PI / 180);
    assert.ok(offM > 10 && offM < 12, `area reading shifts the grid ${offM.toFixed(1)} m east`);
});

const lv3 = cog.levels[3];
const ovBytes = head.subarray(lv3.offsets[0], lv3.offsets[0] + lv3.counts[0]);
const ovTile = decodeTile(zlib.inflateSync(ovBytes), lv3);
const ovImage = new Float32Array(450 * 450);
for (let i = 0; i < 450; i++) ovImage.set(ovTile.subarray(i * 1024, i * 1024 + 450), i * 450);

await check('the 8× overview decodes BIT-IDENTICAL to tifffile (all 202,500 heights)', () => {
    assert.equal(sha(ovImage), oracle.level3_sha256_f32le);
    for (const [i, j, v] of oracle.level3_samples) assert.equal(ovImage[i * 450 + j], Math.fround(v));
});

await check('controls: skipping the byte un-differencing, or reading planes least-significant first, both miss', () => {
    // (a) no un-differencing
    const raw = zlib.inflateSync(ovBytes);
    const rowLen = 4096, f = new Float32Array(1), b = new Uint8Array(f.buffer);
    let missA = 0;
    for (const [i, j, v] of oracle.level3_samples.slice(0, 50)) {
        for (let k = 0; k < 4; k++) b[3 - k] = raw[i * rowLen + k * 1024 + j];
        if (f[0] !== Math.fround(v)) missA++;
    }
    assert.ok(missA >= 45, `without un-differencing ${missA}/50 miss`);
    // (b) planes LSB first
    const raw2 = zlib.inflateSync(ovBytes);
    for (let r = 0; r < 1024; r++) for (let k = 1; k < rowLen; k++) raw2[r * rowLen + k] = (raw2[r * rowLen + k] + raw2[r * rowLen + k - 1]) & 255;
    let missB = 0;
    for (const [i, j, v] of oracle.level3_samples.slice(0, 50)) {
        for (let k = 0; k < 4; k++) b[k] = raw2[i * rowLen + k * 1024 + j];
        if (f[0] !== Math.fround(v)) missB++;
    }
    assert.ok(missB >= 45, `planes LSB-first ${missB}/50 miss`);
    // and the real decoder agrees with itself on the same bytes
    assert.equal(sha(unpredictFloat(zlib.inflateSync(ovBytes), 1024, 1024).subarray(0, 1024)), sha(ovTile.subarray(0, 1024)));
});

await check('georeference: GLO-30 agrees with the AWS Terrain Tile over the same Alps; shifted one pixel it does not (control)', () => {
    const aws = decodePng(fs.readFileSync(FIX + 'aws-terrarium-9-266-181.png')).data;
    const awsAt = tileSampler(9, (z, x, y) => (x === 266 && y === 181 ? aws : null));
    cog.lat0 = 46; cog.lon0 = 7;                       // what Glo30Reader.head() stamps on a parsed file
    const sp = new SourcePixels(new Map([['46,7', cog]]), 3);
    sp.tiles = new Map([['46,7,0', ovTile]]);
    const d0 = [], d1 = [];
    for (let r = 8; r < 248; r += 4) for (let c = 8; c < 248; c += 4) {
        const p = tileLatLon(266 + (c + 0.5) / 256, 181 + (r + 0.5) / 256, 9);
        const a = awsAt(p.lat, p.lon), g = sp.bilinear(p.lat, p.lon), gs = sp.bilinear(p.lat, p.lon + lv3.dLon);
        if (a == null || g == null || gs == null) continue;
        d0.push(Math.abs(g - a)); d1.push(Math.abs(gs - a));
    }
    const m0 = median(d0), m1 = median(d1);
    console.log(`      median |GLO-30 − AWS| ${m0.toFixed(1)} m over ${d0.length} points; shifted one overview pixel east ${m1.toFixed(1)} m`);
    assert.ok(d0.length > 3000);
    assert.ok(m0 < 25, `aligned ${m0}`);
    assert.ok(m1 > 1.5 * m0, `the shift must be visible: ${m1} vs ${m0}`);
});

await check('level choice: the coarsest level that still out-resolves the output pixel', () => {
    assert.equal(chooseLevel(cog.levels, mercPixelM(12, 46.5), 46.5), 0);
    // z11 at 46.5° is a 52.6 m pixel and the 2× level's N–S spacing is 61.9 m: still full resolution
    assert.equal(chooseLevel(cog.levels, mercPixelM(11, 46.5), 46.5), 0);
    assert.equal(chooseLevel(cog.levels, mercPixelM(10, 46.5), 46.5), 1);
    assert.equal(chooseLevel(cog.levels, mercPixelM(9, 46.5), 46.5), 2);
    assert.equal(chooseLevel(cog.levels, mercPixelM(8, 46.5), 46.5), 3);
    // a pixel finer than any level still gets the finest
    assert.equal(chooseLevel(cog.levels, 5, 46.5), 0);
});

// ── Synthetic files: a linear field (bilinear reproduces it exactly) ─────────
const field = (lat, lon) => 1000 + 3000 * (lat - 46) + 2000 * (lon - 7);
const W = 64;
const files = new Map();
for (const [la, lo] of [[46, 7], [46, 8], [45, 7], [45, 8]]) files.set(glo30Url(la, lo), makeCog(la, lo, W, field));
const z = 10;
const T = tileXY(46.0, 8.0, z), tx = Math.floor(T.x), ty = Math.floor(T.y);      // a tile on the 46°N / 8°E corner

await check('a tile across a file corner (both a degree line of latitude and longitude) reproduces the field everywhere', async () => {
    const r = syntheticReader(files);
    const out = await r.renderTile(z, tx, ty);
    assert.equal(out.valid, 256 * 256);
    let worst = 0;
    for (let i = 0; i < 256 * 256; i++) {
        const p = tileLatLon(tx + ((i % 256) + 0.5) / 256, ty + (Math.floor(i / 256) + 0.5) / 256, z);
        const h = terrariumDecode(out.rgba[4 * i], out.rgba[4 * i + 1], out.rgba[4 * i + 2]);
        worst = Math.max(worst, Math.abs(h - field(p.lat, p.lon)));
    }
    assert.ok(worst < 0.01, `worst ${worst} m`);
});

await check('control: deciding a file by floor(lat) leaves the last half-pixel south of 46°N empty', async () => {
    const orig = SourcePixels.prototype._cogAt;
    SourcePixels.prototype._cogAt = function (lat, lon) {
        return this.heads.get(`${Math.floor(lat)},${Math.floor(lon)}`) ?? null;
    };
    try {
        const out = await syntheticReader(files).renderTile(z, tx, ty);
        assert.ok(out.valid < 256 * 256, `floor ownership must lose pixels (valid ${out.valid})`);
    } finally { SourcePixels.prototype._cogAt = orig; }
});

await check('a square with NO file is a hole (alpha 0), never 0 m; a tile with no file at all reports valid 0', async () => {
    const partial = new Map(files); partial.delete(glo30Url(45, 8));
    const out = await syntheticReader(partial).renderTile(z, tx, ty);
    let holes = 0, holeSE = true;
    for (let i = 0; i < 256 * 256; i++) if (out.rgba[4 * i + 3] === 0) {
        holes++;
        const p = tileLatLon(tx + ((i % 256) + 0.5) / 256, ty + (Math.floor(i / 256) + 0.5) / 256, z);
        if (!(p.lat < 46 + 1 / W && p.lon > 8 - 1 / W)) holeSE = false;
    }
    assert.ok(holes > 1000 && holes === out.holes, `${holes} holes`);
    assert.ok(holeSE, 'holes only where the missing square (45°N 8°E) is');
    const none = await syntheticReader(new Map()).renderTile(z, tx, ty);
    assert.equal(none.valid, 0); assert.equal(none.rgba, null);
});

await check('the shared sampler reads alpha 0 as a hole; ignoring alpha reads −32768 m (control)', () => {
    const d = new Uint8ClampedArray(256 * 256 * 4);
    const [R, G, B] = terrariumEncode(1234);
    for (let i = 0; i < 256 * 256; i++) { d[4 * i] = R; d[4 * i + 1] = G; d[4 * i + 2] = B; d[4 * i + 3] = 255; }
    const s = tileSampler(3, (zz, x, y) => (x === 4 && y === 3 ? d : null));
    const p = tileLatLon(4.5, 3.5, 3);
    assert.equal(s(p.lat, p.lon), 1234);
    for (let i = 0; i < 256 * 256; i++) d[4 * i + 3] = 0;
    for (let i = 0; i < 256 * 256; i++) { d[4 * i] = 0; d[4 * i + 1] = 0; d[4 * i + 2] = 0; }
    assert.equal(s(p.lat, p.lon), null);
    assert.equal(terrariumDecode(d[0], d[1], d[2]), -32768);
});

await check('PNG: RGBA round-trips exactly through an independent decoder; every chunk CRC holds', () => {
    const rgba = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 2654435761) >>> 24;
    const png = encodePng(rgba, 256, 256, (b) => zlib.deflateSync(b));
    const back = decodePng(Buffer.from(png));
    assert.equal(back.width, 256);
    assert.deepEqual(Buffer.from(back.data), Buffer.from(rgba));
    const dv = new DataView(png.buffer);
    for (let o = 8; o < png.length;) {
        const n = dv.getUint32(o);
        assert.equal((crc32(png.subarray(o + 4, o + 8 + n)) ^ 0xffffffff) >>> 0, dv.getUint32(o + 8 + n));
        o += 12 + n;
    }
});

await check('requests: integer z/x/y inside the pyramid, z within the close-up range only', () => {
    assert.equal(GLO30_MAX_Z, DEM_MAX_Z);
    assert.deepEqual(parseGlo30Tile({ z: '12', x: '2138', y: '1447' }), { z: 12, x: 2138, y: 1447 });
    for (const q of [{ z: GLO30_MIN_Z - 1, x: 0, y: 0 }, { z: 13, x: 0, y: 0 }, { z: 9, x: 512, y: 0 }, { z: 9, x: 1.5, y: 0 }, { z: 9, x: -1, y: 0 }])
        assert.ok(parseGlo30Tile(q).error, JSON.stringify(q));
    assert.equal(glo30Path({ z: 9, x: 1, y: 2 }), '/api/elevation/glo30?z=9&x=1&y=2');
});

await check('the tile store keeps the two sources apart and fetches GLO-30 from its route', async () => {
    const paths = [];
    const store = new DemTileStore({ fetchBytes: async (p) => { paths.push(p); return new ArrayBuffer(8); },
        decode: async () => new Uint8ClampedArray(256 * 256 * 4) });
    await store.load(9, 1, 2); await store.load(9, 1, 2, 'glo30');
    assert.deepEqual(paths, ['/api/climalytix/dem?z=9&x=1&y=2', '/api/elevation/glo30?z=9&x=1&y=2']);
    assert.notEqual(tileKey(9, 1, 2), tileKey(9, 1, 2, 'glo30'));
    assert.equal(tileKey(9, 1, 2), '9/1/2');
});

await check('fillHeights: the close-up source is never overwritten; only its holes take the fallback', () => {
    const latLon = [0, 0, 1, 1, 2, 2, 3, 3];
    const first = sampleHeights(latLon, (lat) => (lat === 1 || lat === 3 ? null : 100 + lat));
    const out = fillHeights(latLon, first, (lat) => (lat === 3 ? null : -999));
    assert.deepEqual([...out.h], [100, -999, 102, 0]);
    assert.deepEqual([...out.from], [1, 2, 1, 0]);
    assert.equal(out.primary, 2); assert.equal(out.fallback, 1); assert.equal(out.valid, 3);
    const none = fillHeights(latLon, sampleHeights(latLon, () => null), null);
    assert.equal(none.valid, 0); assert.equal(none.maxM, null);
});

await check('route: probe, a PNG with holes, 404 where no file exists, 502 (not cached) on an upstream error, 400 on a bad tile', async () => {
    const realFetch = globalThis.fetch;
    const partial = new Map(files); partial.delete(glo30Url(45, 8));
    partial.set(glo30Url(46, 7), files.get(glo30Url(46, 7)));
    let fail = false;
    globalThis.fetch = async (url, init) => {
        if (fail) throw new Error('socket hang up');
        const f = partial.get(String(url));
        if (!f) return new Response(null, { status: 404 });
        const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
        return new Response(f.subarray(+a, +b + 1), { status: 206 });
    };
    try {
        const { default: route } = await import(`../api/elevation/glo30.js?t=${Date.now()}`);
        let r = await route(new Request('http://x/api/elevation/glo30'));
        let j = await r.json();
        assert.equal(r.status, 200); assert.equal(j.ok, true); assert.equal(j.raster_type, 'point'); assert.equal(j.freshness, 'fresh');
        r = await route(new Request(`http://x/api/elevation/glo30?z=${z}&x=${tx}&y=${ty}&url=https://evil.example/`));
        assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /immutable/);
        const png = decodePng(Buffer.from(await r.arrayBuffer()));
        let holes = 0; for (let i = 3; i < png.data.length; i += 4) if (!png.data[i]) holes++;
        assert.ok(holes > 1000 && String(holes) === r.headers.get('x-glo30-holes'));
        const sea = tileXY(0.5, -140.5, z);
        r = await route(new Request(`http://x/api/elevation/glo30?z=${z}&x=${Math.floor(sea.x)}&y=${Math.floor(sea.y)}`));
        assert.equal(r.status, 404);
        r = await route(new Request('http://x/api/elevation/glo30?z=13&x=0&y=0'));
        assert.equal(r.status, 400);
        fail = true;
        const far = tileXY(10.5, 20.5, z);
        r = await route(new Request(`http://x/api/elevation/glo30?z=${z}&x=${Math.floor(far.x)}&y=${Math.floor(far.y)}`));
        assert.equal(r.status, 502); assert.equal(r.headers.get('cache-control'), 'no-store');
        r = await route(new Request('http://x/api/elevation/glo30'));
        j = await r.json();
        assert.equal(r.status, 200); assert.equal(j.freshness, 'stale');
    } finally { globalThis.fetch = realFetch; }
});

console.log(`\nglo30: ${passed} checks passed`);
