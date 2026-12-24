// js/earth-camera-modes.js — EarthView's Map and Fly cameras (PURE).
//
// EARTHVIEW_TERRAIN_ZOOM_PLAN.md item 1.3. The orbit camera (OrbitControls about
// a pivot) is right from space and wrong on the ground: at the 300 m floor its
// pivot sits ~32 km below the surface, so every drag swings the camera along a
// wide arc. Two ground cameras sit beside it:
//
//   MAP   straight down, screen-up = the heading (north by default). A drag PANS
//         the ground under the pointer, the wheel zooms TOWARD the pointer.
//   FLY   on the local horizon, heading + pitch, keys move along the ground.
//
// Both are a STATE in the EARTH's own frame — { lat, lon, heading, pitch, altM } —
// never a world position: the page turns it into a pose through earthMesh each
// frame, so the camera rides the turning Earth exactly (a world-fixed pose slides
// off its place as the globe follows GMST — the browser gate's negative control).
// altM is the height above the GROUND the terrain draws there; the page passes
// that ground in, the kernel never looks one up.
//
// The frame is the canonical one (js/geo/coords.js): +X Greenwich, +Y north,
// −Z = 90° E. Vectors are plain [x, y, z] arrays so this module imports nothing
// and runs in node (tests/earth-camera-modes.mjs).

export const R_EARTH_M = 6371000;          // the page's globe radius (1 scene unit)
export const MIN_ALT_M = 300;               // = earth.html GROUND_CLEARANCE_M
export const MAP_MAX_ALT_M = 1500e3;        // above it the Map hands back to Orbit
export const FLY_MAX_ALT_M = 400e3;
export const PITCH_MIN = -89;               // looking (almost) straight down
export const PITCH_MAX = 30;
export const ZOOM_THROUGH_MS = 600;         // two pushes against a limit within this

const D = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrapLon = (l) => ((l + 540) % 360) - 180;
const wrapHdg = (h) => ((h % 360) + 360) % 360;

/** Local east / north / up unit vectors at (lat, lon), degrees. */
export function enuFrame(lat, lon) {
    const p = lat * D, l = lon * D;
    const cp = Math.cos(p), sp = Math.sin(p), cl = Math.cos(l), sl = Math.sin(l);
    return {
        up:    [cp * cl, sp, -cp * sl],
        east:  [-sl, 0, -cl],
        north: [-sp * cl, cp, sp * sl],
    };
}

/** Unit vector along the ground at `heading` (degrees clockwise from north). */
export function headingVector(lat, lon, heading) {
    const f = enuFrame(lat, lon), h = heading * D, c = Math.cos(h), s = Math.sin(h);
    return [c * f.north[0] + s * f.east[0], c * f.north[1] + s * f.east[1], c * f.north[2] + s * f.east[2]];
}

export function makeState(lat, lon, altM, { heading = 0, pitch = -35 } = {}) {
    return normalize({ lat, lon, heading, pitch, altM });
}

/** Clamp/wrap a state into range (returns a new object). */
export function normalize(s, { maxAlt = MAP_MAX_ALT_M } = {}) {
    return {
        lat: clamp(s.lat, -89.9, 89.9),
        lon: wrapLon(s.lon),
        heading: wrapHdg(s.heading),
        pitch: clamp(s.pitch ?? -35, PITCH_MIN, PITCH_MAX),
        altM: clamp(s.altM, MIN_ALT_M, maxAlt),
    };
}

function eyeRadius(s, groundM) {
    return 1 + ((groundM || 0) + s.altM) / R_EARTH_M;
}

/**
 * The MAP camera: straight down over (lat, lon), screen-up along the heading.
 * Returns { pos, look, up } in the Earth's frame (scene units, 1 = R⊕).
 */
export function mapPose(s, groundM = 0) {
    const f = enuFrame(s.lat, s.lon), r = eyeRadius(s, groundM);
    const rg = 1 + (groundM || 0) / R_EARTH_M;
    return {
        pos:  f.up.map(c => c * r),
        look: f.up.map(c => c * rg),
        up:   headingVector(s.lat, s.lon, s.heading),
    };
}

/** The FLY camera: on the local horizon, turned to `heading`, tipped by `pitch`. */
export function flyPose(s, groundM = 0) {
    const f = enuFrame(s.lat, s.lon), r = eyeRadius(s, groundM);
    const h = headingVector(s.lat, s.lon, s.heading);
    const p = s.pitch * D, cp = Math.cos(p), sp = Math.sin(p);
    const fwd = [0, 1, 2].map(i => cp * h[i] + sp * f.up[i]);
    const pos = f.up.map(c => c * r);
    return { pos, look: pos.map((c, i) => c + fwd[i]), up: f.up.slice(), forward: fwd };
}

/**
 * Move `distM` along the great circle leaving (lat, lon) on `bearing`; the
 * heading is TRANSPORTED (it is the final bearing, not the starting one), so a
 * long flight east does not slowly turn the view.
 */
export function moveGreatCircle(lat, lon, bearing, distM) {
    const d = distM / R_EARTH_M, p1 = lat * D, l1 = lon * D, b = bearing * D;
    const sp2 = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b);
    const p2 = Math.asin(clamp(sp2, -1, 1));
    const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * sp2);
    // Final bearing = the reverse bearing from the end point, turned 180°.
    const back = Math.atan2(Math.sin(l1 - l2) * Math.cos(p1),
        Math.cos(p2) * Math.sin(p1) - Math.sin(p2) * Math.cos(p1) * Math.cos(l1 - l2));
    return { lat: p2 / D, lon: wrapLon(l2 / D), bearing: wrapHdg(back / D + 180) };
}

/** Shift a state by a ground displacement given along / across its heading (m). */
export function offsetState(s, alongM, rightM) {
    const dist = Math.hypot(alongM, rightM);
    if (dist < 1e-6) return { ...s };
    const brg = s.heading + Math.atan2(rightM, alongM) / D;
    const m = moveGreatCircle(s.lat, s.lon, brg, dist);
    // The heading turns with the move by exactly what the bearing turned.
    return normalize({ ...s, lat: m.lat, lon: m.lon, heading: s.heading + (m.bearing - wrapHdg(brg)) }, { maxAlt: Infinity });
}

/** Ground metres per screen pixel at the centre of a nadir view. */
export function metresPerPixel(altM, fovDeg, viewHPx) {
    return altM * 2 * Math.tan(fovDeg * D / 2) / viewHPx;
}

/** A MAP drag of (dx, dy) screen pixels: the ground follows the pointer. */
export function mapPan(s, dxPx, dyPx, fovDeg, viewHPx) {
    const m = metresPerPixel(s.altM, fovDeg, viewHPx);
    // Dragging right moves the ground right ⇒ the camera moves LEFT; screen y
    // grows downward, so dragging down moves the camera toward screen-up.
    return offsetState(s, dyPx * m, -dxPx * m);
}

/**
 * MAP zoom by `factor` (altitude × factor) about the pointer at (cx, cy): the
 * ground point under the pointer stays under it — the centre moves toward it by
 * (1 − factor) of its ground offset. `maxAlt` lets the caller see the ceiling.
 */
export function mapZoomAt(s, factor, cxPx, cyPx, viewWPx, viewHPx, fovDeg, { maxAlt = MAP_MAX_ALT_M } = {}) {
    const alt = clamp(s.altM * factor, MIN_ALT_M, maxAlt);
    const f = alt / s.altM;                         // the factor actually applied
    const m = metresPerPixel(s.altM, fovDeg, viewHPx);
    const right = (cxPx - viewWPx / 2) * m, up = (viewHPx / 2 - cyPx) * m;
    const moved = offsetState(s, up * (1 - f), right * (1 - f));
    return { ...moved, altM: alt };
}

/**
 * FLY movement for one frame. `input` = { forward, right, up } in −1…1 (keys),
 * `dt` seconds. Speed follows the height above the ground (a navigation speed —
 * ~1 altitude per second), climb is exponential in altitude.
 */
export function flyStep(s, input, dt) {
    const v = Math.max(MIN_ALT_M, s.altM) * 1.0;
    let n = offsetState(s, (input.forward || 0) * v * dt, (input.right || 0) * v * dt);
    const climb = Math.exp((input.up || 0) * dt * 1.2);
    return normalize({ ...n, altM: s.altM * climb }, { maxAlt: FLY_MAX_ALT_M });
}

/** FLY look-around from a pointer drag (pixels → degrees of the field of view). */
export function flyLook(s, dxPx, dyPx, fovDeg, viewHPx) {
    const k = fovDeg / viewHPx;
    return normalize({ ...s, heading: s.heading - dxPx * k, pitch: s.pitch + dyPx * k }, { maxAlt: FLY_MAX_ALT_M });
}

/**
 * Zoom-through: a SECOND push against a limit within ZOOM_THROUGH_MS of the
 * first crosses it (event.timeStamp). One push only ARMS it — a trackpad fling
 * must not throw the camera into another mode — and wheel events closer than
 * PUSH_GAP_MS belong to the SAME push (a fling is dozens of events, one push).
 * `st` = { lastAt } | null; returns { cross, st }.
 */
export const PUSH_GAP_MS = 150;
export function zoomThrough(st, nowMs, atLimit) {
    if (!atLimit) return { cross: false, st: null };
    const last = st?.lastAt;
    if (last != null && nowMs - last < PUSH_GAP_MS) return { cross: false, st: { lastAt: nowMs } };
    if (last != null && nowMs - last <= ZOOM_THROUGH_MS) return { cross: true, st: null };
    return { cross: false, st: { lastAt: nowMs } };
}

/** A state from an orbit camera's position (Earth frame) and the ground under it. */
export function stateFromPosition(pos, groundM = 0, opts = {}) {
    const r = Math.hypot(pos[0], pos[1], pos[2]);
    const lat = Math.asin(clamp(pos[1] / r, -1, 1)) / D;
    const lon = Math.atan2(-pos[2], pos[0]) / D;
    return makeState(lat, lon, (r - 1) * R_EARTH_M - (groundM || 0), opts);
}
