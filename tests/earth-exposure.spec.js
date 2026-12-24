import { test, expect } from '@playwright/test';
import { boot, frames, canvasShot, flyAndSettle } from './helpers/earthview-harness.mjs';
import { demTilePng, MOCK_RIDGE } from './fixtures/climalytix-mocks.mjs';
import { adaptGain } from '../js/earth-exposure.js';

/**
 * earth-exposure.spec.js — eye adaptation from inside the atmosphere
 * (plan 4.5, js/earth-exposure.js → earth.html _tickExposure).
 *
 *   1. At dusk from a Fly camera 500 m above a plateau the exposure rises to
 *      the kernel's gain and the ground is brighter than with it off
 *      (setEnabled(false), the A/B).
 *   2. THE FRAMING CANNOT CHANGE IT: four camera poses at the same point give
 *      the SAME exposure, while the frame mean — what a frame meter would have
 *      followed — moves by far more (the negative control, measured).
 *   3. By day (Sun 40°) and from orbit (400 km, night) the exposure is the
 *      page's base exposure EXACTLY.
 *   4. It takes time: one second after the Sun drops the gain is on its way,
 *      not there.
 *
 * Hermetic (helpers/earthview-harness.mjs; the DEM is the mocked ridge).
 * Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 1_200_000 });

async function mockDem(page) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30)\?/, (route) => {
        const u = new URL(route.request().url());
        if (/glo30/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y) });
    });
}
const LAT = MOCK_RIDGE.lat - 0.3, LON = -105;
const ALT_M = MOCK_RIDGE.base + 500;

function meanLum(img, y0 = 0, y1 = 1) {
    let s = 0, n = 0;
    for (let y = Math.floor(img.height * y0); y < Math.floor(img.height * y1); y++) {
        for (let x = 0; x < img.width; x += 2) {
            const o = (y * img.width + x) * 4;
            s += 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2]; n++;
        }
    }
    return s / n;
}

test('the exposure follows the light at the camera, never the frame; day and orbit untouched', async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 540 });
    await mockDem(page);
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    const fly = (heading, pitch) => page.evaluate(({ lat, lon, alt, heading, pitch }) =>
        window.__evCameraMode.set('fly', { lat, lon, altM: alt, heading, pitch }), { lat: LAT, lon: LON, alt: ALT_M, heading, pitch });
    const sunAt = async (e, az) => {
        await page.evaluate(({ lat, lon, e, az }) => window.__evCloudShadow().sunAt(lat, lon, e, az), { lat: LAT, lon: LON, e, az });
        await frames(page, 3);
    };
    const expo = () => page.evaluate(() => { const x = window.__evExposure(); return { gain: x.gain, target: x.target, exposure: x.exposure, base: x.base, weight: x.weight, on: x.on }; });
    const settle = () => page.evaluate(() => { const x = window.__evExposure().settle(); return { gain: x.gain, exposure: x.exposure, base: x.base, weight: x.weight }; });

    await fly(0, 1);
    await page.waitForTimeout(3_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 300_000 });

    // 3a. Day: the base exposure exactly.
    await sunAt(40, 180);
    const day = await settle();
    console.log(`MEASURE exposure_day ${day.exposure} base ${day.base} weight ${day.weight}`);
    expect(day.weight, 'the camera is inside the atmosphere').toBe(1);
    expect(day.exposure, 'by day the exposure is the base exposure exactly').toBe(day.base);

    // 4. It takes time, on WALL time: restart from gain 1 at dusk; a frame
    // later the gain is the kernel's exact exponential for the elapsed time.
    await sunAt(3, 0);
    const ad = await page.evaluate(async () => {
        const x = window.__evExposure();
        const t0 = x.restart(1);
        await new Promise((r) => requestAnimationFrame(() => r()));
        await new Promise((r) => requestAnimationFrame(() => r()));
        const y = window.__evExposure();
        return { gain: y.gain, target: y.target, dtS: (y.lastMs - t0) / 1000 };
    });
    const want = adaptGain(1, ad.target, ad.dtS);
    console.log(`MEASURE exposure_adapting gain ${ad.gain.toFixed(4)} after ${ad.dtS.toFixed(2)} s, law ${want.toFixed(4)}, target ${ad.target.toFixed(3)}`);
    expect(ad.target, 'dusk asks for a brighter exposure').toBeGreaterThan(2);
    expect(ad.gain, 'adapting, not there').toBeLessThan(ad.target - 0.05);
    expect(ad.gain, 'on its way').toBeGreaterThan(1);
    expect(Math.abs(ad.gain - want), 'the exact exponential on wall time').toBeLessThan(1e-9);

    // 1. Dusk, settled, vs the A/B.
    const dusk = await settle();
    await frames(page, 3);
    const onImg = (await canvasShot(page)).img;
    await page.evaluate(() => window.__evExposure().setEnabled(false));
    await frames(page, 3);
    const off = await expo();
    const offImg = (await canvasShot(page)).img;
    await page.evaluate(() => window.__evExposure().setEnabled(true));
    const gOn = meanLum(onImg, 0.6, 0.98), gOff = meanLum(offImg, 0.6, 0.98);
    console.log(`MEASURE exposure_dusk gain ${dusk.gain.toFixed(3)} exposure ${dusk.exposure.toFixed(3)} ground lum ${gOn.toFixed(1)} off ${gOff.toFixed(1)}`);
    expect(off.exposure, 'off: the base exposure').toBe(off.base);
    expect(dusk.exposure).toBeCloseTo(dusk.base * dusk.gain, 9);
    expect(gOn, 'the dusk ground is brighter with the eye adapted').toBeGreaterThan(gOff * 1.4);

    // 2. Framing: four poses at the same point.
    const poses = [[0, 1], [0, -45], [180, 20], [90, -80]];
    const ex = [], fm = [];
    for (const [h, p] of poses) {
        await fly(h, p);
        await frames(page, 4);
        ex.push((await expo()).exposure);
        fm.push(meanLum((await canvasShot(page)).img));
    }
    const fmMax = Math.max(...fm), fmMin = Math.min(...fm);
    console.log(`MEASURE exposure_framing exposures ${ex.map((v) => v.toFixed(6)).join(' ')} frame means ${fm.map((v) => v.toFixed(1)).join(' ')}`);
    for (const v of ex) expect(v, 'the exposure does not follow the framing').toBe(ex[0]);
    // Negative control: a frame meter would have moved — the frame mean spans
    // more than a stop across the same four poses.
    expect(fmMax / Math.max(fmMin, 0.5), 'control: the frame mean moves with the framing').toBeGreaterThan(2);

    // 3b. Orbit at night: the base exposure exactly.
    await page.evaluate(() => window.__evCameraMode.set('orbit'));
    await flyAndSettle(page, LAT, LON, 1 + 400 / 6371);
    await sunAt(-10, 0);
    const orbit = await settle();
    console.log(`MEASURE exposure_orbit ${orbit.exposure} weight ${orbit.weight}`);
    expect(orbit.weight).toBe(0);
    expect(orbit.exposure, 'from orbit the exposure is the base exposure exactly').toBe(orbit.base);
    expect(errors, 'no page errors').toEqual([]);
});
