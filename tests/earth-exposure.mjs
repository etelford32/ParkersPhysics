// tests/earth-exposure.mjs — EarthView's eye adaptation (plan 4.5).
// node tests/earth-exposure.mjs
import assert from 'node:assert/strict';
import {
    EXPOSURE, groundIlluminance, referenceIlluminance, targetGain, cameraTarget, adaptGain, appliedExposure,
} from '../js/earth-exposure.js';
import { EARTH_SKY, sunTransmittance, skyIrradiance } from '../js/earth-sky.js';
import { SURFACE_LIGHT } from '../js/earth-surface-light.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓', name); };
const R = EARTH_SKY.R;
const sunAt = (deg) => { const m = Math.sin(deg * Math.PI / 180); return [Math.sqrt(1 - m * m), 0, m]; };
const Y = [0.2126, 0.7152, 0.0722];
const lum = (c) => Y[0] * c[0] + Y[1] * c[1] + Y[2] * c[2];

console.log('earth-exposure');

ok('the zenith Sun at sea level is the surface model\'s unit beam + its skylight + its night floor', () => {
    const E = groundIlluminance([0, 0, R], [0, 0, 1]);
    // the sky model's own beam (not a second transmittance) — ≈ 1 at the zenith by its construction
    const T = lum(sunTransmittance([0, 0, R], [0, 0, 1]));
    assert.ok(Math.abs(T - 1) < 1e-3, `zenith beam ${T}`);
    const want = T + lum(skyIrradiance(1)) + SURFACE_LIGHT.nightFloor;
    assert.ok(Math.abs(E - want) < 1e-12, `${E} vs ${want}`);
});

ok('daylight is untouched: gain exactly 1 with the Sun at or above the reference', () => {
    for (const el of [30, 45, 60, 89]) for (const h of [0, 0.3, 2, 20]) {
        assert.equal(cameraTarget([0, 0, R + h], sunAt(el)).gain, 1, `el ${el} h ${h}`);
    }
    assert.equal(targetGain(referenceIlluminance()), 1);
});

ok('the gain only rises as the Sun sinks, and stops at maxGain', () => {
    let prev = 1;
    for (let el = 60; el >= -30; el -= 0.5) {
        const g = cameraTarget([0, 0, R + 1], sunAt(el)).gain;
        assert.ok(g >= prev - 1e-12, `el ${el}: ${g} < ${prev}`);
        assert.ok(g >= 1 && g <= EXPOSURE.maxGain);
        prev = g;
    }
    assert.equal(cameraTarget([0, 0, R + 1], sunAt(-18)).gain, EXPOSURE.maxGain);
});

ok('partial adaptation: the gain is (E_ref/E)^gamma between the limits', () => {
    const E = referenceIlluminance() / 4;
    assert.ok(Math.abs(targetGain(E) - Math.pow(4, EXPOSURE.gamma)) < 1e-12);
});

ok('a camera above the ground keeps the Sun after it has set below (Earth\'s shadow is the sky model\'s)', () => {
    const el = -1.5;
    const ground = cameraTarget([0, 0, R + 0.01], sunAt(el)).E;
    const high = cameraTarget([0, 0, R + 40], sunAt(el)).E;
    assert.ok(high > 3 * ground, `${high} vs ${ground}`);
});

ok('NO VIEW DIRECTION: the target depends on (position, Sun) only, and is rotation-invariant', () => {
    assert.equal(cameraTarget.length, 2);
    const p = [1200, -800, 0], L0 = sunAt(7);
    p[2] = Math.sqrt((R + 3) ** 2 - p[0] ** 2 - p[1] ** 2);
    // the same geometry with the Sun placed at the same zenith angle about p's own vertical
    const up = p.map((v) => v / Math.hypot(...p));
    const mu = Math.sin(7 * Math.PI / 180);
    const ex = [up[1], -up[0], 0].map((v, _, a) => v / Math.hypot(...a));
    const L = up.map((u, i) => mu * u + Math.sqrt(1 - mu * mu) * ex[i]);
    const a = cameraTarget(p, L), b = cameraTarget([0, 0, R + 3], L0);
    assert.ok(Math.abs(a.E - b.E) < 1e-9 && Math.abs(a.gain - b.gain) < 1e-9, `${a.gain} vs ${b.gain}`);
});

ok('orbit is untouched: weight 0 above 100 km returns the base exposure EXACTLY', () => {
    const t = cameraTarget([0, 0, R + 400], sunAt(-10));
    assert.equal(t.weight, 0);
    assert.ok(Object.is(appliedExposure(1.15, t.gain, t.weight), 1.15));
    const low = cameraTarget([0, 0, R + 2], sunAt(-10));
    assert.equal(low.weight, 1);
    assert.ok(Math.abs(appliedExposure(1.15, low.gain, 1) - 1.15 * low.gain) < 1e-12);
});

ok('adaptation is an exact exponential in log gain (two half steps = one step), asymmetric, settles', () => {
    for (const [a, b] of [[1, 4], [4, 1]]) {
        const one = adaptGain(a, b, 0.8);
        const two = adaptGain(adaptGain(a, b, 0.4), b, 0.4);
        assert.ok(Math.abs(one - two) < 1e-12);
        assert.ok(Math.abs(adaptGain(a, b, 60) - b) < 1e-6);
    }
    assert.equal(adaptGain(2, 3, 0), 2);
    // closing (brighter scene) is faster than opening
    const open = Math.log(adaptGain(1, 4, 1)) / Math.log(4);
    const close = Math.log(4 / adaptGain(4, 1, 1)) / Math.log(4);
    assert.ok(close > open, `${close} vs ${open}`);
    // a fixed dt sequence is frame-rate independent: 60 × 1/60 s ≡ 4 × 1/4 s
    let g60 = 1, g4 = 1;
    for (let i = 0; i < 60; i++) g60 = adaptGain(g60, 4, 1 / 60);
    for (let i = 0; i < 4; i++) g4 = adaptGain(g4, 4, 1 / 4);
    assert.ok(Math.abs(g60 - g4) < 1e-12);
});

for (const el of [30, 15, 5, 2, -6]) {
    console.log(`MEASURE exposure_gain_el${el < 0 ? 'm' + -el : el} ${cameraTarget([0, 0, R + 2], sunAt(el)).gain.toFixed(3)}`);
}
console.log(`\n${n} passed`);
