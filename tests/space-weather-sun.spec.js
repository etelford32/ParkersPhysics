// space-weather-sun.spec.js — browser gate for THE STAGE'S SUN: the site's
// live-Sun renderer (js/hero-sun.js) with today's SDO frames fused onto the
// Earth-facing hemisphere (js/stage/sun-fusion.js). The pure half is
// tests/stage-sun-fusion.mjs; THIS measures drawn pixels.
//
// Hermetic: no test reaches NASA or NOAA. Frames are the REAL browse frames
// in tests/fixtures/sdo (never hand-edit) or a synthetic disc built here
// with ONE planted sunspot at a known heliographic position. Reduced motion,
// so flights and the look cross-fade are cuts. Every claim has a control.

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { observerBasis, diskUV } from '../js/stage/sun-fusion.js';
import { helioUnit, regionAt } from '../js/hero-sun-model.js';
import { solarEphemeris, DISK_FRACTION } from '../js/sun-observed.js';

const ENV_NOISE = /Failed to load resource|ERR_TUNNEL|ERR_FAILED|ERR_NAME|Supabase|dynamically imported module|501|404|429|503|500/;
const REAL = (name) => readFileSync(new URL(`./fixtures/sdo/real_${name}.jpg`, import.meta.url));
const SPOT = { latDeg: 12, lonDeg: 34 };       // N12 W34 — west of the meridian

async function boot(page, frames, errors) {
    page.on('console', (m) => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        localStorage.setItem('pp_auth', JSON.stringify({
            signedIn: true, id: 'e2e-sun', email: 'e2e@playwright.test',
            plan: 'free', role: 'user', provider: 'password',
        }));
        localStorage.setItem('pp_consent_v1', JSON.stringify(
            { strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 }));
        // A live bus update between frames would move the Sun under a pixel read.
        window.addEventListener('swpc-update', (e) => e.stopImmediatePropagation(), true);
    });
    await page.route('**/services.swpc.noaa.gov/**', (r) => r.abort());
    await page.route('**/api/nasa/**', (r) => r.abort());
    await page.route('**/api/noaa/regions**', (r) => r.abort());
    await page.route('**/api/hek/**', (r) => r.abort());
    await page.route('**/api/solar/aia**', (route) => {
        const ch = new URL(route.request().url()).searchParams.get('channel');
        const f = frames[ch];
        if (!f) return route.abort();
        return route.fulfill({ contentType: f.type, body: f.body,
            headers: { 'x-sdo-observed-at': new Date().toISOString(),
                       'access-control-expose-headers': 'X-SDO-Observed-At' } });
    });
    await page.goto('/space-weather.html', { waitUntil: 'domcontentloaded' });
    const host = page.locator('#sw-stage-host');
    await expect(host.locator('.swst-stations button')).toHaveCount(6, { timeout: 40_000 });
    await host.scrollIntoViewIfNeeded();
    await host.locator('.swst-stations button', { hasText: 'Solar Watch' }).click();
    await expect.poll(() => page.evaluate(() => window.__swStage.station)).toBe('solar-watch');
    return host;
}

/** A limb-darkened disc at HMI's frame fraction with one dark spot at SPOT, as Earth sees it today. */
async function plantedFrame(page) {
    const b0 = solarEphemeris(new Date()).b0Deg;
    const uv = diskUV(helioUnit(SPOT.latDeg, SPOT.lonDeg), observerBasis(b0), [0.5, 0.5, DISK_FRACTION.hmi]);
    await page.goto('about:blank');
    const b64 = await page.evaluate(({ u, v, r }) => {
        const N = 1024, c = document.createElement('canvas');
        c.width = c.height = N;
        const x = c.getContext('2d');
        x.fillStyle = '#000'; x.fillRect(0, 0, N, N);
        const g = x.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, r * N);
        // I(mu) = 1 - 0.55 (1 - mu), sampled along the radius.
        for (let k = 0; k <= 20; k++) {
            const rho = k / 20, mu = Math.sqrt(1 - rho * rho);
            const L = Math.round(235 * (1 - 0.55 * (1 - mu)));
            g.addColorStop(rho, `rgb(${L},${Math.round(L * 0.78)},${Math.round(L * 0.35)})`);
        }
        x.fillStyle = g;
        x.beginPath(); x.arc(N / 2, N / 2, r * N, 0, 7); x.fill();
        x.fillStyle = '#1a1206';
        x.beginPath(); x.arc(u * N, (1 - v) * N, 0.075 * r * N, 0, 7); x.fill();   // v is UP; canvas y is down
        return c.toDataURL('image/png').split(',')[1];
    }, { u: uv.u, v: uv.v, r: DISK_FRACTION.hmi });
    return { type: 'image/png', body: Buffer.from(b64, 'base64') };
}

test.describe('the Stage Sun on space-weather.html', () => {
    test.setTimeout(150_000);

    test('real SDO frames: measured geometry, three looks, an honest chip', async ({ page }) => {
        const errors = [];
        const host = await boot(page, {
            white: { type: 'image/jpeg', body: REAL('white') },
            171: { type: 'image/jpeg', body: REAL('171') },
            mag: { type: 'image/jpeg', body: REAL('mag') },
        }, errors);
        await expect.poll(() => page.evaluate(() => {
            const f = window.__swStage.sun.frames;
            return !!(f.white?.ok && f['171']?.ok && f.mag?.ok);
        }), { timeout: 40_000 }).toBe(true);
        const sun = await page.evaluate(() => window.__swStage.sun);
        expect(sun.frames.white.fused, 'the real HMI frame calibrates and is fused').toBe(true);
        expect(sun.frames.white.geometry).toBe('measured');
        await expect.poll(() => page.evaluate(() => window.__swStage.sun.frames['171'].geometry))
            .toBe('hmi-scaled');
        expect(sun.live && sun.corona171 && sun.magLive).toBe(true);
        await expect(host.locator('.swst-sunprov')).toHaveText(/^OBSERVED · SDO\/HMI \+ synthesised granulation/);
        await expect(host.locator('.swst-sunlook button')).toHaveCount(3);
        for (const b of await host.locator('.swst-sunlook button').all()) await expect(b).toBeEnabled();

        // The three looks DRAW differently at disc centre (as Earth sees it).
        const b0 = solarEphemeris(new Date()).b0Deg;
        const probe = () => page.evaluate((lat) => window.__swStage.sunProbe(lat, 0), b0);
        const vis = await probe();
        expect(vis.lum, 'visible: a bright photosphere').toBeGreaterThan(150);
        await host.locator('.swst-sunlook button', { hasText: 'EUV' }).click();
        await expect(host.locator('.swst-sunprov')).toHaveText(/^OBSERVED · SDO\/AIA 171/);
        await expect.poll(() => page.evaluate(() => window.__swStage.sun.observed.look[1])).toBeGreaterThan(0.99);
        const euv = await probe();
        expect(euv.lum, 'EUV: the quiet corona is far dimmer than the photosphere').toBeLessThan(vis.lum * 0.75);
        expect(euv.rgb[0], 'EUV 171 is gold: red over blue').toBeGreaterThan(euv.rgb[2] * 2);
        expect(await page.evaluate(() => window.__swStage.sun.observed.ring), 'the observed off-limb ring is on').toBeGreaterThan(0.9);
        await host.locator('.swst-sunlook button', { hasText: 'Magnetic' }).click();
        await expect.poll(() => page.evaluate(() => window.__swStage.sun.observed.look[2])).toBeGreaterThan(0.99);
        await expect(host.locator('.swst-sunprov')).toHaveText(/magnetogram/);
        expect(await page.evaluate(() => window.__swStage.sun.observed.ring)).toBe(0);
        // Quiet Sun in the magnetogram is neutral grey over most of the disc:
        // sampled at 40 points, the MEDIAN chroma is small. (Read through the
        // sRGB curve — the old bug — every point is blue.)
        const chroma = await page.evaluate((lat0) => {
            const out = [];
            for (let i = 0; i < 40; i++) {
                const p = window.__swStage.sunProbe(lat0 + 34 * Math.sin(i * 2.4), 38 * Math.cos(i * 1.7));
                out.push(Math.abs(p.rgb[2] - p.rgb[0]) / Math.max(1, p.lum));
            }
            return out.sort((a, b) => a - b)[20];
        }, b0);
        expect(chroma, 'magnetogram: quiet Sun is neutral').toBeLessThan(0.35);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('a planted sunspot is drawn at its heliographic place, carried by rotation, then let go', async ({ page }) => {
        const errors = [];
        const frame = await plantedFrame(page);
        await boot(page, { white: frame }, errors);
        await expect.poll(() => page.evaluate(() => window.__swStage.sun.frames.white?.fused), { timeout: 40_000 }).toBe(true);
        // No EUV / magnetogram frame ⇒ those looks cannot be chosen.
        expect(await page.evaluate(() => window.__swStage.setSunLook('euv'))).toBe(false);

        const at = (lat, lon) => page.evaluate(([la, lo]) => window.__swStage.sunProbe(la, lo), [lat, lon]);
        // NOW: dark at N12 W34 — and bright at the east–west MIRROR (the old
        // sampler's position) and at the north–south mirror.
        const spot = await at(SPOT.latDeg, SPOT.lonDeg);
        const mirrorEW = await at(SPOT.latDeg, -SPOT.lonDeg);
        const mirrorNS = await at(-SPOT.latDeg, SPOT.lonDeg);
        expect(spot.facing).toBeGreaterThan(0.3);
        expect(spot.lum, `spot ${spot.lum.toFixed(0)} vs E-W mirror ${mirrorEW.lum.toFixed(0)}`).toBeLessThan(mirrorEW.lum * 0.6);
        expect(spot.lum, `spot ${spot.lum.toFixed(0)} vs N-S mirror ${mirrorNS.lum.toFixed(0)}`).toBeLessThan(mirrorNS.lum * 0.6);

        // Fused and modelled ground sit at one level (the frame gives
        // structure, not brightness): quiet points, frame on vs out of date.
        const quiet = [[-20, -30], [25, -10], [-5, 5], [-30, 20], [35, 15]];
        const mean = async () => { let s = 0; for (const [la, lo] of quiet) s += (await at(la, lo)).lum; return s / quiet.length; };
        const fused = await mean();

        // +2 days: the spot has been CARRIED west by its own latitude's rate.
        const now = Date.now();
        await page.evaluate((t) => window.__swStage.setTau(t), now + 2 * 86400e3);
        const moved = regionAt({ latDeg: SPOT.latDeg, lonDeg: SPOT.lonDeg, anchorMs: now }, now + 2 * 86400e3);
        expect(moved.lonDeg - SPOT.lonDeg).toBeGreaterThan(20);
        const carried = await at(SPOT.latDeg, moved.lonDeg);
        const vacated = await at(SPOT.latDeg, SPOT.lonDeg);
        expect(carried.lum, `carried ${carried.lum.toFixed(0)} vs vacated ${vacated.lum.toFixed(0)}`).toBeLessThan(vacated.lum * 0.75);
        expect(await page.evaluate(() => window.__swStage.sun.provenance.text)).toMatch(/carried by rotation/);

        // +12 days: the frame is no longer an observation of that day — the
        // chip says MODEL and nothing of the spot is drawn (the control for
        // every "dark" above: the pixels were the frame's, not the model's).
        await page.evaluate((t) => window.__swStage.setTau(t), now + 12 * 86400e3);
        const prov = await page.evaluate(() => window.__swStage.sun.provenance);
        expect(prov.observed).toBe(false);
        expect(prov.text).toMatch(/^MODEL/);
        expect(await page.evaluate(() => window.__swStage.sun.observed.weight.white)).toBe(0);
        const model = await mean();
        const ratio = fused / model;
        expect(ratio, `fused/model quiet level ${ratio.toFixed(3)}`).toBeGreaterThan(0.9);
        expect(ratio, `fused/model quiet level ${ratio.toFixed(3)}`).toBeLessThan(1.1);
        console.log(`MEASURE sun_fused_over_model ${ratio.toFixed(3)}  spot/mirror ${(spot.lum / mirrorEW.lum).toFixed(2)}`);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });

    test('every feed down: the model Sun, a chip that says MODEL, no dead buttons', async ({ page }) => {
        const errors = [];
        const host = await boot(page, {}, errors);
        await expect.poll(() => page.evaluate(() => Object.keys(window.__swStage.sun.frames).length), { timeout: 40_000 }).toBe(3);
        const sun = await page.evaluate(() => window.__swStage.sun);
        expect(sun.live || sun.corona171 || sun.magLive).toBe(false);
        expect(sun.regions, 'no relay, no bus ⇒ no region is invented').toBe(0);
        expect(sun.prominences, 'no HEK ⇒ no prominence is invented').toBe(0);
        await expect(host.locator('.swst-sunprov')).toHaveText('MODEL · no SDO frame');
        await expect(host.locator('.swst-sunlook button', { hasText: 'EUV' })).toBeDisabled();
        await expect(host.locator('.swst-sunlook button', { hasText: 'Magnetic' })).toBeDisabled();
        const b0 = solarEphemeris(new Date()).b0Deg;
        const c = await page.evaluate((lat) => window.__swStage.sunProbe(lat, 0), b0);
        expect(c.lum, 'the model photosphere is drawn').toBeGreaterThan(150);
        expect(errors, errors.join('\n')).toHaveLength(0);
    });
});
