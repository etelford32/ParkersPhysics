/**
 * stage.js — draws the hole (WebGL2) and the stars, guides and labels (2D canvas)
 * ════════════════════════════════════════════════════════════════════════
 * A RENDERER. Which light arrives from where is lens-map.js; how bright the gas
 * is, variability.js; where the stars are, orbits.js. The shader adds up slots
 * (the same sum as lens-map.js sumSlots) and colours the result. Away from
 * Earth's direction it traces a ray per pixel instead (march.js). Views wider than
 * the hole's surroundings are cosmos.js: stars, winds and gas, with the hole on top.
 *
 * ONE TRUE SCALE from the stars to the shadow: `span` is the height of the view
 * in μas. Nothing is enlarged. North up, east LEFT, as on the sky.
 * DISPLAY choices: the colours (radio has none), exposure, star dot sizes, and
 * the comparison circles.
 */
import { sToRow, edgeAt } from './lens-map.js';
import { FIELD } from './variability.js';
import { RG_MUAS } from './flow.js';
import { SCATTER } from './observables.js';
import { createCosmos } from './cosmos.js';
import { tint, TEMPS, GIANT_K } from './starlight.js';
import { MARCH, MARCH_GLSL, SYN, RATE, synchTable, rateTable, gasUniforms } from './march.js';

const D = Math.PI / 180, K8 = Math.sqrt(8 * Math.LN2);
/** Sharpness of the Event Horizon Telescope at 230 GHz, μas; scales with wavelength. Display blur. */
export const BEAM_MUAS = 20;
/** The hole itself is drawn in views up to this tall, μas (its ring is 3 dots wide there); wider, it is a point (cosmos.js). */
export const HOLE_MAX = 2e4;
const HOT = tint(TEMPS.hi).map((c) => 0.35 + 0.65 * c), COOL = tint(GIANT_K.T).map((c) => 0.2 + 0.8 * c); // a bright dot looks paler than its colour (display)
export const SPOT = Object.freeze({ sigma: 1.3 }); // GM/c²; the blob models use about 6 across
export const RAMP = Object.freeze([[0, 5, 6, 12], [0.12, 40, 9, 14], [0.35, 142, 30, 14], [0.6, 233, 104, 28], [0.82, 255, 196, 105], [1, 255, 246, 226]]);
const f = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p*0.5+0.5; gl_Position = vec4(p,0.0,1.0); }`;
const GAS_GLSL = `
precision highp float; precision highp sampler2DArray; precision highp sampler2D;
in vec2 uv; out vec4 o;
uniform sampler2D uField; uniform vec2 uHalf; uniform float uL0, uL1, uSigma, uGain, uNR; uniform vec4 uSpot; uniform float uSpotW;
const float TAU = 6.283185307179586;
float glow(float lr, float ph, float z){ float v = (clamp((lr-uL0)/(uL1-uL0),0.0,1.0)*(uNR-1.0)+0.5)/uNR; vec2 t = textureLod(uField, vec2(ph/TAU, v), 0.0).rg; float q = cos(${f(FIELD.lift)}*z)*t.r+sin(${f(FIELD.lift)}*z)*t.g; return exp(uSigma*q-0.5*uSigma*uSigma); }
`;
const MAP_GLSL = `${GAS_GLSL}
uniform sampler2DArray uRays, uHigh, uEq; uniform sampler2D uEdge;
uniform vec2 uC; uniform float uPA, uYc, uS, uSide, uK, uW;
float rowOf(float s){ float E = exp(4.0)-1.0; return s < 0.0 ? uYc*(1.0-log(1.0-s*E)/4.0) : uYc+(1.0-uYc)*log(1.0+s*E/uS)/4.0; }
float light(vec2 sky){ // sky: μas, x right (west), y up (north)
    float c = cos(uPA), s = sin(uPA); vec2 q = vec2(sky.x*c+sky.y*s, -sky.x*s+sky.y*c)/${f(RG_MUAS)} - uC;
    float psi = atan(q.y,q.x); psi += psi < 0.0 ? TAU : 0.0; float e = texture(uEdge, vec2(psi/TAU,0.5)).r, t = length(q)/e-1.0;
    if (t > uS) return 0.0; float x = (psi/TAU*(uW-2.0)+1.0)/uW, y = rowOf(t), I = 0.0, tau = 0.0;
    for (int k = 0; k < 16; k++) { if (float(k) >= uK) break;
        vec4 r = textureLod(uRays, vec3(x,y,float(k)), 0.0); float g = glow(r.x, r.y+uSide*psi, textureLod(uHigh, vec3(x,y,float(k)), 0.0).r), d = r.w*g;
        I += r.z*g*exp(-tau)*(d < 1e-3 ? 1.0-0.5*d : (1.0-exp(-d))/d); tau += d; }
    I *= uGain * (1.0 - smoothstep(0.9*uS, uS, t));
    if (uSpotW > 0.0) for (int k = 0; k < 2; k++) { vec4 r = textureLod(uEq, vec3(x,y,float(k)), 0.0); float a = r.y+uSide*psi-(uSpot.y-uSpot.z*r.z), d2 = r.x*r.x+uSpot.x*uSpot.x-2.0*r.x*uSpot.x*cos(a); I += uSpotW*r.w*exp(-d2/(2.0*uSpot.w*uSpot.w)); }
    return I; }
`;
export const RAMP_GLSL = `vec3 ramp(float x){ x = x < 0.75 ? x : 1.0-0.25*exp(-(x-0.75)/0.25); ${RAMP.slice(1).map((b, i) => { const a = RAMP[i], v = (q) => `vec3(${q.slice(1).map((c) => (c / 255).toFixed(4)).join(',')})`; return `if (x <= ${f(b[0])}) return mix(${v(a)},${v(b)},(x-${f(a[0])})/${f(+(b[0] - a[0]).toFixed(4))});`; }).join(' ')} return vec3(1.0,0.9647,0.8863); }`;
export const DITHER = 'float grain(){ return (fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715))))-0.5)/255.0; }'; // hides banding in the dark
const FRAG_SHARP = `#version 300 es${MAP_GLSL}${RAMP_GLSL}${DITHER} void main(){ o = vec4(ramp(light((uv*2.0-1.0)*uHalf))+grain(),1.0); }`;
const FRAG_RAW = `#version 300 es${MAP_GLSL} void main(){ o = vec4(light((uv*2.0-1.0)*uHalf),0.0,0.0,1.0); }`;
// uRaw: light only, for the telescope blur and the tests
const FRAG_3D = `#version 300 es${GAS_GLSL}${MARCH_GLSL}${RAMP_GLSL}${DITHER} uniform float uRaw, uRim; uniform vec2 uAt;
void main(){ vec3 sky; float grid, inside, I = march((uv*2.0-1.0)*uHalf+uAt, sky, grid, inside), thru = length(sky); vec3 d = sky/max(thru,1e-6), dx = dFdx(d), dy = dFdy(d); if (uRaw > 0.0) { o = vec4(I,0.0,0.0,1.0); return; }
    vec3 c = ramp(I); if (uSky > 0.0 && thru > 0.02) c += uSky*thru*starlight(d, dx, dy, uPix*max(uU,1e-4))*(1.0-0.6*c.r); c += min(1.0,grid)*uGrid*vec3(0.36,0.62,0.86)*(1.0-0.5*c.r); if (uRim > 0.0) c = mix(c, vec3(0.6,0.86,1.0), min(1.0,fwidth(inside))*0.85); o = vec4(c+grain(),1.0); }`;
const FRAG_BLUR = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uT; uniform vec2 uStep; uniform float uSig;
void main(){ float s = 0.0, w = 0.0; for (int k = -24; k <= 24; k++) { float x = float(k)/8.0, g = exp(-0.5*x*x); vec2 q = uv+uStep*x*uSig; if (q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0) s += g*texture(uT,q).r; w += g; } o = vec4(s/w,0.0,0.0,1.0); }`;
const FRAG_SHOW = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uT; uniform vec2 uHalf; uniform float uFov, uGain;${RAMP_GLSL}
void main(){ vec2 q = (uv*2.0-1.0)*uHalf/uFov+0.5; float x = (q.x>0.0&&q.y>0.0&&q.x<1.0&&q.y<1.0) ? texture(uT,q).r : 0.0; o = vec4(ramp(x*uGain),1.0); }`;

/** Blur the telescopes and the gas in between leave at wavelength λ (mm): [σ major, σ minor] μas, major axis PA. */
export function telescopeBlur(nu) {
    const q = 230e9 / nu, s = SCATTER, b = BEAM_MUAS * q; return { maj: Math.hypot(s.maj * q * q, b) / K8, min: Math.hypot(s.min * q * q, b) / K8, pa: s.pa };
}

/** detail: 'high' | 'low' forces a quality rung; otherwise a software renderer gets the low one. */
export function createStage(glCanvas, over, { detail } = {}) {
    const gl = glCanvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false }); const cx = over.getContext('2d');
    const info = gl && gl.getExtension('WEBGL_debug_renderer_info'), name = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'none';
    const soft = detail ? detail === 'low' : /swiftshader|llvmpipe|software|basic render/i.test(name), floats = gl && gl.getExtension('EXT_color_buffer_float') && true;
    const par = gl && gl.getExtension('KHR_parallel_shader_compile'), GAS = {};
    let P = {}, tex = {}, map = null, fld = null, W = 1, H = 1, dpr = 1, lost = false, scale = soft ? 0.5 : 1, fine3 = soft ? 0.45 : 0.6, now3 = false, late = null, cosmos = null, shown = false;
    /** The 3D program is large, so it is built in the background and asked for once a frame. */
    function build3() { if (P.free || lost) return !!P.free; if (!late) { const p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG_3D]].map(([t, s]) => { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); return h; }); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); late = { p, sh, t: performance.now() }; if (par) return false; }
        if (par && !gl.getProgramParameter(late.p, par.COMPLETION_STATUS_KHR)) return false; const { p, sh } = late; late = null; if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (gl.isContextLost()) return false; throw new Error(sh.map((h) => gl.getShaderInfoLog(h)).join('') || gl.getProgramInfoLog(p)); } const u = {}; for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) { const n = gl.getActiveUniform(p, k).name; u[n] = gl.getUniformLocation(p, n); } P.free = { p, u }; return true; }
    const prog = (fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); } gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p)); const u = {}; for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) { const n = gl.getActiveUniform(p, k).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
    function init() {
        P = { sharp: prog(FRAG_SHARP), raw: prog(FRAG_RAW), blur: prog(FRAG_BLUR), show: prog(FRAG_SHOW) }; tex = {};
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        late = null; cosmos = null; if (map) upload(); if (fld) setField(fld); if (GAS.opt) setGas(GAS);
    }
    const texture = (key, target, wrapS = gl.CLAMP_TO_EDGE) => { const isNew = !tex[key]; if (isNew) tex[key] = gl.createTexture(); gl.bindTexture(target, tex[key]); if (isNew) { gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrapS); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); } };
    function upload() {
        const { nRow, K } = map.spec, A = Float32Array.from(map.rays); for (let k = 2; k < A.length; k += 4) { A[k] /= map.peak; A[k + 1] = Math.min(A[k + 1], 60000); }
        for (const [key, L, d, a, b] of [['rays', K, A, gl.RGBA16F, gl.RGBA], ['high', K, map.high, gl.R16F, gl.RED], ['eq', 2, map.eq, gl.RGBA16F, gl.RGBA]]) { texture(key, gl.TEXTURE_2D_ARRAY); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, a, map.W, nRow, L, 0, b, gl.FLOAT, d); }
        const n = map.edge.r.length, e = new Float32Array(256); for (let k = 0; k < 256; k++) e[k] = edgeAt(map.edge.r, (k + 0.5) / 256 * 2 * Math.PI); texture('edge', gl.TEXTURE_2D, gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 256, 1, 0, gl.RED, gl.FLOAT, e); if (!n) throw new Error('no shadow edge');
    }
    /** peak: brightness drawn as full scale, in the map's own units. */
    function setMap(m, peak) { map = { ...m, peak }; if (gl && !lost) upload(); }
    const both = new Float32Array(2 * FIELD.nphi * FIELD.nr);
    function setField(q) { fld = q; if (!gl || lost) return; for (let k = 0; k < q.tex.length; k++) { both[2 * k] = q.tex[k]; both[2 * k + 1] = q.up.tex[k]; } texture('field', gl.TEXTURE_2D, gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, FIELD.nphi, FIELD.nr, 0, gl.RG, gl.FLOAT, both); }
    /** The gas for the 3D view: {opt, m, nu, peak, rmax}. Quick: no light is traced here. */
    function setGas(g) { Object.assign(GAS, g); if (!gl || lost) return; g = GAS; const R = rateTable(g.opt.a, g.opt.mix); GAS.u = gasUniforms(g.opt, g.m, g.nu, g.peak); GAS.l = [R.l0, R.l1]; for (const [key, t] of [['syn', synchTable()], ['rate', R.t]]) { texture(key, gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, t.length, 1, 0, gl.RED, gl.FLOAT, t); } }
    const target = (key, n) => { const k = `${key}${n}`; if (!tex[k]) { texture(k, gl.TEXTURE_2D); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, n, n, 0, gl.RED, gl.HALF_FLOAT, null); tex[`${k}f`] = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, tex[`${k}f`]); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex[k], 0); } return { t: tex[k], f: tex[`${k}f`] }; };
    const bind = (n, key, t, loc) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(t, tex[key]); gl.uniform1i(loc, n); };
    function gasNow(u, half, v) { bind(2, 'field', gl.TEXTURE_2D, u.uField); gl.uniform2f(u.uHalf, half[0], half[1]); gl.uniform1f(u.uL0, fld.l0); gl.uniform1f(u.uL1, fld.l0 + fld.dl * (FIELD.nr - 1)); gl.uniform1f(u.uNR, FIELD.nr); gl.uniform1f(u.uSigma, v.sigma); gl.uniform1f(u.uGain, v.gain); const s = v.spot; gl.uniform1f(u.uSpotW, s ? s.w : 0); gl.uniform4f(u.uSpot, s ? s.r : 1, s ? s.phase : 0, s ? s.rate : 0, SPOT.sigma); }
    /** half: half the view in GM/c². c: {right, up, toward} in the hole's frame, u = 1/distance, stars, sky, grid, rim. */
    function freeUniforms(half, px, v, raw) {
        const { p, u } = P.free, c = v.cam, g = GAS.u, q = soft && !v.best ? MARCH.low : MARCH.high; gl.useProgram(p); gasNow(u, half, v); bind(0, 'syn', gl.TEXTURE_2D, u.uSyn); bind(1, 'rate', gl.TEXTURE_2D, u.uRate); gl.activeTexture(gl.TEXTURE0);
        gl.uniform4f(u.uS, ...g.spin); gl.uniform4f(u.uShape, ...g.shape); gl.uniform3f(u.uCE, ...g.c); gl.uniform1f(u.uMixG, g.mix); gl.uniform2f(u.uRateL, ...GAS.l); gl.uniformMatrix3fv(u.uCam, false, c.axes.flat()); gl.uniform1f(u.uU, c.u); gl.uniform1f(u.uPix, px); gl.uniform1f(u.uRmax, GAS.rmax); gl.uniform1f(u.uHk, q[0]); gl.uniform1i(u.uN, q[1]);
        gl.uniform1f(u.uRaw, raw ? 1 : 0); gl.uniform1f(u.uRim, c.rim ? 1 : 0); gl.uniform1f(u.uGrid, c.grid || 0); gl.uniform1f(u.uDot, Math.max(1, glCanvas.height / H)); gl.uniform1f(u.uSky, raw ? 0 : c.sky || 0); const S = c.stars || []; gl.uniform1i(u.uNStars, S.length / 4); if (S.length) gl.uniform4fv(u['uStars[0]'], S); if (u.uHot) { gl.uniform3f(u.uHot, ...HOT); gl.uniform3f(u.uCool, ...COOL); }
    }
    function mapUniforms(p, half, v) {
        gl.useProgram(p.p); const u = p.u; gasNow(u, half, v);
        bind(0, 'rays', gl.TEXTURE_2D_ARRAY, u.uRays); bind(1, 'eq', gl.TEXTURE_2D_ARRAY, u.uEq); bind(3, 'edge', gl.TEXTURE_2D, u.uEdge); bind(4, 'high', gl.TEXTURE_2D_ARRAY, u.uHigh); gl.activeTexture(gl.TEXTURE0);
        gl.uniform2f(u.uC, map.edge.cx, map.edge.cy); gl.uniform1f(u.uPA, v.pa * D); gl.uniform1f(u.uYc, map.spec.yc); gl.uniform1f(u.uS, map.spec.smax); gl.uniform1f(u.uSide, map.side); gl.uniform1f(u.uK, map.spec.K); gl.uniform1f(u.uW, map.W);
    }
    const draw = (fb, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    function hole(v) {
        const sky = !!v.cosmos; const free = !!v.cam && v.span <= HOLE_MAX && !!fld && !!GAS.u && build3(); if (free !== now3) { now3 = free; size(); }
        const w = glCanvas.width, h = glCanvas.height, half = [v.span / 2 * w / h, v.span / 2], both = sky && v.span <= HOLE_MAX && (free || map) && !!fld;
        const ring = () => {
        if (free && !v.blur) { freeUniforms([half[0] / RG_MUAS, half[1] / RG_MUAS], v.span / h / RG_MUAS, v); draw(null, w, h); return; }
        if (!(map || free) || !fld || v.span > HOLE_MAX) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.clearColor(RAMP[0][1] / 255, RAMP[0][2] / 255, RAMP[0][3] / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
        if (!v.blur || !floats) { mapUniforms(P.sharp, half, v); draw(null, w, h); return; }
        const n = soft ? 128 : 256, b = v.blur, fov = Math.max(280, 11 * b.maj), A = target('a', n), B = target('b', n); if (free) freeUniforms([fov / 2 / RG_MUAS, fov / 2 / RG_MUAS], fov / n / RG_MUAS, v, true); else mapUniforms(P.raw, [fov / 2, fov / 2], v); draw(A.f, n, n);
        gl.useProgram(P.blur.p); gl.uniform1i(P.blur.u.uT, 0); for (const [src, dst, pa, s] of [[A, B, b.pa, b.maj], [B, A, b.pa + 90, b.min]]) { gl.bindTexture(gl.TEXTURE_2D, src.t); gl.uniform2f(P.blur.u.uStep, -Math.sin(pa * D), Math.cos(pa * D)); gl.uniform1f(P.blur.u.uSig, s / fov); draw(dst.f, n, n); }
        gl.useProgram(P.show.p); gl.uniform1i(P.show.u.uT, 0); gl.bindTexture(gl.TEXTURE_2D, A.t); gl.uniform2f(P.show.u.uHalf, half[0], half[1]); gl.uniform1f(P.show.u.uFov, fov); gl.uniform1f(P.show.u.uGain, v.blurGain); draw(null, w, h);
        };
        if (!sky) { shown = false; ring(); return; }
        cosmos ||= createCosmos(gl, { soft, floats: !!floats }); shown = cosmos.draw({ ...v.cosmos, behind: both, px: Math.max(1, h / H), best: v.best || v.cosmos.best }, w, h);
        if (both) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); try { ring(); } finally { gl.disable(gl.BLEND); } }
    }
    /** For tests: the light the shader computes at sky points (μas west, north), in units of the map's peak. */
    function probe(points, v) {
        const T = target('p', 1), out = new Float32Array(4); return points.map(([x, y]) => { mapUniforms(P.raw, [1e-4, 1e-4], v); /* one pixel looking at (x, y) */ const c = Math.cos(v.pa * D), s = Math.sin(v.pa * D); gl.uniform2f(P.raw.u.uC, map.edge.cx - (x * c + y * s) / RG_MUAS, map.edge.cy - (-x * s + y * c) / RG_MUAS); draw(T.f, 1, 1); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out); return out[0]; });
    }
    /** The same for the 3D view: light at points in the plane through the hole, GM/c² right and up. */
    function probe3(points, v) { while (!build3()); const T = target('p', 1), out = new Float32Array(4); return points.map(([x, y]) => { /* one pixel: shift the plane under the camera */ freeUniforms([1e-6, 1e-6], 1e-6, v, true); gl.uniform2f(P.free.u.uAt, x, y); draw(T.f, 1, 1); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out); gl.uniform2f(P.free.u.uAt, 0, 0); return out[0]; }); }
    if (gl) { glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; }); glCanvas.addEventListener('webglcontextrestored', () => { lost = false; init(); }); init(); }

    function resize() { const r = over.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); W = Math.max(1, r.width); H = Math.max(1, r.height); over.width = Math.round(W * dpr); over.height = Math.round(H * dpr); size(); }
    function size() { const s = now3 ? Math.min(dpr, 1.5) * fine3 : dpr * scale, w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s)); if (glCanvas.width !== w || glCanvas.height !== h) { glCanvas.width = w; glCanvas.height = h; } }
    return {
        gl: !!gl, soft, renderer: name, blurOk: !!floats, setMap, setField, setGas, resize, probe, probe3, build3: () => !!gl && build3(), get free() { return now3; }, get cosmos() { return cosmos; }, /** Is the wind gas on the screen? */ get gasShown() { return shown; }, get fine() { return fine3; }, set fine(x) { fine3 = x; size(); }, get size() { return [W, H]; }, get map() { return map; }, ctx: cx,
        render(v) { if (gl && !lost) hole(v); cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H); if (!gl) { cx.fillStyle = '#05060c'; cx.fillRect(0, 0, W, H); } },
    };
}
export { sToRow };
