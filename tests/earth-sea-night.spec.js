/**
 * earth-sea-night.spec.js — the sea, the city lights and the Moon on EarthView's
 * own canvas (EARTHVIEW_VISUALS_PLAN.md Step 4).
 *
 *   1. The Sun on the sea: brighter and warmer in the middle than at its edge,
 *      and it goes where the Sun goes.
 *   2. Night clouds follow the Moon: its phase sets their brightness, its place
 *      says which side is lit. In 3-D and on the flat shells phones get.
 *   3. City lights: close in, NASA's 500 m tile is drawn where it belongs, and
 *      it is not fetched by day.
 *   4. The sea's colour: the Bahama Banks are green, the deep Atlantic is not.
 *   5. The terrain program still links inside 16 samplers.
 *
 * NEGATIVE CONTROL: `__evSeaNight(false)` is all of it as drawn until 2026-12-29.
 * Seen only on a software renderer.
 */
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { boot, encodePng, decodePng } from './helpers/earthview-harness.mjs';
import { toneCode } from '../js/cloud-tone.js';
import { tileSpanDeg } from '../js/earth-detail-inset.js';
import { MOONLIGHT } from '../js/moonlight.js';

test.describe.configure({ timeout: 300_000, mode: 'parallel' });
const D = Math.PI / 180;
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

async function open(page, query, opts) {
    await page.setViewportSize({ width: 760, height: 560 });
    await page.addInitScript(() => {
        for (const e of ['satellite-update', 'satellite-motion', 'satellite-time']) window.addEventListener(e, (x) => { if (window.__plant && !window.__planting) x.stopImmediatePropagation(); }, { capture: true });
    });
    const errors = await boot(page, '?verdict=0' + query, opts);
    await page.waitForFunction(() => { const s = window.__evSeaNight?.(); return s && s.sea && s.lights; }, null, { timeout: 90_000 });
    await page.evaluate(() => { document.querySelector('.pp-consent-banner')?.remove(); document.head.insertAdjacentHTML('beforeend', '<style>body *{visibility:hidden!important} #c{visibility:visible!important}</style>'); });
    return errors;
}
/** Stand over a place on the turning globe (or a world direction), looking down. Returns the world direction and the globe's turn. */
const stand = (page, { lat, lon, dir, r = 2.4, fov = 30 }) => page.evaluate(({ lat, lon, dir, r, fov, D }) => {
    let n = dir;
    if (!n) { const a = lon * D + window.__evSpin(), c = Math.cos(lat * D); n = [c * Math.cos(a), Math.sin(lat * D), -c * Math.sin(a)]; }
    window.__evTestPose({ pos: n.map((v) => v * r), look: [0, 0, 0], up: [0, 1, 0], fov });
    return n;
}, { lat, lon, dir, r, fov, D });
async function shot(page, name) {
    await page.evaluate(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r)); });
    const png = await page.locator('#c').screenshot({ timeout: 120_000 });
    if (process.env.SN_SHOTS && name) writeFileSync(`${process.env.SN_SHOTS}/${name}.png`, png);
    return decodePng(png);
}
/** Mean colour of a box centred at (fx, fy) of the frame. */
function box(im, fx, fy, half = 8) {
    const c = [0, 0, 0], x0 = Math.round(im.width * fx), y0 = Math.round(im.height * fy); let n = 0;
    for (let y = y0 - half; y <= y0 + half; y++) for (let x = x0 - half; x <= x0 + half; x++) { const o = (y * im.width + x) * 4; for (let k = 0; k < 3; k++) c[k] += im.data[o + k]; n++; }
    return c.map((v) => v / n);
}
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const sunAt = (page, d) => page.evaluate((d) => window.__evSetSunDir(...d), d);
const sea = (page, on) => page.evaluate((on) => window.__evSeaNight(on), on);

test('the Sun on the sea has a warm bright middle, and moves with the Sun', async ({ page }) => {
    const errors = await open(page, '&volumetric=0', { clouds: false, lights: false });
    const n = await stand(page, { lat: -5, lon: -150 }), east = unit([n[2], 0, -n[0]]);     // open Pacific
    const look = async (deg, name) => {
        await sunAt(page, unit(n.map((v, i) => v * Math.cos(deg * D) + east[i] * Math.sin(deg * D))));
        const im = await shot(page, name); let best = [0, 0], top = -1;
        for (let y = 90; y < im.height - 90; y += 6) for (let x = 120; x < im.width - 120; x += 6) { const l = lum(box(im, x / im.width, y / im.height, 4)); if (l > top) { top = l; best = [x, y]; } }
        const mid = box(im, best[0] / im.width, best[1] / im.height, 5), rim = box(im, best[0] / im.width, (best[1] + (best[1] < im.height / 2 ? 235 : -235)) / im.height, 5);
        return { x: best[0], mid, rim, gain: lum(mid) / lum(rim), warm: (mid[0] / mid[2]) / (rim[0] / rim[2]) };
    };
    const now = await look(0, 'glint-0'), moved = await look(24, 'glint-24');
    await sea(page, false);
    const was = await look(0, 'glint-was');
    const p = (r) => `middle ${r.mid.map(Math.round)} edge ${r.rim.map(Math.round)}: ${r.gain.toFixed(2)}x brighter, ${r.warm.toFixed(2)}x warmer`;
    console.log(`MEASURE glint now ${p(now)} | control ${p(was)} | Sun 24 deg east moves it ${moved.x - now.x} px`);
    expect(now.gain).toBeGreaterThan(1.8);
    expect(now.warm).toBeGreaterThan(1.3);
    expect(now.mid[0], 'gold, not grey').toBeGreaterThan(now.mid[2] * 1.05);
    expect(lum(now.mid), 'control: the old disc is dim…').toBeGreaterThan(lum(was.mid) * 1.35);
    expect(moved.x - now.x, 'it follows the Sun').toBeGreaterThan(25);
    expect(was.mid[0], '…and blue-grey').toBeLessThan(was.mid[2]);
    expect(errors.filter((e) => /shader|GLSL|WebGLProgram|ERROR/i.test(e))).toEqual([]);
});

for (const [kind, query] of [['3-D', '&volumetric=1&cloud_quality=1&cloud_steps=20'], ['flat', '&volumetric=0&cloud_quality=0']]) test(`${kind} night clouds follow the Moon's phase and place`, async ({ page }) => {
    const errors = await open(page, query, { clouds: true, lights: false });
    await page.evaluate(async (red) => {                       // one even sheet of thick cloud round the planet
        const THREE = await import('three'), px = new Uint8Array(64 * 32 * 4);
        for (let i = 0; i < px.length; i += 4) px.set([red, 0, 110, 255], i);
        const t = new THREE.DataTexture(px, 64, 32, THREE.RGBAFormat); t.needsUpdate = true;
        window.__plant = true; window.__planting = true;
        window.dispatchEvent(new CustomEvent('satellite-update', { detail: { compositeTex: t, source: 'planted', mode: 'live', weight: 1, frameTimeMs: window.__evCloudTime().simTimeMs, describe: '', diag: {} } }));
        window.__planting = false;
    }, Math.round(255 * toneCode(0.7)));
    const n = await stand(page, { lat: 10, lon: -150 });
    await sunAt(page, n.map((v) => -v));                       // midnight below
    const east = unit([n[2], 0, -n[0]]), scene = ([x, y, z]) => [x, -z, y];          // world to the Moon's equatorial frame
    const night = async (light, deg = 0, name) => {
        const dir = unit(n.map((v, i) => v * Math.cos(deg * D) + east[i] * Math.sin(deg * D)));
        await page.evaluate((m) => window.__evSeaNight(undefined, { moon: m }), { u: scene(dir), level: MOONLIGHT.full * light ** MOONLIGHT.adapt });
        const im = await shot(page, name && `moon-${kind}-${name}`);
        return { mid: lum(box(im, 0.5, 0.5, 14)), west: lum(box(im, 0.34, 0.5, 10)), east: lum(box(im, 0.66, 0.5, 10)), c: box(im, 0.5, 0.5, 14) };
    };
    const full = await night(1, 0, 'full'), half = await night(0.09), none = await night(0, 0, 'new'), side = await night(1, 65, 'east');
    await sea(page, false);
    const wasFull = await night(1), wasNone = await night(0);
    console.log(`MEASURE ${kind} night cloud: full ${full.mid.toFixed(1)} [${full.c.map(Math.round)}], quarter ${half.mid.toFixed(1)}, new ${none.mid.toFixed(1)}; Moon in the east: ${side.west.toFixed(1)} west, ${side.east.toFixed(1)} east | control ${wasFull.mid.toFixed(1)} / ${wasNone.mid.toFixed(1)}`);
    expect(full.mid, 'a full Moon shows the clouds').toBeGreaterThan(45);
    expect(full.mid, 'and it is still night').toBeLessThan(140);
    expect(half.mid).toBeLessThan(full.mid * 0.75);
    expect(half.mid).toBeGreaterThan(none.mid * 1.3);
    expect(none.mid, 'a new Moon: almost nothing').toBeLessThan(full.mid * 0.35);
    expect(full.c[2], 'silver').toBeGreaterThan(full.c[0]);
    expect(side.east, 'the Moon side is lit').toBeGreaterThan(side.west * 1.4);
    expect(Math.abs(wasFull.mid - wasNone.mid), 'control: the old night took no notice of the Moon').toBeLessThan(1.5);
    expect(errors.filter((e) => /shader|GLSL|WebGLProgram|ERROR/i.test(e))).toEqual([]);
});

test('the 500 m city lights are drawn where they belong, and only fetched at night', async ({ page }) => {
    const asked = [], AT = { lat: 23.05, lon: 12.02 };         // the empty Sahara: nothing of the 10 km map to help
    const tile = { match: /VIIRS_Black_Marble/, handle: (r) => {
        const [, z, row, col] = r.request().url().match(/500m\/(\d+)\/(\d+)\/(\d+)\.png/).map(Number), s = tileSpanDeg(z);
        asked.push(r.request().url());
        return r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: encodePng(512, 512, (x, y) => {
            const lon = -180 + (col + (x + 0.5) / 512) * s, lat = 90 - (row + (y + 0.5) / 512) * s;
            return Math.abs(lon - AT.lon) < 0.12 && Math.abs(lat - AT.lat) < 0.12 ? [255, 255, 255, 255] : [43, 51, 85, 255];     // a town on moonlit ground
        }) });
    } };
    await open(page, '&volumetric=0', { clouds: false, lights: true, routes: [tile] });
    const go = (la, lo) => page.evaluate(([la, lo]) => { window.__evCameraMode.set('free', { lat: la, lon: lo, altM: 500_000, heading: 0, pitch: -90 }); window.__evCameraMode.setLens(40); }, [la, lo]);
    const over = await page.evaluate(({ lat, lon, D }) => { const a = lon * D + window.__evSpin(), c = Math.cos(lat * D); return [c * Math.cos(a), Math.sin(lat * D), -c * Math.sin(a)]; }, { ...AT, D });
    await sunAt(page, over);                                   // noon
    await go(AT.lat, AT.lon); await page.waitForTimeout(6000);
    expect(asked.length, 'nothing fetched by day').toBe(0);
    await sunAt(page, over.map((v) => -v));                    // midnight, the camera still
    await page.waitForFunction(() => window.__evSeaNight().window, null, { timeout: 60_000 });
    await page.evaluate(() => window.__evSeaNight(undefined, { moon: { u: [1, 0, 0], level: 0 } }));
    const im = await shot(page, 'lamps'), mid = box(im, 0.5, 0.5, 3), off = box(im, 0.6, 0.62, 6);
    await sea(page, false);
    const was = box(await shot(page), 0.5, 0.5, 3);
    console.log(`MEASURE city lights: town ${mid.map(Math.round)}, bare ground beside it ${off.map(Math.round)}, the old map there ${was.map(Math.round)}; ${asked.length} tiles`);
    expect(lum(mid)).toBeGreaterThan(150);
    expect(lum(off), 'the moonlit ground in the picture is not a light').toBeLessThan(12);
    expect(lum(was), 'control').toBeLessThan(40);
    expect(asked.length).toBeLessThanOrEqual(16);
});

test('the sea has its measured colour, and the terrain program fits', async ({ page }) => {
    const errors = await open(page, '&volumetric=0&terrain3d=1', { clouds: false, lights: false });
    const at = async (lat, lon) => {
        const n = await stand(page, { lat, lon, r: 1.6, fov: 20 }), no = unit([-n[1] * n[0], 1 - n[1] * n[1], -n[1] * n[2]]);
        await sunAt(page, unit(n.map((v, i) => v * 0.62 + no[i] * 0.78)));       // the glint stays off the middle
        return box(await shot(page), 0.5, 0.5, 4);
    };
    const bank = await at(24.0, -77.9), deep = await at(27, -60), shelf = await at(-45, -63), chart = await (async () => { await sea(page, false); return { shelf: await at(-45, -63), deep: await at(27, -60) }; })();
    const g = (c) => c[1] / c[2], f = (c) => c.map(Math.round);
    console.log(`MEASURE sea: Bahama Bank ${f(bank)}, deep Atlantic ${f(deep)}, Patagonian shelf ${f(shelf)} | control shelf ${f(chart.shelf)}, deep ${f(chart.deep)}`);
    expect(g(bank), 'the banks are green-blue').toBeGreaterThan(g(deep) * 1.25);
    expect(lum(bank)).toBeGreaterThan(lum(deep) * 1.5);
    await sea(page, true);
    await page.evaluate(() => window.__evCameraMode.set('free', { lat: 39.7, lon: -105.4, altM: 60_000, heading: 0, pitch: -40 }));
    await page.waitForFunction(() => window.__evTerrain?.().levels?.length > 0, null, { timeout: 90_000 });
    await shot(page);
    const samplers = await page.evaluate(() => {
        const gl = document.getElementById('c').getContext('webgl2'), out = { max: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), worst: 0 };
        for (const p of window.__evPrograms()) { let k = 0; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) if (gl.getActiveUniform(p, i).type === gl.SAMPLER_2D) k++; out.worst = Math.max(out.worst, k); }
        return out;
    });
    console.log(`MEASURE samplers: at most ${samplers.worst} in one program`);
    expect(samplers.worst).toBeLessThanOrEqual(16);
    expect(errors.filter((e) => /shader|GLSL|WebGLProgram|ERROR/i.test(e))).toEqual([]);
});
