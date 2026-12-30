/**
 * chicxulub/stage-ground.js — STAND THERE: the view from the ground at one
 * place, drawn in the stage's own canvas. A RENDERER of witness.js: no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * Metres. The camera stands at the origin and never walks; −z is toward the
 * crater, +x to its right, +y up. (The kernel's frame is x toward the crater,
 * y right, z up: `toFrame` in the shaders.)
 *
 * FROM THE KERNEL, every frame it changes: where the Sun is and how much of it
 * gets through, the sky (earth-sky.js, the site's one air model), how opaque
 * and how sunlit the rock overhead is in each direction, how bright the glowing
 * layer is above each point of the ground, the fireball, the light on the
 * ground, the shaking, the water's level, how thickly the beads fall, the
 * blast's wind, and how many trees it takes down. All light is in the sky
 * model's unit and multiplied by ONE gain, witness.js `eyeGain`.
 *
 * INVENTED, and the page says so: the landscape. Rivers, trees and lava steps
 * of the right KIND stood at these places; these particular ones did not. The
 * trees are painted once into a texture and stand as cut-outs facing the
 * viewer (who cannot walk round them). Also drawn, not computed: ripples,
 * leaves, how trees sway, the streaks in the glowing sky, the stars (nobody
 * knows the sky of that night), the size of the camera's shake, and a faint
 * even light in total darkness, without which there would be no picture.
 *
 * TWO CLOCKS. What happens follows the page's clock. What moves close to you —
 * falling beads, leaves, water, the streaks overhead — moves at its natural
 * speed in real time, however fast the clock is running.
 *
 * THE YEARS AFTER (later.js): the same places from the second day to the twelfth year. The kernel says how light and how cold it is;
 * `years()` turns that into snow, ice, bare trees, ferns and a lamp, all of them drawn, and undoes it for the first day. Deep snow buries what is
 * low (`uDeep`): the viewer stands on top of it, so everything that grows is drawn that much lower.
 *
 * RISING (ascent.js): `setRise` lifts the eye. The land curves away with the Earth here too (a horizon that stays at eye level
 * is the first thing one would notice), and through the hand-over the picture is laid over the planet's, drawn from the same eye.
 *
 * No backticks inside the GLSL. Every shader ends in three's tonemapping and
 * colorspace chunks, so the renderer's one tone curve applies.
 */

import * as THREE from 'three';
import * as W from './witness.js';
import { SCENE } from './later.js';
import { blackbodyRgb, GLOW, HALF_KM } from './glow.js';
import { NOISE_GLSL } from './stage-air.js';
import { EARTH_SKY_GLSL, sunTransmittance, skyIrradiance, EARTH_SKY } from '../earth-sky.js';

export const GROUND_DISPLAY = Object.freeze({
    exposure: 1.7,
    nightSky: Object.freeze([0.024, 0.031, 0.046]),     // the faint even light drawn in total darkness: sky …
    nightGround: Object.freeze([0.26, 0.295, 0.36]),  // … and on the ground (per unit albedo)
    glowShow: 0.62,                                      // the glowing sky is drawn this much of its reckoned brightness (after the eye has opened): a dull red-orange, as it would look, not a yellow one
    eyeS: 0.45,                                          // how fast the eye follows the light (s, wall clock)
    shakeDeg: 0.9,                                       // the camera's tilt at the strongest shaking
    fovDeg: 62, fovPhoneDeg: 74,
    streaks: 8000,
    lampEyeLux: 1.6,                                     // the years after: how bright the lamp keeps the eye (lux) …
    dustTint: Object.freeze([0.30, 0.62]),               // … and how much green and blue the last dust takes out of the first light
});
/** Where to look as the story goes on: degrees right of the crater, degrees up. One turn of the head per event; any drag stops it. */
const LOOK = Object.freeze({ before: [0, 9], impact: [0, 9], cloud: [0, 15], fire: [0, 7], sunout: 'sun', p: [0, 8], glow: [0, 11], s: [4, 6], r: [6, 0], sky: [-6, 30], surge: [16, -7], first: [6, -8], hail: [0, 1], blast: [54, 4], sea: [0, 5], dawn: [0, 12],
    lamp: [-14, -4], summer: [18, 4], snowjuly: [-6, -6], again: [16, -2], coldest: [-10, 2], week: [22, 6], freeze: [-20, -9], year: [10, -2], glimmer: [0, 12], light: [-12, 4], sun: 'sunback', thaw: [-18, -8], six: [20, 3], green: [14, -3] });

// ── the painted plants ──────────────────────────────────────────────────────
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const CELL_W = 256, CELL_H = 512, BROAD = 0.66;   // (a broad-leaved tree is shown this much of a square: as wide as 0.76 of its height)
/** The eight plants on one sheet; `bare` paints the same eight dead: trunks with broken limbs, a palm without its crown, ferns fallen flat. */
function paintPlants(bare = false) {
    const c = document.createElement('canvas'); c.width = CELL_W * 4; c.height = CELL_H * 2;
    const g = c.getContext('2d'); g.lineCap = 'round';
    const cell = (k, draw) => { g.save(); g.beginPath(); g.rect((k % 4) * CELL_W, Math.floor(k / 4) * CELL_H, CELL_W, CELL_H); g.clip(); g.translate((k % 4 + 0.5) * CELL_W, (Math.floor(k / 4) + 1) * CELL_H); draw(rng(66 + 17 * k)); g.restore(); };
    const green = (r, l = 0) => { const v = 0.75 + 0.5 * r() + l; return `rgb(${Math.round(58 * v)},${Math.round(84 * v)},${Math.round(36 * v)})`; };
    const bark = (r) => { const v = 0.8 + 0.4 * r(); return `rgb(${Math.round(84 * v)},${Math.round(66 * v)},${Math.round(48 * v)})`; };
    const limb = (x0, y0, x1, y1, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + 5, x1, y1); g.stroke(); };
    // a tall swamp conifer (the redwood family stood along these rivers): straight trunk, layered feathery branches
    const conifer = (slim) => (r) => {
        const H = CELL_H * 0.965; g.strokeStyle = bark(r); g.lineWidth = 9; g.beginPath(); g.moveTo(0, 0); g.lineTo(2, -H * 0.97); g.stroke(); limb(0, 0, 0, -H * 0.4, 13, bark(r));
        if (bare) { for (let i = 0; i < 74; i++) { const u = 0.16 + 0.80 * (i / 74), side = r() < 0.5 ? -1 : 1, L = (CELL_W * slim * (1 - u) ** 0.8 + 6) * (r() < 0.4 ? 0.18 + 0.2 * r() : 0.4 + 0.5 * r()), dy = L * (0.02 + 0.40 * r()); limb(0, -H * u, side * L, -H * u + dy, 3.4 - 1.9 * u, bark(r)); if (L > 40) limb(side * L * 0.55, -H * u + dy * 0.6, side * L * 0.8, -H * u + dy + 9 * (r() - 0.2), 1.5, bark(r)); } return; }
        for (let i = 0; i < 150; i++) {
            const u = 0.13 + 0.86 * (i / 150), y = -H * u, side = r() < 0.5 ? -1 : 1, L = CELL_W * slim * (1 - u) ** 0.72 * (0.45 + 0.65 * r()) + 5, dy = L * (0.10 + 0.22 * r());
            limb(0, y, side * L, y + dy, 1.6, bark(r));
            const n = Math.round(6 + L * 0.42);
            for (let k = 0; k < n; k++) { const f = 0.15 + 0.85 * r(), x = side * L * f, yy = y + dy * f, l = 4 + 7 * r(); g.strokeStyle = green(r, 0.25 * u - 0.1); g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, yy); g.lineTo(x + (r() - 0.35) * side * l, yy + l * (0.3 + 0.8 * r())); g.stroke(); }
        }
    };
    // a broad-leaved tree: forking limbs, a crown of leaf clumps
    const broad = (spread, seed) => () => {
        // grown twice from the same seed: once to see how far it reaches, once drawn to fit its cell
        const plan = (draw) => {
            const r = rng(seed), tips = []; let wide = 0, tall = 0;
            const grow = (x, y, a, len, w, d) => { const x1 = x + Math.sin(a) * len, y1 = y - Math.cos(a) * len; if (draw) limb(x, y, x1, y1, w, bark(r)); else { r(); } wide = Math.max(wide, Math.abs(x1)); tall = Math.max(tall, -y1); if (d === 0 || len < 14) { tips.push([x1, y1]); return; } const n = d > 2 ? 3 : 2; for (let i = 0; i < n; i++) grow(x1, y1, a + (i - (n - 1) / 2) * spread * (0.7 + 0.6 * r()) + (r() - 0.5) * 0.25, len * (0.66 + 0.16 * r()), w * 0.62, d - 1); if (d > 1) tips.push([x1, y1]); };
            grow(0, 0, 0.03, CELL_H * 0.235, 15, 5);
            if (!draw) return { wide: wide + 27, tall: tall + 22 };
            if (bare) return null;
            for (const [x, y] of tips) { const R = 13 + 12 * r(), lift = 0.28 * (-y / CELL_H) - 0.12; for (let k = 0; k < 30; k++) { const a = r() * 6.283, q = R * Math.sqrt(r()); g.fillStyle = green(r, lift + 0.16 * (-Math.sin(a) * q / R)); g.beginPath(); g.ellipse(x + Math.cos(a) * q, y + Math.sin(a) * q * 0.75, 2.6 + 2 * r(), 1.7 + 1.3 * r(), r() * 3, 0, 6.283); g.fill(); } }
            return null;
        };
        const e = plan(false); g.scale((CELL_W / 2 - 3) / e.wide, (CELL_H - 6) / e.tall); plan(true);
    };
    const clampX = (x) => Math.max(-CELL_W / 2 + 5, Math.min(CELL_W / 2 - 5, x));
    const palm = (r) => {
        const H = CELL_H * 0.72; g.strokeStyle = bark(r); g.lineWidth = 11; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(14, -H * 0.5, 5, -H); g.stroke();
        if (bare) { for (let i = 0; i < 9; i++) { const s = r() < 0.5 ? -1 : 1, x1 = 5 + s * (14 + 26 * r()); limb(5, -H + 4, x1, -H + 60 + 70 * r(), 3.5, bark(r)); } return; }
        for (let i = 0; i < 26; i++) { const a = -1.75 + 3.5 * i / 25 + (r() - 0.5) * 0.2, L = 88 + 28 * r(), x1 = 5 + Math.sin(a) * L, y1 = -H - Math.cos(a) * L * 0.8 + 30 * Math.abs(Math.sin(a)); for (let k = 0; k < 24; k++) { const f = k / 24, x = 5 + (x1 - 5) * f, y = -H + (y1 + H) * f - 26 * Math.sin(Math.PI * f), l = 15 * Math.sin(Math.PI * (0.12 + 0.85 * f)); g.strokeStyle = green(r, 0.1); g.lineWidth = 1.8; g.beginPath(); g.moveTo(x, y); g.lineTo(clampX(x + (x1 > 5 ? 0.35 : -0.35) * l), y + l); g.stroke(); } }
    };
    const fern = (r) => { if (bare) { for (let i = 0; i < 13; i++) { const s = r() < 0.5 ? -1 : 1, x1 = s * (30 + 90 * r()), y1 = -10 - 46 * r(); limb(0, 0, x1, y1, 4, bark(r)); limb(x1 * 0.6, y1 * 0.9, x1 + s * 12, -4, 3, bark(r)); } return; } for (let i = 0; i < 15; i++) { const a = -1.25 + 2.5 * i / 14 + (r() - 0.5) * 0.22, L = 170 + 120 * r(); for (let k = 0; k < 34; k++) { const f = k / 34, x = Math.sin(a) * L * f * 0.72, y = -L * (Math.cos(a) * f + 0.5 * f - 0.62 * f * f), l = 26 * Math.sin(Math.PI * (0.08 + 0.9 * (1 - f)) ) * (1 - 0.6 * f); g.strokeStyle = green(r, 0.15 * f); g.lineWidth = 3; g.beginPath(); g.moveTo(clampX(x - l * 0.8), y + l * 0.35); g.lineTo(x, y); g.lineTo(clampX(x + l * 0.8), y + l * 0.35); g.stroke(); } } };
    const shrub = (r) => { for (let i = 0; i < 9; i++) limb(0, 0, (r() - 0.5) * 150, -60 - 110 * r(), 4, bark(r)); if (bare) { for (let i = 0; i < 22; i++) { const x = (r() - 0.5) * 120, y = -50 - 90 * r(); limb(x, y, x + (r() - 0.5) * 46, y - 16 - 30 * r(), 2.2, bark(r)); } return; } for (let k = 0; k < 620; k++) { const a = Math.PI * r(), q = 118 * Math.sqrt(r()); g.fillStyle = green(r, 0.12 * Math.sin(a) - 0.05); g.beginPath(); g.ellipse(Math.cos(a) * q, -40 - Math.sin(a) * q * 1.75, 5 + 4 * r(), 3 + 2 * r(), r() * 3, 0, 6.283); g.fill(); } };
    [conifer(0.44), conifer(0.34), broad(0.44, 501), broad(0.52, 733), palm, conifer(0.26), fern, shrub].forEach((d, k) => cell(k, d));
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ── the landscapes (invented; the right kind for each place) ────────────────
const sm = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const wob = (x, z) => 0.5 * Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09 + 0.4) + 0.3 * Math.sin(x * 0.027 + z * 0.021);
/** Under the trees, farther off than `from` m: darker and greener than the open ground round the viewer, with clearings. */
const floorOf = (x, z, from) => { const w = sm(from, 2.6 * from, Math.hypot(x, z)) * sm(-0.3, 0.25, Math.sin(x * 0.0061 + 1.7 * Math.sin(z * 0.0023)) + Math.cos(z * 0.0047 + 1.1 * Math.sin(x * 0.0031)) + 0.55); return [0.13 - 0.062 * w, 0.13 - 0.032 * w, 0.065 - 0.028 * w]; };
const SCENES = {
    /** A plain cut by a deep river: the bank stands 11 m above the water; the far side is a point bar, as at Tanis (10.5 m of relief). */
    river: { waterY: -11, eye: [0, 0], flow: [-0.6, 0], inland: [6, 0],
        height(x, z) { const c = -58 - 20 * Math.sin(x / 165 + 0.5) + 20 * Math.sin(0.5), d = z - c; const near = sm(37, 53, d), far = sm(38, 100, -d); return -13.5 + 13.5 * Math.max(near, far) + 0.35 * wob(x, z) * Math.max(near, far); },
        tint(x, z, y) { if (y < -10.4) return [0.13, 0.11, 0.08]; const f = floorOf(x, z, 90), b = sm(-0.5, -2.4, y), s = sm(-64, -74, z); return f.map((c, k) => c + ([0.22, 0.17, 0.12][k] + ([0.42, 0.36, 0.26][k] - [0.22, 0.17, 0.12][k]) * s - c) * b); },
        plants(r, add) {
            for (let i = 0; i < 1100; i++) { const a = (r() - 0.5) * 2 * Math.PI, d = 165 + 620 * r() ** 1.3, x = Math.sin(a) * d, z = -Math.cos(a) * d; const gap = Math.abs(a - 0.03) < 0.11 + 0.03 * r(); if (gap && d < 640) continue; add(x, z, r() < 0.62 ? (r() < 0.5 ? 0 : 1) : (r() < 0.5 ? 2 : 3), 17 + 16 * r()); }
            for (let i = 0; i < 420; i++) { const a = (r() - 0.5) * 2.4, d = 900 + 1500 * r(); add(Math.sin(a) * d, -Math.cos(a) * d, r() < 0.7 ? 1 : 2, 15 + 14 * r()); }
            for (const [x, z, k, h] of [[-15, -4.2, 0, 27], [-24, -3, 3, 17], [20, -4, 2, 17], [31, -3, 1, 30], [-46, 9, 1, 29], [55, 1, 0, 28], [9, 26, 2, 16], [-12, 30, 0, 26]]) add(x, z, k, h);
            for (let i = 0; i < 90; i++) { const a = Math.PI * (0.35 + 1.3 * r()), d = 14 + 110 * r(); add(Math.sin(a) * d, -Math.cos(a) * d, Math.floor(r() * 4), 14 + 16 * r()); }
            for (let i = 0; i < 520; i++) { const x = (r() - 0.5) * 120, z = -4.4 + 34 * r() ** 2.2; if (Math.hypot(x, z) < 2.1 || (Math.abs(x) < 1.7 && z < 0)) continue; add(x, z, 6, 0.55 + 0.75 * r()); }
            for (let i = 0; i < 260; i++) { const x = (r() - 0.5) * 460, z = -150 - 60 * r(); add(x, z, r() < 0.6 ? 7 : 6, 1.2 + 2.2 * r()); }
        } },
    /** A low sandy shore with the Gulf in front. */
    shore: { waterY: -2.2, eye: [0, 0], flow: [0, 0.35], inland: [0, 6], sea: true,
        height(x, z) { return z > -9 ? 0.5 * wob(x, z) + 0.9 * sm(6, 60, z) : Math.max(-9, 0.5 * wob(x, z) * sm(-26, -9, z) - 0.11 * (-9 - z)); },
        tint(x, z, y) { return y < -1.6 ? [0.3, 0.26, 0.19] : z < 5 + 5 * wob(x, 0) ? (Math.abs(z + 5.5 + 0.8 * wob(x * 2, 3)) < 0.5 ? [0.16, 0.13, 0.09] : [0.36, 0.31, 0.225]) : floorOf(x, z, 40); },
        plants(r, add) {
            for (let i = 0; i < 700; i++) { const a = Math.PI * (0.52 + 0.96 * r()), d = 16 + 340 * r() ** 1.2; const x = Math.sin(a) * d, z = -Math.cos(a) * d; add(x, z, r() < 0.42 ? 4 : r() < 0.6 ? 2 : 3, 9 + 11 * r()); }
            for (const [x, z, k, h] of [[-9.5, -7.6, 4, 9], [-13.5, -6.5, 4, 12], [-20, -7.5, 4, 10], [-26, -5, 3, 12], [11.5, -7, 4, 11], [15.5, -8.2, 4, 8.5], [24, -6.5, 4, 12], [31, -5, 2, 13], [-34, -6, 4, 13], [43, -6, 4, 11], [12, 15, 4, 11]]) add(x, z, k, h);
            for (let i = 0; i < 420; i++) { const x = (r() - 0.5) * 130, z = 1 + 30 * r() ** 1.6; if (Math.hypot(x, z) < 3) continue; add(x, z, r() < 0.4 ? 7 : 6, 0.5 + 0.9 * r()); }
            for (let i = 0; i < 46; i++) { const sd = r() < 0.5 ? -1 : 1, x = sd * (3.6 + 26 * r()), z = -2.4 - 4.2 * r(); add(x, z, r() < 0.35 ? 7 : 6, 0.4 + 0.75 * r()); }
        } },
    /** Lava country: broad steps of basalt, thin soil, low plants. */
    plateau: { waterY: -400, eye: [0, 0], flow: [0, 0], inland: [0, 0],
        height(x, z) {
            const d = Math.hypot(x, z), v = 0.5 + 0.5 * Math.sin(x * 0.0021 + 1.1) * Math.cos(z * 0.0017 + 0.7) + 0.22 * Math.sin(x * 0.0061 - z * 0.0043), n = 5, q = v * n, s = (Math.floor(q) + sm(0.72, 1, q - Math.floor(q))) / n;
            return (s * 260 - 150) * sm(120, 900, d) - 7 * sm(8, 60, -z) + 0.45 * wob(x, z);
        },
        tint(x, z, y) { const s = Math.abs(this.height(x + 6, z) - this.height(x - 6, z)) + Math.abs(this.height(x, z + 6) - this.height(x, z - 6)); return s > 5 ? [0.085, 0.075, 0.07] : [0.17, 0.12, 0.075]; },
        plants(r, add) {
            for (let i = 0; i < 520; i++) { const a = r() * 2 * Math.PI, d = 11 + 700 * r() ** 1.4, tree = r() < 0.24 && d > 38; add(Math.sin(a) * d, -Math.cos(a) * d, tree ? 3 : 7, tree ? 4 + 5 * r() : (0.45 + 0.7 * r()) * (d > 60 ? 1.7 : 1)); }
            for (let i = 0; i < 260; i++) { const x = (r() - 0.5) * 80, z = (r() - 0.6) * 46; if (Math.hypot(x, z) < 2.6) continue; add(x, z, 6, 0.35 + 0.5 * r()); }
            for (const [x, z, k, h] of [[-15, -6, 3, 7], [21, -10, 3, 6]]) add(x, z, k, h);
        } },
};

// ── shaders ─────────────────────────────────────────────────────────────────
const COMMON = /* glsl */`
uniform sampler2D uSkyTex; uniform sampler2D uGlowTex; uniform float uGlowMax; uniform vec2 uAxis; uniform vec3 uGlowA; uniform vec3 uGlowB; uniform float uFlowKm;
uniform vec3 uFbC; uniform float uFbR; uniform float uFbA; uniform vec3 uFbCol; uniform vec3 uNightSky; uniform float uTimeW;
const float GW_R = 6371.0;
const float GW_SHELL = ${GLOW.shellKm.toFixed(1)};
const float GW_HALF = ${HALF_KM.toFixed(4)};
const float GW_POW = ${(1 / W.VIEW.power).toFixed(8)};
const float GW_SLANT = ${W.GLOW_SLANT_MAX.toFixed(4)};
const float GW_MEAN = ${W.SLANT_MEAN.toFixed(6)};
// scene direction -> the kernel's frame: x toward the crater, y to its right, z up
vec3 toFrame(vec3 d) { return vec3(-d.z, d.x, d.y); }
// a bright red stays red: the peak channel is rolled off, the ratios kept (display)
vec3 gwRoll(vec3 c) { float m = max(max(c.r, c.g), max(c.b, 1e-5)); float k = 1.5 * (1.0 - exp(-m / 1.5)); vec3 o = c * (k / m); return mix(o, vec3(k), 0.4 * smoothstep(5.0, 60.0, m)); }
vec4 gwSky(vec3 f) {
    float el = asin(clamp(f.z, 0.0, 1.0));
    return texture2D(uSkyTex, vec2(atan(f.y, f.x) / 6.28318531, pow(el / 1.57079633, GW_POW)));
}
// the glowing layer 70 km up: brightness over the ground point the sight-line passes above (witness.js shellPoint)
vec3 gwGlow(vec3 f, float detail) {
    if (uGlowMax <= 0.0 || f.z < -0.002) return vec3(0.0);
    float se = max(f.z, 0.0);
    float rs = GW_R + GW_SHELL;
    float s = -GW_R * se + sqrt(GW_R * GW_R * se * se + rs * rs - GW_R * GW_R);
    vec3 p = vec3(f.x * s, f.y * s, GW_R + se * s);
    float dist = acos(clamp((p.x * uAxis.x + p.z * uAxis.y) / rs, -1.0, 1.0)) * GW_R;
    float v = texture2D(uGlowTex, vec2(dist / GW_HALF, 0.5)).r;
    v = v * v * uGlowMax;
    float slant = min(GW_SLANT, rs / max(s + GW_R * se, 1.0));
    // streaks along the way the rock is travelling, outward from the crater: drawn
    float q = 0.5;
    if (detail > 0.5) {
        vec3 a = vec3((p.x + uFlowKm) / 26.0, p.y / 5.5, 3.1);
        q = 0.55 * chxNoise(a) + 0.3 * chxNoise(vec3(a.x * 2.7 + 7.0, a.y * 3.3, 9.7)) + 0.15 * chxNoise(vec3(a.x * 7.0, a.y * 11.0, 1.3));
        float far = smoothstep(90.0, 420.0, s);
        q = mix(q, 0.5, far * 0.75);
    }
    return mix(uGlowA, uGlowB, clamp(q * 1.3 - 0.15, 0.0, 1.0)) * v * slant / GW_MEAN * (0.35 + 1.3 * q);
}`;

const SKYLUT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform vec3 uSun; uniform sampler2D uCloud; uniform sampler2D uShade; uniform float uVeil; uniform float uGain; uniform float uLitShow; uniform int uSteps; uniform vec3 uVeilTint; uniform vec3 uVeilMilk;
${EARTH_SKY_GLSL}
${NOISE_GLSL}
// the kernel's grid of directions through a quadratic B-spline (four bilinear reads), so its cells do not show
vec4 cloudAt(vec2 uv) {
    vec2 n = vec2(${W.VIEW.az.toFixed(1)}, ${W.VIEW.el.toFixed(1)}); vec2 p = uv * n; vec2 i = floor(p); vec2 f = p - i;
    vec2 a = (i + 0.5 - 0.5 * (1.0 - f) * 0.9) / n; vec2 b = (i + 0.5 + 0.5 * f * 0.9) / n;
    a.y = clamp(a.y, 0.5 / n.y, 1.0 - 0.5 / n.y); b.y = clamp(b.y, 0.5 / n.y, 1.0 - 0.5 / n.y);
    return mix(mix(texture2D(uCloud, a), texture2D(uCloud, vec2(b.x, a.y)), f.x), mix(texture2D(uCloud, vec2(a.x, b.y)), texture2D(uCloud, b), f.x), f.y);
}
void main() {
    float az = vUv.x * 6.28318531;
    float el = 1.57079633 * pow(vUv.y, ${W.VIEW.power.toFixed(4)});
    vec3 d = vec3(cos(el) * cos(az), cos(el) * sin(az), sin(el));
    vec3 c = vec3(0.0, 0.0, ES_R + 0.002);
    vec3 air = esSky(c, d, uSun, uSteps);
    // the Sun's light on the air you look through, where that air is: a representative point along the sight-line
    float s = min(6.0 / max(d.z, 0.012), 380.0);
    vec2 g = clamp(d.xy * s / 800.0 + 0.5, 0.0, 1.0);
    float shade = texture2D(uShade, g).r; shade = shade * shade;
    float b = dot(c, d); float top = ES_R + ES_TOP;
    float tExit = -b + sqrt(max(b * b - dot(c, c) + top * top, 0.0));
    vec3 T = exp(-esTauSegment(c, c + d * tExit));
    // billows: the cloud's edge and face are ragged by a degree or two (drawn; the kernel's cloud is smooth)
    vec3 bp = d * 9.0; float n1 = chxFbm(bp + vec3(3.0), 4) - 0.5; float n2 = chxFbm(bp.yzx + vec3(11.0), 4) - 0.5;
    vec4 k = cloudAt(vec2(vUv.x + 0.012 * n1 / max(cos(el), 0.25), vUv.y + 0.035 * n2));
    float solid = smoothstep(0.30, 0.62, k.r);
    vec3 rock = vec3(1.0, 0.95, 0.87) * k.g * k.g * uLitShow * mix(0.35, 1.0, solid) * (0.92 + 0.5 * (chxFbm(d * 21.0, 4) - 0.35));
    vec3 col = (air * shade + T * rock) * uVeil * uVeilTint;
    // the part of the Sun's beam that a fine haze has spread over the whole sky, brighter round the Sun (0 without one)
    col += uVeilMilk * uVeilTint * (0.78 + 1.5 * pow(max(dot(d, uSun), 0.0), 7.0));
    gl_FragColor = vec4(col * uGain, max(k.r, 1.0 - uVeil));
}`;

const DOME_FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uSunF; uniform vec3 uSunCol; uniform float uSunShow; uniform float uStars; uniform vec3 uFogCol; uniform float uFogPerM;
${NOISE_GLSL}
${COMMON}
float gwStar(vec3 d) {
    vec3 a = abs(d); vec2 q; float face;
    if (a.x > a.y && a.x > a.z) { q = d.yz / a.x; face = d.x > 0.0 ? 0.0 : 1.0; } else if (a.y > a.z) { q = d.xz / a.y; face = d.y > 0.0 ? 2.0 : 3.0; } else { q = d.xy / a.z; face = d.z > 0.0 ? 4.0 : 5.0; }
    vec2 g = q * 46.0; vec2 i = floor(g); vec2 f = g - i;
    float h = chxHash(vec3(i, face + 0.5)); float h2 = chxHash(vec3(i.y, i.x, face + 7.5)); float h3 = chxHash(vec3(i, face + 13.5));
    vec2 c = vec2(0.2 + 0.6 * h2, 0.2 + 0.6 * h3);
    float m = pow(h, 14.0);
    float r = length(f - c);
    return m * exp(-r * r * 260.0) * 1.6 + 0.35 * step(0.55, h) * exp(-r * r * 700.0) * h2;
}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(far.xyz / far.w - cameraPosition);
    vec3 f = toFrame(d);
    vec3 up = normalize(vec3(f.xy, max(f.z, 0.0005)));
    vec4 sky = gwSky(up);
    vec3 col = sky.rgb + uNightSky * (0.55 + 0.45 * exp(-3.0 * max(f.z, 0.0)));
    float open = 1.0 - sky.a;
    if (uStars > 0.001) col += vec3(0.86, 0.92, 1.0) * gwStar(d) * uStars * open * smoothstep(0.0, 0.16, f.z);
    // the Sun, at its true size, and the glare round it (display)
    float ca = clamp(dot(f, uSunF), -1.0, 1.0);
    if (uSunShow > 0.0005 && uSunF.z > -0.02) {
        float ang = acos(ca);
        col += uSunCol * uSunShow * (22.0 * (1.0 - smoothstep(0.0040, 0.0052, ang)) + 0.55 * exp(-ang * 34.0) + 0.10 * exp(-ang * 7.0));
    }
    // the fireball: a ball standing on the ground at the crater, cut by the horizon
    if (uFbA > 0.002) {
        float b = dot(uFbC, f); float pd = sqrt(max(dot(uFbC, uFbC) - b * b, 0.0)) / uFbR;
        if (b > 0.0) {
            vec3 q = (f * b - uFbC) / uFbR; float n = chxFbm(q * 3.1 + vec3(0.0, 0.0, -uTimeW * 0.05), 4);
            float a = 1.0 - smoothstep(0.72, 1.06, pd + 0.32 * (n - 0.5));
            col += uFbCol * a * uFbA * (0.55 + 0.9 * n) + uFbCol * uFbA * 0.02 * exp(-2.2 * max(pd - 0.9, 0.0));
        }
    }
    col += gwGlow(up, 1.0);
    // beads in the air hide the far sky near the horizon
    float dist = f.z > 0.002 ? min(9000.0 / f.z, 60000.0) : 60000.0;
    col = mix(uFogCol, col, exp(-dist * uFogPerM * 0.6));
    col = gwRoll(col);
    col += (chxHash(vec3(gl_FragCoord.xy, 1.7)) - 0.5) / 420.0;
    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const LIGHT = /* glsl */`
uniform vec3 uSunL; uniform vec3 uSunE; uniform vec3 uSkyE; uniform vec3 uGlowE; uniform vec3 uFireE; uniform vec3 uFloorE; uniform vec3 uFogCol; uniform float uFogPerM; uniform float uAirPerM; uniform float uCover;
// the years after (later.js): a lamp beside the viewer (candela over the light unit, times the eye's gain), and what the land has come to: snow, ice, bare, ferns; soot, browning
uniform vec3 uLamp; uniform vec4 uYears; uniform vec2 uSoot; uniform float uDeep;
vec3 gwLamp(vec3 world, vec3 n) { vec3 v = cameraPosition + vec3(0.45, -0.35, -0.5) - world; float d2 = dot(v, v) + 0.35; return uLamp * max(0.18, dot(n, v / sqrt(d2))) / d2; }
vec3 gwSnow(float n1, float n3) { return mix(vec3(0.80, 0.83, 0.88), vec3(0.235, 0.225, 0.215), uSoot.x * (0.45 + 0.5 * n1)) * (0.88 + 0.24 * n3); }
vec3 gwLit(vec3 n) { float up = 0.5 + 0.5 * n.y; return uSunE * max(dot(n, uSunL), 0.0) + (uSkyE + uGlowE) * up + uFireE * max(0.25, -n.z * 0.8 + 0.3) + uFloorE * (0.6 + 0.4 * up); }
vec3 gwHaze(vec3 col, vec3 world) {
    vec3 v = world - cameraPosition; float dist = length(v); vec3 f = toFrame(v / max(dist, 0.01));
    vec3 far = gwSky(normalize(vec3(f.xy, 0.02))).rgb + uNightSky;
    col = mix(far, col, exp(-dist * uAirPerM));
    return mix(uFogCol, col, exp(-dist * uFogPerM));
}`;

const GROUND_VERT = /* glsl */`
attribute vec3 aTint; varying vec3 vW; varying vec3 vN; varying vec3 vTint;
void main() { vec3 p = position; p.y -= dot(p.xz, p.xz) / 12742000.0; vW = p; vN = normal; vTint = aTint; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`;
const GROUND_FRAG = /* glsl */`
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec3 vTint; uniform float uWetY;
${NOISE_GLSL}
${COMMON}
${LIGHT}
void main() {
    float d = length(vW - cameraPosition);
    float near = exp(-d / 26.0);
    float n1 = chxNoise(vW * vec3(1.9, 1.0, 1.9)); float n2 = chxNoise(vW * vec3(9.0, 4.0, 9.0)); float n3 = chxNoise(vW * vec3(41.0, 13.0, 41.0)); float n0 = chxNoise(vW * vec3(0.07, 0.05, 0.07));
    vec3 alb = vTint * (0.62 + 0.42 * n0 + 0.26 * n1 + near * (0.55 * n2 + 0.6 * n3 - 0.45));
    vec3 n = normalize(vN + near * 0.55 * vec3(n2 - 0.5, 0.0, n1 - 0.5));
    // fallen beads: glassy grey-olive grit, patchy until it covers
    float cov = clamp(uCover * (0.5 + 1.1 * n2) + (uCover > 0.98 ? 1.0 : 0.0), 0.0, 1.0);
    alb = mix(alb, vec3(0.20, 0.195, 0.165) * (0.75 + 0.5 * n3), cov * 0.92);
    // the green dies back to brown, and years later comes again in patches (drawn)
    if (uSoot.y > 0.0) { float g0 = dot(alb, vec3(0.33)); alb = mix(alb, vec3(1.28, 0.98, 0.68) * g0, uSoot.y * (1.0 - 0.85 * uYears.w * smoothstep(0.30, 0.62, 0.6 * n0 + 0.4 * n1))); }
    // snow: thin and dry, so it lies in patches first; grey with the soot that fell with it
    if (uYears.x > 0.0) { float q = 0.42 * n0 + 0.33 * n1 + 0.25 * n2, lies = smoothstep(0.35, 0.8, n.y), th = 1.02 - 1.0 * uYears.x; alb = mix(alb, gwSnow(n1, n3), smoothstep(th - 0.10, th + 0.10, q + 0.10 * lies) * (0.35 + 0.65 * lies)); n = normalize(mix(n, vN, 0.6 * uYears.x)); }
    // dark and shining just above the water
    float wet = (1.0 - smoothstep(0.05, 0.9, vW.y - uWetY)) * (1.0 - uYears.x);
    alb *= 1.0 - 0.5 * wet;
    vec3 col = alb * (gwLit(n) + gwLamp(vW, n));
    vec3 v = normalize(vW - cameraPosition); vec3 r = reflect(v, normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.7)));
    float fr = pow(1.0 - max(dot(-v, vec3(0.0, 1.0, 0.0)), 0.0), 5.0);
    vec3 rf = normalize(vec3(toFrame(r).xy, max(r.y, 0.03)));
    col += wet * (0.03 + 0.5 * fr) * (gwSky(rf).rgb + gwGlow(rf, 0.0)) + cov * near * step(0.93, n3) * 0.35 * (gwSky(rf).rgb + gwGlow(rf, 0.0));
    gl_FragColor = vec4(gwRoll(gwHaze(col, vW)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const WATER_VERT = /* glsl */`
varying vec3 vW; uniform float uLevel; uniform float uSea; uniform vec4 uBore;
void main() {
    vec3 p = position; float d = length(p.xz);
    p.y = uLevel;
    // the sea: a rising tide reaches the shore last, so the water stands higher the farther out you look (uBore: start s, rise s, height m, speed m/s)
    if (uSea > 0.5 && uBore.z > 0.0) { float u = clamp((uBore.x + max(0.0, -p.z) / uBore.w) / uBore.y, 0.0, 1.0); p.y = uLevel + uBore.z * u * u * (3.0 - 2.0 * u); }
    p.y -= d * d / 12742000.0;
    vW = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const WATER_FRAG = /* glsl */`
precision highp float;
varying vec3 vW; uniform vec2 uDrift; uniform float uSea; uniform float uRough; uniform vec3 uWaterAlb; uniform float uFoam;
${NOISE_GLSL}
${COMMON}
${LIGHT}
void main() {
    vec3 v = vW - cameraPosition; float dist = length(v); v /= dist;
    vec2 q = (vW.xz - uDrift) * (uSea > 0.5 ? vec2(0.5, 1.5) : vec2(0.6, 1.25));
    float t = uTimeW;
    float a = chxNoise(vec3(q * 0.55, t * 0.35)); float b = chxNoise(vec3(q * 0.55 + 37.0, t * 0.35)); float c = chxNoise(vec3(q * 2.3, t * 0.9)); float e = chxNoise(vec3(q * 2.3 + 19.0, t * 0.9));
    float soft = 1.0 / (1.0 + dist / 160.0);
    vec3 n = normalize(vec3(((a - 0.5) * 0.7 + (c - 0.5) * 0.5) * uRough * soft, 1.0, ((b - 0.5) * 0.7 + (e - 0.5) * 0.5) * uRough * soft));
    vec3 r = reflect(v, n); r.y = abs(r.y);
    vec3 rf = normalize(vec3(toFrame(r).xy, max(r.y, 0.015)));
    float fr = 0.02 + 0.98 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
    vec3 body = uWaterAlb * (gwLit(vec3(0.0, 1.0, 0.0)) - 0.22 * uFireE);      // (a fire on the horizon falls on level water at a glancing angle; what one sees of it there is its reflection)
    float foam = uFoam * smoothstep(0.52, 0.8, 0.6 * chxNoise(vec3(q * 0.35, t * 0.2)) + 0.4 * c);
    body = mix(body, vec3(0.55, 0.5, 0.42) * gwLit(vec3(0.0, 1.0, 0.0)), foam);
    vec3 sky = gwSky(rf).rgb + uNightSky + gwGlow(rf, 0.0);
    if (uFbA > 0.002) { float bb = dot(uFbC, rf); float pd = sqrt(max(dot(uFbC, uFbC) - bb * bb, 0.0)) / uFbR; if (bb > 0.0) sky += uFbCol * uFbA * (1.0 - smoothstep(0.8, 1.15, pd)); }
    float glint = pow(max(dot(r, uSunL), 0.0), 700.0);
    vec3 col = mix(body, sky, fr * (1.0 - 0.7 * foam)) + uSunE * glint * 9.0 + uWaterAlb * gwLamp(vW, vec3(0.0, 1.0, 0.0));
    if (uYears.y > 0.0) {
        // ice: from the banks inward, then all of it; snow blown over it, dark where it is swept bare, a few cracks
        vec3 w = vW * vec3(0.09, 1.0, 0.16); float i1 = chxNoise(w + 3.0); float i2 = chxNoise(vW * vec3(0.9, 1.0, 1.3)); float i3 = chxNoise(vW * vec3(6.0, 1.0, 8.0));
        float ice = smoothstep(1.0 - 1.15 * uYears.y, 1.25 - 1.15 * uYears.y, 0.6 * i1 + 0.4 * i2 + 0.12);
        float crack = 1.0 - smoothstep(0.0, 0.035, abs(chxNoise(vW * vec3(0.33, 1.0, 0.5) + 11.0) - 0.5));
        vec3 up = vec3(0.0, 1.0, 0.0); vec3 face = mix(vec3(0.075, 0.095, 0.105), gwSnow(i2, i3), smoothstep(0.34, 0.60, 0.55 * i1 + 0.45 * i2 + 0.55 * min(1.0, 1.6 * uDeep))) * (1.0 - 0.45 * crack * (1.0 - min(1.0, 3.0 * uDeep)));
        col = mix(col, face * (gwLit(up) + gwLamp(vW, up)) + 0.35 * fr * sky, ice);
    }
    gl_FragColor = vec4(gwRoll(gwHaze(col, vW)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const PLANT_VERT = /* glsl */`
attribute vec3 iPos; attribute vec3 iSize; attribute vec2 iRand;
varying vec2 vUv2; varying vec3 vW; varying float vV; varying float vU; varying vec3 vR; varying vec3 vTo; varying float vSh; varying float vKind;
uniform float uWind; uniform float uGust; uniform float uShakeA; uniform float uDown; uniform float uTimeW; uniform vec4 uYears; uniform float uDeep;
void main() {
    // plants that come up in the years after (iRand.x over 1): each in its own time, from nothing
    float young = step(1.0, iRand.x); vec2 size = iSize.xy * mix(1.0, smoothstep(0.0, 1.0, uYears.w * 1.7 - 0.7 * iRand.y), young);
    vec3 to = normalize(vec3(-iPos.x, 0.0, -iPos.z)); vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), to));
    float v = position.y; float big = smoothstep(2.0, 9.0, size.y);
    // sway: a light breeze, the shaking, the blast leaning everything away from the crater (+z)
    float ph = iRand.x * 40.0 + iPos.x * 0.05;
    float sw = (0.006 + 0.02 * uGust) * sin(uTimeW * (1.1 + iRand.x) + ph) + uShakeA * 0.035 * sin(uTimeW * (5.0 + 3.0 * iRand.y) + ph * 3.0);
    float lean = uWind * (0.55 + 0.35 * iRand.y) + 0.10 * uWind * sin(uTimeW * (6.0 + 5.0 * iRand.x) + ph);
    float fall = big * smoothstep(iRand.x, iRand.x + 0.04, uDown * 1.04) * step(0.001, uDown);
    float ang = mix(lean * 0.9, 1.45, fall);
    vec3 off = right * position.x * size.x + right * (sw * v * v * size.y);
    float h = v * size.y;
    float bend = mix(v, 1.0, fall);
    vec3 p = iPos - vec3(0.0, uDeep, 0.0) + off + vec3(0.0, cos(ang * bend) * h - dot(iPos.xz, iPos.xz) / 12742000.0, sin(ang * bend) * h);
    vKind = iSize.z + 8.0 * young;
    vUv2 = vec2((iSize.z - 4.0 * floor(iSize.z / 4.0) + clamp(position.x + 0.5, 0.004, 0.996)) / 4.0, 1.0 - (floor(iSize.z / 4.0) + 1.0 - clamp(v, 0.002, 0.996)) / 2.0);
    vW = p; vV = v; vU = position.x * 2.0; vR = right; vTo = to; vSh = 0.78 + 0.44 * iRand.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const PLANT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv2; varying vec3 vW; varying float vV; varying float vU; varying vec3 vR; varying vec3 vTo; varying float vSh; varying float vKind; uniform sampler2D uPlants; uniform sampler2D uDead;
${NOISE_GLSL}
${COMMON}
${LIGHT}
void main() {
    vec4 t = texture2D(uPlants, vUv2); float cut = 0.4; float gone = 0.0;
    if (uYears.z > 0.0 && vKind < 7.5) {
        // the leaves thin out and fall, each plant in its own time, and leave the wood standing; the low plants are hidden again when the ferns are back
        float own = (vSh - 0.78) / 0.44; gone = smoothstep(0.0, 1.0, uYears.z * 1.7 - 0.7 * own);
        t = mix(t, texture2D(uDead, vUv2), gone); cut = 0.4 + 0.5 * (chxNoise(vec3(vUv2 * vec2(150.0, 120.0), own * 9.0)) - 0.5) * 4.0 * gone * (1.0 - gone);
    }
    if (t.a < max(0.08, cut)) discard;
    vec3 n = normalize(vR * vU * 0.9 + vTo * 0.55 + vec3(0.0, 0.25 + 0.5 * vV, 0.0));
    vec3 leafy = t.rgb / max(t.a, 0.4);
    if (uSoot.y > 0.0 && vKind < 7.5) {
        float leaf = smoothstep(0.0, 0.035, leafy.g - leafy.r);      // leaves turn brown before they fall; dead wood weathers grey
        leafy = mix(leafy, vec3(0.115, 0.075, 0.042) * (0.7 + 5.0 * leafy.g), leaf * uSoot.y);
        leafy = mix(leafy, vec3(0.135, 0.125, 0.118) * (0.55 + 6.0 * leafy.g), (1.0 - leaf) * 0.75 * gone);
    }
    vec3 alb = leafy * vSh * (0.6 + 0.5 * vV);
    if (uYears.x > 0.0) alb = mix(alb, gwSnow(vSh, vV), uYears.x * 0.55 * smoothstep(0.55, 0.9, chxNoise(vW * vec3(5.0, 9.0, 5.0))));
    alb = mix(alb, vec3(0.20, 0.195, 0.165), 0.45 * uCover);
    vec3 col = alb * (gwLit(n) + 0.35 * uSunE * max(dot(-n, uSunL), 0.0) + gwLamp(vW, n));
    gl_FragColor = vec4(gwRoll(gwHaze(col, vW)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const RAIN_VERT = /* glsl */`
attribute vec3 iSeed; attribute float aEnd; varying float vA; varying vec3 vW;
uniform vec3 uBox; uniform vec3 uTravel; uniform vec3 uVel; uniform float uShow; uniform float uLen;
void main() {
    vec3 p = mod(iSeed * uBox + uTravel, uBox) - uBox * 0.5; p.y += uBox.y * 0.32;
    p += uVel * uLen * (aEnd - 0.5);
    float keep = step(fract(iSeed.x * 91.7 + iSeed.z * 13.1), uShow);
    float r = length(p); vA = keep * smoothstep(0.35, 1.1, r) * (1.0 - smoothstep(uBox.x * 0.35, uBox.x * 0.5, r)) * (0.35 + 0.65 * aEnd);
    vW = p + vec3(cameraPosition.x, cameraPosition.y, cameraPosition.z);
    gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;
const RAIN_FRAG = /* glsl */`
precision highp float;
varying float vA; varying vec3 vW; uniform vec3 uCol; uniform vec3 uLamp;
void main() { if (vA < 0.01) discard; vec3 v = vW - cameraPosition - vec3(0.45, -0.35, -0.5); gl_FragColor = vec4(uCol + 0.30 * uLamp / (dot(v, v) + 0.35), vA * 0.75);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const lumOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * The view. `renderer` is the stage's own. Call `enter(witness)`, then `setTime`; the stage calls `frame(now)` in place of
 * its own drawing while the view is on. `onLook` fires when the reader turns their head by hand.
 */
export function createGround(renderer, canvas, { onLook = null, onWheel = null, low = false } = {}) {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(GROUND_DISPLAY.fovDeg, 1, 0.08, 60000);
    camera.rotation.order = 'YXZ';
    const S = { on: false, wit: null, t: 0, yaw: 0, pitch: 9, dirty: true, last: 0, wall: 0, eye: null, now: null, playing: false, turn: null, still: matchMedia('(prefers-reduced-motion: reduce)').matches, frames: 0, cloud: true, glow: true, flowKm: 0, drift: [0, 0], travel: [0, 0, 0], zoom: 1, shakeOn: true, look: null, rise: null };
    // ── textures the kernel fills ──
    const { az: NA, el: NE } = W.VIEW, NSH = 17, NG = 512;
    const cloudPx = new Uint8Array(NA * NE * 4), shadePx = new Uint8Array(NSH * NSH * 4), glowPx = new Uint8Array(NG * 4);
    const data = (px, w, h, wrap) => { const t = new THREE.DataTexture(px, w, h, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t; };
    const cloudTex = data(cloudPx, NA, NE, true), shadeTex = data(shadePx, NSH, NSH, false), glowTex = data(glowPx, NG, 1, false);
    const view = { opacity: new Float32Array(NA * NE), lit: new Float32Array(NA * NE) };
    // ── the sky picture (azimuth × height), drawn when the clock moves; the dome, the water and the haze read it ──
    const lut = new THREE.WebGLRenderTarget(low ? 384 : 768, low ? 112 : 224, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, depthBuffer: false });
    const lutMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: SKYLUT_FRAG,
        uniforms: { uSun: { value: new THREE.Vector3(0, 0, 1) }, uCloud: { value: cloudTex }, uShade: { value: shadeTex }, uVeil: { value: 1 }, uGain: { value: 1 }, uLitShow: { value: W.VIEW.litShow }, uSteps: { value: low ? 9 : 18 }, uVeilTint: { value: new THREE.Vector3(1, 1, 1) }, uVeilMilk: { value: new THREE.Vector3() } } });
    const lutScene = new THREE.Scene(), lutCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), tri = new THREE.PlaneGeometry(2, 2); lutScene.add(Object.assign(new THREE.Mesh(tri, lutMat), { frustumCulled: false }));
    const V = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) }), N = (v = 0) => ({ value: v });
    const col = (T) => { const c = blackbodyRgb(T).rgb, y = lumOf(c); return new THREE.Vector3(c[0] / y, c[1] / y, c[2] / y); };
    const U = {   // one set of uniforms, shared by every material here
        uSkyTex: { value: lut.texture }, uGlowTex: { value: glowTex }, uGlowMax: N(), uAxis: { value: new THREE.Vector2(0, 1) }, uGlowA: { value: new THREE.Vector3() }, uGlowB: { value: new THREE.Vector3() }, uFlowKm: N(),
        uFbC: V(), uFbR: N(1), uFbA: N(), uFbCol: V(), uNightSky: V(...GROUND_DISPLAY.nightSky), uTimeW: N(),
        uSunL: V(0, 1, 0), uSunE: V(), uSkyE: V(), uGlowE: V(), uFireE: V(), uFloorE: V(...GROUND_DISPLAY.nightGround), uFogCol: V(), uFogPerM: N(), uAirPerM: N(1 / 60000), uCover: N(),
        uInvVP: { value: new THREE.Matrix4() }, uSunF: V(0, 0, 1), uSunCol: V(1, 1, 1), uSunShow: N(), uStars: N(),
        uLevel: N(-11), uSea: N(), uBore: { value: new THREE.Vector4(-1e6, 1, 0, 88) }, uDrift: { value: new THREE.Vector2() }, uRough: N(0.5), uWaterAlb: V(0.05, 0.065, 0.05), uFoam: N(), uWetY: N(-11),
        uWind: N(), uGust: N(0.3), uShakeA: N(), uDown: N(), uPlants: { value: null }, uDead: { value: null },
        uLamp: V(), uYears: { value: new THREE.Vector4(0, 0, 0, 0) }, uSoot: { value: new THREE.Vector2(0, 0) }, uDeep: { value: 0 },
        uBox: V(16, 11, 16), uTravel: V(), uVel: V(0, -7, 0), uShow: N(), uLen: N(1 / 40), uCol: V(),
    };
    const glowCold = col(GLOW.spheruleK - 180), glowHot = col(GLOW.spheruleK + 220);
    const dome = new THREE.Mesh(tri, new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: U, vertexShader: 'varying vec2 vNdc; void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.99999, 1.0); }', fragmentShader: DOME_FRAG }));
    dome.frustumCulled = false; dome.renderOrder = -10; scene.add(dome);
    const groundMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG });
    const waterMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, side: THREE.DoubleSide });
    const plantMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: PLANT_VERT, fragmentShader: PLANT_FRAG, side: THREE.DoubleSide });
    const lands = new Map();
    const quad = (() => { const g = new THREE.BufferGeometry(); const seg = 5, p = [], ix = []; for (let j = 0; j <= seg; j++) p.push(-0.5, j / seg, 0, 0.5, j / seg, 0); for (let j = 0; j < seg; j++) ix.push(2 * j, 2 * j + 1, 2 * j + 2, 2 * j + 1, 2 * j + 3, 2 * j + 2); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); return g; })();
    /** The open sea in front of the shore (z < 40 m), out to where the ground's last ring is. */
    function seaGrid() {
        const N = low ? 90 : 130, M = low ? 96 : 180, pos = [], ix = [];
        for (let i = 0; i <= N; i++) for (let k = 0; k <= M; k++) { const d = i === 0 ? 0 : 6 * Math.exp((i - 1) / (N - 1) * Math.log(55000 / 6)), a = k / M * 2 * Math.PI; pos.push(Math.sin(a) * d, 0, Math.min(40, -Math.cos(a) * d)); }
        for (let i = 0; i < N; i++) for (let k = 0; k < M; k++) { const a = i * (M + 1) + k, b = a + M + 1; ix.push(a, a + 1, b, a + 1, b + 1, b); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); return g;
    }
    /** Build one landscape: ground, water, plants. Made on first use and kept. */
    function land(kind) {
        if (lands.has(kind)) return lands.get(kind);
        const L = SCENES[kind], grp = new THREE.Group(); if (!U.uPlants.value) { U.uPlants.value = paintPlants(); U.uDead.value = paintPlants(true); }
        // the ground: rings of growing width round the viewer
        const inner = low ? 96 : 150, rings = inner + 22, seg = low ? 128 : 220, pos = [], tint = [], ix = [], rOf = (i) => (i === 0 ? 0 : i <= inner ? 0.5 * (Math.exp(i / inner * Math.log(18001)) - 1) + 0.12 * i : (9000 + 0.12 * inner) * 6.1 ** ((i - inner) / 22));
        for (let i = 0; i <= rings; i++) for (let k = 0; k <= seg; k++) { const r = rOf(i), a = k / seg * 2 * Math.PI, x = Math.sin(a) * r, z = -Math.cos(a) * r, y = L.height(x, z); pos.push(x, y, z); tint.push(...L.tint(x, z, y)); }
        for (let i = 0; i < rings; i++) for (let k = 0; k < seg; k++) { const a = i * (seg + 1) + k, b = a + seg + 1; ix.push(a, a + 1, b, a + 1, b + 1, b); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 3)); g.setIndex(ix); g.computeVertexNormals();
        const n = g.attributes.normal; if (n.getY(seg * 3) < 0) for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
        const gm = new THREE.Mesh(g, groundMat); gm.material.side = THREE.DoubleSide; gm.frustumCulled = false; grp.add(gm);
        if (L.waterY > -100) {
            // the river is a strip; the sea lies on rings like the ground's, fine enough to follow the Earth's curve (one wide strip would hang under the sea bed)
            const w = L.sea ? seaGrid() : new THREE.PlaneGeometry(3000, 260, 40, 1).rotateX(-Math.PI / 2).translate(0, 0, -70);
            const wm = new THREE.Mesh(w, waterMat); wm.frustumCulled = false; wm.renderOrder = 1; grp.add(wm);
        }
        const P = [], Z = [], R = [], r = rng(4027);
        L.plants(r, (x, z, k, h) => { P.push(x, L.height(x, z) - 0.04 * h, z); Z.push(k >= 6 ? h * (k === 6 ? 1.5 : 1.7) : k === 2 || k === 3 ? h * 0.5 / BROAD : h * 0.5, k >= 6 ? h * 1.6 : h, k); R.push(r(), r()); });
        const order = Array.from({ length: P.length / 3 }, (_, i) => i).sort((a, b) => Math.hypot(P[3 * a], P[3 * a + 2]) - Math.hypot(P[3 * b], P[3 * b + 2]));   // near first: the depth test then spares what is hidden
        const pick = (A, m) => { const o = new Float32Array(A.length); order.forEach((s, i) => { for (let k = 0; k < m; k++) o[m * i + k] = A[m * s + k]; }); return o; };
        const ig = new THREE.InstancedBufferGeometry(); ig.index = quad.index; ig.setAttribute('position', quad.attributes.position); ig.setAttribute('iPos', new THREE.InstancedBufferAttribute(pick(P, 3), 3)); ig.setAttribute('iSize', new THREE.InstancedBufferAttribute(pick(Z, 3), 3)); ig.setAttribute('iRand', new THREE.InstancedBufferAttribute(pick(R, 2), 2)); ig.instanceCount = order.length;
        const pm = new THREE.Mesh(ig, plantMat); pm.frustumCulled = false; grp.add(pm);
        // the ferns of the years after, thick on open ground (drawn; later.js says when): made with the land, shown only then
        const meadow = (() => {
            const n = low ? 420 : 1100, q = rng(4099), P3 = [], Z3 = [], R3 = [];
            for (let g4 = 0; P3.length < 3 * n && g4 < 12 * n; g4++) { const a = q() * 2 * Math.PI, d = 2.6 + 150 * q() ** 1.6, x = Math.sin(a) * d, z = -Math.cos(a) * d, y = L.height(x, z); if (y < L.waterY + 1.6 || (L.sea && z < 12) || wob(1.7 * x + 40, 1.7 * z) < -0.22 + 0.3 * q()) continue; const h = 0.45 + 0.75 * q() * q(); P3.push(x, y - 0.04 * h, z); Z3.push(h * 1.5, h * 1.6, q() < 0.86 ? 6 : 7); R3.push(1 + 0.98 * q(), q()); }
            const g5 = new THREE.InstancedBufferGeometry(); g5.index = quad.index; g5.setAttribute('position', quad.attributes.position); g5.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array(P3), 3)); g5.setAttribute('iSize', new THREE.InstancedBufferAttribute(new Float32Array(Z3), 3)); g5.setAttribute('iRand', new THREE.InstancedBufferAttribute(new Float32Array(R3), 2)); g5.instanceCount = P3.length / 3;
            const w = new THREE.Mesh(g5, plantMat); w.frustumCulled = false; w.visible = false; grp.add(w); return w;
        })();
        // the wood as it looks from above it: thousands more trees, drawn only once the eye is over them (from the ground they stand behind the others)
        const grove = kind === 'plateau' ? null : (() => {
            const n = low ? 1800 : 7000, q = rng(911), P2 = new Float32Array(3 * n), Z2 = new Float32Array(3 * n), R2 = new Float32Array(2 * n); let m = 0;
            for (let g2 = 0; m < n && g2 < 9 * n; g2++) {
                const a = q() * 2 * Math.PI, d = 75 + 3900 * q() ** 1.75, x = Math.sin(a) * d, z = -Math.cos(a) * d; const y = L.height(x, z); if (L.sea ? z < 14 : y < -1.4 || Math.abs(x) + Math.abs(z) < 90) continue;
                const f = floorOf(x, z, L.sea ? 40 : 90); if (q() > (0.13 - f[0]) / 0.062 + 0.05) continue;
                const k = L.sea ? (q() < 0.35 ? 4 : q() < 0.6 ? 2 : 3) : (q() < 0.6 ? (q() < 0.5 ? 0 : 1) : (q() < 0.5 ? 2 : 3)), h = L.sea ? 9 + 11 * q() : 16 + 16 * q();
                P2.set([x, y - 0.04 * h, z], 3 * m); Z2.set([k === 2 || k === 3 ? h * 0.62 / BROAD : h * 0.6, h, k], 3 * m); R2.set([q(), q()], 2 * m); m++;
            }
            const g3 = new THREE.InstancedBufferGeometry(); g3.index = quad.index; g3.setAttribute('position', quad.attributes.position); g3.setAttribute('iPos', new THREE.InstancedBufferAttribute(P2, 3)); g3.setAttribute('iSize', new THREE.InstancedBufferAttribute(Z2, 3)); g3.setAttribute('iRand', new THREE.InstancedBufferAttribute(R2, 2)); g3.instanceCount = m;
            const w = new THREE.Mesh(g3, plantMat); w.frustumCulled = false; w.visible = false; grp.add(w); return w;
        })();
        const out = { L, grp, grove, meadow, eyeY: L.height(...L.eye) + 1.7, plants: order.length }; lands.set(kind, out); return out;
    }
    // ── falling beads and flying litter: streaks in a box that wraps round the viewer ──
    const rain = (() => { const n = low ? 3200 : GROUND_DISPLAY.streaks, r = rng(9), sd = new Float32Array(6 * n), e = new Float32Array(2 * n), p = new Float32Array(6 * n); for (let i = 0; i < n; i++) { const a = r(), b = r(), c = r(); sd.set([a, b, c, a, b, c], 6 * i); e[2 * i + 1] = 1; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('iSeed', new THREE.BufferAttribute(sd, 3)); g.setAttribute('aEnd', new THREE.BufferAttribute(e, 1)); const m = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: U, vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, transparent: true, depthWrite: false })); m.frustumCulled = false; m.renderOrder = 5; scene.add(m); return m; })();

    // ── what the kernel says at time t, written into the uniforms ──
    // While the clock runs, the slow part (the picture of the rock overhead, ~20 ms) is made a few rows a frame, so that
    // no frame waits for it; the light, the glow and the rest follow when it is whole. Paused, it is made at once.
    const job = { on: false, t: 0, row: 0, L: null, v: { opacity: new Float32Array(NA * NE), lit: new Float32Array(NA * NE) } };
    function advance(dt) {
        const pl = S.wit.place; if (S.wit.era === 'years') { compute(); return; }      // (nothing of the rock is left overhead: there is no slow part)
        if (!job.on) { const s = W.sunAt(pl, S.wit.hour, S.t); job.on = true; job.t = S.t; job.row = 0; job.L = W.dirOf(pl, s.azDeg, s.altDeg); }
        S.wit.cloud.at(job.t); const to = Math.min(NE, job.row + Math.max(6, Math.ceil(dt / 0.11 * NE)));
        if (job.t > 0) W.cloudView(S.wit.cloud, pl, job.L, { out: job.v, from: job.row, to }); job.row = to;
        if (to === NE) { job.on = false; compute(job.t, job.t > 0 ? W.smoothView(job.v) : null); }
    }
    function compute(t = S.t, made = null) {
        const wit = S.wit, pl = wit.place, a = wit.at(t, made), sun = a.sun, L = W.dirOf(pl, sun.azDeg, sun.altDeg), cloud = wit.cloud.at(t);
        S.now = a; S.L = L;
        const rock = t > 0 && S.cloud && wit.era !== 'years';
        if (rock && a.view) { view.opacity.set(a.view.opacity); view.lit.set(a.view.lit); } else { view.opacity.fill(0); view.lit.fill(0); }
        for (let i = 0; i < NA * NE; i++) { cloudPx[4 * i] = Math.round(255 * view.opacity[i]); cloudPx[4 * i + 1] = Math.round(255 * Math.sqrt(Math.min(1, view.lit[i] / W.VIEW.litShow))); cloudPx[4 * i + 3] = 255; }
        cloudTex.needsUpdate = true;
        // the Sun's light on the air for 400 km around (√-coded)
        for (let j = 0; j < NSH; j++) for (let i = 0; i < NSH; i++) { const v = rock && sun.altDeg > -8 ? W.sunThrough(cloud, pl, sun.altDeg > 0.3 ? L : W.dirOf(pl, sun.azDeg, 0.3), (i / (NSH - 1) - 0.5) * 800, (j / (NSH - 1) - 0.5) * 800) : 1; shadePx[4 * (j * NSH + i)] = Math.round(255 * Math.sqrt(v)); shadePx[4 * (j * NSH + i) + 3] = 255; }
        shadeTex.needsUpdate = true;
        let mx = 0; const gl = compute.gl ?? (compute.gl = new Float32Array(NG)); for (let i = 0; i < NG; i++) { gl[i] = t > 0 && S.glow ? W.glowUnit((i + 0.5) / NG * HALF_KM, t) : 0; mx = Math.max(mx, gl[i]); }
        for (let i = 0; i < NG; i++) { glowPx[4 * i] = mx > 0 ? Math.round(255 * Math.sqrt(gl[i] / mx)) : 0; glowPx[4 * i + 3] = 255; } glowTex.needsUpdate = true;
        S.glowMax = mx;
        S.target = W.eyeGain(Math.max(shownLux(a), (a.years?.lamp ?? 0) * GROUND_DISPLAY.lampEyeLux));
        S.dirty = false; S.redraw = true;
    }
    /** The light the picture is drawn for: the kernel's, less whatever a test hook has switched off. */
    function shownLux(a) { let x = a.lux; if (!S.glow) x -= a.glow; if (!S.cloud) x += (a.clearLux - W.STARS.lux) * a.veil.light - a.direct - a.sky; return Math.max(0, x); }
    function applyLight() {
        const a = S.now, g = S.eye * GROUND_DISPLAY.exposure, sun = a.sun, L = S.L, veil = a.veil.light, through = S.cloud ? a.sunShare : 1, left = through * veil, mu = L[2];
        const T = sunTransmittance([0, 0, EARTH_SKY.R + 0.002], L), E = skyIrradiance(mu), pl = S.wit.place, D = pl.arcDeg * Math.PI / 180;
        U.uSunL.value.set(L[1], L[2], -L[0]).normalize(); U.uSunF.value.set(...L);
        U.uSunE.value.set(...T).multiplyScalar(left * g * (sun.altDeg > -1 ? 1 : 0));
        const rockE = S.cloud ? a.cloud / W.LUX_PER_UNIT : 0, stars = a.lux > 0 ? W.STARS.lux * (1 - a.cover) * veil / W.LUX_PER_UNIT : 0;
        U.uSkyE.value.set(E[0] * left + rockE + stars, E[1] * left + 0.95 * rockE + stars, E[2] * left + 0.87 * rockE + 1.3 * stars).multiplyScalar(g);
        const gE = S.glow ? a.glow / W.LUX_PER_UNIT * g * GROUND_DISPLAY.glowShow : 0, mid = [0, 1, 2].map((k) => (glowCold.getComponent(k) + glowHot.getComponent(k)) / 2);
        U.uGlowE.value.set(mid[0] * gE, mid[1] * gE, mid[2] * gE);
        U.uGlowMax.value = S.glowMax; U.uGlowA.value.copy(glowCold).multiplyScalar(g * GROUND_DISPLAY.glowShow); U.uGlowB.value.copy(glowHot).multiplyScalar(g * GROUND_DISPLAY.glowShow);
        U.uAxis.value.set(Math.sin(D), Math.cos(D));
        const fb = a.fireball; U.uFbA.value = fb.visible ? fb.opacity : 0; U.uFbR.value = Math.max(1, fb.radiusKm); U.uFbC.value.set(6371 * Math.sin(D), 0, 6371 * (Math.cos(D) - 1));
        const fc = fb.visible ? col(fb.temperatureK) : new THREE.Vector3(1, 1, 1); U.uFbCol.value.copy(fc).multiplyScalar(Math.min(60, fb.unit * g)); U.uFireE.value.copy(fc).multiplyScalar(fb.lux / W.LUX_PER_UNIT * g);
        U.uSunCol.value.set(...T).multiplyScalar(Math.max(0.6, g)); U.uSunShow.value = left; U.uStars.value = W.STARS.lux * g > 0 ? Math.max(0, Math.min(1, (S.eye - 40) / 1500)) * (sun.altDeg < -6 ? 1 : 0) * veil * 0.9 : 0;
        // beads in the air: how far one sees is the kernel's; their colour is what lights them
        const amb = U.uSkyE.value, nf = GROUND_DISPLAY.nightGround; U.uFogPerM.value = a.beads.blockPerM; const lit = (k, x) => (0.22 * (amb.getComponent(k) + U.uGlowE.value.getComponent(k) + 0.3 * U.uSunE.value.getComponent(k)) + 0.25 * x);
        U.uFogCol.value.set(lit(0, nf[0]), lit(1, nf[1]), lit(2, nf[2])); U.uCol.value.set(2.6 * lit(0, nf[0]) + 0.02, 2.6 * lit(1, nf[1]) + 0.02, 2.4 * lit(2, nf[2]) + 0.02);
        U.uCover.value = Math.min(1, a.beads.depthMm / 2);
        lutMat.uniforms.uSun.value.set(...L); lutMat.uniforms.uVeil.value = veil; lutMat.uniforms.uGain.value = g;
        // water
        const L2 = lands.get(S.kind).L, wa = a.water, sea = !!L2.sea; U.uSea.value = sea ? 1 : 0;
        U.uLevel.value = L2.waterY + (sea ? 0 : wa.m); U.uWetY.value = L2.waterY + wa.m;
        if (sea) U.uBore.value.set(S.t - wa.startS, wa.peakS - wa.startS, wa.topM, W.GULF_ROW.flowMs);
        const rush = sea ? 0 : Math.min(1, Math.abs(wa.rateMs) / 0.012); S.rush = rush; S.rising = wa.rateMs >= 0;
        U.uRough.value = 0.42 + 1.3 * rush + 1.6 * Math.min(1, a.blast.windMs / 40) + (sea ? 0.7 : 0); U.uFoam.value = 0.75 * rush;
        U.uWaterAlb.value.set(...(sea ? [0.035, 0.075, 0.085] : [0.055 + 0.09 * rush, 0.062 + 0.05 * rush, 0.045 + 0.012 * rush]));
        // over the viewer's head: dark water full of silt (the depth is the kernel's; the murk is drawn)
        const under = wa.m + L2.waterY > lands.get(S.kind).eyeY;
        if (under) { U.uFogPerM.value = 0.16; U.uFogCol.value.set(0.016, 0.026, 0.028); U.uCol.value.set(0.10, 0.11, 0.09); }
        years(a, g);
        // wind, shaking, trees
        const wind = a.blast.windMs; U.uWind.value = Math.min(1.1, wind / 60); U.uGust.value = Math.min(1, 0.25 + wind / 30); S.shake = Math.min(1, a.sound.rumble);
        U.uShakeA.value = S.still || !S.shakeOn ? 0 : S.shake; U.uDown.value = S.t >= S.wit.blast.arrivalS + 1 ? S.wit.blast.treesDown * Math.min(1, (S.t - S.wit.blast.arrivalS) / 12) : 0;
        // falling and flying things
        const br = a.beads, fall = br.kgM2S > 0 ? Math.min(1, 0.03 + 0.97 * a.sound.beads ** 3) : 0, litter = wind > 6 ? Math.min(0.5, wind / 60) : 0; U.uShow.value = Math.max(fall, litter); rain.visible = U.uShow.value > 0.004;
        const v = br.kgM2S > 0 ? Math.min(20, W.terminalSpeed(Math.sqrt(pl.grainMm[0] * pl.grainMm[1]))) : 1.5; S.vel = under ? [0.4, -0.5, W.GULF_ROW.flowMs * 0.05] : a.years ? [0.35 * Math.sin(S.wall * 0.31), -0.9, 0.55] : [0, -v, wind * 0.42]; if (a.years) { U.uShow.value = S.flakes; rain.visible = S.flakes > 0.02; } U.uVel.value.set(...S.vel); if (under) { U.uShow.value = 0.7; rain.visible = true; }
    }
    /** The years after (later.js): snow, ice, dead wood, ferns, the lamp, and light coloured by what still hangs in the air (drawn). */
    const lampCol = new THREE.Vector3(), tint = new THREE.Vector3(), milk = new THREE.Vector3();
    function years(a, g) {
        const y = a.years; U.uYears.value.set(y?.snow ?? 0, y?.ice ?? 0, y?.bare ?? 0, y?.ferns ?? 0); U.uSoot.value.set(y?.dirt ?? 0, y?.brown ?? 0); U.uDeep.value = y?.snowM ?? 0; lutMat.uniforms.uVeilTint.value.set(1, 1, 1); lutMat.uniforms.uVeilMilk.value.set(0, 0, 0); U.uLamp.value.set(0, 0, 0); S.iced = y?.ice ?? 0; lands.get(S.kind).meadow.visible = (y?.ferns ?? 0) > 0.02;
        if (!y) { U.uLen.value = 1 / 40; U.uNightSky.value.set(...GROUND_DISPLAY.nightSky); U.uFloorE.value.set(...GROUND_DISPLAY.nightGround); return; }
        lampCol.copy(S.lampCol ??= col(SCENE.lampK)); const flick = S.still ? 1 : 1 + 0.05 * Math.sin(S.wall * 9.1) + 0.04 * Math.sin(S.wall * 13.7 + 1); U.uLamp.value.copy(lampCol).multiplyScalar(SCENE.lampCd * y.lamp * flick / W.LUX_PER_UNIT * g);
        // a haze that scatters takes from the beam and gives to the sky; the light that arrives is the same (later.js WINTER_SCENE.milk, drawn)
        if (y.milk > 0) { const mu = Math.max(0, S.L[2]); milk.copy(U.uSunE.value).multiplyScalar(mu * y.milk); U.uSunE.value.multiplyScalar(1 - y.milk); U.uSkyE.value.add(milk); lutMat.uniforms.uVeilMilk.value.copy(milk).multiplyScalar(1 / (Math.PI * g)); }
        const v = 1 - y.light; tint.set(1 - (1 - y.tint[0]) * v, 1 - (1 - y.tint[1]) * v, 1 - (1 - y.tint[2]) * v); lutMat.uniforms.uVeilTint.value.copy(tint); for (const u of [U.uSunE, U.uSkyE, U.uSunCol]) u.value.multiply(tint);
        // the Sun's disc through the dust: dull until much of the light is back
        U.uSunShow.value = y.light ** 1.6;
        // in the dark the faint even light that is always drawn is turned well down: the lamp is what one sees by
        const floor = 1 - 0.72 * y.lamp; U.uNightSky.value.set(...GROUND_DISPLAY.nightSky).multiplyScalar(floor * (1 - 0.5 * y.lamp)); U.uFloorE.value.set(...GROUND_DISPLAY.nightGround).multiplyScalar(floor);
        // what falls: thin snow and soot while it is freezing, ash-grey (the amount is drawn)
        S.flakes = !S.wit.seasons ? (y.yr < 7 ? 0.10 + 0.45 * y.snow * (1 - ramp(0.5, 0.95, y.light)) : 0) : Math.max(y.winter === 'sulfur' ? 0 : 0.10 * (1 - ramp(0.5, 0.95, y.light)), 0.42 * (1 - ramp(-2, 2, y.tempC))); U.uLen.value = 1 / 22;
    }
    const ramp = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    const clampPitch = (p) => Math.max(-55, Math.min(88, p));
    /** Turn the head to where the story is (one eased turn; a drag cancels it). */
    function lookAt(id, { instant = false } = {}) {
        if (!S.wit || S.look === id) return; S.look = id;
        let to = LOOK[id] ?? LOOK.before;
        if (to === 'sunback') { const s = S.wit.at(S.t).sun; to = [((s.azDeg - S.wit.place.toCraterDeg + 540) % 360 - 180) * 0.8, Math.max(10, Math.min(27, s.altDeg - 20))]; }      // the Sun and the ground under it, both in the picture
        if (to === 'sun') { const s = W.sunAt(S.wit.place, S.wit.hour, S.t), az = ((s.azDeg - S.wit.place.toCraterDeg + 540) % 360) - 180; to = [Math.max(-70, Math.min(70, az * 0.75)), Math.max(12, Math.min(38, s.altDeg - 14))]; }
        if (instant || S.still) { S.yaw = to[0]; S.pitch = to[1]; S.turn = null; } else S.turn = { from: [S.yaw, S.pitch], to, t0: null, s: 2.2 };
        S.redraw = true;
    }
    const ownFov = () => (canvas.clientWidth < 620 ? GROUND_DISPLAY.fovPhoneDeg : GROUND_DISPLAY.fovDeg) * S.zoom;
    function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; camera.aspect = w / h; camera.fov = ownFov(); camera.updateProjectionMatrix(); S.redraw = true; }
    function pose(dt) {
        if (S.turn) { S.turn.t0 ??= S.wall; const u = Math.min(1, (S.wall - S.turn.t0) / S.turn.s), e = u * u * (3 - 2 * u); S.yaw = S.turn.from[0] + (S.turn.to[0] - S.turn.from[0]) * e; S.pitch = S.turn.from[1] + (S.turn.to[1] - S.turn.from[1]) * e; if (u >= 1) S.turn = null; }
        const up = S.rise ? Math.max(0, S.rise.hM - 1.7) : 0;
        const a = S.now, L = lands.get(S.kind), k = Math.PI / 180, q = S.still || !S.shakeOn ? 0 : GROUND_DISPLAY.shakeDeg * Math.max(0, 1 - up / 20), w = S.wall, sh = a?.shake;      // (off the ground one does not feel it)
        let rx = 0, rz = 0, dy = 0;
        if (sh && q > 0) {
            const quick = Math.min(1, (S.shake ?? 0)) * (sh.waves === 'surface' ? 0.45 : 1), roll = sh.R > 0 ? sh.displacementM / Math.max(0.05, S.wit.w.displacementM) * Math.min(1, S.shake) : 0;
            rx = q * (0.35 * quick * (Math.sin(w * 23) + Math.sin(w * 31.7 + 1)) / 2 + 0.8 * roll); rz = q * (0.35 * quick * (Math.sin(w * 19.3 + 2) + Math.sin(w * 37.1)) / 2 + 1.1 * roll); dy = 0.03 * quick * Math.sin(w * 27) + 0.12 * roll;
            const jolt = S.t - S.wit.blast.arrivalS; if (jolt > 0 && jolt < 240) { const j = Math.min(1, a.sound.blast) * Math.exp(-jolt / 60); rx += 1.6 * j * Math.sin(w * 29); rz += 1.3 * j * Math.sin(w * 34 + 1); }
        }
        const yaw = S.rise ? S.rise.pose.tilt.yaw : S.yaw, pitch = S.rise ? S.rise.pose.tilt.pitch : S.pitch;
        if (S.rise) { camera.fov = S.rise.pose.fovDeg; camera.near = Math.max(0.08, 0.05 * up); camera.updateProjectionMatrix(); }
        if (L.grove) L.grove.visible = up > 8;
        camera.position.set(0, L.eyeY + dy + up, 0); camera.rotation.set((pitch + rx) * k, -yaw * k, rz * k); camera.updateMatrixWorld(true);
        U.uInvVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    }
    /** Draw one frame. `snap` skips the eye's adaptation (scrubbing while paused, tests). */
    function draw(dt, snap = false) {
        if (S.dirty) compute();
        const want = S.target; S.eye = snap || S.eye == null ? want : Math.exp(Math.log(S.eye) + (Math.log(want) - Math.log(S.eye)) * (1 - Math.exp(-dt / GROUND_DISPLAY.eyeS)));
        applyLight();
        S.wall += dt; S.flowKm = (S.flowKm + 4.2 * dt) % 26000; U.uTimeW.value = S.wall % 3600; U.uFlowKm.value = S.flowKm;
        const L = lands.get(S.kind).L, f = S.rush > 0.02 ? L.inland.map((x) => x * S.rush * (S.rising ? 1 : -0.7)) : L.flow.map((x) => x * (1 - (S.iced ?? 0))); S.drift[0] += f[0] * dt; S.drift[1] += f[1] * dt; U.uDrift.value.set(S.drift[0] % 5000, S.drift[1] % 5000);
        for (let k = 0; k < 3; k++) S.travel[k] = (S.travel[k] + (S.vel?.[k] ?? 0) * dt) % 176; U.uTravel.value.set(...S.travel.map((x) => x + 176));
        pose(dt);
        const te = renderer.toneMappingExposure, tm = renderer.toneMapping, share = S.rise ? S.rise.ground : 1;
        // on the way up the planet is drawn first, from the same eye; what is left of this picture goes over it
        if (S.rise && share < 1) { const g = S.eye * GROUND_DISPLAY.exposure, nf = GROUND_DISPLAY.nightGround; S.rise.drawPlanet({ gain: g, white: shownLux(S.now) / W.LUX_PER_UNIT * g + lumOf(nf), glow: g * GROUND_DISPLAY.glowShow }); }
        if (share > 0) {
            renderer.toneMapping = THREE.NoToneMapping; renderer.setRenderTarget(lut); renderer.render(lutScene, lutCam); renderer.setRenderTarget(null); renderer.toneMapping = tm; renderer.toneMappingExposure = 1;
            if (share >= 1) renderer.render(scene, camera);
            else {
                const w = renderer.domElement.width, h = renderer.domElement.height; over ??= overlay(); if (over.rt.width !== w || over.rt.height !== h) over.rt.setSize(w, h);
                renderer.setRenderTarget(over.rt); renderer.render(scene, camera); renderer.setRenderTarget(null);
                over.mat.uniforms.uShare.value = share; const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(over.scene, lutCam); renderer.autoClear = ac;
            }
        }
        renderer.toneMappingExposure = te;
        S.redraw = false; S.frames++;
    }
    let over = null;
    /** This picture as a sheet laid over another: drawn in linear light into a target of its own, then through the same tone curve, `uShare` opaque. */
    function overlay() {
        const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: low ? 0 : 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        const mat = new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { uMap: { value: rt.texture }, uShare: { value: 1 } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
            fragmentShader: 'varying vec2 vUv; uniform sampler2D uMap; uniform float uShare; void main() { gl_FragColor = vec4(texture2D(uMap, vUv).rgb, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\ngl_FragColor.a = uShare; }' });
        const sc = new THREE.Scene(); sc.add(Object.assign(new THREE.Mesh(tri, mat), { frustumCulled: false })); return { rt, mat, scene: sc };
    }
    // ── looking round ──
    let drag = null; const touches = new Map();
    const down = (e) => { if (!S.on) return; touches.set(e.pointerId, e); drag = { x: e.clientX, y: e.clientY }; try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ } };
    const move = (e) => {
        if (!S.on || !touches.has(e.pointerId)) return;
        if (touches.size === 2) { const o = [...touches.values()].find((q) => q.pointerId !== e.pointerId), a = touches.get(e.pointerId), d0 = Math.hypot(a.clientX - o.clientX, a.clientY - o.clientY), d1 = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY); touches.set(e.pointerId, e); if (d0 > 10) { zoom(d0 / d1); } return; }
        touches.set(e.pointerId, e); if (!drag) return;
        const k = camera.fov / canvas.clientHeight; if (S.rise) { S.rise.onDrag((e.clientX - drag.x) * k, (e.clientY - drag.y) * k); drag = { x: e.clientX, y: e.clientY }; hand(); return; } S.yaw -= (e.clientX - drag.x) * k; S.pitch = clampPitch(S.pitch + (e.clientY - drag.y) * k); drag = { x: e.clientX, y: e.clientY }; hand();
    };
    const up = (e) => { touches.delete(e.pointerId); drag = null; };
    const hand = () => { S.turn = null; S.redraw = true; onLook?.(); };
    /** The lens on the ground; zooming out past it, or anywhere above the ground, is height (the page's: `onWheel` says whether it took it). */
    function zoom(f) { if ((S.rise || (f > 1 && S.zoom >= 1)) && onWheel?.(f)) return; S.zoom = Math.max(0.35, Math.min(1.25, S.zoom * f)); resize(); }
    const wheel = (e) => { if (!S.on) return; e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); };
    const key = (e) => { if (!S.on) return; const s = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (!s) return; e.preventDefault(); if (S.rise) { S.rise.onDrag(-s[0] * 1.5, s[1] * 1.5); hand(); return; } S.yaw += s[0]; S.pitch = clampPitch(S.pitch + s[1]); hand(); };
    canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('wheel', wheel, { passive: false }); canvas.addEventListener('keydown', key);

    return {
        enter(wit) { S.wit = wit; S.kind = wit.place.scene; const l = land(S.kind); for (const [k, x] of lands) { if (!x.grp.parent) scene.add(x.grp); x.grp.visible = k === S.kind; } S.on = true; S.dirty = true; S.now = null; job.on = false; S.eye = null; S.look = null; S.yaw = 0; S.pitch = 9; S.zoom = 1; S.rise = null; camera.near = 0.08; resize(); return l.plants; },
        leave() { S.on = false; touches.clear(); drag = null; },
        get on() { return S.on; },
        setTime(t, { playing = false } = {}) { if (t === S.t && !S.dirty && !!playing === S.playing) return; S.t = t; S.playing = playing; S.dirty = true; },
        lookAt, resize, zoom,
        /** Lift the eye: { hM, pose (ascent.js climbPose), ground (this picture's share), drawPlanet({ gain }), onDrag(dx°, dy°) }; null puts it back on the ground. */
        setRise(x) { const was = !!S.rise; S.rise = x; S.redraw = true; if (!x && was) { camera.near = 0.08; resize(); } },
        get ownFovDeg() { return ownFov(); },
        /** One animation frame. Everything near moves all the time, so the view is drawn every frame it is seen. */
        frame(now) {
            const dt = S.last ? Math.min(0.1, (now - S.last) / 1000) : 0.016; S.last = now;
            if (S.playing && S.now && S.dirty) { advance(dt); S.dirty = false; draw(dt); return; }
            job.on = false;
            draw(dt, S.dirty && !S.playing);
        },
        /** test hook: draw now, with the eye already adapted. */
        renderNow() { S.dirty = true; draw(0, true); },
        /** Paint what is on the screen once more (the film copies it for a dissolve): nothing is worked out again. */
        repaint() { if (!S.now) { S.dirty = true; draw(0, true); return; } const d = S.dirty; S.dirty = false; draw(0); S.dirty = d; },
        look(yaw, pitch) { S.yaw = yaw; S.pitch = clampPitch(pitch); S.turn = null; S.redraw = true; },
        setShake(on) { S.shakeOn = !!on; },
        /** test hooks: take away the rock overhead, or the glowing layer (the browser gate's controls). */
        setCloud(on) { S.cloud = !!on; S.dirty = true; }, setGlow(on) { S.glow = !!on; S.dirty = true; },
        /** test hook: where a direction (degrees right of the crater, degrees up) lands on the canvas, in CSS px; null behind the viewer. */
        screenAt(azRel, el) { const a = azRel * Math.PI / 180, e = el * Math.PI / 180, v = new THREE.Vector3(Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)).multiplyScalar(5000).add(camera.position); const f = v.clone().sub(camera.position).applyQuaternion(camera.quaternion.clone().invert()); if (f.z > 0) return null; v.project(camera); return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight }; },
        get state() { return { on: S.on, place: S.wit?.place.key ?? null, hour: S.wit?.hour ?? null, t: S.t, yaw: S.yaw, pitch: S.pitch, turning: !!S.turn, frames: S.frames, eye: S.eye, fov: camera.fov, still: S.still, shake: S.shake ?? 0, waterY: U.uLevel.value, wind: U.uWind.value, down: U.uDown.value, rain: rain.visible ? U.uShow.value : 0, sunShow: U.uSunShow.value, glowMax: U.uGlowMax.value, stars: U.uStars.value, cover: U.uCover.value, tilt: [camera.rotation.x, camera.rotation.z], years: S.now?.years ? { snow: U.uYears.value.x, ice: U.uYears.value.y, bare: U.uYears.value.z, ferns: U.uYears.value.w, deep: U.uDeep.value, lamp: U.uLamp.value.x, flakes: rain.visible ? S.flakes : 0 } : null, under: !!S.wit && S.wit.era !== 'years' && W.waterAt(S.wit.place, S.wit.w, S.t).m + lands.get(S.kind).L.waterY > lands.get(S.kind).eyeY }; },
        get now() { return S.now; },
    };
}
