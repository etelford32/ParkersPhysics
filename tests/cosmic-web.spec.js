/**
 * cosmic-web.spec.js — browser gate for cosmic-web.html (real data, no network:
 * the only outside host, the photo server, is mocked).
 *   npx playwright test tests/cosmic-web.spec.js
 *
 * Pictures are read back from the canvas. `grain` is the measure of a web: the
 * spread of brightness between 12-px tiles divided by its mean. Scrambling the
 * distances keeps every galaxy and must still flatten it — that is the control.
 */
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 }, contextOptions: { reducedMotion: 'reduce' } });

const isNoise = (s) => /ERR_FAILED|ERR_TUNNEL|Failed to load resource|net::|GPU stall|supabase/i.test(s) && !/shader|WebGLProgram/i.test(s);

async function open(page, query = '', { photo = 'ok' } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !isNoise(m.text())) errors.push(m.text()); });
    const asked = [];
    await page.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname), (r) => {
        const u = new URL(r.request().url());
        if (u.hostname !== 'www.legacysurvey.org') return r.abort();
        asked.push(r.request());
        if (photo !== 'ok') return r.fulfill({ status: 500, body: '' });
        return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="60" fill="#fc8"/></svg>' });
    });
    await page.goto(`/cosmic-web.html${query}`, { waitUntil: 'domcontentloaded' });
    return { errors, asked };
}
const ready = (page, view = 'sheet') => page.waitForFunction((v) => {
    const w = window.__cosmicWeb;
    return w?.state.view === v && w.stage.frames > 1 && !w.stage.dirty && !w.stage.flight && document.getElementById('cw-status').hidden;
}, view, { timeout: 45000 });
/** Draw now and read the dots: { lit share, grain }. */
const picture = (page) => page.evaluate(() => {
    const s = window.__cosmicWeb.stage, gl = s.renderer.getContext();
    s.draw();
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const T = 12, tiles = [];
    let lit = 0, sum = 0;
    for (let y = Math.floor(H * 0.35); y + T < H * 0.65; y += T) for (let x = Math.floor(W * 0.12); x + T < W * 0.36; x += T) {
        let t = 0;
        for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) { const k = 4 * ((y + j) * W + x + i); t += px[k] + px[k + 1] + px[k + 2]; }
        tiles.push(t);
    }
    for (let k = 0; k < px.length; k += 4) { const v = px[k] + px[k + 1] + px[k + 2]; sum += v; if (v > 120) lit++; }
    const m = tiles.reduce((a, b) => a + b) / tiles.length;
    return { lit: lit / (W * H), sum, grain: Math.sqrt(tiles.reduce((a, t) => a + (t - m) ** 2, 0) / tiles.length) / m };
});
const clean = (page) => page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());

test('opens on the sheet: galaxies drawn, numbers filled from the measurements', async ({ page }) => {
    const { errors } = await open(page);
    await ready(page);
    const p = await picture(page);
    expect(p.lit, 'share of lit pixels').toBeGreaterThan(0.05);
    await expect(page.locator('#cw-view-note')).toContainText('424,999 galaxies');
    const m = await page.evaluate(() => fetch('data/cosmic-web/measured.json').then((r) => r.json()));
    await expect(page.locator('[data-n="real"]')).toHaveText(m.neighbours.real.toFixed(1));
    await expect(page.locator('[data-n="total"]')).toHaveText('11,256,587');
    await expect(page.locator('#cw-bars')).toContainText(m.neighbours.scrambled.toFixed(1));
    for (const el of await page.locator('[data-n]').all()) expect((await el.textContent()).trim()).not.toBe('');
    for (const t of ['You are here', 'Sloan Great Wall', 'Hidden behind the Milky Way']) await expect(page.locator('.cw-label:visible', { hasText: t }).first()).toBeVisible();
    expect(errors).toEqual([]);
});

test('scrambling the distances destroys the web and undoing it brings it back exactly', async ({ page }) => {
    await open(page);
    await ready(page);
    const before = await picture(page);
    await page.click('#cw-scramble');
    await expect(page.locator('#cw-scramble')).toHaveText('Put them back');
    await ready(page);
    const mixed = await picture(page);
    expect(before.grain, `web ${before.grain}, scrambled ${mixed.grain}`).toBeGreaterThan(1.35 * mixed.grain);
    expect(mixed.lit).toBeGreaterThan(before.lit * 0.8);              // nobody left
    await expect(page.locator('.cw-mark:visible')).toHaveCount(0);    // real places mean nothing here
    await page.click('#cw-scramble');
    await ready(page);
    expect((await picture(page)).sum).toBe(before.sum);
});

test('every view loads what it needs, says what it shows, and can be linked to', async ({ page }) => {
    test.setTimeout(90000);
    const { errors } = await open(page, '?view=volume');
    await ready(page, 'volume');
    expect((await picture(page)).lit).toBeGreaterThan(0.03);
    await expect(page.locator('#cw-view-note')).toContainText('388,807');
    await expect(page.locator('#cw-thick-row')).toBeHidden();
    for (const [view, words] of [['deep', 'Quasars'], ['edge', 'Quasars'], ['sheet', 'Red galaxy']]) {
        await page.click(`[data-view=${view}]`);
        await ready(page, view);
        await expect(page.locator('#cw-key')).toContainText(words);
        expect(new URL(page.url()).searchParams.get('view')).toBe(view === 'sheet' ? null : view);
        if (view === 'edge') {
            await expect(page.locator('.cw-edge:visible', { hasText: 'The oldest light' })).toContainText('45.3 billion');
            await expect(page.locator('#cw-modes button').first()).toBeDisabled();
        }
    }
    expect(errors).toEqual([]);
});

test('colour, thickness and layer switches change the picture', async ({ page }) => {
    await open(page);
    await ready(page);
    const sums = [(await picture(page)).sum];
    for (const act of [() => page.click('[data-mode=crowd]'), () => page.click('[data-mode=distance]'),
        () => page.locator('#cw-thick').fill('20'), () => page.uncheck('#cw-l-gaps'), () => page.check('#cw-l-voids')]) {
        await act();
        await page.waitForFunction(() => !window.__cosmicWeb.stage.dirty);
        if (sums.length === 5) await page.waitForFunction(() => window.__cosmicWeb.stage.groups.voids.children.length > 0);
        sums.push((await picture(page)).sum);
    }
    expect(new Set(sums).size, sums.join(' ')).toBe(sums.length);
    await expect(page.locator('#cw-thick-out')).toHaveText('20 million light-years');
    const n = Number((await page.locator('#cw-view-note').textContent()).match(/^[\d,]+/)[0].replace(/,/g, ''));
    expect(n).toBeGreaterThan(50000);
    expect(n).toBeLessThan(200000);
});

/** A page point where a galaxy is drawn and nothing covers it. */
const aGalaxy = (page) => page.evaluate(() => {
    const { stage: s, state } = window.__cosmicWeb, set = s.sets.get('sheet'), box = s.canvas.getBoundingClientRect();
    for (let i = 0; i < state.sets.sheet.n; i += 101) {
        const p = s.project([...s._positions(set).slice(3 * i, 3 * i + 3)]), x = box.left + p.x, y = box.top + p.y;
        if (p.front && document.elementFromPoint(x, y) === s.canvas) return { x, y };
    }
    return null;
});
test('a click on a galaxy opens its card, with the survey’s photo of that place', async ({ page }) => {
    const { asked } = await open(page);
    await ready(page);
    await clean(page);
    const at = await aGalaxy(page);
    await page.mouse.move(at.x, at.y);
    await expect(page.locator('#cw-tip')).toContainText('light-years away');
    expect(asked.length, 'no photo is asked for before a click').toBe(0);
    await page.mouse.click(at.x, at.y);
    const card = page.locator('#cw-card');
    for (const t of ['A real galaxy', 'Where it is now', 'Its light travelled', 'Surroundings', 'z = 0.']) await expect(card).toContainText(t);
    await expect(card.locator('img')).toBeVisible();
    const url = new URL(asked[0].url()), radec = (await card.textContent()).match(/([\d.]+)°\s+([−+])([\d.]+)°/);
    expect(Number(url.searchParams.get('ra'))).toBeCloseTo(Number(radec[1]), 3);
    expect(Math.abs(Number(url.searchParams.get('dec')))).toBeCloseTo(Number(radec[3]), 3);
    expect(asked[0].headers().referer, 'the photo server is not told who asked').toBeUndefined();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
});
test('control: no photo, no empty frame', async ({ page }) => {
    await open(page, '', { photo: 'down' });
    await ready(page);
    await clean(page);
    const at = await aGalaxy(page);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator('#cw-card')).toContainText('A real galaxy');
    await expect(page.locator('#cw-card figure')).toHaveCount(0);
});

test('a link straight to Abell 1650 brings its finger forward', async ({ page }) => {
    await open(page, '?focus=finger');
    await ready(page);
    await expect(page.locator('#cw-card')).toContainText('Abell 1650');
    await expect(page.locator('#cw-card')).toContainText('12 times longer than wide');
    expect(await page.evaluate(() => window.__cosmicWeb.stage.shared.uAxis.value.w)).toBeGreaterThan(1190);
    await page.click('#cw-card header button');
    expect(await page.evaluate(() => window.__cosmicWeb.stage.shared.uAxis.value.w)).toBe(0);
});

test('a failed load says so, draws nothing, and can be retried', async ({ page }) => {
    let down = true;
    await page.route('**/data/cosmic-web/sheet.bin.gz', (r) => (down ? r.fulfill({ status: 503, body: '' }) : r.continue()));
    await open(page);
    await expect(page.locator('#cw-status')).toContainText('did not load');
    expect(await page.evaluate(() => window.__cosmicWeb.stage.sets.size)).toBe(0);
    down = false;
    await page.click('#cw-status button');
    await ready(page);
    expect((await picture(page)).lit).toBeGreaterThan(0.05);
});

test.describe('with motion', () => {
    test.use({ contextOptions: { reducedMotion: 'no-preference' } });
    test('the fly-through moves, narrates, and stops the moment you take hold', async ({ page }) => {
        await open(page);
        await ready(page);
        await clean(page);
        const cam = () => page.evaluate(() => window.__cosmicWeb.stage.camera.position.toArray());
        await page.click('#cw-tour');
        await expect(page.locator('#cw-caption')).toContainText('We are here');
        const a = await cam();
        await page.waitForTimeout(700);
        const b = await cam();
        expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.5);
        const box = await page.locator('#cw-stage canvas').boundingBox(), x = box.x + box.width * 0.6, y = box.y + box.height * 0.6;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 60, y + 20, { steps: 4 });
        await page.mouse.up();
        await expect(page.locator('#cw-caption')).toBeHidden();
        await expect(page.locator('#cw-tour')).toHaveText('Fly through');
        expect(await page.evaluate(() => window.__cosmicWeb.stage.touring)).toBeNull();
    });
});

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['laptop', { width: 1366, height: 768 }], ['narrow window', { width: 1024, height: 700 }]]) {
    test(`fits: ${name}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await open(page);
        await ready(page);
        await clean(page);
        const out = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('nav, .cw-labels'); }).map((e) => e.id || e.className).slice(0, 5));
        expect(out, 'wider than the window').toEqual([]);
        const hidden = await page.evaluate(() => {
            const bad = [];
            for (const id of ['cw-tour', 'cw-in', 'cw-out', 'cw-reset', 'cw-scramble', 'cw-thick', 'cw-l-voids']) {
                const e = document.getElementById(id);
                e.scrollIntoView({ block: 'center' });
                const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                if (!(hit === e || e.contains(hit))) bad.push(id);
            }
            scrollTo(0, 0);
            return bad;
        });
        expect(hidden, 'covered controls').toEqual([]);
        if (viewport.width > 900) {       // the whole picture, key included, is on the first screen
            const b = await page.locator('#cw-key').boundingBox();
            expect(b.y + b.height).toBeLessThanOrEqual(viewport.height);
        }
    });
}
