/**
 * chicxulub/stage-air.js — the air on the 3-D stage. A RENDERER: no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * Three things, all drawn from kernels that live elsewhere:
 *
 *  1. THE SKY and THE HAZE are js/earth-sky.js — EarthView's model, its ONE
 *     copy (EARTH_SKY_GLSL is interpolated, never retyped): single scattering
 *     marched along the view ray on the surface model's own optical depths.
 *     The sky is a far-plane pass that lands only where nothing was drawn;
 *     the haze in front of the ground, the sea and the planet is the same
 *     march stopped at the ground point, patched into three's own materials
 *     before their tone curve (`applyAir`). From orbit the march starts where
 *     the ray enters the 100 km shell, so the planet's limb is the TRUE
 *     thickness of the air (a few pixels from 25 000 km), not a drawn halo.
 *
 *  2. THE FIREBALL, THE PLUME AND THE TUNNEL are one emission march: a ball of
 *     the kernel's fireball radius, a widening column up the tunnel the body
 *     cut (atmosphere.js plumeState), and the tunnel itself, summed in closed
 *     form. Each glows at a TEMPERATURE handed in by the stage (glow.js), in
 *     Planck's colour and at the brightness that goes with it, uncapped
 *     (light.js `hotLut`). How it cools outward and the billows are display,
 *     and so is the fact that the fireball is drawn translucent: the real one
 *     is opaque until it cools to ~3000 K, and would hide the crater being dug
 *     under it. The GLARE round it is the eye's own (k·E/θ²), at a share.
 *
 *  3. THE GLOWING SKY of re-entering ejecta: a shell at glow.js GLOW.shellKm
 *     as bright as light.js makes the kernel's flux (seen from above, the half
 *     that leaves; from below, the published share), longer sight-lines
 *     through the thin layer brighter (capped). The streaks in it are display.
 *
 *  THE LIGHT ON EVERYTHING ELSE (LOCAL_GLSL, applyAir): light.js groundLight's
 *     table by distance from the crater, and the fire's own light by the way
 *     each surface leans, through the air it crosses. The same two lines light
 *     the ground, the sea, the planet, the sky and the haze.
 *
 *  4. THE STEAM where the returning sea lands on the melt (sea-air.js
 *     steamHistory: how wide the steaming floor is, how high a plume of that
 *     power rises, how strong) is a LIT cloud in the same march — sunlight
 *     scattered, not emission — and it hides what is behind it; the plume up
 *     the tunnel turns into the same kind of cloud (ash) as it cools below a
 *     glow. Shape, billows and the one-sided shading are display.
 *
 *  5. THE SEA'S SURFACE (`SEA_OPTICS_GLSL`, patched into the water's
 *     material): Fresnel reflection (Schlick, water's 2 %) of the SAME sky
 *     model along the mirrored ray, the glowing re-entry shell where that
 *     ray meets it, and the Sun's glint. The small tilt that breaks the
 *     mirror up is noise — display (real waves are far below a pixel). The
 *     fire in the water is the drawn ball summed along the mirrored ray.
 *
 * Units: km, with the Earth's centre at `centre` (world). The sky model's
 * unit is "the zenith beam at the ground = 1"; `gain` puts it on the scene's
 * exposure (a display constant, chosen once against the lit ground).
 *
 * Every shader here ends in three's tonemapping + colorspace chunks, so the
 * renderer's one tone curve applies. NO BACKTICKS inside the GLSL.
 */

import * as THREE from 'three';
import { EARTH_SKY, EARTH_SKY_GLSL } from '../earth-sky.js';
import { LIGHT_GLSL } from './light.js';

export const AIR_DISPLAY = Object.freeze({
    stars: 0.55,          // how bright the (invented) stars are drawn: far more than a camera set for the sunlit Earth beside them would catch
    gain: 1.5,            // sky-model units → scene exposure: white ground under this 20° Sun is ~0.35 in the model's units, ~0.52 under the stage's lights
    sunDisc: 30,          // the Sun's disc (the real one is ~46 000× the zenith beam: white either way)
    fireKappa: 0.7,       // optical depth through the fireball's centre at full opacity (translucent on purpose)
    tunnelKappa: 1.1,     // … and across the tunnel of hot air
    glare: 0.35,          // a bright light veils what is near it in the eye: k·E/θ² (θ in degrees). 10 in the usual eye formula (recalled); a camera's lens does it far less
    smokeAlbedo: 0.16,    // the fireball where it has cooled below a glow: dark smoke
    slantMax: 3,          // longest sight-line boost through the thin glowing layer from below; from above it is drawn at most 2
    seaRough: 0.035,      // tilt of the sea's mirror (display: stands in for waves far below a pixel)
    seaGlint: 5,          // the Sun's glint on the sea, × the beam's colour
    cloudLight: Object.freeze([1.0, 0.94, 0.84]),   // a low Sun on white cloud (display)
    cloudAmbient: Object.freeze([0.30, 0.36, 0.46]),
    rainKappa: 0.07,     // per km at the heaviest rain drawn: a shaft of rain greys out what is behind it over tens of km (display)
    cloudKappa: 0.3,     // per km at full density: a steam column is opaque across a few km
    ashAlbedo: Object.freeze([0.42, 0.36, 0.30]),
    dustTint: Object.freeze([0.74, 0.52, 0.30]),
});

const FULLSCREEN_VERT = /* glsl */`
varying vec2 vNdc;
void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.99999, 1.0); }`;

export const NOISE_GLSL = /* glsl */`
float chxHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float chxNoise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(chxHash(i), chxHash(i + vec3(1,0,0)), f.x), mix(chxHash(i + vec3(0,1,0)), chxHash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(chxHash(i + vec3(0,0,1)), chxHash(i + vec3(1,0,1)), f.x), mix(chxHash(i + vec3(0,1,1)), chxHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float chxFbm(vec3 p, int oct) {
    float a = 0.5; float s = 0.0; float w = 0.0;
    for (int k = 0; k < 5; k++) { if (k >= oct) break; s += a * chxNoise(p); w += a; p = p * 2.03 + vec3(11.7, 3.1, 7.3); a *= 0.5; }
    return s / max(w, 1e-4);
}`;

/**
 * THE LIGHT ON EACH PLACE (light.js groundLight, a table by distance from the crater: Sun left, glow, melt, the falling rock's light),
 * plus the fire's own light, which depends on how the surface leans. Shared by the sky and by every patched material; the camera is
 * nowhere in it. Points are km from the Earth's centre.
 */
const LOCAL_UNIFORMS = 'uniform sampler2D uLoc; uniform vec3 uFireP; uniform float uFireR; uniform float uFireM; uniform vec3 uFireC; uniform vec3 uGlowC; uniform vec3 uReColor; uniform vec3 uMeltC; uniform vec3 uAirDustTint; uniform float uAirGain; uniform vec3 uWB; uniform float uIris; uniform float uHourOn; uniform sampler2D uHourTab; uniform vec3 uHourSun; uniform float uRockOn; uniform sampler2D uRockTab; uniform float uDimK; uniform float uHourOpen;';
const LOCAL_GLSL = /* glsl */`
const vec3 CHX_Y = vec3(0.2126, 0.7152, 0.0722);
const vec3 CHX_FLOORC = vec3(0.78, 0.98, 1.6);      // the faint light drawn where there is none
// THE HOUR (ascent.js hourTable; only while the reader has chosen one, else 1): what the Sun and the sky give level ground where the Sun
// stands as high as it does there, over what the stage's own Sun gives. Row 0: the Sun's colour, and all of it in days; row 1: the sky's.
vec4 chxHour(vec3 n, float row) { return uHourOn > 0.5 ? texture2D(uHourTab, vec2((dot(n, uHourSun) + 0.32) / 1.32, row)) : vec4(1.0); }
// the rock in flight between a place and the Sun (ascent.js rockShadow): the share of the beam that gets through
// … as the camera opens up for it: near the ground the eye gets used to an evening; from orbit the night side is simply dark
float chxDay(vec3 n) { return mix(1.0, chxHour(n, 0.25).a, uHourOpen); }
float chxRockSun(vec3 n) { return uRockOn > 0.5 ? texture2D(uRockTab, vec2(acos(clamp(n.y, -1.0, 1.0)) / 3.14159265, fract(atan(n.x, 1e-7 - n.z) / 6.28318531))).r : 1.0; }
vec4 chxLoc(vec3 p) { float r = length(p); vec4 l = texture2D(uLoc, vec2(ltRow(p.y / r), 0.5)); l.r *= chxRockSun(p / r); return l; }
// the fire's light after the air it crosses to p: a long slant near the horizon turns it orange, like a setting Sun
vec3 chxFireTrans(vec3 p, vec3 dn, float D) {
    float r = length(p), mu = max(dot(p, dn) / r + 0.5 * min(1.0, uFireR / D), 0.06), part = clamp((D - uFireR) / 60.0, 0.0, 1.0);
    return exp(-(ES_BETA_R * esColumnInf(r, mu, ES_HR) + vec3(ES_BETA_A * esColumnInf(r, mu, ES_HA))) * part);
}
// on a surface with normal n (xyz), and on level ground there (w: luminance)
vec4 chxFireOn(vec3 p, vec3 n) {
    if (uFireM <= 1e-5) return vec4(0.0);
    vec3 d = uFireP - p; float D = max(length(d), 1e-3), s = uFireR / D; vec3 dn = d / D;
    float c = uFireM * ltClear(p, uFireP, uFireR); if (c <= 1e-5) return vec4(0.0);
    vec3 col = uFireC * chxFireTrans(p, dn, D) * c;
    return vec4(col * ltBall(dot(n, dn), s), dot(col, CHX_Y) * ltBall(dot(normalize(p), dn), s));
}
// the share of light the air between two points scatters: its molecules and haze (ozone only swallows: counted here it painted green bands)
vec3 chxScatters(vec3 a, vec3 b) { return vec3(1.0) - exp(-(ES_BETA_R * esSegColumn(a, b, ES_HR) + vec3(ES_BETA_A * esSegColumn(a, b, ES_HA)))); }
// light the air sends along a ray past the fire: one even scattering of the light at the ray's nearest point to it, looked for only
// between tMin and tMax, the stretch where there is air to speak of (taken high up inside the fireball, it whitened half a continent)
vec3 chxFireAir(vec3 c, vec3 d, float tMin, float tMax) {
    if (uFireM <= 1e-5) return vec3(0.0);
    vec3 q = c + d * clamp(dot(uFireP - c, d), tMin, tMax); float D = max(length(uFireP - q), 1e-3), s = min(1.0, uFireR / D);
    return uFireC * chxFireTrans(q, (uFireP - q) / D, D) * (0.25 * uFireM * s * s * ltClear(q, uFireP, uFireR));
}
// sunlit air (its colour in full daylight), lit instead by the little there is under the falling rock: as much, for the light, but the dust's own colour
vec3 chxDim(vec3 lit, vec3 other) { return uDimK * uAirDustTint * (1.6 * dot(lit, CHX_Y) / LT_DAY) * (other + LT_FLOOR * LT_DAY * CHX_FLOORC); }
// a clear-sky colour, as it is where pm stands: the Sun that is left there, the glow under the dust, opened up like the ground
vec3 chxSkyAt(vec3 sky, vec3 pm) {
    vec4 loc = chxLoc(pm); float sun = mix(loc.r, 1.0, smoothstep(60.0, 90.0, length(pm) - ES_R));
    float D = max(length(uFireP - pm), 1e-3), s = min(1.0, uFireR / D), near = uFireM * 0.5 * s * s;
    float k = ltOpened(sun * chxDay(normalize(pm)) + (loc.g + loc.b + near) / LT_DAY);
    return (sky * sun + chxDim(sky, loc.g * uGlowC + loc.b * uMeltC) * (1.0 - sun)) * k;
}`;

const SKY_FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamWorld; uniform vec3 uCamKm; uniform vec3 uSun;
${LOCAL_UNIFORMS}
uniform float uSunGain; uniform int uSteps; uniform float uStarPx; uniform float uStarGain;
${EARTH_SKY_GLSL}
${LIGHT_GLSL}
${LOCAL_GLSL}
// THE STARS ARE INVENTED: nobody can say which stood where 66 million years ago (the Sun has gone a quarter of the way round the Galaxy
// since, and every star with it). A band of them stands for the Galaxy's own disc. One star to a cell of a grid the sky's sphere cuts through.
vec4 chxStarHash(vec3 p) { vec4 q = fract(vec4(p.xyzx) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
vec3 chxStars(vec3 d) {
    vec3 sum = vec3(0.0); float band = exp(-pow(dot(d, vec3(0.42, 0.55, 0.72)) / 0.16, 2.0));
    for (int i = 0; i < 2; i++) {
        float N = i == 0 ? 34.0 : 90.0; vec3 q = d * N, c = floor(q); vec4 h = chxStarHash(c + float(i) * 91.0);
        if (h.w > (i == 0 ? 0.16 : 0.10 + 0.30 * band)) continue;
        vec3 at = normalize(c + 0.25 + 0.5 * h.xyz); float w = acos(clamp(dot(at, d), -1.0, 1.0)) / uStarPx, m = fract(h.w * 97.0);
        float bright = i == 0 ? 0.10 + 0.9 * m * m * m * m : 0.05 + 0.14 * m * m, size = i == 0 ? 0.75 + 0.55 * m * m * m : 0.65;
        vec3 tint = mix(vec3(1.0, 0.82, 0.66), vec3(0.76, 0.86, 1.0), fract(h.w * 431.0));
        sum += tint * bright * exp(-w * w / (size * size));
    }
    return sum + vec3(0.0065, 0.0070, 0.0085) * band;
}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(far.xyz / far.w);
    vec3 col = esSky(uCamKm, d, uSun, uSteps);
    float cosA = dot(d, uSun);
    if (cosA > cos(ES_SUN_RAD * 1.5) && esRaySphere(uCamKm, d, ES_R) < 0.0) {
        float a = acos(clamp(cosA, -1.0, 1.0));
        float edge = 1.0 - smoothstep(ES_SUN_RAD * 0.85, ES_SUN_RAD * 1.15, a);
        float mu = sqrt(max(1.0 - (a / ES_SUN_RAD) * (a / ES_SUN_RAD), 0.0));
        col += uSunGain * edge * (0.4 + 0.6 * mu) * esSunTrans(uCamKm, d);
    }
    // what lights this piece of sky: the Sun where the ray leaves the lower air (none under the falling rock), the fire, the glow
    float rC = length(uCamKm);
    float t12 = rC < ES_R + 12.0 ? esRaySphereFar(uCamKm, d, ES_R + 12.0) : max(-dot(uCamKm, d), 0.0);
    vec3 pm = uCamKm + d * t12;
    vec3 fromFire = chxFireAir(uCamKm, d, rC < ES_R + 12.0 ? 0.0 : max(t12 - 150.0, 0.0), rC < ES_R + 12.0 ? t12 : t12 + 150.0) * chxScatters(uCamKm, uCamKm + d * max(t12 * 2.0, 60.0));
    // … and the stars, where the sky is dark enough and no falling rock or dust hangs over the camera
    vec3 stars = vec3(0.0);
    if (uStarGain > 0.0 && esRaySphere(uCamKm, d, ES_R) < 0.0) { float open = mix(chxLoc(uCamKm).r, 1.0, smoothstep(60.0, 90.0, rC - ES_R)); if (open > 0.01) stars = chxStars(d) * uStarGain * open * exp(-60.0 * dot(col, CHX_Y)) * esSunTrans(uCamKm, d); }
    gl_FragColor = vec4((chxSkyAt(col, pm) + fromFire + stars) * uAirGain * uWB, 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const EMIT_FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamWorld; uniform vec3 uCentre; uniform float uEarthR;
uniform sampler2D uBB; uniform vec2 uBBRange;
uniform vec3 uFbO; uniform float uFbR; uniform float uFbY; uniform float uFbA; uniform float uFbT;
uniform vec3 uPlAxis; uniform float uPlLen; uniform float uPlR0; uniform float uPlR1; uniform float uPlA; uniform float uPlT;
uniform float uAirGain; uniform vec3 uWB; uniform float uKappa; uniform float uTime; uniform mat3 uPlInv; uniform float uTuA; uniform float uTuR; uniform float uTuLen; uniform float uTuT; uniform float uTuK; uniform float uGlareE; uniform vec3 uGlareC; uniform float uGlareK; uniform float uSmoke; uniform vec3 uFireC; uniform float uFireM; uniform int uStepsF; uniform int uOct;
uniform sampler2D uLoc; uniform float uReOn; uniform float uShellRoll; uniform float uShellR; uniform vec3 uReColor; uniform vec2 uShellShare; uniform float uSlantMax;
uniform float uStR; uniform float uStTop; uniform float uStA; uniform float uStBase; uniform float uUmbR; uniform float uUmbZ; uniform float uUmbH; uniform float uUmbA; uniform float uRainA; uniform float uRainK; uniform float uRainR; uniform vec3 uSunDir; uniform vec3 uCloudLight; uniform vec3 uCloudAmb; uniform float uCloudK; uniform vec3 uAshAlbedo;
${NOISE_GLSL}
${LIGHT_GLSL}
// a ray against an upright cylinder of radius R about the y axis, and against the slab y0 < y < y1: (near, far), near > far = miss
vec2 chxCyl(vec3 ro, vec3 d, float R) {
    float a = dot(d.xz, d.xz);
    if (a < 1e-9) return dot(ro.xz, ro.xz) < R * R ? vec2(-1e9, 1e9) : vec2(1.0, -1.0);
    float b = dot(ro.xz, d.xz), c = dot(ro.xz, ro.xz) - R * R, h = b * b - a * c;
    if (h < 0.0) return vec2(1.0, -1.0);
    h = sqrt(h);
    return vec2((-b - h) / a, (-b + h) / a);
}
vec2 chxSlab(float y, float dy, float y0, float y1) {
    if (abs(dy) < 1e-6) return (y > y0 && y < y1) ? vec2(-1e9, 1e9) : vec2(1.0, -1.0);
    float ta = (y0 - y) / dy, tb = (y1 - y) / dy;
    return vec2(min(ta, tb), max(ta, tb));
}
vec2 chxSphere(vec3 oc, vec3 d, float r) {
    float b = dot(oc, d); float c = dot(oc, oc) - r * r; float h = b * b - c;
    if (h < 0.0) return vec2(1.0, -1.0);
    h = sqrt(h); return vec2(-b - h, -b + h);
}
vec3 chxHot(float Tk) {
    vec4 h = texture2D(uBB, vec2(clamp((Tk - uBBRange.x) / (uBBRange.y - uBBRange.x), 0.0, 1.0), 0.5));
    return h.rgb * pow(10.0, h.a);
}
float chxReentry(vec3 p, vec3 d, float most, float away) {
    float f = texture2D(uLoc, vec2(ltRow(p.y / uShellR), 0.5)).a; f *= f;      // the falling rock's light, whole (kept as its root: it changes tenfold from one row to the next)
    if (f <= 1e-6) return 0.0;
    float slant = min(1.0 / max(abs(dot(normalize(p), d)), 1e-3), most);
    // streaks along the way the rock is travelling (outward from the crater): display
    vec3 q = p / 55.0; float n = chxNoise(vec3(q.x * 2.3, q.y * 0.6, q.z * 2.3)) * 0.6 + chxNoise(q * 6.1) * 0.4; n = mix(n, 0.5, 0.85 * smoothstep(250.0, 800.0, away));      // (edge-on and far off, the streaks are finer than a pixel)
    return f * slant * (0.55 + 0.9 * n);
}
// the turning, folding surface of a hot cloud (display): ridged noise, so bright cells are parted by thin dark seams
const mat3 CHX_TURN = mat3(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60);      // each octave turned: on one lattice the cells lined up in rows
float chxBillow(vec3 p, int oct) {
    float a = 0.55, s = 0.0, w = 0.0; p = CHX_TURN * p;
    for (int k = 0; k < 5; k++) { if (k >= oct) break; s += a * abs(2.0 * chxNoise(p) - 1.0); w += a; p = CHX_TURN * p * 2.07 + vec3(5.3, 9.1, 2.7); a *= 0.52; }
    return s / max(w, 1e-4);
}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(far.xyz / far.w);
    vec3 oc = uCamWorld - uCentre;
    vec2 g = chxSphere(oc, d, uEarthR);
    float tMax = (g.x <= g.y && g.x > 0.0) ? g.x : 1e9;
    vec3 col = vec3(0.0);
    float Tb = 1.0;     // what is left of the background behind the lit clouds (steam, ash)
    // the glowing shell
    if (uReOn > 0.5) {
        vec2 s = chxSphere(oc, d, uShellR);
        if (s.x <= s.y) {
            // seen from above it sends out the share the ground does not get; from below, the ground's share (opened up like the dark round the camera)
            float f = 0.0;
            if (s.x > 0.0 && s.x < tMax) f = chxReentry(oc + d * s.x, d, 2.0, 0.0) * uShellShare.x;
            if (s.y > 0.0 && s.y < tMax) f += chxReentry(oc + d * s.y, d, s.x > 0.0 ? 2.0 : uSlantMax, s.x > 0.0 ? 0.0 : s.y) * (s.x > 0.0 ? uShellShare.x : uShellShare.y);
            // on the climb a bright red sky stays red, as in the view it takes over from (stage-ground.js gwRoll)
            if (uShellRoll > 0.0) { float m = f * max(uReColor.r, 1e-3) * uShellRoll; if (m > 1e-4) f *= 1.0 * (1.0 - exp(-m / 1.0)) / m; }
            col += uReColor * f;
        }
    }
    // the tunnel the body cut through the air, still hot: a straight glowing channel, its light summed in closed form along the ray
    // (it was a row of soft sprites painted before the sea, so the sea wiped out everything of it below the horizon)
    if (uTuA > 0.003) {
        vec3 w0 = uCamWorld - uFbO; float b = dot(d, uPlAxis), k = max(1.0 - b * b, 1e-4), dw = dot(d, w0), aw = dot(uPlAxis, w0);
        float tc = (b * aw - dw) / k, sc = aw + b * tc;                          // nearest points: along the ray, along the tunnel
        if (tc > 0.0 && tc < tMax && sc > -2.0 && sc < uTuLen) {
            float u = clamp(sc / uTuLen, 0.0, 1.0), wob = chxNoise(vec3(sc / (3.0 * uTuR), 3.0, uTime * 0.2)) - 0.5;
            vec3 off = w0 + d * tc - uPlAxis * sc; float a = uTuR * (1.0 + 0.7 * u + 0.35 * wob);
            float tau = uTuK * uTuA * exp(-dot(off, off) / (a * a)) / sqrt(k) * smoothstep(-2.0, 2.0, sc) * exp(-max(sc, 0.0) * uPlAxis.y / 16.0) * (1.0 - smoothstep(0.75, 1.0, u));      // (there is less and less air to glow higher up)
            float Tk = uTuT * (0.4 + 0.6 * exp(-1.6 * dot(off, off) / (a * a))) * (1.0 - 0.35 * u) * (0.92 + 0.3 * chxNoise(vec3(sc / (1.3 * uTuR), 7.0, off.x / uTuR)));
            col += chxHot(Tk) * (1.0 - exp(-tau));
        }
    }
    // the fireball and the plume
    if (uFbA > 0.003 || uPlA > 0.003) {
        float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        float Tr = 1.0;
        // (a) the fireball
        if (uFbA > 0.003 && uFbR > 0.5) {
            vec3 c = vec3(uFbO.x, uFbY, uFbO.z);
            vec2 s = chxSphere(uCamWorld - c, d, uFbR * 1.3);
            float t0 = max(s.x, 0.0); float t1 = min(s.y, tMax);
            if (s.x <= s.y && t1 > t0) {
                float fn = float(uStepsF); float dt = (t1 - t0) / fn;
                for (int i = 0; i < 64; i++) {
                    if (i >= uStepsF) break;
                    float tq = t0 + (float(i) + jit) * dt; vec3 p = uCamWorld + d * tq;
                    vec3 q = (p - c) / uFbR; float rf = length(q);
                    float n = chxBillow(q * 7.5 + vec3(0.0, -uTime * 0.05, 0.0), uOct);
                    // a lumpy edge: the ball is wider where a cell pushes out
                    float edge = rf * (1.0 + 0.55 * (n - 0.35));
                    float dens = exp(-4.0 * edge * edge) * (0.45 + 1.1 * (1.0 - n)) * uFbA * smoothstep(0.0, 70.0, tq) * (1.0 - smoothstep(0.95, 1.28, rf));      // (cleared round a camera that stands inside the ball: display)
                    if (dens < 0.002) continue;
                    float Tk = uFbT * (0.46 + 0.56 * exp(-5.0 * edge * edge)) * (1.10 - 0.30 * n);
                    float tau = dens * dt / uFbR * uKappa * 2.0;
                    // where it has cooled below a glow it is smoke, lit by the fire inside it and by what is left of the Sun
                    float smoke = 1.0 - smoothstep(1300.0, 2100.0, Tk);
                    col += Tr * (chxHot(Tk) + smoke * uSmoke * (0.25 * uFireC * uFireM * exp(-3.0 * rf) + uCloudLight * 0.35 + uCloudAmb)) * (1.0 - exp(-tau));
                    Tr *= exp(-tau); Tb *= exp(-1.6 * tau);
                }
            }
        }
        // (b) the plume up the tunnel: marched only inside its own column (turned upright by uPlInv), so no step is wasted outside it
        if (uPlA > 0.003 && uPlLen > 1.0) {
            vec3 ro = uPlInv * (uCamWorld - uFbO), rd = uPlInv * d;
            vec2 cy = chxCyl(ro, rd, 2.6 * uPlR1), sl = chxSlab(ro.y, rd.y, -2.0, 1.25 * uPlLen);
            float t0 = max(max(cy.x, sl.x), 0.0); float t1 = min(min(cy.y, sl.y), tMax);
            if (t1 > t0) {
                float fn = float(uStepsF); float dt = (t1 - t0) / fn;
                for (int i = 0; i < 64; i++) {
                    if (i >= uStepsF) break;
                    vec3 p = ro + rd * (t0 + (float(i) + jit) * dt);
                    float u = p.y / uPlLen, r2 = dot(p.xz, p.xz);
                    float a = mix(uPlR0, uPlR1, clamp(u, 0.0, 1.0));
                    // the column, and the head it ends in
                    float colm = exp(-r2 / (a * a)) * smoothstep(-0.02, 0.06, u) * (1.0 - smoothstep(0.85, 1.02, u)) * sqrt(uPlR0 / a);
                    vec3 hq = p - vec3(0.0, 0.93 * uPlLen, 0.0); float ha = 1.35 * uPlR1;
                    float head = 0.55 * exp(-dot(hq, hq) / (ha * ha));
                    if (colm + head < 0.01) continue;
                    float n = chxBillow(p / (0.33 * a + 2.5) - vec3(0.0, uTime * 0.3, 0.0), uOct);
                    // it thins to nothing and cools toward its skin (so bright a thing is still white where it is a hundredth as dense: cut off, it was a block)
                    float rim = sqrt(r2) / (a * (1.0 + 0.5 * head)) * (1.0 + 0.5 * (n - 0.35)), skin = 1.0 - smoothstep(0.9, 1.75, rim);
                    float dens = (colm + head) * (0.35 + 1.2 * (1.0 - n)) * uPlA * skin * skin;
                    if (dens < 0.002) continue;
                    float Tk = uPlT * (1.0 - 0.5 * smoothstep(0.1, 1.1, u)) * (0.5 + 0.5 * exp(-1.1 * rim * rim)) * (1.10 - 0.30 * n);
                    float tau = dens * dt / (a + 6.0) * uKappa;
                    // below a glow the plume is ash: it scatters sunlight (one-sided shading: display) and hides what is behind
                    float ash = 1.0 - smoothstep(1300.0, 2300.0, Tk);
                    vec3 src = chxHot(Tk) + ash * uAshAlbedo * (uCloudLight * 0.7 + uCloudAmb + 0.2 * uFireC * uFireM * exp(-3.0 * u));
                    col += Tr * src * (1.0 - exp(-tau));
                    Tr *= exp(-tau); Tb *= exp(-tau * (0.6 + 1.6 * ash));
                }
            }
        }
    }
    // the glare: so bright a light veils whatever is near it in the picture, inside the eye or the lens (the share is display)
    if (uGlareE > 1e-4) {
        vec3 toF = vec3(uFbO.x, uFbY, uFbO.z) - uCamWorld; float D = length(toF);
        float th = acos(clamp(dot(d, toF / D), -1.0, 1.0)) * 57.29578, wide = 0.3 * asin(min(1.0, uFbR / D)) * 57.29578;
        col += uGlareC * uGlareE * uGlareK * 3.14159 / (th * th + wide * wide + 1.5);
    }
    // the steam over the flooding floor: a lit column that widens as it rises and spreads under its top
    if (uStA > 0.003 && uStTop > 0.5) {
        float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        float rTop = uStR + 0.12 * uStTop;                 // entrainment widens a plume by about a tenth of its height
        float rb = max(uStTop, 1.9 * rTop) + 4.0;
        vec3 mid = vec3(0.0, uStBase + 0.5 * uStTop, 0.0);
        vec2 s = chxSphere(uCamWorld - mid, d, rb);
        float t0 = max(s.x, 0.0); float t1 = min(s.y, tMax);
        if (s.x <= s.y && t1 > t0) {
            float fn = float(uStepsF); float dt = (t1 - t0) / fn; float Ts = 1.0;
            for (int i = 0; i < 64; i++) {
                if (i >= uStepsF) break;
                vec3 p = uCamWorld + d * (t0 + (float(i) + jit) * dt);
                float n = chxFbm(vec3(p.x, p.y - uTime * 0.02, p.z) / (0.16 * uStR + 2.5), uOct);
                float n2 = chxNoise(vec3(p.x, p.y, p.z) / (0.5 * uStR + 4.0) + vec3(3.7));
                float z = (p.y - uStBase) / uStTop + 0.16 * (n2 - 0.5);      // billows: the top and the cap are not level
                if (z < 0.0 || z > 1.1) continue;
                float a = uStR * (0.8 + 0.3 * n2) + 0.12 * uStTop * z;
                // the cap: the plume overshoots, falls back and spreads out under its top
                float cap = smoothstep(0.6, 0.86, z) * (1.0 - smoothstep(0.9, 1.1, z));
                a *= 1.0 + 0.7 * cap;
                float rr = length(p.xz) / a;
                if (rr > 1.7) continue;
                float dens = smoothstep(1.15, 0.2, rr + 1.1 * (n - 0.5)) * (0.35 + 1.1 * n) * smoothstep(0.0, 0.06, z) * (1.0 - smoothstep(0.92, 1.1, z)) * uStA;
                if (dens < 0.003) continue;
                float tau = dens * dt * uCloudK;
                // lit from the Sun's side, darker under its own cap and deep in the billows (display)
                float lit = (0.25 + 0.75 * smoothstep(-1.1, 0.7, dot(p.xz, uSunDir.xz) / a)) * (0.5 + 0.5 * smoothstep(0.1, 0.8, z)) * (0.6 + 0.8 * n);
                col += Tb * Ts * (uCloudLight * lit + uCloudAmb) * (1.0 - exp(-tau));
                Ts *= exp(-tau);
                if (Ts < 0.02) break;
            }
            Tb *= Ts;
        }
    }
    // the cloud the steam spreads out into at the level where it stops rising, and the rain under it (sea-air.js
    // rainHistory: radius, level, thickness and rain rate are the kernel's; the ragged edge and the streaks are drawn)
    if (uUmbA > 0.003 && uUmbR > 0.5) {
        float jit2 = fract(sin(dot(gl_FragCoord.xy, vec2(39.3468, 11.135))) * 24634.6345);
        float hT = max(0.5 * uUmbH, 0.7);
        vec3 ro = uCamWorld - vec3(0.0, uStBase, 0.0);
        vec2 cy = chxCyl(ro, d, uUmbR * 1.15);
        // the slab of cloud
        vec2 sl = chxSlab(ro.y, d.y, uUmbZ - hT, uUmbZ + hT);
        float a0 = max(max(cy.x, sl.x), 0.0); float a1 = min(min(cy.y, sl.y), tMax);
        float Tu = 1.0;
        if (a1 > a0) {
            float dt = (a1 - a0) / 10.0;
            for (int i = 0; i < 10; i++) {
                vec3 p = ro + d * (a0 + (float(i) + jit2) * dt);
                float n = chxFbm(vec3(p.x, p.y * 3.0, p.z) / (0.05 * uUmbR + 3.0) + vec3(uTime * 0.004), uOct);
                float rr = length(p.xz) / uUmbR + 0.35 * (n - 0.5);
                float zz = (p.y - uUmbZ) / hT;
                float dens = (1.0 - smoothstep(0.82, 1.05, rr)) * (1.0 - smoothstep(0.55, 1.0, abs(zz) + 0.5 * (n - 0.5))) * (0.5 + n) * uUmbA;
                if (dens < 0.003) continue;
                float tau = dens * dt * uCloudK;
                float lit = (0.3 + 0.7 * smoothstep(-0.8, 0.8, zz)) * (0.7 + 0.6 * n);          // bright on top, dark underneath (display)
                col += Tb * Tu * (uCloudLight * lit + uCloudAmb) * (1.0 - exp(-tau));
                Tu *= exp(-tau);
                if (Tu < 0.02) break;
            }
        }
        // the rain: a grey veil from the cloud's base to the sea, in streaks
        float Tr = 1.0;
        if (uRainA > 0.003 && uRainR > 0.05) {
            vec2 rs = chxSlab(ro.y, d.y, 0.0, uUmbZ - hT);
            vec2 cr = chxCyl(ro, d, uRainR);
            float b0 = max(max(cr.x, rs.x), 0.0); float b1 = min(min(cr.y, rs.y), tMax);
            if (b1 > b0) {
                float dt = (b1 - b0) / 8.0;
                for (int i = 0; i < 8; i++) {
                    vec3 p = ro + d * (b0 + (float(i) + jit2) * dt);
                    float st = chxNoise(vec3(p.x, 0.0, p.z) / (0.03 * uRainR + 1.0));
                    float edge = 1.0 - smoothstep(0.7, 1.0, length(p.xz) / uRainR);
                    float tau = uRainA * uRainK * dt * edge * (0.25 + 1.5 * st * st);
                    col += Tb * Tu * Tr * (0.45 * uCloudLight + uCloudAmb) * 0.8 * (1.0 - exp(-tau));
                    Tr *= exp(-tau);
                }
            }
        }
        Tb *= Tu * Tr;
    }
    gl_FragColor = vec4(col * uAirGain * uWB, 1.0 - Tb);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

/** The sea's mirror: patched into the water's material (see the header, 5). airP is the fragment, km from the Earth's centre. */
/** The sea's optics where `cover` (0–1, GLSL) says there is sea; `rough` scales the small waves' tilt (they are finer than a pixel from far off, where `glint`, the sharpness of the Sun's reflection, falls instead). */
export const seaOptics = (cover, rough = '1.0', glint = '600.0', fine = 'vec3(0.0)') => /* glsl */`
    {
        float wA = ${cover}; float wRough = uSeaRough * (${rough});
        if (wA > 0.0) {
            vec3 wUp = normalize(airP);
            vec3 wV = normalize(cameraPosition - vAirW);
            vec3 wN = inverseTransformDirection(normal, viewMatrix);
            if (dot(wN, wUp) < 0.0) wN = -wN;
            vec2 wq = vAirW.xz * 0.8;
            wN = normalize(wN + wRough * vec3(chxNoise(vec3(wq, 1.3)) + 0.5 * chxNoise(vec3(wq * 3.1, 4.1)) - 0.75, 0.0, chxNoise(vec3(wq, 7.7)) + 0.5 * chxNoise(vec3(wq * 3.1, 9.2)) - 0.75) + wRough * (${fine}));
            float wc = clamp(dot(wN, wV), 0.0, 1.0);
            float wF = 0.02 + 0.98 * pow(1.0 - wc, 5.0);
            vec3 wR = reflect(-wV, wN);
            float wu = dot(wR, wUp); if (wu < 0.03) wR = normalize(wR + wUp * (0.03 - wu));
            vec3 wSky = esSky(airP, wR, uAirSun, 5);
            wSky = (wSky * chxSun + chxDim(wSky, chxDark) * (1.0 - chxSun)) * chxK * uAirGain;
            // the Sun's glint (through the same air, gone under the dust)
            wSky += esSunTrans(airP, uAirSun) * (pow(max(dot(wR, uAirSun), 0.0), ${glint}) * uSeaGlint * min(1.0, 0.25 + 0.75 * (${glint}) / 600.0) * uAirGain * chxSun * chxK);
            // the glowing sky where the mirrored ray meets the shell
            float wb = dot(airP, wR); float wt = -wb + sqrt(max(wb * wb - dot(airP, airP) + uShellR * uShellR, 0.0));
            vec3 wP = airP + wR * wt;
            float wS = chxLoc(wP).a; wS *= wS * min(1.0 / max(dot(wP / uShellR, wR), 0.05), 3.0);
            // (on the climb the sky itself is rolled off, EMIT_FRAG; its picture in the water may not be brighter than it is)
            if (uShellRoll > 0.0) wSky += uReColor / max(uReColor.r, 1e-3) * (1.0 - exp(-wS * uShellShare.y * uReColor.r * uShellRoll));
            else wSky += uReColor * (wS * uShellDown * chxK * uAirGain);
            // the fire in the water: the drawn ball's light summed along the mirrored ray (closed form, without its billows)
            if (uFireM > 1e-5) {
                vec3 wo = airP - uFireP; float wtc = -dot(wo, wR), wq = max(dot(wo, wo) - wtc * wtc, 0.0) / (uFireRd * uFireRd);
                float wtau = 1.95 * uFireK * exp(-4.0 * wq) * smoothstep(-0.5, 0.6, wtc / uFireRd);
                vec4 wh = texture2D(uBB, vec2(clamp((uFireT * (0.46 + 0.52 * exp(-5.0 * wq)) - uBBRange.x) / (uBBRange.y - uBBRange.x), 0.0, 1.0), 0.5));
                wSky += wh.rgb * pow(10.0, wh.a) * (1.0 - exp(-wtau)) * chxFireTrans(airP, wR, max(uFireR, length(wo))) * chxK * uAirGain;
            }
            gl_FragColor.rgb = mix(gl_FragColor.rgb, wSky, wF * wA);
            gl_FragColor.a = mix(gl_FragColor.a, 1.0, wF * wA);
        }
    }`;
export const SEA_OPTICS_GLSL = seaOptics('smoothstep(0.02, 0.3, gl_FragColor.a)');

function fullscreen(frag, uniforms, { depthTest, order }) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    // premultiplied: colour is added, and alpha takes away what is behind (0 for the sky and the glows, the lit clouds' opacity for steam and ash)
    const mat = new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VERT, fragmentShader: frag, uniforms, transparent: true, depthTest, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, fog: false });
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = order;
    return mesh;
}

/**
 * @param {object} o
 * @param {THREE.Vector3} o.centre  the Earth's centre in world km
 * @param {THREE.Vector3} o.sunDir  unit, world
 * @param {Float32Array} o.hot  light.js hotLut(n) and its range (K)
 * @param {number[]} o.glowColour  the falling rock's colour (luminance 1); o.shellShare: the shares of its light seen from above and from below
 * @param {number} o.nodes  rows of light.js groundLight
 * @param {'high'|'low'} o.quality
 */
export function createAir({ centre, sunDir, hot, hotRange, glowColour = [1, 0.3, 0.05], glowOnGround = glowColour, shellShare = [1, 0.07], quality = 'high', nodes = 256, shellKm = 70 }) {
    const R = EARTH_SKY.R, hi = quality === 'high';
    const half = (src, n) => { const h = new Uint16Array(n * 4); for (let i = 0; i < h.length; i++) h[i] = THREE.DataUtils.toHalfFloat(src[i]); const t = new THREE.DataTexture(h, n, 1, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
    const bbTex = half(hot, hot.length / 4), loc = new Float32Array(nodes * 4); for (let i = 0; i < nodes; i++) loc[4 * i] = 1;
    const locTex = half(loc, nodes), v3 = (a) => new THREE.Vector3(...a);

    // shared by every patched material and both passes
    const U = {
        uAirCentre: { value: centre.clone() }, uAirCam: { value: new THREE.Vector3(0, R + 1, 0) }, uAirSun: { value: sunDir.clone().normalize() },
        uAirGain: { value: AIR_DISPLAY.gain }, uAirOn: { value: 1 }, uLoc: { value: locTex }, uReColor: { value: v3(glowColour) }, uGlowC: { value: v3(glowOnGround) }, uMeltC: { value: new THREE.Vector3(1, 1, 1) },
        uFireP: { value: new THREE.Vector3(0, R, 0) }, uFireR: { value: 1 }, uFireRd: { value: 1 }, uFireM: { value: 0 }, uFireC: { value: new THREE.Vector3(1, 1, 1) }, uFireK: { value: 0 }, uFireT: { value: 3000 },
        uWB: { value: new THREE.Vector3(1, 1, 1) }, uIris: { value: 1 }, uSunCam: { value: 1 }, uAirDustTint: { value: v3(AIR_DISPLAY.dustTint) }, uShellDown: { value: shellShare[1] }, uShellRoll: { value: 0 }, uShellShare: { value: new THREE.Vector2(...shellShare) }, uShellR: { value: R + shellKm },
        uHourOn: { value: 0 }, uHourTab: { value: null }, uHourSun: { value: null }, uRockOn: { value: 0 }, uRockTab: { value: null }, uDimK: { value: 1 }, uHourOpen: { value: 1 },      // (how bright the air is drawn where the Sun does not reach it: less near the ground on the climb, to meet the view from there)
        uSeaRough: { value: AIR_DISPLAY.seaRough }, uSeaGlint: { value: AIR_DISPLAY.seaGlint }, uBB: { value: bbTex }, uBBRange: { value: new THREE.Vector2(...hotRange) },
    };
    U.uHourSun.value = U.uAirSun.value;      // (one Sun)
    const inv = { value: new THREE.Matrix4() }, camW = { value: new THREE.Vector3() };
    const sky = fullscreen(SKY_FRAG, {
        uInvVP: inv, uCamWorld: camW, uCamKm: U.uAirCam, uSun: U.uAirSun, uSunGain: { value: AIR_DISPLAY.sunDisc }, uSteps: { value: hi ? EARTH_SKY.skySteps : 12 }, uStarPx: { value: 1e-3 }, uStarGain: { value: AIR_DISPLAY.stars },
        ...Object.fromEntries(['uLoc', 'uFireP', 'uFireR', 'uFireM', 'uFireC', 'uReColor', 'uGlowC', 'uMeltC', 'uAirDustTint', 'uAirGain', 'uWB', 'uIris', 'uHourOn', 'uHourTab', 'uHourSun', 'uRockOn', 'uRockTab', 'uDimK', 'uHourOpen'].map((k) => [k, U[k]])),
    }, { depthTest: true, order: -20 });
    const emit = fullscreen(EMIT_FRAG, {
        uInvVP: inv, uCamWorld: camW, uCentre: U.uAirCentre, uEarthR: { value: R }, uBB: U.uBB, uBBRange: U.uBBRange,
        uFbO: { value: new THREE.Vector3() }, uFbR: { value: 0 }, uFbY: { value: 0 }, uFbA: { value: 0 }, uFbT: { value: 3000 },
        uPlAxis: { value: new THREE.Vector3(0, 1, 0) }, uPlLen: { value: 0 }, uPlR0: { value: 1 }, uPlR1: { value: 1 }, uPlA: { value: 0 }, uPlT: { value: 3000 },
        uAirGain: U.uAirGain, uWB: U.uWB, uFireC: U.uFireC, uFireM: U.uFireM, uSmoke: { value: AIR_DISPLAY.smokeAlbedo }, uGlareE: { value: 0 }, uGlareC: { value: new THREE.Vector3(1, 1, 1) }, uGlareK: { value: AIR_DISPLAY.glare },
        uPlInv: { value: new THREE.Matrix3() }, uTuA: { value: 0 }, uTuR: { value: 8 }, uTuLen: { value: 100 }, uTuT: { value: 3000 }, uTuK: { value: AIR_DISPLAY.tunnelKappa }, uKappa: { value: AIR_DISPLAY.fireKappa }, uTime: { value: 0 }, uStepsF: { value: hi ? 40 : 20 }, uOct: { value: hi ? 4 : 2 },
        uLoc: U.uLoc, uReOn: { value: 0 }, uShellRoll: U.uShellRoll, uShellR: U.uShellR, uReColor: U.uReColor, uShellShare: U.uShellShare, uSlantMax: { value: AIR_DISPLAY.slantMax },
        uStR: { value: 1 }, uStTop: { value: 0 }, uStA: { value: 0 }, uStBase: { value: 0 }, uUmbR: { value: 0 }, uUmbZ: { value: 0 }, uUmbH: { value: 0 }, uUmbA: { value: 0 }, uRainA: { value: 0 }, uRainK: { value: AIR_DISPLAY.rainKappa }, uRainR: { value: 0 }, uSunDir: U.uAirSun,
        uCloudLight: { value: new THREE.Vector3(...AIR_DISPLAY.cloudLight) }, uCloudAmb: { value: new THREE.Vector3(...AIR_DISPLAY.cloudAmbient) }, uCloudK: { value: AIR_DISPLAY.cloudKappa }, uAshAlbedo: { value: new THREE.Vector3(...AIR_DISPLAY.ashAlbedo) },
    }, { depthTest: false, order: 4 });
    const m4 = new THREE.Matrix4(), v = new THREE.Vector3();

    /** Patch one of three's lit materials: the haze of the air between the camera and each fragment, before the tone curve. */
    function applyAir(material, extra = null) {
        material.fog = false;
        material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, U, extra?.uniforms ?? {});
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\nvarying vec3 vAirW;\n${extra?.vertexHead ?? ''}`)
                .replace('#include <project_vertex>', `${extra?.vertexMove ?? ''}\n#include <project_vertex>\n#ifdef USE_INSTANCING\nvAirW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#else\nvAirW = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif`);
            if (extra?.vertexNormal) shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${extra.vertexNormal}`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>\nvarying vec3 vAirW;\nuniform vec3 uAirCentre; uniform vec3 uAirCam; uniform vec3 uAirSun; uniform float uAirOn;\nuniform sampler2D uBB; uniform vec2 uBBRange; uniform float uShellDown; uniform float uShellRoll; uniform vec2 uShellShare; uniform float uShellR; uniform float uSeaRough; uniform float uSeaGlint; uniform float uFireK; uniform float uFireT; uniform float uFireRd; uniform float uSunCam;\n${LOCAL_UNIFORMS}\n${EARTH_SKY_GLSL}\n${LIGHT_GLSL}\n${LOCAL_GLSL}\nfloat chxSun = 1.0; float chxK = 1.0; float chxHotShare = 0.0; vec3 chxDark = vec3(0.0); vec3 chxOther = vec3(0.0);\nvec3 chxHot(float Tk) { vec4 h = texture2D(uBB, vec2(clamp((Tk - uBBRange.x) / (uBBRange.y - uBBRange.x), 0.0, 1.0), 0.5)); return h.rgb * pow(10.0, h.a) * uAirGain; }\n${extra?.fragmentHead ?? ''}`)
                // THE LIGHT ON THIS PLACE (light.js): the scene's Sun and sky by the share that is left here, then everything else that lights it;
                // in the dark all of it is opened up by one factor, taken for level ground, so a slope still reads as a slope
                .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
                    if (uAirOn > 0.5) {
                        vec3 lp = vAirW - uAirCentre; float lr = length(lp); lp *= max(lr, ES_R + 0.01) / lr;
                        vec4 lc = chxLoc(lp), lf = chxFireOn(lp, inverseTransformDirection(normal, viewMatrix));
                        chxSun = mix(lc.r, 1.0, smoothstep(60.0, 90.0, lr - ES_R));
                        chxDark = lc.g * uGlowC + lc.b * uMeltC; chxOther = chxDark + lf.rgb + LT_FLOOR * LT_DAY * CHX_FLOORC;
                        vec4 hS = chxHour(lp / length(lp), 0.25); vec3 hE = chxHour(lp / length(lp), 0.75).rgb + uHourOn * (1.0 - uHourOpen) * vec3(0.070, 0.088, 0.135);      // (… all but: a night side with nothing in it is a hole)
                        float lL = chxSun * chxDay(lp / length(lp)) + (lc.g + lc.b + lf.w) / LT_DAY; chxK = ltOpened(lL) * ltHeld(lL, uIris);
                        float sk = chxSun * chxK; reflectedLight.directDiffuse *= sk * hS.rgb; reflectedLight.indirectDiffuse *= sk * hE; reflectedLight.directSpecular *= sk * hS.rgb; reflectedLight.indirectSpecular *= sk * hE;
                        reflectedLight.indirectDiffuse += diffuseColor.rgb * chxOther * (chxK * uAirGain); totalEmissiveRadiance *= chxHotShare > 0.0 ? chxK * (0.22 + 0.78 * smoothstep(0.2, 4.0, lL)) : 1.0;      // (a glow seen in the dark is held down, or the eye that has opened for the dark finds everything that glows white: display)
                    }`)
                .replace('#include <tonemapping_fragment>', `
                    if (uAirOn > 0.5) {
                        vec3 airP = vAirW - uAirCentre; float airR = length(airP); airP *= max(airR, ES_R + 0.01) / airR;
                        ${extra?.fragmentLit ?? ''}
                        vec3 airC = uAirCam; vec3 airD = normalize(airP - airC);
                        if (length(airC) > ES_R + ES_TOP) { float tIn = esRaySphere(airC, airD, ES_R + ES_TOP); if (tIn > 0.0) airC += airD * tIn; }
                        vec3 airT; vec3 airS = esGroundHaze(airC, airP, uAirSun, ${hi ? 8 : 5}, airT);
                        // the air between is lit by what is left of the Sun halfway, and by the fire where the sight-line passes it
                        float hs = mix(0.5 * (chxSun + uSunCam), chxSun, smoothstep(15.0, 60.0, length(airC) - ES_R)); float hl = length(airP - airC), hc = length(airC) - ES_R;      // (taken 6 km up, the middle of the air's mass: at sea level the light has crossed ten times the air, and the join showed)
                        float h6 = hc > 6.0 ? clamp(esRaySphere(airC, airD, ES_R + 6.0), 0.0, hl) : hl; vec3 hf = chxFireAir(airC, airD, hc > 6.0 ? h6 : 0.0, h6);
                        if (uFireM > 1e-5) hf *= chxScatters(airC, airP) * (1.0 - max(dot(-airD, airP / length(airP)), 0.0));      // (the slant's share only, as the sunlit haze: straight down is clear)
                        gl_FragColor.rgb = gl_FragColor.rgb * airT + (airS * hs + chxDim(airS, chxDark) * (1.0 - hs) + hf) * (ltOpened(hs * chxDay(airP / length(airP)) + (dot(hf, CHX_Y) * 6.0 + dot(chxDark, CHX_Y)) / LT_DAY) * ltHeld(dot(hf, CHX_Y) * 25.0 / LT_DAY, uIris) * uAirGain * gl_FragColor.a);
                        gl_FragColor.rgb *= uWB;
                    }
                    ${extra?.fragmentLast ?? ''}
                    #include <tonemapping_fragment>`);
            // (a surface may paint its own colour and lean its own normal: the planet's map, paleo-globe.js)
            if (extra?.fragmentColour) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${extra.fragmentColour}`);
            if (extra?.fragmentNormal) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${extra.fragmentNormal}`);
            if (extra?.fragmentEmissive) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${extra.fragmentEmissive}`);
        };
        // three keys its compiled programs by the patch function's own text, which is the same for every material patched here: without this
        // two materials with the same settings share the FIRST one's shader (the asteroid was drawn with the planet's from 2026-12-27 to -28)
        const key = `chx-air|${JSON.stringify(extra, (k, v) => (k === 'uniforms' ? undefined : v))}`; material.customProgramCacheKey = () => key;
        material.needsUpdate = true;
        return material;
    }

    return {
        sky, emit, uniforms: U, applyAir, quality, view: { uInvVP: inv, uCamWorld: camW },
        /** Refill the table of light on the ground (light.js groundLight), with the melt's colour. Returns whether any rock is falling back in. */
        setGroundLight(g, wholeUnit, meltColour) {
            const h = locTex.image.data, H = THREE.DataUtils.toHalfFloat; let any = false;
            for (let i = 0; i < nodes; i++) { h[4 * i] = H(g.sun[i]); h[4 * i + 1] = H(Math.min(6e4, g.glow[i])); h[4 * i + 2] = H(Math.min(6e4, g.melt[i])); h[4 * i + 3] = H(Math.sqrt(g.flux[i] * wholeUnit)); if (g.flux[i] > 0) any = true; }
            locTex.needsUpdate = true; emit.material.uniforms.uReOn.value = any ? 1 : 0; U.uMeltC.value.set(...meltColour);
            return any;
        },
        setFire(f) {
            const u = emit.material.uniforms;
            if (f.from) u.uFbO.value.copy(f.from);      // where the body went in: the fireball and the plume stand there
            u.uFbR.value = f.radiusKm; u.uFbY.value = f.liftKm; u.uFbA.value = f.opacity; u.uFbT.value = f.temperatureK;
            u.uPlAxis.value.copy(f.axis); u.uPlLen.value = f.plumeLenKm; u.uPlR0.value = f.plumeR0; u.uPlR1.value = f.plumeR1; u.uPlA.value = f.plumeOpacity; u.uPlT.value = f.plumeK;
            u.uTime.value = f.t;
            // the tunnel of hot air, and the turn that stands the plume's axis upright
            u.uTuA.value = f.tunnelGlow; u.uTuR.value = f.tunnelR; u.uTuLen.value = f.tunnelLen; u.uTuT.value = f.tunnelK;
            const ax = f.axis, e1 = v.set(Math.abs(ax.y) < 0.9 ? 0 : 1, Math.abs(ax.y) < 0.9 ? 1 : 0, 0).cross(ax).normalize().clone(), e2 = v.crossVectors(ax, e1).clone();
            u.uPlInv.value.set(e1.x, e1.y, e1.z, ax.x, ax.y, ax.z, e2.x, e2.y, e2.z);
            // its light on everything else: a ball of its radius and brightness (light.js fireAt)
            U.uFireP.value.set(u.uFbO.value.x, f.liftKm, u.uFbO.value.z).sub(U.uAirCentre.value); U.uFireR.value = Math.max(0.5, f.coreKm); U.uFireRd.value = Math.max(0.5, f.radiusKm); U.uFireM.value = f.light; U.uFireC.value.set(...f.colour); U.uFireK.value = AIR_DISPLAY.fireKappa * f.opacity; U.uFireT.value = f.temperatureK;
        },
        /** What a camera brings with it: the Sun left where it stands, how far the dark round it is opened up, and the glare it gets from the fire (light.js cameraLight, the unit). */
        setCamera({ sun, opened, glare, glareColour, above, balance, iris, cloudSun }) {
            U.uWB.value.set(...balance); U.uIris.value = iris;
            U.uSunCam.value = sun; const u = emit.material.uniforms;
            u.uShellShare.value.set(shellShare[0], shellShare[1] * opened + (shellShare[0] - shellShare[1] * opened) * above); u.uGlareE.value = glare; if (glareColour) u.uGlareC.value.set(...glareColour);
            // the lit clouds (steam, ash, rain): white in what is left of the Sun, never quite black (display)
            const k = (0.45 + 0.55 * Math.sqrt(cloudSun)) / AIR_DISPLAY.gain;
            u.uCloudLight.value.set(...AIR_DISPLAY.cloudLight).multiplyScalar(k * (0.2 + 0.8 * cloudSun)); u.uCloudAmb.value.set(...AIR_DISPLAY.cloudAmbient).multiplyScalar(k * (0.5 + 0.5 * cloudSun));
        },
        /** How far the glowing sky is opened up for a camera under it, when that is not the light's own (the climb out of the view from the ground). */
        setShell(opened, above, show = 0) { const u = emit.material.uniforms; u.uShellShare.value.y = shellShare[1] * opened + (shellShare[0] - shellShare[1] * opened) * above; u.uShellRoll.value = show; },
        /** The steam column: radius of the steaming floor and the plume's top (km, the kernel's), opacity 0–1 (its display stretch), base height. */
        setSteam(st) { const u = emit.material.uniforms; u.uStR.value = st.radiusKm; u.uStTop.value = st.topKm; u.uStA.value = st.opacity; u.uStBase.value = st.baseKm ?? 0; },
        /** The cloud the steam spreads into and the rain under it: radius, level and thickness (km, the kernel's), cloud opacity and rain strength 0–1 (its display stretches). */
        setRain(r) { const u = emit.material.uniforms; u.uUmbR.value = r.radiusKm; u.uUmbZ.value = r.levelKm; u.uUmbH.value = r.thickKm; u.uUmbA.value = r.cloud; u.uRainA.value = r.rain; u.uRainR.value = r.rainRadiusKm ?? r.radiusKm; },
        setEnabled(on) { sky.visible = emit.visible = !!on; U.uAirOn.value = on ? 1 : 0; },
        /** Per frame, after the camera has moved. */
        /** @param {number} px how much sky one CSS pixel covers (radians): a star keeps its size on every screen */
        update(camera, px = 1e-3) {
            camera.updateMatrixWorld(); sky.material.uniforms.uStarPx.value = px;
            // (the turn of the camera only, not where it is: positions here are thousands of km long, and a direction taken as the difference of two
            // of them, in a shader's floats, is off by several pixels when the near plane is metres away)
            m4.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix).invert(); inv.value.copy(m4);
            camW.value.copy(camera.position);
            v.copy(camera.position).sub(U.uAirCentre.value); const r = v.length();
            if (r < R + 0.02) v.multiplyScalar((R + 0.02) / r);
            U.uAirCam.value.copy(v);
        },
        get state() { const u = emit.material.uniforms; return { reentryOn: u.uReOn.value > 0.5, fireballR: u.uFbR.value, fireballK: u.uFbT.value, plumeLen: u.uPlLen.value, plumeK: u.uPlT.value, steamTop: u.uStTop.value, cloudR: u.uUmbR.value, cloudA: u.uUmbA.value, rainA: u.uRainA.value, rainR: u.uRainR.value, steamOpacity: u.uStA.value, steamR: u.uStR.value, dust: 1 - U.uSunCam.value, fireLight: U.uFireM.value, tunnel: u.uTuA.value, glare: u.uGlareE.value, steps: u.uStepsF.value, skySteps: sky.material.uniforms.uSteps.value }; },
    };
}
