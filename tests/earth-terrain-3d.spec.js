import { test, expect } from '@playwright/test';
import { boot, flyAndSettle, cameraFrame, setSun, canvasShot, lum } from './helpers/earthview-harness.mjs';
import { demTilePng, MOCK_RIDGE, mockDem as mockRidgeAt } from './fixtures/climalytix-mocks.mjs';
import { terrainExaggerationAt } from '../js/atmo-scale.js';
import { GLO30_MIN_Z } from '../js/glo30.js';
import { tileLatLon } from '../js/climalytix/terrain.js';

const tileLatLonEast = (z, x) => tileLatLon(x + 1, 0, z).lon;

/**
 * earth-terrain-3d.spec.js — EarthView's 3D terrain on the SHARED elevation tiles.
 *
 *   1. Zoomed in, the displaced patch is drawn and every grid vertex gets a
 *      REAL height from tiles that came through /api/climalytix/dem (the
 *      route Climalytix reads — nothing to S3), and the heights are the
 *      planted ridge's (MOCK_RIDGE: 1500 m plains, 3500 m crest).
 *   2. Its vertical exaggeration is atmo-scale's terrainExaggerationAt at the
 *      camera's distance (the bound that keeps every drawn peak below the
 *      camera), and the LOD readout discloses it.
 *   3. The view hands the place to Climalytix (link at the footprint centre).
 *   NEGATIVE CONTROL: the tile route dead ⇒ no real heights (the calibrated
 *   global map stands in) and the readout says elevation is still loading —
 *   never a fabricated surface.
 *   DEFAULT: off on a software renderer without ?terrain3d=1 (this sandbox is one).
 *   4. LIGHT (js/earth-terrain-light.js): with a low Sun in the south the
 *      ridge's south flank is brighter than its north flank (slope), and a
 *      cliff's shadow darkens FLAT plain that faces the Sun like the plain
 *      beyond it (cast shadow). NEGATIVE CONTROL for both: the same frame
 *      with the terrain light off (the globe's bump on the raised mesh) shows
 *      no such contrast — the global relief map has never heard of either.
 *
 * Hermetic (helpers/earthview-harness.mjs aborts every external host; the DEM
 * route is fulfilled here). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 420_000 });

const LAT = MOCK_RIDGE.lat, LON = -105, DIST = 1 + 300 / 6371;

// GLO-30 (/api/elevation/glo30) is the close-up source since 2026-12-11. By
// default the mock answers 404 everywhere — "no GLO-30 file here" — so the
// Terrain Tiles fill every vertex exactly as before; `glo` plants its own field.
async function mockGlo(page, { heightAt = null, missing = () => false, seen = [] } = {}) {
    await page.route(/\/api\/elevation\/glo30\?/, (route) => {
        const u = new URL(route.request().url());
        seen.push(u.pathname + u.search);
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        if (!heightAt || missing(z, x, y)) return route.fulfill({ status: 404, body: '' });
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, heightAt) });
    });
}

async function mockDem(page, { dead = false, seen = [], heightAt, glo = {} } = {}) {
    await mockGlo(page, glo);
    await page.route(/\/api\/climalytix\/dem\?/, (route) => {
        const u = new URL(route.request().url());
        seen.push(u.pathname + u.search);
        if (dead) return route.fulfill({ status: 503, body: 'down' });
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y, heightAt) });
    });
}

test('3D terrain: real heights through the shared route, bounded exaggeration, a hand-off to Climalytix', async ({ page }) => {
    const seen = [], s3 = [];
    page.on('request', (r) => { if (/elevation-tiles-prod|s3\.amazonaws/.test(r.url())) s3.push(r.url()); });
    await mockDem(page, { seen });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 120_000 });
    await page.waitForTimeout(1_200);   // two LOD-readout ticks

    const t = await page.evaluate(() => window.__evTerrain());
    const dist = await page.evaluate(() => window.__evCamera().dist);
    expect(t.enabled && t.visible, 'the patch is drawn when zoomed in').toBe(true);
    expect(t.dem.valid, `every grid vertex got a real height (${t.dem.valid}/${t.dem.n})`).toBe(t.dem.n);
    expect(t.dem.maxM, `the crest is the planted ${MOCK_RIDGE.base + MOCK_RIDGE.rise} m`).toBeGreaterThan(MOCK_RIDGE.base + MOCK_RIDGE.rise * 0.9);
    expect(t.dem.maxM).toBeLessThanOrEqual(MOCK_RIDGE.base + MOCK_RIDGE.rise + 1);
    expect(seen.length, 'tiles came through /api/climalytix/dem').toBeGreaterThan(0);
    expect(s3, 'nothing fetched from S3 directly').toEqual([]);
    expect(t.store.fetched).toBeGreaterThan(0);
    expect(Math.abs(t.exaggeration - terrainExaggerationAt(dist)), `exaggeration ${t.exaggeration} vs the bound's ${terrainExaggerationAt(dist)}`).toBeLessThan(0.05);
    expect(1 + 8.849 * t.exaggeration / 6371, 'drawn Everest stays below the camera').toBeLessThan(dist);

    const lod = await page.evaluate(() => ({
        text: document.getElementById('ev-lod-sources').textContent,
        cxHidden: document.getElementById('ev-lod-cx').hidden,
        cxHref: document.getElementById('ev-lod-cx').getAttribute('href'),
    }));
    expect(lod.text, 'the readout names the terrain resolution and its exaggeration').toMatch(/3D terrain every [\d.]+ (m|km) under the view, coarser outward to \d+ km in \d+ rings(, [^(]+)? \(×[\d.]+ height(; [^)]*)?\)/);
    expect(lod.cxHidden, 'the Climalytix hand-off is offered at this zoom').toBe(false);
    const q = new URLSearchParams(lod.cxHref.split('?')[1]);
    expect(lod.cxHref.startsWith('climalytix.html?')).toBe(true);
    expect(Math.abs(Number(q.get('lat')) - LAT), 'hand-off latitude is the view centre').toBeLessThan(1);
    expect(Math.abs(Number(q.get('lon')) - LON), 'hand-off longitude is the view centre').toBeLessThan(1);
    expect(errors, 'no page or shader errors').toEqual([]);
});

test('3D terrain: a dead tile route draws no invented surface (negative control)', async ({ page }) => {
    await mockDem(page, { dead: true });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().store.failed > 0, null, { timeout: 120_000 });
    await page.waitForTimeout(1_500);
    const t = await page.evaluate(() => window.__evTerrain());
    expect(t.visible, 'the patch still stands on the calibrated global map').toBe(true);
    expect(t.dem, 'no real heights were applied').toBeNull();
    const text = await page.evaluate(() => document.getElementById('ev-lod-sources').textContent);
    expect(text).toMatch(/3D terrain: loading elevation/);
    expect(errors).toEqual([]);
});

test('3D terrain is off by default on a software renderer', async ({ page }) => {
    await mockDem(page);
    await boot(page, '', { clouds: false });
    const t = await page.evaluate(() => window.__evTerrain());
    test.skip(!t.softwareGL, 'this browser has a GPU — the default there is ON');
    expect(t.enabled).toBe(false);
});

// A mesa: a 4000 m plateau SOUTH of the line, a ~1 km cliff, a 1000 m plain
// north of it. With the Sun due south at 20° the cliff's shadow runs
// 3000 / tan 20° ≈ 8.2 km (0.074° of latitude) over FLAT plain that faces the
// Sun exactly like the plain beyond it — only a cast shadow can tell them apart.
const MESA = { lat: 40.0, top: 4000, plain: 1000, cliffDeg: 0.01 };
const mesaAt = (lat) => MESA.plain + (MESA.top - MESA.plain) * Math.min(1, Math.max(0, (MESA.lat + MESA.cliffDeg - lat) / MESA.cliffDeg));

async function lightScene(page, heightAt, sunAltDeg) {
    await mockDem(page, { heightAt });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 120_000 });
    // The elevation here is SYNTHETIC; the globe's own relief under it is REAL (SRTM15+ since
    // 2026-12-11, sharp enough that the light-off control read the Front Range's own slopes
    // between the two bands: 61 vs 51). Zero the global bump so only the synthetic terrain exists.
    await page.evaluate(() => window.__evTerrain().setGlobalBump(0));
    const { p, north } = await cameraFrame(page);
    const alt = sunAltDeg * Math.PI / 180;            // due SOUTH of the view centre
    await setSun(page, p.map((v, i) => Math.sin(alt) * v - Math.cos(alt) * north[i]));
    await page.waitForFunction((a) => {
        const l = window.__evTerrain().light;
        return l && l.sun && Math.abs(l.sun.altitudeDeg - a) < 1.5 && Math.abs(l.sun.azimuthDeg - 180) < 3;
    }, sunAltDeg, { timeout: 60_000 });
    const rows = await page.evaluate(() => {
        const c = document.getElementById('c'), H = c.clientHeight;
        const pts = Array.from({ length: H }, (_, y) => [0, 1 - 2 * (y + 0.5) / H]);
        return window.__evPickMany(pts).map((r) => (r ? r[0] : null));
    });
    const rowAt = (lat) => rows.reduce((best, v, y) => (v != null && Math.abs(v - lat) < Math.abs(rows[best] - lat) ? y : best), rows.findIndex((v) => v != null));
    const band = (img, y) => {
        let s = 0, n = 0;
        const W = img.width, k = img.height / rows.length;   // CSS rows → screenshot pixels
        const yy = Math.round(y * k), x0 = Math.round(W * 0.42), x1 = Math.round(W * 0.58);
        for (let dy = -2; dy <= 2; dy++) for (let x = x0; x < x1; x++) { s += lum(img, x, yy + dy); n++; }
        return s / n;
    };
    /** Mean luminance at each named latitude, terrain light on and then off (the control). */
    const measure = async (lats, tag) => {
        const at = Object.fromEntries(Object.entries(lats).map(([k, lat]) => [k, rowAt(lat)]));
        const read = (img) => Object.fromEntries(Object.entries(at).map(([k, y]) => [k, band(img, y)]));
        const light = (await page.evaluate(() => window.__evTerrain())).light;
        const shotOn = await canvasShot(page), on = read(shotOn.img);
        await page.evaluate(() => window.__evTerrain().setLight(false));
        await page.waitForTimeout(800);
        const shotOff = await canvasShot(page), off = read(shotOff.img);
        await page.evaluate(() => window.__evTerrain().setLight(true));
        if (process.env.TERRAIN_SHOTS) {
            const fs = await import('node:fs');
            fs.writeFileSync(`${process.env.TERRAIN_SHOTS}/${tag}-on.png`, shotOn.png);
            fs.writeFileSync(`${process.env.TERRAIN_SHOTS}/${tag}-off.png`, shotOff.png);
        }
        const f = (o) => Object.entries(o).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ');
        console.log(`  ${tag} light on:  ${f(on)}\n  ${tag} light off: ${f(off)}`);
        return { at, on, off, light };
    };
    return { errors, measure };
}

test('3D terrain is shaded by its own slope (light-off control)', async ({ page }) => {
    // The planted ridge's flanks slope ~10°: with the Sun 8° up in the south the
    // south flank sees it at ~18°, the north flank not at all.
    const { errors, measure } = await lightScene(page, undefined, 8);
    const { at, on, off, light } = await measure({ south: LAT - 0.05, north: LAT + 0.05 }, 'ridge');
    expect(light.enabled).toBe(true);
    expect(at.south, 'south is lower on screen').toBeGreaterThan(at.north);
    // Display levels (0–255 luminance). The control's difference is the real
    // Blue Marble under a flat light; at this Sun most of the light is sky and
    // haze, which both flanks get alike.
    expect(on.south - on.north, 'the sunward flank is brighter than the lee flank').toBeGreaterThan(4);
    expect(Math.abs(off.south - off.north), 'control: without the terrain light the flanks read alike').toBeLessThan((on.south - on.north) / 2);
    await page.waitForTimeout(1_200);
    const text = await page.evaluate(() => document.getElementById('ev-lod-sources').textContent);
    expect(text).toMatch(/true-slope shading(, slope every [\d.]+ k?m)?, \d+ % in ridge shadow/);
    expect(errors).toEqual([]);
});

test('3D terrain casts shadows across flat ground (light-off control)', async ({ page }) => {
    const { errors, measure } = await lightScene(page, mesaAt, 20);
    const shadowEnd = MESA.lat + MESA.cliffDeg + (MESA.top - MESA.plain) / Math.tan(20 * Math.PI / 180) / 111_195;
    const { at, on, off, light } = await measure({
        shaded: (MESA.lat + MESA.cliffDeg + shadowEnd) / 2,   // flat plain, inside the cliff's shadow
        lit: shadowEnd + 0.12,                                 // the same flat plain, beyond it
    }, 'mesa');
    expect(light.shaded, 'the cliff shades part of the patch').toBeGreaterThan(0);
    expect(at.shaded).toBeGreaterThan(at.lit);
    expect(on.lit - on.shaded, 'the plain in the cliff\'s shadow is darker than the plain beyond it').toBeGreaterThan(4);
    expect(Math.abs(off.lit - off.shaded), 'control: without the terrain light the plain reads alike').toBeLessThan((on.lit - on.shaded) / 2);
    expect(errors).toEqual([]);
});

// ── 4b. SOFT SHADOWS (plan 4.2): the edge lies BETWEEN the vertices, where the geometry puts it ──
// A straight cliff running diagonally across the mesh (bearing 120°, plateau to the south-west),
// the Sun 15° up in the south-west, square to it. Its shadow on the flat plain ends on a line
// parallel to the cliff, (H − d²/2R) / tan α out. Per screen row we find where the light steps
// up and read the ground there (analytic picks): its distance s from the cliff line. Soft
// shadows put every row's edge on the line; the per-vertex mask (setSoftShadow(false), the
// NEGATIVE CONTROL) draws it as a staircase of triangles — the spread of s across rows.
const CLIFF = { top: 4000, plain: 1000, widthKm: 2.5, bearing: 30 };   // n = the cliff's normal, toward the plain
const cliffS = (lat, lon) => {
    const b = CLIFF.bearing * Math.PI / 180, k = 111.195;
    return (lat - LAT) * k * Math.cos(b) + (lon - LON) * k * Math.cos(LAT * Math.PI / 180) * Math.sin(b);
};
const cliffAt = (lat, lon) => {
    const s = cliffS(lat, lon);
    return CLIFF.plain + (CLIFF.top - CLIFF.plain) * Math.min(1, Math.max(0, -s / CLIFF.widthKm));
};
test('3D terrain shadows are soft and lie between the vertices (per-vertex control)', async ({ page }) => {
    await mockDem(page, { heightAt: cliffAt });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT + 0.05, LON + 0.09, 1 + 120 / 6371);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 120_000 });
    await page.evaluate(() => window.__evTerrain().setGlobalBump(0));
    const { p, north } = await cameraFrame(page);
    const east = [north[1] * p[2] - north[2] * p[1], north[2] * p[0] - north[0] * p[2], north[0] * p[1] - north[1] * p[0]];
    const alt = 15 * Math.PI / 180, az = (CLIFF.bearing + 180) * Math.PI / 180;     // from the plateau side
    await setSun(page, p.map((v, i) => Math.sin(alt) * v + Math.cos(alt) * (Math.cos(az) * north[i] + Math.sin(az) * east[i])));
    await page.waitForFunction(() => { const l = window.__evTerrain().light; return l && l.sun && Math.abs(l.sun.altitudeDeg - 15) < 1.5 && l.shaded > 0; }, null, { timeout: 60_000 });
    await page.waitForTimeout(800);
    const ta = Math.tan(alt), R2 = 2 * 6_371_000, H = CLIFF.top - CLIFF.plain;
    // from the plateau's EDGE (s = −width), which is the crest the Sun grazes
    const truthKm = (-ta + Math.sqrt(ta * ta + 4 * H / R2)) / (2 / R2) / 1000 - CLIFF.widthKm;
    // ground under every pixel of the middle half of the screen, every 4th row
    const grid = await page.evaluate(() => {
        const c = document.getElementById('c'), W = c.clientWidth, Hh = c.clientHeight;
        const rows = [];
        for (let y = Math.round(Hh * 0.3); y < Hh * 0.7; y += 4) rows.push(y);
        const pts = [];
        for (const y of rows) for (let x = 0; x < W; x++) pts.push([2 * (x + 0.5) / W - 1, 1 - 2 * (y + 0.5) / Hh]);
        return { W, Hh, rows, picks: window.__evPickMany(pts) };
    });
    // The finest rings' shadow is marched on the detail grid (plan 4.2 slice 3); wait for it.
    await page.waitForFunction(() => (window.__evTerrain().fine?.rings || 0) > 0, null, { timeout: 120_000 });
    const edges = async (soft, fine = true) => {
        await page.evaluate(([on, f]) => { window.__evTerrain().setSoftShadow(on); window.__evTerrain().setFineShadow(f); }, [soft, fine]);
        await page.waitForTimeout(800);
        const shot = await canvasShot(page), img = shot.img, kx = img.width / grid.W, ky = img.height / grid.Hh;
        const out = [];
        grid.rows.forEach((y, r) => {
            // s and luminance along the row; the edge: s ∈ (0.3 truth, 1.7 truth), the first
            // crossing of the mid level between the shadow and the plain beyond it
            const s = [], L = [];
            for (let x = 0; x < grid.W; x++) {
                const g = grid.picks[r * grid.W + x];
                s.push(g ? cliffS(g[0], g[1]) : NaN);
                L.push(lum(img, Math.round((x + 0.5) * kx), Math.round((y + 0.5) * ky)));
            }
            const inS = (x, a, b) => s[x] > a * truthKm && s[x] < b * truthKm;
            const dark = [], lit = [];
            for (let x = 0; x < grid.W; x++) { if (inS(x, 0.25, 0.6)) dark.push(L[x]); if (inS(x, 1.4, 1.9)) lit.push(L[x]); }
            if (dark.length < 5 || lit.length < 5) return;
            const med = (a) => a.sort((u, v) => u - v)[a.length >> 1];
            const d = med(dark), l = med(lit), mid = (d + l) / 2;
            if (l - d < 6) return;
            for (let x = 1; x < grid.W; x++) {
                if (!inS(x, 0.6, 1.4) || !inS(x - 1, 0.6, 1.4)) continue;
                const a = L[x - 1] - mid, b = L[x] - mid;
                if ((a < 0) !== (b < 0)) { const t = a / (a - b); out.push([r, s[x - 1] + t * (s[x] - s[x - 1])]); break; }
            }
        });
        if (process.env.TERRAIN_SHOTS) (await import('node:fs')).writeFileSync(`${process.env.TERRAIN_SHOTS}/soft-shadow-${soft ? 'on' : 'off'}${fine ? '' : '-mesh'}.png`, shot.png);
        return out;
    };
    // The Sun's altitude changes across a 30 km scene (one direction, a curved Earth), so the
    // edge's distance drifts SMOOTHLY along the line; the staircase is the scatter about a
    // straight fit of s against the row.
    const stat = (pts) => {
        const n = pts.length, mx = pts.reduce((p, [x]) => p + x, 0) / n, my = pts.reduce((p, [, y]) => p + y, 0) / n;
        let sxy = 0, sxx = 0;
        for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; }
        const b = sxx ? sxy / sxx : 0;
        const sd = Math.sqrt(pts.reduce((p, [x, y]) => p + (y - my - b * (x - mx)) ** 2, 0) / n);
        return { n, mean: my, sd };
    };
    const on = stat(await edges(true)), mesh = stat(await edges(true, false)), off = stat(await edges(false));
    const levels = (await page.evaluate(() => window.__evTerrain().levels)) || [];
    console.log('  rings (cell m):', levels.map((l) => Math.round(l.cellM ?? l.cellLatM ?? (l.latMax - l.latMin) / l.segs * 111195)).join(' '));
    console.log(`  shadow edge, truth ${truthKm.toFixed(2)} km: detail-grid mean ${on.mean.toFixed(2)} sd ${on.sd.toFixed(3)} km (${on.n} rows); mesh margin mean ${mesh.mean.toFixed(2)} sd ${mesh.sd.toFixed(3)} km (${mesh.n}); per-vertex mean ${off.mean.toFixed(2)} sd ${off.sd.toFixed(3)} km (${off.n} rows)`);
    expect(on.n, 'the edge is found on most rows').toBeGreaterThan(20);
    expect(off.n).toBeGreaterThan(20);
    expect(Math.abs(on.mean - truthKm), 'the soft edge sits where the geometry puts it').toBeLessThan(0.15 * truthKm);
    expect(on.sd, 'the soft edge is a straight line').toBeLessThan(off.sd / 2);
    // The detail-grid shadow (plan 4.2 slice 3) against the mesh margin it replaces in the finest
    // rings: measured 8.66 vs 8.56 km against a truth of 8.66 (the mesh's triangles round the
    // crest off between vertices), scatter 43 vs 49 m. It must sit closer and be no rougher.
    expect(Math.abs(on.mean - truthKm), 'the detail grid puts the edge nearer the geometry than the mesh does').toBeLessThan(Math.abs(mesh.mean - truthKm));
    expect(on.sd, 'and no rougher').toBeLessThan(mesh.sd * 1.1);
    expect(errors).toEqual([]);
});

// ── 5. DRAINAGE (js/earth-drainage.js, the Mars flow code on the patch's heights) ──
// A north–south V-valley on the synthetic DEM, falling to the south: the model must draw ONE
// channel down its floor, as water, and nothing on the valley walls. NEGATIVE CONTROL: the same
// frame with the drainage off — the valley floor is then no bluer than the walls beside it.
const VALLEY = { lon: -105, base: 1200, wallPerDeg: 6000, fallPerDeg: 800 };
const valleyAt = (lat, lon) => VALLEY.base + VALLEY.wallPerDeg * Math.abs(lon - VALLEY.lon) + VALLEY.fallPerDeg * (lat - 38);
test('3D terrain carries modelled drainage down a valley floor (drainage-off control)', async ({ page }) => {
    await mockDem(page, { heightAt: valleyAt });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    // Settled too: a one-pixel river must be read from the layout it was painted for
    // (a run taken mid re-plan found the line drawn for the previous rings).
    await page.waitForFunction(() => window.__evTerrain().rivers?.state && window.__evTerrain().settled, null, { timeout: 120_000 });
    await page.waitForTimeout(1_500);
    await page.evaluate(() => window.__evTerrain().setGlobalBump(0));
    const { p } = await cameraFrame(page);
    await setSun(page, p);                                   // Sun overhead: colour, not shading
    const rv = (await page.evaluate(() => window.__evTerrain())).rivers;
    expect(rv.state).toBe('ok');
    expect(rv.segments, 'the valley has a channel').toBeGreaterThan(20);
    // Screen columns along the middle row: the floor (lon −105) and the walls 0.08° either side.
    const cols = await page.evaluate(() => {
        const c = document.getElementById('c'), W = c.clientWidth;
        const pts = Array.from({ length: W }, (_, x) => [2 * (x + 0.5) / W - 1, 0]);
        return { W, lon: window.__evPickMany(pts).map((r) => (r ? r[1] : null)) };
    });
    const colAt = (lon) => cols.lon.reduce((b, v, x) => (v != null && Math.abs(v - lon) < Math.abs(cols.lon[b] - lon) ? x : b), cols.lon.findIndex((v) => v != null));
    const at = { floor: colAt(VALLEY.lon), east: colAt(VALLEY.lon + 0.08), west: colAt(VALLEY.lon - 0.08) };
    // (B − R) of the BLUEST single column within ±6 px, each column averaged over 21 rows of
    // the middle row. Since 2026-12-20 a river is drawn at its modelled width in ground metres
    // (EARTHVIEW_TERRAIN_ZOOM_PLAN.md B5): at 300 km this trunk is about one pixel wide, and a
    // 5-px block average diluted it below any threshold. The walls get the same max, so a line
    // drawn on them would show too.
    const blue = (img, x) => {
        const k = img.width / cols.W, cx = Math.round(x * k), cy = Math.round(img.height / 2);
        let best = -Infinity;
        for (let dx = -6; dx <= 6; dx++) {
            let s = 0;
            for (let dy = -10; dy <= 10; dy++) {
                const o = ((cy + dy) * img.width + cx + dx) * 4; s += img.data[o + 2] - img.data[o];
            }
            best = Math.max(best, s / 21);
        }
        return best;
    };
    const read = (img) => Object.fromEntries(Object.entries(at).map(([k, x]) => [k, blue(img, x)]));
    await expect.poll(() => page.evaluate(() => window.__evLod().text), { timeout: 10_000 })
        .toMatch(/Modelled drainage: channels draining ≥ \d+ km² inside the view/);
    const shotOn = await canvasShot(page), on = read(shotOn.img);
    await page.evaluate(() => window.__evTerrain().setRivers(false));
    await page.waitForTimeout(800);
    const shotOff = await canvasShot(page), off = read(shotOff.img);
    if (process.env.TERRAIN_SHOTS) {
        const fs = await import('node:fs');
        fs.writeFileSync(`${process.env.TERRAIN_SHOTS}/drainage-on.png`, shotOn.png);
        fs.writeFileSync(`${process.env.TERRAIN_SHOTS}/drainage-off.png`, shotOff.png);
    }
    const f = (o) => Object.entries(o).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ');
    console.log(`  drainage on (B−R):  ${f(on)}\n  drainage off (B−R): ${f(off)}  (${rv.segments} segments, ≥ ${Math.round(rv.minAreaKm2)} km²)`);
    const wall = (o) => (o.east + o.west) / 2;
    expect(on.floor - wall(on), 'the valley floor is drawn as water').toBeGreaterThan(15);
    expect(Math.abs(off.floor - wall(off)), 'control: without drainage the floor is the walls\' colour').toBeLessThan((on.floor - wall(on)) / 3);
    expect(errors).toEqual([]);
});

// ── GLO-30 up close, the Terrain Tiles where it has no file ──────────────────
// Two DIFFERENT synthetic fields so every vertex says where it came from: the
// GLO-30 ridge is 200 m higher than the Terrain Tiles' one. GLO-30 "has no
// file" for tiles west of LON, so those vertices must take the Terrain Tiles.
const GLO_LIFT = 200;
const gloAt = (lat, lon) => mockRidgeAt(lat) + GLO_LIFT;
const CLOSE = 1 + 40 / 6371;
test('3D terrain up close is Copernicus GLO-30; its holes take the Terrain Tiles; ?glo30=0 is Terrain Tiles only (control)', async ({ page }) => {
    const gloSeen = [], awsSeen = [];
    const westOf = (z, x) => tileLatLonEast(z, x) <= LON;
    await mockDem(page, { seen: awsSeen, heightAt: mockRidgeAt, glo: { heightAt: gloAt, missing: (z, x) => westOf(z, x), seen: gloSeen } });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, CLOSE);
    await page.waitForFunction(() => window.__evTerrain().dem?.sources && window.__evTerrain().settled, null, { timeout: 120_000 });
    await page.waitForTimeout(1_200);
    const t = await page.evaluate(() => window.__evTerrain());
    console.log(`      z ${t.dem.z}: GLO-30 ${t.dem.sources.glo30} vertices, Terrain Tiles ${t.dem.sources.aws}, holes ${t.dem.sources.holes}; crest ${t.dem.maxM.toFixed(0)} m`);
    expect(t.dem.z, `the close-up zoom is in GLO-30's range`).toBeGreaterThanOrEqual(GLO30_MIN_Z);
    expect(gloSeen.length, 'GLO-30 was asked first').toBeGreaterThan(0);
    // The FINEST ring is the close-up; the outer rings read tiles below GLO-30's zooms.
    const f = t.dem.levels[0];
    console.log(`      finest ring z ${f.z}: GLO-30 ${f.sources.glo30}, Terrain Tiles ${f.sources.aws} of ${f.n}`);
    // GLO-30 "has no file" west of the tile that holds LON: the finest ring's share west of that
    // tile's west edge is exactly what the Terrain Tiles must fill.
    const xT = Math.floor((LON + 180) / 360 * 2 ** f.z), B = tileLatLon(xT, 0, f.z).lon;
    const expectAws = Math.min(1, Math.max(0, (B - f.lonMin) / f.lonSpan));
    console.log(`      expected Terrain-Tiles share ${(100 * expectAws).toFixed(1)} %, drawn ${(100 * f.sources.aws / f.n).toFixed(1)} %`);
    expect(expectAws, 'the planted gap falls inside the finest ring').toBeGreaterThan(0.02);
    expect(f.sources.glo30, 'GLO-30 drew the vertices it has a file for').toBeGreaterThan(0.5 * f.n);
    expect(Math.abs(f.sources.aws / f.n - expectAws), 'the Terrain Tiles filled exactly the squares GLO-30 has no file for').toBeLessThan(0.01);
    expect(t.dem.sources.holes).toBe(0);
    expect(t.dem.maxM, 'the GLO-30 crest (planted 200 m above the Terrain Tiles\') is drawn').toBeGreaterThan(MOCK_RIDGE.base + MOCK_RIDGE.rise + GLO_LIFT * 0.8);
    const text = await page.evaluate(() => document.getElementById('ev-lod-sources').textContent);
    expect(text).toMatch(/Copernicus GLO-30 © DLR\/Airbus \d+ % \+ Terrain Tiles/);
    const title = await page.evaluate(() => document.getElementById('ev-lod-sources').title);
    expect(title, 'the full Copernicus credit on hover').toMatch(/WorldDEM-30 © DLR e\.V\. 2010-2014 and © Airbus/);
    expect(errors).toEqual([]);
});

test('3D terrain with ?glo30=0 reads the Terrain Tiles only (control)', async ({ page }) => {
    const gloSeen = [];
    await mockDem(page, { heightAt: mockRidgeAt, glo: { heightAt: gloAt, seen: gloSeen } });
    const errors = await boot(page, '?terrain3d=1&glo30=0', { clouds: false });
    await flyAndSettle(page, LAT, LON, CLOSE);
    await page.waitForFunction(() => window.__evTerrain().dem?.sources && window.__evTerrain().settled, null, { timeout: 120_000 });
    const t = await page.evaluate(() => window.__evTerrain());
    expect(gloSeen, 'GLO-30 never asked').toEqual([]);
    expect(t.dem.sources.glo30).toBe(0);
    expect(t.dem.maxM, 'the Terrain Tiles\' crest').toBeLessThanOrEqual(MOCK_RIDGE.base + MOCK_RIDGE.rise + 1);
    const text = await page.evaluate(() => document.getElementById('ev-lod-sources').textContent);
    expect(text).toMatch(/, Terrain Tiles \(/);
    expect(errors).toEqual([]);
});

// ── The nested rings reach the horizon ───────────────────────────────────────
// A 3000 m ridge 4° east of the view: far outside the footprint the single patch used to cover
// (±1.2° from 300 km), well inside the horizon (17°, capped at 12°).
const FAR_LON = LON + 4;
const farAt = (lat, lon) => 1000 + (Math.abs(lon - FAR_LON) < 0.25 ? 3000 : 0);
test('3D terrain reaches the horizon in nested rings, each twice the last (one-ring control)', async ({ page }) => {
    await mockDem(page, { heightAt: farAt });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 180_000 });
    const t = await page.evaluate(() => window.__evTerrain());
    const L = t.levels;
    console.log(`      ${L.length} rings: ${L.map((l) => `${(l.cellM / 1000).toFixed(2)} km z${l.z} max ${Math.round(l.maxM)}`).join(' · ')}; reach ${Math.round(t.resolution.reachKm)} km`);
    expect(L.length, 'several rings').toBeGreaterThan(2);
    for (let k = 1; k < L.length; k++) {
        expect(Math.abs(L[k].cellM / L[k - 1].cellM - 2), `ring ${k} is twice ring ${k - 1}`).toBeLessThan(0.02);
        expect(L[k].hole, `ring ${k} has a hole cut for ring ${k - 1}`).toBe(true);
    }
    expect(L[0].hole, 'the finest ring is whole').toBe(false);
    expect(t.dem.valid, 'every vertex of every ring has a real height').toBe(t.dem.n);
    const covering = L.filter((l) => FAR_LON > l.lonMin && FAR_LON < l.lonMin + l.lonSpan);
    expect(covering.length, 'the far ridge is inside the outer rings').toBeGreaterThan(0);
    expect(Math.max(...covering.map((l) => l.maxM)), 'and it is raised there').toBeGreaterThan(3900);
    expect(t.resolution.reachKm, 'the rings reach ≥ 1000 km').toBeGreaterThan(1000);
    expect(errors).toEqual([]);
});

test('3D terrain with ?terrainrings=1 is one ring and misses the far ridge (control)', async ({ page }) => {
    await mockDem(page, { heightAt: farAt });
    const errors = await boot(page, '?terrain3d=1&terrainrings=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 180_000 });
    const t = await page.evaluate(() => window.__evTerrain());
    expect(t.levels.length).toBe(1);
    expect(t.dem.maxM, 'one ring never reaches the far ridge').toBeLessThan(1100);
    expect(errors).toEqual([]);
});

// ── 8. THE LIGHT IS FINER THAN THE MESH (js/earth-terrain-detail.js) ───────────────────────
// East–west ridges exactly TWO mesh cells apart, phased so every vertex of the finest ring sits on
// a zero crossing: the mesh is flat and its per-vertex slope is zero (a Sobel straddling a whole
// wavelength), so without the detail texture the ground reads smooth. The detail texture samples
// the same tiles at half a cell and draws the ridges per pixel. NEGATIVE CONTROL: detail off.
const CORR = { base: 2000, amp: 60 };
test('3D terrain is lit finer than its mesh: sub-cell ridges show per pixel (detail-off control)', async ({ page }) => {
    const { planClipmap } = await import('../js/earth-terrain-lod.js');
    const vp = page.viewportSize();
    const plan = planClipmap({ lat: LAT, lon: LON, altKm: (DIST - 1) * 6371.0088, fovDeg: 40, heightPx: vp.height });
    const lam = 2 * plan.levels[0].cellLat;
    const corrAt = (lat) => CORR.base + CORR.amp * Math.sin(2 * Math.PI * lat / lam);
    await mockDem(page, { heightAt: corrAt });
    const errors = await boot(page, '?terrain3d=1', { clouds: false });
    await flyAndSettle(page, LAT, LON, DIST);
    await page.waitForFunction(() => {
        const t = window.__evTerrain();
        return t.dem && t.settled && t.detail && t.detail.rings >= 1;
    }, null, { timeout: 180_000 });
    await page.evaluate(() => window.__evTerrain().setGlobalBump(0));
    const t = await page.evaluate(() => window.__evTerrain());
    expect(t.levels[0].cellLat, 'the planted ridges are two cells of the ring actually drawn').toBeCloseTo(plan.levels[0].cellLat, 12);
    // (bilinear between tile pixels leaves a few metres; the ridges themselves are ±60 m)
    expect(t.levels[0].maxM, 'every vertex sits on a zero crossing: the mesh is all but flat').toBeLessThan(CORR.base + 0.1 * CORR.amp);
    expect(t.detail.texelM).toBeCloseTo(t.levels[0].cellM / 2, 6);
    // A low Sun from the south lights the ridges' south faces.
    const { p, north } = await cameraFrame(page);
    const alt = 15 * Math.PI / 180;
    await setSun(page, p.map((v, i) => Math.sin(alt) * v - Math.cos(alt) * north[i]));
    await page.waitForFunction(() => { const l = window.__evTerrain().light; return l && l.sun && Math.abs(l.sun.altitudeDeg - 15) < 1.5; }, null, { timeout: 60_000 });
    /** Row-to-row texture in the screen's middle: the largest mean |row(y) − row(y + lag)|. */
    const texture = (img) => {
        const W = img.width, H = img.height, x0 = Math.round(W * 0.42), x1 = Math.round(W * 0.58);
        const row = [];
        for (let y = Math.round(H * 0.3); y < Math.round(H * 0.7); y++) { let s = 0; for (let x = x0; x < x1; x++) s += lum(img, x, y); row.push(s / (x1 - x0)); }
        let best = 0;
        for (let lag = 1; lag <= 8; lag++) { let d = 0; for (let y = 0; y + lag < row.length; y++) d += Math.abs(row[y] - row[y + lag]); best = Math.max(best, d / (row.length - lag)); }
        return best;
    };
    const on = await canvasShot(page);
    await page.evaluate(() => window.__evTerrain().setDetail(false));
    await page.waitForTimeout(800);
    const off = await canvasShot(page);
    await page.evaluate(() => window.__evTerrain().setDetail(true));
    if (process.env.TERRAIN_SHOTS) {
        const fs = await import('node:fs');
        fs.writeFileSync(`${process.env.TERRAIN_SHOTS}/detail-on.png`, on.png);
        fs.writeFileSync(`${process.env.TERRAIN_SHOTS}/detail-off.png`, off.png);
    }
    const tOn = texture(on.img), tOff = texture(off.img);
    console.log(`  sub-cell ridges: row-to-row texture ${tOn.toFixed(2)} with detail, ${tOff.toFixed(2)} without (control)`);
    // MEASURED (2026-12-11, SwiftShader, a dim test scene under a 15° Sun): 1.66 vs 0.13 levels.
    expect(tOn, 'the ridges show per pixel').toBeGreaterThan(1);
    expect(tOff, 'control: the per-vertex light cannot see them').toBeLessThan(tOn / 5);
    await page.waitForTimeout(1_200);
    const text = await page.evaluate(() => document.getElementById('ev-lod-sources').textContent);
    expect(text).toMatch(/true-slope shading, slope every \d+ m/);
    expect(errors).toEqual([]);
});
