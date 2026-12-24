// tests/exoplanet-weather.mjs — gates for js/exoplanet/weather.js.
//   node tests/exoplanet-weather.mjs
// The weather kernel is held to identities (its own calibration re-derived,
// the Held–Hou scaling, water conserved exactly, the saturation law's inverse
// in model.js, Budyko's limits), to planted worlds with a control each (a dry
// interior needs the wind's march; a rain shadow needs the mountain), and to
// what it gives for Earth, which is MEASURED and pinned, never fitted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as WX from '../js/exoplanet/weather.js';
import * as M from '../js/exoplanet/model.js';
import * as GEO from '../js/exoplanet/geology.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const rad = d => d * Math.PI / 180;
const E = WX.EARTH_WX;
const earthCirc = (o = {}) => WX.circulation({ ...E, ...o });

ok('the two Earth-solved factors are what the bake says, and Earth’s tropical cell ends at 30°', () => {
    const c = WX.solveCalibration();
    near(c.tropopauseScaleHeights, WX.WX_CALIBRATION.tropopauseScaleHeights, 2e-4, 'tropopause in scale heights');
    near(c.eddyShare, WX.WX_CALIBRATION.eddyShare, 2e-4, 'eddy share');
    const e = earthCirc();
    near(e.hadleyDeg, WX.WX.hadleyEarthDeg, 0.05, 'Hadley edge');
    near(e.eddyMs, WX.WX.eddyEarthMs, 0.05, 'eddy wind');
    assert.ok(e.tropopauseKm > 12 && e.tropopauseKm < 25, `tropopause ${e.tropopauseKm} km`);
});

ok('Earth’s three cells per hemisphere come out unasked; trades, westerlies, polar easterlies in that order', () => {
    const e = earthCirc();
    assert.equal(e.regime, 'banded');
    assert.equal(e.cellsPerHemisphere, E.cellsPerHemisphere);
    assert.deepEqual(e.belts.map(b => b.kind), ['hadley', 'westerly', 'easterly']);
    console.log(`    MEASURE earth_cells ${e.cellsPerHemisphere}  belts ${e.belts.map(b => `${b.fromDeg.toFixed(0)}–${b.toDeg.toFixed(0)}°`).join(' ')}  Rhines width ${e.rhinesDeg.toFixed(1)}°`);
});

ok('Held–Hou: the tropical cell widens as 1/spin; slow planets have one cell, fast ones many belts (the spin is the control)', () => {
    const h = hrs => earthCirc({ rotationHours: hrs });
    near(h(12).hadleyDeg / h(24).hadleyDeg, 0.5, 1e-9, 'half the day, half the cell');
    near(h(6).hadleyDeg / h(12).hadleyDeg, 0.5, 1e-9, 'again');
    assert.equal(h(240).regime, 'single'); assert.equal(h(5832).regime, 'single');
    assert.ok(h(6).nBelts > h(12).nBelts && h(12).nBelts > h(24).nBelts, `belts ${h(6).nBelts} > ${h(12).nBelts} > ${h(24).nBelts}`);
    // gravity and temperature enter only through g·H ∝ T/μ: a lighter, hotter air widens the cell
    assert.ok(earthCirc({ meanK: 400 }).hadleyDeg > earthCirc().hadleyDeg);
    assert.ok(earthCirc({ mu: 44 }).hadleyDeg < earthCirc().hadleyDeg);
    assert.equal(WX.circulation({ ...E, pressureBar: 1e-5 }).regime, 'none');
    const lk = WX.circulation({ ...E, rotationHours: 6.1 * 24, locked: true });
    assert.equal(lk.regime, 'locked'); assert.ok(lk.deformRatio > 0.5 && lk.deformRatio < 3);
});

ok('rising and sinking air: up on the equator, down at the cell’s edge, alternating beyond; the rain belt moves with the shift', () => {
    const e = earthCirc();
    near(WX.ascentAt(e, 0).w, 1, 1e-12, 'equator'); near(WX.ascentAt(e, e.hadley).w, -1, 1e-9, 'cell edge');
    near(WX.ascentAt(e, e.hadley + e.belt).w, 1, 1e-9, 'polar front'); near(WX.ascentAt(e, Math.PI / 2).w, -1, 1e-9, 'pole');
    for (let d = -89; d <= 89; d += 0.5) near(WX.ascentAt(e, rad(d)).w, WX.ascentAt(e, rad(d + 0.01)).w, 0.02, `continuous at ${d}`);
    for (const d of [10, 40, 70]) near(WX.ascentAt(e, rad(d)).w, WX.ascentAt(e, rad(-d)).w, 1e-12, 'symmetric');
    near(WX.ascentAt(e, rad(8), rad(8)).w, 1, 1e-12, 'shifted belt');
    const one = earthCirc({ rotationHours: 2000 });
    near(WX.ascentAt(one, 0).w, 1, 1e-12, 'single cell: up at the equator'); near(WX.ascentAt(one, Math.PI / 2).w, -1, 1e-9, '… down at the pole');
});

ok('the wind’s direction is derived: trades from the east toward the equator in BOTH hemispheres, westerlies beyond; no spin, no turning', () => {
    const e = earthCirc();
    for (const sg of [1, -1]) {
        const tr = WX.surfaceWind(e, rad(sg * 15)), we = WX.surfaceWind(e, rad(sg * 45)), po = WX.surfaceWind(e, rad(sg * 75));
        assert.ok(tr.u < -0.3 && sg * tr.v < 0, `trades ${sg}: ${JSON.stringify(tr)}`);
        assert.ok(we.u > 0.3 && sg * we.v > 0, `westerlies ${sg}`);
        assert.ok(po.u < -0.3 && sg * po.v < 0, `polar easterlies ${sg}`);
        near(Math.hypot(tr.u, tr.v), tr.speed, 1e-12, 'its length is the pattern’s speed');
    }
    near(WX.surfaceWind(e, 0).speed, 0, 1e-12, 'doldrums'); near(WX.surfaceWind(e, e.hadley).speed, 0, 1e-9, 'horse latitudes');
    const still = earthCirc({ rotationHours: 2e5 });
    assert.ok(Math.abs(WX.surfaceWind(still, rad(30)).u) < 0.02, 'a planet that barely turns does not deflect its winds');
    assert.equal(WX.compass(1, 0), 'E'); assert.equal(WX.compass(0, -1), 'S'); assert.equal(WX.compass(-1, 1), 'NW'); assert.equal(WX.compass(0, 0), 'calm');
});

ok('the saturation curve is model.js’s own boiling law run backwards; evaporation’s share rises with warmth and falls with pressure', () => {
    for (const p of [0.02, 0.3, 1.01325, 5, 40]) near(WX.saturationPa(M.boilingPointK(p)) / (p * 1e5), 1, 1e-9, `e_s(T_boil(${p} bar))`);
    const s288 = WX.evaporativeShare(288, 1.01325, 28.97);
    assert.ok(s288 > 0.6 && s288 < 0.95, `Earth ${s288}`);
    assert.ok(WX.evaporativeShare(260, 1, 29) < WX.evaporativeShare(288, 1, 29) && WX.evaporativeShare(288, 1, 29) < WX.evaporativeShare(310, 1, 29));
    assert.ok(WX.evaporativeShare(288, 10, 29) < WX.evaporativeShare(288, 1, 29));
    assert.ok(WX.evaporativeShare(350, 0.05, 29) <= 1);
    near(WX.potentialEvaporation(288, 2 * 168, 1.01325, 28.97) / WX.potentialEvaporation(288, 168, 1.01325, 28.97), 2, 1e-12, 'linear in sunlight');
    console.log(`    MEASURE evaporative_share_288K ${s288.toFixed(3)}  potential evaporation under 240 W/m² ${WX.potentialEvaporation(288, 240, 1.01325, 28.97).toFixed(2)} m/yr`);
});

ok('Budyko: no energy ⇒ nothing evaporates, endless energy ⇒ everything does, never more than the rain or the energy', () => {
    assert.equal(WX.budyko(0), 0); near(WX.budyko(1e9), 1, 1e-9, 'arid limit');
    let prev = 0;
    for (let i = -40; i <= 40; i++) { const phi = 10 ** (i / 10), b = WX.budyko(phi); assert.ok(b >= prev - 1e-12 && b <= 1 && b <= phi + 1e-12, `φ ${phi}: ${b}`); prev = b; }
    near(WX.budyko(1e-3) / 1e-3, 1, 1e-3, 'energy-limited: E → potential evaporation');
});

// ── planted worlds ──
function plantGeo({ width = 180, height = 90, land, heightKm = () => 0.2 }) {
    const grid = GEO.makeGrid(width, height), nn = width * height;
    const ocean = new Uint8Array(nn), surf = new Float64Array(nn);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i, la = grid.lat[j] * 180 / Math.PI, lo = grid.lon[i] * 180 / Math.PI;
        if (land(la, lo)) surf[k] = heightKm(la, lo); else { ocean[k] = 1; surf[k] = -3; }
    }
    return { width, height, grid, ocean, surf };
}
const earthClimate = (lat) => 300 - 45 * Math.sin(lat) ** 2;
const field = (geo, o = {}) => WX.weatherField({ geo, tempAt: earthClimate, circ: earthCirc(), S: 1, albedo: 0.3, pressureBar: 1.01325, mu: 28.97, water: true, boilK: 373.15, obliquityDeg: 0, ...o });
const at = (f, la, lo) => WX.weatherAt(f, rad(la), rad(lo));

ok('water is conserved exactly: the rain that falls is the water that evaporated (aqua planet, a continent, a tilted year)', () => {
    const cases = [plantGeo({ land: () => false }), plantGeo({ land: (la, lo) => Math.abs(la) < 50 && Math.abs(lo) < 60 })];
    for (const g of cases) for (const ob of [0, 23.44]) {
        const f = field(g, { obliquityDeg: ob, circ: earthCirc({ obliquityDeg: ob }) });
        near(f.stats.meanRainMPerYr / f.stats.evaporationMPerYr, 1, 1e-9, `rain = evaporation (tilt ${ob})`);
        assert.ok(f.stats.meanRainMPerYr > 0.3 && f.stats.meanRainMPerYr < 2);
    }
    const dry = field(plantGeo({ land: () => true }));
    assert.equal(dry.stats.meanRainMPerYr, 0, 'no open water, no rain');
});

ok('far from the sea it is dry: rain falls off downwind across a flat continent (no march upwind is the control)', () => {
    // a flat continent in the westerlies, the wind arriving from the west
    const g = plantGeo({ land: (la, lo) => la > 8 && la < 72 && lo > -70 && lo < 70 });
    const f = field(g), flat = field(g, { advect: false });
    const west = at(f, 46, -60).rainMPerYr, mid = at(f, 46, 0).rainMPerYr, east = at(f, 46, 58).rainMPerYr;
    assert.ok(west > 1.4 * mid && mid > 1.15 * east, `west ${west} > middle ${mid} > east ${east}`);
    near(at(flat, 46, -60).rainMPerYr / at(flat, 46, 58).rainMPerYr, 1, 0.05, 'control: without the march the continent is evenly wet');
    assert.equal(at(f, 46, -60).windFrom.includes('W'), true, 'the wind there comes from the west');
    console.log(`    MEASURE continentality  west coast ${(west * 1000).toFixed(0)} mm · middle ${(mid * 1000).toFixed(0)} mm · far side ${(east * 1000).toFixed(0)} mm (flat control ${(at(flat, 46, 0).rainMPerYr * 1000).toFixed(0)} mm)`);
});

ok('a mountain range is wet to windward and casts a rain shadow (the same land without the range is the control)', () => {
    const land = (la, lo) => la > 8 && la < 72 && lo > -70 && lo < 70;
    const ridge = (la, lo) => 0.2 + 3.5 * Math.exp(-(((lo + 30) / 4) ** 2));
    const g = plantGeo({ land, heightKm: ridge }), plain = plantGeo({ land });
    const f = field(g), f0 = field(plain), noOro = field(g, { orography: false });
    const wind = at(f, 46, -36).rainMPerYr, lee = at(f, 46, -20).rainMPerYr;
    const wind0 = at(f0, 46, -36).rainMPerYr, lee0 = at(f0, 46, -20).rainMPerYr;
    assert.ok(wind > 1.5 * wind0, `windward ${wind} vs no range ${wind0}`);
    assert.ok(lee < 0.6 * lee0, `lee ${lee} vs no range ${lee0}`);
    near(at(noOro, 46, -20).rainMPerYr / at(field(plain, { orography: false }), 46, -20).rainMPerYr, 1, 1e-9, 'control: with orography off the range changes nothing');
    console.log(`    MEASURE rain_shadow  windward ${(wind * 1000).toFixed(0)} mm (plain ${(wind0 * 1000).toFixed(0)}) · lee ${(lee * 1000).toFixed(0)} mm (plain ${(lee0 * 1000).toFixed(0)})`);
});

ok('the land’s classes follow temperature and aridity; no water, no air and a boiling surface are named as such', () => {
    const g = plantGeo({ land: (la, lo) => Math.abs(lo) < 80 });
    const f = field(g);
    const zone = (la, lo) => at(f, la, lo).zone.key;
    assert.equal(zone(0, 120), 'ocean');
    assert.ok(['humid', 'hotwet', 'subhumid'].includes(zone(2, 70)), `equatorial east coast under the trades: ${zone(2, 70)}`);
    assert.ok(['desert', 'semiarid'].includes(zone(28, -40)), `subtropical interior: ${zone(28, -40)}`);
    assert.ok(['icesheet', 'frozendesert'].includes(zone(85, 0)), `the pole: ${zone(85, 0)}`);
    const shares = f.stats.zoneArea.reduce((s, v) => s + v, 0);
    near(shares, 1, 1e-9, 'zone areas cover the sphere');
    const noWater = field(g, { water: false, boilK: null });
    assert.equal(noWater.stats.meanRainMPerYr, 0); assert.equal(at(noWater, 10, 0).zone.key, 'dryrock'); assert.equal(noWater.active, true, 'winds remain');
    const airless = WX.weatherField({ geo: g, tempAt: earthClimate, circ: WX.circulation({ ...E, pressureBar: 0 }) });
    assert.equal(airless.active, false);
    const hot = field(g, { tempAt: () => 450 });
    assert.equal(at(hot, 10, 0).zone.key, 'scorched');
    const cold = field(g, { tempAt: () => 230 });
    assert.ok(['icesheet', 'frozendesert'].includes(at(cold, 10, 0).zone.key)); assert.equal(at(cold, 0, 120).zone.key, 'seaice');
    assert.equal(cold.runoff.some(v => v > 0), false, 'frozen ground sheds no runoff');
});

ok('a locked planet: air converges on the substellar point, rain falls there and the night side is dry', () => {
    const g = plantGeo({ land: (la, lo) => la > 20 });
    const circ = WX.circulation({ ...E, rotationHours: 6 * 24, locked: true });
    const tempAt = (lat, lon) => 240 + 60 * Math.max(Math.cos(lat) * Math.cos(lon), 0);
    const f = WX.weatherField({ geo: g, tempAt, circ, S: 1, albedo: 0.3, pressureBar: 1, mu: 29, water: true, boilK: 373, locked: true });
    assert.ok(at(f, 0, 0).rainMPerYr > 5 * at(f, 0, 170).rainMPerYr, 'substellar wet, antistellar dry');
    for (const [la, lo] of [[30, 40], [-20, -60], [10, 120]]) {
        const w = WX.lockedFlow(rad(la), rad(lo));
        const toSub = [-Math.sin(rad(lo)), -Math.sin(rad(la)) * Math.cos(rad(lo))];
        assert.ok(w.u * toSub[0] + w.v * toSub[1] > 0.99 * Math.hypot(...toSub), 'the wind points at the substellar point');
    }
    near(f.stats.meanRainMPerYr / f.stats.evaporationMPerYr, 1, 1e-9, 'conserved');
    assert.equal(f.cyclone.some(v => v), false, 'cyclones are not assessed on a locked planet');
});

ok('tropical-cyclone waters need a warm sea AND enough spin: none on the equator, none on a slow rotator (control)', () => {
    const g = plantGeo({ land: () => false }), warm = lat => 303 - 45 * Math.sin(lat) ** 2;
    const f = field(g, { tempAt: warm });
    assert.equal(at(f, 15, 0).cyclone, true); assert.equal(at(f, 1, 0).cyclone, false, 'too close to the equator');
    assert.equal(at(f, 60, 0).cyclone, false, 'too cold');
    const slow = field(g, { tempAt: warm, circ: earthCirc({ rotationHours: 3000 }) });
    assert.equal(slow.cyclone.some(v => v), false);
});

// ── Earth-like worlds grown by the geology kernel (measured, pinned) ──
const earth = M.assessPlanet({ name: 'Earth', aAU: 1, periodDays: 365.256, massME: 1, radiusRE: 1, e: 0 }, { teffK: 5772, massSun: 1, radiusSun: 1, ageGyr: 4.57 }, { atmosphere: 'earth', water: 'seas', obliquityDeg: 23.44, locked: false });
ok('on Earth-like worlds (three seeds) with nothing fitted to rain: ~0.9 m a year, a wet equator, dry subtropics, wet storm belts', () => {
    const circ = WX.circulation({ ...E, meanK: earth.climate.meanK });
    const rows = [];
    for (const seed of [1, 2, 3]) {
        const geo = GEO.finishGeology(GEO.buildTectonics({ seed, gravity: 9.80665, radiusEarth: 1, regime: 'mobile' }), { gelM: GEO.EARTH_GEL_M, erosionSteps: 0 });
        const lapse = GEO.lapseRate({ gravity: 9.80665, pressureBar: 1.013, mu: 29, water: true });
        const f = WX.weatherField({ geo, tempAt: GEO.lapseAdjust(earth.climate.tempAt, geo, lapse.kPerKm), circ, S: earth.light.S, albedo: earth.climate.effectiveAlbedo, pressureBar: 1.01325, mu: 28.97, water: true, boilK: earth.climate.boilK, obliquityDeg: 23.44 });
        const s = f.stats, zm = WX.zonalMean(f, 'rain', 18), v = d => zm.find(p => Math.abs(p.latDeg - d) < 1).value;
        near(s.meanRainMPerYr / s.evaporationMPerYr, 1, 1e-9, 'conserved');
        assert.ok(s.meanRainMPerYr > 0.75 && s.meanRainMPerYr < 1.1, `global rain ${s.meanRainMPerYr} m/yr (Earth ~${E.meanRainMPerYr})`);
        assert.ok(s.latentWm2 > 50 && s.latentWm2 < 85, `latent heat ${s.latentWm2} W/m² (Earth ~${E.latentWm2})`);
        assert.ok(s.landRainMPerYr > 0.45 && s.landRainMPerYr < 1.0 && s.seaRainMPerYr > s.landRainMPerYr, `land ${s.landRainMPerYr} / sea ${s.seaRainMPerYr} m/yr`);
        assert.ok(s.landRunoffMPerYr > 0.08 && s.landRunoffMPerYr < 0.45, `land runoff ${s.landRunoffMPerYr}`);
        assert.ok(Math.max(v(5), v(-5)) > 1.8 * Math.min(v(25), v(-25)), 'equator wetter than the subtropics');
        assert.ok(v(55) > v(35) * 0.95 || v(-55) > v(-35) * 0.95, 'a second, mid-latitude rain belt');
        assert.ok(v(85) < 0.4 && v(-85) < 0.4, 'dry poles');
        assert.ok(s.desertShare > 0.02 && s.desertShare < 0.4 && s.cycloneSeaShare > 0.1 && s.cycloneSeaShare < 0.6);
        // textures and reads
        const tx = WX.weatherTextures(f), k = 40 * f.width + 100;
        assert.equal(tx.field.length, 4 * f.width * f.height); near(tx.field[4 * k], f.rain[k], 1e-6, 'R = rain'); assert.equal(tx.klass[4 * k], f.zone[k]);
        near((tx.klass[4 * k + 1] - 128) / 127, f.windU[k], 0.005, 'wind u'); near(WX.fieldAt(f, 'rain', geo.grid.lat[40], geo.grid.lon[100]), f.rain[k], 1e-6, 'fieldAt on a cell centre');
        rows.push(s);
    }
    const r = k => rows.map(s => (typeof s[k] === 'number' ? s[k] : 0).toFixed(k === 'latentWm2' ? 0 : 2)).join('/');
    console.log(`    MEASURE earthlike  rain ${r('meanRainMPerYr')} m/yr · land ${r('landRainMPerYr')} · runoff ${r('landRunoffMPerYr')} · latent ${r('latentWm2')} W/m² · desert share of land ${r('desertShare')} · cyclone seas ${r('cycloneSeaShare')}`);
    assert.equal(WX.runoffIndex(WX.WX.earthLandRunoffMPerYr), 1);
});

ok('the shader’s rain ramp and cloud cover are the kernel’s (transliterated back and run)', () => {
    const js = WX.WEATHER_GLSL
        .replace(/float (\w+)\(float (\w+)\)/g, 'function $1($2)').replace(/vec3 (\w+)\(float (\w+)\)/g, 'function $1($2)')
        .replace(/float rainAt\(vec4 wx, vec4 cs\)/, 'function rainAt(wx, cs)').replace(/wx\.r/g, 'wx[0]').replace(/wx\.g/g, 'wx[1]').replace(/wx\.b/g, 'wx[2]').replace(/cs\.y/g, 'cs[1]').replace(/cs\.z/g, 'cs[2]')
        .replace(/\b(float|vec3) (\w+) =/g, 'let $2 =').replace(/vec3\(/g, 'V3(');
    const lib = `const V3 = (a, b, c) => [a, b, c]; const clamp = (x, a, b) => Math.min(Math.max(x, a), b); const { log, exp, max } = Math;
      const mix = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * t) : a + (b - a) * t);`;
    const g = new Function(`${lib}\n${js}\nreturn { rainRampU, rainRamp, cloudCover, rainAt };`)();
    for (const p of [0, 0.01, 0.05, 0.2, 0.9, 2.5, 4, 9]) {
        near(g.rainRampU(p), WX.rainRampU(p), 1e-5, `rampU(${p})`);
        const a = g.rainRamp(g.rainRampU(p)), b = WX.rainRampColour(WX.rainRampU(p));
        for (let i = 0; i < 3; i++) near(a[i], b[i], 2e-4, `ramp colour ${p}`);
        near(g.cloudCover(p), WX.cloudCover(p), 1e-4, `cloud cover ${p}`);
    }
    near(g.rainAt([1, 0.5, 0.2, 0], [0, 1, 0.3, 0]), 1 + 0.5 + 0.06, 1e-12, 'rain through the year');
    assert.equal(g.rainAt([0.1, -0.5, 0, 0], [0, 1, 0, 0]), 0, 'never negative');
    // the ramp runs one hue, light (dry) to dark (wet)
    const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (let i = 1; i < WX.RAIN_RAMP.length; i++) assert.ok(lum(WX.RAIN_RAMP[i]) < lum(WX.RAIN_RAMP[i - 1]), 'darker with more rain');
    assert.ok(WX.cloudCover(0) >= 0 && WX.cloudCover(100) <= WX.CLOUD_DISPLAY.max + 1e-12);
});

ok('the page and the stage read this kernel and carry no copy of it; every coefficient is flagged unverified', () => {
    const stage = fs.readFileSync(new URL('../js/exoplanet/stage.js', import.meta.url), 'utf8');
    const page = fs.readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8');
    assert.equal((stage.match(/\$\{WEATHER_GLSL\}/g) || []).length, 2, 'the planet and the cloud shaders interpolate the kernel’s GLSL');
    assert.ok(!/float rainRampU|float cloudCover|vec3 rainRamp\(/.test(stage), 'no retyped ramp in the stage');
    for (const banned of ['budyko(', 'potentialEvaporation(', 'saturationPa(', 'ascentAt(', 'surfaceWind(', 'Math.tanh(1 /']) {
        assert.ok(!stage.includes(banned), `stage.js computes weather: ${banned}`);
        assert.ok(!page.includes(banned), `page.js computes weather: ${banned}`);
    }
    assert.match(page, /WX\.weatherField\(/); assert.match(page, /WX\.circulation\(/); assert.match(page, /WX\.runoffIndex\(/);
    assert.equal(WX.WX.verified, false); assert.equal(WX.EARTH_WX.verified, false);
    const plan = fs.readFileSync(new URL('../EXOPLANET_PLAN.md', import.meta.url), 'utf8');
    assert.match(plan, /\| 51 \|[^\n]*weather\.js[^\n]*\| false \|/, 'ledger row 51 names this kernel and says false');
});

console.log(`${n} checks passed`);
