import { test, expect } from '@playwright/test';
import { boot, frames, canvasShot, encodePng } from './helpers/earthview-harness.mjs';
import { demTilePng } from './fixtures/climalytix-mocks.mjs';
import { TILE_PX } from '../js/climalytix/terrain.js';

/**
 * earth-water-depth.spec.js — the water drawn by its depth (plan 3.4, js/earth-water-depth.js
 * through each ring's aBathy into EARTH_FRAG's terrain hook).
 *
 * A PLANTED sea at 40° N, 105° W, shaped like the real tiles (measured on the Florida Keys):
 * the close-up zooms (≥ z11) carry NO sea floor — every pixel 0 m — and the z ≤ 10 tiles carry
 * it: 3 m deep west of 105° W, 80 m deep east of it. WorldCover says water everywhere. A Fly
 * camera 2 km up looks NORTH, 35° down, so the shallow sea fills the left of the frame and the
 * deep sea the right; straight down from the Map camera they are the same photo.
 *
 *   NEGATIVE CONTROL: __evTerrain().setBathy(false) — the two halves draw alike again.
 *   IDENTITY: the Map camera's centre is the same picture with depths on and off (ratio 1 at nadir).
 *   ?bathy=0 never asks for the z10 tiles' depths (no aBathy is filled).
 *
 * Hermetic (helpers/earthview-harness.mjs). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 1_200_000 });

const LAT = 40.0, LON = -105.0;
const seaLevel = () => 0;
const floor = (lat, lon) => (lon < LON ? -3 : -80);

async function routes(page, seen) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30|landcover\/worldcover)\?/, (route) => {
        const u = new URL(route.request().url());
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        if (/worldcover/.test(u.pathname)) return route.fulfill({ status: 200, contentType: 'image/png', body: encodePng(TILE_PX, TILE_PX, () => [255, 0, 0, 255]) });
        if (/glo30/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        if (z <= 10) seen.push(`${z}/${x}/${y}`);
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, z <= 10 ? floor : seaLevel) });
    });
}

function rgb(img, x0, x1, y0, y1) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.floor(img.height * y0); y < Math.floor(img.height * y1); y += 2)
        for (let x = Math.floor(img.width * x0); x < Math.floor(img.width * x1); x += 2) {
            const o = (y * img.width + x) * 4; r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++;
        }
    return [r / n, g / n, b / n];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const shallow = (img) => rgb(img, 0.08, 0.40, 0.62, 0.92), deep = (img) => rgb(img, 0.60, 0.92, 0.62, 0.92);

async function settle(page, needDepths = true) {
    await page.waitForTimeout(3_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 300_000 });
    if (needDepths) await page.waitForFunction(() => (window.__evTerrain().bathy?.wet || 0) > 0, null, { timeout: 300_000 });
    await page.evaluate(({ lat, lon }) => window.__evCloudShadow().sunAt(lat, lon, 45, 180), { lat: LAT, lon: LON });
    await frames(page, 4); await canvasShot(page); await frames(page, 3);
}

test('looking at an angle, deep water fades toward deep-ocean blue and a shallow bank does not; off = alike', async ({ page }) => {
    const seen = [];
    await routes(page, seen);
    const errors = await boot(page, '?terrain3d=1&exposure=0', { clouds: false });
    await page.evaluate(({ lat, lon }) => window.__evCameraMode.set('fly', { lat, lon, altM: 2000, heading: 0, pitch: -35 }), { lat: LAT - 0.03, lon: LON });
    await settle(page);
    const bz = await page.evaluate(() => window.__evTerrain().bathy);
    const on = (await canvasShot(page)).img;
    const readout = await page.waitForFunction(() => /water drawn by its depth/.test(document.getElementById('ev-lod-sources')?.textContent || ''),
        null, { timeout: 30_000 }).then(() => true, () => false);
    await page.evaluate(() => window.__evTerrain().setBathy(false));
    await frames(page, 4); await canvasShot(page); await frames(page, 3);
    const off = (await canvasShot(page)).img;

    const sOn = shallow(on), dOn = deep(on), sOff = shallow(off), dOff = deep(off);
    console.log(`MEASURE water_depth_split on ${dist(sOn, dOn).toFixed(1)} off ${dist(sOff, dOff).toFixed(1)}  shallow ${sOn.map(Math.round)} deep ${dOn.map(Math.round)} · shallow moved ${dist(sOn, sOff).toFixed(1)} deep moved ${dist(dOn, dOff).toFixed(1)}  wet ${bz.wet}/${bz.n} z${bz.z}  z≤10 tiles ${seen.length}`);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(seen.length).toBeGreaterThan(0);
    expect(bz.z).toBe(10);
    expect(readout, 'the LOD readout says the water is drawn by its depth').toBe(true);
    expect(dist(dOn, dOff)).toBeGreaterThan(3 * dist(sOn, sOff));    // the deep half changes far more than the bank
    expect(dist(sOn, dOn)).toBeGreaterThan(8);                        // and the two halves part
    expect(dist(sOff, dOff)).toBeLessThan(dist(sOn, dOn) / 3);        // the control: alike again
});

test('straight down the water is the photo as published: Map centre identical with depths on and off', async ({ page }) => {
    const seen = [];
    await routes(page, seen);
    const errors = await boot(page, '?terrain3d=1&exposure=0', { clouds: false });
    await page.evaluate(({ lat, lon }) => window.__evCameraMode.set('map', { lat, lon, altM: 5000, heading: 0 }), { lat: LAT, lon: LON + 0.02 });
    await settle(page);
    const on = (await canvasShot(page)).img;
    await page.evaluate(() => window.__evTerrain().setBathy(false));
    await frames(page, 4); await canvasShot(page); await frames(page, 3);
    const off = (await canvasShot(page)).img;
    const c = (img) => rgb(img, 0.47, 0.53, 0.47, 0.53);
    console.log(`MEASURE water_depth_nadir centre on ${c(on).map((v) => v.toFixed(1))} off ${c(off).map((v) => v.toFixed(1))}`);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(dist(c(on), c(off))).toBeLessThan(1.0);
});

test('?bathy=0 reads no depths', async ({ page }) => {
    const seen = [];
    await routes(page, seen);
    const errors = await boot(page, '?terrain3d=1&bathy=0', { clouds: false });
    await page.evaluate(({ lat, lon }) => window.__evCameraMode.set('map', { lat, lon, altM: 5000, heading: 0 }), { lat: LAT, lon: LON });
    await settle(page, false);
    await page.waitForTimeout(4_000);
    const bz = await page.evaluate(() => window.__evTerrain().bathy);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(bz.enabled).toBe(false);
    expect(bz.wet ?? 0).toBe(0);
});
