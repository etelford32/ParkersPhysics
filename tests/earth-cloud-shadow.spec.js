import { test, expect } from '@playwright/test';
import { boot, flyAndSettle, frames, canvasShot, lum } from './helpers/earthview-harness.mjs';
import { demTilePng, MOCK_RIDGE } from './fixtures/climalytix-mocks.mjs';
import { pathToAltitudeKm } from '../js/cloud-shadow.js';
import { cloudBaseKm } from '../js/weather-derived.js';

/**
 * earth-cloud-shadow.spec.js — the ground's cloud shadow is cast by the
 * cloud volume's own field (plan 4.3, js/cloud-shadow-map.js).
 *
 *   1. GEOMETRY. A planted deck (js/precip-shafts.js plantedWeatherTextures —
 *      the march's own plant hook, __cloudBase) casts a shadow pattern that
 *      lies on the ANTI-SUN side of the same pattern marched straight up
 *      (the vertical control: shadow directly beneath, offset 0), by
 *      h·cot(e) for an h inside the planted deck, and the shift grows as
 *      cot(e) between a 25° and an 8° Sun.
 *   2. ON THE GROUND. With the 3D terrain on, the shadowed ground is darker
 *      than the same ground with the map held off, and the sunlit ground is
 *      not; the terrain program binds the map and NOT the legacy shade's
 *      three samplers (it was at the WebGL2 minimum of 16).
 *   NEGATIVE CONTROLS: the vertical march (1) and the map held off (2).
 *
 * Hermetic (helpers/earthview-harness.mjs). Run with --workers=1 on the sandbox.
 */
test.describe.configure({ timeout: 420_000 });

const SPEC = { lat: 38, lon: -100, radiusDeg: 2, tC: 20, rhPct: 70, low: 0.9 };
const D = Math.PI / 180;

async function plantAndRead(page, e, az) {
    return page.evaluate(async ({ spec, e, az }) => {
        window.__cloudBase.plant(spec);
        const cs = window.__evCloudShadow();
        cs.sunAt(spec.lat, spec.lon, e, az);
        for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
        cs.setVertical(false); cs.render(); const lit = cs.read();
        cs.setVertical(true);  cs.render(); const up = cs.read();
        cs.setVertical(false); cs.render();
        const s = window.__evCloudShadow();
        return { lit, up, box: s.box, size: s.size, on: s.on };
    }, { spec: SPEC, e, az });
}

// How far the lit pattern is shifted from the vertical one (km east, km north):
// the integer shift that maximises their correlation over the inner window,
// refined by a parabola through its neighbours. A centroid will not do — the
// slant path changes HOW MUCH shade each noise cell casts, which moves a
// shade-weighted centroid in any direction.
function patternShift({ box, size }, lit, up) {
    const S = (t, i, j) => 255 - t[j * size + i];
    const m = Math.floor(size * 0.2), R = 10;
    const corr = (dx, dy) => {
        let sab = 0, sa = 0, sb = 0, saa = 0, sbb = 0, n = 0;
        for (let j = m; j < size - m; j++) for (let i = m; i < size - m; i++) {
            const a = S(lit, i, j), b = S(up, i - dx, j - dy);
            sab += a * b; sa += a; sb += b; saa += a * a; sbb += b * b; n++;
        }
        const cov = sab / n - (sa / n) * (sb / n);
        return cov / Math.sqrt((saa / n - (sa / n) ** 2) * (sbb / n - (sb / n) ** 2) + 1e-9);
    };
    let best = { c: -2, dx: 0, dy: 0 };
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const c = corr(dx, dy);
        if (c > best.c) best = { c, dx, dy };
    }
    const para = (cm, c0, cp) => { const d = cm - 2 * c0 + cp; return d < 0 ? 0.5 * (cm - cp) / d : 0; };
    const fx = best.dx + para(corr(best.dx - 1, best.dy), best.c, corr(best.dx + 1, best.dy));
    const fy = best.dy + para(corr(best.dx, best.dy - 1), best.c, corr(best.dx, best.dy + 1));
    const kmLat = box.latSpan / size * 111.195, kmLon = box.lonSpan / size * 111.195 * Math.cos(SPEC.lat * D);
    let w = 0; for (const v of lit) w += 255 - v;
    return { e: fx * kmLon, n: fy * kmLat, c: best.c, w, texelKm: Math.max(kmLat, kmLon) };
}

test('cloud shadows: offset h·cot(e) to the anti-Sun side of the deck (vertical-march control)', async ({ page }) => {
    const errors = await boot(page, '?cloud_quality=1', { clouds: false });
    await flyAndSettle(page, SPEC.lat, SPEC.lon, 1 + 8 / 6371);
    expect(await page.evaluate(() => !!window.__evCloudShadow?.()), 'the map exists on the physical path').toBe(true);

    // The deck the plant puts down: from the LCL of the planted air to 1.6 km above it.
    const base = cloudBaseKm(SPEC.tC, SPEC.rhPct), top = base + 1.6;
    const res = {};
    for (const e of [25, 8]) {
        const r = await plantAndRead(page, e, 270);          // the Sun in the WEST
        expect(r.on, 'the map is on').toBe(1);
        const sh = patternShift(r, r.lit, r.up);
        const de = sh.e, dn = sh.n;
        const shift = Math.hypot(de, dn);
        const bracket = [pathToAltitudeKm(Math.sin(e * D), base), pathToAltitudeKm(Math.sin(e * D), top)]
            .map((s) => s * Math.cos(e * D));
        console.log(`MEASURE e=${e}° shift ${shift.toFixed(2)} km east ${de.toFixed(2)} north ${dn.toFixed(2)}; deck ${base.toFixed(2)}–${top.toFixed(2)} km ⇒ ${bracket.map((v) => v.toFixed(2)).join('–')} km; correlation ${sh.c.toFixed(3)}, texel ${sh.texelKm.toFixed(2)} km`);
        expect(sh.w, 'the deck casts a shadow').toBeGreaterThan(1000);
        expect(sh.c, 'the two patterns are the same field').toBeGreaterThan(0.8);
        expect(de, 'the shadow lies EAST of the deck with the Sun in the west').toBeGreaterThan(0);
        expect(Math.abs(dn), 'along the Sun azimuth').toBeLessThan(0.25 * shift + 0.5);
        expect(shift, 'by h·cot(e) for an h inside the deck').toBeGreaterThan(bracket[0] * 0.8);
        expect(shift).toBeLessThan(bracket[1] * 1.2);
        res[e] = shift;
    }
    // The zero-offset reference itself (shadow straight beneath) fails the bracket.
    {
        const r = await plantAndRead(page, 25, 270);
        const z = patternShift(r, r.up, r.up);
        expect(Math.hypot(z.e, z.n), 'control: a shadow straight beneath is not where the physics puts it')
            .toBeLessThan(pathToAltitudeKm(Math.sin(25 * D), base) * Math.cos(25 * D) * 0.8);
    }
    const ratio = res[8] / res[25];
    console.log(`MEASURE shift ratio 8°/25° = ${ratio.toFixed(2)} (cot ratio ${(1 / Math.tan(8 * D) / (1 / Math.tan(25 * D))).toFixed(2)})`);
    expect(ratio, 'the shift grows as cot(e)').toBeGreaterThan(2.6);
    expect(ratio).toBeLessThan(4.2);
    expect(errors).toEqual([]);
});

async function mockDem(page) {
    await page.route(/\/api\/(climalytix\/dem|elevation\/glo30)\?/, (route) => {
        const u = new URL(route.request().url());
        if (/glo30/.test(u.pathname)) return route.fulfill({ status: 404, body: '' });
        const [z, x, y] = ['z', 'x', 'y'].map((k) => Number(u.searchParams.get(k)));
        return route.fulfill({ status: 200, contentType: 'image/png', body: demTilePng(z, x, y) });
    });
}

test('cloud shadows reach the ground and the 3D terrain, in its sampler budget (map-held-off control)', async ({ page }) => {
    await page.addInitScript(() => {
        window.__progs = [];
        for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
            const link = C.prototype.linkProgram;
            C.prototype.linkProgram = function (p) {
                link.call(this, p);
                const src = (this.getAttachedShaders(p) || []).map((s) => this.getShaderSource(s)).join('\n');
                if (!/define EARTH_PHYSICAL_LIGHT/.test(src)) return;
                const names = [];
                const n = this.getProgramParameter(p, this.ACTIVE_UNIFORMS);
                for (let i = 0; i < n; i++) { const u = this.getActiveUniform(p, i); if (u && u.type === this.SAMPLER_2D) names.push(u.name); }
                window.__progs.push({ terrain: /define EARTH_TERRAIN_DEM/.test(src), names });
            };
        }
    });
    await mockDem(page);
    const errors = await boot(page, '?terrain3d=1&cloud_quality=1', { clouds: false });
    const lat = MOCK_RIDGE.lat, lon = -105;
    await flyAndSettle(page, lat, lon, 1 + 300 / 6371);
    await page.waitForFunction(() => window.__evTerrain().dem && window.__evTerrain().settled, null, { timeout: 180_000 });

    const progs = await page.evaluate(() => window.__progs);
    const terr = progs.find((p) => p.terrain), globe = progs.find((p) => !p.terrain);
    console.log(`MEASURE samplers terrain ${terr?.names.length} globe ${globe?.names.length}`);
    expect(terr, 'the terrain program compiled').toBeTruthy();
    expect(terr.names).toContain('u_cshadow');
    expect(terr.names, 'the legacy shade is not compiled into the terrain').not.toContain('u_satellite');
    expect(terr.names.length).toBeLessThanOrEqual(16);
    expect(globe.names).toContain('u_cshadow');

    // A half-covered deck over the view, the Sun 25° up in the west.
    // The view is narrower than one cell of the cloud field, so how much of
    // it is covered at a given `low` depends on the noise at this spot, and the
    // noise is read at the DRAWN height: since the stack stands at its natural
    // height from 300 km (2026-12-27, it was ×52) 0.55 gives both groups room
    // (42 shaded / 188 sunlit — measured; 0.45 left too few shaded).
    // At the one stretch clouds and air share since 2026-12-29 (×1.8 from here) it takes 0.58 (0.55 shades too few points, 0.62 too many).
    const spec = { lat, lon, radiusDeg: 6, tC: 20, rhPct: 70, low: 0.58 };
    await page.evaluate(async (spec) => {
        window.__cloudBase.plant(spec);
        window.__evCloudShadow().sunAt(spec.lat, spec.lon, 25, 270);
        for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
        window.__evCloudShadow().render();
    }, spec);
    const shot = async (on) => {
        await page.evaluate((on) => window.__evCloudShadow().enable(on), on);
        await frames(page, 3);
        return (await canvasShot(page)).img;
    };
    const imgOn = await shot(true), imgOff = await shot(false), imgOff2 = await shot(false);
    const { map, box, size } = await page.evaluate(() => {
        const s = window.__evCloudShadow();
        return { map: s.read(), box: s.box, size: s.size };
    });
    const pts = [];
    for (let j = 0; j < 18; j++) for (let i = 0; i < 26; i++) pts.push([-0.8 + 1.6 * i / 25, -0.7 + 1.4 * j / 17]);
    const hits = await page.evaluate((p) => window.__evPickMany(p), pts);
    const groups = { shade: [], lit: [], ctrl: [] };
    hits.forEach((h, k) => {
        if (!h) return;
        const u = ((((h[1] - box.lonMin) % 360) + 360) % 360) / box.lonSpan, v = (h[0] - box.latMin) / box.latSpan;
        if (u < 0 || u >= 1 || v < 0 || v >= 1) return;
        const T = map[Math.floor(v * size) * size + Math.floor(u * size)] / 255;
        const x = Math.round((pts[k][0] + 1) / 2 * (imgOn.width - 1)), y = Math.round((1 - pts[k][1]) / 2 * (imgOn.height - 1));
        const off = lum(imgOff, x, y);
        if (off < 25) return;
        const r = lum(imgOn, x, y) / off;
        if (T < 0.35) groups.shade.push(r); else if (T > 0.97) groups.lit.push(r);
        groups.ctrl.push(lum(imgOff2, x, y) / off);
    });
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    console.log(`MEASURE ground: shaded ${groups.shade.length} pts ×${mean(groups.shade).toFixed(3)}, sunlit ${groups.lit.length} ×${mean(groups.lit).toFixed(3)}, control ×${mean(groups.ctrl).toFixed(3)}`);
    expect(groups.shade.length).toBeGreaterThan(20);
    expect(groups.lit.length).toBeGreaterThan(20);
    expect(mean(groups.shade), 'the shadowed ground loses its direct beam').toBeLessThan(0.8);
    expect(Math.abs(mean(groups.lit) - 1), 'the sunlit ground is untouched').toBeLessThan(0.04);
    expect(Math.abs(mean(groups.ctrl) - 1), 'control: the map held off changes nothing').toBeLessThan(0.02);
    expect(errors).toEqual([]);
});
