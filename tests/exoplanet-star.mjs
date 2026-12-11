// tests/exoplanet-star.mjs — the host star kernel (js/exoplanet/star.js).
//
// THE SUN IS THE CHECK: run on the IAU's nominal Sun, the same rules every
// star goes through must give back the Sun's own numbers. Plus identities of
// the laws themselves, the refusals, and two negative controls.

import assert from 'node:assert/strict';
import * as ST from '../js/exoplanet/star.js';
import * as M from '../js/exoplanet/model.js';
import { xuvSaturationGyr, msLifetimeGyr } from '../js/exoplanet/stellar.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓', name); };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b} (±${tol})`);

console.log('exoplanet-star');

const sun = ST.SUN_DESCRIPTION();

ok('the Sun through the kernel: G2, log g 4.438, 1.41 g/cm³, 618 km/s, peak 502 nm, Earth-light at 1 AU', () => {
    assert.ok(sun.ok);
    assert.equal(sun.spectral.letter, 'G');
    assert.equal(sun.spectral.label, 'G2');
    near(sun.logg, 4.438, 0.001, 'log g (cgs) from GM/R² with the IAU nominals');
    near(sun.densityGcc, 1.41, 0.005, 'mean density');
    near(sun.escapeKms, 617.7, 0.5, 'surface escape speed');
    near(sun.peakNm, 502.0, 0.5, 'Wien peak at 5772 K');
    near(sun.earthEquivalentAU, 1, 1e-12, 'Earth-light distance');
    near(sun.age.fraction, 0.457, 1e-9, 'share of its 10 Gyr main sequence spent');
});

ok('the IAU nominal luminosity is R²T⁴ of the nominal radius and temperature (to their quoted precision)', () => {
    // L = 4πR²σT⁴ with R 6.957e8 m, T 5772 K against 3.828e26 W.
    const L = 4 * Math.PI * M.R_SUN_M ** 2 * M.SIGMA * M.T_SUN_K ** 4;
    near(L / 3.828e26, 1, 5e-4, 'σ-consistency of the nominals');
    near(M.stellarLuminosity(M.T_SUN_K, 1), 1, 1e-15, 'model.js luminosity of the Sun');
});

ok('the Sun spins in its own band: Barnes 2010 with Barnes & Kim τ gives ~26 d at 4.57 Gyr', () => {
    assert.ok(sun.rotation.ok);
    near(sun.rotation.tauBK10, 34.87, 1e-9, 'B&K Table 1 at 1 M☉');
    assert.ok(sun.rotation.periodDays > ST.SUN.carringtonDays && sun.rotation.periodDays < 27,
        `P ${sun.rotation.periodDays} d between Carrington 25.38 d and 27 d`);
    const [fast, slow] = sun.rotation.rangeDays;
    assert.ok(fast < sun.rotation.periodDays && sun.rotation.periodDays < slow, 'typical inside the fast–slow range');
    assert.ok(slow - fast < 1.5, 'by the Sun\'s age the initial period is nearly forgotten');
});

ok('the Sun\'s X-ray luminosity lands in its measured cycle range — and the canonical −2 slope does not', () => {
    near(sun.turnoverW11Days, 10 ** 1.16, 1e-9, 'Wright eq. 11 at 1 M☉');
    assert.ok(!sun.activity.saturated);
    const LX = sun.activity.xrayErgS;
    assert.ok(LX > 1e27 && LX < 1e28, `L_X ${LX.toExponential(2)} erg/s in the Sun's ~1e27–1e28 cycle range`);
    // NEGATIVE CONTROL: Wright's point — the shallower slope over-predicts the Sun.
    const LX2 = ST.xrayRatio(sun.activity.rossby, -2) * 3.828e33;
    assert.ok(LX2 > 1e28, `β = −2 puts the Sun at ${LX2.toExponential(2)} erg/s, above its range`);
});

ok('the spin-down law: P0 at t = 0, the inverse of the age relation, monotone in age', () => {
    for (const tau of [10, 35, 150]) {
        near(ST.rotationPeriodDays(0, tau), ST.SPIN.P0.typical, 1e-12, 'P(0) = P0');
        for (const P of [2, 10, 40]) near(ST.rotationPeriodDays(ST.gyroAgeMyr(P, tau), tau), P, 1e-9 * P, `inverse at P ${P}, τ ${tau}`);
        let prev = 0;
        for (let t = 10; t < 13000; t *= 1.5) { const P = ST.rotationPeriodDays(t, tau); assert.ok(P > prev); prev = P; }
    }
    // A slower starter is always slower; a heavier (smaller-τ) star spins down later in P at fixed age... checked on the table.
    for (const age of [0.1, 1, 5]) {
        const r = ST.rotation(0.8, age);
        assert.ok(r.rangeDays[0] < r.periodDays && r.periodDays < r.rangeDays[1]);
    }
});

ok('the activity law is continuous at the saturation edge and saturates at 10^−3.13', () => {
    const sat = 10 ** -3.13;
    near(ST.xrayRatio(0.05), sat, 1e-18, 'saturated');
    near(ST.xrayRatio(0.13), sat, 1e-18, 'at the edge');
    near(ST.xrayRatio(0.13 * (1 + 1e-9)), sat, sat * 1e-8, 'just past it');
    near(ST.xrayRatio(1.3), sat * 10 ** -2.7, sat * 1e-12, 'one decade past, ×10^−2.70');
});

ok('refusals: no rotation above 1.25 M☉ or below 0.15 M☉, no Rossby number outside 0.09–1.36 M☉', () => {
    assert.equal(ST.rotation(1.4, 2).ok, false);
    assert.match(ST.rotation(1.4, 2).reason, /convection zone/);
    assert.equal(ST.rotation(0.1, 2).ok, false);
    assert.equal(ST.turnoverW11(0.05), null);
    assert.equal(ST.turnoverW11(1.5), null);
    const big = ST.describeStar(M.resolveStar({ teffK: 7500, massSun: 1.7, radiusSun: 1.8 }), { ageGyr: 1 });
    assert.ok(big.ok && !big.rotation.ok && !big.activity.ok, 'an A star is described without inventing a spin');
});

ok('spectral classes across the sequence', () => {
    const cases = [[40000, 'O'], [15000, 'B'], [9000, 'A'], [6500, 'F'], [5772, 'G'], [4500, 'K'], [3000, 'M'], [2566, 'M'], [1800, 'L']];
    for (const [t, L] of cases) assert.equal(ST.spectralClass(t).letter, L, `${t} K`);
    assert.equal(ST.spectralClass(5999).subclass, 0, 'the hot end of G is G0');
});

ok('MEASURED: rotation and the escape\'s XUV model agree on when saturation ends, within 1.6× for 0.3–1.0 M☉', () => {
    // Two independent routes: Barnes spin-down + Wright's Ro_sat vs Johnstone
    // et al. 2021's digitised curve. Recorded 2026-12-11: 0.35 M☉ 1.05 vs
    // 1.12 Gyr; 1.0 M☉ 0.044 vs 0.059. Below 0.2 M☉ they part (1.4 vs 2.0–2.7).
    for (const m of [0.3, 0.35, 0.5, 0.6, 0.8, 1.0]) {
        const a = ST.saturationEndGyr(m), b = xuvSaturationGyr(m);
        const r = Math.max(a / b, b / a);
        assert.ok(r < 1.6, `${m} M☉: rotation ${a.toFixed(3)} vs Johnstone ${b.toFixed(3)} Gyr (×${r.toFixed(2)})`);
    }
    const lo = ST.saturationEndGyr(0.15) / xuvSaturationGyr(0.15);
    assert.ok(lo < 0.7, `at 0.15 M☉ the rotation route ends saturation earlier (×${lo.toFixed(2)}) — recorded, not tuned`);
});

// ── S3 · swap the star ─────────────────────────────────────────────────────
{
    const { readFileSync } = await import('node:fs');
    const C = await import('../js/exoplanet/catalog.js');
    const cat = C.decodeCatalog(JSON.parse(readFileSync(new URL('../data/exoplanets/catalog.json', import.meta.url))));
    const earth = C.modelInputs(C.findPlanet(cat, 'Earth'));
    const hostOf = name => cat.stars.find(s => s.name === name);

    ok('swap presets: every preset is a real catalogue star with temperature, mass and radius', () => {
        for (const p of ST.STAR_PRESETS) {
            const h = hostOf(p.name);
            assert.ok(h && h.teffK > 0 && h.massSun > 0 && h.radiusSun > 0, p.name);
        }
        const t = ST.STAR_PRESETS.map(p => hostOf(p.name).teffK);
        assert.ok(new Set(ST.STAR_PRESETS.map(p => p.id)).size === ST.STAR_PRESETS.length, 'ids unique');
        assert.ok(Math.max(...t) > 7000 && Math.min(...t) < 2700, 'the presets span A to late M');
    });

    ok('keep the sunlight: the instellation is EXACTLY what it was (an identity), and the planet moves by √(L ratio)', () => {
        for (const p of ST.STAR_PRESETS) {
            const r = ST.swapStar(earth, hostOf(p.name), 'sunlight');
            assert.ok(r.ok, p.name);
            assert.ok(Math.abs(r.sNew / r.sOld - 1) < 1e-12, `${p.name}: S ${r.sNew} vs ${r.sOld}`);
            assert.equal(r.planet.periodDays, null, 'the year is re-derived by Kepler III from the new mass');
        }
        // negative control: keeping the orbit around a red dwarf is NOT the same light
        const orb = ST.swapStar(earth, hostOf('TRAPPIST-1'), 'orbit');
        assert.ok(orb.sNew / orb.sOld < 0.01 && orb.planet.aAU === earth.planet.aAU, 'keep-orbit keeps a and changes S');
    });

    ok('swapping the Sun for the catalogue Sun changes nothing but the period re-derivation', () => {
        const r = ST.swapStar(earth, hostOf('Sun'), 'sunlight');
        assert.ok(Math.abs(r.factor - 1) < 1e-12 && Math.abs(r.planet.aAU - earth.planet.aAU) < 1e-12);
        const a = M.assessPlanet(earth.planet, earth.star), b = M.assessPlanet(r.planet, r.star);
        assert.ok(Math.abs(a.climate.meanK - b.climate.meanK) < 1e-6, `${a.climate.meanK} vs ${b.climate.meanK}`);
    });

    ok('the age: the system keeps its own, unless that is past the new star\'s lifetime', () => {
        const k = ST.swapStar(earth, hostOf('HD 219134'), 'sunlight');
        assert.equal(k.star.ageGyr, 4.57); assert.equal(k.ageNote, 'system');
        const a = ST.swapStar(earth, hostOf('KELT-19 A'), 'sunlight');
        assert.ok(a.star.ageGyr < msLifetimeGyr(a.star.massSun), 'an A star is never older than its own life');
        assert.ok(['star', 'half-life'].includes(a.ageNote));
        assert.throws(() => ST.swapStar(earth, hostOf('Sun'), 'teleport'), /unknown swap mode/);
    });
}

// ── S2 · how the star is drawn ────────────────────────────────────────────
{
    const D = await import('../js/sun-disc.js');
    // transliterate the generated GLSL back to JS and run it against the kernel
    const js = ST.STAR_LIMB_GLSL
        .replace(/vec3 limbRGB[\s\S]*$/, '')
        .replace(/float (\w+)\(float (\w+), float (\w+), float (\w+)\)/, 'function $1($2, $3, $4)')
        .replace(/float /g, 'let ').replace(/\bexp\(/g, 'Math.exp(').replace(/\bpow\(/g, 'Math.pow(').replace(/\bmax\(/g, 'Math.max(');
    const ebRatio = new Function(`${js}; return ebRatio;`)();

    ok('the drawn limb law IS sun-disc.js\'s Eddington–Barbier law (GLSL transliterated and run)', () => {
        for (const T of [2516, 3200, 4700, 5772, 7500]) for (const l of D.LAMBDA_RGB_M) for (const mu of [0.02, 0.1, 0.3, 0.6, 1]) {
            const a = ebRatio(mu, l, T), b = D.limbDarkeningEB(mu, l, T);
            assert.ok(Math.abs(a / b - 1) < 1e-9, `${T} K ${l} μ=${mu}: ${a} vs ${b}`);
        }
        assert.deepEqual(ST.limbRGB(0.5, 5772), D.LAMBDA_RGB_M.map(l => D.limbDarkeningEB(0.5, l, 5772)));
    });

    ok('a cooler star darkens more and reddens at the limb; a uniform disc is the control', () => {
        const sun = ST.limbRGB(0.4, 5772), m = ST.limbRGB(0.4, 3000);
        assert.ok(m[1] < sun[1], 'an M dwarf is darker at μ = 0.4 than the Sun');
        assert.ok(sun[0] > sun[2] && m[0] > m[2], 'red holds up better than blue toward the limb');
        const flat = [1, 1, 1];
        assert.ok(!(flat[1] < sun[1]), 'negative control: an undarkened disc fails the first test');
    });

    ok('MEASURED: on the Sun the grey law over-darkens the limb ~9 % at μ = 0.5 (550 nm) — recorded, not tuned', () => {
        const model = D.limbDarkeningEB(0.5, 550e-9, 5772), obs = D.limbLuminanceNL(0.5);
        assert.ok(Math.abs(model - ST.LIMB_MODEL.measuredSun550.model) < 0.001, `model ${model}`);
        assert.ok(Math.abs(obs - ST.LIMB_MODEL.measuredSun550.observed) < 0.001, `observed ${obs}`);
        assert.ok(model < obs && obs / model < 1.12);
    });

    ok('starLook: spin and spots only where the laws reach; the Sun sits low, a young K dwarf high', () => {
        const look = (t, m, r, a) => { const st = M.resolveStar({ teffK: t, massSun: m, radiusSun: r }); return ST.starLook(st, ST.describeStar(st, { ageGyr: a })); };
        const sun = look(5772, 1, 1, 4.57), k = look(4699, 0.81, 0.78, 0.3), A = look(7500, 1.62, 1.83, 1), T1 = look(2516, 0.089, 0.121, 7.6);
        assert.ok(Math.abs(sun.spinDays - 26.08) < 0.1 && sun.spots > 0.15 && sun.spots < 0.35, JSON.stringify(sun));
        assert.ok(k.spinDays < 10 && k.spots > 0.6, JSON.stringify(k));
        assert.equal(A.spinDays, null); assert.equal(A.spots, null);
        assert.equal(T1.spinDays, null); assert.equal(T1.spots, null);
    });
}

console.log(`${n} passed`);
