// Orbit Precision Lab — MEASUREMENT KERNEL (PURE: no DOM, no fetch, no clock).
//
// Turns a position error (or the effect of one force) into the quantities an
// orbit analyst or an observer would actually measure:
//
//   radial / along-track / cross-track   the RTN frame of the REFERENCE orbit:
//                                        R = r̂, N = (r × v)/|r × v|, T = N × R.
//                                        R² + T² + N² = |Δr|² exactly (gated).
//   range                                |r_model| − |r_ref| from Earth's centre,
//                                        what lunar laser ranging measures
//                                        (round trip = 2·range/c).
//   angle                                the angle between the two geocentric
//                                        directions, atan2(|a×b|, a·b) — acos of
//                                        a dot product loses the milliarcsecond
//                                        scale in double precision.
//   timing                               along-track error ÷ along-track speed,
//                                        in seconds: positive = the model Moon is
//                                        AHEAD of the reference on its orbit. For an
//                                        error that is pure time shift δ,
//                                        Δr ≈ v·δ, and timing returns δ (gated
//                                        on an exact Kepler orbit).
//
// Everything is geocentric (Moon minus Earth), J2000 equatorial, SI.
// Error = model − reference throughout.

export const C = 299792458;
export const ARCSEC = Math.PI / 648000;

const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const n = norm(a); return [a[0]/n, a[1]/n, a[2]/n]; };

/** RTN unit vectors of a geocentric state [x,y,z,vx,vy,vz]. */
export function rtnFrame(state) {
    const r = [state[0], state[1], state[2]], v = [state[3], state[4], state[5]];
    const R = unit(r), N = unit(cross(r, v)), T = cross(N, R);
    return { R, T, N };
}

/** A 3-vector in the RTN frame of `state`. */
export function decompose(d, state) {
    const { R, T, N } = rtnFrame(state);
    return { radial: dot(d, R), along: dot(d, T), cross: dot(d, N) };
}

/**
 * The measurable consequences of `model` differing from `ref`
 * (both geocentric 6-states). All signed as model − ref.
 */
export function observables(model, ref) {
    const a = [model[0], model[1], model[2]], b = [ref[0], ref[1], ref[2]];
    const d = [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
    const rtn = decompose(d, ref);
    const range = norm(a) - norm(b);
    const angle = Math.atan2(norm(cross(a, b)), dot(a, b));
    const { T } = rtnFrame(ref);
    const vt = dot([ref[3], ref[4], ref[5]], T);
    return {
        ...rtn,
        magnitude: norm(d),
        range,
        roundTrip: 2 * range / C,
        angle,
        timing: rtn.along / vt,
    };
}

/** Range rate (m/s, + receding) and angular diameter (rad) of a body of radius R. */
export function rangeRate(state) {
    return dot(state, [state[3], state[4], state[5]]) / norm(state);
}
export function angularDiameter(state, radius) {
    return 2 * Math.asin(radius / norm(state));
}

/**
 * Per-force contributions, from cumulative ladder residuals.
 * resid[k] = (rung-k solution − reference) as a 6-state, k = 0..K.
 * Force k's effect is resid[k] − resid[k−1]: the reference cancels exactly,
 * and the contributions telescope back to resid[K] − resid[0] (gated).
 * Range, angle and timing compare rung k's state with rung k−1's; radial,
 * along and cross are taken in the reference orbit's frame.
 */
export function forceContributions(ref, resid) {
    const out = [];
    for (let k = 1; k < resid.length; k++) {
        const prev = ref.map((v, i) => v + resid[k-1][i]);
        const next = ref.map((v, i) => v + resid[k][i]);
        // R/T/N in the REFERENCE frame for every force, so they telescope exactly.
        const d = [0, 1, 2].map(i => resid[k][i] - resid[k-1][i]);
        out.push({ ...observables(next, prev), ...decompose(d, ref) });
    }
    return out;
}
