#!/usr/bin/env node
/**
 * vis-cloud.mjs — the visible picture, the sea's temperature and NOAA's
 * composite, judged on real frames by NASA's own VIIRS cloud mask.
 * Run: node tests/vis-cloud.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePng } from './helpers/cloud-source.mjs';
import { MosaicAccumulator } from '../js/cloud-mosaic-core.js';
import { decodeRow, buildSeaTemp, seaClearK, cloudinessOverSea, slantK, himawariK, cosViewOf } from '../js/ir-brightness.js';
import { VIS, GROUND, visCodingOf, looksVisible, buildGround, reflectanceOf, clearReflectance, cloudFromReflectance, visTrust, discGeometry, visibleFolder } from '../js/vis-cloud.js';
import { COMPOSITE, GRID, compositeKelvin, compositeHours, hourMs, hourPrefix, regridComposite } from '../js/gmgsi.js';
import { solarPosition } from '../js/sun-altitude.js';
import { describeSources } from '../js/cloud-time.js';
import { surfaceToGrid, surfaceFromGrid } from '../js/cloud-imagery.js';

const DIR = new URL('./fixtures/vis-clouds/', import.meta.url);
const BOX = JSON.parse(readFileSync(new URL('boxes.json', DIR)));
const img = (n) => new Uint8ClampedArray(decodePng(readFileSync(new URL(`${n}.png`, DIR))).data);
const W = 2048, H = 1024;
let n = 0;
const ok = (name, fn) => { const note = fn(); n++; console.log(`  ✓ ${name}${note ? `\n      ${note}` : ''}`); };
const pct = (x) => `${(100 * x).toFixed(0)} %`;

/** A crop back in its place on the globe; `blank` fills the rest. */
function globe(name, blank) {
    const b = BOX[name.split('-')[0]], px = img(name), out = new Uint8ClampedArray(W * H * 4);
    if (blank) for (let i = 0; i < out.length; i++) out[i] = blank;
    for (let j = 0; j < b.h; j++) out.set(px.subarray(j * b.w * 4, (j + 1) * b.w * 4), ((b.row + j) * W + b.col) * 4);
    return out;
}
const boundsOf = ({ col, row, w, h }) => ({ lonMin: -180 + (col * 360) / W, latMin: 90 - ((row + h) * 180) / H, lonSpan: (w * 360) / W, latSpan: (h * 180) / H });
/** Water = where the sea temperature exists (the land mask the page uses is a picture of its own). */
const waterFrom = (sea) => { const o = new Uint8ClampedArray(sea.length); for (let i = 0; i < o.length; i += 4) o[i] = sea[i + 3] > 128 ? 255 : 0; return o; };

/** The page's own steps on one crop. */
function mosaic(region, { ir, vis, composite, whenMs, sea = true, ground = true, subLon = -75.2, coding = 'sqrt' }) {
    const b = BOX[region], bounds = boundsOf(b), acc = new MosaicAccumulator(b.w, b.h, bounds);
    if (ir) acc.addRegion(img(ir), 'ir', subLon, 'primary', 0);
    const comp = composite ? img(composite) : null;
    if (comp) acc.addCompositeRows(comp, 0, b.h, 0);
    const seaPx = globe(`${region}-sea`);
    const { data } = acc.finalize(null, { seaTemp: sea ? buildSeaTemp(seaPx, W, H) : null, whenMs });
    if (!vis && !(comp && composite)) return data;
    const g = buildGround(globe(`${region}-albedo`), waterFrom(seaPx), W, H);
    if (!ground) g.code.fill(GROUND.sea);
    const out = new Uint8ClampedArray(b.w * b.h * 4), band = (px) => (j0, j1) => px.subarray(j0 * b.w * 4, j1 * b.w * 4);
    const f = visibleFolder({ out, W: b.w, H: b.h, ir: { data, w: b.w, h: b.h }, bounds, ground: g,
        sea: ground ? buildSeaTemp(seaPx, W, H) : null,
        discs: ir ? [{ subLon, timeMs: whenMs, coding, rows: vis ? band(img(vis)) : null }] : [],
        fill: comp ? { rows: band(comp), timeMs: whenMs, subLons: COMPOSITE.satLons } : null });
    for (let j = 0; j < b.h; j += 40) f.rows(j, Math.min(b.h, j + 40));
    return out;
}
/** Share of cloud in a lat/lon box, ours and NASA's, and how often a pixel agrees. NASA paints cloudy near white, clear dark red. */
function judge(region, out, maskName, [la0, la1, lo0, lo1]) {
    const b = BOX[region], m = img(maskName);
    let t = 0, c = 0, a = 0, k = 0;
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
        const lat = 90 - ((b.row + j + 0.5) * 180) / H, lon = -180 + ((b.col + i + 0.5) * 360) / W, o = (j * b.w + i) * 4;
        if (lat < la0 || lat > la1 || lon < lo0 || lon > lo1 || m[o + 3] < 128) continue;
        const nasa = m[o + 1] > 150, ours = out[o] > 0.25 * 255;
        k++; t += nasa; c += ours; a += nasa === ours;
    }
    return { nasa: t / k, ours: c / k, agree: a / k, n: k };
}
const show = (x) => `NASA ${pct(x.nasa)}, ours ${pct(x.ours)}, same pixel ${pct(x.agree)}`;
const PACIFIC = [-30, -8, -92, -78], SAHARA = [18, 28, -8, 30];
const DAY = Date.UTC(2026, 11, 26, 19), NIGHT = Date.UTC(2026, 11, 27, 7), NOON = Date.UTC(2026, 11, 26, 13);

console.log('vis-cloud');

ok('low cloud off South America by day, within 10 points of NASA\'s mask', () => {
    const j = judge('pacific', mosaic('pacific', { ir: 'pacific-ir', vis: 'pacific-vis', whenMs: DAY }), 'pacific-mask', PACIFIC);
    const irOnly = judge('pacific', mosaic('pacific', { ir: 'pacific-ir', whenMs: DAY, sea: false }), 'pacific-mask', PACIFIC);
    assert.ok(Math.abs(j.ours - j.nasa) < 0.10, show(j));
    assert.ok(j.agree > 0.72, show(j));
    assert.ok(irOnly.nasa - irOnly.ours > 0.15, `control: infrared alone should miss it — ${show(irOnly)}`);
    return `${show(j)}; infrared alone ${pct(irOnly.ours)}`;
});
ok('…and at night, from the sea\'s own temperature', () => {
    const j = judge('pacific', mosaic('pacific', { ir: 'pacific-night-ir', whenMs: NIGHT }), 'pacific-night-mask', PACIFIC);
    const old = judge('pacific', mosaic('pacific', { ir: 'pacific-night-ir', whenMs: NIGHT, sea: false }), 'pacific-night-mask', PACIFIC);
    assert.ok(Math.abs(j.ours - j.nasa) < 0.10 && j.agree > 0.8, show(j));
    assert.ok(old.nasa - old.ours > 0.3, `control: ${show(old)}`);
    return `${show(j)}; without it ${pct(old.ours)}`;
});
ok('clear Sahara stays clear in NOAA\'s picture', () => {
    const j = judge('africa', mosaic('africa', { composite: 'africa-composite', whenMs: NOON }), 'africa-mask', SAHARA);
    const naive = judge('africa', mosaic('africa', { composite: 'africa-composite', whenMs: NOON, ground: false }), 'africa-mask', SAHARA);
    assert.ok(Math.abs(j.ours - j.nasa) < 0.10 && j.agree > 0.8, show(j));
    assert.ok(naive.ours > 0.9, `control: without the ground's brightness it is all cloud — ${show(naive)}`);
    return `${show(j)}; ground ignored ${pct(naive.ours)}`;
});
ok('Antarctica: the visible picture is not believed over ice, on land or sea', () => {
    const b = BOX.antarctica, px = img('antarctica-albedo'), whole = globe('antarctica-albedo');
    const g = buildGround(whole, new Uint8ClampedArray(W * H * 4), W, H);
    let ice = 0, trusted = 0, naive = 0;
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
        if (px[(j * b.w + i) * 4 + 3] < 128 || 90 - ((b.row + j) * 180) / H > -72) continue;       // the ice sheet; the Peninsula's edge is part rock and water
        ice++; trusted += visTrust(g.code[(b.row + j) * W + b.col + i], 0.5, NaN) > 0.5; naive += visTrust(GROUND.sea, 0.5, NaN) > 0.5;
    }
    assert.ok(ice > 3000 && trusted / ice < 0.02, `${trusted} of ${ice}`);
    assert.equal(naive, ice);
    // Bright water: cloud where the sea is known to be warm, left alone where it may be ice.
    const flat = (v, w = 8, h = 4) => { const o = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < o.length; i += 4) o.set([v, v, v, 255], i); return o; };
    const run = (code) => { const out = flat(0), bright = flat(220); visibleFolder({ out, W: 8, H: 4, ir: { data: flat(0), w: 8, h: 4 }, bounds: { lonMin: -80, latMin: -10, lonSpan: 8, latSpan: 4 },
        discs: [{ subLon: -75.2, timeMs: DAY, coding: 'sqrt', rows: () => bright }], ground: { w: 2, h: 1, code: new Uint8Array(2) }, sea: { w: 2, h: 1, code: new Uint8Array(2).fill(code) } }).rows(0, 4); return out[0]; };
    assert.equal(run(0), 0); assert.ok(run(100) > 150);
    return `${ice} ice pixels, ${trusted} trusted`;
});
ok('Himawari\'s picture is put back on the scale the other satellites keep', () => {
    const b = BOX.himawari, a = img('himawari-ir'), c = img('himawari-composite'), raw = new Float32Array(b.w), fix = new Float32Array(b.w);
    const e = { raw: [], fix: [] };
    for (let j = 0; j < b.h; j++) {
        decodeRow('abi', a, b.w, j, raw); decodeRow('ahi', a, b.w, j, fix);
        for (let i = 0; i < b.w; i++) {
            const k = compositeKelvin(c[(j * b.w + i) * 4]);
            if (k && raw[i] && k > 285) { e.raw.push(k - raw[i]); e.fix.push(k - fix[i]); }
        }
    }
    const med = (x) => x.sort((p, q) => p - q)[x.length >> 1];
    const r = med(e.raw), f = med(e.fix);
    assert.ok(Math.abs(f) < 1, `${f}`); assert.ok(r > 2, `control ${r}`);
    for (let k = 181; k < 330; k++) assert.ok(himawariK(k + 1) > himawariK(k));
    return `warm scenes: ${f.toFixed(1)} K off, was ${r.toFixed(1)}`;
});
ok('NOAA\'s codes and hours', () => {
    assert.equal(compositeKelvin(0), 0); assert.equal(compositeKelvin(250), 0);
    assert.equal(compositeKelvin(70), 295); assert.equal(compositeKelvin(176), 242); assert.equal(compositeKelvin(177), 241);
    for (let c = 1; c < COMPOSITE.missingCode - 1; c++) assert.ok(compositeKelvin(c + 1) < compositeKelvin(c));
    assert.deepEqual(compositeHours(Date.UTC(2026, 0, 1, 0, 30)), ['2025-12-31T23', '2025-12-31T22', '2025-12-31T21']);
    assert.deepEqual(compositeHours(Date.UTC(2026, 0, 1, 0, 30), true), ['2026-01-01T00', '2025-12-31T23']);
    assert.equal(hourPrefix('LW', '2026-12-28T07'), 'GMGSI_LW/2026/12/28/07/');
    assert.ok(Number.isNaN(hourMs('2026-12-28T07/../x')) && Number.isNaN(hourMs('')));
    assert.ok(Math.abs(GRID.lat(0) - 72.7154) < 1e-3 && Math.abs(GRID.lat(2999) + 72.7368) < 1e-3 && Math.abs(GRID.lon(1) + 179.92838) < 1e-3 && Math.abs(GRID.lon(4998) - 179.90038) < 1e-3);
});
ok('regridding: north up, holes fade out, nothing invented past the edge', () => {
    const w = 360, h = 120, lats = Array.from({ length: h }, (_, j) => 59.5 - j), lons = Array.from({ length: w }, (_, i) => -179.5 + i);
    const lw = new Float32Array(w * h).fill(80), vis = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { vis[j * w + i] = lats[j] > 0 ? 200 : 20; if (lats[j] > 30 && lons[i] > 100 && lons[i] < 140) lw[j * w + i] = 255; }
    const { rgba } = regridComposite({ lw, vis, lats, lons, w, h }, 360, 180);
    const at = (lat, lon) => rgba.subarray((Math.floor(90 - lat) * 360 + Math.floor(lon + 180)) * 4, (Math.floor(90 - lat) * 360 + Math.floor(lon + 180)) * 4 + 4);
    assert.equal(at(20, 0)[1], 200); assert.equal(at(-20, 0)[1], 20);                  // mirrored would swap these
    assert.equal(at(45, 120)[2], 0); assert.ok(at(45, 98)[2] < 120); assert.equal(at(0, 0)[2], 255);
    assert.equal(at(75, 0)[2], 0); assert.equal(at(0, 179.5)[2], 255);                 // the date line is not an edge
    assert.ok(rgba.every((v, i) => i % 4 !== 3 || v === 255));
});
ok('geometry: the Sun from js/sun-altitude.js, the view and the glint from first principles', () => {
    for (const [lat, lon, sub] of [[-20, -85, -75.2], [35, -50, -75.2], [5, 100, 140.7]]) {
        const g = discGeometry(sub, DAY), r = Math.PI / 180;
        const got = { ...g.at(Math.sin(lat * r), Math.cos(lat * r), lon) };
        assert.ok(Math.abs(got.cosSun - Math.sin(solarPosition(new Date(DAY), lat, lon).altitudeDeg * r)) < 0.003);
        const N = [Math.cos(lat * r) * Math.cos(lon * r), Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r)];
        const S0 = [Math.cos(sub * r) * 42164 / 6371, Math.sin(sub * r) * 42164 / 6371, 0], V = S0.map((v, i) => v - N[i]), L = Math.hypot(...V);
        const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), v = V.map((x) => x / L);
        assert.ok(Math.abs(got.cosView - dot(N, v)) < 1e-9);
        assert.ok(Math.abs(cosViewOf(Math.cos(lat * r) * Math.cos((lon - sub) * r)) - dot(N, v)) < 1e-9);
    }
    // At the mirror point the glint is full, and it raises what clear sea may show.
    assert.ok(clearReflectance(0, 0.8, 0.8, 1) - clearReflectance(0, 0.8, 0.8, -1) > VIS.glint.peak * 0.99);
    assert.ok(clearReflectance(0, 0.2, 0.3) > clearReflectance(0, 0.9, 0.9), 'more air, more light');
});
ok('the curves: nothing from nothing, and trust falls where it should', () => {
    assert.equal(cloudFromReflectance(0.05, 0.05, 0), 0);
    let last = 0;
    for (let r = 0.1; r < 1; r += 0.05) { const c = cloudFromReflectance(r, 0.04, 0); assert.ok(c > last && c < 1); last = c; }
    assert.equal(reflectanceOf(255, 'linear', 1), 1); assert.ok(reflectanceOf(128, 'sqrt', 1) < reflectanceOf(128, 'linear', 1));
    assert.equal(visTrust(0, 0.05, 290), 0); assert.equal(visTrust(0, 0.5, 290), 1); assert.equal(visTrust(0, 0.5, 260), 0);
    assert.equal(visTrust(GROUND.unknown, 0.5, NaN), 0); assert.equal(visTrust(GROUND.unknown, 0.5, 285), 1);
    assert.ok(slantK(290, 0.3) > 294 && slantK(210, 0.3) === 210 && slantK(290, 1) === 290);
    assert.ok(seaClearK(300, 250) > seaClearK(300, 250) - 1 && seaClearK(290, 250) > 285 && seaClearK(290, 330) === 288);
    assert.equal(cloudinessOverSea(288, 287), 0); assert.ok(cloudinessOverSea(288, 278) > 0.4 && cloudinessOverSea(288, 210) > 0.95);
});
ok('a picture that is not grey is not a visible picture', () => {
    assert.ok(looksVisible(img('pacific-vis')));
    assert.ok(!looksVisible(img('pacific-ir')), 'an infrared picture must be refused');
    assert.ok(!looksVisible(new Uint8ClampedArray(400)));
    assert.equal(visCodingOf('Himawari_AHI_Band3_Red_Visible_1km'), 'linear'); assert.equal(visCodingOf('GOES-East_ABI_Band13_Clean_Infrared'), null);
});
ok('enlarging: a wider mosaic keeps the infrared where it was', () => {
    const w = 64, h = 32, ir = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) ir.set([i * 3, 0, j * 7, 255], (j * w + i) * 4);
    const out = new Uint8ClampedArray(w * h * 16), ground = { w: 4, h: 2, code: new Uint8Array(8) };
    visibleFolder({ out, W: w * 2, H: h * 2, ir: { data: ir, w, h }, bounds: { lonMin: -180, latMin: -90, lonSpan: 360, latSpan: 180 }, discs: [], ground }).rows(0, h * 2);
    let worst = 0;
    for (let j = 4; j < h - 4; j++) for (let i = 4; i < w - 4; i++) {
        let s = 0; for (const [y, x] of [[0, 0], [0, 1], [1, 0], [1, 1]]) s += out[((2 * j + y) * w * 2 + 2 * i + x) * 4];
        worst = Math.max(worst, Math.abs(s / 4 - ir[(j * w + i) * 4]));
    }
    assert.ok(worst <= 1, `${worst}`);
});
ok('the 2 m temperature survives the trip to the worker', () => {
    const f = (lat, lon) => 280 + lat / 10 + Math.cos(lon / 57.3), g = surfaceFromGrid(surfaceToGrid(f));
    assert.equal(surfaceToGrid(null), null); assert.equal(surfaceFromGrid(null), null);
    for (const [a, b] of [[2.8125, 2.8125], [-47.8125, 177.1875], [40, -179.9]]) assert.ok(Math.abs(g(a, b) - f(a, b)) < 0.1);
    assert.equal(surfaceFromGrid(surfaceToGrid(() => null))(0, 0), null);
});
ok('the page can say what was seen how, and when', () => {
    const hit = { mosaic: true, polar: true, discs: [{ name: 'GOES-East', timestampMs: DAY, visible: {} }, { name: 'Himawari', timestampMs: DAY, visible: null }], composite: { timestampMs: DAY } };
    const s = describeSources(hit).map((x) => `${x.where}: ${x.how}, ${x.at}`).join(' | ');
    assert.match(s, /Americas, Atlantic: visible light by day, infrared, 19:00 UTC/); assert.match(s, /Asia, Australia: infrared, 19:00 UTC/);
    assert.match(s, /Africa, Europe, Indian Ocean: NOAA hourly picture, 19:00 UTC/);
    assert.match(describeSources({ ...hit, composite: null, polar: false }).at(-1).how, /not seen/);
});
console.log(`vis-cloud: ${n} checks passed`);
