#!/usr/bin/env node
/**
 * cloud-motion.mjs — how the clouds move, measured from two pictures an hour
 * apart, judged by the third hour nobody showed it. Run: node tests/cloud-motion.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePng } from './helpers/cloud-source.mjs';
import { MOTION, motionPicture, trackMotion, motionTexels, SAT_MOTION_GLSL, SAT_ADVECT_ALT_KM } from '../js/cloud-motion.js';

const { w, h, cols, rows } = MOTION, D = Math.PI / 180;
const DIR = new URL('./fixtures/cloud-motion/', import.meta.url), BOX = JSON.parse(readFileSync(new URL('box.json', DIR)));
let n = 0;
const ok = (name, fn) => { const note = fn(); n++; console.log(`  ✓ ${name}${note ? `\n      ${note}` : ''}`); };
console.log('cloud-motion');

const hour = (k) => {                                       // the crop back in its place; 0 = no data elsewhere
    const im = decodePng(readFileSync(new URL(`hour${k}.png`, DIR))), p = new Float32Array(w * h);
    for (let y = 0; y < BOX.h; y++) for (let x = 0; x < BOX.w; x++) p[(BOX.y + y) * w + BOX.x + x] = im.data[(y * BOX.w + x) * 4];
    return p;
};
const field = (F, lat, lon) => {
    const x = ((lon + 180) / 360) * cols - 0.5, y = ((90 - lat) / 180) * rows - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const g = (r, c) => F[Math.min(rows - 1, Math.max(0, r)) * cols + ((c % cols) + cols) % cols];
    return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy;
};
const sample = (p, x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0; let s = 0;
    for (const [dy, dx, g] of [[0, 0, (1 - fx) * (1 - fy)], [0, 1, fx * (1 - fy)], [1, 0, (1 - fx) * fy], [1, 1, fx * fy]]) { const v = p[(y0 + dy) * w + ((x0 + dx) % w + w) % w]; if (!v) return 0; s += g * v; }
    return s;
};
/** The picture carried forward `hrs` with the vectors (times `k`), against what was then seen: RMS difference in picture codes. */
function miss(m, from, seen, hrs, k) {
    let e = 0, c = 0;
    for (let j = BOX.y + 8; j < BOX.y + BOX.h - 8; j += 2) for (let i = BOX.x + 8; i < BOX.x + BOX.w - 8; i += 2) {
        const lat = 90 - ((j + 0.5) * 180) / h, lon = -180 + ((i + 0.5) * 360) / w;
        if (field(m.q, lat, lon) < 0.3) continue;
        const dx = (field(m.u, lat, lon) * 3600 * hrs * k) / (111195 * Math.cos(lat * D)) / (360 / w), dy = (field(m.v, lat, lon) * 3600 * hrs * k) / 111195 / (180 / h);
        const s = sample(from, i - dx, j + dy), o = seen[j * w + i];
        if (s && o) { e += (s - o) ** 2; c++; }
    }
    return { rms: Math.sqrt(e / c), n: c };
}
/** A made-up pattern, moved by (dx, dy) picture pixels. */
const pattern = (dx, dy, noise = 0) => {
    const p = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const x = ((i - dx) / w) * 2 * Math.PI, y = j - dy;
        p[j * w + i] = 120 + 22 * Math.sin(37 * x + y * 0.31) + 18 * Math.cos(61 * x - y * 0.23) + 14 * Math.sin(23 * x + 0.11 * y) * Math.cos(y * 0.4) + noise * Math.sin(i * 12.9898 + j * 78.233);
    }
    return p;
};

ok('a known shift comes back: speed, direction, and the sign of north', () => {
    const m = trackMotion(pattern(0, 0), pattern(2, -1, 3), 3600);       // moved east and north
    const px = (111195 * 360) / w / 3600;
    for (const lat of [0, 40, -40]) for (const lon of [-100, 0, 179]) {
        assert.ok(Math.abs(field(m.u, lat, lon) - 2 * px * Math.cos(lat * D)) < 1.5, `east at ${lat}, ${lon}: ${field(m.u, lat, lon)}`);
        assert.ok(Math.abs(field(m.v, lat, lon) - px) < 1.5, `north at ${lat}, ${lon}: ${field(m.v, lat, lon)}`);
        assert.ok(field(m.q, lat, lon) > 0.9);
    }
});
ok('nothing is claimed where there is nothing to follow', () => {
    const flat = new Float32Array(w * h).fill(90);
    assert.equal(trackMotion(flat, flat, 3600).tracked, 0);
    assert.equal(trackMotion(new Float32Array(w * h), pattern(0, 0), 3600).tracked, 0);
    let s = 1; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const noise = () => Float32Array.from({ length: w * h }, () => 60 + 80 * rnd());
    const t = trackMotion(noise(), noise(), 3600).tracked;
    assert.ok(t < 0.01 * cols * rows, `${t} vectors from two unrelated pictures`);
});
ok('real clouds: carried forward an hour they match the next picture; left alone or carried back they do not', () => {
    const [a, b, c] = [0, 1, 2].map(hour), m = trackMotion(a, b, 3600);
    const moved = miss(m, b, c, 1, 1), still = miss(m, b, c, 1, 0), back = miss(m, b, c, 1, -1);
    assert.ok(moved.n > 8000, `${moved.n}`);
    assert.ok(moved.rms < 0.8 * still.rms, `${moved.rms} against ${still.rms}`);
    assert.ok(back.rms > still.rms, 'control');
    // The Southern Ocean's westerlies.
    let u = 0, k = 0;
    for (let lon = -60; lon < 20; lon += 4) for (const lat of [-45, -50, -55]) { const q = field(m.q, lat, lon); u += q * field(m.u, lat, lon); k += q; }
    assert.ok(u / k > 8 && u / k < 40, `${u / k}`);
    return `off by ${moved.rms.toFixed(1)} codes, ${still.rms.toFixed(1)} if they stood still, ${back.rms.toFixed(1)} the wrong way; ${(u / k).toFixed(0)} m/s eastward at 45–55° S`;
});
ok('a full-size picture is averaged down, holes stay holes', () => {
    const W = 2048, H = 1024, px = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) px.set([i % W < 1024 ? 100 : 0, 0, 255, 255], i * 4);
    const p = motionPicture(px, W, H);
    assert.equal(p[100 * w + 10], 100); assert.equal(p[100 * w + 700], 0);
});
ok('the texture and the shader read back what was measured', () => {
    const m = { cols: 3, rows: 1, u: Float32Array.of(0, 40, -75), v: Float32Array.of(0, -12, 30), q: Float32Array.of(1, 1, 0) }, t = motionTexels(m);
    const src = SAT_MOTION_GLSL.match(/m\.rg \* ([\d.]+) \* 2\.0 - 1\.0\) \* ([\d.]+)/), dec = (c) => ((c / 255) * Number(src[1]) * 2 - 1) * Number(src[2]);
    for (let i = 0; i < 3; i++) { assert.ok(Math.abs(dec(t[i * 4]) - m.u[i]) < 0.4 && Math.abs(dec(t[i * 4 + 1]) - m.v[i]) < 0.4); assert.equal(t[i * 4 + 2], m.q[i] * 255); }
    assert.ok(Math.abs(dec(t[0])) < 1e-5, 'still is still');
    assert.equal(SAT_ADVECT_ALT_KM, 3);
});
console.log(`cloud-motion: ${n} checks passed`);
