/**
 * mercury/stage.js — the 3D view. A RENDERER: every position, surface and
 * colour it draws comes from the kernels via page.js; it computes no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * Frame: the kernels work in Mercury's Sun-fixed frame (x → Sun, z → north,
 * y → dusk, units of R_M). The scene is that frame ROTATED (never mirrored)
 * into three's Y-up axes: scene = (x, z, −y), determinant +1. camera.up stays
 * +Y and OrbitControls is built ONCE; presets are one-shot flights that any
 * drag cancels — the page may start a flight, it may not hold the camera.
 *
 * What is NOT data, and the page's legend says so: the crater pattern (the
 * Moon page's statistical crater kernel at Mercury's radius — Mercury's
 * real map is not loaded), the drawn solar-wind streamlines (a display of
 * the flow's direction that bends at the bow shock; the sheath flow is not
 * modelled) and the speed of the falling-ion tracers (they ride the traced
 * cusp field lines at a display pace).
 *
 * The particle PATHS layer draws single trajectories computed by
 * trajectories.js (sodium atoms, sodium ions after photoionisation, protons
 * in a cusp) at true scale and true shape — only their sampling is thinned.
 * The terminator ring is the geometric terminator (the Sun's centre on the
 * horizon): dawn half blue, dusk half orange; the band the finite solar
 * disc makes (~70 km) is far thinner than the drawn line.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CRATER_GLSL, bandOccupancy } from '../moon-craters.js';
import { R_MERCURY_KM } from './orbit.js';
import { magnetopauseR, bowShockGeometry } from './magnetosphere.js';

export const toScene = (x, y, z) => new THREE.Vector3(x, z, -y);

/** Crater bands drawn on the globe — occupancy from the lunar chronology at 4.0 Ga. */
export const MERCURY_CRATER_AGE_GA = 4.0;
const BANDS = [
    { cellKm: 520, seed: 11.0 }, { cellKm: 260, seed: 23.0 }, { cellKm: 130, seed: 37.0 },
].map(b => ({ ...b, occ: bandOccupancy({ cellKm: b.cellKm }, MERCURY_CRATER_AGE_GA).occupancy }));

const GLOBE_VS = /* glsl */`
    varying vec3 vMso;
    void main() {
        vMso = vec3(position.x, -position.z, position.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;
const GLOBE_FS = /* glsl */`
    precision highp float;
    uniform sampler2D u_overlay;
    uniform float u_overlayOn;
    uniform float u_subsolarLon;
    uniform vec3 u_camMso;
    uniform float u_R;
    uniform float u_crOcc0; uniform float u_crOcc1; uniform float u_crOcc2;
    varying vec3 vMso;
    ${CRATER_GLSL}
    void main() {
        vec3 N = normalize(vMso);
        vec3 L = vec3(1.0, 0.0, 0.0);
        vec3 V = normalize(u_camMso - vMso);
        float c = cos(u_subsolarLon), s = sin(u_subsolarLon);
        vec3 Nb = vec3(c * N.x - s * N.y, s * N.x + c * N.y, N.z);
        vec3 Lb = vec3(c, s, 0.0);
        vec3 P = Nb * u_R;
        vec2 b0 = crBand(P, Nb, Lb, ${BANDS[0].cellKm.toFixed(1)}, u_crOcc0, ${BANDS[0].seed.toFixed(1)}, u_R);
        vec2 b1 = crBand(P, Nb, Lb, ${BANDS[1].cellKm.toFixed(1)}, u_crOcc1, ${BANDS[1].seed.toFixed(1)}, u_R);
        vec2 b2 = crBand(P, Nb, Lb, ${BANDS[2].cellKm.toFixed(1)}, u_crOcc2, ${BANDS[2].seed.toFixed(1)}, u_R);
        float albedo = 0.12 + 0.7 * (b0.x + b1.x) + 0.4 * b2.x;
        float mu0 = max(dot(N, L), 0.0);
        float mu = max(dot(N, V), 0.02);
        float ls = mu0 / (mu0 + mu) * 2.0;                 // Lommel–Seeliger
        float lit = ls * b0.y * b1.y * mix(1.0, b2.y, 0.6);
        vec3 col = vec3(albedo * lit * 2.6) * vec3(1.0, 0.97, 0.93);
        col += vec3(0.014, 0.016, 0.022);                  // display floor: the night side is not black on screen
        // Overlay in the Sun-fixed frame: lat and angle from noon
        float lat = asin(clamp(N.z, -1.0, 1.0));
        float lon = atan(N.y, N.x);
        vec2 uv = vec2((lon + 3.14159265) / 6.2831853, (lat + 1.5707963) / 3.14159265);
        vec4 ov = texture2D(u_overlay, uv);
        col = mix(col, ov.rgb, ov.a * u_overlayOn);
        gl_FragColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
    }
`;

const SHELL_VS = /* glsl */`
    varying vec3 vN; varying vec3 vV;
    void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
    }
`;
const SHELL_FS = /* glsl */`
    uniform vec3 u_color; uniform float u_opacity;
    varying vec3 vN; varying vec3 vV;
    void main() {
        float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float a = u_opacity * (0.25 + 0.75 * rim * rim);
        gl_FragColor = vec4(u_color * a, a);
    }
`;

const COLORS = {
    closed: new THREE.Color('#6f7fa6'), cusp: new THREE.Color('#e76624'), lobe: new THREE.Color('#00a888'),
    mp: new THREE.Color('#338ced'), bs: new THREE.Color('#9aa6c8'),
    wind: new THREE.Color('#bcd2ff'), ion: new THREE.Color('#ffb27a'),
    naSputter: new THREE.Color('#ff9a3c'), naPsd: new THREE.Color('#8a7438'),
    dawn: new THREE.Color('#338ced'), dusk: new THREE.Color('#e76624'),
    pathNa: new THREE.Color('#ffc36b'), pathNaIon: new THREE.Color('#c99bff'), pathProton: new THREE.Color('#9fd6ff'),
};
export const STAGE_COLORS = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, '#' + v.getHexString()]));

function dotTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); return t;
}

export function createStage(host) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(0x02030a, 1);
    host.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Mercury, its magnetosphere and its sodium exosphere in 3D');
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 400);
    camera.up.set(0, 1, 0);
    camera.position.set(2.6, 2.4, 9.8);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(-1.0, 0, 0);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 1.35; controls.maxDistance = 60;
    controls.update();
    const dot = dotTexture();

    // Stars (display backdrop)
    {
        const g = new THREE.BufferGeometry(); const n = 1400; const a = new Float32Array(n * 3);
        let seed = 99; const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (let i = 0; i < n; i++) {
            const u = r() * 2 - 1, t = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
            a.set([180 * s * Math.cos(t), 180 * u, 180 * s * Math.sin(t)], i * 3);
        }
        g.setAttribute('position', new THREE.BufferAttribute(a, 3));
        scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8090b0, size: 0.6, sizeAttenuation: false })));
    }
    // The Sun, far along +x (direction only; disc not to scale)
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: 0xfff2cc, transparent: true, depthWrite: false }));
    sun.position.copy(toScene(120, 0, 0)); sun.scale.set(22, 22, 1); scene.add(sun);

    // Globe
    const overlayData = new Uint8Array(72 * 90 * 4);
    const overlayTex = new THREE.DataTexture(overlayData, 72, 90, THREE.RGBAFormat);
    overlayTex.magFilter = THREE.LinearFilter; overlayTex.minFilter = THREE.LinearFilter;
    overlayTex.wrapS = THREE.RepeatWrapping; overlayTex.needsUpdate = true;
    const globeMat = new THREE.ShaderMaterial({
        vertexShader: GLOBE_VS, fragmentShader: GLOBE_FS,
        uniforms: {
            u_overlay: { value: overlayTex }, u_overlayOn: { value: 1 }, u_subsolarLon: { value: 0 },
            u_camMso: { value: new THREE.Vector3() }, u_R: { value: R_MERCURY_KM },
            u_crOcc0: { value: BANDS[0].occ }, u_crOcc1: { value: BANDS[1].occ }, u_crOcc2: { value: BANDS[2].occ },
        },
    });
    const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 120), globeMat);
    scene.add(globe);

    const shellMat = (color, opacity) => new THREE.ShaderMaterial({
        vertexShader: SHELL_VS, fragmentShader: SHELL_FS, transparent: true, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { u_color: { value: color.clone() }, u_opacity: { value: opacity } },
    });
    const mpMesh = new THREE.Mesh(new THREE.BufferGeometry(), shellMat(COLORS.mp, 0.34));
    const bsMesh = new THREE.Mesh(new THREE.BufferGeometry(), shellMat(COLORS.bs, 0.16));
    scene.add(mpMesh, bsMesh);

    const lineGroup = new THREE.Group(); scene.add(lineGroup);

    // Solar wind streamlines (display)
    const WIND_N = 900;
    const windPos = new Float32Array(WIND_N * 3), windVel = new Float32Array(WIND_N * 3);
    const windGeo = new THREE.BufferGeometry(); windGeo.setAttribute('position', new THREE.BufferAttribute(windPos, 3));
    const windPts = new THREE.Points(windGeo, new THREE.PointsMaterial({ map: dot, color: COLORS.wind, size: 0.06,
        transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(windPts);
    let wseed = 7; const wr = () => { wseed = (wseed * 16807) % 2147483647; return wseed / 2147483647; };
    const resetWind = (i, anywhere) => {
        const y = (wr() * 2 - 1) * 6, z = (wr() * 2 - 1) * 6;
        const x = anywhere ? -10 + wr() * 20 : 10;
        windPos.set([x, z, -y], i * 3); windVel.set([-1, 0, 0], i * 3);
    };
    for (let i = 0; i < WIND_N; i++) resetWind(i, true);

    // Falling ions along cusp lines
    const ION_N = 360;
    const ionPos = new Float32Array(ION_N * 3), ionState = new Float32Array(ION_N * 2);
    const ionGeo = new THREE.BufferGeometry(); ionGeo.setAttribute('position', new THREE.BufferAttribute(ionPos, 3));
    const ionPts = new THREE.Points(ionGeo, new THREE.PointsMaterial({ map: dot, color: COLORS.ion, size: 0.06,
        transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(ionPts);
    let cuspPolys = [];

    // Sodium atoms
    let naGeo = null, naPts = null;

    let state = { Rss: 1.3, offset: 0.196, alpha: 0.5, Rbs: 1.9 };
    const layers = { lines: true, mp: true, bs: true, wind: true, ions: true, na: true, overlay: true, terminator: true, paths: true };

    // Terminator ring (x = 0 great circle, just above the ground)
    const termGroup = new THREE.Group(); scene.add(termGroup);
    for (const [side, sgn] of [['dawn', -1], ['dusk', 1]]) {
        const pts = [];
        for (let k = 0; k <= 96; k++) {
            const a = -Math.PI / 2 + Math.PI * k / 96;      // from south pole to north pole
            pts.push(toScene(0, sgn * 1.004 * Math.cos(a), 1.004 * Math.sin(a)));
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        termGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS[side], transparent: true, opacity: 0.9 })));
    }

    // Particle paths
    const pathGroup = new THREE.Group(); scene.add(pathGroup);
    const PATH_COLOR = { na: COLORS.pathNa, naIon: COLORS.pathNaIon, proton: COLORS.pathProton };
    function setPaths(paths) {
        for (const c of [...pathGroup.children]) { c.geometry.dispose(); c.material.dispose(); pathGroup.remove(c); }
        const byKind = {};
        for (const p of paths) {
            const arr = (byKind[p.kind] ||= []);
            const P = p.pts;
            for (let i = 0; i + 1 < P.length; i++) {
                const a = toScene(P[i][0], P[i][1], P[i][2]), b = toScene(P[i + 1][0], P[i + 1][1], P[i + 1][2]);
                arr.push(a.x, a.y, a.z, b.x, b.y, b.z);
            }
        }
        for (const [k, arr] of Object.entries(byKind)) {
            if (!arr.length) continue;
            const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
            pathGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: PATH_COLOR[k], transparent: true,
                opacity: k === 'na' ? 0.75 : k === 'naIon' ? 0.5 : 0.9, depthWrite: false })));
        }
        pathGroup.visible = layers.paths;
    }

    function buildShells(Rss, offset, alpha, Rbs) {
        state = { Rss, offset, alpha, Rbs };
        const nT = 70, nP = 72;
        const mk = (rOf, thMax, cx) => {
            const pos = [], idx = [];
            for (let i = 0; i <= nT; i++) {
                const th = thMax * i / nT; const r = rOf(th);
                for (let j = 0; j <= nP; j++) {
                    const ph = 2 * Math.PI * j / nP;
                    const x = cx + r * Math.cos(th), rr = r * Math.sin(th);
                    const v = toScene(x, rr * Math.cos(ph), offset + rr * Math.sin(ph));
                    pos.push(v.x, v.y, v.z);
                }
            }
            for (let i = 0; i < nT; i++) for (let j = 0; j < nP; j++) {
                const a = i * (nP + 1) + j, b = a + nP + 1;
                idx.push(a, b, a + 1, b, b + 1, a + 1);
            }
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            g.setIndex(idx); g.computeVertexNormals();
            return g;
        };
        // Magnetopause to x ≈ −6 R_M down the tail
        let thMax = Math.PI * 0.5;
        while (thMax < Math.PI * 0.97 && offsetX(magnetopauseR(thMax, Rss, alpha), thMax) > -6) thMax += 0.01;
        mpMesh.geometry.dispose(); mpMesh.geometry = mk((th) => magnetopauseR(th, Rss, alpha), thMax, 0);
        const bs = bowShockGeometry(Rbs);
        let tb = Math.PI * 0.3;
        while (tb < Math.PI * 0.9 && bs.focusX + bs.r(tb) * Math.cos(tb) > -6 && bs.r(tb) < 30) tb += 0.01;
        bsMesh.geometry.dispose(); bsMesh.geometry = mk(bs.r, tb, bs.focusX);
    }
    const offsetX = (r, th) => r * Math.cos(th);

    function setFieldLines(lines) {
        for (const c of [...lineGroup.children]) { c.geometry.dispose(); lineGroup.remove(c); }
        cuspPolys = [];
        const groups = { closed: [], cusp: [], lobe: [] };
        for (const l of lines) {
            const pts = l.pts;
            for (let i = 0; i + 5 < pts.length; i += 3) {
                const a = toScene(pts[i], pts[i + 1], pts[i + 2]), b = toScene(pts[i + 3], pts[i + 4], pts[i + 5]);
                groups[l.kind].push(a.x, a.y, a.z, b.x, b.y, b.z);
            }
            if (l.kind === 'cusp') {
                const poly = [];
                for (let i = 0; i < pts.length; i += 3) poly.push(toScene(pts[i], pts[i + 1], pts[i + 2]));
                if (poly.length > 4) cuspPolys.push(poly);
            }
        }
        for (const k of Object.keys(groups)) {
            if (!groups[k].length) continue;
            const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(groups[k], 3));
            const m = new THREE.LineBasicMaterial({ color: COLORS[k], transparent: true, opacity: k === 'closed' ? 0.5 : 0.9 });
            lineGroup.add(new THREE.LineSegments(g, m));
        }
        for (let i = 0; i < ION_N; i++) { ionState[i * 2] = Math.floor(Math.random() * Math.max(1, cuspPolys.length)); ionState[i * 2 + 1] = Math.random(); }
    }

    function setOverlay(rgba) { overlayData.set(rgba); overlayTex.needsUpdate = true; }
    function setSubsolarLon(rad) { globeMat.uniforms.u_subsolarLon.value = rad; }

    function setSodium(positions, src, count) {
        if (!naGeo || naGeo.getAttribute('position').count !== positions.length / 3) {
            if (naPts) { scene.remove(naPts); naGeo.dispose(); }
            naGeo = new THREE.BufferGeometry();
            naGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions.length), 3));
            const col = new Float32Array(positions.length);
            for (let i = 0; i < positions.length / 3; i++) {
                const c = src[i] === 0 ? COLORS.naSputter : COLORS.naPsd;
                col.set([c.r, c.g, c.b], i * 3);
            }
            naGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
            naPts = new THREE.Points(naGeo, new THREE.PointsMaterial({ map: dot, size: 0.08, vertexColors: true,
                transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
            scene.add(naPts);
        }
        const p = naGeo.getAttribute('position');
        for (let i = 0; i < positions.length / 3; i++) {
            p.array[i * 3] = positions[i * 3]; p.array[i * 3 + 1] = positions[i * 3 + 2]; p.array[i * 3 + 2] = -positions[i * 3 + 1];
        }
        p.needsUpdate = true;
        naPts.visible = layers.na;
        void count;
    }

    function stepDisplay(dt) {
        // Wind: straight upstream; at the bow shock it slows and turns along it (display only).
        const bs = bowShockGeometry(state.Rbs);
        for (let i = 0; i < WIND_N; i++) {
            const j = i * 3;
            const x = windPos[j], y = -windPos[j + 2], z = windPos[j + 1] - state.offset;
            const rho = Math.hypot(y, z);
            const dx = x - bs.focusX, rr = Math.hypot(dx, rho), th = Math.atan2(rho, dx);
            const inside = rr < bs.r(th);
            let vx = -1.6, vr = 0;
            if (inside) {
                const mpR = magnetopauseR(Math.atan2(rho, x), state.Rss, state.alpha);
                const dist = Math.hypot(x, rho);
                vx = -0.7; vr = 0.55 * Math.max(0, Math.cos(th)) + (dist < mpR * 1.05 ? 1.2 : 0);
            }
            const ux = rho > 1e-6 ? y / rho : 0, uz = rho > 1e-6 ? z / rho : 0;
            windPos[j] += vx * dt; windPos[j + 2] -= vr * ux * dt; windPos[j + 1] += vr * uz * dt;
            if (windPos[j] < -10 || Math.abs(windPos[j + 2]) > 8 || Math.abs(windPos[j + 1]) > 8) resetWind(i, false);
        }
        windGeo.attributes.position.needsUpdate = true;
        // Ions slide down cusp lines from the magnetopause to the ground.
        if (cuspPolys.length) {
            for (let i = 0; i < ION_N; i++) {
                const poly = cuspPolys[ionState[i * 2] % cuspPolys.length];
                let t = ionState[i * 2 + 1] - dt * 0.45;
                if (t < 0) { t = 1; ionState[i * 2] = Math.floor(Math.random() * cuspPolys.length); }
                ionState[i * 2 + 1] = t;
                const f = t * (poly.length - 1), k = Math.min(poly.length - 2, Math.floor(f)), w = f - k;
                const a = poly[k], b = poly[k + 1];
                ionPos[i * 3] = a.x + (b.x - a.x) * w; ionPos[i * 3 + 1] = a.y + (b.y - a.y) * w; ionPos[i * 3 + 2] = a.z + (b.z - a.z) * w;
            }
            ionGeo.attributes.position.needsUpdate = true;
        }
        ionPts.visible = layers.ions && cuspPolys.length > 0;
    }

    function setLayer(name, on) {
        layers[name] = on;
        lineGroup.visible = layers.lines; mpMesh.visible = layers.mp; bsMesh.visible = layers.bs;
        windPts.visible = layers.wind; ionPts.visible = layers.ions && cuspPolys.length > 0;
        if (naPts) naPts.visible = layers.na;
        globeMat.uniforms.u_overlayOn.value = layers.overlay ? 1 : 0;
        termGroup.visible = layers.terminator; pathGroup.visible = layers.paths;
    }

    // One-shot flights
    let flight = null;
    controls.addEventListener('start', () => { flight = null; });
    const VIEWS = {
        overview: { pos: [2.6, 2.4, 9.8], target: [-1.0, 0, 0] },
        dayside: { pos: [5.5, 1.2, 2.2], target: [0, 0, 0] },
        north: { pos: [0.6, 6.2, 0.4], target: [0, 0, 0] },
        south: { pos: [0.6, -6.2, 0.4], target: [0, 0, 0] },
        tail: { pos: [-2, 4, 17], target: [-5, 0, 0] },
        dawn: { pos: [1.5, 1.1, 3.7], target: [0, 0.05, 0.6] },
    };
    function flyTo(name) {
        const v = VIEWS[name]; if (!v) return;
        flight = { t: 0, from: camera.position.clone(), to: new THREE.Vector3(...v.pos),
            tFrom: controls.target.clone(), tTo: new THREE.Vector3(...v.target) };
    }

    function resize() {
        const w = host.clientWidth, h = host.clientHeight;
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
        camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
    }
    new ResizeObserver(resize).observe(host); resize();

    const inv = new THREE.Vector3();
    function render(dt) {
        if (flight) {
            flight.t = Math.min(1, flight.t + dt / 1.4);
            const e = flight.t < 0.5 ? 2 * flight.t * flight.t : 1 - Math.pow(-2 * flight.t + 2, 2) / 2;
            camera.position.lerpVectors(flight.from, flight.to, e);
            controls.target.lerpVectors(flight.tFrom, flight.tTo, e);
            if (flight.t >= 1) flight = null;
        }
        controls.update();
        inv.copy(camera.position);
        globeMat.uniforms.u_camMso.value.set(inv.x, -inv.z, inv.y);
        renderer.render(scene, camera);
    }

    return { renderer, scene, camera, controls, buildShells, setFieldLines, setOverlay, setSubsolarLon,
        setSodium, setPaths, stepDisplay, setLayer, flyTo, render, layers, get state() { return state; },
        get pathCount() { return pathGroup.children.length; } };
}
