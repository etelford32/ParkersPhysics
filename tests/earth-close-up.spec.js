/**
 * earth-close-up.spec.js — EarthView close up (EARTHVIEW_VISUALS_PLAN.md Step 5), in the page.
 *
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx playwright test tests/earth-close-up.spec.js --workers=1 --trace off
 *
 *   1. A MOVING VIEW IS NO GRAINIER THAN A STILL ONE and shows the same picture.
 *      Control: the mean dropped on motion, as it was (__cloudLook.carry(false)).
 *   2. THE CLOUD THINS CLOSE TO THE CAMERA so that the ground shows, and only over
 *      the ground. Control: __evCloudNear(false).
 *   3. THE GROUND CARRIES NO CLOUD: the newest 8-day picture is planted white, the
 *      older ones green; green is drawn. Control: ?ground=daily, whose one day is white.
 *   4. BY DAY THE REGIONAL WINDOW ASKS FOR THE 1 KM PICTURE at twice the infrared's size.
 * The arithmetic is tests/earth-close-up.mjs.
 */
import { test, expect } from '@playwright/test';
import { boot, canvasShot, encodePng, flyAndSettle, sunBehindCamera } from './helpers/earthview-harness.mjs';

const log = (k, v) => console.log(`MEASURE ${k} ${typeof v === 'number' ? v.toFixed(5) : JSON.stringify(v)}`);
test.describe.configure({ timeout: 300_000 });

test('a moving view is no grainier than a still one; cloud thins near the camera', async ({ page }) => {
    const errors = await boot(page, '?verdict=0', { clouds: true });
    // Low cloud 120 km below the camera, seen at a slant; `km` up, `pitch` below level.
    const pose = (km, pitch, low = 0.7) => page.evaluate(async ({ km, pitch, low }) => {
        const D = Math.PI / 180, rot = window.__evEarthRot?.() ?? 0, r = 1 + km / 6371;
        const up = [Math.cos(rot), 0, -Math.sin(rot)], fwd = [0, 1, 0], c = Math.cos(pitch * D), s = Math.sin(pitch * D);
        window.__cloudBase.plant({ lat: 0, lon: 0, radiusDeg: 14, tC: 26, rhPct: 65, rateMmH: 0, low, ...(low === 1 ? { sat: { topKm: 3 } } : {}) });
        const pos = up.map((v) => v * r);
        window.__evTestPose({ pos, look: pos.map((v, i) => v + fwd[i] * c - up[i] * s), up: pitch > 80 ? fwd : up, fov: 45 });
        window.__evSetSunDir(...up.map((v, i) => 0.77 * v + 0.64 * fwd[i]));
        for (let i = 0; i < 3; i++) await new Promise((res) => requestAnimationFrame(res));
    }, { km, pitch, low });
    const solo = (o) => page.evaluate((o) => window.__cloudLook.soloStats({ steps: 24, accumulated: true, ...o }), o);

    await pose(120, 30);
    const N = 12, PAN = 6e-5;                          // ~0.4 km a frame
    const run = async (carry, o) => { await page.evaluate((c) => window.__cloudLook.carry(c), carry); return solo(o); };
    // `stillOld` is the level a settled view had until 2026-12-29: the plan's target.
    const stillOld = await run(false, { frames: 30 }), movingOld = await run(false, { frames: N, pan: PAN });
    const still = await run(true, { frames: 30 }), moving = await run(true, { frames: N, pan: PAN });
    log('grain_still_old', stillOld.grain); log('grain_moving_old', movingOld.grain); log('grain_still', still.grain); log('grain_moving', moving.grain);
    expect(still.n, 'cloud is in view').toBeGreaterThan(1000);
    expect(moving.grain, 'moving, against a still view as it was').toBeLessThan(stillOld.grain);
    expect(movingOld.grain, 'the mean dropped on motion (the control)').toBeGreaterThan(1.5 * stillOld.grain);
    expect(still.grain, 'and a still view settles further').toBeLessThan(stillOld.grain);

    // ── 2. thin near the camera ──────────────────────────────────────────────
    const near = async (km, pitch, on) => { await pose(km, pitch, 1); await page.evaluate((on) => window.__evCloudNear(on), on); return (await solo({ frames: 1, accumulated: false })).alpha; };
    const [thin, whole, far, level] = [await near(30, 89, true), await near(30, 89, false), await near(160, 89, true), await near(160, 89, false)];
    log('alpha_30km', thin); log('alpha_30km_off', whole); log('alpha_160km', far); log('alpha_160km_off', level);
    expect(whole, 'there is cloud to thin').toBeGreaterThan(0.4);
    expect(thin, '30 km up it is a veil').toBeLessThan(whole * 0.25);
    expect(Math.abs(far - level), '160 km up nothing changes').toBeLessThan(0.02);
    await page.evaluate(() => window.__evCloudNear(true));
    expect(errors, errors.join(' | ')).toEqual([]);
});

const solid = (rgb) => encodePng(512, 512, () => [...rgb, 255]);
const WHITE = solid([235, 236, 238]), GREEN = solid([30, 120, 30]);
/** What NASA's tile service answers: `daily` one white day; the 8-day pictures green, but the newest is white. */
function groundTiles(asked) {
    let newest = null;
    return { match: /gibs\.earthdata\.nasa\.gov\/wmts/, handle: (route) => {
        const url = route.request().url(), day = url.match(/\/default\/(\d{4}-\d\d-\d\d)\//)?.[1];
        const send = (body) => route.fulfill({ status: 200, contentType: 'image/png', body, headers: { 'access-control-allow-origin': '*' } });
        if (/CorrectedReflectance_TrueColor/.test(url)) return send(WHITE);
        if (/M5-M4-M3_8Day/.test(url)) {
            // The newest period is not published yet, as on most days.
            newest ??= [...periodDays()][0];
            asked.push(day);
            if (day === newest) return route.fulfill({ status: 404, body: '' });
            return send(day === [...periodDays()][1] ? WHITE : GREEN);
        }
        return route.fulfill({ status: 404, body: '' });
    } };
}
import { periodStarts } from '../js/clear-ground.js';
const periodDays = () => periodStarts(Date.now());

for (const [q, name] of [['?verdict=0', 'the ground carries no cloud'], ['?verdict=0&ground=daily', 'control: one day of photographs does']]) {
    test(name, async ({ page }) => {
        const asked = [];
        const errors = await boot(page, q, { clouds: false, routes: [groundTiles(asked)] });
        await flyAndSettle(page, 24, 10, 1.25);           // the Sahara: ground that is neither green nor white
        await page.waitForFunction(() => /Ground|Imagery/.test(document.getElementById('ev-lod-sources').textContent), null, { timeout: 90_000 });
        await sunBehindCamera(page);
        const { img } = await canvasShot(page), o = ((img.height >> 1) * img.width + (img.width >> 1)) * 4;
        const [r, g, b] = img.data.slice(o, o + 3), text = await page.locator('#ev-lod-sources').textContent();
        log(`ground${q.includes('daily') ? '_daily' : ''}`, [r, g, b]);
        if (q.includes('daily')) {
            expect(Math.min(r, g, b) / Math.max(r, g, b), 'white: the cloud of that day').toBeGreaterThan(0.75);
        } else {
            expect(g, 'green: the clearest look').toBeGreaterThan(1.4 * r);
            expect(text).toMatch(/Ground .*clearest of 4 NASA 8-day pictures/);
            expect(new Set(asked).size).toBeGreaterThanOrEqual(5);
        }
        expect(errors, errors.join(' | ')).toEqual([]);
    });
}

test('by day the regional window asks for the 1 km picture at twice the infrared size', async ({ page }) => {
    // Midday over the Americas, whatever the hour the gate runs at.
    const noon = Math.floor(Date.now() / 86_400_000 - 1) * 86_400_000 + 17 * 3_600_000;
    await page.addInitScript((shift) => { const R = Date; globalThis.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + shift); } static now() { return R.now() + shift; } }; }, noon - Date.now());
    const seen = [];
    const visible = { match: /Red_Visible/, handle: (route) => {
        const u = new URL(route.request().url());
        seen.push({ layer: u.searchParams.get('LAYERS'), bbox: u.searchParams.get('BBOX'), W: +u.searchParams.get('WIDTH') });
        return route.fulfill({ status: 200, contentType: 'image/png', body: encodePng(16, 16, (x) => (x % 4 ? [40, 40, 40, 255] : [160, 160, 160, 255])), headers: { 'access-control-allow-origin': '*' } });
    } };
    const gibs = [];
    const errors = await boot(page, '?verdict=0', { clouds: true, gibs, routes: [visible] });
    await flyAndSettle(page, 32, -88, 1.1);
    await page.waitForFunction(() => window.__evCloudDetail().status === 'live', null, { timeout: 90_000 });
    const vis = seen.filter((s) => s.bbox !== '-90,-180,90,180').at(-1), state = await page.evaluate(() => window.__evCloudDetail());
    const ir = gibs.filter((g) => /Band13/.test(g.layer) && g.bbox.join() === vis?.bbox.split(',').map(Number).join()).at(-1);
    log('window', { visible: vis?.W, infrared: ir?.W, kmPerPx: state.kmPerPx, tex: state.tex?.w });
    expect(vis, 'a regional daylight picture was asked for').toBeTruthy();
    expect(vis.W / ir.W, 'twice as many pixels across').toBeGreaterThan(1.95);
    expect(state.tex.w).toBe(vis.W);
    expect(state.kmPerPx).toBeLessThan(1.05);
    expect(errors, errors.join(' | ')).toEqual([]);
});
