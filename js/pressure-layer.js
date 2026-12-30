/**
 * pressure-layer.js — EarthView's isobars, their labels and the highs and lows, drawn.
 *
 * A renderer: every point, label and centre is js/pressure-lines.js's, computed in the scrub worker
 * (js/weather-scrub-bridge.js) or inline if there is none. EARTHVIEW_VISUALS_PLAN.md Step 6.2.
 *
 * ONE INK, CONSTANT WIDTH ON SCREEN. Lines are ribbons expanded in clip space (WebGL's own lines are
 * one pixel wide whatever is asked for) with a dark edge, so they read over white cloud and dark sea
 * alike. They are drawn over the clouds and hidden by geometry, not by depth: a point is in front when
 * the camera is above its horizon, so no mountain of the terrain mesh can cut a line.
 * The line is left open where a label stands, measured in the pixels of that frame.
 */
import * as THREE from 'three';
import { computePressureLines, gridFromBuffer, LABEL_TIERS_KM, STRONG_HPA, LEVEL_STEP } from './pressure-lines.js';
import { sceneColorFor } from './earth-rain-model.js';

export const INK = Object.freeze({ line: [238, 244, 255], edge: [10, 18, 34], high: [255, 158, 74], low: [80, 155, 235] });
const LINE_PX = [1.0, 1.8], EDGE_PX = 1.4, LABEL_PX = [40, 15], CENTRE_PX = 46, LO = 880, LEVELS = 56, COLS = 8;

const FRONT = /* glsl */`
uniform vec3 uCam;                       // camera, in the globe's own frame, planet radii
float front(vec3 n) { vec3 v = uCam - n; return smoothstep(0.03, 0.20, dot(n, v) / max(length(v), 1e-6)); }
uniform vec4 uTier;                      // how much of each label tier shows
`;
const LINE_VS = /* glsl */`
attribute vec3 aPrev; attribute vec3 aNext; attribute float aSide; attribute vec4 aGap; attribute float aHeavy;
uniform vec2 uRes; uniform vec3 uWidth;  // light, heavy, edge — half-widths in device px
varying float vPx, vHalf, vVis, vGap, vHeavy;
${FRONT}
vec2 scr(vec4 c) { return c.xy / max(c.w, 1e-6) * 0.5 * uRes; }
void main() {
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(position, 1.0), a = m * vec4(aPrev, 1.0), b = m * vec4(aNext, 1.0);
    vec2 s = scr(c), p = scr(a), n = scr(b), d1 = s - p, d2 = n - s;
    float l1 = length(d1), l2 = length(d2);
    d2 = l2 > 1e-4 ? d2 / l2 : (l1 > 1e-4 ? d1 / l1 : vec2(1.0, 0.0));
    d1 = l1 > 1e-4 ? d1 / l1 : d2;
    vec2 t = d1 + d2; float lt = length(t); t = lt > 1e-4 ? t / lt : d1;
    vec2 q = vec2(-t.y, t.x);
    vHalf = mix(uWidth.x, uWidth.y, aHeavy); vHeavy = aHeavy;
    float w = vHalf + uWidth.z + 1.0;
    vPx = aSide * w;
    c.xy += q * vPx / max(dot(q, vec2(-d1.y, d1.x)), 0.5) / (0.5 * uRes) * c.w;
    c.z = 0.0;
    gl_Position = c;
    vVis = front(normalize(position));
    // Pixels per km along the line here, so the opening fits its label whatever the angle.
    float km = length(aNext - aPrev) * 6371.0, k = (l1 + l2) / max(km, 1e-3);
    vec4 g = mix(vec4(1e6), aGap * k, step(vec4(0.5), uTier));
    vGap = min(min(g.x, g.y), min(g.z, g.w));
}`;
const LINE_FS = /* glsl */`
precision highp float;
uniform vec3 uInk, uEdge, uWidth; uniform float uLabel, uDpr;
varying float vPx, vHalf, vVis, vGap, vHeavy;
void main() {
    float x = abs(vPx), body = 1.0 - smoothstep(vHalf - 0.5, vHalf + 0.5, x), edge = 1.0 - smoothstep(vHalf, vHalf + uWidth.z, x);
    float open = smoothstep(uLabel - 2.0 * uDpr, uLabel + 2.0 * uDpr, vGap);
    float a = body * mix(0.55, 0.92, vHeavy), e = edge * mix(0.28, 0.42, vHeavy) * (1.0 - a);
    float k = vVis * open;
    if ((a + e) * k < 0.004) discard;
    gl_FragColor = vec4((uInk * a + uEdge * e) * k, (a + e) * k);
}`;
// Labels and centres: a quad at a point, sized in pixels, turned along the line (labels) or upright.
const MARK_VS = /* glsl */`
attribute vec3 iPos; attribute vec3 iTan; attribute vec4 iUV; attribute vec4 iInk; attribute vec4 iTier;
uniform vec2 uRes; uniform vec2 uSize;
varying vec2 vUv; varying vec4 vInk;
${FRONT}
void main() {
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(iPos, 1.0), b = m * vec4(iPos + iTan * 0.004, 1.0);
    vec2 d = (b.xy / max(b.w, 1e-6) - c.xy / max(c.w, 1e-6)) * uRes; float l = length(d);
    d = l > 1e-4 ? d / l : vec2(1.0, 0.0); if (d.x < 0.0) d = -d;              // never upside down
    vec2 q = position.xy * uSize; q = vec2(q.x * d.x - q.y * d.y, q.x * d.y + q.y * d.x);
    c.xy += q / (0.5 * uRes) * c.w; c.z = 0.0;
    gl_Position = c;
    vUv = iUV.xy + (position.xy + 0.5) * iUV.zw;
    // Near the limb the ground is seen edge-on and labels would pile up.
    vInk = vec4(iInk.rgb, iInk.a * smoothstep(0.55, 1.0, front(iPos)) * dot(iTier, uTier));
}`;
const MARK_FS = /* glsl */`
precision highp float;
uniform sampler2D uMap; uniform vec3 uEdge; varying vec2 vUv; varying vec4 vInk;
void main() { vec4 t = texture2D(uMap, vUv); float a = t.r, e = max(t.g - a, 0.0) * 0.75, k = vInk.a;   // red: letter · green: letter and its outline
    if ((a + e) * k < 0.004) discard;
    gl_FragColor = vec4((vInk.rgb * a + uEdge * e) * k, (a + e) * k); }`;

/** A canvas of text cells: letters in red, letters plus their dark outline in green. */
function atlas(cells, cw, ch, cols, draw) {
    const rows = Math.max(1, Math.ceil(cells.length / cols)), cv = document.createElement('canvas');
    cv.width = cols * cw; cv.height = rows * ch;
    const x = cv.getContext('2d'); x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.fillStyle = '#000'; x.fillRect(0, 0, cv.width, cv.height);
    cells.forEach((c, i) => { x.save(); x.translate((i % cols + 0.5) * cw, (Math.floor(i / cols) + 0.5) * ch); draw(x, c); x.restore(); });
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    return { t, uv: (i) => [(i % cols) / cols, 1 - (Math.floor(i / cols) + 1) / rows, 1 / cols, 1 / rows] };
}
const word = (x, s, font, y, outline) => { x.font = font; x.lineWidth = outline; x.strokeStyle = '#0f0'; x.strokeText(s, 0, y); x.fillStyle = '#ff0'; x.fillText(s, 0, y); };

export class PressureLayer {
    constructor(parent, { exposure = null, renderer, radius = 1.0022 } = {}) {
        this.renderer = renderer; this._visible = true; this._bridge = null; this._want = null; this._busy = null; this._last = null; this._checked = 0;
        this.group = new THREE.Group(); this.group.name = 'pressure-lines'; this.group.scale.setScalar(radius); parent.add(this.group);
        const c = (rgb) => new THREE.Vector3(...sceneColorFor(rgb.map((v) => v / 255), exposure));
        this._ink = Object.fromEntries(Object.entries(INK).map(([k, v]) => [k, c(v)]));
        const res = { value: new THREE.Vector2(1, 1) }, cam = { value: new THREE.Vector3(0, 0, 3) }, tier = { value: new THREE.Vector4(1, 0, 0, 0) };
        this.u = { uRes: res, uCam: cam, uTier: tier, uWidth: { value: new THREE.Vector3() }, uLabel: { value: 20 }, uDpr: { value: 1 }, uInk: { value: this._ink.line }, uEdge: { value: this._ink.edge } };
        const mat = (vs, fs, u) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: u, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
            blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
        this.lineMat = mat(LINE_VS, LINE_FS, this.u);
        const levels = Array.from({ length: LEVELS }, (_, i) => LO + i * LEVEL_STEP);
        this._levels = atlas(levels, 2 * LABEL_PX[0], 2 * LABEL_PX[1], COLS, (x, s) => word(x, String(s), '600 23px system-ui, sans-serif', 1, 6));
        this.labelMat = mat(MARK_VS, MARK_FS, { ...this.u, uSize: { value: new THREE.Vector2() }, uMap: { value: this._levels.t } });
        this.centreMat = mat(MARK_VS, MARK_FS, { ...this.u, uSize: { value: new THREE.Vector2() }, uMap: { value: null } });
    }
    get visible() { return this._visible; }
    setVisible(v) { this._visible = v; this.group.visible = v; }
    setWorker(bridge) { this._bridge = bridge; }
    get stats() { return this._last?.stats ?? null; }
    /** Strongest first: [{ type, hPa, lat, lon, depth }]. */
    get extrema() { return this._last?.systems ?? []; }
    get lastResult() { return this._last; }
    get levels() { return this._last?.levels ?? 0; }
    get count() { return this._last?.lines ?? 0; }

    /** Draw `grid` (js/pressure-lines.js) or a 360 × 180 weather buffer. The newest request wins; every result is applied. */
    request(grid) {
        this._want = grid instanceof Float32Array ? gridFromBuffer(grid) : grid;
        return (this._busy ??= (async () => {
            // Without a worker the work (~0.1–0.5 s) is on the page: let a scrub pass first, then draw the newest.
            // (Something must be awaited here: a body that ran straight through would clear _busy before it was set.)
            await (this._bridge?.available() ? null : new Promise((ok) => setTimeout(ok, 200)));
            while (this._want) {
                const g = this._want; this._want = null;
                let r;
                try { r = this._bridge?.available() ? await this._bridge.pressure({ ...g, p: g.p.slice() }) : computePressureLines(g); }
                catch (e) { console.warn('[isobars] worker failed, drawing inline:', e?.message ?? e); r = computePressureLines(g); }
                this._apply(r);
            }
            this._busy = null; return true;
        })());
    }
    // The names the page and its tests used for the old layer.
    requestUpdate(buf) { return this.request(buf); }
    update(buf) { this._apply(computePressureLines(buf instanceof Float32Array ? gridFromBuffer(buf) : buf)); }

    _apply(r) {
        this._last = r;
        for (const m of [this.lines, this.labels, this.centres]) if (m) { this.group.remove(m); m.geometry.dispose(); }
        this._centreMap?.dispose();
        // Ribbons: two vertices a point, neighbours for the mitre; closed lines meet themselves.
        const n = r.pos.length / 3, P = new Float32Array(n * 6), A = new Float32Array(n * 6), B = new Float32Array(n * 6), S = new Float32Array(n * 2), G = new Float32Array(n * 8), H = new Float32Array(n * 2), I = [];
        const put = (o, v, i) => { for (let s = 0; s < 2; s++) for (let x = 0; x < 3; x++) o[(v * 2 + s) * 3 + x] = r.pos[i * 3 + x]; };
        for (let l = 0; l < r.lines; l++) {
            const a = r.start[l], b = r.start[l + 1] - 1, loop = Math.abs(r.pos[a * 3] - r.pos[b * 3]) + Math.abs(r.pos[a * 3 + 1] - r.pos[b * 3 + 1]) + Math.abs(r.pos[a * 3 + 2] - r.pos[b * 3 + 2]) < 1e-5;
            for (let i = a; i <= b; i++) {
                put(P, i, i); put(A, i, i > a ? i - 1 : loop ? b - 1 : i); put(B, i, i < b ? i + 1 : loop ? a + 1 : i);
                S[i * 2] = -1; S[i * 2 + 1] = 1; H[i * 2] = H[i * 2 + 1] = r.heavy[i];
                for (let x = 0; x < 4; x++) G[i * 8 + x] = G[i * 8 + 4 + x] = r.gap[i * 4 + x];
                if (i < b) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
            }
        }
        const g = new THREE.BufferGeometry(), at = (k, a, s) => g.setAttribute(k, new THREE.BufferAttribute(a, s));
        at('position', P, 3); at('aPrev', A, 3); at('aNext', B, 3); at('aSide', S, 1); at('aGap', G, 4); at('aHeavy', H, 1); g.setIndex(I);
        this.lines = this._mesh(g, this.lineMat, 3.28);
        this.lines.onBeforeRender = (renderer, _s, camera) => this._frame(renderer, camera);

        const ink = this._ink;
        this.labels = this._marks(r.labels.map((l) => ({ pos: l.pos, tan: l.tan, uv: this._levels.uv((l.level - LO) / LEVEL_STEP), ink: [ink.line.x, ink.line.y, ink.line.z, 0.95], tier: [0, 1, 2, 3].map((k) => +(k === l.tier)) })), this.labelMat, 3.281);
        const sys = r.systems.slice(0, 64);
        const map = atlas(sys, 2 * CENTRE_PX, 2 * CENTRE_PX, COLS, (x, s) => { word(x, s.type, '800 48px system-ui, sans-serif', -12, 9); word(x, String(Math.round(s.hPa)), '600 24px system-ui, sans-serif', 24, 7); });
        this._centreMap = map.t; this.centreMat.uniforms.uMap.value = map.t;
        this._sys = sys.map((s) => { const c = Math.cos(s.lat * Math.PI / 180), lo = s.lon * Math.PI / 180; return { ...s, n: new THREE.Vector3(c * Math.cos(lo), Math.sin(s.lat * Math.PI / 180), -c * Math.sin(lo)) }; });
        this.centres = this._marks(this._sys.map((s, i) => { const k = s.type === 'H' ? ink.high : ink.low; return { pos: s.n.toArray(), tan: [0, 0, 0], uv: map.uv(i), ink: [k.x, k.y, k.z, 0], tier: [1, 0, 0, 0] }; }), this.centreMat, 3.282);
        this._checked = 0; this.group.visible = this._visible;
    }
    _mesh(g, m, order) { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; this.group.add(o); return o; }
    _marks(list, m, order) {
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
        const at = (k, s, f) => g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(f)), s));
        at('iPos', 3, (l) => [...l.pos]); at('iTan', 3, (l) => [...l.tan]); at('iUV', 4, (l) => l.uv); at('iInk', 4, (l) => l.ink); at('iTier', 4, (l) => l.tier);
        g.instanceCount = list.length;
        return this._mesh(g, m, order);
    }
    /** Camera, sizes and label tiers for the frame about to be drawn. */
    _frame(renderer, camera) {
        const u = this.u, dpr = renderer.getPixelRatio(), H = renderer.domElement.height, W = renderer.domElement.width;
        const rt = renderer.getRenderTarget(); u.uRes.value.set(rt?.width ?? W, rt?.height ?? H);
        const k = u.uRes.value.y / H * dpr;
        u.uWidth.value.set(LINE_PX[0] / 2 * k, LINE_PX[1] / 2 * k, EDGE_PX * k); u.uDpr.value = k; u.uLabel.value = (LABEL_PX[0] / 2 - 3) * k;
        this.labelMat.uniforms.uSize.value.set(LABEL_PX[0] * k, LABEL_PX[1] * k); this.centreMat.uniforms.uSize.value.setScalar(CENTRE_PX * k);
        this.group.worldToLocal(u.uCam.value.setFromMatrixPosition(camera.matrixWorld));
        // Pixels per km at the point under the camera decide which label tiers have room.
        const alt = Math.max(u.uCam.value.length() - 1, 1e-4) * 6371, px = 0.5 * camera.projectionMatrix.elements[5] * (H / dpr) / alt;
        u.uTier.value.fromArray(LABEL_TIERS_KM.map((S, i) => (i === 0 ? 1 : THREE.MathUtils.smoothstep(S * px, 210, 270))));
        const now = performance.now();
        if (now - this._checked > 120) { this._checked = now; this._declutter(camera, W / dpr, H / dpr, px); }
    }
    /** Strongest centres first; one that would touch an accepted one is not shown. */
    _declutter(camera, W, H, px) {
        const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.group.matrixWorld), v = new THREE.Vector4(), taken = [], a = this.centres.geometry.attributes.iInk, cam = this.u.uCam.value;
        this._sys.forEach((s, i) => {
            const d = cam.clone().sub(s.n), front = s.n.dot(d) / d.length() > 0.12;
            v.set(s.n.x, s.n.y, s.n.z, 1).applyMatrix4(m);
            const x = (v.x / v.w * 0.5 + 0.5) * W, y = (0.5 - v.y / v.w * 0.5) * H;
            const ok = front && v.w > 0 && (s.depth >= STRONG_HPA || px > 0.075) && taken.every((q) => Math.hypot(q.x - x, q.y - y) > CENTRE_PX * 1.05);
            if (ok) taken.push({ x, y, s });
            a.setW(i, ok ? 1 : 0);
        });
        a.needsUpdate = true; this.shown = taken;
    }
    dispose() { this.group.removeFromParent(); for (const m of [this.lines, this.labels, this.centres]) m?.geometry.dispose(); this._levels.t.dispose(); this._centreMap?.dispose(); }
}
