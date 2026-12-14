// mercury.spec.js — browser gate for mercury.html
//   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy npx playwright test tests/mercury.spec.js
// The page fetches nothing on boot; the L1 button's two SWPC products are mocked.
import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 150_000 });
const NOISE = /supabase|Failed to load resource|ERR_|net::|favicon|GL Driver|GPU stall/i;

async function boot(page, query = '') {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text()); });
    await page.goto('/mercury.html' + query);
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.waitForFunction(() => window.__mercury && window.__mercury.map, null, { timeout: 90_000 });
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
    await expect(page.locator('#mc-ledger tr')).toHaveCount(13);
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
});
