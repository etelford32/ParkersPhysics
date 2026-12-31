/**
 * build-sgra-hole.mjs — turn a run of rust-grmhd into what the page plays
 * ════════════════════════════════════════════════════════════════════════
 *   cd rust-grmhd && cargo build --release
 *   ./target/release/grmhd RUNDIR key=value …        then, from the top of the repository:
 *   node scripts/build-sgra-hole.mjs NAME RUNDIR FIRST LAST [--unit X]   writes data/sgra/hole/NAME.*
 *
 * The runs on the page (about 35 minutes each on four cores; the third, two-dimensional in effect, a few):
 *   fast     n1=96 n2=48 n3=48 a=0.94 rin=10 rmax=20 beta=12 sigma=100 every=5 tend=1900    frames 256 375
 *   still    n1=96 n2=48 n3=48 a=0    rin=10 rmax=20 beta=12 sigma=100 every=5 tend=1900    frames 320 379  --unit (the fast run's)
 *   nofield  n1=96 n2=48 n3=8  a=0.94 rin=10 rmax=20 beta=0 every=25 tend=1900              frames 51 75    --unit (the fast run's)
 * The filter against ripples went into the code while the first two were at 400 and 500 GM/c³; they were carried on
 * from there. Before baking, read RUNDIR/log.txt: mass in at the edge (column 2) should average no more than some 40 %
 * above mass in at 5 GM/c² (column 6): 8 % without spin, 36 % at 0.94, the thin filler along the axis, and the failure count (column 8) should slow down once gas arrives.
 *
 * What is added here, because the simulation does not know it (all in `spec` / `made`):
 *   · how much gas there is: the simulation works for any amount, so the density is scaled
 *     until the average brightness at 230 GHz is the measured 2.4 Jy;
 *   · how hot the electrons are: the usual recipe of the Event Horizon Telescope papers
 *     (Mościbrodzka et al. 2016), ions R times hotter than electrons, R between RLOW where the
 *     field is strong and RHIGH where it is weak;
 *   · light only where the field does not outweigh the gas: the density fades out round σ = 1, because
 *     beyond it the gas is the method's own filling.
 * The run is averaged onto a smaller grid for the browser; nothing is smoothed in time.
 */
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { BYTES, radiusOf, thetaOf, sampler, gasMotion, plasmaOf, unpack } from '../js/sgra/hole-data.js';
import { makeTracer, STRIDE, emissivity, planck, RG_CM, RG_MUAS, MUAS_RAD, JY, horizon } from '../js/sgra/flow.js';
import { ring } from '../js/sgra/observables.js';

const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '../data/sgra/hole');
const C = 2.99792458e10, MP = 1.67262192e-24, ME = 9.1093837e-28;
export const RHIGH = 40, RLOW = 1, INC = 150, NU = 230e9, FLUX = 2.4, SIGMA_CUT = 1;
const [name, dir, f0, f1, ...rest] = process.argv.slice(2), opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i < 0 ? d : +rest[i + 1]; };
const G = JSON.parse(fs.readFileSync(`${dir}/grid.json`)), [n1, n2, n3] = G.n, a = G.a, rh = horizon(a), PER = opt('piece', 10);
const lnr = (i) => Math.log(G.rin) + (i + 0.5) / n1 * Math.log(G.rout / G.rin), x2 = (j) => (j + 0.5) / n2, theta = (x) => Math.PI * x + 0.5 * (1 - G.h) * Math.sin(2 * Math.PI * x), dth = (x) => Math.PI * (1 + (1 - G.h) * Math.cos(2 * Math.PI * x));
const x2of = (th) => { let lo = 0, hi = 1; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (theta(m) < th) lo = m; else hi = m; } return (lo + hi) / 2; };
const spec = { np: 48, nt: 40, nr: 48, ns: 96, nt2: 80, r0: rh * 0.97, r1: 40, rs1: 50, cut: 3, ne: [Math.log(1e3), Math.log(3e8)], th: [Math.log(0.05), Math.log(300)], b: [Math.log(0.03), Math.log(1000)], rho: [Math.log(1e-5), Math.log(8)], sig: [Math.log(1e-4), Math.log(30)] };

/** One stored frame, turned into quantities on the simulation's own grid. */
function load(k) {
    const b = fs.readFileSync(`${dir}/d${String(k).padStart(5, '0')}.f32`), P = new Float32Array(b.buffer, b.byteOffset, b.length / 4), n = n1 * n2 * n3, o = { t: +fs.readFileSync(`${dir}/d${String(k).padStart(5, '0')}.txt`, 'utf8') };
    for (const q of ['rho', 'u', 'b2', 'vr', 'vt', 'om', 'br', 'ut']) o[q] = new Float32Array(n);
    // power carried off the hole's edge by the field, and mass falling in (simulation units). The mass is counted at
    // 5 GM/c²: closer in, the method's own filling of the emptied region would be counted with it
    const i5 = Array.from({ length: n1 }, (_, i) => i).reduce((x, i) => (Math.abs(Math.exp(lnr(i)) - 5) < Math.abs(Math.exp(lnr(x)) - 5) ? i : x), 0), ih = Array.from({ length: n1 }, (_, i) => i).find((i) => Math.exp(lnr(i)) >= rh), da = 2 * Math.PI / n3 / n2; o.em = 0; o.min = 0;
    for (let i = 0; i < n1; i++) { const r = Math.exp(lnr(i)); for (let j = 0; j < n2; j++) {
        const th = theta(x2(j)), s2 = Math.sin(th) ** 2, c2 = 1 - s2, S = r * r + a * a * c2, f = 2 * r / S, D = dth(x2(j)), al = 1 / Math.sqrt(1 + f), gtr = f, gtp = -a * f * s2, gtt = -1 + f, grr = 1 + f, grp = -a * s2 * (1 + f), ghh = S, gpp = s2 * (S + a * a * s2 * (1 + f));
        for (let p = 0; p < n3; p++) { const at = (q) => P[((i * n2 + j) * 8 + q) * n3 + p], m = (i * n2 + j) * n3 + p;
            const u1 = at(2) * r, u2 = at(3) * D, u3 = at(4), B1 = at(5) * r, B2 = at(6) * D, B3 = at(7); // back to r, θ, φ
            const ga = Math.sqrt(1 + grr * u1 * u1 + ghh * u2 * u2 + gpp * u3 * u3 + 2 * grp * u1 * u3), ut = ga / al, ur = u1 - ga * al * f, uh = u2, up = u3;
            const lr = gtr * ut + grr * ur + grp * up, lh = ghh * uh, lp = gtp * ut + grp * ur + gpp * up, bt = B1 * lr + B2 * lh + B3 * lp, b1 = (B1 + bt * ur) / ut, b2 = (B2 + bt * uh) / ut, b3 = (B3 + bt * up) / ut;
            const bsq = gtt * bt * bt + 2 * gtr * bt * b1 + 2 * gtp * bt * b3 + grr * b1 * b1 + 2 * grp * b1 * b3 + ghh * b2 * b2 + gpp * b3 * b3;
            o.rho[m] = at(0); o.u[m] = at(1); o.b2[m] = Math.max(bsq, 1e-30); o.vr[m] = ur / ut; o.vt[m] = uh / ut; o.om[m] = up / ut; o.br[m] = B1 * S * Math.sqrt(s2); o.ut[m] = ut;
            if (i === ih) { const lt = gtt * ut + gtr * ur + gtp * up, bl = gtt * bt + gtr * b1 + gtp * b3, w = S * Math.sqrt(s2) * D * da; o.em -= (bsq * ur * lt - b1 * bl) * w; } if (i === i5) o.min -= at(0) * ur * S * Math.sqrt(s2) * D * da; }
    } } return o;
}
/** Value at (r, x2, φ index as a real) from a full-grid array. */
function pick(A, ir, jt, kp, ln = false) {
    const i = Math.max(0, Math.min(n1 - 2, Math.floor(ir))), u = Math.max(0, Math.min(1, ir - i)), j = Math.max(0, Math.min(n2 - 2, Math.floor(jt))), v = Math.max(0, Math.min(1, jt - j)), k = ((Math.floor(kp) % n3) + n3) % n3, k1 = (k + 1) % n3, w = kp - Math.floor(kp);
    const g = (i, j, k) => { const x = A[(i * n2 + j) * n3 + k]; return ln ? Math.log(Math.max(x, 1e-30)) : x; }, m = (i, j) => g(i, j, k) * (1 - w) + g(i, j, k1) * w; return (m(i, j) * (1 - v) + m(i, j + 1) * v) * (1 - u) + (m(i + 1, j) * (1 - v) + m(i + 1, j + 1) * v) * u;
}
const irOf = (r) => (Math.log(r) - Math.log(G.rin)) / Math.log(G.rout / G.rin) * n1 - 0.5, byte = (x, [lo, hi]) => Math.max(0, Math.min(255, Math.round((x - lo) / (hi - lo) * 255)));

const frames = []; for (let k = +f0; k <= +f1; k++) frames.push(k);
// ── the average motion, weighted by the gas that carries it ──
const V = new Float64Array(3 * spec.nr * spec.nt), W = new Float64Array(spec.nr * spec.nt); let t0 = null, tl = null;
const mapR = Float64Array.from({ length: spec.nr }, (_, i) => irOf(radiusOf(i, spec))), mapT = Float64Array.from({ length: spec.nt }, (_, j) => x2of(thetaOf((j + 0.5) / spec.nt)) * n2 - 0.5);
for (const k of frames.filter((_, i) => i % 4 === 0)) { const F = load(k); for (let i = 0; i < spec.nr; i++) for (let j = 0; j < spec.nt; j++) for (let p = 0; p < n3; p++) { const w = Math.exp(pick(F.rho, mapR[i], mapT[j], p, true)), m = i * spec.nt + j; W[m] += w; V[3 * m] += w * pick(F.vr, mapR[i], mapT[j], p); V[3 * m + 1] += w * pick(F.vt, mapR[i], mapT[j], p); V[3 * m + 2] += w * pick(F.om, mapR[i], mapT[j], p); } }
for (let m = 0; m < W.length; m++) for (let c = 0; c < 3; c++) V[3 * m + c] /= W[m];

// ── one frame in bytes. unit: grams per cm³ for a density of 1 in the simulation ──
function encode(F, unit) {
    const B = BYTES(spec), raw = new Uint8Array(B.frame); let o = 0; const diff = (arr, run) => { for (let i = arr.length - 1; i >= 0; i--) if (i % run) arr[i] = (arr[i] - arr[i - 1]) & 255; raw.set(arr, o); o += arr.length; };
    const n = spec.np * spec.nt * spec.nr, vol = new Uint8Array(3 * n), gs = Math.sqrt(4 * Math.PI * unit) * C;
    for (let i = 0; i < spec.nr; i++) for (let j = 0; j < spec.nt; j++) for (let p = 0; p < spec.np; p++) {
        const kp = (p + 0.5) / spec.np * n3 - 0.5, q = (x) => Math.exp(pick(F[x], mapR[i], mapT[j], kp, true)), rho = q('rho'), u = q('u'), b2 = q('b2'), m = (i * spec.nt + j) * spec.np + p, pr = u * (G.gam - 1), be = 2 * pr / b2, R = (RHIGH * be * be + RLOW) / (1 + be * be), th = MP / ME * 2 * u / (3 * rho * (2 + R));
        const x = Math.max(0, Math.min(1, Math.log(b2 / rho / SIGMA_CUT) / 1.4 + 0.5)); vol[m] = byte(Math.log(rho * unit / MP) - 9 * x * x * (3 - 2 * x), spec.ne); vol[n + m] = byte(Math.log(th), spec.th); vol[2 * n + m] = byte(Math.log(Math.sqrt(b2) * gs), spec.b);
    }
    diff(vol, spec.np);
    const s2 = { r0: spec.r0, r1: spec.rs1 }, R = Float64Array.from({ length: spec.ns }, (_, i) => irOf(radiusOf(i, s2, spec.ns))), T = Float64Array.from({ length: spec.nt2 }, (_, j) => x2of(thetaOf((j + 0.5) / spec.nt2)) * n2 - 0.5), ns = spec.ns, nt = spec.nt2;
    const two = (g, N, run) => { const x = new Uint8Array(2 * N); for (let m = 0; m < N; m++) { const [r, th, ph] = g(m), rho = pick(F.rho, r, th, ph, true), b = pick(F.b2, r, th, ph, true); x[m] = byte(rho, spec.rho); x[N + m] = byte(b - rho, spec.sig); } diff(x, run); };
    two((m) => { const h = Math.floor(m / (ns * nt)), q = m % (ns * nt); return [R[Math.floor(q / nt)], T[q % nt], h ? n3 / 2 - 0.5 : -0.5]; }, 2 * ns * nt, nt);
    two((m) => [R[Math.floor(m / spec.np)], n2 / 2 - 0.5, (m % spec.np + 0.5) / spec.np * n3 - 0.5], ns * spec.np, spec.np);
    // field lines: flux inside the circle through (r, θ), from the averaged radial field; and the averaged flow
    const Br = new Float64Array(n1 * n2), vr = new Float64Array(n1 * n2), vt = new Float64Array(n1 * n2); for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) { const m = i * n2 + j; let w = 0; for (let p = 0; p < n3; p++) { const q = m * n3 + p; Br[m] += F.br[q] / n3; w += F.rho[q]; vr[m] += F.rho[q] * F.vr[q]; vt[m] += F.rho[q] * F.vt[q]; } vr[m] /= w; vt[m] /= w; }
    const A = new Float64Array(n1 * (n2 + 1)); for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) A[i * (n2 + 1) + j + 1] = A[i * (n2 + 1) + j] + Br[i * n2 + j] * dth(x2(j)) / n2;
    const flat = (Q, w, ir, jt) => { const i = Math.max(0, Math.min(n1 - 2, Math.floor(ir))), u = Math.max(0, Math.min(1, ir - i)), j = Math.max(0, Math.min(w - 2, Math.floor(jt))), v = Math.max(0, Math.min(1, jt - j)); return (Q[i * w + j] * (1 - v) + Q[i * w + j + 1] * v) * (1 - u) + (Q[(i + 1) * w + j] * (1 - v) + Q[(i + 1) * w + j + 1] * v) * u; };
    const L = new Uint16Array(ns * nt), fl = new Uint8Array(2 * ns * nt); for (let i = 0; i < ns; i++) for (let j = 0; j < nt; j++) { const m = i * nt + j; L[m] = Math.max(0, Math.min(65535, Math.round(32767.5 * (1 + flat(A, n2 + 1, R[i], T[j] + 0.5) * lineK)))); const r = radiusOf(i, s2, ns); fl[m] = byte(Math.sign(flat(vr, n2, R[i], T[j])) * Math.sqrt(Math.abs(flat(vr, n2, R[i], T[j]))), [-1, 1]); const w = flat(vt, n2, R[i], T[j]) * r; fl[ns * nt + m] = byte(Math.sign(w) * Math.sqrt(Math.abs(w)), [-1, 1]); }
    for (let i = L.length - 1; i >= 0; i--) if (i % nt) L[i] -= L[i - 1]; for (let i = 0; i < L.length; i++) { raw[o + i] = L[i] >> 8; raw[o + L.length + i] = L[i] & 255; } o += 2 * L.length; diff(fl, nt); return raw;
}
let lineK = 1; { const F = load(frames[frames.length >> 1]); let m = 0; const Br = new Float64Array(n1); for (let i = 0; i < n1; i++) if (Math.exp(lnr(i)) < 55) { let s = 0; for (let j = 0; j < n2; j++) { let q = 0; for (let p = 0; p < n3; p++) q += F.br[(i * n2 + j) * n3 + p] / n3; s += q * dth(x2(j)) / n2; m = Math.max(m, Math.abs(s)); } } lineK = 1 / m; }

// ── light at 230 GHz from our direction, with the page's own tracer ──
const run = { a, every: G.every, frames: frames.length, spec, v: V, turn: Float64Array.from({ length: spec.nr }, (_, i) => 0.65 * V[3 * (i * spec.nt + (spec.nt >> 1)) + 2]) }, N = 40, FOV = 30, tr = makeTracer({ a, inc: INC, rmax: 38, motion: gasMotion(run) }), rays = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) rays.push(tr(((i + 0.5) / N - 0.5) * FOV, (0.5 - (j + 0.5) / N) * FOV));
function image(fr, nx, u) { const S = sampler(run, fr, nx, u), I = new Float64Array(N * N); for (let q = 0; q < rays.length; q++) { const P = rays[q].path; let s = 0, tau = 0; for (let k = 0; k < rays[q].n; k++) { const o = k * STRIDE, g = plasmaOf(S(P[o], Math.acos(P[o + 1]), P[o + 4], P[o + 5]), spec); if (!g) continue; const inv = P[o + 2], ve = NU * inv, j = emissivity(ve, g.ne, g.Th, g.B); if (!(j > 1e-60)) continue; const dl = P[o + 3] * RG_CM, dt = j / planck(ve, g.Th) * inv * dl; s += j / (inv * inv) * dl * Math.exp(-tau) * (dt < 1e-3 ? 1 : -Math.expm1(-dt) / dt); tau += dt; if (tau > 14) break; } I[q] = s; } const px = FOV * RG_MUAS * MUAS_RAD / N; return { N, fov: FOV, I, flux: I.reduce((x, y) => x + y, 0) * px * px / JY }; }
let unit = opt('unit', 0); if (!unit) { const some = frames.filter((_, i) => i % Math.ceil(frames.length / 12) === 0).map(load); let lo = 1e-19, hi = 1e-13; for (let k = 0; k < 16; k++) { const m = Math.sqrt(lo * hi), q = some.map((F) => { const f = unpack(encode(F, m), spec)[0]; return image(f, f, 0).flux; }).reduce((x, y) => x + y, 0) / some.length; if (q < FLUX) lo = m; else hi = m; } unit = Math.sqrt(lo * hi); }

// ── how fast the pattern goes round at each radius: the turn that best lays each frame on the next ──
const turn = new Float64Array(spec.nr); { const some = []; for (let q = 0; q < Math.min(24, frames.length - 1); q++) some.push(Math.floor(q * (frames.length - 1) / Math.min(24, frames.length - 1))); const pair = some.map((q) => [q, q + 1].map((x) => unpack(encode(load(frames[x]), unit), spec)[0].vol)), rows = [8, 11, 14, 16, 18, 20, 22, 25].map((j) => Math.floor(j * spec.nt / 40)), raw = new Float64Array(spec.nr), wt = new Float64Array(spec.nr);
    for (let i = 0; i < spec.nr; i++) { const Om = V[3 * (i * spec.nt + (spec.nt >> 1)) + 2], M = 27, cost = new Float64Array(M); for (const [A, B] of pair) for (const j of rows) { const o = (i * spec.nt + j) * spec.np; for (let m = 0; m < M; m++) { const sh = (m / 20) * Om * G.every / (2 * Math.PI) * spec.np; for (let p = 0; p < spec.np; p++) { let x = p - sh; x -= Math.floor(x / spec.np) * spec.np; const k = Math.floor(x) % spec.np, f = x - Math.floor(x); for (let c = 1; c < 3; c++) cost[m] += (B[4 * (o + p) + c] - A[4 * (o + k) + c] * (1 - f) - A[4 * (o + (k + 1) % spec.np) + c] * f) ** 2; } } }
        let b = 0; for (let m = 1; m < M; m++) if (cost[m] < cost[b]) b = m; let q = b; if (b > 0 && b < M - 1) { const d = cost[b - 1] - 2 * cost[b] + cost[b + 1]; if (d > 0) q += 0.5 * (cost[b - 1] - cost[b + 1]) / d; } raw[i] = q / 20; wt[i] = Math.max(1e-9, cost[0] / cost[b] - 1); }
    for (let i = 0; i < spec.nr; i++) { let a = 0, w = 0; for (let k = 0; k < spec.nr; k++) { const g = wt[k] * Math.exp(-(((k - i) / 2.5) ** 2) / 2); a += g * raw[k]; w += g; } turn[i] = Math.min(1, a / w) * V[3 * (i * spec.nt + (spec.nt >> 1)) + 2];
        // at the very edge nothing can turn at any rate but the hole's own; without this, light that lingered there winds the pattern into beads
        const x = Math.max(0, Math.min(1, (radiusOf(i, spec) / rh - 1) / 0.35)), e = x * x * (3 - 2 * x); turn[i] = turn[i] * e + a / (2 * rh) * (1 - e); } }

run.turn = turn;

// ── write ──
fs.mkdirSync(OUT, { recursive: true }); for (const f of fs.readdirSync(OUT)) if (f.startsWith(`${name}.`)) fs.unlinkSync(path.join(OUT, f));
const log = fs.readFileSync(`${dir}/log.txt`, 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number)), curve = { em: [], flux: [], mdot: [], field: [], ring: [] }, files = []; let buf = [], bytes = 0; const T = [], sum = new Float64Array(N * N);
const gauss = Math.sqrt(unit) * C / (2 * Math.PI * (rh * rh + a * a)), full = []; // the flux through half the hole's edge over that half's area
const near = (t, f) => { let b = 0, w = 0; for (const l of log) { const q = Math.max(0, 1 - Math.abs(l[0] - t) / 11); b += q * f(l); w += q; } return b / w; }; // log rows: t, mass in at the edge, field, …, mass in at 5
for (const k of frames) { const F = load(k), raw = encode(F, unit), fr = unpack(raw, spec)[0], im = image(fr, fr, 0), g = ring(im); T.push(F.t); curve.em.push(+(F.em / Math.max(F.min, 1e-9)).toFixed(4)); for (let q = 0; q < sum.length; q++) sum[q] += im.I[q] / frames.length; curve.flux.push(+im.flux.toFixed(4)); curve.ring.push(+(g.d * 1).toFixed(2)); curve.mdot.push(+near(F.t, (l) => l[5]).toPrecision(5)); curve.field.push(+(near(F.t, (l) => l[2] * Math.sqrt(l[1])) * gauss).toPrecision(4)); full.push(near(F.t, (l) => l[2] * Math.sqrt(l[1] / l[5]))); buf.push(raw);
    if (buf.length === PER || k === frames.at(-1)) { const z = zlib.gzipSync(Buffer.concat(buf), { level: 9 }); const f = `${name}.${String(files.length).padStart(2, '0')}.bin.gz`; fs.writeFileSync(path.join(OUT, f), z); files.push(f); bytes += z.length; buf = []; } }
// what mass falls in, in grams per second and Suns per year
const mu = unit * RG_CM * RG_CM * C, mean = (x) => x.reduce((p, q) => p + q, 0) / x.length;
const index = path.join(OUT, 'index.json'), all = fs.existsSync(index) ? JSON.parse(fs.readFileSync(index)) : { runs: {} };
all.runs[name] = { a, grid: G, t0: T[0], every: G.every, frames: frames.length, piece: PER, files, spec, v: Array.from(V, (x) => +x.toPrecision(5)), turn: Array.from(turn, (x) => +x.toPrecision(5)), unit, inc: INC, peak: +[...sum].sort((x, y) => y - x)[Math.floor(sum.length * 0.01)].toPrecision(4), rhigh: RHIGH, rlow: RLOW, sigma: SIGMA_CUT, full: +mean(full).toFixed(1), mdotSun: mean(curve.mdot) * mu * 3.15576e7 / 1.98841e33, curve };
fs.writeFileSync(index, JSON.stringify(all));
console.log(name, `${frames.length} frames, ${(bytes / 1e6).toFixed(2)} MB; density unit ${unit.toExponential(3)} g/cm³; infall ${(all.runs[name].mdotSun).toExponential(2)} Suns a year; 230 GHz ${mean(curve.flux).toFixed(2)} Jy, spread ${(Math.sqrt(mean(curve.flux.map((x) => x * x)) - mean(curve.flux) ** 2) / mean(curve.flux)).toFixed(3)}; ring ${mean(curve.ring).toFixed(1)} μas; field on the hole ${mean(curve.field).toFixed(0)} G (φ ${mean(full).toFixed(1)}); power leaving the hole itself ${(100 * mean(curve.em)).toFixed(0)}%`);
