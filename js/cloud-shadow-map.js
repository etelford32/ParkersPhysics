/**
 * js/cloud-shadow-map.js — the ground's cloud shadow, cast by the cloud field
 * ═══════════════════════════════════════════════════════════════════════════
 * EarthView plan 4.3. Renders, into a small target over a window round the
 * camera (js/cloud-shadow.js shadowBox), the transmittance of the SUN'S BEAM
 * from each ground point up through the cloud volume. The field is the
 * volume's own (js/cloud-volume.js CLOUD_FIELD_GLSL: the same column, noise,
 * flow map, decks, LCL base and observed top), integrated in real kilometres
 * with the volume's own extinction per km (sigmaPerKm). EARTH_FRAG (under
 * EARTH_CLOUD_SHADOW_MAP) multiplies the direct beam by it; it never touches
 * the sky light, and the drawn volume is not changed.
 *
 * Uniforms are the volume's ENTRIES, re-copied by reference before every
 * render (the rain shafts' rule), so a planted or swapped field reaches the
 * shadow too. The texture holds T in R (8 bit is plenty for a beam factor).
 *
 * Cost: one quad of size² fragments × CLOUD_SHADOW.steps cheap density
 * samples, re-rendered only when the window moves, the Sun turns, the cloud
 * clock advances or `intervalMs` has passed — never per frame.
 */
import * as THREE from 'three';
import { CLOUD_FIELD_GLSL } from './cloud-volume.js';
import { CLOUD_SHADOW, CS_RAY_GLSL, shadowBox } from './cloud-shadow.js';

const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FRAG = /* glsl */`
precision highp float;
${CLOUD_FIELD_GLSL}
${CS_RAY_GLSL}
varying vec2 vUv;
uniform vec4  u_cs_box;      // lonMin, latMin, lonSpan, latSpan (degrees)
uniform vec3  u_cs_sun;      // the Sun in the Earth-fixed frame (earthU.u_sun_dir_obj)
uniform float u_cs_vertical; // test control: march straight up (no offset) — 0 in use
void main() {
    float lat = radians(u_cs_box.y + vUv.y * u_cs_box.w);
    float lon = radians(u_cs_box.x + vUv.x * u_cs_box.z);
    vec3  n   = latLonToNormal(lat, lon);
    vec3  sun = normalize(u_cs_sun);
    float mu  = dot(n, sun);
    if (mu <= 0.0) { gl_FragColor = vec4(1.0); return; }   // night: no beam to stop
    if (u_cs_vertical > 0.5) { sun = n; mu = 1.0; }
    const int N = ${CLOUD_SHADOW.steps};
    float dh  = (VOL_TOP_KM - VOL_BASE_KM) / float(N);
    float tau = 0.0;
    for (int i = 0; i < ${CLOUD_SHADOW.steps}; i++) {
        float h = VOL_BASE_KM + (float(i) + 0.5) * dh;
        vec3  p = n * CS_R_KM + sun * csPathToAlt(mu, h);
        vec3  nObj = normalize(p);
        Column col = columnAt(nObj);
        tau += densityGeo(nObj, h, col, true) * csPathPerAlt(mu, h) * dh;
    }
    float T = exp(-tau * sigmaPerKm());
    gl_FragColor = vec4(T, 0.0, 0.0, 1.0);
}`;

export class CloudShadowMap {
    /**
     * @param {THREE.WebGLRenderer} renderer
     * @param {object} volumeUniforms   cloudVolumeU (entries are re-copied each render)
     * @param {{ size?: number, intervalMs?: number }} [o]
     */
    constructor(renderer, volumeUniforms, { size = 512, intervalMs = 250 } = {}) {
        this.vu = volumeUniforms;
        this.size = size;
        this.intervalMs = intervalMs;
        this.rt = new THREE.WebGLRenderTarget(size, size, {
            type: THREE.UnsignedByteType, format: THREE.RGBAFormat,
            minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
            wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
            depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
        });
        this.uniforms = {
            u_cs_box: { value: new THREE.Vector4(-180, -90, 360, 180) },
            u_cs_sun: { value: new THREE.Vector3(1, 0, 0) },
            u_cs_vertical: { value: 0 },
        };
        this.material = new THREE.ShaderMaterial({
            vertexShader: VERT, fragmentShader: FRAG,
            uniforms: { ...volumeUniforms, ...this.uniforms },
            defines: { GEO_SEAMLESS: 1 },
            extensions: { derivatives: true },
            depthTest: false, depthWrite: false,
        });
        this.scene = new THREE.Scene();
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
        this.quad.frustumCulled = false;
        this.scene.add(this.quad);
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this.box = null;          // the window the texture currently holds
        this.renders = 0;
        this._last = { t: -Infinity, sun: new THREE.Vector3(), sim: NaN, key: '' };
    }

    get texture() { return this.rt.texture; }

    /**
     * Re-render if due. `view` = { lat, lon, altKm } of the camera's sub-point;
     * `sunObj` the Earth-fixed Sun; `simSec` the cloud clock. Returns true when it drew.
     */
    tick(renderer, nowMs, { view, sunObj, simSec, force = false }) {
        const box = shadowBox(view);
        const key = `${box.lonMin.toFixed(4)},${box.latMin.toFixed(4)},${box.lonSpan.toFixed(4)},${box.latSpan.toFixed(4)}`;
        const L = this._last;
        const sunMoved = L.sun.lengthSq() === 0 || L.sun.angleTo(sunObj) > 0.2 * Math.PI / 180;
        const due = force || key !== L.key || sunMoved
            || (nowMs - L.t >= this.intervalMs && simSec !== L.sim);
        if (!due) return false;
        this.render(renderer, box, sunObj);
        L.t = nowMs; L.key = key; L.sun.copy(sunObj); L.sim = simSec;
        return true;
    }

    render(renderer, box, sunObj) {
        // The volume's entries, by reference, as they are NOW (a planted field
        // replaces entry objects on cloudVolumeU; the shafts' rule).
        const u = this.material.uniforms;
        for (const k of Object.keys(this.vu)) u[k] = this.vu[k];
        this.uniforms.u_cs_box.value.set(box.lonMin, box.latMin, box.lonSpan, box.latSpan);
        this.uniforms.u_cs_sun.value.copy(sunObj);
        const prev = renderer.getRenderTarget(), auto = renderer.autoClear;
        renderer.setRenderTarget(this.rt);
        renderer.autoClear = false;
        renderer.render(this.scene, this.camera);
        renderer.setRenderTarget(prev);
        renderer.autoClear = auto;
        this.box = box;
        this.renders++;
    }

    /** Test hook: the map's R channel (T × 255) row-major, row 0 = the window's SOUTH edge. */
    read(renderer) {
        const n = this.size, buf = new Uint8Array(n * n * 4);
        renderer.readRenderTargetPixels(this.rt, 0, 0, n, n, buf);
        const t = new Uint8Array(n * n);
        for (let i = 0; i < n * n; i++) t[i] = buf[i * 4];
        return t;
    }

    dispose() { this.rt.dispose(); this.quad.geometry.dispose(); this.material.dispose(); }
}
