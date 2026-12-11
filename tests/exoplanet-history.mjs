// tests/exoplanet-history.mjs — the planet-through-time kernels
//   node tests/exoplanet-history.mjs
//
// stellar.js, carbon.js, formation.js, evolution.js, history.js and the
// geology.js state/relief split. Identities and laws, each with a NEGATIVE
// CONTROL where a plausible wrong version exists.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as ST from '../js/exoplanet/stellar.js';
import * as CB from '../js/exoplanet/carbon.js';
import * as FM from '../js/exoplanet/formation.js';
import * as EV from '../js/exoplanet/evolution.js';
import * as GEO from '../js/exoplanet/geology.js';
import * as HI from '../js/exoplanet/history.js';
import * as HF from '../js/exoplanet/history-frame.js';
import * as M from '../js/exoplanet/model.js';
import * as STM from '../js/exoplanet/steam.js';
import { EBM_CALIBRATION, transportFor, solveEbm } from '../js/exoplanet/ebm.js';

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

// ── stellar ──
ok('the star is anchored on today: L(age now) = L now exactly', () => {
    for (const [m, L, age] of [[1, 1, 4.57], [0.09, 5.53e-4, 7.6], [1.3, 2.4, 2]]) {
        const h = ST.luminosityHistory({ massSun: m, luminosityNow: L, ageNowGyr: age });
        assert.equal(h.at(age).L, L);
    }
});
ok('the Sun starts the main sequence at 0.716 L☉ (Gough 1981)', () => {
    const h = ST.luminosityHistory({});
    near(h.LZams, 0.716, 0.002, 'L_ZAMS');
});
ok('the Hayashi track: L ∝ t^(−2/3), continuous at the ZAMS', () => {
    const h = ST.luminosityHistory({ massSun: 0.3, luminosityNow: 0.012, ageNowGyr: 5 });
    const a = h.at(h.tZams / 100).L, b = h.at(h.tZams / 10).L;
    near(Math.log10(a / b), 2 / 3, 1e-9, 'slope per decade');
    near(h.at(h.tZams * (1 - 1e-9)).L / h.at(h.tZams * (1 + 1e-9)).L, 1, 1e-6, 'join');
});
ok('the main sequence brightens; past its life the star leaves the model', () => {
    const h = ST.luminosityHistory({});
    for (let t = 0.1; t < 9; t += 0.5) assert.ok(h.at(t + 0.5).L > h.at(t).L);
    assert.equal(h.at(10.5).phase, 'beyond');
});

// ── carbon ──
const tauE = M.ATMOSPHERES.earth.tau, tauV = M.ATMOSPHERES.venus.tau;
const law = CB.greenhouseLaw(tauE, tauV);
ok('the CO₂ greenhouse passes through all three anchors', () => {
    near(law.at(CB.P0_BAR), tauE, 1e-12, 'τ(p₀) = Earth');
    near(law.at(92), tauV, 1e-6 * tauV, 'τ(92 bar) = Venus');
    near(law.at(2 * CB.P0_BAR) - tauE, law.dTau2x, 1e-12, 'doubling = 5.35 ln 2 W m⁻²');
});
ok('the faint young Sun needs ~0.01–0.1 bar on the power law; the log law needs ~10³ (control)', () => {
    // Δτ to hold 288 K at S = 0.75 with fixed albedo: (1+¾τ) × 1/0.75
    const need = ((1 + 0.75 * tauE) / 0.75 - 1) / 0.75;
    let lo = 1e-5, hi = 92; for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (law.at(m) < need) lo = m; else hi = m; }
    assert.ok(hi > 0.005 && hi < 0.2, `power law: ${hi} bar`);
    const logLaw = p => tauE + law.dTau2x * Math.log2(p / CB.P0_BAR);
    lo = 1e-5; hi = 1e6; for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (logLaw(m) < need) lo = m; else hi = m; }
    assert.ok(hi > 100, `log law: ${hi} bar`);
});
ok('weathering is 1 for Earth today and rises with CO₂ and warmth; ice stops the land term', () => {
    near(CB.weathering({ p: CB.P0_BAR, meanK: 288 }), 1, 1e-12, 'W⊕');
    assert.ok(CB.weathering({ p: 2 * CB.P0_BAR, meanK: 288 }) > 1);
    assert.ok(CB.weathering({ p: CB.P0_BAR, meanK: 295 }) > 1);
    near(CB.weathering({ p: CB.P0_BAR, meanK: 288, iceFraction: 1 }), 1 - CB.WEATHERING.landShare, 1e-12, 'sea floor only');
    near(CB.outgassing(4.57), 1, 1e-12, 'V⊕');
});

// ── formation ──
ok('assembly: ~50 Myr at 1 yr, under a Myr in a 6-day orbit; the last impact ends it', () => {
    const e = FM.assembly({ periodDays: 365.25, seed: 3 }), t = FM.assembly({ periodDays: 6.1, seed: 3 });
    near(e.tAssemblyMyr, 50, 1e-9, 'Earth'); assert.ok(t.tAssemblyMyr < 1);
    assert.equal(e.impacts[e.impacts.length - 1].tMyr, e.tAssemblyMyr);
    near(e.massFraction(e.tAssemblyMyr), 1, 1e-6, 'mass at the end');
});
ok('magma ocean: type I below the runaway limit, type II above (Hamano 2013)', () => {
    assert.equal(FM.magmaOcean({ tImpactMyr: 50, S: () => 0.72, runawayS: 1.04 }).type, 'I');
    assert.equal(FM.magmaOcean({ tImpactMyr: 1, S: () => 20, runawayS: 0.86 }).type, 'II');
});
ok('water: the calibrated ledger lands on today; nothing escapes below the runaway limit (control: above it, it does)', () => {
    const times = Array.from({ length: 50 }, (_, i) => 50 + 100 * i);
    const calm = FM.waterHistory({ times, solidMyr: 50, S: () => 0.9, runawayS: 1.0, gravity: 9.8, gelNowM: 2620, nowMyr: 4550 });
    near(calm.at[45], 2620, 3, 'today'); near(calm.lostM, 0, 1e-9, 'no loss');
    const hot = FM.waterHistory({ times, solidMyr: 50, S: t => (t < 1000 ? 3 : 0.9), runawayS: 1.0, gravity: 9.8, radiusEarth: 1, xuvRatio: () => 1e-3, gelNowM: 2620, nowMyr: 4550 });
    assert.ok(hot.lostM > 1000 && hot.totalM > calm.totalM, 'a bright youth costs water');
    near(hot.at[45], 2620, 3, 'still lands on today');
});

// ── geology split ──
const small = { seed: 7, width: 120, height: 60 };
ok('the snapshot IS initialState + reliefFromState (one code path)', () => {
    const a = GEO.buildTectonics(small), st = GEO.initialState(small), b = GEO.reliefFromState(st, small);
    assert.deepEqual(Array.from(a.elev), Array.from(b.elev));
});
ok('carrying the relief’s own ocean ages changes nothing; carried mountains do (control)', () => {
    const st = GEO.initialState(small), r0 = GEO.reliefFromState(st, small);
    const r1 = GEO.reliefFromState(st, small, { age: r0.age });
    assert.deepEqual(Array.from(r1.elev), Array.from(r0.elev));
    const oro = new Float32Array(r0.elev.length).fill(20);
    const r2 = GEO.reliefFromState(st, small, { age: r0.age, orogen: oro });
    let moved = 0; for (let k = 0; k < r0.elev.length; k++) if (st.continental[k] && r2.elev[k] !== r0.elev[k]) moved++;
    assert.ok(moved > 0);
});

// ── evolution ──
ok('plates that do not move leave the state unchanged (bar cohesion and ageing)', () => {
    const st = GEO.initialState({ ...small, continentalFraction: 0.3 });
    const s = EV.startHistory(st);
    for (const p of s.plates) { p.omega = 0; p.baseSpeedCm = 0; }
    s.nextReorgMyr = 1e9;
    const before = Uint8Array.from(s.plate);
    const loss = EV.stepPlates(s, 10);
    assert.deepEqual(Array.from(s.plate), Array.from(before));
    assert.equal(loss.created, 0); assert.equal(loss.subducted, 0);
});
ok('moving plates open ridges and close trenches; continental area follows the growth curve', () => {
    const st = GEO.initialState({ ...small, continentalFraction: 0.05 });
    const s = EV.startHistory(st);
    let created = 0, sub = 0;
    for (let i = 0; i < 30; i++) { const l = EV.stepPlates(s, 20, { targetFraction: 0.3 }); created += l.created; sub += l.subducted; }
    assert.ok(created > 0 && sub > 0);
    near(EV.continentalShare(s), 0.3, 0.03, 'continental share');
});
ok('mountains wear down: an orogen with no collision decays as e^(−t/τ)', () => {
    const st = GEO.initialState({ ...small, continentalFraction: 0.3 });
    const s = EV.startHistory(st);
    for (const p of s.plates) p.baseSpeedCm = 0;
    for (const p of s.plates) p.omega = 0;
    s.nextReorgMyr = 1e9;
    const k = s.continental.findIndex((c, i) => c && s.continental[i + 1] && s.continental[i - 1]);
    s.orogen[k] = 20;
    EV.stepPlates(s, 50);
    near(s.orogen[k], 20 * Math.exp(-50 / EV.OROGEN.decayMyr), 1e-4, 'decay');
});
ok('the growth curve is 1 today and only rises', () => {
    near(EV.growthFraction(4.57, 4.57), 1, 1e-12, 'today');
    for (let t = 0.1; t < 4.5; t += 0.2) assert.ok(EV.growthFraction(t + 0.2, 4.57) >= EV.growthFraction(t, 4.57));
});

// ── the whole history, on a small grid ──
function earthInputs(over = {}) {
    const hz = M.habitableZone(5772, 1);
    return {
        luminosityNow: 1, massSun: 1, ageNowGyr: 4.57, S_now: 1, runawayS: hz.seff.runaway, periodDays: 365.25,
        gravity: 9.81, radiusEarth: 1, solidSurface: true, tLockYears: 1e15, obliquityDeg: 23.44,
        atm: { key: 'earth', tau: tauE, openAlbedo: EBM_CALIBRATION.openAlbedo, D: transportFor(1, 29), water: true, tauEarth: tauE, tauVenus: tauV, pressureBar: 1, mu: 29 },
        geo: { seed: 5, regime: 'mobile', gelNowM: 2620, continentalFraction: 0.3 }, waterMode: 'calibrated', ...over,
    };
}
// a desert Earth: 150 m of water, enough for a thick steam column, small enough to escape inside +2 Gyr
function desertInputs(over = {}) { return earthInputs({ waterMode: 'forward', gelStartM: 150, ...over }); }
const run = (p, cfg) => { const g = HI.runHistory(p, cfg); let r; while (!(r = g.next()).done); return r.value; };
const cfg = { width: 120, height: 60, futureGyr: 1 };
const earth = run(earthInputs(), cfg);
const today = earth.points.find(q => q.tMyr === earth.tNowMyr);
ok('a mole of CO₂ adds the pressure physics says: trace in air, then its own weight (ledger row 9)', () => {
    const c = CB.CO2_INVENTORY, perMolTrace = c.muBg * c.g / (c.areaM2 * 1e5), perMolPure = c.muCO2 * c.g / (c.areaM2 * 1e5);
    near(1 / perMolTrace, 1.796e20, 0.005e20, 'trace CO₂ in 1 bar of air');
    near(1 / perMolPure, 1.182e20, 0.005e20, 'pure CO₂');
    // the slope at both ends
    const dn = 1e12;
    near(CB.pressureFromMoles(dn, 1) / dn, perMolTrace, perMolTrace * 1e-6, 'trace slope');
    const big = 1e23, sl = (CB.pressureFromMoles(big + 1e18, 1) - CB.pressureFromMoles(big, 1)) / 1e18;
    near(sl, perMolPure, perMolPure * 0.01, 'CO₂-dominated slope');
    near(CB.pressureFromMoles(5e21, 0), 5e21 * perMolPure, 1e-9, 'no background: its own weight');
    // round trip, and today's Earth: 280 ppm is ~5.0e16 mol (~600 GtC)
    for (const pp of [1e-6, 280e-6, 0.1, 3, 92]) near(CB.pressureFromMoles(CB.molesFromPressure(pp)), pp, pp * 1e-9, `round trip ${pp}`);
    near(CB.molesFromPressure(CB.P0_BAR) * 12e-15, 600, 15, 'pre-industrial carbon in the air, GtC');
    // negative control: the old constant was the trace value everywhere — it fills a CO₂ hothouse ~1.5× too slowly
    const old = 0.033 * 100, exact = CB.accumulate(30, 1, 100) - 30;
    assert.ok(exact / old > 1.35, `the exact law adds ${exact.toFixed(2)} bar, the old one ${old.toFixed(2)}`);
});
ok('a dry planet keeps no thermostat: CO₂ piles up at the outgassing rate, held at the Venus anchor', () => {
    const a = CB.dryStep({ prev: { p: 1e-3 }, V: 0.5, dtMyr: 100 });
    const nAdded = CB.CO2_INVENTORY.molPerYr * 1e6 * 0.5 * 100;
    near(CB.molesFromPressure(a.p) - CB.molesFromPressure(1e-3), nAdded, nAdded * 1e-9, 'the moles outgassed are the moles in the air');
    const b = CB.dryStep({ prev: a, V: 0.5, dtMyr: 100 });
    near(CB.molesFromPressure(b.p) - CB.molesFromPressure(a.p), nAdded, nAdded * 1e-9, 'linear in MOLES at constant outgassing');
    const c = CB.dryStep({ prev: { p: 90 }, V: 1, dtMyr: 1000 });
    assert.equal(c.p, CB.DRY.capBar); assert.ok(c.capped);
    assert.equal(CB.dryStep({ prev: null, V: 0, dtMyr: 10 }).p, CB.P0_BAR, 'no outgassing ⇒ nothing added');
});
ok('Earth’s history lands on today: ~288 K, ~pre-industrial CO₂, one ocean', () => {
    near(today.meanK, 288, 4, 'mean K');
    assert.ok(today.pCO2 > CB.P0_BAR / 3 && today.pCO2 < 3 * CB.P0_BAR, `pCO₂ ${today.pCO2}`);
    near(today.gelM, 2620, 5, 'water');
});
ok('the thermostat: the faint young Earth held more CO₂ and stayed unfrozen (control: no cycle ⇒ colder)', () => {
    const early = earth.points.find(q => q.phase === 'surface' && q.tMyr > 500);
    assert.ok(early.pCO2 > 30 * today.pCO2, `early CO₂ ${early.pCO2}`);
    assert.ok(!early.snowball && early.meanK > 280);
    const noCycle = run(earthInputs({ geo: { seed: 5, regime: 'stagnant', gelNowM: 2620 } }), cfg);
    const e2 = noCycle.points.find(q => q.phase === 'surface' && q.tMyr > 500);
    assert.ok(e2.meanK < early.meanK - 10, `no cycle ${e2.meanK} vs ${early.meanK}`);
});
ok('Earth’s far future: the oceans boil from ~+0.4 Gyr and are still mostly in the air at +2 Gyr (XUV-limited escape)', () => {
    const long = run(earthInputs(), { ...cfg, futureGyr: 2 });
    const st = long.points.filter(q => q.steam);
    const end = long.points.at(-1);
    assert.ok(st.length >= 10 && end.steam, 'the steam phase runs to the end of the window');
    assert.ok(!long.events.some(e => e.kind === 'dry'), 'no dry hothouse inside +2 Gyr');
    assert.ok(end.gelM > 0.5 * 2620 && end.gelM < 0.95 * 2620, `water left at +2 Gyr: ${end.gelM.toFixed(0)} m`);
    for (let i = 1; i < st.length; i++) assert.ok(st[i].gelM <= st[i - 1].gelM + 1e-9, 'the water only leaves');
});
ok('a desert Earth dries and a dry hothouse builds (control: the old rule held Earth’s greenhouse)', () => {
    const long = run(desertInputs(), { ...cfg, futureGyr: 2 });
    const dryAt = long.events.find(e => e.kind === 'dry')?.tMyr;
    assert.ok(dryAt > long.tNowMyr && dryAt < long.tNowMyr + 1500, `dries at ${dryAt}`);
    const hot = long.points.filter(q => q.hothouse);
    assert.ok(hot.length >= 5 && hot.every(q => q.tMyr >= dryAt && q.gelM <= 1));
    for (let i = 1; i < hot.length; i++) assert.ok(hot[i].pCO2 >= hot[i - 1].pCO2 && hot[i].meanK > hot[i - 1].meanK - 1e-6, 'CO₂ and heat only build');
    const end = hot.at(-1);
    assert.ok(end.meanK > 500 && end.pCO2 > 1 && end.pCO2 <= CB.DRY.capBar, `end ${end.meanK} K at ${end.pCO2} bar`);
    // NEGATIVE CONTROL: Earth's own greenhouse held at the same starlight (the rule before) stays temperate
    const old = solveEbm({ S: end.S, tau: tauE, openAlbedo: EBM_CALIBRATION.openAlbedo, water: false, D: transportFor(1, 29), locked: false, obliquityDeg: 23.44, start: 'warm', internalK: M.T_INTERNAL_K, n: 45 });
    assert.ok(old.meanK < 340 && end.meanK - old.meanK > 150, `held greenhouse ${old.meanK} K`);
    const f = HI.frameAt(long, end.tMyr);
    assert.ok(f.hothouse && !f.snowball);
});
ok('escape: the energy-limited law, as a closed form and from G and M (ledger row 5)', () => {
    const G = 6.674e-11, R = 6.371e6, g = 9.80665, Mp = g * R * R / G, F = 4.64e-3;
    const mH = FM.ESCAPE.efficiency * Math.PI * R ** 3 * F / (G * Mp);                 // kg/s of hydrogen
    const expect = mH * (18.015 / 2.016) / (FM.ESCAPE.rhoWater * 4 * Math.PI * R * R) * 3.15576e13;
    const xuvNow = F / FM.ESCAPE.solarConst;
    const got = FM.escapeRate({ S: 1, runawayS: 0.5, gravity: g, radiusEarth: 1, xuvRatio: xuvNow });
    near(got, expect, expect * 1e-9, 'identity');
    near(got, 0.79, 0.04, 'Earth at today’s solar XUV, m per Myr');
    near(FM.escapeRate({ S: 3, runawayS: 0.5, gravity: g, radiusEarth: 1, xuvRatio: xuvNow }), 3 * got, 1e-9, '∝ F_XUV');
    near(FM.escapeRate({ S: 1, runawayS: 0.5, gravity: g / 2, radiusEarth: 2, xuvRatio: xuvNow }), got, 1e-9, '∝ 1/(gR)');
    assert.equal(FM.escapeRate({ S: 1, runawayS: 1.1, gravity: g, radiusEarth: 1, xuvRatio: xuvNow }), 0, 'nothing below the runaway');
    // NEGATIVE CONTROL: the old rule (26.2 m/Myr × S × g⊕/g) was ~35× faster and would empty Earth's ocean in ~100 Myr
    assert.ok(26.2 / got > 20, `old/new ${(26.2 / got).toFixed(0)}×`);
});
ok('the star’s XUV: saturated young, the Sun’s measured t^−1.23 after, today’s 4.64 erg cm⁻² s⁻¹', () => {
    const sun = ST.xuvHistory({ massSun: 1, luminosityNow: 1, ageNowGyr: ST.SUN_AGE_GYR });
    const lum = ST.luminosityHistory({ massSun: 1, luminosityNow: 1, ageNowGyr: ST.SUN_AGE_GYR });
    const f1au = t => sun.ratioAt(t) * lum.at(t).L * FM.ESCAPE.solarConst * 1e3;   // erg cm⁻² s⁻¹
    near(f1au(ST.SUN_AGE_GYR), 4.64, 1e-6, 'today');
    for (const t of [0.5, 1, 2, 3]) near(f1au(t) / (29.7 * t ** -1.23), 1, 0.02, `Ribas 2005 at ${t} Gyr`);
    assert.ok(sun.tSatGyr > 0.03 && sun.tSatGyr < 0.15, `the Sun saturated ${(sun.tSatGyr * 1000).toFixed(0)} Myr (solved, not typed)`);
    assert.equal(sun.ratioAt(0.01), ST.XUV.sat);
    const rd = ST.xuvHistory({ massSun: 0.09, luminosityNow: 5.53e-4, ageNowGyr: 7.6 });
    assert.ok(rd.tSatGyr > 1, `a red dwarf stays saturated ${rd.tSatGyr.toFixed(1)} Gyr`);
});
ok('red dwarfs stay saturated for Gyr: Johnstone et al. 2021’s Fig. 10 medium rotator, the Sun unchanged', () => {
    for (const a of ST.XUV_SAT_ANCHORS) near(ST.xuvSaturationGyr(a.massSun), a.tSatGyr, 1e-12, `anchor ${a.massSun} M☉`);
    near(ST.xuvSaturationGyr(1), ST.XUV_SUN_TSAT_GYR, 1e-12, 'the Sun keeps its solved t_sat');
    near(ST.xuvSaturationGyr(1.2), ST.xuvSaturationGyrPowerLaw(1.2), 1e-12, 'above 1 M☉ the old law');
    near(ST.xuvSaturationGyr(0.05), ST.XUV_SAT_ANCHORS[0].tSatGyr, 1e-12, 'held below the figure\'s 0.1 M☉ edge');
    let prev = Infinity;   // monotone: lighter stars stay saturated longer
    for (let m = 0.08; m <= 1.5; m += 0.01) { const t = ST.xuvSaturationGyr(m); assert.ok(t <= prev + 1e-12, `monotone at ${m.toFixed(2)}`); prev = t; }
    for (const m of [0.15, 0.25, 0.5, 0.8]) {   // continuous across every anchor's interval
        const lo = ST.xuvSaturationGyr(m * 0.999), hi = ST.xuvSaturationGyr(m * 1.001);
        assert.ok(Math.abs(Math.log(lo / hi)) < 0.01, `continuous at ${m}`);
    }
    // NEGATIVE CONTROL: the single M^−1.4 power law it replaced is ~4× short at 0.35 M☉
    const old = ST.xuvSaturationGyrPowerLaw(0.35);
    assert.ok(old < 0.3 && ST.xuvSaturationGyr(0.35) / old > 3, `old law ${old.toFixed(2)} Gyr at 0.35 M☉`);
});
ok('the time line is ordered, reads back exactly, and its axis inverts', () => {
    for (let i = 1; i < earth.points.length; i++) assert.ok(earth.points[i].tMyr > earth.points[i - 1].tMyr);
    for (let i = 1; i < earth.events.length; i++) assert.ok(earth.events[i].tMyr >= earth.events[i - 1].tMyr);
    const f = HI.frameAt(earth, earth.tNowMyr);
    near(f.meanK, today.meanK, 1e-9, 'frame = point'); assert.equal(f.phase, 'surface');
    assert.equal(HI.frameAt(earth, 1).phase, 'disk'); assert.ok(HI.frameAt(earth, 1).disk);
    const ax = HI.timeAxis(earth);
    for (const t of [0.1, 3, 40, 900, 4570, earth.tEndMyr]) near(ax.fromU(ax.toU(t)), t, 1e-6 * t, 'axis');
});
ok('a red dwarf’s bright youth: a TRAPPIST-1 e-like planet loses oceans before its star settles', () => {
    const hz = M.habitableZone(2566, 5.53e-4);
    const h = run(earthInputs({ luminosityNow: 5.53e-4, massSun: 0.09, ageNowGyr: 7.6, S_now: 0.66, runawayS: hz.seff.runaway, periodDays: 6.1, tLockYears: 1, obliquityDeg: 0 }), cfg);
    assert.equal(h.magma.type, 'II');
    assert.ok(h.water.lostM > 2 * GEO.EARTH_GEL_M, `lost ${h.water.lostM}`);
    assert.ok(h.events.some(e => e.kind === 'dry'));
});
ok('F2: a circular orbit is today\'s history bit for bit; Earth\'s 0.0167 moves nothing measurable', () => {
    const circ = run(earthInputs({ aAU: 1, e: 0, massEarth: 1, migration: false }), cfg);
    assert.equal(circ.orbit.mode, 'circular');
    assert.equal(circ.points.length, earth.points.length);
    circ.points.forEach((q, i) => { assert.ok(Object.is(q.meanK, earth.points[i].meanK)); assert.ok(Object.is(q.S, earth.points[i].S)); });
    const ecc = run(earthInputs({ aAU: 1, e: 0.0167, massEarth: 1, migration: false }), cfg);
    assert.equal(ecc.orbit.mode, 'free');
    ecc.points.forEach((q, i) => near(q.S, earth.points[i].S, 1e-6 * earth.points[i].S, `S at ${q.tMyr}`));
});
ok('F2: a forced close-in orbit (TRAPPIST-1 b-like) is tidally heated, and the heat warms it', () => {
    const hz = M.habitableZone(2566, 5.53e-4);
    const base = { luminosityNow: 5.53e-4, massSun: 0.0898, ageNowGyr: 7.6, S_now: 4.15, runawayS: hz.seff.runaway, periodDays: 1.51, tLockYears: 1, obliquityDeg: 0,
        aAU: 0.01154, massEarth: 1.374, radiusEarth: 1.116, gravity: 10.8, waterMode: 'forward', gelStartM: 0 };
    const hot = run(earthInputs({ ...base, e: 0.006 }), cfg);
    const cold = run(earthInputs({ ...base, e: 0 }), cfg);                       // negative control: no tides
    assert.equal(hot.orbit.mode, 'forced');
    const now = hot.points.find(q => q.tMyr === hot.tNowMyr), now0 = cold.points.find(q => q.tMyr === cold.tNowMyr);
    assert.ok(now.heatWm2 > 1, `heat ${now.heatWm2}`);
    assert.ok(now.internalK > 150, `T_int ${now.internalK}`);
    assert.equal(now0.heatWm2, 0);
    assert.ok(now.meanK > now0.meanK, `heated ${now.meanK} vs ${now0.meanK}`);
    assert.ok(hot.events.some(e => e.kind === 'tidal-heat') && !cold.events.some(e => e.kind === 'tidal-heat'));
    const f = HI.frameAt(hot, hot.tNowMyr);
    assert.ok(f.orbitMoves && f.e === 0.006 && f.internalK > 150);
});
ok('F4: late impacts — seeded, on the time line and the relief; switched off they change nothing else', () => {
    const off = run(earthInputs({ impacts: false }), cfg);
    assert.equal(off.impacts, null);
    // the climate time line does not depend on the bombardment (impacts are transients and relief only)
    assert.equal(off.points.length, earth.points.length);
    off.points.forEach((q, i) => assert.ok(Object.is(q.meanK, earth.points[i].meanK)));
    const im = earth.impacts;
    assert.ok(im.listed.length > 100, `${im.listed.length} basins`);
    assert.ok(im.listed.every(x => x.tMyr >= earth.tSolidMyr && x.tMyr <= earth.tEndMyr));
    assert.ok(earth.events.some(e => e.kind === 'impact-boil'), 'Earth\'s Hadean has ocean-boiling impacts');
    assert.ok(!off.events.some(e => e.kind.startsWith('impact-')));
    // another seed, another bombardment; the same seed, the same one
    const other = run(earthInputs({ impactSeed: 99 }), cfg);
    assert.notDeepEqual(other.impacts.listed.slice(0, 5).map(x => x.tMyr), im.listed.slice(0, 5).map(x => x.tMyr));
    assert.deepEqual(run(earthInputs({ impactSeed: 99 }), cfg).impacts.listed, other.impacts.listed);
    // a frame knows the latest large impact
    const f = HI.frameAt(earth, 400);
    assert.ok(f.impactsSoFar > 0 && f.lastImpact && f.lastImpact.ageMyr >= 0);
    // the relief: early basins hold water (less ocean area), and they are gone by today; the impacts-off control has none
    const early = HI.reliefAt(earth, 300, 2620), early0 = HI.reliefAt(off, 300, 2620);
    assert.ok(early.stats.oceanFraction < early0.stats.oceanFraction - 0.1, `${early.stats.oceanFraction} vs ${early0.stats.oceanFraction}`);
    const now = HI.reliefAt(earth, earth.tNowMyr, 2620), now0 = HI.reliefAt(off, off.tNowMyr, 2620);
    assert.ok(Math.abs(now.stats.oceanFraction - now0.stats.oceanFraction) < 0.02);
    // and it crosses the worker boundary as data
    const back = HI.fromPlain(structuredClone(HI.toPlain(earth, { light: true })), earthInputs());
    assert.deepEqual(back.impacts, earth.impacts);
});
ok('F1: the giant impacts carry numbers, and "what its impacts delivered" starts the water ledger', () => {
    const acc = earth.accretion;
    assert.equal(acc.list.length, earth.asm.impacts.length);
    assert.ok(acc.list.every(g => g.energyJ > 1e29 && g.vImpKms > g.vEscKms));
    assert.ok(earth.events.filter(e => e.kind === 'impact').every(e => /km\/s/.test(e.text)));
    const a = run(earthInputs({ waterMode: 'accreted' }), cfg);
    near(a.water.totalM, a.accretion.gelM, 1e-9 * a.accretion.gelM, 'the ledger starts from the delivered water');
    // the calibrated default ignores it (today's ocean is the reader's)
    near(earth.water.at[earth.times.indexOf(earth.times.filter(t => t <= earth.tNowMyr).pop())], 2620, 1, 'calibrated today');
    const f = HI.frameAt(earth, earth.asm.impacts[0].tMyr + 0.01);
    assert.equal(f.giantImpact.tMyr, earth.asm.impacts[0].tMyr);
});
ok('F3: migration changes only the gas-disk era, ends on today\'s orbit, and decides the water it was built with', () => {
    const base = { aAU: 1, massEarth: 1, name: 'Earth' };
    const mig = run(earthInputs(base), cfg), still = run(earthInputs({ ...base, migration: false }), cfg);
    assert.ok(mig.migration && still.migration === null);
    assert.ok(mig.migration.aFormAU > 1 && mig.migration.aFormAU < 2, `Earth formed at ${mig.migration.aFormAU}`);
    // after the gas is gone the history is the no-migration one, bit for bit
    mig.points.forEach((q, i) => { if (q.tMyr >= 3) assert.ok(Object.is(q.S, still.points[i].S), `S at ${q.tMyr}`); });
    // in the disk the planet was farther out, so dimmer
    const early = mig.points.find(q => q.tMyr < 1 && q.phase === 'disk'), early0 = still.points[mig.points.indexOf(early)];
    assert.ok(early.aAU > 1 && early.S < early0.S);
    assert.ok(mig.events.some(e => e.kind === 'formed'));
    // a TRAPPIST-1 e-like planet: formed beyond its tiny star's snow line, so it was built wet
    const hz = M.habitableZone(2566, 5.53e-4);
    const tr = { luminosityNow: 5.53e-4, massSun: 0.0898, ageNowGyr: 7.6, S_now: 0.66, runawayS: hz.seff.runaway, periodDays: 6.1, tLockYears: 1, obliquityDeg: 0, aAU: 0.029, massEarth: 0.69, radiusEarth: 0.92, gravity: 7.9,
        name: 'TRAPPIST-1 e', neighbours: [{ name: 'TRAPPIST-1 d', periodDays: 4.04961 }, { name: 'TRAPPIST-1 f', periodDays: 9.20669 }] };
    const t1 = run(earthInputs({ ...tr, periodDays: 6.09962 }), cfg), t0 = run(earthInputs({ ...tr, periodDays: 6.09962, migration: false }), cfg);
    assert.ok(t1.accretion.formedWet && !t0.accretion.formedWet);
    assert.ok(t1.accretion.gelM > 50 * t0.accretion.gelM);
    assert.ok(t1.events.filter(e => e.kind === 'resonance').length === 2, 'the 3:2s with d and f');
});
ok('F5: each frame carries what the stage draws — the orbit then, the migration track, an impact\'s incoming path', () => {
    const h = run(earthInputs({ aAU: 1, massEarth: 1, name: 'Earth' }), cfg);
    const r = { orbit: { aAU: 1, e: 0 } };
    // in the gas era: the planet was farther out, and the track ends where it is then
    const fd = HI.frameAt(h, 1);
    const dd = HF.epochDynamics(h, fd, r);
    assert.ok(dd.draw.k > 1 && dd.migration && dd.migration.formK > dd.draw.k * 0.999);
    near(dd.migration.spiral[dd.migration.spiral.length - 1].r, dd.draw.k, 1e-9, 'the track ends at the planet');
    // after the gas: no track, the orbit is today's
    const fs = HI.frameAt(h, 2000), ds = HF.epochDynamics(h, fs, r);
    assert.equal(ds.migration, null); near(ds.draw.k, 1, 1e-9, 'today\'s orbit');
    // at a giant impact: its incoming path, ending on the contact radius (in planet radii)
    const g = h.accretion.list[0], fi = HI.frameAt(h, g.tMyr), di = HF.epochDynamics(h, fi, r);
    assert.equal(di.trajectory.kind, 'giant');
    const end = di.trajectory.points[di.trajectory.points.length - 1];
    near(Math.hypot(end.x, end.y), g.contactRadiusP, 1e-9, 'contact');
    assert.equal(HF.epochDynamics(h, HI.frameAt(h, 2000), r).trajectory, null);
});
ok('a giant’s history has its disk and star, and no surface', () => {
    const h = run(earthInputs({ solidSurface: false }), cfg);
    assert.equal(h.kind, 'gas'); assert.equal(h.snapshots.length, 0);
    assert.ok(h.points.every(q => q.phase === 'disk' || q.phase === 'envelope'));
});
ok('a history crosses a Worker boundary and comes back the same (toPlain → structuredClone → fromPlain)', () => {
    const inputs = earthInputs();
    const plain = HI.toPlain(earth);
    // negative control: the history itself carries functions and cannot be cloned
    assert.throws(() => structuredClone(earth), /could not be cloned|DataCloneError/i);
    // (toPlain shares the history's arrays — the worker hands its own over; here a copy does)
    const sent = structuredClone(plain);
    const bufs = HI.transferList(sent);
    assert.ok(bufs.length > 0 && bufs.every(b => b instanceof ArrayBuffer), 'snapshots hand over their buffers');
    const cloned = structuredClone(sent, { transfer: bufs });
    assert.ok(bufs.every(b => b.byteLength === 0), 'transferred, not copied');
    const back = HI.fromPlain(cloned, inputs);
    for (const t of [0.5, 2, 30, 150, 1200, 3000, earth.tNowMyr, earth.tEndMyr - 1]) {
        const a = HI.frameAt(earth, t), b = HI.frameAt(back, t);
        assert.deepEqual(b, a, `frame at ${t} Myr`);
    }
    // the plates survive the trip: same relief at a snapshot
    const snapT = earth.snapshots[Math.floor(earth.snapshots.length / 2)].tMyr;
    const ra = HI.tectonicsAt(earth, snapT), rb = HI.tectonicsAt(back, snapT);
    assert.deepEqual(Array.from(rb.heightKm ?? rb.height), Array.from(ra.heightKm ?? ra.height));
    // the gas branch too
    const gIn = earthInputs({ solidSurface: false });
    const gas = run(gIn, cfg);
    const gb = HI.fromPlain(structuredClone(HI.toPlain(gas)), gIn);
    assert.deepEqual(HI.frameAt(gb, 2), HI.frameAt(gas, 2));
});
ok('the frame relief made in the worker is the one the page would make (light history + reliefAt)', () => {
    const inputs = earthInputs();
    const light = HI.fromPlain(structuredClone(HI.toPlain(earth, { light: true })), inputs);
    assert.equal(light.snapshots, null); assert.ok(light.remoteRelief);
    assert.ok(!('carried' in light.st0) && light.st0.grid.cellArea, 'light keeps only the grid, with its function re-attached');
    const full = structuredClone(HI.toPlain(earth));
    const bytes = o => { let n = 0; const w = (v, d) => { if (!v || typeof v !== 'object' || d > 8) return; if (ArrayBuffer.isView(v)) { n += v.byteLength; return; } for (const k in v) w(v[k], d + 1); }; w(o, 0); return n; };
    const ratio = bytes(HI.toPlain(earth, { light: true })) / bytes(full);
    assert.ok(ratio < 0.25, `the light history is a small fraction of the full one (${ratio.toFixed(3)})`);
    const cache = new Map();
    for (const [t, gel] of [[1500, 1800.4], [3000, 2400], [earth.tNowMyr, 2620], [3000, 2400.2]]) {
        const kFull = HI.reliefKey(earth, t, gel), kLight = HI.reliefKey(light, t, gel);
        assert.equal(kLight.key, kFull.key, 'keys from snapshot times = keys from snapshots');
        const inline = HI.reliefAt(earth, t, gel);                         // the page's own path
        const shipped = HI.reliefFromPlain(structuredClone(HI.reliefToPlain(HI.reliefAt(earth, t, gel, cache))), light.st0.grid);
        for (const k of ['surf', 'ocean', 'unit', 'elev', 'crust', 'age']) assert.deepEqual(shipped[k], inline[k], `${k} at ${t} Myr`);
        assert.equal(shipped.seaKm, inline.seaKm); assert.deepEqual(shipped.stats, inline.stats);
        assert.equal(shipped.reliefKey, kFull.key);
        // what the page does with it: the lapse-adjusted temperature reads the same
        const tA = GEO.lapseAdjust(() => 288, shipped, 6), tB = GEO.lapseAdjust(() => 288, inline, 6);
        for (const [la, lo] of [[0.3, 1], [-0.8, -2], [1.2, 3]]) near(tA(la, lo), tB(la, lo), 1e-12, 'lapse');
    }
    assert.ok(cache.size <= 4);
});
ok('a frame made in the worker (climate solve + relief + textures) is the one the page would make', () => {
    const inputs = earthInputs();
    const known = M.KNOWN_ATMOSPHERES.Earth;
    const base = {
        planet: { name: 'Earth', massME: 1, radiusRE: 1, aAU: 1, periodDays: 365.25 },
        star: { teffK: 5772, radiusSun: 1, massSun: 1 },
        opts: { atmosphere: known.atmosphere, atmosphereKnown: true, water: known.water, climateModel: 'ebm', climateStart: 'auto', obliquityDeg: known.obliquityDeg },
        whatIf: false, tuned: false, obliquityKnown: true,
    };
    // the base itself is plain data: it crosses to the worker unchanged
    assert.deepEqual(structuredClone(base), base);
    // with no overrides it IS the snapshot's assessment
    const snap = HF.assessWith(base), direct = M.assessPlanet({ ...base.planet }, base.star, base.opts);
    assert.equal(snap.climate.meanK, direct.climate.meanK);
    const light = HI.fromPlain(structuredClone(HI.toPlain(earth, { light: true })), inputs);
    const tect = new Map();
    for (const t of [2, 60, 1500, earth.tNowMyr, 5000]) {
        const inline = HF.frameBundle(earth, t, base, inputs, (tm, g) => HI.reliefAt(earth, tm, g));
        // the worker's path: its own history and caches, then structured clone with the textures transferred
        const made = HF.frameBundle(earth, t, base, inputs, (tm, g) => HI.reliefAt(earth, tm, g, tect));
        // NEGATIVE CONTROL: the bundle as made carries the climate's closure and cannot be posted
        if (made.ok) assert.throws(() => structuredClone(made), /could not be cloned|DataCloneError/);
        const { plain, transfer } = HF.frameToPlain(made);
        const shipped = structuredClone(plain, { transfer });
        assert.equal(made.tex.data.byteLength, 0, 'the texture was handed over, not copied');
        assert.deepEqual(shipped.tex, inline.tex, `temperature texture at ${t} Myr`);
        assert.deepEqual(shipped.geo, inline.geo, `geology textures at ${t} Myr`);
        assert.deepEqual(shipped.epoch, inline.epoch);
        assert.equal(shipped.reliefKey, inline.reliefKey);
        assert.deepEqual(shipped.r, HF.stripFunctions(inline.r));
        assert.equal(shipped.r.climate.tempAt, undefined);
        // the page can tell which frame it is from the light history alone
        const f = HI.frameAt(light, t);
        assert.equal(shipped.tMyr, f.tMyr);
        if (f.phase === 'surface') assert.equal(shipped.reliefKey, HI.reliefKey(light, f.tMyr, HF.reliefGel(f)).key, 'a steam frame is drawn with its ocean in the air');
        else assert.equal(shipped.geo, null);
    }
    // the history's own greenhouse is what the frame was assessed with, not the reader's planet's
    const early = HF.frameBundle(earth, 1500, base, inputs, (tm, g) => HI.reliefAt(earth, tm, g, tect));
    assert.notEqual(early.r.climate.meanK, snap.climate.meanK);
});
ok('a stagnant lid’s relief depends on its bucket, not on which instant asked first', () => {
    const inputs = earthInputs({ geo: { seed: 5, regime: 'stagnant', gelNowM: 300, continentalFraction: 0.3 } });
    const h = run(inputs, cfg);
    // just after the surface freezes the shield volcanoes are still growing (later they sit at the strength cap)
    const t1 = h.tSolidMyr + 1, t2 = 140;
    assert.equal(HI.reliefKey(h, t1, 300).key, HI.reliefKey(h, t2, 300).key, 'one bucket');
    const a = new Map(), b = new Map();
    const ra1 = HI.reliefAt(h, t1, 300, a), ra2 = HI.reliefAt(h, t2, 300, a);
    const rb2 = HI.reliefAt(h, t2, 300, b), rb1 = HI.reliefAt(h, t1, 300, b);
    assert.deepEqual(rb1.surf, ra1.surf); assert.deepEqual(rb2.surf, ra2.surf); assert.deepEqual(ra1.surf, ra2.surf);
    // NEGATIVE CONTROL: built at the asking instant (the old page rule), the two instants disagree
    const at = t => GEO.finishGeology(HI.tectonicsAt(h, t), { gelM: 300, erosionSteps: 0 }).surf;
    assert.notDeepEqual(at(t1), at(t2));
});

// ── the steam atmosphere and the air that follows what is in it (steam.js) ──
ok('steam: the albedo is derived so the limit holds exactly at the runaway S', () => {
    for (const Sr of [0.9, 1.06, 1.4]) for (const Sx of [Sr, Sr * 1.05, Sr * 1.6]) {
        const A = STM.steamAlbedo(Sr);
        const absorbed = Sx * M.S_EARTH * (1 - A) / 4;
        assert.ok(Math.abs(absorbed - STM.STEAM.limitW - STM.excessW(Sx, Sr)) < 1e-9);
    }
    assert.equal(STM.excessW(1, 1), 0);
    assert.equal(STM.steamClimate({ S: 1.0, runawayS: 1.06, gelM: 2620, gravity: 9.80665 }), null, 'below the limit there is no steam atmosphere');
});
ok('steam: the surface sits where the window carries the excess away', () => {
    assert.equal(STM.steamSurfaceK(0), STM.STEAM.windowK);
    for (const ex of [1, 50, 300]) {
        const T = STM.steamSurfaceK(ex);
        const out = STM.STEAM.windowEmissivity * M.SIGMA * (T ** 4 - STM.STEAM.windowK ** 4);
        assert.ok(Math.abs(out - ex) < 1e-6 * ex);
    }
    // the plateau: 100 W m⁻² of excess moves the surface by under a kelvin
    assert.ok(STM.steamSurfaceK(100) - STM.STEAM.windowK < 1);
});
ok('steam: an ocean’s weight in the air', () => {
    assert.ok(Math.abs(STM.columnBar(2620, 9.80665) - 256.93) < 0.01);
    assert.ok(Math.abs(STM.columnBar(1000, 2 * 9.80665) - 2 * STM.columnBar(1000, 9.80665)) < 1e-9);
    assert.equal(STM.steamClimate({ S: 1.2, runawayS: 1.06, gelM: 5, gravity: 9.80665 }).thick, false, 'half a bar is not a steam atmosphere');
});
ok('the air: CO₂ at today’s level is the background exactly; additions are mass-weighted', () => {
    const a = STM.airColumn({ bgBar: 1, bgMu: 29, pCO2: 2.8e-4, pCO2Ref: 2.8e-4 });
    assert.ok(Object.is(a.bar, 1) && Object.is(a.mu, 29));
    const b = STM.airColumn({ bgBar: 1, bgMu: 29, pCO2: 1 + 2.8e-4, pCO2Ref: 2.8e-4 });
    assert.ok(Math.abs(b.bar - 2) < 1e-12);
    assert.ok(Math.abs(b.mu - 1 / (0.5 / 29 + 0.5 / STM.STEAM.muCO2)) < 1e-9);
    const c = STM.airColumn({ bgBar: 1, bgMu: 29, steamBar: 99 });
    assert.ok(c.mu < 19 && c.mu > 18, 'a steam-dominated air weighs like water');
});
ok('history: the oceans boil into a steam atmosphere before they escape', () => {
    const h = run(earthInputs(), cfg);
    const surf = h.points.filter(q => q.phase === 'surface');
    const st = surf.filter(q => q.steam);
    assert.ok(st.length >= 5, `steam phase seen (${st.length} steps)`);
    for (const q of st) {
        assert.ok(q.meanK >= STM.STEAM.windowK && q.meanK < STM.STEAM.windowK + 5);
        assert.ok(Math.abs(q.steamBar - STM.columnBar(q.gelM, 9.81)) < 1e-9);
        assert.ok(q.pressureBar > q.steamBar && q.mu < 21);
        assert.equal(q.iceFraction, 0);
        assert.equal(q.oceanFraction, 0, 'the ocean is in the air');
    }
    assert.ok(st[0].steamBar > 200, 'nearly the whole ocean is in the air at first');
    for (let i = 1; i < st.length; i++) assert.ok(st[i].pCO2 >= st[i - 1].pCO2, 'no rain: CO₂ only piles up');
    const at = k => h.events.find(e => e.kind === k)?.tMyr;
    assert.ok(at('runaway') <= at('steam'), 'the runaway, then the steam');
    // a desert Earth's smaller ocean escapes inside the window: steam, then dry
    const d = run(desertInputs(), cfg), dAt = k => d.events.find(e => e.kind === k)?.tMyr;
    for (const k of ['runaway', 'steam', 'steam-end', 'dry']) assert.ok(dAt(k) != null, k);
    assert.ok(dAt('runaway') <= dAt('steam') && dAt('steam') < dAt('steam-end') && dAt('steam-end') <= dAt('dry'));
    // the frame of a steam instant: no surface water, a uniform surface at the steam temperature
    const f = HI.frameAt(h, st[1].tMyr);
    assert.ok(f.steam && f.meanK === st[1].meanK);
    const ov = HF.frameOverrides(h, f, earthInputs());
    assert.equal(ov.water, 'none');
    assert.equal(ov.pressureBar, st[1].pressureBar);
    // NEGATIVE CONTROL: the energy-balance model at the same starlight (what was drawn before) stays far below
    const ebm = solveEbm({ S: st[1].S, tau: st[1].tau, water: true, D: transportFor(1, 29), internalK: M.T_INTERNAL_K, n: 45 });
    assert.ok(ebm.meanK < 600, `EBM lower bound ${ebm.meanK.toFixed(0)} K`);
});
ok('history: the heat transport follows the air (pressure and weight)', () => {
    const h = run(desertInputs(), { ...cfg, futureGyr: 2 });
    const surf = h.points.filter(q => q.phase === 'surface' && !q.steam);
    for (const q of surf) {
        if (q.pressureBar === 1 && q.mu === 29) assert.equal(q.D, transportFor(1, 29));
        else assert.equal(q.D, transportFor(q.pressureBar, q.mu));
    }
    const today = surf.find(q => Math.abs(q.tMyr - h.tNowMyr) < 1e-6);
    assert.ok(Math.abs(today.D / transportFor(1, 29) - 1) < 0.005, 'Earth today keeps its own transport');
    const last = surf[surf.length - 1];
    assert.ok(last.hothouse && last.pressureBar > 20 && last.D > 5 * today.D, `hothouse D ×${(last.D / today.D).toFixed(1)}`);
    // what the transport buys: the hothouse's poles are within a few K of its equator
    const tau = last.tau;
    const thick = solveEbm({ S: last.S, tau, water: false, D: last.D, obliquityDeg: 23.44, internalK: M.T_INTERNAL_K, n: 45 });
    // NEGATIVE CONTROL: the same air held at Earth's transport (the old rule) keeps a large contrast
    const held = solveEbm({ S: last.S, tau, water: false, D: transportFor(1, 29), obliquityDeg: 23.44, internalK: M.T_INTERNAL_K, n: 45 });
    const dT = s => s.equatorK - s.poleK;
    assert.ok(dT(thick) < 0.4 * dT(held), `${dT(thick).toFixed(1)} K vs ${dT(held).toFixed(1)} K`);
});
ok('history: starting conditions — a frozen start, a different background, more water', () => {
    const cold = run(earthInputs({ startCold: true }), cfg);
    const first = cold.points.find(q => q.phase === 'surface');
    assert.ok(first.snowball, 'starts frozen');
    assert.ok(cold.events.some(e => e.kind === 'snowball' && e.tMyr === cold.tSolidMyr));
    assert.ok(cold.events.some(e => e.kind === 'thaw'), 'volcanic CO₂ melts it');
    const warm = run(earthInputs(), cfg);
    assert.ok(!warm.points.find(q => q.phase === 'surface').snowball, 'NEGATIVE CONTROL: the default starts warm');
    // background gas: the history holds it (and its transport), the reader's planet is untouched
    const thin = run(earthInputs({ atm: { ...earthInputs().atm, pressureBar: 0.3, D: transportFor(0.3, 29) } }), cfg);
    const tq = thin.points.find(q => q.phase === 'surface' && Math.abs(q.tMyr - thin.tNowMyr) < 1e-6);
    assert.ok(Math.abs(tq.pressureBar - 0.3) < 0.01 && tq.D < 0.35 * transportFor(1, 29));
    // more water at the start: the steam phase lasts longer
    const wet = run(desertInputs({ gelStartM: 450 }), cfg), dry = run(desertInputs(), cfg);
    const n = h => h.points.filter(q => q.steam).length;
    assert.ok(n(wet) > n(dry), `${n(wet)} vs ${n(dry)} steam steps`);
});
ok('page.js and the history view compute no physics', () => {
    for (const f of ['page.js', 'history-view.js', 'history-worker.js', 'history-frame.js']) {
        const src = fs.readFileSync(new URL(`../js/exoplanet/${f}`, import.meta.url), 'utf8');
        for (const banned of ['5.670', '** 0.25', 'Math.cbrt', 'solveEbm', 'stepPlates', 'cycleStep', 'greenhouseLaw', 'luminosityHistory']) assert.ok(!src.includes(banned), `${f} must not contain ${banned}`);
    }
});

console.log(`${passed} passed`);
