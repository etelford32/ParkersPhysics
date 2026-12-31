/**
 * hole-data.js — reads the black-hole gas simulation and answers "what is at this spot now?" (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * No DOM. Gate: node tests/sgra-hole.mjs. The files in data/sgra/hole/ are written by
 * scripts/build-sgra-hole.mjs from our own run of rust-grmhd; never hand-edit them.
 *
 * WHAT THE SIMULATION IS: magnetised gas moving in the curved space of a spinning
 * black hole, worked out step by step from a ring of gas with a weak magnetic field.
 * Mass, energy, momentum and field are followed; nothing about how it falls is put in.
 *
 * ONE RUN'S FILES: `<run>.bin.gz` pieces of frames, each frame holding
 *   vol   np × nt × nr × 3 bytes: electrons per cm³, electron temperature, field strength (each a
 *         logarithm between lo and hi; the density fades out where the field outweighs the gas: no light from there)
 *   side  2 × ns × nt2 × 2 bytes: a cut through the spin axis (half-planes φ = 0 and φ = π): gas density
 *         and how strongly the field dominates it
 *   top   np × ns × 2 bytes: the same two on the middle plane
 *   lines ns × nt2 × 2 bytes (high, low): the magnetic flux inside each circle round the axis (its contours are field lines)
 *   flow  ns × nt2 × 2 bytes: average in-and-out and up-and-down speed
 * and, once per run, the average motion of the gas (Vr, Vθ, Ω per unit time), used for Doppler shifts, and
 * `turn`, how fast the PATTERN goes round at each radius, used to carry it between frames. The two differ:
 * blobs and spiral arms turn at only half to three quarters of the speed of the gas passing through them
 * (measured from the run by the bake; carrying the pattern at the gas's speed is worse than not at all).
 * Coordinates: the horizon-penetrating r, θ, φ, t of Kerr–Schild, spin along θ = 0, GM/c² = GM/c³ = 1.
 */
export const BYTES = (s) => { const v = s.np * s.nt * s.nr * 3, a = 2 * s.ns * s.nt2 * 2, t = s.np * s.ns * 2, l = 2 * s.ns * s.nt2, f = 2 * s.ns * s.nt2; return { vol: v, side: a, top: t, lines: l, flow: f, frame: v + a + t + l + f }; };
/** Cut a piece (already un-gzipped) into frames. Bytes are stored as differences along φ (vol, top) or r (the rest). */
export function unpack(raw, spec) {
    const wide = (q, n, run) => { const o = new Uint8Array(2 * n); let v = 0; for (let i = 0; i < n; i++) { const d = raw[q + i] * 256 + raw[q + n + i]; v = i % run ? (v + d) & 65535 : d; o[2 * i] = v >> 8; o[2 * i + 1] = v & 255; } return o; };
    const B = BYTES(spec), out = []; for (let o = 0; o + B.frame <= raw.length; o += B.frame) {
        let q = o; const take = (n, run) => { const a = raw.slice(q, q + n); q += n; for (let i = 0; i < n; i++) if (i % run) a[i] = (a[i] + a[i - 1]) & 255; return a; };
        const planar = take(B.vol, spec.np), n = spec.np * spec.nt * spec.nr, vol = new Uint8Array(n * 4); for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) vol[4 * i + c] = planar[c * n + i]; // RGBA for the graphics card
        const pair = (a) => { const n = a.length / 2, b = new Uint8Array(a.length); for (let i = 0; i < n; i++) { b[2 * i] = a[i]; b[2 * i + 1] = a[n + i]; } return b; };
        out.push({ vol, side: pair(take(B.side, spec.nt2)), top: pair(take(B.top, spec.np)), lines: wide(q, spec.ns * spec.nt2, spec.nt2, (q += B.lines)), flow: pair(take(B.flow, spec.nt2)) });
    } return out;
}
export const level = (b, [lo, hi]) => lo + (hi - lo) * b / 255;

/** Rows in latitude are packed toward the middle plane, where the gas is thin: θ ↔ 0…1. */
export const PACK = 2;
export const latOf = (th) => { const t = 2 * th / Math.PI - 1; return 0.5 + 0.5 * t * (1 + PACK) / (1 + PACK * Math.abs(t)); };
export const thetaOf = (x) => { const y = 2 * x - 1; return Math.PI / 2 * (1 + y / (1 + PACK - PACK * Math.abs(y))); };
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** Grid position of a radius: texel centres, evenly spaced in ln r from r0 to r1. */
export const rowOf = (r, s, n = s.nr) => clamp((Math.log(r) - Math.log(s.r0)) / (Math.log(s.r1) - Math.log(s.r0)) * n - 0.5, 0, n - 1);
export const radiusOf = (i, s, n = s.nr) => Math.exp(Math.log(s.r0) + (i + 0.5) / n * (Math.log(s.r1) - Math.log(s.r0)));
/** Three bytes at a point, as the graphics card reads them (linear between texel centres, round in φ). */
export function volAt(fr, s, r, th, ph, o = [0, 0, 0]) {
    const R = rowOf(r, s), i = Math.min(Math.floor(R), s.nr - 2), u = R - i, T = clamp(latOf(th) * s.nt - 0.5, 0, s.nt - 1), j = Math.min(Math.floor(T), s.nt - 2), v = T - j; let P = ph / (2 * Math.PI) * s.np - 0.5; P -= Math.floor(P / s.np) * s.np; const k = Math.floor(P) % s.np, k1 = (k + 1) % s.np, w = P - Math.floor(P);
    for (let c = 0; c < 3; c++) { const g = (a, b, d) => fr.vol[4 * ((a * s.nt + b) * s.np + d) + c], m = (a, b) => g(a, b, k) * (1 - w) + g(a, b, k1) * w; o[c] = (m(i, j) * (1 - v) + m(i, j + 1) * v) * (1 - u) + (m(i + 1, j) * (1 - v) + m(i + 1, j + 1) * v) * u; } return o;
}
/** Average motion [dr/dt, dθ/dt, dφ/dt] at (r, θ). */
export function motion(run, r, th, o = [0, 0, 0]) {
    const s = run.spec, R = rowOf(r, s), i = Math.min(Math.floor(R), s.nr - 2), u = R - i, T = clamp(latOf(th) * s.nt - 0.5, 0, s.nt - 1), j = Math.min(Math.floor(T), s.nt - 2), v = T - j, V = run.v;
    for (let c = 0; c < 3; c++) { const g = (a, b) => V[3 * (a * s.nt + b) + c]; o[c] = (g(i, j) * (1 - v) + g(i, j + 1) * v) * (1 - u) + (g(i + 1, j) * (1 - v) + g(i + 1, j + 1) * v) * u; } return o;
}
/** How fast the pattern goes round at r. */
export function turnAt(run, r) { const s = run.spec, R = rowOf(r, s), i = Math.min(Math.floor(R), s.nr - 2), u = R - i; return run.turn[i] * (1 - u) + run.turn[i + 1] * u; }
/** u^t for motion (Vr, Vθ, Ω) in Kerr–Schild coordinates. */
export function timeRate(a, r, s2, c2, V) {
    const S = r * r + a * a * c2, f = 2 * r / S, q = -1 + f + 2 * f * V[0] - 2 * a * f * s2 * V[2] + (1 + f) * V[0] * V[0] - 2 * a * s2 * (1 + f) * V[0] * V[2] + S * V[1] * V[1] + s2 * (S + a * a * s2 * (1 + f)) * V[2] * V[2];
    return 1 / Math.sqrt(Math.max(-q, 1e-3));
}
/** The motion in the form js/sgra/flow.js makeTracer takes (Kerr–Schild components). */
export function gasMotion(run) { const V = [0, 0, 0]; return (r, s2, c2, cth) => { motion(run, r, Math.acos(clamp(cth, -1, 1)), V); const ut = timeRate(run.a, r, s2, c2, V); return [ut, V[0] * ut, V[2] * ut, V[1] * ut]; }; }

/** Which two frames, and how far between, for a time in GM/c³ since the first. The run loops, with a soft join. */
export function frameAt(run, t) { const n = run.frames, x = ((t / run.every) % n + n) % n, k = Math.floor(x); return { k, next: (k + 1) % n, u: x - k }; }
/**
 * What the light needs at a point and time: the pattern of each frame is carried round at its own measured
 * rate before the two are mixed (mixing them as they stand would draw every blob twice).
 */
export function sampler(run, A, B, u) {
    const p = [0, 0, 0], q = [0, 0, 0], s = run.spec;
    return (r, th, ph, delay = 0) => { const w = turnAt(run, r), f = ph + w * delay; volAt(A, s, r, th, f - w * u * run.every, p); volAt(B, s, r, th, f + w * (1 - u) * run.every, q); return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u]; };
}
/** Bytes → plasma: electrons per cm³, kT/mc², gauss. null where no light is worked out. */
export function plasmaOf(b, s) { if (b[0] < s.cut) return null; return { ne: Math.exp(level(b[0], s.ne)), Th: Math.exp(level(b[1], s.th)), B: Math.exp(level(b[2], s.b)) }; }

/** Speeds [out, up] of the averaged flow in the cut, as a share of light's (coordinate speeds), from one frame. */
export function flowAt(fr, s, r, th, o = [0, 0]) {
    const R = rowOf(r, { r0: s.r0, r1: s.rs1 }, s.ns), i = Math.min(Math.floor(R), s.ns - 2), u = R - i, T = clamp(latOf(th) * s.nt2 - 0.5, 0, s.nt2 - 1), j = Math.min(Math.floor(T), s.nt2 - 2), v = T - j;
    for (let c = 0; c < 2; c++) { const g = (a, b) => { const x = fr.flow[2 * (a * s.nt2 + b) + c] / 127.5 - 1; return x * Math.abs(x); }; o[c] = (g(i, j) * (1 - v) + g(i, j + 1) * v) * (1 - u) + (g(i + 1, j) * (1 - v) + g(i + 1, j + 1) * v) * u; } return o;
}
/** Gas density in the cut at (r, θ), side 1 or −1, in units of the starting ring's densest gas. */
export function denseAt(fr, s, r, th, side = 1) { const i = Math.round(rowOf(r, { r0: s.r0, r1: s.rs1 }, s.ns)), j = Math.round(clamp(latOf(th) * s.nt2 - 0.5, 0, s.nt2 - 1)); return Math.exp(level(fr.side[2 * (((side < 0 ? s.ns : 0) + i) * s.nt2 + j)], s.rho)); }
/**
 * Bursts: the field on the hole climbs, then drops by at least `drop` of its peak. Returns [{peak, low}] as frame
 * numbers, from the run's own curve; nothing is assumed about when or whether they happen.
 */
export function bursts(field, drop = 0.15) {
    const out = []; let hi = 0, lo = 0, down = false; for (let k = 1; k < field.length; k++) { if (!down) { if (field[k] > field[hi]) hi = k; else if (field[k] < (1 - drop) * field[hi]) { down = true; lo = k; } } else if (field[k] < field[lo]) lo = k; else if (field[k] > field[lo] * (1 + drop / 2)) { out.push({ peak: hi, low: lo }); down = false; hi = k; } }
    if (down) out.push({ peak: hi, low: lo }); return out;
}
/** Value of a stored curve between frames. */
export const curveAt = (c, run, t) => { const q = frameAt(run, t); return c[q.k] + (q.next > q.k ? (c[q.next] - c[q.k]) * q.u : 0); };
