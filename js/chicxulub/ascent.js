/**
 * chicxulub/ascent.js — RISE TO ORBIT: one unbroken climb from a person on the ground (witness.js) to the whole planet,
 * with the clock held. PURE (no DOM, no three.js, no fetch, no ambient time). Node-gated by tests/chicxulub-ascent.mjs.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════
 * Two pictures existed: a landscape in metres seen from 1.7 m (stage-ground.js) and a planet in kilometres
 * (stage.js). Both are true to their scale and neither can stand in for the other. This says where the camera is in BOTH
 * at every height, so that one can turn into the other with nothing jumping:
 *
 *  1. THE HEIGHT is one number from 1.7 m to where the whole planet fits, on a log scale: every second multiplies the height
 *     by the same amount (`heightM`, `uOf`). A straight line between the two ends would leave the ground in one frame.
 *  2. THE POSE (`climbPose`) is straight up from the place, looking toward the crater, tilted down so that the horizon
 *     stays in the picture until the whole planet is in it; from a few hundred km up the camera also drifts over the ground
 *     toward the crater, to end halfway between the two (or as near that as leaves the place well in sight). It moves in one plane, the one through the place, the crater and
 *     the Earth's centre, so it never rolls.
 *  3. THE HAND-OVER (`shares`): below CLIMB.groundM[0] only the landscape is drawn, above CLIMB.groundM[1] only the planet. In
 *     between both are, from the same eye with the same lens, horizon and Sun, one laid over the other.
 *  4. THE SAME SUN (`sunInStage`): the hour is the reader's choice; the planet is lit by the Sun that place has at that hour.
 *  5. THE ROCK OVERHEAD (`rockField`, `rockShadow`): witness.js follows the thrown-out rock on its ellipses and finds that it
 *     hides the Sun. The same grid of rock is what the climb goes up through, and what throws the shadow on the planet below.
 *     It is this page's own calculation (witness.js, 1), drawn at the thickness calculated and no other.
 *  6. WHAT IS AT EACH HEIGHT (`milestones`): where the crater comes over the horizon is geometry; how much air is below is
 *     the exponential atmosphere the rest of the page uses; where half of the rock is below you is the cloud's.
 *  7. THE HAZE OF THE YEARS AFTER (`HAZE`, `hazeAt`): from day two the way up leads through what hides the Sun, out into full light. The published
 *     runs this page is told by give only what reaches the ground. How high the SOOT stood is read in Bardeen et al. 2017 (the same team's
 *     paper on their soot runs): put in near the tropopause, about 15 km up, heated by the Sun and lifted to as much as 90 km; the air at 45–60 km
 *     more than 200 °C warmer; three years on the warmest air is below 1 hPa (48 km), and it goes on sinking. Where the
 *     SULFUR and the DUST began is read in Toon et al. 2016, the same team's paper on what to put into such runs: most of the sulfur and all of the
 *     dust come back with the hot debris near 70 km (`start`), and may soon have sunk below 50 km, because the air above holds less mass than
 *     the debris had; the rest is mixed above the tropopause. So the tops start at 50. How fast they came down after that is ASSUMED. The light at a height inside the layer is a straight line in its logarithm between the ground's and the Sun's.
 *
 * DISPLAY, not physics (`CLIMB`, `verified: false`): how long the climb takes, the lens, the tilt, where the hand-over is. And
 * there is nothing between a landscape of a few km and a map with one height every 111 km: what is drawn there is invented
 * (stage-ground.js, stage-climb.js) and the page says so.
 */
import { R_EARTH } from './impact-model.js';
import { AIR } from './atmosphere.js';
import { GLOW } from './glow.js';
import * as W from './witness.js';
import { DAY } from './light.js';
import { EARTH_SKY, sunTransmittance, skyIrradiance } from '../earth-sky.js';

const R_KM = R_EARTH / 1000, RAD = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
/** The same, even in the logarithm of x. */
const smoothLn = (a, b, x) => smooth(Math.log(a), Math.log(b), Math.log(Math.max(1e-9, x)));
const mix = (a, b, f) => a + (b - a) * f;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export const CLIMB = Object.freeze({
    verified: false,
    eyeM: 1.7,
    upS: 27, downS: 17, minS: 1.2, ramp: 0.16,   // how long the whole way takes; the share of it spent gathering speed, and slowing
    groundM: Object.freeze([70, 700]),           // the landscape gives way to the planet between these heights
    turnM: Object.freeze([2.2, 160]),            // the reader's own direction gives way to the climb's
    horizonAt: 0.26,                             // where the horizon stands: this share of the way from the middle of the picture to its top
    driftKm: 260,                                // from here up the camera drifts toward the crater, and the horizon goes over to the planet's upper edge
    fovTopDeg: 38,                               // the stage's own lens
    lensKm: Object.freeze([60, 6000]),           // … reached between these heights
    fill: 0.8, lift: 0.08,                       // the planet's share of the picture's narrower side at the top, and how far above the middle it sits
    lookKm: Object.freeze([150, 1500]),          // below, a drag turns the head; above, it turns the planet
});

// ── the height ──────────────────────────────────────────────────────────────
/** Height (km) from which the whole planet fills `fill` of the narrower side of the picture. */
export function topKm({ aspect = 16 / 9, fovDeg = CLIMB.fovTopDeg, fill = CLIMB.fill } = {}) {
    const half = Math.atan(Math.tan(fovDeg * RAD / 2) * Math.min(1, aspect));
    return R_KM / Math.sin(Math.atan(Math.tan(half) * fill)) - R_KM;
}
/** Height (m) at u: 0 = standing, 1 = the top. Even in the logarithm. */
export const heightM = (u, top) => CLIMB.eyeM * (top * 1000 / CLIMB.eyeM) ** clamp(u, 0, 1);
export const uOf = (hM, top) => clamp(Math.log(Math.max(CLIMB.eyeM, hM) / CLIMB.eyeM) / Math.log(top * 1000 / CLIMB.eyeM), 0, 1);
/** Share of the way covered at share x of the time: gathers speed, holds it, slows down (a trapezoid's integral). */
export function ease(x, r = CLIMB.ramp) {
    const t = clamp(x, 0, 1), v = 1 / (1 - r);
    return t < r ? v * t * t / (2 * r) : t > 1 - r ? 1 - v * (1 - t) * (1 - t) / (2 * r) : v * (t - r / 2);
}
/** A flight between two heights (in u): its length, and where it is s seconds in. */
export function flight(from, to) {
    const d = Math.abs(to - from), durS = Math.max(CLIMB.minS, (to > from ? CLIMB.upS : CLIMB.downS) * d ** 0.8);
    return { from, to, durS, at: (s) => from + (to - from) * ease(s / durS), done: (s) => s >= durS };
}

// ── looking out ─────────────────────────────────────────────────────────────
/** How far below the level the horizon stands (deg), and how far away it is along the ground (km). No refraction. */
export const dipDeg = (hKm) => Math.acos(R_KM / (R_KM + Math.max(0, hKm))) / RAD;
export const horizonKm = (hKm) => dipDeg(hKm) * RAD * R_KM;
/** Share of the planet's surface in sight. */
export const planetInSight = (hKm) => (1 - R_KM / (R_KM + Math.max(0, hKm))) / 2;
/** Share of the air (by mass) below a height, for the page's exponential atmosphere. */
export const airBelow = (hKm) => 1 - Math.exp(-Math.max(0, hKm) * 1000 / AIR.scaleHeightM);

// ── the frames ──────────────────────────────────────────────────────────────
/** At (distance°, bearing°) from the crater, in the stage's axes (x east, y up, z south, at the crater): up, toward the crater along the ground, and to the right of that. */
export function basisAt(dDeg, bDeg) {
    const d = dDeg * RAD, b = bDeg * RAD, s = Math.sin(d), c = Math.cos(d), e = Math.sin(b), n = -Math.cos(b);
    const up = [s * e, c, s * n], to = [-c * e, s, -c * n];
    return { up, to, right: cross(to, up) };
}
/** A direction in a place's own frame (witness.js dirOf: x toward the crater, y to its right, z up) in the stage's axes. */
export const toStage = (B, v) => [0, 1, 2].map((k) => v[0] * B.to[k] + v[1] * B.right[k] + v[2] * B.up[k]);
export const fromStage = (B, v) => [dot(v, B.to), dot(v, B.right), dot(v, B.up)];
/** The Sun in the stage's axes, as the place has it at that hour. `at` = where the place is drawn ({ dDeg, bDeg }). */
export function sunInStage(place, hour, t, at, sun = null) {
    const s = sun ?? W.sunAt(place, hour, Math.max(0, t));      // (`sun`: in the years after the time of year decides it, later.js)
    return toStage(basisAt(at.dDeg, at.bDeg), W.dirOf(place, s.azDeg, s.altDeg));
}

// ── the reader's hand ───────────────────────────────────────────────────────
// Turning the planet is a rotation about its centre, kept as a quaternion [x, y, z, w] so that any number of drags add up.
export const NO_TURN = Object.freeze([0, 0, 0, 1]);
export function qMul(a, b) { return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]; }
export function qAbout(axis, rad) { const n = Math.hypot(...axis) || 1, s = Math.sin(rad / 2) / n; return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)]; }
export function qTurn(q, v) { const u = [q[0], q[1], q[2]], t = cross(u, v).map((x) => 2 * x), c = cross(u, t); return [0, 1, 2].map((k) => v[k] + q[3] * t[k] + c[k]); }
/** The same turn, only `f` of it. */
export function qPart(q, f) { const s = q[3] < 0 ? q.map((x) => -x) : q, n = Math.hypot(s[0], s[1], s[2]); return n < 1e-9 ? [...NO_TURN] : qAbout([s[0], s[1], s[2]], 2 * Math.atan2(n, s[3]) * f); }

// ── the pose ────────────────────────────────────────────────────────────────
/** How far the camera ends from the place, toward the crater: halfway, but never so far that the place itself is out at the planet's edge. */
export const driftDeg = (dDeg) => Math.min(dDeg / 2, 60);
/**
 * The camera at height `hM` over a place. `at`: where the place is drawn. `look`: the reader's own direction on the ground, degrees
 * { yaw right of the crater, pitch up }; `off`: the same, added by a drag on the way; `turn`: the planet turned by hand.
 * → { hKm, fovDeg, tilt: { yaw, pitch } in the frame of the point below, pos (km, from the Earth's centre, stage axes), fwd, up, right, subDeg }
 */
export function climbPose(hM, { at, top, aspect = 16 / 9, fovGroundDeg = 62, look = { yaw: 0, pitch: 9 }, off = { yaw: 0, pitch: 0 }, turn = NO_TURN } = {}) {
    const hKm = hM / 1000, far = smoothLn(CLIMB.driftKm, top, hKm), own = 1 - smoothLn(...CLIMB.turnM, hM), byHand = handShare(hKm);
    // where the ground under the camera is: straight below while the climb is young
    const sub = at.dDeg - driftDeg(at.dDeg) * far, B = basisAt(sub, at.bDeg);
    // the lens: the ground view's own, then the stage's
    const lens = (h) => 2 * Math.atan(mix(Math.tan(fovGroundDeg * RAD / 2), Math.tan(CLIMB.fovTopDeg * RAD / 2), smoothLn(...CLIMB.lensKm, h))) / RAD, fovDeg = lens(hKm);
    // where the horizon stands in the picture: a share of the half height, going over to the one that puts the planet's centre a little above the
    // middle at the top (the caption lies at the foot). So the edge of the planet is in the picture all the way.
    const dip = dipDeg(hKm), end = (90 - dipDeg(top) + Math.atan(CLIMB.lift * R_KM / (R_KM + top)) / RAD) / (lens(top) / 2), down = dip + mix(CLIMB.horizonAt, end, far) * fovDeg / 2;
    const yaw = look.yaw * own + off.yaw * (1 - byHand), pitch = mix(-down, look.pitch, own) + off.pitch * (1 - byHand);
    const cy = Math.cos(yaw * RAD), sy = Math.sin(yaw * RAD), cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD);
    let fwd = toStage(B, [cp * cy, cp * sy, sp]), up = toStage(B, [-sp * cy, -sp * sy, cp]), pos = B.up.map((x) => x * (R_KM + hKm));
    if (byHand > 0) { const q = qPart(turn, byHand); fwd = qTurn(q, fwd); up = qTurn(q, up); pos = qTurn(q, pos); }
    return { hKm, fovDeg, tilt: { yaw, pitch }, pos, fwd, up, right: cross(fwd, up), subDeg: sub, dipDeg: dip };
}
/** 0: a drag turns the head; 1: it turns the planet. */
export const handShare = (hKm) => smoothLn(...CLIMB.lookKm, hKm);
/** What a drag of (dx, dy) degrees across the picture does to the planet's turn, seen from `pose`: the ground follows the finger. */
export function dragPlanet(turn, pose, dxDeg, dyDeg) {
    // an angle at the camera is this much more, or less, at the Earth's centre: how far off the ground one looks at is, over how far that point lies
    // from the axis one turns about (exact in the middle of the picture)
    const b = dot(pose.pos, pose.fwd), disc = b * b - dot(pose.pos, pose.pos) + R_KM * R_KM, reach = Math.sqrt(Math.max(0, disc));
    const share = disc > 0 ? (-b - reach) / Math.max(0.15 * R_KM, reach) : pose.hKm / R_KM, a = (x) => clamp(x * share, -40, 40) * RAD;
    return qMul(qMul(qAbout(pose.up, -a(dxDeg)), qAbout(pose.right, -a(dyDeg))), turn);
}
/** How much of the picture each scene has at a height: the landscape's share; the planet is drawn whenever that is below 1. */
export const shares = (hM) => { const g = 1 - smoothLn(...CLIMB.groundM, hM); return { ground: g, planet: g < 1 }; };
/** How much of the ground view's own brightness is kept on the way up: all of it through the hand-over, none by the edge of space. */
export const meetShare = (hKm) => 1 - smoothLn(CLIMB.groundM[1] / 1000, 60, hKm);
/** How far the camera opens for a place where the Sun is low or down: all the way near the ground, as an eye does; not at all from orbit, where the night side of a planet is dark. */
export const nightOpen = (hKm) => 1 - smoothLn(40, 900, hKm);
/** 1 in light worth calling daylight (in days), 0 in the dark. */
export const dayShare = (days) => smoothLn(1e-3, 3e-2, days);
/** The point above which the crater's own place is in a straight line of sight, along this climb (m); null if it never is. */
export function craterInSightM(at, top) {
    const sees = (hM) => { const h = hM / 1000, sub = at.dDeg - driftDeg(at.dDeg) * smoothLn(CLIMB.driftKm, top, h); return sub <= dipDeg(h); };
    if (!sees(top * 1000)) return null;
    let lo = CLIMB.eyeM, hi = top * 1000; if (sees(lo)) return lo;
    for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (sees(m)) hi = m; else lo = m; }
    return hi;
}

// ── the light of that hour ──────────────────────────────────────────────────
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** Sunlight and skylight on the ground when the Sun stands at height mu (its sine), over what the stage's own Sun gives: { sun: rgb, sky: rgb, days }. */
const STAGE_MU = (() => { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (m * lum(sunTransmittance([0, 0, EARTH_SKY.R + 0.002], [Math.sqrt(1 - m * m), 0, m])) + lum(skyIrradiance(m)) < DAY) lo = m; else hi = m; } return hi; })();
const beam = (mu) => sunTransmittance([0, 0, EARTH_SKY.R + 0.002], [Math.sqrt(Math.max(0, 1 - mu * mu)), 0, mu]);
export function hourLight(mu) {
    const T = mu > -0.02 ? beam(mu) : [0, 0, 0], E = skyIrradiance(mu), T0 = beam(STAGE_MU), E0 = skyIrradiance(STAGE_MU);
    return { sun: T.map((x, k) => x / T0[k]), sky: E.map((x, k) => x / E0[k]), days: (Math.max(0, mu) * lum(T) + lum(E)) / DAY };
}
/**
 * How far the camera closes in daylight of `days` (1 = under the stage's own low Sun), at height hKm: on the ground by the eye's own law
 * (witness.js EYE.keep), so a noon is drawn a little brighter than a morning and not four times; from orbit, where half the
 * planet in the picture is in a slanting light, only by the square root of that.
 */
export const dayExposure = (days, hKm = 0) => (days > 1 ? days ** ((W.EYE.keep - 1) * mix(1, 0.5, smoothLn(200, 8000, hKm))) : 1);
/** The table the shaders read: two rows over mu from −MU0 to 1, [sun rgb, days] and [sky rgb, 0]. */
export const MU0 = 0.32;
export function hourTable(n = 96) {
    const o = new Float32Array(8 * n);
    for (let i = 0; i < n; i++) { const l = hourLight(-MU0 + (1 + MU0) * (i + 0.5) / n); o.set([...l.sun, l.days], 4 * i); o.set([...l.sky, 0], 4 * (n + i)); }
    return { data: o, w: n, h: 2 };
}

// ── the rock in flight, seen from anywhere ──────────────────────────────────
/** The cloud's grid as opacity per km ([distance bins × height bins], rows by height) at the moment it was last put at. */
export function rockField(cloud, out = null) {
    const g = cloud.grid, o = out ?? new Float32Array(g.NT * g.NH);
    for (let i = 0; i < g.NT; i++) for (let j = 0; j < g.NH; j++) o[j * g.NT + i] = g.D[i * g.NH + j] * cloud.kap;
    return o;
}
/**
 * How much of the rock is drawn as rock (0–1). In the first minutes the same material is the glowing plume over the crater, and the stage draws it
 * as that (scene-model.js, glow.js); witness.js's cloud is made of cold grains from the start. So the grains take over from the plume as it goes
 * out (display). The shadow the rock throws is whole from the start, as it is in the view from the ground.
 */
export const grainsShown = (t) => smooth(110, 260, t);
/** A direction in the stage's axes in the cloud's own (z = the crater's axis; x–z the plane at bearing 0°, y to the right of it). The cloud is the same all round, so any bearing would do. */
export const toCloud = (v) => [-v[2], -v[0], v[1]];
/**
 * How much of the Sun's beam the rock lets through to the ground: a map over the planet, `nD` distances from the crater × `nB` bearings
 * (row by row in bearing), for a Sun at `sun` (stage axes). The Earth's own night is not in it.
 */
export function rockShadow(cloud, sun, { nD = 90, nB = 48, out = null, steps = 20 } = {}) {
    const o = out ?? new Float32Array(nD * nB), L = toCloud(sun), h = R_KM + 5;
    for (let j = 0; j < nB; j++) for (let i = 0; i < nD; i++) {
        const p = toCloud(basisAt((i + 0.5) / nD * 180, (j + 0.5) / nB * 360).up);
        o[j * nD + i] = dot(p, L) < -0.12 ? 1 : Math.exp(-cloud.tau(p.map((x) => x * h), L, { n: steps }));
    }
    return o;
}
/** Read that map at a direction from the Earth's centre (stage axes), as the shader does. */
export function shadowAt(map, n, { nD = 90, nB = 48 } = {}) {
    const x = clamp(Math.acos(clamp(n[1], -1, 1)) / Math.PI * nD - 0.5, 0, nD - 1), y = ((Math.atan2(n[0], -n[2]) / (2 * Math.PI) + 1) % 1) * nB - 0.5, i = Math.min(nD - 2, Math.floor(x)), j = Math.floor(y), f = x - i, g = y - j, q = (a, b) => map[((b + nB) % nB) * nD + a];
    return (1 - g) * (mix(q(i, j), q(i + 1, j), f)) + g * mix(q(i, j + 1), q(i + 1, j + 1), f);
}
/**
 * The Sun's light INSIDE the cloud: what the rest of the rock lets through to each point, nD distances × nB bearings × nH heights (rows by
 * bearing, sheets by height, heights even in asinh(h / h0) from the ground to `topKm`); 0 in the Earth's shadow. The shader reads it at every
 * step instead of marching to the Sun from there.
 */
export function rockSun(cloud, sun, topKm, { nD = 48, nB = 36, nH = 20, out = null, steps = 12 } = {}) {
    const o = out ?? new Float32Array(nD * nB * nH), L = toCloud(sun), h0 = cloud.grid.H0, A = Math.asinh(topKm / h0);
    for (let j = 0; j < nB; j++) for (let i = 0; i < nD; i++) {
        const u = toCloud(basisAt((i + 0.5) / nD * 180, (j + 0.5) / nB * 360).up);
        for (let k = 0; k < nH; k++) {
            const r = R_KM + h0 * Math.sinh((k + 0.5) / nH * A), p = u.map((x) => x * r), b = dot(p, L), miss = Math.sqrt(Math.max(0, r * r - b * b)) - R_KM;
            // (the edge of the Earth's shadow is let go over 200 km, less than one of these cells)
            o[(k * nB + j) * nD + i] = (b < 0 ? smooth(-100, 100, miss) : 1) * (b < 0 && miss < -100 ? 0 : Math.exp(-cloud.tau(p, L, { n: steps, far: 12000 })));
        }
    }
    return o;
}
/** The height half of the rock in flight is below (km), and the share of it still in flight. */
export function rockHeights(cloud, t) {
    const hs = []; let m = 0; for (const p of cloud.paths) { const w = cloud.where(p, t); if (w) { hs.push([w.hKm, p.kg]); m += p.kg; } }
    if (!hs.length) return { halfKm: null, aloft: 0 };
    hs.sort((a, b) => a[0] - b[0]); let s = 0; for (const [h, kg] of hs) { s += kg; if (s >= m / 2) return { halfKm: h, aloft: m / cloud.totalKg }; }
    return { halfKm: hs[hs.length - 1][0], aloft: m / cloud.totalKg };
}
/** Optical depth of the rock between two points (km, from the Earth's centre, stage axes): 1 hides about two thirds of what is behind it. */
export function rockBetween(cloud, a, b, n = 64) {
    const p = toCloud(a), q = toCloud(b), d = q.map((x, k) => x - p[k]), L = Math.hypot(...d); let s = 0;
    for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; s += cloud.density(p[0] + d[0] * f, p[1] + d[1] * f, p[2] + d[2] * f); }
    return s * L / n * cloud.kap;
}

/**
 * What can be counted from outside at time t, as shares: `hot`, of the planet's surface, where the sky's heat on the ground is stronger than full
 * sunlight (1 kW/m², by the published share witness.js uses); `dark`, of its day side, where the rock in flight lets through less than a tenth
 * of the Sun; `night`, of the surface, where the Sun is down anyway.
 */
export function fromOutside(t, { shadow = null, sun, nD = 90, nB = 48 }) {
    let all = 0, hot = 0, day = 0, dark = 0;
    for (let i = 0; i < nD; i++) {
        const d = (i + 0.5) / nD * 180, w = Math.sin(d * RAD), heat = t > 0 && W.groundHeat(d * RAD * R_KM, t).midWm2 > 1000;
        for (let j = 0; j < nB; j++) { all += w; if (heat) hot += w; if (dot(basisAt(d, (j + 0.5) / nB * 360).up, sun) > 0) { day += w; if (shadow && shadow[j * nD + i] < 0.1) dark += w; } }
    }
    return { hot: hot / all, dark: day > 0 ? dark / day : 0, night: 1 - day / all };
}

// ── what is at each height ──────────────────────────────────────────────────
const km = (x) => W.round2(x);
/** Words for a height. */
export const heightWords = (hM) => (hM < 10 ? `${hM.toFixed(1)} m` : hM < 995 ? `${W.round2(hM)} m` : hM < 9950 ? `${(hM / 1000).toFixed(1)} km` : `${W.round2(hM / 1000)} km`);
/**
 * What the camera passes on its way up at time t, in order of height: { id, hM, label (for the scale), title, text, basis }.
 * `wit` is witness.js witness() for the place; `seen` its at(t).
 */
export function milestones(wit, t, { at, top }) {
    const p = wit.place, out = [], add = (id, hM, label, title, text, basis) => { if (hM != null && hM <= top * 1000) out.push({ id, hM, label, title, text, basis }); };
    const rock = t > 0 ? rockHeights(wit.cloud, t) : { halfKm: null, aloft: 0 }, pulse = wit.pulse, falling = t > pulse.startS && t < pulse.endS, sight = craterInSightM(at, top), hot = /burns/.test(wit.events.find((e) => e.id === 'sky')?.title ?? 'burns');     // (far off, the rock comes back over many hours and the sky only glows)
    const kind = { river: 'The trees along this bank reach 33 m', shore: 'The palms here are up to 13 m tall', plateau: 'Little here grows taller than a person' }[p.scene];
    add('stand', CLIMB.eyeM, 'you', 'Where you stand', `The clock is held at this moment. ${kind}.`, null);
    add('land', 220, p.scene === 'plateau' ? 'the land' : 'treetops', p.scene === 'plateau' ? 'Above the lava country' : 'Above the trees', `The river bends, forests and coves you see from here up to about 100 km are invented: the map of this world has one height every 111 km. Its coasts, its mountains and where this place lies are the map's.`.replace('river bends, forests and coves', p.scene === 'shore' ? 'beach, the forest behind it and the coves' : p.scene === 'river' ? 'river bends and the forest' : 'lava steps and the scrub'), 'invented between 100 m and 100 km');
    add('air', 11000, 'airliners', `${Math.round(100 * airBelow(11))} % of the air is below you`, `Airliners fly at about this height. The horizon is ${km(horizonKm(11))} km away and starts to show its curve.`, 'computed');
    add('burn', GLOW.shellKm * 1000, 'rock burns here', falling ? (hot ? 'You are in the fire' : 'You are in the glow') : t >= pulse.endS ? `This is where the sky ${hot ? 'burned' : 'glowed'}` : `This is where the sky will ${hot ? 'burn' : 'glow'}`,
        falling ? `Rock coming back from space is stopped here, ${GLOW.shellKm} km up, by air ten thousand times thinner than at the ground. Every bead glows like a stove's ring. ${hot ? 'From the ground it was a sky of dull fire; from above it is a glowing floor' : 'So far from the crater it falls thinly, over many hours'}.`
            : `Rock coming back from space is stopped at about this height by air ten thousand times thinner than at the ground, and glows. Over this place that ${t >= pulse.endS ? `lasted from ${W.spell(pulse.startS)} to ${W.spell(pulse.endS)} after the impact` : `will begin ${W.spell(pulse.startS)} after the impact`}.`, 'computed; the height is assumed');
    add('space', 100000, 'space', 'The edge of space', `By convention space begins here, 100 km up. ${(100 * planetInSight(100)).toFixed(1)} % of the planet is in sight.`, null);
    if (sight != null && sight > 200) add('sight', sight, t < 0 ? 'impact site in sight' : 'crater in sight', t < 0 ? 'The place it will strike comes over the horizon' : 'The crater comes over the horizon', `Until this height the curve of the Earth hid it. ${t < 0 ? 'The asteroid will strike' : 'The impact is'} ${km(p.rKm)} km away along the ground${sight > 1.5e6 ? '; you had to climb and cross nearly half the way to it' : ''}.`, 'computed');
    if (rock.halfKm != null && rock.aloft > 0.03 && rock.halfKm < top) add('rock', rock.halfKm * 1000, 'half the rock below', 'Out through the roof', `${rock.aloft > 0.97 ? 'All' : `${Math.round(100 * rock.aloft)} %`} of the rock that will coat the planet is in flight at this moment, and half of that is now below you. This is what stands between the ground and the Sun.`, 'our calculation');
    add('whole', top * 1000, 'whole planet', 'The same moment, from outside', '', null);
    return out.sort((a, b) => a.hM - b.hM);
}
/** The milestone the camera is at: the last one passed. */
// ── the haze of the years after ─────────────────────────────────────────────
export const HAZE = Object.freeze({
    soot: Object.freeze({ baseKm: 15, topKm: Object.freeze([[0, 90], [3, 48], [4.5, 45], [7, 25]]), dense: 1, hotKm: 52, hotUntilYr: 3, verified: true, readIn: 'bardeen2017' }),
    sulfur: Object.freeze({ baseKm: 15, topKm: Object.freeze([[0, 50], [6, 24]]), dense: 4, verified: false, start: Object.freeze({ km: 70, halfKm: 6.6, soonBelowKm: 50, readIn: 'toon2016' }) }),
    dust: Object.freeze({ baseKm: 15, topKm: Object.freeze([[0, 50], [2, 25]]), dense: 1.4, verified: false, start: Object.freeze({ km: 70, halfKm: 6.6, soonBelowKm: 50, readIn: 'toon2016' }) }),
    maxTau: 9, goneAt: 0.985,
    clearKm: Object.freeze([2500, 9000]),        // display: from this far out the haze is taken away, so that the ground can be seen
});
/** What hangs over a place `yr` years after: { baseKm, topKm, light: the share of sunlight under it, tau: how thick it is drawn }; null once it has gone. */
export function hazeAt(winter, yr) {
    const c = HAZE[winter.key], light = yr > 0 ? winter.clearing(yr) : 1; if (!c || light >= HAZE.goneAt) return null;
    let i = 1; while (i < c.topKm.length - 1 && c.topKm[i][0] < yr) i++; const [a, b] = [c.topKm[i - 1], c.topKm[i]];
    return { key: winter.key, baseKm: c.baseKm, topKm: mix(a[1], b[1], clamp((yr - a[0]) / (b[0] - a[0]), 0, 1)), light, tau: Math.min(HAZE.maxTau, -Math.log(Math.max(light, 1e-6)) * c.dense), hotKm: c.hotKm && yr < c.hotUntilYr ? c.hotKm : null };
}
/** The share of the Sun's light at a height, km: the ground's below the layer, all of it above. */
export const hazeLight = (hz, hKm) => (hz ? Math.max(hz.light, 1e-6) ** clamp((hz.topKm - hKm) / (hz.topKm - hz.baseKm), 0, 1) : 1);
/** The same as a share of the way from the ground's light to the Sun's (light.js aboveDust, for this layer). */
export const hazeAbove = (hz, hKm) => { const L = Math.max(hz.light, 1e-6); return clamp((hazeLight(hz, hKm) - L) / (1 - L), 0, 1); };
/** How far the haze is taken out of the picture at a height (display). */
export const hazeLeftOut = (hKm) => smoothLn(...HAZE.clearKm, hKm);

const lightWords = (f) => (f < 0.001 ? 'less than a thousandth' : f < 0.095 ? `${(100 * f).toFixed(1)} %` : `${Math.round(100 * f)} %`), OF = { soot: 'soot', sulfur: 'sulfur haze', dust: 'dust' };
/** What there is on the way up in the years after, at the moment the clock is held. `month`: its name; `haze`: hazeAt. */
export function milestonesAfter(wit, { top, haze, month, snow = 0, dead = 0 }) {
    const p = wit.place, out = [], add = (id, hM, label, title, text, basis) => { if (hM <= top * 1000) out.push({ id, hM, label, title, text, basis }); }, what = haze ? OF[haze.key] : '';
    add('stand', CLIMB.eyeM, 'you', 'Where you stand', `The clock is held in ${month}, at noon.`, null);
    add('land', 220, 'the land', snow > 0.5 ? 'Above the snow' : dead > 0.5 ? 'Above the dead land' : 'Above the land', `The ${p.scene === 'shore' ? 'beach, the forest behind it and the coves' : p.scene === 'river' ? 'river bends and the woods' : 'lava steps and the scrub'} you see from here up to about 100 km are invented: the map of this world has one height every 111 km. Its coasts, its mountains and where this place lies are the map's.`, 'invented between 100 m and 100 km');
    if (haze) {
        add('air', 11000, 'airliners', 'Still under it', `Airliners fly at about this height, with ${Math.round(100 * airBelow(11))} % of the air below them. Here they would fly in the dark as well: ${lightWords(haze.light)} of the sunlight comes this far down.`.replace('in the dark as well', haze.light < 0.02 ? 'in the dark as well' : 'under a dull sky as well'), 'published run');
        add('haze', haze.baseKm * 1000, `into the ${haze.key === 'sulfur' ? 'haze' : what}`, `Into the ${what}`, haze.key === 'soot' ? `The fires' soot was put into the air at about this height, and the Sun lifted it: soot soaks up sunlight, grows warm, and carries the air up with it. From here on, every kilometre up is brighter.`
            : haze.key === 'sulfur' ? 'Fine drops of sulfuric acid hang here, above the clouds, where no rain washes them out. They throw the sunlight back to space. Most of the sulfur came back to Earth with the hot debris, was stopped about 70 km up, and probably soon sank below 50 km.' : 'Dust far finer than flour, condensed from vaporised rock, hangs here above the weather. It came back to Earth with the hot debris, was stopped about 70 km up, and probably soon sank below 50 km.', haze.key === 'soot' ? 'published: Bardeen et al. 2017' : 'published start: Toon et al. 2016; how it sank is assumed');
        if (haze.hotKm && haze.hotKm < haze.topKm - 4) add('hot', haze.hotKm * 1000, 'hot air', 'The air here is 200 °C warmer than it was', 'The sunlight that never reached the ground ended here, in the soot. While the land below froze, the air between 45 and 60 km up was more than 200 °C warmer than before the impact.', 'published: Bardeen et al. 2017');
        add('out', haze.topKm * 1000, 'sunlight', 'Out into the sunlight', `Above you is a black sky and the Sun at full strength, as on any day before. Below you the top of the ${what} goes on to the horizon, and all round the planet.`, haze.key === 'soot' ? 'published: lifted to 90 km at most, then sinking; the look is drawn' : 'published: below 50 km at the start (Toon et al. 2016); how fast it sank is assumed; the look is drawn');
    } else add('air', 11000, 'airliners', `${Math.round(100 * airBelow(11))} % of the air is below you`, `Airliners fly at about this height. The horizon is ${km(horizonKm(11))} km away and starts to show its curve. The sky is clear again.`, 'computed');
    if (!haze || Math.abs(haze.topKm - 100) > 4) add('space', 100000, 'space', 'The edge of space', `By convention space begins here, 100 km up. ${(100 * planetInSight(100)).toFixed(1)} % of the planet is in sight.`, null);
    if (haze) add('left', HAZE.clearKm[0] * 1000, 'ground shown', `The ${what} is taken away`, `From here up the page leaves the ${what} out. With it there would be nothing to see but a pale ball; without it you see where the ground is frozen at this moment, drawn as if the Sun still reached it.`, 'display');
    add('whole', top * 1000, 'whole planet', `${month} on the whole planet`, '', null);
    return out.sort((a, b) => a.hM - b.hM);
}
export function milestoneAt(ms, hM) { let m = ms[0]; for (const x of ms) if (x.hM <= hM * 1.0001) m = x; return m; }
