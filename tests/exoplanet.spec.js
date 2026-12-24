/**
 * exoplanet.spec.js — the Exoplanet Simulator page (exoplanet.html)
 *
 *   npx playwright test tests/exoplanet.spec.js
 *
 * No network: the page reads only the baked data/exoplanets/catalog.json.
 * Pins: boots without console errors and draws a non-blank 3D stage; the
 * default planet's atmosphere is badged ASSUMED; Earth's is not (it is the
 * calibration) and comes out at 288 K; a what-if slider turns its badge
 * pink and moves the number; the close-up view runs; a deep link selects a
 * planet; search finds one by alias; and the NEGATIVE CONTROL — the catalogue
 * missing ⇒ the chip says so and no planet is drawn. The geography panel:
 * plates on Earth, a stagnant lid on Mars, a magma ocean on a lava world, a
 * new seed rolls a new planet, and no water ⇒ no ocean (its negative control).
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 120_000 });

function recorder(page) {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    return errors;
}
async function boot(page, url = '/exoplanet.html') {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('body[data-ready="1"]', { timeout: 60_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
}
const slide = (page, id, v) => page.locator(`#${id}`).evaluate((el, val) => { el.value = String(val); el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const rowText = (page, label) => page.locator('.xp-table tr', { has: page.locator(`th:text-is("${label}")`) }).first();

test('boots on TRAPPIST-1 e, draws the stage, and labels the atmosphere as assumed', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await expect(page.locator('#xp-chip-cat')).toHaveAttribute('data-state', 'ok');
    await expect(page.locator('#xp-title')).toHaveText('TRAPPIST-1 e');
    await expect(rowText(page, 'Atmosphere').locator('.xp-badge')).toHaveAttribute('data-kind', 'assumed');
    await expect(rowText(page, 'Temperature').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    await expect(page.locator('#xp-notes')).toContainText('No measurement constrains');
    // the stage drew something: the canvas is not one flat colour
    await page.waitForTimeout(1500);
    const shot = await page.locator('#xp-stage').screenshot();
    const distinct = await page.evaluate(async (b64) => {
        const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data; const set = new Set();
        for (let i = 0; i < d.length; i += 4 * 97) set.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
        return set.size;
    }, shot.toString('base64'));
    expect(distinct).toBeGreaterThan(12);
    expect(errors).toEqual([]);
});

test('Earth is the calibration: known atmosphere, 288 K; a what-if turns the badge pink', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await page.locator('#xp-featured button', { hasText: /^Earth$/ }).click();
    await expect(page.locator('#xp-title')).toHaveText('Earth');
    await expect(rowText(page, 'Atmosphere').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    // 288 K is the calibration at S = 1; the catalogue's Sun (5778 K, not the
    // IAU 5772 K) and internal heat put the readout at 288–289 K
    await expect(rowText(page, 'Mean surface temperature')).toContainText(/28[89] K/);
    const r0 = await page.evaluate(() => window.__exo.result.climate.meanK);
    await page.locator('#xp-sa').evaluate((el) => { el.value = '0.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(rowText(page, 'Semi-major axis').locator('.xp-badge')).toHaveAttribute('data-kind', 'whatif');
    const r1 = await page.evaluate(() => window.__exo.result.climate.meanK);
    expect(r1).toBeLessThan(r0 - 20);      // √2 farther out ⇒ T falls by 2^-¼ ≈ 16 %
    await page.locator('#xp-reset').click();
    await expect(rowText(page, 'Mean surface temperature')).toContainText(/28[89] K/);
    expect(errors).toEqual([]);
});

test('close-up view, deep link, and alias search', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=55%20Cancri%20e');
    await expect(page.locator('#xp-title')).toHaveText('55 Cancri e');
    await expect(rowText(page, 'Atmosphere')).toContainText('No atmosphere');
    await page.locator('[data-view="planet"]').click();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__exo.stage.view)).toBe('planet');
    await page.fill('#xp-search', 'Kepler-62 f');
    await page.locator('#xp-results button').first().click();
    await expect(page.locator('#xp-title')).toHaveText('Kepler-62 f');
    expect(page.url()).toContain('planet=Kepler-62');
    expect(errors).toEqual([]);
});

test('the rest of the system is drawn and a sibling opens on click', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=TRAPPIST-1%20e');
    const labels = page.locator('.xp-label:not(.xp-label-sel)');
    await expect(labels).toHaveCount(6);
    await page.locator('.xp-label', { hasText: /^TRAPPIST-1 f$/ }).click();
    await expect(page.locator('#xp-title')).toHaveText('TRAPPIST-1 f');
    await expect(page.locator('.xp-label:not(.xp-label-sel)')).toHaveCount(6);
    expect(errors).toEqual([]);
});

test('the energy-balance climate: TRAPPIST-1 f has two climates and the toggle switches the globe’s', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=TRAPPIST-1%20f');
    await expect(page.locator('#xp-start-wrap')).toBeVisible();
    const warm = await page.evaluate(() => window.__exo.result.climate.meanK);
    await page.locator('[data-start="cold"]').click();
    const cold = await page.evaluate(() => window.__exo.result.climate.meanK);
    expect(cold).toBeLessThan(warm - 3);
    // negative control: the simple pattern has no ice and one climate
    await page.selectOption('#xp-model', 'pattern');
    await expect(page.locator('#xp-start-wrap')).toBeHidden();
    expect(await page.evaluate(() => window.__exo.result.climate.ebm)).toBeNull();
    expect(errors).toEqual([]);
});

test('the transit panel draws a dip whose depth is the kernel’s, and says whether Earth sees it', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=HD%20189733%20b');
    await expect(page.locator('#xp-transit svg path.xp-curve')).toHaveCount(1);
    await expect(page.locator('#xp-transit')).toContainText('seen from Earth it crosses its star');
    await boot(page, '/exoplanet.html?planet=Proxima%20Centauri%20b');
    await expect(page.locator('#xp-transit')).toContainText('no orbital tilt');
    expect(errors).toEqual([]);
});

test('geography: plates on Earth, a stagnant lid on Mars, a magma ocean on 55 Cancri e; water and seed are controls', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const geoRow = label => page.locator('#xp-geo .xp-table tr', { has: page.locator(`th:text-is("${label}")`) }).first();
    await expect(geoRow('Tectonics')).toContainText('Plate tectonics');
    await expect(geoRow('Ocean')).toContainText('% of the surface');
    await expect(geoRow('Rivers')).toBeVisible();
    expect(await page.locator('#xp-geo svg rect').count()).toBeGreaterThan(8);
    const s0 = await page.evaluate(() => window.__exo.geo.geo.stats);
    expect(s0.oceanFraction).toBeGreaterThan(0.4);
    expect(s0.erodedKm3).toBeGreaterThan(0);
    // a new seed is a different planet
    await page.locator('#xp-reroll').click();
    const s1 = await page.evaluate(() => window.__exo.geo.geo.stats);
    expect(s1.highest.lat).not.toBe(s0.highest.lat);
    // negative control: no water ⇒ no ocean, no rivers, and the globe draws no sea
    await page.locator('#xp-gel').evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(geoRow('Ocean')).toHaveCount(0);
    await expect(geoRow('Rivers')).toHaveCount(0);
    expect(await page.evaluate(() => window.__exo.stage.planetMat.uniforms.uSeaOn.value)).toBe(0);
    expect(await page.evaluate(() => window.__exo.stage.planetMat.uniforms.uHasGeo.value)).toBe(1);
    // the regime is a control
    await page.selectOption('#xp-regime', 'stagnant');
    await expect(geoRow('Tectonics')).toContainText('Stagnant lid');
    await expect(geoRow('Plates')).toHaveCount(0);

    await boot(page, '/exoplanet.html?planet=Mars');
    await expect(geoRow('Tectonics')).toContainText('Stagnant lid');
    await expect(geoRow('Tallest a mountain can stand')).toContainText(/2[56]\.?\d* km/);
    // an airless lava world keeps a solid night side (a stagnant lid, molten by
    // day); wrap it in Venus's air and the whole surface melts: a magma ocean
    await boot(page, '/exoplanet.html?planet=55%20Cancri%20e');
    await expect(geoRow('Tectonics')).toContainText('Stagnant lid');
    await page.selectOption('#xp-atm', 'venus');
    await expect(geoRow('Tectonics')).toContainText('Magma ocean');
    await expect(page.locator('#xp-regime')).toBeDisabled();
    expect(errors).toEqual([]);
});

test('the reader controls the world: a world type, a typed seed, plate and plume counts, and a link that reproduces it', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=TRAPPIST-1%20e');
    const geoRow = label => page.locator('#xp-geo .xp-table tr', { has: page.locator(`th:text-is("${label}")`) }).first();
    const own = await page.locator('#xp-seed').inputValue();
    await expect(geoRow('Seed').locator('.xp-badge')).toHaveAttribute('data-kind', 'assumed');
    // a world type is a what-if: it sets the atmosphere, and the badge says so
    await page.selectOption('#xp-world', 'supercontinent');
    await expect(geoRow('Land masses')).toContainText(/^Land masses1\b/);
    await expect(rowText(page, 'Atmosphere').locator('.xp-badge')).toHaveAttribute('data-kind', 'whatif');
    expect(page.url()).toContain('world=supercontinent');
    // a typed seed grows a different world and goes into the link
    await page.fill('#xp-seed', '424242');
    await page.locator('#xp-seed').dispatchEvent('change');
    await expect(geoRow('Seed').locator('.xp-badge')).toHaveAttribute('data-kind', 'whatif');
    expect(page.url()).toContain('seed=424242');
    const hi = await page.evaluate(() => window.__exo.geo.geo.stats.highest);
    // plate and plume counts are honoured
    await page.locator('#xp-plates').evaluate(el => { el.value = '4'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(geoRow('Plates')).toContainText(/^Plates4\b/);
    await page.locator('#xp-plumes').evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(await page.evaluate(() => window.__exo.geo.geo.volcanoes.length)).toBe(0);
    // the link reproduces the world exactly
    await boot(page, '/exoplanet.html?planet=TRAPPIST-1%20e&world=supercontinent&seed=424242');
    await expect(page.locator('#xp-seed')).toHaveValue('424242');
    await expect(page.locator('#xp-world')).toHaveValue('supercontinent');
    expect(await page.evaluate(() => window.__exo.geo.geo.stats.highest)).toEqual(hi);
    // and "Planet's own" goes back
    await page.locator('#xp-seed-own').click();
    await expect(page.locator('#xp-seed')).toHaveValue(own);
    expect(page.url()).not.toContain('seed=');
    // an ocean world drowns it; a junk link value is ignored
    await page.selectOption('#xp-world', 'ocean');
    expect(await page.evaluate(() => window.__exo.geo.geo.stats.oceanFraction)).toBeGreaterThan(0.999);
    await boot(page, '/exoplanet.html?planet=TRAPPIST-1%20e&world=nonsense&seed=abc');
    await expect(page.locator('#xp-world')).toHaveValue('auto');
    await expect(page.locator('#xp-seed')).toHaveValue(own);
    expect(errors).toEqual([]);
});

test('through time: the history grows, scrubs from the disk to the future, and drops when the planet changes', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    await page.locator('#xp-hist-run').click();
    await page.waitForSelector('body[data-history="on"]', { timeout: 200_000 });
    // it was grown off the main thread, by the Web Worker
    expect(await page.evaluate(() => window.__exo.histMode)).toBe('worker');
    await expect(page.locator('#xp-hist-status')).toContainText('background worker');
    // it opens on today, and today is the reader's planet: one ocean, ~288 K
    await expect(page.locator('#xp-hist-when')).toContainText('today');
    const today = await page.evaluate(() => window.__exo.hist.frame);
    expect(today.phase).toBe('surface');
    expect(Math.abs(today.meanK - 288)).toBeLessThan(5);
    expect(Math.abs(today.gelM - 2620)).toBeLessThan(10);
    expect(await page.locator('#xp-hist-chart svg path').count()).toBeGreaterThanOrEqual(5);
    // scrub to the disk: the disk is drawn, the planet is a growing embryo
    const seek = t => page.evaluate(t => { const S = window.__exo; const el = document.getElementById('xp-hist-t'); el.value = String(Math.round(S.hist.axis.toU(t) * 1000)); el.dispatchEvent(new Event('input')); }, t);
    await seek(1);
    await expect.poll(() => page.evaluate(() => window.__exo.hist.frame.phase)).toBe('disk');
    // the frame is made in the worker and lands on the stage a moment later
    await expect.poll(() => page.evaluate(() => { const H = window.__exo.hist; return H.frameShown === H.frameWanted && window.__exo.stage.disk?.visible; })).toBe(true);
    expect(await page.evaluate(() => window.__exo.hist.frame.radiusFraction)).toBeLessThan(1);
    // F5: in the gas era the stage draws the migration track (where it formed, the snow line, the drift)
    expect(await page.evaluate(() => window.__exo.stage.migGroup.children.length)).toBe(3);
    // at a giant impact the stage draws the impactor's incoming path
    await page.locator('#xp-hist-events button', { hasText: 'giant impact' }).first().click();
    await expect.poll(() => page.evaluate(() => { const H = window.__exo.hist; return H.frameShown === H.frameWanted && window.__exo.stage.trajLine.visible; }), { timeout: 60_000 }).toBe(true);
    await expect(page.locator('#xp-hist-frame')).toContainText('Incoming path');
    // the far future is a projection, and the star is brighter
    // the whole frame — climate solve, relief, textures — is made by the worker: a frame on another plate snapshot gets ITS surface
    expect(await page.evaluate(() => window.__exo.hist.frames.mode)).toBe('worker');
    // poll on the frame asked FOR, not just shown === wanted (that is already true of the last frame)
    const settled = t => page.evaluate(t => { const H = window.__exo.hist; return Math.abs(H.frameWanted - t) < 20 && H.frameShown === H.frameWanted && H.reliefShown === H.reliefWanted; }, t);
    await seek(2500);
    await expect.poll(() => settled(2500), { timeout: 60_000 }).toBe(true);
    expect(await page.evaluate(() => window.__exo.hist.frame.phase)).toBe('surface');
    const k2500 = await page.evaluate(() => window.__exo.hist.reliefShown);
    expect(await page.evaluate(() => window.__exo.hist.frames.ms)).toBeGreaterThan(0);
    await seek(5600);
    await expect.poll(() => settled(5600), { timeout: 60_000 }).toBe(true);
    expect(await page.evaluate(() => window.__exo.hist.reliefShown)).not.toBe(k2500);
    await expect(page.locator('#xp-hist-when')).toContainText('projection');
    // by then the oceans have boiled, and the XUV-limited escape is slow: a Gyr on, most of the water is still in the air as steam
    expect(await page.evaluate(() => window.__exo.hist.frame.steam)).toBe(true);
    expect(await page.evaluate(() => window.__exo.hist.frame.meanK)).toBeGreaterThan(1400);
    expect(await page.evaluate(() => window.__exo.hist.frame.S)).toBeGreaterThan(1);
    // the air followed the steam: an ocean's weight, and the readout says what it is made of
    expect(await page.evaluate(() => window.__exo.hist.frame.pressureBar)).toBeGreaterThan(100);
    await expect(page.locator('#xp-hist-frame')).toContainText('Air pressure');
    // before that, the oceans boiled into a steam atmosphere: a band on the chart and a hot, waterless frame
    expect(await page.locator('#xp-hist-chart .xp-hist-steam').count()).toBeGreaterThan(0);
    const tSteam = await page.evaluate(() => { const e = window.__exo.hist.h.events.find(x => x.kind === 'steam'); return e.tMyr + 15; });
    await seek(tSteam);
    await expect.poll(() => settled(tSteam), { timeout: 60_000 }).toBe(true);
    await expect(page.locator('#xp-hist-frame')).toContainText('steam atmosphere');
    await expect(page.locator('#xp-hist-frame')).toContainText('in the air as steam');
    expect(await page.evaluate(() => window.__exo.hist.frame.meanK)).toBeGreaterThan(1400);
    // an event jumps the clock
    await page.locator('#xp-hist-events [data-ev]').first().click();
    await expect.poll(() => page.evaluate(() => window.__exo.hist.frame.tMyr)).toBeLessThan(1);
    // NEGATIVE CONTROL: change the planet ⇒ the history is dropped, not shown stale
    await page.locator('#xp-sa').evaluate(el => { el.value = '0.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(page.locator('#xp-hist-body')).toBeHidden();
    await expect(page.locator('#xp-hist-status')).toContainText('grow its history again');
    expect(await page.evaluate(() => window.__exo.stage.disk?.visible ?? false)).toBe(false);
    expect(errors).toEqual([]);
});

test('through time: the starting conditions are the reader’s — a frozen start and a set amount of water', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    await page.locator('#xp-hist-init summary').click();
    await expect(page.locator('#xp-hist-init-sum')).toContainText('the planet’s own');
    // the water box is live only when the history starts from it
    await expect(page.locator('#xp-hist-oceans')).toBeDisabled();
    await page.locator('#xp-hist-water').selectOption('forward');
    await expect(page.locator('#xp-hist-oceans')).toBeEnabled();
    await page.locator('#xp-hist-oceans').fill('2');
    await page.locator('#xp-hist-start').selectOption('cold');
    await page.locator('#xp-hist-iseed').fill('4242');
    await page.locator('#xp-hist-iseed').dispatchEvent('change');
    await expect(page.locator('#xp-hist-init-sum')).toContainText('bombardment seed 4242');
    await page.locator('#xp-hist-mig').selectOption('off');
    await expect(page.locator('#xp-hist-init-sum')).toContainText('no migration');
    await page.locator('#xp-hist-mig').selectOption('on');
    await expect(page.locator('#xp-hist-init-sum')).toContainText('2.0 Earth oceans at the start');
    await expect(page.locator('#xp-hist-init-sum')).toContainText('frozen start');
    await page.locator('#xp-hist-run').click();
    await page.waitForSelector('body[data-history="on"]', { timeout: 200_000 });
    const h = await page.evaluate(() => { const h = window.__exo.hist.h; return { first: h.points.find(q => q.phase === 'surface'), water: h.water.totalM, events: h.events.map(e => e.kind) }; });
    expect(h.first.snowball).toBe(true);
    expect(h.events).toContain('thaw');
    expect(Math.abs(h.water - 2 * 2620)).toBeLessThan(1);
    await expect(page.locator('#xp-hist-events')).toContainText('starts frozen');
    // the late bombardment: seeded as typed, drawn as a chart row, read out at an instant
    const imp = await page.evaluate(() => ({ seed: window.__exo.hist.h.impacts?.seed, n: window.__exo.hist.h.impacts?.listed.length }));
    expect(imp.seed).toBe(4242);
    expect(imp.n).toBeGreaterThan(50);
    await expect(page.locator('#xp-hist-chart .xp-hist-impacts')).toHaveCount(1);
    await expect(page.locator('#xp-hist-chart')).toContainText('Large impacts');
    // F1 + F3: the giant impacts carry numbers, and where it formed is an event
    await expect(page.locator('#xp-hist-events')).toContainText('km/s');
    await expect(page.locator('#xp-hist-events')).toContainText('snow line');
    await page.locator('#xp-hist-events button', { hasText: 'last basin-sized impact before today' }).click();
    await expect(page.locator('#xp-hist-frame')).toContainText('Latest large impact');
    // changing a starting condition under a shown history says it needs growing again
    await page.locator('#xp-hist-start').selectOption('warm');
    await expect(page.locator('#xp-hist-status')).toContainText('grow the history again');
    expect(errors).toEqual([]);
});

test('through time without a worker: the same history grows on the page, and a run can be cancelled', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = recorder(page);
    // NEGATIVE CONTROL for the worker path: its script fails to load ⇒ the page grows the history itself
    await page.route('**/js/exoplanet/history-worker.js', r => r.fulfill({ status: 404, body: '' }));
    await boot(page, '/exoplanet.html?planet=Earth');
    await page.locator('#xp-hist-run').click();
    await page.waitForSelector('body[data-history="on"]', { timeout: 200_000 });
    expect(await page.evaluate(() => [window.__exo.histMode, window.__exo.histFallback])).toEqual(['slices', 'worker-error']);
    expect(await page.evaluate(() => window.__exo.hist.frames.mode)).toBe('page');
    expect(await page.evaluate(() => { const H = window.__exo.hist; return H.frameShown === H.frameWanted && H.reliefShown === H.reliefWanted; })).toBe(true);
    await expect(page.locator('#xp-hist-status')).toContainText('in slices on this page');
    const today = await page.evaluate(() => window.__exo.hist.frame);
    expect(Math.abs(today.meanK - 288)).toBeLessThan(5);
    // a change mid-run cancels it: nothing appears afterwards
    await page.locator('#xp-hist-run').click();
    await expect.poll(() => page.evaluate(() => !!window.__exo.histRun)).toBe(true);
    await page.locator('#xp-sa').evaluate(el => { el.value = '0.5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(await page.evaluate(() => window.__exo.histRun)).toBeNull();
    await page.waitForTimeout(1500);
    await expect(page.locator('#xp-hist-body')).toBeHidden();
    expect(errors.filter(e => !/history-worker|404/.test(e))).toEqual([]);
});

test('negative control: no catalogue ⇒ the chip says so and nothing is drawn', async ({ page }) => {
    await page.route('**/data/exoplanets/catalog.json', (r) => r.fulfill({ status: 404, body: '' }));
    await page.goto('/exoplanet.html', { waitUntil: 'load' });
    await expect(page.locator('#xp-chip-cat')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('#xp-title')).toHaveText('—');
    expect(await page.evaluate(() => window.__exo.result)).toBeNull();
});

test('the star card: the Sun through the kernel, an M dwarf refused a spin it cannot be given', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const card = page.locator('#xp-star');
    await expect(card).toContainText('yellow dwarf, class G2');
    const spin = page.locator('#xp-star tr', { has: page.locator('th', { hasText: /^Spin/ }) }).first();
    await expect(spin).toContainText(/2[5-7](\.\d)? d/);
    // the stage draws the kernel's star: the Sun's temperature, spots at its low activity, its 26-day spin
    const sunLook = await page.evaluate(() => { const st = window.__exo.stage; const u = st.starMat.uniforms; return { teff: u.uTeff.value, spots: u.uSpots.value, spin: st.starSpinDays }; });
    expect(sunLook.teff).toBeGreaterThan(5700);
    expect(sunLook.spots).toBeGreaterThan(0.1); expect(sunLook.spots).toBeLessThan(0.4);
    expect(sunLook.spin).toBeGreaterThan(25); expect(sunLook.spin).toBeLessThan(27);
    await boot(page, '/exoplanet.html?planet=Proxima%20Centauri%20b');
    await expect(card).toContainText('below the lightest star');
    // negative control: no activity law reaches it, so it is drawn without spots or spin
    const pLook = await page.evaluate(() => { const st = window.__exo.stage; return { spots: st.starMat.uniforms.uSpots.value, spin: st.starSpinDays }; });
    expect(pLook.spots).toBe(-1); expect(pLook.spin).toBeNull();
    expect(errors).toEqual([]);
});

test('swap the star: keep the sunlight moves the planet, keep the orbit changes the light; a link reproduces it', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=TRAPPIST-1%20e');
    await expect(page.locator('.xp-label:not(.xp-label-sel)')).toHaveCount(6);
    await page.selectOption('#xp-swap', 'sun');
    await expect(page.locator('#xp-swap-note')).toContainText('same starlight');
    await expect(rowText(page, 'Temperature').locator('.xp-badge')).toHaveAttribute('data-kind', 'whatif');
    await expect(page.locator('.xp-label:not(.xp-label-sel)')).toHaveCount(0);   // the siblings' orbits belonged to the old star
    expect(page.url()).toContain('star=sun');
    await page.click('[data-swapmode="orbit"]');
    await expect(page.locator('#xp-swap-note')).toContainText('the starlight it had');
    // the link reproduces the swap
    await boot(page, '/exoplanet.html?planet=Earth&star=m-late&starmode=orbit');
    await expect(page.locator('#xp-swap')).toHaveValue('m-late');
    await expect(page.locator('#xp-star')).toContainText('TRAPPIST-1');
    // negative control: its own star again ⇒ measured, no note of a move
    await page.selectOption('#xp-swap', '');
    await expect(rowText(page, 'Temperature').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    expect(page.url()).not.toContain('star=');
    expect(errors).toEqual([]);
});

// ── 2026-12-23: parameters beside the view, seasons, the temperature map ────
test('the parameters sit beside the view; a moved control is marked and counted, and Reset clears it', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const stage = await page.locator('#xp-stage').boundingBox(), rail = await page.locator('#xp-params').boundingBox();
    expect(rail.x).toBeGreaterThan(stage.x + stage.width);                       // to the right of the canvas
    expect(rail.y).toBeLessThan(stage.y + stage.height); expect(rail.y + rail.height).toBeGreaterThan(stage.y);   // and level with it
    // every what-if control lives in the rail
    for (const id of ['xp-model', 'xp-atm', 'xp-water', 'xp-albedo', 'xp-tau', 'xp-pres', 'xp-obl', 'xp-lock', 'xp-sa', 'xp-sm', 'xp-sr', 'xp-world', 'xp-seed', 'xp-regime', 'xp-gel', 'xp-plates', 'xp-day', 'xp-grain', 'xp-latbias'])
        expect(await page.locator(`#xp-params #${id}`).count(), id).toBe(1);
    await expect(page.locator('#xp-glance .xp-tile')).toHaveCount(8);          // the eighth is the weather's
    await expect(page.locator('[data-grp-n="air"]')).toHaveText('');
    await page.locator('#xp-tau').evaluate(el => { el.value = '0.3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(page.locator('[data-grp-n="air"]')).toHaveText('1 changed');
    expect(await page.locator('#xp-tau').evaluate(el => el.closest('.xp-ctl').dataset.changed)).toBe('1');
    expect(await page.locator('#xp-albedo').evaluate(el => el.closest('.xp-ctl').dataset.changed)).toBeUndefined();
    await page.locator('#xp-reset').click();
    await expect(page.locator('[data-grp-n="air"]')).toHaveText('');
    expect(errors).toEqual([]);
});

test('a tilted planet has a year: it is drawn tilted, the season follows the orbit, and land swings further than the sea (a locked planet is the control)', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const st = await page.evaluate(() => { const S = window.__exo; return { stats: S.year.stats, tiltZ: S.stage.planet.rotation.z, has: S.stage.planetMat.uniforms.uSeasonHas.value }; });
    expect(st.has).toBe(1);
    expect(Math.abs(st.tiltZ * 180 / Math.PI + 23.44)).toBeLessThan(0.01);       // the axis leans by the obliquity
    expect(st.stats.land.halfRangeK).toBeGreaterThan(2 * st.stats.sea.halfRangeK);
    expect(st.stats.land.lagDays).toBeLessThan(st.stats.sea.lagDays);
    await expect(page.locator('#xp-seasons')).toContainText('Through the year');
    await expect(page.locator('#xp-year-seg')).toBeVisible();
    // jumping to a solstice puts the planet there and the chip says so; the shader's (cos λ, sin λ) follows
    await page.locator('#xp-jump').selectOption('90');
    await expect(page.locator('#xp-season')).toContainText('Northern summer');
    await expect.poll(() => page.evaluate(() => window.__exo.stage.planetMat.uniforms.uSeasonCS.value.y)).toBeGreaterThan(0.999);
    await page.locator('#xp-jump').selectOption('270');
    await expect(page.locator('#xp-season')).toContainText('Northern winter');
    await expect.poll(() => page.evaluate(() => window.__exo.stage.planetMat.uniforms.uSeasonCS.value.y)).toBeLessThan(-0.999);
    expect(await page.evaluate(() => window.__exo.stage.planetMat.uniforms.uSeasonOn.value)).toBe(1);
    // the year's average switches the anomaly off in the shader
    await page.locator('[data-year="mean"]').click();
    await expect.poll(() => page.evaluate(() => window.__exo.stage.planetMat.uniforms.uSeasonOn.value)).toBe(0);
    await expect(page.locator('#xp-season')).toContainText('Year average');
    // no tilt ⇒ no year
    await page.locator('#xp-obl').evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect.poll(() => page.evaluate(() => window.__exo.year)).toBeNull();
    await expect(page.locator('#xp-year-seg')).toBeHidden();
    await expect(page.locator('#xp-seasons')).toContainText('no seasons');
    // CONTROL: a tidally locked planet has none either, and is not tilted
    await page.locator('#xp-featured button', { hasText: /^TRAPPIST-1 e$/ }).click();
    await expect(page.locator('#xp-title')).toHaveText('TRAPPIST-1 e');
    expect(await page.evaluate(() => [window.__exo.year, window.__exo.stage.planet.rotation.z, window.__exo.stage.planetMat.uniforms.uSeasonHas.value])).toEqual([null, -0, 0]);
    await expect(page.locator('#xp-season')).toBeHidden();
    expect(errors).toEqual([]);
});

test('the temperature map: a legend from the kernel’s ramp, different pixels from natural colour, and a probe that reads the kernel under the pointer', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    await page.locator('[data-view="planet"]').click();
    await page.waitForTimeout(2500);
    await page.evaluate(() => { window.scrollTo(0, 0); window.__exo.stage.setPaused(true); });
    // mean colour of the disc's middle, read from the canvas on a frame drawn for the read
    const meanRGB = () => page.evaluate(() => {
        const st = window.__exo.stage; st.frame();
        const c = st.renderer.domElement, g = document.createElement('canvas'); g.width = 64; g.height = 64;
        const x = g.getContext('2d'); x.drawImage(c, c.width * 0.4, c.height * 0.4, c.width * 0.2, c.height * 0.2, 0, 0, 64, 64);
        const d = x.getImageData(0, 0, 64, 64).data; const s = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
        return s.map(v => v / (d.length / 4));
    });
    await expect(page.locator('#xp-tlegend')).toBeHidden();
    const nat = await meanRGB();
    await page.locator('[data-surface="temperature"]').click();
    await expect(page.locator('#xp-tlegend')).toBeVisible();
    await expect(page.locator('#xp-tlegend')).toContainText('0 °C');           // Earth's range straddles freezing: the white point sits on it
    expect(await page.evaluate(() => window.__exo.stage.planetMat.uniforms.uView.value)).toBe(1);
    const map = await meanRGB();
    expect(Math.abs(map[0] - nat[0]) + Math.abs(map[1] - nat[1]) + Math.abs(map[2] - nat[2])).toBeGreaterThan(40);
    // the ramp on the stage is the kernel's range for what the year reaches
    const rp = await page.evaluate(() => { const S = window.__exo; return { ramp: S.stage.ramp, min: S.year.stats.minK, max: S.year.stats.maxK }; });
    expect(rp.ramp.loK).toBeLessThanOrEqual(rp.min); expect(rp.ramp.hiK).toBeGreaterThanOrEqual(rp.max);
    // the probe: over the disc it prints a temperature; off the disc it hides (the control)
    const box = await page.locator('#xp-stage').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
    await expect(page.locator('#xp-probe')).toBeVisible();
    await expect(page.locator('#xp-probe')).toContainText('°C');
    await expect(page.locator('#xp-probe')).toContainText(/°[NS]/);
    await page.mouse.move(box.x + 6, box.y + 6);
    await expect(page.locator('#xp-probe')).toBeHidden();
    expect(errors).toEqual([]);
});

test('weather: Earth gets three cells, rain that balances evaporation, a rain map and a probe; the day’s length changes the belts; no water ⇒ no rain and no air ⇒ no weather (controls)', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const wx = () => page.evaluate(() => { const w = window.__exo.wx; return w && { active: w.active, wet: w.wet, regime: w.circ.regime, cells: w.circ.cellsPerHemisphere, hadley: w.circ.hadleyDeg, rain: w.stats.meanRainMPerYr, evap: w.stats.evaporationMPerYr, desert: w.stats.desertShare, has: window.__exo.stage.hasWeather }; });
    const e = await wx();
    expect(e.regime).toBe('banded'); expect(e.cells).toBe(3); expect(Math.abs(e.hadley - 30)).toBeLessThan(0.2);
    expect(e.rain).toBeGreaterThan(0.7); expect(e.rain).toBeLessThan(1.2);
    expect(Math.abs(e.rain / e.evap - 1)).toBeLessThan(1e-8);                    // water conserved on the page's own field
    expect(e.has).toBe(true);
    await expect(page.locator('#xp-weather')).toContainText('3 cells per hemisphere');
    await expect(page.locator('#xp-weather')).toContainText('easterly (trade winds)');
    await expect(page.locator('#xp-weather')).toContainText('The land’s climates');
    await expect(rowText(page, 'Length of day').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    await expect(rowText(page, 'Rain on land / at sea')).toContainText('mm');
    expect(await page.evaluate(() => window.__exo.geoInfo.geo.rivers.length)).toBeGreaterThan(50);    // the rain feeds the rivers
    // the rain map
    await page.locator('[data-view="planet"]').click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => { window.scrollTo(0, 0); window.__exo.stage.setPaused(true); });
    const meanRGB = () => page.evaluate(() => {
        const st = window.__exo.stage; st.frame();
        const c = st.renderer.domElement, g = document.createElement('canvas'); g.width = 64; g.height = 64;
        const x = g.getContext('2d'); x.drawImage(c, c.width * 0.4, c.height * 0.4, c.width * 0.2, c.height * 0.2, 0, 0, 64, 64);
        const d = x.getImageData(0, 0, 64, 64).data; const s = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
        return s.map(v => v / (d.length / 4));
    });
    await page.locator('[data-surface="rain"]').click();
    await expect(page.locator('#xp-tlegend')).toContainText('Rain a year');
    expect(await page.evaluate(() => window.__exo.stage.planetMat.uniforms.uView.value)).toBe(2);
    const rain = await meanRGB();
    expect(rain[2]).toBeGreaterThan(rain[0] + 25);                               // the one-hue blue ramp
    const box = await page.locator('#xp-stage').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
    await expect(page.locator('#xp-probe')).toContainText('mm of rain a year');
    await expect(page.locator('#xp-probe')).toContainText(/wind from the [NSEW]|calm/);
    // a 6-hour day: a narrow tropical cell and more belts; the control is marked as moved
    await page.locator('#xp-day').evaluate(el => { el.value = String(Math.log10(6)); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect.poll(async () => (await wx()).cells, { timeout: 15_000 }).toBeGreaterThan(4);
    expect((await wx()).hadley).toBeLessThan(10);
    await expect(rowText(page, 'Length of day').locator('.xp-badge')).toHaveAttribute('data-kind', 'whatif');
    expect(await page.locator('#xp-day').evaluate(el => el.closest('.xp-ctl').dataset.changed)).toBe('1');
    // a very long day: one cell from equator to pole
    await page.locator('#xp-day').evaluate(el => { el.value = String(Math.log10(1500)); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect.poll(async () => (await wx()).regime, { timeout: 15_000 }).toBe('single');
    await page.locator('#xp-reset').click();
    await expect.poll(async () => (await wx()).cells, { timeout: 15_000 }).toBe(3);
    // CONTROL 1: no water ⇒ winds, no rain, no rivers
    await page.locator('#xp-water').selectOption('none');
    await expect.poll(async () => (await wx()).wet, { timeout: 15_000 }).toBe(false);
    expect((await wx()).rain).toBe(0);
    await expect(rowText(page, 'Rain')).toContainText('None');
    expect(await page.evaluate(() => window.__exo.geoInfo.geo.rivers.length)).toBe(0);
    await expect(page.locator('#xp-tlegend')).toContainText('no rain on this world');
    // CONTROL 2: no air ⇒ no weather at all, the rain view is refused
    await page.locator('#xp-atm').selectOption('airless');
    await expect.poll(async () => (await wx())?.active, { timeout: 15_000 }).toBe(false);
    await expect(page.locator('[data-surface="rain"]')).toBeDisabled();
    await expect(page.locator('[data-surface="natural"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(rowText(page, 'Weather')).toContainText('None');
    expect(errors).toEqual([]);
});

test('weather on a locked planet and on an exoplanet whose day is unknown: one overturning cell; the assumed day is said to be assumed', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    const w = await page.evaluate(() => { const x = window.__exo.wx; return { regime: x.circ.regime, rain: x.stats.meanRainMPerYr, evap: x.stats.evaporationMPerYr, day: window.__exo.result.rotation.day }; });
    expect(w.regime).toBe('locked'); expect(w.day.kind).toBe('derived');
    expect(Math.abs(w.rain / w.evap - 1)).toBeLessThan(1e-8);
    await expect(page.locator('#xp-weather')).toContainText('day side to night side');
    await expect(page.locator('#xp-day')).toBeDisabled();
    // set it spinning: the day becomes an ASSUMPTION and the page says so
    await page.locator('#xp-lock').selectOption('free');
    await expect.poll(() => page.evaluate(() => window.__exo.result.rotation.day.kind), { timeout: 15_000 }).toBe('assumed');
    await expect(rowText(page, 'Length of day').locator('.xp-badge')).toHaveAttribute('data-kind', 'assumed');
    await expect(page.locator('#xp-weather')).toContainText('The length of this planet’s day is unknown');
    await expect(page.locator('#xp-day')).toBeEnabled();
    expect(errors).toEqual([]);
});

test('land masses: continent size and where the land sits are controls, world types set them, and Reset clears them (the seeded world is the control)', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const land = () => page.evaluate(() => {
        const g = window.__exo.geoInfo.geo; let p = 0, a = 0;
        for (let j = 0; j < g.height; j++) for (let i = 0; i < g.width; i++) if (!g.ocean[j * g.width + i]) { a += g.grid.area[j]; if (Math.abs(g.grid.lat[j]) > Math.PI / 4) p += g.grid.area[j]; }
        return { count: g.stats.landMasses.count, top: g.stats.landMasses.largestShareOfLand, polar: p / a, opts: { ...window.__exo.geoOpts } };
    });
    const set = (id, v) => page.locator(id).evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    const base = await land();
    expect(base.opts.grain).toBe(1); expect(base.opts.latBias).toBe(0);
    await expect(rowText(page, 'Land masses')).toContainText('the largest holds');
    await set('#xp-grain', 1.4);
    await expect.poll(async () => (await land()).count, { timeout: 30_000 }).toBeGreaterThan(1.6 * base.count);
    await expect(page.locator('#xp-grain-v')).toContainText('finer');
    expect(await page.locator('#xp-grain').evaluate(el => el.closest('.xp-ctl').dataset.changed)).toBe('1');
    await set('#xp-grain', 0);
    await expect.poll(async () => (await land()).count, { timeout: 30_000 }).toBe(base.count);        // back to the seeded world exactly
    await set('#xp-latbias', 0.8);
    await expect.poll(async () => (await land()).polar, { timeout: 30_000 }).toBeGreaterThan(0.6);
    expect(base.polar).toBeLessThan(0.5);
    await expect(page.locator('#xp-latbias-v')).toContainText('poles');
    // a world type sets the same controls
    await page.locator('#xp-world').selectOption('equatorial');
    await expect.poll(async () => (await land()).polar, { timeout: 30_000 }).toBeLessThan(0.1);
    expect((await land()).opts.latBias).toBe(-0.8);
    await page.locator('#xp-world').selectOption('scattered');
    await expect.poll(async () => (await land()).opts.grain, { timeout: 30_000 }).toBe(2.4);
    expect((await land()).count).toBeGreaterThan(1.6 * base.count);
    await page.locator('#xp-reset').click();
    await expect.poll(async () => (await land()).count, { timeout: 30_000 }).toBe(base.count);
    expect((await land()).opts.grain).toBe(1);
    expect(errors).toEqual([]);
});

test('design a world from scratch: nothing is badged measured, the star and orbit sliders move the model, a starter rebuilds it, and it is saved and reopened from its link (a damaged link is the control)', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    await expect(page.locator('#xp-g-design')).toBeHidden();
    await expect(page.locator('#xp-check li[data-check="water"]')).toHaveAttribute('data-state', 'yes');
    await page.click('#xp-design-new');
    await expect(page.locator('body')).toHaveAttribute('data-design', '1');
    await expect(page.locator('#xp-title')).toHaveText('My world');
    await expect(page.locator('#xp-g-design')).toBeVisible();
    await expect(page.locator('#xp-g-body')).toBeHidden();
    await expect(page.locator('#xp-remix')).toBeHidden();
    // nothing in a designed world is measured, and none of it is a what-if
    await expect(page.locator('.xp-table .xp-badge[data-kind="measured"]')).toHaveCount(0);
    await expect(page.locator('.xp-table .xp-badge[data-kind="whatif"]')).toHaveCount(0);
    expect(await page.locator('.xp-table .xp-badge[data-kind="designed"]').count()).toBeGreaterThan(3);
    await expect(rowText(page, 'Temperature').locator('.xp-badge')).toHaveAttribute('data-kind', 'modelled');
    const read = () => page.evaluate(() => { const S = window.__exo, r = S.result; return { S: r.light.S, a: r.orbit.aAU, teff: r.star.teffK, T: r.climate.meanK, g: r.size.gravity, custom: S.planet.custom === true, known: r.atmosphere.known, ocean: S.geoInfo?.geo?.stats?.oceanFraction ?? null, seed: S.geoOpts.seed }; });
    const earth = await read();
    expect(earth.custom).toBe(true);
    expect(earth.known).toBe(false);
    expect(Math.abs(earth.S - 1)).toBeLessThan(1e-6);
    expect(Math.abs(earth.T - 288)).toBeLessThan(3);
    expect(earth.ocean).toBeGreaterThan(0.4);
    // a smaller star: cooler, and the planet keeps its light by moving in
    await slide(page, 'xd-smass', (Math.log10(0.5)));
    await page.waitForFunction(() => window.__exo.result.star.teffK < 4000);
    const dwarf = await read();
    expect(Math.abs(dwarf.S - 1)).toBeLessThan(1e-6);
    expect(dwarf.a).toBeLessThan(earth.a * 0.4);
    await expect(page.locator('#xd-star-note')).toContainText('GJ 887');
    // less light: a colder world, and the checklist follows
    await slide(page, 'xd-light', (Math.log10(0.3)));
    await page.waitForFunction(() => window.__exo.result.light.S < 0.31);
    expect((await read()).T).toBeLessThan(earth.T - 30);
    await expect(page.locator('#xp-check li[data-check="water"]')).toHaveAttribute('data-state', 'no');
    // heavier planet ⇒ more gravity; an explicit radius is kept and "auto" hands it back
    await slide(page, 'xd-pmass', (Math.log10(4)));
    await page.waitForFunction(g0 => window.__exo.result.size.gravity > g0 * 1.15, earth.g);
    await slide(page, 'xd-prad', (Math.log10(2.5)));
    await page.waitForFunction(() => Math.abs(window.__exo.result.size.rE - 2.5) < 0.02);
    await expect(page.locator('#xd-prad-auto')).toBeVisible();
    await page.click('#xd-prad-auto');
    await page.waitForFunction(() => window.__exo.result.provenance.radius === 'modelled');
    // a starter rebuilds the world but keeps the name
    await page.locator('#xd-name').fill('Tessera');
    await page.selectOption('#xd-starter', 'desert');
    await page.waitForFunction(() => window.__exo.geoOpts.world === 'desert' && window.__exo.result.light.S > 1.1);
    await expect(page.locator('#xp-title')).toHaveText('Tessera');
    await page.waitForFunction(() => (window.__exo.geoInfo?.geo?.stats?.oceanFraction ?? 1) < 0.45);
    // save it: a chip appears, the status says saved, and the link rebuilds exactly this world
    await expect(page.locator('#xd-status')).toHaveAttribute('data-dirty', '1');
    await page.click('#xd-save');
    await expect(page.locator('#xd-status')).toHaveAttribute('data-dirty', '0');
    await expect(page.locator('#xp-saved [data-open]')).toHaveText('Tessera');
    // the address bar is written a moment after a change: wait until it carries the world just saved
    await page.waitForFunction(() => new URL(location.href).searchParams.get('design') === JSON.parse(localStorage.getItem('pp_exo_designs_v1'))[0].code);
    const before = await read();
    const url = page.url();
    expect(url).not.toContain('planet=');
    await boot(page, url);
    await expect(page.locator('#xp-title')).toHaveText('Tessera');
    await expect(page.locator('#xd-status')).toHaveAttribute('data-dirty', '0');
    const after = await read();
    expect(after.seed).toBe(before.seed);
    expect(Math.abs(after.T - before.T)).toBeLessThan(1e-6);
    expect(Math.abs(after.ocean - before.ocean)).toBeLessThan(1e-9);
    // a change marks it unsaved; Reset all returns to the saved world
    await slide(page, 'xd-ecc', '0.3');
    await expect(page.locator('#xd-status')).toHaveAttribute('data-dirty', '1');
    await page.click('#xp-reset');
    await expect(page.locator('#xd-status')).toHaveAttribute('data-dirty', '0');
    // leaving for a real planet ends the design; the saved chip brings it back; × deletes it
    await page.click('#xp-featured button[data-display="Mars"]');
    await expect(page.locator('#xp-title')).toHaveText('Mars');
    await expect(page.locator('#xp-g-design')).toBeHidden();
    expect(page.url()).not.toContain('design=');
    await expect(rowText(page, 'Atmosphere').locator('.xp-badge')).toHaveAttribute('data-kind', 'measured');
    await page.click('#xp-saved [data-open]');
    await expect(page.locator('#xp-title')).toHaveText('Tessera');
    await page.click('#xp-saved [data-del]');
    await expect(page.locator('#xp-saved [data-open]')).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pp_exo_designs_v1')).length)).toBe(0);
    // control: a damaged link is not a design — the page opens on its default planet
    await boot(page, '/exoplanet.html?design=not-a-design');
    await expect(page.locator('#xp-title')).toHaveText('TRAPPIST-1 e');
    await expect(page.locator('#xp-g-design')).toBeHidden();
    expect(errors).toEqual([]);
});

test('remix a real planet and roll a random one: the remix keeps the planet’s light, air and seed; a world named Earth gets no measured air; the picture button gives a PNG', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const read = () => page.evaluate(() => { const S = window.__exo, r = S.result; return { S: r.light.S, T: r.climate.meanK, m: r.size.mE, key: r.atmosphere.key, known: r.atmosphere.known, tilt: r.climate.obliquityDeg, day: r.rotation.dayHours, dayKind: r.rotation.day.kind, seed: S.geoOpts.seed, name: S.planet.name }; });
    const real = await read();
    const realSeed = await page.evaluate(() => window.__exo.geoInfo.seed ?? null);
    expect(real.known).toBe(true);
    await page.click('#xp-remix');
    await expect(page.locator('#xp-title')).toHaveText('Earth remix');
    const mix = await read();
    expect(Math.abs(mix.S / real.S - 1)).toBeLessThan(1e-4);
    expect(Math.abs(mix.m - real.m)).toBeLessThan(1e-4);
    expect(mix.key).toBe(real.key);
    expect(mix.known).toBe(false);
    expect(Math.abs(mix.tilt - real.tilt)).toBeLessThan(1e-3);
    expect(Math.abs(mix.day - real.day)).toBeLessThan(1e-3);
    expect(mix.dayKind).toBe('whatif');
    expect(Math.abs(mix.T - real.T)).toBeLessThan(2);
    if (realSeed != null) expect(mix.seed).toBe(realSeed);
    // the name alone must not make a designed world "Earth"
    await page.locator('#xd-name').fill('Earth');
    await expect(page.locator('#xp-title')).toHaveText('Earth');
    expect((await read()).known).toBe(false);
    await expect(page.locator('.xp-table .xp-badge[data-kind="measured"]')).toHaveCount(0);
    // surprise me: a different, valid world each time, unsaved
    await page.click('#xd-random');
    await page.waitForFunction(() => window.__exo.planet.name !== 'Earth' && window.__exo.result.ok);
    const a = await read();
    await page.click('#xd-random');
    await page.waitForFunction(n => window.__exo.planet.name !== n && window.__exo.result.ok, a.name);
    const b = await read();
    expect(b.S === a.S && b.m === a.m).toBe(false);
    await expect(page.locator('#xd-status')).toHaveAttribute('data-dirty', '1');
    await expect(page.locator('#xp-check li').first()).toBeVisible();
    // the picture
    const png = await page.evaluate(() => window.__exo.stage ? window.__exo.stage.snapshot() : null);
    if (png) {
        expect(png.startsWith('data:image/png;base64,')).toBe(true);
        expect(png.length).toBeGreaterThan(5000);
        const [download] = await Promise.all([page.waitForEvent('download'), page.click('#xp-snap')]);
        expect(download.suggestedFilename()).toMatch(/\.png$/);
    }
    expect(errors).toEqual([]);
});

// ── 2026-12-23 UI pass: the view on the first screen, quick sliders, the jump bar ──
test('the view and its controls fit the first screen; a dragged slider keeps the grown world and one full pass follows; the jump bar and the method fold', async ({ page }) => {
    const errors = recorder(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page, '/exoplanet.html?planet=Earth');
    // the canvas, its buttons and the rail are all on the first screen (the canvas used to start at y = 519 of 900)
    const stage = await page.locator('#xp-stage').boundingBox(), bar = await page.locator('.xp-stagebar').first().boundingBox(), rail = await page.locator('#xp-params').boundingBox();
    expect(stage.y).toBeLessThan(340);
    expect(bar.y + bar.height).toBeLessThanOrEqual(900);
    expect(rail.y + rail.height).toBeLessThanOrEqual(900);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
    // every featured planet is still reachable: the strip scrolls sideways instead of wrapping
    const strip = await page.locator('#xp-strip').evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth, h: el.clientHeight }));
    expect(strip.sw).toBeGreaterThan(strip.cw); expect(strip.h).toBeLessThan(50);
    await expect(page.locator('#xp-glance .xp-tile')).toHaveCount(8);
    // a slider step during a drag: the mean temperature follows at once, the rain (a heavy field) waits …
    const rain = () => rowText(page, 'Rain, whole planet').locator('td').first().innerText();
    const meanT = () => page.locator('#xp-glance .xp-tile').nth(1).locator('b').innerText();
    const rain0 = await rain(), t0 = await meanT();
    const during = await page.evaluate(() => {
        const el = document.getElementById('xp-tau'); el.value = String(+el.value + 0.25);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        const row = [...document.querySelectorAll('.xp-table tr')].find(tr => tr.querySelector('th')?.textContent === 'Rain, whole planet');
        return { t: document.querySelectorAll('#xp-glance .xp-tile b')[1].textContent, rain: row.querySelector('td').innerText, fill: el.style.getPropertyValue('--xp-fill') };
    });
    expect(during.t).not.toBe(t0);
    expect(during.rain).toBe(rain0);                      // negative control for the next line: it had not moved yet
    expect(during.fill).toMatch(/%$/);
    // … and the one full pass after the hand stops brings it
    await expect.poll(rain, { timeout: 15_000 }).not.toBe(rain0);
    await page.locator('#xp-reset').click();
    // the jump bar is out of the way at the top, appears once the view has scrolled off, and opens the folded method
    await expect(page.locator('#xp-jump-nav')).toBeHidden();
    expect(await page.locator('#xp-method').evaluate(el => el.open)).toBe(false);
    await page.evaluate(() => scrollTo(0, 1600));
    await expect(page.locator('#xp-jump-nav')).toBeVisible();
    await page.locator('#xp-jump-nav a[href="#xp-method"]').click();
    await expect.poll(() => page.locator('#xp-method').evaluate(el => el.open)).toBe(true);
    await page.locator('#xp-jump-nav .xp-jump-top').click();
    await expect(page.locator('#xp-jump-nav')).toBeHidden();
    // a phone: nothing wider than the screen, and the view starts within the first screen and a half
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, '/exoplanet.html?planet=Earth');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect((await page.locator('#xp-stage').boundingBox()).y).toBeLessThan(560);
    expect(errors).toEqual([]);
});

test('habitat: Earth’s land is thawed and moist about a third of the year and the map shows it; a red dwarf’s planet is half in permanent night under a twelfth of Earth’s visible light; no water ⇒ no window (control)', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    const hab = () => page.evaluate(() => { const h = window.__exo.hab; return h && { wet: h.wet, steps: h.steps, land: h.stats.landWindow, sea: h.stats.seaOpen, dark: h.stats.darkShare, lost: h.stats.lostTo }; });
    await expect.poll(async () => (await hab())?.wet, { timeout: 30_000 }).toBe(true);
    const e = await hab();
    expect(e.steps).toBe(24);
    expect(e.land).toBeGreaterThan(0.2); expect(e.land).toBeLessThan(0.5);
    expect(e.sea).toBeGreaterThan(0.8); expect(e.dark).toBe(0);
    expect(e.lost.cold).toBeGreaterThan(0.15); expect(e.lost.dry).toBeGreaterThan(0.15);
    await expect(rowText(page, 'Land thawed and moist')).toContainText('% of the year');
    await expect(rowText(page, 'Visible light, facing the star')).toContainText('1 × what Earth gets');
    await expect(page.locator('#xp-habitat')).toContainText('assumes no life');
    await expect(page.locator('#xp-habitat svg.xp-profile polyline').first()).toBeVisible();
    // the map: teal land appears with the Habitat view and not in natural colour (the control)
    await page.locator('[data-view="planet"]').click();
    const teal = async () => {
        await page.waitForTimeout(2500);
        const shot = await page.locator('#xp-stage canvas').first().screenshot();
        return page.evaluate(async (b64) => {
            const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
            const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
            const g = c.getContext('2d'); g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i + 1] > d[i] + 40 && d[i + 1] > d[i + 2] + 8) n++;
            return n;
        }, shot.toString('base64'));
    };
    const natural = await teal();
    await page.locator('[data-surface="habitat"]').click();
    await expect(page.locator('[data-surface="habitat"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#xp-tlegend')).toContainText('Thawed and moist');
    await expect(page.locator('#xp-tlegend')).toContainText('no life is assumed');
    const mapped = await teal();
    console.log(`teal pixels: natural ${natural}, habitat ${mapped}`);
    expect(mapped).toBeGreaterThan(natural * 5 + 500);
    // pointing at the planet reads the window there
    const box = await page.locator('#xp-stage').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
    await expect(page.locator('#xp-probe')).toContainText(/free of ice|thawed and moist/);
    await expect(page.locator('#xp-probe')).toContainText('visible light');
    // CONTROL: no water ⇒ no window anywhere
    await page.locator('#xp-water').selectOption('none');
    await expect.poll(async () => (await hab())?.wet, { timeout: 15_000 }).toBe(false);
    await expect(rowText(page, 'Liquid water at the surface')).toContainText('None');
    await expect(page.locator('#xp-tlegend')).toContainText('no liquid water at this surface');
    // a locked planet of a red dwarf
    await boot(page, '/exoplanet.html');
    await expect.poll(async () => (await hab())?.steps, { timeout: 30_000 }).toBe(1);
    const t = await hab();
    expect(Math.abs(t.dark - 0.5)).toBeLessThan(0.03);
    await expect(rowText(page, 'Ground the star never rises over')).toContainText('50 %');
    const vis = await rowText(page, 'Visible light, facing the star').innerText();
    expect(parseFloat(vis.match(/([0-9.]+) × what Earth gets/)[1])).toBeLessThan(0.1);
    await expect(rowText(page, 'Land thawed and moist')).toContainText('of the land');
    // a giant has no ground to assess, but its light is still given
    await page.locator('#xp-featured button', { hasText: /^Jupiter$/ }).click();
    await expect(page.locator('#xp-habitat')).toContainText('No solid surface');
    await expect(page.locator('[data-surface="habitat"]')).toBeDisabled();
    expect(errors).toEqual([]);
});

test('the life what-if is off by default; switched on it draws foliage, opens a what-if Biomes card and marks the view; a link carries it; a red dwarf’s plants get a fraction of the light (off is the control)', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    await expect(page.locator('#xp-life')).not.toBeChecked();
    await expect(page.locator('#xp-biome-panel')).toBeHidden();
    await expect(page.locator('#xp-life-chip')).toBeHidden();
    expect(await page.evaluate(() => window.__exo.bio)).toBeNull();
    await page.locator('[data-view="planet"]').click();
    const green = async () => {
        await page.waitForTimeout(2500);
        const shot = await page.locator('#xp-stage canvas').first().screenshot();
        return page.evaluate(async (b64) => {
            const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
            const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
            const g = c.getContext('2d'); g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i + 1] > d[i] + 18 && d[i + 1] > d[i + 2] + 18) n++;
            return n;
        }, shot.toString('base64'));
    };
    const off = await green();
    await page.locator('#xp-life').check();
    await expect.poll(() => page.evaluate(() => window.__exo.bio?.stats.landNpp ?? 0), { timeout: 20_000 }).toBeGreaterThan(500);
    const st = await page.evaluate(() => window.__exo.bio.stats);
    expect(st.landNpp).toBeLessThan(950);
    await expect(page.locator('#xp-biome-panel')).toBeVisible();
    await expect(page.locator('#xp-biomes')).toContainText('This is a what-if, not a finding');
    await expect(page.locator('#xp-biomes .xp-badge[data-kind="whatif"]').first()).toBeVisible();
    expect(await page.locator('#xp-biomes .xp-badge').evaluateAll(els => els.every(e => e.dataset.kind === 'whatif'))).toBe(true);
    await expect(page.locator('#xp-life-chip')).toBeVisible();
    const on = await green();
    console.log(`green pixels: off ${off}, on ${on}`);
    expect(on).toBeGreaterThan(off * 4 + 150);          // how much land faces the camera varies with the moment of the year
    await expect.poll(() => page.url(), { timeout: 5000 }).toContain('life=1');
    // the data views never show the foliage's what-if in their numbers: the habitat card is unchanged
    await expect(page.locator('#xp-habitat')).toContainText('assumes no life');
    // the hover readout names the biome, marked what-if
    const box = await page.locator('#xp-stage').boundingBox();
    await page.locator('[data-surface="habitat"]').click();
    let found = false;
    for (const [fx, fy] of [[0.5, 0.5], [0.42, 0.45], [0.58, 0.55], [0.5, 0.38], [0.45, 0.62], [0.56, 0.42], [0.38, 0.52], [0.62, 0.48]]) {
        await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy); await page.mouse.move(box.x + box.width * fx + 2, box.y + box.height * fy + 2);
        if (await page.locator('#xp-probe .xp-whatif').count()) { found = true; break; }
    }
    expect(found).toBe(true);
    // a link carries the switch; a red dwarf gives its plants a fraction of Earth's light
    await boot(page, '/exoplanet.html?life=1');
    await expect(page.locator('#xp-life')).toBeChecked();
    await expect.poll(() => page.evaluate(() => window.__exo.bio?.lightFactor ?? 1), { timeout: 30_000 }).toBeLessThan(0.1);
    const par = await page.evaluate(() => window.__exo.bio.stats.landNpp);
    await page.locator('#xp-life-band').selectOption('wide');
    await expect.poll(() => page.evaluate(() => window.__exo.bio.lightFactor), { timeout: 15_000 }).toBeGreaterThan(0.2);
    expect(await page.evaluate(() => window.__exo.bio.stats.landNpp)).toBeGreaterThan(par * 2);
    await expect(page.locator('#xp-biomes')).toContainText('near black');
    // switching it off removes every trace
    await page.locator('#xp-life').uncheck();
    await expect(page.locator('#xp-biome-panel')).toBeHidden();
    await expect(page.locator('#xp-life-chip')).toBeHidden();
    await expect.poll(() => page.url(), { timeout: 5000 }).not.toContain('life=1');
    expect(errors).toEqual([]);
});

test('the sky from the ground: Earth’s is blue with a Sun at true size, a low Sun reddens, night is dark; a tap on the globe moves you; a red dwarf’s sky is not blue and airless Mercury’s is black', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/exoplanet.html?planet=Earth');
    await expect(page.locator('#xp-sky-panel')).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!window.__exo.sky), { timeout: 30_000 }).toBe(true);
    await page.locator('[data-year="mean"]').click();                       // equinox: the star's declination is 0
    const px = (fx, fy) => page.locator('#xp-sky').evaluate((c, [x, y]) => Array.from(c.getContext('2d').getImageData(Math.round(c.width * x), Math.round(c.height * y), 1, 1).data.slice(0, 3)), [fx, fy]);
    const sky = () => page.evaluate(() => { const s = window.__exo.sky, m = s.model; return { alt: m.star.altDeg, az: m.star.azDeg, diam: m.star.diamDeg, lat: m.lat, lon: m.lon, tau: m.st.tau550, lux: m.st.groundLux, night: m.st.night, airless: m.st.airless, decl: m.decl, starXY: s.drawn.starXY, enlarged: s.drawn.starEnlarged, w: document.getElementById('xp-sky').clientWidth, h: document.getElementById('xp-sky').clientHeight }; });
    // midday
    await slide(page, 'xp-sky-hour', 0.5);
    let s = await sky();
    expect(Math.abs(s.decl)).toBeLessThan(1e-9);
    expect(s.alt).toBeCloseTo(90 - Math.abs(s.lat) * 180 / Math.PI, 6);       // noon altitude = 90° − |latitude| at equinox
    expect(s.diam).toBeCloseTo(0.533, 2);
    expect(s.tau).toBeGreaterThan(0.05); expect(s.tau).toBeLessThan(0.1);
    expect(s.lux).toBeGreaterThan(60_000); expect(s.lux).toBeLessThan(125_000);
    const noonTop = await px(0.12, 0.12);
    console.log(`Earth noon sky pixel ${noonTop}`);
    expect(noonTop[2]).toBeGreaterThan(noonTop[0] + 25);                      // blue
    await expect(rowText(page, 'The star’s size in the sky')).toContainText('1 × the Sun in Earth’s sky');
    await expect(rowText(page, 'The star now').locator('.xp-badge')).toHaveAttribute('data-kind', 'derived');
    await expect(rowText(page, 'The air overhead').locator('.xp-badge')).toHaveAttribute('data-kind', 'modelled');
    // a low Sun: the light near it is warm, and the ground is dimmer than at noon
    const lowHour = await page.evaluate(() => { const e = document.getElementById('xp-sky-hour'); for (let h = 0.5; h < 1; h += 0.0025) { e.value = h; e.dispatchEvent(new Event('input', { bubbles: true })); if (window.__exo.sky.model.star.altDeg < 4) return h; } return null; });
    expect(lowHour).not.toBeNull();
    await page.locator('#xp-sky-face').click();
    const low = await sky();
    expect(low.alt).toBeGreaterThan(0); expect(low.alt).toBeLessThan(4);
    expect(low.az).toBeGreaterThan(180);                                      // afternoon: in the west
    expect(low.lux).toBeLessThan(s.lux / 8);
    const nearStar = await px(Math.min(0.98, low.starXY[0] / low.w + 0.03), low.starXY[1] / low.h - 0.02);
    console.log(`Earth low-Sun pixel beside the star ${nearStar}`);
    expect(nearStar[0]).toBeGreaterThan(nearStar[2] + 15);                    // warm, where noon was blue
    // night
    await slide(page, 'xp-sky-hour', 0.02);
    expect((await sky()).night).toBe(true);
    await expect(page.locator('#xp-sky-state')).toContainText('Night');
    expect((await px(0.5, 0.2)).reduce((a, b) => a + b, 0)).toBeLessThan(6);
    await expect(rowText(page, 'The star now')).toContainText('below the horizon');
    // a tap on the globe moves you there, and the mark stands on that point
    await slide(page, 'xp-sky-hour', 0.5);
    await page.locator('[data-view="planet"]').click();
    await page.waitForTimeout(1800);
    const before = await sky();
    const box = await page.locator('#xp-stage').boundingBox();
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.47);
    await expect.poll(async () => { const n = await sky(); return Math.abs(n.lat - before.lat) + Math.abs(n.lon - before.lon); }, { timeout: 10_000 }).toBeGreaterThan(1e-3);
    const mark = await page.evaluate(() => { const st = window.__exo.stage, m = st.siteMark, s = window.__exo.sky.model; const p = m.position.clone().normalize(); const c = Math.cos(s.lat); return { vis: m.visible, d: Math.hypot(p.x - c * Math.cos(s.lon), p.y - Math.sin(s.lat), p.z + c * Math.sin(s.lon)) }; });
    expect(mark.vis).toBe(true); expect(mark.d).toBeLessThan(1e-6);
    // drag looks around; the star's place in the sky does not change
    const cv = await page.locator('#xp-sky').boundingBox();
    await page.locator('#xp-sky').scrollIntoViewIfNeeded();
    const cv2 = await page.locator('#xp-sky').boundingBox();
    const look0 = await page.evaluate(() => ({ ...window.__exo.sky.model.look }));
    await page.mouse.move(cv2.x + cv2.width * 0.5, cv2.y + cv2.height * 0.5); await page.mouse.down(); await page.mouse.move(cv2.x + cv2.width * 0.3, cv2.y + cv2.height * 0.5, { steps: 4 }); await page.mouse.up();
    const look1 = await page.evaluate(() => ({ ...window.__exo.sky.model.look }));
    expect(Math.abs(((look1.azDeg - look0.azDeg + 540) % 360) - 180)).toBeGreaterThan(10);
    expect(cv.width).toBeGreaterThan(300);

    // a red dwarf's planet: the star is fixed and four times the Sun's size; its sky is not blue (Earth's was: the control)
    await boot(page, '/exoplanet.html');
    await expect.poll(() => page.evaluate(() => !!window.__exo.sky), { timeout: 30_000 }).toBe(true);
    await expect(page.locator('#xp-sky-time-wrap')).toBeHidden();
    await expect(page.locator('#xp-sky-play')).toBeHidden();
    const t = await sky();
    expect(t.diam).toBeGreaterThan(1.8); expect(t.diam).toBeLessThan(2.6);
    expect(t.alt).toBeGreaterThan(0);
    const tTop = await px(0.9, 0.1);
    console.log(`TRAPPIST-1 e sky pixel ${tTop}`);
    expect(tTop[0]).toBeGreaterThan(tTop[2]);
    await expect(rowText(page, 'The star now')).toContainText('one face to its star');

    // airless Mercury: a black sky by day over lit ground
    await boot(page, '/exoplanet.html?planet=Mercury');
    await expect.poll(() => page.evaluate(() => !!window.__exo.sky), { timeout: 30_000 }).toBe(true);
    await slide(page, 'xp-sky-hour', 0.5);
    const me = await sky();
    expect(me.airless).toBe(true); expect(me.night).toBe(false);
    await expect(rowText(page, 'The air overhead')).toContainText('None');
    const meTop = await px(0.1, 0.1), meGround = await px(0.5, 0.97);
    console.log(`Mercury sky ${meTop} ground ${meGround}`);
    expect(meTop.reduce((a, b) => a + b, 0)).toBeLessThan(6);
    expect(meGround.reduce((a, b) => a + b, 0)).toBeGreaterThan(120);

    // a planet with no ground has no sky view
    await boot(page, '/exoplanet.html?planet=Jupiter');
    await expect(page.locator('#xp-sky-panel')).toBeHidden();
    expect(errors).toEqual([]);
});
