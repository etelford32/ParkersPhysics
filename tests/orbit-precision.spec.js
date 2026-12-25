// Orbit Precision Lab in the browser: the force ladder, the 3D view and the
// live clock. The clock is pinned by shifting Date.now (page.clock would also
// fake requestAnimationFrame and freeze the renderer).
import { test, expect } from '@playwright/test';

const pin = iso => `(() => { const off = ${Date.parse(iso)} - Date.now(), now = Date.now.bind(Date); Date.now = () => now() + off; })()`;
// The cookie banner covers the bottom of every page and intercepts clicks.
const noBanner = page => page.addStyleTag({ content: '.pp-consent-banner{display:none!important}' });

test('force ladder: every rung lists its measured gap, and the full model meets 100 m', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('#gap')).not.toBeEmpty({ timeout: 60_000 });
    await expect(page.locator('#rungs label')).toHaveCount(7);
    await expect(page.locator('#rungs label').last()).toContainText('107.8 mm');
    await expect(page.locator('#goal')).toHaveText('Within 100 m');
    // The original physics, chosen from the same list, is the original 844 m gap.
    await page.locator('#rungs label').first().click();
    await expect(page.locator('#gap')).toHaveText('844.1 m', { timeout: 60_000 });
    await expect(page.locator('#goal')).toHaveText('Above 100 m');
    // Energy is defined for this rung and charted; not for the full model.
    await page.selectOption('#metric', 'energy');
    await expect(page.locator('#hint')).not.toContainText('no Newtonian invariant');
    await page.locator('#rungs label').last().click();
    await expect(page.locator('#gap')).toHaveText('107.8 mm', { timeout: 60_000 });
    await expect(page.locator('#hint')).toContainText('no Newtonian invariant');
    expect(errors).toEqual([]);
});

test('3D view draws the system and the camera presets switch', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('.space.has-3d')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('#arrow-note')).toContainText('error to DE440 ×', { timeout: 60_000 });
    for (const view of ['follow', 'sun', 'telescope', 'overview']) {
        await page.click(`[data-view=${view}]`);
        await expect(page.locator(`[data-view=${view}]`)).toHaveAttribute('aria-pressed', 'true');
    }
    // The canvas is drawn, not blank: sample the WebGL frame.
    const lit = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => {
        const c = document.querySelector('#orbit3d canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
        const px = new Uint8Array(4 * 64 * 64);
        g.readPixels((c.width >> 1) - 32, (c.height >> 1) - 32, 64, 64, g.RGBA, g.UNSIGNED_BYTE, px);
        let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 60) n++;
        done(n);
    })));
    expect(lit).toBeGreaterThan(0);
    expect(errors).toEqual([]);
});

test('live mode integrates from DE440 to the pinned instant', async ({ page }) => {
    await page.addInitScript(pin('2026-12-12T12:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
    await expect(page.locator('#distance')).toHaveText(/^\d{3},\d{3}\.\d{3} km$/);
    await expect(page.locator('#lv-phase')).toContainText('Waxing crescent');
    await expect(page.locator('#lv-source')).toContainText('Over the last whole week');
    await expect(page.locator('#clock')).toContainText('12 Dec 2026');
    // Speeding the clock up moves the Moon.
    const before = await page.locator('#distance').textContent();
    await page.selectOption('#rate', '86400');
    await expect(page.locator('#distance')).not.toHaveText(before, { timeout: 10_000 });
});

test('live mode refuses outside the stored DE440 range (negative control)', async ({ page }) => {
    await page.addInitScript(pin('2040-06-01T00:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await expect(page.locator('#status')).toContainText('Live mode covers 2025 to 2035', { timeout: 60_000 });
    await expect(page.locator('#lv-phase')).toHaveText('—');
});

test('the Sun: off screen in the overview the edge marker points to it, and the Sun view frames it', async ({ page }) => {
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('.space.has-3d')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('#arrow-note')).toContainText('error to DE440 ×', { timeout: 60_000 });
    await page.click('[data-view=overview]');
    await page.waitForTimeout(1500);
    expect((await page.evaluate(() => window.__orbitLab.scene3d.sunScreen())).onScreen).toBe(false);
    await expect(page.locator('#sun-edge')).toBeVisible();
    await expect(page.locator('#sun-dist')).toHaveText(/^1[45]\d\.\d million km$/);
    await page.click('#sun-edge');
    await expect(page.locator('[data-view=sun]')).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(1500);
    expect((await page.evaluate(() => window.__orbitLab.scene3d.sunScreen())).onScreen).toBe(true);
    await expect(page.locator('#sun-edge')).toBeHidden();
});

// Totality of the 7 Sep 2025 lunar eclipse, seen through the telescope view,
// against the same Moon five hours earlier, before the umbra reached it.
test('a lunar eclipse darkens the Moon where the model puts Earth\'s umbra', async ({ page }) => {
    const centre = async iso => {
        await page.addInitScript(pin(iso));
        await page.goto('/orbit-precision.html?mode=live');
        await noBanner(page);
        await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
        await page.click('[data-view=telescope]');
        await page.waitForTimeout(2000);
        const phaseText = await page.locator('#lv-phase').textContent();
        const lum = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => {
            const c = document.querySelector('#orbit3d canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
            const px = new Uint8Array(4 * 16 * 16);
            g.readPixels((c.width >> 1) - 8, (c.height >> 1) - 8, 16, 16, g.RGBA, g.UNSIGNED_BYTE, px);
            let s = 0; for (let i = 0; i < px.length; i += 4) s += .2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2];
            done(s / 256);
        })));
        return { lum, phaseText };
    };
    const total = await centre('2025-09-07T18:12:00Z');
    expect(total.phaseText).toContain('total lunar eclipse');
    const before = await centre('2025-09-07T13:00:00Z');
    expect(before.phaseText).not.toContain('eclipse');
    expect(before.lum).toBeGreaterThan(60);
    expect(total.lum).toBeLessThan(before.lum / 3);
});

test('measurement: error geometry metrics, the per-force budget and the live observables', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await expect(page.locator('#budget-rows tr')).toHaveCount(6, { timeout: 60000 });
    // every new chart quantity plots and fills the legend
    for (const key of ['radial', 'along', 'cross', 'range', 'angle', 'timing']) {
        await page.selectOption('#metric', key);
        await expect(page.locator('#value1')).not.toHaveText('');
        await expect(page.locator('#value1')).not.toHaveText('—');
    }
    // the log axis is offered for magnitudes only
    await page.selectOption('#metric', 'timing');
    await expect(page.locator('#logy')).toBeDisabled();
    await page.selectOption('#metric', 'angle');
    await expect(page.locator('#logy')).toBeEnabled();
    await page.check('#logy');
    await expect(page.locator('#value1')).toContainText(/as|″/);
    // the budget table follows the timeline, and relativity reads ~0.3 s behind at 30 days
    await page.locator('#time').evaluate(el => { el.value = el.max; el.dispatchEvent(new Event('input')); });
    const rel = page.locator('#budget-rows tr').nth(3);
    await expect(rel.locator('th')).toContainText('relativity');
    await expect(rel.locator('td').nth(5)).toHaveText(/^−29\d\.\d+ ms$/);
    await expect(page.locator('#budget-grid canvas')).toHaveCount(6);
    // the peak table carries angle and timing
    await expect(page.locator('#results tr').first().locator('td').nth(1)).toContainText(/as/);
    // live readouts: range rate, angular size, uncertainty
    await page.click('#mode-live');
    await expect(page.locator('#lv-rate')).toHaveText(/m\/s (receding|approaching)/, { timeout: 30000 });
    await expect(page.locator('#lv-size')).toHaveText(/^(2[89]|3[0-4])\.\d{3}′$/);
    await expect(page.locator('#lv-unc')).toHaveText(/after a week/);
    expect(errors).toEqual([]);
});

test('laser ranging: a station-to-reflector round trip with its delays and error budget', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // 00:00 UTC on 12 Dec 2026 the Moon is ~20° up at Apache Point (measured by the kernel).
    await page.addInitScript(pin('2026-12-12T00:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#ranging')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('#rg-trip')).toHaveText(/^2\.6\d{8} s$/, { timeout: 30_000 });
    await expect(page.locator('#rg-altaz')).toContainText('altitude');
    // IERS Bulletin A is applied: UT1 and polar motion are printed, predicted past the last observation.
    await expect(page.locator('#rg-eop')).toContainText('UT1 − UTC', { timeout: 10_000 });
    await expect(page.locator('#rg-eop')).toContainText('predicted');
    await expect(page.locator('#rg-pieces tr')).toHaveCount(9);
    await expect(page.locator('#rg-pieces')).toContainText('Included above: solid-Earth tide');
    await expect(page.locator('#rg-pieces')).toContainText('Shapiro delay, Sun');
    await expect(page.locator('#rg-src')).toContainText('Pavlov');
    // Earth's rotation is now metres or less, not hundreds of metres; the Moon's orientation leads.
    const ut1Row = page.locator('#rg-budget tr').first();
    await expect(ut1Row).toContainText('Bulletin A');
    const ut1 = parseFloat((await ut1Row.locator('td').first().textContent()).replace(/[^\d.]/g, ''));
    expect(ut1).toBeLessThan(5);
    // JPL DE440's own lunar orientation and nutation: the budget is about a metre.
    await expect(page.locator('#rg-budget')).toContainText('DE440 librations', { timeout: 15_000 });
    await expect(page.locator('#rg-src')).toContainText('DE440’s own lunar librations');
    const total = await page.locator('#rg-budget tr.total td').textContent();
    expect(total).toMatch(/^\d\.\d+ m$/);
    expect(parseFloat(total)).toBeLessThan(3);
    // The live readout measures the model against DE440's Moon at this instant.
    await expect(page.locator('#lv-gap')).toContainText('from DE440’s Moon');
    const gap = await page.locator('#lv-gap').textContent();
    expect(gap).toMatch(/^\d+(\.\d+)? (mm|cm|m) from/);
    // An entered value overrides the table.
    await page.fill('#rg-ut1', '0.05');
    await expect(page.locator('#rg-budget tr').first()).toContainText('as entered', { timeout: 5_000 });
    // A station where the Moon is down says so instead of predicting a shot.
    await page.selectOption('#rg-station', 'grasse');
    await page.selectOption('#rg-reflector', 'l2');
    await expect(page.locator('#rg-trip')).toHaveText('No shot', { timeout: 5_000 });
    await expect(page.locator('#rg-altaz')).toContainText('below the horizon');
    // The panel does not exist in benchmark mode.
    await page.click('#mode-bench');
    await expect(page.locator('#ranging')).toBeHidden();
    expect(errors).toEqual([]);
});

test('laser ranging without Bulletin A: says so and falls back to UT1 unknown (control)', async ({ page }) => {
    await page.route('**/data/orbit-precision/eop.json', r => r.fulfill({ status: 404, body: '' }));
    await page.addInitScript(pin('2026-12-12T00:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#rg-trip')).toHaveText(/^2\.6\d{8} s$/, { timeout: 60_000 });
    await expect(page.locator('#rg-eop')).toContainText('did not load', { timeout: 10_000 });
    await expect(page.locator('#rg-note')).toContainText('The largest term now is Earth’s rotation');
    // DE440's Moon still loads here, so the reflector is placed with its librations.
    await expect(page.locator('#rg-budget')).toContainText('DE440 librations');
    const ut1 = parseFloat((await page.locator('#rg-budget tr').first().locator('td').first().textContent()).replace(/[^\d.]/g, ''));
    expect(ut1).toBeGreaterThan(20);
});

test('laser ranging without DE440 Moon data: back to the IAU 2009 axes, and it says so (control)', async ({ page }) => {
    await page.route('**/data/moon/de440-moon.*', r => r.fulfill({ status: 404, body: '' }));
    await page.addInitScript(pin('2026-12-12T00:00:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#rg-trip')).toHaveText(/^2\.6\d{8} s$/, { timeout: 60_000 });
    await expect(page.locator('#lv-gap')).toContainText('did not load', { timeout: 10_000 });
    await expect(page.locator('#rg-budget')).toContainText('IAU 2009 vs mean-Earth');
    await expect(page.locator('#rg-note')).toContainText('The largest term now is the Moon’s orientation');
    await expect(page.locator('#rg-src')).toContainText('DE440 Moon did not load');
});

// Earth's orbit around the Sun is the lab's second measured orbit
// (2026-12-12): the same ladder, charts, budget, export and timeline, scored
// against DE440's Earth–Sun vector (data/orbit-precision/earth.f64).
test('Earth around the Sun: the ladder, labels, budget, export and seasons follow the switch', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/orbit-precision.html');
    await noBanner(page);
    await expect(page.locator('#rungs label').last()).toContainText('107.8 mm', { timeout: 60_000 });
    await page.locator('label:has(input[name=body][value=earth])').click();
    // The ladder's gaps are Earth's, measured by the baker.
    await expect(page.locator('#rungs label').first()).toContainText('216.3 km', { timeout: 60_000 });
    await expect(page.locator('#rungs label').nth(3)).toContainText('604.7 m');
    await expect(page.locator('#rungs label').nth(4)).toContainText('604.2 mm');
    await expect(page.locator('#gap')).toHaveText('544.9 mm');
    expect(await page.evaluate(() => window.__orbitLab.state().body)).toBe('earth');
    await expect(page.locator('#distance-label')).toHaveText('Earth–Sun distance');
    await expect(page.locator('#distance')).toContainText('AU');
    await expect(page.locator('#opt-angle')).toHaveText('Angle seen from the Sun');
    await expect(page.locator('#th-angle')).toHaveText('Angle from the Sun');
    await page.selectOption('#metric', 'along');
    await expect(page.locator('#hint')).toContainText('Earth’s direction of motion around the Sun');
    await expect(page.locator('#budget-intro')).toContainText('Earth’s orbit around the Sun');
    await expect(page.locator('#budget-note')).toContainText('Planets');
    // The CSV says which orbit its errors are for.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    expect(dl.suggestedFilename()).toMatch(/^orbit-earth-30d-/);
    const csv = await (await dl.createReadStream()).toArray().then(b => Buffer.concat(b).toString());
    expect(csv.split('\r\n')[0]).toMatch(/,measured_orbit$/);
    expect(csv.split('\r\n')[1]).toMatch(/,earth-sun$/);
    // One year: the seasons and apsides are on the slider at the published times (from memory, ±2 min).
    await page.locator('label:has(input[name=days][value="365"])').click();
    await page.waitForFunction(() => window.__orbitLab.state().samples === 1461, null, { timeout: 90_000 });
    const ev = await page.evaluate(() => window.__orbitLab.events());
    const find = label => ev.find(e => e.label === label);
    for (const [label, iso] of [['June solstice', '2024-06-20T20:51Z'], ['Aphelion', '2024-07-05T05:06Z'],
        ['September equinox', '2024-09-22T12:44Z'], ['Perihelion', '2025-01-04T13:28Z']]) {
        expect(find(label), label).toBeTruthy();
        expect(Math.abs(find(label).utcMs - Date.parse(iso)), label).toBeLessThan(120_000);
    }
    await expect(page.locator('#tl-events .ev-perihelion')).toHaveCount(1);
    await expect(page.locator('#tl-events .ev-june-solstice')).toHaveCount(1);
    // Back to the Moon: its numbers return.
    await page.locator('label:has(input[name=body][value=moon])').click();
    await expect(page.locator('#distance-label')).toHaveText('Earth–Moon distance', { timeout: 60_000 });
    await expect(page.locator('#rungs label').last()).toContainText('4.419 m', { timeout: 90_000 });
    expect(errors).toEqual([]);
});

test('?orbit=earth opens on Earth\'s orbit, and live mode reads Earth out too', async ({ page }) => {
    await page.addInitScript(pin('2026-12-12T12:00:00Z'));
    await page.goto('/orbit-precision.html?orbit=earth');
    await noBanner(page);
    await expect(page.locator('input[name=body][value=earth]')).toBeChecked();
    await expect(page.locator('#gap')).toHaveText('544.9 mm', { timeout: 60_000 });
    await page.click('#mode-live');
    await expect(page.locator('#lv-au')).toContainText(' AU', { timeout: 60_000 });
    // The live headline stays the Moon's distance, and says so.
    await expect(page.locator('#distance-label')).toHaveText('Earth–Moon distance');
    await expect(page.locator('#distance')).toHaveText(/^\d{3},\d{3}\.\d{3} km$/);
    const au = Number((await page.locator('#lv-au').textContent()).match(/([\d.]+) AU/)[1]);
    expect(au).toBeGreaterThan(0.983); expect(au).toBeLessThan(0.986);      // mid-December, near perihelion
    await expect(page.locator('#lv-vorb')).toHaveText(/^30\.\d{4} km\/s$/);
    await expect(page.locator('#lv-season')).toContainText('December solstice in');
    // A week of integration against DE440's next weekly Earth–Sun state: decimetres, not metres.
    const unc = await page.locator('#lv-earth-unc').textContent();
    expect(unc).toMatch(/mm after a week/);
    await expect(page.locator('#lv-source')).toContainText('from its Earth–Sun vector');
});

test('Earth and the Sun turn in real time: the day map follows the ranging chain, and today\'s regions sit where NOAA reports them', async ({ page }) => {
    const { synthRegions } = await import('./fixtures/sun-outlook-synthetic.mjs');
    const T = Date.parse('2026-12-12T00:30:00Z');
    await page.route('**/api/noaa/regions', r => r.fulfill({ json: synthRegions(T) }));
    await page.addInitScript(pin('2026-12-12T00:30:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
    // Earth: Bulletin A UT1 and polar motion, and the nutation in use, are named.
    await expect(page.locator('#lv-earthrot')).toContainText(/GAST \d\dh \d\dm \d\d\.\d{3}s · UT1 − UTC [+−]0\.\d{4} s \(Bulletin A/, { timeout: 20_000 });
    await expect(page.locator('#lv-earthrot')).toContainText('polar motion applied');
    await expect(page.locator('#lv-earthrot')).toContainText('DE440 nutation', { timeout: 30_000 });
    // Pause the clock so the drawn frame and the check share one instant.
    await page.selectOption('#rate', '0');
    await page.waitForTimeout(600);
    // The drawn day map: geographic (lat, lon) through the mesh lands on the
    // direction the laser-ranging chain gives the same point, to < 1e-4 rad,
    // at five places — and is NOT the antipode or the mirror (controls).
    const fit = await page.evaluate(async () => {
        const O = await import('/js/orbit-precision/observe.js');
        const lab = window.__orbitLab, s3 = lab.scene3d, er = lab.earthRotation(), st = lab.state();
        const jdTdb = st.jdTdb, jdUt1 = st.simMs / 864e5 + 2440587.5 + er.ut1MinusUtc / 86400;
        const out = [], opt = { polar: [er.xp, er.yp], lunar: lab.deMoon?.() };
        for (const [la, lo] of [[0, 0], [51.48, 0], [34.2, -118.17], [-33.9, 18.4], [64.1, -21.9]]) {
            const c = Math.cos(la * Math.PI / 180);
            const u = [c * Math.cos(lo * Math.PI / 180), c * Math.sin(lo * Math.PI / 180), Math.sin(la * Math.PI / 180)];
            const want = s3.toSceneDir(O.earthToJ2000(u, jdUt1, jdTdb, opt));
            // The view's formula until 2026-12-12: GMST, precession, UT1 = UTC.
            const old = s3.toSceneDir(O.earthToJ2000(u, st.simMs / 864e5 + 2440587.5, jdTdb, { nutation: false }));
            const got = s3.earthTexturePoint(la, lo), n = Math.hypot(...got);
            const g = got.map(v => v / n);
            const ang = v => Math.acos(Math.max(-1, Math.min(1, v[0] * g[0] + v[1] * g[1] + v[2] * g[2])));
            out.push({ err: ang(want), old: ang(old), mirror: ang(s3.toSceneDir(O.earthToJ2000([u[0], -u[1], u[2]], jdUt1, jdTdb))),
                anti: ang(want.map(v => -v)) });
        }
        return { out, polar: er.polar };
    });
    expect(fit.polar).toBe(true);
    console.log('day map vs ranging chain (rad):', fit.out.map(f => f.err.toExponential(1)).join(' '), '· old view:', fit.out.map(f => f.old.toExponential(1)).join(' '));
    for (const f of fit.out) {
        // float32 mesh matrix: ~1e-7. The old GMST/UT1=UTC view is the control (nutation alone is ~5e-5).
        expect(f.err).toBeLessThan(1e-6);
        expect(f.old).toBeGreaterThan(5e-6);
        expect(f.anti).toBeGreaterThan(3);
    }
    expect(Math.max(...fit.out.map(f => f.mirror))).toBeGreaterThan(0.5);

    // The Sun: orientation readout, and NOAA's regions on the disc.
    await expect(page.locator('#lv-sunrot')).toContainText(/Carrington L0 \d+\.\d\d° · B0 [+−]\d\.\d\d° · P [+−]\d+\.\d\d°/);
    await expect(page.locator('#lv-regions')).toContainText('facing Earth', { timeout: 20_000 });
    await expect(page.locator('#lv-regions')).toContainText('largest AR 4233');
    const info = await page.evaluate(() => window.__orbitLab.sun());
    // The superseded history row is dropped, the newest report kept.
    expect(info.spots.map(s => s.region).sort()).toEqual(['4230', '4231', '4232', '4233', '4234', '4235']);
    const ar = id => info.spots.find(s => s.region === id);
    // A report's positions are valid at 24:00 UT of its day (hero-sun-model
    // REPORT_VALID_H, measured on real feed snapshots — tests/hero-sun-model.mjs).
    // The pinned instant is 00:30 UT of that day, 23.5 h EARLIER, so the
    // region reported at W62 is still ~13° east of it. (Until 2026-12-24 the
    // anchor was 00 UT and this read +0.27°: every region a day too far west.)
    expect(ar('4230').lonDeg - 62).toBeLessThan(-12.0);
    expect(ar('4230').lonDeg - 62).toBeGreaterThan(-13.8);

    // Through the Sun telescope: the drawn regions are dark, on the right side.
    await page.click('[data-view=sunscope]');
    await page.waitForTimeout(1500);
    const read = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => {
        const lab = window.__orbitLab, s3 = lab.scene3d, info = lab.sun();
        const c = document.querySelector('#orbit3d canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
        const k = c.width / c.clientWidth;
        const lum = (x, y) => { const px = new Uint8Array(4 * 9); g.readPixels(Math.round(x * k) - 1, c.height - Math.round(y * k) - 1, 3, 3, g.RGBA, g.UNSIGNED_BYTE, px);
            let s = 0; for (let i = 0; i < px.length; i += 4) s += .2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]; return s / 9; };
        const out = {};
        for (const id of ['4233', '4230', '4231']) {
            const sp = info.spots.find(s => s.region === id), at = s3.sunSurfaceScreen(sp.dir);
            // Reference: the same Stonyhurst latitude mirrored across the central meridian is plain photosphere.
            const ref = s3.sunSurfaceScreen(window.__ppStony(sp.latDeg, -sp.lonDeg));
            out[id] = { x: at.x, facing: at.facing, spot: lum(at.x, at.y), ref: lum(ref.x, ref.y) };
        }
        out.centre = s3.sunScreen();
        done(out);
    })));
    await page.evaluate(async () => {
        const OR = await import('/js/orbit-precision/orient.js');
        window.__ppStony = (la, lo) => {
            const sun = window.__ppSun; return OR.stonyhurstToJ2000(la, lo, sun);
        };
    });
    // The Stonyhurst helper needs the Sun vector the page used: rebuild it from a spot (lon 0 direction).
    await page.evaluate(() => { window.__ppSun = window.__orbitLab.sunVector(); });
    const on = await read();
    console.log('regions through the Sun telescope:', JSON.stringify(on));
    for (const id of ['4233', '4231']) {
        expect(on[id].facing).toBe(true);
        expect(on[id].spot).toBeLessThan(on[id].ref * 0.85);
    }
    // West-positive: W62 (AR 4230) right of the disc centre, E58 (AR 4233) left.
    expect(on['4230'].x).toBeGreaterThan(on.centre.x);
    expect(on['4233'].x).toBeLessThan(on.centre.x);
    // Negative control: with the spots removed the same pixels read as photosphere.
    await page.evaluate(() => { window.__orbitLab.scene3d.setSpots([]); window.__orbitLab.freezeSpots = true; });
    const off = await read();
    expect(off['4233'].spot).toBeGreaterThan(off['4233'].ref * 0.9);
});

test('a dead NOAA region feed draws no regions and says so (control)', async ({ page }) => {
    await page.route('**/api/noaa/regions', r => r.fulfill({ status: 503, body: '' }));
    await page.addInitScript(pin('2026-12-12T00:30:00Z'));
    await page.goto('/orbit-precision.html?mode=live');
    await noBanner(page);
    await expect(page.locator('#lv-source')).toContainText('Started from DE440', { timeout: 60_000 });
    await expect(page.locator('#lv-regions')).toContainText('did not load — no regions drawn', { timeout: 20_000 });
    expect((await page.evaluate(() => window.__orbitLab.sun())).spots).toEqual([]);
    await expect(page.locator('#lv-sunrot')).toContainText('Carrington L0');
});
