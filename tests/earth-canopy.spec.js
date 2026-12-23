import { test, expect } from '@playwright/test';
import { boot, frames, canvasShot, encodePng } from './helpers/earthview-harness.mjs';
import { demTilePng } from './fixtures/climalytix-mocks.mjs';
import { tileLatLon, TILE_PX } from '../js/climalytix/terrain.js';

/**
 * earth-canopy.spec.js — forest scattering on the 3D terrain (plan 4.4 slice 2,
 * js/earth-canopy-brdf.js through the ring's material texture into EARTH_FRAG).
 *
 * A flat plateau at 40° N, 105° W with a PLANTED WorldCover answer: tree cover west of
 * 105° W, bare ground east. A Fly camera 2.5 km above it looks NORTH, 35° down, so the forest
 * fills the left of the frame and the bare ground the right. The Sun stands 30° up, first
 * BEHIND the camera (south: the canopy's hotspot side) and then AHEAD of it (north: the side
 * where only shaded crowns are seen). The forest must read brighter against the bare ground
 * with the Sun behind than with it ahead.
 *
 *   NEGATIVE CONTROL: __evTerrain().setMaterials(false) — Lambert: the forest/bare ratio is
 *   the same for both Suns (only the geometry the two halves share changes).
 *   IDENTITY: from the Map camera straight down, the centre of the frame is the same picture
 *   with the materials on and off (the factor is exactly 1 at nadir).
 *
 * Hermetic (helpers/earthview-harness.mjs). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 1_200_000 });

const LAT = 40.0, LON = -105.0, PLATEAU = 1500;

function wcTilePng(z, x, y) {
    const colLon = Array.from({ length: TILE_PX }, (_, i) => tileLatLon(x + (i + 0.5) / TILE_PX, y, z).lon);
    // R water, G snow/ice, B tree, A coverage (js/worldcover.js)
    return encodePng(TILE_PX, TILE_PX, (i) => (colLon[i] < LON ? [0, 0, 255, 255] : [0, 0, 0, 255]));
}

async function routes(page) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30|landcover\/worldcover)\?/, (route) => {
        const u = new URL(route.request().url());
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        if (/worldcover/.test(u.pathname)) return route.fulfill({ status: 200, contentType: 'image/png', body: wcTilePng(z, x, y) });
        if (/glo30/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, () => PLATEAU) });
    });
}

function lum(img, x0, x1, y0, y1) {
    let s = 0, n = 0;
    for (let y = Math.floor(img.height * y0); y < Math.floor(img.height * y1); y += 2)
        for (let x = Math.floor(img.width * x0); x < Math.floor(img.width * x1); x += 2) {
            const o = (y * img.width + x) * 4;
            s += 0.2126 * img.data[o] + 0.7152 * img.data[o + 1] + 0.0722 * img.data[o + 2]; n++;
        }
    return s / n;
}
const forest = (img) => lum(img, 0.08, 0.40, 0.62, 0.92), bare = (img) => lum(img, 0.60, 0.92, 0.62, 0.92);

async function settle(page) {
    await page.waitForTimeout(3_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 300_000 });
    await page.waitForFunction(() => (window.__evTerrain().landcover?.tree || 0) > 0, null, { timeout: 300_000 });
}
async function shotWithSun(page, az) {
    await page.evaluate(({ lat, lon, az }) => window.__evCloudShadow().sunAt(lat, lon, 30, az), { lat: LAT, lon: LON, az });
    await frames(page, 4); await canvasShot(page); await frames(page, 3);
    return (await canvasShot(page)).img;
}

test('a forest is brighter with the Sun behind the camera than ahead of it; Lambert has no such asymmetry', async ({ page }) => {
    await routes(page);
    const errors = await boot(page, '?terrain3d=1&exposure=0', { clouds: false });
    await page.evaluate(({ lat, lon, alt }) => window.__evCameraMode.set('fly', { lat, lon, altM: alt, heading: 0, pitch: -35 }),
        { lat: LAT - 0.03, lon: LON, alt: PLATEAU + 2500 });
    await settle(page);
    const lc = await page.evaluate(() => window.__evTerrain().landcover);

    const behind = await shotWithSun(page, 180), ahead = await shotWithSun(page, 0);
    // The LOD readout redraws on a timer; it must name the modelled forest while it is on.
    const readout = await page.waitForFunction(() => /forest scattering modelled/.test(document.getElementById('ev-lod-sources')?.textContent || ''),
        null, { timeout: 30_000 }).then(() => true, () => false);
    await page.evaluate(() => window.__evTerrain().setMaterials(false));
    const behindL = await shotWithSun(page, 180), aheadL = await shotWithSun(page, 0);

    const r = (img) => forest(img) / bare(img);
    const on = r(behind) / r(ahead), off = r(behindL) / r(aheadL);
    console.log(`MEASURE canopy_ratio forest/bare  Sun behind ${r(behind).toFixed(3)} ahead ${r(ahead).toFixed(3)} → ${on.toFixed(3)} · Lambert ${r(behindL).toFixed(3)} / ${r(aheadL).toFixed(3)} → ${off.toFixed(3)}  tree texels ${lc.tree}/${lc.known}`);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(lc.tree / lc.known).toBeGreaterThan(0.2);
    expect(readout, 'the LOD readout says forest scattering is modelled').toBe(true);
    expect(on).toBeGreaterThan(1.25);                       // the hotspot side vs the shaded side
    expect(Math.abs(off - 1)).toBeLessThan(0.05);           // the control: Lambert is symmetric
});

test('straight down the canopy factor is exactly 1: Map centre identical with materials on and off', async ({ page }) => {
    await routes(page);
    const errors = await boot(page, '?terrain3d=1&exposure=0', { clouds: false });
    await page.evaluate(({ lat, lon, alt }) => window.__evCameraMode.set('map', { lat, lon, altM: alt, heading: 0 }), { lat: LAT, lon: LON - 0.02, alt: PLATEAU + 5000 });
    await settle(page);
    const on = await shotWithSun(page, 180);
    await page.evaluate(() => window.__evTerrain().setMaterials(false));
    const off = await shotWithSun(page, 180);
    const c = (img) => lum(img, 0.47, 0.53, 0.47, 0.53), e = (img) => lum(img, 0.02, 0.12, 0.45, 0.55);
    console.log(`MEASURE canopy_nadir centre on ${c(on).toFixed(2)} off ${c(off).toFixed(2)} · west edge on ${e(on).toFixed(2)} off ${e(off).toFixed(2)}`);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(Math.abs(c(on) - c(off))).toBeLessThan(1.0);
});
