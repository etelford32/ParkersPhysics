/**
 * tests/station-traffic.spec.js — browser gate for station-traffic.html.
 *
 * The CelesTrak route is MOCKED with SYNTHETIC element sets built through the
 * route's own normaliser (api/_lib/omm.js) at the test's own clock, so no
 * network is needed.  Checks: each vehicle lands in the right station table
 * with the right status, the page ran the SGP4 WASM (one propagator), the
 * charts draw, selecting a vehicle builds its range track, and — the negative
 * control — a dead feed draws no vehicle and says so.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { normalizeOmmRecord } from '../api/_lib/omm.js';

// The REAL CelesTrak response of 2026-12-21 (never hand-edit).
const REAL = JSON.parse(readFileSync(new URL('./fixtures/station-traffic/celestrak-stations-2026-12-21.json', import.meta.url), 'utf8'))
    .map(normalizeOmmRecord).filter(Boolean);

function payload(nowMs) {
    const epoch = new Date(nowMs - 3600e3).toISOString().replace('Z', '');
    const mk = (name, norad, el) => normalizeOmmRecord({
        OBJECT_NAME: name, NORAD_CAT_ID: norad, EPOCH: epoch,
        MEAN_MOTION: el.n, ECCENTRICITY: el.e ?? 0.0004, INCLINATION: el.i, RA_OF_ASC_NODE: el.raan,
        ARG_OF_PERICENTER: 0, MEAN_ANOMALY: el.M ?? 0, BSTAR: 0, MEAN_MOTION_DOT: 0, MEAN_MOTION_DDOT: 0, REV_AT_EPOCH: 1,
    });
    const ISS = { i: 51.64, raan: 100, n: 15.50 };
    const CSS = { i: 41.47, raan: 220, n: 15.60 };
    const satellites = [
        mk('ISS (ZARYA)', 25544, ISS),
        mk('SOYUZ-MS 27', 63000, { ...ISS, M: 0.04 }),
        mk('PROGRESS-MS 31', 63001, { ...ISS, n: 15.70, M: -20 }),
        mk('DRAGON CRS-33', 63002, { ...ISS, n: 15.55, M: 5 }),
        mk('CREW DRAGON 12', 63003, { i: 97.4, raan: 40, n: 15.2 }),
        mk('CSS (TIANHE)', 48274, CSS),
        mk('SHENZHOU-21', 63004, { ...CSS, M: 0.02 }),
    ];
    return { group: 'stations', count: satellites.length, satellites };
}

async function open(page, { dead = false, real = false } = {}) {
    if (real) await page.clock.setFixedTime(new Date('2026-12-21T00:00:00Z'));
    const body = real ? { group: 'stations', count: REAL.length, satellites: REAL } : payload(Date.now());
    await page.route('**/api/celestrak/tle**', (route) => dead
        ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'upstream_unavailable' } }) })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }));
    await page.goto('/station-traffic.html');
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.waitForFunction(() => window.__stationTraffic?.state.ready, null, { timeout: 30000 });
}

const statusOf = (page, name) => page.locator('tr.st-row', { hasText: name }).locator('.st-chip').textContent();

test('vehicles land at their station with the geometry’s status', async ({ page }) => {
    await open(page);
    const S = await page.evaluate(() => ({ prop: window.__stationTraffic.state.propagator }));
    expect(S.prop).toBe('sgp4-wasm');
    const iss = page.locator('#st-iss'), css = page.locator('#st-css');
    await expect(iss.locator('tr.st-row', { hasText: 'SOYUZ-MS 27' })).toHaveCount(1);
    await expect(css.locator('tr.st-row', { hasText: 'SHENZHOU-21' })).toHaveCount(1);
    expect(await statusOf(page, 'SOYUZ-MS 27')).toBe('At the station');
    expect(await statusOf(page, 'PROGRESS-MS 31')).toBe('Approaching');
    expect(await statusOf(page, 'DRAGON CRS-33')).toBe('Departing');
    expect(await statusOf(page, 'SHENZHOU-21')).toBe('At the station');
    await expect(page.locator('#st-elsewhere-body')).toContainText('CREW DRAGON 12');
    await expect(page.locator('#st-stats')).toContainText('approaching');
    // The approaching vehicle prints a coasting ETA.
    await expect(page.locator('tr.st-row', { hasText: 'PROGRESS-MS 31' })).toContainText('ETA');
});

test('charts draw, and picking a vehicle builds its coasting range track', async ({ page }) => {
    await open(page);
    const lit = (id) => page.evaluate((id) => {
        const cv = document.getElementById(id);
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
    }, id);
    expect(await lit('st-phase-canvas')).toBeGreaterThan(500);
    await page.locator('tr.st-row', { hasText: 'DRAGON CRS-33' }).click();
    await expect(page.locator('#st-range-title')).toContainText('DRAGON CRS-33');
    const track = await page.evaluate(() => {
        const t = window.__stationTraffic.state.track;
        return { n: t.points.length, closest: t.closest?.rangeKm ?? null };
    });
    expect(track.n).toBe(48 * 30 + 1);
    expect(track.closest).not.toBeNull();
    expect(await lit('st-range-canvas')).toBeGreaterThan(500);
    await expect(page.locator('#st-range-sub')).toContainText('no engine burns');
    // Tiangong tab switches the phasing chart.
    await page.locator('#st-phase-tabs button[data-st="css"]').click();
    expect(await page.evaluate(() => window.__stationTraffic.state.phaseStation)).toBe('css');
});

test('a dead feed draws no vehicle and says so (negative control)', async ({ page }) => {
    await open(page, { dead: true });
    await expect(page.locator('#st-feed')).toContainText('unavailable');
    await expect(page.locator('tr.st-row')).toHaveCount(0);
    await expect(page.locator('#st-iss')).toContainText('nothing is placed');
});

test('the real catalogue of 2026-12-21: eight vehicles at the two stations, modules not listed', async ({ page }) => {
    await open(page, { real: true });
    const iss = page.locator('#st-iss'), css = page.locator('#st-css');
    await expect(iss.locator('tr.st-row')).toHaveCount(6);
    await expect(css.locator('tr.st-row')).toHaveCount(2);
    await expect(iss.locator('tr.st-row', { hasText: 'POISK' })).toHaveCount(0);
    await expect(iss.locator('tr.st-row', { hasText: 'CREW DRAGON 13' })).toContainText('station’s own element set');
    await expect(page.locator('#st-elsewhere-body')).toContainText('SZ-21 MODULE');
    await expect(page.locator('#st-elsewhere-body')).toContainText('Shenzhou orbital module');
});
