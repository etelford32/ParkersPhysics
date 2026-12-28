/**
 * earth-sky-pass.js — draws the sky behind everything while the camera is
 * inside the atmosphere (EarthView, plan 4.1). The radiance is
 * js/earth-sky.js's esSky — the SAME march the haze in front of the ground
 * uses (EARTH_FRAG under EARTH_SKY_INSIDE), so a distant ridge fades into
 * exactly the sky at its horizon. This module computes no physics.
 *
 * A full-screen triangle at the far plane, in the TRANSPARENT queue at a low
 * renderOrder, depth-tested and never writing depth: it lands only on pixels
 * nothing has drawn (the globe, the terrain and the stars are opaque and
 * drawn first), and it is ADDED, so the night sky keeps its stars and the
 * day sky outshines them (the page also dims the star points by day — a sky
 * added over stars does not remove them).
 *
 * The Sun's disc is drawn at its true angular radius, dimmed and reddened by
 * the view path; its level (SUN_DISC_GAIN) is a DISPLAY choice — the real
 * disc is ~46 000 × the zenith-beam unit and would be one white blob through
 * the tone curve either way.
 */

import * as THREE from 'three';
import { EARTH_SKY, EARTH_SKY_GLSL, insideWeight } from './earth-sky.js';

export const SUN_DISC_GAIN = 24;

// FROM SPACE (2026-12-27) the same march draws the air along the limb. Air
// whose scale heights are stretched ×E around a planet of radius R is, ray for
// ray, unstretched air around a planet of radius R/E (every vertical column is
// unchanged), so the stretch needs no second model: only the radius, and the
// camera's position over it, become uniforms. E is 1 below 100 km of camera
// altitude, where this is the sky it always was.
export const SPACE_SKY_GLSL = EARTH_SKY_GLSL.replace(/const float ES_R {6}= [^;]+;/, '#define ES_R u_es_r');
if (SPACE_SKY_GLSL === EARTH_SKY_GLSL) throw new Error('earth-sky-pass: the planet radius was not found in EARTH_SKY_GLSL');

const VERT = /* glsl */`
varying vec2 vNdc;
void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.99999, 1.0);
}`;

const FRAG = /* glsl */`
precision highp float;
varying vec2 vNdc;
uniform mat4  u_inv_vp;      // inverse(projection * view), world space
uniform vec3  u_cam_km;      // camera, km, Earth-centred
uniform vec3  u_cam_world;   // camera, world units
uniform vec3  u_sun;         // unit, world
uniform float u_weight;      // insideWeight(camera altitude)
uniform int   u_steps;
uniform float u_sun_gain;
uniform float u_es_r;      // the planet's radius over the air's stretch, km
${SPACE_SKY_GLSL}
void main() {
    vec4 far = u_inv_vp * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(far.xyz / far.w - u_cam_world);
    vec3 col = esSky(u_cam_km, d, u_sun, u_steps);
    // The Sun's disc, through the whole view path (only where the ray misses the ground).
    float cosA = dot(d, u_sun);
    float rad = ES_SUN_RAD;
    if (cosA > cos(rad * 1.5) && esRaySphere(u_cam_km, d, ES_R) < 0.0) {
        float a = acos(clamp(cosA, -1.0, 1.0));
        float edge = 1.0 - smoothstep(rad * 0.85, rad * 1.15, a);
        float mu = sqrt(max(1.0 - (a / rad) * (a / rad), 0.0));
        float limb = 0.4 + 0.6 * mu;
        vec3 tSun = esSunTrans(u_cam_km, d);
        col += u_sun_gain * edge * limb * tSun;
    }
    gl_FragColor = vec4(col * u_weight, 1.0);
}`;

export class EarthSkyPass {
    /** @param {{ steps?: number }} opts */
    constructor({ steps = EARTH_SKY.skySteps } = {}) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
        this.uniforms = {
            u_inv_vp:   { value: new THREE.Matrix4() },
            u_cam_km:   { value: new THREE.Vector3() },
            u_cam_world: { value: new THREE.Vector3() },
            u_sun:      { value: new THREE.Vector3(1, 0, 0) },
            u_weight:   { value: 0 },
            u_steps:    { value: steps },
            u_sun_gain: { value: SUN_DISC_GAIN },
            u_es_r:     { value: EARTH_SKY.R },
        };
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
            transparent: true, depthTest: true, depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = -20;
        this.mesh.visible = false;
        this.enabled = true;
        this.space = true;      // draw the air along the limb from above it too
        this.air = true;        // …while the page's Atmosphere switch is on
        // Test hook only: a weight to use instead of the camera's altitude
        // (null = the real rule). The orbit gate forces 1 at 400 km as its
        // negative control: a leaking inside path must change the frame.
        this.forceWeight = null;
        this._m = new THREE.Matrix4();
    }

    /**
     * Per frame. camera: the scene camera; sunWorld: unit Sun direction;
     * rEarth: the world radius of the sea-level sphere (Earth at the origin).
     * stretch: how far the air is exaggerated (js/atmo-scale.js airExaggerationAt).
     * Returns the INSIDE weight (the haze in front of the ground, the stars).
     */
    update(camera, sunWorld, rEarth = 1, stretch = 1) {
        const hKm = (camera.position.length() / rEarth - 1) * EARTH_SKY.R;
        const w = !this.enabled ? 0 : (this.forceWeight ?? insideWeight(hKm));
        const drawn = this.enabled && this.space && this.air && this.forceWeight === null ? 1 : w;
        this.uniforms.u_weight.value = drawn;
        this.mesh.visible = drawn > 0;
        if (drawn <= 0) return 0;
        const Rkm = EARTH_SKY.R / Math.max(1, stretch);
        this.uniforms.u_es_r.value = Rkm;
        camera.updateMatrixWorld();
        this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
        this.uniforms.u_inv_vp.value.copy(this._m);
        this.uniforms.u_cam_world.value.copy(camera.position);
        this.uniforms.u_cam_km.value.copy(camera.position).multiplyScalar(Rkm / rEarth);
        this.uniforms.u_sun.value.copy(sunWorld).normalize();
        return w;
    }
}
