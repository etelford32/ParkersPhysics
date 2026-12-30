/**
 * chicxulub.mjs — node gate for the Chicxulub reconstruction kernels
 * ═══════════════════════════════════════════════════════════════════════════
 *   node tests/chicxulub.mjs
 *
 * The scaling coefficients were read in their paper (SCALING.verified); this
 * gate checks what does not depend on trusting them:
 *   1. the evidence table — every row sourced and flagged, ranges ordered, the
 *      iridium bookkeeping against a published total;
 *   2. the forward model's identities (exponents, round trips, one mass formula
 *      with js/neo-space.js);
 *   3. ballistic flight against the flat-Earth limit and energy conservation;
 *   4. published impactors land on the observed crater and magnitude band;
 *   5. the inversion — determinism, the size–speed degeneracy, the iridium
 *      conflict, the rim-choice sensitivity (each with its control);
 *   6. the escape hyperbola against a numerical integration of the same path,
 *      with "no gravity" as the negative control;
 *   7. the heliocentric step's sign conventions (noon = from the Sun, dawn =
 *      the leading side) — a mirrored frame gives a plausible, wrong orbit;
 *   8. the climate box: the exact step, the darkness it is anchored on, and
 *      the measured over-cooling of a mixed-layer box.
 *  13. the earthquake (seismic.js): the magnitude identity, PREM arrival times
 *      read from the Inner Earth tracer itself, energy bookkeeping, the
 *      antipodal focus (with the wavelength floor's negative control), and
 *      that the ratios the page leans on cancel the efficiency exactly;
 *  14. the volcanoes (volcanism.js): where the Deccan was, and that the
 *      "the impact cannot make a flood basalt" claim survives every range.
 *  17. the atmosphere (atmosphere.js): the drag passage against its own ODE
 *      (vertical column as control), the tangent-plane air mass against a
 *      volume integral, rock to space against a fragment count, and dust
 *      settling against an RK4 fall (Cunningham slip off as control).
 *  24. what glows (glow.js): Planck colours on the Planckian locus, the fireball's energy identity, the re-entry
 *      pulse's energy and its identity with reentryHeating (a flat-Earth throw as control); stage-air.js holds no sky physics.
 *  20. the polar vortexes: none without seasons (bit-identical), the radiative lag (lag 0 the control), the barrier
 *      against a cap tracer (vortex off the control), the dust's added season (its contrast off the control).
 *  19. the dust across latitudes (dust-zonal.js): the sun's closed form (μ against quadrature, the
 *      year's area-mean = S₀/4); every band ≡ the column with the global-mean Sun and no exchange; mass
 *      conserved; latitude mixing decays the north–south pattern at 2K/a² (flat-strip control off by >10 %);
 *      the overturning keeps an even mixing ratio even (no-continuity control piles it up); the upwind
 *      scheme's own spreading under half of K_yy; the measured results (poles dark longest, the overturning
 *      lengthens the darkness, lofting with a return flow < without < the column).
 *  18. the dust and the air over time (dust-column.js): mass conserved; mixing acts on
 *      the mixing ratio (c ∝ ρ alone; concentration is the control); settling vs mixing
 *      reaches its closed-form profile; the remap is grid-independent where upwind is not;
 *      absorbed sunlight = S₀/4·(1−ω)(1−e^(−τ/μ)); the dust's own IR caps the warming.
 */

import * as O from '../js/chicxulub/observations.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import * as SM from '../js/chicxulub/scene-model.js';
import fs from 'node:fs';
import * as C from '../js/chicxulub/constraints.js';
import * as CL from '../js/chicxulub/collapse.js';
import * as PS from '../js/chicxulub/paleo-sites.js';
import * as Q from '../js/chicxulub/seismic.js';
import * as V from '../js/chicxulub/volcanism.js';
import * as AT from '../js/chicxulub/atmosphere.js';
import * as DC from '../js/chicxulub/dust-column.js';
import * as DZ from '../js/chicxulub/dust-zonal.js';
import { travelTimeTable, arrivals } from '../js/earth-interior/phases.js';
import { execFileSync } from 'node:child_process';
import { impactEnergy } from '../js/neo-space.js';
import { EBM_HEAT_CAPACITY, EBM_FEEDBACK } from '../js/volcano-engine.js';

let checks = 0, failed = 0;
function ok(cond, msg) { checks++; if (!cond) { failed++; console.error(`  ✗ ${msg}`); } return cond; }
function section(t) { console.log(`\n${t}`); }
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);

// ── 1 ───────────────────────────────────────────────────────────────────────
section('1. evidence table');
{
    const rows = O.allRows();
    ok(rows.length >= 35, `at least 35 rows (${rows.length})`);
    for (const r of rows) {
        ok(typeof r.source === 'string' && r.source.length > 5, `${r.group}/${r.key}: has a source`);
        ok([true, 'quoted', 'search', false].includes(r.verified), `${r.group}/${r.key}: verified is one of the four rungs`);
        const opened = r.verified === true || r.verified === 'quoted';
        ok(opened ? !!O.PAPERS[r.readIn] && typeof r.says === 'string' && r.says.length > 10 : r.readIn === undefined && r.says === undefined,
            `${r.group}/${r.key}: a row marked read names an opened paper and what it says; no other row does`);
        if (r.lo != null && r.hi != null) ok(r.lo < r.hi, `${r.group}/${r.key}: lo < hi`);
        if (r.lo != null && r.hi != null && typeof r.value === 'number') ok(r.value >= r.lo && r.value <= r.hi, `${r.group}/${r.key}: value inside its range`);
    }
    const n = (v) => rows.filter((r) => r.verified === v).length;
    console.log(`  ${rows.length} rows: ${n(true)} read, ${n('quoted')} read as a quotation, ${n('search')} seen in a search result, ${n(false)} recalled`);
    ok(rows.filter((r) => r.verified === false).map((r) => `${r.group}/${r.key}`).join() === 'target/crustDensity,iridium/abundanceNgG', 'what is still from memory is exactly the crust density and the iridium in chondrites (nothing silently promoted)');
    ok(['Range', 'Senel'].every((name) => rows.filter((r) => r.source.startsWith(name)).every((r) => r.verified === 'search')) && rows.filter((r) => r.source.startsWith('Brugger')).every((r) => r.verified === 'quoted' && r.readIn === 'morgan2022'), 'the four papers that could not be opened are not marked as read (one of them is quoted by a review that was)');
    const used = new Set([...rows, ...O.LIFE_RECORD, ...O.CORRECTIONS].map((r) => r.readIn).filter(Boolean));
    ok(Object.keys(O.PAPERS).every((k) => used.has(k)) && Object.values(O.PAPERS).every((p) => /^https:\/\/(doi\.org\/10\.|arxiv\.org\/abs\/|impact\.ese\.ic\.ac\.uk\/)/.test(p.url)), `every one of the ${used.size} opened papers is used, and each has a link`);
    ok(O.LIFE_RECORD.every((r) => [true, 'quoted', 'search', false].includes(r.verified) && ((r.verified === true || r.verified === 'quoted') === !!O.PAPERS[r.readIn])) && O.CORRECTIONS.every((c) => O.PAPERS[c.readIn]), 'the record of life and the list of corrections follow the same rule');
    // the sulfur: a measurement and a simulation that disagree, both shown; the climate result carries the sulfur ITS model was given
    const V8 = O.VOLATILES, so4 = O.CLIMATE_TARGETS.find((c) => c.id === 'sulfate');
    ok(V8.sulfurGt.kind === 'measured' && V8.sulfurModelGt.kind === 'inferred' && V8.sulfurGt.value + V8.sulfurGt.sigma < V8.sulfurModelGt.value - V8.sulfurModelGt.sigma, 'the sulfur in the rock (67 ± 39) and in the simulation (325 ± 130) do not overlap, and neither is hidden');
    ok(near(so4.massTg * 32 / 98 / 1000, 100, 1e-9), 'the −26 °C sulfate result is paired with the 100 Gt of sulfur its model was given (it stood beside 325)');
    // the energy range is the published impactors' own ½mv², not a typed number
    const own = O.PUBLISHED_IMPACTORS.map((p) => M.kineticEnergy(M.impactorMass(p.diameterKm * 1000, p.density), p.speedKms * 1000));
    ok(rel(O.ENERGY.joules.lo, Math.min(...own)) < 1e-12 && O.ENERGY.joules.hi > Math.max(...own), `published energies ${(O.ENERGY.joules.lo / 1e23).toFixed(1)}–${(O.ENERGY.joules.hi / 1e23).toFixed(1)} × 10²³ J follow from the published bodies`);
    // 55 ng/cm² over the Earth is ~2.8e11 g of iridium (a published total: ~2.75e11 g)
    const irG = O.IRIDIUM.fluenceNgCm2.value * 1e-9 * O.EARTH_AREA_CM2;
    ok(rel(irG, 2.75e11) < 0.03, `global Ir mass ${irG.toExponential(3)} g ≈ 2.75e11 g`);
    ok(near(M.A_EARTH * 1e4, O.EARTH_AREA_CM2, 1e8), 'one Earth area in both modules');
    ok(O.CRATER.transientCavityDiameterKm.kind === 'inferred' && !('transientKm' in R.DEFAULTS), 'the transient cavity is a model result and not a constraint');
    ok(O.CLIMATE_TARGETS.find((c) => c.id === 'dust').massTg === null, 'the unconfirmed dust mass is empty, not guessed');
}

// ── 2 ───────────────────────────────────────────────────────────────────────
section('2. forward identities');
{
    ok(M.SCALING.verified === true && M.SCALING.recalled.join() === 'excavationRatio' && M.SCALING.recalled.every((k) => k in M.SCALING), 'the scaling coefficients were read in their paper, except the one it does not give');
    const base = { diameterM: 14e3, speed: 20e3, angleDeg: 60, density: 2200 };
    const D0 = M.transientDiameter(base);
    ok(rel(M.transientDiameter({ ...base, diameterM: 28e3 }) / D0, 2 ** 0.78) < 1e-12, 'D_tc ∝ L^0.78');
    ok(rel(M.transientDiameter({ ...base, speed: 40e3 }) / D0, 2 ** 0.44) < 1e-12, 'D_tc ∝ v^0.44');
    ok(rel(M.transientDiameter({ ...base, density: 2200 * 8 }) / D0, 2) < 1e-12, 'D_tc ∝ ρ^⅓');
    ok(rel(M.transientDiameter({ ...base, angleDeg: 30 }) / M.transientDiameter({ ...base, angleDeg: 90 }), Math.cbrt(0.5)) < 1e-12, 'D_tc ∝ sin^⅓θ');
    ok(rel(M.transientFromFinal(M.finalDiameter(D0)), D0) < 1e-12, 'final ↔ transient round trip');
    ok(M.finalDiameter(2000) === 2500, 'a simple crater is 1.25 × its transient');
    ok(M.finalDiameter(D0) > 1.25 * D0, 'a complex crater widens more than a simple one');
    const mine = M.kineticEnergy(M.impactorMass(14e3, 2200), 20e3), theirs = impactEnergy(14, 20, 2200);
    ok(rel(mine, theirs.joules) < 1e-12, 'same kinetic energy as js/neo-space.js impactEnergy');
    ok(rel(M.diameterFromMass(M.impactorMass(14e3, 2200), 2200), 14e3) < 1e-12, 'mass ↔ diameter round trip');
    ok(near(M.V_ESC, 11186, 5), `escape speed ${M.V_ESC.toFixed(0)} m/s`);
    ok(M.vInfinity(M.V_ESC * 0.99) === 0 && rel(M.vInfinity(20e3) ** 2, 20e3 ** 2 - M.V_ESC ** 2) < 1e-12, 'v∞² = v² − v_esc²');
    const fl = M.iridiumFluence({ massKg: 5e14, abundanceNgG: 595, fDep: 0.4 });
    ok(rel(M.massFromIridium({ fluenceNgCm2: fl, abundanceNgG: 595, fDep: 0.4 }), 5e14) < 1e-12, 'iridium ↔ mass round trip');
    ok(M.ejectaThickness(100e3, 40e3) === null, 'no ejecta thickness inside the transient cavity');
    ok(rel(M.ejectaThickness(100e3, 2000e3) / M.ejectaThickness(100e3, 1000e3), 1 / 8) < 1e-12, 'ejecta ∝ r⁻³');
    ok(rel(M.greatCircle(0, 0, 0, 90), Math.PI / 2 * M.R_EARTH) < 1e-12, 'great circle: a quarter of the equator');
}

// ── 3 ───────────────────────────────────────────────────────────────────────
section('3. ballistic flight');
{
    const r = 10e3, b = M.ballisticFlight(r);
    ok(rel(b.speed, Math.sqrt(M.G0 * r)) < 0.005, `flat-Earth limit: v = √(g r) (${b.speed.toFixed(1)} vs ${Math.sqrt(M.G0 * r).toFixed(1)})`);
    ok(rel(b.timeS, Math.sqrt(2 * r / M.G0)) < 0.005, `flat-Earth limit: T = √(2r/g) (${b.timeS.toFixed(2)} s)`);
    ok(rel(b.apogeeM, r / 4) < 0.01, 'flat-Earth limit: apex = r/4');
    let prev = M.ballisticFlight(100e3), mono = true;
    for (let km = 200; km <= 20000; km += 200) {
        const x = M.ballisticFlight(km * 1000);
        if (!(x.speed > prev.speed && x.timeS > prev.timeS && x.speed < M.V_ESC)) mono = false;
        prev = x;
    }
    ok(mono, 'speed and flight time grow with range and stay below escape, to the antipode');
    // flat-Earth formula as the NEGATIVE CONTROL at 3000 km: the sphere matters
    const far = M.ballisticFlight(3000e3);
    ok(rel(far.timeS, Math.sqrt(2 * 3000e3 / M.G0)) > 0.15, `at 3000 km the flat-Earth time is off by ${(rel(far.timeS, Math.sqrt(6000e3 / M.G0)) * 100).toFixed(0)} %`);
    ok(far.apogeeM > 400e3, `3000 km ejecta leaves the atmosphere (apogee ${(far.apogeeM / 1000).toFixed(0)} km)`);
}

// ── 4 ───────────────────────────────────────────────────────────────────────
section('4. published impactors through the laws');
{
    const finals = [];
    for (const p of O.PUBLISHED_IMPACTORS) {
        const w = M.forward({ diameterKm: p.diameterKm, speedKms: p.speedKms, angleDeg: p.angleDeg, density: p.density });
        finals.push(w.finalKm);
        ok(w.finalKm > 125 && w.finalKm < 200, `${p.label}: final crater ${w.finalKm.toFixed(0)} km in 125–200`);
        ok(w.seismicM > 9.5 && w.seismicM < 11, `${p.label}: Mw ${w.seismicM.toFixed(1)} in the published 10–11 band (±0.5)`);
        ok(w.energyJ > 1e23 && w.energyJ < 1e24, `${p.label}: energy ${w.energyJ.toExponential(1)} J`);
        ok(w.iridiumNgCm2 > 3 * O.IRIDIUM.fluenceNgCm2.value, `${p.label}: carries ${(w.iridiumNgCm2 / 55).toFixed(0)}× the layer's iridium`);
    }
    // MEASURE lines feed the public validation record (validation.html via scripts/build-validation.mjs).
    console.log(`MEASURE published_impactors_n ${finals.length}`);
    console.log(`MEASURE published_impactors_crater_min_km ${Math.min(...finals).toFixed(0)}`);
    console.log(`MEASURE published_impactors_crater_max_km ${Math.max(...finals).toFixed(0)}`);
    console.log(`MEASURE crater_rim_km ${R.DEFAULTS.craterKm}`);
    // negative control: the body the iridium layer weighs, at an asteroid's speed, digs too small a crater
    const m = M.massFromIridium({ fluenceNgCm2: 55, abundanceNgG: 595 });
    const small = M.forward({ diameterKm: M.diameterFromMass(m, 2200) / 1000, speedKms: 20, angleDeg: 55 });
    ok(small.finalKm < 110, `the iridium-mass body at 20 km/s: ${small.finalKm.toFixed(0)} km crater (too small)`);
}

// ── 5 ───────────────────────────────────────────────────────────────────────
section('5. the impactor, backwards');
{
    const a = R.reconstructImpactor({ scenario: 'asteroid' }), a2 = R.reconstructImpactor({ scenario: 'asteroid' });
    ok(Object.is(a.diameterKm.med, a2.diameterKm.med) && Object.is(a.energyJ.hi, a2.energyJ.hi), 'deterministic');
    ok(rel(a.craterKm.med, R.DEFAULTS.craterKm) < 0.08, `posterior crater ${a.craterKm.med.toFixed(0)} km sits on the constraint`);
    ok(a.diameterKm.lo < 17 && a.diameterKm.hi > 14, `asteroid diameter ${a.diameterKm.lo.toFixed(1)}–${a.diameterKm.hi.toFixed(1)} km overlaps the hydrocodes' 12–17`);
    ok(a.speedKms.med > 13 && a.speedKms.med < 25, `asteroid speed ${a.speedKms.med.toFixed(1)} km/s`);
    ok(a.fDep.hi < 0.5, `at asteroid speeds the layer holds < half the iridium (${a.fDep.lo.toFixed(2)}–${a.fDep.hi.toFixed(2)})`);
    ok(a.angleDeg.lo >= 35 && a.angleDeg.hi <= 65, 'angle posterior follows the published trajectory');

    const c = R.reconstructImpactor({ scenario: 'crater-only' });
    ok(c.speedKms.hi / c.speedKms.lo > 2.5, `crater alone leaves speed open (${c.speedKms.lo.toFixed(0)}–${c.speedKms.hi.toFixed(0)} km/s)`);
    ok(c.speedKms.hi / c.speedKms.lo > 1.5 * a.speedKms.hi / a.speedKms.lo, 'the population prior is what narrows the speed');

    const ir = R.reconstructImpactor({ scenario: 'all-iridium' });
    ok(ir.speedKms.lo > 45, `all the iridium in the layer ⇒ ≥ ${ir.speedKms.lo.toFixed(0)} km/s (comet speed)`);
    ok(ir.diameterKm.hi < a.diameterKm.lo, 'the two readings do not overlap in size');
    const vNeed = R.speedForCrater(7.4);
    ok(vNeed > 55, `a 7.4 km body needs ${vNeed.toFixed(0)} km/s`);
    ok(rel(M.forward({ diameterKm: 7.4, speedKms: vNeed, angleDeg: 55 }).finalKm, R.DEFAULTS.craterKm) < 1e-6, 'speedForCrater inverts the forward law');

    const outer = R.reconstructImpactor({ scenario: 'asteroid', craterKm: 190 });
    ok(outer.diameterKm.med > 1.1 * a.diameterKm.med, `outer ring as the rim: ${outer.diameterKm.med.toFixed(1)} km vs ${a.diameterKm.med.toFixed(1)} km`);
    const noAngle = R.reconstructImpactor({ scenario: 'asteroid', useAngle: false });
    ok(noAngle.angleDeg.hi - noAngle.angleDeg.lo > a.angleDeg.hi - a.angleDeg.lo, 'without the published trajectory the angle is wider');

    let s = 0; for (let v = 11.2; v < 120; v += 0.01) s += R.asteroidSpeedDensity(v) * 0.01;
    ok(near(s, 1, 0.01), `speed prior integrates to 1 (${s.toFixed(3)})`);
    let mean = 0; for (let v = 11.2; v < 120; v += 0.01) mean += v * R.asteroidSpeedDensity(v) * 0.01;
    ok(mean > 17 && mean < 23, `mean asteroid impact speed ${mean.toFixed(1)} km/s`);
    {   // the prior was written from memory; Nesvorný et al. 2021 give the mean and median it is now held to
        let tot = 0, mean = 0, med = null; const dv = 0.01; for (let v = 11.2; v < 90; v += dv) { const p = R.asteroidSpeedDensity(v) * dv; tot += p; mean += p * v; }
        for (let v = 11.2, c = 0; v < 90 && med === null; v += dv) { c += R.asteroidSpeedDensity(v) * dv; if (c >= tot / 2) med = v; }
        const P = R.SPEED_PRIOR.published;
        ok(R.SPEED_PRIOR.verified === true && Math.abs(mean / tot - P.meanKms) < 0.3 && Math.abs(med - P.medianKms) < 0.6, `the speed prior: mean ${(mean / tot).toFixed(1)}, median ${med.toFixed(1)} km/s, against the published ${P.meanKms} and ${P.medianKms}`);
    }
}

// ── 6 ───────────────────────────────────────────────────────────────────────
section('6. the escape hyperbola');
{
    // integrate the SAME path backwards in time with RK4 and compare the far velocity
    const integrateBack = (r, v, seconds) => {
        let s = [...r, ...v.map((x) => -x)];                       // time reversal
        const f = (y) => { const d = Math.hypot(y[0], y[1], y[2]), k = -M.MU_EARTH / d ** 3; return [y[3], y[4], y[5], k * y[0], k * y[1], k * y[2]]; };
        let t = 0;
        while (t < seconds) {
            const d = Math.hypot(s[0], s[1], s[2]), dt = Math.min(seconds - t, 0.002 * d / Math.hypot(s[3], s[4], s[5]) + 0.01);
            const k1 = f(s), k2 = f(s.map((x, i) => x + dt / 2 * k1[i])), k3 = f(s.map((x, i) => x + dt / 2 * k2[i])), k4 = f(s.map((x, i) => x + dt * k3[i]));
            s = s.map((x, i) => x + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])); t += dt;
        }
        return { r: s.slice(0, 3), v: s.slice(3).map((x) => -x) };
    };
    const ang = (a, b) => Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)))) * 180 / Math.PI;
    for (const [speed, elev] of [[12e3, 55], [20e3, 45], [30e3, 60], [12e3, 20]]) {
        const th = elev * Math.PI / 180;
        const r0 = [M.R_EARTH, 0, 0], v0 = [-speed * Math.sin(th), speed * Math.cos(th) * 0.6, speed * Math.cos(th) * 0.8];
        const a = R.incomingAsymptote(r0, v0);
        ok(rel(a.speed ** 2, speed ** 2 - 2 * M.MU_EARTH / M.R_EARTH) < 1e-12, `${speed / 1000} km/s, ${elev}°: |v∞|² = v² − 2μ/r`);
        const far = integrateBack(r0, v0, 40 * 86400);
        ok(Math.hypot(...far.r) > 400 * M.R_EARTH, 'integration reached far from Earth');
        const miss = ang(a.vInf, far.v);
        ok(miss < 0.05, `asymptote matches the integrated path to ${miss.toFixed(4)}°`);
        // NEGATIVE CONTROL: ignoring Earth's gravity (straight line) misses by the bend angle
        ok(near(ang(v0, far.v), a.bendDeg, 0.05), `no-gravity control is off by the bend, ${a.bendDeg.toFixed(1)}°`);
    }
    const slow = R.incomingAsymptote([M.R_EARTH, 0, 0], [-12e3 * Math.sin(1), 12e3 * Math.cos(1), 0]);
    const fast = R.incomingAsymptote([M.R_EARTH, 0, 0], [-30e3 * Math.sin(1), 30e3 * Math.cos(1), 0]);
    ok(slow.bendDeg > 5 * fast.bendDeg, `slow arrivals bend more (${slow.bendDeg.toFixed(1)}° vs ${fast.bendDeg.toFixed(1)}°)`);
    ok(R.incomingAsymptote([M.R_EARTH, 0, 0], [0, 9e3, 0]) === null, 'a bound state has no asymptote');
    const radial = R.incomingAsymptote([M.R_EARTH, 0, 0], [-20e3, 0, 0]);
    ok(radial.bendDeg === 0 && rel(radial.speed, M.vInfinity(20e3)) < 1e-12 && radial.vInf[0] < 0, 'an exactly vertical arrival is not bent (zero angular momentum handled)');
    const nearRadial = R.incomingAsymptote([M.R_EARTH, 0, 0], [-20e3, 20, 0]);
    ok(nearRadial.bendDeg < 0.01 && rel(nearRadial.speed, radial.speed) < 1e-6, 'and the general branch joins it continuously');
}

// ── 7 ───────────────────────────────────────────────────────────────────────
section('7. heliocentric conventions');
{
    const circ = R.heliocentricElements([-R.AU_M, 0, 0], [0, -R.V_EARTH_ORBIT, 0]);
    ok(circ.bound && near(circ.aAu, 1, 1e-4) && circ.e < 1e-4 && circ.incDeg < 1e-6, 'Earth\'s own state is a circular 1 au orbit, i = 0 (prograde)');
    ok(near(circ.tisserand, R.A_JUPITER_AU + 2 * Math.sqrt(1 / R.A_JUPITER_AU), 1e-3), 'Tisserand of that orbit');
    ok(R.heliocentricElements([-R.AU_M, 0, 0], [0, -43e3, 0]).bound === false, 'faster than 42.1 km/s at 1 au is unbound');
    ok(R.heliocentricElements([-R.AU_M, 0, 0], [0, R.V_EARTH_ORBIT, 0]).incDeg > 179, 'reversed velocity is retrograde');

    const P = { speedKms: 20, angleDeg: 90, latDeg: 0, sunLonDeg: 0, obliquityDeg: 0, spin: false };
    const noon = R.backtrack({ ...P, localHour: 12 }), midnight = R.backtrack({ ...P, localHour: 0 });
    ok(noon.elongationDeg < 0.01, `vertical at noon comes out of the Sun (${noon.elongationDeg.toFixed(3)}°)`);
    ok(midnight.elongationDeg > 179.99, 'vertical at midnight comes from the anti-Sun');
    const vinf = M.vInfinity(20e3) / 1000, vE = R.V_EARTH_ORBIT / 1000;
    const dawn = R.backtrack({ ...P, localHour: 6 }), dusk = R.backtrack({ ...P, localHour: 18 });
    // dawn is the LEADING side: a vertical impactor there met Earth head-on
    ok(near(dawn.orbit.vHelioKms, vE - vinf, 0.01), `dawn = leading side: heliocentric speed ${dawn.orbit.vHelioKms.toFixed(2)} = ${vE.toFixed(2)} − ${vinf.toFixed(2)}`);
    ok(near(dusk.orbit.vHelioKms, vE + vinf, 0.01), 'dusk = trailing side: it caught Earth up');
    ok(dusk.cls === 'unbound' && dawn.cls === 'asteroidal', 'at 20 km/s: overtaking ⇒ unbound, head-on ⇒ a bound inner orbit');
    ok(dawn.orbit.QAu < 1.001 && dusk.orbit.qAu < 1.001, 'both orbits pass through 1 au');
    const h0 = R.backtrack({ speedKms: 20, angleDeg: 55, latDeg: 21.3, localHour: 0 }), h24 = R.backtrack({ speedKms: 20, angleDeg: 55, latDeg: 21.3, localHour: 24 });
    ok(near(h0.orbit.e, h24.orbit.e, 1e-9), '24 h periodic');
    // Earth's spin is a small correction, not zero
    const spun = R.backtrack({ speedKms: 20, angleDeg: 55, latDeg: 21.3, localHour: 10 }), still = R.backtrack({ speedKms: 20, angleDeg: 55, latDeg: 21.3, localHour: 10, spin: false });
    const d = Math.abs(spun.geocentric.vInfKms - still.geocentric.vInfKms);
    ok(d > 0.01 && d < 0.5, `Earth's spin changes v∞ by ${d.toFixed(2)} km/s`);
    // a steep arrival from the NE at 21°N comes from the northern sky
    ok(spun.radiant.decDeg > 20 && spun.radiant.decDeg < 70, `radiant declination ${spun.radiant.decDeg.toFixed(0)}°N`);

    const lat = O.CRATER.centre.latDeg;
    const slowFam = R.orbitFamily({ latDeg: lat, speedKms: 12 }), fastFam = R.orbitFamily({ latDeg: lat, speedKms: 30 });
    ok(slowFam.share.asteroidal === 1, 'at 12 km/s every hour gives an asteroidal orbit (no constraint)');
    ok(fastFam.share.unbound > 0.3, `at 30 km/s ${(fastFam.share.unbound * 100).toFixed(0)} % of hours are unbound`);
    ok(near(Object.values(fastFam.share).reduce((a, b) => a + b, 0), 1, 1e-12), 'class shares sum to 1');
    const speeds = [14, 17, 20, 24, 28, 34];
    const hc = R.hourConstraint({ latDeg: lat, speeds, speedWeights: speeds.map(R.asteroidSpeedDensity), hours: 24 });
    ok(hc.overall > 0.1 && hc.overall < 0.5, `main-belt-like for ${(hc.overall * 100).toFixed(0)} % of the unknowns`);
    const pre = hc.fraction[4], day = hc.fraction[10];
    ok(day > 5 * pre, `mid-morning ${(day * 100).toFixed(0)} % vs pre-dawn ${(pre * 100).toFixed(0)} %`);
    const map = R.orbitMap({ latDeg: lat });
    ok(map.length === 11 && map[0].cells.length === 48 && map.every((r) => r.cells.every((c) => R.ORBIT_CLASSES.includes(c.cls))), 'orbit map is complete');
}

// ── 8 ───────────────────────────────────────────────────────────────────────
section('8. climate box');
{
    const soot = O.CLIMATE_TARGETS.find((c) => c.id === 'soot');
    const tau0 = M.opticalDepth(soot.massTg, soot.agent);
    ok(rel(tau0, 15000e12 / M.A_EARTH * 10) < 1e-12 && tau0 > 100, `15 000 Tg of soot is optical depth ${tau0.toFixed(0)}`);
    ok(M.EXTINCTION_M2_G.verified === false, 'extinction coefficients are flagged as recalled');
    const life = M.lifetimeFromDarkness(tau0, soot.darkYears);
    const run = M.impactWinter({ tau0, lifetimeYr: life });
    ok(near(run.darkYears, soot.darkYears, 0.05), `the box's darkness ends at ${run.darkYears?.toFixed(2)} yr (anchored on the published ${soot.darkYears})`);
    ok(M.lifetimeFromDarkness(1, 2) === null, 'a load too thin to be dark has no anchor');
    ok(run.light[0] < 1e-100 && run.light[run.light.length - 1] > 0.999, 'pitch dark at first, clear by year 30');
    // exact step: constant forcing ⇒ T(t) = (F/λ)(1 − e^(−λt/C))
    const dark = M.impactWinter({ tau0: 1e6, lifetimeYr: 1e9, years: 5 });
    const exact = -M.ABSORBED_SOLAR / EBM_FEEDBACK * (1 - Math.exp(-EBM_FEEDBACK * 5 / EBM_HEAT_CAPACITY));
    ok(rel(dark.T[dark.T.length - 1], exact) < 1e-9, 'exact exponential step under constant darkness');
    // MEASURED: a mixed-layer box over-cools several-fold against the GCM
    ok(run.peakCoolingK > 2 * soot.peakCoolingK, `mixed-layer box: −${run.peakCoolingK.toFixed(0)} K vs the GCM's −${soot.peakCoolingK} K (pinned as measured)`);
    const dep = M.impliedOceanDepth({ tau0, lifetimeYr: life, targetCoolingK: soot.peakCoolingK });
    ok(near(M.impactWinter({ tau0, lifetimeYr: life, heatCapacity: dep.heatCapacity, years: 40 }).peakCoolingK, soot.peakCoolingK, 0.01), 'impliedOceanDepth lands on the target');
    ok(dep.oceanDepthM > 150 && dep.oceanDepthM < 1500, `equivalent ocean layer ${dep.oceanDepthM.toFixed(0)} m`);
    ok(near(M.OCEAN_W_YR_PER_M * 60, EBM_HEAT_CAPACITY, 1.5), 'the volcano engine\'s C is ~60 m of ocean on this conversion');
    const co2 = M.co2Forcing(425);
    ok(near(co2.addedPpm, 54.4, 0.5) && co2.forcingWm2 > 0.3 && co2.forcingWm2 < 0.7, `425 Gt CO₂ = +${co2.addedPpm.toFixed(0)} ppm, +${co2.forcingWm2.toFixed(2)} W/m²`);
    const re = M.reentryHeating();
    ok(re.solarConstants > 5 && re.solarConstants < 50, `re-entry upper bound ${re.solarConstants.toFixed(0)} × the Sun`);
}

// ── 9 ───────────────────────────────────────────────────────────────────────
section('9. the 3-D scene kernel');
{
    const b = R.reconstructImpactor({ scenario: 'asteroid' });
    const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med });
    const tl = SM.timeline(fwd, { fromAzimuthDeg: 45 });
    ok(SM.SKETCH.verified === false, 'the collapse sketch is flagged as a sketch');
    ok(rel(tl.transientRadiusKm * 2, fwd.transientKm) < 1e-12 && rel(tl.finalRadiusKm * 2, fwd.finalKm) < 1e-12 && rel(tl.transientDepthKm, fwd.transientDepthKm) < 1e-12, 'crater sizes are the forward model\'s');
    ok(rel(tl.fireballKm, fwd.fireballKm) < 1e-12, 'fireball radius is the forward model\'s');
    ok(tl.contactS < tl.atmosphereS && tl.atmosphereS < 20 && tl.formS > 30 && tl.formS < 200 && tl.collapseEndS < SM.END_S, `clock: bury ${tl.contactS.toFixed(1)} s < air ${tl.atmosphereS.toFixed(1)} s; bowl ${tl.formS.toFixed(0)} s; collapse done ${tl.collapseEndS.toFixed(0)} s`);
    ok(tl.diameterKm > SM.REFERENCE.everestKm && tl.diameterKm > SM.REFERENCE.cruiseKm, 'the body is taller than Everest and than cruise altitude');

    // the body: straight line at the reconstructed speed, angle and bearing
    const a = SM.impactorState(tl, -10), c = SM.impactorState(tl, -4);
    const d = Math.hypot(a.east - c.east, a.north - c.north, a.up - c.up);
    ok(rel(d, 6 * tl.speedKms) < 1e-12, 'it covers speed × time');
    ok(near(Math.atan2(a.up - c.up, Math.hypot(a.east - c.east, a.north - c.north)) * 180 / Math.PI, tl.angleDeg, 1e-9), 'at the reconstructed angle to the ground');
    ok(a.east > 0 && a.north > 0 && near(a.east, a.north, 1e-9), 'coming from the north-east');
    const dir = SM.travelDirection(tl);
    ok(near(Math.hypot(dir.east, dir.north, dir.up), 1, 1e-12) && dir.east < 0 && dir.north < 0 && dir.up < 0, 'travel direction is a unit vector pointing south-west and down');
    const touch = SM.impactorState(tl, 0);
    ok(near(touch.up, tl.diameterKm / 2, 1e-12) && touch.east === tl.touchdown.east && touch.north === tl.touchdown.north && touch.remaining === 1, 't = 0 is first contact, at the touchdown point (uprange of the final centre: tests/chicxulub-crater.mjs)');
    const ts = SM.timeline(fwd, { fromAzimuthDeg: 45, crater: 'sketch' });       // the law before the published runs, kept as the control
    ok(SM.impactorState(tl, tl.contactS).remaining === 0 && SM.impactorState(tl, tl.contactS / 2).remaining === 0.5, 'consumed over the contact time');
    ok(!SM.impactorState(tl, -SM.APPROACH_S).inAtmosphere && SM.impactorState(tl, -tl.atmosphereS * 0.5).inAtmosphere, 'enters the air at 100 km');
    let lo = 9, hi = 0; for (let i = 0; i < 4000; i++) { const u = Math.cos(i * 2.399) , v = Math.sin(i * 2.399), z = 1 - 2 * (i + 0.5) / 4000, q = Math.sqrt(1 - z * z); const f = SM.lumpiness(q * u, q * v, z); lo = Math.min(lo, f); hi = Math.max(hi, f); }
    ok(lo > 0.75 && hi < 1.25 && hi - lo > 0.1, `rock shape factor ${lo.toFixed(2)}–${hi.toFixed(2)} (lumpy, bounded)`);
    ok(SM.lumpiness(0.3, 0.4, 0.5, 66) === SM.lumpiness(0.3, 0.4, 0.5, 66), 'deterministic shape');

    // the ground
    ok(SM.surfaceHeightKm(tl, 0, -5) === 0 && SM.craterRadiusKm(tl, -5) === 0, 'undisturbed before contact');
    ok(near(SM.surfaceHeightKm(ts, 0, ts.formS - 1e-9), -ts.transientDepthKm, 1e-6), 'the sketch\'s bowl reaches the transient depth');
    ok(near(SM.craterRadiusKm(ts, ts.formS), ts.transientRadiusKm, 1e-9) && near(SM.craterRadiusKm(tl, tl.formS), tl.transientRadiusKm, 0.3) && near(SM.craterRadiusKm(tl, SM.END_S), tl.finalRadiusKm, 1e-9), 'radius: transient at formation, final at the end');
    let mono = true, prev = 0; for (let t = 0.5; t <= SM.END_S; t += 0.5) { const r = SM.craterRadiusKm(tl, t); if (r < prev - 1e-12) mono = false; prev = r; }
    ok(mono, 'the hole never shrinks');
    // continuity in time at the two seams, everywhere
    let jump = 0; for (let r = 0; r <= 300; r += 1.5) for (const ts of [tl.formS, tl.collapseEndS]) jump = Math.max(jump, Math.abs(SM.surfaceHeightKm(tl, r, ts - 1e-6) - SM.surfaceHeightKm(tl, r, ts + 1e-6)));
    ok(jump < 1e-3, `no jump in the ground at either seam (${jump.toExponential(1)} km)`);
    // continuity in space
    let step = 0; for (const t of [5, 40, tl.formS, 150, 250, 600]) for (let r = 0; r < 300; r += 0.05) step = Math.max(step, Math.abs(SM.surfaceHeightKm(tl, r + 0.05, t) - SM.surfaceHeightKm(tl, r, t)));
    ok(step < 0.6, `no cliff taller than ${step.toFixed(2)} km per 50 m of ground`);
    ok(Math.abs(SM.surfaceHeightKm(tl, 440, 600)) < 0.02, 'far ground is undisturbed');
    const end = (r) => SM.surfaceHeightKm(tl, r, SM.END_S);
    ok(near(end(tl.finalRadiusKm), tl.finalRimKm, 1e-9) && end(0) < 0 && near(end(0), -tl.finalDepthKm, 0.01), `final: rim +${tl.finalRimKm.toFixed(2)} km at the final radius, floor −${tl.finalDepthKm.toFixed(2)} km`);
    ok(end(tl.peakRingRadiusKm) - end(tl.peakRingRadiusKm - 15) > 0.3 && end(tl.peakRingRadiusKm) - end(tl.peakRingRadiusKm + 15) > 0.2, 'a peak ring stands on the floor at the measured radius');
    ok(near(tl.peakRingRadiusKm * 2, O.CRATER.peakRingDiameterKm.value, 1e-9), 'peak ring diameter is the measured one');
    const mid = tl.runs.peakS;
    ok(SM.surfaceHeightKm(tl, 0, mid) > 2 && SM.surfaceHeightKm(tl, 0, mid) < tl.runs.peakKm + 1e-6 && SM.surfaceHeightKm(tl, 0, SM.END_S) < 0, `the centre rebounds above the surface mid-collapse (+${SM.surfaceHeightKm(tl, 0, mid).toFixed(1)} km at the final centre, ${tl.runs.peakKm.toFixed(1)} at the summit) and falls back`);
    ok(rel(SM.curvatureDropKm(100), 0.785) < 0.01, 'Earth curves 0.78 km in 100 km');
    // the final basin's structure (a sketch of the published seismic sections: terraces, a broken peak ring, outer ring faults)
    {
        let tj = 0; for (let u = 0; u < 1; u += 1e-4) tj = Math.max(tj, Math.abs(SM.terraceLevel(u + 1e-4) - SM.terraceLevel(u)));
        ok(SM.terraceLevel(0) === 0 && SM.terraceLevel(1) === 1 && tj < 0.01, `terraces climb floor → rim with no jump (${tj.toExponential(1)} per 1e-4)`);
        let rises = 0; for (let u = 0.005; u < 1; u += 0.005) if (SM.terraceLevel(u + 0.005) - SM.terraceLevel(u) > 0.02) rises++;
        let dips = 0; for (let u = 0.005; u < 1; u += 0.005) if (SM.terraceLevel(u + 0.005) < SM.terraceLevel(u)) dips++;
        ok(rises > 0 && rises < 40 && dips > 100, `the wall is ${SM.SKETCH.terraceBlocks} back-tilted blocks and scarps, not a ramp (${rises} steep, ${dips} tilted-back steps of 199)`);
        // (the crater's OWN relief — the sloping old sea floor under it is the next section's)
        const fin = (r, az) => SM.craterHeightKm(tl, r, SM.END_S, az);
        let cliff = 0, mean = 0, n = 0;
        for (let a = 0; a < 360; a += 3) { const az = a * Math.PI / 180; for (let r = 0; r < 300; r += 0.05) cliff = Math.max(cliff, Math.abs(fin(r + 0.05, az) - fin(r, az))); }
        ok(cliff < 0.6, `with the structure, still no cliff taller than ${cliff.toFixed(2)} km per 50 m`);
        for (let a = 0; a < 360; a += 1) { const az = a * Math.PI / 180; mean += fin(30, az); n++; }
        ok(near(mean / n, -tl.finalDepthKm, 3 * SM.SKETCH.floorHummockKm), `the floor is −${tl.finalDepthKm.toFixed(2)} km on average round the circle (${(mean / n).toFixed(2)})`);
        ok(near(fin(tl.finalRadiusKm, 1.234), tl.finalRimKm, 0.15), 'the rim is still the rim height wherever you stand on it');
        // the peak ring is centred DOWNRANGE: its crest is farther out on the downrange side
        const crest = (az) => { let best = -9, at = 0; for (let r = 30; r < SM.terraceStartKm(tl); r += 0.1) { const h = fin(r, az); if (h > best) { best = h; at = r; } } return at; };
        let dn = 0, up = 0; for (let k = -6; k <= 6; k++) { dn += crest(tl.downrangeAzRad + k * 0.05); up += crest(tl.downrangeAzRad + Math.PI + k * 0.05); }
        ok(dn / 13 - up / 13 > tl.peakRingOffsetKm, `peak-ring crest ${(dn / 13).toFixed(1)} km downrange vs ${(up / 13).toFixed(1)} km uprange (centre offset ${tl.peakRingOffsetKm.toFixed(1)} km, Collins et al. 2020)`);
        // the outer ring faults drop the ground inside them
        const blanket = (r) => SM.surfaceHeightKm(tl, r, SM.END_S) - tl.finalRimKm * (tl.finalRadiusKm / r) ** 3;
        ok(near(blanket(tl.outerRingRadiusKm - 4), -SM.SKETCH.outerThrowKm, 0.01) && Math.abs(blanket(tl.outerRingRadiusKm + 4)) < 1e-6, `the outer ring at ${(2 * tl.outerRingRadiusKm).toFixed(0)} km (the measured 190 km rim, scaled) is a down-thrown step`);
        // the blocks break away late: half-way through the collapse the wall is still smooth
        const halfS = tl.formS + 0.3 * (tl.collapseEndS - tl.formS);
        const minima = (t) => { let m = 0; for (let r = SM.terraceStartKm(tl) + 0.1; r < tl.finalRadiusKm - 0.1; r += 0.1) { const a = SM.surfaceHeightKm(tl, r - 0.1, t), b = SM.surfaceHeightKm(tl, r, t), c = SM.surfaceHeightKm(tl, r + 0.1, t); if (b < a && b < c) m++; } return m; };
        ok(SM.collapseProgress(tl, halfS) < 0.5 && minima(halfS) <= 1 && minima(SM.END_S) >= SM.SKETCH.terraceBlocks - 1, `the blocks break away late in the collapse (${minima(halfS)} benches early, ${minima(SM.END_S)} at the end)`);
        // the stage's cached field is the same numbers
        { const rs = [], az = []; for (let i = 0; i < 400; i++) { rs.push((i * 0.731) % 140); az.push(i * 2.399); }
          const fld = SM.groundField(tl, rs, az), out = new Float64Array(rs.length); let worst = 0, wr = 0;
          for (const t of [-3, 0.5, 20, tl.formS - 0.1, tl.formS + 1, 150, 250, tl.collapseEndS - 0.1, 600]) {
              fld.heightsAt(t, out);
              for (let i = 0; i < rs.length; i++) { worst = Math.max(worst, Math.abs(out[i] - SM.surfaceHeightKm(tl, rs[i], t, az[i]))); wr = Math.max(wr, Math.abs(fld.ringAt(t, i) - SM.peakRingWeight(tl, rs[i], az[i], t))); }
          }
          ok(worst < 1e-9 && wr < 1e-12, `the stage's cached ground field equals surfaceHeightKm (${worst.toExponential(1)} km) and the ring weight`); }
        ok(SM.surfaceHeightKm(tl, 50, SM.END_S, 1.0) === SM.surfaceHeightKm(tl, 50, SM.END_S, 1.0) && SM.peakRingWeight(tl, tl.peakRingRadiusKm, tl.downrangeAzRad, 10) === 0, 'deterministic; no peak ring before the collapse');
    }

    // the sky
    ok(SM.landingRadiusKm(10) === 0 && SM.landingRadiusKm(SM.END_S) > 2000, 'debris front starts at the crater and is past 2000 km in 15 min');
    for (const km of [100, 500, 1500]) { const T = M.ballisticFlight(km * 1000).timeS; ok(rel(SM.landingRadiusKm(T), km) < 0.01, `landing front at ${T.toFixed(0)} s is ${km} km (inverse of the flight time)`); }
    const cu = SM.curtainState(tl, 30);
    ok(cu.visible && near(cu.baseKm, SM.craterRadiusKm(tl, 30), 1e-9) && cu.topKm > cu.baseKm, 'the curtain stands on the rim and leans outward');
    ok(!SM.curtainState(tl, 0.1).visible && !SM.curtainState(tl, SM.END_S).visible, 'no curtain before the body is buried, none once it has left the scene');
    const fb = SM.fireballState(tl, 400);
    ok(near(fb.radiusKm, tl.fireballKm, 1e-3) && SM.fireballState(tl, 5).radiusKm < tl.fireballKm * 0.5 && fb.opacity < 0.1, 'fireball grows to its radius and fades');

    // the clock: one slider from the approach to thirty years
    let worst = 0; for (let s = 0; s <= 1.0001; s += 0.005) worst = Math.max(worst, Math.abs(SM.timeToSlider(SM.sliderToTime(s)) - Math.min(1, s)));
    ok(worst < 1e-9, 'slider ↔ time round trip');
    ok(SM.sliderToTime(0) === -SM.APPROACH_S && rel(SM.sliderToTime(1), SM.LONG_END_S) < 1e-9 && Math.abs(SM.sliderToTime(SM.timeToSlider(0))) < 1e-9, 'slider spans approach → 30 years, with contact inside it');
    let incr = true; for (let s = 0.005; s <= 1; s += 0.005) if (!(SM.sliderToTime(s) > SM.sliderToTime(s - 0.005))) incr = false;
    ok(incr, 'time increases along the whole slider');
    const share = (a, b) => SM.timeToSlider(b) - SM.timeToSlider(a);
    ok(share(0, 900) > 0.15 && share(900, 2 * 86400) > 0.15 && share(2 * 86400, SM.LONG_END_S) > 0.2, `seconds, hours and years each get room (${[share(0, 900), share(900, 172800), share(172800, SM.LONG_END_S)].map((x) => (x * 100).toFixed(0) + ' %').join(' / ')})`);
    ok(SM.chapterAt(-3) === 'approach' && SM.chapterAt(60) === 'crater' && SM.chapterAt(600) === 'crater' && SM.chapterAt(SM.END_S) === 'region' && SM.chapterAt(3600) === 'planet', 'chapters: approach → crater → the sea round it, for the wave → planet');
    const cl = SM.climateTrack();
    const ids = [-15, -3, tl.contactS / 2, 30, 200, 800, 3600, 20 * 3600, 10 * 86400, SM.YEAR_S, 2.5 * SM.YEAR_S, 8 * SM.YEAR_S, 15 * SM.YEAR_S].map((t) => SM.phaseAt(tl, t).id);
    ok(ids.join() === SM.PHASES.join(), `phases in order: ${ids.join(' → ')}`);
    ok(SM.formatClock(-12.34) === 'T−12 s' && SM.formatClock(3.21) === 'T+3.2 s' && SM.formatClock(230) === 'T+3 min 50 s' && SM.formatClock(30000) === 'T+8 h 20 min' && SM.formatClock(5e6) === 'T+58 days' && SM.formatClock(1.2e8) === 'T+3.8 years', 'clock text from seconds to years');

    // the planet: four fronts at the timeline's own speeds, stopping at the antipode
    const f0 = SM.frontsAt(0), f1 = SM.frontsAt(1000);
    ok(Object.values(f0).every((x) => x.km === 0 && !x.done), 'no front before contact');
    ok(near(f1.seismic.km, M.SEISMIC_SPEED, 1e-9) && near(f1.blast.km, M.SOUND_SPEED, 1e-9), 'shaking and blast travel at impact-model\'s speeds');
    ok(near(f1.debris.km, SM.landingRadiusKm(1000), 1e-12) && f1.seismic.km > f1.debris.km && f1.debris.km > f1.blast.km && f1.blast.km > f1.tsunami.km, 'order at 1000 s: shaking, debris, blast, tsunami');
    for (const km of [500, 3000, 12000]) ok(rel(SM.frontsAt(M.tsunamiAt(km * 1000).arrivalS).tsunami.km, km) < 1e-6 && rel(SM.frontsAt(M.effectsAt(fwd, km).seismic.arrivalS).seismic.km, km) < 1e-9, `fronts invert Step 3's arrival times at ${km} km`);
    let fmono = true, pf = SM.frontsAt(1); for (let t = 2; t < 4e5; t *= 1.07) { const f = SM.frontsAt(t); for (const k of Object.keys(f)) if (f[k].km < pf[k].km - 1e-9 || f[k].km > SM.HALF_CIRCUMFERENCE_KM) fmono = false; pf = f; }
    ok(fmono, 'no front goes backwards or past the antipode');
    ok(near(SM.HALF_CIRCUMFERENCE_KM, 20015, 1) && SM.frontsAt(4e5).tsunami.done && SM.frontsAt(4e5).blast.done, 'everything has crossed the planet within five days');
    ok(rel(SM.frontsAt(SM.frontArrivalS('blast')).blast.km, SM.HALF_CIRCUMFERENCE_KM) < 1e-6 && near(SM.frontArrivalS('blast') / 3600, 16.85, 0.05), 'the blast reaches the far side in 16.8 h');
    ok(rel(SM.landingRadiusKm(SM.frontArrivalS('debris', SM.DEBRIS_MOST_KM)), SM.DEBRIS_MOST_KM) < 1e-3, 'debris mark is the exact flight time to 90 % of the way');

    // the sky: anchored on the published darkness, cooling to the published depth
    ok(SM.skyAt(-5).light === 1 && SM.skyAt(-5).tempK === 0 && near(1 - SM.skyAt(3600).light, SM.underCloud(3600), 1e-6) && SM.underCloud(3600) > 0.3 && SM.underCloud(3600) < 0.7, `clear before impact; an hour after, dark under the cloud that covers ${(100 * SM.underCloud(3600)).toFixed(0)} % of the planet`);
    ok(cl.darkStartS > 10 * 3600 && cl.darkStartS < 2 * 86400 && near(cl.darkEndS / SM.YEAR_S, 1.63, 0.05), `dark from day ${(cl.darkStartS / 86400).toFixed(0)} to year ${(cl.darkEndS / SM.YEAR_S).toFixed(1)}`);
    ok(SM.skyAt((cl.darkStartS + cl.darkEndS) / 2).light < M.DARK_THRESHOLD && SM.skyAt(cl.darkEndS * 1.6).light > 3 * M.DARK_THRESHOLD && SM.skyAt(cl.darkEndS * 4).light > 0.95, 'below the photosynthesis threshold inside that window, coming back slowly after it, and whole by year 6.5');
    ok(near(cl.coldestK, cl.targetCoolingK, 0.3) && near(SM.skyAt(cl.coldestS).tempK, -cl.coldestK, 0.05) && cl.coldestS > cl.darkEndS, `coldest (−${cl.coldestK.toFixed(1)} K) after the first light returns`);
    ok(Math.abs(SM.skyAt(SM.LONG_END_S).tempK) < 0.1 && near(cl.nearlyS / SM.YEAR_S, 9.6, 0.5) && near(cl.recoveredS / SM.YEAR_S, 12, 0.7), `and back: within 2 °C after ${(cl.nearlyS / SM.YEAR_S).toFixed(1)} yr, 1 °C after ${(cl.recoveredS / SM.YEAR_S).toFixed(1)} (after.js; its own gate is chicxulub-after.mjs)`);
    {   // the two-layer box: same cold, exact heat budget, and (measured) still no recovery
        const soot = O.CLIMATE_TARGETS.find((c) => c.id === 'soot');
        const tau0 = M.opticalDepth(soot.massTg, soot.agent), lifetimeYr = M.lifetimeFromDarkness(tau0, soot.darkYears);
        const Ct = M.impliedOceanDepth({ tau0, lifetimeYr, targetCoolingK: soot.peakCoolingK }).heatCapacity;
        const one = M.impactWinter({ tau0, lifetimeYr, heatCapacity: Ct, years: 30 });
        const run = (g, extra = {}) => M.impactWinterLayered({ tau0, lifetimeYr, totalHeatCapacity: Ct, years: 30, stableExchange: g, ...extra });
        const mid = run(M.LAYERED.stableExchange), end = (r) => r.T[r.T.length - 1];
        ok(Math.abs(mid.peakCoolingK - one.peakCoolingK) < 0.05 && Math.abs(mid.peakAtYr - one.peakAtYr) < 0.05, 'two layers cool exactly as the one box does (mixed while the surface is the colder)');
        ok(mid.heatBalanceError < 1e-9, 'two layers: heat stored = heat in, to rounding');
        ok(near(mid.restratifiedYr, mid.peakAtYr, 0.01) && mid.T.every((v, i) => v >= mid.Tdeep[i] - 1e-12), 'the surface is never colder than the water under it, and floats from the coldest moment on');
        ok(Math.abs(end(run(1e4, { dt: 1 / 20000 })) - end(one)) < 0.05, 'infinite exchange is the one box again');
        const [gLo, gHi] = M.LAYERED.exchangeRange, a = end(run(gLo)), b = end(run(gHi));
        ok(a > b && b > end(one) && a < -M.LAYERED.recoveredWithinK && run(gLo).recoveredYr == null,
            `MEASURED: a second ocean layer does not give a recovery — ${a.toFixed(1)} … ${b.toFixed(1)} K at 30 yr (one box ${end(one).toFixed(1)})`);
        const cut = run(0, { years: 40 });
        ok(cut.recoveredYr > 10 && cut.recoveredYr < 20, `even cut off from the deep water the surface needs ${cut.recoveredYr.toFixed(0)} yr — the limit is C_s/λ, not the deep ocean`);
        ok(M.LAYERED.verified === false, 'the exchange coefficient is flagged unverified');
    }
    const sh = SM.skyShade(cl.darkStartS * 3);
    ok(sh.dim >= 0.45 && sh.dim < 0.5 && SM.skyShade(-1).dim === 1 && near(SM.skyShade(cl.coldestS).cold, 1, 0.01), 'display shade: dim never below 0.45, cold tracks the cooling');
    const evs = SM.timelineEvents(tl);
    ok(evs.length === 10 && evs.every((e, i) => i === 0 || (e.t >= evs[i - 1].t && e.slider >= evs[i - 1].slider)) && evs[0].id === 'contact' && evs.every((e) => near(SM.sliderToTime(e.slider), e.t, 1e-6 * Math.max(1, e.t))), 'ten marks, in order, each at its own slider position (no mark for the flooding: the stretch after the crater is full — measured)');

    // the renderer holds no physics: no scaling-law call, no typed crater number
    const src = fs.readFileSync(new URL('../js/chicxulub/stage.js', import.meta.url), 'utf8');
    ok(!/impact-model|reconstruct\.js|Math\.sqrt|Math\.pow|\*\* ?0\.\d/.test(src), 'stage.js imports no physics kernel and has no power law of its own');
    ok(/camera\.up/.test(src) === false || !/camera\.up\.set/.test(src), 'stage.js never moves camera.up');
}

// ── 10 ──────────────────────────────────────────────────────────────────────
section('10. constraints: fit, tests, and the system of variables');
{
    ok(R.EJECTA_FIT.length === 2 && R.EJECTA_FIT.every((e) => e.distanceKm > 500 && e.logSigma > 0.5), 'two ejecta sections are fitted, each with a stated factor-of-two-or-more width');
    ok(!R.EJECTA_FIT.some((e) => e.name.startsWith('Beloc')), 'Beloc (distance at the time unknown) is NOT fitted');
    const withE = R.reconstructImpactor({ scenario: 'asteroid' }), noE = R.reconstructImpactor({ scenario: 'asteroid', useEjecta: false });
    ok(withE.diameterKm.hi - withE.diameterKm.lo < noE.diameterKm.hi - noE.diameterKm.lo, `the ejecta narrow the diameter (${(withE.diameterKm.hi - withE.diameterKm.lo).toFixed(1)} vs ${(noE.diameterKm.hi - noE.diameterKm.lo).toFixed(1)} km wide)`);

    const f = C.fit(), f2 = C.fit();
    ok(Object.is(f.chi2, f2.chi2) && C.PARAM_KEYS.every((k) => Object.is(f.vars[k], f2.vars[k])), 'the fit is deterministic');
    ok(f.dof === C.FITTED.length - C.PARAMS.length && f.dof === 2, `${C.FITTED.length} fitted rows, ${C.PARAMS.length} variables, ${f.dof} degrees of freedom`);
    ok(f.chi2 < 2 * f.dof + 2, `best fit χ² = ${f.chi2.toFixed(2)} on ${f.dof} dof — the fitted evidence is mutually consistent`);
    ok(f.rows.filter((r) => r.group === 'fitted').every((r) => Math.abs(r.z) < 1.5), 'no fitted row is more than 1.5σ off');
    ok(C.PARAMS.every((p) => f.vars[p.key] > p.lo * 1.001 && f.vars[p.key] < p.hi * 0.999), 'the best fit is inside every bound');
    // it is a minimum: every single-variable nudge raises χ²
    let isMin = true; for (const p of C.PARAMS) for (const k of [0.97, 1.03]) if (C.evaluate({ ...f.vars, [p.key]: f.vars[p.key] * k }).chi2 < f.chi2 - 1e-9) isMin = false;
    ok(isMin, 'no ±3 % step in any variable lowers χ²');
    // the grid posterior and the fit agree
    // the best-fitting POINT sits at the slow, large end of a skewed valley; the grid posterior's median is further along it.
    // They are two summaries of one surface: the fit must lie inside the posterior's size range and at its slow edge.
    ok(f.vars.diameterKm > withE.diameterKm.lo && f.vars.diameterKm < withE.diameterKm.hi && f.vars.speedKms > 0.9 * withE.speedKms.lo && f.vars.speedKms < withE.speedKms.med,
        `fit (${f.vars.diameterKm.toFixed(1)} km, ${f.vars.speedKms.toFixed(1)} km/s) vs grid posterior (${withE.diameterKm.med.toFixed(1)} km, ${withE.speedKms.med.toFixed(1)} km/s): same valley`);
    const ev = C.evaluate(f.vars);
    ok(near(ev.chi2, f.chi2, 1e-12) && near(ev.chi2, ev.rows.filter((r) => r.group === 'fitted').reduce((s, r) => s + r.z * r.z, 0), 1e-12), 'χ² is the sum of the fitted rows\' z²');
    ok(C.evaluate(f.vars, { use: ['rim'] }).chi2 < ev.chi2 + 1e-12, 'a subset of rows gives a smaller χ²');

    // held-out rows are predictions, and they are reported as they fall
    const held = Object.fromEntries(f.rows.filter((r) => r.group === 'held').map((r) => [r.id, r.z]));
    ok(Object.keys(held).length === 6, 'six held-out rows');
    console.log(`MEASURE tanis_heldout_z ${held.tanis.toFixed(2)}`);
    ok(Math.abs(held.tanis) < 1, `south-west North Dakota's spherule layer, read after the fit was made, is predicted within 1σ (${held.tanis.toFixed(1)}σ)`);
    // control: the row can fail — the outer ring's body, thrown at the same place, lays down too much
    const big = C.evaluate({ ...f.vars, diameterKm: f.vars.diameterKm * 1.6 }).rows.find((r) => r.id === 'tanis').z;
    ok(big > 2, `control: a body 1.6× as wide would miss that layer by ${big.toFixed(1)}σ`);
    ok(held.outerRing < -2, `the outer ring as the rim is ${held.outerRing.toFixed(1)}σ off — the law describes the inner rim (pinned as measured)`);
    ok(Math.abs(held.peakRing) < 2 && Math.abs(held.quake) < 2 && Math.abs(held.energy) < 2, `peak ring ${held.peakRing.toFixed(1)}σ, quake ${held.quake.toFixed(1)}σ, energy ${held.energy.toFixed(1)}σ — predicted within 2σ`);
    console.log(`MEASURE beloc_heldout_z ${held.beloc.toFixed(2)}`);
    console.log(`MEASURE outer_ring_heldout_z ${held.outerRing.toFixed(2)}`);
    ok(Math.abs(held.beloc) < 1, `Beloc, at its 66 Ma distance from the plate model, is predicted within 1σ (${held.beloc.toFixed(1)}σ; at today's distance it missed by −1.7σ — §12)`);
    // NEGATIVE CONTROL: fitting the outer ring instead breaks the ejecta rows
    const outer = M.forward({ diameterKm: f.vars.diameterKm * (190 / f.pred.finalKm) ** (1 / (M.SCALING.finalExp * M.SCALING.expL)), speedKms: f.vars.speedKms, angleDeg: f.vars.angleDeg, density: f.vars.density });
    const eOuter = C.evaluate({ ...f.vars, diameterKm: outer.input.diameterKm });
    ok(near(eOuter.pred.finalKm, 190, 0.5) && eOuter.rows.find((r) => r.id === 'ejecta1').z > 1.5 && eOuter.chi2 > f.chi2 + 4, `scaled to a 190 km rim, the Raton layer is ${eOuter.rows.find((r) => r.id === 'ejecta1').z.toFixed(1)}σ too thick`);

    // sensitivities against the scaling law's own exponents
    const el = C.elasticity(f.vars), an = C.analyticExponents(f.vars.angleDeg);
    let worst = 0; for (const r of el) for (const k of C.PARAM_KEYS) worst = Math.max(worst, Math.abs(r.d[k] - an[r.key][k]));
    ok(worst < 1e-5, `numerical sensitivities match the analytic exponents (worst ${worst.toExponential(1)})`);
    ok(near(el.find((r) => r.key === 'ejecta0').d.diameterKm, 4 * 0.78, 1e-5) && near(el.find((r) => r.key === 'finalKm').d.speedKms, 1.13 * 0.44, 1e-5), 'debris ∝ L^3.12, crater ∝ v^0.50');

    // the eigen-solver, then the stiff and sloppy directions
    const eg = C.symmetricEigen([[2, 1, 0], [1, 2, 0], [0, 0, 5]]);
    ok(near(eg[0].value, 5, 1e-12) && near(eg[1].value, 3, 1e-12) && near(eg[2].value, 1, 1e-12) && near(Math.abs(eg[1].vector[0]), Math.SQRT1_2, 1e-9), 'Jacobi eigen-solver on a known matrix');
    const st = C.stiffness(f.vars);
    ok(st.modes.length === 5 && st.modes.every((m, i) => i === 0 || m.value <= st.modes[i - 1].value) && st.modes.every((m) => near(Object.values(m.weights).reduce((s, x) => s + x * x, 0), 1, 1e-9)), 'five orthonormal directions, stiffest first');
    ok(near(st.modes.reduce((s, m) => s + m.value, 0), st.fisher.reduce((s, r, i) => s + r[i], 0), 1e-6 * st.fisher[0][0]), 'eigenvalues sum to the trace');
    ok(Math.abs(st.modes[0].weights.diameterKm) > 0.8 && st.modes[0].freedom < 0.06, `stiffest direction is the size (±${(st.modes[0].freedom * 100).toFixed(0)} %)`);
    const soft = st.modes.at(-1);
    ok(Math.abs(soft.weights.fDep) > 0.7 && soft.freedom > 1, `sloppiest direction is the iridium share traded against size and speed (free by a factor ${Math.exp(soft.freedom).toFixed(1)})`);
    ok(st.modes[0].value / soft.value > 500, 'three orders of magnitude between stiff and sloppy');
    // the sloppy direction really is cheap to move along, the stiff one is not
    const step = (m, a) => Object.fromEntries(C.PARAMS.map((p) => [p.key, f.vars[p.key] * Math.exp(a * m.weights[p.key])]));
    const dSoft = [0.3, -0.3].map((a) => C.evaluate(step(soft, a)).chi2 - f.chi2), dStiff = [0.3, -0.3].map((a) => C.evaluate(step(st.modes[0], a)).chi2 - f.chi2);
    ok(dSoft.every((d) => d > -1e-6 && d < 0.5) && dStiff.every((d) => d > 20), `a 0.3 step costs Δχ² ${dSoft.map((d) => d.toFixed(2)).join(' / ')} along the sloppy direction and ${dStiff.map((d) => d.toFixed(0)).join(' / ')} along the stiff one`);
    // the fit is a minimum along EVERY eigen-direction, not just along the axes (coordinate descent alone stalled here)
    ok(st.modes.every((m) => [0.05, -0.05, 0.2, -0.2].every((a) => C.evaluate(step(m, a)).chi2 >= f.chi2 - 1e-7)), 'no step along any eigen-direction lowers χ²');
    // NEGATIVE CONTROL: without the population prior, the size–speed trade-off opens right up
    const noSpeed = C.stiffness(f.vars, { use: C.FITTED.filter((r) => r.id !== 'speed').map((r) => r.id) });
    ok(noSpeed.modes.at(-1).freedom > 3 * soft.freedom, `drop the speed prior and the loosest direction is ${(noSpeed.modes.at(-1).freedom / soft.freedom).toFixed(0)}× looser`);

    // profiles: every variable is bounded by the evidence, and contains the fit
    for (const k of C.PARAM_KEYS) {
        const pr = C.profile(k, { n: 25 });
        ok(pr.pinned && pr.lo <= f.vars[k] * 1.08 && pr.hi >= f.vars[k] * 0.92 && near(pr.min, f.chi2, 0.15), `${k}: Δχ² ≤ 1 over ${pr.lo.toPrecision(3)}–${pr.hi.toPrecision(3)}`);
    }
    const pm = C.pairMap('diameterKm', 'speedKms', f.vars, { n: 24 });
    let lowest = Infinity; for (const c of pm.chi2) lowest = Math.min(lowest, c);
    ok(pm.chi2.length === 576 && lowest >= f.chi2 - 1e-9 && lowest < f.chi2 + 0.6, 'the pair map\'s floor is the fit');
    // with the iridium share held, the iridium row pins the size and the size–speed trade-off is hidden (the first page draft)
    const pmHeld = C.pairMap('diameterKm', 'speedKms', f.vars, { n: 24, freeIridium: false });
    const widthOf = (m) => { const cols = new Set(); for (let i = 0; i < m.n; i++) for (let j = 0; j < m.n; j++) if (m.chi2[i * m.n + j] <= f.chi2 + 1) cols.add(i); return cols.size; };
    ok(pm.freeIridium && !pmHeld.freeIridium && widthOf(pm) >= 2 * widthOf(pmHeld), `iridium share free: the good region spans ${widthOf(pm)} size columns; held: ${widthOf(pmHeld)}`);
    ok(!C.pairMap('diameterKm', 'fDep', f.vars, { n: 8 }).freeIridium, 'the share is not re-adjusted when it is one of the axes');

    // leave-one-out and tension
    const loo = C.leaveOneOut(f);
    ok(loo.length === C.FITTED.length, 'one refit per fitted row');
    const by = Object.fromEntries(loo.map((l) => [l.id, l]));
    ok(Math.abs(by.rim.predictedZ) < 1.5 && Math.abs(by.ejecta0.predictedZ) < 1.5 && Math.abs(by.ejecta1.predictedZ) < 1.5, `rim and both ejecta sections are each predicted by the others (${by.rim.predictedZ.toFixed(1)}, ${by.ejecta0.predictedZ.toFixed(1)}, ${by.ejecta1.predictedZ.toFixed(1)}σ)`);
    ok(by.iridium.loosens === 'fDep', 'the iridium row is the only thing that fixes the iridium share');
    ok(Math.abs(by.angle.predictedZ) > 3, `nothing else constrains the angle (${by.angle.predictedZ.toFixed(1)}σ without the published trajectory)`);
    const tt = C.tensionTable();
    ok(tt.length === 21 && tt[0].chi2 < 2, `no pair of fitted rows is in conflict (worst pair χ² ${tt[0].chi2.toFixed(2)}: ${tt[0].a} + ${tt[0].b})`);
    ok(near(C.unitToParam('speedKms', C.paramToUnit('speedKms', 23)), 23, 1e-9), 'variable ↔ slider round trip');
    // every fitted row responds to at least one variable (no decorative rows)
    ok(st.J.every((row) => row.some((x) => Math.abs(x) > 1e-3)), 'every fitted row moves with at least one variable');
}

section('11. crater collapse: a depth-averaged Bingham layer (MEASURED OUT — the record, unused by the page)');
{
    const dtc = M.transientFromFinal(155e3), L = 16500;
    const run = (o = {}) => CL.collapseRun(dtc, { impactorM: L, ...o });
    const base = run();
    ok(base.massError < 1e-12, `staggered scheme conserves mass (${base.massError.toExponential(1)})`);
    ok(base.frozenAtS > 300 && base.frozenAtS < 900 * 1.5, `the collapse freezes in minutes (${(base.frozenAtS / 60).toFixed(1)} min)`);
    ok(base.peakUpliftKm > 20, `the central uplift overshoots tens of km above the surface (${base.peakUpliftKm.toFixed(0)} km)`);
    ok(near(CL.calibratedYield(), CL.cavityStress(M.SCALING.simpleToComplexKm * 1000 / 1.25), 1e-12), 'the yield strength is the D_c cavity\'s own static stress (one calibration)');
    const still = CL.collapseRun(dtc, { yieldPa: CL.cavityStress(dtc) * 1.05, ejectaRim: false });
    ok(still.steps === 1 && still.etaKm.every((v, i) => Math.fround(v) === still.frames[0].etaKm[i]) && still.peakUpliftKm < 0, 'a cavity held by more than its own stress does not move at all (frozen state is exact)');
    // the three measured failures
    const up = [240, 480, 960].map((n) => run({ cells: n }).peakUpliftKm);
    ok(up[2] / up[0] > 1.3, `FAILURE 1: the central uplift does not converge with the grid (${up.map((u) => u.toFixed(0)).join(' / ')} km)`);
    const ringOverEdge = [1, 1.5].map((rf) => { const m = run({ fluidisedRadii: rf }).morphology; const ring = m.peaks.filter((p) => p.rKm > 0.05 * m.rimRadiusKm).sort((a, b) => b.prominenceKm - a.prominenceKm)[0]; return ring ? ring.rKm / (rf * dtc / 2000) : NaN; });
    ok(ringOverEdge.every((x) => x > 1 && x < 1.4), `FAILURE 2: a ring sits at the assumed fluidised edge (× ${ringOverEdge.map((x) => x.toFixed(2)).join(', ')}), so it is the parameter, not a prediction`);
    ok(base.morphology.finalDiameterKm > 2.5 * 155, `FAILURE 3: a rigid-base layer draws down a basin ${base.morphology.finalDiameterKm.toFixed(0)} km wide (measured 155)`);
    ok(CL.COLLAPSE.verified === false && !fs.readFileSync(new URL('../js/chicxulub-page.js', import.meta.url), 'utf8').includes('collapse.js'), 'rheology flagged unverified; the page does not use this model');
}

section('12. the geography at 66 Ma (plate model: js/paleo/rotations.js, gated by tests/paleo-rotations.mjs)');
{
    let fresh = true;
    try { execFileSync(process.execPath, [new URL('../scripts/build-chicxulub-paleo.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' }); } catch { fresh = false; }
    ok(fresh, 'js/chicxulub/paleo-sites.js is exactly what the plate model gives (regenerate with scripts/build-chicxulub-paleo.mjs)');
    const P = PS.PALEO_SITES;
    ok(P.chicxulub.today.latDeg === O.CRATER.centre.latDeg && P.chicxulub.today.lonDeg === O.CRATER.centre.lonDeg, 'the bake used the evidence table\'s crater centre');
    ok(O.EJECTA_SITES.every((s) => { const k = { Beloc: 'beloc', 'El Mimbral': 'el-mimbral', 'Raton Basin': 'raton', Tanis: 'tanis' }[s.name.split(',')[0]]; return P[k].today.latDeg === s.latDeg && P[k].today.lonDeg === s.lonDeg; }), '…and its ejecta-site coordinates');
    const same = ['el-mimbral', 'raton', 'tanis'].every((k) => Math.abs(P[k].distance66Km - P[k].distanceTodayKm) < 0.5);
    ok(same && P['el-mimbral'].chain.includes(101) && P.chicxulub.chain.includes(101), 'the fitted ejecta sites ride the crater\'s own plate: their distances are unchanged, so the fit is untouched');
    ok(P.beloc.distance66Km < 0.65 * P.beloc.distanceTodayKm, `Beloc was ${P.beloc.distance66Km.toFixed(0)} km from the crater, not ${P.beloc.distanceTodayKm.toFixed(0)}`);
    const t = C.evaluate(C.fit().vars), bel = t.rows.find((r) => r.id === 'beloc');
    const today = C.predict(C.fit().vars).ejectaBelocToday;
    const zToday = Math.log(today / O.EJECTA_SITES.find((s) => s.name.startsWith('Beloc')).thicknessM) / Math.log(3);
    ok(Math.abs(bel.z) < 1 && zToday < -1.3, `HELD-OUT Beloc, at its 66 Ma distance: z ${bel.z.toFixed(2)}; at today's distance it was ${zToday.toFixed(2)} — a prediction, never fitted`);
    ok(Math.abs(R.TRAJECTORY_SITE.latDeg - P.chicxulub.at66.latDeg) < 1e-12 && Math.abs(R.TRAJECTORY_SITE.bearingShiftDeg - PS.PALEO_BEARING_SHIFT_DEG) < 1e-12, 'the trajectory reads the 66 Ma latitude and bearing turn');
    ok(PS.PALEO_BEARINGS.every(([b, b66]) => Math.abs(((b66 - b - PS.PALEO_BEARING_SHIFT_DEG + 540) % 360) - 180) < 0.01), 'every bearing turns by the same angle (a rigid rotation)');
    const hcP = R.hourConstraint({ latDeg: R.TRAJECTORY_SITE.latDeg, azimuthShiftDeg: R.TRAJECTORY_SITE.bearingShiftDeg, speeds: [14, 20, 28], speedWeights: [14, 20, 28].map(R.asteroidSpeedDensity), hours: 24 });
    const hcT = R.hourConstraint({ latDeg: R.TRAJECTORY_SITE.todayLatDeg, speeds: [14, 20, 28], speedWeights: [14, 20, 28].map(R.asteroidSpeedDensity), hours: 24 });
    ok(Math.abs(hcP.overall - hcT.overall) < 0.05 && hcP.bestHour === hcT.bestHour, `the orbit answer barely moves with the 66 Ma geography (main-belt share ${(hcP.overall * 100).toFixed(0)} % vs ${(hcT.overall * 100).toFixed(0)} % today; best hour ${hcP.bestHour} h both) — measured`);
    ok(/mantle/.test(PS.PALEO_MODEL.frame) && !O.OPEN_DATA.some((s) => /palaeolatitude and rotation/.test(s)), 'the frame is disclosed as the mantle\'s; OPEN_DATA now asks for the spin-axis position instead');
}

section('13. the earthquake (seismic.js; arrival times from js/earth-interior/phases.js)');
{
    const b = R.reconstructImpactor({ scenario: 'asteroid', craterKm: 155 });
    const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med, fDep: b.fDep.med });
    const tl = SM.timeline(fwd), q = Q.impactQuake(fwd, { sourceDurationS: tl.formS });
    ok(Q.SEISMIC.verified === false, 'the surface-wave coefficients are flagged unverified');
    ok(Math.abs(Q.magnitudeFromEnergy(Q.seismicEnergy(fwd.energyJ)) - M.seismicMagnitude(fwd.energyJ)) < 0.1,
        `impact-model's magnitude IS Gutenberg–Richter on 10⁻⁴ of the energy (M ${M.seismicMagnitude(fwd.energyJ).toFixed(2)} vs ${Q.magnitudeFromEnergy(q.Es).toFixed(2)}: 0.67 is 2/3 rounded)`);
    ok(near(Q.magnitudeFromEnergy(Q.energyFromMagnitude(9.1)), 9.1, 1e-12), 'magnitude ↔ energy round trip');
    // Collins' effective magnitude: branches meet at 60 km, and nearly at 700 km only if the far branch reads radians
    const Mx = 10, gap700 = Math.abs(Q.effectiveMagnitude(Mx, 699.999) - Q.effectiveMagnitude(Mx, 700));
    const gapDeg = Math.abs((Mx - 0.0048 * 700 - 1.1644) - (Mx - 1.66 * Math.log10(700 / 111.195) - 6.399));
    ok(Math.abs(Q.effectiveMagnitude(Mx, 59.999) - Q.effectiveMagnitude(Mx, 60)) < 0.03 && gap700 < 0.35 && gapDeg > 2,
        `effective magnitude continuous at 60 km and within ${gap700.toFixed(2)} at 700 km with Δ in radians (in degrees: ${gapDeg.toFixed(1)}, the control)`);
    // PREM arrivals ARE the tracer's: same numbers as asking phases.js directly
    const tab = travelTimeTable(0, { names: ['P', 'Pdiff', 'PKP', 'PKIKP', 'S', 'Sdiff', 'SKS'] });
    const direct = (d, ph) => arrivals(d, tab).find((a) => ph.includes(a.phase))?.timeS;
    ok([20, 40, 60, 80].every((d) => rel(Q.arrivalS('P', d), direct(d, ['P', 'Pdiff', 'PKP', 'PKIKP'])) < 1e-9 && rel(Q.arrivalS('S', d), direct(d, ['S', 'Sdiff', 'SKS'])) < 1e-9),
        'first P and S at 20–80° are the PREM tracer\'s own times');
    const t180 = Q.arrivalS('P', 180);
    ok(t180 > 1150 && t180 < 1260, `P through the core reaches the antipode at ${t180.toFixed(0)} s (~20 min)`);
    let mono = true; for (let d = 1; d <= 180; d += 1) mono &&= Q.arrivalS('P', d) >= Q.arrivalS('P', d - 1) && Q.arrivalS('S', d) > Q.arrivalS('P', d) && Q.arrivalS('R', d) > Q.arrivalS('P', d);
    ok(mono, 'first arrivals never run backwards, and P comes before S and the surface waves everywhere');
    ok([600, 900, 3000].every((t) => { const w = Q.wavefrontsAt(t); return w.P.done || rel(Q.arrivalS('P', w.P.km / Q.HALF_CIRCUMFERENCE_KM * 180), t) < 1e-6; }), 'the drawn P front inverts the arrival time');
    ok(near(Q.wavefrontsAt(Q.arrivalS('R', 180) * 1.5).R.orbit, 2, 0) && Q.wavefrontsAt(Q.arrivalS('R', 180) * 1.5).R.km === Q.HALF_CIRCUMFERENCE_KM, 'surface waves pass through the antipode and come back (orbit 2)');
    // energy bookkeeping: the ring carries exactly the attenuated Rayleigh share
    for (const d of [0.3, 1.5, 2.9]) {
        const w = Q.surfaceWaveAt(d, { Es: q.Es, sourceDurationS: tl.formS });
        ok(rel(w.energyPerM * w.ringM, Q.SEISMIC.rayleighShare * q.Es * w.attenuation) < 1e-12, `energy round the ring at ${(d * 180 / Math.PI).toFixed(0)}° = share × Es × attenuation`);
    }
    const noQ = Q.surfaceWaveAt(1, { Es: q.Es, sourceDurationS: tl.formS, Q: Infinity });
    ok(noQ.attenuation === 1, 'no absorption ⇒ attenuation 1');
    const v1 = Q.surfaceWaveAt(1, { Es: q.Es, sourceDurationS: 60 }).velocityMs, v10 = Q.surfaceWaveAt(1, { Es: 10 * q.Es, sourceDurationS: 60 }).velocityMs;
    ok(rel(v10 / v1, Math.sqrt(10)) < 1e-12, 'ground speed goes as √energy');
    const at = (r) => q.at(r).velocityMs;
    let minR = 0, minV = Infinity; for (let r = 1000; r <= 20015; r += 50) { const v = at(r); if (v < minV) { minV = v; minR = r; } }
    ok(minR > 10000 && minR < 19500 && at(Q.HALF_CIRCUMFERENCE_KM) > 3 * minV && Number.isFinite(at(Q.HALF_CIRCUMFERENCE_KM)),
        `shaking falls to its least ${minR} km out, then the antipodal focus raises it ${(at(Q.HALF_CIRCUMFERENCE_KM) / minV).toFixed(1)}× — finite`);
    const w0 = Q.surfaceWaveAt(Math.PI, { Es: q.Es, sourceDurationS: tl.formS });
    ok(w0.ringM === Q.SEISMIC.groupKms * 1000 * w0.periodS, 'at the antipode the ring is one wavelength (the floor); without it the focus is infinite (control)');
    // the ratios the page leans on: the efficiency cancels exactly
    const g1 = q.at(20015).velocityMs / q.at(14000).velocityMs, g2 = q.at(20015, { eff: 1e-3 }).velocityMs / q.at(14000, { eff: 1e-3 }).velocityMs;
    ok(rel(g1, g2) < 1e-12, 'antipode ÷ elsewhere does not depend on the seismic efficiency');
    for (const target of [0.02, 0.1]) { const d = Q.equivalentDistanceKm(target, 9); ok(d && rel(Q.earthquakeAt(d, 9).velocityMs, target) < 1e-6, `an M 9 shakes the ground at ${target} m/s at ${d?.toFixed(0)} km (inverted exactly)`); }
    // the drawn ripple: zero outside the train, never above the model's peak, and it reaches it
    const w = q.at(800); let pk = 0;
    for (let tt = 0; tt < w.arrivalS + w.trainS + 50; tt += 0.25) { const z = Q.rippleM(w, tt); if ((tt < w.arrivalS || tt > w.arrivalS + w.trainS) && z !== 0) pk = Infinity; pk = Math.max(pk, Math.abs(z)); }
    ok(pk <= w.displacementM && pk > 0.9 * w.displacementM, `the stage's ripple peaks at ${(pk / w.displacementM * 100).toFixed(0)} % of the model's displacement and is zero outside its train`);
    // Tanis: shaking before debris (the order its deposit has been read in)
    const tanisKm = PS.PALEO_SITES.tanis.distance66Km, tw = q.at(tanisKm), deb = M.ballisticFlight(tanisKm * 1000).timeS;
    ok(tw.pS < tw.sS && tw.sS < tw.rS && tw.rS < deb, `at Tanis: P ${tw.pS.toFixed(0)} s < S ${tw.sS.toFixed(0)} s < surface ${tw.rS.toFixed(0)} s < first debris ${deb.toFixed(0)} s`);
    ok(q.nearFieldKm === Q.SEISMIC.nearFieldRadii * fwd.transientKm / 2 && q.at(50).nearField, 'inside a few transient radii the place is flagged near-field');
}

section('14. the volcanoes (volcanism.js)');
{
    const b = R.reconstructImpactor({ scenario: 'asteroid', craterKm: 155 });
    const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med, fDep: b.fDep.med });
    const tl = SM.timeline(fwd), a = V.volcanismAssessment(fwd, { sourceDurationS: tl.formS });
    ok(V.DECCAN.verified === false && V.TRIGGERING.verified === 'search', 'the Deccan thermal constants stay unverified; the triggering ranges were checked in search results');
    ok(V.DECCAN_RECORD.every((r) => (r.verified === 'search' || r.verified === false) && r.evidence && r.value && r.label)
        && V.DECCAN_RECORD.filter((r) => r.verified === false).map((r) => r.id).join() === 'magma',
        'every Deccan record row has a value, a badge and evidence; only the magma\'s thermal constants are from memory');
    // Richards et al. 2015's energy density, as an INDEPENDENT check: their 0.1–1 J/m³ against this model's ½ρv² at the Deccan
    ok(a.energyDensityJm3 >= V.DECCAN.richardsEnergyDensityJm3[0] && a.energyDensityJm3 <= V.DECCAN.richardsEnergyDensityJm3[1],
        `this model's energy density at the Deccan, ${a.energyDensityJm3.toFixed(2)} J/m³, falls inside Richards et al. 2015's 0.1–1 J/m³ (${a.energyDensityRangeJm3.map((x) => x.toFixed(2)).join('–')} across the efficiency range)`);
    ok(a.triggering.overTypicalEruption > 1 && a.triggering.belowEruptionMax, `the Deccan's stress is ${a.triggering.overTypicalEruption.toFixed(1)}× the top of the typical far-field eruption band and below the "few MPa" maximum`);
    const g = a.geometry, P = PS.PALEO_SITES.deccan;
    ok(P.plate === 501 && g.deg > 120 && g.deg < 140 && g.fromAntipodeDeg > 40,
        `the plate model puts the Deccan ${g.deg.toFixed(1)}° from the crater at 66 Ma — ${g.fromAntipodeDeg.toFixed(1)}° short of the antipode (measured, India plate 501)`);
    ok(Math.abs(P.distance66Km - P.distanceTodayKm) > 500, `…which is not today's distance (${P.distanceTodayKm.toFixed(0)} km): India has moved, so the 66 Ma position is the one that counts`);
    ok(a.antipodeGain > 3, `the antipode shook ${a.antipodeGain.toFixed(1)}× harder than the Deccan`);
    ok(rel(V.magmaHeatJ(2e6), 2 * V.magmaHeatJ(1e6)) < 1e-12, 'magma heat is linear in volume');
    // "an impact cannot make a flood basalt" survives every range we carry
    const lowHeat = V.magmaHeatJ(V.DECCAN.volumeRangeKm3[0]);
    const hiIntercept = a.energy.interceptedJ * V.SEISMIC_MAX_FACTOR;
    ok(lowHeat > fwd.energyJ && lowHeat / hiIntercept > 1e4,
        `even the smallest Deccan (${(lowHeat).toExponential(1)} J) outweighs the whole impact (${fwd.energyJ.toExponential(1)} J), and the waves at 10⁻³ efficiency by ${(lowHeat / hiIntercept).toExponential(0)}×`);
    ok(a.stressRangePa[0] < a.deccan.stressPa && a.deccan.stressPa < a.stressRangePa[1] && rel(a.stressRangePa[1] / a.stressRangePa[0], 10) < 1e-9, 'the stress band is √(10⁻³ ÷ 10⁻⁵) = 10× wide, the central value inside it');
    ok(a.triggering.globalFloorPa > 0 && a.triggering.globalFloorPa <= a.deccan.stressPa * 1.0001, 'no place beyond the near field felt less than the floor');
    ok(a.melt.share > 0 && a.melt.share < 0.02, `the crater's own melt is ${(a.melt.share * 100).toFixed(1)} % of the Deccan's volume`);
    const rd = V.readings(a);
    ok(rd.length === 3 && rd.every((r) => r.needs && r.found && !('verdict' in r)), 'three readings, each with what it needs and what was found, none marked true');
    ok(a.equivalent.m9Km > 1000 && a.equivalent.m7Km < a.equivalent.m8Km && a.equivalent.m8Km < a.equivalent.m9Km, `the Deccan shook like an M 9 at ${a.equivalent.m9Km.toFixed(0)} km (M 8 at ${a.equivalent.m8Km.toFixed(0)}, M 7 at ${a.equivalent.m7Km.toFixed(0)})`);
}

section('15. the ejecta as fragments (scene-model.js ejectaFragments)');
{
    const b = R.reconstructImpactor({ scenario: 'asteroid', craterKm: 155 });
    const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med, fDep: b.fDep.med });
    const tl = SM.timeline(fwd), fr = SM.ejectaFragments(tl, { n: 4000 }), many = SM.ejectaFragments(tl, { n: 40000 });
    ok(SM.EJECTA.verified === false && fr.length === 4000, 'the launch laws are flagged recalled');
    ok(JSON.stringify(SM.ejectaFragments(tl, { n: 50 })) === JSON.stringify(SM.ejectaFragments(tl, { n: 50 })), 'fragments are deterministic in their seed');
    // flight: lands where it says, launched no earlier than the bowl reaches it, the fast ones first
    ok(fr.every((f) => Math.abs(SM.fragmentAt(f, f.tLaunch + f.flightS * (1 - 1e-12))?.h ?? 0) < 1e-6 && SM.fragmentAt(f, f.tLaunch - 1e-6) === null), 'every fragment leaves the ground at its launch time and is back on it at the end of its flight');
    ok(fr.every((f) => f.tLaunch <= tl.formS + 1e-9) && fr.every((f, i) => i === 0 || f.speedKms <= fr[i - 1].speedKms + 1e-12),
        'material leaves while the bowl opens, the centre first and fastest');
    // flat flight is the exact spherical flight inside the scene (independent: impact-model's Kepler ellipse)
    let worstV = 0, worstT = 0;
    for (const d of [50, 100, 200, 300, SM.SCENE_RADIUS_KM]) {
        const ex = M.ballisticFlight(d * 1000), vf = Math.sqrt(M.G0 * d * 1000), tf = 2 * vf * Math.SQRT1_2 / M.G0;
        worstV = Math.max(worstV, rel(vf, ex.speed)); worstT = Math.max(worstT, rel(tf, ex.timeS));
    }
    ok(worstV < 0.03 && worstT < 0.05, `inside the ${SM.SCENE_RADIUS_KM} km scene the flat-Earth arc is the exact Kepler flight to ${(worstV * 100).toFixed(1)} % in speed and ${(worstT * 100).toFixed(1)} % in time`);
    // the mass falloff the fragments give vs the blanket law: two recalled laws, measured
    const P = (D) => fr.filter((f) => f.landKm > D).length / fr.length;
    const slope = -Math.log(P(400) / P(100)) / Math.log(4);
    ok(slope > 0.85 && slope < 1.15, `mass landing beyond d falls as d^−${slope.toFixed(2)} (the blanket law's r⁻³ thickness gives d^−1)`);
    // the curtain EMERGES: the foot of the falling fragments against the sketched curtain
    for (const t of [90, 150, 300]) {
        const low = many.map((f) => SM.fragmentAt(f, t)).filter((a) => a && a.h < 10 && !a.rising).map((a) => a.r).sort((x, y) => x - y);
        const foot = low[low.length >> 1], c = SM.curtainState(tl, t);
        ok(low.length > 10 && rel(foot, c.baseKm) < 0.3, `at T+${t} s the fragments come down ${foot.toFixed(0)} km out; the sketched curtain stands at ${c.baseKm.toFixed(0)} km`);
    }
    const esc = fr.filter((f) => f.speedKms > M.V_ESC / 1000).length / fr.length;
    ok(esc > 0 && esc < 0.05, `${(esc * 100).toFixed(1)} % of the launched volume leaves faster than escape speed`);
}

section('16. the returning sea (scene-model.js seaTimeline / seaField)');
{
    const b = R.reconstructImpactor({ scenario: 'asteroid' });
    const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med });
    const tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), sea = SM.seaTimeline(tl), RAD = Math.PI / 180;
    ok(SM.SEA.verified === false && SM.SEA_LEVEL_KM === O.TARGET.waterDepthKm.value, 'the sea is the evidence table\'s water depth; its breach and timing are flagged a sketch');
    // the sloping sea floor: the evidence table's three depths, one copy
    const WD = O.TARGET.waterDepthKm, NE = 45 * RAD, SW = 225 * RAD;
    ok(SM.SEA_FLOOR.verified === false && SM.waterDepthKm(0, NE) === WD.value && SM.seaFloorOffsetKm(0, SW) === 0, 'the slope keeps the table\'s 1 km at the crater centre (its shape is flagged a sketch)');
    ok(rel(SM.waterDepthKm(5000, NE), WD.hi) < 1e-9 && rel(SM.waterDepthKm(5000, SW), WD.lo) < 1e-9, `far out the floor reaches the table's own extremes: ${WD.lo} km to the SW, ${WD.hi} km to the NE`);
    ok(SM.waterDepthKm(200, NE) > SM.waterDepthKm(100, NE) && SM.waterDepthKm(200, SW) < SM.waterDepthKm(100, SW) && Math.abs(SM.waterDepthKm(200, 135 * RAD) - WD.value) < 1e-9, 'deeper toward the NE, shallower toward the SW, level along the axis across it');
    ok(SM.seaFloorOffsetKm(80, null) === 0 && SM.waterDepthKm(80, null) === WD.value, 'without an azimuth (the radial profile) there is no slope');
    { const rs = [10, 100, 300, 100], as = [NE, NE, SW, 300 * RAD], gf = SM.groundField(tl, rs, as), G = new Float64Array(4); gf.heightsAt(-5, G);
      ok(rs.every((r, k) => G[k] === SM.seaFloorOffsetKm(r, as[k]) && gf.rampAt(k) === G[k]), 'before the impact the ground IS the sloping sea floor'); }
    // the two laws, as identities
    ok(rel(SM.damBreakSpeedKms(1), 2 * Math.sqrt(M.G0 * 1000) / 1000) < 1e-12, 'Ritter\'s dam-break speed 2√(gd)');
    const Rf = tl.finalRadiusKm;
    ok(rel(sea.frontAt(NE), SM.damBreakSpeedKms(SM.waterDepthKm(Rf, NE))) < 1e-12 && sea.frontAt(NE) > sea.frontAt(SW), `the pushed-back sea returns at 2√(gd) over its OWN depth: ${(sea.frontAt(NE) * 1000).toFixed(0)} m/s from the NE, ${(sea.frontAt(SW) * 1000).toFixed(0)} m/s from the SW`);
    for (const az of [NE, SW]) { const e1 = sea.edgeKm(tl.formS + 10, az), e2 = sea.edgeKm(tl.formS + 30, az);
      ok(rel((e1 - e2) / 20, sea.frontAt(az)) < 1e-9, `the pushed-back sea closes in at exactly that speed (${az === NE ? 'NE' : 'SW'})`); }
    // critical flow over a crest: q = √g h_c^1.5 with h_c = 2H/3
    for (const H of [10, 300, 1000]) ok(rel(SM.weirDischarge(H), Math.sqrt(M.G0) * (2 * H / 3) ** 1.5) < 1e-12, `the weir passes critical flow at ${H} m head`);
    const sum = sea.over.reduce((q, c) => q + SM.weirDischarge((SM.SEA_LEVEL_KM - c.crestKm) * 1000) * c.widthKm * 1000, 0);
    ok(rel(sea.peakFlowM3s, sum) < 1e-12, `free flow is the sum of a weir over every crest below the sea: ${(sea.peakFlowM3s / 1e9).toFixed(2)} km³/s`);
    ok(sea.discharge(SM.SEA_LEVEL_KM) === 0 && sea.discharge(0) < sea.discharge(sea.floorKm) && sea.discharge(sea.floorKm) === sea.peakFlowM3s, 'drowned as the basin rises past the crests, nothing once it is at sea level');
    // the level is an integral: the water that came over the rim is the water in the basin
    let V = 0; const t0 = sea.inflowS, t1 = sea.fullS, n = 20000;
    for (let i = 0; i < n; i++) { const ta = t0 + (t1 - t0) * i / n, tb = t0 + (t1 - t0) * (i + 1) / n; V += sea.discharge(sea.levelAt(0.5 * (ta + tb))) * (tb - ta); }
    const held = (sea.hypsometry.volume(sea.levelAt(t1)) - sea.hypsometry.volume(sea.floorKm)) * 1e9;
    ok(rel(V, held) < 0.01, `the inflow integrated over time is the water in the basin (${(V / 1e9).toFixed(0)} vs ${(held / 1e9).toFixed(0)} km³)`);
    let mono = true; for (let t = t0; t < t0 + 30 * 3600; t += 60) if (sea.levelAt(t + 60) < sea.levelAt(t) - 1e-12) mono = false;
    ok(mono && sea.levelAt(t0) === sea.floorKm && sea.levelAt(t0 + 86400) === SM.SEA_LEVEL_KM, 'the basin fills from its floor to sea level and never drains');
    // MEASURED (not tuned): the cores say flooded within the first day; ~90 m of breccia on the ring within an hour
    ok(sea.fullS - t0 > 0.5 * 3600 && sea.fullS - t0 < 12 * 3600, `the basin is 99 % full ${((sea.fullS - t0) / 3600).toFixed(1)} h after the sea comes over the rim — within the first day`);
    const ringTop = tl.peakRingReliefKm - tl.finalDepthKm, over = sea.table.ts.find((t, i) => sea.table.hs[i] > ringTop + 0.09) - t0;
    ok(over > 120 && over < 2 * 3600, `90 m of water over the peak ring ${(over / 60).toFixed(0)} min after it starts`);
    // HELD OUT, and a miss recorded as one: Gulick et al. 2019 put the sea back over the ring 30–60 min after the impact
    const covered = sea.table.ts.find((t, i) => sea.table.hs[i] > ringTop) / 60, GR = O.CRATER.resurgeMin;
    ok(near(covered, 21, 1) && covered < GR.lo && GR.note.includes('about 21 minutes'), `the ring is covered ${covered.toFixed(0)} min after the impact — sooner than the published ${GR.lo}–${GR.hi}; the table says so`);
    // the rim on the slope: MEASURED — the NE half is drowned, the SW stands clear, and the breach is still the lowest crest
    ok(SM.SEA_LEVEL_KM < tl.finalRimKm, `the rim (${tl.finalRimKm.toFixed(2)} km) stands above the sea on a LEVEL floor — the slope is what drowns it`);
    ok(sea.overShare > 0.2 && sea.overShare < 0.8, `on the sloping floor ${Math.round(sea.overShare * 100)} % of the rim is under the sea`);
    const crestAt = (deg) => sea.crest[Math.floor(deg)].crestKm;
    ok([180, 225, 270].every((d) => crestAt(d) > SM.SEA_LEVEL_KM) && crestAt(45) < SM.SEA_LEVEL_KM, `the SW rim stands clear (${crestAt(225).toFixed(2)} km), the NE rim is drowned`);
    ok(Math.abs(sea.lowest.az / RAD - SM.SEA.channelAzDeg) < 5 && sea.lowest.crestKm < Math.min(crestAt(0), crestAt(90)) - 0.3, `the breach is the lowest crest (${sea.lowest.crestKm.toFixed(2)} km, at ${(sea.lowest.az / RAD).toFixed(0)}°)`);
    // CONTROLS: a sea below every crest never gets in; with the breach closed the drowned rim still lets it in (MEASURED, a consequence of the slope)
    const dry = SM.seaTimeline(tl, { seaLevelKm: Math.min(...sea.crest.map((c) => c.crestKm)) - 0.01 });
    ok(dry.fullS === Infinity && dry.levelAt(1e6) === null && dry.peakFlowM3s === 0, 'control: with the sea below the lowest crest the basin never fills');
    const closed = SM.seaTimeline(tl, { sillKm: tl.finalRimKm + 0.1 });
    ok(Number.isFinite(closed.fullS) && closed.fullS > sea.fullS && closed.peakFlowM3s < sea.peakFlowM3s, `with the breach closed the drowned rim still lets the sea in, more slowly (${((closed.fullS - closed.inflowS) / 3600).toFixed(1)} h)`);
    // the sheet that pours in: 2√(g H) from each crest it crosses; it reaches the NE of the floor before the SW
    ok(rel(sea.sheetKms, SM.damBreakSpeedKms(SM.SEA_LEVEL_KM - sea.lowest.crestKm)) < 1e-12, `the inflow sheet runs at 2√(gH) over the lowest crest: ${(sea.sheetKms * 1000).toFixed(0)} m/s`);
    const at = (r, az) => sea.sheetArrivalS(r * Math.sin(az), -r * Math.cos(az)) - t0;
    ok(at(40, NE) < at(0, 0) && at(0, 0) < at(40, SW) && at(40, SW) < 3600, `it crosses the floor in minutes: NE ${(at(40, NE) / 60).toFixed(1)} min, centre ${(at(0, 0) / 60).toFixed(1)}, SW ${(at(40, SW) / 60).toFixed(1)}`);
    ok(SM.surfaceHeightKm(tl, 80, SM.END_S) === SM.surfaceHeightKm(tl, 80, SM.END_S, null), 'the radial profile (no azimuth) is unchanged by the breach');
    ok(SM.channelWeight(tl, 80, 225 * RAD) === 0 && SM.channelWeight(tl, 80, 45 * RAD) > 0.99, 'the breach is on the NE side only');
    ok(SM.craterHeightKm(tl, 80, SM.END_S, NE) + SM.seaFloorOffsetKm(80, NE) === SM.surfaceHeightKm(tl, 80, SM.END_S, NE), 'the ground is the crater cut into the sloping floor');
    // the drawn water: wet only where it is above the ground; the open sea before impact; dry crater before the breach opens
    const rs = [], as = [];
    for (let r = 2; r < 300; r += 3) for (let a = 0; a < 360; a += 15) { rs.push(r); as.push(a * RAD); }
    const gf = SM.groundField(tl, rs, as), sf = SM.seaField(tl, rs, as), G = new Float64Array(rs.length), L = new Float64Array(rs.length);
    let wetAbove = true;
    for (const t of [-5, 30, 200, tl.collapseEndS + 1, tl.collapseEndS + 3600, 86400]) {
        gf.heightsAt(t, G); sf.levelsAt(t, G, L);
        for (let k = 0; k < rs.length; k++) if (L[k] === L[k] && !(L[k] > G[k])) wetAbove = false;
    }
    ok(wetAbove, 'water is drawn only where its surface is above the ground');
    // the per-point speed lookup in levelsAt is sea.edgeKm exactly: open sea wherever r ≥ edgeKm(t, az), at every t
    {
        const sea = sf.sea, C = new Float64Array(rs.length); let same = true;
        for (const t of [-5, 30, 200, tl.formS + 1, tl.formS + 600, tl.collapseEndS + 3600, 86400]) {
            gf.heightsAt(t, G); sf.levelsAt(t, G, L, C);
            for (let k = 0; k < rs.length; k++) if ((t <= 0 || rs[k] >= sea.edgeKm(t, as[k])) && C[k] !== SM.SEA_LEVEL_KM) same = false;
        }
        ok(same, 'the sea field reads the edge of the pushed-back sea through sea.edgeKm\'s own arithmetic');
    }
    gf.heightsAt(-5, G); sf.levelsAt(-5, G, L);
    ok(L.every((x) => x === SM.SEA_LEVEL_KM), 'before impact the sea covers the whole site at its depth');
    gf.heightsAt(tl.collapseEndS - 1, G); sf.levelsAt(tl.collapseEndS - 1, G, L);
    ok(rs.every((r, k) => r >= tl.finalRadiusKm || !(L[k] === L[k])), 'until the breach opens the crater is dry');
    gf.heightsAt(86400, G); sf.levelsAt(86400, G, L);
    ok(rs.every((r, k) => r >= tl.finalRadiusKm || G[k] >= SM.SEA_LEVEL_KM || L[k] === SM.SEA_LEVEL_KM), 'a day later the crater is sea');
    // the sheet on the drawn grid: shortly after it starts the NE floor is wet and moving, the SW floor still dry
    { const tt = t0 + 240, F = new Float32Array(rs.length); gf.heightsAt(tt, G); sf.levelsAt(tt, G, L, null, F);
      const inside = (k, az) => rs[k] < 0.6 * tl.finalRadiusKm && rs[k] > 20 && Math.abs(as[k] - az) < 1e-9;
      const ne = rs.map((_, k) => k).filter((k) => inside(k, NE)), sw = rs.map((_, k) => k).filter((k) => inside(k, SW));
      ok(ne.some((k) => L[k] === L[k] && F[k] > 0.3) && sw.every((k) => !(L[k] === L[k])), `four minutes in, white water on the NE floor and the SW floor still dry`);
      ok(F.every((f, k) => f >= 0 && f <= 1 && (f === 0 || L[k] === L[k])), 'moving water is a 0–1 weight, only where there is water'); }
}

section('17. the atmosphere (atmosphere.js)');
{
    const RAD = Math.PI / 180;
    const b = R.reconstructImpactor({ scenario: 'asteroid', craterKm: 155 });
    const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med, fDep: b.fDep.med });
    const tl = SM.timeline(fwd);
    const body = { diameterM: fwd.input.diameterKm * 1000, density: fwd.input.density, speed: fwd.input.speedKms * 1000, angleDeg: fwd.input.angleDeg };
    ok(near(AT.AIR.rho0 * AT.AIR.scaleHeightM, AT.COLUMN_KG_M2, 1e-6), 'the scale height is derived: ρ₀H = p₀/g exactly');
    // 1. the passage
    const e = AT.entryPassage(body), en = AT.entryPassageNumeric(body);
    ok(Math.abs(Math.log(e.speedRatio) / Math.log(en.speedRatio) - 1) < 1e-4, `closed-form drag loss = RK4 through the exponential air (${(1 - e.speedRatio).toExponential(3)} vs ${(1 - en.speedRatio).toExponential(3)})`);
    const ev = AT.entryPassage({ ...body, slant: false });
    ok(rel(Math.log(e.speedRatio) / Math.log(ev.speedRatio), 1 / Math.sin(body.angleDeg * RAD)) < 1e-9 && rel(e.speedRatio, ev.speedRatio) > 0, 'control: the vertical column (no slant) loses 1/sin θ less');
    ok(e.energyShare < 0.01 && e.speedLostMs < 50, `the air barely slows it: ${e.speedLostMs.toFixed(1)} m/s lost, ${(e.energyShare * 100).toFixed(3)} % of its energy to the air`);
    ok(rel(e.specificEnergyJkg, 0.5 * AT.ENTRY.dragCoeff * body.speed ** 2) < 1e-3, `each kg of air it sweeps gets ½ C_D v² (${(e.specificEnergyJkg / 1e6).toFixed(0)} MJ/kg)`);
    ok(e.crossingS > 3 && e.crossingS < 15, `100 km to the ground in ${e.crossingS.toFixed(1)} s`);
    // 2. the air above the horizon
    const cap = AT.tangentCap(), capN = AT.tangentCapNumeric();
    ok(rel(cap.capKg, capN.capKg) < 2e-4, `air above the tangent plane: closed form ${cap.capKg.toExponential(4)} = quadrature ${capN.capKg.toExponential(4)} kg`);
    ok(rel(cap.share, AT.AIR.scaleHeightM / (2 * M.R_EARTH)) < 0.01, `that is ~H/2R of the atmosphere (${(cap.share * 100).toFixed(3)} %)`);
    ok(rel(cap.capKg, 2 * Math.PI * M.R_EARTH * AT.AIR.scaleHeightM * AT.COLUMN_KG_M2) < 0.01 && cap.capKg !== 2 * Math.PI * M.R_EARTH * AT.AIR.scaleHeightM * AT.COLUMN_KG_M2, 'the flat 2πRH·p₀/g estimate is within 1 % but is not the exact mass');
    ok(AT.BLOWOFF.verified === 'search' && AT.BLOWOFF.evidence && fwd.input.speedKms < AT.BLOWOFF.minSpeedKms, `the reconstructed ${fwd.input.speedKms.toFixed(1)} km/s is below the ~${AT.BLOWOFF.minSpeedKms} km/s blow-off minimum (quoted)`);
    ok(cap.escapeEnergyJ / fwd.energyJ > 0.1, `throwing that air to escape speed would take ${(cap.escapeEnergyJ / fwd.energyJ * 100).toFixed(0)} % of the impact's energy`);
    // 3. rock to space, against the scene's own fragments
    const FR = SM.ejectaFragments(tl, { n: 20000 });
    for (const v of [AT.speedToReach(AT.SPACE_M), 3000, M.V_ESC]) {
        const count = FR.filter((f) => f.speedKms * 1000 > v).length / FR.length, law = AT.ejectaAboveSpeed(tl.transientRadiusKm, v);
        ok(Math.abs(count - law) < 0.004, `rock faster than ${(v / 1000).toFixed(2)} km/s: law ${(law * 100).toFixed(2)} % = fragment count ${(count * 100).toFixed(2)} %`);
    }
    const wrong = Math.min(1, (AT.speedToReach(AT.SPACE_M) / (SM.EJECTA.c2 * Math.sqrt(M.G0 * tl.transientRadiusKm * 1000))) ** (-SM.EJECTA.mu));
    ok(Math.abs(wrong - AT.ejectaAboveSpeed(tl.transientRadiusKm, AT.speedToReach(AT.SPACE_M))) > 0.05, 'control: a mass law ∝ x (not x³) misses the count');
    ok(near(AT.speedToReach(AT.SPACE_M) ** 2 * 0.5 / (2 * M.G0), AT.SPACE_M, 1e-6), 'the 45° speed to reach 100 km is the vacuum apex identity');
    // 4. the dust
    ok(O.VOLATILES.fineDustTg.verified === true && O.VOLATILES.fineDustTg.readIn === 'toon2016' && /upper limit/.test(O.VOLATILES.fineDustTg.says) && /abstract/i.test(O.VOLATILES.fineDustTg.note) && AT.DUST.massKg === O.VOLATILES.fineDustTg.value * 1e9, 'the dust mass is the upper limit of the paper that set it, said as one, and the abstract with the same mass is called an abstract');
    const r1 = 0.5e-6;
    ok(rel(AT.fallTime(r1, 40e3, 15e3), AT.fallTimeNumeric(r1, 40e3, 15e3)) < 1e-5, 'fall time by quadrature = an RK4 fall');
    const cont = AT.fallTime(r1, 40e3, 15e3, { slip: false }), stokes = 25e3 * 9 * AT.AIR.viscosity / (2 * AT.DUST.density * M.G0 * r1 * r1);
    ok(rel(cont, stokes) < 1e-3, 'without slip it is plain Stokes: Δz / v_Stokes');
    ok(cont / AT.fallTime(r1, 40e3, 15e3) > 3, `control: slip off, a 1 µm grain falls ${(cont / AT.fallTime(r1, 40e3, 15e3)).toFixed(1)}× slower`);
    { const z = 15e3, r = 4e-6, v = AT.settlingSpeed(r, z); ok(AT.airDensity(z) * v * 2 * r / AT.AIR.viscosity < 1e-3, 'Stokes holds: Reynolds number ≪ 1 for the biggest grain'); }
    ok(rel(AT.extinctionPerKg(0.8e-6) / 1000, M.EXTINCTION_M2_G['fine silicate dust']) < 0.05, 'geometric extinction at r = 0.8 µm is the 0.7 m²/g the climate table carries');
    const d = AT.dustModel(), Y = SM.YEAR_S;
    ok(rel(d.tau0, AT.DUST.massKg * d.meanKappa / M.A_EARTH) < 1e-12 && d.bins.every((bb) => d.remaining(bb, 0) === 1), 'at the start every grain is up: τ₀ = M κ̄ / A');
    ok(d.bins.every((bb) => [0.1, 0.5, 1, 2].map((y) => d.remaining(bb, y * Y)).every((f, i, a) => i === 0 || f <= a[i - 1])), 'each size only ever falls out');
    ok(d.bins[0].T.at(-1) > d.bins.at(-1).T.at(-1), 'small grains stay up longest');
    ok(d.darkEndS / Y > 1 && d.darkEndS / Y < 4, `settling alone keeps it dark ${(d.darkEndS / Y).toFixed(2)} yr (Senel et al.: almost 2 yr) — a check, not a fit`);
    const many = AT.dustModel({ massKg: AT.DUST.massKg * 10 }), few = AT.dustModel({ massKg: AT.DUST.massKg / 10 });
    ok(Math.abs(many.darkEndS - few.darkEndS) / d.darkEndS < 0.05, 'the darkness is set by the fall, not by the mass (×100 in mass moves it < 5 %)');
    ok(d.clearS / Y < 5, `settling alone clears the sky by ${(d.clearS / Y).toFixed(1)} yr — far short of the ~15 yr Senel et al. found (the mixing and lofting it leaves out)`);
    const ns = AT.dustModel({ slip: false });
    ok(ns.darkEndS > 3 * d.darkEndS, `control: slip off, the darkness lasts ${(ns.darkEndS / Y).toFixed(1)} yr`);
    // the stage sketches
    ok(AT.PLUME.verified === false && AT.WAKE.verified === false && !AT.plumeState(tl, -1).visible && AT.plumeState(tl, 10).headKm > 50, 'the plume and tunnel are sketches, after contact only');
    const v0 = AT.veilState(d, 1000, 3000), v1 = AT.veilState(d, 3 * Y, 30000);
    ok(v0.alpha > 0.55 && v1.alpha < 0.01 && v0.alpha <= AT.VEIL_SHOW.maxAlpha && v1.capRad === Math.PI, 'the drawn veil is thick while dark, gone once the dust is down, never opaque');
}

// ── 18 THE DUST AND THE AIR OVER TIME (dust-column.js) ──────────────────────
section('18. the dust and the air over time (dust-column.js)');
{
    const Y = DC.YEAR;
    const base = DC.runColumn({});
    const bal = (r) => r.aloft.map((a, i) => Math.abs(a + r.rained[i] + r.fallen[i] - 1)).reduce((x, y) => Math.max(x, y), 0);
    ok(bal(base) < 1e-9, `mass is conserved: aloft + rained + fallen = injected (worst ${bal(base).toExponential(1)})`);
    const lofted = DC.runColumn({ loft: 0.3, years: 3, dtDays: 2 });
    ok(bal(lofted) < 1e-9, 'mass is conserved with lofting too');

    // mixing acts on the MIXING RATIO: alone, a closed column relaxes to c ∝ ρ
    const N = Math.round(DC.GRID.topKm / DC.GRID.dzKm), flat = new Float64Array(N).fill(1e-3);
    const mixOnly = (diffuse) => DC.runColumn({ v: 0, K: 50, rain: false, heating: false, bottom: 'closed', initial: flat, bins: 1, years: 6, dtDays: 2, sample: 1000, diffuse });
    const q = (r) => { const c = r.dust[r.dust.length - 1]; return r.zc.map((z, k) => c[k] / AT.airDensity(z * 1000)).slice(0, 60); };
    const qm = q(mixOnly('mixing-ratio')), qc = q(mixOnly('concentration'));
    const spread = (a) => Math.max(...a) / Math.min(...a);
    ok(spread(qm) < 1.02, `mixing evens the dust's share of the air: q flat to ${((spread(qm) - 1) * 100).toFixed(2)} % over 0–60 km`);
    ok(spread(qc) > 100, `negative control — mixing the concentration instead drives dust into thin air: q varies ×${spread(qc).toExponential(1)}`);

    // settling against mixing, closed bottom: steady c ∝ exp(−z (v/K + 1/H))
    const vv = 0.002, KK = 100, H = AT.AIR.scaleHeightM;
    const ss = DC.runColumn({ v: vv, K: KK, rain: false, heating: false, bottom: 'closed', initial: flat, bins: 1, years: 8, dtDays: 2, sample: 730 });
    const cs = ss.dust[ss.dust.length - 1];
    const slope = (Math.log(cs[10]) - Math.log(cs[40])) / ((ss.zc[40] - ss.zc[10]) * 1000), want = vv / KK + 1 / H;
    ok(Math.abs(slope / want - 1) < 0.03, `settling against mixing reaches the closed-form profile: e-fold ${(1 / slope / 1000).toFixed(2)} km vs ${(1 / want / 1000).toFixed(2)}`);

    // the transport is grid-independent; the plain upwind scheme is not (its own blurring kept dust up)
    const fine = DC.runColumn({ dzKm: 0.25, years: 8 });
    ok(Math.abs(base.darkEndS / fine.darkEndS - 1) < 0.04, `darkness at 1 km cells vs ¼ km: ${(base.darkEndS / Y).toFixed(2)} vs ${(fine.darkEndS / Y).toFixed(2)} yr`);
    const still = AT.dustModel();
    const rm = DC.runColumn({ mixing: false, heating: false, dzKm: 0.25, years: 6 }), up = DC.runColumn({ mixing: false, heating: false, dzKm: 0.25, years: 6, advect: 'upwind' });
    ok(Math.abs(rm.darkEndS / still.darkEndS - 1) < 0.1, `settling alone in the column agrees with the grain-by-grain fall: ${(rm.darkEndS / Y).toFixed(2)} vs ${(still.darkEndS / Y).toFixed(2)} yr`);
    ok(Math.abs(up.darkEndS / still.darkEndS - 1) > 2 * Math.abs(rm.darkEndS / still.darkEndS - 1), `negative control — upwind on the same grid misses by more: ${(up.darkEndS / Y).toFixed(2)} yr`);

    // the sunlight a cell absorbs is what the beam loses there × (1 − ω); while thick, the whole 340 W/m² × (1 − ω)
    const thick = base.t.findIndex((t) => t >= 0.5 * Y);
    ok(Math.abs(base.absorbed[thick] / (DC.S0 / 4 * (1 - DC.OPTICS.omega)) - 1) < 1e-6, `while the sky is thick the dust absorbs S₀/4·(1−ω) = ${(DC.S0 / 4 * (1 - DC.OPTICS.omega)).toFixed(1)} W/m²`);
    const thin = base.t.findIndex((t) => t >= 4 * Y), exp4 = DC.S0 / 4 * (1 - DC.OPTICS.omega) * (1 - Math.exp(-base.tau[thin] / 0.5));
    ok(Math.abs(base.absorbed[thin] / exp4 - 1) < 0.05, 'once thin it absorbs S₀/4·(1−ω)(1−e^(−τ/μ))');
    const peak = Math.max(...base.peakDT);
    ok(peak > 8 && peak < 30, `the dust warms the stratosphere by ${peak.toFixed(1)} K (measured, not tuned)`);
    const noIR = DC.runColumn({ irRatio: 0, years: 2 });
    ok(Math.max(...noIR.peakDT) > 3 * Math.max(...base.peakDT.slice(0, noIR.peakDT.length)), `negative control — without the dust's own infrared the thick layer would warm ×${(Math.max(...noIR.peakDT) / peak).toFixed(0)} more: the dust radiates the sunlight back`);
    ok(base.wMax.every((x) => x === 0), 'with loft 0 the column does not rise (mass continuity)');

    // what mixing and rain do, measured
    ok(base.darkEndS > still.darkEndS * 1.3 && base.darkEndS < 5 * Y, `mixing keeps it dark longer: ${(base.darkEndS / Y).toFixed(2)} yr against ${(still.darkEndS / Y).toFixed(2)} falling alone`);
    ok(base.rained[base.rained.length - 1] > 0.95, `almost all of it leaves by rain below the tropopause (${(base.rained[base.rained.length - 1] * 100).toFixed(1)} %)`);
    const c1 = base.centroidKm[base.t.findIndex((t) => t >= Y)];
    ok(c1 > 15 && c1 < 22, `after a year the dust sits just above the tropopause (${c1.toFixed(1)} km)`);
    // lofting lengthens the life of the dust, monotonically in the share of heat that goes into ascent
    const l1 = DC.runColumn({ loft: 0.1, dtDays: 2 }), l3 = DC.runColumn({ loft: 0.3, dtDays: 2 });
    ok(base.clearS < l1.clearS && l1.clearS < l3.clearS, `clear sky at ${(base.clearS / Y).toFixed(1)} → ${(l1.clearS / Y).toFixed(1)} → ${(l3.clearS / Y).toFixed(1)} yr for 0 / 10 / 30 % of the heat into ascent`);
    ok(l1.wMax.some((x) => x > 0), 'with loft > 0 the heated air rises');
    ok([DC.MIXING, DC.RAIN, DC.OPTICS, DC.RELAX].every((t) => t.verified === false), 'mixing, rain, optics and relaxation are recalled and say so');
    // the per-number record (2026-12-20): every row names a real constant, a checked row quotes its evidence, and the
    // unchecked rows are exactly these — moving one either way is a deliberate edit to this list
    {
        const rowsOk = (rec, mod) => rec.every((r) => r.id && r.label && r.value && r.evidence && (r.verified === 'search' || r.verified === false)
            && mod[r.table] && typeof mod[r.table][r.key] === 'number');
        ok(rowsOk(DC.COLUMN_RECORD, DC) && DC.COLUMN_RECORD.filter((r) => r.verified === false).map((r) => r.id).join() === 'kzz-trop,ir'
            && DC.COLUMN_RECORD.filter((r) => r.verified === 'search').every((r) => /quoted/.test(r.evidence)),
            `the column's record: ${DC.COLUMN_RECORD.filter((r) => r.verified === 'search').length} numbers checked against search results, ${DC.COLUMN_RECORD.filter((r) => !r.verified).length} still from memory`);
        // the albedo row's measured claim: a less absorbing dust (0.96, the measured central value) halves the warming and leaves the darkness
        const a92 = DC.runColumn(), a96 = DC.runColumn({ omega: 0.96 }), peak = (r) => Math.max(...r.dT.map((c) => Math.max(...c)));
        ok(a96.darkEndS === a92.darkEndS && peak(a96) < 0.6 * peak(a92) && peak(a96) > 0.35 * peak(a92),
            `at the measured central albedo 0.96 the stratosphere warms +${peak(a96).toFixed(1)} °C instead of +${peak(a92).toFixed(1)}; the darkness is unchanged`);
    }
}

section('19. the dust across latitudes (dust-zonal.js)');
{
    const Y = DZ.YEAR, Rm = DZ.EARTH_RADIUS_M;
    // the Sun: closed form against quadrature, polar night, the year's area-mean
    const e = DZ.dailySun(0, 0);
    ok(Math.abs(e.Q - DC.S0 / Math.PI) < 1e-9 && Math.abs(e.mu - Math.PI / 4) < 1e-12, `equator at equinox: Q = S₀/π, μ = π/4 (${e.Q.toFixed(2)} W/m², ${e.mu.toFixed(4)})`);
    let worst = 0;
    for (const [la, de] of [[0.3, 0.2], [-0.9, 0.35], [1.2, -0.1], [0.7, 0.4], [-0.2, -0.4]]) {
        const s = DZ.dailySun(la, de), n = 20000; let i1 = 0, i2 = 0;
        for (let i = 0; i < n; i++) { const h = -Math.PI + 2 * Math.PI * (i + 0.5) / n, cz = Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(h); if (cz > 0) { i1 += cz; i2 += cz * cz; } }
        worst = Math.max(worst, Math.abs(s.mu - i2 / i1), Math.abs(s.Q - DC.S0 * i1 / n) / DC.S0);
    }
    ok(worst < 1e-5, `daily sunlight and its weighted slant match a numerical sum over the day (worst ${worst.toExponential(1)})`);
    const pn = DZ.dailySun(1.4, -0.3);
    ok(pn.Q === 0 && pn.mu === null, 'polar night: no sunlight and no slant');
    let sq = 0; const nd = 730, nl = 360;
    for (let i = 0; i < nd; i++) { const d = DZ.declination((i + 0.5) / nd * Y); for (let l = 0; l < nl; l++) sq += DZ.dailySun(Math.asin(-1 + 2 * (l + 0.5) / nl), d).Q; }
    ok(Math.abs(sq / nd / nl / (DC.S0 / 4) - 1) < 2e-4, `over a year the whole planet gets S₀/4 (${(sq / nd / nl).toFixed(2)} W/m²)`);
    const q4 = DZ.declination(Y / 4);
    ok(DZ.dailySun(0.8, q4).Q > 1.5 * DZ.dailySun(-0.8, q4).Q, 'a quarter year after the equinox the north is in summer');
    // every band IS the column with the global-mean Sun and no exchange
    const col = DC.runColumn({ years: 2 }), id = DZ.runZonal({ years: 2, J: 4, sun: 'mean', tropopause: 'flat', meridional: false, brewerDobson: false });
    let same = col.t.length === id.t.length;
    for (let i = 0; same && i < col.t.length; i++) for (let j = 0; j < 4; j++) if (id.bandTau[i][j] !== Math.fround(col.tau[i])) same = false;
    ok(same, 'with the global-mean Sun, the column\'s tropopause and no exchange, every band is the column (optical depth identical at every step)');
    // latitude mixing on a sphere: the north-minus-south pattern decays at 2K/a²
    const p1 = (metric) => {
        const JJ = 36, bd = DZ.bands(JJ), K = 1e6;
        const z = DZ.runZonal({ J: JJ, v: 0, K: 0, rain: false, heating: false, brewerDobson: false, Kyy: K, metric, initial: new Float64Array(100).fill(1e-3), bins: 1, start: Float64Array.from(bd.centres, (p) => 1 + 0.5 * Math.sin(p)), years: 0.6, dtDays: 1, sample: 1, sun: 'mean', fields: false });
        const amp = (i) => { let a = 0, n = 0; for (let j = 0; j < JJ; j++) { a += z.bandTau[i][j] * Math.sin(bd.centres[j]); n += Math.sin(bd.centres[j]) ** 2; } return a / n; };
        const i1 = z.t.findIndex((t) => t >= 200 * 86400);
        return -Math.log(amp(i1) / amp(0)) / z.t[i1] / (2 * K / Rm / Rm);
    };
    const sph = p1('sphere'), flat = p1('flat');
    ok(Math.abs(sph - 1) < 0.01, `on the sphere the north–south pattern fades at 2K/a² (ratio ${sph.toFixed(4)})`);
    ok(Math.abs(flat - 1) > 0.1, `on a flat strip it would not (negative control: ratio ${flat.toFixed(3)})`);
    // the overturning makes and loses no air: an evenly mixed tracer stays even
    const kit = DC.columnKit({});
    const even = (continuity) => {
        const z = DZ.runZonal({ v: 0, K: 0, rain: false, heating: false, meridional: false, initial: Float64Array.from(kit.rho, (x) => x * 1000 * 1e-6), bins: 1, years: 1, dtDays: 2, wTropicsMmS: 3, continuity, sun: 'mean', fieldSample: 360 });
        const d = z.dust.at(-1); let mx = 0;
        for (let j = 0; j < z.J; j++) for (let k = 0; k < z.N; k++) mx = Math.max(mx, Math.abs(d[j * z.N + k] / (kit.rho[k] * 1000) / 1e-6 - 1));
        return { mx, z };
    };
    const ev = even(true), ev0 = even(false);
    ok(ev.mx < 1e-6 && ev.z.massErr < 1e-12, `with the poleward drift from continuity an evenly mixed tracer stays even (worst ${ev.mx.toExponential(1)}, float32 storage) and no dust is lost`);
    ok(ev0.mx > 10, `without the poleward drift it piles up (negative control: ${ev0.mx.toFixed(0)}-fold)`);
    // the model
    const main = DZ.runZonal({ dtDays: 2 });
    ok(main.massErr < 1e-12, `mass conserved over 20 years (${main.massErr.toExponential(1)})`);
    let vmax = 0; for (const v of main.vMs) for (const x of v) vmax = Math.max(vmax, Math.abs(x));
    const numK = vmax * Rm * Math.PI / main.J / 2;
    // the upwind scheme's own spreading ~v·Δy/2: with the overturning's seasons (§21) the winter drift makes it
    // comparable to the eddies, so what is gated is that the ANSWER does not depend on it — doubling the bands
    // halves the spreading and must leave the global darkness and clearing where they are (measured: 3.79 / 5.90 yr
    // at 18, 36 and 72 bands)
    const fine = DZ.runZonal({ J: 36, dtDays: 2, years: 12, fields: false });
    ok(numK < DZ.MERIDIONAL.stratosphere && Math.abs(fine.darkEndS - main.darkEndS) < 0.02 * main.darkEndS && Math.abs(fine.clearS - main.clearS) < 0.02 * main.clearS,
        `the upwind scheme's own spreading (~v·Δy/2 = ${numK.toExponential(1)} m²/s, eddies ${DZ.MERIDIONAL.stratosphere.toExponential(0)}) does not steer the result: at 36 bands dark ${(fine.darkEndS / Y).toFixed(2)} / clear ${(fine.clearS / Y).toFixed(2)} yr vs ${(main.darkEndS / Y).toFixed(2)} / ${(main.clearS / Y).toFixed(2)} at 18`);
    const bdk = main.bandDarkEndS, J = main.J, pole = Math.min(bdk[0], bdk[J - 1]), trop = Math.max(bdk[J / 2 - 1], bdk[J / 2]);
    ok(pole > 1.3 * trop, `the poles stay dark longest: ${(pole / Y).toFixed(1)} yr against ${(trop / Y).toFixed(1)} yr at the equator (a low Sun through a longer path)`);
    const noBD = DZ.runZonal({ dtDays: 2, brewerDobson: false, fields: false });
    ok(main.darkEndS > 1.15 * noBD.darkEndS, `the overturning lengthens the darkness: ${(main.darkEndS / Y).toFixed(1)} against ${(noBD.darkEndS / Y).toFixed(1)} yr without it`);
    const cap = DZ.runZonal({ dtDays: 2, start: 'cap', years: 4, fields: false });
    ok(cap.north[0] > 0.7 && cap.evenS > 0.3 * Y && cap.evenS < 3 * Y, `dust starting near the crater: ${(cap.north[0] * 100).toFixed(0)} % in the north at first, even within 5 % after ${(cap.evenS / Y).toFixed(1)} yr`);
    const lc = DZ.runZonal({ dtDays: 2, loft: 0.3, fields: false }), ln = DZ.runZonal({ dtDays: 2, loft: 0.3, continuity: false, fields: false }), c3 = DC.runColumn({ loft: 0.3, dtDays: 2 });
    ok(lc.clearS < ln.clearS && ln.clearS < c3.clearS, `30 % of the heat into rising: clear after ${(lc.clearS / Y).toFixed(1)} yr with the return flow < ${(ln.clearS / Y).toFixed(1)} without < ${(c3.clearS / Y).toFixed(1)} in one column`);
    const a1 = main.veilAlphaAt(3 * Y);
    ok(a1[0] > a1[J / 2] && a1[J - 1] > a1[J / 2], 'the stage veil reads darker near the poles (the same law, each band\'s own slant)');
    {
        const rec = DZ.ZONAL_RECORD;
        const tableOk = (name) => { const rows = rec.filter((r) => r.table === name); return DZ[name].verified === (rows.length && rows.every((r) => r.verified === 'search') && name !== 'BREWER_DOBSON' ? 'search' : false); };
        ok(rec.every((r) => r.id && r.label && r.value && r.evidence && (r.verified === 'search' || r.verified === false) && DZ[r.table] && typeof DZ[r.table][r.key] === 'number')
            && rec.filter((r) => r.verified === false).map((r) => r.id).join() === 'bd-split,kyy-strat,kyy-trop,vortex-contrast,vortex-barrier,vortex-onset,start-cap'
            && ['TROPOPAUSE', 'MERIDIONAL', 'BREWER_DOBSON', 'BD_SEASONS', 'START_CAP', 'VORTEX'].every(tableOk),
            `the latitude model's record: tropopause and upwelling checked, latitude mixing and the start patch still recalled or sketched (a table says 'search' only when every number in it is)`);
    }

    section('20. the polar vortexes (dust-zonal.js VORTEX)');
    // with no seasons there is no vortex, and a vortex of strength 0 changes nothing, bit for bit
    const mOn = DZ.runZonal({ dtDays: 2, years: 2, sun: 'mean', fields: false }), mOff = DZ.runZonal({ dtDays: 2, years: 2, sun: 'mean', fields: false, vortex: false });
    ok(mOn.vortexN.every((v) => v === 0) && mOn.tau.every((x, i) => Object.is(x, mOff.tau[i])) && mOn.bandTau.every((a, i) => a.every((x, j) => Object.is(x, mOff.bandTau[i][j]))), 'no seasons, no vortex: identical to the run without it, bit for bit');
    // the season's own vortex forms in autumn, peaks AFTER midwinter (the radiative lag) and is gone in summer; lag 0 is the control
    // the winter's centre: the contrast-weighted mean time over the northern half-year of night (a plateau has no single peak)
    const lagOf = (r, solstice) => { let w = 0, wt = 0; for (let i = 0; i < r.t.length; i++) if (r.t[i] > 0.5 * Y) { w += r.vortexBgKN[i]; wt += r.vortexBgKN[i] * r.t[i]; } return (wt / w - solstice) / 86400; };
    const sea = DZ.runZonal({ dtDays: 1, years: 1, sample: 1, heating: false, fields: false }), sea0 = DZ.runZonal({ dtDays: 1, years: 1, sample: 1, heating: false, fields: false, vortexLagDays: 0.01 });
    const lag = lagOf(sea, 0.75 * Y), lag0 = lagOf(sea0, 0.75 * Y), summer = sea.vortexBgN[Math.round(0.25 * Y / 86400)];
    ok(lag > 5 && lag < 60 && Math.abs(lag0) <= 4 && summer === 0, `the northern vortex's winter is centred ${lag.toFixed(0)} days after the winter solstice (radiative lag ${DZ.VORTEX.tauRadDays} d; with no lag ${lag0.toFixed(0)} d) and absent in summer`);
    const sd = sea.vortexDays.northBg[0], ss = sea.vortexDays.southBg[0];
    ok(sd > 60 && sd < 200 && ss > 60 && ss < 200, `each winter: ${sd.toFixed(0)} days at half strength or more in the north, ${ss.toFixed(0)} in the south`);
    // the barrier: dust held in the northern cap above the tropopause leaks out far more slowly while the vortex stands
    {
        const JJ = 18, init = new Float64Array(100); for (let k = 20; k < 45; k++) init[k] = 1e-3;
        const st = new Float64Array(JJ); st[JJ - 1] = JJ;
        const go = (vortex) => DZ.runZonal({ J: JJ, v: 0, K: 0, rain: false, heating: false, brewerDobson: false, bins: 1, initial: init, start: st, years: 0.25, seasonPhase: 0.72, dtDays: 1, sample: 1, fields: false, vortex });
        const keep = (r) => r.bandTau.at(-1)[JJ - 1] / r.bandTau[0][JJ - 1];
        const kOn = keep(go(true)), kOff = keep(go(false));
        ok((1 - kOn) < (1 - kOff) / 3, `over a winter the cap keeps ${(kOn * 100).toFixed(0)} % of its dust behind the vortex, ${(kOff * 100).toFixed(0)} % without it (negative control)`);
    }
    // the dust's own heating adds to the contrast (no Sun, so no heating, in polar night); vortexDust false is the control
    const vd = DZ.runZonal({ dtDays: 2, years: 5, fields: false }), vd0 = DZ.runZonal({ dtDays: 2, years: 5, fields: false, vortexDust: false });
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const added = sum(vd.vortexDays.north) + sum(vd.vortexDays.south) - sum(vd.vortexDays.northBg) - sum(vd.vortexDays.southBg);
    ok(added > 0 && vd0.vortexDays.north.every((x, i) => x === vd0.vortexDays.northBg[i]) && vd0.vortexDays.south.every((x, i) => x === vd0.vortexDays.southBg[i]),
        `the dust's heating lengthens the vortex seasons by ${added.toFixed(0)} days over five years in both hemispheres together (none when the dust's contrast is left out)`);
    ok(DZ.VORTEX.verified === false, 'the vortex is a recalled sketch and says so (its edge and lag are checked, its contrast and barrier are not)');
    {   // the lag row's measured claim: the mid-stratosphere's ~15 d instead of 25 d brings the winter a few days earlier
        const l15 = DZ.runZonal({ dtDays: 1, years: 1, sample: 1, heating: false, fields: false, vortexLagDays: 15 });
        const d = lag - lagOf(l15, 0.75 * Y), dd = Math.abs(l15.vortexDays.northBg[0] - sd);
        ok(d > 2 && d < 10 && dd <= 3, `a 15-day lag centres the winter ${d.toFixed(1)} days earlier and changes its vortex-days by ${dd}`);
    }
}

// ── 21 THE OVERTURNING'S SEASONS (dust-zonal.js BD_SEASONS) ─────────────────
section("21. the overturning's seasons (dust-zonal.js BD_SEASONS)");
{
    const YR = 365.25 * 86400;
    // under the global-mean Sun there is no season, and the overturning is the old one bit for bit
    const m1 = DZ.runZonal({ dtDays: 2, years: 3, sun: 'mean', fields: false }), m0 = DZ.runZonal({ dtDays: 2, years: 3, sun: 'mean', fields: false, bdSeasons: false });
    ok(m1.bandTau.every((a, i) => a.every((x, j) => Object.is(x, m0.bandTau[i][j]))), 'under the global-mean Sun the seasonal overturning is the old one bit for bit');
    // continuity holds at every face in every season: an evenly mixed tracer stays even, with the seasons on
    const kit = DC.columnKit({});
    const even = (bdSeasons) => {
        const z = DZ.runZonal({ v: 0, K: 0, rain: false, heating: false, meridional: false, vortex: false, initial: Float64Array.from(kit.rho, (x) => x * 1000 * 1e-6), bins: 1, years: 1, dtDays: 1, wTropicsMmS: 3, bdSeasons, fieldSample: 360 });
        const d = z.dust.at(-1); let mx = 0;
        for (let j = 0; j < z.J; j++) for (let k = 0; k < z.N; k++) mx = Math.max(mx, Math.abs(d[j * z.N + k] / (kit.rho[k] * 1000) / 1e-6 - 1));
        return { mx, z };
    };
    const ev = even(true);
    ok(ev.mx < 1e-6 && ev.z.massErr < 1e-12 && Math.min(...ev.z.bdWinterN) < -0.9, `with the seasons on an evenly mixed tracer stays even through a whole year (worst ${ev.mx.toExponential(1)}) and no dust is lost`);
    // the seasons themselves, on the stored fields of one year
    const yr = (o) => DZ.runZonal({ dtDays: 1, years: 2, sample: 1, fieldSample: 5, heating: false, ...o });
    const on = yr({}), off = yr({ bdSeasons: false });
    const J = on.J, N1 = on.wMms[0].length / J, fz = (z) => Math.round(z / on.options.dzKm);
    const w = (r, i, j, z) => r.wMms[i][j * N1 + fz(z)];
    const second = (r) => r.fieldT.map((t, i) => i).filter((i) => r.fieldT[i] >= YR);
    const strongest = (r, j, z) => second(r).reduce((a, i) => (w(r, i, j, z) < w(r, a, j, z) ? i : a), second(r)[0]);
    const iN = strongest(on, J - 1, 30), iS = strongest(on, 0, 30);
    const dayN = (on.fieldT[iN] / YR % 1) * 365.25, dayS = (on.fieldT[iS] / YR % 1) * 365.25;
    ok(-w(on, iN, J - 1, 30) > 5 * -w(on, iN, 0, 30) && -w(on, iS, 0, 30) > 5 * -w(on, iS, J - 1, 30) && dayN > 274 && dayS > 91 && dayS < 274,
        `at 30 km each pole sinks hardest in its own winter (north day ${dayN.toFixed(0)}: ${w(on, iN, J - 1, 30).toFixed(2)} vs ${w(on, iN, 0, 30).toFixed(2)} mm/s; south day ${dayS.toFixed(0)}: ${w(on, iS, 0, 30).toFixed(2)} vs ${w(on, iS, J - 1, 30).toFixed(2)})`);
    ok(second(off).every((i) => w(off, i, J - 1, 30) === w(off, i, 0, 30)), 'without the seasons the two poles sink alike all year (negative control)');
    // the summer cell is shallow: above its top the summer pole barely sinks, below it the summer cell still turns
    ok(-w(on, iN, 0, 30) < 0.05 * -w(on, iN, J - 1, 30) && -w(on, iN, 0, 16) > 0.1 * -w(on, iN, J - 1, 16), `the summer cell stops near ${BD_S().summerTopKm} km: southern sinking ${w(on, iN, 0, 16).toFixed(3)} mm/s at 16 km, ${w(on, iN, 0, 30).toFixed(3)} at 30`);
    // the tropical upwelling swings by the quoted ratio, peaks after the December solstice, and keeps its annual mean
    const sc = on.bdScale.slice(366), ratio = Math.max(...sc) / Math.min(...sc), mean = sc.reduce((a, b) => a + b) / sc.length;
    const peak = ((on.t[366 + sc.indexOf(Math.max(...sc))] / YR) % 1) * 365.25;
    ok(Math.abs(ratio - BD_S().nhWinterRatio) < 0.15 && Math.abs(mean - 1) < 0.02 && peak > 274 && peak < 365, `tropical upwelling swings ${ratio.toFixed(2)}× over the year (quoted ~${BD_S().nhWinterRatio}), annual mean ×${mean.toFixed(3)}, strongest on day ${peak.toFixed(0)} (the December solstice is day 274)`);
    // what it does to the dust, measured (not tuned): a little faster everywhere
    const d1 = DZ.runZonal({ dtDays: 2, fields: false }), d0 = DZ.runZonal({ dtDays: 2, fields: false, bdSeasons: false });
    ok(d1.darkEndS < d0.darkEndS && d0.darkEndS - d1.darkEndS < 0.5 * YR && d1.clearS < d0.clearS, `with the seasons the sky is dark ${(d1.darkEndS / YR).toFixed(2)} yr (was ${(d0.darkEndS / YR).toFixed(2)}) and clears at ${(d1.clearS / YR).toFixed(2)} yr (was ${(d0.clearS / YR).toFixed(2)}): the winter descent flushes dust, it does not hold it up`);
    ok(DZ.BD_SEASONS.verified === false && DZ.ZONAL_RECORD.some((r) => r.table === 'BD_SEASONS' && r.verified === 'search'), 'the seasons\' split is a sketch; the summer cell\'s top and the upwelling swing are search-checked rows');
}
function BD_S() { return DZ.BD_SEASONS; }

section('22. performance rewrites give the same answers');
{
    // the radix order IS the stable comparator order: ties in index order, negatives, −0, repeated grid values
    let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const pools = [Array.from({ length: 5000 }, () => [1.5, 2.5, 0.75, 3][Math.floor(rnd() * 4)]),
                   Array.from({ length: 5000 }, () => (rnd() - 0.5) * 1e6),
                   Array.from({ length: 5000 }, () => [0, -0, -1e-300, 1e-300, -2, 7e20][Math.floor(rnd() * 6)]),
                   Array.from({ length: 5000 }, () => Math.exp((rnd() - 0.5) * 60))];
    for (const [i, a] of pools.entries()) {
        const want = Array.from(a.keys()).sort((x, y) => a[x] - a[y]), got = Array.from(R._sortedOrder(Float64Array.from(a)));
        ok(want.every((x, k) => x === got[k]), `radix order ≡ the stable comparator sort (pool ${i})`);
    }
    // negative control: an UNSTABLE order of the same values is caught (ties reversed)
    const a0 = pools[0], rev = Array.from(a0.keys()).sort((x, y) => a0[x] - a0[y] || y - x), got0 = Array.from(R._sortedOrder(Float64Array.from(a0)));
    ok(!rev.every((x, k) => x === got0[k]), 'control: a tie-reversed order is told apart');
}

section('23. the continents of 66 Ma (paleo-map.js + the baked map)');
{
    const { execFileSync } = await import('node:child_process');
    const fsx = await import('node:fs');
    const PM = await import('../js/chicxulub/paleo-map.js');
    const PLx = await import('../js/paleo/plates.js');
    const { PALEO_SITES: PS, PALEO_AGE_MA: AGE } = await import('../js/chicxulub/paleo-sites.js');
    const root = new URL('..', import.meta.url);
    let fresh = true;
    try { execFileSync(process.execPath, [new URL('../scripts/build-chicxulub-paleo-map.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' }); } catch { fresh = false; }
    ok(fresh, 'data/chicxulub/paleo-map-66.json is what the baker writes from the plate model (stale ⇒ re-run scripts/build-chicxulub-paleo-map.mjs)');
    const json = JSON.parse(fsx.readFileSync(new URL('data/chicxulub/paleo-map-66.json', root), 'utf8'));
    const M = PM.decodeMap(json), c = json.meta.counts;
    ok(c.continentsDrawn === c.continentsExisting && c.continentsNearAntipode === 0 && c.continentsUncovered === 0, `every continental polygon that exists at 66 Ma is drawn (${c.continentsDrawn} of ${c.continentsExisting}; none dropped near the antipode, none outside the model)`);
    ok(json.meta.licence === 'CC BY-SA 4.0' && /not palaeomagnetic/.test(json.meta.frame) && /TODAY/.test(json.meta.note), 'the map carries its licence, its frame (mantle, not palaeomagnetic) and the warning that the coast is today\'s');
    // the identity: a rigid rotation preserves area — continents at 66 Ma enclose what the same polygons enclose today
    const c66 = PS.chicxulub.at66;
    const plates = PLx.decodePlates(JSON.parse(fsx.readFileSync(new URL('data/paleo/muller2019-plates.json', root), 'utf8')));
    const today = plates.continents.filter((p) => PLx.existsAt(p, AGE)).map((p) => ({ plate: p.plate, pts: Float64Array.from(p.rings[0].flatMap(([lon, lat]) => PM.azimuthal(lat, lon, c66.latDeg, c66.lonDeg))) }));
    const sum = (rs, f) => rs.reduce((a, r) => a + f(r.pts), 0);
    const a66 = sum(M.rings, PM.sphericalArea), aT = sum(today, PM.sphericalArea), aFlat = sum(M.rings, PM.planeArea);
    ok(Math.abs(a66 / aT - 1) < 1e-4, `the reconstructed crust covers ${(a66 / (4 * Math.PI) * 100).toFixed(2)} % of the planet, the same polygons today ${(aT / (4 * Math.PI) * 100).toFixed(2)} % (rotation preserves area)`);
    ok(Math.abs(aFlat / aT - 1) > 0.3, `control: measured flat in the crater-centred plane the same crust reads ${(aFlat / aT).toFixed(2)}× — the sphere is not optional`);
    // India is the check: the reconstructed Deccan site falls in India's crust, and in no crust if the plates are not moved
    const dec = PS.deccan, dD = dec.distance66Km / 6371 * 180 / Math.PI, bD = dec.bearing66Deg;
    const in66 = M.rings.filter((r) => PM.contains(r.pts, dD, bD)).map((r) => r.plate), inToday = today.filter((r) => PM.contains(r.pts, dD, bD)).map((r) => r.plate);
    ok(in66.includes(dec.plate), `the Deccan Traps' 66 Ma position (${dD.toFixed(1)}° from the crater, bearing ${bD.toFixed(0)}°) lies inside plate ${dec.plate}'s crust`);
    ok(inToday.length === 0, 'control: against today\'s unmoved continents that position is open ocean');
    const tan = PS.tanis, dT = tan.distance66Km / 6371 * 180 / Math.PI;
    ok(M.rings.some((r) => r.plate === tan.plate && PM.contains(r.pts, dT, tan.bearing66Deg)), `Tanis lies inside plate ${tan.plate}'s crust at 66 Ma`);
    // the mesh the stage draws covers exactly the crust (each ring triangulated about its own centre)
    const area = (m) => { let a = 0; for (let i = 0; i < m.length; i += 6) a += PM.triangleArea(PM.toVec(m[i], m[i + 1]), PM.toVec(m[i + 2], m[i + 3]), PM.toVec(m[i + 4], m[i + 5])); return a; };
    const worst = (local) => Math.max(...M.rings.filter((r) => PM.sphericalArea(r.pts) > 1e-3).map((r) => Math.abs(area(PM.meshRings([r], PM.earClip, { local })) / PM.sphericalArea(r.pts) - 1)));
    const meshA = area(PM.meshRings(M.rings, PM.earClip));
    const wl = worst(true), wp = worst(false);
    ok(Math.abs(meshA / a66 - 1) < 0.005 && wl < 0.1, `the drawn triangles cover the crust to ${(Math.abs(meshA / a66 - 1) * 100).toFixed(2)} % (worst polygon ${(wl * 100).toFixed(1)} %)`);
    ok(wp > 1, `control: triangulated in the crater-centred plane a polygon near the antipode overfills by ${(wp * 100).toFixed(0)} % (its edges cross)`);
    const m = PM.meshRings(M.rings, PM.earClip, { maxEdgeDeg: 2 });
    let longest = 0;
    for (let i = 0; i < m.length; i += 6) for (const [p, q] of [[0, 2], [2, 4], [4, 0]]) { const u = PM.toVec(m[i + p], m[i + p + 1]), v = PM.toVec(m[i + q], m[i + q + 1]); longest = Math.max(longest, Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])) * 180 / Math.PI); }
    ok(longest < 2.1, `no drawn edge is longer than ${longest.toFixed(2)}° (a chord that long sags ${(6371 * (1 - Math.cos(longest * Math.PI / 360))).toFixed(1)} km — under the 6 km the land is lifted)`);
}

// ── 24 WHAT GLOWS (glow.js) AND THE AIR ON THE STAGE (stage-air.js) ─────────
section('24. what glows (glow.js): Planck colours, the fireball, the re-entry heat pulse');
{
    const GLw = await import('../js/chicxulub/glow.js');
    const IM = await import('../js/chicxulub/impact-model.js');
    const fsg = await import('node:fs');
    const SMg = SM, TLg = SM.timeline(M.forward({ diameterKm: 17, speedKms: 18, angleDeg: 50 }), { fromAzimuthDeg: 45 });
    // colour: the Planckian locus at two textbook points
    const xy = (T) => { const x = GLw.blackbodyRgb(T).xyz, q = x[0] + x[1] + x[2]; return [x[0] / q, x[1] / q]; };
    const d65 = xy(6500), dA = xy(2856);
    ok(Math.hypot(d65[0] - 0.3135, d65[1] - 0.3237) < 0.003, `a 6500 K blackbody has chromaticity (${d65[0].toFixed(4)}, ${d65[1].toFixed(4)}) — the Planckian locus's (0.3135, 0.3237)`);
    ok(Math.hypot(dA[0] - 0.4476, dA[1] - 0.4074) < 0.003, `… and 2856 K (${dA[0].toFixed(4)}, ${dA[1].toFixed(4)}) — illuminant A's (0.4476, 0.4074)`);
    let mono = true, prev = -1;
    for (let T = 800; T <= 12000; T += 200) { const c = GLw.blackbodyRgb(T).rgb, br = c[2] / Math.max(c[0], 1e-9); if (br < prev - 1e-9) mono = false; prev = br; }
    ok(mono && GLw.blackbodyRgb(1000).rgb[2] < 0.01 && GLw.blackbodyRgb(12000).rgb[2] === 1, 'blue ÷ red rises with temperature all the way: red at 1000 K, blue-white at 12 000 K');
    // the fireball
    const E = TLg.energyJ, tau = GLw.fireballDurationS(E), Rf = IM.fireballRadius(E);
    ok(Math.abs(IM.SCALING.luminousEfficiency * E / (2 * Math.PI * Rf * Rf * IM.SIGMA_SB * IM.SCALING.fireballTempK ** 4 * tau) - 1) < 1e-12, `Collins' radiating time is the energy identity η·E = 2πR_f²·σT*⁴·τ (τ = ${(tau / 60).toFixed(0)} min here — far outside the law's calibration, printed as such)`);
    let cools = true; for (let t = 0.5, p = Infinity; t < 2000; t *= 1.3) { const T = GLw.fireballTemperatureK(t); if (T > p + 1e-9) cools = false; p = T; }
    ok(cools && GLw.fireballTemperatureK(0) === GLw.GLOW.fireballT0K && GLw.fireballTemperatureK(1e5) === GLw.GLOW.smokeK, 'the fireball only cools: from T0 at contact to its last visible glow');
    const tf = 200, grow = IM.SCALING.fireballTempK + (GLw.GLOW.fireballT0K - IM.SCALING.fireballTempK) * Math.exp(-tf / SMg.SKETCH.fireballRiseS);
    ok(Math.abs((GLw.fireballTemperatureK(tf) / grow) ** 4 / SMg.fireballState(TLg, tf).opacity - 1) < 1e-9, 'while it fades its radiated power (T⁴) follows the stage\'s own fade exactly');
    // the re-entry pulse
    const p5 = GLw.reentryPulse(5000), f45 = IM.ballisticFlight(5e6);
    ok(Math.abs(p5.speedKms * 1000 / f45.speed - 1) < 1e-12 && p5.startS < f45.timeS && f45.timeS < p5.endS, `rock landing 5000 km away comes back at its launch speed (${p5.speedKms.toFixed(2)} km/s) and the 45° flight arrives inside the pulse (${(p5.startS / 60).toFixed(0)}–${(p5.endS / 60).toFixed(0)} min)`);
    let integ = 0; { const n = 4000, dt = p5.durationS / n; for (let i = 0; i < n; i++) integ += GLw.reentryFluxAt(5000, p5.startS + (i + 0.5) * dt) * dt; }
    ok(Math.abs(integ / p5.jM2 - 1) < 1e-6 && Math.abs(p5.jM2 / (0.5 * GLw.LAYER_KG_M2 * f45.speed ** 2) - 1) < 1e-12, 'the pulse hands over exactly the layer\'s kinetic energy: ∫F dt = ½σv²');
    const same = IM.reentryHeating({ speed: f45.speed, durationS: p5.durationS });
    ok(Math.abs(same.fluxWm2 / p5.meanWm2 - 1) < 1e-12 && Math.abs(same.kgM2 / GLw.LAYER_KG_M2 - 1) < 1e-12, 'its time-mean IS impact-model.js reentryHeating at the same speed and duration (one layer, one formula)');
    const flat = Math.sqrt(IM.G0 * 5e6);
    ok(Math.abs(flat / f45.speed - 1) > 0.1, `control: a flat-Earth throw to 5000 km needs ${(flat / 1000).toFixed(2)} km/s, ${(Math.abs(flat / f45.speed - 1) * 100).toFixed(0)} % off the Kepler flight — and ${((flat / f45.speed) ** 2).toFixed(2)}× the heat`);
    const pk = [600, 1800, 3600].map((t) => GLw.reentryPeakAt(t));
    ok(pk[0].rKm < pk[1].rKm && pk[1].rKm < pk[2].rKm && GLw.reentryPeakAt(30).wm2 === 0, `the glow moves outward with the debris front: brightest ${pk.map((q) => Math.round(q.rKm)).join(' → ')} km at 10, 30, 60 min; nothing before the first rock lands`);
    const p1 = GLw.reentryPulse(1000), p2 = GLw.reentryPulse(2000);
    ok(p1.startS < p2.startS && p2.startS < p5.startS && GLw.reentryPulse(20) === null, 'it starts later the farther out, and there is none inside the crater');
    ok(Math.abs(IM.SIGMA_SB * GLw.brightnessTemperatureK(p5.peakWm2) ** 4 / p5.peakWm2 - 1) < 1e-12, `as a brightness temperature the 5000 km peak (${(p5.peakWm2 / 1000).toFixed(0)} kW/m², ${(p5.peakWm2 / 1361).toFixed(0)}× sunlight, top of the air) is ${Math.round(GLw.brightnessTemperatureK(p5.peakWm2))} K: mostly infrared`);
    ok(GLw.meltTemperatureK(0) === GLw.GLOW.draperK && GLw.meltTemperatureK(1) === GLw.GLOW.meltHotK && GLw.meltTemperatureK(7) === GLw.GLOW.meltHotK && GLw.GLOW.verified === false, 'the lining runs from the Draper point to superheated melt; every glow temperature is flagged a sketch');
    // the renderer of the air holds no sky physics of its own
    const airSrc = fsg.readFileSync(new URL('../js/chicxulub/stage-air.js', import.meta.url), 'utf8'), stSrc = fsg.readFileSync(new URL('../js/chicxulub/stage.js', import.meta.url), 'utf8');
    ok(/\$\{EARTH_SKY_GLSL\}/.test(airSrc) && !/const float ES_|ES_BETA_R\s*=/.test(airSrc) && !/impact-model|Math\.pow|\*\* ?0\.\d/.test(airSrc), 'stage-air.js interpolates EarthView\'s sky model (never retypes it) and has no power law of its own');
    ok((airSrc.match(/#include <tonemapping_fragment>/g) || []).length >= 3 && (airSrc.match(/#include <colorspace_fragment>/g) || []).length >= 2, 'every shader of the air ends in three\'s tone curve and output encode');
    ok(/from '\.\/glow\.js'/.test(stSrc) && /GL\.fireballTemperatureK/.test(stSrc) && /LT\.groundLight/.test(stSrc) && /GL\.meltTemperatureK/.test(stSrc) && !/reentryFluxAt/.test(stSrc), 'the stage takes every glow temperature from glow.js, and the re-entry flux only through light.js\'s table');
    // the air blast as a shock (scene-model.js): where and how strong are impact-model.js's own (the tsunami is §25)
    const b5 = SMg.blastState(TLg, 300), b30 = SMg.blastState(TLg, 1800), b10h = SMg.blastState(TLg, 36000);
    ok(Math.abs(b5.overpressurePa / IM.airBlast(TLg.energyJ, b5.km * 1000).overpressurePa - 1) < 1e-12 && Math.abs(b5.km / (IM.SOUND_SPEED * 300 / 1000) - 1) < 1e-12, 'the blast band sits at the speed of sound with impact-model.js\'s own overpressure');
    ok(b5.show >= b30.show && b30.show > b10h.show && b10h.show > 0 && !SMg.blastState(TLg, -1).visible && b10h.bandKm <= SMg.BLAST_SHOW.bandMaxKm, `it weakens as it spreads: drawn ${b5.show.toFixed(2)} → ${b30.show.toFixed(2)} → ${b10h.show.toFixed(2)} at 5 min, 30 min, 10 h (${(b10h.overpressurePa / 1000).toFixed(1)} kPa by then)`);
    console.log(`MEASURE reentry_peak_kw_5000km ${(p5.peakWm2 / 1000).toFixed(1)}`);
}

// ── 25 THE TSUNAMI, COMPUTED (tsunami.js) ───────────────────────────────────
// The 1-D nonlinear solver against closed forms, the 2-D ocean solver against the 1-D one, the local wave on the
// stage, and the baked planet-wide run (scripts/build-chicxulub-tsunami.mjs --check re-runs it: ~3 min, in CI-local).
{
    const TS = await import('../js/chicxulub/tsunami.js'), SMt = await import('../js/chicxulub/scene-model.js');
    const fst = await import('node:fs'), zl = await import('node:zlib');
    const g = TS.G;
    // a sea at rest over a rough floor with an island stays at rest, in every geometry
    {
        const n = 300, bed = new Float64Array(n); for (let i = 0; i < n; i++) bed[i] = -1000 + 900 * Math.sin(i / 13) + (i > 150 && i < 170 ? 400 : 0);
        let worst = 0, vol = 0;
        for (const geo of ['planar', 'radial', 'sphere']) { const sm = TS.stillSea(TS.createSWE({ s0: 5e4, ds: 2000, n, bed, geometry: geo })), v0 = sm.volume(); for (let k = 0; k < 300; k++) sm.step(); for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(sm.q[i])); vol = Math.max(vol, Math.abs(sm.volume() / v0 - 1)); }
        ok(worst < 1e-6 && vol < 1e-12, `a sea at rest over a rough floor with an island stays at rest in all three geometries (largest flow ${worst.toExponential(1)} m²/s) and no water is made`);
    }
    // Stoker's dam break onto still water, and Ritter's onto a dry bed
    {
        const n = 2000, mk = (hr) => { const sm = TS.createSWE({ ds: 1, n, bed: new Float64Array(n), geometry: 'planar', inner: 'open' }); for (let i = 0; i < n; i++) sm.h[i] = i < 1000 ? 10 : hr; return sm; };
        const sm = mk(1); sm.runTo(40);
        let lo = 1, hi = 10; for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (2 * (Math.sqrt(g * 10) - Math.sqrt(g * m)) - (m - 1) * Math.sqrt(g * (m + 1) / (2 * m)) > 0) lo = m; else hi = m; }
        const hm = (lo + hi) / 2, um = 2 * (Math.sqrt(g * 10) - Math.sqrt(g * hm)), shock = hm * um / (hm - 1);
        let ix = 0; for (let i = 0; i < n; i++) if (sm.h[i] > (hm + 1) / 2) ix = i;
        ok(Math.abs(sm.h[1150] / hm - 1) < 1e-3 && Math.abs(sm.q[1150] / sm.h[1150] / um - 1) < 1e-3 && Math.abs((ix + 0.5 - 1000) / 40 / shock - 1) < 5e-3, `Stoker's dam break: plateau ${sm.h[1150].toFixed(3)} m (exact ${hm.toFixed(3)}), bore speed ${((ix + 0.5 - 1000) / 40).toFixed(2)} m/s (exact ${shock.toFixed(2)})`);
        const dr = mk(0); dr.runTo(30);
        ok(Math.abs(dr.h[1000] / (40 / 9) - 1) < 0.01, `Ritter's dam break onto a dry bed: ${dr.h[1000].toFixed(3)} m at the dam (exact 4/9 of 10 m)`);
    }
    // a small wave: the long-wave speed, r^-1/2 spreading on a ring (none in a channel: the control), Green's law
    {
        const lin = (geometry) => TS.runLine({ depthAt: () => 4000, fromM: 20e3, toM: 3000e3, dsM: 2000, untilS: 600 + 12000, everyS: 600, manning: 0, geometry, source: { heightM: 1 }, keep: false });
        const rad = lin('radial'), pla = lin('planar'), c = Math.sqrt(g * 4000), a = rad.crest[5], b = rad.crest[20];
        ok(Math.abs(b.km / (220 + (rad.times[20] - 600) * c / 1000) - 1) < 5e-3, `a 1 m wave on 4 km of water runs at √(gd): ${b.km.toFixed(0)} km after ${(rad.times[20] / 3600).toFixed(1)} h`);
        ok(Math.abs(b.heightM * Math.sqrt(b.km) / (a.heightM * Math.sqrt(a.km)) - 1) < 0.08 && pla.crest[20].heightM / pla.crest[5].heightM > 0.93, `on a ring it falls as 1/√r (${a.heightM.toFixed(3)} m at ${a.km.toFixed(0)} km → ${b.heightM.toFixed(3)} m at ${b.km.toFixed(0)} km); control: in a channel it keeps ${(pla.crest[20].heightM / pla.crest[5].heightM * 100).toFixed(0)} %`);
        ok(rad.energyJ / rad.energy0J > 0.95, `and keeps ${(rad.energyJ / rad.energy0J * 100).toFixed(1)} % of its energy over 2 400 km (the scheme's own loss)`);
        const dep = (s) => (s < 800e3 ? 4000 : s < 1600e3 ? 4000 - 3750 * (s - 800e3) / 800e3 : 250);
        const gr = (ds) => { const r = TS.runLine({ depthAt: dep, fromM: 20e3, toM: 2000e3, dsM: ds, untilS: 600 + 16000, everyS: 600, manning: 0, geometry: 'planar', source: { heightM: 0.05 }, keep: false }), ix = (km) => Math.round((km * 1e3 - 20e3) / ds); return r.maxEta[ix(1620)] / r.maxEta[ix(520)]; };
        const g2 = gr(2000), g1 = gr(1000);
        ok(Math.abs(g1 / 2 - 1) < 0.08 && Math.abs(g1 - 2) < Math.abs(g2 - 2), `Green's law: from 4 km to 250 m of water the wave grows ×${g1.toFixed(2)} at 1 km cells (×${g2.toFixed(2)} at 2 km; exact ×2)`);
    }
    // the real wave: it breaks, and the bore destroys energy (a 1 m wave on the same sea does not: the control)
    {
        const big = TS.runLine({ depthAt: () => 1000, fromM: 100e3, toM: 900e3, dsM: 2000, untilS: 3600, everyS: 600, keep: false });
        const fine = TS.runLine({ depthAt: () => 1000, fromM: 100e3, toM: 900e3, dsM: 1000, untilS: 3600, everyS: 600, keep: false });
        const small = TS.runLine({ depthAt: () => 1000, fromM: 100e3, toM: 900e3, dsM: 2000, untilS: 3600, everyS: 600, source: { heightM: 1 }, manning: 0, keep: false });
        const c1 = big.crest.at(-1), cf = fine.crest.at(-1);
        ok(Math.abs(big.crest[0].heightM / TS.SOURCE.heightM - 1) < 0.01 && Math.abs(big.crest[0].km / TS.SOURCE.radiusKm - 1) < 0.02 && TS.SOURCE.verified === 'search', 'the run starts on the published hand-off: 1.5 km high, 220 km out, at 10 min');
        ok(c1.heightM > 250 && c1.heightM < 600 && Math.abs(c1.heightM / cf.heightM - 1) < 0.05, `on 1 km of water the crest is ${c1.heightM.toFixed(0)} m at ${c1.km.toFixed(0)} km after an hour (${cf.heightM.toFixed(0)} m at half the cell size)`);
        ok(big.energyJ / big.energy0J < 0.6 && small.energyJ / small.energy0J > 0.9, `the bore destroys energy: ${(big.energyJ / big.energy0J * 100).toFixed(0)} % left after 50 min; control: a 1 m wave keeps ${(small.energyJ / small.energy0J * 100).toFixed(0)} %`);
        ok(c1.km > 220 + 3000 * Math.sqrt(g * 1000) / 1000, `and a wave this high outruns √(gd): ${c1.km.toFixed(0)} km against ${(220 + 3000 * Math.sqrt(g * 1000) / 1000).toFixed(0)} km`);
        const w = (widthKm) => TS.runLine({ depthAt: () => 1000, fromM: 100e3, toM: 900e3, dsM: 2000, untilS: 3600, everyS: 600, source: { widthKm }, keep: false });
        const half = w(25), twice = w(100);
        ok(half.crest.at(-1).heightM < c1.heightM && twice.crest.at(-1).heightM > c1.heightM, `the ring's width matters: read as 25 km the hour-old crest is ${half.crest.at(-1).heightM.toFixed(0)} m, as 100 km ${twice.crest.at(-1).heightM.toFixed(0)} m (50 km: ${c1.heightM.toFixed(0)} m)`);
        console.log(`MEASURE tsunami_energy_handoff_j ${big.energy0J.toExponential(2)}`);
    }
    // the sketch before the hand-off passes through both published points
    {
        const e1 = TS.earlyWave(TS.EARLY.timeS), e2 = TS.earlyWave(TS.SOURCE.timeS - 1e-6);
        ok(Math.abs(e1.heightM / 4500 - 1) < 1e-9 && Math.abs(e2.heightM / TS.SOURCE.heightM - 1) < 1e-6 && Math.abs(e2.km / TS.SOURCE.radiusKm - 1) < 1e-6 && TS.earlyWave(-1) === null && TS.earlyWave(TS.SOURCE.timeS) === null && TS.EARLY.verified === false, 'before the hand-off the sketch passes through both published points (4.5 km at 2.5 min, 1.5 km at 10 min) and is flagged a sketch');
    }
    // the 2-D ocean solver: water kept, the same in every direction, and the same answer as the 1-D solver on the sphere
    {
        const step = 1, nx = 360, ny = 140, latS = -70, depth = new Float32Array(nx * ny).fill(4000), R = Math.PI / 180;
        const lay = (o) => { for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const lat = latS + (j + 0.5) * step, lon = -180 + (i + 0.5) * step, sM = Math.acos(Math.min(1, Math.cos(lat * R) * Math.cos(lon * R))) / R * TS.DEG_M; if (o.wet[j * nx + i]) o.eta[j * nx + i] = Math.exp(-4 * Math.LN2 * (sM / 600e3) ** 2); } };
        const o = TS.createOcean({ nx, ny, latS, stepDeg: step, depth, manning: 0 }); lay(o);
        const v0 = o.volume(), e0 = o.energy(); o.begin(); o.runTo(6 * 3600);
        ok(Math.abs(o.volume() / v0 - 1) < 1e-5 && Math.abs(o.energy() / e0 - 1) < 0.01 && o.clamped === 0, `the ocean solver keeps its water (${(o.volume() / v0 - 1).toExponential(1)}) and its energy (${((o.energy() / e0 - 1) * 100).toFixed(2)} %) over 6 h`);
        const n = 1200, ds = 5000, sm = TS.stillSea(TS.createSWE({ s0: 0, ds, n, bed: new Float64Array(n).fill(-4000), geometry: 'sphere', inner: 'wall' }));
        for (let i = 0; i < n; i++) sm.h[i] += Math.exp(-4 * Math.LN2 * (sm.s(i) / 600e3) ** 2);
        const mx = new Float32Array(n); sm.runTo(6 * 3600, () => { for (let i = 0; i < n; i++) { const e = sm.h[i] - 4000; if (e > mx[i]) mx[i] = e; } });
        let worst = 0, iso = 0; const got = [];
        for (const km of [1500, 2500, 3500]) {
            const d = km * 1e3 / TS.DEG_M, east = o.maxEta[Math.floor((0 - latS) / step) * nx + Math.floor(d + 180)], north = o.maxEta[Math.floor(d - latS) * nx + 180], one = mx[Math.round(km * 1e3 / ds - 0.5)];
            worst = Math.max(worst, Math.abs(east / one - 1)); iso = Math.max(iso, Math.abs(east / north - 1)); got.push(`${km} km: ${east.toFixed(3)} / ${one.toFixed(3)} m`);
        }
        ok(worst < 0.15 && iso < 0.02, `two solvers, one answer: a hump spreading over the sphere, 2-D grid against 1-D ring (${got.join(', ')}); east and north agree to ${(iso * 100).toFixed(1)} %`);
        // land is a wall: a continent in the way keeps its own cells dry and casts a shadow
        const d2 = Float32Array.from(depth); for (let j = 40; j < 100; j++) for (let i = 200; i < 206; i++) d2[j * nx + i] = -100;
        const w = TS.createOcean({ nx, ny, latS, stepDeg: step, depth: d2, manning: 0 }); lay(w); w.begin(); w.runTo(6 * 3600);
        const behind = 70 * nx + 215, open = o.maxEta[behind];
        let dry = true; for (let j = 40; j < 100; j++) for (let i = 200; i < 206; i++) if (w.eta[j * nx + i] !== 0 || w.maxEta[j * nx + i] !== 0) dry = false;
        ok(dry && w.maxEta[behind] < 0.75 * open && w.maxEta[behind] > 0, `land is a wall and casts a shadow the wave bends into: behind a continent ${(w.maxEta[behind] / open * 100).toFixed(0)} % of the open-sea height, not zero`);
        ok(TS.joinedDepth(1, 800, 3000) === 800 && TS.joinedDepth(6, 800, 3000) === 3000 && Math.abs(TS.joinedDepth((TS.JOIN.localDeg + TS.JOIN.farDeg) / 2, 800, 3000) - 1900) < 1e-9 && TS.JOIN.verified === false, 'the local sea and the PaleoDEM are joined smoothly between 2.5° and 5° (a choice, flagged)');
        for (const m of [0.3, 7, 150, 1500]) if (Math.abs(TS.heightOf(TS.codeHeight(m)) / m - 1) > 0.03) ok(false, `height code round trip at ${m} m`);
        ok(TS.codeHeight(0) === 0 && TS.heightOf(0) === 0 && TS.waveShow(TS.WAVE_SHOW.loM) === 0 && TS.waveShow(1e9) === 1, 'heights are stored to 3 % on a log scale; the display stretch is the kernel\'s');
    }
    // the wave on the stage's own sea
    {
        const loc = SMt.localTsunami(), ne = 45 * Math.PI / 180, sw = 225 * Math.PI / 180;
        const before = SMt.tsunamiSurfaceKm(TS.SOURCE.timeS - 0.5, 220, ne), after = SMt.tsunamiSurfaceKm(TS.SOURCE.timeS + 0.5, 220, ne);
        ok(Math.abs(before / after - 1) < 0.02 && Math.abs(after / 1.5 - 1) < 0.02, `the sketch meets the computed wave at the hand-off (${(before * 1000).toFixed(0)} m → ${(after * 1000).toFixed(0)} m at 220 km)`);
        const a = SMt.tsunamiCrest(1800, ne), b = SMt.tsunamiCrest(1800, sw);
        ok(a.computed && a.km > b.km + 5 && a.heightKm > b.heightKm, `it stops being round: at 30 min the crest is ${a.km.toFixed(0)} km out and ${(a.heightKm * 1000).toFixed(0)} m high over the deep north-east, ${b.km.toFixed(0)} km and ${(b.heightKm * 1000).toFixed(0)} m over the shallow south-west`);
        ok(Math.abs(SMt.tsunamiSurfaceKm(1800, a.km, ne) / a.heightKm - 1) < 0.1 && SMt.tsunamiSurfaceKm(1800, a.km + 60, ne) === 0 || Math.abs(SMt.tsunamiSurfaceKm(1800, a.km + 60, ne)) < 1e-3, 'the surface the stage draws is the run\'s own: its crest where the record says, still water ahead of it');
        ok(SMt.tsunamiCrest(-1) === null && SMt.tsunamiSurfaceKm(-1, 200) === 0 && !SMt.tsunamiActive(0) && SMt.tsunamiActive(900) && !SMt.tsunamiActive(SMt.LOCAL_WAVE.untilS + 1) && loc.runs.length === SMt.LOCAL_WAVE.azimuths, 'no wave before impact; the local runs end when the wave has left the scene');
    }
    // the baked planet-wide run
    {
        const json = JSON.parse(fst.readFileSync(new URL('../data/chicxulub/tsunami-66.json', import.meta.url), 'utf8')), run = TS.decodeRun(json), sum = run.summary;
        const dem = JSON.parse(zl.gunzipSync(fst.readFileSync(new URL('../data/chicxulub/paleodem-66.json.gz', import.meta.url))));
        const PRt = await import('../js/paleo/rotations.js'), PSt = await import('../js/chicxulub/paleo-sites.js'), PMt = await import('../js/chicxulub/paleo-map.js');
        const today = PSt.PALEO_SITES.chicxulub.today, c = PRt.createModel(dem.rotations).reconstruct(today.latDeg, today.lonDeg, dem.meta.craterPlate, 66);
        ok(Math.abs(c.lat - run.meta.crater66.latDeg) < 1e-3 && Math.abs(c.lon - run.meta.crater66.lonDeg) < 1e-3 && dem.meta.licence === 'CC BY 4.0' && /Scotese/.test(run.meta.credit), `the crater is placed in the PaleoDEM's own frame by the plate kernel (${c.lat.toFixed(2)}° N, ${(-c.lon).toFixed(2)}° W) and the file carries the credit`);
        ok(Math.abs(run.meta.bearingShiftDeg - PSt.PALEO_BEARING_SHIFT_DEG) < 2, `two plate models agree on how far the block has turned: ${run.meta.bearingShiftDeg.toFixed(2)}° (PALEOMAP) against ${PSt.PALEO_BEARING_SHIFT_DEG.toFixed(2)}° (Müller 2019)`);
        const at = (d, b) => TS.cellAt(run, ...TS.destination(c.lat, c.lon, d, b));
        const cc = at(0.3, 45);
        ok(run.depthM[cc] > 0 && run.arriveS[cc] <= TS.SOURCE.timeS && run.maxM[cc] > 1000, 'beside the crater the grid is sea, and its record includes the first half hour (the sketch and the 120 lines)');
        // arrival times grow with distance, never faster than the deepest water allows
        let n = 0, bad = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0; const cMax = Math.sqrt(g * 7000);
        for (let q = 0; q < run.nx * run.ny; q++) {
            if (!(run.depthM[q] > 0) || run.arriveS[q] === Infinity) continue;
            const lat = run.latS + (Math.floor(q / run.nx) + 0.5) * run.stepDeg, lon = run.lon0 + (q % run.nx + 0.5) * run.stepDeg, d = PMt.azimuthal(lat, lon, c.lat, c.lon)[0] * TS.DEG_M;
            if (d < 1000e3) continue;
            n++; if (run.arriveS[q] < TS.SOURCE.timeS + (d - 300e3) / cMax - 120) bad++;
            sx += d; sy += run.arriveS[q]; sxx += d * d; syy += run.arriveS[q] ** 2; sxy += d * run.arriveS[q];
        }
        const r = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy)), speed = (n * sxx - sx * sx) / (n * sxy - sx * sy);
        ok(bad === 0 && r > 0.8 && speed > 120 && speed < 260, `over ${n} sea cells nothing arrives faster than the deepest water allows; arrival grows with distance (r ${r.toFixed(2)}) at ${speed.toFixed(0)} m/s overall`);
        ok(run.decay[1].mid > 5 * run.decay.at(-1).mid && sum.energy30J < sum.energy10J && sum.energyEndJ < sum.energy30J && Math.abs(sum.energy30J / sum.energy30LinesJ - 1) < 0.15, `it shrinks with distance (${run.decay[1].mid} m at ${run.decay[1].km} km → ${run.decay.at(-1).mid} m at ${run.decay.at(-1).km} km) and loses energy; laying the 120 lines on the grid kept ${(sum.energy30J / sum.energy30LinesJ * 100).toFixed(0)} % of it`);
        ok(sum.clamped === 0 && sum.seaReachedPct > 90 && sum.antipodeM > 0, `${sum.seaReachedPct} % of the sea rose a metre or more, the far side of the planet included (${sum.antipodeM} m)`);
        // against the published run (read in search results): reported, not fitted
        const P = (await import('../js/chicxulub/observations.js')).TSUNAMI;
        ok(sum.oneHour.hiM > P.gulfOneHourM.lo && sum.oneHour.loM < 10 * P.gulfOneHourM.hi, `HELD OUT: the Gulf crest after an hour is ${sum.oneHour.loM}–${sum.oneHour.hiM} m (published: more than ${P.gulfOneHourM.lo} or ${P.gulfOneHourM.hi} m)`);
        ok(sum.farCoastM.hi > P.farCoastsM.lo && sum.farCoastFlowMs.hi > P.coastFlowMs.lo, `HELD OUT: far coasts ${sum.farCoastM.lo}–${sum.farCoastM.hi} m, ${sum.farCoastOver10} % over 10 m, flow to ${sum.farCoastFlowMs.hi} m/s (published: more than 10 m and 1 m/s on most North Atlantic and South Pacific coasts)`);
        ok(sum.energy10J / TS.TSUNAMI_2004_J.value > 5 * P.energyVs2004.value && TS.TSUNAMI_2004_J.verified === false, `RECORDED, not tuned: the hand-off ring holds ${Math.round(sum.energy10J / TS.TSUNAMI_2004_J.value / 1000)},000× the 2004 tsunami (our recalled 4.2e15 J); the published figure is up to ${P.energyVs2004.value.toLocaleString('en-US')}×`);
        const stSrc = fst.readFileSync(new URL('../js/chicxulub/stage.js', import.meta.url), 'utf8'), pgSrc = fst.readFileSync(new URL('../js/chicxulub-page.js', import.meta.url), 'utf8');
        ok(!/tsunami\.js/.test(stSrc) && /createWave\(/.test(stSrc) && /TSU\.run\.summary/.test(pgSrc) && !/createOcean|createSWE/.test(pgSrc), 'the stage draws the kernel\'s surface and the page prints the baked run\'s own numbers (neither solves anything)');
        console.log(`MEASURE tsunami_gulf_1h_m ${sum.oneHour.hiM}`);
        console.log(`MEASURE tsunami_far_coast_median_m ${sum.farCoastM.mid}`);
    }
}

// ── 26 WHERE THE SEA, THE HOT ROCK AND THE AIR MEET (sea-air.js) ────────────
section('26. the sea on the melt, the steam, the sea under the glowing sky, the sky under the dust (sea-air.js)');
{
    const SA = await import('../js/chicxulub/sea-air.js'), GLs = await import('../js/chicxulub/glow.js'), fss = await import('node:fs');
    const tls = SM.timeline(M.forward({ diameterKm: 17, speedKms: 18, angleDeg: 50 }));
    // 1 the cooling half-space: the closed form against a finite-difference column, and its own identities
    for (const t of [600, 3600, 27000]) {
        const a = SA.quenchHeatJm2(t), b = SA.quenchHeatNumeric(t);
        ok(rel(b, a) < 2e-3, `heat through the crust in ${t} s: closed form ${(a / 1e6).toFixed(1)} MJ/m² against a finite-difference column ${(b / 1e6).toFixed(1)} (${(100 * rel(b, a)).toFixed(2)} %)`);
    }
    {
        const t = 5000, h = 1e-3 * t, dJ = (SA.quenchHeatJm2(t + h) - SA.quenchHeatJm2(t - h)) / (2 * h);
        ok(rel(dJ, SA.quenchFluxWm2(t)) < 1e-6 && rel(SA.quenchFluxWm2(4 * t), SA.quenchFluxWm2(t) / 2) < 1e-12 && SA.quenchFluxWm2(0) === 0, 'the flux is the heat\'s own time derivative and halves when the time quadruples');
        // control: a column that is not held at the boiling point at its top (insulated) gives up no heat — the surface condition is what the law is
        ok(rel(SA.quenchHeatJm2(t, { dT: 2 * (SA.QUENCH.meltK - SA.WATER.boilK) }), 2 * SA.quenchHeatJm2(t)) < 1e-12 && Math.abs(SA.KAPPA / (SA.QUENCH.conductivity / (SA.QUENCH.density * SA.QUENCH.heatCapacity)) - 1) < 1e-12, 'linear in the temperature step; the diffusivity is derived from k, ρ, c (never typed)');
    }
    // 2 a film boils, a pool warms
    const st = SA.steamHistory(tls), sea = SM.seaTimeline(tls);
    ok(st.ok && st.filmBoiledM > 0.02 && st.filmBoiledM < 1 && st.poolWarmingK < 0.5 && rel(st.filmBoiledM * SA.WATER.density * SA.STEAM_J_KG, st.perM2J) < 1e-12,
        `each m² of floor gives up ${(st.perM2J / 1e6).toFixed(0)} MJ while the basin fills: enough to boil ${(st.filmBoiledM * 100).toFixed(0)} cm of sea, or to warm a kilometre of it by ${st.poolWarmingK.toFixed(2)} K`);
    ok(st.startS === sea.inflowS && st.endS <= sea.fullS + 1 && st.at(st.startS - 1).powerW === 0 && st.at(sea.fullS + 60).powerW < 0.01 * st.peak.powerW && st.meltShare > 0.1 && st.meltShare < 0.6,
        `steam starts when the sea comes over the rim (${Math.round(st.startS)} s) and is over once the pool covers the floor (${(st.endS / 3600).toFixed(1)} h); melt lines ${(100 * st.meltShare).toFixed(0)} % of the basin (inside the peak ring)`);
    {
        // the total is the time integral of the power (an independent, finer quadrature)
        let J = 0, n = 20000, p0 = 0, t0 = st.startS;
        for (let i = 1; i <= n; i++) { const t = st.startS + (st.endS - st.startS) * (i / n) ** 3, p = st.at(t).powerW; J += 0.5 * (p + p0) * (t - t0); p0 = p; t0 = t; }
        ok(rel(J, st.totalJ) < 0.01 && rel(st.totalSteamKg * SA.STEAM_J_KG, st.totalJ) < 1e-12, `in all ${(st.totalSteamKg / 1e12).toFixed(2)} km³ of sea water boils (${(st.totalJ / 1e18).toFixed(2)} × 10¹⁸ J; a finer quadrature agrees to ${(100 * rel(J, st.totalJ)).toFixed(2)} %)`);
        // what it is beside: a sliver of the water that came back, and of the impact's energy
        ok(st.totalSteamKg / 1e12 < 0.01 * sea.volumeKm3 && st.totalJ < 1e-4 * tls.energyJ, `that is ${(100 * st.totalSteamKg / 1e12 / sea.volumeKm3).toFixed(3)} % of the ${Math.round(sea.volumeKm3).toLocaleString('en-US')} km³ that refills the basin: the sea wins`);
    }
    // 3 the plume law: its own scaling, and an independent recalled law
    {
        const a = SA.plumeTop(1e10), b = SA.plumeTop(1.6e11);
        ok(rel(b.rawM / a.rawM, 2) < 1e-9 && !a.capped, 'plume height goes as the fourth root of the power (16× the power, twice the height)');
        const w = (P) => SA.PLUME_RISE.wilsonCoeff * P ** 0.25;
        ok(rel(a.topM, w(1e10)) < 0.3 && rel(SA.plumeTop(1e12).topM, w(1e12)) < 0.3 && SA.PLUME_RISE.verified === false, `it agrees with the volcanic-column fit to ${(100 * rel(a.topM, w(1e10))).toFixed(0)} % (${(a.topM / 1000).toFixed(1)} against ${(w(1e10) / 1000).toFixed(1)} km at 10 GW) — two recalled laws, neither checked`);
        ok(st.peak.capped && st.peak.topM === SA.PLUME_RISE.capM && SA.plumeTop(st.peak.powerW).rawM > SA.PLUME_RISE.capM && SA.plumeTop(0).topM === 0, `at its strongest (${(st.peak.powerW / 1e12).toFixed(0)} × 10¹² W, ${(st.peak.steamKgS / 1e6).toFixed(0)} kt of steam a second) the law gives ${(SA.plumeTop(st.peak.powerW).rawM / 1000).toFixed(0)} km: beyond its range, held at ${SA.PLUME_RISE.capM / 1000} km and flagged`);
        ok(SA.steamShow(SA.STEAM_SHOW.loW) === 0 && SA.steamShow(SA.STEAM_SHOW.hiW) === 1 && SA.steamShow(st.peak.powerW) > 0.5, 'the display stretch runs 0 → 1 over its stated range');
    }
    // 4 the sea under the glowing sky: the pulse's own energy, halved, into steam
    {
        const p = GLs.reentryPulse(2000), k = SA.seaSkinBoil(2000);
        ok(rel(k.jM2, SA.SKIN.downShare * p.jM2) < 1e-12 && rel(k.boiledMm / 1000 * SA.WATER.density * SA.STEAM_J_KG, k.jM2) < 1e-12 && k.boiledMm > 1 && k.boiledMm < 30 && SA.seaSkinBoil(10) === null,
            `2000 km out the glowing sky could boil off up to ${k.boiledMm.toFixed(1)} mm of the sea's surface (half the pulse, all of it absorbed: an upper bound)`);
        ok(SA.seaSkinBoil(5000).boiledMm > SA.seaSkinBoil(1000).boiledMm, 'more where the rock comes back faster');
    }
    // 5 the sky under the dust is the veil's own statement
    {
        const dm = AT.dustModel(), f = (t) => SM.frontsAt(t).debris.km;
        const before = SA.underVeil(dm, 60, f(60), 0), after = SA.underVeil(dm, 300, f(300), 0), sea5 = SA.underVeil(dm, 300, f(300), 420), sea10 = SA.underVeil(dm, 600, f(600), 420);
        const v = AT.veilState(dm, 600, f(600));
        ok(before.light === 1 && after.covered === 1 && sea5.light === 1 && sea10.covered === 1 && rel(sea10.tau, v.tau) < 1e-12 && sea10.light < 1e-100 && v.light < 1e-100,
            `clear until the debris front is overhead, then the veil's own optical depth (${Math.round(v.tau)}): at the crater by 5 min, 420 km out by 10 min`);
        ok(SM.shadeDim(1) === 1 && SM.shadeDim(0) === 0.45 && SM.skyShade(3600).dim === SM.shadeDim(SM.skyShade(3600).light), 'the display stretch is the planet\'s own (never below 0.45)');
        // control: a dust model with no dust leaves the sky alone
        ok(SA.underVeil({ tauAt: () => 0 }, 600, f(600), 0).light === 1, 'control: no dust, no darkening');
    }
    // 6 breaking
    ok(SM.tsunamiFoam(0.05, 1) === 0 && SM.tsunamiFoam(0.78, 1) === 1 && SM.tsunamiFoam(0.5, 1) > 0 && SM.tsunamiFoam(0.5, 1) < 1 && SM.tsunamiFoam(1, 0) === 0 && SM.BREAKING.verified === false, 'the sea is drawn white where the wave is taller than ~0.78 of the water under it (recalled limit, flagged)');
    {
        const sw = 225 * Math.PI / 180, ne = 45 * Math.PI / 180, t = 1500;
        const fm = (az, r) => SM.tsunamiFoam(SM.tsunamiSurfaceKm(t, r, az), SM.waterDepthKm(r, az));
        let sws = 0, nes = 0; for (let r = 150; r <= 440; r += 10) { if (fm(sw, r) > 0.5) sws++; if (fm(ne, r) > 0.5) nes++; }
        ok(sws >= 5 && nes <= 3, `at 25 min the wave is broken water over ${sws * 10} km of the shallow south-west shelf and ${nes * 10} km of the deep north-east`);
    }
    // 7 the renderers hold none of it
    {
        const stSrc = fss.readFileSync(new URL('../js/chicxulub/stage.js', import.meta.url), 'utf8'), airSrc = fss.readFileSync(new URL('../js/chicxulub/stage-air.js', import.meta.url), 'utf8');
        ok(/SA\.steamHistory\(tl\)\.at\(t\)/.test(stSrc) && /SA\.underVeil\(/.test(stSrc) && /WAVE\.field/.test(stSrc) && !/from '\.\/sea-air|quenchFlux|STEAM_J/.test(airSrc) && /esSky\(airP, wR/.test(airSrc),
            'the stage reads the steam, the sky under the dust and the breaking from the kernels; the sea\'s mirror reflects the sky model itself');
    }
    console.log(`MEASURE steam_total_km3 ${(st.totalSteamKg / 1e12).toFixed(3)}`);
    console.log(`MEASURE steam_peak_kt_s ${(st.peak.steamKgS / 1e6).toFixed(0)}`);
}

// ── 27 THE RAIN THE STEAM COMES BACK AS (sea-air.js plumeColumn, rainHistory) ──
section('27. rain-out: the plume equations, what the air can hold, the rain under the spreading cloud (sea-air.js)');
{
    const SA = await import('../js/chicxulub/sea-air.js'), fss = await import('node:fs');
    const tls = SM.timeline(M.forward({ diameterKm: 17, speedKms: 18, angleDeg: 50 }));
    // 1 the closed form in still air satisfies the plume equations it is the solution of
    {
        const F = 3e6, al = SA.RAIN.alpha, z = 2000, h = 1, a = SA.plumeUniform(F, z - h, al), b = SA.plumeUniform(F, z + h, al), c = SA.plumeUniform(F, z, al);
        ok(rel((b.Q - a.Q) / (2 * h), 2 * al * Math.sqrt(c.M)) < 1e-6 && rel((b.M - a.M) / (2 * h), F * c.Q / c.M) < 1e-6, 'the still-air plume (radius 6α/5·z, speed ∝ z^-⅓) satisfies dQ/dz = 2α√M and dM/dz = FQ/M');
    }
    // 2 the integrated column: scale-free, converged, and its top against the recalled law
    {
        const a = SA.plumeColumn(1e10), b = SA.plumeColumn(1e14), fine = SA.plumeColumn(1e12, { dz: SA.plumeColumn(1e12).scaleM / 1600 }), c = SA.plumeColumn(1e12);
        ok(rel(a.topCoeff, b.topCoeff) < 1e-3 && rel(a.nblCoeff, b.nblCoeff) < 1e-3, `the top and the spreading level scale as F^¼ N^-¾ at any power (coefficients ${a.topCoeff.toFixed(3)} and ${a.nblCoeff.toFixed(3)})`);
        ok(rel(fine.topM, c.topM) < 3e-3 && rel(fine.volumeFlux, c.volumeFlux) < 5e-3, `a step four times finer moves the top by ${(100 * rel(fine.topM, c.topM)).toFixed(2)} %`);
        ok(Math.abs(c.topCoeff / SA.PLUME_RISE.topCoeff - 1) < 0.2, `integrated top ${c.topCoeff.toFixed(2)} F^¼ N^-¾ for α = ${SA.RAIN.alpha}, against the recalled ${SA.PLUME_RISE.topCoeff} (within 20 %)`);
        const wide = SA.plumeColumn(1e12, { alpha: 4 * SA.RAIN.alpha });
        ok(rel(wide.topM / c.topM, 0.5) < 0.02, `a plume that mixes in air four times as fast tops out at half the height (${(wide.topM / c.topM).toFixed(3)}: the α^-½ of the equations) — the control`);
        ok(rel(a.riseS * SA.PLUME_RISE.N, b.riseS * SA.PLUME_RISE.N) < 1e-3 && a.riseS > 60 && a.riseS < 600, `the climb to the spreading level takes ${a.riseS.toFixed(0)} s at any power (${(a.riseS * SA.PLUME_RISE.N).toFixed(2)} / N)`);
        ok(c.nblM < c.topM && c.nblM > 0.6 * c.topM, 'the plume overshoots the level it spreads at');
    }
    // 3 water vapour
    ok(rel(SA.saturationPa(273.15), 611.2) < 1e-9 && rel(SA.saturationPa(373.15), 101325) < 0.04, `saturation pressure: 611 Pa at freezing, ${(SA.saturationPa(373.15) / 1000).toFixed(1)} kPa at boiling (one atmosphere within 4 %)`);
    ok(SA.saturationMix(0) > 0.008 && SA.saturationMix(0) < 0.013 && SA.saturationMix(12000) < SA.saturationMix(0) / 100, 'air at the sea surface holds about 1 % water; at 12 km under a hundredth of that');
    // 4 the rain
    const rn = SA.rainHistory(tls), stm = SA.steamHistory(tls);
    ok(rn.ok && rel(rn.steamKg, stm.totalSteamKg) < 0.02, `the rain's steam is the steam (${(rn.steamKg / 1e12).toFixed(3)} against ${(stm.totalSteamKg / 1e12).toFixed(3)} km³)`);
    ok(rn.rainKg <= (rn.steamKg + rn.entrainedKg) * (1 + 1e-9) && rn.rainKg > 0.9 * (rn.steamKg + rn.entrainedKg), `${(100 * rn.rainKg / (rn.steamKg + rn.entrainedKg)).toFixed(1)} % of the water that went up condenses; none is made`);
    ok(rn.entrainedKg > 0 && rn.entrainedKg < 0.2 * rn.steamKg, `the air mixed in adds ${(100 * rn.entrainedKg / rn.steamKg).toFixed(1)} % to the steam`);
    {
        // what lands, summed at the ground, is what condensed
        let kg = 0; const N = 4000;
        for (let i = 0; i < N; i++) { const t = rn.startS + (rn.endS - rn.startS) * (i + 0.5) / N; kg += rn.at(t).condensedKgS * (rn.endS - rn.startS) / N; }
        ok(rel(kg, rn.rainKg) < 0.03, `rain summed where it lands ${(kg / 1e12).toFixed(3)} km³ = what condensed ${(rn.rainKg / 1e12).toFixed(3)} km³`);
        let m3 = 0; const R = rn.endRadiusKm, K = 3000;
        for (let i = 0; i < K; i++) { const r = R * (i + 0.5) / K; m3 += rn.depthAt(r) * 2 * Math.PI * r * (R / K) * 1e6; }
        ok(rel(m3 * 1000, rn.rainKg) < 0.05, `the depth of rain summed over the footprint ${(m3 / 1e9).toFixed(3)} km³ is the same water`);
    }
    {
        let first = null; for (let t = stm.startS; t < rn.endS && first === null; t += 5) if (rn.at(t).rateMmH >= 0.1) first = t;
        ok(first - stm.startS > 60 && rn.endS > stm.endS && rn.peak.delayS > 300, `the first rain falls ${Math.round(first - stm.startS)} s after the first steam and the last ${Math.round((rn.endS - stm.endS) / 60)} min after the last: the climb and the fall`);
    }
    ok(rn.at(stm.startS - 1).rateMmH === 0 && rn.at(rn.endS + 1).rateMmH === 0 && rn.cloudAt(stm.startS - 1).on === false, 'no rain and no cloud before the sea returns; no rain after the last of it has fallen');
    ok(rn.endRadiusKm > 20 && rn.endRadiusKm < 400 && rn.depthAt(0) > rn.depthAt(0.5 * rn.endRadiusKm), `the cloud grows to ${rn.endRadiusKm.toFixed(0)} km; more rain falls under the column than half way out`);
    ok(SA.rainShow(0.5) === 0 && SA.rainShow(1e4) === 1 && SA.cloudShow({ on: true, ageS: 0 }) === 1 && SA.cloudShow({ on: true, ageS: 2 * SA.RAIN_SHOW.lingerS }) === 0 && SA.cloudShow({ on: false, ageS: 0 }) === 0, 'the display stretches of rain and cloud are bounded');
    ok(SA.RAIN.verified === false, 'the entrainment rate, the humidity and the spreading law say they are unchecked');
    {
        const stSrc = fss.readFileSync(new URL('../js/chicxulub/stage.js', import.meta.url), 'utf8'), airSrc = fss.readFileSync(new URL('../js/chicxulub/stage-air.js', import.meta.url), 'utf8');
        ok(/SA\.rainHistory\(tl\)/.test(stSrc) && /air\.setRain\(/.test(stSrc) && !/from '\.\/sea-air|plumeColumn|saturation/.test(airSrc), 'the stage reads the cloud and the rain from the kernel; the shader holds none of it');
    }
    console.log(`MEASURE rain_total_km3 ${(rn.rainKg / 1e12).toFixed(3)}`);
    console.log(`MEASURE rain_cloud_radius_km ${rn.endRadiusKm.toFixed(0)}`);
}

// ── 28 THE TSUNAMI ON LAND (run-up.js + the bake's `runup`) ─────────────────
section('28. run-up: the forced edge, two closed forms, and the baked lines (run-up.js)');
{
    const RU = await import('../js/chicxulub/run-up.js'), TS = await import('../js/chicxulub/tsunami.js'), fss = await import('node:fs');
    const g = TS.G;
    // 1 the forced edge lets what comes back out
    {
        const n = 800, ds = 100, sim = TS.stillSea(TS.createSWE({ ds, n, bed: new Float64Array(n).fill(-100), inner: 'forced', outer: 'wall' }));
        for (let i = 0; i < n; i++) { const e = Math.exp(-(((sim.s(i) - 40000) / 3000) ** 2)), d = sim.h[i], u = -2 * (Math.sqrt(g * (d + e)) - Math.sqrt(g * d)); sim.h[i] = d + e; sim.q[i] = (d + e) * u; }
        const e0 = sim.energy(); sim.runTo(1.6 * 40000 / Math.sqrt(g * 100));
        ok(sim.energy() / e0 < 1e-4, `a wave running out through the forced edge leaves (${(sim.energy() / e0).toExponential(1)} of its energy left)`);
        const wall = TS.stillSea(TS.createSWE({ ds, n, bed: new Float64Array(n).fill(-100), inner: 'wall', outer: 'wall' }));
        for (let i = 0; i < n; i++) { const e = Math.exp(-(((wall.s(i) - 40000) / 3000) ** 2)), d = wall.h[i], u = -2 * (Math.sqrt(g * (d + e)) - Math.sqrt(g * d)); wall.h[i] = d + e; wall.q[i] = (d + e) * u; }
        const w0 = wall.energy(); wall.runTo(1.6 * 40000 / Math.sqrt(g * 100));
        ok(wall.energy() / w0 > 0.9, 'against a wall there the same wave comes back whole — the control');
    }
    // 2 a wave sent in through it arrives as sent, and a wall doubles it
    {
        const n = 600, ds = 100, A = 0.5, T = 600, w = 2 * Math.PI / T, sim = TS.stillSea(TS.createSWE({ ds, n, bed: new Float64Array(n).fill(-100), inner: 'forced', outer: 'wall' }));
        sim.incident = (t) => A * Math.sin(w * t) * Math.min(1, t / T);
        let mid = 0, end = 0;
        for (let t = 5; t <= 6 * T; t += 5) { sim.runTo(t); if (t < 60000 / Math.sqrt(g * 100) + 0.9 * T) mid = Math.max(mid, sim.h[100] - 100); end = Math.max(end, sim.h[n - 1] - 100); }
        ok(rel(end, 2 * A) < 0.05, `a ${A} m wave sent in stands ${end.toFixed(3)} m at the far wall: doubled`);
        const f = RU.incidentFromWall([0, 100, 200], [2, 4, 0]);
        ok(f(0) === 1 && f(50) === 1.5 && f(100) === 2 && f(150) === 1 && f(999) === 0, 'the wave to send in is half the level recorded at a wall, between its samples');
    }
    // 3 Keller & Keller: a sine wave over a shelf meeting a plane beach
    for (const T of [600, 1200, 2400]) {
        const d = 50, L = 5000, A = 0.2, ds = 25, c = Math.sqrt(g * d), shelf = c * T, tan = d / L, law = RU.kellerRunUp(A, T, d, L);
        const n = Math.round((shelf + L + 2 * law / tan + 10 * ds) / ds), bed = new Float64Array(n);
        for (let i = 0; i < n; i++) { const x = (i + 0.5) * ds; bed[i] = x < shelf ? -d : -d + (x - shelf) * tan; }
        const r = RU.runUpLine({ bed, dsM: ds, untilS: 10 * T + 3 * (shelf + L) / c, everyS: T / 60, manning: 0, wetM: 0.002, incident: (t) => A * Math.sin(2 * Math.PI * t / T) * Math.min(1, t / T) });
        ok(rel(r.runupM, law) < 0.07, `a ${T / 60}-minute sine wave on a shelf and beach: the solver climbs ${r.runupM.toFixed(3)} m, Keller & Keller's linear theory ${law.toFixed(3)} m (${(100 * rel(r.runupM, law)).toFixed(1)} %)`);
    }
    ok(rel(RU.besselJ(0, 2.404825557695773), 0) < 1e-12 || Math.abs(RU.besselJ(0, 2.404825557695773)) < 1e-12, 'J₀ vanishes at its first zero');
    ok(Math.abs(RU.besselJ(1, 3.8317059702075125)) < 1e-12 && rel(RU.besselJ(0, 1), 0.7651976865579666) < 1e-12, 'J₁ vanishes at its first zero; J₀(1) = 0.76520');
    // 4 Synolakis: a solitary wave on a plane beach
    const syn = (Hd, cot) => {
        const d = 100, H = Hd * d, tan = 1 / cot, k = Math.sqrt(3 * H / (4 * d ** 3)), Lw = 2 / k * Math.acosh(Math.sqrt(20)), law = RU.synolakisRunUp(H, d, tan), ds = 10;
        const flat = 1.5 * Lw + 300, n = Math.round((flat + d * cot + 2.5 * law.runupM * cot + 200) / ds), bed = new Float64Array(n), x0 = flat - Lw / 2 - 50;
        for (let i = 0; i < n; i++) { const x = (i + 0.5) * ds; bed[i] = x < flat ? -d : -d + (x - flat) * tan; }
        const r = RU.runUpLine({ bed, dsM: ds, untilS: 3.5 * (flat + d * cot) / Math.sqrt(g * d), everyS: 1.5, manning: 0, inner: 'open', wetM: 0.002 * H,
            start: (sim) => { for (let i = 0; i < sim.n; i++) { const dd = sim.h[i]; if (!(dd > 0)) continue; const e = RU.solitary(sim.s(i), x0, H, d); sim.h[i] = dd + e; sim.q[i] = (dd + e) * 2 * (Math.sqrt(g * (dd + e)) - Math.sqrt(g * dd)); } } });
        return { sim: r.runupM, law: law.runupM, breaks: law.breaks, r };
    };
    {
        const a = syn(0.005, 19.85), b = syn(0.01, 19.85), gentle = syn(0.005, 19.85 * 2);
        ok(!a.breaks && rel(a.sim, a.law) < 0.08 && rel(b.sim, b.law) < 0.08, `a solitary wave on a 1:19.85 beach: H/d 0.005 climbs ${a.sim.toFixed(3)} m (Synolakis ${a.law.toFixed(3)}), H/d 0.01 ${b.sim.toFixed(3)} m (${b.law.toFixed(3)})`);
        ok(rel(gentle.sim / a.sim, Math.SQRT2) < 0.1, `on a beach half as steep it climbs ${(gentle.sim / a.sim).toFixed(2)} times as high (the law's √cot β: 1.41) — the control`);
        ok(RU.synolakisRunUp(4, 100, 1 / 19.85).breaks, 'the law says when its wave would break');
    }
    // 5 nothing comes of nothing; water is kept
    {
        const n = 200, bed = Float64Array.from({ length: n }, (_, i) => -20 + 0.4 * i);
        const still = RU.runUpLine({ bed, dsM: 100, untilS: 3600, incident: () => 0 });
        ok(still.runupM === 0 && still.inlandKm === 0 && still.arriveS === null, 'a still sea floods nothing');
        const closed = RU.runUpLine({ bed, dsM: 100, untilS: 1800, inner: 'wall', start: (sim) => { for (let i = 0; i < 20; i++) sim.h[i] += 5; } });
        ok(rel(closed.sim.volume(), closed.volume0) < 1e-9 && closed.runupM > 0, 'between walls a surge runs up the land and not a litre is lost');
        // a line that reaches another sea: only the first land counts, and it says so
        const isl = Float64Array.from({ length: 200 }, (_, i) => (i < 40 ? -30 : i < 60 ? 2 : -30));
        const over = RU.runUpLine({ bed: isl, dsM: 100, untilS: 3600, incident: (t) => 6 * Math.sin(2 * Math.PI * t / 900) });
        ok(over.clipped && over.inlandKm <= 2.0 + 1e-9 && over.landEnd === 60, `over a low island the flooding stops at the far shore (${over.inlandKm} km) and is marked a lower bound`);
    }
    // 6 the baked lines
    {
        const json = JSON.parse(fss.readFileSync(new URL('../data/chicxulub/tsunami-66.json', import.meta.url), 'utf8')), run = TS.decodeRun(json), ru = run.runup;
        ok(ru && ru.sites.length > 100 && RU.BANDS.reduce((a, b) => a + ru.bands[b.key].n, 0) === ru.sites.length, `${ru.sites.length} run-up lines are baked, every one in a band`);
        ok(ru.sites.every((s) => RU.bandOf(s.km) && s.runupM >= 0 && s.inlandKm >= 0 && (s.direct ? s.incidentM === null && s.km <= json.runup.settings.nearKm : s.incidentM > 0 && s.km > json.runup.settings.nearKm)), 'near coasts are run straight from the source, far ones from the recorded coast level');
        ok(ru.bands.near.runupM.mid > 5 * ru.bands.far.runupM.mid && ru.bands.near.inlandKm.mid > ru.bands.far.inlandKm.mid, `run-up ${ru.bands.near.runupM.mid} m near against ${ru.bands.far.runupM.mid} m far; ${ru.bands.near.inlandKm.mid} km inland against ${ru.bands.far.inlandKm.mid} km`);
        const wet = ru.sites.filter((s) => !s.direct && s.runupM > 0), amp = wet.map((s) => s.runupM / s.incidentM).sort((a, b) => a - b), med = amp[Math.floor(amp.length / 2)];
        ok(med > 1.5 && med < 3, `on the far coasts the water climbs to ${med.toFixed(2)} × the incident wave (a long wave at a shore: about 2)`);
        ok(ru.sites.filter((s) => s.arriveS !== null).every((s) => s.arriveS > TS.SOURCE.timeS) && ru.sites.filter((s) => s.direct).every((s) => s.d1 >= s.d0 && s.b1 === s.b0), 'no shore floods before the wave exists; a direct line floods outward along its own bearing');
        ok(json.runup.settings.manningN === RU.LAND.manningN && json.runup.settings.wetM === RU.LAND.wetM && RU.LAND.verified === false && RU.LAWS.verified === false, 'the bake used the kernel\'s land settings; they and the two laws say they are unchecked');
        const bakeSrc = fss.readFileSync(new URL('../scripts/build-chicxulub-tsunami.mjs', import.meta.url), 'utf8'), stSrc = fss.readFileSync(new URL('../js/chicxulub/stage.js', import.meta.url), 'utf8'), pgSrc = fss.readFileSync(new URL('../js/chicxulub-page.js', import.meta.url), 'utf8');
        ok(/RU\.runUpLine\(/.test(bakeSrc) && /RU\.incidentFromWall\(/.test(bakeSrc) && !/runUpLine|createSWE/.test(stSrc) && !/runUpLine\(|createSWE\(/.test(pgSrc), 'the bake runs the kernel; the stage and the page only draw what it baked');
        ok(SM.runupShow(1) === 0 && SM.runupShow(1e4) === 1, 'the run-up colour stretch is bounded');
        console.log(`MEASURE runup_near_m ${ru.bands.near.runupM.mid}`);
        console.log(`MEASURE runup_far_m ${ru.bands.far.runupM.mid}`);
        console.log(`MEASURE runup_far_amplification ${med.toFixed(2)}`);
    }
}

console.log(`\n${checks - failed}/${checks} checks passed`);
if (failed) process.exit(1);
