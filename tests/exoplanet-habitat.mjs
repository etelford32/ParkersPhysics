// tests/exoplanet-habitat.mjs — gates for js/exoplanet/habitat.js.
//   node tests/exoplanet-habitat.mjs
// The habitat kernel assumes no life. It is held to identities (Planck's law
// integrates to σT⁴, the photon-per-joule bounds of a band, the soil bucket's
// steady state ≡ the no-storage rule), to planted worlds with a control each,
// and to what it gives for Earth-like worlds — MEASURED and pinned, never fitted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as H from '../js/exoplanet/habitat.js';
import * as WX from '../js/exoplanet/weather.js';
import * as SE from '../js/exoplanet/seasons.js';
import * as M from '../js/exoplanet/model.js';
import * as GEO from '../js/exoplanet/geology.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const rad = d => d * Math.PI / 180;
const E = WX.EARTH_WX;

ok('Planck’s law integrates to σT⁴; the visible share of a Sun-like black body is ~37 %; photons per joule sit between the band’s edges', () => {
    for (const T of [2500, 5772, 9000]) near(H.bandEnergyShare(T, 1e-8, 1e-3), 1, 1e-6, `whole spectrum at ${T} K`);
    const [a, b] = H.HAB.par, sun = H.lightBudget(H.HAB.sunTeffK, 1);
    assert.ok(sun.parShare > 0.35 && sun.parShare < 0.38, `PAR share ${sun.parShare}`);
    near(H.bandEnergyShare(5772, a, 550e-9) + H.bandEnergyShare(5772, 550e-9, b), sun.parShare, 1e-9, 'bands add');
    // E = hc/λ: a joule of 400 nm light is 3.34 µmol of photons, of 700 nm light 5.85
    const perJ = sun.parMicromol / (sun.parShare * M.S_EARTH), lo = a / (6.62607015e-34 * 2.99792458e8 * 6.02214076e23) * 1e6, hi = b / (6.62607015e-34 * 2.99792458e8 * 6.02214076e23) * 1e6;
    near(lo, 3.344, 0.002, 'µmol per J at 400 nm'); near(hi, 5.852, 0.002, 'µmol per J at 700 nm');
    assert.ok(perJ > lo && perJ < hi, `photons per joule ${perJ}`);
    near(H.photonFlux(5772, 2, a, b), 2 * sun.parMicromol, 1e-9, 'linear in the starlight');
    assert.equal(H.photonFlux(5772, 0, a, b), 0); assert.equal(H.lightBudget(null, 1), null);
    near(sun.parVsEarth, 1, 1e-12, 'the Sun against itself');
    console.log(`    MEASURE sun_par_micromol ${sun.parMicromol.toFixed(0)}  sun_par_share ${sun.parShare.toFixed(3)}`);
});

ok('a cooler star puts less of its light in the visible: at the SAME warmth a red dwarf gives a small share of Earth’s visible photons (warmth alone is the control)', () => {
    let prev = Infinity;
    for (const T of [7000, 5772, 4500, 3500, 2566]) { const s = H.lightBudget(T, 1); if (T < 5772) assert.ok(s.parVsEarth < prev, `monotone below the Sun at ${T}`); prev = T <= 5772 ? s.parVsEarth : Infinity; assert.ok(s.wideMicromol > s.parMicromol); }
    const m = H.lightBudget(2566, 1);
    assert.ok(m.parVsEarth > 0.05 && m.parVsEarth < 0.2, `TRAPPIST-1-like star, same starlight: ${m.parVsEarth} of Earth’s visible photons`);
    assert.ok(m.wideVsEarth > 2 * m.parVsEarth, 'the wider band recovers part of it');
    console.log(`    MEASURE red_dwarf_par_vs_earth ${m.parVsEarth.toFixed(3)}  wide ${m.wideVsEarth.toFixed(3)}`);
});

ok('the class of a place follows its window, its limit and whether it is sea', () => {
    const key = (s, l, sea) => H.HABITATS[H.habitatClass(s, l, sea)].key;
    assert.equal(key(1, 0, true), 'opensea'); assert.equal(key(0.6, 1, true), 'seasonalice'); assert.equal(key(0, 1, true), 'icesea');
    assert.equal(key(1, 0, false), 'yearround'); assert.equal(key(0.7, 2, false), 'long'); assert.equal(key(0.2, 1, false), 'short'); assert.equal(key(0.04, 1, false), 'brief');
    assert.equal(key(0, 1, false), 'frozen'); assert.equal(key(0, 2, false), 'dry'); assert.equal(key(0, 3, false), 'hot'); assert.equal(key(0, 4, false), 'nowater'); assert.equal(key(0, 3, true), 'hot');
});

// ── planted worlds ──
function plantGeo({ width = 120, height = 60, land }) {
    const grid = GEO.makeGrid(width, height), nn = width * height;
    const ocean = new Uint8Array(nn), surf = new Float64Array(nn);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i, la = grid.lat[j] * 180 / Math.PI, lo = grid.lon[i] * 180 / Math.PI;
        if (land(la, lo)) surf[k] = 0.2; else { ocean[k] = 1; surf[k] = -3; }
    }
    return { width, height, grid, ocean, surf };
}
const fakeWx = (geo, rain, s1 = () => 0) => {
    const nn = geo.width * geo.height, o = { active: true, wet: true, rain: new Float32Array(nn), rainS1: new Float32Array(nn), rainC2: new Float32Array(nn) };
    for (let j = 0; j < geo.height; j++) for (let i = 0; i < geo.width; i++) { o.rain[j * geo.width + i] = rain(geo.grid.lat[j], geo.grid.lon[i]); o.rainS1[j * geo.width + i] = s1(geo.grid.lat[j], geo.grid.lon[i]); }
    return o;
};
const fakeYear = (geo, amp = () => 0) => {
    const nn = geo.width * geo.height, o = { active: true, width: geo.width, height: geo.height, c1: new Float32Array(nn), s1: new Float32Array(nn), c2: new Float32Array(nn), s2: new Float32Array(nn) };
    for (let j = 0; j < geo.height; j++) for (let i = 0; i < geo.width; i++) o.s1[j * geo.width + i] = amp(geo.grid.lat[j], geo.grid.lon[i]);
    return o;
};
const base = { S: 1, albedo: 0.3, pressureBar: 1, mu: 29, boilK: 373.15 };
const at = (f, la, lo) => H.habitatAt(f, rad(la), rad(lo));

ok('a steady world (no year): every place’s window is all or nothing; frozen poles, dry belts, open tropics; without the moisture test the dry belt opens (control)', () => {
    const geo = plantGeo({ land: (la, lo) => Math.abs(lo) < 60 });
    const tempAt = lat => 300 - 60 * Math.sin(lat) ** 2;
    const wx = fakeWx(geo, lat => (Math.abs(lat) < rad(15) ? 2.5 : 0.05));
    const f = H.habitatField({ geo, tempAt, wx, ...base });
    assert.equal(f.steps, 1);
    for (const v of f.share) assert.ok(v === 0 || v === 1);
    assert.equal(at(f, 5, 0).klass.key, 'yearround'); assert.equal(at(f, 30, 0).klass.key, 'dry'); assert.equal(at(f, 30, 0).limit.key, 'dry');
    assert.equal(at(f, 80, 0).klass.key, 'frozen'); assert.equal(at(f, 5, 120).klass.key, 'opensea'); assert.equal(at(f, 80, 120).klass.key, 'icesea');
    const c = H.habitatField({ geo, tempAt, wx, ...base, moist: false });
    assert.equal(at(c, 30, 0).klass.key, 'yearround', 'control: temperature alone');
    near(f.stats.classArea.reduce((a, b) => a + b, 0), 1, 1e-9, 'classes cover the surface');
    near(f.stats.lostTo.cold + f.stats.lostTo.dry + f.stats.lostTo.hot + f.stats.lostTo.nowater, 1, 1e-12, 'lost time adds up');
    // a hot world
    const hot = H.habitatField({ geo, tempAt: () => 500, wx, ...base });
    assert.equal(at(hot, 5, 0).klass.key, 'hot'); assert.equal(hot.stats.landWindow, 0);
});

ok('no water, or no air to rain from: no window anywhere', () => {
    const geo = plantGeo({ land: () => true });
    for (const wx of [null, { active: false }, { active: true, wet: false }]) {
        const f = H.habitatField({ geo, tempAt: () => 290, wx, ...base });
        assert.equal(f.wet, false); assert.ok(f.klass.every(v => H.HABITATS[v].key === 'nowater')); near(f.stats.lostTo.nowater, 1, 1e-12, 'all lost to no water');
    }
});

ok('the soil bucket in a steady state IS the no-storage rule (identity), cell for cell', () => {
    const geo = plantGeo({ land: () => true });
    const tempAt = lat => 300 - 20 * Math.sin(lat) ** 2;
    const wx = fakeWx(geo, (lat, lon) => 0.02 + 1.5 * (0.5 + 0.5 * Math.cos(3 * lon)) * Math.cos(lat));
    const year = fakeYear(geo);                                        // a year with no swing
    const a = H.habitatField({ geo, tempAt, wx, seasons: year, ...base, obliquityDeg: 0 });
    const b = H.habitatField({ geo, tempAt, wx, seasons: year, ...base, obliquityDeg: 0, soil: false });
    assert.equal(a.steps, H.HAB.steps);
    let diff = 0, open = 0; for (let k = 0; k < a.share.length; k++) { if (a.share[k] !== b.share[k]) diff++; if (a.share[k] === 1) open++; }
    assert.equal(diff, 0, 'bucket ≡ instantaneous under steady forcing');
    assert.ok(open > 500 && open < a.share.length - 500, `both moist and dry cells exist (${open})`);
});

ok('storage matters when the rain has a season: the bucket carries a wet season into the dry one, and snow into the thaw (no storage is the control)', () => {
    const geo = plantGeo({ land: () => true });
    // rain only in the half-year sin λ > 0, warm all year
    const wx = fakeWx(geo, () => 0.8, () => 1.2);
    const year = fakeYear(geo);
    const o = { geo, tempAt: () => 295, wx, seasons: year, ...base };
    const a = H.habitatField(o), b = H.habitatField({ ...o, soil: false });
    assert.ok(a.stats.landWindow > b.stats.landWindow + 0.03, `bucket ${a.stats.landWindow} vs none ${b.stats.landWindow}`);
    assert.ok(a.stats.landWindow < 1, 'the bucket still dries out');
    // snow: rain all winter while frozen, then a rainless thaw
    const cold = fakeYear(geo, () => 25);                               // T = 262 + 25 sin λ: thawed while sin λ > 0.45
    const wxS = fakeWx(geo, () => 0.3, () => -0.7);                      // rain stops at sin λ = 0.43: none falls on thawed ground
    const p = { geo, tempAt: () => 262, wx: wxS, seasons: cold, ...base, S: 0.6 };
    const s1 = H.habitatField(p), s0 = H.habitatField({ ...p, soil: false });
    assert.ok(s1.stats.landWindow > 0.02, `meltwater wets the thaw: ${s1.stats.landWindow}`);
    assert.equal(s0.stats.landWindow, 0, 'control: no snow store, no moist thaw');
    console.log(`    MEASURE wet_season_window bucket ${a.stats.landWindow.toFixed(3)} none ${b.stats.landWindow.toFixed(3)}  snowmelt ${s1.stats.landWindow.toFixed(3)}`);
});

ok('a tidally locked planet: half of it never sees the star; the light averages to 1; the window is steady', () => {
    const geo = plantGeo({ land: (la, lo) => lo > 0 });
    const tempAt = (lat, lon) => 220 + 90 * Math.max(Math.cos(lat) * Math.cos(lon), 0);
    const circ = WX.circulation({ ...E, rotationHours: 6 * 24, locked: true });
    const wx = WX.weatherField({ geo, tempAt, circ, S: 1, albedo: 0.3, pressureBar: 1, mu: 29, water: true, boilK: 373, locked: true });
    const f = H.habitatField({ geo, tempAt, wx, ...base, locked: true, obliquityDeg: 23 });
    assert.equal(f.steps, 1);
    near(f.stats.darkShare, 0.5, 0.02, 'night side');
    let m = 0, A = 0; for (let j = 0; j < geo.height; j++) for (let i = 0; i < geo.width; i++) { m += f.light[j * geo.width + i] * geo.grid.area[j]; A += geo.grid.area[j]; }
    near(m / A, 1, 0.01, 'mean light');
    assert.equal(at(f, 0, 0).dark, false); assert.equal(at(f, 0, 170).dark, true);
    assert.equal(at(f, 0, 170).klass.key, 'frozen'); assert.equal(at(f, 0, -170).klass.key, 'icesea');
    assert.equal(at(f, 0, -10).klass.key, 'opensea');
});

// ── Earth-like worlds grown by the geology kernel (measured, pinned) ──
const earth = M.assessPlanet({ name: 'Earth', aAU: 1, periodDays: 365.256, massME: 1, radiusRE: 1, e: 0 }, { teffK: 5772, massSun: 1, radiusSun: 1, ageGyr: 4.57 }, { atmosphere: 'earth', water: 'seas', obliquityDeg: 23.44, locked: false });
let earthField = null, earthGeo = null;
ok('on Earth-like worlds (three seeds), nothing fitted: land is thawed and moist ~a third of the year, the tropics most, the sea ~90 % ice-free; cold and dryness share the blame', () => {
    const circ = WX.circulation({ ...E, meanK: earth.climate.meanK });
    const rows = [];
    for (const seed of [1, 2, 3]) {
        const geo = GEO.finishGeology(GEO.buildTectonics({ seed, gravity: 9.80665, radiusEarth: 1, regime: 'mobile' }), { gelM: GEO.EARTH_GEL_M, erosionSteps: 0 });
        const lapse = GEO.lapseRate({ gravity: 9.80665, pressureBar: 1.013, mu: 29, water: true });
        const tempAt = GEO.lapseAdjust(earth.climate.tempAt, geo, lapse.kPerKm), e = earth.climate.ebm, a = earth.atmosphere;
        const year = SE.seasonalField({ geo, tempAt, S: 1, tau: a.tau, openAlbedo: e.openAlbedo, water: true, D: e.D, pressureBar: 1.013, gravity: 9.80665, mu: 29, periodDays: 365.256, radiusKm: 6371, obliquityDeg: 23.44 });
        const wx = WX.weatherField({ geo, tempAt, circ, S: 1, albedo: earth.climate.effectiveAlbedo, pressureBar: 1.013, mu: 29, water: true, boilK: earth.climate.boilK, obliquityDeg: 23.44, seasons: year });
        const f = H.habitatField({ geo, tempAt, wx, seasons: year, S: 1, albedo: earth.climate.effectiveAlbedo, pressureBar: 1.013, mu: 29, boilK: earth.climate.boilK, obliquityDeg: 23.44 });
        const s = f.stats, band = d => s.profile.find(p => Math.abs(p.latDeg - d) < 2.6)?.share;
        assert.ok(s.landWindow > 0.2 && s.landWindow < 0.5, `land window ${s.landWindow}`);
        assert.ok(s.seaOpen > 0.8 && s.seaOpen < 0.97, `sea open ${s.seaOpen}`);
        assert.ok(s.lostTo.cold > 0.2 && s.lostTo.dry > 0.2 && s.lostTo.hot === 0, JSON.stringify(s.lostTo));
        const eq = Math.max(band(7.5) ?? 0, band(-7.5) ?? 0), sub = Math.min(band(27.5) ?? 1, band(-27.5) ?? 1);
        assert.ok(eq > 0.6 && eq > 2 * sub, `equator ${eq} against the subtropics ${sub}`);
        near(s.classArea.reduce((p, q) => p + q, 0), 1, 1e-9, 'classes cover the surface'); assert.equal(s.darkShare, 0);
        rows.push(s); earthField = f; earthGeo = geo;
    }
    console.log(`    MEASURE earth_land_window ${rows.map(s => s.landWindow.toFixed(3)).join(' ')}  sea_open ${rows.map(s => s.seaOpen.toFixed(3)).join(' ')}  lost_to_cold ${rows.map(s => s.lostTo.cold.toFixed(2)).join(' ')}`);
});

ok('the map’s colours: one hue light → dark for the window; the shader’s rule is the kernel’s, transliterated and run', () => {
    const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (let i = 1; i < H.WINDOW_RAMP.length; i++) assert.ok(lum(H.WINDOW_RAMP[i]) < lum(H.WINDOW_RAMP[i - 1]), 'ramp darkens');
    const mix = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * t) : a + (b - a) * t), clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const mul = (c, k) => c.map(v => v * k);
    const js = H.HABITAT_GLSL
        .replace(/vec3 (\w+)\(([^)]*)\) \{/g, (_, name, args) => `function ${name}(${args.replace(/float /g, '')}) {`)
        .replace(/vec3\(([^()]*)\)/g, '[$1]').replace(/\bfloat (\w+) =/g, 'let $1 =').replace(/\bvec3 (\w+) =/g, 'let $1 =').replace(/\bvec3 (\w+);/g, 'let $1;')
        .replace(/c \* ([0-9.]+)/g, 'mul(c, $1)');
    const glsl = new Function('mix', 'clamp', 'mul', `${js}; return habitatColour;`)(mix, clamp, mul);
    let worst = 0;
    for (const share of [0, 0.004, 0.1, 0.33, 0.5, 0.77, 1]) for (const lim of [0, 1, 2, 3, 4]) for (const sea of [false, true]) for (const dark of [false, true]) {
        const a = H.habitatColour(share, lim, sea, dark), b = glsl(share, lim, sea ? 1 : 0, share <= 0 ? 1 : 0, dark ? 1 : 0);
        for (let q = 0; q < 3; q++) worst = Math.max(worst, Math.abs(a[q] - b[q]));
    }
    assert.ok(worst < 2e-4, `shader vs kernel ${worst}`);
    // the texture: a real window never rounds to none; bytes are the fields
    const tx = H.habitatTexture(earthField, earthGeo);
    for (let k = 0; k < earthField.share.length; k++) {
        assert.equal(tx.data[4 * k] === 0, earthField.share[k] === 0); assert.equal(tx.data[4 * k + 1], earthField.limit[k]);
        assert.equal(tx.data[4 * k + 2], earthGeo.ocean[k] ? 255 : 0);
    }
});

ok('the kernel assumes no life, and the renderer holds no copy of its rule', () => {
    const src = fs.readFileSync(new URL('../js/exoplanet/habitat.js', import.meta.url), 'utf8');
    assert.equal(H.HAB.verified, false);
    const code = src.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n');
    assert.ok(!/vegetation|plant|forest|biome|organism/i.test(code), 'no biology in the kernel’s code');
    const stage = fs.readFileSync(new URL('../js/exoplanet/stage.js', import.meta.url), 'utf8');
    assert.ok(stage.includes('HABITAT_GLSL') && !/vec3 habitatColour\(/.test(stage) && !/vec3 windowRamp\(/.test(stage), 'stage.js interpolates the generated GLSL');
    const page = fs.readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8');
    assert.ok(page.includes('habitatField') && !/potentialEvaporation\(/.test(page), 'page.js asks the kernel');
});

console.log(`\nexoplanet-habitat: ${n} checks passed`);
