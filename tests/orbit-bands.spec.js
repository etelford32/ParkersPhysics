/**
 * tests/orbit-bands.spec.js — browser gate for orbit-bands.html.
 *
 * The occupancy route is served the REAL counts of 2026-12-21 (the derived
 * fixture tests/orbit-bands.mjs checks); NOAA is either mocked with known
 * indices or refused.  Checks: the page names the conditions it used (live,
 * or "assumed" when NOAA is down — never a silent default), the ladder and
 * storm table fill from the kernel, picking a band moves the detail panel,
 * the charts draw, and — the negative control — a dead catalogue draws no
 * counts and says so.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const OCC = readFileSync(new URL('./fixtures/orbit-bands/occupancy-2026-12-21.json', import.meta.url), 'utf8');

async function open(page, { noaa = null, occ = 'real' } = {}) {
    await page.route('**/api/orbit-bands/occupancy', (r) => occ === 'real'
        ? r.fulfill({ status: 200, contentType: 'application/json', body: OCC })
        : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ freshness: 'expired', reasons: ['group_failed:active'], populations: [] }) }));
    await page.route('https://services.swpc.noaa.gov/**', (r) => {
        if (!noaa) return r.abort();
        const u = r.request().url();
        if (u.includes('f107_cm_flux')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ flux: noaa.f107 }]) });
        if (u.includes('planetary-k-index')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([['time_tag', 'Kp'], ['2026-12-21 00:00:00', String(noaa.kp)]]) });
        return r.abort();
    });
    await page.goto('/orbit-bands.html');
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.waitForFunction(() => window.__orbitBands?.state.ready, null, { timeout: 30000 });
}

/** Share of a canvas's pixels that are not transparent. */
const inked = (page, id) => page.evaluate((id) => {
    const c = document.getElementById(id); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n / (c.width * c.height);
}, id);

test('live NOAA indices drive the ladder; the real catalogue fills the counts', async ({ page }) => {
    await open(page, { noaa: { f107: 180, kp: 3 } });
    await expect(page.locator('#ob-feed')).toContainText('F10.7 180');
    await expect(page.locator('#ob-feed')).not.toContainText('assumed');
    await expect(page.locator('tr.ob-row')).toHaveCount(8);
    await expect(page.locator('tr.ob-row[data-band="constellation"]')).toContainText('11,102');
    await expect(page.locator('tr.ob-row[data-band="entry"]')).toContainText('under one orbit');
    await expect(page.locator('#ob-storm-body tr')).toHaveCount(8);
    await expect(page.locator('#ob-storm-head th')).toHaveCount(4);
    expect(await inked(page, 'ob-life-canvas')).toBeGreaterThan(0.2);
    expect(await inked(page, 'ob-occ-canvas')).toBeGreaterThan(0.2);
    // Picking a band moves the detail panel.
    await page.locator('tr.ob-row[data-band="sso"]').click();
    await expect(page.locator('#ob-detail h3')).toContainText('Sun-synchronous');
    await expect(page.locator('#ob-detail')).toContainText('1,020 active satellites live here');
});

test('changing the spacecraft changes the lifetime; NOAA down says "assumed"', async ({ page }) => {
    await open(page);
    await expect(page.locator('#ob-feed')).toContainText('assumed');
    const cell = page.locator('tr.ob-row[data-band="station"] .ob-life');
    const before = await cell.textContent();
    await page.selectOption('#ob-ballistic', '200');
    await expect(cell).not.toHaveText(before);
});

test('a dead catalogue draws no counts and says so (negative control)', async ({ page }) => {
    await open(page, { occ: 'dead' });
    await expect(page.locator('#ob-occ-feed')).toContainText('did not answer');
    await expect(page.locator('tr.ob-row[data-band="constellation"]')).not.toContainText('11,102');
    // The physics still renders — only the counts are missing.
    await expect(page.locator('tr.ob-row')).toHaveCount(8);
});
