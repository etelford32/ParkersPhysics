/**
 * tests/swpc-aurora-power.spec.js — js/swpc-feed.js hemispheric power in a
 * real browser (the feed earth.html, sun.html, solar-system.html and
 * space-weather.html all read).
 *
 * NOAA is mocked: the published file is the REAL SWPC file in
 * tests/fixtures/aurora/ (last row 11 GW N / 11 GW S). The feed must report
 * SWPC's own number, mark it 'swpc-published', and derive the display norm
 * from js/ovation-power.js. NEGATIVE CONTROL: with the published file (and
 * its mirror) down, the same run must fall back to the grid ESTIMATE and say
 * so — and must NOT come out ~20× high, as the old 0.025 scale did.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const HP_TEXT = readFileSync(new URL('./fixtures/aurora/hemi-power-2026-12-07.txt', import.meta.url), 'utf8');

// A synthetic OVATION grid whose integral is the REAL one at 14:50 UT
// (tests/fixtures/aurora/ovation-integral-2026-12-07.json) placed on single
// cells at lat ±0 so cos(lat) = 1.
const INTEG = JSON.parse(readFileSync(new URL('./fixtures/aurora/ovation-integral-2026-12-07.json', import.meta.url), 'utf8'));
function gridFor(sumN, sumS) {
    const coords = [];
    const per = 100;                        // probability per cell
    for (let i = 0; i < Math.round(sumN / per); i++) coords.push([i % 360, 0, per]);
    for (let i = 0; i < Math.round(sumS / per); i++) coords.push([i % 360, -0.0001, per]);
    return { 'Forecast Time': '2026-12-07T14:50:00Z', coordinates: coords };
}

async function mockNoaa(page, { hemiDown }) {
    await page.route(/services\.swpc\.noaa\.gov|\/api\/noaa\/passthrough|\/api\/donki\//, (route) => {
        const url = route.request().url();
        const isHemi = /aurora-nowcast-hemi-power\.txt|aurora-nowcast-hemi-power/.test(decodeURIComponent(url));
        if (isHemi) {
            return hemiDown
                ? route.fulfill({ status: 503, body: 'down' })
                : route.fulfill({ status: 200, contentType: 'text/plain', body: HP_TEXT });
        }
        if (/ovation_aurora_latest/.test(decodeURIComponent(url))) {
            return route.fulfill({ status: 200, contentType: 'application/json',
                body: JSON.stringify(gridFor(INTEG.sum_north, INTEG.sum_south)) });
        }
        return route.fulfill({ status: 404, body: '' });
    });
}

async function runFeed(page) {
    await page.goto('/privacy.html');
    return page.evaluate(async () => {
        const { SpaceWeatherFeed } = await import('/js/swpc-feed.js');
        const feed = new SpaceWeatherFeed({ tier: 0 });
        return await new Promise((resolve) => {
            const done = (e) => {
                const s = e.detail;
                if (s.aurora_power_source && s.aurora_power_source !== 'none') {
                    window.removeEventListener('swpc-update', done);
                    feed.stop?.();
                    resolve({
                        north: s.aurora_power_north, south: s.aurora_power_south,
                        source: s.aurora_power_source, activity: s.aurora_activity,
                        norm: s.derived?.aurora_north_norm,
                    });
                }
            };
            window.addEventListener('swpc-update', done);
            feed.start();
        });
    });
}

test.describe('swpc-feed hemispheric power', () => {
    test.setTimeout(90_000);

    test('reports SWPC\'s PUBLISHED power and the kernel\'s display norm', async ({ page }) => {
        await mockNoaa(page, { hemiDown: false });
        const r = await runFeed(page);
        expect(r.source).toBe('swpc-published');
        expect(r.north).toBe(11);
        expect(r.south).toBe(11);
        expect(r.activity).toBe('moderate');
        // log 2→200 GW: 11 GW → ln(5.5)/ln(100)
        expect(r.norm).toBeCloseTo(Math.log(5.5) / Math.log(100), 6);
    });

    test('NEGATIVE CONTROL: file down → a flagged grid estimate, not 20× high', async ({ page }) => {
        await mockNoaa(page, { hemiDown: true });
        const r = await runFeed(page);
        expect(r.source).toBe('grid-estimate');
        expect(r.north).toBeGreaterThan(11 * 0.75);
        expect(r.north).toBeLessThan(11 * 1.25);   // the old scale gave ~175 GW here
    });
});
