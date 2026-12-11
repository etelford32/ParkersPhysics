// tests/exoplanet-model.mjs — gates for the Exoplanet Simulator kernel,
// catalogue reader and renderer contract.
//   node tests/exoplanet-model.mjs
// Identities and calibrations, not remembered outputs: each check names what
// it pins and why a wrong kernel would fail it.

import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as M from '../js/exoplanet/model.js';
import { SOURCES as STEAM_SRC } from '../js/exoplanet/steam.js';
import { SOURCES as CARBON_SRC } from '../js/exoplanet/carbon.js';
import { SOURCES as STELLAR_SRC } from '../js/exoplanet/stellar.js';
import { SOURCES as FORMATION_SRC } from '../js/exoplanet/formation.js';
import { SOURCES as ORBIT_SRC } from '../js/exoplanet/orbit.js';
import { SOURCES as IMPACT_SRC } from '../js/exoplanet/impacts.js';
import { SOURCES as ACCRETION_SRC } from '../js/exoplanet/accretion.js';
import { SOURCES as MIGRATION_SRC } from '../js/exoplanet/migration.js';
import { DENSITY as GEO_DENSITY } from '../js/exoplanet/geology.js';
import { SOURCES as STAR_SRC } from '../js/exoplanet/star.js';
import { decodeCatalog, findPlanet, searchPlanets, modelInputs } from '../js/exoplanet/catalog.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const rel = (a, b, tol, msg) => assert.ok(Math.abs(a / b - 1) <= tol, `${msg}: ${a} vs ${b} (rel ${tol})`);

const cat = decodeCatalog(JSON.parse(fs.readFileSync(new URL('../data/exoplanets/catalog.json', import.meta.url), 'utf8')));
const assessByName = (name, opts = {}) => {
    const p = findPlanet(cat, name);
    assert.ok(p, `${name} in catalogue`);
    const { planet, star } = modelInputs(p);
    const known = M.KNOWN_ATMOSPHERES[p.name];
    const o = { ...opts };
    if (known && !o.atmosphere) { o.atmosphere = known.atmosphere; o.water = known.water; o.obliquityDeg = known.obliquityDeg; o.atmosphereKnown = true; }
    return M.assessPlanet(planet, star, o);
};

console.log('catalogue');
ok('featured planets all resolve, the bake is non-trivial, and units are declared', () => {
    assert.ok(cat.planets.length > 4000, `${cat.planets.length} planets`);
    assert.equal(cat.featured.length, 23);
    for (const f of cat.featured) assert.ok(f.planet, f.display);
    assert.equal(cat.source.units.massMJ, 'Jupiter masses');
    assert.match(cat.source.sha256, /^[0-9a-f]{64}$/);
});
ok("Earth round-trips to 1 M⊕ and 1 R⊕ to the bake's 6 significant figures (the unit ratios come from the catalogue's own Earth row)", () => {
    const { planet } = modelInputs(findPlanet(cat, 'Earth'));
    near(planet.massME, 1, 1e-6, 'mass');
    near(planet.radiusRE, 1, 1e-6, 'radius');
});
ok('an M sin i mass is carried as a minimum; a transit mass is not', () => {
    const minimum = cat.planets.find(p => p.massType === 'msini');
    assert.ok(minimum);
    assert.equal(modelInputs(minimum).planet.massIsMinimum, true);
    assert.equal(modelInputs(findPlanet(cat, 'TRAPPIST-1 e')).planet.massIsMinimum, false);
});
ok('search: an exact name beats a prefix; aliases resolve', () => {
    assert.equal(searchPlanets(cat, 'TRAPPIST-1 e')[0].name, 'TRAPPIST-1 e');
    assert.ok(findPlanet(cat, '55 Cnc e'), 'alias');
    assert.ok(findPlanet(cat, "Teegarden's Star b"), 'featured display name');
    assert.deepEqual(searchPlanets(cat, ''), []);
});

console.log('stars, orbits, light');
ok('luminosity is R² T⁴ (the Sun at the IAU nominal temperature is exactly 1)', () => {
    assert.equal(M.stellarLuminosity(M.T_SUN_K, 1), 1);
    rel(M.stellarLuminosity(2 * M.T_SUN_K, 0.5), 4, 1e-12, 'scaling');
});
ok("Kepler III: one sidereal year at 1 M☉ is 1 AU (the catalogue's tropical year is 2.6e-5 short), and a ↔ P round-trips", () => {
    near(M.semiMajorFromPeriod(M.YEAR_DAYS, 1), 1, 1e-14, 'sidereal year');
    near(M.semiMajorFromPeriod(365.2422, 1), 1, 3e-5, 'catalogue Earth');
    const P = M.periodFromSemiMajor(0.0293, 0.089);
    rel(M.semiMajorFromPeriod(P, 0.089), 0.0293, 1e-12, 'round trip');
});
ok('an orbit is the conic r = a(1 − e²)/(1 + e cos ν), periastron at phase 0', () => {
    const e = 0.4;
    near(M.orbitPosition(0, e).r, 1 - e, 1e-12, 'periastron');
    near(M.orbitPosition(0.5, e).r, 1 + e, 1e-12, 'apastron');
    for (const ph of [0.1, 0.33, 0.71]) {
        const o = M.orbitPosition(ph, e);
        const nu = Math.atan2(o.y, o.x + 0);   // position measured from the focus
        near(o.r, (1 - e * e) / (1 + e * Math.cos(nu)), 1e-9, `conic at ${ph}`);
        near(Math.hypot(o.x, o.y), o.r, 1e-12, 'r is the focal distance');
    }
});
ok('equilibrium temperature: Earth at A = 0.306 is 254 K; T ∝ S^¼ (1 − A)^¼', () => {
    near(M.equilibriumTemperature(1, 0.306), 254.0, 0.5, 'Earth');
    rel(M.equilibriumTemperature(16, 0.3) / M.equilibriumTemperature(1, 0.3), 2, 1e-12, 'S scaling');
});
ok('habitable zone for the Sun: runaway ≈ 0.98 AU, max greenhouse ≈ 1.69 AU; edges ordered at every Teff', () => {
    const hz = M.habitableZone(5780, 1);
    near(hz.au.runaway, 0.98, 0.01, 'runaway');
    near(hz.au.maxGreenhouse, 1.69, 0.01, 'max greenhouse');
    assert.equal(hz.extrapolated, false);
    for (let T = 2600; T <= 7200; T += 200) {
        const s = M.habitableZone(T, 1).seff;
        // The moist-greenhouse edge is not in the order: it sits within ~1 % of the
        // runaway edge and crosses it below ~4000 K in these fits (measured
        // 0.8835 vs 0.8816 at 3800 K). The page never uses it.
        assert.ok(s.recentVenus > s.runaway && s.runaway > s.maxGreenhouse && s.maxGreenhouse > s.earlyMars, `order at ${T}`);
    }
    assert.equal(M.habitableZone(2500, 1).extrapolated, true, 'TRAPPIST-1 is outside the fit and must say so');
});

console.log('mass, radius, bulk');
ok('the mass–radius relation is continuous at both breaks and its inverse round-trips', () => {
    for (const b of M.MR_BREAKS) rel(M.radiusFromMass(b * (1 - 1e-12)), M.radiusFromMass(b), 1e-9, `break ${b}`);
    for (const m of [0.3, 1, 1.9, 3, 17, 80]) rel(M.massFromRadius(M.radiusFromMass(m)), m, 1e-9, `inverse ${m}`);
    assert.equal(M.massFromRadius(12), null, 'above ~11.3 R⊕ the two upper branches overlap: no unique inverse');
    assert.equal(M.massFromRadius(15), null);
    assert.ok(M.massFromRadius(10) > 50, 'a 10 R⊕ planet inverts on the Neptunian branch');
});
ok('bulk class: Mercury iron-rich, Earth rocky, Neptune envelope, Jupiter giant', () => {
    assert.equal(M.bulkClass(0.0553, 0.383).kind, 'iron');
    assert.equal(M.bulkClass(1, 1).kind, 'rocky');
    assert.equal(M.bulkClass(17.1, 3.86).kind, 'envelope');
    assert.equal(M.bulkClass(317.8, 10.97).kind, 'giant');
});

console.log('climate');
ok('each greenhouse preset reproduces the planet it is calibrated on, exactly', () => {
    for (const [k, c] of Object.entries(M.CALIBRATION)) {
        const teq = M.equilibriumTemperature(c.S, c.albedo);
        const ts = M.greyGreenhouse(teq, M.ATMOSPHERES[k].tau);
        if (M.ATMOSPHERES[k].tau > 0) near(ts, c.surfaceK, 1e-9, k);
        else assert.ok(teq >= c.surfaceK, `${k}: τ clamped at 0 only when the planet is no warmer than T_eq`);
    }
});
ok('the catalogue Earth, Venus and Mars come out at their own temperatures', () => {
    near(assessByName('Earth').climate.meanK, 288, 1.5, 'Earth');
    near(assessByName('Venus').climate.meanK, 737, 5, 'Venus');
    near(assessByName('Mars').climate.meanK, 208, 4, 'Mars');
    assert.equal(assessByName('Earth').atmosphere.assumed, false, 'Earth’s atmosphere is known, not assumed');
    assert.equal(assessByName('TRAPPIST-1 e').atmosphere.assumed, true, 'TRAPPIST-1 e’s is assumed');
});
ok('the temperature pattern is AREA-MEAN PRESERVING: ⟨T⁴⟩ = T_s⁴ + T_int⁴ for any ε, locked or not', () => {
    const Ts = 280, N = 240;
    for (const locked of [true, false]) {
        for (const eps of [0, 0.3, 1]) {
            let s = 0, w = 0;
            for (let i = 0; i < N; i++) {
                const lat = -Math.PI / 2 + (i + 0.5) * Math.PI / N;
                for (let j = 0; j < 2 * N; j++) {
                    const lon = -Math.PI + (j + 0.5) * Math.PI / N;
                    s += M.localTemperature(Ts, eps, M.insolationWeight(lat, lon, locked)) ** 4 * Math.cos(lat);
                    w += Math.cos(lat);
                }
            }
            rel(s / w, Ts ** 4 + M.T_INTERNAL_K ** 4, 2e-4, `locked=${locked} ε=${eps}`);
        }
    }
});
ok('an airless locked planet’s substellar point is √2 · T_eq (the closed form)', () => {
    const teq = 250;
    rel(M.localTemperature(teq, 0, M.insolationWeight(0, 0, true)), (4 * teq ** 4 + M.T_INTERNAL_K ** 4) ** 0.25, 1e-12, 'substellar = (4 T_eq⁴ + T_int⁴)^¼');
    rel(M.localTemperature(teq, 0, M.insolationWeight(0, 0, true)), Math.SQRT2 * teq, 3e-5, '≈ √2 T_eq');
    near(M.localTemperature(teq, 0, M.insolationWeight(0, Math.PI, true)), M.T_INTERNAL_K, 1e-9, 'night side is internal heat only');
});
ok('surface fractions sum to 1, and a uniform planet sits in one class', () => {
    const r = assessByName('TRAPPIST-1 e');
    near(r.climate.fractions.reduce((a, b) => a + b, 0), 1, 1e-12, 'sum');
    const f = M.surfaceFractions({ meanK: 300, epsilon: 1, locked: true, boilK: 373, n: 60 }).fractions;
    near(f[M.SURFACE.temperate], 1, 1e-12, 'uniform 300 K is all temperate');
});
ok('water: boils at 373 K at 1 atm, cannot be liquid below the triple point, caps at the critical point', () => {
    near(M.boilingPointK(1.01325), 373.15, 1e-9, '1 atm');
    assert.equal(M.boilingPointK(0.005), null);
    assert.equal(M.boilingPointK(500), M.WATER.criticalK);
    assert.ok(M.boilingPointK(0.1) < 330 && M.boilingPointK(10) > 440, 'pressure trend');
});
ok('the shoreline sorts its own calibration bodies correctly', () => {
    for (const b of M.SHORELINE_BODIES) {
        const v = M.shoreline(b.S, b.vEsc).verdict;
        if (b.atmosphere) assert.notEqual(v, 'likely-stripped', b.name);
        else assert.notEqual(v, 'likely-retains', b.name);
    }
    assert.equal(M.shoreline(1, 11.19, 3000).mDwarfCaveat, true);
});
ok('tidal locking: Earth around the Sun is not locked; the Moon around the Earth is', () => {
    assert.ok(M.tidalLockTimeYears({ aAU: 1, starMassSun: 1, mE: 1, rE: 1, solidSurface: true }) > 4.6e9, 'Earth');
    const moon = M.tidalLockTimeYears({ aAU: 384400e3 / M.AU_M, starMassSun: M.M_EARTH_KG / M.M_SUN_KG, mE: 0.0123, rE: 0.2727, solidSurface: true });
    assert.ok(moon < 1e9, `Moon ${moon}`);
});
ok('default atmospheres are not absurd: a lava world is bare, a hot Jupiter has an envelope', () => {
    assert.equal(assessByName('55 Cancri e').atmosphere.key, 'airless');
    assert.equal(assessByName('HD 189733 b').atmosphere.key, 'envelope');
    assert.equal(assessByName('GJ 1132 b').atmosphere.key !== 'earth', true, 'a planet hotter than the zone does not default to an Earth-like sky');
});

console.log('colour and glow');
ok('blackbody colour: 6500 K is near-neutral, cooler is redder, hotter is bluer', () => {
    const c65 = M.blackbodyRGB(6500);
    assert.ok(Math.min(...c65) > 0.9, `6500 K ${c65}`);
    let prev = -Infinity;
    for (const T of [2500, 3500, 5000, 6500, 9000, 15000]) {
        const [r, , b] = M.blackbodyRGB(T);
        assert.ok(b / r > prev, `b/r rises at ${T}`);
        prev = b / r;
    }
});
ok('the glow normalisation is the identity on incident starlight', () => {
    const teff = 5172, x = 0.29;
    rel(M.glowNormalisation(teff, x) * M.planck600(teff) * x * x, 1, 1e-12, 'identity');
    near(M.HC_OVER_LK_600, 23979.6, 0.1, 'hc/λk at 600 nm');
});
ok('the temperature texture encodes to within 2.1 % and carries the kernel’s classes', () => {
    for (const T of [40, 273, 288, 1500, 3500]) rel(M.decodeTemp(M.encodeTemp(T)), T, 0.021, `T=${T}`);
    const t = M.temperatureTexture({ meanK: 288, epsilon: 0.6, locked: false, boilK: 373, solidSurface: true, width: 32, height: 16 });
    assert.equal(t.data.length, 32 * 16 * 4);
    const classes = new Set(); for (let i = 1; i < t.data.length; i += 4) classes.add(t.data[i] / 40);
    for (const c of classes) assert.ok(Object.values(M.SURFACE).includes(c), `class ${c}`);
});

ok('the 16-bit temperature code round-trips to 0.01 % and the GLSL decoder IS decodeTemp16 (transliterated back and run)', () => {
    for (const T of [40, 263, 273.15, 288, 1500, 3500]) {
        const v = M.encodeTemp16(T);
        rel(M.decodeTemp16(v >> 8, v & 255), T, 1e-4, `T=${T}`);
        rel(M.decodeTemp(v >> 8), T, 0.021, `R alone, T=${T}`);
    }
    const js = M.TEMP_TEXEL_GLSL.replace('float decodeTexelT(vec4 t)', 'function f(t)').replace(/float /g, 'let ').replace(/pow\(/g, 'Math.pow(');
    const f = new Function(`${js}; return f;`)();
    for (const [r, b] of [[0, 0], [120, 37.5], [140.25, 255], [255, 255]]) rel(f({ r: r / 255, b: b / 255 }), M.decodeTemp16(r, b), 1e-12, `${r},${b}`);
});
ok("a locked planet's freeze line, read the way the GPU reads the texture, lies on the kernel's own contour (8-bit decode = the staircase control)", () => {
    // TRAPPIST-1 e's night-side ice edge at the page's 512×256: bilinear on the
    // stored bytes (what LinearFilter does), crossing of 273.15 K found along
    // each row against the exact tempAt. One log byte is 5.7 K there against
    // ~0.7 K per texel, so the 8-bit field steps every ~8 texels.
    const r = assessByName('TRAPPIST-1 e');
    const at = r.climate.tempAt, W = 512, H = 256, F = 273.15;
    const tex = M.temperatureTexture({ tempAt: at, boilK: r.climate.boilK, solidSurface: true, width: W, height: H });
    const sample = (u, v, eight) => {
        const fx = u * W - 0.5, fy = v * H - 0.5, x0 = Math.floor(fx);
        const y0 = Math.max(0, Math.min(H - 1, Math.floor(fy))), y1 = Math.min(H - 1, y0 + 1);
        const tx = fx - x0, ty = Math.max(0, Math.min(1, fy - y0)), xa = ((x0 % W) + W) % W, xb = (xa + 1) % W;
        const bil = (c) => { const g = (y, x) => tex.data[4 * (y * W + x) + c]; return (1 - ty) * ((1 - tx) * g(y0, xa) + tx * g(y0, xb)) + ty * ((1 - tx) * g(y1, xa) + tx * g(y1, xb)); };
        return eight ? M.decodeTemp(bil(0)) : M.decodeTemp16(bil(0), bil(2));
    };
    const cross = (fn) => {
        let pl = 0, pT = fn(0);
        for (let k = 1; k <= 3000; k++) {
            const lon = k / 3000 * Math.PI, T = fn(lon);
            if ((pT - F) * (T - F) <= 0 && pT !== T) return pl + (lon - pl) * (pT - F) / (pT - T);
            pl = lon; pT = T;
        }
        return null;
    };
    const errs = (eight) => {
        const out = [];
        for (let i = 0; i < 120; i++) {
            const lat = -1.2 + 2.4 * i / 119, v = (Math.PI / 2 - lat) / Math.PI;
            const ce = cross(lon => at(lat, lon)), ct = cross(lon => sample((lon + Math.PI) / (2 * Math.PI), v, eight));
            if (ce != null && ct != null) out.push(Math.abs(ce - ct) / (2 * Math.PI) * W);
        }
        return out;
    };
    const e16 = errs(false), e8 = errs(true);
    assert.ok(e16.length > 80, `the edge crosses ${e16.length} rows`);
    assert.ok(Math.max(...e16) < 0.25, `16-bit edge within a quarter texel: max ${Math.max(...e16)}`);
    assert.ok(Math.max(...e8) > 2, `negative control: the 8-bit edge staircases (max ${Math.max(...e8)} texels)`);
});

ok('the GLSL surface classifier IS surfaceClass (transliterated back and run)', () => {
    const js = M.SURFACE_CLASS_GLSL.replace(/float surfaceClassGL\(float T, float boilK\)/, 'function f(T, boilK)').replace(/float /g, 'let ');
    const f = new Function(`${js}; return f;`)();
    for (const boil of [null, 300, 373.15, 520]) for (let T = 20; T < 2000; T += 3.7) assert.equal(f(T, boil == null ? -1 : boil), M.surfaceClass(T, boil), `T ${T} boil ${boil}`);
    // control: a classifier that forgot the boiling point is caught
    const bad = new Function(`${js.replace('if (T <= boilK)', 'if (T <= 373.15)')}; return f;`)();
    assert.notEqual(bad(400, 520), M.surfaceClass(400, 520));
});
console.log('renderer contract');
ok('stage.js draws kernel numbers and computes no physics', () => {
    const src = fs.readFileSync(new URL('../js/exoplanet/stage.js', import.meta.url), 'utf8');
    for (const banned of ['5.670', 'SIGMA', 'greyGreenhouse', 'equilibriumTemperature', 'Math.cbrt', 'eccentricAnomaly', 'radiusFromMass', 'solveSeaLevel', 'airyHeightKm', 'buildTectonics', '273.15']) {
        assert.ok(!src.includes(banned), `stage.js must not contain ${banned}`);
    }
    assert.ok(!/pow\(\s*rim/.test(src), 'no pow(rim, n) limb terms');
    assert.ok(src.includes('${HC_OVER_LK_600'), 'the glow constant is interpolated from the kernel, never typed');
    assert.ok(src.includes('${TEMP_TEXEL_GLSL}') && src.includes('decodeTexelT(t)'), 'the texture decode is the kernel’s generated 16-bit decoder');
    assert.ok(!/decodeT\(\s*t\.r\s*\)/.test(src) && !src.includes('TEMP_TEX_RANGE'), 'no 8-bit decode of R alone (it staircased the ice edge)');
});
ok('page.js computes no physics either', () => {
    const src = fs.readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8');
    for (const banned of ['5.670', '** 0.25', 'Math.cbrt', 'WATER_LOAD_FACTOR', 'solveSeaLevel(']) assert.ok(!src.includes(banned), `page.js must not contain ${banned}`);
});
ok('every unverified fit is flagged, and the flags are visible to the page', () => {
    for (const [k, s] of Object.entries(M.SOURCES)) {
        assert.equal(typeof s.ref, 'string', k);
        assert.ok([true, false, 'search'].includes(s.verified), k);
    }
});
// THE VERIFICATION LEDGER (EXOPLANET_PLAN.md §4): a flag may leave `false`
// only with its evidence written beside it, and the ledger must say the
// same thing the code does — one row moves in both places in one commit.
ok('every checked coefficient carries its evidence, and the plan ledger agrees', () => {
    const mods = { model: M.SOURCES, steam: STEAM_SRC, carbon: CARBON_SRC, stellar: STELLAR_SRC, formation: FORMATION_SRC,
        orbit: ORBIT_SRC, impacts: IMPACT_SRC, accretion: ACCRETION_SRC, migration: MIGRATION_SRC, geology: { density: GEO_DENSITY }, star: STAR_SRC };
    const plan = fs.readFileSync(new URL('../EXOPLANET_PLAN.md', import.meta.url), 'utf8');
    let checked = 0;
    for (const [mod, src] of Object.entries(mods)) {
        for (const [key, s] of Object.entries(src ?? {})) {
            assert.ok([true, false, 'search'].includes(s.verified), `${mod}.${key}`);
            if (s.verified === false) continue;
            checked++;
            assert.ok(typeof s.evidence === 'string' && s.evidence.length > 40, `${mod}.${key} is marked checked with no evidence`);
        }
    }
    const ledgerChecked = (plan.match(/\| (search|true) \|/g) || []).length;
    assert.equal(ledgerChecked, checked, `the plan ledger marks ${ledgerChecked} rows checked, the code ${checked}`);
});
ok('the habitable zone at a Sun-like star matches the published edges (Kasting, Kopparapu et al. 2014)', () => {
    const hz = M.habitableZone(5780, 1);
    const published = { recentVenus: 1.78, runaway: 1.04, moist: 1.01, maxGreenhouse: 0.35, earlyMars: 0.32 };
    for (const [k, v] of Object.entries(published)) assert.ok(Math.abs(hz.seff[k] - v) <= 0.005 + 1e-12, `${k}: ${hz.seff[k]} vs ${v}`);
    // negative control: Kasting et al. 1993's older edges (runaway 1.41, moist 1.10) must NOT pass
    assert.ok(Math.abs(hz.seff.runaway - 1.41) > 0.005 && Math.abs(hz.seff.moist - 1.10) > 0.005);
});

console.log(`\n${n} checks passed`);
