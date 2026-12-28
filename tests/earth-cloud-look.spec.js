/**
 * earth-cloud-look.spec.js — how EarthView's 3-D clouds are lit and drawn
 * (js/cloud-volume.js LOOK over js/cloud-light.js).
 *
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx playwright test tests/earth-cloud-look.spec.js --workers=1 --trace off
 *
 * The light's arithmetic is node-gated (tests/cloud-light.mjs). This pins, in
 * the page, on the march rendered ALONE over a planted disc of low cloud
 * (window.__cloudBase.plant) and read back in LINEAR light before the tone
 * curve (window.__cloudLook.soloStats). Every claim is measured against the
 * look drawn until 2026-12-24 (u_look 0, `?cloudlook=legacy`) or its own
 * switch — the negative control:
 *
 *   1. NIGHT IS NIGHT: with the Sun far below the horizon a cloud is a faint
 *      blue floor, well under half the legacy grey veil.
 *   2. THE SUN HAS A COLOUR AND LOSES LIGHT: at 5° elevation the cloud is
 *      redder than at noon and has lost more of its red than the legacy look,
 *      whose low Sun was recoloured but never dimmed; an overhead Sun is
 *      neutral (the white balance).
 *   3. LAMP LIGHT UNDER CLOUD: over a city at night the cloud is warm and
 *      brighter with the Lights layer on; off, it is the blue floor.
 *   4. THE JITTER IS INTEGRATED: after 12 still frames the accumulated
 *      picture's pixel-to-pixel alpha noise is under half a single march's;
 *      with accumulation off it is the single march.
 *   5. the page compiles both looks without a shader error.
 *
 * Nothing here judges how the clouds LOOK on a GPU — only a real GPU and a
 * real mosaic do (CLOUD_LIVE=1, tests/cloud-live.spec.js).
 */
import { test, expect } from '@playwright/test';
import { boot as harnessBoot } from './helpers/earthview-harness.mjs';

const DEG = Math.PI / 180;
const AIR = { tC: 26, rhPct: 65, rateMmH: 0, low: 0.95 };          // humid air, base ~0.9 km

// The shared hermetic boot: the Earth maps (the night map the lamp light
// reads) come from assets/earth, every other external request is aborted.
async function boot(page) {
    const errors = await harnessBoot(page, '?verdict=0', { clouds: true, lights: false });
    await page.waitForFunction(() => !!window.__cloudLook && !!window.__cloudBase && !!window.__evTestPose, null, { timeout: 120_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    return errors;
}

/** Plant a disc of low cloud at lat/lon, stand 1.2 R above it, hold the Sun at `sunElevDeg` there. */
async function scene(page, { lat, lon, sunElevDeg, radiusDeg = 14 }) {
    return page.evaluate(async ({ lat, lon, sunElevDeg, radiusDeg, AIR, DEG }) => {
        // Earth-fixed unit direction (js/geo/coords.js: +X Greenwich, +Y north, -Z 90°E), turned by the planet's spin.
        const la = lat * DEG, lo = lon * DEG, rot = window.__evEarthRot?.() ?? 0;
        const f = [Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo)];
        const c = Math.cos(rot), s = Math.sin(rot);
        const up = [f[0] * c + f[2] * s, f[1], -f[0] * s + f[2] * c];
        const east = (() => { const e = [up[2], 0, -up[0]]; const l = Math.hypot(...e); return e.map(v => v / l); })();
        const el = sunElevDeg * DEG;
        window.__cloudBase.plant({ lat, lon, radiusDeg, ...AIR });
        window.__evTestPose({ pos: up.map(v => v * 2.2), look: [0, 0, 0], fov: 30 });
        window.__evSetSunDir(...up.map((v, i) => v * Math.sin(el) + east[i] * Math.cos(el)));
        for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
        return { up };
    }, { lat, lon, sunElevDeg, radiusDeg, AIR, DEG });
}
const stats = (page, look, opts = {}) => page.evaluate(({ look, opts }) => {
    window.__cloudLook.set(look);
    const s = window.__cloudLook.soloStats({ steps: 24, ...opts });
    window.__cloudLook.set(1);
    return s;
}, { look, opts });
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const setLights = (page, on) => page.evaluate((on) => {
    const el = document.getElementById('lyr-lights');
    if (el.checked !== on) { el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true })); }
}, on);

test.describe('EarthView cloud look', () => {
    test.describe.configure({ timeout: 420_000 });

    test('night floor, sun colour, lamp light, accumulation — each against its control', async ({ page }) => {
        const errors = await boot(page);
        const log = (k, v) => console.log(`MEASURE ${k} ${typeof v === 'number' ? v.toFixed(4) : JSON.stringify(v)}`);

        // ── 1. Night (mid-Pacific: no lamps under the disc) ──────────────────
        await setLights(page, false);
        await scene(page, { lat: 0, lon: -150, sunElevDeg: -60 });
        const nightNew = await stats(page, 1), nightOld = await stats(page, 0);
        expect(nightNew.n, 'the planted disc is drawn').toBeGreaterThan(400);
        log('night_lum_new', lum(nightNew.rgb)); log('night_lum_legacy', lum(nightOld.rgb));
        expect(nightNew.rgb[2], 'the night floor is blue').toBeGreaterThan(nightNew.rgb[0] * 1.5);
        expect(lum(nightNew.rgb), 'and faint').toBeLessThan(0.02);
        expect(lum(nightNew.rgb), 'under half the legacy veil (the control)').toBeLessThan(0.5 * lum(nightOld.rgb));

        // ── 2. The Sun's colour ──────────────────────────────────────────────
        await scene(page, { lat: 0, lon: -150, sunElevDeg: 90 });
        const noonNew = await stats(page, 1), noonOld = await stats(page, 0);
        await scene(page, { lat: 0, lon: -150, sunElevDeg: 5 });
        const lowNew = await stats(page, 1), lowOld = await stats(page, 0);
        const rb = (s) => s.rgb[0] / s.rgb[2];
        log('noon_rgb_new', noonNew.rgb.map(v => +v.toFixed(3))); log('noon_rgb_legacy', noonOld.rgb.map(v => +v.toFixed(3)));
        log('low_rgb_new', lowNew.rgb.map(v => +v.toFixed(3)));   log('low_rgb_legacy', lowOld.rgb.map(v => +v.toFixed(3)));
        expect(rb(noonNew), 'an overhead Sun is neutral').toBeGreaterThan(0.85);
        expect(rb(noonNew), 'an overhead Sun is neutral').toBeLessThan(1.1);
        // Measured 1.21× on the disc MEAN: at 5° a thick deck is mostly lit by the
        // (blue) sky and only its sunward edges by the beam, so the mean moves
        // less than the beam's own colour does (node gate: 0.33 blue/red there).
        expect(rb(lowNew), 'a low Sun is redder than noon').toBeGreaterThan(rb(noonNew) * 1.12);
        const keptNew = lowNew.rgb[0] / noonNew.rgb[0], keptOld = lowOld.rgb[0] / noonOld.rgb[0];
        log('red_kept_at_5deg_new', keptNew); log('red_kept_at_5deg_legacy', keptOld);
        expect(keptNew, 'and has lost light the legacy low Sun kept (the control)').toBeLessThan(keptOld * 0.85);

        // ── 3. Lamp light under cloud (Tokyo) ────────────────────────────────
        await scene(page, { lat: 35.7, lon: 139.7, sunElevDeg: -60, radiusDeg: 3 });
        await setLights(page, true);
        const cityOn = await stats(page, 1);
        await setLights(page, false);
        const cityOff = await stats(page, 1);
        log('city_rgb_on', cityOn.rgb.map(v => +v.toFixed(4))); log('city_rgb_off', cityOff.rgb.map(v => +v.toFixed(4)));
        expect(lum(cityOn.rgb), 'a cloud over a city carries its light').toBeGreaterThan(lum(cityOff.rgb) * 1.5);
        expect(cityOn.rgb[0], 'and it is warm').toBeGreaterThan(cityOn.rgb[2]);
        expect(cityOff.rgb[2], 'lights off: the blue floor (the control)').toBeGreaterThan(cityOff.rgb[0]);

        // ── 4. Accumulation ──────────────────────────────────────────────────
        await scene(page, { lat: 0, lon: -150, sunElevDeg: 50 });
        // A single march is already quieter than it was: a cloud's edge is found to
        // a quarter step (LOOK relief, 2026-12-27) instead of where the jitter fell.
        const quiet = await stats(page, 1, { frames: 1 });
        await page.evaluate(() => window.__cloudLook.relief(false));
        const raw = await stats(page, 1, { frames: 1 });
        expect(quiet.rough, 'one march with relief against one without').toBeLessThan(raw.rough * 0.7);
        // The accumulation itself is judged on the noisier march, where the grain
        // is jitter and not the relief's own light and shade.
        const acc = await stats(page, 1, { frames: 12, accumulated: true });
        await page.evaluate(() => window.__cloudLook.accumulate(false));
        const off = await stats(page, 1, { frames: 12, accumulated: true });
        await page.evaluate(() => { window.__cloudLook.accumulate(true); window.__cloudLook.relief(true); });
        log('rough_raw', raw.rough); log('rough_accumulated', acc.rough); log('rough_accumulation_off', off.rough);
        if (acc.accumulated) {
            expect(acc.lastAlpha, 'a still view takes the still weight').toBeLessThan(0.2);
            expect(acc.rough, 'the jitter is integrated').toBeLessThan(raw.rough * 0.5);
            expect(off.rough, 'accumulation off is the single march (the control)').toBeGreaterThan(raw.rough * 0.8);
        } else {
            console.log('no half-float target on this renderer: accumulation is off, as designed');
        }

        await page.evaluate(() => { window.__cloudBase.plant(null); window.__evTestPose(null); window.__evSetSunDir(null); });
        expect(errors, `shader / page errors: ${errors.join(' | ')}`).toEqual([]);
    });
});
