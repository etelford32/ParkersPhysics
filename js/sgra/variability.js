/**
 * variability.js — the weather round Sagittarius A* (PURE, seeded)
 * ════════════════════════════════════════════════════════════════════════
 * Nobody can say what the gas is doing right now. What HAS been measured is
 * how it varies, so this makes one possible history with those statistics:
 *
 *   gas pattern   a random field in (ln r, azimuth) that every ring carries
 *                 round at the flow's own speed, forgets and renews. Shear winds
 *                 it into trailing spirals; nothing draws a spiral on purpose.
 *                 Two independent layers, blended by height, make it a pattern in
 *                 space instead of a flat one stretched into curtains
 *   230 GHz flux  mean, spread and memory of ALMA's light curves (Wielgus 2022)
 *   infrared      red noise given exactly the brightness distribution GRAVITY
 *                 measured in 2017–19; its high points are the flares
 *
 * SAME FOR EVERYONE: random numbers are a function of (seed, stream, step
 * number since 1970), never of when the page opened or of the frame rate. Two
 * visitors at one instant see one sky, and scrubbing back shows the same past.
 * It is a simulation. The page never calls it an observation.
 */
import { CONSTRAINTS as K } from './constraints.js';
import { gasFlow, horizon, orbitRate, TG_S } from './flow.js';

const TAU = 2 * Math.PI;
const scr = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return h ^ (h >>> 16); };
// each word is scrambled fully before the next goes in: a lighter mix left neighbouring steps 17 % correlated (gated)
const mix = (a, b, c) => scr(scr(scr(a | 0) + Math.imul(b | 0, 0x9e3779b1) | 0) + Math.imul(c | 0, 0x27d4eb2f) | 0) >>> 0;
/** Two independent standard normals for (seed, stream, index). */
export function normals(seed, stream, i, out) {
    const a = (mix(seed, stream, i | 0) + 0.5) / 4294967296, b = (mix(seed ^ 0x5bd1e995, stream, i | 0) + 0.5) / 4294967296, r = Math.sqrt(-2 * Math.log(a));
    out[0] = r * Math.cos(TAU * b); out[1] = r * Math.sin(TAU * b); return out;
}
export const SEED = 0x5a67a;

/** FIELD.sigma: spread of ln(brightness of the gas), the one tuned number (to ALMA's 3-hour variation; tests/sgra-variability.mjs). Memory, mode slope and lift are assumptions. lift: gas z scale heights apart is alike by cos(lift·z), so one scale height up it is mostly different gas. */
export const FIELD = Object.freeze({ nr: 72, r0: 1.05, r1: 40, modes: 24, nphi: 128, memory: 2.2, slope: 1.35, sigma: 0.55, dt: 1, maxMemory: 120, spread: 0.06, corr: 0.22, lift: 1.2 });

/** Steps run before the first one shown: seven memories, so the start is forgotten. */
export const BURN = 840;

export class GasField {
    /** base: the layer below; its measured steadying (gain) is shared, its random numbers are not. */
    constructor({ a, mix: mx }, seed = SEED, base = null) {
        const F = FIELD, n = F.nr, M = F.modes; this.seed = seed; this.a = a;
        const rh = horizon(a) * F.r0, L0 = Math.log(rh), L1 = Math.log(F.r1); this.l0 = L0; this.dl = (L1 - L0) / (n - 1);
        const rate = gasFlow(a, mx).rate; this.om = new Float64Array(n); this.keep = new Float64Array(n); this.diff = new Float64Array(n);
        for (let j = 0; j < n; j++) { const r = Math.exp(L0 + j * this.dl), w = rate(r), k = orbitRate(Math.max(r, 2), a); this.om[j] = w; this.keep[j] = Math.exp(-F.dt * Math.max(k / F.memory, 1 / F.maxMemory)); this.diff[j] = Math.min(0.24, F.spread * k * F.dt / 0.1); }
        this.re = new Float64Array(n * (M + 1)); this.im = new Float64Array(n * (M + 1)); this.pr = new Float64Array(n * (M + 1)); this.pi = new Float64Array(n * (M + 1));
        let S = 0; this.amp = new Float64Array(M + 1); for (let m = 1; m <= M; m++) { this.amp[m] = (1 + (m / 2.5) ** 2) ** (-F.slope / 2); S += this.amp[m] ** 2; } for (let m = 1; m <= M; m++) this.amp[m] /= Math.sqrt(S);
        // noise correlated over FIELD.corr in ln r
        const w = Math.ceil(2.5 * F.corr / this.dl); this.ker = []; let q = 0; for (let k = -w; k <= w; k++) { const v = Math.exp(-((k * this.dl / F.corr) ** 2)); this.ker.push(v); q += v * v; } this.ker = this.ker.map((v) => v / Math.sqrt(q)); this.kw = w;
        this.cs = new Float64Array((M + 1) * F.nphi); this.sn = new Float64Array((M + 1) * F.nphi); for (let m = 0; m <= M; m++) for (let p = 0; p < F.nphi; p++) { this.cs[m * F.nphi + p] = Math.cos(TAU * m * (p + 0.5) / F.nphi); this.sn[m * F.nphi + p] = Math.sin(TAU * m * (p + 0.5) / F.nphi); }
        this.r0 = new Float64Array(n * (M + 1)); this.i0 = new Float64Array(n * (M + 1));
        this.step = null; this.gain = new Float64Array(n).fill(1); this.tex = new Float32Array(n * F.nphi);
        if (base) this.gain = base.gain; else { this._calibrate(); this.up = new GasField({ a, mix: mx }, seed ^ 0x3c6ef372, this); }
    }
    /** Steady-state spread per ring, measured once, so the field has unit variance everywhere. */
    _calibrate() {
        const { nr, modes: M } = FIELD, v = new Float64Array(nr); let c = 0; this._reset(-1);
        for (let s = 0; s < 2200; s++) { this._advance(s); if (s > 500 && s % 12 === 0) { c++; for (let j = 0; j < nr; j++) for (let m = 1; m <= M; m++) { const i = j * (M + 1) + m; v[j] += (this.re[i] ** 2 + this.im[i] ** 2) / 2; } } }
        for (let j = 0; j < nr; j++) v[j] /= c;
        for (let j = 0; j < nr; j++) { let s = 0, w = 0; for (let k = -6; k <= 6; k++) if (v[j + k]) { s += v[j + k]; w++; } this.gain[j] = 1 / Math.sqrt(s / w); }
        this.step = null;
    }
    _reset(step) { this.re.fill(0); this.im.fill(0); this.step = step; }
    _advance(s) { // from step s−1 to s
        const { nr: n, modes: M, dt } = FIELD, W = M + 1, G = [0, 0], w = this.kw, nx = this._nx || (this._nx = new Float64Array(n + 2 * w)), ny = this._ny || (this._ny = new Float64Array(n + 2 * w));
        const { re, im } = this;
        for (let m = 1; m <= M; m++) {
            for (let j = 0; j < n + 2 * w; j++) { normals(this.seed, m * 997 + j, s, G); nx[j] = G[0]; ny[j] = G[1]; }
            let pr = 0, pi = 0;
            for (let j = 0; j < n; j++) {
                const i = j * W + m, keep = this.keep[j], kick = Math.sqrt(1 - keep * keep) * this.amp[m], ph = m * this.om[j] * dt, c = Math.cos(ph), d = -Math.sin(ph);
                let a = 0, b = 0; for (let k = 0; k <= 2 * w; k++) { a += this.ker[k] * nx[j + k]; b += this.ker[k] * ny[j + k]; }
                const up = j + 1 < n ? i + W : i, D = this.diff[j], x0 = re[i], y0 = im[i];
                const x = x0 + D * (re[up] - 2 * x0 + (j ? pr : x0)), y = y0 + D * (im[up] - 2 * y0 + (j ? pi : y0)); pr = x0; pi = y0;
                re[i] = keep * (x * c - y * d) + kick * a; im[i] = keep * (x * d + y * c) + kick * b;
            }
        }
        this.step = s;
    }
    /** Field at time t (GM/c³ since 1970) into this.tex (and the second layer into this.up.tex): rows ln r, columns azimuth, unit variance. */
    at(t) {
        this.up?.at(t);
        const { nr: n, modes: M, nphi: Np, dt } = FIELD, W = M + 1, s = Math.floor(t / dt), f = t / dt - s, T = this.tex;
        // two neighbouring steps, each carried to t and blended, so nothing jumps between steps
        if (this.step == null || s + 1 < this.step || s > this.step + BURN) this._reset(s - BURN);
        while (this.step < s + 1) { this.r0.set(this.re); this.i0.set(this.im); this._advance(this.step + 1); }
        for (let j = 0; j < n; j++) {
            const row = j * Np, g = this.gain[j]; for (let p = 0; p < Np; p++) T[row + p] = 0;
            for (let m = 1; m <= M; m++) {
                const i = j * W + m, p0 = -m * this.om[j] * dt * f, p1 = m * this.om[j] * dt * (1 - f), c0 = Math.cos(p0), d0 = Math.sin(p0), c1 = Math.cos(p1), d1 = Math.sin(p1), u = g * (1 - f), v = g * f, o = m * Np;
                const x = u * (this.r0[i] * c0 - this.i0[i] * d0) + v * (this.re[i] * c1 - this.im[i] * d1), y = u * (this.r0[i] * d0 + this.i0[i] * c0) + v * (this.re[i] * d1 + this.im[i] * c1);
                for (let p = 0; p < Np; p++) T[row + p] += x * this.cs[o + p] - y * this.sn[o + p];
            }
        }
        return T;
    }
    /** How much brighter than average the gas at (ln r, φ), z scale heights above the disc's middle, is, from the field last made: log-normal, mean 1. */
    glow(lr, phi, z = 0) {
        const { nr: n, nphi: Np, sigma, lift } = FIELD, y = Math.min(n - 1.001, Math.max(0, (lr - this.l0) / this.dl)), x = (((phi / TAU) % 1 + 1) % 1) * Np - 0.5, j = Math.floor(y), v = y - j, i0 = (Math.floor(x) + Np) % Np, i1 = (i0 + 1) % Np, u = x - Math.floor(x);
        const at = (T) => (T[j * Np + i0] * (1 - u) + T[j * Np + i1] * u) * (1 - v) + (T[(j + 1) * Np + i0] * (1 - u) + T[(j + 1) * Np + i1] * u) * v;
        const q = Math.cos(lift * z) * at(this.tex) + Math.sin(lift * z) * at(this.up.tex); // cos² + sin² = 1: unit variance at every height
        return Math.exp(sigma * q - sigma * sigma / 2);
    }
}

/** Red noise with unit variance, memory tau, on steps of dt (same units), readable at any time. */
export class RedNoise {
    constructor(tau, dt, stream, seed = SEED) { this.keep = Math.exp(-dt / tau); this.kick = Math.sqrt(1 - this.keep ** 2); this.dt = dt; this.burn = Math.ceil(8 * tau / dt); this.stream = stream; this.seed = seed; this.cache = new Map(); }
    _block(b) { // blocks of 512 steps, each started from its own burn-in
        let q = this.cache.get(b); if (q) return q; const n = 512, G = [0, 0]; q = new Float64Array(n + 1); let x = 0;
        for (let k = -this.burn; k <= n; k++) { x = this.keep * x + this.kick * normals(this.seed, this.stream, b * n + k, G)[0]; if (k >= 0) q[k] = x; }
        if (this.cache.size > 64) this.cache.clear(); this.cache.set(b, q); return q;
    }
    at(t) { const s = t / this.dt, i = Math.floor(s), b = Math.floor(i / 512), q = this._block(b), k = i - b * 512; return q[k] + (q[k + 1] - q[k]) * (s - i); }
}

const HOUR = 3600;
const [MU, SD, TAU_H] = K.drw.value;
/** Slow part of the 230 GHz brightness: what is left of ALMA's spread once the gas pattern has made its share. */
export const SLOW_SHARE = 0.9;
const slow = new RedNoise(TAU_H * HOUR, 300, 11);
export const slowFlux = (tS) => MU * Math.exp(SD / MU * SLOW_SHARE * slow.at(tS) - 0.5 * (SD / MU * SLOW_SHARE) ** 2);

// a break in the spectrum at 250 min is a memory of 250/2π min
const nirNoise = new RedNoise(K.nirBreak.value * 60 / TAU, 60, 23);
export const NIR_TOP = K.s2flux.value * 10 ** (0.4 * (K.s2mag.value - K.nirMax.value));
const Z = [-1.6449, -1.0803, 0, 1.0803, 1.6449], LF = K.nirPct.value.map(Math.log);
/** Standard normal → infrared brightness, mJy: GRAVITY's percentiles, log-linear between and beyond, never above the brightest flare reported. */
export function nirFromZ(z) { let k = 0; while (k < 3 && z > Z[k + 1]) k++; return Math.min(NIR_TOP, Math.exp(LF[k] + (LF[k + 1] - LF[k]) * (z - Z[k]) / (Z[k + 1] - Z[k]))); }
export const nirFlux = (tS) => nirFromZ(nirNoise.at(tS));
/** A flare is drawn while the infrared is brighter than GRAVITY's 86th percentile. */
export const FLARE_MJY = K.nirPct.value[3];

/** The flare in progress at tS (seconds since 1970), or null: when it began, its brightness, where on its orbit. */
export function flareAt(tS, a) {
    const f = nirFlux(tS); if (f <= FLARE_MJY) return null;
    let t0 = tS; for (let k = 0; k < 900 && nirFlux(t0 - 60) > FLARE_MJY; k++) t0 -= 60; t0 = Math.floor(t0 / 60) * 60;
    const G = normals(SEED, 41, Math.round(t0 / 60), [0, 0]), phase0 = Math.atan2(G[1], G[0]), P = TAU / orbitRate(K.spotR.value, a) * TG_S;
    return { t0, mJy: f, age: tS - t0, r: K.spotR.value, omega: orbitRate(K.spotR.value, a), phase: phase0 + TAU * (((tS - t0) / P) % 1), periodS: P };
}
/** Flares that begin in [t0, t1): [{t0, t1, peak}]. */
export function flaresBetween(t0, t1) {
    const out = []; let cur = null;
    for (let t = Math.floor(t0 / 60) * 60; t < t1; t += 60) { const f = nirFlux(t); if (f > FLARE_MJY) { if (!cur) cur = { t0: t, t1: t, peak: 0 }; cur.t1 = t + 60; cur.peak = Math.max(cur.peak, f); } else if (cur) { out.push(cur); cur = null; } }
    if (cur) out.push(cur); return out;
}
