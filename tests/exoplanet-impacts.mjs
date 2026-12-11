// tests/exoplanet-impacts.mjs — gates for js/exoplanet/impacts.js (F4: late impacts).
//   node tests/exoplanet-impacts.mjs
// The kernel invents no flux and no scaling law: it reads the Moon page's
// chronology and the Chicxulub page's crater laws. So the gates are
// IDENTITIES (round trips, the D_c rescaling, energy closure, Earth's craters
// = the Chicxulub page's), the statistics of the seeded draw, and the
// saturation rule for overlapping craters — each with a negative control.

import assert from 'node:assert/strict';
import * as I from '../js/exoplanet/impacts.js';
import { transientDiameter, finalDiameter, SCALING } from '../js/chicxulub/impact-model.js';
import { chronologyN1 } from '../js/moon-craters.js';
import { makeGrid } from '../js/exoplanet/geology.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg}: ${a} vs ${b} (rel ${rel})`);
const EARTH = { aAU: 1, starMassSun: 1, gravity: 9.81, radiusEarth: 1 };

ok('focusing: Earth gets ~1.4× the Moon\'s impacts per km² with the Solar System\'s v∞ (no tuning)', () => {
    const e = I.encounter(EARTH);
    near(e.vImpactKms, Math.hypot(17, e.vEscKms), 1e-12, 'v_impact');
    const f = I.focusingRatio(e.vInfKms, e.vEscKms);
    assert.ok(f > 1.35 && f < 1.45, `ratio ${f}`);
    // negative control: without focusing the ratio is 1 / (Moon's own focusing) < 1
    assert.ok(Math.abs(1 / (1 + (I.MOON.vEscKms / 17) ** 2) - f) > 0.3);
    // v∞ scales with orbital speed: a planet at 0.25 AU of the Sun meets impactors twice as fast
    near(I.encounter({ ...EARTH, aAU: 0.25 }).vInfKms, 34, 1e-12, 'v∞ at 0.25 AU');
});

ok('the flux IS the Moon page\'s chronology, read from the system\'s birth; held at today\'s slope after 4.57 Gyr', () => {
    near(I.cumulativeN1(4570), chronologyN1(4.57), 1e-14, 'all of it by today');
    near(I.cumulativeN1(1000), chronologyN1(4.57) - chronologyN1(3.57), 1e-14, 'first Gyr');
    for (let t = 0; t < 8000; t += 97) assert.ok(I.cumulativeN1(t + 97) >= I.cumulativeN1(t));
    const slopeAfter = (I.cumulativeN1(7000) - I.cumulativeN1(6000)) / 1;          // per Gyr
    const slopeNow = (I.cumulativeN1(4570) - I.cumulativeN1(4569)) * 1000;
    near(slopeAfter, slopeNow, 1e-3, 'continuous slope at today');
});

ok('sizes: the production function, continued by ITS OWN slope, cut at the largest basin; the inverse is exact', () => {
    const d = I.NPF_EXTEND_KM;
    near(I.sizeFraction(d * (1 + 1e-9)), I.sizeFraction(d), 1e-6, 'continuous at the join');
    assert.ok(I.EXTENSION_SLOPE < -2 && I.EXTENSION_SLOPE > -3, `slope ${I.EXTENSION_SLOPE}`);
    assert.equal(I.sizeFraction(I.LARGEST_LUNAR_KM), 0);
    for (let x = 1; x < 2500; x *= 1.3) assert.ok(I.sizeFraction(x * 1.3) <= I.sizeFraction(x));
    for (const u of [0.9, 0.5, 0.1, 0.001]) near(I.sizeFraction(I.sizeForFraction(u, 300)) / I.sizeFraction(300), u, 1e-9, `u=${u}`);
});

ok('Moon → impactor → planet: the D_c rescaling is exact, Earth\'s craters are the Chicxulub page\'s', () => {
    // with D_c at Earth's own value the rescaled law IS finalDiameter (k = 1)
    for (const tc of [5e3, 1e5, 9e5]) assert.ok(Object.is(I.finalOnBody(tc, 9.81, SCALING.simpleToComplexKm), finalDiameter(tc)));
    near(I.complexOnsetKm(9.81), SCALING.simpleToComplexKm, 1e-12, 'D_c on Earth');
    // round trips
    for (const D of [300, 1000, 2400]) near(I.finalOnBody(I.transientOnBody(D * 1000, 1.62, 15), 1.62, 15), D * 1000, 1e-12, `final↔transient ${D}`);
    const v = 20e3, ang = 45, Dm = 800;
    const imp = I.impactorForLunarCrater(Dm, v, ang);
    const back = I.finalOnBody(transientDiameter({ diameterM: imp, speed: v, angleDeg: ang, density: I.IMPACTOR_DENSITY, g: I.MOON.g }), I.MOON.g, 15) / 1000;
    near(back, Dm, 1e-9, 'impactor round trip');
    // negative control: forgetting the 1/g rescaling of D_c (Earth's 3.2 km on the Moon) gives another impactor
    const k = 15 / SCALING.simpleToComplexKm;
    assert.ok(Math.abs(finalDiameter(Dm * 1000 / k) * k - finalDiameter(Dm * 1000)) > 0.05 * Dm * 1000);
});

ok('the ocean: boiled depth closes the energy budget; it rains out only below the runaway limit', () => {
    const E = 1e28, R = 6371e3, d = I.boiledDepthM(E, R);
    near(d * I.WATER.rho * 4 * Math.PI * R * R * (I.WATER.cp * I.WATER.dT + I.WATER.latent), I.F_VAPOUR * E, 1e-12, 'energy');
    assert.equal(I.rainOutYears(100, 1.2, 1.06), Infinity, 'above the runaway: stays steam');
    const y = I.rainOutYears(2620, 0.75, 1.06);
    assert.ok(y > 500 && y < 1e4, `rain-out ${y} yr`);
    near(I.rainOutYears(5240, 0.75, 1.06), 2 * y, 1e-12, 'linear in depth');
});

ok('the draw: seeded, reproducible, Poisson-honest, and front-loaded like the Moon\'s record', () => {
    const args = { planet: EARTH, tStart: 100, tEnd: 4570, waterAt: () => 2620, sAt: () => 0.8, runawayS: 1.06 };
    const a = I.bombardment({ ...args, seed: 7 }), b = I.bombardment({ ...args, seed: 7 }), c = I.bombardment({ ...args, seed: 8 });
    assert.deepEqual(a.listed, b.listed);
    assert.notDeepEqual(a.listed.map(x => x.tMyr), c.listed.map(x => x.tMyr));
    // counts within 4σ of the expectation over several seeds
    for (let s = 1; s <= 6; s++) {
        const r = I.bombardment({ ...args, seed: s }), lam = r.expectedListed;
        assert.ok(Math.abs(r.listed.length - lam) < 4 * Math.sqrt(lam) + 2, `seed ${s}: ${r.listed.length} vs ${lam}`);
    }
    const early = a.listed.filter(x => x.tMyr < 1000).length / a.listed.length;
    assert.ok(early > 0.9, `front-loaded ${early}`);
    // a bigger planet catches more, a planet far out catches fewer (slower, less focused per area is the same law)
    const big = I.bombardment({ ...args, seed: 7, planet: { ...EARTH, radiusEarth: 1.5, gravity: 9.81 * 1.5 } });
    assert.ok(big.expectedListed > 2 * a.expectedListed);
    // angles follow sin 2θ: the mean is 45°
    const all = [1, 2, 3].flatMap(s => I.bombardment({ ...args, seed: s }).listed);
    near(all.reduce((m, x) => m + x.angleDeg, 0) / all.length, 45, 0.03, 'mean angle');
    // no water ⇒ nothing boils
    assert.ok(I.bombardment({ ...args, seed: 7, waterAt: () => 0 }).listed.every(x => x.boiledM === 0 && !x.boiledAll));
});

ok('craters on the relief: the shape, the fade, and overlaps SATURATE (summing is the negative control)', () => {
    const grid = makeGrid(240, 120);
    const c = { tMyr: 100, lat: 0.2, lon: 0.5, craterKm: 2000 };
    const one = new Float64Array(grid.n), two = new Float64Array(grid.n);
    I.stampCraters(one, grid, 6371, [c], 100, 9.81, 200);
    I.stampCraters(two, grid, 6371, [c, { ...c }], 100, 9.81, 200);
    const sh = I.craterShapeKm(2000, 9.81);
    const min = Math.min(...one), max = Math.max(...one);
    assert.ok(min < -0.8 * sh.depth && min >= -sh.depth - 1e-9, `floor ${min} vs ${sh.depth}`);
    assert.ok(max > 0 && max <= sh.rim + 1e-9, `rim ${max}`);
    assert.deepEqual(two, one, 'a second identical crater changes nothing');
    const summed = one.map(v => 2 * v);
    assert.notDeepEqual(summed, one);
    const old = new Float64Array(grid.n);
    I.stampCraters(old, grid, 6371, [c], 300, 9.81, 200);
    near(Math.min(...old), min * Math.exp(-1), 1e-9, 'faded by e after one survival time');
    // too small for the grid ⇒ nothing drawn
    const tiny = new Float64Array(grid.n);
    assert.equal(I.stampCraters(tiny, grid, 6371, [{ ...c, craterKm: 50 }], 100, 9.81, 200), 0);
    // gravity-scaled shape: on the Moon a crater is deeper than the same one on Earth
    assert.ok(I.craterShapeKm(500, 1.62).depth > I.craterShapeKm(500, 9.81).depth);
});

console.log(`exoplanet-impacts: ${n} checks passed`);
