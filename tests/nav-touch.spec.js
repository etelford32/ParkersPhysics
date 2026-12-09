/**
 * nav-touch.spec.js — the nav driven by a FINGER, recorded frame by frame.
 *
 * The touch half of nav-flicker.spec.js: the same in-page probe and analyzer,
 * driven through tests/helpers/nav-touch-scenarios.mjs on two layouts:
 *   - a phone (390 × 844): the burger panel, its scroll lock, the accordions,
 *     scrolling inside the panel, a re-render under an open accordion;
 *   - an iPad in landscape (1366 × 1024): wider than the 1280 px burger
 *     breakpoint, so the HOVER bar driven by taps — nothing tested that before.
 * Each layout ends with NEGATIVE CONTROLS (a compatibility event opening the
 * menu on touchend so the tap shuts it; a raw rebuild dropping the panel and
 * orphaning the scroll lock; an open accordion clipped) that must be caught.
 */
import { test, expect } from '@playwright/test';
import { runNavTouchScenarios } from './helpers/nav-touch-scenarios.mjs';

const PAGE = process.env.NAV_TOUCH_PAGE || '/simulations.html';

function touchAdapter(page, browserName) {
    return {
        reload: () => boot(page),
        exec: (expr) => page.evaluate(expr),
        tap: (x, y) => page.touchscreen.tap(x, y),
        // No swipe here: headless Chromium answers Input.synthesizeScrollGesture
        // with a pointerdown + pointerup and no touchmove — a TAP, not a scroll
        // (measured 2026-12: the panel never moved, and on the consent banner
        // the "swipe" closed the menu). The runner scrolls the panel from the
        // page and says so; the real finger scroll is in scripts/real-mobile-nav.mjs
        // (Chrome on an Android emulator, Safari on an iOS simulator).
        swipe: undefined,
        wait: (ms) => page.waitForTimeout(ms),
    };
}

async function boot(page) {
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('body > nav .nav-drop', { state: 'attached' });
    await page.waitForTimeout(1500);   // the load-time auth-changed re-renders
}

const LAYOUTS = [
    { name: 'phone', viewport: { width: 390, height: 844 }, mobile: true },
    { name: 'iPad landscape', viewport: { width: 1366, height: 1024 }, mobile: false },
];

for (const L of LAYOUTS) {
    test.describe(`nav touch, recorded — ${L.name}`, () => {
        test.setTimeout(240_000);
        test.use({ viewport: L.viewport, hasTouch: true });

        test('no flicker, jump or stuck lock under a finger (and the controls are caught)', async ({ browser, browserName }) => {
            // isMobile is not supported on Firefox; hasTouch is.
            const context = await browser.newContext({
                viewport: L.viewport, hasTouch: true,
                ...(L.mobile && browserName !== 'firefox' ? { isMobile: true, deviceScaleFactor: 1 } : {}),
            });
            const page = await context.newPage();
            try {
                await boot(page);
                const out = await runNavTouchScenarios(touchAdapter(page, browserName), { log: (s) => console.log(s) });
                expect(out.env.layout).toBe(L.viewport.width <= 1280 ? 'burger' : 'bar');
                for (const r of out.results) expect.soft(r.ok, `${r.name}\n  ${r.problems.join('\n  ')}`).toBe(true);
                expect(out.ok).toBe(true);
            } finally {
                await context.close();
            }
        });
    });
}
