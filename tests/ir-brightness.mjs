/**
 * tests/ir-brightness.mjs — js/ir-brightness.js, on REAL frames.
 *
 * tests/fixtures/ir-clouds/goes-east-*.png are GIBS' own pictures of
 * 60°S–60°N, 135–15°W at 2026-12-27 17:00 UT, 0.5° a pixel: band 13 infrared
 * and GeoColor, two different instruments' channels of the same instant.
 * gibs-layers.json is the layer list from GIBS' capabilities that day.
 * Never hand-edit any of them.
 *
 * Negative controls: the old brightness decode, the mirrored picture, the
 * colour rounded before the lookup, a reference with no ground temperature.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePng } from './helpers/cloud-source.mjs';
import { ABI_IR, VIIRS_IR } from '../js/ir-palette-data.js';
import * as I from '../js/ir-brightness.js';
import { MosaicAccumulator } from '../js/cloud-mosaic-core.js';
import { REQUESTED_LAYERS } from '../js/cloud-imagery.js';
import { solarPosition } from '../js/sun-altitude.js';
import { DOCK, dockLayout } from '../js/ev-left-dock.js';

let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('  ✓', name); };
const dir = new URL('./fixtures/ir-clouds/', import.meta.url);
const png = (f) => decodePng(readFileSync(new URL(f, dir)));

const N = 240, NOW = Date.parse('2026-12-27T17:00:00Z');
const ir = png('goes-east-band13.png').data, vis = png('goes-east-geocolor.png').data;
const lat = (j) => 60 - (j + 0.5) * 0.5, lon = (i) => -135 + (i + 0.5) * 0.5;
const lum = (d, o) => (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255;
const K = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0, k = 300; i < N; i++) {
    const o = (j * N + i) * 4;
    K[j * N + i] = k = I.brightnessTempK('abi', ir[o], ir[o + 1], ir[o + 2], k);
}
const ref = I.clearSkyGrid((v) => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) v(lat(j), lon(i), K[j * N + i]); }, { whenMs: NOW });
const cloud = (j, i) => I.cloudinessFromContrast(I.clearSkyAt(ref, lat(j), lon(i)), K[j * N + i]);
/** The decode until 2026-12-27: brightness, cold = bright. */
const oldCloud = (j, i) => Math.min(1, Math.max(0, (lum(ir, (j * N + i) * 4) - 0.30) / 0.52));

ok('every layer the page asks for exists on GIBS; the old suffixed ids do not', () => {
    const list = new Set(JSON.parse(readFileSync(new URL('gibs-layers.json', dir))).layers);
    const asked = REQUESTED_LAYERS;
    assert.ok(asked.length >= 9, `found ${asked.length} ids`);
    for (const id of asked) assert.ok(list.has(id), `${id} is not a GIBS layer`);
    assert.ok(!list.has('GOES-East_ABI_Band13_Clean_Infrared_Brightness_Temperature'));
});

ok('every colour of both NASA tables comes back as its own temperature', () => {
    for (const [name, t] of [['abi', ABI_IR], ['viirs', VIIRS_IR]]) {
        for (let o = 0; o < t.length; o += 4) {
            const [r, g, b, k] = t.subarray(o, o + 4);
            const inCore = name === 'abi' && k < 212;
            const got = I.brightnessTempK(name, r, g, b, inCore ? k - 1 : 300);
            // 7 bits a channel: neighbours in the table are ≤ 1.4 K apart.
            if (!(inCore && r === g && g === b)) assert.ok(Math.abs(got - k) <= 1.4, `${name} ${r},${g},${b}: ${got} for ${k}`);
        }
    }
});

ok('grey is warm ground, except inside a storm core', () => {
    const cold = I.brightnessTempK('abi', 155, 155, 155, 205), warm = I.brightnessTempK('abi', 155, 155, 155, 280);
    assert.ok(cold < 200 && warm > 265, `${cold} / ${warm}`);
    let lone = 0, loneBlind = 0;
    for (let j = 0; j < N; j++) for (let i = 1; i < N - 1; i++) {
        const o = (j * N + i) * 4;
        if (K[j * N + i - 1] < 245 || K[j * N + i + 1] < 245) continue;
        if (K[j * N + i] < 215) lone++;
        if (I.brightnessTempK('abi', ir[o], ir[o + 1], ir[o + 2], 200) < 215) loneBlind++;   // control: always believe the second grey
    }
    assert.ok(lone <= 5, `${lone} lone cold pixels in warm air`);
    assert.ok(loneBlind > 300, `the control must speckle: ${loneBlind}`);
});

ok('a dropped scan line is mended from its neighbours; a real cell is not touched', () => {
    // goes-east-scan-line.png: rows 598–621 of a real frame; row 609 (16.7° S) carries the fault.
    const { width: w, height: h, data } = png('goes-east-scan-line.png');
    const R = Array.from({ length: h }, (_, j) => I.decodeRow('abi', data, w, j, new Float32Array(w)));
    const jump = (row, j) => { let n = 0; for (let i = 0; i < w; i++) if (Math.abs(row[i] - R[j - 1][i]) > 15 && Math.abs(row[i] - R[j + 1][i]) > 15) n++; return n; };
    const j = 11, fixed = I.mendRow(R[j - 1], R[j], R[j + 1], new Float32Array(w));
    console.log(`      pixels at odds with both rows: ${jump(R[j], j)} → ${jump(fixed, j)}`);
    assert.ok(jump(R[j], j) > 60 && jump(fixed, j) < 12);
    let touched = 0;
    for (let k = 1; k < h - 1; k++) if (k !== j) { const m = I.mendRow(R[k - 1], R[k], R[k + 1], new Float32Array(w)); for (let i = 0; i < w; i++) if (Math.abs(m[i] - R[k][i]) > 0) touched++; }
    assert.ok(touched < 0.01 * w * h, `the other rows of the same storms are left alone (${touched} pinholes filled)`);
    // A cell one row high and 8 pixels long stays.
    const warm = new Float32Array(40).fill(290), cell = warm.slice(); cell.fill(215, 10, 18);
    assert.deepEqual(I.mendRow(warm, cell, warm, new Float32Array(40)), cell);
    // One warm pixel inside solid cloud is filled; one cold pixel over warm sea is kept.
    const cold = new Float32Array(9).fill(220), hole = cold.slice(), sea = new Float32Array(9).fill(292), storm = sea.slice();
    hole[4] = 262; storm[4] = 215;
    assert.equal(I.mendRow(cold, hole, cold, new Float32Array(9))[4], 220);
    assert.equal(I.mendRow(sea, storm, sea, new Float32Array(9))[4], 215);
});

ok('storm tops are cloud (the old decode called many of them clear), and visible light agrees they are bright', () => {
    let n = 0, now = 0, oldClear = 0, bright = 0, all = 0, allN = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        if (solarPosition(new Date(NOW), lat(j), lon(i)).altitudeDeg < 35) continue;
        const L = lum(vis, (j * N + i) * 4); all += L; allN++;
        if (K[j * N + i] > 240) continue;
        n++; now += cloud(j, i); bright += L;
        if (oldCloud(j, i) < 0.35) oldClear++;
    }
    console.log(`      ${n} cold daylit pixels: cloud ${(now / n).toFixed(2)}, old decode clear ${(100 * oldClear / n).toFixed(0)} %, visible ${(bright / n).toFixed(2)} vs ${(all / allN).toFixed(2)} overall`);
    assert.ok(n > 1500 && now / n > 0.65);
    assert.ok(oldClear / n > 0.25, 'the control must fail');
    assert.ok(bright / n > 1.3 * (all / allN));
});

ok('cloud from infrared follows cloud in visible light; the mirrored picture does not', () => {
    const X = [], M = [], Y = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        if (solarPosition(new Date(NOW), lat(j), lon(i)).altitudeDeg < 35) continue;
        X.push(cloud(j, i)); M.push(cloud(j, N - 1 - i)); Y.push(lum(vis, (j * N + i) * 4));
    }
    const corr = (x, y) => {
        const m = (s) => s.reduce((a, b) => a + b, 0) / s.length, mx = m(x), my = m(y);
        let a = 0, b = 0, c = 0;
        for (let i = 0; i < x.length; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; }
        return a / Math.sqrt(b * c);
    };
    const r = corr(X, Y), m = corr(M, Y);
    console.log(`      r ${r.toFixed(3)}, mirrored ${m.toFixed(3)}`);
    assert.ok(r > 0.6 && Math.abs(m) < 0.2);
});

ok('cold ground is not cloud: a −30 °C winter plain at its own temperature reads clear', () => {
    const plain = (cb) => { for (let a = 50; a < 70; a += 0.5) for (let b = 90; b < 120; b += 0.5) cb(a, b, 240); };
    const with2m = I.clearSkyGrid(plain, { surfaceK: () => 243, whenMs: NOW });
    assert.ok(I.cloudinessFromContrast(I.clearSkyAt(with2m, 60, 105), 240) < 0.05);
    assert.equal(with2m.basis, '2m');
    // Control: the same picture judged against ground 40 K warmer is overcast.
    const wrong = I.clearSkyGrid(plain, { surfaceK: () => 283, whenMs: NOW });
    assert.ok(I.cloudinessFromContrast(I.clearSkyAt(wrong, 60, 105), 240) > 0.6);
});

ok('a solid storm does not become its own background', () => {
    const storm = (cb) => { for (let a = -10; a < 10; a += 0.5) for (let b = 100; b < 130; b += 0.5) cb(a, b, 215); };
    const g = I.clearSkyGrid(storm, { surfaceK: () => 300, whenMs: NOW });
    assert.ok(I.cloudinessFromContrast(I.clearSkyAt(g, 0, 115), 215) > 0.75);
});

ok('polar passes: dated by their orbit, the newest dominates, an unfinished one fades in', () => {
    const now = Date.parse('2026-12-27T17:00:00Z');
    assert.equal(I.passTimeMs('2026-12-27', 'day', 0), Date.parse('2026-12-27T13:30:00Z'), '13:30 local at Greenwich');
    assert.equal(I.passTimeMs('2026-12-27', 'night', 15), Date.parse('2026-12-27T00:30:00Z'));
    assert.ok(I.passTimeMs('2026-12-27', 'day', -90) > now, 'not there yet');
    assert.ok(I.passTimeMs('2026-12-27', 'day', -90, now) < now, 'but a live pixel that exists was seen');
    const h = 3_600_000;
    assert.ok(I.lookWeight(now - 2 * h, now) > 15 * I.lookWeight(now - 14 * h, now));
    assert.ok(I.lookWeight(now - 0.05 * h, now) < 0.02 && I.lookWeight(now + h, now) < 1e-5);
});

ok('the mosaic: the newest pass wins, and no-data is not cloud', () => {
    const W = 72, H = 36, acc = new MosaicAccumulator(W, H);
    const flat = (r, g, b, a = 255) => { const d = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) d.set([r, g, b, a], i * 4); return d; };
    const at = (k) => { let best = null; for (let o = 0; o < VIIRS_IR.length; o += 4) if (!best || Math.abs(VIIRS_IR[o + 3] - k) < Math.abs(best[3] - k)) best = VIIRS_IR.subarray(o, o + 4); return best; };
    const [r1, g1, b1] = at(215), [r2, g2, b2] = at(292);
    acc.addRegion(flat(r1, g1, b1), 'viirs', null, 'fill', 0, () => 0.02);   // older: storm
    acc.addRegion(flat(r2, g2, b2), 'viirs', null, 'fill', 0, () => 0.8);    // newer: clear
    acc.addRegion(flat(0, 0, 0, 0), 'viirs', null, 'fill', 0, () => 1);      // newest: nothing seen
    const { data } = acc.finalize(null, { surfaceK: () => 294, whenMs: NOW });
    const o = ((H / 2) * W + W / 2) * 4;
    assert.ok(data[o] < 40, `clear now: ${data[o]}`);
    assert.ok(data[o + 3] > 220, 'and it was seen');
});

ok('at the ice edge the sea\'s own methods come in gradually, not at a line', () => {
    const code = (k) => Math.round((k - 271) * 6) + 1, step = (f) => { let w = 0; for (let k = 271.5; k < 278; k += 1 / 6) w = Math.max(w, f(k + 1 / 6) - f(k)); return w; };
    assert.equal(I.openSea(0), 0); assert.equal(I.openSea(code(272)), 0); assert.equal(I.openSea(code(280)), 1);
    assert.ok(step((k) => I.openSea(code(k))) < 0.15);
    assert.equal(step((k) => (k > 273.7 ? 1 : 0)), 1, 'control: the old switch at one temperature');
    // The same sheet of low cloud, about 12 K colder than the water, over water that warms from east to west:
    // the drawn cloud changes by small steps. With every pixel on one side or the other it jumped.
    const W = 72, H = 36, acc = new MosaicAccumulator(W, H), px = new Uint8Array(W * H * 4), at = (k) => { let b = null; for (let o = 0; o < ABI_IR.length; o += 4) if (!b || Math.abs(ABI_IR[o + 3] - k) < Math.abs(b[3] - k)) b = ABI_IR.subarray(o, o + 4); return b; };
    const [r, g, b] = at(262); for (let o = 0; o < px.length; o += 4) px.set([r, g, b, 255], o);
    acc.addRegion(px, 'ir', 0, 'primary', 0);
    const sea = { w: W, h: H, code: new Uint8Array(W * H).map((_, i) => code(271 + (i % W) * 0.1)) }, { data } = acc.finalize(null, { surfaceK: () => 273, seaTemp: sea, whenMs: NOW });
    const row = (i) => data[((H / 2) * W + i) * 4]; let jump = 0;
    for (let i = 20; i < 50; i++) jump = Math.max(jump, Math.abs(row(i + 1) - row(i)));
    assert.ok(row(48) > row(20) + 40, `the sheet is seen over open sea: ${row(20)} → ${row(48)}`);
    assert.ok(jump < 0.35 * (row(48) - row(20)), `largest step ${jump}`);
});

ok('the left column: nothing is pushed off the stage, the open panels share what is left', () => {
    const f = { h: 42, open: false }, o = { h: 0, open: true };
    const shut = dockLayout([f, f, f, f], 800);
    assert.deepEqual(shut.map((r) => r.top), [0, 1, 2, 3].map((k) => DOCK.top + k * (42 + DOCK.gap)));
    for (const items of [[o, f, f, f, f], [o, o, f, f, f], [f, o, f, o, f]]) {
        const L = dockLayout(items, 800), last = L.at(-1), hLast = items.at(-1).open ? last.max : items.at(-1).h;
        assert.ok(last.top + hLast <= 800 - DOCK.bottom + 1, JSON.stringify(L));
        for (let k = 1; k < L.length; k++) assert.ok(L[k].top >= L[k - 1].top + (items[k - 1].open ? L[k - 1].max : items[k - 1].h));
    }
    // An open panel shorter than its share closes the gap under it.
    assert.equal(dockLayout([o, f], 800, DOCK, [200])[1].top, DOCK.top + 200 + DOCK.gap);
});

console.log(`ir-brightness: ${pass} checks passed`);
