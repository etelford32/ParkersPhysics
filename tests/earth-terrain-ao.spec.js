import { test, expect } from '@playwright/test';
import { boot, frames, canvasShot } from './helpers/earthview-harness.mjs';
import { demTilePng } from './fixtures/climalytix-mocks.mjs';

/**
 * earth-terrain-ao.spec.js — the sky the terrain leaves (plan 4.2 horizon AO,
 * js/earth-terrain-light.js skyViewRings → aSkyView → EARTH_FRAG's skylight).
 *
 * A planted valley at 40° N, 105° W running NORTH–SOUTH: a 3 km wide floor, walls rising 60°
 * for 1.5 km either side, and a flat upland beyond. The Map camera looks straight down on the
 * floor, and the Sun stands 8° up due SOUTH — along the valley, so no wall shades the floor and
 * the floor and the upland take the same direct beam. Only the skylight differs: the floor sees
 * the strip of sky between the walls, the upland all of it.
 *
 *   MEASURE: the floor's brightness with the sky view on over off (< 1), and the upland's (≈ 1).
 *   NEGATIVE CONTROL: __evTerrain().setAO(false) — the floor and the upland change by the same
 *   factor (exactly 1, nothing moved), so the on/off ratio there is the control.
 *
 * Eye adaptation stays ON: it reads the light at the CAMERA (js/earth-exposure.js), never the
 * frame, so it is the same with the sky view on and off — and it lifts the low-Sun frame out of
 * the bottom few 8-bit levels.
 *
 * Hermetic (helpers/earthview-harness.mjs). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 1_200_000 });

const LAT = 40.0, LON = -105.0, FLOOR = 1500, WALL_M = 2600;      // walls rise 60° (tan 60° × 1.5 km)
const KM_PER_DEG_LON = 111.195 * Math.cos(LAT * Math.PI / 180);
const valley = (lat, lon) => {
    const x = Math.abs((lon - LON) * KM_PER_DEG_LON);           // km from the valley's axis
    return FLOOR + WALL_M * Math.max(0, Math.min(1, (x - 1.5) / 1.5));
};

async function routes(page) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30|landcover\/worldcover)\?/, (route) => {
        const u = new URL(route.request().url());
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        if (!/climalytix\/dem/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, valley) });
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

test('a valley floor sees less sky than the upland: darker skylight with the sky view on, unchanged off', async ({ page }) => {
    await routes(page);
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await page.evaluate(({ lat, lon, alt }) => window.__evCameraMode.set('map', { lat, lon, altM: alt, heading: 0 }),
        { lat: LAT, lon: LON, alt: FLOOR + 9000 });
    await page.waitForTimeout(3_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 300_000 });
    await page.waitForFunction(() => (window.__evTerrain().ao?.rings || 0) > 0, null, { timeout: 300_000 });
    await page.evaluate(({ lat, lon }) => window.__evCloudShadow().sunAt(lat, lon, 8, 180), { lat: LAT, lon: LON });
    const ao = await page.evaluate(() => window.__evTerrain().ao);
    const shot = async () => { await frames(page, 4); await canvasShot(page); await frames(page, 3); return (await canvasShot(page)).img; };
    const on = await shot();
    await page.evaluate(() => window.__evTerrain().setAO(false));
    const off = await shot();
    await page.evaluate(() => window.__evTerrain().setAO(true));
    const again = await shot();

    const floor = (img) => lum(img, 0.46, 0.54, 0.30, 0.70);
    const upland = (img) => (lum(img, 0.02, 0.09, 0.30, 0.70) + lum(img, 0.91, 0.98, 0.30, 0.70)) / 2;
    const rFloor = floor(on) / floor(off), rUp = upland(on) / upland(off);
    console.log(`MEASURE terrain_ao floor on/off ${rFloor.toFixed(3)} (${floor(on).toFixed(1)} / ${floor(off).toFixed(1)}) · upland ${rUp.toFixed(3)} · repeat ${(floor(again) / floor(on)).toFixed(3)} · sky view ${JSON.stringify(ao)}`);
    expect(errors, errors.join('\n')).toEqual([]);
    expect(ao.fineMin).toBeLessThan(0.95);                    // the kernel saw the walls
    expect(rFloor).toBeLessThan(0.98);                       // the floor loses part of its skylight
    expect(Math.abs(rUp - 1)).toBeLessThan(0.006);            // open upland: unchanged (the control)
    expect(Math.abs(floor(again) / floor(on) - 1)).toBeLessThan(0.003);
});
