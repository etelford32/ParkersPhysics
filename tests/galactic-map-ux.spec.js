// Galaxy Map — functional UX gate (galactic-map.html).
//
// What a visitor can DO on the page, one control family per test: boot, the
// catalogue list, picking in the scene, the display switches, the view
// presets and camera buttons, the tour, the panels (minimise / drag /
// remember), deep links, the extragalactic focus bar, the phone drawer, and
// the layout of the chrome over the canvas.
//
// It reads the page through window.__galaxyMap (`state`, `catalog`,
// `screenOf` — read-only, inert) and drives it only through real input.
//
// Twelve bugs this gate found on its first run (2026-12-24) were fixed the
// same day; their tests carry a "Was broken until" note. A NEW bug should be
// added as its own test under test.fail(true, '<what is wrong>') asserting
// the CORRECT behaviour: the suite stays green while it stands and goes red
// ("expected to fail, but passed") when it is fixed.
//
// The orbit timeline has its own gate: tests/galactic-map-orbit.spec.js.

import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

test.setTimeout(150000);
// Functional tests run on a 1440×900 laptop screen; the layout tests below
// set their own sizes (at 1280×720 the panels cover each other — see there).
test.use({
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15000,
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] },
});

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const state   = (page) => page.evaluate(() => window.__galaxyMap.state);
const layers  = async (page) => (await state(page)).layers;
const catalog = (page) => page.evaluate(() => window.__galaxyMap.catalog);

/** Collects uncaught exceptions and console errors that are the page's own. */
function watchErrors(page) {
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => {
        if (m.type() !== 'error') return;
        const t = m.text();
        // The gate is offline on purpose: blocked requests are not page bugs.
        if (/Failed to load resource|net::ERR_|ERR_FAILED|Failed to fetch/i.test(t)) return;
        errors.push('console: ' + t);
    });
    return errors;
}

async function loadMap(page, { url = '/galactic-map.html', storage = null } = {}) {
    await page.route('**/*', route => {
        const u = new URL(route.request().url());
        return !['localhost', '127.0.0.1'].includes(u.hostname) || u.pathname.startsWith('/api/')
            ? route.abort()
            : route.continue();
    });
    if (storage) {
        await page.addInitScript(entries => {
            for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
        }, storage);
    }
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText(/Today/, { timeout: 30000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
}

/** Wait for a camera flight to end (flights are wall-clock timed). */
async function settled(page, timeout = 20000) {
    await expect.poll(async () => (await state(page)).flying, { timeout }).toBe(false);
}

const dist = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));

/**
 * Activate a control WITHOUT hit-testing. Several controls are covered by
 * another panel at the default layout (the "chrome" tests below measure
 * that and hold it as a known bug); the functional tests use this so that a
 * covered button does not hide whether the feature behind it works.
 */
const press = (page, sel) => page.locator(sel).evaluate(el => el.click());

// ───────────────────────────────────────────────────────────────────────────
//  Boot + catalogue
// ───────────────────────────────────────────────────────────────────────────

test('boots clean: WebGL scene, HUD, and a catalogue in which every object is drawn and listed', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page);

    expect(await page.evaluate(() => {
        const c = document.querySelector('#canvas-wrap canvas');
        return !!c && c.width > 0 && c.height > 0;
    })).toBe(true);

    const cat = await catalog(page);
    const objects = cat.filter(s => !s.isHeader);
    expect(objects.length).toBeGreaterThan(100);

    const ids = cat.map(s => s.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i), 'duplicate catalogue ids').toEqual([]);
    expect(objects.filter(s => !s.hasMesh).map(s => s.id), 'objects with no pickable mesh').toEqual([]);
    expect(objects.filter(s => !s.hasListItem).map(s => s.id), 'objects missing from the list').toEqual([]);
    expect(objects.filter(s => !s.pos || s.pos.some(n => !Number.isFinite(n))).map(s => s.id),
        'objects with a non-finite position').toEqual([]);
    expect(await page.locator('#star-list .star-item').count()).toBe(objects.length);

    // Simulation links point at pages that exist.
    const dead = objects.filter(s => s.link && !existsSync(ROOT + s.link.split(/[?#]/)[0]))
        .map(s => `${s.id} → ${s.link}`);
    expect(dead, 'catalogue links to missing pages').toEqual([]);

    // Default view and the live camera readouts.
    const st = await state(page);
    expect(st).toMatchObject({ selectedId: null, currentZoom: 'galaxy', igmFocus: null });
    await expect(page.locator('#zoom-galaxy')).toHaveClass(/active/);
    await expect(page.locator('#hud-name')).toHaveText('—');
    await expect(page.locator('#hud-view')).not.toHaveText('—');
    await expect(page.locator('#cd-dgc')).toHaveText(/ly|pc/);
    await expect(page.locator('#object-profile')).not.toHaveClass(/visible/);

    expect(errors, 'errors during boot').toEqual([]);
});

test('every catalogue object can be selected from the list without an error', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page);
    const objects = (await catalog(page)).filter(s => !s.isHeader);

    const bad = await page.evaluate(async (objs) => {
        const out = [];
        for (const o of objs) {
            document.getElementById('li-' + o.id).click();
            const st = window.__galaxyMap.state;
            const hud = document.getElementById('hud-name').textContent;
            const card = document.querySelector('#op-body .op-name')?.textContent;
            const sel = document.querySelectorAll('.star-item.selected');
            if (st.selectedId !== o.id) out.push(`${o.id}: selectedId is ${st.selectedId}`);
            else if (hud !== o.name) out.push(`${o.id}: HUD says "${hud}"`);
            else if (card !== o.name) out.push(`${o.id}: profile card says "${card}"`);
            else if (sel.length !== 1 || sel[0].id !== 'li-' + o.id) out.push(`${o.id}: ${sel.length} rows highlighted`);
            else if (!st.position.every(Number.isFinite)) out.push(`${o.id}: camera is not finite`);
        }
        return out;
    }, objects);
    expect(bad).toEqual([]);

    // After the last flight ends the camera is still a real camera.
    await settled(page);
    const st = await state(page);
    expect(st.position.every(Number.isFinite) && st.target.every(Number.isFinite)).toBe(true);
    expect(errors).toEqual([]);
});

// ───────────────────────────────────────────────────────────────────────────
//  Selection
// ───────────────────────────────────────────────────────────────────────────

test('clicking a list row selects it, fills HUD + profile + sidebar, and flies the camera there', async ({ page }) => {
    await loadMap(page);
    const sirius = (await catalog(page)).find(s => s.id === 'sirius');
    expect(sirius, 'sirius is in the catalogue').toBeTruthy();

    await page.locator('#li-sirius').click();
    await expect(page.locator('#hud-name')).toHaveText(sirius.name);
    await expect(page.locator('#hud-dist')).toHaveText(/ly/);
    await expect(page.locator('#hud-l')).toHaveText(/°/);
    await expect(page.locator('#hud-gc')).toHaveText(/ly/);
    await expect(page.locator('#object-profile')).toHaveClass(/visible/);
    await expect(page.locator('#op-body .op-name')).toHaveText(sirius.name);
    await expect(page.locator('#info-panel h3')).toHaveText(sirius.name);
    await expect(page.locator('#li-sirius')).toHaveClass(/selected/);

    await settled(page);
    const st = await state(page);
    expect(st.selectedId).toBe('sirius');
    expect(dist(st.target, sirius.pos), 'camera looks at the object').toBeLessThan(1e-3);
    expect(st.cameraDist, 'camera stands near the object').toBeLessThan(200);
    expect(st.layers.selectionRing).toBe(true);

    // "Fly To" on the card comes back after the user has moved away.
    await page.locator('#zoom-galaxy').click();
    await settled(page);
    await page.locator('#op-fly-btn').click();
    await settled(page);
    expect(dist((await state(page)).target, sirius.pos)).toBeLessThan(1e-3);

    // × deselects.
    await page.locator('#op-close-btn').click();
    await expect(page.locator('#object-profile')).not.toHaveClass(/visible/);
    await expect(page.locator('#li-sirius')).not.toHaveClass(/selected/);
    const after = await state(page);
    expect(after.selectedId).toBe(null);
    expect(after.layers.selectionRing).toBe(false);
});

test('deselecting clears the HUD and the sidebar summary', async ({ page }) => {
    // Was broken until 2026-12-24: deselectStar() resets the profile card only: the HUD and the sidebar "Selected Object" keep the old object
    await loadMap(page);
    await page.locator('#li-sirius').click();
    await page.locator('#op-close-btn').click();
    await expect(page.locator('#hud-name')).toHaveText('—', { timeout: 3000 });
    await expect(page.locator('#info-panel h3')).toHaveCount(0);
});

test('clicking an object in the scene selects it', async ({ page }) => {
    await loadMap(page);
    await page.locator('#zoom-local').click();
    await settled(page);
    await page.waitForTimeout(600);   // one more frame so marker sizes match the camera

    // Pick a nearby star whose marker is on the bare canvas (not under a panel).
    const pick = await page.evaluate(() => {
        const g = window.__galaxyMap;
        const canvas = document.querySelector('#canvas-wrap canvas');
        for (const s of g.catalog) {
            if (s.isHeader || s.isIntergalactic || s.isSstar || s.isGC || s.id === 'sun') continue;
            const p = g.screenOf(s.id);
            if (!p || !p.visible || !p.inFront) continue;
            if (document.elementFromPoint(p.x, p.y) !== canvas) continue;
            return { id: s.id, name: s.name, x: p.x, y: p.y };
        }
        return null;
    });
    expect(pick, 'a nearby star is drawn on clear canvas').toBeTruthy();

    await page.mouse.click(pick.x, pick.y);
    // Another marker may sit in front along the same ray; what must hold is
    // that SOMETHING was picked and every surface agrees on what.
    await expect.poll(async () => (await state(page)).selectedId, { timeout: 5000 }).not.toBe(null);
    const id = (await state(page)).selectedId;
    const picked = (await catalog(page)).find(s => s.id === id);
    await expect(page.locator('#hud-name')).toHaveText(picked.name);
    await expect(page.locator('#li-' + id)).toHaveClass(/selected/);
    expect(id, 'the object under the cursor is the one selected').toBe(pick.id);

    // A drag is a camera move, not a selection.
    await page.locator('#op-close-btn').click();
    const from = await page.evaluate(() => {
        const r = document.querySelector('#canvas-wrap canvas').getBoundingClientRect();
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.42 };
    });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + i * 8, from.y + i * 2);
    await page.mouse.up();
    expect((await state(page)).selectedId).toBe(null);
});

// ───────────────────────────────────────────────────────────────────────────
//  Display switches
// ───────────────────────────────────────────────────────────────────────────

// Toggle through the real checkbox (some sit in a scrolled sidebar section).
const flip = (page, id) => page.locator('#' + id).evaluate(el => el.click());

test('display switches: galaxy, rings, plane and labels hide and show their layer', async ({ page }) => {
    await loadMap(page);
    await page.waitForTimeout(500);
    const on = await layers(page);
    expect(on).toMatchObject({ galaxy: true, rings: true, plane: true });
    expect(on.starLabels).toBeGreaterThan(0);

    for (const [id, key] of [['tog-galaxy', 'galaxy'], ['tog-grid', 'rings'], ['tog-plane', 'plane']]) {
        await flip(page, id);
        await expect.poll(async () => (await layers(page))[key], { message: id + ' off' }).toBe(false);
        await flip(page, id);
        await expect.poll(async () => (await layers(page))[key], { message: id + ' on' }).toBe(true);
    }

    await flip(page, 'tog-labels');
    await page.waitForTimeout(700);   // let the per-frame label pass run
    expect((await layers(page)).starLabels, 'no star label is drawn with labels off').toBe(0);
    await flip(page, 'tog-labels');
    await expect.poll(async () => (await layers(page)).starLabels).toBeGreaterThan(0);
});

test('display switches: arm labels show only in the arm view and obey their switch', async ({ page }) => {
    await loadMap(page);
    await page.locator('#zoom-arm').click();
    await settled(page);
    await expect.poll(async () => (await layers(page)).armLabels).toBeGreaterThan(0);
    await flip(page, 'tog-arms');
    await expect.poll(async () => (await layers(page)).armLabels).toBe(0);
    await flip(page, 'tog-arms');
    await expect.poll(async () => (await layers(page)).armLabels).toBeGreaterThan(0);
});

test('display switches: constellation lines show near the Sun and obey their switch', async ({ page }) => {
    await loadMap(page);
    await page.locator('#zoom-hood').click();
    await settled(page);
    await expect.poll(async () => (await layers(page)).constellations).toBeGreaterThan(0);
    await flip(page, 'tog-constellations');
    await expect.poll(async () => (await layers(page)).constellations).toBe(0);
    await flip(page, 'tog-constellations');
    await expect.poll(async () => (await layers(page)).constellations).toBeGreaterThan(0);
});

test('the spiral arms are the measured ones, and their sources can be shown', async ({ page }) => {
    // 2026-12-25: the arms are Reid et al. 2019's fitted spirals
    // (js/galaxy-arms.js), not four identical invented ones. The page says
    // how much of what it draws is measured, and the measurements themselves
    // are a layer that is OFF until asked for.
    await loadMap(page);
    const a = await page.evaluate(() => { const g = window.__galaxyMap.arms(); return { chains: g.chains, kinds: g.kinds, sources: g.sources, labels: g.labels }; });
    expect(a.chains).toEqual(['Norma–Outer', 'Scutum–Centaurus', 'Sagittarius–Carina', 'Perseus', 'Local']);
    expect(a.kinds.measured, 'measured stretches').toBeGreaterThanOrEqual(10);
    expect(a.kinds.joined, 'joins between measured ends').toBe(2);
    expect(a.labels).toContain('Perseus Arm');
    expect(a.labels).toContain('Local Arm (Orion Spur)');
    expect(a.sources.inTable).toBe(199);
    expect(a.sources.drawn, 'sources with a parallax known to 20 %').toBeGreaterThan(150);
    // the ridge lines say which stretches are data and which are not
    expect(Object.keys(a.sources.ridgeLines).sort()).toEqual(['constrained', 'extended', 'joined', 'measured']);
    expect(a.sources.ridgeLines.measured).toBe(a.kinds.measured);
    expect(a.sources.visible, 'off by default').toBe(false);
    await press(page, '#tog-masers');
    expect(await page.evaluate(() => window.__galaxyMap.arms().sources.visible)).toBe(true);
    await press(page, '#tog-masers');
    expect(await page.evaluate(() => window.__galaxyMap.arms().sources.visible)).toBe(false);
});

for (const [id, key, label] of [
    ['tog-fermi', 'fermi', 'Fermi Bubbles'],
    ['tog-sgr-stream', 'sgrStream', 'Sagittarius Stream'],
    ['tog-showpieces', 'showpieces', 'Galactic showpieces'],
]) {
    test(`the "${label}" switch hides its layer`, async ({ page }) => {
        // Was broken until 2026-12-24: the checkbox had no change handler.
        await loadMap(page);
        await page.waitForTimeout(500);
        expect((await layers(page))[key], label + ' drawn by default').toBeTruthy();
        await flip(page, id);
        await expect.poll(async () => !!(await layers(page))[key], { timeout: 3000 }).toBe(false);
    });
}

test('the constellation switch lives in the Display section with the other switches', async ({ page }) => {
    // Was broken until 2026-12-24: #tog-constellations is a stray row inside #canvas-wrap, outside the Display section
    await loadMap(page);
    expect(await page.locator('details[data-section-key="display"] #tog-constellations').count()).toBe(1);
});

// ───────────────────────────────────────────────────────────────────────────
//  View presets + camera buttons
// ───────────────────────────────────────────────────────────────────────────

test('view presets fly to their framing and mark the active button', async ({ page }) => {
    await loadMap(page);
    const presets = await page.evaluate(() => Object.fromEntries(
        Object.entries(window.__galaxyMap.ZOOM_PRESETS).map(([k, v]) =>
            [k, { pos: v.pos.toArray(), target: v.target.toArray(), cinematic: !!v.cinematic }])));

    for (const name of ['local', 'hood', 'arm', 'universe', 'edge_on', 'galaxy']) {
        expect(presets[name], 'preset ' + name + ' exists').toBeTruthy();
        await page.locator('#zoom-' + name).click();
        await expect(page.locator('#zoom-' + name)).toHaveClass(/active/);
        expect(await page.locator('#zoom-bar button.active').count(), 'one active preset').toBe(1);
        await settled(page, 30000);
        const st = await state(page);
        expect(st.currentZoom).toBe(name);
        const span = Math.max(1, dist(presets[name].pos, presets[name].target));
        expect(dist(st.target, presets[name].target) / span, name + ': looks at the preset target').toBeLessThan(1e-3);
        if (!presets[name].cinematic) {
            expect(dist(st.position, presets[name].pos) / span, name + ': stands at the preset position').toBeLessThan(1e-3);
        } else {
            // A cinematic landing may drift on afterwards; its range must hold.
            expect(Math.abs(st.cameraDist - span) / span, name + ': range').toBeLessThan(0.05);
        }
    }
});

test('far objects: every exotic is listed, drawn at the Universe view and hidden inside the galaxy', async ({ page }) => {
    await loadMap(page);
    const far = () => page.evaluate(() => window.__galaxyMap.far());
    const exotic = (await far()).filter(f => f.exotic);
    expect(exotic.length).toBeGreaterThanOrEqual(20);
    // Anything visible on a sprite's border draws it as a square.
    expect(exotic.filter(f => !(f.spriteEdge <= 8)).map(f => f.id), 'drawings that touch their edge').toEqual([]);

    await press(page, '#zoom-galaxy');
    await settled(page);
    await expect.poll(async () => (await far()).filter(f => f.exotic && f.alpha > 0.1).length, { timeout: 15000 }).toBe(0);
    await press(page, '#zoom-universe');
    await settled(page);
    await expect.poll(async () => (await far()).filter(f => f.exotic && f.alpha < 0.9).map(f => f.id), { timeout: 15000 }).toEqual([]);

    // Every one is inside the window at that view, and the far end has room:
    // until 2026-12-27 z = 6 and z = 14 were 600 units apart, 1/20 of a sprite.
    const box = page.viewportSize();
    const at = await page.evaluate(ids => ids.map(id => [id, window.__galaxyMap.screenOf(id)]), (await far()).filter(f => f.z).map(f => f.id));
    expect(at.filter(([, p]) => p.x < 0 || p.y < 0 || p.x > box.width || p.y > box.height).map(([id]) => id), 'off screen').toEqual([]);
    const r = Object.fromEntries((await far()).map(f => [f.id, f.sceneR]));
    expect(r.mom_z14 - r.earendel).toBeGreaterThan(2.5 * 13000);

    // The deep-field lines belong to this view and obey their switch.
    const lines = () => page.evaluate(() => window.__galaxyMap.sightlines().filter(s => s.visible).length);
    expect(await lines()).toBeGreaterThanOrEqual(4);
    await press(page, '#tog-sightlines');
    await expect.poll(lines).toBe(0);
    await press(page, '#tog-sightlines');
    await expect.poll(lines).toBeGreaterThanOrEqual(4);
});

test('the dots between the named objects are real DESI galaxies', async ({ page }) => {
    await loadMap(page);
    const desi = () => page.evaluate(() => window.__galaxyMap.desi());
    await expect.poll(async () => (await desi()).n, { timeout: 20000 }).toBe(6000);
    // Each stands where its own sky position and distance put it on this map's scale.
    const off = await page.evaluate(async () => {
        const W = await import('/js/cosmic-web.js'), F = await import('/js/galaxy-far.js');
        const index = await (await fetch('/data/cosmic-web/index.json')).json();
        const g = W.decodeGalaxies(await W.gunzip(new Uint8Array(await (await fetch('/data/cosmic-web/map.bin.gz')).arrayBuffer())), index.files['map.bin.gz']);
        return window.__galaxyMap.desi().sceneR.map((r, k) => Math.abs(r / F.mapDistToScene(g.r[[0, 1500, 5999][k]] * 1e6) - 1));
    });
    for (const o of off) expect(o).toBeLessThan(0.002);
    await press(page, '#zoom-galaxy');
    await settled(page);
    await expect.poll(async () => (await desi()).alpha, { timeout: 15000 }).toBe(0);
    await press(page, '#zoom-universe');
    await settled(page);
    await expect.poll(async () => (await desi()).alpha, { timeout: 15000 }).toBeGreaterThan(0.95);
    await press(page, '#tog-desi');
    await expect.poll(async () => (await desi()).alpha).toBe(0);
});

test('control: with the galaxy file missing the map still runs and invents nothing', async ({ page }) => {
    const desi = () => page.evaluate(() => window.__galaxyMap.desi());
    // In the page, not as a route: loadMap's own catch-all route would win.
    await page.addInitScript(() => {
        const real = window.fetch;
        window.fetch = (u, o) => (String(u.url ?? u).includes('map.bin.gz') ? Promise.resolve(new Response('', { status: 503 })) : real(u, o));
    });
    await loadMap(page);
    await expect.poll(async () => (await desi()).error, { timeout: 20000 }).toContain('503');
    expect((await desi()).n).toBe(0);
});

test('far objects: the card says where, when, how sure and who measured it', async ({ page }) => {
    await loadMap(page);
    const card = async (id) => {
        await press(page, '#li-' + id);
        await expect(page.locator('#object-profile')).toHaveClass(/visible/);
        return (await page.locator('#object-profile').innerText()).replace(/\s+/g, ' ');
    };
    const quasar = await card('dun_aonghasa');
    for (const s of ['Confirmed', 'Where it is now', '29.9 billion light-years', 'Its light travelled', '13.16 billion years',
        'would never arrive', 'z = 8.129', 'arXiv:2611.31385', 'A drawing of what kind of thing it is']) expect(quasar).toContain(s);
    expect(await card('rbh1')).toMatch(/Candidate.*light sent today would get there/);
    expect(await card('hcb_great_wall')).toContain('Disputed');
    expect(await card('gw150914')).toContain('not a measured place');
    // An ordinary star keeps the ordinary card.
    const sirius = await card('sirius');
    expect(sirius).not.toContain('Where it is now');
    expect(sirius).toContain('Distance from Sun');
});

test('disc light: on at galaxy scale, faded out among single stars, and it obeys the Galaxy switch', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page);
    await page.locator('#zoom-galaxy').click();
    await settled(page, 30000);
    let d = await page.evaluate(() => window.__galaxyMap.discLight());
    expect(d.on).toBe(true);
    expect(d.mode).toBe('volume');
    expect(d.visible, 'drawn in the Galaxy view').toBe(true);
    expect(d.fade).toBeCloseTo(1, 3);

    await press(page, '#tog-galaxy');
    await page.waitForFunction(() => !window.__galaxyMap.discLight().visible);
    await press(page, '#tog-galaxy');
    await page.waitForFunction(() => window.__galaxyMap.discLight().visible);

    await page.locator('#zoom-local').click();
    await settled(page, 30000);
    d = await page.evaluate(() => window.__galaxyMap.discLight());
    expect(d.fade, 'no wash of light among single stars').toBe(0);
    expect(d.visible).toBe(false);
    expect(errors, 'no shader or page error').toEqual([]);
});

test('disc light: edge-on it is a lit band with a dark dust lane through it (control: no dust)', async ({ page }) => {
    await loadMap(page, { url: '/galactic-map.html?safeframe=0' });
    // Exactly in the plane, looking at the centre from outside the disc.
    const rowsAt = async (dustK) => {
        await page.evaluate((k) => {
            const g = window.__galaxyMap;
            g.setDiscDust(k);
            g.controls.target.set(0, 0, 0);
            g.camera.position.set(30000, 0, 100000);
            g.controls.update();
        }, dustK);
        await page.waitForTimeout(1500);
        return page.evaluate(() => new Promise(res => requestAnimationFrame(() =>
            requestAnimationFrame(() => res(window.__galaxyMap.discLightRows())))));
    };
    const profile = (rows) => {
        const peak = Math.max(...rows), at = rows.indexOf(peak);
        const mid = Math.floor(rows.length / 2);
        // the plane's own rows (the camera is in the plane, so the frame's
        // middle), against the brightest row beside them
        const lane = Math.min(rows[mid - 1], rows[mid], rows[mid + 1]);
        let side = 0;
        for (let i = mid - 10; i <= mid + 10; i++) side = Math.max(side, rows[i]);
        return { peak, at, mid, lane, side, lit: rows.filter(v => v > peak * 0.1).length / rows.length };
    };
    const dusty = await rowsAt(1);
    expect(dusty, 'the software rung draws through the reduced-resolution target').not.toBeNull();
    const a = profile(dusty);
    expect(a.peak, 'the disc is lit edge-on').toBeGreaterThan(8);
    expect(Math.abs(a.at - a.mid), 'the band lies on the plane').toBeLessThan(16);
    expect(a.lit, 'a band, not a filled frame').toBeLessThan(0.35);
    expect(a.lane, 'the mid-plane is darker than the light beside it: the dust lane').toBeLessThan(a.side * 0.75);

    const clear = profile(await rowsAt(0));
    expect(clear.lane, 'without dust the mid-plane is the brightest part').toBeGreaterThan(clear.side * 0.9);
    expect(clear.lane).toBeGreaterThan(a.lane * 1.5);
});

test('plasma clouds are diffuse: the Fermi lobes are a smooth glow, and the switch removes it', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page, { url: '/galactic-map.html?safeframe=0' });
    const c = await page.evaluate(() => window.__galaxyMap.clouds());
    expect(c.fermi && c.fermi.n, 'the lobes are cloud puffs').toBeGreaterThan(300);
    expect(c.hii && c.hii.n, 'so are the star-forming regions').toBeGreaterThan(300);
    // From the side, outside the disc: the northern lobe is the patch of sky
    // above the centre.
    await page.evaluate(() => {
        const g = window.__galaxyMap;
        g.controls.target.set(0, 0, 0);
        g.camera.position.set(60000, 6000, 95000);
        g.controls.update();
    });
    await page.waitForTimeout(1500);
    const lobe = () => page.evaluate(() => window.__galaxyMap.frameStats(0.44, 0.22, 0.56, 0.40));
    const on = await lobe();
    await press(page, '#tog-fermi');
    await page.waitForTimeout(300);
    const off = await lobe();
    console.log('MEASURE fermi lobe', JSON.stringify({ on, off }));
    expect(on.mean - off.mean, 'the lobe adds light').toBeGreaterThan(1.5);
    // Diffuse: most of the patch is lit, not a scatter of dots on black.
    expect(on.lit, 'a glow covering the patch').toBeGreaterThan(0.7);
    expect(off.lit, 'control: without the lobes the patch is mostly empty sky').toBeLessThan(0.3);
    expect(errors).toEqual([]);
});

test('nebulae are gas: each showpiece is a cloud of puffs, and up close the galaxy glow does not wash it out', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page, { url: '/galactic-map.html?safeframe=0' });
    const n = await page.evaluate(() => window.__galaxyMap.nebulae());
    for (const id of ['orion_nebula', 'crab_nebula', 'eagle_nebula', 'carina_nebula', 'cassiopeia_a', 'helix_nebula']) {
        expect(n[id], id + ' is drawn as gas puffs').toBeGreaterThan(200);
    }
    // Stand 45 ly from Cas A: the remnant fills the middle of the frame.
    const look = (id, d) => page.evaluate(([id, d]) => {
        const g = window.__galaxyMap;
        const p = g.catalog.find(s => s.id === id).pos;
        g.controls.target.set(p[0], p[1], p[2]);
        g.camera.position.set(p[0] + d * 0.55, p[1] + d * 0.3, p[2] + d * 0.78);
        g.controls.update();
    }, [id, d]);
    await look('cassiopeia_a', 45);
    await page.waitForTimeout(1500);
    const mid = () => page.evaluate(() => window.__galaxyMap.frameStats(0.42, 0.38, 0.58, 0.62));
    const on = await mid();
    const d = await page.evaluate(() => window.__galaxyMap.discLight());
    expect(d.fade, 'the galaxy-scale glow is off this close in').toBe(0);
    await press(page, '#tog-showpieces');
    await page.waitForTimeout(300);
    const off = await mid();
    console.log('MEASURE nebula', JSON.stringify({ on, off }));
    expect(on.mean - off.mean, 'the remnant is light in the frame').toBeGreaterThan(8);
    expect(errors).toEqual([]);
});

test('the outskirts can be seen: halo stars, globular clusters and the Sagittarius stream, which its switch hides whole', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page, { url: '/galactic-map.html?safeframe=0' });
    const o = await page.evaluate(() => window.__galaxyMap.outskirts());
    expect(o.halo.n, 'halo stars').toBeGreaterThan(2000);
    // the real catalogue's 161, less the three the page draws as objects
    expect(o.globulars.inTable, 'the catalogued clusters').toBe(161);
    expect(o.globulars.n, 'drawn as points').toBe(158);
    expect(o.sgr.trackPoints, 'the measured track').toBeGreaterThan(400);
    expect(o.sgr.stars, 'stream stars').toBeGreaterThan(700);
    expect(o.sgr.puffs, 'stream glow').toBeGreaterThan(150);
    expect(o.sgr.children, 'glow, stars and the orbit line are one group').toBe(3);
    // From well outside, looking at the whole halo: the stream is light in
    // the frame, and the switch removes all of it (the orbit line used to
    // stay behind).
    await page.evaluate(() => {
        const g = window.__galaxyMap;
        g.controls.target.set(0, 0, 0);
        g.camera.position.set(60000, 60000, 210000);
        g.controls.update();
    });
    await page.waitForTimeout(1500);
    const whole = () => page.evaluate(() => window.__galaxyMap.frameStats(0.05, 0.05, 0.95, 0.95));
    const on = await whole();
    await press(page, '#tog-sgr-stream');
    await page.waitForTimeout(300);
    const off = await whole();
    const o2 = await page.evaluate(() => window.__galaxyMap.outskirts());
    console.log('MEASURE sgr stream', JSON.stringify({ on, off }));
    expect(o2.sgr.visible).toBe(false);
    // measured 0.23–0.24 of a display level over the whole frame (the stream is thin)
    expect(on.mean - off.mean, 'the stream adds light to the frame').toBeGreaterThan(0.12);
    expect(errors).toEqual([]);
});

test('disc light: ?disclight=0 leaves the old particle-only galaxy (the A/B)', async ({ page }) => {
    await loadMap(page, { url: '/galactic-map.html?disclight=0' });
    await page.locator('#zoom-galaxy').click();
    await settled(page, 30000);
    const d = await page.evaluate(() => window.__galaxyMap.discLight());
    expect(d.on).toBe(false);
    expect(d.visible).toBe(false);
});

test('camera buttons: + and − change the range about the same target, ⌖ returns to the preset', async ({ page }) => {
    await loadMap(page);
    await page.locator('#zoom-arm').click();
    await settled(page);
    const a = await state(page);

    await press(page, '#cam-zoom-in');
    await settled(page);
    const b = await state(page);
    expect(b.cameraDist / a.cameraDist).toBeCloseTo(0.6, 2);
    expect(dist(b.target, a.target)).toBeLessThan(1e-6 * a.cameraDist);

    await press(page, '#cam-zoom-out');
    await settled(page);
    const c = await state(page);
    expect(c.cameraDist / b.cameraDist).toBeCloseTo(1.7, 2);

    await press(page, '#cam-recenter');
    await settled(page);
    const d = await state(page);
    expect(d.currentZoom).toBe('arm');
    expect(dist(d.position, a.position) / a.cameraDist).toBeLessThan(1e-3);

    // Zooming never leaves the controls' own limits.
    const lim = await page.evaluate(() => {
        const c = window.__galaxyMap.controls;
        return { min: c.minDistance, max: c.maxDistance };
    });
    for (let i = 0; i < 4; i++) { await press(page, '#cam-zoom-out'); await settled(page); }
    expect((await state(page)).cameraDist).toBeLessThanOrEqual(lim.max * (1 + 1e-9));
});

test('the mouse wheel zooms and a drag orbits the camera', async ({ page }) => {
    await loadMap(page);
    const at = await page.evaluate(() => {
        const g = window.__galaxyMap;
        const canvas = document.querySelector('#canvas-wrap canvas');
        const r = canvas.getBoundingClientRect();
        // A clear patch of canvas to work on.
        for (const fy of [0.45, 0.35, 0.55, 0.25]) for (const fx of [0.4, 0.3, 0.5, 0.2]) {
            const x = r.left + r.width * fx, y = r.top + r.height * fy;
            if (document.elementFromPoint(x, y) === canvas) return { x, y };
        }
        return null;
    });
    expect(at, 'some canvas is clear of panels').toBeTruthy();

    const a = await state(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -600);
    await expect.poll(async () => (await state(page)).cameraDist, { timeout: 8000 }).toBeLessThan(a.cameraDist * 0.98);

    const b = await state(page);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(at.x + i * 12, at.y);
    await page.mouse.up();
    await expect.poll(async () => dist((await state(page)).position, b.position), { timeout: 8000 })
        .toBeGreaterThan(b.cameraDist * 0.02);
    const c = await state(page);
    expect(dist(c.target, b.target), 'a left-drag orbits; it does not move the target').toBeLessThan(1e-6 * b.cameraDist);
});

// ───────────────────────────────────────────────────────────────────────────
//  Extragalactic focus bar + deep links
// ───────────────────────────────────────────────────────────────────────────

test('selecting a galaxy opens the focus bar; "← Milky Way" returns to the galaxy view', async ({ page }) => {
    await loadMap(page);
    const m31 = (await catalog(page)).find(s => s.id === 'm31');
    expect(m31?.isIntergalactic).toBe(true);

    await expect(page.locator('#igm-focus-bar')).toBeHidden();
    await page.locator('#li-m31').evaluate(el => el.click());
    await expect(page.locator('#igm-focus-bar')).toBeVisible();
    await expect(page.locator('#igm-focus-dist')).toHaveText(/away/);
    await settled(page);
    const st = await state(page);
    expect(st.igmFocus).toBe('m31');
    expect(dist(st.target, m31.pos) / st.cameraDist).toBeLessThan(1e-3);
    await expect(page.locator('#op-focus-btn')).toBeVisible();

    await press(page, '#igm-back-btn');
    await expect(page.locator('#igm-focus-bar')).toBeHidden();
    await settled(page);
    expect(await state(page)).toMatchObject({ igmFocus: null, currentZoom: 'galaxy' });
    await expect(page.locator('#zoom-galaxy')).toHaveClass(/active/);
});

test('flying to an object clears the stale "active" view preset', async ({ page }) => {
    // Was broken until 2026-12-24: after flying to a galaxy the "Galaxy" preset stays lit and ⌖ still means that preset
    await loadMap(page);
    await page.locator('#li-m31').evaluate(el => el.click());
    await settled(page);
    expect(await page.locator('#zoom-bar button.active').count()).toBe(0);
});

test('deep link ?focus=<id> selects and flies; an unknown id leaves the default view', async ({ page }) => {
    await loadMap(page, { url: '/galactic-map.html?focus=betelgeuse' });
    const b = (await catalog(page)).find(s => s.id === 'betelgeuse');
    await expect(page.locator('#hud-name')).toHaveText(b.name);
    await expect(page.locator('#object-profile')).toHaveClass(/visible/);
    await settled(page);
    expect(dist((await state(page)).target, b.pos)).toBeLessThan(1e-3);
    // Was broken until 2026-12-27: boot re-lit "Galaxy" after the flight began.
    await expect(page.locator('#zoom-bar button.active')).toHaveCount(0);

    await loadMap(page, { url: '/galactic-map.html?focus=__no_such_object' });
    await expect(page.locator('#zoom-galaxy')).toHaveClass(/active/);
    expect(await state(page)).toMatchObject({ selectedId: null, currentZoom: 'galaxy' });
    await expect(page.locator('#hud-name')).toHaveText('—');
});

// ───────────────────────────────────────────────────────────────────────────
//  Tour
// ───────────────────────────────────────────────────────────────────────────

test('tour: categories cycle and wrap, Prev/Next step and select, the choice is remembered', async ({ page }) => {
    await loadMap(page);
    const name = page.locator('#tour-cat-name');
    const rank = page.locator('#tour-obj-rank');
    const first = await name.textContent();
    await expect(rank).toHaveText(/^1\/\d+$/);

    // Walk every category forward until it wraps; none is empty.
    const seen = [first];
    for (let i = 0; i < 40; i++) {
        await press(page, '#tour-cat-next');
        const n = await name.textContent();
        if (n === first) break;
        seen.push(n);
        await expect(rank, n + ' is not empty').toHaveText(/^1\/[1-9]\d*$/);
        await expect(page.locator('#tour-obj-name')).not.toHaveText(/^(—|\(no objects\))$/);
    }
    expect(seen.length).toBeGreaterThan(5);
    expect(new Set(seen).size, 'category names are distinct').toBe(seen.length);
    await press(page, '#tour-cat-prev');
    await expect(name).toHaveText(seen[seen.length - 1]);

    // Next selects object 2 and flies; Prev returns to object 1.
    await press(page, '#tour-cat-next');
    await press(page, '#tour-cat-next');
    const total = Number((await rank.textContent()).split('/')[1]);
    await press(page, '#tour-next');
    await expect(rank).toHaveText('2/' + total);
    const shown = await page.locator('#tour-obj-name').textContent();
    await expect(page.locator('#hud-name')).toHaveText(shown);
    await press(page, '#tour-prev');
    await expect(rank).toHaveText('1/' + total);
    await press(page, '#tour-prev');
    await expect(rank, 'Prev wraps to the last object').toHaveText(total + '/' + total);

    // Clicking the readout flies to the object shown without advancing.
    await page.locator('#op-close-btn').click();
    await press(page, '#tour-obj-line');
    await expect(rank).toHaveText(total + '/' + total);
    await expect(page.locator('#hud-name')).toHaveText(await page.locator('#tour-obj-name').textContent());

    // The category survives a reload.
    const chosen = await name.textContent();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText(/Today/, { timeout: 30000 });
    await expect(name).toHaveText(chosen);
});

test('tour: Play flies at once, shows progress, and stops when the visitor takes over', async ({ page }) => {
    await loadMap(page);
    const play = page.locator('#tour-play');
    await press(page, '#tour-play');
    await expect(play).toHaveText(/Pause/);
    await expect(play).toHaveClass(/playing/);
    await expect.poll(async () => (await state(page)).selectedId).not.toBe(null);
    await expect.poll(() => page.locator('#tour-progress-fill').evaluate(el => parseFloat(el.style.width) || 0),
        { timeout: 5000 }).toBeGreaterThan(5);

    // A preset click is the visitor taking the camera: the tour stops.
    await page.locator('#zoom-galaxy').click();
    await expect(play).toHaveText(/Tour/);
    await expect(play).not.toHaveClass(/playing/);
    await expect.poll(() => page.locator('#tour-progress-fill').evaluate(el => parseFloat(el.style.width) || 0)).toBe(0);

    // It does not advance once stopped.
    const rank = await page.locator('#tour-obj-rank').textContent();
    await page.waitForTimeout(6800);
    await expect(page.locator('#tour-obj-rank')).toHaveText(rank);

    // Pause button itself.
    await press(page, '#tour-play');
    await expect(play).toHaveText(/Pause/);
    await press(page, '#tour-play');
    await expect(play).toHaveText(/Tour/);
});

test('tour: auto-advance moves to the next object after the dwell', async ({ page }) => {
    await loadMap(page);
    await press(page, '#tour-play');
    await expect(page.locator('#tour-obj-rank')).toHaveText(/^1\//);
    await expect(page.locator('#tour-obj-rank')).toHaveText(/^2\//, { timeout: 12000 });
    await expect(page.locator('#hud-name')).toHaveText(await page.locator('#tour-obj-name').textContent());
    await press(page, '#tour-play');
});

test('tour keyboard: ] [ change category, . , step, Space plays — and not while typing in a control', async ({ page }) => {
    await loadMap(page);
    const name = page.locator('#tour-cat-name');
    const first = await name.textContent();
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
    await page.keyboard.press(']');
    await expect(name).not.toHaveText(first);
    await page.keyboard.press('[');
    await expect(name).toHaveText(first);
    await page.keyboard.press('.');
    await expect(page.locator('#tour-obj-rank')).toHaveText(/^2\//);
    await page.keyboard.press(',');
    await expect(page.locator('#tour-obj-rank')).toHaveText(/^1\//);
    await page.keyboard.press('Space');
    await expect(page.locator('#tour-play')).toHaveText(/Pause/);
    await page.keyboard.press('Space');
    await expect(page.locator('#tour-play')).toHaveText(/Tour/);
});

test('Space on a focused button presses that button only (it must not also toggle the tour)', async ({ page }) => {
    // Was broken until 2026-12-24: the window keydown handler ignores inputs but not buttons: Space on a focused button also starts the tour
    await loadMap(page);
    await page.locator('#stp-reset').focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    await expect(page.locator('#tour-play')).toHaveText(/Tour/);
});

// ───────────────────────────────────────────────────────────────────────────
//  Panels
// ───────────────────────────────────────────────────────────────────────────

test('panels minimise and expand, and remember it across a reload', async ({ page }) => {
    await loadMap(page);
    for (const id of ['hud', 'sun-time-panel', 'zoom-bar', 'tour-panel', 'coord-display', 'sidebar']) {
        const panel = page.locator('#' + id);
        const btn = panel.locator('[data-min-btn]');
        const body = panel.locator('> .gp-body');
        await expect(body, id + ' starts open').toBeVisible();
        await btn.evaluate(el => el.click());
        await expect(panel).toHaveClass(/minimized/);
        await expect(body, id + ' body hidden').toBeHidden();
        await expect(panel.locator('[data-drag-handle]'), id + ' header stays').toBeVisible();
        await btn.evaluate(el => el.click());
        await expect(panel).not.toHaveClass(/minimized/);
        await expect(body).toBeVisible();
    }

    await press(page, '#tour-panel [data-min-btn]');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText(/Today/, { timeout: 30000 });
    await expect(page.locator('#tour-panel')).toHaveClass(/minimized/);
    await expect(page.locator('#hud')).not.toHaveClass(/minimized/);
});

test('panels drag by their header, stay on screen, and remember where they were put', async ({ page }) => {
    await loadMap(page);
    const box = async (id) => page.locator('#' + id).boundingBox();

    for (const id of ['hud', 'tour-panel', 'zoom-bar', 'coord-display']) {
        const before = await box(id);
        const grip = await page.locator(`#${id} .gp-title`).boundingBox();
        const gx = grip.x + 6, gy = grip.y + grip.height / 2;
        // Bottom-docked panels are dragged up (down would hit the screen clamp).
        const dy = before.y > page.viewportSize().height / 2 ? -90 : 90;
        await page.mouse.move(gx, gy);
        await page.mouse.down();
        await page.mouse.move(gx + 40, gy + dy / 3, { steps: 4 });
        await page.mouse.move(gx + 120, gy + dy, { steps: 4 });
        await page.mouse.up();
        const after = await box(id);
        expect(after.x - before.x, id + ' moved in x').toBeCloseTo(120, 0);
        expect(after.y - before.y, id + ' moved in y').toBeCloseTo(dy, 0);
        // (The View Presets bar re-wraps once it is free of its centred anchor.)
        if (id !== 'zoom-bar') expect(Math.abs(after.width - before.width), id + ' kept its width').toBeLessThan(2);
    }

    // Thrown far off screen, a panel keeps a grabbable part in view.
    const grip = await page.locator('#hud .gp-title').boundingBox();
    await page.mouse.move(grip.x + 6, grip.y + 6);
    await page.mouse.down();
    await page.mouse.move(-3000, -3000, { steps: 3 });
    await page.mouse.up();
    const vp = page.viewportSize();
    const h = await box('hud');
    expect(h.x + h.width, 'hud right edge on screen').toBeGreaterThanOrEqual(30);
    expect(h.y).toBeGreaterThanOrEqual(0);
    expect(h.x).toBeLessThan(vp.width);

    const placed = await box('tour-panel');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText(/Today/, { timeout: 30000 });
    const restored = await box('tour-panel');
    expect(Math.abs(restored.x - placed.x)).toBeLessThan(2);
    expect(Math.abs(restored.y - placed.y)).toBeLessThan(2);
});

test('dragging a panel header does not move the camera, and a header button is not a drag', async ({ page }) => {
    await loadMap(page);
    const a = await state(page);
    const grip = await page.locator('#coord-display .gp-title').boundingBox();
    await page.mouse.move(grip.x + 6, grip.y + 6);
    await page.mouse.down();
    await page.mouse.move(grip.x + 80, grip.y - 60, { steps: 6 });
    await page.mouse.up();
    const b = await state(page);
    expect(dist(a.position, b.position)).toBe(0);

    const before = await page.locator('#hud').boundingBox();
    const btn = await page.locator('#hud [data-min-btn]').boundingBox();
    await page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
    await page.mouse.down();
    await page.mouse.move(btn.x + 60, btn.y + 60, { steps: 4 });
    await page.mouse.up();
    const after = await page.locator('#hud').boundingBox();
    expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeLessThan(1);
});

test('sidebar sections fold, and remember it across a reload', async ({ page }) => {
    await loadMap(page);
    const sec = (k) => page.locator(`details[data-section-key="${k}"]`);
    await expect(sec('display')).toHaveAttribute('open', '');
    await expect(sec('legend-spectral')).not.toHaveAttribute('open', '');
    await sec('display').locator('summary').click();
    await sec('legend-spectral').locator('summary').click();
    await expect(sec('display')).not.toHaveAttribute('open', '');
    await expect(sec('legend-spectral').locator('.legend-item').first()).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#hud-galactic-yr')).toHaveText(/Today/, { timeout: 30000 });
    await expect(sec('display')).not.toHaveAttribute('open', '');
    await expect(sec('legend-spectral')).toHaveAttribute('open', '');

    // Selecting an object re-opens a folded "Selected Object" section.
    await sec('selected').locator('summary').click();
    await expect(sec('selected')).not.toHaveAttribute('open', '');
    await page.locator('#li-sun').evaluate(el => el.click());
    await expect(sec('selected')).toHaveAttribute('open', '');
});

test('a corrupt saved layout does not break the page', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page, { storage: {
        'pp.gmap.panel.hud': '{not json',
        'pp.gmap.panel.tour-panel': JSON.stringify({ x: 1e9, y: -1e9, minimized: 'yes' }),
        'pp.gmap.panel.zoom-bar': JSON.stringify({ x: null, y: 'a' }),
        'pp.gmap.section.display': '[]',
        'pp.gmap.tour.category': 'no_such_category',
    } });
    const vp = page.viewportSize();
    const t = await page.locator('#tour-panel').boundingBox();
    expect(t.x).toBeLessThan(vp.width);
    expect(t.y).toBeGreaterThanOrEqual(0);
    expect(t.y).toBeLessThan(vp.height);
    await expect(page.locator('#tour-cat-name')).not.toHaveText('');
    await press(page, '#tour-next');
    await expect.poll(async () => (await state(page)).selectedId).not.toBe(null);
    expect(errors).toEqual([]);
});

test('a corrupt click-history store does not break the tour', async ({ page }) => {
    // Was broken until 2026-12-24: pp.gmap.clicks.v1 is trusted to be an object: a stored string makes recordClick() throw, and Next / Play select nothing
    const errors = watchErrors(page);
    await loadMap(page, { storage: { 'pp.gmap.clicks.v1': '"oops"' } });
    await press(page, '#tour-next');
    await expect.poll(async () => (await state(page)).selectedId, { timeout: 4000 }).not.toBe(null);
    expect(errors).toEqual([]);
});

// ───────────────────────────────────────────────────────────────────────────
//  The chrome over the canvas: can a pointer actually reach each control?
//
//  Everything below is MEASURED on the default layout with real hit-testing
//  (document.elementFromPoint at each control's centre). On 2026-12-24 every
//  one of these failed at every desktop size; the page now stacks its panels
//  from measured sizes (the "MEASURED CHROME LAYOUT" block in the page).
// ───────────────────────────────────────────────────────────────────────────

const PANELS = ['#hud', '#sun-time-panel', '#zoom-bar', '#tour-panel', '#coord-display',
    '#cam-controls', '#btn-sw', '#sidebar', '#sun-time-mini', '#sidebar-toggle', '#igm-focus-bar'];

// The controls a visitor needs at the default view.
const CONTROLS = [
    '#zoom-solar-system', '#zoom-local', '#zoom-hood', '#zoom-arm', '#zoom-galaxy', '#zoom-edge_on', '#zoom-universe', '#zoom-cosmic-web',
    '#tour-cat-prev', '#tour-cat-next', '#tour-obj-line', '#tour-prev', '#tour-play', '#tour-next',
    '#cam-zoom-in', '#cam-zoom-out', '#cam-recenter',
    '#stp-live', '#stp-reset', '#stp-view', '#stp-scrub', '#stp-speed',
    '#hud [data-min-btn]', '#sun-time-panel [data-min-btn]', '#zoom-bar [data-min-btn]',
    '#tour-panel [data-min-btn]', '#coord-display [data-min-btn]', '#sidebar [data-min-btn]',
    '#btn-sw', '#li-sgr_a',
];

/** Which of `sels` cannot be hit at their centre, and what is in the way. */
function unreachable(page, sels) {
    return page.evaluate((list) => {
        const out = [];
        for (const sel of list) {
            const el = document.querySelector(sel);
            if (!el) { out.push(sel + ' — missing'); continue; }
            if (el.offsetParent === null) continue;              // not shown at this size
            const r = el.getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) {
                out.push(`${sel} — off screen at ${Math.round(x)},${Math.round(y)}`);
                continue;
            }
            const top = document.elementFromPoint(x, y);
            if (top === el || el.contains(top)) continue;
            const who = top?.closest('.gp-panel, nav, #lsb-bar, #cam-controls, #sun-time-mini');
            out.push(`${sel} — under ${who?.id ? '#' + who.id : (top?.tagName || 'nothing')}`);
        }
        return out;
    }, sels);
}

/** Pairs of visible chrome boxes that overlap by more than a hairline. */
function overlaps(page, sels) {
    return page.evaluate((list) => {
        const boxes = [];
        for (const sel of list) {
            const el = document.querySelector(sel);
            if (!el) continue;
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (cs.display === 'none' || cs.visibility === 'hidden' || r.width < 2 || r.height < 2) continue;
            boxes.push({ sel, r });
        }
        const out = [];
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i].r, b = boxes[j].r;
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (w > 2 && h > 2) out.push(`${boxes[i].sel} × ${boxes[j].sel} (${Math.round(w)}×${Math.round(h)} px)`);
        }
        return out;
    }, sels);
}

const DESKTOPS = [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }];

for (const vp of DESKTOPS) {
    const tag = `${vp.width}×${vp.height}`;

    test(`chrome ${tag}: the stage ends at the bottom of the window`, async ({ page }) => {
        // Was broken until 2026-12-24: #app is calc(100vh − 50px) but sits under the 50 px nav AND the 32 px live status strip: its last 32 px are cut off (body does not scroll)
        await page.setViewportSize(vp);
        await loadMap(page);
        const cut = await page.evaluate(() => Math.round(document.getElementById('app').getBoundingClientRect().bottom - innerHeight));
        expect(cut, 'px of the stage below the window').toBeLessThanOrEqual(0);
    });

    test(`chrome ${tag}: every control can be reached by the pointer`, async ({ page }) => {
        // Was broken until 2026-12-24: the two-row View Presets bar covers the Tour buttons; the camera + / − / ⌖ buttons are under the Catalog sidebar
        await page.setViewportSize(vp);
        await loadMap(page);
        expect(await unreachable(page, CONTROLS)).toEqual([]);
    });

    test(`chrome ${tag}: no panel sits on top of another`, async ({ page }) => {
        // Was broken until 2026-12-24: View Presets × Tour, HUD × Time Controls, camera buttons × sidebar
        await page.setViewportSize(vp);
        await loadMap(page);
        expect(await overlaps(page, PANELS)).toEqual([]);
    });
}

// Tablets and narrow windows. Was broken until 2026-12-25: with the sidebar
// docked there is no room for the centre band — at 768 px the Tour and View
// Presets ran under the sidebar, at 1024 px the Tour's Next button sat under
// the camera buttons, at 900×600 the camera read-out sat on Time Controls.
// Up to 1000 px the catalogue is now the drawer it is on a phone.
const TABLETS = [{ width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 900, height: 600 },
    { width: 1000, height: 620 }, { width: 1001, height: 620 }, { width: 1024, height: 768 }];

for (const vp of TABLETS) {
    const tag = `${vp.width}×${vp.height}`;
    test(`chrome ${tag}: no panel sits on another and every control can be reached`, async ({ page }) => {
        await page.setViewportSize(vp);
        await loadMap(page);
        expect(await overlaps(page, PANELS)).toEqual([]);
        const drawer = vp.width <= 1000;
        const controls = CONTROLS.filter(c => !drawer || !/^#(sidebar|li-)/.test(c))
            .filter(c => c !== '#coord-display [data-min-btn]' || vp.height > 640)
            .concat(drawer ? ['#sidebar-toggle'] : []);
        expect(await unreachable(page, controls)).toEqual([]);
        const cut = await page.evaluate(() => Math.round(document.getElementById('app').getBoundingClientRect().bottom - innerHeight));
        expect(cut, 'px of the stage below the window').toBeLessThanOrEqual(0);
    });
}

test('tablet: the catalogue is a drawer — the toggle opens it, a tapped row selects and closes it', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await loadMap(page);
    const box = () => page.evaluate(() => { const r = document.getElementById('sidebar').getBoundingClientRect(); return { l: r.left, o: +getComputedStyle(document.getElementById('sidebar')).opacity }; });
    expect((await box()).o).toBe(0);
    await page.locator('#sidebar-toggle').click();
    await expect.poll(async () => (await box()).o, { timeout: 5000 }).toBe(1);
    expect((await box()).l).toBeLessThan(768 - 250);
    await page.locator('#li-sirius').click();
    await expect.poll(async () => (await box()).o, { timeout: 5000 }).toBe(0);
    expect(await page.evaluate(() => window.__galaxyMap.state.selectedId)).toBe('sirius');
});

test('chrome: the "← Milky Way" focus bar can be clicked', async ({ page }) => {
    // Was broken until 2026-12-24: #igm-focus-bar opens underneath the View Presets bar
    await loadMap(page);
    await page.locator('#li-m31').evaluate(el => el.click());
    await expect(page.locator('#igm-focus-bar')).toBeVisible();
    expect(await unreachable(page, ['#igm-back-btn'])).toEqual([]);
});

test('chrome: the object profile card opens clear of the other panels', async ({ page }) => {
    // Was broken until 2026-12-24: #object-profile opens at a fixed top:480px, on top of Time Controls and the Camera panel
    await loadMap(page);
    await page.locator('#li-sirius').click();
    await expect(page.locator('#object-profile')).toHaveClass(/visible/);
    const hits = (await overlaps(page, ['#object-profile', ...PANELS])).filter(s => s.startsWith('#object-profile'));
    expect(hits).toEqual([]);
});

test('chrome: the profile card\'s own buttons can be reached where it opens', async ({ page }) => {
    // Was broken until 2026-12-24: at 1440×900 the card runs off the bottom of the window: "Fly To" / "Open Simulation" are below the screen and its header is under Time Controls
    await loadMap(page);
    await page.locator('#li-sirius').click();
    await expect(page.locator('#object-profile')).toHaveClass(/visible/);
    await page.waitForTimeout(400);   // the card fades in; it takes no clicks until then
    expect(await unreachable(page, ['#op-close-btn', '#op-fly-btn', '#object-profile [data-min-btn]'])).toEqual([]);
});

test('chrome: a panel cannot be dropped (or restored) underneath the site nav', async ({ page }) => {
    // Was broken until 2026-12-24: the drag clamp allows y = 0, which is behind the nav and status strip: the header can no longer be grabbed
    await loadMap(page);
    const grip = await page.locator('#tour-panel .gp-title').boundingBox();
    await page.mouse.move(grip.x + 6, grip.y + 6);
    await page.mouse.down();
    await page.mouse.move(grip.x + 6, -400, { steps: 4 });
    await page.mouse.up();
    expect(await unreachable(page, ['#tour-panel .gp-title'])).toEqual([]);
});

test('chrome: the constellation switch is not a stray strip across the top of the canvas', async ({ page }) => {
    // Was broken until 2026-12-24: its .tog-row is a full-width block at the top of #canvas-wrap, half hidden under the HUD
    await loadMap(page);
    const w = await page.locator('#tog-constellations').evaluate(el => el.closest('.tog-row').getBoundingClientRect().width);
    expect(w).toBeLessThan(400);
    await page.locator('#tog-constellations').scrollIntoViewIfNeeded();
    expect(await unreachable(page, ['#tog-constellations'])).toEqual([]);
});

// ───────────────────────────────────────────────────────────────────────────
//  Phone
// ───────────────────────────────────────────────────────────────────────────

test('phone: the catalogue drawer opens, a tapped row selects and closes it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = watchErrors(page);
    await loadMap(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'no sideways scroll').toBe(true);

    const toggle = page.locator('#sidebar-toggle');
    const sidebar = page.locator('#sidebar');
    await expect(toggle).toBeVisible();
    await expect(sidebar).not.toHaveClass(/is-open/);
    await toggle.click();
    await expect(sidebar).toHaveClass(/is-open/);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#li-sirius')).toBeVisible();
    await page.waitForTimeout(500);   // the drawer slides in
    const d = await sidebar.boundingBox();
    expect(d.x).toBeGreaterThanOrEqual(-1);
    expect(d.x + d.width).toBeLessThanOrEqual(391);

    await page.locator('#li-sirius').click();
    await expect(sidebar).not.toHaveClass(/is-open/);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect((await state(page)).selectedId).toBe('sirius');
    await expect(page.locator('#object-profile')).toHaveClass(/visible/);

    // The profile card fits the phone and can be closed.
    const card = await page.locator('#object-profile').boundingBox();
    expect(card.x).toBeGreaterThanOrEqual(-1);
    expect(card.x + card.width).toBeLessThanOrEqual(391);
    await press(page, '#op-close-btn');
    expect((await state(page)).selectedId).toBe(null);
    expect(errors).toEqual([]);
});

test('phone: the bottom controls do not sit on top of each other and fit the screen', async ({ page }) => {
    // Was broken until 2026-12-24: View Presets covers the orbit scrubber, the camera buttons and the Tour buttons, and runs off the bottom of the screen
    await page.setViewportSize({ width: 390, height: 844 });
    await loadMap(page);
    await press(page, '#tour-panel [data-min-btn]');           // the tour starts minimised on a phone
    const report = [
        ...await overlaps(page, PANELS),
        ...await unreachable(page, ['#zoom-local', '#zoom-galaxy', '#tour-prev', '#tour-play', '#tour-next',
            '#cam-zoom-in', '#cam-zoom-out', '#cam-recenter', '#stm-live', '#stm-reset', '#stm-view', '#stm-scrub']),
    ];
    expect(report).toEqual([]);
});

// ── Star labels ─────────────────────────────────────────────────────────────
// Until 2026-12-24 a label was 9 % of its distance wide, i.e. a ~6-7 px title
// at every zoom, and nothing stopped labels drawing on top of each other
// (two dozen stacked on the Sun in the Neighbourhood view). A title is now a
// fixed pixel size and overlapping labels yield by priority.

const LABEL_VIEWS = ['local', 'hood', 'arm', 'galaxy', 'universe'];

/** Labels that are drawn solidly, and every pair of them whose text boxes overlap. */
async function labelReport(page) {
    return page.evaluate(() => {
        const all = window.__galaxyMap.labelsOnScreen();
        const cv = window.__galaxyMap.canvasRect();
        const solid = all.filter(l => l.opacity > 0.5 &&
            l.x1 > 0 && l.x0 < cv.width && l.y1 > 0 && l.y0 < cv.height);
        const pairs = [];
        for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
            const a = solid[i], b = solid[j];
            if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) pairs.push(a.id + '×' + b.id);
        }
        return { n: solid.length, minTitle: Math.min(...solid.map(l => l.titlePx)), pairs,
                 ids: solid.map(l => l.id), fading: all.filter(l => l.opacity > 0.02 && l.opacity < 0.98 && !l.kept).length };
    });
}

/** Wait until no label is still fading out. */
async function labelsSettled(page) {
    await settled(page);
    await expect.poll(async () => (await labelReport(page)).fading, { timeout: 15000 }).toBe(0);
}

test('labels: readable and never on top of each other at every zoom level', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page);
    for (const v of LABEL_VIEWS) {
        await press(page, '#zoom-' + v);
        await labelsSettled(page);
        const r = await labelReport(page);
        console.log(`MEASURE labels ${v}: ${r.n} drawn, title ${r.minTitle} px, ${r.pairs.length} overlapping`);
        expect(r.n, v).toBeGreaterThanOrEqual(3);
        expect(r.minTitle, v).toBeGreaterThanOrEqual(12);
        expect(r.pairs, v).toEqual([]);
    }
    expect(errors).toEqual([]);
});

test('labels: the declutter is what keeps them apart (control: ?labeldeclutter=0 piles them up)', async ({ page }) => {
    await loadMap(page, { url: '/galactic-map.html?labeldeclutter=0' });
    await press(page, '#zoom-hood');
    await labelsSettled(page);
    const r = await labelReport(page);
    expect(r.pairs.length).toBeGreaterThan(10);
});

test('labels: the selected object keeps its label, a label stands beside its star, and the switch hides them all', async ({ page }) => {
    await loadMap(page);
    await press(page, '#zoom-hood');
    await labelsSettled(page);
    // Pick a star whose label lost its place near the Sun.
    const before = await labelReport(page);
    const hidden = await page.evaluate(ids => {
        const cat = window.__galaxyMap.catalog, sun = cat.find(s => s.id === 'sun').pos;
        return cat.filter(s => s.hasLabel && s.pos && !s.isSstar && !ids.includes(s.id) &&
            Math.hypot(s.pos[0] - sun[0], s.pos[1] - sun[1], s.pos[2] - sun[2]) < 20).map(s => s.id);
    }, before.ids);
    expect(hidden.length).toBeGreaterThan(0);
    await page.evaluate(id => document.getElementById('li-' + id).click(), hidden[0]);
    await labelsSettled(page);
    const after = await page.evaluate(() => window.__galaxyMap.labelsOnScreen());
    const sel = after.find(l => l.id === hidden[0]);
    expect(sel, 'selected label drawn').toBeTruthy();
    expect(sel.opacity).toBeGreaterThan(0.98);
    expect(sel.titlePx).toBeGreaterThanOrEqual(16);
    expect((await labelReport(page)).pairs).toEqual([]);

    // Beside its star: the box starts just right of the star and is level with it.
    const at = await page.evaluate(id => {
        const cv = window.__galaxyMap.canvasRect();
        const p = window.__galaxyMap.screenOf(id);
        return { x: p.x - cv.left, y: p.y - cv.top };
    }, hidden[0]);
    expect(sel.x0 - at.x).toBeGreaterThan(0);
    expect(sel.x0 - at.x).toBeLessThan(40);
    expect(at.y).toBeGreaterThan(sel.y0 - 2);
    expect(at.y).toBeLessThan(sel.y1 + 2);

    await press(page, '#tog-labels');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__galaxyMap.labelsOnScreen().length)).toBe(0);
});

/** Star labels that touch page chrome, and arm / constellation names on a star label. */
async function chromeReport(page) {
    return page.evaluate(() => {
        const g = window.__galaxyMap;
        const L = g.labelsOnScreen().filter(l => l.opacity > 0.5), C = g.labelChrome(), N = g.nameLabels().filter(n => n.opacity > 0.5);
        const hit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
        return { chrome: C.length,
                 under: L.filter(l => C.some(c => hit(l, c))).map(l => l.id),
                 names: N.map(n => n.kind + ':' + n.name),
                 nameOnStar: N.filter(n => L.some(l => hit(n, l))).map(n => n.name) };
    });
}

test('labels: none is drawn half under a panel, and an arm or constellation name never sits on a star label', async ({ page }) => {
    await loadMap(page);
    let namesSeen = 0;
    for (const v of LABEL_VIEWS) {
        await press(page, '#zoom-' + v);
        await labelsSettled(page);
        await page.waitForTimeout(600);
        const r = await chromeReport(page);
        console.log(`MEASURE label chrome ${v}: ${r.chrome} chrome boxes, ${r.under.length} under chrome, names ${r.names.length}`);
        expect(r.chrome, v).toBeGreaterThan(4);
        expect(r.under, v).toEqual([]);
        expect(r.nameOnStar, v).toEqual([]);
        namesSeen += r.names.length;
    }
    expect(namesSeen, 'arm names are drawn in at least one view').toBeGreaterThan(0);
});

test('labels: the chrome rule is what keeps them clear (control: ?labelchrome=0 leaves labels under panels)', async ({ page }) => {
    await loadMap(page, { url: '/galactic-map.html?labelchrome=0' });
    let under = 0;
    for (const v of ['local', 'universe']) {
        await press(page, '#zoom-' + v);
        await labelsSettled(page);
        under += (await chromeReport(page)).under.length;
    }
    expect(under).toBeGreaterThan(0);
});

test('camera: a star flown to with its profile card open lands clear of the card', async ({ page }) => {
    await loadMap(page);
    await press(page, '#li-sirius');
    await press(page, '#op-fly-btn');
    await settled(page);
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
        const p = window.__galaxyMap.screenOf('sirius');
        const c = document.getElementById('object-profile').getBoundingClientRect();
        return { x: p.x, y: p.y, card: { l: c.left, r: c.right, t: c.top, b: c.bottom } };
    });
    const inside = r.x > r.card.l - 12 && r.x < r.card.r + 12 && r.y > r.card.t && r.y < r.card.b;
    expect(inside, JSON.stringify(r)).toBe(false);
});

test('stars: a star seen up close has a round outline and a darker edge (it was an octagon)', async ({ page }) => {
    const errors = watchErrors(page);
    await loadMap(page);
    await page.evaluate(() => { document.getElementById('li-sirius').click(); document.getElementById('op-fly-btn').click(); document.getElementById('op-close-btn').click(); });
    await settled(page);
    await press(page, '#cam-zoom-in'); await settled(page);
    await press(page, '#cam-zoom-in'); await settled(page);
    await page.waitForTimeout(600);
    const v = await page.evaluate(() => window.__galaxyMap.visualOf('sirius'));
    // Outline: the polygon's inner radius over its outer radius. 8 segments gave 0.924.
    expect(Math.cos(Math.PI / v.meshSegments)).toBeGreaterThan(0.995);
    expect(errors).toEqual([]);   // the limb-darkening shader compiled
});
