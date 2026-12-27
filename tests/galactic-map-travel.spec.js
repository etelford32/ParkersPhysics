// Galaxy Map — travel gate (galactic-map.html): is moving between scales smooth?
//
// A flight is RECORDED, not sampled at its end: the page's clock and
// requestAnimationFrame are stepped by hand at 60 frames per second of page
// time (so a slow software renderer measures the same path a GPU draws), and
// every frame's camera distance, view direction, lens and layer opacities are
// read back through window.__galaxyMap. What is asserted is what an eye
// notices: the change of scale and the turn of the view between two
// consecutive frames, layers that appear in one frame, the lens and horizon
// after a cinematic view, and whether the place flown to can be seen.
//
// Each claim carries a negative control: `?flight=linear` is the straight-line
// path shipped until 2026-12-24, `?safeframe=0` the canvas-centred projection.
// The path itself is js/galaxy-flight.js (node gate: tests/galaxy-flight.mjs).
//
// Run: npx playwright test tests/galactic-map-travel.spec.js --workers=4

import { expect, test } from '@playwright/test';

test.setTimeout(240000);
test.use({
    viewport: { width: 900, height: 600 },
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] },
});

const FRAME_MS = 1000 / 60;

async function loadMap(page, url = '/galactic-map.html') {
    await page.route('**/*', route => {
        const u = new URL(route.request().url());
        return !['localhost', '127.0.0.1'].includes(u.hostname) || u.pathname.startsWith('/api/')
            ? route.abort() : route.continue();
    });
    // A clock that can be stepped: while manual, performance.now() is ours and
    // animation-frame callbacks wait for __step().
    await page.addInitScript(() => {
        const realNow = performance.now.bind(performance);
        const realRaf = window.requestAnimationFrame.bind(window);
        const realCancel = window.cancelAnimationFrame.bind(window);
        let manual = false, fake = 0, queue = [], id = 1e6;
        performance.now = () => (manual ? fake : realNow());
        window.requestAnimationFrame = (cb) => { if (!manual) return realRaf(cb); queue.push([++id, cb]); return id; };
        window.cancelAnimationFrame = (h) => { queue = queue.filter(e => e[0] !== h); realCancel(h); };
        window.__manual = () => { fake = realNow(); manual = true; };
        window.__step = (dt) => { fake += dt; const run = queue; queue = []; for (const e of run) e[1](fake); };
        window.__queued = () => queue.length;
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText(/Today/, { timeout: 40000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.evaluate(() => window.__manual());
    // The page's render loop re-queues itself into our queue on its next frame.
    await expect.poll(() => page.evaluate(() => window.__queued()), { timeout: 20000 }).toBeGreaterThan(0);
}

/**
 * Start something (`act` runs in the page), then step frames until the camera
 * has stopped. Returns one record per frame.
 */
function record(page, act, arg, { watch = [], maxFrames = 420 } = {}) {
    return page.evaluate(async ([actSrc, arg, watch, maxFrames, dt]) => {
        const G = window.__galaxyMap;
        // eslint-disable-next-line no-new-func
        new Function('arg', 'return (' + actSrc + ')(arg)')(arg);
        const frames = [];
        let idle = 0;
        for (let n = 0; n < maxFrames; n++) {
            window.__step(dt);
            const s = G.state;
            const v = [s.target[0] - s.position[0], s.target[1] - s.position[1], s.target[2] - s.position[2]];
            const l = Math.hypot(...v) || 1;
            const f = {
                D: s.cameraDist, dir: v.map(x => x / l), flying: s.flying, fov: G.camera.fov,
                up: G.camera.up.toArray(), layers: s.layers,
                watch: Object.fromEntries(watch.map(id => [id, G.visualOf(id)])),
            };
            const p = frames[frames.length - 1];
            frames.push(f);
            const still = p && Math.abs(Math.log(f.D / p.D)) < 1e-9;
            idle = !s.flying && still ? idle + 1 : 0;
            if (idle >= 12) break;
        }
        return frames;
    }, [act.toString(), arg, watch, maxFrames, FRAME_MS]);
}

/** Largest change of scale and largest turn of the view between two frames. */
function roughness(frames) {
    let zoom = 1, turn = 0, reversals = 0, last = 0;
    for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1], b = frames[i];
        const z = Math.log(b.D / a.D);
        zoom = Math.max(zoom, Math.exp(Math.abs(z)));
        if (Math.abs(z) > 1e-5) { const s = Math.sign(z); if (last && s !== last) reversals++; last = s; }
        const c = Math.min(1, a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1] + a.dir[2] * b.dir[2]);
        turn = Math.max(turn, Math.acos(c) * 180 / Math.PI);
    }
    return { zoom, turn, reversals, frames: frames.length };
}

const clickPreset = (id) => document.getElementById('zoom-' + id).click();
const flyToObject = (id) => {
    document.getElementById('li-' + id).click();
    document.getElementById('op-fly-btn').click();
};

// What "smooth" means here, per frame at 60 fps. The straight-line path
// measured ×2.29 and 22° on Universe → Local.
const MAX_ZOOM = 1.14, MAX_TURN = 1.5;

// ───────────────────────────────────────────────────────────────────────────

test('a tour of every view preset: scale and view change steadily, each flight lands on its preset', async ({ page }) => {
    await loadMap(page);
    const worst = { zoom: 1, turn: 0 };
    for (const id of ['local', 'hood', 'arm', 'galaxy', 'universe', 'local', 'galaxy']) {
        const frames = await record(page, clickPreset, id);
        const r = roughness(frames);
        expect.soft(r.zoom, `→ ${id}: scale per frame`).toBeLessThan(MAX_ZOOM);
        expect.soft(r.turn, `→ ${id}: turn per frame (deg)`).toBeLessThan(MAX_TURN);
        expect.soft(r.reversals, `→ ${id}: the camera never backs up`).toBe(0);
        worst.zoom = Math.max(worst.zoom, r.zoom); worst.turn = Math.max(worst.turn, r.turn);
        // Landed exactly on the preset, and stopped.
        const end = await page.evaluate((id) => {
            const G = window.__galaxyMap, p = G.ZOOM_PRESETS[id], s = G.state;
            return { flying: s.flying, zoom: s.currentZoom,
                     off: Math.hypot(...s.position.map((v, i) => v - p.pos.toArray()[i])) / s.cameraDist };
        }, id);
        expect(end.flying).toBe(false);
        expect(end.zoom).toBe(id);
        expect(end.off, `→ ${id}: lands on the preset`).toBeLessThan(1e-6);
    }
    console.log(`MEASURE presets_worst_zoom_per_frame ${worst.zoom.toFixed(3)}`);
    console.log(`MEASURE presets_worst_turn_deg_per_frame ${worst.turn.toFixed(2)}`);
});

test('control: the straight-line path (?flight=linear) fails the same bounds on Universe → Local', async ({ page }) => {
    await loadMap(page, '/galactic-map.html?flight=linear');
    await record(page, clickPreset, 'universe');
    const r = roughness(await record(page, clickPreset, 'local'));
    console.log(`MEASURE linear_zoom_per_frame ${r.zoom.toFixed(2)}`);
    console.log(`MEASURE linear_turn_deg_per_frame ${r.turn.toFixed(2)}`);
    expect(r.zoom).toBeGreaterThan(1.5);
    expect(r.turn).toBeGreaterThan(8);
});

test('flying between objects: a star, the galactic centre, another galaxy and back', async ({ page }) => {
    await loadMap(page);
    for (const id of ['sirius', 'betelgeuse', 'sgr_a', 'm31', 'sirius']) {
        const frames = await record(page, flyToObject, id);
        const r = roughness(frames);
        expect.soft(r.zoom, `→ ${id}: scale per frame`).toBeLessThan(MAX_ZOOM);
        expect.soft(r.turn, `→ ${id}: turn per frame (deg)`).toBeLessThan(MAX_TURN);
        // Far-apart targets pull out once and come back in once — never more.
        expect.soft(r.reversals, `→ ${id}: at most one pull-out`).toBeLessThanOrEqual(1);
        const s = await page.evaluate(() => window.__galaxyMap.state);
        expect(s.flying).toBe(false);
        expect(s.selectedId).toBe(id);
    }
});

test('a long zoom takes longer than a short one, and the ± buttons stay quick', async ({ page }) => {
    await loadMap(page);
    await record(page, clickPreset, 'hood');
    const short = await record(page, clickPreset, 'arm');
    const shortMs = await page.evaluate(() => window.__galaxyMap.lastFlight.durationMs);
    await record(page, clickPreset, 'universe');
    await record(page, clickPreset, 'local');
    const longMs = await page.evaluate(() => window.__galaxyMap.lastFlight.durationMs);
    expect(shortMs).toBe(1400);
    expect(longMs).toBeGreaterThan(3000);
    expect(longMs).toBeLessThanOrEqual(3600);
    expect(short.length).toBeLessThan(120);

    const before = (await page.evaluate(() => window.__galaxyMap.state)).cameraDist;
    const dolly = await record(page, () => document.getElementById('cam-zoom-in').click(), null);
    const ms = await page.evaluate(() => window.__galaxyMap.lastFlight.durationMs);
    expect(ms).toBe(320);
    expect(dolly[dolly.length - 1].D / before).toBeCloseTo(0.6, 3);
    expect(roughness(dolly).zoom).toBeLessThan(MAX_ZOOM);
});

test('Edge-on: no lens snap on the first frame, and leaving it restores the lens and the horizon', async ({ page }) => {
    await loadMap(page);
    const home = await page.evaluate(() => window.__galaxyMap.camera.fov);
    await record(page, clickPreset, 'local');
    const edge = await record(page, clickPreset, 'edge_on', { maxFrames: 360 });
    // The cinematic view breathes its lens; it must not JUMP it.
    let lensJump = 0;
    for (let i = 1; i < edge.length; i++) lensJump = Math.max(lensJump, Math.abs(edge[i].fov - edge[i - 1].fov));
    expect(Math.abs(edge[0].fov - home), 'first frame keeps the lens').toBeLessThan(0.5);
    expect(lensJump, 'lens change per frame (deg)').toBeLessThan(1.0);
    const r = roughness(edge.filter(f => f.flying));
    expect(r.zoom).toBeLessThan(MAX_ZOOM);
    expect(r.turn).toBeLessThan(MAX_TURN);
    expect(edge[edge.length - 1].fov, 'Edge-on is a telephoto view').toBeCloseTo(36, 3);

    // Leave half-way through a SECOND cinematic flight (camera rolled, lens open).
    await record(page, clickPreset, 'galaxy');
    await record(page, clickPreset, 'edge_on', { maxFrames: 150 });
    const mid = await page.evaluate(() => ({ up: window.__galaxyMap.camera.up.toArray(), flying: window.__galaxyMap.state.flying }));
    expect(mid.flying).toBe(true);
    expect(Math.abs(mid.up[0]) + Math.abs(mid.up[2]), 'the camera is rolled mid-flight').toBeGreaterThan(0.01);
    const out = await record(page, clickPreset, 'galaxy');
    const last = out[out.length - 1];
    // Was broken until 2026-12-24: the 36° lens stayed on every later view,
    // and a flight started mid-roll left the horizon tilted.
    expect(last.fov, 'lens restored').toBeCloseTo(home, 6);
    expect(last.up, 'horizon restored').toEqual([0, 1, 0]);
    let jump = 0;
    for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i].fov - out[i - 1].fov));
    expect(jump, 'the lens eases back').toBeLessThan(1.0);
});

test('layers tied to one scale fade in; nothing appears in a single frame on the way to the Universe view', async ({ page }) => {
    // A desktop window: at 900×600 the panels cover most of the stage and a
    // label under a panel is (rightly) not drawn.
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadMap(page);
    await record(page, clickPreset, 'galaxy');
    // Near, middle and far end of the map (the far scale of 2026-12-27 pulled
    // this view back, so the near ones now give way to each other more often).
    const ids = ['m31', 'm87', 'ton618', 'ic1101', 'ngc6240', 'saraswati', 'm51',
        'hcb_great_wall', 'oj287', 'dun_aonghasa', 'gn_z11'];
    const frames = await record(page, clickPreset, 'universe', { watch: ids });
    let shownAtEnd = 0;
    for (const id of ids) {
        const first = frames[0].watch[id], last = frames[frames.length - 1].watch[id];
        // Labels are decluttered (2026-12-24): one that would overlap a
        // higher-priority label stays hidden, so "shown" is counted below.
        if (last.labelVisible && last.labelOpacity > 0.999) shownAtEnd++;
        expect(first.labelVisible && first.labelOpacity > 0.5, `${id} label not shown at the Galaxy view`).toBe(false);
        let step = 0;
        const alpha = (f) => (f.watch[id].labelVisible ? f.watch[id].labelOpacity : 0);
        for (let i = 1; i < frames.length; i++) step = Math.max(step, Math.abs(alpha(frames[i]) - alpha(frames[i - 1])));
        // It was a switch at 200 kly: opacity 0 → 1 in one frame, 27 labels at once.
        expect(step, `${id} label: largest opacity step in a frame`).toBeLessThan(0.15);
    }

    expect(shownAtEnd, 'extragalactic labels shown at the Universe view').toBeGreaterThanOrEqual(3);

    // The Star labels switch holds at this scale too. Was broken until
    // 2026-12-24: the per-frame rule re-showed every extragalactic label.
    const shown = () => page.evaluate((dt) => {
        for (let i = 0; i < 3; i++) window.__step(dt);
        return window.__galaxyMap.state.layers.starLabels;
    }, FRAME_MS);
    expect(await shown()).toBeGreaterThan(10);   // decluttered: fewer than the catalogue holds
    await page.locator('#tog-labels').evaluate(el => el.click());
    expect(await shown()).toBe(0);
    await page.locator('#tog-labels').evaluate(el => el.click());
    expect(await shown()).toBeGreaterThan(10);   // decluttered: fewer than the catalogue holds
});

test('the place you fly to is in the clear part of the stage, not under a panel (control: ?safeframe=0)', async ({ page }) => {
    // 1280×720: the Tour panel covers the middle of the canvas.
    await page.setViewportSize({ width: 1280, height: 720 });
    const probe = async () => {
        await record(page, flyToObject, 'sgr_a');
        await page.evaluate(() => document.getElementById('op-close-btn').click());
        // let the safe frame settle (it eases on page time)
        await page.evaluate((dt) => { for (let i = 0; i < 90; i++) window.__step(dt); }, FRAME_MS);
        return page.evaluate(() => {
            const G = window.__galaxyMap, at = G.screenOf('sgr_a');
            const el = document.elementFromPoint(at.x, at.y);
            return { at, onCanvas: el?.tagName === 'CANVAS', under: el?.closest('.gp-panel')?.id ?? null, frame: G.safeFrame };
        });
    };
    await loadMap(page);
    const on = await probe();
    expect(on.under, 'no panel over the destination').toBeNull();
    expect(on.onCanvas).toBe(true);
    expect(Math.abs(on.frame.y)).toBeGreaterThan(40);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await loadMap(page, '/galactic-map.html?safeframe=0');
    const off = await probe();
    expect(off.under, 'control: canvas-centred, the Tour panel covers it').toBe('tour-panel');
});

test('the wheel and a drag still own the camera: a flight stops the moment the visitor steers', async ({ page }) => {
    await loadMap(page);
    await record(page, clickPreset, 'universe');
    // Start a long flight and take 40 frames of it.
    await record(page, clickPreset, 'local', { maxFrames: 40 });
    expect((await page.evaluate(() => window.__galaxyMap.state)).flying).toBe(true);
    // Press on a point of the stage that no panel covers.
    const at = await page.evaluate(() => {
        const r = document.querySelector('#canvas-wrap canvas').getBoundingClientRect();
        for (let y = r.top + 12; y < r.bottom - 40; y += 12) {
            for (let x = r.left + 12; x < r.right - 60; x += 12) {
                if (document.elementFromPoint(x, y)?.tagName === 'CANVAS'
                    && document.elementFromPoint(x + 30, y + 10)?.tagName === 'CANVAS') return { x, y };
            }
        }
        return null;
    });
    expect(at, 'some of the stage is uncovered').not.toBeNull();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 30, at.y + 10, { steps: 3 });
    await page.mouse.up();
    const s = await page.evaluate(() => window.__galaxyMap.state);
    expect(s.flying, 'the page may start a flight, it may not hold the camera').toBe(false);
});
