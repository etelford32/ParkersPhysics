/**
 * chicxulub.html — the opening (js/chicxulub/opening.js) and the tsunami round the crater (sea-wave.js, stage-wave.js) as the
 * browser draws them: pixels, not only numbers, each with a control. The kernels' own gate is tests/chicxulub-wave.mjs.
 */
import { test, expect } from '@playwright/test';
const NOISE = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i;
async function boot(page) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text()); });
    await page.goto('/chicxulub.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__chicxulub?.stageReady, null, { timeout: 90_000 });
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) test.skip(true, 'no WebGL here');
    await page.waitForFunction(() => window.__chicxulub.landState === 'loaded', null, { timeout: 60_000 });
    // brightness (0–255) of the picture the stage draws now, read in the task that drew it
    await page.evaluate(() => { window.__pic = () => { const cv = document.getElementById('chx-stage'), w = cv.clientWidth, h = cv.clientHeight, o = document.createElement('canvas'); o.width = w; o.height = h; const g = o.getContext('2d', { willReadFrequently: true }); window.__chicxulub.stage.renderNow(); g.drawImage(cv, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; return { w, h, at: (x, y) => { const i = 4 * (Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))); return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; } }; }; });
    return errors;
}

for (const [name, view] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) test(`the opening on a ${name}: the asteroid itself is in the first picture, clear of what lies over it, and stays in it as it falls`, async ({ page }) => {
    test.setTimeout(150_000); await page.setViewportSize(view);
    const errors = await boot(page);
    const r = await page.evaluate(() => {
        const c = window.__chicxulub, st = c.stage, cv = document.getElementById('chx-stage'), out = { W: cv.clientWidth, H: cv.clientHeight };
        const p = st.probe(), pic = window.__pic(), k = p.rockPx; let lit = 0, n = 0, sky = [], stars = 0;
        for (let y = -k.r; y <= k.r; y += 2) for (let x = -k.r; x <= k.r; x += 2) if (Math.hypot(x, y) < 0.8 * k.r) { n++; if (pic.at(k.x + x, k.y + y) > 30) lit++; }
        for (let y = 2; y < 0.5 * pic.h; y++) for (let x = 2; x < pic.w - 2; x++) if (Math.hypot(x - k.x, y - k.y) > 1.3 * k.r) { const v = pic.at(x, y); sky.push(v); if (v > 60) stars++; }
        sky.sort((a, b) => a - b);
        const q = cv.getBoundingClientRect(), g = document.getElementById('chx-overview').getBoundingClientRect();
        Object.assign(out, { k, lit: lit / n, sky: sky[sky.length >> 1], stars, scale: p.scaleShown, inset: { l: g.left - q.left, r: g.right - q.left, t: g.top - q.top, b: g.bottom - q.top } });
        out.fall = [-15, -10, -5, -1].map((t) => { c.setStageTime(t); return st.probe().rockPx; });
        st.fly('size', { instant: true }); out.scaleSize = st.probe().scaleShown;
        c.setStageTime(-20); st.pose([300, 85, 300], [45, 75, -45]); out.old = st.probe().rockPx;                     // control: the fixed view the page opened on until 2026-12-29
        return out;
    });
    const inside = (k) => k.x - k.r > 0 && k.x + k.r < r.W && k.y - k.r > 0 && k.y + k.r < r.H;
    expect(inside(r.k)).toBe(true); expect(2 * r.k.r).toBeGreaterThan(0.35 * Math.min(r.W, r.H)); expect(r.lit).toBeGreaterThan(0.6);
    expect(r.sky).toBeLessThan(25); expect(r.stars).toBeGreaterThan(12);                                                 // black sky with stars in it
    expect(inside(r.old)).toBe(false);
    for (const k of r.fall) expect(inside(k)).toBe(true);
    expect(r.scale).toBe(false); expect(r.scaleSize).toBe(true);                                                         // the size comparison is not mistaken for the asteroid
    const over = r.k.x + r.k.r > r.inset.l && r.k.x - r.k.r < r.inset.r && r.k.y - r.k.r < r.inset.b && r.k.y + r.k.r > r.inset.t; expect(over).toBe(false);
    expect(errors).toEqual([]);
});

test('the camera falls with the asteroid only while it is asked to: a drag hands it over; less motion gives stills', async ({ page, browser }) => {
    test.setTimeout(150_000);
    const errors = await boot(page), cam = () => page.evaluate(() => window.__chicxulub.stage.probe().camera), far = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
    const at = async (t) => { await page.evaluate((x) => window.__chicxulub.setStageTime(x), t); return cam(); };
    const a = await at(-18), b = await at(-12); expect(far(a, b)).toBeGreaterThan(60);
    const bb = await page.locator('#chx-stage').boundingBox(); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 3); await page.mouse.down(); await page.mouse.move(bb.x + bb.width / 2 + 30, bb.y + bb.height / 3 + 6, { steps: 3 }); await page.mouse.up();
    expect(await page.evaluate(() => window.__chicxulub.state.W.follow)).toBe(false);
    // (the turn the drag began runs out a little with every frame drawn, and a busy machine draws few: wait until it has)
    await page.waitForFunction(() => { const p = window.__chicxulub.stage.probe().camera, q = window.__still; window.__still = p; return !!q && Math.hypot(...p.map((x, i) => x - q[i])) < 0.01; }, null, { polling: 400, timeout: 60_000 });
    const c = await at(-12), d = await at(-3); expect(far(c, d)).toBeLessThan(3);        // the clock moved nine seconds, the reader's camera did not
    expect(errors).toEqual([]);
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 900, height: 700 } }), calm = await ctx.newPage(); await boot(calm);
    const still = await calm.evaluate(() => { const k = window.__chicxulub; return [-20, -12, -3].map((t) => { k.setStageTime(t); const p = k.stage.probe(); return { cam: p.camera, px: p.rockPx }; }); });
    expect(far(still[1].cam, still[2].cam)).toBe(0); expect(far(still[0].cam, still[1].cam)).toBeGreaterThan(50); for (const s of still) expect(s.px.y).toBeGreaterThan(0);
    await ctx.close();
});

test('the tsunami round the crater: a white front where the kernel has it, streaks of foam behind, dark sea ahead; the story goes to look at it', async ({ page }) => {
    test.setTimeout(150_000); const errors = await boot(page);
    await page.evaluate(() => window.__chicxulub.setStageTime(900));
    expect(await page.evaluate(() => window.__chicxulub.state.W.view)).toBe('region');
    await expect(page.locator('#chx-stage-phase')).toContainText('The wave'); await expect(page.locator('#chx-stage-phase')).toContainText('km/h');
    const r = await page.evaluate(() => {
        const c = window.__chicxulub, st = c.stage, SW = c.SW, R = 6371; c.setFollow(false); st.fly('region', { instant: true });
        const look = () => {
            const pic = window.__pic(), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, front = [], ahead = [], tex = [];
            for (let b = 100; b <= 260; b += 2) {
                const km = SW.frontAt(900, b * Math.PI / 180).km, at = (r) => { const s = st.screenAt(r / R * 180 / Math.PI, b, 1); return s.x > 4 && s.y > 4 && s.x < pic.w - 4 && s.y < pic.h - 4 ? pic.at(s.x, s.y) : null; };
                const f = Math.max(...[-6, -4, -2, 0, 2].map((d) => at(km + d) ?? 0)), a = at(km + 25); if (f && a !== null) { front.push(f); ahead.push(a); }
                for (const d of [40, 55, 70]) { const v = at(km - d), w = b < 260 ? at(km - d - 4) : null; if (v !== null && w !== null) tex.push(Math.abs(v - w)); }
            }
            return { n: front.length, front: mean(front), ahead: mean(ahead), tex: mean(tex) };
        };
        const on = look(); st.setWave(false); const off = look(); st.setWave(true); return { on, off };
    });
    console.log(`front ${r.on.front.toFixed(0)} against ${r.on.ahead.toFixed(0)} ahead of it; without the wave ${r.off.front.toFixed(0)} and ${r.off.ahead.toFixed(0)}; streaks ${r.on.tex.toFixed(1)} against ${r.off.tex.toFixed(1)}`);
    expect(r.on.n).toBeGreaterThan(40); expect(r.on.front).toBeGreaterThan(1.5 * r.on.ahead); expect(r.off.front).toBeLessThan(1.25 * r.off.ahead); expect(r.on.tex).toBeGreaterThan(2 * r.off.tex);
    expect(errors).toEqual([]);
});

test('from the sea: 300 m over the water, and the view rises with the wave; no camera is left under it', async ({ page }) => {
    test.setTimeout(150_000); const errors = await boot(page);
    const r = await page.evaluate(() => {
        const c = window.__chicxulub, st = c.stage; c.setFollow(false); c.setStageTime(-5); st.fly('sea', { instant: true });
        const up = [-5, 300, 900, 1000, 1030, 1060].map((t) => { c.setStageTime(t); const p = st.probe(); return { t, over: p.overWaterKm, y: p.camera[1] }; });
        // the front towers: its crest stands above the horizon a minute before it arrives; and a camera left at the old height by hand is lifted clear
        c.setStageTime(900); st.fly('sea', { instant: true }); const p = st.probe().camera; st.fly('crater', { instant: true }); st.pose(p, [p[0] * 0.8, p[1] - 0.6, p[2] * 0.8]); c.setStageTime(1060); const left = st.probe().overWaterKm;
        return { up, left };
    });
    for (const u of r.up) expect(u.over).toBeCloseTo(0.3, 3);
    expect(r.up[5].y - r.up[2].y).toBeGreaterThan(0.6); expect(r.left).toBeGreaterThan(0.1); expect(r.left).toBeLessThan(0.4);
    expect(errors).toEqual([]);
});
