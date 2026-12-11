/**
 * tests/earth-advisories.spec.js — EarthView never prints a fire / heat /
 * cold advisory computed from its SYNTHETIC weather stand-in.
 * ═══════════════════════════════════════════════════════════════════════════
 * With the weather grid unreachable, WeatherFeed fills its buffers with a
 * procedural circulation (`meta.demo`). Until 2026-12-11 the hover still ran
 * the composite indices on it: "🔥 98 Fire Weather (FFWI)" at 68° N in polar
 * night. js/composite-indices.js `advisoriesFor` now refuses a synthetic frame.
 *
 * Since 2026-12-11 (owner request) a synthetic frame also shows NO warning of
 * any kind: its weather rows are drawn grey and italic with a striped SIM tag
 * under a neutral SIMULATED WEATHER header, so they cannot be read as
 * measurements and nothing on them looks like a real advisory.
 *
 * The gate turns on four weather readouts and plants frames through the
 * page's own weather-update path, hovering the same point each time:
 *   - hot + dry, REAL (demo false)  → advisory rows with their severity, no
 *     SIM label anywhere (the positive control: the frame trips the indices);
 *   - mild + humid, REAL → no advisory at all (real alerts only when they apply);
 *   - hot + dry, SYNTHETIC (demo true) → zero advisory rows, zero warning
 *     icons, the header, and EVERY weather row labelled SIM and greyed.
 * Hermetic (the harness aborts every host but localhost).
 */
import { test, expect } from '@playwright/test';
import { boot, frames } from './helpers/earthview-harness.mjs';

test.setTimeout(300_000);

test('only real weather raises alerts; synthetic readouts are labelled SIM', async ({ page }) => {
    await page.addInitScript(() => {
        document.addEventListener('weather-update', (e) => { window.__gateLastWx = e.detail; }, { capture: true });
    });
    const errors = await boot(page, '?verdict=0', { clouds: false });
    await page.waitForFunction(() => window.__gateLastWx?.weatherBuffer, null, { timeout: 120_000 });
    await page.evaluate(() => {
        for (const id of ['rd-temp', 'rd-pressure', 'rd-humidity', 'rd-wind']) {
            const el = document.getElementById(id);
            if (el && !el.checked) { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); }
        }
    });

    const hoverAs = async (demo, hot = true) => {
        await page.evaluate(([demo, hot]) => {
            const d = window.__gateLastWx;
            const wb = new Float32Array(d.weatherBuffer.length);
            for (let i = 0; i < wb.length; i += 4) {
                wb[i] = ((hot ? 38 : 20) + 60) / 110;   // T (sampler: x·110 − 60)
                wb[i + 1] = 0.5;                        // P mid-range
                wb[i + 2] = hot ? 0.08 : 0.95;          // RH 8 % / 95 %
                wb[i + 3] = hot ? 0.25 : 0.05;          // 15 / 3 m/s
            }
            document.dispatchEvent(new CustomEvent('weather-update', { detail: {
                ...d, weatherBuffer: wb, meta: { ...d.meta, demo, loaded: !demo } } }));
            const c = document.getElementById('c'), r = c.getBoundingClientRect();
            // Nudge the pointer so the frame loop re-resolves the hover.
            c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + r.width * 0.5 + (demo ? 1 : 0),
                clientY: r.top + r.height * 0.9, bubbles: true }));
        }, [demo, hot]);
        await frames(page, 3);
        return page.evaluate(() => {
            const box = document.getElementById('ct-readouts');
            const wxRows = [...box.querySelectorAll('[data-wx]')];
            const val = box.querySelector('[data-wx] .ct-rd-val');
            return {
                temp: box?.textContent?.match(/(-?\d+(\.\d)?) °C/)?.[1] ?? null,
                adv: box.querySelectorAll('.ct-rd-adv').length,
                advSev: [...box.querySelectorAll('.ct-rd-adv')].map(a => a.dataset.sev),
                warnIcons: (box.textContent.match(/[⚠🔥]/gu) || []).length,
                header: box.querySelector('[data-rd="wx-synthetic"]')?.textContent ?? null,
                headerFirstOfWx: box.querySelector('[data-rd="wx-synthetic"]')?.nextElementSibling?.hasAttribute('data-wx') ?? false,
                wxRows: wxRows.length,
                wxLabelled: wxRows.filter(r => r.dataset.synthetic === '1'
                    && r.querySelector('.ct-rd-syn-tag')?.textContent === 'SIM').length,
                anySynthetic: box.querySelectorAll('[data-synthetic], .ct-rd-syn-tag').length,
                valColor: val ? getComputedStyle(val).color : null,
                valItalic: val ? getComputedStyle(val).fontStyle : null,
                // #app clips: the whole tooltip must sit inside the canvas or
                // its LAST rows — the advisories — are the ones cut off.
                tipInside: (() => {
                    const t = document.getElementById('coord-tip').getBoundingClientRect();
                    const c = document.getElementById('c').getBoundingClientRect();
                    return t.top >= c.top && t.bottom <= c.bottom && t.left >= c.left && t.right <= c.right;
                })(),
            };
        });
    };

    const real = await hoverAs(false);
    const mild = await hoverAs(false, false);
    const synth = await hoverAs(true);
    console.log('[advisories]', JSON.stringify({ real, mild, synth }));

    expect(errors).toEqual([]);
    // REAL, hot + dry: the alerts appear with their severities, and no row
    // anywhere carries a synthetic label.
    expect(real.temp).toBe('38.0');
    expect(real.adv).toBeGreaterThan(0);
    expect(real.advSev.every(s => ['info', 'caution', 'warning', 'danger'].includes(s))).toBe(true);
    expect(real.wxRows).toBeGreaterThanOrEqual(4);
    expect(real.anySynthetic).toBe(0);
    expect(real.header).toBeNull();
    // REAL, mild + humid (20 °C, 95 %): no alert where none applies.
    expect(mild.temp).toBe('20.0');
    expect(mild.adv).toBe(0);
    expect(mild.anySynthetic).toBe(0);
    // SYNTHETIC, the same hot + dry frame: no alert and no warning of any kind.
    expect(synth.temp).toBe('38.0');
    expect(synth.adv).toBe(0);
    expect(synth.warnIcons).toBe(0);
    expect(synth.header).toMatch(/SIMULATED WEATHER.*not real conditions/);
    expect(synth.headerFirstOfWx).toBe(true);
    // ...and EVERY weather value says SIM, drawn grey + italic, never in the
    // reading colour (or any advisory colour).
    expect(synth.wxRows).toBe(real.wxRows);
    expect(synth.wxLabelled).toBe(synth.wxRows);
    expect(synth.valColor).not.toBe(real.valColor);
    expect(synth.valItalic).toBe('italic');
    expect([real.tipInside, mild.tipInside, synth.tipInside]).toEqual([true, true, true]);
});
