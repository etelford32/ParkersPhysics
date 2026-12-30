/**
 * earth-precip-volume.spec.js — EarthView's rain shafts + virga
 * (js/precip-shafts.js over js/weather-derived.js).
 *
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx playwright test tests/earth-precip-volume.spec.js --workers=1 --trace off
 *
 * The arithmetic is node-gated (tests/weather-derived.mjs). This pins, in the page:
 *   1. routing: the layer is ticked by default and drawn on every cloud
 *      path — on a software rasteriser the decal one, from the composite
 *      shell, 10 steps at quarter resolution; it reads the SAME weather/cloud/wind entries as the
 *      clouds; it sits under the clouds (2.95 < 3.0) and under the wind trails;
 *   2. the shader's kernel, run ON THE GPU for a planted column, gives the JS
 *      kernel's surviving mass at every depth (dry desert drizzle → virga;
 *      humid rain → reaches the ground); the no-evaporation control reaches
 *      the ground in the same desert air;
 *   3. the DRAWN shaft, seen side-on, ends where the kernel says: at the
 *      ground in humid air, at base − evaporation depth in dry air — and the
 *      no-evaporation control (u_no_evap) draws the dry shaft to the ground,
 *      which the virga assertion must reject;
 *   4. THE LOW DECK STANDS ON THE LCL: the 3-D cloud march, rendered alone
 *      side-on over a planted desert column (LCL 3.8 km) and a humid one
 *      (0.9 km), puts the bottom of the low cloud at each column's LCL —
 *      the same base the rain shafts hang from. NEGATIVE CONTROL: the fixed
 *      deck (u_lcl_base 0, the `?cloudbase=fixed` A/B) draws both at the old
 *      0.4–2.0 km étage, which the "tracks the LCL" probe must reject.
 */
import { test, expect } from '@playwright/test';
import { rememberOpen, setLayer } from './helpers/earth-panels.mjs';

async function boot(page) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/open-meteo\.com|api\/donki|swpc\.noaa|services\.swpc/, (r) => r.abort());
    await rememberOpen(page, { layers: true });
    // stackfan=1: these gates measure rows of a shaft against the kernel, and the
    // fanned-out stack (what the altitude layers draw) is their magnifying glass.
    // Our own route reads NOAA from the server: a real cloud top over the planted column lowers its base.
    await page.route(/\/api\/imagery\/gmgsi/, (r) => r.fulfill({ status: 503, body: '' }));
    await page.goto('/earth.html?stackfan=1', { waitUntil: 'load' });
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
        expect(st0.visible, 'drawn by default on every cloud path').toBe(true);
        // A software rasteriser draws the decal clouds: the shafts follow them.
        expect(st0.mode, 'decal mode on the 2-D cloud path').toBe('decal');
        // Which decal shell is drawn is the quality governor's call (split
        // shells at its top tier, the composite below) — both are bent.
        expect([0, 1], 'hanging from a decal shell (split low or composite)').toContain(st0.decalMode);
        expect(st0.decalBend, 'which is bent to the cloud base').toBe(1);
        expect(st0.steps, 'the cheaper decal march').toBe(10);
        expect(st0.scale, '…at quarter resolution').toBe(0.25);

        const shared = await page.evaluate(() => window.__precipShafts.sharesCloudInputs());
        expect(shared, 'shafts read the clouds\' own weather, cloud and wind entries').toBe(true);

        const ro = await page.evaluate(() => window.__precipShafts.renderOrders());
        expect(ro.shafts).toBeLessThan(ro.cloudQuad);
        expect(ro.shafts).toBeLessThan(ro.cloudDecal);
        expect(ro.shafts).toBeLessThan(ro.trails);

        // Unticking hides them; ticking draws them again.
        await setLayer(page, 'lyr-shafts', false);
        expect((await page.evaluate(() => window.__precipShafts.state())).visible).toBe(false);
        await setLayer(page, 'lyr-shafts', true);
        const st1 = await page.evaluate(() => window.__precipShafts.state());
        expect(st1.visible, 'a tick draws them').toBe(true);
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
        await page.waitForTimeout(2500);
        await page.waitForFunction(() => window.getVerticalExaggeration() > 50, null, { timeout: 60_000 });   // the ramp has followed the camera   // let the exaggeration ramp follow the camera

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

    test('the cloud march\'s low deck stands on the LCL; the fixed deck is the control', async ({ page }) => {
        const { errors } = await boot(page);
        await page.waitForFunction(() => !!window.__cloudBase, null, { timeout: 60_000 });
        expect((await page.evaluate(() => window.__cloudBase.state())).lcl, 'LCL bases are the default').toBe(1);

        const LAT = 10, LON = 20;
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
        await page.waitForTimeout(2500);
        await page.waitForFunction(() => window.getVerticalExaggeration() > 50, null, { timeout: 60_000 });   // the ramp has followed the camera

        const measure = async (col, lcl) => page.evaluate(async ({ LAT, LON, col, lcl }) => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const C = window.__cloudBase, P = window.__precipShafts;
            C.setLcl(lcl);
            C.plant({ lat: LAT, lon: LON, radiusDeg: 1.5, low: 0.95, rateMmH: 0, ...col });
            const res = C.soloRows({ x0: 0.40, x1: 0.60 });
            const exag = C.state().exag;
            C.plant(null);
            C.setLcl(true);
            const rot = P.earthRot();
            const dirW = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            // A level across the column projects between its centre and its
            // near edge (1.5° + the 1° texels' bilinear reach toward the camera).
            const rowsOf = (altKm) => [0, 2.5].map((d) => {
                const v = P.ndc(dirW(LAT, LON + d).map(q => q * A.radiusForAltitude(altKm, exag)));
                return (v[1] * 0.5 + 0.5) * res.h;
            });
            let lowest = -1;
            for (let i = 0; i < res.h; i++) if (res.rows[i] > 0.3) { lowest = i; break; }
            const deck = W.lowDeckKm(col.tC, col.rhPct);
            return { exag, h: res.h, lowest, maxAlpha: Math.max(...res.rows),
                     lcl: deck.base, lclBand: [...rowsOf(deck.base), ...rowsOf(deck.base + 0.6)],
                     fixedBand: [...rowsOf(A.DECK_ALTITUDE_KM.low.base), ...rowsOf(A.DECK_ALTITUDE_KM.low.top)],
                     ground: rowsOf(0) };
        }, { LAT, LON, col, lcl });

        const DESERT = { tC: 35, rhPct: 15 }, HUMID = { tC: 26, rhPct: 65 };
        const desert = await measure(DESERT, true);
        const humid  = await measure(HUMID, true);
        const ctrlD  = await measure(DESERT, false);
        const ctrlH  = await measure(HUMID, false);
        for (const [k, v] of Object.entries({ desert, humid, ctrlD, ctrlH })) console.log(k, JSON.stringify({ ...v, h: undefined }));

        const tol = 3;
        const inBand = (row, band) => row >= Math.min(...band) - tol && row <= Math.max(...band) + tol;
        for (const [k, m] of [['desert', desert], ['humid', humid], ['ctrlD', ctrlD], ['ctrlH', ctrlH]]) {
            expect(m.maxAlpha, `${k}: the planted deck is drawn`).toBeGreaterThan(0.5);
        }
        expect(Math.min(...desert.lclBand) - Math.max(...desert.fixedBand), 'the two laws are far apart on screen').toBeGreaterThan(10);
        expect(inBand(desert.lowest, desert.lclBand), `desert deck bottom at its LCL (${desert.lcl.toFixed(2)} km): row ${desert.lowest} vs ${desert.lclBand.map(Math.round)}`).toBe(true);
        expect(inBand(humid.lowest, humid.lclBand), `humid deck bottom at its LCL (${humid.lcl.toFixed(2)} km): row ${humid.lowest} vs ${humid.lclBand.map(Math.round)}`).toBe(true);
        expect(desert.lowest - humid.lowest, 'the drier column has the higher base').toBeGreaterThan(10);
        // NEGATIVE CONTROL: the fixed deck draws both columns in the old étage,
        // and the desert one fails the "tracks the LCL" probe.
        expect(inBand(ctrlD.lowest, ctrlD.fixedBand), `control: desert deck in the fixed étage (row ${ctrlD.lowest} vs ${ctrlD.fixedBand.map(Math.round)})`).toBe(true);
        expect(inBand(ctrlD.lowest, ctrlD.lclBand), 'control: the fixed deck does NOT track the LCL').toBe(false);
        expect(Math.abs(ctrlD.lowest - ctrlH.lowest), 'control: one base for both airmasses').toBeLessThanOrEqual(2 * tol);
        expect(errors, 'no page errors').toEqual([]);
    });

    test('an observed IR cloud top below the LCL lowers the base; cap-only is the control', async ({ page }) => {
        const { errors } = await boot(page);
        await page.waitForFunction(() => !!window.__cloudBase, null, { timeout: 60_000 });
        expect((await page.evaluate(() => window.__cloudBase.state())).obs, 'reconciliation is the default').toBe(1);

        const LAT = 10, LON = 20;
        await page.evaluate(({ LAT, LON }) => {
            const rot = window.__precipShafts.earthRot();
            const dir = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const n = dir(LAT, LON), m = dir(LAT, LON + 8);
            window.__evTestPose({ pos: m.map(v => v * 1.025), look: n.map(v => v * 1.025), up: m, fov: 40 });
        }, { LAT, LON });
        await page.waitForTimeout(2500);
        await page.waitForFunction(() => window.getVerticalExaggeration() > 50, null, { timeout: 60_000 });   // the ramp has followed the camera

        const measure = async (topKm, obs) => page.evaluate(async ({ LAT, LON, topKm, obs }) => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const C = window.__cloudBase, P = window.__precipShafts;
            const air = { tC: 35, rhPct: 15 };
            C.setObs(obs);
            C.plant({ lat: LAT, lon: LON, radiusDeg: 1.5, low: 0.95, rateMmH: 0, ...air, sat: { topKm, radiusDeg: 4 } });
            // The observation is WIDER than the planted cloud, so every cloudy
            // texel is fully observed — at a feathered edge the base relaxes to
            // the LCL by design, which would blur the probe.
            const res = C.soloRows({ x0: 0.40, x1: 0.60 });
            const exag = C.state().exag;
            C.plant(null); C.setObs(true);
            const rot = P.earthRot();
            const dirW = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const rowsOf = (altKm) => [0, 2.5].map((d) => {
                const v = P.ndc(dirW(LAT, LON + d).map(q => q * A.radiusForAltitude(altKm, exag)));
                return (v[1] * 0.5 + 0.5) * res.h;
            });
            let lowest = -1;
            for (let i = 0; i < res.h; i++) if (res.rows[i] > 0.3) { lowest = i; break; }
            const lcl = W.cloudBaseKm(air.tC, air.rhPct);
            const base = W.reconcileLowBase(lcl, topKm, 1).base;
            return { lowest, maxAlpha: Math.max(...res.rows), lcl, base, topKm,
                     baseBand: [...rowsOf(base), ...rowsOf(base + 0.6)],
                     underTop: [...rowsOf(base), ...rowsOf(topKm)] };
        }, { LAT, LON, topKm, obs });

        const low   = await measure(2.0, true);
        const ctrl  = await measure(2.0, false);
        const high  = await measure(6.0, true);
        for (const [k, v] of Object.entries({ low, ctrl, high })) console.log(k, JSON.stringify(v));

        const tol = 4;   // rows of ~25 m; at 3 it passed by 0.1 of a row, and a stage 50 px shorter moved it 0.3
        const inBand = (row, band) => row >= Math.min(...band) - tol && row <= Math.max(...band) + tol;
        expect(low.base, 'the kernel lowers the base under the 2 km top').toBeLessThan(low.lcl - 2);
        expect(low.maxAlpha, 'the observed low cloud is drawn').toBeGreaterThan(0.5);
        expect(inBand(low.lowest, low.baseBand), `its bottom sits ~0.9 km under the observed top (row ${low.lowest} vs ${low.baseBand.map(Math.round)})`).toBe(true);
        // NEGATIVE CONTROL: cap only — the LCL deck sits above the observed
        // top and is capped away; no cloud under the 2 km top.
        const ctrlUnder = ctrl.maxAlpha > 0.5 && inBand(ctrl.lowest, ctrl.underTop);
        expect(ctrlUnder, `control: cap-only draws no cloud under the observed top (row ${ctrl.lowest}, alpha ${ctrl.maxAlpha.toFixed(2)})`).toBe(false);
        // A top well above the LCL deck leaves the base at the LCL.
        expect(high.base).toBeCloseTo(high.lcl, 9);
        expect(inBand(high.lowest, high.baseBand), `a 6 km top keeps the LCL base (row ${high.lowest} vs ${high.baseBand.map(Math.round)})`).toBe(true);
        expect(errors, 'no page errors').toEqual([]);
    });

    test('the rain shafts hang from the reconciled base; the LCL is the control', async ({ page }) => {
        const { errors } = await boot(page);
        await page.waitForFunction(() => !!window.__cloudBase && !!window.__precipShafts, null, { timeout: 60_000 });
        await page.evaluate(() => { window.__precipShafts.layer.setVisible(true); });

        const LAT = 10, LON = 20;
        await page.evaluate(({ LAT, LON }) => {
            const rot = window.__precipShafts.earthRot();
            const dir = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const n = dir(LAT, LON), m = dir(LAT, LON + 8);
            window.__evTestPose({ pos: m.map(v => v * 1.025), look: n.map(v => v * 1.025), up: m, fov: 40 });
        }, { LAT, LON });
        await page.waitForTimeout(2500);
        await page.waitForFunction(() => window.getVerticalExaggeration() > 50, null, { timeout: 60_000 });   // the ramp has followed the camera

        // Desert air (LCL 3.81 km) raining 4 mm/h under an observed 2 km top.
        // The observation goes into the CLOUD MARCH's inputs only; the shafts
        // read it through their by-reference sync — that is the claim.
        const measure = async (obs) => page.evaluate(async ({ LAT, LON, obs }) => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const C = window.__cloudBase, P = window.__precipShafts;
            const col = { tC: 35, rhPct: 15, rateMmH: 4 };
            const sat = { topKm: 2.0, radiusDeg: 4 };
            C.setObs(obs);
            C.plant({ lat: LAT, lon: LON, radiusDeg: 1.0, low: 0.95, ...col, sat });
            P.plant({ lat: LAT, lon: LON, radiusDeg: 1.0, ...col, sat });
            const res = P.soloRows({ x0: 0.42, x1: 0.58 });
            const exag = P.state().exag;
            const prof = P.layer._planted.profile;
            P.plant(null); C.plant(null); C.setObs(true);
            const rot = P.earthRot();
            const dirW = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const rowOf = (altKm, dLon = 0) => (P.ndc(dirW(LAT, LON + dLon).map(q => q * A.radiusForAltitude(altKm, exag)))[1] * 0.5 + 0.5) * res.h;
            let highest = -1;
            for (let i = res.h - 1; i >= 0; i--) if (res.rows[i] > 0.05) { highest = i; break; }
            const lcl = W.cloudBaseKm(col.tC, col.rhPct);
            return { highest, maxAlpha: Math.max(...res.rows), lcl, profBase: prof.baseKm,
                     recBand: [rowOf(prof.baseKm, 0), rowOf(prof.baseKm, 2)],
                     lclBand: [rowOf(lcl, 0), rowOf(lcl, 2)] };
        }, { LAT, LON, obs });

        const rec  = await measure(true);
        const ctrl = await measure(false);
        console.log('rec', JSON.stringify(rec));
        console.log('ctrl', JSON.stringify(ctrl));

        const tol = 3;
        const inBand = (row, band) => row >= Math.min(...band) - tol && row <= Math.max(...band) + tol;
        expect(rec.profBase, 'the kernel lowers the shaft base under the observed top').toBeLessThan(rec.lcl - 2);
        expect(rec.maxAlpha, 'the shaft is drawn').toBeGreaterThan(0.3);
        expect(inBand(rec.highest, rec.recBand), `the shaft starts at the reconciled base (row ${rec.highest} vs ${rec.recBand.map(Math.round)})`).toBe(true);
        // NEGATIVE CONTROL: with the reconciliation off the shaft starts at
        // the LCL, kilometres above the observed cloud's bottom.
        expect(inBand(ctrl.highest, rec.recBand), `control: the LCL shaft does not start at the reconciled base (row ${ctrl.highest})`).toBe(false);
        expect(inBand(ctrl.highest, ctrl.lclBand), `control starts at the LCL (row ${ctrl.highest} vs ${ctrl.lclBand.map(Math.round)})`).toBe(true);
        expect(errors, 'no page errors').toEqual([]);
    });

    test('under a lowered base the rain evaporates in air saturated at it; the 2 m RH is the control', async ({ page }) => {
        const { errors } = await boot(page);
        await page.waitForFunction(() => !!window.__cloudBase && !!window.__precipShafts, null, { timeout: 60_000 });
        await page.evaluate(() => { window.__precipShafts.layer.setVisible(true); });

        const LAT = 10, LON = 20;
        await page.evaluate(({ LAT, LON }) => {
            const rot = window.__precipShafts.earthRot();
            const dir = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const n = dir(LAT, LON), m = dir(LAT, LON + 8);
            window.__evTestPose({ pos: m.map(v => v * 1.025), look: n.map(v => v * 1.025), up: m, fov: 40 });
        }, { LAT, LON });
        await page.waitForTimeout(2500);
        await page.waitForFunction(() => window.getVerticalExaggeration() > 50, null, { timeout: 60_000 });   // the ramp has followed the camera

        // Desert air (LCL 3.81 km), drizzle 0.5 mm/h, under an observed 2.8 km
        // top: the base comes down to 1.9 km. In the layer saturated at that
        // base (RH 41 %) the drizzle is gone 0.18 km above the ground; on the
        // 2 m RH (15 %) it would be gone 0.46 km up.
        const measure = async (obsRh) => page.evaluate(async ({ LAT, LON, obsRh }) => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const C = window.__cloudBase, P = window.__precipShafts;
            const col = { tC: 35, rhPct: 15, rateMmH: 0.5 };
            const sat = { topKm: 2.8, radiusDeg: 4 };
            C.plant({ lat: LAT, lon: LON, radiusDeg: 1.0, low: 0.95, ...col, sat });
            P.plant({ lat: LAT, lon: LON, radiusDeg: 1.0, ...col, sat });
            const res = P.soloRows({ x0: 0.42, x1: 0.58, obsRh });
            const exag = P.state().exag;
            const prof = P.layer._planted.profile;
            P.plant(null); C.plant(null);
            const rot = P.earthRot();
            const dirW = (la, lo) => {
                const a = la * Math.PI / 180, b = lo * Math.PI / 180;
                const x = Math.cos(a) * Math.cos(b), y = Math.sin(a), z = -Math.cos(a) * Math.sin(b);
                const c = Math.cos(rot), s = Math.sin(rot);
                return [x * c + z * s, y, -x * s + z * c];
            };
            const rowOf = (altKm, dLon = 0) => (P.ndc(dirW(LAT, LON + dLon).map(q => q * A.radiusForAltitude(altKm, exag)))[1] * 0.5 + 0.5) * res.h;
            let lowest = -1;
            for (let i = 0; i < res.h; i++) if (res.rows[i] > 0.5) { lowest = i; break; }
            const oldEvap = W.evaporationDepthKm(col.tC, col.rhPct, col.rateMmH, prof.baseKm);
            const bottomNew = prof.baseKm - prof.evapDepthKm, bottomOld = prof.baseKm - oldEvap;
            return { lowest, maxAlpha: Math.max(...res.rows), base: prof.baseKm, evapRh: prof.evapRhPct,
                     bottomNew, bottomOld,
                     newBand: [rowOf(bottomNew, 0), rowOf(bottomNew, 2)],
                     oldBand: [rowOf(bottomOld, 0), rowOf(bottomOld, 2)],
                     ground: [rowOf(0, 0), rowOf(0, 2)] };
        }, { LAT, LON, obsRh });

        const fix  = await measure(true);
        const ctrl = await measure(false);
        console.log('fix', JSON.stringify(fix));
        console.log('ctrl', JSON.stringify(ctrl));

        const tol = 3;
        const inBand = (row, band) => row >= Math.min(...band) - tol && row <= Math.max(...band) + tol;
        expect(fix.evapRh, 'the sub-cloud layer is moister than the 2 m air').toBeGreaterThan(30);
        expect(fix.bottomNew, 'still virga, ending lower').toBeGreaterThan(0.1);
        expect(fix.bottomOld - fix.bottomNew).toBeGreaterThan(0.2);
        expect(fix.maxAlpha, 'the drizzle is drawn').toBeGreaterThan(0.5);
        expect(inBand(fix.lowest, fix.newBand), `the drizzle ends where the saturated layer says (row ${fix.lowest} vs ${fix.newBand.map(Math.round)})`).toBe(true);
        // NEGATIVE CONTROL: on the 2 m RH the same drizzle ends higher, where
        // the old law says — and the first assertion rejects it.
        expect(inBand(ctrl.lowest, fix.newBand), `control: the 2 m RH does not end there (row ${ctrl.lowest})`).toBe(false);
        expect(inBand(ctrl.lowest, fix.oldBand), `control ends where the 2 m RH says (row ${ctrl.lowest} vs ${fix.oldBand.map(Math.round)})`).toBe(true);
        // The two bands overlap at their near edges, so the sharp claim is the
        // SHIFT: same column, same camera, only the humidity differs — the
        // rain's end moves down by the rows the two laws' bottoms are apart.
        const predicted = fix.oldBand[0] - fix.newBand[0];
        expect(Math.abs((ctrl.lowest - fix.lowest) - predicted), `shift ${ctrl.lowest - fix.lowest} rows vs predicted ${predicted.toFixed(1)}`).toBeLessThanOrEqual(3);
        expect(errors, 'no page errors').toEqual([]);
    });
    test('on the decal path the shaft leaves the BENT shell and evaporates from the cloud base; the fixed shell is the control', async ({ page }) => {
        const { errors } = await boot(page);
        await page.evaluate(() => window.__precipShafts.layer.setVisible(true));
        const LAT = 10, LON = 20;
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
        await page.waitForTimeout(2500);
        await page.waitForFunction(() => window.getVerticalExaggeration() > 50, null, { timeout: 60_000 });   // the ramp has followed the camera

        const measure = async (col, decal, bend = true) => page.evaluate(async ({ LAT, LON, col, decal, bend }) => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const P = window.__precipShafts;
            P.plant({ lat: LAT, lon: LON, radiusDeg: 1.0, ...col });
            const res = P.soloRows({ x0: 0.42, x1: 0.58, decal, bend });
            const exag = P.state().exag;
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
            const mode = decal === 'page' ? (P.state().decalMode === 0 ? 'split' : 'composite') : decal;
            const prof = W.shaftProfile({ ...col, decal: { mode, low: 0.9, bend } });
            let lowest = -1, highest = -1;
            for (let i = 0; i < res.h; i++) if (res.rows[i] > 0.5) { if (lowest < 0) lowest = i; highest = i; }
            const bottomKm = prof.virga ? prof.baseKm - prof.evapDepthKm : 0;
            P.plant(null);
            return { exag, h: res.h, lowest, highest, prof,
                     ground: [rowOf(0, 2), rowOf(0, 0)],
                     top: [rowOf(prof.drawnTopKm, 2), rowOf(prof.drawnTopKm, 0)],
                     shell: rowOf(4.5), lcl: rowOf(prof.lclBaseKm),
                     predicted: [rowOf(bottomKm, 2), rowOf(bottomKm, 0)] };
        }, { LAT, LON, col, decal, bend });

        const DRIZZLE = { tC: 35, rhPct: 15, rateMmH: 1 };
        const moist = await measure(MOIST, 'page');           // composite shell, bent to LCL + 0.8 km
        const dry   = await measure(DRIZZLE, 'page');         // …capped under the mid shell
        const split = await measure(MOIST, 'split');          // the split LOW shell, same law
        const ctrl  = await measure(MOIST, 'page', false);    // the old fixed shell at 4.5 km
        for (const [k, v] of Object.entries({ moist, dry, split, ctrl })) console.log(k, JSON.stringify({ ...v, prof: undefined, base: v.prof.baseKm, top: v.prof.drawnTopKm, evap: v.prof.evapDepthKm, rh: v.prof.evapRhPct }));

        // The kernel's own numbers first: the bent shell is LCL + half a deck.
        expect(moist.prof.drawnTopKm).toBeCloseTo(moist.prof.lclBaseKm + 0.8, 6);
        expect(dry.prof.drawnTopKm, 'capped under the mid shell').toBeCloseTo(4.2, 6);
        expect(ctrl.prof.drawnTopKm, 'the control is the fixed shell').toBeCloseTo(4.5, 6);

        const span = dry.shell - dry.ground[1];
        expect(span, 'the shell stands rows above the ground').toBeGreaterThan(40);
        const tol = Math.max(3, 0.06 * span);
        const within = (row, [a, b]) => row >= Math.min(a, b) - tol && row <= Math.max(a, b) + tol;
        // The shaft's TOP is the bent shell, in humid and in desert air.
        expect(within(moist.highest, moist.top), `humid: top at the bent shell (row ${moist.highest} vs ${moist.top})`).toBe(true);
        expect(within(moist.lowest, moist.ground), `humid: reaches the ground (row ${moist.lowest})`).toBe(true);
        expect(within(dry.highest, dry.top), `desert: top at the bent shell (row ${dry.highest} vs ${dry.top})`).toBe(true);
        // …and in desert air it evaporates from the LCL below the shell.
        expect(dry.prof.virga).toBe(true);
        expect(within(dry.lowest, dry.predicted), `desert: ends where the kernel says (row ${dry.lowest} vs ${dry.predicted})`).toBe(true);
        expect(within(split.highest, split.top), `split shell: top at the bent low shell (row ${split.highest} vs ${split.top})`).toBe(true);
        // NEGATIVE CONTROL: the fixed shell hangs the same shower from 4.5 km.
        // Same column, same camera, same target size: the top must move by the
        // rows between the two shells (the 2° column smears each top, so the
        // claim is the SHIFT, not a band).
        const predShift = ctrl.top[0] - moist.top[0];
        const shift = ctrl.highest - moist.highest;
        console.log('shift', shift, 'predicted', predShift);
        expect(predShift, 'the fixed shell stands visibly above the bent one').toBeGreaterThan(8);
        expect(Math.abs(shift - predShift), `the drawn top moved by the fixed-minus-bent rows (${shift} vs ${predShift.toFixed(1)})`)
            .toBeLessThanOrEqual(Math.max(3, 0.3 * predShift));
        expect(within(ctrl.highest, moist.top), 'the control is NOT at the bent shell').toBe(false);
        expect(errors, 'no page errors').toEqual([]);
    });
    test('the decal shells themselves stand on the cloud base (the page\'s own CLOUD_VERT, read back)', async ({ page }) => {
        const { errors } = await boot(page);
        const r = await page.evaluate(async () => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const D = window.__cloudDecal;
            const out = [];
            for (const c of [{ tC: 26, rhPct: 65 }, { tC: 35, rhPct: 15 }, { tC: 12, rhPct: 95 }])
                for (const mode of ['composite', 'split'])
                    for (const bend of [1, 0]) {
                        const got = D.probeAlt({ lat: 10, lon: 20, mode, bend, ...c });
                        out.push({ ...c, mode, bend, gotKm: A.altitudeForRadius(got.radius, got.exag),
                                   wantKm: W.decalShellAltKm({ ...c, low: 0.9, mode, bend: !!bend }), exag: got.exag });
                    }
            return out;
        });
        for (const row of r) console.log(JSON.stringify(row));
        // The probe hits a FLAT triangle between vertices ~4.5° apart, which
        // sags below the sphere its vertices stand on (measured 0.21 km at ×10
        // — the old fixed shells sag the same). So the sag is read off the
        // UNBENT shell at the same pixel and every reading is judged net of it.
        const sag = {};
        for (const row of r) if (!row.bend) sag[row.mode] = row.wantKm - row.gotKm;
        console.log('facet sag km', JSON.stringify(sag));
        for (const m of ['composite', 'split']) expect(sag[m], `${m}: the facet sag is small and the same in every column`).toBeLessThan(0.4);
        for (const row of r) {
            const net = row.gotKm + sag[row.mode];
            expect(Math.abs(net - row.wantKm), `${row.mode} bend ${row.bend} at ${row.tC} °C / ${row.rhPct} %: ${net.toFixed(3)} vs ${row.wantKm.toFixed(3)} km`).toBeLessThan(0.03);
        }
        // NEGATIVE CONTROL: unbent, every column stands at the old fixed height
        // whatever its air, so the humid one is kilometres off its cloud base.
        const humidFixed = r.find(x => x.tC === 26 && x.mode === 'composite' && x.bend === 0);
        const humidBent  = r.find(x => x.tC === 26 && x.mode === 'composite' && x.bend === 1);
        expect(humidFixed.gotKm - humidBent.gotKm).toBeGreaterThan(2);
        expect(errors, 'no page errors').toEqual([]);
    });
    test('the mid and high shells stand where the march draws their deck under an observed top; the fixed shells are the control', async ({ page }) => {
        const { errors } = await boot(page);
        const r = await page.evaluate(async () => {
            const W = await import('/js/weather-derived.js');
            const A = await import('/js/atmo-scale.js');
            const D = window.__cloudDecal;
            const air = { tC: 20, rhPct: 50 };
            const out = [];
            for (const mode of ['mid', 'high']) {
                // No observation: the sag reading (the shell stands at its fixed altitude).
                const free = D.probeAlt({ lat: 10, lon: 20, mode, ...air });
                out.push({ mode, topKm: null, bend: 1, gotKm: A.altitudeForRadius(free.radius, free.exag),
                           wantKm: W.deckShellAltKm({ deck: mode }) });
                for (const topKm of [3.5, 5, 8, 10, 13]) for (const bend of [1, 0]) {
                    const got = D.probeAlt({ lat: 10, lon: 20, mode, bend, ...air, sat: { topKm, conf: 1 } });
                    out.push({ mode, topKm, bend, gotKm: A.altitudeForRadius(got.radius, got.exag),
                               wantKm: W.deckShellAltKm({ deck: mode, topKm, conf: 1, bend: !!bend }) });
                }
            }
            return out;
        });
        for (const row of r) console.log(JSON.stringify(row));
        // Net of the flat-facet sag, read off the shell with nothing observed.
        const sag = {};
        for (const row of r) if (row.topKm === null) sag[row.mode] = row.wantKm - row.gotKm;
        console.log('facet sag km', JSON.stringify(sag));
        for (const m of ['mid', 'high']) expect(Math.abs(sag[m]), `${m}: sag`).toBeLessThan(0.5);
        for (const row of r) {
            if (row.topKm === null) continue;
            const net = row.gotKm + sag[row.mode];
            expect(Math.abs(net - row.wantKm), `${row.mode} top ${row.topKm} bend ${row.bend}: ${net.toFixed(3)} vs ${row.wantKm.toFixed(3)} km`).toBeLessThan(0.03);
        }
        // The observation MOVES them: a 3.5 km top brings the mid shell down
        // under it, an 8 km top brings the cirrus shell down to the anvil.
        const at = (mode, topKm, bend) => r.find(x => x.mode === mode && x.topKm === topKm && x.bend === bend);
        expect(at('mid', 3.5, 1).wantKm).toBeLessThan(3.5);
        expect(at('high', 8, 1).wantKm).toBeLessThan(8);
        // NEGATIVE CONTROL: the fixed shells ignore the observation — the mid
        // shell stays at 4.5 km above a 3.5 km top, the high at 9.5 above 8.
        expect(at('mid', 3.5, 0).gotKm - at('mid', 3.5, 1).gotKm).toBeGreaterThan(1);
        expect(at('high', 8, 0).gotKm - at('high', 8, 1).gotKm).toBeGreaterThan(1.5);
        expect(errors, 'no page errors').toEqual([]);
    });
    test('seen from beneath, the bent low shell is drawn and its base is darker by the deck\'s T/R; front-faces-only is the control', async ({ page }) => {
        const { errors } = await boot(page);
        const r = await page.evaluate(async () => {
            const W = await import('/js/weather-derived.js');
            const p = window.__cloudDecal.probeUnder({ lat: 10, lon: 20, low: 1.0 });
            const lum = (a, k) => 0.2126 * a[k] + 0.7152 * a[k + 1] + 0.0722 * a[k + 2];
            const N = p.n * p.n;
            let worst = 0, dimmed = 0, minDim = 1, sumA = 0, sumB = 0, drawnAbove = 0, drawnBelow = 0, offDrawn = 0, alphaSame = true;
            for (let i = 0; i < N; i++) {
                const k = 4 * i;
                if (p.above[k + 3] > 0) { drawnAbove++; sumA += p.above[k + 3]; }
                if (p.below[k + 3] > 0) { drawnBelow++; sumB += p.below[k + 3]; }
                if (p.belowOff[k + 3] > 0) offDrawn++;
                if (p.below[k + 3] !== p.belowRaw[k + 3]) alphaSame = false;
                const aRaw = p.belowRaw[k + 3];
                if (aRaw < 0.02) continue;
                const want = W.cloudBaseDimming(aRaw);
                const got = lum(p.below, k) / lum(p.belowRaw, k);
                worst = Math.max(worst, Math.abs(got - want));
                if (want < 0.9) dimmed++;
                minDim = Math.min(minDim, want);
            }
            // The below camera looks UP with the same `up`, so its image is
            // the above image mirrored in x: the same patch of cloud, seen
            // from the other side. (With the parallax taken in the wrong
            // frame they were two different patches — mean alpha 0.08 vs 0.22.)
            let mirror = 0;
            for (let y = 0; y < p.n; y++) for (let x = 0; x < p.n; x++) {
                const kb = 4 * (y * p.n + x) + 3, ka = 4 * (y * p.n + (p.n - 1 - x)) + 3;
                mirror = Math.max(mirror, Math.abs(p.belowRaw[kb] - p.above[ka]));
            }
            return { N, worst, dimmed, minDim, alphaSame, drawnAbove, drawnBelow, offDrawn, mirror,
                     meanAbove: sumA / Math.max(1, drawnAbove), meanBelow: sumB / Math.max(1, drawnBelow) };
        });
        console.log(JSON.stringify(r));
        // The same deck from both sides: pixel for pixel, the mirror image.
        expect(r.mirror).toBeLessThan(0.08);
        // From beneath the bent shell is drawn — the old front-faces-only
        // shell (the NEGATIVE CONTROL) draws nothing there at all.
        expect(r.drawnBelow, 'the underside is drawn').toBe(r.N);
        expect(r.offDrawn, 'front faces only: nothing from below').toBe(0);
        // …with the deck's own cover (same patch, same footprint; the noise
        // is sampled a little differently through the fragment's mediump
        // view vector, so this is a patch mean, not a pixel identity)…
        expect(Math.abs(r.meanBelow - r.meanAbove) / r.meanAbove, `mean alpha below ${r.meanBelow} vs above ${r.meanAbove}`).toBeLessThan(0.25);
        // …and every pixel darker by EXACTLY the two-stream T/R of its own
        // alpha (the dimming leaves alpha alone).
        expect(r.alphaSame, 'the dimming touches colour, never alpha').toBe(true);
        expect(r.worst, 'pixel colour ratio = cloudBaseDimming(alpha)').toBeLessThan(0.01);
        expect(r.dimmed, 'some of the patch is thick enough to be dimmed').toBeGreaterThan(0);
        expect(errors, 'no page errors').toEqual([]);
    });
});
