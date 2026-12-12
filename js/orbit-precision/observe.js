// FROM AN OBSERVATORY: what a laser-ranging station would measure. PURE.
//
// Everything above this module measures the Moon's CENTRE from Earth's
// CENTRE. A real lunar-laser-ranging (LLR) shot is a pulse fired from a
// telescope on a turning Earth at a retroreflector on a turning Moon, and the
// number recorded is the round-trip time. This module predicts that number
// from the integrated states:
//
//   station   WGS84 geodetic → Earth-fixed → turned by Greenwich APPARENT
//             sidereal time (GMST of UT1 + the equation of the equinoxes) →
//             mean of date (nutation transposed) → J2000 (precession
//             transposed). Polar motion is NOT applied (its size is in the
//             budget). The same chain without nutation is live.js subPoint's
//             inverse, which the gate checks as an identity.
//   reflector selenographic → the IAU 2009 body frame (forces.js moonAxes —
//             the same axes that orient the C₂₂ force) → J2000, at the
//             bounce time, so the Moon's turn during flight is included.
//   light     solved in the BARYCENTRIC frame (the frame the dynamics are
//             integrated in): uplink t0 → t1, downlink t1 → t2, each leg
//             iterated to convergence, bodies moved by r + v·dt + ½a·dt².
//   delays    Shapiro (Sun, Earth, Moon) in the closed form for a straight
//             path (γ = 1; gated against a numerical integral), and the
//             troposphere: Saastamoinen's zenith hydrostatic delay at the
//             station's standard-atmosphere pressure, the Marini–Murray
//             optical-wavelength factor and Chao's mapping function. Every
//             tropospheric coefficient was written FROM MEMORY and says so.
//
// What it does NOT do (each sized in BUDGET_NOT_MODELLED, never hidden):
// solid-Earth and ocean tides at the station, lunar body tides, polar motion,
// plate motion, the GCRS↔BCRS transformation of the station (cm), the
// station's own time-scale rate, the full IAU nutation series. The error
// budget is COMPUTED by perturbing each input by its stated uncertainty and
// re-solving the round trip; terms we cannot compute are listed with sizes.
import { moonAxes, precessionMatrix } from './forces.js';
import { nutation } from '../sun-precise.js';
import { gmstRad } from '../neo-space.js';

export const C = 299792458;
const ARCSEC = Math.PI / 648000;
const D2R = Math.PI / 180;
const DAY = 86400;
export const GM = Object.freeze({ sun: 1.32712440041279e20, earth: 3.98600435507e14, moon: 4.902800118e12 });
const WGS84 = { a: 6378137, f: 1 / 298.257223563 };

// ─── Sites ────────────────────────────────────────────────────────────────────
// Coordinates written FROM MEMORY at the ~100 m level, not copied from the
// ILRS site logs or the published reflector solutions. `verified: false` is
// printed on the page, and the budget carries a coordinate term for it.
export const STATIONS = Object.freeze([
    { id: 'apollo', name: 'APOLLO, Apache Point (New Mexico)', lat: 32.7803, lon: -105.8203, h: 2788, verified: false },
    { id: 'grasse', name: 'MéO, Grasse (France)', lat: 43.7546, lon: 6.9216, h: 1323, verified: false },
    { id: 'mcdonald', name: 'MLRS, McDonald Observatory (Texas)', lat: 30.6802, lon: -104.0152, h: 2006, verified: false },
    { id: 'matera', name: 'MLRO, Matera (Italy)', lat: 40.6486, lon: 16.7046, h: 536, verified: false },
    { id: 'wettzell', name: 'WLRS, Wettzell (Germany)', lat: 49.1444, lon: 12.8780, h: 665, verified: false },
    { id: 'yunnan', name: 'Yunnan Observatory, Kunming (China)', lat: 25.0298, lon: 102.7977, h: 1987, verified: false },
]);
// Selenographic latitude / east longitude (deg) and radius (m) in the mean-Earth frame.
export const REFLECTORS = Object.freeze([
    { id: 'a15', name: 'Apollo 15', lat: 26.1333, lon: 3.6284, r: 1735476, verified: false },
    { id: 'a11', name: 'Apollo 11', lat: 0.6734, lon: 23.4729, r: 1735474, verified: false },
    { id: 'a14', name: 'Apollo 14', lat: -3.6442, lon: -17.4788, r: 1736338, verified: false },
    { id: 'l1', name: 'Lunokhod 1', lat: 38.3333, lon: -35.0368, r: 1734639, verified: false },
    { id: 'l2', name: 'Lunokhod 2', lat: 25.8322, lon: 30.9221, r: 1734640, verified: false },
]);

// Troposphere, from memory (verified: false).
export const TROPO = Object.freeze({
    saastamoinen: 0.0022768,          // m per hPa, zenith hydrostatic delay
    wavelengthUm: 0.532,              // Nd:YAG doubled, the usual LLR laser
    chaoA: 0.00143, chaoB: 0.0445,    // Chao dry mapping function
    verified: false,
});

// ─── Small vector / matrix helpers ───────────────────────────────────────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const mulT = (M, v) => [0, 1, 2].map(k => M[0][k] * v[0] + M[1][k] * v[1] + M[2][k] * v[2]);   // Mᵀ·v
const rotZ = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]; };
const rotX = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]; };
const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };

/** WGS84 geodetic (deg, deg, m) → Earth-fixed metres, and the local up (geodetic normal). */
export function geodeticToEcef(latDeg, lonDeg, h) {
    const { a, f } = WGS84, e2 = f * (2 - f);
    const p = latDeg * D2R, l = lonDeg * D2R, sp = Math.sin(p), cp = Math.cos(p);
    const N = a / Math.sqrt(1 - e2 * sp * sp);
    return {
        r: [(N + h) * cp * Math.cos(l), (N + h) * cp * Math.sin(l), (N * (1 - e2) + h) * sp],
        up: [cp * Math.cos(l), cp * Math.sin(l), sp],
        east: [-Math.sin(l), Math.cos(l), 0],
        north: [-sp * Math.cos(l), -sp * Math.sin(l), cp],
    };
}

/**
 * Earth-fixed → J2000 at UT1 / TDB. `opts.nutation` (default true) uses GAST
 * and the nutation matrix; false gives GMST and precession only, which is
 * exactly the inverse of live.js subPoint. `opts.dPsi`/`opts.dEps` add
 * offsets (rad) for the budget; `opts.polar` = [xp, yp] (rad) applies polar
 * motion (the budget's perturbation; the prediction uses 0).
 */
export function earthToJ2000(v, jdUt1, jdTdb, opts = {}) {
    const { nutation: useNut = true, dPsi = 0, dEps = 0, polar = null } = opts;
    let w = v;
    if (polar) w = rotX(rotY(w, -polar[0]), -polar[1]);     // small-angle W; signs are a convention, the budget uses ±
    if (!useNut) return mulT(precessionMatrix(jdTdb), rotZ(w, gmstRad(jdUt1)));
    const n = nutation((jdTdb - 2451545) / 36525);
    const dp = n.dPsi + dPsi, eps = n.eps + dEps;
    const gast = gmstRad(jdUt1) + dp * Math.cos(eps);
    return mulT(precessionMatrix(jdTdb), trueToMean(rotZ(w, gast), n.eps0, dp, eps));
}

/**
 * True equator and equinox of date → mean of date.
 * true = R1(−ε)·R3(−Δψ)·R1(ε0)·mean (frame rotations), so
 * mean = R1(−ε0)·R3(Δψ)·R1(ε)·true. A frame rotation R(θ) is the active
 * rotation by −θ: R1(θ)·v = rotX(v, −θ), R3(θ)·v = rotZ(v, −θ).
 */
export function trueToMean(v, eps0, dPsi, eps) {
    let t = rotX(v, -eps);
    t = rotZ(t, -dPsi);
    return rotX(t, eps0);
}

/** The station at UT1/TDB: J2000 position and up/east/north directions. */
export function stationAt(site, jdUt1, jdTdb, opts) {
    const g = geodeticToEcef(site.lat, site.lon, site.h ?? 0);
    const T = v => earthToJ2000(v, jdUt1, jdTdb, opts);
    return { r: T(g.r), up: T(g.up), east: T(g.east), north: T(g.north) };
}

/** Reflector offset from the Moon's centre in J2000, at TDB. `tilt` (rad, [x,y,z]) rotates the body frame for the budget. */
export function reflectorOffset(refl, jdTdb, tilt = null) {
    const A = moonAxes(jdTdb);
    const p = refl.lat * D2R, l = refl.lon * D2R;
    let b = [refl.r * Math.cos(p) * Math.cos(l), refl.r * Math.cos(p) * Math.sin(l), refl.r * Math.sin(p)];
    if (tilt) b = rotZ(rotY(rotX(b, tilt[0]), tilt[1]), tilt[2]);
    return [A[0] * b[0] + A[3] * b[1] + A[6] * b[2], A[1] * b[0] + A[4] * b[1] + A[7] * b[2], A[2] * b[0] + A[5] * b[1] + A[8] * b[2]];
}

/** Altitude / azimuth (geometric — no refraction, no aberration) of a J2000 direction from a station. */
export function altAz(dir, st) {
    const u = scale(dir, 1 / norm(dir));
    const up = dot(u, st.up), e = dot(u, st.east), n = dot(u, st.north);
    let az = Math.atan2(e, n); if (az < 0) az += 2 * Math.PI;
    return { alt: Math.asin(Math.max(-1, Math.min(1, up))), az };
}

// ─── Delays ──────────────────────────────────────────────────────────────────
/** One-way Shapiro delay (s) of a straight path from a to b past a mass at c (γ = 1). */
export function shapiro(gm, a, b, c) {
    const r1 = norm(sub(a, c)), r2 = norm(sub(b, c)), rho = norm(sub(b, a));
    return (2 * gm / C ** 3) * Math.log((r1 + r2 + rho) / (r1 + r2 - rho));
}

/** Standard-atmosphere pressure (hPa) at height h (m). */
export function pressureAt(h) { return 1013.25 * Math.pow(1 - 2.25577e-5 * h, 5.25588); }

/** Marini–Murray wavelength factor (λ in µm), relative to the radio delay. */
export function wavelengthFactor(um) { return 0.9650 + 0.0164 / (um * um) + 0.000228 / um ** 4; }

/** One-way tropospheric delay (m) at elevation `alt` (rad) for a site; `opts.pressure` (hPa) overrides the standard atmosphere. */
export function troposphere(alt, site, opts = {}) {
    const P = opts.pressure ?? pressureAt(site.h ?? 0);
    const lat = site.lat * D2R, hk = (site.h ?? 0) / 1000;
    const zenith = TROPO.saastamoinen * P / (1 - 0.00266 * Math.cos(2 * lat) - 0.00028 * hk);
    const map = 1 / (Math.sin(alt) + TROPO.chaoA / (Math.tan(alt) + TROPO.chaoB));
    return zenith * wavelengthFactor(TROPO.wavelengthUm) / 0.9650 * map * (opts.mapScale ?? 1);
}

// ─── The shot ────────────────────────────────────────────────────────────────
/**
 * Bodies near an epoch, from barycentric 6-states of Sun, Earth and Moon
 * (`bary` = 18 numbers). Each moves on r + v·dt + ½·a·dt², a from the three
 * point masses — over the 2.6 s of a shot the dropped jerk is micrometres.
 */
export function quadraticBodies(bary) {
    const P = [0, 6, 12].map(i => [bary[i], bary[i + 1], bary[i + 2]]);
    const V = [0, 6, 12].map(i => [bary[i + 3], bary[i + 4], bary[i + 5]]);
    const gms = [GM.sun, GM.earth, GM.moon];
    const A = P.map((p, i) => P.reduce((acc, q, j) => {
        if (i === j) return acc;
        const d = sub(q, p), r = norm(d);
        return add(acc, scale(d, gms[j] / r ** 3));
    }, [0, 0, 0]));
    return dt => P.map((p, i) => add(add(p, scale(V[i], dt)), scale(A[i], dt * dt / 2)));
}

/**
 * Predict the round trip of a pulse fired at UTC instant `utcMs` (as TDB/UT1
 * Julian dates) from `site` to `refl`. `bary` holds the integrated barycentric
 * Sun, Earth, Moon states at `jdTdb`. `opts`: ut1MinusUtc (s), plus budget
 * perturbations (dPsi, dEps, polar, tilt, pressure, mapScale, moonShift [m,
 * J2000]). Returns the round trip (s) and its pieces in metres (one-way equiv.).
 */
export function roundTrip({ bary, jdTdb, jdUtc, site, refl }, opts = {}) {
    const bodies = quadraticBodies(bary);
    const ut1 = (opts.ut1MinusUtc ?? 0) / DAY;
    const eOpts = { dPsi: opts.dPsi, dEps: opts.dEps, polar: opts.polar, nutation: opts.nutation };
    const stationBary = dt => {
        const [, E] = bodies(dt);
        const st = stationAt(site, jdUtc + ut1 + dt / DAY, jdTdb + dt / DAY, eOpts);
        return { pos: add(E, st.r), st };
    };
    const reflBary = dt => {
        const [, , M] = bodies(dt);
        const off = reflectorOffset(refl, jdTdb + dt / DAY, opts.tilt);
        return add(add(M, off), opts.moonShift ?? [0, 0, 0]);
    };
    const s0 = stationBary(0);
    // Uplink: find the bounce time t1 with c·t1 = |R(t1) − S(0)| + c·Shapiro.
    const delays = (a, b, dt) => {
        const [S, E, M] = bodies(dt);
        return shapiro(GM.sun, a, b, S) + shapiro(GM.earth, a, b, E) + shapiro(GM.moon, a, b, M);
    };
    let t1 = norm(sub(reflBary(0), s0.pos)) / C, iterUp = 0, R1;
    for (; iterUp < 12; iterUp++) {
        R1 = reflBary(t1);
        const next = norm(sub(R1, s0.pos)) / C + delays(s0.pos, R1, t1 / 2);
        if (Math.abs(next - t1) < 1e-14) { t1 = next; break; }
        t1 = next;
    }
    R1 = reflBary(t1);
    let t2 = 2 * t1, iterDown = 0, S2;
    for (; iterDown < 12; iterDown++) {
        S2 = stationBary(t2).pos;
        const next = t1 + norm(sub(S2, R1)) / C + delays(R1, S2, (t1 + t2) / 2);
        if (Math.abs(next - t2) < 1e-14) { t2 = next; break; }
        t2 = next;
    }
    S2 = stationBary(t2);
    // Troposphere, at the elevation of the Moon seen from the station.
    const look = sub(R1, s0.pos), el = altAz(look, s0.st);
    const tropo = el.alt > 0 ? troposphere(el.alt, site, opts) : NaN;
    const [Sun0, E0, M0] = bodies(0);
    const shap = {
        sun: shapiro(GM.sun, s0.pos, R1, Sun0) + shapiro(GM.sun, R1, S2.pos, Sun0),
        earth: shapiro(GM.earth, s0.pos, R1, E0) + shapiro(GM.earth, R1, S2.pos, E0),
        moon: shapiro(GM.moon, s0.pos, R1, M0) + shapiro(GM.moon, R1, S2.pos, M0),
    };
    // Below the horizon there is no shot: the vacuum light time is still
    // reported (it is geometry), the round trip is null.
    const visible = el.alt > 0;
    const total = visible ? t2 + 2 * tropo / C : null;
    const instant = norm(sub(reflBary(0), s0.pos));           // station–reflector distance at the firing instant
    const geometric = (t2 - (shap.sun + shap.earth + shap.moon)) * C / 2;
    return {
        visible, roundTrip: total, vacuum: t2, bounce: t1, iterations: [iterUp + 1, iterDown + 1],
        elevation: el.alt, azimuth: el.az,
        topoRange: instant,
        // One-way-equivalent pieces (m): geometric (light-time) path, its difference from the
        // instantaneous distance, each Shapiro term, the troposphere.
        pieces: {
            instant, geometric, lightTime: geometric - instant,
            shapiroSun: shap.sun * C / 2, shapiroEarth: shap.earth * C / 2, shapiroMoon: shap.moon * C / 2,
            troposphere: tropo,
        },
        // The reflector sees Earth only on the near side: the angle between the
        // local vertical at the reflector and the direction to the station.
        reflectorZenith: Math.acos(Math.max(-1, Math.min(1,
            dot(scale(reflectorOffset(refl, jdTdb + t1 / DAY), 1 / refl.r), scale(sub(s0.pos, R1), 1 / norm(sub(s0.pos, R1))))))),
    };
}

// ─── The error budget ────────────────────────────────────────────────────────
// Uncertainties applied to the inputs (each re-solves the round trip).
// `ut1` is 0.9 s while UT1 − UTC is unknown (its definitional bound) and
// 0.1 ms once the user supplies it from IERS Bulletin A.
export const BUDGET_INPUTS = Object.freeze({
    ut1Unknown: 0.9, ut1Known: 1e-4,                 // s
    polar: 0.3 * ARCSEC,                              // typical |x_p|, |y_p|
    nutationPsi: 0.5 * ARCSEC, nutationEps: 0.1 * ARCSEC,   // truncation of the 4-term series (Meeus' stated accuracy)
    lunarFrame: 150 / 1737400,                        // IAU 2009 axes vs the mean-Earth frame, ~150 m at the surface (from memory)
    pressure: 20,                                     // hPa, weather against the standard atmosphere
    mapping: 0.05,                                    // fractional, the mapping function at moderate elevation
    stationCoord: 100, reflectorCoord: 100,           // m, coordinates written from memory
    verified: false,
});
// Not computed here; sizes are one-way, typical, from memory.
export const BUDGET_NOT_MODELLED = Object.freeze([
    { term: 'Solid-Earth tide at the station', size: 'up to ~0.3 m' },
    { term: 'Ocean and atmospheric loading', size: 'mm to a few cm' },
    { term: 'Lunar solid-body tide at the reflector', size: '~0.1 m' },
    { term: 'Station frame transformation (GCRS → BCRS)', size: 'a few cm' },
    { term: 'Plate motion since the coordinates', size: 'cm per year' },
]);

/**
 * One-way range uncertainty (m) per input, by perturbation. `moonModel` (m) is
 * the integrated Moon's own gap to DE440 (the live week check).
 */
export function errorBudget(shot, opts = {}) {
    const base = roundTrip(shot, opts).roundTrip;
    if (base == null) return null;
    const dm = (o) => { const t = roundTrip(shot, { ...opts, ...o }).roundTrip; return t == null ? 0 : Math.abs(t - base) * C / 2; };
    const both = (f) => Math.max(f(1), f(-1));
    const B = BUDGET_INPUTS;
    const ut1Sigma = opts.ut1Known ? B.ut1Known : B.ut1Unknown;
    const rows = [];
    rows.push({ id: 'ut1', short: 'Earth’s rotation', label: opts.ut1Known ? 'Earth rotation (UT1 − UTC as entered, ±0.1 ms)' : 'Earth rotation (UT1 − UTC unknown, ±0.9 s)',
        m: both(s => dm({ ut1MinusUtc: (opts.ut1MinusUtc ?? 0) + s * ut1Sigma })) });
    rows.push({ id: 'polar', short: 'polar motion', label: 'Polar motion (±0.3″, not applied)',
        m: Math.hypot(both(s => dm({ polar: [s * B.polar, 0] })), both(s => dm({ polar: [0, s * B.polar] }))) });
    rows.push({ id: 'nutation', short: 'the nutation series', label: 'Nutation series (4 terms; ±0.5″ / ±0.1″)',
        m: Math.hypot(both(s => dm({ dPsi: s * B.nutationPsi })), both(s => dm({ dEps: s * B.nutationEps }))) });
    rows.push({ id: 'lunarFrame', short: 'the Moon’s orientation', label: 'Lunar orientation (IAU 2009 vs mean-Earth, ~150 m)',
        m: Math.hypot(...[0, 1, 2].map(k => both(s => dm({ tilt: [0, 1, 2].map(j => j === k ? s * B.lunarFrame : 0) })))) });
    // Coordinates: a displacement ALONG the line of sight is what moves the range.
    rows.push({ id: 'coords', short: 'the station and reflector coordinates', label: 'Station and reflector coordinates (±100 m each, from memory)', m: Math.hypot(B.stationCoord, B.reflectorCoord) });
    rows.push({ id: 'tropo', short: 'the troposphere', label: 'Troposphere (±20 hPa, ±5 % mapping)',
        m: Math.hypot(both(s => dm({ pressure: pressureAt(shot.site.h ?? 0) + s * B.pressure })), both(s => dm({ mapScale: 1 + s * B.mapping }))) });
    if (opts.moonModel != null) rows.push({ id: 'moon', short: 'the Moon’s centre', label: 'Moon centre (the model’s measured gap to DE440)', m: opts.moonModel });
    const total = Math.hypot(...rows.map(r => r.m));
    return { rows, total, notModelled: BUDGET_NOT_MODELLED };
}
