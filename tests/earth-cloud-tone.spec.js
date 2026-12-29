/**
 * earth-cloud-tone.spec.js — thin cloud is dim, a storm core bright, on both
 * cloud renderers; and an observed cloud is carried by its own measured motion.
 * Final pixels, through the page's tone curve.
 *
 * Four square patches of cloud with known reflectance are put into the page's
 * own satellite texture over the equator, the Sun overhead.
 *   control 1: `?cloudtone=legacy` draws them nearly alike;
 *   control 2: with no motion measured, an eastward and a westward hour look the same.
 */
import { test, expect } from '@playwright/test';
import { boot } from './helpers/earthview-harness.mjs';
import { decodePng } from './helpers/cloud-source.mjs';
import { toneCode } from '../js/cloud-tone.js';

test.describe.configure({ timeout: 420_000 });
const PATCH = [0.1, 0.3, 0.6, 0.9], LON = [-168, -158, -148, -130], W = 720, H = 360;

/** The planted world: clear and fully observed, four 6° patches on the equator. */
function mosaic() {
    const px = new Array(W * H * 4);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const lat = 90 - (j + 0.5) / 2, lon = -180 + (i + 0.5) / 2, k = LON.findIndex((l) => Math.abs(lon - l) < 3 && Math.abs(lat) < 3);
        // A fifth patch: one even sheet whose top runs from as warm as this warm sea to 20 K colder.
        const ramp = Math.abs(lon + 150) < 3 && Math.abs(lat - 12) < 3;
        px.splice((j * W + i) * 4, 4, ...(ramp ? [Math.round(255 * toneCode(0.5)), 0, Math.round(24 + 7 * (lon + 150)), 255] : k < 0 ? [0, 0, 0, 255] : [Math.round(255 * toneCode(PATCH[k])), 0, 70, 255]));
    }
    return px;
}
const MOSAIC = mosaic();

async function stage(page, query) {
    // The page's own satellite feed may land late on a slow machine: once the planted world is in, it is not let through.
    await page.addInitScript(() => {
        for (const e of ['satellite-update', 'satellite-motion', 'satellite-time']) window.addEventListener(e, (x) => { if (window.__plant && !window.__planting) x.stopImmediatePropagation(); }, { capture: true });
    });
    const errors = await boot(page, query, { clouds: true, lights: false });
    await page.waitForFunction(() => !!window.__evTestPose && !!window.__evCloudMotion, null, { timeout: 120_000 });
    await page.evaluate(async ({ px, W, H }) => {
        document.querySelector('.pp-consent-banner')?.remove();
        const THREE = await import('three');
        const t = new THREE.DataTexture(new Uint8Array(px), W, H, THREE.RGBAFormat);
        t.wrapS = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
        window.__plant = (hours, motion) => {
            const now = window.__evCloudTime().simTimeMs;
            window.__planting = true;
            window.dispatchEvent(new CustomEvent('satellite-update', { detail: { compositeTex: t, source: 'planted', mode: 'live', weight: 1, frameTimeMs: now - hours * 3_600_000, describe: '', diag: {} } }));
            window.dispatchEvent(new CustomEvent('satellite-motion', { detail: motion && { hour: String(motion), cols: 2, rows: 2, tracked: 4, texels: new Uint8Array([0, 0, 0, 0].flatMap(() => [Math.round(127 + (127 * motion) / 80), 127, 255, 255])) } }));
            window.__planting = false;
        };
        const D = Math.PI / 180, lo = -150 * D, rot = window.__evEarthRot(), c = Math.cos(rot), s = Math.sin(rot), f = [Math.cos(lo), 0, -Math.sin(lo)];
        const up = [f[0] * c + f[2] * s, 0, -f[0] * s + f[2] * c];
        window.__evTestPose({ pos: up.map((v) => v * 2.4), look: [0, 0, 0], fov: 30 });
        window.__evSetSunDir(...up);
    }, { px: MOSAIC, W, H });
    return errors;
}
async function shot(page, hours = 0, motion = null) {
    await page.evaluate(async ({ hours, motion }) => {
        window.__plant(hours, motion);
        const t0 = performance.now(); let n = 0;
        while (n < 6 || performance.now() - t0 < 2500) { await new Promise((r) => requestAnimationFrame(r)); n++; }
    }, { hours, motion });
    const im = decodePng(await page.locator('#c').screenshot({ timeout: 120_000 }));
    return (x, y) => { const o = (Math.round(y) * im.width + Math.round(x)) * 4; return [im.data[o], im.data[o + 1], im.data[o + 2], im.width, im.height]; };
}
/** Pixel column of longitude `lon` on the equator, seen from 2.4 R over 150° W with a 30° lens. */
function column(lon, w, h) {
    const a = ((lon + 150) * Math.PI) / 180, f = h / 2 / Math.tan((15 * Math.PI) / 180);
    return w / 2 + (f * Math.sin(a)) / (2.4 - Math.cos(a));
}
function levels(at) {
    const [, , , w, h] = at(0, 0);
    return LON.map((l) => { let s = 0, n = 0; for (let d = -1.5; d <= 1.5; d += 0.5) for (const y of [-6, 0, 6]) { const p = at(column(l + d, w, h), h / 2 + y); s += Math.min(p[0], p[1], p[2]); n++; } return s / n; });
}
/** Brightness-weighted middle of the brightest patch, in degrees of longitude. */
function middle(at) {
    const [, , , w, h] = at(0, 0);
    let s = 0, m = 0;
    for (let l = -139; l <= -121; l += 0.1) { const p = at(column(l, w, h), h / 2), v = Math.max(0, Math.min(p[0], p[1], p[2]) - 150); s += v * l; m += v; }
    return s / m;
}

for (const [kind, query] of [['flat', '?verdict=0&volumetric=0'], ['3-D', '?verdict=0&volumetric=1&cloud_quality=1&cloud_steps=24']]) {
    test(`${kind}: a cloud is as bright as it is thick, and moves with its own motion`, async ({ page }) => {
        const errors = await stage(page, query);
        const at = await shot(page), now = levels(at);
        console.log(`MEASURE ${kind} levels`, now.map((x) => x.toFixed(0)).join(' '));
        for (let i = 1; i < 4; i++) expect(now[i], `thicker is brighter (${PATCH[i]})`).toBeGreaterThan(now[i - 1] + 8);
        expect(now[3] - now[0]).toBeGreaterThan(80);
        expect(now[3], 'and a storm core stays white').toBeGreaterThan(185);
        expect(now[2], 'an ordinary deck is not').toBeLessThan(215);

        // One sheet, one brightness, though its top crosses the temperature of the ground. Read as '0 km' there, the
        // height jumped to 2 km beside neighbours squashed flat: with that rule back this measured 0.52.
        const [, , , w0, h0] = at(0, 0), sheet = [];
        for (let l = -2; l <= 2; l += 0.25) {
            let q = 0; const a = (l * Math.PI) / 180, b = (12 * Math.PI) / 180, k = h0 / 2 / Math.tan((15 * Math.PI) / 180) / (2.4 - Math.cos(b) * Math.cos(a));
            for (const y of [-8, -4, 0, 4, 8]) { const p = at(w0 / 2 + k * Math.cos(b) * Math.sin(a), h0 / 2 - k * Math.sin(b) + y); q += Math.min(p[0], p[1], p[2]) / 5; }
            sheet.push(q);
        }
        const mid = [...sheet].sort((a, b) => a - b)[sheet.length >> 1];
        console.log(`MEASURE ${kind} sheet ${sheet.map((v) => v.toFixed(0)).join(' ')} darkest/middle ${(Math.min(...sheet) / mid).toFixed(2)}`);
        expect(Math.min(...sheet) / mid, 'no dark line across an even sheet').toBeGreaterThan(0.8);

        // Two hours at 40 m/s is 288 km, 2.6° at the equator.
        const east = middle(await shot(page, 2, 40)), west = middle(await shot(page, 2, -40)), none = middle(await shot(page, 2, null));
        console.log(`MEASURE ${kind} drift: east ${east.toFixed(2)} west ${west.toFixed(2)} unmeasured ${none.toFixed(2)}`);
        expect(east - west).toBeGreaterThan(3.9); expect(east - west).toBeLessThan(6.5);
        expect(errors.filter((e) => /shader|GLSL|WebGLProgram/i.test(e))).toEqual([]);
    });
    test(`${kind}, control: the old look draws thin and thick alike`, async ({ page }) => {
        await stage(page, `${query}&cloudtone=legacy`);
        const old = levels(await shot(page));
        console.log(`MEASURE ${kind} legacy levels`, old.map((x) => x.toFixed(0)).join(' '));
        expect(old[2], 'an ordinary deck was already white').toBeGreaterThan(215);
        expect(old[3] - old[1]).toBeLessThan(80);
    });
}
