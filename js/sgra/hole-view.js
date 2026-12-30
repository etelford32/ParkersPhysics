/**
 * hole-view.js — draws the black-hole simulation: as it would look, and cut open (WebGL2)
 * ════════════════════════════════════════════════════════════════════════
 * A RENDERER. What the gas does is the simulation's (hole-data.js), how its light bends and
 * shifts hole-march.js. Two pictures of the same moment:
 *   seen  one light ray per pixel, bent by the hole. The light is radio (1.3 mm), as the
 *         Event Horizon Telescope sees it; the colours are display.
 *   cut   no bending: gas density on a plane through the hole, from the side (with the magnetic
 *         field lines) or from above. A map of what is where.
 * DISPLAY: colours, exposure, the brightness curve of `seen` (faint gas lifted: TONE), line widths.
 */
import { HOLE_GLSL, LAT_GLSL, STEPS, holeUniforms, lightUniforms } from './hole-march.js';
import { SYN, synchTable } from './march.js';
import { RAMP_GLSL, DITHER } from './stage.js';
import { tint, TEMPS, GIANT_K } from './starlight.js';
import { frameAt, radiusOf } from './hole-data.js';

export const TONE = 3; // x → asinh(TONE x)/asinh(TONE)
const HOT = tint(TEMPS.hi).map((c) => 0.35 + 0.65 * c), COOL = tint(GIANT_K.T).map((c) => 0.2 + 0.8 * c);
const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p*0.5+0.5; gl_Position = vec4(p,0.0,1.0); }`;
const SEEN = `#version 300 es${HOLE_GLSL}
in vec2 uv; out vec4 o; uniform vec2 uHalf, uAt, uC0; uniform float uRaw, uTone;
${RAMP_GLSL}${DITHER}
void main(){ vec3 sky; float inside, tau, I = march((uv*2.0-1.0)*uHalf+uC0+uAt, sky, inside, tau), thru = length(sky); vec3 d = sky/max(thru,1e-6), dx = dFdx(d), dy = dFdy(d); if (uRaw > 0.0) { o = vec4(I,inside,tau,1.0); return; }
    float q = I*uTone; vec3 c = ramp(log(q+sqrt(q*q+1.0))/log(uTone+sqrt(uTone*uTone+1.0))); if (uSky > 0.0 && thru > 0.02) c += uSky*thru*starlight(d, dx, dy, uPix*max(uU,1e-4))*(1.0-0.6*c.r); o = vec4(c+grain(),1.0); }`;
const CUT = `#version 300 es
precision highp float; precision highp sampler2D; in vec2 uv; out vec4 o;
uniform sampler2D uA, uB, uLa, uLb; uniform vec2 uHalf, uC0; uniform float uTop, uMixT, uEvery, uSpin, uPix, uLines, uErgo; uniform vec4 uG; uniform vec2 uRho, uSig; uniform sampler2D uMove; uniform vec2 uGm; // uG: ln r0, 1/(ln r1-ln r0), horizon, last orbit
${DITHER}
${LAT_GLSL}
vec3 dens(float x){ x = clamp(x,0.0,1.0); return mix(mix(vec3(0.016,0.020,0.043), vec3(0.30,0.09,0.10), smoothstep(0.0,0.42,x)), mix(vec3(0.86,0.37,0.10), vec3(1.0,0.93,0.76), smoothstep(0.66,1.0,x)), smoothstep(0.34,0.74,x)); }
vec2 at(sampler2D t, vec2 q){ return textureLod(t, q, 0.0).rg; }
void main(){ vec2 P = (uv*2.0-1.0)*uHalf+uC0; float a = uSpin, r, th, w = uPix; vec2 g; float line = 0.0;
    if (uTop > 0.5) { float R2 = dot(P,P); r = sqrt(max(R2-a*a,1e-6)); th = 1.5707963; float ph = atan(P.y,P.x)-atan(a,r), v = (log(r)-uG.x)*uG.y, Om = textureLod(uMove, vec2(0.5, (log(r)-uGm.x)*uGm.y), 0.0).w;
        g = mix(at(uA, vec2((ph-Om*uMixT*uEvery)*0.15915494, v)), at(uB, vec2((ph+Om*(1.0-uMixT)*uEvery)*0.15915494, v)), uMixT); if (R2 < a*a) r = 0.0; }
    else { float q = dot(P,P)-a*a, r2 = 0.5*(q+sqrt(q*q+4.0*a*a*P.y*P.y)); r = sqrt(max(r2,1e-6)); th = acos(clamp(P.y/r,-1.0,1.0)); float v = (log(r)-uG.x)*uG.y; float la = latOf(th); vec2 t = vec2(la, (clamp(v,0.0053,0.9947)+(P.x < 0.0 ? 1.0 : 0.0))*0.5); g = mix(at(uA,t), at(uB,t), uMixT);
        vec2 s = vec2(la, v); float A = dot(mix(at(uLa,s), at(uLb,s), uMixT), vec2(65280.0,255.0)/65535.0)*uLines+0.27, d = abs(fract(A)-0.5), e = max(fwidth(A),1e-5); line = (1.0-smoothstep(0.6,1.5,(0.5-d)/e))*smoothstep(0.55,0.25,e); }
    float lr = uRho.x+uRho.y*g.x, ls = uSig.x+uSig.y*g.y; vec3 c = dens(uTop > 0.5 ? (lr+2.4)/3.9 : (lr+9.0)/10.4); float m = smoothstep(-0.7,1.2,ls); c = mix(c, vec3(0.05,0.17,0.40)+0.05*c, 0.85*m); // blue: the field outweighs the gas
    c = mix(c, vec3(0.80,0.90,1.0), 0.55*line*smoothstep(uG.z,uG.z*1.1,r)*uErgo);
    float S = uTop > 0.5 ? 2.0 : 1.0+sqrt(max(1.0-a*a*cos(th)*cos(th),0.0)), eg = abs(r-S)/w; if (a > 0.01 && uErgo > 0.0) c = mix(c, vec3(0.72,0.55,1.0), 0.8*(1.0-smoothstep(0.6,1.6,eg)));
    if (uTop > 0.5 && uErgo > 0.0) { float an = atan(P.y,P.x)*12.0; c = mix(c, vec3(1.0,0.86,0.5), 0.7*(1.0-smoothstep(0.5,1.4,abs(r-uG.w)/w))*step(0.0,sin(an*2.0))); }
    float hole = 1.0-smoothstep(uG.z-w, uG.z, r); c = mix(c, vec3(0.0), hole); c = mix(c, vec3(0.55,0.86,1.0), 1.0-smoothstep(0.7,1.7,abs(r-uG.z)/w));
    o = vec4(c+grain(),1.0); }`;

function glOf(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }); if (!gl) return null; const info = gl.getExtension('WEBGL_debug_renderer_info');
    return { gl, name: String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)), floats: !!gl.getExtension('EXT_color_buffer_float'), par: gl.getExtension('KHR_parallel_shader_compile') };
}
function begin(gl, src) { const p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, src]].map(([t, s]) => { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); return h; }); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); return { p, sh }; }
function finish(gl, { p, sh }) { if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (gl.isContextLost()) return null; throw new Error(sh.map((h) => gl.getShaderInfoLog(h)).join('') || gl.getProgramInfoLog(p)); } const u = {}; for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) { const n = gl.getActiveUniform(p, k).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; }
function quad(gl) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); }
function params(gl, target, filter, s = gl.CLAMP_TO_EDGE) { gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter); gl.texParameteri(target, gl.TEXTURE_WRAP_S, s); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE); }
/** Frames on the card, a few at a time: key → texture, least recently drawn thrown out. */
function shelf(gl, make, max = 6) { const m = new Map(); return { get(key, arg) { let t = m.get(key); if (t) { m.delete(key); m.set(key, t); return t; } t = make(arg); m.set(key, t); while (m.size > max) { const [k, old] = m.entries().next().value; m.delete(k); gl.deleteTexture(old); } return t; }, clear() { m.clear(); } }; }
const moveTexture = (gl, run) => { const t = gl.createTexture(), s = run.spec, d = new Float32Array(4 * s.nr * s.nt); for (let k = 0; k < s.nr * s.nt; k++) { for (let c = 0; c < 3; c++) d[4 * k + c] = run.v[3 * k + c]; d[4 * k + 3] = run.turn[Math.floor(k / s.nt)]; } gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, s.nt, s.nr, 0, gl.RGBA, gl.FLOAT, d); params(gl, gl.TEXTURE_2D, gl.LINEAR); return t; };
const ranges = (gl, u, s) => { for (const [n, r] of [['uNe', s.ne], ['uTh', s.th], ['uBf', s.b], ['uRho', s.rho], ['uSig', s.sig]]) if (u[n]) gl.uniform2f(u[n], r[0], r[1] - r[0]); };

/** The picture with bent light. */
export function createSeen(canvas, { detail } = {}) {
    const G = glOf(canvas); if (!G) return null; const { gl } = G, soft = detail ? detail === 'low' : /swiftshader|llvmpipe|software|basic render/i.test(G.name);
    let P = null, late = null, syn = null, moves = new Map(), vols = null, lost = false, tick = 0, fine = soft ? 0.4 : 0.7;
    function init() { quad(gl); P = null; late = begin(gl, SEEN); moves = new Map(); vols = shelf(gl, ({ fr, s }) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, s.np, s.nt, s.nr, 0, gl.RGBA, gl.UNSIGNED_BYTE, fr.vol); params(gl, gl.TEXTURE_3D, gl.LINEAR, gl.REPEAT); return t; });
        syn = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, syn); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, SYN.n, 1, 0, gl.RED, gl.FLOAT, synchTable()); params(gl, gl.TEXTURE_2D, gl.NEAREST); }
    const ready = () => { if (P) return true; if (lost || !late) return false; if (G.par && !gl.getProgramParameter(late.p, G.par.COMPLETION_STATUS_KHR)) return false; P = finish(gl, late); late = null; return !!P; };
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; }); canvas.addEventListener('webglcontextrestored', () => { lost = false; init(); }); init();
    /** The grain of the short random first step moves from frame to frame (uTick), so the eye averages it.
     *  v: {run, t (GM/c³ since the first frame), axes [right, up, toward], u 1/distance, span (view height, GM/c²), at [x, y] centre, peak, nu, sky, stars, tone, best} */
    function set(v, half, px, raw) {
        const { run } = v, s = run.spec, { p, u } = P, q = frameAt(run, v.t), A = run.get(q.k), B = run.get(q.next) || A; if (!A) return false; gl.useProgram(p); const tex = (n, target, t, loc) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(target, t); gl.uniform1i(loc, n); };
        const a3 = vols.get(`${run.name}${q.k}`, { fr: A, s }), b3 = vols.get(`${run.name}${run.get(q.next) ? q.next : q.k}`, { fr: B, s }); if (!moves.has(run.name)) moves.set(run.name, moveTexture(gl, run));
        tex(0, gl.TEXTURE_3D, a3, u.uA); tex(1, gl.TEXTURE_3D, b3, u.uB); tex(2, gl.TEXTURE_2D, syn, u.uSyn); tex(3, gl.TEXTURE_2D, moves.get(run.name), u.uMove); gl.activeTexture(gl.TEXTURE0);
        const st = v.steps || (soft && !v.best ? STEPS.low : STEPS.high); gl.uniform3f(u.uS, ...holeUniforms(run.a)); gl.uniform3f(u.uCE, ...lightUniforms(v.nu, v.peak)); gl.uniformMatrix3fv(u.uCam, false, v.axes.flat()); gl.uniform1f(u.uU, v.u); gl.uniform1f(u.uPix, px); gl.uniform1f(u.uHk, st[0]); gl.uniform1f(u.uJit, raw ? 0 : 1); gl.uniform1f(u.uTick, v.best || raw ? 0 : tick++ % 64); gl.uniform1i(u.uN, st[1]);
        gl.uniform1f(u.uMixT, run.get(q.next) ? q.u : 0); gl.uniform1f(u.uEvery, run.every); gl.uniform4f(u.uGrid4, Math.log(s.r0), 1 / (Math.log(s.r1) - Math.log(s.r0)), s.r1 * 0.97, 0); gl.uniform1f(u.uCut, s.cut / 255); ranges(gl, u, s);
        gl.uniform2f(u.uHalf, half[0], half[1]); gl.uniform2f(u.uC0, ...(raw ? [0, 0] : v.at || [0, 0])); gl.uniform2f(u.uAt, 0, 0); gl.uniform1f(u.uRaw, raw ? 1 : 0); gl.uniform1f(u.uTone, v.tone || TONE); gl.uniform1f(u.uSky, raw ? 0 : v.sky || 0); gl.uniform1f(u.uDot, Math.max(1, canvas.height / 500)); const S = v.stars || []; gl.uniform1i(u.uNStars, S.length / 4); if (S.length && u['uStars[0]']) gl.uniform4fv(u['uStars[0]'], S); if (u.uHot) { gl.uniform3f(u.uHot, ...HOT); gl.uniform3f(u.uCool, ...COOL); } return true;
    }
    let one = null;
    return {
        gl: true, soft, renderer: G.name, ready, get fine() { return fine; }, set fine(x) { fine = x; },
        size(w, h, dpr) { const k = Math.min(dpr, 1.5) * fine, W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k)); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; } },
        draw(v) { if (lost || !ready()) return false; const w = canvas.width, h = canvas.height; if (!set(v, [v.span / 2 * w / h, v.span / 2], v.span / h, false)) return false; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); return true; },
        /** For tests: [light in units of peak, swallowed?] at points of the plane through the hole. */
        probe(v, points) { while (!ready()); if (!one) { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null); one = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, one); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); } const o = new Float32Array(4);
            return points.map(([x, y]) => { set(v, [1e-6, 1e-6], 1e-6, true); gl.uniform2f(P.u.uAt, x, y); gl.bindFramebuffer(gl.FRAMEBUFFER, one); gl.viewport(0, 0, 1, 1); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, o); return [o[0], o[1]]; }); },
    };
}
/** The map: a cut through the gas. */
export function createCut(canvas) {
    const G = glOf(canvas); if (!G) return null; const { gl } = G; let P = null, lost = false, sides = null, tops = null, lines = null, moves = null;
    const two = (w, h, get, fmt, wrap) => ({ fr }) => { const t = gl.createTexture(), [I, F] = fmt === 2 ? [gl.RG8, gl.RG] : [gl.R8, gl.RED]; gl.bindTexture(gl.TEXTURE_2D, t); const [W, H] = [w(), h()]; gl.texImage2D(gl.TEXTURE_2D, 0, I, W, H, 0, F, gl.UNSIGNED_BYTE, get(fr)); params(gl, gl.TEXTURE_2D, gl.LINEAR, wrap); return t; }; let s = null;
    function init() { quad(gl); P = finish(gl, begin(gl, CUT)); moves = new Map(); sides = shelf(gl, two(() => s.nt2, () => 2 * s.ns, (f) => f.side, 2, gl.CLAMP_TO_EDGE)); lines = shelf(gl, two(() => s.nt2, () => s.ns, (f) => f.lines, 2, gl.CLAMP_TO_EDGE)); tops = shelf(gl, two(() => s.np, () => s.ns, (f) => f.top, 2, gl.REPEAT)); }
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; }); canvas.addEventListener('webglcontextrestored', () => { lost = false; init(); }); init();
    return {
        size(w, h, dpr) { const W = Math.max(2, Math.round(w * dpr)), H = Math.max(2, Math.round(h * dpr)); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; } },
        /** v: {run, t, top, span, at, guides, isco} */
        draw(v) { if (lost || !P) return false; const { run } = v; s = run.spec; const q = frameAt(run, v.t), A = run.get(q.k); if (!A) return false; const has = !!run.get(q.next), kb = has ? q.next : q.k, B = run.get(kb), { p, u } = P, w = canvas.width, h = canvas.height, l0 = Math.log(s.r0);
            const set = v.top ? tops : sides, a = set.get(`${run.name}${q.k}`, { fr: A }), b = set.get(`${run.name}${kb}`, { fr: B }), la = lines.get(`${run.name}${q.k}`, { fr: A }), lb = lines.get(`${run.name}${kb}`, { fr: B }); if (!moves.has(run.name)) moves.set(run.name, moveTexture(gl, run));
            gl.useProgram(p); [[a, u.uA], [b, u.uB], [la, u.uLa], [lb, u.uLb], [moves.get(run.name), u.uMove]].forEach(([t, loc], n) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, n); }); gl.activeTexture(gl.TEXTURE0);
            gl.uniform2f(u.uHalf, v.span / 2 * w / h, v.span / 2); gl.uniform2f(u.uC0, ...(v.at || [0, 0])); gl.uniform1f(u.uTop, v.top ? 1 : 0); gl.uniform1f(u.uMixT, has ? q.u : 0); gl.uniform1f(u.uEvery, run.every); gl.uniform1f(u.uSpin, run.a); gl.uniform1f(u.uPix, v.span / h * Math.max(1, h / 700)); gl.uniform1f(u.uLines, 36); gl.uniform1f(u.uErgo, v.guides ? 1 : 0); gl.uniform4f(u.uG, l0, 1 / (Math.log(s.rs1) - l0), 1 + Math.sqrt(1 - run.a ** 2), v.isco); gl.uniform2f(u.uGm, l0, 1 / (Math.log(s.r1) - l0)); ranges(gl, u, s);
            gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); return true; },
    };
}
export { radiusOf };
