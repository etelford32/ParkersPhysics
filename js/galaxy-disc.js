/**
 * galaxy-disc.js — the Milky Way's face-on LIGHT for galactic-map.html.
 *
 * PURE (no DOM, no three.js). It is a DISPLAY model, not a measurement: the
 * page already places its star particles on a four-arm logarithmic spiral
 * with a bar (buildGalaxy in the page), and this module draws the unresolved
 * light of the same structure — an exponential disc, a bulge, the bar, broad
 * arms with a dust lane on their inner edge, young blue ridges and pink
 * star-forming knots — so the galaxy reads as a galaxy instead of four thin
 * dotted curves on a black disc.
 *
 * ONE geometry: DISC carries the SAME spiral constants the page's particle
 * builders use (R0, pitch, arm starts, the Orion offset that puts arm 2
 * through the Sun, the bar's angle). tests/galaxy-disc.mjs pins them to the
 * page's source text and checks that the Sun sits on the Orion ridge.
 *
 * The GLSL is GENERATED from DISC (GALAXY_DISC_GLSL) — never retype a number
 * into the page's shader. discLight() is its JS twin WITHOUT the noise terms
 * (noise only modulates; it never moves an arm).
 *
 * What is invented and what is not:
 *   - arm positions, pitch, bar angle/length, disc scale length: the page's
 *     model of the Milky Way (literature values, see buildGalaxy);
 *   - arm width, dust-lane depth, clumping, colours, gain: DISPLAY choices.
 * No brightness here is photometry.
 */

export const DISC = Object.freeze({
    R0: 2500,                                   // ly, arm radius at winding 0
    pitchDeg: 13,                               // logarithmic pitch angle
    armStarts: Object.freeze([0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]),
    orionArm: 2,
    // arm 2 passes through the Sun at (26673, 0): see buildGalaxy's proof
    orionOffset: -(Math.PI + 10.252 - 2 * Math.PI),
    sunR: 26673,                                // ly, Sun's galactocentric radius in the scene
    barAngleDeg: 27,
    barHalf: 12500,                             // ly, light e-fold half-length (display)
    barWidth: 2300,                             // ly
    bulgeR: 1500,                               // ly
    discScale: 9500,                            // ly, exponential scale length
    edgeIn: 46000, edgeOut: 54000,              // ly, outer truncation
    armIn: [3500, 9500],                       // ly, arms fade in outside the bar
    armOut: [38000, 50000],                     // ly, and out at the rim
    armWidth: [900, 0.045],                     // ly: w = a + b·r
    // display gains
    gain: Object.freeze({ disc: 0.36, bulge: 1.05, bar: 0.46, arm: 0.75, young: 1.0, hii: 0.6, dust: 0.62 }),
});

const PITCH = Math.tan(DISC.pitchDeg * Math.PI / 180);
const SINP = Math.sin(DISC.pitchDeg * Math.PI / 180);
const TAU = Math.PI * 2;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);

/** Start angle of arm k (the Orion arm carries its offset). */
export function armStart(k) {
    return DISC.armStarts[k] + (k === DISC.orionArm ? DISC.orionOffset : 0);
}

/**
 * Signed perpendicular distance (ly) from (x, z) to arm k's ridge.
 * Positive = OUTSIDE the ridge (larger radius), negative = inside, where the
 * dust lane lies.
 */
export function armDistance(x, z, k) {
    const r = Math.hypot(x, z);
    if (r < 1) return Infinity;
    const th = Math.atan2(z, x);
    const ph = wrap(th - armStart(k) - Math.log(r / DISC.R0) / PITCH);
    return -ph * r * SINP;
}

/** Arm width (ly) at radius r. */
export const armWidth = (r) => DISC.armWidth[0] + DISC.armWidth[1] * r;

/**
 * The model's light at (x, z) without noise: { old, young, dust, hiiRidge }.
 * old/young are display levels before the dust factor; dust is 0..1 opacity.
 */
export function discLight(x, z) {
    const g = DISC.gain;
    const r = Math.hypot(x, z);
    const ba = DISC.barAngleDeg * Math.PI / 180;
    const xb = x * Math.cos(ba) + z * Math.sin(ba);
    const zb = -x * Math.sin(ba) + z * Math.cos(ba);
    const edge = 1 - smooth(DISC.edgeIn, DISC.edgeOut, r);
    const disc = g.disc * Math.exp(-r / DISC.discScale);
    const rb = Math.hypot(xb / 1.3, zb);
    const bulge = g.bulge * Math.exp(-Math.pow(rb / DISC.bulgeR, 0.75));
    const bar = g.bar * Math.exp(-Math.pow(Math.abs(xb) / DISC.barHalf, 3)) * Math.exp(-((zb / DISC.barWidth) ** 2));
    const env = smooth(DISC.armIn[0], DISC.armIn[1], r) * (1 - smooth(DISC.armOut[0], DISC.armOut[1], r));
    const w = armWidth(r);
    let arm = 0, lane = 0, ridge = 0;
    for (let k = 0; k < 4; k++) {
        const d = armDistance(x, z, k);
        const ww = d > 0 ? w * 1.6 : w * 0.7;
        arm += Math.exp(-((d / ww) ** 2));
        lane += Math.exp(-(((d + 0.9 * w) / (0.45 * w)) ** 2));
        ridge += Math.exp(-((d / (0.4 * w)) ** 2));
    }
    const fall = Math.exp(-r / 16000);
    return {
        old: (disc + bulge + bar + 0.35 * g.arm * arm * env * fall) * edge,
        young: g.young * arm * env * fall * edge,
        dust: Math.min(0.85, g.dust * lane * env),
        hiiRidge: ridge * env * edge,
    };
}

const f = (v) => { const s = String(+v.toPrecision(9)); return /[.e]/.test(s) ? s : s + '.0'; };

/**
 * GLSL: vec3 galaxyDiscLight(vec2 p) — p in ly in the disc plane (x, z).
 * Returns display-referred RGB (additive).
 */
export const GALAXY_DISC_GLSL = /* glsl */`
float gdHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.y); }
float gdNoise(vec2 p) {
    vec2 i = floor(p), q = fract(p);
    vec2 u = q * q * (3.0 - 2.0 * q);
    return mix(mix(gdHash(i), gdHash(i + vec2(1.0, 0.0)), u.x),
               mix(gdHash(i + vec2(0.0, 1.0)), gdHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float gdFbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * gdNoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return s / 0.9375;
}
// Round star-forming knots: one candidate per 650 ly cell, a Gaussian blob at
// a hashed centre with a hashed size (value noise drew them as angular chips).
float gdKnots(vec2 p) {
    vec2 q = p / 650.0;
    vec2 c = floor(q);
    float s = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 g = c + vec2(float(i), float(j));
        float h = gdHash(g + 3.7);
        if (h < 0.45) continue;
        vec2 o = vec2(gdHash(g + 11.3), gdHash(g + 27.9));
        float rad = 0.10 + 0.16 * gdHash(g + 51.1);
        vec2 d = q - (g + 0.15 + 0.7 * o);
        s += (0.5 + h) * exp(-dot(d, d) / (rad * rad));
    }
    return s;
}
float gdWrap(float a) { return a - 6.28318531 * floor((a + 3.14159265) / 6.28318531); }
vec3 galaxyDiscLight(vec2 p) {
    float r = length(p);
    if (r < 1.0) r = 1.0;
    float th = atan(p.y, p.x);
    float xb = p.x * ${f(Math.cos(DISC.barAngleDeg * Math.PI / 180))} + p.y * ${f(Math.sin(DISC.barAngleDeg * Math.PI / 180))};
    float zb = -p.x * ${f(Math.sin(DISC.barAngleDeg * Math.PI / 180))} + p.y * ${f(Math.cos(DISC.barAngleDeg * Math.PI / 180))};
    float edge = 1.0 - smoothstep(${f(DISC.edgeIn)}, ${f(DISC.edgeOut)}, r);
    float disc = ${f(DISC.gain.disc)} * exp(-r / ${f(DISC.discScale)});
    float rb = length(vec2(xb / 1.3, zb));
    float bulge = ${f(DISC.gain.bulge)} * exp(-pow(rb / ${f(DISC.bulgeR)}, 0.75));
    float ax = abs(xb) / ${f(DISC.barHalf)};
    float zq = zb / ${f(DISC.barWidth)};
    float bar = ${f(DISC.gain.bar)} * exp(-ax * ax * ax) * exp(-zq * zq);
    float env = smoothstep(${f(DISC.armIn[0])}, ${f(DISC.armIn[1])}, r) * (1.0 - smoothstep(${f(DISC.armOut[0])}, ${f(DISC.armOut[1])}, r));
    float w = ${f(DISC.armWidth[0])} + ${f(DISC.armWidth[1])} * r;
    float wind = log(r / ${f(DISC.R0)}) / ${f(PITCH)};
    float arm = 0.0, lane = 0.0, ridge = 0.0;
    for (int k = 0; k < 4; k++) {
        float st = float(k) * 1.57079633 + (k == ${DISC.orionArm} ? ${f(DISC.orionOffset)} : 0.0);
        float d = -gdWrap(th - st - wind) * r * ${f(SINP)};
        float ww = d > 0.0 ? w * 1.6 : w * 0.7;
        float a = d / ww;
        arm += exp(-a * a);
        float l = (d + 0.9 * w) / (0.45 * w);
        lane += exp(-l * l);
        float g = d / (0.4 * w);
        ridge += exp(-g * g);
    }
    float fall = exp(-r / 16000.0);
    // clumping: modulates, never moves an arm
    float n1 = gdFbm(p / 3200.0 + 11.0);
    float n2 = gdFbm(p / 1300.0 + 43.0);
    float armC = arm * (0.45 + 1.1 * n1);
    float old = (disc * (0.8 + 0.4 * n1) + bulge + bar + 0.35 * ${f(DISC.gain.arm)} * armC * env * fall) * edge;
    float young = ${f(DISC.gain.young)} * armC * (0.5 + n2) * env * fall * edge;
    float floc = smoothstep(0.55, 0.82, n2) * 0.26 * smoothstep(3000.0, 9000.0, r) * edge;
    float dust = clamp(${f(DISC.gain.dust)} * lane * (0.35 + 1.1 * n2) * env + floc, 0.0, 0.85);
    float hii = ${f(DISC.gain.hii)} * ridge * env * edge * (0.4 + 0.6 * fall) * gdKnots(p) * smoothstep(0.30, 0.55, n1) * 1.6;
    float T = 1.0 - dust;
    vec3 col = T * (old * vec3(1.0, 0.78, 0.52) + young * vec3(0.42, 0.64, 1.0));
    col += sqrt(T) * hii * vec3(1.0, 0.34, 0.55);
    return col;
}
`;
