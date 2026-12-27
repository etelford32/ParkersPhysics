/**
 * earth-start-view.spec.js — how EarthView opens (owner layout, 2026-12-27).
 *
 * Folded panels in a column at the left, EarthView's one menu at its head,
 * transparent cells; the timeline folded to a clock at the upper
 * right; a planet with only cloud, air and lights on it.
 *
 * Controls: a page seeded with the OLD layout's saved positions must open the
 * same way; opening every panel at once must not push any off the stage; a
 * dragged panel must not jump by the height of the page's header (it did:
 * the stored spot was in viewport pixels and written as #app pixels).
 * Chrome geometry only — no live network needed.
 */
import { test, expect } from '@playwright/test';

const COLUMN = ['layer-panel', 'storm-watch-panel', 'info-panel', 'wx-panel'];
const face = (id) => `#${id}`;

async function open(page, vp = { width: 1440, height: 900 }) {
    await page.setViewportSize(vp);
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__evDock && window.__evMenu && document.querySelector('#ev-verdict-card')
        && document.getElementById('storm-watch-panel'), null, { timeout: 90_000 });
    await expect.poll(() => page.locator('.ev-docked').count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(4);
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
    await expect(page.locator('#layer-panel h3')).toHaveText('EarthView');
    await expect(page.locator('#layer-panel .evm-status')).not.toHaveText('Live', { timeout: 60_000 });
    expect(await page.locator('#layer-panel .panel-body').evaluate((e) => e.offsetHeight)).toBeLessThan(2);

    // Transparent cells.
    const alpha = await page.evaluate(() => ['layer-panel', 'info-panel', 'wx-panel'].map((id) => {
        const m = getComputedStyle(document.getElementById(id)).backgroundColor.match(/[\d.]+/g).map(Number);
        return m.length < 4 ? 1 : m[3];
    }));
    for (const a of alpha) expect(a).toBeLessThanOrEqual(0.5);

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

test('everything open at once still fits, and the two looks switch the layers', async ({ page }) => {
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
    await page.locator('[data-minimize-btn="info-panel"]').click();
    await page.locator('[data-minimize-btn="wx-panel"]').click();
    await expect.poll(async () => { try { expectStacked(await rects(page), app); return 'fits'; } catch (e) { return e.message.split('\n')[0]; } }, { timeout: 30_000 }).toBe('fits');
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

    const head = await page.locator('#layer-panel .panel-header h3').boundingBox();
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
    // The column closes up behind it.
    await expect.poll(async () => (await rects(page))[1].y - app.y, { timeout: 20_000 }).toBeLessThan(60);
});
