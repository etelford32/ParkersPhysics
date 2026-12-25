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
 *  2. THE FIREBALL AND THE PLUME are one emission march: a soft ball of the
 *     kernel's fireball radius and a widening column up the tunnel the body
 *     cut (atmosphere.js plumeState), each glowing at a TEMPERATURE handed in
 *     by the stage (glow.js) and coloured by Planck's law through a ramp
 *     baked from glow.js `blackbodyLut`. Brightness goes as T⁴ (capped for
 *     the display). The billows are noise — display — and so is the fact that
 *     the fireball is drawn translucent: the real one is opaque until it
 *     cools to ~3000 K, and would hide the crater being dug under it.
 *
 *  3. THE GLOWING SKY of re-entering ejecta: a shell at glow.js GLOW.shellKm
 *     whose brightness at each distance from the crater is the kernel's flux
 *     profile (a 1-D texture the stage refills when the clock moves), longer
 *     sight-lines through the thin layer brighter (capped), coloured as a
 *     blackbody at the spherules' temperature. The streaks in it are display.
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

export const AIR_DISPLAY = Object.freeze({
    gain: 1.5,            // sky-model units → scene exposure: white ground under this 20° Sun is ~0.35 in the model's units, ~0.52 under the stage's lights
    sunDisc: 30,          // the Sun's disc (the real one is ~46 000× the zenith beam: white either way)
    fireGain: 0.9,        // emission march → scene exposure
    fireKappa: 0.55,       // optical depth through the fireball's centre at full opacity (translucent on purpose)
    reentryGain: 0.34,
    reentryLight: 0.55,   // the ground under the glowing sky, at show = 1, per unit albedo (display: the real sky there out-shines the Sun, mostly in infrared)     // the glowing shell at show = 1, seen straight up
    slantMax: 3,          // longest sight-line boost through the thin glowing layer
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

const SKY_FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamWorld; uniform vec3 uCamKm; uniform vec3 uSun;
uniform float uGain; uniform float uDim; uniform float uDust; uniform vec3 uDustTint; uniform float uSunGain; uniform int uSteps;
${EARTH_SKY_GLSL}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(far.xyz / far.w - uCamWorld);
    vec3 col = esSky(uCamKm, d, uSun, uSteps);
    float cosA = dot(d, uSun);
    if (cosA > cos(ES_SUN_RAD * 1.5) && esRaySphere(uCamKm, d, ES_R) < 0.0) {
        float a = acos(clamp(cosA, -1.0, 1.0));
        float edge = 1.0 - smoothstep(ES_SUN_RAD * 0.85, ES_SUN_RAD * 1.15, a);
        float mu = sqrt(max(1.0 - (a / ES_SUN_RAD) * (a / ES_SUN_RAD), 0.0));
        col += uSunGain * edge * (0.4 + 0.6 * mu) * esSunTrans(uCamKm, d);
    }
    // under the dust the light that is left is the dust's own colour (display tint; how much is the kernel's)
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, lum * uDustTint * 1.6, uDust) * uDim * uGain;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const EMIT_FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamWorld; uniform vec3 uCentre; uniform float uEarthR;
uniform sampler2D uBB; uniform vec2 uBBRange;
uniform float uFbR; uniform float uFbY; uniform float uFbA; uniform float uFbT;
uniform vec3 uPlAxis; uniform float uPlLen; uniform float uPlR0; uniform float uPlR1; uniform float uPlA; uniform float uPlT;
uniform float uFireGain; uniform float uKappa; uniform float uTime; uniform int uStepsF; uniform int uOct;
uniform sampler2D uReTex; uniform float uReOn; uniform float uShellR; uniform vec3 uReColor; uniform float uReGain; uniform float uSlantMax;
${NOISE_GLSL}
vec2 chxSphere(vec3 oc, vec3 d, float r) {
    float b = dot(oc, d); float c = dot(oc, oc) - r * r; float h = b * b - c;
    if (h < 0.0) return vec2(1.0, -1.0);
    h = sqrt(h); return vec2(-b - h, -b + h);
}
vec3 chxHot(float Tk) {
    float u = clamp((Tk - uBBRange.x) / (uBBRange.y - uBBRange.x), 0.0, 1.0);
    float p = Tk / 3000.0; p = p * p; p = min(p * p, 2.0);
    return texture2D(uBB, vec2(u, 0.5)).rgb * p;
}
float chxReentry(vec3 p, vec3 d) {
    float u = acos(clamp(p.y / uShellR, -1.0, 1.0)) / 3.14159265;
    float f = texture2D(uReTex, vec2(u, 0.5)).r;
    if (f <= 0.0005) return 0.0;
    float slant = min(1.0 / max(abs(dot(normalize(p), d)), 1e-3), uSlantMax);
    // streaks along the way the rock is travelling (outward from the crater): display
    vec3 q = p / 55.0; float n = chxNoise(vec3(q.x * 2.3, q.y * 0.6, q.z * 2.3)) * 0.6 + chxNoise(q * 6.1) * 0.4;
    return f * slant * (0.55 + 0.9 * n);
}
void main() {
    vec4 far = uInvVP * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(far.xyz / far.w - uCamWorld);
    vec3 oc = uCamWorld - uCentre;
    vec2 g = chxSphere(oc, d, uEarthR);
    float tMax = (g.x <= g.y && g.x > 0.0) ? g.x : 1e9;
    vec3 col = vec3(0.0);
    // the glowing shell
    if (uReOn > 0.5) {
        vec2 s = chxSphere(oc, d, uShellR);
        if (s.x <= s.y) {
            if (s.x > 0.0 && s.x < tMax) col += uReColor * chxReentry(oc + d * s.x, d) * uReGain;
            if (s.y > 0.0 && s.y < tMax) col += uReColor * chxReentry(oc + d * s.y, d) * uReGain;
        }
    }
    // the fireball and the plume: one march through the ball that holds both
    if (uFbA > 0.003 || uPlA > 0.003) {
        float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        float Tr = 1.0;
        // (a) the fireball
        if (uFbA > 0.003 && uFbR > 0.5) {
            vec3 c = vec3(0.0, uFbY, 0.0);
            vec2 s = chxSphere(uCamWorld - c, d, uFbR * 1.45);
            float t0 = max(s.x, 0.0); float t1 = min(s.y, tMax);
            if (s.x <= s.y && t1 > t0) {
                float fn = float(uStepsF); float dt = (t1 - t0) / fn;
                for (int i = 0; i < 64; i++) {
                    if (i >= uStepsF) break;
                    vec3 p = uCamWorld + d * (t0 + (float(i) + jit) * dt);
                    vec3 q = p - c; float rf = length(q) / uFbR;
                    float n = chxFbm(q / (0.22 * uFbR) + vec3(0.0, -uTime * 0.05, 0.0), uOct);
                    float dens = exp(-4.0 * rf * rf) * (0.55 + 0.9 * n) * uFbA;
                    float Tk = uFbT * (0.5 + 0.5 * exp(-7.0 * rf * rf)) * (0.8 + 0.4 * n);
                    float tau = dens * dt / uFbR * uKappa * 2.0;
                    col += Tr * chxHot(Tk) * (1.0 - exp(-tau)) * uFireGain;
                    Tr *= exp(-tau);
                }
            }
        }
        // (b) the plume up the tunnel
        if (uPlA > 0.003 && uPlLen > 1.0) {
            vec3 mid = uPlAxis * (0.5 * uPlLen);
            float rb = 0.5 * uPlLen + 2.2 * uPlR1;
            vec2 s = chxSphere(uCamWorld - mid, d, rb);
            float t0 = max(s.x, 0.0); float t1 = min(s.y, tMax);
            if (s.x <= s.y && t1 > t0) {
                float fn = float(uStepsF); float dt = (t1 - t0) / fn;
                for (int i = 0; i < 64; i++) {
                    if (i >= uStepsF) break;
                    vec3 p = uCamWorld + d * (t0 + (float(i) + jit) * dt);
                    float sA = dot(p, uPlAxis); float u = sA / uPlLen;
                    if (u < -0.05 || u > 1.25) continue;
                    vec3 pr = p - sA * uPlAxis;
                    float a = mix(uPlR0, uPlR1, clamp(u, 0.0, 1.0));
                    // the column, and the head it ends in
                    float colm = exp(-dot(pr, pr) / (a * a)) * smoothstep(-0.02, 0.06, u) * (1.0 - smoothstep(0.85, 1.02, u)) * sqrt(uPlR0 / a);
                    vec3 hq = p - uPlAxis * (0.93 * uPlLen); float ha = 1.35 * uPlR1;
                    float head = 0.55 * exp(-dot(hq, hq) / (ha * ha));
                    float n = chxFbm(p / (0.5 * a + 4.0) - uPlAxis * (uTime * 0.25), uOct);
                    float dens = (colm + head) * (0.4 + 1.2 * n) * uPlA;
                    if (dens < 0.002) continue;
                    float Tk = uPlT * (1.15 - 0.45 * clamp(u, 0.0, 1.0)) * (0.8 + 0.4 * n);
                    float tau = dens * dt / (a + 6.0) * uKappa;
                    col += Tr * chxHot(Tk) * (1.0 - exp(-tau)) * uFireGain;
                    Tr *= exp(-tau);
                }
            }
        }
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

function fullscreen(frag, uniforms, { depthTest, order }) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const mat = new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VERT, fragmentShader: frag, uniforms, transparent: true, depthTest, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = order;
    return mesh;
}

/**
 * @param {object} o
 * @param {THREE.Vector3} o.centre  the Earth's centre in world km
 * @param {THREE.Vector3} o.sunDir  unit, world
 * @param {Float32Array} o.blackbody  glow.js blackbodyLut(n) and its range
 * @param {'high'|'low'} o.quality
 */
export function createAir({ centre, sunDir, blackbody, blackbodyRange, quality = 'high', reentryN = 256, shellKm = 70 }) {
    const R = EARTH_SKY.R, hi = quality === 'high';
    const n = blackbody.length / 4, bb8 = new Uint8Array(n * 4);
    for (let i = 0; i < bb8.length; i++) bb8[i] = Math.round(255 * Math.max(0, Math.min(1, blackbody[i])));
    const bbTex = new THREE.DataTexture(bb8, n, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    bbTex.minFilter = bbTex.magFilter = THREE.LinearFilter; bbTex.needsUpdate = true;
    const re8 = new Uint8Array(reentryN * 4);
    const reTex = new THREE.DataTexture(re8, reentryN, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    reTex.minFilter = reTex.magFilter = THREE.LinearFilter; reTex.needsUpdate = true;

    // shared by every patched material and both passes
    const U = {
        uAirCentre: { value: centre.clone() }, uAirCam: { value: new THREE.Vector3(0, R + 1, 0) }, uAirSun: { value: sunDir.clone().normalize() },
        uAirGain: { value: AIR_DISPLAY.gain }, uAirOn: { value: 1 }, uReTex: { value: reTex }, uReColor: { value: new THREE.Vector3(1, 0.3, 0.05) }, uReLight: { value: AIR_DISPLAY.reentryLight }, uBB: { value: bbTex }, uBBRange: { value: new THREE.Vector2(...blackbodyRange) },
    };
    const inv = { value: new THREE.Matrix4() }, camW = { value: new THREE.Vector3() };
    const sky = fullscreen(SKY_FRAG, {
        uInvVP: inv, uCamWorld: camW, uCamKm: U.uAirCam, uSun: U.uAirSun, uGain: { value: AIR_DISPLAY.gain }, uDim: { value: 1 }, uDust: { value: 0 },
        uDustTint: { value: new THREE.Vector3(...AIR_DISPLAY.dustTint) }, uSunGain: { value: AIR_DISPLAY.sunDisc }, uSteps: { value: hi ? EARTH_SKY.skySteps : 12 },
    }, { depthTest: true, order: -20 });
    const emit = fullscreen(EMIT_FRAG, {
        uInvVP: inv, uCamWorld: camW, uCentre: U.uAirCentre, uEarthR: { value: R }, uBB: U.uBB, uBBRange: U.uBBRange,
        uFbR: { value: 0 }, uFbY: { value: 0 }, uFbA: { value: 0 }, uFbT: { value: 3000 },
        uPlAxis: { value: new THREE.Vector3(0, 1, 0) }, uPlLen: { value: 0 }, uPlR0: { value: 1 }, uPlR1: { value: 1 }, uPlA: { value: 0 }, uPlT: { value: 3000 },
        uFireGain: { value: AIR_DISPLAY.fireGain }, uKappa: { value: AIR_DISPLAY.fireKappa }, uTime: { value: 0 }, uStepsF: { value: hi ? 40 : 20 }, uOct: { value: hi ? 4 : 2 },
        uReTex: U.uReTex, uReOn: { value: 0 }, uShellR: { value: R + shellKm }, uReColor: U.uReColor, uReGain: { value: AIR_DISPLAY.reentryGain }, uSlantMax: { value: AIR_DISPLAY.slantMax },
    }, { depthTest: false, order: 4 });
    const m4 = new THREE.Matrix4(), v = new THREE.Vector3();

    /** Patch one of three's lit materials: the haze of the air between the camera and each fragment, before the tone curve. */
    function applyAir(material, extra = null) {
        material.fog = false;
        material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, U, extra?.uniforms ?? {});
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\nvarying vec3 vAirW;\n${extra?.vertexHead ?? ''}`)
                .replace('#include <project_vertex>', `${extra?.vertexMove ?? ''}\n#include <project_vertex>\nvAirW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
            if (extra?.vertexNormal) shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${extra.vertexNormal}`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>\nvarying vec3 vAirW;\nuniform vec3 uAirCentre; uniform vec3 uAirCam; uniform vec3 uAirSun; uniform float uAirGain; uniform float uAirOn;\nuniform sampler2D uBB; uniform vec2 uBBRange; uniform sampler2D uReTex; uniform vec3 uReColor; uniform float uReLight;\n${EARTH_SKY_GLSL}\n${extra?.fragmentHead ?? ''}`)
                .replace('#include <tonemapping_fragment>', `
                    if (uAirOn > 0.5) {
                        vec3 airP = vAirW - uAirCentre; float airR = length(airP); airP *= max(airR, ES_R + 0.01) / airR;
                        // the sky overhead is glowing where rock is coming back in: it lights the ground under it, day or night
                        gl_FragColor.rgb += diffuseColor.rgb * uReColor * (texture2D(uReTex, vec2(acos(clamp(airP.y / max(airR, 1.0), -1.0, 1.0)) / 3.14159265, 0.5)).r * uReLight * gl_FragColor.a);
                        vec3 airC = uAirCam; vec3 airD = normalize(airP - airC);
                        if (length(airC) > ES_R + ES_TOP) { float tIn = esRaySphere(airC, airD, ES_R + ES_TOP); if (tIn > 0.0) airC += airD * tIn; }
                        vec3 airT; vec3 airS = esGroundHaze(airC, airP, uAirSun, ${hi ? 8 : 5}, airT);
                        gl_FragColor.rgb = gl_FragColor.rgb * airT + airS * uAirGain * gl_FragColor.a;
                    }
                    #include <tonemapping_fragment>`);
            if (extra?.fragmentEmissive) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${extra.fragmentEmissive}`);
        };
        material.needsUpdate = true;
        return material;
    }

    return {
        sky, emit, uniforms: U, applyAir, quality,
        /** Refill the re-entry ramp: `show` is n values 0–1 (the kernel's display stretch of its flux), crater → antipode. */
        setReentry(show, colour) {
            let any = false;
            for (let i = 0; i < reentryN; i++) { const x = Math.round(255 * Math.max(0, Math.min(1, show[i]))); re8[4 * i] = x; if (x > 0) any = true; }
            reTex.needsUpdate = true; emit.material.uniforms.uReOn.value = any ? 1 : 0;
            if (colour) emit.material.uniforms.uReColor.value.set(colour[0], colour[1], colour[2]);
            return any;
        },
        setFire(f) {
            const u = emit.material.uniforms;
            u.uFbR.value = f.radiusKm; u.uFbY.value = f.liftKm; u.uFbA.value = f.opacity; u.uFbT.value = f.temperatureK;
            u.uPlAxis.value.copy(f.axis); u.uPlLen.value = f.plumeLenKm; u.uPlR0.value = f.plumeR0; u.uPlR1.value = f.plumeR1; u.uPlA.value = f.plumeOpacity; u.uPlT.value = f.plumeK;
            u.uTime.value = f.t;
        },
        /** dim: the kernel's display stretch of the sunlight left; dust: 1 − the light fraction. */
        setLight(dim, dust) { sky.material.uniforms.uDim.value = dim; sky.material.uniforms.uDust.value = dust; U.uAirGain.value = AIR_DISPLAY.gain * dim; },
        setEnabled(on) { sky.visible = emit.visible = !!on; U.uAirOn.value = on ? 1 : 0; },
        /** Per frame, after the camera has moved. */
        update(camera) {
            camera.updateMatrixWorld();
            m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert(); inv.value.copy(m4);
            camW.value.copy(camera.position);
            v.copy(camera.position).sub(U.uAirCentre.value); const r = v.length();
            if (r < R + 0.02) v.multiplyScalar((R + 0.02) / r);
            U.uAirCam.value.copy(v);
        },
        get state() { const u = emit.material.uniforms; return { reentryOn: u.uReOn.value > 0.5, fireballR: u.uFbR.value, fireballK: u.uFbT.value, plumeLen: u.uPlLen.value, plumeK: u.uPlT.value, steps: u.uStepsF.value, skySteps: sky.material.uniforms.uSteps.value }; },
    };
}
