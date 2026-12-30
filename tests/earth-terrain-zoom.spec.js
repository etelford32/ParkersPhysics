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
    const on = await measureBlack(a, '?ground=daily');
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

/** A point on the bare canvas (not under chrome), near the given fractions. */
async function canvasPoint(page, fx0 = 0.55, fy0 = 0.55) {
    return page.evaluate(([fx0, fy0]) => {
        const c = document.getElementById('c'), r = c.getBoundingClientRect();
        for (let d = 0; d < 0.3; d += 0.02) for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
            const fx = fx0 + sx * d, fy = fy0 + sy * d;
            const x = r.left + r.width * fx, y = r.top + r.height * fy;
            if (document.elementFromPoint(x, y) === c)
                return { x, y, ndc: [(x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1] };
        }
        return null;
    }, [fx0, fy0]);
}
const gcKm = (p, q) => {
    const D = Math.PI / 180, dlat = (q[0] - p[0]) * D, dlon = (q[1] - p[1]) * D;
    const a = Math.sin(dlat / 2) ** 2 + Math.cos(p[0] * D) * Math.cos(q[0] * D) * Math.sin(dlon / 2) ** 2;
    return 2 * R_KM * Math.asin(Math.sqrt(a));
};
const radial = (cam) => { const n = Math.hypot(...cam.pos); return cam.pos.map((c) => c / n); };
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

test('1.3 Map and Fly: zoom-through lands in a north-up nadir map, a drag pans the ground under the pointer, Esc returns to the orbit rig', async ({ page }) => {
    const errors = await boot(page, '', { clouds: false });
    await flyAndSettle(page, 40.0, -105.0, 1 + 80 / R_KM);
    await page.evaluate(() => window.__evSetCamDist(1.0));
    await page.waitForTimeout(1_500);
    const pt = await canvasPoint(page);
    expect(pt, 'a bare canvas point').not.toBeNull();
    await page.mouse.move(pt.x, pt.y);
    const under = (await page.evaluate((n) => window.__evPickMany([n]), pt.ndc))[0];
    // One push only arms; the second crosses into the Map. The pushes are dispatched IN the page:
    // a software renderer delivers CDP input when it is free, so two page.mouse.wheel calls 400 ms
    // apart arrived with event.timeStamps 1.3 s apart (measured — the mars.html double-tap scar),
    // which is no longer a double push. Busy-waiting between them pins the gap.
    await page.evaluate(([x, y]) => {
        const c = document.getElementById('c');
        const one = () => c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        one();
        const t0 = performance.now(); while (performance.now() - t0 < 900) { /* past the window */ }
        one();
    }, [pt.x, pt.y]);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__evCameraMode.get()), 'pushes 0.9 s apart only re-arm').toBe('orbit');
    await page.evaluate(([x, y]) => {
        const c = document.getElementById('c');
        const one = () => c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        one();
        const t0 = performance.now(); while (performance.now() - t0 < 300) { /* a second push, 0.3 s later */ }
        one();
    }, [pt.x, pt.y]);
    await page.waitForTimeout(1_200);
    expect(await page.evaluate(() => window.__evCameraMode.get()), 'a second push crosses into the Map').toBe('map');
    const st = await page.evaluate(() => window.__evCameraMode.state());
    console.log(`zoom-through: map at ${st.lat.toFixed(3)}, ${st.lon.toFixed(3)} (pointer's ground ${under[0].toFixed(3)}, ${under[1].toFixed(3)}), ${(st.altM / 1000).toFixed(1)} km`);
    expect(gcKm([st.lat, st.lon], under), 'the Map opens over the ground that was under the pointer').toBeLessThan(2);

    let cam = await page.evaluate(() => window.__evCamera());
    expect(dot3(cam.fwd, radial(cam)), 'the Map looks straight down').toBeLessThan(-0.9999);
    expect(cam.controls, 'the orbit rig rests while the Map drives').toBe(false);
    const centre = (await page.evaluate(() => window.__evPickMany([[0, 0], [0, 0.5]])));
    expect(centre[1][0], 'north is up on the Map').toBeGreaterThan(centre[0][0]);

    // A drag carries the ground under the pointer with it.
    const g0 = (await page.evaluate((n) => window.__evPickMany([n]), pt.ndc))[0];
    const dx = -90, dy = 60;
    await page.mouse.move(pt.x, pt.y); await page.mouse.down();
    for (let i = 1; i <= 6; i++) { await page.mouse.move(pt.x + dx * i / 6, pt.y + dy * i / 6); await page.waitForTimeout(60); }
    await page.mouse.up(); await page.waitForTimeout(1_000);
    const ndc1 = await page.evaluate(([x, y]) => {
        const r = document.getElementById('c').getBoundingClientRect();
        return [(x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1];
    }, [pt.x + dx, pt.y + dy]);
    const g1 = (await page.evaluate((n) => window.__evPickMany([n]), ndc1))[0];
    const gStill = (await page.evaluate((n) => window.__evPickMany([n]), pt.ndc))[0];
    const followKm = gcKm(g0, g1), movedKm = gcKm(g0, gStill);
    console.log(`drag: the grabbed ground is ${(followKm * 1000).toFixed(0)} m from the pointer; the ground at the old pointer moved ${movedKm.toFixed(2)} km`);
    expect(movedKm, 'the drag moved the map').toBeGreaterThan(0.5);
    expect(followKm, 'the grabbed ground followed the pointer').toBeLessThan(movedKm * 0.05);
    expect(await page.evaluate(() => window.__evCameraMode.get()), 'a drag is not a tap (no fly-off)').toBe('map');

    // The wheel zooms toward the pointer in the Map too.
    const a0 = (await page.evaluate(() => window.__evCameraMode.state())).altM;
    const p2 = await canvasPoint(page, 0.62, 0.62);
    const w0 = (await page.evaluate((n) => window.__evPickMany([n]), p2.ndc))[0];
    await page.mouse.move(p2.x, p2.y);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(100); }
    await page.waitForTimeout(800);
    const w1 = (await page.evaluate((n) => window.__evPickMany([n]), p2.ndc))[0];
    const a1 = (await page.evaluate(() => window.__evCameraMode.state())).altM;
    console.log(`map zoom ${(a0 / 1000).toFixed(1)} → ${(a1 / 1000).toFixed(1)} km: the pointer's ground moved ${(gcKm(w0, w1) * 1000).toFixed(0)} m`);
    expect(a1, 'the wheel zoomed in').toBeLessThan(a0 * 0.6);
    expect(gcKm(w0, w1) * 1000, 'the pointer\'s ground stayed under it').toBeLessThan(a0 * 0.01);

    // Fly: W moves along the heading; the camera's up is the local vertical.
    await page.click('#ev-cam-mode button[data-mode="fly"]');
    await page.waitForTimeout(500);
    const f0 = await page.evaluate(() => window.__evCameraMode.state());
    await page.mouse.move(pt.x, pt.y);
    await page.keyboard.down('w'); await page.waitForTimeout(1_500); await page.keyboard.up('w');
    await page.waitForTimeout(300);
    const f1 = await page.evaluate(() => window.__evCameraMode.state());
    cam = await page.evaluate(() => window.__evCamera());
    const brg = Math.atan2(Math.sin((f1.lon - f0.lon) * Math.PI / 180) * Math.cos(f1.lat * Math.PI / 180),
        Math.cos(f0.lat * Math.PI / 180) * Math.sin(f1.lat * Math.PI / 180) - Math.sin(f0.lat * Math.PI / 180) * Math.cos(f1.lat * Math.PI / 180) * Math.cos((f1.lon - f0.lon) * Math.PI / 180)) * 180 / Math.PI;
    const dBrg = Math.abs(((brg - f0.heading) % 360 + 540) % 360 - 180);
    console.log(`fly: W moved ${(gcKm([f0.lat, f0.lon], [f1.lat, f1.lon]) * 1000).toFixed(0)} m on bearing ${brg.toFixed(1)}° (heading ${f0.heading.toFixed(1)}°)`);
    expect(gcKm([f0.lat, f0.lon], [f1.lat, f1.lon]), 'W moved the camera').toBeGreaterThan(0.1);
    expect(dBrg, 'along the heading').toBeLessThan(2);
    expect(dot3(cam.up, radial(cam)), 'Fly keeps the local vertical up').toBeGreaterThan(0.9999);

    // Esc hands back to the orbit rig with its own up vector, and the wheel works again.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    cam = await page.evaluate(() => window.__evCamera());
    expect(cam.mode).toBe('orbit');
    expect(cam.controls, 'the orbit rig drives again').toBe(true);
    expect(cam.up, 'camera.up is back to the axis OrbitControls cached').toEqual([0, 1, 0]);
    const d0 = cam.dist;
    await page.mouse.move(pt.x, pt.y);
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(120); }
    await page.waitForTimeout(1_500);
    expect((await page.evaluate(() => window.__evCamera())).dist, 'the orbit wheel zooms out again').toBeGreaterThan(d0);
    expect(errors).toEqual([]);
});

/** Map at 6 km over the plains with the globe turning; how far the ground under the centre slides in 12 s (km). */
async function mapRideDrift(page, query) {
    await page.addInitScript(() => localStorage.setItem('parkersphysics.planetRotation', '1'));
    const errors = await boot(page, query, { clouds: false });
    await flyAndSettle(page, 38.0, -98.0, 1 + 80 / R_KM);
    await page.evaluate(() => window.__evCameraMode.set('map', { lat: 38, lon: -98, altM: 6000, heading: 0 }));
    await page.waitForTimeout(1_500);
    const c0 = (await page.evaluate(() => window.__evPickMany([[0, 0]])))[0];
    await page.waitForTimeout(12_000);
    const c1 = (await page.evaluate(() => window.__evPickMany([[0, 0]])))[0];
    return { km: gcKm(c0, c1), c0, errors };
}

test('1.3 the Map rides the turning Earth (?camride=0 control)', async ({ browser }) => {
    const a = await browser.newPage();
    const on = await mapRideDrift(a, '');
    await a.close();
    const b = await browser.newPage();
    const off = await mapRideDrift(b, '?camride=0');
    await b.close();
    console.log(`centre ground slid ${(on.km * 1000).toFixed(1)} m in 12 s riding the Earth; ${(off.km * 1000).toFixed(0)} m held in world space`);
    expect(gcKm(on.c0, [38, -98]), 'the Map is over its place').toBeLessThan(0.5);
    expect(off.km, 'control: a world-fixed camera loses its place as the globe turns').toBeGreaterThan(1);
    expect(on.km, 'riding the Earth it stays over its place').toBeLessThan(off.km * 0.02);
    expect(on.errors).toEqual([]);
});

// ── 3.3 THE RINGS LEAD A LOW VIEW ──────────────────────────────────────────────────────────
// Fly mode 300 m above the plateau looking east, 5° below the horizon: the rings' centres sit
// ahead of the camera along the heading (js/earth-terrain-lod.js LEAD), so the same vertices
// cover farther forward. CONTROL: ?terrainlead=0 — camera-centred rings.
async function flyEast(page, query) {
    await mockPlateau(page);
    const errors = await boot(page, query, { clouds: false });
    await flyAndSettle(page, 40.0, -105.0, 1 + 60 / R_KM);
    await page.evaluate((m) => window.__evCameraMode.set('fly', { lat: 40, lon: -105, altM: m, heading: 90, pitch: -5 }), PLATEAU_M + 300);
    await page.waitForTimeout(2_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 180_000 });
    const t = await page.evaluate(() => window.__evTerrain());
    const f = t.levels[0];
    const centreLon = f.lonMin + f.lonSpan / 2, centreLat = (f.latMin + f.latMax) / 2;
    // how far ahead (east) of the camera the finest ring's centre is, in its own cells
    const aheadCells = (centreLon - (-105)) / (f.lonSpan / 256);
    return { t, aheadCells, offNorthCells: (centreLat - 40) / f.cellLat, errors };
}

test('3.3 in Fly mode the rings lead the view along the heading (?terrainlead=0 control)', async ({ browser }) => {
    const a = await browser.newPage();
    const on = await flyEast(a, '?terrain3d=1');
    await a.close();
    const b = await browser.newPage();
    const off = await flyEast(b, '?terrain3d=1&terrainlead=0');
    await b.close();
    console.log(`lead ${on.t.lead?.lead} heading ${on.t.lead?.heading}° (view ${on.t.view?.headingDeg?.toFixed(1)}°, ${on.t.view?.pitchDownDeg?.toFixed(1)}° down): finest ring centre ${on.aheadCells.toFixed(1)} cells ahead; control ${off.aheadCells.toFixed(1)}`);
    expect(on.t.view.pitchDownDeg, 'the terrain reads the camera looking just below the horizon').toBeLessThan(10);
    expect(Math.abs(on.t.view.headingDeg - 90), 'and looking east').toBeLessThan(2);
    expect(on.t.lead.lead, 'the rings lead a low view').toBe(0.5);
    expect(on.t.lead.heading).toBe(90);
    expect(on.aheadCells, 'the finest ring is centred LEAD × S/2 = 64 cells of ground ahead (84 of its narrower longitude cells at 40°)').toBeGreaterThan(70);
    expect(on.aheadCells).toBeLessThan(100);
    expect(Math.abs(on.offNorthCells), 'and not to the side').toBeLessThan(18);
    expect(off.t.lead.lead, 'control: no lead').toBe(0);
    expect(Math.abs(off.aheadCells), 'control: the ring is centred on the camera').toBeLessThan(18);
    expect(on.errors).toEqual([]);
});
