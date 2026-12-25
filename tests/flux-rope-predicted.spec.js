// flux-rope-predicted.spec.js — the Solar Flux Rope Simulator's two 2026-12
// additions, in the browser (flux-rope-live.html):
//   · PREDICTED ERUPTIONS — ropes that have not erupted yet, drawn from the
//     active-region feed, join the live train, are labelled, and their odds
//     over many sampled futures join the headline;
//   · THE ROTATING SUN — regions move with the simulation clock at their
//     latitude's rate, and a predicted rope leaves from where its region had
//     rotated to at launch, then keeps that direction.
// All feeds are mocked; the node gate (tests/eruption-forecast.mjs) holds
// the kernels. Negative controls: predictions switched off; regions feed
// down (in flux-rope-live-page.spec.js).

import { test, expect } from '@playwright/test';

const ENV_NOISE = /Failed to load resource|ERR_TUNNEL|ERR_FAILED|ERR_NAME|Supabase|dynamically imported module|501/;

/** Two regions with very high flare odds, so every drawn future erupts. */
function regionRows(now) {
    const day = new Date(now).toISOString().slice(0, 10);
    const row = (region, lat, lon, m, x) => ({
        region, observed_date: day,
        location: `${lat >= 0 ? 'N' : 'S'}${String(Math.abs(lat)).padStart(2, '0')}${lon >= 0 ? 'W' : 'E'}${String(Math.abs(lon)).padStart(2, '0')}`,
        latitude_deg: lat, stonyhurst_lon_deg: lon, area: 600, spot_class: 'Ekc', mag_class: 'Beta-Gamma-Delta',
        c_flare_probability: 99, m_flare_probability: m, x_flare_probability: x,
    });
    return { data: { regions: [row(4901, -12, -25, 95, 60), row(4902, 18, 5, 90, 40)] } };
}

async function mockFeeds(page, { cmes }) {
    const now = Date.now();
    await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
    await page.route('**/api/noaa/**', (r) => r.abort());
    await page.route('**/api/cme/**', (r) => r.abort());
    await page.route('**/api/noaa/regions**', (r) => r.fulfill({
        contentType: 'application/json', body: JSON.stringify(regionRows(now)) }));
    await page.route('**/api/donki/**', (r) => r.fulfill({
        contentType: 'application/json', body: JSON.stringify({ data: { cmes: cmes(now) } }) }));
}

/** RGB of the stage (GL + overlay, as composited) at CSS-pixel points inside it. */
async function stagePixels(page, pts) {
    const shot = (await page.locator('.frl-stage').first().screenshot()).toString('base64');
    return page.evaluate(async ({ shot, pts }) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
        const stage = document.querySelector('.frl-stage').getBoundingClientRect();
        const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const k = img.width / stage.width;
        return pts.map(([x, y]) => [...g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3));
    }, { shot, pts });
}

test.describe('solar flux rope simulator: predicted eruptions + the rotating Sun', () => {
    test.setTimeout(180_000);
    let errors;
    test.beforeEach(async ({ page }) => {
        errors = [];
        page.on('console', (m) => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text()); });
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.addInitScript(() => {
            try {
                localStorage.setItem('pp_consent_v1', JSON.stringify(
                    { strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 }));
            } catch (e) { /* ignore */ }
        });
    });

    test('predicted ropes join a live train, are labelled, and their odds join the headline', async ({ page }) => {
        await mockFeeds(page, { cmes: (now) => [
            { time: new Date(now - 8 * 3600e3).toISOString(), cme_id: 'LIVE-A', most_accurate: true, speed_km_s: 900,
              latitude_deg: 0, longitude_deg: 85, half_angle_deg: 25, earth_directed: false, note: '' },
        ] });
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('h1')).toHaveText('Solar Flux Rope Simulator');
        await expect(page.locator('#frl-mode')).toHaveText(/1 CME ELSEWHERE · \+\d PREDICTED/, { timeout: 40_000 });

        // The train: one catalogued rope first, predicted ones after, each tagged.
        const s = await page.evaluate(() => ({
            cmes: window.__frlSim.cmes().map((c) => ({ p: !!c.predicted, region: c.region, lon: c.lonDeg, lat: c.latDeg, flareMs: c.flareMs, t: Date.parse(c.timeIso) })),
            ropes: window.__frlSim.ropes().map((r) => ({ lon: r.lonDeg, off: r.launchOffsetS })),
            n: window.__frlSim.scenario().events.length,
        }));
        expect(s.cmes[0].p).toBe(false);
        const pred = s.cmes.filter((c) => c.p);
        expect(pred.length).toBeGreaterThan(0);
        expect(pred.length).toBeLessThanOrEqual(5);
        expect(pred.every((c) => c.t > Date.now() - 60e3), 'every predicted rope launches after now').toBe(true);
        await expect(page.locator('#frl-train .frl-role.predicted')).toHaveCount(pred.length);
        await expect(page.locator('#frl-train')).toHaveText(/not yet erupted · AR 490[12]/);
        await expect(page.locator('#frl-mode-note')).toHaveText(/predicted/);

        // Launched from where the region will have ROTATED to: west of where
        // it is today by ~13°/day × the lead time (never today's longitude).
        const today = { 4901: -25, 4902: 5 };
        for (const c of pred) {
            // A report's positions are valid at 24:00 UT of its observed_date
            // (hero-sun-model REPORT_VALID_H, measured 2026-12-24), so a flare
            // earlier today sits EAST of the reported longitude.
            const days = (c.flareMs - new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime()) / 86400e3 - 1;
            const drift = c.lon - today[c.region];
            expect(Math.abs(drift - 13.1 * days), `AR ${c.region}: ${drift.toFixed(1)}° in ${days.toFixed(2)} d`).toBeLessThan(0.6 + 0.4 * Math.abs(days));
        }

        // The outlook panel: rates, this future's events, the odds over futures.
        await expect(page.locator('#frl-outlook-panel')).toHaveAttribute('data-state', 'ok');
        await expect(page.locator('#frl-outlook')).toHaveText(/AR 4901/);
        await expect(page.locator('#frl-outlook [data-pred-event]')).toHaveCount(s.n);
        await expect(page.locator('#frl-outlook-odds')).toHaveText(/Over \d+ sampled futures/, { timeout: 90_000 });
        await expect(page.locator('#frl-outlook')).toHaveText(/no forecast made this way has been scored/);

        // The headline is the blend, and says what it is made of.
        await expect(page.locator('#frl-blend')).toHaveAttribute('data-blended', '1');
        await expect(page.locator('#frl-blend')).toHaveText(/treated as independent/);
        const blended = parseFloat(await page.locator('#frl-s-phit').innerText());
        const odds = await page.evaluate(() => window.__frlSim.predOdds());
        expect(odds.pHit).toBeGreaterThan(0.05);
        expect(blended).toBeGreaterThanOrEqual(Math.round(odds.pHit * 100) - 1);

        // NEGATIVE CONTROL: predictions off ⇒ the catalogued CME alone, no blend.
        await page.locator('#frl-pred').uncheck();
        await expect(page.locator('#frl-mode')).toHaveText(/^LIVE · EARTH CORRIDOR QUIET · 1 CME ELSEWHERE$/, { timeout: 40_000 });
        await expect(page.locator('#frl-train .frl-role.predicted')).toHaveCount(0);
        await expect(page.locator('#frl-blend')).toHaveText('');
        const alone = parseFloat(await page.locator('#frl-s-phit').innerText());
        expect(alone).toBeLessThan(blended);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('nothing in flight: one possible future plays; another draw differs; the Sun turns with the clock', async ({ page }) => {
        await mockFeeds(page, { cmes: () => [] });
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('#frl-mode')).toHaveText(/NO CME IN FLIGHT · \d PREDICTED — ONE POSSIBLE FUTURE/, { timeout: 40_000 });
        await expect(page.locator('#frl-mode-note')).toHaveText(/one possible future/);
        await expect(page.locator('#frl-s-arr')).toHaveText('none in flight');

        // THE SUN IS IN THE SCENE (no inset): in the close-up its disc is
        // bright and warm at the centre of where the page says it is drawn,
        // and three radii out it is not (the control point).
        await expect(page.locator('#frl-sun')).toHaveCount(0);
        await page.evaluate(() => { const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click(); });
        await page.locator('#frl-cam-sun').click();
        // The camera FLIES there (eased on wall time); wait until it has arrived.
        await page.waitForFunction(() => window.__frlSim.shot() === null, null, { timeout: 30_000 });
        await page.waitForTimeout(800);
        const sun = await page.evaluate(() => window.__frlSim.sunPx());
        expect(sun.r).toBeGreaterThan(25);
        const px = await stagePixels(page, [[sun.x - 0.45 * sun.r, sun.y - 0.5 * sun.r], [sun.x + 3 * sun.r, sun.y - 2.2 * sun.r]]);
        expect(px[0][0], `sun disc ${px[0]}`).toBeGreaterThan(170);
        expect(px[0][0] - px[0][2], 'warm').toBeGreaterThan(40);
        expect(px[1][0], `off the disc ${px[1]}`).toBeLessThan(120);
        await page.locator('#frl-cam-all').click();

        // ROTATION: hold the clock, scrub one day on — each region has moved
        // west by its latitude's rate; a launched rope has NOT moved.
        const at = async (h) => {
            await page.evaluate((hh) => {
                const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click();
                const t = document.getElementById('frl-time'); t.value = hh; t.dispatchEvent(new Event('input'));
            }, h);
            await page.waitForFunction((hh) => Math.abs(window.__frlSim.cursorH() - hh) < 1e-6 && window.__frlSim.helio(), h);
            await page.waitForTimeout(300);
            return page.evaluate(() => {
                const H = window.__frlSim.helio();
                return {
                    regions: Object.fromEntries(H.frame.regions.map((r) => [r.region, r.lonDeg])),
                    l0: H.frame.l0Deg,
                    pred: H.predicted.map((p) => ({ dir: p.dir, launched: p.launched, apexAu: p.apexAu })),
                };
            });
        };
        const a = await at(30), b = await at(54);
        const wrap = (d) => ((d + 540) % 360) - 180;
        const d1 = wrap(b.regions['4901'] - a.regions['4901']), d2 = wrap(b.regions['4902'] - a.regions['4902']);
        expect(d1, `AR 4901 moved ${d1.toFixed(2)}° in a day`).toBeGreaterThan(12.5);
        expect(d1).toBeLessThan(13.6);
        expect(d2, 'the higher-latitude region turns more slowly').toBeLessThan(d1);
        expect(wrap(b.l0 - a.l0), 'the Carrington grid turns too').toBeLessThan(-12.9);
        expect(a.pred[0].launched && b.pred[0].launched).toBe(true);
        expect(b.pred[0].apexAu).toBeGreaterThan(a.pred[0].apexAu);
        expect(b.pred[0].dir.every((v, i) => v === a.pred[0].dir[i]), 'a rope keeps its launch direction').toBe(true);

        // Another possible future is a different draw of the same rates.
        const before = await page.evaluate(() => window.__frlSim.scenario().events.map((e) => e.id).join());
        await page.locator('#frl-reroll').click();
        await expect.poll(() => page.evaluate(() => window.__frlSim.scenario().events.map((e) => e.id).join()), { timeout: 40_000 }).not.toBe(before);
        await expect(page.locator('#frl-outlook')).toHaveText(/draw 2/);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('rope shape: legs at the catalogued half-angle; the older circle is the switch and the control', async ({ page }) => {
        const cmes = (now) => [
            { time: new Date(now - 40 * 3600e3).toISOString(), cme_id: 'LIVE-W', most_accurate: true, speed_km_s: 900,
              latitude_deg: 0, longitude_deg: 0, half_angle_deg: 30, earth_directed: true, note: '' },
        ];
        await mockFeeds(page, { cmes });
        await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('#frl-mode')).toHaveText(/1 CME IN FLIGHT/, { timeout: 40_000 });
        await page.locator('#frl-pred').uncheck();
        await expect(page.locator('#frl-mode')).toHaveText(/^LIVE · 1 CME IN FLIGHT$/, { timeout: 40_000 });
        await page.evaluate(() => { const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click(); });
        await expect(page.locator('#frl-width')).toBeChecked();
        await expect(page.locator('#frl-shape-note')).toHaveText(/catalogued half-angle/);
        expect(await page.evaluate(() => window.__frlSim.ropes()[0].axisHalfDeg)).toBe(30);

        // The rope is DRAWN where the kernel's axis is: the flank of the
        // axis (ψ = π/2) is lit. The same screen point under the circle
        // shape is empty sky, because the circle's flank is elsewhere.
        await page.waitForTimeout(1500);
        const at = await page.evaluate(() => window.__frlSim.axisPx(0, Math.PI / 2));
        const lum = (p) => 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2];
        const narrow = lum((await stagePixels(page, [[at.x, at.y]]))[0]);
        await page.locator('#frl-width').uncheck();
        await expect(page.locator('#frl-shape-note')).toHaveText(/circle through the Sun/);
        await page.waitForFunction(() => window.__frlSim.ropes()[0].axisHalfDeg === 90);
        await page.evaluate(() => { const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click(); });
        await page.waitForTimeout(1500);
        const circle = lum((await stagePixels(page, [[at.x, at.y]]))[0]);
        expect(narrow, `flank lit ${narrow} vs circle ${circle}`).toBeGreaterThan(circle + 25);
        // And the circle's own flank is lit under the circle.
        const atC = await page.evaluate(() => window.__frlSim.axisPx(0, Math.PI / 2));
        expect(Math.hypot(atC.x - at.x, atC.y - at.y)).toBeGreaterThan(20);
        expect(lum((await stagePixels(page, [[atC.x, atC.y]]))[0])).toBeGreaterThan(circle + 25);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });
});
