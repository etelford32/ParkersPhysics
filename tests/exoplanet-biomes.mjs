// tests/exoplanet-biomes.mjs — gates for js/exoplanet/biomes.js (a WHAT-IF).
//   node tests/exoplanet-biomes.mjs
// The what-if is held to the Miami model's own limits, to the class rules as a
// table, to its dependence on the habitat field (never thawed and moist ⇒
// nothing grows; no light ⇒ nothing grows), and to Earth-like worlds, whose
// land productivity is MEASURED against Earth's ~800 g m⁻² a year, never fitted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as BI from '../js/exoplanet/biomes.js';
import * as H from '../js/exoplanet/habitat.js';
import * as WX from '../js/exoplanet/weather.js';
import * as SE from '../js/exoplanet/seasons.js';
import * as M from '../js/exoplanet/model.js';
import * as GEO from '../js/exoplanet/geology.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const rad = d => d * Math.PI / 180;

ok('the Miami model: the smaller of a warmth curve and a water curve, each saturating at 3000 g m⁻² a year', () => {
    near(BI.miamiNpp(200, 1e6).npp, BI.BIO.nppMax, 1e-6, 'both saturate');
    near(BI.miamiNpp(15, 0).npp, 0, 1e-12, 'no rain, no growth');
    const a = BI.miamiNpp(15, 1000);
    near(a.byT, 3000 / (1 + Math.exp(1.315 - 0.119 * 15)), 1e-9, 'warmth curve'); near(a.byP, 3000 * (1 - Math.exp(-0.664)), 1e-9, 'water curve');
    assert.equal(a.npp, Math.min(a.byT, a.byP)); assert.equal(a.limit, 'water');
    assert.equal(BI.miamiNpp(-10, 3000).limit, 'warmth');
    for (let t = -30; t < 40; t += 5) assert.ok(BI.miamiNpp(t + 5, 1e5).npp > BI.miamiNpp(t, 1e5).npp, 'warmer grows more when wet');
    for (let p = 0; p < 3000; p += 300) assert.ok(BI.miamiNpp(40, p + 300).npp > BI.miamiNpp(40, p).npp, 'wetter grows more when warm');
    console.log(`    MEASURE miami_15C_1000mm ${a.npp.toFixed(0)}`);
});

ok('the class rules, as a table: Köppen’s lines on the warmest and coldest month, then aridity; habitat’s verdict wins where nothing is ever open', () => {
    const k = o => BI.BIOMES[BI.biomeClass({ aridity: 1, open: true, ...o })].key;
    assert.equal(k({ warmC: -5, coldC: -40 }), 'frost'); assert.equal(k({ warmC: 6, coldC: -30 }), 'tundra');
    assert.equal(k({ warmC: 25, coldC: 5, aridity: 0.1 }), 'desert'); assert.equal(k({ warmC: 25, coldC: 5, aridity: 0.3 }), 'grass');
    assert.equal(k({ warmC: 28, coldC: 22, aridity: 0.55 }), 'savanna'); assert.equal(k({ warmC: 28, coldC: 22, aridity: 1.5 }), 'tropical');
    assert.equal(k({ warmC: 22, coldC: 2, aridity: 0.55 }), 'woodland'); assert.equal(k({ warmC: 22, coldC: 2, aridity: 1.2 }), 'temperate');
    assert.equal(k({ warmC: 16, coldC: -20, aridity: 1.2 }), 'boreal'); assert.equal(k({ warmC: 60, coldC: 40 }), 'toohot');
    assert.equal(k({ warmC: 20, coldC: 10, open: false, limit: 2 }), 'desert'); assert.equal(k({ warmC: 20, coldC: 10, open: false, limit: 1 }), 'frost');
    assert.equal(k({ warmC: 20, coldC: 10, open: false, limit: 4 }), 'barren'); assert.equal(k({ warmC: 20, coldC: 10, dark: true }), 'dark');
    assert.equal(BI.BIO.whatIf, true); assert.equal(BI.BIO.verified, false);
});

// ── a planted world ──
function plantGeo({ width = 120, height = 60, land }) {
    const grid = GEO.makeGrid(width, height), nn = width * height, ocean = new Uint8Array(nn), surf = new Float64Array(nn);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) { const k = j * width + i; if (land(grid.lat[j] * 180 / Math.PI, grid.lon[i] * 180 / Math.PI)) surf[k] = 0.2; else { ocean[k] = 1; surf[k] = -3; } }
    return { width, height, grid, ocean, surf };
}
const E = WX.EARTH_WX, base = { S: 1, albedo: 0.3, pressureBar: 1, mu: 29, boilK: 373.15 };
ok('growth needs the habitat’s window and the star’s light: frozen and dry land grow nothing, light scales it and is never counted above Earth’s (controls)', () => {
    const geo = plantGeo({ land: (la, lo) => Math.abs(lo) < 90 });
    const tempAt = lat => 300 - 60 * Math.sin(lat) ** 2;
    const wx = WX.weatherField({ geo, tempAt, circ: WX.circulation({ ...E }), S: 1, albedo: 0.3, pressureBar: 1, mu: 29, water: true, boilK: 373.15 });
    const hab = H.habitatField({ geo, tempAt, wx, ...base });
    const f = BI.biomeField({ geo, tempAt, wx, hab });
    let grown = 0;
    for (let k = 0; k < f.npp.length; k++) {
        if (geo.ocean[k]) { assert.equal(f.klass[k], 0); assert.equal(f.npp[k], 0); continue; }
        if (hab.share[k] === 0) assert.equal(f.npp[k], 0, 'never thawed and moist ⇒ nothing grows'); else grown++;
    }
    assert.ok(grown > 100);
    const at = (la, lo) => BI.biomeAt(f, rad(la), rad(lo));
    assert.equal(at(85, 0).biome.key, 'frost'); assert.equal(at(3, 84).biome.key, 'tropical'); assert.equal(at(3, 150).biome.key, 'sea'); assert.equal(at(3, 0).biome.key, 'desert', 'the far interior is dry');
    assert.ok(at(3, 84).npp > 1500, `equatorial growth ${at(3, 84).npp}`);
    // light: half the photons, half the growth; twice the photons, no more than Earth's
    const half = BI.biomeField({ geo, tempAt, wx, hab, lightVsEarth: 0.5 }), twice = BI.biomeField({ geo, tempAt, wx, hab, lightVsEarth: 2 });
    near(half.stats.landNpp / f.stats.landNpp, 0.5, 1e-6, 'linear in the light'); near(twice.stats.landNpp, f.stats.landNpp, 1e-9, 'capped at Earth’s');
    assert.equal(BI.biomeField({ geo, tempAt, wx, hab, lightVsEarth: 0 }).stats.landNpp, 0);
    near(f.stats.landShareBy.reduce((a, b) => a + b, 0), 1, 1e-9, 'the classes cover the land');
    // no water: barren everywhere, nothing grows
    const dry = H.habitatField({ geo, tempAt, wx: { active: true, wet: false }, ...base });
    const fd = BI.biomeField({ geo, tempAt, wx: { active: true, wet: false }, hab: dry });
    assert.equal(fd.stats.landNpp, 0); near(fd.stats.landShareBy[BI.BIOMES.findIndex(b => b.key === 'barren')], 1, 1e-9, 'all barren');
});

ok('a locked planet: nothing is given to the ground the star never rises over', () => {
    const geo = plantGeo({ land: () => true });
    const tempAt = (lat, lon) => 240 + 60 * Math.max(Math.cos(lat) * Math.cos(lon), 0);
    const wx = { active: true, wet: true, rain: new Float32Array(geo.width * geo.height).fill(1), rainS1: new Float32Array(geo.width * geo.height), rainC2: new Float32Array(geo.width * geo.height), aridity: new Float32Array(geo.width * geo.height).fill(1) };
    const hab = H.habitatField({ geo, tempAt: () => 290, wx, ...base, locked: true });
    const f = BI.biomeField({ geo, tempAt: () => 290, wx, hab });
    for (let k = 0; k < f.npp.length; k++) if (hab.dark[k]) { assert.equal(BI.BIOMES[f.klass[k]].key, 'dark'); assert.equal(f.npp[k], 0); }
    near(f.stats.landShareBy[BI.BIOMES.findIndex(b => b.key === 'dark')], 0.5, 0.03, 'half the land is dark');
    assert.ok(f.stats.landNpp > 0);
});

const earth = M.assessPlanet({ name: 'Earth', aAU: 1, periodDays: 365.256, massME: 1, radiusRE: 1, e: 0 }, { teffK: 5772, massSun: 1, radiusSun: 1, ageGyr: 4.57 }, { atmosphere: 'earth', water: 'seas', obliquityDeg: 23.44, locked: false });
let last = null;
ok('Earth-like worlds (three seeds), nothing fitted: land grows 600–900 g m⁻² a year against Earth’s ~800, with deserts, forests, tundra and frost all present', () => {
    const circ = WX.circulation({ ...E, meanK: earth.climate.meanK }), rows = [];
    for (const seed of [1, 2, 3]) {
        const geo = GEO.finishGeology(GEO.buildTectonics({ seed, gravity: 9.80665, radiusEarth: 1, regime: 'mobile' }), { gelM: GEO.EARTH_GEL_M, erosionSteps: 0 });
        const lapse = GEO.lapseRate({ gravity: 9.80665, pressureBar: 1.013, mu: 29, water: true });
        const tempAt = GEO.lapseAdjust(earth.climate.tempAt, geo, lapse.kPerKm), e = earth.climate.ebm, a = earth.atmosphere;
        const year = SE.seasonalField({ geo, tempAt, S: 1, tau: a.tau, openAlbedo: e.openAlbedo, water: true, D: e.D, pressureBar: 1.013, gravity: 9.80665, mu: 29, periodDays: 365.256, radiusKm: 6371, obliquityDeg: 23.44 });
        const wx = WX.weatherField({ geo, tempAt, circ, S: 1, albedo: earth.climate.effectiveAlbedo, pressureBar: 1.013, mu: 29, water: true, boilK: earth.climate.boilK, obliquityDeg: 23.44, seasons: year });
        const hab = H.habitatField({ geo, tempAt, wx, seasons: year, S: 1, albedo: earth.climate.effectiveAlbedo, pressureBar: 1.013, mu: 29, boilK: earth.climate.boilK, obliquityDeg: 23.44 });
        const f = BI.biomeField({ geo, tempAt, wx, hab, seasons: year });
        const s = f.stats, sh = key => s.landShareBy[BI.BIOMES.findIndex(b => b.key === key)];
        assert.ok(s.landNpp > 600 && s.landNpp < 900, `land growth ${s.landNpp} (Earth ~${BI.BIO.earthLandNpp})`);
        assert.ok(sh('desert') > 0.08 && sh('desert') < 0.35, `desert ${sh('desert')}`);
        assert.ok(sh('tropical') > 0.02 && sh('boreal') + sh('temperate') > 0.1 && sh('tundra') + sh('frost') > 0.04, 'forests and cold lands present');
        assert.equal(sh('toohot') + sh('barren') + sh('dark'), 0);
        rows.push(s); last = f;
    }
    console.log(`    MEASURE earth_land_npp ${rows.map(s => s.landNpp.toFixed(0)).join(' ')}  growing_share ${rows.map(s => s.growingShare.toFixed(2)).join(' ')}`);
});

ok('display: the foliage darkens toward black under cooler stars; cover rises with growth and never hides the ground entirely; the texture carries cover and class', () => {
    const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    assert.ok(lum(BI.foliageColour(2600)) < lum(BI.foliageColour(3600)) && lum(BI.foliageColour(3600)) < lum(BI.foliageColour(4600)) && lum(BI.foliageColour(4600)) < lum(BI.foliageColour(5772)));
    const sun = BI.foliageColour(5772); assert.ok(sun[1] > sun[0] && sun[1] > sun[2], 'green under the Sun');
    assert.deepEqual(BI.foliageColour(1000), BI.foliageColour(2600)); assert.deepEqual(BI.foliageColour(null), BI.foliageColour(5772));
    assert.equal(BI.coverOf(0), 0); assert.ok(BI.coverOf(3000) < BI.COVER.max + 1e-12 && BI.coverOf(3000) > 0.8 && BI.coverOf(800) > BI.coverOf(300));
    const tx = BI.biomeTexture(last);
    for (let k = 0; k < last.npp.length; k += 37) { assert.equal(tx.data[4 * k + 1], last.klass[k]); assert.equal(tx.data[4 * k], Math.round(BI.coverOf(last.npp[k]) * 255)); }
});

ok('it stays a what-if: off unless the reader asks, badged what-if, never in the history frames, and the habitat kernel does not import it', () => {
    const page = fs.readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8');
    assert.ok(/const LIFE = \{ on: _q0\.get\('life'\) === '1'/.test(page), 'off unless ?life=1');
    assert.ok(/if \(!LIFE\.on \|\|/.test(page), 'not computed while off');
    assert.ok(page.includes('data-kind="whatif">what-if</span>') && !/miamiNpp\(|biomeClass\(/.test(page), 'the page asks the kernel and badges it');
    const html = fs.readFileSync(new URL('../exoplanet.html', import.meta.url), 'utf8');
    assert.ok(/id="xp-biome-panel" hidden/.test(html) && /<input id="xp-life" type="checkbox">/.test(html), 'the panel ships hidden and the box unticked');
    assert.ok(html.includes('not evidence of life'));
    for (const f of ['habitat.js', 'history.js', 'history-frame.js', 'designer.js']) assert.ok(!fs.readFileSync(new URL(`../js/exoplanet/${f}`, import.meta.url), 'utf8').includes('biomes.js'), `${f} does not import the what-if`);
    const stage = fs.readFileSync(new URL('../js/exoplanet/stage.js', import.meta.url), 'utf8');
    assert.ok(stage.includes('uVegOn: { value: 0 }'), 'the stage draws no foliage by default');
});

console.log(`\nexoplanet-biomes: ${n} checks passed`);
