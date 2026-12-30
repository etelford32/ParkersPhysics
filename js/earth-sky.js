/**
 * earth-sky.js — the sky and the haze seen from INSIDE the atmosphere
 * (EarthView, plan 4.1). PURE: no DOM, no three.js; node-gated by
 * tests/earth-sky.mjs, mirrored in GLSL by EARTH_SKY_GLSL below.
 *
 * WHY. EarthView's surface lighting (js/earth-surface-light.js) was written
 * for a camera in ORBIT: the haze over a ground point is the slant column
 * from the top of the atmosphere (Kasten–Young air mass of the view angle AT
 * THE GROUND) minus the vertical column the map already contains. A camera
 * 2.5 km up looking at a ridge 5 km away sees the ground at a grazing angle,
 * so that rule gave it the haze of a 38-air-mass limb path — the terrain
 * vanished into a uniform sheet (measured: with a 5° Sun in front, no terrain
 * at all) — and the sky above the horizon was black space with stars.
 *
 * ONE MODEL, THE SURFACE MODEL'S OWN COLUMN. The atmosphere here is the
 * surface model's: Rayleigh with SURFACE_LIGHT.tauR, grey aerosol tauA,
 * ozone tauO3, the same Henyey–Greenstein aerosol phase and the same skylight
 * irradiance. Only the vertical STRUCTURE is added (scale heights 8 km and
 * 1.2 km, ozone in a 15–40 km layer), and every vertical column integrates
 * back to the surface model's optical depth (gated). Positions are real km,
 * Earth-centred; the Earth is the page's 6371 km sphere.
 *
 *   • OPTICAL DEPTH along any straight segment in CLOSED FORM: each
 *     exponential species through the Chapman function, evaluated as
 *     √(πX/2)·erfcx(μ√(X/2)) (the large-X asymptote, exact to O(1/X)) with
 *     erfcx by a two-parameter rational fit (Ren & MacKenzie's form,
 *     coefficients FITTED here: 0.29 % worst over x ≥ 0) — together within
 *     0.3 % of quadrature at every elevation for X = R/H of both species
 *     (gated). A segment is the difference of two rays to infinity, split at
 *     the tangent point when the chord dips below both ends. Ozone takes its
 *     column change × the slant through a shell at 25 km.
 *   • SKY = single scattering marched along the view ray (sun transmittance
 *     at every sample in closed form, Earth's shadow on the sample included)
 *     + an isotropic second order lit by the surface model's OWN skylight
 *     irradiance (0.5·β_s·E_sky, the upper hemisphere's share). Ground
 *     reflection is not modelled.
 *   • HAZE IN FRONT OF THE GROUND = the SAME march, stopped at the ground
 *     point — so a distant ridge fades into exactly the sky at its horizon.
 *     The imagery and maps are kept as the surface model keeps them: what a
 *     camera straight above would see. Only the EXCESS over the vertical
 *     column from the ground up to the camera's height is added: the
 *     transmittance exp(−(τ_seg − τ_vert)) and the in-scatter × the excess
 *     share (1 − τ_vert/τ_seg). Looking straight down the haze is exactly
 *     zero (the Map camera shows the imagery as published); toward the
 *     horizon it grows to the full segment. From above the atmosphere
 *     τ_vert is the whole column — the orbit rule — and the page blends to
 *     the unchanged orbit path over 60–100 km (EARTH_SKY.blendKm).
 *
 * Units are the surface model's: linear light with the zenith beam at the
 * ground = 1, radiance as π·L/E₀ (a Lambert surface under an overhead Sun
 * outputs its albedo). Approximations, stated: single + isotropic second
 * order, one aerosol type, no ground bounce, a smooth sphere (the drawn
 * relief only enters through the ground point's height), no refraction.
 */

import { SURFACE_LIGHT } from './earth-surface-light.js';
import { R_EARTH_KM } from './atmo-scale.js';

const S = SURFACE_LIGHT;

export const EARTH_SKY = Object.freeze({
    R: R_EARTH_KM,
    top: 100,                // km: the march's outer shell (Rayleigh e^-12.5 there)
    HR: 8.0,                 // km, Rayleigh scale height
    HA: 1.2,                 // km, aerosol scale height
    o3Lo: 12, o3Hi: 42,      // km, ozone layer: a raised cosine between, peak 27 km (see ozoneFraction)
    o3Shell: 25,             // km, the shell whose slant gives ozone its air mass
    erfcxA: 0.34,            // erfcx(x) ≈ 1/(√π((1−a)x + a√(x²+b))), fitted here
    erfcxB: 2.74,
    sunRadDeg: 0.267,        // the Sun's angular radius: Earth's-shadow edge width
    skySteps: 24,            // view-ray samples for the sky
    groundSteps: 8,          // … and for the haze in front of the ground
    msGain: 0.5,             // isotropic 2nd order: β_s × E_sky × the upper hemisphere's share
    blendKm: Object.freeze([60, 100]),   // camera altitude: inside path → orbit path
});

const K = EARTH_SKY;
// Sea-level extinction coefficients per km, derived from the surface model's
// vertical optical depths (so the vertical column IS the surface model's).
export const BETA_R = Object.freeze(S.tauR.map((t) => t / K.HR));
export const BETA_A = S.tauA / K.HA;
export const TAU_O3 = S.tauO3;

const SQRT_PI = Math.sqrt(Math.PI);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.sqrt(dot(a, a));

/** erfcx(x) = exp(x²)·erfc(x), x ≥ 0 (rational fit, 0.29 % worst). */
export function erfcx(x) {
    return 1 / (SQRT_PI * ((1 - K.erfcxA) * x + K.erfcxA * Math.sqrt(x * x + K.erfcxB)));
}

/** Chapman function Ch(X, μ) for μ ≥ 0: column along the ray ÷ vertical column. */
export function chapmanUp(X, mu) {
    return Math.sqrt(Math.PI * X / 2) * erfcx(mu * Math.sqrt(X / 2));
}

/**
 * ∫ exp(−(r(s) − R)/H) ds from radius r along cosine μ to infinity, in km.
 * Below the horizon (μ < 0) the ray passes a tangent point and climbs again:
 * twice the horizontal ray from there minus the upward ray from r. A ray that
 * meets the ground is NOT clipped here (callers decide what the ground does).
 */
export function columnToInfinity(r, mu, H) {
    const X = r / H;
    const rho = Math.exp(-(r - K.R) / H);
    if (mu >= 0) return H * rho * chapmanUp(X, mu);
    const s2 = 1 - mu * mu;
    const rt = r * Math.sqrt(s2);
    const rhoT = Math.exp(Math.min(-(rt - K.R) / H, 40));
    return H * (2 * rhoT * chapmanUp(rt / H, 0) - rho * chapmanUp(X, -mu));
}

/**
 * Ozone column above altitude h (km), as a fraction of the total: the integral
 * of ozoneDensity. The layer has no hard edge. As a slab (until 2026-12-28) a
 * sight line grazing its lower face met a step the march's samples either
 * caught or missed, which drew a thin cyan line along the limb.
 */
export function ozoneFraction(hKm) {
    const u = clamp((K.o3Hi - hKm) / (K.o3Hi - K.o3Lo), 0, 1);
    return u - Math.sin(2 * Math.PI * u) / (2 * Math.PI);
}
/** Ozone per km at altitude h, as a fraction of the total column. */
export function ozoneDensity(hKm) {
    const u = clamp((K.o3Hi - hKm) / (K.o3Hi - K.o3Lo), 0, 1);
    return (1 - Math.cos(2 * Math.PI * u)) / (K.o3Hi - K.o3Lo);
}

/** Slant factor through the ozone shell for a ray at radius r, cosine μ. */
export function ozoneSlant(r, mu) {
    const rs = K.R + K.o3Shell;
    const q = (r / rs) * (r / rs) * (1 - mu * mu);
    return 1 / Math.sqrt(Math.max(1 - Math.min(q, 0.999), 1e-3));
}

/** Per-species optical depth along a ray from p (km, Earth-centred) along unit d to infinity. */
export function tauToInfinity(p, d) {
    const r = len(p), mu = dot(p, d) / r;
    const cR = columnToInfinity(r, mu, K.HR), cA = columnToInfinity(r, mu, K.HA);
    const o = ozoneFraction(r - K.R) * ozoneSlant(r, mu);
    return [0, 1, 2].map((c) => BETA_R[c] * cR + BETA_A * cA + TAU_O3[c] * o);
}

/**
 * Optical depth between two points (km, Earth-centred), closed form: the
 * difference of two rays to infinity along the chord, with the lower end as
 * the start; split at the tangent point when the chord dips below both ends.
 */
export function segmentColumn(p0, p1, H) {
    const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const L = len(d);
    if (L < 1e-9) return 0;
    const u = d.map((x) => x / L);
    const r0 = len(p0), r1 = len(p1);
    // orient lo → hi
    let lo = p0, hi = p1, dir = u, rLo = r0, rHi = r1;
    if (r1 < r0) { lo = p1; hi = p0; dir = u.map((x) => -x); rLo = r1; rHi = r0; }
    const muLo = dot(lo, dir) / rLo, muHi = dot(hi, dir) / rHi;
    if (muLo >= 0) return columnToInfinity(rLo, muLo, H) - columnToInfinity(rHi, muHi, H);
    // dips below lo: tangent between the ends
    const s2 = 1 - muLo * muLo, rt = rLo * Math.sqrt(s2);
    const rhoT = Math.exp(Math.min(-(rt - K.R) / H, 40));
    const twoHoriz = 2 * H * rhoT * chapmanUp(rt / H, 0);
    return twoHoriz - columnToInfinity(rHi, muHi, H) - columnToInfinity(rLo, -muLo, H);
}

/** Per-channel optical depth between two points. */
export function tauSegment(p0, p1) {
    const cR = segmentColumn(p0, p1, K.HR), cA = segmentColumn(p0, p1, K.HA);
    const h0 = len(p0) - K.R, h1 = len(p1) - K.R;
    const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const L = len(d) || 1;
    const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
    const mu = Math.abs(dot(mid, d)) / (len(mid) * L);
    const o = Math.abs(ozoneFraction(h0) - ozoneFraction(h1)) * ozoneSlant(len(mid), mu);
    return [0, 1, 2].map((c) => BETA_R[c] * cR + BETA_A * cA + TAU_O3[c] * o);
}

/** Vertical column above sea level per channel (the surface model's τ_ext). */
export const TAU_COLUMN = Object.freeze([0, 1, 2].map((c) => S.tauR[c] + S.tauA + S.tauO3[c]));

/**
 * Sunlight reaching a point, RELATIVE to the zenith beam at the ground (the
 * surface model's unit), with the Earth's shadow: zero once the Sun is a
 * disc-width below the point's geometric horizon.
 */
export function sunTransmittance(p, L) {
    const r = len(p), mu = dot(p, L) / r;
    const muH = -Math.sqrt(Math.max(1 - (K.R / r) * (K.R / r), 0));
    const w = K.sunRadDeg * Math.PI / 180;
    const vis = smoothstep(muH - w, muH + w, mu);
    if (vis <= 0) return [0, 0, 0];
    const t = tauToInfinity(p, L);
    return t.map((tc, c) => vis * Math.exp(-(tc - TAU_COLUMN[c])));
}

/** Skylight irradiance relative to the zenith beam (the surface model's term). */
export function skyIrradiance(muS) {
    const k = smoothstep(S.skyMu[0], S.skyMu[1], muS);
    return S.sky.map((v) => v * k);
}

export function rayleighPhase(c) { return 0.75 * (1 + c * c); }
export function aerosolPhase(c) {
    const g = S.gAer;
    return Math.min((1 - g * g) / Math.pow(1 + g * g - 2 * g * c, 1.5), S.aerPhaseMax);
}

/** Distance along unit d from p to the sphere of radius rs (exit if inside), or −1. */
export function raySphere(p, d, rs) {
    const b = dot(p, d), c = dot(p, p) - rs * rs;
    const disc = b * b - c;
    if (disc < 0) return -1;
    const s = Math.sqrt(disc);
    if (c < 0) return -b + s;           // inside: the far root
    const t = -b - s;
    return t >= 0 ? t : -1;
}
/** Where a ray leaves a sphere it starts in or ON (−1 when it misses): the far crossing, whatever rounding says about the start. */
export function raySphereFar(p, d, rs) {
    const b = dot(p, d), disc = b * b - (dot(p, p) - rs * rs);
    return disc < 0 ? -1 : -b + Math.sqrt(disc);
}

/**
 * The in-scatter and transmittance along the view ray from the camera c
 * (km) in unit direction d, over [0, tEnd]. Samples are midpoints of a
 * quadratic grid that crowds them toward the LOWER end (where the air is).
 * Returns { S: [r,g,b], T: [r,g,b] } with T the closed-form segment
 * transmittance and S the marched in-scatter.
 * through: the ray comes in from space and goes out again. Its lowest point is
 * its middle, so the grid crowds there. (Its two ends are equally high: picking
 * the lower one was left to rounding, which drew a dotted line round the limb.)
 */
export function marchSegment(c, d, tEnd, L, n, through = false) {
    const cosT = dot(d, L);
    const pR = rayleighPhase(cosT), pA = aerosolPhase(cosT);
    const pEnd = [c[0] + d[0] * tEnd, c[1] + d[1] * tEnd, c[2] + d[2] * tEnd];
    const downhill = len(pEnd) < len(c);
    const Sacc = [0, 0, 0];
    const tau = [0, 0, 0];
    let tPrev = 0;
    for (let k = 0; k < n; k++) {
        const u1 = (k + 1) / n;
        const m1 = 2 * u1 - 1;
        const t1 = through ? 0.5 * tEnd * (1 + m1 * Math.abs(m1))
            : downhill ? tEnd * (1 - (1 - u1) * (1 - u1)) : tEnd * u1 * u1;
        const tm = 0.5 * (tPrev + t1), dt = t1 - tPrev;
        const p = [c[0] + d[0] * tm, c[1] + d[1] * tm, c[2] + d[2] * tm];
        const h = len(p) - K.R;
        const dR = Math.exp(-h / K.HR), dA = Math.exp(-h / K.HA);
        const oz = ozoneDensity(h);
        const sun = sunTransmittance(p, L);
        const muS = dot(p, L) / len(p);
        const E = skyIrradiance(muS);
        for (let ch = 0; ch < 3; ch++) {
            const bR = BETA_R[ch] * dR, bA = BETA_A * dA;
            const ext = bR + bA + TAU_O3[ch] * oz;
            // transmittance to the sample's midpoint (accumulated half-step)
            const tCam = Math.exp(-(tau[ch] + 0.5 * ext * dt));
            const J = 0.25 * (bR * pR + bA * pA) * sun[ch] + K.msGain * (bR + bA) * E[ch];
            Sacc[ch] += J * tCam * dt;
            tau[ch] += ext * dt;
        }
        tPrev = t1;
    }
    const T = tauSegment(c, pEnd).map((t) => Math.exp(-t));
    return { S: Sacc, T, tau: tauSegment(c, pEnd) };
}

/** Sky radiance seen from camera c (km) in unit direction d (the ground blocks to black). */
export function skyRadiance(c, d, L, n = K.skySteps) {
    const rTop = K.R + K.top;
    let start = c, tIn = 0;
    if (len(c) > rTop) {
        tIn = raySphere(c, d, rTop);
        if (tIn < 0) return { S: [0, 0, 0], T: [1, 1, 1] };
        start = [c[0] + d[0] * tIn, c[1] + d[1] * tIn, c[2] + d[2] * tIn];
    }
    // Both ends are measured from the CAMERA. Measured from the entry point,
    // which lies on the shell, rounding decides whether the ray starts inside
    // it: in float32 half the pixels of the limb came out black (2026-12-27).
    const tG = raySphere(c, d, K.R);
    const tEnd = (tG > 0 ? tG : raySphereFar(c, d, rTop)) - tIn;
    return marchSegment(start, d, Math.max(tEnd, 0), L, n, tIn > 0 && tG <= 0);
}

/**
 * The haze in front of a ground point P seen from the camera c (both km,
 * Earth-centred): the march stopped at P, kept only in EXCESS of the vertical
 * column from P up to the camera's height (see the header). Returns the
 * factor the ground is multiplied by (T) and the light added (S).
 */
export function groundHaze(c, P, L, n = K.groundSteps) {
    const d0 = [P[0] - c[0], P[1] - c[1], P[2] - c[2]];
    const dist = len(d0);
    if (dist < 1e-9) return { T: [1, 1, 1], S: [0, 0, 0], k: [0, 0, 0] };
    const d = d0.map((x) => x / dist);
    const seg = marchSegment(c, d, dist, L, n);
    const rP = len(P), rC = Math.max(len(c), rP);
    const above = P.map((x) => x * rC / rP);
    const tv = tauSegment(P, above);
    const T = [], Sx = [], kx = [];
    for (let ch = 0; ch < 3; ch++) {
        const ex = Math.max(seg.tau[ch] - tv[ch], 0);
        const k = seg.tau[ch] > 1e-12 ? ex / seg.tau[ch] : 0;
        T.push(Math.exp(-ex));
        Sx.push(seg.S[ch] * k);
        kx.push(k);
    }
    return { T, S: Sx, k: kx, tauSeg: seg.tau, tauVert: tv };
}

/** Weight of the inside path at camera altitude hKm (1 low, 0 above blendKm[1]). */
export function insideWeight(hKm) {
    return 1 - smoothstep(K.blendKm[0], K.blendKm[1], hKm);
}

// ═══════════════════════════════════════════════════════════════════════════
//  GLSL MIRROR — prepended where needed (the sky pass, EARTH_FRAG's physical
//  path). Names es* / ES_*. Positions in km, Earth-centred. Scalar code only,
//  so the node gate can transliterate it. NO BACKTICKS in here.
// ═══════════════════════════════════════════════════════════════════════════
const f = (x) => Number(x).toFixed(8);
const v3 = (a) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

export const EARTH_SKY_GLSL = /* glsl */`
const float ES_R      = ${f(K.R)};
const float ES_TOP    = ${f(K.top)};
const float ES_HR     = ${f(K.HR)};
const float ES_HA     = ${f(K.HA)};
const float ES_O3_LO  = ${f(K.o3Lo)};
const float ES_O3_HI  = ${f(K.o3Hi)};
const float ES_O3_SHELL = ${f(K.o3Shell)};
const float ES_EA     = ${f(K.erfcxA)};
const float ES_EB     = ${f(K.erfcxB)};
const float ES_SUN_RAD = ${f(K.sunRadDeg * Math.PI / 180)};
const float ES_MS     = ${f(K.msGain)};
const int   ES_GROUND_STEPS = ${K.groundSteps};
const int   ES_SKY_STEPS    = ${K.skySteps};
const vec3  ES_BETA_R = ${v3(BETA_R)};
const float ES_BETA_A = ${f(BETA_A)};
const vec3  ES_TAU_O3 = ${v3(TAU_O3)};
const vec3  ES_TAU_COL = ${v3(TAU_COLUMN)};
const vec3  ES_SKY    = ${v3(S.sky)};
const vec2  ES_SKY_MU = vec2(${f(S.skyMu[0])}, ${f(S.skyMu[1])});
const float ES_G_AER  = ${f(S.gAer)};
const float ES_AER_PMAX = ${f(S.aerPhaseMax)};

float esErfcx(float x) {
    return 1.0 / (1.7724538509 * ((1.0 - ES_EA) * x + ES_EA * sqrt(x * x + ES_EB)));
}
float esChapmanUp(float X, float mu) {
    return sqrt(1.5707963268 * X) * esErfcx(mu * sqrt(0.5 * X));
}
float esColumnInf(float r, float mu, float H) {
    float rho = exp(-(r - ES_R) / H);
    if (mu >= 0.0) return H * rho * esChapmanUp(r / H, mu);
    float rt = r * sqrt(1.0 - mu * mu);
    float rhoT = exp(min(-(rt - ES_R) / H, 40.0));
    return H * (2.0 * rhoT * esChapmanUp(rt / H, 0.0) - rho * esChapmanUp(r / H, -mu));
}
float esSegColumn(vec3 p0, vec3 p1, float H) {
    vec3 d = p1 - p0;
    float L = length(d);
    if (L < 1e-6) return 0.0;
    vec3 u = d / L;
    float r0 = length(p0);
    float r1 = length(p1);
    vec3 lo = p0;
    vec3 hi = p1;
    float rLo = r0;
    float rHi = r1;
    if (r1 < r0) { lo = p1; hi = p0; u = -u; rLo = r1; rHi = r0; }
    float muLo = dot(lo, u) / rLo;
    float muHi = dot(hi, u) / rHi;
    if (muLo >= 0.0) return esColumnInf(rLo, muLo, H) - esColumnInf(rHi, muHi, H);
    float rt = rLo * sqrt(1.0 - muLo * muLo);
    float twoH = 2.0 * H * exp(min(-(rt - ES_R) / H, 40.0)) * esChapmanUp(rt / H, 0.0);
    return twoH - esColumnInf(rHi, muHi, H) - esColumnInf(rLo, -muLo, H);
}
float esOzoneFrac(float h) {
    float u = clamp((ES_O3_HI - h) / (ES_O3_HI - ES_O3_LO), 0.0, 1.0);
    return u - sin(6.2831853 * u) / 6.2831853;
}
float esOzoneDens(float h) {
    float u = clamp((ES_O3_HI - h) / (ES_O3_HI - ES_O3_LO), 0.0, 1.0);
    return (1.0 - cos(6.2831853 * u)) / (ES_O3_HI - ES_O3_LO);
}
float esOzoneSlant(float r, float mu) {
    float rs = ES_R + ES_O3_SHELL;
    float q = (r / rs) * (r / rs) * (1.0 - mu * mu);
    return 1.0 / sqrt(max(1.0 - min(q, 0.999), 1e-3));
}
vec3 esTauSegment(vec3 p0, vec3 p1) {
    float cR = esSegColumn(p0, p1, ES_HR);
    float cA = esSegColumn(p0, p1, ES_HA);
    vec3 d = p1 - p0;
    float L = max(length(d), 1e-6);
    vec3 mid = 0.5 * (p0 + p1);
    float mu = abs(dot(mid, d)) / (length(mid) * L);
    float o = abs(esOzoneFrac(length(p0) - ES_R) - esOzoneFrac(length(p1) - ES_R)) * esOzoneSlant(length(mid), mu);
    return ES_BETA_R * cR + vec3(ES_BETA_A * cA) + ES_TAU_O3 * o;
}
vec3 esSunTrans(vec3 p, vec3 L) {
    float r = length(p);
    float mu = dot(p, L) / r;
    float muH = -sqrt(max(1.0 - (ES_R / r) * (ES_R / r), 0.0));
    float vis = smoothstep(muH - ES_SUN_RAD, muH + ES_SUN_RAD, mu);
    if (vis <= 0.0) return vec3(0.0);
    float cR = esColumnInf(r, mu, ES_HR);
    float cA = esColumnInf(r, mu, ES_HA);
    float o = esOzoneFrac(r - ES_R) * esOzoneSlant(r, mu);
    vec3 tau = ES_BETA_R * cR + vec3(ES_BETA_A * cA) + ES_TAU_O3 * o;
    return vis * exp(-(tau - ES_TAU_COL));
}
float esRayleighPhase(float c) { return 0.75 * (1.0 + c * c); }
float esAerosolPhase(float c) {
    float g = ES_G_AER;
    return min((1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5), ES_AER_PMAX);
}
// The in-scatter along [0, tEnd] from c in unit direction d (km).
vec3 esMarchG(vec3 c, vec3 d, float tEnd, vec3 L, int n, bool through) {
    float cosT = dot(d, L);
    float pR = esRayleighPhase(cosT);
    float pA = esAerosolPhase(cosT);
    bool downhill = length(c + d * tEnd) < length(c);
    vec3 S = vec3(0.0);
    vec3 tau = vec3(0.0);
    float tPrev = 0.0;
    float fn = float(n);
    for (int k = 0; k < 32; k++) {
        if (k >= n) break;
        float u1 = float(k + 1) / fn;
        float m1 = 2.0 * u1 - 1.0;
        float t1 = through ? 0.5 * tEnd * (1.0 + m1 * abs(m1))
            : (downhill ? tEnd * (1.0 - (1.0 - u1) * (1.0 - u1)) : tEnd * u1 * u1);
        float tm = 0.5 * (tPrev + t1);
        float dt = t1 - tPrev;
        vec3 p = c + d * tm;
        float r = length(p);
        float h = r - ES_R;
        float dR = exp(-h / ES_HR);
        float dA = exp(-h / ES_HA);
        float oz = esOzoneDens(h);
        vec3 sun = esSunTrans(p, L);
        float muS = dot(p, L) / r;
        vec3 E = ES_SKY * smoothstep(ES_SKY_MU.x, ES_SKY_MU.y, muS);
        vec3 bR = ES_BETA_R * dR;
        float bA = ES_BETA_A * dA;
        vec3 ext = bR + vec3(bA) + ES_TAU_O3 * oz;
        vec3 tCam = exp(-(tau + 0.5 * ext * dt));
        vec3 J = 0.25 * (bR * pR + vec3(bA * pA)) * sun + ES_MS * (bR + vec3(bA)) * E;
        S += J * tCam * dt;
        tau += ext * dt;
        tPrev = t1;
    }
    return S;
}
vec3 esMarch(vec3 c, vec3 d, float tEnd, vec3 L, int n) { return esMarchG(c, d, tEnd, L, n, false); }
float esRaySphere(vec3 p, vec3 d, float rs) {
    float b = dot(p, d);
    float c = dot(p, p) - rs * rs;
    float disc = b * b - c;
    if (disc < 0.0) return -1.0;
    float s = sqrt(disc);
    if (c < 0.0) return -b + s;
    float t = -b - s;
    return t >= 0.0 ? t : -1.0;
}
// Where the ray leaves a sphere it starts in OR ON. A ray that has just been brought to the top of the air stands on that sphere to
// within rounding; asking for the next crossing then answered "here" for half of them, and those pixels had no sky at all.
float esRaySphereFar(vec3 p, vec3 d, float rs) {
    float b = dot(p, d);
    float disc = b * b - (dot(p, p) - rs * rs);
    return disc < 0.0 ? -1.0 : -b + sqrt(disc);
}
// The sky seen from c (km) along d; the ground blocks to black.
vec3 esSky(vec3 c, vec3 d, vec3 L, int n) {
    float rTop = ES_R + ES_TOP;
    vec3 start = c;
    float tIn = 0.0;
    if (length(c) > rTop) {
        tIn = esRaySphere(c, d, rTop);
        if (tIn < 0.0) return vec3(0.0);
        start = c + d * tIn;
    }
    // Both ends from the CAMERA (see skyRadiance): the entry point lies on the
    // shell, and rounding must not decide whether the ray starts inside it.
    float tG = esRaySphere(c, d, ES_R);
    float tEnd = (tG > 0.0 ? tG : esRaySphereFar(c, d, rTop)) - tIn;
    return esMarchG(start, d, max(tEnd, 0.0), L, n, tIn > 0.0 && tG <= 0.0);
}
// The haze in front of ground point P from camera c (km): returns the
// in-scatter in .rgb of S and the ground factor in T (out).
vec3 esGroundHaze(vec3 c, vec3 P, vec3 L, int n, out vec3 T) {
    vec3 d0 = P - c;
    float dist = length(d0);
    T = vec3(1.0);
    if (dist < 1e-4) return vec3(0.0);
    vec3 d = d0 / dist;
    vec3 Sg = esMarch(c, d, dist, L, n);
    vec3 tauSeg = esTauSegment(c, P);
    float rP = length(P);
    float rC = max(length(c), rP);
    vec3 tauV = esTauSegment(P, P * (rC / rP));
    vec3 ex = max(tauSeg - tauV, vec3(0.0));
    T = exp(-ex);
    vec3 k = ex / max(tauSeg, vec3(1e-12));
    return Sg * k;
}
// The same from a camera anywhere: from space the segment starts where the
// sight line enters the air.
vec3 esHazeFrom(vec3 c, vec3 P, vec3 L, int n, out vec3 T) {
    float rTop = ES_R + ES_TOP;
    vec3 start = c;
    if (length(c) > rTop) {
        vec3 d = normalize(P - c);
        float tIn = esRaySphere(c, d, rTop);
        if (tIn > 0.0) start = c + d * tIn;
    }
    return esGroundHaze(start, P, L, n, T);
}
float esInsideWeight(float hKm) {
    return 1.0 - smoothstep(${f(K.blendKm[0])}, ${f(K.blendKm[1])}, hKm);
}
`;

/**
 * The same functions with the planet's radius as a uniform (u_es_r, declared
 * by the shader that uses it), for air drawn stretched: air whose scale
 * heights are ×E around a planet of radius R is, ray for ray, unstretched air
 * around a planet of radius R/E. Positions go in as world position × u_es_r.
 */
export const EARTH_SKY_GLSL_STRETCHED = EARTH_SKY_GLSL.replace(/const float ES_R {6}= [^;]+;/, '#define ES_R u_es_r');
if (EARTH_SKY_GLSL_STRETCHED === EARTH_SKY_GLSL) throw new Error('earth-sky: the planet radius was not found in EARTH_SKY_GLSL');
