/**
 * earth-weather-layers.spec.js — EarthView's weather layers in the page (EARTHVIEW_VISUALS_PLAN.md Step 6).
 *
 * A planted forecast run and a planted satellite rain picture are served; what the page then DRAWS is read
 * back. Every claim has a control: the run missing, the CPU trails, the painted aurora shell, NASA down.
 */
import { test, expect } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import { boot, frames, encodePng, setSun } from './helpers/earthview-harness.mjs';
import { encodeBand } from '../js/ovation-grid.js';
import { IMERG_MMH } from '../js/ir-palette-data.js';
import { rainColor } from '../js/rain-scale.js';

test.describe.configure({ mode: 'parallel' });
test.setTimeout(300_000);
const D = Math.PI / 180, HOUR = 3_600_000;
const SPEC = { tempC: [0.2, 0], mslHpa: [0.1, 1000], rhPct: [2, 0], uMs: [0.25, 0], vMs: [0.25, 0], precipMm: [0.05, 0], cloudLowPct: [2, 0], cloudMidPct: [2, 0], cloudHighPct: [2, 0],
    u850: [0.5, 0], v850: [0.5, 0], u500: [0.5, 0], v500: [0.5, 0], u250: [0.5, 0], v250: [0.5, 0] };
const arc = (a, b, c, d) => Math.acos(Math.min(1, Math.sin(a * D) * Math.sin(c * D) + Math.cos(a * D) * Math.cos(c * D) * Math.cos((b - d) * D))) / D;
const dip = (lat, lon, la, lo, hPa, deg) => hPa * Math.exp(-((arc(lat, lon, la, lo) / deg) ** 2));
const inBox = (lat, lon) => lat > 30 && lat < 45 && lon > -60 && lon < -30;
/** The planted weather: warm west of 30° W, cold east of it; two lows and a high; a 20 m/s west wind; a box of rain. */
const WORLD = {
    tempC: (la, lo) => (lo < -30 ? 25 : -25), uMs: () => 20, vMs: () => 0, rhPct: () => 50,
    mslHpa: (la, lo) => 1012 - dip(la, lo, 50, -40, 35, 9) - dip(la, lo, 35, 0, 20, 7) + dip(la, lo, 30, -60, 18, 12),
    precipMm: (la, lo) => (inBox(la, lo) ? 3 * RATE : 0),
};
const o0 = 4 * 90, RATE = IMERG_MMH[o0 + 3];
function pack(v, ni, nj, deg) {
    const [s, off] = SPEC[v], n = ni * nj, b = new Uint8Array(2 * n); let first = 0;
    for (let r = 0; r < nj; r++) { let west = 0; for (let c = 0; c < ni; c++) {
        const lon = c * deg > 180 ? c * deg - 360 : c * deg, q = Math.round(((WORLD[v]?.(90 - r * deg, lon) ?? 0) - off) / s), d = c ? q - west : q - first;
        if (!c) first = q; west = q; const k = r * ni + c; b[k] = d & 255; b[n + k] = (d >> 8) & 255; } }
    return gzipSync(b, { level: 1 });
}
const memo = {};
const run = Math.floor((Date.now() - 6 * HOUR) / (6 * HOUR)) * 6 * HOUR;
const RES = { '0p25': { ni: 1440, nj: 721, deg: 0.25 }, '0p50': { ni: 720, nj: 361, deg: 0.5 } };
const forecast = (asked = []) => ({ match: /\/api\/climalytix\/globe/, handle: (route) => {
    const q = new URL(route.request().url()).searchParams, v = q.get('var');
    if (!v) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ schema: 'climalytix.globe.v1', run: new Date(run).toISOString(), runMs: run,
        runId: new Date(run).toISOString().replace(/[-T:]/g, '').slice(0, 10), encoding: 'q-delta-rows-shuffled', nodata: -32768, lat0: 90, lon0: 0, res: RES,
        vars: Object.entries(SPEC).map(([id, [scale, offset]]) => ({ id, scale, offset, unit: '-' })), leadsH: Array.from({ length: 81 }, (_, i) => i * 3), missing: [], freshness: 'fresh' }) });
    asked.push(v); const { ni, nj, deg } = RES[q.get('res')];
    return route.fulfill({ status: 200, contentType: 'application/gzip', body: memo[v + ni] ??= pack(v, ni, nj, deg) });
} });
const on = (page, ids, off = []) => page.evaluate(([a, b]) => { for (const [l, v] of [[b, false], [a, true]]) for (const id of l) { const e = document.getElementById(id); if (e && e.checked !== v) { e.checked = v; e.dispatchEvent(new Event('change', { bubbles: true })); } } }, [ids, off]);
const has = (page, ...v) => page.waitForFunction((v) => v.every((x) => window.__evGlobeFields.has(x)) && window.__evGlobeFields.fine, v, { timeout: 60_000 });
const pose = async (page, s) => { await page.evaluate((s) => { window.__evCameraMode.set('free', s); window.__evCameraMode.setLens(s.fov ?? 40); }, s); await frames(page, 4); };
/** Mean display colour of what is drawn at places [lat, lon]. */
const colourAt = (page, places) => page.evaluate((places) => {
    const g = window.__evFrameGrid(4), p = window.__evPickMany(g.map(([x, y]) => [x, y]));
    return places.map(([la, lo]) => { let b = null, m = 1e9; p.forEach((q, k) => { if (!q) return; const d = Math.hypot(q[0] - la, (q[1] - lo) * Math.cos(la * Math.PI / 180)); if (d < m) { m = d; b = k; } }); return { d: m, i: b, px: g[b] }; });
}, places);

test('temperature is drawn from our run: a front is a line, not a 500 km ramp; only what is on is loaded', async ({ page }) => {
    const asked = [], errors = await boot(page, '', { clouds: false, routes: [forecast(asked)] });
    expect(asked, 'nothing is on, nothing is loaded').toEqual([]);
    await on(page, ['lyr-weather']); await has(page, 'tempC');
    expect([...new Set(asked)]).toEqual(['tempC']);
    const t = await page.evaluate(() => {
        const g = window.__evGlobeFields.gpu, rt = g.pass.weather.rt, b = new Uint16Array(rt.width * 4);
        g.renderer.readRenderTargetPixels(rt, 0, Math.round(rt.height * 0.3), rt.width, 1, b);      // v = 0 is 90° N: this row is 36° N
        const h = (x) => { const e = (x >> 10) & 31, m = x & 1023; return e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24; };
        return { w: rt.width, line: Array.from({ length: rt.width }, (_, i) => h(b[i * 4]) * 110 - 60), says: document.getElementById('wx-grid').textContent };
    });
    const at = (lon) => t.line[Math.round((lon + 180) / 360 * t.w - 0.5)];
    expect(at(-31)).toBeCloseTo(25, 0); expect(at(-29)).toBeCloseTo(-25, 0);
    expect(t.says).toMatch(/^GFS 0\.5° · \d\dZ run · \+\d+ h/);
    expect(errors).toEqual([]);
});

test('CONTROL: without the run the page keeps its own 5° frame and says so', async ({ page }) => {
    await boot(page, '', { clouds: false }); await on(page, ['lyr-weather']); await page.waitForTimeout(3_000);
    const s = await page.evaluate(() => ({ fine: window.__evGlobeFields.fine, st: window.__evGlobeFields.feed.status(), says: document.getElementById('wx-grid').textContent }));
    expect(s.fine).toBe(false); expect(s.st.down).toBe('not_in_this_test'); expect(s.says).not.toMatch(/GFS/);
});

test('pressure: numbered lines, one mark a system, drawn over the clouds', async ({ page }) => {
    const errors = await boot(page, '', { routes: [forecast()] });
    await pose(page, { lat: 42, lon: -30, altM: 7e6, heading: 0, pitch: -90 });
    await on(page, ['lyr-isobars']); await has(page, 'mslHpa');
    await page.waitForFunction(() => window.__evIsobars.lastResult?.deg === 0.5 && window.__evIsobars.shown?.length, null, { timeout: 60_000 });
    const r = await page.evaluate(() => ({ sys: window.__evIsobars.extrema, shown: window.__evIsobars.shown.map((q) => q.s.type + Math.round(q.s.hPa)), n: window.__evIsobars.count, labels: window.__evIsobars.lastResult.labels.length }));
    const near = (type, la, lo) => r.sys.filter((s) => s.type === type && Math.hypot(s.lat - la, s.lon - lo) < 4);
    expect(near('L', 50, -40)).toHaveLength(1); expect(near('L', 35, 0)).toHaveLength(1); expect(near('H', 30, -60)).toHaveLength(1);
    expect(near('L', 50, -40)[0].hPa).toBeGreaterThan(976); expect(near('L', 50, -40)[0].hPa).toBeLessThan(981);
    expect(r.shown.filter((s) => s[0] === 'L')).toHaveLength(2);
    expect(r.labels).toBeGreaterThan(20);
    // Light added by the layer, over cloud.
    const added = await page.evaluate(async () => { const q = window.__evFrameGrid(2); window.__evIsobars.setVisible(false); const p = window.__evFrameGrid(2); window.__evIsobars.setVisible(true); let n = 0; q.forEach((a, i) => { if (Math.abs(a[4] - p[i][4]) + Math.abs(a[3] - p[i][3]) + Math.abs(a[5] - p[i][5]) > 60) n++; }); return n / q.length; });
    expect(added).toBeGreaterThan(0.01); expect(added).toBeLessThan(0.15);
    expect(errors).toEqual([]);
});

/** Where the trails are on the screen, in a 6 × 4 grid of the picture, and how they moved. */
const spread = (page) => page.evaluate(async () => {
    const w = window.__evWind, cells = new Array(24).fill(0); let n = 0;
    const m = w.gpu.step.uniforms.uMVP.value.elements, h = w.gpu.heads();
    for (let i = 0; i < h.length; i += 4) { if (h[i + 3] < 0) continue; const [x, y, z] = [h[i], h[i + 1], h[i + 2]], q = m[3] * x + m[7] * y + m[11] * z + m[15], X = (m[0] * x + m[4] * y + m[8] * z + m[12]) / q, Y = (m[1] * x + m[5] * y + m[9] * z + m[13]) / q;
        if (Math.abs(X) < 1 && Math.abs(Y) < 1) { n++; cells[Math.floor((Y + 1) * 2) * 6 + Math.floor((X + 1) * 3)]++; } }
    return { n, cells, count: w.gpu.count, kpx: window.innerWidth && document.getElementById('c').clientWidth * document.getElementById('c').clientHeight / 1000 };
});
test('wind: the trails are as dense from 400 km as from 3 000, spread over the picture, and blow east', async ({ page }) => {
    const errors = await boot(page, '', { clouds: false, routes: [forecast()] });
    await on(page, ['lyr-wind']); await has(page, 'uMs', 'vMs');
    const got = [];
    for (const altM of [4e5, 3e6]) {
        await pose(page, { lat: 20, lon: 20, altM, heading: 0, pitch: -90 }); await page.waitForTimeout(6_000); await frames(page, 3);
        const s = await spread(page); got.push(s.n / s.kpx);
        const mean = s.n / 24;
        expect(Math.min(...s.cells), `${altM}: ${s.cells}`).toBeGreaterThan(mean * 0.55); expect(Math.max(...s.cells)).toBeLessThan(mean * 1.6);
    }
    expect(got[0] / got[1]).toBeGreaterThan(0.8); expect(got[0] / got[1]).toBeLessThan(1.25);
    const d = await page.evaluate(async () => { const g = window.__evWind.gpu, a = g.heads().slice(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const b = g.heads(); let e = 0, n = 0, k = 0;
        for (let i = 0; i < Math.min(a.length, b.length); i += 4) { if (!(a[i + 3] >= 0 && b[i + 3] > a[i + 3])) continue; const lon = (q, j) => Math.atan2(-q[j + 2], q[j]), lat = (q, j) => Math.asin(q[j + 1]); e += lon(b, i) - lon(a, i); n += Math.abs(lat(b, i) - lat(a, i)); k++; } return { e: e / k, n: n / k, k }; });
    expect(d.k).toBeGreaterThan(100); expect(d.e).toBeGreaterThan(0); expect(d.n).toBeLessThan(d.e * 0.05);
    expect(errors).toEqual([]);
});
test('CONTROL: the old particles thin out as you come in', async ({ page }) => {
    await boot(page, '?wind=cpu', { clouds: false, routes: [forecast()] });
    await on(page, ['lyr-wind']); await has(page, 'uMs', 'vMs');
    const n = [];
    for (const [altM, half] of [[4e5, 1.3], [3e6, 10]]) {                     // half the height of the view, degrees of latitude
        await pose(page, { lat: 20, lon: 20, altM, heading: 0, pitch: -90 }); await page.waitForTimeout(8_000);
        n.push(await page.evaluate((h) => { const w = window.__evWind; let k = 0; for (let i = 0; i < w._liveN; i++) if (Math.abs(w.lat[i] - 20) < h && Math.abs(w.lon[i] - 20) < h) k++; return k; }, half));
    }
    expect(n[0] / Math.max(1, n[1]), JSON.stringify(n)).toBeLessThan(0.4);
});

const blank = encodePng(8, 4, () => [0, 0, 0, 0]);
const rainPng = encodePng(512, 256, (x, y) => (inBox(90 - (y + 0.5) * 180 / 256, (x + 0.5) * 360 / 512 - 180) ? [IMERG_MMH[o0], IMERG_MMH[o0 + 1], IMERG_MMH[o0 + 2], 255] : [0, 0, 0, 0]));
const imerg = (state) => ({ match: /wvs\.earthdata[^]*IMERG_Precipitation_Rate_30min/, handle: (route) => {
    const t = Date.parse(new URL(route.request().url()).searchParams.get('TIME')); state.asked.push(t);
    if (state.down) return route.fulfill({ status: 503, body: 'no' });
    return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: state.asked.length < 4 ? blank : rainPng });
} });
test('rain: the forecast and the satellites give one rate one colour; blank half-hours are stepped over', async ({ page }) => {
    const state = { asked: [] }, errors = await boot(page, '', { routes: [forecast(), imerg(state)] });
    await pose(page, { lat: 38, lon: -45, altM: 6e6, heading: 0, pitch: -90 });
    const inside = [38, -45], outside = [20, -45], read = async () => (await colourAt(page, [inside, outside])).map((q) => [q.px[4], q.px[3], q.px[5]]);
    const before = await read();
    await on(page, ['lyr-precip-rate']); await has(page, 'precipMm'); await frames(page, 3); const fc = await read();
    await on(page, ['lyr-obs-precip-rate'], ['lyr-precip-rate']);
    await page.waitForFunction(() => window.__evRainLayers.seen.visible, null, { timeout: 60_000 }); await frames(page, 3); const seen = await read();
    const want = rainColor(RATE), far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    expect(far(fc[0], seen[0]), `${fc[0]} vs ${seen[0]}`).toBeLessThan(10);
    expect(far(fc[0], before[0])).toBeGreaterThan(40);
    // The key's colour at the layer's opacity over what was there.
    const a = want[3] * 0.92, mix = want.slice(0, 3).map((v, i) => v * a + before[0][i] * (1 - a)); expect(far(seen[0], mix), `${seen[0]} vs ${mix}`).toBeLessThan(45);
    for (const q of [fc[1], seen[1]]) expect(far(q, before[1])).toBeLessThan(12);
    expect(state.asked).toHaveLength(4); expect(state.asked[0] - state.asked[3]).toBe(1.5 * HOUR);
    const says = await page.evaluate(() => ({ t: window.__evRainLayers.frame.t, tip: document.querySelector('.lyr-status[data-layer="precip-rate"]').title, mm: window.__evRainLayers.seenAt(38, -45) }));
    expect(says.t).toBe(state.asked[3]); expect(says.tip).toContain(`${new Date(says.t).toISOString().slice(11, 16)} UT`); expect(says.tip).toMatch(/hours ago/);
    expect(says.mm / RATE).toBeGreaterThan(0.97); expect(says.mm / RATE).toBeLessThan(1.03);
    expect(errors).toEqual([]);
});
test('CONTROL: NASA down draws no rain and says so', async ({ page }) => {
    const state = { asked: [], down: true }; await boot(page, '', { routes: [imerg(state)] });
    await on(page, ['lyr-obs-precip-rate']); await page.waitForFunction(() => document.querySelector('.lyr-status[data-layer="precip-rate"]').classList.contains('st-error'), null, { timeout: 60_000 });
    expect(await page.evaluate(() => window.__evRainLayers.seen.visible)).toBe(false); expect(state.asked).toHaveLength(1);
});

const ring = []; for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) ring.push([lon, lat, Math.abs(lat) >= 62 && Math.abs(lat) <= 78 ? 30 : 0]);
const oval = { match: /\/api\/noaa\/aurora-grid/, handle: (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { updated: new Date().toISOString(), band: encodeBand(ring), cells_dropped: 0 } }) }) };
for (const mode of ['volume', 'shell']) test(`aurora from the side: ${mode === 'volume' ? 'it stands up, green at the foot and red at the top' : 'CONTROL — the painted shell has no red top'}`, async ({ page }) => {
    const errors = await boot(page, mode === 'shell' ? '?aurora=shell' : '', { clouds: false, routes: [oval] });
    await on(page, ['lyr-aurora'], ['lyr-aurora-iso']); await page.waitForFunction(() => window.__evOvation().on === 1, null, { timeout: 60_000 });
    await pose(page, { lat: 50, lon: 100, altM: 4e5, heading: 0, pitch: -16, fov: 40 });
    const pos = await page.evaluate(() => window.__evCamera().pos), l = Math.hypot(...pos); await setSun(page, pos.map((v) => -v / l)); await frames(page, 3);
    const c = await page.evaluate(() => { const g = window.__evFrameGrid(4), p = window.__evPickMany(g.map(([x, y]) => [x, y])), rows = new Map(); g.forEach((q, i) => { if (p[i]) return; const r = rows.get(q[1]) ?? [0, 0, 0, 0]; r[0] += q[4]; r[1] += q[3]; r[2] += q[5]; r[3]++; rows.set(q[1], r); });
        return [...rows].map(([y, r]) => ({ y, r: r[0] / r[3], g: r[1] / r[3], b: r[2] / r[3] })).sort((a, b) => b.y - a.y); });     // y runs up the screen: the top first
    const lit = c.filter((q) => q.r + q.g > 24); expect(lit.length).toBeGreaterThan(3);
    const top = lit.slice(0, Math.ceil(lit.length / 4)), foot = lit.slice(-Math.ceil(lit.length / 3)), share = (a) => a.reduce((s, q) => s + q.r, 0) / a.reduce((s, q) => s + q.g + 1e-6, 0);
    console.log(mode, 'rows', lit.length, 'red/green top', share(top).toFixed(2), 'foot', share(foot).toFixed(2));
    if (mode === 'volume') { expect(share(top)).toBeGreaterThan(1.2); expect(share(foot)).toBeLessThan(1); } else expect(share(top)).toBeLessThan(1);
    expect(errors).toEqual([]);
});
