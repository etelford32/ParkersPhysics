/**
 * climalytix-rain.spec.js — browser gate for the Rain outlook card on climalytix.html
 * (js/climalytix/precip-view.js over precip-site.js → precip-outlook.js + precip-normals.js).
 * The arithmetic is node-gated (tests/climalytix-precip-site.mjs, tests/precip-normals.mjs,
 * tests/precip-outlook.mjs); this proves the page reads the right three inputs and says
 * what it knows.
 *
 * The GEFS archive is a closed-form body (fixtures `gefsFixture`: dry except a 16 mm/day
 * spell in bucket starts [72, 120) h, members scaled 0…2×); the normals and the
 * calibration are the REAL baked files, served by the dev server.
 *
 *   · the card draws daily odds (≤ 10 days, never a past day) and four weeks, names the
 *     gauge its normal comes from, and the wet days read wetter than the dry ones
 *   · the members are shown as a RAW count, never a probability
 *   · NEGATIVE CONTROL: no GEFS run ⇒ the card says so and draws no odds — nothing is
 *     substituted from the GFS archive the same route also serves
 *   · a place with no long-record gauge within 75 km gets no odds and says why
 */
import { test, expect } from '@playwright/test';
import { installClimalytixMocks } from './fixtures/climalytix-mocks.mjs';

const BOULDER = { lat: 40.015, lon: -105.271, city: 'Boulder, CO' };
test.describe.configure({ timeout: 120_000 });
test.use({ locale: 'en-US', timezoneId: 'America/Denver', reducedMotion: 'reduce' });

async function boot(page, { mocks = {}, path = '/climalytix.html' } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    await installClimalytixMocks(page, mocks);
    await page.addInitScript((device) => {
        localStorage.setItem('pp_consent_v1', JSON.stringify({ strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 }));
        localStorage.setItem('ppx_user_location', JSON.stringify(device));
        localStorage.setItem('pp_auth', JSON.stringify({ signedIn: false, location: device }));
    }, BOULDER);
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const r = window.__climalytix?.state.rain; return r && r.state !== 'loading' && r.state !== 'idle'; },
        null, { timeout: 60_000 });
    return errors;
}
const rain = (page) => page.evaluate(() => window.__climalytix.state.rain);

test('daily odds and four weeks from our GEFS archive, against the nearest gauge’s normal', async ({ page }) => {
    const errors = await boot(page);
    const r = await rain(page);
    expect(r.state).toBe('ok');
    expect(r.gauge, 'a Boulder gauge is within reach').toMatch(/^US/);
    const card = page.locator('#cx-rain');
    await expect(card.locator('.cx-rn-lead')).toContainText(`rain gauge ${r.gauge}`);
    await expect(card.locator('.cx-role')).toHaveText('Our archive');

    const shown = r.days.filter((d) => !d.past);
    expect(r.days).toHaveLength(10);
    await expect(card.locator('.cx-rn-day')).toHaveCount(shown.length);
    expect(shown.every((d) => d.ok)).toBe(true);
    // Boulder's local day starts at 06 UT: day 3 = bucket starts 78–96 h, all wet (16 mm);
    // day 1 is dry. The calibrated odds must follow.
    const byLead = Object.fromEntries(r.days.map((d) => [d.lead, d]));
    expect(byLead[3].pWet).toBeGreaterThan(byLead[1].pWet + 0.3);
    expect(byLead[3].membersWet).toEqual({ wet: 4, of: 5 });
    expect(byLead[1].membersWet).toEqual({ wet: 0, of: 5 });
    expect(r.weeks).toHaveLength(4);
    expect(r.weeks.every((w) => w.ok)).toBe(true);
    await expect(card.locator('.cx-rn-week')).toHaveCount(4);
    await expect(card.locator('.cx-rn-chip')).toContainText('right about rain');

    // The members are a RAW count in the fold, never presented as odds.
    await card.locator('.cx-rn-more summary').click();
    await expect(card.locator('.cx-rn-rawh')).toContainText('raw — not calibrated');
    if (!byLead[3].past) await expect(card.locator('.cx-rn-raw')).toContainText('4 of 5 members');
    await expect(card.locator('.cx-rn-days')).not.toContainText('members');
    expect(errors).toEqual([]);
});

test('with an ECMWF run, days 1–10 come from ECMWF (credited); without one, GEFS answers from its own rows and says so', async ({ page }) => {
    const errors = await boot(page, { mocks: { ecmwf: 'fresh' } });
    const r = await rain(page);
    expect(r.state).toBe('ok');
    const shown = r.days.filter((d) => !d.past);
    expect(shown.every((d) => d.forecast === 'ecmwf' && !d.fallback && d.ok)).toBe(true);
    const card = page.locator('#cx-rain');
    await expect(card.locator('.cx-rn-src')).toContainText('the ECMWF ensemble (ECMWF open data, CC BY 4.0)');
    await expect(card.locator('.cx-rn-src')).not.toContainText('ECMWF had no run');
    // the mock's ECMWF run is a day newer than GEFS's (as in production most of the day), so
    // week 1 — on GEFS's dates — is GEFS's own calibration, and the line says why
    expect(r.weeks[0].fallback).toBe(true);
    await expect(card.locator('.cx-rn-src')).toContainText("Week 1: GEFS with its own (lower) calibration");
    // weeks 2–4 are GEFS's (past ECMWF's 360 h)
    expect(r.weeks.slice(1).every((w) => w.forecast === 'gefs')).toBe(true);
    expect(errors).toEqual([]);

    const p2 = await page.context().newPage();
    const errors2 = await boot(p2);                  // default mocks: no ECMWF run published
    const r2 = await rain(p2);
    expect(r2.days.filter((d) => !d.past).every((d) => d.forecast === 'gefs' && d.fallback)).toBe(true);
    await expect(p2.locator('#cx-rain .cx-rn-src')).toContainText('ECMWF had no run, so GEFS answers with its own (lower) calibration');
    expect(errors2).toEqual([]);
});

test('NEGATIVE CONTROL: no GEFS run ⇒ the card says so and draws no odds', async ({ page }) => {
    const errors = await boot(page, { mocks: { gefs: 'unpublished' } });
    const r = await rain(page);
    expect(r.state).toBe('down');
    expect(r.why).toBe('no_run_published');
    await expect(page.locator('#cx-rain .cx-rn-down')).toContainText('no ensemble run has been ingested yet');
    await expect(page.locator('#cx-rain .cx-rn-day')).toHaveCount(0);
    await expect(page.locator('#cx-rain .cx-rn-week')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('a place with no long-record gauge within 75 km gets no odds, and says why', async ({ page }) => {
    const errors = await boot(page, { path: '/climalytix.html?lat=-12.00&lon=-140.00&name=Open%20Pacific' });
    const r = await rain(page);
    expect(r.state).toBe('ok');
    expect(r.gauge).toBeNull();
    expect(r.days.every((d) => !d.ok && d.reason === 'no-normal')).toBe(true);
    await expect(page.locator('#cx-rain .cx-rn-lead')).toContainText('No long-record rain gauge within 75 km');
    await expect(page.locator('#cx-rain .cx-rn-day[data-state="ok"]')).toHaveCount(0);
    expect(errors).toEqual([]);
});
