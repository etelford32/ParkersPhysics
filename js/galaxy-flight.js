/**
 * galaxy-flight.js — the Galaxy Map's camera flights (PURE: no DOM, no three.js,
 * no clock; positions are plain [x, y, z] arrays, +Y is up).
 *
 * WHY THIS EXISTS (measured 2026-12-24, galactic-map.html)
 * The map spans 0.5 ly to 1.2 million scene units, and a flight used to move
 * the camera and its target along straight lines in space. Between two views a
 * few thousand times apart in scale that puts the whole change of scale into a
 * handful of frames: Universe → Local zoomed ×2.29 in ONE frame and turned the
 * view 22° in one frame; Local → Galaxy ×1.59 and 12.6°. `linearFlight` below
 * is that old path, kept as the A/B (`?flight=linear`) and as the gates'
 * negative control.
 *
 * THE PATH
 *   distance   camera–target distance D is interpolated in ln D, so every
 *              frame changes the scale by the same factor;
 *   direction  the camera's direction from its target is interpolated in
 *              spherical angles (azimuth the short way round), so the view
 *              swings instead of cutting a chord through the scene;
 *   target     the look-at point moves by w(u) = ∫D du / ∫D du — its speed is
 *              proportional to D, i.e. constant ON SCREEN;
 *   hump       two targets further apart than either view is wide would cross
 *              many screens at close range, so D rises to about HUMP ×
 *              separation in the middle (zoom out, travel, zoom in — van Wijk & Nuij 2003's
 *              idea, not their exact optimum);
 *   timing     progress is smootherstep (zero velocity AND acceleration at
 *              both ends) and the duration grows with the work to be done
 *              (e-folds of zoom, screens of pan, radians of swing), between
 *              the caller's minimum and MAX_MS.
 *
 * Every number in TUNING is a display choice, not physics.
 */

export const TUNING = Object.freeze({
    HUMP: 0.8,            // peak D ÷ target separation when a hump is needed
    BASE_MS: 600,         // duration = BASE + per-unit costs, clamped
    MS_PER_EFOLD: 260,
    MS_PER_SCREEN: 400,
    MS_PER_RAD: 1000,
    MAX_MS: 3600,
    SAMPLES: 256,         // quadrature nodes for the target weight
    POLE_SIN: 1e-4,       // below this sin(polar) the azimuth is undefined
});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const lerp = (a, b, u) => a + (b - a) * u;

/** Zero velocity and zero acceleration at both ends; peak speed 1.875. */
export function smootherstep(x) {
    const t = Math.min(1, Math.max(0, x));
    return t * t * t * (t * (6 * t - 15) + 10);
}

/** [x, y, z] → { r, polar (from +Y), azimuth (atan2(x, z)) }. */
export function toSpherical(v) {
    const r = len(v);
    if (!(r > 0)) return { r: 0, polar: 0, azimuth: 0 };
    return { r, polar: Math.acos(Math.min(1, Math.max(-1, v[1] / r))), azimuth: Math.atan2(v[0], v[2]) };
}

export function fromSpherical(r, polar, azimuth) {
    const s = Math.sin(polar);
    return [r * s * Math.sin(azimuth), r * Math.cos(polar), r * s * Math.cos(azimuth)];
}

/**
 * Plan a flight from (p0 looking at t0) to (p1 looking at t1).
 * @returns {{ durationMs, efolds, screens, swingRad, hump (e-folds), sample(x) }} where
 *   sample(x), x = elapsed ÷ durationMs in [0, 1], gives { pos, target, dist }.
 *   sample(0) and sample(1) are the two views exactly.
 */
export function planFlight({ p0, t0, p1, t1, minMs = 1400, exactMs = null }) {
    const a = toSpherical(sub(p0, t0)), b = toSpherical(sub(p1, t1));
    const D0 = Math.max(a.r, 1e-9), D1 = Math.max(b.r, 1e-9);
    const sep = len(sub(t1, t0));
    const lnD0 = Math.log(D0), lnD1 = Math.log(D1);
    // The hump lives in ln D, as a quadratic Bézier whose control value c is
    // solved so the curve's maximum is ln(peak): a quadratic has ONE extremum,
    // so the camera pulls out once and comes in once (a sin² bump added to the
    // straight line wobbled a second time near the end — measured).
    const peak = TUNING.HUMP * sep;
    const humped = peak > Math.max(D0, D1);
    const m = Math.log(peak);
    const c = humped ? m + Math.sqrt((m - lnD0) * (m - lnD1)) : 0.5 * (lnD0 + lnD1);
    const H = humped ? m - Math.max(lnD0, lnD1) : 0;
    const distAt = (u) => Math.exp((1 - u) * (1 - u) * lnD0 + 2 * u * (1 - u) * c + u * u * lnD1);

    // Azimuth is undefined looking straight down / up: borrow the other end's.
    const aPole = Math.sin(a.polar) < TUNING.POLE_SIN, bPole = Math.sin(b.polar) < TUNING.POLE_SIN;
    const az0 = aPole && !bPole ? b.azimuth : a.azimuth;
    const az1 = bPole && !aPole ? a.azimuth : b.azimuth;
    let dAz = az1 - az0;
    dAz -= 2 * Math.PI * Math.round(dAz / (2 * Math.PI));     // the short way round
    const dPolar = b.polar - a.polar;

    // Target weight: cumulative ∫D du (trapezoid), normalised.
    const N = TUNING.SAMPLES;
    const cum = new Float64Array(N + 1);
    let prev = distAt(0), efolds = 0;
    for (let i = 1; i <= N; i++) {
        const d = distAt(i / N);
        cum[i] = cum[i - 1] + 0.5 * (prev + d) / N;
        efolds += Math.abs(Math.log(d / prev));
        prev = d;
    }
    const total = cum[N];
    const weightAt = (u) => {
        const f = Math.min(N, Math.max(0, u * N)), i = Math.min(N - 1, Math.floor(f));
        return (cum[i] + (cum[i + 1] - cum[i]) * (f - i)) / total;
    };

    // Screens of pan = ∫ |dT| / D = sep · ∫ w'(u)/D du = sep / total.
    const screens = sep / total;
    const swingRad = Math.hypot(dPolar, dAz * Math.sin(0.5 * (a.polar + b.polar)));
    const durationMs = exactMs != null ? exactMs : Math.min(
        Math.max(minMs, TUNING.MAX_MS),
        Math.max(minMs, TUNING.BASE_MS + TUNING.MS_PER_EFOLD * efolds
            + TUNING.MS_PER_SCREEN * screens + TUNING.MS_PER_RAD * swingRad));

    const sample = (x) => {
        if (x <= 0) return { pos: p0.slice(), target: t0.slice(), dist: a.r };
        if (x >= 1) return { pos: p1.slice(), target: t1.slice(), dist: b.r };
        const u = smootherstep(x), w = weightAt(u), d = distAt(u);
        const target = [lerp(t0[0], t1[0], w), lerp(t0[1], t1[1], w), lerp(t0[2], t1[2], w)];
        const off = fromSpherical(d, a.polar + dPolar * u, az0 + dAz * u);
        return { pos: [target[0] + off[0], target[1] + off[1], target[2] + off[2]], target, dist: d };
    };
    return { durationMs, efolds, screens, swingRad, hump: H, sample };
}

/**
 * The path shipped until 2026-12-24: camera and target each on a straight line
 * with a cubic ease. The A/B (`?flight=linear`) and the negative control.
 */
export function linearFlight({ p0, t0, p1, t1, minMs = 1400, exactMs = null }) {
    const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    const mix = (a, b, e) => [lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)];
    return {
        durationMs: exactMs != null ? exactMs : minMs, efolds: NaN, screens: NaN, swingRad: NaN, hump: 0,
        sample(x) {
            const e = ease(Math.min(1, Math.max(0, x)));
            const pos = mix(p0, p1, e), target = mix(t0, t1, e);
            return { pos, target, dist: len(sub(pos, target)) };
        },
    };
}

/**
 * How rough a flight is when shown at `fps`: the largest change of scale and
 * the largest turn of the view direction between two consecutive frames.
 */
export function flightRoughness(plan, fps = 60) {
    const n = Math.max(2, Math.ceil(plan.durationMs / 1000 * fps));
    let maxZoom = 1, maxTurnDeg = 0, reversals = 0, lastSign = 0, prev = null;
    for (let i = 0; i <= n; i++) {
        const s = plan.sample(i / n);
        const o = sub(s.target, s.pos), l = len(o) || 1;
        const dir = [o[0] / l, o[1] / l, o[2] / l];
        if (prev) {
            const z = Math.log(s.dist / prev.dist);
            maxZoom = Math.max(maxZoom, Math.exp(Math.abs(z)));
            if (Math.abs(z) > 1e-6) { const sg = Math.sign(z); if (lastSign && sg !== lastSign) reversals++; lastSign = sg; }
            const c = Math.min(1, Math.max(-1, dir[0] * prev.dir[0] + dir[1] * prev.dir[1] + dir[2] * prev.dir[2]));
            maxTurnDeg = Math.max(maxTurnDeg, Math.acos(c) * 180 / Math.PI);
        }
        prev = { dist: s.dist, dir };
    }
    return { frames: n, maxZoom, maxTurnDeg, reversals };
}
