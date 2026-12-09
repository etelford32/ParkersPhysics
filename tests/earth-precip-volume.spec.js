/**
 * earth-precip-volume.spec.js — EarthView's rain shafts + virga
 * (js/precip-shafts.js over js/weather-derived.js).
 *
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx playwright test tests/earth-precip-volume.spec.js --workers=1 --trace off
 *
 * The arithmetic is node-gated (tests/weather-derived.mjs). This pins, in the page:
 *   1. routing: the layer is ticked by default but drawn only at a marching
 *      governor tier (a software rasteriser is not one) or when the reader
 *      ticks it by hand; it reads the SAME weather/cloud/wind entries as the
 *      clouds; it sits under the clouds (2.95 < 3.0) and under the wind trails;
 *   2. the shader's kernel, run ON THE GPU for a planted column, gives the JS
 *      kernel's surviving mass at every depth (dry desert drizzle → virga;
 *      humid rain → reaches the ground); the no-evaporation control reaches
 *      the ground in the same desert air;
 *   3. the DRAWN shaft, seen side-on, ends where the kernel says: at the
 *      ground in humid air, at base − evaporation depth in dry air — and the
 *      no-evaporation control (u_no_evap) draws the dry shaft to the ground,
 *      which the virga assertion must reject.
 */
import { test, expect } from '@playwright/test';

async function boot(page) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/open-meteo\.com|api\/donki|swpc\.noaa|services\.swpc/, (r) => r.abort());
    await page.goto('/earth.html', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__precipShafts && !!window.__evTestPose, null, { timeout: 90_000 });
    await page.evaluate(() => {
        document.querySelector('.pp-consent-banner')?.remove();
        const r = document.getElementById('lyr-rotate');
        if (r) { r.checked = false; r.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    return { errors };
}

const DRY   = { tC: 35, rhPct: 15, rateMmH: 1 };     // desert afternoon drizzle
const MOIST = { tC: 26, rhPct: 65, rateMmH: 8 };     // humid shower, base ~0.9 km

test.describe('EarthView rain shafts', () => {
    test.describe.configure({ timeout: 300_000 });

    test('routing, shared inputs, render order, and the GPU kernel against the JS kernel', async ({ page }) => {
        const { errors } = await boot(page);
        await expect(page.locator('#lyr-shafts')).toBeChecked();
        const st0 = await page.evaluate(() => window.__precipShafts.state());
        expect(st0.visible, 'drawn by default only at a marching governor tier').toBe(st0.quality > 0.45);

        const shared = await page.evaluate(() => window.__precipShafts.sharesCloudInputs());
        expect(shared, 'shafts read the clouds\' own weather, cloud and wind entries').toBe(true);

        const ro = await page.evaluate(() => window.__precipShafts.renderOrders());
        expect(ro.shafts).toBeLessThan(ro.cloudQuad);
        expect(ro.shafts).toBeLessThan(ro.cloudDecal);
        expect(ro.shafts).toBeLessThan(ro.trails);

        // A hand tick forces them on below the marching tier; unticking hides them.
        await page.evaluate(() => { const s = document.querySelector('[data-lyr-section="surface"]'); s?.classList.remove('collapsed'); });
        await page.locator('#lyr-shafts').uncheck();
        expect((await page.evaluate(() => window.__precipShafts.state())).visible).toBe(false);
        await page.locator('#lyr-shafts').check();
        const st1 = await page.evaluate(() => window.__precipShafts.state());
        expect(st1.byHand && st1.visible, 'a hand tick draws them').toBe(true);
        await expect(page.locator('.lyr-status[data-layer="shafts"]')).toHaveClass(/st-loaded/);

        // The GPU runs the shader's own kernel; compare with the JS kernel.
        const prof = await page.evaluate(async ({ DRY, MOIST }) => {
            const W = await import('/js/weather-derived.js');
            const P = window.__precipShafts;
            const out = {};
            for (const [k, c, noEvap] of [['dry', DRY, false], ['moist', MOIST, false], ['ctrl', DRY, true]]) {
                const g = P.gpuProfile({ ...c, noEvap, n: 64 });
                const base = W.cloudBaseKm(c.tC, c.rhPct), evap = W.evaporationDepthKm(c.tC, c.rhPct, c.rateMmH, base);
                let maxErr = 0;
                for (const s of g) maxErr = Math.max(maxErr, Math.abs(s.mass - (noEvap ? 1 : W.survivingMass(s.depthKm, evap))));
                out[k] = { ground: g[g.length - 1].mass, maxErr, baseGpu: g[0].baseKm, base,
                           virga: g[g.length - 1].mass <= 0, jsVirga: W.shaftProfile(c).virga };
            }
            return out;
        }, { DRY, MOIST });
        for (const k of ['dry', 'moist']) {
            expect(prof[k].maxErr, `${k}: GPU mass vs JS kernel`).toBeLessThan(2e-3);
            expect(Math.abs(prof[k].baseGpu - prof[k].base)).toBeLessThan(2e-3);
        }
        expect(prof.dry.virga && prof.dry.jsVirga, 'desert drizzle is virga on the GPU and in JS').toBe(true);
        expect(prof.moist.ground, 'humid rain reaches the ground').toBeGreaterThan(0.5);
        expect(prof.ctrl.virga, 'NEGATIVE CONTROL: without evaporation the same desert drizzle reaches the ground').toBe(false);
        expect(errors, 'no page errors').toEqual([]);
    });

    test('the drawn shaft ends at the ground, or as virga where the kernel says', async ({ page }) => {
        const { errors } = await boot(page);
        await page.evaluate(() => { const b = document.getElementById('lyr-shafts'); b.checked = true; });
        await page.evaluate(() => { window.__precipShafts.layer.setVisible(true); });

        const LAT = 10, LON = 20;
        // Camera 8° east of a NARROW planted column, just above it, looking
        // at it horizontally: screen rows are altitude. The column's texels
        // reach ~1° toward the camera, so every expected row is bracketed
        // between the column's centre and that near edge.
        await page.evaluate(({ LAT, LON }) => {
            const rot = window.__precipShafts.earthRot();
            const dir = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const n = dir(LAT, LON), m = dir(LAT, LON + 8);
            const R = 1.025;
            window.__evTestPose({ pos: m.map(v => v * R), look: n.map(v => v * R), up: m, fov: 40 });
        }, { LAT, LON });
        await page.waitForTimeout(2500);   // let the exaggeration ramp follow the camera

        const measure = async (col, noEvap = false) => page.evaluate(async ({ LAT, LON, col, noEvap }) => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const P = window.__precipShafts;
            P.plant({ lat: LAT, lon: LON, radiusDeg: 1.0, ...col });
            const res = P.soloRows({ x0: 0.42, x1: 0.58, noEvap });
            const exag = P.state().exag;               // what soloRows just drew with
            // Project points on the column axis (and 1° toward the camera,
            // toward the camera — 2°, the reach of the planted 1° texels under
            // bilinear filtering) to target rows.
            const rot = P.earthRot();
            const dirW = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const rowOf = (altKm, dLon = 0) => {
                const r = A.radiusForAltitude(altKm, exag);
                const v = P.ndc(dirW(LAT, LON + dLon).map(q => q * r));
                return (v[1] * 0.5 + 0.5) * res.h;
            };
            const prof = W.shaftProfile(col);
            let lowest = -1;
            for (let i = 0; i < res.h; i++) if (res.rows[i] > 0.5) { lowest = i; break; }
            const bottomKm = prof.virga ? prof.baseKm - prof.evapDepthKm : 0;
            P.plant(null);
            return { exag, h: res.h, lowest,
                     ground: [rowOf(0, 2), rowOf(0, 0)], base: rowOf(prof.baseKm),
                     predicted: [rowOf(bottomKm, 2), rowOf(bottomKm, 0)],
                     anyAlpha: Math.max(...res.rows), prof: { base: prof.baseKm, evap: prof.evapDepthKm, virga: prof.virga } };
        }, { LAT, LON, col, noEvap });

        const moist = await measure(MOIST);
        const dry   = await measure(DRY);
        const ctrl  = await measure(DRY, true);
        console.log('moist', JSON.stringify(moist));
        console.log('dry', JSON.stringify(dry));
        console.log('ctrl', JSON.stringify(ctrl));

        expect(moist.anyAlpha, 'a planted shower is drawn').toBeGreaterThan(0.5);
        const span = dry.base - dry.ground[1];          // the desert column: base ~3.8 km
        expect(span, 'the column spans rows on screen').toBeGreaterThan(40);
        const tol = Math.max(3, 0.08 * span);
        const within = (row, [a, b]) => row >= Math.min(a, b) - tol && row <= Math.max(a, b) + tol;
        // Humid shower: reaches the ground.
        expect(within(moist.lowest, moist.ground), `shower reaches the ground (row ${moist.lowest} vs ${moist.ground})`).toBe(true);
        // Desert drizzle: ends ABOVE the ground, at base − evaporation depth.
        expect(dry.prof.virga).toBe(true);
        expect(dry.lowest - Math.max(...dry.ground), 'virga: the drawn shaft stops above the ground').toBeGreaterThan(0.15 * span);
        expect(within(dry.lowest, dry.predicted), `it stops where the kernel says (row ${dry.lowest} vs ${dry.predicted})`).toBe(true);
        // NEGATIVE CONTROL: no evaporation — the same desert column reaches
        // the ground, so both virga assertions above would reject it.
        expect(within(ctrl.lowest, ctrl.ground), `control reaches the ground (row ${ctrl.lowest} vs ${ctrl.ground})`).toBe(true);
        expect(ctrl.lowest - Math.max(...ctrl.ground)).toBeLessThan(0.15 * span);
        expect(errors, 'no page errors').toEqual([]);
    });
});
