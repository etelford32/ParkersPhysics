/**
 * chicxulub.html — The crater today: the block of Yucatán that fills with limestone, the ways of looking at it, and the way down the
 * drill hole (js/chicxulub/today-view.js, stage-today.js over today.js). The numbers are gated in node (tests/chicxulub-today.mjs);
 * this file reads the picture and the controls.
 */
import { test, expect } from '@playwright/test';
const EXTERNAL = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i;
async function boot(page, query = '') {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(m.text()); });
    await page.goto(`/chicxulub.html${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__chicxulub?.stageReady, null, { timeout: 120_000 });
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    return errors;
}
const looking = (page) => page.waitForFunction(() => { const t = window.__chicxulub.today; return t?.state.on && t.state.view.photo && !t.state.view.busy && !t.state.view.flying; }, null, { timeout: 90_000 });
/** Mean colour of the picture at points [km east, km north, m high], drawn afresh. */
const colours = (page, sets) => page.evaluate((sets) => {
    const v = window.__chicxulub.today.view, st = window.__chicxulub.stage, gl = st.renderer.getContext(), dpr = st.renderer.getPixelRatio(), H = gl.drawingBufferHeight, W = gl.drawingBufferWidth, px = new Uint8Array(36); v.draw();
    return Object.fromEntries(Object.entries(sets).map(([k, pts]) => { let r = 0, g = 0, b = 0, n = 0; for (const p of pts) { const q = v.screenOf(...p), x = Math.round(q.x * dpr), y = H - Math.round(q.y * dpr); if (!q.ahead || x < 4 || y < 4 || x > W - 4 || y > H - 4) continue; gl.readPixels(x - 1, y - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, px); for (let i = 0; i < 9; i++) { r += px[4 * i] / 9; g += px[4 * i + 1] / 9; b += px[4 * i + 2] / 9; } n++; } return [k, { n, r: r / n, g: g / n, b: b / n }]; }));
}, sets);

test('pressed, it fills: the crater under the sea first, today last, every number the kernel’s, and leaving gives the page back', async ({ page }) => {
    test.setTimeout(150_000); const errors = await boot(page); await page.evaluate(() => window.__chicxulub.setStageTime(300)); await page.click('#chx-today'); await page.waitForFunction(() => window.__chicxulub.today?.state.on, null, { timeout: 60_000 });
    await expect(page.locator('#chx-today')).toHaveText('Back to the impact'); await expect(page.locator('#chx-stand')).toBeHidden(); await expect(page.locator('#chx-overview')).toBeHidden(); await expect(page.locator('#chx-play')).toHaveText('Pause');      // (it plays by itself)
    const s0 = await page.evaluate(() => window.__chicxulub.today.state.s); await page.waitForFunction((s) => window.__chicxulub.today.state.s > s + 0.01, s0, { timeout: 30_000 }); await page.click('#chx-play');
    const at = (s) => page.evaluate(async (s) => { const T = await import('/js/chicxulub/today.js'), t = document.getElementById('chx-time'); t.value = s; t.dispatchEvent(new Event('input')); const st = window.__chicxulub.today.state; return { s: st.s, ma: st.ma, fill: st.view.fill, want: T.fillShare(T.sliderToMa(st.s)), clock: document.getElementById('chx-stage-clock').textContent, title: document.querySelector('#chx-stage-phase b').textContent, kv: document.getElementById('chx-stage-kv').textContent }; }, s);
    const old = await at(0), mid = await at(0.3), now = await at(1); expect(old.fill).toBe(0); expect(mid.fill).toBeCloseTo(mid.want, 6); expect(mid.fill).toBeLessThan(0.1); expect(now.fill).toBe(1);
    expect(old.clock).toBe('66 million years ago'); expect(old.kv).toContain('none'); expect(mid.kv).toContain('fossils in the core'); expect(now.clock).toBe('Today'); expect(now.title).toContain('can you see a crater'); expect(now.kv).toContain('617 m');
    // leaving: the page's own clock, camera, buttons and address are back
    await page.click('#chx-today'); const back = await page.evaluate(() => ({ t: window.__chicxulub.state.W.t, on: window.__chicxulub.today.state.on, today: document.getElementById('chx-watch').dataset.today ?? null, q: location.search, label: document.getElementById('chx-time').getAttribute('aria-label') }));
    expect(back.t).toBeCloseTo(300, 3); expect(back.on).toBe(false); expect(back.today).toBeNull(); expect(back.q).toBe(''); expect(back.label).toBe('Time relative to impact'); await expect(page.locator('#chx-stand')).toBeVisible(); await expect(page.locator('#chx-overview')).toBeVisible(); expect(errors).toEqual([]);
});

test('the ways of looking: the groove is blue along the circle the search found and not beside it, gravity has its ring, the glass shows the hills', async ({ page }) => {
    test.setTimeout(150_000); const errors = await boot(page, '?today=ground'); await looking(page); const K = await page.evaluate(async () => { const t = window.__chicxulub.today, T = await import('/js/chicxulub/today.js'); return { ring: t.ring, along: t.along, C: T.BURIED_CENTRE, drill: T.DRILL }; });
    const arc = (r, a0, a1, c = K.ring, m = 0) => Array.from({ length: 60 }, (_, i) => { const a = (a0 + (a1 - a0) * i / 59) * Math.PI / 180; return [c.E + r * Math.sin(a), c.N + r * Math.cos(a), m]; }), blue = (q) => q.b - q.r;
    await page.evaluate(() => { window.__chicxulub.today.view.uniforms.uRingOn.value = 0; }); const R = K.ring.radiusKm, g = await colours(page, { on: arc(R, 112, 175), inside: arc(R - 9, 112, 175), outside: arc(R + 9, 112, 175) }); console.log('groove', JSON.stringify(g, (k, v) => (typeof v === 'number' ? Math.round(v) : v)));
    expect(g.on.n).toBeGreaterThan(35); expect(blue(g.on)).toBeGreaterThan(blue(g.inside) + 25); expect(blue(g.on)).toBeGreaterThan(blue(g.outside) + 25);
    await expect(page.locator('#chx-stage-phase')).toContainText('331,000'); await expect(page.locator('#chx-stage-kv')).toContainText('84–87 km'); await expect(page.locator('#chx-today-key')).toContainText('the circle that fits best');
    await page.click('#chx-today-look [data-v="gravity"]'); await looking(page); const v = await colours(page, { low: [[-30, -40, 0], [38, -10, 0], [-25, -55, 0], [36, 20, 0]], bump: [[-3, -14, 0], [-5, -16, 0]], far: [[110, -20, 0], [100, 60, 0]] }); console.log('gravity', JSON.stringify(v, (k, q) => (typeof q === 'number' ? Math.round(q) : q)));
    expect(blue(v.low)).toBeGreaterThan(60); expect(blue(v.bump)).toBeLessThan(blue(v.low) - 60); expect(blue(v.far)).toBeLessThan(-20);
    await page.click('#chx-today-look [data-v="under"]'); await looking(page); const hill = arc(41, 30, 330, K.C, -560), hole = arc(18, 0, 360, K.C, -1080), u = await colours(page, { hill, hole }); expect(u.hill.r - u.hill.b).toBeGreaterThan(u.hole.r - u.hole.b + 15);
    // the control: from space the same places show nothing of it
    await page.click('#chx-today-look [data-v="photo"]'); await looking(page); const p = await colours(page, { hill, hole }); expect(Math.abs((p.hill.r - p.hill.b) - (p.hole.r - p.hole.b))).toBeLessThan(15); expect(await page.evaluate(() => location.search)).toBe('?today=1'); expect(errors).toEqual([]);
});

test('down the hole: the bit, the rock, the photograph and the densities go together, and the cut takes away only sea', async ({ page }) => {
    test.setTimeout(150_000); const errors = await boot(page, '?today=hole'); await looking(page);
    const at = (m) => page.evaluate(async (m) => { const T = await import('/js/chicxulub/today.js'), t = document.getElementById('chx-time'); t.value = T.depthToSlider(m); t.dispatchEvent(new Event('input')); const c = window.__chicxulub.today, i = document.getElementById('chx-core-img'); if (!i.hidden) await i.decode(); const s = c.state; return { m: s.depthM, photo: s.photo, bit: s.view.bitY, w: i.hidden ? 0 : i.naturalWidth, kv: document.getElementById('chx-stage-kv').textContent, title: document.querySelector('#chx-stage-phase b').textContent, unit: T.unitAt(s.depthM).name, line: +(document.getElementById('chx-core-bit')?.getAttribute('y1') ?? 0) }; }, m);
    const sea = await at(-19), day = await at(617.5), deep = await at(1000); expect(sea.photo).toBeNull(); expect(sea.w).toBe(0); expect(day.photo).toBe('contact-617'); expect(day.w).toBe(360); expect(day.title).toBe('The day itself'); expect(day.kv).toContain('on the day of the impact'); expect(deep.photo).toBe('granite-753'); expect(deep.kv).toContain(deep.unit); expect(deep.kv).toMatch(/2\.\d\d g\/cm³/); expect(deep.bit).toBeLessThan(day.bit - 4); expect(deep.line).toBeGreaterThan(day.line + 50);
    await expect(page.locator('#chx-core-log circle').first()).toBeAttached(); await expect(page.locator('#chx-core-frame')).toHaveAttribute('href', /core\/granite-753\.webp/); await expect(page.locator('#chx-today-look')).toBeHidden();
    // north of the cut there is nothing left (background), south of it the land; whole again, there is sea in the north
    await page.click('#chx-today-cut'); await looking(page); const cut = await page.evaluate(() => { const v = window.__chicxulub.today.view; return v.uniforms.uCut.value; }); expect(cut).toBe(1);
    const c = await colours(page, { face: [[-4, -3, -500], [-20, 3, -500], [20, -12.5, -400]], land: [[20, -60, 0], [-10, -70, 0]] }); expect(c.face.r).toBeGreaterThan(c.face.b + 20); expect(c.face.r).toBeGreaterThan(150); expect(c.land.g).toBeGreaterThan(c.land.b + 10);
    await page.click('#chx-today-tab [data-v="land"]'); await looking(page); const s = await colours(page, { north: [[0, 60, 0], [40, 80, 0]] }); expect(s.north.b).toBeGreaterThan(s.north.r + 30); await expect(page.locator('#chx-core')).toBeHidden(); expect(errors).toEqual([]);
});

test('without its data the button says so and the impact is untouched', async ({ page }) => {
    test.setTimeout(120_000); await page.route('**/data/chicxulub/today.bin.gz', (r) => r.fulfill({ status: 404, body: 'no' })); await boot(page); await page.click('#chx-today'); await expect(page.locator('#chx-today')).toHaveText('Today\'s map did not load', { timeout: 60_000 });
    expect(await page.evaluate(() => ({ today: document.getElementById('chx-watch').dataset.today ?? null, t: window.__chicxulub.state.W.t }))).toEqual({ today: null, t: -20 }); await page.evaluate(() => window.__chicxulub.setStageTime(5)); await expect(page.locator('#chx-stage-clock')).toContainText('T+5');
});

test('it fits: one laptop screen, and on a phone the photograph clears the drill and the words clear the groove', async ({ page }) => {
    test.setTimeout(170_000); await page.setViewportSize({ width: 1280, height: 720 }); const errors = await boot(page, '?today=hole'); await looking(page); await page.evaluate(() => document.getElementById('chx-theatre').scrollIntoView({ block: 'start' }));
    const box = (q) => page.evaluate((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; }, q); for (const q of ['#chx-play', '#chx-today-tab', '#chx-stage', '#chx-core-frame', '#chx-time', '#chx-today-marks']) { const b = await box(q); expect(b.w, q).toBeGreaterThan(20); expect(b.b, q).toBeLessThanOrEqual(722); expect(b.r, q).toBeLessThanOrEqual(1281); } expect((await box('#chx-stage')).h).toBeGreaterThan(330);
    await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => { const t = document.getElementById('chx-time'); t.value = 0.6; t.dispatchEvent(new Event('input')); }); await page.waitForTimeout(600); await looking(page);
    const ph = await box('#chx-core-frame'), st = await box('#chx-stage'), rig = await page.evaluate(async () => { const T = await import('/js/chicxulub/today.js'); return window.__chicxulub.today.view.screenOf(T.DRILL.E, T.DRILL.N, 300); }); expect(ph.w).toBeGreaterThan(90); expect(st.t + rig.y > ph.b + 6 || st.l + rig.x < ph.l - 6).toBe(true); expect(rig.x).toBeGreaterThan(20); expect(rig.x).toBeLessThan(st.w - 20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391); await page.click('#chx-today-tab [data-v="land"]'); await page.click('#chx-today-look [data-v="ground"]'); await looking(page);
    const g = await page.evaluate(() => { const v = window.__chicxulub.today, R = v.ring, a = 150 * Math.PI / 180; return { y: v.view.screenOf(R.E + R.radiusKm * Math.sin(a), R.N + R.radiusKm * Math.cos(a)).y, top: document.getElementById('chx-stage-phase').getBoundingClientRect().top - document.getElementById('chx-stage').getBoundingClientRect().top }; }); expect(g.y).toBeLessThan(g.top + 44); expect(errors).toEqual([]);
});

test('the section below says it in numbers: the wells against our crater, and the ring', async ({ page }) => {
    test.setTimeout(120_000); const errors = await boot(page); const s = page.locator('#chx-now'); await expect(s.locator('#chx-now-ring')).toContainText('331,449 circles'); await expect(s.locator('#chx-now-miss')).toContainText('Our crater is too deep'); await expect(s.locator('[data-well]')).toHaveCount(8); await expect(s.locator('#chx-now-rings tbody tr')).toHaveCount(6); await expect(s.locator('#chx-now-rings tr[data-own]')).toHaveCount(2);
    await s.locator('#chx-now-open').click(); await page.waitForFunction(() => window.__chicxulub.today?.state.on, null, { timeout: 60_000 }); expect(errors).toEqual([]);
});
