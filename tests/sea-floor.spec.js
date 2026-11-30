/**
 * sea-floor.spec.js — the Sea Floor page (sea-floor.html)
 *
 *   npx playwright test tests/sea-floor.spec.js
 *
 * No network: the page reads the baked data/seafloor/* files, and a dive at an open-ocean point
 * reads elevation tiles through /api/climalytix/dem, which is MOCKED here with a synthetic sea
 * floor (real Terrarium PNGs of a known function). Pins: boots without console
 * errors; the table, map, 3D block, cross-section, water column and sounding all draw the page
 * model's numbers; a deep link selects a site; Ping reveals the side echo; picking a point on the
 * block moves the sounding; and the NEGATIVE CONTROLS — the cast archive missing ⇒ depths stay,
 * no temperature is shown anywhere and the chip says so; the index missing ⇒ nothing is drawn.
 */
import { test, expect } from '@playwright/test';
import zlib from 'node:zlib';
import { demTilePng } from './fixtures/climalytix-mocks.mjs';

/** The synthetic sea floor every mocked tile is cut from: ~4.2 km deep with a gentle swell. */
const seaFloor = (lat, lon) => -4200 - 600 * Math.sin(lat * 0.7) * Math.cos(lon * 0.5);
/** A synthetic SRTM15+ tile (js/seafloor/srtm15-tile.js format) of the same sea floor: a quarter of each degree "measured". */
function srtmTileGz(ty, tx) {
    const N = 240, buf = Buffer.alloc(3 * N * N);
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const lat = 90 - ty - (r + 0.5) / N, lon = -180 + tx + (c + 0.5) / N, k = r * N + c, e = Math.round(seaFloor(lat, lon));
        buf.writeInt16LE(e, 2 * k);
        buf[2 * N * N + k] = e >= 0 ? 255 : (c < N / 4 ? 0 : 254);
    }
    return zlib.gzipSync(buf);
}
async function mockTiles(page, { down = false, srtm = true } = {}) {
    await page.route('**/api/seafloor/tile**', (r) => {
        const q = new URL(r.request().url()).searchParams;
        if (down || !srtm || !q.has('ty')) return r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"r2_not_configured"}' });
        return r.fulfill({ status: 200, contentType: 'application/gzip', body: srtmTileGz(+q.get('ty'), +q.get('tx')) });
    });
    await page.route('**/api/climalytix/dem**', (r) => {
        if (down) return r.fulfill({ status: 503, body: '' });
        const q = new URL(r.request().url()).searchParams;
        return r.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(+q.get('z'), +q.get('x'), +q.get('y'), seaFloor) });
    });
}

test.describe.configure({ timeout: 120_000 });

function recorder(page) {
    const errors = [];
    // third-party hosts (fonts, auth, analytics) are unreachable in CI: a failed RESOURCE is noise, a thrown error is not
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    return errors;
}
async function boot(page, url = '/sea-floor.html', opts = {}) {
    await mockTiles(page, opts);
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__seaFloor?.detail && document.querySelector('#sf-section-chart svg'), null, { timeout: 60_000 });
    await page.evaluate(() => document.querySelector('.pp-consent-banner')?.remove());
}

test('boots clean and every panel draws the model', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await expect(page.locator('#sf-chip-bathy')).toHaveAttribute('data-state', 'ok');
    await expect(page.locator('#sf-chip-casts')).toHaveAttribute('data-state', 'ok');
    await expect(page.locator('#sf-table tbody tr')).toHaveCount(28);
    await expect(page.locator('#sf-site-title')).toContainText('Challenger Deep');
    const s = await page.evaluate(() => { const d = window.__seaFloor.detail; return { depth: d.point.depth, floorT: d.floor.t, kind: d.floor.kind, err: d.ping.errorM, mean: d.ping.meanSpeed, rows: window.__seaFloor.rows.length }; });
    expect(s.depth).toBeGreaterThan(10600);
    expect(s.floorT).toBeGreaterThan(1.8); expect(s.floorT).toBeLessThan(2.9);
    expect(s.err).toBeLessThan(-250);
    // the printed numbers ARE the model's
    await expect(page.locator('#sf-stage-readout')).toContainText(Math.round(s.depth).toLocaleString('en-US') + ' m');
    await expect(page.locator('#sf-sound-body')).toContainText(s.mean.toFixed(1) + ' m/s');
    await expect(page.locator('#sf-sound-body')).toContainText('too shallow');
    await expect(page.locator('#sf-column-read')).toContainText(s.floorT.toFixed(2) + ' °C');
    await expect(page.locator('#sf-column-chart svg path')).not.toHaveCount(0);
    await expect(page.locator('#sf-compare-chart svg')).toBeVisible();
    await expect(page.locator('#sf-column-note')).toContainText('Model check on this cast');
    // the page opens on the GLOBE: the whole planet's relief, with the 28 sites marked
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0 && window.__seaFloorGlobe.state.vertices > 100000, null, { timeout: 60_000 });
    expect(await page.evaluate(() => ({ mode: window.__seaFloor.mode, sites: window.__seaFloorGlobe.state.sites, exag: window.__seaFloorGlobe.state.exaggeration }))).toEqual({ mode: 'globe', sites: 28, exag: 30 });
    await expect(page.locator('#sf-stage-note')).toContainText('Relief exaggerated 30×');
    await page.locator('#sf-globe-exag').fill('1');
    await expect(page.locator('#sf-stage-note')).toContainText('true scale');
    await page.uncheck('#sf-water');
    expect(await page.evaluate(() => window.__seaFloorGlobe.state.water)).toBe(false);
    // and the sea-floor block at the selected site is one click away
    await page.click('#sf-mode-local');
    await page.waitForFunction(() => window.__seaFloorStage?.state.frames > 0 && window.__seaFloorStage.state.vertices > 10000, null, { timeout: 60_000 });
    // no horizontal overflow
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
});

test('deep link, table selection, ping, exaggeration, and a picked point', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/sea-floor.html?site=puerto-rico');
    await expect(page.locator('#sf-site-title')).toContainText('Puerto Rico');
    expect(await page.evaluate(() => window.__seaFloor.mode)).toBe('local');         // a site deep link opens on its sea floor
    await expect(page.locator('#sf-table tr[aria-selected="true"]')).toContainText('Puerto Rico');
    await page.locator('#sf-table tbody tr[data-id="tonga"]').click();
    await page.waitForFunction(() => window.__seaFloor.id === 'tonga' && window.__seaFloor.detail?.point.depth > 10000);
    await expect(page).toHaveURL(/site=tonga/);
    await page.waitForFunction(() => window.__seaFloorStage?.state.vertices > 10000, null, { timeout: 60_000 });
    // wide historic beam ⇒ a side echo; Ping reveals it and flies the pulse
    await page.selectOption('#sf-beam', '60');
    const echo = await page.evaluate(() => window.__seaFloor.detail.echo);
    expect(echo.biasM).toBeLessThan(0);
    await page.click('#sf-ping');
    await expect(page.locator('#sf-sound-body')).toContainText('orange line');
    expect(await page.evaluate(() => window.__seaFloor.pingShown)).toBe(true);
    // NEGATIVE CONTROL for the beam: a 1° beam on this grid has no side echo
    await page.selectOption('#sf-beam', '1');
    await expect(page.locator('#sf-sound-body')).toContainText('no side echo');
    // exaggeration is printed and reaches the stage
    await page.locator('#sf-exag').fill('1');
    await expect(page.locator('#sf-stage-note')).toContainText('true scale');
    expect(await page.evaluate(() => window.__seaFloorStage.state.exaggeration)).toBe(1);
    // move the sounding point (the stage's own pick path, at a projected sea-floor point)
    const moved = await page.evaluate(() => {
        const S = window.__seaFloor, st = window.__seaFloorStage, p = S.detail.point;
        const target = { lat: p.lat + 0.4, lon: p.lon + 0.3 };
        const scr = st.toScreen(target.lat, target.lon, 6000), hit = st.pickAt(scr.x, scr.y);
        return hit;
    });
    expect(moved).not.toBeNull();
    await page.evaluate((hit) => { const S = window.__seaFloor; S.at = hit; document.getElementById('sf-nominal').dispatchEvent(new Event('change')); }, moved);
    await expect(page.locator('#sf-stage-readout')).toContainText('your point');
    await page.click('#sf-reset-point');
    await expect(page.locator('#sf-stage-readout')).toContainText('deepest grid cell');
    expect(errors).toEqual([]);
});

test('globe: read a depth anywhere, dive under the surface there', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    // a point in the open western Pacific, picked on the globe itself (the page's own pick path)
    const target = { lat: 2, lon: 165 };
    await page.evaluate((t) => window.__seaFloorGlobe.flyTo(t.lat, t.lon, 3.3, 50), target);
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying);
    const hit = await page.evaluate((t) => { const g = window.__seaFloorGlobe, s = g.screenOf(t.lat, t.lon), p = g.pointAt(s.x, s.y); return { s, p }; }, target);
    expect(hit.s.facing).toBe(true);
    expect(Math.abs(hit.p.lat - target.lat)).toBeLessThan(0.2);          // analytic pick ≡ the projection, on the near side
    expect(Math.abs(hit.p.lon - target.lon)).toBeLessThan(0.2);
    await page.mouse.click(hit.s.x, hit.s.y);
    await expect(page.locator('#sf-stage-readout')).toContainText('overview grid');
    await expect(page.locator('#sf-stage-readout')).toContainText('Dive here');
    expect(await page.evaluate(() => window.__seaFloor.id)).toBe('mariana');        // reading a depth does not change the selection
    await page.click('#sf-dive-here');
    await page.waitForFunction(() => window.__seaFloor.id === 'custom' && window.__seaFloor.mode === 'local' && window.__seaFloorStage?.state.underwater, null, { timeout: 60_000 });
    await expect(page).toHaveURL(/at=[12]\.\d+(,|%2C)16[45]\.\d+/);
    await expect(page.locator('#sf-site-title')).toHaveText('Open ocean');
    // the block is the MOCKED sea floor (~4.2 km), and the HUD reports the water at the camera
    const d = await page.evaluate(() => ({ depth: window.__seaFloor.detail.point.depth, cam: window.__seaFloorStage.camera(), column: window.__seaFloor.detail.column }));
    expect(d.depth).toBeGreaterThan(3500); expect(d.depth).toBeLessThan(4900);
    expect(d.cam.depthM).toBeGreaterThan(0); expect(d.cam.depthM).toBeLessThan(d.depth);
    expect(d.column).toBeNull();
    // the dive read the 15″ archive, and says what share of the window a ship measured (the mock: a quarter)
    const dv = await page.evaluate(() => window.__seaFloorDive);
    expect(dv.source).toBe('srtm15');
    expect(dv.survey.measuredShare).toBeGreaterThan(0.2); expect(dv.survey.measuredShare).toBeLessThan(0.3);
    await expect(page.locator('#sf-stage-readout')).toContainText('SRTM15+ V2.7');
    await expect(page.locator('#sf-stage-readout')).toContainText('measured by a ship');
    const hud = page.locator('#sf-dive-hud');
    await expect(hud).toContainText('below the surface');
    await expect(hud).toContainText('above the sea floor');
    await expect(hud).toContainText('atm');
    await expect(hud).toContainText('no archived cast within 150 km');             // no temperature is invented in mid-ocean
    await expect(hud).not.toContainText('°C');
    await expect(page.locator('#sf-dive')).toHaveText('Surface ▲');
    await expect(page.locator('#sf-sound-body')).toContainText('Pressure on the floor');
    // back up, and back to the globe
    await page.click('#sf-dive');
    await page.waitForFunction(() => !window.__seaFloorStage.state.underwater);
    await expect(hud).toContainText('above the sea surface');
    await page.click('#sf-mode-globe');
    expect(await page.evaluate(() => window.__seaFloor.mode)).toBe('globe');
    // NEGATIVE CONTROL: land is not dived into
    await page.evaluate(() => { const g = window.__seaFloorGlobe; return g.flyTo(39, -100, 3.3, 50); });
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying);
    const land = await page.evaluate(() => window.__seaFloorGlobe.screenOf(39, -100));
    await page.mouse.dblclick(land.x, land.y);
    await expect(page.locator('#sf-stage-readout')).toContainText('is land');
    expect(await page.evaluate(() => window.__seaFloor.mode)).toBe('globe');
    expect(errors).toEqual([]);
});

/** Wheel at an off-centre point; return how far that ground point ends up from the cursor, and the altitudes seen on the way. */
async function wheelAt(page, fx, fy, notches) {
    const cv = page.locator('#sf-globe-host canvas'); await cv.scrollIntoViewIfNeeded();
    const bb = await cv.boundingBox(), X = bb.x + bb.width * fx, Y = bb.y + bb.height * fy;
    const P = await page.evaluate(([x, y]) => window.__seaFloorGlobe.pointAt(x, y), [X, Y]);
    await page.mouse.move(X, Y);
    for (let i = 0; i < Math.abs(notches); i++) { await page.mouse.wheel(0, notches < 0 ? -100 : 100); await page.waitForTimeout(40); }
    const seen = new Set();
    await page.waitForFunction(() => { (window.__altSeen ||= []).push(Math.round(window.__seaFloorGlobe.state.altKm)); return !window.__seaFloorGlobe.state.zooming; }, null, { timeout: 60_000, polling: 'raf' });
    for (const a of await page.evaluate(() => { const v = window.__altSeen; window.__altSeen = []; return v; })) seen.add(a);
    await page.waitForTimeout(300);
    const s = await page.evaluate(([a, o]) => window.__seaFloorGlobe.screenOf(a, o), [P.lat, P.lon]);
    return { err: Math.hypot(s.x - X, s.y - Y), steps: seen.size, altKm: await page.evaluate(() => window.__seaFloorGlobe.state.altKm) };
}

test('globe camera: the wheel zooms toward the cursor, eased, down to 25 km', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    await page.evaluate(() => { window.__seaFloorGlobe.flyTo(11.3, 142.2, 3.3, 50); });
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying);
    const z = await wheelAt(page, 0.64, 0.38, -4);
    expect(z.err).toBeLessThan(4);                                        // the ground under the cursor stays under it
    expect(z.steps).toBeGreaterThan(3);                                   // eased over frames, not one jump
    expect(z.altKm).toBeLessThan(12000);
    // all the way down: the floor holds, the exaggeration has eased to true scale, the note prints it
    await wheelAt(page, 0.5, 0.5, -40);
    const st = await page.evaluate(() => window.__seaFloorGlobe.state);
    expect(st.altKm).toBeGreaterThan(24.9); expect(st.altKm).toBeLessThan(25.5);
    expect(st.drawnExaggeration).toBe(1);
    await expect(page.locator('#sf-stage-note')).toContainText('at this height (30× set');
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: ?globezoom=centre zooms toward the middle of the disc, so the cursor\'s ground slides away', async ({ page }) => {
    await boot(page, '/sea-floor.html?globezoom=centre');
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    await page.evaluate(() => { window.__seaFloorGlobe.flyTo(11.3, 142.2, 3.3, 50); });
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying);
    expect((await wheelAt(page, 0.64, 0.38, -4)).err).toBeGreaterThan(30);
});

test('globe close range: a finer patch fades in from the dive\'s own sources, and goes away under another layer', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    await page.evaluate(() => { window.__seaFloorGlobe.flyTo(2, 165, 1 + 120 / 6371.0088, 50); });
    await page.waitForFunction(() => window.__seaFloorGlobe.state.patch, null, { timeout: 60_000 });
    const st = await page.evaluate(() => window.__seaFloorGlobe.state);
    expect(st.patch.source).toBe('srtm15');                              // ±1° at 120 km: the 15″ archive (mocked here)
    expect(st.patch.gridKm).toBeLessThan(0.5);
    expect(st.drawnExaggeration).toBeCloseTo(2, 1);                       // 120 km / 60 km per ×
    await expect(page.locator('#sf-stage-note')).toContainText('finer grid');
    // the hover reads the patch, and says which grid
    const cv = page.locator('#sf-globe-host canvas'), bb = await cv.boundingBox();
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.move(bb.x + bb.width / 2 + 3, bb.y + bb.height / 2 + 2);
    await expect(page.locator('#sf-map-tip')).toContainText('SRTM15+');
    // NEGATIVE CONTROL: under the Measured layer the depth-coloured patch would contradict it — none is drawn
    await page.check('#sf-measured');
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.patch && !window.__seaFloorGlobe.state.detail);
    await page.uncheck('#sf-measured');
    await page.waitForFunction(() => window.__seaFloorGlobe.state.patch, null, { timeout: 60_000 });
    expect(errors).toEqual([]);
});

test('diving at a named site shows the measured water on the way down', async ({ page }) => {
    await boot(page, '/sea-floor.html?site=mariana');
    await page.waitForFunction(() => window.__seaFloor.mode === 'local' && window.__seaFloorStage?.state.vertices > 10000, null, { timeout: 60_000 });
    await page.click('#sf-dive');
    await page.waitForFunction(() => window.__seaFloorStage.state.underwater && !window.__seaFloorStage.state.flying, null, { timeout: 60_000 }).catch(async () => {
        throw new Error('dive did not settle: ' + JSON.stringify(await page.evaluate(() => ({ s: { ...window.__seaFloorStage.state }, cam: window.__seaFloorStage.camera(), btn: document.querySelector('#sf-dive').textContent, mode: window.__seaFloor.mode, when: window.__seaFloor.diveWhenReady, y: window.scrollY, vis: document.visibilityState, focus: document.hasFocus() }))));
    });
    const hud = page.locator('#sf-dive-hud');
    await expect(hud).toContainText('°C');
    await expect(hud).toContainText(/measured|modelled/);
    const cam = await page.evaluate(() => window.__seaFloorStage.camera());
    expect(cam.depthM).toBeGreaterThan(6000);                                        // inside the trench, in the hadal zone — not pushed up over its wall
    await expect(hud).toContainText('Hadal zone');
    // the deep link survives: ?at= dives at an arbitrary point on load
    await page.goto('/sea-floor.html?at=2.000,165.000', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__seaFloor?.id === 'custom' && window.__seaFloor.mode === 'local', null, { timeout: 60_000 });
});

test('NEGATIVE CONTROL: elevation tiles down ⇒ no dive, nothing drawn in their place', async ({ page }) => {
    await boot(page, '/sea-floor.html', { down: true });
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    await page.evaluate(() => window.__seaFloorGlobe.flyTo(2, 165, 3.3, 50));
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying);
    const s = await page.evaluate(() => window.__seaFloorGlobe.screenOf(2, 165));
    await page.mouse.dblclick(s.x, s.y);
    await expect(page.locator('#sf-stage-readout')).toContainText('could not be read');
    expect(await page.evaluate(() => ({ id: window.__seaFloor.id, mode: window.__seaFloor.mode }))).toEqual({ id: 'mariana', mode: 'globe' });
});

test('NEGATIVE CONTROL: the 15″ archive down ⇒ the dive falls back to ETOPO1 and says so', async ({ page }) => {
    await boot(page, '/sea-floor.html', { srtm: false });
    await page.waitForFunction(() => window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    await page.evaluate(() => window.__seaFloorGlobe.flyTo(2, 165, 3.3, 50));
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying);
    const s = await page.evaluate(() => window.__seaFloorGlobe.screenOf(2, 165));
    await page.mouse.dblclick(s.x, s.y);
    await page.waitForFunction(() => window.__seaFloor.id === 'custom', null, { timeout: 60_000 });
    const dv = await page.evaluate(() => window.__seaFloorDive);
    expect(dv.source).toBe('etopo1'); expect(dv.survey).toBeNull(); expect(dv.fallback).toMatch(/HTTP 503/);
    await expect(page.locator('#sf-stage-readout')).toContainText('ETOPO1');
    await expect(page.locator('#sf-stage-readout')).not.toContainText('measured by a ship');
});

test('what has been measured: the coverage panel and the globe layer', async ({ page }) => {
    const errors = recorder(page);
    await boot(page);
    await page.waitForFunction(() => window.__seaFloorCoverage && window.__seaFloorGlobe?.state.frames > 0, null, { timeout: 60_000 });
    const doc = await page.evaluate(() => window.__seaFloorCoverage.doc);
    await expect(page.locator('#sf-cov-head')).toContainText(`${(100 * doc.world.fraction).toFixed(1)} %`);
    for (const id of ['#sf-cov-depth', '#sf-cov-basin', '#sf-cov-lat', '#sf-cov-size', '#sf-cov-class']) expect(await page.locator(`${id} .sf-bar`).count()).toBeGreaterThan(2);
    await expect(page.locator('#sf-cov-size')).toContainText('5′ cells');
    await expect(page.locator('#sf-cov-keys')).toBeHidden();
    expect(await page.evaluate(() => window.__seaFloorGlobe.state.texture || '1440x720')).toBe('1440x720');
    await page.check('#sf-measured');
    await page.waitForFunction(() => window.__seaFloorGlobe.state.texture === '2880x1440');
    expect(await page.evaluate(() => window.__seaFloorGlobe.state.water)).toBe(false);     // the water shell would tint 'predicted' blue
    await expect(page.locator('#sf-cov-keys')).toBeVisible();
    await expect(page.locator('#sf-cov-keys')).toContainText('predicted from satellite gravity');
    await page.uncheck('#sf-measured');
    await page.waitForFunction(() => window.__seaFloorGlobe.state.texture === '1440x720');
    expect(await page.evaluate(() => window.__seaFloorGlobe.state.water)).toBe(true);
    await expect(page.locator('#sf-cov-keys')).toBeHidden();
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: coverage data down ⇒ no numbers, the layer cannot be switched on', async ({ page }) => {
    await page.route('**/data/seafloor/coverage.json', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page);
    await expect(page.locator('#sf-cov-head')).toContainText('could not be loaded');
    await expect(page.locator('#sf-measured')).toBeDisabled();
    expect(await page.locator('#sf-cov-depth .sf-bar').count()).toBe(0);
});

test('measuring from space: gravity, our prediction, the ships, the score and the seamount instrument', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/sea-floor.html?site=ne-pacific');
    await page.waitForFunction(() => window.__seaFloorGravity?.id === 'ne-pacific', null, { timeout: 90_000 });
    for (const id of ['#sf-grav-g', '#sf-grav-p', '#sf-grav-m']) expect(await page.locator(id).getAttribute('data-drawn')).toBe('1');
    const sc = await page.evaluate(async () => (await (await fetch('data/seafloor/gravity-scores.json')).json()).sites.find((s) => s.id === 'ne-pacific'));
    await expect(page.locator('#sf-grav-site')).toContainText(`${Math.round(sc.rms_m.ours)} m`);
    await expect(page.locator('#sf-grav-site')).toContainText('the soundings alone');
    await expect(page.locator('#sf-grav-world')).toContainText('typical error');
    // the instrument answers: a tall wide seamount is seen, a small deep one is not
    const set = (id, v) => page.locator(id).evaluate((el, x) => { el.value = x; el.dispatchEvent(new Event('input')); }, v);
    await set('#sf-sm-h', 3000); await set('#sf-sm-r', 20); await set('#sf-sm-d', 3000);
    await expect(page.locator('#sf-sm-out')).toContainText('The satellites can see it');
    await set('#sf-sm-h', 100); await set('#sf-sm-r', 1); await set('#sf-sm-d', 8000);
    await expect(page.locator('#sf-sm-out')).toContainText('Below what the satellites can see');
    // a dive in the open ocean has no baked gravity window, and the panel says so instead of drawing one
    await page.goto('/sea-floor.html?at=2.000,165.000', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__seaFloor?.id === 'custom', null, { timeout: 90_000 });
    await expect(page.locator('#sf-grav-site')).toContainText('named sites');
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: gravity scores down ⇒ the panel says so and draws nothing', async ({ page }) => {
    await page.route('**/data/seafloor/gravity-scores.json', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page, '/sea-floor.html?site=ne-pacific');
    await expect(page.locator('#sf-grav-world')).toContainText('could not be loaded');
    expect(await page.locator('#sf-grav-g').getAttribute('data-drawn')).toBeNull();
});

test('the ship instrument: a real cruise replayed, its residuals, its rays and its swath', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/sea-floor.html?site=izu-bonin');
    await page.waitForFunction(() => window.__seaFloorShip?.id === 'izu-bonin', null, { timeout: 90_000 });
    expect(await page.locator('#sf-ship-map').getAttribute('data-drawn')).toBe('1');
    const ship = await page.evaluate(() => window.__seaFloorShip);
    const meta = await page.evaluate(async () => (await (await fetch('data/seafloor/multibeam-index.json')).json()).sites.find((s) => s.id === 'izu-bonin'));
    expect(ship.cells).toBe(meta.n_cells);
    expect(ship.residual.all.median).toBe(meta.reference.median_residual_m);
    await expect(page.locator('#sf-ship-sub')).toContainText(meta.cruise);
    await expect(page.locator('#sf-ship-res')).toContainText('this cruise');
    // rewind: nothing painted at the start, everything at the end
    const scrub = (v) => page.locator('#sf-ship-t').evaluate((el, x) => { el.value = x; el.dispatchEvent(new Event('input')); }, v);
    await scrub(0);
    await expect(page.locator('#sf-ship-read')).toContainText('of ' + meta.n_cells.toLocaleString('en-US') + ' cells');
    const early = await page.locator('#sf-ship-read').textContent();
    await scrub(1000);
    await expect(page.locator('#sf-ship-read')).toContainText(meta.n_cells.toLocaleString('en-US') + ' of ' + meta.n_cells.toLocaleString('en-US'));
    expect(early).not.toContain(meta.n_cells.toLocaleString('en-US') + ' of ');
    await expect(page.locator('#sf-ship-fan svg circle').first()).toBeVisible();
    // a dive has no baked cruise, and the panel says so
    await page.goto('/sea-floor.html?at=2.000,165.000', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__seaFloor?.id === 'custom', null, { timeout: 90_000 });
    await expect(page.locator('#sf-ship-site')).toContainText('named sites');
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: ship soundings down ⇒ the panel says so and paints nothing', async ({ page }) => {
    await page.route('**/data/seafloor/multibeam-index.json', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page, '/sea-floor.html?site=izu-bonin');
    await expect(page.locator('#sf-ship-world')).toContainText('could not be loaded');
    expect(await page.locator('#sf-ship-map').getAttribute('data-drawn')).toBeNull();
});

test('the plan to measure the rest: ship-years, a fleet, the globe layers and a drawn line', async ({ page }) => {
    const errors = recorder(page);
    await boot(page, '/sea-floor.html?site=izu-bonin');
    await page.waitForFunction(() => window.__seaFloorSurvey?.plan && window.__seaFloorGlobe?.state.frames > 0 && window.__seaFloorCoverage, null, { timeout: 120_000 });
    // the page prints the kernel's own number on the baked inputs
    const want = await page.evaluate(async () => { const S = await import('/js/seafloor/survey.js'); const i = await (await fetch('data/seafloor/survey-inputs.json')).json(); return S.oceanPlan(i).shipYears; });
    await expect(page.locator('#sf-sv-plan')).toContainText(Math.round(want).toLocaleString('en-US') + ' ship-years');
    await expect(page.locator('#sf-sv-pub')).toContainText('unchecked');
    // more ships, more measured by year 10
    const at10 = () => page.evaluate(() => window.__seaFloorSurvey.fraction);
    const f10 = await at10();
    await page.locator('#sf-sv-ships').evaluate((el) => { el.value = 40; el.dispatchEvent(new Event('input')); });
    expect(await at10()).toBeGreaterThan(f10);
    // the priority layer replaces the globe's colours and the Measured toggle steps aside
    await page.evaluate(() => document.querySelector('input[name="sf-sv-layer"][value="priority"]').click());
    await page.waitForFunction(() => window.__seaFloorSurvey?.layer === 'priority', null, { timeout: 120_000 });
    await expect(page.locator('#sf-measured')).toBeDisabled();
    await expect(page.locator('#sf-cov-keys')).toContainText('a ranking, not an error');
    await page.evaluate(() => document.querySelector('input[name="sf-sv-layer"][value="off"]').click());
    await expect(page.locator('#sf-measured')).toBeEnabled();
    // two clicks on the globe draw a survey line; the readout is the kernel's
    await page.locator('#sf-stage-panel').scrollIntoViewIfNeeded();
    await page.evaluate(() => { window.__seaFloorGlobe.flyTo(-12, -140, 3.0, 50); });   // not awaited: the flight runs on the render loop
    await page.waitForFunction(() => !window.__seaFloorGlobe.state.flying, null, { timeout: 60_000 });
    await page.evaluate(() => document.getElementById('sf-sv-draw').click());
    for (const [lat, lon] of [[-8, -148], [-16, -132]]) {
        const s = await page.evaluate(([a, o]) => window.__seaFloorGlobe.screenOf(a, o), [lat, lon]);
        await page.mouse.click(s.x, s.y); await page.waitForTimeout(800);
    }
    await page.waitForFunction(() => window.__seaFloorSurveyLine, null, { timeout: 60_000 });
    const line = await page.evaluate(() => window.__seaFloorSurveyLine);
    expect(line.lengthKm).toBeGreaterThan(1000); expect(line.newKm2).toBeGreaterThan(0); expect(line.newKm2).toBeLessThanOrEqual(line.sweptKm2);
    expect(await page.evaluate(() => window.__seaFloorGlobe.state.overlayLines)).toBe(3);
    await expect(page.locator('#sf-sv-line')).toContainText('never been measured');
    expect(errors).toEqual([]);
});

test('NEGATIVE CONTROL: survey inputs down ⇒ the panel says so and plans nothing', async ({ page }) => {
    await page.route('**/data/seafloor/survey-inputs.json', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page, '/sea-floor.html?site=izu-bonin');
    await expect(page.locator('#sf-sv-head')).toContainText('could not be loaded');
    await expect(page.locator('#sf-sv-plan')).toBeEmpty();
});

test('NEGATIVE CONTROL: no cast archive ⇒ depths stay, no temperature is invented', async ({ page }) => {
    await page.route('**/data/seafloor/casts.json.gz', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page);
    await expect(page.locator('#sf-chip-casts')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('#sf-table tbody tr')).toHaveCount(28);
    await expect(page.locator('#sf-table tbody')).not.toContainText('°C');
    await expect(page.locator('#sf-stage-readout')).not.toContainText('°C');
    await expect(page.locator('#sf-column-chart')).toContainText('could not be loaded');
    await expect(page.locator('#sf-sound-body')).toContainText('Nothing is assumed');
    await expect(page.locator('#sf-compare-chart svg')).toHaveCount(0);
});

test('NEGATIVE CONTROL: no index ⇒ nothing drawn, and the page says so', async ({ page }) => {
    await page.route('**/data/seafloor/index.json', (r) => r.fulfill({ status: 503, body: '' }));
    await page.goto('/sea-floor.html', { waitUntil: 'load' });
    await expect(page.locator('#sf-chip-bathy')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('#sf-table tbody tr')).toHaveCount(0);
    await expect(page.locator('#sf-table-note')).toContainText('Nothing is substituted');
});

// settled = plate model in, and (where the site has a wide window and a bending plate) that window in or failed
const tectonics = (page) => page.waitForFunction(() => { const s = window.__seaFloor; if (!s || s.tectonics === 'loading') return false; if (s.tectonics !== 'ok') return true;
    if (!s.trench) return false; const meta = s.index.sites.find((m) => m.id === s.id); if (s.custom || !meta?.wide || !s.trench.profile) return true;
    const w = s.wides.get(s.id); return !!w && w !== 'loading' && (w === 'down' || s.trench.wide); }, null, { timeout: 60_000 });
const stateOf = (page, name) => page.evaluate((n) => { const o = window[n]; return typeof o.state === 'function' ? o.state() : o.state; }, name);

test('plates: boundaries on the globe and the block, the bending plate, the slab', async ({ page }) => {
    await boot(page, '/sea-floor.html?site=kuril'); await tectonics(page);
    const t = await page.evaluate(() => { const t = window.__seaFloor.trench, a = t.along, te = a.stations.filter((s) => s.flexure?.quality === 'good').map((s) => s.flexure.elastic.teKm).sort((x, y) => x - y);
        return { fam: t.setting.family, down: t.setting.down.name, slab: t.slab.code, reach: t.flexure.reachKm, wide: t.wide, n: a.stations.length, good: a.good, quotable: a.quotable, med: a.teMedian, te, masked: t.flexure.masked.length, slope: t.flexure.slope }; });
    expect(t.fam).toBe('subduction'); expect(t.down).toBe('Pacific'); expect(t.slab).toBe('kur');
    expect(t.wide).toBe(true); expect(t.reach).toBeGreaterThan(450);                                    // the fit ran on the wide window
    expect(t.n).toBe(5); expect(t.quotable).toBe(true); expect(t.good).toBeGreaterThanOrEqual(3);
    // the page prints the kernel's MEDIAN over the passing stations, with their range
    const facts = page.locator('#sf-plates-facts');
    await expect(facts).toContainText('Effective plate thickness');
    await expect(facts).toContainText(`${Math.round(t.med)} km`);
    await expect(facts).toContainText(`${t.good} of 5 cross-sections`);
    await expect(facts).toContainText(`${Math.round(t.te[0])}–${Math.round(t.te[t.te.length - 1])} km`);
    await expect(facts).toContainText('Regional slope');
    await expect(facts).toContainText('Published, near the trench'); await expect(facts).toContainText('Garcia et al. 2019'); await expect(facts).toContainText('within the published range');
    await expect(facts).toContainText('Published, before it bends'); await expect(facts).toContainText('Sea-floor age');
    await expect(page.locator('#sf-flex-read')).toContainText('wider, coarser window');
    // five stations; the passing ones are marked; choosing one redraws ITS section
    const chips = page.locator('#sf-flex-stations button');
    await expect(chips).toHaveCount(5); await expect(page.locator('#sf-flex-stations button.ok')).toHaveCount(t.good);
    await expect(page.locator('#sf-flex-stations button[aria-pressed="true"]')).toHaveText(/here/);
    await expect(page.locator('#sf-flex-chart .sf-masked')).toHaveCount(t.masked);                      // what was left out as seamounts is drawn
    const before = await page.locator('#sf-flex-chart svg path').last().getAttribute('d');
    await chips.first().click();
    await expect(page.locator('#sf-flex-stations button[aria-pressed="true"]')).toHaveText(/160 km/);
    expect(await page.locator('#sf-flex-chart svg path').last().getAttribute('d')).not.toBe(before);
    await expect(page.locator('#sf-flex-read')).toContainText('read from the wider, coarser window');
    await chips.nth(2).click();
    // the two-thickness plate lands after the one-thickness answer, a section at a time, on the AGE-CORRECTED reference
    await page.waitForFunction(() => { const t = window.__seaFloor.two; return t && !t.pending && !t.waiting && t.fitted === 5; }, null, { timeout: 90_000 });
    const two = await page.evaluate(() => { const t = window.__seaFloor.two, f = (o) => t.stations.find((s) => s.offsetKm === o).fit;
        return { age: t.age, sed: t.sed, needed: t.needed, here: f(0).accepted, hereNeeded: f(0).needed, w: f(-160).accepted, tem: f(-160).temKm, ref: f(-160).reference, lo: f(-160).intervals.teM[0] }; });
    expect(two.age).toBe('ok'); expect(two.sed).toBe('ok'); expect(two.ref).toBe('age');
    await expect(facts).toContainText(`at ${two.needed} of 5 cross-sections`); await expect(facts).toContainText('cooling subsidence removed');
    await expect(facts).toContainText('sediment\'s weight taken off (GlobSed)');
    expect(two.here).toBe(false); expect(two.hereNeeded).toBe(false);                                // MEASURED: at Kuril's centre one thickness is enough once subsidence is removed
    await expect(facts).toContainText('one thickness explains this section as well as two');
    await expect(page.locator('#sf-flex-chart .sf-two')).toHaveCount(0);
    await expect(page.locator('#sf-flex-chart svg path')).toHaveCount(2);                            // sea floor + one-thickness model
    expect(two.w).toBe(true);                                                                         // −160 km is the Kuril section both thicknesses are pinned at
    await chips.first().click();
    await expect(facts).toContainText('Two thicknesses, this section'); await expect(facts).toContainText(`${Math.round(two.tem)} km`); await expect(facts).toContainText(`at least ${Math.round(two.lo)} km`);
    await expect(facts).toContainText('Sea-floor age, this section'); await expect(facts).toContainText('Seton et al. 2020');
    await expect(facts).toContainText('Sediment, this section'); await expect(facts).toContainText('GlobSed; its weight taken off');
    await expect(facts).toContainText('Unbent plate and temperature'); await expect(facts).toContainText('600 °C');
    await expect(facts).toContainText('Published, two thicknesses'); await expect(facts).toContainText('outside ours');   // RECORDED: Kuril's near-trench value disagrees with Zhang et al.
    await expect(page.locator('#sf-flex-chart svg path')).toHaveCount(3);                            // sea floor + one-thickness model + two-thickness model
    await expect(page.locator('#sf-flex-chart .sf-two')).toHaveCount(1);
    await expect(page.locator('#sf-flex-keys')).toContainText('Two thicknesses');
    await chips.nth(2).click();
    await expect(page.locator('#sf-deep-chart svg path')).toHaveCount(2);                            // sea floor + slab top
    await expect(page.locator('#sf-plate-keys')).toContainText('Bird 2003');
    await page.waitForFunction(() => window.__seaFloorGlobe && window.__seaFloorStage);
    expect((await stateOf(page, '__seaFloorGlobe')).boundarySegments).toBeGreaterThan(5000);
    await page.locator('#sf-mode-globe').click();                                                     // the tick-box belongs to the globe view
    await page.locator('#sf-plates').uncheck(); expect((await stateOf(page, '__seaFloorGlobe')).boundaries).toBe(false);
    await page.locator('#sf-mode-local').click();
    await expect.poll(async () => (await stateOf(page, '__seaFloorStage')).boundaryLines).toBeGreaterThan(3);
    // the table carries each site's plate motion
    await expect(page.locator('#sf-table tbody tr', { hasText: 'Tonga' }).first()).toContainText('closing');

    // a trench whose fit is REJECTED says why and prints no thickness
    await page.goto('/sea-floor.html?site=mariana', { waitUntil: 'load' }); await tectonics(page);
    await expect(page.locator('#sf-flex-read')).toContainText('No stiffness is quoted here');
    await expect(page.locator('#sf-plates-facts')).toContainText('none of 5 cross-sections');
    await expect(page.locator('#sf-flex-stations button.ok')).toHaveCount(0);
    // RECORDED: one clean section is not enough — Izu–Bonin's centre passes, only 2 of its 5 stations do, and no thickness is quoted
    await page.goto('/sea-floor.html?site=izu-bonin', { waitUntil: 'load' }); await tectonics(page);
    await expect(page.locator('#sf-plates-facts')).toContainText('not quoted');
    await expect(page.locator('#sf-plates-facts')).toContainText('only 2 of 5 cross-sections');
    await expect(page.locator('#sf-flex-read')).toContainText('The curve fits to');
    // ...but with sediment unloaded and subsidence removed four Izu–Bonin sections pin BOTH thicknesses, and the site is quoted for the plate before it bends
    await page.waitForFunction(() => { const t = window.__seaFloor.two; return t && !t.pending && !t.waiting && t.fitted === 5; }, null, { timeout: 90_000 });
    const izu = await page.evaluate(() => window.__seaFloor.two);
    expect(izu.quotable).toBe(true); expect(izu.accepted).toBe(4);
    await expect(page.locator('#sf-plates-facts')).toContainText(`${Math.round(izu.temKm)} km near the trench`);
    // MEASURED: with its sediment unloaded Middle America pins both thicknesses at only 2 of 5 sections and is NOT quoted (the sediment-down control below quotes it)
    await page.goto('/sea-floor.html?site=middle-america', { waitUntil: 'load' }); await tectonics(page);
    await page.waitForFunction(() => { const t = window.__seaFloor.two; return t && !t.pending && !t.waiting && t.fitted === 5; }, null, { timeout: 90_000 });
    const ma = await page.evaluate(() => window.__seaFloor.two);
    expect(ma.age).toBe('ok'); expect(ma.sed).toBe('ok');
    expect(ma.quotable).toBe(false); expect(ma.accepted).toBe(2);
    // a transform fault has no bending plate and no slab
    await page.goto('/sea-floor.html?site=romanche', { waitUntil: 'load' }); await tectonics(page);
    await expect(page.locator('#sf-flex-chart')).toContainText('no plate sinks');
    await expect(page.locator('#sf-flex-chart svg')).toHaveCount(0);
});

test('NEGATIVE CONTROL: wide window down ⇒ the Kuril plate is not fitted, and the page says the window is missing', async ({ page }) => {
    await boot(page, '/sea-floor.html?site=kuril'); await tectonics(page);
    await expect(page.locator('#sf-plates-facts')).toContainText('cross-sections that pass');         // with the window: a thickness
    await page.route('**/data/seafloor/kuril.wide.bin.gz', (r) => r.fulfill({ status: 503, body: '' }));
    await page.goto('/sea-floor.html?site=kuril', { waitUntil: 'load' }); await tectonics(page);
    await expect(page.locator('#sf-plates-facts')).not.toContainText('Effective plate thickness');
    await expect(page.locator('#sf-flex-stations button')).toHaveCount(0);
    await expect(page.locator('#sf-flex-read')).toContainText('wider window could not be loaded');
    await expect(page.locator('#sf-flex-read')).toContainText('110 km is needed');
});

test('NEGATIVE CONTROL: sea-floor age down ⇒ the two-thickness plate falls back to a straight slope, and the page says so', async ({ page }) => {
    await page.route('**/data/seafloor/age-index.json', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page, '/sea-floor.html?site=kuril'); await tectonics(page);
    await page.waitForFunction(() => { const t = window.__seaFloor.two; return t && !t.pending && !t.waiting && t.fitted === 5; }, null, { timeout: 90_000 });
    const t = await page.evaluate(() => { const t = window.__seaFloor.two, h = t.stations.find((o) => o.offsetKm === 0).fit; return { age: t.age, ref: h.reference, ok: h.accepted }; });
    expect(t.age).toBe('down'); expect(t.ref).toBe('line');
    expect(t.ok).toBe(true);                                                                          // MEASURED: on the line reference Kuril's centre IS accepted — the reference changes the answer
    await expect(page.locator('#sf-plates-facts')).toContainText('the sea-floor age window could not be loaded');
    await expect(page.locator('#sf-plates-facts')).not.toContainText('Seton et al. 2020');
});

test('NEGATIVE CONTROL: sediment down ⇒ the fit runs on the age reference alone, Middle America is quoted again, and the page says sediment was not removed', async ({ page }) => {
    await page.route('**/data/seafloor/sediment-index.json', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page, '/sea-floor.html?site=middle-america'); await tectonics(page);
    await page.waitForFunction(() => { const t = window.__seaFloor.two; return t && !t.pending && !t.waiting && t.fitted === 5; }, null, { timeout: 90_000 });
    const ma = await page.evaluate(() => window.__seaFloor.two);
    expect(ma.age).toBe('ok'); expect(ma.sed).toBe('down');
    expect(ma.stations.every((s) => !s.fit || !s.fit.sediment)).toBe(true);
    expect(ma.quotable).toBe(true); expect(ma.accepted).toBe(3); expect(ma.teMKm).toBeNull();             // MEASURED: the age-only answer
    await expect(page.locator('#sf-plates-facts')).toContainText(`${Math.round(ma.temKm)} km near the trench`);
    await expect(page.locator('#sf-plates-facts')).toContainText(`at least ${Math.round(ma.teMLowerMin)}–${Math.round(ma.teMLowerMax)} km, by section`);
    await expect(page.locator('#sf-plates-facts')).toContainText('the sediment window could not be loaded, so sediment is NOT removed');
    await expect(page.locator('#sf-plates-facts')).not.toContainText('GlobSed; its weight taken off');
});

test('NEGATIVE CONTROL: plate model down ⇒ no motions, no boundaries, depths untouched', async ({ page }) => {
    await page.route('**/data/earth-interior/plates-pb2002.json.gz', (r) => r.fulfill({ status: 503, body: '' }));
    await boot(page, '/sea-floor.html?site=tonga'); await tectonics(page);
    await expect(page.locator('#sf-plates-facts')).toContainText('could not be loaded');
    await expect(page.locator('#sf-flex-chart svg')).toHaveCount(0); await expect(page.locator('#sf-deep-chart svg')).toHaveCount(0);
    await expect(page.locator('#sf-plates')).toBeDisabled();
    await page.waitForFunction(() => window.__seaFloorGlobe);
    expect((await stateOf(page, '__seaFloorGlobe')).boundarySegments || 0).toBe(0);
    await expect(page.locator('#sf-section-chart svg')).toHaveCount(1);
});

test('phone width: no overflow, panels stack', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('#sf-column-chart svg')).toBeVisible();
});
