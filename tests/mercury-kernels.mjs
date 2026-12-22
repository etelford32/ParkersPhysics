#!/usr/bin/env node
/**
 * mercury-kernels.mjs — gate for js/mercury/* (mercury.html).
 *
 * Run: node tests/mercury-kernels.mjs
 *
 * The pins are IDENTITIES (Kepler, the image dipole doubling the nose field,
 * pressure balance, ∇·B = 0, flux conservation into the cusps, the Thompson
 * CDF, the reference-yield scaling) and EMERGENT behaviour with a negative
 * control where one exists (the hot poles at perihelion; the offset dipole's
 * N/S cusp asymmetry vs an unoffset control; a southward IMF opening more
 * flux than a northward one; the Swings maxima between perihelion and
 * aphelion; sputtered sodium escaping where desorbed sodium does not; the
 * tail emptying with radiation pressure switched off). Coefficients written
 * from memory carry `verified: false` in the kernels; nothing here pretends
 * to check them against their papers.
 *
 * The second pass adds the heat-flow ground (energy closes over the day, a
 * slab reproduces the analytic skin depth and lag, the field lookup equals a
 * directly computed column), the exact oblique MHD shock (all six fluxes
 * conserved, the gas-dynamic limit, Bernoulli), the loss cone (by quadrature
 * and by the Boris pusher — with the uncorrected parallel electric field as
 * the negative control), and single trajectories (energy integrals, gyro
 * radius, E×B drift, the adiabatic mirror point, the sector deciding which
 * way pick-up ions go).
 *
 * The third pass (mercury/fx.js — what the 3D view animates) adds: the 589 nm
 * photon rate is the same g that pushes the atom (one copy) and is zero in the
 * planet's shadow; the Swings dip darkens an atom at rest relative to the Sun;
 * the wind keeps speed 1 upstream, slows by the shock's own 1/r behind it and
 * never flows INTO the magnetopause; cusp ions on a traced line land in
 * exactly the loss-cone share B_top/B_ground (a pitch drawn uniform in α, not
 * sin²α, is the negative control) at the true gyroradius; splash atoms
 * conserve energy and escape only above the escape energy; a path bead runs
 * on the path's own clock.
 *
 * The fourth pass adds: a live pick-up ion IS pushIon's ion (same steps,
 * bit for bit, whatever the frame sizes); its first step in a pure field
 * conserves energy (Boris); the Monte Carlo's ionisation hook draws no random
 * number (a sim with a listener is bit-identical to one without) and fires
 * once per counted ionisation; reservoir sampling keeps newborn ions from
 * both populations in their true proportion (filling in atom order is the
 * negative control); the 10 µm camera is Planck's law (exact ratio at two
 * temperatures, Wien's limit, monotone tone).
 */

import assert from 'node:assert/strict';
import * as O from '../js/mercury/orbit.js';
import * as W from '../js/mercury/solar-wind.js';
import * as Mg from '../js/mercury/magnetosphere.js';
import * as S from '../js/mercury/sputtering.js';
import * as Na from '../js/mercury/sodium.js';
import * as M from '../js/mercury/model.js';
import * as Th from '../js/mercury/thermal.js';
import * as P from '../js/mercury/plasma.js';
import * as Tr from '../js/mercury/trajectories.js';
import * as Fx from '../js/mercury/fx.js';

let passed = 0;
const ok = (name) => { console.log(`  ✓ ${name}`); passed++; };
const close = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-300), `${msg}: ${a} vs ${b}`);
const T0 = Date.UTC(2026, 11, 14);

console.log('Orbit');
{
    for (const e of [0, 0.2056, 0.6]) for (let M0 = -7; M0 < 7; M0 += 0.37) {
        const E = O.solveKepler(M0, e);
        const m = ((M0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        assert.ok(Math.abs(E - e * Math.sin(E) - m) < 1e-12);
    }
    ok('Kepler solved to 1e-12 for e = 0 … 0.6');
    const s0 = O.stateAtTrueAnomaly(0), s180 = O.stateAtTrueAnomaly(180), s90 = O.stateAtTrueAnomaly(90);
    assert.ok(Math.abs(s0.vrKms) < 1e-12 && Math.abs(s180.vrKms) < 1e-12);
    close(s0.rAU, 0.38709831 * (1 - 0.20563175), 1e-12, 'perihelion');
    close(s90.vrKms, Math.sqrt(O.GM_SUN_KM3S2 / (0.38709831 * (1 - 0.20563175 ** 2) * O.AU_KM)) * 0.20563175, 1e-12, 'v_r max');
    ok('v_r = 0 at the apsides, √(μ/p)·e at ν = 90°');
    const peri = O.perihelia(T0, 4);
    const lons = peri.map(t => O.subsolarPoint(t).lonEastDeg);
    lons.forEach((l, k) => {
        const m = ((l % 180) + 180) % 180, d = Math.min(m, 180 - m);
        assert.ok(d < 1.5, `perihelion ${k}: subsolar ${l.toFixed(2)}° is not a hot pole`);
    });
    for (let k = 1; k < lons.length; k++) {
        const jump = Math.abs((((lons[k] - lons[k - 1]) % 360) + 360) % 360 - 180);
        assert.ok(jump < 2, 'consecutive perihelia alternate between the two hot poles');
    }
    ok(`hot poles: the Sun stands over 0° / 180° E at 9 perihelia (${lons.map(l => l.toFixed(1)).join(', ')})`);
    const ap = O.subsolarPoint(peri[4] + 0.5 * O.mercuryState(T0).periodDays * 86400000).lonEastDeg;
    assert.ok(Math.abs(ap - 90) < 3 || Math.abs(ap - 270) < 3, `aphelion subsolar ${ap}`);
    ok(`aphelion: the Sun over a "warm pole" at ${ap.toFixed(1)}° E`);
    const tp = O.surfaceTemperatureK(1, s0.rAU), ta = O.surfaceTemperatureK(1, s180.rAU);
    assert.ok(tp > 680 && tp < 720 && ta > 555 && ta < 595 && O.surfaceTemperatureK(-0.2, 0.4) === O.THERMAL.nightK);
    ok(`subsolar ${tp.toFixed(0)} K at perihelion, ${ta.toFixed(0)} K at aphelion (derived)`);
}

console.log('Solar wind');
{
    const w1 = W.windAt(1, W.PRESETS.slow), w = W.windAt(0.387, W.PRESETS.slow);
    close(w1.B, W.PRESETS.slow.B1, 1e-12, '|B| at 1 AU returns B1');
    close(w.n, w1.n / 0.387 ** 2, 1e-12, 'n ∝ r⁻²');
    close(Math.tan(w.spiralDeg * O.DEG), W.OMEGA_SUN_RAD_S * 0.387 * O.AU_KM / 400 * 400 / w.v, 1e-12, 'spiral');
    close(w.Br, w1.Br / 0.387 ** 2, 1e-12, 'B_r ∝ r⁻²');
    close(w.Bphi / w.Br, Math.tan(w.spiralDeg * O.DEG), 1e-12, 'B_φ / B_r = tan ψ');
    assert.ok(w.spiralDeg > 15 && w.spiralDeg < 30 && w1.spiralDeg > 40);
    ok(`spiral ${w.spiralDeg.toFixed(1)}° at Mercury vs ${w1.spiralDeg.toFixed(1)}° at 1 AU; n ∝ r⁻², B_r ∝ r⁻²`);
    const icme = W.windAt(1, W.PRESETS.icme);
    close(icme.Bz, W.PRESETS.icme.bz1, 1e-12, 'Bz at 1 AU');
    close(W.windAt(0.5, W.PRESETS.icme).Bz, 2 * icme.Bz, 1e-12, 'Bz ∝ r⁻¹');
    ok('out-of-plane B_z scales as r⁻¹');
}

console.log('Magnetosphere');
{
    const m = Mg.buildModel({ pdynNPa: 15, imf: { Bx: 0, By: 0, Bz: 0 } });
    const nose = [m.Rss, 0, m.offset];
    const total = m.field(nose), dip = m.dip(nose[0], 0, 0);
    close(total[2], 2 * dip[2], 1e-12, 'image doubles the nose field');
    assert.ok(Math.abs(total[0]) < 1e-9 * Math.abs(total[2]), 'B·n = 0 at the nose plane');
    ok('Chapman–Ferraro image: nose field exactly 2× the dipole, no normal component');
    for (const P of [5, 15, 60, 300]) close(Mg.magnetopausePressureNPa(Mg.standoffRM(P)), Mg.MAGNETOPAUSE.kappa * P, 1e-12, 'balance');
    ok('pressure balance: (2B₀/R³)²/2μ₀ = κρv² at the derived standoff');
    const mi = Mg.buildModel({ pdynNPa: 15, imf: { Bx: -10, By: 20, Bz: -8 }, kPen: 0.3 });
    let worst = 0;
    for (const p of [[1.2, 0.3, 0.5], [-2, 1, 0.7], [0.4, -1.3, -0.8], [1.6, 0.1, 1.1]]) {
        const h = 1e-5, d = (k) => { const a = [...p], b = [...p]; a[k] += h; b[k] -= h; return (mi.field(a)[k] - mi.field(b)[k]) / (2 * h); };
        const div = d(0) + d(1) + d(2), mag = Math.hypot(...mi.field(p));
        worst = Math.max(worst, Math.abs(div) / mag);
    }
    assert.ok(worst < 1e-5, `div B ${worst}`);
    ok(`∇·B = 0 to ${worst.toExponential(1)} (relative) with dipole + image + IMF`);

    const wind = W.windAt(0.387, W.PRESETS.slow);
    const req = (o) => ({ pdynNPa: wind.pdynNPa, imf: Mg.imfMSO(wind), ...o });
    const base = Mg.buildModel(req({}));
    const p = Mg.precipitationMap(base, wind);
    let sum = 0; const R2 = (O.R_MERCURY_KM * 1e5) ** 2;
    p.grid.cells.forEach((c, i) => { if (p.kind[i] === 'cusp') sum += p.flux[i] * c.areaRM2 * R2; });
    close(sum, p.totals.nCusp, 1e-12, 'cusp conservation');
    close(p.totals.nCusp, Mg.PRECIP.etaCusp * wind.n * wind.v * 1e5 * Math.PI * (base.Rss * O.R_MERCURY_KM * 1e5) ** 2, 1e-12, 'η n v πR²');
    ok(`Σ F·A over the cusp cells = η·n·v·πR_ss² exactly (${p.totals.nCusp.toExponential(2)} ions/s)`);
    assert.ok(p.cusp.N.mean > 55 && p.cusp.N.mean < 80, `north cusp ${p.cusp.N.mean}`);
    ok(`northern cusp emerges at ${p.cusp.N.mean.toFixed(0)}° N (MESSENGER saw ~56–84° N; recalled)`);

    const noImf = (offset) => {
        const mm = Mg.buildModel({ pdynNPa: wind.pdynNPa, imf: { Bx: 0, By: 0, Bz: 0 }, offset });
        const pp = Mg.precipitationMap(mm, wind, { grid: Mg.surfaceGrid(60, 48) });
        const open = (h) => pp.areaKm2[h].cusp + pp.areaKm2[h].lobe;
        return { N: open('N'), S: open('S') };
    };
    const off = noImf(Mg.DIPOLE.offsetRM), ctl = noImf(0);
    assert.ok(off.S > 1.5 * off.N, `offset: S ${off.S} vs N ${off.N}`);
    assert.ok(Math.abs(ctl.S - ctl.N) / (ctl.S + ctl.N) < 0.02, `control: S ${ctl.S} vs N ${ctl.N}`);
    ok(`offset dipole: southern open area ${(off.S / off.N).toFixed(2)}× the northern; control (no offset) symmetric`);

    const openTotal = (bz) => {
        const mm = Mg.buildModel({ pdynNPa: wind.pdynNPa, imf: { Bx: 0, By: 0, Bz: bz }, kPen: 0.3 });
        const pp = Mg.precipitationMap(mm, wind, { grid: Mg.surfaceGrid(60, 48) });
        return ['N', 'S'].reduce((s, h) => s + pp.areaKm2[h].cusp + pp.areaKm2[h].lobe, 0);
    };
    const south = openTotal(-25), north = openTotal(25);
    assert.ok(south > 1.05 * north, `south ${south} north ${north}`);
    ok(`southward IMF opens ${(south / north).toFixed(2)}× the flux a northward one does`);

    const cuspLat = (P) => Mg.precipitationMap(Mg.buildModel({ pdynNPa: P, imf: { Bx: 0, By: 0, Bz: 0 } }), wind, { grid: Mg.surfaceGrid(60, 48) }).cusp.N.mean;
    const lo = cuspLat(8), hi = cuspLat(60);
    assert.ok(hi < lo - 1, `cusp ${lo} → ${hi}`);
    ok(`higher pressure pushes the northern cusp equatorward (${lo.toFixed(1)}° → ${hi.toFixed(1)}°)`);

    const cme = W.windAt(0.307, W.PRESETS.icme);
    const pc = Mg.precipitationMap(Mg.buildModel({ pdynNPa: cme.pdynNPa, imf: Mg.imfMSO(cme) }), cme, { grid: Mg.surfaceGrid(60, 48) });
    assert.ok(pc.areaKm2.N.exposed + pc.areaKm2.S.exposed > 0 && p.areaKm2.N.exposed + p.areaKm2.S.exposed === 0);
    pc.grid.cells.forEach((c, i) => { if (pc.kind[i] === 'exposed') close(pc.flux[i], cme.n * cme.v * 1e5 * c.u[0], 1e-12, 'bare flux'); });
    ok(`a CME at perihelion (${cme.pdynNPa.toFixed(0)} nPa) pushes the magnetopause below the ground; bare flux = n·v·cos z`);
}

console.log('Sputtering');
{
    const xs = Object.values(S.TARGET.x).reduce((a, b) => a + b, 0);
    close(xs, 1, 1e-12, 'atom fractions');
    ok(`effective target Z₂ = ${S.TARGET.Z2.toFixed(2)}, M₂ = ${S.TARGET.M2.toFixed(2)}; Na ${(100 * S.TARGET.x.Na).toFixed(2)}% of atoms`);
    let best = 0, arg = 0;
    for (let e = 0.01; e < 10; e *= 1.01) { const v = S.reducedNuclearStopping(e); if (v > best) { best = v; arg = e; } }
    assert.ok(arg > 0.15 && arg < 0.5, `s_n peak at ε = ${arg}`);
    close(S.reducedNuclearStopping(30 * (1 - 1e-9)), Math.log(30) / 60, 0.05, 'low/high branches meet at ε = 30');
    ok(`ZBL nuclear stopping peaks at ε ≈ ${arg.toFixed(2)}; branches meet at ε = 30`);
    for (const ion of ['H', 'He']) {
        const Eth = S.thresholdEv(S.IONS[ion].M1) / 1000;
        assert.equal(S.sputterYield(ion, Eth * 0.999), 0);
        assert.ok(S.sputterYield(ion, Eth * 1.5) > 0);
        const ref = S.REFERENCE_YIELDS.find(r => r.ion === ion);
        close(S.yieldFor(ion, ref.energyKeV, 'reference'), (ref.yield[0] + ref.yield[1]) / 2, 1e-12, 'reference scaling');
    }
    ok('yield is 0 below threshold, positive above; reference mode lands on the reference midpoint exactly');
    assert.ok(S.sputterYield('H', 1) > S.REFERENCE_YIELDS[0].yield[1], 'Sigmund over-predicts light ions (recorded)');
    ok(`Sigmund theory gives ${S.sputterYield('H', 1).toFixed(3)} for 1 keV H⁺ — above the reference range, as recorded in the kernel`);
    const U = 2;
    for (const u of [0.01, 0.3, 0.77, 0.999]) close(S.thompsonCdf(S.thompsonSample(u, U), U), u, 1e-12, 'CDF∘sample');
    let num = 0; const Emax = 50, h = 1e-4; for (let E = h / 2; E < Emax; E += h) num += S.thompsonPdf(E, U) * h;
    close(num, S.thompsonCdf(Emax, U), 1e-6, '∫pdf = CDF');
    let esc = 0; const N = 200000, Ee = S.escapeEnergyEv(Na.NA_AMU);
    let seed = 12345; const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < N; i++) if (S.thompsonSample(r(), U) > Ee) esc++;
    close(esc / N, S.thompsonEscapeFraction(Na.NA_AMU, U), 0.01, 'escape fraction by sampling');
    ok(`Thompson: exact inverse CDF, ∫pdf = CDF, sampled escape share ${(esc / N).toFixed(3)} = closed form ${S.thompsonEscapeFraction(Na.NA_AMU, U).toFixed(3)}`);
    close(S.erosionAngstromPerYear(S.SOURCES.regolithAtomsCm3 / 3.15576e7 * 1e-8), 1, 1e-12, 'erosion units');
    ok('erosion units: the flux that removes 1 Å of solid a year reads 1 Å/yr');
}

console.log('Sodium');
{
    const c = Na.radiationAccel(1, 0, { profile: false });
    let closed = 0;
    for (const L of Na.D_LINES) closed += Na.gFactorContinuum(L, 1) * 6.62607015e-34 / (Na.NA_KG * L.lambdaNm * 1e-9);
    close(c.accel, closed, 1e-12, 'continuum');
    close(Na.radiationAccel(0.5, 0, { profile: false }).accel, 4 * c.accel, 1e-12, 'r⁻²');
    for (const v of [3, 7, 12]) close(Na.radiationAccel(0.35, v).accel, Na.radiationAccel(0.35, -v).accel, 1e-12, 'even');
    assert.ok(Na.radiationAccel(0.35, 0).accel < Na.radiationAccel(0.35, 5).accel);
    ok(`continuum push ${c.accel.toFixed(3)} m/s² at 1 AU; ∝ r⁻²; even in v_r; minimum at v_r = 0 (line core)`);
    const curve = []; for (let nu = 0; nu < 360; nu += 2) { const s = O.stateAtTrueAnomaly(nu); curve.push([nu, Na.radiationAccel(s.rAU, s.vrKms).accel]); }
    const maxIn = (a, b) => curve.filter(([n]) => n >= a && n <= b).reduce((m, p) => p[1] > m[1] ? p : m, [0, -1]);
    const m1 = maxIn(0, 180), m2 = maxIn(180, 360);
    assert.ok(m1[0] > 20 && m1[0] < 140 && m2[0] > 220 && m2[0] < 340, `maxima at ${m1[0]}, ${m2[0]}`);
    assert.ok(curve[0][1] < 0.4 * m1[1] && curve[90][1] < 0.4 * m1[1], 'apsides are minima');
    ok(`Swings effect: maxima at ν = ${m1[0]}° and ${m2[0]}° (${m1[1].toFixed(2)} m/s²), minima at the apsides`);

    const cells = []; for (let i = 0; i < 40; i++) { const la = (62 + (i % 15)) * O.DEG, lo = (i * 9 - 180) * O.DEG * 0.2; cells.push({ u: [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)], rate: 1e20 }); }
    const mk = (o) => Na.createSodiumSim({ count: 400, seed: 3, rAU: 0.36, vrKms: 9, sputterCells: cells, psdRate: 1e24, ...o });
    const a = mk({}), b = mk({});
    a.advance(7200); b.advance(7200);
    assert.deepEqual(Array.from(a.pos), Array.from(b.pos));
    ok('seeded: two runs with one seed agree bit for bit');
    a.advance(6 * 3600);
    const st = a.stats();
    assert.ok(st.sputtered.escapeShare > 0.25 && st.desorbed.escapeShare < 0.01, JSON.stringify(st));
    ok(`sputtered Na escapes (${(100 * st.sputtered.escapeShare).toFixed(0)}%); desorbed Na does not (${(100 * st.desorbed.escapeShare).toFixed(1)}%)`);
    const nr = mk({ radiation: false }); nr.advance(8 * 3600);
    const tailOn = st.tailCount[0], tailOff = nr.stats().tailCount[0];
    assert.ok(tailOn > 1.5 * tailOff, `tail ${tailOn} vs ${tailOff}`);
    ok(`the anti-sunward tail is the radiation pressure: ${tailOn} atoms beyond 3 R_M behind vs ${tailOff} with it off`);
}

console.log('Assembly');
{
    const s = M.defaultSettings();
    const o = M.orbitFor({ ...s, orbit: { mode: 'nu', nuDeg: 70 } }, T0);
    const map = M.computeMap(M.mapRequest(s, o), { lines: false });
    const as = M.assemble(s, o, map);
    const g = Mg.surfaceGrid(map.nLat, map.nLon), R2 = (O.R_MERCURY_KM * 1e5) ** 2;
    let na = 0; g.cells.forEach((c, i) => { na += map.flux[i] * as.sputter.naPerProton * c.areaRM2 * R2; });
    close(as.rates.naSputter, na, 1e-10, 'Na sputter total');
    const sh = (as.rates.naSputter + as.rates.psd + as.rates.miv);
    close(as.rates.sputterShare, as.rates.naSputter / sh, 1e-12, 'share');
    assert.ok(as.rates.psdCeiling > 50 * as.rates.psd, 'PSD is supply-limited well below its photon ceiling');
    ok(`budget: sputtering ${(100 * as.rates.sputterShare).toFixed(1)}% of ${sh.toExponential(2)} Na/s; PSD photon ceiling ${(as.rates.psdCeiling / as.rates.psd).toFixed(0)}× the adopted rate`);
}


console.log('Ground temperature (heat flow)');
{
    // Steady flux: εσT⁴ = F + Q, with the geothermal gradient Q/k underneath
    const col = Th.makeColumn(), T = new Float64Array(col.n).fill(300);
    let e = 0; for (let i = 0; i < 4000; i++) e = Th.stepColumn(col, T, 86400 * 5, 2000);
    close(e, 2000 + Th.REGOLITH.Q, 1e-6, 'steady radiation');
    ok(`steady sunlight: the column radiates exactly F + Q (${e.toFixed(3)} W/m²)`);
    // Slab with constant properties, surface held to a sinusoid: amplitude e^(−z/δ), lag z/δ
    const props = { rho: 1500, k: 0.01, c: 700, constant: true };
    const sl = Th.makeColumn({ props }), Ts = new Float64Array(sl.n).fill(300);
    const Pd = 86400, steps = 2000, dt = Pd / steps, kap = props.k / (props.rho * props.c);
    const delta = Math.sqrt(2 * kap / (2 * Math.PI / Pd));
    const rec = [];
    for (let c = 0; c < 14; c++) for (let s0 = 0; s0 < steps; s0++) {
        Th.stepColumn(sl, Ts, dt, 0, { fixedTop: 300 + 50 * Math.sin(2 * Math.PI * (s0 + 1) / steps), Q: 0 });
        if (c === 13) rec.push(Float64Array.from(Ts));
    }
    for (const i of [4, 6, 9]) {      // to ~2.5 δ; this slab’s δ is 16 mm, the real day’s is ~120 mm
        const z = sl.z[i];
        let sn = 0, cs = 0; rec.forEach((p, s0) => { const ph = 2 * Math.PI * (s0 + 1) / steps; sn += (p[i] - 300) * Math.sin(ph); cs += (p[i] - 300) * Math.cos(ph); });
        const amp = 2 * Math.hypot(sn, cs) / steps, lag = -Math.atan2(cs, sn);
        close(amp / 50, Math.exp(-z / delta), 0.03, `amplitude at z = ${z}`);
        assert.ok(Math.abs(lag - z / delta) < 0.05, `lag at ${z}: ${lag} vs ${z / delta}`);
    }
    ok(`a slab under a sinusoidal surface reproduces e^(−z/δ) and the lag z/δ (δ = ${(delta * 1000).toFixed(1)} mm)`);
    // Energy closes over the solar day; noon is near equilibrium; the spin-up is converged
    const hot = Th.runColumn(0, 0, { steps: 720 });
    assert.ok(Math.abs(hot.imbalance) < 2e-4, `imbalance ${hot.imbalance}`);
    let tMax = 0; for (const v of hot.Ts) tMax = Math.max(tMax, v);
    const eq = O.surfaceTemperatureK(1, 0.38709831 * (1 - 0.20563175));
    close(tMax, eq, 0.01, 'noon vs equilibrium');
    const long = Th.runColumn(0, 0, { steps: 720, spinCycles: 0, maxCycles: 80, tol: 1e-9 });
    assert.ok(Math.abs(long.T[long.T.length - 1] - hot.T[hot.T.length - 1]) < 1, `deep ${long.T.at(-1)} vs ${hot.T.at(-1)}`);
    ok(`the hot-pole column: energy closes to ${Math.abs(hot.imbalance).toExponential(1)}, noon ${tMax.toFixed(1)} K vs equilibrium ${eq.toFixed(1)} K, deep ${hot.T.at(-1).toFixed(1)} K within 1 K of an 80-day spin-up`);
    // Time-step convergence through a terminator
    const sun = Th.sunAtMeanAnomaly(1.0), lonDusk = (sun.lonSS + 90) % 360;
    const a = Th.runColumn(0, lonDusk, { steps: 720 }), b = Th.runColumn(0, lonDusk, { steps: 5760 });
    let worst = 0; for (let k = 0; k < 720; k++) worst = Math.max(worst, Math.abs(a.Ts[k] - b.Ts[k * 8]));
    assert.ok(worst < 3, `dt convergence ${worst}`);
    ok(`the field's 720 steps a day agree with 5760 to ${worst.toFixed(2)} K through sunset and sunrise`);
    // Field lookup: interpolation between columns equals a directly computed column
    const f = Th.computeThermalField();
    assert.ok(f.worstImbalance < 2e-4, 'every field column closes');
    let fe = 0;
    for (const [la, lo, ph] of [[20, 37, 0.02], [20, 37, 0.3], [50, 123, 0.61], [0, 211, 0.77], [70, 300, 0.1], [35, 262, 0.52]]) {
        const c = Th.runColumn(la, lo, { steps: 720 }), sv = Math.round(ph * 720) % 720;
        fe = Math.max(fe, Math.abs(c.Ts[sv] - Th.fieldTemperature(f, la, lo, sv / 720)));
    }
    assert.ok(fe < 1.5, `field vs column ${fe}`);
    let kink = 0;
    for (let lon = 0; lon < 360; lon += 11) {
        const d = Th.dayAtPlace(f, 20, lon, { samples: 720 });
        for (let k = 1; k < 719; k++) if (Math.abs(d[k].h) < 80) kink = Math.max(kink, Math.abs(d[k].T - 0.5 * (d[k - 1].T + d[k + 1].T)));
    }
    assert.ok(kink < 1, `daytime kink ${kink}`);
    ok(`the field read between columns along the Sun's path equals a direct column to ${fe.toFixed(2)} K; no daytime kink above ${kink.toFixed(2)} K`);
    // Thermal inertia: dusk is warmer than dawn at the same Sun angle (no-storage control: equal)
    for (const M0 of [0.3, 1.5, 3.0, 4.6]) {
        const s0 = Th.sunAtMeanAnomaly(M0), ph = Th.phaseFromMeanAnomaly(M0);
        const dusk = Th.fieldTemperature(f, 0, s0.lonSS + 95, ph), dawn = Th.fieldTemperature(f, 0, s0.lonSS - 95, ph);
        assert.ok(dusk > dawn + 5, `M ${M0}: dusk ${dusk} dawn ${dawn}`);
    }
    assert.equal(O.surfaceTemperatureK(Math.cos(95 * O.DEG), 0.4), O.surfaceTemperatureK(Math.cos(-95 * O.DEG), 0.4));
    ok('dusk is warmer than dawn 5° past the terminator at four orbit points (the no-storage model makes them equal)');
}

console.log('The Sun in Mercury\'s sky');
{
    const nb = Th.retrogradeBoundaryDeg();
    assert.ok(Math.abs(Th.subsolarRateDegPerDay(nb)) < 1e-12, 'rate zero at the boundary');
    assert.ok(Th.subsolarRateDegPerDay(0) > 0 && Th.subsolarRateDegPerDay(nb + 5) < 0 && Th.subsolarRateDegPerDay(180) < 0);
    ok(`the Sun reverses for |ν| < ${nb.toFixed(2)}° (closed form; zero rate there to 1e-12)`);
    const near = (lon) => Th.sunrisesAt(lon, { steps: 20000 }).filter(e => e.kind === 'rise' && Math.abs(e.days - Th.ORBIT_MEAN.periodDays) < 12).length;
    assert.equal(near(90), 2); assert.equal(near(0), 0);
    ok('a double sunrise at 90° E around perihelion; none at the hot pole');
    const a = 0.015;
    close(Th.discInsolation(a, a), Math.sin(a), 1e-12, 'disc top'); assert.equal(Th.discInsolation(-a, a), 0);
    let I = 0; const n = 20000, X = 2 * a;
    for (let k = 0; k < n; k++) { const e = -a + (X + a) * (k + 0.5) / n; I += Th.discInsolation(e, a) * (X + a) / n; }
    close(I, X * X / 2 + a * a / 8, 2e-3, 'disc integral');
    ok('a finite solar disc: continuous at the horizon, its integral is the point Sun’s plus a²/8 (the disc’s second moment)');
}

console.log('Plasma');
{
    const w = W.windAt(0.35, W.PRESETS.slow), up = P.upstreamState(w);
    for (const th of [0, 20, 45, 70, 89]) {
        const j = P.shockJump(up, th);
        assert.ok(j.shock && j.residual < 1e-9 && j.entropyRatio > 1 && j.r < 4, `θ ${th}: ${JSON.stringify({ r: j.r, res: j.residual })}`);
    }
    ok('oblique MHD shock: all six fluxes conserved to 1e-9 at θ_Bn = 0…89°, entropy rises, r < 4');
    const cold = P.shockJump({ ...up, B: 1e-15 }, 0);
    const cs = Math.sqrt(P.GAMMA * up.p / up.rho);
    close(cold.r, P.gasDynamicCompression(up.u / cs), 1e-9, 'gas-dynamic limit');
    const h = (s) => P.GAMMA / (P.GAMMA - 1) * s.p / s.rho;
    close(h(cold.down) + 0.5 * cold.down.u ** 2, h(cold.up) + 0.5 * cold.up.u ** 2, 1e-9, 'total enthalpy');
    close(P.stagnation(cold.down).h0, h(cold.up) + 0.5 * up.u ** 2, 1e-9, 'stagnation enthalpy');
    ok(`field-parallel limit is the gas-dynamic jump (r = ${cold.r.toFixed(4)}); total enthalpy carries through the shock to the stagnation point`);
    const chain = P.noseChain(w);
    assert.ok(chain.thetaBn < 45 && chain.jump.regime === 'quasi-parallel', `θ_Bn ${chain.thetaBn}`);
    ok(`at Mercury's nose the shock is quasi-parallel (θ_Bn = ${chain.thetaBn.toFixed(1)}°): the Parker spiral is only ~20° from radial`);
    close(P.fluxMaxwellAverage(E => E, 0.3), 2 * 0.3, 1e-4, '⟨E⟩'); close(P.fluxMaxwellAverage(E => E * E, 0.3), 6 * 0.09, 1e-4, '⟨E²⟩');
    ok('flux-weighted Maxwellian averages: ⟨E⟩ = 2kT, ⟨E²⟩ = 6(kT)²');
    let num = 0, den = 0; const ac = 0.4;
    for (let k = 0; k < 20000; k++) { const al = (Math.PI / 2) * (k + 0.5) / 20000, wgt = Math.sin(al) * Math.cos(al); den += wgt; if (al < ac) num += wgt; }
    close(num / den, Math.sin(ac) ** 2, 1e-3, 'loss-cone quadrature');
    ok('loss cone: the flux fraction of an isotropic population inside α_c is sin²α_c (quadrature)');
}

console.log('Single particles');
{
    const r = Tr.flyNeutral({ u: [Math.cos(1.2), 0, Math.sin(1.2)], speedKms: P.speedKms(23, 1), aRadMs2: 1.3, shadow: true });
    const sunlit = Tr.flyNeutral({ u: [1, 0, 0], speedKms: P.speedKms(23, 0.8), aRadMs2: 1.3, shadow: true });
    assert.ok(!sunlit.everDark && sunlit.drift < 1e-3, `drift ${sunlit.drift}`);
    ok(`a sunlit sodium atom conserves ½v² − GM/r + a·x to ${sunlit.drift.toExponential(1)}`);
    const calm = Tr.flyNeutral({ u: [Math.cos(1.2), 0, Math.sin(1.2)], speedKms: P.speedKms(23, 1), aRadMs2: 0 });
    assert.equal(calm.fate, 'landed'); assert.equal(r.fate, 'escaped');
    ok('the same 1 eV atom from 69° N lands with no sunlight push and is blown away at 35% of g');
    // Boris: gyroradius, energy, E×B
    const B = [0, 0, 50e-9];
    const g1 = Tr.pushIon({ start: [3, 0, 0], v0: [100, 0, 0], fields: () => ({ E: [0, 0, 0], B }), amu: 1.008, maxS: 5, gravity: false, boxRM: 100, minRM: 0, every: 1 });
    let ymax = -1e9, ymin = 1e9; g1.pts.forEach(p => { ymax = Math.max(ymax, p[1]); ymin = Math.min(ymin, p[1]); });
    const rg = 1.008 * S.AMU_KG * 1e5 / (1.602176634e-19 * 50e-9) / 1e3;
    close((ymax - ymin) * O.R_MERCURY_KM / 2, rg, 2e-3, 'gyroradius');
    close(g1.energyEeV, 0.5 * 1.008 * S.AMU_KG * 1e10 / S.EV_J, 1e-10, 'energy');
    const d1 = Tr.pushIon({ start: [0, 0, 0], v0: [0, 0, 0], fields: () => ({ E: [0, 0.008, 0], B: [0, 0, 20e-9] }), amu: 23, maxS: 600, gravity: false, boxRM: 1e9, minRM: -1 });
    close(d1.pts.at(-1)[0] * O.R_MERCURY_KM / d1.tS, 0.008 / 20e-9 / 1e3, 5e-3, 'E×B');
    ok(`Boris: gyroradius ${rg.toFixed(2)} km, energy exact in a pure field, E×B drift ${(0.008 / 20e-9 / 1e3).toFixed(0)} km/s`);
    // Adiabatic mirror in a pure dipole
    const dip = Mg.buildModel({ pdynNPa: 1e-6, image: false, kPen: 0, offset: 0, RssOverride: 50 });
    const dfield = (p) => { const b = dip.field(p); return { E: [0, 0, 0], B: b.map(c => c * 1e-9) }; };
    // At (2, 0, 0) the dipole field points +z; the proton starts down −z with pitch α₀.
    // Measured: the mirror field overshoots B_eq/sin²α₀ by 15% at 50 eV, 4% at 5 eV, 1% at
    // 0.5 eV — a finite-gyroradius effect in Mercury's weak field, not an integrator error
    // (halving the step does not move it). The adiabatic law is the low-energy limit.
    const eqTop = [2, 0, 0], Beq = Math.hypot(...dip.field(eqTop));
    const over = (EkeV, a0) => {
        const res = Tr.cuspIon({ top: eqTop, down: [0, 0, -1], EkeV, pitchDeg: a0, fields: dfield, maxS: 1500, every: 1 });
        let Bm = 0; res.pts.forEach(p => { Bm = Math.max(Bm, Math.hypot(...dip.field(p))); });
        return Bm / (Beq / Math.sin(a0 * O.DEG) ** 2) - 1;
    };
    const o05 = over(0.0005, 30), o5 = over(0.005, 30), o50 = over(0.05, 30);
    assert.ok(Math.abs(o05) < 0.02 && Math.abs(over(0.0005, 50)) < 0.02, `adiabatic limit ${o05}`);
    assert.ok(o05 < o5 && o5 < o50, `finite-gyroradius overshoot should grow with energy: ${o05} ${o5} ${o50}`);
    ok(`a proton in a pure dipole mirrors at B_eq/sin²α₀ in the adiabatic limit (${(100 * o05).toFixed(1)}% at 0.5 eV); the overshoot grows with gyroradius (${(100 * o5).toFixed(0)}% at 5 eV, ${(100 * o50).toFixed(0)}% at 50 eV)`);
    // Loss cone by the pusher, at the model's own cusp; negative control: E∥ left in
    const wm = W.windAt(0.35, W.PRESETS.slow), imf = Mg.imfMSO(wm, 1);
    const model = Mg.buildModel({ pdynNPa: wm.pdynNPa, imf });
    const fields = Tr.makeIonFields(model, imf, wm.v);
    const u = [Math.cos(70 * O.DEG), 0, Math.sin(70 * O.DEG)];
    const tr = Mg.traceFromSurface(model, u, { keep: true });
    const top = tr.pts.at(-2), nxt = tr.pts.at(-3);
    const Bt = model.field(top), bl = Math.hypot(...Bt);
    let down = Bt.map(c => c / bl); if (down[0] * (nxt[0] - top[0]) + down[1] * (nxt[1] - top[1]) + down[2] * (nxt[2] - top[2]) < 0) down = down.map(c => -c);
    const Bg = Math.hypot(...model.field([u[0] * 1.0005, u[1] * 1.0005, u[2] * 1.0005]));
    const pred = Math.asin(Math.sqrt(bl / Bg)) / O.DEG;
    const crit = Tr.criticalPitch({ top, down, EkeV: 1, fields });
    close(crit, pred, 0.03, 'critical pitch');
    const V = wm.v * 1e3;
    const raw = (p) => { const f = fields(p); if (!f.inside) return f; const Bc = [model.kPen * imf.Bx, model.kPen * imf.By, model.kPen * imf.Bz]; return { ...f, E: [0, -V * Bc[2] * 1e-9, V * Bc[1] * 1e-9] }; };
    const critRaw = Tr.criticalPitch({ top, down, EkeV: 1, fields: raw });
    assert.ok(Math.abs(critRaw - pred) > 3 * Math.abs(crit - pred) + 2, `control ${critRaw} vs ${pred}`);
    ok(`the pusher's loss cone at the 70° N cusp is ${crit.toFixed(2)}° against the mirror law's ${pred.toFixed(2)}°; with the convection field left along B it is ${critRaw.toFixed(1)}° (control)`);
    // Pick-up ions: the sector decides north or south
    const zMove = (sector) => {
        const im = Mg.imfMSO(wm, sector), md = Mg.buildModel({ pdynNPa: wm.pdynNPa, imf: im });
        const f = Tr.makeIonFields(md, im, wm.v);
        const r0 = Tr.pushIon({ start: [3, 0, 0], v0: [0, 0, 0], fields: f, maxS: 6, every: 1, gravity: false });
        return r0.pts.at(-1)[2];
    };
    assert.ok(zMove(1) * zMove(-1) < 0, 'opposite sectors sweep pick-up ions to opposite hemispheres');
    ok('pick-up Na⁺ is swept north in one IMF sector and south in the other (E_z = v·B_y)');
}

console.log('Assembly (second pass)');
{
    const s = M.defaultSettings();
    const o = M.orbitFor({ ...s, orbit: { mode: 'nu', nuDeg: 70 } }, T0);
    const map = M.computeMap(M.mapRequest(s, o), { lines: false });
    const sheath = M.assemble(s, o, map);
    const beam = M.assemble({ ...s, knobs: { ...s.knobs, ionEnergy: 'beam' } }, o, map);
    assert.equal(sheath.ionEnergy, 'sheath'); assert.equal(beam.ionEnergy, 'beam');
    assert.ok(sheath.sputter.EHkeV < beam.sputter.EHkeV, 'the sheath spectrum’s mean is below the beam energy');
    assert.ok(sheath.lossCone.N && sheath.lossCone.N.fluxFraction > 0 && sheath.lossCone.N.fluxFraction < 1);
    const fake = new Float64Array(map.kind.length).fill(321);
    const withT = M.assemble(s, o, map, { thermal: fake });
    assert.equal(withT.tempSource, 'heat-flow'); assert.equal(withT.cells.tempK[100], 321);
    assert.equal(M.assemble({ ...s, thermalMode: 'instant' }, o, map, { thermal: fake }).tempSource, 'instantaneous');
    ok(`the cusp ions sputter with the sheath spectrum by default (mean ${(sheath.sputter.EHkeV * 1000).toFixed(0)} eV vs beam ${(beam.sputter.EHkeV * 1000).toFixed(0)} eV); loss cone ${(100 * sheath.lossCone.N.fluxFraction).toFixed(0)}% N; the ground temperature follows the page's choice`);
}

console.log('What the 3D view animates (fx.js, third pass)');
{
    // 1. The glow is the push: photons × momentum per photon = the radiation acceleration.
    for (const [r, vr] of [[0.31, 0], [0.387, 6], [0.46, -9]]) {
        const ra = Na.radiationAccel(r, vr);
        const mom = ra.parts.reduce((s, p, k) => s + p.g * 6.62607015e-34 / (Na.NA_KG * Na.D_LINES[k].lambdaNm * 1e-9), 0);
        assert.ok(Math.abs(mom / ra.accel - 1) < 1e-12);
        assert.ok(Math.abs(Fx.naPhotonRate(r, vr) - ra.parts.reduce((s, p) => s + p.g, 0)) < 1e-12);
    }
    // Shadow and Swings, per atom.
    const R = O.R_MERCURY_KM;
    const pos = Float64Array.from([2 * R, 0, 0, -2 * R, 0.5 * R, 0, -2 * R, 1.5 * R, 0, 2 * R, 0, 0]);
    const vel = Float64Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0]);
    const g = Fx.naGlow(pos, vel, Uint8Array.from([1, 1, 1, 1]), 4, 0.35, 0);
    assert.equal(g[1], 0, 'an atom inside the shadow cylinder scatters nothing');
    assert.ok(g[2] > 0 && g[0] > 0, 'outside it, it does');
    assert.ok(g[3] > 3 * g[0], 'an atom moving 7 km/s relative to the Sun is Doppler-shifted out of the Fraunhofer dip: brighter');
    ok(`the 589 nm photon rate is the same g that pushes each atom (one copy); zero in Mercury's shadow; ${(g[3] / g[0]).toFixed(1)}× brighter for an atom moving 7 km/s sunward than one at rest`);

    // 2. The wind.
    const w = W.windAt(0.387, W.PRESETS.nominal || Object.values(W.PRESETS)[0]);
    const chain = P.noseChain(w);
    const md = Mg.buildModel({ pdynNPa: w.pdynNPa });
    const Rbs = Mg.bowShockStandoff(md.Rss, w.Mms);
    const geom = { Rss: md.Rss, alpha: md.alpha, offset: md.offset, bs: Mg.bowShockGeometry(Rbs), compression: chain.jump.r };
    const up = Fx.windVelocity([6, 0.5, 0.2], geom);
    assert.equal(up.region, 'wind'); assert.deepEqual(up.v, [-1, 0, 0]);
    const justIn = Fx.windVelocity([Rbs - 1e-3, 0, md.offset], geom);
    assert.equal(justIn.region, 'sheath');
    assert.ok(Math.abs(Math.hypot(...justIn.v) - 1 / chain.jump.r) < 0.02, 'just behind the nose of the shock the speed is the jump’s 1/r');
    let worst = 0, nIn = 0;
    for (let th = 0.05; th < 2.6; th += 0.05) for (const ph of [0, 1, 2, 3, 4, 5]) {
        const rMP = Mg.magnetopauseR(th, md.Rss, md.alpha) * 1.0005;
        const x = rMP * Math.cos(th), rho = rMP * Math.sin(th);
        const p = [x, rho * Math.cos(ph), md.offset + rho * Math.sin(ph)];
        const f = Fx.windVelocity(p, geom); if (f.region !== 'sheath') continue;
        const h = 1e-4;
        const d = (t) => Mg.magnetopauseR(t, md.Rss, md.alpha);
        const dr = (d(th + h) - d(th - h)) / (2 * h);
        let nx = Math.cos(th) + dr / d(th) * Math.sin(th), nr = Math.sin(th) - dr / d(th) * Math.cos(th);
        const l = Math.hypot(nx, nr); nx /= l; nr /= l;
        const vr = f.v[1] * Math.cos(ph) + f.v[2] * Math.sin(ph);
        worst = Math.min(worst, f.v[0] * nx + vr * nr); nIn++;
    }
    assert.ok(nIn > 100 && worst > -0.02, `the sheath flow never points into the magnetopause (worst inward ${worst})`);
    assert.equal(Fx.windVelocity([0.5 * md.Rss, 0, md.offset], geom).region, 'inside');
    ok(`the wind moves at 1 upstream and ${(1 / chain.jump.r).toFixed(2)} (= 1/r, the exact jump) just behind the shock; along ${nIn} points on the magnetopause it never flows inward`);

    // 3. Cusp ions: the loss-cone share, from a REAL traced cusp line.
    const map = M.computeMap(M.mapRequest(M.defaultSettings(), M.orbitFor({ ...M.defaultSettings(), orbit: { mode: 'nu', nuDeg: 70 } }, T0)));
    const cusp = map.lines.filter(l => l.kind === 'cusp' && l.B && l.pts.length > 30);
    assert.ok(cusp.length >= 2, 'traced cusp lines carry |B| along them');
    const line = cusp[0];
    const n0 = line.pts.length / 3;
    assert.ok(line.B[0] > line.B[n0 - 1], 'the field strengthens toward the ground');
    const rain = Fx.createCuspRain({ lines: [{ pts: line.pts, B: line.B, hemi: 'N' }], count: 400, seed: 3, kTkeV: 0.3 });
    for (let k = 0; k < 6000; k++) rain.step(0.05);
    const st = rain.stats, frac = st.landed / (st.landed + st.mirrored), pred = rain.predictedLanding(0);
    const nTot = st.landed + st.mirrored;
    const sig = Math.sqrt(pred * (1 - pred) / nTot);
    assert.ok(nTot > 2000, `enough ions completed (${nTot})`);
    assert.ok(Math.abs(frac - pred) < 4 * sig + 0.01, `landing share ${frac.toFixed(3)} vs B_top/B_ground ${pred.toFixed(3)}`);
    // Negative control: pitch uniform in α (not sin²α uniform) lands a different share.
    const sin2Uniform = 1 - (2 / Math.PI) * Math.acos(Math.sqrt(pred));   // P(α < α_lc) with α uniform on [0, π/2]
    assert.ok(Math.abs(sin2Uniform - pred) > 6 * sig, 'the control (α uniform) would have landed a different share');
    // True gyroradius: m v⊥ / (q B), against a closed form.
    const rg = Fx.gyroRadiusRM(1, 1, 100);
    assert.ok(Math.abs(rg * R - 1.008 * 1.66053907e-27 * Math.sqrt(2 * 1e3 * 1.602176634e-19 / (1.008 * 1.66053907e-27)) / (1.602176634e-19 * 1e-7) / 1e3) < 1e-6);
    ok(`cusp ions on a traced line land in ${(100 * frac).toFixed(1)}% of ${nTot} (loss cone ${(100 * pred).toFixed(1)}%; pitch uniform in α would give ${(100 * sin2Uniform).toFixed(1)}%); a 1 keV proton gyrates ${(rg * R).toFixed(0)} km in 100 nT`);

    // 4. Splashes: energy conserved; only above the escape energy do atoms leave.
    const sp = Fx.createSplashes({ seed: 4, aRadMs2: 0 });
    for (let k = 0; k < 40; k++) sp.emit([0.3, 0.2, Math.sqrt(1 - 0.13)], 0.6, 6);
    const e0 = sp.atoms.map(A => sp.energy(A));
    const keep = sp.atoms.slice();
    sp.step(0.4);
    let drift = 0;
    const phi0 = O.GM_MERCURY_KM3S2 / R;   // the surface potential: near-escape atoms have E ≈ 0, so a ratio to E itself means nothing
    keep.forEach((A, k) => { if (sp.atoms.includes(A)) drift = Math.max(drift, Math.abs(sp.energy(A) - e0[k]) / phi0); });
    assert.ok(drift < 1e-3, `leapfrog keeps each arc's energy (${drift})`);
    const eMax = Fx.maxTransferEv(600);
    assert.ok(keep.every(A => A.E <= eMax + 1e-9), 'no splash atom carries more than a proton can hand it');
    const eEsc = S.escapeEnergyEv(Na.NA_AMU);
    const sp2 = Fx.createSplashes({ seed: 5 });
    for (let k = 0; k < 300; k++) sp2.emit([1, 0, 0], 0.6, 3);
    const fast = sp2.atoms.filter(A => A.E > eEsc).length / sp2.atoms.length;
    for (let k = 0; k < 400; k++) sp2.step(0.1);
    const survivors = sp2.atoms.filter(A => A.E <= eEsc).length;
    assert.equal(survivors, 0, 'every bound splash atom has come back down after 40 display seconds');
    ok(`splash atoms conserve energy to ${drift.toExponential(1)}; none exceeds the ${eMax.toFixed(0)} eV a 600 eV proton can hand over; ${(100 * fast).toFixed(0)}% are launched above the ${eEsc.toFixed(2)} eV escape energy and every other one falls back`);

    // 5. Beads ride the path's own clock.
    const path = Tr.flyNeutral({ u: [Math.cos(1.1), 0, Math.sin(1.1)], speedKms: 2, aRadMs2: 0, maxS: 4000, every: 2, dtS: 10 });
    assert.equal(path.ts.length, path.pts.length);
    const mid = path.ts[Math.floor(path.ts.length / 3)];
    const p = Fx.pathAt(path, mid);
    assert.deepEqual(p.map(c => +c.toFixed(9)), path.pts[Math.floor(path.ts.length / 3)].map(c => +c.toFixed(9)));
    const apex = path.pts.reduce((m, q) => Math.hypot(...q) > Math.hypot(...m) ? q : m);
    const kA = path.pts.indexOf(apex);
    const dSlow = Math.hypot(...[0, 1, 2].map(c => path.pts[kA + 1][c] - path.pts[kA][c]));
    const dFast = Math.hypot(...[0, 1, 2].map(c => path.pts[1][c] - path.pts[0][c]));
    assert.ok(dSlow < dFast, 'equal time steps cover less ground at the top of the arc');
    ok('a bead on a path sits where the particle was at that time — slower at the top of its arc than at launch');

    // Sunlight
    const near = Fx.sunLook(0.3075), far = Fx.sunLook(0.4667);
    assert.ok(Math.abs(near.illum / far.illum - (0.4667 / 0.3075) ** 2) < 1e-12);
    assert.ok(Math.abs(Fx.sunLook(Th.ORBIT_MEAN.a).illum - 1) < 1e-12);
    ok(`sunlight on the globe is ${near.illum.toFixed(2)}× the mean at perihelion and ${far.illum.toFixed(2)}× at aphelion; the Sun is ${(2 * near.angRadiusDeg).toFixed(2)}°–${(2 * far.angRadiusDeg).toFixed(2)}° across`);
}

console.log('What the 3D view animates, fourth pass (pick-up ions, the 10 µm camera)');
{
    const wm = W.windAt(0.35, W.PRESETS.slow), imf = Mg.imfMSO(wm, 1);
    const model = Mg.buildModel({ pdynNPa: wm.pdynNPa, imf });
    const fields = Tr.makeIonFields(model, imf, wm.v);
    const R = O.R_MERCURY_KM;
    // 1. A live ion is pushIon's ion — bit for bit, independent of the frame sizes.
    for (const [start, v0] of [[[1.05, 0.2, 0.3], [1.2, -0.4, 0.8]], [[0.2, 1.4, -0.5], [0, 2, 0]], [[1.8, 0, 0.1], [0, 0, 0]]]) {
        const maxS = 37.3;
        const ref = Tr.pushIon({ start, v0, fields, maxS, every: 1, boxRM: Fx.PICKUP.boxRM });
        const live = Fx.createPickupIons({ fields });
        const ion = live.spawn(start.map(c => c * R), v0);
        const frames = [0.016, 0.05, 0.1, 0.0333, 0.2];
        let spent = 0, k = 0;
        while (spent < maxS / Fx.PICKUP.timeScale - 1e-12 && live.ions.includes(ion)) {
            const d = Math.min(frames[k++ % frames.length], maxS / Fx.PICKUP.timeScale - spent);
            live.step(d, 1e9); spent += d;
        }
        const end = live.ions.includes(ion) ? ion.x.map(c => c / R) : null;
        if (end) {
            const refEnd = ref.pts.at(-1);
            assert.equal(ion.steps, ref.steps, 'the same number of steps');
            assert.deepEqual(end, refEnd, 'the same position, bit for bit');
        } else assert.ok(ref.fate !== 'time', `the live ion ended (${live.stats.returned ? 'impact' : 'escaped'}) so pushIon must too, not ${ref.fate}`);
    }
    ok('a live pick-up ion takes pushIon\'s own steps: the same position bit for bit after uneven frames');
    // Boris in a pure magnetic field: |v| exact over many steps.
    const pure = () => ({ E: [0, 0, 0], B: [0, 0, 2e-8], inside: false });
    const lp = Fx.createPickupIons({ fields: pure, gravity: false, boxRM: 1e9 });
    const io = lp.spawn([3 * R, 0, 0], [300, 0, 40]);
    const s0 = Math.hypot(...io.v);
    lp.step(50, 1e9);
    close(Math.hypot(...io.v), s0, 1e-12, 'Boris keeps |v| in a pure B');
    ok(`Boris keeps an ion's speed to 1e-12 over ${io.steps} steps in a pure magnetic field`);

    // 2. The Monte Carlo's ionisation hook.
    const cells = []; for (let i = 0; i < 40; i++) { const la = (62 + (i % 15)) * O.DEG, lo = (i * 9 - 180) * O.DEG * 0.2; cells.push({ u: [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)], rate: 1e20 }); }
    const mk = (o) => Na.createSodiumSim({ count: 400, seed: 3, rAU: 0.36, vrKms: 9, sputterCells: cells, psdRate: 1e24, ...o });
    const events = [];
    const a = mk({ onIonize: (p, v, src) => events.push([p, v, src]) }), b = mk({});
    a.advance(4 * 3600); b.advance(4 * 3600);
    assert.deepEqual(Array.from(a.pos), Array.from(b.pos), 'a listener changes nothing');
    const sa = a.stats();
    assert.equal(events.length, sa.sputtered.ionized + sa.desorbed.ionized);
    assert.ok(events.every(([p]) => !(p[0] < 0 && p[1] ** 2 + p[2] ** 2 < R * R)), 'nothing ionises in the shadow');
    ok(`the ionisation hook fires once per counted ionisation (${events.length}), never in the shadow, and leaves the Monte Carlo bit-identical`);

    // 3. Reservoir sampling keeps the populations in proportion. Within ONE Monte Carlo step
    // atoms are visited in index order (sputtered first), so a frame's offers arrive sorted.
    const big = Na.createSodiumSim({ count: 3000, seed: 8, rAU: 0.36, vrKms: 9, sputterCells: cells, psdRate: 1e24 });
    big.advance(3 * 3600, 60);
    const frame = [];
    big.setIonizeListener((p, v, src) => frame.push([p, v, src]));
    big.advance(900, 900);
    const truth = frame.filter(e => e[2] === 0).length / frame.length;
    const share = (useReservoir, seed) => {
        const lp2 = Fx.createPickupIons({ fields, max: 40, seed });
        if (useReservoir) { for (const [p, v] of frame) lp2.offer(p, v); lp2.commit(); }
        else for (const [p, v] of frame.slice(0, 40)) lp2.spawn(p, v);
        const born = new Set(lp2.ions.map(io => io.x.join(',')));
        return frame.filter(e => born.has(e[0].join(',')) && e[2] === 0).length / lp2.ions.length;
    };
    let res = 0; const TR = 40; for (let sd = 1; sd <= TR; sd++) res += share(true, sd) / TR;
    const naive = share(false, 1);
    assert.ok(frame.length > 200, `a busy frame (${frame.length})`);
    assert.ok(Math.abs(res - truth) < 0.04, `reservoir ${res} vs truth ${truth}`);
    assert.ok(Math.abs(naive - truth) > 0.25, `negative control: filling in atom order is biased (${naive} vs ${truth})`);
    ok(`of ${frame.length} ionisations in one frame, ${(100 * truth).toFixed(0)}% are sputtered atoms; 40 slots filled by reservoir sampling hold ${(100 * res).toFixed(0)}% (filled in atom order: ${(100 * naive).toFixed(0)}%)`);

    // 4. The 10 µm camera is Planck's law.
    const x = (T) => 14387.77 / (10 * T);
    close(Fx.irRelRadiance(350), Math.expm1(x(700)) / Math.expm1(x(350)), 1e-12, 'Planck ratio');
    close(Fx.irRelRadiance(700), 1, 1e-15, 'reference');
    close(Fx.irRelRadiance(80) / Fx.irRelRadiance(90), Math.exp(x(90) - x(80)), 2e-3, 'Wien limit at low T');
    let prev = -1;
    for (let T = 50; T <= 800; T += 5) { const t = Fx.irTone(T); assert.ok(t >= prev); prev = t; }
    assert.equal(Fx.irTone(700), 1);
    const ratio = Fx.irRelRadiance(700) / Fx.irRelRadiance(100);
    ok(`the 10 µm camera is Planck's law: 700 K ground is ${ratio.toExponential(1)}× brighter than 100 K, the tone is monotone and 1 at the reference`);
}

// ── Fifth pass: the impact memory, the shock's obliquity, field-line tone, the tour ──
console.log('\nfx.js fifth pass');
{
    // 1. The impact memory fades by an exact exponential, at any frame rate.
    const im = Fx.createImpactMap({ tauS: 4 });
    const rnd = Fx.mulberry(3);
    const dir = () => { const u = rnd() * 2 - 1, t = rnd() * 2 * Math.PI, s = Math.sqrt(1 - u * u); return [s * Math.cos(t), s * Math.sin(t), u]; };
    for (let k = 0; k < 500; k++) im.deposit(dir(), 2);
    const T0 = im.total;
    close(T0, 1000, 1e-12, 'deposited');
    for (let k = 0; k < 37; k++) im.decay(0.1);
    const im2 = Fx.createImpactMap({ tauS: 4 }); im2.deposit([1, 0, 0], 1000); im2.decay(3.7);
    close(im.total, 1000 * Math.exp(-3.7 / 4), 1e-12, 'decay of the total');
    close(im2.total, im.total, 1e-12, 'one step vs 37');
    let sum = 0; for (const e of im.E) sum += e; close(sum, im.total, 1e-12, 'cells sum to the total');
    // Cell areas are the sphere's.
    let A = 0; for (const a of im.area) A += a; close(A, 4 * Math.PI, 1e-12, 'areas sum to 4π');
    // The globe's layout: noon is the middle column, north the top row.
    const noon = Fx.impactCell([1, 0, 0]), north = Fx.impactCell([0, 0, 1]);
    assert.equal(noon % Fx.IMPACTS.nLon, Fx.IMPACTS.nLon / 2, 'noon in the middle column');
    assert.equal(Math.floor(north / Fx.IMPACTS.nLon), Fx.IMPACTS.nLat - 1, 'north in the top row');
    // Uniform impacts on the sphere draw a FLAT map in energy per area; per cell they pile at the equator.
    const flat = Fx.createImpactMap({ nLon: 24, nLat: 12, kernelDeg: 0 });
    for (let k = 0; k < 200000; k++) flat.deposit(dir(), 1);
    const band = (j, perArea) => { let s = 0; for (let i = 0; i < 24; i++) { const c = j * 24 + i; s += perArea ? flat.density(c) : flat.E[c]; } return s / 24; };
    const polarArea = band(11, true), eqArea = band(6, true), polarCount = band(11, false), eqCount = band(6, false);
    assert.ok(Math.abs(polarArea / eqArea - 1) < 0.06, `per area flat: ${polarArea / eqArea}`);
    assert.ok(polarCount / eqCount < 0.2, `negative control: counts per cell are not flat (${polarCount / eqCount})`);
    // A landing at the pole spreads over a fixed ANGLE: its peak density matches one at the equator.
    const peakOf = (u) => { const m = Fx.createImpactMap(); m.deposit(u, 1); let pk = 0, sm = 0;
        for (let c = 0; c < m.E.length; c++) { pk = Math.max(pk, m.density(c)); sm += m.E[c]; } return { pk, sm }; };
    const eq = peakOf([1, 0, 0]), po = peakOf([0.02, 0, 1]);
    close(eq.sm, 1, 1e-12, 'kernel conserves energy'); close(po.sm, 1, 1e-12, 'kernel conserves energy at the pole');
    assert.ok(Math.abs(po.pk / eq.pk - 1) < 0.4, `pole vs equator peak ${po.pk / eq.pk}`);
    const spike = (u) => { const m = Fx.createImpactMap({ kernelDeg: 0 }); m.deposit(u, 1); let pk = 0; for (let c = 0; c < m.E.length; c++) pk = Math.max(pk, m.density(c)); return pk; };
    const spikeRatio = spike([0.02, 0, 1]) / spike([1, 0, 0]);
    assert.ok(spikeRatio > 20, `negative control: one cell per landing spikes at the pole (${spikeRatio})`);
    ok(`the impact memory fades as e^(−t/τ) whatever the frame rate; uniform impacts draw a flat map per area (pole/equator ${(polarArea / eqArea).toFixed(3)}; per cell ${(polarCount / eqCount).toFixed(3)}); a landing at the pole peaks ${(po.pk / eq.pk).toFixed(2)}× one at the equator (one cell each: ${spikeRatio.toFixed(0)}×)`);

    // 2. θ_Bn: the nose of the shock is quasi-parallel at Mercury, as noseChain says.
    const w = W.windAt(0.387, W.PRESETS.slow);
    for (const sector of [1, -1]) {
        const imf = Mg.imfMSO(w, sector);
        const fs = Fx.foreshockShare(Mg.bowShockGeometry(1.9), imf);
        close(fs.noseThetaDeg, P.noseChain(w).thetaBn, 1e-9, 'nose θ_Bn = noseChain');
        assert.ok(fs.noseThetaDeg < 45, 'nose quasi-parallel');
    }
    // Flipping the field changes nothing; the shock normal is a unit outward normal of the conic.
    const g = Mg.bowShockGeometry(1.9);
    const n0 = Fx.bowShockNormal(g, 0, 0);
    close(n0[0] / Math.hypot(...n0), 1, 1e-12, 'nose normal along +x');
    for (const th of [0.3, 0.9, 1.6]) {
        const n = Fx.bowShockNormal(g, th, 0.4), h = 1e-6;
        const pt = (t) => { const r = g.r(t); return [g.focusX + r * Math.cos(t), r * Math.sin(t) * Math.cos(0.4), r * Math.sin(t) * Math.sin(0.4)]; };
        const a = pt(th - h), b = pt(th + h), tan = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const dt = (n[0] * tan[0] + n[1] * tan[1] + n[2] * tan[2]) / (Math.hypot(...n) * Math.hypot(...tan));
        assert.ok(Math.abs(dt) < 1e-6, `normal ⟂ tangent at θ ${th}`);
        const out = pt(th).map((v, i) => v - [g.focusX, 0, 0][i]);
        assert.ok(n[0] * out[0] + n[1] * out[1] + n[2] * out[2] > 0, 'outward');
    }
    close(Fx.shockThetaBnDeg([0.3, 1, 0], [1, 2, 3]), Fx.shockThetaBnDeg([0.3, 1, 0], [-1, -2, -3]), 1e-12, 'sign of B');
    // Radial IMF: the whole subsolar cap is quasi-parallel; a field across the flow leaves the nose perpendicular.
    const rad = Fx.foreshockShare(g, { Bx: -5, By: 0, Bz: 0 }), perp = Fx.foreshockShare(g, { Bx: 0, By: 0, Bz: 5 });
    assert.ok(rad.share > 0.5 && perp.share < rad.share && perp.noseThetaDeg === 90, `radial ${rad.share} perp ${perp.share}`);
    // The foreshock leans to DAWN (−y in MSO), as at Earth, in either sector; a faster wind straightens the spiral.
    for (const sector of [1, -1]) {
        const b = Mg.imfMSO(w, sector), bv = [b.Bx, b.By, b.Bz];
        const dawn = Fx.shockThetaBnDeg(Fx.bowShockNormal(g, 0.8, Math.PI), bv), dusk = Fx.shockThetaBnDeg(Fx.bowShockNormal(g, 0.8, 0), bv);
        assert.ok(dawn < 20 && dusk > 40, `sector ${sector}: dawn ${dawn} dusk ${dusk}`);
    }
    const fast = W.windAt(0.387, W.PRESETS.fast);
    assert.ok(Fx.foreshockShare(g, Mg.imfMSO(fast, 1)).noseThetaDeg < Fx.foreshockShare(g, Mg.imfMSO(w, 1)).noseThetaDeg, 'faster wind, more radial');
    // The GLSL twin carries the same constants.
    assert.ok(Fx.THETA_BN_GLSL.includes((Fx.FORESHOCK.thetaDeg + Fx.FORESHOCK.widthDeg / 2).toFixed(4)), 'GLSL constants');
    close(Fx.foreshockWeight(Fx.FORESHOCK.thetaDeg), 0.5, 1e-12, 'weight 0.5 at 45°');
    const fsNow = Fx.foreshockShare(g, Mg.imfMSO(w, 1));
    ok(`θ_Bn at the shock's nose is ${fsNow.noseThetaDeg.toFixed(1)}° (= noseChain's); ${(100 * fsNow.share).toFixed(0)}% of the dayside shock is quasi-parallel (radial IMF ${(100 * rad.share).toFixed(0)}%, IMF across the flow ${(100 * perp.share).toFixed(0)}%)`);

    // 3. Field-line tone and arc length.
    assert.equal(Fx.fieldLineTone(Fx.FIELD_TONE.lo), 0); assert.equal(Fx.fieldLineTone(Fx.FIELD_TONE.hi), 1);
    assert.ok(Fx.fieldLineTone(50) > Fx.fieldLineTone(20));
    const s = Fx.arcLengths(new Float32Array([0, 0, 0, 3, 4, 0, 3, 4, 2]));
    close(s[2], 7, 1e-6, 'arc length');
    ok('field-line tone is log |B| between the stated limits; arc length is exact on a polyline');

    // 4. The tour is continuous, holds still, and never enters the planet.
    const V = { a: { pos: [2.6, 2.4, 9.8], target: [-1, 0, 0] }, b: { pos: [5.5, 1.2, 2.2], target: [0, 0, 0] },
        c: { pos: [-3.2, 0.06, 1.07], target: [2, 0, 0] }, d: { pos: [-2, 4, 17], target: [-5, 0, 0] } };
    const sch = Fx.tourSchedule([V.a, V.b, V.c, V.d, V.a], { flyS: 2, holdS: 1 });
    close(sch.duration, 4 * 2 + 3 * 1, 1e-12, 'duration');
    let minR = Infinity;
    const jumpAt = (dt) => { let prevP = null, m = 0;
        for (let t = 0; t <= sch.duration; t += dt) {
            const q = Fx.tourAt(sch, t);
            if (prevP) m = Math.max(m, Math.hypot(q.pos[0] - prevP[0], q.pos[1] - prevP[1], q.pos[2] - prevP[2]));
            minR = Math.min(minR, Math.hypot(...q.pos)); prevP = q.pos;
        } return m; };
    const maxJump = jumpAt(0.002), half = jumpAt(0.001);
    // Continuous: halving the step halves the largest jump (a jump would not shrink).
    assert.ok(half / maxJump < 0.6, `continuous (${maxJump} → ${half})`);
    const h1 = Fx.tourAt(sch, 2.2), h2 = Fx.tourAt(sch, 2.8);
    assert.deepEqual(h1.pos, h2.pos, 'a hold holds');
    close(Fx.tourAt(sch, 2).pos[0], V.b.pos[0], 1e-9, 'arrives exactly');
    assert.ok(minR > 1.3, `never inside the planet (${minR})`);
    assert.ok(Fx.tourAt(sch, sch.duration + 1).done);
    ok(`the tour is continuous (its largest step halves with the time step: ${maxJump.toFixed(3)} → ${half.toFixed(3)} R_M), holds still, arrives exactly and stays ${minR.toFixed(2)} R_M from the centre`);
}

console.log('\nfx.js sixth pass — close to the ground');
{
    // 1. The GLSL disc insolation IS thermal.js's, transliterated back and run.
    const src = Fx.DISC_INSOLATION_GLSL;
    const body = src.slice(src.indexOf('{') + 1, src.lastIndexOf('}'))
        .replace(/float /g, 'let ').replace(/\bsin\(/g, 'Math.sin(').replace(/\bsqrt\(/g, 'Math.sqrt(')
        .replace(/\bacos\(/g, 'Math.acos(').replace(/\bmax\(/g, 'Math.max(').replace(/(\d)\.0\b/g, '$1');
    const glsl = new Function('e', 'a', body);
    let worst = 0;
    for (const a of [0.0105, 0.0127, 0.0158]) for (let k = -60; k <= 60; k++) {
        const e = a * k / 40;
        worst = Math.max(worst, Math.abs(glsl(e, a) - Th.discInsolation(e, a)));
    }
    assert.ok(worst < 1e-12, `GLSL = JS (${worst})`);
    // The finite disc softens the terminator over ±a: at the centre's sunset, half the disc
    // shines and the level ground still gets light (a point Sun gives exactly zero there).
    const a = 0.0127;
    assert.ok(Th.discInsolation(0, a) > 0 && Math.max(0, Math.sin(0)) === 0);
    close(Th.discVisibleFraction(0, a), 0.5, 1e-12, 'half the disc at the centre\'s sunset');
    const bandKm = 2 * a * 2439.7;
    assert.ok(bandKm > 50 && bandKm < 80, `sunset band ${bandKm} km`);
    ok(`the globe's finite-disc terminator is thermal.js discInsolation exactly (worst ${worst.toExponential(1)}); the band is ${bandKm.toFixed(0)} km wide at the mean distance`);

    // 2. The ground under the view: exact geometry.
    let g = Fx.groundUnderView([3, 0, 0], [-1, 0, 0]);
    close(g.hit.sunElevDeg, 90, 1e-12, 'subsolar'); close(g.hit.lst, 12, 1e-12, 'noon');
    close(g.altKm, 2 * O.R_MERCURY_KM, 1e-6, "altitude"); close(g.hit.rangeKm, 2 * O.R_MERCURY_KM, 1e-6, 'range');
    g = Fx.groundUnderView([0, 2, 0], [0, -1, 0]);                       // over the dusk terminator
    close(g.hit.hDeg, 90, 1e-12, 'dusk hour angle'); close(g.hit.lst, 18, 1e-12, 'dusk 18:00'); close(g.hit.sunElevDeg, 0, 1e-12, 'Sun on the horizon');
    g = Fx.groundUnderView([0, -2, 0], [0, 1, 0]);
    close(g.hit.lst, 6, 1e-12, 'dawn 06:00');
    g = Fx.groundUnderView([Math.SQRT1_2 * 2, 0, Math.SQRT1_2 * 2], [-1, 0, -1]);
    close(g.hit.latDeg, 45, 1e-9, 'latitude'); close(g.hit.sunElevDeg, 45, 1e-9, 'sun elevation = 90 − zenith');
    assert.equal(Fx.groundUnderView([0, 2, 0], [0, 1, 0]).hit, null, 'looking away misses');
    ok('the ground under the view: subsolar noon, dusk 18:00 and dawn 06:00 on the terminator, latitude and Sun elevation exact');

    // 3. The flight between two close views goes AROUND the planet; a straight line goes through it.
    const dawnV = { pos: [0.62, 0.34, 1.26], target: [0, 0.08, 1] }, duskV = { pos: [0.62, 0.34, -1.26], target: [0, 0.08, -1] };
    let minR = Infinity, minLin = Infinity;
    for (let k = 0; k <= 1000; k++) {
        const e = k / 1000;
        minR = Math.min(minR, Math.hypot(...Fx.orbitFlightAt(dawnV, duskV, e).pos));
        minLin = Math.min(minLin, Math.hypot(...dawnV.pos.map((v, i) => v + (duskV.pos[i] - v) * e)));
    }
    const r0 = Math.hypot(...dawnV.pos);
    assert.ok(minR >= r0 - 1e-9, `never below the ends (${minR})`);
    assert.ok(minLin < 1, `negative control: the chord enters the planet (${minLin})`);
    assert.deepEqual(Fx.orbitFlightAt(dawnV, duskV, 1).pos.map(v => +v.toFixed(12)), duskV.pos);
    // Clearance: a point inside is pushed out radially; one outside is untouched.
    close(Math.hypot(...Fx.clearGround([0.5, 0, 0])), 1 + Fx.CLEARANCE_RM, 1e-12, 'pushed out');
    assert.deepEqual(Fx.clearGround([2, 0, 0]), [2, 0, 0]);
    ok(`a flight dawn → dusk terminator stays ${minR.toFixed(3)} R_M from the centre (the chord dips to ${minLin.toFixed(2)} — inside the rock)`);

    // 4. Sprite caps: an atom stops growing and keeps its brightness; the haze fades as (cap/size)².
    assert.deepEqual(Fx.spriteCap(10, 14, false), { px: 10, k: 1 });
    assert.deepEqual(Fx.spriteCap(28, 14, false), { px: 14, k: 1 });
    close(Fx.spriteCap(144, 72, true).k, 0.25, 1e-12, 'haze fade');
    ok('close-up caps: atoms stay markers, the haze kernel fades where it cannot be drawn');
}

console.log(`\n${passed} checks passed`);
