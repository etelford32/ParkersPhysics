// The lab's 3D view. A RENDERER: it draws vectors it is handed and computes no
// dynamics. Everything geometric about it is stated here once:
//
//  · Frame: geocentric, J2000 axes turned to the ECLIPTIC (scene +Y = ecliptic
//    north), then to three's axes as (x, z, −y) — a rotation, never a mirror.
//    One scene unit = 1000 km. Distances are TRUE.
//  · Earth turns at the real sidereal angle: Earth-fixed → J2000 is the
//    transpose of the IAU 1976 precession matrix times GMST (nutation, ≤ 17″,
//    and polar motion are not drawn). UT1 is taken as UTC.
//  · The Moon is oriented by the IAU 2009 model — the SAME axes the force
//    model's C22 term uses, so what you see is the shape that pulls.
//  · Lighting comes from the integrated Sun direction, so phase, terminator
//    and the lunar libration you see are the model's, not a texture trick.
//  · The only exaggeration is the optional body scale (radii only, labelled
//    on the page) and the error arrow's magnification (printed beside it).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { precessionMatrix, moonAxes } from './forces.js';
import { gmstRad } from '../neo-space.js';
import { MOON_TEXTURES } from '../moon-skin.js';

const UNIT = 1e6;                                  // metres per scene unit
const EPS = 23.43928 * Math.PI / 180;             // J2000 mean obliquity
const R_EARTH = 6378.137, R_MOON = 1737.4, R_SUN = 695700;   // km

// J2000 equatorial → scene. Rows act on (x, y, z)_eq.
const A = new THREE.Matrix3().set(
    1, 0, 0,
    0, -Math.sin(EPS), Math.cos(EPS),
    0, -Math.cos(EPS), -Math.sin(EPS));
// Body-fixed (x Greenwich / prime meridian, z pole) → the textured sphere's own
// axes (+x lon 0, +y north, −z lon 90° E). Its transpose undoes it.
const C_T = new THREE.Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0);

export function toScene(v, out = new THREE.Vector3()) {
    return out.set(v[0], v[1], v[2]).applyMatrix3(A).multiplyScalar(1 / UNIT);
}
function bodyMatrix(cols, out) {
    // cols: body x, y, z axes in J2000 → mesh matrix A · B · Cᵀ
    const B = new THREE.Matrix3().set(cols[0], cols[3], cols[6], cols[1], cols[4], cols[7], cols[2], cols[5], cols[8]);
    const m = new THREE.Matrix3().multiplyMatrices(A, B).multiply(C_T);
    const e = m.elements;
    return out.set(e[0], e[3], e[6], 0, e[1], e[4], e[7], 0, e[2], e[5], e[8], 0, 0, 0, 0, 1);
}

/** Earth-fixed axes in J2000 as a column list (x | y | z), for bodyMatrix. */
export function earthAxes(jdUt1, jdTdb) {
    const g = gmstRad(jdUt1), cg = Math.cos(g), sg = Math.sin(g), P = precessionMatrix(jdTdb);
    // Earth-fixed x, y in the of-date frame, then J2000 = Pᵀ · v.
    const date = [[cg, sg, 0], [-sg, cg, 0], [0, 0, 1]];
    const out = [];
    for (const v of date) for (let k = 0; k < 3; k++) out.push(P[0][k] * v[0] + P[1][k] * v[1] + P[2][k] * v[2]);
    return out;
}

function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [k, v] of [[0, '#fff8e0'], [.12, '#ffe7a0'], [.3, '#ffb34a66'], [1, '#ff700000']]) r.addColorStop(k, v);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

export function createScene(host, labels) {
    const canvas = document.createElement('canvas');
    host.append(canvas);
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true }); }
    catch (e) { canvas.remove(); throw e; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#02050f');
    const camera = new THREE.PerspectiveCamera(38, 1, .5, 4e5);
    camera.up.set(0, 1, 0);                      // ecliptic north, before the controls cache it
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.minDistance = 12; controls.maxDistance = 6000;
    const loader = new THREE.TextureLoader();
    let bodyScale = 1, mode = 'overview', running = true, dirty = true, framedOnce = false;

    // Stars: a fixed random backdrop on a far sphere (decoration, labelled as such on the page).
    {
        let s = 99; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
        const pos = [], col = [];
        for (let i = 0; i < 2500; i++) {
            const u = 2 * rnd() - 1, th = 2 * Math.PI * rnd(), r = Math.sqrt(1 - u * u), b = .25 + .75 * rnd() ** 3;
            pos.push(3e5 * r * Math.cos(th), 3e5 * u, 3e5 * r * Math.sin(th));
            col.push(b * .85, b * .9, b);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true })));
    }

    const sunLight = new THREE.DirectionalLight('#fff6ea', 3.2);
    scene.add(sunLight, sunLight.target, new THREE.AmbientLight('#8aa4ff', .045));

    const earthMat = new THREE.MeshStandardMaterial({ color: '#3d6fb4', roughness: .9, metalness: 0 });
    loader.load(new URL('../../assets/earth/day-2k.webp', import.meta.url).href, t => {
        t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
        earthMat.map = t; earthMat.color.set('#ffffff'); earthMat.needsUpdate = true;
        dirty = true;
    });
    const earth = new THREE.Mesh(new THREE.SphereGeometry(R_EARTH / 1000, 96, 64), earthMat);
    earth.matrixAutoUpdate = false;
    const moonMat = new THREE.MeshStandardMaterial({ color: '#a7a7a3', roughness: 1, metalness: 0 });
    // TextureLoader requests CORS by default. Without the map the plain sphere
    // still shows the phase; only the libration needs the surface to be seen.
    loader.load(MOON_TEXTURES.surface, t => {
        t.colorSpace = THREE.SRGBColorSpace; moonMat.map = t; moonMat.color.set('#ffffff'); moonMat.needsUpdate = true;
        dirty = true;
    }, undefined, () => {});
    const moon = new THREE.Mesh(new THREE.SphereGeometry(R_MOON / 1000, 64, 48), moonMat);
    moon.matrixAutoUpdate = false;
    scene.add(earth, moon);

    const sunGroup = new THREE.Group();
    sunGroup.add(new THREE.Mesh(new THREE.SphereGeometry(R_SUN / 1000, 32, 16), new THREE.MeshBasicMaterial({ color: '#fff3cf' })));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), depthWrite: false, transparent: true }));
    glow.scale.setScalar(R_SUN / 1000 * 14);
    sunGroup.add(glow);
    scene.add(sunGroup);

    const sunLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineDashedMaterial({ color: '#ffb072', dashSize: 8, gapSize: 10, transparent: true, opacity: .55 }));
    const moonLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ color: '#abcbe9', transparent: true, opacity: .35 }));
    scene.add(sunLine, moonLine);

    let track = null;
    const trackMat = new THREE.LineBasicMaterial({ color: '#59dcff', transparent: true, opacity: .7 });
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, '#ff5a8c', 3, 1.6);
    arrow.visible = false;
    scene.add(arrow);

    const moonPos = new THREE.Vector3(), sunPos = new THREE.Vector3(), lastMoon = new THREE.Vector3();
    const tmpM = new THREE.Matrix4(), tmpS = new THREE.Matrix4();

    function applyScale() {
        earth.matrix.copy(tmpM).multiply(tmpS.makeScale(bodyScale, bodyScale, bodyScale));
        earth.matrixWorldNeedsUpdate = true;
    }

    const api = {
        renderer, camera, controls, scene,
        /** jdTdb, jdUt1 and geocentric J2000 Moon / Sun vectors (m). */
        setInstant({ jdTdb, jdUt1, moon: m, sun: s }) {
            toScene(m, moonPos); toScene(s, sunPos);
            bodyMatrix(earthAxes(jdUt1, jdTdb), tmpM); applyScale();
            bodyMatrix(moonAxes(jdTdb), moon.matrix);
            moon.matrix.multiply(tmpS.makeScale(bodyScale, bodyScale, bodyScale)).setPosition(moonPos);
            moon.matrixWorldNeedsUpdate = true;
            sunGroup.position.copy(sunPos);
            sunLight.position.copy(sunPos).normalize().multiplyScalar(2000);
            sunLight.target.position.set(0, 0, 0);
            const dir = sunPos.clone().normalize();
            sunLine.geometry.setFromPoints([new THREE.Vector3(), dir.multiplyScalar(700)]);
            sunLine.computeLineDistances();
            moonLine.geometry.setFromPoints([new THREE.Vector3(), moonPos]);
            if (!framedOnce) { framedOnce = true; api.view('overview', true); }
            if (mode === 'follow') { camera.position.add(moonPos.clone().sub(lastMoon)); controls.target.copy(moonPos); }
            if (mode === 'telescope') aimTelescope();
            lastMoon.copy(moonPos);
            dirty = true;
        },
        /** points: Float32Array of scene positions (x,y,z…). */
        setTrack(points, color) {
            if (track) { scene.remove(track); track.geometry.dispose(); }
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(points, 3));
            trackMat.color.set(color);
            track = new THREE.Line(g, trackMat);
            track.frustumCulled = false;
            if (mode === 'telescope') track.layers.set(1);
            scene.add(track); dirty = true;
        },
        setTrackWindow(lo, hi) { if (track) { track.geometry.setDrawRange(lo, Math.max(0, hi - lo + 1)); dirty = true; } },
        /** err: model − reference (m, J2000), or null; magnify: drawn length per metre. */
        setError(err, magnify) {
            if (!err || !(magnify > 0)) { arrow.visible = false; dirty = true; return; }
            const v = toScene(err.map(x => -x), new THREE.Vector3()).multiplyScalar(UNIT);   // metres, toward the reference
            const len = v.length() * magnify / UNIT;
            arrow.visible = len > .05 && mode !== 'telescope';
            arrow.position.copy(moonPos);
            arrow.setDirection(v.normalize());
            arrow.setLength(Math.max(len, .05), Math.min(3, len * .3), Math.min(1.6, len * .16));
            dirty = true;
        },
        setBodyScale(k) {
            bodyScale = k; applyScale();
            const e = moon.matrix.elements, p = new THREE.Vector3(e[12], e[13], e[14]);
            const q = new THREE.Quaternion(); moon.matrix.decompose(new THREE.Vector3(), q, new THREE.Vector3());
            moon.matrix.compose(p, q, new THREE.Vector3(k, k, k)); moon.matrixWorldNeedsUpdate = true;
            controls.minDistance = 12 * Math.max(1, k * .5); dirty = true;
        },
        /** 'overview' | 'follow' | 'telescope'. The page may START a view, the user's drag ends a held one. */
        view(name, instant) {
            mode = name;
            camera.fov = 38; controls.enabled = true;
            if (name === 'overview') {
                const side = new THREE.Vector3(0, 1, 0).cross(sunPos.clone().normalize()).normalize();
                const pos = side.multiplyScalar(-900).add(new THREE.Vector3(0, 520, 0));
                fly(pos, new THREE.Vector3(), instant);
            } else if (name === 'follow') {
                const away = moonPos.clone().normalize();
                const side = new THREE.Vector3(0, 1, 0).cross(away).normalize();
                fly(moonPos.clone().add(away.multiplyScalar(28 * bodyScale)).add(side.multiplyScalar(18 * bodyScale)).add(new THREE.Vector3(0, 10 * bodyScale, 0)), moonPos.clone(), instant);
            } else if (name === 'telescope') {
                controls.enabled = false;
                aimTelescope();
            }
            // Through the telescope only the Moon is in view; the guide lines would cross it.
            if (name === 'telescope') arrow.visible = false;
            for (const o of [track, sunLine, moonLine]) if (o) o.layers.set(name === 'telescope' ? 1 : 0);
            camera.updateProjectionMatrix(); dirty = true;
        },
        get mode() { return mode; },
        resize() {
            const { width, height } = host.getBoundingClientRect();
            if (!width || !height) return;
            renderer.setSize(width, height, false);
            camera.aspect = width / height; camera.updateProjectionMatrix(); dirty = true;
        },
        render() { dirty = true; },
        dispose() { running = false; renderer.dispose(); canvas.remove(); },
        get canvas() { return canvas; },
    };

    // A telescope at the sub-lunar point on Earth's surface, framing the Moon.
    function aimTelescope() {
        const dir = moonPos.clone().normalize();
        camera.position.copy(dir.clone().multiplyScalar(R_EARTH / 1000 * bodyScale * 1.001));
        camera.lookAt(moonPos);
        // Frame the disc at about 45 % of the view height.
        const dist = camera.position.distanceTo(moonPos);
        camera.fov = 2 * Math.atan(R_MOON / 1000 * bodyScale / dist) * 180 / Math.PI / .45;
        camera.updateProjectionMatrix();
    }

    let flight = null;
    function fly(pos, target, instant) {
        if (instant) { camera.position.copy(pos); controls.target.copy(target); controls.update(); return; }
        flight = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now() };
    }
    controls.addEventListener('start', () => {
        flight = null;
        if (mode === 'telescope') api.view('overview');
        else if (mode === 'follow') mode = 'orbit';
    });
    controls.addEventListener('change', () => { dirty = true; });

    const tmp = new THREE.Vector3();
    function placeLabels() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        for (const [el, obj, r] of [[labels.earth, new THREE.Vector3(), R_EARTH / 1000 * bodyScale],
            [labels.moon, moonPos, R_MOON / 1000 * bodyScale], [labels.sun, sunPos, R_SUN / 1000]]) {
            if (!el) continue;
            tmp.copy(obj).project(camera);
            const visible = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1 && mode !== 'telescope';
            el.hidden = !visible;
            if (!visible) continue;
            const d = camera.position.distanceTo(obj), px = r / d / Math.tan(camera.fov * Math.PI / 360) * h / 2;
            el.style.transform = `translate(${(tmp.x + 1) / 2 * w}px, ${(1 - tmp.y) / 2 * h + Math.max(px, 4) + 6}px) translate(-50%, 0)`;
        }
    }

    function loop(now) {
        if (!running) return;
        requestAnimationFrame(loop);
        if (flight) {
            const k = Math.min(1, (now - flight.start) / 900), e = k * k * (3 - 2 * k);
            camera.position.lerpVectors(flight.p0, flight.p1, e);
            controls.target.lerpVectors(flight.t0, flight.t1, e);
            if (k >= 1) flight = null;
            dirty = true;
        }
        if (controls.enabled) controls.update();
        if (!dirty) return;
        dirty = false;
        placeLabels();
        renderer.render(scene, camera);
    }
    new ResizeObserver(() => api.resize()).observe(host);
    api.resize();
    requestAnimationFrame(loop);
    return api;
}
