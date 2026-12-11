/**
 * tests/earth-advisories.spec.js — EarthView never prints a fire / heat /
 * cold advisory computed from its SYNTHETIC weather stand-in.
 * ═══════════════════════════════════════════════════════════════════════════
 * With the weather grid unreachable, WeatherFeed fills its buffers with a
 * procedural circulation (`meta.demo`). Until 2026-12-11 the hover still ran
 * the composite indices on it: "🔥 98 Fire Weather (FFWI)" at 68° N in polar
 * night. js/composite-indices.js `advisoriesFor` now refuses a synthetic frame.
 *
 * The gate plants ONE hot, dry frame (38 °C, 8 % RH everywhere) and hovers the
 * same point twice through the page's own weather-update path:
 *   - marked REAL (demo false)  → advisory rows appear (the positive control:
 *     the planted frame does trip the indices);
 *   - marked SYNTHETIC (demo true) → no advisory row, and a row saying the
 *     values are synthetic and the advisories were withheld.
 * Hermetic (the harness aborts every host but localhost).
 */
import { test, expect } from '@playwright/test';
import { boot, frames } from './helpers/earthview-harness.mjs';

test.setTimeout(300_000);

test('advisories are withheld on a synthetic weather frame', async ({ page }) => {
    await page.addInitScript(() => {
        document.addEventListener('weather-update', (e) => { window.__gateLastWx = e.detail; }, { capture: true });
    });
    const errors = await boot(page, '?verdict=0', { clouds: false });
    await page.waitForFunction(() => window.__gateLastWx?.weatherBuffer, null, { timeout: 120_000 });
    await page.evaluate(() => {
        const el = document.getElementById('rd-temp');
        if (el && !el.checked) { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); }
    });

    const hoverAs = async (demo) => {
        await page.evaluate((demo) => {
            const d = window.__gateLastWx;
            const wb = new Float32Array(d.weatherBuffer.length);
            for (let i = 0; i < wb.length; i += 4) {
                wb[i] = (38 + 60) / 110;     // T = 38 °C   (sampler: x·110 − 60)
                wb[i + 1] = 0.5;             // P mid-range
                wb[i + 2] = 0.08;            // RH 8 %
                wb[i + 3] = 0.25;            // 15 m/s
            }
            document.dispatchEvent(new CustomEvent('weather-update', { detail: {
                ...d, weatherBuffer: wb, meta: { ...d.meta, demo, loaded: !demo } } }));
            const c = document.getElementById('c'), r = c.getBoundingClientRect();
            // Nudge the pointer so the frame loop re-resolves the hover.
            c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + r.width * 0.5 + (demo ? 1 : 0),
                clientY: r.top + r.height * 0.55, bubbles: true }));
        }, demo);
        await frames(page, 3);
        return page.evaluate(() => {
            const box = document.getElementById('ct-readouts');
            return {
                temp: box?.textContent?.match(/(-?\d+(\.\d)?) °C/)?.[1] ?? null,
                adv: box ? box.querySelectorAll('.ct-rd-adv').length : -1,
                notice: box?.querySelector('[data-rd="wx-synthetic"]')?.textContent ?? null,
            };
        });
    };

    const real = await hoverAs(false);
    const synth = await hoverAs(true);
    console.log('[advisories]', JSON.stringify({ real, synth }));

    expect(errors).toEqual([]);
    // Positive control: the planted frame trips the indices when it is real.
    expect(real.temp).toBe('38.0');
    expect(real.adv).toBeGreaterThan(0);
    expect(real.notice).toBeNull();
    // The same frame marked synthetic: no advisory, and the reason is shown.
    expect(synth.temp).toBe('38.0');
    expect(synth.adv).toBe(0);
    expect(synth.notice).toMatch(/synthetic.*advisories withheld/);
});
