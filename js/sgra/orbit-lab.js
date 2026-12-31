/**
 * orbit-lab.js — things you drop, throw or shine past the black hole (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * No DOM. Gate: node tests/sgra-hole.mjs. Exact motion in the plane of the hole's
 * spin (Kerr spacetime), in coordinates that stay finite where things cross the
 * horizon, so nothing stops or jumps there. Lengths in GM/c², times in GM/c³.
 *
 * THREE CLOCKS, because that is the point of the exercise:
 *   tau  the clock on the thing itself. It crosses the horizon and keeps ticking.
 *   t    the time coordinate the motion is worked out in.
 *   seen the clock of someone far away, watching the light the thing sends out.
 *        It never shows the crossing: the last signals arrive ever later and fainter.
 * `signal` is how fast the falling clock looks to that person (1 = normal, 0 = frozen),
 * for light sent straight outward.
 */
export const outer = (a) => 1 + Math.sqrt(1 - a * a);
export const inner = (a) => 1 - Math.sqrt(1 - a * a);
/** Turning rate of space itself at r: what a thing with no sideways push is carried round at. */
export const drag = (r, a) => 2 * a / (r * r * r + a * a * r + 2 * a * a);
/** Where a signal's fading settles: brightness falls by e in this time (far clock). */
export const fadeTime = (a) => { const p = outer(a), m = inner(a); return 2 * (p * p + a * a) / (p - m); };

/** r'' for something of energy E and sideways push L; mu 1 for matter, 0 for light. */
const pull = (r, a, E, L, mu) => { const q = (L - a * E) ** 2, c = L * L - a * a * (E * E - mu); return -mu / (r * r) + c / (r * r * r) - 3 * q / (r * r * r * r); };
export const radial2 = (r, a, E, L, mu) => E * E - mu + 2 * mu / r - (L * L - a * a * (E * E - mu)) / (r * r) + 2 * (L - a * E) ** 2 / (r * r * r);

/** Rates of phi, t and the far-away clock for one state. */
export function rates(r, vr, a, E, L, mu) {
    const D = r * r - 2 * r + a * a, P = E * (r * r + a * a) - a * L, W = vr * r * r, k = a * E - L, in2 = mu * r * r + k * k;
    // (P + W)/D is 0/0 at the horizon for something falling in: use the other form of the same number
    const s = W < 0 ? in2 / (P - W) : (P + W) / D;
    const ph = (a * s - k) / (r * r), t = (P + 2 * r * s - a * k) / (r * r);
    // light sent straight out leaves the horizon at 1/D, so the far clock runs away there
    const seen = t - (r * r + 2 * r + a * a) / D * vr;
    return { ph, t, seen };
}
/**
 * One thing. start: {r, phi, vr, vphi} with speeds as a share of light's, measured by someone
 * who is carried round with space at that spot and falls neither in nor out (sum of squares
 * < 1; = 1 for light). Outside the horizon only.
 */
export function launch({ a, r, phi = 0, vr = 0, vphi = 0, light = false }) {
    const D = r * r - 2 * r + a * a; if (!(D > 0)) return null; const A = (r * r + a * a) ** 2 - a * a * D, gpp = A / (r * r), w = 2 * a * r / A, lapse = Math.sqrt(r * r * D / A), mu = light ? 0 : 1;
    const v2 = vr * vr + vphi * vphi, g = light ? 1 : 1 / Math.sqrt(1 - v2), n = light ? 1 / Math.sqrt(v2) : 1;
    const L = g * vphi * n * Math.sqrt(gpp), E = g * lapse + w * L, ur = g * vr * n * Math.sqrt(D) / r;
    return { a, E, L, mu, y: [r, ur, phi, 0, 0, 0] };
}
/** Speed (share of light's) of a circular orbit, as that same local observer measures it; spin sense +1 with the hole, -1 against. */
export function orbitSpeed(r, a, sense = 1) {
    const D = r * r - 2 * r + a * a, A = (r * r + a * a) ** 2 - a * a * D, O = sense / (r ** 1.5 + sense * a), w = 2 * a * r / A; return Math.sqrt(A / (r * r)) * (O - w) / Math.sqrt(r * r * D / A);
}
export function isco(a, sense = 1) { const s = sense * a, z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + s) + Math.cbrt(1 - s)), z2 = Math.sqrt(3 * a * a + z1 * z1); return 3 + z2 - Math.sign(s || 1) * Math.sqrt((3 - z1) * (3 + z1 + 2 * z2)); }
/** Radius where light itself can circle. */
export const lightRing = (a, sense = 1) => 2 * (1 + Math.cos(2 / 3 * Math.acos(-sense * a)));

const N = 6;
function f(y, b, o) { const { a, E, L, mu } = b, q = rates(y[0], y[1], a, E, L, mu); o[0] = y[1]; o[1] = pull(y[0], a, E, L, mu); o[2] = q.ph; o[3] = q.t; o[4] = 1; o[5] = q.seen; }
const k1 = new Float64Array(N), k2 = new Float64Array(N), k3 = new Float64Array(N), k4 = new Float64Array(N), T = new Float64Array(N);
/**
 * Follow it. Rows of [r, phi, t, tau, seen, signal]; ends at the inner wall (r = rStop, default 0.3
 * of the horizon), far away, or after tMax. `fate`: 'in' | 'out' | 'round'.
 */
export function follow(b, { tMax = 2000, rMax = 200, fine = 1, rStop } = {}) {
    const rows = [], y = Float64Array.from(b.y), rh = outer(b.a), stop = rStop ?? Math.max(0.5 * rh, inner(b.a) * 1.02); let fate = 'round', cross = null;
    for (let n = 0; n < 400000; n++) {
        const q = rates(y[0], y[1], b.a, b.E, b.L, b.mu), out = y[0] > rh; rows.push([y[0], y[2], y[3], y[4], out ? y[5] : Infinity, out ? 1 / q.seen : 0]);
        if (y[0] <= stop) { fate = 'in'; break; } if (y[0] >= rMax && y[1] > 0) { fate = 'out'; break; } if (y[3] >= tMax) break;
        const far = Math.abs(y[0] - rh) / rh, h = 0.02 * Math.min(y[0], y[0] ** 1.5) / fine / (1 + (b.mu ? 0 : 2 * b.E)) * Math.min(1, Math.max(1e-6, 4 * far)); // small steps at the edge, where the far clock runs away
        const prev = y[0]; f(y, b, k1); for (let k = 0; k < N; k++) T[k] = y[k] + h / 2 * k1[k]; f(T, b, k2); for (let k = 0; k < N; k++) T[k] = y[k] + h / 2 * k2[k]; f(T, b, k3); for (let k = 0; k < N; k++) T[k] = y[k] + h * k3[k]; f(T, b, k4);
        const o = [...y]; for (let k = 0; k < N; k++) y[k] += h / 6 * (k1[k] + 2 * k2[k] + 2 * k3[k] + k4[k]);
        if (prev > rh && y[0] <= rh) { const u = (prev - rh) / (prev - y[0]); cross = { t: o[3] + u * (y[3] - o[3]), tau: o[4] + u * (y[4] - o[4]), phi: o[2] + u * (y[2] - o[2]) }; }
    }
    return { rows, fate, cross, E: b.E, L: b.L };
}
/** The row at a given time on one of the clocks (2 t, 3 tau, 4 seen), between the stored ones. */
export function at(path, value, clock = 2) {
    const R = path.rows; let lo = 0, hi = R.length - 1; if (value <= R[0][clock]) return R[0]; if (value >= R[hi][clock]) return R[hi]; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R[m][clock] <= value) lo = m; else hi = m; }
    const u = (value - R[lo][clock]) / (R[hi][clock] - R[lo][clock]); return Number.isFinite(u) ? R[lo].map((x, k) => (Number.isFinite(R[hi][k]) ? x + u * (R[hi][k] - x) : x)) : R[lo];
}
