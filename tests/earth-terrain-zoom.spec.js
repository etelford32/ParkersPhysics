import { test, expect } from '@playwright/test';
import { boot, flyAndSettle, sunBehindCamera, canvasShot, lum, cameraFrame } from './helpers/earthview-harness.mjs';
import { solidPng, demTilePng } from './fixtures/climalytix-mocks.mjs';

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

// ── Phase 1 (EARTHVIEW_TERRAIN_ZOOM_PLAN.md §3) ──────────────────────────────────────────────
// A 2 km plateau with gentle 20 m swells every ~250 m: flat enough to know the ground exactly,
// textured enough that a frame shows when it moves.
const PLATEAU_M = 2000;
const plateau = (lat, lon) => PLATEAU_M + 20 * Math.sin(lat * 444) * Math.sin(lon * 340);

async function mockPlateau(page) {
    await page.route(/\/api\/elevation\/glo30\?/, (route) => route.fulfill({ status: 404, body: '' }));
    await page.route(/\/api\/climalytix\/dem\?/, (route) => {
        const u = new URL(route.request().url());
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, plateau) });
    });
}

async function landOnPlateau(page, query) {
    await mockPlateau(page);
    const errors = await boot(page, query, { clouds: false });
    await flyAndSettle(page, 40.0, -105.0, 1 + 60 / R_KM);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 180_000 });
    // Ask for the ground repeatedly: the floor follows the terrain as its finer rings land.
    for (let i = 0; i < 8; i++) {
        await page.evaluate(() => window.__evSetCamDist(1.0));
        await page.waitForTimeout(2_500);
    }
    await page.waitForFunction(() => window.__evTerrain().settled, null, { timeout: 180_000 });
    await page.evaluate(() => window.__evSetCamDist(1.0));
    await page.waitForTimeout(2_000);
    return errors;
}

test('1.1 + 1.2 the camera comes down to ~300 m above the drawn ground, at true scale (?camfloor=fixed control)', async ({ browser }) => {
    const a = await browser.newPage();
    const errors = await landOnPlateau(a, '?terrain3d=1');
    const cam = await a.evaluate(() => window.__evCamera());
    const terr = await a.evaluate(() => window.__evTerrain());
    const aslKm = (cam.dist - 1) * R_KM;
    console.log(`floor: ${aslKm.toFixed(3)} km above sea level, ground ${cam.ground?.m?.toFixed(0)} m (ring ${cam.ground?.k}, cell ${cam.ground?.cellM?.toFixed(0)} m), AGL ${cam.aglM.toFixed(0)} m, exaggeration ×${terr.exaggeration}`);
    expect(cam.ground, 'the floor read the ground from the terrain rings').not.toBeNull();
    expect(Math.abs(cam.ground.m - PLATEAU_M), 'the ground it read is the plateau').toBeLessThan(25);
    expect(cam.aglM, 'the camera stands ~300 m above the drawn ground').toBeGreaterThan(280);
    expect(cam.aglM).toBeLessThan(330);
    expect(terr.exaggeration, 'at the floor the relief is drawn at true scale').toBe(1);
    expect(errors).toEqual([]);
    await a.close();

    const b = await browser.newPage();
    await landOnPlateau(b, '?terrain3d=1&camfloor=fixed');
    const fixedKm = await b.evaluate(() => (window.__evCamera().dist - 1) * 6371);
    console.log(`control (?camfloor=fixed): ${fixedKm.toFixed(1)} km`);
    expect(fixedKm, 'control: the constant 25 km floor').toBeGreaterThan(24);
    await b.close();
});

/** Wheel in at an off-centre canvas point; how far the ground under the cursor moved (km). */
async function zoomDrift(page, query) {
    const errors = await boot(page, query, { clouds: false });
    await flyAndSettle(page, 39.0, -105.5, 1 + 400 / R_KM);
    const pt = await page.evaluate(() => {
        const c = document.getElementById('c'), r = c.getBoundingClientRect();
        for (let fy = 0.62; fy < 0.9; fy += 0.03) for (let fx = 0.66; fx > 0.2; fx -= 0.03) {
            const x = r.left + r.width * fx, y = r.top + r.height * fy;
            if (document.elementFromPoint(x, y) === c && Math.abs(fx - 0.5) > 0.12)
                return { x, y, ndc: [(x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1] };
        }
        return null;
    });
    expect(pt, 'an off-centre point on the canvas').not.toBeNull();
    const pick = async () => (await page.evaluate((n) => window.__evPickMany([n]), pt.ndc))[0];
    const D = Math.PI / 180;
    const gc = (p, q) => {
        const dlat = (q[0] - p[0]) * D, dlon = (q[1] - p[1]) * D;
        const a = Math.sin(dlat / 2) ** 2 + Math.cos(p[0] * D) * Math.cos(q[0] * D) * Math.sin(dlon / 2) ** 2;
        return 2 * R_KM * Math.asin(Math.sqrt(a));
    };
    // Let the arrival's damping and the horizon tilt finish first: a camera still easing moves
    // the ground under a still cursor on its own (measured: ~10 km in the first seconds).
    await page.waitForTimeout(8_000);
    const idle0 = await pick();
    await page.waitForTimeout(3_000);
    const idleKm = gc(idle0, await pick());
    const before = await pick();
    const km0 = await page.evaluate(() => (window.__evCamera().dist - 1) * 6371);
    await page.mouse.move(pt.x, pt.y);
    for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(120); }
    await page.waitForTimeout(2_500);
    const after = await pick();
    const km1 = await page.evaluate(() => (window.__evCamera().dist - 1) * 6371);
    return { driftKm: gc(before, after), idleKm, km0, km1, errors };
}

test('1.4 the wheel zooms toward the ground under the cursor (?zoomcursor=0 control)', async ({ browser }) => {
    const a = await browser.newPage();
    const on = await zoomDrift(a, '');
    await a.close();
    const b = await browser.newPage();
    const off = await zoomDrift(b, '?zoomcursor=0');
    await b.close();
    console.log(`zoom ${on.km0.toFixed(0)} → ${on.km1.toFixed(0)} km: ground under the cursor moved ${on.driftKm.toFixed(2)} km (idle, no wheel, 3 s: ${on.idleKm.toFixed(2)} km); control ${off.km0.toFixed(0)} → ${off.km1.toFixed(0)} km moved ${off.driftKm.toFixed(1)} km`);
    expect(on.km1, 'the wheel zoomed in').toBeLessThan(on.km0 * 0.7);
    expect(off.km1).toBeLessThan(off.km0 * 0.7);
    expect(off.driftKm, 'control: a centre dolly slides the cursor\'s ground away').toBeGreaterThan(20);
    expect(on.driftKm, 'the cursor\'s ground stays under it').toBeLessThan(off.driftKm * 0.1);
    expect(on.errors).toEqual([]);
});
