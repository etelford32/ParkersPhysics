/**
 * earth-terrain-patch.js — displaced-geometry terrain window (T1 of the LOD plan)
 * ═══════════════════════════════════════════════════════════════════════════════
 * The globe surface is one icosahedron shell whose fragment shader fakes relief
 * with a normal-perturbation bump pass (js/earth-skin.js). Bump shading can
 * shade a slope but it can NEVER break the silhouette — zoom to the limb over
 * the Himalaya and you still see a perfectly smooth sphere. This module adds a
 * high-subdivision GRID mesh that rides the camera's ground footprint
 * (js/focus-footprint.js — the same primitive the weather patch and imagery
 * inset use) and displaces its vertices RADIALLY by the elevation map, so real
 * ridgelines poke past the horizon.
 *
 * Why this is seam-free by construction
 * ─────────────────────────────────────
 * The patch is a child of earthMesh (earth-local space), shares the globe's
 * exact composed fragment shader (EARTH_FRAG) and its uniform objects BY
 * REFERENCE (the same trick the split cloud shells use — Object.assign copies
 * the {value} refs, so every `earthU.u_x.value = …` update the page already
 * does reaches this material too). The displacement is purely radial, so
 * `normalize(position)` — the direction the fragment shader reconstructs its
 * equirectangular UV from — is UNCHANGED by the lift. The patch therefore
 * samples the same day/night/detail textures and runs the same lighting as the
 * globe directly beneath it: identical colour, no visible patch outline. The
 * only thing that changes is the geometry itself (and vWorldPos), which is
 * exactly the silhouette we want.
 *
 * EVERYTHING IS IN METRES (2026-12). Two sources, one unit:
 *   · the GLOBAL relief map earthU.u_topology (vertex texture fetch), land only
 *     via the u_specular ocean mask. It is LINEAR with SEA LEVEL AT 0 and
 *     TOPO_M_PER_UNIT metres at full scale — MEASURED against AWS Terrain Tiles
 *     at the map's own resolution (scripts/calibrate-earth-relief.py: 25.14 m
 *     per 8-bit level over 323 112 land pixels, rms 108 m; the slope is the
 *     same in every height band). The first version assumed sea level at 0.5,
 *     which drew every square kilometre of land below ~3.2 km — Denver, the
 *     Great Plains, the Alpine forelands — completely flat.
 *   · the REAL elevation per vertex (aDem, weight aDemW) from
 *     js/earth-dem-inset.js, which reads the tiles Climalytix reads. Where a
 *     vertex has it, it replaces the global map; where it does not (tiles still
 *     loading, a hole) the global map stands in.
 * Radial displacement = u_terrain_exag · metres / Earth radius — u_terrain_exag
 * is a pure vertical-exaggeration factor, set by the page from
 * js/atmo-scale.js `terrainExaggerationAt` (bounded by the camera's own height,
 * so no drawn peak can reach the camera) and disclosed beside the atmosphere's.
 *   u_terrain_skirt    how far the boundary skirt tucks under the globe to hide
 *                      the gap between the lifted patch edge and the smooth sphere
 *
 * The geometry math (grid on the sphere, skirt ring, indices) is a pure
 * function — buildPatchArrays — unit-tested by tests/earth-terrain-patch.mjs.
 * The displacement + depth tuning are GPU-only and documented above.
 *
 * LIGHT (2026-12): the patch is lit by its OWN elevation, not the globe's
 * bump pass — js/earth-terrain-light.js runs Climalytix's slopeAspect and
 * shadowGrid on the vertex heights and the patch uploads aDemGrad (east/north
 * rise + weight) and aShadow. TERRAIN_VERT builds the slope normal (the GLSL
 * twin of terrainNormal, gated against Climalytix's incidence()) and EARTH_FRAG
 * reads it under `#define EARTH_TERRAIN_DEM`, which ONLY this material sets —
 * the globe and every other page sharing EARTH_FRAG compile the same text as
 * before. Shadows are recomputed from the globe's own Sun (u_sun_dir_obj) when
 * it moves > 0.1°, at most every LIGHT_MIN_MS. u_terrain_light 0 is the A/B.
 *
 * Events consumed: 'focus-footprint-change' (document). Never throws into the
 * page: a rebuild failure just hides the patch and leaves the globe untouched.
 */

import { GEO_GLSL } from './geo/coords.glsl.js';
import { lightAttributes, sunMoved } from './earth-terrain-light.js';
import { drainageNetwork, segmentWidthPx } from './earth-drainage.js';

const DEG = Math.PI / 180;

/**
 * Metres at u_topology = 1 (the global relief map, sea level at 0). MEASURED:
 * 25.14 m per 8-bit level × 255 (scripts/calibrate-earth-relief.py against AWS
 * Terrain Tiles at the map's own 0.176° resolution; see the header).
 */
export const TOPO_M_PER_UNIT = 6411;

/** Pixels per side of the drainage texture painted over the patch. */
export const RIVER_TEX = 1024;

/** Shortest interval between two terrain-light passes (ms). */
export const LIGHT_MIN_MS = 250;

// Geographic → unit position, byte-identical to geo.latLonToNormal
// (js/geo/coords.js): the fragment shader's normalToUV() is the inverse, so a
// vertex placed here samples the texture at exactly its own lat/lon.
export function latLonToLocal(latDeg, lonDeg) {
    const lat = latDeg * DEG, lon = lonDeg * DEG;
    const cl = Math.cos(lat);
    return [cl * Math.cos(lon), Math.sin(lat), -cl * Math.sin(lon)];
}

/**
 * Build a (segs+1)² lat/lon grid over the footprint plus a perimeter skirt.
 * Positions are on the UNIT sphere (radial displacement happens in the vertex
 * shader); normals are radial; `skirt` is 1.0 for skirt-ring vertices so the
 * shader can tuck them under the globe.
 *
 * Longitude is left UNwrapped (lonMinDeg + span may exceed 180) — cos/sin are
 * periodic so a footprint straddling the antimeridian stays one continuous
 * sheet, matching the inset convention in earth-skin.js.
 *
 * @returns {{positions:Float32Array, normals:Float32Array, skirt:Float32Array,
 *            index:Uint32Array, vertexCount:number, triCount:number}}
 */
export function buildPatchArrays({ latMin, latMax, lonMinDeg, lonSpanDeg, segs = 96 }) {
    segs = Math.max(2, segs | 0);
    const nv     = segs + 1;
    const gCount = nv * nv;             // grid vertices
    const skCount = 4 * nv;             // four skirt edges, nv twins each
    const total  = gCount + skCount;

    const positions = new Float32Array(total * 3);
    const normals   = new Float32Array(total * 3);
    const skirt     = new Float32Array(total);
    const patchUv   = new Float32Array(total * 2);   // (east 0→1, NORTH 0→1) over the footprint; skirts copy their edge
    const latLon    = new Float64Array(gCount * 2);   // grid vertices only (skirts take no height)
    const index     = [];

    const put = (vi, p, isSkirt) => {
        positions[vi*3] = p[0]; positions[vi*3+1] = p[1]; positions[vi*3+2] = p[2];
        normals[vi*3]   = p[0]; normals[vi*3+1]   = p[1]; normals[vi*3+2]   = p[2];
        skirt[vi] = isSkirt ? 1 : 0;
    };

    // ── Grid vertices ───────────────────────────────────────────────────────
    for (let i = 0; i < nv; i++) {
        const lat = latMin + (latMax - latMin) * (i / segs);
        for (let j = 0; j < nv; j++) {
            const lon = lonMinDeg + lonSpanDeg * (j / segs);
            put(i * nv + j, latLonToLocal(lat, lon), false);
            patchUv[2 * (i * nv + j)] = j / segs; patchUv[2 * (i * nv + j) + 1] = i / segs;
            latLon[2 * (i * nv + j)] = lat; latLon[2 * (i * nv + j) + 1] = lon;
        }
    }
    // Two triangles per quad.
    for (let i = 0; i < segs; i++) {
        for (let j = 0; j < segs; j++) {
            const a = i*nv + j, b = i*nv + j+1, c = (i+1)*nv + j, d = (i+1)*nv + j+1;
            index.push(a, c, b,  b, c, d);
        }
    }

    // ── Perimeter skirt ─────────────────────────────────────────────────────
    // For each edge, duplicate its grid vertices (skirt=1) and stitch a wall of
    // quads between the edge and its twins. The shader pushes skirt verts inward
    // so the wall drops below the globe, hiding the step at the patch boundary.
    let sBase = gCount;
    const addSkirtEdge = (edgeIdx) => {
        const twin = new Array(nv);
        for (let k = 0; k < nv; k++) {
            const gi = edgeIdx(k);
            const vi = sBase + k;
            put(vi, [positions[gi*3], positions[gi*3+1], positions[gi*3+2]], true);
            patchUv[2 * vi] = patchUv[2 * gi]; patchUv[2 * vi + 1] = patchUv[2 * gi + 1];
            twin[k] = vi;
        }
        for (let k = 0; k < segs; k++) {
            const g0 = edgeIdx(k), g1 = edgeIdx(k + 1), s0 = twin[k], s1 = twin[k + 1];
            index.push(g0, s0, g1,  g1, s0, s1);
        }
        sBase += nv;
    };
    addSkirtEdge(k => 0 * nv + k);        // north edge  (i = 0)
    addSkirtEdge(k => segs * nv + k);     // south edge  (i = segs)
    addSkirtEdge(k => k * nv + 0);        // west edge   (j = 0)
    addSkirtEdge(k => k * nv + segs);     // east edge   (j = segs)

    return {
        positions, normals, skirt, latLon, patchUv, gridCount: gCount,
        index: new Uint32Array(index),
        vertexCount: total,
        triCount: index.length / 3,
    };
}

// ── Displacement vertex shader ──────────────────────────────────────────────
// Radial displacement only, so the varyings the fragment stage reads
// (vNormalLocal / vWorldNormal) match the undisplaced globe exactly — that is
// what keeps the patch's shading seam-free. GEO_GLSL supplies normalToUV().
export const TERRAIN_VERT = /* glsl */`
${GEO_GLSL}
uniform sampler2D u_topology;      // shared with EARTH_FRAG: linear relief, sea level = 0
uniform sampler2D u_specular;      // shared: ocean mask (r = ocean)
uniform float u_terrain_exag;      // vertical exaggeration (unitless) on real metres
uniform float u_topo_m;            // metres at u_topology = 1 (TOPO_M_PER_UNIT, measured)
uniform float u_terrain_skirt;     // skirt tuck-under depth (globe radii)

attribute float aSkirt;
attribute float aDem;              // real elevation at this vertex (m), js/earth-dem-inset.js
attribute float aDemW;             // 1 where aDem is known, 0 where the tiles have a hole / are loading
attribute vec3  aDemGrad;          // (rise toward east, rise toward north, weight), m per m — js/earth-terrain-light.js
attribute float aShadow;           // 1 where a ridge blocks the Sun (Climalytix shadowGrid)
attribute vec2  aPatchUv;          // (east, north) 0→1 over the footprint — the drainage texture's address

varying vec2  vPatchUv;

varying vec3  vDemN;
varying float vDemGW;
varying float vTerrShadow;
varying vec3 vNormalLocal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

const float EARTH_RADIUS_M = 6371000.0;

void main() {
    vec3 dir = normalize(position);
    vNormalLocal = dir;
    vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);

    vec2  uv    = normalToUV(dir);
    float ocean = texture2D(u_specular, uv).r;

    // Base: the global relief map in metres (land only).
    float metres = texture2D(u_topology, uv).r * u_topo_m * (1.0 - ocean);
    // The real elevation wherever this vertex has it. Bathymetry is not drawn:
    // the ocean's surface is sea level.
    metres = mix(metres, max(0.0, aDem), aDemW);
    float disp = u_terrain_exag * metres / EARTH_RADIUS_M;

    // Skirt-ring vertices ignore the height field and drop straight down under
    // the globe so the patch boundary never shows a floating cliff edge.
    disp = mix(disp, -u_terrain_skirt, aSkirt);

    // The real slope's normal — the GLSL twin of earth-terrain-light.js
    // terrainNormal: n = normalize(up − gx·east − gy·north), TRUE slope (the
    // drawn ×N exaggeration lifts the geometry, it does not move the light).
    vec3  e0    = vec3(dir.z, 0.0, -dir.x);
    vec3  tEast = length(e0) > 1e-6 ? normalize(e0) : vec3(1.0, 0.0, 0.0);
    vec3  tNorth = cross(dir, tEast);
    vec3  nLoc  = normalize(dir - aDemGrad.x * tEast - aDemGrad.y * tNorth);
    vDemN       = normalize((modelMatrix * vec4(nLoc, 0.0)).xyz);
    vDemGW      = aDemGrad.z * (1.0 - aSkirt);
    vTerrShadow = aShadow * (1.0 - aSkirt);
    vPatchUv    = aPatchUv;

    vec3 dpos = position * (1.0 + disp);
    vWorldPos = (modelMatrix * vec4(dpos, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(dpos, 1.0);
}
`;

/**
 * Runtime driver: subscribes to focus-footprint-change, rebuilds the patch
 * geometry over the current footprint when zoomed in past activateSpanDeg, and
 * keeps a single mesh parented to earthMesh. Disabled by default; the page
 * enables it behind a flag + governor gate.
 */
export class EarthTerrainPatch {
    constructor({
        THREE, earthMesh, earthUniforms, fragmentShader,
        segs = 128, activateSpanDeg = 18,
        exaggeration = 1, skirtDepth = 0.02,
        heightSource = null, light = true, rivers = true,
    }) {
        this._THREE   = THREE;
        this._parent  = earthMesh;
        this._segs    = segs;
        this._activate = activateSpanDeg;
        this._enabled = false;
        this._fp      = null;
        this._heights = heightSource;      // (box, latLon, segs) → Promise<{h, w, …}|null>
        this._seq     = 0;
        this.demState = null;              // last applied DEM summary (gates / LOD readout)
        this.lightState = null;            // last terrain-light pass (gates / LOD readout)
        this._light = null;                // { h, w, box, geo } the light pass reads
        this._lightSun = null;
        this._lightAt = -Infinity;

        this._uniforms = Object.assign({}, earthUniforms, {
            u_terrain_exag:  { value: exaggeration },
            u_topo_m:        { value: TOPO_M_PER_UNIT },
            u_terrain_skirt: { value: skirtDepth },
            u_terrain_light: { value: light ? 1 : 0 },
            // Modelled drainage (js/earth-drainage.js): channel coverage in .a, painted as lit water.
            u_river:         { value: (() => { const t = new THREE.DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true; return t; })() },
            u_river_on:      { value: rivers ? 1 : 0 },
        });
        this.riverState = null;            // last drainage pass (gates / LOD readout)
        this._riverCanvas = null;

        this._mat = new THREE.ShaderMaterial({
            vertexShader:   TERRAIN_VERT,
            // The composed EARTH_FRAG, verbatim, plus the one define that turns
            // on its terrain-light hook (normal + cast shadow) for this mesh only.
            fragmentShader: '#define EARTH_TERRAIN_DEM\n' + fragmentShader,
            extensions:     { derivatives: true },   // the page's text may use normalToUVMip (fwidth)
            uniforms:       this._uniforms,
            side:           THREE.DoubleSide,   // skirt wall + winding-agnostic (blind-safe)
            polygonOffset:  true,               // sit just above the coincident globe
            polygonOffsetFactor: -1,
            polygonOffsetUnits:  -1,
        });

        this._geo  = new THREE.BufferGeometry();
        this._mesh = new THREE.Mesh(this._geo, this._mat);
        // Drawn BEFORE the globe (2026-12): the patch is opaque and wins the
        // depth test over the sphere beneath it (lifted, or coplanar with the
        // negative polygon offset), so the GPU's early depth test rejects the
        // globe's fragments under it instead of shading the footprint twice
        // with the full surface shader. Correctness never depended on order.
        this._mesh.renderOrder   = -1;
        this._mesh.frustumCulled = false;       // displaced verts exceed the base bounds
        this._mesh.visible = false;
        this._parent.add(this._mesh);
        // The Sun moves on the page's clock; the shadows follow it, only while
        // the patch is drawn (onBeforeRender runs for visible meshes only).
        this._mesh.onBeforeRender = () => this._tickLight();

        this._onFootprint = this._onFootprint.bind(this);
        document.addEventListener('focus-footprint-change', this._onFootprint);
    }

    setEnabled(on) {
        this._enabled = !!on;
        if (!this._enabled) { this._mesh.visible = false; return; }
        if (this._fp) this._onFootprint({ detail: this._fp });
    }

    setExaggeration(v) { this._uniforms.u_terrain_exag.value = v; }
    /** DEM normal + cast shadows on (1) or the globe's bump shading (0) — the A/B. */
    setLightEnabled(on) { this._uniforms.u_terrain_light.value = on ? 1 : 0; }
    get lightEnabled() { return this._uniforms.u_terrain_light.value > 0.5; }
    /** Modelled drainage drawn (1) or not (0) — the A/B. */
    setRiversEnabled(on) { this._uniforms.u_river_on.value = on ? 1 : 0; }
    get riversEnabled() { return this._uniforms.u_river_on.value > 0.5; }
    get exaggeration() { return this._uniforms.u_terrain_exag.value; }
    get visible() { return this._mesh.visible; }
    get segs() { return this._segs; }

    /** Where real heights come from (js/earth-dem-inset.js EarthDemSource.heightsFor). */
    setHeightSource(fn) { this._heights = fn; if (this._fp && this._mesh.visible) this._rebuild(this._fp); }

    _onFootprint(ev) {
        const fp = ev.detail;
        this._fp = fp;
        if (!this._enabled || !fp) { this._mesh.visible = false; return; }
        if (fp.spanLatDeg > this._activate) { this._mesh.visible = false; return; }
        try {
            this._rebuild(fp);
            this._mesh.visible = true;
        } catch (e) {
            this._mesh.visible = false;         // never break the globe
        }
    }

    _rebuild(fp) {
        const { positions, normals, skirt, index, latLon, patchUv, gridCount } = buildPatchArrays({
            latMin: fp.latMin, latMax: fp.latMax,
            lonMinDeg: fp.lonMin, lonSpanDeg: fp.spanLonDeg,
            segs: this._segs,
        });
        const THREE = this._THREE;
        const g = this._geo;
        g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        g.setAttribute('normal',   new THREE.BufferAttribute(normals, 3));
        g.setAttribute('aSkirt',   new THREE.BufferAttribute(skirt, 1));
        g.setAttribute('aPatchUv', new THREE.BufferAttribute(patchUv, 2));
        const n = positions.length / 3;
        const dem = new Float32Array(n), demW = new Float32Array(n);
        g.setAttribute('aDem',  new THREE.BufferAttribute(dem, 1));
        g.setAttribute('aDemW', new THREE.BufferAttribute(demW, 1));
        g.setAttribute('aDemGrad', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        g.setAttribute('aShadow',  new THREE.BufferAttribute(new Float32Array(n), 1));
        this._light = null; this.lightState = null;
        this.riverState = null; this._clearRivers();
        g.setIndex(new THREE.BufferAttribute(index, 1));
        g.attributes.position.needsUpdate = true;
        this.demState = null;

        if (!this._heights) return;
        const seq = ++this._seq;
        const box = {
            north: Math.min(84.5, fp.latMax), south: Math.max(-84.5, fp.latMin),
            west: fp.lonMin, east: fp.lonMin + fp.spanLonDeg,
        };
        Promise.resolve(this._heights(box, latLon, this._segs)).then((r) => {
            if (!r || seq !== this._seq || g !== this._geo) return;
            // Grid vertices are the first gridCount; skirts keep weight 0.
            dem.set(r.h.subarray(0, gridCount));
            demW.set(r.w.subarray(0, gridCount));
            g.attributes.aDem.needsUpdate = true;
            g.attributes.aDemW.needsUpdate = true;
            this.demState = { z: r.z, valid: r.valid, n: r.n, tiles: r.tiles, loaded: r.loaded, maxM: r.maxM, sources: r.sources ?? null };
            this._light = {
                h: dem.subarray(0, gridCount), w: demW.subarray(0, gridCount), geo: g,
                box: { latMin: fp.latMin, latMax: fp.latMax, lonMin: fp.lonMin, lonSpan: fp.spanLonDeg, segs: this._segs },
            };
            this._lightSun = null;          // new heights: relight at once
            this._drawRivers(this._light);
            this._lightAt = -Infinity;
            document.dispatchEvent(new CustomEvent('earth-terrain-dem', { detail: this.demState }));
        }).catch(() => { /* the global map stands in — never fatal */ });
    }

    /**
     * Recompute slope + cast shadows when the heights are new or the Sun has
     * moved > 0.1° (rate-limited: under time warp the Sun moves every frame).
     * A full pass on the 128-segment mesh is ~7 ms (tests/earth-terrain-light.mjs).
     */
    _tickLight(force = false) {
        const L = this._light;
        if (!L || L.geo !== this._geo) return;
        const sv = this._uniforms.u_sun_dir_obj?.value;
        if (!sv) return;
        const sun = [sv.x, sv.y, sv.z];
        const now = performance.now();
        if (!force && this._lightSun && (!sunMoved(this._lightSun, sun) || now - this._lightAt < LIGHT_MIN_MS)) return;
        const t0 = now;
        try {
            const r = lightAttributes(L.h, L.w, L.box, sun);
            const gA = L.geo.attributes.aDemGrad, sA = L.geo.attributes.aShadow;
            gA.array.set(r.grad); sA.array.set(r.shadow);
            gA.needsUpdate = true; sA.needsUpdate = true;
            this._lightSun = sun; this._lightAt = now;
            this.lightState = {
                sun: r.sun, night: r.night, shaded: r.shaded, lit: r.lit,
                withSlope: r.withSlope, ms: performance.now() - t0,
            };
        } catch (e) {
            this._lightSun = sun; this._lightAt = now;   // the bump shading stands in — never fatal
        }
    }

    _clearRivers() {
        const c = this._riverCanvas;
        if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
        if (this._riverTex) this._riverTex.needsUpdate = true;
    }

    /**
     * Run the drainage model on the new heights and paint its channels into the
     * patch's own texture (canvas top row = the footprint's NORTH edge; the
     * CanvasTexture's flipY puts it at v = 1, where aPatchUv puts north).
     */
    _drawRivers(L) {
        const t0 = performance.now();
        let r;
        try { r = drainageNetwork(L.h, L.w, L.box); } catch (e) { this.riverState = { state: 'error' }; return; }
        const S = RIVER_TEX;
        if (!this._riverCanvas) {
            if (typeof document === 'undefined') return;
            this._riverCanvas = document.createElement('canvas');
            this._riverCanvas.width = this._riverCanvas.height = S;
            this._riverTex = new this._THREE.CanvasTexture(this._riverCanvas);
            this._riverTex.minFilter = this._THREE.LinearMipmapLinearFilter;
            this._uniforms.u_river.value = this._riverTex;
        }
        const ctx = this._riverCanvas.getContext('2d');
        ctx.clearRect(0, 0, S, S);
        ctx.strokeStyle = '#fff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const sg of r.segments) {
            ctx.lineWidth = segmentWidthPx(sg, r.minAreaKm2, S);
            ctx.beginPath();
            ctx.moveTo(sg.a[0] * S, (1 - sg.a[1]) * S);
            ctx.lineTo(sg.b[0] * S, (1 - sg.b[1]) * S);
            ctx.stroke();
        }
        this._riverTex.needsUpdate = true;
        this.riverState = {
            state: r.state, segments: r.segments.length, channelCells: r.channelCells,
            minAreaKm2: r.minAreaKm2 ?? null, maxAreaKm2: r.maxAreaKm2 ?? null,
            resolutionKm: r.resolutionKm ?? null, ms: performance.now() - t0,
        };
    }

    dispose() {
        document.removeEventListener('focus-footprint-change', this._onFootprint);
        this._parent.remove(this._mesh);
        this._geo.dispose();
        this._mat.dispose();
    }
}
