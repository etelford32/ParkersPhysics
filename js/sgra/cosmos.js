/**
 * cosmos.js — the stars, their winds and the hole's surroundings in one picture
 * ════════════════════════════════════════════════════════════════════════
 * A RENDERER (WebGL2), used by stage.js whenever the view is wider than the hole
 * itself. What it draws comes from PURE modules: the gas from wind-gas.js, the
 * light of each star from starlight.js, places from orbits.js, the camera from
 * camera.js. All of it on one clock and at one true scale.
 *
 *   gas     the simulated winds as X-rays: glow added up along each sightline in three
 *           X-ray colours (wind-gas.js BANDS, red soft to blue hard). Between two baked
 *           dates the gas is carried round the hole at the simulation's own turning rate
 *           and the two are blended
 *   stars   points of light, coloured by temperature, brighter in the infrared drawn
 *           bigger (a compressed scale: the brightest is 3,000 times the faintest)
 *   shells  where a small star's wind holds the hot gas off, in its true size and place
 *   hole    a point as bright as its infrared light at this moment
 *
 * DISPLAY choices: X-ray exposure follows the zoom (wind-gas.js exposure), LOCAL CONTRAST (each spot of gas
 * is drawn brighter or fainter by how it compares with its surroundings, or the clouds drown in the glow
 * round the hole; 0 switches it off), the gas fades out at the edge of the simulated box, the compressed star scale, dot
 * sizes, how bright the shells are drawn (nobody has seen one), dust left out.
 */
import { BANDS, JOIN, meanGas } from './wind-gas.js';
import { shell } from './starlight.js';

const f = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);
const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p*0.5+0.5; gl_Position = vec4(p,0.0,1.0); }`;
/** Local contrast compares each spot with its surroundings about 1/9 of the picture's height across. */
export const LOCAL_PARTS = 9;
/** Gas light is kept in units of n²√(kT/keV)·pc × this. */
export const GAIN = 1e-3;
const GAS = `#version 300 es
precision highp float; precision highp sampler3D; in vec2 uv; out vec4 o;
uniform sampler3D uG; uniform float uN, uL, uOuter, uHalf0, uRin, uU, uPix, uStep, uTurn, uGain, uSeed; uniform vec2 uMean; uniform vec2 uHalf, uAt; uniform vec3 uAxis; uniform mat3 uCam; uniform vec4 uNe, uIn, uOut; // uNe: lo, span of ln ne, lo, span of ln T; uIn, uOut: blend, kyr since the first date, kyr until the second
float level(vec3 p){ float c = max(max(abs(p.x),abs(p.y)),abs(p.z)); return clamp(floor(log2(uHalf0*0.985/max(c,1e-9))), 0.0, uL-1.0); }
vec4 cube(vec3 p, float l){ float h = uHalf0*exp2(-l); vec3 q = clamp((p/h*0.5+0.5)*uN, 0.5, uN-0.5); q.xy += uN*vec2(mod(l,2.0), floor(l*0.5)); return texture(uG, q/vec3(2.0*uN,3.0*uN,uN)); }
vec3 spin(vec3 p, float a){ float c = cos(a), s = sin(a); return p*c+cross(uAxis,p)*s+uAxis*dot(uAxis,p)*(1.0-c); }
void main(){
    vec2 P = (uv*2.0-1.0)*uHalf+uAt; vec3 T = uCam[2], p0 = P.x*uCam[0]+P.y*uCam[1], d = normalize(p0*uU-T); vec3 sum = vec3(0.0);
    vec3 eye = p0; vec3 inv = 1.0/(d+vec3(1e-9)), a = (-uHalf0*0.985-eye)*inv, b = (uHalf0*0.985-eye)*inv, lo = min(a,b), hi = max(a,b);
    // positions are counted from the plane through the hole, never from the eye: just off Earth's direction the eye is so far away that float32 loses the gas
    float t0 = max(max(lo.x,lo.y),max(lo.z,uU > 0.0 ? -sqrt(1.0+dot(p0,p0)*uU*uU)/uU : -1e9)), t1 = min(min(hi.x,hi.y),hi.z); if (t1 <= t0) { o = vec4(0.0); return; }
    float j = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))+uSeed), t = t0; bool first = true;
    for (int n = 0; n < 900; n++) {
        vec3 p = eye+d*t; float r = length(p), l = level(p), cell = 2.0*uHalf0*exp2(-l)/uN, h = min(uStep*cell, max(0.22*r*uStep, uPix)); if (first) { h *= j; first = false; } 
        h = min(h, t1-t); vec3 m = eye+d*(t+0.5*h); r = length(m); float in0 = 1.0-smoothstep(uRin, 2.0*uRin, r), rr = max(r, 0.7*uPix); if (r < uRin) { m *= uRin/max(r,1e-9); r = uRin; }
        l = level(m); float om = uTurn*pow(r,-1.5), away = l < uOuter ? 1.0 : l < uOuter+0.5 ? smoothstep(${f(JOIN[0])},${f(JOIN[1])}, max(max(abs(m.x),abs(m.y)),abs(m.z))*exp2(uOuter)/uHalf0) : 0.0; vec2 g = vec2(0.0);
        if (away < 1.0) { vec3 pa = spin(m, -om*uIn.y), pb = spin(m, om*uIn.z); g = (1.0-away)*mix(cube(pa, level(pa)).rg, cube(pb, level(pb)).ba, uIn.x); }
        if (away > 0.0) { vec3 pa = spin(m, -om*uOut.y), pb = spin(m, om*uOut.z); g += away*mix(cube(pa, min(level(pa),uOuter-1.0)).rg, cube(pb, min(level(pb),uOuter-1.0)).ba, uOut.x); }
        vec2 q = mix(vec2(uNe.x+uNe.y*g.x, uNe.z+uNe.w*g.y), uMean-log(rr), in0); float ne = exp(q.x), k = exp(q.y)*8.617333e-8, c = max(max(abs(m.x),abs(m.y)),abs(m.z))/uHalf0, e = ne*ne*sqrt(k)*h*(1.0-smoothstep(0.72,0.97,c)); // k in keV
        ${`vec4 x = exp(-vec4(${f(BANDS[0][0])},${f(BANDS[1][0])},${f(BANDS[2][0])},${f(BANDS[2][1])})/max(k,0.01));`} sum += e*vec3(x.x-x.y, x.y-x.z, x.z-x.w);
        t += h; if (t >= t1-1e-9) break;
    }
    o = vec4(sum*uGain, 1.0);
}`;
/** X-ray light → colour: brightness as a power of the light (uCurve, by zoom), hue by the three bands (about 3 keV gas comes out white). */
const COMPOSE = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uGasT, uTop; uniform float uGasW, uTopW, uCurve, uBack, uBright, uLocal, uLod;
const vec3 W = vec3(1.0,1.5,2.4); float top3(vec3 v){ return max(max(v.r,v.g),v.b); }
float broad(){ vec2 d = exp2(uLod)/vec2(textureSize(uGasT,0)); float s = 0.0; for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += top3(textureLod(uGasT, clamp(uv+vec2(i,j)*d, 0.0, 1.0), uLod).rgb*W)*(i == 0 ? 2.0 : 1.0)*(j == 0 ? 2.0 : 1.0); return s/16.0; }
void main(){ vec3 g = texture(uGasT,uv).rgb*W, t = texture(uTop,uv).rgb; float m = top3(g); vec3 c = m > 0.0 ? g/m : vec3(0.0); float b = pow(m/uBright, uCurve); if (uLocal > 0.0 && m > 0.0) { float w = max(broad(),1e-12), x = m/w; x = x < 1.0 ? x : 1.0+0.75*(1.0-exp((1.0-x)/1.5)); b = pow(w/uBright, uCurve*0.75)*pow(x, uCurve+uLocal)*0.86; } // bright spots level off, or the middle burns out
    c = c.r*vec3(1.0,0.36,0.16)+c.g*vec3(0.62,0.52,0.60)+c.b*vec3(0.20,0.44,1.0); c /= max(max(max(c.r,c.g),c.b),1e-6); vec3 v = c*b*uGasW+t*uTopW; float p = max(max(v.r,v.g),v.b); v *= p > 0.6 ? (0.6+0.4*(1.0-exp(-(p-0.6)/0.4)))/p : 1.0; v = mix(v, vec3(max(max(v.r,v.g),v.b)), smoothstep(1.0,6.0,p)*0.75);
    o = vec4(uBack*vec3(0.0196,0.0235,0.0471)*(1.0-min(1.0,p))+v+(fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715))))-0.5)/255.0, 1.0); }`;
const DOT_V = `#version 300 es
in vec2 p; layout(location=1) in vec4 at; layout(location=2) in vec4 col; out vec2 q; out vec4 c; uniform vec2 uView; void main(){ q = p*at.z; c = col; gl_Position = vec4(at.xy+p*at.z/uView*2.0, 0.0, 1.0); }`;
// q in pixels: a sharp core and a wide soft skirt that is exactly zero at the edge of its square
const DOT_F = `#version 300 es
precision highp float; in vec2 q; in vec4 c; out vec4 o; uniform float uDot; void main(){ float r = length(q)/uDot*0.8, a = c.a, e = exp(-r*r/(1.0+0.5*a)), s = a*0.55/(1.0+r*r/(2.5+2.5*a)), edge = 4.0+9.0*a; s *= pow(max(0.0,1.0-r/edge), 2.0); o = vec4(c.rgb*s+mix(c.rgb,vec3(1.0),0.65)*e*min(1.6,0.45+a), 1.0); }`;
const SHELL_V = `#version 300 es
in vec2 p; layout(location=1) in vec3 pos; layout(location=2) in vec3 dir; layout(location=3) in vec4 look; uniform vec2 uHalf; uniform float uU; uniform sampler2D uShape; out vec3 n; out vec3 v; out float s; out vec3 c;
void main(){ // p: along the shell, round it
    float th = p.x*2.35, a = p.y*6.2831853; vec3 e = normalize(abs(dir.z) < 0.9 ? cross(dir,vec3(0,0,1)) : cross(dir,vec3(1,0,0))), b = cross(dir,e); vec2 r = texelFetch(uShape, ivec2(int(p.x*48.0+0.5),0), 0).rg; vec3 out1 = cos(a)*e+sin(a)*b;
    vec3 x = pos+look.w*(r.x*cos(th)*dir+r.x*sin(th)*out1); vec2 g = vec2(cos(th)*r.y-sin(th)*r.x, sin(th)*r.y+cos(th)*r.x); n = normalize(-g.x*out1+g.y*dir); s = p.x; c = look.rgb; float k = 1.0-x.z*uU; v = normalize(vec3(0,0,1)-x*uU); gl_Position = k < 0.06 ? vec4(2.0,2.0,2.0,1.0) : vec4(x.xy/k/uHalf, 0.0, 1.0); }`;
const SHELL_F = `#version 300 es
precision highp float; in vec3 n; in vec3 v; in float s; in vec3 c; out vec4 o; void main(){ float m = abs(dot(normalize(n),normalize(v))); o = vec4(c*min(6.0, 1.0/max(m,0.12))*pow(1.0-s,1.6), 1.0); }`;

export function createCosmos(gl, { soft, floats }) {
    const compile = (vs, fs, names = ['p']) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); } names.forEach((n, k) => gl.bindAttribLocation(p, k, n)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p)); const u = {}; for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) { const n = gl.getActiveUniform(p, k).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
    const P = { gas: compile(VERT, GAS), mix: compile(VERT, COMPOSE), dot: compile(DOT_V, DOT_F), shell: compile(SHELL_V, SHELL_F) };
    const vao = () => { const v = gl.createVertexArray(); gl.bindVertexArray(v); return v; }, floatsIn = (data, use = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, use); return b; }, attr = (k, n, st, off, div) => { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, n, gl.FLOAT, false, st * 4, off * 4); gl.vertexAttribDivisor(k, div); };
    const full = vao(); floatsIn(new Float32Array([-1, -1, 3, -1, -1, 3])); attr(0, 2, 0, 0, 0);
    const dots = vao(); floatsIn(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])); attr(0, 2, 0, 0, 0); const dotBuf = floatsIn(new Float32Array(800), gl.DYNAMIC_DRAW); attr(1, 4, 8, 0, 1); attr(2, 4, 8, 4, 1);
    const NU = 48, NV = 40, mesh = []; for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) { const q = [[i, j], [i + 1, j], [i, j + 1], [i, j + 1], [i + 1, j], [i + 1, j + 1]]; for (const [a, b] of q) mesh.push(a / NU, b / NV); }
    const shells = vao(); floatsIn(new Float32Array(mesh)); attr(0, 2, 0, 0, 0); const shellBuf = floatsIn(new Float32Array(800), gl.DYNAMIC_DRAW); attr(1, 3, 10, 0, 1); attr(2, 3, 10, 3, 1); attr(3, 4, 10, 6, 1); gl.bindVertexArray(null);
    const tex2 = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); return t; };
    const shape = tex2(); { const d = new Float32Array((NU + 1) * 4); for (let i = 0; i <= NU; i++) { const th = i / NU * 2.35, e = 1e-3; d[4 * i] = shell(th); d[4 * i + 1] = (shell(th + e) - shell(Math.max(0, th - e))) / (th < e ? th + e : 2 * e); } gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, NU + 1, 1, 0, gl.RGBA, gl.FLOAT, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
    const T = {}; function target(key, w, h) { let t = T[key]; if (!t || t.w !== w || t.h !== h) { if (t) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); } const x = tex2(); if (floats) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0); t = T[key] = { t: x, f: fb, w, h, key: '' }; } return t; }
    let vol = null, ix = null, held = [], key3 = '';
    /** gas: {index, get(level, year) → cubes}. Uploads the two dates round `w` (per level) if they are not up already. */
    function gasAt(g, wIn, wOut) {
        const k = `${wIn.a}|${wIn.b}|${wOut.a}|${wOut.b}`; if (k === key3 && ix === g.index) return true; const n = g.index.n, L = g.index.levels; if (!held.length) held = new Uint8Array(4 * n ** 3);
        for (let l = 0; l < L; l++) { const w = g.index.inner.includes(l) ? wIn : wOut; if (!g.get(l, w.a) || !g.get(l, w.b)) return false; }
        if (!vol) { vol = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, vol); gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, 2 * n, 3 * n, n); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, a, b); }
        gl.bindTexture(gl.TEXTURE_3D, vol); for (let l = 0; l < L; l++) { const w = g.index.inner.includes(l) ? wIn : wOut, A = g.get(l, w.a), B = g.get(l, w.b); for (let i = 0; i < n ** 3; i++) { held[4 * i] = A.ne[i]; held[4 * i + 1] = A.T[i]; held[4 * i + 2] = B.ne[i]; held[4 * i + 3] = B.T[i]; } gl.texSubImage3D(gl.TEXTURE_3D, 0, (l % 2) * n, Math.floor(l / 2) * n, 0, n, n, n, gl.RGBA, gl.UNSIGNED_BYTE, held); }
        key3 = k; ix = g.index; return true;
    }
    function gasUniforms(v, pix, step) {
        const { p, u } = P.gas, i = v.gas.index, ln = Math.LN10; gl.useProgram(p); gl.bindVertexArray(full); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, vol); gl.uniform1i(u.uG, 0);
        gl.uniform1f(u.uN, i.n); gl.uniform1f(u.uL, i.levels); gl.uniform1f(u.uOuter, i.outer.length); gl.uniform1f(u.uHalf0, i.half); gl.uniform1f(u.uRin, i.rIn * 1.15); gl.uniform1f(u.uU, v.u); gl.uniform1f(u.uPix, pix); gl.uniform1f(u.uStep, step); gl.uniform1f(u.uTurn, i.turn * Math.sqrt(i.gm)); gl.uniform1f(u.uGain, GAIN); gl.uniform1f(u.uSeed, 0); { const g = meanGas(i, 1.5 * i.rIn), r = 1.5 * i.rIn; gl.uniform2f(u.uMean, Math.log(g.ne * r), Math.log(g.T * r)); } gl.uniform2f(u.uHalf, ...v.half); gl.uniform2f(u.uAt, 0, 0); gl.uniform3f(u.uAxis, ...i.axis); gl.uniformMatrix3fv(u.uCam, false, v.axes.flat());
        gl.uniform4f(u.uNe, i.code.ne[0] * ln, (i.code.ne[1] - i.code.ne[0]) * ln, i.code.T[0] * ln, (i.code.T[1] - i.code.T[0]) * ln); for (const [q, d] of [[u.uIn, v.wIn], [u.uOut, v.wOut]]) gl.uniform4f(q, d.f, (d.b - d.a) * d.f / 1000, (d.b - d.a) * (1 - d.f) / 1000, 0);
    }
    /**
     * v: {half: [x, y] pc, u: 1/pc, axes: camera right, up, toward in scene axes, year, gas, wIn, wOut, gasW, topW, dots: [x, y ndc, colour rgb, strength], shells: [{pos, dir (camera axes, pc), r0 pc, rgb}], px: drawing pixels per screen pixel, gain}
     * Draws an opaque picture into the canvas.
     */
    function draw(v, w, h) {
        gl.disable(gl.BLEND); const s = v.best ? 0.5 : soft ? 0.34 : v.fine || 0.45, gw = Math.max(1, Math.round(w * s)), gh = Math.max(1, Math.round(h * s)), G = target('gas', gw, gh), have = v.gasW > 0 && v.gas && gasAt(v.gas, v.wIn, v.wOut);
        if (have) {
            const k = [...v.half, v.u, ...v.axes.flat(), v.year, gw, v.best].map((x) => (typeof x === 'number' ? x.toPrecision(7) : x)).join(); if (G.key !== k) { G.key = k; gasUniforms(v, 2 * v.half[1] / gh, v.best ? 0.7 : soft ? 1.5 : 1); gl.bindFramebuffer(gl.FRAMEBUFFER, G.f); gl.viewport(0, 0, gw, gh); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D); }
        }
        const S = target('top', w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, S.f); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        if (v.shells?.length) { const d = new Float32Array(v.shells.length * 10); v.shells.forEach((q, i) => d.set([...q.pos, ...q.dir, ...q.rgb, q.r0], 10 * i)); gl.useProgram(P.shell.p); gl.bindVertexArray(shells); gl.bindBuffer(gl.ARRAY_BUFFER, shellBuf); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shape); gl.uniform1i(P.shell.u.uShape, 0); gl.uniform2f(P.shell.u.uHalf, ...v.half); gl.uniform1f(P.shell.u.uU, v.u); gl.drawArraysInstanced(gl.TRIANGLES, 0, NU * NV * 6, v.shells.length); }
        if (v.dots?.length) { const d = new Float32Array(v.dots.length * 8); v.dots.forEach((q, i) => { const a = q.a; d.set([q.x, q.y, v.px * 1.25 * (4 + 9 * a), 0, ...q.rgb, a], 8 * i); }); gl.useProgram(P.dot.p); gl.bindVertexArray(dots); gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW); gl.uniform2f(P.dot.u.uView, w, h); gl.uniform1f(P.dot.u.uDot, v.px); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, v.dots.length); }
        gl.disable(gl.BLEND); gl.useProgram(P.mix.p); gl.bindVertexArray(full); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, S.t); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.t); gl.uniform1i(P.mix.u.uGasT, 0); gl.uniform1i(P.mix.u.uTop, 1); gl.uniform1f(P.mix.u.uGasW, have ? v.gasW : 0); gl.uniform1f(P.mix.u.uTopW, v.topW); gl.uniform1f(P.mix.u.uCurve, v.curve); gl.uniform1f(P.mix.u.uBright, v.bright); gl.uniform1f(P.mix.u.uLocal, v.local || 0); gl.uniform1f(P.mix.u.uLod, Math.log2(Math.max(2, gh / LOCAL_PARTS))); gl.uniform1f(P.mix.u.uBack, v.behind ? 0 : 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null); return !!have;
    }
    /** For tests: gas light the shader adds up behind points (x, y pc in the plane through the hole): [red, green, blue] each. */
    function probe(v, points) { if (!gasAt(v.gas, v.wIn, v.wOut)) return null; const G = target('probe', 1, 1), out = new Float32Array(4); gl.disable(gl.BLEND); return points.map(([x, y]) => { gasUniforms({ ...v, half: [1e-9, 1e-9] }, v.pix || 1e-5, 0.4); gl.uniform2f(P.gas.u.uAt, x, y); gl.bindFramebuffer(gl.FRAMEBUFFER, G.f); gl.viewport(0, 0, 1, 1); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out); gl.bindVertexArray(null); return [out[0], out[1], out[2]]; }); }
    return { draw, probe, dates: () => key3 };
}
