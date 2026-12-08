/**
 * nav-flicker.spec.js — the nav's hover behaviour RECORDED, not sampled.
 *
 * nav-responsive.spec.js checks end states. This spec drives human-like
 * pointer paths (tests/helpers/nav-paths.mjs) through the shared scenarios
 * (tests/helpers/nav-scenarios.mjs), records every frame with the in-page
 * probe (nav-probe.mjs) and fails on any flicker the PURE analyzer
 * (nav-flicker.mjs) finds — a menu closing under the pointer, a close/reopen
 * bounce, a panel fading under a still pointer.
 *
 * The SAME scenarios run in the real Safari, Chrome, Edge and Firefox through
 * scripts/real-browser-nav.mjs (.github/workflows/nav-real-browsers.yml).
 * Each run ends with a NEGATIVE CONTROL (the 2026-12 rebuild bug put back)
 * that MUST be reported as a flicker, so a green run proves the recorder can
 * still see one.
 */
import { test, expect } from '@playwright/test';
import { runNavScenarios } from './helpers/nav-scenarios.mjs';

const PAGE = '/simulations.html';

function playwrightAdapter(page) {
    return {
        exec: (expr) => page.evaluate(expr),
        // Pace waypoints on the wall clock: one move per frame, never ahead
        // of the path's own timing (a burst of moves is not a hand).
        async move(path) {
            let due = Date.now();
            for (const p of path) {
                await page.mouse.move(p.x, p.y);
                due += p.dt;
                const ahead = due - Date.now();
                if (ahead > 2) await page.waitForTimeout(ahead);
            }
        },
        click: async () => { await page.mouse.down(); await page.mouse.up(); },
        wait: (ms) => page.waitForTimeout(ms),
    };
}

async function boot(page) {
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('body > nav .nav-drop');
    // Let the load-time auth-changed re-renders land before recording.
    await page.waitForTimeout(1500);
}

test.describe('nav hover, recorded', () => {
    test.use({ viewport: { width: 1600, height: 1000 } });
    test.setTimeout(240_000);

    test('no flicker on human-like paths (and the control is caught)', async ({ page }) => {
        await boot(page);
        const out = await runNavScenarios(playwrightAdapter(page), { log: (s) => console.log(s) });
        for (const r of out.results) expect.soft(r.ok, `${r.name}\n  ${r.problems.join('\n  ')}`).toBe(true);
        expect(out.ok).toBe(true);
    });

    test('no flicker on a starved main thread (6× CPU throttle)', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'CPU throttling is a Chromium DevTools feature');
        await boot(page);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
        // The scenario set that exercises timing: re-render, sweep, pin.
        const out = await runNavScenarios(playwrightAdapter(page), { log: (s) => console.log(s), only: ['earth-orbit', 'space-weather', 'local-space'] });
        for (const r of out.results) expect.soft(r.ok, `${r.name}\n  ${r.problems.join('\n  ')}`).toBe(true);
        expect(out.ok).toBe(true);
    });
});
