/**
 * flow.js — what the gas round Sagittarius A* looks like, from physics (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * No DOM. Gate: node tests/sgra-flow.mjs. Shipped parameters: fit-data.js,
 * written by scripts/build-sgra-fit.mjs.
 *
 * THE CHAIN, per point of the picture:
 *   1. a light ray is traced backwards through Kerr spacetime with the site's
 *      ONE geodesic kernel (js/observatory3d/geodesic.js, Kerr–Schild);
 *   2. along it the gas is a thick, hot, sub-Keplerian flow: density, electron
 *      temperature and field strength are power laws in radius with a Gaussian
 *      height (SHAPE of the flow = the five fitted numbers in fit-data.js);
 *   3. thermal synchrotron emission and self-absorption are integrated, with
 *      the gas's own Doppler and gravitational shift at every step.
 *
 * TIME REVERSAL. The kernel integrates rays INTO the hole. A photon that
 * reaches us, played backwards, is an ingoing ray round a hole of spin −a, so
 * that is what is traced; k·u for the real photon uses L → −L, k_r → −k_r.
 *
 * WHAT IS ASSUMED, not measured: the power-law shape, the tangled field
 * (emission averaged over all field directions), a purely thermal electron
 * population, the 0.7 blend between orbiting and falling gas (`mix`).
 *
 * UNITS: lengths and times in GM/c² and GM/c³ (M = 1), cgs for the plasma.
 */
import { ksRHS, nullMomentumKS, hole } from '../observatory3d/geodesic.js';
import { MASS_MSUN, DIST_PC } from './orbits.js';

const QE = 4.80320471e-10, ME = 9.1093837e-28, MP = 1.67262192e-24, C = 2.99792458e10, H = 6.62607015e-27, KB = 1.380649e-16;
const D = Math.PI / 180;
export const RG_CM = 1.4766250385e5 * MASS_MSUN;               // GM/c²
export const TG_S = RG_CM / C;                                 // GM/c³
export const MUAS_RAD = D / 3600e6;
export const RG_MUAS = RG_CM / (DIST_PC * 3.0856775814914e18) / MUAS_RAD;
export const JY = 1e-23;

export const horizon = (a) => 1 + Math.sqrt(1 - a * a);
export function isco(a) {
    const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a)), z2 = Math.sqrt(3 * a * a + z1 * z1);
    return 3 + z2 - Math.sqrt((3 - z1) * (3 + z1 + 2 * z2));
}
/** Circular-orbit angular frequency in the hole's equator, rad per GM/c³. */
export const orbitRate = (r, a) => 1 / (r ** 1.5 + a);
export const orbitMinutes = (r, a) => 2 * Math.PI / orbitRate(r, a) * TG_S / 60;

/**
 * Gas four-velocity (u^t, u^r, u^φ) in Boyer–Lindquist, u^θ = 0.
 * mix = 1 orbits like a planet (inside the last stable orbit it falls in with
 * the angular momentum it had there); mix = 0 falls freely from rest far away.
 */
export function gasFlow(a, mix) {
    const rI = isco(a), OI = orbitRate(rI, a), gi = { tt: -(1 - 2 / rI), tp: -2 * a / rI, pp: rI * rI + a * a + 2 * a * a / rI };
    const lI = -(gi.tp + OI * gi.pp) / (gi.tt + OI * gi.tp);
    const out = [0, 0, 0];
    const f = (r, s2, c2) => {
        const S = r * r + a * a * c2, Dl = r * r - 2 * r + a * a, A = (r * r + a * a) ** 2 - a * a * Dl * s2;
        const gtt = -(1 - 2 * r / S), gtp = -2 * a * r * s2 / S, gpp = A * s2 / S, w = -gtp / gpp, R = Math.max(r * Math.sqrt(s2), 1e-3);
        const Ok = R < rI ? -(gtp + lI * gtt) / (gpp + lI * gtp) : orbitRate(R, a);
        let Om = w + mix * (Ok - w), q = gtt + 2 * Om * gtp + Om * Om * gpp;
        if (q >= -1e-4) { Om = w; q = gtt - gtp * gtp / gpp; }
        const ur = -(1 - mix) * Math.sqrt(2 * r * (r * r + a * a)) / S;
        const ut = Math.sqrt((1 + S / Dl * ur * ur) / -q);
        out[0] = ut; out[1] = ur; out[2] = Om * ut; return out;
    };
    f.rate = (r) => { const u = f(r, 1, 0); return u[2] / u[0]; };
    return f;
}

/**
 * One ray. alpha to the right, beta up along the hole's spin as it appears on
 * the sky, both in GM/c². inc: 0 = spin axis toward us, > 90° = we see the far
 * pole, so the gas runs CLOCKWISE.
 * tr.from(x, dir, t0) starts a ray anywhere instead (x in GM/c², spin along +z,
 * dir the way it is traced, t0 its clock): the view from a camera near the hole.
 * Returns {captured, n, path} with path rows of STRIDE numbers:
 *   r, cosθ, ν_gas/ν_seen, dλ, φ (horizon-penetrating, unwrapped), delay
 * delay is how much earlier the light left than light from the plane through the
 * hole would have. Counting it from the camera instead wound the gas pattern into
 * tight rings, because it is multiplied by a rotation rate that changes with radius.
 */
export const STRIDE = 6;
const d1 = new Float64Array(6), d2 = new Float64Array(6), d3 = new Float64Array(6), d4 = new Float64Array(6), Y = new Float64Array(6), T = new Float64Array(6);
/**
 * motion(r, sin²θ, cos²θ, cosθ) → [u^t, u^r, u^φ, u^θ] in horizon-penetrating coordinates replaces the
 * flow above with any other, such as the simulation's (hole-data.js gasMotion).
 */
export function makeTracer({ a, inc, mix, rmax = 60, dist = 1000, fine = 1, bend = true, motion = null }) {
    const holes = [hole([0, 0, 0], bend ? 1 : 1e-9, bend ? -a : 0)], flow = gasFlow(a, mix ?? 1), i = inc * D, rh = horizon(a), rm = 1 - Math.sqrt(1 - a * a);
    const n = [Math.sin(i), 0, Math.cos(i)], up = [-Math.cos(i), 0, Math.sin(i)], dir = [-n[0], 0, -n[2]];
    // ∫ a/Δ dr and ∫ 2r/Δ dr from infinity, closed form: the step from the traced
    // coordinates to ones that stay finite where gas crosses the real horizon
    const gap = rh - rm;
    const phiC = a > 1e-6 ? (r) => a / gap * Math.log((r - rh) / (r - rm)) : () => 0;
    const timeC = (r) => (gap > 1e-9 ? 2 / gap * (rh * Math.log((r - rh) / 2) - rm * Math.log((r - rm) / 2)) : 2 * Math.log(r - 1) - 2 / (r - 1));
    const buf = new Float64Array(4096 * STRIDE);
    const from = (x, dir, t0) => {
        const p = nullMomentumKS(x, dir, holes), P = p.p || p;
        Y[0] = x[0]; Y[1] = x[1]; Y[2] = x[2]; Y[3] = P[0]; Y[4] = P[1]; Y[5] = P[2];
        const L = Y[0] * Y[4] - Y[1] * Y[3]; let m = 0, captured = false, t = t0, ph = Math.atan2(Y[1], Y[0]);
        for (let step = 0; step < 6000 && m < 4090; step++) {
            const R2 = Y[0] * Y[0] + Y[1] * Y[1] + Y[2] * Y[2], qd = R2 - a * a, r2 = 0.5 * (qd + Math.sqrt(qd * qd + 4 * a * a * Y[2] * Y[2])), r = Math.sqrt(r2);
            if (r < rh * 1.01) { captured = true; break; }
            if (r > rmax * 1.2 && Y[0] * dir[0] + Y[1] * dir[1] + Y[2] * dir[2] > 0) break;
            const h = (r > rmax * 1.5 ? Math.min(0.15 * r, (r - rmax) * 0.7 + 1) : Math.min(Math.max(0.05 * r, 0.03), 2.5)) / fine;
            const kx = (r * Y[0] - a * Y[1]) / (r2 + a * a), ky = (r * Y[1] + a * Y[0]) / (r2 + a * a), kz = Y[2] / r;
            const kp = Y[3] * kx + Y[4] * ky + Y[5] * kz, f = 2 * r2 * r / (r2 * r2 + a * a * Y[2] * Y[2]);
            const q = Math.atan2(Y[1], Y[0]); ph += Math.atan2(Math.sin(q - ph), Math.cos(q - ph));
            if (r < rmax) {
                const c2 = kz * kz, s2 = Math.max(1 - c2, 1e-6), Dl = r2 - 2 * r + a * a, kr = kp - (2 * r + L * a) / Dl;
                const o = m * STRIDE; let inv;
                if (motion) { const u = motion(r, s2, c2, kz), sn = Math.sqrt(s2); inv = u[0] + u[2] * L + u[1] * (kr - (2 * r + L * a) / Dl) + u[3] * ((Y[0] * Y[3] + Y[1] * Y[4]) * kz / sn - r * sn * Y[5]); }
                else { const u = flow(r, s2, c2); inv = u[0] + u[2] * L + u[1] * kr; }
                buf[o] = r; buf[o + 1] = kz; buf[o + 2] = Math.max(inv, 1e-3); buf[o + 3] = h;
                buf[o + 4] = ph + Math.atan2(a, r) + 2 * phiC(r); buf[o + 5] = t - 2 * timeC(r); m++;
            }
            const at = (o, s, w) => { for (let k = 0; k < 6; k++) T[k] = Y[k] + s * w[k]; ksRHS(T, holes, o); };
            ksRHS(Y, holes, d1); at(d2, h / 2, d1); at(d3, h / 2, d2); at(d4, h, d3);
            for (let k = 0; k < 6; k++) Y[k] += h / 6 * (d1[k] + 2 * d2[k] + 2 * d3[k] + d4[k]);
            t += h * (1 + (bend ? f * (1 + kp) : 0));
        }
        return { captured, n: m, path: buf.slice(0, m * STRIDE) };
    };
    const tr = (alpha, beta) => from([n[0] * dist + up[0] * beta, alpha, n[2] * dist + up[2] * beta], dir, -dist); tr.from = from; return tr;
}

// ── thermal synchrotron ────────────────────────────────────────────────
/** Dexter 2016 (arXiv:1602.03184) eq. for I_I(x), x = ν/ν_c, ν_c = 1.5 ν_B sinθ Θ². */
export const synchI = (x) => { const q = Math.cbrt(x); return 2.5651 * (1 + 1.92 / q + 0.9977 / (q * q)) * Math.exp(-1.8899 * q); };
// averaged over field directions: ∫₀¹ I(x/sinθ) dcosθ, tabulated once in ln x
const LX0 = Math.log(1e-3), LX1 = Math.log(2e5), NX = 900, TAB = new Float64Array(NX + 1);
for (let k = 0; k <= NX; k++) {
    const x = Math.exp(LX0 + (LX1 - LX0) * k / NX); let s = 0;
    for (let j = 0; j < 64; j++) { const u = (j + 0.5) / 64, c = 1 - u * u; s += synchI(x / Math.sqrt(1 - c * c)) * 2 * u / 64; }
    TAB[k] = Math.log(s + 1e-300);
}
export function synchMean(x) {
    const q = (Math.log(x) - LX0) / (LX1 - LX0) * NX; if (q >= NX) return 0;
    const k = Math.max(0, Math.floor(q)), f = q - k; return Math.exp(TAB[k] * (1 - f) + TAB[k + 1] * f);
}
/** Emissivity in the gas frame, erg s⁻¹ cm⁻³ sr⁻¹ Hz⁻¹. ne cm⁻³, Th = kT/mc², B gauss. */
export function emissivity(nu, ne, Th, B) {
    const nub = QE * B / (2 * Math.PI * ME * C);
    return ne * QE * QE * nu / (2 * Math.sqrt(3) * C * Th * Th) * synchMean(nu / (1.5 * nub * Th * Th));
}
export const planck = (nu, Th) => 2 * H * nu ** 3 / (C * C) / Math.expm1(H * nu / (Th * ME * C * C));

/** Height above the disc's middle in scale heights of the Gaussian below. */
export const heights = (H, cth) => cth / (H * Math.sqrt(Math.max(1 - cth * cth, 1e-6)));
/** Plasma at a point. m = {n0, pn, T0, pT, H, beta}; null where there is effectively nothing. */
export function plasma(m, r, cth) {
    const s2 = Math.max(1 - cth * cth, 1e-6), z = cth * cth / (2 * m.H * m.H * s2); if (z > 12) return null;
    const ne = m.n0 * r ** -m.pn * Math.exp(-z), Th = m.T0 * r ** -m.pT; if (Th < 0.3) return null;
    return { ne, Th, B: Math.sqrt(8 * Math.PI * ne * MP * C * C / (6 * r * m.beta)) };
}

/** Specific intensity along one traced ray at observed frequency nu (cgs). gain(r,cosθ,φ,delay) multiplies the gas. */
export function rayIntensity(ray, m, nu, gain) {
    const P = ray.path; let I = 0, tau = 0;
    for (let k = 0; k < ray.n; k++) {
        const o = k * STRIDE, g = plasma(m, P[o], P[o + 1]); if (!g) continue;
        const inv = P[o + 2], ve = nu * inv; let j = emissivity(ve, g.ne, g.Th, g.B); if (j < 1e-60) continue;
        if (gain) j *= gain(P[o], P[o + 1], P[o + 4], P[o + 5]);
        const dl = P[o + 3] * RG_CM, dt = j / planck(ve, g.Th) * inv * dl;
        I += j / (inv * inv) * dl * Math.exp(-tau) * (dt < 1e-3 ? 1 : -Math.expm1(-dt) / dt); tau += dt; if (tau > 14) break;
    }
    return I;
}

/** Square picture, N×N, side fov (GM/c²). Rays can be traced once and reused. */
export function traceRaster(opt, N, fov) {
    const tr = makeTracer(opt), rays = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) rays.push(tr(((i + 0.5) / N - 0.5) * fov, (0.5 - (j + 0.5) / N) * fov));
    return { N, fov, rays };
}
export function raster(tr, m, nu, gain) {
    const I = new Float64Array(tr.N * tr.N); for (let q = 0; q < I.length; q++) I[q] = rayIntensity(tr.rays[q], m, nu, gain);
    const px = tr.fov * RG_MUAS * MUAS_RAD / tr.N; let F = 0; for (const v of I) F += v; return { N: tr.N, fov: tr.fov, I, flux: F * px * px / JY };
}

/** Edge of the shadow: capture radius against position angle (from α toward β), GM/c². */
export function shadowEdge(opt, n = 48) {
    const tr = makeTracer(opt), out = new Float64Array(n);
    // the shadow's centre drifts sideways with spin: find it first
    const edge = (cx, cy, th) => { let lo = 0, hi = 12; for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (tr(cx + m * Math.cos(th), cy + m * Math.sin(th)).captured) lo = m; else hi = m; } return (lo + hi) / 2; };
    const cx = (edge(0, 0, 0) - edge(0, 0, Math.PI)) / 2, cy = (edge(0, 0, Math.PI / 2) - edge(0, 0, -Math.PI / 2)) / 2;
    for (let k = 0; k < n; k++) out[k] = edge(cx, cy, 2 * Math.PI * k / n);
    return { cx, cy, r: out };
}
