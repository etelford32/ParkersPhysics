/**
 * chicxulub/light.js — how much light falls where in the first minutes, and what a camera makes of it. PURE.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════
 * Until 2026-12 the views from the air had no light budget: the exposure followed the clock and how much of the picture
 * the fire filled, the dust's shadow followed the CAMERA, and the glowing sky lit the ground with a number picked by eye.
 * So the same ground at the same second was brown, violet or pink depending on where the reader stood (measured at
 * 2 min 50 s, CHICXULUB_PLAN.md §AE). The view from the ground (witness.js) was already in lux. This puts every view on
 * that one scale.
 *
 * THE RULE: `groundLight` has no camera in it. What lights a piece of ground is where it is and when; the camera only
 * sets the exposure (`cameraLight` → `exposure`).
 *
 * Unit: the sky model's (earth-sky.js) — the overhead Sun's beam at sea level = 1 = witness.js LUX_PER_UNIT lux. A white
 * surface under 1 has brightness 1. `DAY` is what the stage's low Sun and its sky put on level ground.
 *
 * 1. WHAT GIVES LIGHT. The fireball and the cavity's lining are hot bodies: Stefan–Boltzmann × the eye's response
 *    (witness.js lumensPerWatt) at the temperatures glow.js gives them — those temperatures over time are glow.js's
 *    SKETCHES, so every brightness here inherits that. The falling rock's glow is glow.js's flux at the spherules'
 *    temperature: the ground gets the published share (witness.js groundShare, Goldin & Melosh), space the rest.
 * 2. HOW IT FALLS. An even ball of light seen from a surface that leans by θ: `ballShare`, the exact closed form with the
 *    surface's own horizon cutting the ball (gated against integration): the inverse square law far away, half a sky of
 *    light where it touches. That the fireball is even is an approximation. Walls cast no shadow in the fire's light, and
 *    the air's dimming is the sky model's. Left out: light bounced from the ground, and the fire's light scattered twice.
 * 3. THE SUN is taken away place by place: the dust overhead (sea-air.js underVeil) once the debris front has passed a
 *    place. How long that lasts is the published climate models' (after.js clearing), for every view alike.
 * 4. WHAT THE CAMERA MAKES OF IT — display, not physics. In light above daylight the exposure closes until what the light
 *    falls on is drawn at a bit over half of daylight's brightness (LIGHT.flame); its white balance follows the light part of
 *    the way (`whiteBalance`), so firelight is orange but not only orange.
 *    Each place that would still burn out is held back on its own (`heldBack`, nothing at or below a day of light), and in
 *    the dark each is opened up on its own (scene-model.js shadeDim: never below 0.45 of daylight), in the colour of
 *    whatever light is there. The camera needs a moment to close (`flashExposure`): the first instant is white.
 *
 * NO BACKTICKS inside the GLSL.
 */

import * as GL from './glow.js';
import * as RK from './rock.js';
import * as SM from './scene-model.js';
import { underVeil } from './sea-air.js';
import { lumensPerWatt, groundShare, shellPoint, SLANT_MEAN, LUX_PER_UNIT, EYE } from './witness.js';
import { SIGMA_SB, R_EARTH } from './impact-model.js';
import { EARTH_SKY, sunTransmittance, skyIrradiance } from '../earth-sky.js';

const R_KM = R_EARTH / 1000;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Where the stage's Sun stands (scene axes: x east, y up, z south): low, so relief throws shadows. The time of day is not known. */
export const STAGE_SUN = Object.freeze([-620, 230, 160]);
export const LIGHT = Object.freeze({
    verified: false,
    liftShare: 0.3,        // the fireball's centre stands this share of its radius above the sea (as drawn)
    coreShare: 0.4,        // it cools outward, and brightness goes as about the tenth power of temperature: nearly all its light comes from this inner share (as drawn)
    meltShare: 0.25,       // of the lining's own brightness, what the rest of the cavity gets from it (a hollow lit by its walls; sketch)
    upShare: 0.5,          // of the falling rock's heat, what leaves for space as the glow seen from above (half goes up: Melosh et al. 1990); the rest heats the air
    dustTopKm: Object.freeze([60, 90]),     // below: under the falling rock and dust; above: over it, in the Sun
    tunnelK: Object.freeze([1500, 6500]),   // the air in the tunnel the body cut: as it fades out, as it starts (sketch)
    flame: 0.58,           // what a surface under any light far above daylight is drawn at, daylight = 1: closed a little further than the light rose, so
                           // the flame that lights it keeps its shape (display)
    burn: 7,               // a place that gets far more light than the camera is set for is held back on its own, to at most this many days of light on the picture (display)
    balance: 0.45,         // how far the camera's white balance follows the colour of the light: 0 not at all, 1 until it looks white (display)
    flashS: 0.5,           // how long the camera takes to close (display)
    nodes: 256,
});
/** Light on level ground from the stage's Sun and sky, no dust. */
export const DAY = (() => { const n = Math.hypot(...STAGE_SUN), mu = STAGE_SUN[1] / n, L = [Math.sqrt(1 - mu * mu), 0, mu]; return mu * lum(sunTransmittance([0, 0, EARTH_SKY.R + 0.002], L)) + lum(skyIrradiance(mu)); })();
/** The faint even light drawn where there is none (witness.js EYE.floorLux), in days. */
export const FLOOR = EYE.floorLux / LUX_PER_UNIT / DAY;

// ── 1. what gives light ─────────────────────────────────────────────────────
/** Brightness of a hot body at T (K): what a white surface would need falling on it to look the same. */
export const hotUnit = (T) => (T > 400 ? SIGMA_SB * T ** 4 * lumensPerWatt(T) / LUX_PER_UNIT : 0);
/** Its colour, linear sRGB of luminance 1. */
export function hotColour(T) { const c = GL.blackbodyRgb(T).rgb, y = lum(c); return c.map((x) => x / y); }
/** The ramp the shaders read: colour of luminance 1, and log10 of the brightness, over glow.js LUT_RANGE_K. */
export function hotLut(n = 256) {
    const out = new Float32Array(4 * n), [a, b] = GL.LUT_RANGE_K;
    for (let i = 0; i < n; i++) { const T = a + (b - a) * i / (n - 1), c = hotColour(T); out.set([c[0], c[1], c[2], Math.log10(Math.max(1e-12, hotUnit(T)))], 4 * i); }
    return out;
}
/** The fireball at t: where its centre is (km above the sea), how big, how bright; `light` is brightness × how solid it still is. */
export function fireAt(tl, t) {
    const fb = SM.fireballState(tl, t), T = GL.fireballTemperatureK(t), unit = t > 0 ? hotUnit(T) : 0;
    return { radiusKm: fb.radiusKm, coreKm: LIGHT.coreShare * fb.radiusKm, heightKm: LIGHT.liftShare * fb.radiusKm, temperatureK: T, opacity: t > 0 ? fb.opacity : 0, unit, light: t > 0 && fb.radiusKm > 0 ? unit * fb.opacity : 0 };
}
/** The cavity's lining at t: the one temperature that sends out as much heat as its skin and its tears together (rock.js meltFace), from as much of the floor as the returning sea has not reached. */
export function meltAt(tl, t) { const T = t > 0 ? Math.max(GL.GLOW.draperK, RK.meltFace(tl, t).effectiveK) : GL.GLOW.draperK; return { temperatureK: T, unit: t > 0 ? hotUnit(T) * RK.dryShare(tl, t) : 0, radiusKm: t > 0 ? SM.craterRadiusKm(tl, t) : 0 }; }
/** The tunnel's temperature for its glow (atmosphere.js tunnelState, 0–1). */
export const tunnelTemperatureK = (glow) => LIGHT.tunnelK[0] + (LIGHT.tunnelK[1] - LIGHT.tunnelK[0]) * clamp(glow, 0, 1);
/** The falling rock's glow per W/m² of its flux: what reaches the ground, and what leaves for space. */
export const GLOW_UNIT = (() => { const k = lumensPerWatt(GL.GLOW.spheruleK) / LUX_PER_UNIT, down = groundShare().mid; return Object.freeze({ down: k * down, up: k * LIGHT.upShare, whole: k }); })();
/** Shares of the glow a drawn layer shows straight on: from above, and from below (where the long slants near the horizon carry part of it). */
export const SHELL_SHARE = Object.freeze([GLOW_UNIT.up / GLOW_UNIT.whole, GLOW_UNIT.down / GLOW_UNIT.whole / SLANT_MEAN]);

// ── 2. how it falls ─────────────────────────────────────────────────────────
/** Share of a ball's brightness that falls on a surface: cosT between the surface's normal and the ball's centre, s = its radius ÷ distance (1 = touching or inside). */
export function ballShare(cosT, s) {
    const q = clamp(s, 0, 0.9999), c = clamp(cosT, -0.9999, 0.9999); if (c >= q) return q * q * c; if (c <= -q) return 0;
    const h = 1 / (q * q) - 1, k = Math.sqrt(Math.max(0, 1 - c * c * (h + 1)));
    return (q * q * (c * Math.acos(clamp(-c * Math.sqrt(h / (1 - c * c)), -1, 1)) - k * Math.sqrt(h)) + Math.atan(k / Math.sqrt(h))) / Math.PI;
}
/** How much of a ball at c (radius b) stands clear of the planet from p — both km from the Earth's centre: 1 when the line to its centre clears the ground, 0 when all of it has set. */
export function ballClear(p, c, b) {
    const d = [c[0] - p[0], c[1] - p[1], c[2] - p[2]], u = clamp(-(p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / Math.max(1e-6, d[0] * d[0] + d[1] * d[1] + d[2] * d[2]), 0, 1);
    return u <= 0 ? 1 : smooth(-b * u, 0, Math.hypot(p[0] + u * d[0], p[1] + u * d[1], p[2] + u * d[2]) - R_KM);      // (at the point where the line dips lowest the ball's radius counts for the share of the way it is)
}
/** The fireball's light on a surface at p (km, scene axes) with unit normal n; no air in between. */
export function fireLightOn(tl, t, p, n = [0, 1, 0]) {
    const f = fireAt(tl, t); if (!(f.light > 0)) return 0;
    const d = [tl.touchdown.east - p[0], f.heightKm - p[1], -tl.touchdown.north - p[2]], D = Math.hypot(...d), s = f.coreKm / Math.max(D, 1e-6);
    return f.light * ballShare((d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / D, s) * ballClear([p[0], p[1] + R_KM, p[2]], [p[0] + d[0], p[1] + d[1] + R_KM, p[2] + d[2]], f.coreKm);
}

// ── 3. the light on the ground, everywhere ──────────────────────────────────
/** The table's rows are √-spaced in distance, so the first hundreds of km get most of them. */
export const nodeKm = (i, n = LIGHT.nodes) => ((i + 0.5) / n) ** 2 * GL.HALF_KM;
export const nodeOf = (rKm, n = LIGHT.nodes) => Math.sqrt(clamp(rKm / GL.HALF_KM, 0, 1)) * n - 0.5;
// the glowing layer lights the ground under it from the whole sky: which distances each place sees, and how much each counts (geometry only)
const SEEN = (() => {
    const N = 96, nE = 8, nA = 12, kmOf = (i) => (i / (N - 1)) ** 2 * GL.HALF_KM, r = new Float32Array(N * nE * nA), w = new Float32Array(nE * nA);
    for (let j = 0; j < nE; j++) for (let a = 0; a < nA; a++) {
        const m = (j + 0.5) / nE;
        for (let i = 0; i < N; i++) { const p = shellPoint({ arcDeg: kmOf(i) / R_KM * 180 / Math.PI }, Math.asin(m) * 180 / Math.PI, (a + 0.5) * 360 / nA); r[(i * nE + j) * nA + a] = p.rKm; if (i === 0) w[j * nA + a] = p.slant * 2 * m / nE / nA / SLANT_MEAN; }
    }
    return { N, M: nE * nA, r, w };
})();
/**
 * Everything that lights level ground at each distance from the crater, t s after the impact, but the fire's own light
 * (which a shader adds, since it depends on how the ground leans): `sun` the share of the Sun left; `glow` and `melt`
 * light in the unit; `flux` the falling rock's heat (W/m², top of the air). There is no camera in this function.
 */
export function groundLight(tl, t, { dust, winter, n = LIGHT.nodes, out = null } = {}) {
    const o = out ?? { sun: new Float32Array(n), glow: new Float32Array(n), melt: new Float32Array(n), flux: new Float32Array(n), n };
    const front = SM.frontsAt(t).debris.km, m = meltAt(tl, t);
    for (let i = 0; i < n; i++) {
        const r = nodeKm(i, n);
        o.sun[i] = dust ? underVeil(dust, t, front, r, winter).light : 1;
        o.flux[i] = t > 0 ? GL.reentryFluxAt(r, t) : 0;
        o.melt[i] = m.unit * LIGHT.meltShare * (1 - smooth(0.85, 1.05, r / Math.max(1, m.radiusKm)));
    }
    const at = (km) => { const u = clamp(nodeOf(km, n), 0, n - 1), i = Math.floor(u), j = Math.min(n - 1, i + 1); return o.flux[i] + (u - i) * (o.flux[j] - o.flux[i]); };
    const E = groundLight.E ?? (groundLight.E = new Float32Array(SEEN.N)); let any = false;
    for (let i = 0; i < n; i++) if (o.flux[i] > 0) { any = true; break; }
    for (let i = 0; i < SEEN.N; i++) { let s = 0; if (any) for (let k = 0; k < SEEN.M; k++) s += SEEN.w[k] * at(SEEN.r[i * SEEN.M + k]); E[i] = s * GLOW_UNIT.down; }
    for (let i = 0; i < n; i++) { const u = Math.sqrt(nodeKm(i, n) / GL.HALF_KM) * (SEEN.N - 1), j = Math.floor(u), j1 = Math.min(SEEN.N - 1, j + 1); o.glow[i] = E[j] + (u - j) * (E[j1] - E[j]); }
    return o;
}
/** One place, read off the table: { sun, glow, melt, flux }. */
export function lightAtKm(g, rKm) {
    const u = clamp(nodeOf(rKm, g.n), 0, g.n - 1), i = Math.floor(u), j = Math.min(g.n - 1, i + 1), f = u - i, q = (a) => a[i] + f * (a[j] - a[i]);
    return { sun: q(g.sun), glow: q(g.glow), melt: q(g.melt), flux: q(g.flux) };
}
/** All of it on level ground at rKm (bearing: south), in days. */
export function daysOfLight(tl, t, g, rKm) { const l = lightAtKm(g, rKm), a = rKm / R_KM; return l.sun + (l.glow + l.melt + fireLightOn(tl, t, [0, R_KM * (Math.cos(a) - 1), R_KM * Math.sin(a)], [0, Math.cos(a), Math.sin(a)])) / DAY; }

// ── 4. what the camera makes of it (display) ────────────────────────────────
/** How bright light L (in days) is drawn, daylight = 1. */
export const apparent = (L) => (L > 1 ? LIGHT.flame + (1 - LIGHT.flame) / Math.sqrt(L) : SM.shadeDim(L));
/** What each place in the dark is multiplied by. */
export const opened = (L) => { const l = Math.max(L, FLOOR); return l < 1 ? apparent(l) / l : 1; };
/** What a place that would burn out is held back by, at the camera's exposure e. */
export const heldBack = (L, e) => { const x = Math.max(0, L) * e - 1; return x <= 0 ? 1 : (1 + x / (1 + x / (LIGHT.burn - 1))) / (1 + x); };
/** The camera's exposure in light L, 1 in daylight. It closes only; the dark is opened place by place. */
export const exposure = (L) => (L > 1 ? apparent(L) / L : 1);
/** The light arriving at a camera at p (km, scene axes), in days: a day's worth, and what the fire and the lining send it. Not where it looks: turning the camera does not change the picture's brightness. */
export function cameraLight(tl, t, p) {
    if (!(t > 0)) return { L: 1, fire: 0, melt: 0, colour: [1, 1, 1] };
    const f = fireAt(tl, t), m = meltAt(tl, t), dx = tl.touchdown.east - p[0], dz = -tl.touchdown.north - p[2], dy = f.heightKm - p[1], D = Math.hypot(dx, dy, dz);
    const fire = fireLightOn(tl, t, p, [dx / D, dy / D, dz / D]) / DAY;
    const Dm = Math.hypot(p[0], p[1], p[2]), melt = m.unit * Math.min(1, m.radiusKm / Dm) ** 2 * Math.max(0, p[1] / Dm) / DAY;
    return { L: 1 + fire + melt, fire, melt, colour: mixColour([[1, [1, 1, 1]], [fire, hotColour(f.temperatureK)], [melt, hotColour(m.temperatureK)]]) };
}
/** The colour of several lights together: [amount, colour of luminance 1] each. */
export function mixColour(parts) { let n = 0; const c = [0, 0, 0]; for (const [a, k] of parts) { n += a; for (let i = 0; i < 3; i++) c[i] += a * k[i]; } return c.map((x) => x / n); }
/** What the camera multiplies red, green and blue by in light of this colour (luminance 1): a grey surface keeps its brightness and loses part of the tint. */
export function whiteBalance(colour, w = LIGHT.balance) { const g = colour.map((x) => Math.max(x, 0.02) ** -w), y = lum(colour.map((x, i) => x * g[i])); return g.map((x) => x / y); }
/** The exposure t s after the flash: the camera closes along a curve that is even in stops. `still` (reduced motion): closed at once. */
export const flashExposure = (target, t, still = false) => (still || !(t > 0) ? target : target ** (1 - Math.exp(-t / LIGHT.flashS)));
/** 0 under the falling rock and dust, 1 above it, for a camera at height h km. */
export const aboveDust = (hKm) => smooth(LIGHT.dustTopKm[0], LIGHT.dustTopKm[1], hKm);

// ── 5. what the page says about it ──────────────────────────────────────────
/** A light's colour as the camera half-gets used to it, for ground lit by nothing else (display): blue sea under an orange sky is black, and drawn so it is a hole. */
export function softened(colour, w = 0.75) { const g = colour.map((x) => Math.max(x, 0.02) ** (1 - w)), y = lum(g); return g.map((x) => x / y); }
/** The brightest the glowing sky looks from rKm out, in days of light: what holds a camera's iris in the dark. It sees the layer out to ~900 km (`reachKm`: farther from high up), edge-on there and 2.5 times brighter. */
export function glowInView(g, rKm, reachKm = 900) { let f = 0; for (let d = -reachKm; d <= reachKm; d += reachKm / 9) f = Math.max(f, lightAtKm(g, Math.abs(rKm + d)).flux); return 2.5 * f * GLOW_UNIT.down / DAY; }
/** When the fire's light on level ground at rKm drops below a day's (s after the impact); null if it never reached it. */
export function outshinesUntil(tl, rKm) {
    const a = rKm / R_KM, E = (t) => fireLightOn(tl, t, [0, R_KM * (Math.cos(a) - 1), R_KM * Math.sin(a)], [0, Math.cos(a), Math.sin(a)]) / DAY;
    let last = null; for (let t = 1; t < 900; t += 1) if (E(t) > 1) last = t;
    if (last == null) return null;
    let lo = last, hi = last + 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (E(m) > 1) lo = m; else hi = m; }
    return lo;
}
// ── the shaders' copy ───────────────────────────────────────────────────────
const f = (x) => { const s = Number(x).toPrecision(8); return /[.e]/.test(s) ? s.replace(/(\.\d*?)0+(e|$)/, '$1$2').replace(/\.(e|$)/, '.0$1') : `${s}.0`; };
/** ballShare, apparent, opened and the table's address: the same arithmetic (tests/chicxulub-light.mjs runs it back). */
export const LIGHT_GLSL = /* glsl */`
const float LT_DAY = ${f(DAY)};
const float LT_FLOOR = ${f(FLOOR)};
const float LT_FLAME = ${f(LIGHT.flame)};
float ltBall(float cosT, float s) {
    float q = clamp(s, 0.0, 0.9999); float c = clamp(cosT, -0.9999, 0.9999); if (c >= q) return q * q * c; if (c <= -q) return 0.0;
    float h = 1.0 / (q * q) - 1.0; float k = sqrt(max(1.0 - c * c * (h + 1.0), 0.0));
    return (q * q * (c * acos(clamp(-c * sqrt(h / (1.0 - c * c)), -1.0, 1.0)) - k * sqrt(h)) + atan(k / sqrt(h))) / 3.14159265;
}
float ltApparent(float L) { return L > 1.0 ? LT_FLAME + (1.0 - LT_FLAME) / sqrt(L) : ${f(SM.shadeDim(0))} + ${f(SM.shadeDim(1) - SM.shadeDim(0))} * sqrt(clamp(L, 0.0, 1.0)); }
float ltOpened(float L) { float l = max(L, LT_FLOOR); return l < 1.0 ? ltApparent(l) / l : 1.0; }
float ltClear(vec3 p, vec3 c, float b) {
    vec3 d = c - p; float u = clamp(-dot(p, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
    return u <= 0.0 ? 1.0 : smoothstep(-b * u, 0.0, length(p + u * d) - ${f(R_KM)});
}
float ltHeld(float L, float e) { float x = max(max(L, 0.0) * e - 1.0, 0.0); return (1.0 + x / (1.0 + x / ${f(LIGHT.burn - 1)})) / (1.0 + x); }
float ltRow(float cosAxis) { return sqrt(acos(clamp(cosAxis, -1.0, 1.0)) / 3.14159265); }
`;
