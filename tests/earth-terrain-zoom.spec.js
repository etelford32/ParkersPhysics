import { test, expect } from '@playwright/test';
import { boot, flyAndSettle, sunBehindCamera, canvasShot, lum } from './helpers/earthview-harness.mjs';
import { solidPng } from './fixtures/climalytix-mocks.mjs';

/**
 * earth-terrain-zoom.spec.js — EarthView's close-zoom Phase 0
 * (EARTHVIEW_TERRAIN_ZOOM_PLAN.md §2), each claim with a negative control or the
 * number the old code measured.
 *
 *   0.1  BLACK GROUND (B1): the daily VIIRS mosaic arrives with its unimaged swath
 *        gaps as black pixels, and the inset used to blend them over the base map
 *        at full weight — sunlit ground drawn black. The stub serves every other
 *        WMTS tile column pure black; masked, those columns show the base map.
 *        CONTROL: `?imagerymask=0` draws them black.
 *   0.2  THE FLOOR (B2): zoom (through OrbitControls' own minDistance) stops at the camera floor (25.5 km), not at the
 *        stale 0.012 pivot clamp that held it at ~45 km (measured 44.6 km).
 *   0.3  A DRAG IS NOT A TAP (B3): a drag at the floor leaves the altitude alone. The
 *        old click fallback resolved the drag's closing `click` on the nearest city
 *        dot and flew to 2 229 km (measured).
 *
 * Hermetic (helpers/earthview-harness.mjs aborts every external host; WMTS is
 * fulfilled here). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 420_000 });

const R_KM = 6371;

function plantWmts(seen) {
    return {
        match: /gibs\.earthdata\.nasa\.gov\/wmts\//,
        handle: (route) => {
            const url = route.request().url();
            // Only the DAILY imagery layer is stubbed: the base map is ALSO stitched from
            // GIBS (Blue Marble), and a black-striped base would make the mask's
            // "show the base map" indistinguishable from black. Other layers: no tile.
            if (!/VIIRS_NOAA20_CorrectedReflectance/.test(url)) return route.fulfill({ status: 404, body: '' });
            seen.push(url);
            const col = Number(url.match(/\/(\d+)\.(?:jpg|png)(?:\?|$)/)?.[1] ?? 0);
            const body = solidPng(512, 512, (col & 1) ? [40, 170, 60] : [0, 0, 0]);
            return route.fulfill({ status: 200, contentType: 'image/png', body, headers: { 'access-control-allow-origin': '*' } });
        },
    };
}

async function measureBlack(page, query) {
    const seen = [];
    const errors = await boot(page, query, { clouds: false, routes: [plantWmts(seen)] });
    await flyAndSettle(page, 38, -98, 1 + 1300 / R_KM);
    await sunBehindCamera(page);
    await page.waitForTimeout(6_000);   // tiles, stitch, upload
    const { img } = await canvasShot(page);
    let black = 0, n = 0;
    for (let y = Math.floor(img.height * 0.3); y < img.height * 0.7; y += 3) {
        for (let x = Math.floor(img.width * 0.3); x < img.width * 0.7; x += 3) {
            n++;
            if (lum(img, x, y) < 10) black++;
        }
    }
    return { share: black / n, tiles: seen.length, errors };
}

test('0.1 unimaged imagery shows the base map, not black (?imagerymask=0 control)', async ({ browser }) => {
    const a = await browser.newPage();
    const on = await measureBlack(a, '');
    await a.close();
    const b = await browser.newPage();
    const off = await measureBlack(b, '?imagerymask=0');
    await b.close();
    console.log(`black share: masked ${(on.share * 100).toFixed(1)} %, control ${(off.share * 100).toFixed(1)} %; tiles ${on.tiles}/${off.tiles}`);
    expect(on.errors).toEqual([]);
    expect(on.tiles, 'the imagery inset asked for WMTS tiles').toBeGreaterThan(0);
    expect(off.share, 'control: the black columns are drawn black').toBeGreaterThan(0.15);
    expect(on.share, 'masked: the base map shows through').toBeLessThan(off.share * 0.25);
});

test('0.2 + 0.3 zoom reaches the 25.5 km floor and a drag there keeps the altitude', async ({ page }) => {
    const errors = await boot(page, '', { clouds: false });
    await flyAndSettle(page, 45.9, 7.5, 1 + 200 / R_KM);
    // Ask for the ground: __evSetCamDist goes through controls.update(), so it lands where
    // OrbitControls' minDistance lets it (the clamp that held the old floor at 44.6 km).
    await page.evaluate(() => window.__evSetCamDist(1.0));
    await page.waitForTimeout(3_000);
    // A point on the canvas itself (panels float over much of it).
    const { cx, cy } = await page.evaluate(() => {
        const c = document.getElementById('c'), r = c.getBoundingClientRect();
        for (let fy = 0.5; fy < 0.9; fy += 0.04) for (let fx = 0.5; fx > 0.15; fx -= 0.04) {
            const x = r.left + r.width * fx, y = r.top + r.height * fy;
            const ok = [[-90, 0], [0, 0], [90, 30]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) === c);
            if (ok) return { cx: x, cy: y };
        }
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    const floorKm = await page.evaluate(() => (window.__evCamera().dist - 1) * 6371);
    console.log(`floor reached: ${floorKm.toFixed(1)} km (old code: 44.6 km)`);
    expect(floorKm, 'the camera reaches its floor').toBeLessThan(28);
    expect(floorKm).toBeGreaterThan(24);

    // A drag across the view from the floor.
    await page.mouse.move(cx - 75, cy);
    await page.mouse.down();
    for (let i = 1; i <= 15; i++) { await page.mouse.move(cx - 75 + i * 10, cy + i * 2); await page.waitForTimeout(30); }
    await page.mouse.up();
    await page.waitForTimeout(4_000);
    const cam = await page.evaluate(() => window.__evCamera());
    const afterKm = (cam.dist - 1) * 6371;
    console.log(`after drag: ${afterKm.toFixed(1)} km, flying ${cam.flying} (old code: 2 229 km)`);
    expect(cam.flying, 'the drag started no flight').toBe(false);
    expect(Math.abs(afterKm - floorKm) / floorKm, 'the drag kept the altitude').toBeLessThan(0.05);
    expect(errors).toEqual([]);
});
