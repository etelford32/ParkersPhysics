/**
 * flux-rope/train-3d.js — the train in 3-D (spec §19.3, §22): a RENDERER of
 * js/flux-rope/train-3d-model.js geometry. It computes nothing about the
 * ropes: shells, field lines, sleeves and the kink overlay arrive as
 * heliocentric-km arrays already measured from the kernel.
 *
 * three.js is imported DYNAMICALLY on first use (the page's raymarched view
 * needs none of it), through the page's import map.
 *
 * Frame: heliocentric (+x Sun→Earth, z ecliptic north) → three's Y-up by the
 * ROTATION (x, y, z) → (x, z, −y) (det +1 — a reflection would mirror every
 * rope's handedness, which is exactly what the field lines show). 1 scene
 * unit = 1 AU.
 *
 * Camera: one OrbitControls built ONCE with camera.up +Y. `frame()` is a
 * one-shot placement the page calls when the focus or the event changes;
 * nothing re-aims the camera per frame (the page may start a flight, it may
 * not hold the camera). Renders ON DEMAND: a control change or new geometry.
 */

const AU_KM = 1.495978707e8;
export const toScene = (p) => [p[0] / AU_KM, p[2] / AU_KM, -p[1] / AU_KM];

let THREE = null, OrbitControls = null;
async function loadThree() {
    if (THREE) return;
    THREE = await import('three');
    ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
}

const hex = (c) => new THREE.Color(c);

export class TrainView3D {
    constructor(canvas, labelHost) {
        this.canvas = canvas;
        this.labelHost = labelHost;
        this.ready = loadThree().then(() => this._init());
        this.labels = [];
        this._dirty = true;
    }

    _init() {
        const T = THREE;
        this.renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false });
        this.renderer.setClearColor(0x05070d, 1);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.localClippingEnabled = true;
        this.scene = new T.Scene();
        this.camera = new T.PerspectiveCamera(38, 1, 1e-4, 50);
        this.camera.up.set(0, 1, 0);           // before the controls: they cache it
        this.camera.position.set(0.6, 0.5, 1.4);
        this.controls = new OrbitControls(this.camera, this.canvas);
        this.controls.enableDamping = false;
        this.controls.addEventListener('change', () => this.requestRender());
        this.scene.add(new T.AmbientLight(0x8090b0, 0.55));
        const sunLight = new T.PointLight(0xfff1d6, 2.2, 0, 0);
        this.scene.add(sunLight);
        this.head = new T.DirectionalLight(0xffffff, 0.35);
        this.scene.add(this.head);
        // The Sun at TRUE size, a glow sprite round it, the 21.5 R☉ launch
        // surface faint, and Earth's position marked.
        const sun = new T.Mesh(new T.SphereGeometry(0.00465, 24, 16), new T.MeshBasicMaterial({ color: 0xffd27a }));
        this.scene.add(sun);
        const glowTex = (() => {
            const c = document.createElement('canvas'); c.width = c.height = 64;
            const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
            gr.addColorStop(0, 'rgba(255,220,150,1)'); gr.addColorStop(0.25, 'rgba(255,190,100,0.35)'); gr.addColorStop(1, 'rgba(255,170,80,0)');
            g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
            return new T.CanvasTexture(c);
        })();
        const glow = new T.Sprite(new T.SpriteMaterial({ map: glowTex, depthWrite: false, transparent: true, blending: T.AdditiveBlending }));
        glow.scale.set(0.09, 0.09, 1);
        this.scene.add(glow);
        const launch = new T.Mesh(new T.SphereGeometry(21.5 * 0.00465, 32, 16),
            new T.MeshBasicMaterial({ color: 0x3a4a6a, wireframe: true, transparent: true, opacity: 0.12 }));
        this.scene.add(launch);
        const earth = new T.Mesh(new T.SphereGeometry(0.006, 16, 12), new T.MeshBasicMaterial({ color: 0x4aa3ff }));
        earth.position.set(1, 0, 0);
        this.scene.add(earth);
        // Ecliptic reference: the Sun–Earth line and a 1 AU arc.
        const ecl = [];
        for (let i = 0; i <= 120; i++) { const a = (-0.5 + i / 120) * 1.2; ecl.push(new T.Vector3(Math.cos(a), 0, -Math.sin(a))); }
        this.scene.add(new T.Line(new T.BufferGeometry().setFromPoints(ecl), new T.LineBasicMaterial({ color: 0x2a3550, transparent: true, opacity: 0.8 })));
        const se = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, 0), new T.Vector3(1.05, 0, 0)]),
            new T.LineDashedMaterial({ color: 0x2a3550, dashSize: 0.02, gapSize: 0.015 }));
        se.computeLineDistances();
        this.scene.add(se);
        this.content = new T.Group();
        this.scene.add(this.content);
        this.fixedLabels = [{ p: [0, 0, 0], text: 'Sun', color: '#ffd27a' }, { p: [AU_KM, 0, 0], text: 'Earth (1 AU)', color: '#7fb8ff' }];
        const ro = new ResizeObserver(() => { this._resize(); this.requestRender(); });
        ro.observe(this.canvas);
        this._resize();
    }

    _resize() {
        const w = this.canvas.clientWidth | 0, h = this.canvas.clientHeight | 0;
        if (!w || !h) return;
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    _clear() {
        for (const o of [...this.content.children]) {
            this.content.remove(o);
            o.traverse?.((c) => { c.geometry?.dispose(); c.material?.dispose?.(); });
        }
    }

    /**
     * Replace the drawn geometry.
     *  shells:  [{ positions (km, Float64Array), indices, colors (Float32Array rgb per vertex), opacity }]
     *  lines:   [{ points: [[x,y,z] km …], color, width (AU), opacity }]
     *  labels:  [{ p (km), text, color }]
     */
    setGeometry({ shells = [], lines = [], labels = [], cut = null }) {
        const T = THREE;
        this._clear();
        // `cut` = { normal (helio unit), point (km) }: shells are cut open on
        // that plane (the half the normal points into is removed) so the
        // lines inside can be seen; the lines themselves are never clipped.
        const clip = cut ? [new T.Plane().setFromNormalAndCoplanarPoint(
            new T.Vector3(...toScene(cut.normal.map((v) => -v * AU_KM))).normalize(),
            new T.Vector3(...toScene(cut.point)))] : [];
        for (const s of shells) {
            const g = new T.BufferGeometry();
            const pos = new Float32Array(s.positions.length);
            for (let k = 0; k < s.positions.length; k += 3) {
                const q = toScene([s.positions[k], s.positions[k + 1], s.positions[k + 2]]);
                pos[k] = q[0]; pos[k + 1] = q[1]; pos[k + 2] = q[2];
            }
            g.setAttribute('position', new T.BufferAttribute(pos, 3));
            g.setAttribute('color', new T.BufferAttribute(s.colors, 3));
            g.setIndex(new T.BufferAttribute(s.indices, 1));
            g.computeVertexNormals();
            const m = new T.MeshStandardMaterial({
                vertexColors: true, transparent: true, opacity: s.opacity ?? 0.32, side: T.DoubleSide,
                depthWrite: false, roughness: 0.55, metalness: 0.0, clippingPlanes: clip,
            });
            const mesh = new T.Mesh(g, m);
            mesh.renderOrder = 2;
            this.content.add(mesh);
            if (s.edges !== false) {
                const wire = new T.LineSegments(new T.WireframeGeometry(g), new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.035, depthWrite: false, clippingPlanes: clip }));
                wire.renderOrder = 3;
                this.content.add(wire);
            }
        }
        for (const L of lines) {
            if (!L.points || L.points.length < 2) continue;
            const pts = L.points.map((p) => new T.Vector3(...toScene(p)));
            const curve = new T.CatmullRomCurve3(pts, !!L.closed);
            const seg = Math.min(1200, Math.max(16, pts.length));
            const tube = new T.TubeGeometry(curve, seg, L.width ?? 0.0012, 6, !!L.closed);
            const m = new T.MeshStandardMaterial({
                color: hex(L.color), emissive: hex(L.color), emissiveIntensity: L.glow ?? 0.35,
                roughness: 0.4, transparent: (L.opacity ?? 1) < 1, opacity: L.opacity ?? 1,
            });
            const mesh = new T.Mesh(tube, m);
            mesh.renderOrder = 1;
            this.content.add(mesh);
        }
        this.labels = labels;
        this.requestRender();
    }

    /** One-shot camera placement on `box` = { centre (km), size (km) }. */
    frame(box, { yaw = 0.75, pitch = 0.42, dir = null } = {}) {
        if (!box || !this.camera) return;
        if (dir) {   // helio unit vector from the target toward the camera
            const u = toScene(dir.map((v) => v * AU_KM));
            const h = Math.hypot(u[0], u[2]);
            pitch = Math.atan2(u[1], h); yaw = Math.atan2(u[0], u[2]);
        }
        const c = toScene(box.centre), r = Math.max(0.01, (box.size / AU_KM) * 0.5);
        const d = (1.08 * r) / Math.tan((this.camera.fov * Math.PI) / 360);
        this.controls.target.set(c[0], c[1], c[2]);
        this.camera.position.set(
            c[0] + d * Math.cos(pitch) * Math.sin(yaw),
            c[1] + d * Math.sin(pitch),
            c[2] + d * Math.cos(pitch) * Math.cos(yaw));
        this.camera.near = Math.max(1e-4, d * 0.01);
        this.camera.far = d * 20 + 5;
        this.camera.updateProjectionMatrix();
        this.controls.update();
        this.requestRender();
    }

    requestRender() {
        if (this._raf || !this.renderer) return;
        this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
    }

    render() {
        if (!this.renderer) return;
        this.head.position.copy(this.camera.position);
        this.renderer.render(this.scene, this.camera);
        this._drawLabels();
        this.rendered = (this.rendered || 0) + 1;
    }

    /** Screen position (CSS px) of a heliocentric-km point, or null behind. */
    project(p) {
        const T = THREE;
        const v = new T.Vector3(...toScene(p)).project(this.camera);
        if (v.z > 1) return null;
        return [(v.x + 1) / 2 * this.canvas.clientWidth, (1 - v.y) / 2 * this.canvas.clientHeight];
    }

    _drawLabels() {
        if (!this.labelHost) return;
        const all = [...this.fixedLabels, ...this.labels];
        while (this.labelHost.children.length < all.length) {
            const s = document.createElement('span');
            this.labelHost.appendChild(s);
        }
        [...this.labelHost.children].forEach((el, k) => {
            const L = all[k];
            const sp = L ? this.project(L.p) : null;
            if (!sp) { el.hidden = true; return; }
            el.hidden = false;
            el.textContent = L.text;
            el.style.color = L.color;
            el.style.transform = `translate(${sp[0] + 6}px, ${sp[1] - 16}px)`;
        });
    }
}
