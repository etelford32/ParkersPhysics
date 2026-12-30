import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { regionById, regionView } from '../js/earth-regions.js';
import { gunzipSync } from 'node:zlib';
import { decodeRelief, reliefAt } from '../js/earth-relief.js';
import {
    boot, frames, setSun, cameraFrame, flyAndSettle, canvasShot, lum,
    transitions, seamColumn, cropPng, NORTH_OF,
} from './helpers/earthview-harness.mjs';

/**
 * earthview-validation.spec.js — EarthView's surface + LOD claims, as EVIDENCE.
 *
 * Every check renders the SAME view twice — the shipped path and a NEGATIVE
 * CONTROL that puts the old behaviour back — saves both frames, measures a
 * number from the pixels, and gates on it. A threshold with no control that
 * fails it is a guess; every gate below names its control.
 *
 *   lighting    Lambert falloff measured per pixel against μ₀ (the hit's
 *               world normal · the held Sun), a dark night side, emitted lamps,
 *               the map unchanged at noon.            control ?earthlight=legacy
 *   glint       the ocean specular under the Sun (Cox–Munk × Fresnel).
 *               Recorded, NOT gated: the sea state is the live wind.
 *   limb        a low camera looking at the horizon; the drawn limb against
 *               the TRUE sphere's, column by column.  control: the globe at
 *               its pre-2026-10-30 level 6 (980 faces)
 *   seam        no coarsest-mip column down the 180° meridian.
 *                                                       control ?uvseam=legacy
 *   window      the regional cloud window resolves 0.15° stripes the global
 *               frame cannot, right way up, across the dateline.
 *                                                       control ?cloud_detail=0
 *   regions     "Go to a region" lands in regional detail, the readout says
 *               so, the pick is the true point.        control: the mesh UVs
 *               (the old pick) name the antipode
 *   deeplink    ?region= flies there on load.
 *
 * Output: EV_VALIDATION_DIR (default validation-output/earthview) gets
 * every frame as PNG plus manifest.json; `node scripts/build-earthview-validation-report.mjs`
 * turns them into a page. Frames come from SwiftShader (software GL) with the
 * hermetic stubs in tests/helpers/earthview-harness.mjs — they show what the
 * shaders compute, not how a GPU's filtering will look.
 *
 * Run: npx playwright test tests/earthview-validation.spec.js --workers=1
 */

// NOT serial: one failing check must not stop the others from leaving
// their evidence (each writes its own JSON before it asserts).
test.describe.configure({ timeout: 900_000 });

// NOT under test-results/: Playwright empties that directory at the start of
// every run, which would erase one run's evidence when the next starts.
const OUT = process.env.EV_VALIDATION_DIR || 'validation-output/earthview';
const VIEW = { width: 1280, height: 720 };
mkdirSync(OUT, { recursive: true });

const save = (name, buf) => { writeFileSync(`${OUT}/${name}`, buf); return name; };
const r3 = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);

function newCheck(id, title, claim, control) {
    return { id, title, claim, control, frames: [], metrics: {}, gates: [], notes: [] };
}
/** Record a gate; `control: true` marks the one the NEGATIVE CONTROL must fail. */
function gate(check, name, value, op, limit, { control = false } = {}) {
    const pass = op === '<' ? value < limit : op === '>' ? value > limit : value === limit;
    check.gates.push({ name, value: r3(value), op, limit, pass, control });
}
/** Write the check BEFORE asserting, so a failing run still leaves its evidence. */
function finish(check) {
    check.pass = check.gates.every((g) => g.pass);
    writeFileSync(`${OUT}/${check.id}.json`, JSON.stringify(check, null, 1));
    for (const g of check.gates) expect(g.pass, `${check.id}: ${g.name} = ${g.value} (want ${g.op} ${g.limit})`).toBe(true);
}

async function newPage(browser) {
    const page = await browser.newPage({ viewport: VIEW });
    return page;
}

test.afterAll(() => {
    const checks = readdirSync(OUT).filter((f) => f.endsWith('.json') && f !== 'manifest.json')
        .map((f) => JSON.parse(readFileSync(`${OUT}/${f}`, 'utf8')));
    const order = ['lighting', 'relief', 'glint', 'limb', 'seam', 'window', 'regions', 'deeplink'];
    checks.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    let commit = null;
    try { commit = execSync('git rev-parse --short HEAD').toString().trim(); } catch { /* not a checkout */ }
    writeFileSync(`${OUT}/manifest.json`, JSON.stringify({
        generatedAt: new Date().toISOString(), commit, viewport: VIEW,
        renderer: 'Chromium + SwiftShader (software GL), hermetic stubs',
        checks,
    }, null, 1));
});

// ── 1. LIGHTING ─────────────────────────────────────────────────────────────
test('lighting: Lambert falloff, a dark night, emitted lamps, the map at noon', async ({ browser }) => {
    const check = newCheck('lighting', 'Physically lit surface',
        'Brightness follows the Sun\'s elevation (Lambert under a reddened beam), the night side is dark but for city lights, and the sub-solar map is not re-exposed.',
        '?earthlight=legacy — the old half-Lambert shader');
    const BINS = [[0.0, 0.1], [0.1, 0.2], [0.2, 0.35], [0.35, 0.5], [0.5, 0.65], [0.65, 0.8], [0.8, 0.95]];
    const run = async (mode, query) => {
        const page = await newPage(browser);
        const errors = await boot(page, query, { clouds: false, lights: true, quietSw: true });
        // ONE fixed place, the camera posed exactly on it, the Sun held
        // relative to it: nothing here depends on the hour the gate runs.
        await flyAndSettle(page, 35, 15, 3.0);
        const f = await cameraFrame(page);
        await page.evaluate((pose) => window.__evTestPose(pose), { pos: f.p.map((v) => v * 3), look: [0, 0, 0], fov: 40 });
        await frames(page, 3);
        const tilt = (axis, deg) => {
            const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
            return f.p.map((v, i) => v * c + axis[i] * s);
        };
        const views = {
            day: tilt(f.north, 20),                        // overhead light, glint off the box
            night: tilt(f.north, 20).map((v) => -v),       // straight behind the globe
            terminator: tilt(f.east, 60),                  // sub-solar point east, terminator west of centre
        };
        const out = { errors };
        for (const [view, sun] of Object.entries(views)) {
            await setSun(page, sun);
            const stats = await page.evaluate(() => {
                const cv = document.querySelector('#c');
                const side = Math.floor(Math.min(cv.width, cv.height) * 0.5);
                const box = { x: (cv.width - side) >> 1, y: (cv.height - side) >> 1, w: side, h: side };
                window.__evFrameStats(box);
                const all = window.__evFrameStats({ ...box, lit: 0 });
                const seen = window.__evFrameStats({ ...box, lit: 8 });
                window.__evSeaNight(false);        // lamps on the SAME map as legacy has, not the finer Black Marble
                const core = window.__evFrameStats({ ...box, lit: 150 });
                window.__evSeaNight(true);
                return { meanMax: all.meanMax, fracSeen: seen.lit / seen.n, lampCores: core.lit };
            });
            const { png, img } = await canvasShot(page);
            check.frames.push({ file: save(`lighting-${mode}-${view}.png`, png), mode, view });
            out[view] = stats;
            if (view === 'terminator') {
                // μ₀ per pixel from the page's own analytic pick (world normal)
                // · the held Sun; luminance from the same frame.
                const NX = 96, NY = 54;
                const samples = await page.evaluate(({ NX, NY }) => {
                    const q = [];
                    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) q.push([-1 + (2 * i + 1) / NX, 1 - (2 * j + 1) / NY]);
                    return window.__evPickMany(q).map((h, k) => (h ? [q[k][0], q[k][1], h.slice(2)] : null)).filter(Boolean);
                }, { NX, NY });
                const sums = BINS.map(() => [0, 0]);
                const curve = [];
                for (const [x, y, n] of samples) {
                    const mu0 = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2];
                    const px = Math.min(img.width - 1, Math.floor((x + 1) / 2 * img.width));
                    const py = Math.min(img.height - 1, Math.floor((1 - y) / 2 * img.height));
                    const L = lum(img, px, py);
                    curve.push([r3(mu0), Math.round(L)]);
                    const b = BINS.findIndex(([a, z]) => mu0 >= a && mu0 < z);
                    if (b >= 0) { sums[b][0] += L; sums[b][1]++; }
                }
                out.bins = BINS.map(([a, z], k) => ({ mu0: r3((a + z) / 2), L: sums[k][1] ? r3(sums[k][0] / sums[k][1]) : null, n: sums[k][1] }));
                const top = out.bins[out.bins.length - 1].L;
                out.falloff = out.bins[1].L / top;              // μ₀ ≈ 0.15 against μ₀ ≈ 0.875
                out.curve = curve;
            }
        }
        await page.close();
        return out;
    };
    const phys = await run('physical', '');
    const leg = await run('legacy', '?earthlight=legacy');
    check.metrics = {
        physical: { day: phys.day, night: phys.night, bins: phys.bins, falloff: r3(phys.falloff) },
        legacy:   { day: leg.day, night: leg.night, bins: leg.bins, falloff: r3(leg.falloff) },
        curve: { physical: phys.curve, legacy: leg.curve },
        noonRatio: r3(phys.day.meanMax / leg.day.meanMax),
    };
    for (const r of [phys, leg]) gate(check, 'no shader / page errors', r.errors.length, '=', 0);
    // Falloff: Lambert says L(μ₀ 0.15)/L(μ₀ 0.875) is ~0.17 in linear light
    // (lower still with the reddened slant beam); half-Lambert says ~0.6.
    // Limits sit between the first measured run (2026-10-30, SwiftShader:
    // physical 0.209, legacy 0.556) with margin on both sides.
    const rising = (bins) => bins.every((b, k) => k === 0 || (b.L != null && bins[k - 1].L != null && b.L > bins[k - 1].L)) ? 1 : 0;
    check.metrics.physical.rising = rising(phys.bins);
    check.metrics.legacy.rising = rising(leg.bins);
    gate(check, 'falloff L(μ₀≈0.15)/L(μ₀≈0.88), physical', phys.falloff, '<', 0.35);
    gate(check, 'falloff, legacy (control)', leg.falloff, '>', 0.45, { control: true });
    gate(check, 'brightness rises with μ₀ in every bin, physical', check.metrics.physical.rising, '=', 1);
    gate(check, 'brightness rises in every bin, legacy (control: brighter at the terminator)', check.metrics.legacy.rising, '=', 0, { control: true });
    gate(check, 'night: share of the disc where ground shows, physical', phys.night.fracSeen, '<', 0.12);
    gate(check, 'night: share, legacy (control)', leg.night.fracSeen, '>', 0.25, { control: true });
    gate(check, 'lamp-core pixels, physical', phys.night.lampCores, '>', 200);
    gate(check, 'lamp cores physical ÷ legacy (control dims them)', phys.night.lampCores / Math.max(1, leg.night.lampCores), '>', 2, { control: true });
    gate(check, 'noon brightness physical ÷ legacy (> 0.85)', check.metrics.noonRatio, '>', 0.85);
    gate(check, 'noon brightness physical ÷ legacy (< 1.15)', check.metrics.noonRatio, '<', 1.15);
    finish(check);
});

// ── 1b. RELIEF ──────────────────────────────────────────────────────────────
test('relief: terrain shading without texel hatching at a low Sun', async ({ browser }) => {
    const check = newCheck('relief', 'Clean terrain relief at a low Sun',
        'The relief is SRTM15+ at 16 bits and 5′ (js/earth-relief.js), its slope a Sobel gradient: a low Sun shades real terrain without drawing height steps or compression-block edges as ridges.',
        '?relief=forward&relief16=0 — the one-texel forward difference on the 8-bit map, as the shader was before');
    // The Sahara under a low Sun (the lighting check's terminator view).
    // Measured against the GROUND, not against another picture: the 16-bit map
    // resolves real ranges the 8-bit one could not, so plain pixel roughness
    // rises with it and stops meaning "hatching". Each pixel's TRUE slope comes
    // from the relief grid itself (5′ central differences): texel-scale
    // ROUGHNESS on the flattest third of the ground is hatching by definition
    // (there is nothing there to shade), and the correlation of 4-px relief
    // with the true slope says the shading follows the terrain.
    const relief = (() => {
        const meta = JSON.parse(readFileSync(new URL('../assets/earth/relief16-5m.json', import.meta.url)));
        return decodeRelief(meta, gunzipSync(readFileSync(new URL('../assets/earth/relief16-5m.bin.gz', import.meta.url))));
    })();
    const trueSlope = (lat, lon) => {
        const d = 1 / 12, km = 111.195;
        const gx = (reliefAt(relief, lat, lon + d) - reliefAt(relief, lat, lon - d)) / (2 * d * km * Math.cos(lat * Math.PI / 180));
        const gy = (reliefAt(relief, lat + d, lon) - reliefAt(relief, lat - d, lon)) / (2 * d * km);
        return Math.hypot(gx, gy);   // m per km
    };
    const corr = (a, b) => {
        const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
        let sab = 0, saa = 0, sbb = 0;
        for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
        return sab / Math.sqrt(saa * sbb);
    };
    const runs = {};
    for (const [mode, query] of [['shipped', ''], ['sobel8', '?relief16=0'], ['forward', '?relief=forward&relief16=0']]) {
        const page = await newPage(browser);
        const errors = await boot(page, query, { clouds: false });
        await page.waitForFunction(() => window.__evRelief && window.__evRelief().state !== 'loading', null, { timeout: 60_000 });
        const reliefState = await page.evaluate(() => window.__evRelief().state);
        await flyAndSettle(page, 35, 15, 3.0);
        const f = await cameraFrame(page);
        await page.evaluate((pose) => window.__evTestPose(pose), { pos: f.p.map((v) => v * 3), look: [0, 0, 0], fov: 40 });
        const c = Math.cos(60 * Math.PI / 180), s = Math.sin(60 * Math.PI / 180);
        const sun = f.p.map((v, i) => v * c + f.east[i] * s);
        await setSun(page, sun);
        const { png, img } = await canvasShot(page);
        // Pixels over the Sahara (15–31° N, 12° W–30° E) lit at μ₀ 0.1–0.6.
        const pts = await page.evaluate(({ W, H, sun }) => {
            const px = [], q = [];
            for (let y = 2; y < H - 2; y += 3) for (let x = 2; x < W - 2; x += 3) { px.push([x, y]); q.push([(x + 0.5) / W * 2 - 1, 1 - (y + 0.5) / H * 2]); }
            return window.__evPickMany(q).map((h, k) => {
                if (!h) return null;
                const [lat, lon, nx, ny, nz] = h;
                const mu0 = nx * sun[0] + ny * sun[1] + nz * sun[2];
                return (lat > 15 && lat < 31 && lon > -12 && lon < 30 && mu0 > 0.1 && mu0 < 0.6) ? [...px[k], lat, lon] : null;
            }).filter(Boolean);
        }, { W: img.width, H: img.height, sun });
        let rough = 0, coarse = 0, mean = 0, cx = 0, cy = 0;
        const per = [];
        for (const [x, y, lat, lon] of pts) {
            const L = lum(img, x, y);
            const r1 = (Math.abs(lum(img, x - 1, y) - 2 * L + lum(img, x + 1, y)) + Math.abs(lum(img, x, y - 1) - 2 * L + lum(img, x, y + 1))) / 2;
            const xs = Math.min(img.width - 1, x + 4), ys = Math.min(img.height - 1, y + 4);
            const c4 = (Math.abs(lum(img, xs, y) - L) + Math.abs(lum(img, x, ys) - L)) / 2;
            rough += r1; coarse += c4; mean += L; cx += x; cy += y;
            per.push({ r1, c4, slope: trueSlope(lat, lon) });
        }
        const n = Math.max(1, pts.length);
        const bySlope = [...per].sort((a, b) => a.slope - b.slope);
        const flat = bySlope.slice(0, Math.floor(per.length / 3));
        const flatRough = flat.reduce((t, p) => t + p.r1, 0) / Math.max(1, flat.length);
        const slopeCorr = corr(per.map((p) => p.c4), per.map((p) => p.slope));
        runs[mode] = { n: pts.length, roughness: rough / n, relief4px: coarse / n, meanL: mean / n, cx: cx / n, cy: cy / n, img, png, errors, reliefState,
            flatRough, flatSlope: flat.at(-1)?.slope ?? null, slopeCorr };
        check.frames.push({ file: save(`relief-${mode}.png`, png), mode });
        await page.close();
    }
    const at = runs.shipped;   // the SAME crop window for both
    for (const mode of ['shipped', 'sobel8', 'forward']) {
        check.frames.push({ file: save(`relief-${mode}-crop.png`, cropPng(runs[mode].img, at.cx - 150, at.cy - 70, 300, 140, 3)), mode, crop: true });
        const r = runs[mode];
        check.metrics[mode] = { pixels: r.n, roughness: r3(r.roughness), relief4px: r3(r.relief4px), meanL: r3(r.meanL), relief: r.reliefState,
            flatRoughness: r3(r.flatRough), flatBelowMperKm: r3(r.flatSlope), reliefSlopeCorr: r3(r.slopeCorr) };
        gate(check, `no shader / page errors (${mode})`, r.errors.length, '=', 0);
    }
    gate(check, 'Sahara pixels measured', runs.shipped.n, '>', 2000);
    gate(check, 'the 16-bit SRTM15+ relief is live (shipped)', runs.shipped.reliefState === 'live' ? 1 : 0, '=', 1);
    gate(check, 'the 8-bit map is what the controls draw', (runs.sobel8.reliefState === 'off' && runs.forward.reliefState === 'off') ? 1 : 0, '=', 1);
    // Until 2026-12-11 (8-bit map) these were whole-view ratios: roughness 0.30, 4-px relief 0.68 of
    // the control's. On the 16-bit map the whole-view roughness RISES (real ranges, 0.61 of the
    // control's) — which is why hatching is now measured only where the ground is flat.
    gate(check, 'roughness on the flattest third of the ground, shipped ÷ forward (control draws the hatching)', runs.shipped.flatRough / runs.forward.flatRough, '<', 0.5, { control: true });
    gate(check, 'terrain relief at 4 px, shipped ÷ forward (not blurred away)', runs.shipped.relief4px / runs.forward.relief4px, '>', 0.6);
    // The 8-bit map's Sobel bought its clean flats by averaging the relief away (12.3 vs the
    // control's 18.2); the 16-bit map keeps the flats as clean (2.8 vs 3.6) and the relief (18.0).
    // The correlation of 4-px relief with the true slope is RECORDED, not gated: it is 0.31–0.32
    // on both maps, because at this framing pixel contrast is mostly the day map's own albedo.
    gate(check, 'terrain relief at 4 px, shipped ÷ the 8-bit map with the same Sobel (detail the old map lacked)', runs.shipped.relief4px / runs.sobel8.relief4px, '>', 1.25);
    finish(check);
});

// ── 2. GLINT (recorded, not gated) ──────────────────────────────────────────
test('glint: the sun on the open ocean', async ({ browser }) => {
    const check = newCheck('glint', 'Ocean sun glint',
        'Cox–Munk slope statistics × Schlick Fresnel: a bright, wind-roughened specular patch where the half-vector meets the sea, absent on land.',
        '?earthlight=legacy');
    check.notes.push('Recorded, not gated: the patch size follows the LIVE 10 m wind, which the hermetic page does not hold fixed.');
    for (const [mode, query] of [['physical', ''], ['legacy', '?earthlight=legacy']]) {
        const page = await newPage(browser);
        const errors = await boot(page, query, { clouds: false });
        await flyAndSettle(page, 0, -150, 3.0);
        const f = await cameraFrame(page);
        await page.evaluate((pose) => window.__evTestPose(pose), { pos: f.p.map((v) => v * 3), look: [0, 0, 0], fov: 40 });
        // The Sun 25° off the camera: the specular point sits half-way, ~12° up the disc.
        const c = Math.cos(25 * Math.PI / 180), s = Math.sin(25 * Math.PI / 180);
        await setSun(page, f.p.map((v, i) => v * c + f.north[i] * s));
        const { png, img } = await canvasShot(page);
        check.frames.push({ file: save(`glint-${mode}.png`, png), mode });
        // Peak over median in the central disc.
        const vals = [];
        for (let y = img.height * 0.15; y < img.height * 0.85; y += 2) for (let x = img.width * 0.35; x < img.width * 0.65; x += 2) vals.push(lum(img, Math.floor(x), Math.floor(y)));
        vals.sort((a, b) => a - b);
        check.metrics[mode] = { peak: r3(vals[vals.length - 1]), median: r3(vals[vals.length >> 1]), p99: r3(vals[Math.floor(vals.length * 0.99)]) };
        gate(check, `no shader / page errors (${mode})`, errors.length, '=', 0);
        await page.close();
    }
    finish(check);
});

// ── 3. LIMB ─────────────────────────────────────────────────────────────────
/**
 * The drawn limb against the true one, column by column. The edge is the
 * strongest dark→bright step (sky above, sunlit ground below) within ±band
 * px of the predicted row, located to sub-pixel by a parabola through the
 * peak. A luma THRESHOLD does not work here: from 320 km the sky above the
 * limb is lit blue (luma ~45) and a threshold edge lands in it. Positive
 * deviation = drawn BELOW the true limb, which is what a faceted globe does
 * (chords sag inside the sphere).
 */
function limbEdge(img, rows, band) {
    const devs = [];
    let sgn = 0;
    for (let x = 4; x < img.width - 4; x++) {
        const py = rows[x];
        if (!Number.isFinite(py) || py < band + 2 || py > img.height - band - 2) continue;
        let best = -Infinity, by = -1;
        const g = (y) => lum(img, x, y + 1) - lum(img, x, y - 1);
        for (let y = Math.round(py - band); y <= Math.round(py + band); y++) {
            const v = g(y);
            if (v > best) { best = v; by = y; }
        }
        if (best < 20) continue;                                // no edge in this column
        const a = g(by - 1), c = g(by + 1), den = a - 2 * best + c;
        // + 0.5: row index y is the pixel whose CENTRE is at y + 0.5 in the
        // continuous coordinate the prediction is in (otherwise a perfect
        // limb reads half a pixel high — measured −0.45 px on level 47).
        const d = by + (den < 0 ? 0.5 * (a - c) / den : 0) + 0.5 - py;
        devs.push(Math.abs(d)); sgn += d;
    }
    // p95, not the max: a handful of columns lock onto a terrain or star edge
    // at the band's rim (20.6 px on EVERY level, so not the globe's shape).
    const n = devs.length;
    devs.sort((u, v) => u - v);
    return { p95: n ? devs[Math.floor(0.95 * (n - 1))] : NaN, maxDev: n ? devs[n - 1] : NaN,
             meanDev: n ? devs.reduce((u, v) => u + v, 0) / n : NaN, signedMean: n ? sgn / n : NaN, columns: n };
}

test('limb: a low camera sees a round horizon', async ({ browser }) => {
    const check = newCheck('limb', 'Round horizon at low altitude',
        'From 320 km up, looking at the horizon, the drawn limb lies on the true sphere\'s limb to within a pixel; the globe swaps in its 46 080-face mesh on its own.',
        'the globe forced to level 6 (980 faces) — the mesh EarthView drew before this pass');
    const page = await newPage(browser);
    const errors = await boot(page, '', { clouds: false });
    await flyAndSettle(page, 20, 10, 1.3);
    const f = await cameraFrame(page);
    const d = 1.05;
    const dip = Math.acos(1 / d);                                   // the horizon's depression
    const P = f.p.map((v) => v * d);
    const look = P.map((v, i) => v + f.east[i] * Math.cos(dip) - f.p[i] * Math.sin(dip));
    const tangent = f.p.map((v, i) => v * Math.cos(dip) + f.east[i] * Math.sin(dip));
    // up = the LOCAL vertical: with world +Y as up, looking east at 20° N
    // the horizon came out nearly vertical (world +Y is mostly local north).
    const pred = await page.evaluate((pose) => window.__evTestPose(pose), { pos: P, look, up: f.p, fov: 40 });
    await setSun(page, tangent);                                    // noon at the horizon point: a bright limb
    const rows = pred.rows;
    check.metrics.camera = { altitudeKm: Math.round((d - 1) * 6371), dipDeg: r3(dip * 180 / Math.PI) };
    const levels = [['auto', null], ['47', 47], ['15', 15], ['6', 6]];
    for (const [label, det] of levels) {
        await page.evaluate((v) => window.__evSetGlobeDetail(v), det);
        await frames(page, 3);
        const detail = await page.evaluate(() => window.__evLod().globeDetail);
        const { png, img } = await canvasShot(page);
        const dev = limbEdge(img, rows, 20);   // level 6 sags ~13 px here; 20 keeps terrain edges out
        const cx = img.width >> 1, cy = Number.isFinite(rows[cx]) ? rows[cx] : img.height / 2;   // JSON turns NaN into null
        check.frames.push({ file: save(`limb-${label}.png`, png), level: label, detail });
        check.frames.push({ file: save(`limb-${label}-crop.png`, cropPng(img, cx - 120, cy - 30, 240, 60, 4)), level: label, crop: true, detail });
        check.metrics[label] = { detail, p95DevPx: r3(dev.p95), maxDevPx: r3(dev.maxDev), meanDevPx: r3(dev.meanDev), signedMeanPx: r3(dev.signedMean), columns: dev.columns };
    }
    await page.evaluate(() => { window.__evSetGlobeDetail(null); window.__evTestPose(null); });
    await page.close();
    gate(check, 'no shader / page errors', errors.length, '=', 0);
    gate(check, 'LOD picks the 47 mesh on its own', check.metrics.auto.detail, '=', 47);
    gate(check, 'limb columns measured', check.metrics.auto.columns, '>', 1000);
    // Closed form for where the limb should sag (centroid sag × focal ÷ the
    // ~2040 km to the horizon): level 47 ≈ 0.3 px, level 15 ≈ 2.5 px,
    // level 6 ≈ 13 px — the measured means follow it.
    gate(check, 'mean limb deviation, shipped (px)', check.metrics.auto.meanDevPx, '<', 1);
    gate(check, '95th-percentile limb deviation, shipped (px)', check.metrics.auto.p95DevPx, '<', 2);
    gate(check, 'mean limb deviation, level 6 (control, px)', check.metrics['6'].meanDevPx, '>', 5, { control: true });
    finish(check);
});

// ── 4. SEAM ─────────────────────────────────────────────────────────────────
test('seam: no coarsest-mip column down the 180° meridian', async ({ browser }) => {
    const check = newCheck('seam', 'No antimeridian line',
        'The map is sampled with seam-safe UVs, so no column of the coarsest mip level is drawn down the 180° meridian.',
        '?uvseam=legacy — the old single-branch UV');
    for (const [mode, query] of [['fixed', ''], ['legacy', '?uvseam=legacy']]) {
        const page = await newPage(browser);
        const errors = await boot(page, query, { clouds: false });
        // THREE camera longitudes ~½ px apart, worst kept: the column only
        // appears where the u jump falls INSIDE a 2×2 derivative quad.
        let worst = null;
        for (const dLon of [0, 0.04, 0.08]) {
            await flyAndSettle(page, 0, 180 - dLon, 1 + 9000 / 6371);
            const fr = await cameraFrame(page);
            const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
            await setSun(page, fr.p.map((v, i) => v * c + fr.north[i] * s));
            const { png, img } = await canvasShot(page);
            const m = seamColumn(img);
            if (!worst || m.seam > worst.m.seam) worst = { m, png, img, dLon };
        }
        check.frames.push({ file: save(`seam-${mode}.png`, worst.png), mode });
        check.frames.push({ file: save(`seam-${mode}-crop.png`, cropPng(worst.img, worst.m.x - 40, 0, 80, 60, 6)), mode, crop: true });
        check.metrics[mode] = { seam: r3(worst.m.seam), x: worst.m.x, dLon: worst.dLon };
        gate(check, `no shader / page errors (${mode})`, errors.length, '=', 0);
        await page.close();
    }
    gate(check, 'seam excess, legacy (control)', check.metrics.legacy.seam, '>', 8, { control: true });
    gate(check, 'seam excess, fixed ÷ legacy', check.metrics.fixed.seam / check.metrics.legacy.seam, '<', 1 / 3);
    finish(check);
});

// ── 5. REGIONAL CLOUD WINDOW ────────────────────────────────────────────────
test('window: the regional cloud window resolves what the global frame cannot', async ({ browser }) => {
    const check = newCheck('window', 'Regional cloud detail',
        'Zoomed in, clouds are re-fetched for the view at the instruments\' 2 km: stripes 0.15° apart resolve north of 40° N, the uniform field south stays uniform, and the window stitches across the dateline.',
        '?cloud_detail=0 — the 20 km global frame alone');
    check.notes.push('The cloud imagery here is a STUB (stripes north of 40° N, grey south) — a resolution and orientation target, not real weather. Production GIBS is egress-blocked in the sandbox.');
    for (const [mode, query] of [['window', ''], ['global', '?cloud_detail=0']]) {
        const page = await newPage(browser);
        const gibs = [];
        const errors = await boot(page, query, { clouds: true, gibs });
        await flyAndSettle(page, NORTH_OF, 180, 1 + 2800 / 6371);
        const fr = await cameraFrame(page);
        const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
        await setSun(page, fr.p.map((v, i) => v * c + fr.north[i] * s));
        if (mode === 'window') await page.waitForFunction(() => window.__evCloudDetail().status === 'live', null, { timeout: 120_000 });
        await page.waitForTimeout(3_000);
        const detail = await page.evaluate(() => window.__evCloudDetail());
        const { png, img } = await canvasShot(page);
        check.frames.push({ file: save(`window-${mode}.png`, png), mode });
        check.frames.push({ file: save(`window-${mode}-crop.png`, cropPng(img, img.width / 2 - 100, img.height * 0.4 - 60, 200, 120, 3)), mode, crop: true });
        const regional = gibs.filter((g) => !(g.bbox[1] === -180 && g.bbox[3] === 180));
        check.metrics[mode] = {
            north: transitions(img, 0.12, 0.40), south: transitions(img, 0.60, 0.88),
            status: detail.status, kmPerPx: r3(detail.kmPerPx), used: detail.used,
            regionalBoxes: regional.map((g) => g.bbox),
            timesMatchGlobal: regional.every((g) => gibs.some((x) => x.layer === g.layer && x.bbox[1] === -180 && x.bbox[3] === 180 && x.time === g.time)),
        };
        gate(check, `no shader / page errors (${mode})`, errors.length, '=', 0);
        await page.close();
    }
    const w = check.metrics.window, g = check.metrics.global;
    gate(check, 'window live', w.status === 'live' ? 1 : 0, '=', 1);
    gate(check, 'window km per pixel', w.kmPerPx, '<', 6);
    gate(check, 'fetched as two boxes meeting at ±180°', (w.regionalBoxes.some((b) => b[3] === 180) && w.regionalBoxes.some((b) => b[1] === -180)) ? 1 : 0, '=', 1);
    gate(check, 'fetched at the global frame\'s own times', w.timesMatchGlobal ? 1 : 0, '=', 1);
    gate(check, 'stripes resolved north: window ÷ global (control)', w.north / Math.max(1, g.north), '>', 2.5, { control: true });
    gate(check, 'right way up: north ÷ south', w.north / Math.max(1, w.south), '>', 3);
    finish(check);
});

// ── 6. REGIONS + READOUT + PICK ─────────────────────────────────────────────
async function dismissConsent(page) {
    const btn = page.getByRole('button', { name: /Reject non-essential/i });
    if (await btn.count()) await btn.first().click().catch(() => {});
}

test('regions: the picker lands in regional detail and the pick is the true point', async ({ browser }) => {
    const check = newCheck('regions', 'Go to a region',
        'Picking a region frames it on screen, the camera lands in regional detail, the readout names the place, altitude and km per pixel, and the point under the cursor is the real one.',
        'the mesh UVs every pick read before this pass — they name the antipode');
    const page = await newPage(browser);
    const errors = await boot(page, '', { clouds: false, open: { layers: true } });
    await dismissConsent(page);
    const r = regionById('us-great-plains-and-midwest');
    const far = await page.evaluate(() => window.__evLod().globeDetail);
    await page.locator('#layer-search').fill(r.name);
    await page.locator('#evm-hits button[data-kind="region"]').first().click();
    await page.waitForFunction(() => !window.__evCamera().flying, null, { timeout: 120_000 });
    await page.waitForFunction(() => window.__evLod().tier === 'regional', null, { timeout: 60_000 });
    const st = await page.evaluate(() => ({
        cam: window.__evCamera(), lod: window.__evLod(), pick: window.__evPick(0, 0),
        aspect: (() => { const c = document.getElementById('c'); return c.clientWidth / c.clientHeight; })(),
    }));
    const fr = await cameraFrame(page);
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    await setSun(page, fr.p.map((v, i) => v * c + fr.north[i] * s));
    await page.waitForTimeout(1_000);
    check.frames.push({ file: save('regions-great-plains.png', await page.screenshot()), view: 'page' });
    const tools = page.locator('#ev-lod');
    if (await tools.count()) check.frames.push({ file: save('regions-readout.png', await tools.screenshot()), view: 'readout', crop: true });
    const want = regionView(r, { fovDeg: 40, aspect: st.aspect, minDist: 1.014, maxDist: 10 });
    const dLonAnti = Math.abs(((st.pick.meshUv.lon - (r.lon + 180)) % 360 + 540) % 360 - 180);
    check.metrics = {
        region: r.name, readout: st.lod.text, distance: r3(st.cam.dist), framedDistance: r3(want.dist),
        globeDetail: { far, near: st.lod.globeDetail }, footprintSpanDeg: r3(st.lod.footprint.spanLatDeg),
        pick: { analytic: st.pick.analytic, meshUv: st.pick.meshUv, regionCentre: { lat: r3(r.lat), lon: r3(r.lon) } },
    };
    await page.close();
    gate(check, 'no shader / page errors', errors.length, '=', 0);
    gate(check, 'distance error vs framed (relative)', Math.abs(st.cam.dist - want.dist) / want.dist, '<', 0.01);
    gate(check, 'footprint span (° lat, regional ≤ 45)', st.lod.footprint.spanLatDeg, '<', 45.001);
    gate(check, 'readout says Regional detail', st.lod.text.includes('Regional detail') ? 1 : 0, '=', 1);
    gate(check, 'globe mesh far / near', far * 100 + st.lod.globeDetail, '=', 1547);
    gate(check, 'pick error vs region centre (°)', Math.hypot(st.pick.analytic.lat - r.lat, st.pick.analytic.lon - r.lon), '<', 1.5);
    gate(check, 'mesh-UV pick distance from the ANTIPODE (control, °)', Math.hypot(st.pick.meshUv.lat + r.lat, dLonAnti), '<', 1.5, { control: true });
    finish(check);
});

test('deeplink: ?region= flies there on load', async ({ browser }) => {
    const check = newCheck('deeplink', 'Deep link to a region',
        '?region=japan-and-korea opens EarthView already framed on the region.', null);
    const page = await newPage(browser);
    const errors = await boot(page, '?region=japan-and-korea', { clouds: false });
    await dismissConsent(page);
    await page.waitForFunction(() => !window.__evCamera().flying && window.__evCamera().dist < 2, null, { timeout: 60_000 });
    const fr = await cameraFrame(page);
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    await setSun(page, fr.p.map((v, i) => v * c + fr.north[i] * s));
    await page.waitForTimeout(1_000);
    const st = await page.evaluate(() => ({ pick: window.__evPick(0, 0).analytic, lod: window.__evLod().text }));
    check.frames.push({ file: save('deeplink-japan.png', await page.screenshot()), view: 'page' });
    check.metrics = { pick: st.pick, readout: st.lod };
    await page.close();
    gate(check, 'no shader / page errors', errors.length, '=', 0);
    gate(check, 'pick error vs 38° N 137° E (°)', Math.hypot(st.pick.lat - 38, st.pick.lon - 137), '<', 2);
    finish(check);
});
