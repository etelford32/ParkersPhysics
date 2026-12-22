// mercury.spec.js — browser gate for mercury.html
//   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy npx playwright test tests/mercury.spec.js
// The page fetches nothing on boot; the L1 button's two SWPC products are mocked.
import { test, expect } from '@playwright/test';
import zlib from 'node:zlib';
import * as TL from '../js/mercury/tiles.js';
import fs from 'node:fs';
import * as SURF from '../js/mercury/surface.js';
import * as LD from '../js/mercury/landing.js';

test.describe.configure({ timeout: 150_000 });
const NOISE = /supabase|Failed to load resource|ERR_|net::|favicon|GL Driver|GPU stall/i;

async function boot(page, query = '', { tiles = false } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text()); });
    // The close-up tiles (plan M2) come from USGS's bucket through /api/mercury/tile: no test may
    // reach it. Unless a test serves its own, the route is down and the page draws the baked map.
    if (!tiles) await page.route('**/api/mercury/tile**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"no tiles in tests"}' }));
    await page.goto('/mercury.html' + query);
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.waitForFunction(() => window.__mercury && window.__mercury.map, null, { timeout: 90_000 });
    // MESSENGER's ground loads after the first frame (decode + a 3840×1920 upload): let it land
    // before anything is timed or read, so a flight or a pixel read never straddles it.
    await page.waitForFunction(() => { const el = document.getElementById('mc-surface-src');
        return !window.__mercuryStage || (el && !/loading/.test(el.textContent)); }, null, { timeout: 90_000 });
    // …and its first cast-shadow grid (~1–2 s in the worker), so no pixel read straddles that either.
    await page.waitForFunction(() => { const st = window.__mercuryStage;
        return !st || !st.surface.loaded || !st.shadows.want || (st.shadows.drawn && !window.__mercuryHooks.shadows().busy); }, null, { timeout: 90_000 });
    return errors;
}
const standoff = (page) => page.evaluate(() => window.__mercury.map.Rss);

test('boots, traces the magnetosphere in a worker and draws it, with no errors', async ({ page }) => {
    const errors = await boot(page);
    await expect(page.locator('#mc-tiles .mc-tile')).toHaveCount(6);
    const m = await page.evaluate(() => ({ mode: window.__mercury.mode, Rss: window.__mercury.map.Rss,
        north: window.__mercury.map.cusp.N.mean, rate: window.__mercury.assembled.rates.ions.total }));
    expect(m.mode).toBe('worker');
    expect(m.north).toBeGreaterThan(55);
    await expect(page.locator('#mc-tiles .mc-tile').nth(2)).toContainText(`${m.Rss.toFixed(2)} R_M`);
    await expect(page.locator('#mc-status')).toContainText('traced in a worker');
    // Every printed row carries a provenance badge
    const rows = await page.locator('.mc-kv dd').count();
    expect(await page.locator('.mc-kv dd .mc-kind').count()).toBe(rows);
    // The 3D view drew something: the centre of the canvas is not the clear colour
    await page.waitForTimeout(2500);
    const lit = await page.evaluate(() => {
        const st = window.__mercuryStage; st.render(0);
        const gl = st.renderer.getContext();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(4 * 25);
        let sum = 0;
        for (let i = 0; i < 25; i++) { gl.readPixels(Math.round(w * (0.5 + 0.03 * (i % 5))), Math.round(h * (0.45 + 0.03 * Math.floor(i / 5))), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); sum += px[0] + px[1] + px[2]; }
        return sum;
    });
    expect(lit).toBeGreaterThan(25 * 30);
    await expect(page.locator('#mc-ledger tr')).toHaveCount(17);
    // The overlay bar and the camera bar share the top edge of the view and must not cover each other.
    const [ob, vb] = await Promise.all([page.locator('.mc-overbar').boundingBox(), page.locator('.mc-views').boundingBox()]);
    expect(ob.x + ob.width <= vb.x || ob.y + ob.height <= vb.y || vb.y + vb.height <= ob.y).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('a CME pushes the magnetopause below the ground; a slow wind does not', async ({ page }) => {
    await boot(page);
    const slow = await standoff(page);
    expect(slow).toBeGreaterThan(1);
    await expect(page.locator('#mc-kv-mag')).toContainText('none');
    await page.click('[data-preset="icme"]');
    await page.waitForFunction((s) => window.__mercury.map.Rss !== s, slow);
    expect(await standoff(page)).toBeLessThan(1);
    await expect(page.locator('#mc-tiles')).toContainText('BELOW THE SURFACE');
    const bare = await page.evaluate(() => window.__mercury.assembled.rates.ions.exposed);
    expect(bare).toBeGreaterThan(1e26);
});

test('the overlay switch repaints the key; the theory yield raises the sputter rate', async ({ page }) => {
    await boot(page);
    await page.click('[data-overlay="topology"]');
    await expect(page.locator('#mc-key')).toContainText('Cusp');
    await page.click('[data-overlay="temp"]');
    await expect(page.locator('#mc-key')).toContainText('720 K');
    const ref = await page.evaluate(() => window.__mercury.assembled.sputter.YH);
    await page.click('[data-yield="theory"]');
    await page.waitForFunction((r) => window.__mercury.assembled.sputter.YH !== r, ref);
    const th = await page.evaluate(() => window.__mercury.assembled.sputter.YH);
    expect(th / ref).toBeGreaterThan(2.5);
});

test('the L1 wind is scaled and labelled; a dead feed leaves the wind alone and says so', async ({ page }) => {
    let live = true;
    await page.route('https://services.swpc.noaa.gov/**', (route) => {
        if (!live) return route.fulfill({ status: 503, body: 'down' });
        const url = route.request().url();
        const t = '2026-12-14 12:00:00.000';
        const body = url.includes('plasma')
            ? [['time_tag', 'density', 'speed', 'temperature'], [t, '12.0', '520.0', '90000']]
            : [['time_tag', 'bx_gsm', 'by_gsm', 'bz_gsm', 'lon_gsm', 'lat_gsm', 'bt'], [t, '2', '3', '-6.0', '0', '0', '9.0']];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await boot(page);
    await page.click('#mc-live');
    await expect(page.locator('#mc-live-note')).toContainText('520 km/s');
    await expect(page.locator('#mc-live-note')).toContainText('heliolongitude');
    await page.waitForFunction(() => window.__mercury.settings.wind.v === 520);
    await expect(page.locator('#mc-kv-wind')).toContainText('measured');
    // Negative control: the feed down — the wind stays what it was
    live = false;
    await page.click('[data-preset="fast"]');
    await page.waitForFunction(() => window.__mercury.settings.wind.v === 700);
    await page.click('#mc-live');
    await expect(page.locator('#mc-live-note')).toContainText('did not answer');
    expect(await page.evaluate(() => window.__mercury.settings.wind.v)).toBe(700);
});

test('without a worker the model runs on the page and says so', async ({ page }) => {
    await boot(page, '?worker=0');
    await expect(page.locator('#mc-status')).toContainText('traced on the page');
    expect(await page.evaluate(() => window.__mercury.mode)).toBe('inline');
    // the heat-flow field and the terminator landers also run inline
    await page.waitForFunction(() => window.__mercury.thermalField && window.__mercury.term(), null, { timeout: 90_000 });
    expect(await page.evaluate(() => window.__mercury.assembled.tempSource)).toBe('heat-flow');
});

const canvasInk = (page, id) => page.evaluate((id) => {
    const c = document.getElementById(id), g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] > 200) n++;
    return n;
}, id);

test('the ground temperature is the heat-flow field: dusk warmer than dawn, the switch goes back to no storage', async ({ page }) => {
    await boot(page);
    await page.waitForFunction(() => window.__mercury.thermalField && window.__mercury.term(), null, { timeout: 90_000 });
    await page.waitForFunction(() => window.__mercury.assembled.tempSource === 'heat-flow');
    const t = await page.evaluate(() => {
        const a = window.__mercury.assembled, T = a.cells.tempK, E = a.cells.tempEqK;
        // equator band (rows 44, 45), hour angle just past dusk (+97.5°) and just before dawn (−97.5°)
        const at = (arr, j) => 0.5 * (arr[44 * 72 + j] + arr[45 * 72 + j]);
        const dusk = Math.floor((97.5 + 180) / 5), dawn = Math.floor((-97.5 + 180) / 5);
        return { dusk: at(T, dusk), dawn: at(T, dawn), eqDusk: at(E, dusk), eqDawn: at(E, dawn) };
    });
    expect(t.dusk).toBeGreaterThan(t.dawn + 5);
    expect(t.eqDusk).toBe(t.eqDawn);                    // no storage: mirror images (the control)
    await expect(page.locator('#mc-kv-therm')).toContainText('K per hour');
    for (const id of ['mc-chart-day', 'mc-chart-term', 'mc-chart-depth']) expect(await canvasInk(page, id)).toBeGreaterThan(200);
    await page.click('[data-place="warm"]');
    await expect(page.locator('#mc-day-note')).toContainText('rises 2 times');
    await page.click('[data-thermal="instant"]');
    await page.waitForFunction(() => window.__mercury.assembled.tempSource === 'instantaneous');
    await page.click('[data-overlay="temp"]');
    await expect(page.locator('#mc-key')).toContainText('no heat storage');
});

test('the plasma chain is drawn; the cold-beam switch changes the sputtering energies', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#mc-plasma tr')).toHaveCount(4);
    await expect(page.locator('#mc-kv-plasma')).toContainText('quasi-parallel');
    const sheath = await page.evaluate(() => window.__mercury.assembled.sputter.EHkeV);
    await page.click('[data-ionenergy="beam"]');
    await page.waitForFunction((e) => window.__mercury.assembled.sputter.EHkeV !== e, sheath);
    const beam = await page.evaluate(() => window.__mercury.assembled);
    expect(beam.ionEnergy).toBe('beam');
    expect(beam.sputter.EHkeV).toBeGreaterThan(sheath);
    for (const id of ['mc-chart-spectrum', 'mc-chart-dline']) expect(await canvasInk(page, id)).toBeGreaterThan(200);
});

test('single paths are flown and drawn; the IMF sector flips which way the pick-up ions go', async ({ page }) => {
    await boot(page);
    await page.waitForFunction(() => window.__mercury.paths() && window.__mercuryStage.pathCount > 0, null, { timeout: 60_000 });
    expect(await canvasInk(page, 'mc-chart-paths')).toBeGreaterThan(300);
    await expect(page.locator('#mc-kv-paths')).toContainText('Na⁺ gyroradius');
    // Ions born OUTSIDE the magnetopause feel the wind's convection field, E_z = v·B_y: the sector flips it.
    // (Ions born inside are held by the planet's own field — they are not the test.)
    const zSum = () => page.evaluate(() => {
        const Rss = window.__mercury.map.Rss;
        return window.__mercury.paths().chart.panels[1].paths
            .filter(p => Math.hypot(p.pts[0][0], p.pts[0][1]) > 1.5 * Rss)
            .reduce((s, p) => s + p.pts[Math.min(6, p.pts.length - 1)][1] - p.pts[0][1], 0);
    });
    const away = await zSum();
    const before = await page.evaluate(() => window.__mercury.paths());
    await page.click('[data-sector="-1"]');
    await page.waitForFunction((b) => window.__mercury.paths() !== b && window.__mercury.settings.knobs.sector === -1, before);
    await page.waitForFunction(() => window.__mercury.paths().chart.panels[1].sub.includes('toward'));
    const toward = await zSum();
    expect(Math.sign(away)).not.toBe(Math.sign(toward));
});

test('lighting and motion come from the model: sunlight follows the orbit, ions obey the loss cone, landings splash, the shadow is dark at 589 nm', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForFunction(() => window.__mercuryStage && window.__mercuryStage.fx().rain, null, { timeout: 60_000 });
    // Sunlight: the globe's illumination is (a/r)² at this orbit point, and moves with it.
    const at = async (nu) => {
        await page.click('[data-orbit="nu"]');
        await page.locator('#mc-nu').fill(String(nu));
        await page.locator('#mc-nu').dispatchEvent('input');
        await page.waitForFunction((n) => Math.abs(window.__mercury.orbit.nuDeg - n) < 1e-6 && window.__mercury.assembled, nu);
        await page.waitForTimeout(400);
        return page.evaluate(() => ({ illum: window.__mercuryStage.fx().globeIllum, r: window.__mercury.orbit.rAU }));
    };
    const peri = await at(0), aph = await at(180);
    expect(Math.abs(peri.illum - (0.38709831 / peri.r) ** 2)).toBeLessThan(1e-9);
    expect(peri.illum / aph.illum).toBeCloseTo((aph.r / peri.r) ** 2, 6);
    expect(peri.illum / aph.illum).toBeGreaterThan(2.2);
    // Let the cusp ions run until both hemispheres have a sample.
    await page.waitForFunction(() => {
        const f = window.__mercuryStage.fx(); if (!f.rain) return false;
        const b = f.rain.stats.byHemi;
        return b.N.landed + b.N.mirrored > 150 && b.S.landed + b.S.mirrored > 150 && f.landings > 5;
    }, null, { timeout: 90_000 });
    const f = await page.evaluate(() => window.__mercuryStage.fx());
    for (const h of ['N', 'S']) {
        const ls = f.rain.lines.filter(l => l.hemi === h);
        const pred = ls.reduce((s, l) => s + l.Btop / l.Bground, 0) / ls.length;
        const st = f.rain.stats.byHemi[h], n = st.landed + st.mirrored;
        // Lines are drawn with equal probability, so the drawn share estimates the line-averaged loss cone.
        expect(Math.abs(st.landed / n - pred)).toBeLessThan(4 * Math.sqrt(pred * (1 - pred) / n) + 0.03);
    }
    expect(f.splashAtoms + f.flashes).toBeGreaterThan(0);
    // 589 nm: some atoms sit in the shadow and are drawn dark; in 'by source' mode nothing is dark.
    await page.waitForFunction(() => window.__mercuryStage.fx().naShadowed > 0, null, { timeout: 30_000 });
    await page.click('[data-namode="source"]');
    await page.waitForFunction(() => window.__mercuryStage.fx().naMode === 'source' && window.__mercuryStage.fx().naShadowed === 0);
    await expect(page.locator('#mc-kv-motion')).toContainText('loss cone predicts');
    expect(errors).toEqual([]);
});

test('fourth pass: Na⁺ are born from the Monte Carlo and flown live; the 10 µm camera and the bloom draw; the haze follows its layer', async ({ page }) => {
    const errors = await boot(page, '?bloom=1');
    await page.waitForFunction(() => window.__mercury.pickup && window.__mercury.pickup() && window.__mercury.pickup().summary().born > 20, null, { timeout: 90_000 });
    const s = await page.evaluate(() => {
        const pu = window.__mercury.pickup(), su = pu.summary(), f = window.__mercuryStage.fx();
        // Every live ion started where an atom was ionised: inside the Monte Carlo's box, outside the planet.
        const births = pu.ions.map(io => Math.hypot(...io.birth));
        return { su, live: f.pickup.live, trail: f.pickup.trailSegs, births, haze: f.haze, bloom: f.bloom };
    });
    expect(s.live).toBe(s.su.live);
    expect(s.trail).toBeGreaterThan(0);
    expect(s.births.every(r => r >= 1 && r < 31)).toBe(true);
    expect(s.su.born).toBeLessThanOrEqual(s.su.offered);
    // Bloom forced on: the chain is built and the frame is not black (the black-stage scar).
    await page.waitForFunction(() => window.__mercuryStage.fx().bloom === true, null, { timeout: 30_000 });
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    // The 10 µm camera: the dayside goes from grey to the warm false-colour ramp.
    const centre = async () => {
        await page.evaluate(() => window.__mercuryStage.flyTo('dayside'));
        await page.waitForTimeout(2500);
        const png = await page.locator('#mc-stage canvas').screenshot();
        return page.evaluate(async (b64) => {
            const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
            const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
            const g = c.getContext('2d'); g.drawImage(img, 0, 0);
            const d = g.getImageData(Math.floor(img.width * 0.47), Math.floor(img.height * 0.5), 12, 12).data;
            let r = 0, gg = 0, bb = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; bb += d[i + 2]; }
            const n = d.length / 4; return [r / n, gg / n, bb / n];
        }, png.toString('base64'));
    };
    const vis = await centre();
    expect(vis[0] + vis[1] + vis[2]).toBeGreaterThan(90);
    await page.click('[data-cam="ir"]');
    await page.waitForFunction(() => window.__mercuryStage.fx().camMode === 'ir');
    const ir = await centre();
    expect(ir[0] - ir[2]).toBeGreaterThan(vis[0] - vis[2] + 40);
    await expect(page.locator('#mc-kv-motion')).toContainText('10 µm camera');
    // The haze rides the 589 nm mode and its own layer switch.
    expect(s.haze.drawn).toBeGreaterThan(100);
    await page.locator('[data-layer="haze"]').uncheck();
    await page.waitForFunction(() => window.__mercuryStage.fx().haze.visible === false);
    expect(errors).toEqual([]);
});

test('fifth pass: impacts are remembered, the foreshock leans to dawn, open lines flow, the tour flies and a drag ends it', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForFunction(() => window.__mercuryStage && window.__mercuryStage.fx().impacts.count > 20 && window.__mercuryStage.fx().impacts.lit > 0, null, { timeout: 90_000 });
    const f = await page.evaluate(() => window.__mercuryStage.fx());
    expect(f.lines.open).toBeGreaterThan(0);
    expect(f.lines.flow).toBe(true);
    await expect(page.locator('#mc-kv-motion')).toContainText('Bow shock quasi-parallel');
    await expect(page.locator('#mc-kv-motion')).toContainText('Ion impacts remembered');
    await page.locator('[data-layer="impacts"]').uncheck();
    await page.waitForFunction(() => window.__mercuryStage.fx().impactOn === 0);
    // The foreshock in pixels: with only the shock drawn, its dawn flank is warmer than its dusk flank;
    // with no field (the control) the two match.
    await page.evaluate(() => { const s = window.__mercuryStage;
        for (const k of ['lines', 'mp', 'wind', 'ions', 'na', 'haze', 'pickup', 'paths', 'terminator', 'overlay']) s.setLayer(k, false);
        s.camera.position.set(14, 0.6, 0); s.controls.target.set(0, 0, 0); s.controls.update(); });
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    const flanks = async () => {
        await page.waitForTimeout(1500);
        const pts = await page.evaluate(() => {
            const s = window.__mercuryStage, cam = s.camera, rect = s.renderer.domElement.getBoundingClientRect();
            // A point on each flank of the drawn shock, from the stage's own geometry (MSO −y is dawn).
            const at = (ph) => { const v = cam.position.clone().set(...s.shockPoint(1.15, ph)).project(cam);
                return [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height]; };
            return { dawn: at(Math.PI), dusk: at(0) };
        });
        const png = await page.locator('#mc-stage canvas').screenshot();
        return page.evaluate(async ({ b64, pts }) => {
            const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
            const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
            const g = c.getContext('2d'); g.drawImage(img, 0, 0);
            // Mean warmth (R − B) over each side of the frame, in a band through the shock's centre.
            const y0 = Math.round(img.height * 0.2), y1 = Math.round(img.height * 0.55), half = Math.floor(img.width / 2);
            const side = (x0) => { const d = g.getImageData(x0, y0, half, y1 - y0).data;
                let w = 0; for (let i = 0; i < d.length; i += 4) w += d[i] - d[i + 2]; return w / (d.length / 4); };
            const left = side(0), right = side(half);
            const dawnLeft = pts.dawn[0] < pts.dusk[0];
            return { dawn: dawnLeft ? left : right, dusk: dawnLeft ? right : left, dawnLeft };
        }, { b64: png.toString('base64'), pts });
    };
    const on = await flanks();
    await page.evaluate(() => window.__mercuryStage.setIMF(null));
    const off = await flanks();
    expect(Math.abs(off.dawn - off.dusk)).toBeLessThan(1.5);
    expect((on.dawn - on.dusk) - (off.dawn - off.dusk)).toBeGreaterThan(2);
    // The tour flies, and a drag on the view ends it.
    await page.click('[data-tour]');
    await page.waitForFunction(() => window.__mercuryStage.touring && window.__mercuryStage.touring.t > 0.3, null, { timeout: 30_000 });
    const box = await page.locator('#mc-stage canvas').boundingBox();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.45, { steps: 4 }); await page.mouse.up();
    await page.waitForFunction(() => window.__mercuryStage.touring === null, null, { timeout: 15_000 });
    expect(errors).toEqual([]);
});

test('sixth pass: close to the ground — the view centre is read on the ground, the terminators sit at 06:00 and 18:00, the camera stays out of the rock', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForFunction(() => window.__mercury.thermalField, null, { timeout: 90_000 });
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    const land = async (v) => { await page.click(`[data-view="${v}"]`); await page.waitForTimeout(2600);
        await page.waitForFunction(() => !window.__mercuryStage.flying); await page.waitForTimeout(600);
        return page.evaluate(() => ({ g: window.__mercuryStage.groundProbe(), hud: document.getElementById('mc-ground').innerText,
            hidden: document.getElementById('mc-ground').hidden })); };
    // From the overview the readout stays out of the way.
    expect((await land('overview')).hidden).toBe(true);
    const ss = await land('subsolar');
    expect(ss.hidden).toBe(false);
    expect(ss.g.altKm).toBeLessThan(2000);
    expect(ss.g.hit.sunElevDeg).toBeGreaterThan(70);
    expect(ss.hud).toMatch(/Ground temperature \d+ K/);
    for (const [v, lst] of [['dawn', 6], ['dusk', 18]]) {
        const r = await land(v);
        expect(Math.abs(r.g.hit.lst - lst), v).toBeLessThan(0.25);
        expect(Math.abs(r.g.hit.sunElevDeg), v).toBeLessThan(2);
        expect(r.hud).toContain('of the disc up');
        // Every number in the readout carries its kind (elevation and slope once MESSENGER's ground is
        // drawn; the longitude is on the view-centre row; a drawn close-up adds its own).
        const real = await page.evaluate(() => window.__mercuryStage.surface.on);
        const close = await page.evaluate(() => !!window.__mercuryHooks.closeup().drawn);
        expect(await page.locator('#mc-ground .mc-kind').count()).toBe(real ? 7 + (/Terrain toward the Sun/.test(r.hud) ? 1 : 0) + (close ? 1 : 0) : 5);
    }
    // A wheel pushed far in cannot take the camera into the ground.
    const box = await page.locator('#mc-stage canvas').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 25; i++) { await page.mouse.wheel(0, -600); await page.waitForTimeout(30); }
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => window.__mercuryStage.camera.position.length());
    expect(r).toBeGreaterThanOrEqual(1.0099);
    // The layer key folds away and remembers it.
    await page.click('#mc-legend summary');
    expect(await page.evaluate(() => document.getElementById('mc-legend').open)).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem('mc-legend-open'))).toBe('0');
    expect(errors).toEqual([]);
});

const meanRGB = (page) => page.evaluate(() => {
    const st = window.__mercuryStage; st.render(0);
    const gl = st.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const x = Math.round(W * 0.2), y = Math.round(H * 0.2), w = Math.round(W * 0.6), h = Math.round(H * 0.6);
    const px = new Uint8Array(4 * w * h); gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let v = 0, v2 = 0; for (let i = 0; i < px.length; i += 4) { const l = px[i] + px[i + 1] + px[i + 2]; v += l; v2 += l * l; }
    const n = w * h; return { mean: v / n, sd: Math.sqrt(v2 / n - (v / n) ** 2) };
});

test('MESSENGER ground: the real map and heights are drawn, read back in the readout, and a failure or ?surface=stat says so', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForFunction(() => window.__mercuryStage && window.__mercuryStage.surface.loaded, null, { timeout: 90_000 });
    await expect(page.locator('#mc-surface-src')).toContainText('MESSENGER');
    await expect(page.locator('[data-surface]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.mc-stage-notes')).toContainText('Becker et al. 2016');
    await expect(page.locator('#mc-surface-src .mc-kind')).toHaveText(/measured/i);
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    await page.click('[data-view="dawn"]'); await page.waitForTimeout(2600);
    await page.waitForFunction(() => !window.__mercuryStage.flying); await page.waitForTimeout(800);
    // The readout's elevation IS the kernel's at the view centre's body longitude.
    const r = await page.evaluate(async () => {
        const S = await import('/js/mercury/surface.js');
        const st = window.__mercuryStage, g = st.groundProbe(), sf = st.surface;
        const lon = ((g.subsolarLonDeg + g.hit.hDeg) % 360 + 540) % 360 - 180;
        return { z: S.elevationAt(sf.dem, g.hit.latDeg, lon), exag: sf.exag, hud: document.getElementById('mc-ground').innerText };
    });
    const m = r.hud.match(/Elevation ([+−])([\d,]+) m/);
    expect(m, r.hud).toBeTruthy();
    expect((m[1] === '−' ? -1 : 1) * Number(m[2].replace(/,/g, ''))).toBe(Math.round(r.z));
    expect(r.hud).toMatch(/Slope [\d.]+° facing \d+°/);
    expect(r.exag).toBe(1);                                   // true scale at the close-up views
    // The picture changes with the switch, and comes back.
    const on = await meanRGB(page);
    await page.click('[data-surface]');
    await expect(page.locator('[data-surface]')).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.__mercuryStage.surface.on)).toBe(false);
    await expect(page.locator('#mc-surface-src')).toContainText('statistical');
    const off = await meanRGB(page);
    expect(Math.abs(on.mean - off.mean) + Math.abs(on.sd - off.sd)).toBeGreaterThan(1);
    await page.waitForTimeout(400);
    expect(await page.locator('#mc-ground').innerText()).toContain('statistical');
    await page.click('[data-surface]');
    const back = await meanRGB(page);
    // Back to the real ground (atoms keep moving between reads: compared against the switch's own effect).
    expect(Math.abs(back.mean - on.mean) + Math.abs(back.sd - on.sd)).toBeLessThan(0.3 * (Math.abs(on.mean - off.mean) + Math.abs(on.sd - off.sd)));
    expect(errors).toEqual([]);
});

test('MESSENGER ground: a missing file keeps the statistical globe and says why; ?surface=stat fetches nothing', async ({ page }) => {
    await page.route('**/data/mercury/dem-8ppd.bin.gz', (r) => r.fulfill({ status: 404, body: 'gone' }));
    await boot(page);
    await expect(page.locator('#mc-surface-src')).toContainText('failed to load', { timeout: 90_000 });
    expect(await page.evaluate(() => window.__mercuryStage.surface)).toMatchObject({ loaded: false, on: false });
    await expect(page.locator('[data-surface]')).toHaveAttribute('aria-pressed', 'false');
    const page2 = await page.context().newPage();
    let asked = 0;
    page2.on('request', (q) => { if (q.url().includes('/data/mercury/')) asked++; });
    await boot(page2, '?surface=stat');
    await expect(page2.locator('#mc-surface-src')).toContainText('?surface=stat');
    await expect(page2.locator('[data-surface]')).toHaveAttribute('aria-pressed', 'false');
    expect(asked).toBe(0);
});

test('M3 cast shadows: the grid follows the Sun, the readout is the kernel\'s march, the switch changes the picture, ?shadows=0 draws none', async ({ page }) => {
    const errors = await boot(page);
    await page.waitForFunction(() => window.__mercuryStage.shadows.drawn, null, { timeout: 90_000 });
    const sh = await page.evaluate(() => window.__mercuryHooks.shadows());
    expect(sh.computed).toBeGreaterThanOrEqual(1);
    expect(Math.abs(sh.lonSSDeg - sh.lonSSNow)).toBeLessThan(0.25);
    await expect(page.locator('[data-shadows]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    await page.click('[data-view="dawn"]'); await page.waitForTimeout(2600);
    await page.waitForFunction(() => !window.__mercuryStage.flying); await page.waitForTimeout(800);
    // The readout's terrain horizon IS shadow.js horizonToward at the view centre, toward the Sun.
    const r = await page.evaluate(async () => {
        const SH = await import('/js/mercury/shadow.js');
        const st = window.__mercuryStage, g = st.groundProbe(), sf = st.surface;
        const lon = ((g.subsolarLonDeg + g.hit.hDeg) % 360 + 540) % 360 - 180;
        const sun = SH.sunAt(g.hit.latDeg, lon, g.subsolarLonDeg);
        return { H: SH.horizonToward(sf.dem, g.hit.latDeg, lon, sun.az / Math.PI * 180) / Math.PI * 180, e: sun.e, hud: document.getElementById('mc-ground').innerText };
    });
    if (r.e > -0.017) {
        const m = r.hud.match(/rises to (-?[\d.]+)°/);
        expect(m, r.hud).toBeTruthy();
        expect(Number(m[1])).toBeCloseTo(r.H, 2);
    }
    // The terminator band changes with the switch, and comes back (atoms and the display clock held).
    await page.evaluate(() => { const st = window.__mercuryStage; for (const l of ['na', 'pickup', 'ions', 'impacts', 'wind', 'flow']) st.setLayer(l, false); st.stepDisplay = () => {}; });
    await page.waitForTimeout(300);
    const on = await meanRGB(page);
    await page.click('[data-shadows]');
    await expect(page.locator('[data-shadows]')).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.__mercuryStage.shadows.drawn)).toBe(false);
    const off = await meanRGB(page);
    expect(off.mean).toBeGreaterThan(on.mean + 0.5);               // shadows only ever take light away
    await page.click('[data-shadows]');
    const back = await meanRGB(page);
    expect(Math.abs(back.mean - on.mean)).toBeLessThan(0.3 * (off.mean - on.mean));
    // Moving Mercury moves the Sun: the grid is recomputed for the new subsolar longitude.
    await page.evaluate(() => { const el = document.getElementById('mc-nu'); el.value = '150'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => { const h = window.__mercuryHooks.shadows(); return !h.busy && h.lonSSNow != null && Math.abs(h.lonSSDeg - h.lonSSNow) < 0.25 && h.computed >= 2; }, null, { timeout: 90_000 });
    expect(errors).toEqual([]);

    const page2 = await page.context().newPage();
    await boot(page2, '?shadows=0');
    await page2.waitForTimeout(4000);
    await expect(page2.locator('[data-shadows]')).toHaveAttribute('aria-pressed', 'false');
    expect(await page2.evaluate(() => window.__mercuryStage.shadows.drawn)).toBe(false);
});

test('M3 the Sun at a site: the card is shadow.js siteSunDay, typed or taken from the view centre', async ({ page }) => {
    const errors = await boot(page);
    const sec = page.locator('#mc-site-sec');
    await expect(page.locator('#mc-site-note')).toContainText('Rachmaninoff', { timeout: 60_000 });
    await expect(page.locator('#mc-kv-site dd')).toHaveCount(6);
    expect(await page.locator('#mc-kv-site dd .mc-kind').count()).toBe(6);
    const k = await page.evaluate(async () => {
        const SH = await import('/js/mercury/shadow.js');
        const d = SH.siteSunDay(window.__mercuryStage.surface.dem, 27.6, 57.6), h = window.__mercuryHooks.site();
        return { lit: d.litDays.terrain, hookLit: h.litDays.terrain, dark: d.longestDarkDays.terrain };
    });
    expect(k.hookLit).toBe(k.lit);
    await expect(sec).toContainText(`${k.lit.toFixed(1)} of 175.9 Earth days`);
    await expect(sec).toContainText(`${k.dark.toFixed(1)} Earth days`);
    // The chart drew: its canvas is not blank.
    await sec.scrollIntoViewIfNeeded();
    const inked = await page.evaluate(() => { const c = document.getElementById('mc-site-chart'), g = c.getContext('2d');
        const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 140) n++; return n; });
    expect(inked).toBeGreaterThan(200);                               // the Sun's orange line
    // A typed site, then the warm pole: the Sun rises twice there (near perihelion it reverses).
    await page.fill('#mc-site-lat', '0'); await page.fill('#mc-site-lon', '90'); await page.press('#mc-site-lon', 'Enter');
    await expect(page.locator('#mc-site-note')).toContainText('Typed site');
    await expect(page.locator('#mc-kv-site dd').nth(3)).toHaveText(/^\s*2\b/);
    // The view centre
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    await page.click('[data-view="subsolar"]'); await page.waitForTimeout(2600);
    await page.waitForFunction(() => !window.__mercuryStage.flying); await page.waitForTimeout(500);
    await page.click('#mc-site-view');
    const v = await page.evaluate(() => { const g = window.__mercuryStage.groundProbe(), h = window.__mercuryHooks.site();
        return { lat: g.hit.latDeg, siteLat: h.latDeg }; });
    expect(Math.abs(v.lat - v.siteLat)).toBeLessThan(0.05);
    await expect(page.locator('#mc-site-note')).toContainText('The view centre');
    expect(errors).toEqual([]);
});

// ── M4 the ground's temperature at a site (slope-thermal.js) ─────────────────────────────
test('M4 temperature on a real slope: the card is slope-thermal.js siteThermal; level is the level column; a typed facet moves it', async ({ page }) => {
    const errors = await boot(page);
    const sec = page.locator('#mc-site-sec');
    await page.waitForFunction(() => window.__mercuryHooks.siteThermal().r && !window.__mercuryHooks.siteThermal().busy, null, { timeout: 90_000 });
    await expect(page.locator('#mc-kv-sitetemp dd')).toHaveCount(5);
    expect(await page.locator('#mc-kv-sitetemp dd .mc-kind.mc-modelled').count()).toBe(5);
    // The card's numbers are the kernel's, on the DEM's own slope and the site's own horizon.
    const k = await page.evaluate(async () => {
        const ST = await import('/js/mercury/slope-thermal.js'), SURF = await import('/js/mercury/surface.js');
        const dem = window.__mercuryStage.surface.dem, h = window.__mercuryHooks.site(), t = window.__mercuryHooks.siteThermal();
        const sl = SURF.slopeAt(dem, h.latDeg, h.lonDeg);
        const r = ST.siteThermal(h.latDeg, h.lonDeg, { slopeDeg: sl.slopeDeg, aspectDeg: sl.aspectDeg, profile: h.profile });
        return { max: r.site.max, hook: t.r.site.max, mode: t.facet.mode, slope: t.facet.slopeDeg, want: sl.slopeDeg };
    });
    expect(k.mode).toBe('ground');
    expect(k.slope).toBe(k.want);
    expect(k.hook).toBe(k.max);
    await expect(sec).toContainText(`${Math.round(k.max)} K`);
    // Level ground: the facet IS the level column, point for point.
    await page.selectOption('#mc-site-facet', 'level');
    await page.waitForFunction(() => window.__mercuryHooks.siteThermal().facet?.mode === 'level' && !window.__mercuryHooks.siteThermal().busy);
    // Level ground keeps the site's horizon (a level floor still sits under its walls): it is the
    // kernel with slope 0 and that horizon, and with the horizon removed it is the level column.
    const lv = await page.evaluate(async () => {
        const ST = await import('/js/mercury/slope-thermal.js'), h = window.__mercuryHooks.site(), r = window.__mercuryHooks.siteThermal().r;
        const k = ST.siteThermal(h.latDeg, h.lonDeg, { profile: h.profile }), bare = ST.siteThermal(h.latDeg, h.lonDeg);
        let same = true; for (let i = 0; i < r.steps; i++) if (!Object.is(r.Tsite[i], k.Tsite[i]) || !Object.is(bare.Tsite[i], r.Tlevel[i])) same = false;
        return { same, slope: window.__mercuryHooks.siteThermal().facet.slopeDeg };
    });
    expect(lv.slope).toBe(0);
    expect(lv.same).toBe(true);
    // A typed facet: 30° facing south (the equator) at 27.6° N is hotter at its peak; facing north colder.
    await page.selectOption('#mc-site-facet', 'custom');
    expect(await page.locator('#mc-site-slope').isDisabled()).toBe(false);
    const peak = async (aspect) => {
        await page.fill('#mc-site-slope', '30'); await page.fill('#mc-site-aspect', String(aspect)); await page.dispatchEvent('#mc-site-aspect', 'change');
        await page.waitForFunction((a) => { const t = window.__mercuryHooks.siteThermal(); return t.facet?.mode === 'custom' && t.facet.aspectDeg === a && !t.busy; }, aspect);
        return page.evaluate(() => window.__mercuryHooks.siteThermal().r);
    };
    const south = await peak(180), north = await peak(0);
    expect(south.site.max).toBeGreaterThan(south.level.max + 10);
    expect(north.site.max).toBeLessThan(north.level.max - 30);
    await expect(page.locator('#mc-sitetemp-status')).toContainText('30.0° facing N');
    // The chart drew both lines.
    await page.locator('#mc-site-temp').scrollIntoViewIfNeeded();
    const inked = await page.evaluate(() => { const c = document.getElementById('mc-site-temp'), g = c.getContext('2d');
        const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 140) n++; return n; });
    expect(inked).toBeGreaterThan(200);
    expect(errors).toEqual([]);
});

// ── M2 close-ups (tiles.js) ─────────────────────────────────────────────────────────────────
// A tile server of our own: every height tile one planted level, every image tile one bright DN
// (the baked map's median is ~100), so what the window draws and reads is unmistakable.
async function serveTiles(page, { demM = 1234, dn = 230, fail = false } = {}) {
    const seen = [];
    const dem = zlib.gzipSync(TL.encodeTileBody('dem', new Int16Array(512 * 512).fill(demM)));
    const img = zlib.gzipSync(TL.encodeTileBody('image', new Uint8Array(256 * 256).fill(dn)));
    await page.route('**/api/mercury/tile**', (r) => {
        const u = new URL(r.request().url());
        seen.push(u.search);
        if (fail) return r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream"}' });
        return r.fulfill({ status: 200, contentType: 'application/octet-stream', body: u.searchParams.get('layer') === 'dem' ? dem : img });
    });
    return seen;
}
const closeTo = async (page, altKm) => page.evaluate((altKm) => {
    const s = window.__mercuryStage, c = s.camera.position, t = s.controls.target;
    for (let k = 0; k < 80; k++) { const alt = (c.length() - 1) * 2439.4; if (Math.abs(alt - altKm) < 1) break; c.lerp(t, Math.min(0.5, (alt - altKm) / alt * 0.9)); }
    s.controls.update();
}, altKm);

test('M2 close-ups: under the camera the finer tiles are fetched, drawn and read back; the switch takes them away and back', async ({ page }) => {
    const seen = await serveTiles(page);
    const errors = await boot(page, '', { tiles: true });
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    expect(seen.length).toBe(0);                                   // nothing is fetched from afar
    await page.click('[data-view="subsolar"]'); await page.waitForTimeout(2600);
    await page.waitForFunction(() => !window.__mercuryStage.flying);
    await page.waitForFunction(() => { const c = window.__mercuryHooks.closeup(); return c.drawn && !c.loading; }, null, { timeout: 90_000 });
    const c = await page.evaluate(() => window.__mercuryHooks.closeup());
    expect(c.status).toBe('drawn');
    expect(c.failed).toBe(0);
    expect(c.stage.drawn).toBe(true);
    expect(seen.length).toBeGreaterThanOrEqual(c.total);
    expect(seen.every((q) => /layer=(dem|image)&ppd=\d+&x=\d+&y=\d+$/.test(q))).toBe(true);
    // The readout reads the WINDOW: the planted height at the view centre, at the window's posting.
    // The camera's damping can carry the view far enough to re-plan the window once after it was
    // first drawn (measured on SwiftShader, before and after M6): wait for the window under the
    // settled camera, then for the readout to say it.
    await page.waitForTimeout(700);
    await page.waitForFunction(() => { const c = window.__mercuryHooks.closeup(); return c.drawn && !c.loading; }, null, { timeout: 90_000 });
    await expect(page.locator('#mc-ground')).toContainText(/Close-up\s+on\s+heights/, { timeout: 10_000 });
    let hud = await page.locator('#mc-ground').innerText();
    expect(hud).toMatch(/Elevation \+1,234 m above the 2,439\.4 km sphere \(\d+ m grid\)/);
    expect(hud).toMatch(/Close-up\s+on\s+heights \d+ m · image \d+ m over \d+° × \d+°/);
    // The planted bright image is what the window draws; the switch takes it away, and back.
    await page.evaluate(() => { const st = window.__mercuryStage; for (const l of ['na', 'pickup', 'ions', 'impacts', 'wind', 'flow']) st.setLayer(l, false); st.stepDisplay = () => {}; });
    await page.waitForTimeout(300);
    const on = await meanRGB(page);
    await page.click('[data-closeup]');
    await page.waitForFunction(() => !window.__mercuryStage.inset.drawn);
    await page.waitForTimeout(600);
    expect(await page.locator('#mc-ground').innerText()).toMatch(/Close-up\s+off/);
    const off = await meanRGB(page);
    expect(on.mean).toBeGreaterThan(off.mean + 3);
    await page.click('[data-closeup]');
    await page.waitForFunction(() => { const c = window.__mercuryHooks.closeup(); return c.drawn && !c.loading && window.__mercuryStage.inset.drawn; }, null, { timeout: 60_000 });
    const back = await meanRGB(page);
    expect(Math.abs(back.mean - on.mean)).toBeLessThan(0.3 * (on.mean - off.mean));
    // Low enough for the DEM's full 64 px/°: the window casts its own shadows, and the readout says so.
    await closeTo(page, 80);
    await page.waitForFunction(() => { const c = window.__mercuryHooks.closeup();
        return c.drawn && !c.loading && c.drawn.plan.demPpd === 64 && c.stage.horizon && !c.shadow.busy; }, null, { timeout: 90_000 });
    // …and the same settle race as above: the readout must be showing THAT window, not one before it.
    await page.waitForFunction(() => { const c = window.__mercuryHooks.closeup();
        return !window.__mercuryStage.flying && c.drawn && !c.loading && c.drawn.plan.demPpd === 64 && c.stage.horizon && !c.shadow.busy
            && /heights 665 m/.test(document.getElementById('mc-ground').innerText); }, null, { timeout: 90_000 });
    hud = await page.locator('#mc-ground').innerText();
    const ci = await page.evaluate(() => window.__mercuryHooks.closeup()), pl = ci.drawn.plan;
    expect(hud).toContain(`heights 665 m · image ${Math.round(TL.postingM(pl.imagePpd))} m`);
    // the march runs at the window's pixel, or every 2nd/3rd one when the window is wider than
    // 560 nodes (the camera can settle anywhere from ~80 to ~130 km here — measured)
    expect(ci.shadow.stride).toBeLessThanOrEqual(2);
    expect(hud).toContain(`shadows from the window's ${Math.round(TL.postingM(64) * ci.shadow.stride)} m heights`);
    expect(errors).toEqual([]);
});

test('M2 close-ups: a dead tile route keeps the baked map and says so; ?closeup=0 fetches nothing', async ({ page }) => {
    await serveTiles(page, { fail: true });
    await boot(page, '', { tiles: true });
    await page.locator('#mc-stage').scrollIntoViewIfNeeded();
    await page.click('[data-view="subsolar"]'); await page.waitForTimeout(2600);
    await page.waitForFunction(() => window.__mercuryHooks.closeup().status === 'unavailable', null, { timeout: 90_000 });
    expect(await page.evaluate(() => window.__mercuryStage.inset.drawn)).toBe(false);
    await page.waitForTimeout(600);
    expect(await page.locator('#mc-ground').innerText()).toMatch(/unavailable \(HTTP 502\) — the 5\.3 km map is drawn/);

    const page2 = await page.context().newPage();
    const seen = await serveTiles(page2);
    await boot(page2, '?closeup=0', { tiles: true });
    await page2.locator('#mc-stage').scrollIntoViewIfNeeded();
    await page2.click('[data-view="subsolar"]'); await page2.waitForTimeout(4000);
    await page2.waitForFunction(() => !window.__mercuryStage.flying, null, { timeout: 60_000 });
    await expect(page2.locator('#mc-ground')).toContainText(/Close-up\s+off/, { timeout: 15_000 });
    expect(seen.length).toBe(0);
});


test('M5 poles: the polar maps are polar.js\'s bake, read back under the pointer; the overlays switch; a polar site says what the 1 km map says', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#mc-poles-sec').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.__mercuryHooks.polar()?.loaded, null, { timeout: 60_000 });
    await expect(page.locator('#mc-kv-poles dd')).toHaveCount(7);       // north 3 (MLA heights: nothing interpolated), south 4 (+ interpolated DEM)
    // the drawn canvas carries the permanent-shadow colour; switched off it carries none (control)
    const psrPixels = () => page.evaluate(() => {
        let n = 0;
        for (const id of ['mc-pole-n', 'mc-pole-s']) {
            const c = document.getElementById(id), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            for (let k = 0; k < d.length; k += 4) if (d[k] === 64 && d[k + 1] === 170 && d[k + 2] === 255) n++;
        }
        return n;
    });
    const on = await psrPixels();
    const want = await page.evaluate(() => { const m = window.__mercuryHooks.polar().meta; return m.poles.north.checks.darkness.psrN + m.poles.south.checks.darkness.psrN; });
    expect(on).toBeGreaterThan(0.9 * want);    // the PSR cells (those the bake counted with imagery), less what the graticule covers
    await page.locator('#mc-poles-psr').uncheck();
    expect(await psrPixels()).toBe(0);
    await page.locator('#mc-poles-psr').check();
    // hover reads the cell polar.js finds at that point
    const cv = page.locator('#mc-pole-n');
    await cv.hover({ position: { x: 0.62 * (await cv.boundingBox()).width, y: 0.41 * (await cv.boundingBox()).height } });
    await expect(page.locator('#mc-poles-read')).toContainText('North ·');
    const read = await page.locator('#mc-poles-read').innerText();
    expect(read).toMatch(/North · \d+\.\d\d° N, \d+\.\d\d° [EW] · [+−][\d,]+ m/);
    const m = read.match(/(\d+\.\d\d)° N, (\d+\.\d\d)° ([EW])/);
    const lat = Number(m[1]), lon = Number(m[2]) * (m[3] === 'E' ? 1 : -1);
    const cell = await page.evaluate(({ lat, lon }) => window.__mercuryHooks.polar().cellAt(lat, lon), { lat, lon });
    expect(read).toContain(`${cell.elevM >= 0 ? '+' : '−'}${Math.abs(cell.elevM).toLocaleString('en-US')} m`);
    if (!cell.psr && !cell.interpolated) expect(read).toContain(`${(100 * cell.frac).toFixed(1)} %`);
    // the base switches repaint
    const sample = () => page.evaluate(() => { const c = document.getElementById('mc-pole-n'); return Array.from(c.getContext('2d').getImageData(300, 300, 1, 1).data).join(','); });
    const img = await sample();
    await page.click('[data-polar-mode="sun"]');
    expect(await sample()).not.toBe(img);
    // a polar site: the site card carries the 1 km map's verdict
    await page.click('[data-site="87.76,79.56"]');
    await expect(page.locator('#mc-kv-site')).toContainText('On the 1 km polar map');
    await expect(page.locator('#mc-kv-site')).toContainText('permanently dark');
    // a south cell where the DEM is interpolated claims nothing
    const interp = await page.evaluate(() => {
        for (let la = -89.4; la < -86; la += 0.05) for (let lo = -180; lo < 180; lo += 2) {
            const c = window.__mercuryHooks.polar().cellAt(la, lo); if (c && c.interpolated) return [la, lo];
        }
        return null;
    });
    expect(interp).not.toBeNull();
    await page.fill('#mc-site-lat', interp[0].toFixed(2)); await page.fill('#mc-site-lon', interp[1].toFixed(2));
    await page.click('#mc-site-go');
    await expect(page.locator('#mc-kv-site')).toContainText(/DEM interpolated here — nothing claimed|not loaded/);
    expect(errors).toEqual([]);
});

test('M6 spacecraft: the readouts are spacecraft.js on the baked Horizons track; the orbit is drawn on the map and the stage; another orbiter reloads it all', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#mc-craft-sec').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.__mercuryCraft?.state.loaded, null, { timeout: 60_000 });
    // MPO's science orbit, inside the baked span
    const t = Date.UTC(2027, 2, 20, 1, 0, 0);
    await page.evaluate((t) => window.__mercuryCraft.setTime(t), t);
    await expect(page.locator('#mc-craft-when')).toHaveText('2027-03-20 01:00 UTC');
    const c = await page.evaluate(() => { const c = window.__mercuryCraft.current(); return { alt: c.bp.altKm, lat: c.bp.latDeg, lon: c.bp.lonEastDeg, lit: c.lit, peri: c.el.periAltKm, period: c.el.periodH }; });
    await expect(page.locator('#mc-kv-craft')).toContainText(`${c.alt.toFixed(1)} km`);
    await expect(page.locator('#mc-kv-craft')).toContainText(`${c.lat.toFixed(2)}°, ${c.lon.toFixed(2)}° E`);
    expect(c.period).toBeGreaterThan(2.2); expect(c.period).toBeLessThan(2.5);          // the 2.36 h science orbit
    expect(c.peri).toBeGreaterThan(400); expect(c.peri).toBeLessThan(560);
    // the orbit is on the stage, over the ground, with the spacecraft at the readout's position
    const craft = await page.evaluate(() => window.__mercuryStage && window.__mercuryStage.craft);
    if (craft) {
        expect(craft.n).toBeGreaterThan(100);
        expect(Math.hypot(...craft.marker) * 2439.4 - 2439.4).toBeCloseTo(c.alt, 0);
        // the 3D switch hides it (control: the group was drawn before)
        await page.locator('#mc-craft-3d').uncheck();
        expect(await page.evaluate(() => window.__mercuryStage.layers.craft)).toBe(false);
        await page.locator('#mc-craft-3d').check();
    }
    // the ground-track map: the spacecraft's dot is drawn where its sub-point is
    const px = await page.evaluate(({ lat, lon }) => {
        const cv = document.getElementById('mc-craft-map'), w = cv.width, h = cv.height;
        const x = Math.round(((lon + 540) % 360) / 360 * w), y = Math.round((90 - lat) / 180 * h);
        return Array.from(cv.getContext('2d').getImageData(x, y, 1, 1).data);
    }, { lat: c.lat, lon: c.lon });
    expect(px[0]).toBeGreaterThan(240); expect(px[1]).toBeGreaterThan(240); expect(px[2]).toBeGreaterThan(240);
    // the load panel uses the heat-flow ground once the field is ready
    await page.waitForFunction(() => window.__mercury.thermalField, null, { timeout: 60_000 });
    await page.waitForFunction(() => window.__mercuryCraft.state.profileFlux, null, { timeout: 30_000 });
    await expect(page.locator('#mc-kv-craft')).toContainText('heat flow in a regolith column');
    // the season chart: clicking a point moves the time to that orbit's periapsis
    const sv = page.locator('#mc-craft-season'), bb = await sv.boundingBox();
    await sv.click({ position: { x: bb.width * 0.3, y: bb.height * 0.5 } });
    const t2 = await page.evaluate(() => window.__mercuryCraft.state.t);
    expect(t2).not.toBe(t);
    // MESSENGER: another file, another span, measured
    await page.click('[data-craft="messenger-2011"]');
    await page.waitForFunction(() => window.__mercuryCraft.state.id === 'messenger-2011');
    await expect(page.locator('#mc-craft-status')).toContainText('-236');
    await expect(page.locator('#mc-craft-now')).toBeDisabled();       // 2011 is not now
    const span = await page.evaluate(() => window.__mercuryCraft.state.span);
    expect(new Date(span[0]).getUTCFullYear()).toBe(2011);
    expect(errors).toEqual([]);
});

test('M6 landing screen: the map and the sites are landing.js on the page\'s own DEM and field; limits move it; a site opens in the site card', async ({ page }) => {
    const errors = await boot(page);
    await page.locator('#mc-ld-sec').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => { const s = window.__mercuryHooks.landing(); return s && s.res && !s.busy; }, null, { timeout: 120_000 });
    // the same screen, run here on the file and the page's own heat-flow field
    const field = await page.evaluate(() => { const f = window.__mercury.thermalField;
        return { lats: [...f.lats], lons: [...f.lons], steps: f.steps, Ts: [...f.Ts], lonSSu: [...f.lonSSu] }; });
    const meta = JSON.parse(fs.readFileSync('data/mercury/surface.json'));
    const g = SURF.decodeDem(meta.dem, zlib.gunzipSync(fs.readFileSync('data/mercury/' + meta.dem.file)));
    const prep = LD.prepareScreen(g, { ...field, lats: Float32Array.from(field.lats), lons: Float32Array.from(field.lons), Ts: Float32Array.from(field.Ts) });
    const ref = LD.screen(prep), refSites = LD.rankSites(prep, ref);
    const page0 = await page.evaluate(() => { const r = window.__mercuryHooks.landing().res; return { share: r.passArea / r.totalArea, sites: r.sites, heat: r.heatTested }; });
    expect(page0.heat).toBe(true);
    expect(page0.share).toBeCloseTo(ref.passArea / ref.totalArea, 6);
    expect(page0.sites.map(s => [s.latDeg, s.lonDeg])).toEqual(refSites.map(s => [s.latDeg, s.lonDeg]));
    await expect(page.locator('#mc-ld-status')).toContainText(`${(100 * page0.share).toFixed(1)} % of Mercury passes every limit`);
    await expect(page.locator('#mc-ld-sites tbody tr')).toHaveCount(10);
    await page.click('[data-ld-mode="why"]');
    // "Why not": a cell that fails on heat alone is drawn red, one that fails on slope alone amber
    const px = await page.evaluate(() => { const r = window.__mercuryHooks.landing().res, cv = document.getElementById('mc-ld-map'), w = cv.width, h = cv.height;
        const find = (f) => { for (let j = 60; j < 120; j++) for (let i = 0; i < 360; i++) { const c = j * 360 + i;
            if (r.fails[c] === f && r.fails[c - 1] === f && r.fails[c + 1] === f && r.fails[c - 360] === f && r.fails[c + 360] === f) return [i, j]; } return null; };
        const at = ([i, j]) => Array.from(cv.getContext('2d').getImageData(Math.round((i + 0.5) / 360 * w), Math.round((j + 0.5) / 180 * h), 1, 1).data);
        return { heat: at(find(2)), slope: at(find(1)) }; });
    expect(px.heat[0]).toBeGreaterThan(px.heat[2] + 40);        // red over blue
    expect(px.heat[0]).toBeGreaterThan(px.heat[1] + 25);        // …and over green: not amber
    expect(px.slope[1]).toBeGreaterThan(px.slope[2] + 40);      // amber: green over blue
    // the pointer reads the cell: the hot pole is too hot
    const box = await page.locator('#mc-ld-map').boundingBox();
    await page.mouse.move(box.x + box.width * (180.5 / 360), box.y + box.height * (89.5 / 180));
    await expect(page.locator('#mc-tip')).toContainText('too hot');
    await page.mouse.move(0, 0);
    // tightening the slope limit passes a subset, and the status follows
    await page.locator('#mc-ld-slope').fill('1');
    await page.waitForFunction((s0) => { const s = window.__mercuryHooks.landing(); return !s.busy && s.criteria.maxSlopeDeg === 1 && s.res.criteria.maxSlopeDeg === 1; }, null, { timeout: 30_000 });
    const tight = await page.evaluate(() => { const r = window.__mercuryHooks.landing().res; return r.passArea / r.totalArea; });
    expect(tight).toBeLessThan(page0.share);
    expect(tight).toBeCloseTo(LD.screen(prep, { maxSlopeDeg: 1 }).passArea / ref.totalArea, 6);
    await page.click('#mc-ld-reset');
    await page.waitForFunction(() => { const s = window.__mercuryHooks.landing(); return !s.busy && s.res.criteria.maxSlopeDeg === 3; }, null, { timeout: 30_000 });
    // a site opens in "The Sun at one place"
    const first = refSites[0];
    await page.click('[data-ld-rank="1"]');
    await page.waitForFunction((la) => window.__mercuryHooks.site() && Math.abs(window.__mercuryHooks.site().latDeg - la) < 1e-9, first.latDeg, { timeout: 30_000 });
    await expect(page.locator('#mc-site-lat')).toHaveValue(first.latDeg.toFixed(2));
    await expect(page.locator('#mc-site-lon')).toHaveValue(first.lonDeg.toFixed(2));
    expect(errors).toEqual([]);
});
