/**
 * chicxulub.html — the years after: the planet with the dust left out (js/chicxulub/after.js through stage.js, paleo-globe.js),
 * the story moving through the dark years, and the same places from the ground, later (later.js through stand.js, stage-ground.js).
 * The numbers are gated in node (tests/chicxulub-after.mjs); this file reads the picture and the controls.
 */
import { test, expect } from '@playwright/test';
const EXTERNAL = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i, YEAR = 31557600;
async function boot(page, query = '') {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(m.text()); });
    await page.goto(`/chicxulub.html${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__chicxulub?.stageReady && window.__chicxulub.landState, null, { timeout: 120_000 });
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    return errors;
}
const standing = (page) => page.waitForFunction(() => window.__chicxulub.stand?.state.on && window.__chicxulub.stand.state.stripReady, null, { timeout: 120_000 });

test('under the dust: the land that the run freezes goes white, the sea and the tropics do not, and the dust left in is the control', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page); expect(await page.evaluate(() => window.__chicxulub.landState)).toBe('loaded');
    const out = await page.evaluate(async (YEAR) => {
        const PG = await import('/js/chicxulub/paleo-globe.js'), { PALEO_SITES, PALEO_BEARING_SHIFT_DEG } = await import('/js/chicxulub/paleo-sites.js');
        const dem = JSON.parse(await new Response((await fetch('/data/chicxulub/paleodem-66.json.gz')).body.pipeThrough(new DecompressionStream('gzip'))).text());
        const fr = PG.frameFor(dem, PALEO_SITES.chicxulub.today, PALEO_BEARING_SHIFT_DEG), f = PG.buildField(dem, fr), c = window.__chicxulub, st = c.stage; c.setFollow(false); st.setLabelsThrough(false);
        const show = (yr, clear) => { c.setStageTime(yr * YEAR); st.setClear(clear); st.fly('years', { instant: true }); st.renderNow(); };
        show(2.6, 1); const land = [], sea = [], south = [];
        for (let d = 10; d < 120; d += 5) for (let b = 0; b < 360; b += 10) { const p = st.screenAt(d, b); if (!p.facing) continue; const at = (x, y) => PG.fieldHeight(f, ...PG.toMap(fr, d + x, b + y)), h = [-2, 0, 2].flatMap((x) => [-2, 0, 2].map((y) => at(x, y))); if (Math.min(...h) > 120) { const la = PG.toMap(fr, d, b)[0], T = c.AF.tempAt(la, true, 2.6); if (T < -6) land.push([d, b]); else if (T > 2 && Math.max(...h) < 700) south.push([d, b]); } else if (Math.max(...h) < -1500) sea.push([d, b]); }
        const gl = st.renderer.getContext(), dpr = st.renderer.getPixelRatio(), H = gl.drawingBufferHeight, px = new Uint8Array(100);
        const mean = (pts) => { const v = []; for (const [d, b] of pts) { const p = st.screenAt(d, b); if (!p.facing) continue; gl.readPixels(Math.round(p.x * dpr) - 2, H - Math.round(p.y * dpr) - 3, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, px); const o = [0, 0, 0]; for (let i = 0; i < 100; i += 4) for (let k = 0; k < 3; k++) o[k] += px[i + k] / 25; v.push(o); } const m = (k) => v.map((q) => q[k]).sort((x, y) => x - y)[v.length >> 1]; return { r: m(0), g: m(1), b: m(2), lum: 0.2126 * m(0) + 0.7152 * m(1) + 0.0722 * m(2) }; };
        const read = (yr, clear) => { show(yr, clear); return { land: mean(land), sea: mean(sea), south: mean(south), clear: st.state.clear }; };
        return { n: [land.length, sea.length, south.length], week: read(3 / 365, 1), deep: read(2.6, 1), dust: read(1.5, 0), late: read(14, 1), auto: read(14, 0) };
    }, YEAR);
    console.log(JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)));
    expect(out.n[0]).toBeGreaterThan(15); expect(out.n[1]).toBeGreaterThan(30); expect(out.n[2]).toBeGreaterThan(5);
    // the land the run keeps above freezing stays dark
    expect(out.deep.south.lum).toBeLessThan(out.deep.land.lum - 60);
    // white: much brighter than the living land of the first days, and without its colour
    expect(out.deep.land.lum).toBeGreaterThan(out.week.land.lum + 45); expect(Math.abs(out.deep.land.r - out.deep.land.b)).toBeLessThan(40);
    expect(Math.abs(out.deep.sea.lum - out.week.sea.lum)).toBeLessThan(20); expect(out.deep.sea.b).toBeGreaterThan(out.deep.sea.r + 25);
    // the control: with the dust where it was, land and sea are one tan ball
    expect(out.dust.clear).toBe(0); expect(Math.abs(out.dust.land.lum - out.dust.sea.lum)).toBeLessThan(0.25 * (out.deep.land.lum - out.deep.sea.lum)); expect(out.dust.sea.r).toBeGreaterThan(out.dust.sea.b);
    // fourteen years on the white is gone, and there is no dust left to look through
    expect(out.late.land.lum).toBeLessThan(out.deep.land.lum - 40); expect(Math.abs(out.late.land.lum - out.auto.land.lum)).toBeLessThan(6);
    expect(errors).toEqual([]);
});

test('the story looks under the dust by itself, the button overrules it, and the words and numbers are the kernel’s', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page), at = (yr) => page.evaluate(([y]) => { const c = window.__chicxulub; c.setStageTime(y); return { clear: c.stage.state.clear, preset: c.stage.state.preset, pressed: document.getElementById('chx-dust').getAttribute('aria-pressed'), title: document.querySelector('#chx-stage-phase b').textContent, note: document.getElementById('chx-stage-note').textContent, kv: document.getElementById('chx-stage-kv').innerText }; }, [yr * YEAR]);
    await page.evaluate(() => window.__chicxulub.setFollow(true));
    const day = await at(0.4 / 365), year = await at(1), late = await at(12);
    expect(day.clear).toBe(0); expect(day.pressed).toBe('false'); expect(year.clear).toBeGreaterThan(0.95); expect(year.pressed).toBe('true'); expect(year.preset).toBe('years'); expect(year.title).toBe('Frozen in the dark'); expect(year.note).toContain('the dust is left out');
    // the Ground row is after.js at that moment
    const want = await page.evaluate(() => { const c = window.__chicxulub.AF.changeAt(1); return [Math.round(-c.land), c]; }); expect(year.kv).toContain(`land ${want[0]} °C colder than before`); expect(late.note).not.toContain('the dust is left out');
    // pressed, the dust is back and stays back until the story is followed again
    await page.evaluate(() => { window.__chicxulub.setStageTime(31557600); document.getElementById('chx-dust').click(); }); const mine = await at(1.1); expect(mine.clear).toBe(0); expect(mine.pressed).toBe('false');
    await page.evaluate(() => { window.__chicxulub.setFollow(false); window.__chicxulub.setFollow(true); }); expect((await at(1)).clear).toBeGreaterThan(0.95);
    // it plays: the clock crosses the dark years at the story's pace
    const run = await page.evaluate(async () => { const c = window.__chicxulub; c.setStageTime(20 * 86400); const t0 = c.state.W.t; c.setPlaying(true); await new Promise((r) => setTimeout(r, 4000)); c.setPlaying(false); return c.state.W.t / t0; }); expect(run).toBeGreaterThan(1.02);
    expect(errors).toEqual([]);
});

test('step down into the dark years: same place, no hour to choose, a lamp, snow, dead trees, and ferns at the end', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await boot(page);
    // pressed while the planet lies in the dark, the button leads into those years, at that moment
    await page.evaluate((Y) => { const c = window.__chicxulub; c.setFollow(true); c.setStageTime(Y); }, YEAR); await page.click('#chx-stand'); await standing(page);
    const s = await page.evaluate(() => ({ era: window.__chicxulub.stand.state.era, t: window.__chicxulub.state.W.t, url: location.search, ids: window.__chicxulub.stand.wit.events.map((e) => e.id), marks: [...document.querySelectorAll('#chx-stand-marks button')].map((b) => b.dataset.ev), kv: document.getElementById('chx-stage-kv').innerText, title: document.querySelector('#chx-stage-phase b').textContent }));
    expect(s.era).toBe('years'); expect(Math.abs(s.t / YEAR - 1)).toBeLessThan(0.02); expect(s.url).toContain('then=years'); expect(s.url).not.toContain('hour='); expect(s.marks).toEqual(s.ids);
    await expect(page.locator('#chx-stand-card h3')).toHaveText('Stand at Tanis, in the years after'); await page.click('#chx-stand-mute'); await page.click('#chx-play'); await expect(page.locator('#chx-stand-card')).toBeHidden();
    for (const id of ['#chx-stand-hour', '#chx-stand-pace', '#chx-rise', '#chx-height']) await expect(page.locator(id)).toBeHidden(); await expect(page.locator('#chx-stand-era')).toBeVisible();
    expect(s.kv).toContain('dusk'); expect(s.kv).toContain('−10 °C'); expect(s.kv).toContain('January of year 2 averages −15 °C'); expect(s.kv).toContain('frozen over');
    // the picture: where the river is, and the ground at one's feet with and without the lamp
    const pic = await page.evaluate(async (YEAR) => {
        const c = window.__chicxulub, g = c.stand.ground, cv = document.getElementById('chx-stage'), LA = await import('/js/chicxulub/later.js'), out = {};
        const grab = async () => { g.renderNow(); const img = new Image(); img.src = cv.toDataURL('image/png'); await img.decode(); const o = new OffscreenCanvas(img.width, img.height), q = o.getContext('2d', { willReadFrequently: true }); q.drawImage(img, 0, 0); return (x0, y0, x1, y1) => { const X = Math.round(x0 * img.width), Y = Math.round(y0 * img.height), w = Math.round((x1 - x0) * img.width), h = Math.round((y1 - y0) * img.height), d = q.getImageData(X, Y, w, h).data, m = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / (d.length / 4); return m; }; };
        for (const [k, yr] of [['two', LA.SPAN.fromS / YEAR], ['year', 1], ['three', 4.2], ['end', 11.5]]) { c.setStageTime(yr * YEAR); g.look(0, -8); const box = await grab(); out[k] = { feet: box(0.35, 0.86, 0.65, 0.99), far: box(0.3, 0.02, 0.7, 0.12), ...g.state.years }; }
        return out;
    }, YEAR);
    console.log(JSON.stringify(pic, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
    const lum = (m) => 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    expect(pic.two.lamp).toBeGreaterThan(0); expect(pic.two.feet[0]).toBeGreaterThan(pic.two.feet[2] + 8); expect(lum(pic.two.feet)).toBeLessThan(90);          // lamplight is warm, and there is little of it
    expect([pic.two.snow, pic.year.snow, pic.year.ice, pic.year.bare]).toEqual([0, 1, 1, 1]); expect(pic.three.lamp).toBe(0); expect(lum(pic.three.feet)).toBeGreaterThan(130); expect(Math.abs(pic.three.feet[0] - pic.three.feet[2])).toBeLessThan(30);       // snow in daylight: bright and grey
    expect(pic.end.snow).toBe(0); expect(pic.end.ferns).toBeGreaterThan(0.95); expect(pic.end.far[2]).toBeGreaterThan(pic.end.far[0] + 15); expect(pic.three.far[2] - pic.three.far[0]).toBeLessThan(pic.end.far[2] - pic.end.far[0]);          // and the sky is blue again
    // the wheel is the lens here and never lifts the reader; the marks and Next work as on the first day
    await page.mouse.move(400, 400); await page.mouse.wheel(0, 900); await page.waitForTimeout(400); expect(await page.evaluate(() => window.__chicxulub.stand.state.rise.heightM)).toBeLessThan(2);
    await page.click('#chx-stand-marks button[data-ev=glimmer]'); await page.click('#chx-stand-next'); expect(await page.evaluate(() => window.__chicxulub.stand.state.event)).toBe('year');
    // back to the first day: the hour and the rise are there again and nothing of the winter is left in the picture
    await page.click('#chx-stand-era button[data-v=day]'); await standing(page); for (const id of ['#chx-stand-hour', '#chx-rise']) await expect(page.locator(id)).toBeVisible();
    const back = await page.evaluate(() => { const g = window.__chicxulub.stand.ground; g.renderNow(); return { years: g.state.years, url: location.search, event: window.__chicxulub.stand.state.event }; }); expect(back.years).toBe(null); expect(back.url).toContain('hour='); expect(back.url).not.toContain('then='); expect(back.event).toBe('before');
    expect(errors).toEqual([]);
});

test('a link leads straight there, on a phone, at the other two places', async ({ page }) => {
    test.setTimeout(180_000); await page.setViewportSize({ width: 390, height: 844 });
    const errors = await boot(page, '?stand=gulf&then=years'); await standing(page);
    expect(await page.evaluate(() => [window.__chicxulub.stand.state.place, window.__chicxulub.stand.state.era])).toEqual(['gulf', 'years']);
    const g = await page.evaluate((Y) => { window.__chicxulub.setStageTime(Y); window.__chicxulub.stand.ground.renderNow(); return { y: window.__chicxulub.stand.ground.state.years, kv: document.getElementById('chx-stage-kv').innerText }; }, YEAR); expect(g.y.snow).toBe(0); expect(g.kv).toContain('open water');       // by the sea it does not freeze
    await page.evaluate(() => { document.getElementById('chx-stand-mute').click(); window.__chicxulub.setPlaying(false); document.querySelector('#chx-stand-place button[data-v=deccan]').click(); }); await standing(page);
    const d = await page.evaluate((Y) => { window.__chicxulub.setStageTime(2.4 * Y); window.__chicxulub.stand.ground.renderNow(); return { era: window.__chicxulub.stand.state.era, y: window.__chicxulub.stand.ground.state.years, wide: document.documentElement.scrollWidth <= innerWidth }; }, YEAR); expect(d.era).toBe('years'); expect(d.y.snow).toBeGreaterThan(0.5); expect(d.wide).toBe(true);
    // leaving gives the page back as it was
    await page.evaluate(() => document.getElementById('chx-stand').click()); await page.waitForFunction(() => !document.getElementById('chx-watch').dataset.stand); expect(await page.evaluate(() => [location.search, document.getElementById('chx-watch').dataset.era ?? null])).toEqual(['', null]);
    expect(errors).toEqual([]);
});
