/**
 * chicxulub.html — "Stand there": the view from the ground at a real place (js/chicxulub/stand.js, stage-ground.js,
 * stage-sound.js over the kernel witness.js, which tests/chicxulub-witness.mjs gates in node).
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
const standing = (page) => page.waitForFunction(() => window.__chicxulub.stand?.state.on && window.__chicxulub.stand.state.stripReady, null, { timeout: 120_000 });
/** Mean colour (0–255) of a box of the drawn picture, in fractions of it, at a moment, looking a given way. */
const seen = (page, t, [x0, y0, x1, y1], look = null) => page.evaluate(async ([t, x0, y0, x1, y1, look]) => {
    const c = window.__chicxulub; if (t != null) c.setStageTime(t); if (look) c.stand.ground.look(...look); c.stand.ground.renderNow();
    const cv = document.getElementById('chx-stage'), url = cv.toDataURL('image/png'), img = new Image(); img.src = url; await img.decode();
    const o = new OffscreenCanvas(img.width, img.height), g = o.getContext('2d'); g.drawImage(img, 0, 0);
    const X = Math.round(x0 * img.width), Y = Math.round(y0 * img.height), w = Math.round((x1 - x0) * img.width), h = Math.round((y1 - y0) * img.height), d = g.getImageData(X, Y, w, h).data;
    let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; return { r: r / n, g: gg / n, b: b / n, lum: (0.2126 * r + 0.7152 * gg + 0.0722 * b) / n };
}, [t, x0, y0, x1, y1, look]);
const SKY = [0.3, 0.03, 0.7, 0.3];

test('step onto the ground at Tanis and back: the page lends its canvas, slider and Play, and gets them back', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page);
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.evaluate(() => window.__chicxulub.setStageTime(200));
    const before = await page.evaluate(() => ({ slider: document.getElementById('chx-time').value, note: document.getElementById('chx-stage-note').textContent }));
    await expect(page.locator('#chx-stand-bar')).toBeHidden(); await expect(page.locator('#chx-view')).toBeVisible();
    await page.click('#chx-stand'); await standing(page);
    await expect(page.locator('#chx-stand-card')).toBeVisible(); await expect(page.locator('#chx-stand-card h3')).toHaveText('Stand at Tanis');
    await expect(page.locator('#chx-view')).toBeHidden(); await expect(page.locator('#chx-clock-marks')).toBeHidden(); await expect(page.locator('#chx-stand-bar')).toBeVisible();
    // the words are the kernel's events, one mark each
    const w = await page.evaluate(() => { const c = window.__chicxulub, s = c.stand; return { ids: s.wit.events.map((e) => e.id), marks: [...document.querySelectorAll('#chx-stand-marks button')].map((b) => b.dataset.ev), check: document.getElementById('chx-stand-check').textContent, audio: s.state.sound.audio, url: location.search }; });
    // the far view stays beside the ground, turned so that the reader and the impact both show, and marks the reader
    const far = await page.evaluate(() => window.__chicxulub.stage.overview); expect(far.shows).toBe('planet'); expect(far.you.facing).toBeGreaterThan(0.5); expect(far.impact.facing).toBeGreaterThan(0.5); expect(far.you.y).toBeLessThan(far.impact.y);      // Tanis is north of it
    await expect(page.locator('#chx-over-key')).toContainText('you'); await expect(page.locator('#chx-over-swap')).toBeHidden();
    // the buttons, the picture, the slider and its marks are on one laptop screen
    const fit = await page.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return r('#chx-stand-marks').bottom - r('#chx-play').top; }); expect(fit).toBeLessThan(720 - 50);
    expect(w.marks).toEqual(w.ids); expect(w.url).toContain('stand=tanis'); expect(w.audio).toBe('none');                    // no sound engine until it is asked for
    expect(w.check).toMatch(/at 6, 10 and 13 minutes after impact, and rock reaching the top of the air from 13 to 25 minutes.*gets 5\.7, 10\.4 and 13\.6 minutes, and 12\.9 to 24\.8/);
    await page.click('#chx-stand-mute'); await expect(page.locator('#chx-stand-card')).toBeHidden();
    await page.waitForFunction(() => window.__chicxulub.state.W.t > -8, null, { timeout: 60_000 });                          // the clock runs
    expect(await page.evaluate(() => window.__chicxulub.stand.state.sound.audio)).toBe('none');
    await page.click('#chx-play');
    // a mark sets the clock to the kernel's time and puts up its words and its numbers
    await page.click('#chx-stand-marks button[data-ev=sky]');
    const at = await page.evaluate(() => { const c = window.__chicxulub, e = c.stand.wit.events.find((x) => x.id === 'sky'), a = c.stand.wit.at(c.state.W.t); return { t: c.state.W.t, want: e.t, title: document.querySelector('#chx-stage-phase b').textContent, wantTitle: e.title, kv: document.getElementById('chx-stage-kv').innerText, lo: (a.heat.loWm2 / 1000).toFixed(1) }; });
    expect(Math.abs(at.t - at.want)).toBeLessThan(0.1); expect(at.title).toBe(at.wantTitle); expect(at.kv).toContain(`${at.lo}–15 kW/m²`); expect(at.kv).toContain('it takes 2.5 hours');
    // the next thing that happens
    await page.click('#chx-stand-next'); expect(await page.evaluate(() => window.__chicxulub.stand.state.event)).toBe('surge');
    // real time: one second is one second
    await page.click('#chx-stand-pace button[data-v=real]'); await expect(page.locator('#chx-stage-note')).toContainText('real time');
    const run = await page.evaluate(async () => { const c = window.__chicxulub, t0 = c.state.W.t, w0 = performance.now(); c.setPlaying(true); await new Promise((r) => setTimeout(r, 2500)); c.setPlaying(false); return { model: c.state.W.t - t0, wall: (performance.now() - w0) / 1000 }; });
    expect(run.model).toBeGreaterThan(0.1); expect(run.model).toBeLessThanOrEqual(run.wall + 0.2);
    // back in the air, where the reader left off
    await page.click('#chx-stand');
    const after = await page.evaluate(() => ({ slider: document.getElementById('chx-time').value, note: document.getElementById('chx-stage-note').textContent, t: window.__chicxulub.state.W.t, url: location.search }));
    expect(after.slider).toBe(before.slider); expect(after.t).toBeCloseTo(200, 6); expect(after.url).toBe('');
    expect(await page.evaluate(() => window.__chicxulub.stage.overview.you)).toBe(null);
    await expect(page.locator('#chx-stand-bar')).toBeHidden(); await expect(page.locator('#chx-view')).toBeVisible(); await expect(page.locator('#chx-stage-phase b')).not.toHaveText(at.title);
    await page.click('#chx-view button[data-v=planet]');                                                                    // its own cameras answer again
    expect(errors).toEqual([]);
});

test('what is drawn is what is reckoned: noon goes dark as the rock covers the Sun, and the sky then burns, each gone with its cause', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page, '?stand=tanis&hour=midday');
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await standing(page);
    const noon = await seen(page, -5, SKY, [0, 20]), dark = await seen(page, 520, SKY, [0, 20]);
    expect(noon.lum).toBeGreaterThan(110); expect(noon.b).toBeGreaterThan(noon.r); expect(dark.lum).toBeLessThan(0.45 * noon.lum);
    expect(await page.evaluate(() => document.querySelector('#chx-stage-phase b').textContent)).toBe('The first tremor');    // (the Sun went first)
    // negative control: the same moment with no rock overhead is still noon
    await page.evaluate(() => window.__chicxulub.stand.ground.setCloud(false)); const clear = await seen(page, null, SKY, [0, 20]); expect(clear.lum).toBeGreaterThan(0.9 * noon.lum);
    await page.evaluate(() => window.__chicxulub.stand.ground.setCloud(true));
    const burn = await seen(page, 1130, SKY, [0, 30]); expect(burn.r).toBeGreaterThan(130); expect(burn.r).toBeGreaterThan(2.5 * burn.b);
    await page.evaluate(() => window.__chicxulub.stand.ground.setGlow(false)); const cold = await seen(page, null, SKY, [0, 30]); expect(cold.lum).toBeLessThan(0.5 * burn.lum); expect(cold.r).toBeLessThan(1.3 * cold.b);
    await page.evaluate(() => window.__chicxulub.stand.ground.setGlow(true));
    // while the clock runs the rock's picture is made a few rows a frame: the light it ends with is the kernel's own
    const live = await page.evaluate(async () => { const c = window.__chicxulub; c.setStageTime(150); c.setPlaying(true); await new Promise((r) => setTimeout(r, 1500)); for (let k = 0; k < 100 && !(c.stand.ground.now.t > 150); k++) await new Promise((r) => setTimeout(r, 200)); const a = c.stand.ground.now, want = c.stand.wit.at(a.t); const out = { t: a.t, lux: a.lux, cover: a.cover, wantLux: want.lux, wantCover: want.cover }; c.setPlaying(false); return out; });
    expect(live.t).toBeGreaterThan(150); expect(live.cover).toBeGreaterThan(0.01); expect(live.cover).toBeCloseTo(live.wantCover, 6); expect(live.lux / live.wantLux).toBeCloseTo(1, 6);
    // the blast: trees stand before it and lean away from the crater after it
    const lean = await page.evaluate(async () => { const c = window.__chicxulub, b = c.stand.wit.blast, shot = (t) => { c.setStageTime(t); c.stand.ground.look(54, 6); c.stand.ground.renderNow(); return document.getElementById('chx-stage').toDataURL(); }; const a = shot(b.arrivalS - 30), z = shot(b.arrivalS + 20); return { same: a === z, wind: c.stand.wit.at(b.arrivalS + 20).blast.windMs }; });
    expect(lean.same).toBe(false); expect(lean.wind).toBeGreaterThan(35);
    expect(errors).toEqual([]);
});

test('the Gulf shore at night: a second sun over the sea, and then the sea', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page, '?stand=gulf&hour=night');
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await standing(page);
    const HORIZON = [0.46, 0.5, 0.54, 0.58], quiet = await seen(page, 5, HORIZON, [0, 9]), fire = await seen(page, 60, HORIZON, [0, 9]);
    expect(quiet.lum).toBeLessThan(60); expect(fire.lum).toBeGreaterThan(170); expect((await seen(page, 60, [0.02, 0.05, 0.12, 0.2], [0, 9])).lum).toBeLessThan(90);
    expect(await page.evaluate(() => window.__chicxulub.stand.state.view.under)).toBe(false);
    await page.evaluate(() => window.__chicxulub.setStageTime(6000));
    expect(await page.evaluate(() => window.__chicxulub.stand.state.view.under)).toBe(true);
    expect(await page.locator('#chx-stage-kv').innerText()).toContain('you are under it');
    // the far view runs on the ground's clock: the tsunami is on it
    expect(await page.evaluate(() => window.__chicxulub.stage.state.t)).toBe(6000); await expect(page.locator('#chx-over-key')).toContainText('tsunami');
    // choosing another place starts that place's story, and only what can happen there
    await page.click('#chx-stand-place button[data-v=deccan]');
    const s = await page.evaluate(() => { const c = window.__chicxulub; return { place: c.stand.state.place, hour: c.stand.state.hour, t: c.state.W.t, ids: c.stand.wit.events.map((e) => e.id), url: location.search }; });
    expect(s.place).toBe('deccan'); expect(s.hour).toBe('night'); expect(s.t).toBe(-12); expect(s.ids).not.toContain('sea'); expect(s.url).toContain('stand=deccan');
    expect(errors).toEqual([]);
});

test('the camera turns to what happens until the reader looks for themselves; the ground shakes the view unless less motion is asked for', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page, '?stand=tanis&hour=midday');
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await standing(page); await page.evaluate(() => { document.getElementById('chx-stand-card').hidden = true; document.getElementById('chx-stage').scrollIntoView({ block: 'center' }); });
    const pose = () => page.evaluate(() => ({ yaw: window.__chicxulub.stand.state.view.yaw, pitch: window.__chicxulub.stand.state.view.pitch, follow: document.getElementById('chx-follow').getAttribute('aria-pressed') }));
    const start = await pose(); await page.click('#chx-stand-marks button[data-ev=sky]'); const sky = await pose(); expect(sky.pitch).toBeGreaterThan(start.pitch + 8);
    await page.evaluate(() => document.getElementById('chx-theatre').scrollIntoView({ block: 'start' }));
    const bb = await page.locator('#chx-stage').boundingBox(); await page.mouse.move(bb.x + bb.width * 0.3, bb.y + bb.height * 0.4); await page.mouse.down(); await page.mouse.move(bb.x + bb.width * 0.6, bb.y + bb.height * 0.45, { steps: 6 }); await page.mouse.up();
    const own = await pose(); expect(Math.abs(own.yaw - sky.yaw)).toBeGreaterThan(8); expect(own.follow).toBe('false');
    await page.click('#chx-stand-marks button[data-ev=blast]'); const kept = await pose(); expect(kept.yaw).toBeCloseTo(own.yaw, 6); expect(kept.pitch).toBeCloseTo(own.pitch, 6);
    await page.click('#chx-follow'); await page.waitForFunction((y) => Math.abs(window.__chicxulub.stand.state.view.yaw - y) > 5, own.yaw, { timeout: 30_000 });
    // the keys turn the head too
    await page.focus('#chx-stage'); const k0 = await pose(); await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(300); expect((await pose()).yaw).not.toBeCloseTo(k0.yaw, 3);
    // shaking: the strongest waves tilt the picture away from where the reader is looking; switched off, it stands still
    const tilt = (on) => page.evaluate((on) => { const c = window.__chicxulub, g = c.stand.ground; g.setShake(on); let most = 0; for (let k = 1; k < 8; k++) { c.setStageTime(c.stand.wit.w.arrivalS + (0.3 + 0.03 * k) * c.stand.wit.w.trainS); g.renderNow(); most = Math.max(most, Math.abs(g.state.tilt[1]), Math.abs(g.state.tilt[0] - g.state.pitch * Math.PI / 180)); } return most * 180 / Math.PI; }, on);
    expect(await tilt(true)).toBeGreaterThan(0.2); expect(await tilt(false)).toBeLessThan(1e-9);
    expect(errors).toEqual([]);
});

test('sound: nothing until it is asked for, the blast once and on time, and silence when paused or left', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await boot(page, '?stand=tanis&hour=midday');
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await standing(page);
    const snd = () => page.evaluate(() => window.__chicxulub.stand.state.sound);
    expect((await snd()).audio).toBe('none'); await expect(page.locator('#chx-stand-sound')).toHaveText('Sound off');
    await page.click('#chx-stand-loud'); await page.waitForFunction(() => window.__chicxulub.stand.state.sound.on, null, { timeout: 30_000 });
    await expect(page.locator('#chx-stand-sound')).toHaveText('Sound on'); expect((await snd()).playing).toBe(true); expect((await snd()).gains.rumble).toBe(0); expect((await snd()).hits).toBe(0);
    // run across the moment the blast arrives, in real time
    await page.click('#chx-play'); await page.click('#chx-stand-pace button[data-v=real]');
    await page.evaluate(() => { const c = window.__chicxulub; c.setStageTime(c.stand.wit.blast.arrivalS - 0.6); }); expect((await snd()).gains.wind).toBe(0); expect((await snd()).playing).toBe(false);
    await page.click('#chx-play'); await page.waitForFunction(() => window.__chicxulub.stand.state.sound.hits === 1 && window.__chicxulub.stand.state.sound.gains.wind > 0.1, null, { timeout: 40_000 });
    await page.waitForTimeout(600); expect((await snd()).hits).toBe(1);
    await page.click('#chx-play'); expect((await snd()).playing).toBe(false);
    await page.click('#chx-stand-sound'); expect((await snd()).on).toBe(false); await page.click('#chx-stand-sound'); expect((await snd()).on).toBe(true);
    await page.click('#chx-stand'); await page.waitForFunction(() => window.__chicxulub.stand.state.sound.audio === 'suspended', null, { timeout: 20_000 });
    expect(errors).toEqual([]);
});

test('on a phone the picture comes first, nothing overflows and no two marks overlap', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = await boot(page, '?stand=tanis&hour=evening');
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await standing(page);
    const s = await page.evaluate(() => {
        const c = window.__chicxulub, r = (q) => document.querySelector(q).getBoundingClientRect(), box = [...document.querySelectorAll('#chx-stand-marks button')].filter((b) => !b.dataset.bare).map((b) => ({ id: b.dataset.ev, r: b.getBoundingClientRect() }));
        const hits = []; for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) { const a = box[i].r, b = box[j].r; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) hits.push(`${box[i].id}/${box[j].id}`); }
        c.setStageTime(c.stand.wit.w.arrivalS + 0.4 * c.stand.wit.w.trainS);
        return { over: document.documentElement.scrollWidth - innerWidth, stageTop: r('#chx-stage').top, playTop: r('#chx-play').top, clockTop: r('#chx-time').top, hits, named: box.length, still: c.stand.state.view.still, card: document.querySelector('#chx-stand-card p').textContent };
    });
    expect(s.over).toBeLessThanOrEqual(0); expect(s.stageTop).toBeLessThan(s.clockTop); expect(s.clockTop).toBeLessThan(s.playTop); expect(s.hits).toEqual([]); expect(s.named).toBeGreaterThanOrEqual(6);
    expect(s.still).toBe(true); expect(s.card).toContain('will not shake');
    expect(errors).toEqual([]);
});

test('when the ground view cannot load, the button says so and the rest of the page goes on', async ({ page }) => {
    test.setTimeout(120_000);
    await page.route('**/js/chicxulub/stage-ground.js', (r) => r.fulfill({ status: 404, body: '' }));
    const errors = await boot(page);
    if (!(await page.evaluate(() => !!window.__chicxulub.stage))) return;
    await page.click('#chx-stand'); await expect(page.locator('#chx-stand')).toHaveText('The ground view did not start', { timeout: 30_000 });
    await expect(page.locator('#chx-view')).toBeVisible(); await expect(page.locator('#chx-stand-bar')).toBeHidden();
    await page.evaluate(() => window.__chicxulub.setStageTime(30)); await expect(page.locator('#chx-stage-clock')).toContainText('30'); expect(errors).toEqual([]);
});
