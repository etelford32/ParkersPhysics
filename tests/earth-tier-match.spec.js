import { test, expect } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { boot } from './helpers/earthview-harness.mjs';
import { candidateLooks } from '../js/hls-composite.js';
import { encodePng } from '../js/glo30.js';

/**
 * earth-tier-match.spec.js — plan 2.2: zooming in SHARPENS the picture, it
 * does not change its colour (js/tier-match.js via js/earth-fine-inset.js).
 *
 * Stubs: every tier photographs the SAME ground (one smooth colour field in
 * lat/lon, `truth`), but each records it differently — VIIRS as it is, the
 * 30 m HLS looks with one gain/offset, our 10 m mosaic with another. The
 * window's own canvas is read at every 'earth-fine-inset' and compared, block
 * by block, with the truth: with `?tiermatch=down` both finer tiers must land on the VIIRS
 * colour (CONTROL: `?tiermatch=0` keeps each tier's own colour and must miss).
 * The DEFAULT is match UP: the 30 m tier through the baked tone curve
 * (js/tier-looks-data.js), the 10 m tiles as recorded.
 */
test.describe.configure({ timeout: 420_000 });

const HLS = { g: [1.2, 0.9, 1.1], o: [-15, 12, -8] };     // so that g·recorded + o = truth
const S2  = { g: [0.85, 1.15, 0.95], o: [20, -10, 15] };
const TRUTH = `(lat, lon) => {
    const a = Math.sin(lat * 2 * Math.PI / 0.035) * Math.cos(lon * 2 * Math.PI / 0.05);
    const b = Math.sin((lat + lon) * 2 * Math.PI / 0.06);
    return [125 + 45 * a + 15 * b, 120 + 30 * b - 25 * a, 105 + 35 * Math.cos(lon * 2 * Math.PI / 0.04)];
}`;
const truth = eval(TRUTH);

function tilePng(z, row, col, look) {
    const span = 288 / 2 ** z, rgba = new Uint8Array(512 * 512 * 4);
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
        const lat = 90 - (row + (y + 0.5) / 512) * span, lon = -180 + (col + (x + 0.5) / 512) * span;
        const t = truth(lat, lon), i = (y * 512 + x) * 4;
        for (let ch = 0; ch < 3; ch++) rgba[i + ch] = Math.max(0, Math.min(255, Math.round(look ? (t[ch] - look.o[ch]) / look.g[ch] : t[ch])));
        rgba[i + 3] = 255;
    }
    return Buffer.from(encodePng(rgba, 512, 512, (r) => deflateSync(r, { level: 1 })));
}

function routes() {
    const looks = candidateLooks(Date.now()).filter(l => /S30/.test(l.layerId)).slice(0, 3);
    const clear = new Set(looks.map(l => `${l.layerId}/default/${l.date}`));
    const hdr = { 'access-control-allow-origin': '*' };
    const cache = new Map();
    const png = (k, ...a) => { if (!cache.has(k)) cache.set(k, tilePng(...a)); return cache.get(k); };
    return [
        {
            match: /gibs\.earthdata\.nasa\.gov\/wmts\//,
            handle: (route) => {
                const url = route.request().url();
                const zrc = url.match(/\/(\d+)\/(\d+)\/(\d+)\.(?:png|jpg|jpeg)/);
                if (!zrc) return route.fulfill({ status: 404, body: '' });
                const [z, r, c] = zrc.slice(1).map(Number);
                if (/VIIRS_NOAA20_CorrectedReflectance/.test(url)) {
                    return route.fulfill({ status: 200, contentType: 'image/png', body: png(`v${z}/${r}/${c}`, z, r, c, null), headers: hdr });
                }
                const m = url.match(/(HLS_[LS]30_Nadir_BRDF_Adjusted_Reflectance\/default\/\d{4}-\d{2}-\d{2})\//);
                if (m && clear.has(m[1])) return route.fulfill({ status: 200, contentType: 'image/png', body: png(`h${z}/${r}/${c}`, z, r, c, HLS), headers: hdr });
                return route.fulfill({ status: 404, body: '' });
            },
        },
        {
            match: /\/api\/imagery\/s2\?/,
            handle: (route) => {
                const u = new URL(route.request().url());
                const [z, r, c] = ['z', 'row', 'col'].map(k => Number(u.searchParams.get(k)));
                return route.fulfill({ status: 200, contentType: 'image/png', body: png(`s${z}/${r}/${c}`, z, r, c, S2),
                    headers: { 'X-S2-Looks': '2026-11-20,2026-12-10', 'X-S2-Coverage': '1.000', 'X-S2-Period': u.searchParams.get('period') } });
            },
        },
    ];
}

async function run(browser, query, expectSpec = null) {
    const page = await browser.newPage();
    await page.addInitScript(([TRUTH, spec]) => {
        const truth0 = eval(TRUTH);
        // With `spec`, each tier is compared with what it should DRAW: its own
        // recorded colour, through the tone curve where the spec says so.
        const rec = (t, look) => t.map((v, ch) => Math.max(0, Math.min(255, Math.round((v - look.o[ch]) / look.g[ch]))));
        const truthFor = (isS2) => !spec ? truth0 : (lat, lon) => {
            const r = rec(truth0(lat, lon), isS2 ? spec.s2 : spec.hls);
            return (!isS2 && spec.lut) ? r.map((v, ch) => spec.lut[ch][v]) : r;
        };
        window.__tm = [];
        document.addEventListener('earth-fine-inset', async (e) => {
            const { canvas, bounds, s2, match } = e.detail;
            const truth = truthFor(!!(s2 && s2.served > 0));
            const { srgbToLab, deltaE76 } = await import('/js/tier-match.js');
            const W = canvas.width, H = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, W, H).data;
            const B = 32;
            let sum = 0, n = 0;
            for (let by = 0; by + B <= H; by += B) for (let bx = 0; bx + B <= W; bx += B) {
                let r = 0, g = 0, b = 0, t0 = 0, t1 = 0, t2 = 0, k = 0, hole = false;
                for (let y = by; y < by + B && !hole; y++) for (let x = bx; x < bx + B; x++) {
                    const i = (y * W + x) * 4;
                    if (d[i + 3] < 255) { hole = true; break; }
                    r += d[i]; g += d[i + 1]; b += d[i + 2];
                    const t = truth(bounds.latMin + bounds.latSpan * (1 - (y + 0.5) / H), bounds.lonMin + bounds.lonSpan * (x + 0.5) / W);
                    t0 += t[0]; t1 += t[1]; t2 += t[2]; k++;
                }
                if (hole) continue;
                sum += deltaE76(srgbToLab(r / k, g / k, b / k), srgbToLab(t0 / k, t1 / k, t2 / k)); n++;
            }
            window.__tm.push({ s2: s2 ? { served: s2.served, tiles: s2.tiles, pending: s2.pending, match: s2.match } : null,
                match, dE: n ? sum / n : NaN, blocks: n });
        });
    }, [TRUTH, expectSpec]);
    const errors = await boot(page, query, { clouds: false, routes: routes() });
    await page.evaluate(() => window.__evCameraMode.set('map', { lat: 38.02, lon: -98.02, heading: 0, pitch: -90, altM: 5_000 }));
    let last = null;
    for (let i = 0; i < 90; i++) {
        await page.waitForTimeout(2_000);
        const tm = await page.evaluate(() => window.__tm);
        last = tm[tm.length - 1];
        if (last?.s2 && !last.s2.pending) break;
    }
    const tm = await page.evaluate(() => window.__tm);
    const lod = await page.evaluate(() => document.getElementById('ev-lod-sources')?.textContent ?? '');
    await page.close();
    const first30 = tm.find(x => x.s2 && x.s2.served === 0);
    return { first30, last, lod, errors };
}

test('2.2 match DOWN (?tiermatch=down, not the default): the 30 m and 10 m tiers land on the colour beneath; off keeps their own', async ({ browser }) => {
    const on = await run(browser, '?terrain3d=0&tiermatch=down&ground=daily');
    const off = await run(browser, '?terrain3d=0&tiermatch=0&ground=daily');
    const f = (x) => (Number.isFinite(x) ? x.toFixed(2) : String(x));
    console.log(`matched: 30 m ΔE ${f(on.first30?.dE)} (${on.first30?.match?.reason ?? 'ok'}), 10 m ΔE ${f(on.last?.dE)} (${on.last?.s2?.match?.reason ?? 'ok'}, ${on.last?.s2?.served}/${on.last?.s2?.tiles} tiles)` +
        `; control: 30 m ΔE ${f(off.first30?.dE)}, 10 m ΔE ${f(off.last?.dE)}`);
    console.log(on.lod);
    expect(on.errors).toEqual([]);
    expect(on.first30?.match?.ok, '30 m matched to VIIRS').toBe(true);
    expect(on.last?.s2?.match?.ok, '10 m matched to 30 m').toBe(true);
    expect(on.last?.s2?.served).toBe(on.last?.s2?.tiles);
    expect(on.first30.dE, '30 m on the VIIRS colour').toBeLessThan(3);
    expect(on.last.dE, '10 m on the VIIRS colour').toBeLessThan(3);
    expect(on.lod).toMatch(/colour-matched: ΔE [\d.]+ → [\d.]+ on \d+\/\d+ blocks to 30 m/);
    // CONTROL
    expect(off.first30?.match?.reason).toBe('off');
    expect(off.first30.dE, 'control: 30 m keeps its own colour').toBeGreaterThan(3);
    expect(off.last.dE, 'control: 10 m keeps its own colour').toBeGreaterThan(3);
});

test('2.2 match UP (the default): the 30 m tier is drawn through the baked tone curve, the 10 m tiles as they are; ?tiermatch=0 draws both as published', async ({ browser }) => {
    const { HLS_TO_S2_LUT } = await import('../js/tier-looks-data.js');
    const lut = HLS_TO_S2_LUT.map(a => Array.from(a));
    const toned = { hls: HLS, s2: S2, lut };
    const asIs = { hls: HLS, s2: S2, lut: null };
    const up = await run(browser, '?terrain3d=0', toned);
    const upCtl = await run(browser, '?terrain3d=0', asIs);          // the default page judged as if NOT toned
    const off = await run(browser, '?terrain3d=0&tiermatch=0', asIs);
    const f = (x) => (Number.isFinite(x) ? x.toFixed(2) : String(x));
    console.log(`up: 30 m ΔE to the toned colour ${f(up.first30?.dE)}, to its own ${f(upCtl.first30?.dE)}; 10 m ΔE to its own ${f(up.last?.dE)}` +
        `; off: 30 m ${f(off.first30?.dE)}, 10 m ${f(off.last?.dE)}`);
    console.log(up.lod);
    expect(up.errors).toEqual([]);
    expect(up.first30?.match?.ok, '30 m toned').toBe(true);
    expect(up.first30.dE, '30 m drawn through the curve').toBeLessThan(1);
    expect(up.last?.s2?.served).toBe(up.last?.s2?.tiles);
    expect(up.last.dE, '10 m tiles untouched').toBeLessThan(1);
    expect(up.lod).toMatch(/toned to the 10 m look \(pooled curve/);
    // CONTROLS: the curve visibly moved the 30 m tier; off draws it as recorded
    expect(upCtl.first30.dE, 'control: the toned 30 m tier is not its recorded colour').toBeGreaterThan(3);
    expect(off.first30?.match?.reason).toBe('off');
    expect(off.first30.dE, 'off: 30 m as recorded').toBeLessThan(1);
    expect(off.last.dE, 'off: 10 m as recorded').toBeLessThan(1);
});
