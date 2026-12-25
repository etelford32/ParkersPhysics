/**
 * js/flux-rope/camera-shots.js — where the heliosphere view's camera stands.
 * PURE (no DOM, no clock, no kernel): the view's camera basis and projection
 * (the ONE copy — view.js imports them), the framing that fits a set of
 * bodies into the frame, the named shots, and the easing between poses.
 *
 * A pose is { target:[x,y,z] AU, dist AU, yaw rad, pitch rad } in the view's
 * z-up world: the camera stands at target + dist·(cos p cos y, cos p sin y,
 * sin p) and looks at the target.
 *
 * Everything here is DISPLAY. Nothing in it changes a number the kernel
 * reports; the gate (tests/flux-rope-camera-shots.mjs) checks geometry only:
 * a fitted pose holds every body inside the frame and touches its edge, the
 * easing is frame-rate independent, and a fixed pose is the negative control.
 *
 * THE RULE (site-wide): the page may START a flight; it may HOLD the camera
 * only in a named follow shot the reader chose, and any drag / wheel / pinch
 * releases it at once (view.js). Nothing here knows about input.
 */

export const POSE_LIMITS = Object.freeze({ minDist: 0.14, maxDist: 4.5, maxPitch: 1.45 });

/** How much of the half-frame a fitted shot may use (the rest is breathing room). */
export const FIT_MARGIN = 0.86;

/** Flights: e-folding TIME (wall seconds), never a per-frame fraction. */
export const EASE_TAU_S = 0.38;

/** Ropes fade out by 2.6 AU; nothing past this radius pulls the frame wider. */
export const FRAME_REACH_AU = 1.7;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Camera basis for a pose (right-handed, z-up world). */
export function cameraBasis(pose, fovDeg) {
    const { yaw, pitch, dist, target } = pose;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const pos = [
        target[0] + dist * cp * Math.cos(yaw),
        target[1] + dist * cp * Math.sin(yaw),
        target[2] + dist * sp,
    ];
    let fwd = [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]];
    const fl = Math.hypot(...fwd);
    fwd = fwd.map((v) => v / fl);
    let right = [fwd[1], -fwd[0], 0];                       // fwd × ẑ
    const rl = Math.hypot(...right) || 1;
    right = right.map((v) => v / rl);
    const up = [
        right[1] * fwd[2] - right[2] * fwd[1],
        right[2] * fwd[0] - right[0] * fwd[2],
        right[0] * fwd[1] - right[1] * fwd[0],
    ];
    return { pos, right, up, fwd, tanHalfFov: Math.tan(fovDeg * Math.PI / 360) };
}

/**
 * World (AU) → normalised frame coordinates through a basis: x, y in [−1, 1]
 * across the frame (y up), `depth` along the view axis. null = behind.
 */
export function frameCoords(p, cam, aspect) {
    const v = [p[0] - cam.pos[0], p[1] - cam.pos[1], p[2] - cam.pos[2]];
    const z = dot(v, cam.fwd);
    if (z <= 0.01) return null;
    return { x: dot(v, cam.right) / (cam.tanHalfFov * aspect * z), y: dot(v, cam.up) / (cam.tanHalfFov * z), depth: z };
}

/** World (AU) → pixel in a w × h frame. null = behind. */
export function projectPoint(p, cam, w, h) {
    const f = frameCoords(p, cam, w / h);
    return f ? [0.5 * w * (1 + f.x), 0.5 * h * (1 - f.y)] : null;
}

/**
 * The closest pose at a given yaw/pitch that holds every body in the frame.
 * `bodies` are spheres { p:[x,y,z], r } in AU. The viewing direction is the
 * caller's; this chooses only where to look and how far back to stand.
 *
 * With the direction fixed the basis vectors do not depend on distance, so
 * for a target T the smallest distance that holds a sphere is closed form:
 *   |x| + r ≤ m·tan·aspect·(d + v·fwd)   ⇒   d ≥ (|x| + r)/(m·tan·aspect) − v·fwd
 * (and the same in y). The target is then moved to centre the bodies' box in
 * the frame and the distance re-solved; a few passes settle it.
 */
export function fitPose({ bodies, yaw, pitch, fovDeg, aspect, margin = FIT_MARGIN,
    minDist = POSE_LIMITS.minDist, maxDist = POSE_LIMITS.maxDist }) {
    const pts = (bodies ?? []).filter((b) => b && b.p.every(Number.isFinite));
    if (!pts.length) return null;
    const p = clamp(pitch, -POSE_LIMITS.maxPitch, POSE_LIMITS.maxPitch);
    const unit = cameraBasis({ yaw, pitch: p, dist: 1, target: [0, 0, 0] }, fovDeg);
    const { right, up, fwd, tanHalfFov: tH } = unit;
    const tA = tH * aspect;
    let target = [0, 0, 0];
    for (const b of pts) for (let k = 0; k < 3; k++) target[k] += b.p[k] / pts.length;
    const solve = (T) => {
        let d = minDist;
        for (const b of pts) {
            const v = [b.p[0] - T[0], b.p[1] - T[1], b.p[2] - T[2]];
            const r = b.r || 0, f = dot(v, fwd);
            d = Math.max(d, (Math.abs(dot(v, right)) + r) / (margin * tA) - f,
                (Math.abs(dot(v, up)) + r) / (margin * tH) - f, r - f + 0.02);
        }
        return d;
    };
    let dist = solve(target);
    for (let it = 0; it < 12; it++) {
        // The bodies' box in frame coordinates at this pose.
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const b of pts) {
            const v = [b.p[0] - target[0], b.p[1] - target[1], b.p[2] - target[2]];
            const z = dot(v, fwd) + dist, r = b.r || 0;
            const x = dot(v, right), y = dot(v, up);
            x0 = Math.min(x0, (x - r) / (tA * z)); x1 = Math.max(x1, (x + r) / (tA * z));
            y0 = Math.min(y0, (y - r) / (tH * z)); y1 = Math.max(y1, (y + r) / (tH * z));
        }
        const cx = 0.5 * (x0 + x1), cy = 0.5 * (y0 + y1);
        if (Math.abs(cx) < 1e-4 && Math.abs(cy) < 1e-4) break;
        for (let k = 0; k < 3; k++) target[k] += 0.9 * dist * (cx * tA * right[k] + cy * tH * up[k]);
        dist = solve(target);
    }
    return { target, dist: clamp(dist, minDist, maxDist), yaw, pitch: p };
}

/** Shortest signed turn from a to b (radians). */
export function turn(a, b) {
    let d = (b - a) % (2 * Math.PI);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return d;
}

/**
 * Move `cur` toward `goal` for `dtS` wall seconds: an exact exponential in
 * TIME (so 60 fps and 3 fps land on the same pose), distance in log, yaw the
 * short way round. Returns a NEW pose.
 */
export function easePose(cur, goal, dtS, tauS = EASE_TAU_S) {
    const k = 1 - Math.exp(-Math.max(0, dtS) / tauS);
    return {
        target: cur.target.map((v, i) => v + (goal.target[i] - v) * k),
        dist: Math.exp(Math.log(cur.dist) + (Math.log(goal.dist) - Math.log(cur.dist)) * k),
        yaw: cur.yaw + turn(cur.yaw, goal.yaw) * k,
        pitch: cur.pitch + (goal.pitch - cur.pitch) * k,
    };
}

/** Are two poses the same to within what a pixel can show? */
export function poseClose(a, b, tol = 2e-3) {
    return Math.hypot(a.target[0] - b.target[0], a.target[1] - b.target[1], a.target[2] - b.target[2]) < tol * Math.max(a.dist, b.dist)
        && Math.abs(Math.log(a.dist / b.dist)) < tol
        && Math.abs(turn(a.yaw, b.yaw)) < tol && Math.abs(a.pitch - b.pitch) < tol;
}

// ── The named shots ────────────────────────────────────────────────────────

/** Viewing directions (display choices; the fit decides the rest). */
export const SHOT_ANGLES = Object.freeze({
    train: Object.freeze({ yaw: -0.35, pitch: 0.95 }),
    top: Object.freeze({ yaw: -Math.PI / 2, pitch: POSE_LIMITS.maxPitch }),
});

export const SHOTS = Object.freeze([
    Object.freeze({ id: 'train', label: 'Whole train', follow: true, title: 'Keep the Sun, Earth and every rope in the frame as the clock runs' }),
    Object.freeze({ id: 'nose', label: 'Ride the lead rope', follow: true, title: 'Stay ahead of the leading rope’s nose and look back along it' }),
    Object.freeze({ id: 'earth', label: 'At Earth', follow: false, title: 'Stand behind Earth and look back toward the Sun' }),
    Object.freeze({ id: 'top', label: 'From above', follow: true, title: 'Look straight down on the ecliptic plane' }),
    Object.freeze({ id: 'sun', label: 'Sun close-up', follow: false, title: 'Move the camera to the Sun' }),
]);

/**
 * The bodies a train shot must hold: the Sun (its DRAWN radius), Earth, and
 * each launched rope as spheres along its axis. `ropes` carry
 * { axis:[[x,y,z] AU …], sigmaAu } — axis points are the kernel's own
 * (kernel.axisAt); points beyond FRAME_REACH_AU are pulled in to it, because
 * a rope that has left the picture must not keep widening the frame.
 */
export function trainBodies({ ropes = [], sunRadiusAu = 0.04, earth = [1, 0, 0] } = {}) {
    const out = [{ p: [0, 0, 0], r: sunRadiusAu }, { p: earth, r: 0.03 }];
    for (const rope of ropes) {
        for (const a of rope.axis ?? []) {
            const d = Math.hypot(...a);
            if (!(d > 0)) continue;
            const s = d > FRAME_REACH_AU ? FRAME_REACH_AU / d : 1;
            // 1.15 σ: the shock shell stands a little ahead of the tube.
            out.push({ p: a.map((v) => v * s), r: Math.min(1.15 * (rope.sigmaAu || 0), 0.9) * s });
        }
    }
    return out;
}

/**
 * The pose of a named shot at this instant, or null when it has nothing to
 * show (no rope launched yet for 'nose').
 *   scene = { ropes:[{ axis, sigmaAu, apex:[x,y,z], dir:[x,y,z], launched }],
 *             sunRadiusAu, aspect, fovDeg }
 */
export function shotPose(id, scene) {
    const { aspect, fovDeg, sunRadiusAu = 0.04 } = scene;
    const launched = (scene.ropes ?? []).filter((r) => r.launched);
    if (id === 'sun') return { target: [0, 0, 0], dist: 0.34, yaw: -0.12, pitch: 0.22 };
    if (id === 'earth') return { target: [0.86, 0, 0], dist: 0.62, yaw: 0.42, pitch: 0.30 };
    if (id === 'train' || id === 'top') {
        return fitPose({ bodies: trainBodies({ ropes: launched, sunRadiusAu }), ...SHOT_ANGLES[id], fovDeg, aspect });
    }
    if (id === 'nose') {
        // The leading rope still inside the picture.
        let lead = null;
        for (const r of launched) {
            const d = Math.hypot(...r.apex);
            if (d <= FRAME_REACH_AU && (!lead || d > Math.hypot(...lead.apex))) lead = r;
        }
        if (!lead) return null;
        const az = Math.atan2(lead.dir[1], lead.dir[0]);
        const s = Math.max(lead.sigmaAu || 0, 0.02);
        // Ahead of the nose and 50° off its axis, a little above the plane,
        // far enough back to hold the tube's width and its sheath.
        return { target: lead.apex.map((v, k) => v - 0.6 * s * lead.dir[k]),
            dist: clamp(8 * s, 0.3, 3.2), yaw: az + 0.95, pitch: 0.42 };
    }
    return null;
}
