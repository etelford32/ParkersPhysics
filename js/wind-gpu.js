/**
 * wind-gpu.js — wind trails moved and drawn on the graphics card (EARTHVIEW_VISUALS_PLAN.md Step 6.3).
 *
 * EVEN AT EVERY ZOOM, by construction rather than by tuning:
 *   · a particle is born at a random point of the SCREEN and put on the globe under it, so the trails
 *     are evenly spread over whatever is in view; how many are drawn follows the area of globe in view
 *     (`DENSITY` per 1000 CSS px²). The old particles were born on the globe: a hemisphere's worth
 *     from orbit, a handful close in. Zooming out would crowd the trails already on screen into its
 *     middle, so the share that would be too many is re-born over the new view at once (`uCull`).
 *   · 10 m/s crosses the same number of pixels a second from orbit and from 50 km (`PX_PER_MS`). The
 *     clock of the moving trails is therefore compressed differently at each zoom; colour, not pace,
 *     is the speed's scale. A display choice, said on the page.
 *
 * State is one RGBA32F texel a particle: its direction from the Earth's centre (x, y, z in the globe's
 * own frame) and its age. A history atlas keeps the last `TRAIL` positions; the vertex shader reads
 * them and expands a ribbon in pixels. Nothing is uploaded per frame and nothing divides by
 * cos(latitude), so there is no special case at the poles.
 *
 * The wind is a texture the page already has: R, G = east, north ÷ maxMs · 0.5 + 0.5, v = 0 at 90° N.
 * Colours are js/wind-palette.js's. The mesh is summed by js/wind-trail-compositor.js like every
 * other trail. Needs WebGL2 with float render targets; `WindGPU.supported()` says so, and the page
 * keeps its CPU particles where it is not (or with `?wind=cpu`, the A/B).
 */
export const DENSITY = 4.2;             // trails per 1000 CSS px² of globe
export const PX_PER_MS = 3.4;           // CSS px a second, per m/s
export const TRAIL = 22, TRAIL_S = 1.25;
const WIDTH_PX = 1.35, LIFE = [2.6, 5.4], MAX_STEP = 0.06;

const FULL_VS = /* glsl */`varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const WIND = /* glsl */`
uniform sampler2D uWind; uniform float uMaxMs;
vec2 windAt(vec3 n) {
    vec2 uv = vec2(atan(-n.z, n.x) / 6.28318530718 + 0.5, acos(clamp(n.y, -1.0, 1.0)) / 3.14159265359);
    return (texture2D(uWind, uv).rg * 2.0 - 1.0) * uMaxMs;
}`;
const STEP_FS = /* glsl */`
precision highp float; precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D uState;
uniform mat4 uMVP, uInv; uniform vec3 uCam; uniform float uDt, uRate, uR, uSeed, uWarm, uCull;
${WIND}
float h(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 move(vec3 n, vec3 at) {
    vec2 w = windAt(at) * uRate; vec3 e = vec3(at.z, 0.0, -at.x); float l = length(e);
    e = l > 1e-6 ? e / l : vec3(0.0, 0.0, -1.0);
    return normalize(n + (e * w.x + cross(at, e) * w.y) * uDt);
}
void main() {
    vec4 s = texture2D(uState, vUv);
    vec3 id = vec3(floor(vUv * 1024.0), uSeed);
    float life = mix(${LIFE[0].toFixed(1)}, ${LIFE[1].toFixed(1)}, h(vec3(id.xy, 7.0)));
    vec4 c = uMVP * vec4(s.xyz * uR, 1.0);
    bool gone = !(dot(s.xyz, s.xyz) > 0.5) || s.w < 0.0 || s.w > life || h(id.yzx + 5.1) < uCull || c.w <= 0.0 || any(greaterThan(abs(c.xy), vec2(c.w * 1.12))) || dot(uCam - s.xyz * uR, s.xyz) < 0.0;
    if (!gone) {
        vec3 mid = normalize(mix(s.xyz, move(s.xyz, s.xyz), 0.5));
        gl_FragColor = vec4(move(s.xyz, mid), s.w + uDt); return;
    }
    // Born under a random point of the screen; one that misses the globe waits for the next step.
    vec2 q = vec2(h(id.xyz), h(id.yxz + 3.7)) * 2.1 - 1.05;
    vec4 a = uInv * vec4(q, -1.0, 1.0), b = uInv * vec4(q, 1.0, 1.0);
    vec3 d = normalize(b.xyz / b.w - a.xyz / a.w);
    float B = dot(uCam, d), D = B * B - dot(uCam, uCam) + uR * uR;
    float t = -B - sqrt(max(D, 0.0));
    gl_FragColor = D > 0.0 && t > 0.0 ? vec4(normalize(uCam + d * t), uWarm * life * h(id.zxy + 1.3)) : vec4(0.0, 1.0, 0.0, -1.0);
}`;
const COPY_FS = /* glsl */`precision highp float; precision highp sampler2D; varying vec2 vUv; uniform sampler2D uState; void main() { gl_FragColor = texture2D(uState, vUv); }`;
const DRAW_VS = /* glsl */`
precision highp float; precision highp sampler2D;
attribute vec2 aPt;                      // step back along the trail, side (−1 / 1)
attribute vec2 aId;                      // the particle's texel, 0…1
uniform sampler2D uState, uHist, uRamp;
uniform vec2 uRes; uniform float uHead, uFrac, uEvery, uR, uGain, uPx, uTopMs;
varying vec3 vCol; varying float vSide;
${WIND}
vec4 past(float k) {
    if (k < 0.5) return texture2D(uState, aId);
    float slot = mod(uHead - (k - 1.0) + ${TRAIL}.0 * 2.0, ${TRAIL}.0);
    return texture2D(uHist, vec2(aId.x, (slot + aId.y) / ${TRAIL}.0));
}
bool own(vec4 now, vec4 q, float k) { return k < 0.5 || (q.w >= 0.0 && abs(now.w - q.w - (k - 1.0 + uFrac) * uEvery) < 0.25 * uEvery); }
vec2 scr(vec4 c) { return c.xy / max(c.w, 1e-6) * 0.5 * uRes; }
void main() {
    vec4 now = past(0.0), p = past(aPt.x), n = past(max(aPt.x - 1.0, 0.0)), o = past(min(aPt.x + 1.0, ${TRAIL}.0));
    // A point whose age is not this particle's age back then belongs to the one that had its place before.
    float kn = max(aPt.x - 1.0, 0.0), ko = min(aPt.x + 1.0, ${TRAIL}.0);
    bool ok = now.w >= 0.0 && own(now, p, aPt.x);
    if (!ok) p = now;
    if (!own(now, n, kn)) n = p;
    if (!own(now, o, ko)) o = p;
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(p.xyz * uR, 1.0);
    vec2 d = scr(m * vec4(n.xyz * uR, 1.0)) - scr(m * vec4(o.xyz * uR, 1.0)); float l = length(d);
    d = l > 1e-3 ? d / l : vec2(1.0, 0.0);
    float u = 1.0 - (aPt.x - (aPt.x > 0.5 ? 1.0 - uFrac : 0.0)) / ${TRAIL}.0;     // 1 at the head, 0 at the tail
    c.xy += vec2(-d.y, d.x) * aPt.y * (uPx * mix(0.6, 1.0, u) * 0.5 + 0.5) / (0.5 * uRes) * c.w;
    gl_Position = now.w < 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
    float speed = length(windAt(p.xyz)) / uTopMs;
    vCol = ok ? texture2D(uRamp, vec2(clamp(speed, 0.0, 1.0) * 0.984 + 0.008, 0.5)).rgb * (u * u) * smoothstep(0.0, 0.5, now.w) * uGain : vec3(0.0);
    vSide = aPt.y;
}`;
const DRAW_FS = /* glsl */`precision highp float; varying vec3 vCol; varying float vSide; void main() { float x = 1.0 - abs(vSide); gl_FragColor = vec4(vCol * smoothstep(0.0, 0.55, x), 1.0); }`;

/** Share of the screen the globe covers, from a grid of sight lines. `inv` = clip → globe frame. */
export function coverage(inv, cam, r, nx = 16, ny = 10) {
    const e = inv.elements ?? inv; let hit = 0;
    const un = (x, y, z) => { const w = e[3] * x + e[7] * y + e[11] * z + e[15]; return [(e[0] * x + e[4] * y + e[8] * z + e[12]) / w, (e[1] * x + e[5] * y + e[9] * z + e[13]) / w, (e[2] * x + e[6] * y + e[10] * z + e[14]) / w]; };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) / nx * 2 - 1, y = (j + 0.5) / ny * 2 - 1, a = un(x, y, -1), b = un(x, y, 1), d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
        const B = (cam[0] * d[0] + cam[1] * d[1] + cam[2] * d[2]) / L, D = B * B - (cam[0] ** 2 + cam[1] ** 2 + cam[2] ** 2) + r * r;
        if (D > 0 && -B - Math.sqrt(D) > 0) hit++;
    }
    return hit / (nx * ny);
}
/** How many trails to draw: an even density over the globe in view. */
export const trailCount = (cover, cssW, cssH, max) => Math.min(max, Math.round(cover * cssW * cssH / 1000 * DENSITY));

export class WindGPU {
    static supported(renderer) { return !!renderer.capabilities.isWebGL2 && renderer.capabilities.maxVertexTextures >= 4 && !!renderer.extensions.get('EXT_color_buffer_float'); }
    /** ramp(s01, out) is js/wind-palette.js's, 1 = `topMs`; `side` = √ of the most trails. */
    constructor({ THREE, renderer, parent, ramp, topMs = 60, side = 128, renderOrder = 3 }) {
        Object.assign(this, { THREE, renderer, parent, side });
        const T = THREE, S = side, f32 = (w, h) => new T.WebGLRenderTarget(w, h, { type: T.FloatType, format: T.RGBAFormat, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false, generateMipmaps: false });
        this.a = f32(S, S); this.b = f32(S, S); this.hist = f32(S, S * TRAIL);
        this.scene = new T.Scene(); this.cam = new T.Camera(); this.quad = new T.Mesh(new T.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
        const R = new Uint8Array(64 * 4), o = [0, 0, 0];
        for (let i = 0; i < 64; i++) { ramp(i / 63, o); R.set([...o.map((v) => Math.round(Math.min(1, v) * 255)), 255], i * 4); }
        this.ramp = new T.DataTexture(R, 64, 1); this.ramp.minFilter = this.ramp.magFilter = T.LinearFilter; this.ramp.needsUpdate = true;
        const wind = { uWind: { value: null }, uMaxMs: { value: 60 } };
        this.step = new T.ShaderMaterial({ vertexShader: FULL_VS, fragmentShader: STEP_FS, depthTest: false, depthWrite: false, uniforms: { ...wind, uState: { value: null }, uMVP: { value: new T.Matrix4() }, uInv: { value: new T.Matrix4() },
            uCam: { value: new T.Vector3() }, uDt: { value: 0 }, uRate: { value: 0 }, uR: { value: 1 }, uSeed: { value: 0 }, uWarm: { value: 0 }, uCull: { value: 0 } } });
        this.copy = new T.ShaderMaterial({ vertexShader: FULL_VS, fragmentShader: COPY_FS, depthTest: false, depthWrite: false, uniforms: { uState: { value: null } } });
        this.draw = new T.ShaderMaterial({ vertexShader: DRAW_VS, fragmentShader: DRAW_FS, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
            uniforms: { ...wind, uState: { value: null }, uHist: { value: this.hist.texture }, uRamp: { value: this.ramp }, uRes: { value: new T.Vector2(1, 1) }, uHead: { value: 0 }, uFrac: { value: 0 }, uEvery: { value: TRAIL_S / TRAIL }, uR: { value: 1 }, uGain: { value: 1 }, uPx: { value: WIDTH_PX }, uTopMs: { value: topMs } } });
        this.wind = wind;
        const g = new T.InstancedBufferGeometry(), pt = [], ix = [];
        for (let k = 0; k <= TRAIL; k++) { pt.push(k, -1, k, 1); if (k < TRAIL) { const i = k * 2; ix.push(i, i + 1, i + 2, i + 2, i + 1, i + 3); } }
        g.setAttribute('aPt', new T.Float32BufferAttribute(pt, 2)); g.setIndex(ix);
        // three wants a position attribute; the shader does not use it.
        g.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(pt.length / 2 * 3), 3));
        // Any first N particles are a random sample of the texture, so the count can change freely.
        const id = new Float32Array(S * S * 2); for (let i = 0; i < S * S; i++) { id[i * 2] = ((i % S) + 0.5) / S; id[i * 2 + 1] = (Math.floor(i / S) + 0.5) / S; }
        g.setAttribute('aId', new T.InstancedBufferAttribute(id, 2)); g.instanceCount = 0;
        this.mesh = new T.Mesh(g, this.draw); this.mesh.frustumCulled = false; this.mesh.renderOrder = renderOrder; this.mesh.visible = false;
        this.mesh.onBeforeRender = (r) => { const t = r.getRenderTarget(); r.getDrawingBufferSize(this.draw.uniforms.uRes.value); if (t) this.draw.uniforms.uRes.value.set(t.width, t.height); };
        parent.add(this.mesh);
        this._acc = 0; this._seed = 1; this._warm = 1; this._t = 0; this._px = 0; this.count = 0; this._m = new T.Matrix4(); this._v = new T.Vector2();
    }
    /** The field's texture (see the header) and the speed its ends stand for. */
    setField(texture, maxMs) { this.wind.uWind.value = texture; this.wind.uMaxMs.value = maxMs; }
    setVisible(v) { if (v && !this.mesh.visible) this._warm = 1; this.mesh.visible = v; if (!v) this._warm = 1; }

    _pass(mat, target, vp = null) {
        const r = this.renderer; this.quad.material = mat; r.setRenderTarget(target);
        if (vp) { target.viewport.set(...vp); target.scissor.set(...vp); target.scissorTest = true; r.setRenderTarget(target); }
        r.render(this.scene, this.cam);
    }
    update(dt, camera, { radius = 1, gain = 1 } = {}) {
        if (!this.mesh.visible || !this.wind.uWind.value || !(dt > 0)) return;
        const r = this.renderer, U = this.step.uniforms, D = this.draw.uniforms, dpr = r.getPixelRatio();
        camera.updateMatrixWorld(); this.parent.updateMatrixWorld();
        U.uMVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.parent.matrixWorld); U.uInv.value.copy(U.uMVP.value).invert();
        this.parent.worldToLocal(U.uCam.value.setFromMatrixPosition(camera.matrixWorld));
        r.getSize(this._v); const cssH = this._v.y, cssW = this._v.x;
        // Pixels a radian of ground covers at the nearest point in view; the pace is set from it.
        const alt = Math.max(U.uCam.value.length() - radius, 2e-4), pxPerRad = 0.5 * camera.projectionMatrix.elements[5] * cssH / alt;
        U.uRate.value = PX_PER_MS / pxPerRad; U.uR.value = D.uR.value = radius; D.uGain.value = gain; D.uPx.value = WIDTH_PX * dpr;
        let cull = this._px ? Math.max(0, 1 - (pxPerRad / this._px) ** 2) : 0; this._px = pxPerRad; if (cull < 1e-4) cull = 0;
        const now = performance.now();
        if (now - this._t > 150) { this._t = now; this.count = trailCount(coverage(U.uInv.value, U.uCam.value.toArray(), radius), cssW, cssH, this.side ** 2); this.mesh.geometry.instanceCount = this.count; }

        const keep = r.getRenderTarget(), auto = r.autoClear; r.autoClear = false;
        const every = TRAIL_S / TRAIL; let left = Math.min(dt, 0.3);         // a stalled frame does not teleport anything
        while (left > 1e-5) {
            const d = Math.min(left, MAX_STEP, every - this._acc + 1e-6); left -= d; this._acc += d;
            U.uDt.value = d; U.uSeed.value = (this._seed = (this._seed * 16807) % 2147483647) % 4093; U.uCull.value = cull; U.uWarm.value = cull ? 1 : this._warm; cull = 0; U.uState.value = this.a.texture;
            this._pass(this.step, this.b); [this.a, this.b] = [this.b, this.a]; this._warm = 0;
            if (this._acc >= every) {
                this._acc = 0; D.uHead.value = (D.uHead.value + 1) % TRAIL; this.copy.uniforms.uState.value = this.a.texture;
                this._pass(this.copy, this.hist, [0, D.uHead.value * this.side, this.side, this.side]);
            }
        }
        D.uState.value = this.a.texture; D.uFrac.value = this._acc / every;
        r.setRenderTarget(keep); r.autoClear = auto;
    }
    /** Positions of the drawn trails' heads: Float32Array of x, y, z, age (the gates read it). */
    heads() { const S = this.side, b = new Float32Array(S * S * 4); this.renderer.readRenderTargetPixels(this.a, 0, 0, S, S, b); return b.subarray(0, this.count * 4); }
    dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); for (const x of [this.a, this.b, this.hist, this.step, this.copy, this.draw, this.ramp]) x.dispose(); }
}
