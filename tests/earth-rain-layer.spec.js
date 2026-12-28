/**
 * earth-rain-layer.spec.js — EarthView's "Rain odds (weeks)" globe layer
 * (js/earth-rain-layer.js over /api/climalytix/rain-gauges + js/earth-rain-model.js).
 *
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx playwright test tests/earth-rain-layer.spec.js --workers=1 --trace off
 *
 * The route is mocked with the cross-language fixture (tests/fixtures/precip/gauge-weeks/,
 * written by gauge_weeks.py) re-dated so NOW falls in week 1; the calibration is the REAL
 * baked file. The arithmetic is node-gated (tests/earth-rain-model.mjs); this pins:
 *   1. OFF at boot, nothing fetched before the first enable; enabling draws every gauge with
 *      the KERNEL's class colour and size (refused gauges not drawn);
 *   2. it sits between the clouds (≤ 3.2) and the wind trails (3.31) in render order;
 *   3. the week FOLLOWS the time slider (scrub into week 2 → week 2's calls), and a picked
 *      week holds;
 *   4. hovering a drawn gauge prints its calibrated odds and the two numbers they came from;
 *   5. NEGATIVE CONTROL: no run published ⇒ the error pip and the note say why, nothing drawn.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const PROD = JSON.parse(readFileSync(new URL('./fixtures/precip/gauge-weeks/product.json', import.meta.url)));
const DAY = 86_400_000;

function product(now) {
    const runMs = Math.floor(now / DAY) * DAY - DAY;          // yesterday 00 UT: now is lead day 1
    const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
    const weeks = [1, 2, 3, 4].map((w) => ({ week: w, from: iso(runMs + (7 * (w - 1) + 1) * DAY), to: iso(runMs + 7 * w * DAY) }));
    return { ...PROD, weeks, run: new Date(runMs).toISOString().slice(0, 16) + 'Z', runMs,
             source: 'climalytix-gefs', role: 'archive', freshness: 'fresh', age_seconds: Math.round((now - runMs) / 1000) };
}

async function boot(page, { gauges = 'ok' } = {}) {
    const errors = [], hits = { rain: 0 };
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/open-meteo\.com|api\/donki|swpc\.noaa|services\.swpc/, (r) => r.abort());
    await page.route('**/api/climalytix/rain-gauges*', (r) => {
        hits.rain++;
        if (gauges === 'down') {
            return r.fulfill({ json: { schema: 'climalytix.gauge-weeks.v1', source: 'climalytix-gefs', freshness: 'expired',
                reasons: ['no_run_published'], n: 0, gauges: null } });
        }
        return r.fulfill({ json: product(Date.now()) });
    });
    await page.goto('/earth.html', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rainLayer, null, { timeout: 90_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
    return { errors, hits };
}

async function enable(page) {
    await page.evaluate(() => {
        const r = document.getElementById('lyr-rotate');
        if (r) { r.checked = false; r.dispatchEvent(new Event('change', { bubbles: true })); }
        const el = document.getElementById('lyr-rain');
        el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true }));
    });
}

test.describe('EarthView rain odds layer', () => {
    test.describe.configure({ timeout: 240_000 });

    test('lazy; every gauge drawn with the kernel\'s class; between clouds and wind; follows the slider\'s week', async ({ page }) => {
        const { errors, hits } = await boot(page);
        await expect(page.locator('#lyr-rain')).not.toBeChecked();
        await page.waitForTimeout(1500);
        expect(hits.rain, 'nothing fetched before the first enable').toBe(0);
        await expect(page.locator('#rain-note')).toBeHidden();
        await enable(page);
        await page.waitForFunction(() => !!window.__rainLayer.calls, null, { timeout: 60_000 });
        // Its key is beside its switch: the menu's Forecast tab, "Show on the globe".
        await page.evaluate(() => {
            const p = document.getElementById('layer-panel');
            if (p.classList.contains('panel-minimized')) document.querySelector('[data-minimize-btn="layer-panel"]').click();
            window.__evMenu.showTab('forecast');
            document.getElementById('evm-tools').open = true;
        });
        await expect(page.locator('#rain-note')).toBeVisible();

        const s = await page.evaluate(async () => {
            const L = window.__rainLayer;
            const M = await import('/js/earth-rain-model.js');
            const size = L._points.geometry.attributes.aSize.array, col = L._points.geometry.attributes.aColor.array;
            let bad = 0;
            for (let i = 0; i < L.data.n; i++) {
                const k = L.calls.cls[i];
                if (size[i] !== Math.fround(M.dotPx(k, L.calls.top[i]))) bad++;
                const rgb = M.DOT_RGB[k] && M.sceneColorFor([...M.DOT_RGB[k]], 1.15);
                if (rgb && Math.abs(col[3 * i] - Math.fround(rgb[0])) > 1e-6) bad++;
            }
            return { n: L.data.n, drawn: L._points.geometry.attributes.position.count, week: L.week.week, state: L.week.state,
                     bad, counts: L.calls.counts, order: L._points.renderOrder, refusedZero: [...L.calls.cls].every((k, i) => k !== 0 || size[i] === 0),
                     note: document.getElementById('rain-note-line').textContent,
                     pip: document.querySelector('.lyr-status[data-layer="rain"]')?.title ?? '' };
        });
        expect(s.drawn).toBe(s.n);
        expect(s.state).toBe('in');
        expect(s.week, 'now is lead day 1 of this run → week 1').toBe(1);
        expect(s.bad, 'every dot carries the kernel\'s colour and size').toBe(0);
        expect(s.refusedZero, 'a refused gauge is not drawn').toBe(true);
        expect(s.counts.wetter + s.counts.drier, 'week 1 makes real calls on this fixture').toBeGreaterThan(0);
        expect(s.order).toBeGreaterThan(3.2);
        expect(s.order).toBeLessThan(3.31);
        expect(s.note).toMatch(/GEFS \d{4}-\d{2}-\d{2} · week 1 \(/);
        expect(s.pip).toMatch(/wetter/);

        // Scrub into week 2 with the slider's own events: the layer follows.
        const w2 = await page.evaluate(() => {
            const L = window.__rainLayer, el = document.getElementById('tc-scrub');
            const t = L.data.runMs + 10 * 86_400_000;
            // walk the slider until the time bus reaches day 10 (the slider's mapping is the page's)
            const lo = +el.min, hi = +el.max;
            for (let k = 0; k <= 400; k++) {
                el.value = String(lo + (hi - lo) * k / 400);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                if (window._earthTimeBus.getState().simTimeMs >= t) break;
            }
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return window._earthTimeBus.getState().simTimeMs - L.data.runMs;
        });
        expect(w2 / DAY).toBeGreaterThan(7);
        await page.waitForFunction(() => window.__rainLayer.week.week === 2, null, { timeout: 20_000 });
        await expect(page.locator('#rain-note-line')).toContainText('week 2');
        // A picked week holds whatever the slider does.
        await page.selectOption('#rain-week', '3');
        await page.waitForFunction(() => window.__rainLayer.week.week === 3 && window.__rainLayer.week.fixed, null, { timeout: 10_000 });
        await expect(page.locator('#rain-note-line')).toContainText('no call this far out');
        expect(errors).toEqual([]);
    });

    test('hover prints a gauge\'s calibrated odds and the numbers they came from', async ({ page }) => {
        const { errors } = await boot(page);
        await enable(page);
        await page.waitForFunction(() => !!window.__rainLayer.calls, null, { timeout: 60_000 });
        // a called gauge; fly the camera over it and wait for the fly-in to stop
        const i = await page.evaluate(() => {
            const L = window.__rainLayer;
            let best = -1;
            for (let k = 0; k < L.data.n; k++) {
                if (L.calls.cls[k] === 0 || L.calls.cls[k] === 4) continue;
                if (Math.abs(L.data.lat[k]) > 60) continue;
                if (best < 0 || L.calls.top[k] > L.calls.top[best]) best = k;
            }
            window.flyToLatLon(L.data.lat[best], L.data.lon[best]);
            return best;
        });
        expect(i, 'a called gauge').toBeGreaterThanOrEqual(0);
        // the floating panels cover the middle of a 1280×720 globe; this test is about the dots
        await page.addStyleTag({ content: '#storm-watch-panel, #feed-error-banner, #layer-panel, #wx-panel { display:none !important; }' });
        await page.waitForFunction((k) => (window.__rainAtIndex(k)?.facing ?? 0) > 0.99, i, { timeout: 60_000 });
        for (let k = 0; k < 40; k++) {
            const a = await page.evaluate((j) => window.__rainAtIndex(j), i);
            await page.waitForTimeout(700);
            const b = await page.evaluate((j) => window.__rainAtIndex(j), i);
            if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) break;
        }
        const tip = page.locator('#rain-tip');
        for (let k = 0; k < 6; k++) {
            const p = await page.evaluate((j) => window.__rainAtIndex(j), i);
            const under = await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return e?.tagName === 'CANVAS' ? 'CANVAS' : `${e?.tagName}#${e?.id}.${e?.className}`; }, p);
            expect(under, 'the gauge is not under page chrome').toBe('CANVAS');
            await page.mouse.move(p.x, p.y);
            await page.waitForTimeout(500);
            if ((await page.evaluate(() => window.__rainLayer._hi)) === i) break;
        }
        await expect(tip).toBeVisible({ timeout: 5000 });
        const d = await page.evaluate(() => window.__rainLayer.describe(window.__rainLayer._hi));
        const pct = (x) => `${Math.round(x * 100)}%`;
        await expect(page.locator('#rain-tip-name')).toHaveText(d.outlook.phrase);
        await expect(page.locator('#rain-tip-odds')).toHaveText(`Drier ${pct(d.outlook.below)} · near ${pct(d.outlook.near)} · wetter ${pct(d.outlook.above)}`);
        await expect(page.locator('#rain-tip-amounts')).toContainText(`vs this gauge's normal`);
        await expect(page.locator('#rain-tip-hint')).toContainText(`Gauge ${d.id}`);
        expect(errors).toEqual([]);
    });

    test('NEGATIVE CONTROL: no run published says so and draws nothing', async ({ page }) => {
        const { errors } = await boot(page, { gauges: 'down' });
        await enable(page);
        await page.waitForFunction(() => document.getElementById('rain-note-line').textContent.includes('unavailable'), null, { timeout: 60_000 });
        await expect(page.locator('#rain-note-line')).toContainText('no_run_published');
        const s = await page.evaluate(() => ({ calls: window.__rainLayer.calls, points: !!window.__rainLayer._points,
            pip: document.querySelector('.lyr-status[data-layer="rain"]')?.className ?? '' }));
        expect(s.calls).toBeNull();
        expect(s.points).toBe(false);
        expect(s.pip).toMatch(/st-error/);
        expect(errors).toEqual([]);
    });
});
