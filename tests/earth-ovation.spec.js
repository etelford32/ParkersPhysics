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
import { boot, canvasShot, frames, setSun } from './helpers/earthview-harness.mjs';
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
                expect(dbl).toBeGreaterThan(20);        // 115 until the clouds and air of 2026-12-27, 40 since; the control reads 1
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

    // THE ANALYSIS LAYER (2026-12-11): contours, the layer row's numbers and the
    // hover readout are js/ovation-analysis.js on the SAME bytes the globe
    // draws. Planted: 60 % on 74–82° N, 10–170° E, 0 elsewhere — so the 10 %
    // edge is the crossing between node 73 (0) and 74 (60): 73 + 10/60.
    // CONTROL: the grid route down → no contours, no numbers, and the hover
    // row says the oval is the Kp model instead of quoting a probability.
    for (const mode of ['ovation', 'kp-control']) {
        test(`contours, numbers and hover read NOAA's grid (${mode})`, async ({ page }) => {
            const state = { down: mode === 'kp-control', plant: 'east' };
            const errors = await boot(page, '?verdict=0', { clouds: false, routes: gridRoute(state) });
            await page.evaluate(() => {
                const el = document.getElementById('lyr-aurora');
                if (!el.checked) { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); }
            });
            await page.evaluate(() => window.__evOvation().refresh());
            await page.evaluate(() => window.__evTestPose({ pos: [0, 3.6, 0.9], look: [0, 0, 0], up: [0, 0, -1] }));
            const st = await page.evaluate(() => window.__evOvation());
            const detailHidden = await page.locator('#lyr-aurora-detail').evaluate((el) => el.hidden);
            const stats = await page.locator('#lyr-aurora-stats').textContent();

            // Contour pixels: the frame with contours on minus contours off.
            // By COLOUR, on the canvas itself: the lines are as bright as the oval they cross. The 30 and 50 % lines are
            // yellow and red, which nothing else at the pole is; the curtains flicker between the two shots, green and violet.
            const isoSet = (on) => page.evaluate((on) => { const iso = document.getElementById('lyr-aurora-iso'); iso.checked = on; iso.dispatchEvent(new Event('change', { bubbles: true })); }, on);
            await isoSet(false); const without = (await canvasShot(page)).img;
            await isoSet(true); const withIso = (await canvasShot(page)).img;
            const red = ({ data }) => { let n = 0; for (let o = 0; o < data.length; o += 4) if (data[o] > 200 && data[o] - data[o + 2] > 60) n++; return n; };
            const contourPx = red(withIso) - red(without);

            // Hover: find a screen point over the planted ring and one over the
            // empty mirror ring, move the real mouse there, read #ct-readouts.
            const targets = await page.evaluate(() => {
                const pts = window.__evFrameGrid(6).map(([x, y]) => [x, y]);
                const picks = window.__evPickMany(pts);
                const find = (lonLo, lonHi) => {
                    let best = null;
                    picks.forEach((p, k) => {
                        if (!p || p[0] < 76.5 || p[0] > 79.5 || p[1] < lonLo || p[1] > lonHi) return;
                        const d = Math.abs(p[0] - 78) + Math.abs(p[1] - (lonLo + lonHi) / 2) / 10;
                        if (!best || d < best.d) best = { d, ndc: pts[k], ll: p.slice(0, 2) };
                    });
                    return best;
                };
                const r = document.getElementById('c').getBoundingClientRect();
                const css = (b) => b && { x: r.left + (b.ndc[0] + 1) / 2 * r.width,
                    y: r.top + (1 - (b.ndc[1] + 1) / 2) * r.height, ll: b.ll };
                return { in: css(find(60, 120)), out: css(find(-120, -60)) };
            });
            const hover = async (t) => {
                // A synthetic mousemove (page.mouse.move blocks on a starved
                // software renderer); the page resolves it in its own frame loop.
                await page.evaluate(({ x, y }) => document.getElementById('c').dispatchEvent(
                    new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true })), t);
                await frames(page, 2);
                return page.locator('#ct-readouts [data-rd="aurora"]').textContent().catch(() => null);
            };
            console.log(`[ovation-analysis ${mode}] measured; hovering`);
            const hIn = targets.in ? await hover(targets.in) : null;
            const hOut = targets.out ? await hover(targets.out) : null;
            console.log(`[ovation-analysis ${mode}]`, JSON.stringify({ contours: st.contours, contourPx,
                detailHidden, stats, edge: st.summary?.N?.edge10 && { median: st.summary.N.edge10.median,
                    lat: st.summary.N.edge10.lat }, targets, hIn, hOut }));

            expect(errors).toEqual([]);
            expect(targets.in && targets.out).toBeTruthy();
            if (mode === 'ovation') {
                expect(st.contours.visible).toBe(true);
                expect(st.contours.segments[10]).toBeGreaterThan(100);
                expect(st.contours.segments[50]).toBeGreaterThan(100);
                expect(contourPx).toBeGreaterThan(200);   // redder than the oval under them
                expect(detailHidden).toBe(false);
                expect(st.summary.N.peak.p).toBe(60);
                expect(Math.abs(st.summary.N.edge10.median - (73 + 10 / 60))).toBeLessThan(1e-9);
                expect(st.summary.S.peak).toBeNull();
                expect(stats).toMatch(/N\s*peak 60 % at 74\.0°N/);
                expect(stats).toMatch(/S\s*no aurora/);
                expect(await page.evaluate(() => window.__evOvation().probabilityAt(78, 90))).toBe(60);
                expect(await page.evaluate(() => window.__evOvation().probabilityAt(78, -90))).toBe(0);
                expect(hIn).toMatch(/60 % aurora probability/);
                expect(hOut).toMatch(/< 1 % aurora probability/);
            } else {
                expect(st.contours.visible).toBe(false);
                expect(contourPx).toBeLessThan(40);
                expect(detailHidden).toBe(true);
                expect(hIn).toMatch(/Kp model — no probability/);
                expect(hIn).not.toMatch(/%/);
            }
        });
    }
});
