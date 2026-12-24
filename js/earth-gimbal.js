// js/earth-gimbal.js — EarthView's GIMBAL camera (PURE).
//
// Orbit, Map and Fly (js/earth-camera-modes.js) each do one thing. The gimbal is
// the camera that does all of it from ONE state, from the ground clearance to
// whole-globe range, with the horizon always level:
//
//   PAN     the ground you grab stays under the pointer (any tilt, any range)
//   ORBIT   turn and tilt ABOUT a ground point (the one under the pointer)
//   LOOK    turn the head in place — down to the nadir, up to 89° into the sky
//   ZOOM    toward the pointer: the ground under it stays under it
//   MOVE    along the ground on the heading, up and down
//   LENS    the field of view
//
// The state is js/earth-camera-modes.js's own — { lat, lon, heading, pitch, altM }
// in the EARTH's frame, altM above the ground the page draws — so the page poses
// it through earthMesh every frame exactly as it does Map and Fly, and a state
// moves between the three ground cameras unchanged. Vectors are [x, y, z] in the
// canonical frame (+X Greenwich, +Y north, −Z = 90° E), 1 unit = one Earth radius.
//
// HOW IT STAYS EXACT. Pan, orbit and zoom are built from two rigid facts about a
// sphere, not from small-angle pixel arithmetic:
//   · turning the camera RIGIDLY about the Earth's centre keeps its height, its
//     pitch and its level horizon (rotateRigid). The rotation that carries the
//     point now under the pointer onto the grabbed point is therefore a pan —
//     exact at any tilt, including one that looks at the limb.
//   · moving the eye along a ray toward its ground point keeps that point on the
//     ray (zoom). Re-levelling the horizon afterwards rolls the view a little;
//     one rigid correction puts the point back under the pointer.
// tests/earth-gimbal.mjs holds each as an identity, with the pixel-arithmetic
// version as the control that fails.
//
// The horizon numbers (horizonDipDeg, horizonDistanceM) are GEOMETRY on the
// page's sphere: no refraction (which lifts the real horizon by roughly a
// thirteenth of the dip) and no terrain. The page says so where it prints them.

import { enuFrame, headingVector, offsetState, R_EARTH_M, MIN_ALT_M } from './earth-camera-modes.js';

export const GIMBAL_MIN_ALT_M = MIN_ALT_M;           // the page's ground clearance
export const GIMBAL_MAX_ALT_M = 9 * R_EARTH_M;       // = OrbitControls' maxDistance 10 R
export const GIMBAL_PITCH_MIN = -90;                 // straight down
export const GIMBAL_PITCH_MAX = 89;                  // almost straight up
export const FOV_MIN = 12, FOV_MAX = 90, FOV_DEFAULT = 40;
// Orbiting about a ground point may not bring the view above this pitch: past
// it the pivot is at the horizon and a small drag swings the eye a long way.
export const ORBIT_PITCH_MAX = -2;
// A single pan step may not turn the camera about the Earth's centre by more
// than this (a pointer crossing the limb asks for a huge rotation).
export const PAN_MAX_STEP_DEG = 25;

const D = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrapLon = (l) => ((l + 540) % 360) - 180;
const wrapHdg = (h) => ((h % 360) + 360) % 360;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Rodrigues: v turned by `ang` radians about the unit `axis` (right-handed). */
export function rotateAbout(v, axis, ang) {
    const c = Math.cos(ang), s = Math.sin(ang), k = dot(axis, v) * (1 - c), x = cross(axis, v);
    return [v[0] * c + x[0] * s + axis[0] * k, v[1] * c + x[1] * s + axis[1] * k, v[2] * c + x[2] * s + axis[2] * k];
}

/** Clamp / wrap a gimbal state (returns a new object). */
export function normalize(s, { minAlt = GIMBAL_MIN_ALT_M, maxAlt = GIMBAL_MAX_ALT_M } = {}) {
    return {
        lat: clamp(Number(s.lat) || 0, -89.9, 89.9),
        lon: wrapLon(Number(s.lon) || 0),
        heading: wrapHdg(Number(s.heading) || 0),
        pitch: clamp(Number.isFinite(s.pitch) ? s.pitch : -35, GIMBAL_PITCH_MIN, GIMBAL_PITCH_MAX),
        altM: clamp(Number(s.altM) || minAlt, minAlt, maxAlt),
    };
}

export const clampFov = (f) => clamp(Number(f) || FOV_DEFAULT, FOV_MIN, FOV_MAX);

/**
 * The camera for a state: { pos, look, up, forward, right } in the Earth's
 * frame. `up` is the camera's own up (perpendicular to forward, in the vertical
 * plane of the heading), so it is well defined at the nadir too — there it is
 * the heading itself, i.e. Map's pose; on the horizon it is the local vertical,
 * i.e. Fly's.
 */
export function pose(s, groundM = 0) {
    const f = enuFrame(s.lat, s.lon), h = headingVector(s.lat, s.lon, s.heading);
    const p = s.pitch * D, cp = Math.cos(p), sp = Math.sin(p);
    const r = 1 + ((groundM || 0) + s.altM) / R_EARTH_M;
    const pos = mul(f.up, r);
    const forward = add(mul(h, cp), mul(f.up, sp));
    const up = add(mul(h, -sp), mul(f.up, cp));
    return { pos, look: add(pos, forward), up, forward, right: cross(forward, up) };
}

/**
 * The state of a camera at `pos` looking along `forward` with camera-up `up`
 * (Earth frame). Any roll about the view axis is dropped — the gimbal's horizon
 * is level. The heading comes from BOTH vectors (cos p · forward − sin p · up is
 * the heading at every pitch), so a camera looking straight down keeps the
 * heading its screen-up shows.
 */
export function stateFromPose(pos, forward, up, groundM = 0, lim) {
    const r = len(pos);
    const lat = Math.asin(clamp(pos[1] / r, -1, 1)) / D;
    const lon = Math.atan2(-pos[2], pos[0]) / D;
    const f = enuFrame(lat, lon), fw = nrm(forward);
    const sp = clamp(dot(fw, f.up), -1, 1), cp = Math.sqrt(Math.max(0, 1 - sp * sp));
    let hv = mul(fw, cp);
    if (up) hv = sub(hv, mul(nrm(up), sp));
    let he = dot(hv, f.east), hn = dot(hv, f.north);
    if (Math.hypot(he, hn) < 1e-9) { he = dot(fw, f.east); hn = dot(fw, f.north); }
    const heading = Math.hypot(he, hn) < 1e-12 ? 0 : Math.atan2(he, hn) / D;
    return normalize({ lat, lon, heading, pitch: Math.asin(sp) / D, altM: (r - 1) * R_EARTH_M - (groundM || 0) }, lim);
}

/** Nearest point where the ray origin + t·dir (t > 0) meets the sphere of `radius`, or null. */
export function raySphere(origin, dir, radius = 1) {
    const b = dot(origin, dir), c = dot(origin, origin) - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const q = Math.sqrt(disc);
    let t = -b - q;
    if (t <= 1e-12) t = -b + q;              // the eye is inside the sphere (below `radius`)
    if (t <= 1e-12) return null;
    return add(origin, mul(dir, t));
}

/** Unit view ray (Earth frame) through pixel (px, py) of a W×H view. */
export function pixelRay(s, px, py, W, H, fovDeg) {
    const c = pose(s, 0), t = Math.tan(fovDeg * D / 2);
    const nx = (px / W) * 2 - 1, ny = 1 - (py / H) * 2;
    return nrm(add(c.forward, add(mul(c.right, nx * t * W / H), mul(c.up, ny * t))));
}

/** Where pixel (px, py) meets the sphere of `radius` (scene units), or null (sky). */
export function pick(s, groundM, px, py, W, H, fovDeg, radius = 1) {
    return raySphere(pose(s, groundM).pos, pixelRay(s, px, py, W, H, fovDeg), radius);
}

/** Pixel a point lands on, or null when it is behind the camera. */
export function project(s, groundM, point, W, H, fovDeg) {
    const c = pose(s, groundM), v = sub(point, c.pos), z = dot(v, c.forward);
    if (z <= 1e-12) return null;
    const t = Math.tan(fovDeg * D / 2);
    return { x: (dot(v, c.right) / (z * t * W / H) + 1) * W / 2, y: (1 - dot(v, c.up) / (z * t)) * H / 2 };
}

/** LOOK: turn the head in place (degrees). The eye does not move. */
export function look(s, dHeadingDeg, dPitchDeg) {
    return normalize({ ...s, heading: s.heading + dHeadingDeg, pitch: s.pitch + dPitchDeg }, { minAlt: 0, maxAlt: Infinity });
}

/** LOOK from a drag: the scene follows the pointer (pixels → degrees of the lens). */
export function lookDrag(s, dxPx, dyPx, fovDeg, viewHPx) {
    const k = fovDeg / viewHPx;
    return look(s, -dxPx * k, dyPx * k);
}

/**
 * Turn the whole camera rigidly about the Earth's centre by the smallest
 * rotation that carries the unit direction `from` onto `to`. Height above the
 * ground, pitch and the level horizon are unchanged; the heading is transported.
 */
export function rotateRigid(s, from, to, maxStepDeg = 180) {
    const a = nrm(from), b = nrm(to), ax = cross(a, b), sn = len(ax), cs = dot(a, b);
    if (sn < 1e-15) return { ...s };
    const ang = Math.min(Math.atan2(sn, cs), maxStepDeg * D), axis = mul(ax, 1 / sn);
    const c = pose(s, 0);
    const out = stateFromPose(rotateAbout(c.pos, axis, ang), rotateAbout(c.forward, axis, ang), rotateAbout(c.up, axis, ang), 0,
        { minAlt: 0, maxAlt: Infinity });
    return { ...out, altM: s.altM, pitch: s.pitch };
}

/**
 * PAN: the ground point `anchor` (Earth frame, grabbed at pointer-down) is put
 * back under the pointer at (px, py). Returns the state unchanged when the
 * pointer is over the sky.
 */
export function grabPan(s, groundM, anchor, px, py, W, H, fovDeg) {
    const hit = pick(s, groundM, px, py, W, H, fovDeg, len(anchor));
    if (!hit) return { ...s };
    return rotateRigid(s, hit, anchor, PAN_MAX_STEP_DEG);
}

/**
 * ORBIT: turn (dHeadingDeg, clockwise from above) and tilt (dPitchDeg, + raises
 * the view toward the horizon) the camera ABOUT the ground point `pivot`, at a
 * fixed distance from it. The tilt stops where the eye would come under
 * `minAlt` above the pivot's sphere or the view above ORBIT_PITCH_MAX — it is
 * reduced, never refused, so a drag slides along the limit.
 */
export function orbitAbout(s, groundM, pivot, dHeadingDeg, dPitchDeg, { minAlt = GIMBAL_MIN_ALT_M, maxAlt = GIMBAL_MAX_ALT_M } = {}) {
    const c = pose(s, groundM), axisUp = nrm(pivot);
    const yaw = -dHeadingDeg * D;                       // clockwise from above = − about up
    const arm0 = rotateAbout(sub(c.pos, pivot), axisUp, yaw);
    const fwd0 = rotateAbout(c.forward, axisUp, yaw), up0 = rotateAbout(c.up, axisUp, yaw);
    const right = nrm(cross(fwd0, up0));
    const rMin = 1 + ((groundM || 0) + minAlt) / R_EARTH_M;
    const at = (deg) => {
        const a = deg * D, pos = add(pivot, rotateAbout(arm0, right, a));
        return { pos, st: stateFromPose(pos, rotateAbout(fwd0, right, a), rotateAbout(up0, right, a), groundM, { minAlt: 0, maxAlt: Infinity }) };
    };
    const okAt = (deg) => { const r = at(deg); return len(r.pos) >= rMin && r.st.pitch <= ORBIT_PITCH_MAX + 1e-9; };
    let tilt = clamp(dPitchDeg, GIMBAL_PITCH_MIN - s.pitch, Math.max(0, GIMBAL_PITCH_MAX - s.pitch));
    if (tilt > 0 && !okAt(tilt)) {
        // Largest allowed tilt in [0, tilt] (the limits are monotonic along the arc).
        let lo = 0, hi = tilt;
        if (!okAt(0)) hi = 0;
        for (let i = 0; i < 24 && hi > 0; i++) { const m = (lo + hi) / 2; if (okAt(m)) lo = m; else hi = m; }
        tilt = lo;
    }
    return normalize(at(tilt).st, { minAlt, maxAlt });
}

/**
 * ZOOM by `factor` (< 1 moves in) along the unit `ray` from the eye: the ground
 * point the ray meets stays under the pixel (px, py) it was cast through. With no
 * ray, or a ray into the sky, the height above the ground is scaled instead.
 * ONE case cannot be exact: zooming OUT on a point at the limb, where a level
 * camera at the new height shows sky at that pixel — the point is then brought
 * as near the pixel as the limb allows.
 * `radius` is the sphere the ground point lies on (scene units).
 */
export function zoomToward(s, groundM, ray, factor, { px, py, W, H, fovDeg, radius, minAlt = GIMBAL_MIN_ALT_M, maxAlt = GIMBAL_MAX_ALT_M } = {}) {
    const c = pose(s, groundM), rg = radius ?? 1 + (groundM || 0) / R_EARTH_M;
    const hit = ray ? raySphere(c.pos, ray, rg) : null;
    if (!hit) return normalize({ ...s, altM: s.altM * factor }, { minAlt, maxAlt });
    // Never through the height limits: reduce the step so the eye stops ON one.
    const rLo = 1 + ((groundM || 0) + minAlt) / R_EARTH_M, rHi = 1 + ((groundM || 0) + maxAlt) / R_EARTH_M;
    const eyeAt = (f) => add(hit, mul(sub(c.pos, hit), f));
    let f = factor;
    const bad = (x) => { const r = len(eyeAt(x)); return r < rLo || r > rHi; };
    if (bad(f)) {
        let lo = 1, hi = f;                              // f = 1 is where the eye is now
        if (bad(1)) return normalize({ ...s }, { minAlt, maxAlt });
        for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (bad(m)) hi = m; else lo = m; }
        f = lo;
    }
    let out = stateFromPose(eyeAt(f), c.forward, c.up, groundM, { minAlt: 0, maxAlt: Infinity });
    // Re-levelling the horizon rolled the view about its axis: put the point back.
    if (W && H && fovDeg && px != null) {
        // (From far out the rolled ray can miss the globe: aim its closest approach
        // at the point first, then the exact pick lands it.)
        const rh = len(hit);
        for (let i = 0; i < 4; i++) {
            const eye = pose(out, groundM).pos, d = pixelRay(out, px, py, W, H, fovDeg);
            const now = raySphere(eye, d, rh);
            if (now) { out = rotateRigid(out, now, hit); break; }
            out = rotateRigid(out, sub(eye, mul(d, dot(eye, d))), hit);
        }
    }
    return normalize(out, { minAlt, maxAlt });
}

/**
 * MOVE for one frame: `input` = { forward, right, up, turn, tilt } in −1…1.
 * Ground speed is one height-above-ground per second (a navigation speed, never
 * below the clearance), climb is exponential in height, turn / tilt are °/s.
 */
export const TURN_RATE_DEG_S = 50;
export function moveStep(s, input, dt, lim) {
    const v = Math.max(GIMBAL_MIN_ALT_M, s.altM) * (input.boost ? 3 : 1);
    let n = offsetState(s, (input.forward || 0) * v * dt, (input.right || 0) * v * dt);
    n = { ...n, pitch: s.pitch, altM: s.altM * Math.exp((input.up || 0) * dt * 1.2) };
    n = look(n, (input.turn || 0) * TURN_RATE_DEG_S * dt, (input.tilt || 0) * TURN_RATE_DEG_S * dt);
    return normalize(n, lim);
}

/**
 * A two-finger gesture about the ground point `pivot` under the fingers'
 * centre: `scale` > 1 (fingers apart) zooms in, `twistDeg` turns the scene with
 * the fingers, `tiltDeg` (both fingers dragged up) tilts toward the horizon.
 */
export function gesture(s, groundM, pivot, { scale = 1, twistDeg = 0, tiltDeg = 0 } = {}, lim) {
    let n = s;
    if (pivot && (twistDeg || tiltDeg)) n = orbitAbout(n, groundM, pivot, twistDeg, tiltDeg, lim);
    else if (twistDeg || tiltDeg) n = look(n, twistDeg, tiltDeg);
    if (scale !== 1 && scale > 0) {
        const c = pose(n, groundM);
        n = zoomToward(n, groundM, pivot ? nrm(sub(pivot, c.pos)) : null, 1 / scale, { ...lim, radius: pivot ? len(pivot) : undefined });
    }
    return normalize(n, lim);
}

/**
 * Turn / tilt by the dial: about the ground at the view centre while the view
 * looks down at it (`pivot` given and the pitch below ORBIT_PITCH_MAX), in place
 * otherwise — and whatever part of a tilt the orbit could not take (the eye
 * reached the clearance) is finished in place, so the dial never sticks.
 */
export function dial(s, groundM, pivot, dHeadingDeg, dPitchDeg, lim) {
    if (!pivot || s.pitch > ORBIT_PITCH_MAX - 3) return normalize(look(s, dHeadingDeg, dPitchDeg), lim);
    const n = orbitAbout(s, groundM, pivot, dHeadingDeg, dPitchDeg, lim);
    const rest = dPitchDeg - (n.pitch - s.pitch);
    return dPitchDeg > 0 && rest > 0.05 ? normalize(look(n, 0, rest), lim) : n;
}

/** Dip of the sea-level horizon below the level view, degrees (geometry, no refraction). */
export function horizonDipDeg(heightM) {
    const h = Math.max(0, heightM);
    return Math.acos(R_EARTH_M / (R_EARTH_M + h)) / D;
}

/** Straight-line distance from the eye to the sea-level horizon, metres. */
export function horizonDistanceM(heightM) {
    const h = Math.max(0, heightM);
    return Math.sqrt(h * (2 * R_EARTH_M + h));
}

/** Sixteen-point compass name for a heading. */
export function compassName(headingDeg) {
    const N = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return N[Math.round(wrapHdg(headingDeg) / 22.5) % 16];
}

/** What the view is doing, in words (for the readout). */
export function describeView(s) {
    const dip = horizonDipDeg(s.altM);
    if (s.pitch <= -89.5) return 'straight down';
    if (s.pitch < -dip - 1) return 'looking down';
    if (s.pitch <= 1) return 'on the horizon';
    return 'looking up';
}

// ── The attitude ball ────────────────────────────────────────────────────────
// The on-screen instrument is a spacecraft-style attitude ball: the sky sphere
// round the camera, drawn from OUTSIDE with the direction the camera looks at
// its centre. A direction at azimuth `az` (clockwise from north) and elevation
// `el` above level lands at
//     x =  d·right     (screen right)
//     y =  d·up        (screen up)
//     z =  d·forward   (> 0 = the near half of the ball, the half that is drawn)
// in units of the ball's radius, with forward / right / up the SAME vectors
// pose() builds, written in the local east-north-up frame. Orthographic, so the
// horizon ahead sits sin(pitch) of a radius below the centre — exactly.

/** Where the direction (azDeg, elDeg) sits on the ball for a view (headingDeg, pitchDeg). */
export function ballPoint(azDeg, elDeg, headingDeg, pitchDeg) {
    const a = azDeg * D, e = elDeg * D, h = headingDeg * D, p = pitchDeg * D;
    const ce = Math.cos(e), cp = Math.cos(p), sp = Math.sin(p), sh = Math.sin(h), ch = Math.cos(h);
    const d = [ce * Math.sin(a), ce * Math.cos(a), Math.sin(e)];           // east, north, up
    const f = [cp * sh, cp * ch, sp];
    const r = [ch, -sh, 0];
    const u = [-sp * sh, -sp * ch, cp];
    return { x: dot(d, r), y: dot(d, u), z: dot(d, f) };
}

/**
 * A drag on the ball by (dxPx, dyPx) screen pixels (y down), ball radius `radiusPx`:
 * the ball is GRABBED, so the sky follows the finger — dragging right brings what
 * was on the left to the centre (heading falls), dragging down brings what was
 * above (pitch rises). One radius of travel is one radian at the centre.
 * Returns { dHeading, dPitch } in degrees.
 */
export function ballDrag(dxPx, dyPx, radiusPx) {
    const k = 1 / (Math.max(1, radiusPx) * D);
    return { dHeading: -dxPx * k, dPitch: dyPx * k };
}
