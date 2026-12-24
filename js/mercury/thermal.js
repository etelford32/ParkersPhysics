/**
 * mercury/thermal.js — the ground's temperature through Mercury's long day,
 * and what happens at the terminator. PURE: no DOM, no three.js, no ambient
 * time. Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * orbit.js gives the INSTANTANEOUS radiative-equilibrium temperature: by day
 * T⁴ ∝ cos z, at night a fixed floor. That is a fair picture of noon and a
 * wrong picture of everything near the terminator: the equilibrium law puts
 * 0 K at the horizon, and it has no memory, so dawn and dusk are mirror
 * images. Real ground stores the day's heat a few centimetres down and
 * gives it back through the night. This kernel computes the surface and
 * subsurface temperature by HEAT FLOW in a regolith column.
 *
 * ── THE COLUMN (one-dimensional, Hayne et al. 2017 for the Moon) ──────────
 * ρ(z) = ρd − (ρd − ρs)·e^(−z/H): a fluffy top layer packing down with depth;
 * contact conductivity rises with ρ between Ks and Kd; the conductivity
 * carries a RADIATIVE term k = kc·[1 + χ(T/350 K)³] (heat crosses the pores
 * as infrared, so hot regolith conducts better than cold, which is what
 * makes the night cooling curve so steep at dusk and so slow before dawn);
 * the heat capacity is the Hemingway et al. 1981 polynomial in T. Mercury's
 * regolith is ASSUMED to be lunar-like, as Vasavada et al. 1999 assumed it.
 * Every number in `REGOLITH` is from memory, `verified` false. A geothermal
 * flux Q comes up from below.
 *
 * ── THE NUMERICS ──────────────────────────────────────────────────────────
 * Finite volumes on a geometric grid (2 mm at the top, ×1.16 per layer, to
 * ~0.8 m — about seven skin depths of the 176-day solar day). Fully
 * implicit in time. The radiation at the surface is solved EXACTLY each
 * step: the tridiagonal system is eliminated from the bottom up, which
 * leaves one scalar equation B·T₀ + εσT₀⁴ = D + F for the surface node,
 * solved by Newton (convex, monotone), then substituted back down. The
 * conductivity and heat capacity are taken at the previous step. Energy is
 * conserved by construction: the interior fluxes telescope, so a column in
 * its periodic steady state radiates exactly what it absorbs plus Q (the
 * gate checks the cycle mean to 1e-3, and that is also the stopping rule of
 * the spin-up).
 *
 * ── THE SUN AT THE TERMINATOR ─────────────────────────────────────────────
 * From Mercury the Sun is a disc 1.4–2.1° across (2.5–3.2 × the Moon's).
 * Near the horizon part of it is set, so the terminator is a band, not a
 * line: `discInsolation` integrates a uniform disc cut by the horizon in
 * closed form (exact for small angles; equal to sin e once the whole disc is
 * up). At the equator that band is ~75 km wide at perihelion. Limb
 * darkening, topography and roughness (which make the real terminator
 * ragged and its temperature patchy) are NOT modelled.
 *
 * ── THE SUN STANDS STILL, THEN BACKS UP ──────────────────────────────────
 * The 3:2 lock fixes the subsolar longitude λ☉ = ν − 1.5·M. Its rate,
 * dλ☉/dt = ν̇ − 1.5n, is normally negative (the Sun moves west), but near
 * perihelion Kepler's ν̇ = n(1 + e cos ν)²/(1 − e²)^{3/2} exceeds 1.5n and
 * the Sun reverses for a few days: at the longitudes on the terminator at
 * perihelion (90° and 270° E) the Sun rises, sets again and rises a second
 * time — a double sunrise (and, on the other side, a double sunset). The
 * reversal bounds are closed form, cos ν = (√(1.5(1 − e²)^{3/2}) − 1)/e
 * (gated), and the thermal model sees the double sunrise in its forcing
 * without being told.
 */

import { R_MERCURY_KM, SOLAR_CONSTANT_1AU, SIGMA_SB, THERMAL, AU_KM, solveKepler, DEG, surfaceTemperatureK } from './orbit.js';

/** Mercury's mean orbit — the same numbers stateAtTrueAnomaly uses. */
export const ORBIT_MEAN = Object.freeze({ a: 0.38709831, e: 0.20563175, periodDays: 87.9691 });
export const SOLAR_DAY_DAYS = 2 * ORBIT_MEAN.periodDays;
const R_SUN_KM = 695700;
/** The coarse clock the spin-up runs on (measured: deep temperature within 0.5 K of a 80-cycle run). */
export const SPIN_UP = Object.freeze({ steps: 240, cycles: 20 });

export const REGOLITH = Object.freeze({
    rhoS: 1100, rhoD: 1800, H: 0.06,              // kg m⁻³, kg m⁻³, m
    Ks: 7.4e-4, Kd: 3.4e-3, chi: 2.7,             // W m⁻¹ K⁻¹, —
    cp: Object.freeze([-3.6125, 2.7431, 2.3616e-3, -1.2340e-5, 8.9093e-9]),   // J kg⁻¹ K⁻¹, polynomial in T
    Q: 0.02,                                       // W m⁻², geothermal
    verified: false,
    source: 'Lunar regolith profile (Hayne et al. 2017, Diviner), heat capacity (Hemingway et al. 1981), Mercury assumed lunar-like as in Vasavada et al. 1999; geothermal 0.02 W m⁻² — from memory',
});

export function heatCapacity(T) {
    const c = REGOLITH.cp, t = Math.max(T, 20);
    return c[0] + t * (c[1] + t * (c[2] + t * (c[3] + t * c[4])));
}
export function conductivity(T, kc) { const x = T / 350; return kc * (1 + REGOLITH.chi * x * x * x); }

/** Node depths, control-volume thicknesses and per-node properties. */
export function makeColumn({ dz0 = 0.002, growth = 1.16, n = 28, props = null } = {}) {
    const z = new Float64Array(n), h = new Float64Array(n - 1), V = new Float64Array(n);
    for (let i = 0; i < n - 1; i++) { h[i] = dz0 * Math.pow(growth, i); z[i + 1] = z[i] + h[i]; }
    for (let i = 0; i < n; i++) V[i] = 0.5 * ((i > 0 ? h[i - 1] : 0) + (i < n - 1 ? h[i] : 0));
    const rho = new Float64Array(n), kc = new Float64Array(n);
    const { rhoS, rhoD, H, Ks, Kd } = REGOLITH;
    for (let i = 0; i < n; i++) {
        rho[i] = props ? props.rho : rhoD - (rhoD - rhoS) * Math.exp(-z[i] / H);
        kc[i] = props ? props.k : Kd - (Kd - Ks) * (rhoD - rho[i]) / (rhoD - rhoS);
    }
    return { n, z, h, V, rho, kc, props };
}

/**
 * One implicit step of the column. T is updated in place.
 * @param F   absorbed flux at the surface (W m⁻²); ignored when `fixedTop` is a number
 * @param fixedTop  a surface temperature to impose (Dirichlet test mode), else null
 * @returns the emitted flux εσT₀⁴ after the step (W m⁻²)
 */
export function stepColumn(col, T, dt, F, { emissivity = THERMAL.emissivity, Q = REGOLITH.Q, fixedTop = null,
    work = null } = {}) {
    const { n, h, V, rho, kc, props } = col;
    const w = work || (col._w ||= { G: new Float64Array(n - 1), C: new Float64Array(n), b: new Float64Array(n), d: new Float64Array(n) });
    const { G, C, b, d } = w;
    for (let i = 0; i < n - 1; i++) {
        const k = props && props.constant ? 0.5 * (kc[i] + kc[i + 1])
            : 0.5 * (conductivity(T[i], kc[i]) + conductivity(T[i + 1], kc[i + 1]));
        G[i] = k / h[i];
    }
    for (let i = 0; i < n; i++) C[i] = rho[i] * (props && props.constant ? props.c : heatCapacity(T[i])) * V[i] / dt;
    // Bottom-up elimination: T_i = (d_i + G_{i-1} T_{i-1}) / b_i
    for (let i = n - 1; i >= 1; i--) {
        let bi = C[i] + G[i - 1] + (i < n - 1 ? G[i] : 0);
        let di = C[i] * T[i] + (i === n - 1 ? Q : 0);
        if (i < n - 1) { bi -= G[i] * G[i] / b[i + 1]; di += G[i] * d[i + 1] / b[i + 1]; }
        b[i] = bi; d[i] = di;
    }
    const es = emissivity * SIGMA_SB;
    if (fixedTop != null) {
        T[0] = fixedTop;
    } else {
        const B = C[0] + G[0] - G[0] * G[0] / b[1];
        const D = C[0] * T[0] + G[0] * d[1] / b[1] + F;
        // g(T) = B T + εσT⁴ − D, convex and increasing: Newton from above converges monotonically.
        let t = Math.max(T[0], Math.pow(Math.max(D, 1e-9) / es, 0.25), D / B);
        for (let k = 0; k < 40; k++) {
            const t3 = t * t * t, g = B * t + es * t3 * t - D, dg = B + 4 * es * t3;
            const nt = t - g / dg;
            if (Math.abs(nt - t) < 1e-10 * t) { t = nt; break; }
            t = nt;
        }
        T[0] = t;
    }
    for (let i = 1; i < n; i++) T[i] = (d[i] + G[i - 1] * T[i - 1]) / b[i];
    const t0 = T[0];
    return es * t0 * t0 * t0 * t0;
}

// ── The Sun's path in a body-fixed column ────────────────────────────────────

/** Mean anomaly (rad, 0..2π) from true anomaly (deg) on the mean orbit. */
export function meanAnomalyFromTrue(nuDeg, e = ORBIT_MEAN.e) {
    const nu = nuDeg * DEG;
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    return ((E - e * Math.sin(E)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
}

/** Orbit + subsolar longitude at mean anomaly M (rad). λ☉ = ν − 1.5 M (deg, 0° E at perihelion). */
export function sunAtMeanAnomaly(M) {
    const { a, e } = ORBIT_MEAN;
    const E = solveKepler(M, e);
    const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
    const rAU = a * (1 - e * Math.cos(E));
    const lonSS = (((nu - 1.5 * M) / DEG) % 360 + 360) % 360;
    return { M, nuDeg: nu / DEG, rAU, lonSS, angRadius: Math.asin(R_SUN_KM / (rAU * AU_KM)) };
}

/** dλ☉/dt in degrees per Earth day at true anomaly ν (negative = the normal westward march). */
export function subsolarRateDegPerDay(nuDeg) {
    const { e, periodDays } = ORBIT_MEAN;
    const n = 360 / periodDays;
    const nuDot = n * Math.pow(1 + e * Math.cos(nuDeg * DEG), 2) / Math.pow(1 - e * e, 1.5);
    return nuDot - 1.5 * n;
}
/** The true anomaly where the Sun stops: cos ν = (√(1.5(1 − e²)^{3/2}) − 1)/e. */
export function retrogradeBoundaryDeg(e = ORBIT_MEAN.e) {
    return Math.acos((Math.sqrt(1.5 * Math.pow(1 - e * e, 1.5)) - 1) / e) / DEG;
}
/** Ground speed of the equatorial terminator (km/h; + = westward, the usual sense). */
export function terminatorSpeedKmh(nuDeg) {
    return -subsolarRateDegPerDay(nuDeg) * DEG * R_MERCURY_KM / 24;
}

/**
 * Effective sin(elevation) of a uniform solar disc of angular radius a whose
 * centre stands at elevation e (radians). Exact for small a (the disc is a
 * flat circle cut by the horizon): with h = e/a ∈ [−1, 1],
 *   ∫ sin(elev) dA / (πa²) = a·[h·(acos(−h) + h√(1−h²)) + ⅔(1 − h²)^{3/2}]/π.
 * Above the horizon by more than a it is sin e; below by more than a, 0.
 */
export function discInsolation(e, a) {
    if (e >= a) return Math.sin(e);
    if (e <= -a) return 0;
    const h = e / a, s = Math.sqrt(1 - h * h);
    return a * (h * (Math.acos(-h) + h * s) + (2 / 3) * s * s * s) / Math.PI;
}
/** The fraction of the solar disc above the horizon. */
export function discVisibleFraction(e, a) {
    if (e >= a) return 1; if (e <= -a) return 0;
    const h = e / a; return (Math.acos(-h) + h * Math.sqrt(1 - h * h)) / Math.PI;
}

/** The Sun table every column shares: one row per step of the solar day. */
export function sunTable(steps) {
    const rows = new Array(steps);
    for (let s = 0; s < steps; s++) {
        const M = 4 * Math.PI * s / steps;          // two orbits = one solar day
        rows[s] = sunAtMeanAnomaly(M % (2 * Math.PI));
        rows[s].M2 = M;
        // λ☉ continues across the second orbit with +180°: the 3:2 lock
        rows[s].lonSS = ((((rows[s].nuDeg - 1.5 * M / DEG) % 360) + 360) % 360);
    }
    return rows;
}

/** Absorbed flux on a column at (lat, body lon) for one Sun row. */
export function absorbedFlux(latDeg, lonDeg, row, { point = false, albedo = THERMAL.bondAlbedo } = {}) {
    const cz = Math.cos(latDeg * DEG) * Math.cos((lonDeg - row.lonSS) * DEG);
    const e = Math.asin(Math.max(-1, Math.min(1, cz)));
    const mu = point ? Math.max(0, cz) : discInsolation(e, row.angRadius);
    return SOLAR_CONSTANT_1AU / (row.rAU * row.rAU) * (1 - albedo) * mu;
}

/**
 * Run one column (lat, body lon) to its periodic steady state.
 * @returns { Ts: Float32Array(steps) surface T over the last solar day,
 *            F: the absorbed flux, cycles, imbalance, T: final profile, record }
 * `record` (optional): { every } stores the full profile every N steps.
 */
export function runColumn(latDeg, lonDeg, { steps = 1440, sun = null, col = null, maxCycles = 8,
    tol = 2e-4, record = null, point = false, Q = REGOLITH.Q, spinSteps = SPIN_UP.steps, spinCycles = SPIN_UP.cycles,
    flux = null } = {}) {
    // `flux(row, phase)` (optional): the absorbed flux for a Sun row at a fraction `phase` of the
    // solar day — slope-thermal.js drives a tilted, shadowed facet through it. Omitted, the column
    // is level ground, exactly as before.
    const fluxOf = flux || ((row) => absorbedFlux(latDeg, lonDeg, row, { point }));
    sun ||= sunTable(steps);
    col ||= makeColumn();
    const dt = SOLAR_DAY_DAYS * 86400 / steps;
    const F = new Float64Array(steps);
    let Fmean = 0;
    for (let s = 0; s < steps; s++) { F[s] = fluxOf(sun[s], s / steps); Fmean += F[s]; }
    Fmean /= steps;
    const es = THERMAL.emissivity * SIGMA_SB;
    const T = new Float64Array(col.n).fill(Math.max(60, 0.95 * Math.pow((Fmean + Q) / es, 0.25)));
    // Spin-up on a coarse clock: the slow mode is the deep column's mean temperature,
    // which relaxes over many solar days; implicit steps make a coarse day cheap.
    if (spinCycles > 0) {
        const sunC = sunTable(spinSteps), dtC = SOLAR_DAY_DAYS * 86400 / spinSteps;
        const FC = sunC.map((r, s) => fluxOf(r, s / spinSteps));
        for (let c = 0; c < spinCycles; c++) for (let s = 0; s < spinSteps; s++) stepColumn(col, T, dtC, FC[s], { Q });
    }
    const Ts = new Float32Array(steps);
    const rec = record ? [] : null;
    let cycles = 0, imbalance = Infinity;
    while (cycles < maxCycles) {
        let emit = 0;
        const recording = rec && (cycles + 1 >= 2);
        for (let s = 0; s < steps; s++) {
            emit += stepColumn(col, T, dt, F[s], { Q });
            Ts[s] = T[0];
            if (recording && s % record.every === 0) rec[s / record.every] = Float32Array.from(T);
        }
        cycles++;
        imbalance = (Fmean + Q - emit / steps) / Math.max(Fmean + Q, 1e-9);
        if (cycles >= 2 && Math.abs(imbalance) < tol) break;
    }
    return { latDeg, lonDeg, Ts, F, Fmean, cycles, imbalance, T: Float64Array.from(T), record: rec, z: col.z, steps };
}

// ── The global field ─────────────────────────────────────────────────────────

/**
 * Surface temperature over one solar day for a lattice of columns.
 * Longitudes span 0–180° E only: by the 3:2 lock, the column at λ + 180°
 * lives the same day one orbit later, T(λ + 180°, τ) = T(λ, τ + P).
 * Latitudes are folded (the obliquity, 0.03°, is ignored), so N = S.
 * `lonSSu` is the subsolar longitude UNWRAPPED (continuous) over the day —
 * the lookup needs it to interpolate between columns along the Sun's path.
 */
export function computeThermalField({ lats = [0, 10, 20, 30, 40, 50, 60, 70, 80, 88], lonStep = 15, steps = 720 } = {}) {
    const sun = sunTable(steps);
    const lons = []; for (let l = 0; l < 180; l += lonStep) lons.push(l);
    const Ts = new Float32Array(lats.length * lons.length * steps);
    let worst = 0, cyc = 0;
    lats.forEach((la, i) => lons.forEach((lo, j) => {
        const r = runColumn(la, lo, { steps, sun });
        Ts.set(r.Ts, (i * lons.length + j) * steps);
        worst = Math.max(worst, Math.abs(r.imbalance)); cyc = Math.max(cyc, r.cycles);
    }));
    const lonSSu = new Float64Array(steps);
    for (let s = 0; s < steps; s++) lonSSu[s] = sun[s].nuDeg - 1.5 * sun[s].M2 / DEG;
    for (let s = 1; s < steps; s++) { while (lonSSu[s] - lonSSu[s - 1] > 180) lonSSu[s] -= 360; while (lonSSu[s] - lonSSu[s - 1] < -180) lonSSu[s] += 360; }
    return { lats: Float32Array.from(lats), lons: Float32Array.from(lons), steps, Ts, lonSSu, worstImbalance: worst, maxCycles: cyc };
}

/** Unwrapped subsolar longitude at a fractional step (periodic: −360° per solar day). */
function lonSSat(field, s) {
    const { steps, lonSSu } = field;
    const k = Math.floor(s / steps), r = s - k * steps, i0 = Math.floor(r), t = r - i0;
    const a = lonSSu[i0], b = i0 + 1 < steps ? lonSSu[i0 + 1] : lonSSu[0] - 360;
    return a + (b - a) * t - 360 * k;
}
/**
 * The step nearest s0 at which the unwrapped subsolar longitude equals
 * `target`. λ☉ is linear between table rows, so each piece is solved
 * exactly, visiting pieces outward from the one that holds s0. Near a
 * stationary Sun the target can sit just beyond the turning point and never
 * be reached nearby; then the moment of closest approach within the search
 * window is used (that is when the column was nearest to that hour angle).
 */
export function stepWhereSunAt(field, s0, target, window = Math.round(field.steps / 4)) {
    const a0 = Math.floor(s0);
    let best = null, bestD = Infinity, close = s0, closeF = Infinity;
    for (let k = 0; k <= 2 * window; k++) {
        const j = k === 0 ? 0 : (k % 2 ? (k + 1) / 2 : -k / 2);
        const a = a0 + j;
        if (Math.abs(j) - 1 > bestD) break;
        const fa = lonSSat(field, a) - target, fb = lonSSat(field, a + 1) - target;
        if (Math.abs(fa) < closeF) { closeF = Math.abs(fa); close = a; }
        if (fa === 0 || (fa < 0) !== (fb < 0)) {
            const x = fa === 0 ? a : a + fa / (fa - fb);
            const d = Math.abs(x - s0);
            if (d < bestD) { bestD = d; best = x; }
        }
    }
    return best ?? close;
}
function rAtStep(steps, s) {
    const M = (((4 * Math.PI * s / steps) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const E = solveKepler(M, ORBIT_MEAN.e);
    return ORBIT_MEAN.a * (1 - ORBIT_MEAN.e * Math.cos(E));
}
function sampleColumn(field, li, j, s) {
    const { steps, Ts, lons } = field;
    const base = (li * lons.length + j) * steps;
    const r = ((s % steps) + steps) % steps, i0 = Math.floor(r), t = r - i0;
    return Ts[base + i0] * (1 - t) + Ts[base + (i0 + 1) % steps] * t;
}

/**
 * Surface temperature from the field at latitude, body longitude (deg E) and
 * solar-day phase τ ∈ [0, 1) (two orbits; 0 = a perihelion with the Sun over 0° E).
 * Between two columns it interpolates at the SAME HOUR ANGLE, not the same
 * instant: neighbouring columns at one instant are at different local
 * times, and blending them would smear the terminator across the column
 * spacing. Each column is read at the moment the Sun stood where it stands
 * now relative to the point asked for (the nearest such moment — near
 * perihelion the Sun backs up and there can be several), and on the day
 * side rescaled by T ∝ r^−½ to the Sun's distance now, because near
 * perihelion that moment can be two weeks away (measured: 48 K at 20° N,
 * 37° E two days after perihelion without it).
 */
export function fieldTemperature(field, latDeg, lonDeg, phase) {
    const { lats, lons, steps } = field;
    const nLo = lons.length, step = lons[1] - lons[0], nV = 2 * nLo;
    const s0 = ((((phase % 1) + 1) % 1)) * steps;
    const L = lonSSat(field, s0);
    const lon = ((lonDeg % 360) + 360) % 360;
    const c0 = Math.floor(lon / step) % nV, c1 = (c0 + 1) % nV;
    const D0 = lon - c0 * step, D1 = D0 - step;
    const la = Math.min(Math.abs(latDeg), lats[lats.length - 1]);
    let i = 0; while (i < lats.length - 2 && la > lats[i + 1]) i++;
    const ti = Math.max(0, Math.min(1, (la - lats[i]) / (lats[i + 1] - lats[i])));
    // On the day side the matched moment can be days from now (the Sun is slow near
    // perihelion), at another distance from the Sun: rescale by T ∝ r^−½ there.
    const h = ((lon - L) % 360 + 540) % 360 - 180;
    const day = Math.max(0, Math.min(1, 0.5 + 20 * Math.cos(h * DEG)));
    const r0 = rAtStep(steps, s0);
    const colAt = (c, D) => {
        const sStar = stepWhereSunAt(field, s0, L - D);
        const j = c % nLo, off = c >= nLo ? steps / 2 : 0;
        const k = day > 0 ? Math.pow(rAtStep(steps, sStar) / r0, 0.5 * day) : 1;
        return (li) => sampleColumn(field, li, j, sStar + off) * k;
    };
    const A = colAt(c0, D0), B = colAt(c1, D1), tj = D0 / step;
    const v = (li) => A(li) * (1 - tj) + B(li) * tj;
    return v(i) * (1 - ti) + v(i + 1) * ti;
}

/** Solar-day phase for an orbit position: the MSO field depends only on M (see header). */
export function phaseFromMeanAnomaly(M) { return (((M / (4 * Math.PI)) % 1) + 1) % 1; }

/**
 * The field on the page's MSO grid (lat-major; longitude = local hour angle,
 * + toward dusk), at mean anomaly M. Body longitude = λ☉ + h.
 */
export function msoTemperatures(field, M, nLat, nLon) {
    const sun = sunAtMeanAnomaly(M);
    const ph = phaseFromMeanAnomaly(M);
    const out = new Float64Array(nLat * nLon);
    for (let i = 0; i < nLat; i++) {
        const lat = -90 + 180 * (i + 0.5) / nLat;
        for (let j = 0; j < nLon; j++) {
            const h = -180 + 360 * (j + 0.5) / nLon;
            out[i * nLon + j] = fieldTemperature(field, lat, sun.lonSS + h, ph);
        }
    }
    return out;
}

// ── The terminator up close ──────────────────────────────────────────────────

/**
 * A lander on the equator at the dawn and at the dusk terminator at orbit
 * position M: the ground's temperature through the local sunrise/sunset,
 * from a fine column (default 11 520 steps a solar day ≈ 22 min).
 * Returns times in Earth days relative to now, the surface T, the
 * instantaneous-equilibrium T for the same Sun, the Sun's disc fraction up.
 */
export function terminatorCrossings(M, { steps = 11520, windowDays = 6 } = {}) {
    const sun = sunTable(steps);
    const now = sunAtMeanAnomaly(M);
    const ph = phaseFromMeanAnomaly(M);
    const sNow = Math.round(ph * steps) % steps;
    const dtDays = SOLAR_DAY_DAYS / steps;
    const half = Math.round(windowDays / dtDays);
    const out = {};
    for (const [side, h] of [['dawn', -90], ['dusk', 90]]) {
        const lon = ((now.lonSS + h) % 360 + 360) % 360;
        const r = runColumn(0, lon, { steps, sun });
        const t = [], T = [], Teq = [], up = [];
        let maxRate = 0;
        for (let k = -half; k <= half; k++) {
            const s = ((sNow + k) % steps + steps) % steps;
            const row = sun[s];
            const cz = Math.cos((lon - row.lonSS) * DEG);
            const e = Math.asin(Math.max(-1, Math.min(1, cz)));
            t.push(k * dtDays); T.push(r.Ts[s]);
            Teq.push(surfaceTemperatureK(cz, row.rAU));
            up.push(discVisibleFraction(e, row.angRadius));
            if (k > -half) maxRate = Math.max(maxRate, Math.abs(T[T.length - 1] - T[T.length - 2]) / (dtDays * 24));
        }
        out[side] = { lonDeg: lon, t, T, Teq, up, nowT: r.Ts[sNow], maxRateKPerHour: maxRate, imbalance: r.imbalance };
    }
    const speed = terminatorSpeedKmh(now.nuDeg);
    out.speedKmh = speed;
    out.bandKm = 2 * now.angRadius * R_MERCURY_KM;
    return out;
}

/**
 * Below the ground: a column at (lat, lon) run with its profile recorded,
 * reduced to the daily min / max / mean with depth and the profiles at the
 * local dawn, noon and dusk.
 */
export function depthProfiles(latDeg, lonDeg, { steps = 2880, every = 4 } = {}) {
    const sun = sunTable(steps);
    const r = runColumn(latDeg, lonDeg, { steps, sun, record: { every } });
    const n = r.z.length;
    const min = new Float64Array(n).fill(Infinity), max = new Float64Array(n).fill(-Infinity), mean = new Float64Array(n);
    r.record.forEach(p => { for (let i = 0; i < n; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); mean[i] += p[i] / r.record.length; } });
    const at = (hDeg) => {   // first step where the local hour angle crosses h (the first noon/dawn/dusk of the day)
        let best = 0, bd = 1e9;
        for (let k = 0; k < r.record.length; k++) {
            const row = sun[k * every];
            const d = Math.abs(((lonDeg - row.lonSS - hDeg) % 360 + 540) % 360 - 180);
            if (d < bd) { bd = d; best = k; }
        }
        return Array.from(r.record[best]);
    };
    return { z: Array.from(r.z), min: Array.from(min), max: Array.from(max), mean: Array.from(mean),
        dawn: at(-89), noon: at(0), dusk: at(89), imbalance: r.imbalance };
}

/**
 * A day at one place: surface T against local time for a column, from the
 * field, folded so local noon is in the middle. Hour angle h ∈ [−180, 180).
 * Mercury's solar day has ONE noon per column, but at the warm-pole
 * longitudes the Sun's reversal makes the hour angle non-monotonic in time;
 * this returns samples in TIME order with their hour angle, so a double
 * sunrise shows as a loop.
 */
export function dayAtPlace(field, latDeg, lonDeg, { samples = 720 } = {}) {
    const out = [];
    for (let k = 0; k < samples; k++) {
        const ph = k / samples;
        const row = sunAtMeanAnomaly((4 * Math.PI * ph) % (2 * Math.PI));
        const lonSS = (((row.nuDeg - 1.5 * 4 * Math.PI * ph / DEG) % 360) + 360) % 360;
        const h = (((lonDeg - lonSS) % 360) + 540) % 360 - 180;
        const cz = Math.cos(latDeg * DEG) * Math.cos(h * DEG);
        const Teq = surfaceTemperatureK(cz, row.rAU);
        out.push({ phase: ph, days: ph * SOLAR_DAY_DAYS, h, T: fieldTemperature(field, latDeg, lonDeg, ph), Teq, rAU: row.rAU });
    }
    return out;
}

/** Sunrise events (horizon crossings of the disc centre, upward) at an equatorial longitude over one solar day. */
export function sunrisesAt(lonDeg, { steps = 20000 } = {}) {
    const ev = [];
    let prev = null;
    for (let s = 0; s <= steps; s++) {
        const M = 4 * Math.PI * s / steps;
        const row = sunAtMeanAnomaly(M % (2 * Math.PI));
        const lonSS = row.nuDeg - 1.5 * M / DEG;
        const cz = Math.cos((lonDeg - lonSS) * DEG);
        if (prev != null && prev <= 0 && cz > 0) ev.push({ kind: 'rise', days: s / steps * SOLAR_DAY_DAYS, nuDeg: ((row.nuDeg % 360) + 360) % 360 });
        if (prev != null && prev > 0 && cz <= 0) ev.push({ kind: 'set', days: s / steps * SOLAR_DAY_DAYS, nuDeg: ((row.nuDeg % 360) + 360) % 360 });
        prev = cz;
    }
    return ev;
}
