// Storm-driven 72 h drag + along-track outlook on operations.html
// (js/operations/storm-drag-outlook.js over js/decay/fleet-drag-outlook.js).
//
// NOAA is mocked: a quiet observed Ap history, a SWPC 3-day forecast with
// (or without) a Kp 7 day starting 24 h out, a flat F10.7. Three cases:
//   • storm  — rows say forecast-drivers and show a positive along-track
//              drift (the satellite runs AHEAD of today's-weather prediction);
//   • quiet  — same page, no storm: drift ~0 (the control that proves the
//              storm, not the machinery, made the drift);
//   • feeds down — every route 503s and SWPC-direct is blocked: the panel
//              SAYS the forecast is unavailable and falls back to the
//              constant-rate projection (no drift shown, nothing invented).
import { test, expect } from '@playwright/test';

const ISS = {
    name: 'ISS (ZARYA)', norad_id: 25544,
    line1: '1 25544U 98067A   26217.50000000  .00012000  00000+0  22000-3 0  9991',
    line2: '2 25544  51.6400 120.0000 0007000  40.0000  30.0000 15.50000000400001',
    epoch: '2026-08-05T12:00:00.000Z', inclination: 51.64,
    period_min: 92.9, apogee_km: 422, perigee_km: 412,
};
const H = 3600e3, DAY = 86400e3;

function noaaBodies({ storm }) {
    const now = Date.now();
    const slot = (t) => Math.floor(t / (3 * H)) * 3 * H;
    const apRows = [];
    for (let t = slot(now - 4 * DAY); t < now - 3 * H; t += 3 * H) apRows.push({ t: new Date(t).toISOString(), ap: 7, kind: 'observed' });
    for (let t = slot(now + 3 * DAY); t < now + 45 * DAY; t += 3 * H) apRows.push({ t: new Date(t).toISOString(), ap: 7, kind: 'predicted' });
    const entries = [];
    for (let t = slot(now); t < now + 3 * DAY + 3 * H; t += 3 * H) {
        const inStorm = storm && t >= now + DAY && t < now + 2 * DAY;
        entries.push({ t_utc: new Date(t).toISOString(), kp: inStorm ? 7 : 2, source_label: 'SWPC-3day' });
    }
    const f107Rows = [];
    for (let d = Math.floor(now / DAY) - 60; d < Math.floor(now / DAY) + 45; d++) {
        f107Rows.push({ date: new Date(d * DAY).toISOString().slice(0, 10), flux_sfu: 150, kind: d * DAY <= now ? 'observed' : 'predicted' });
    }
    return {
        ap: { freshness: 'fresh', data: { rows: apRows } },
        kp: { freshness: 'fresh', data: { issued: new Date(now - H).toISOString(), entries } },
        f107: { freshness: 'fresh', data: { rows: f107Rows } },
    };
}

async function setup(page, mode, { fresh = false } = {}) {
    // `fresh`: an element set 6 h old that carries its mean-motion rate,
    // so the page can fit the drag coefficient to it (js/decay/ballistic-fit.js).
    const iss = fresh ? {
        ...ISS,
        epoch: new Date(Date.now() - 6 * H).toISOString(),
        epoch_ms: Date.now() - 6 * H,
        mean_motion: 15.5, mean_motion_dot: 0.00012, eccentricity: 0.0007,
    } : ISS;
    await page.route('**/api/celestrak/**', async route => {
        const url = new URL(route.request().url());
        const body = url.searchParams.get('norad') === '25544' ? [iss] : [];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ satellites: body }) });
    });
    await page.route('**/celestrak.org/**', route => route.abort());
    await page.route('**/services.swpc.noaa.gov/**', route => route.abort());
    const bodies = noaaBodies({ storm: mode === 'storm' });
    const serve = (key) => async route => {
        if (mode === 'down') return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"upstream_unavailable"}' });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[key]) });
    };
    await page.route('**/api/noaa/ap-history', serve('ap'));
    await page.route('**/api/noaa/forecast-3day', serve('kp'));
    await page.route('**/api/noaa/f107-history', serve('f107'));
    await page.goto('/operations.html?fleet=import', { waitUntil: 'domcontentloaded' });
    await page.fill('#op-fleet-import-text', '25544');
    await page.click('#op-fleet-import-btn');
    await expect(page.locator('#op-risk-outlook .op-risk-alt-row')).toHaveCount(1, { timeout: 30_000 });
}

const row = (page) => page.locator('#op-risk-outlook .op-risk-alt-row');
const driftKm = async (page) => {
    const t = (await row(page).locator('.op-risk-drift').textContent()).trim();
    const m = t.match(/^([+−])?([\d.]+) km$/);
    if (!m) return null;
    return (m[1] === '−' ? -1 : 1) * Number(m[2]);
};

test.describe('Operations storm-driven drag outlook', () => {
    test.setTimeout(120_000);

    test('a forecast storm puts the satellite ahead; a quiet forecast does not', async ({ page }) => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await setup(page, 'storm');
        await expect(row(page)).toHaveAttribute('data-basis', 'forecast-drivers', { timeout: 60_000 });
        await expect(page.locator('#op-risk-outlook .op-risk-note')).toHaveAttribute('data-risk-basis', 'ready');
        await expect(page.locator('#op-risk-outlook .op-risk-note')).toContainText('SWPC 3-day Kp forecast');
        await expect(page.locator('#op-risk-outlook .op-risk-alt-head')).toContainText('Δs 72h');
        await expect(row(page)).toHaveAttribute('title', /along-track drift/);
        await expect(row(page)).toHaveAttribute('title', /drag vs quiet/);
        const stormDrift = await driftKm(page);
        expect(stormDrift).toBeGreaterThan(1);
        if (process.env.STORM_SHOT) {
            await page.locator('#op-risk-outlook').screenshot({ path: process.env.STORM_SHOT });
            console.log('storm row:', await row(page).getAttribute('title'));
            console.log('note:', await page.locator('#op-risk-outlook .op-risk-note').textContent());
        }

        // The export carries the same numbers.
        const exported = await page.evaluate(() => {
            const s = window.__op?.riskOutlook?.getSnapshot?.();
            const h = s?.assetForecasts?.[0]?.forecast?.horizons?.find(x => x.hours === 72);
            return { basis: s?.assetForecasts?.[0]?.forecast?.basis, drift: h?.driftKm };
        });
        expect(exported.basis).toBe('forecast-drivers');
        expect(exported.drift).toBeGreaterThan(1);
        expect(errors).toEqual([]);

        // Control: the same page with a quiet forecast.
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await setup(page, 'quiet');
        await expect(row(page)).toHaveAttribute('data-basis', 'forecast-drivers', { timeout: 60_000 });
        const quietDrift = await driftKm(page);
        expect(Math.abs(quietDrift)).toBeLessThan(stormDrift / 5);
    });

    test('a fresh element set calibrates the drag coefficient to its own decay rate', async ({ page }) => {
        await setup(page, 'quiet', { fresh: true });
        await expect(row(page)).toHaveAttribute('data-basis', 'forecast-drivers', { timeout: 60_000 });
        await expect(row(page)).toHaveAttribute('title', /fitted to the element set's ṅ: ×\d/);
        await expect(page.locator('#op-risk-outlook .op-risk-note')).toContainText(/fitted to each element set's own reported decay rate \(ṅ\) for 1 of 1/);
        const fit = await page.evaluate(() => window.__op?.riskOutlook?.getSnapshot?.()?.assetForecasts?.[0]?.forecast?.fit);
        expect(fit.source).toBe('ndot-fit');
        expect(fit.ratio).toBeGreaterThan(0.2);
    });

    test('stale elements keep B* and say why', async ({ page }) => {
        await setup(page, 'quiet');
        await expect(row(page)).toHaveAttribute('data-basis', 'forecast-drivers', { timeout: 60_000 });
        await expect(row(page)).toHaveAttribute('title', /drag coefficient from B\* \(ṅ fit refused: elements older than 7 days\)/);
    });

    test('every feed down: says so and falls back to the constant-rate projection', async ({ page }) => {
        await setup(page, 'down');
        await expect(page.locator('#op-risk-outlook .op-risk-note')).toHaveAttribute('data-risk-basis', 'unavailable', { timeout: 60_000 });
        await expect(page.locator('#op-risk-outlook .op-risk-note')).toContainText('Forecast drivers unavailable');
        await expect(row(page)).toHaveAttribute('data-basis', 'constant-rate');
        await expect(row(page).locator('.op-risk-drift')).toHaveText('—');
    });
});
