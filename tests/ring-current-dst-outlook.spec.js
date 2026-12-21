import { test, expect } from '@playwright/test';
import { loadArchive } from '../scripts/bz-hindcast.mjs';

/**
 * ring-current-dst-outlook.spec.js — the 1–7 day Dst outlook panel on ring-current.html.
 *
 * /api/ring-current/dst-hourly is served from the REAL archive's last 30 days
 * (data/bz/l1-dst-archive.json.gz), so the panel draws on real Dst. Checks:
 *   1. the panel renders: last observed, three lead tiles with bands, the
 *      storm-chance tile, a six-row skill table, and a chart with ink in it;
 *   2. the CME-driven track is drawn only when js/ring-current-outlook.js
 *      publishes one (its key hidden before, shown after the event);
 *   3. NEGATIVE CONTROL: the history route 503 → no forecast is drawn and
 *      the panel says why.
 */

const { archive } = loadArchive();
// The archive's real hourly values, re-stamped so the last one is the hour before now
// (the panel refuses a forecast anchored more than a day ago).
const raw = archive.dst.slice(-30 * 24);
const shift = Math.floor(Date.now() / 3600e3) * 3600e3 - 3600e3 - raw.at(-1)[0];
const tail = raw.map(([t, v]) => [new Date(t + shift).toISOString().slice(0, 13), v]);
const fresh = { freshness: 'fresh', age_min: 30, data: { updated: tail.at(-1)[0], days: 30, hours: tail } };
const old = { freshness: 'stale', data: { hours: raw.map(([t, v]) => [new Date(t).toISOString().slice(0, 13), v]) } };

async function open(page, route) {
    // No CME catalogue: the flux-rope panel must idle, so any CME track on the chart is the test's own.
    await page.route('**/api/donki/**', (r) => r.fulfill({ status: 503, body: 'down' }));
    await page.route('**/api/ring-current/dst-hourly**', route);
    await page.goto('/ring-current.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.__rcDstOutlook, null, { timeout: 30_000 });
    await page.locator('#rc-dst-outlook').scrollIntoViewIfNeeded();
}

test('the outlook renders on real archive Dst and draws a CME track only when one is published', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fresh) }));
    const panel = page.locator('#rc-dst-outlook .rdo-panel');
    await expect(panel).toHaveAttribute('data-state', 'ok');
    await expect(panel.locator('.rdo-stat[data-lead]')).toHaveCount(3);
    await expect(panel.locator('.rdo-skill tbody tr')).toHaveCount(6);
    await expect(panel.locator('.rdo-stat').first()).toContainText(`${Math.round(archive.dst.at(-1)[1])} nT`);

    const ink = await page.evaluate(() => {
        const c = document.querySelector('#rc-dst-outlook canvas');
        const g = c.getContext('2d'), { data } = g.getImageData(0, 0, c.width, c.height);
        let blue = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && data[i + 2] > 200 && data[i] < 140) blue++;
        return blue;
    });
    expect(ink).toBeGreaterThan(50); // the median line is drawn

    await expect(panel.locator('.rdo-cme-key')).toBeHidden();
    const violet = () => page.evaluate(() => {
        const c = document.querySelector('#rc-dst-outlook canvas');
        const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] < 170 && data[i + 2] > 200 && data[i + 3] > 200) n++;
        return n;
    });
    const before = await violet();
    await page.evaluate(() => {
        const st = window.__rcDstOutlook, a = st.fc.anchorMs;
        const track = Array.from({ length: 96 }, (_, i) => ({ t: a + i * 3600e3, dst: -20 - 60 * Math.sin(Math.PI * i / 96) }));
        window.__rcCmeDstTrack = { track, launchMs: a - 86400e3 };
        window.dispatchEvent(new CustomEvent('rc-cme-dst-track', { detail: window.__rcCmeDstTrack }));
    });
    await expect(panel.locator('.rdo-cme-key')).toBeVisible();
    expect(await violet()).toBeGreaterThan(before + 50);
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: a dead history feed draws no forecast and says so', async ({ page }) => {
    await open(page, (r) => r.fulfill({ status: 503, body: 'down' }));
    const panel = page.locator('#rc-dst-outlook .rdo-panel');
    await expect(panel).toHaveAttribute('data-state', 'down');
    await expect(panel).toContainText('history feed is down');
    await expect(panel.locator('canvas')).toHaveCount(0);
});

test('NEGATIVE CONTROL: history whose newest hour is weeks old draws no forecast', async ({ page }) => {
    await open(page, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(old) }));
    const panel = page.locator('#rc-dst-outlook .rdo-panel');
    await expect(panel).toHaveAttribute('data-state', 'down');
    await expect(panel).toContainText('h old');
    await expect(panel.locator('canvas')).toHaveCount(0);
});
