// tests/flux-rope-record.spec.js — the "Are these odds right?" panel on
// flux-rope-live.html: it draws /api/flux-rope/odds-skill through
// js/flux-rope-page-odds.js recordTable() and computes nothing.
//   · a served record ⇒ three rows whose numbers ARE the route's
//   · NEGATIVE CONTROL: the route down ⇒ the panel says it could not be
//     read, and shows no table (never an empty or zero-filled one)
//
//   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
//     npx playwright test tests/flux-rope-record.spec.js

import { test, expect } from '@playwright/test';

const hit = (n, events, brier, brierClim, verdict) => ({ n, events, baseRate: n ? events / n : null, brier, brierClim,
    bss: brierClim ? 1 - brier / brierClim : null, verdict, bins: [] });
const model = (locked, h, trivial = 0) => ({ locked, resolved: h.n, pending: locked - h.n, trivial,
    firstIssueDay: '2026-12-26', lastIssueDay: '2027-02-10', hit: h, geo: hit(0, 0, null, null, 'none-resolved') });
const RECORD = {
    freshness: 'fresh',
    data: {
        updated: new Date().toISOString(), age_h: 2, schedule: 'daily 06:50 UT', lookback_days: 180,
        horizon_h: 72, resolve_after_days: 10.5, min_scored: 30,
        latest: {},
        score: {
            models: {
                catalogued: model(40, hit(31, 9, 0.1512, 0.2060, 'ahead-of-base-rate'), 4),
                predicted: model(46, hit(35, 3, 0.0931, 0.0784, 'behind-base-rate')),
                blended: model(40, hit(12, 4, 0.2011, 0.2222, 'too-few')),
            },
            paired: { n: 12, brierCataloguedAlone: 0.2301, brierBlended: 0.2011, verdict: 'too-few' },
        },
        width_shadow: { model: 'flux-rope-v1-width', as_of: null, comparison: null },
    },
};

async function open(page, record) {
    await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
    await page.route('**/api/noaa/**', (r) => r.abort());
    await page.route('**/api/cme/**', (r) => r.abort());
    await page.route('**/api/donki/**', (r) => r.abort());
    await page.route('**/api/flux-rope/odds-skill**', (r) => (record
        ? r.fulfill({ contentType: 'application/json', body: JSON.stringify(record) })
        : r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not_configured"}' })));
    await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#frl-record-panel')).not.toHaveAttribute('data-state', 'pending', { timeout: 120_000 });
}

test.describe('solar flux rope simulator: the scored record of its own odds', () => {
    test.setTimeout(180_000);

    test('a served record is drawn as it was served', async ({ page }) => {
        await open(page, RECORD);
        const rows = page.locator('#frl-record table.frl-rec tbody tr');
        await expect(rows).toHaveCount(3);
        const cells = async (kind) => (await page.locator(`#frl-record tr[data-kind="${kind}"] td`).allTextContents()).map((s) => s.trim());
        expect(await cells('catalogued')).toEqual(['CMEs in flight', '40', '31', '9', '0.151', '0.206', 'ahead of the base rate']);
        expect(await cells('predicted')).toEqual(['Eruptions not yet seen', '46', '35', '3', '0.093', '0.078', 'behind the base rate']);
        expect(await cells('blended')).toEqual(['Headline (both)', '40', '12', '4', '0.201', '0.222', 'too few to judge']);
        await expect(page.locator('#frl-record-status')).toContainText('Enough days have resolved');
        await expect(page.locator('#frl-record-width')).toContainText('no arrival has been scored on both shapes yet');
        await expect(page.locator('#frl-record')).toContainText('4 days with nothing in flight are left out');
        await expect(page.locator('#frl-record-panel')).toHaveAttribute('data-state', 'fresh');
        // The headline still says the predicted half is unscored: one
        // behind-the-base-rate row is not a licence to drop the warning.
        await expect(page.locator('#frl-outlook-panel h2')).toContainText('not scored');
    });

    test('control: the route down ⇒ no table, and the panel says so', async ({ page }) => {
        await open(page, null);
        await expect(page.locator('#frl-record-panel')).toHaveAttribute('data-state', 'down');
        await expect(page.locator('#frl-record table')).toHaveCount(0);
        await expect(page.locator('#frl-record')).toContainText('could not be read');
    });
});
