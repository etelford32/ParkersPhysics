/**
 * starlight.js — what each star round Sagittarius A* gives off (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * Gate: node tests/sgra-starlight.mjs.
 *
 * LIGHT. A star is a hot ball: its temperature and size fix what it sends out at
 * every wavelength (Planck's law).
 *   measured  eight stars have both from their spectra (Habibi et al. 2017)
 *   scaled    the other young ones: temperature from a straight line through those
 *             eight against infrared brightness (held between TEMPS), then the size
 *             that makes the star exactly as bright as it is observed to be
 *   assumed   the old red giants: temperature GIANT_K, size the same way
 *   expected  S301: no spectrum yet. An ordinary star as faint as it is must be of the
 *             type its discoverers name; its temperature follows from their light and size
 * The infrared brightness itself is always the measured one.
 *
 * WIND. The 30 massive stars' winds are measured (Cuadra et al. 2008) and are what
 * the gas simulation runs on. The small stars' winds have never been seen: S2's is
 * a theoretical value under a measured upper limit, and the rest are scaled from it.
 *
 * MOTION. A star coming toward us is a little brighter and bluer, one deep in the
 * hole's gravity a little fainter: Planck's law at temperature T·g, g = 1/(1+z),
 * z the spectrograph's own (orbits.js skyAt).
 */
import { ATMOSPHERES, FEEDERS } from './emitters-data.js';
import { CONSTRAINTS as K } from './constraints.js';
import { DIST_PC } from './orbits.js';
import { planck, cmf, xyzToLinearSrgb } from '../exoplanet/sky.js';

const H = 6.62607015e-34, KB = 1.380649e-23, C = 2.99792458e8, SB = 5.670374419e-8, RSUN = 6.957e8, LSUN = 3.828e26, PC = 3.0856775814913673e16;
/** Limits on the scaled temperatures (B9 to O9). verified: false (from memory). */
export const TEMPS = Object.freeze({ lo: 10500, hi: 30000, verified: false });
/** K giants of the old stars' brightness. verified: false (from memory). */
export const GIANT_K = Object.freeze({ T: 4500, verified: false });
/** How a hot star's wind grows with its light and shrinks with its mass (Vink et al. 2001's exponents). verified: false (from memory). */
export const WIND_LAW = Object.freeze({ L: 2.194, M: -1.313, verified: false });
/** Watts per m² per hertz from a unit solid angle, black body. */
export const bnu = (nu, T) => 2 * H * nu ** 3 / C ** 2 / Math.expm1(Math.min(700, H * nu / (KB * T)));
const NU_K = C / 2.18e-6, line = (P) => { const n = P.length, mx = P.reduce((a, p) => a + p[0], 0) / n, my = P.reduce((a, p) => a + p[1], 0) / n, b = P.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / P.reduce((a, p) => a + (p[0] - mx) ** 2, 0); return { b, a: my - b * mx }; };

/** Infrared (2.2 μm) brightness in mJy with the dust in between taken out, from the observed magnitude. GRAVITY's own pairing for S2. */
export const infrared = (mK) => K.s2flux.value * 10 ** (-0.4 * (mK - K.s2mag.value));
/** Flux in mJy at frequency nu from a black ball of T kelvin and R Suns at the hole's distance. */
export const ballFlux = (nu, T, R, g = 1) => Math.PI * (R * RSUN / (DIST_PC * PC)) ** 2 * bnu(nu, T * g) * 1e29;
/** The size (Suns) that makes a star of T kelvin as bright as magnitude mK. */
export const sizeFor = (mK, T) => Math.sqrt(infrared(mK) / ballFlux(NU_K, T, 1));

// magnitudes of the eight are the atmosphere paper's own stars, read from the orbit table where they are in it
const S7K = 15.3; // Habibi et al. 2017, last column; S7 has no orbit
const EIGHT = (rows) => Object.entries(ATMOSPHERES).map(([n, a]) => ({ name: n, mK: rows.find((r) => r.name === n)?.mK ?? S7K, ...a }));
let fits = null, from = null;
/** The two straight lines drawn through the eight measured stars. */
export function scaling(rows) { if (from !== rows) { const E = EIGHT(rows); from = rows; fits = { T: line(E.map((s) => [s.mK, Math.log10(s.T[0])])), M: line(E.map((s) => [s.logL[0], Math.log10(s.M[0])])) }; } return fits; }

const ESC = (M, R) => 617.5 * Math.sqrt(M / R); // km/s
/** S2's wind: Suns a year and km/s. Theory (Ressler et al. 2018, after Vink et al. 2001); measured only as 'below limit'. */
export const S2_WIND = Object.freeze({ mdot: K.s2wind.value[0], v: K.s2wind.value[1], limit: K.s2windMax.value });

/** Everything one star of the orbit table gives off. rows: the whole table (for the scaling). */
export function emission(row, rows) {
    if (row.expect) { const { L: L0, R: [a, b], M: M0 } = row.expect, T = 5772 * L0 ** 0.25 / Math.sqrt((a + b) / 2), R = sizeFor(row.mK, T); return { how: 'expected', T, R, L: 4 * Math.PI * (R * RSUN) ** 2 * SB * T ** 4 / LSUN, M: M0, infrared: infrared(row.mK), radio: ballFlux(230e9, T, R), wind: null, late: false, unknown: true }; } // too small and cool for a wind that matters here
    const f = scaling(rows), at = ATMOSPHERES[row.name], late = row.sp === 'l', how = at ? 'measured' : late ? 'assumed' : 'scaled';
    const T = at ? at.T[0] : late ? GIANT_K.T : Math.min(TEMPS.hi, Math.max(TEMPS.lo, 10 ** (f.T.a + f.T.b * row.mK))), R = at ? at.R[0] : sizeFor(row.mK, T), L = 4 * Math.PI * (R * RSUN) ** 2 * SB * T ** 4 / LSUN;
    const M = at ? at.M[0] : late ? 1.5 : 10 ** (f.M.a + f.M.b * Math.log10(L)), big = FEEDERS.find((w) => w.orbit === row.name || w.id === TWIN[row.name]); let wind = null;
    if (big) wind = { mdot: big.mdot, v: big.vw, how: 'measured' };
    else if (!late) { const z = ATMOSPHERES.S2, m = S2_WIND.mdot * (L / 10 ** z.logL[0]) ** WIND_LAW.L * (M / z.M[0]) ** WIND_LAW.M, v = S2_WIND.v * ESC(M, R) / ESC(z.M[0], z.R[0]); wind = { mdot: row.name === 'S2' ? S2_WIND.mdot : m, v: row.name === 'S2' ? S2_WIND.v : v, how: row.name === 'S2' ? 'theory' : 'scaled' }; }
    return { how, T, R, L, M, infrared: infrared(row.mK), radio: ballFlux(230e9, T, R), wind, late, unknown: row.sp == null };
}
/** Stars in both tables under two names (von Fellenberg et al. 2022 list both): S96 is IRS 16C, S97 IRS 16SW. */
export const TWIN = Object.freeze({ S96: 20, S97: 23 });

/** Brightness change in the infrared from motion and gravity: 1 at rest far away. rv: skyAt().rv, km/s. */
export const boost = (T, rv) => { const g = 1 / (1 + rv / 299792.458); return bnu(NU_K, T * g) / bnu(NU_K, T); };
/** The colour a black body of T kelvin has to the eye, linear sRGB with its largest part 1. No dust. */
export function tint(T) {
    let X = 0, Y = 0, Z = 0; for (let nm = 380; nm <= 780; nm += 10) { const b = planck(nm * 1e-9, T), c = cmf(nm); X += b * c[0]; Y += b * c[1]; Z += b * c[2]; }
    const v = xyzToLinearSrgb([X, Y, Z]).map((c) => Math.max(0, c)), m = Math.max(...v); return v.map((c) => c / m);
}

/**
 * How far in front of a moving star its wind holds the surrounding gas off (Wilkin
 * 1996): where the wind's push equals the gas's. mdot Suns a year, v km/s, ne per
 * cm³ and T kelvin outside, speed km/s through it. → AU
 */
export function standOff({ mdot, v }, ne, T, speed) {
    const push = mdot * 1.98841e33 / 31557600 * v * 1e5, rho = ne * 2 * 1.67262192e-24, p = rho * (speed * 1e5) ** 2 + rho / (4 / 3 * 1.67262192e-24) * 1.380649e-16 * T;
    return Math.sqrt(push / (4 * Math.PI * p)) / 1.495978707e13;
}
/** Shape of that shell: distance from the star at angle th from the direction it moves in, ÷ the stand-off distance. */
export const shell = (th) => (th < 1e-3 ? 1 : Math.sqrt(3 * (1 - th / Math.tan(th))) / Math.sin(th));

/** The gas round the hole: light in Suns (EHT 2022: about 10³⁵ erg/s when quiet). */
export const HOLE_SUNS = K.lbol.value / (LSUN * 1e7);
