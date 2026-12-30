#!/usr/bin/env node
/**
 * earth-sea-night.mjs — EarthView's sea, city lights and Moon (EARTHVIEW_VISUALS_PLAN.md Step 4):
 * js/moonlight.js, js/night-lights.js, the glint's colour, lift and ripple in
 * js/earth-surface-light.js, and the two baked maps' record.
 * The pixels are tests/earth-sea-night.spec.js. Run: node tests/earth-sea-night.mjs
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as M from '../js/moonlight.js';
import * as N from '../js/night-lights.js';
import { SURFACE_LIGHT as S, EARTH_LIGHT_GLSL, glintLift, glintTint, seaAir, lampColour, coxMunkVariance } from '../js/earth-surface-light.js';
import { sunGeiWithDistance } from '../js/geomag/geospace.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url));
let n = 0; const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

{ // The Moon: phase and place at published instants (USNO: full 2026-12-24 01:28 UT, new 2027-01-07 20:24, last quarter 2026-12-30 18:59).
    const at = (t) => M.moonAt(new Date(t)), full = at('2026-12-24T01:28Z'), nw = at('2027-01-07T20:24Z'), half = at('2026-12-30T18:59Z');
    assert.ok(full.alphaDeg < 6 && nw.alphaDeg > 174 && Math.abs(half.alphaDeg - 90) < 2, `phase angles ${full.alphaDeg} ${half.alphaDeg} ${nw.alphaDeg}`);
    const s = sunGeiWithDistance(new Date('2026-12-24T01:28Z')).u;
    assert.ok(full.u[0] * s[0] + full.u[1] * s[1] + full.u[2] * s[2] < -0.99, 'a full Moon stands opposite the Sun');
    assert.ok(Math.abs(half.lit - 0.5) < 0.02);
    // Half a disc is NOT half the light: about a tenth.
    assert.ok(half.light > 0.06 && half.light < 0.13, `a quarter Moon gives ${half.light}`);
    assert.ok(half.level / full.level > 0.2 && half.level / full.level < 0.4);
    assert.ok(nw.level < 0.03 * full.level, 'a new Moon gives almost nothing');
    // CONTROL: light in proportion to the lit disc would make the quarter Moon five times too bright.
    assert.ok(half.lit / half.light > 4);
    let last = 1e9; for (let a = 0; a <= 180; a += 5) { const v = M.relativeLight(a, 384400); assert.ok(v <= last + 1e-12 && v >= 0); last = v; }
    assert.ok(M.relativeLight(0, 356500) > M.relativeLight(0, 406700) * 1.25, 'nearer is brighter');
    ok(`the Moon: full ${full.level.toFixed(3)}, quarter ${half.level.toFixed(3)}, new ${nw.level.toFixed(4)}`);
}

{ // Lamps on real pixels, against the baker's own answer.
    const fx = JSON.parse(read('tests/fixtures/earth-maps/black-marble.json')), rgb = Buffer.from(fx.rgb, 'base64'), want = Buffer.from(fx.lamp, 'base64');
    const rgba = new Uint8Array(fx.w * fx.h * 4); for (let i = 0; i < fx.w * fx.h; i++) rgba.set([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 255], i * 4);
    const got = N.lampPlane(rgba); let worst = 0; for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - want[i]));
    assert.ok(worst <= 1, `off by ${worst} counts`);
    const bright = got.reduce((s, v) => s + (v > 200), 0), dark = got.reduce((s, v) => s + (v === 0), 0);
    assert.ok(bright > 60 && dark > 300, `${bright} bright, ${dark} dark of ${got.length}`);
    // CONTROL: read as plain brightness, the moonlit ground (snow on the Alps most of all) would shine.
    assert.equal(N.lampByte(N.lampLight(43, 51, 85)), 0, 'moonlit snow is not a lamp');
    assert.ok(43 / 255 > 0.15);
    assert.equal(N.lampByte(N.lampLight(255, 255, 255)), 255);
    assert.ok(Math.abs(N.lampFromByte(N.lampByte(0.25)) - 0.25) < 0.005);
    const c0 = lampColour(0.35), c1 = lampColour(1);
    assert.ok(c0[2] / c0[0] < 0.27 && c1[2] / c1[0] > 0.5, 'towns are orange, a city core nearly white');
    ok('city lights: the page reads a tile as the baker does; moonlit ground is dark');
}

{ // The glint.
    assert.ok(glintTint[0] > glintTint[1] && glintTint[1] > glintTint[2] && Math.abs(lum(glintTint) - 1) < 1e-9, 'warm, and no brighter for it');
    assert.equal(glintLift(1), S.glintCore); assert.ok(glintLift(0.1) < 1.03, 'the skirt is the published law');
    assert.ok(seaAir[2] > seaAir[1] && seaAir[1] > seaAir[0] && seaAir[2] < 0.05);
    const f = (x) => x.toFixed(6), v3 = (a) => `vec3(${a.map(f).join(', ')})`;
    for (const [k, v] of [['EL_GLINT_TINT', v3(glintTint)], ['EL_SEA_AIR', v3(seaAir)], ['EL_RIPPLE_F', v3(S.rippleKm.map((k) => 6371 / k))]]) assert.match(EARTH_LIGHT_GLSL, new RegExp(`${k}\\s*= ${v.replace(/[().]/g, '\\$&')}`), k);
    // The lift, run from the shader's own text.
    const body = EARTH_LIGHT_GLSL.match(/float elGlintLift\(float NdH, float s2\) \{([\s\S]*?)\n\}/)[1].replace(/float /g, 'let ').replace(/\b(max|exp)\(/g, 'Math.$1(').replace('EL_GLINT_CORE', String(S.glintCore));
    const g = new Function('NdH', 's2', body);
    for (const w of [2, 7, 15]) for (const c of [1, 0.99, 0.95, 0.85]) { const s2 = coxMunkVariance(w); assert.ok(Math.abs(g(c, s2) - glintLift(Math.exp(-(1 - c * c) / (c * c * s2)))) < 1e-9); }
    ok('the glint: warm, lifted in the middle only, one law in both languages');
}

{ // The ripple has zero mean and unit strength before EL_RIPPLE: the pattern moves no average.
    const [, a, b, c, k] = EARTH_LIGHT_GLSL.match(/float v = a \* ([\d.]+)[\s\S]*?\+ 7\.3\) \* ([\d.]+)[\s\S]*?\+ 3\.1\) \* ([\d.]+)[\s\S]*?exp\(EL_RIPPLE \* v \* ([\d.]+)\)/).map(Number);
    const fr = (x) => x - Math.floor(x), F = S.rippleKm.map((q) => 6371 / q);
    const hash = (x, y, z) => { x = fr(x * 0.1031); y = fr(y * 0.1030); z = fr(z * 0.0973); const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33); return fr((x + d + y + d) * (z + d)); };
    const noise = (...p) => { const i = p.map(Math.floor), w = p.map((v) => { const f = fr(v); return f * f * (3 - 2 * f); }); let s = 0; for (let q = 0; q < 8; q++) { const o = [q & 1, (q >> 1) & 1, q >> 2]; s += o.reduce((m, e, j) => m * (e ? w[j] : 1 - w[j]), 1) * hash(i[0] + o[0], i[1] + o[1], i[2] + o[2]); } return s - 0.5; };
    let m = 0, q = 0; const T = 60000;
    for (let i = 0; i < T; i++) { const z = 1 - 2 * (i + 0.5) / T, r = Math.sqrt(1 - z * z), t = i * 2.399963; const x = r * Math.cos(t), y = r * Math.sin(t);
        const A = noise(x * F[0], y * F[0], z * F[0]), B = noise(z * F[0] + 5.7, x * F[0] + 5.7, y * F[0] + 5.7), X = x + A * 0.05, Y = y + B * 0.05, Z = z + (A - B) * 0.05;
        const v = k * (A * a + noise(Z * F[1] + 7.3, X * F[1] + 7.3, Y * F[1] + 7.3) * b + noise(Y * F[2] + 3.1, Z * F[2] + 3.1, X * F[2] + 3.1) * c); m += v; q += v * v; }
    assert.ok(Math.abs(m / T) < 0.03 && Math.abs(Math.sqrt(q / T) - 1) < 0.05, `mean ${m / T}, rms ${Math.sqrt(q / T)}`);
    ok('the ripple: zero mean, its strength is the one number');
}

{ // The baked maps are the ones on record, and the sea's colour is a sea's.
    const j = JSON.parse(read('assets/earth/earthview-maps.json'));
    for (const [k, h] of Object.entries(j.sha256)) assert.equal(createHash('sha256').update(read(`assets/earth/${k}`)).digest('hex'), h, k);
    const [r, g, b] = j.sea.gyre_reflectance;
    assert.ok(b > 0.02 && b < 0.05 && g < 0.012 && r < 0.006, `the clearest water on Earth reads ${[r, g, b]}`);
    assert.ok(j.sea.days >= 50 && j.sea.looks_median > 40);
    // CONTROL: the drawn depth chart it replaces shows the same place at display (12, 34, 75).
    const dec = (x) => ((x / 255 + 0.055) / 1.055) ** 2.4; assert.ok(dec(75) > 2 * b, 'the depth chart is twice as blue');
    const py = String(read('scripts/build-earthview-maps.py'));
    assert.equal(Number(py.match(/^GROUND_BLUE = ([\d.]+)/m)[1]), N.NIGHT_LIGHTS.groundBlue);
    assert.equal(Number(py.match(/^GROUND_FLOOR = ([\d.]+)/m)[1]), N.NIGHT_LIGHTS.groundFloor);
    assert.match(String(read('earth.html')), new RegExp(`data-l="lyr-lights" title="[^"]*${N.NIGHT_LIGHTS.year}`), 'the page says which year the lights are');
    ok('the baked maps match their record');
}
console.log(`\nearth-sea-night: ${n} groups passed`);
