/**
 * earth-readable.spec.js — text over the globe is readable over ANY globe.
 *
 * The menu, the clock and the camera instrument have no plate (owner layout):
 * they turn down what is behind them (--ev-dim). The hardest thing that can be
 * behind them is pure white, brighter than any cloud the survey found, so the
 * canvas is painted white and every run of text on the stage is scored against the
 * real pixels behind it (tests/helpers/contrast.mjs).
 *
 * The shade must be an ordinary background: Firefox can accept a backdrop-filter,
 * report it as supported and draw nothing (the owner met it, 2026-12-31). So every
 * backdrop-filter is switched off here, and the spec also runs as `firefox-earth`.
 *
 * CONTROL: with the turning-down switched off the same text must FAIL — the page
 * looked fine over black sky for as long as nobody zoomed into cloud.
 */
import { test, expect } from '@playwright/test';
import { boot, decodePng, plantSpaceWeather } from './helpers/earthview-harness.mjs';
import { listStill, listText, photographWithoutText, score } from './helpers/contrast.mjs';

test.describe.configure({ mode: 'parallel' });
test.setTimeout(240_000);
const MIN = 4.5;

async function measure(page) {
    const at = (R) => JSON.stringify(R.map((r) => [r.id, r.box.map(Math.round)]));
    for (let k = 0; ; k++) {
        const runs = await listStill(page, '#app');
        const shown = decodePng(await page.screenshot({ animations: 'disabled', timeout: 120_000 }));
        const bare = decodePng(await photographWithoutText(page));
        // The camera instrument steps aside for an open menu up to half a second late: pictures of a moving page prove nothing.
        if (at(await listText(page, '#app')) !== at(runs) && k < 8) continue;
        const scale = bare.width / page.viewportSize().width;
        return runs.map((r) => ({ ...r, c: score(r, bare, scale, shown) }));
    }
}
const failing = (R) => R.filter((r) => r.c < MIN).map((r) => `${r.c.toFixed(2)} #${r.id} .${r.cls} "${r.text}"`);

async function open(page, vp, theme) {
    await page.setViewportSize(vp);
    await page.addInitScript((t) => localStorage.setItem('pp.theme', t), theme);
    await boot(page, '?volumetric=0', { clouds: false, quietSw: true });
    await page.waitForFunction(() => window.__evMenu && document.querySelector('#ev-verdict-card'), null, { timeout: 90_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.addStyleTag({ content: '#c { filter: brightness(0) invert(1); }' });      // a white planet and a white sky
    await page.addStyleTag({ content: '*, *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }' });
    // A bad day: the severity colours the panels print, not only the quiet ones.
    await plantSpaceWeather(page, { dst: -300, bz: -25, xray: 0.9, kp: 8 });
}

for (const theme of ['light', 'dark']) {
    test(`desktop, ${theme}: every label on every tab, over white`, async ({ page }) => {
        await open(page, { width: 1440, height: 900 }, theme);
        const folded = await measure(page);
        expect(folded.length, 'the menu line, the clock, the instrument').toBeGreaterThan(12);
        expect(failing(folded)).toEqual([]);
        await page.locator('[data-minimize-btn="layer-panel"]').click();
        await expect.poll(() => page.locator('#layer-panel > .panel-body').evaluate((e) => (+getComputedStyle(e).opacity === 1 ? e.offsetHeight : 0)), { timeout: 30_000 }).toBeGreaterThan(300);
        for (const t of ['forecast', 'map', 'storms', 'space', 'data']) {
            await page.evaluate((t) => window.__evMenu.showTab(t), t);
            const R = await measure(page);
            expect(R.length, t).toBeGreaterThan(20);
            expect(failing(R), t).toEqual([]);
        }
        // Control: the same page, not turned down.
        await page.evaluate(() => { document.documentElement.style.setProperty('--ev-dim', '1'); window.__evMenu.showTab('map'); });
        const off = await measure(page);
        expect(failing(off).length / off.length, 'control: without the shade most of it is lost').toBeGreaterThan(0.5);
    });

    test(`phone, ${theme}: the clock, the verdict line and every sheet`, async ({ page }) => {
        await open(page, { width: 390, height: 844 }, theme);
        expect(failing(await measure(page))).toEqual([]);
        for (const t of ['forecast', 'map', 'storms', 'space', 'data']) {
            await page.evaluate((t) => document.querySelector(`#mobile-toolbar [data-tab="${t}"]`).click(), t);
            await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('layer-panel').getBoundingClientRect().bottom - document.getElementById('mobile-toolbar').getBoundingClientRect().top)), { timeout: 30_000 }).toBeLessThan(2);
            expect(failing(await measure(page)), t).toEqual([]);
        }
    });
}

test('the cookie notice: all three buttons can be read on a light EarthView', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('pp.theme', 'light'));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    const banner = page.locator('.pp-consent-banner');
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(600);
    const read = async () => {
        const runs = await listText(page, '.pp-consent-banner .pp-consent-btn'), img = decodePng(await photographWithoutText(page));
        return runs.map((r) => score(r, img));
    };
    const R = await read();
    expect(R.length).toBe(3);
    for (const c of R) expect(c).toBeGreaterThanOrEqual(MIN);
    // Control: the colours as they were, with no fallback behind a palette this page does not load.
    await page.addStyleTag({ content: 'html.theme-light .pp-consent-banner .pp-consent-btn { background: var(--pl-btn) !important; }' });
    expect(Math.min(...await read())).toBeLessThan(1.5);
});
