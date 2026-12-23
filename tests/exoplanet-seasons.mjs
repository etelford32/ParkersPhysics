// tests/exoplanet-seasons.mjs — gates for js/exoplanet/seasons.js.
//   node tests/exoplanet-seasons.mjs
// The seasonal kernel is held to identities (the insolation's symmetry, the
// exact solution of its own equation, exact conduction into the ground), to
// direct integrations with the FULL insolation, and to the stage's geometry.
// What it gives for Earth is MEASURED and pinned, never fitted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as SE from '../js/exoplanet/seasons.js';
import * as E from '../js/exoplanet/ebm.js';
import * as M from '../js/exoplanet/model.js';
import * as GEO from '../js/exoplanet/geology.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const rad = d => d * Math.PI / 180;
const tauEarth = M.ATMOSPHERES.earth.tau;
const YEAR = 365.25636, OMEGA = 2 * Math.PI / (YEAR * 86400);

ok('the year’s insolation: its mean is the EBM’s annual mean; the cos λ and sin 2λ parts vanish; the annual part is antisymmetric', () => {
    for (const ob of [10, 23.44, 60, 85]) for (const lat of [-70, -30, 0, 20, 50, 80]) {
        const h = SE.insolationHarmonics(rad(lat), ob);
        near(h.mean, E.annualInsolation(rad(lat), ob), 1e-12, `mean ${ob} ${lat}`);
        near(h.c1, 0, 1e-12, 'c1'); near(h.s2, 0, 1e-12, 's2');
        const m = SE.insolationHarmonics(rad(-lat), ob);
        near(h.s1, -m.s1, 1e-12, 'antisymmetry'); near(h.c2, m.c2, 1e-12, 'symmetry of the semi-annual part');
    }
    const eq = SE.insolationHarmonics(0, 23.44);
    near(eq.s1, 0, 1e-12, 'no annual wave on the equator');
    assert.ok(eq.c2 > 0.02, 'two summers a year on the equator (the Sun overhead at both equinoxes)');
    const flat = SE.insolationHarmonics(rad(50), 0);
    near(flat.s1, 0, 1e-12, 'no tilt, no seasons'); near(flat.c2, 0, 1e-12, 'no tilt, no seasons');
});

// One column at 50° N on the calibrated Earth.
const LAT = rad(50), OB = 23.44;
const sol = E.solveEbm({ S: 1, tau: tauEarth, obliquityDeg: OB, D: E.EBM_CALIBRATION.D0 });
const Tm = E.temperatureAt(sol, LAT, 0);
const gh = 1 + 0.75 * tauEarth, Q = E.S0 / 4;
const B0 = 4 * E.SIGMA * Tm ** 3 / gh, co = 1 - E.EBM_CALIBRATION.openAlbedo;
const cap = SE.heatCapacities({ pressureBar: 1, gravity: 9.80665, mu: 29 });
const H50 = SE.insolationHarmonics(LAT, OB);

// first harmonic (amplitude, lag after the solstice) of a year of samples T(λ)
function firstHarmonic(T) {
    let s = 0, c = 0; const N = T.length;
    for (let i = 0; i < N; i++) { const lam = 2 * Math.PI * (i + 0.5) / N; s += T[i] * Math.sin(lam); c += T[i] * Math.cos(lam); }
    s *= 2 / N; c *= 2 / N;
    return { amp: Math.hypot(s, c), lag: Math.atan2(-c, s) };
}

ok('the closed-form response IS the solution: RK4 on the column with the FULL insolation gives the same annual wave (no heat capacity is the control)', () => {
    for (const C of [cap.air, cap.sea]) {
        const N = 2000, dt = YEAR * 86400 / N;
        const f = (t, T) => {
            const lam = OMEGA * t, q = 4 * E.dailyInsolation(LAT, Math.asin(Math.sin(rad(OB)) * Math.sin(lam)));
            return (Q * co * (q - H50.mean) - B0 * T) / C;
        };
        let T = 0, t = 0; const last = [];
        for (let y = 0; y < 30; y++) for (let i = 0; i < N; i++) {
            const k1 = f(t, T), k2 = f(t + dt / 2, T + dt / 2 * k1), k3 = f(t + dt / 2, T + dt / 2 * k2), k4 = f(t + dt, T + dt * k3);
            if (y === 29) last.push(T + dt / 2 * k1);               // ≈ T at the step's middle
            T += dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4); t += dt;
        }
        const num = firstHarmonic(last);
        const cf = SE.columnResponse({ F: Q * co * H50.s1, B: B0, C, omega: OMEGA });
        near(num.amp / cf.amp, 1, 5e-3, 'amplitude'); near(num.lag, cf.lag, 5e-3, 'lag');
        const none = SE.columnResponse({ F: Q * co * H50.s1, B: B0, C: 0, omega: OMEGA });
        assert.ok(none.amp / num.amp > 1.1 && num.lag - none.lag > 0.4, 'without the heat capacity the swing is too large and arrives with no delay');
    }
});

ok('the ground is EXACT conduction: a finite-difference half-space under the air column matches (1 + i)·ρc√(κω/2); a slab one skin depth thick does not', () => {
    const F = 100, g = SE.groundAdmittance(OMEGA), k = SE.SEASON.soilKappa, rc = SE.SEASON.soilRhoC;
    const dz = 0.1, nz = 320, dt = 4000, steps = Math.round(YEAR * 86400 / dt);
    const T = new Float64Array(nz); let Ts = 0; const last = [];
    for (let y = 0; y < 14; y++) for (let s = 0; s < steps; s++) {
        const t = (y * steps + s) * dt;
        // the surface node holds the air column and the top half cell of ground
        const flux = rc * k * (T[0] - Ts) / dz;                              // conduction up into the surface node
        const dTs = (F * Math.sin(OMEGA * t) - B0 * Ts + flux) / (cap.air + rc * dz / 2);
        const Tn = new Float64Array(nz);
        for (let i = 0; i < nz; i++) {
            const up = i === 0 ? Ts : T[i - 1], dn = i === nz - 1 ? T[i] : T[i + 1];
            Tn[i] = T[i] + dt * k * (up - 2 * T[i] + dn) / (dz * dz);
        }
        if (y === 13) last.push(Ts);
        Ts += dt * dTs; T.set(Tn);
    }
    const num = firstHarmonic(last);
    const cf = SE.columnResponse({ F, B: B0, C: cap.air, omega: OMEGA, ground: g });
    near(num.amp / cf.amp, 1, 0.02, 'amplitude with the ground'); near(num.lag, cf.lag, 0.03, 'lag with the ground');
    const skin = Math.sqrt(2 * k / OMEGA);
    const slab = SE.columnResponse({ F, B: B0, C: cap.air + rc * skin, omega: OMEGA });
    assert.ok(slab.lag - num.lag > 0.12, `a one-skin-depth slab runs ${((slab.lag - num.lag) / (2 * Math.PI) * YEAR).toFixed(1)} days late`);
    console.log(`MEASURE ground_skin_depth_m ${skin.toFixed(2)}`);
});

ok('Earth, with nothing fitted here: at 50° N land swings far and early, the sea little and late (MEASURED, pinned)', () => {
    const D = E.EBM_CALIBRATION.D0, g = SE.groundAdmittance(OMEGA);
    const land = SE.columnResponse({ F: Q * co * H50.s1, B: B0 + 2 * D, C: cap.air, omega: OMEGA, ground: g });
    const sea = SE.columnResponse({ F: Q * co * H50.s1, B: B0 + 2 * D, C: cap.sea, omega: OMEGA });
    const days = r => r.lag / (2 * Math.PI) * YEAR;
    console.log(`MEASURE earth50_land_half_range_K ${land.amp.toFixed(1)}`);
    console.log(`MEASURE earth50_land_lag_days ${days(land).toFixed(0)}`);
    console.log(`MEASURE earth50_sea_half_range_K ${sea.amp.toFixed(1)}`);
    console.log(`MEASURE earth50_sea_lag_days ${days(sea).toFixed(0)}`);
    near(land.amp, 29.7, 0.5, 'land half-range'); near(days(land), 33, 1.5, 'land lag');
    near(sea.amp, 3.4, 0.2, 'sea half-range'); near(days(sea), 86, 1.5, 'sea lag');
    // the comparison with the real planet is a loose, labelled check — never a tuning target
    const R = SE.EARTH_SEASONS;
    assert.equal(R.verified, false);
    assert.ok(land.amp > R.landHalfRangeK[0] * 0.8 && land.amp < R.landHalfRangeK[1] * 1.3, 'land: the right size');
    assert.ok(sea.amp > R.seaHalfRangeK[0] * 0.6 && sea.amp < R.seaHalfRangeK[1] * 1.3, 'sea: the right size');
    assert.ok(land.amp / sea.amp > 4, 'continentality: land swings several times further than the sea');
});

// A synthetic world: land in the eastern hemisphere, sea in the western.
function world(w = 180, h = 90) {
    const grid = GEO.makeGrid(w, h), ocean = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) ocean[j * w + i] = grid.lon[i] < 0 ? 1 : 0;
    return { width: w, height: h, grid, ocean };
}
const W = world();
const tempAt = (lat) => E.temperatureAt(sol, lat, 0);
const base = { geo: W, tempAt, S: 1, tau: tauEarth, openAlbedo: E.EBM_CALIBRATION.openAlbedo, water: true, D: E.EBM_CALIBRATION.D0, pressureBar: 1, gravity: 9.80665, mu: 29, periodDays: YEAR, radiusKm: 6371, obliquityDeg: OB };
const F = SE.seasonalField(base), F0 = SE.seasonalField({ ...base, mix: false });
const cell = (latDeg, lonDeg) => { const j = Math.round((90 - latDeg) / 180 * W.height - 0.5), i = Math.round((lonDeg + 180) / 360 * W.width - 0.5); return j * W.width + i; };
const half = (f, k) => { const x = SE.yearExtremes(f, k); return (x.hi - x.lo) / 2; };

ok('the field: summer in the north is winter in the south; the interior of a continent swings several times further than mid-ocean', () => {
    assert.equal(F.active, true);
    const kN = cell(50, 90), kS = cell(-50, 90);
    near(SE.anomalyOfCell(F, kN, Math.PI / 2 + 0.6), -SE.anomalyOfCell(F, kS, Math.PI / 2 + 0.6), 0.35, 'antisymmetric about the equator');
    assert.ok(SE.anomalyOfCell(F, kN, Math.PI / 2 + 0.6) > 10, 'northern land is warm after the northern solstice');
    assert.ok(half(F, cell(50, 90)) / half(F, cell(50, -90)) > 4, 'continent vs ocean');
    const s = F.stats;
    assert.ok(s.land.halfRangeK > 3 * s.sea.halfRangeK && s.land.lagDays < s.sea.lagDays, 'the summaries say the same');
    assert.ok(s.maxK > sol.T.reduce((a, b) => Math.max(a, b)) && s.minK < sol.T.reduce((a, b) => Math.min(a, b)), 'the year reaches beyond the annual mean at both ends');
    console.log(`MEASURE synthetic_land_half_range_K ${s.land.halfRangeK.toFixed(1)}`);
    console.log(`MEASURE synthetic_sea_half_range_K ${s.sea.halfRangeK.toFixed(1)}`);
});

ok('the air mixes the coast and leaves the deep interior alone; smoothing keeps a constant field (no mixing is the control)', () => {
    const coastLand = cell(50, 3), coastSea = cell(50, -3), deep = cell(50, 90);
    assert.ok(half(F, coastLand) < 0.8 * half(F0, coastLand), 'a coast’s land is milder than the same land unmixed');
    assert.ok(half(F, coastSea) > 1.5 * half(F0, coastSea), 'the sea off a continent swings more than open ocean');
    near(half(F, deep) / half(F0, deep), 1, 0.04, 'interior, > 3 mixing lengths from any coast (what is left is the latitude profile itself being smoothed)');
    near(half(F0, coastLand) / half(F0, deep), 1, 0.02, 'unmixed, a coast is no different from the interior');
    const ones = new Float32Array(W.width * W.height).fill(7);
    const sm = SE.smoothField(ones, W.grid, W.width, W.height, 0.15);
    for (const v of sm) near(v, 7, 1e-5, 'constant preserved');
    const airless = SE.seasonalField({ ...base, pressureBar: 0 }), airless0 = SE.seasonalField({ ...base, pressureBar: 0, mix: false });
    assert.deepEqual(Array.from(airless.s1.slice(0, 500)), Array.from(airless0.s1.slice(0, 500)), 'no air, nothing mixes');
});

ok('no tilt or a locked planet: no seasons, and the anomaly is exactly 0', () => {
    for (const o of [{ obliquityDeg: 0 }, { locked: true }]) {
        const f = SE.seasonalField({ ...base, ...o });
        assert.equal(f.active, false);
        assert.equal(SE.anomalyAt(f, 0.8, 1.0, 2.0), 0);
    }
});

ok('the linear response is capped where it stops being small, and says how much of the planet that is', () => {
    const f = SE.seasonalField({ ...base, pressureBar: 0, D: 0, tau: 0, water: false, obliquityDeg: 80, tempAt: () => 180 });
    assert.ok(f.stats.cappedShare > 0.05, `capped over ${(100 * f.stats.cappedShare).toFixed(0)} % of the surface`);
    for (let k = 0; k < f.c1.length; k += 37) { const x = SE.yearExtremes(f, k); assert.ok(180 + x.lo > 180 * (1 - SE.SEASON.capShare) - 1e-3, 'never below the cap'); }
    assert.equal(F.stats.cappedShare, 0, 'Earth is nowhere near it');
});

ok('anomalyAt is the cell’s value at a cell centre, and the texture is c1, s1, c2, s2', () => {
    const j = 20, i = 131, k = j * W.width + i, lam = 1.234;
    near(SE.anomalyAt(F, W.grid.lat[j], W.grid.lon[i], lam), SE.anomalyOfCell(F, k, lam), 1e-9, 'centre');
    const t = SE.seasonTexture(F);
    assert.deepEqual([t.data[4 * k], t.data[4 * k + 1], t.data[4 * k + 2], t.data[4 * k + 3]], [F.c1[k], F.s1[k], F.c2[k], F.s2[k]]);
});

ok('the share of the year below freezing, and its shader twin (transliterated back and run)', () => {
    near(SE.frozenShare(273.15, 10), 0.5, 1e-12, 'mean on the freezing point: half the year');
    assert.equal(SE.frozenShare(300, 10), 0); assert.equal(SE.frozenShare(250, 10), 1);
    assert.equal(SE.frozenShare(280, 0), 0); assert.equal(SE.frozenShare(260, 0), 1);
    const js = SE.FROZEN_SHARE_GLSL.replace(/float frozenShare\(float meanK, float ampK, float freezeK\)/, 'return function (meanK, ampK, freezeK)')
        .replace(/acos\(/g, 'Math.acos(').replace(/clamp\(([^,]+), -1\.0, 1\.0\)/, 'Math.max(-1, Math.min(1, $1))');
    const glsl = new Function(js)();
    for (const [m, a] of [[270, 12], [273.15, 1], [290, 30], [240, 5], [280, 0], [260, 0]]) near(glsl(m, a, 273.15), SE.frozenShare(m, a), 1e-12, `(${m}, ${a})`);
});

ok('the stage’s geometry: with the axis tilted toward +X, the star’s declination is sin β sin λ for λ = θ − π/2', () => {
    const ax = SE.axisDirection(OB);
    for (const th of [0, 0.7, 1.9, 3.3, 5.1]) {
        const p = [Math.cos(th), 0, -Math.sin(th)], toStar = p.map(v => -v);
        const sinDec = ax[0] * toStar[0] + ax[1] * toStar[1] + ax[2] * toStar[2];
        near(sinDec, Math.sin(rad(OB)) * Math.sin(SE.solarLongitude(Math.cos(th), Math.sin(th))), 1e-12, `θ ${th}`);
    }
    assert.equal(SE.seasonName(Math.PI / 2).name, 'Northern summer'); assert.equal(SE.seasonName(Math.PI / 2).mark, 'solstice');
    assert.equal(SE.seasonName(-Math.PI / 2 + 0.3).name, 'Northern winter'); assert.equal(SE.seasonName(0.02).mark, 'equinox');
});

ok('the page and the stage read this kernel and carry no copy of it', () => {
    const stage = fs.readFileSync(new URL('../js/exoplanet/stage.js', import.meta.url), 'utf8');
    const page = fs.readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8');
    assert.ok(stage.includes('${FROZEN_SHARE_GLSL}') && !/float frozenShare\(/.test(stage), 'the shader interpolates frozenShare, never retypes it');
    assert.ok(stage.includes('solarLongitude(') && stage.includes('axisDirection('), 'the stage takes its season from the kernel’s geometry');
    for (const banned of ['columnResponse(', 'groundAdmittance(', 'insolationHarmonics(']) assert.ok(!page.includes(banned) && !stage.includes(banned), banned);
    assert.equal(SE.SEASON.verified, false);
});

console.log(`\n${n} checks passed`);
