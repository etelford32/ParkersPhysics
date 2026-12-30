#!/usr/bin/env node
/**
 * cloud-tone.mjs — how thick a cloud is drawn. Run: node tests/cloud-tone.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePng } from './helpers/cloud-source.mjs';
import { CLOUD_TONE, CLOUD_TONE_GLSL, toneCode, toneReflectance, typicalReflectance, toneAlpha, toneGain } from '../js/cloud-tone.js';
import { reflectanceOf, clearReflectance, discGeometry, visibleFolder } from '../js/vis-cloud.js';

let n = 0;
const ok = (name, fn) => { const note = fn(); n++; console.log(`  ✓ ${name}${note ? `\n      ${note}` : ''}`); };
console.log('cloud-tone');

// Median reflectance beyond clear ground, by kelvin colder than it: GOES-East and
// GOES-West, 2026-12-26 19:00 UTC, Sun and view within ~60° of overhead.
const SEA = [[7.5, 0.22, 0.21], [12.5, 0.31, 0.30], [17.5, 0.25, 0.27], [22.5, 0.27, 0.28], [27.5, 0.35, 0.32], [32.5, 0.41, 0.41], [37.5, 0.47, 0.43], [42.5, 0.50, 0.47], [47.5, 0.52, 0.43],
    [52.5, 0.58, 0.51], [57.5, 0.58, 0.50], [62.5, 0.57, 0.55], [67.5, 0.62, 0.58], [72.5, 0.66, 0.66], [77.5, 0.68, 0.67], [82.5, 0.71, 0.74], [87.5, 0.73, 0.76]];
const LAND = [[7.5, 0.11], [12.5, 0.17], [17.5, 0.23], [22.5, 0.29], [32.5, 0.36], [42.5, 0.41], [52.5, 0.43], [62.5, 0.46], [72.5, 0.57], [82.5, 0.66], [92.5, 0.70]];

ok('the night curve follows what both satellites measured by day; the old law does not', () => {
    const rms = (f) => Math.sqrt(SEA.reduce((s, [d, a, b]) => s + (f(d) - (a + b) / 2) ** 2, 0) / SEA.length);
    const now = rms((d) => typicalReflectance(d, true)), old = rms((d) => 0.55 * (1 - Math.exp(-(d - 2) / 4)) + 0.45 * (1 - Math.exp(-(d - 2) / 25)));
    const land = Math.sqrt(LAND.reduce((s, [d, a]) => s + (typicalReflectance(d) - a) ** 2, 0) / LAND.length);
    assert.ok(now < 0.06, `${now}`); assert.ok(land < 0.08, `${land}`); assert.ok(old > 0.25, `control ${old}`);
    return `off by ${now.toFixed(3)} over sea, ${land.toFixed(3)} over land; cold read as thick was off by ${old.toFixed(2)}`;
});
ok('colder is never thinner, and the ground itself is clear', () => {
    for (const sea of [true, false]) {
        assert.equal(typicalReflectance(0, sea), 0); assert.equal(typicalReflectance(-20, sea), 0);
        for (let d = 0; d < 130; d++) assert.ok(typicalReflectance(d + 1, sea) >= typicalReflectance(d, sea) && typicalReflectance(d, sea) <= 1);
    }
});
ok('the stored value: there and back, and cloud begins at a quarter', () => {
    for (let e = 0; e <= 1.0001; e += 0.01) assert.ok(Math.abs(toneReflectance(toneCode(e)) - Math.min(1, e)) < 1e-9);
    let worst = 0;
    for (let e = 0.02; e < 1; e += 0.003) worst = Math.max(worst, Math.abs(toneReflectance(Math.round(toneCode(e) * 255) / 255) - e));
    assert.ok(worst < 0.006, `${worst}`);
    assert.ok(toneReflectance(0.25) > 0.03 && toneReflectance(0.25) < 0.045);
    return `8 bits cost at most ${worst.toFixed(4)}`;
});
ok('a sheet over ground: what is drawn is the light the satellite measured', () => {
    // radiance = own light + ground seen twice through it = gain·alpha + (1 − alpha)·ground
    for (const e of [0.05, 0.3, 0.6, 0.95]) {
        assert.ok(Math.abs(toneGain(e) * toneAlpha(e) - e) < 1e-12);
        assert.ok(Math.abs(1 - toneAlpha(e) - (1 - e) ** 2) < 1e-12);
    }
    assert.ok(toneGain(0) === 0.5 && toneGain(1) === 1);
});
ok('the shader\'s copy is the same law', () => {
    const js = CLOUD_TONE_GLSL.replace(/\/\/[^\n]*/g, '').replace(/float (\w+)\(float (\w+)\)/g, 'function $1($2)');
    const g = new Function('pow', 'clamp', 'sqrt', 'max', `${js}; return { ctReflectance, ctAlpha, ctGain, ctFromAlpha };`)(Math.pow, (x, a, b) => Math.min(b, Math.max(a, x)), Math.sqrt, Math.max);
    for (let c = 0; c <= 1; c += 0.05) {
        const e = toneReflectance(c);
        assert.ok(Math.abs(g.ctReflectance(c) - e) < 1e-6 && Math.abs(g.ctAlpha(e) - toneAlpha(e)) < 1e-9);
        assert.ok(Math.abs(g.ctGain(e) - CLOUD_TONE.white * toneGain(e)) < 1e-6);
        assert.ok(Math.abs(g.ctFromAlpha(toneAlpha(e)) - e) < 1e-6);
    }
});
ok('real picture, Pacific by day: the drawn thickness follows the brightness the satellite saw', () => {
    const DIR = new URL('./fixtures/vis-clouds/', import.meta.url), b = JSON.parse(readFileSync(new URL('boxes.json', DIR))).pacific;
    const vis = decodePng(readFileSync(new URL('pacific-vis.png', DIR))).data, W = 2048, H = 1024, when = Date.UTC(2026, 11, 26, 19);
    const bounds = { lonMin: -180 + (b.col * 360) / W, latMin: 90 - ((b.row + b.h) * 180) / H, lonSpan: (b.w * 360) / W, latSpan: (b.h * 180) / H };
    const run = (cold) => {                                     // infrared says the same thing everywhere: `cold`
        const ir = new Uint8ClampedArray(b.w * b.h * 4), out = new Uint8ClampedArray(b.w * b.h * 4);
        for (let o = 0; o < ir.length; o += 4) { ir[o] = cold; ir[o + 3] = 255; }
        visibleFolder({ out, W: b.w, H: b.h, ir: { data: ir, w: b.w, h: b.h }, bounds, ground: { w: 2, h: 1, code: new Uint8Array(2) },
            discs: [{ subLon: -75.2, timeMs: when, coding: 'sqrt', rows: (a, z) => vis.subarray(a * b.w * 4, z * b.w * 4) }] }).rows(0, b.h);
        return out;
    };
    const out = run(240), geo = discGeometry(-75.2, when), D = Math.PI / 180;
    let k = 0, near = 0, veil = 0, veils = 0;
    for (let j = 0; j < b.h; j += 3) for (let i = 0; i < b.w; i += 3) {
        const lat = 90 - ((b.row + j + 0.5) * 180) / H, lon = -180 + ((b.col + i + 0.5) * 360) / W, o = (j * b.w + i) * 4, g = geo.at(Math.sin(lat * D), Math.cos(lat * D), lon);
        if (g.cosSun < 0.4 || vis[o + 3] < 128) continue;
        const e = reflectanceOf(vis[o], 'sqrt', g.cosSun) - clearReflectance(0, g.cosSun, g.cosView, g.cosGlint) - 0.02, drawn = toneReflectance(out[o] / 255);
        if (e < 0) { veils++; veil += drawn; } else { k++; near += Math.abs(drawn - Math.min(1, Math.max(CLOUD_TONE.veil, e))) < 0.01; }
    }
    assert.ok(k > 1000 && near / k > 0.98, `${near} of ${k}`);
    assert.ok(veils > 300 && veil / veils < 0.08, `cold but dark: ${veil / veils}`);     // the old rule kept the infrared's 240
    assert.ok(toneReflectance(240 / 255) > 0.8, 'control: what infrared alone said');
    return `${k} pixels as bright as measured; ${veils} cold but dark ones drawn as a veil of ${(veil / veils).toFixed(2)}, not ${toneReflectance(240 / 255).toFixed(2)}`;
});
console.log(`cloud-tone: ${n} checks passed`);
