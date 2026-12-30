/**
 * storm-watch-earthview.spec.js — the EarthView Storm Watch panel shows
 * EVERY storm, is usable EARLY, and its phone sheet is fully reachable.
 *
 * Companions: storm-watch-visibility.spec.js (where the panel homes on
 * desktop) and storm-watch-robustness.spec.js (what it says about the feed).
 * This file pins the three 2026-11-30 fixes, each measured before fixing:
 *
 *  1. ALL STORMS. `maxStorms` defaulted to 5 and earth.html never passed
 *     one, so with 8 storms the header read "· 8 active" over 5 cards.
 *  2. EARLY. The panel and the phone dock (every dock button, the sheet ✕,
 *     the backdrop) were wired ~10,800 lines into the page module, after
 *     a top-level `await` on IndexedDB and the WebGL setup: on a 390x844
 *     phone the panel appeared ~10 s after DOMContentLoaded and the 🌀
 *     button did nothing until then. Both now sit right after the storm
 *     feed. The test is STRUCTURAL, not a stopwatch: the module first
 *     yields at that `await`, and a MutationObserver callback runs then —
 *     at which point the panel must already exist and a dock tap must open
 *     it, while `window.flyToLatLon` (assigned near the end of the module)
 *     is still undefined. On the old ordering the panel did not exist yet.
 *  3. THE SHEET ENDS AT THE TOOLBAR. The panel mounts on <body>, so a fixed
 *     `bottom: 56px` counted from the first viewport while the toolbar sits
 *     at the bottom of #app; the sheet ran ~100 px behind the toolbar and
 *     the end of the list was unreachable. earth.html now publishes
 *     --ev-sheet-bottom from the toolbar's measured top.
 *
 * /api/storms is mocked — no live network.
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);

const PANEL = '#storm-watch-panel';
const now = Date.now();
const mk = (i, kt, lat, lon, basin) => ({
    id: `t${i}`, name: `STORM ${String.fromCharCode(65 + i)}`, basin,
    classification: kt >= 64 ? 'HU' : 'TS', lat, lon, intensityKt: kt,
    pressureHpa: 980, movementDir: 300, movementKt: 10,
    hemisphere: lat >= 0 ? 'N' : 'S', source: 'nhc',
    lastUpdate: new Date(now - 3600e3).toISOString(),
});
const STORMS = [
    mk(0, 140, 15, -60, 'ATLANTIC'), mk(1, 120, 18, -110, 'EPAC'),
    mk(2, 100, 20, 135, 'WPAC'),     mk(3, 90, -15, 60, 'SH'),
    mk(4, 80, 12, 88, 'IO'),          mk(5, 60, 25, -75, 'ATLANTIC'),
    mk(6, 45, 10, -150, 'CPAC'),      mk(7, 35, 16, 145, 'WPAC'),
];

async function mockStorms(page) {
    await page.route('**/api/storms*', r => r.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
            updated: new Date(now).toISOString(), count: STORMS.length,
            freshness: 'live', coverage: 1, missingBasins: [], storms: STORMS,
            sources: { nhc: { ok: true, count: 4 }, eonet: { ok: true, count: 4 } },
        }),
    }));
}

test('desktop: every storm gets a card, ranked', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockStorms(page);
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(`${PANEL} .sw-card`)).toHaveCount(STORMS.length, { timeout: 90_000 });
    await expect(page.locator('#storm-watch-panel-count')).toContainText(`${STORMS.length} active`);
    // 140 kt out there: the tab says so before anyone opens it.
    await expect(page.locator('#evm-tab-storms')).toHaveAttribute('data-dot', 'danger');
    const names = await page.locator(`${PANEL} .sw-name`).allTextContents();
    expect(names[0]).toContain('storm a');                     // 140 kt first
    expect(names[names.length - 1]).toContain('storm h');      // 35 kt last
});

test('phone: the panel and the dock work before the module finishes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockStorms(page);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
        window.__swEarly = null;
        const mo = new MutationObserver(() => {
            const el = document.getElementById('storm-watch-panel');
            if (!el || window.__swEarly) return;
            const btn = document.querySelector('#mobile-toolbar [data-tab="storms"]');
            btn?.click();
            window.__swEarly = {
                flyReady: typeof window.flyToLatLon === 'function',
                opened: document.getElementById('layer-panel').classList.contains('panel-open') && !document.getElementById('evm-pane-storms').hidden,
            };
            btn?.click();                                          // toggle back
            mo.disconnect();
        });
        mo.observe(document, { childList: true, subtree: true });
    });
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__swEarly, null, { timeout: 90_000 });
    const early = await page.evaluate(() => window.__swEarly);
    // The panel existed while the late part of the module had not run yet…
    expect(early.flyReady).toBe(false);
    // …and the dock button already opened it.
    expect(early.opened).toBe(true);
    // Nothing the early mount touches may hit the temporal dead zone.
    await page.waitForFunction(() => typeof window.flyToLatLon === 'function', null, { timeout: 120_000 });
    expect(errors.filter(m => /before initialization|flyToLatLon/.test(m))).toEqual([]);
});

test('phone: the sheet ends at the toolbar, every card reachable, ✕ in its own place', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockStorms(page);
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(`${PANEL} .sw-card`)).toHaveCount(STORMS.length, { timeout: 90_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    await page.evaluate(() => document.querySelector('#mobile-toolbar [data-tab="storms"]').click());
    await expect(page.locator('#layer-panel')).toHaveClass(/panel-open/);
    await expect(page.locator(PANEL)).toBeVisible();
    // Wait for the slide to come to REST. It is a CSS transform transition
    // and on a software rasteriser still booting WebGL its frames arrive
    // seconds apart — a fixed sleep measured the box mid-slide, 456 px low.
    // The resting edge is the claim: on the toolbar's top edge.
    await expect.poll(() => page.evaluate(() => {
        const r = document.getElementById('layer-panel').getBoundingClientRect();
        const t = document.getElementById('mobile-toolbar').getBoundingClientRect();
        return Math.round(Math.abs(r.bottom - t.top));
    }), { timeout: 60_000 }).toBeLessThanOrEqual(1);

    const g = await page.evaluate(() => {
        const el = document.getElementById('layer-panel');
        const r = el.getBoundingClientRect();
        const t = document.getElementById('mobile-toolbar').getBoundingClientRect();
        const x = el.querySelector('.panel-close').getBoundingClientRect();
        const m = el.querySelector('.evm-status').getBoundingClientRect();
        el.querySelector('.panel-body').scrollTop = 1e6;
        const last = [...el.querySelectorAll('.sw-card')].pop().getBoundingClientRect();
        return { bottom: r.bottom, top: r.top, tbTop: t.top, x, m, lastBottom: last.bottom };
    });
    // The sheet's bottom edge sits ON the toolbar's top edge (not behind it).
    expect(Math.abs(g.bottom - g.tbTop)).toBeLessThanOrEqual(1);
    // Scrolled to the end, the last storm is above the toolbar.
    expect(g.lastBottom).toBeLessThanOrEqual(g.tbTop);
    // ✕ stands clear of the header's own line.
    const overlap = Math.min(g.x.right, g.m.right) - Math.max(g.x.left, g.m.left);
    expect(overlap).toBeLessThanOrEqual(0);

    // ✕ closes it.
    await page.locator('#layer-panel .panel-close').click();
    await expect(page.locator('#layer-panel')).not.toHaveClass(/panel-open/);
});
