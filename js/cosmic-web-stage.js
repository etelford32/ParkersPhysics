/**
 * cosmic-web-stage.js — draws the cosmic web (cosmic-web.html).
 *
 * A RENDERER of js/cosmic-web.js: positions, swaps, rings, gaps and edges come
 * from there. What is chosen here, and only display: how large a dot is, how
 * bright, its colour, the hatch over unobserved sky, and camera moves.
 *
 * 1 unit = 1 million light-years, linear, +Y = celestial north. Dots are NOT to
 * scale: a galaxy is about 0.1 units across and would be invisible. They keep a
 * floor of about a pixel and grow a little as you come close.
 *
 * camera.up is +Y and never changes, so OrbitControls is built once. The page
 * may START a camera flight; any drag, wheel or key ends it.
 *
 * RENDERS ON DEMAND: a still view costs nothing.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { planFlight } from './galaxy-flight.js';
import { SAMPLES, drawColumns, place, pick, pointAt } from './cosmic-web.js';

const FOV = 45;
const MIX_MS = 1500;                    // the scramble's slide
const RED = [1.0, 0.60, 0.26], BLUE = [0.34, 0.62, 1.0];
const AMBER = [[0.20, 0.10, 0.04], [0.85, 0.45, 0.10], [1.0, 0.93, 0.74]];
const DEPTH = [[0.80, 0.93, 1.0], [0.24, 0.52, 0.92], [0.10, 0.20, 0.52]];
/** A dot's hue at full strength: what the toning pass below makes of it. */
const tint = (h) => { const n = parseInt(h.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255], m = Math.max(...c); return c.map((x) => x / m); };
const css = (c) => `rgb(${c.map((x) => Math.round(x * 255)).join(' ')})`;
/** What the page's key shows: the same numbers the shader is given. */
export const KEYS = Object.freeze({
    colour: { swatches: [[css(RED), 'Red galaxy: mostly old stars'], [css(BLUE), 'Blue galaxy: still making stars']] },
    crowd: { ramp: AMBER.map(css), from: 'Loneliest', to: 'Most crowded' },
    distance: { ramp: DEPTH.map(css), from: 'Near', to: 'Far (older light)' },
    sample: { swatches: SAMPLES.map((s) => [css(tint(s.color)), s.name]) },
});
const MODES = { colour: 0, crowd: 1, distance: 2, sample: 3 };
const v3 = (c) => new THREE.Vector3(...c);

const POINT_VS = /* glsl */`
precision highp float;
attribute vec4 aPlace;          // RA (rad), what a swap keeps, distance, swapped distance
attribute vec2 aMeasured;       // colour (mag from the red sequence, scaled), crowding
attribute float aSample;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform float uMix, uSheet, uHalf, uPx, uSize, uMinPx, uMaxPx, uGain, uZoom, uMode, uRedAbove, uFar, uPick;
uniform vec4 uAxis;             // unit sightline of the cluster in focus, its distance (0: none)
uniform vec3 uRed, uBlue, uSample[4], uA0, uA1, uA2, uD0, uD1, uD2;
varying vec4 vColor;
vec3 ramp(vec3 a, vec3 b, vec3 c, float t) { return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0); }
void main() {
    float r = mix(aPlace.z, aPlace.w, uMix);
    float y = uSheet > 0.5 ? aPlace.y : aPlace.y * r;
    float rho = sqrt(max(r * r - y * y, 0.0));
    vec3 at = vec3(rho * cos(aPlace.x), y, -rho * sin(aPlace.x));
    vec4 mv = modelViewMatrix * vec4(at, 1.0);
    gl_Position = projectionMatrix * mv;
    float want = uSize * uPx / max(-mv.z, 1e-3);
    float px = clamp(want, uMinPx, uMaxPx);
    vec3 c; float a = uGain * uZoom;
    // Seen through a deep volume, only contrast shows structure: crowded = brighter.
    if (uPick > 0.5) a *= mix(0.12, 2.6, aMeasured.y * aMeasured.y * aMeasured.y);
    if (uMode < 0.5) c = mix(uBlue, uRed, smoothstep(uRedAbove - 0.03, uRedAbove + 0.03, aMeasured.x));
    else if (uMode < 1.5) { c = ramp(uA0, uA1, uA2, aMeasured.y); a *= mix(0.25, 1.9, aMeasured.y * aMeasured.y); }
    else if (uMode < 2.5) c = ramp(uD0, uD1, uD2, clamp(r / uFar, 0.0, 1.0));
    else { int s = int(aSample + 0.5); c = s == 0 ? uSample[0] : s == 1 ? uSample[1] : s == 2 ? uSample[2] : uSample[3]; }
    if (uAxis.w > 0.0) {        // the finger: everyone else steps back
        bool member = length(cross(at, uAxis.xyz)) < 6.0 && abs(dot(at, uAxis.xyz) - uAxis.w) < 70.0;
        a *= member ? 2.4 : 0.22;
        if (member) px = min(px * 1.35, uMaxPx * 1.35);
    }
    // Close to one galaxy: fade it, never fill the screen with it.
    a *= smoothstep(1.5, 12.0, -mv.z);
    if (abs(y) > uHalf) { a = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
    vColor = vec4(c, a);
    gl_PointSize = px;
}`;
const POINT_FS = /* glsl */`
precision mediump float;
varying vec4 vColor;
void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float d = dot(q, q);
    if (d > 1.0) discard;
    float f = (1.0 - d) * (1.0 - d);
    gl_FragColor = vec4(vColor.rgb * vColor.a * (0.35 + 0.65 * f), 1.0);
}`;

/**
 * Dots are summed as light in a half-float buffer, then toned ONCE: brightness
 * saturates, hue does not. Summed straight into the canvas, any place with forty
 * galaxies clipped to white, and the crowded places are exactly where the colour
 * means something.
 */
const TONE_FS = /* glsl */`
precision highp float;
uniform sampler2D uSum;
varying vec2 vUv;
void main() {
    vec3 c = texture2D(uSum, vUv).rgb;
    float m = max(c.r, max(c.g, c.b));
    if (m <= 0.0) { gl_FragColor = vec4(0.0); return; }
    float l = 1.0 - exp(-1.5 * m);
    vec3 h = mix(c / m, vec3(1.0), 0.45 * smoothstep(3.0, 22.0, m));
    gl_FragColor = vec4(h * l, 0.0);        // added over the ground
}`;

export class WebStage {
    /** @param host element to fill; @param on { hover(pick|null, x, y), select(pick|null), view() } */
    constructor(host, on = {}) {
        this.host = host;
        this.on = on;
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        this.renderer.setClearColor(0x04060c, 1);
        host.append(this.renderer.domElement);
        this.canvas = this.renderer.domElement;
        this.canvas.tabIndex = 0;
        this.canvas.setAttribute('aria-label', 'Map of real galaxies. Drag to turn, scroll to zoom, arrow keys to move.');
        const ext = this.renderer.getContext().getExtension('WEBGL_debug_renderer_info');
        this.software = /swiftshader|llvmpipe|software/i.test(ext ? this.renderer.getContext().getParameter(ext.UNMASKED_RENDERER_WEBGL) : '');
        this.scene = new THREE.Scene();
        this.dots = new THREE.Scene();
        this.sum = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
        this.tone = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
            uniforms: { uSum: { value: this.sum.texture } }, fragmentShader: TONE_FS, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
            vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        }));
        this.tone.frustumCulled = false;
        this.tone.renderOrder = -1;
        this.scene.add(this.tone);
        this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 4e5);
        this.camera.position.set(0, 6000, 1500);
        this.controls = new OrbitControls(this.camera, this.canvas);
        Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 12, maxDistance: 1.6e5, zoomToCursor: true, zoomSpeed: 1.2, screenSpacePanning: true });
        this.controls.listenToKeyEvents?.(this.canvas);
        this.controls.addEventListener('start', () => { this.flight = null; this.stopTour(); });
        this.controls.addEventListener('change', () => { this.dirty = true; });

        this.sets = new Map();          // name → { g, col, points, visible }
        this.mix = 0; this.mixTo = 0;
        this.labels = [];
        this.labelBox = document.createElement('div');
        this.labelBox.className = 'cw-labels';
        host.append(this.labelBox);
        this.groups = {};
        for (const n of ['rings', 'gaps', 'voids', 'marks', 'edges']) { this.groups[n] = new THREE.Group(); this.scene.add(this.groups[n]); }
        this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.shared = {
            uMix: { value: 0 }, uHalf: { value: 50 }, uPx: { value: 1 }, uSize: { value: 2.6 }, uMinPx: { value: 1.2 }, uMaxPx: { value: 9 },
            uZoom: { value: 1 }, uAxis: { value: new THREE.Vector4() }, uMode: { value: 0 }, uFar: { value: 6000 }, uRedAbove: { value: 0.5 },
            uRed: { value: v3(RED) }, uBlue: { value: v3(BLUE) }, uSample: { value: SAMPLES.map((s) => v3(tint(s.color))) },
            uA0: { value: v3(AMBER[0]) }, uA1: { value: v3(AMBER[1]) }, uA2: { value: v3(AMBER[2]) },
            uD0: { value: v3(DEPTH[0]) }, uD1: { value: v3(DEPTH[1]) }, uD2: { value: v3(DEPTH[2]) },
        };
        this._input();
        new ResizeObserver(() => this.resize()).observe(host);
        this.onScreen = true;
        new IntersectionObserver((e) => { this.onScreen = e[0].isIntersecting; this.dirty = true; }).observe(host);
        this.resize();
        this._last = performance.now();
        const loop = (t) => { requestAnimationFrame(loop); this._tick(t); };
        requestAnimationFrame(loop);
    }

    resize() {
        const w = this.host.clientWidth, h = this.host.clientHeight;
        if (!w || !h) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.w = w; this.h = h; this.dpr = dpr;
        this.renderer.setPixelRatio(dpr);
        this.renderer.setSize(w, h, false);
        this.sum.setSize(Math.round(w * dpr), Math.round(h * dpr));
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.shared.uPx.value = h * dpr / 2 / Math.tan(FOV / 2 * Math.PI / 180);
        this.shared.uMinPx.value = 1.25 * dpr;
        this.shared.uMaxPx.value = 9 * dpr;
        this.dirty = true;
    }

    draw() {
        this.renderer.setRenderTarget(this.sum);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear();
        this.renderer.render(this.dots, this.camera);
        this.renderer.setRenderTarget(null);
        this.renderer.setClearColor(0x04060c, 1);
        this.renderer.render(this.scene, this.camera);
    }

    // ── contents ────────────────────────────────────────────────────────────
    setGalaxies(name, g, swapped, { redAbove = 0 } = {}) {
        const col = drawColumns(g, swapped), geo = new THREE.BufferGeometry();
        geo.setAttribute('aPlace', new THREE.BufferAttribute(col, 4));
        const m = new Uint8Array(g.n * 2);
        for (let i = 0; i < g.n; i++) { m[2 * i] = g.colour ? g.colour[i] : 128; m[2 * i + 1] = g.crowd ? g.crowd[i] : 128; }
        geo.setAttribute('aMeasured', new THREE.BufferAttribute(m, 2, true));
        geo.setAttribute('aSample', new THREE.BufferAttribute(g.sample, 1));
        geo.setDrawRange(0, g.n);
        this.shared.uRedAbove.value = redAbove || this.shared.uRedAbove.value;
        const mat = new THREE.RawShaderMaterial({
            vertexShader: POINT_VS, fragmentShader: POINT_FS, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: { ...this.shared, uSheet: { value: g.halfMly != null ? 1 : 0 }, uHalf: name === 'sheet' ? this.shared.uHalf : { value: 1e9 } },
        });
        mat.uniforms.uMode = { value: g.colour ? this.shared.uMode.value : MODES.sample };
        mat.uniforms.uGain = { value: 0.5 };
        mat.uniforms.uPick = { value: name === 'volume' ? 1 : 0 };
        const points = new THREE.Points(geo, mat);
        points.frustumCulled = false;
        points.visible = false;
        this.dots.add(points);
        this.sets.set(name, { g, col, points });
        this.dirty = true;
    }

    /** Which sets are drawn, each with its brightness. */
    show(gains) {
        for (const [n, s] of this.sets) { s.points.visible = n in gains; if (n in gains) s.points.material.uniforms.uGain.value = gains[n]; }
        this.dirty = true;
    }

    /** px per Mly at which the current view's gains were chosen. */
    setReference(px) { this.refPx = px; }
    /** Bring one cluster forward, along its sightline; null lets go. */
    setFocus(k) {
        this.shared.uAxis.value.set(0, 0, 0, 0);
        if (k) this.shared.uAxis.value.set(...place(k.ra, k.dec, 1), k.mly);
        this.dirty = true;
    }
    setMode(mode) {
        for (const s of this.sets.values()) s.points.material.uniforms.uMode.value = s.g.colour ? MODES[mode] : MODES.sample;
        this.dirty = true;
    }
    /** Half-thickness kept; the widest setting cuts nothing. */
    setHalf(mly) { this.shared.uHalf.value = mly >= 50 ? 1e9 : mly; this.dirty = true; }
    setFar(mly) { this.shared.uFar.value = mly; }
    /** 0 = as measured, 1 = scrambled; slides unless motion is reduced. */
    setScramble(on) { this.mixTo = on ? 1 : 0; if (this.reduced) this.mix = this.mixTo; this.dirty = true; this.on.select?.(null); }

    setGroup(name, on) { this.groups[name].visible = on; this.dirty = true; }
    _clear(name) {
        const g = this.groups[name];
        for (const o of [...g.children]) { o.geometry?.dispose(); o.material?.dispose(); g.remove(o); }
        this.labels = this.labels.filter((l) => (l.group === name ? (l.el.remove(), false) : true));
    }
    label(group, at, html, cls = '', prio = 5, onClick = null, dy = 0) {
        const el = document.createElement(onClick ? 'button' : 'div');
        el.className = `cw-label ${cls}`;
        el.innerHTML = html;
        if (onClick) { el.type = 'button'; el.addEventListener('click', onClick); }
        this.labelBox.append(el);
        this.labels.push({ group, at: new THREE.Vector3(...at), el, prio, dy, w: 0, h: 0 });
    }

    setRings(list, azimuth) {
        this._clear('rings');
        for (const r of list) {
            this.groups.rings.add(this._circle(r.mly, 0x7fa8d8, 0.30));
            this.label('rings', [r.mly * Math.cos(azimuth), 0, -r.mly * Math.sin(azimuth)], `${r.label}<small>${r.sub}</small>`, 'cw-ring', 2);
        }
    }
    setEdges(list, azimuth) {
        this._clear('edges');
        list.forEach((e, k) => {
            this.groups.edges.add(this._circle(e.mly, k ? 0xffb072 : 0x86e0c0, 0.75));
            const a = azimuth + k * 0.16;
            this.label('edges', [e.mly * Math.cos(a), 0, -e.mly * Math.sin(a)], `<b>${e.name}</b><small>${(e.mly / 1000).toFixed(1)} billion light-years</small>`, 'cw-edge', 9);
        });
    }
    _circle(r, color, opacity) {
        const p = [];
        for (let i = 0; i <= 256; i++) p.push(new THREE.Vector3(r * Math.cos(i / 128 * Math.PI), 0, r * Math.sin(i / 128 * Math.PI)));
        return new THREE.Line(new THREE.BufferGeometry().setFromPoints(p), new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false }));
    }

    /** Sky with no data, hatched so it can never be read as empty space. */
    setGaps(list, rMax, named = true) {
        this._clear('gaps');
        for (const s of list) {
            const a0 = s.fromRa * Math.PI / 180, w = s.widthDeg * Math.PI / 180, n = Math.max(4, Math.ceil(s.widthDeg / 2)), p = [], idx = [];
            for (let i = 0; i <= n; i++) {
                const a = a0 + w * i / n;
                p.push(140 * Math.cos(a), 0, -140 * Math.sin(a), rMax * Math.cos(a), 0, -rMax * Math.sin(a));
                if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
            geo.setIndex(idx);
            this.groups.gaps.add(new THREE.Mesh(geo, new THREE.ShaderMaterial({
                transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: { uDpr: { value: this.dpr } },
                vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
                fragmentShader: `uniform float uDpr;
                    void main(){ float s = mod((gl_FragCoord.x + gl_FragCoord.y) / uDpr, 11.0);
                        gl_FragColor = vec4(0.46, 0.55, 0.72, 0.045 + 0.13 * (1.0 - smoothstep(0.6, 1.5, s))); }`,
            })));
            const mid = a0 + w / 2;
            if (named && s.widthDeg > 20) this.label('gaps', [rMax * 0.41 * Math.cos(mid), 0, -rMax * 0.41 * Math.sin(mid)], `${s.label}<small>no galaxies measured here</small>`, 'cw-gap', 4);
        }
    }

    /** Void spheres, drawn as thin shells: bright only where you look along the edge. */
    setVoids(list) {
        this._clear('voids');
        if (!list.length) return;
        const mat = new THREE.ShaderMaterial({
            transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
            vertexShader: `varying vec3 vN; varying vec3 vV;
                void main(){ vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vN = normalize(mat3(modelViewMatrix) * position); vV = -normalize(p.xyz); gl_Position = projectionMatrix * p; }`,
            fragmentShader: `varying vec3 vN; varying vec3 vV;
                void main(){ float c = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0); float e = 1.0 - c; gl_FragColor = vec4(vec3(0.36, 0.86, 0.80) * (0.008 + 0.42 * e * e * e * e), 1.0); }`,
        });
        const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 32, 20), mat, list.length), m = new THREE.Matrix4();
        list.forEach((v, i) => mesh.setMatrixAt(i, m.makeScale(v.radius, v.radius, v.radius).setPosition(...v.at)));
        mesh.frustumCulled = false;
        this.groups.voids.add(mesh);
        this.dirty = true;
    }

    /** Named places at their true spot, with a stem down to the plane. */
    setMarks(list, onClick) {
        this._clear('marks');
        const p = [];
        for (const k of list) {
            const at = place(k.ra, k.dec, k.mly);
            if (Math.abs(at[1]) > 0.02 * k.mly) p.push(new THREE.Vector3(at[0], 0, at[2]), new THREE.Vector3(...at));
            this.label('marks', at, `<i></i>${k.name}`, 'cw-mark', 8, () => onClick(k));
        }
        this.label('marks', [0, 0, 0], '<i></i>You are here', 'cw-mark cw-home', 10);
        if (p.length) this.groups.marks.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(p), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthTest: false })));
        this.dirty = true;
    }

    // ── camera ──────────────────────────────────────────────────────────────
    /** Distance that fits a circle of radius R, whichever way the frame is long. */
    fit(R) { const t = Math.tan(FOV / 2 * Math.PI / 180); return R / (t * Math.min(1, this.camera.aspect)); }
    /** Look at `target` from `dist`, `tilt` from straight down, screen-up toward `turn`. */
    pose(target, dist, tilt, turn) {
        const s = Math.max(1e-3, Math.sin(tilt));
        return { target, pos: [target[0] - dist * s * Math.cos(turn), target[1] + dist * Math.cos(tilt), target[2] + dist * s * Math.sin(turn)] };
    }
    jump(p) {
        this.flight = null;
        this.camera.position.set(...p.pos);
        this.controls.target.set(...p.target);
        this.controls.update();
        this.dirty = true;
    }
    /** One or more poses in turn; each is one smooth flight. */
    fly(poses, minMs = 1600, done = null) {
        const q = [poses].flat();
        if (this.reduced) { this.jump(q.at(-1)); done?.(); return; }
        const next = () => {
            const p = q.shift();
            if (!p) { this.flight = null; done?.(); return; }
            this.flight = {
                t0: null, next, caption: p.caption,
                plan: planFlight({ p0: this.camera.position.toArray(), t0: this.controls.target.toArray(), p1: p.pos, t1: p.target, minMs: p.ms ?? minMs, exactMs: p.ms ?? null }),
            };
            p.start?.();
            this.dirty = true;
        };
        next();
    }

    /** Zoom about the look-at point, eased. */
    dolly(k) {
        const t = this.controls.target, p = this.camera.position.clone().sub(t);
        const d = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, p.length() * k));
        this.fly({ target: t.toArray(), pos: p.setLength(d).add(t).toArray(), ms: 420 });
    }
    /**
     * One continuous path through keys { t 0…1, pos, target, text }: a spline in
     * space, so it never stops on the way. Any drag, wheel or key ends it.
     */
    tour(keys, ms, caption, done) {
        const curve = (f) => new THREE.CatmullRomCurve3(keys.map((k) => v3(k[f])), false, 'centripetal');
        this.touring = { keys, ms, caption, done, pos: curve('pos'), target: curve('target'), t0: null, k: -1 };
        if (this.reduced) { this.stopTour(); this.jump(keys.at(-1)); return; }
        this.flight = null;
        this.dirty = true;
    }
    stopTour() { const t = this.touring; this.touring = null; if (t) { t.caption(null); t.done(); } }
    _tourAt(now) {
        const T = this.touring, x0 = Math.min(1, (now - (T.t0 ??= now)) / T.ms), x = x0 < 1 ? x0 * x0 * (3 - 2 * x0) * 0.35 + x0 * 0.65 : 1;
        let k = T.keys.length - 1;
        while (k > 0 && T.keys[k].t > x) k--;
        if (k !== T.k) { T.k = k; T.caption(T.keys[k].text); }
        const a = T.keys[k], b = T.keys[Math.min(k + 1, T.keys.length - 1)];
        const u = (k + (b.t > a.t ? (x - a.t) / (b.t - a.t) : 0)) / (T.keys.length - 1);
        T.pos.getPoint(Math.min(1, u), this.camera.position);
        T.target.getPoint(Math.min(1, u), this.controls.target);
        this.dirty = true;
        if (x0 >= 1) this.stopTour();
    }

    // ── picking ─────────────────────────────────────────────────────────────
    _input() {
        const c = this.canvas;
        let down = null, timer = 0;
        c.addEventListener('pointermove', (e) => {
            if (e.pointerType !== 'mouse' || e.buttons) return;
            const b = c.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
            clearTimeout(timer);
            timer = setTimeout(() => this.on.hover?.(this.pickAt(x, y, 9), x, y), 45);
        });
        c.addEventListener('pointerleave', () => { clearTimeout(timer); this.on.hover?.(null); });
        c.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; clearTimeout(timer); this.on.hover?.(null); });
        c.addEventListener('pointerup', (e) => {
            if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || e.timeStamp - down.t > 700) return;
            const b = c.getBoundingClientRect();
            this.on.select?.(this.pickAt(e.clientX - b.left, e.clientY - b.top, e.pointerType === 'mouse' ? 10 : 26));
        });
        c.addEventListener('keydown', () => { this.flight = null; this.stopTour(); });
        c.addEventListener('wheel', () => { this.flight = null; this.stopTour(); }, { passive: true });
    }
    /** The drawn galaxy nearest a pixel → { set, i, at } or null. */
    pickAt(x, y, radius) {
        if (this.mix > 0 && this.mix < 1) return null;
        this.camera.updateMatrixWorld();
        const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).elements;
        let best = null, bd = Infinity;
        for (const [set, s] of this.sets) {
            if (!s.points.visible) continue;
            const pos = this._positions(s), half = set === 'sheet' && this.shared.uHalf.value < 1e8 ? this.shared.uHalf.value : Infinity;
            const i = pick(pos, m, this.w, this.h, x, y, radius, (k) => half === Infinity || Math.abs(pos[3 * k + 1]) <= half);
            if (i < 0) continue;
            const at = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], p = this.project(at), d = Math.hypot(p.x - x, p.y - y);
            if (d < bd) { bd = d; best = { set, i, at }; }
        }
        return best;
    }
    _positions(s) {
        if (s.posMix !== this.mix) {
            s.pos ??= new Float32Array(s.g.n * 3);
            for (let i = 0; i < s.g.n; i++) s.pos.set(pointAt(s.col, i, this.mix, s.g.halfMly != null), 3 * i);
            s.posMix = this.mix;
        }
        return s.pos;
    }
    /** Ring a galaxy; null clears it. */
    ring(p) {
        this.ringEl ??= Object.assign(document.createElement('div'), { className: 'cw-pick' });
        if (!this.ringEl.isConnected) this.labelBox.append(this.ringEl);
        this.ringAt = p?.at ?? null;
        this.ringEl.hidden = !p;
        this.dirty = true;
    }
    project(at) {
        const v = new THREE.Vector3(...at).project(this.camera);
        return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, front: v.z < 1 };
    }

    // ── frame ───────────────────────────────────────────────────────────────
    _tick(now) {
        const dt = Math.min(100, now - this._last);
        this._last = now;
        if (this.touring) this._tourAt(now);
        if (this.flight) {
            const f = this.flight;
            f.t0 ??= now;
            const x = Math.min(1, (now - f.t0) / f.plan.durationMs), s = f.plan.sample(x);
            this.camera.position.set(...s.pos);
            this.controls.target.set(...s.target);
            this.dirty = true;
            if (x >= 1) f.next();
        }
        if (this.mix !== this.mixTo) {
            const step = dt / MIX_MS;
            this.mix = this.mixTo > this.mix ? Math.min(this.mixTo, this.mix + step) : Math.max(this.mixTo, this.mix - step);
            this.shared.uMix.value = this.mix * this.mix * (3 - 2 * this.mix);
            this.dirty = true;
        } else if (this.shared.uMix.value !== this.mix) { this.shared.uMix.value = this.mix; this.dirty = true; }
        this.controls.update();
        if (!this.dirty || !this.onScreen || document.hidden) return;
        this.dirty = false;
        const d = this.camera.position.distanceTo(this.controls.target);
        this.camera.near = Math.max(0.5, d / 2000);
        this.camera.far = Math.max(2e4, d * 40);
        this.camera.updateProjectionMatrix();
        // Zoomed out, more galaxies share a pixel: less light each, or it is a white sheet.
        this.shared.uZoom.value = Math.min(1.8, Math.max(0.3, Math.sqrt(this.pxPerMly / (this.refPx ?? this.pxPerMly))));
        this.draw();
        this._placeLabels();
        this.frames = (this.frames ?? 0) + 1;
        this.on.view?.(d);
    }
    /** Pixels per million light-years at the look-at point: the scale bar's input. */
    get pxPerMly() { return this.h / 2 / Math.tan(FOV / 2 * Math.PI / 180) / this.camera.position.distanceTo(this.controls.target); }

    /** Labels are DOM, placed in priority order; one that would overlap is hidden. */
    _placeLabels() {
        const boxes = [], order = [...this.labels].sort((a, b) => b.prio - a.prio);
        for (const l of order) {
            const p = this.project(l.at.toArray());
            let on = p.front && this.groups[l.group].visible && p.x > 0 && p.x < this.w && p.y > 0 && p.y < this.h;
            if (on) {
                if (!l.w) { l.el.style.visibility = 'hidden'; l.el.hidden = false; l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
                const mark = l.group === 'marks', x = mark ? p.x - 6 : Math.max(2, Math.min(this.w - l.w - 2, p.x - l.w / 2)), y = p.y - l.h / 2;
                const b = [x - 4, y - 2, x + l.w + 4, y + l.h + 2];
                on = b[2] < this.w + 2 && !boxes.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
                if (on) { boxes.push(b); l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; }
            }
            l.el.hidden = !on;
            l.el.style.visibility = '';
        }
        if (this.ringAt) {
            const p = this.project(this.ringAt);
            this.ringEl.hidden = !p.front;
            this.ringEl.style.transform = `translate(${(p.x - 11).toFixed(1)}px, ${(p.y - 11).toFixed(1)}px)`;
        }
    }
}
