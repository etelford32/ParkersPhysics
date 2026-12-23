/**
 * tests/earth-canopy-brdf.mjs — forest and snow scattering on the 3D terrain (plan 4.4 slice 2),
 * js/earth-canopy-brdf.js.
 *
 *   node tests/earth-canopy-brdf.mjs
 *
 * Identities, not remembered numbers: the drawn factor is EXACTLY 1 looking straight down; both
 * kernels are RECIPROCAL (Sun and camera can be swapped); LiSparse at the hotspot is the closed
 * form sec²θ − sec θ and RossThick-with-hotspot at nadir is 1/3; a forest is brighter with the
 * Sun behind the camera than looking toward it (the backscatter/forward asymmetry, with the
 * isotropic surface — every weight 0 — as the negative control); and the GLSL is the JS.
 */
import assert from 'node:assert/strict';
import {
    kVol, kGeo, relReflectance, brdfFactor, surfaceFactor, CANOPY_CLASSES, CANOPY_BRDF_GLSL,
    THETA_MAX_DEG, FACTOR_RANGE,
} from '../js/earth-canopy-brdf.js';

let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const D = Math.PI / 180;
const { tree, snow } = CANOPY_CLASSES;
const flat = { fvol: 0, fgeo: 0 };

// ── 1. Straight down the imagery is as published ────────────────────────────
for (const s of [0, 10, 30, 60, 85]) for (const p of [0, 90, 180]) {
    ok(brdfFactor(tree, s * D, 0, p * D) === 1 && brdfFactor(snow, s * D, 0, p * D) === 1, `nadir factor 1 (θs ${s}°, φ ${p}°)`);
}
ok(surfaceFactor(1, 0, 0.5, 0, 0) === 1 && surfaceFactor(0, 0, 0.7, 0.9, 2) === 1, 'bare ground (no tree, no snow) is Lambert at every angle');

// ── 2. Reciprocity, and the closed forms ────────────────────────────────────
{
    let worst = 0;
    for (let a = 0; a <= 70; a += 7) for (let b = 0; b <= 70; b += 9) for (let p = 0; p <= 180; p += 30) {
        worst = Math.max(worst, Math.abs(kVol(a * D, b * D, p * D) - kVol(b * D, a * D, p * D)),
            Math.abs(kGeo(a * D, b * D, p * D) - kGeo(b * D, a * D, p * D)));
    }
    ok(worst < 1e-12, `both kernels reciprocal (worst ${worst.toExponential(1)})`);
}
for (const t of [10, 30, 50, 70]) {
    const sec = 1 / Math.cos(t * D);
    ok(Math.abs(kGeo(t * D, t * D, 0) - (sec * sec - sec)) < 1e-12, `LiSparse at the hotspot = sec²θ − secθ (θ ${t}°)`);
}
ok(Math.abs(kGeo(0, 0, 0)) < 1e-15, 'LiSparse is 0 at nadir/nadir');
ok(Math.abs(kVol(0, 0, 0) - 1 / 3) < 1e-12, 'RossThick with Maignan\'s hotspot is 1/3 at nadir/nadir');

// ── 3. A forest: the hotspot and the dark forward side; the control has neither ──────
{
    const rows = [];
    for (const [s, v] of [[20, 30], [30, 45], [45, 60], [60, 70]]) {
        const back = brdfFactor(tree, s * D, v * D, 0), fwd = brdfFactor(tree, s * D, v * D, Math.PI);
        rows.push(`${s}/${v}: ${back.toFixed(2)} vs ${fwd.toFixed(2)}`);
        ok(back > 1 && fwd < 1 && back > 1.3 * fwd, `tree θs ${s}° θv ${v}°: Sun behind the camera ${back.toFixed(2)} > looking toward it ${fwd.toFixed(2)}`);
        ok(brdfFactor(flat, s * D, v * D, 0) === 1 && brdfFactor(flat, s * D, v * D, Math.PI) === 1, 'an isotropic surface has no asymmetry (control)');
        const sb = brdfFactor(snow, s * D, v * D, 0), sf = brdfFactor(snow, s * D, v * D, Math.PI);
        ok(Math.abs(sb - 1) < 0.1 && Math.abs(sf - 1) < 0.1, `snow stays near Lambert (${sb.toFixed(3)} / ${sf.toFixed(3)})`);
    }
    console.log(`MEASURE canopy_back_vs_forward ${rows.join(' · ')}`);
}
ok(surfaceFactor(0.5, 0, 30 * D, 45 * D, 0) === 1 + 0.5 * (brdfFactor(tree, 30 * D, 45 * D, 0) - 1), 'a mixed pixel is linear in its tree fraction');
{
    let lo = Infinity, hi = -Infinity;
    for (let s = 0; s <= 89; s += 3) for (let v = 0; v <= 89; v += 3) for (let p = 0; p <= 180; p += 15) {
        const f = brdfFactor(tree, s * D, v * D, p * D); lo = Math.min(lo, f); hi = Math.max(hi, f);
        ok(Number.isFinite(f), 'finite everywhere');
    }
    ok(lo >= FACTOR_RANGE[0] && hi <= FACTOR_RANGE[1], `clamped to the disclosed range (${lo.toFixed(2)}–${hi.toFixed(2)})`);
}
ok(tree.verified === false && snow.verified === false, 'the class weights say they are from memory');

// ── 4. The GLSL is the JS ───────────────────────────────────────────────────
{
    let src = CANOPY_BRDF_GLSL
        .replace(/float (\w+)\(([^)]*)\)/g, (m, n, a) => `function ${n}(${a.replace(/float /g, '')})`)
        .replace(/float (\w+)\s+=/g, 'let $1 =')
        .replace(/\b(cos|sin|tan|acos|atan|sqrt|min|max)\(/g, 'Math.$1(')
        .replace(/clamp\(/g, 'clampG(');
    const fn = new Function(`const clampG = (x, a, b) => Math.min(Math.max(x, a), b);\n${src}\nreturn canopySurfaceFactor;`)();
    let worst = 0, n = 0;
    const m = THETA_MAX_DEG * D;
    for (let s = 0; s <= 88; s += 4) for (let v = 0; v <= 88; v += 4) for (let p = 0; p <= 180; p += 20) for (const [t, w] of [[1, 0], [0, 1], [0.3, 0.2]]) {
        const ts = Math.min(s * D, m), tv = Math.min(v * D, m);
        const g = fn(t, w, Math.cos(s * D), Math.cos(v * D), Math.cos(p * D), Math.sin(p * D));
        worst = Math.max(worst, Math.abs(g - surfaceFactor(t, w, ts, tv, p * D))); n++;
    }
    ok(worst < 1e-6, `the GLSL transliterated back matches the JS (acos∘cos round-off near 0) at ${n} points (worst ${worst.toExponential(1)})`);
    ok(!/\[/.test(CANOPY_BRDF_GLSL), 'scalar-only GLSL (transliterable)');
}

console.log(`earth-canopy-brdf: ${passed} checks passed`);
