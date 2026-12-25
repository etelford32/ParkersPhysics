/**
 * tests/earth-gimbal.mjs — EarthView's gimbal camera (js/earth-gimbal.js).
 *
 * Each claim is an identity on the sphere, with a control that must fail:
 *   1. the pose is orthonormal at every pitch, IS Fly's pose on the horizon and
 *      Map's pose at the nadir, and stateFromPose inverts it (nadir included).
 *   2. LOOK turns the head and never moves the eye; it reaches 89° up.
 *   3. PAN: the grabbed ground point is under the pointer afterwards, at any tilt
 *      (control: Map's pixels-times-metres pan on a tilted view misses).
 *   4. a pan keeps height, pitch and the level horizon; over the sky it does nothing.
 *   5. ZOOM: the ground under the pointer stays under it, from orbit to the floor
 *      (control: scaling the height alone moves it), and never passes a height limit.
 *   6. ORBIT: the distance to the pivot is kept, the heading turns by the amount
 *      asked, the eye never comes under the clearance and the view never above
 *      ORBIT_PITCH_MAX (control: the unclamped rotation goes underground).
 *   7. the dial finishes in place what the orbit could not take.
 *   8. a two-finger pinch keeps the pivot under the fingers; a twist turns the heading.
 *   9. MOVE covers height × time along the heading and holds the pitch.
 *  11. the attitude ball: the view direction is its centre, the level horizon ahead sits
 *      sin(pitch) of a radius below it, east is on the right facing north, and the
 *      projection IS pose()'s own right/up/forward (control: a mirrored ball).
 *  10. the horizon: a ray at the dip angle grazes the sphere (one degree higher is sky),
 *      and the distance is the tangent length.
 */
import {
    pose, stateFromPose, normalize, raySphere, pixelRay, pick, project, look, lookDrag, rotateRigid,
    grabPan, orbitAbout, zoomToward, moveStep, gesture, dial, rotateAbout, clampFov,
    horizonDipDeg, horizonDistanceM, compassName, describeView,
    GIMBAL_MIN_ALT_M, GIMBAL_MAX_ALT_M, GIMBAL_PITCH_MAX, ORBIT_PITCH_MAX, FOV_MIN, FOV_MAX,
} from '../js/earth-gimbal.js';
import { flyPose, mapPose, mapPan, R_EARTH_M, MIN_ALT_M } from '../js/earth-camera-modes.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('FAIL', m); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);
const nrm = (a) => a.map(v => v / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const D = Math.PI / 180;
const W = 1280, H = 720, FOV = 40;
const hdgDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// Seeded states over the whole range.
let seed = 12345;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const states = [];
for (let i = 0; i < 60; i++) {
    states.push(normalize({
        lat: -80 + 160 * rnd(), lon: -180 + 360 * rnd(), heading: 360 * rnd(),
        pitch: -90 + 150 * rnd(), altM: GIMBAL_MIN_ALT_M * Math.pow(GIMBAL_MAX_ALT_M / GIMBAL_MIN_ALT_M, rnd()),
    }));
}

// ── 1. pose ──
for (const s of states) {
    const c = pose(s, 250);
    ok(Math.abs(len(c.forward) - 1) < 1e-12 && Math.abs(len(c.up) - 1) < 1e-12 && Math.abs(dot(c.forward, c.up)) < 1e-12, 'orthonormal');
    ok(Math.abs(len(c.pos) - (1 + (250 + s.altM) / R_EARTH_M)) < 1e-12, 'eye radius');
    const back = stateFromPose(c.pos, c.forward, c.up, 250);
    ok(Math.abs(back.lat - s.lat) < 1e-7 && Math.abs(back.lon - s.lon) < 1e-7 && hdgDiff(back.heading, s.heading) < 1e-5
        && Math.abs(back.pitch - s.pitch) < 1e-6 && Math.abs(back.altM - s.altM) < 1e-3 * Math.max(1, s.altM / 1e6), 'round trip');
}
{
    const s = normalize({ lat: 40, lon: -105, heading: 73, pitch: -12, altM: 900 });
    const g = pose(s, 1600), f = flyPose(s, 1600);
    // three's lookAt builds its basis from (forward, up-hint): the same forward and an up in the same plane is the same camera.
    const basisUp = (fwd, up) => { const r = nrm(cross(fwd, up)); return cross(r, fwd); };
    ok(len(sub(g.pos, f.pos)) < 1e-14 && len(sub(g.forward, f.forward)) < 1e-14, 'on the horizon it is Fly (position, forward)');
    ok(len(sub(basisUp(g.forward, g.up), basisUp(f.forward, f.up))) < 1e-12, 'on the horizon it is Fly (camera up)');
    const n = normalize({ ...s, pitch: -90 }), gm = pose(n, 1600), m = mapPose(n, 1600);
    ok(len(sub(gm.pos, m.pos)) < 1e-14 && len(sub(gm.up, m.up)) < 1e-12 && len(sub(nrm(sub(m.look, m.pos)), gm.forward)) < 1e-9, 'at the nadir it is Map');
    const back = stateFromPose(gm.pos, gm.forward, gm.up, 1600);
    ok(hdgDiff(back.heading, 73) < 1e-6 && back.pitch === -90, 'the nadir keeps its heading');
    // Control: without the camera's up, the nadir has no heading to recover.
    ok(hdgDiff(stateFromPose(gm.pos, gm.forward, null, 1600).heading, 73) > 1, 'control: forward alone loses the nadir heading');
}

// ── 2. look ──
{
    const s = normalize({ lat: 10, lon: 20, heading: 350, pitch: -20, altM: 500 });
    const a = look(s, 25, 200);
    ok(a.lat === s.lat && a.lon === s.lon && a.altM === s.altM, 'look does not move the eye');
    ok(hdgDiff(a.heading, 15) < 1e-12 && a.pitch === GIMBAL_PITCH_MAX, 'look wraps the heading and stops at 89° up');
    ok(look(s, 0, -500).pitch === -90, 'look stops at the nadir');
    const d = lookDrag(s, 100, -50, FOV, H);
    ok(d.heading < s.heading && d.pitch < s.pitch, 'drag right/up: the scene follows the pointer');
}

// ── 3 + 4. pan ──
let panWorst = 0, ctrlWorst = 0;
for (const s0 of states) {
    const s = { ...s0, pitch: Math.min(s0.pitch, -8) };
    const g = 400, px0 = 300 + 600 * rnd(), py0 = 380 + 300 * rnd();
    const anchor = pick(s, g, px0, py0, W, H, FOV, 1 + g / R_EARTH_M);
    if (!anchor) continue;
    const px1 = px0 + (rnd() - 0.5) * 240, py1 = py0 + (rnd() - 0.5) * 160;
    if (!pick(s, g, px1, py1, W, H, FOV, 1 + g / R_EARTH_M)) continue;
    const n = grabPan(s, g, anchor, px1, py1, W, H, FOV);
    const at = project(n, g, anchor, W, H, FOV);
    if (!at) { ok(false, 'pan put the anchor behind the camera'); continue; }
    const err = Math.hypot(at.x - px1, at.y - py1);
    // A step larger than PAN_MAX_STEP_DEG is clamped on purpose; skip those.
    const turned = Math.acos(Math.min(1, dot(nrm(pose(s, g).pos), nrm(pose(n, g).pos)))) / D;
    if (turned < 24) panWorst = Math.max(panWorst, err);
    ok(Math.abs(n.altM - s.altM) < 1e-9 * Math.max(1, s.altM) && Math.abs(n.pitch - s.pitch) < 1e-12, 'pan keeps height and pitch');
    const c = pose(n, g), up = nrm(c.pos);
    ok(Math.abs(dot(cross(c.forward, c.up), up)) < 1e-9, 'pan keeps the horizon level');
    // Control: Map's flat pixel arithmetic on the same (tilted) view.
    const m = mapPan(s, px1 - px0, py1 - py0, FOV, H);
    const atM = project({ ...m, pitch: s.pitch }, g, anchor, W, H, FOV);
    if (atM && s.pitch > -70) ctrlWorst = Math.max(ctrlWorst, Math.hypot(atM.x - px1, atM.y - py1));
}
ok(panWorst < 1e-4, `pan: the grabbed point is under the pointer (worst ${panWorst.toExponential(2)} px)`);
ok(ctrlWorst > 20, `control: flat pixel pan on a tilted view misses (worst ${ctrlWorst.toFixed(0)} px)`);
{
    const s = normalize({ lat: 0, lon: 0, heading: 0, pitch: 10, altM: 1000 });
    const anchor = pick({ ...s, pitch: -30 }, 0, 640, 360, W, H, FOV);
    const n = grabPan(s, 0, anchor, 640, 100, W, H, FOV);     // pointer over the sky
    ok(n.lat === s.lat && n.lon === s.lon && n.heading === s.heading, 'a pointer over the sky pans nothing');
}

// ── 5. zoom ──
let zoomWorst = 0, zoomCtrl = 0, zoomN = 0, zoomLimb = 0;
for (const s0 of states) {
    const s = { ...s0, pitch: Math.min(s0.pitch, -10) };
    const g = 0, px = 200 + 880 * rnd(), py = 300 + 380 * rnd();
    const ray = pixelRay(s, px, py, W, H, FOV), hit = raySphere(pose(s, g).pos, ray, 1);
    if (!hit) continue;
    for (const f of [0.6, 1.5]) {
        const n = zoomToward(s, g, ray, f, { px, py, W, H, fovDeg: FOV });
        ok(n.altM >= GIMBAL_MIN_ALT_M - 1e-6 && n.altM <= GIMBAL_MAX_ALT_M + 1e-3, 'zoom stays inside the height limits');
        if (n.altM <= GIMBAL_MIN_ALT_M * 1.0001 || n.altM >= GIMBAL_MAX_ALT_M * 0.9999) continue;
        zoomN++;
        // A level camera at the new height may not be able to show ground at that pixel at all
        // (the point was at the limb): then the point is brought as near as the limb allows.
        if (!pick(n, g, px, py, W, H, FOV)) { zoomLimb++; continue; }
        const at = project(n, g, hit, W, H, FOV);
        if (at) zoomWorst = Math.max(zoomWorst, Math.hypot(at.x - px, at.y - py));
        const c = project(normalize({ ...s, altM: s.altM * f }), g, hit, W, H, FOV);
        if (c) zoomCtrl = Math.max(zoomCtrl, Math.hypot(c.x - px, c.y - py));
    }
}
ok(zoomWorst < 1e-3, `zoom: the ground under the pointer stays under it (worst ${zoomWorst.toExponential(2)} px)`);
ok(zoomN > 40 && zoomLimb < zoomN * 0.1, `zoom: limb cases are rare (${zoomLimb} of ${zoomN})`);
ok(zoomCtrl > 20, `control: scaling the height alone moves it (worst ${zoomCtrl.toFixed(0)} px)`);
{
    const s = normalize({ lat: 30, lon: 30, heading: 0, pitch: -40, altM: 400 });
    const ray = pixelRay(s, 640, 360, W, H, FOV);
    const n = zoomToward(s, 0, ray, 0.1, { px: 640, py: 360, W, H, fovDeg: FOV });
    ok(Math.abs(n.altM - GIMBAL_MIN_ALT_M) < 0.01, `zoom in stops ON the clearance (${n.altM.toFixed(3)} m)`);
    const up = zoomToward(s, 0, pixelRay({ ...s, pitch: 30 }, 640, 360, W, H, FOV), 2, {});
    ok(Math.abs(up.altM - 800) < 1e-6 && up.lat === s.lat, 'a ray into the sky scales the height');
}

// ── 6. orbit ──
for (const s0 of states) {
    const s = { ...s0, pitch: Math.min(s0.pitch, -15), altM: Math.min(s0.altM, 2e6) };
    const g = 0, pivot = pick(s, g, 640, 360, W, H, FOV);
    if (!pivot) continue;
    const d0 = len(sub(pose(s, g).pos, pivot));
    const dh = (rnd() - 0.5) * 120, dp = (rnd() - 0.5) * 60;
    const n = orbitAbout(s, g, pivot, dh, dp);
    ok(n.altM >= GIMBAL_MIN_ALT_M - 1e-6, 'orbit never comes under the clearance');
    ok(n.pitch <= Math.max(s.pitch, ORBIT_PITCH_MAX) + 1e-6, 'orbit never lifts the view past its limit');
    if (n.altM > GIMBAL_MIN_ALT_M * 1.001) {
        const d1 = len(sub(pose(n, g).pos, pivot));
        ok(Math.abs(d1 - d0) < 1e-9 * Math.max(1, d0 * 1e3), 'orbit keeps the distance to the pivot');
        const at = project(n, g, pivot, W, H, FOV);
        ok(at && Math.hypot(at.x - 640, at.y - 360) < 1 + 60 * (s.altM / 2e6), 'the pivot stays at the view centre');
    }
}
{
    const s = normalize({ lat: 45, lon: 7, heading: 20, pitch: -45, altM: 3000 });
    const pivot = pick(s, 0, 640, 360, W, H, FOV);
    const n = orbitAbout(s, 0, pivot, 90, 0);
    ok(hdgDiff(n.heading, 110) < 0.05 && Math.abs(n.pitch + 45) < 0.05, `a quarter turn turns the heading by 90° (${n.heading.toFixed(3)})`);
    const top = orbitAbout(s, 0, pivot, 0, -500);
    ok(top.pitch < -89.9 && Math.abs(len(sub(pose(top, 0).pos, pivot)) * R_EARTH_M - len(sub(pose(s, 0).pos, pivot)) * R_EARTH_M) < 1e-3, 'tilting down ends straight over the pivot');
    const low = orbitAbout(s, 0, pivot, 0, 80);
    ok(low.altM >= GIMBAL_MIN_ALT_M - 1e-6 && low.pitch <= ORBIT_PITCH_MAX + 1e-6 && low.pitch > -10, `tilting up slides to the limit (pitch ${low.pitch.toFixed(2)}, ${low.altM.toFixed(0)} m)`);
    // Control: the same rotation with no limit puts the eye under the ground.
    const c = pose(s, 0), right = nrm(cross(c.forward, c.up));
    const raw = pivot.map((v, i) => v + rotateAbout(sub(c.pos, pivot), right, 80 * D)[i]);
    ok(len(raw) < 1, 'control: the unclamped tilt goes underground');
}

// ── 7. dial ──
{
    const s = normalize({ lat: 45, lon: 7, heading: 20, pitch: -45, altM: 3000 });
    const pivot = pick(s, 0, 640, 360, W, H, FOV);
    const n = dial(s, 0, pivot, 0, 100);
    ok(Math.abs(n.pitch - 55) < 0.06, `the dial finishes in place (pitch ${n.pitch.toFixed(2)})`);
    const inPlace = dial({ ...s, pitch: 5 }, 0, null, 30, 10);
    ok(inPlace.lat === s.lat && inPlace.altM === s.altM && inPlace.pitch === 15, 'above the horizon the dial turns the head');
}

// ── 8. two fingers ──
{
    const s = normalize({ lat: -33, lon: 151, heading: 300, pitch: -60, altM: 20000 });
    const pivot = pick(s, 0, 500, 400, W, H, FOV);
    const z = gesture(s, 0, pivot, { scale: 2 });
    ok(z.altM < s.altM * 0.6, 'fingers apart zoom in');
    const d0 = len(sub(pose(s, 0).pos, pivot)), d1 = len(sub(pose(z, 0).pos, pivot));
    ok(Math.abs(d1 / d0 - 0.5) < 1e-6, 'a pinch of 2 halves the distance to the pivot');
    const t = gesture(s, 0, pivot, { twistDeg: 30 });
    ok(hdgDiff(t.heading, 330) < 0.05, `a twist turns the heading (${t.heading.toFixed(2)})`);
    ok(gesture(s, 0, null, { tiltDeg: 10 }).pitch === -50, 'with no ground under the fingers a tilt turns the head');
}

// ── 9. move ──
{
    const s = normalize({ lat: 0, lon: 0, heading: 90, pitch: 12, altM: 2000 });
    const n = moveStep(s, { forward: 1 }, 0.5);
    ok(Math.abs(n.lon * D * R_EARTH_M - 1000) < 0.01 && Math.abs(n.lat) < 1e-9 && n.pitch === 12, 'forward covers height × time along the heading');
    ok(Math.abs(moveStep(s, { forward: 1, boost: true }, 0.5).lon * D * R_EARTH_M - 3000) < 0.05, 'boost is ×3');
    ok(moveStep(s, { up: 1 }, 1).altM > 2000 * 3 && moveStep(s, { up: -1 }, 60).altM === GIMBAL_MIN_ALT_M, 'climb is exponential and stops at the clearance');
    const t = moveStep(s, { turn: 1, tilt: -1 }, 0.1);
    ok(Math.abs(t.heading - 95) < 1e-9 && Math.abs(t.pitch - 7) < 1e-9 && t.lon === s.lon, 'turn / tilt keys turn the head');
}

// ── 10. horizon ──
for (const h of [300, 2000, 11000, 400e3, 35786e3]) {
    const dip = horizonDipDeg(h);
    const s = normalize({ lat: 20, lon: 40, heading: 123, pitch: -dip + 1e-6, altM: Math.min(h, GIMBAL_MAX_ALT_M) });
    if (h > GIMBAL_MAX_ALT_M) continue;
    const c = pose(s, 0);
    ok(raySphere(c.pos, c.forward, 1) === null, `just above the dip is sky @${h} m`);
    const c2 = pose({ ...s, pitch: -dip - 1e-7 }, 0);
    const hit = raySphere(c2.pos, c2.forward, 1);
    ok(hit && Math.abs(len(sub(hit, c2.pos)) * R_EARTH_M / horizonDistanceM(h) - 1) < 0.02, `just below the dip meets the ground at the horizon distance @${h} m`);
}
ok(Math.abs(horizonDistanceM(300) - 61828) < 2 && Math.abs(horizonDipDeg(300) - 0.5560) < 1e-3, 'from 300 m the horizon is 61.8 km away, 0.556° down');
ok(compassName(0) === 'N' && compassName(359) === 'N' && compassName(90) === 'E' && compassName(202.5) === 'SSW', 'compass names');
ok(describeView({ pitch: -90, altM: 500 }) === 'straight down' && describeView({ pitch: -0.3, altM: 500 }) === 'on the horizon'
    && describeView({ pitch: 30, altM: 500 }) === 'looking up' && describeView({ pitch: -40, altM: 500 }) === 'looking down', 'view words');
ok(clampFov(5) === FOV_MIN && clampFov(200) === FOV_MAX && clampFov(NaN) === 40, 'lens limits');
ok(GIMBAL_MIN_ALT_M === MIN_ALT_M, 'one ground clearance for every ground camera');
{
    const s = normalize({ lat: 12, lon: 77, heading: 45, pitch: -30, altM: 5000 });
    const a = pose(s, 0), b = nrm([0.3, 0.5, -0.2]);
    const r = rotateRigid(s, nrm(a.pos), b);
    ok(len(sub(nrm(pose(r, 0).pos), b)) < 1e-9, 'a rigid turn carries the eye where asked');
}

// ── 11. the attitude ball ──
{
    const { ballPoint, ballDrag } = await import('../js/earth-gimbal.js');
    const { enuFrame } = await import('../js/earth-camera-modes.js');
    let worst = 0, mirrored = 0;
    for (let i = 0; i < 200; i++) {
        const h = (i * 37.3) % 360, p = -90 + ((i * 11.7) % 179), az = (i * 53.1) % 360, el = -90 + ((i * 7.9) % 180);
        const s = normalize({ lat: -60 + (i % 13) * 9, lon: -170 + i * 1.7, heading: h, pitch: p, altM: 4000 });
        const P = pose(s, 0), f = enuFrame(s.lat, s.lon);
        const a = az * Math.PI / 180, e = el * Math.PI / 180;
        const d = [0, 1, 2].map(k => Math.cos(e) * (Math.sin(a) * f.east[k] + Math.cos(a) * f.north[k]) + Math.sin(e) * f.up[k]);
        const b = ballPoint(az, el, s.heading, s.pitch);
        const dotv = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        worst = Math.max(worst, Math.abs(b.x - dotv(d, P.right)), Math.abs(b.y - dotv(d, P.up)), Math.abs(b.z - dotv(d, P.forward)));
        mirrored = Math.max(mirrored, Math.abs(-b.x - dotv(d, P.right)));
    }
    ok(worst < 1e-9, `the ball is pose()'s own right/up/forward (worst ${worst.toExponential(1)})`);
    ok(mirrored > 0.5, 'control: a mirrored ball disagrees with the camera');
    const c = ballPoint(123, -20, 123, -20);
    ok(Math.abs(c.x) < 1e-12 && Math.abs(c.y) < 1e-12 && Math.abs(c.z - 1) < 1e-12, 'the direction looked along is the centre of the ball');
    const hz = ballPoint(40, 0, 40, 25);
    ok(Math.abs(hz.y + Math.sin(25 * Math.PI / 180)) < 1e-12 && Math.abs(hz.x) < 1e-12, 'looking 25° up, the horizon ahead is sin 25° of a radius below the centre');
    ok(ballPoint(90, 0, 0, 0).x > 0.999, 'facing north, east is on the right');
    ok(ballPoint(0, 90, 77, 0).y > 0.999, 'the zenith is at the top of a level view');
    const g = ballDrag(50, 0, 50), v = ballDrag(0, 50, 50);
    ok(Math.abs(g.dHeading + 180 / Math.PI) < 1e-9 && g.dPitch === 0, 'dragging the ball right by a radius turns the view one radian left');
    ok(Math.abs(v.dPitch - 180 / Math.PI) < 1e-9, 'dragging the ball down by a radius tilts the view one radian up');
}

console.log(`earth-gimbal: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
