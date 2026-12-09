/**
 * tests/earth-ovation.spec.js — EarthView draws NOAA's OVATION map WHERE
 * NOAA put it, not a Kp ring.
 * ═══════════════════════════════════════════════════════════════════════════
 * Until 2026-12-09 the aurora oval (shell + surface glow) was a Kp FORMULA:
 * a ring of fixed width at 72° − Kp·17/9, the same at every longitude. It now
 * reads /api/noaa/aurora-grid's complete `band` (js/ovation-grid.js). This
 * gate measures that in PIXELS:
 *
 *   A probability is planted in ONE longitude half of the polar cap (lat
 *   74–82° N, east 10–170° E) and then in the MIRROR half (west). The light
 *   the aurora layer adds (layer on − layer off, one synchronous evaluate so
 *   the curtains' u_time is frozen) is summed over each half, classified per
 *   sample by the page's own analytic pick (__evPickMany). The Sun breaks
 *   east/west symmetry, so the claim is a DOUBLE ratio:
 *       (E/W light with the east planted) ÷ (E/W light with the west planted)
 *   — the Sun's share cancels, the map's share does not.
 *
 *   OVATION: the double ratio is large (the light follows the planting).
 *   CONTROL: the grid route answers 503 → the page falls back to the Kp
 *   ring, says "Kp model" on the layer row, and the double ratio is ~1.
 *
 * Hermetic (every host but localhost aborted; the grid route stubbed).
 * Run with --workers=1 on the sandbox.
 */
import { test, expect } from '@playwright/test';
import { boot, frames, setSun } from './helpers/earthview-harness.mjs';
import { encodeBand } from '../js/ovation-grid.js';

/** NOAA-shaped grid: lonEast 0..359, lat −90..90, prob % from `fn`. */
function grid(fn) {
    const c = [];
    for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) c.push([lon, lat, fn(lon, lat)]);
    return c;
}
const RING = (lat) => lat >= 74 && lat <= 82;
const PLANT = {
    east: grid((lon, lat) => (RING(lat) && lon >= 10 && lon <= 170 ? 60 : 0)),
    west: grid((lon, lat) => (RING(lat) && lon >= 190 && lon <= 350 ? 60 : 0)),
};

function gridRoute(state) {
    return [{
        match: /\/api\/noaa\/aurora-grid/,
        handle: (route) => {
            if (state.down) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' });
            const body = { data: { updated: new Date().toISOString(), band: encodeBand(PLANT[state.plant]), cells_dropped: 0 } };
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        },
    }];
}

/** Light added by the aurora layer in each half of the 58–88° N cap, averaged over phases. */
async function halves(page, phases = 3) {
    const acc = { east: 0, west: 0 };
    for (let i = 0; i < phases; i++) {
        await frames(page, 3);
        const r = await page.evaluate(() => {
            // The live feed can still land between evaluates (today's real Kp
            // 0.7 gates the Kp ring off entirely), so the gate's state is put
            // back inside the same synchronous block that measures.
            const base = window.__evLastSw?.() ?? {};
            window.dispatchEvent(new CustomEvent('swpc-update', { detail: { ...base, __gate: true,
                kp: 4, aurora_power_north: 40, aurora_power_south: 40, aurora_power_source: 'gate',
                derived: { ...(base.derived ?? {}), aurora_north_norm: 0.7, aurora_south_norm: 0.7 } } }));
            const layer = (on) => {
                const el = document.getElementById('lyr-aurora');
                if (el.checked !== on) { el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true })); }
            };
            layer(false);
            const off = window.__evFrameGrid(6);
            layer(true);
            const on = window.__evFrameGrid(6);
            const picks = window.__evPickMany(on.map(([x, y]) => [x, y]));
            const out = { east: 0, west: 0 };
            picks.forEach((p, k) => {
                if (!p || p[0] < 58 || p[0] > 88) return;
                const add = on[k][2] - off[k][2];
                if (p[1] >= 15 && p[1] <= 165) out.east += add;
                else if (p[1] >= -165 && p[1] <= -15) out.west += add;
            });
            return out;
        });
        acc.east += r.east / phases; acc.west += r.west / phases;
    }
    return acc;
}

async function measure(page, state, plant) {
    state.plant = plant;
    await page.evaluate(() => window.__evOvation().refresh());
    const st = await page.evaluate(() => window.__evOvation());
    return { st, light: await halves(page) };
}

test.describe('EarthView aurora is NOAA\'s map', () => {
    test.setTimeout(480_000);

    for (const mode of ['ovation', 'kp-control']) {
        test(`light follows the planted oval (${mode})`, async ({ page }) => {
            const state = { down: mode === 'kp-control', plant: 'east' };
            const errors = await boot(page, '?verdict=0', { clouds: false, routes: gridRoute(state) });
            await page.evaluate(() => {
                const el = document.getElementById('lyr-aurora');
                if (!el.checked) { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); }
            });
            // A moderate night on the feed (Kp 4, 40 GW) so the Kp control has a
            // ring to draw; only the gate's own states reach the handler after.
            await page.evaluate(() => {
                const base = window.__evLastSw?.() ?? {};
                window.addEventListener('swpc-update', (e) => { if (!e.detail?.__gate) e.stopImmediatePropagation(); }, { capture: true });
                window.dispatchEvent(new CustomEvent('swpc-update', { detail: { ...base, __gate: true,
                    kp: 4, aurora_power_north: 40, aurora_power_south: 40, aurora_power_source: 'gate',
                    derived: { ...(base.derived ?? {}), aurora_north_norm: 0.7, aurora_south_norm: 0.7 } } }));
            });
            // Polar night from above the north pole (Sun at −22°, December).
            await page.evaluate(() => window.__evTestPose({ pos: [0, 3.6, 0.9], look: [0, 0, 0], up: [0, 0, -1] }));
            const s = [1, -0.4, 0], sl = Math.hypot(...s);
            await setSun(page, s.map((v) => v / sl));

            const E = await measure(page, state, 'east');
            const W = await measure(page, state, 'west');
            const label = await page.locator('#lyr-aurora-src').textContent();
            // +1 on every sum: an exactly empty half must not make 0/0 or x/0.
            const dbl = ((E.light.east + 1) / (E.light.west + 1)) / ((W.light.east + 1) / (W.light.west + 1));
            console.log(`[ovation ${mode}]`, JSON.stringify({ label, E: E.light, W: W.light, doubleRatio: dbl,
                on: [E.st.on, W.st.on], peak: E.st.peak }));

            expect(errors).toEqual([]);
            if (mode === 'ovation') {
                expect(E.st.on).toBe(1);
                expect(E.st.peak).toBe(60);
                expect(label).toMatch(/NOAA OVATION/);
                // The light goes where the probability is.
                expect(E.light.east).toBeGreaterThan(0);
                expect(W.light.west).toBeGreaterThan(0);
                expect(dbl).toBeGreaterThan(100);
            } else {
                expect(E.st.on).toBe(0);
                expect(label).toMatch(/Kp model.*feed down/);
                // The ring is drawn, and ignores the planting.
                expect(E.light.east + E.light.west).toBeGreaterThan(1000);
                expect(dbl).toBeGreaterThan(0.7);
                expect(dbl).toBeLessThan(1.4);
            }
        });
    }
});
