/**
 * E2E: AurOracle (auroracle.html) access gate + 30-day outlook surface.
 *
 * Guards the contract that shipped broken once already:
 *   1. The teaser ↔ unlock gate follows tierLevel(plan, role) >= 2 — basic
 *      ("intro"), educator, advanced+, tester, admin unlock; free and
 *      signed-out stay on the frosted teaser.
 *   2. The 30-day chart always renders, and the provenance line under it
 *      (#au-outlook-status) always says whether the user is looking at the
 *      LIVE outlook or the illustrative sketch. (When NOAA retired the
 *      45-day URL in March 2026, the sketch silently stood in for real data
 *      for everyone — including paying intro users. Never silent again.)
 *   3. The header brand row carries the AurOracle logo.
 *
 * Auth: a signed-in session goes through tests/fixtures/supabase-session.mjs
 * (a seeded supabase-js session + locally answered /auth and /rest routes).
 * This spec used to seed the 'pp_auth' mock and abort jsdelivr, which stopped
 * meaning anything once supabase-js was self-hosted: the client initialises
 * offline, finds no session, and every signed-in case read au-locked (7 of 10
 * failing, measured 2026-12-06).
 *
 *   4. The unlocked model breakdown runs on SWPC's PUBLISHED power: with the
 *      route's series the AR(3) and Kp-blend members both fill in on the first
 *      load, and with no series the agreement line says "not yet" instead of
 *      "Tight — the three models concur" (the negative control).
 *
 * Run: npx playwright test tests/auroracle-gate.spec.js
 */

import { encodeBand } from '../js/ovation-grid.js';
import { test, expect } from '@playwright/test';
import { stubSupabaseSession } from './fixtures/supabase-session.mjs';

async function setAuth(page, plan, role = 'user') {
    if (plan) await stubSupabaseSession(page, { plan, role });
}

test.beforeEach(async ({ page }) => {
    // Hermetic: no third-party fonts/CDNs, and the browser-direct NOAA Bz
    // fetch fails fast (the page degrades to "no Bz", by design).
    await page.route('**://cdn.jsdelivr.net/**', route => route.abort());
    await page.route('**://fonts.googleapis.com/**', route => route.abort());
    await page.route('**://services.swpc.noaa.gov/**', route => route.abort());
});

// ─────────────────────────────────────────────────────────────────────
// 1. Access gate per tier
// ─────────────────────────────────────────────────────────────────────

test.describe('AurOracle access gate', () => {
    test('signed-out visitor stays on the frosted teaser', async ({ page }) => {
        await setAuth(page, null);
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-locked/, { timeout: 15_000 });
        // Unlock overlay visible on the month card; content frosted.
        await expect(page.locator('.au-premium > .au-gate').first()).toBeVisible();
        await expect(page.locator('#au-access')).toContainText(/free preview/i);
    });

    test('free user stays locked (30-day premium)', async ({ page }) => {
        await setAuth(page, 'free', 'user');
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-locked/, { timeout: 15_000 });
        await expect(page.locator('.au-premium > .au-gate').first()).toBeVisible();
    });

    // Three-tier ladder (HOME_GATING_PLAN.md Phase 2): a free ACCOUNT unlocks
    // the 7-night outlook (nights 4–7 un-frost via body.au-week) while the
    // 30-day premium stays gated behind Basic+.
    test('free account unlocks the 7-night but NOT the 30-day', async ({ page }) => {
        await setAuth(page, 'free', 'user');
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-week/, { timeout: 15_000 });
        // Nights 4–7 un-frost for the free account.
        await expect.poll(() => page.evaluate(() => {
            const c = document.querySelector('.daycard.au-far');
            return c ? getComputedStyle(c).filter : 'missing';
        }), { timeout: 10_000 }).toBe('none');
        // …but the 30-day premium overlay is still up (Basic gate intact).
        await expect(page.locator('.au-premium > .au-gate').first()).toBeVisible();
        await expect(page.locator('#au-access')).toContainText(/7-night outlook unlocked/i);
    });

    test('basic ("intro") user unlocks the 30-day outlook', async ({ page }) => {
        await setAuth(page, 'basic', 'user');
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-unlocked/, { timeout: 15_000 });
        await expect(page.locator('#au-access')).toContainText(/Intro access active/i);
        // No unlock overlay; month card content un-frosts (the filter has a
        // CSS transition, so poll rather than reading once).
        await expect(page.locator('.au-premium > .au-gate').first()).toBeHidden();
        await expect.poll(() => page.evaluate(() =>
            getComputedStyle(document.querySelector('.au-premium > .au-pinner')).filter,
        ), { timeout: 10_000 }).toBe('none');
        // Nights 4–7 un-frost too.
        await expect.poll(() => page.evaluate(() => {
            const c = document.querySelector('.daycard.au-far');
            return c ? getComputedStyle(c).filter : 'missing';
        }), { timeout: 10_000 }).toBe('none');
    });

    for (const fx of [
        { label: 'educator',           plan: 'educator',   role: 'user' },
        { label: 'advanced',           plan: 'advanced',   role: 'user' },
        { label: 'tester (comp plan)', plan: 'tester',     role: 'user' },
        { label: 'admin role',         plan: 'free',       role: 'admin' },
    ]) {
        test(`${fx.label} unlocks`, async ({ page }) => {
            await setAuth(page, fx.plan, fx.role);
            await page.goto('/auroracle.html');
            await expect(page.locator('body')).toHaveClass(/au-unlocked/, { timeout: 15_000 });
        });
    }
});

// ─────────────────────────────────────────────────────────────────────
// 2. 30-day chart + outlook provenance line
// ─────────────────────────────────────────────────────────────────────

test.describe('AurOracle 30-day outlook surface', () => {
    test('month chart renders and the provenance line reports a known state', async ({ page }) => {
        await setAuth(page, 'basic', 'user');
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-unlocked/, { timeout: 15_000 });

        // Chart SVG populated by renderMonth().
        const children = await page.locator('#month-chart > *').count();
        expect(children).toBeGreaterThan(10);

        // Provenance line present, styled as one of the three states, non-empty.
        const status = page.locator('#au-outlook-status');
        await expect(status).toHaveClass(/live|degraded|sketch/, { timeout: 15_000 });
        await expect(status).not.toHaveText('');
    });
});

// ─────────────────────────────────────────────────────────────────────
// 3. Header branding
// ─────────────────────────────────────────────────────────────────────

test.describe('AurOracle branding', () => {
    test('header brand row shows the AurOracle logo', async ({ page }) => {
        await page.goto('/auroracle.html');
        const logo = page.locator('.au-brand-logo');
        await expect(logo).toBeVisible();
        await expect(logo).toHaveAttribute('src', /Auroracle_logo/);
        // The asset actually loads (naturalWidth > 0 = decoded).
        const w = await logo.evaluate(img => img.naturalWidth);
        expect(w).toBeGreaterThan(0);
    });
});

// ─────────────────────────────────────────────────────────────────────
// 4. Live model breakdown (unlocked) — hermetic feeds
// ─────────────────────────────────────────────────────────────────────

const HOUR = 3600e3;
/** A published-power series like /api/noaa/aurora's: 5-min rows, the last
 *  `n` of them, with observed Kp that varies (the Kp-blend needs a spread). */
function seriesBody(n, { published = true } = {}) {
    const now = Date.now();
    const series = [];
    for (let i = n - 1; i >= 0; i--) {
        const t = now - i * 5 * 60e3;
        const kp = 2 + (Math.floor(i / 36) % 3);             // 2, 3, 4 by 3-h block
        const gw = 8 + 6 * (kp - 2) + (i % 7);
        series.push([t, gw, gw * 0.9, kp]);
    }
    const last = series[series.length - 1] || [now, 20, 18, 3];
    return {
        source: 'test', age_seconds: 60,
        data: {
            updated: new Date(last[0]).toISOString(),
            current: {
                aurora_power_north_GW: last[1], aurora_power_south_GW: last[2],
                aurora_activity: 'moderate', source: published ? 'swpc-published' : 'grid-estimate', derived: !published,
            },
            series: published ? series : [],
        },
    };
}

async function mockFeeds(page, { auroraBody }) {
    const json = (o, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(o) });
    await page.route('**/api/noaa/aurora', r => r.fulfill(json(auroraBody)));
    await page.route('**/api/noaa/aurora-grid', r => r.fulfill(json({
        data: { updated: new Date().toISOString(), north_gw: 20, south_gw: 18, activity: 'moderate',
            power_source: 'swpc-published', cells: [[250, 66, 40], [252, 66, 35]], cell_count: 2 } })));
    await page.route('**/api/noaa/forecast-3day', r => r.fulfill(json({ data: { entries:
        Array.from({ length: 24 }, (_, k) => ({ t_hours_from_now: -1 + 3 * k, kp: 2 + (k % 3) })) } })));
    await page.route('**/api/hek/coronal-holes', r => r.fulfill(json({ error: 'upstream_unavailable' }, 503)));
    await page.route('**/api/aurora/skill', r => r.fulfill(json({ error: 'skill_unavailable', detail: 'Supabase 404' }, 503)));
}

test.describe('AurOracle live model breakdown', () => {
    test('published series fills AR(3) and Kp-blend on first load', async ({ page }) => {
        await mockFeeds(page, { auroraBody: seriesBody(60) });
        await setAuth(page, 'basic');
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-unlocked/, { timeout: 15_000 });
        const ens = page.locator('#au-ensemble');
        await expect(ens).toContainText('AR(3)', { timeout: 20_000 });
        // Every member row has numbers at +24 h (no "—").
        const rows = await ens.locator('.au-erow:not(.au-ehead)').evaluateAll(els =>
            els.map(e => [...e.querySelectorAll('span')].map(s => s.textContent.trim())));
        const byName = Object.fromEntries(rows.map(r => [r[0], r.slice(1)]));
        for (const m of ['Persistence', 'AR(3)', 'Kp-blend', 'Blend']) {
            expect(byName[m], m).toBeTruthy();
            expect(byName[m].every(v => v !== '—'), `${m}: ${byName[m]}`).toBe(true);
            for (const v of byName[m]) expect(Number(v)).toBeLessThan(200);   // GW, not the old ~20× scale
        }
        await expect(ens).toContainText(/the three models/);
        await expect(ens).not.toContainText(/not yet/);
        // Drivers: SWPC's number, plain (no ≈), realistic.
        await expect(page.locator('#au-drivers')).toContainText(/Hemispheric power \(N\)\s*\d+ GW/);
        await expect(page.locator('#au-drivers')).not.toContainText('≈');
        // A dead scoring service is said out loud, not an empty slot.
        await expect(page.locator('#au-skill')).toContainText(/unavailable/i);
    });

    test('NEGATIVE CONTROL: no series ⇒ agreement "not yet", never "Tight"', async ({ page }) => {
        await mockFeeds(page, { auroraBody: seriesBody(1, { published: false }) });
        await setAuth(page, 'basic');
        await page.goto('/auroracle.html');
        await expect(page.locator('body')).toHaveClass(/au-unlocked/, { timeout: 15_000 });
        const ens = page.locator('#au-ensemble');
        // grid-estimate is never written into the history ⇒ no model runs …
        await expect(ens).toContainText(/warming up|not yet/i, { timeout: 20_000 });
        await expect(ens).not.toContainText(/Tight/);
        // … and the driver says it is an estimate.
        await expect(page.locator('#au-drivers')).toContainText('≈');
    });
});

test.describe('AurOracle nights follow the dark window', () => {
    test('"Tonight" reads the Kp of tonight\'s dark hours, not 6–30 h from now', async ({ page }) => {
        // Kp 6 in the block 2–5 h from now, Kp 1 everywhere else, for a place
        // where it is dark right now. The old "6–30 h from now" slice skipped
        // that block (and after local midnight the old window was the NEXT
        // evening), so it showed Kp 1.0 — the negative control is the old law.
        await mockFeeds(page, { auroraBody: seriesBody(60) });
        await page.route('**/api/noaa/forecast-3day', r => r.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({ data: { entries: Array.from({ length: 24 }, (_, k) => {
                const t = -1 + 3 * k;
                return { t_hours_from_now: t, kp: t === 2 ? 6 : 1 };
            }) } }),
        }));
        // Put the visitor where it is dark right now: the antisolar longitude.
        await page.addInitScript(() => {
            const d = new Date();
            const utcH = d.getUTCHours() + d.getUTCMinutes() / 60;
            window.__antisolarLon = ((utcH - 12) * -15 + 180 + 540) % 360 - 180;
        });
        await page.goto('/auroracle.html');
        const lon = await page.evaluate(() => window.__antisolarLon);
        // Select it through the same entry point the chips use (a saved chip).
        await page.evaluate(async ({ lon }) => {
            const mod = await import('/js/user-location.js');
            mod.addLocationToList({ name: 'Dark Place', lat: 65, lon });
        }, { lon });
        await page.locator('#locbar .chip.saved', { hasText: 'Dark Place' }).click();
        await expect(page.locator('#hero .htile').first()).toContainText('Kp 6.0', { timeout: 15_000 });
    });
});

// ─────────────────────────────────────────────────────────────────────
// 5. The 3D analyzer globe draws an oval, not a white wash
// ─────────────────────────────────────────────────────────────────────

test.describe('AurOracle 3D globe', () => {
    /** Mean RGB of the canvas's four corners (sky — never the globe). */
    async function cornerSky(page) {
        return page.evaluate(() => {
            const g = window.__auroracle.globe; g.stop(); g._renderOnce();
            const gl = g.renderer.getContext(), c = g.canvas, px = new Uint8Array(4);
            const k = c.width / c.clientWidth, h = c.clientHeight;
            let sum = 0;
            for (const [x, y] of [[6, 6], [c.clientWidth - 6, 6], [6, h - 6], [c.clientWidth - 6, h - 6]]) {
                gl.readPixels(Math.floor(x * k), Math.floor((h - y) * k), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
                sum += (px[0] + px[1] + px[2]) / 3;
            }
            return sum / 4;
        });
    }

    test('sky stays dark with a full oval drawn; labels stay on the card', async ({ page }) => {
        await mockFeeds(page, { auroraBody: seriesBody(60) });
        // A full, bright ring at 66°N every 2° of longitude.
        await page.route('**/api/noaa/aurora-grid', r => r.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ data: { updated: new Date().toISOString(), north_gw: 40, south_gw: 35, activity: 'active',
                power_source: 'swpc-published', cells: Array.from({ length: 180 }, (_, i) => [i * 2, 66, 60]), cell_count: 180 } }) }));
        await page.goto('/auroracle.html');
        await page.waitForFunction(() => window.__auroracle?.globe?._pointsMesh, null, { timeout: 30_000 });
        expect(await cornerSky(page)).toBeLessThan(40);
        // Every visible label sprite projects inside the canvas, none overlapping.
        const boxes = await page.evaluate(() => {
            const g = window.__auroracle.globe; g._renderOnce();
            const out = [];
            for (const grp of [g._pinGroup, g._refGroup]) for (const o of grp?.children || []) {
                if (!o.isSprite || !o.visible) continue;
                const v = o.position.clone().project(g.camera);
                out.push([(v.x * 0.5 + 0.5) * g.canvas.clientWidth, (-v.y * 0.5 + 0.5) * g.canvas.clientHeight]);
            }
            return { n: out.length, w: g.canvas.clientWidth, h: g.canvas.clientHeight, out };
        });
        expect(boxes.n).toBeGreaterThan(0);
        for (const [x, y] of boxes.out) { expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(boxes.w); expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(boxes.h); }
    });

    test('NEGATIVE CONTROL: the old (300 / z) point size washes the sky out', async ({ page }) => {
        await mockFeeds(page, { auroraBody: seriesBody(60) });
        await page.route('**/api/noaa/aurora-grid', r => r.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ data: { updated: new Date().toISOString(), north_gw: 40, south_gw: 35, activity: 'active',
                power_source: 'swpc-published', cells: Array.from({ length: 180 }, (_, i) => [i * 2, 66, 60]), cell_count: 180 } }) }));
        await page.goto('/auroracle.html');
        await page.waitForFunction(() => window.__auroracle?.globe?._pointsMesh, null, { timeout: 30_000 });
        // The old law is the new one ×100 — reproduce it through the size uniform.
        await page.evaluate(() => { window.__auroracle.globe._pointsMat.uniforms.uSize.value *= 100; });
        expect(await cornerSky(page)).toBeGreaterThan(150);
    });
});

test.describe('AurOracle draws the COMPLETE OVATION grid', () => {
    // A planted ring at 58–64° N, dim at its edge: the cells AurOracle uses
    // must come from `band` (every 1° cell), not the capped `cells` list.
    const coords = [];
    for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) {
        const p = lat >= 58 && lat <= 64 ? (lat === 58 ? 5 : 30) : 0;
        coords.push([lon, lat, p]);
    }
    for (const withBand of [true, false]) {
        test(withBand ? 'band ⇒ the 1° grid, edge cells included'
                      : 'NEGATIVE CONTROL: no band ⇒ the capped list', async ({ page }) => {
            await mockFeeds(page, { auroraBody: seriesBody(60) });
            await page.unroute('**/api/noaa/aurora-grid');
            await page.route('**/api/noaa/aurora-grid', r => r.fulfill({ status: 200, contentType: 'application/json',
                body: JSON.stringify({ data: { updated: new Date().toISOString(), north_gw: 20, south_gw: 18,
                    activity: 'moderate', power_source: 'swpc-published',
                    cells: [[250, 62, 30], [252, 62, 30]], cell_count: 2,
                    ...(withBand ? { band: encodeBand(coords) } : {}) } }) }));
            await setAuth(page, 'basic');
            await page.goto('/auroracle.html');
            await page.waitForFunction(() => window.__auroracle?.state?.cellsSource, null, { timeout: 30_000 });
            const r = await page.evaluate(() => {
                const s = window.__auroracle.state;
                return { src: s.cellsSource, n: s.cells.length, edge: s.cells.filter(c => c[1] === 58).length };
            });
            if (withBand) {
                expect(r.src).toBe('band');
                expect(r.edge).toBe(360);
                expect(r.n).toBe(360 * 7);
            } else {
                expect(r.src).toBe('cells');
                expect(r.edge).toBe(0);
            }
        });
    }
});
