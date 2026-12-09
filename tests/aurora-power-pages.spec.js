/**
 * tests/aurora-power-pages.spec.js — what the corrected hemispheric power
 * LOOKS like on the pages that read js/swpc-feed.js.
 * ═══════════════════════════════════════════════════════════════════════════
 * Until 2026-12-07 the feed integrated the OVATION grid at ~20× the real
 * scale and the globe divided that by 600. js/ovation-power.js now supplies
 * SWPC's published GW and ONE display mapping (`auroraPowerNorm`, log
 * 2 → 200 GW). These gates measure the result in PIXELS, each against a
 * negative control that puts an old or naive rule back:
 *
 *   earth.html — the light the aurora adds to a polar night view (frame with
 *     the aurora layer on, minus the same frame with it off), driven through
 *     the page's OWN swpc-update handler:
 *       • a real quiet day (SWPC 11 GW) draws about as much aurora as the old
 *         pipeline drew on that same day (the visuals were tuned there);
 *       • CONTROL: dividing the REAL number by 600 makes the quiet oval fade;
 *       • a storm keeps brightening past 40 GW;
 *       • CONTROL: the old pipeline drew 40 GW and 150 GW identically
 *         (it saturated at ~31 real GW).
 *   solar-system.html / sun.html — the feed's published number reaches the
 *     readout / the uniforms; with the file down the readout says ≈.
 *
 * Hermetic: NOAA is served from tests/fixtures/aurora/ (REAL SWPC file,
 * last row 11 GW / 11 GW) with the last row's GW rewritten per case where a
 * test needs another level. `AURORA_SHOTS=<dir>` writes every measured earth
 * frame as PNG for a look by eye. Run with --workers=1 on the sandbox.
 */
import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { boot, frames, setSun, canvasShot } from './helpers/earthview-harness.mjs';
import { auroraPowerNorm, GRID_GW_PER_UNIT } from '../js/ovation-power.js';

const HP = readFileSync(new URL('./fixtures/aurora/hemi-power-2026-12-07.txt', import.meta.url), 'utf8');
const INTEG = JSON.parse(readFileSync(new URL('./fixtures/aurora/ovation-integral-2026-12-07.json', import.meta.url), 'utf8'));
const SHOTS = process.env.AURORA_SHOTS || null;

/** What the shaders saw before 2026-12-07 for a REAL power of `gw`. */
const oldNorm = (gw) => Math.min(1, (gw / GRID_GW_PER_UNIT) * 0.025 / 600);

/** NOAA served from the fixture; `hemiDown` makes the published file (and its mirror) fail. */
function noaaRoutes({ hemiDown = false } = {}) {
    const grid = { 'Forecast Time': '2026-12-07T14:50:00Z',
        coordinates: [[0, 0, 100], [1, 0, 100], [0, -0.001, 100]] };
    return [{
        // Since 2026-12-09 EarthView draws the oval FROM the OVATION grid when
        // it has one, and that path deliberately ignores hemispheric power
        // (tests/earth-ovation.spec.js). This gate measures the Kp ring's power
        // scaling, so the grid route is down here and the page draws the ring.
        match: /\/api\/noaa\/aurora-grid/,
        handle: (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"gate: Kp path"}' }),
    }, {
        match: /services\.swpc\.noaa\.gov|\/api\/noaa\/passthrough/,
        handle: (route) => {
            const u = decodeURIComponent(route.request().url());
            if (/aurora-nowcast-hemi-power/.test(u)) {
                return hemiDown ? route.fulfill({ status: 503, body: 'down' })
                    : route.fulfill({ status: 200, contentType: 'text/plain', body: HP });
            }
            if (/ovation_aurora_latest/.test(u)) {
                // scaled so the grid ESTIMATE is SWPC's 11 GW on this fixture
                const per = INTEG.sum_north / 2;
                grid.coordinates = [[0, 0, per], [1, 0, per], [0, -0.001, INTEG.sum_south]];
                return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(grid) });
            }
            return route.fulfill({ status: 404, body: '' });
        },
    }];
}

test.describe('earth.html aurora brightness on the published scale', () => {
    test.setTimeout(420_000);

    test('quiet day matches the tuned look, storms keep headroom; old/naive scales fail', async ({ page }) => {
        const errors = await boot(page, '?verdict=0', { clouds: false, routes: noaaRoutes() });

        // 1. The page took the feed's PUBLISHED number through the kernel.
        await page.waitForFunction(() => window.__evAurora?.().source === 'swpc-published', null, { timeout: 120_000 });
        const live = await page.evaluate(() => window.__evAurora());
        expect(live.gw).toBe(11);
        expect(live.power).toBeCloseTo(auroraPowerNorm(11), 6);
        expect(live.oval).toBeCloseTo(auroraPowerNorm(11), 6);
        expect(live.label).toBe('N 11 GW');

        // 2. A polar NIGHT view: camera over the north pole, Sun at −22° (December).
        await page.evaluate(() => window.__evTestPose({ pos: [0, 3.6, 0.9], look: [0, 0, 0], up: [0, 0, -1] }));
        const s = [1, -0.4, 0], sl = Math.hypot(...s);
        await setSun(page, s.map((v) => v / sl));

        // From here only the gate's own states reach the handler (the live
        // feed's ticks would put 11 GW back between frames — the harness scar).
        await page.evaluate(() => {
            window.__evGateBase = window.__evLastSw();
            window.addEventListener('swpc-update', (e) => { if (!e.detail?.__gate) e.stopImmediatePropagation(); }, { capture: true });
        });

        const shots = SHOTS ? (mkdirSync(SHOTS, { recursive: true }), SHOTS) : null;
        const snap = async (name) => { if (shots) writeFileSync(`${shots}/${name}.png`, (await canvasShot(page)).png); };

        const cases = {
            quietNew:   [11,  auroraPowerNorm(11)],
            quietOld:   [11,  oldNorm(11)],           // what the old pipeline drew on this day
            quietLin:   [11,  11 / 600],              // CONTROL: /600 on the real number
            activeNew:  [40,  auroraPowerNorm(40)],
            stormNew:   [150, auroraPowerNorm(150)],
            activeOld:  [40,  oldNorm(40)],           // CONTROL: saturated
            stormOld:   [150, oldNorm(150)],
        };

        // The curtains FLICKER (u_time; ~12 % frame to frame), so every case is
        // measured inside ONE synchronous evaluate: the page's own swpc-update
        // handler, the layer toggle and __evFrameStats (which renders) all run
        // with u_time frozen — the cases differ ONLY in the power. Repeated at
        // several time phases (frames run between them) and compared per phase.
        const measurePhase = () => page.evaluate((cases) => {
            const base = window.__evGateBase;
            const inject = (gw, norm) => window.dispatchEvent(new CustomEvent('swpc-update', { detail: {
                ...base, __gate: true,
                aurora_power_north: gw, aurora_power_south: gw, aurora_power_source: 'gate',
                derived: { ...(base.derived ?? {}), aurora_north_norm: norm, aurora_south_norm: norm },
            } }));
            const layer = (on) => {
                const el = document.getElementById('lyr-aurora');
                if (el.checked !== on) { el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true })); }
            };
            inject(11, cases.quietNew[1]);
            layer(false);
            const off = window.__evFrameStats();
            layer(true);
            const out = {};
            for (const [name, [gw, norm]] of Object.entries(cases)) {
                inject(gw, norm);
                const st = window.__evAurora();
                const f = window.__evFrameStats();
                out[name] = { power: st.power, add: f.sumAll - off.sumAll, addG: f.sumG - off.sumG };
            }
            return out;
        }, cases);

        const PHASES = 4;
        const phases = [];
        for (let i = 0; i < PHASES; i++) {
            await frames(page, 3);
            phases.push(await measurePhase());
        }
        const d = {};
        for (const [name, [gw, norm]] of Object.entries(cases)) {
            for (const ph of phases) expect(ph[name].power).toBeCloseTo(norm, 6);
            d[name] = { gw, norm,
                add: phases.reduce((a, p) => a + p[name].add, 0) / PHASES,
                addG: phases.reduce((a, p) => a + p[name].addG, 0) / PHASES };
        }
        // Per-phase ratios: same instant, same curtains, only the power differs.
        const ratio = (a, b) => phases.map((p) => p[a].add / p[b].add);

        if (shots) {
            const inject = (gw, norm) => page.evaluate(([gw, norm]) => {
                const b = window.__evGateBase;
                window.dispatchEvent(new CustomEvent('swpc-update', { detail: {
                    ...b, __gate: true, aurora_power_north: gw, aurora_power_south: gw, aurora_power_source: 'gate',
                    derived: { ...(b.derived ?? {}), aurora_north_norm: norm, aurora_south_norm: norm } } }));
            }, [gw, norm]);
            const layer = (on) => page.evaluate((on) => {
                const el = document.getElementById('lyr-aurora');
                if (el.checked !== on) { el.checked = on; el.dispatchEvent(new Event('change', { bubbles: true })); }
            }, on);
            await layer(false); await snap('00-aurora-off'); await layer(true);
            let k = 1;
            for (const [name, [gw, norm]] of Object.entries(cases)) {
                await inject(gw, norm);
                await snap(`${String(k++).padStart(2, '0')}-${name}-${gw}GW-norm${norm.toFixed(2)}`);
            }
        }
        console.log('[aurora light added over the night cap]', JSON.stringify({ mean: d,
            stormOverActiveOld: ratio('stormOld', 'activeOld'), stormOverActiveNew: ratio('stormNew', 'activeNew') }, null, 1));

        // The aurora is VISIBLE on a quiet day and its light is mostly green.
        expect(d.quietNew.add).toBeGreaterThan(0);
        expect(d.quietNew.addG).toBeGreaterThan(0.5 * d.quietNew.add);
        // A real quiet day looks about as it was tuned to look (old pipeline, same day)…
        for (const r of ratio('quietNew', 'quietOld')) { expect(r).toBeGreaterThan(0.8); expect(r).toBeLessThan(2.0); }
        // …CONTROL: the naive linear /600 on the real number loses a big share of it.
        for (const r of ratio('quietLin', 'quietNew')) expect(r).toBeLessThan(0.8);
        // Storms keep brightening past where the old scale stopped…
        for (const r of ratio('activeNew', 'quietNew')) expect(r).toBeGreaterThan(1.1);
        for (const r of ratio('stormNew', 'activeNew')) expect(r).toBeGreaterThan(1.05);
        // …CONTROL: the old pipeline drew 40 GW and 150 GW as the same picture
        // (identical norm 1.00 at the same instant ⇒ the same frame).
        for (const r of ratio('stormOld', 'activeOld')) expect(Math.abs(r - 1)).toBeLessThan(0.01);

        expect(errors).toEqual([]);
    });
});

test.describe('the other feed readers', () => {
    test.setTimeout(240_000);

    async function solarSystem(page, opts) {
        for (const r of noaaRoutes(opts)) await page.route(r.match, r.handle);
        await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => {
            if (/services\.swpc\.noaa\.gov/.test(route.request().url())) return route.fallback();
            return route.abort();
        });
        await page.goto('/solar-system.html', { waitUntil: 'domcontentloaded', timeout: 120_000 });
    }

    test('solar-system.html prints SWPC\'s number, and ≈ when only the grid estimate is left', async ({ browser }) => {
        for (const [hemiDown, want] of [[false, /^11 GW N · 11 GW S$/], [true, /^≈\d+ GW N · ≈\d+ GW S$/]]) {
            const page = await browser.newPage();
            await solarSystem(page, { hemiDown });
            // #esw-aurora reads '—' until the feed's first state lands.
            const h = await page.waitForFunction(() => {
                const t = document.getElementById('esw-aurora')?.textContent?.trim();
                return t && / GW N · /.test(t) ? t : null;
            }, null, { timeout: 150_000 });
            const text = await h.jsonValue();
            expect(text).toMatch(want);
            if (hemiDown) {
                const n = Number(text.match(/≈(\d+)/)[1]);
                expect(n).toBeGreaterThan(7); expect(n).toBeLessThan(15);     // the old scale: ~175
            }
            await page.close();
        }
    });

    test('sun.html polar plumes read the kernel\'s norm of the published number', async ({ page }) => {
        for (const r of noaaRoutes()) await page.route(r.match, r.handle);
        await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => {
            if (/services\.swpc\.noaa\.gov/.test(route.request().url())) return route.fallback();
            return route.abort();
        });
        await page.goto('/sun.html', { waitUntil: 'domcontentloaded', timeout: 120_000 });
        await page.waitForFunction(() => Math.abs((window.__sun?.uniforms?.u_aurora_north?.value ?? -1)
            - Math.log(5.5) / Math.log(100)) < 1e-6, null, { timeout: 200_000 });
        const u = await page.evaluate(() => [window.__sun.uniforms.u_aurora_north.value, window.__sun.uniforms.u_aurora_south.value]);
        expect(u[0]).toBeCloseTo(auroraPowerNorm(11), 6);
        expect(u[1]).toBeCloseTo(auroraPowerNorm(11), 6);
    });
});
