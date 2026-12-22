/**
 * mercury/orbit.js — where Mercury is, how fast it moves, and which way
 * its surface faces the Sun. PURE: no DOM, no three.js, no ambient time.
 * Gated by tests/mercury-kernels.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ── WHY THE ORBIT MATTERS TO SPUTTERING ──────────────────────────────────
 * Mercury's orbit is the most eccentric of the planets (e ≈ 0.206): it runs
 * from 0.307 AU to 0.467 AU every 88 days. Everything the solar wind does to
 * it scales with that distance — the wind's density as r⁻², its field as a
 * Parker spiral, the sunlight that drives photon-stimulated desorption as
 * r⁻², the photoionisation clock of a sodium atom as r², and the sodium
 * radiation pressure through the Doppler shift of the solar D lines, which
 * depends on the RADIAL VELOCITY (±10 km/s), not the distance. So this
 * kernel gives all four: r, true anomaly ν, radial velocity v_r and the
 * solar constant at r.
 *
 * ── THE ORBIT ─────────────────────────────────────────────────────────────
 * Mean elements are horizons.js `planetElementsAt('mercury')` (Meeus 31.a +
 * Standish 1992 rates — the site's ONE copy). horizons.js places the planet
 * with a 3-term equation of centre (~0.3° for Mercury); here Kepler's
 * equation is SOLVED (Newton, to 1e-14) because the true anomaly sets v_r,
 * and the gate checks E − e sin E = M to machine precision. The radial
 * velocity is the exact two-body expression v_r = √(μ/p)·e·sin ν.
 *
 * ── THE 3:2 SPIN ──────────────────────────────────────────────────────────
 * Mercury turns three times for every two orbits. The body frame is the IAU
 * one: pole α₀ = 281.0103°, δ₀ = 61.4155° and prime meridian
 * W = 329.5988° + 6.1385108°·d (d = days from J2000 TDB). Those three numbers
 * are FROM MEMORY (IAU WGCCRE 2015, Margot 2009 rate) — `IAU_ROTATION
 * .verified` is false. The gate checks them by a consequence they must
 * have: at every perihelion the Sun stands over 0° or 180° E — the two
 * "hot poles" (Caloris lies near 180°). A wrong W₀ moves that by itself.
 *
 * ── SURFACE TEMPERATURE ───────────────────────────────────────────────────
 * Instantaneous radiative equilibrium on the day side,
 *   T = [S(r)(1 − A) cos z / (εσ)]^¼,
 * floored at a night temperature. A slow-rotating, low-inertia regolith is
 * close to this by day (Vasavada et al. 1999); the night side cools to
 * ~100 K by dawn and the floor is that number. A, ε and the floor are FROM
 * MEMORY (`THERMAL.verified` false). The subsolar point comes out ≈ 700 K at
 * perihelion and ≈ 570 K at aphelion — DERIVED, not typed.
 */

import { planetElementsAt, earthHeliocentric } from '../horizons.js';

export const DEG = Math.PI / 180;
export const AU_KM = 149597870.7;
export const GM_SUN_KM3S2 = 1.32712440041e11;
/** Mercury's GM (DE440) and mean radius (IAU). */
export const GM_MERCURY_KM3S2 = 22031.868;
export const R_MERCURY_KM = 2439.4;
export const SURFACE_G_MS2 = GM_MERCURY_KM3S2 / (R_MERCURY_KM * R_MERCURY_KM) * 1e3;
export const ESCAPE_V_KMS = Math.sqrt(2 * GM_MERCURY_KM3S2 / R_MERCURY_KM);
/** Total solar irradiance at 1 AU (W m⁻²). */
export const SOLAR_CONSTANT_1AU = 1361;
export const SIGMA_SB = 5.670374419e-8;
const OBLIQUITY_J2000 = 23.4392911 * DEG;

export const IAU_ROTATION = Object.freeze({
    ra0Deg: 281.0103, dec0Deg: 61.4155, w0Deg: 329.5988, wDotDegPerDay: 6.1385108,
    verified: false,
    source: 'IAU WGCCRE 2015 report (Archinal et al. 2018), Margot 2009 rate — from memory',
});

export const THERMAL = Object.freeze({
    bondAlbedo: 0.068, emissivity: 0.95, nightK: 100,
    verified: false,
    source: 'Bond albedo ~0.07 (Mallama et al. 2002); night floor ~100 K (Vasavada et al. 1999) — from memory',
});

const wrap360 = (d) => ((d % 360) + 360) % 360;

/** Solve Kepler's equation E − e sin E = M (radians) by Newton. */
export function solveKepler(M, e) {
    let m = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    let E = e < 0.8 ? m : Math.PI;
    for (let i = 0; i < 50; i++) {
        const f = E - e * Math.sin(E) - m;
        const dE = f / (1 - e * Math.cos(E));
        E -= dE;
        if (Math.abs(dE) < 1e-15) break;
    }
    return E;
}

export function jdFromMs(ms) { return ms / 86400000 + 2440587.5; }

/**
 * Mercury's heliocentric state at an instant.
 * @param {number} ms  epoch milliseconds (UTC; TT−UTC ≈ 69 s is ignored —
 *                     Mercury moves 0.003° in that time)
 */
export function mercuryState(ms) {
    const jd = jdFromMs(ms);
    const el = planetElementsAt('mercury', jd);
    const e = el.e, a = el.a;
    const M = el.M * DEG;
    const E = solveKepler(M, e);
    const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
    const rAU = a * (1 - e * Math.cos(E));
    const pKm = a * (1 - e * e) * AU_KM;
    const vr = Math.sqrt(GM_SUN_KM3S2 / pKm) * e * Math.sin(nu);              // km/s, + = receding
    const vt = Math.sqrt(GM_SUN_KM3S2 / pKm) * (1 + e * Math.cos(nu));        // km/s
    // Heliocentric ecliptic J2000 position (orbital plane → ecliptic)
    const node = el.node * DEG, inc = el.i * DEG, argPer = (el.omegaBar - el.node) * DEG;
    const u = argPer + nu;
    const x = rAU * (Math.cos(node) * Math.cos(u) - Math.sin(node) * Math.sin(u) * Math.cos(inc));
    const y = rAU * (Math.sin(node) * Math.cos(u) + Math.cos(node) * Math.sin(u) * Math.cos(inc));
    const z = rAU * (Math.sin(u) * Math.sin(inc));
    return {
        jd, a, e, M, E, nu, nuDeg: wrap360(nu / DEG), rAU, vrKms: vr, vtKms: vt,
        xAU: x, yAU: y, zAU: z,
        helioLonDeg: wrap360(Math.atan2(y, x) / DEG),
        solarConstant: SOLAR_CONSTANT_1AU / (rAU * rAU),
        periodDays: 365.25 * Math.pow(a, 1.5),
        el,
    };
}

/** The state at a given true anomaly (for the orbit charts — no clock). */
export function stateAtTrueAnomaly(nuDeg, a = 0.38709831, e = 0.20563175) {
    const nu = nuDeg * DEG;
    const pKm = a * (1 - e * e) * AU_KM;
    const rAU = a * (1 - e * e) / (1 + e * Math.cos(nu));
    return {
        nuDeg: wrap360(nuDeg), rAU,
        vrKms: Math.sqrt(GM_SUN_KM3S2 / pKm) * e * Math.sin(nu),
        vtKms: Math.sqrt(GM_SUN_KM3S2 / pKm) * (1 + e * Math.cos(nu)),
        solarConstant: SOLAR_CONSTANT_1AU / (rAU * rAU),
    };
}

/** Mercury body-frame rotation matrix rows (ICRF equatorial → body). */
export function bodyMatrix(jd) {
    const { ra0Deg, dec0Deg, w0Deg, wDotDegPerDay } = IAU_ROTATION;
    const a = (90 + ra0Deg) * DEG, b = (90 - dec0Deg) * DEG;
    const W = wrap360(w0Deg + wDotDegPerDay * (jd - 2451545.0)) * DEG;
    // R = Rz(W) · Rx(b) · Rz(a)  (body = R · inertial)
    const rz = (t) => [[Math.cos(t), Math.sin(t), 0], [-Math.sin(t), Math.cos(t), 0], [0, 0, 1]];
    const rx = (t) => [[1, 0, 0], [0, Math.cos(t), Math.sin(t)], [0, -Math.sin(t), Math.cos(t)]];
    const mul = (A, B) => A.map((row, i) => [0, 1, 2].map(j => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
    return { R: mul(rz(W), mul(rx(b), rz(a))), Wdeg: W / DEG };
}

/** Ecliptic J2000 → ICRF equatorial (the obliquity of J2000). */
export const eclToEq = ([x, y, z]) => [
    x,
    y * Math.cos(OBLIQUITY_J2000) - z * Math.sin(OBLIQUITY_J2000),
    y * Math.sin(OBLIQUITY_J2000) + z * Math.cos(OBLIQUITY_J2000),
];

/**
 * Sub-solar point on Mercury (planetocentric, EAST longitude), from the IAU
 * body frame. The Sun direction is −(heliocentric position).
 */
export function subsolarPoint(ms) {
    const s = mercuryState(ms);
    const r = Math.hypot(s.xAU, s.yAU, s.zAU);
    const sunEq = eclToEq([-s.xAU / r, -s.yAU / r, -s.zAU / r]);
    const { R } = bodyMatrix(s.jd);
    const b = R.map(row => row[0] * sunEq[0] + row[1] * sunEq[1] + row[2] * sunEq[2]);
    return {
        latDeg: Math.asin(Math.max(-1, Math.min(1, b[2]))) / DEG,
        lonEastDeg: wrap360(Math.atan2(b[1], b[0]) / DEG),
        state: s,
    };
}

/** The instants of perihelion (ν = 0) nearest to `ms`, ± `n` orbits. */
export function perihelia(ms, n = 2) {
    const s = mercuryState(ms);
    const meanMotion = 2 * Math.PI / (s.periodDays * 86400000);            // rad/ms
    const t0 = ms - s.M / meanMotion;
    const out = [];
    for (let k = -n; k <= n; k++) {
        // Refine on the clock: mean elements drift slowly, two Newton steps.
        let t = t0 + k * s.periodDays * 86400000;
        for (let i = 0; i < 3; i++) {
            const st = mercuryState(t);
            let m = st.M; if (m > Math.PI) m -= 2 * Math.PI;
            t -= m / meanMotion;
        }
        out.push(t);
    }
    return out;
}

/** Day-side equilibrium temperature at solar zenith angle z (deg) and distance r. */
export function surfaceTemperatureK(cosZ, rAU) {
    const { bondAlbedo, emissivity, nightK } = THERMAL;
    if (cosZ <= 0) return nightK;
    const t = Math.pow(SOLAR_CONSTANT_1AU / (rAU * rAU) * (1 - bondAlbedo) * cosZ / (emissivity * SIGMA_SB), 0.25);
    return Math.max(nightK, t);
}

/** Heliocentric longitude difference Earth → Mercury (deg, −180..180). */
export function earthSeparationDeg(ms) {
    const s = mercuryState(ms);
    const e = earthHeliocentric(s.jd);
    let d = s.helioLonDeg - e.lon;
    d = ((d + 540) % 360) - 180;
    return { deg: d, earthAU: e.dist_AU, mercuryAU: s.rAU };
}
