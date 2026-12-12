// Orbit Precision Lab: the time sliders, their event markers and the stage
// layout. Every check reads the page's own state hook (window.__orbitLab) and
// compares it with what is printed or drawn, so a slider that moves one thing
// and not another fails. Published times are from memory (±2 min), as in
// tests/orbit-precision-timeline.mjs, which gates the event finder itself.
import { test, expect } from '@playwright/test';

const pin = iso => `(() => { const off = ${Date.parse(iso)} - Date.now(), now = Date.now.bind(Date); Date.now = () => now() + off; })()`;
const noBanner = page => page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });
const state = page => page.evaluate(() => window.__orbitLab.state());
const events = page => page.evaluate(() => window.__orbitLab.events());

async function bench(page, viewport) {
    if (viewport) await page.setViewportSize(viewport);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('.transport.bench-only')).toBeEnabled({ timeout: 60_000 });
    await expect(page.locator('#tl-events .ev').first()).toBeAttached();
    return errors;
}
async function liveAt(page, iso, viewport) {
    if (viewport) await page.setViewportSize(viewport);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(pin(iso));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
    await expect(page.locator('#ltl-events .ev').first()).toBeAttached();
    return errors;
}
// Mean luminance of a w×w block of the WebGL frame at CSS (x, y).
const pixels = (page, x, y, w = 6) => page.evaluate(([x, y, w]) => new Promise(done => requestAnimationFrame(() => {
    window.__orbitLab.scene3d.renderNow();                 // draw and read in one task
    const c = document.querySelector('#orbit3d canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
    const k = c.width / c.clientWidth, px = new Uint8Array(4 * w * w);
    g.readPixels(Math.round(x * k - w / 2), Math.round(c.height - y * k - w / 2), w, w, g.RGBA, g.UNSIGNED_BYTE, px);
    let s = 0; for (let i = 0; i < px.length; i += 4) s += .2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2];
    done(s / (w * w));
})), [x, y, w]);

// ─── The Sun ───

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    test(`the opening view shows the Sun, uncovered (${name}, both modes)`, async ({ page }) => {
        for (const go of [() => bench(page, viewport), () => liveAt(page, '2026-12-12T12:00:00Z', viewport)]) {
            const errors = await go();
            await expect(page.locator('.space.has-3d')).toHaveCount(1);
            await expect(page.locator('[data-view=sun]')).toHaveAttribute('aria-pressed', 'true');
            await page.waitForTimeout(1500);
            const sun = await page.evaluate(() => window.__orbitLab.scene3d.sunScreen());
            expect(sun.onScreen).toBe(true);
            await expect(page.locator('#lbl-sun')).toBeVisible();
            await expect(page.locator('#sun-edge')).toBeHidden();
            // Nothing drawn over it: the topmost element there is the 3D canvas itself
            // (until 2026-12-12 it was the hidden 2D fallback canvas, which took every drag).
            const top = await page.evaluate(({ x, y }) => {
                const r = document.querySelector('#orbit3d canvas').getBoundingClientRect();
                const e = document.elementFromPoint(r.left + x, r.top + y);
                return e?.tagName + (e?.parentElement?.id === 'orbit3d' ? ' in #orbit3d' : ' elsewhere');
            }, sun);
            expect(top).toBe('CANVAS in #orbit3d');
            // And it is drawn: the disc is near white.
            expect(await pixels(page, sun.x, sun.y)).toBeGreaterThan(200);
            expect(errors).toEqual([]);
        }
    });
}

// The Sun view HOLDS the Sun in frame while the clock runs: the benchmark
// auto-plays and the Sun moves ~1°/day around Earth, and a pose taken once at
// load lost it within seconds (2026-12-12, "I want to see the Sun in the
// default view" — the test above waited 1.5 s and never saw it go). A drag
// releases the hold, and then the same stretch of time moves the Sun across
// the frame: that is the control showing the hold is what keeps it there.
for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    test(`the Sun stays in the default view as the clock runs, until the user takes the camera (${name})`, async ({ page }) => {
        const errors = await bench(page, viewport);
        await expect(page.locator('.space.has-3d')).toHaveCount(1);
        const seek = day => page.evaluate(d => {
            const t = document.getElementById('time'); t.value = String(d * 4); t.dispatchEvent(new Event('input'));
        }, day);
        const look = async () => {
            const sun = await page.evaluate(() => window.__orbitLab.scene3d.sunScreen());
            expect(sun.onScreen).toBe(true);
            await expect(page.locator('#sun-edge')).toBeHidden();
            expect(await pixels(page, sun.x, sun.y)).toBeGreaterThan(200);
            return sun;
        };
        const seen = [];
        for (const day of [0, 8, 16, 24, 30]) { await seek(day); seen.push(await look()); }
        // Held at one place in the frame (it moves only with the label declutter's pixel or two).
        for (const p of seen) expect(Math.hypot(p.x - seen[0].x, p.y - seen[0].y)).toBeLessThan(3);
        // Switching to live mode (another date, another Sun direction) keeps it too.
        await page.click('#mode-live');
        await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
        await page.waitForTimeout(300);
        await look();
        await page.click('#mode-bench');
        await seek(0);
        const before = await look();
        // Take the camera: a drag on the canvas releases the hold and un-presses the Sun button.
        const box = await page.locator('#orbit3d canvas').boundingBox();
        const cx = box.x + box.width * .3, cy = box.y + box.height * .6;
        await page.mouse.move(cx, cy); await page.mouse.down();
        await page.mouse.move(cx + 3, cy + 1, { steps: 2 }); await page.mouse.up();
        await expect(page.locator('[data-view=sun]')).toHaveAttribute('aria-pressed', 'false');
        const held = await page.evaluate(() => window.__orbitLab.scene3d.sunScreen());
        await seek(25);
        const after = await page.evaluate(() => window.__orbitLab.scene3d.sunScreen());
        expect(Math.hypot(after.x - held.x, after.y - held.y), 'released: 25 days move the Sun across the frame').toBeGreaterThan(60);
        // And the Sun button brings the held view back.
        await page.click('[data-view=sun]');
        await page.waitForTimeout(1200);
        const back = await look();
        expect(Math.hypot(back.x - before.x, back.y - before.y)).toBeLessThan(3);
        expect(errors).toEqual([]);
    });
}

// ─── Benchmark slider ───

test('benchmark slider: the date, the distance, the chart and the 3D instant follow it', async ({ page }) => {
    const errors = await bench(page);
    await page.click('#play');                                   // pause the opening playback
    await expect.poll(async () => (await state(page)).playing).toBe(false);
    await page.locator('#time').fill('60');
    const s = await state(page);
    expect(s.index).toBe(60);
    expect(s.step).toBe(0.25);
    await expect(page.locator('#date')).toHaveText(/^16 Apr 2024, 00:00 TDB/);
    await expect(page.locator('#readout')).toContainText('day 15');
    await expect(page.locator('#time')).toHaveAttribute('aria-valuetext', /16 Apr 2024, 00:00 TDB/);
    // The 3D scene is at the same instant (TDB JD of 1 Apr 2024 + 15 d).
    expect(s.jdTdb).toBeCloseTo(2460401.5 + 15, 6);
    const d1 = await page.locator('#distance').textContent();
    await page.locator('#time').fill('61');
    await expect(page.locator('#distance')).not.toHaveText(d1);
    // The progress fill is where the thumb is.
    const p = await page.locator('#time').evaluate(el => el.style.getPropertyValue('--p'));
    expect(p).toContain('0.5083');
    expect(errors).toEqual([]);
});

test('benchmark slider: keyboard, play to the end, and replay from the start', async ({ page }) => {
    await bench(page);
    await page.click('#play');
    await page.locator('#time').fill('40');
    await page.locator('#time').focus();
    await page.keyboard.press('ArrowRight');
    expect((await state(page)).index).toBe(41);
    await page.keyboard.press('Home');
    expect((await state(page)).index).toBe(0);
    await page.keyboard.press('End');
    const s = await state(page);
    expect(s.index).toBe(s.samples - 1);
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    expect((await state(page)).playing).toBe(true);
    await page.waitForTimeout(400);
    await page.keyboard.press('Space');
    const paused = await state(page);
    expect(paused.playing).toBe(false);
    expect(paused.index).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    expect((await state(page)).index).toBe(paused.index);        // paused means paused
    // 100 d/s runs the 30-day span out in well under a second, then stops at the end.
    await page.selectOption('#speed', '100');
    await page.click('#play');
    await expect.poll(async () => (await state(page)).playing, { timeout: 10_000 }).toBe(false);
    expect((await state(page)).index).toBe(s.samples - 1);
    await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play');
    // Play at the end starts over.
    await page.selectOption('#speed', '1');
    await page.click('#play');
    await page.waitForTimeout(200);
    expect((await state(page)).index).toBeLessThan(10);
});

test('benchmark markers: the 8 April 2024 eclipse, jumping, and markers over the thumb', async ({ page }) => {
    await bench(page);
    await page.click('#play');
    const ev = await events(page);
    const kinds = new Set(ev.map(e => e.kind));
    for (const k of ['new', 'first', 'full', 'last', 'perigee', 'apogee', 'solar-eclipse']) expect(kinds.has(k)).toBe(true);
    expect(ev.filter(e => e.kind.endsWith('eclipse')).map(e => e.label)).toEqual(['Total solar eclipse']);
    const eclipse = ev.find(e => e.kind === 'solar-eclipse');
    expect(Math.abs(eclipse.utcMs - Date.parse('2024-04-08T18:17:20Z'))).toBeLessThan(120_000);
    // Clicking the marker goes there, names it, and marks it current.
    const marker = page.locator('#tl-events .ev-solar-eclipse');
    await expect(marker).toHaveAttribute('aria-label', /Total solar eclipse, 8 Apr 2024, 18:1\d TDB \(18:1\d UTC\)/);
    await marker.click();
    await expect(page.locator('#date')).toHaveText(/^8 Apr 2024, 18:1\d TDB · Total solar eclipse$/);
    await expect(marker).toHaveAttribute('aria-current', 'true');
    const s = await state(page);
    expect(Math.abs(s.index * s.step * 86400 - eclipse.t)).toBeLessThan(1);
    // , and . step through the events in order.
    await page.locator('#time').focus();
    await page.keyboard.press('Period');
    let t = (await state(page)).index * s.step * 86400;
    expect(Math.abs(t - ev[ev.findIndex(e => e.kind === 'solar-eclipse') + 1].t)).toBeLessThan(1);
    await page.keyboard.press('Comma');
    t = (await state(page)).index * s.step * 86400;
    expect(Math.abs(t - eclipse.t)).toBeLessThan(1);
    // Alignment: clicking the bare track under each marker lands on that event's sample.
    const box = await page.locator('#time').boundingBox();
    for (const m of await page.locator('#tl-events .ev').all()) {
        const b = await m.boundingBox(), e = await m.evaluate(el => el.event.t);
        await page.mouse.click(b.x + b.width / 2, box.y + box.height / 2);
        const at = (await state(page)).index, want = e / (s.step * 86400);
        expect(Math.abs(at - want), `${await m.getAttribute('aria-label')}: marker x ${(b.x + b.width / 2 - box.x).toFixed(1)} of ${box.width.toFixed(1)} px, landed on sample ${at}, event at ${want.toFixed(2)}`).toBeLessThanOrEqual(1);
    }
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`benchmark markers and scale follow the span, and never print over themselves (${viewport.width} px)`, async ({ page }) => {
        await bench(page, viewport);
        for (const [span, allowed, minCount, tick] of [
            ['30', null, 7, '6 Apr'], ['365', ['new', 'full', 'solar-eclipse', 'lunar-eclipse'], 24, '2025'], ['3652', ['solar-eclipse', 'lunar-eclipse'], 30, '2030']]) {
            await page.locator(`.settings label:has([name=days][value="${span}"])`).click();
            // Wait for THIS span's run (its sample count), not just an enabled transport.
            const want = { 30: 121, 365: 1461, 3652: 3653 }[span];
            await expect.poll(async () => (await state(page)).samples, { timeout: 120_000 }).toBe(want);
            await expect(page.locator('.transport.bench-only')).toBeEnabled();
            await expect(page.locator('#tl-events .ev').first()).toBeAttached();
            const ev = await events(page);
            expect(ev.length).toBeGreaterThanOrEqual(minCount);
            if (allowed) for (const e of ev) expect(allowed).toContain(e.kind);
            await expect(page.locator('#tl-ticks span').filter({ hasText: tick }).first()).toBeAttached();
            const boxes = await page.locator('#tl-ticks span:not([hidden])').evaluateAll(els => els.map(e => e.getBoundingClientRect()).map(r => [r.left, r.right]));
            expect(boxes.length).toBeGreaterThan(1);
            for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThan(boxes[i - 1][1]);
            const tl = await page.locator('#tl').boundingBox();
            for (const [l, r] of boxes) { expect(l).toBeGreaterThanOrEqual(tl.x - 1); expect(r).toBeLessThanOrEqual(tl.x + tl.width + 1); }
        }
    });
}

// ─── Live slider ───

test('live slider: the window\'s events, jumping to an eclipse, scrubbing, Now', async ({ page }) => {
    const errors = await liveAt(page, '2026-08-15T12:00:00Z');
    const ev = await events(page);
    const labels = ev.map(e => e.label);
    expect(labels).toContain('Total solar eclipse');
    expect(labels).toContain('Partial lunar eclipse');
    const solar = ev.find(e => e.kind === 'solar-eclipse');
    expect(Math.abs(solar.utcMs - Date.parse('2026-08-12T17:46:06Z'))).toBeLessThan(120_000);
    await page.locator('#ltl-events .ev-solar-eclipse').click();
    await expect(page.locator('#rate')).toHaveValue('0');
    await expect(page.locator('#clock')).toHaveText(/^12 Aug 2026, 17:4\d:\d\d UTC · Total solar eclipse$/);
    await expect(page.locator('#lv-phase')).toContainText('total solar eclipse on Earth');
    await expect(page.locator('#ltl-events .ev-solar-eclipse')).toHaveAttribute('aria-current', 'true');
    // Paused stays put.
    const c = await page.locator('#clock').textContent();
    await page.waitForTimeout(1200);
    await expect(page.locator('#clock')).toHaveText(c);
    // Scrubbing one day on moves the clock one day, inside the same window.
    const before = await state(page);
    const v = Number(await page.locator('#ltime').inputValue());
    await page.locator('#ltime').fill(String(v + 1440));
    const after = await state(page);
    // The slider counts whole minutes from the window's anchor.
    expect(after.simMs - after.window.anchorMs).toBe((v + 1440) * 60_000);
    expect(Math.abs(after.simMs - before.simMs - 1440 * 60_000)).toBeLessThanOrEqual(30_000);
    expect(after.window.anchorMs).toBe(before.window.anchorMs);
    await expect(page.locator('#clock')).toContainText('13 Aug 2026');
    // . jumps to the next event after the clock.
    await page.locator('#ltime').focus();
    await page.keyboard.press('Period');
    const next = ev.find(e => e.utcMs > after.simMs + 1000);
    expect(Math.abs((await state(page)).simMs - next.utcMs)).toBeLessThan(1000);
    // Now returns to the (pinned) present at real time.
    await page.click('#now');
    const now = await state(page);
    expect(now.rate).toBe(1);
    expect(Math.abs(now.simMs - Date.parse('2026-08-15T12:00:00Z'))).toBeLessThan(120_000);
    await expect(page.locator('.tl-now')).toBeVisible();
    expect(errors).toEqual([]);
});

test('live slider: the window moves with the clock, and Go to a date (with a refusal)', async ({ page }) => {
    await liveAt(page, '2026-12-12T12:00:00Z');
    // Run the clock off the end of the window: it re-centres there.
    const w0 = (await state(page)).window;
    await page.locator('#ltime').fill(await page.locator('#ltime').getAttribute('max'));
    await page.selectOption('#rate', '86400');
    await expect.poll(async () => (await state(page)).window.anchorMs, { timeout: 15_000 }).not.toBe(w0.anchorMs);
    const s = await state(page);
    expect(s.jdTdb).toBeGreaterThanOrEqual(s.window.from);
    expect(s.jdTdb).toBeLessThanOrEqual(s.window.to);
    // Go to the 3 March 2026 total lunar eclipse.
    await page.locator('#goto').fill('2026-03-03T11:33');
    await page.click('#goto-go');
    await expect(page.locator('#rate')).toHaveValue('0');
    await expect(page.locator('#clock')).toHaveText(/^3 Mar 2026, 11:33:00 UTC · Total lunar eclipse$/);
    await expect(page.locator('#lv-phase')).toContainText('total lunar eclipse');
    expect((await events(page)).map(e => e.label)).toContain('Total lunar eclipse');
    // Negative control: a date outside the stored DE440 states is refused and changes nothing.
    await page.locator('#goto').fill('2040-01-01T00:00');
    await page.locator('#goto').press('Enter');
    await expect(page.locator('#goto-note')).toContainText('Live mode covers');
    await expect(page.locator('#goto')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#clock')).toContainText('3 Mar 2026, 11:33:00');
});

// ─── Layout: nothing on the stage covers anything else ───

const overlap = (a, b) => a && b && a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
const PAIRS = [['liveHud', 'views'], ['liveHud', 'tides'], ['liveHud', 'distance'], ['views', 'tides'], ['views', 'distance'], ['views', 'solver'],
    ['sunEdge', 'views'], ['sunEdge', 'liveHud'], ['sunLabel', 'views'], ['sunLabel', 'liveHud'], ['slider', 'date'], ['slider', 'clock']];
async function collisions(page) {
    const rects = await page.evaluate(() => {
        const r = sel => { const e = document.querySelector(sel); if (!e || e.offsetParent === null || getComputedStyle(e).display === 'none') return null; const b = e.getBoundingClientRect(); return b.width ? { x: b.left, y: b.top, width: b.width, height: b.height } : null; };
        const live = document.querySelector('.space').dataset.mode === 'live';
        return {
            distance: r('#distance'), solver: live ? null : r('.hud select'), liveHud: r('.live-hud'), views: r('.views'),
            tides: live ? r('.tides.live-only #lv-source') : r('.tides.bench-only'), sunEdge: r('#sun-edge'),
            sunLabel: r('#lbl-sun'), date: r('#date'), clock: r('#clock'), slider: live ? r('#ltl') : r('#tl'),
        };
    });
    return PAIRS.filter(([a, b]) => overlap(rects[a], rects[b])).map(([a, b]) => `${a} over ${b}`);
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    test(`stage panels do not overlap at ${viewport.width} px (both modes)`, async ({ page }) => {
        for (const go of [() => bench(page, viewport), () => liveAt(page, '2026-12-12T12:00:00Z', viewport)]) {
            await go();
            await page.waitForTimeout(1200);
            expect(await collisions(page)).toEqual([]);
            // Nothing runs off the side of the page.
            expect(await page.evaluate(() => document.querySelector('#lab').scrollWidth <= document.querySelector('#lab').clientWidth + 1)).toBe(true);
        }
    });
}
// Negative control: the phone layout before this pass (camera buttons stacked
// in the bottom-right corner) must be caught by the same check.
test('the overlap check catches the old phone layout (negative control)', async ({ page }) => {
    await bench(page, { width: 390, height: 844 });
    await page.addStyleTag({ content: '#lab .views{top:auto;bottom:52px;left:auto;right:10px;flex-direction:column}' });
    await page.waitForTimeout(300);
    expect(await collisions(page)).toContain('views over tides');
});

test('phone: the readout panel opens and closes', async ({ page }) => {
    await liveAt(page, '2026-12-12T12:00:00Z', { width: 390, height: 844 });
    await expect(page.locator('#lv-phase')).toBeVisible();
    await expect(page.locator('#lv-radec')).toBeHidden();
    await page.click('#lv-more');
    await expect(page.locator('#lv-radec')).toBeVisible();
    await expect(page.locator('#lv-more')).toHaveAttribute('aria-expanded', 'true');
    await page.click('#lv-more');
    await expect(page.locator('#lv-radec')).toBeHidden();
});
