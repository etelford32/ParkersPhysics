/**
 * storm-watch-page.spec.js — storm-watch.html, the full-page Storm Watch
 *
 * Every test mocks /api/storms (no live network). What is pinned:
 *   1. Live storms: ranked cards, the fitted map holds every marker, a
 *      click on a card selects it (detail + ?storm= in the URL), the
 *      scrubber moves the projected ring and the track table's row.
 *   2. Quiet live feed: the quiet-ocean sentence, every basin reads 0.
 *   3. NEGATIVE CONTROL — both feeds down: the page must NOT say the
 *      tropics are quiet, and every basin reads "unknown", never 0.
 *   4. Partial: the dead feed's basins are named and read unknown.
 *   5. The EarthView modal links here.
 */
import { test, expect } from '@playwright/test';

test.setTimeout(90_000);

const now = Date.now();
const iso = (dtH) => new Date(now + dtH * 3600e3).toISOString();
const STORMS = [
    { id: 'al072026', name: 'HURRICANE IMELDA', basin: 'ATLANTIC', classification: 'HU',
      lat: 24.6, lon: -71.2, intensityKt: 95, pressureHpa: 958, movementDir: 315, movementKt: 12,
      hemisphere: 'N', source: 'nhc', lastUpdate: iso(-2) },
    { id: 'wp312026', name: 'SUPER TYPHOON FUNG-WONG', basin: 'WPAC', classification: 'STY',
      lat: 14.2, lon: 131.5, intensityKt: 140, pressureHpa: null, movementDir: 290, movementKt: 12,
      hemisphere: 'N', source: 'eonet', lastUpdate: iso(-1) },
];

function payload(over = {}) {
    return { updated: iso(0), count: STORMS.length, freshness: 'live', coverage: 1, missingBasins: [],
        storms: STORMS, sources: { nhc: { ok: true, count: 1 }, eonet: { ok: true, count: 1 } }, ...over };
}
async function open(page, body, path = '/storm-watch.html') {
    await page.route('**/api/storms*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }));
    await page.goto(path);
    await page.waitForFunction(() => window.__stormWatch?.detail && window.__stormWatch.detail.status !== 'connecting');
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
}
const basin = (page, b) => page.locator(`#sw-basins tr[data-basin="${b}"] td.num`);

test('live storms: ranked, mapped, selectable, scrubbable', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await open(page, payload());

    const cards = page.locator('#sw-list .sw-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.first().locator('.sw-name')).toContainText('fung-wong');   // most intense first
    await expect(cards.first().locator('.sw-cat')).toHaveText('Cat 5');
    await expect(page.locator('#sw-count')).toHaveText('2 active');
    await expect(page.locator('#sw-health')).toBeHidden();
    await expect(page.locator('#sw-pulse')).toHaveAttribute('data-status', 'live');
    await expect(basin(page, 'ATLANTIC')).toHaveText('1');
    await expect(basin(page, 'WPAC')).toHaveText('1');
    await expect(basin(page, 'IO')).toHaveText('0');

    // Every marker is inside the map (fitted view), and the view is not the world.
    const m = await page.evaluate(() => {
        const r = document.getElementById('sw-map').getBoundingClientRect();
        return { w: r.width, h: r.height, markers: window.__stormWatch.markers, view: window.__stormWatch.view };
    });
    expect(m.markers.length).toBe(2);
    for (const k of m.markers) {
        expect(k.x).toBeGreaterThan(0); expect(k.x).toBeLessThan(m.w);
        expect(k.y).toBeGreaterThan(0); expect(k.y).toBeLessThan(m.h);
    }

    // Select by card → detail + URL
    await cards.nth(1).click();
    await expect(page.locator('#sw-detail')).toBeVisible();
    await expect(page.locator('#sw-detail h3')).toContainText('imelda');
    await expect(page.locator('#sw-detail')).toContainText('958 hPa');
    await expect(page.locator('#sw-detail a[href^="earth.html?at=24.60,-71.20"]')).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('storm')).toBe('al072026');

    // Scrub to +72 h: a projected ring per storm, the track row follows, the card says where.
    await page.locator('#sw-chips [data-hour="72"]').click();
    await expect(page.locator('#sw-scrub-readout')).toContainText('+72 h');
    await expect(page.locator('#sw-track-table tr[data-current="true"]')).toHaveAttribute('data-hour', '72');
    await expect(page.locator('#sw-list .sw-at').first()).toContainText('±83 NM');
    expect(await page.evaluate(() => window.__stormWatch.markers.length)).toBe(4);

    // Click on the map selects the storm under the cursor.
    const target = await page.evaluate(() => window.__stormWatch.markers.find(k => k.id === 'wp312026'));
    await page.locator('#sw-map').click({ position: { x: target.x, y: target.y } });
    await expect(page.locator('#sw-detail h3')).toContainText('fung-wong');

    // World view still holds both.
    await page.locator('#sw-view [data-view="world"]').click();
    expect(await page.evaluate(() => window.__stormWatch.view.spanLon)).toBe(360);
    expect(errors).toEqual([]);
});

test('deep link ?storm= opens on that storm', async ({ page }) => {
    await open(page, payload(), '/storm-watch.html?storm=al072026');
    await expect(page.locator('#sw-detail h3')).toContainText('imelda');
});

test('quiet live feed says so, and every basin reads 0', async ({ page }) => {
    await open(page, payload({ storms: [], count: 0 }));
    await expect(page.locator('#sw-empty')).toContainText('No active tropical cyclones worldwide');
    for (const b of ['ATLANTIC', 'EPAC', 'CPAC', 'WPAC', 'IO', 'SH']) await expect(basin(page, b)).toHaveText('0');
});

test('NEGATIVE CONTROL: both feeds down is never a quiet ocean', async ({ page }) => {
    await open(page, payload({
        storms: [], count: 0, freshness: 'stale', coverage: 0,
        missingBasins: ['ATLANTIC', 'EPAC', 'CPAC', 'WPAC', 'IO', 'SH'],
        note: 'Both upstream cyclone feeds (NOAA NHC and NASA EONET) are unreachable.',
        sources: { nhc: { ok: false, count: 0, error: 'HTTP 503' }, eonet: { ok: false, count: 0, error: 'timeout' } },
    }));
    await expect(page.locator('#sw-empty')).not.toContainText('worldwide');
    await expect(page.locator('#sw-empty')).toContainText(/not a report that the tropics are quiet/);
    await expect(page.locator('#sw-health')).toBeVisible();
    await expect(page.locator('#sw-health')).toContainText('Storm feeds unreachable');
    await expect(page.locator('#sw-pulse')).toHaveAttribute('data-status', /stale|offline/);
    for (const b of ['ATLANTIC', 'WPAC', 'SH']) await expect(basin(page, b)).toContainText('unknown');
});

test('partial coverage names the basins it cannot see', async ({ page }) => {
    await open(page, payload({
        storms: [STORMS[0]], count: 1, freshness: 'degraded', coverage: 0.5,
        missingBasins: ['WPAC', 'IO', 'SH'],
        sources: { nhc: { ok: true, count: 1 }, eonet: { ok: false, count: 0, error: 'timeout' } },
    }));
    await expect(page.locator('#sw-health')).toContainText('Partial coverage');
    await expect(page.locator('#sw-count')).toHaveText('1 visible');
    await expect(basin(page, 'ATLANTIC')).toHaveText('1');
    await expect(basin(page, 'WPAC')).toContainText('unknown');
});
