// tests/exoplanet-transit.mjs — gates for js/exoplanet/transit.js.
//   node tests/exoplanet-transit.mjs
// The integrator is checked against the EXACT two-circle overlap area (limb
// darkening off); the geometry against closed forms; one real planet against
// its catalogue numbers, with a negative control for each.

import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as T from '../js/exoplanet/transit.js';
import * as M from '../js/exoplanet/model.js';
import { decodeCatalog, findPlanet, modelInputs } from '../js/exoplanet/catalog.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

ok('with limb darkening off, the ring integral IS the exact two-circle overlap (to 2e-5)', () => {
    for (const k of [0.01, 0.1, 0.25, 0.5]) {
        for (const z of [0, 0.3, 1 - k, 1 - k / 2, 1, 1 + k / 2, 1 + k * 0.99]) {
            near(T.blockedFraction(z, k, { u1: 0, u2: 0, n: 2000 }), T.overlapArea(z, k) / Math.PI, 2e-5, `k=${k} z=${z}`);
        }
    }
    // negative control: a naive "k² until the edge" step is wrong in the partial phase
    const z = 1, k = 0.1;
    assert.ok(Math.abs(k * k - T.overlapArea(z, k) / Math.PI) > 4e-3, 'the step model must differ at the limb');
});
ok('overlap area: limits and the full-coverage case', () => {
    near(T.overlapArea(0, 0.1), Math.PI * 0.01, 1e-15, 'inside');
    assert.equal(T.overlapArea(1.2, 0.1), 0);
    near(T.overlapArea(0, 1.5), Math.PI, 1e-15, 'star wholly covered');
});
ok('the limb-darkened disc integrates to its closed-form total', () => {
    let s = 0; const N = 20000;
    for (let i = 0; i < N; i++) { const r = (i + 0.5) / N; s += T.intensity(r) * 2 * Math.PI * r / N; }
    near(s / T.totalFlux(), 1, 2e-4, 'total');
});
ok('a small planet at disc centre blocks k² × I(0) / ⟨I⟩, and limb darkening makes the centre DEEPER than k²', () => {
    const k = 0.02;
    const expect = k * k * T.intensity(0) * Math.PI / T.totalFlux();
    near(T.blockedFraction(0, k), expect, expect * 1e-3, 'centre');
    assert.ok(T.blockedFraction(0, k) > k * k);
    assert.ok(T.blockedFraction(0.95, k) < k * k, 'near the limb it is shallower');
});
ok('Earth across the Sun, edge-on: T14 ≈ 13.1 h, depth ≈ 84 ppm × limb factor', () => {
    const g = T.transitGeometry({ aAU: 1, periodDays: 365.25, starRadiusSun: 1, rE: 1, incDeg: 90 });
    near(g.t14Days * 24, 13.1, 0.1, 'T14');
    near(g.k * g.k * 1e6, 83.9, 0.5, 'k²');
    assert.ok(g.t23Days < g.t14Days);
});
ok('geometry: b = (a/R⋆) cos i; a grazing-free miss does not transit', () => {
    const g = T.transitGeometry({ aAU: 0.05, periodDays: 4, starRadiusSun: 1, rE: 11, incDeg: 87 });
    near(g.b, g.aR * Math.cos(87 * Math.PI / 180), 1e-12, 'b');
    const miss = T.transitGeometry({ aAU: 0.05, periodDays: 4, starRadiusSun: 1, rE: 11, incDeg: 70 });
    assert.equal(miss.transits, false);
    assert.equal(miss.t14Days, 0);
    const unknown = T.transitGeometry({ aAU: 0.05, periodDays: 4, starRadiusSun: 1, rE: 11 });
    assert.equal(unknown.incKnown, false, 'no inclination ⇒ flagged, drawn as central');
});
ok('the light curve is symmetric, bottoms out at the impact parameter, and is 1 outside T14', () => {
    const g = T.transitGeometry({ aAU: 0.03, periodDays: 3, starRadiusSun: 0.8, rE: 10, incDeg: 87.5 });
    const lc = T.lightCurve(g, { n: 201 });
    for (let j = 0; j < 100; j++) near(lc.flux[j], lc.flux[200 - j], 1e-12, `symmetry ${j}`);
    near(1 - lc.flux[100], T.blockedFraction(g.b, g.k, { n: 200 }), 1e-12, 'mid-transit depth');
    for (let j = 0; j < lc.tDays.length; j++) if (Math.abs(lc.tDays[j]) > g.t14Days / 2 * 1.001) assert.equal(lc.flux[j], 1, 'out of transit');
});
ok('secondary eclipse: a planet as hot as its star emits k² of the light; reflected = (2/3)A (k/aR)²', () => {
    const e = T.eclipseDepth({ k: 0.1, aR: 5, bondAlbedo: 0.3, dayK: 5000, teffK: 5000, lambdaUm: 4.5 });
    near(e.thermal, 0.01, 1e-15, 'thermal identity');
    near(e.reflected, (2 / 3) * 0.3 * (0.1 / 5) ** 2, 1e-18, 'reflected');
    const cooler = T.eclipseDepth({ k: 0.1, aR: 5, bondAlbedo: 0.3, dayK: 1500, teffK: 5000, lambdaUm: 4.5 });
    assert.ok(cooler.thermal < e.thermal);
});
ok('HD 189733 b through the catalogue: a ~2.4 % deep, ~1.8 h transit', () => {
    const cat = decodeCatalog(JSON.parse(fs.readFileSync(new URL('../data/exoplanets/catalog.json', import.meta.url), 'utf8')));
    const p = findPlanet(cat, 'HD 189733 b');
    const { planet, star } = modelInputs(p);
    const r = M.assessPlanet(planet, star);
    const g = T.transitGeometry({ aAU: r.orbit.aAU, periodDays: r.orbit.periodDays, starRadiusSun: r.star.radiusSun, rE: r.size.rE, incDeg: p.inclinationDeg });
    assert.equal(g.transits, true);
    const lc = T.lightCurve(g);
    near(lc.depth * 100, 2.5, 0.35, 'depth %');
    near(g.t14Days * 24, 1.8, 0.2, 'T14 h');
});

console.log(`\n${n} checks passed`);
