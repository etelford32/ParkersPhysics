import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * earth-surface-light.spec.js — EarthView's surface is physically lit, in PIXELS.
 *
 * `node tests/earth-surface-light.mjs` pins the model (js/earth-surface-light.js).
 * This gate reads the FINAL frame — after the page's ACES + sRGB output pass,
 * through `window.__evFrameStats` — because a model that is right in JS can
 * still be wrong on screen (the 2026-10-30 review found the wind palette
 * tested in arrays and washed out on the canvas). Same frames, two shaders:
 * the physical default and `?earthlight=legacy`, which is the NEGATIVE CONTROL
 * — every check below must fail on it, or the gate cannot see the bug.
 *
 *   1. DARK NIGHT. The share of the night-side disc where any ground shows
 *      at all (max channel ≥ 8): legacy drew the night as the daytime photo
 *      at ~86 % of the night disc, physical leaves starlight + airglow (black after the tone
 *      curve) and the lamps. A coverage, not a mean — the lamps are bright
 *      and a mean would let them carry a lit-up night past the gate.
 *   2. LAMPS ARE EMITTERS. Lamp-core pixels (max channel ≥ 150) on the night
 *      disc: legacy multiplied the lamps by its 0.35 lighting floor, physical
 *      adds them after the lighting.
 *   3. THE MAP SURVIVES NOON. The sunward disc is white-balanced to the
 *      zenith beam, so its mean brightness stays within 15 % of the legacy
 *      render — physics must not quietly re-expose the page.
 *   4. Both shaders COMPILE (no WebGLProgram error) and the page throws nothing.
 *
 * Hermetic: unpkg is egress-blocked here, so the four three-globe maps are
 * served from assets/earth (the SAME images, resized — assets/earth/SOURCES.md).
 * The night map stands in as lights-2k (lamps only, already floor-subtracted,
 * so the shader's floor dims its faint lamps: the cores this gate counts
 * survive). Layers that would add light of their own are switched off.
 *
 * Run with --workers=1 on the sandbox: parallel SwiftShader workers kill the
 * browser session (EARTHVIEW_VISUAL_DIALIN_PLAN.md §2).
 */

test.describe.configure({ timeout: 600_000 });

const MAPS = {
    'earth-blue-marble.jpg': 'assets/earth/day-2k.webp',
    'earth-night.jpg':       'assets/earth/lights-2k.webp',
    'earth-water.png':       'assets/earth/water-2k.webp',
    'earth-topology.png':    'assets/earth/relief-2k.webp',
};
const OFF_LAYERS = ['lyr-clouds', 'lyr-obs-sst', 'lyr-isobars', 'lyr-wind', 'lyr-cities', 'lyr-atm',
                    'lyr-obs-precip', 'lyr-obs-fires', 'lyr-obs-snow', 'lyr-rotate', 'lyr-weather',
                    // The aurora is an emitter, not surface light — and since 2026-12-09 it is
                    // NOAA's OVATION map, which draws on any night (the Kp ring stayed dark
                    // below Kp 1.5, so on quiet days it never entered this measurement).
                    'lyr-aurora'];

async function measure(page, query, { storm = false } = {}) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (m) => {
        if (m.type() === 'error' && /WebGLProgram|Shader Error|ERROR: \d+:\d+/.test(m.text())) errors.push(m.text().slice(0, 600));
    });
    await page.route(/three-globe@[^/]+\/example\/img\//, (route) => {
        const name = route.request().url().split('/').pop();
        const file = MAPS[name];
        if (!file) return route.abort();
        return route.fulfill({ status: 200, contentType: 'image/webp', body: readFileSync(new URL(`../${file}`, import.meta.url)) });
    });
    // On `window` the page's own swpc-update listener runs BEFORE any listener a
    // test adds later (measured: a capture listener added after boot saw the
    // live event and swallowed it, and the page had already applied it), so
    // the swallow goes in ahead of every page script and arms on __gateHoldSw.
    await page.addInitScript(() => {
        window.addEventListener('swpc-update', (e) => {
            if (window.__gateHoldSw && !e.detail?.__gate) e.stopImmediatePropagation();
        }, { capture: true });
    });
    await page.goto('/earth.html' + query, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await page.waitForFunction(() => typeof window.__evFrameStats === 'function', null, { timeout: 120_000 });
    // The textures resolve asynchronously; wait until the day map is on the globe.
    await page.waitForTimeout(12_000);
    await page.evaluate((ids) => {
        for (const id of ids) {
            const el = document.getElementById(id);
            if (el && el.checked) { el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); }
        }
        const lights = document.getElementById('lyr-lights');
        if (lights && !lights.checked) { lights.checked = true; lights.dispatchEvent(new Event('change', { bubbles: true })); }
    }, OFF_LAYERS);
    await page.waitForTimeout(1_500);

    // ONE fixed place and a Sun held relative to the camera, so the numbers
    // do not depend on the time of day the gate runs at: the first version
    // aimed at whatever the clock's Sun lit, and the night disc's content
    // (ocean or continents) moved the legacy control from 0.365 to 0.22
    // between two runs. Europe / North Africa: land and cities in view.
    await page.evaluate(() => {
        const r = document.getElementById('lyr-rotate');
        if (r?.checked) { r.checked = false; r.dispatchEvent(new Event('change', { bubbles: true })); }
        window.flyToLatLon(35, 15, 3.0);
        window.__evSeaNight(undefined, { moon: { u: [1, 0, 0], level: 0 } });      // a moonless night (js/moonlight.js)
    });
    await page.waitForFunction(() => !window.__evCamera().flying, null, { timeout: 120_000 });
    const views = {};
    for (const [name, sign] of [['day', 1], ['night', -1]]) {
        // PLANTED SPACE WEATHER, so no number here depends on NOAA (the local dev
        // server reaches it live). The space-weather ground glows — X-ray dayside
        // flash, ring-current band, southward-Bz wash — are display cues: on the
        // physical path they ride the Aurora switch since 2026-12-10 (before that
        // an ordinary active day lit 28 % (Dst) to 81 % (Bz) of this night disc
        // with every layer off), while the legacy path draws them ungated, and a
        // live X-ray flash lifted legacy's noon to 146.8 against 124.7 recorded.
        // So BOTH pages are measured under one QUIET state, and the physical night
        // is re-measured under a STORM (Dst -200 nT, Bz -30 nT, X-ray flash full)
        // that drives every glow to full — it must stay dark with the Aurora off.
        // The swallow (addInitScript) keeps the live feed from replacing either.
        await page.evaluate(({ stormy }) => {
            window.__gateHoldSw = true;
            const base = window.__evLastSw?.() ?? {};
            window.dispatchEvent(new CustomEvent('swpc-update', { detail: { ...base, __gate: true,
                dst_index: stormy ? -200 : 0,
                derived: { ...(base.derived ?? {}), xray_intensity: stormy ? 1 : 0 },
                solar_wind: { ...(base.solar_wind ?? {}), bz: stormy ? -30 : 0 } } }));
        }, { stormy: name === 'night' && storm });
        views[name] = await page.evaluate(async (sign) => {
            const [x, y, z] = window.__evCamera().pos;
            // Day: the Sun 20° north of the camera (overhead light, the
            // ocean glint off the measured box). Night: straight behind the globe.
            const r = Math.hypot(x, y, z), p = [x / r, y / r, z / r];
            let t = [-p[1] * p[0], 1 - p[1] * p[1], -p[1] * p[2]];
            const tl = Math.hypot(...t) || 1; t = t.map(v => v / tl);
            const c = Math.cos(Math.PI / 9), s = Math.sin(Math.PI / 9);
            const d = [p[0] * c + t[0] * s, p[1] * c + t[1] * s, p[2] * c + t[2] * s];
            window.__evSetSunDir(sign * d[0], sign * d[1], sign * d[2]);
            // The override is applied INSIDE animate() and __evFrameStats renders
            // without it, so let the loop run before reading: measured in the
            // same task, the 'night' read showed the day pose's light (night
            // brighter than day, 116.9 vs 60.1) — the first run of this version.
            for (let i = 0; i < 3; i++) await new Promise(res => requestAnimationFrame(res));
            // The disc: the centre half of the shorter side (at 3 R the globe's radius is ~0.97 of the half-height).
            const cv = document.querySelector('#c');
            const W = cv.width, H = cv.height;
            const side = Math.floor(Math.min(W, H) * 0.5);
            const box = { x: (W - side) >> 1, y: (H - side) >> 1, w: side, h: side };
            window.__evFrameStats(box);                               // settle one frame at the new pose
            const all  = window.__evFrameStats({ ...box, lit: 0 });   // meanMax over every pixel
            const seen = window.__evFrameStats({ ...box, lit: 8 });     // any ground visible at all
            // Lamps on the SAME map as legacy has (js/earth-sea-night.js brings a far finer one, whose cores are fewer pixels).
            window.__evSeaNight(false);
            const core = window.__evFrameStats({ ...box, lit: 150 });
            window.__evSeaNight(true);
            const sw = window.__evLastSw?.() ?? {};
            return { meanMax: all.meanMax, fracSeen: seen.lit / seen.n, lampCores: core.lit, n: all.n,
                     planted: { dst: sw.dst_index, bz: sw.solar_wind?.bz, xray: sw.derived?.xray_intensity } };
        }, sign);
    }
    return { views, errors };
}

test('physical surface: dark night, emitted lamps, the map at noon — and legacy fails each', async ({ page, browser }) => {
    const phys = await measure(page, '', { storm: true });
    const legacyPage = await browser.newPage();
    const leg = await measure(legacyPage, '?earthlight=legacy');
    await legacyPage.close();
    console.log('[earth-surface-light]', JSON.stringify({ physical: phys.views, legacy: leg.views }));

    for (const r of [phys, leg]) expect(r.errors, r.errors.join('\n')).toHaveLength(0);
    for (const r of [phys, leg]) expect(r.views.day.meanMax, 'the day disc rendered at all').toBeGreaterThan(40);

    // 1. dark night (measured 2026-10-30 on SwiftShader, fixed place + held Sun: physical 0.091, legacy 0.862)
    expect(phys.views.night.planted, 'the planted storm held through the measurement').toEqual({ dst: -200, bz: -30, xray: 1 });
    for (const v of [phys.views.day, leg.views.day, leg.views.night])
        expect(v.planted, 'the planted quiet state held').toEqual({ dst: 0, bz: 0, xray: 0 });
    expect(phys.views.night.fracSeen, 'physical night side is dark but for the lamps (under a planted storm)').toBeLessThan(0.12);
    expect(leg.views.night.fracSeen, 'NEGATIVE CONTROL: legacy painted the day photo on the night side').toBeGreaterThan(0.25);

    // 2. lamps are emitters (measured: physical 4214 core pixels, legacy 1408)
    expect(phys.views.night.lampCores, 'lamp cores on the physical night side').toBeGreaterThan(200);
    expect(phys.views.night.lampCores, 'NEGATIVE CONTROL: legacy dimmed the lamps by its lighting floor')
        .toBeGreaterThan(2 * leg.views.night.lampCores);

    // 3. the map survives noon (measured: 116.9 vs 124.7, ratio 0.94)
    const dayRel = phys.views.day.meanMax / leg.views.day.meanMax;
    expect(dayRel, 'noon brightness is the map, not a re-exposure').toBeGreaterThan(0.85);
    expect(dayRel).toBeLessThan(1.15);
});
