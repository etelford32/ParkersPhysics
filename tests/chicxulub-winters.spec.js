/**
 * chicxulub.html — the dark years month by month, in three winters, and the climb out of them: after.js, seasons.js, later.js and
 * ascent.js hazeAt through the page. The numbers are gated in node (tests/chicxulub-seasons.mjs); this file reads the picture and the
 * controls, each reading beside one that must differ.
 */
import { test, expect } from '@playwright/test';
const EXTERNAL = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i, YEAR = 31557600;
test.describe.configure({ mode: 'parallel' });
async function boot(page, query = '') {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(m.text()); });
    await page.goto(`/chicxulub.html${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__chicxulub?.stageReady && window.__chicxulub.landState && window.__chicxulub.landState !== 'loading', null, { timeout: 120_000 });
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    return errors;
}
const standing = (page) => page.waitForFunction(() => window.__chicxulub.stand?.state.on && window.__chicxulub.stand.state.stripReady, null, { timeout: 120_000 });
/** Stand somewhere in the years after, the page's own loop stopped: the test draws. */
const still = (page, yr) => page.evaluate((t) => { window.requestAnimationFrame = () => 0; const c = window.__chicxulub; c.setPlaying(false); c.setStageTime(t); document.getElementById('chx-stand-card').hidden = true; }, yr * YEAR);
/** Draw from a height (m; 0 = the top) and read boxes of the picture (fractions of it). */
const from = (page, hM, boxes) => page.evaluate(async ([hM, boxes]) => {
    const C = window.__chicxulub, R = C.stand.rise, A = await import('/js/chicxulub/ascent.js'); R.goTo(hM ? A.uOf(hM, R.state.topKm) : 1, { instant: true }); C.stand.ground.renderNow();
    const img = new Image(); img.src = document.getElementById('chx-stage').toDataURL('image/png'); await img.decode(); const w = 240, h = Math.round(240 * img.height / img.width), o = new OffscreenCanvas(w, h), g = o.getContext('2d'); g.drawImage(img, 0, 0, w, h);
    return { boxes: boxes.map(([x0, y0, x1, y1]) => { const d = g.getImageData(Math.round(x0 * w), Math.round(y0 * h), Math.round((x1 - x0) * w), Math.round((y1 - y0) * h)).data, n = d.length / 4, l = []; let r = 0, b = 0; for (let i = 0; i < d.length; i += 4) { l.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]); r += d[i] / n; b += d[i + 2] / n; } const m = l.reduce((s, x) => s + x, 0) / n; return { lum: m, r, b, sd: Math.sqrt(l.reduce((s, x) => s + (x - m) ** 2, 0) / n) }; }),
        mark: R.state.mark, title: document.querySelector('#chx-stage-phase b').textContent, text: document.getElementById('chx-stage-phase').innerText, note: document.getElementById('chx-stage-note').textContent, kv: document.getElementById('chx-stage-kv').innerText, clear: C.stage.state.clear, haze: C.stage.climb.state.haze, years: C.stage.climb.state.years };
}, [hM, boxes]);

test('with the clock standing still the planet is in that month: white far to the south in January, less in July; in the story it is the year', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page);
    const out = await page.evaluate(async (YEAR) => {
        const c = window.__chicxulub, st = c.stage, Se = await import('/js/chicxulub/seasons.js'), PG = await import('/js/chicxulub/paleo-globe.js'), { PALEO_SITES, PALEO_BEARING_SHIFT_DEG } = await import('/js/chicxulub/paleo-sites.js');
        const dem = JSON.parse(await new Response((await fetch('/data/chicxulub/paleodem-66.json.gz')).body.pipeThrough(new DecompressionStream('gzip'))).text()), fr = PG.frameFor(dem, PALEO_SITES.chicxulub.today, PALEO_BEARING_SHIFT_DEG), f = PG.buildField(dem, fr);
        c.setFollow(false); st.setLabelsThrough(false);
        // the fourth year after the dust: the climate stands still by then, so only the time of year differs between the two dates
        const y = 3.5, D = c.AF.WINTERS.dust; document.querySelector('#chx-winter-far button[data-v=dust]').click(); const jan = Se.nextMonth(0.8, y), jul = Se.nextMonth(6.8, y), pts = [];
        const show = (yr, season) => { c.setStageTime(yr * YEAR); st.setClear(1); st.setSeason(season, { instant: true }); st.fly('years', { instant: true }); st.renderNow(); };
        show(jan, 1); for (let d = 8; d < 100; d += 3) for (let b = 0; b < 360; b += 6) { const p = st.screenAt(d, b), h = PG.fieldHeight(f, ...PG.toMap(fr, d, b)), la = PG.toMap(fr, d, b)[0]; if (p.facing && h > 60 && h < 900 && D.monthlyAt(la, true, jan) < -4 && D.monthlyAt(la, true, jul) > 4) pts.push([d, b]); }
        const gl = st.renderer.getContext(), dpr = st.renderer.getPixelRatio(), H = gl.drawingBufferHeight, px = new Uint8Array(36);
        const lum = () => { const v = []; for (const [d, b] of pts) { const p = st.screenAt(d, b); if (!p.facing) continue; gl.readPixels(Math.round(p.x * dpr) - 1, H - Math.round(p.y * dpr) - 2, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, px); let s = 0; for (let i = 0; i < 36; i += 4) s += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 9; v.push(s); } return v.sort((a, b) => a - b)[v.length >> 1]; };
        const J = lum(), sunJ = st.state.sun; show(jul, 1); const U = lum(), sunU = st.state.sun; show(jan, 0); const J0 = lum(), s0 = st.state.sun; show(jul, 0); const U0 = lum(), s1 = st.state.sun;
        // the page's own rule: a month while it stands still, none while it plays
        c.setPlaying(true); await new Promise((r) => setTimeout(r, 900)); const playing = st.state.season; c.setPlaying(false); for (let i = 0; i < 80 && st.state.season < 1; i++) await new Promise((r) => setTimeout(r, 200)); const stopped = st.state.season;
        return { n: pts.length, J, U, J0, U0, tilt: Math.hypot(...sunJ.map((x, i) => x - sunU[i])), flat: Math.hypot(...s0.map((x, i) => x - s1[i])), playing, stopped, clock: document.getElementById('chx-stage-clock').textContent, kv: document.getElementById('chx-stage-kv').innerText };
    }, YEAR);
    console.log(JSON.stringify(out));
    expect(out.n).toBeGreaterThan(10); expect(out.J).toBeGreaterThan(out.U + 18);                 // the same land: snow in January, none in July
    expect(Math.abs(out.J0 - out.U0)).toBeLessThan(0.3 * (out.J - out.U));                       // the control: without seasons the two dates look alike
    expect(out.tilt).toBeGreaterThan(0.5); expect(out.flat).toBeLessThan(1e-6); expect(out.playing).toBeLessThan(0.7); expect(out.stopped).toBeGreaterThan(0.9); expect(out.clock).toMatch(/ · [A-Z][a-z]+$/); expect(out.kv).toContain('Time of year');
    expect(errors).toEqual([]);
});

test('one choice of winter for the whole page: the planet, the strip, Step 4, the address and the ground', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page, '?winter=dust'); const state = () => page.evaluate(() => ({ w: window.__chicxulub.state.W.winter.key, stage: window.__chicxulub.stage.state.winter, far: document.querySelector('#chx-winter-far [aria-pressed=true]').dataset.v, near: document.querySelector('#chx-winter-near [aria-pressed=true]').dataset.v, card: document.querySelector('#chx-winters [aria-pressed=true]').dataset.v, url: location.search, dark: document.querySelector('#chx-climate').textContent, marks: window.__chicxulub.EVENTS.map((e) => e.id) }));
    const d = await state(); expect([d.w, d.stage, d.far, d.near, d.card]).toEqual(Array(5).fill('dust')); expect(d.dark).toContain('never less than 1.4 %');
    // the first day is the same in all three: nothing to choose there
    await page.evaluate(() => window.__chicxulub.setStageTime(3600)); await expect(page.locator('#chx-winter-far')).toBeHidden(); await page.evaluate((Y) => window.__chicxulub.setStageTime(1.2 * Y), YEAR); await expect(page.locator('#chx-winter-far')).toBeVisible();
    await page.click('#chx-winter-far button[data-v=soot]'); const s = await state(); expect([s.w, s.stage, s.near, s.card]).toEqual(Array(4).fill('soot')); expect(s.url).toBe(''); expect(s.dark).toContain('too dark for plants for 20 months');
    await page.evaluate(() => document.querySelector('#chx-winters button[data-v=sulfur]').click()); const u = await state(); expect([u.w, u.stage, u.far]).toEqual(Array(3).fill('sulfur')); expect(u.url).toContain('winter=sulfur'); expect(u.dark).toContain('never less than 23 %');
    // down there: the same moment and place, told three ways
    await page.click('#chx-stand'); await standing(page); await page.evaluate(() => { document.getElementById('chx-stand-mute').click(); window.__chicxulub.setPlaying(false); });
    const look = (v) => page.evaluate(([v, t]) => { const c = window.__chicxulub; document.querySelector(`#chx-winter-near button[data-v=${v}]`).click(); if (t) c.setStageTime(t); c.stand.ground.renderNow(); return { t: c.stand.state.t / 31557600, place: c.stand.state.place, winter: c.stand.state.winter, y: c.stand.wit.scenery(c.stand.state.t / 31557600), kv: document.getElementById('chx-stage-kv').innerText }; }, [v, null]);
    await page.evaluate((Y) => window.__chicxulub.setStageTime(1.24 * Y), YEAR); const a = await look('soot'), b = await look('sulfur'), c = await look('dust');
    expect([a, b, c].map((x) => x.winter)).toEqual(['soot', 'sulfur', 'dust']); for (const x of [a, b, c]) { expect(x.t).toBeCloseTo(1.24, 2); expect(x.place).toBe('tanis'); expect(x.kv).toContain('July'); }
    expect(a.y.light).toBeLessThan(0.005); expect(b.y.light).toBeGreaterThan(0.2); expect(c.y.light).toBeGreaterThan(0.7); expect(a.y.snow).toBe(1); expect(c.y.snow).toBe(0); expect(c.y.tempC).toBeGreaterThan(a.y.tempC + 15);
    // the film is told by the soot whatever was chosen, and gives the choice back
    await page.evaluate(() => document.getElementById('chx-stand').click()); await page.waitForFunction(() => !document.getElementById('chx-watch').dataset.stand); await page.click('#chx-film'); await page.waitForFunction(() => window.__chicxulub.film, null, { timeout: 60_000 }); expect(await page.evaluate(() => window.__chicxulub.stage.state.winter)).toBe('soot');
    await page.evaluate(() => document.getElementById('chx-film').click()); await page.waitForFunction(() => !document.getElementById('chx-watch').dataset.film); expect((await state()).stage).toBe('dust');
    expect(errors).toEqual([]);
});

test('up out of the dark: through the soot into the sunlight, and at the top the frozen land', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page, '?stand=tanis&then=years'); await standing(page); await still(page, 1.24);
    const mid = [0.2, 0.2, 0.6, 0.6], sky = [0.2, 0.16, 0.6, 0.24], low = [0.2, 0.45, 0.6, 0.7], zenith = [0.25, 0.02, 0.6, 0.12];
    const ground = await from(page, 3000, [mid]), inside = await from(page, 30000, [mid, zenith]), out = await from(page, 85000, [sky, low]), top = await from(page, 0, [mid]);
    console.log(JSON.stringify([ground, inside, out, top].map((x) => [x.mark, x.boxes, x.clear])));
    expect([inside.mark, out.mark, top.mark]).toEqual(['haze', 'out', 'whole']); expect(ground.years[0]).toBe(1);
    expect(inside.boxes[0].sd).toBeLessThan(8);                                                   // in the soot there is nothing to see
    expect(out.boxes[0].lum).toBeLessThan(25); expect(out.boxes[1].lum).toBeGreaterThan(inside.boxes[0].lum + 35); expect(out.boxes[1].r).toBeGreaterThan(out.boxes[1].b + 25);      // a black sky over a brown, sunlit floor
    expect(inside.clear).toBe(0); expect(top.clear).toBeGreaterThan(0.95); expect(top.note).toContain('the soot is left out'); expect(top.text).toMatch(/About \d+ % of the land is frozen\. In an ordinary July/); expect(inside.kv).toContain('The haze'); expect(out.kv).toContain('all of it');
    // the control: once the sky has cleared there is no layer, no mark for one, and the ground is seen from 30 km
    await page.evaluate((Y) => { const c = window.__chicxulub; c.stand.rise.goTo(0, { instant: true }); c.setStageTime(8.24 * Y); }, YEAR); const later = await from(page, 30000, [low, zenith]); console.log(JSON.stringify([inside.boxes, later.boxes])); expect(later.haze).toBe(null); expect(later.mark).toBe('air'); expect(inside.boxes[1].lum).toBeGreaterThan(40); expect(later.boxes[1].lum).toBeLessThan(30); expect(later.boxes[0].lum).toBeGreaterThan(later.boxes[1].lum + 25);
    // from the same height, another winter; and down again the dust is back where it was
    await page.evaluate((Y) => { const c = window.__chicxulub; c.stand.rise.goTo(0, { instant: true }); c.setStageTime(1.24 * Y); }, YEAR); await from(page, 0, [mid]); const other = await page.evaluate(() => { document.querySelector('#chx-winter-near button[data-v=sulfur]').click(); const c = window.__chicxulub; return { u: c.stand.state.rise.u, text: document.getElementById('chx-stage-phase').innerText, clear: c.stage.state.clear }; });
    expect(other.u).toBe(1); expect(other.text).toContain('The haze is left out'); expect(other.clear).toBeGreaterThan(0.95);
    expect(await page.evaluate(() => { const c = window.__chicxulub; c.stand.rise.goTo(0, { instant: true }); c.stand.ground.renderNow(); return [c.stand.state.rise.heightM < 2, c.stage.state.clear]; })).toEqual([true, 0]);
    expect(errors).toEqual([]);
});

test('three winters side by side in Step 4, and the switch fits a phone', async ({ page }) => {
    test.setTimeout(180_000); await page.setViewportSize({ width: 390, height: 844 });
    const errors = await boot(page);
    const w = await page.evaluate(async () => { const LA = await import('/js/chicxulub/later.js'), W = await import('/js/chicxulub/witness.js'), Se = await import('/js/chicxulub/seasons.js'), AF = window.__chicxulub.AF, j = Se.nextMonth(6.5), el = document.getElementById('chx-winters');
        return { figs: [...el.querySelectorAll('figure')].map((f) => [f.querySelector('button').dataset.v, f.querySelector('figcaption').textContent, f.querySelector('path[data-line=tanis]').getAttribute('d').length]), july: Object.values(AF.WINTERS).map((x) => Math.round(LA.placeTemp(W.placeOf('tanis'), j, x, { seasons: true }))), rows: document.querySelectorAll('#chx-winters-table tbody tr').length, wide: document.documentElement.scrollWidth <= innerWidth }; });
    expect(w.figs.map((f) => f[0])).toEqual(['soot', 'sulfur', 'dust']); w.figs.forEach((f, i) => { expect(f[1]).toContain(`The first July averages ${w.july[i]} °C`); expect(f[2]).toBeGreaterThan(1000); }); expect(w.rows).toBe(9); expect(w.wide).toBe(true);
    await page.evaluate((Y) => window.__chicxulub.setStageTime(2 * Y), YEAR); const box = await page.locator('#chx-winter-far').boundingBox(); expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390);
    for (const b of await page.locator('#chx-winter-far button').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(28);
    expect(errors).toEqual([]);
});
