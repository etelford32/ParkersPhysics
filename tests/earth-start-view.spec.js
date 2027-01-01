/**
 * earth-start-view.spec.js — how EarthView opens (owner layout, 2026-12-27).
 *
 * One menu, folded to a line at the left, transparent; the timeline folded to
 * a clock at the upper right; a planet with only cloud, air and lights on it,
 * the day–night line across it, and nothing of the stage below the fold.
 *
 * Controls: a page seeded with an OLD layout's saved positions must open the
 * same way; the open menu must stay on the stage on every tab; the
 * dragged menu must not jump by the height of the page's header (it did:
 * the stored spot was in viewport pixels and written as #app pixels).
 * Chrome geometry only — no live network needed.
 */
import { test, expect } from '@playwright/test';

const COLUMN = ['layer-panel'], TABS = ['forecast', 'map', 'storms', 'space', 'data'];
const face = (id) => `#${id}`;

async function open(page, vp = { width: 1440, height: 900 }) {
    await page.setViewportSize(vp);
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__evDock && window.__evMenu && document.querySelector('#ev-verdict-card')
        && document.getElementById('storm-watch-panel'), null, { timeout: 90_000 });
    await expect.poll(() => page.locator('.ev-docked').count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
}
const rects = (page) => page.evaluate((sel) => sel.map((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { s, x: r.left, y: r.top, r: r.right, b: r.bottom, h: r.height };
}), COLUMN.map(face));
const stage = (page) => page.evaluate(() => { const r = document.getElementById('app').getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; });

function expectStacked(R, app) {
    for (let k = 0; k < R.length; k++) {
        expect(R[k].x - app.x, `${R[k].s} at the left`).toBeLessThan(24);
        expect(R[k].b, `${R[k].s} inside the stage`).toBeLessThanOrEqual(app.b);
        if (k) expect(R[k].y, `${R[k].s} below ${R[k - 1].s}`).toBeGreaterThanOrEqual(R[k - 1].b);
    }
}

test('opens folded: one menu at the head of the left column, a clock at the upper right', async ({ page }) => {
    await open(page);
    const app = await stage(page), R = await rects(page);
    expectStacked(R, app);
    for (const r of R) expect(r.h, `${r.s} is folded`).toBeLessThan(60);
    // One menu, one line: its name and the verdict.
    await expect(page.locator('#layer-panel > .panel-header h3')).toHaveText('EarthView');
    await expect(page.locator('#layer-panel .evm-status')).not.toHaveText('Live', { timeout: 60_000 });
    expect(await page.locator('#layer-panel > .panel-body').evaluate((e) => e.offsetHeight)).toBeLessThan(2);

    // Clear cells: nothing to see over black sky. The shade is pure black and lets the globe through.
    const cells = await page.evaluate(() => ['layer-panel', 'time-controls'].map((id) => {
        const st = getComputedStyle(document.getElementById(id));
        return { rgba: st.backgroundColor.match(/[\d.]+/g).map(Number), image: st.backgroundImage };
    }));
    for (const { rgba: [r, g, b, a], image } of cells) {
        expect([r, g, b, image]).toEqual([0, 0, 0, 'none']);
        expect(a).toBeLessThanOrEqual(0.8);
    }
    // The whole stage is on the first screen (32 px of it used to lie under the fold).
    expect(app.b).toBeLessThanOrEqual(900);
    expect(app.b).toBeGreaterThan(890);

    // The timeline: date and time, nothing else.
    const bar = await page.locator('#time-controls').boundingBox();
    expect(app.r - (bar.x + bar.width)).toBeLessThan(24);
    expect(bar.y - app.y).toBeLessThan(24);
    expect(bar.height).toBeLessThan(60);
    expect(bar.width).toBeLessThan(320);
    await expect(page.locator('#time-controls .tc-time')).toBeVisible();
    for (const s of ['#tc-strip', '#tc-slider']) if (await page.locator(s).count()) await expect(page.locator(s)).toBeHidden();

    // A planet, not a map: what is on and what is not.
    const on = await page.evaluate(() => Object.fromEntries(['lyr-clouds', 'lyr-atm', 'lyr-lights', 'lyr-rotate', 'lyr-wind', 'lyr-isobars', 'lyr-cities', 'lyr-obs-sst', 'lyr-weather']
        .map((id) => [id, document.getElementById(id).checked])));
    expect(on).toEqual({ 'lyr-clouds': true, 'lyr-atm': true, 'lyr-lights': true, 'lyr-rotate': true,
        'lyr-wind': false, 'lyr-isobars': false, 'lyr-cities': false, 'lyr-obs-sst': false, 'lyr-weather': false });
});

test('every tab fits the stage beside the open timeline, and the two looks switch the layers', async ({ page }) => {
    await open(page);
    const app = await stage(page);
    await page.locator('[data-minimize-btn="layer-panel"]').click();
    await page.locator('#evm-tab-map').click();
    const look = (name) => page.locator(`#ev-look [data-look="${name}"]`);
    await expect(look('space')).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 });
    await expect(async () => {
        await look('weather').click();
        await expect(look('weather')).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    expect(await page.evaluate(() => ['lyr-wind', 'lyr-isobars', 'lyr-cities'].every((i) => document.getElementById(i).checked))).toBe(true);
    await look('space').click();
    await expect(look('space')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => ['lyr-wind', 'lyr-isobars', 'lyr-cities'].some((i) => document.getElementById(i).checked))).toBe(false);

    await page.locator('#tc-toggle').click();
    await expect(page.locator('#tc-toggle')).toHaveAttribute('aria-expanded', 'true');
    for (const t of TABS) {
        await page.locator(`#evm-tab-${t}`).click();
        await expect(page.locator(`#evm-pane-${t}`)).toBeVisible();
        await expect.poll(async () => { try { expectStacked(await rects(page), app); return 'fits'; } catch (e) { return e.message.split('\n')[0]; } }, { timeout: 30_000, message: t }).toBe('fits');
        await expect(page.locator('#evm-tabs'), `the tabs stay in reach on ${t}`).toBeInViewport();
    }
    // The open timeline stays clear of the column.
    const bar = await page.locator('#time-controls').boundingBox();
    for (const r of await rects(page)) expect(bar.x >= r.r || bar.y >= r.b || r.y >= bar.y + bar.height, r.s).toBe(true);
});

test('a layout saved before 2026-12-27 opens the new way; a panel dragged now lands under the pointer', async ({ page }) => {
    await page.addInitScript(() => {
        if (localStorage.getItem('ev-layout')) return;
        localStorage.setItem('earth-panel-pos-layer-panel', JSON.stringify({ left: 900, top: 300 }));
        localStorage.setItem('earth-panel-min-layer-panel', '0');
        localStorage.setItem('ev_verdict_collapsed', '0');
    });
    await open(page);
    const app = await stage(page);
    expectStacked(await rects(page), app);

    const head = await page.locator('#layer-panel > .panel-header h3').boundingBox();
    const before = await page.locator('#layer-panel').boundingBox();
    await page.mouse.move(head.x + 10, head.y + 8);
    await page.mouse.down();
    await page.mouse.move(head.x + 200, head.y + 90, { steps: 6 });
    await page.mouse.move(head.x + 410, head.y + 158, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => {
        const b = await page.locator('#layer-panel').boundingBox();
        return Math.hypot(b.x - before.x - 400, b.y - before.y - 150);
    }, { timeout: 20_000 }).toBeLessThan(6);
});

test('opens with the day–night line across the planet, from the reader\'s side', async ({ browser }) => {
    test.slow();
    // The point under the camera against the point under the Sun, on the page itself.
    for (const [tz, lon] of [['America/Denver', -105], ['Asia/Tokyo', 135]]) {
        const page = await (await browser.newContext({ timezoneId: tz, viewport: { width: 1280, height: 800 } })).newPage();
        await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__evOpening, null, { timeout: 90_000 });
        const g = { o: await page.evaluate(() => window.__evOpening) };
        const d = (a, b) => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180);
        expect(d(g.o.lon, g.o.sunLon), tz).toBeCloseTo(64, 3);
        const other = 2 * g.o.sunLon - g.o.lon;
        expect(d(g.o.lon, lon), `${tz}: the nearer side`).toBeLessThanOrEqual(d(other, lon) + 1e-9);
        await page.context().close();
    }
});
