/**
 * earth-dem-inset.mjs — real elevation at EarthView's 3D-terrain vertices (js/earth-dem-inset.js)
 * ═══════════════════════════════════════════════════════════════════════════════
 * Checks:
 *   1. it carries NO private tile math or decode — the planner and sampler are
 *      Climalytix's (js/climalytix/terrain.js) and tiles come through the shared
 *      store (js/dem-tiles.js), i.e. through /api/climalytix/dem, never S3
 *   2. the zoom puts a tile pixel at ≤ half a mesh cell, and finer is not chosen
 *      when it would not be (one step coarser fails that bound)
 *   3. the tile budget is honoured, and the padded window covers every vertex's
 *      bilinear stencil (no edge vertex silently falls back)
 *   4. heights are the real ones: a planted ridge comes back at its metres, with
 *      bilinear interpolation BETWEEN tile pixels (the nearest-neighbour RGB
 *      canvas it replaced is the negative control — it reads steps)
 *   5. a missing tile is a hole: weight 0, never a height
 *   6. the latest request wins (a superseded one resolves null)
 *
 * Run: node tests/earth-dem-inset.mjs
 */
import { readFileSync } from 'node:fs';
import { patchBox, padBox, planDemZoom, sampleHeights, EarthDemSource, DEM_MAX_TILES } from '../js/earth-dem-inset.js';
import { DemTileStore } from '../js/dem-tiles.js';
import { terrariumEncode, terrariumDecode, tileXY, tileLatLon, TILE_PX } from '../js/climalytix/terrain.js';

let checks = 0, failed = 0;
function ok(cond, msg) { checks++; if (!cond) { failed++; console.error(`  ✗ ${msg}`); } else console.log(`  ✓ ${msg}`); }

console.log('earth-dem-inset: real elevation for the 3D terrain patch');

// 1. one copy
const src = readFileSync(new URL('../js/earth-dem-inset.js', import.meta.url), 'utf8');
ok(!/s3\.amazonaws|elevation-tiles-prod/.test(src), 'no direct S3 URL — tiles go through the shared route');
ok(!/function\s+(lon2tileX|lat2tileY|decodeTerrarium)|getImageData|NearestFilter/.test(src),
    'no private tile math, decode or nearest-neighbour canvas');
ok(/from '\.\/climalytix\/terrain\.js'/.test(src) && /from '\.\/dem-tiles\.js'/.test(src),
    "uses Climalytix's terrain kernel and the shared tile store");

// 2. zoom vs mesh spacing
const fp = { latMin: 45.5, latMax: 47.5, lonMin: 6.5, spanLonDeg: 3, spanLatDeg: 2 };
const box = patchBox(fp);
const segs = 128;
const { z, tiles } = planDemZoom(box, segs, { maxTiles: 64 });
const cellDeg = 3 / segs, pixDeg = (zz) => 360 / (TILE_PX * 2 ** zz);
ok(pixDeg(z) <= cellDeg / 2 + 1e-12, `z${z}: tile pixel ${pixDeg(z).toFixed(4)}° ≤ half a cell (${(cellDeg / 2).toFixed(4)}°)`);
ok(pixDeg(z - 1) > cellDeg / 2, 'and one zoom coarser would not be');

// 3. budget + coverage
const tight = planDemZoom(box, segs);
ok(tight.tiles.length <= DEM_MAX_TILES, `default budget honoured (${tight.tiles.length} ≤ ${DEM_MAX_TILES} tiles at z${tight.z})`);
const have = new Set(tight.tiles.map((t) => `${t.x}/${t.y}`));
let covered = true;
for (const [la, lo] of [[box.north, box.west], [box.north, box.east], [box.south, box.west], [box.south, box.east]]) {
    const t = tileXY(la, lo, tight.z);
    const fx = t.x * TILE_PX - 0.5, fy = t.y * TILE_PX - 0.5;
    for (const [px, py] of [[Math.floor(fx), Math.floor(fy)], [Math.floor(fx) + 1, Math.floor(fy) + 1]]) {
        if (!have.has(`${Math.floor(px / TILE_PX)}/${Math.floor(py / TILE_PX)}`)) covered = false;
    }
}
ok(covered, 'the padded window holds every corner vertex\'s bilinear stencil');
const pb = padBox(box, tight.z);
ok(pb.north > box.north && pb.west < box.west, 'padBox grows the window');

// 4. real heights, interpolated
// A planted surface: height = 1000 + 2000·(lon − 6.5)/3 (a ramp eastward), encoded per tile pixel CENTRE.
const ramp = (lat, lon) => 1000 + 2000 * (lon - 6.5) / 3;
function rampTile(zz, x, y) {
    const d = new Uint8ClampedArray(TILE_PX * TILE_PX * 4);
    for (let py = 0; py < TILE_PX; py++) for (let px = 0; px < TILE_PX; px++) {
        const ll = tileLatLon(x + (px + 0.5) / TILE_PX, y + (py + 0.5) / TILE_PX, zz);
        const [r, g, b] = terrariumEncode(ramp(ll.lat, ll.lon));
        const o = (py * TILE_PX + px) * 4; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
    }
    return d;
}
const mkStore = (missing = () => false) => new DemTileStore({
    fetchBytes: async (path) => { const q = new URLSearchParams(path.split('?')[1]); return missing(q) ? null : new TextEncoder().encode(path).buffer; },
    decode: async (buf) => { const q = new URLSearchParams(new TextDecoder().decode(buf).split('?')[1]); return rampTile(+q.get('z'), +q.get('x'), +q.get('y')); },
});
const latLon = [];
for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) latLon.push(45.5 + 2 * i / 8, 6.5 + 3 * j / 8);
const source = new EarthDemSource({ store: mkStore(), maxTiles: 16 });
const r = await source.heightsFor(box, new Float64Array(latLon), 8);
let worst = 0;
for (let i = 0; i < latLon.length / 2; i++) worst = Math.max(worst, Math.abs(r.h[i] - ramp(latLon[2 * i], latLon[2 * i + 1])));
ok(r && r.valid === latLon.length / 2, `every vertex got a height (${r?.valid}/${latLon.length / 2})`);
ok(worst < 0.05, `heights match the planted surface within 5 cm (worst ${worst.toFixed(4)} m)`);
// negative control: nearest tile pixel (what the RGB canvas sampled) misses by a pixel's slope
const sNear = (lat, lon) => {
    const t = tileXY(lat, lon, r.z), px = Math.floor(t.x * TILE_PX), py = Math.floor(t.y * TILE_PX);
    const ll = tileLatLon((px + 0.5) / TILE_PX, (py + 0.5) / TILE_PX, r.z);
    return ramp(ll.lat, ll.lon);
};
let worstNear = 0;
for (let i = 0; i < latLon.length / 2; i++) worstNear = Math.max(worstNear, Math.abs(sNear(latLon[2 * i], latLon[2 * i + 1]) - ramp(latLon[2 * i], latLon[2 * i + 1])));
ok(worstNear > 20 * Math.max(worst, 1e-3), `control: nearest-pixel sampling misses by ${worstNear.toFixed(2)} m`);
ok(terrariumDecode(...terrariumEncode(8848)) === 8848, 'Terrarium round trip at Everest');

// 5. holes
const plan8 = planDemZoom(box, 128, { maxTiles: 16 });
const xs = plan8.tiles.map((t) => t.x), xMax = Math.max(...xs);
const holey = new EarthDemSource({ store: mkStore((q) => +q.get('x') === xMax), maxTiles: 16 });
const rh = await holey.heightsFor(box, new Float64Array(latLon), 128);
const holes = rh ? rh.n - rh.valid : latLon.length / 2;
let holeHeights = true;
if (rh) for (let i = 0; i < rh.n; i++) if (!rh.w[i] && rh.h[i] !== 0) holeHeights = false;
ok(holes > 0 && rh && rh.valid > 0 && holeHeights, `a missing tile leaves ${holes} vertices at weight 0 with no height`);
const s0 = sampleHeights([1, 2, 3, 4], () => null);
ok(s0.valid === 0 && s0.maxM === null, 'nothing known ⇒ no height and no maximum');

// 6. latest wins
const slow = new EarthDemSource({ store: mkStore(), maxTiles: 16 });
const p1 = slow.heightsFor(box, new Float64Array(latLon), 8);
const p2 = slow.heightsFor(box, new Float64Array(latLon), 8);
ok((await p1) === null && (await p2)?.valid > 0, 'a superseded request resolves null; the latest resolves');
// The nested terrain rings ask on their own channels: one ring never cancels another.
const rings = new EarthDemSource({ store: mkStore(), maxTiles: 16 });
const q0 = rings.heightsFor(box, new Float64Array(latLon), 8, { channel: 'ring0' });
const q1 = rings.heightsFor(box, new Float64Array(latLon), 8, { channel: 'ring1' });
const q1b = rings.heightsFor(box, new Float64Array(latLon), 8, { channel: 'ring1' });
const [r0, r1, r1b] = [await q0, await q1, await q1b];
ok(r0?.valid > 0 && r1 === null && r1b?.valid > 0 && rings.lastBy.size === 2,
    'per-channel latest-wins: two channels both resolve; a newer request on ring1 supersedes only ring1');

console.log(failed ? `\nearth-dem-inset: ${failed} of ${checks} FAILED` : `\nearth-dem-inset: ${checks} checks passed`);
if (failed) process.exitCode = 1;
