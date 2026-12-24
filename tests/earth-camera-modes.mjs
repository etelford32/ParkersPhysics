/**
 * tests/earth-camera-modes.mjs — EarthView's Map and Fly cameras (js/earth-camera-modes.js).
 *
 * Each claim with a control that must fail:
 *   1. the local frame is orthonormal and right-handed (east × north = up).
 *   2. MAP looks straight down with the heading as screen-up (north at heading 0).
 *   3. FLY sits on the local horizon: camera up = local vertical, forward at the pitch.
 *   4. a great-circle move covers exactly its distance and TRANSPORTS the heading
 *      (control: holding the starting bearing ends off the great circle).
 *   5. a MAP drag moves the ground under the pointer WITH the pointer.
 *   6. MAP zoom keeps the ground under the pointer under it (control: zoom about the centre).
 *   7. zoom-through crosses only on a second push; one push / one fling only arms it.
 */
import {
    enuFrame, headingVector, makeState, mapPose, flyPose, moveGreatCircle, offsetState,
    mapPan, mapZoomAt, flyStep, flyLook, zoomThrough, stateFromPosition, metresPerPixel,
    R_EARTH_M, MIN_ALT_M, MAP_MAX_ALT_M, PITCH_MIN, ZOOM_THROUGH_MS, PUSH_GAP_MS,
} from '../js/earth-camera-modes.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('FAIL', m); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b) => a.map((v, i) => v + b[i]);
const mul = (a, k) => a.map(v => v * k);
const len = (a) => Math.hypot(...a);
const nrm = (a) => mul(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const D = Math.PI / 180;
const havM = (a1, o1, a2, o2) => {
    const h = Math.sin((a2 - a1) * D / 2) ** 2 + Math.cos(a1 * D) * Math.cos(a2 * D) * Math.sin((o2 - o1) * D / 2) ** 2;
    return 2 * R_EARTH_M * Math.asin(Math.sqrt(h));
};
const latLonOf = (p) => [Math.asin(p[1] / len(p)) / D, Math.atan2(-p[2], p[0]) / D];

// Where pixel (px, py) of a W×H view from `pose` meets the unit sphere (three's camera convention).
function pick(pose, px, py, W, H, fov) {
    const f = nrm(sub(pose.look, pose.pos));
    const r = nrm(cross(f, pose.up)), u = cross(r, f);
    const t = Math.tan(fov * D / 2);
    const nx = (px / W) * 2 - 1, ny = 1 - (py / H) * 2;
    const d = nrm(add(f, add(mul(r, nx * t * W / H), mul(u, ny * t))));
    const b = dot(pose.pos, d), c = dot(pose.pos, pose.pos) - 1;
    const disc = b * b - c;
    if (disc < 0) return null;
    return add(pose.pos, mul(d, -b - Math.sqrt(disc)));
}

// ── 1. frame ──
for (const [la, lo] of [[0, 0], [45, -100], [-70, 170], [89, 33]]) {
    const f = enuFrame(la, lo);
    ok(Math.abs(len(f.up) - 1) < 1e-12 && Math.abs(len(f.east) - 1) < 1e-12 && Math.abs(len(f.north) - 1) < 1e-12, `unit @${la},${lo}`);
    ok(Math.abs(dot(f.up, f.east)) < 1e-12 && Math.abs(dot(f.up, f.north)) < 1e-12 && Math.abs(dot(f.east, f.north)) < 1e-12, `orthogonal @${la},${lo}`);
    ok(len(sub(cross(f.east, f.north), f.up)) < 1e-12, `right-handed @${la},${lo}`);
    const [a, o] = latLonOf(f.up);
    ok(Math.abs(a - la) < 1e-9 && Math.abs(o - lo) < 1e-9, `up is the place @${la},${lo}`);
}
// 90° E is −Z (the canonical frame), north at the equator is +Y.
ok(len(sub(enuFrame(0, 90).up, [0, 0, -1])) < 1e-12, '90E = -Z');
ok(len(sub(enuFrame(0, 0).north, [0, 1, 0])) < 1e-12, 'north at the equator = +Y');

// ── 2. MAP pose ──
{
    const s = makeState(36, -97, 20000, { heading: 0 });
    const p = mapPose(s, 400);
    const f = enuFrame(36, -97);
    ok(Math.abs(dot(nrm(sub(p.look, p.pos)), f.up) + 1) < 1e-12, 'map looks straight down');
    ok(len(sub(p.up, f.north)) < 1e-12, 'map screen-up = north at heading 0');
    ok(Math.abs((len(p.pos) - 1) * R_EARTH_M - 20400) < 1e-3, 'map eye = ground + alt');
    // The pixel above the centre lies NORTH of the centre; the pixel right of it lies EAST.
    const W = 1200, H = 800, fov = 50;
    const pAbove = pick(p, W / 2, H / 2 - 100, W, H, fov), pRight = pick(p, W / 2 + 100, H / 2, W, H, fov);
    const [aA] = latLonOf(pAbove), [, oR] = latLonOf(pRight);
    ok(aA > 36, 'screen-up is north on the map');
    ok(oR > -97, 'screen-right is east on the map');
    const pr = mapPose({ ...s, heading: 90 });
    ok(len(sub(pr.up, f.east)) < 1e-12, 'heading 90: screen-up = east');
}

// ── 3. FLY pose ──
{
    const s = makeState(46, 8, 3000, { heading: 120, pitch: -20 });
    const p = flyPose(s, 1500);
    const f = enuFrame(46, 8);
    ok(len(sub(p.up, f.up)) < 1e-12, 'fly camera up = local vertical');
    ok(Math.abs(len(p.forward) - 1) < 1e-12, 'fly forward is unit');
    ok(Math.abs(Math.asin(dot(p.forward, f.up)) / D + 20) < 1e-9, 'fly forward at the pitch');
    const hz = nrm(sub(p.forward, mul(f.up, dot(p.forward, f.up))));
    ok(len(sub(hz, headingVector(46, 8, 120))) < 1e-9, 'fly forward along the heading');
    ok(makeState(0, 0, 1000, { pitch: -120 }).pitch === PITCH_MIN, 'pitch clamped');
}

// ── 4. great circle ──
{
    const m = moveGreatCircle(60, 10, 90, 2000e3);
    ok(Math.abs(havM(60, 10, m.lat, m.lon) - 2000e3) < 1e-3, 'move covers its distance');
    ok(m.lat < 60 && m.bearing > 90, 'heading east at 60N turns south (transported)');
    // The transported bearing points along the SAME great circle: one more small step continues it.
    const a = moveGreatCircle(60, 10, 90, 4000e3), b = moveGreatCircle(m.lat, m.lon, m.bearing, 2000e3);
    ok(havM(a.lat, a.lon, b.lat, b.lon) < 1, 'two half moves = one move (transport)');
    const naive = moveGreatCircle(m.lat, m.lon, 90, 2000e3);
    ok(havM(a.lat, a.lon, naive.lat, naive.lon) > 100e3, 'CONTROL: holding the bearing leaves the circle');
    // offsetState turns the heading with the move.
    const s = makeState(60, 10, 5000, { heading: 90 });
    const o = offsetState(s, 2000e3, 0);
    ok(Math.abs(o.heading - m.bearing) < 1e-9, 'offset transports the heading');
    const back = offsetState(o, -2000e3, 0);
    ok(havM(back.lat, back.lon, 60, 10) < 1e-3 && Math.abs(back.heading - 90) < 1e-6, 'move and back returns');
    ok(Math.abs(moveGreatCircle(0, 179.5, 90, 111e3).lon + 179.5) < 0.01, 'wraps the date line');
}

// ── 5. MAP drag ──
{
    const W = 1200, H = 800, fov = 50;
    for (const heading of [0, 37, 200]) {
        const s = makeState(40, -105, 8000, { heading });
        const g0 = pick(mapPose(s), 700, 300, W, H, fov);
        const t = mapPan(s, 60, -40, fov, H);
        const g1 = pick(mapPose(t), 760, 260, W, H, fov);
        ok(len(sub(g0, g1)) * R_EARTH_M < 2, `drag keeps the ground under the pointer (hdg ${heading}): ${(len(sub(g0, g1)) * R_EARTH_M).toFixed(3)} m`);
        const wrong = pick(mapPose(t), 640, 340, W, H, fov);
        ok(len(sub(g0, wrong)) * R_EARTH_M > 500, 'CONTROL: the ground moved (a reversed drag misses)');
    }
    ok(Math.abs(metresPerPixel(1000, 90, 1000) - 2) < 1e-12, 'metres per pixel');
}

// ── 6. MAP zoom to the pointer ──
{
    const W = 1200, H = 800, fov = 50, cx = 980, cy = 150;
    for (const alt of [3000, 40000, 300000]) {
        const s = makeState(-33, 151, alt, { heading: 25 });
        const g0 = pick(mapPose(s), cx, cy, W, H, fov);
        const z = mapZoomAt(s, 0.7, cx, cy, W, H, fov);
        const g1 = pick(mapPose(z), cx, cy, W, H, fov);
        const centre = { ...s, altM: s.altM * 0.7 };
        const gc = pick(mapPose(centre), cx, cy, W, H, fov);
        const err = len(sub(g0, g1)) * R_EARTH_M, ctl = len(sub(g0, gc)) * R_EARTH_M;
        ok(err < ctl * 0.02, `zoom keeps the pointer's ground @${alt} m: ${err.toFixed(2)} m vs centre-zoom ${ctl.toFixed(0)} m`);
        ok(Math.abs(z.altM - alt * 0.7) < 1e-6, 'zoom scales the altitude');
    }
    const lo = mapZoomAt(makeState(0, 0, 350), 0.5, 600, 400, W, H, fov);
    ok(lo.altM === MIN_ALT_M, 'zoom clamps at the floor');
    const hi = mapZoomAt(makeState(0, 0, 1.4e6), 2, 600, 400, W, H, fov);
    ok(hi.altM === MAP_MAX_ALT_M, 'zoom clamps at the ceiling');
    // At a clamp the centre does not slide (factor actually applied is 1).
    const at = mapZoomAt(makeState(10, 10, MIN_ALT_M), 0.5, 1100, 100, W, H, fov);
    ok(Math.abs(at.lat - 10) < 1e-12 && Math.abs(at.lon - 10) < 1e-12, 'a clamped zoom does not pan');
}

// ── 7. fly + zoom-through ──
{
    const s = makeState(0, 0, 1000, { heading: 90, pitch: 0 });
    const n = flyStep(s, { forward: 1 }, 1);
    ok(Math.abs(havM(0, 0, n.lat, n.lon) - 1000) < 1e-3, 'fly speed = the altitude per second');
    ok(n.lon > 0, 'W flies along the heading');
    const up = flyStep(s, { up: 1 }, 1);
    ok(up.altM > 1000 && Math.abs(up.lat) < 1e-12, 'climb changes only the altitude');
    const look = flyLook(s, -100, 50, 50, 1000);
    ok(look.heading === 95 && look.pitch === 2.5, 'look grabs the world: a left drag turns right, a down drag looks up');
    let st = null, r;
    r = zoomThrough(st, 1000, true); ok(!r.cross, 'first push arms'); st = r.st;
    r = zoomThrough(st, 1016, true); ok(!r.cross, 'same push (fling) does not cross'); st = r.st;
    for (let t = 1032; t < 1600; t += 16) { r = zoomThrough(st, t, true); st = r.st; ok(!r.cross, `a long fling never crosses (${t})`); }
    r = zoomThrough(st, 1600 + PUSH_GAP_MS + 50, true); ok(r.cross, 'a second push crosses');
    st = zoomThrough(null, 0, true).st;
    ok(!zoomThrough(st, ZOOM_THROUGH_MS + 200, true).cross, 'a push too late only re-arms');
    ok(zoomThrough(st, 300, false).st === null, 'leaving the limit disarms');
    const sp = stateFromPosition([0, 0, -(1 + 26000 / R_EARTH_M)], 1000);
    ok(Math.abs(sp.lon - 90) < 1e-9 && Math.abs(sp.altM - 25000) < 1e-3, 'state from an orbit position');
}

console.log(`earth-camera-modes: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
