/**
 * chicxulub.html — The film: one Play through every view of the page (js/chicxulub/film-view.js over film.js). The running order, its
 * words and its cameras are gated in node (tests/chicxulub-film.mjs); this file reads the pictures and the controls, and holds PLAY
 * itself to its pace on a fast screen.
 */
import { test, expect } from '@playwright/test';
test.describe.configure({ mode: 'parallel' });
const EXTERNAL = /supabase|jsdelivr|googleapis|gstatic|Failed to load resource|net::ERR|favicon/i;
async function boot(page, query = '') {
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(m.text()); });
    await page.goto(`/chicxulub.html${query}`, { waitUntil: 'domcontentloaded' }); await page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
    await page.waitForFunction(() => window.__chicxulub?.stageReady, null, { timeout: 120_000 }); if (query.includes('film')) await page.waitForFunction(() => window.__chicxulub.film?.state.ready && !document.getElementById('chx-film-loud').disabled, null, { timeout: 120_000 });
    return errors;
}
/** Go to second f of the film (paused) and read the picture: mean colour of the frame's middle, and how much is in it. */
const at = (page, f) => page.evaluate(async (f) => {
    const F = window.__chicxulub.film, r = document.getElementById('chx-time'); r.value = f / F.film.durationS; r.dispatchEvent(new Event('input')); await new Promise((q) => setTimeout(q, 60)); F.setTime(f);
    const c = document.getElementById('chx-stage'), k = document.createElement('canvas'); k.width = 96; k.height = 48; const g = k.getContext('2d'); F.repaint(); g.drawImage(c, 0, 0, 96, 48);
    const d = g.getImageData(0, 0, 96, 36).data, m = [0, 0, 0]; let v = 0, white = 0; const n = d.length / 4; for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) m[j] += d[i + j] / n; for (let i = 0; i < d.length; i += 4) { v += Math.abs(d[i] - m[0]) + Math.abs(d[i + 1] - m[1]) + Math.abs(d[i + 2] - m[2]); if (Math.min(d[i], d[i + 1], d[i + 2]) > 175) white++; }
    const s = F.state; return { id: s.id, group: s.group, line: s.line, rgb: m, spread: v / n / 3, white: white / n, gains: s.sound.gains, music: s.sound.score?.name ?? null };
}, f);
const START = (page) => page.evaluate(() => Object.fromEntries(window.__chicxulub.film.film.shots.map((s) => [s.id, s.startS])));

test('one Play, four pictures: the sky goes dark and then burns, the land freezes, and nothing is heard where nothing could be', async ({ page }) => {
    test.setTimeout(240_000); const errors = await boot(page, '?film=1'), S = await START(page), sum = (p) => p.rgb[0] + p.rgb[1] + p.rgb[2];
    await expect(page.locator('#chx-film-start')).toBeVisible(); await expect(page.locator('#chx-overview')).toBeHidden(); await expect(page.locator('#chx-stand')).toBeHidden(); await expect(page.locator('#chx-film-marks button')).toHaveCount(await page.evaluate(() => window.__chicxulub.film.film.shots.length));
    const wide = await page.evaluate(() => document.getElementById('chx-stage').clientWidth / document.getElementById('chx-theatre').clientWidth); expect(wide).toBeGreaterThan(0.97);
    const fit = await page.evaluate(() => [document.getElementById('chx-play').getBoundingClientRect().top, document.getElementById('chx-film-marks').getBoundingClientRect().bottom, innerHeight]); expect(fit[0], 'Play, the picture and the marks on one screen').toBeGreaterThan(40); expect(fit[1]).toBeLessThanOrEqual(fit[2] + 2);
    const p = {}; for (const [k, f] of Object.entries({ fall: S.fall + 10, strike: S.strike + 5, cut: S.collapse + 9, day: S.dusk + 3, dark: S.dusk + 11.5, burn: S.fire + 8, round: S.round + 5, frozen: S.coldest + 3, before: S.dark + 0.6, later: S.sun + 12, stone: S.stone + 6, today: S.today + 3, groove: S.today + 11, hole: S.core + 10 })) p[k] = await at(page, f);
    console.log(Object.entries(p).map(([k, q]) => `${k}: ${q.rgb.map((x) => x.toFixed(0)).join('/')} spread ${q.spread.toFixed(0)} white ${(100 * q.white).toFixed(0)} %`).join('\n'));
    for (const [k, q] of Object.entries(p)) expect(q.spread, `${k} is a picture, not a blank`).toBeGreaterThan(3);
    expect(sum(p.dark), 'the Sun is out').toBeLessThan(0.45 * sum(p.day)); expect(p.burn.rgb[0], 'the sky burns: red far over blue').toBeGreaterThan(p.burn.rgb[2] + 90); expect(p.day.rgb[0], 'control: before that it is an ordinary sky').toBeLessThan(p.day.rgb[2] + 15);
    expect(p.frozen.white, 'frozen land is white').toBeGreaterThan(p.before.white + 0.03); expect(p.groove.white, 'the ground alone is pale').toBeGreaterThan(p.today.white + 0.15);
    expect([...new Set(Object.values(p).map((q) => q.group))].sort()).toEqual(['day', 'stage', 'today', 'years']);
    // what may be heard (stage-sound.js keeps the levels whether or not this machine can play them)
    expect(p.fall.music).toBe('fall'); for (const k of ['strike', 'burn']) expect(p[k].music, `no music: ${k}`).toBeNull(); expect(Object.values(p.strike.gains).every((x) => x === 0), 'the impact is silent up here').toBe(true); expect(p.day.gains.river).toBeGreaterThan(0.05);
    // the drill's photograph, with its mark on the line the words are about
    const photo = await page.evaluate(() => { const f = document.getElementById('chx-film-photo'), i = f.querySelector('i'), m = f.querySelector('img'); return { on: f.dataset.on, src: m.getAttribute('src'), alt: m.alt, mark: !i.hidden && parseFloat(i.style.top) }; }); expect(photo.on).toBe('1'); expect(photo.src).toContain('contact-617'); expect(photo.alt).toContain('Photograph'); expect(photo.mark).toBeGreaterThan(38); expect(photo.mark).toBeLessThan(50);
    expect(errors).toEqual([]);
});

test('PLAY keeps its pace at 60 and 240 frames a second, and Pause and Play in one breath start one clock, not two', async ({ page }) => {
    test.setTimeout(150_000); await boot(page); await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));      // (out of sight, so that a slow renderer does not decide how many frames there are)
    const run = (hz, twice = false) => page.evaluate(async ([hz, twice]) => {
        const raf = window.requestAnimationFrame.bind(window), play = document.getElementById('chx-play'); let t = 5000, n = 0; window.__chicxulub.setStageTime(-20);
        const done = new Promise((ok) => { window.requestAnimationFrame = (cb) => { if (cb.name !== 'playTick') return raf(cb); if (++n > 14) { ok(); return 0; } const now = (t += 1000 / hz); setTimeout(() => cb(now), 0); return 0; }; }); play.click(); if (twice) { play.click(); play.click(); }
        await done; window.requestAnimationFrame = raf; const s = window.__chicxulub.state.W.s; play.click(); return { s, frames: n, loopS: 70 };
    }, [hz, twice]);
    for (const hz of [60, 240]) { const r = await run(hz), want = 13 / hz / r.loopS; expect(r.s, `${hz} frames a second`).toBeGreaterThan(0.85 * want); expect(r.s).toBeLessThan(1.1 * want); }
    const two = await run(60, true); expect(two.s, 'one clock').toBeLessThan(1.1 * 13 / 60 / 70);
    // the control: kept in the slider, as it was until 2026-12-29, the same steps are rounded away and Play stands still
    const old = await page.evaluate(() => { const r = document.getElementById('chx-time'), keep = r.value; r.value = 0; for (let i = 0; i < 120; i++) r.value = Number(r.value) + 1 / 60 / 70; const v = Number(r.value); r.value = keep; return v; }); expect(old).toBe(0);
});

test('touched, it stops and the camera is the reader’s; Play goes back to the film; it ends with a card; leaving gives the page back', async ({ page }) => {
    test.setTimeout(240_000); const errors = await boot(page, '?film=1'), S = await START(page), st = () => page.evaluate(() => { const F = window.__chicxulub.film.state, p = window.__chicxulub.stage.probe(); return { ...F, sound: null, camera: p.camera }; });
    await page.click('#chx-film-mute'); await page.waitForFunction(() => window.__chicxulub.film.state.playing && window.__chicxulub.film.state.f > 0.3, null, { timeout: 60_000 }); await expect(page.locator('#chx-film-start')).toBeHidden(); await expect(page.locator('#chx-play')).toHaveText('Pause');
    await page.click('#chx-play'); await at(page, S.round + 0.5); const own = (await st()).camera; await page.click('#chx-play'); await page.waitForTimeout(500);
    const b = await page.locator('#chx-stage').boundingBox(); await page.mouse.move(b.x + 0.4 * b.width, b.y + 0.4 * b.height); await page.mouse.down(); await page.mouse.move(b.x + 0.55 * b.width, b.y + 0.5 * b.height, { steps: 4 }); await page.mouse.up();
    let s = await st(); expect(s.playing).toBe(false); expect(s.loose).toBe(true); await expect(page.locator('#chx-film-hint')).toHaveAttribute('data-on', '1'); const far = Math.hypot(...s.camera.map((x, i) => x - own[i])); expect(far, 'the reader has turned the planet').toBeGreaterThan(1500);
    const [want, got] = await page.evaluate(async () => { const F = window.__chicxulub.film, G = window.__chicxulub.stage, play = document.getElementById('chx-play'); play.click(); for (let i = 0; i < 4; i++) await new Promise((q) => requestAnimationFrame(q)); play.click(); if (F.state.loose) throw new Error('still loose'); return [F.film.at(F.state.f, { view: G.lens }).cam.pos, G.probe().camera]; }); expect(Math.hypot(...want.map((x, i) => x - got[i])), 'back where the film was').toBeLessThan(30);
    // a mark goes to its part; the space bar stops and starts
    await page.click('#chx-film-marks [data-id="blast"]'); expect((await st()).id).toBe('blast'); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Space'); expect((await st()).playing).toBe(true); await page.keyboard.press('Space'); expect((await st()).playing).toBe(false);
    // the shock is played once, as the clock passes it
    await at(page, S.blast + 4.2); const h0 = (await st()).blasts; await page.click('#chx-play'); await page.waitForFunction((f) => window.__chicxulub.film.state.f > f, S.blast + 5.2, { timeout: 60_000 }); await page.click('#chx-play'); expect((await st()).blasts - h0).toBe(1);
    // the end
    await at(page, S.end + 7.6); await page.click('#chx-play'); await expect(page.locator('#chx-film-end')).toBeVisible({ timeout: 60_000 }); expect((await st()).playing).toBe(false); await page.click('#chx-film-stand');
    await page.waitForFunction(() => window.__chicxulub.stand?.state.on && document.getElementById('chx-watch').dataset.stand, null, { timeout: 90_000 }); expect(await page.evaluate(() => [document.getElementById('chx-watch').dataset.film ?? null, window.__chicxulub.stand.state.place, new URL(location.href).searchParams.get('film')])).toEqual([null, 'tanis', null]);
    await expect(page.locator('#chx-stand-marks button').first()).toBeAttached(); await page.click('#chx-stand'); await expect(page.locator('#chx-film')).toContainText('Watch the film'); await expect(page.locator('#chx-overview')).toBeVisible(); expect(await page.evaluate(() => window.__chicxulub.state.W.t)).toBeCloseTo(-20, 3); expect(errors).toEqual([]);
});

test('without the map of today the film closes up round the gap; with less motion asked for, the cameras stand', async ({ page }) => {
    test.setTimeout(200_000); await page.emulateMedia({ reducedMotion: 'reduce' }); await page.route('**/data/chicxulub/today.json', (r) => r.fulfill({ status: 404, body: 'no' })); await boot(page, '?film=1');
    const s = await page.evaluate(() => { const F = window.__chicxulub.film; return { ids: F.film.shots.map((x) => x.id), end: F.film.durationS, still: F.state.still }; }); expect(s.ids).not.toContain('stone'); expect(s.ids).toContain('dusk'); expect(s.ids.at(-1)).toBe('end'); expect(s.end).toBeLessThan(240); expect(s.still).toBe(true);
    const S = await START(page), cam = async (f) => { await at(page, f); return page.evaluate(() => window.__chicxulub.stage.probe().camera); }; const a = await cam(S.round + 1), b = await cam(S.round + 9), c = await cam(S.coldest + 5); expect(Math.hypot(...a.map((x, i) => x - b[i]))).toBeLessThan(1); expect(Math.hypot(...a.map((x, i) => x - c[i])), 'control: another part, another place').toBeGreaterThan(3000);
    const last = await at(page, s.end - 4); expect(last.group).toBe('stage'); expect(last.line).toContain('descends from what was left');
});

test('on a phone the picture, its words and its buttons fit', async ({ page }) => {
    test.setTimeout(150_000); await page.setViewportSize({ width: 390, height: 844 }); await boot(page, '?film=1'); const S = await START(page);
    for (const id of ['#chx-film-loud', '#chx-film-mute']) { const b = await page.locator(id).boundingBox(); expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390); expect(b.y + b.height).toBeLessThanOrEqual(844); expect(b.height).toBeGreaterThanOrEqual(32); }
    await at(page, S.away + 8); const m = await page.evaluate(() => { const q = (id) => document.getElementById(id).getBoundingClientRect(), w = q('chx-stage-wrap'), l = q('chx-film-line'), h = q('chx-film-head'); return { over: document.documentElement.scrollWidth - innerWidth, line: l.left >= w.left && l.right <= w.right && l.bottom <= w.bottom, apart: l.top - h.bottom, share: w.width / innerWidth }; });
    expect(m.over).toBeLessThanOrEqual(1); expect(m.line).toBe(true); expect(m.apart).toBeGreaterThan(80); expect(m.share).toBeGreaterThan(0.84);
});
