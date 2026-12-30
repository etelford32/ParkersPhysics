/**
 * aurora-volume.js — EarthView's aurora as a layer of air that glows, at its real height.
 *
 * EARTHVIEW_VISUALS_PLAN.md Step 6.5. Until 2026-12-29 the oval was paint on one thin shell. This
 * marches each line of sight through the air between 95 and 330 km, so from the side it stands up as
 * curtains, from above it is thin folded arcs, and over the limb it is a band with a green foot and a
 * red top.
 *
 * WHERE IT GLOWS IS NOAA'S. The light over a place is js/ovation-grid.js's display of the OVATION
 * probability there, and the folds are made so that they do not change it: `sheet` and `rays` each
 * average 1 over their period, so a region is as bright as the map says, however it is folded
 * (tests/aurora-volume.mjs). With no map the band is the Kp ring it has always fallen back to.
 *
 * WHAT IS INVENTED: the folds and rays themselves. OVATION is a 1° map of chance; it has no curtains.
 * WHAT IS PHYSICS: the heights. The green line (557.7 nm) peaks near 110 km and thins upward; the red
 * (630 nm) needs thin air and glows from about 200 km up; the violet-pink foot (N₂⁺ and N₂) shows only
 * where the electrons are energetic enough to get below 100 km. Heights from memory (`verified: false`).
 *
 * The homepage's curtains (js/hero-aurora.js) were planned for this. They stand one per azimuth on a
 * ring and are drawn up to a planet's radius high, which is right for its distant view and wrong
 * here, where the camera goes underneath.
 */
import { GEO_GLSL } from './geo/coords.glsl.js';
import { OVATION_DISPLAY_GLSL_EARTH } from './ovation-grid.js';

export const AURORA = Object.freeze({
    verified: false,
    footKm: 95, topKm: 330,
    green: { fromKm: 97, peakKm: 110, fallKm: 36 },          // rises to the peak, falls by e every fallKm
    red: { peakKm: 235, halfKm: 55, share: 0.20 },           // a Gaussian; share of the green column
    foot: { peakKm: 99, halfKm: 4.5, share: 0.10, fromW: 0.45 },   // only above this strength
    sheetDeg: 2.3, sheetPower: 4, fold: 0.80,                // spacing of arcs in magnetic latitude; how thin; how much of the light is in them
    gain: 0.72,                                              // display: near the old shell's brightness straight down
});
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Volume emission by height (relative units): [green, red, foot at full strength]. */
export function emissionAt(km, A = AURORA) {
    const g = km < A.green.peakKm ? smooth(A.green.fromKm, A.green.peakKm, km) : Math.exp(-(km - A.green.peakKm) / A.green.fallKm);
    return [g, Math.exp(-(((km - A.red.peakKm) / A.red.halfKm) ** 2)), Math.exp(-(((km - A.foot.peakKm) / A.foot.halfKm) ** 2))];
}
/** Their columns straight down, km: what each is divided by so that a column is 1. */
export function columns(A = AURORA, n = 4000) {
    const s = [0, 0, 0], d = (A.topKm - A.footKm) / n;
    for (let i = 0; i < n; i++) emissionAt(A.footKm + (i + 0.5) * d, A).forEach((v, k) => { s[k] += v * d; });
    return s;
}
/** One arc across its period (x in periods): averages 1 at any `fold`. */
export const sheet = (x, A = AURORA) => 1 - A.fold + A.fold * (A.sheetPower + 1) * (1 - Math.abs(2 * (x - Math.floor(x)) - 1)) ** A.sheetPower;

const f = (v) => { const s = String(+v.toFixed(6)); return /[.e]/.test(s) ? s : s + '.0'; };
const [CG, CR, CF] = columns();
export const AURORA_VOLUME_VERT = /* glsl */`varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
export const AURORA_VOLUME_FRAG = (steps) => /* glsl */`
precision highp float;
${GEO_GLSL}
uniform float u_kp, u_time, u_enabled, u_bz_south, u_ovation_on, u_lift, u_aurora_power;
uniform vec3 u_sun_dir, u_mag_pole;
uniform sampler2D u_ovation;
uniform mat3 u_to_local;                 // world direction → the globe's own frame
varying vec3 vW;
${OVATION_DISPLAY_GLSL_EARTH}
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p) { vec2 i = floor(p), g = fract(p); g = g * g * (3.0 - 2.0 * g); return mix(mix(h21(i), h21(i + vec2(1, 0)), g.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), g.x), g.y); }
// The old Kp ring, for a dead feed or another day.
float ring(float absLat) {
    float k = max(u_kp, 1.5) + clamp(u_bz_south, 0.0, 1.0) * 1.8, d = absLat - max(52.0, 72.0 - k * 1.888889);
    return smoothstep(-(3.0 + k * 0.55), 0.0, d) * (1.0 - smoothstep(0.0, 6.0 + k * 1.1, d)) * smoothstep(1.5, 3.0, k) * mix(0.30, 1.0, smoothstep(0.0, 2.0, u_kp)) * 0.5 * (1.0 + u_aurora_power);   // NOAA's map carries the storm itself; the ring needs the reported power
}
const float RE = 6371.0;
float km(float r) { return (r - 1.0 - u_lift) * RE; }
vec3 glow(vec3 p, float px) {            // light per km at a point; px = the finest thing that can be shown there, km
    float r = length(p), z = km(r); if (z < ${f(AURORA.footKm)} || z > ${f(AURORA.topKm)}) return vec3(0.0);
    vec3 up = p / r;
    float night = 1.0 - smoothstep(-0.18, 0.12, dot(up, u_sun_dir)); if (night <= 0.0) return vec3(0.0);
    vec3 n = u_to_local * up;
    float co = GEO_RAD2DEG * magneticColatitude(n, u_mag_pole), lat = 90.0 - min(co, 180.0 - co); if (lat < 38.0) return vec3(0.0);
    float w = u_ovation_on > 0.5 ? ovationDisplay(texture2D(u_ovation, normalToUV(n)).r) : ring(lat);
    if (w < 0.003) return vec3(0.0);
    // Longitude about the magnetic pole, as a point on a circle: no seam.
    vec3 e = normalize(cross(vec3(0.0, 1.0, 0.0), u_mag_pole)), g = cross(u_mag_pole, e); vec2 c = vec2(dot(n, e), dot(n, g)); c /= max(length(c), 1e-4);
    float t = u_time;
    // Bent by the place as well as the longitude, so neighbouring arcs drift apart, merge and curl.
    vec2 m = c * (90.0 - lat) * 0.14;
    float bend = (vn(m + vec2(t * 0.010, 7.0)) - 0.5) * 7.0 + (vn(m * 3.1 - t * 0.016) - 0.5) * 2.6 + (vn(m * 11.0 + t * 0.04) - 0.5) * 0.7;
    float x = (lat + bend) / ${f(AURORA.sheetDeg)}, s = 1.0 - abs(2.0 * fract(x) - 1.0);
    float fold = ${f(1 - AURORA.fold)} + ${f(AURORA.fold * (AURORA.sheetPower + 1))} * pow(s, ${f(AURORA.sheetPower)});
    // Rays: brightness along the curtain, clearer with height.
    // One arc is brighter than the next, and patchy along its length; both average 1.
    fold *= (0.30 + 1.40 * h21(vec2(floor(x), 3.1))) * (0.30 + 1.40 * vn(m * 2.3 + vec2(floor(x) * 5.7, t * 0.03)));
    float ray = 0.35 + 1.3 * vn(vec2(dot(c, vec2(310.0, 170.0)), floor(x) * 7.3 + t * 0.35));
    fold *= mix(1.0, ray, smoothstep(105.0, 170.0, z));
    float seen = 1.0 - smoothstep(18.0, 70.0, px); fold = mix(1.0, fold, seen);      // finer than a pixel: its average
    float G = z < ${f(AURORA.green.peakKm)} ? smoothstep(${f(AURORA.green.fromKm)}, ${f(AURORA.green.peakKm)}, z) : exp(-(z - ${f(AURORA.green.peakKm)}) / ${f(AURORA.green.fallKm)});
    float a = (z - ${f(AURORA.red.peakKm)}) / ${f(AURORA.red.halfKm)}, b = (z - ${f(AURORA.foot.peakKm)}) / ${f(AURORA.foot.halfKm)};
    vec3 col = vec3(0.10, 0.95, 0.42) * G * ${f(1 / CG)} + vec3(1.0, 0.10, 0.16) * exp(-a * a) * ${f(AURORA.red.share / CR)}
             + vec3(0.85, 0.25, 0.95) * exp(-b * b) * ${f(AURORA.foot.share / CF)} * smoothstep(${f(AURORA.foot.fromW)}, 1.0, w);
    return col * w * fold * night * (0.90 + 0.10 * sin(t * 0.9 + lat * 0.18));
}
vec2 shell(vec3 o, vec3 d, float r) { float b = dot(o, d), c = dot(o, o) - r * r, q = b * b - c; return q < 0.0 ? vec2(1e9, -1e9) : vec2(-b - sqrt(q), -b + sqrt(q)); }
uniform float u_px;                      // radians a pixel
uniform float u_gain;                    // 1 ÷ what the eye's adaptation adds at the camera (js/earth-exposure.js)
void main() {
    if (u_enabled < 0.5) discard;
    vec3 o = cameraPosition, d = normalize(vW - o);
    float lo = 1.0 + u_lift + ${f(AURORA.footKm)} / RE, hi = 1.0 + u_lift + ${f(AURORA.topKm)} / RE;
    vec2 T = shell(o, d, hi), F = shell(o, d, lo), E = shell(o, d, 1.0);
    if (T.y <= 0.0 || T.x > T.y) discard;
    float a0 = max(T.x, 0.0), a1 = T.y, b0 = 0.0, b1 = 0.0;
    bool ground = E.x < E.y && E.x > 0.0;
    if (F.x < F.y && F.y > 0.0) {                                   // the sightline goes under the layer
        a1 = max(F.x, 0.0); b0 = F.y; b1 = T.y;
        if (F.x <= 0.0) { a0 = 0.0; a1 = 0.0; }                     // and so does the camera
        if (ground) { b0 = b1 = 0.0; }
    }
    float A = max(a1 - a0, 0.0), B = max(b1 - b0, 0.0); if (A + B <= 0.0) discard;
    float dt = (A + B) / ${f(steps)}, j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 L = vec3(0.0);
    for (int i = 0; i < ${steps}; i++) {
        float s = (float(i) + j) * dt, t = s < A ? a0 + s : b0 + (s - A);
        L += glow(o + d * t, max(t * u_px, dt * 0.16) * RE);     // a fold a step can jump over is drawn as its average
    }
    L *= dt * RE * ${f(AURORA.gain)};
    L = L / (1.0 + 0.95 * max(L.r, max(L.g, L.b)));                 // the limb's long column does not burn out
    gl_FragColor = vec4(L * u_gain, 1.0);
}`;
