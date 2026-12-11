/**
 * globe.js — the whole planet's sea floor as a 3D relief globe (sea-floor.html, first view).
 * A RENDERER: relief and colour come from the page model (`worldTexture`, the ONE depth ramp) and
 * the world grid; it computes no physics.
 *
 * FRAME: the site's canonical geo frame (js/geo/coords.js) — +X Greenwich, +Y north, −Z = 90° E —
 * `dirOf` / `latLonOf` in bathy.js, pinned by the node gate. The sphere is built from explicit (lat, lon) vertices with their own UVs, so there is no
 * three.js sphere-UV convention to get wrong (the EarthView antipode scar).
 *
 * THE ONE DISHONEST NUMBER is the relief exaggeration: at true scale the deepest trench is 0.17 %
 * of Earth's radius and the globe is a smooth ball. It is printed on the stage and adjustable to 1×.
 * The WATER is a translucent shell at sea level that can be switched off ("drain the ocean").
 *
 * ZOOM AND CLOSE RANGE (js/seafloor/globe-view.js, PURE — the rules live there): the wheel is OURS, not
 * OrbitControls' (it is captured on the host before the canvas sees it): eased log-altitude steps that keep
 * the ground under the cursor under the cursor, all the way down to 25 km. The relief is displaced IN THE
 * VERTEX SHADER from a per-vertex elevation, so the exaggeration can ease down near the ground without
 * rebuilding a mesh; below 1500 km a finer regional PATCH (the dive's own sources) fades in over the
 * overview grid, which is discarded underneath it once the patch is opaque. Drag rotation keeps its
 * old law over the old range (`rotateSpeedFor`, gated). `?globezoom=centre` is the A/B: zoom toward the
 * centre of the disc, as OrbitControls did.
 *
 * PICKING is analytic (ray ∩ unit sphere → lat/lon), never a mesh raycast; site markers are picked
 * in PIXELS first. A tap is a pointerup within 6 px / 600 ms of its pointerdown on event.timeStamp.
 * `camera.up` stays +Y and OrbitControls is built ONCE; flights are one-shot and any input cancels them.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { worldElevationAt, R_EARTH_KM, dirOf, latLonOf } from './bathy.js';
import { KIND_STYLE } from './page-model.js';
import * as GV from './globe-view.js';

const D2R = Math.PI / 180;
const SEG_LON = 480, SEG_LAT = 240;
const SITE_PICK_PX = 16;


/** Relief displaced on the GPU: position is a unit direction, aElev metres, uK = exaggeration / 1000 / R_km. */
function reliefMaterial(map, U, extra = {}) {
    const m = new THREE.MeshBasicMaterial({ map, ...extra });
    m.onBeforeCompile = (sh) => {
        sh.uniforms.uK = U.uK; sh.uniforms.uCut = U.uCut; sh.uniforms.uCutOn = U.uCutOn;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aElev;\nuniform float uK;\nvarying vec3 vDir;')
            .replace('#include <begin_vertex>', 'vec3 transformed = position * (1.0 + aElev * uK);\nvDir = position;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uCut;\nuniform float uCutOn;\nvarying vec3 vDir;')
            .replace('void main() {', `void main() {
    if (uCutOn > 0.5) {
        vec3 d = normalize(vDir);
        float lat = degrees(asin(clamp(d.y, -1.0, 1.0))), lon = degrees(atan(-d.z, d.x));
        float dLon = mod(lon - uCut.y + 540.0, 360.0) - 180.0;
        if (abs(lat - uCut.x) < uCut.z && abs(dLon) < uCut.w) discard;
    }`);
    };
    m.customProgramCacheKey = () => 'sf-relief-' + (extra.transparent ? 't' : 'o');
    return m;
}

export function createGlobe(host, { onPickPoint = null, onPickSite = null, onHover = null, onDive = null, onView = null, loadPatch = null, patchTexture = null } = {}) {
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { return null; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x03060d, 1);
    host.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 50);
    camera.up.set(0, 1, 0);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.12;
    controls.minDistance = GV.MIN_DIST_R; controls.maxDistance = GV.MAX_DIST_R;
    const zoomToCursor = !/[?&]globezoom=centre\b/.test(location.search);

    let world = null, exag = 30, terrain = null, texture = null, dirty = true, visible = true, raf = 0, flight = null;
    const U = { uK: { value: 0 }, uCut: { value: new THREE.Vector4() }, uCutOn: { value: 0 } };
    const U_PATCH = { uK: U.uK, uCut: { value: new THREE.Vector4() }, uCutOn: { value: 0 } };
    // 512 × 256: the shell's chords sag ≤ 0.12 km between vertices (128 × 64 sagged 1.9 km — visible at 25 km up)
    const water = new THREE.Mesh(new THREE.SphereGeometry(1, 512, 256), new THREE.MeshBasicMaterial({ color: 0x2f7fd0, transparent: true, opacity: 0.30, depthWrite: false }));
    water.renderOrder = 2; scene.add(water);
    const markers = new THREE.Group(); markers.renderOrder = 3; scene.add(markers);
    let sites = [], selectedId = null, pin = null;
    const boundaries = new THREE.Group(); boundaries.renderOrder = 3; scene.add(boundaries);
    const overlay = new THREE.Group(); overlay.renderOrder = 4; scene.add(overlay);
    const state = { exaggeration: exag, vertices: 0, frames: 0, water: true, sites: 0, flying: false, boundaries: true, boundarySegments: 0,
        altKm: null, drawnExaggeration: exag, zoomToCursor, zooming: false, patch: null, patchLoads: 0, patchErrors: 0, detail: true };

    function buildTerrain() {
        const nV = (SEG_LON + 1) * (SEG_LAT + 1);
        const pos = new Float32Array(nV * 3), uv = new Float32Array(nV * 2), elev = new Float32Array(nV);
        let k = 0;
        for (let j = 0; j <= SEG_LAT; j++) {
            const lat = 90 - 180 * j / SEG_LAT;
            for (let i = 0; i <= SEG_LON; i++, k++) {
                const lon = -180 + 360 * i / SEG_LON, d = dirOf(lat, lon);
                pos[k * 3] = d[0]; pos[k * 3 + 1] = d[1]; pos[k * 3 + 2] = d[2]; elev[k] = worldElevationAt(world, lat, lon);
                uv[k * 2] = i / SEG_LON; uv[k * 2 + 1] = j / SEG_LAT;          // DataTexture row 0 = north, flipY off
            }
        }
        if (terrain) { terrain.geometry.getAttribute('aElev').array.set(elev); terrain.geometry.getAttribute('aElev').needsUpdate = true; return; }
        const idx = new Uint32Array(SEG_LON * SEG_LAT * 6); let q = 0;
        for (let j = 0; j < SEG_LAT; j++) for (let i = 0; i < SEG_LON; i++) {
            const a = j * (SEG_LON + 1) + i, b = a + 1, c = a + SEG_LON + 1, d = c + 1;
            idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aElev', new THREE.BufferAttribute(elev, 1));
        g.setIndex(new THREE.BufferAttribute(idx, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
        terrain = new THREE.Mesh(g, reliefMaterial(texture, U));
        terrain.renderOrder = 1; scene.add(terrain);
        state.vertices = nV;
    }

    function markerTexture(kind, selected) {
        const st = KIND_STYLE[kind], c = document.createElement('canvas'); c.width = c.height = 64;
        const g = c.getContext('2d'), r = selected ? 20 : 15;
        g.translate(32, 32); g.beginPath();
        if (st.shape === 'circle') g.arc(0, 0, r, 0, 6.2832);
        else if (st.shape === 'square') g.rect(-r * 0.9, -r * 0.9, r * 1.8, r * 1.8);
        else if (st.shape === 'triangle') { g.moveTo(0, -r * 1.15); g.lineTo(r, r * 0.85); g.lineTo(-r, r * 0.85); g.closePath(); }
        else { g.moveTo(0, -r * 1.2); g.lineTo(r * 1.2, 0); g.lineTo(0, r * 1.2); g.lineTo(-r * 1.2, 0); g.closePath(); }
        g.fillStyle = st.color; g.fill(); g.lineWidth = selected ? 6 : 4; g.strokeStyle = selected ? '#ffffff' : '#0b1120'; g.stroke();
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    }
    function buildMarkers() {
        while (markers.children.length) { const o = markers.children.pop(); o.material.map && o.material.map.dispose(); o.material.dispose(); }
        for (const s of sites) {
            const sel = s.id === selectedId;
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture(s.kind, sel), sizeAttenuation: false, depthTest: true, depthWrite: false, transparent: true }));
            const d = dirOf(s.lat, s.lon); sp.position.set(d[0] * 1.004, d[1] * 1.004, d[2] * 1.004);
            sp.scale.setScalar(sel ? 0.052 : 0.04); sp.userData.id = s.id; markers.add(sp);
        }
        if (pin) {
            const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
            g.strokeStyle = '#9fe8ff'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 18, 0, 6.2832); g.stroke(); g.fillStyle = '#9fe8ff'; g.beginPath(); g.arc(32, 32, 6, 0, 6.2832); g.fill();
            const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, sizeAttenuation: false, depthTest: true, depthWrite: false, transparent: true }));
            const d = dirOf(pin.lat, pin.lon); sp.position.set(d[0] * 1.005, d[1] * 1.005, d[2] * 1.005); sp.scale.setScalar(0.05); markers.add(sp);
        }
        state.sites = sites.length; dirty = true;
    }

    // ── the close-range detail patch (globe-view.js patchPlan; data from the page's loadPatch) ──
    let patch = null, incoming = null, patchGen = 0, patchBusy = false, lastPatchCheck = 0, detailOn = true;
    // A SKIRT closes the patch's rim: a wall from its edge down below the deepest sea floor. Without it an
    // oblique view looks past the edge into the hole cut in the overview grid (black wedges — seen).
    const SKIRT_M = -12000;
    function buildPatchMesh(plan, z, tex) {
        const { nx, ny } = plan, nTop = nx * ny, ring = [];
        for (let i = 0; i < nx; i++) ring.push(i);
        for (let j = 1; j < ny; j++) ring.push(j * nx + nx - 1);
        for (let i = nx - 2; i >= 0; i--) ring.push((ny - 1) * nx + i);
        for (let j = ny - 2; j >= 1; j--) ring.push(j * nx);
        const nV = nTop + ring.length, pos = new Float32Array(nV * 3), uv = new Float32Array(nV * 2), elev = new Float32Array(nV);
        for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
            const d = dirOf(plan.north - j * plan.step_deg, plan.west + i * plan.step_deg);
            pos[k * 3] = d[0]; pos[k * 3 + 1] = d[1]; pos[k * 3 + 2] = d[2]; elev[k] = z[k];
            uv[k * 2] = (i + 0.5) / nx; uv[k * 2 + 1] = (j + 0.5) / ny;
        }
        ring.forEach((t, r) => {
            const k = nTop + r;
            for (let c = 0; c < 3; c++) pos[k * 3 + c] = pos[t * 3 + c];
            uv[k * 2] = uv[t * 2]; uv[k * 2 + 1] = uv[t * 2 + 1]; elev[k] = Math.min(z[t], 0) + SKIRT_M;
        });
        const idx = new Uint32Array((nx - 1) * (ny - 1) * 6 + ring.length * 6); let q = 0;
        for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
            const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
            idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
        }
        for (let r = 0; r < ring.length; r++) {
            const a = ring[r], b = ring[(r + 1) % ring.length], a2 = nTop + r, b2 = nTop + (r + 1) % ring.length;
            idx[q++] = a; idx[q++] = a2; idx[q++] = b; idx[q++] = b; idx[q++] = a2; idx[q++] = b2;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aElev', new THREE.BufferAttribute(elev, 1));
        g.setIndex(new THREE.BufferAttribute(idx, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
        const t = new THREE.DataTexture(tex, nx, ny, THREE.RGBAFormat);
        t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
        t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true;
        // transparent so it can fade in; polygonOffset keeps it in front of the overview grid while both draw
        const mesh = new THREE.Mesh(g, reliefMaterial(t, U_PATCH, { transparent: true, opacity: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
        mesh.renderOrder = 1.5; scene.add(mesh);
        return mesh;
    }
    function disposePatch(p) { if (!p) return; scene.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh.material.map.dispose(); p.mesh.material.dispose(); }
    function setCut(p) {
        if (!p) { U.uCutOn.value = 0; return; }
        // the overview grid is discarded one cell INSIDE the patch: a one-cell band where both draw, never a gap
        const pl = p.plan; U.uCut.value.set(pl.centre.lat, pl.centre.lon, pl.halfLat - pl.step_deg, pl.halfLon - pl.step_deg); U.uCutOn.value = 1;
    }
    function viewCentre() {
        const r = renderer.domElement.getBoundingClientRect();
        return pointAt(r.left + r.width / 2, r.top + r.height / 2) || latLonOf(camera.position.x, camera.position.y, camera.position.z);
    }
    function checkPatch(now) {
        if (now - lastPatchCheck < 250) return; lastPatchCheck = now;
        const altKm = GV.altitudeKm(camera.position.length());
        const usable = detailOn && world && loadPatch && patchTexture && !flight && !state.zooming;
        const c = viewCentre(), want = usable ? GV.patchPlan(c.lat, c.lon, altKm) : null;
        if (!want) {
            if (!detailOn || altKm >= GV.PATCH_ALT_KM || Math.abs(c.lat) > GV.PATCH_MAX_LAT) { if (patch) patch.fadingOut = true; if (incoming) { disposePatch(incoming); incoming = null; } }
            return;
        }
        // keep the patch while the view centre stays in its inner half and the level is the one wanted
        const cur = incoming || patch;
        if (cur && !cur.fadingOut && Math.abs(cur.plan.halfLat - want.halfLat) < 1e-9 && GV.patchCovers(cur.plan, c.lat, c.lon, GV.PATCH_ROWS / 4)) return;
        if (patchBusy) return;
        patchBusy = true; const gen = ++patchGen;
        loadPatch(want).then((res) => {
            patchBusy = false; if (gen !== patchGen || !detailOn) return;
            state.patchLoads++;
            const mesh = buildPatchMesh(want, res.z, patchTexture({ z: res.z, nx: want.nx, ny: want.ny, step: want.step_deg, north: want.north }));
            if (incoming) disposePatch(incoming);
            incoming = { plan: want, mesh, z: res.z, source: res.source, label: res.label, fallback: res.fallback, born: performance.now() };
            dirty = true;
        }).catch((e) => { patchBusy = false; state.patchErrors++; state.patchError = String(e && e.message || e).slice(0, 160); });
    }
    function tickPatch(now) {
        const FADE_MS = 450;
        if (incoming) {
            const u = Math.min(1, (now - incoming.born) / FADE_MS);
            incoming.mesh.material.opacity = u; dirty = true;
            if (u >= 1) { disposePatch(patch); patch = incoming; incoming = null; setCut(patch); patch.mesh.material.polygonOffsetFactor = 0; patch.mesh.material.polygonOffsetUnits = 0; }
        }
        if (patch && patch.fadingOut) {
            setCut(null);
            patch.mesh.material.opacity = Math.max(0, patch.mesh.material.opacity - 16 / FADE_MS); dirty = true;
            if (patch.mesh.material.opacity <= 0) { disposePatch(patch); patch = null; }
        }
        const p = patch && !patch.fadingOut ? patch : null;
        const key = p ? p.plan.key : null;
        if (key !== (state.patch && state.patch.key)) {
            state.patch = p ? { key, source: p.source, label: p.label, fallback: p.fallback, gridKm: +GV.gridKm(p.plan.step_deg).toFixed(2), centre: p.plan.centre, halfLat: p.plan.halfLat } : null;
        }
    }

    // ── the wheel: eased log-altitude steps toward the cursor (captured before OrbitControls sees it) ──
    let zoom = null;                 // { target: ln(altKm), ndc, anchor: Vector3 on the unit sphere | null }
    const rayHitUnit = (ndc) => {
        camera.updateMatrixWorld(); ray.setFromCamera(ndc, camera);
        const o = ray.ray.origin, d = ray.ray.direction, b = o.dot(d), c = o.lengthSq() - 1, disc = b * b - c;
        if (disc < 0) return null; const t = -b - Math.sqrt(disc); if (t < 0) return null;
        return new THREE.Vector3(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t).normalize();
    };
    host.addEventListener('wheel', (e) => {
        if (!world) return;
        e.preventDefault(); e.stopPropagation();
        if (flight) { const f = flight; flight = null; state.flying = false; f.done(false); }
        const r = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        const L = Math.log(GV.altitudeKm(camera.position.length()));
        const base = zoom ? zoom.target : L;
        const target = GV.clampLogAlt(base + GV.wheelLogStep(e.deltaY, e.deltaMode));
        const anchor = zoomToCursor ? rayHitUnit(ndc) : null;
        zoom = { target, ndc, anchor, last: performance.now() }; state.zooming = true; dirty = true;
    }, { capture: true, passive: false });
    function tickZoom(now) {
        if (!zoom) return;
        const d0 = camera.position.length(), L = Math.log(GV.altitudeKm(d0));
        const Ln = GV.easeLogAlt(L, zoom.target, now - zoom.last); zoom.last = now;
        const d1 = GV.distR(Math.exp(Ln));
        camera.position.multiplyScalar(d1 / d0); camera.lookAt(0, 0, 0);
        applyRange();
        if (zoom.anchor) for (let it = 0; it < 2; it++) {
            // turn the camera about the centre so the cursor's ray meets the ground it met before
            const h = rayHitUnit(zoom.ndc); if (!h) break;
            camera.position.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(h, zoom.anchor)); camera.lookAt(0, 0, 0);
        }
        dirty = true;
        if (Ln === zoom.target) { zoom = null; state.zooming = false; }
    }
    let lastRange = '';
    function applyRange() {
        const d = camera.position.length(), altKm = GV.altitudeKm(d);
        const nf = GV.nearFarFor(d);
        if (Math.abs(camera.near - nf.near) > nf.near * 0.05 || Math.abs(camera.far - nf.far) > 0.05) { camera.near = nf.near; camera.far = nf.far; camera.updateProjectionMatrix(); }
        const eff = GV.effectiveExaggeration(exag, altKm);
        U.uK.value = eff / 1000 / R_EARTH_KM;
        const lift = GV.overlayLiftR(altKm, 0.004);
        markers.scale.setScalar((1 + lift) / 1.004);
        boundaries.scale.setScalar((1 + Math.min(lift, 0.003)) / 1.003);
        overlay.scale.setScalar((1 + lift) / 1.004);
        controls.rotateSpeed = GV.rotateSpeedFor(d);
        state.altKm = altKm; state.drawnExaggeration = eff;
        const sig = `${Math.round(altKm)}|${eff.toFixed(1)}|${state.patch ? state.patch.key : ''}`;
        if (sig !== lastRange) { lastRange = sig; onView && onView({ altKm, exaggeration: exag, drawnExaggeration: eff, patch: state.patch }); }
    }

    function resize() { const w = host.clientWidth || 600, h = host.clientHeight || 400; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true; }
    const ro = new ResizeObserver(resize); ro.observe(host);
    const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) dirty = true; }); io.observe(host);
    controls.addEventListener('change', () => { dirty = true; });
    controls.addEventListener('start', () => { if (flight) { const f = flight; flight = null; state.flying = false; f.done(false); } });
    const ray = new THREE.Raycaster();

    // ── picking ──
    function pointAt(clientX, clientY) {
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
        const o = ray.ray.origin, d = ray.ray.direction, b = o.dot(d), c = o.lengthSq() - 1, disc = b * b - c;
        if (disc < 0) return null;
        const t = -b - Math.sqrt(disc); if (t < 0) return null;
        return latLonOf(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
    }
    function screenOf(lat, lon) {
        const d = dirOf(lat, lon), v = new THREE.Vector3(d[0], d[1], d[2]);
        const facing = v.dot(camera.position) > 1;                       // on the near side of the horizon
        v.project(camera); const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, facing };
    }
    function siteAt(clientX, clientY) {
        let best = null, bd = SITE_PICK_PX;
        for (const s of sites) { const p = screenOf(s.lat, s.lon); if (!p.facing) continue; const dd = Math.hypot(p.x - clientX, p.y - clientY); if (dd < bd) { bd = dd; best = s; } }
        return best;
    }
    let down = null, lastTap = null;
    const el = renderer.domElement;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
    el.addEventListener('pointerup', (e) => {
        if (!down || !world) return;
        const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = e.timeStamp - down.t; down = null;
        if (moved > 6 || dt > 600) return;
        const s = siteAt(e.clientX, e.clientY);
        const double = lastTap && e.timeStamp - lastTap.t < 500 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 24;
        lastTap = { x: e.clientX, y: e.clientY, t: e.timeStamp };
        if (s) { onPickSite && onPickSite(s.id, { double }); return; }
        const p = pointAt(e.clientX, e.clientY); if (!p) return;
        if (double) onDive && onDive(p); else onPickPoint && onPickPoint(p);
    });
    let hoverT = 0;
    el.addEventListener('pointermove', (e) => {
        if (!onHover || !world || e.timeStamp - hoverT < 60) return; hoverT = e.timeStamp;
        const s = siteAt(e.clientX, e.clientY), p = s ? null : pointAt(e.clientX, e.clientY);
        el.style.cursor = s ? 'pointer' : (p ? 'crosshair' : 'grab');
        let h = null;
        if (p) {
            const fine = patch && !patch.fadingOut ? GV.patchElevationAt({ plan: patch.plan, z: patch.z }, p.lat, p.lon) : null;
            h = fine != null ? { point: p, elevation: fine, grid: `${GV.gridKm(patch.plan.step_deg).toFixed(1)} km grid · ${patch.label}` } : { point: p, elevation: worldElevationAt(world, p.lat, p.lon), grid: null };
        }
        onHover(s ? { site: s.id } : h, e);
    });
    el.addEventListener('pointerleave', (e) => onHover && onHover(null, e));

    function tick(now) {
        raf = requestAnimationFrame(tick);
        if (!visible) return;
        if (flight) {
            const u = Math.min(1, (now - flight.start) / flight.ms), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
            const dir = new THREE.Vector3().copy(flight.d0).applyQuaternion(new THREE.Quaternion().slerpQuaternions(new THREE.Quaternion(), flight.q, e));
            camera.position.copy(dir.multiplyScalar(Math.exp(Math.log(flight.r0) + (Math.log(flight.r1) - Math.log(flight.r0)) * e)));
            camera.lookAt(0, 0, 0); dirty = true;
            if (u >= 1) { const f = flight; flight = null; state.flying = false; f.done(true); }
        }
        tickZoom(now);
        if (controls.update()) dirty = true;
        applyRange();                                         // near/far, drawn exaggeration, overlay lift, rotate speed
        checkPatch(now); tickPatch(now);
        if (!dirty) return;
        dirty = false; state.frames++;
        renderer.render(scene, camera);
    }
    resize();
    // the whole disc must fit the NARROWER side of the canvas (a phone in portrait)
    const home = 3.3 / Math.min(1, camera.aspect * 0.92);
    camera.position.set(...dirOf(12, 150).map((v) => v * home));
    controls.update(); applyRange();
    raf = requestAnimationFrame(tick);

    return {
        state,
        setWorld(w, rgba) {
            world = w;
            texture = new THREE.DataTexture(rgba, w.nx, w.ny, THREE.RGBAFormat);
            texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter;
            texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); texture.needsUpdate = true;
            buildTerrain(); state.texture = `${w.nx}x${w.ny}`; dirty = true;
        },
        /** Swap the surface colours only (relief untouched): e.g. the 'What has been measured' layer. Row 0 = north. */
        setTexture(rgba, nx, ny, { detail = false } = {}) {
            if (!world) return;
            // the detail patch is drawn in the DEPTH colours only: under another layer it would contradict it
            detailOn = !!detail; state.detail = detailOn;
            if (!detailOn) { patchGen++; patchBusy = false; if (incoming) { disposePatch(incoming); incoming = null; } if (patch) { disposePatch(patch); patch = null; } setCut(null); tickPatch(performance.now()); }
            if (texture) texture.dispose();
            texture = new THREE.DataTexture(rgba, nx, ny, THREE.RGBAFormat);
            texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter;
            texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); texture.needsUpdate = true;
            if (terrain) { terrain.material.map = texture; terrain.material.needsUpdate = true; } state.texture = `${nx}x${ny}`; dirty = true;
        },
        setSites(rows) { sites = rows || []; buildMarkers(); },
        setSelected(id, point = null) { selectedId = id; pin = point; buildMarkers(); },
        setExaggeration(x) { exag = x; state.exaggeration = x; applyRange(); dirty = true; },
        setWater(on) { water.visible = !!on; state.water = !!on; dirty = true; },
        /** Plate boundaries as coloured lines on the sea-level shell: segs [{lat1,lon1,lat2,lon2,family}], styles {family:{hex}}. */
        setBoundaries(segs, styles) {
            while (boundaries.children.length) { const o = boundaries.children.pop(); o.geometry.dispose(); o.material.dispose(); }
            const by = new Map();
            for (const g of segs || []) { if (!by.has(g.family)) by.set(g.family, []); const a = dirOf(g.lat1, g.lon1), b = dirOf(g.lat2, g.lon2); by.get(g.family).push(a[0] * 1.003, a[1] * 1.003, a[2] * 1.003, b[0] * 1.003, b[1] * 1.003, b[2] * 1.003); }
            for (const [fam, arr] of by) {
                const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
                boundaries.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(styles[fam].hex), transparent: true, opacity: 0.95 })));
            }
            state.boundarySegments = (segs || []).length; dirty = true;
        },
        /** A drawn overlay (e.g. a survey line and its swath edges): lines [{pts:[{lat,lon}], hex}] on the sea-level shell. */
        setOverlay(lines) {
            while (overlay.children.length) { const o = overlay.children.pop(); o.geometry.dispose(); o.material.dispose(); }
            for (const L of lines || []) {
                const arr = []; for (const p of L.pts) { const d = dirOf(p.lat, p.lon); arr.push(d[0] * 1.004, d[1] * 1.004, d[2] * 1.004); }
                const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
                overlay.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(L.hex), transparent: true, opacity: 0.95 })));
            }
            state.overlayLines = (lines || []).length; dirty = true;
        },
        setBoundariesVisible(on) { boundaries.visible = !!on; state.boundaries = !!on; dirty = true; },
        /** One-shot flight of the camera to stand over (lat, lon) at `distance` Earth radii from the centre. */
        flyTo(lat, lon, distance = null, ms = 1400) {
            return new Promise((done) => {
                if (flight) flight.done(false);
                zoom = null; state.zooming = false;
                const d0 = camera.position.clone().normalize(), t = dirOf(lat, lon), d1 = new THREE.Vector3(t[0], t[1], t[2]);
                flight = { d0, q: new THREE.Quaternion().setFromUnitVectors(d0, d1), r0: camera.position.length(), r1: distance || camera.position.length(), start: performance.now(), ms, done };
                state.flying = true; dirty = true;
            });
        },
        pointAt, screenOf,
        /** Test/capture hook: the camera's distance from the centre (Earth radii). */
        distance() { return camera.position.length(); },
        cameraOver() { return latLonOf(camera.position.x, camera.position.y, camera.position.z); },
        dispose() { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); controls.dispose(); renderer.dispose(); },
    };
}
