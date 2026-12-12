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
//             transposed), with polar motion W = R3(−s′)R2(x_p)R1(y_p) first.
//             The same chain without nutation or polar motion is live.js
//             subPoint's inverse, which the gate checks as an identity.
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
// Since 2026-12-12 it also applies: station and reflector coordinates COPIED
// from a published LLR solution (Pavlov et al. 2016), plate motion along the
// published velocities, polar motion and UT1 − UTC from IERS Bulletin A
// (baked, observed + predicted), and the solid-Earth tide (IERS 2010 step 1).
//
// What it does NOT do (each sized in BUDGET_NOT_MODELLED, never hidden):
// ocean and atmospheric loading, lunar body tides, the GCRS↔BCRS
// transformation of the station (cm), the station's own time-scale rate, the
// full IAU nutation series. The error
// budget is COMPUTED by perturbing each input by its stated uncertainty and
// re-solving the round trip; terms we cannot compute are listed with sizes.
import { moonAxes, precessionMatrix } from './forces.js';
import { nutation } from '../sun-precise.js';
import { gmstRad } from '../neo-space.js';
import { paToIcrf, PA_TO_ME, paToMe } from '../de440-moon.js';
export { PA_TO_ME, paToMe };

export const C = 299792458;
const ARCSEC = Math.PI / 648000;
const D2R = Math.PI / 180;
const DAY = 86400;
export const GM = Object.freeze({ sun: 1.32712440041279e20, earth: 3.98600435507e14, moon: 4.902800118e12 });
const WGS84 = { a: 6378137, f: 1 / 298.257223563 };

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

// ─── Sites ────────────────────────────────────────────────────────────────────
// PUBLISHED where we have a publication: station and reflector coordinates are
// copied from Pavlov, Williams & Suvorkin 2016 (Celest. Mech. Dyn. Astr. 126,
// 61; arXiv:1606.08376), an LLR solution of 17 000 normal points — Table 9
// (stations: east longitude, r·cos φ, r·sin φ geocentric, at each station's
// own epoch, with the velocities of their Table 6) and Table 8 (reflectors,
// metres in the lunar PRINCIPAL-AXIS frame). Solution III throughout.
// `verified: true` here means "copied from the printed table", and `source`
// names it. Wettzell and Yunnan are not in that solution and stay FROM MEMORY
// (`verified: false`, ±100 m in the budget).
const JD_1991 = 2448257.5, JD_2000 = 2451544.5, JD_2008 = 2454466.5, JD_2009_06 = 2454983.5;
const PAVLOV = 'Pavlov, Williams & Suvorkin 2016, Table 9 (Solution III)';
export const STATIONS = Object.freeze([
    { id: 'apollo', name: 'APOLLO, Apache Point (New Mexico)', verified: true, source: PAVLOV + '; velocity of GNSS station P027, their Table 6',
        published: { lonDeg: 254.17957679, rcos: 5370045.378, rsin: 3435012.910, epochJd: JD_2009_06, cart: [-0.0135, 0.0003, -0.0004] }, sigma: 0.002 },
    { id: 'grasse', name: 'MéO, Grasse (France)', verified: true, source: PAVLOV + ' (CERGA); velocity fitted to LLR',
        published: { lonDeg: 6.92157275, rcos: 4615328.450, rsin: 4389355.107, epochJd: JD_2000, lonRateMas: 0.913, rcosRate: -0.0165, rsinRate: 0.0138 }, sigma: 0.003 },
    { id: 'mcdonald', name: 'MLRS2, McDonald Observatory (Texas)', verified: true, source: PAVLOV + '; velocity fitted to LLR (McDonald)',
        published: { lonDeg: 255.98480365, rcos: 5491888.43, rsin: 3236481.63, epochJd: JD_1991, lonRateMas: -0.56, rcosRate: 0.0029, rsinRate: 0.0037 }, sigma: 0.01 },
    { id: 'matera', name: 'MLRO, Matera (Italy)', verified: true, source: PAVLOV + '; GNSS velocity, their Table 6',
        published: { lonDeg: 16.7046133, rcos: 4846504.24, rsin: 4133249.58, epochJd: JD_2008, cart: [-0.0185, 0.0186, 0.0147] }, sigma: 0.04 },
    { id: 'wettzell', name: 'WLRS, Wettzell (Germany)', lat: 49.1444, lon: 12.8780, h: 665, verified: false, source: 'from memory', sigma: 100 },
    { id: 'yunnan', name: 'Yunnan Observatory, Kunming (China)', lat: 25.0298, lon: 102.7977, h: 1987, verified: false, source: 'from memory', sigma: 100 },
].map(s => s.published ? Object.freeze({ ...s, ...ecefToGeodetic(publishedEcef(s.published, s.published.epochJd)) }) : Object.freeze(s)));

// The reflectors are published in the lunar PRINCIPAL-AXIS (PA) frame; the
// lab orients the Moon with the IAU 2009 axes, an approximation of the
// MEAN-EARTH (ME) frame. PA → ME is three small rotations: the x and y angles
// are copied from Pavlov et al. 2016 §5.2.1 (DE430's δx = 0.285″, δy =
// 78.580″); the z angle, 67.573″ (DE430), is FROM MEMORY — at the Moon's
// radius 1″ is 8.4 m, so it is carried in the budget at ±0.1″.
// PA_TO_ME and paToMe live in js/de440-moon.js (one copy, shared with the Moon page).
const PA_REF = 'Pavlov, Williams & Suvorkin 2016, Table 8 (Solution III), PA frame';
export const REFLECTORS = Object.freeze([
    { id: 'a15', name: 'Apollo 15', pa: [1554678.39, 98095.26, 765005.17], sigma: 0.06 },
    { id: 'a11', name: 'Apollo 11', pa: [1591966.72, 690699.47, 21003.78], sigma: 0.06 },
    { id: 'a14', name: 'Apollo 14', pa: [1652689.65, -520997.58, -109730.52], sigma: 0.06 },
    { id: 'l1', name: 'Lunokhod 1', pa: [1114292.35, -781298.99, 1076058.34], sigma: 0.06 },
    { id: 'l2', name: 'Lunokhod 2', pa: [1339363.48, 801871.73, 756358.65], sigma: 0.06 },
].map(r => {
    const me = paToMe(r.pa), rr = Math.hypot(...me);
    return Object.freeze({ ...r, me, r: rr, lat: Math.asin(me[2] / rr) / D2R, lon: Math.atan2(me[1], me[0]) / D2R, verified: true, source: PA_REF });
}));


/** A published station's Earth-fixed position (m) at TDB/UTC Julian date `jd`, plate motion included. */
export function publishedEcef(pub, jd) {
    const yr = (jd - pub.epochJd) / 365.25;
    if (pub.cart) {
        const l = pub.lonDeg * D2R;
        const r0 = [pub.rcos * Math.cos(l), pub.rcos * Math.sin(l), pub.rsin];
        return [r0[0] + pub.cart[0] * yr, r0[1] + pub.cart[1] * yr, r0[2] + pub.cart[2] * yr];
    }
    const l = pub.lonDeg * D2R + (pub.lonRateMas ?? 0) * 1e-3 * ARCSEC * yr;
    const rc = pub.rcos + (pub.rcosRate ?? 0) * yr;
    return [rc * Math.cos(l), rc * Math.sin(l), pub.rsin + (pub.rsinRate ?? 0) * yr];
}

/** Earth-fixed metres → WGS84 geodetic { lat, lon (deg, east), h (m) }, by fixed-point iteration (sub-mm in 6 passes). */
export function ecefToGeodetic(r) {
    const { a, f } = WGS84, e2 = f * (2 - f);
    const p = Math.hypot(r[0], r[1]);
    let lat = Math.atan2(r[2], p * (1 - e2)), h = 0;
    for (let i = 0; i < 8; i++) {
        const s = Math.sin(lat), N = a / Math.sqrt(1 - e2 * s * s);
        h = p / Math.cos(lat) - N;
        lat = Math.atan2(r[2], p * (1 - e2 * N / (N + h)));
    }
    return { lat: lat / D2R, lon: Math.atan2(r[1], r[0]) / D2R, h };
}

// Troposphere, from memory (verified: false).
export const TROPO = Object.freeze({
    saastamoinen: 0.0022768,          // m per hPa, zenith hydrostatic delay
    wavelengthUm: 0.532,              // Nd:YAG doubled, the usual LLR laser
    chaoA: 0.00143, chaoB: 0.0445,    // Chao dry mapping function
    verified: false,
});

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
 * motion (IERS Bulletin A's values in the prediction).
 */
export function earthToJ2000(v, jdUt1, jdTdb, opts = {}) {
    const { nutation: useNut = true, polar = null } = opts;
    let w = v;
    if (polar) w = polarMotion(w, polar[0], polar[1]);
    if (!useNut) return mulT(precessionMatrix(jdTdb), rotZ(w, gmstRad(jdUt1)));
    const g = siderealAngle(jdUt1, jdTdb, opts);
    return mulT(precessionMatrix(jdTdb), trueToMean(rotZ(w, g.gast), g.eps0, g.dPsi, g.eps));
}

/**
 * Greenwich APPARENT sidereal time (rad) = GMST + the equation of the
 * equinoxes Δψ·cos ε, with the nutation it used: DE440's own (the full IAU
 * 1980 series it was fitted with) when `opts.lunar` covers the instant,
 * the 4-term series otherwise (`source` says which). `opts.dPsi`/`dEps`
 * add offsets (rad) for the budget. earthToJ2000 is built on this.
 */
export function siderealAngle(jdUt1, jdTdb, opts = {}) {
    const { dPsi = 0, dEps = 0, lunar = null } = opts;
    const n = nutation((jdTdb - 2451545) / 36525);
    const dn = lunar?.covers(jdTdb) ? lunar.nutation(jdTdb) : null;
    const dp = (dn ? dn.dPsi : n.dPsi) + dPsi, eps = (dn ? n.eps0 + dn.dEps : n.eps) + dEps;
    const gmst = gmstRad(jdUt1);
    return { gmst, gast: gmst + dp * Math.cos(eps), dPsi: dp, eps, eps0: n.eps0, source: dn ? 'de440' : 'iau1980-4term' };
}

/**
 * Polar motion: Earth-fixed (ITRS) → terrestrial intermediate (TIRS),
 * W = R3(−s′)·R2(x_p)·R1(y_p) in IERS frame-rotation notation (s′, tens of
 * microarcseconds, is dropped). The celestial intermediate pole sits at
 * (x_p, −y_p, 1) in the ITRS, and W carries it onto the z axis — the gate's
 * identity. Before 2026-12-12 polar motion was only used to SIZE the effect
 * in the budget; now Bulletin A's values are applied.
 */
export function polarMotion(v, xp, yp) { return rotY(rotX(v, -yp), -xp); }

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

/**
 * The station's Earth-fixed position at `jd`: a published station is moved
 * along its published velocity (`opts.plate === false` holds it at its epoch),
 * anything else is its geodetic latitude / longitude / height.
 */
export function stationEcef(site, jd, opts = {}) {
    if (site.published) return publishedEcef(site.published, opts.plate === false ? site.published.epochJd : jd);
    return geodeticToEcef(site.lat, site.lon, site.h ?? 0).r;
}

/** The station at UT1/TDB: J2000 position and up/east/north directions. */
export function stationAt(site, jdUt1, jdTdb, opts = {}) {
    const g = geodeticToEcef(site.lat, site.lon, site.h ?? 0);
    const T = v => earthToJ2000(v, jdUt1, jdTdb, opts);
    return { r: T(stationEcef(site, jdTdb, opts)), up: T(g.up), east: T(g.east), north: T(g.north) };
}

// ─── Solid-Earth tide ────────────────────────────────────────────────────────
// IERS Conventions 2010 §7.1.1, step 1: the in-phase degree-2 displacement
// with the latitude dependence of the Love and Shida numbers, plus degree 3.
// The ITRF is a conventional TIDE-FREE frame, so the whole formula applies
// (nothing permanent is put back). Step 2 — the frequency dependence, of which
// the K1 term is ~1.3 cm — and the out-of-phase and l(1) terms (mm) are NOT
// computed; the budget carries them. Numbers FROM MEMORY (`verified: false`).
export const TIDE = Object.freeze({
    re: 6378136.6, h20: 0.6078, h22: -0.0006, l20: 0.0847, l22: 0.0002, h3: 0.292, l3: 0.015,
    step2: 0.013,                     // m, the omitted frequency-dependent part, one-way bound
    verified: false,
});

/**
 * Displacement (m, same frame as the inputs) of a station at `r` with geodetic
 * latitude `latRad`, raised by bodies at geocentric `bodies` = [{ pos, gm }].
 * `k` scales the Love numbers (the budget perturbs it).
 */
export function solidTide(r, latRad, bodies, k = 1) {
    const T = TIDE, rr = norm(r), rh = scale(r, 1 / rr);
    const p2 = (3 * Math.sin(latRad) ** 2 - 1) / 2;
    const h2 = (T.h20 + T.h22 * p2) * k, l2 = (T.l20 + T.l22 * p2) * k;
    let d = [0, 0, 0];
    for (const b of bodies) {
        const R = norm(b.pos), Rh = scale(b.pos, 1 / R), c = dot(Rh, rh);
        const tang = sub(Rh, scale(rh, c));
        const f2 = b.gm * T.re ** 4 / (GM.earth * R ** 3), f3 = f2 * T.re / R;
        d = add(d, scale(rh, f2 * h2 * (1.5 * c * c - 0.5) + f3 * T.h3 * k * (2.5 * c ** 3 - 1.5 * c)));
        d = add(d, scale(tang, f2 * 3 * l2 * c + f3 * T.l3 * k * (7.5 * c * c - 1.5)));
    }
    return d;
}

// ─── Earth orientation (IERS Bulletin A, baked) ──────────────────────────────
/**
 * Polar motion and UT1 − UTC at UTC Modified Julian Date `mjd` from the baked
 * table (data/orbit-precision/eop.json, scripts/bake-orbit-eop.py), linearly
 * interpolated between daily rows. Null outside the table. `predicted` is true
 * when either bracketing row is a Bulletin A PREDICTION; `daysAhead` is how far
 * past the last observed row the instant lies.
 */
export function eopAt(eop, mjd) {
    if (!eop) return null;
    const x = mjd - eop.mjd0, i = Math.floor(x);
    if (!(i >= 0 && i < eop.n - 1) && !(i === eop.n - 1 && x === i)) return null;
    const j = Math.min(i + 1, eop.n - 1), f = x - i;
    const lin = (arr, k) => (arr[i] + (arr[j] - arr[i]) * f) * k;
    const UAS = 1e-6 * ARCSEC, TUS = 1e-7;
    return {
        xp: lin(eop.xp, UAS), yp: lin(eop.yp, UAS), ut1: lin(eop.ut1, TUS),
        sigmaXp: lin(eop.exp, UAS), sigmaYp: lin(eop.eyp, UAS), sigmaUt1: lin(eop.eut1, TUS),
        predicted: eop.ut1Flag[i] === 'P' || eop.ut1Flag[j] === 'P' || eop.pmFlag[i] === 'P' || eop.pmFlag[j] === 'P',
        daysAhead: Math.max(0, mjd - eop.lastObservedMjd),
    };
}

/**
 * Reflector offset from the Moon's centre in J2000, at TDB. `tilt` (rad, [x,y,z])
 * rotates the body frame and `meDz` (arcsec) the PA → ME z angle, for the budget.
 * With `lunar` (js/de440-moon.js) covering the instant, a published reflector
 * is placed in DE440's own principal-axis frame — no IAU axes, no PA → ME step.
 */
export function reflectorOffset(refl, jdTdb, tilt = null, meDz = 0, lunar = null) {
    if (lunar && refl.pa && lunar.covers(jdTdb)) {
        let b = refl.pa;
        if (tilt) b = rotZ(rotY(rotX(b, tilt[0]), tilt[1]), tilt[2]);
        return paToIcrf(lunar.paMatrix(jdTdb), b);
    }
    const A = moonAxes(jdTdb);
    const p = refl.lat * D2R, l = refl.lon * D2R;
    let b = refl.pa ? (meDz ? paToMe(refl.pa, meDz) : refl.me)
        : [refl.r * Math.cos(p) * Math.cos(l), refl.r * Math.cos(p) * Math.sin(l), refl.r * Math.sin(p)];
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
    const eOpts = { dPsi: opts.dPsi, dEps: opts.dEps, polar: opts.polar, nutation: opts.nutation, plate: opts.plate, lunar: opts.lunar };
    const latRad = site.lat * D2R, tideK = opts.tide === false ? 0 : (opts.tideScale ?? 1);
    const stationBary = dt => {
        const [S, E, M] = bodies(dt);
        const st = stationAt(site, jdUtc + ut1 + dt / DAY, jdTdb + dt / DAY, eOpts);
        let r = st.r;
        if (tideK) r = add(r, solidTide(r, latRad, [{ pos: sub(M, E), gm: GM.moon }, { pos: sub(S, E), gm: GM.sun }], tideK));
        if (opts.stationShift) r = add(r, opts.stationShift);
        return { pos: add(E, r), st };
    };
    const reflBary = dt => {
        const [, , M] = bodies(dt);
        const off = reflectorOffset(refl, jdTdb + dt / DAY, opts.tilt, opts.meDz, opts.lunar);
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
            dot(scale(reflectorOffset(refl, jdTdb + t1 / DAY, null, 0, opts.lunar), 1 / refl.r), scale(sub(s0.pos, R1), 1 / norm(sub(s0.pos, R1))))))),
    };
}

// ─── The error budget ────────────────────────────────────────────────────────
// Uncertainties applied to the inputs (each re-solves the round trip).
// UT1 − UTC and polar motion carry IERS Bulletin A's OWN stated error for the
// day (observed rows ~10 µs / 0.03 mas; predictions grow with lead time), or
// the entered value's ±0.1 ms, or — outside the baked table — the definitional
// ±0.9 s and a typical ±0.3″ with polar motion not applied.
export const BUDGET_INPUTS = Object.freeze({
    ut1Unknown: 0.9, ut1Known: 1e-4,                 // s
    polar: 0.3 * ARCSEC,                              // typical |x_p|, |y_p|, when no table value applies
    nutationPsi: 0.5 * ARCSEC, nutationEps: 0.1 * ARCSEC,   // truncation of the 4-term series (Meeus' stated accuracy)
    lunarFrame: 150 / 1737400,                        // IAU 2009 axes vs the mean-Earth frame, ~150 m at the surface (from memory)
    lunarFrameDE: 0.1 * ARCSEC,                       // Pavlov's (EPM) PA frame vs DE440's: ASSUMED ±0.1″ (≈ 0.85 m), not measured
    nutationDEPsi: 0.06 * ARCSEC, nutationDEEps: 0.01 * ARCSEC,   // IAU 1980/1976 vs the observed pole: tens of mas (from memory)
    meZ: 0.1,                                         // arcsec, the PA → ME z angle written from memory
    plateRate: 0.001,                                 // m/yr, velocity uncertainty carried from each station's epoch
    tideLove: 0.05,                                   // fractional, the Love and Shida numbers
    pressure: 20,                                     // hPa, weather against the standard atmosphere
    mapping: 0.05,                                    // fractional, the mapping function at moderate elevation
    memoryCoord: 100,                                 // m, a station still written from memory
    verified: false,
});
// Not computed here; sizes are one-way, typical, from memory.
export const BUDGET_NOT_MODELLED = Object.freeze([
    { term: 'Ocean and atmospheric loading at the station', size: 'mm to a few cm' },
    { term: 'Lunar solid-body tide at the reflector', size: '~0.1 m' },
    { term: 'Station frame transformation (GCRS → BCRS)', size: 'a few cm' },
    { term: 'Celestial pole offsets dX, dY (Bulletin A gives them against IAU 2000A, not the IAU 1980 series used here)', size: 'inside the nutation row' },
]);

/**
 * One-way range uncertainty (m) per input, by perturbation. `opts.eop` is the
 * eopAt() answer the prediction used (or null); `opts.moonModel` (m) is the
 * integrated Moon's own gap to DE440 (the live week check).
 */
export function errorBudget(shot, opts = {}) {
    const base = roundTrip(shot, opts).roundTrip;
    if (base == null) return null;
    const dm = (o) => { const t = roundTrip(shot, { ...opts, ...o }).roundTrip; return t == null ? 0 : Math.abs(t - base) * C / 2; };
    const both = (f) => Math.max(f(1), f(-1));
    const B = BUDGET_INPUTS, eop = opts.eop ?? null, site = shot.site, refl = shot.refl;
    const fmtS = x => x >= 1e-3 ? (x * 1e3).toFixed(1) + ' ms' : (x * 1e6).toFixed(0) + ' µs';
    const ahead = eop?.predicted ? 'predicted, ' + Math.round(eop.daysAhead) + ' d past the last observation' : 'observed';
    const ut1Sigma = opts.ut1Known ? B.ut1Known : eop ? eop.sigmaUt1 : B.ut1Unknown;
    const rows = [];
    rows.push({ id: 'ut1', short: 'Earth’s rotation',
        label: opts.ut1Known ? 'Earth rotation (UT1 − UTC as entered, ±0.1 ms)'
            : eop ? 'Earth rotation (UT1 − UTC from IERS Bulletin A, ' + ahead + ', ±' + fmtS(ut1Sigma) + ')'
            : 'Earth rotation (UT1 − UTC unknown, ±0.9 s)',
        m: both(s => dm({ ut1MinusUtc: (opts.ut1MinusUtc ?? 0) + s * ut1Sigma })) });
    const p0 = opts.polar ?? [0, 0], sx = eop ? eop.sigmaXp : B.polar, sy = eop ? eop.sigmaYp : B.polar;
    rows.push({ id: 'polar', short: 'polar motion',
        label: eop ? 'Polar motion (Bulletin A, ' + ahead + ', ±' + (Math.max(sx, sy) / ARCSEC * 1e3).toFixed(2) + ' mas)' : 'Polar motion (±0.3″, not applied: outside the table)',
        m: Math.hypot(both(s => dm({ polar: [p0[0] + s * sx, p0[1]] })), both(s => dm({ polar: [p0[0], p0[1] + s * sy] }))) });
    const de = !!(opts.lunar?.covers(shot.jdTdb) && refl.pa);
    const nPsi = de ? B.nutationDEPsi : B.nutationPsi, nEps = de ? B.nutationDEEps : B.nutationEps, tiltS = de ? B.lunarFrameDE : B.lunarFrame;
    rows.push({ id: 'nutation', short: 'the nutation series',
        label: de ? 'Nutation (DE440’s IAU 1980 series vs the observed pole, ±0.06″ / ±0.01″, from memory)' : 'Nutation series (4 terms; ±0.5″ / ±0.1″)',
        m: Math.hypot(both(s => dm({ dPsi: s * nPsi })), both(s => dm({ dEps: s * nEps }))) });
    rows.push({ id: 'lunarFrame', short: 'the Moon’s orientation',
        label: de ? 'Lunar orientation (DE440 librations; the reflectors’ PA frame vs DE440’s, assumed ±0.1″)' : 'Lunar orientation (IAU 2009 vs mean-Earth, ~150 m)',
        m: Math.hypot(...[0, 1, 2].map(k => both(s => dm({ tilt: [0, 1, 2].map(j => j === k ? s * tiltS : 0) })))) });
    // A coordinate error moves the range by at most its own size (along the line of sight).
    const years = site.published ? Math.abs((shot.jdTdb - site.published.epochJd) / 365.25) : 0;
    const stSigma = site.published ? Math.hypot(site.sigma, B.plateRate * years) : (site.sigma ?? B.memoryCoord);
    rows.push({ id: 'station', short: 'the station coordinates',
        label: site.published ? 'Station coordinates (published ±' + (site.sigma * 1000).toFixed(0) + ' mm, + ±1 mm/yr over ' + years.toFixed(1) + ' yr of plate motion)'
            : site.user ? 'Station coordinates (your location, no height: ±' + stSigma + ' m)' : 'Station coordinates (from memory, ±' + stSigma + ' m)',
        m: stSigma });
    rows.push({ id: 'reflector', short: 'the reflector coordinates',
        label: !refl.pa ? 'Reflector coordinates (from memory, ±100 m)'
            : de ? 'Reflector coordinates (published ±' + (refl.sigma * 100).toFixed(0) + ' cm, in the PA frame)'
            : 'Reflector coordinates (published ±' + (refl.sigma * 100).toFixed(0) + ' cm; PA → ME z angle ±' + B.meZ + '″)',
        m: !refl.pa ? 100 : de ? refl.sigma : Math.hypot(refl.sigma, both(s => dm({ meDz: s * B.meZ }))) });
    rows.push({ id: 'tide', short: 'the solid-Earth tide model', label: 'Solid-Earth tide (Love numbers ±5 %, step 2 omitted ±1.3 cm)',
        m: Math.hypot(both(s => dm({ tideScale: 1 + s * B.tideLove })), TIDE.step2) });
    rows.push({ id: 'tropo', short: 'the troposphere', label: 'Troposphere (±20 hPa, ±5 % mapping)',
        m: Math.hypot(both(s => dm({ pressure: pressureAt(site.h ?? 0) + s * B.pressure })), both(s => dm({ mapScale: 1 + s * B.mapping }))) });
    if (opts.moonModel != null) rows.push({ id: 'moon', short: 'the Moon’s centre', label: 'Moon centre (the model’s measured gap to DE440)', m: opts.moonModel });
    const total = Math.hypot(...rows.map(r => r.m));
    return { rows, total, notModelled: BUDGET_NOT_MODELLED };
}

/**
 * What the new terms are worth in THIS shot (one-way metres, signed: with the
 * term minus without): the solid-Earth tide, polar motion, and plate motion
 * since the station's published epoch. Null when there is no shot.
 */
export function contributions(shot, opts = {}) {
    const base = roundTrip(shot, opts).roundTrip;
    if (base == null) return null;
    const d = o => (base - roundTrip(shot, { ...opts, ...o }).roundTrip) * C / 2;
    return {
        tide: d({ tide: false }),
        polar: opts.polar ? d({ polar: null }) : 0,
        plate: shot.site.published ? d({ plate: false }) : 0,
    };
}
