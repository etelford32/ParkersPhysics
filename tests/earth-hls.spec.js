import { test, expect } from '@playwright/test';
import { boot, sunBehindCamera, canvasShot } from './helpers/earthview-harness.mjs';
import { solidPng } from './fixtures/climalytix-mocks.mjs';
import { candidateLooks } from '../js/hls-composite.js';

/**
 * earth-hls.spec.js — the 30 m imagery tier (EARTHVIEW_TERRAIN_ZOOM_PLAN.md Phase 2,
 * js/hls-composite.js + js/earth-fine-inset.js).
 *
 * GIBS is stubbed: VIIRS is a uniform grey (what one cloudy day looks like); the
 * HLS layers carry five looks over the last week — the TWO NEWEST are white cloud,
 * the three older ones clear green — and nothing on any other day (404). The 30 m
 * window must draw the green (the lower median rejects the cloud) and say in the
 * readout what it is made of.
 * CONTROLS: `?hls=0` draws no green (the VIIRS grey); and the newest look alone
 * (what a "latest image" tier would draw) is the cloud — asserted on the stub itself.
 */
test.describe.configure({ timeout: 420_000 });

const GREEN = [40, 170, 60], CLOUD = [245, 245, 245], GREY = [128, 128, 128];

function plantGibs(seen) {
    const looks = candidateLooks(Date.now()).filter(l => /S30/.test(l.layerId)).slice(0, 5);
    const colourOf = new Map(looks.map((l, i) => [`${l.layerId}/default/${l.date}`, i < 2 ? CLOUD : GREEN]));
    return {
        looks,
        route: {
            match: /gibs\.earthdata\.nasa\.gov\/wmts\//,
            handle: (route) => {
                const url = route.request().url();
                const hdr = { 'access-control-allow-origin': '*' };
                if (/VIIRS_NOAA20_CorrectedReflectance/.test(url)) {
                    return route.fulfill({ status: 200, contentType: 'image/png', body: solidPng(512, 512, GREY), headers: hdr });
                }
                const m = url.match(/(HLS_[LS]30_Nadir_BRDF_Adjusted_Reflectance\/default\/\d{4}-\d{2}-\d{2})\//);
                if (m) {
                    seen.push(url);
                    const c = colourOf.get(m[1]);
                    if (!c) return route.fulfill({ status: 404, body: '' });
                    return route.fulfill({ status: 200, contentType: 'image/png', body: solidPng(512, 512, c), headers: hdr });
                }
                return route.fulfill({ status: 404, body: '' });
            },
        },
    };
}

async function measure(page, query) {
    const seen = [];
    const g = plantGibs(seen);
    const errors = await boot(page, query, { clouds: false, routes: [g.route] });
    await page.evaluate(() => window.__evCameraMode.set('map', { lat: 38, lon: -98, heading: 0, pitch: -90, altM: 12_000 }));
    await page.waitForTimeout(2_000);
    await sunBehindCamera(page);
    let state = null;
    for (let i = 0; i < 60; i++) {
        state = await page.evaluate(() => window.__evFineInset?.state ?? null);
        if (state === 'live' || state === 'none' || state === 'error' || (query.includes('hls=0') && i > 6)) break;
        await page.waitForTimeout(2_000);
    }
    await page.waitForTimeout(3_000);   // upload + a frame
    const lod = await page.evaluate(() => document.getElementById('ev-lod')?.innerText ?? '');
    const { img } = await canvasShot(page);
    let green = 0, white = 0, n = 0;
    for (let y = Math.floor(img.height * 0.35); y < img.height * 0.65; y += 3) {
        for (let x = Math.floor(img.width * 0.35); x < img.width * 0.65; x += 3) {
            const i = (y * img.width + x) * 4;
            const r = img.data[i], gg = img.data[i + 1], b = img.data[i + 2];
            n++;
            if (gg > r * 1.4 && gg > b * 1.4 && gg > 40) green++;
            if (r > 170 && gg > 170 && b > 170) white++;
        }
    }
    return { state, lod, green: green / n, white: white / n, hls: seen.length, errors, looks: g.looks };
}

test('Phase 2: the 30 m window is the median of the recent looks — the newest cloudy looks are rejected (?hls=0 control)', async ({ browser }) => {
    const a = await browser.newPage();
    const on = await measure(a, '?terrain3d=0');
    await a.close();
    const b = await browser.newPage();
    const off = await measure(b, '?terrain3d=0&hls=0');
    await b.close();
    console.log(`30 m window: state ${on.state}, green ${(on.green * 100).toFixed(0)} %, white ${(on.white * 100).toFixed(0)} %, ${on.hls} HLS requests; ` +
        `control: green ${(off.green * 100).toFixed(0)} %, ${off.hls} HLS requests`);
    console.log(on.lod.replace(/\n+/g, ' | '));
    expect(on.errors).toEqual([]);
    // the stub's newest look is the cloud: a latest-image tier would draw white
    expect(on.looks[0] && on.looks[1], 'stub plants two newest cloudy looks').toBeTruthy();
    expect(on.state).toBe('live');
    expect(on.lod).toMatch(/median of 5 looks/);
    expect(on.lod).toMatch(/HLS/);
    expect(on.green, 'the clear looks are drawn').toBeGreaterThan(0.6);
    expect(on.white, 'the cloud on the newest looks is rejected').toBeLessThan(0.05);
    expect(off.hls, 'control: no HLS request with ?hls=0').toBe(0);
    expect(off.green, 'control: without the window there is no green').toBeLessThan(0.05);
});

test('Phase 2: ?topoinset=1 takes the sampler slot back and the page still compiles', async ({ page }) => {
    const errors = await boot(page, '?topoinset=1', { clouds: false, routes: [plantGibs([]).route] });
    await page.waitForTimeout(3_000);
    expect(await page.evaluate(() => window.__evFineInset)).toBeNull();
    expect(errors).toEqual([]);
});
