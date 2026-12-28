/**
 * chicxulub.html — "Rise to orbit" (js/chicxulub/rise.js, stage-climb.js over the kernel ascent.js, which tests/chicxulub-ascent.mjs
 * gates in node): from the reader's own eyes to the whole planet and back, at one held moment.
 */
import { test, expect } from '@playwright/test';
const EXTERNAL = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i;
test.describe.configure({ mode: 'parallel' });
/** Stand at a place at an hour, t seconds after the impact, with the page's own frame loop stopped: the test draws. */
async function stand(page, place, hour, t, { still = true } = {}) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(m.text()); });
    await page.emulateMedia({ reducedMotion: still ? 'reduce' : 'no-preference' });
    await page.goto(`/chicxulub.html?stand=${place}&hour=${hour}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__chicxulub?.stand?.state.on && window.__chicxulub.landState && window.__chicxulub.landState !== 'loading', null, { timeout: 120_000 });
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.evaluate((t) => { window.requestAnimationFrame = () => 0; window.__chicxulub.setStageTime(t); document.getElementById('chx-stand-card').hidden = true; }, t);
    return errors;
}
/** Draw from a height (m; 0 = the top) and measure: mean light of the picture, of boxes (fractions of it), and the row of the strongest edge in the middle columns. */
const from = (page, hM, { share = null, boxes = [], raw = {} } = {}) => page.evaluate(async ([hM, share, boxes, raw]) => {
    const C = window.__chicxulub, S = C.stand, R = S.rise, A = await import('/js/chicxulub/ascent.js'); if (raw.bend != null) C.stage.setBend(raw.bend);
    R.goTo(hM ? A.uOf(hM, R.state.topKm) : 1, { instant: true }); R.forceShare(share); S.ground.renderNow();
    const cv = document.getElementById('chx-stage'), img = new Image(); img.src = cv.toDataURL('image/png'); await img.decode(); R.forceShare(null); if (raw.bend != null) C.stage.setBend(true);
    const w = 320, h = Math.round(320 * img.height / img.width), o = new OffscreenCanvas(w, h), g = o.getContext('2d'); g.drawImage(img, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data, lum = (x, y) => { const i = 4 * (y * w + x); return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; };
    const box = ([x0, y0, x1, y1]) => { let r = 0, gg = 0, b = 0, n = 0; for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) { const i = 4 * (y * w + x); r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; } return { r: r / n, g: gg / n, b: b / n, lum: (0.2126 * r + 0.7152 * gg + 0.0722 * b) / n }; };
    const row = []; for (let y = 0; y < h; y++) { let s = 0; for (let x = Math.floor(w * 0.44); x < w * 0.56; x++) s += lum(x, y); row.push(s / (w * 0.12)); }
    let edge = 0, best = 0; for (let y = 3; y < h * 0.8; y++) { const k = Math.abs(row[y + 1] - row[y - 1]); if (k > best) { best = k; edge = y / h; } }
    return { lum: box([0, 0, 1, 0.78]).lum, edge, boxes: boxes.map(box), state: R.state, match: C.stage.climbMatch };
}, [hM, share, boxes, raw]);

test('one press takes the reader from the ground to the whole planet with the clock held, and back to where they stood', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await stand(page, 'tanis', 'midday', 600, { still: false });
    await expect(page.locator('#chx-rise')).toHaveText('Rise to orbit'); await expect(page.locator('#chx-height')).toBeVisible();
    // the reader is looking somewhere of their own
    await page.evaluate(() => window.__chicxulub.stand.ground.look(20, 5));
    /** Fly on the test's own clock: ten frames a second of flight time, nothing drawn. */
    const fly = (upTo = 1e9) => page.evaluate((upTo) => { const R = window.__chicxulub.stand.rise; window.__ms ??= 1e6; let n = 0, last = R.state.heightM, up = 0, words = new Set(); while (R.state.flying && n < upTo) { window.__ms += 100; R.tick(window.__ms); up = Math.max(up, R.state.heightM / last, last / R.state.heightM); last = R.state.heightM; words.add(document.querySelector('#chx-stage-phase b').textContent); n++; } return { n, up, words: [...words], state: R.state }; }, upTo);
    await page.click('#chx-rise'); await expect(page.locator('#chx-rise')).toHaveText('Stop here');
    const t0 = await page.evaluate(() => window.__chicxulub.state.W.t), a = await fly();
    expect(a.n).toBeGreaterThan(250); expect(a.n).toBeLessThan(290);                          // 27 s
    expect(a.up).toBeLessThan(1.11);                                                          // no frame of a tenth of a second changes the height by more than a tenth
    for (const w of ['Where you stand', 'Above the trees', 'The edge of space', 'The crater comes over the horizon', 'Out through the roof', 'The same moment, from outside']) expect(a.words).toContain(w);
    expect(a.state.u).toBe(1); expect(await page.evaluate(() => window.__chicxulub.state.W.t)).toBe(t0);
    await expect(page.locator('#chx-rise')).toHaveText('Come back down'); await expect(page.locator('#chx-height-now')).toHaveText('18,000 km'); await expect(page.locator('#chx-stage-phase')).toContainText('hides the Sun from'); await expect(page.locator('#chx-stage-note')).toHaveText('above Tanis · the clock is held');
    await expect(page.locator('#chx-stage-kv')).toContainText('of the planet'); await expect(page.locator('#chx-stage-kv')).toContainText('Down there, on the ground');
    // a drag on the way down stops it there and leaves the height to the reader
    await page.click('#chx-rise'); await fly(60); const mid = await page.evaluate(() => { const R = window.__chicxulub.stand.rise, s = R.state; const cv = document.getElementById('chx-stage'), r = cv.getBoundingClientRect(), ev = (type, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: r.left + x, clientY: r.top + y, bubbles: true })); ev('pointerdown', 200, 200); ev('pointermove', 260, 200); ev('pointerup', 260, 200); return { flying: s.flying, after: R.state }; });
    expect(mid.flying).toBe(true); expect(mid.after.flying).toBe(false); expect(mid.after.u).toBeGreaterThan(0.05); expect(mid.after.u).toBeLessThan(0.95); expect(Math.abs(mid.after.off.yaw) + Math.hypot(...mid.after.turn.slice(0, 3))).toBeGreaterThan(0.01);
    // down the rest of the way: the reader's own turns have eased away, and they look where they looked
    await page.evaluate(() => window.__chicxulub.stand.rise.fly(0)); const down = await fly(), g = await page.evaluate(() => window.__chicxulub.stand.ground.state);
    expect(down.state.u).toBe(0); expect(g.yaw).toBeCloseTo(20, 3); expect(g.pitch).toBeCloseTo(5, 3); await expect(page.locator('#chx-height-now')).toHaveText('on the ground'); await expect(page.locator('#chx-rise')).toHaveText('Rise to orbit');
    // leaving gives the stage its own Sun back
    const own = await page.evaluate(() => { const C = window.__chicxulub, U = C.stage.airUniforms(), sun = U.uAirSun.value.toArray(), on = U.uHourOn.value; document.getElementById('chx-stand').click(); return { sun, on }; });
    await page.waitForFunction(() => !window.__chicxulub.stand.state.on); const back = await page.evaluate(() => { const U = window.__chicxulub.stage.airUniforms(); return { sun: U.uAirSun.value.toArray(), on: U.uHourOn.value, rock: U.uRockOn.value }; });
    const home = [-620, 230, 160], n = Math.hypot(...home); expect(own.on).toBe(1); expect(back.on + back.rock).toBe(0); back.sun.forEach((x, k) => expect(x).toBeCloseTo(home[k] / n, 5)); expect(Math.hypot(...own.sun.map((x, k) => x - back.sun[k]))).toBeGreaterThan(0.1);
    expect(errors).toEqual([]);
});

test('the landscape turns into the planet with nothing jumping: one horizon, one brightness, one Sun', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await stand(page, 'tanis', 'midday', -5);
    // the two pictures from the same eye, 250 m up: the horizon stands in the same row, the sky and the land are about as bright
    const parts = [[0.1, 0.05, 0.9, 0.3], [0.1, 0.5, 0.9, 0.76]], a = await from(page, 250, { share: 1, boxes: parts }), b = await from(page, 250, { share: 0, boxes: parts });
    expect(Math.abs(a.edge - b.edge)).toBeLessThan(0.012);
    for (const k of [0, 1]) expect(Math.abs(Math.log(a.boxes[k].lum / b.boxes[k].lum))).toBeLessThan(0.30);
    // … on the whole way up no step (each is ×1.35 in height, a quarter of a second of the climb) changes the picture's light by more than a fifth
    let last = null, worst = 0; for (let h = 60; h < 1100; h *= 1.35) { const p = await from(page, h); if (last) worst = Math.max(worst, Math.abs(Math.log(p.lum / last))); last = p.lum; }
    expect(worst).toBeLessThan(0.2);
    // the control: at night the planet's own picture, not met at the ground's brightness, is another picture altogether
    await page.evaluate(() => { const S = window.__chicxulub.stand; S.choose({ hour: 'night' }); window.__chicxulub.setStageTime(-5); });
    const n1 = await from(page, 250, { share: 1, boxes: parts }), n0 = await from(page, 250, { share: 0, boxes: parts }); expect(Math.abs(Math.log(n1.boxes[1].lum / n0.boxes[1].lum))).toBeLessThan(0.6); expect(n0.match).toBeGreaterThan(1.5);
    // the hour is the same on the planet: the crater's side is dark by night, and lit at midday
    const mid = [[0.42, 0.3, 0.58, 0.6]], night = await from(page, 0, { boxes: mid }); await page.evaluate(() => { window.__chicxulub.stand.choose({ hour: 'midday' }); window.__chicxulub.setStageTime(-5); }); const day = await from(page, 0, { boxes: mid }); expect(day.boxes[0].lum).toBeGreaterThan(2.2 * night.boxes[0].lum); expect(night.boxes[0].lum).toBeGreaterThan(2);
    expect(errors).toEqual([]);
});

test('the rock that hides the Sun is what one climbs through, and the burning sky is a floor from above', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await stand(page, 'tanis', 'midday', 600);
    const place = () => page.evaluate(() => { const C = window.__chicxulub, s = C.stand.rise.state, p = s.pose; return s.at && p ? { up: s.at.dDeg } : null; });
    // from the top the umbrella covers Tanis's side: one grey-brown rock where there was green land and blue sea (measured: 75,71,66 over both, against 79,91,64 and 24,50,80)
    const spots = [[0.46, 0.55, 0.54, 0.66], [0.3, 0.3, 0.4, 0.4]], rock = await from(page, 0, { boxes: spots }); expect(await place()).toBeTruthy();
    const bare = await page.evaluate(() => { const C = window.__chicxulub; C.stage.climb.setRock(false); C.stand.rise.moment(true); return true; }); expect(bare).toBe(true);
    const without = await from(page, 0, { boxes: spots }); await page.evaluate(() => { const C = window.__chicxulub; C.stage.climb.setRock(true); C.stand.rise.moment(true); });
    const apart = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b); expect(apart(...rock.boxes)).toBeLessThan(8); expect(apart(...without.boxes)).toBeGreaterThan(40); expect(without.boxes[1].b).toBeGreaterThan(2 * without.boxes[1].r); expect(rock.boxes[1].r).toBeGreaterThan(rock.boxes[1].b);
    // nineteen minutes in: under the fire at 5 km the sky is the brighter half, over it at 200 km the floor is
    await page.evaluate(() => window.__chicxulub.setStageTime(1140)); const halves = [[0.2, 0.05, 0.8, 0.28], [0.2, 0.52, 0.8, 0.76]], under = await from(page, 5000, { boxes: halves }), over = await from(page, 200000, { boxes: halves });
    expect(under.boxes[0].lum).toBeGreaterThan(2 * under.boxes[1].lum); expect(over.boxes[1].lum).toBeGreaterThan(2 * over.boxes[0].lum); expect(under.boxes[0].r).toBeGreaterThan(2 * under.boxes[0].b); expect(over.boxes[1].r).toBeGreaterThan(2 * over.boxes[1].b);
    expect(errors).toEqual([]);
});

test('the height is the reader\'s: the scale, the wheel and the marks, at any place, and the crater\'s own scene lies on the sphere', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await stand(page, 'gulf', 'midday', -5);
    const R = () => page.evaluate(() => window.__chicxulub.stand.rise.state);
    // the shore stands on the map's own coast
    expect((await R()).at.dDeg).toBeGreaterThan(8.9); expect((await R()).at.dDeg).toBeLessThan(9.3);
    // what lies in front of the shore, seen from 60 m, is water (as one wide flat strip it once hung 70 m under the curved sea bed, and one saw sand)
    const sea = await from(page, 60, { boxes: [[0.1, 0.5, 0.9, 0.9]] }); expect(sea.boxes[0].b).toBeGreaterThan(1.3 * sea.boxes[0].r); await page.evaluate(() => window.__chicxulub.stand.rise.goTo(0, { instant: true }));
    // zooming in on the ground is the lens, not the height; zooming out goes up, and in again comes down
    const wheel = (dy) => page.evaluate((dy) => document.getElementById('chx-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: dy, bubbles: true, cancelable: true })), dy);
    await wheel(-200); expect((await R()).u).toBe(0); await wheel(200); await wheel(400); const up = await R(); expect(up.u).toBeGreaterThan(0); await wheel(300); expect((await R()).u).toBeGreaterThan(up.u); for (let i = 0; i < 8; i++) await wheel(-600); expect((await R()).u).toBe(0);
    // the scale, by hand and by its marks
    await page.evaluate(() => { const el = document.getElementById('chx-height-range'); el.value = 0.6; el.dispatchEvent(new Event('input', { bubbles: true })); }); expect((await R()).u).toBeCloseTo(0.6, 2); await expect(page.locator('#chx-watch')).toHaveAttribute('data-up', '1');
    await page.click('#chx-height-marks button[data-id=space]'); expect((await R()).heightM).toBeCloseTo(100000, -2); await expect(page.locator('#chx-stage-phase b')).toHaveText('The edge of space');
    const labels = await page.evaluate(() => { const b = [...document.querySelectorAll('#chx-height-marks button:not([data-bare])')].map((x) => x.getBoundingClientRect()).sort((p, q) => p.top - q.top); let clash = 0; for (let i = 1; i < b.length; i++) if (b[i].top < b[i - 1].bottom - 3) clash++; return { n: b.length, clash }; }); expect(labels.n).toBeGreaterThan(4); expect(labels.clash).toBe(0);
    // from 40 km over the shore the edge of the crater's scene, 600 km off, lies on the sea; left flat it stands over it (the control; a few dozen pixels, but on the horizon)
    const strip = (o) => page.evaluate(async (bend) => { const C = window.__chicxulub, S = C.stand; C.stage.setBend(bend); S.ground.renderNow(); const cv = document.getElementById('chx-stage'), img = new Image(); img.src = cv.toDataURL('image/png'); await img.decode(); C.stage.setBend(true); const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0); return [...g.getImageData(0, 0, img.width, img.height).data].filter((_, i) => i % 4 === 1); }, o);
    await from(page, 40000); const laid = await strip(true), flat = await strip(false), again = await strip(true); let diff = 0, noise = 0; for (let i = 0; i < laid.length; i++) { if (Math.abs(laid[i] - flat[i]) > 2) diff++; if (Math.abs(laid[i] - again[i]) > 2) noise++; } expect(noise).toBe(0); expect(diff).toBeGreaterThan(200);
    // India: the climb still ends with the place and the crater both on the side one sees
    await page.evaluate(() => { window.__chicxulub.stand.choose({ place: 'deccan' }); window.__chicxulub.setStageTime(600); }); expect((await R()).u).toBe(0); const t = await from(page, 0); expect(t.state.at.dDeg).toBeGreaterThan(120); expect(t.lum).toBeGreaterThan(3); await expect(page.locator('#chx-stage-phase')).toContainText('Down there at the Deccan');
    expect(errors).toEqual([]);
});

test('on a phone the scale stands clear of the small view and nothing runs off the page', async ({ page }) => {
    test.setTimeout(180_000); await page.setViewportSize({ width: 390, height: 844 });
    const errors = await stand(page, 'tanis', 'evening', 1140); await from(page, 1000);
    const g = await page.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), a = r('#chx-height'), o = r('#chx-overview'), s = r('#chx-stage'), c = r('#chx-stage-phase b'), b = r('#chx-height-range'); return { gap: a.top - o.bottom, inside: a.right <= s.right + 1 && b.height > 90, words: b.bottom <= c.top + 14, wide: document.documentElement.scrollWidth - innerWidth }; });
    expect(g.gap).toBeGreaterThanOrEqual(0); expect(g.inside).toBe(true); expect(g.words).toBe(true); expect(g.wide).toBeLessThanOrEqual(0); expect(errors).toEqual([]);
});
