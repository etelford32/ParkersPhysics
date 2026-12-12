// THE FORCE-MODEL LADDER of the Orbit Precision Lab. PURE: no DOM, no fetch.
//
// One packed state y = [x, y, z, vx, vy, vz] per body, SI, barycentric J2000
// equatorial axes, TDB seconds since the model's epoch jd0. Body order is
// ladder.json's: Sun, Earth, Moon, then Mercury, Venus, Mars, Jupiter, Saturn,
// Uranus, Neptune, Pluto (planets are SYSTEM barycentres, as DE440 carries them).
//
// scripts/bake-orbit-ladder.py transcribes the SAME formulas in numpy and
// integrates them with scipy's DOP853. The two are not independent physics —
// the independent check of the physics is DE440 — they are independent
// IMPLEMENTATIONS, and tests/orbit-precision.mjs holds this file to that one.
// Change a formula here and there together, then re-bake.
//
// Rungs (cumulative, in this order — attribution depends on the order):
//   0 point masses · 1 + Earth J2 about the J2000 pole   (benchmark.js's original
//                                                         path, gravity-lab physics)
//   2 Earth J2–J4 about the IAU 1976 pole of date
//   3 + eight planets and Pluto
//   4 + general relativity: Einstein–Infeld–Hoffmann 1PN, β = γ = 1
//       (Moyer 2003 eq. 4-61; Park et al. 2021 eq. 1)
//   5 + Moon J2 about the IAU 2009 lunar pole
//   6 + Moon C22 in the IAU 2009 lunar body frame
// Figure forces act between the figure's owner and the Sun and Moon (Earth's)
// or Sun and Earth (Moon's), with the equal and opposite reaction on the
// owner. Orientations are PRESCRIBED (IAU models), never integrated, so the
// torques that would change them are not modelled — the first thing to build
// if a future rung needs integrated lunar librations.
import { RKF78_TABLEAU, YOSHIDA4_COEFFS } from '../gravity-lab/physics.js';

export const RUNGS = [
    { id: 'point',      label: 'Point masses',            detail: 'Sun, Earth and Moon as points' },
    { id: 'j2',         label: '+ Earth oblateness (J₂)', detail: 'Fixed J2000 spin axis' },
    { id: 'earth',      label: 'Earth J₂–J₄, true pole',  detail: 'Zonal harmonics about the precessing pole' },
    { id: 'planets',    label: '+ Planets',               detail: 'Mercury to Pluto, from DE440' },
    { id: 'relativity', label: '+ General relativity',    detail: 'Einstein–Infeld–Hoffmann 1PN' },
    { id: 'moonJ2',     label: '+ Moon’s flattening (J₂)', detail: 'IAU 2009 lunar pole' },
    { id: 'moonC22',    label: '+ Moon’s elongation (C₂₂)', detail: 'Long axis toward Earth' },
];
export const FULL_MODEL = RUNGS.length - 1;
const FLAGS = RUNGS.map((_, k) => ({
    earth: k >= 2, planets: k >= 3, eih: k >= 4, moon: k >= 5 ? (k >= 6 ? 2 : 1) : 0,
}));
export const rungFlags = k => FLAGS[k];

const DAY = 86400;
const D2R = Math.PI / 180;
const AS2R = Math.PI / 648000;

// IAU 1976 pole of date in J2000 axes (nutation, ≤ 9.2″, ignored).
export function precessionAngles(jdTdb) {
    const T = (jdTdb - 2451545) / 36525;
    return {
        zeta: (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) * AS2R,
        z: (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) * AS2R,
        theta: (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) * AS2R,
    };
}
export function precessionPole(jdTdb, out = new Float64Array(3)) {
    const { zeta, theta } = precessionAngles(jdTdb);
    out[0] = Math.cos(zeta) * Math.sin(theta);
    out[1] = -Math.sin(zeta) * Math.sin(theta);
    out[2] = Math.cos(theta);
    return out;
}
// Rows: the of-date x, y, z axes in J2000 coordinates (i.e. P, with r_date = P r_J2000).
export function precessionMatrix(jdTdb) {
    const { zeta, z, theta } = precessionAngles(jdTdb);
    const cz = Math.cos(zeta), sz = Math.sin(zeta), cZ = Math.cos(z), sZ = Math.sin(z);
    const ct = Math.cos(theta), st = Math.sin(theta);
    return [
        [cZ * ct * cz - sZ * sz, -cZ * ct * sz - sZ * cz, -cZ * st],
        [sZ * ct * cz + cZ * sz, -sZ * ct * sz + cZ * cz, -sZ * st],
        [st * cz, -st * sz, ct],
    ];
}

// IAU/WGCCRE 2009 lunar orientation (Archinal et al. 2011). Returns the body
// x (prime meridian, mean sub-Earth point), y and z (pole) axes in J2000.
// Written into one Float64Array(9) as x | y | z.
export function moonAxes(jdTdb, out = new Float64Array(9)) {
    const d = jdTdb - 2451545, T = d / 36525;
    const E1 = (125.045 - 0.0529921 * d) * D2R, E2 = (250.089 - 0.1059842 * d) * D2R;
    const E3 = (260.008 + 13.0120009 * d) * D2R, E4 = (176.625 + 13.3407154 * d) * D2R;
    const E5 = (357.529 + 0.9856003 * d) * D2R, E6 = (311.589 + 26.4057084 * d) * D2R;
    const E7 = (134.963 + 13.0649930 * d) * D2R, E8 = (276.617 + 0.3287146 * d) * D2R;
    const E9 = (34.226 + 1.7484877 * d) * D2R, E10 = (15.134 - 0.1589763 * d) * D2R;
    const E11 = (119.743 + 0.0036096 * d) * D2R, E12 = (239.961 + 0.1643573 * d) * D2R;
    const E13 = (25.053 + 12.9590088 * d) * D2R;
    const s = Math.sin, c = Math.cos;
    const a0 = (269.9949 + 0.0031 * T - 3.8787 * s(E1) - 0.1204 * s(E2) + 0.0700 * s(E3) - 0.0172 * s(E4)
        + 0.0072 * s(E6) - 0.0052 * s(E10) + 0.0043 * s(E13)) * D2R;
    const d0 = (66.5392 + 0.0130 * T + 1.5419 * c(E1) + 0.0239 * c(E2) - 0.0278 * c(E3) + 0.0068 * c(E4)
        - 0.0029 * c(E6) + 0.0009 * c(E7) + 0.0008 * c(E10) - 0.0009 * c(E13)) * D2R;
    const W = (38.3213 + 13.17635815 * d - 1.4e-12 * d * d + 3.5610 * s(E1) + 0.1208 * s(E2) - 0.0642 * s(E3)
        + 0.0158 * s(E4) + 0.0252 * s(E5) - 0.0066 * s(E6) - 0.0047 * s(E7) - 0.0046 * s(E8)
        + 0.0028 * s(E9) + 0.0052 * s(E10) + 0.0040 * s(E11) + 0.0019 * s(E12) - 0.0044 * s(E13)) * D2R;
    const zx = c(d0) * c(a0), zy = c(d0) * s(a0), zz = s(d0);
    const nx = -s(a0), ny = c(a0);                       // ascending node of the lunar equator
    const qx = -zz * ny, qy = zz * nx, qz = zx * ny - zy * nx;   // z × node
    const cw = c(W), sw = s(W);
    const xx = cw * nx + sw * qx, xy = cw * ny + sw * qy, xz = sw * qz;
    out[0] = xx; out[1] = xy; out[2] = xz;
    out[3] = zy * xz - zz * xy; out[4] = zz * xx - zx * xz; out[5] = zx * xy - zy * xx;
    out[6] = zx; out[7] = zy; out[8] = zz;
    return out;
}

/**
 * Build the derivative for one rung. `ladder` is ladder.json. Returns
 * { n, mu, jd0, deriv(t, y, out) } with all scratch preallocated.
 */
export function makeModel(ladder, rung, jd0 = ladder.jd, opts = {}) {
    // opts.moonAxes(jd, out) replaces the IAU 2009 axes (live mode passes
    // DE440's own librations); the benchmark ladder never does.
    const axesOf = opts.moonAxes ?? moonAxes;
    if (!(rung >= 2 && rung <= FULL_MODEL)) throw new Error('makeModel covers rungs 2 to ' + FULL_MODEL + '.');
    const flags = FLAGS[rung];
    const n = flags.planets ? ladder.gm.length : 3;
    const mu = Float64Array.from(ladder.gm.slice(0, n));
    const c2 = ladder.c * ladder.c;
    const { radius: RE, J2: J2E, J3: J3E, J4: J4E } = ladder.earth;
    const { radius: RM, J2: J2M, C22: C22M } = ladder.moon;
    const acc = new Float64Array(3 * n), an = new Float64Array(3 * n);
    const pot = new Float64Array(n), vv = new Float64Array(n);
    const inv = new Float64Array(n * n);                  // 1 / r_ij
    const pole = new Float64Array(3), axes = new Float64Array(9), g = new Float64Array(3);

    // Zonal J2..J4 acceleration at relative position (x, y, z) about unit axis p.
    function zonal(x, y, z, mu0, p) {
        const r2 = x * x + y * y + z * z, r = Math.sqrt(r2);
        const ux = x / r, uy = y / r, uz = z / r, s = ux * p[0] + uy * p[1] + uz * p[2];
        const P2 = 1.5 * s * s - .5, P3 = 2.5 * s * s * s - 1.5 * s, P4 = (35 * s ** 4 - 30 * s * s + 3) / 8;
        const dP2 = 3 * s, dP3 = 7.5 * s * s - 1.5, dP4 = (35 * s ** 3 - 15 * s) / 2;
        const q = RE / r, base = mu0 / r2;
        const f2 = -J2E * base * q * q, f3 = -J3E * base * q ** 3, f4 = -J4E * base * q ** 4;
        const radial = -(3 * f2 * P2 + 4 * f3 * P3 + 5 * f4 * P4);
        const axial = f2 * dP2 + f3 * dP3 + f4 * dP4;
        g[0] = radial * ux + axial * (p[0] - s * ux);
        g[1] = radial * uy + axial * (p[1] - s * uy);
        g[2] = radial * uz + axial * (p[2] - s * uz);
    }
    // Degree-2 (J2, C22) acceleration at relative (x, y, z) in body frame `axes`.
    function degree2(x, y, z, mu0, c22) {
        const X = axes;
        const bx = x * X[0] + y * X[1] + z * X[2];
        const by = x * X[3] + y * X[4] + z * X[5];
        const bz = x * X[6] + y * X[7] + z * X[8];
        const r2 = bx * bx + by * by + bz * bz, r = Math.sqrt(r2), r5 = r2 * r2 * r, r7 = r5 * r2;
        const k = mu0 * RM * RM, A = -J2M / 2, B = 3 * c22;
        const f = A * (3 * bz * bz - r2) + B * (bx * bx - by * by);
        const gx = k * ((-2 * A + 2 * B) * bx / r5 - 5 * f * bx / r7);
        const gy = k * ((-2 * A - 2 * B) * by / r5 - 5 * f * by / r7);
        const gz = k * (4 * A * bz / r5 - 5 * f * bz / r7);
        g[0] = gx * X[0] + gy * X[3] + gz * X[6];
        g[1] = gx * X[1] + gy * X[4] + gz * X[7];
        g[2] = gx * X[2] + gy * X[5] + gz * X[8];
    }

    function deriv(t, y, out) {
        acc.fill(0);
        for (let i = 0; i < n; i++) {
            const i6 = 6 * i;
            for (let j = i + 1; j < n; j++) {
                const j6 = 6 * j;
                const dx = y[j6] - y[i6], dy = y[j6 + 1] - y[i6 + 1], dz = y[j6 + 2] - y[i6 + 2];
                const r = Math.sqrt(dx * dx + dy * dy + dz * dz), r3 = 1 / (r * r * r);
                inv[i * n + j] = inv[j * n + i] = 1 / r;
                acc[3 * i] += mu[j] * r3 * dx; acc[3 * i + 1] += mu[j] * r3 * dy; acc[3 * i + 2] += mu[j] * r3 * dz;
                acc[3 * j] -= mu[i] * r3 * dx; acc[3 * j + 1] -= mu[i] * r3 * dy; acc[3 * j + 2] -= mu[i] * r3 * dz;
            }
        }
        if (flags.eih) {
            an.set(acc);
            for (let i = 0; i < n; i++) {
                let p = 0;
                for (let k = 0; k < n; k++) if (k !== i) p += mu[k] * inv[i * n + k];
                pot[i] = p;
                const i6 = 6 * i;
                vv[i] = y[i6 + 3] ** 2 + y[i6 + 4] ** 2 + y[i6 + 5] ** 2;
            }
            for (let i = 0; i < n; i++) {
                const i6 = 6 * i, vix = y[i6 + 3], viy = y[i6 + 4], viz = y[i6 + 5];
                let cx = 0, cy = 0, cz = 0;
                for (let j = 0; j < n; j++) {
                    if (j === i) continue;
                    const j6 = 6 * j, j3 = 3 * j;
                    const dx = y[j6] - y[i6], dy = y[j6 + 1] - y[i6 + 1], dz = y[j6 + 2] - y[i6 + 2];
                    const vjx = y[j6 + 3], vjy = y[j6 + 4], vjz = y[j6 + 5];
                    const ir = inv[i * n + j], w = mu[j] * ir * ir * ir;
                    const rv = -(dx * vjx + dy * vjy + dz * vjz) * ir;          // (r_i − r_j)·v_j / r_ij
                    const ra = dx * an[j3] + dy * an[j3 + 1] + dz * an[j3 + 2]; // (r_j − r_i)·a_j
                    const fac = (-4 * pot[i] - pot[j] + vv[i] + 2 * vv[j]
                        - 4 * (vix * vjx + viy * vjy + viz * vjz) - 1.5 * rv * rv + .5 * ra) / c2;
                    const sv = -(dx * (4 * vix - 3 * vjx) + dy * (4 * viy - 3 * vjy) + dz * (4 * viz - 3 * vjz)) / c2;
                    const t3 = 3.5 / c2 * mu[j] * ir;
                    cx += w * (fac * dx + sv * (vix - vjx)) + t3 * an[j3];
                    cy += w * (fac * dy + sv * (viy - vjy)) + t3 * an[j3 + 1];
                    cz += w * (fac * dz + sv * (viz - vjz)) + t3 * an[j3 + 2];
                }
                acc[3 * i] += cx; acc[3 * i + 1] += cy; acc[3 * i + 2] += cz;
            }
        }
        if (flags.earth) {
            precessionPole(jd0 + t / DAY, pole);
            for (const j of [0, 2]) {
                zonal(y[6 * j] - y[6], y[6 * j + 1] - y[7], y[6 * j + 2] - y[8], mu[1], pole);
                const w = mu[j] / mu[1];
                for (let k = 0; k < 3; k++) { acc[3 * j + k] += g[k]; acc[3 + k] -= g[k] * w; }
            }
        }
        if (flags.moon) {
            axesOf(jd0 + t / DAY, axes);
            const c22 = flags.moon > 1 ? C22M : 0;
            for (const j of [1, 0]) {
                degree2(y[6 * j] - y[12], y[6 * j + 1] - y[13], y[6 * j + 2] - y[14], mu[2], c22);
                const w = mu[j] / mu[2];
                for (let k = 0; k < 3; k++) { acc[3 * j + k] += g[k]; acc[6 + k] -= g[k] * w; }
            }
        }
        for (let i = 0; i < n; i++) {
            const i6 = 6 * i, i3 = 3 * i;
            out[i6] = y[i6 + 3]; out[i6 + 1] = y[i6 + 4]; out[i6 + 2] = y[i6 + 5];
            out[i6 + 3] = acc[i3]; out[i6 + 4] = acc[i3 + 1]; out[i6 + 5] = acc[i3 + 2];
        }
    }
    return { n, mu, jd0, rung, deriv };
}

// ─── Integrators on a model. Each mutates y and returns the step taken. ───

const scratch = new WeakMap();
function buffers(model) {
    let s = scratch.get(model);
    if (!s) {
        const len = 6 * model.n;
        s = { tmp: new Float64Array(len), y1: new Float64Array(len),
              k: Array.from({ length: RKF78_TABLEAU.stages }, () => new Float64Array(len)) };
        scratch.set(model, s);
    }
    return s;
}

export function rk4Step(model, t, y, h) {
    const { tmp, k } = buffers(model), len = y.length, d = model.deriv;
    d(t, y, k[0]);
    for (let i = 0; i < len; i++) tmp[i] = y[i] + h / 2 * k[0][i];
    d(t + h / 2, tmp, k[1]);
    for (let i = 0; i < len; i++) tmp[i] = y[i] + h / 2 * k[1][i];
    d(t + h / 2, tmp, k[2]);
    for (let i = 0; i < len; i++) tmp[i] = y[i] + h * k[2][i];
    d(t + h, tmp, k[3]);
    for (let i = 0; i < len; i++) y[i] += h * (k[0][i] + 2 * k[1][i] + 2 * k[2][i] + k[3][i]) / 6;
    return h;
}

// Yoshida 4: drift–kick composition. The 1PN force depends on velocity, so
// with relativity on this is a (very nearly) symplectic splitting, not an
// exactly symplectic one; the kick uses the velocity it starts with.
export function yoshida4Step(model, t, y, h) {
    const { k } = buffers(model), len = y.length, a = k[0];
    const { drift, kick } = YOSHIDA4_COEFFS;
    let tau = t;
    for (let s = 0; s < 4; s++) {
        for (let i = 0; i < len; i += 6) { y[i] += drift[s] * h * y[i + 3]; y[i + 1] += drift[s] * h * y[i + 4]; y[i + 2] += drift[s] * h * y[i + 5]; }
        tau += drift[s] * h;
        if (s === 3) break;
        model.deriv(tau, y, a);
        for (let i = 0; i < len; i += 6) { y[i + 3] += kick[s] * h * a[i + 3]; y[i + 4] += kick[s] * h * a[i + 4]; y[i + 5] += kick[s] * h * a[i + 5]; }
    }
    return h;
}

const RK_C = RKF78_TABLEAU.beta.map(row => row.reduce((a, b) => a + b, 0));

/**
 * One ACCEPTED Fehlberg 7(8) step (rejections retry inside). The error of
 * every body is scaled by tol × the size of the motion that body is asked
 * to resolve: for the Earth and Moon the GEOCENTRIC lunar state (their
 * barycentric coordinates are 400× larger, and scaling by those lets
 * metres of lunar error through), for the others their heliocentric state.
 * Returns { h, hNext }; h = 0 means the step collapsed.
 */
export function rkf78Step(model, t, y, hTry, tol, ctrl = { errPrev: 1 }) {
    const { tmp, y1, k } = buffers(model), len = y.length, n = model.n;
    const { stages, beta, c8, errW } = RKF78_TABLEAU;
    const scale = new Float64Array(2 * n);
    const lunR = Math.hypot(y[12] - y[6], y[13] - y[7], y[14] - y[8]);
    const lunV = Math.hypot(y[15] - y[9], y[16] - y[10], y[17] - y[11]);
    for (let i = 0; i < n; i++) {
        const i6 = 6 * i;
        if (i === 1 || i === 2) { scale[2 * i] = tol * lunR; scale[2 * i + 1] = tol * lunV; continue; }
        // The Sun against the barycentre, a planet against the Sun.
        const o = i === 0 ? -1 : 0, at = k => o < 0 ? 0 : y[k];
        const r = Math.hypot(y[i6] - at(0), y[i6 + 1] - at(1), y[i6 + 2] - at(2));
        const v = Math.hypot(y[i6 + 3] - at(3), y[i6 + 4] - at(4), y[i6 + 5] - at(5));
        scale[2 * i] = tol * Math.max(r, 1); scale[2 * i + 1] = tol * Math.max(v, 1e-3);
    }
    let h = hTry;
    for (let attempt = 0; attempt < 30; attempt++) {
        model.deriv(t, y, k[0]);
        for (let s = 1; s < stages; s++) {
            tmp.set(y);
            const row = beta[s];
            for (let j = 0; j < row.length; j++) {
                if (!row[j]) continue;
                const hb = h * row[j], kj = k[j];
                for (let c = 0; c < len; c++) tmp[c] += hb * kj[c];
            }
            model.deriv(t + RK_C[s] * h, tmp, k[s]);
        }
        y1.set(y);
        for (let s = 0; s < stages; s++) {
            if (!c8[s]) continue;
            const hw = h * c8[s], ks = k[s];
            for (let c = 0; c < len; c++) y1[c] += hw * ks[c];
        }
        let err = 0;
        for (let c = 0; c < len; c++) {
            const e = Math.abs(h * errW * (k[0][c] + k[10][c] - k[11][c] - k[12][c]));
            const sc = scale[2 * Math.floor(c / 6) + ((c % 6) < 3 ? 0 : 1)];
            if (e / sc > err) err = e / sc;
        }
        if (err <= 1) {
            y.set(y1);
            const e1 = Math.max(err, 1e-10), e0 = Math.max(ctrl.errPrev, 1e-10);
            ctrl.errPrev = e1;
            const fac = Math.min(5, Math.max(.2, .9 * e1 ** (-.7 / 8) * e0 ** (.4 / 8)));
            return { h, hNext: h * fac };
        }
        h *= Math.min(.5, Math.max(.1, .9 * err ** (-1 / 8)));
        if (Math.abs(h) < 1e-3) return { h: 0, hNext: h };
    }
    return { h: 0, hNext: h };
}

/** Advance y from t by dt (signed) with RKF 7(8); returns the next step to try. */
export function propagate(model, t, y, dt, tol = 1e-13, hStart = 3600, ctrl = { errPrev: 1 }) {
    const sign = Math.sign(dt) || 1;
    let done = 0, h = sign * Math.min(Math.abs(hStart), Math.abs(dt) || 1);
    while (Math.abs(dt - done) > 1e-7) {
        const left = dt - done;
        const r = rkf78Step(model, t + done, y, sign * Math.min(Math.abs(h), Math.abs(left)), tol, ctrl);
        if (!(Math.abs(r.h) > 0)) throw new Error('Adaptive step failed.');
        done = Math.abs(left - r.h) < 1e-7 ? dt : done + r.h;
        h = r.hNext;
    }
    return h;
}
