import { test, expect } from '@playwright/test';
import { boot, sunBehindCamera, canvasShot } from './helpers/earthview-harness.mjs';
import { solidPng } from './fixtures/climalytix-mocks.mjs';
import { candidateLooks } from '../js/hls-composite.js';

/**
 * earth-s2.spec.js — the 10 m tier: OUR Sentinel-2 mosaic (/api/imagery/s2,
 * js/s2-mosaic.js) drawn over the 30 m HLS composite (js/earth-fine-inset.js).
 *
 * Stubs: GIBS VIIRS grey; HLS three clear GREEN looks; the mosaic route answers
 * ORANGE for even columns and 404 (nothing clear) for odd ones. Close in, the
 * window must show the 10 m tiles where they exist and the 30 m green where the
 * route had nothing — never the grey or a hole — and say so in the readout.
 * CONTROL: `?s2=0` asks the route for nothing and draws the green alone.
 */
test.describe.configure({ timeout: 420_000 });

const GREEN = [40, 170, 60], ORANGE = [220, 110, 30], GREY = [128, 128, 128];

function routes(seen) {
    const looks = candidateLooks(Date.now()).filter(l => /S30/.test(l.layerId)).slice(0, 3);
    const clear = new Set(looks.map(l => `${l.layerId}/default/${l.date}`));
    const hdr = { 'access-control-allow-origin': '*' };
    return [
        {
            match: /gibs\.earthdata\.nasa\.gov\/wmts\//,
            handle: (route) => {
                const url = route.request().url();
                if (/VIIRS_NOAA20_CorrectedReflectance/.test(url)) return route.fulfill({ status: 200, contentType: 'image/png', body: solidPng(512, 512, GREY), headers: hdr });
                const m = url.match(/(HLS_[LS]30_Nadir_BRDF_Adjusted_Reflectance\/default\/\d{4}-\d{2}-\d{2})\//);
                if (m && clear.has(m[1])) return route.fulfill({ status: 200, contentType: 'image/png', body: solidPng(512, 512, GREEN), headers: hdr });
                return route.fulfill({ status: 404, body: '' });
            },
        },
        {
            match: /\/api\/imagery\/s2\?/,
            handle: (route) => {
                const u = new URL(route.request().url());
                seen.push(u.search);
                if (Number(u.searchParams.get('col')) % 2) return route.fulfill({ status: 404, body: '' });
                return route.fulfill({ status: 200, contentType: 'image/png', body: solidPng(512, 512, ORANGE),
                    headers: { 'X-S2-Looks': '2026-11-20,2026-12-10', 'X-S2-Coverage': '1.000', 'X-S2-Period': u.searchParams.get('period') } });
            },
        },
    ];
}

async function measure(page, query) {
    const seen = [];
    const errors = await boot(page, query, { clouds: false, routes: routes(seen) });
    await page.evaluate(() => window.__evCameraMode.set('map', { lat: 38, lon: -98, heading: 0, pitch: -90, altM: 5_000 }));
    await page.waitForTimeout(2_000);
    await sunBehindCamera(page);
    let st = null;
    for (let i = 0; i < 60; i++) {
        st = await page.evaluate(() => ({ state: window.__evFineInset?.state ?? null, s2: window.__evFineInset?.s2 ?? null }));
        if (st.state === 'live' || st.state === 'none' || st.state === 'error') break;
        await page.waitForTimeout(2_000);
    }
    await page.waitForTimeout(3_000);
    const lod = await page.evaluate(() => document.getElementById('ev-lod')?.innerText ?? '');
    const { img } = await canvasShot(page);
    let green = 0, orange = 0, grey = 0, n = 0;
    for (let y = Math.floor(img.height * 0.2); y < img.height * 0.8; y += 3) {
        for (let x = Math.floor(img.width * 0.2); x < img.width * 0.8; x += 3) {
            const i = (y * img.width + x) * 4;
            const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
            n++;
            if (g > r * 1.4 && g > b * 1.4 && g > 40) green++;
            else if (r > g * 1.4 && r > b * 2.5 && r > 60) orange++;
            else if (Math.abs(r - g) < 12 && Math.abs(g - b) < 12) grey++;
        }
    }
    return { ...st, lod, green: green / n, orange: orange / n, grey: grey / n, requests: seen.length, errors };
}

test('Phase 2 10 m: our mosaic draws where it has clear ground and the 30 m composite shows through where it does not (?s2=0 control)', async ({ browser }) => {
    const a = await browser.newPage();
    const on = await measure(a, '?terrain3d=0');
    await a.close();
    const b = await browser.newPage();
    const off = await measure(b, '?terrain3d=0&s2=0');
    await b.close();
    const pct = (v) => `${(v * 100).toFixed(0)} %`;
    console.log(`10 m window: state ${on.state}, ${on.requests} route requests, orange ${pct(on.orange)}, green ${pct(on.green)}, grey ${pct(on.grey)}; ` +
        `control: ${off.requests} requests, orange ${pct(off.orange)}, green ${pct(off.green)}`);
    console.log(on.lod.replace(/\n+/g, ' | '));
    expect(on.errors).toEqual([]);
    expect(on.state).toBe('live');
    expect(on.s2?.served, 'some 10 m tiles drawn').toBeGreaterThan(0);
    expect(on.s2?.empty, 'some tiles had nothing clear').toBeGreaterThan(0);
    expect(on.orange, 'the 10 m tiles are drawn').toBeGreaterThan(0.15);
    expect(on.green, 'the 30 m composite shows where the mosaic had nothing').toBeGreaterThan(0.15);
    expect(on.grey, 'no hole down to the daily imagery').toBeLessThan(0.05);
    expect(on.lod).toMatch(/Sentinel-2 10 m mosaic · 2026-11-20 – 2026-12-10/);
    expect(on.lod).toMatch(/Copernicus Sentinel/);
    expect(off.requests, 'control: ?s2=0 asks the route for nothing').toBe(0);
    expect(off.orange, 'control: no 10 m tiles').toBeLessThan(0.02);
    expect(off.green, 'control: the 30 m composite alone').toBeGreaterThan(0.5);
});
