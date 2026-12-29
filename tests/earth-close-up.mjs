/**
 * earth-close-up.mjs — the PURE half of EarthView close up (EARTHVIEW_VISUALS_PLAN.md Step 5):
 * js/clear-ground.js, js/cloud-near.js, vis-cloud.js groundAt, the 1 km window's size and
 * the running mean's rule. Each claim has the old behaviour as its control.
 *   node tests/earth-close-up.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLEAR, periodStarts, clearest, describePeriods, CLEAR_GROUND_GLSL } from '../js/clear-ground.js';
import { CLOUD_NEAR, cloudNearShare, CLOUD_NEAR_GLSL } from '../js/cloud-near.js';
import { groundAt, buildGround, GROUND, VIS } from '../js/vis-cloud.js';
import { gridAt } from '../js/ir-brightness.js';
import { planRegionalDetail, visibleScale, REGIONAL_DETAIL } from '../js/cloud-mosaic-core.js';
import { GIBS_LAYERS } from '../js/earth-detail-inset.js';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A scalar GLSL function as JavaScript (typed declarations, smoothstep / max only). */
const glsl = (src, name, args) => {
    const body = src.match(new RegExp(`float ${name}\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n\\}`))[1]
        .replace(/\bfloat (\w+)\s*=/g, 'const $1 =').replace(/\bsmoothstep\(/g, 'S(').replace(/\bmax\(/g, 'Math.max(');
    return new Function('S', ...args, body).bind(null, smooth);
};

console.log('earth-close-up');

check("periods are NASA's: every 8 days from 1 January, only finished ones, across New Year", () => {
    // Published by GIBS on 2026-12-29: … 2026-12-03, 2026-12-11 (its own list of dates).
    const p = periodStarts(Date.parse('2026-12-29T12:00:00Z'));
    assert.deepEqual(p.slice(0, 4), ['2026-12-19', '2026-12-11', '2026-12-03', '2026-11-25']);
    assert.equal(p.length, CLEAR.tryPeriods);
    const j = periodStarts(Date.parse('2027-01-05T00:00:00Z'));
    assert.deepEqual(j.slice(0, 2), ['2026-12-27', '2026-12-19'], 'the short last period of a year ends with the year');
    for (const s of j) assert.equal((Date.parse(s) - Date.UTC(+s.slice(0, 4), 0, 1)) / 86_400_000 % 8, 0);
    assert.match(describePeriods(['2026-12-11', '2026-12-03']), /2 NASA 8-day pictures, 3 Dec to 18 Dec 2026/);
});

check('the clearest look: cloud and shadow are left out, lasting snow stays', () => {
    const px = (...c) => Uint8ClampedArray.from([...c, 255]);
    const pick = (...l) => [...clearest(l.map((c) => px(...c))).data];
    const forest = [40, 45, 25], cloud = [230, 232, 235], shade = [6, 8, 10], snow = [225, 228, 232];
    assert.deepEqual(pick(cloud, forest, [44, 48, 27], [42, 47, 26]).slice(0, 3), [42, 47, 26]);
    assert.deepEqual(pick(cloud, cloud, forest, cloud).slice(0, 3), forest, 'one clear look among three cloudy');
    assert.deepEqual(pick(shade, forest, cloud, forest).slice(0, 3), forest, 'never the shadow…');
    assert.deepEqual(Math.min(...[shade, forest, cloud].map((c) => c[0] + c[1] + c[2])), 24, '…though it is the darkest (the control)');
    assert.deepEqual(pick(cloud, cloud, [3, 6, 15], cloud).slice(0, 3), [3, 6, 15], 'dark sea is not a shadow: no white specks along a coast');
    assert.deepEqual(pick(cloud, cloud, shade, cloud).slice(0, 3), cloud, 'a shadow is');
    assert.deepEqual(pick(snow, snow, snow, snow).slice(0, 3), snow);
    assert.equal(pick([0, 0, 0], [2, 1, 3])[3], 0, 'no data in any look: transparent, the base map shows');
    assert.equal(clearest([px(0, 0, 0), px(...forest)]).coverage, 1);
});

check('over water its open sea and leftover cloud are dropped, a silty plume stays', () => {
    const f = glsl(CLEAR_GROUND_GLSL.replace(/vec3 c, float water/, 'float cr, float cg, float water').replace(/c\.g/g, 'cg').replace(/c\.r/g, 'cr'), 'clearSeaShare', ['cr', 'cg', 'water']);
    assert.ok(f(0.005, 0.01, 1) > 0.99, 'navy');
    assert.ok(f(0.6, 0.6, 1) > 0.99, 'cloud');
    assert.ok(f(0.02, 0.16, 1) < 0.02, 'turquoise plume');
    assert.equal(f(0.6, 0.6, 0), 0, 'on land nothing is dropped');
});

check('the ground under the cloud is blended, not read in 20 km squares', () => {
    const g = { w: 360, h: 180, code: new Uint8Array(360 * 180).fill(40) };
    for (let y = 0; y < 180; y++) for (let x = 180; x < 360; x++) g.code[y * 360 + x] = 110;      // brighter ground east of 0°
    let most = 0, old = 0, a = null, b = null;
    for (let lon = -1.5; lon < 1.5; lon += 0.02) {
        const v = groundAt(g, 10.3, lon, 290), o = gridAt(g, 10.3, lon) / GROUND.scale;
        if (a !== null) { most = Math.max(most, Math.abs(v.albedo - a)); old = Math.max(old, Math.abs(o - b)); }
        a = v.albedo; b = o;
    }
    console.log(`      largest step in clear-ground albedo over 2 km: ${most.toFixed(4)}, cell by cell ${old.toFixed(4)}`);
    assert.ok(most < 0.01 && old > 0.25);
    g.code.fill(0);
    assert.deepEqual({ ...groundAt(g, 10, 20, 290) }, { sea: true, albedo: 0, trust: 1 });
    g.code.fill(GROUND.unknown);
    assert.equal(groundAt(g, 10, 20, NaN).trust, 0, 'nobody measured it and no temperature: not believed');
    assert.equal(groundAt(g, 10, 20, 290).albedo, VIS.assumedAlbedo);
});

{
    const { GROUND_ALBEDO: T } = await import('../js/ir-palette-data.js');
    const { colourTable, valueOf } = await import('../js/ir-brightness.js');
    const table = colourTable(T), w = 64, h = 32;
    const find = (want) => { for (let r = 0; r < 256; r += 1) for (let g = 0; g < 256; g += 1) for (let b = 0; b < 256; b += 5) { const v = valueOf(table, [r, g, b, 255], 0); if (v !== undefined && Math.abs(v - want) < 0.02) return [r, g, b, 255]; } return null; };
    const dull = find(0.12), bright = find(0.6);
    check('one odd cell in the albedo map does not become a dark square', () => {
        assert.ok(dull && bright);
        const alb = new Uint8ClampedArray(w * h * 4), water = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < w * h; i++) alb.set(i === 10 * w + 20 ? bright : dull, i * 4);
        const g = buildGround(alb, water, w, h), at = g.code[10 * w + 20], round = g.code[10 * w + 30];
        assert.ok(Math.abs(at - round) <= 2, `${at} against ${round}`);
        // A real bright place, two cells wide, stays.
        for (const i of [10 * w + 21, 11 * w + 20, 11 * w + 21, 10 * w + 22, 11 * w + 22]) alb.set(bright, i * 4);
        assert.ok(buildGround(alb, water, w, h).code[10 * w + 21] > 2 * round);
    });
}

check('the daylight window is twice as fine as the infrared one, within the texture it may use', () => {
    const near = planRegionalDetail({ centerLat: 30, centerLon: -90, spanLatDeg: 5, spanLonDeg: 9 });
    assert.equal(visibleScale(near), 2);
    const kmPerPx = (near.degPerPx * 111.195) / visibleScale(near);
    console.log(`      5° view: ${kmPerPx.toFixed(2)} km a pixel by day, infrared ${(near.degPerPx * 111.195).toFixed(2)}`);
    assert.ok(kmPerPx < 1.01);
    const wide = planRegionalDetail({ centerLat: 30, centerLon: -90, spanLatDeg: 25, spanLonDeg: 50 });
    assert.ok(wide.width * visibleScale(wide) <= REGIONAL_DETAIL.visibleMaxPx + 1);
    assert.ok(visibleScale(wide, 4096) > visibleScale(wide), 'a real graphics card gets more');
    assert.ok(visibleScale(wide) >= 1);
});

check('cloud thins only close to the camera and only over the ground', () => {
    const f = glsl(CLOUD_NEAR_GLSL.replace('highp float km', 'float km'), 'cloudNearShare', ['km', 'down', 'u_cloud_near']);
    let last = 0;
    for (let km = 0; km <= 200; km += 5) {
        const s = cloudNearShare(km);
        assert.ok(s >= last); last = s;
        for (const down of [0, 0.1, 1]) {
            assert.ok(Math.abs(f(km, down, 1) - cloudNearShare(km, down)) < 1e-9);
            assert.equal(f(km, down, 0), 1, 'switched off: whole cloud');
        }
    }
    assert.ok(Math.abs(cloudNearShare(10) - CLOUD_NEAR.least) < 1e-9);
    assert.equal(cloudNearShare(120), 1);
    assert.equal(cloudNearShare(10, 0), 1, 'toward the horizon, or from below, it is whole');
});

// cloud-volume.js imports three; its two rules are read from the source.
const vol = readFileSync(new URL('../js/cloud-volume.js', import.meta.url), 'utf8');
const src = vol.slice(vol.indexOf('export const ACCUM'), vol.indexOf('// FRAME ACCUMULATION WITH REPROJECTION'));
const { ACCUM, accumAlpha, accumFloor } = new Function(`${src.slice(0, src.lastIndexOf('}\n') + 2).replace(/export /g, '')}; return { ACCUM, accumAlpha, accumFloor };`)();
check('the running mean settles as a mean does, and lets go when the light changes', () => {
    assert.equal(accumFloor(0, 0), 1);
    assert.equal(accumFloor(3, 0), 0.25);
    assert.equal(accumFloor(500, 0), ACCUM.settled);
    assert.equal(accumFloor(500, 10), 1, 'a jump of the clock drops it');
    let mean = 0, old = 0;                       // the share of the first frame left after eight
    mean = 1; old = 1;
    for (let k = 1; k <= 8; k++) { mean *= 1 - accumFloor(k, 0); old *= 1 - accumAlpha(0); }
    console.log(`      share of the first frame left after eight more: ${mean.toFixed(2)}, before ${old.toFixed(2)}`);
    assert.ok(mean < 0.12 && old > 0.3);
});

check('the page draws the cloud-free ground, never today by default', () => {
    const page = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    assert.match(page, /!_groundDaily \? GIBS_LAYERS\.clearGround/);
    assert.equal(GIBS_LAYERS.clearGround.maxLevel, 7);
    assert.ok(!GIBS_LAYERS.clearGround.daily);
});
console.log(`earth-close-up: ${n} checks passed`);
