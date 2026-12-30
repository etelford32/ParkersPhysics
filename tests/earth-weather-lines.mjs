#!/usr/bin/env node
/**
 * earth-weather-lines.mjs — the pure halves of EarthView's weather layers (EARTHVIEW_VISUALS_PLAN.md Step 6):
 * pressure lines (js/pressure-lines.js), the rain scale (js/rain-scale.js), the wind trails' spread
 * (js/wind-gpu.js) and the aurora's heights (js/aurora-volume.js). Each has a control that must fail.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as P from '../js/pressure-lines.js';
import { _internals as OLD } from '../js/isobar-contour.js';
import * as R from '../js/rain-scale.js';
import { IMERG_MMH } from '../js/ir-palette-data.js';
import { sceneColorSoft, sceneColorFor, acesFilmic, srgbEncode } from '../js/earth-rain-model.js';
import { coverage, trailCount, DENSITY } from '../js/wind-gpu.js';
import * as A from '../js/aurora-volume.js';

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m ?? ''} ${a} vs ${b}`);
const D = Math.PI / 180, kmBetween = (a, b) => 6371 * Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
/** 1012 hPa plus bumps { lat, lon, hPa, km } that are round on the ground. */
const field = (bumps, deg = 0.5, base = 1012) => {
    const ni = 360 / deg, nj = 180 / deg + 1, p = new Float32Array(ni * nj), C = bumps.map((b) => P.dir(b.lat, b.lon));
    for (let r = 0; r < nj; r++) for (let c = 0; c < ni; c++) { const q = P.dir(90 - r * deg, c * deg); let v = base; bumps.forEach((b, i) => { const d = kmBetween(q, C[i]) / b.km; v += b.hPa * Math.exp(-d * d); }); p[r * ni + c] = v; }
    return { p, ni, nj, deg };
};

ok('a line stands where the pressure is its number, and a round low gives round, closed lines', () => {
    const lo = { lat: 50, lon: 179.7, hPa: -40, km: 900 }, g = field([lo]), C = P.dir(lo.lat, lo.lon);
    const L = P.contour(g).filter((l) => l.level < 1012);
    assert.deepEqual(L.map((l) => l.level), [976, 980, 984, 988, 992, 996, 1000, 1004, 1008], 'one line a level');
    for (const l of L) {
        assert.ok(l.closed, `${l.level} is one closed line although the low sits on the date line`);
        const want = 900 * Math.sqrt(-Math.log((1012 - l.level) / 40));
        for (const [la, lo_] of l.pts) near(kmBetween(P.dir(la, lo_), C), want, 12, `${l.level} hPa radius`);
    }
});
ok('a saddle joins the side its middle belongs to; no line is lost or doubled', () => {
    const g = field([{ lat: 40, lon: 20, hPa: 14, km: 700 }, { lat: 40, lon: 40, hPa: 14, km: 700 }, { lat: 52, lon: 30, hPa: -14, km: 700 }, { lat: 28, lon: 30, hPa: -14, km: 700 }], 1), L = P.contour(g);
    for (const l of L) if (!l.closed) assert.fail(`${l.level} is broken`);
    const n = (lv) => L.filter((l) => l.level === lv).length;
    assert.ok(n(1020) >= 1 && n(1020) <= 2 && n(1004) >= 1);
});
ok('the smoothing is the same distance everywhere: a low at 75° N is blurred like one at the equator', () => {
    const depth = (lat, f) => { const g = field([{ lat, lon: 30, hPa: -20, km: 220 }]), s = f(g); return 1012 - s.p[Math.round((90 - lat) / 0.5) * 720 + 60]; };
    const a = depth(0, (g) => P.smooth(g)), b = depth(75, (g) => P.smooth(g)); near(a, b, 0.35, 'depth left');
    assert.ok(a > 12 && a < 19);
    // Its own spread is SMOOTH_KM: a Gaussian of w km becomes one of √(w² + 2σ²).
    near(a, 20 * 220 ** 2 / (220 ** 2 + 2 * P.SMOOTH_KM ** 2), 1.0, 'σ');
    // Control: the old blur is so many CELLS, so on a parallel at 75° it is a quarter as wide as at the equator.
    const cells = (lat) => { const g = field([{ lat, lon: 30, hPa: -20, km: 220 }], 1), W = 360, H = 180, old = new Float32Array(W * H); for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) old[r * W + c] = g.p[(180 - r) * W + ((c + 180) % 360)]; return 1012 - OLD.boxBlur(old, 3)[(90 + lat) * W + 210]; };
    assert.ok(Math.abs(cells(0) - cells(75)) > 1.5, `${cells(0)} vs ${cells(75)}`);
    const flat = P.smooth({ p: new Float32Array(720 * 361).fill(1013), ni: 720, nj: 361, deg: 0.5 }); assert.ok(flat.p.every((v) => Math.abs(v - 1013) < 1e-2));
});
ok('one mark a system: two dips in one trough are one low; a shallow low of 1008 is still a low', () => {
    const twin = [{ lat: 55, lon: -33, hPa: -30, km: 800 }, { lat: 55, lon: -12, hPa: -27, km: 800 }];
    const s = P.systems(P.smooth(field([...twin, { lat: -30, lon: 100, hPa: -4.5, km: 700 }, { lat: 40, lon: 100, hPa: 25, km: 1500 }])));
    assert.equal(s.filter((x) => x.type === 'L').length, 2, JSON.stringify(s)); assert.equal(s.filter((x) => x.type === 'H').length, 1);
    const weak = s.find((x) => x.lat < 0); near(weak.hPa, 1008, 0.8); near(weak.lat, -30, 1.1); near(weak.lon, 100, 1.1);
    // Control: the old rule marks both dips of the trough and has no low above 1006 hPa.
    const g = field([...twin, { lat: -30, lon: 100, hPa: -4.5, km: 700 }], 1), o = new Float32Array(360 * 180); for (let r = 0; r < 180; r++) for (let c = 0; c < 360; c++) o[r * 360 + c] = g.p[(180 - r) * 360 + ((c + 180) % 360)];
    const old = OLD.findExtrema(OLD.boxBlur(o, 3)).filter((e) => e.type === 'L');
    assert.ok(old.filter((e) => e.y > 100).length === 2 && !old.some((e) => e.y < 90), JSON.stringify(old));
});
ok('labels: on their own line, along it, apart from each other and clear of the marks', () => {
    const r = P.computePressureLines(field([{ lat: 50, lon: -20, hPa: -45, km: 1500 }, { lat: 30, lon: 60, hPa: 25, km: 1800 }, { lat: -55, lon: 100, hPa: -50, km: 1600 }]));
    assert.ok(r.labels.length > 60); const marks = r.systems.map((s) => P.dir(s.lat, s.lon));
    for (let i = 0; i < r.labels.length; i++) {
        const a = r.labels[i]; near(a.pos[0] * a.tan[0] + a.pos[1] * a.tan[1] + a.pos[2] * a.tan[2], 0, 0.03, 'the line runs along the ground');
        for (let j = 0; j < i; j++) assert.ok(kmBetween(a.pos, r.labels[j].pos) >= P.LABEL_TIERS_KM[Math.max(a.tier, r.labels[j].tier)] * 0.299, 'too close');
        for (const m of marks) assert.ok(kmBetween(a.pos, m) > 120, 'on top of an H or L');
    }
    // The line is told how far its nearest label is: zero there, and never negative.
    for (let t = 0; t < 4; t++) if (r.labels.some((l) => l.tier === t)) { let m = 1e9; for (let k = t; k < r.gap.length; k += 4) m = Math.min(m, r.gap[k]); assert.equal(m, 0); }
    for (let i = 0; i < r.pos.length; i += 3) near(Math.hypot(r.pos[i], r.pos[i + 1], r.pos[i + 2]), 1, 1e-5);
});
ok('the page’s own 5° frame can still be drawn: row order and longitude', () => {
    const buf = new Float32Array(360 * 180 * 4); for (let j = 0; j < 180; j++) for (let i = 0; i < 360; i++) buf[(j * 360 + i) * 4 + 1] = (1000 + (j > 170 ? 20 : 0) + (i === 190 ? 5 : 0) - 850) / 210;
    const g = P.gridFromBuffer(buf); near(g.p[0], 1020, 0.01, 'north first'); near(g.p[100 * 360 + 10], 1005, 0.01, 'column 10 is 10° E'); near(g.p[180 * 360 + 200], 1000, 0.01);
});

ok('rain: every colour NASA paints is read back as its own rate, rain and snow', () => {
    assert.equal(IMERG_MMH.length / 4, 220);
    for (let o = 0; o < IMERG_MMH.length; o += 4) near(R.imergMmh(IMERG_MMH[o], IMERG_MMH[o + 1], IMERG_MMH[o + 2]), IMERG_MMH[o + 3], 1e-4);
    assert.equal(R.imergMmh(191, 191, 191, 0), 0); assert.ok(Number.isNaN(R.imergMmh(12, 200, 240)));
});
ok('rain: a picture → codes → rates, and a blank one is "not published", not "dry everywhere"', () => {
    const w = 64, h = 32, px = new Uint8ClampedArray(w * h * 4), o = 4 * 60, put = (x, y) => px.set([IMERG_MMH[o], IMERG_MMH[o + 1], IMERG_MMH[o + 2], 255], (y * w + x) * 4);
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) put(x, y);
    const d = R.decodeImerg(px); near(d.wet, 64 / 2048, 1e-9); assert.ok(R.usable(d));
    const f = { code: d.code, w, h }; near(R.sampleCode(f, 80, -170) / IMERG_MMH[o + 3], 1, 0.03); assert.equal(R.sampleCode(f, -80, -170), 0, 'rows run north to south'); assert.equal(R.sampleCode(f, 80, 170), 0);
    assert.ok(!R.usable(R.decodeImerg(new Uint8ClampedArray(w * h * 4))));
    const junk = new Uint8ClampedArray(w * h * 4).fill(200); assert.ok(!R.usable(R.decodeImerg(junk)), 'an error page is not rain');
});
ok('rain: which half-hour is asked for; nobody has seen the future', () => {
    const now = Date.UTC(2026, 11, 29, 16, 10), H = 3_600_000, T = R.imergTimes(now, now);
    assert.equal(T.length, 12); assert.equal(new Date(T[0]).toISOString(), '2026-12-29T11:30:00.000Z'); assert.equal(T[0] - T[1], 30 * 60_000);
    assert.ok(T.includes(Date.UTC(2026, 11, 29, 10, 30)), 'the frame that was newest at that minute');
    assert.deepEqual(R.imergTimes(now + 5 * H, now), []);
    assert.deepEqual(R.imergTimes(now - 48 * H, now).map((t) => new Date(t).toISOString().slice(0, 16)), ['2026-12-27T16:00']);
});
ok('rain: one scale, each doubling the same step, and every colour can be drawn', () => {
    near(R.rainPos(0.4) - R.rainPos(0.2), R.rainPos(16) - R.rainPos(8), 1e-12); near(R.rainAt(R.rainPos(3.3)), 3.3, 1e-9); assert.equal(R.rainColor(0.05)[3], 0);
    let last = -1; for (let i = 0; i < 256; i++) { const a = R.rainColor(R.rainAt(i / 255))[3]; assert.ok(a >= last - 1e-12); last = a; }
    const drawn = (f, c) => Math.max(...acesFilmic(f(c, 1.15), 1.15).map(srgbEncode).map((v, k) => Math.abs(v - c[k])));
    for (let i = 0; i < 256; i++) assert.ok(drawn(sceneColorSoft, R.rainColor(R.rainAt(i / 255)).slice(0, 3).map((v) => v / 255)) < 0.09);
    assert.ok(drawn(sceneColorFor, [198, 28, 74].map((v) => v / 255)) > 0.5, 'control: the plain solver draws this red as black');
});

ok('wind: as many trails as there is globe in view', () => {
    // A camera at distance d looking at the centre of a unit globe, 40° lens, square picture.
    const inv = (d, fov = 40) => { const t = Math.tan(fov * D / 2), n = 0.01, f = 100; // rows of (P·V)⁻¹ for V = translate(0,0,−d)
        return [t, 0, 0, 0, 0, t, 0, 0, 0, 0, 0, (n - f) / (2 * f * n), 0, 0, -1, (f + n) / (2 * f * n)].map((v, i) => v + (i === 11 ? 0 : 0)).map((v, i, a) => (i === 14 ? -1 + d * a[15] : i === 10 ? d * a[11] : v)); };
    const share = (d) => coverage(inv(d), [0, 0, d], 1, 200, 200);
    for (const d of [3, 5, 8]) { const r = Math.tan(Math.asin(1 / d)) / Math.tan(20 * D); near(share(d), Math.PI * r * r / 4, 0.01, `from ${d} radii`); }
    near(share(1.05), 1, 1e-9, 'close in it fills the view');
    assert.equal(trailCount(1, 1000, 1000, 1e6), Math.round(1000 * DENSITY)); assert.equal(trailCount(1, 9000, 9000, 16384), 16384);
    // The density is the point: trails ÷ pixels of globe is one number at every distance.
    for (const d of [1.05, 3, 8]) near(trailCount(share(d), 1200, 1200, 1e6) / (share(d) * 1440), DENSITY, 0.02);
});

ok('aurora: the folds do not change how bright a place is; the heights are the colours’', () => {
    for (const phase of [0, 0.37]) { let s = 0; for (let i = 0; i < 20000; i++) s += A.sheet(i / 20000 + phase); near(s / 20000, 1, 1e-4); }
    const [g, r, f] = A.columns(); assert.ok(g > 30 && r > 60 && f > 5);
    const peak = (k) => { let b = 0, at = 0; for (let z = 90; z < 330; z += 0.5) { const v = A.emissionAt(z)[k]; if (v > b) { b = v; at = z; } } return at; };
    near(peak(0), 110, 1); near(peak(1), 235, 1); near(peak(2), 99, 1);
    // The shader is written from the same numbers.
    const src = A.AURORA_VOLUME_FRAG(24);
    for (const v of [1 / g, A.AURORA.red.share / r, A.AURORA.foot.share / f]) assert.ok(src.includes(String(+v.toFixed(6))), v);
    assert.ok(!/`/.test(readFileSync(new URL('../js/aurora-volume.js', import.meta.url), 'utf8').split('AURORA_VOLUME_FRAG = (steps) => /* glsl */`')[1].split('}`;')[0]), 'no backtick inside the shader');
});
console.log(`\n${passed} passed`);
