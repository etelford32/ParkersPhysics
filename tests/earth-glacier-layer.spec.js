/**
 * earth-glacier-layer.spec.js — the Glaciers layer on EarthView (earth.html)
 * ═══════════════════════════════════════════════════════════════════════════
 *   npx playwright test tests/earth-glacier-layer.spec.js --workers=1
 *
 * The archive is the real committed data/glaciers/*; nothing upstream is called. Pins:
 *   1. OFF at boot and NOTHING fetched until the first enable (the Volcanoes rule);
 *      enabling draws all glaciers and the pip states the archive date;
 *   2. flown to 600 km over Great Aletsch (?at=), hovering its marker shows the engine's
 *      numbers from the summary — not Rhône's or Mer de Glace's, ~50 px away — and a tap
 *      pins the deep link into glacier-watch.html?g=aletsch;
 *   3. PIXEL picking: a bare-canvas spot ≥ 40 px from every marker picks nothing, and a
 *      tap there releases the pin (a pinned tip takes pointer events for its link, so the
 *      spot is chosen by elementFromPoint, never a fixed offset that can land on the tip);
 *   4. the flowline dots MOVE between frames, and the flowline toggle hides them (and
 *      asking for flowlines switches the layer on);
 *   6. ICE-SHEET FLOW (js/glacier-ice-sheets.js): off and unfetched at boot; on, the readout
 *      under the pointer is the kernel's speed and the pixel is the key's colour for that
 *      speed after the ACES output pass (layer off = the globe again); a missing map = error.
 *   5. NEGATIVE CONTROL: a missing summary turns the pip to error with the reason, draws
 *      nothing and throws nothing — never a quiet, healthy-looking empty layer.
 */
import { test, expect } from '@playwright/test';

async function boot(page, { url = '/earth.html', summary = true } = {}) {
    const hits = { summary: 0, index: 0 };
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api.open-meteo.com/**', r => r.fulfill({ json: { hourly: { time: [] }, daily: { time: [] } } }));
    await page.route('**/air-quality-api.open-meteo.com/**', r => r.fulfill({ json: { hourly: { time: [], us_aqi: [] } } }));
    if (!summary) await page.route('**/data/glaciers/summary.json', r => r.fulfill({ status: 404, body: 'not found' }));
    page.on('request', req => {
        if (req.url().includes('/data/glaciers/summary.json')) hits.summary++;
        if (req.url().includes('/data/glaciers/glaciers.json')) hits.index++;
    });
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__glacierLayer, null, { timeout: 45_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    return { hits, errors };
}

async function enable(page) {
    await page.evaluate(() => {
        const r = document.getElementById('lyr-rotate');
        if (r) { r.checked = false; r.dispatchEvent(new Event('change', { bubbles: true })); }
        const el = document.getElementById('lyr-glaciers');
        el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true }));
    });
}

test.describe('EarthView glacier layer', () => {
    // earth.html boots slowly on a software rasteriser (CLAUDE.md: its loads exceed 60 s
    // budgets in the sandbox); the assertions are unchanged, only the budget is.
    test.describe.configure({ timeout: 180_000 });

    test('off at boot, lazy archive, all glaciers on enable', async ({ page }) => {
        const { hits, errors } = await boot(page);
        await expect(page.locator('#lyr-glaciers')).not.toBeChecked();
        expect(await page.evaluate(() => window.__glacierLayer.group.visible)).toBe(false);
        await page.waitForTimeout(1500);
        expect(hits.summary + hits.index, 'glacier archive not fetched before the first enable').toBe(0);
        await enable(page);
        await page.waitForFunction(() => !!window.__glacierLayer.summary, null, { timeout: 30_000 });
        const s = await page.evaluate(() => ({
            n: window.__glacierLayer.summary.glaciers.length, asOf: window.__glacierLayer.summary.as_of,
            count: document.getElementById('glaciers-count').textContent,
            pip: document.querySelector('.lyr-status[data-layer="glaciers"]')?.title ?? '',
        }));
        expect(s.n).toBeGreaterThanOrEqual(25);
        expect(s.count).toContain(String(s.n));
        expect(s.pip).toContain(`as of ${s.asOf}`);
        expect(s.pip).toMatch(/below detection/);
        expect(errors).toEqual([]);
    });

    test('hover shows the engine numbers; tap pins the deep link; picking is in pixels', async ({ page }) => {
        const { errors } = await boot(page, { url: '/earth.html?at=46.48,8.03,600' });
        await enable(page);
        await page.waitForFunction(() => !!window.__glacierLayer.summary, null, { timeout: 30_000 });
        await page.waitForFunction(() => (window.__glacierAtCenter('aletsch')?.facing ?? 0) > 0.995, null, { timeout: 30_000 });
        await page.waitForTimeout(800);
        const t = await page.evaluate(() => window.__glacierAtCenter('aletsch'));
        const onCanvas = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, t);
        expect(onCanvas, 'the Aletsch marker is not under page chrome').toBe('CANVAS');
        await page.mouse.move(t.x, t.y);
        const tip = page.locator('#glacier-tip');
        await expect(tip).toBeVisible({ timeout: 5000 });
        await expect(page.locator('#glacier-tip-name')).toHaveText('Great Aletsch Glacier');
        const { want, asOf } = await page.evaluate(() => ({ want: window.__glacierLayer.summary.glaciers.find(g => g.id === 'aletsch'), asOf: window.__glacierLayer.summary.as_of }));
        await expect(page.locator('#glacier-tip-pairs')).toContainText(`${want.pairs_year} satellite pairs`);
        await expect(page.locator('#glacier-tip-mb')).toContainText('WGMS');
        await expect(page.locator('#glacier-tip-hint')).toContainText(`as of ${asOf}`);

        await page.mouse.click(t.x, t.y);
        await expect(tip).toHaveClass(/pinned/);
        expect(await page.locator('#glacier-tip-hint a').getAttribute('href')).toBe('glacier-watch.html?g=aletsch');

        // pixel picking: 40 px off the marker is empty globe for this layer — a tap there
        // releases the pin, and hovering there shows no glacier
        // earth.html drops a second tap inside 400 ms as the click echo of the first
        // (_onPrimaryTap's dedup); a human second tap comes later than that
        await page.waitForTimeout(600);
        // a pinned tip takes pointer events (its link must be clickable) and sits below-right
        // of the tap, so find a spot ≥ 40 px from EVERY marker that is bare canvas
        const away = await page.evaluate(({ x, y }) => {
            const L = window.__glacierLayer, cam = [];
            for (let i = 0; i < L.summary.glaciers.length; i++) { const p = window.__glacierAtCenter(L.summary.glaciers[i].id); if (p) cam.push(p); }
            for (const [dx, dy] of [[0, -90], [-90, 0], [90, -90], [-90, -90], [0, 120], [150, 0]]) {
                const px = x + dx, py = y + dy;
                if (document.elementFromPoint(px, py)?.tagName !== 'CANVAS') continue;
                if (cam.every(m => Math.hypot(m.x - px, m.y - py) >= 40)) return { x: px, y: py };
            }
            return null;
        }, t);
        expect(away, 'a bare-canvas spot away from every glacier marker').toBeTruthy();
        await page.mouse.click(away.x, away.y);
        await expect(tip).not.toHaveClass(/pinned/);
        await page.mouse.move(away.x, away.y);
        await expect(tip).toBeHidden();
        expect(errors).toEqual([]);
    });

    test('flowline dots move; the flow toggle hides them and switches the layer on', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => { const f = document.getElementById('lyr-glacier-flow'); f.checked = false; f.dispatchEvent(new Event('change')); f.checked = true; f.dispatchEvent(new Event('change')); });
        await page.waitForFunction(() => window.__glacierLayer.group.visible && !!window.__glacierLayer._dots, null, { timeout: 30_000 });
        const a = await page.evaluate(() => Array.from(window.__glacierLayer._dotPos.slice(0, 30)));
        await page.waitForTimeout(1200);
        const b = await page.evaluate(() => Array.from(window.__glacierLayer._dotPos.slice(0, 30)));
        expect(a.some((v, i) => Math.abs(v - b[i]) > 1e-7), 'dots advanced along the flowlines').toBe(true);
        await page.evaluate(() => { const f = document.getElementById('lyr-glacier-flow'); f.checked = false; f.dispatchEvent(new Event('change')); });
        expect(await page.evaluate(() => [window.__glacierLayer._lines.visible, window.__glacierLayer._dots.visible])).toEqual([false, false]);
    });

    test('NEGATIVE CONTROL: a missing summary says so and draws nothing', async ({ page }) => {
        const { errors } = await boot(page, { summary: false });
        await enable(page);
        await page.waitForFunction(() => document.getElementById('glaciers-count').textContent === 'error', null, { timeout: 30_000 });
        const s = await page.evaluate(() => ({
            pip: document.querySelector('.lyr-status[data-layer="glaciers"]')?.title ?? '',
            drawn: window.__glacierLayer.group.children.length,
        }));
        expect(s.pip).toMatch(/glacier archive unavailable: HTTP 404/);
        expect(s.drawn).toBe(0);
        expect(errors).toEqual([]);
    });
    // ── Ice-sheet flow (js/glacier-ice-sheets.js) ────────────────────────────
    const iceOn = (page, on = true) => page.evaluate((on) => {
        const r = document.getElementById('lyr-rotate');
        if (r) { r.checked = false; r.dispatchEvent(new Event('change', { bubbles: true })); }
        const el = document.getElementById('lyr-ice-sheets'); el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true }));
    }, on);

    test('ice-sheet flow: off and unfetched at boot; on, Antarctica is drawn and the readout is the kernel\'s speed', async ({ page }) => {
        let fetched = 0;
        page.on('request', req => { if (req.url().includes('/data/glaciers/icesheets/')) fetched++; });
        const { errors } = await boot(page, { url: '/earth.html?at=-78,95,7000' });
        await expect(page.locator('#lyr-ice-sheets')).not.toBeChecked();
        await page.waitForTimeout(1500);
        expect(fetched, 'nothing of the flow maps is fetched before the first enable').toBe(0);
        expect(await page.evaluate(() => window.__evIceSheets().status)).toBe('off');
        // a point of measured ice near the middle of the canvas, found with the layer's own sampler after it loads
        await iceOn(page);
        await page.waitForFunction(() => window.__evIceSheets().status === 'loaded', null, { timeout: 60_000 });
        await expect(page.locator('#ice-sheets-count')).toHaveText('2 sheets');
        await page.waitForTimeout(2500);
        const probe = await page.evaluate(() => {
            const c = document.getElementById('c'), r = c.getBoundingClientRect(), E = window.__evIceSheets();
            // an even patch: at the sheet's edge a few pixels hold several speeds, and a mean of them is no speed's colour
            const even = (x, y, v) => [[-6, 0], [6, 0], [0, -6], [0, 6], [-5, -5], [5, 5], [-5, 5], [5, -5]].every(([a, b]) => { const n = E.at(x + a, y + b); return n && Math.abs(Math.log(n.v / v)) < 0.4; });
            for (let dy = -120; dy <= 120; dy += 20) for (let dx = -200; dx <= 200; dx += 20) {
                const x = r.left + r.width / 2 + dx, y = r.top + r.height / 2 + dy;
                if (document.elementFromPoint(x, y) !== c) continue;
                const h = E.at(x, y);
                if (h && h.sheet === 'antarctica' && Number.isFinite(h.v) && h.v < 30 && even(x, y, h.v)) return { x, y, v: h.v, kernel: E.layer.sample(h.lat, h.lon).v, lat: h.lat };
            }
            return null;
        });
        expect(probe, 'slow measured Antarctic ice is under the view').not.toBeNull();
        expect(probe.v).toBe(probe.kernel);
        expect(probe.lat).toBeLessThan(-65);
        // hover: the readout names the sheet and a speed
        await page.mouse.move(probe.x + 3, probe.y + 3); await page.mouse.move(probe.x, probe.y);
        await expect(page.locator('#ice-tip')).toBeVisible({ timeout: 10_000 });
        await expect(page.locator('#ice-tip-name')).toHaveText('Antarctic Ice Sheet');
        await expect(page.locator('#ice-tip-speed')).toContainText('m/yr');
        // round the pole the readout is the MODEL's and says so; with the model off it carries none (control)
        const pole = await page.evaluate(() => { const L = window.__evIceSheets().layer, a = L.sample(-89.6, 20); L.setModel(false); const b = L.sample(-89.6, 20); L.setModel(true);
            return { v: a.v, mv: a.model?.v, method: a.model?.text.method, gap: a.gap, off: b.model }; });
        expect(Number.isNaN(pole.v)).toBe(true); expect(pole.gap).toBe(true);
        expect(pole.mv).toBeGreaterThan(1); expect(pole.mv).toBeLessThan(100); expect(pole.method).toContain('Modelled, not measured');
        expect(pole.off).toBeNull();
        // drawn: the pixel changes when the layer is switched off (NEGATIVE CONTROL: off = the globe's own map)
        await page.mouse.move(5, 5);
        const mean = async () => page.evaluate(async ([x, y]) => {
            const c = document.getElementById('c'), r = c.getBoundingClientRect(), k = c.width / r.width;
            const off = document.createElement('canvas'); off.width = c.width; off.height = c.height;
            await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => { off.getContext('2d').drawImage(c, 0, 0); res(); })));
            const d = off.getContext('2d').getImageData(Math.round((x - r.left) * k) - 3, Math.round((y - r.top) * k) - 3, 7, 7).data; let R = 0, G = 0, B = 0;
            for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; }
            return [R, G, B].map(v => v / (d.length / 4));
        }, [probe.x, probe.y]);
        const on = await mean();
        await iceOn(page, false);
        await page.waitForTimeout(800);
        const off = await mean();
        console.log('EV ICE PIXEL', JSON.stringify({ on, off, v: probe.v }));
        // the pixel on screen is the KEY's colour for that speed: the layer's colours survive the ACES output pass
        const want = await page.evaluate(async (v) => { const m = await import('./js/glacier-ice-sheets.js'); return m.iceRampColor(m.rampPos(v)); }, probe.v);
        expect(Math.max(...on.map((c, i) => Math.abs(c - want[i]))), `drawn ${on.map(Math.round)} vs the key's ${want.map(Math.round)}`).toBeLessThan(28);
        expect(Math.abs(on[0] - off[0]) + Math.abs(on[1] - off[1]) + Math.abs(on[2] - off[2]), 'layer off: the pixel is the globe again').toBeGreaterThan(25);
        await expect(page.locator('#ice-tip')).toBeHidden();
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: a missing ice-sheet flow map turns the pip to error and draws nothing', async ({ page }) => {
        await page.route('**/data/glaciers/icesheets/index.json', r => r.fulfill({ status: 404, body: 'gone' }));
        const { errors } = await boot(page);
        await iceOn(page);
        await page.waitForFunction(() => window.__evIceSheets().status === 'error', null, { timeout: 60_000 });
        await expect(page.locator('#ice-sheets-count')).toHaveText('error');
        expect(await page.evaluate(() => window.__evIceSheets().layer.group.children.length)).toBe(0);
        expect(errors).toEqual([]);
    });
});
