/**
 * earth-rain-outlook.spec.js — browser gate for EarthView's rain odds: the verdict card's
 * "Rain odds" section and the rain lane on the time strip (js/verdict-rain.js over the
 * shared js/precip-feed.js → precip-site.js → precip-outlook.js + precip-normals.js).
 * The arithmetic is node-gated (tests/verdict-rain-model.mjs and the precip gates); this
 * proves the page reads the right inputs, draws them on ONE clock, and says what it knows.
 *
 * GEFS is the closed-form archive body (`gefsFixture`: dry except 16 mm/day on bucket
 * starts [72, 120) h); the normals and the calibration are the REAL baked files.
 *
 *   · the card draws ≤ 10 day cells (no past day) + 4 weeks, names the gauge, and its
 *     numbers are the source's own
 *   · the time strip carries the SAME odds as a lane, day cells then week cells
 *   · a tapped day moves the clock (the slider's value) to that day's local noon
 *   · NEGATIVE CONTROL: no GEFS run ⇒ the card says so, draws no odds, and the lane is empty
 */
import { test, expect } from '@playwright/test';
import { rememberOpen } from './helpers/earth-panels.mjs';
import { gefsFixture } from './fixtures/climalytix-mocks.mjs';

const BOULDER = { lat: 40.015, lon: -105.271, city: 'Boulder', displayName: 'Boulder, CO' };
test.describe.configure({ timeout: 240_000 });
test.use({ locale: 'en-US', timezoneId: 'America/Denver', reducedMotion: 'reduce' });

async function boot(page, { gefs = 'fresh' } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    const now = Date.now();
    await page.addInitScript((loc) => {
        localStorage.setItem('pp_consent_v1', JSON.stringify({ strict: true, functional: true, analytics: false, ts: Date.now(), version: 1 }));
        localStorage.setItem('ppx_user_location', JSON.stringify(loc));
    }, BOULDER);
    await rememberOpen(page, { card: true, timeline: true });
    // Everything external fails fast; only the archive answers.
    await page.route(/open-meteo\.com|api\/donki|swpc\.noaa|services\.swpc/, (r) => r.abort());
    await page.route('**/api/climalytix/nwp?*', (route) => {
        const u = new URL(route.request().url());
        if (u.searchParams.get('source') !== 'gefs') return route.fulfill({ status: 503, json: { error: 'not_mocked' } });
        const site = { lat: +u.searchParams.get('lat'), lon: +u.searchParams.get('lon') };
        if (gefs === 'unpublished') {
            return route.fulfill({ json: { schema: 1, source: 'gefs', site, freshness: 'expired', reasons: ['no_run_published'], series: null } });
        }
        return route.fulfill({ json: gefsFixture(now, site) });
    });
    await page.goto('/earth.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
        const s = document.querySelector('.ev-verdict-rain')?.dataset.state;
        return s && s !== 'loading';
    }, null, { timeout: 180_000 });
    // The rain odds are one line of the menu's Forecast tab until opened.
    await page.evaluate(() => {
        const d = document.querySelector('details[data-ev-fold="rain"]');
        if (d && !d.open) d.querySelector('summary').click();
    });
    await expect(page.locator('details[data-ev-fold="rain"]')).toHaveAttribute('open', '');
    return errors;
}

test('the card and the time strip draw the same calibrated odds; a tapped day moves the clock', async ({ page }) => {
    const errors = await boot(page);
    const card = page.locator('.ev-verdict-rain');
    await expect(card).toHaveAttribute('data-state', 'ok');
    const m = await page.evaluate(() => {
        const r = window.__evRain;
        return { offsetS: r.offsetS, gauge: r.model.gauge?.id, days: r.model.days.map((d) => ({ lead: d.lead, date: d.date, past: d.past, ok: d.outlook.ok, p: d.outlook.pWet })), weeks: r.model.weeks.length };
    });
    expect(m.offsetS, 'the location’s own zone (Denver, December)').toBe(-7 * 3600);
    expect(m.gauge).toMatch(/^US/);
    await expect(card.locator('.ev-verdict-rnote')).toContainText(`rain gauge ${m.gauge}`);
    const shown = m.days.filter((d) => !d.past);
    await expect(card.locator('.ev-verdict-rday')).toHaveCount(shown.length);
    expect(shown.length).toBeLessThanOrEqual(10);
    await expect(card.locator('.ev-verdict-rweek')).toHaveCount(4);
    // The card prints the source's own numbers.
    const first = shown.find((d) => d.ok);
    await expect(card.locator(`.ev-verdict-rday[data-lead="${first.lead}"] .ev-verdict-rp`)).toHaveText(`${Math.round(first.p * 100)}%`);
    // The wet spell reads wetter than the dry days.
    const byLead = Object.fromEntries(m.days.map((d) => [d.lead, d]));
    expect(byLead[3].p).toBeGreaterThan(byLead[1].p + 0.3);

    // The time strip's lane is the same outlook on the slider's axis.
    await page.waitForFunction(() => (window.__evTimeStrip?.debug().rain ?? []).length > 0, null, { timeout: 60_000 });
    const lane = await page.evaluate(() => window.__evTimeStrip.debug().rain);
    const dayCells = lane.filter((c) => c.kind === 'day');
    for (const c of dayCells) expect(c.p).toBe(byLead[c.lead].p);
    expect(dayCells.every((c) => new Date(c.t0).getUTCHours() === 7 || c.t0 === Math.min(...lane.map((x) => x.t0)))).toBe(true);
    expect(lane.some((c) => c.kind === 'week'), 'the slider reaches past day 10: a week cell').toBe(true);

    // Tap a day → the clock moves to its local noon (the slider's own value).
    const target = shown.find((d) => d.ok && d.lead >= 3);
    const btn = card.locator(`.ev-verdict-rday[data-lead="${target.lead}"]`);
    const noon = Number(await btn.getAttribute('data-ev-rain-day'));
    expect(new Date(noon).getUTCHours(), 'local noon in Denver is 19 UT').toBe(19);
    const before = Date.now();
    await btn.click();
    const v = Number(await page.locator('#tc-scrub').inputValue());
    expect(Math.abs(v - (noon - before) / 60_000)).toBeLessThan(5);
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: no GEFS run ⇒ the card says so, draws no odds, and the strip has no lane', async ({ page }) => {
    const errors = await boot(page, { gefs: 'unpublished' });
    const card = page.locator('.ev-verdict-rain');
    await expect(card).toHaveAttribute('data-state', 'down');
    await expect(card).toHaveAttribute('data-why', 'no_run_published');
    await expect(card.locator('.ev-verdict-rnote')).toContainText('no ensemble run has been ingested yet');
    await expect(card.locator('.ev-verdict-rday')).toHaveCount(0);
    const lane = await page.evaluate(() => window.__evTimeStrip?.debug().rain ?? []);
    expect(lane).toEqual([]);
    expect(errors).toEqual([]);
});
