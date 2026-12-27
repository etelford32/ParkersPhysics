/**
 * chicxulub.html — what a visitor sees first: the 3-D view at the top with the same moment from far away beside it
 * (stage.js setOverview), everything needed to run it on one screen, and the long explanations folded.
 */
import { test, expect } from '@playwright/test';
const NOISE = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i;
async function boot(page, query = '') {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.test(m.text())) errors.push(m.text()); });
    await page.goto(`/chicxulub.html${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__chicxulub?.stageReady, null, { timeout: 120_000 });
    await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    return errors;
}
/** The far view's own pixels: how much of it is planet (not black), how much is glowing orange, and where that orange is. */
const farPixels = (page) => page.evaluate(() => {
    const cv = document.getElementById('chx-overview'), g = cv.getContext('2d'), W = cv.width, H = cv.height, d = g.getImageData(0, 0, W, H).data; let lit = 0, hot = 0, x = 0, y = 0;
    for (let i = 0; i < W * H; i++) { const r = d[4 * i], b = d[4 * i + 2], s = r + d[4 * i + 1] + b; if (s > 60) lit++; if (r > 150 && r > 2 * b) { hot++; x += i % W; y += Math.floor(i / W); } }
    return { lit: lit / (W * H), hot: hot / (W * H), x: hot ? x / hot / W : null, y: hot ? y / hot / H : null };
});
const frames = (page, n) => page.waitForFunction((k) => window.__chicxulub.stage.overview.frames >= k, n, { timeout: 60_000 });

for (const [w, h] of [[1440, 900], [1280, 720]]) test(`first screen at ${w}×${h}: title, buttons, both views, slider and its marks, before anything else`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize({ width: w, height: h });
    const errors = await boot(page);
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    const r = await page.evaluate(() => { const b = (q) => { const x = document.querySelector(q).getBoundingClientRect(); return { l: x.left, t: x.top, r: x.right, b: x.bottom, w: x.width, h: x.height }; }; return { h1: document.querySelector('h1').getBoundingClientRect().bottom, first: document.querySelector('#chx-app > section').id, stage: b('#chx-stage'), far: b('#chx-overview'), side: b('#chx-side'), marks: b('#chx-clock-marks'), play: b('#chx-play'), over: document.documentElement.scrollWidth - innerWidth, y: scrollY }; });
    expect(r.first).toBe('chx-watch'); expect(r.y).toBe(0); expect(r.over).toBeLessThanOrEqual(0);
    expect(r.h1).toBeLessThan(r.play.t + 1); expect(r.marks.b).toBeLessThanOrEqual(h + 2);
    expect(r.stage.h).toBeGreaterThan(0.45 * h); expect(r.far.l).toBeGreaterThan(r.stage.r); expect(r.side.b).toBeLessThanOrEqual(r.stage.b + 2);           // side by side, and the numbers never push the slider down
    expect(errors).toEqual([]);
});

test('the far view is the whole planet at the same moment: the ring of falling rock grows on it, it turns under a drag, and a press swaps the two', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page);
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.waitForFunction(() => window.__chicxulub.landState === 'loaded', null, { timeout: 60_000 }); await frames(page, 2);
    const at = async (t) => { const n = await page.evaluate((x) => { const c = window.__chicxulub, k = c.stage.overview.frames; c.setStageTime(x); return k; }, t); await frames(page, n + 1); return farPixels(page); };
    const calm = await at(-5), early = await at(450), later = await at(850);
    expect(calm.lit).toBeGreaterThan(0.35); expect(calm.lit).toBeLessThan(0.75);                                     // a whole globe with sky round it
    expect(calm.hot).toBeLessThan(0.002); expect(early.hot).toBeGreaterThan(0.01); expect(later.hot).toBeGreaterThan(1.4 * early.hot);
    const o = await page.evaluate(() => window.__chicxulub.stage.overview); expect(o.shows).toBe('planet'); expect(Math.hypot(o.impact.x - later.x, o.impact.y - later.y)).toBeLessThan(0.12);      // round the impact
    await expect(page.locator('#chx-over-key')).toContainText('falling rock'); await expect(page.locator('#chx-over-title')).toHaveText('The whole planet');
    // the large view was not disturbed: still the crater, drawn over the whole canvas (the far view is made in a corner of it)
    const whole = await page.evaluate(() => { const c = window.__chicxulub; c.stage.renderNow(); const cv = document.getElementById('chx-stage'), g = new OffscreenCanvas(cv.width, cv.height).getContext('2d'); g.drawImage(cv, 0, 0); const a = (x, y) => { const d = g.getImageData(Math.round(x * cv.width), Math.round(y * cv.height), 20, 20).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / 400; }; return [a(0.05, 0.7), a(0.9, 0.7)]; });
    expect(whole[1]).toBeGreaterThan(0.3 * whole[0]); expect(whole[0]).toBeGreaterThan(0.3 * whole[1]);
    // drag it round
    const bb = await page.locator('#chx-overview').boundingBox(), n0 = o.frames; await page.mouse.move(bb.x + bb.width * 0.3, bb.y + bb.height * 0.5); await page.mouse.down(); await page.mouse.move(bb.x + bb.width * 0.7, bb.y + bb.height * 0.5, { steps: 5 }); await page.mouse.up(); await frames(page, n0 + 1);
    const turned = await page.evaluate(() => window.__chicxulub.stage.overview); expect(turned.shows).toBe('planet'); expect(turned.impact.x).toBeGreaterThan(o.impact.x + 0.15);
    // a press that does not move swaps them: the planet large, the crater small
    await page.mouse.click(bb.x + bb.width * 0.5, bb.y + bb.height * 0.5); await page.waitForFunction(() => window.__chicxulub.stage.overview.shows === 'crater' && !window.__chicxulub.stage.state.flying, null, { timeout: 60_000 });
    await expect(page.locator('#chx-over-title')).toHaveText('Close in, at the crater'); await expect(page.locator('#chx-follow')).toHaveAttribute('aria-pressed', 'false');
    // the whole globe is in the large view, clear of its edges
    const edge = await page.evaluate(() => { const c = window.__chicxulub.stage, p = c.probe(), R = 6371, d = Math.hypot(p.camera[0], p.camera[1] + R, p.camera[2]); return { half: Math.asin(R / d) * 180 / Math.PI }; }); expect(edge.half).toBeLessThan(19); expect(edge.half).toBeGreaterThan(12);
    await page.click('#chx-over-swap'); await page.waitForFunction(() => window.__chicxulub.stage.overview.shows === 'planet', null, { timeout: 60_000 });
    expect(errors).toEqual([]);
});

test('the long explanations are folded, say what they hold, and open on demand or when a link points into one', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = await boot(page);
    const s = await page.evaluate(() => { const all = [...document.querySelectorAll('.chx-more')]; return { n: all.length, open: all.filter((d) => d.open).length, nameless: all.filter((d) => d.querySelector('summary').textContent.trim().length < 5).length, empty: all.filter((d) => d.textContent.trim().length < d.querySelector('summary').textContent.trim().length + 40).map((d) => d.querySelector('summary').textContent), words: document.getElementById('chx-app').innerText.match(/\S+/g).length }; });
    expect(s.n).toBeGreaterThan(30); expect(s.open).toBe(0); expect(s.nameless).toBe(0); expect(s.empty).toEqual([]);
    expect(s.words).toBeLessThan(4500);                                                                              // 13,500 with everything open
    // what must not be hidden stays in sight: what is computed, borrowed and sketched, and the credit
    const truth = page.locator('.chx-truth.chx-far'); await expect(truth).toBeVisible(); await expect(truth).toContainText('Sketched:'); await expect(truth).toContainText('Collins et al. 2020'); await expect(truth).toContainText('CC BY 4.0');
    await expect(page.locator('#chx-evidence-sum')).toContainText('written from memory');
    const fold = page.locator('.chx-more', { hasText: 'The air, and what glows' }).first(); await expect(page.locator('#chx-air-fine')).toBeHidden(); await fold.locator('summary').click(); await expect(page.locator('#chx-air-fine')).toBeVisible();
    // a deeper chart is already drawn when its fold opens
    await page.evaluate(() => { location.hash = '#chx-vx-h'; }); await expect(page.locator('#chx-vx')).toBeVisible(); expect((await page.locator('#chx-vx svg').boundingBox()).width).toBeGreaterThan(300);
    expect(errors).toEqual([]);
});

test('on a phone: the picture under the title with the planet in its corner, then the slider, then the buttons; nothing overflows, no two marks overlap', async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize({ width: 390, height: 844 });
    const errors = await boot(page);
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await frames(page, 1);
    const s = await page.evaluate(() => {
        const r = (q) => document.querySelector(q).getBoundingClientRect(), a = r('#chx-stage'), o = r('#chx-overview'), box = [...document.querySelectorAll('#chx-clock-marks button')].filter((b) => !b.dataset.bare).map((b) => ({ id: b.dataset.ev, r: b.getBoundingClientRect() })), hits = [];
        for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) { const p = box[i].r, q = box[j].r; if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) hits.push(`${box[i].id}/${box[j].id}`); }
        return { over: document.documentElement.scrollWidth - innerWidth, inside: o.left > a.left && o.right <= a.right && o.top >= a.top && o.bottom < a.top + a.height * 0.4, top: a.top, slider: r('#chx-time').bottom, play: r('#chx-play').top, hits, named: box.map((b) => b.id), note: r('#chx-stage-note').right <= o.left + 1 };
    });
    expect(s.over).toBeLessThanOrEqual(0); expect(s.inside).toBe(true); expect(s.top).toBeLessThan(300); expect(s.slider).toBeLessThan(844); expect(s.play).toBeGreaterThan(s.slider); expect(s.hits).toEqual([]); expect(s.named).toContain('contact'); expect(s.named).toContain('dark'); expect(s.note).toBe(true);
    expect(errors).toEqual([]);
});

test('the Layers menu holds what is drawn and closes on Escape and on a press elsewhere', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = await boot(page);
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await expect(page.locator('#chx-sea')).toBeHidden(); await page.click('#chx-layers > summary'); await page.click('#chx-sea');
    expect(await page.evaluate(() => window.__chicxulub.stage.state.sea)).toBe(false); await page.keyboard.press('Escape'); await expect(page.locator('#chx-sea')).toBeHidden();
    await page.click('#chx-layers > summary'); await expect(page.locator('#chx-sea')).toBeVisible(); await page.locator('#chx-top h1').click(); await expect(page.locator('#chx-sea')).toBeHidden();
    expect(errors).toEqual([]);
});
