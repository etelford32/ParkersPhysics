// @ts-check
/**
 * sagittarius.html in a browser: the picture on screen IS the kernel's, the stars
 * are where the orbits put them, the page says what is real and what is simulated,
 * and the controls work. Hermetic: everything it needs is on the dev server.
 *   npx playwright test tests/sagittarius.spec.js --workers=2 --trace off
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'parallel' });
test.setTimeout(150_000);

async function boot(page, query = 'view=ring', o = {}) {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|supabase|GL Driver/i.test(m.text())) errors.push(m.text()); });
    await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.pp-consent-banner{display:none!important}'; document.head.append(s); }); });
    if (o.init) await page.addInitScript(o.init);
    await page.goto(`/sagittarius.html?${query}`); await page.waitForFunction(() => window.__sgra?.S.stage === 'fine' && !window.__sgra.S.fly, null, { timeout: 90_000 }); await page.evaluate(() => { window.__hole.H.playing = false; document.querySelector('.sg-top').scrollIntoView(); }); return errors; // the star scene is the page's second picture
}
const PAUSE = Date.UTC(2026, 11, 29, 12, 0, 0);

test('the shader draws exactly the light the kernel calculates, gas pattern included', async ({ page }) => {
    const errors = await boot(page); await page.evaluate((t) => { window.__sgra.seek(t); }, PAUSE);
    const r = await page.evaluate(async () => {
        const L = await import('/js/sgra/lens-map.js'), V = await import('/js/sgra/variability.js'), F = await import('/js/sgra/flow.js'), { SPIN_PA } = await import('/js/sgra/model.js'), g = window.__sgra, map = g.stage.map, { nRow, nPsi, yc, smax } = map.spec;
        g.field.at(g.nowMs() / 1000 / F.TG_S); g.stage.setField(g.field);
        const pts = [], want = [], still = []; for (let k = 0; k < 60; k++) { const j = Math.floor(nRow * (0.12 + 0.6 * ((k * 0.618) % 1))), c = Math.floor(nPsi * ((k * 0.381) % 1)), psi = (c + 0.5) / nPsi * 2 * Math.PI, rho = L.edgeAt(map.edge.r, psi) * (1 + L.rowToS((j + 0.5) / nRow, yc, smax)), al = map.edge.cx + rho * Math.cos(psi), be = map.edge.cy + rho * Math.sin(psi), p = SPIN_PA * Math.PI / 180; pts.push([(al * Math.cos(p) - be * Math.sin(p)) * F.RG_MUAS, (al * Math.sin(p) + be * Math.cos(p)) * F.RG_MUAS]); want.push(L.sumSlots(map, j, c, (lr, ph, z) => g.field.glow(lr, ph, z)) / map.peak); still.push(L.sumSlots(map, j, c) / map.peak); }
        const v = { pa: SPIN_PA, sigma: V.FIELD.sigma, gain: 1, spot: null }, got = g.stage.probe(pts, v), flat = g.stage.probe(pts, { ...v, sigma: 0 }), mirror = g.stage.probe(pts.map(([x, y]) => [-x, y]), v);
        const rms = (a, b) => Math.sqrt(a.reduce((s, q, i) => s + (q - b[i]) ** 2, 0) / a.length); return { size: rms(want, want.map(() => 0)), moving: rms(got, want), still: rms(flat, still), mirror: rms(mirror, want), noPattern: rms(flat, want) };
    });
    console.log(`MEASURE shader against kernel: moving ${(100 * r.moving / r.size).toFixed(1)} %, still ${(100 * r.still / r.size).toFixed(1)} %; controls mirrored ${(100 * r.mirror / r.size).toFixed(1)} %, pattern left out ${(100 * r.noPattern / r.size).toFixed(1)} %`);
    expect(r.moving).toBeLessThan(0.02 * r.size); expect(r.still).toBeLessThan(0.02 * r.size);
    // controls: the sky mirrored east for west, and the gas pattern left out
    expect(r.mirror).toBeGreaterThan(5 * r.moving); expect(r.noPattern).toBeGreaterThan(5 * r.moving); expect(errors).toEqual([]);
});

test('stars are drawn where the published orbits put them, east to the left', async ({ page }) => {
    const errors = await boot(page, 'view=near'); await page.evaluate((t) => window.__sgra.seek(t), PAUSE); await page.waitForTimeout(700);
    const r = await page.evaluate(async () => { const O = await import('/js/sgra/orbits.js'), g = window.__sgra, [W, H] = g.stage.size, t = O.yearOfMs(g.nowMs()); g.draw(); return g.over.hit.map((h) => { const p = O.skyAt(g.stars.find((s) => s.name === h.name), t); return { n: h.name, dx: h.x - (W / 2 - p.dRA * 1000 * H / g.S.span), dy: h.y - (H / 2 - p.dDec * 1000 * H / g.S.span), east: p.dRA }; }); });
    expect(r.length).toBeGreaterThan(4); for (const q of r) expect(Math.hypot(q.dx, q.dy), q.n).toBeLessThan(0.5); expect(Math.max(...r.map((q) => Math.abs(q.east)))).toBeGreaterThan(20);
    // S2 passed the hole on 19 May 2018, 14 mas from it
    await page.evaluate(() => window.__sgra.seek(Date.UTC(2018, 4, 19, 12))); await page.waitForTimeout(1300); await expect(page.locator('#sg-star')).toContainText('S2'); await expect(page.locator('#sg-star')).toContainText(/7,[67]\d\d km\/s/); expect(errors).toEqual([]);
});

test('it never calls the gas live, and says when the average is drawn', async ({ page }) => {
    const errors = await boot(page); const chip = page.locator('#sg-chip'); await expect(chip).toContainText('Simulated gas'); await expect(chip).toContainText('not an observation');
    await page.locator('[data-rate="31557600"]').click(); await expect(chip).toContainText('on average'); await expect.poll(() => page.evaluate(() => window.__sgra.S.sigma), { timeout: 20_000 }).toBe(0);
    await page.locator('#sg-now').click(); await expect(page.locator('#sg-state')).toHaveText('Now'); await page.locator('#sg-gas').uncheck(); await expect(chip).toContainText('on average'); await page.locator('#sg-gas').check();
    await page.locator('#sg-flare').click(); await expect(chip).toContainText('Simulated flare', { timeout: 30_000 }); const text = await page.locator('main').innerText(); expect(text).toContain('Not measured'); expect(text).not.toMatch(/live (view|image|feed|black hole|gas)|real[- ]time/i); expect(errors).toEqual([]);
});

test('telescope view is blurred, wavelength and spin retrace the picture, tilt rescored', async ({ page }) => {
    const errors = await boot(page); await page.evaluate((t) => window.__sgra.seek(t), PAUSE);
    const dark = () => page.evaluate(() => { const g = window.__sgra, c = document.getElementById('sg-gl'); g.draw(); const gl = c.getContext('webgl2'), px = new Uint8Array(4 * 9), at = (x, y) => { gl.readPixels(Math.round(c.width / 2 + x * c.height / g.S.span), Math.round(c.height / 2 + y * c.height / g.S.span), 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, px); return px[0] + px[1] + px[2]; }; let ring = 0; for (let k = 0; k < 24; k++) ring += at(26 * Math.cos(k * Math.PI / 12), 26 * Math.sin(k * Math.PI / 12)) / 24; const e = g.stage.map.edge; return { hole: at(-2, -4), ring, cx: e.cx }; });
    const sharp = await dark(); expect(sharp.hole).toBeLessThan(0.12 * sharp.ring); await page.locator('[data-tel="1"]').click(); const soft = await dark(); expect(soft.hole).toBeGreaterThan(sharp.hole + 60); expect(soft.hole).toBeLessThan(0.75 * soft.ring);
    await page.locator('[data-tel="0"]').click(); await page.locator('[data-spin="0"]').click(); await page.waitForFunction(() => window.__sgra.stage.map.opt.a === 0 && window.__sgra.S.stage === 'fine', null, { timeout: 60_000 }); expect(Math.abs((await dark()).cx)).toBeLessThan(0.01); await page.locator('[data-freq="mm3"]').click(); await page.waitForFunction(() => window.__sgra.stage.map.spec.smax > 10, null, { timeout: 60_000 });
    await expect(page.locator('[data-row="ringD"] .sg-mark')).not.toHaveText('✕'); await page.locator('#sg-inc').fill('95'); await expect(page.locator('#sg-score-note')).toContainText('from 95°', { timeout: 40_000 }); expect(await page.locator('#sg-score .sg-mark[data-v^=outside]').count()).toBeGreaterThan(0); await page.locator('#sg-inc-reset').click(); await expect(page.locator('#sg-score-note')).toHaveText(''); expect(errors).toEqual([]);
});

test('from any side the 3D view draws the light the kernel calculates', async ({ page }) => {
    const errors = await boot(page); const r = await page.evaluate(async (ms) => {
        const g = window.__sgra; g.S.hold = true; const [F, V, C, M] = await Promise.all(['flow', 'variability', 'camera', 'model'].map((n) => import(`/js/sgra/${n}.js`))), f = g.fit(), opt = { a: f.a, inc: M.INC, mix: f.mix }, G = g.field, flare = { r: 8.9, phase: 1, rate: 0, w: 1 }; G.at(ms / 1000 / F.TG_S); g.stage.setField(G);
        const rate = F.gasFlow(f.a, f.mix).rate, gain = (r, c, p, d) => G.glow(Math.log(r), p + rate(r) * d, F.heights(f.m.H, c)), curtain = (r, c, p, d) => G.glow(Math.log(r), p + rate(r) * d, 0), tr = F.makeTracer({ ...opt, fine: 2 }), P = []; for (let k = 0; k < 70; k++) { const w = 1 + 20 * ((k * 0.618) % 1), a = k * 2.399; P.push([w * Math.cos(a), w * Math.sin(a)]); }
        const rms = (a, b) => Math.sqrt(a.reduce((s, q, i) => s + (q - b[i]) ** 2, 0) / a.length), out = {};
        for (const [name, q, span] of [['Earth', C.HOME, 135], ['side', C.lookFrom(88, 0, M.INC, M.SPIN_PA), 135], ['above', C.lookFrom(40, 200, M.INC, M.SPIN_PA), 110], ['close', C.lookFrom(105, 70, M.INC, M.SPIN_PA), 80]]) {
            const u = C.nearness(q, span) * F.RG_MUAS, X = C.cameraIn(q, M.INC, M.SPIN_PA), go = (h) => P.map(([x, y]) => { const p = [0, 1, 2].map((k) => x * X[0][k] + y * X[1][k]), w = Math.sqrt(1 + (x * x + y * y) * u * u), d = [0, 1, 2].map((k) => (u * p[k] - X[2][k]) / w), l = Math.min(w / Math.max(u, 1e-7), 1000); return F.rayIntensity(tr.from(p.map((v, k) => v - d[k] * l), d, -l + (x * x + y * y) * u / (1 + w)), f.m, M.NU.mm, h) / g.S.peak; });
            const v = { sigma: V.FIELD.sigma, gain: 1, spot: null, cam: { axes: X, u } }, want = go(gain), size = rms(want, want.map(() => 0)), got = g.stage.probe3(P, { ...v, best: true }), rel = (a) => 100 * rms(a, want) / size; out[name] = { fine: rel(got), quick: rel(g.stage.probe3(P, v)), curtain: rel(go(curtain)), mirror: rel(g.stage.probe3(P.map(([x, y]) => [-x, y]), v)) };
            if (name === 'Earth') { const s = P.map(([x, y]) => [x * F.RG_MUAS, y * F.RG_MUAS]), m = g.stage.probe(s, { ...v, pa: M.SPIN_PA }); out.map = rel(m); out.flare = g.stage.probe3([[0, 0]], { ...v, gain: 0, spot: flare })[0]; }
        } return out;
    }, PAUSE);
    for (const k of ['Earth', 'side', 'above', 'close']) { console.log(`MEASURE 3D view against kernel, ${k}: ${r[k].fine.toFixed(2)} % (quick setting ${r[k].quick.toFixed(2)} %); controls: gas without height ${r[k].curtain.toFixed(0)} %, mirrored ${r[k].mirror.toFixed(0)} %`); expect(r[k].fine).toBeLessThan(1.5); expect(r[k].quick).toBeLessThan(3.5); expect(r[k].mirror).toBeGreaterThan(15); if (k !== 'Earth') expect(r[k].curtain).toBeGreaterThan(4); }
    console.log(`MEASURE the quick map from Earth against kernel: ${r.map.toFixed(2)} %`); expect(r.map).toBeLessThan(6); expect(errors).toEqual([]);
});

test('zoom, wheel, drag in 3D at every scale, viewpoints, circling and the way home', async ({ page }) => {
    const errors = await boot(page, 'view=stars'); const S = (k) => page.evaluate((k) => window.__sgra.S[k], k), span = () => S('span'), off = () => page.evaluate(async () => (await import('/js/sgra/camera.js')).offEarth(window.__sgra.S.q) * 180 / Math.PI), box = await page.locator('#sg-over').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height * 0.6, chip = page.locator('#sg-chip');
    const pull = async () => { await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 90, cy + 30, { steps: 5 }); await page.mouse.up(); };
    const s0 = await span(); await page.mouse.move(cx, cy); await page.mouse.wheel(0, -200); await page.waitForTimeout(300); expect(await span()).toBe(s0); // not until it has been pressed
    await page.evaluate(() => document.querySelector('.sg-top').scrollIntoView()); await pull(); await expect.poll(off).toBeGreaterThan(20); await expect(chip).toContainText('seen from the side'); await page.mouse.wheel(0, -200); await expect.poll(span).toBeLessThan(s0 * 0.9);
    // home, then in to the hole and turn it too
    await page.locator('[data-look="earth"]').click(); await expect.poll(off, { timeout: 20_000 }).toBe(0); await expect(page.locator('[data-look="earth"]')).toHaveAttribute('aria-pressed', 'true'); await page.locator('[data-view="ring"]').click(); await expect.poll(span, { timeout: 25_000 }).toBeLessThan(140); await expect(page.locator('[data-view="ring"]')).toHaveAttribute('aria-pressed', 'true'); await expect(chip).toContainText('not an observation');
    await pull(); await expect.poll(off).toBeGreaterThan(20); await expect(chip).toContainText('no telescope can see'); await expect.poll(() => page.evaluate(() => window.__sgra.stage.free), { timeout: 30_000 }).toBe(true);
    await page.locator('[data-look="side"]').click(); const tilt = () => page.evaluate(async () => (await import('/js/sgra/camera.js')).tiltOf(window.__sgra.S.q, window.__sgra.S.inc, (await import('/js/sgra/model.js')).SPIN_PA)); await expect.poll(async () => Math.round(await tilt()), { timeout: 30_000 }).toBe(88);
    await page.locator('#sg-circle').click(); await expect(page.locator('#sg-circle')).toHaveAttribute('aria-pressed', 'true'); const q0 = await S('q'); await expect.poll(async () => (await S('q')).some((v, k) => Math.abs(v - q0[k]) > 0.02), { timeout: 30_000 }).toBe(true); expect(Math.abs(await tilt() - 88)).toBeLessThan(0.01); // going round keeps the tilt
    await page.locator('#sg-circle').click(); await page.locator('#sg-over').focus(); const q1 = await S('q'); await page.keyboard.press('ArrowUp'); await expect.poll(async () => (await S('q')).some((v, k) => Math.abs(v - q1[k]) > 0.02)).toBe(true); await page.keyboard.press('Home'); await expect.poll(off, { timeout: 30_000 }).toBe(0); expect(errors).toEqual([]);
});

test('films: five of them, nothing downloaded until played', async ({ page, request }) => {
    const got = []; page.on('request', (q) => { if (/\.mp4/.test(q.url())) got.push(q.url()); }); const errors = await boot(page); await page.locator('#sg-films').scrollIntoViewIfNeeded(); await expect(page.locator('#sg-films video')).toHaveCount(5); await page.waitForTimeout(500); expect(got).toEqual([]);
    for (const v of await page.locator('#sg-films video').all()) { const src = await v.locator('source').getAttribute('src'), r = await request.get(`/${src}`), b = await r.body(); expect(r.status(), src).toBe(200); expect(b.subarray(4, 8).toString()).toBe('ftyp'); expect(b.length).toBeGreaterThan(3e5); expect((await request.get(`/${await v.getAttribute('poster')}`)).status()).toBe(200); }
    await expect(page.locator('#sg-films')).toContainText('Simulated gas'); expect(errors).toEqual([]);
});

test('charts, tables and the sky panel fill in; a dead data file says so', async ({ page, browser }) => {
    const errors = await boot(page, 'view=ring', { init: () => localStorage.setItem('ppx_user_location', JSON.stringify({ lat: -23.03, lon: -67.75, city: 'San Pedro' })) }); await expect(page.locator('#sg-eht circle').first()).toBeAttached(); expect(await page.locator('#sg-eht circle').count()).toBeGreaterThan(400); await expect(page.locator('#sg-curves path')).toHaveCount(2, { timeout: 40_000 }); await expect(page.locator('#sg-stars tr')).toHaveCount(40); await expect(page.locator('#sg-sky')).toContainText('San Pedro'); await expect(page.locator('#sg-sites li')).toHaveCount(6); await expect(page.locator('#sg-ehtscore tr')).toHaveCount(6);
    // ALMA and the visitor stand in the same place here, so both must agree on up or down
    const alma = await page.locator('#sg-sites li').first().innerText(), sky = await page.locator('#sg-sky').innerText(); if (/below/.test(alma)) expect(sky).toContain('below the horizon'); else expect(sky).toContain(`${alma.match(/(\d+)° up/)[1]}° up`); expect(errors).toEqual([]);
    const p2 = await browser.newPage(); await p2.route('**/eht-2017.json', (r) => r.fulfill({ status: 503, body: '' })); await p2.goto('/sagittarius.html?view=ring'); await expect(p2.locator('#sg-eht')).toContainText('did not load', { timeout: 30_000 }); await expect(p2.locator('#sg-stars tr')).toHaveCount(40); await p2.close();
});

test('phone: nothing overflows sideways and the picture is drawn', async ({ browser }) => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), page = await c.newPage(), errors = await boot(page); const r = await page.evaluate(() => { const w = document.documentElement.clientWidth; return { w, over: [...document.querySelectorAll('main *')].filter((e) => !e.closest('.sg-scroll') && !e.closest('svg') && e.getBoundingClientRect().right > w + 1).map((e) => e.className || e.id || e.tagName).slice(0, 5), gl: document.getElementById('sg-gl').getBoundingClientRect().height }; }); expect(r.over).toEqual([]); expect(r.gl).toBeGreaterThan(300); expect(errors).toEqual([]); await c.close();
});

test('the wind gas on screen is the light the kernel adds up, from any side and between dates', async ({ page }) => {
    const errors = await boot(page, 'view=stars'); await page.waitForFunction(() => window.__sgra.stage.gasShown, null, { timeout: 60_000 }); await page.evaluate((t) => { window.__sgra.seek(t); }, PAUSE);
    const r = await page.evaluate(async () => {
        const C = await import('/js/sgra/camera.js'), W = await import('/js/sgra/wind-gas.js'), O = await import('/js/sgra/orbits.js'), g = window.__sgra, G = g.gas3, ix = G.index, year = O.yearOfMs(g.nowMs()); g.S.hold = true;
        const PCM = g.S.view.cosmos.half[1] / (g.S.span / 2), pts = []; for (let k = 0; k < 26; k++) { const b = ix.rIn * 2.2 * 60 ** (k / 25), a = k * 2.4; pts.push([b * Math.cos(a), b * Math.sin(a)]); }
        const out = {}, rel = (a, b) => { const q = a.map((v, i) => Math.abs(Math.log(Math.max(...v) / Math.max(...b[i])))).sort((x, y) => x - y); return [q[q.length >> 1], q[Math.floor(q.length * 0.9)]]; }, hue = (a, b) => Math.max(...a.map((v, i) => { const s = (u) => u.map((c) => c / (u[0] + u[1] + u[2])), p = s(v), q = s(b[i]); return Math.max(...p.map((c, j) => Math.abs(c - q[j]))); }));
        for (const [name, q] of [['earth', C.HOME], ['side', C.unit(C.mul(C.about([1, 0, 0], 0.5), C.about([0, 1, 0], 1.4)))], ['a hair off Earth', C.about([0, 1, 0], 0.0004)], ['a little off Earth', C.about([0, 1, 0], 0.01)], ['three degrees off', C.about([0, 1, 0], 0.052)]]) { // the last three: the eye is still so far away that positions counted from it lose the gas (it blinked out until 2026-12-30)
            g.S.q = q; const v = g.view(g.nowMs()).cosmos, eye = v.u > 0 ? v.axes[2].map((c) => c / v.u) : null, ray = ([x, y], m = 1) => { const p = [0, 1, 2].map((k) => m * x * v.axes[0][k] + y * v.axes[1][k]), from = eye || p.map((c, k) => c + v.axes[2][k] * ix.half * 2), d = eye ? p.map((c, k) => c - eye[k]) : v.axes[2].map((c) => -c), n = Math.hypot(...d); return W.lookThrough(ix, G.get, from, d.map((c) => c / n), year, 0.4); };
            const got = g.stage.cosmos.probe({ ...v, pix: 1e-6 }, pts), want = pts.map((p) => ray(p)); out[name] = { u: v.u, miss: rel(got, want), hue: hue(got, want), mirror: rel(got, pts.map((p) => ray(p, -1))) };
        } void PCM; return out;
    });
    for (const [k, q] of Object.entries(r)) { console.log(`MEASURE wind gas, ${k}: middle miss ${(100 * q.miss[0]).toFixed(1)} %, nine in ten under ${(100 * q.miss[1]).toFixed(1)} %, colour ${q.hue.toFixed(3)}; control mirrored ${(100 * q.mirror[0]).toFixed(0)} %`); expect(q.miss[0]).toBeLessThan(0.02); expect(q.miss[1]).toBeLessThan(0.06); expect(q.hue).toBeLessThan(0.05); expect(q.mirror[0]).toBeGreaterThan(6 * q.miss[0]); }
    expect(r.earth.u).toBe(0); expect(r.side.u).toBeGreaterThan(0); expect(r['a hair off Earth'].u).toBeGreaterThan(0); expect(errors).toEqual([]);
});

test('each star shines where it is and in its own colour, with the hole among them', async ({ page }) => {
    const errors = await boot(page, 'view=stars'); await page.evaluate((t) => { const g = window.__sgra; g.S.wind = false; g.S.shells = false; g.S.orbits = false; g.S.guides = false; g.S.sel = 'S66'; g.seek(t); }, PAUSE);
    const r = await page.evaluate(async () => {
        const g = window.__sgra, cv = document.getElementById('sg-gl'), read = (list, m = 1) => { g.view(g.nowMs()); const gl = cv.getContext('webgl2'), k = cv.width / g.stage.size[0], b = new Uint8Array(4 * 25); return list.map(([x, y]) => { gl.readPixels(Math.round((m > 0 ? x : g.stage.size[0] - x) * k) - 2, Math.round(cv.height - y * k) - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, b); let s = [0, 0, 0]; for (let i = 0; i < 25; i++) for (let c = 0; c < 3; c++) s[c] += b[4 * i + c] / 25; return s; }); };
        g.S.hold = true; g.view(g.nowMs()); const at = Object.fromEntries(g.over.hit.map((h) => [h.name, [h.x, h.y]])), [W, H] = g.stage.size, names = Object.keys(at).filter((n) => at[n][0] > 20 && at[n][0] < W - 20 && at[n][1] > 20 && at[n][1] < H - 20), lit = read(names.map((n) => at[n])), not = read(names.map((n) => at[n]), -1), hole = read([[W / 2, H / 2]])[0]; return { names, lit, not, hole, S38: read([at.S38])[0] };
    });
    const lum = (c) => c[0] + c[1] + c[2]; expect(r.names.length).toBeGreaterThan(20); for (let i = 0; i < r.names.length; i++) expect(lum(r.lit[i]), r.names[i]).toBeGreaterThan(120); expect(r.not.filter((c) => lum(c) < 60).length).toBeGreaterThan(r.names.length * 0.6); // control: the mirrored places are mostly dark
    expect(r.S38[0]).toBeGreaterThan(r.S38[2] + 15); expect(r.hole[0]).toBeGreaterThan(r.hole[2] + 15); const hot = r.names.indexOf('S9'); expect(r.lit[hot][2]).toBeGreaterThan(r.lit[hot][0] + 15); // the giant and the hole orange, a 22,000 K star blue
    await expect(page.locator('#sg-star')).toContainText('It shines as brightly as'); await expect(page.locator('#sg-light tr')).toHaveCount(41); await expect(page.locator('#sg-gastable tr')).toHaveCount(4); expect(errors).toEqual([]);
});

test('the giant stars, the gas switch, and no gas at all when its files fail', async ({ page }) => {
    const errors = await boot(page, 'view=feeders'); await page.waitForFunction(() => window.__sgra.stage.gasShown, null, { timeout: 60_000 }); await expect(page.locator('#sg-chip')).toContainText('Simulated gas, drawn as X-rays');
    const light = () => page.evaluate(() => { const g = window.__sgra, cv = document.getElementById('sg-gl'), gl = cv.getContext('webgl2'); g.S.hold = true; g.view(g.nowMs()); const b = new Uint8Array(4 * cv.width * cv.height); gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, b); g.S.hold = false; let s = 0; for (let i = 0; i < b.length; i += 4) s += b[i] + b[i + 1] + b[i + 2]; return s / (b.length / 4); });
    const on = await light(); await page.locator('#sg-wind').uncheck(); const off = await light(); expect(on).toBeGreaterThan(off * 1.15); await expect(page.locator('#sg-chip')).toContainText('No gas drawn'); expect(errors).toEqual([]);
    const p2 = await page.context().newPage(); await p2.route('**/data/sgra/winds/**', (r) => r.fulfill({ status: 404, body: '' })); const e2 = await boot(p2, 'view=stars'); await expect(p2.locator('#sg-gasnote')).toContainText('did not load'); await expect(p2.locator('#sg-chip')).toContainText('No gas drawn'); expect(await p2.evaluate(() => window.__sgra.stage.gasShown)).toBe(false); expect(await p2.evaluate(() => window.__sgra.over.hit.length)).toBeGreaterThan(20); expect(e2).toEqual([]);
});

test('the lens shows the hole’s plasma beside the stars: its number is true and it turns with them', async ({ page }) => {
    const errors = await boot(page, 'view=stars'); await page.waitForFunction(() => window.__sgra.lens.M.run?.get(0) && window.__sgra.lens.seen.ready() && window.__sgra.stage.gasShown, null, { timeout: 90_000 });
    const box = page.locator('#sg-lens'); await expect(box).toBeVisible(); await expect(box).toContainText('Simulated plasma'); await expect(box).toContainText(/enlarged [\d,]+ times/); await expect(box).toContainText('3 min pass each second'); expect(await page.evaluate(() => window.__sgra.over.hit.length)).toBeGreaterThan(20);
    const r = await page.evaluate(async () => {
        const C = await import('/js/sgra/camera.js'), M = await import('/js/sgra/model.js'), g = window.__sgra, L = g.lens, N = 120; g.S.hold = true; g.S.frozen = true; L.seen.fine = 1; const out = document.createElement('canvas'); out.width = out.height = N; const c = out.getContext('2d', { willReadFrequently: true });
        const pic = async (q) => { g.S.q = q; g.draw(); if (!await L.still(100, g.lensView())) throw new Error('the lens was not drawn'); c.drawImage(document.querySelector('#sg-lens canvas'), 0, 0, N, N); const d = c.getImageData(0, 0, N, N).data; return Array.from({ length: N * N }, (_, i) => d[4 * i] + d[4 * i + 1] + d[4 * i + 2]); };
        const round = (f) => { let a = 0, b = 0, s = 0, A = 0, B = 0, n = 0; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (Math.hypot(x - 59.5, y - 59.5) < 57) { const [u, v] = f(x, y); a += u; b += v; n++; } a /= n; b /= n; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (Math.hypot(x - 59.5, y - 59.5) < 57) { const [u, v] = f(x, y); s += (u - a) * (v - b); A += (u - a) ** 2; B += (v - b) ** 2; } return s / Math.sqrt(A * B); };
        const home = await pic(C.HOME), times = +document.querySelector('[data-l="times"]').textContent.match(/enlarged ([\d,]+)/)[1].replace(/,/g, ''), { RG_MUAS } = await import('/js/sgra/flow.js');
        // places a known distance from the hole, found on the lens with the PRINTED number, against the light calculated for those places (by rank: the picture's brightness curve is display)
        const muas = Array.from({ length: 260 }, (_, k) => { const rr = 58 * Math.sqrt((k + 0.5) / 260), t = k * 2.39996; return [rr * Math.cos(t), rr * Math.sin(t)]; }), want = L.seen.probe({ run: L.M.run, t: 100, axes: g.lensView().axes, u: 0, peak: L.M.run.peak, nu: 230e9, best: true }, muas.map(([x, y]) => [x / RG_MUAS, y / RG_MUAS])).map((v) => v[0]);
        const rank = (v) => { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), R = []; o.forEach(([, i], k) => { R[i] = k; }); return R; }, agree = (num) => { const k = num * g.stage.size[1] / g.S.span / L.M.at.d * N, got = rank(muas.map(([x, y]) => { const a = Math.round(N / 2 - 0.5 + x * k), b = Math.round(N / 2 - 0.5 - y * k); return a < 0 || b < 0 || a >= N || b >= N ? -1 : home[b * N + a]; })), w = rank(want), m = (w.length - 1) / 2; let s = 0, q = 0; got.forEach((v, i) => { s += (v - m) * (w[i] - m); q += (v - m) ** 2; }); return s / q; };
        const side = C.lookFrom(80, 40, M.INC, M.SPIN_PA), a = await pic(side), b = await pic(C.mul(C.about([0, 0, 1], Math.PI), side)); g.S.hold = false; g.S.frozen = false;
        return { printed: agree(times), wide: agree(times * 1.2), narrow: agree(times / 1.2), mirror: agree(-times), over: round((x, y) => [a[y * N + x], b[(N - 1 - y) * N + N - 1 - x]]), same: round((x, y) => [a[y * N + x], b[y * N + x]]), home: round((x, y) => [a[y * N + x], home[y * N + x]]) };
    });
    console.log(`MEASURE lens: light at places found with the printed number, against the calculation: ${r.printed.toFixed(3)}; controls number 20 % too big ${r.wide.toFixed(3)}, too small ${r.narrow.toFixed(3)}, picture turned over ${r.mirror.toFixed(3)}. Stars rolled half round, the plasma rolls too: ${r.over.toFixed(3)}; controls not rolled ${r.same.toFixed(3)}, seen from Earth ${r.home.toFixed(3)}`);
    expect(r.printed).toBeGreaterThan(0.95); for (const c of [r.wide, r.narrow, r.mirror]) expect(1 - c).toBeGreaterThan(3 * (1 - r.printed)); expect(r.over).toBeGreaterThan(0.97); expect(r.same).toBeLessThan(0.7); expect(r.home).toBeLessThan(0.8);
    // its switch, its clock, and out of the way when the hole itself fills the view
    const t = () => page.evaluate(() => window.__sgra.lens.M.t), t0 = await t(); await expect.poll(t, { timeout: 30_000 }).not.toBe(t0); await page.locator('#sg-pause').click(); await expect(box).toContainText('paused'); const t1 = await t(); await page.waitForTimeout(700); expect(await t()).toBe(t1); await page.locator('#sg-now').click(); await expect(box).toContainText('3 min pass'); await page.locator('[data-rate="600"]').click(); await expect(box).toContainText('10 min pass');
    await page.locator('#sg-lens-on').uncheck(); await expect(box).toBeHidden(); await page.locator('#sg-lens-on').check(); await expect(box).toBeVisible(); await page.locator('[data-view="ring"]').click(); await expect(box).toBeHidden({ timeout: 30_000 }); expect(errors).toEqual([]);
});

test('from the first screen one press leads to stars, gas and lens together; a lens that does not load says so', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.pp-consent-banner{display:none!important}'; document.head.append(s); }));
    let block = false; await page.route('**/data/sgra/hole/still.*', (r) => (block ? r.fulfill({ status: 503, body: '' }) : r.continue())); await page.goto('/sagittarius.html'); await page.locator('#bh-top [data-pic="stars"]').click(); await page.waitForFunction(() => window.__sgra && !window.__sgra.S.fly && window.__sgra.stage.gasShown && window.__sgra.lens.M.run?.get(0), null, { timeout: 90_000 });
    const v = await page.evaluate(() => { const g = window.__sgra, r = document.querySelector('.sg-top').getBoundingClientRect(); return { span: g.S.span, names: g.over.hit.length, top: r.top - document.querySelector('nav').getBoundingClientRect().bottom, lens: !document.getElementById('sg-lens').hidden }; }); expect(v.span).toBeCloseTo(1.5e6, -3); expect(v.names).toBeGreaterThan(20); expect(v.lens).toBe(true); expect(Math.abs(v.top)).toBeLessThan(1.5); // in the same place, right under the menu
    // the clouds: local contrast makes the picture of the gas livelier, and leaves the light that is added up alone
    const c = await page.evaluate(() => {
        const g = window.__sgra, cv = document.getElementById('sg-gl'), keep = { shells: g.S.shells, sel: g.S.sel }; g.S.hold = true; g.S.shells = false; const probe = () => g.stage.cosmos.probe({ ...g.S.view.cosmos, pix: 1e-6 }, [[0.004, 0.002], [-0.01, 0.006]]).flat();
        const lively = (local) => { g.S.local = local; g.S.view = g.view(g.nowMs()); const gl = cv.getContext('webgl2'), W = cv.width, H = cv.height, b = new Uint8Array(4 * W * H); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, b); const L = [], n = 10; for (let y = 0; y + n <= H; y += n) for (let x = 0; x + n <= W; x += n) { const v = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = 4 * ((y + j) * W + x + i); v.push(b[k] + b[k + 1] + b[k + 2]); } L.push(v.sort((p, q) => p - q)[50]); } const C = Math.floor(W / n), R = L.length / C; let s2 = 0, N = 0; for (let y = 3; y < R - 3; y++) for (let x = 3; x < C - 3; x++) { let m = 0; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) m += L[(y + j) * C + x + i] / 49; s2 += Math.log((L[y * C + x] + 4) / (m + 4)) ** 2; N++; } return Math.sqrt(s2 / N); }; // middle brightness of small squares (stars and dithering drop out) against the squares around them
        const off = lively(0), p0 = probe(), on = lively(undefined), p1 = probe(); g.S.local = undefined; g.S.shells = keep.shells; g.S.hold = false; return { off, on, same: p0.every((x, i) => x === p1[i]) };
    }); console.log(`MEASURE clouds: patches differ from their surroundings by ${(100 * c.off).toFixed(1)} % without local contrast, ${(100 * c.on).toFixed(1)} % with it`); expect(c.on).toBeGreaterThan(1.3 * c.off); expect(c.same).toBe(true);
    block = true; await page.evaluate(() => { document.querySelector('[data-spin="0"]').click(); }); await expect(page.locator('#sg-lens')).toContainText('did not load', { timeout: 30_000 }); expect(await page.evaluate(() => window.__sgra.over.hit.length)).toBeGreaterThan(20); expect(errors).toEqual([]);
});
