/**
 * spacecraft.js — spacecraft in orbit about Mercury (PURE).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * MERCURY_MESSENGER_PLAN.md M6. The trajectories are JPL Horizons' — MESSENGER's
 * reconstructed orbit (2011–2015) and BepiColombo MPO's (arrived November 2026; the
 * Horizons file reaches into April 2027 and is a PREDICTION past the last manoeuvre) —
 * baked by scripts/build-mercury-orbits.mjs as Mercury-centred ICRF state vectors at a
 * fixed 5-minute step. Nothing here propagates an orbit: positions between the baked
 * rows are a cubic Hermite through the two bracketing states (MEASURED against Horizons'
 * own 1-minute rows: ≤ 0.32 km on every track baked; linear interpolation is the gate's
 * negative control).
 *
 * What this module adds, each a function of the baked states and the page's own kernels:
 *   stateAt          position and velocity at an instant (UTC ms → TDB, see `ttMinusUtcS`)
 *   bodyPoint        the sub-spacecraft point and altitude in the page's IAU body frame
 *                    (orbit.js bodyMatrix — the frame the globe is drawn in)
 *   elements         osculating elements about Mercury's EQUATOR (inclination from the pole,
 *                    not the ecliptic), periapsis/apoapsis altitude, period, periapsis latitude
 *   illumination     the share of the solar DISC Mercury leaves visible — eclipse-geometry.js
 *                    shadowIllumination at TRUE radii (the site's one occultation law)
 *   betaDeg          the Sun's angle above the orbit plane, the number eclipse seasons follow
 *   planetFlux       infrared and reflected sunlight from Mercury on a NADIR-FACING plate —
 *                    the design load of a Mercury orbiter — integrated over the visible cap
 *                    with the page's ground temperature supplied by the caller
 *   orbitPasses      one record per orbit over a span: periapsis, apoapsis, eclipse minutes,
 *                    β, and the hottest planet load (what the "seasons" chart draws)
 *
 * TIME. Horizons rows are TDB; the page's clock is UTC. A 69 s slip moves a 3 km/s
 * spacecraft 200 km, so the conversion is exact to the leap second (`ttMinusUtcS`; TDB − TT
 * is ≤ 1.7 ms and ignored). The body frame is evaluated at the same TDB instant.
 *
 * LIMITS, said where the numbers are shown:
 *   · the flux is for a flat plate facing nadir — the spacecraft's real shape, attitude
 *     and its own temperature are not modelled; the ground is a Lambert emitter at the
 *     temperature the caller supplies, and reflects sunlight as a Lambert surface with the
 *     page's Bond albedo (`THERMAL`, from memory);
 *   · the eclipse is Mercury's sphere (2439.4 km) — terrain does not shadow a spacecraft;
 *   · a prediction is only as good as Horizons' current solution: a manoeuvre after it
 *     moves everything after it; the bake records the revision date and the page prints it.
 *
 * Node gate: tests/mercury-spacecraft.mjs (the pack round-trips to the metre; Hermite against
 * Horizons' own 1-minute rows with linear as the control; the sub-spacecraft point against
 * Horizons' own sub-observer point; Kepler elements round-trip; the Sun's direction against
 * Horizons'; the uniform-sphere view factor (R/r)² as the flux identity, with the plate's
 * cosine removed as the control).
 */

import { bodyMatrix, mercuryState, eclToEq, R_MERCURY_KM, GM_MERCURY_KM3S2, SOLAR_CONSTANT_1AU,
         SIGMA_SB, AU_KM, DEG, THERMAL } from './orbit.js';
import { shadowIllumination, SUN_RADIUS_KM } from '../eclipse-geometry.js';

export const R_KM = R_MERCURY_KM;
export const GM = GM_MERCURY_KM3S2;
const DAY_S = 86400;

// ─── time ───────────────────────────────────────────────────────────────────────────
/** TT − UTC (s) for the instants this page can show (2009 → now). TAI − UTC + 32.184. */
const LEAPS = [
    [Date.UTC(2009, 0, 1), 66.184],
    [Date.UTC(2012, 6, 1), 67.184],
    [Date.UTC(2015, 6, 1), 68.184],
    [Date.UTC(2017, 0, 1), 69.184],
];
export function ttMinusUtcS(ms) {
    let v = 65.184;                                    // 2006–2008
    for (const [t, d] of LEAPS) if (ms >= t) v = d;
    return v;
}
export const jdUtcFromMs = (ms) => ms / 86400000 + 2440587.5;
export const jdTdbFromMs = (ms) => jdUtcFromMs(ms) + ttMinusUtcS(ms) / DAY_S;
export function msFromJdTdb(jd) {
    let ms = (jd - 2440587.5) * 86400000;
    for (let i = 0; i < 2; i++) ms = (jd - ttMinusUtcS(ms) / DAY_S - 2440587.5) * 86400000;
    return ms;
}

// ─── the baked track: pack / unpack ──────────────────────────────────────────────────
// Six int32 columns (x, y, z in metres; vx, vy, vz in mm/s), each first-differenced, the
// whole buffer byte-shuffled into four planes (most significant first) — deltas of a smooth
// orbit are small numbers, and the shuffle puts their zero high bytes together for gzip.
const COLS = 6;
const SCALE = [1000, 1000, 1000, 1e6, 1e6, 1e6];       // km → m, km/s → mm/s

/** rows: [[jdTdb, x, y, z (km), vx, vy, vz (km/s)], …] on a uniform step. → bytes (not gzipped). */
export function packTrack(rows) {
    const n = rows.length;
    const cols = new Int32Array(n * COLS);
    for (let c = 0; c < COLS; c++) {
        let prev = 0;
        for (let i = 0; i < n; i++) {
            const v = Math.round(rows[i][1 + c] * SCALE[c]);
            if (!Number.isSafeInteger(v) || Math.abs(v - prev) > 2147483647) throw new Error('track value out of range');
            cols[c * n + i] = v - prev;
            prev = v;
        }
    }
    const raw = new Uint8Array(cols.buffer);
    const out = new Uint8Array(raw.length);
    const m = n * COLS;
    for (let k = 0; k < m; k++) for (let b = 0; b < 4; b++) out[(3 - b) * m + k] = raw[k * 4 + b];
    return out;
}

/**
 * Unpack one track. meta: { t0Jd (TDB), stepS, n }.
 * → { t0Jd, stepS, n, pos: Float64Array(3n) km, vel: Float64Array(3n) km/s }
 */
export function unpackTrack(meta, bytes, { shuffled = true } = {}) {
    const n = meta.n, m = n * COLS;
    if (bytes.length !== m * 4) throw new Error(`track length ${bytes.length} ≠ ${m * 4}`);
    const raw = new Uint8Array(m * 4);
    if (shuffled) { for (let k = 0; k < m; k++) for (let b = 0; b < 4; b++) raw[k * 4 + b] = bytes[(3 - b) * m + k]; }
    else raw.set(bytes);
    const cols = new Int32Array(raw.buffer);
    const pos = new Float64Array(3 * n), vel = new Float64Array(3 * n);
    for (let c = 0; c < COLS; c++) {
        let acc = 0;
        const dst = c < 3 ? pos : vel, k = c % 3;
        for (let i = 0; i < n; i++) { acc += cols[c * n + i]; dst[3 * i + k] = acc / SCALE[c]; }
    }
    return { t0Jd: meta.t0Jd, stepS: meta.stepS, n, pos, vel };
}

export function trackSpanMs(track) {
    return [msFromJdTdb(track.t0Jd), msFromJdTdb(track.t0Jd + (track.n - 1) * track.stepS / DAY_S)];
}

// ─── state at an instant ─────────────────────────────────────────────────────────────
/**
 * Cubic Hermite through the bracketing states. `jd` in TDB.
 * → { r: [x,y,z] km, v: [vx,vy,vz] km/s } ICRF, Mercury-centred; null outside the track.
 */
export function stateAtJd(track, jd, { linear = false } = {}) {
    const u = (jd - track.t0Jd) * DAY_S / track.stepS;
    if (!(u >= 0) || u > track.n - 1) return null;
    const i = Math.min(track.n - 2, Math.floor(u));
    const t = u - i, h = track.stepS;
    const P = track.pos, V = track.vel, a = 3 * i, b = a + 3;
    const r = [0, 0, 0], v = [0, 0, 0];
    if (linear) {
        for (let k = 0; k < 3; k++) { r[k] = P[a + k] + (P[b + k] - P[a + k]) * t; v[k] = V[a + k] + (V[b + k] - V[a + k]) * t; }
        return { r, v };
    }
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    const d00 = 6 * t2 - 6 * t, d10 = 3 * t2 - 4 * t + 1, d01 = -6 * t2 + 6 * t, d11 = 3 * t2 - 2 * t;
    for (let k = 0; k < 3; k++) {
        r[k] = h00 * P[a + k] + h10 * h * V[a + k] + h01 * P[b + k] + h11 * h * V[b + k];
        v[k] = (d00 * P[a + k] + d01 * P[b + k]) / h + d10 * V[a + k] + d11 * V[b + k];
    }
    return { r, v };
}
export const stateAt = (track, ms, o) => stateAtJd(track, jdTdbFromMs(ms), o);

// ─── frames ─────────────────────────────────────────────────────────────────────────
const mv = (M, x) => [M[0][0] * x[0] + M[0][1] * x[1] + M[0][2] * x[2],
                      M[1][0] * x[0] + M[1][1] * x[1] + M[1][2] * x[2],
                      M[2][0] * x[0] + M[2][1] * x[1] + M[2][2] * x[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const wrap360 = (d) => ((d % 360) + 360) % 360;

/** ICRF vector → Mercury body-fixed (x → 0° E, y → 90° E, z → north). jd in TDB. */
export const toBody = (r, jd) => mv(bodyMatrix(jd).R, r);

/** Sub-spacecraft point (planetocentric) and altitude above the 2439.4 km sphere. */
export function bodyPoint(r, jd) {
    const b = toBody(r, jd), d = len(b);
    return { latDeg: Math.asin(b[2] / d) / DEG, lonEastDeg: wrap360(Math.atan2(b[1], b[0]) / DEG),
             altKm: d - R_KM, body: b };
}

/** Mercury's equator frame without the spin (z → pole): elements are measured in it. */
function poleMatrix() {
    const R = bodyMatrix(2451545.0).R;                  // W = w0 there; remove it
    const W = bodyMatrix(2451545.0).Wdeg * DEG;
    const c = Math.cos(W), s = Math.sin(W);
    // R = Rz(W)·P  ⇒  P = Rz(−W)·R
    return [0, 1, 2].map(i => [0, 1, 2].map(j =>
        (i === 0 ? c * R[0][j] - s * R[1][j] : i === 1 ? s * R[0][j] + c * R[1][j] : R[2][j])));
}
const POLE = poleMatrix();

/**
 * Osculating two-body elements (GM = Mercury's) in the equator frame.
 * → { aKm, e, iDeg, raanDeg, argPeriDeg, nuDeg, periAltKm, apoAltKm, periodH, periLatDeg }
 */
export function elements(r0, v0) {
    const r = mv(POLE, r0), v = mv(POLE, v0);
    const rn = len(r), v2 = dot(v, v);
    const h = cross(r, v), hn = len(h);
    const eVec = r.map((x, k) => ((v2 - GM / rn) * x - dot(r, v) * v[k]) / GM);
    const e = len(eVec);
    const energy = v2 / 2 - GM / rn;
    const a = -GM / (2 * energy);
    const i = Math.acos(Math.max(-1, Math.min(1, h[2] / hn)));
    const nVec = [-h[1], h[0], 0], nn = Math.hypot(nVec[0], nVec[1]);
    let raan = nn > 1e-12 ? Math.atan2(nVec[1], nVec[0]) : 0;
    let argP = 0;
    if (e > 1e-12) {
        if (nn > 1e-12) {
            argP = Math.acos(Math.max(-1, Math.min(1, dot(nVec, eVec) / (nn * e))));
            if (eVec[2] < 0) argP = 2 * Math.PI - argP;
        } else argP = Math.atan2(eVec[1], eVec[0]);
    }
    let nu = e > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, dot(eVec, r) / (e * rn)))) : 0;
    if (dot(r, v) < 0) nu = 2 * Math.PI - nu;
    const out = { aKm: a, e, iDeg: i / DEG, raanDeg: wrap360(raan / DEG), argPeriDeg: wrap360(argP / DEG),
                  nuDeg: wrap360(nu / DEG), energy };
    if (a > 0 && e < 1) {
        out.periAltKm = a * (1 - e) - R_KM;
        out.apoAltKm = a * (1 + e) - R_KM;
        out.periodH = 2 * Math.PI * Math.sqrt(a * a * a / GM) / 3600;
    }
    // latitude of periapsis on the (non-rotating) equator frame = the body latitude
    out.periLatDeg = e > 1e-12 ? Math.asin(Math.max(-1, Math.min(1, eVec[2] / e))) / DEG : null;
    return out;
}

/** Kepler elements → state, the gate's round trip (equator frame turned back to ICRF). */
export function stateFromElements({ aKm, e, iDeg, raanDeg, argPeriDeg, nuDeg }) {
    const p = aKm * (1 - e * e), nu = nuDeg * DEG;
    const rp = p / (1 + e * Math.cos(nu));
    const xo = [rp * Math.cos(nu), rp * Math.sin(nu), 0];
    const vo = [-Math.sqrt(GM / p) * Math.sin(nu), Math.sqrt(GM / p) * (e + Math.cos(nu)), 0];
    const O = raanDeg * DEG, w = argPeriDeg * DEG, i = iDeg * DEG;
    const co = Math.cos(O), so = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(i), si = Math.sin(i);
    const Q = [[co * cw - so * sw * ci, -co * sw - so * cw * ci, so * si],
               [so * cw + co * sw * ci, -so * sw + co * cw * ci, -co * si],
               [sw * si, cw * si, ci]];
    const re = mv(Q, xo), ve = mv(Q, vo);
    // equator frame → ICRF is POLEᵀ
    const PT = [0, 1, 2].map(i2 => [0, 1, 2].map(j => POLE[j][i2]));
    return { r: mv(PT, re), v: mv(PT, ve) };
}

// ─── the Sun ─────────────────────────────────────────────────────────────────────────
/** The Sun as seen from Mercury's centre, ICRF km (orbit.js mean elements — the page's Mercury). */
export function sunFromMercuryKm(ms) {
    const s = mercuryState(ms);
    return eclToEq([-s.xAU * AU_KM, -s.yAU * AU_KM, -s.zAU * AU_KM]);
}

/** Share of the solar disc visible from the spacecraft (1 lit, 0 umbra). */
export function illumination(r, sunKm) {
    const o = shadowIllumination({
        sunFromBody: { x: sunKm[0] - r[0], y: sunKm[1] - r[1], z: sunKm[2] - r[2] },
        occulterFromBody: { x: -r[0], y: -r[1], z: -r[2] },
        occulterRadiusKm: R_KM, sunRadiusKm: SUN_RADIUS_KM,
    });
    return o.lit;
}

/** β: the Sun's elevation above the orbit plane (deg). */
export function betaDeg(r, v, sunKm) {
    const h = cross(r, v), hn = len(h), sn = len(sunKm);
    return Math.asin(Math.max(-1, Math.min(1, dot(h, sunKm) / (hn * sn)))) / DEG;
}

// ─── the planet's load on a nadir plate ─────────────────────────────────────────────
export const PLATE = Object.freeze({ nPsi: 40, nPhi: 72 });

/**
 * Infrared + reflected sunlight from Mercury on a flat plate at the spacecraft facing nadir.
 * Both in BODY frame (km): rBody the spacecraft, sunBody the Sun direction (any length).
 * tempAt(latDeg, lonEastDeg) → K (the caller's ground temperature).
 * → { irWm2, albedoWm2, viewFactor }  — viewFactor = (R/r)² is the cap's own identity.
 *
 * Integrated over the directions the plate SEES (radiance is invariant along a ray): with η the
 * angle from nadir, flux = ∫ L cos η dΩ = ½ ∫∫ L dw dφ for w = sin²η ∈ [0, (R/r)²] — so a
 * uniform emitter is exact, and the rings are spaced evenly in the plate's own weight. Each ray
 * is followed to the ground it meets (the near intersection with the sphere). The gate checks it
 * against an independent integral over the GROUND on a non-uniform field.
 */
export function planetFlux(rBody, sunBody, tempAt, { albedo = THERMAL.bondAlbedo, emissivity = THERMAL.emissivity,
        solar = null, nPsi = PLATE.nPsi, nPhi = PLATE.nPhi, plateCos = true } = {}) {
    const d = len(rBody);
    if (!(d > R_KM)) return { irWm2: NaN, albedoWm2: NaN, viewFactor: NaN };
    const z = rBody.map(x => x / d);                         // zenith; nadir is −z
    const t0 = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const x = cross(t0, z), xn = len(x); for (let k = 0; k < 3; k++) x[k] /= xn;
    const y = cross(z, x);
    const sn = len(sunBody), s = sunBody.map(c => c / sn);
    const S = solar ?? SOLAR_CONSTANT_1AU / ((sn / AU_KM) ** 2 || 1);
    const wMax = (R_KM / d) ** 2;
    let ir = 0, alb = 0;
    // Rings uniform in τ with w = wMax·(1 − (1 − τ)²): the limb is refined, because near it a
    // small step in w is a long way over the ground (dψ/dw → ∞ at grazing) — uniform in w a
    // terminator near the limb cost 10 % at 1500 km (the gate's case).
    const dtau = 1 / nPsi, dphi = 2 * Math.PI / nPhi;
    for (let a = 0; a < nPsi; a++) {
        const tau = (a + 0.5) * dtau, om = 1 - tau;
        const w = wMax * (1 - om * om), dw = 2 * wMax * om * dtau;
        const sEta = Math.sqrt(w), cEta = Math.sqrt(1 - w);
        // ½ dw dφ is cos η dΩ; without the plate's cosine the weight is dΩ = dw dφ / (2 cos η)
        const wt = plateCos ? 0.5 * dw * dphi : 0.5 * dw * dphi / cEta;
        for (let b = 0; b < nPhi; b++) {
            const ph = (b + 0.5) * dphi, cp = Math.cos(ph), sp = Math.sin(ph);
            // ray direction from the spacecraft: nadir tilted by η toward azimuth φ
            const u = [-cEta * z[0] + sEta * (cp * x[0] + sp * y[0]),
                       -cEta * z[1] + sEta * (cp * x[1] + sp * y[1]),
                       -cEta * z[2] + sEta * (cp * x[2] + sp * y[2])];
            // near intersection of r + t·u with |p| = R
            const bq = dot(rBody, u), cq = d * d - R_KM * R_KM, disc = bq * bq - cq;
            if (disc < 0) continue;
            const tHit = -bq - Math.sqrt(disc);
            const p = [rBody[0] + tHit * u[0], rBody[1] + tHit * u[1], rBody[2] + tHit * u[2]];
            const n = p.map(c => c / R_KM);
            const lat = Math.asin(Math.max(-1, Math.min(1, n[2]))) / DEG, lon = wrap360(Math.atan2(n[1], n[0]) / DEG);
            const T = tempAt(lat, lon);
            if (Number.isFinite(T)) ir += wt * emissivity * SIGMA_SB * T ** 4 / Math.PI;
            const cz = dot(n, s);
            if (cz > 0) alb += wt * albedo * S * cz / Math.PI;
        }
    }
    return { irWm2: ir, albedoWm2: alb, viewFactor: wMax };
}

// ─── a span of orbits ────────────────────────────────────────────────────────────────
/**
 * Walk a track over [t0, t1] (ms UTC) every `stepS` and cut it into orbits at the periapses.
 * → { passes: [{ periMs, periAltKm, periLatDeg, apoAltKm, periodH, betaDeg, eclipseMin,
 *                penumbraMin }], samples? }
 * eclipse = time with less than half the solar disc visible (lit < 0.5), penumbra = time with
 * 0 < lit < 1. Altitude here is above the sphere (|r| − R): no body frame is needed to cut orbits.
 * `keep: true` also returns the samples ({ ms, altKm, lit }) — the one-orbit chart reads them.
 */
export function orbitPasses(track, t0, t1, { stepS = 60, sunEveryS = 600, keep = false } = {}) {
    const [s0, s1] = trackSpanMs(track);
    t0 = Math.max(t0, s0); t1 = Math.min(t1, s1);
    const ms = [], alt = [], lit = [];
    let sunT = -Infinity, sun = null;
    for (let t = t0; t <= t1; t += stepS * 1000) {
        if (t - sunT >= sunEveryS * 1000) { sun = sunFromMercuryKm(t); sunT = t; }
        const st = stateAtJd(track, jdTdbFromMs(t));
        if (!st) continue;
        ms.push(t); alt.push(len(st.r) - R_KM); lit.push(illumination(st.r, sun));
    }
    const peris = [];
    for (let i = 1; i < alt.length - 1; i++) if (alt[i] < alt[i - 1] && alt[i] <= alt[i + 1]) peris.push(i);
    const passes = [];
    for (let k = 0; k + 1 < peris.length; k++) {
        const a = peris[k], b = peris[k + 1];
        let apo = -Infinity, ecl = 0, pen = 0;
        for (let i = a; i < b; i++) {
            if (alt[i] > apo) apo = alt[i];
            if (lit[i] < 0.5) ecl += stepS;
            if (lit[i] > 0 && lit[i] < 1) pen += stepS;
        }
        const jd = jdTdbFromMs(ms[a]), st = stateAtJd(track, jd);
        passes.push({ periMs: ms[a], periAltKm: alt[a], periLatDeg: bodyPoint(st.r, jd).latDeg, apoAltKm: apo,
                      periodH: (ms[b] - ms[a]) / 3.6e6, betaDeg: betaDeg(st.r, st.v, sunFromMercuryKm(ms[a])),
                      eclipseMin: ecl / 60, penumbraMin: pen / 60 });
    }
    const out = { passes };
    if (keep) out.samples = ms.map((t, i) => ({ ms: t, altKm: alt[i], lit: lit[i] }));
    return out;
}

/** The pass (periapsis → next periapsis) containing `ms`, or null. */
export function passAt(passes, ms) {
    for (let i = passes.length - 1; i >= 0; i--) if (passes[i].periMs <= ms) return ms < passes[i].periMs + passes[i].periodH * 3.6e6 ? passes[i] : null;
    return null;
}

/**
 * A body-frame point (km) in the page's 3D stage frame (plan M6): the stage is SUN-FIXED (x toward
 * the Sun it draws, z north) with the ground turned under it by the drawn subsolar longitude, so a
 * body point at longitude λ is drawn at λ − λ☉. In R_M, so the orbit sits over the ground it
 * overflies whatever instant the stage shows.
 */
export function toStageMso(body, lonSSDeg) {
    const c = Math.cos(-lonSSDeg * DEG), s = Math.sin(-lonSSDeg * DEG);
    return [(c * body[0] - s * body[1]) / R_KM, (s * body[0] + c * body[1]) / R_KM, body[2] / R_KM];
}
