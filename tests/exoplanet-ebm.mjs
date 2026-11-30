// tests/exoplanet-ebm.mjs — gates for js/exoplanet/ebm.js.
//   node tests/exoplanet-ebm.mjs
// The EBM is held to the page's OTHER climate kernel at both ends of the
// transport range, to energy conservation, to its own calibration, and to the
// ice-albedo hysteresis it exists to show (with the over-smoothed step as the
// negative control).

import assert from 'node:assert/strict';
import * as E from '../js/exoplanet/ebm.js';
import * as M from '../js/exoplanet/model.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const tauEarth = M.ATMOSPHERES.earth.tau;

ok('insolation profiles have a global mean of exactly 1 (equal-area cells), both geometries, any obliquity', () => {
    for (const ob of [0, 23.44, 60, 90]) {
        const s = E.insolationProfile({ locked: false, obliquityDeg: ob });
        near(s.reduce((a, b) => a + b, 0) / s.length, 1, 2e-3, `obliquity ${ob}`);
    }
    const sl = E.insolationProfile({ locked: true });
    near(sl.reduce((a, b) => a + b, 0) / sl.length, 1, 1e-12, 'locked');
});
ok('at zero obliquity the annual insolation IS the page pattern’s 4 cos φ / π', () => {
    for (const lat of [0, 0.4, 1.0, 1.4]) near(E.annualInsolation(lat, 0), M.insolationWeight(lat, 0, false), 1e-12, `lat ${lat}`);
});
ok('high obliquity heats the poles more than the equator (the known flip past ~54°)', () => {
    assert.ok(E.annualInsolation(Math.PI / 2 - 1e-6, 90) > E.annualInsolation(0, 90));
    assert.ok(E.annualInsolation(Math.PI / 2 - 1e-6, 23.44) < E.annualInsolation(0, 23.44));
});
ok('NO transport, NO ice: every cell is model.js localTemperature(…, ε = 0) exactly — both geometries', () => {
    const S = 0.8, tau = 0.5, A = 0.3;
    const meanK = M.greyGreenhouse(M.equilibriumTemperature(S, A), tau);
    for (const locked of [true, false]) {
        const sol = E.solveEbm({ S, tau, openAlbedo: A, water: false, D: 0, locked, obliquityDeg: 0, internalK: M.T_INTERNAL_K });
        assert.ok(sol.converged);
        const s = E.insolationProfile({ locked, obliquityDeg: 0 });
        sol.T.forEach((T, i) => near(T, M.localTemperature(meanK, 0, s[i]), 1e-5, `cell ${i} locked=${locked}`));
    }
});
ok('VERY strong transport, no ice: the planet is uniform at model.js greyGreenhouse', () => {
    const S = 1.2, tau = 2, A = 0.3;
    const sol = E.solveEbm({ S, tau, openAlbedo: A, water: false, D: 1e5, locked: true });
    const target = M.greyGreenhouse(M.equilibriumTemperature(S, A), tau);
    near(Math.max(...sol.T) - Math.min(...sol.T), 0, 0.05, 'uniform');
    near(sol.meanK, target, 0.05, 'mean');
});
ok('energy closes: absorbed + internal = emitted over the sphere, to 1e-6 W m⁻²', () => {
    for (const p of [{ locked: false, obliquityDeg: 23.44 }, { locked: true }, { locked: false, obliquityDeg: 80 }]) {
        const sol = E.solveEbm({ S: 1, tau: tauEarth, D: 0.5, internalK: M.T_INTERNAL_K, ...p });
        assert.ok(Math.abs(sol.balance.residual) < 1e-6, JSON.stringify(sol.balance));
    }
});
ok('the steady state does not depend on the solver’s damping', () => {
    const a = E.solveEbm({ S: 1.1, tau: tauEarth, obliquityDeg: 23.44, damping: 2 });
    const b = E.solveEbm({ S: 1.1, tau: tauEarth, obliquityDeg: 23.44, damping: 20, maxIter: 80000 });
    a.T.forEach((T, i) => near(T, b.T[i], 1e-4, `cell ${i}`));
});
ok('the baked calibration reproduces its targets: Earth 288 K mean, 44 K equator–pole', () => {
    const sol = E.solveEbm({ S: 1, tau: tauEarth, obliquityDeg: 23.44 });
    near(sol.meanK, 288, 0.05, 'mean');
    near(sol.equatorK - sol.poleK, 44, 0.05, 'contrast');
    near(sol.iceEdgeDeg, 70, 3, 'ice edge (measured, not a target)');
});
ok('re-deriving the calibration lands on the baked numbers (drift guard)', () => {
    const c = E.calibrateEarth({ tau: tauEarth });
    near(c.openAlbedo, E.EBM_CALIBRATION.openAlbedo, 5e-4, 'open albedo');
    near(c.D0, E.EBM_CALIBRATION.D0, 5e-4, 'D0');
});
ok('ICE-ALBEDO HYSTERESIS: calibrated Earth has a warm AND a snowball climate; the 4 K step (control) melts the snowball', () => {
    const both = E.solveBothStarts({ S: 1, tau: tauEarth, obliquityDeg: 23.44 });
    assert.equal(both.bistable, true);
    assert.equal(both.cold.snowball, true);
    assert.equal(both.warm.snowball, false);
    const w = E.ICE.widthK;
    try {
        E.ICE.widthK = 4;
        const ctl = E.solveBothStarts({ S: 1, tau: tauEarth, obliquityDeg: 23.44 });
        assert.equal(ctl.bistable, false, 'the over-smoothed step must lose the snowball (why widthK is 2)');
    } finally { E.ICE.widthK = w; }
});
ok('the loop has two ends, pinned as MEASURED: a warm Earth freezes between S 0.80 and 0.79; a snowball melts between 1.00 and 1.02', () => {
    assert.equal(E.solveEbm({ S: 0.80, tau: tauEarth, obliquityDeg: 23.44, start: 'warm' }).snowball, false);
    assert.equal(E.solveEbm({ S: 0.79, tau: tauEarth, obliquityDeg: 23.44, start: 'warm' }).snowball, true);
    assert.equal(E.solveEbm({ S: 1.00, tau: tauEarth, obliquityDeg: 23.44, start: 'cold' }).snowball, true);
    assert.equal(E.solveEbm({ S: 1.02, tau: tauEarth, obliquityDeg: 23.44, start: 'cold' }).snowball, false);
    const small = E.solveEbm({ S: 0.80, tau: tauEarth, obliquityDeg: 23.44, start: 'warm' });
    near(small.iceEdgeDeg, 24, 3, 'the last stable ice edge before the jump (small-ice-cap instability)');
});
ok('no water ⇒ no ice and one climate', () => {
    const both = E.solveBothStarts({ S: 1, tau: tauEarth, water: false, obliquityDeg: 23.44 });
    assert.equal(both.bistable, false);
    assert.equal(both.warm.iceFree, true);
});
ok('transport scales with pressure and inversely with μ²; no air ⇒ no transport', () => {
    near(E.transportFor(2, 29), 2 * E.EBM_CALIBRATION.D0, 1e-12, 'pressure');
    near(E.transportFor(1, 58), E.EBM_CALIBRATION.D0 / 4, 1e-12, 'mu');
    assert.equal(E.transportFor(0, 44), 0);
});
ok('a locked planet’s substellar point is its hottest and the night side its coldest; temperatureAt maps the frame', () => {
    const sol = E.solveEbm({ S: 0.6, tau: tauEarth, locked: true, D: 0.3 });
    near(E.temperatureAt(sol, 0, 0), Math.max(...sol.T), 1.5, 'substellar');
    near(E.temperatureAt(sol, 0, Math.PI), Math.min(...sol.T), 1.5, 'antistellar');
});

console.log(`\n${n} checks passed`);
