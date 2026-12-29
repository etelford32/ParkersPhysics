/**
 * chicxulub/stage-today.js — the picture of THE CRATER TODAY: a block of
 * Yucatán, 300 km across, that fills with limestone, turns to glass, and is cut
 * through the drill hole. A RENDERER: every height, depth, colour value, unit
 * and date comes from today.js; it computes no geology.
 * ═══════════════════════════════════════════════════════════════════════════
 * It draws in the page's own renderer (the stage lends its canvas, stage.setGuest).
 * One scene unit = 1 km; x east, y up, z south; heights × DISPLAY.tall.
 *  • `surf`   the ground or sea floor at the chosen time, height read per vertex from two textures (today's ground, the buried crater).
 *  • `floor`  the crater's own surface, under it.
 *  • `walls`  the four sides and, for the drill hole, the cut: limestone in its layers, the crater's rock, the sea in section.
 *  • `sea`    the water, while the hole is still filling.
 * The materials write display colours directly (no tone curve). No backticks inside the GLSL.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as T from './today.js';

const H = T.HALF_KM, TALL = T.DISPLAY.tall, BUR_N = 251, V3 = THREE.Vector3;
const KM = (m) => m / 1000 * TALL;                          // metres → scene height

const COMMON = /* glsl */`
uniform sampler2D uMap; uniform sampler2D uBur; uniform float uFill; uniform float uTall; uniform vec3 uCutP; uniform vec3 uCutN; uniform float uCut;
vec2 tdUv(vec2 en, float n) { return (vec2(en.x + ${H}.0, ${H}.0 - en.y) / ${2 * H}.0 * (n - 1.0) + 0.5) / n; }
vec4 tdMap(vec2 en) { return texture2D(uMap, tdUv(en, MAPN)); }
vec4 tdBur(vec2 en) { return texture2D(uBur, tdUv(en, ${BUR_N}.0)); }
float tdTop(vec2 en) { return mix(tdBur(en).r, tdMap(en).r, uFill); }
float tdHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float tdNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(tdHash(i), tdHash(i + vec2(1.0, 0.0)), f.x), mix(tdHash(i + vec2(0.0, 1.0)), tdHash(i + vec2(1.0, 1.0)), f.x), f.y); }
float tdFbm(vec2 p) { return 0.55 * tdNoise(p) + 0.29 * tdNoise(p * 2.13 + 7.7) + 0.16 * tdNoise(p * 4.41 + 19.3); }
const vec3 SUN = vec3(-0.46, 0.74, -0.49);
`;
const SURF_VERT = /* glsl */`
varying vec2 vEN; varying vec3 vW;
void main() { vEN = vec2(position.x, -position.z); float h = HEIGHT; vec3 p = vec3(position.x, h * 0.001 * uTall, position.z); vW = p; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }
`;
const SURF_FRAG = /* glsl */`
varying vec2 vEN; varying vec3 vW; uniform sampler2D uPhoto; uniform vec3 uLook; uniform float uNow; uniform float uGlass; uniform vec3 uRing; uniform float uRingOn; uniform vec3 uGrav; uniform float uGroove;
float line(float d, float px) { return 1.0 - smoothstep(px - 0.7, px + 0.7, d); }
void main() {
    vec2 en = vEN; if (uCut > 0.0 && dot(en - uCutP.xy, uCutN.xy) > 0.0) discard;
    vec4 m = tdMap(en); float h = m.r, e = 0.6, lit = 0.92;
    if (uLook.x > 0.0) {
        vec2 g; if (uFill > 0.9999) g = vec2(tdMap(en + vec2(e, 0.0)).r, tdMap(en + vec2(0.0, e)).r) - h; else { h = mix(tdBur(en).r, m.r, uFill); g = vec2(tdTop(en + vec2(e, 0.0)), tdTop(en + vec2(0.0, e))) - h; }
        g *= 0.001 * uTall / e; lit = 0.42 + 0.66 * max(0.0, dot(normalize(vec3(-g.x, 1.0, g.y)), SUN));
    }
    // (each way of looking is worked out only while it shows: a page without a graphics card pays for every line)
    vec3 a = vec3(0.0), ground = vec3(0.0), grav = vec3(0.0); float land = step(0.05, m.r), hs = 1.0;
    // the page's daylight picture: today's land from space; before that a pale sea floor and, once it is dry, a green that is only drawn
    if (uLook.x > 0.0) { vec3 past = vec3(0.0), photo = texture2D(uPhoto, vec2(en.x + ${H}.0, en.y + ${H}.0) / ${2 * H}.0).rgb;
    if (uNow < 1.0) { float speck = tdFbm(en * 0.9); vec3 lime = mix(vec3(0.80, 0.78, 0.68), vec3(0.93, 0.90, 0.80), speck), green = mix(vec3(0.20, 0.33, 0.14), vec3(0.36, 0.45, 0.22), tdFbm(en * 0.35 + 9.0));
    vec4 bu = tdBur(en); vec3 rock = mix(vec3(0.62, 0.40, 0.36), vec3(0.86, 0.60, 0.52), speck) * bu.g + mix(vec3(0.30, 0.34, 0.35), vec3(0.46, 0.51, 0.50), speck) * bu.b + mix(vec3(0.55, 0.53, 0.49), vec3(0.68, 0.66, 0.60), speck) * clamp(1.0 - bu.g - bu.b, 0.0, 1.0);
    lime = mix(rock, lime, smoothstep(1.0, 30.0, h - bu.r)); past = mix(lime * (lit * 1.35 - 0.28), green * lit, smoothstep(0.5, 9.0, h)); }
    a = mix(past, photo * (0.80 + 0.26 * lit), uNow); }
    // the ground alone: pale where it is even, blue where it is hollow, lit as if it were sixty times steeper
    if (uLook.x < 1.0) { vec2 gs = vec2(tdMap(en + vec2(0.7, 0.0)).r - tdMap(en - vec2(0.7, 0.0)).r, tdMap(en + vec2(0.0, 0.7)).r - tdMap(en - vec2(0.0, 0.7)).r) / 1.4 * 0.001 * 60.0;
    hs = 0.62 + 0.5 * max(0.0, dot(normalize(vec3(-gs.x, 1.0, gs.y)), SUN)); float gr = clamp(m.b, 0.0, 30.0) / uGroove;
    ground = mix(mix(vec3(0.95, 0.92, 0.84), vec3(0.42, 0.62, 0.86), smoothstep(0.08, 0.5, gr)), vec3(0.05, 0.17, 0.50), smoothstep(0.42, 1.0, gr)) * hs; ground = mix(vec3(0.075, 0.13, 0.21), ground, land); }
    if (uLook.z > 0.0) { float q = m.a; grav = q < uGrav.y ? mix(vec3(0.10, 0.25, 0.66), vec3(0.94, 0.93, 0.90), smoothstep(uGrav.x, uGrav.y, q)) : mix(vec3(0.94, 0.93, 0.90), vec3(0.80, 0.33, 0.08), smoothstep(uGrav.y, uGrav.z, q));
    float iso = abs(fract(q / 5.0 + 0.5) - 0.5) / max(fwidth(q / 5.0), 1e-5); grav *= 1.0 - 0.16 * line(iso, 0.6); grav *= 0.93 + 0.12 * hs; }
    vec3 col = a * uLook.x + ground * uLook.y + grav * uLook.z; float coast = line(abs(m.r) / max(fwidth(m.r), 1e-4), 0.8) * step(abs(m.r), 6.0);
    col = mix(col, vec3(0.05, 0.08, 0.13), coast * (0.75 * uLook.z + 0.30 * uLook.y));
    // the circle that fits best, dashed
    float r = length(en - uRing.xy), da = atan(en.x - uRing.x, en.y - uRing.y) * uRing.z, dash = smoothstep(0.42, 0.5, abs(fract(da / 9.0) - 0.5) * 2.0), ring = line(abs(r - uRing.z) / max(fwidth(r), 1e-4), 1.1) * dash * uRingOn;
    col = mix(col, vec3(0.90, 0.30, 0.10), ring);
    float edge = line(min(${H}.0 - abs(en.x), ${H}.0 - abs(en.y)) / max(fwidth(en.x) + fwidth(en.y), 1e-4), 1.2);
    float al = mix(1.0, 0.10 + 0.55 * coast + 0.35 * edge + 0.10 * land + 0.8 * ring, uGlass); col = mix(col, mix(vec3(0.55, 0.75, 0.95), vec3(0.86, 0.95, 1.0), coast), uGlass * 0.75);
    gl_FragColor = vec4(col, al);
}
`;
const FLOOR_FRAG = /* glsl */`
varying vec2 vEN; varying vec3 vW; uniform float uGlow;
float line(float d, float px) { return 1.0 - smoothstep(px - 0.7, px + 0.7, d); }
void main() {
    vec2 en = vEN; if (uCut > 0.0 && dot(en - uCutP.xy, uCutN.xy) > 0.0) discard;
    vec4 b = tdBur(en); float e = 0.8; vec2 g = vec2(tdBur(en + vec2(e, 0.0)).r - tdBur(en - vec2(e, 0.0)).r, tdBur(en + vec2(0.0, e)).r - tdBur(en - vec2(0.0, e)).r) / (2.0 * e) * 0.001 * uTall;
    float n0 = tdNoise(en * 1.1); g += 0.16 * (vec2(tdNoise(en * 1.1 + vec2(0.3, 0.0)), tdNoise(en * 1.1 + vec2(0.0, 0.3))) - n0) / 0.3; vec3 n = normalize(vec3(-g.x, 1.0, g.y)); float lit = 0.30 + 0.86 * max(0.0, dot(n, SUN));
    float s = 0.6 * n0 + 0.4 * tdNoise(en * 3.1 + 5.0), old = clamp(1.0 - b.g - b.b, 0.0, 1.0); vec3 col = mix(vec3(0.72, 0.42, 0.36), vec3(0.88, 0.60, 0.50), s) * b.g + mix(vec3(0.27, 0.33, 0.34), vec3(0.42, 0.50, 0.48), s) * b.b + mix(vec3(0.52, 0.50, 0.46), vec3(0.66, 0.63, 0.56), s) * old;
    float iso = b.r / 200.0; col *= 1.0 - 0.22 * line(abs(fract(iso + 0.5) - 0.5) / max(fwidth(iso), 1e-5), 0.6); col *= lit * mix(1.0, clamp(1.35 + b.r / 1700.0, 0.55, 1.3), 0.7);
    gl_FragColor = vec4(col * uGlow, 1.0);
}
`;
const WALL_VERT = /* glsl */`
attribute float aV; varying vec2 vEN; varying float vM; varying float vS; attribute float aS; varying vec3 vH; uniform float uBottom; uniform float uSeaOn;
void main() { vEN = vec2(position.x, -position.z); vec4 b = tdBur(vEN); float t = tdMap(vEN).r, top = mix(b.r, t, uFill); vH = vec3(b.r, top, t); vM = mix(uBottom, max(top, uSeaOn > 0.0 ? 0.0 : top), aV); vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, vM * 0.001 * uTall, position.z, 1.0); }
`;
const WALL_FRAG = /* glsl */`
varying vec2 vEN; varying float vM; varying float vS; varying vec3 vH; uniform float uShade; uniform float uGlass; uniform float uSide; uniform vec2 uMid; uniform float uBottom;
void main() {
    if (uSide > 0.0 && uCut > 0.0 && dot(vEN - uCutP.xy, uCutN.xy) > 0.02) discard;
    float y = vM, r = length(vEN - uMid), a = 1.0; vec3 col; vec2 q = vec2(vS, y * 0.012);
    if (y > vH.y + 1.0) { float d = clamp(-y / 1200.0, 0.0, 1.0); col = mix(vec3(0.20, 0.55, 0.68), vec3(0.05, 0.20, 0.36), d); a = 0.50; }
    else if (y > vH.x) {
        // limestone, laid down in step: a layer is where the filling stood at one time
        float f = (y - vH.x) / max(vH.z - vH.x, 1.0), w = f * 26.0 + 0.5 * tdNoise(vec2(vS * 0.12, f * 9.0)), b = tdNoise(vec2(floor(w) * 7.3, 3.0)), edge = smoothstep(0.0, 0.10, fract(w));
        col = mix(vec3(0.74, 0.68, 0.54), vec3(0.94, 0.90, 0.79), b) * (0.88 + 0.12 * edge) * (0.94 + 0.12 * tdFbm(vec2(vS * 0.6, y * 0.05))); col = mix(vec3(0.56, 0.47, 0.35), col, smoothstep(0.0, 0.020, f)); a = mix(1.0, 0.30, uGlass);
    } else {
        // the crater's rock in section, after the published one: melt in the middle and the trough, granite under the ring, sea-floor rock outside, crust below
        float d = vH.x - y, k = 260.0 * (tdNoise(vec2(vS * 0.10, 2.0)) - 0.5), n = tdFbm(q * vec2(0.55, 1.0)); vec3 granite = mix(vec3(0.62, 0.36, 0.31), vec3(0.84, 0.58, 0.49), n), melt = mix(vec3(0.13, 0.11, 0.17), vec3(0.24, 0.21, 0.29), n), rubble = mix(vec3(0.30, 0.39, 0.37), vec3(0.48, 0.57, 0.53), step(0.5, tdNoise(q * vec2(3.0, 7.0)))), old = mix(vec3(0.50, 0.49, 0.47), vec3(0.64, 0.62, 0.57), tdNoise(vec2(3.0, (y + 90.0 * tdNoise(vec2(vS * 0.05, 7.0))) * 0.011))), crust = mix(vec3(0.44, 0.31, 0.27), vec3(0.57, 0.41, 0.35), n);
        float w = 1.6 * (tdNoise(vec2(y * 0.004, 5.0)) - 0.5) + 0.7 * (tdNoise(vec2(y * 0.017, 8.0)) - 0.5), mid = 1.0 - smoothstep(33.4, 33.9, r + w + 0.004 * d), ring = 1.0 - smoothstep(46.4, 46.9, r + w - 0.004 * d), trough = 1.0 - smoothstep(61.6, 62.2, r + w + 0.003 * d);
        col = mix(old, crust, smoothstep(2350.0, 2420.0, d + k)); col = mix(col, d < 560.0 + k ? melt : old * 0.92, trough); col = mix(col, granite, ring); col = mix(col, melt, mid); col = mix(col, rubble, (1.0 - step(130.0 + 0.3 * k, d)) * trough);
    }
    float cr = smoothstep(0.0, 0.05, abs(y - vH.x) / 260.0); col = mix(vec3(0.98, 0.76, 0.46), col, mix(1.0, cr, step(vH.x + 6.0, vH.y)));
    gl_FragColor = vec4(col * uShade * (0.80 + 0.20 * smoothstep(uBottom, 0.0, y)), a);
}
`;

/** `canvas` is the stage's; `onUser` is called when the reader takes the camera; `low` = no graphics card. */
export function createToday(renderer, canvas, { map, head, photoUrl, low = false, onUser = null, onHover = null }) {
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#070b16'); const camera = new THREE.PerspectiveCamera(32, 1, 1, 3000), controls = new OrbitControls(camera, canvas);
    controls.enabled = false; controls.enableDamping = true; controls.dampingFactor = 0.1; controls.minDistance = 22; controls.maxDistance = 1100; controls.maxPolarAngle = 1.52; controls.rotateSpeed = 0.6;
    const S = { on: false, dirty: true, frames: 0, fill: 1, look: 'photo', w: new V3(1, 0, 0), want: new V3(1, 0, 0), glass: 0, wantGlass: 0, cut: 0, depth: 0, flight: null, view: 'land', at: 0, labels: [], inset: 0, wantInset: 0 };

    // ── what today.js gives, as textures ──
    const half = THREE.DataUtils.toHalfFloat, n = map.n, A = new Uint16Array(n * n * 4);
    for (let i = 0, k = 0; i < n; i++) for (let j = 0; j < n; j++, k++) { const g = map.groove[k]; A[4 * k] = half(map.height[k]); A[4 * k + 1] = 0; A[4 * k + 2] = half(g === g ? g : 0); A[4 * k + 3] = half(map.gravityMgal(j * map.stepKm - H, H - i * map.stepKm)); }
    const B = new Uint16Array(BUR_N * BUR_N * 4); for (let i = 0, k = 0; i < BUR_N; i++) for (let j = 0; j < BUR_N; j++, k++) { const E = j * 2 * H / (BUR_N - 1) - H, N = H - i * 2 * H / (BUR_N - 1), r = T.buriedRock(E, N); B[4 * k] = half(T.underM(map, E, N)); B[4 * k + 1] = half(r.ring); B[4 * k + 2] = half(r.basin); B[4 * k + 3] = 0; }
    const tex = (data, w) => { const t = new THREE.DataTexture(data, w, w, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
    const photo = new THREE.TextureLoader().load(photoUrl, () => { S.dirty = true; S.photo = true; }, undefined, () => { S.photoFailed = true; S.dirty = true; }); photo.anisotropy = 4;
    const cutDir = new V3(T.DRILL.E - T.BURIED_CENTRE.E, T.DRILL.N - T.BURIED_CENTRE.N, 0).normalize(), cutN = new V3(-cutDir.y, cutDir.x, 0); if (cutN.y < 0) cutN.negate();      // (the half with only sea on it is taken away)
    const U = { uMap: { value: tex(A, n) }, uBur: { value: tex(B, BUR_N) }, uPhoto: { value: photo }, uFill: { value: 1 }, uTall: { value: TALL }, uCutP: { value: new V3(T.DRILL.E, T.DRILL.N, 0) }, uCutN: { value: cutN }, uCut: { value: 0 }, uLook: { value: S.w }, uNow: { value: 1 }, uGlass: { value: 0 }, uGlow: { value: 1 },
        uRing: { value: new V3() }, uRingOn: { value: 0 }, uGrav: { value: new V3(...T.DISPLAY.gravity) }, uGroove: { value: T.DISPLAY.grooveFullM }, uBottom: { value: T.DISPLAY.bottomM }, uSeaOn: { value: 0 }, uMid: { value: new THREE.Vector2(T.BURIED_CENTRE.E, T.BURIED_CENTRE.N) } };
    const A_ = T.ringAnswer(head); U.uRing.value.set(A_.E, A_.N, A_.radiusKm);
    const mat = (vert, frag, extra = {}, own = {}) => new THREE.ShaderMaterial({ uniforms: { ...U, ...own }, vertexShader: `#define MAPN ${n}.0\n${COMMON}${vert}`, fragmentShader: `#define MAPN ${n}.0\n${COMMON}${frag}`, toneMapped: false, ...extra });
    const segs = low ? 150 : 300, grid = new THREE.PlaneGeometry(2 * H, 2 * H, segs, segs); grid.rotateX(-Math.PI / 2);
    const add = (geo, m, order) => { const o = new THREE.Mesh(geo, m); o.frustumCulled = false; o.renderOrder = order; scene.add(o); return o; };
    const floor = add(grid, mat(SURF_VERT.replace('HEIGHT', 'tdBur(vEN).r'), FLOOR_FRAG, { side: THREE.DoubleSide }), 0);
    const surf = add(grid, mat(SURF_VERT.replace('HEIGHT', 'tdTop(vEN)'), SURF_FRAG, { side: THREE.DoubleSide, transparent: true }), 3);
    const seaMat = new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, toneMapped: false, vertexShader: `#define MAPN ${n}.0\n${COMMON}varying vec2 vEN; void main() { vEN = vec2(position.x, -position.z); gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, 0.0, position.z, 1.0); }`,
        fragmentShader: `#define MAPN ${n}.0\n${COMMON}varying vec2 vEN; uniform float uNow; void main() { if (uCut > 0.0 && dot(vEN - uCutP.xy, uCutN.xy) > 0.0) discard; float d = -tdTop(vEN); if (d < 0.0) discard; float s = 1.0 - exp(-d / 90.0), k = 1.0 - exp(-d / 420.0); gl_FragColor = vec4(mix(mix(vec3(0.42, 0.78, 0.76), vec3(0.12, 0.42, 0.58), s), vec3(0.04, 0.16, 0.32), k), (0.20 + 0.32 * s + 0.14 * k) * (1.0 - uNow)); }` });
    const sea = add(new THREE.PlaneGeometry(2 * H, 2 * H, 1, 1).rotateX(-Math.PI / 2), seaMat, 4);
    /** A wall standing on a line of points [E, N], from the block's foot to its top. */
    function wall(pts, shade, side) {
        const p = [], v = [], s = [], ix = []; let run = 0; pts.forEach(([E, N], i) => { if (i) run += Math.hypot(E - pts[i - 1][0], N - pts[i - 1][1]); for (const b of [0, 1]) { p.push(E, 0, -N); v.push(b); s.push(run); } if (i) { const k = 2 * i; ix.push(k - 2, k, k - 1, k - 1, k, k + 1); } });
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aV', new THREE.Float32BufferAttribute(v, 1)); g.setAttribute('aS', new THREE.Float32BufferAttribute(s, 1)); g.setIndex(ix);
        return add(g, mat(WALL_VERT, WALL_FRAG, { side: THREE.DoubleSide, transparent: true }, { uShade: { value: shade }, uSide: { value: side } }), 2);
    }
    const run = (a, b, m) => Array.from({ length: m + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / m, a[1] + (b[1] - a[1]) * i / m]), k = low ? 150 : 300;
    const walls = [wall(run([-H, -H], [H, -H], k), 0.96, 1), wall(run([H, -H], [H, H], k), 0.80, 1), wall(run([H, H], [-H, H], k), 0.90, 1), wall(run([-H, H], [-H, -H], k), 0.74, 1)];
    // the cut: the line through the hole and the crater's middle, to the edges of the block
    const reach = (sgn) => { let s = 1e9; for (const [o, d] of [[T.DRILL.E, cutDir.x * sgn], [T.DRILL.N, cutDir.y * sgn]]) if (Math.abs(d) > 1e-6) s = Math.min(s, ((d > 0 ? H : -H) - o) / d); return [T.DRILL.E + cutDir.x * sgn * s, T.DRILL.N + cutDir.y * sgn * s]; };
    const cutWall = wall(run(reach(1), reach(-1), low ? 300 : 700), 1.0, 0); cutWall.visible = false;

    // ── the hole, the bit and the lift boat (drawn far larger than they are) ──
    const hole = new THREE.Group(); hole.position.set(T.DRILL.E, 0, -T.DRILL.N); hole.rotation.y = Math.atan2(cutN.x, -cutN.y); hole.visible = false; scene.add(hole);      // (its local +z looks out of the cut)
    const flat = (c, o = {}) => new THREE.MeshBasicMaterial({ color: c, toneMapped: false, ...o }); const bars = [];
    for (const u of T.UNITS) { if (u.key === 'sea') continue; const h = KM(u.bottomM - u.topM), b = new THREE.Mesh(new THREE.PlaneGeometry(1.5, h), flat(u.colour)); b.position.set(0, KM(-u.topM - T.DRILL.seaM) - h / 2, 0.10); hole.add(b); bars.push({ mesh: b, u, h }); }
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 1, 10).translate(0, -0.5, 0), flat('#f4f7ff')), bit = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.2, 14).rotateX(Math.PI), flat('#ffb070')); pipe.position.z = bit.position.z = 0.55; hole.add(pipe, bit);
    const rig = new THREE.Group(), box = (w, h, d, x, y, z, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), flat(c)); m.position.set(x, y, z); rig.add(m); return m; }; box(5.4, 0.7, 3.2, -0.6, 2.4, 0, '#d8553a'); box(1.7, 1.2, 2.4, -2.2, 3.3, 0, '#eef2f8'); for (const [x, z] of [[-2.9, 1.3], [-2.9, -1.3], [1.7, 0]]) box(0.22, 7.6, 0.22, x, 3.4, z, '#aeb8c8');
    const L = [], line = (a, b) => L.push(...a, ...b); for (const [x, z] of [[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]]) line([x, 2.7, z], [x * 0.15, 7.6, z * 0.15]); for (let q = 0; q < 5; q++) { const y = 2.7 + q * 0.98, f = 0.55 * (1 - 0.85 * q / 5), g2 = 0.55 * (1 - 0.85 * (q + 1) / 5); line([-f, y, f], [g2, y + 0.98, g2]); line([f, y, f], [-g2, y + 0.98, g2]); }
    const mast = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(L, 3)), new THREE.LineBasicMaterial({ color: '#f3f5ff', toneMapped: false })); rig.add(mast); rig.position.z = 0.55; hole.add(rig);

    // ── names ──
    function label(text, E, N, y, show, { color = '#ffffff', dot = false, lift = 0, size = 13, at = 'above' } = {}) {
        const c = document.createElement('canvas'), g = c.getContext('2d'), px = 44, f = `600 ${px}px Segoe UI, system-ui, sans-serif`; g.font = f; c.width = Math.ceil(g.measureText(text).width) + 34; c.height = 62; g.font = f; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 10; g.strokeStyle = 'rgba(5,9,18,.85)'; g.strokeText(text, 17, 32); g.fillStyle = color; g.fillText(text, 17, 32);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })); s.center.set(at === 'right' ? -0.06 : 0.5, at === 'right' ? 0.5 : -0.35); s.renderOrder = 10; s.position.set(E, y, -N); scene.add(s);
        let d = null; if (dot) { d = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), transparent: true, depthTest: false, depthWrite: false, toneMapped: false, color })); d.renderOrder = 9; d.position.copy(s.position); scene.add(d); }
        const o = { s, d, show, aspect: c.width / c.height, size, text }; S.labels.push(o); return o;
    }
    let dotT = null; function dotTex() { if (dotT) return dotT; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.beginPath(); g.arc(32, 32, 18, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 8; g.strokeStyle = 'rgba(5,9,18,.85)'; g.stroke(); return (dotT = new THREE.CanvasTexture(c)); }
    const now = () => S.fill > 0.997, land = () => S.view === 'land', under = () => S.wantGlass > 0.5 && land(), bur = (E, N) => KM(T.buriedM(E, N)), C = T.BURIED_CENTRE, polar = (r, deg) => [C.E + r * Math.sin(deg * Math.PI / 180), C.N + r * Math.cos(deg * Math.PI / 180)];
    for (const t of T.TOWNS) if (t.key !== 'progreso') label(t.name, t.E, t.N, 0.4, () => now() && land() && !under(), { dot: true, at: 'right' });
    label('Drill site', T.DRILL.E, T.DRILL.N, 0.4, () => now() && land(), { dot: true, color: '#ffb070', at: 'right' }); label('north', 0, H + 6, 0, () => land(), { color: '#9fb0d0', size: 12 });
    label('the groove', ...((r, a) => [A_.E + r * Math.sin(a), A_.N + r * Math.cos(a)])(A_.radiusKm + 13, 2.35), 0.5, () => land() && S.want.y > 0.5 && !under(), { color: '#ffd9c2' });
    for (const [t, r, a] of [['ring of peaks', 41, 205], ['rim', 77, 150], ['a kilometre down', 8, 180]]) { const [E, N] = polar(r, a); label(t, E, N, bur(E, N) + 1, under, { color: t === 'ring of peaks' ? '#ffd0c0' : '#ffffff' }); }
    const onCut = (r) => [C.E + cutDir.x * r, C.N + cutDir.y * r]; for (const [t, r, m] of [['middle of the crater', 0, -1500], ['ring of peaks', -40, -1500], ['limestone', -14, -480], ['melt', 14, -1900]]) { const [E, N] = onCut(r); label(t, E + cutN.x * 0.4, N + cutN.y * 0.4, KM(m), () => S.view === 'hole' && (S.preset !== 'cut' || t !== 'middle of the crater'), { size: 12 }); }

    // ── the camera: one-shot flights, let go at the first touch ──
    const views = {
        lapse: { at: [0, -3, 0], az: 196, el: 33, wide: 330 }, photo: { at: [0, -2, 6], az: 180, el: 46, wide: 330 }, ground: { at: [16, 0, 48], az: 176, el: 60, wide: 212 }, gravity: { at: [-4, 0, 4], az: 180, el: 74, wide: 250 }, under: { at: [-4, -9, 4], az: 200, el: 31, wide: 232 },
        hole: { at: [T.DRILL.E + cutDir.x * -16, -8, -(T.DRILL.N + cutDir.y * -16)], az: Math.atan2(cutN.x, cutN.y) * 180 / Math.PI + 13, el: 11, wide: 78 }, cut: { at: [C.E, -12, -C.N], az: Math.atan2(cutN.x, cutN.y) * 180 / Math.PI + 8, el: 15, wide: 205 },
    };
    function poseOf(name) {
        const v = views[name], t = new V3(...v.at); if (name === 'hole' && camera.aspect < 1) t.add(new V3(cutDir.x * 13, 3, -cutDir.y * 13));      // (on a tall screen the photograph has the corner: the boat goes to the middle)
        const h = Math.tan(camera.fov * Math.PI / 360), a = camera.aspect, free = 1 - Math.min(0.45, S.wantInset / (canvas.clientHeight || 600)), d = v.wide / 2 / h / Math.min(a, 1.75 * (0.62 + 0.38 * free / 0.8)), az = v.az * Math.PI / 180, el = v.el * Math.PI / 180;      // (az: the side the camera stands on, a compass bearing)
        return { t, p: new V3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(d).add(t) };
    }
    const sph = (p, t) => { const o = p.clone().sub(t), r = o.length(); return { r, el: Math.asin(o.y / r), az: Math.atan2(o.x, -o.z) }; };
    function fly(name, { instant = false, ms = 1900 } = {}) {
        const to = poseOf(name); S.preset = name; if (instant) { camera.position.copy(to.p); controls.target.copy(to.t); controls.update(); S.flight = null; S.dirty = true; return; }
        const a = sph(camera.position, controls.target), b = sph(to.p, to.t); b.az = a.az + Math.atan2(Math.sin(b.az - a.az), Math.cos(b.az - a.az)); S.flight = { t0: performance.now(), ms, a, b, ta: controls.target.clone(), tb: to.t }; S.dirty = true;
    }
    /** The film's camera: between two of the views, each turned `round` degrees and `wide` times as far back. */
    function film({ from, to, w }) {
        const one = ([name, round, wide]) => { const q = poseOf(name), v = sph(q.p, q.t); return { t: q.t, r: v.r * wide, el: v.el, az: v.az + round * Math.PI / 180 }; }, a = one(from), b = one(to), turn = Math.atan2(Math.sin(b.az - a.az), Math.cos(b.az - a.az));
        const r = a.r * (b.r / a.r) ** w, el = a.el + (b.el - a.el) * w, az = a.az + turn * w; S.flight = null; S.preset = null; controls.target.lerpVectors(a.t, b.t, w); camera.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(r).add(controls.target); controls.update(); S.dirty = true;
    }
    controls.addEventListener('start', () => { S.flight = null; S.user = true; onUser?.(); });
    const ray = new THREE.Raycaster(), plane = new THREE.Plane(new V3(0, 1, 0), 0), at = new V3();
    canvas.addEventListener('pointermove', (e) => { if (!S.on || !onHover || e.buttons) return; const r = canvas.getBoundingClientRect(); ray.setFromCamera({ x: (e.clientX - r.left) / r.width * 2 - 1, y: 1 - (e.clientY - r.top) / r.height * 2 }, camera); const p = ray.ray.intersectPlane(plane, at); onHover(p && Math.abs(p.x) <= H && Math.abs(p.z) <= H && S.view === 'land' ? { E: p.x, N: -p.z } : null); });
    canvas.addEventListener('pointerleave', () => { if (S.on) onHover?.(null); });

    function apply() {
        U.uFill.value = S.fill; const present = Math.max(0, Math.min(1, (S.fill - 0.992) / 0.006)); U.uNow.value = present; U.uSeaOn.value = present < 1 ? 1 : 0; sea.visible = present < 1;
        U.uCut.value = S.cut; cutWall.visible = S.cut > 0; hole.visible = S.view === 'hole'; const d = S.depth, y = KM(-d - T.DRILL.seaM); pipe.scale.y = Math.max(0.01, 2.4 - y); pipe.position.y = 2.4; bit.position.y = y + 0.5;
        for (const b of bars) { const seen = Math.max(0, Math.min(1, (d - b.u.topM) / (b.u.bottomM - b.u.topM))); b.mesh.visible = seen > 0; b.mesh.scale.y = Math.max(seen, 1e-3); b.mesh.position.y = KM(-b.u.topM - T.DRILL.seaM) - b.h * b.mesh.scale.y / 2; }
        S.dirty = true;
    }
    function frame(t) {
        if (!S.on) return; const dt = Math.min(0.1, (t - (S.at || t)) / 1000); S.at = t; const ease = 1 - Math.exp(-dt / 0.22);
        if (S.w.distanceTo(S.want) > 1e-3) { S.w.lerp(S.want, ease); if (S.w.distanceTo(S.want) < 4e-3) S.w.copy(S.want); S.dirty = true; } const g = S.wantGlass - S.glass; if (Math.abs(g) > 1e-3) { S.glass = Math.abs(g) < 6e-3 ? S.wantGlass : S.glass + g * ease; S.dirty = true; }
        const rw = S.view === 'land' && S.want.y + S.want.z > 0.5 && S.fill > 0.99 ? 1 : 0, rg = rw - U.uRingOn.value; if (Math.abs(rg) > 1e-3) { U.uRingOn.value = Math.abs(rg) < 6e-3 ? rw : U.uRingOn.value + rg * ease; S.dirty = true; }
        const gi = S.wantInset - S.inset; if (Math.abs(gi) > 0.5) { S.inset += gi * ease; if (Math.abs(S.wantInset - S.inset) <= 0.5) S.inset = S.wantInset; frameUp(); S.dirty = true; }
        if (S.flight) { const f = S.flight, u = Math.min(1, (t - f.t0) / f.ms), e = u * u * u * (u * (6 * u - 15) + 10), r = Math.exp(Math.log(f.a.r) + (Math.log(f.b.r) - Math.log(f.a.r)) * e), el = f.a.el + (f.b.el - f.a.el) * e, az = f.a.az + (f.b.az - f.a.az) * e; controls.target.lerpVectors(f.ta, f.tb, e); camera.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(r).add(controls.target); if (u >= 1) S.flight = null; S.dirty = true; }
        if (controls.update()) S.dirty = true; if (S.dirty) draw();
    }
    /** The words lie over the foot of the picture: what is looked at goes to the middle of what they leave free. */
    function frameUp() { const w = canvas.clientWidth, h = canvas.clientHeight; if (w && h) camera.setViewOffset(w, h, 0, S.inset / 2, w, h); }
    const proj = new V3();
    function draw() {
        U.uGlass.value = S.glass * T.DISPLAY.glass; surf.material.depthWrite = S.glass < 0.02; floor.visible = S.glass > 0.01;      // (hidden while the ground over it is whole)
        for (const w of walls) w.material.depthWrite = S.glass < 0.02; U.uGlow.value = 0.86 + 0.34 * S.glass; const hPx = canvas.clientHeight || 1, k2 = 2 * Math.tan(camera.fov * Math.PI / 360) / hPx;
        camera.updateMatrixWorld();
        for (const o of S.labels) { const v = o.show(); o.s.visible = v; if (o.d) o.d.visible = v; if (!v) continue; const q = k2 * camera.position.distanceTo(o.s.position), h = o.size * 1.42 * q; o.s.scale.set(h * o.aspect, h, 1); o.d?.scale.setScalar(20 * q); const p = proj.copy(o.s.position).project(camera), hp = o.size * 1.42, wp = hp * o.aspect, px = (p.x + 1) / 2 * canvas.clientWidth, py = (1 - p.y) / 2 * canvas.clientHeight; if (py - (1 - o.s.center.y) * hp < 2 || px - o.s.center.x * wp < 2 || px + (1 - o.s.center.x) * wp > canvas.clientWidth - 2) o.s.visible = false; }          // (a word cut by the edge is not shown)
        renderer.render(scene, camera); S.dirty = false; S.frames++;
    }
    return {
        frame, draw, fly, film, apply, scene, camera, controls, uniforms: U,
        resize() { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; camera.aspect = w / h; frameUp(); camera.updateProjectionMatrix(); if (S.on && !S.user && S.preset && !S.flight) fly(S.preset, { instant: true }); S.dirty = true; },
        enter() { S.on = true; S.user = false; controls.enabled = true; }, leave() { S.on = false; controls.enabled = false; S.flight = null; },
        /** The filling at a time (today.js fillShare), 0–1. */
        setFill(x) { S.fill = x; apply(); },
        setLook(name) { S.want.set(+(name === 'photo' || name === 'under'), +(name === 'ground'), +(name === 'gravity')); S.wantGlass = name === 'under' ? 1 : 0; S.look = name; S.dirty = true; },
        settleLook() { S.w.copy(S.want); S.glass = S.wantGlass; S.dirty = true; },
        /** 'land' or 'hole' (the cut block and the drill). */
        setView(v) { S.view = v; S.cut = v === 'hole' ? 1 : 0; apply(); },
        /** How much of the picture's foot the words cover, CSS px. */
        setInset(px, now = false) { S.wantInset = Math.min(px, canvas.clientHeight * 0.45); if (now) { S.inset = S.wantInset; frameUp(); } S.dirty = true; },
        setDepth(m) { S.depth = m; apply(); }, setUser(v) { S.user = v; },
        /** Where a point (km east, km north, m high) is on the canvas, CSS px. */
        screenOf(E, N, m = 0) { const v = new V3(E, KM(m), -N).project(camera); return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight, ahead: v.z < 1 }; },
        get state() { return { on: S.on, fill: S.fill, look: S.look, view: S.view, glass: S.glass, looks: S.w.toArray(), flying: !!S.flight, depth: S.depth, frames: S.frames, photo: !!S.photo, photoFailed: !!S.photoFailed, user: !!S.user, preset: S.preset, bitY: bit.position.y, dist: camera.position.distanceTo(controls.target), busy: S.dirty || S.w.distanceTo(S.want) > 1e-3 || Math.abs(S.wantGlass - S.glass) > 1e-3 }; },
    };
}
