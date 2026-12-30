// @ts-check
/**
 * S301 on sagittarius.html: the panel draws what s301.js works out, with and
 * without spin, and the star scene shows both orbits it may be on.
 *   npx playwright test tests/sgra-s301.spec.js --workers=2 --trace off
 */
import { test, expect } from '@playwright/test';
test.describe.configure({ mode: 'parallel' }); test.setTimeout(120_000);

async function open(page, o = {}) {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|supabase|GL Driver/i.test(m.text())) errors.push(m.text()); });
    await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.pp-consent-banner{display:none!important}'; document.head.append(s); }); });
    await page.goto(`/sagittarius.html${o.query || ''}`); if (!o.scene) { await page.evaluate(() => document.getElementById('s301').scrollIntoView()); await page.waitForFunction(() => window.__s301, null, { timeout: 60_000 }); await page.evaluate(() => { window.__hole.H.playing = false; __s301.run(false); __s301.begun = true; }); } return errors;
}
/** Set the panel up, wait for a frame drawn with it, and read the colour round places given in the orbit's own axes. */
const see = (page, o) => page.evaluate(async (o) => {
    const { S, work } = window.__s301; S.play = false; Object.assign(S, o); work(); S.shown = null; for (let k = 0; k < 200 && !S.shown; k++) await new Promise((r) => requestAnimationFrame(r)); const cv = document.querySelector('[data-s3="map"]'), d = cv.width / cv.getBoundingClientRect().width, c = cv.getContext('2d'), h = S.shown;
    const ink = (v, col) => { const [x, y] = h.px(v), p = c.getImageData(Math.round(x * d) - 4, Math.round(y * d) - 4, 9, 9).data; let n = 0; for (let i = 0; i < p.length; i += 4) { const blue = p[i + 2] > 150 && p[i] < 110, orange = p[i] > 150 && p[i + 2] < 100; if (col === 'blue' ? blue : orange) n++; } return n; }, end = (n) => n.far.map((v) => v * h.R);
    const T = window.__s301.K, row = T.ROWS[S.row], spin = S.chi ? T.spinFrom(row, { chi: S.chi, ...window.__s301.angles() }) : null, want = { a: T.turning(row, null, S.pass)[S.pass], z: T.turning(row, spin, S.pass)[S.pass] };
    return { noSpin: ink(end(want.a), 'blue'), spin: ink(end(want.z), 'orange'), swapped: ink(end(want.z), 'blue') + ink(end(want.a), 'orange'), want: { turned: want.a.turned, less: want.z.turned - want.a.turned, tipped: want.z.tipped }, say: document.querySelector('[data-s3="say"]').textContent, spinText: document.querySelector('[data-s3="spin"]').textContent };
}, o);

test('both orbits are drawn where the calculation puts them, and no spin leaves one', async ({ page }) => {
    const errors = await open(page); const r = await see(page, { chi: 0.94, way: 'with', row: 0, view: 'face', pass: 100 });
    expect(r.noSpin).toBeGreaterThan(3); expect(r.spin).toBeGreaterThan(3); expect(r.swapped).toBe(0); expect(r.want.less).toBeCloseTo(-11.1, 0); expect(r.say).toContain('11.1° less'); expect(r.say).toContain('2891'); expect(r.spinText).toBe('−0.111°');
    const none = await see(page, { chi: 0 }); expect(none.noSpin).toBeGreaterThan(3); expect(none.spin).toBe(0); expect(none.say).toContain('gravity alone'); expect(none.spinText).toBe('nothing');
    const other = await see(page, { chi: 0.94, way: 'against' }); expect(other.say).toContain('more'); expect(other.spinText).toContain('+'); expect(errors).toEqual([]);
});

test('a sideways spin tips the plane, seen along its edge, and the charts follow the spin', async ({ page }) => {
    const errors = await open(page); await page.locator('[data-s3-way="side"]').click(); await expect(page.locator('[data-s3-view="edge"]')).toHaveAttribute('aria-pressed', 'true');
    const r = await see(page, { pass: 100 }); expect(r.noSpin).toBeGreaterThan(3); expect(r.spin).toBeGreaterThan(3); expect(r.swapped).toBe(0); expect(r.want.tipped).toBeGreaterThan(5); expect(r.say).toContain('tipped the orbit’s plane by 5.6°');
    // the forecast's band starts as wide as the chart and closes in after the pass of 2031; with no spin the two predictions never part
    const band = await page.evaluate(() => window.__s301.S.known.filter((r) => [2030, 2035, 2045].includes(r.year)).map((r) => r.sigma)); expect(band[0]).toBeGreaterThan(1); expect(band[1]).toBeLessThan(0.25); expect(band[2]).toBeLessThan(band[1]); await expect(page.locator('[data-s3="know"] path')).toHaveCount(1);
    await page.locator('[data-s3="chi"]').fill('0'); await expect.poll(() => page.evaluate(() => Math.max(...window.__s301.S.gap.map((q) => q[1])))).toBe(0); await page.locator('[data-s3="chi"]').fill('1'); await expect.poll(() => page.evaluate(() => Math.max(...window.__s301.S.gap.map((q) => q[1])))).toBeGreaterThan(200); expect(errors).toEqual([]);
});

test('from Earth the measured positions lie on the orbit; it plays, stops, and fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); const errors = await open(page); await page.locator('[data-s3-view="earth"]').click(); await expect(page.locator('[data-s3="dots"]')).toBeVisible();
    for (const row of [0, 1]) { await see(page, { row, view: 'earth', pass: 0 }); const n = await page.evaluate(async () => { // every point since the pass of 2023, against the drawn line of today's orbit
        const { S, K } = window.__s301, O = await import('/js/sgra/orbits.js'), row = K.ROWS[S.row], line = K.lap(row, S.shown.a, 2000).map(S.shown.px), A = K.axesOf(row), own = (v) => ['near', 'side', 'up'].map((k) => v[0] * A[k][0] + v[1] * A[k][1] + v[2] * A[k][2]), s = O.makeStar(row), scale = Math.hypot(...[0, 1].map((k) => S.shown.px([1000, 0, 0])[k] - S.shown.px([0, 0, 0])[k])); let worst = 0; for (const p of K.POINTS.filter((q) => q[0] > 2023.2)) { const q = S.shown.px(own(s.stateAt(p[0]).slice(0, 3))); worst = Math.max(worst, Math.min(...line.map((l) => Math.hypot(l[0] - q[0], l[1] - q[1])))); } const cv = document.querySelector('[data-s3="map"]'), d = cv.width / cv.getBoundingClientRect().width, g = cv.getContext('2d'), dot = (e, m) => { const [x, y] = S.shown.px(own([m / O.MAS_PER_AU, e / O.MAS_PER_AU, 0])), p = g.getImageData(Math.round(x * d) - 1, Math.round(y * d) - 1, 3, 3).data; let k = 0; for (let i = 0; i < 36; i += 4) if (p[i] > 230 && p[i + 1] > 190 && p[i + 2] > 110 && p[i + 2] < 175) k++; return k > 4; }, early = K.POINTS.slice(0, 2); return { worst, scale, dots: early.filter((q) => dot(q[1], q[2])).length, mirrored: early.filter((q) => dot(-q[1], q[2])).length }; }); expect(n.dots).toBe(2); expect(n.mirrored).toBe(0); expect(n.worst).toBeLessThan(2); expect(n.scale).toBeGreaterThan(20); }
    expect(await page.evaluate(() => document.getElementById('s301').scrollWidth - document.getElementById('s301').clientWidth)).toBeLessThanOrEqual(0); expect(await page.evaluate(() => [...document.querySelectorAll('#s301 button, #s301 input, #s301 canvas, #s301 svg')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < 0 || b.right > innerWidth + 0.5); }).length)).toBe(0);
    await page.locator('[data-s3="map"]').scrollIntoViewIfNeeded(); await page.locator('[data-s3="play"]').click(); await expect.poll(() => page.evaluate(() => window.__s301.S.pass), { timeout: 20_000 }).toBeGreaterThan(3); await page.locator('[data-s3="play"]').click(); const at = await page.evaluate(() => window.__s301.S.pass); await page.waitForTimeout(400); expect(await page.evaluate(() => window.__s301.S.pass)).toBe(at); expect(errors).toEqual([]);
});

test('the star scene has S301, and its other possible place only when the view is turned', async ({ page }) => {
    const errors = await open(page, { scene: true, query: '?view=near' }); await page.waitForFunction(() => window.__sgra && !window.__sgra.S.fly, null, { timeout: 90_000 }); await page.evaluate(() => { window.__hole.H.playing = false; window.__sgra.seek(Date.UTC(2026, 11, 30)); });
    const hits = () => page.evaluate(() => { window.__sgra.view(window.__sgra.nowMs()); return window.__sgra.over.hit.filter((h) => h.name === 'S301').length; }); expect(await hits()).toBe(1);
    await expect(page.locator('#sg-stars tr[data-star="S301"]')).toContainText('2031.8 ± 0.1'); await expect(page.locator('#sg-light')).toContainText('expected'); await page.locator('#sg-stars tr[data-star="S301"]').click(); await expect(page.locator('#sg-star')).toContainText('October 2031'); await expect(page.locator('#sg-star a[href="#s301"]')).toBeVisible();
    await page.evaluate(async () => { const C = await import('/js/sgra/camera.js'), M = await import('/js/sgra/model.js'); window.__sgra.S.q = C.lookFrom(100, 40, M.INC, M.SPIN_PA); window.__sgra.setSpan(6e5); }); expect(await hits()).toBe(2); expect(errors).toEqual([]);
});
