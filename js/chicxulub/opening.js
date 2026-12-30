/**
 * The opening: where the camera stands while the asteroid comes in — PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * What was wrong (measured 2026-12-28): the page opened on a fixed view of the
 * whole flight path, square-on, 530 km from the body. At T−20 s the body was
 * off the TOP of the picture for the first four seconds, and on a phone it came
 * in behind the small globe. The only rock to be seen was the size comparison.
 *
 * What this does. The flight itself is scene-model.js's (`impactorState`, a
 * straight line at the reconstruction's own speed and angle) and is not touched.
 * This module only decides where to stand and which way to look:
 *   · `heroPose`    beside the body at T−20 s: how big it is drawn, where it
 *                   sits in the picture and how high the Earth's edge lies are
 *                   chosen; the distance, height and aim follow from them, for
 *                   any shape of picture.
 *   · `openingShot` from there the camera falls with it to the sea. At every
 *                   instant the aim is SOLVED so that the body's centre lies at
 *                   a chosen point of the picture (`aimAt`), so it cannot leave it.
 *   · `pathView`    the whole path in one still picture, for readers who asked
 *                   for less motion, and for the moments after contact.
 * All of it is DISPLAY (`OPENING.verified` is false: nothing here is a claim
 * about the impact). The camera is never held: the shot is flown only while
 * "Camera follows" is on, and any drag ends it (chicxulub-page.js).
 *
 * Axes: the stage's — x east, y up, z SOUTH, km, touchdown near the origin, the
 * Earth's centre at (0, −R, 0). Picture coordinates: x right, y up, −1…1.
 */
import { impactorState, APPROACH_S } from './scene-model.js';

const RAD = Math.PI / 180, R_KM = 6371;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (x) => { const u = clamp(x, 0, 1); return u * u * u * (u * (6 * u - 15) + 10); };
const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const sub = (a, b) => add(a, b, -1);
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const mix = (a, b, w) => a.map((x, i) => x + (b[i] - x) * w);

export const OPENING = Object.freeze({
    verified: false,
    rockShare: 0.46,                 // the body's width as a share of the picture's narrower side at T−20 s
    wide: { rockAt: [0.14, 0.14], horizonAt: -0.5 },        // where its centre sits and the Earth's edge lies under it, on a wide picture
    tall: { rockAt: [-0.24, 0.06], horizonAt: -0.52 },      // … and on a phone, clear of the small globe in the top right corner
    lookDeg: 18,                     // the way the camera faces at T−20 s (degrees from north, clockwise): across the light, so the relief shows, with the coast of North America behind
    endPos: [-28, 42, 168],          // where it stands at contact (km from the crater's centre), a short way from the crater view that follows
    endAt: [0.06, -0.12],            // where the touchdown point then sits in the picture
    easeKm: 25,                      // it comes to rest over about the last this many km of the fall
    pathDirDeg: 315,                 // the still view of the whole path: seen from the north-west, so the body comes in from the upper left
    pathHeight: 0.24, pathTo: [0.36, -0.38], pathTop: 0.84, pathSide: 0.78,
});

/** The body's centre at t (stage axes, km). */
export function bodyAt(tl, t) { const s = impactorState(tl, Math.min(0, t)); return [s.east, s.up, -s.north]; }
/** Which picture: narrower than tall counts as a phone. */
export const layoutFor = (aspect) => (aspect < 1 ? OPENING.tall : OPENING.wide);

/** A view's own axes: forward, right, up (no roll: the stage's vertical stays vertical). */
export function viewAxes(yaw, pitch) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
    return { f: [sy * cp, sp, -cy * cp], r: [cy, 0, sy], u: [-sy * sp, cp, cy * sp] };
}
/**
 * Which way to face so that `point`, seen from `pos`, lies at picture coordinates `at` — closed form.
 * With q the point's direction in the camera's own axes, its height above the horizontal is
 * q_up cos(pitch) + q_fwd sin(pitch): that gives the pitch, and the pitch gives the yaw.
 */
export function aimAt(pos, point, at, { fovDeg, aspect }) {
    const tv = Math.tan(fovDeg * RAD / 2), d = sub(point, pos), D = len(d);
    const qx = at[0] * tv * aspect, qy = at[1] * tv, n = Math.hypot(qx, qy, 1), h = Math.hypot(qy, 1);
    const pitch = Math.asin(clamp(d[1] / D * n / h, -1, 1)) - Math.atan2(qy, 1);
    const yaw = Math.atan2(d[0], -d[2]) - Math.atan2(qx, Math.cos(pitch) - qy * Math.sin(pitch));
    return { yaw, pitch };
}
/** Where `point` falls in the picture of a camera at `pos` facing (yaw, pitch): [x, y] and its distance ahead. */
export function project(pos, { yaw, pitch }, point, { fovDeg, aspect }) {
    const { f, r, u } = viewAxes(yaw, pitch), d = sub(point, pos), tv = Math.tan(fovDeg * RAD / 2);
    const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], x = d[0] * r[0] + d[2] * r[2], y = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
    return { x: x / z / (tv * aspect), y: y / z / tv, ahead: z };
}
/** How far below the horizontal the Earth's edge lies from height h (km). */
export const dipOf = (hKm) => Math.acos(R_KM / (R_KM + Math.max(0, hKm)));
const heightOf = (p) => Math.hypot(p[0], p[1] + R_KM, p[2]) - R_KM;
const seen = (pos, aim, reach) => ({ pos, ...aim, target: add(pos, viewAxes(aim.yaw, aim.pitch).f, reach) });

/** Beside the body at T−20 s. */
export function heroPose(tl, view) {
    const L = layoutFor(view.aspect), tv = Math.tan(view.fovDeg * RAD / 2), body = bodyAt(tl, -APPROACH_S), R = tl.diameterKm / 2;
    const dist = R / Math.sin(Math.atan(OPENING.rockShare * tv * Math.min(1, view.aspect)));
    const between = Math.atan(L.rockAt[1] * tv) - Math.atan(L.horizonAt * tv), a = OPENING.lookDeg * RAD;
    let pos = body;
    // the height it stands at sets how low the horizon lies, and that sets the height: a few rounds settle it
    for (let i = 0; i < 12; i++) { const e = between - dipOf(heightOf(pos)); pos = add(body, [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)], -dist); }
    return seen(pos, aimAt(pos, body, L.rockAt, view), dist);
}
/**
 * The point the camera falls with: on the body's own line, its distance still to go √(D² + c²) − c for the body's D. Far out that
 * is the body itself, a little ahead of it; at contact it is standing still, so the picture is steady when the flash comes.
 */
function anchorAt(tl, t) {
    const land = bodyAt(tl, 0), way = sub(bodyAt(tl, Math.min(0, t)), land), D = len(way), c = OPENING.easeKm;
    return D > 1e-9 ? add(land, way, (Math.hypot(D, c) - c) / D) : land;
}
/** Where the camera stands and looks at time t (≤ 0) of the opening: falling beside the body, from `heroPose` to `endPos`. */
export function openingShot(tl, t, view) {
    const hero = heroPose(tl, view), L = layoutFor(view.aspect), w = ease((t + APPROACH_S) / APPROACH_S), body = bodyAt(tl, t);
    // a narrow picture stands farther back at the end, so what follows still fits across it
    const back = Math.max(1, 1.2 / Math.max(0.5, view.aspect)), start = sub(hero.pos, anchorAt(tl, -APPROACH_S)), end = sub(OPENING.endPos.map((x) => x * back), bodyAt(tl, 0));
    const pos = add(anchorAt(tl, t), mix(start, end, w));
    return seen(pos, aimAt(pos, body, mix(L.rockAt, OPENING.endAt, w), view), len(sub(body, pos)));
}
/** The whole path in one still picture: far enough back that the body at T−20 s and the place it lands are both in it. */
export function pathView(tl, view) {
    const top = bodyAt(tl, -APPROACH_S), land = bodyAt(tl, 0), a = OPENING.pathDirDeg * RAD, side = OPENING.pathSide;
    for (let d = 250; ; d += 5) {
        const pos = add(land, [Math.sin(a) * d, OPENING.pathHeight * d, -Math.cos(a) * d]), aim = aimAt(pos, land, OPENING.pathTo, view), p = project(pos, aim, top, view);
        if ((p.ahead > 0 && Math.abs(p.x) < side && p.y < OPENING.pathTop) || d > 6000) return seen(pos, aim, d);
    }
}
/**
 * The whole globe, whatever the shape of the picture: `az`, `el` (deg) round its centre, the crater at the top; `fill` its share of the
 * picture's narrower side; `lift` moves it up (in Earth radii) where words lie over the foot of the picture.
 */
export function globeView({ fovDeg, aspect }, { az = -23, el = 54, fill = 0.86, lift = 0 } = {}) {
    const half = Math.atan(Math.tan(fovDeg * RAD / 2) * Math.min(1, aspect)), d = R_KM / Math.sin(Math.atan(Math.tan(half) * fill)), a = az * RAD, e = el * RAD, target = [0, -R_KM - lift * R_KM, 0];
    return { pos: add(target, [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)], d), target, d };
}
/** Afloat, off the crater: km east and south of the impact, and how high over the water (stage.js "From the sea", and the film). */
export const AFLOAT = Object.freeze({ east: -40, south: 330, upKm: 0.3 });
/** What the page draws: the moving shot, or for a reader who asked for less motion one still beside the body and then the path. */
export function openingPose(tl, t, view, { calm = false } = {}) {
    if (!calm) return openingShot(tl, Math.min(0, t), view);
    return t <= -APPROACH_S + 0.05 ? heroPose(tl, view) : pathView(tl, view);
}
