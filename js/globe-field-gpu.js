/**
 * globe-field-gpu.js — the whole-globe forecast fields, blended on the graphics card into the
 * textures every weather shader already reads.
 *
 * The page's shaders sample three textures: weather (temperature, pressure, humidity, wind speed),
 * cloud (low, mid, high, rain) and wind (east, north). This draws finer versions of the same three
 * from js/globe-field.js fields: two leads mixed by the clock, one fetch per variable per lead. A
 * channel whose field is not on hand is copied from the page's own 5° texture, so the picture never
 * waits and never has a hole. A renderer only: no physics, no times, no choices.
 *
 * REGISTRATION. The output is 1440 × 720 PIXELS, the fields are 1440 × 721 NODES: each pixel's
 * centre lies in the middle of four nodes, so the one linear fetch there is their exact mean. The
 * output's v = 0 is 90° N, which is how js/geo/coords.glsl.js normalToUV addresses a map.
 */
import { PACK } from './globe-field.js';

const VS = /* glsl */`varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
// One variable: has = 1 when both leads are bound. at() is the node address of a longitude/latitude.
const HEAD = (vars) => /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D u_base;
${vars.map((v) => `uniform sampler2D ${v}A, ${v}B; uniform vec4 ${v}X; uniform vec2 ${v}N;   // X = mix, has; N = field size`).join('\n')}
float field(sampler2D A, sampler2D B, vec4 X, vec2 N) {
    vec2 p = vec2(((vUv.x * 360.0 - 180.0) / 360.0) + 0.5 / N.x, (vUv.y * (N.y - 1.0) + 0.5) / N.y);
    return mix(texture2D(A, p).r, texture2D(B, p).r, X.x);
}
`;
const call = (v) => `field(${v}A, ${v}B, ${v}X, ${v}N)`;
const pick = (v, base) => `(${v}X.y > 0.5 ? ${call(v)} : ${base})`;
const PASSES = {
    weather: { vars: ['tempC', 'mslHpa', 'rhPct', 'uMs', 'vMs'], fs: /* glsl */`
void main() { vec4 b = texture2D(u_base, vUv);
    float s = uMsX.y > 0.5 && vMsX.y > 0.5 ? min(length(vec2(${call('uMs')}, ${call('vMs')})), 1.0) : b.a;
    gl_FragColor = vec4(${pick('tempC', 'b.r')}, ${pick('mslHpa', 'b.g')}, ${pick('rhPct', 'b.b')}, s); }` },
    cloud: { vars: ['cloudLowPct', 'cloudMidPct', 'cloudHighPct', 'precipMm'], fs: /* glsl */`
void main() { vec4 b = texture2D(u_base, vUv);
    gl_FragColor = vec4(${pick('cloudLowPct', 'b.r')}, ${pick('cloudMidPct', 'b.g')}, ${pick('cloudHighPct', 'b.b')}, ${pick('precipMm', 'b.a')}); }` },
    // The page's wind texture is value · 0.5 + 0.5 in R and G.
    wind: { vars: ['uMs', 'vMs'], fs: /* glsl */`
void main() { vec4 b = texture2D(u_base, vUv);
    gl_FragColor = vec4(uMsX.y > 0.5 && vMsX.y > 0.5 ? vec2(${call('uMs')}, ${call('vMs')}) * 0.5 + 0.5 : b.rg, b.ba); }` },
    // A wind aloft, in the same packing; nothing stands in for it (the page has no such texture).
    ...Object.fromEntries([850, 500, 250].map((l) => ['wind' + l, { vars: ['u' + l, 'v' + l], aloft: true, fs: `
void main() { gl_FragColor = vec4(vec2(${call('u' + l)}, ${call('v' + l)}) * 0.5 + 0.5, 0.0, 1.0); }` }])),
};
export const PASS_VARS = Object.freeze(Object.fromEntries(Object.entries(PASSES).map(([k, p]) => [k, p.vars])));

export class GlobeFieldGPU {
    /** `base` = the page's own three textures. `out` = the finer three, ready to bind once composed. */
    constructor({ THREE, renderer, base, width = 1440 }) {
        Object.assign(this, { THREE, renderer });
        this.scene = new THREE.Scene(); this.camera = new THREE.Camera();
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
        this.none = new THREE.DataTexture(new Uint8Array(4), 1, 1); this.none.needsUpdate = true;
        this.out = {}; this.pass = {}; this.composed = 0;
        for (const [name, p] of Object.entries(PASSES)) this._make(name, p, base, width);
    }
    _make(name, p, base, width) {
        const { THREE } = this;
        if (p.aloft) width /= 2;                       // drawn as trails only, never as a fill
        {
            const u = { u_base: { value: base[name] ?? this.none } };
            for (const v of p.vars) Object.assign(u, { [v + 'A']: { value: this.none }, [v + 'B']: { value: this.none }, [v + 'X']: { value: new THREE.Vector4() }, [v + 'N']: { value: new THREE.Vector2(1, 1) } });
            const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: HEAD(p.vars) + p.fs, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false });
            const rt = new THREE.WebGLRenderTarget(width, width / 2, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
                minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, generateMipmaps: false });
            this.pass[name] = { name, mat, rt, vars: p.vars, ready: false }; this.out[name] = rt.texture;
        }
    }
    _tex(prep) {
        if (prep.tex) return prep.tex;
        const { THREE } = this, { ni, nj } = prep.field, t = new THREE.DataTexture(prep.half, ni, nj, THREE.RedFormat, THREE.HalfFloatType);
        t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        prep.dispose = () => t.dispose();
        return (prep.tex = t);
    }
    /** Redraw the three from `pairOf(v)` (js/globe-field-feed.js pair). Returns the variables that were drawn. */
    compose(pairOf) {
        const { renderer: r } = this, drawn = new Set(), keepRT = r.getRenderTarget(), keepAuto = r.autoClear, xr = r.xr.enabled;
        r.autoClear = false; r.xr.enabled = false;
        for (const p of Object.values(this.pass)) {
            if (PASSES[p.name].aloft && !p.vars.every(pairOf)) { p.ready = false; continue; }
            const u = p.mat.uniforms;
            for (const v of p.vars) {
                const q = pairOf(v);
                u[v + 'X'].value.set(q?.f ?? 0, q ? 1 : 0, 0, 0);
                u[v + 'A'].value = q ? this._tex(q.a) : this.none; u[v + 'B'].value = q ? this._tex(q.b) : this.none;
                if (q) { u[v + 'N'].value.set(q.A.ni, q.A.nj); drawn.add(v); }
            }
            this.quad.material = p.mat; p.ready = true;
            r.setRenderTarget(p.rt); r.render(this.scene, this.camera);
            p.rt.texture.version++;           // the cloud pass drops its running mean when its inputs change (js/cloud-volume.js)
        }
        r.setRenderTarget(keepRT); r.autoClear = keepAuto; r.xr.enabled = xr;
        this.composed++;
        return drawn;
    }
}
export { PACK };
