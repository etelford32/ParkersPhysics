// tests/hls-composite.mjs — the 30 m imagery tier's kernel (js/hls-composite.js).
// node tests/hls-composite.mjs
import assert from 'node:assert/strict';
import {
    candidateLooks, hlsTileUrl, validFraction, medianComposite, tileAt, describeLooks,
    HLS_LAYERS, HLS_MIN_LOOKS, HLS_MAX_LEVEL,
} from '../js/hls-composite.js';
import { planInset } from '../js/earth-detail-inset.js';
import { ACTIVATE_SPAN_DEG, MAX_TILES_ACROSS } from '../js/earth-fine-inset.js';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// ── candidate looks: newest first, today skipped, both sensors per day ──
const now = Date.UTC(2026, 11, 21, 15);
const c = candidateLooks(now, 3);
ok(c.length === 6, 'two sensors × three days');
ok(c[0].date === '2026-12-20' && c[0].layerId.startsWith('HLS_S30'), 'yesterday, Sentinel-2 first');
ok(c[1].date === '2026-12-20' && c[1].layerId.startsWith('HLS_L30'), 'then Landsat');
ok(c[5].date === '2026-12-18', 'oldest last');
ok(!c.some(l => l.date === '2026-12-21'), 'today is never asked for (still being imaged)');
ok(HLS_LAYERS.length === 2, 'S30 + L30');

ok(hlsTileUrl('HLS_S30_Nadir_BRDF_Adjusted_Reflectance', '2026-12-16', 10, 178, 266) ===
   'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/2026-12-16/31.25m/10/178/266.png',
   'the GIBS REST URL (31.25m matrix set, png)');

// ── the median ──
const px = (r, g, b, a = 255) => Uint8ClampedArray.from([r, g, b, a]);
const clear  = px(60, 90, 40);     // vegetation
const clear2 = px(64, 92, 42);
const cloud  = px(240, 242, 245);
const shadow = px(10, 12, 14);
const gap    = px(0, 0, 0, 0);

// clouds on the NEWEST looks (newest first) — the picture a single day would show
let r = medianComposite([cloud, cloud, clear, clear2, clear]);
ok(r.data[0] < 100 && r.data[3] === 255, `cloud rejected while ≥ half the looks are clear: ${[...r.data]}`);
// negative control: "the newest look" is the cloud
ok([...[cloud][0]].join() !== [...r.data].join(), 'control: the newest look alone is the cloud');
// whole-sample: the output is ONE of the inputs, not a channel-wise mix
ok([clear, clear2].some(s => [...s].join() === [...r.data].join()), 'a whole sample is kept (no invented colour)');
// channel-wise median would mix — show the rule matters on a contrived stack
const a1 = px(200, 10, 10), a2 = px(10, 200, 10), a3 = px(10, 10, 200);
r = medianComposite([a1, a2, a3]);
ok([a1, a2, a3].some(s => [...s].join() === [...r.data].join()), 'no channel-wise grey from three saturated colours');

// shadows and clouds together: the lower median drops both while the middle is clear
r = medianComposite([cloud, shadow, clear, clear2, cloud]);
ok(r.data[1] > 80 && r.data[1] < 100, 'cloud above and shadow below are both rejected');

// too few looks ⇒ transparent, never one look filled in
r = medianComposite([clear, gap, gap, cloud]);
ok(r.data[3] === 0 && r.data[0] === 0, `fewer than ${HLS_MIN_LOOKS} valid ⇒ transparent (rgb 0, valid premultiplied)`);
r = medianComposite([clear, gap, clear2, cloud]);
ok(r.data[3] === 255, 'three valid ⇒ composited');
// lower median of an even count leans dark (away from cloud)
r = medianComposite([cloud, clear, cloud, clear2]);
ok(r.data[0] < 100, 'even count: the lower median takes the clear side');
// gaps are skipped, not counted as black
r = medianComposite([gap, gap, clear, clear2, clear, gap]);
ok(r.data[0] >= 60 && r.data[3] === 255, 'transparent samples do not drag the median to black');

// coverage and mean looks over a two-pixel buffer
const two = (p, q) => Uint8ClampedArray.from([...p, ...q]);
r = medianComposite([two(clear, gap), two(clear2, gap), two(clear, clear)]);
ok(Math.abs(r.coverage - 0.5) < 1e-12 && r.meanLooks === 3, 'coverage = composited share; mean looks per composited pixel');
// newest-first tie: equal luminance keeps the newer sample
const t1 = px(50, 50, 50), t2 = Uint8ClampedArray.from([50, 50, 50, 255]);
r = medianComposite([t1, t2, t2]);
ok(r.data[0] === 50, 'ties are stable');

ok(validFraction(Uint8ClampedArray.from([0, 0, 0, 0, 9, 9, 9, 255])) === 0.5, 'valid fraction reads alpha');

// ── the window plan: z ≥ 10 under the activation span, ≤ 2×2 tiles ──
const fp = (lat, lon, span) => ({ centerLat: lat, centerLon: lon, spanLatDeg: span, spanLonDeg: span * 1.6,
    latMin: lat - span / 2, latMax: lat + span / 2, lonMin: lon - span * 0.8 });
const opts = { activateSpanDeg: ACTIVATE_SPAN_DEG, maxTilesAcross: MAX_TILES_ACROSS, maxLevel: HLS_MAX_LEVEL };
let p = planInset(fp(39.7, -105.2, 0.25), opts);
ok(p && p.z >= 9, `at the switch-on span the window is level ≥ 9 (122 m/px, 2× VIIRS): z=${p?.z}`);
ok(p.nCols <= 2 && p.nRows <= 2, 'at most 2×2 tiles');
p = planInset(fp(39.7, -105.2, 0.15), opts);
ok(p.z >= 10, `closer in, level ≥ 10 (61 m/px): z=${p.z}`);
ok(planInset(fp(39.7, -105.2, 0.5), opts) === null, 'wider than the activation span: no window');
p = planInset(fp(39.7, -105.2, 0.04), opts);
ok(p.z === HLS_MAX_LEVEL, 'never finer than HLS level 11 (31.25 m)');
const t = tileAt(p, 39.7, -105.2);
const span = 288 / 2 ** p.z;
ok(90 - t.row * span >= 39.7 && 90 - (t.row + 1) * span < 39.7, 'tileAt row holds the point');
ok(-180 + t.col * span <= -105.2 && -180 + (t.col + 1) * span > -105.2, 'tileAt col holds the point');
ok(t.row >= p.rowMin && t.row < p.rowMin + p.nRows, 'the centre tile is inside the window');
// the measured Front Range tile at level 10
const p10 = { z: 10 };
const t10 = tileAt(p10, 39.7, -105.1);
ok(t10.row === 178 && t10.col === 266, 'level-10 tile over the Front Range is 178/266 (the one probed live)');
// antimeridian wraps
ok(tileAt({ z: 10 }, 0, 179.99).col === 1279 && tileAt({ z: 10 }, 0, -180).col === 0, 'columns wrap');

ok(describeLooks([{ date: '2026-12-16', sensor: 'Sentinel-2' }, { date: '2026-12-02', sensor: 'Landsat' }])
   === 'median of 2 looks · 2026-12-02 – 2026-12-16 · Sentinel-2 + Landsat (HLS)', 'readout text');

console.log(`hls-composite: ${n} checks passed`);
