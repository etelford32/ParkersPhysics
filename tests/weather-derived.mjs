import { readFileSync } from 'node:fs';
// tests/weather-derived.mjs — the rain-shaft kernel (js/weather-derived.js)
//
//   node tests/weather-derived.mjs
//
// Closed forms against textbook values and against a numerical integration
// of the exact single-drop ODE; the GLSL twin transliterated back to JS and
// run against the functions; and negative controls that must fail.
import assert from 'node:assert/strict';
import * as W from '../js/weather-derived.js';
import { dewPointC } from '../js/composite-indices.js';

let n = 0;
const ok = (msg) => { n++; console.log(`  ✓ ${msg}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

console.log('weather-derived');

// ── 1. Cloud base ────────────────────────────────────────────────────────────
near(W.ESPY_M_PER_K, 125, 1e-9, 'Espy 125 m/K is derived from the two lapse rates');
near(W.lclKm(30, 20) * 1000, 1250, 1e-9, 'LCL at T=30, Td=20');
near(W.lclKm(10, 10), 0, 0, 'saturated air: base on the ground');
near(W.cloudBaseKm(25, 99.9), W.BASE_MIN_KM, 1e-12, 'base floored');
near(W.cloudBaseKm(45, 5), W.BASE_MAX_KM, 1e-12, 'base capped');
assert.ok(Number.isNaN(W.lclKm(NaN, 3)), 'a gap stays a gap');
ok('LCL (Espy) — 1250 m at 30/20 °C, clamped to the drawable band, NaN in → NaN out');

// ── 2. Wet bulb + phase ──────────────────────────────────────────────────────
near(W.wetBulbC(20, 50), 13.7, 0.1, 'Stull 2011 worked example (20 °C, 50 % → 13.7 °C)');
assert.ok(W.wetBulbC(2, 40) < 0, 'dry +2 °C air has a sub-zero wet bulb (snow can fall above freezing)');
assert.equal(W.phaseOf(-2), 'snow'); assert.equal(W.phaseOf(0.7), 'mixed'); assert.equal(W.phaseOf(5), 'rain');
assert.equal(W.phaseOf(W.wetBulbC(2, 40)), 'snow');
ok('wet bulb and phase — snow at a dry +2 °C, the canonical case a 2 m T rule gets wrong');

// ── 3. Drops ─────────────────────────────────────────────────────────────────
near(W.medianDropMm(1), 3.67 / 4.1, 1e-12, 'Marshall–Palmer D0 at 1 mm/h');
assert.ok(W.medianDropMm(25) > W.medianDropMm(1), 'heavier rain, bigger drops');
near(W.fallSpeedMs(1), 3.778, 1e-12, 'Atlas–Ulbrich v(1 mm)');
const G10 = W.growthG(10);
assert.ok(G10 > 7e-11 && G10 < 1.1e-10, `G(10 °C) ≈ 0.9e-10 m²/s (Rogers & Yau), got ${G10}`);
assert.ok(W.growthG(25) > W.growthG(0), 'G grows with temperature');
const f1 = W.ventilation(1);
assert.ok(f1 > 3 && f1 < 7, `ventilation of a 1 mm drop is several-fold, got ${f1}`);
ok('drop size, fall speed, G, ventilation — on their textbook magnitudes');

// ── 4. The closed form against the exact ODE ─────────────────────────────────
// Cases chosen across the climate: humid tropics, temperate showers, a dry
// desert afternoon. The VERDICT (ground vs virga) must agree everywhere and
// the evaporation depth must agree within 35 % where both find one — MEASURED
// (worst 29 %, the closed form evaporates a little slower: ventilation as a
// pure power law of r drops the 0.78 floor, and S is the linear term).
const CASES = [
    [30, 40, 0.5], [35, 20, 0.2], [30, 40, 5], [20, 85, 2], [15, 60, 1],
    [35, 15, 1], [25, 70, 10], [28, 30, 0.3], [32, 25, 2], [10, 70, 0.5], [38, 12, 4],
];
let worst = 0;
for (const [t, rh, R] of CASES) {
    const p = W.shaftProfile({ tC: t, rhPct: rh, rateMmH: R });
    const num = W.evaporationByIntegration(t, rh, R, p.baseKm);
    const numVirga = Number.isFinite(num.evapDepthKm);
    assert.equal(p.virga, numVirga, `verdict at ${t}/${rh}/${R}: closed ${p.virga} vs exact ${numVirga}`);
    if (numVirga) worst = Math.max(worst, Math.abs(p.evapDepthKm / num.evapDepthKm - 1));
    else near(p.groundMassFrac, num.groundMassFrac, 0.15, `ground mass ${t}/${rh}/${R}`);
}
assert.ok(worst < 0.35, `evaporation depth within 35 % of the exact ODE (worst ${worst.toFixed(3)})`);
ok(`closed form vs exact ODE: every virga/ground verdict agrees; depth worst ${(worst * 100).toFixed(0)} %`);

// ── 5. Virga is decided by DRYNESS, and the profile is monotone ──────────────
const dry   = W.shaftProfile({ tC: 35, rhPct: 15, rateMmH: 1 });
const moist = W.shaftProfile({ tC: 22, rhPct: 85, rateMmH: 1 });
assert.ok(dry.virga && !dry.reachesGround, 'dry desert light rain is virga');
assert.ok(moist.reachesGround && moist.groundMassFrac > 0.9, 'humid rain reaches the ground almost intact');
assert.equal(W.shaftProfile({ tC: 22, rhPct: 100, rateMmH: 1 }).evapDepthKm, Infinity, 'saturated: no evaporation');
let prev = 1;
for (let d = 0; d <= dry.evapDepthKm * 1.2; d += 0.05) {
    const m = W.survivingMass(d, dry.evapDepthKm);
    assert.ok(m <= prev + 1e-12 && m >= 0, 'mass falls monotonically');
    prev = m;
}
near(W.survivingMass(0, 2), 1, 0, 'all mass at the base');
near(W.survivingMass(2, 2), 0, 0, 'none at the evaporation depth');
// Heavier rain survives deeper in the same air.
assert.ok(W.evaporationDepthKm(30, 40, 5, 1.8) > W.evaporationDepthKm(30, 40, 0.5, 1.8), 'bigger drops last longer');
// NEGATIVE CONTROL: any rule that decides virga from the cloud-base height
// alone (the plan's first sketch, "evaporation length ∝ T − T_d") sees these
// two columns as identical — same T, same RH, same base — and must get one
// of them wrong. Drop size is what separates them.
const heavyDry = W.shaftProfile({ tC: 35, rhPct: 15, rateMmH: 25 });
near(heavyDry.baseKm, dry.baseKm, 0, 'same air, same base');
assert.ok(dry.virga && heavyDry.reachesGround, 'a desert drizzle is virga; a downpour in the same air reaches the ground');
for (const threshold of [0.5, 1, 2, 3, 4, 5]) {
    const baseOnly = (p) => p.baseKm > threshold;
    assert.ok(baseOnly(dry) !== dry.virga || baseOnly(heavyDry) !== heavyDry.virga,
        `a base-height rule (virga above ${threshold} km) gets one of them wrong — control`);
}
ok('virga is decided by dryness AND drop size; mass falls monotonically; a base-height-only rule fails the control');

// ── 6. Extinction ────────────────────────────────────────────────────────────
near(W.EXTINCTION_MASS_EXP, (2 - W.DROP.vB) / 3, 1e-15, 'm^((2−b)/3) derived');
assert.equal(W.extinctionPerKm(0.001), 0, 'below the floor nothing is drawn');
assert.ok(W.extinctionPerKm(1, 1) > W.extinctionPerKm(1, 0), 'snow is more opaque than rain at one rate');
assert.ok(W.shaftExtinctionPerKm(5, 0, 0.5) < W.extinctionPerKm(5, 0), 'evaporating rain thins');
assert.equal(W.shaftExtinctionPerKm(5, 0, 0), 0, 'evaporated rain is invisible');
assert.ok(W.hydrometeorFallMs(2, 1) < W.hydrometeorFallMs(2, 0), 'snow falls slower, so its shaft leans further');
ok('extinction and fall speed by phase');

// ── 7. The GLSL twin, transliterated ─────────────────────────────────────────
let js = W.PRECIP_SHAFT_GLSL
    .replace(/\bfloat\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, name, args) =>
        `function ${name}(${args.replace(/\bfloat\s+/g, '')}) {`)
    .replace(/\bfloat\s+/g, 'let ')
    .replace(/\b(log|exp|sqrt|pow|atan|max|min)\(/g, 'Math.$1(')
    .replace(/\bclamp\(/g, '__clamp(')
    .replace(/\bsmoothstep\(/g, '__smooth(');
const names = [...W.PRECIP_SHAFT_GLSL.matchAll(/\bfloat\s+(pd\w+)\s*\(/g)].map((m) => m[1]);
assert.ok(names.length >= 10, 'GLSL functions found');
const SMOOTH = 'const __smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };';
const G = new Function(`const __clamp = (x, a, b) => Math.min(Math.max(x, a), b); ${SMOOTH}
${js}; return { ${names.join(', ')} };`)();
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);
for (let i = 0; i < 300; i++) {
    const t  = -15 + 50 * ((i * 0.6180339887) % 1);
    const rh = 8 + 91 * ((i * 0.4142135623) % 1);
    const R  = 0.05 + 30 * Math.pow((i * 0.7548776662) % 1, 2);
    assert.ok(Math.abs(G.pdDewPointC(t, rh) - dewPointC(t, rh)) < 1e-9, 'dew point');
    const base = W.cloudBaseKm(t, rh);
    near(G.pdCloudBaseKm(t, rh), base, 1e-9, 'base');
    near(G.pdWetBulbC(t, rh), W.wetBulbC(t, rh), 1e-9, 'wet bulb');
    near(G.pdSnowFraction(W.wetBulbC(t, rh)), W.snowFraction(W.wetBulbC(t, rh)), 1e-12, 'snow fraction');
    assert.ok(rel(G.pdMedianDropMm(R), W.medianDropMm(R)) < 1e-8, 'D0');
    assert.ok(rel(G.pdGrowthG(t), W.growthG(t)) < 1e-7, 'G');
    const e = W.evaporationDepthKm(t, rh, R, base);
    if (Number.isFinite(e)) assert.ok(rel(G.pdEvapDepthKm(t, rh, R, base), e) < 1e-6, `evap depth ${t}/${rh}/${R}`);
    else assert.ok(G.pdEvapDepthKm(t, rh, R, base) >= 1e5, 'saturated sentinel');
    for (const d of [0, 0.3, 1, 2.5]) {
        if (Number.isFinite(e)) near(G.pdSurvivingMass(d, e), W.survivingMass(d, e), 1e-7, 'mass');
    }
    const sf = W.snowFraction(W.wetBulbC(t, rh));
    assert.ok(rel(G.pdFallMs(R, sf), W.hydrometeorFallMs(R, sf)) < 1e-7, 'fall speed');
    assert.ok(rel(G.pdShaftExtinctionPerKm(R, sf, 0.4), W.shaftExtinctionPerKm(R, sf, 0.4)) < 1e-7, 'extinction');
    const deck = W.lowDeckKm(t, rh);
    near(G.pdLowDeckTopKm(G.pdCloudBaseKm(t, rh)), deck.top, 1e-9, 'deck top');
    for (const z of [0, deck.base - 0.05, deck.base + 0.03, deck.base + 0.5, deck.top - 0.2, deck.top + 0.1]) {
        near(G.pdLowDeckProfile(z, deck.base, deck.top), W.lowDeckProfile(z, deck.base, deck.top), 1e-9, 'deck profile');
    }
}
// NEGATIVE CONTROL: a GLSL copy with a typed constant drifts and is caught.
const drifted = new Function(`const __clamp = (x, a, b) => Math.min(Math.max(x, a), b); ${SMOOTH}
${js.replace('0.125000000', '0.130000000')}; return pdCloudBaseKm;`)();
assert.ok(Math.abs(drifted(30, 40) - W.cloudBaseKm(30, 40)) > 1e-3, 'a retyped Espy constant is caught');
assert.ok(W.CLOUD_BASE_GLSL.length > 0 && W.PRECIP_SHAFT_GLSL.startsWith(W.CLOUD_BASE_GLSL),
    'the shafts and the cloud march read ONE cloud-base GLSL');
ok('the shader kernel IS the JS kernel (300 samples); a drifted constant is caught');

// ── 7b. The low deck stands on the LCL ───────────────────────────────────────
{
    near(W.LOW_DECK_DEPTH_KM, 1.6, 1e-12, 'deck depth is the étage table\'s, not typed');
    for (const [t, rh] of [[35, 15], [26, 65], [10, 95], [-5, 80]]) {
        const d = W.lowDeckKm(t, rh);
        near(d.base, W.cloudBaseKm(t, rh), 1e-12, 'deck base IS the shaft base');
        assert.equal(W.lowDeckProfile(d.base - 0.01, d.base, d.top), 0, 'no low cloud below the LCL');
        assert.equal(W.lowDeckProfile(d.base + W.BASE_EDGE_KM, d.base, d.top), 1, 'full deck just above the edge');
        assert.equal(W.lowDeckProfile(d.top + 0.01, d.base, d.top), 0, 'nothing above the top');
    }
    // NEGATIVE CONTROL: the fixed 0.4–2.0 km deck in desert air (LCL 3.8 km)
    // puts its whole body inside the dry sub-cloud layer the rain shaft
    // evaporates through — cloud where the kernel says the air is clear.
    const desert = W.lowDeckKm(35, 15);
    const fixedMid = 1.2;
    assert.ok(fixedMid < desert.base - 2, 'the fixed deck sits kilometres under the desert LCL');
    assert.equal(W.lowDeckProfile(fixedMid, desert.base, desert.top), 0, 'the LCL deck is clear there');
}
ok('the low deck stands on the LCL; the fixed deck in desert air is the control');

// ── 7c. An observed cloud top outranks the LCL ───────────────────────────────
{
    const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    // The march's cover in one column: the low deck times the observed-top cap.
    const drawn = (base, top) => {
        const deckTop = base + W.LOW_DECK_DEPTH_KM;
        let peak = 0, lowest = null;
        for (let z = 0; z <= 8; z += 0.01) {
            const c = W.lowDeckProfile(z, base, deckTop) * (1 - smooth(top - W.OBS_TOP_FADE_KM, top + 0.35, z));
            if (c > peak) peak = c;
            if (lowest === null && c > 0.3) lowest = z;
        }
        return { peak, lowest };
    };
    const lcl = W.cloudBaseKm(35, 15);                       // desert, 3.81 km
    assert.equal(W.reconcileLowBase(lcl, -1, 1).base, lcl, 'no IR top: the LCL');
    assert.equal(W.reconcileLowBase(lcl, 2, 0).base, lcl, 'no confidence: the LCL');
    const consistent = W.reconcileLowBase(lcl, 6, 1);
    assert.ok(!consistent.conflict && consistent.base === lcl, 'a top above the LCL deck keeps the LCL');
    const r = W.reconcileLowBase(lcl, 2, 1);
    assert.ok(r.conflict, 'a 2 km top under a 3.8 km LCL is a conflict');
    near(r.base, 2 - W.OBS_TOP_FADE_KM, 1e-12, 'base sits the fade under the observed top');
    const half = W.reconcileLowBase(lcl, 2, 0.5).base;
    assert.ok(half > r.base && half < lcl, 'a feathered edge relaxes toward the LCL');
    near(W.reconcileLowBase(lcl, 0.6, 1).base, W.BASE_MIN_KM, 1e-12, 'fog: floored at the drawable minimum');
    // The observed cloud is DRAWN once reconciled…
    const rec = drawn(r.base, 2);
    assert.ok(rec.peak > 0.5 && rec.lowest >= r.base && rec.lowest < 2, `reconciled: cloud under the 2 km top (lowest ${rec.lowest})`);
    // …NEGATIVE CONTROL: the cap-only rule deletes it.
    assert.ok(drawn(lcl, 2).peak < 1e-9, 'cap only: the LCL deck above the observed top draws nothing');
    // The shader's copy is the kernel's.
    for (const [b, t, c] of [[lcl, 2, 1], [lcl, 2, 0.3], [lcl, 6, 1], [0.5, 0.3, 1], [1.2, -1, 1], [2, 2.5, 0]]) {
        near(G.pdReconciledBaseKm(b, t, c), W.reconcileLowBase(b, t, c).base, 1e-12, `GLSL reconcile ${b}/${t}/${c}`);
    }
}
ok('an observed cloud top outranks the LCL; cap-only deletes the observed cloud (the control)');

// ── 7d. The shaft profile hangs from the reconciled base ─────────────────────
{
    const col = { tC: 35, rhPct: 15, rateMmH: 4 };
    const plain = W.shaftProfile(col);
    assert.equal(plain.baseKm, plain.lclBaseKm, 'no observation: the shaft hangs from the LCL exactly');
    assert.equal(plain.obsConflict, false);
    const obs = W.shaftProfile({ ...col, topKm: 2.0, conf: 1 });
    assert.ok(Math.abs(obs.baseKm - 1.1) < 1e-12, `under a 2 km top the base is 1.1 km (${obs.baseKm})`);
    assert.equal(obs.lclBaseKm, plain.lclBaseKm);
    assert.equal(obs.obsConflict, true);
    // The base is the one reconcileLowBase draws — one rule for cloud and shaft.
    assert.equal(obs.baseKm, W.reconcileLowBase(plain.lclBaseKm, 2.0, 1).base);
    // The evaporation runs over the shorter column in the layer saturated at
    // that base (7e), not on the 2 m RH.
    assert.equal(obs.evapRhPct, W.subCloudRhPct(col.tC, col.rhPct, obs.baseKm, obs.lclBaseKm));
    assert.equal(obs.evapDepthKm, W.evaporationDepthKm(col.tC, obs.evapRhPct, col.rateMmH, obs.baseKm));
    assert.equal(plain.evapRhPct, col.rhPct, 'no observation: the measured 2 m RH');
    const high = W.shaftProfile({ ...col, topKm: 6.0, conf: 1 });
    assert.equal(high.baseKm, plain.baseKm, 'a top above the LCL deck leaves the shaft on the LCL');
}
ok('the shaft profile hangs from the reconciled base');

// ── 7e. Under a lowered base the rain evaporates in air saturated AT it ────────
{
    // The closed form assumes S = 0 at the base; its reference ODE is a
    // well-mixed layer. Both hold only if the layer is saturated at the drawn
    // base — subCloudRhPct is that humidity. S at the base of that layer:
    const sBase = (t, rh, base) => {
        const td = dewPointC(t, rh);
        return W.satVaporPa(td - W.DEW_LAPSE_K_PER_KM * base) / W.satVaporPa(t - W.DRY_LAPSE_K_PER_KM * base) - 1;
    };
    const lcl = W.cloudBaseKm(35, 15);
    const rhFix = W.subCloudRhPct(35, 15, 1.1, lcl);
    assert.ok(Math.abs(sBase(35, rhFix, 1.1)) < 1e-9, `the layer is saturated at the drawn base (S ${sBase(35, rhFix, 1.1)})`);
    // NEGATIVE CONTROL: the 2 m RH leaves the drawn base 76 % sub-saturated.
    assert.ok(sBase(35, 15, 1.1) < -0.5, `control: the 2 m air is dry at the drawn base (S ${sBase(35, 15, 1.1).toFixed(2)})`);
    // Identities: no conflict ⇒ the measured RH; the inverse of the Espy base;
    // never drier than measured.
    assert.equal(W.subCloudRhPct(25, 50, W.cloudBaseKm(25, 50), W.cloudBaseKm(25, 50)), 50);
    for (const [t, rh] of [[25, 50], [10, 80], [30, 30], [0, 60]]) {
        near(W.saturatedAtBaseRhPct(t, W.cloudBaseKm(t, rh)), rh, 1e-9, `Espy inverse ${t}/${rh}`);
    }
    assert.ok(W.subCloudRhPct(25, 99, 0.15, 0.2) >= 99, 'never drier than measured');

    // Closed form vs its exact ODE on CONFLICTED columns (an observed top
    // below the LCL): depth within the section-4 bound everywhere; verdicts
    // agree except where the closed form puts the evaporation depth within
    // 20 % of the base (the marginal cases, measured 3–15 %).
    let n = 0, worstFix = 0, worstOld = 0, marginal = 0;
    for (const t of [5, 15, 25, 35]) for (const rh of [10, 20, 35, 50]) for (const R of [0.3, 1, 4, 15]) for (const top of [1.2, 2, 2.8]) {
        const lb = W.cloudBaseKm(t, rh), rec = W.reconcileLowBase(lb, top, 1);
        if (!rec.conflict) continue;
        n++;
        const b = rec.base, rhN = W.subCloudRhPct(t, rh, b, lb);
        const cf = W.evaporationDepthKm(t, rhN, R, b), od = W.evaporationByIntegration(t, rhN, R, b);
        if (Number.isFinite(od.evapDepthKm)) worstFix = Math.max(worstFix, Math.abs(cf / od.evapDepthKm - 1));
        if ((cf < b) !== Number.isFinite(od.evapDepthKm)) {
            assert.ok(Math.abs(cf / b - 1) < 0.2, `verdict differs only at the margin (${t}/${rh}/${R}/${top}: ${cf.toFixed(2)} vs base ${b.toFixed(2)})`);
            marginal++;
        }
        const cfO = W.evaporationDepthKm(t, rh, R, b), odO = W.evaporationByIntegration(t, rh, R, b);
        if (Number.isFinite(odO.evapDepthKm)) worstOld = Math.max(worstOld, Math.abs(cfO / odO.evapDepthKm - 1));
    }
    assert.ok(n > 100, `conflicted columns swept (${n})`);
    assert.ok(worstFix < 0.35, `fixed: closed form within 35 % of its ODE (worst ${(worstFix * 100).toFixed(0)} %)`);
    // NEGATIVE CONTROL: the 2 m RH under the lowered base misses its own ODE
    // by more than the closed form's known error (measured 157 %).
    assert.ok(worstOld > 1.0, `control: the 2 m RH misses its own ODE (worst ${(worstOld * 100).toFixed(0)} %)`);
    ok(`under a lowered base the layer is saturated at it: closed form vs ODE worst ${(worstFix * 100).toFixed(0)} % (2 m RH: ${(worstOld * 100).toFixed(0)} %), ${marginal}/${n} marginal verdicts`);
}

// GLSL twin of the sub-cloud humidity.
{
    const lcl = W.cloudBaseKm(35, 15);
    for (const [t, rh, b, l] of [[35, 15, 1.1, lcl], [35, 15, lcl, lcl], [5, 40, 0.3, 1.0], [20, 90, 0.2, 0.25]]) {
        assert.ok(Math.abs(G.pdSubCloudRhPct(t, rh, b, l) - W.subCloudRhPct(t, rh, b, l)) < 1e-9, `GLSL sub-cloud RH ${t}/${rh}/${b}`);
    }
}
ok('the GLSL sub-cloud humidity matches the JS');

// ── 7f. The decal path: shafts leave the DRAWN shell, evaporate from the cloud base ─
{
    const dry = { tC: 35, rhPct: 15, rateMmH: 1 }, moist = { tC: 26, rhPct: 65, rateMmH: 8 };
    // A shell ABOVE the LCL: drawn from the shell, falls through cloud, and
    // evaporates exactly as the 3-D path's shaft does from the LCL.
    for (const c of [dry, moist]) {
        const vol = W.shaftProfile(c), dec = W.shaftProfile({ ...c, drawnBaseKm: 4.5 });
        assert.ok(vol.lclBaseKm < 4.5, 'the composite shell sits above both bases');
        assert.equal(dec.drawnTopKm, 4.5, 'drawn from the shell');
        assert.equal(dec.baseKm, vol.baseKm, 'evaporates from the LCL below the shell');
        assert.equal(dec.evapDepthKm, vol.evapDepthKm, 'with the 3-D path\'s evaporation');
        assert.equal(dec.virga, vol.virga);
        assert.equal(vol.drawnTopKm, vol.baseKm, 'the 3-D path draws from its base');
    }
    // A shell BELOW the LCL (the split low shell under desert air): the layer
    // is saturated at the shell — the volumetric path's lowered-base rule.
    const low = W.shaftProfile({ ...dry, drawnBaseKm: 1.2 });
    assert.equal(low.baseKm, 1.2);
    assert.ok(Math.abs(low.evapRhPct - W.subCloudRhPct(35, 15, 1.2, low.lclBaseKm)) < 1e-12);
    assert.ok(low.evapRhPct > 15, 'never the dry 2 m air under a low shell');
    // NEGATIVE CONTROL: the 3-D law's top (the LCL) is not the drawn shell.
    assert.ok(Math.abs(W.shaftProfile(dry).drawnTopKm - 4.5) > 0.5, 'control: the LCL top misses the shell');
}
ok('the decal path draws from the shell and evaporates from the cloud base');

// ── 7g. The decal shells are BENT to the cloud base ─────────────────────────
{
    const A = await import('../js/atmo-scale.js');
    const L = A.DECK_ALTITUDE_KM;
    // With the LCL at the fixed deck's base, the bent split shell IS the old shell.
    const air = [[35, 15], [26, 65], [5, 90], [-10, 70], [30, 40]];
    for (const [t, rh] of air) {
        const lcl = W.cloudBaseKm(t, rh);
        const split = W.decalShellAltKm({ tC: t, rhPct: rh, mode: 'split' });
        near(split, Math.min(lcl + W.LOW_DECK_DEPTH_KM / 2, W.DECAL_LOW_CEIL_KM), 1e-12, 'split shell = deck centroid on the LCL');
        assert.ok(split < L.mid.mid, 'the split low shell stays under the mid shell');
        // Composite: all-low cover sinks to the low height; no low cover stays at 4.5.
        near(W.decalShellAltKm({ tC: t, rhPct: rh, low: 0.8 }), split, 1e-12, 'all-low composite = the low height');
        near(W.decalShellAltKm({ tC: t, rhPct: rh, mid: 0.5, high: 0.5 }), L.mid.mid, 0, 'no low cover: the mid centroid');
        const half = W.decalShellAltKm({ tC: t, rhPct: rh, low: 0.5, mid: 0.5 });
        near(half, 0.5 * (L.mid.mid + split), 1e-12, 'half low: halfway');
        // The faded EDGE of a rain area: cover → 0 but still raining (a rain
        // rate at the 0.02 mm/h floor rides cover ~0.002). The share is a
        // ratio and holds there; a 0.02 cover cut-off dropped that edge back
        // to 4.5 km and hung its rain from the old shell (caught by the
        // browser gate) — kept here as the negative control.
        near(W.decalShellAltKm({ tC: t, rhPct: rh, low: 0.002 }), split, 1e-12, 'thin all-low cover still bends');
        if (rh >= 40) assert.ok(L.mid.mid - split > 1, 'control: a 0.02 cut-off would have stood that edge kilometres up, at 4.5 km');
        // bend off and an empty buffer are the old fixed shells exactly.
        near(W.decalShellAltKm({ tC: t, rhPct: rh, mode: 'split', bend: false }), L.low.mid, 0, 'bend off: 1.2 km');
        near(W.decalShellAltKm({ tC: t, rhPct: rh, low: 1, bend: false }), L.mid.mid, 0, 'bend off: 4.5 km');
        // The shafts on the decal path hang from the same shell.
        const p = W.shaftProfile({ tC: t, rhPct: rh, rateMmH: 2, decal: { mode: 'split' } });
        near(p.drawnTopKm, split, 1e-12, 'shaft top = the bent shell');
    }
    near(W.decalShellAltKm({ tC: 20, rhPct: 0, low: 1 }), L.mid.mid, 0, 'empty buffer: fixed');
    near(W.decalShellAltKm({ tC: 20, rhPct: 0, mode: 'split' }), L.low.mid, 0, 'empty buffer: fixed');
    near(W.decalShellAltKm({ tC: 12, rhPct: 100, mode: 'split' }), L.low.mid - 0.4 + W.BASE_MIN_KM, 1e-12, 'saturated: base at the fog floor');
    // The radius law is atmo-scale's.
    for (const [a, e] of [[1.2, 10], [4.5, 55], [0.3, 30]]) near(W.decalRadius(a, e), A.radiusForAltitude(a, e), 1e-15, 'radius law');
    // NEGATIVE CONTROL: the fixed split shell in desert air sits km below the
    // cloud base, inside the dry layer the rain evaporates in.
    const lclDry = W.cloudBaseKm(35, 15);
    assert.ok(lclDry - L.low.mid > 2, `control: the fixed shell is ${(lclDry - L.low.mid).toFixed(1)} km under the desert cloud base`);
    // GLSL twin.
    for (let i = 0; i < 400; i++) {
        const t = -20 + 55 * ((i * 0.618) % 1), rh = 100 * ((i * 0.414) % 1);
        const lo = (i * 0.754) % 1, mi = (i * 0.31) % 1 * (i % 3 === 0 ? 0 : 1), hi = (i * 0.17) % 1 * (i % 5 === 0 ? 0 : 1);
        for (const [mode, m] of [['split', 0], ['composite', 1]]) for (const bend of [0, 1]) {
            near(G.pdDecalShellAltKm(t, rh, lo, mi, hi, m, bend),
                W.decalShellAltKm({ tC: t, rhPct: rh, low: lo, mid: mi, high: hi, mode, bend: !!bend }), 1e-9, 'GLSL decal shell');
        }
    }
    near(G.pdDecalRadius(2.1, 33), W.decalRadius(2.1, 33), 1e-12, 'GLSL radius');
}
ok('the decal shells stand on the cloud base (split at its centroid, composite by low share); bend off is the old shells exactly');

// ── 7h. The underside of a deck ─────────────────────────────────────────────
{
    // Two-stream identities: T(0) = 1, T falls monotonically, T + R = 1 by
    // construction, and the large-τ limit is 1/(¾(1−g)τ).
    near(W.diffuseTransmission(0), 1, 0, 'a clear slab transmits everything');
    let prev = 2;
    for (let tau = 0; tau <= 200; tau += 0.5) {
        const T = W.diffuseTransmission(tau);
        assert.ok(T < prev && T > 0, 'T falls monotonically and stays positive');
        prev = T;
    }
    const big = 1e5;
    assert.ok(Math.abs(W.diffuseTransmission(big) * 0.75 * (1 - W.DECK_OPTICS.g) * big - 1) < 1e-3, 'large-τ limit');
    // The dimming is min(1, T/R): a wisp is not dimmed, an overcast deck is,
    // and it is continuous where T = R (τ at which T = ½).
    assert.equal(W.cloudBaseDimming(0), 1);
    assert.equal(W.cloudBaseDimming(0.1), 1, 'a wisp keeps its colour');
    const full = W.cloudBaseDimming(1);
    const T1 = W.diffuseTransmission(W.DECK_OPTICS.tauFull);
    near(full, T1 / (1 - T1), 1e-12, 'an overcast deck is darker by T/R');
    assert.ok(full > 0.2 && full < 0.4, `overcast base ~0.3 of its top (${full})`);
    const tauHalf = 1 / (0.75 * (1 - W.DECK_OPTICS.g));            // T = ½ exactly
    const cHalf = tauHalf / W.DECK_OPTICS.tauFull;
    near(W.cloudBaseDimming(cHalf - 1e-9), 1, 1e-6, 'continuous at T = R (below)');
    near(W.cloudBaseDimming(cHalf + 1e-9), 1, 1e-6, 'continuous at T = R (above)');
    let p2 = 2;
    for (let c = 0; c <= 1.0001; c += 0.01) {
        const d = W.cloudBaseDimming(c);
        assert.ok(d <= p2 + 1e-15 && d > 0 && d <= 1, 'dimming never brightens and falls with cover');
        p2 = d;
    }
    // NEGATIVE CONTROL: a constant darkening (the "just make the base
    // darker" rule) dims a wisp as much as an overcast deck; the two-stream
    // law tells them apart by a factor > 3.
    const constant = () => 0.5;
    assert.equal(constant(0.1), constant(1), 'a constant rule cannot tell thin from thick');
    assert.ok(W.cloudBaseDimming(0.1) / W.cloudBaseDimming(1) > 3, 'the law can');
    // The GLSL twin, transliterated.
    const gjs = W.CLOUD_UNDERSIDE_GLSL
        .replace(/\bfloat\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, name, args) =>
            `function ${name}(${args.replace(/\bfloat\s+/g, '')}) {`)
        .replace(/\bfloat\s+/g, 'let ')
        .replace(/\bclamp\(/g, '__clamp(');
    const GU = new Function(`const __clamp = (x, a, b) => Math.min(Math.max(x, a), b);
${gjs}; return pdCloudBaseDimming;`)();
    for (let i = 0; i <= 400; i++) {
        const c = -0.1 + 1.2 * i / 400;
        near(GU(c), W.cloudBaseDimming(c), 1e-9, `GLSL dimming at ${c}`);
    }
    assert.ok(!/\bpdCloudBaseKm\b/.test(W.CLOUD_UNDERSIDE_GLSL), 'the fragment twin carries no LCL code');
}
ok('a deck seen from below is darker by its two-stream T/R; a wisp is not');

// ── 7i. The mid / high shells follow the observed top ───────────────────────
{
    const A = await import('../js/atmo-scale.js');
    // Nothing observed (or no confidence, or bend off) ⇒ EXACTLY the fixed altitude.
    for (const deck of ['mid', 'high']) {
        assert.equal(W.deckShellAltKm({ deck }), A.DECK_ALTITUDE_KM[deck].mid);
        assert.equal(W.deckShellAltKm({ deck, topKm: 4, conf: 0 }), A.DECK_ALTITUDE_KM[deck].mid);
        assert.equal(W.deckShellAltKm({ deck, topKm: 4, conf: 1, bend: false }), A.DECK_ALTITUDE_KM[deck].mid);
        // A top far above the deck does not touch it (the cap is above it).
        near(W.deckShellAltKm({ deck: 'mid', topKm: 12, conf: 1 }), A.DECK_ALTITUDE_KM.mid.mid, 1e-9, 'mid under a high top');
    }
    // The free centroid is the deck's own symmetric profile's centre.
    near(W.DECK_FREE.mid.km, 0.5 * (A.DECK_ALTITUDE_KM.mid.base + A.DECK_ALTITUDE_KM.mid.top), 1e-3, 'mid free centroid');
    near(W.DECK_FREE.high.km, 0.5 * (A.DECK_ALTITUDE_KM.high.base + A.DECK_ALTITUDE_KM.high.top), 1e-3, 'high free centroid');
    // A cap inside the deck pulls the shell UNDER the observed top, and it
    // follows the top as it rises; the shell never stands above the cap's
    // top edge while the deck is substantial.
    let prev = -Infinity;
    for (const t of [3.5, 4, 4.5, 5, 5.5, 6]) {
        const z = W.deckShellAltKm({ deck: 'mid', topKm: t, conf: 1 });
        assert.ok(z < t && z > prev, `mid shell under and following a ${t} km top (${z})`);
        prev = z;
    }
    assert.ok(W.deckShellAltKm({ deck: 'high', topKm: 8, conf: 1 }) < 8, 'cirrus comes down to an 8 km top');
    // The quadrature converges: the centroid at n = 96 matches a fine reference.
    const fine = (deck, top) => { let m = 0, mz = 0; const N = 20000, a = W.DECK_QUAD.fromKm, b = W.DECK_QUAD.toKm;
        for (let i = 0; i < N; i++) { const z = a + (i + 0.5) * (b - a) / N, p = W.marchDeckDensity(z, deck, top, 1); m += p; mz += p * z; }
        return mz / m; };
    for (const [deck, top] of [['mid', 4], ['mid', 5.5], ['high', 9], ['high', 12]])
        near(W.deckCentroid(deck, top, 1).km, fine(deck, top), 0.01, `${deck} centroid at ${top} km converged`);
    // NEGATIVE CONTROL: the fixed shell ignores the observation — at a
    // 3.5 km top it stands > 1 km above the cloud the march draws.
    assert.ok(A.DECK_ALTITUDE_KM.mid.mid - W.deckShellAltKm({ deck: 'mid', topKm: 3.5, conf: 1 }) > 1, 'the fixed mid shell is the control');
    // The march reads the SAME cap + anvil constants (source text).
    const cv = readFileSync(new URL('../js/cloud-volume.js', import.meta.url), 'utf8');
    assert.ok(/MARCH_CAP\.aboveKm/.test(cv) && /MARCH_CAP\.anvilFromKm/.test(cv) && /MARCH_CAP\.anvilGain/.test(cv), 'the march interpolates MARCH_CAP');
    assert.ok(!/col\.topKm \+ 0\.35|smoothstep\(7\.0, 13\.0/.test(cv), 'no retyped cap/anvil constants in the march');
    // The GLSL twin (loops over a fixed count), transliterated.
    const djs = W.DECK_SHELL_GLSL
        .replace(/\bfloat\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, name, args) => `function ${name}(${args.replace(/\bfloat\s+/g, '')}) {`)
        .replace(/\bint\s+/g, 'let ')
        .replace(/\bfloat\(/g, 'Number(')
        .replace(/\bfloat\s+/g, 'let ')
        .replace(/\b(abs|max|min)\(/g, 'Math.$1(')
        .replace(/\bclamp\(/g, '__clamp(')
        .replace(/\bsmoothstep\(/g, '__smooth(');
    const GD = new Function(`const __clamp = (x, a, b) => Math.min(Math.max(x, a), b); ${SMOOTH}
${djs}; return pdDeckShellAltKm;`)();
    for (let i = 0; i <= 300; i++) {
        const top = 1 + 16 * i / 300;
        for (const [deck, code] of [['mid', 1], ['high', 2]])
            for (const conf of [1, 0.4]) near(GD(code, top, conf, 1), W.deckShellAltKm({ deck, topKm: top, conf }), 1e-6, `GLSL ${deck} at ${top} km, conf ${conf}`);
    }
    near(GD(1, -1, 1, 1), A.DECK_ALTITUDE_KM.mid.mid, 0, 'GLSL: nothing observed');
    near(GD(2, 8, 1, 0), A.DECK_ALTITUDE_KM.high.mid, 0, 'GLSL: bend off');
}
ok('the mid and high shells stand where the march draws their deck under an observed top');

// ── 8. Provenance ────────────────────────────────────────────────────────────
assert.ok(W.SOURCES.length >= 6 && W.SOURCES.every((s) => s.verified === false), 'every source unverified, said so');
ok('every coefficient carries its source, unverified');

console.log(`weather-derived: ${n} checks passed`);
