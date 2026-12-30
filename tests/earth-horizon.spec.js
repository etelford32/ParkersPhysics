/**
 * earth-horizon.spec.js — the edge of EarthView's planet, on the page's own
 * canvas (EARTHVIEW_VISUALS_PLAN.md Step 3). Ten camera poses over a planted
 * world of broken cloud, the Sun high over the horizon being looked at.
 *
 *   1. The outline is a smooth curve to a pixel: clouds stand IN the air.
 *   2. Nothing dark inside the lit horizon.
 *   3. No brown rim: cloud down the limb fades into blue air.
 *   4. The stars are where the catalogue has them.
 *
 * NEGATIVE CONTROL: `__evLimb(false)` is the edge as drawn until 2026-12-28
 * (half-resolution cloud edge, clouds stretched more than the air, the cloud's
 * own air rule), same page, same poses: it must fail 1 (from low orbit) and 3.
 * Seen only on a software renderer.
 */
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { boot } from './helpers/earthview-harness.mjs';
import { decodePng } from './helpers/cloud-source.mjs';
import { toneCode } from '../js/cloud-tone.js';
import { starDirection } from '../js/earth-star-field.js';

test.describe.configure({ timeout: 420_000, mode: 'parallel' });
const D = Math.PI / 180, W = 720, H = 360;

/** Broken cloud everywhere: 1.5° cells, a third of them clear, tops from low to high. */
const MOSAIC = (() => {
    const px = new Uint8Array(W * H * 4), h = (a, b, c) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const a = Math.floor(i / 3), b = Math.floor(j / 3), e = h(a, b, 1) < 0.33 ? 0 : 0.25 + 0.65 * h(a, b, 2);
        px.set([Math.round(255 * toneCode(e)), 0, Math.round(200 * h(a, b, 3)), 255], (j * W + i) * 4);
    }
    return Buffer.from(px).toString('base64');
})();
/** km up, degrees below the horizontal, lens, latitude, heading. */
const POSES = [
    [250, 14, 45, -20, 90], [400, 14, 45, -20, 90], [400, 19, 45, 35, 0], [400, 17, 25, 10, 200], [800, 26, 45, -45, 120],
    [1500, 34, 45, 5, 300], [3000, 47, 45, 50, 45], [6000, 60, 40, 0, 180], [12000, 72, 30, -30, 270], [16000, 74, 30, 20, 10],
];

async function shot(page, name = '') {
    await page.evaluate(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r)); });
    const png = await page.locator('#c').screenshot({ timeout: 120_000 });
    if (process.env.HZ_SHOTS && name) writeFileSync(`${process.env.HZ_SHOTS}/${name}.png`, png);
    return decodePng(png);
}
/** The planet's edge in a frame: outline residual (px, rms), darkest pixel inside it, share of brown. */
function edge(im) {
    const { width: w, height: h, data: d } = im, at = (x, y) => (y * w + x) * 4, top = [];
    const lit = (x, y) => Math.max(d[at(x, y)], d[at(x, y) + 1], d[at(x, y) + 2]) > 60;
    for (let x = 2; x < w - 2; x += 1) {
        for (let y = 0; y < h * 0.8; y++) {
            let n = 0; while (n < 14 && lit(x, y + n)) n++;             // longer than any star is tall
            if (n === 14) { if (y > 2) top.push([x, y]); break; }
        }
    }
    if (top.length < w * 0.2) return null;
    // A circle seen in perspective, over one frame: a quartic follows it to a hundredth of a pixel.
    const u = (x) => (x - w / 2) / (w / 2), N = 5, A = Array.from({ length: N }, () => new Array(N + 1).fill(0));
    for (const [x, y] of top) for (let r = 0; r < N; r++) { for (let c = 0; c < N; c++) A[r][c] += u(x) ** (r + c); A[r][N] += y * u(x) ** r; }
    for (let i = 0; i < N; i++) { const p = A[i][i]; for (let c = i; c <= N; c++) A[i][c] /= p; for (let r = 0; r < N; r++) if (r !== i) { const f = A[r][i]; for (let c = i; c <= N; c++) A[r][c] -= f * A[i][c]; } }
    let s = 0, dark = 255, brown = 0, n = 0;
    for (const [x, y] of top) {
        const fit = A.reduce((q, r, i) => q + r[N] * u(x) ** i, 0); s += (y - fit) ** 2;
        for (let k = 2; k < 22 && y + k < h; k++) { const o = at(x, y + k); dark = Math.min(dark, Math.max(d[o], d[o + 1], d[o + 2])); if (k < 14) { n++; if (d[o] > d[o + 2] + 6) brown++; } }
    }
    return { cols: top.length, rough: Math.sqrt(s / top.length), dark, brown: brown / n };
}

for (const [half, poses] of [['low', POSES.slice(0, 5)], ['high', POSES.slice(5)]]) test(`five ${half} horizons: smooth to a pixel, nothing dark, no brown rim`, async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    await page.addInitScript(() => {
        for (const e of ['satellite-update', 'satellite-motion', 'satellite-time']) window.addEventListener(e, (x) => { if (window.__plant && !window.__planting) x.stopImmediatePropagation(); }, { capture: true });
    });
    const errors = await boot(page, '?verdict=0&volumetric=1&cloud_quality=1&cloud_steps=24', { clouds: true, lights: false });
    await page.waitForFunction(() => !!window.__evTestPose && !!window.__evLimb && window.__evStars?.().status === 'ready', null, { timeout: 120_000 });
    await page.evaluate(async ({ b64, W, H }) => {
        document.querySelector('.pp-consent-banner')?.remove();
        document.head.insertAdjacentHTML('beforeend', '<style>body *{visibility:hidden!important} #c{visibility:visible!important}</style>');
        const lyr = document.getElementById('lyr-atm'); if (lyr && !lyr.checked) { lyr.checked = true; lyr.dispatchEvent(new Event('change', { bubbles: true })); }
        const THREE = await import('three');
        const t = new THREE.DataTexture(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), W, H, THREE.RGBAFormat);
        t.wrapS = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
        window.__plant = true; window.__planting = true;
        window.dispatchEvent(new CustomEvent('satellite-update', { detail: { compositeTex: t, source: 'planted', mode: 'live', weight: 1, frameTimeMs: window.__evCloudTime().simTimeMs, describe: '', diag: {} } }));
        window.__planting = false;
    }, { b64: MOSAIC, W, H });

    const rows = [];
    for (const [km, pitch, fov, lat, head] of poses) {
        await page.evaluate(({ km, pitch, fov, lat, head, D }) => {
            const la = lat * D, n = [Math.cos(la), Math.sin(la), 0], e = [0, 0, -1], no = [-Math.sin(la), Math.cos(la), 0], r = 1 + km / 6371;
            const go = n.map((_, i) => no[i] * Math.cos(head * D) + e[i] * Math.sin(head * D)), f = n.map((v, i) => go[i] * Math.cos(pitch * D) - v * Math.sin(pitch * D));
            window.__evTestPose({ pos: n.map((v) => v * r), look: n.map((v, i) => v * r + f[i]), up: n, fov });
            const s = Math.acos(1 / r) * 0.8;                 // the Sun high over the horizon looked at
            window.__evSetSunDir(...n.map((v, i) => v * Math.cos(s) + go[i] * Math.sin(s)));
        }, { km, pitch, fov, lat, head, D });
        const row = { km };
        for (const on of [true, false]) { await page.evaluate((on) => window.__evLimb(on), on); row[on ? 'now' : 'was'] = edge(await shot(page, `hz-${km}-${on ? 'now' : 'was'}`)); }
        await page.evaluate(() => window.__evLimb(true));
        rows.push(row);
        const p = (e) => (e ? `rough ${e.rough.toFixed(2)} dark ${e.dark} brown ${(100 * e.brown).toFixed(0)} %` : 'no edge');
        console.log(`MEASURE ${km} km: now ${p(row.now)} | control ${p(row.was)}`);
    }
    expect(rows.every((r) => r.now), 'every pose shows the horizon').toBe(true);
    for (const { km, now } of rows) {
        expect(now.rough, `outline at ${km} km`).toBeLessThan(1);
        expect(now.dark, `darkest pixel inside the horizon at ${km} km`).toBeGreaterThan(50);
        expect(now.brown, `brown at ${km} km`).toBeLessThan(0.05);
    }
    const mean = (k, f) => rows.reduce((s, r) => s + (r[k]?.[f] ?? 0), 0) / rows.length;
    // (from far off the old outline was a pixel out as well, but so is a quartic's fit of a whole circle)
    if (half === 'low') expect(mean('was', 'rough'), 'control: the old outline is rougher').toBeGreaterThan(4 * mean('now', 'rough'));
    expect(mean('was', 'brown'), 'control: the old rim is brown').toBeGreaterThan(mean('now', 'brown') + 0.1);
    expect(errors.filter((e) => /shader|GLSL|WebGLProgram|ERROR/i.test(e))).toEqual([]);
});

test('the stars are the real ones, in their real places', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await boot(page, '?verdict=0&volumetric=0', { clouds: false, lights: false });
    await page.waitForFunction(() => !!window.__evTestPose && window.__evStars?.().status === 'ready', null, { timeout: 120_000 });
    await page.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style>body *{visibility:hidden!important} #c{visibility:visible!important}</style>'));
    const S = JSON.parse(readFileSync(new URL('../data/skyview/sky-catalog.json', import.meta.url))).stars;
    const orion = starDirection(84, 0);                       // from the far side of Earth, looking away at Orion
    await page.evaluate((o) => window.__evTestPose({ pos: o.map((v) => v * 4), look: o.map((v) => v * 8), up: [0, 1, 0], fov: 50 }), orion);
    const im = await shot(page, 'hz-stars');
    const bright = S.mag.map((m, i) => [m, i]).filter(([m]) => m < 2.6);
    const glow = async (mirror) => {
        let hit = 0, n = 0;
        for (const [, i] of bright) {
            const d = starDirection(mirror ? 168 - S.ra[i] : S.ra[i], S.dec[i]);
            const p = await page.evaluate((d) => window.__evStars().project(d), d);
            if (!p || p[0] < 6 || p[1] < 6 || p[0] > im.width - 6 || p[1] > im.height - 6) continue;
            n++; let m = 0;
            for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const o = (Math.round(p[1] + y) * im.width + Math.round(p[0] + x)) * 4; m = Math.max(m, im.data[o], im.data[o + 1], im.data[o + 2]); }
            if (m > 70) hit++;
        }
        return { hit, n };
    };
    const now = await glow(false), mirror = await glow(true);
    console.log(`MEASURE stars: ${now.hit} of ${now.n} bright stars found at their place, ${mirror.hit} of ${mirror.n} in a mirrored sky`);
    expect(now.n).toBeGreaterThan(9);
    expect(now.hit).toBe(now.n);
    expect(mirror.hit, 'control: a mirrored sky').toBeLessThan(mirror.n * 0.4);
});

test('the strip is drawn as a ring that covers it, and little else', async ({ page }) => {
    await page.route(/\/__ring$/, (r) => r.fulfill({ contentType: 'text/html', body: '<script type="importmap">{"imports":{"three":"/js/vendor/three-0.160.0/three.module.js"}}</script>' }));
    await page.goto('/__ring');
    const rows = await page.evaluate(async () => {
        const { horizonStrip, ringPoints } = await import('/js/cloud-volume.js');
        return [1.002, 1.01, 1.06, 1.3, 3.5].map((d) => {
            const px = 0.0015, strip = horizonStrip(d, 1, 1.003 + 0.0022 * 5, px), cam = [d * 0.36, d * 0.48, d * 0.8], P = ringPoints(new Array(6 * 161), cam, strip, px, 0.3);
            // How close the sight line through a point comes to the planet's centre, and how far that line is from straight down.
            const at = (i) => { const v = [0, 1, 2].map((k) => P[i * 3 + k] - cam[k]), l = Math.hypot(...v), c = -(v[0] * cam[0] + v[1] * cam[1] + v[2] * cam[2]) / (l * d); return { psi: Math.acos(c), b: d * Math.sqrt(1 - c * c) }; };
            // The middle of a segment is where its straight outer edge cuts in deepest.
            const mid = (i, j) => { for (let k = 0; k < 3; k++) P[k] = (P[i * 3 + k] + P[j * 3 + k]) / 2; return at(0); };
            const inner = at(20), outer = at(21), sag = mid(21, 23);
            return { d, lo: strip.lo, hi: strip.hi, inner: inner.b, outer: outer.psi >= Math.PI / 2 ? null : outer.b, sag: sag.psi >= Math.PI / 2 ? null : sag.b, slack: Math.max(0, strip.lo - inner.b) / (strip.hi - strip.lo) };
        });
    });
    for (const r of rows) {
        expect(r.inner, `inner edge from ${r.d}`).toBeLessThanOrEqual(r.lo + 1e-9);
        if (r.sag !== null && r.hi < r.d) expect(r.sag, `outer edge from ${r.d}`).toBeGreaterThanOrEqual(r.hi - 1e-9);
        expect(r.slack, 'not much drawn below it').toBeLessThan(0.4);
    }
});
