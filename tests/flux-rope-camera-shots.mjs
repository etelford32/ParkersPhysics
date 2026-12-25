// tests/flux-rope-camera-shots.mjs — where the Solar Flux Rope Simulator's
// camera stands (js/flux-rope/camera-shots.js, PURE). Geometry only:
// a fitted shot holds every body in the frame and touches its edge, the
// easing is frame-rate independent, and a fixed pose is the control.
//
//   node tests/flux-rope-camera-shots.mjs

import { readFileSync } from 'node:fs';
import {
    cameraBasis, frameCoords, projectPoint, fitPose, easePose, poseClose, turn, trainBodies, shotPose,
    SHOTS, SHOT_ANGLES, FIT_MARGIN, POSE_LIMITS, FRAME_REACH_AU, EASE_TAU_S,
} from '../js/flux-rope/camera-shots.js';
import { loadFluxRopeKernel } from '../js/flux-rope-kernel.js';
import { donkiToTrainPreset } from '../js/flux-rope-live.js';

let failures = 0, n = 0;
function check(label, ok, detail = '') {
    n++;
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const FOV = 42, AU_KM = 149597870.7;

/** Largest |x|, |y| any body reaches in the frame (sphere edges included). */
function extent(bodies, pose, aspect) {
    const cam = cameraBasis(pose, FOV);
    let mx = 0, my = 0, behind = 0;
    for (const b of bodies) {
        const f = frameCoords(b.p, cam, aspect);
        if (!f) { behind++; continue; }
        const rx = (b.r || 0) / (cam.tanHalfFov * aspect * f.depth), ry = (b.r || 0) / (cam.tanHalfFov * f.depth);
        mx = Math.max(mx, Math.abs(f.x) + rx); my = Math.max(my, Math.abs(f.y) + ry);
    }
    return { mx, my, behind };
}

console.log('1 · the camera basis and projection');
{
    const pose = { target: [0.5, 0, 0.02], dist: 2.1, yaw: -0.35, pitch: 0.95 };
    const cam = cameraBasis(pose, FOV);
    const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    check('right, up, forward are orthonormal', Math.abs(d(cam.right, cam.up)) < 1e-12 && Math.abs(d(cam.right, cam.fwd)) < 1e-12
        && Math.abs(d(cam.up, cam.fwd)) < 1e-12 && Math.abs(Math.hypot(...cam.up) - 1) < 1e-12);
    check('the camera stands `dist` from its target', Math.abs(Math.hypot(...cam.pos.map((v, k) => v - pose.target[k])) - 2.1) < 1e-12);
    const c = projectPoint(pose.target, cam, 1700, 840);
    check('the target projects to the frame centre', Math.abs(c[0] - 850) < 1e-9 && Math.abs(c[1] - 420) < 1e-9);
    check('ecliptic north is up on screen', projectPoint([0.5, 0, 0.3], cam, 1700, 840)[1] < 420);
    check('a point behind the camera does not project', projectPoint(cam.pos.map((v, k) => v - cam.fwd[k]), cam, 1700, 840) === null);
}

console.log('2 · fitting bodies into the frame');
let seed = 7;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
{
    let worstIn = 0, worstSlack = 0, centred = 0, cases = 0;
    for (let k = 0; k < 300; k++) {
        const aspect = 0.45 + 2.2 * rnd();
        const yaw = (rnd() - 0.5) * 6.28, pitch = (rnd() - 0.5) * 2.8;
        const bodies = Array.from({ length: 2 + Math.floor(rnd() * 12) }, () => ({
            p: [(rnd() - 0.3) * 1.8, (rnd() - 0.5) * 1.6, (rnd() - 0.5) * 0.6], r: rnd() * 0.25 }));
        const pose = fitPose({ bodies, yaw, pitch, fovDeg: FOV, aspect, maxDist: 50 });
        const e = extent(bodies, pose, aspect);
        if (e.behind) { worstIn = 9; break; }
        worstIn = Math.max(worstIn, e.mx, e.my);
        // Tight: the binding axis reaches the margin (unless minDist binds).
        if (pose.dist > POSE_LIMITS.minDist + 1e-9) worstSlack = Math.max(worstSlack, FIT_MARGIN - Math.max(e.mx, e.my));
        // Centred on the binding axis: both edges of the box are used.
        cases++;
        const cam = cameraBasis(pose, FOV);
        let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
        for (const b of bodies) { const f = frameCoords(b.p, cam, aspect);
            const rx = b.r / (cam.tanHalfFov * aspect * f.depth), ry = b.r / (cam.tanHalfFov * f.depth);
            x0 = Math.min(x0, f.x - rx); x1 = Math.max(x1, f.x + rx); y0 = Math.min(y0, f.y - ry); y1 = Math.max(y1, f.y + ry); }
        if (Math.abs(x0 + x1) < 0.03 && Math.abs(y0 + y1) < 0.03) centred++;
    }
    check('300 random scenes: every body is inside the margin', worstIn <= FIT_MARGIN + 1e-6, `worst ${worstIn.toFixed(4)} of ${FIT_MARGIN}`);
    check('…and the fit is tight (the binding edge is reached)', worstSlack < 0.02, `worst slack ${worstSlack.toFixed(4)}`);
    check('…and the bodies\' box is centred in the frame', centred / cases > 0.97, `${centred}/${cases}`);
    check('no bodies ⇒ no pose', fitPose({ bodies: [], yaw: 0, pitch: 0.5, fovDeg: FOV, aspect: 2 }) === null);
    const far = fitPose({ bodies: [{ p: [0, 0, 0], r: 0 }, { p: [40, 0, 0], r: 0 }], yaw: 0, pitch: 1.2, fovDeg: FOV, aspect: 2 });
    check('the distance is capped (a far body cannot push the camera out for ever)', far.dist === POSE_LIMITS.maxDist);
}

console.log('3 · the train shot on the kernel\'s own axis');
const wasm = readFileSync(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url));
const kernel = await loadFluxRopeKernel(wasm);
const now = Date.parse('2026-12-25T06:00:00Z');
const cmes = [
    { id: 'A', timeIso: new Date(now - 30 * 3600e3).toISOString(), speedKms: 780, latDeg: -6, lonDeg: 8, halfAngleDeg: 34, earthDirected: true },
    { id: 'B', timeIso: new Date(now - 14 * 3600e3).toISOString(), speedKms: 1250, latDeg: 4, lonDeg: -12, halfAngleDeg: 40, earthDirected: true },
];
const preset = donkiToTrainPreset(cmes, { ambientWKms: 420, axisFromWidth: true });
kernel.setRopes(preset.ropes);
kernel.setInteraction({ enabled: true });
const PSI = [0.25, 0.5, 0.75, 0.9, 1].map((f) => f * Math.PI);
function scene(tS, aspect = 850 / 528) {
    const ropes = preset.ropes.map((r, i) => {
        if (!(tS > (r.launchOffsetS || 0))) return { launched: false };
        const axis = PSI.map((psi) => kernel.axisAt(i, tS, psi)?.p.map((v) => v / AU_KM)).filter(Boolean);
        const apex = axis.at(-1); const d = Math.hypot(...apex);
        return { launched: true, axis, apex, dir: apex.map((v) => v / d), sigmaAu: kernel.sigmaApexKmAt(i, tS) / AU_KM };
    });
    return { ropes, sunRadiusAu: 0.04, aspect, fovDeg: FOV };
}
{
    const OLD = { target: [0.5, 0, 0.02], dist: 2.1, yaw: -0.35, pitch: 0.95 };   // the fixed pose until 2026-12-25
    let held = true, lost = 0, tightest = 9, widest = 0;
    for (const h of [6, 18, 30, 50, 70, 90, 110]) {
        const sc = scene(h * 3600);
        const bodies = trainBodies({ ropes: sc.ropes.filter((r) => r.launched), sunRadiusAu: 0.04 });
        const pose = shotPose('train', sc);
        const e = extent(bodies, pose, sc.aspect);
        if (e.behind || Math.max(e.mx, e.my) > FIT_MARGIN + 1e-6) held = false;
        tightest = Math.min(tightest, pose.dist); widest = Math.max(widest, pose.dist);
        const o = extent(bodies, OLD, sc.aspect);
        if (o.behind || Math.max(o.mx, o.my) > 1) lost++;
    }
    check('+6 h … +110 h: the Sun, Earth and every rope stay in the frame', held, `camera ${tightest.toFixed(2)}–${widest.toFixed(2)} AU back`);
    check('control: the old fixed pose loses part of the train at some hours', lost >= 2, `${lost} of 7 hours`);
    const early = shotPose('train', scene(6 * 3600));
    check('early on the frame is tighter than the old fixed 2.1 AU', early.dist < 2.0, `${early.dist.toFixed(2)} AU`);
    const late = trainBodies({ ropes: scene(110 * 3600).ropes });
    check('a rope past the picture is pulled in to the reach, never beyond', late.every((b) => Math.hypot(...b.p) <= FRAME_REACH_AU + 1e-9));
    const top = shotPose('top', scene(50 * 3600));
    check('from above looks down the pole and still holds the train', top.pitch === POSE_LIMITS.maxPitch
        && Math.max(...Object.values(extent(trainBodies({ ropes: scene(50 * 3600).ropes }), top, 850 / 528)).slice(0, 2)) <= FIT_MARGIN + 1e-6);
    // Phone: portrait frame.
    const ph = scene(50 * 3600, 366 / 420);
    const pp = shotPose('train', ph);
    const pe = extent(trainBodies({ ropes: ph.ropes, sunRadiusAu: 0.04 }), pp, ph.aspect);
    check('a portrait (phone) frame holds it too', Math.max(pe.mx, pe.my) <= FIT_MARGIN + 1e-6 && !pe.behind, `${pp.dist.toFixed(2)} AU back`);
}

console.log('4 · riding the lead rope');
{
    const sc = scene(30 * 3600);
    const pose = shotPose('nose', sc);
    const lead = sc.ropes.reduce((a, b) => (Math.hypot(...b.apex) > Math.hypot(...a.apex) ? b : a));
    const cam = cameraBasis(pose, FOV);
    const f = frameCoords(lead.apex, cam, sc.aspect);
    check('the lead rope\'s nose is in the middle of the frame', f && Math.abs(f.x) < 0.25 && Math.abs(f.y) < 0.25, `${f.x.toFixed(2)}, ${f.y.toFixed(2)}`);
    const ahead = cam.pos.reduce((a, v, k) => a + (v - lead.apex[k]) * lead.dir[k], 0);
    check('the camera stands AHEAD of the nose (looking back along the rope)', ahead > 0, `${ahead.toFixed(3)} AU ahead`);
    const tubePx = lead.sigmaAu / (cam.tanHalfFov * f.depth);
    check('the tube fills a readable part of the frame', tubePx > 0.12 && tubePx < 0.6, `radius ${(tubePx * 100).toFixed(0)} % of the half-height`);
    check('nothing launched ⇒ no nose shot', shotPose('nose', scene(-1)) === null);
    const gone = scene(30 * 3600); gone.ropes.forEach((r) => { r.apex = r.apex.map((v) => v * 9); });
    check('every rope past the picture ⇒ no nose shot', shotPose('nose', gone) === null);
}

console.log('5 · easing');
{
    const a = { target: [0.5, 0, 0], dist: 2.1, yaw: 3.0, pitch: 0.95 };
    const b = { target: [0, 0, 0], dist: 0.34, yaw: -3.0, pitch: 0.22 };
    const run = (fps) => { let c = a; for (let i = 0; i < fps; i++) c = easePose(c, b, 1 / fps); return c; };
    const fast = run(60), slow = run(3);
    check('one second at 60 fps and at 3 fps land on the same pose', poseClose(fast, slow, 1e-9));
    check('…e⁻¹ᐟᵗᵃᵘ of the way from the goal', Math.abs(Math.log(fast.dist / b.dist) / Math.log(a.dist / b.dist) - Math.exp(-1 / EASE_TAU_S)) < 1e-9);
    // Control: a per-frame fraction depends on the frame rate.
    const lerp = (fps) => { let d = a.dist; for (let i = 0; i < fps; i++) d += (b.dist - d) * 0.1; return d; };
    check('control: a per-frame fraction does not', Math.abs(lerp(60) - lerp(3)) > 0.5);
    check('yaw turns the short way (3.0 → −3.0 is 0.28 rad, not 6)', Math.abs(turn(3.0, -3.0) - (2 * Math.PI - 6)) < 1e-12
        && Math.abs(fast.yaw - a.yaw) < 0.3);
    let c = a; for (let i = 0; i < 400; i++) c = easePose(c, b, 1 / 60);
    check('a flight arrives', poseClose(c, b));
    check('zero time moves nothing', poseClose(easePose(a, b, 0), a, 1e-12));
}

console.log('6 · the shot list');
{
    check('five shots, unique ids, each with a label and a tooltip', SHOTS.length === 5 && new Set(SHOTS.map((s) => s.id)).size === 5
        && SHOTS.every((s) => s.label && s.title));
    const sc = scene(40 * 3600);
    check('every shot gives a pose inside the camera\'s limits', SHOTS.every((s) => {
        const p = shotPose(s.id, sc);
        return p && p.dist >= POSE_LIMITS.minDist && p.dist <= POSE_LIMITS.maxDist && Math.abs(p.pitch) <= POSE_LIMITS.maxPitch;
    }));
    const e = shotPose('earth', sc), cam = cameraBasis(e, FOV);
    const fe = frameCoords([1, 0, 0], cam, sc.aspect), fs = frameCoords([0, 0, 0], cam, sc.aspect);
    check('at Earth: Earth and the Sun are both in the frame, Earth nearer', fe && fs && Math.abs(fe.x) < 0.9 && Math.abs(fe.y) < 0.9
        && Math.abs(fs.x) < 0.9 && Math.abs(fs.y) < 0.9 && fe.depth < fs.depth);
    const src = readFileSync(new URL('../js/flux-rope/view.js', import.meta.url), 'utf8');
    check('view.js uses this module\'s camera (no second copy of the basis)', /cameraBasis\(this\.cam, this\.fovDeg\)/.test(src)
        && !/fwd\[1\] \* 1 - fwd\[2\] \* 0/.test(src));
    check('a hand on the canvas releases the camera', /pointerdown[\s\S]{0,400}_releaseCamera\('drag'\)/.test(src) && /_releaseCamera\('wheel'\)/.test(src));
    check('the train angles are the page\'s long-standing view', SHOT_ANGLES.train.yaw === -0.35 && SHOT_ANGLES.train.pitch === 0.95);
}

console.log(failures ? `\nflux-rope-camera-shots: ${failures} of ${n} FAILED` : `\nflux-rope-camera-shots: all ${n} checks passed`);
process.exit(failures ? 1 : 0);
