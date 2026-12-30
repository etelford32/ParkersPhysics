/**
 * chicxulub/stage-climb.js — what the stage needs for RISE TO ORBIT (ascent.js): the land between a landscape of a few km and a map
 * with one height every 111 km, and the rock in flight. A RENDERER: heights, the path, the hour's light, how thick the rock is and
 * what its shadow lets through are ascent.js's; the planet's colours and coasts are paleo-globe.js's.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════
 *  1. THE LAND BETWEEN (`cap`): a finer piece of the planet round the place, painted by the planet's own shader, with detail
 *     added where the camera is close enough to see it: tree crowns, woods and clearings, a river with its bends, coves, lava
 *     steps. ALL OF THAT IS INVENTED (the page says so). It averages to the map's own colour, so it dissolves into the map as the
 *     pixels grow, and round the place it carries on the same river, shore or plateau the view from the ground shows.
 *     Its coordinates are kilometres from the place, not from the Earth's centre: a float has no metres left out there.
 *  2. THE ROCK IN FLIGHT (`rock`): witness.js's cloud, marched as calculated: a sight-line adds up the rock's own opacity,
 *     lit by the Sun through the rest of it (ascent.js rockSun, a small 3-D table), dark in the Earth's shadow. Its colour is a
 *     guess; its thickness is not turned down.
 *  3. THE HAZE OF THE YEARS AFTER (`haze`): the layer that hides the Sun from day two on, marched along each sight-line between the heights
 *     ascent.js hazeAt gives, as bright at each height as hazeLight says. Its colour, its billows and how it glows round the Sun are drawn.
 *     The land under it gets its snow, its ice and its dead woods from the view on the ground (`uCapYears`).
 * No backticks inside the GLSL.
 */
import * as THREE from 'three';
import * as A from './ascent.js';
import { CLOUD } from './witness.js';
import { GLOW } from './glow.js';
import { NOISE_GLSL } from './stage-air.js';
import { EARTH_SKY_GLSL } from '../earth-sky.js';

const R_KM = 6371, F = (x) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };
export const CLIMB_DISPLAY = Object.freeze({
    capKm: 2600,                       // how far the finer piece reaches
    rockRgb: Object.freeze([1.0, 0.93, 0.83]),
    rockGain: 1.7,                    // sunlit rock, × what the reckoning gives (display)
    hazeRgb: Object.freeze({ soot: Object.freeze([0.74, 0.52, 0.30]), dust: Object.freeze([0.74, 0.52, 0.30]), sulfur: Object.freeze([0.87, 0.84, 0.76]) }), hazeGain: 0.72, hazeGrey: Object.freeze([0.003, 0.12]),      // the layer's colour (the veil's, stage.js) and how bright its sunlit top is drawn; in this little light the eye sees no colour, and the view from the ground is grey too
});

/** The invented detail. `lnQ` = km from the place (x to the right of the crater's direction, y away from it); `lnPx` = a pixel, km. Every layer fades as a pixel grows past it. */
const LAND_GLSL = /* glsl */`
varying vec2 vCapQ; uniform float uCapKind; uniform float uCapOn; uniform vec3 uCapX; uniform vec3 uCapY; uniform vec4 uCapYears; uniform vec3 uCapSnow; float lnPx; float lnShade; float lnFine;
float lnSeen(float size) { return 1.0 - smoothstep(0.22, 0.7, lnPx / size); }
vec2 lnHash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float lnNoise(vec2 p) { return chxNoise(vec3(p, 0.5)); }
float lnFbm(vec2 p) { return 0.55 * lnNoise(p) + 0.29 * lnNoise(p * 2.13 + 7.7) + 0.16 * lnNoise(p * 4.41 + 19.3); }
// tree crowns: tops of many sizes, each lit from the Sun's side, with dark between them
float lnCrowns(vec2 p, vec2 toSun) {
    p += 0.55 * vec2(lnNoise(p * 0.7), lnNoise(p * 0.7 + 31.0)); vec2 i = floor(p), f = p - i; float best = 9.0; vec2 bd = vec2(0.0); float bh = 0.0;
    for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) { vec2 o = vec2(float(a), float(b)); vec2 h = lnHash2(i + o); vec2 d = o + h - f; float q = dot(d, d) * (0.55 + 1.6 * h.x * h.y); if (q < best) { best = q; bd = d; bh = lnHash2(i + o + 57.0).x; } }
    float top = clamp(1.0 - 1.25 * best, 0.0, 1.0);
    return (0.60 + 0.42 * top) * (0.76 + 0.48 * bh) * (1.0 - 0.45 * dot(bd, toSun)) * (0.80 + 0.40 * lnNoise(p * 4.3)) * (0.86 + 0.28 * lnNoise(p * 9.7));
}
// the river of the view from the ground (stage-ground.js SCENES.river), its bends growing past what that view shows
float lnBends(float x, float k) { float far = smoothstep(1.2, 9.0, abs(x)); return 0.020 * sin(x / 0.165 + 0.5) + far * (0.8 * (lnNoise(vec2(x * 1.1, 3.0 + 9.0 * k)) - 0.5) + 3.0 * (lnNoise(vec2(x * 0.26, 11.0 + 5.0 * k)) - 0.5) + 9.0 * (lnNoise(vec2(x * 0.05, 23.0 + 7.0 * k)) - 0.5)); }
// … and others beside it every "apart" km, turned round by "turn": returns how far away the nearest one's middle is, and its half width (km)
vec2 lnRivers(vec2 q, float apart, float turn, float wide, float seed) {
    float c = cos(turn), s = sin(turn); q = vec2(c * q.x + s * q.y, c * q.y - s * q.x); float k = floor(q.y / apart + 0.5), own = seed < 0.5 && k == 0.0 ? 1.0 : 0.0;
    float y = q.y - k * apart - lnBends(q.x + 31.0 * k + 77.0 * seed, k + seed) * mix(min(1.0, apart / 16.0), 1.0, own) + 0.0486 * own;
    return vec2(abs(y), own > 0.5 ? 0.047 + 0.06 * smoothstep(3.0, 40.0, abs(q.x)) : wide * (0.6 + 0.9 * lnNoise(vec2(q.x * 0.03, k + seed))));
}
float lnWater(vec2 r) { float aa = max(0.004, 0.8 * lnPx); return (1.0 - smoothstep(r.y - aa, r.y + aa, r.x)) * min(1.0, 1.6 * r.y / max(lnPx, 1e-5)); }
vec3 lnLand(vec3 base, vec2 q, vec2 toSun) {
    float r = length(q); lnShade = 1.0; lnFine = 0.0;
    // the years after: (snow, ice on the water, dead woods, ferns) as they are on the ground there; the snow goes over into the map's own frost
    float snow = uCapYears.x, dead = uCapYears.z; base = mix(base, uCapSnow, snow * (1.0 - smoothstep(700.0, 2000.0, r)));
    // the lie of the land: woods and open ground, from tens of km down to a hundred metres; each layer goes when a pixel outgrows it
    float a = lnFbm(q / 26.0 + 3.0) - 0.5, b = lnFbm(q / 5.5 + 13.0) - 0.5, c = lnFbm(q / 1.2 + 29.0) - 0.5, e = lnNoise(q / 0.19 + 41.0) - 0.5;
    float w = 1.5 * a * lnSeen(9.0) + 1.5 * b * lnSeen(2.0) + 1.3 * c * lnSeen(0.5) + 0.55 * e * lnSeen(0.1), fine = lnSeen(1.0);
    vec3 col = base;
    if (uCapKind < 1.5) {
        // a wooded plain with rivers, or a wooded shore
        vec2 r1 = uCapKind < 0.5 ? lnRivers(q, 17.0, 0.0, 0.10, 0.0) : lnRivers(q, 38.0, 1.45, 0.08, 3.0), r2 = uCapKind < 0.5 ? lnRivers(q, 6.5, 1.12, 0.022, 1.0) : lnRivers(q, 9.0, 1.75, 0.014, 5.0);
        float water = max(lnWater(r1), 0.85 * lnWater(r2)), wetland = max(exp(-pow(r1.x / 1.1, 2.0)), 0.6 * exp(-pow(r2.x / 0.3, 2.0)));
        float open = uCapKind < 0.5 ? 1.0 - smoothstep(0.055, 0.17, r) : 1.0 - smoothstep(0.012, 0.06, q.y);      // (where the reader stood is clear of trees)
        float wood = smoothstep(-0.13, 0.05, w + 0.10 - 0.16 * wetland * fine - open - 0.14 * (1.0 - smoothstep(0.6, 3.5, r)) * lnSeen(0.3));
        vec3 trees = base * vec3(0.50, 0.62, 0.46), glade = mix(base * vec3(1.35, 1.30, 1.10), vec3(0.125, 0.125, 0.060), 0.5), marsh = vec3(0.095, 0.125, 0.045);
        if (dead + snow > 0.0) { trees = mix(trees, vec3(0.112, 0.096, 0.078), dead); glade = mix(glade, vec3(0.20, 0.17, 0.115), dead); marsh = mix(marsh, vec3(0.15, 0.125, 0.085), dead); glade = mix(glade, vec3(0.115, 0.150, 0.055), 0.75 * uCapYears.w); marsh = mix(marsh, vec3(0.095, 0.140, 0.050), uCapYears.w); trees = mix(trees, uCapSnow * mix(0.62, 0.74, dead), 0.85 * snow); glade = mix(glade, uCapSnow, snow); marsh = mix(marsh, uCapSnow, snow); }
        vec3 near = mix(mix(glade, marsh, 0.7 * wetland) * (1.0 + 0.7 * c + 0.4 * e), trees * (1.0 + 0.9 * c + 0.5 * a), wood);
        col = mix(base * (1.0 + 0.9 * w), near, lnSeen(3.0));
        float cr = lnSeen(0.016); if (cr > 0.0) lnShade = mix(1.0, lnCrowns(q / 0.0098, toSun), cr * wood);
        // a bar of sand along the water, on one side and then the other
        float bar = (1.0 - smoothstep(r1.y + 0.02, r1.y + 0.05, r1.x)) * step(0.52, lnNoise(q / 0.55 + 90.0)) * lnSeen(0.08); col = mix(col, vec3(0.30, 0.255, 0.18), 0.8 * bar * (1.0 - open * 0.0));
        lnShade = mix(lnShade, 1.0, max(bar, water)); col = mix(col, mix(vec3(0.020, 0.034, 0.030), uCapSnow * vec3(0.80, 0.84, 0.88), uCapYears.y), water); lnFine = water * (1.0 - uCapYears.y);
    } else {
        // lava country: broad steps, dark at their edges, thin scrub on them
        float z = lnFbm(q / 11.0 + 5.0) * 7.0 + 0.5 * lnNoise(q / 1.7), f = fract(z), k = floor(z);
        float scarp = smoothstep(0.80, 0.97, f) * (1.0 - smoothstep(0.985, 1.0, f)) * smoothstep(0.38, 0.62, lnNoise(q / 3.3 + 50.0)) * lnSeen(0.5);
        col = base * (1.0 + 0.9 * w) * mix(1.0, 0.80 + 0.40 * lnHash2(vec2(k, 3.0)).x, lnSeen(2.5)) * mix(1.0, 0.5, scarp); lnShade = 1.0 + 0.7 * (lnNoise(q / 0.011) - 0.5) * lnSeen(0.012) + 0.4 * (lnNoise(q / 0.05) - 0.5) * lnSeen(0.05);
    }
    float on = uCapOn * (1.0 - smoothstep(1500.0, 2500.0, r)); lnFine *= on; lnShade = mix(1.0, lnShade, on);
    return mix(base, col, on);
}
// the shore the reader stood on (stage-ground.js SCENES.shore), with coves growing past what that view shows: the height it stands for, m
float lnShoreH(vec2 q) { float x = q.x, far = smoothstep(0.5, 7.0, abs(x)); float s = q.y + 0.0092 + far * (1.6 * (lnNoise(vec2(x * 0.55, 2.0)) - 0.5) + 7.0 * (lnNoise(vec2(x * 0.09, 8.0)) - 0.5)); return clamp(s * 26.0, -70.0, 60.0); }
`;

const ROCK_FRAG = /* glsl */`
precision highp float; precision highp sampler3D;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamWorld; uniform vec3 uCentre; uniform sampler2D uField; uniform sampler3D uSunIn; uniform vec3 uSun; uniform float uTopKm; uniform vec3 uRockC; uniform float uGain; uniform float uFade;
${EARTH_SKY_GLSL}
${NOISE_GLSL}
const float RK_H0 = ${F(CLOUD.h0Km)}; const float RK_AH = ${F(Math.asinh(CLOUD.topKm / CLOUD.h0Km))}; const float RK_LOW = ${F(GLOW.shellKm)};
float rkRow(float h) { float q = h / RK_H0; return log(q + sqrt(q * q + 1.0)); }
// x: the rock's opacity per km at p; y: the share of the Sun's beam that reaches it there
vec2 rkAt(vec3 p) {
    float r = length(p), h = r - ES_R; if (h < RK_LOW || h > uTopKm) return vec2(0.0);
    vec3 n = p / r; float th = acos(clamp(n.y, -1.0, 1.0)) / 3.14159265, k = texture2D(uField, vec2(th, rkRow(h) / RK_AH)).r;
    return k <= 0.0 ? vec2(0.0) : vec2(k, texture(uSunIn, vec3(th, fract(atan(n.x, 1e-7 - n.z) / 6.28318531), rkRow(h) / rkRow(uTopKm))).r);
}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0); vec3 d = normalize(far.xyz / far.w), c = uCamWorld - uCentre;
    float R1 = ES_R + uTopKm, rc = length(c), t0 = 0.0, t1;
    if (rc > R1) { t0 = esRaySphere(c, d, R1); if (t0 < 0.0) discard; }
    t1 = esRaySphereFar(c, d, R1); float g = esRaySphere(c, d, ES_R + RK_LOW); if (g > 0.0) t1 = min(t1, g);
    // steps crowd toward the camera when it stands among the rock
    float inside = 1.0 - smoothstep(0.0, 0.6 * uTopKm, rc - ES_R), jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float Tr = 1.0, tp = t0; vec3 col = vec3(0.0);
    for (int i = 1; i <= RK_STEPS; i++) {
        float u = (float(i) - 0.5 + 0.8 * (jit - 0.5)) / float(RK_STEPS), t = t0 + (t1 - t0) * mix(u, u * u, inside), u1 = float(i) / float(RK_STEPS), tn = t0 + (t1 - t0) * mix(u1, u1 * u1, inside);
        vec3 p = c + d * t; vec2 q = rkAt(p); float k = q.x, dt = tn - tp; tp = tn; if (k * dt < 1e-5) continue;
        // clumps and streamers along the way it flies (display): the reckoning's cloud is smooth
        vec3 n = p / length(p); float a = atan(n.x, 1e-7 - n.z); k *= 0.45 + 1.1 * chxFbm(vec3(cos(a) * 9.0, sin(a) * 9.0, length(p) / 2600.0), 3);
        float take = Tr * (1.0 - exp(-k * dt)); col += take * q.y * uRockC; Tr *= exp(-k * dt); if (Tr < 0.004) break;
    }
    float al = (1.0 - Tr) * uFade;
    gl_FragColor = vec4(col * uGain * uFade, al);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const HAZE_FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamWorld; uniform vec3 uCentre; uniform vec3 uSun; uniform vec4 uHaze; uniform vec3 uHazeC; uniform float uMurk; uniform float uGain; uniform float uFade;
${EARTH_SKY_GLSL}
${NOISE_GLSL}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0); vec3 d = normalize(far.xyz / far.w), c = uCamWorld - uCentre;
    float base = uHaze.x, top = uHaze.y, R1 = ES_R + top, rc = length(c), t0 = 0.0, t1;
    if (rc > R1) { t0 = esRaySphere(c, d, R1); if (t0 < 0.0) discard; }
    t1 = esRaySphereFar(c, d, R1); float g = esRaySphere(c, d, ES_R); if (g > 0.0) t1 = min(t1, g);
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), Tr = 1.0, tp = t0, sunward = pow(max(dot(d, uSun), 0.0), 24.0); vec3 col = vec3(0.0);
    for (int i = 1; i <= HZ_STEPS; i++) {
        float u = (float(i) - 0.5 + 0.8 * (jit - 0.5)) / float(HZ_STEPS), u1 = float(i) / float(HZ_STEPS), t = t0 + (t1 - t0) * u * u, tn = t0 + (t1 - t0) * u1 * u1;
        vec3 p = c + d * t; float r = length(p), h = r - ES_R, dt = tn - tp; tp = tn; vec3 n = p / r;
        // billows along its top (drawn), and an edge a few kilometres deep
        float bil = chxFbm(n * 38.0, 3), lid = top - 5.0 * bil, k = uHaze.z / (top - base) * smoothstep(base - 3.0, base + 3.0, h) * (1.0 - smoothstep(lid - 4.0, lid, h)) * (0.75 + 0.5 * bil) + uMurk * exp(-max(h, 0.0) / 1.6);
        if (k * dt < 1e-6) continue;
        // the Sun's light at this height: a straight line in its logarithm between the top and the ground
        float mu = dot(n, uSun), day = smoothstep(-0.10, 0.12, mu) * (0.35 + 0.65 * max(mu, 0.0)), light = exp(uHaze.w * clamp((top - h) / (top - base), 0.0, 1.0));
        float take = Tr * (1.0 - exp(-k * dt)); col += take * light * day * (0.62 + 0.8 * bil) * (1.0 + 1.6 * sunward); Tr *= exp(-k * dt); if (Tr < 0.003) break;
    }
    gl_FragColor = vec4(col * uHazeC * uGain * uFade, (1.0 - Tr) * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const half = (data, w, h) => { const o = new Uint16Array(data.length); for (let i = 0; i < o.length; i++) o[i] = THREE.DataUtils.toHalfFloat(Math.min(6e4, data[i])); const n = data.length / w / h, t = new THREE.DataTexture(o, w, h, n === 4 ? THREE.RGBAFormat : THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };

/**
 * @param o.air     stage-air.js createAir()
 * @param o.planet  the planet's own patch for applyAir (stage.js), given the small waves of a sea seen from close by
 */
export function createClimb({ scene, air, centre, planet, low = false }) {
    const U = { uCapKind: { value: 0 }, uCapOn: { value: 1 }, uCapX: { value: new THREE.Vector3(1, 0, 0) }, uCapY: { value: new THREE.Vector3(0, 0, 1) }, uCapYears: { value: new THREE.Vector4(0, 0, 0, 0) }, uCapSnow: { value: new THREE.Vector3(0.8, 0.83, 0.88) } }, tab = A.hourTable(), nD = low ? 60 : 90, nB = low ? 36 : 48;
    air.uniforms.uHourTab.value = half(tab.data, tab.w, tab.h);
    const map = new Float32Array(nD * nB).fill(1), shadowTex = half(map, nD, nB); shadowTex.wrapT = THREE.RepeatWrapping; air.uniforms.uRockTab.value = shadowTex;
    const S = { on: false, at: null, kind: 0, topKm: 0, aloft: 0, rockOn: true };

    // ── 1. the land between ──
    const rings = low ? 96 : 150, segs = low ? 96 : 180, nV = 1 + rings * segs, pos = new Float32Array(3 * nV), nrm = new Float32Array(3 * nV), capQ = new Float32Array(2 * nV);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); geo.setAttribute('aCapQ', new THREE.BufferAttribute(capQ, 2));
    { const ix = []; for (let j = 0; j < segs; j++) ix.push(0, 1 + (j + 1) % segs, 1 + j); for (let i = 1; i < rings; i++) for (let j = 0; j < segs; j++) { const a = 1 + (i - 1) * segs + j, b = 1 + (i - 1) * segs + (j + 1) % segs; ix.push(a, b, a + segs, b, b + segs, a + segs); } geo.setIndex(ix); }
    const waves = low ? 'vec3(0.0)' : '(uCapX * (0.9 * (chxNoise(vec3(vCapQ / 0.055, 3.3)) - 0.5) * lnSeen(0.05) + 1.1 * (chxNoise(vec3(vCapQ / 0.4, 5.1)) - 0.5)) + uCapY * (0.9 * (chxNoise(vec3(vCapQ / 0.055, 8.8)) - 0.5) * lnSeen(0.05) + 1.1 * (chxNoise(vec3(vCapQ / 0.4, 1.9)) - 0.5)))';
    const look = planet(waves, 'max(pgO.sea * (1.0 - 0.7 * pgO.wave), lnFine)'), cap = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#1c4a6e', roughness: 0.95, metalness: 0, side: THREE.DoubleSide }));
    air.applyAir(cap.material, { ...look, uniforms: { ...look.uniforms, ...U }, vertexHead: 'attribute vec2 aCapQ; varying vec2 vCapQ;', vertexMove: 'vCapQ = aCapQ;', fragmentHead: `${look.fragmentHead}\n${LAND_GLSL}`,
        // (the crater's own scene has its own ground and sea, so nothing of this is drawn over it)
        fragmentColour: `if (length(vAirW.xz) < 452.0 && vAirW.y > -400.0) discard;
            lnPx = 0.5 * (length(dFdx(vCapQ)) + length(dFdy(vCapQ)));
            if (uCapKind > 0.5 && uCapKind < 1.5) { pgLocalW = uCapOn * (1.0 - smoothstep(9.0, 70.0, length(vCapQ))); pgLocalH = lnShoreH(vCapQ); }
            ${look.fragmentColour}
            // from low down one sees the sea's surface; its shallow floor comes through as the eye climbs over it (display)
            if (pgO.sea > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.030, 0.066, 0.076), uCapOn * 0.9 * (1.0 - smoothstep(0.02, 0.45, lnPx)));
            if (uPgReady > 0.5 && pgO.sea < 0.5) { vec2 lt = vec2(dot(uAirSun, uCapX), dot(uAirSun, uCapY)); diffuseColor.rgb = lnLand(diffuseColor.rgb, vCapQ, lt) * lnShade; } else { lnFine = 0.0; lnShade = 1.0; }` });
    cap.frustumCulled = false; cap.visible = false; cap.matrixAutoUpdate = false; scene.add(cap);
    /** Lay the piece round a place: `at` = { dDeg, bDeg } where it is drawn, `kind` = its landscape. */
    function setPlace(at, kind) {
        S.at = at; S.kind = { river: 0, shore: 1, plateau: 2 }[kind] ?? 0; U.uCapKind.value = S.kind;
        const B = A.basisAt(at.dDeg, at.bDeg), back = B.to.map((x) => -x), P = B.up.map((x) => x * R_KM), k0 = Math.log(CLIMB_DISPLAY.capKm / 0.02 + 1);
        U.uCapX.value.set(...B.right); U.uCapY.value.set(...back);
        nrm[1] = 1;
        for (let i = 1; i <= rings; i++) {
            const r = 0.02 * (Math.exp(i / rings * k0) - 1), a = r / R_KM, sa = Math.sin(a), ca = Math.cos(a);
            for (let j = 0; j < segs; j++) {
                const k = 1 + (i - 1) * segs + j, w = j / segs * 2 * Math.PI, x = Math.sin(w), z = -Math.cos(w), n = [sa * x, ca, sa * z];
                // it lies 2 km above the planet's own mesh; toward its edge, and toward the crater's scene, it comes down onto it
                const X = [0, 1, 2].map((q) => B.right[q] * n[0] + B.up[q] * n[1] + back[q] * n[2]), arc = Math.acos(Math.max(-1, Math.min(1, X[1]))) * R_KM;
                const e = Math.max(smooth(0.55, 0.95, r / CLIMB_DISPLAY.capKm), 1 - smooth(470, 760, arc)), h = -1.9 * e;
                nrm.set(n, 3 * k); capQ[2 * k] = r * x; capQ[2 * k + 1] = r * z;
                // (from the place itself, in doubles: near it the float has centimetres)
                pos[3 * k] = (R_KM + h) * n[0]; pos[3 * k + 1] = -2 * (R_KM + h) * Math.sin(a / 2) ** 2 + h; pos[3 * k + 2] = (R_KM + h) * n[2];
            }
        }
        for (const q of ['position', 'normal', 'aCapQ']) geo.attributes[q].needsUpdate = true;
        cap.matrix.makeBasis(new THREE.Vector3(...B.right), new THREE.Vector3(...B.up), new THREE.Vector3(...back)); cap.matrix.setPosition(P[0] + centre.x, P[1] + centre.y, P[2] + centre.z); cap.matrixWorldNeedsUpdate = true;
    }

    // ── 2. the rock in flight ──
    const { NT, NH } = { NT: CLOUD.thetaBins, NH: CLOUD.heightBins }, field = new Float32Array(NT * NH), fieldTex = half(field, NT, NH);
    const G3 = low ? { nD: 32, nB: 24, nH: 14 } : { nD: 48, nB: 36, nH: 20 }, inside = new Float32Array(G3.nD * G3.nB * G3.nH), sunTex = new THREE.Data3DTexture(new Uint16Array(inside.length), G3.nD, G3.nB, G3.nH);
    Object.assign(sunTex, { format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.ClampToEdgeWrapping, unpackAlignment: 1 }); sunTex.needsUpdate = true;
    const rockMat = new THREE.ShaderMaterial({
        defines: { RK_STEPS: low ? 24 : 72 },
        uniforms: { ...air.view, uCentre: air.uniforms.uAirCentre, uField: { value: fieldTex }, uSunIn: { value: sunTex }, uTopKm: { value: 1000 }, uRockC: { value: new THREE.Vector3(...CLIMB_DISPLAY.rockRgb).multiplyScalar(CLOUD.albedo / 4 * CLIMB_DISPLAY.rockGain) }, uGain: { value: 1.5 }, uFade: { value: 1 } },
        vertexShader: 'varying vec2 vNdc; void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: ROCK_FRAG,
        transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, fog: false });
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const rock = new THREE.Mesh(tri, rockMat); rock.frustumCulled = false; rock.renderOrder = 5; rock.visible = false; scene.add(rock);
    // ── 3. the haze of the years after ──
    const hazeMat = new THREE.ShaderMaterial({
        defines: { HZ_STEPS: low ? 14 : 30 },
        uniforms: { ...air.view, uCentre: air.uniforms.uAirCentre, uSun: air.uniforms.uAirSun, uHaze: { value: new THREE.Vector4(15, 60, 1, 0) }, uHazeC: { value: new THREE.Vector3(1, 1, 1) }, uMurk: { value: 0 }, uGain: { value: 1.5 }, uFade: { value: 1 } },
        vertexShader: 'varying vec2 vNdc; void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: HAZE_FRAG,
        transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, fog: false });
    const hazeMesh = new THREE.Mesh(tri, hazeMat); hazeMesh.frustumCulled = false; hazeMesh.renderOrder = 5; hazeMesh.visible = false; scene.add(hazeMesh);
    /** `haze`: ascent.js hazeAt (null = none); `years`: later.js's scenery at that moment (null = the first day). */
    function setYears(haze, years, murkPerM = 0) {
        S.haze = haze; U.uCapYears.value.set(years?.snow ?? 0, years?.ice ?? 0, years?.bare ?? 0, years?.ferns ?? 0); const dirt = 0.55 * (years?.dirt ?? 0); U.uCapSnow.value.set(0.80 - 0.50 * dirt, 0.83 - 0.54 * dirt, 0.88 - 0.60 * dirt);
        if (haze) { hazeMat.uniforms.uHaze.value.set(haze.baseKm, haze.topKm, haze.tau, Math.log(Math.max(haze.light, 1e-6))); hazeMat.uniforms.uMurk.value = 1000 * murkPerM; }
    }
    const refill = (tex, src) => { const d = tex.image.data; for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(Math.min(6e4, src[i])); tex.needsUpdate = true; };
    /** The moment the climb is held at: the Sun (stage axes) and witness.js's cloud, already put at that time. */
    function setMoment({ sun, cloud, t, fine = true }) {
        S.on = true; air.uniforms.uAirSun.value.set(...sun).normalize(); air.uniforms.uHourOn.value = 1;
        S.aloft = t > 0 && cloud ? cloud.aloftKg / cloud.totalKg : 0; const on = S.rockOn && t > 15 && S.aloft > 1e-3;
        air.uniforms.uRockOn.value = on ? 1 : 0; S.drawRock = on; S.shown = on ? A.grainsShown(t) : 0; rockMat.uniforms.uFade.value = S.shown;
        if (!on) return;
        A.rockField(cloud, field); refill(fieldTex, field);
        let top = 0; for (let j = 0; j < NH; j++) for (let i = 0; i < NT; i++) if (field[j * NT + i] > 2e-6) { top = j; break; }
        S.topKm = CLOUD.h0Km * Math.sinh((top + 1.5) / NH * Math.asinh(CLOUD.topKm / CLOUD.h0Km)); rockMat.uniforms.uTopKm.value = S.topKm;
        A.rockShadow(cloud, sun, { nD, nB, out: map }); refill(shadowTex, map);
        A.rockSun(cloud, sun, S.topKm, { ...G3, out: inside, steps: fine ? 12 : 7 }); refill(sunTex, inside);
    }
    return {
        cap, rock, haze: hazeMesh, setPlace, setMoment, setYears,
        clear() { S.on = false; setYears(null, null); cap.visible = rock.visible = hazeMesh.visible = false; air.uniforms.uHourOn.value = air.uniforms.uRockOn.value = 0; },
        /** What is drawn from height hKm: the rock not from under the air it is thrown over (the view from the ground draws that). */
        show(hKm, { opened = 1, haze = 1 } = {}) { cap.visible = S.on && !!S.at; hazeMesh.visible = S.on && !!S.haze && haze > 0.002; hazeMat.uniforms.uFade.value = haze; hazeMat.uniforms.uGain.value = air.uniforms.uAirGain.value * opened;
            if (hazeMesh.visible) { const c = CLIMB_DISPLAY.hazeRgb[S.haze.key], l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], [a, b] = CLIMB_DISPLAY.hazeGrey, L = A.hazeLight(S.haze, hKm), g = 1 - smooth(Math.log(a), Math.log(b), Math.log(L)), dim = 0.45 + 0.55 * (1 - g); hazeMat.uniforms.uHazeC.value.set(...[0.90, 0.99, 1.12].map((q, k) => (c[k] + (q * l - c[k]) * g) * CLIMB_DISPLAY.hazeGain * dim)); } rock.visible = S.on && S.shown > 0; rockMat.uniforms.uGain.value = air.uniforms.uAirGain.value * opened; },
        hide() { cap.visible = rock.visible = hazeMesh.visible = false; },
        /** test hooks: the invented detail, and the rock with its shadow, off (the browser gate's controls). */
        setDetail(on) { U.uCapOn.value = on ? 1 : 0; }, setRock(on) { S.rockOn = !!on; },
        get state() { return { on: S.on, at: S.at, kind: S.kind, rock: !!S.drawRock, rockTopKm: S.topKm, aloft: S.aloft, haze: S.haze, years: U.uCapYears.value.toArray(), detail: U.uCapOn.value }; },
        shadowAt: (n) => A.shadowAt(map, n, { nD, nB }), shadowMap: () => (S.drawRock ? map : null), shadowGrid: { nD, nB },
    };
}
function smooth(a, b, x) { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); }
