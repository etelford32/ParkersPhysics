/**
 * orbits.js — where the S-stars are, at any date (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * No DOM, no ambient time: every function takes the date it is asked about.
 * Gate: node tests/sgra-orbits.mjs.
 *
 * TWO KINDS OF ORBIT, because the papers publish two kinds of element:
 *
 *  - gravity2024 (S2, S29, S38, S55): OSCULATING elements at a stated date
 *    near apocentre. An osculating ellipse is only the orbit's tangent at that
 *    date, so it is turned into a position and a velocity there and the
 *    first post-Newtonian equation of motion is integrated from it — the
 *    Schwarzschild precession comes out of the equation, it is not added.
 *    (Drawing the published ellipse as it stands puts S2 0.13 mas off at closest
 *    approach, more than GRAVITY's own error bar; the gate measures it.)
 *  - gillessen2017 (the rest): a Kepler ellipse with its own fitted period,
 *    used exactly as fitted. Their errors are far larger than the precession.
 *
 * FRAME: [N, E, away] in AU, Sgr A* at the origin, 'away' = farther from us.
 * Node Ω is the position angle (N through E) where the star crosses the sky
 * plane going AWAY from us; i > 90° is clockwise on the sky.
 *
 * SPIN: `spin` is the hole's spin (0 to 1 of the maximum) times its direction, a
 * vector in the frame above. It adds frame dragging and the flattening that a
 * spinning hole of that spin must have. Nobody has measured it, so every orbit
 * is drawn without it unless asked (js/sgra/s301.js asks). Left out, the
 * numbers are what they were, bit for bit.
 * HANDEDNESS: north, east, away is a LEFT-handed set of axes (north × east points
 * at us), so `cross` here carries the sign that makes it the real one. A spin or
 * an angular momentum from this file is a true arrow in space.
 *
 * LIGHT DELAY: a star on the far side is seen later than one on the near side
 * (S2: up to days). skyAt() solves t_seen = t_star + away/c.
 */
import { STARS, SGRA_MASS_MSUN, SGRA_DIST_PC } from './stars-data.js';

export const MASS_MSUN = SGRA_MASS_MSUN[0];
export const DIST_PC = SGRA_DIST_PC[0];
/** AU per Julian year. */
export const C_AU_YR = 299792.458 * 31557600 / 149597870.7;
/** GM in AU³/yr² (Gaussian constant × 365.25 d). */
export const GM = (0.01720209895 * 365.25) ** 2 * MASS_MSUN;
/** GM/c² in AU. */
export const RG_AU = GM / C_AU_YR ** 2;
export const KMS_PER_AU_YR = 149597870.7 / 31557600;
/** One AU at Sgr A* in milliarcseconds. */
export const MAS_PER_AU = 1000 / DIST_PC;
const D = Math.PI / 180, TAU = 2 * Math.PI;

export const yearOfMs = (ms) => 2000 + (ms / 86400000 + 2440587.5 - 2451545) / 365.25;
export const msOfYear = (yr) => ((yr - 2000) * 365.25 + 2451545 - 2440587.5) * 86400000;

/** Eccentric anomaly; bisection-guarded Newton, exact to 1e-14 for e < 1. */
export function solveKepler(M, e) {
    let m = M % TAU; if (m > Math.PI) m -= TAU; if (m < -Math.PI) m += TAU;
    const s = m < 0 ? -1 : 1; m = Math.abs(m);
    let lo = 0, hi = Math.PI, E = Math.min(Math.PI, m + e * Math.sin(m) / (1 - Math.sin(m + e) + Math.sin(m)));
    for (let k = 0; k < 60; k++) {
        const f = E - e * Math.sin(E) - m;
        if (f > 0) hi = E; else lo = E;
        let n = E - f / (1 - e * Math.cos(E));
        if (!(n > lo && n < hi)) n = (lo + hi) / 2;
        if (Math.abs(n - E) < 1e-15) { E = n; break; }
        E = n;
    }
    return s * E;
}

/** Orbit basis: P toward pericentre, Q ninety degrees ahead, in [N, E, away]. */
export function basis(iDeg, nodeDeg, argDeg) {
    const ci = Math.cos(iDeg * D), si = Math.sin(iDeg * D), cO = Math.cos(nodeDeg * D), sO = Math.sin(nodeDeg * D);
    const cw = Math.cos(argDeg * D), sw = Math.sin(argDeg * D);
    return {
        P: [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si],
        Q: [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si],
    };
}

/** Position angle (E of N, degrees) of the orbital angular momentum on the sky. */
export const angularMomentumPA = (nodeDeg) => (((nodeDeg + 90) % 360) + 360) % 360;

/** Kepler state [N,E,away, vN,vE,vAway] in AU and AU/yr. */
export function keplerState({ a, e, i, node, arg, tPeri, period }, t) {
    const n = TAU / period, E = solveKepler(n * (t - tPeri), e), cE = Math.cos(E), sE = Math.sin(E), b = Math.sqrt(1 - e * e);
    const x = a * (cE - e), y = a * b * sE, d = n * a / (1 - e * cE), vx = -d * sE, vy = d * b * cE;
    const { P, Q } = basis(i, node, arg);
    return [0, 1, 2].map((k) => P[k] * x + Q[k] * y).concat([0, 1, 2].map((k) => P[k] * vx + Q[k] * vy));
}

/** The true cross product of two arrows given as [N, E, away] (see HANDEDNESS). */
export const cross = (a, b) => [a[2] * b[1] - a[1] * b[2], a[0] * b[2] - a[2] * b[0], a[1] * b[0] - a[0] * b[1]];
/**
 * What a spinning hole adds to the pull (AU/yr²): frame dragging, 2G/c²r³ [3 (r·J)(r×v)/r² + v×J]
 * with J = χ GM²/c, and the flattening Q = −χ² G²M³/c⁴ of a hole that is nothing but mass and spin.
 */
function addSpin(s, out, S) {
    const x = s[0], y = s[1], z = s[2], vx = s[3], vy = s[4], vz = s[5], r2 = x * x + y * y + z * z, r = Math.sqrt(r2);
    const rv0 = z * vy - y * vz, rv1 = x * vz - z * vx, rv2 = y * vx - x * vy, k = 2 * GM * GM / C_AU_YR ** 3 / (r2 * r), rs = x * S[0] + y * S[1] + z * S[2], d = 3 * rs / r2;
    out[3] += k * (d * rv0 + vz * S[1] - vy * S[2]); out[4] += k * (d * rv1 + vx * S[2] - vz * S[0]); out[5] += k * (d * rv2 + vy * S[0] - vx * S[1]);
    const q = -1.5 * GM * RG_AU * RG_AU / (r2 * r2 * r), c = S[0] * S[0] + S[1] * S[1] + S[2] * S[2] - 5 * rs * rs / r2;
    out[3] += q * (c * x + 2 * rs * S[0]); out[4] += q * (c * y + 2 * rs * S[1]); out[5] += q * (c * z + 2 * rs * S[2]);
}
/** 1PN test-particle acceleration in Schwarzschild (harmonic coordinates). pn = 0 is Newton. spin: see SPIN. */
function accel(s, out, pn, spin) {
    const r2 = s[0] * s[0] + s[1] * s[1] + s[2] * s[2], r = Math.sqrt(r2), g = GM / (r2 * r);
    const v2 = s[3] * s[3] + s[4] * s[4] + s[5] * s[5], rv = s[0] * s[3] + s[1] * s[4] + s[2] * s[5];
    const k = pn / C_AU_YR ** 2, A = -g + g * k * (4 * GM / r - v2), B = 4 * g * k * rv;
    out[0] = s[3]; out[1] = s[4]; out[2] = s[5];
    out[3] = A * s[0] + B * s[3]; out[4] = A * s[1] + B * s[4]; out[5] = A * s[2] + B * s[5];
    if (spin) addSpin(s, out, spin);
}

/**
 * A trajectory integrated outward from (t0, s0) on demand, both ways, with RK4
 * at a step set by the local free-fall time; read back by quintic Hermite.
 */
function trajectory(t0, s0, pn = 1, spin = null, fine = 1) {
    const mk = () => { const k = new Float64Array(6); accel(s0, k, pn, spin); return { t: [t0], s: [Float64Array.from(s0)], a: [k] }; };
    const side = { 1: mk(), '-1': mk() };
    const k2 = new Float64Array(6), k3 = new Float64Array(6), k4 = new Float64Array(6), y = new Float64Array(6);
    const extend = (d, tTo) => {
        const L = side[d];
        while (d * (tTo - L.t[L.t.length - 1]) > -1e-9) {
            const s = L.s[L.s.length - 1], k1 = L.a[L.a.length - 1];
            const h = d * 0.012 * Math.sqrt(Math.hypot(s[0], s[1], s[2]) ** 3 / GM) / fine;
            const at = (o, k, f) => { for (let j = 0; j < 6; j++) y[j] = s[j] + f * k[j]; accel(y, o, pn, spin); };
            at(k2, k1, h / 2); at(k3, k2, h / 2); at(k4, k3, h);
            const n = new Float64Array(6); for (let j = 0; j < 6; j++) n[j] = s[j] + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]);
            const a = new Float64Array(6); accel(n, a, pn, spin);
            L.t.push(L.t[L.t.length - 1] + h); L.s.push(n); L.a.push(a);
        }
    };
    const read = (t) => {
        const d = t >= t0 ? 1 : -1, L = side[d]; extend(d, t);
        let lo = 0, hi = L.t.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (d * (t - L.t[m]) >= 0) lo = m; else hi = m; }
        const h = L.t[hi] - L.t[lo], u = h ? (t - L.t[lo]) / h : 0, u2 = u * u, u3 = u2 * u, u4 = u3 * u, u5 = u4 * u;
        const A = L.s[lo], B = L.s[hi], a = L.a[lo], b = L.a[hi], out = new Array(6);
        const H = [1 - 10 * u3 + 15 * u4 - 6 * u5, u - 6 * u3 + 8 * u4 - 3 * u5, (u2 - 3 * u3 + 3 * u4 - u5) / 2,
            (u3 - 2 * u4 + u5) / 2, -4 * u3 + 7 * u4 - 3 * u5, 10 * u3 - 15 * u4 + 6 * u5];
        const G = h ? [(-30 * u2 + 60 * u3 - 30 * u4) / h, 1 - 18 * u2 + 32 * u3 - 15 * u4, h * (2 * u - 9 * u2 + 12 * u3 - 5 * u4) / 2,
            h * (3 * u2 - 8 * u3 + 5 * u4) / 2, -12 * u2 + 28 * u3 - 15 * u4, (30 * u2 - 60 * u3 + 30 * u4) / h] : [0, 1, 0, 0, 0, 0];
        for (let j = 0; j < 3; j++) {
            const q = [A[j], h * A[j + 3], h * h * a[j + 3], h * h * b[j + 3], h * B[j + 3], B[j]];
            out[j] = H[0] * q[0] + H[1] * q[1] + H[2] * q[2] + H[3] * q[3] + H[4] * q[4] + H[5] * q[5];
            const g = [A[j], A[j + 3], a[j + 3], b[j + 3], B[j + 3], B[j]];
            out[j + 3] = G[0] * g[0] + G[1] * g[1] + G[2] * g[2] + G[3] * g[3] + G[4] * g[4] + G[5] * g[5];
        }
        return out;
    };
    /** Drop what was stored before t, for runs of thousands of years that only look forward. */
    read.forget = (t) => { const L = side[1]; let k = 0; while (k < L.t.length - 3 && L.t[k + 1] < t) k++; for (const q of ['t', 's', 'a']) L[q].splice(0, k); };
    return read;
}

/** Plain numbers for one table row: a in AU, the period (fitted, or from M and D). */
export function elementsOf(star) {
    const a = star.aAs[0] * DIST_PC;
    return {
        a, e: star.e[0], i: star.iDeg[0], node: star.nodeDeg[0], arg: star.argDeg[0], tPeri: star.tPeri[0],
        period: star.periodYr ? star.periodYr[0] : TAU * Math.sqrt(a ** 3 / GM),
    };
}

/** Schwarzschild advance of pericentre per orbit, arcminutes: 6πGM / a(1−e²)c². */
export const precessionArcmin = (el) => 6 * Math.PI * RG_AU / (el.a * (1 - el.e ** 2)) / D * 60;

/** One star ready to be asked for its state. pn = 0 turns relativity off (the control); spin turns the hole's spin on; fine > 1 takes shorter steps; start {t, s} sets out from that state instead of the row's. */
export function makeStar(row, { pn = 1, spin = null, fine = 1, start = null } = {}) {
    const el = elementsOf(row), integrated = row.tOsc != null;
    const stateAt = integrated
        ? trajectory(start ? start.t : row.tOsc, start ? start.s : keplerState(el, row.tOsc), pn, spin, fine)
        : (t) => keplerState(el, t);
    return { row, name: row.name, el, integrated, stateAt, forget: stateAt.forget, rPeri: el.a * (1 - el.e), rApo: el.a * (1 + el.e), precession: precessionArcmin(el) };
}

export const makeStars = (rows = STARS, o) => rows.map((r) => makeStar(r, o));

/** The star's state when the light now arriving left it. */
export function seenState(star, tSeen, { delay = true } = {}) {
    let t = tSeen, s = star.stateAt(t);
    if (delay) for (let k = 0; k < 3; k++) { t = tSeen - s[2] / C_AU_YR; s = star.stateAt(t); }
    return s;
}

/**
 * What an astronomer measures at date t (Julian year).
 * dRA, dDec in mas (dRA is on-sky, East positive); r, away in AU; speed in km/s;
 * rv in km/s as a spectrograph reads it: Doppler × time dilation × gravity.
 */
export function skyAt(star, t, o) {
    const s = seenState(star, t, o), r = Math.hypot(s[0], s[1], s[2]);
    const v = Math.hypot(s[3], s[4], s[5]), b = v / C_AU_YR, bl = s[5] / C_AU_YR;
    const z = (1 + bl) / Math.sqrt(1 - b * b) / Math.sqrt(1 - 2 * RG_AU / r) - 1;
    return {
        dRA: s[1] * MAS_PER_AU, dDec: s[0] * MAS_PER_AU, away: s[2], r,
        speed: v * KMS_PER_AU_YR, rv: z * 299792.458,
        rvRelativity: (z - bl) * 299792.458, delayDays: s[2] / C_AU_YR * 365.25,
    };
}

/** Next closest approach after t (Julian year): time, and distance reached. */
export function nextPericentre(star, t) {
    const P = star.el.period; let k = Math.floor((t - star.el.tPeri) / P);
    for (; ; k++) {
        let c = star.el.tPeri + k * P;
        if (star.integrated) { // the integrated orbit's own minimum near there
            const f = (x) => { const s = star.stateAt(x); return s[0] * s[3] + s[1] * s[4] + s[2] * s[5]; };
            let lo = c - 0.05 * P, hi = c + 0.05 * P;
            for (let q = 0; q < 60; q++) { const m = (lo + hi) / 2; if (f(m) < 0) lo = m; else hi = m; }
            c = (lo + hi) / 2;
        }
        if (c > t) return { t: c, sigma: Math.hypot(star.row.tPeri[1], Math.max(k, 0) * (star.row.periodYr ? star.row.periodYr[1] : star.row.periodErr || 0)), r: star.rPeri };
    }
}

const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
/**
 * How well the position is known at t: 1-sigma radius on the sky, mas, from the
 * published errors taken as INDEPENDENT. They are not (Ω and ω trade off when the
 * orbit is near face-on), and the papers print no covariance, so this is an
 * overestimate. Mass and distance errors are left out: they are tied to the period.
 */
export function skySigmaMas(star, t, n = 240) {
    let s = hash(star.name); const R = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s + 0.5) / 4294967296; };
    const N = () => Math.sqrt(-2 * Math.log(R())) * Math.cos(TAU * R());
    const row = star.row, el = star.el, k0 = keplerState(el, t); let q = 0;
    for (let k = 0; k < n; k++) {
        const j = (key) => row[key][1] * N();
        const a = el.a + j('aAs') * DIST_PC, e = Math.min(0.9995, Math.max(0, el.e + j('e')));
        const p = keplerState({ a, e, i: el.i + j('iDeg'), node: el.node + j('nodeDeg'), arg: el.arg + j('argDeg'), tPeri: el.tPeri + j('tPeri'), period: el.period + (row.periodYr ? j('periodYr') : 0) }, t);
        q += (p[0] - k0[0]) ** 2 + (p[1] - k0[1]) ** 2;
    }
    return Math.sqrt(q / n / 2) * MAS_PER_AU;
}

/** One revolution as [dRA, dDec, away AU] triples, equal steps in eccentric anomaly, for drawing. */
export function orbitPath(star, tMid, n = 256) {
    const out = new Float32Array((n + 1) * 3), P = star.el.period, e = star.el.e;
    const t0 = star.el.tPeri + Math.round((tMid - star.el.tPeri) / P) * P;
    for (let k = 0; k <= n; k++) {
        const E = -Math.PI + TAU * k / n, s = star.stateAt(t0 + P * (E - e * Math.sin(E)) / TAU);
        out[3 * k] = s[1] * MAS_PER_AU; out[3 * k + 1] = s[0] * MAS_PER_AU; out[3 * k + 2] = s[2];
    }
    return out;
}
