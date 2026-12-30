/**
 * wind-gas.js — reads the simulated gas between the stars and the hole (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * Gate: node tests/sgra-winds.mjs. The gas is rust-sgra-winds: 30 measured
 * stellar winds, the hole's gravity, nothing else. Baked for 1990 to 2062 by
 * scripts/build-sgra-wind-gas.mjs.
 *
 * CUBES nested round the hole, each half the size of the one outside it, all with
 * n³ cells. Axes are the page's screen seen from Earth: x west, y north, z toward
 * us; parsecs. Inner cubes come every eight years, outer ones (where little changes
 * in that time) every 24.
 *
 * INSIDE THE SMALLEST BALL the simulation removes the gas (rIn, about 200 AU).
 * There the average trend is carried on inward: density and temperature both
 * ∝ 1/r, as in Ressler et al. 2018. The glowing ring at the middle is a separate
 * model (flow.js), fitted to its own measurements; the two are not joined.
 */
/** log10 values as bytes: value = lo + byte/255·(hi − lo). */
export const CODE = Object.freeze({ ne: [-2, 6], T: [4, 10] });
export const PC_AU = 206264.806;

/** Values → bytes, as differences along x. */
export function encode(v, n, [lo, hi]) { const o = new Uint8Array(v.length); let last = 0; for (let i = 0; i < v.length; i++) { if (i % n === 0) last = i ? o0 : 0; const b = Math.max(0, Math.min(255, Math.round((v[i] - lo) / (hi - lo) * 255))); if (i % n === 0) o0 = b; o[i] = (b - last) & 255; last = b; } return o; }
let o0 = 0;
/** The inverse, in place of a copy: bytes. */
export function decode(d, n) { const o = new Uint8Array(d.length); let row = 0, last = 0; for (let i = 0; i < d.length; i++) { if (i % n === 0) last = i ? row : 0; last = (last + d[i]) & 255; o[i] = last; if (i % n === 0) row = last; } return o; }

/** One file: [{ne, T}] byte cubes, one per level it holds. */
export function readCubes(buf, n, count) { const m = n ** 3, d = new Uint8Array(buf); if (d.length !== 2 * m * count) throw new Error(`gas file is ${d.length} bytes, not ${2 * m * count}`); return Array.from({ length: count }, (_, k) => ({ ne: decode(d.subarray(2 * k * m, (2 * k + 1) * m), n), T: decode(d.subarray((2 * k + 1) * m, (2 * k + 2) * m), n) })); }

/** The two dates of `list` round year t and how far between them it lies (0…1), held at the ends. */
export function around(list, t) { let k = 0; while (k < list.length - 2 && t >= list[k + 1]) k++; const a = list[k], b = list[Math.min(k + 1, list.length - 1)]; return { a, b, f: b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 0 }; }

const spin = (p, k, a) => { const c = Math.cos(a), s = Math.sin(a), d = (k[0] * p[0] + k[1] * p[1] + k[2] * p[2]) * (1 - c); return [p[0] * c + (k[1] * p[2] - k[2] * p[1]) * s + k[0] * d, p[1] * c + (k[2] * p[0] - k[0] * p[2]) * s + k[1] * d, p[2] * c + (k[0] * p[1] - k[1] * p[0]) * s + k[2] * d]; }, step = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
/** Where the inner cubes (other dates than the outer ones) hand over to the outer, as a share of the largest inner cube's half width. */
export const JOIN = Object.freeze([0.62, 0.96]);
/** One quantity (natural log) at p from the cube of one date; picks the finest cube that holds p, no finer than `top`. */
function look(ix, get, p, t, ab, key, top) {
    const c = Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])), l = Math.min(top, Math.max(0, Math.floor(Math.log2(ix.half * 0.985 / Math.max(c, 1e-9))))), h = ix.half / 2 ** l, n = ix.n, A = get(l, around(ix.inner.includes(l) ? ix.years : ix.outYears, t)[ab]); if (!A) return NaN; const [lo, hi] = ix.code[key], v = A[key];
    const q = p.map((a) => Math.min(n - 1.0001, Math.max(0, (a + h) / (2 * h) * n - 0.5))), i = q.map(Math.floor), f = q.map((a, k) => a - i[k]); let o = 0; for (let k = 0; k < 8; k++) { const a = k & 1, b = (k >> 1) & 1, d = k >> 2; o += (a ? f[0] : 1 - f[0]) * (b ? f[1] : 1 - f[1]) * (d ? f[2] : 1 - f[2]) * v[((i[2] + d) * n + i[1] + b) * n + i[0] + a]; } return (lo + (hi - lo) / 255 * o) * Math.LN10;
}
/**
 * The gas at one place (pc) and date, from cubes kept as get(level, year) → {ne, T} or null.
 * Between two baked dates the gas is carried round the hole at the simulation's turning rate
 * and the two are blended; close in, the average trend takes over. cosmos.js draws the same.
 * → {ne per cm³, T kelvin}, or null outside the box or before the files are here.
 */
export function sampleGas(ix, get, p, t) {
    const r0 = Math.hypot(...p), rf = ix.rIn * 1.15, q = r0 < rf ? p.map((x) => x * rf / Math.max(r0, 1e-9)) : p, r = Math.max(r0, rf), c = Math.max(Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2])); if (c >= ix.half) return null;
    const no = ix.outer.length, l = Math.min(ix.levels - 1, Math.max(0, Math.floor(Math.log2(ix.half * 0.985 / c)))), out = l < no ? 1 : l === no ? step(...JOIN, c * 2 ** no / ix.half) : 0, trend = 1 - step(rf, 2 * rf, r0), m = meanGas(ix, 1.5 * ix.rIn), k = 1.5 * ix.rIn / Math.max(r0, 1e-9);
    // the outer cubes hold other dates than the inner ones: read each set at its own dates, and go from one to the other smoothly
    const set = (list, top) => { const w = around(list, t), om = ix.turn * Math.sqrt(ix.gm) * r ** -1.5 * (w.b - w.a) / 1000, a = spin(q, ix.axis, -om * w.f), b = spin(q, ix.axis, om * (1 - w.f)); return (key) => look(ix, get, a, t, 'a', key, top) * (1 - w.f) + look(ix, get, b, t, 'b', key, top) * w.f; };
    const I = out < 1 && set(ix.years, ix.levels - 1), O = out > 0 && set(ix.outYears, no - 1), v = (key) => (I ? I(key) * (1 - out) : 0) + (O ? O(key) * out : 0), ne = v('ne'), T = v('T'); if (!Number.isFinite(ne + T)) return null; return { ne: Math.exp(ne * (1 - trend) + Math.log(m.ne * k) * trend), T: Math.exp(T * (1 - trend) + Math.log(m.T * k) * trend) };
}
/** X-ray light (red, green, blue; cosmos.js's units) gathered from `eye` along unit `dir` through the box. The slow, plain sum the shader is held to. */
export function lookThrough(ix, get, eye, dir, t, fine = 0.25) {
    const H = ix.half * 0.985, a = eye.map((e, k) => (-H - e) / (dir[k] || 1e-12)), b = eye.map((e, k) => (H - e) / (dir[k] || 1e-12)), t0 = Math.max(0, ...a.map((x, k) => Math.min(x, b[k]))), t1 = Math.min(...a.map((x, k) => Math.max(x, b[k]))), sum = [0, 0, 0]; let s = t0;
    while (s < t1) { const at = (d) => eye.map((e, k) => e + dir[k] * d), c = Math.max(...at(s).map(Math.abs)), l = Math.min(ix.levels - 1, Math.max(0, Math.floor(Math.log2(ix.half * 0.985 / Math.max(c, 1e-9))))), h = Math.min(t1 - s + 1e-12, fine * 2 * ix.half / 2 ** l / ix.n), p = at(s + h / 2), g = sampleGas(ix, get, p, t); if (g) { const e = h * 1e-3 * Math.sqrt(8.617333e-8) * (1 - step(0.72, 0.97, Math.max(...p.map(Math.abs)) / ix.half)); BANDS.forEach(([lo, hi], i) => { sum[i] += e * glow(g.ne, g.T, lo, hi); }); } s += h; } return sum;
}
/** Averages over a shell, from the baked profile. */
export function meanGas(ix, rPc) { const { r, ne, T } = ix.shells, n = r.length; if (rPc <= r[1]) return { ne: ne[1] * r[1] / rPc, T: T[1] * r[1] / rPc }; let k = 1; while (k < n - 2 && r[k + 1] < rPc) k++; const f = Math.min(1, Math.log(rPc / r[k]) / Math.log(r[k + 1] / r[k])), g = (v) => Math.exp(Math.log(v[k]) * (1 - f) + Math.log(v[k + 1]) * f); return { ne: g(ne), T: g(T) }; }

/** X-ray glow of thin hot gas between e1 and e2 keV, free electrons passing ions, relative units: n²√T(e^(−e1/kT) − e^(−e2/kT)). */
export const glow = (ne, T, e1, e2) => { const k = 8.617333e-8 * T; return ne * ne * Math.sqrt(T) * (Math.exp(-e1 / k) - Math.exp(-e2 / k)); };
/** The three X-ray colours of the picture, keV: red, green, blue, as in Chandra's own pictures of this place. */
export const BANDS = Object.freeze([[1, 2.5], [2.5, 4.5], [4.5, 9]]);

/** X-ray light gathered along a sightline that passes b pc from the hole through the average gas, brightest colour, in cosmos.js's units (n²√(kT/keV)·pc·1e-3). */
export function sightline(ix, b) { const top = ix.half * 0.9; let sum = [0, 0, 0], last = 0; for (let k = 1; k <= 90; k++) { const s = b * 0.05 * (top / (b * 0.05)) ** (k / 90), m = (s + last) / 2, g = meanGas(ix, Math.hypot(b, m)), h = 2 * (s - last); BANDS.forEach(([a, c], i) => { sum[i] += glow(g.ne, g.T, a, c) * Math.sqrt(8.617333e-8) * h * 1e-3; }); last = s; } return Math.max(...sum); }
/** DISPLAY: exposure for a view `half` pc tall from middle to edge: the average gas comes out at brightness lo at the edge and hi close to the hole. → {bright: light drawn full, curve: exponent} */
export function exposure(ix, half, lo = 0.17, hi = 0.8) { const a = sightline(ix, Math.min(half, ix.half * 0.7)), b = sightline(ix, 0.05 * half), curve = Math.min(2.4, Math.max(0.33, Math.log(hi / lo) / Math.log(Math.max(1.05, b / a)))); return { bright: b / hi ** (1 / curve), curve }; }
