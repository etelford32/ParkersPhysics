// js/exoplanet/seasons.js — the year on a tilted planet: how far the surface
// temperature swings, where, and how late (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-seasons.mjs` checks it.
//
// The energy-balance model (ebm.js) gives the ANNUAL-MEAN temperature, which
// is the same over land and sea at one latitude. What makes a continent's
// climate different from the ocean beside it is the YEAR: land holds little
// heat and follows the Sun, water holds a lot and barely moves. This module
// computes that — the seasonal anomaly about the annual mean — per cell of
// the geology grid.
//
// THE MODEL (linear, about the EBM's steady state):
//
//     C dT′/dt = (1 − α)·Q·q′(λ) − B·T′ − G(t)
//
//   q′(λ)  the daily-mean insolation's departure from its annual mean at
//          this latitude, kept to its FIRST TWO harmonics in solar longitude
//          λ (measured from the northern spring equinox): a₁ sin λ (one
//          summer, one winter) and a₂ cos 2λ (two summers a year — it
//          dominates in the tropics, and everywhere at high tilt). By
//          symmetry about the solstices the cos λ and sin 2λ parts are zero
//          (gated). The insolation is ebm.js `dailyInsolation`, the one copy.
//   B      dOLR/dT of the page's own grey greenhouse, 4σT³/(1 + ¾τ), at the
//          cell's annual mean, PLUS what the EBM's transport removes from a
//          planetary-scale anomaly: its operator d/dx[D(1−x²)d/dx] has the
//          Legendre eigenvalues −n(n+1)D, so the antisymmetric annual
//          pattern (≈P₁) is damped by 2D and the symmetric semi-annual one
//          (≈P₂) by 6D. An approximation (the patterns are only roughly
//          P₁ and P₂), stated.
//   C      the heat capacity of the column that takes part in a year:
//            air    c_p·p/g — DERIVED from the pressure and gravity;
//            sea    air + a mixed layer of `SEASON.mixedLayerM` of water
//                   (ASSUMED depth);
//            land   air + the ground, and the ground is not a capacity at
//                   all: heat CONDUCTS into it. For a half-space driven at
//                   frequency ω the surface flux is ρc√(κω/2)·(1 + i)·T′ —
//                   exact — so the ground adds the same number to the
//                   damping and to ωC. The gate integrates the conduction
//                   equation and compares; treating the ground as a slab
//                   one skin depth thick is its negative control.
//            sea ice (annual mean below ebm.js ICE's step) is treated as
//                   land: the water under it is insulated. Stated.
//   The solution for a forcing F·sin(kλ) is F/|Z|·sin(kλ − φ) with
//   Z = (B + g√k) + i(kωC + g√k), φ = arg Z — gated against a direct RK4
//   integration of the equation with the FULL (not two-harmonic) insolation.
//
// THE AIR MIXES IT. A coast is not a wall: the air carries the sea's mild
// year inland and the land's harsh one out to sea. The four coefficient
// fields are smoothed with a Gaussian of `SEASON.airMixKm` (ASSUMED) in true
// distance; an airless planet is not smoothed. Deep interiors are untouched
// (gated), coasts are moderated (gated).
//
// WHAT COMES OUT ON THE CALIBRATED EARTH, with nothing fitted here (the gate
// pins these as MEASURED, never as targets): at 50° N a continental interior
// swings ±29.7 K and lags the solstice by 33 days; open ocean ±3.4 K, 86
// days late. The real numbers (from memory, `EARTH_SEASONS.verified: false`)
// are about ±15–25 K / ~30 days (±30 K in Siberia) and ±3–5 K / ~75 days —
// so the land's swing here is at the top of the real range: the model has no
// clouds, snow or soil moisture to soften a continental year. Not tuned.
//
// WHAT IT IS NOT: time is taken as uniform in λ (a circular orbit — an
// eccentric orbit's own distance seasons are not modelled); the ice line
// does not move with the year in the ALBEDO (the anomaly sees the annual
// mean's ice), so there is no seasonal ice-albedo feedback; no monsoons, no
// winds, no ocean currents; the response is LINEAR, so where the swing would
// exceed `SEASON.capShare` of the mean temperature (the airless poles of a
// highly tilted world) it is capped and counted (`stats.cappedShare`). A
// tidally locked planet has no seasons here (its tilt is taken as zero).

import { SIGMA, S0, ICE, dailyInsolation } from './ebm.js';

export const SEASON = Object.freeze({
    mixedLayerM: 50,          // m — ocean layer that follows the year (Earth: 20–200 m)
    waterRhoC: 4.1e6,         // J m⁻³ K⁻¹ — sea water (1025 kg m⁻³ × 3990 J kg⁻¹ K⁻¹)
    soilRhoC: 2.0e6,          // J m⁻³ K⁻¹ — soil / rock
    soilKappa: 1.0e-6,        // m² s⁻¹ — thermal diffusivity of soil / rock
    airMixKm: 800,            // km — how far the air carries a seasonal anomaly
    cpAir: 1004, cpCO2: 850,  // J kg⁻¹ K⁻¹ — the same split geology.js lapseRate uses (μ ≥ 40 ⇒ CO₂)
    capShare: 0.7,            // the linear response is capped at this share of the mean temperature
    verified: false,
    basis: 'textbook orders of magnitude, written from memory; the mixed-layer depth and the mixing length are assumptions',
});

/** What the real Earth does, for comparison only — from memory, never a target. */
export const EARTH_SEASONS = Object.freeze({
    landHalfRangeK: [15, 25], landLagDays: [25, 40], seaHalfRangeK: [3, 5], seaLagDays: [60, 90],
    latitudeDeg: 50, verified: false, basis: 'mid-latitude continental interiors vs open ocean, recalled',
});

export const DAY_S = 86400;

/**
 * The year's insolation at one latitude, in units of the global mean S/4:
 * q(λ) ≈ mean + s1·sin λ + c2·cos 2λ. `c1` and `s2` are returned so the gate
 * can see they vanish.
 */
export function insolationHarmonics(latRad, obliquityDeg, n = 360) {
    const beta = obliquityDeg * Math.PI / 180;
    let m = 0, s1 = 0, c1 = 0, c2 = 0, s2 = 0;
    for (let k = 0; k < n; k++) {
        const lam = 2 * Math.PI * (k + 0.5) / n;
        const q = 4 * dailyInsolation(latRad, Math.asin(Math.sin(beta) * Math.sin(lam)));
        m += q; s1 += q * Math.sin(lam); c1 += q * Math.cos(lam); c2 += q * Math.cos(2 * lam); s2 += q * Math.sin(2 * lam);
    }
    return { mean: m / n, s1: 2 * s1 / n, c1: 2 * c1 / n, c2: 2 * c2 / n, s2: 2 * s2 / n };
}

/**
 * Steady response of one column to a forcing F·sin(kλ), λ = ωt:
 * amplitude (K) and lag (radians of kλ). `ground` is g = ρc√(κω/2) at the
 * fundamental (W m⁻² K⁻¹); the k-th harmonic sees g√k.
 */
export function columnResponse({ F, B, C, omega, ground = 0, k = 1 }) {
    const gk = ground * Math.sqrt(k);
    const re = B + gk, im = k * omega * C + gk;
    return { amp: F / Math.hypot(re, im), lag: Math.atan2(im, re) };
}

/** The ground's admittance at the fundamental, ρc√(κω/2) (W m⁻² K⁻¹). */
export const groundAdmittance = omega => SEASON.soilRhoC * Math.sqrt(SEASON.soilKappa * omega / 2);

/** Areal heat capacities (J m⁻² K⁻¹) of the air column and of air + mixed layer. */
export function heatCapacities({ pressureBar, gravity, mu = 29 }) {
    const cp = mu >= 40 ? SEASON.cpCO2 : SEASON.cpAir;
    const air = pressureBar > 0 && gravity > 0 ? cp * pressureBar * 1e5 / gravity : 0;
    return { air, sea: air + SEASON.waterRhoC * SEASON.mixedLayerM };
}

/** The share of the year a place is below `freezeK`, from its mean and its swing (first harmonic). */
export function frozenShare(meanK, ampK, freezeK = 273.15) {
    if (!(ampK > 0)) return meanK < freezeK ? 1 : 0;
    return Math.acos(Math.max(-1, Math.min(1, (meanK - freezeK) / ampK))) / Math.PI;
}
/** `frozenShare` for the shader (scalar arithmetic only — the gate transliterates it back). */
export const FROZEN_SHARE_GLSL = `
float frozenShare(float meanK, float ampK, float freezeK) {
  if (ampK <= 0.0) return meanK < freezeK ? 1.0 : 0.0;
  return acos(clamp((meanK - freezeK) / ampK, -1.0, 1.0)) / 3.141592653589793;
}`;

/**
 * THE STAGE'S GEOMETRY, in one place. The planet's spin axis is drawn tilted
 * toward +X: axis = (sin β, cos β, 0), with the orbit in the XZ plane and the
 * planet at (cos θ, 0, −sin θ)·r. The star's declination is then
 * sin δ = axis·(planet → star) = −sin β cos θ, which is sin β sin λ for
 * λ = θ − π/2 (gated). `orbitX`, `orbitY` are orbitPosition's x and y.
 */
export const axisDirection = obliquityDeg => { const b = obliquityDeg * Math.PI / 180; return [Math.sin(b), Math.cos(b), 0]; };
export const solarLongitude = (orbitX, orbitY) => Math.atan2(orbitY, orbitX) - Math.PI / 2;
/** Names for a solar longitude (northern hemisphere). */
export function seasonName(lambda) {
    const d = ((lambda * 180 / Math.PI) % 360 + 360) % 360;
    const names = ['Northern spring', 'Northern summer', 'Northern autumn', 'Northern winter'];
    const marks = ['equinox', 'solstice', 'equinox', 'solstice'];
    const q = Math.floor(((d + 45) % 360) / 90);
    return { lsDeg: d, name: names[q], mark: Math.abs(((d + 45) % 90) - 45) < 4 ? marks[q] : null };
}

// Gaussian smoothing of a field on the lat/lon grid in TRUE distance:
// along each row with σ = L/(R cos φ), then along each column with σ = L/R.
// Weights are renormalised, so a constant field is unchanged (gated).
export function smoothField(f, grid, width, height, sigmaRad) {
    if (!(sigmaRad > 0)) return f;
    const dLon = 2 * Math.PI / width, dLat = Math.PI / height;
    const tmp = new Float32Array(f.length), out = new Float32Array(f.length);
    for (let j = 0; j < height; j++) {
        const sc = sigmaRad / (Math.max(Math.cos(grid.lat[j]), 1e-3) * dLon);        // σ in cells
        const row = j * width;
        if (sc > width / 4) {                                                        // near a pole: the whole circle
            let m = 0; for (let i = 0; i < width; i++) m += f[row + i];
            m /= width; for (let i = 0; i < width; i++) tmp[row + i] = m;
            continue;
        }
        const R = Math.max(1, Math.ceil(3 * sc)), w = new Float64Array(R + 1);
        let ws = 0; for (let d = 0; d <= R; d++) { w[d] = Math.exp(-0.5 * (d / sc) ** 2); ws += d ? 2 * w[d] : w[d]; }
        for (let i = 0; i < width; i++) {
            let s = w[0] * f[row + i];
            for (let d = 1; d <= R; d++) s += w[d] * (f[row + ((i + d) % width)] + f[row + ((i - d + width) % width)]);
            tmp[row + i] = s / ws;
        }
    }
    const sc = sigmaRad / dLat, R = Math.max(1, Math.ceil(3 * sc)), w = new Float64Array(R + 1);
    for (let d = 0; d <= R; d++) w[d] = Math.exp(-0.5 * (d / sc) ** 2);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        let s = 0, ws = 0;
        for (let d = -R; d <= R; d++) {
            const jj = j + d; if (jj < 0 || jj >= height) continue;
            const ww = w[Math.abs(d)] * grid.area[jj];                               // true area: rows near a pole count for less
            s += ww * tmp[jj * width + i]; ws += ww;
        }
        out[j * width + i] = s / ws;
    }
    return out;
}

/**
 * The seasonal anomaly on the geology grid.
 *
 *   geo        { width, height, grid: { lat, lon, area }, ocean } (geology.js)
 *   tempAt     the annual-mean temperature (lat, lon) → K, height included
 *   S, tau, openAlbedo, water, D   the climate's own inputs (ebm.js)
 *   pressureBar, gravity, mu, periodDays, radiusKm, obliquityDeg, locked
 *
 * Returns { active, c1, s1, c2, s2 } with
 *   T′(λ) = c1·cos λ + s1·sin λ + c2·cos 2λ + s2·sin 2λ   (K, row 0 = north)
 * and `stats`. `mix: false` skips the air's smoothing (the gate's control).
 */
export function seasonalField({
    geo, tempAt, S, tau = 0, openAlbedo = 0.3, water = true, D = 0,
    pressureBar = 0, gravity = 9.80665, mu = 29, periodDays, radiusKm = 6371,
    obliquityDeg = 0, locked = false, mix = true,
}) {
    const { width, height, grid } = geo;
    const n = width * height;
    const out = { active: false, width, height, c1: new Float32Array(n), s1: new Float32Array(n), c2: new Float32Array(n), s2: new Float32Array(n), obliquityDeg, periodDays, stats: null };
    if (locked || !(obliquityDeg > 0) || !(periodDays > 0) || !(S > 0)) return out;
    const omega = 2 * Math.PI / (periodDays * DAY_S);
    const cap = heatCapacities({ pressureBar, gravity, mu });
    const g = groundAdmittance(omega);
    const gh = 1 + 0.75 * tau, Q = S * S0 / 4;
    let capped = 0;
    for (let j = 0; j < height; j++) {
        const lat = grid.lat[j];
        const h = insolationHarmonics(lat, obliquityDeg, 180);
        for (let i = 0; i < width; i++) {
            const k = j * width + i;
            const Tm = tempAt(lat, grid.lon[i]);
            const B = 4 * SIGMA * Tm ** 3 / gh;
            const open = 0.5 * (1 + Math.tanh((Tm - ICE.centreK) / ICE.widthK));     // 1 = not iced over
            const co = 1 - (water ? ICE.albedo + (openAlbedo - ICE.albedo) * open : openAlbedo);
            const sea = geo.ocean[k] ? open : 0;                                     // open water's share of the cell
            let c1 = 0, s1 = 0, c2 = 0, s2 = 0;
            for (const [share, C, ground] of [[sea, cap.sea, 0], [1 - sea, cap.air, g]]) {
                if (!(share > 0)) continue;
                const r1 = columnResponse({ F: Q * co * h.s1, B: B + 2 * D, C, omega, ground, k: 1 });
                const r2 = columnResponse({ F: Q * co * h.c2, B: B + 6 * D, C, omega, ground, k: 2 });
                // F sin(λ) → A sin(λ − φ);  F cos(2λ) → A cos(2λ − φ)
                s1 += share * r1.amp * Math.cos(r1.lag); c1 -= share * r1.amp * Math.sin(r1.lag);
                c2 += share * r2.amp * Math.cos(r2.lag); s2 += share * r2.amp * Math.sin(r2.lag);
            }
            const a = Math.hypot(c1, s1) + Math.hypot(c2, s2), lim = SEASON.capShare * Tm;
            if (a > lim) { const f = lim / a; c1 *= f; s1 *= f; c2 *= f; s2 *= f; capped += grid.area[j]; }
            out.c1[k] = c1; out.s1[k] = s1; out.c2[k] = c2; out.s2[k] = s2;
        }
    }
    if (mix && pressureBar > 0) {
        const sig = SEASON.airMixKm / radiusKm;
        for (const key of ['c1', 's1', 'c2', 's2']) out[key] = smoothField(out[key], grid, width, height, sig);
    }
    out.active = true;
    out.stats = seasonStats(out, geo, tempAt, capped);
    return out;
}

/** The anomaly (K) at one cell index for a solar longitude. */
export const anomalyOfCell = (f, k, lambda) => f.c1[k] * Math.cos(lambda) + f.s1[k] * Math.sin(lambda) + f.c2[k] * Math.cos(2 * lambda) + f.s2[k] * Math.sin(2 * lambda);

/** The anomaly (K) at any lat/lon (bilinear on the grid) for a solar longitude; 0 when there are no seasons. */
export function anomalyAt(f, lat, lon, lambda) {
    if (!f || !f.active) return 0;
    const { width, height } = f;
    const fy = (Math.PI / 2 - lat) / Math.PI * height - 0.5, fx = (lon + Math.PI) / (2 * Math.PI) * width - 0.5;
    const j0 = Math.max(0, Math.min(height - 1, Math.floor(fy))), j1 = Math.min(height - 1, j0 + 1), ty = Math.max(0, Math.min(1, fy - j0));
    const i0 = ((Math.floor(fx) % width) + width) % width, i1 = (i0 + 1) % width, tx = fx - Math.floor(fx);
    const v = (j, i) => anomalyOfCell(f, j * width + i, lambda);
    return (1 - ty) * ((1 - tx) * v(j0, i0) + tx * v(j0, i1)) + ty * ((1 - tx) * v(j1, i0) + tx * v(j1, i1));
}

/** Warmest and coldest anomaly of the year at one cell, and when (24 samples of λ). */
export function yearExtremes(f, k) {
    let hi = -Infinity, lo = Infinity, lamHi = 0, lamLo = 0;
    for (let m = 0; m < 24; m++) {
        const lam = 2 * Math.PI * m / 24, a = anomalyOfCell(f, k, lam);
        if (a > hi) { hi = a; lamHi = lam; }
        if (a < lo) { lo = a; lamLo = lam; }
    }
    return { hi, lo, lamHi, lamLo };
}

// Area-weighted summaries: how far land and open sea swing, how late the
// annual wave runs after the solstice, the place with the largest swing, and
// the range of temperature the whole surface sees through the year.
function seasonStats(f, geo, tempAt, cappedShare) {
    const { width, height, grid } = geo;
    const acc = { land: { a: 0, w: 0, lag: 0, lw: 0 }, sea: { a: 0, w: 0, lag: 0, lw: 0 } };
    let best = { halfRangeK: 0, lat: 0, lon: 0 }, minK = Infinity, maxK = -Infinity;
    for (let j = 0; j < height; j++) {
        const ar = grid.area[j], lat = grid.lat[j];
        for (let i = 0; i < width; i++) {
            const k = j * width + i;
            const x = yearExtremes(f, k), half = (x.hi - x.lo) / 2;
            const Tm = tempAt(lat, grid.lon[i]);
            minK = Math.min(minK, Tm + x.lo); maxK = Math.max(maxK, Tm + x.hi);
            const t = geo.ocean[k] && Tm > ICE.centreK ? acc.sea : acc.land;
            t.a += half * ar; t.w += ar;
            const a1 = Math.hypot(f.c1[k], f.s1[k]);
            if (a1 > 0.05) {
                // the annual wave is A sin(λ − φ) in the north and −A sin(λ − φ) in the south; φ is its lag
                const sgn = lat >= 0 ? 1 : -1;
                const phi = Math.atan2(-sgn * f.c1[k], sgn * f.s1[k]);
                t.lag += phi * a1 * ar; t.lw += a1 * ar;
            }
            if (half > best.halfRangeK) best = { halfRangeK: half, lat, lon: grid.lon[i], ocean: !!geo.ocean[k] };
        }
    }
    const fin = t => ({ halfRangeK: t.w > 0 ? t.a / t.w : null, lagDays: t.lw > 0 ? t.lag / t.lw / (2 * Math.PI) * f.periodDays : null, areaShare: t.w });
    return { land: fin(acc.land), sea: fin(acc.sea), largest: best, minK: Math.max(minK, 3), maxK, cappedShare };
}

/** The four coefficient fields interleaved RGBA (c1, s1, c2, s2) for a float texture; row 0 = north. */
export function seasonTexture(f) {
    const n = f.width * f.height, data = new Float32Array(4 * n);
    for (let k = 0; k < n; k++) { data[4 * k] = f.c1[k]; data[4 * k + 1] = f.s1[k]; data[4 * k + 2] = f.c2[k]; data[4 * k + 3] = f.s2[k]; }
    return { data, width: f.width, height: f.height };
}
