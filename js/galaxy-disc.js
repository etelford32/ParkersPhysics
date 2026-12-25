/**
 * galaxy-disc.js — the Milky Way's unresolved LIGHT for galactic-map.html.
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
 * The light is a VOLUME (galaxyDiscVolume): the plane terms (gdPlane, the
 * one law) given vertical profiles and looked through along each view ray,
 * so the same model draws the face-on spiral and the edge-on band with its
 * dust lane. Every vertical profile is normalised: straight down, the volume
 * returns the plane terms. galaxyDiscLight is the older flat sheet, kept as
 * the page's A/B.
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
    // vertical structure (ly). Scale heights are the page's own disc model
    // (thin ~350, thick ~1,400 in buildGalaxy), the rest DISPLAY choices.
    vertical: Object.freeze({
        half: 9000, thinHalf: 2600,          // march bounds (the bulge's light is tapered to `half` over its last 40 %)
        young: 350, old: 900, hii: 260,      // exponential scale heights
        dust: 280, dustGain: 1.6,            // dust layer sigma; face-on opacity gain
        dustBase: 0.30, dustBaseScale: 20000, // smooth mid-plane dust between the arms
        bar: 700, peanut: 0.8,               // bar height and its growth toward the ends
        bulgeQ: 0.7, coreReach: 16000,       // bulge flattening; core march half-length
    }),
    // display gains
    gain: Object.freeze({ disc: 0.36, bulge: 1.05, bar: 0.46, arm: 0.75, young: 1.0, hii: 0.6, dust: 0.62 }),
});

const PITCH = Math.tan(DISC.pitchDeg * Math.PI / 180);
const SINP = Math.sin(DISC.pitchDeg * Math.PI / 180);
const TAU = Math.PI * 2;
const V = DISC.vertical;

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
// The disc-plane terms at p (ly): smooth old disc, bar (face-on surface
// brightness), old arm light, young arm light, face-on dust opacity 0..0.85,
// star-forming knots. Everything below reads these; nothing else holds the law.
void gdPlane(vec2 p, out float disc, out float bar, out float oldArm, out float young, out float dust, out float hii) {
    float r = length(p);
    if (r < 1.0) r = 1.0;
    float th = atan(p.y, p.x);
    float xb = p.x * ${f(Math.cos(DISC.barAngleDeg * Math.PI / 180))} + p.y * ${f(Math.sin(DISC.barAngleDeg * Math.PI / 180))};
    float zb = -p.x * ${f(Math.sin(DISC.barAngleDeg * Math.PI / 180))} + p.y * ${f(Math.cos(DISC.barAngleDeg * Math.PI / 180))};
    float edge = 1.0 - smoothstep(${f(DISC.edgeIn)}, ${f(DISC.edgeOut)}, r);
    float ax = abs(xb) / ${f(DISC.barHalf)};
    float zq = zb / ${f(DISC.barWidth)};
    bar = ${f(DISC.gain.bar)} * exp(-ax * ax * ax) * exp(-zq * zq) * edge;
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
    disc = ${f(DISC.gain.disc)} * exp(-r / ${f(DISC.discScale)}) * (0.8 + 0.4 * n1) * edge;
    oldArm = 0.35 * ${f(DISC.gain.arm)} * armC * env * fall * edge;
    young = ${f(DISC.gain.young)} * armC * (0.5 + n2) * env * fall * edge;
    float floc = smoothstep(0.55, 0.82, n2) * 0.26 * smoothstep(3000.0, 9000.0, r) * edge;
    dust = clamp(${f(DISC.gain.dust)} * lane * (0.35 + 1.1 * n2) * env + floc, 0.0, 0.85);
    hii = ${f(DISC.gain.hii)} * ridge * env * edge * (0.4 + 0.6 * fall) * gdKnots(p) * smoothstep(0.30, 0.55, n1) * 1.6;
}
vec2 gdBarFrame(vec2 p) {
    return vec2(p.x * ${f(Math.cos(DISC.barAngleDeg * Math.PI / 180))} + p.y * ${f(Math.sin(DISC.barAngleDeg * Math.PI / 180))},
               -p.x * ${f(Math.sin(DISC.barAngleDeg * Math.PI / 180))} + p.y * ${f(Math.cos(DISC.barAngleDeg * Math.PI / 180))});
}
const vec3 GD_OLD = vec3(1.0, 0.78, 0.52);
const vec3 GD_YOUNG = vec3(0.42, 0.64, 1.0);
const vec3 GD_HII = vec3(1.0, 0.34, 0.55);
// The face-on sheet picture: the A/B of the volume below.
vec3 galaxyDiscLight(vec2 p) {
    float disc, bar, oldArm, young, dust, hii;
    gdPlane(p, disc, bar, oldArm, young, dust, hii);
    vec2 b = gdBarFrame(p);
    float bulge = ${f(DISC.gain.bulge)} * exp(-pow(length(vec2(b.x / 1.3, b.y)) / ${f(DISC.bulgeR)}, 0.75))
                * (1.0 - smoothstep(${f(DISC.edgeIn)}, ${f(DISC.edgeOut)}, length(p)));
    float T = 1.0 - dust;
    vec3 col = T * ((disc + bulge + bar + oldArm) * GD_OLD + young * GD_YOUNG);
    col += sqrt(T) * hii * GD_HII;
    return col;
}
bool gdSlab(float y0, float dy, float h, inout float t0, inout float t1) {
    if (abs(dy) < 1e-6) return abs(y0) < h;
    float a = (-h - y0) / dy, b = (h - y0) / dy;
    t0 = max(t0, min(a, b)); t1 = min(t1, max(a, b));
    return t1 > t0;
}
// THE VOLUME. The same plane terms given a thickness, seen along a ray
// (origin ro, unit direction rd, ly; y = galactic north):
//   young arms    exp(-|y|/${f(V.young)}),  old disc and old arms exp(-|y|/${f(V.old)}),
//   knots         exp(-|y|/${f(V.hii)}),    dust a Gaussian layer of sigma ${f(V.dust)},
//   bar           a Gaussian whose height grows toward its ends (the peanut),
//   bulge         a 3-D spheroid flattened to ${f(V.bulgeQ)}.
// Each vertical profile is normalised, so looking straight down returns the
// plane terms; from the side the path is long and the dust layer is a lane.
// Two marches: 'thin' through |y| < ${f(V.thinHalf)} (arms, disc, dust), and
// 'core' about the ray's closest approach to the centre (bar, bulge) with
// samples packed toward it. jit in [0, 1) offsets the thin samples; dustK
// scales the dust (1 = the model; 0 is the gates' no-dust control).
vec3 galaxyDiscVolume(vec3 ro, vec3 rd, float jit, int thinSteps, int coreSteps, float dustK) {
    float R = ${f(DISC.edgeOut)};
    float t0 = 0.0, t1 = 1.0e9;
    float a = dot(rd.xz, rd.xz);
    if (a > 1.0e-10) {
        float b = dot(ro.xz, rd.xz);
        float q = b * b - a * (dot(ro.xz, ro.xz) - R * R);
        if (q <= 0.0) return vec3(0.0);
        float sq = sqrt(q);
        t0 = max(t0, (-b - sq) / a); t1 = min(t1, (-b + sq) / a);
    } else if (dot(ro.xz, ro.xz) > R * R) return vec3(0.0);
    if (!gdSlab(ro.y, rd.y, ${f(V.half)}, t0, t1)) return vec3(0.0);
    float ta = t0, tb = t1;
    vec3 col = vec3(0.0);
    float T = 1.0;
    if (gdSlab(ro.y, rd.y, ${f(V.thinHalf)}, ta, tb)) {
        float ds = (tb - ta) / float(thinSteps);
        // knots are 650 ly cells: a step longer than that along the plane
        // samples them at random (pink streaks), so they fade out instead
        float knotW = clamp(520.0 / max(ds * length(rd.xz), 1.0), 0.0, 1.0);
        for (int i = 0; i < 32; i++) {
            if (i >= thinSteps) break;
            vec3 x = ro + rd * (ta + (float(i) + jit) * ds);
            float disc, bar, oldArm, young, dust, hii;
            gdPlane(x.xz, disc, bar, oldArm, young, dust, hii);
            float ay = abs(x.y);
            // the march stops at thinHalf: taper to it, or a camera inside the
            // disc sees that bound as a hard horizon line (costs the old disc's
            // far tail, ~10 % of its face-on light)
            float cut = 1.0 - smoothstep(${f(0.62 * V.thinHalf)}, ${f(V.thinHalf)}, ay);
            vec3 e = (disc + oldArm) * exp(-ay / ${f(V.old)}) / ${f(2 * V.old)} * GD_OLD
                   + young * exp(-ay / ${f(V.young)}) / ${f(2 * V.young)} * GD_YOUNG
                   + knotW * hii * exp(-ay / ${f(V.hii)}) / ${f(2 * V.hii)} * GD_HII;
            float rr = length(x.xz);
            float tau = -log(1.0 - dust) * ${f(V.dustGain)}
                      + ${f(V.dustBase)} * exp(-rr / ${f(V.dustBaseScale)}) * smoothstep(2500.0, 7000.0, rr);
            float yd = x.y / ${f(V.dust)};
            float k = dustK * tau * exp(-yd * yd) / ${f(V.dust * Math.sqrt(Math.PI))} * ds;
            float dT = exp(-k);
            col += T * e * cut * ds * (k > 1.0e-4 ? (1.0 - dT) / k : 1.0);
            T *= dT;
        }
    } else { ta = t1; tb = t1; }
    // bar + bulge, packed toward the closest approach to the centre
    float tc = -dot(ro, rd);
    float L = ${f(V.coreReach)};
    for (int i = 0; i < 24; i++) {
        if (i >= coreSteps) break;
        float u = (float(i) + 0.5) / float(coreSteps) * 2.0 - 1.0;
        float t = tc + L * u * abs(u);
        if (t < t0 || t > t1) continue;
        float dt = 4.0 * L * abs(u) / float(coreSteps);
        vec3 x = ro + rd * t;
        vec2 b = gdBarFrame(x.xz);
        float m = length(vec3(b.x / 1.3, b.y, x.y / ${f(V.bulgeQ)}));
        float bulge = ${f(DISC.gain.bulge)} * exp(-pow(m / ${f(DISC.bulgeR)}, 0.75)) / ${f(V.bulgeQ * DISC.bulgeR * 2.38)};
        float ax = abs(b.x) / ${f(DISC.barHalf)};
        float zq = b.y / ${f(DISC.barWidth)};
        float sb = ${f(V.bar)} * (0.7 + ${f(V.peanut)} * pow(min(ax, 1.0), 1.4));
        float yb = x.y / sb;
        float bar = ${f(DISC.gain.bar)} * exp(-ax * ax * ax) * exp(-zq * zq) * exp(-yb * yb) / (sb * 1.7724539);
        float behind = tb > ta ? clamp((t - ta) / (tb - ta), 0.0, 1.0) : 1.0;
        // Taper to the box's top and bottom: a camera AT the bound (5,000 ly
        // up, when the bound was there) saw the bulge's light stop on a hard
        // horizontal line — nothing above the horizon, a long bright path
        // just below it.
        float cutC = 1.0 - smoothstep(${f(V.half * 0.6)}, ${f(V.half)}, abs(x.y));
        col += mix(1.0, T, behind) * (bulge + bar) * cutC * dt * GD_OLD;
    }
    return col;
}
`;
