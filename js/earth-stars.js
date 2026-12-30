/**
 * earth-stars.js — draws js/earth-star-field.js's stars behind EarthView's planet: points at
 * infinity, added to whatever dark sky is there. No list, no stars.
 */
import * as THREE from 'three';
import { starField } from './earth-star-field.js';

const VERT = /* glsl */`
attribute vec3 aColour;
attribute float aSize;
uniform float u_px;         // device pixels per CSS pixel
uniform vec3  u_cam;        // camera, planet radii
uniform float u_air_r;      // top of the thick air as drawn, planet radii
varying vec3 vColour;
void main() {
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = p.xyww;                    // at infinity: behind everything
    gl_Position.z = 0.99999 * p.w;
    gl_PointSize = aSize * u_px + 1.0;
    // A star seen through the lit band of air along the limb is drowned by it.
    float along = dot(u_cam, position);
    float b = length(cross(u_cam, position));
    float clear = along > 0.0 ? 1.0 : smoothstep(1.0, u_air_r, b);
    vColour = aColour * clear;
}`;
const FRAG = /* glsl */`
uniform float u_opacity;
varying vec3 vColour;
void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-r * r * 3.2) * (1.0 - smoothstep(0.85, 1.0, r));
    gl_FragColor = vec4(vColour * a * u_opacity * 1.6, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

export class EarthStars {
    constructor() {
        this.uniforms = { u_opacity: { value: 1 }, u_px: { value: 1 }, u_cam: { value: new THREE.Vector3(0, 0, 3) }, u_air_r: { value: 1.03 } };
        this.geometry = new THREE.BufferGeometry();
        this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
        this.points = new THREE.Points(this.geometry, new THREE.ShaderMaterial({
            vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
            transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        this.points.frustumCulled = false;
        this.points.renderOrder = -25;      // before the sky pass, after the opaque planet that hides them
        this.count = 0;
        this.status = 'loading';
    }
    /** One fetch. A failure leaves the sky empty and says so in `status`. */
    async load(url = '/data/skyview/sky-catalog.json') {
        try {
            const r = await fetch(url);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const f = starField((await r.json()).stars);
            this.geometry.setAttribute('position', new THREE.BufferAttribute(f.position, 3));
            this.geometry.setAttribute('aColour', new THREE.BufferAttribute(f.colour, 3));
            this.geometry.setAttribute('aSize', new THREE.BufferAttribute(f.size, 1));
            this.geometry.setDrawRange(0, f.n);
            this.count = f.n; this.status = 'ready';
        } catch (e) { this.status = `unavailable: ${e?.message ?? e}`; }
        return this.count;
    }
    /** Per frame. opacity: 0 in daylight under the sky; airKm: drawn height of the thick air. */
    update(camera, { opacity = 1, airTopR = 1.03, pixelRatio = 1 } = {}) {
        this.uniforms.u_opacity.value = opacity;
        this.uniforms.u_px.value = pixelRatio;
        this.uniforms.u_cam.value.copy(camera.position);
        this.uniforms.u_air_r.value = airTopR;
        this.points.visible = this.count > 0 && opacity > 0.002;
    }
}
