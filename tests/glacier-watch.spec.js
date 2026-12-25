/**
 * glacier-watch.spec.js — Glacier Watch (glacier-watch.html), hermetic browser gate
 * ═══════════════════════════════════════════════════════════════════════════════════
 *   npx playwright test tests/glacier-watch.spec.js
 *   GW_SHOTS=<dir> … also writes the screenshots used in review
 *
 * Every feed is MOCKED with SYNTHETIC data (ITS_LIVE daily tail, USGS/SNOTEL, Open-Meteo —
 * all egress-blocked in CI); the committed archive (data/glaciers/*) is real. Pins:
 *   1. boots clean on Columbia: the 3D stage FIRST and the selector directly under it, one
 *      name chip per glacier, a non-blank WebGL stage whose density readout is the engine's
 *      (mass = 0.917 × volume), every chart drawn, chips live, and the PERFORMANCE budget
 *      (first render, payload sizes, 3D frame cost — printed as numbers);
 *   2. deep link + picker tooltip + gauge switch + stage controls (layer, size preset,
 *      full screen and Esc, 2D view) drive the page;
 *   3. a glacier whose motion is below detection SAYS so instead of drawing a record;
 *   4. phone width (390 px): no horizontal overflow, touch targets ≥ 44 px;
 *   5. NEGATIVE CONTROL: every feed down → chips read down/stale, never live; the archive
 *      views still render; no uncaught exception.
 *   6. THE GLOBAL OVERVIEW (js/glacier-overview.js): the globe is on the first screen and
 *      drawn, one list row per tracked glacier, a row click selects the glacier and flies the
 *      globe to it, a click ON a marker selects that glacier, a far-side glacier cannot be
 *      picked, a drag is not a click, the inventory is fetched only when asked for — and with
 *      the summary missing the panel says so while the rest of the page works.
 *   7. THE ICE SHEETS on that globe (js/glacier-ice-sheets.js over js/ice-sheet-flow.js): fetched
 *      after the first frames, the tiles print the kernel's areas, the Antarctica view stands
 *      over the pole, a hover reads the kernel's speed at that point, the layer's pixels are
 *      there with it on and gone with it off — and a missing file says so.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.GW_SHOTS || null;
const DAY = 864e5;

function weatherBody(url) {
    const u = new URL(url);
    const lats = u.searchParams.get('latitude').split(',');
    const isArchive = u.hostname.startsWith('archive');
    const start = isArchive ? Date.parse(u.searchParams.get('start_date')) : Date.now() - 7 * DAY;
    const end = isArchive ? Date.parse(u.searchParams.get('end_date')) : Date.now() + 16 * DAY;
    const n = Math.round((end - start) / DAY) + 1;
    const one = (k) => {
        const time = [], tm = [], sn = [], pr = [];
        for (let i = 0; i < n; i++) {
            const t = start + i * DAY, doy = (t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / DAY;
            time.push(new Date(t).toISOString().slice(0, 10));
            tm.push(+(-6 + 11 * Math.sin(2 * Math.PI * (doy - 110) / 365) - 2 * k).toFixed(1));      // synthetic seasonal cycle
            sn.push(tm[i] < 0 ? 1.2 : 0); pr.push(2);
        }
        return { elevation: 1500, daily: { time, temperature_2m_mean: tm, temperature_2m_max: tm.map(v => v + 4), temperature_2m_min: tm.map(v => v - 4), snowfall_sum: sn, precipitation_sum: pr } };
    };
    return lats.length === 1 ? one(0) : lats.map((_, k) => one(k));
}

const STATIONS = () => {
    const daily = [];
    for (let i = 400; i >= 0; i--) { const t = Date.now() - i * DAY; daily.push({ t, q_cms: +(1 + 8 * Math.max(0, Math.sin(2 * Math.PI * (i - 120) / 365))).toFixed(2) }); }
    return { glacier: 'x', freshness: 'live', reasons: [], note: 'synthetic',
        streamflow: { ok: true, gauge_used: '00000000', site_name: 'SYNTHETIC CREEK', daily, recent: daily.slice(-7) },
        snow: { ok: false, error: 'synthetic: none' } };
};

async function boot(page, { url = '/glacier-watch.html?g=columbia', down = false } = {}) {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/api/telemetry/**', r => r.fulfill({ status: 204, body: '' }));
    await page.route('**/api/glaciers/velocity**', r => down
        ? r.fulfill({ status: 503, json: { error: 'down' } })
        : r.fulfill({ json: { freshness: 'live', reasons: [], pairs: [], new_pairs_available: 0, newest_pair_end: '2026-11-06' } }));
    await page.route('**/api/glaciers/stations**', r => down
        ? r.fulfill({ json: { freshness: 'stale', reasons: ['streamflow-unavailable', 'snow-unavailable'], streamflow: { ok: false, error: 'fetch failed' }, snow: { ok: false, error: 'fetch failed' } } })
        : r.fulfill({ json: STATIONS() }));
    await page.route(/open-meteo\.com/, r => down ? r.fulfill({ status: 500, body: 'down' }) : r.fulfill({ json: weatherBody(r.request().url()) }));
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__glacierWatch?.perf?.marks?.['first-render'], null, { timeout: 45_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    return { errors, loadMs: Date.now() - t0 };
}

async function canvasInk(page, sel) {
    return page.$eval(sel, (c) => {
        if (!c.width || !c.height) return 0;
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let lit = 0;
        for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] > 120) lit++;
        return lit / (d.length / 16);
    });
}

const shot = async (page, name, opts = {}) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name), ...opts }); } };

test.describe('Glacier Watch', () => {
    test('boots clean on Columbia; every view drawn; performance budget', async ({ page }) => {
        const { errors } = await boot(page);
        const n = await page.evaluate(() => window.__glacierWatch.glaciers.length);
        expect(n).toBeGreaterThanOrEqual(25);
        await expect(page.locator('.gw-name')).toHaveCount(n);
        await expect(page.locator('.gw-name[aria-pressed="true"]')).toContainText('Columbia');
        // layout: the global overview opens the page, then the stage with the selector directly below it
        const order = await page.$$eval('#gw-app > section, #gw-app > aside', els => els.map(e => e.id || e.getAttribute('aria-label')));
        expect(order.slice(0, 5)).toEqual(['gw-hero', 'gw-overview', 'gw-about', 'gw-stage-panel', 'Choose a glacier']);
        await expect(page.locator('#gw-chip-bake')).toHaveAttribute('data-state', 'live');
        await expect(page.locator('#gw-chip-live')).toHaveAttribute('data-state', 'live');
        await expect(page.locator('#gw-chip-weather')).toHaveAttribute('data-state', 'live', { timeout: 20_000 });
        await expect(page.locator('#gw-chip-stations')).toHaveAttribute('data-state', 'live');
        await expect(page.locator('#gw-now-body')).toContainText('Compared with the usual seasonal rhythm');
        // the 3D stage: WebGL canvas drawn, density readout computed by the engine
        await page.waitForFunction(() => window.__glacierWatch.stage?.volumeKm3 > 0, null, { timeout: 20_000 });
        const st = await page.evaluate(() => window.__glacierWatch.stage);
        expect(st.massGt).toBeCloseTo(st.volumeKm3 * 0.917, 6);
        await expect(page.locator('#gw-stage-readout')).toContainText('km³');
        await page.locator('#gw-stage').scrollIntoViewIfNeeded();   // the overview now opens the page; the stage draws once it is on screen
        await page.waitForTimeout(600);
        const glPixels = await page.evaluate(() => {
            const c = window.__glacierWatch.g3d.renderer.domElement, gl = c.getContext('webgl2') || c.getContext('webgl');
            const px = new Uint8Array(4 * 64), w = c.width, h = c.height; let lit = 0;
            for (let k = 0; k < 64; k++) { gl.readPixels(Math.floor((k % 8 + 0.5) * w / 8), Math.floor((Math.floor(k / 8) + 0.5) * h / 8), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px.subarray(4 * k)); }
            for (let k = 0; k < 64; k++) if (px[4 * k] + px[4 * k + 1] + px[4 * k + 2] > 60) lit++;
            return lit;
        });
        expect(glPixels, '3D canvas has content').toBeGreaterThan(8);
        for (const id of ['year', 'profile', 'decades', 'weather', 'stations']) {
            const h = await page.$eval(`#gw-${id}-chart canvas`, c => c.getBoundingClientRect().height);
            expect(h, `${id} chart drawn`).toBeGreaterThan(100);
        }
        await expect(page.locator('#gw-weather-note')).toContainText('rank');
        await expect(page.locator('#gw-mb-note')).toContainText('no glaciological mass-balance series');
        // hover layer exists on the year chart
        const box = await page.locator('#gw-year-chart canvas').boundingBox();
        await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
        // performance: let the flow animate, then read the numbers
        await page.locator('#gw-stage').scrollIntoViewIfNeeded();
        await page.waitForTimeout(2500);
        const perf = await page.evaluate(async () => {
            const S = window.__glacierWatch;
            const size = async (u) => (await (await fetch(u)).arrayBuffer()).byteLength;
            return { marks: S.perf.marks, frameMs: S.g3d.frameCostMs(), frames: S.g3d.frameMs.length,
                indexBytes: await size('/data/glaciers/glaciers.json'), detailBytes: await size('/data/glaciers/columbia.json') };
        });
        console.log('GLACIER-WATCH PERF', JSON.stringify(perf));
        expect(perf.marks['first-render'] - perf.marks.boot, 'boot → first render').toBeLessThan(8000);
        // per glacier, like tests/glacier-engine.mjs: the list grows; series/pairs/field stay in <id>.json
        const nGlaciers = await page.evaluate(() => window.__glacierWatch.glaciers.length);
        expect(perf.indexBytes / nGlaciers, 'index payload per glacier').toBeLessThan(5000);
        expect(perf.detailBytes, 'per-glacier payload').toBeLessThan(400_000);
        expect(perf.frames, 'flow animation ran').toBeGreaterThan(5);
        expect(perf.frameMs, 'median 3D frame (software GL)').toBeLessThan(250);
        await shot(page, 'columbia-full.png', { fullPage: true });
        expect(errors).toEqual([]);
    });

    test('deep link, picker and gauge switch drive the page', async ({ page }) => {
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=aletsch' });
        await expect(page.locator('#gw-map-title')).toHaveText('Great Aletsch Glacier');
        await page.locator('.gw-name[data-id="khumbu"]').hover();
        await expect(page.locator('#gw-name-tip')).toBeVisible();
        await expect(page.locator('#gw-name-tip')).toContainText('Khumbu Icefall');
        await page.locator('.gw-name[data-id="khumbu"]').click();
        await expect(page.locator('#gw-map-title')).toHaveText('Khumbu Glacier');
        await expect(page).toHaveURL(/\?g=khumbu$/);
        await page.locator('#gw-gauge-seg button[data-g="upper"]').click();
        await expect(page.locator('#gw-year-sub')).toContainText('Upper glacier');
        await expect(page.locator('#gw-gauge-seg button[data-g="upper"]')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#gw-stage-note').click();             // focus leaves the gauge button (Space on a button is that button's)
        await page.keyboard.press('Space');
        await expect(page.locator('#gw-flow-toggle')).toHaveAttribute('aria-pressed', 'false');
        // layers, size presets, fullscreen
        await page.locator('#gw-stage-layers button[data-layer="thickness"]').click();
        await expect(page.locator('#gw-stage-legend')).toContainText('Ice thickness');
        const hL = await page.$eval('#gw-stage', e => e.getBoundingClientRect().height);
        await page.locator('#gw-size-seg button[data-size="S"]').click();
        const hS = await page.$eval('#gw-stage', e => e.getBoundingClientRect().height);
        expect(hS).toBeLessThan(hL);
        await page.locator('#gw-fullscreen').click();
        await expect.poll(() => page.$eval('#gw-stage', e => Math.round(e.getBoundingClientRect().height))).toBe(page.viewportSize().height);
        await shot(page, 'khumbu-fullscreen.png');
        await page.keyboard.press('Escape');
        await expect(page.locator('#gw-fullscreen')).toContainText('Full screen');
        await page.locator('#gw-view-2d').click();
        expect(await canvasInk(page, '#gw-map')).toBeGreaterThan(0.05);
        expect(errors).toEqual([]);
    });

    test('below-detection glacier says so instead of drawing a record', async ({ page }) => {
        await boot(page, { url: '/glacier-watch.html?g=south-cascade' });
        const det = await page.evaluate(() => {
            const S = window.__glacierWatch, q = S.gauges.find(g => g.id === S.gaugeId);
            return S.E.detectable(S.sel, q.idx);
        });
        if (det.ok) test.info().annotations.push({ type: 'note', description: `south-cascade mid gauge is detectable (v0 ${det.v0}, err ${det.err})` });
        else await expect(page.locator('#gw-year-note')).toContainText('Below detection');
        // WGMS FoG 2026: South Cascade runs to 2025, recalibrated by USGS, with a 1954 gap
        await expect(page.locator('#gw-mb-note')).toContainText('WGMS revised 62 earlier years');
        await expect(page.locator('#gw-mb-note')).toContainText('latest run since 1955');
        await expect(page.locator('#gw-mb-sub')).toContainText('1953–2025');
        await page.locator('#gw-year-panel').scrollIntoViewIfNeeded();
        await shot(page, 'south-cascade-year.png', { clip: await page.locator('#gw-year-panel').boundingBox() });
        // a glacier the 2026 copy lacks still says its years are missing — never a quiet end
        await page.goto('/glacier-watch.html?g=zongo');
        await expect(page.locator('#gw-mb-note')).toContainText('2019–2025 are not in our copy');
    });

    test('phone width: no horizontal overflow, touch targets ≥ 44 px', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await boot(page);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(over).toBeLessThanOrEqual(0);
        const small = await page.$$eval('.gw-name, #gw-gauge-seg button, #gw-stage-tools button', els => els.filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height).filter(h => h < 32));
        expect(small).toEqual([]);
        const cardH = await page.$eval('.gw-name', e => e.getBoundingClientRect().height);
        expect(cardH).toBeGreaterThanOrEqual(44);
        await shot(page, 'phone.png', { fullPage: false });
    });

    test('NEGATIVE CONTROL: every feed down looks down, archive still renders', async ({ page }) => {
        const { errors } = await boot(page, { down: true });
        await expect(page.locator('#gw-chip-live')).toHaveAttribute('data-state', 'down');
        await expect(page.locator('#gw-chip-weather')).toHaveAttribute('data-state', /down|stale/, { timeout: 20_000 });
        await expect(page.locator('#gw-chip-stations')).toHaveAttribute('data-state', 'stale');
        await expect(page.locator('#gw-weather-note')).toContainText('unavailable');
        await page.waitForFunction(() => window.__glacierWatch.stage?.volumeKm3 > 0, null, { timeout: 20_000 });
        const h = await page.$eval('#gw-year-chart canvas', c => c.getBoundingClientRect().height);
        expect(h).toBeGreaterThan(100);
        expect(errors).toEqual([]);
    });

    test('the global catalogue: lazy, deep link, search, the official region table', async ({ page }) => {
        const hits = [];
        page.on('request', q => { if (q.url().includes('/data/glaciers/catalog/')) hits.push(q.url()); });
        const { errors } = await boot(page);
        await page.waitForTimeout(1200);
        expect(hits.length, 'the 274 531-glacier catalogue is not fetched before the reader scrolls to it').toBe(0);
        await page.locator('#gw-catalog').scrollIntoViewIfNeeded();
        await page.waitForFunction(() => document.getElementById('gw-catalog')?.dataset.state === 'ready', null, { timeout: 60_000 });
        const t = await page.evaluate(() => ({ n: window.__glacierCatalog.pts.n, sub: document.getElementById('gw-cat-sub').textContent,
            regions: document.querySelectorAll('.gw-cat-reg tbody tr').length, first: document.querySelector('.gw-cat-reg tbody tr td')?.textContent }));
        expect(t.n).toBe(274531);
        expect(t.sub).toContain('274,531 glaciers · 706,744 km²');
        expect(t.regions, 'the 19 regions that hold inventory glaciers').toBe(19);
        expect(t.first).toContain('Subantarctic and Antarctic Islands');
        await expect(page.locator('#gw-cat-sizes')).toContainText('84 %');
        expect(await canvasInk(page, '#gw-cat-map')).toBeGreaterThan(0.01);
        // search by name, then open
        await page.waitForFunction(() => !!window.__glacierCatalog.names, null, { timeout: 30_000 });
        await page.fill('#gw-cat-search', 'hubbard');
        await expect(page.locator('#gw-cat-results button').first()).toContainText('Hubbard Glacier');
        await page.press('#gw-cat-search', 'Enter');
        await expect(page.locator('#gw-cat-card h3')).toHaveText('Hubbard Glacier', { timeout: 15_000 });
        await expect(page.locator('#gw-cat-card')).toContainText('marine-terminating');
        await expect(page.locator('.gw-cat-tracked')).toBeVisible();        // one of the 48 tracked
        // ITS_LIVE speed inside the outline, judged by the tracked tier's own rule
        await expect(page.locator('#gw-cat-card')).toContainText('fastest ice 533 m/yr', { timeout: 20_000 });
        await expect(page.locator('#gw-cat-card')).toContainText('most of the glacier is below what ITS_LIVE resolves');
        await expect(page.locator('#gw-cat-card')).toContainText('above 72 m/yr, twice the typical single-pair error measured on 7 tracked glaciers in this region');
        // its speed year by year: a PARTLY-resolved glacier draws only its fastest ice, 1984–2025 with the part-year withheld
        await expect(page.locator('#gw-cat-ann svg')).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('#gw-cat-ann')).toHaveAttribute('data-years', '1984-2025');
        await expect(page.locator('.gw-ann-keys')).toContainText('fastest ice (98th percentile)');
        await expect(page.locator('.gw-ann-keys')).not.toContainText('typical');
        await expect(page.locator('#gw-cat-ann')).toContainText('2025 is withheld');
        const svg = page.locator('#gw-cat-ann svg'); await svg.scrollIntoViewIfNeeded();
        const bb = await svg.boundingBox();
        await page.mouse.move(bb.x + (34 + (2002 - 1984) / (2025 - 1984) * 254) / 296 * bb.width, bb.y + bb.height / 2);
        await expect(page.locator('.gw-ann-read')).toContainText('2002 · fastest ice 805 m/yr');     // the year Hubbard dammed Russell Fjord
        await page.click('[data-mode="speed"]');
        await page.waitForFunction(() => !!window.__glacierCatalog.S.speed?.colors, null, { timeout: 20_000 });
        await expect(page.locator('#gw-cat-legend')).toContainText('≥ 1 km/yr');
        await expect(page.locator('#gw-cat-legend')).toContainText('below what ITS_LIVE resolves');
        const neutralShare = await page.evaluate(() => { const c = window.__glacierCatalog.S.speed.colors; return c.filter(x => x === '#4b5263').length / c.length; });
        expect(neutralShare, 'most glaciers are drawn neutral: below what ITS_LIVE resolves').toBeGreaterThan(0.9);
        expect(new URL(page.url()).searchParams.get('rgi')).toMatch(/^RGI2000-v7\.0-G-01-\d{5}$/);
        await page.locator('.gw-cat-tracked').click();
        await page.waitForFunction(() => window.__glacierWatch.sel?.id === 'hubbard', null, { timeout: 15_000 });
        expect(errors).toEqual([]);
    });

    test('?rgi= deep link opens the record (an untracked glacier says so)', async ({ page }) => {
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=aletsch&rgi=RGI2000-v7.0-G-11-01515' });
        await page.waitForFunction(() => document.getElementById('gw-catalog')?.dataset.state === 'ready', null, { timeout: 60_000 });
        await expect(page.locator('#gw-cat-card .gw-cat-id')).toContainText('RGI2000-v7.0-G-11-01515', { timeout: 15_000 });
        await expect(page.locator('.gw-cat-tracked')).toHaveCount(0);
        await expect(page.locator('#gw-cat-card')).toContainText('not assigned');
        const hyp = await page.$$eval('.gw-hyp-row i', els => els.length);
        expect(hyp).toBeGreaterThan(1);
        await shot(page, 'catalog-record.png', { clip: await page.locator('#gw-catalog').boundingBox() });
        expect(errors).toEqual([]);
    });

    test('a fully resolved glacier draws both lines; only its own region file is fetched; below detection draws none', async ({ page }) => {
        const ann = [];
        page.on('request', q => { if (/rgi7-annual/.test(q.url())) ann.push(q.url().split('/').pop()); });
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=perito-moreno&rgi=RGI2000-v7.0-G-17-14719' });
        await page.waitForFunction(() => document.getElementById('gw-catalog')?.dataset.state === 'ready', null, { timeout: 60_000 });
        await expect(page.locator('#gw-cat-ann svg')).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('.gw-ann-keys')).toContainText('typical (median) ± ITS_LIVE error');
        const lines = await page.$$eval('#gw-cat-ann svg path[fill="none"]', ps => ps.map(p => p.getAttribute('stroke')));
        expect(lines).toContain('#d95926'); expect(lines).toContain('#3987e5');
        await expect(page.locator('#gw-cat-ann')).toContainText('with less than 50 % of the glacier imaged');
        expect(ann.sort()).toEqual(['rgi7-annual-17.bin.gz', 'rgi7-annual-meta.json']);
        await shot(page, 'catalog-annual.png', { clip: await page.locator('#gw-cat-card').boundingBox() });
        // a below-detection glacier gets no chart at all
        await page.evaluate(() => window.__glacierCatalog.openGlacier(window.__glacierCatalog.meta.watch_links.storglaciaren.index));
        await expect(page.locator('#gw-cat-card h3')).toContainText('Storglaciaeren', { timeout: 15_000 })   // the inventory's own spelling;
        await expect(page.locator('#gw-cat-card')).toContainText('below what ITS_LIVE resolves', { timeout: 15_000 });
        await expect(page.locator('#gw-cat-ann')).toHaveCount(0);
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: a missing history file says so on the card', async ({ page }) => {
        await page.route('**/data/glaciers/catalog/rgi7-annual-17.bin.gz', r => r.fulfill({ status: 404, body: 'gone' }));
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=perito-moreno&rgi=RGI2000-v7.0-G-17-14719' });
        await page.waitForFunction(() => document.getElementById('gw-catalog')?.dataset.state === 'ready', null, { timeout: 60_000 });
        await expect(page.locator('#gw-cat-ann')).toContainText('the history is unavailable (annual 17: HTTP 404)', { timeout: 20_000 });
        await expect(page.locator('#gw-cat-ann svg')).toHaveCount(0);
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: a missing inventory says so instead of a partial map', async ({ page }) => {
        await page.route('**/data/glaciers/catalog/rgi7-points.bin.gz', r => r.fulfill({ status: 404, body: 'gone' }));
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=columbia&rgi=RGI2000-v7.0-G-01-00001' });
        await page.waitForFunction(() => document.getElementById('gw-catalog')?.dataset.state === 'error', null, { timeout: 60_000 });
        await expect(page.locator('#gw-cat-sub')).toContainText('unavailable');
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: a missing speed table says so on the card and in the legend', async ({ page }) => {
        await page.route('**/data/glaciers/catalog/rgi7-speed.bin.gz', r => r.fulfill({ status: 404, body: 'gone' }));
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=aletsch&rgi=RGI2000-v7.0-G-11-02596' });
        await page.waitForFunction(() => document.getElementById('gw-catalog')?.dataset.state === 'ready', null, { timeout: 60_000 });
        await expect(page.locator('#gw-cat-card')).toContainText('speed table unavailable (speed: HTTP 404)', { timeout: 20_000 });
        await page.click('[data-mode="speed"]');
        await expect(page.locator('#gw-cat-legend')).toContainText('speed table unavailable');
        expect(errors).toEqual([]);
    });

    // ── the global overview ──────────────────────────────────────────────────
    const overviewReady = (page) => page.waitForFunction(() => {
        const o = window.__glacierWatch?.overview;
        return o && o.layerStatus === 'loaded' && o.rows.length && o.frames > 2;
    }, null, { timeout: 60_000 });
    // the principal point of the globe's frame (it is moved right of centre on a wide frame)
    const principal = (page) => page.evaluate(() => {
        const o = window.__glacierWatch.overview, c = o.renderer.domElement.getBoundingClientRect(), v = o.camera.view;
        return { x: c.left + c.width / 2 - (v && v.enabled ? v.offsetX : 0), y: c.top + c.height / 2, w: c.width, h: c.height, top: c.top, bottom: c.bottom };
    });

    test('global overview: on the first screen, every glacier listed, list and markers select', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const cat = [];
        page.on('request', q => { if (q.url().includes('/data/glaciers/catalog/')) cat.push(q.url()); });
        const { errors } = await boot(page);
        await overviewReady(page);
        const n = await page.evaluate(() => window.__glacierWatch.glaciers.length);
        await expect(page.locator('.gw-go-row')).toHaveCount(n);
        await expect(page.locator('#gw-go-count')).toContainText(`${n} tracked glaciers`);
        await expect(page.locator('#gw-go-legend')).toContainText('as of');
        const pp = await principal(page);
        expect(pp.top, 'the globe starts near the top of the first screen').toBeLessThan(300);
        expect(pp.bottom, 'and ends on it').toBeLessThanOrEqual(900);
        // the default glacier is marked, not flown to; the list and the card name it
        await expect(page.locator('.gw-go-row[aria-pressed="true"]')).toContainText('Columbia');
        await expect(page.locator('#gw-go-card')).toContainText('Columbia Glacier');
        // the globe is drawn: the centre of the disc is lit, a corner of the frame is sky
        const lit = await page.evaluate(async () => {
            const o = window.__glacierWatch.overview, c = o.renderer.domElement, v = o.camera.view;
            const off = document.createElement('canvas'); off.width = c.width; off.height = c.height;
            await new Promise(r => requestAnimationFrame(() => { off.getContext('2d').drawImage(c, 0, 0); r(); }));
            const g = off.getContext('2d'), k = c.width / c.clientWidth;
            const at = (x, y) => { const d = g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; return d[3] ? d[0] + d[1] + d[2] : 0; };
            const cx = c.clientWidth / 2 - (v && v.enabled ? v.offsetX : 0), cy = c.clientHeight / 2;
            let disc = 0; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) disc += at(cx + i * 20, cy + j * 20) > 40 ? 1 : 0;
            return { disc, corner: at(c.clientWidth - 6, c.clientHeight - 6) };
        });
        expect(lit.disc, 'globe disc is drawn').toBeGreaterThan(40);
        expect(lit.corner, 'the frame corner is sky').toBe(0);
        // a list row: selects (the page's picker agrees), flies the globe so the glacier is at the principal point
        await page.click('.gw-go-row[data-id="perito-moreno"]');
        await expect(page.locator('.gw-name[aria-pressed="true"]')).toContainText('Perito Moreno');
        await expect(page.locator('#gw-map-title')).toContainText('Perito Moreno');
        await expect(page.locator('#gw-go-card')).toContainText('Perito Moreno');
        await page.waitForTimeout(1800);
        const at = await page.evaluate(() => window.__glacierWatch.overview.project('perito-moreno'));
        const p2 = await principal(page);
        expect(at.facing).toBe(true);
        expect(Math.hypot(at.x - p2.x, at.y - p2.y), 'flown to: the glacier is at the principal point').toBeLessThan(6);
        expect(await page.evaluate(() => window.__glacierWatch.overview.spinning), 'a selection ends the spin').toBe(false);
        // the page did not jump: the reader is still at the top
        expect(await page.evaluate(() => scrollY)).toBeLessThan(5);
        // a click ON a marker selects that glacier (Echaurren Norte is in the same view, far from any other)
        const m = await page.evaluate(() => window.__glacierWatch.overview.project('echaurren-norte'));
        expect(m.facing).toBe(true);
        await page.mouse.move(m.x, m.y);
        await expect(page.locator('#gw-go-tip')).toContainText('Echaurren');
        await page.mouse.click(m.x, m.y);
        await expect(page.locator('.gw-name[aria-pressed="true"]')).toContainText('Echaurren');
        await page.waitForTimeout(1800);
        // NEGATIVE CONTROL: a glacier on the far side cannot be picked through the planet
        const far = await page.evaluate(() => {
            const o = window.__glacierWatch.overview, id = o.rows.find(r => !o.project(r.id).facing)?.id, p = id && o.project(id);
            return id ? { id, hit: o.pickAt(p.x, p.y)?.glacier?.id ?? null } : null;
        });
        expect(far, 'some glacier is on the far side').not.toBeNull();
        expect(far.hit, 'no pick through the globe').not.toBe(far.id);
        // a drag belongs to the camera: it turns the globe and selects nothing
        const before = await page.evaluate(() => window.__glacierWatch.overview.camera.position.toArray());
        const p3 = await principal(page);
        await page.mouse.move(p3.x, p3.y + 150); await page.mouse.down(); await page.mouse.move(p3.x + 120, p3.y + 170, { steps: 6 }); await page.mouse.up();
        await page.waitForTimeout(400);
        const after = await page.evaluate(() => window.__glacierWatch.overview.camera.position.toArray());
        expect(Math.hypot(...after.map((v, i) => v - before[i])), 'the drag turned the globe').toBeGreaterThan(0.2);
        await expect(page.locator('.gw-name[aria-pressed="true"]')).toContainText('Echaurren');
        // THE ICE SHEETS: the flow map is fetched after the globe has drawn; the tiles carry the kernel's own numbers
        await page.waitForFunction(() => window.__glacierWatch.overview.iceState === 'loaded', null, { timeout: 30_000 });
        const tiles = await page.evaluate(() => { const o = window.__glacierWatch.overview, st = o.ice.stats;
            return { text: document.getElementById('gw-go-stats').textContent, ant: st.antarctica.ice, grl: st.greenland.ice, legend: document.getElementById('gw-go-legend').textContent }; });
        expect(tiles.text).toContain(`${(tiles.ant / 1e6).toFixed(2)} million km²`);
        expect(tiles.text).toContain(`${(tiles.grl / 1e6).toFixed(2)} million km²`);
        expect(tiles.text).toContain("in ITS_LIVE's mask");
        expect(tiles.legend).toContain('Ice-sheet surface speed');
        // the Antarctica view stands over the pole; the ice there is coloured, and a hover reads the kernel's speed at that point
        await page.click('#gw-go-tools [data-view="antarctica"]');
        await page.waitForTimeout(1800);
        const pole = await page.evaluate(() => {
            const o = window.__glacierWatch.overview, c = o.renderer.domElement.getBoundingClientRect(), v = o.camera.view;
            const px = c.left + c.width / 2 - (v && v.enabled ? v.offsetX : 0), py = c.top + c.height / 2;
            const h = o.pickAt(px, py);
            let probe = null, ox = 0, oy = 0;                 // slow ice off the pole hole, on the East Antarctic plateau (clear of any marker)
            for (let d = 120; d <= 260 && !probe; d += 10) { const q = o.pickAt(px + d, py - 40), n = o.pickAt(px + d + 9, py - 40), m = o.pickAt(px + d - 9, py - 49);
                if ([q, n, m].every(k => k && k.kind === 'ice' && k.v > 0 && k.v < 20)) { probe = q; ox = d; oy = -40; } }
            return { h: h && { kind: h.kind, sheet: h.sheet, lat: h.lat }, probe: probe && { kind: probe.kind, v: probe.v, cls: probe.cls, lat: probe.lat, lon: probe.lon,
                kernel: o.ice.sample(probe.lat, probe.lon)?.v }, px, py, ox, oy };
        });
        expect(pole.h?.sheet, 'the view centre is on the Antarctic sheet').toBe('antarctica');
        expect(pole.h.lat, 'and close to the pole').toBeLessThan(-86);
        expect(pole.probe?.kind).toBe('ice');
        expect(pole.probe.v, 'the hover reads the kernel').toBe(pole.probe.kernel);
        await page.mouse.move(pole.px + pole.ox, pole.py + pole.oy);
        await expect(page.locator('#gw-go-tip')).toContainText('Antarctic Ice Sheet');
        await expect(page.locator('#gw-go-tip')).toContainText(/m\/yr|not measured/);
        // EXPLORABLE: a click on the ice opens that place's card (the kernel's speed), pins it, and offers the nearest tracked glacier
        await page.mouse.click(pole.px + pole.ox, pole.py + pole.oy);
        await expect(page.locator('#gw-go-card')).toContainText('Antarctic Ice Sheet');
        await expect(page.locator('#gw-go-card')).toContainText('mean surface speed');
        const placed = await page.evaluate(() => { const o = window.__glacierWatch.overview, p = o.place; return { v: p.v, kernel: o.ice.sample(p.lat, p.lon).v, near: document.getElementById('gw-go-near')?.dataset.id,
            pin: !document.getElementById('gw-go-pin').hidden }; });
        expect(placed.v, 'the card is the kernel').toBe(placed.kernel);
        expect(placed.pin).toBe(true);
        expect(placed.near, 'a nearest tracked glacier is offered').toBeTruthy();
        await page.click('#gw-go-near');
        await expect(page.locator(`.gw-go-row[data-id="${placed.near}"]`)).toHaveAttribute('aria-pressed', 'true');
        expect(await page.evaluate(() => window.__glacierWatch.overview.place), 'choosing a glacier closes the place card').toBeNull();
        // the pole itself: the card says why nothing is drawn there (never a speed)
        await page.click('#gw-go-tools [data-view="antarctica"]');
        await page.waitForTimeout(1800);
        await page.mouse.click(pole.px, pole.py);
        await expect(page.locator('#gw-go-card')).toContainText('No satellite coverage south of');
        // …and the flow there is the MODEL's (js/ice-gap-model.js), labelled so, with its own check printed from the baked scores
        await expect(page.locator('#gw-go-card')).toContainText('modelled');
        await expect(page.locator('#gw-go-card')).toContainText('Checked on measured ice');
        const modelled = await page.evaluate(async () => {
            const o = window.__glacierWatch.overview, p = o.place, G = await import('/js/ice-gap-model.js'), I = await import('/js/ice-sheet-flow.js');
            const s = o.ice.sheets.antarctica, c = I.sampleAt(s, p.lat, p.lon), m = G.modelAtCell(o.ice.model, s.logMax, c.i, c.j);
            return { v: p.v, mv: p.model?.v, kernel: m?.v, measuredStill: c.v, text: p.model?.text.speed };
        });
        expect(Number.isNaN(modelled.v), 'the measured speed stays absent').toBe(true);
        expect(Number.isNaN(modelled.measuredStill)).toBe(true);
        expect(modelled.mv, 'the card is the model kernel').toBe(modelled.kernel);
        expect(modelled.mv).toBeGreaterThan(1); expect(modelled.mv).toBeLessThan(100);
        // NEGATIVE CONTROL: with the model switched off the same point carries no model and the card says only why it is empty
        await page.evaluate(() => { const o = window.__glacierWatch.overview; o.ice.setModel(false); });
        await page.mouse.click(pole.px, pole.py);
        await expect(page.locator('#gw-go-card')).toContainText('No satellite coverage south of');
        await expect(page.locator('#gw-go-card')).not.toContainText('modelled');
        await page.evaluate(() => window.__glacierWatch.overview.ice.setModel(true));
        await page.click('#gw-go-place-x');
        await expect(page.locator('#gw-go-card')).not.toContainText('No satellite coverage');
        await page.click('#gw-go-tools [data-view="antarctica"]');
        await page.waitForTimeout(1800);
        // drawn: slow ice is ice-white and fast ice takes the ramp's colour (violet → magenta); with the layer off the same
        // fast-ice pixel is the pale map (NEGATIVE CONTROL)
        const pixelAt = (x, y) => page.evaluate(async ([x, y]) => {
            const o = window.__glacierWatch.overview, c = o.renderer.domElement, r = c.getBoundingClientRect(), k = c.width / r.width;
            const off = document.createElement('canvas'); off.width = c.width; off.height = c.height;
            await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => { off.getContext('2d').drawImage(c, 0, 0); res(); })));
            const g = off.getContext('2d'); let R = 0, G = 0, B = 0, n = 0;
            for (let i = -6; i <= 6; i += 3) for (let j = -6; j <= 6; j += 3) { const d = g.getImageData(Math.round((x - r.left + i) * k), Math.round((y - r.top + j) * k), 1, 1).data; R += d[0]; G += d[1]; B += d[2]; n++; }
            return [R / n, G / n, B / n];
        }, [x, y]);
        const fast = await page.evaluate(([cx, cy]) => {
            const o = window.__glacierWatch.overview, ok = (x, y, min) => { const h = o.pickAt(x, y); return h && h.kind === 'ice' && h.v > min; };
            for (let dy = -260; dy <= 260; dy += 10) for (let dx = -300; dx <= 300; dx += 10) {
                const x = cx + dx, y = cy + dy;
                if (ok(x, y, 700) && ok(x - 9, y, 500) && ok(x + 9, y, 500) && ok(x, y - 9, 500) && ok(x, y + 9, 500)) return { x, y, v: o.pickAt(x, y).v };
            }
            return null;
        }, [pole.px, pole.py]);
        expect(fast, 'a patch of fast ice (> 700 m/yr) is in the Antarctica view').not.toBeNull();
        await page.mouse.move(pole.px - 300, pole.py + 250);
        const slow = await pixelAt(pole.px + pole.ox, pole.py + pole.oy), on = await pixelAt(fast.x, fast.y);
        await page.click('#gw-go-ice');
        const off = await pixelAt(fast.x, fast.y);
        await page.click('#gw-go-ice');
        const sat = (c) => Math.max(...c) - Math.min(...c);
        console.log('ICE PIXEL', JSON.stringify({ slow, on, off, v: fast.v }));
        expect(Math.min(...slow), 'slow plateau ice is drawn ice-white').toBeGreaterThan(150);
        expect(sat(on), 'fast ice is drawn in the ramp (saturated)').toBeGreaterThan(70);
        expect(on[1], 'violet to magenta: green is the weakest channel').toBeLessThan(Math.min(on[0], on[2]));
        expect(sat(off), 'layer off: the same pixel is the pale map').toBeLessThan(sat(on) / 2);
        await shot(page, 'overview-antarctica.png');
        await page.click('#gw-go-tools [data-view="earth"]');
        // "Explore this glacier" brings the stage up
        await page.click('#gw-go-explore');
        await page.waitForFunction(() => document.getElementById('gw-stage-panel').getBoundingClientRect().top < 200, null, { timeout: 8000 });
        // the inventory: nothing fetched until asked for, then all of it
        expect(cat.filter(u => /rgi7-points/.test(u)).length, 'inventory not fetched before the switch').toBe(0);
        await page.locator('#gw-overview').scrollIntoViewIfNeeded();
        await page.click('#gw-go-all');
        await expect(page.locator('#gw-go-all')).toContainText('All 274,531 glaciers', { timeout: 60_000 });
        expect(await page.evaluate(() => window.__glacierWatch.overview.catalog.cat.pts.n)).toBe(274531);
        await expect(page.locator('#gw-go-legend')).toContainText('RGI 7.0');
        await shot(page, 'overview.png');
        expect(errors).toEqual([]);
    });

    test('global overview camera: the wheel scrolls the page until the globe is pressed, then zooms toward the pointer; long flights pull back; keys turn', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await boot(page);
        await overviewReady(page);
        const box = await page.locator('#gw-go-globe canvas').boundingBox();
        const state = () => page.evaluate(() => { const o = window.__glacierWatch.overview, c = o.camera.position; return { d: c.length(), x: c.x / c.length(), y: c.y / c.length(), z: c.z / c.length(), sy: window.scrollY, z: o.zoomState() }; });
        // a point on the globe well off the centre, clear of the card and the toolbar
        const px = box.x + box.width * 0.70, py = box.y + box.height * 0.62;
        await page.evaluate(() => window.__glacierWatch.overview.view('earth', false));
        await page.mouse.move(px, py);
        const s0 = await state();
        await page.mouse.wheel(0, 240);
        await page.waitForTimeout(400);
        const s1 = await state();
        expect(Math.abs(s1.d - s0.d), 'unpressed, the wheel does not zoom the globe').toBeLessThan(1e-6);
        expect(s1.sy, '…it scrolls the page').toBeGreaterThan(s0.sy);
        await page.evaluate(() => window.scrollTo(0, 0));
        // press the globe (a click on open ground), then wheel in: the ground under the pointer stays under it
        const groundAt = () => page.evaluate(([x, y]) => window.__glacierWatch.overview.groundAt(x, y), [px, py]);
        const zoomIn = async (anchored) => {
            await page.evaluate((a) => { const o = window.__glacierWatch.overview; o.zoomAnchored = a; o.view('earth', false); }, anchored);
            await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.up();
            await page.waitForTimeout(350);
            await page.evaluate(() => window.__glacierWatch.overview.view('earth', false));
            const before = await groundAt(), d0 = (await state()).d;
            for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(60); }
            await page.waitForFunction(() => !window.__glacierWatch.overview.zoomState().zooming, null, { timeout: 15000 });
            const after = await groundAt(), d1 = (await state()).d;
            const ang = Math.acos(Math.min(1, before[0] * after[0] + before[1] * after[1] + before[2] * after[2])) * 180 / Math.PI;
            return { ang, d0, d1 };
        };
        const anch = await zoomIn(true), ctr = await zoomIn(false);
        console.log('GLOBE ZOOM', JSON.stringify({ anch, ctr }));
        expect(anch.d1, 'the wheel zoomed in').toBeLessThan(anch.d0 * 0.75);
        expect(anch.ang, 'the ground under the pointer stayed there (degrees of arc)').toBeLessThan(0.6);
        expect(ctr.ang, 'NEGATIVE CONTROL: zooming about the centre lets it slide away').toBeGreaterThan(4);
        await page.evaluate(() => { window.__glacierWatch.overview.zoomAnchored = true; });
        // a flight to the far side pulls back mid-way and still ends exactly where asked
        const flight = await page.evaluate(async () => {
            const o = window.__glacierWatch.overview; o.view('earth', false);
            const d0 = o.camera.position.length(); let peak = 0;
            o.flyToPoint(-75, 120, 1);
            const t0 = performance.now();
            await new Promise(res => { const tick = () => { peak = Math.max(peak, o.camera.position.length()); if (performance.now() - t0 > 2600) res(); else requestAnimationFrame(tick); }; tick(); });
            const c = o.camera.position, d = c.length(), lat = Math.asin(c.y / d) * 180 / Math.PI;
            return { d0, peak, d, lat };
        });
        console.log('GLOBE FLIGHT', JSON.stringify(flight));
        expect(flight.peak, 'a long flight pulls back').toBeGreaterThan(flight.d0 * 1.15);
        expect(Math.abs(flight.lat - -75), 'and lands on its target').toBeLessThan(0.5);
        expect(Math.abs(flight.d - flight.d0)).toBeLessThan(1e-3);
        // keys: with the globe focused an arrow turns it, Home returns to the whole Earth
        await page.locator('#gw-go-globe canvas').focus();
        const k0 = await state();
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(500);
        const k1 = await state();
        expect(Math.hypot(k1.x - k0.x, k1.y - k0.y), 'ArrowRight turned the globe').toBeGreaterThan(0.01);
        expect(Math.abs(k1.d - k0.d)).toBeLessThan(1e-6);
    });

    test('global overview: phone width — list rows ≥ 44 px, no overflow; deep link centres its glacier', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const { errors } = await boot(page, { url: '/glacier-watch.html?g=franz-josef' });
        await overviewReady(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        const small = await page.$$eval('.gw-go-row, #gw-go-tools button', els => els.filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height).filter(h => h < 34));
        expect(small).toEqual([]);
        expect(await page.$eval('.gw-go-row', e => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.getElementById('gw-go-globe').getBoundingClientRect().top), 'phone: the globe starts in the top third of the first screen').toBeLessThan(280);
        await page.waitForTimeout(1800);
        const at = await page.evaluate(() => window.__glacierWatch.overview.project('franz-josef'));
        const pp = await principal(page);
        expect(at.facing).toBe(true);
        expect(Math.hypot(at.x - pp.x, at.y - pp.y), 'the deep-linked glacier is centred').toBeLessThan(6);
        await shot(page, 'overview-phone.png');
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: a missing ice-sheet flow map says so; the globe and its glaciers still work', async ({ page }) => {
        await page.route('**/data/glaciers/icesheets/antarctica.bin.gz', r => r.fulfill({ status: 404, body: 'gone' }));
        const { errors } = await boot(page);
        await overviewReady(page);
        await page.waitForFunction(() => window.__glacierWatch.overview.iceState === 'error', null, { timeout: 30_000 });
        await expect(page.locator('#gw-go-stats')).toContainText('flow map unavailable');
        await expect(page.locator('#gw-go-ice')).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#gw-go-legend')).not.toContainText('Ice-sheet surface speed');
        await expect(page.locator('.gw-go-row')).toHaveCount(await page.evaluate(() => window.__glacierWatch.glaciers.length));
        expect(await page.evaluate(() => window.__glacierWatch.overview.ice.group.children.length), 'nothing half-drawn').toBeLessThanOrEqual(2);
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: a missing summary says so; the page below still works', async ({ page }) => {
        await page.route('**/data/glaciers/summary.json', r => r.fulfill({ status: 404, body: 'gone' }));
        const { errors } = await boot(page);
        await expect(page.locator('#gw-go-sub')).toContainText('could not load');
        await expect(page.locator('#gw-go-list')).toContainText('could not be loaded (HTTP 404)');
        await expect(page.locator('.gw-go-row')).toHaveCount(0);
        await expect(page.locator('#gw-go-card')).toBeHidden();
        await expect(page.locator('.gw-name[aria-pressed="true"]')).toContainText('Columbia');
        await page.waitForFunction(() => window.__glacierWatch.stage?.volumeKm3 > 0, null, { timeout: 20_000 });
        expect(errors).toEqual([]);
    });
});
