import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const path = '/blog-physics-you-can-check.html';
const study = JSON.parse(readFileSync(new URL(
    '../scripts/precip_skill_spike/bakeoff-2026-12-21.json', import.meta.url
), 'utf8'));

test.beforeEach(async ({ page, baseURL }) => {
    // The article, charts and menus need only local files.
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === new URL(baseURL).origin && !url.pathname.startsWith('/api/')
            ? route.continue() : route.abort();
    });
    await page.addInitScript(() => localStorage.setItem('pp_consent_v1', JSON.stringify({
        version: 1, strict: true, functional: false, analytics: false, ts: Date.now(),
    })));
});

test('Field Notes and Research link to the same post with the right active menu item', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/research.html');
    await expect(page.locator('a.sim-card[href="blog-physics-you-can-check.html"]')).toHaveCount(1);
    await page.goto('/blog.html');
    await page.locator(`a.fn-card[href="${path}"]`).click();
    await expect(page.locator('article h1')).toHaveText('Physics you can check.');
    await page.locator('[aria-controls="navdrop-research"]').hover();
    await expect(page.locator(`#navdrop-research a.active[href="${path}"]`)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('a[href="#cast-replay"]').click();
    await expect(page.locator('#cast-replay pre').first()).toBeVisible();
});

test('ocean controls and all 13 paired scores match the December 21 comparison', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path + '?theme=light');
    const ocean = page.locator('#ocean-profile');
    for (const mode of ['deep', 'shallow', 'both']) {
        await ocean.locator(`button[data-depth="${mode}"]`).click();
        await expect(ocean.locator('button[aria-pressed="true"]')).toHaveAttribute('data-depth', mode);
        for (const trace of ['shallow', 'deep']) {
            await expect(ocean.locator(`.pp-small .pp-trace-${trace}`).first())
                .toHaveCSS('opacity', mode === trace || mode === 'both' ? '1' : '0');
        }
    }
    const slider = page.locator('#pp-lead');
    await expect(slider).toHaveAttribute('max', '13');
    for (const { lead_day, E, G } of study.daily) {
        await slider.fill(String(lead_day));
        await expect(page.locator('#pp-day')).toHaveText(String(lead_day));
        await expect(page.locator('#pp-e')).toHaveText('ECMWF ' + E.bss_wet_zoned.toFixed(4));
        await expect(page.locator('#pp-g')).toHaveText('GEFS ' + G.bss_wet_zoned.toFixed(4));
        await expect(page.locator('#pp-diff')).toHaveText('Gap +' + E.minus_G_zoned.toFixed(4));
        const interval = E.minus_G_zoned_ci95.map(v => v.toFixed(4)).join(' to ');
        await expect(page.locator('#pp-int')).toHaveText('95% interval ' + interval);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the post remains readable on a narrow screen without scripts', async ({ browser, baseURL }) => {
    const page = await browser.newPage({
        baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 650 },
    });
    try {
        await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin
            ? route.continue() : route.abort());
        await page.goto(path);
        await expect(page.locator('article figure')).toHaveCount(3);
        await expect(page.locator('.pp-controls')).toBeHidden();
        await expect(page.locator('#pp-lead')).toBeHidden();
        await page.locator('#rain-skill summary').click();
        await expect(page.locator('#rain-skill tbody tr')).toHaveCount(13);
        await expect(page.locator('#rain-skill tbody tr').last()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    } finally {
        await page.close();
    }
});
