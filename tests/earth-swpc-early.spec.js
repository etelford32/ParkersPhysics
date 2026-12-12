/**
 * earth-swpc-early.spec.js — an SWPC update that lands while EarthView's page
 * module is still SUSPENDED at its top-level IndexedDB await must not throw,
 * and its Kp must survive into the page.
 *
 * Why: the SWPC feed starts early (swFeed.start() sits right after the
 * verdict card's boot, 2026-12-07), so on a LIVE network its first
 * 'swpc-update' can arrive during `await wxGridHistory.open()` — before
 * `_currentKp`, `magnetosphere` and the rest of the handler's state exist.
 * A `let _currentKp = 2` there threw "Cannot access '_currentKp' before
 * initialization" (seen 2026-12-11 against a dev server that could reach
 * NOAA). The hermetic gates never saw it: offline, the feed's first update
 * comes too late, and the other specs swallow the live feed. The fix is in
 * earth.html: `var _currentKp` assigned only if unset, and the SWPC handler
 * keeps the state at once and REPLAYS the newest early update when the module
 * finishes (`_swpcHandlerReady`).
 *
 * How the gate forces the race (no stopwatch): an init script holds
 * `indexedDB.open('weather_grid_v1')` — the open behind THAT await — for
 * HOLD_MS before forwarding it to the real one, and dispatches a planted
 * Kp 8 update from inside the held window. It records that the module had
 * not finished at that moment (`window.__evLastSw`, assigned below the
 * await, is still undefined). Every later 'swpc-update' (the real feed) is
 * swallowed in the capture phase so the planted Kp is the one the page keeps.
 *
 * The SAME held window then receives every OTHER event a listener above the
 * await can hear and something outside the module can send early (`EARLY_EVENTS`:
 * the storm feed and its scrubber, the pressure-level feed, the DEM inset) —
 * probed 2026-12-11, all clean, so this is insurance for the next listener
 * moved up beside the verdict card. A listener added above the await whose
 * event can fire before the module finishes belongs in that list.
 * `weather-validation-residual` is deliberately absent: its only sender is
 * built BELOW the await, so it cannot arrive early (and a synthetic detail
 * without `model_id` throws in `_refreshProvRows` for reasons of its own).
 *
 * The NEGATIVE CONTROL serves earth.html with the old code put back (a
 * `let`, and no deferral in the handler) — a text patch that THROWS if it no
 * longer applies — and must produce a "before initialization" page error.
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const HOLD_MS = 2500;
const PLANT_KP = 8;
// lat 61: Kp 8 ⇒ "Likely visible now"; the default Kp 2 ⇒ "Needs Kp ≥ 6".
const HOME = { lat: 61.2, lon: -149.9, city: 'Anchorage' };

// [target, event, detail] — fired, in order, inside the held await after the
// planted SWPC update. Details are the senders' real shapes (minimal).
const EARLY_EVENTS = [
    ['window',   'storm-update', { status: 'live', storms: [
        { id: 'early-a', name: 'EARLY A', basin: 'ATLANTIC', classification: 'HU',
          lat: 15, lon: -60, intensityKt: 100, pressureHpa: 960, movementDir: 300,
          movementKt: 10, hemisphere: 'N', source: 'nhc', lastUpdate: '2026-12-11T00:00:00Z' },
    ] }],
    ['window',   'storm-scrub-change', { hours: 12 }],
    ['document', 'temp-volume-update', {}],
    ['document', 'temp-volume-error',  {}],
    ['document', 'earth-dem-clear',    {}],
];

function initScript({ holdMs, kp, home, early }) {
    localStorage.setItem('ppx_user_location', JSON.stringify(home));
    window.__early = { dispatched: false, moduleFinishedAtDispatch: null, held: 0, fired: [] };

    // Swallow every swpc-update except the planted one (capture listener on
    // window, registered before the page's own — the harness scar).
    window.addEventListener('swpc-update', (e) => {
        if (!e.detail?.__planted) e.stopImmediatePropagation();
    }, true);

    const plant = () => {
        window.__early.moduleFinishedAtDispatch = typeof window.__evLastSw === 'function';
        window.__early.dispatched = true;
        window.dispatchEvent(new CustomEvent('swpc-update', { detail: {
            __planted: true, kp, updated: Date.now(),
            solar_wind: { bz: -20, speed: 750, density: 12, bt: 25 },
        } }));
        for (const [target, name, detail] of early) {
            const midBoot = typeof window.__evLastSw !== 'function';
            (target === 'window' ? window : document)
                .dispatchEvent(new CustomEvent(name, { detail }));
            window.__early.fired.push({ name, midBoot });
        }
    };

    const realOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
        if (name !== 'weather_grid_v1') return realOpen.call(this, name, version);
        window.__early.held++;
        const self = this;
        // A stand-in request: earth.html's WeatherHistory sets on* handlers
        // after open() returns; they are forwarded from the real request once
        // the hold ends.
        const fake = { onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null,
                       result: undefined, error: null };
        setTimeout(plant, 50);
        setTimeout(() => {
            const req = realOpen.call(self, name, version);
            for (const ev of ['success', 'error', 'blocked', 'upgradeneeded']) {
                req['on' + ev] = (e) => {
                    try { fake.result = req.result; } catch { /* not ready */ }
                    try { fake.error = req.error; } catch { /* not ready */ }
                    fake['on' + ev]?.({ target: req, oldVersion: e.oldVersion, newVersion: e.newVersion });
                };
            }
        }, holdMs);
        return fake;
    };
}

async function boot(page, { patchHtml = null, early = [] } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    if (patchHtml) {
        await page.route(/\/earth\.html(\?.*)?$/, async (route) => {
            const res = await route.fetch();
            route.fulfill({ response: res, body: patchHtml(await res.text()) });
        });
    }
    await page.addInitScript(initScript, { holdMs: HOLD_MS, kp: PLANT_KP, home: HOME, early });
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__early?.dispatched === true, null, { timeout: 60_000 });
    return errors;
}

test('an SWPC update during the IndexedDB await throws nothing and its Kp is kept', async ({ page }) => {
    const errors = await boot(page);
    // The module must finish booting (the hook below the await appears).
    await page.waitForFunction(() => typeof window.__evLastSw === 'function', null, { timeout: 120_000 });
    const early = await page.evaluate(() => window.__early);
    expect(early.held).toBe(1);
    // The update really landed mid-boot.
    expect(early.moduleFinishedAtDispatch).toBe(false);

    // The planted state is the page's state, and the replayed handler ran
    // with it: the location's aurora readout uses Kp 8, not the default 2.
    expect(await page.evaluate(() => window.__evLastSw()?.kp)).toBe(PLANT_KP);
    await expect(page.locator('#loc-aurora')).toContainText('Likely visible now', { timeout: 30_000 });

    expect(errors.filter((m) => /before initialization|is not defined/.test(m))).toEqual([]);
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: the old let + undeferred handler throws a TDZ error', async ({ page }) => {
    const patch = (html) => {
        const swap = (s, from, to) => {
            if (!s.includes(from)) throw new Error(`negative-control patch no longer applies: ${from}`);
            return s.replace(from, to);
        };
        let s = swap(html, 'var _currentKp;\nif (_currentKp === undefined) _currentKp = 2;', 'let _currentKp = 2;');
        s = swap(s, 'if (!_swpcHandlerReady) { _swpcPendingEvt = e; return; }', '');
        return s;
    };
    const errors = await boot(page, { patchHtml: patch });
    await expect.poll(() => errors.some((m) => /before initialization/.test(m)),
        { timeout: 30_000 }).toBe(true);
});

test('every other early-reachable event during the IndexedDB await throws nothing', async ({ page }) => {
    const errors = await boot(page, { early: EARLY_EVENTS });
    await page.waitForFunction(() => typeof window.__evLastSw === 'function', null, { timeout: 120_000 });
    const early = await page.evaluate(() => window.__early);
    // Every event was really delivered while the module was still suspended.
    expect(early.fired.map((f) => f.name)).toEqual(EARLY_EVENTS.map((e) => e[1]));
    expect(early.fired.every((f) => f.midBoot)).toBe(true);
    // Let the deferred SWPC replay and the first frames run before judging.
    await page.waitForTimeout(3000);
    expect(errors).toEqual([]);
});
