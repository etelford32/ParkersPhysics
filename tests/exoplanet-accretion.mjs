// tests/exoplanet-accretion.mjs — gates for js/exoplanet/accretion.js (F1: giant impacts with physics).
//   node tests/exoplanet-accretion.mjs
// Mass and energy closed per impact, speeds just above the mutual escape
// speed, the Moon-forming impact inside 10³¹–10³² J, the sin 2θ angle draw
// against a uniform-angle control, and the water ledger of where things formed.

import assert from 'node:assert/strict';
import * as A from '../js/exoplanet/accretion.js';
import { assembly } from '../js/exoplanet/formation.js';
import { M_EARTH_KG, R_EARTH_M } from '../js/exoplanet/model.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg}: ${a} vs ${b} (rel ${rel})`);
const EARTH = { massEarth: 1, radiusEarth: 1, aAU: 1, starMassSun: 1, luminositySun: 1 };
const asmOf = s => assembly({ periodDays: 365.25, seed: s });

ok('each impact closes its mass budget and its energy is ½μv² in the centre-of-mass frame', () => {
    const asm = asmOf(5), g = A.giantImpacts({ asm, planet: EARTH, seed: 5 });
    assert.equal(g.list.length, asm.impacts.length);
    for (const x of g.list) {
        near(x.targetEarth + x.impactorEarth, asm.massFraction(x.tMyr), 1e-12, `mass at ${x.tMyr}`);
        const mt = x.targetEarth * M_EARTH_KG, mi = x.impactorEarth * M_EARTH_KG, v = x.vImpKms * 1000;
        near(x.energyJ, 0.5 * (mt * mi / (mt + mi)) * v * v, 1e-12, 'energy');
        near(x.vImpKms ** 2, x.vEscKms ** 2 + x.vInfKms ** 2, 1e-12, 'v_imp² = v_esc² + v∞²');
        assert.ok(x.vImpKms / x.vEscKms < 1.1, 'giant impacts arrive just above escape speed at 1 AU');
    }
});

ok('the Moon-forming impact (a Mars into a 0.9 Earth) lands in 10³¹–10³² J and melts most of the mantle', () => {
    const mt = 0.9 * M_EARTH_KG, mi = 0.1 * M_EARTH_KG;
    const rt = R_EARTH_M * 0.9 ** (1 / 3.7), ri = R_EARTH_M * 0.1 ** (1 / 3.7);
    const v = A.mutualEscape(mt, mi, rt, ri);
    const E = A.impactEnergy(mt, mi, v);
    assert.ok(E > 1e31 && E < 1e32, `E ${E}`);
    const melt = A.meltFraction(E, mt + mi);
    assert.ok(melt > 0.5 && melt <= 1, `melt ${melt}`);
    assert.equal(A.meltFraction(1e40, M_EARTH_KG), 1, 'capped at the whole mantle');
    near(A.magmaDepthKm(1, R_EARTH_M), (1 - 0.55) * R_EARTH_M / 1000, 1e-12, 'all of it melted: down to the core');
    assert.ok(A.magmaDepthKm(0.2, R_EARTH_M) < A.magmaDepthKm(0.4, R_EARTH_M));
});

ok('angles follow sin 2θ (a uniform-angle draw is the negative control)', () => {
    const angles = [];
    for (let s = 1; s <= 400; s++) for (const x of A.giantImpacts({ asm: asmOf(s), planet: EARTH, seed: s }).list) angles.push(x.angleDeg);
    const below30 = angles.filter(a => a < 30).length / angles.length;
    near(below30, 0.25, 0.12, 'P(θ < 30°) = sin² 30°');
    assert.ok(Math.abs(below30 - 1 / 3) > 0.04, 'a uniform draw would give 1/3');
});

ok('atmosphere loss: the recalled fit is 0.4x at small x and the whole atmosphere at x = 1', () => {
    near(A.atmosphereLoss(1, 1, 1e-4, 1), 0.4e-4, 1e-3, 'small x');
    near(A.atmosphereLoss(1, 1, 1, 1), 1, 1e-12, 'x = 1');
    let prev = 0;
    for (let x = 0.01; x <= 1; x += 0.01) { const l = A.atmosphereLoss(1, 1, x, 1); assert.ok(l >= prev); prev = l; }
});

ok('water: where the material formed decides it; a wet impactor can make a dry planet wet', () => {
    near(A.snowLineAU(4), 2 * A.SNOW_LINE_AU_SUN, 1e-12, 'snow line ∝ √L');
    const dry = A.giantImpacts({ asm: asmOf(5), planet: EARTH, aFormAU: 1, seed: 5 });
    const wet = A.giantImpacts({ asm: asmOf(5), planet: EARTH, aFormAU: 5, seed: 5 });
    assert.ok(!dry.formedWet && wet.formedWet);
    near(dry.totalWaterKg, dry.localWaterKg + dry.impactorWaterKg, 1e-12, 'the ledger adds up');
    assert.ok(wet.totalWaterKg >= A.W_OUTER * M_EARTH_KG * 0.999, 'a planet of wet rock is ~10 % water');
    assert.ok(wet.gelM > 50 * dry.gelM);
    const r = A.waterRange({ assemblyOf: asmOf, planet: EARTH, n: 150 });
    assert.ok(r.p05 <= r.p50 && r.p50 <= r.p95);
    assert.ok(r.p95 > 5 * r.p05, 'one wet impactor spreads the range wide');
    const rWet = A.waterRange({ assemblyOf: asmOf, planet: EARTH, aFormAU: 5, n: 60 });
    assert.ok(rWet.p05 > r.p95, 'formed wet beats any dry assembly');
});

console.log(`exoplanet-accretion: ${n} checks passed`);
