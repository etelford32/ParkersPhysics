// flux-rope-camera.spec.js — the Solar Flux Rope Simulator's camera shots
// (flux-rope-live.html over js/flux-rope/camera-shots.js) in the browser.
//   · the page opens FOLLOWING the train: the Sun, Earth and the lead rope
//     stay inside the stage as the clock runs out to +70 h;
//   · a drag on the stage releases the camera (the page may start a flight,
//     the reader's hand wins) — and from then on the clock does not move it;
//   · a named shot flies there and ends; double-click follows the train again;
//   · predicted ropes are drawn ghosted, catalogued ones are not.
// Feeds are mocked. The geometry itself is node-gated
// (tests/flux-rope-camera-shots.mjs).

import { test, expect } from '@playwright/test';

const ENV_NOISE = /Failed to load resource|ERR_TUNNEL|ERR_FAILED|ERR_NAME|Supabase|dynamically imported module|501/;

async function boot(page) {
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
    const row = (region, lat, lon, m, x) => ({ region, observed_date: day,
        location: `${lat >= 0 ? 'N' : 'S'}${String(Math.abs(lat)).padStart(2, '0')}${lon >= 0 ? 'W' : 'E'}${String(Math.abs(lon)).padStart(2, '0')}`,
        latitude_deg: lat, stonyhurst_lon_deg: lon, area: 600, spot_class: 'Ekc', mag_class: 'Beta-Gamma-Delta',
        c_flare_probability: 99, m_flare_probability: m, x_flare_probability: x });
    const cmes = [
        { time: new Date(now - 30 * 3600e3).toISOString(), cme_id: 'LIVE-A', most_accurate: true, speed_km_s: 780, latitude_deg: -6, longitude_deg: 8, half_angle_deg: 34, earth_directed: true, note: '' },
        { time: new Date(now - 14 * 3600e3).toISOString(), cme_id: 'LIVE-B', most_accurate: true, speed_km_s: 1250, latitude_deg: 4, longitude_deg: -12, half_angle_deg: 40, earth_directed: true, note: '' }];
    await page.addInitScript(() => {
        try { localStorage.setItem('pp_consent_v1', JSON.stringify({ strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 })); } catch (e) { /* ignore */ }
    });
    await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
    await page.route('**/api/noaa/**', (r) => r.abort());
    await page.route('**/api/cme/**', (r) => r.abort());
    await page.route('**/api/flux-rope/**', (r) => r.abort());
    await page.route('**/api/noaa/regions**', (r) => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ data: { regions: [row(4901, -12, -25, 95, 60), row(4902, 18, 5, 90, 40)] } }) }));
    await page.route('**/api/donki/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { cmes } }) }));
    await page.goto('/flux-rope-live.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => /LIVE/.test(document.getElementById('frl-mode')?.textContent || ''), null, { timeout: 90_000 });
    // Hold the clock: every check below sets the hour itself.
    await page.evaluate(() => { const play = document.getElementById('frl-play'); if (play.textContent.includes('❚')) play.click(); });
}
const seek = (page, h) => page.evaluate((hh) => { const t = document.getElementById('frl-time'); t.value = hh; t.dispatchEvent(new Event('input')); }, h);
/** Where the Sun, Earth and each launched rope's apex are drawn, as fractions of the stage. */
const framed = (page) => page.evaluate(() => {
    const sim = window.__frlSim, v = sim.view(), cam = v._camera();
    const w = v.overlay.width, h = v.overlay.height;
    const f = (p) => { const c = v._project(p, cam); return c ? [c[0] / w, c[1] / h] : null; };
    const sc = sim.shotScene();
    return { sun: f([0, 0, 0]), earth: f([1, 0, 0]), dist: v.cam.dist, yaw: v.cam.yaw, shot: sim.shot(),
        apex: sc.ropes.filter((r) => r.launched && Math.hypot(...r.apex) < 1.7).map((r) => f(r.apex)) };
});
const inside = (p) => p && p[0] > 0.02 && p[0] < 0.98 && p[1] > 0.02 && p[1] < 0.98;
/** Wait until the follow has settled on its goal (two equal reads). */
async function settle(page) {
    let last = null;
    for (let i = 0; i < 60; i++) {
        const now = await framed(page);
        if (last && Math.abs(now.dist - last.dist) < 2e-3 && Math.abs(now.sun[0] - last.sun[0]) < 2e-3) return now;
        last = now;
        await page.waitForTimeout(400);
    }
    return last;
}

test.describe('solar flux rope simulator: camera shots', () => {
    test.setTimeout(240_000);
    let errors;
    test.beforeEach(async ({ page }) => {
        errors = [];
        page.on('console', (m) => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text()); });
        page.on('pageerror', (e) => errors.push(String(e)));
    });

    test('opens following the train; a drag releases it; shots fly and end; double-click follows again', async ({ page }) => {
        await boot(page);
        const dock = page.locator('#frl-shots button');
        await expect(dock).toHaveCount(5);
        await expect(page.locator('#frl-cam-all')).toHaveAttribute('aria-pressed', 'true');

        // FOLLOW: at +20 h and at +70 h everything the shot frames is inside the stage.
        await seek(page, 20);
        const early = await settle(page);
        expect(early.shot).toBe('train');
        expect(inside(early.sun) && inside(early.earth) && early.apex.every(inside), JSON.stringify(early)).toBe(true);
        await seek(page, 70);
        const late = await settle(page);
        expect(inside(late.sun) && inside(late.earth) && late.apex.length > 0 && late.apex.every(inside), JSON.stringify(late)).toBe(true);
        // …and it got there by MOVING: the train at +70 h needs a wider frame.
        expect(late.dist).toBeGreaterThan(early.dist + 0.1);

        // A DRAG RELEASES IT. From then on the clock does not move the camera
        // (the control for the follow: same seek, camera still).
        const box = await page.locator('#frl-gl').boundingBox();
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.5 + 60, box.y + box.height * 0.4, { steps: 4 });
        await page.mouse.up();
        await expect(page.locator('#frl-cam-all')).toHaveAttribute('aria-pressed', 'false');
        const freed = await framed(page);
        expect(freed.shot).toBe(null);
        expect(Math.abs(freed.yaw - late.yaw)).toBeGreaterThan(0.2);
        await seek(page, 20);
        await page.waitForTimeout(1500);
        const still = await framed(page);
        expect(Math.abs(still.dist - freed.dist)).toBeLessThan(1e-9);
        expect(Math.abs(still.yaw - freed.yaw)).toBeLessThan(1e-9);

        // A ONE-SHOT flight ends by itself and holds nothing.
        await page.locator('#frl-shots button[data-shot="earth"]').click();
        await page.waitForFunction(() => window.__frlSim.shot() === null, null, { timeout: 30_000 });
        const atEarth = await framed(page);
        expect(inside(atEarth.earth) && inside(atEarth.sun)).toBe(true);
        expect(atEarth.dist).toBeLessThan(0.8);
        await expect(page.locator('#frl-shots button[aria-pressed="true"]')).toHaveCount(0);

        // Riding the lead rope is a follow: pressed, and the nose is near the middle.
        await seek(page, 34);
        await page.locator('#frl-shots button[data-shot="nose"]').click();
        await expect(page.locator('#frl-shots button[data-shot="nose"]')).toHaveAttribute('aria-pressed', 'true');
        const nose = await settle(page);
        const lead = nose.apex.reduce((a, b) => (a && Math.hypot(a[0] - 0.5, a[1] - 0.5) < Math.hypot(b[0] - 0.5, b[1] - 0.5) ? a : b), null);
        expect(Math.hypot(lead[0] - 0.5, lead[1] - 0.5), JSON.stringify(nose.apex)).toBeLessThan(0.2);
        // The wheel releases it too.
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.mouse.wheel(0, 120);
        await expect(page.locator('#frl-shots button[data-shot="nose"]')).toHaveAttribute('aria-pressed', 'false');

        // Double-click: follow the train again.
        await page.locator('#frl-gl').dblclick({ position: { x: box.width * 0.5, y: box.height * 0.5 } });
        await expect(page.locator('#frl-cam-all')).toHaveAttribute('aria-pressed', 'true');
        const back = await settle(page);
        expect(inside(back.sun) && inside(back.earth)).toBe(true);
        expect(errors, errors.join('\n')).toEqual([]);
    });

    test('predicted ropes are handed to the view as ghosts with an identity colour; catalogued ropes are solid', async ({ page }) => {
        await boot(page);
        const st = await page.evaluate(() => {
            const sim = window.__frlSim, pred = new Set(sim.predicted());
            return sim.view().ropes.map((r, i) => ({ ghost: !!r.ghost, pred: pred.has(i), tint: r.tint }));
        });
        expect(st.length).toBeGreaterThan(2);
        expect(st.some((r) => r.pred)).toBe(true);
        for (const r of st) {
            expect(r.ghost).toBe(r.pred);
            expect(Array.isArray(r.tint) && r.tint.length === 3 && r.tint.every((v) => v >= 0 && v <= 1)).toBe(true);
        }
        // Predictions off ⇒ no ghost is drawn (the control).
        await page.locator('#frl-pred').uncheck();
        await page.waitForFunction(() => window.__frlSim.predicted().length === 0, null, { timeout: 60_000 });
        expect(await page.evaluate(() => window.__frlSim.view().ropes.some((r) => r.ghost))).toBe(false);
        expect(errors, errors.join('\n')).toEqual([]);
    });
});
