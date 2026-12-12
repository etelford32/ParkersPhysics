// How the 3D view turns Earth and the Sun. PURE (no three.js), so every
// angle the page draws is node-gated (tests/orbit-precision-orient.mjs).
//
//  · EARTH is turned by the SAME chain that predicts a laser-ranging shot
//    (observe.js earthToJ2000): polar motion → GAST (Greenwich APPARENT
//    sidereal time: GMST plus the equation of the equinoxes) → nutation →
//    precession. UT1 comes from IERS Bulletin A where the baked table covers
//    the instant, and nutation from DE440's own series where the lunar data
//    is loaded; otherwise UT1 = UTC and the 4-term nutation, and `basis`
//    says which. Before 2026-12-12 the view used GMST + precession only with
//    UT1 = UTC: up to ~17″ of nutation and 0.9 s of UT1 (~0.4 km at the
//    equator) — invisible at the default framing, but the drawn Earth and
//    the ranging station disagreed.
//  · THE SUN is oriented by the IAU/WGCCRE rotation model (pole and prime
//    meridian, `SUN_IAU`), whose prime meridian is the Carrington zero, so
//    the sub-Earth longitude IS Carrington L0. The model's numbers are from
//    memory (`verified: false`); the gate checks the RESULT against Meeus
//    ch. 29 (sun-observed.js solarEphemeris, an independent derivation:
//    L0, B0 and P to ~0.1°). Rigid rotation at the equatorial sidereal rate
//    (25.38 d); surface features are carried by DIFFERENTIAL rotation
//    instead (hero-sun-model regionAt), because a 60° feature turns ~21 %
//    slower than the equator.
//  · Stonyhurst (lat, lon) — how NOAA reports a region — is defined by the
//    Earth's direction: lon 0 is the central meridian seen from Earth, lon
//    is WEST-POSITIVE (the direction of rotation). `stonyhurstToJ2000`
//    builds that frame from the integrated Sun vector and the IAU pole, so
//    a W60 region sits on the limb's sky-WEST side (decreasing RA), gated.

import { earthToJ2000 } from './observe.js';

const DEG = Math.PI / 180;

/**
 * IAU/WGCCRE rotation elements for the Sun (Archinal et al. 2018, the 2015
 * report; unchanged since 2000): α0, δ0 in ICRF (J2000 equatorial), the
 * prime meridian W = w0 + wDot·d, d = days from J2000 TDB.
 */
export const SUN_IAU = Object.freeze({ ra0: 286.13, dec0: 63.87, w0: 84.176, wDot: 14.1844000, verified: false });

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const n = Math.hypot(a[0], a[1], a[2]); return [a[0] / n, a[1] / n, a[2] / n]; };

/**
 * Earth-fixed axes (x Greenwich, y 90° E, z pole) in J2000, as a 9-element
 * column list (x | y | z). `opts` are earthToJ2000's: `nutation` (default
 * true → GAST + nutation), `polar` [xp, yp] rad, `lunar` (DE440 nutation).
 */
export function earthAxes(jdUt1, jdTdb, opts = {}) {
    const out = [];
    for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) out.push(...earthToJ2000(v, jdUt1, jdTdb, opts));
    return out;
}

/** The Sun's rotation pole in J2000 (unit). */
export function sunPole() {
    const a = SUN_IAU.ra0 * DEG, d = SUN_IAU.dec0 * DEG;
    return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}

/** Prime-meridian angle W (deg, unwrapped) at `jdTdb`. */
export function sunW(jdTdb) { return SUN_IAU.w0 + SUN_IAU.wDot * (jdTdb - 2451545); }

/**
 * Sun body axes (x Carrington prime meridian on the equator, z pole) in
 * J2000, as a 9-element column list. W is measured from the node of the
 * solar equator on the ICRF equator (ẑ × pole), eastward.
 */
export function sunAxes(jdTdb) {
    const n = sunPole(), q = unit(cross([0, 0, 1], n)), p = cross(n, q);
    const w = sunW(jdTdb) * DEG, c = Math.cos(w), s = Math.sin(w);
    const x = [c * q[0] + s * p[0], c * q[1] + s * p[1], c * q[2] + s * p[2]];
    return [...x, ...cross(n, x), ...n];
}

/**
 * Sub-Earth point on the Sun. `sunGeo` = the geocentric Sun (J2000, any
 * unit); `jdTdb` the instant the light LEFT the Sun (callers subtract the
 * light time for an apparent L0). Returns { l0Deg (Carrington, 0–360),
 * b0Deg, pDeg (position angle of the pole, east of celestial north) }.
 */
export function sunAspect(sunGeo, jdTdb) {
    const ax = sunAxes(jdTdb), x = ax.slice(0, 3), y = ax.slice(3, 6), z = ax.slice(6, 9);
    const e = unit(sunGeo.map(v => -v));                 // Sun → Earth
    const b0 = Math.asin(dot(e, z));
    const l0 = ((Math.atan2(dot(e, y), dot(e, x)) / DEG) % 360 + 360) % 360;
    // P: the pole projected on the sky, measured from celestial north toward east.
    const s = unit(sunGeo), north = unit(cross(cross(s, [0, 0, 1]), s));
    const east = unit(cross([0, 0, 1], s));
    const pole = z.map((v, i) => v - dot(z, s) * s[i]);
    return { l0Deg: l0, b0Deg: b0 / DEG, pDeg: Math.atan2(dot(pole, east), dot(pole, north)) / DEG };
}

/**
 * Stonyhurst heliographic (lat, lon°, west-positive) → unit direction from
 * the Sun's centre, J2000. Frame: z = the Sun's pole, x = the Sun→Earth
 * direction projected onto the solar equator plane, y = z × x (west).
 */
export function stonyhurstToJ2000(latDeg, lonDeg, sunGeo) {
    const z = sunPole(), e = unit(sunGeo.map(v => -v));
    const k = dot(e, z), x = unit(e.map((v, i) => v - k * z[i])), y = cross(z, x);
    const la = latDeg * DEG, lo = lonDeg * DEG, cl = Math.cos(la);
    return [0, 1, 2].map(i => cl * Math.cos(lo) * x[i] + cl * Math.sin(lo) * y[i] + Math.sin(la) * z[i]);
}

/**
 * Angular radius (rad) of a spherical cap holding a region's reported spot
 * area (millionths of the visible hemisphere, MSH, foreshortening-corrected):
 * cap area 2π(1 − cos ρ) = 2π·A·1e-6 ⇒ cos ρ = 1 − A·1e-6.
 */
export function spotRadiusRad(areaMsh) {
    return areaMsh > 0 ? Math.acos(1 - Math.min(areaMsh, 1e6) * 1e-6) : 0;
}
