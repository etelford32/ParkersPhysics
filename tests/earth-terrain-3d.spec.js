import { test, expect } from '@playwright/test';
import { boot, flyAndSettle } from './helpers/earthview-harness.mjs';
import { demTilePng, MOCK_RIDGE } from './fixtures/climalytix-mocks.mjs';
import { terrainExaggerationAt } from '../js/atmo-scale.js';

/**
 * earth-terrain-3d.spec.js — EarthView's 3D terrain on the SHARED elevation tiles.
 *
 *   1. Zoomed in, the displaced patch is drawn and every grid vertex gets a
 *      REAL height from tiles that came through /api/climalytix/dem (the
 *      route Climalytix reads — nothing to S3), and the heights are the
 *      planted ridge's (MOCK_RIDGE: 1500 m plains, 3500 m crest).
 *   2. Its vertical exaggeration is atmo-scale's terrainExaggerationAt at the
 *      camera's distance (the bound that keeps every drawn peak below the
 *      camera), and the LOD readout discloses it.
 *   3. The view hands the place to Climalytix (link at the footprint centre).
 *   NEGATIVE CONTROL: the tile route dead ⇒ no real heights (the calibrated
 *   global map stands in) and the readout says elevation is still loading —
 *   never a fabricated surface.
 *   DEFAULT: off on a software renderer without ?terrain3d=1 (this sandbox is one).
 *
 * Hermetic (helpers/earthview-harness.mjs aborts every external host; the DEM
 * route is fulfilled here). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 420_000 });

const LAT = MOCK_RIDGE.lat, LON = -105, DIST = 1 + 300 / 6371;

async function mockDem(page, { dead = false, seen = [] } = {}) {
    await page.route(/\/api\/climalytix\/dem\?/, (route) => {
        const u = new URL(route.request().url());
        seen.push(u.pathname + u.search);
        if (dead) return route.fulfill({ status: 503, body: 'down' });
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y) });
    });
}

test('3D terrain: real heights through the shared route, bounded exaggeration, a hand-off to Climalytix', async ({ page }) => {
    const seen = [], s3 = [];
    page.on('request', (r) => { if (/elevation-tiles-prod|s3\.amazonaws/.test(r.url())) s3.push(r.url()); });
    await mockDem(page, { seen });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().dem, null, { timeout: 120_000 });
    await page.waitForTimeout(1_200);   // two LOD-readout ticks

    const t = await page.evaluate(() => window.__evTerrain());
    const dist = await page.evaluate(() => window.__evCamera().dist);
    expect(t.enabled && t.visible, 'the patch is drawn when zoomed in').toBe(true);
    expect(t.dem.valid, `every grid vertex got a real height (${t.dem.valid}/${t.dem.n})`).toBe(t.dem.n);
    expect(t.dem.maxM, `the crest is the planted ${MOCK_RIDGE.base + MOCK_RIDGE.rise} m`).toBeGreaterThan(MOCK_RIDGE.base + MOCK_RIDGE.rise * 0.9);
    expect(t.dem.maxM).toBeLessThanOrEqual(MOCK_RIDGE.base + MOCK_RIDGE.rise + 1);
    expect(seen.length, 'tiles came through /api/climalytix/dem').toBeGreaterThan(0);
    expect(s3, 'nothing fetched from S3 directly').toEqual([]);
    expect(t.store.fetched).toBeGreaterThan(0);
    expect(Math.abs(t.exaggeration - terrainExaggerationAt(dist)), `exaggeration ${t.exaggeration} vs the bound's ${terrainExaggerationAt(dist)}`).toBeLessThan(0.05);
    expect(1 + 8.849 * t.exaggeration / 6371, 'drawn Everest stays below the camera').toBeLessThan(dist);

    const lod = await page.evaluate(() => ({
        text: document.getElementById('ev-lod-sources').textContent,
        cxHidden: document.getElementById('ev-lod-cx').hidden,
        cxHref: document.getElementById('ev-lod-cx').getAttribute('href'),
    }));
    expect(lod.text, 'the readout names the terrain resolution and its exaggeration').toMatch(/3D terrain every [\d.]+ (m|km) \(×[\d.]+ height\)/);
    expect(lod.cxHidden, 'the Climalytix hand-off is offered at this zoom').toBe(false);
    const q = new URLSearchParams(lod.cxHref.split('?')[1]);
    expect(lod.cxHref.startsWith('climalytix.html?')).toBe(true);
    expect(Math.abs(Number(q.get('lat')) - LAT), 'hand-off latitude is the view centre').toBeLessThan(1);
    expect(Math.abs(Number(q.get('lon')) - LON), 'hand-off longitude is the view centre').toBeLessThan(1);
    expect(errors, 'no page or shader errors').toEqual([]);
});

test('3D terrain: a dead tile route draws no invented surface (negative control)', async ({ page }) => {
    await mockDem(page, { dead: true });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().store.failed > 0, null, { timeout: 120_000 });
    await page.waitForTimeout(1_500);
    const t = await page.evaluate(() => window.__evTerrain());
    expect(t.visible, 'the patch still stands on the calibrated global map').toBe(true);
    expect(t.dem, 'no real heights were applied').toBeNull();
    const text = await page.evaluate(() => document.getElementById('ev-lod-sources').textContent);
    expect(text).toMatch(/3D terrain: loading elevation/);
    expect(errors).toEqual([]);
});

test('3D terrain is off by default on a software renderer', async ({ page }) => {
    await mockDem(page);
    await boot(page, '', { clouds: false });
    const t = await page.evaluate(() => window.__evTerrain());
    test.skip(!t.softwareGL, 'this browser has a GPU — the default there is ON');
    expect(t.enabled).toBe(false);
});
