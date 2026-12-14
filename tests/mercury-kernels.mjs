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
 */

import assert from 'node:assert/strict';
import * as O from '../js/mercury/orbit.js';
import * as W from '../js/mercury/solar-wind.js';
import * as Mg from '../js/mercury/magnetosphere.js';
import * as S from '../js/mercury/sputtering.js';
import * as Na from '../js/mercury/sodium.js';
import * as M from '../js/mercury/model.js';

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

console.log(`\n${passed} checks passed`);
