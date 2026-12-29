/**
 * camera.js — where the view of Sagittarius A* is taken from (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * No DOM. Gate: node tests/sgra-camera.mjs.
 *
 * ONE camera for the stars and the hole. `q` is a unit quaternion that turns the
 * view as seen from Earth; [0,0,0,1] IS the view from Earth. Screen axes are
 * right, up, toward the viewer; the sky's are east, north, away.
 *
 * DISTANCE. From Earth the hole is seen from 27,000 light-years, so nothing in
 * the picture is nearer than anything else. Turned away from Earth's direction the
 * camera comes in to where a 30° lens frames the same view, so near things look
 * nearer. `u` is 1 / distance: 0 from Earth, and it grows over the first 15° of
 * turning so nothing jumps.
 */
const D = Math.PI / 180;
export const LENS_DEG = 30;
export const HOME = Object.freeze([0, 0, 0, 1]);
const TAN = Math.tan(LENS_DEG / 2 * D);
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

// ── quaternions [x, y, z, w] ─────────────────────────────────────────
export const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const unit = (q) => { const n = Math.hypot(...q) || 1; return q.map((v) => v / n); };
export const about = (axis, ang) => { const n = Math.hypot(...axis) || 1, s = Math.sin(ang / 2) / n; return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(ang / 2)]; };
export const inverse = (q) => [-q[0], -q[1], -q[2], q[3]];
export function turn(q, v) { const [x, y, z, w] = q, a = 2 * (y * v[2] - z * v[1]), b = 2 * (z * v[0] - x * v[2]), c = 2 * (x * v[1] - y * v[0]); return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a]; }
/** The rotation whose columns are the images of x̂, ŷ, ẑ. */
export function fromColumns(X, Y, Z) {
    const t = X[0] + Y[1] + Z[2]; let q;
    if (t > 0) { const s = 2 * Math.sqrt(t + 1); q = [(Y[2] - Z[1]) / s, (Z[0] - X[2]) / s, (X[1] - Y[0]) / s, s / 4]; }
    else if (X[0] > Y[1] && X[0] > Z[2]) { const s = 2 * Math.sqrt(1 + X[0] - Y[1] - Z[2]); q = [s / 4, (Y[0] + X[1]) / s, (Z[0] + X[2]) / s, (Y[2] - Z[1]) / s]; }
    else if (Y[1] > Z[2]) { const s = 2 * Math.sqrt(1 + Y[1] - X[0] - Z[2]); q = [(Y[0] + X[1]) / s, s / 4, (Z[1] + Y[2]) / s, (Z[0] - X[2]) / s]; }
    else { const s = 2 * Math.sqrt(1 + Z[2] - X[0] - Y[1]); q = [(Z[0] + X[2]) / s, (Z[1] + Y[2]) / s, s / 4, (X[1] - Y[0]) / s]; }
    return unit(q);
}
/** The short way round from a to b. */
export function slerp(a, b, t) { let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; const s = d < 0 ? -1 : 1; d = Math.min(1, Math.abs(d)); const w = Math.acos(d), n = Math.sin(w), p = n < 1e-6 ? 1 - t : Math.sin((1 - t) * w) / n, r = (n < 1e-6 ? t : Math.sin(t * w) / n) * s; return unit(a.map((v, k) => v * p + b[k] * r)); }
export const angleBetween = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));

// ── the view ─────────────────────────────────────────────────────────
/** How far the camera has moved from Earth's direction, radians (rolling the picture does not count). */
export const offEarth = (q) => Math.acos(Math.min(1, Math.max(-1, turn(q, [0, 0, 1])[2])));
export const isHome = (q) => angleBetween(q, HOME) < 1e-4;
/** 1 / camera distance, in 1 / (units of span). */
export const nearness = (q, span) => smooth(offEarth(q) / (15 * D)) * TAN / (span / 2);
/** Sky offset (east, north, away) → [x right, y up, toward, enlargement], in the units given. null: behind the camera. */
export function project(e, n, a, q, u = 0) { const v = turn(q, [-e, n, -a]), k = 1 - v[2] * u; return k < 0.06 ? null : [v[0] / k, v[1] / k, v[2], 1 / k]; }
/** A drag of (dx right, dy down) pixels carries the near side of the scene with it. */
export const drag = (q, dx, dy, rate = 0.006) => unit(mul(mul(about([0, 1, 0], dx * rate), about([1, 0, 0], dy * rate)), q));

/** The hole's axes on Earth's screen: images of x̂, ŷ, ẑ (ẑ = spin), for tilt inc and spin direction pa, degrees. */
export function holeAxes(inc, pa) { const i = inc * D, c = Math.cos(pa * D), s = Math.sin(pa * D); return [[Math.cos(i) * s, -Math.cos(i) * c, Math.sin(i)], [c, s, 0], [-Math.sin(i) * s, Math.sin(i) * c, Math.cos(i)]]; }
/** Camera axes (right, up, toward) in the hole's frame. */
export function cameraIn(q, inc, pa) { const c = holeAxes(inc, pa).map((v) => turn(q, v)); return [0, 1, 2].map((k) => [c[0][k], c[1][k], c[2][k]]); }
/** Angle between the spin axis and the direction to the camera, degrees. */
export const tiltOf = (q, inc, pa) => Math.acos(Math.min(1, Math.max(-1, cameraIn(q, inc, pa)[2][2]))) / D;
/** Looking from `tilt` degrees off the spin axis and `az` degrees round it from Earth's side, spin axis upright. */
export function lookFrom(tilt, az, inc, pa) {
    const t = tilt * D, f = az * D, T = [Math.sin(t) * Math.cos(f), Math.sin(t) * Math.sin(f), Math.cos(t)], U = [-Math.cos(t) * Math.cos(f), -Math.cos(t) * Math.sin(f), Math.sin(t)], R = [-Math.sin(f), Math.cos(f), 0];
    const H = holeAxes(inc, pa), col = (k) => { const w = [0, 0, 0]; for (let j = 0; j < 3; j++) { const m = H[j][k]; w[0] += R[j] * m; w[1] += U[j] * m; w[2] += T[j] * m; } return w; };
    return fromColumns(col(0), col(1), col(2));
}
/** Go round the spin axis by ang radians (the way the gas turns when positive: the scene, seen from here, turns back). */
export const circle = (q, ang, inc, pa) => unit(mul(q, about(holeAxes(inc, pa)[2], -ang)));
