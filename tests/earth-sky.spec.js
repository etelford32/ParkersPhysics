import { test, expect } from '@playwright/test';
import { boot, frames, canvasShot, flyAndSettle } from './helpers/earthview-harness.mjs';
import { demTilePng, MOCK_RIDGE } from './fixtures/climalytix-mocks.mjs';
import { EARTH_SKY, EARTH_SKY_GLSL, skyRadiance, groundHaze } from '../js/earth-sky.js';

/**
 * earth-sky.spec.js — the sky and the haze from inside the atmosphere
 * (plan 4.1, js/earth-sky.js → EARTH_FRAG under EARTH_SKY_INSIDE +
 * js/earth-sky-pass.js).
 *
 *   1. THE GLSL IS THE KERNEL. EARTH_SKY_GLSL compiled on its own in WebGL2
 *      reproduces the JS kernel's sky and ground haze (float target).
 *   2. ON THE PAGE, from a Fly camera 500 m above a plateau:
 *      · the sky above the horizon is blue, not space, and by day it carries
 *        no stars; at night the stars are back;
 *      · the haze GROWS WITH DISTANCE (far ground brighter than near) instead
 *        of burying the near ground too;
 *      · straight down (the Map camera) the picture is the imagery as before;
 *      · from orbit (400 km) the inside path has no weight and the frame is
 *        stable, while forcing its weight to 1 there changes it (control).
 *   NEGATIVE CONTROL: ?sky=0 (the orbit rule at every altitude, no sky) —
 *   black sky with stars by day, near ground washed out like the far.
 *
 * Hermetic (helpers/earthview-harness.mjs; the DEM is the mocked ridge).
 * Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 1_500_000 });

const R = EARTH_SKY.R, D = Math.PI / 180;

test('the GLSL sky and ground haze are the JS kernel (standalone WebGL2)', async ({ page }) => {
    const sunV = (e, az) => [Math.cos(e * D) * Math.sin(az * D), Math.sin(e * D), Math.cos(e * D) * Math.cos(az * D)];
    const onSurf = (km, h) => { const a = km / R; return [0, (R + h) * Math.cos(a), (R + h) * Math.sin(a)]; };
    const cam = [0, R + 2.5, 0];
    const cases = [];
    for (const [se, saz] of [[40, 200], [6, 0], [0.5, 0], [-2, 0]]) {
        const L = sunV(se, saz);
        for (const [ve, vaz] of [[80, 0], [10, 0], [1, 0], [2, 180]]) cases.push({ mode: 0, c: cam, d: sunV(ve, vaz), L, P: [0, 0, 0] });
        for (const km of [3, 20, 80]) cases.push({ mode: 1, c: cam, d: [0, 1, 0], L, P: onSurf(km, 0.4) });
        cases.push({ mode: 2, c: cam, d: [0, 1, 0], L, P: onSurf(20, 0.4) });
    }
    const want = cases.map((k) => {
        if (k.mode === 0) return skyRadiance(k.c, k.d, k.L, EARTH_SKY.skySteps).S;
        const g = groundHaze(k.c, k.P, k.L, EARTH_SKY.groundSteps);
        return k.mode === 1 ? g.S : g.T;
    });
    await page.setContent('<canvas id="c" width="64" height="1"></canvas>');
    const got = await page.evaluate(({ glsl, cases }) => {
        const gl = document.getElementById('c').getContext('webgl2');
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) return { err: 'no float target' };
        const N = cases.length;
        const vs = '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
        const arr = (k) => `uniform vec3 ${k}[${N}];`;
        const fs = `#version 300 es
precision highp float;
precision highp int;
${glsl}
${arr('u_c')} ${arr('u_d')} ${arr('u_L')} ${arr('u_P')}
uniform int u_mode[${N}];
out vec4 o;
void main() {
    int i = int(gl_FragCoord.x);
    if (i >= ${N}) { o = vec4(0.0); return; }
    vec3 T;
    vec3 r;
    if (u_mode[i] == 0) r = esSky(u_c[i], u_d[i], u_L[i], ES_SKY_STEPS);
    else { r = esGroundHaze(u_c[i], u_P[i], u_L[i], ES_GROUND_STEPS, T); if (u_mode[i] == 2) r = T; }
    o = vec4(r, 1.0);
}`;
        const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
        const pr = gl.createProgram();
        gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
        gl.linkProgram(pr);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return { err: gl.getProgramInfoLog(pr) };
        gl.useProgram(pr);
        const flat = (k) => new Float32Array(cases.flatMap((c) => c[k]));
        for (const k of ['c', 'd', 'L', 'P']) gl.uniform3fv(gl.getUniformLocation(pr, `u_${k}`), flat(k));
        gl.uniform1iv(gl.getUniformLocation(pr, 'u_mode'), new Int32Array(cases.map((c) => c.mode)));
        const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 64, 1, 0, gl.RGBA, gl.FLOAT, null);
        const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        gl.viewport(0, 0, 64, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
        const out = new Float32Array(64 * 4); gl.readPixels(0, 0, 64, 1, gl.RGBA, gl.FLOAT, out);
        return { out: Array.from(out) };
    }, { glsl: EARTH_SKY_GLSL, cases });
    expect(got.err, got.err).toBeUndefined();
    let worst = 0;
    want.forEach((w, i) => {
        for (let c = 0; c < 3; c++) {
            const g = got.out[i * 4 + c];
            const err = Math.abs(g - w[c]) / Math.max(Math.abs(w[c]), 2e-3);
            worst = Math.max(worst, err);
            expect(err, `case ${i} mode ${cases[i].mode} ch${c}: GLSL ${g} vs JS ${w[c]}`).toBeLessThan(0.02);
        }
    });
    console.log(`MEASURE glsl_vs_js_worst_pct ${(100 * worst).toFixed(3)}`);
});

// ── the page ────────────────────────────────────────────────────────────────
async function mockDem(page) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30)\?/, (route) => {
        const u = new URL(route.request().url());
        if (/glo30/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y) });
    });
}
const LAT = MOCK_RIDGE.lat - 0.3, LON = -105;
const ALT_M = MOCK_RIDGE.base + 500;   // 500 m above the plateau, the ridge 33 km north

// Mean colour and luminance spread of a band of rows [y0, y1) (fractions of the height).
function band(img, y0, y1) {
    let r = 0, g = 0, b = 0, n = 0, l2 = 0;
    const lum = [];
    for (let y = Math.floor(img.height * y0); y < Math.floor(img.height * y1); y++) {
        for (let x = 0; x < img.width; x += 2) {
            const o = (y * img.width + x) * 4;
            const L = 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2];
            r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++; lum.push(L);
        }
    }
    const m = lum.reduce((a, v) => a + v, 0) / n;
    for (const v of lum) l2 += (v - m) ** 2;
    return { r: r / n, g: g / n, b: b / n, lum: m, sd: Math.sqrt(l2 / n), lums: lum };
}
// Isolated bright points (stars) in a band: pixels far above the band's median.
function stars(img, y0, y1) {
    const { lums } = band(img, y0, y1);
    const s = [...lums].sort((a, b) => a - b), med = s[s.length >> 1];
    return lums.filter((v) => v > med + 60).length;
}
async function shoot(page) { return (await canvasShot(page)).img; }
// A frame the page has STOPPED changing: after a fly and a Sun move the page
// keeps redrawing for a round or two (measured at 400 km: the first pair of
// shots 47 % apart, every later pair 0.00 %), and a shot taken inside that
// made the A-vs-B orbit check depend on timing.
async function settledShot(page, tries = 6) {
    let a = await shoot(page);
    for (let i = 0; i < tries; i++) {
        await frames(page, 4);
        const b = await shoot(page);
        const m = diff(a, b).moved;
        if (m < 0.002) return { img: b, rounds: i + 1, last: m };
        a = b;
    }
    return { img: a, rounds: tries, last: null };
}

async function scenes(page, query) {
    await mockDem(page);
    // The same random sequence on both loads: the star field is drawn from
    // Math.random at boot, so two loads otherwise compare two different skies.
    await page.addInitScript(() => {
        let s = 0x2545F491;
        Math.random = () => {
            s = (s + 0x6D2B79F5) | 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    });
    const errors = await boot(page, '?terrain3d=1' + query, { clouds: false });
    await page.evaluate(({ lat, lon, alt }) => window.__evCameraMode.set('fly', { lat, lon, altM: alt, heading: 0, pitch: 1 }),
        { lat: LAT, lon: LON, alt: ALT_M });
    await page.waitForTimeout(3_000);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 300_000 });
    const sunAt = async (e, az) => {
        await page.evaluate(({ lat, lon, e, az }) => window.__evCloudShadow().sunAt(lat, lon, e, az), { lat: LAT, lon: LON, e, az });
        await frames(page, 4);
    };
    const out = { errors };
    await sunAt(35, 180); out.day = await shoot(page);
    // Frame time at the day pose (the sky + inside haze vs the control).
    out.ms = await page.evaluate(async () => {
        const t = []; let p = performance.now();
        for (let i = 0; i < 6; i++) { await new Promise((r) => requestAnimationFrame(r)); const q = performance.now(); t.push(q - p); p = q; }
        t.sort((a, b) => a - b); return t[3];
    });
    await sunAt(6, 0); out.front = await shoot(page);
    await sunAt(-25, 0); out.night = await shoot(page);
    // The Map camera straight down, 6 km up: the imagery as published either way.
    await sunAt(40, 180);
    await page.evaluate(({ lat, lon }) => window.__evCameraMode.set('map', { lat, lon, altM: 6000, heading: 0 }), { lat: LAT, lon: LON });
    await page.waitForTimeout(2_000);
    await page.waitForFunction(() => window.__evTerrain().settled, null, { timeout: 300_000 });
    await frames(page, 4);
    out.nadirShot = await settledShot(page);
    out.nadir = out.nadirShot.img;
    out.state = await page.evaluate(() => ({ ap: window.__evSky?.().inside, sky: window.__evSky?.().visible }));
    // Orbit, 400 km: nothing of this may show.
    await page.evaluate(() => window.__evCameraMode.set('orbit'));
    await flyAndSettle(page, LAT, LON, 1 + 400 / 6371);
    await page.evaluate(({ lat, lon }) => window.__evCloudShadow().sunAt(lat, lon, 40, 180), { lat: LAT, lon: LON });
    await frames(page, 4);
    out.orbitShot = await settledShot(page);
    out.orbit = out.orbitShot.img;
    out.orbitState = await page.evaluate(() => window.__evSky?.() ?? null);
    // The same pose again (the page's own frame-to-frame noise floor), then
    // with the inside path FORCED on at 400 km — the negative control: a
    // check that cannot see a leaking inside path proves nothing.
    await frames(page, 4);
    out.orbit2 = await shoot(page);
    await page.evaluate(() => window.__evSky?.().force(1));
    await frames(page, 4);
    out.orbitForced = await shoot(page);
    out.forcedState = await page.evaluate(() => window.__evSky?.() ?? null);
    await page.evaluate(() => window.__evSky?.().force(null));
    return out;
}

test('from inside the atmosphere: a blue sky, haze that grows with distance, Map and orbit unchanged (?sky=0 control)', async ({ browser }) => {
    const pageA = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const A = await scenes(pageA, '');
    await pageA.close();
    const pageB = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const B = await scenes(pageB, '&sky=0');
    await pageB.close();
    expect(A.errors, 'no page errors').toEqual([]);
    expect(A.state.sky, 'the sky pass is drawn in the Map camera at 6 km').toBe(true);
    expect(A.orbitState?.visible, 'no sky pass from 400 km').toBe(false);

    // Sky: the top quarter of the frame.
    const skyA = band(A.day, 0.02, 0.25), skyB = band(B.day, 0.02, 0.25);
    console.log(`MEASURE sky_day rgb ${[skyA.r, skyA.g, skyA.b].map((v) => v.toFixed(0))} control ${[skyB.r, skyB.g, skyB.b].map((v) => v.toFixed(0))}`);
    expect(skyA.b, 'the day sky is blue').toBeGreaterThan(skyA.r + 15);
    // Lit against the SAME page with the Sun down, not against ?sky=0: that page's
    // painted 40-sided shell stands still while the camera turns with the Earth, so
    // its brightness follows the time of day (mean green 34 … 67 within half an hour,
    // measured 2026-12-28) and this check failed on some runs and not others.
    const skyN = band(A.night, 0.02, 0.25);
    console.log(`MEASURE sky_lum day ${skyA.lum.toFixed(1)} night ${skyN.lum.toFixed(1)}`);
    expect(skyA.lum, 'the day sky is lit').toBeGreaterThan(skyN.lum + 25);
    const nsA = stars(A.day, 0.02, 0.25), nsB = stars(B.day, 0.02, 0.25), nsN = stars(A.night, 0.02, 0.25);
    console.log(`MEASURE stars_by_day ${nsA} control ${nsB} night ${nsN}`);
    expect(nsB, 'control: stars on a black day sky').toBeGreaterThan(10);
    expect(nsA, 'no stars in the day sky').toBeLessThan(3);
    expect(nsN, 'the stars are back at night').toBeGreaterThan(10);

    // Haze grows with distance (Sun 6° ahead). Near ground = the bottom rows,
    // far = a band just under the horizon (the ridge 33 km out sits there).
    const ratio = (img) => band(img, 0.52, 0.6).lum / Math.max(band(img, 0.85, 0.98).lum, 1);
    const rA = ratio(A.front), rB = ratio(B.front);
    console.log(`MEASURE haze_far_over_near ${rA.toFixed(2)} control ${rB.toFixed(2)}; near lum ${band(A.front, 0.85, 0.98).lum.toFixed(0)} control ${band(B.front, 0.85, 0.98).lum.toFixed(0)}`);
    expect(rA, 'far ground hazier than near').toBeGreaterThan(1.3);
    expect(band(A.front, 0.85, 0.98).lum, 'near ground not buried in haze').toBeLessThan(0.75 * band(B.front, 0.85, 0.98).lum);

    // Map straight down: the same picture. The star field is RANDOM per page
    // load, so frames from two loads are compared by the share of pixels that
    // moved by more than 2 levels, not pixel for pixel.
    const dN = diff(A.nadir, B.nadir), dO = diff(A.orbit, B.orbit);
    console.log(`MEASURE nadir_mean_abs_diff ${dN.mean.toFixed(2)} moved ${(100 * dN.moved).toFixed(2)} %; orbit mean ${dO.mean.toFixed(3)} moved ${(100 * dO.moved).toFixed(2)} % (settled after ${A.orbitShot.rounds}/${B.orbitShot.rounds} rounds; logged, not gated)`);
    const dS = diffSplit(A.orbit, B.orbit);
    console.log(`MEASURE orbit_moved_split space ${(100 * dS.space).toFixed(2)} % lit ${(100 * dS.lit).toFixed(2)} %`);
    expect(A.orbitShot.last, 'the orbit frame settled').not.toBeNull();
    expect(B.orbitShot.last, 'the control orbit frame settled').not.toBeNull();
    expect(dN.mean, 'the Map camera shows the imagery as before').toBeLessThan(3);
    // THE ORBIT FRAME IS JUDGED INSIDE ONE PAGE (2026-12-23). The old gate
    // compared the two page loads A and B (< 1 % of pixels moved) and failed
    // 4–16 % with the inside path off on BOTH sides. MEASURED: two loads of
    // the SAME url a minute apart, settled, differ by 7.9 % on the lit globe
    // and A vs ?sky=0 by 0.7 % — the page draws something that follows the
    // wall clock between loads (~10 min apart here), so a cross-load frame
    // comparison measures time, not the sky. It is logged above. Here the
    // settled frame at 400 km must match itself a few frames later, and
    // forcing the inside weight to 1 at the same pose must change it — the
    // negative control the cross-load gate never had.
    const dRep = diff(A.orbit, A.orbit2), dF = diff(A.orbit, A.orbitForced);
    console.log(`MEASURE orbit_repeat moved ${(100 * dRep.moved).toFixed(2)} % · forced inside path moved ${(100 * dF.moved).toFixed(2)} % (weight ${A.forcedState?.weight})`);
    expect(dRep.moved, 'from 400 km the frame is stable (no inside path at work)').toBeLessThan(0.01);
    expect(A.forcedState?.weight, 'control: the force hook reached the pass').toBe(1);
    expect(dF.moved, 'control: a leaking inside path WOULD be seen').toBeGreaterThan(Math.max(0.05, 5 * dRep.moved));
    expect(A.orbitState.weight, 'from 400 km the inside path has no weight').toBe(0);
    expect(A.orbitState.inside, '… and the ground shader runs the orbit rule').toBe(0);
    console.log(`MEASURE frame_ms inside ${A.ms.toFixed(0)} control ${B.ms.toFixed(0)}`);
});

// Where the moved pixels are: space (both frames dark) or the lit globe.
function diffSplit(a, b) {
    let space = 0, lit = 0;
    for (let i = 0; i < a.data.length; i += 4) {
        let m = 0, la = 0, lb = 0;
        for (let c = 0; c < 3; c++) { m = Math.max(m, Math.abs(a.data[i + c] - b.data[i + c])); la = Math.max(la, a.data[i + c]); lb = Math.max(lb, b.data[i + c]); }
        if (m > 2) { if (Math.max(la, lb) < 40) space++; else lit++; }
    }
    const n = a.data.length / 4;
    return { space: space / n, lit: lit / n };
}
function diff(a, b) {
    let s = 0, mx = 0, n = 0, moved = 0;
    for (let i = 0; i < a.data.length; i += 4) {
        let m = 0;
        for (let c = 0; c < 3; c++) { const d = Math.abs(a.data[i + c] - b.data[i + c]); s += d; m = Math.max(m, d); n++; }
        mx = Math.max(mx, m); if (m > 2) moved++;
    }
    return { mean: s / n, max: mx, moved: moved / (a.data.length / 4) };
}
