/**
 * s301.js — the star that passes closest, and what the hole's spin does to it (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * No DOM, no ambient time. Gate: node tests/sgra-s301.mjs.
 *
 * S301 (GRAVITY+ Collaboration 2026, arXiv:2607.12664) goes round in 8.7 years and
 * comes within 270 GM/c² of the hole, ten times closer than S2. Three things turn its
 * orbit there, and this file keeps them apart:
 *   gravity alone    turns it 2.0° a pass, inside its own flat plane. The plane never tilts.
 *   the hole's spin  drags space round with it: up to 0.11° more or less a pass, and it can
 *                    TILT the plane, which gravity alone cannot.
 *   other mass       nearby black holes and gas could do a little of both. Not in here; the
 *                    paper puts it at 0.65′ a pass for a likely cluster (`OTHERS`).
 * The motion is orbits.js, which this file only asks. The gate holds its spin part to
 * exact motion round a spinning hole (Kerr spacetime): better than 1 %.
 *
 * NOBODY KNOWS THE SPIN, and nobody knows which of two mirror-image orbits S301 is on
 * (its speed toward or away from us has never been measured). Both orbits are offered.
 */
import { makeStar, cross, skyAt, elementsOf, RG_AU } from './orbits.js';
import { STARS } from './stars-data.js';
import { S301_POINTS } from './s301-points.js';

const D = Math.PI / 180, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = (a) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
const main = STARS.find((s) => s.name === 'S301');
/** The two orbits it may be on. */
export const ROWS = Object.freeze([main, Object.freeze({ ...main, ...main.alt })]);
export const POINTS = S301_POINTS;
/** How far a likely cluster of 60 small black holes tilts the orbit in one pass, arcminutes (the paper's simulation). */
export const OTHERS = Object.freeze({ arcmin: 0.65, up: 0.36, down: 0.56 });
/** The paper's own observing plan: ten nights a year to 100 μas, ten more round closest approach, speeds to 1 km/s. */
export const PLAN = Object.freeze({ perYear: 10, sky: 0.1, speed: 1, from: 2027, nearPass: 10 });
/** Last measured position: until then every orbit here is the measured one, whatever the spin. */
export const KNOWN_TO = Math.max(...POINTS.map((p) => p[0]));

const outward = (s) => s[0] * s[3] + s[1] * s[4] + s[2] * s[5];
/** When a star reaches the far end of its orbit nearest the time `about`. */
function farEnd(star, about) { const P = star.el.period; let lo = about - 0.2 * P, hi = about + 0.2 * P; for (let q = 0; q < 44; q++) { const m = (lo + hi) / 2; if (outward(star.stateAt(m)) > 0) lo = m; else hi = m; } return (lo + hi) / 2; }
const todays = new Map();
/**
 * The orbit it is on TODAY, since the pass of 2023 (the published elements are the one before):
 * the far end it is near, and its axes as true arrows [N, E, away]: `up` it turns about,
 * `near` toward closest approach, `side` = up × near.
 */
export function axesOf(row) {
    if (!todays.has(row)) { const star = makeStar(row), t = farEnd(star, row.tOsc + star.el.period), s = star.stateAt(t), up = unit(cross(s.slice(0, 3), s.slice(3))), near = unit(s.slice(0, 3)).map((v) => -v); todays.set(row, { up, near, side: cross(up, near), t, s }); }
    return todays.get(row);
}
/** Spin as orbits.js wants it. chi 0–1; tilt from the star's own axis and, going round from closest approach, which way it leans (degrees). */
export function spinFrom(row, { chi, tilt = 0, lean = 90 }) { const A = axesOf(row), c = Math.cos(tilt * D), s = Math.sin(tilt * D), p = Math.cos(lean * D), q = Math.sin(lean * D); return [0, 1, 2].map((k) => chi * (c * A.up[k] + s * (p * A.near[k] + q * A.side[k]))); }
/** The other way: tilt and lean of a direction given as [N, E, away]. */
export function spinAngles(row, dir) { const A = axesOf(row), u = unit(dir); return { tilt: Math.acos(Math.max(-1, Math.min(1, dot(u, A.up)))) / D, lean: Math.atan2(dot(u, A.side), dot(u, A.near)) / D }; }

/** What one pass does by formula, degrees (the paper's equation, and 6πGM/a(1−e²)c² for gravity). Signs: + is the way the star goes round. */
export function perPass(row, { chi, tilt }) { const el = elementsOf(row), p = el.a * (1 - el.e * el.e) / RG_AU, k = Math.PI * chi / p ** 1.5 / D; return { gravity: 6 * Math.PI / p / D, spin: -8 * k * Math.cos(tilt * D), plane: 4 * k * Math.sin(tilt * D) }; }

/** The measured orbit up to `from`, then the same star with the hole's spin acting on it. */
export function onward(row, spin, from = KNOWN_TO) {
    const base = makeStar(row); if (!spin) return base; const s = base.stateAt(from), later = makeStar(row, { spin, start: { t: from, s } });
    return { ...later, stateAt: (t) => (t <= from ? base.stateAt(t) : later.stateAt(t)) };
}
/** How far apart two versions of the star stand on the sky, μas. */
export function apart(a, b, t) { const p = skyAt(a, t), q = skyAt(b, t); return Math.hypot(p.dRA - q.dRA, p.dDec - q.dDec) * 1000; }

/**
 * Today's orbit after each of n more passes, worked out step by step: the direction of its far
 * end and the arrow it turns about, seen in the axes it has today ([near, side, up]).
 *   t       when the pass was (0: when it is at the far end it is near today)
 *   turned  how far it has swung round (degrees, all full turns counted)
 *   tipped  how far its plane has tipped over (degrees)
 */
export function turning(row, spin, n) {
    const A = axesOf(row), star = makeStar(row, { spin, start: A }), P = star.el.period, out = [{ pass: 0, far: [-1, 0, 0], up: [0, 0, 1], turned: 0, tipped: 0, t: A.t }], own = (v) => [dot(v, A.near), dot(v, A.side), dot(v, A.up)]; let t = A.t, turned = 0;
    for (let k = 1; k <= n; k++) {
        const was = out[k - 1], next = farEnd(star, t + P), s = star.stateAt(next), far = own(unit(s.slice(0, 3))), up = own(unit(cross(s.slice(0, 3), s.slice(3)))), c = [was.far[1] * far[2] - was.far[2] * far[1], was.far[2] * far[0] - was.far[0] * far[2], was.far[0] * far[1] - was.far[1] * far[0]];
        turned += Math.atan2(dot(c, up), dot(was.far, far)) / D; out.push({ pass: k, far, up, turned, tipped: Math.acos(Math.max(-1, Math.min(1, up[2]))) / D, t: (t + next) / 2 }); t = next; star.forget(t - 1);
    }
    return out;
}

const KEYS = ['aAs', 'e', 'iDeg', 'nodeDeg', 'argDeg', 'tPeri'], STEP = [1e-5, 1e-5, 0.01, 0.01, 0.01, 1e-4, 0.05, 0.05, 0.05];
const withValues = (row, p) => { const o = { ...row }; KEYS.forEach((k, i) => { o[k] = [p[i], 0]; }); return o; };
/** Inverse of a symmetric matrix, scaled first so that degrees and arcseconds mix safely. */
export function invert(M) {
    const n = M.length, z = M.map((r, i) => Math.sqrt(r[i])), A = M.map((r, i) => [...r.map((v, j) => v / z[i] / z[j]), ...r.map((_, j) => +(i === j))]);
    for (let i = 0; i < n; i++) { let p = i; for (let k = i; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k; [A[i], A[p]] = [A[p], A[i]]; const d = A[i][i]; A[i] = A[i].map((v) => v / d); for (let k = 0; k < n; k++) if (k !== i) { const f = A[k][i]; if (f) A[k] = A[k].map((v, j) => v - f * A[i][j]); } }
    return A.map((r, i) => r.slice(n).map((v, j) => v / z[i] / z[j]));
}
/** How each measured number answers to each unknown: functions of time giving [east, north, speed] per unit. */
function answers(row, spin) {
    const p0 = [...KEYS.map((k) => row[k][0]), ...spin]; return p0.map((_, i) => { const a = [...p0], b = [...p0]; a[i] += STEP[i]; b[i] -= STEP[i]; const mk = (p) => makeStar(withValues(row, p), { spin: p.slice(6) }), A = mk(a), B = mk(b), w = 1 / (2 * STEP[i]); return (t) => { const q = skyAt(A, t), r = skyAt(B, t); return [(q.dRA - r.dRA) * w, (q.dDec - r.dDec) * w, (q.rv - r.rv) * w]; }; });
}
/**
 * How well the spin would be known after each year of `years`, when everything else about
 * the orbit has to be found from the same measurements: the 20 already taken plus PLAN's.
 * Error bar (1σ) on the spin along its own direction. A forecast, not a fit to real data:
 * weather, the Sun standing in the way and other masses are left out, as in the paper.
 */
export function forecast(row, { chi, tilt = 0, lean = 90 }, years, { sky = PLAN.sky, speed = PLAN.speed, perYear = PLAN.perYear } = {}) {
    const c = Math.max(chi, 0.01), spin = spinFrom(row, { chi: c, tilt, lean }), u = spin.map((v) => v / c), J = answers(row, spin), n = 9, N = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j && i > 5 ? 0.25 : 0)));
    const P = elementsOf(row).period, last = Math.max(...years), plan = [];
    for (let t = PLAN.from + 0.5 / perYear; t < last; t += 1 / perYear) plan.push([t, sky, sky, speed]);
    for (let k = 1; row.tPeri[0] + k * P < last + 1; k++) for (let j = 0; j < PLAN.nearPass; j++) plan.push([row.tPeri[0] + k * P + (j - (PLAN.nearPass - 1) / 2) * 0.02, sky, sky, speed]);
    const all = [...POINTS.map(([t, , , a, b]) => [t, a, b, 0]), ...plan].sort((a, b) => a[0] - b[0]); let k = 0;
    return [...years].sort((a, b) => a - b).map((y) => {
        for (; k < all.length && all[k][0] <= y; k++) { const [t, a, b, v] = all[k], g = J.map((f) => f(t)); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { const q = g[i][0] * g[j][0] / a / a + g[i][1] * g[j][1] / b / b + (v ? g[i][2] * g[j][2] / v / v : 0); N[i][j] += q; if (i !== j) N[j][i] += q; } }
        const C = invert(N); let s = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += u[i] * u[j] * C[6 + i][6 + j]; return { year: y, sigma: Math.sqrt(s) };
    });
}
/** Fit the six numbers of the orbit to the measured points, as the paper did. → values, their error bars, chi-square, and the chi-square of the row as given. */
export function refit(row, rounds = 6) {
    let p = KEYS.map((k) => row[k][0]), C = null; const miss = (r) => { const s = makeStar(r); return POINTS.flatMap(([t, x, y, a, b]) => { const q = skyAt(s, t); return [(x - q.dRA) / a, (y - q.dDec) / b]; }); }, chi = (m) => m.reduce((s, v) => s + v * v, 0), given = miss(row);
    for (let k = 0; k < rounds; k++) { const m = miss(withValues(row, p)), J = p.map((_, i) => { const a = [...p], b = [...p]; a[i] += STEP[i]; b[i] -= STEP[i]; const h = miss(withValues(row, a)), l = miss(withValues(row, b)); return h.map((v, j) => (l[j] - v) / 2 / STEP[i]); }); C = invert(J.map((a) => J.map((b) => a.reduce((s, v, i) => s + v * b[i], 0)))); const g = J.map((a) => a.reduce((s, v, i) => s + v * m[i], 0)); p = p.map((v, i) => v + C[i].reduce((s, c, j) => s + c * g[j], 0)); }
    return { names: KEYS, values: p, spread: C, errors: C.map((r, i) => Math.sqrt(r[i])), chi2: chi(miss(withValues(row, p))), given };
}
const spreads = new Map();
/** How well its place on the sky is known at t, mas (1σ, the mean of east and north), from how well the 20 points pin the orbit, errors tied together as they are. */
export function skyError(row, t) {
    if (!spreads.has(row)) spreads.set(row, refit(row).spread); const C = spreads.get(row), p = KEYS.map((k) => row[k][0]), J = p.map((_, i) => { const a = [...p], b = [...p]; a[i] += STEP[i]; b[i] -= STEP[i]; const q = skyAt(makeStar(withValues(row, a)), t), r = skyAt(makeStar(withValues(row, b)), t); return [(q.dRA - r.dRA) / 2 / STEP[i], (q.dDec - r.dDec) / 2 / STEP[i]]; });
    let v = 0; for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) v += C[i][j] * (J[i][0] * J[j][0] + J[i][1] * J[j][1]); return Math.sqrt(v / 2);
}
/** Points along one lap of the orbit of a `turning` row, in the axes the orbit has today (AU): x toward today's closest approach. */
export function lap(row, now, n = 180) { const el = elementsOf(row), x = now.far.map((v) => -v), y = [now.up[1] * x[2] - now.up[2] * x[1], now.up[2] * x[0] - now.up[0] * x[2], now.up[0] * x[1] - now.up[1] * x[0]], b = Math.sqrt(1 - el.e * el.e), out = []; for (let k = 0; k <= n; k++) { const E = -Math.PI + 2 * Math.PI * k / n, u = el.a * (Math.cos(E) - el.e), v = el.a * b * Math.sin(E); out.push([0, 1, 2].map((j) => x[j] * u + y[j] * v)); } return out; }
