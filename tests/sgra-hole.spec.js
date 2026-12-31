// @ts-check
/**
 * The first screen of sagittarius.html: the black-hole simulation and the experiments. The picture with
 * bent light IS what the kernel adds up from the run's own frames; the hole is dark; time runs and stops;
 * the runs differ the way the page says they do. Hermetic.
 *   npx playwright test tests/sgra-hole.spec.js --workers=2 --trace off
 */
import { test, expect } from '@playwright/test';
test.describe.configure({ mode: 'parallel' });
test.setTimeout(150_000);

async function boot(page, query = '') {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|supabase|GL Driver/i.test(m.text())) errors.push(m.text()); });
    await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.pp-consent-banner{display:none!important}'; document.head.append(s); }); });
    await page.goto(`/sagittarius.html${query ? `?${query}` : ''}`); await page.waitForFunction(() => window.__hole?.run()?.get(0) && window.__hole.seen?.ready() && document.getElementById('bh-load').hidden, null, { timeout: 90_000 }); return errors;
}
const pause = (page, t) => page.evaluate(async (t) => { const g = window.__hole, r = g.run(); g.H.playing = false; const k = Math.floor(t / r.every); await r.want(k); await r.want((k + 1) % r.frames); g.seek(t); g.draw(); }, t);

test('bent light on screen is what the kernel adds up from the run’s own frames', async ({ page }) => {
    const errors = await boot(page); const r = await page.evaluate(async () => {
        const g = window.__hole, run = g.run(), F = await import('/js/sgra/flow.js'), D = await import('/js/sgra/hole-data.js'); g.H.playing = false; const t = 6.4 * run.every; await run.want(6); await run.want(7); const q = D.frameAt(run, t), S = D.sampler(run, run.get(q.k), run.get(q.next), q.u), none = D.sampler({ ...run, turn: new Float64Array(run.spec.nr) }, run.get(q.k), run.get(q.next), q.u);
        const P = []; for (let k = 0; k < 90; k++) { const w = 0.5 + 15 * ((k * 0.618) % 1), a = k * 2.399; P.push([w * Math.cos(a), w * Math.sin(a)]); } const rms = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length), out = {};
        for (const [name, inc, az] of [['side', 80, 0], ['tilted', 50, 130], ['below', 150, 60]]) {
            g.H.inc = inc; g.H.az = az; const X = g.axes(), u = 1 / 70, tr = F.makeTracer({ a: run.a, fine: 6, rmax: run.spec.r1 * 0.97, motion: D.gasMotion(run) }), light = (S) => P.map(([x, y]) => { const p = [0, 1, 2].map((k) => x * X[0][k] + y * X[1][k]), w = Math.sqrt(1 + (x * x + y * y) * u * u), d = [0, 1, 2].map((k) => (u * p[k] - X[2][k]) / w), l = w / u, ray = tr.from(p.map((v, k) => v - d[k] * l), d, -l + (x * x + y * y) * u / (1 + w)); let I = 0, tau = 0; const B = ray.path;
                for (let k = 0; k < ray.n; k++) { const o = k * F.STRIDE, m = D.plasmaOf(S(B[o], Math.acos(B[o + 1]), B[o + 4], B[o + 5]), run.spec); if (!m) continue; const e = F.emissivity(230e9 * B[o + 2], m.ne, m.Th, m.B); if (!(e > 1e-60)) continue; const dl = B[o + 3] * F.RG_CM, dt = e / F.planck(230e9 * B[o + 2], m.Th) * B[o + 2] * dl; I += e / B[o + 2] ** 2 * dl * Math.exp(-tau) * (dt < 1e-3 ? 1 : -Math.expm1(-dt) / dt); tau += dt; } return I / run.peak; });
            const v = { run, t, axes: X, u, span: 26, peak: run.peak, nu: 230e9 }, want = light(S), size = rms(want, want.map(() => 0)), got = (o) => g.seen.probe({ ...v, ...o }, P).map((q) => q[0]), rel = (a) => 100 * rms(a, want) / size; out[name] = { fine: rel(got({ steps: [0.025, 900] })), page: rel(got({ best: true })), quick: rel(got({})), mirror: rel(g.seen.probe({ ...v, best: true }, P.map(([x, y]) => [-x, y])).map((q) => q[0])), still: rel(light(none)) };
        } return out; });
    for (const [k, q] of Object.entries(r)) { console.log(`MEASURE bent light against kernel, ${k}: ${q.fine.toFixed(1)} % with short steps, ${q.page.toFixed(1)} % as the page draws it (${q.quick.toFixed(1)} % on a slow machine); controls: mirrored ${q.mirror.toFixed(0)} %, pattern not carried round ${q.still.toFixed(0)} %`); expect(q.fine).toBeLessThan(2.5); expect(q.page).toBeLessThan(5); expect(q.quick).toBeLessThan(8); expect(q.mirror).toBeGreaterThan(20); } expect(errors).toEqual([]);
});

test('the page opens on the black hole: dark inside, bright round it, named, and above the fold', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); const errors = await boot(page); await pause(page, 100); const box = await page.locator('#bh-seen').boundingBox(); expect(box.y + box.height).toBeLessThan(900); expect(box.height).toBeGreaterThan(300);
    const r = await page.evaluate(() => { const g = window.__hole; g.H.guides = false; g.H.inc = 30; g.draw(); const c = document.getElementById('bh-seen-gl'), gl = c.getContext('webgl2'), px = new Uint8Array(4 * 9), at = (x, y) => { gl.readPixels(Math.round(c.width / 2 + x * c.height / g.H.span), Math.round(c.height / 2 + y * c.height / g.H.span), 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, px); let s = 0; for (let k = 0; k < 9; k++) s += px[4 * k] + px[4 * k + 1] + px[4 * k + 2]; return s / 9; }; let ring = 0; for (let k = 0; k < 24; k++) ring += Math.max(...[4.5, 5.2, 6, 7].map((q) => at(q * Math.cos(k * Math.PI / 12), q * Math.sin(k * Math.PI / 12)))) / 24; let hole = 1e9; for (let x = -1.5; x <= 1.5; x += 0.5) hole = Math.min(hole, at(x, 0)); return { ring, hole }; });
    console.log(`MEASURE brightness, ring ${r.ring.toFixed(0)}, inside the shadow ${r.hole.toFixed(0)}`); expect(r.hole).toBeLessThan(0.6 * r.ring); await expect(page.locator('h1')).toContainText('black hole'); await expect(page.locator('#bh-now')).not.toBeEmpty(); expect(errors).toEqual([]);
});

test('time runs, stops, can be set, and the four questions change the view and the run', async ({ page }) => {
    const errors = await boot(page); const t = () => page.evaluate(() => window.__hole.H.t); const t0 = await t(); await expect.poll(t, { timeout: 40_000 }).not.toBe(t0); await page.locator('#bh-play').click(); await expect(page.locator('#bh-play')).toHaveText('Play'); const t1 = await t(); await page.waitForTimeout(600); expect(await t()).toBe(t1);
    await page.locator('#bh-scrub').fill('500'); await expect.poll(t).not.toBe(t1); await page.locator('[data-bh-cut="top"]').click(); await expect(page.locator('#bh-cut-cap')).toContainText('from above'); await expect(page.locator('#bh-curves path')).toHaveCount(3);
    for (const [k, name] of [['where', 'fast'], ['fall', 'nofield'], ['spin', 'still'], ['flare', 'fast']]) { await page.locator(`[data-bh-show="${k}"]`).click(); await expect(page.locator(`[data-bh-answer="${k}"]`)).toBeVisible(); await expect(page.locator('[data-bh-answer]:visible')).toHaveCount(1); await expect.poll(() => page.evaluate(() => window.__hole.H.name)).toBe(name); await expect(page.locator(`[data-bh-run="${name}"]`)).toHaveAttribute('aria-pressed', 'true'); }
    const box = await page.locator('#bh-seen-over').boundingBox(), az = await page.evaluate(() => window.__hole.H.az); await page.waitForTimeout(1800); await page.mouse.move(box.x + 200, box.y + 200); await page.mouse.down(); await page.mouse.move(box.x + 280, box.y + 170, { steps: 4 }); await page.mouse.up(); expect(await page.evaluate(() => window.__hole.H.az)).not.toBe(az); expect(errors).toEqual([]);
});

test('throw something in: the words, the clocks and the picture agree with the exact orbits', async ({ page }) => {
    const errors = await boot(page); const lab = page.locator('#ol-panel'), say = lab.locator('[data-ol="say"]'), far = lab.locator('[data-ol="far"]'); await lab.scrollIntoViewIfNeeded(); await page.waitForFunction(() => window.__orbits); await page.evaluate(() => { window.__orbits.O.rate = 400; });
    await lab.locator('[data-ol-do="drop"]').click(); await expect(far).toHaveText('never sees this', { timeout: 20_000 }); await expect(say).toContainText('crosses the edge'); const exact = await page.evaluate(async () => { const O = await import('/js/sgra/orbit-lab.js'), P = await import('/js/sgra/orbit-panel.js'); return P.spell(O.follow(O.launch({ a: 0.94, r: 12 })).cross.tau); }); await expect(say).toContainText(exact);
    await lab.locator('[data-ol-far="1"]').click(); await expect(say).toContainText('never see it cross'); await page.waitForTimeout(900); await expect(far).not.toHaveText('never sees this'); await expect(lab.locator('[data-ol="dist-now"]')).toContainText('above the edge');
    await lab.locator('[data-ol-do="orbit"]').click(); await expect(say).toContainText('goes round once in'); await lab.locator('[data-ol-do="close"]').click(); await expect.poll(() => page.evaluate(() => window.__orbits.O.path.fate)).toBe('in'); await lab.locator('[data-ol-do="light"]').click(); await expect(say).toContainText('bent through');
    await lab.locator('[data-ol="spin"]').fill('0'); await expect(lab.locator('[data-ol="spin-v"]')).toHaveText('0'); expect(await page.evaluate(() => window.__orbits.O.a)).toBe(0);
    const b = await lab.locator('[data-ol="map"]').boundingBox(), x = b.x + b.width * 0.75, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 70, { steps: 4 }); await page.mouse.up(); expect(await page.evaluate(() => window.__orbits.O.vphi)).toBeGreaterThan(0.2); expect(errors).toEqual([]);
});

test('a run that does not load says so, the experiments still work, and the star scene waits its turn', async ({ page }) => {
    await page.route('**/data/sgra/hole/index.json', (r) => r.fulfill({ status: 503, body: '' })); await page.goto('/sagittarius.html'); await expect(page.locator('#bh-load')).toContainText('did not load', { timeout: 60_000 }); expect(await page.evaluate(() => typeof window.__sgra)).toBe('undefined'); await page.locator('#ol-panel').scrollIntoViewIfNeeded(); await expect(page.locator('[data-ol="say"]')).toContainText('crosses the edge'); // the tables about the stars load as they come near, and leave the top of the page alone
    await page.locator('.sg-tiles').scrollIntoViewIfNeeded(); await page.waitForFunction(() => window.__sgra, null, { timeout: 60_000 }); await expect(page.locator('#sg-stars tr')).toHaveCount(40); await expect(page.locator('#sg-t-radio')).toContainText('Jy'); await expect(page.locator('#sg-sky')).not.toBeEmpty(); await expect(page.locator('#around')).toBeHidden(); await expect(page.locator('#bh-top')).toBeVisible();
    // picking a star there brings its picture to the top
    await page.evaluate(() => document.querySelector('#sg-stars tr[data-star="S2"]').click()); await expect(page.locator('#around')).toBeVisible(); await expect(page.locator('#bh-top')).toBeHidden(); await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('sg-stage').getBoundingClientRect().top)), { timeout: 30_000 }).toBe(50); await expect.poll(() => page.evaluate(() => window.__sgra.stage.size[0])).toBeGreaterThan(400);
});

test('the picture is the first thing on the page, and the stars take the same place', async ({ browser }) => {
    for (const [w, h, touch] of [[1440, 900], [1280, 720], [390, 844, true]]) {
        const c = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: !!touch, isMobile: !!touch }), page = await c.newPage(), errors = await boot(page);
        const see = (id) => page.evaluate((id) => { const b = (e) => e.getBoundingClientRect(), v = b(document.getElementById(id)), row = document.getElementById(id).closest('section').querySelector('.pic-row'), r = b(row), wide = document.documentElement.clientWidth, on = document.elementFromPoint(wide / 2 - 40, b(document.querySelector('nav')).bottom + v.height / 2); return { gap: v.top - b(document.querySelector('nav')).bottom, left: v.left, h: v.height, row: r.top - v.bottom, swap: r.bottom, over: b(document.querySelector('.sg-page')).top, canvas: on?.tagName, wide: document.documentElement.scrollWidth - wide }; }, id);
        const top = (v) => Math.abs(v.gap) < 1.5 && v.left === 0;
        const a = await see('bh-seen'); expect(top(a), `${w}: ${JSON.stringify(a)}`).toBe(true); expect(a.canvas).toBe('CANVAS'); expect(Math.abs(a.row)).toBeLessThan(1.5); expect(a.swap).toBeLessThan(h); expect(a.h).toBeGreaterThan(touch ? 340 : h * 0.6); expect(a.wide).toBe(0);
        // the control: with the title back above it this fails
        expect(top(await page.evaluate(() => { const f = document.querySelector('.sg-first'), t = document.querySelector('.sg-head'), home = t.nextSibling, dad = t.parentNode; f.before(t); const v = document.getElementById('bh-seen').getBoundingClientRect(), g = { gap: v.top - document.querySelector('nav').getBoundingClientRect().bottom, left: v.left }; dad.insertBefore(t, home); return g; }))).toBe(false);
        const btn = async (p) => { const b = await page.locator(`${p} [data-pic="stars"]`).boundingBox(); return [b.x, b.y]; }, b0 = await btn('#bh-top'); await page.locator('#bh-top [data-pic="stars"]').click(); await page.waitForFunction(() => window.__sgra?.stage.size[0] > 300, null, { timeout: 60_000 });
        const s = await see('sg-stage'); expect(top(s), `${w}: ${JSON.stringify(s)}`).toBe(true); expect(s.canvas).toBe('CANVAS'); expect(s.wide).toBe(0); if (!touch) { const b1 = await btn('#around'); expect(Math.hypot(b1[0] - b0[0], b1[1] - b0[1])).toBeLessThan(3); expect(s.h).toBeCloseTo(a.h, 0); }
        // the picture that is put away stands still, and comes back where it was
        await page.waitForTimeout(400); const t0 = await page.evaluate(() => window.__hole.H.t); await page.waitForTimeout(900); expect(await page.evaluate(() => window.__hole.H.t)).toBe(t0); expect(await page.evaluate(() => document.activeElement.dataset.pic)).toBe('stars');
        await page.locator('#around .pic-row [data-pic="hole"]').click(); expect(top(await see('bh-seen'))).toBe(true); await expect.poll(() => page.evaluate(() => window.__hole.H.t), { timeout: 20_000 }).not.toBe(t0); expect(errors).toEqual([]); await c.close();
    }
});

test('phone: both pictures, the controls and the experiments fit the width', async ({ browser }) => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), page = await c.newPage(), errors = await boot(page); const r = await page.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll('#bh-top *, #ol-panel *')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().width && e.getBoundingClientRect().right > w + 1).map((e) => e.id || e.className || e.tagName).slice(0, 6); }); expect(r).toEqual([]); expect(errors).toEqual([]); await c.close();
});
