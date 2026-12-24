import { test, expect } from '@playwright/test';
import { boot, frames, canvasShot, encodePng } from './helpers/earthview-harness.mjs';
import { demTilePng } from './fixtures/climalytix-mocks.mjs';
import { tileLatLon, TILE_PX } from '../js/climalytix/terrain.js';

/**
 * earth-landcover.spec.js — what the ground is made of (plan 4.4, js/worldcover.js →
 * each ring's detail texture ALPHA → EARTH_FRAG's terrain hook).
 *
 * A flat plateau at 40° N, 105° W with a PLANTED WorldCover answer: everything west
 * of 105° W is permanent water (class 80 → R 255), everything east is land. From the
 * Map camera straight down, 6 km up, the west half of the picture must draw as WATER
 * (the globe's own 20 km mask says land here — Colorado), the east half as land.
 *
 *   NEGATIVE CONTROLS:  __evTerrain().setLandcover(false) — the same frame with the
 *   globe's mask alone: the two halves match again.  ?landcover=0 — no WorldCover
 *   request is ever made.
 *
 * Hermetic (helpers/earthview-harness.mjs). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 900_000 });

const LAT = 40.0, LON = -105.0, PLATEAU = 1500;
const flat = () => PLATEAU;

function wcTilePng(z, x, y) {
    const colLon = Array.from({ length: TILE_PX }, (_, i) => tileLatLon(x + (i + 0.5) / TILE_PX, y, z).lon);
    return encodePng(TILE_PX, TILE_PX, (i) => (colLon[i] < LON ? [255, 0, 0, 255] : [0, 0, 0, 255]));
}

async function routes(page, seen) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30|landcover\/worldcover)\?/, (route) => {
        const u = new URL(route.request().url());
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        if (/worldcover/.test(u.pathname)) { seen.push(`${z}/${x}/${y}`); return route.fulfill({ status: 200, contentType: 'image/png', body: wcTilePng(z, x, y) }); }
        if (/glo30/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, flat) });
    });
}

// Mean colour of a block of the frame (fractions of width / height).
function block(img, x0, x1, y0, y1) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.floor(img.height * y0); y < Math.floor(img.height * y1); y += 2)
        for (let x = Math.floor(img.width * x0); x < Math.floor(img.width * x1); x += 2) {
            const o = (y * img.width + x) * 4; r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++;
        }
    return { r: r / n, g: g / n, b: b / n };
}
const dist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

async function mapView(page, query, seen) {
    await routes(page, seen);
    const errors = await boot(page, '?terrain3d=1' + query, { clouds: false });
    await page.evaluate(({ lat, lon, alt }) => window.__evCameraMode.set('map', { lat, lon, altM: alt, heading: 0 }), { lat: LAT, lon: LON, alt: PLATEAU + 6000 });
    await page.waitForTimeout(3_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 300_000 });
    await page.evaluate(({ lat, lon }) => window.__evCloudShadow().sunAt(lat, lon, 45, 180), { lat: LAT, lon: LON });
    return errors;
}

test('WorldCover water draws as water where the globe mask says land; off = the globe mask alone', async ({ page }) => {
    const seen = [];
    const errors = await mapView(page, '', seen);
    await page.waitForFunction(() => (window.__evTerrain().landcover?.known || 0) > 0, null, { timeout: 300_000 });
    await frames(page, 4);
    const lc = await page.evaluate(() => window.__evTerrain().landcover);
    const on = (await canvasShot(page)).img;
    await page.evaluate(() => window.__evTerrain().setLandcover(false));
    await frames(page, 4);
    const off = (await canvasShot(page)).img;

    const W = (img) => block(img, 0.12, 0.42, 0.25, 0.75), E = (img) => block(img, 0.58, 0.88, 0.25, 0.75);
    const onW = W(on), onE = E(on), offW = W(off), offE = E(off);
    const split = dist(onW, onE), ctrl = dist(offW, offE);
    console.log(`MEASURE landcover_split on ${split.toFixed(1)} off ${ctrl.toFixed(1)}  west ${[onW.r, onW.g, onW.b].map(Math.round)} east ${[onE.r, onE.g, onE.b].map(Math.round)}  known ${lc.known} water ${lc.water}  tiles ${seen.length}`);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(seen.length).toBeGreaterThan(0);
    expect(lc.water / lc.known).toBeGreaterThan(0.2);
    // The east half is the same ground either way (land in both readings) …
    expect(dist(onE, offE)).toBeLessThan(4);
    // … the west half is water only with the land cover on.
    expect(split).toBeGreaterThan(12);
    expect(onW.b - onW.r).toBeGreaterThan(onE.b - onE.r);             // water reads bluer than the land beside it
    expect(ctrl).toBeLessThan(split / 3);                              // the control: the halves match again
});

test('?landcover=0 never asks for WorldCover', async ({ page }) => {
    const seen = [];
    const errors = await mapView(page, '&landcover=0', seen);
    await page.waitForTimeout(4_000);
    const lc = await page.evaluate(() => window.__evTerrain().landcover);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(seen).toEqual([]);
    expect(lc.enabled).toBe(false);
});
