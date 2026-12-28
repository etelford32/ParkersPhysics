/**
 * earth-cloud-relief.spec.js — EarthView's clouds have a lit side and a shaded
 * one, and the air along the limb is marched, not painted (2026-12-27).
 *
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx playwright test tests/earth-cloud-relief.spec.js --workers=1 --trace off
 *
 * Measured on the march rendered ALONE over a planted disc of cloud, in linear
 * light (window.__cloudLook.soloStats), and on the page's own canvas for the
 * limb. Each claim has its control: the march as it was (`relief(false)`), the
 * painted glow shells (`__evSky().space(false)`), the fanned-out stack.
 * Nothing here judges how it LOOKS on a real GPU.
 */
import { test, expect } from '@playwright/test';
import { boot, canvasShot, frames } from './helpers/earthview-harness.mjs';
import { setLayer } from './helpers/earth-panels.mjs';

const D = Math.PI / 180;
test.describe.configure({ timeout: 420_000 });

/** Plant a disc of deep low cloud under the camera with the Sun at `el` degrees. */
async function scene(page, el, { lat = 10, lon = -30, dist = 1.35 } = {}) {
    await page.evaluate(async ({ lat, lon, el, dist, D }) => {
        const la = lat * D, lo = lon * D, rot = window.__evEarthRot?.() ?? 0;
        const f = [Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo)];
        const c = Math.cos(rot), s = Math.sin(rot);
        const up = [f[0] * c + f[2] * s, f[1], -f[0] * s + f[2] * c];
        const l = Math.hypot(up[0], up[2]), east = [up[2] / l, 0, -up[0] / l];
        window.__cloudBase.plant({ lat, lon, radiusDeg: 14, tC: 26, rhPct: 65, rateMmH: 0, low: 0.95 });
        window.__evTestPose({ pos: up.map((v) => v * dist), look: [0, 0, 0], fov: 30 });
        window.__evSetSunDir(...up.map((v, i) => v * Math.sin(el * D) + east[i] * Math.cos(el * D)));
        for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    }, { lat, lon, el, dist, D });
}
const stats = (page, on) => page.evaluate((on) => {
    window.__cloudLook.relief(on);
    window.setCloudMarchSteps(28, 4);
    const s = window.__cloudLook.soloStats({ steps: 28, frames: 8, accumulated: true });
    window.__cloudLook.relief(true);
    return s;
}, on);
const L = (s) => 0.2126 * s.rgb[0] + 0.7152 * s.rgb[1] + 0.0722 * s.rgb[2];

test('clouds have light and shade, and dim as the Sun goes down', async ({ page }) => {
    const errors = await boot(page, '?verdict=0', { clouds: true, lights: false });
    await page.waitForFunction(() => !!window.__cloudLook?.relief && !!window.__cloudBase && !!window.__evTestPose, null, { timeout: 120_000 });
    const out = {};
    for (const el of [70, 25]) {
        await scene(page, el);
        out[el] = { now: await stats(page, true), was: await stats(page, false) };
        console.log(`MEASURE sun_${el}`, JSON.stringify(Object.fromEntries(Object.entries(out[el]).map(([k, s]) => [k, { shade: +s.shade.toFixed(3), lum: +L(s).toFixed(3), alpha: +s.alpha.toFixed(3), solid: s.solid }]))));
    }
    expect(out[25].now.solid, 'there is solid cloud to judge').toBeGreaterThan(2000);
    // 1. Relief: the solid cloud's own light and shade.
    expect(out[25].now.shade, 'shade at a 25° Sun').toBeGreaterThan(1.6 * out[25].was.shade);
    // 2. The same amount of cloud: relief moves tops up and down, it does not add cover.
    expect(Math.abs(out[70].now.alpha - out[70].was.alpha)).toBeLessThan(0.12);
    // 3. A matt surface: a low Sun lights it less. The old march barely noticed.
    const fall = (k) => L(out[25][k]) / L(out[70][k]);
    console.log('MEASURE lum_25_over_70', fall('now').toFixed(3), 'was', fall('was').toFixed(3));
    expect(fall('now')).toBeLessThan(0.75);
    expect(fall('was'), 'control: the old march').toBeGreaterThan(fall('now') + 0.1);
    expect(errors.filter((e) => /shader|GLSL|WebGLProgram/i.test(e))).toEqual([]);
});

test('the air along the limb: thin, blue by day, dark by night; no painted shell', async ({ page }) => {
    await boot(page, '?verdict=0', { clouds: false, lights: false });
    await page.waitForFunction(() => !!window.__evSky && !!window.__evTestPose && !!window.__evSetSunDir, null, { timeout: 120_000 });
    await setLayer(page, 'lyr-atm', true);              // the harness boots with it off
    // Low orbit, the Sun to the left, the limb across the frame.
    await page.evaluate(() => { window.__evSetSunDir(-1, 0, 0); window.__evTestPose({ pos: [0, 0, 1.6], look: [0, 0, 0], fov: 90 }); });
    await frames(page, 4);
    const probe = async () => {
        const { img } = await canvasShot(page);
        // Along the equator, outward from the true limb on both sides; distances in Earth radii.
        const half = Math.asin(1 / 1.6), W = img.width, y = Math.round(img.height / 2);
        const f = (img.height / 2) / Math.tan(45 * D);
        const at = (side, r) => {                       // colour where the sightline passes r radii from the centre (stars: a median)
            const px = [];
            for (let dy = -9; dy <= 9; dy++) {
                const o = ((y + dy) * W + Math.round(W / 2 + side * f * Math.tan(Math.asin(r / 1.6)))) * 4;
                px.push([img.data[o], img.data[o + 1], img.data[o + 2]]);
            }
            return [0, 1, 2].map((c) => px.map((p) => p[c]).sort((a, b) => a - b)[9]);
        };
        return { half, day: at(-1, 1.012), dayFar: at(-1, 1.10), night: at(1, 1.012) };
    };
    const now = await probe();
    await page.evaluate(() => window.__evSky().space(false));
    await frames(page, 4);
    const shells = await probe();
    await page.evaluate(() => window.__evSky().space(true));
    await setLayer(page, 'lyr-atm', false);
    await frames(page, 4);
    const off = await probe();
    console.log('MEASURE limb', JSON.stringify({ now, shells, off }));
    const sum = (c) => c[0] + c[1] + c[2];
    expect(now.day[2], 'blue air on the day side').toBeGreaterThan(60);
    expect(now.day[2]).toBeGreaterThan(now.day[0] + 20);
    expect(sum(now.night), 'the night side has no glow').toBeLessThan(0.25 * sum(now.day));
    expect(sum(now.dayFar), 'space is black 640 km up').toBeLessThan(12);
    expect(sum(shells.day), 'control: with the pass off the marched air is gone').not.toBe(sum(now.day));
    expect(sum(off.day), 'the Atmosphere switch takes it away').toBeLessThan(6);
    // Close to a cloud the stack is natural; an altitude layer fans it out.
    const exag = () => page.evaluate(() => window.getVerticalExaggeration());
    await page.evaluate(() => window.__evTestPose({ pos: [0, 0, 1.08], look: [0, 0, 0], fov: 40 }));
    await frames(page, 3);
    const natural = await exag();
    await page.evaluate(() => { const b = document.getElementById('lyr-wind-500'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect.poll(exag, { timeout: 30_000 }).toBeGreaterThan(40);
    expect(natural).toBeLessThanOrEqual(10);
});
