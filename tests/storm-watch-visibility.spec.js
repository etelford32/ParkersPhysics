/**
 * storm-watch-visibility.spec.js — Storm Watch must be FINDABLE on EarthView.
 *
 * It was reported "not showing up at all" in 2026-08: a floating panel, mounted
 * fine, buried under the forecast card. Since 2026-12-30 it is the Storms tab of
 * the one menu, so nothing can cover it; what is left to go wrong is reaching it:
 *   1. desktop: the tab opens it, its header takes hits, and an old layout's
 *      saved position (it used to be dragged about) changes nothing;
 *   2. the search box finds it by a word nobody typed on the tab ("hurricane");
 *   3. phone: one press of the toolbar shows it, another closes it.
 * No live network needed — this is chrome geometry.
 */
import { test, expect } from '@playwright/test';

const PANEL = '#storm-watch-panel';
const open = async (page, vp) => {
    await page.setViewportSize(vp);
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__evMenu && document.getElementById('storm-watch-panel'), null, { timeout: 60_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
};
const hits = (page) => page.evaluate(() => {
    const h = document.querySelector('#storm-watch-panel .panel-header').getBoundingClientRect();
    return document.getElementById('storm-watch-panel').contains(document.elementFromPoint(h.left + 20, h.top + h.height / 2));
});

test('desktop: the Storms tab shows it, whatever an older layout saved', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('ev-layout', '3');
        localStorage.setItem('earth-panel-pos-storm-watch-panel', JSON.stringify({ left: 900, top: 400 }));
        localStorage.setItem('earth-panel-min-storm-watch-panel', '1');
    });
    await open(page, { width: 1440, height: 900 });
    await expect(page.locator(PANEL)).toBeHidden();                  // control: folded, nothing of it is up
    await page.locator('[data-minimize-btn="layer-panel"]').click();
    await page.locator('#evm-tab-storms').click();
    await expect(page.locator(PANEL)).toBeVisible();
    await expect.poll(() => hits(page), { timeout: 30_000 }).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('earth-panel-pos-storm-watch-panel'))).toBeNull();
    expect(await page.evaluate(() => document.getElementById('layer-panel').contains(document.getElementById('storm-watch-panel')))).toBe(true);
});

test('desktop: the search finds it by what it holds', async ({ page }) => {
    await open(page, { width: 1440, height: 900 });
    await page.locator('[data-minimize-btn="layer-panel"]').click();
    await page.locator('#layer-search').fill('hurricane');
    await page.locator('#evm-hits button', { hasText: 'Storm Watch' }).click();
    await expect(page.locator(PANEL)).toBeVisible();
});

test('phone: one press shows it full width, the same press closes it', async ({ page }) => {
    await open(page, { width: 390, height: 844 });
    const top = () => page.evaluate(() => Math.round(document.getElementById('layer-panel').getBoundingClientRect().top));
    const bar = await page.evaluate(() => Math.round(document.getElementById('mobile-toolbar').getBoundingClientRect().top));
    await expect.poll(top).toBeGreaterThanOrEqual(bar);              // control: shut
    await page.click('#mobile-toolbar [data-tab="storms"]');
    await expect(page.locator(PANEL)).toBeVisible();
    await expect.poll(async () => (await top()) < bar - 200, { timeout: 30_000 }).toBe(true);
    const box = await page.locator('#layer-panel').boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(388);
    await expect(page.locator('#mobile-toolbar [data-tab="storms"]')).toHaveClass(/active/);
    await page.click('#mobile-toolbar [data-tab="space"]');          // another tab turns the page, the sheet stays
    await expect(page.locator('#info-panel')).toBeVisible();
    await expect(page.locator('#layer-panel')).toHaveClass(/panel-open/);
    await page.click('#mobile-toolbar [data-tab="space"]');
    await expect(page.locator('#layer-panel')).not.toHaveClass(/panel-open/);
});
