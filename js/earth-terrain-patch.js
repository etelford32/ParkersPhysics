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
import { sunMoved, FINE_SHADOW, fineMarginBytes, FINE_MARGIN_GLSL } from './earth-terrain-light.js';
import { segmentStroke, riverMetresPerPx } from './earth-drainage.js';
import {
    SEGS, PX_PER_CELL, MAX_LEVELS, MORPH_BAND, planClipmap, holeFor, sampleParent,
    inheritMask, viewerUv, sampleLevel,
} from './earth-terrain-lod.js';
import { runTerrainJob } from './earth-terrain-worker.js';
import { DETAIL, DETAIL_GLSL, parentUvAffine } from './earth-terrain-detail.js';
import { SUN_DISC_GLSL } from './climalytix/sun-terrain.js';
import { WC_ALPHA_GLSL } from './worldcover.js';
import { CANOPY_BRDF_GLSL } from './earth-canopy-brdf.js';
import { WATER_DEPTH_GLSL } from './earth-water-depth.js';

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

/** The four skirt edges in vertex-layout order: grid index of the k-th vertex along each. */
const SKIRT_EDGES = (segs) => {
    const nv = segs + 1;
    return [
        (k) => k,                   // i = 0 (the SOUTH edge — rows run south → north)
        (k) => segs * nv + k,       // i = segs (north)
        (k) => k * nv,              // j = 0 (west)
        (k) => k * nv + segs,       // j = segs (east)
    ];
};

/**
 * The triangles of a (segs+1)² grid + its four skirts (the vertex layout buildPatchArrays
 * builds), with an optional HOLE of whole quads cut out — rows [i0, i0+size), cols [j0, j0+size):
 * where the next finer terrain ring sits (js/earth-terrain-lod.js holeFor). The hole's edge lies
 * on this grid's lines, so what is left meets the finer ring along whole grid edges.
 */
export function gridIndex(segs, hole = null) {
    const nv = segs + 1, gCount = nv * nv, index = [];
    for (let i = 0; i < segs; i++) {
        for (let j = 0; j < segs; j++) {
            if (hole && i >= hole.i0 && i < hole.i0 + hole.size && j >= hole.j0 && j < hole.j0 + hole.size) continue;
            const a = i*nv + j, b = i*nv + j+1, c = (i+1)*nv + j, d = (i+1)*nv + j+1;
            index.push(a, c, b,  b, c, d);
        }
    }
    let sBase = gCount;
    for (const edgeIdx of SKIRT_EDGES(segs)) {
        for (let k = 0; k < segs; k++) {
            const g0 = edgeIdx(k), g1 = edgeIdx(k + 1), s0 = sBase + k, s1 = sBase + k + 1;
            index.push(g0, s0, g1,  g1, s0, s1);
        }
        sBase += nv;
    }
    return new Uint32Array(index);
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
    // ── Perimeter skirt ─────────────────────────────────────────────────────
    // For each edge, duplicate its grid vertices (skirt=1); gridIndex stitches a
    // wall of quads between the edge and its twins. The shader pushes skirt verts
    // inward so the wall drops below the globe, hiding the step at the boundary.
    let sBase = gCount;
    for (const edgeIdx of SKIRT_EDGES(segs)) {
        for (let k = 0; k < nv; k++) {
            const gi = edgeIdx(k), vi = sBase + k;
            put(vi, [positions[gi*3], positions[gi*3+1], positions[gi*3+2]], true);
            patchUv[2 * vi] = patchUv[2 * gi]; patchUv[2 * vi + 1] = patchUv[2 * gi + 1];
        }
        sBase += nv;
    }
    const index = gridIndex(segs, null);

    return {
        positions, normals, skirt, latLon, patchUv, gridCount: gCount,
        index,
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
attribute float aSunMargin;        // Sun altitude − the terrain's horizon toward it (deg; plan 4.2)
attribute vec2  aPatchUv;          // (east, north) 0→1 over the ring — the drainage texture's address
attribute float aBathy;            // sea-floor depth under drawn sea level (m, 0 = land / unknown) — plan 3.4
attribute vec2  aSkyView;          // (sky-view factor, the parent ring's) — js/earth-terrain-light.js skyViewRings
// THE NESTED RINGS (js/earth-terrain-lod.js): near its outer edge a ring blends into the ring
// outside it, so the two meet with no crack. aDemC / aDemGradC are the PARENT ring's height
// (+ weight) and slope read at this vertex (sampleParent: exact at shared vertices, linear along
// the parent's grid lines); u_morph = (viewer u, viewer v, 1 if this ring has a parent).
attribute vec2  aDemC;
attribute vec3  aDemGradC;
uniform vec3 u_morph;
uniform vec2 u_morph_cfg;
uniform vec3 u_center;             // the ring's centre vertex; position is an OFFSET from it (RTC)          // (cells per side, blend band in cells)

varying vec2  vPatchUv;
varying float vBathy;
varying float vSkyView;            // the share of the sky the terrain leaves this ground (plan 4.2)
varying float vMorph;              // the morph alpha, for the per-pixel detail slope's blend (EARTH_FRAG)
varying vec3  vTEastW;             // world east / north tangents of this vertex's frame
varying vec3  vTNorthW;

varying vec3  vDemN;
varying float vDemGW;
varying float vTerrShadow;
varying float vSunMargin;
varying vec3 vNormalLocal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

const float EARTH_RADIUS_M = 6371000.0;

void main() {
    // position is relative to the ring's centre (RTC — see _setGeometry); the globe point is
    // u_center + position, used here only as a DIRECTION.
    vec3 gp  = u_center + position;
    vec3 dir = normalize(gp);
    vNormalLocal = dir;
    vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);

    vec2  uv    = normalToUV(dir);
    float ocean = texture2D(u_specular, uv).r;

    // Base: the global relief map in metres (land only).
    float metres = texture2D(u_topology, uv).r * u_topo_m * (1.0 - ocean);
    float baseM  = metres;
    // The real elevation wherever this vertex has it. Bathymetry is not drawn:
    // the ocean's surface is sea level.
    metres = mix(metres, max(0.0, aDem), aDemW);
    // Blend toward the parent ring: 0 inside, 1 on this ring's own edge (always — the edge is
    // what must meet the parent), rising over the band next to the edge (morphAlpha's twin). The
    // band is measured from the RING'S CENTRE, not the viewer: rings lag and lead the camera
    // (plan 3.2/3.3), and a viewer-centred band collapsed on the side nearer the camera.
    float edge  = min(min(aPatchUv.x, aPatchUv.y), min(1.0 - aPatchUv.x, 1.0 - aPatchUv.y)) < 1e-6 ? 1.0 : 0.0;
    float dCell = max(abs(aPatchUv.x - 0.5), abs(aPatchUv.y - 0.5)) * u_morph_cfg.x;
    float alpha = u_morph.z * max(edge, clamp((dCell - (0.5 * u_morph_cfg.x - 2.0 - u_morph_cfg.y)) / u_morph_cfg.y, 0.0, 1.0));
    metres = mix(metres, mix(baseM, max(0.0, aDemC.x), aDemC.y), alpha);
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
    vec3  grad  = mix(aDemGrad, aDemGradC, alpha);
    vec3  nLoc  = normalize(dir - grad.x * tEast - grad.y * tNorth);
    vDemN       = normalize((modelMatrix * vec4(nLoc, 0.0)).xyz);
    vDemGW      = grad.z * (1.0 - aSkirt);
    vTerrShadow = aShadow * (1.0 - aSkirt);
    vSunMargin  = mix(aSunMargin, 90.0, aSkirt);   // a skirt is never shaded
    vPatchUv    = aPatchUv;
    vBathy      = aBathy * (1.0 - aSkirt);
    vSkyView    = mix(mix(aSkyView.x, aSkyView.y, alpha), 1.0, aSkirt);
    vMorph      = alpha;
    vTEastW     = (modelMatrix * vec4(tEast, 0.0)).xyz;
    vTNorthW    = (modelMatrix * vec4(tNorth, 0.0)).xyz;

    // (u_center + position)(1 + disp) − u_center, without ever forming the ~1 R sum the
    // model-view product would have to cancel.
    vec3 dpos = position + gp * disp;
    vWorldPos = (modelMatrix * vec4(dpos, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(dpos, 1.0);
}
`;


/** Inline stand-in for the worker (no Worker, or it failed): the same functions, same results. */
const inlineJobs = { run: (job) => Promise.resolve().then(() => runTerrainJob(job).result) };

/** Ground metres of one cell of a ring, the coarser axis (what the mesh resolves there). */
function ringCellM(l) {
    const midLat = (l.latMin + l.latMax) / 2;
    return Math.max(l.cellLat, l.cellLon * Math.cos(midLat * DEG)) * 111_195;
}

/**
 * Runtime driver: the NESTED RINGS (js/earth-terrain-lod.js). Up to MAX_LEVELS meshes of
 * (segs+1)² vertices, the finest under the camera and each next one twice as coarse and twice
 * as wide, out to the horizon. Each ring cuts a hole of whole quads where the next finer one
 * sits (gridIndex) and morphs its outer band to the ring outside it (TERRAIN_VERT), so the rings
 * meet with no crack. Each ring reads its own elevation (heightSource, its own channel so the
 * rings' tile requests never cancel each other) at a tile zoom matched to its own cell.
 *
 * Re-layout is GENERATIONAL: when the camera moves far enough that a ring re-snaps (whole cells,
 * on the same lattice), the rings that change are rebuilt off screen and swapped in TOGETHER
 * once all of their heights have landed — so a hole and the ring that fills it always change in
 * the same frame. The first layout (nothing on screen yet) is drawn at once on the global relief
 * map and each ring takes its heights as they land. One generation in flight at a time.
 *
 * Light and drainage run per ring, coarse → fine, in a Worker (js/earth-terrain-worker.js;
 * inline when no Worker can be made — the same functions): each ring hands the next its
 * outside shadow and the water it routes across the next ring's edge.
 *
 * Events consumed: 'focus-footprint-change' (document) — the switch on/off by zoom and the first
 * layout; every frame a ring is drawn re-checks the layout against the camera. Never throws into
 * the page: a failure hides the terrain and leaves the globe untouched.
 */
export class EarthTerrainPatch {
    constructor({
        THREE, earthMesh, earthUniforms, fragmentShader,
        segs = SEGS, activateSpanDeg = 18, maxLevels = MAX_LEVELS, pxPerCell = PX_PER_CELL,
        exaggeration = 1, skirtDepth = 0.02,
        heightSource = null, light = true, rivers = true, worker = true, detail = true, rtc = true,
        lead = true, softShadow = true, ao = true, fineShadow = true,
    }) {
        this._rtc = !!rtc;
        this._lead = !!lead;              // rings lead a low view (plan 3.3); false = camera-centred, the A/B                 // positions relative to each ring's centre (false = the A/B)
        this._THREE   = THREE;
        this._parent  = earthMesh;
        this._earthUniforms = earthUniforms;
        this._frag    = fragmentShader;
        this._segs    = segs;
        this._activate = activateSpanDeg;
        this._maxLevels = maxLevels;
        this._pxPerCell = pxPerCell;
        this._enabled = false;
        this._active  = false;           // enabled AND zoomed in past activateSpanDeg
        this._fp      = null;
        this._heights = heightSource;    // (box, latLon, segs, { channel }) → Promise<{h, w, …}|null>
        this._plan    = null;            // last plan laid out (its rings are on screen or in flight)
        this._gen     = null;            // the generation in flight
        this._genId   = 0;
        this._topo    = 0;               // bumps on every swap — async passes check it
        this._frameId = -1;
        this._checkAt = 0;
        this.demState = null;
        this.lightState = null;
        this.riverState = null;
        this._lightSun = null;
        this._lightAt = -Infinity;
        this._lightDirty = false;
        this._lightBusy = false;
        this._drainDirty = false;
        this._drainBusy = false;
        this._skyDirty = false;
        this._skyBusy = false;
        this.skyViewState = null;
        this._detailOn = !!detail;     // the per-pixel detail slope (js/earth-terrain-detail.js)
        this._detailBusy = false;
        this.detailState = null;

        this._shared = {
            u_terrain_exag:  { value: exaggeration },
            u_topo_m:        { value: TOPO_M_PER_UNIT },
            u_terrain_skirt: { value: skirtDepth },
            u_terrain_light: { value: light ? 1 : 0 },
            u_soft_shadow:   { value: softShadow ? 1 : 0 },
            u_river_on:      { value: rivers ? 1 : 0 },
            u_wc_on:         { value: 1 },     // ESA WorldCover water from the detail texture's alpha (plan 4.4)
            u_mat_on:        { value: 1 },     // the canopy / snow BRDF from WorldCover (plan 4.4 slice 2)
            u_bathy_on:      { value: 1 },     // the view through the water by its depth (plan 3.4)
            u_ao_on:         { value: ao ? 1 : 0 },   // the sky the terrain leaves (plan 4.2 sky view)
            u_fine_shd_on:   { value: fineShadow ? 1 : 0 },   // shadows on the detail grid (plan 4.2 slice 3)
        };
        this._slots = [];
        for (let k = 0; k < maxLevels; k++) this._slots.push(this._makeSlot(k));

        this._jobs = inlineJobs;
        if (worker && typeof Worker !== 'undefined') {
            try { this._jobs = this._startWorker(); } catch (e) { this._jobs = inlineJobs; }
            // The sky-view pass (~2 s for seven rings) gets a worker of its OWN, so it never
            // queues the Sun's shadows behind it; with no worker it is not run at all (open sky)
            // — two seconds on the page's thread is a freeze, not a feature.
            try { this._skyJobs = this._startWorker(); } catch (e) { this._skyJobs = null; }
        }

        this._onFootprint = this._onFootprint.bind(this);
        document.addEventListener('focus-footprint-change', this._onFootprint);
    }

    _makeSlot(k) {
        const THREE = this._THREE;
        const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true;
        const uniforms = Object.assign({}, this._earthUniforms, this._shared, {
            u_river:     { value: blank },
            u_morph:     { value: new THREE.Vector3(0.5, 0.5, 0) },
            u_center:    { value: new THREE.Vector3(0, 0, 0) },   // this ring's centre vertex (positions are offsets from it)
            u_morph_cfg: { value: new THREE.Vector2(this._segs, MORPH_BAND * this._segs / SEGS) },
            u_tdet:       { value: blank },
            u_tdet_cells: { value: 1 },
            u_tdet_on:    { value: 0 },
            u_tdet_p:     { value: blank },
            u_tdet_pcells: { value: 1 },
            u_tdet_pa:    { value: new THREE.Vector4(1, 1, 0, 0) },
            u_tdet_pon:   { value: 0 },
            u_tmat:       { value: blank },     // this ring's tree / snow fractions (R, G)
            u_tmat_has:   { value: 0 },
            u_tshd_on:    { value: 0 },         // B/A of u_tmat hold this ring's fine shadow margin
        });
        const mat = new THREE.ShaderMaterial({
            vertexShader:   TERRAIN_VERT,
            // The composed EARTH_FRAG, verbatim, plus the one define that turns
            // on its terrain-light hook (normal + cast shadow) for this mesh only.
            fragmentShader: '#define EARTH_TERRAIN_DEM\n' + this._detailFrag(),
            extensions:     { derivatives: true },
            uniforms,
            side:           THREE.DoubleSide,   // skirt wall + winding-agnostic (blind-safe)
            polygonOffset:  true,               // sit just above the coincident globe
            polygonOffsetFactor: -1,
            polygonOffsetUnits:  -1,
        });
        const geo = new THREE.BufferGeometry();
        const mesh = new THREE.Mesh(geo, mat);
        // Drawn BEFORE the globe: opaque, wins the depth test over the sphere beneath, so the
        // GPU's early depth test rejects the globe's fragments under it (2026-12).
        mesh.renderOrder = -1;
        mesh.frustumCulled = false;             // displaced verts exceed the base bounds
        mesh.visible = false;
        mesh.onBeforeRender = (renderer, scene, camera) => this._frame(renderer, camera);
        this._parent.add(mesh);
        return {
            k, mesh, geo, mat, uniforms, plan: null, latLon: null, gridCount: 0, hole: undefined,
            dem: null, landed: false, light: null, inherited: null, drain: null,
            riverCanvas: null, riverTex: null, blank,
            detailTex: null, detailFor: null, detailWant: null,
        };
    }

    /** EARTH_FRAG with the detail lookup (DETAIL_GLSL, one copy) placed inside its terrain hook. */
    _detailFrag() {
        const anchor = 'const vec3 RIVER_ALBEDO';
        if (!this._frag.includes(anchor)) throw new Error('EARTH_FRAG terrain hook moved: the detail lookup has no anchor');
        return this._frag.replace(anchor, DETAIL_GLSL + SUN_DISC_GLSL + WC_ALPHA_GLSL + CANOPY_BRDF_GLSL + WATER_DEPTH_GLSL + FINE_MARGIN_GLSL + anchor);
    }

    _startWorker() {
        const w = new Worker(new URL('./earth-terrain-worker.js', import.meta.url), { type: 'module' });
        const waiting = new Map();
        let seq = 0, dead = false;
        const fail = () => {
            dead = true;
            for (const [, p] of waiting) inlineJobs.run(p.job).then(p.resolve, p.reject);
            waiting.clear();
        };
        w.onmessage = (ev) => {
            const p = waiting.get(ev.data.id);
            if (!p) return;
            waiting.delete(ev.data.id);
            if (ev.data.error) p.reject(new Error(ev.data.error)); else p.resolve(ev.data.result);
        };
        w.onerror = fail;
        (this._workers ||= []).push(w);
        return {
            run: (job) => dead ? inlineJobs.run(job) : new Promise((resolve, reject) => {
                const id = ++seq;
                waiting.set(id, { job, resolve, reject });
                w.postMessage({ id, job });
            }),
        };
    }

    // ── public API (earth.html + the gates) ─────────────────────────────────
    setEnabled(on) {
        this._enabled = !!on;
        if (!this._enabled) { this._deactivate(); return; }
        if (this._fp) this._onFootprint({ detail: this._fp });
    }
    setExaggeration(v) { this._shared.u_terrain_exag.value = v; }
    /** DEM normal + cast shadows on (1) or the globe's bump shading (0) — the A/B. */
    setLightEnabled(on) { this._shared.u_terrain_light.value = on ? 1 : 0; }
    /** Soft per-pixel shadows (plan 4.2) on/off — off is the 0/1 per-vertex mask, the A/B. */
    setSoftShadow(on) { this._shared.u_soft_shadow.value = on ? 1 : 0; }
    get softShadow() { return this._shared.u_soft_shadow.value > 0.5; }
    get lightEnabled() { return this._shared.u_terrain_light.value > 0.5; }
    /** Modelled drainage drawn (1) or not (0) — the A/B. */
    setRiversEnabled(on) { this._shared.u_river_on.value = on ? 1 : 0; }
    get riversEnabled() { return this._shared.u_river_on.value > 0.5; }
    /** WorldCover's 10 m water mask drawn (1) or the globe's own mask alone (0) — the A/B. */
    setLandcoverEnabled(on) { this._shared.u_wc_on.value = on ? 1 : 0; }
    get landcoverEnabled() { return this._shared.u_wc_on.value > 0.5; }
    /** Forest / snow scattering (the canopy BRDF, plan 4.4 slice 2) on (1) or Lambert (0) — the A/B. */
    setMaterialsEnabled(on) { this._shared.u_mat_on.value = on ? 1 : 0; }
    get materialsEnabled() { return this._shared.u_mat_on.value > 0.5; }
    /** The water's look by its depth (plan 3.4) on (1) or as published at every angle (0) — the A/B. */
    setBathymetryEnabled(on) { this._shared.u_bathy_on.value = on ? 1 : 0; }
    get bathymetryEnabled() { return this._shared.u_bathy_on.value > 0.5; }
    get exaggeration() { return this._shared.u_terrain_exag.value; }
    /**
     * The real ground (metres above sea level, bathymetry not drawn) at (lat, lon), as the mesh
     * draws it: the FINEST ring on screen that holds the point and has its elevation there,
     * bilinear between that ring's vertices (sampleLevel). Null where no ring knows the height —
     * the caller keeps its own floor and never invents one. The drawn height is this × the
     * exaggeration. Inside a ring's morph band the drawn surface blends toward the parent; the
     * camera stands at its finest ring's centre, where the blend is 0.
     */
    groundHeightAt(latDeg, lonDeg) {
        if (!this._active) return null;
        for (const s of this._slots) {
            if (!s.plan || !s.mesh.visible || !s.groundM) continue;
            const m = sampleLevel(s.groundM, s.dem.w, s.plan, latDeg, lonDeg);
            if (m != null) return { m, k: s.k, cellM: ringCellM(s.plan) };
        }
        return null;
    }
    get visible() { return this._slots.some((s) => s.mesh.visible); }
    get segs() { return this._segs; }
    /** No re-layout in flight and every ring on screen has had its elevation answer. */
    get settled() { return this._active && !this._gen && this._slots.some((s) => s.plan) && this._slots.every((s) => !s.plan || s.landed); }
    /** The rings on screen, finest first: what each resolves and where its heights came from. */
    /** How the current plan leads the view: { lead, heading } (plan 3.3), or null. */
    get leadState() { return this._plan ? { lead: this._plan.lead, heading: this._plan.heading, enabled: this._lead } : null; }

    get levels() {
        return this._slots.filter((s) => s.plan).map((s) => ({
            k: s.k, cellM: ringCellM(s.plan), cellLat: s.plan.cellLat, halfSpanKm: s.plan.segs / 2 * s.plan.cellLat * 111.195,
            z: s.dem?.z ?? null, valid: s.dem?.valid ?? 0, n: s.gridCount, sources: s.dem?.sources ?? null,
            maxM: s.dem?.maxM ?? null, lonMin: s.plan.lonMin, lonSpan: s.plan.lonSpan,
            latMin: s.plan.latMin, latMax: s.plan.latMax,
            hole: !!s.hole,
        }));
    }
    /** Finest cell under the camera (coarser of mesh cell and tile pixel), the reach, the ring count. */
    get resolution() {
        const on = this._slots.filter((s) => s.plan);
        if (!on.length) return null;
        const f = on[0], c = on[on.length - 1];
        const cosLat = Math.cos((f.plan.latMin + f.plan.latMax) / 2 * DEG);
        const tileM = f.dem?.z != null ? 40_075_016 / (256 * 2 ** f.dem.z) * cosLat : null;
        // The LIGHT resolves the detail texel (half a cell) where the texture is drawn — never
        // finer than the elevation tile's own pixel; the GEOMETRY stays the mesh's.
        const texelM = f.detailTex && this._detailOn ? ringCellM(f.plan) / DETAIL : null;
        return {
            nearM: Math.max(ringCellM(f.plan), tileM ?? 0), meshM: ringCellM(f.plan), tileM,
            shadeM: Math.max(texelM ?? ringCellM(f.plan), tileM ?? 0), detail: texelM != null,
            reachKm: c.plan.segs / 2 * c.plan.cellLat * 111.195, levels: on.length,
        };
    }

    /** Where real heights come from (js/earth-dem-inset.js EarthDemSource.heightsFor). */
    setHeightSource(fn) {
        this._heights = fn;
        if (this._active) { this._dropLayout(); this._relayoutFrom(this._fp); }
    }

    // ── layout ──────────────────────────────────────────────────────────────
    _onFootprint(ev) {
        const fp = ev.detail;
        this._fp = fp;
        if (!this._enabled || !fp || fp.spanLatDeg > this._activate) { this._deactivate(); return; }
        this._active = true;
        try { this._relayoutFrom(fp); } catch (e) { this._deactivate(); }
    }

    _deactivate() {
        this._active = false;
        this._dropLayout();
    }

    _dropLayout() {
        this._genId++; this._gen = null; this._plan = null;
        for (const s of this._slots) {
            s.mesh.visible = false; s.plan = null; s.dem = null; s.landed = false;
            s.light = null; s.inherited = null; s.drain = null; s.hole = undefined;
            this._clearDetail(s);
        }
        this.demState = null; this.lightState = null; this.riverState = null; this.detailState = null;
        this._topo++;
    }

    _relayoutFrom(fp) {
        if (!fp) return;
        const altKm = Math.max(0.5, (fp.distance - 1) * 6371.0088);
        this._relayout(fp.centerLat, fp.centerLon, altKm, this._camFov ?? 40, this._viewH ?? 900);
    }

    _relayout(lat, lon, altKm, fovDeg, heightPx, reachAltKm = null, headingDeg = null, pitchDownDeg = null) {
        if (!this._active) return;
        if (this._gen) { this._pendingView = [lat, lon, altKm, fovDeg, heightPx, reachAltKm, headingDeg, pitchDownDeg]; return; }
        const plan = planClipmap({
            lat, lon, altKm, fovDeg, heightPx, segs: this._segs, reachAltKm,
            headingDeg, pitchDownDeg: this._lead ? pitchDownDeg : null,
            pxPerCell: this._pxPerCell, maxLevels: this._maxLevels, prev: this._plan,
        });
        if (!plan.levels.length) { this._dropLayout(); return; }
        const changed = plan.levels.filter((l) => this._slots[l.k].plan?.key !== l.key);
        const extra = this._slots.some((s) => s.plan && s.k >= plan.levels.length);
        this._plan = plan;
        if (!changed.length && !extra) return;

        const immediate = !this._slots.some((s) => s.plan);
        const gen = { id: ++this._genId, plan, immediate, items: new Map(), left: changed.length, t0: performance.now() };
        this._gen = gen;
        if (!changed.length) { this._finishGen(gen); return; }
        // Finest first: the shared tile store serves the NEWEST request first, so the coarse
        // rings (few tiles, the whole view) land first.
        for (const l of changed) {
            const arrays = buildPatchArrays({ latMin: l.latMin, latMax: l.latMax, lonMinDeg: l.lonMin, lonSpanDeg: l.lonSpan, segs: l.segs });
            gen.items.set(l.k, { l, arrays, res: null, done: false });
        }
        if (immediate) { this._swapAll(gen); }
        for (const l of changed) this._fetch(gen, l);
        // A generation never waits forever on a stuck tile: after 20 s it lands with what it has.
        setTimeout(() => { if (this._gen === gen) this._finishGen(gen); }, 20_000);
    }

    _fetch(gen, l) {
        const it = gen.items.get(l.k);
        const box = { north: Math.min(84.5, l.latMax), south: Math.max(-84.5, l.latMin), west: l.lonMin, east: l.lonMin + l.lonSpan };
        const p = this._heights ? Promise.resolve(this._heights(box, it.arrays.latLon, l.segs, { channel: `ring${l.k}` })) : Promise.resolve(null);
        p.catch(() => null).then((r) => {
            if (it.done) return;
            it.res = r || null; it.done = true; gen.left--;
            const s = this._slots[l.k];
            if (this._gen === gen) {
                if (gen.immediate && s.plan?.key === l.key) { this._applyHeights(s, it.res); this._afterChange(); }
                if (gen.left <= 0) this._finishGen(gen);
            } else if (r && s.plan?.key === l.key && !s.landed) {
                // Landed after its generation gave up waiting: the ring is still on screen, take it.
                // (A null here is a request a NEWER generation superseded — it says nothing about
                // the ground, so it must never mark the ring as "no elevation".)
                this._applyHeights(s, it.res); this._afterChange();
            }
        });
    }

    _finishGen(gen) {
        if (this._gen !== gen) return;
        if (!gen.immediate) this._swapAll(gen);
        this._gen = null;
        this._afterChange();
        const v = this._pendingView; this._pendingView = null;
        if (v) this._relayout(...v);
    }

    /** Put a generation's rings on screen together, with their holes and morph targets. */
    _swapAll(gen) {
        const n = gen.plan.levels.length;
        for (const s of this._slots) if (s.k >= n && s.plan) { s.plan = null; s.mesh.visible = false; s.dem = null; s.light = null; s.drain = null; s.inherited = null; this._clearDetail(s); }
        for (const [, it] of gen.items) {
            const s = this._slots[it.l.k];
            this._setGeometry(s, it.l, it.arrays);
            if (it.done) this._applyHeights(s, it.res);
        }
        this._topo++;
    }

    _setGeometry(s, l, arrays) {
        const THREE = this._THREE;
        const { normals, skirt, latLon, patchUv, gridCount } = arrays;
        // RELATIVE TO CENTRE (plan item 1.5): float32 holds a position on the unit globe to
        // ~6e-8 R = 0.38 m, and the GPU's model-view product cancels a ~1 R translation against
        // ~1 R positions — that rounding moved the ground by up to a pixel per frame close in.
        // The ring's vertices are stored as offsets from its centre vertex (small, exact to
        // millimetres) and the centre rides the mesh's own position, which three composes with
        // the view matrix in float64 on the CPU. TERRAIN_VERT gets the centre back as u_center
        // only where it needs a DIRECTION (normals, map lookups), never for the final position.
        const nvC = l.segs + 1, ci = (l.segs >> 1) * nvC + (l.segs >> 1);
        const cx = this._rtc ? arrays.positions[3 * ci] : 0, cy = this._rtc ? arrays.positions[3 * ci + 1] : 0, cz = this._rtc ? arrays.positions[3 * ci + 2] : 0;
        const positions = new Float32Array(arrays.positions.length);
        for (let q = 0; q < positions.length; q += 3) {
            positions[q] = arrays.positions[q] - cx; positions[q + 1] = arrays.positions[q + 1] - cy; positions[q + 2] = arrays.positions[q + 2] - cz;
        }
        s.mesh.position.set(cx, cy, cz);
        s.uniforms.u_center.value.set(cx, cy, cz);
        const g = new THREE.BufferGeometry();
        const n = positions.length / 3;
        g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        g.setAttribute('normal',   new THREE.BufferAttribute(normals, 3));
        g.setAttribute('aSkirt',   new THREE.BufferAttribute(skirt, 1));
        g.setAttribute('aPatchUv', new THREE.BufferAttribute(patchUv, 2));
        g.setAttribute('aDem',     new THREE.BufferAttribute(new Float32Array(n), 1));
        g.setAttribute('aDemW',    new THREE.BufferAttribute(new Float32Array(n), 1));
        g.setAttribute('aDemC',    new THREE.BufferAttribute(new Float32Array(n * 2), 2));
        g.setAttribute('aDemGrad', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        g.setAttribute('aDemGradC', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        g.setAttribute('aShadow',  new THREE.BufferAttribute(new Float32Array(n), 1));
        g.setAttribute('aSunMargin', new THREE.BufferAttribute(new Float32Array(n).fill(90), 1));
        g.setAttribute('aBathy',   new THREE.BufferAttribute(new Float32Array(n), 1));
        g.setAttribute('aSkyView', new THREE.BufferAttribute(new Float32Array(2 * n).fill(1), 2));
        g.setIndex(new THREE.BufferAttribute(gridIndex(l.segs, null), 1));
        const old = s.geo;
        s.mesh.geometry = g; s.geo = g;
        old?.dispose();
        s.plan = l; s.latLon = latLon; s.gridCount = gridCount; s.hole = undefined;
        s.dem = null; s.groundM = null; s.landed = false; s.light = null; s.inherited = null; s.drain = null;
        this._clearRivers(s);
        this._clearDetail(s);
        s.mesh.visible = this._active;
    }

    _applyHeights(s, r) {
        s.landed = true;
        if (!r) { s.dem = null; s.groundM = null; return; }
        const n = s.gridCount;
        const h = Float32Array.from(r.h.subarray(0, n)), w = Float32Array.from(r.w.subarray(0, n));
        s.geo.attributes.aDem.array.set(h); s.geo.attributes.aDemW.array.set(w);
        s.geo.attributes.aDem.needsUpdate = true; s.geo.attributes.aDemW.needsUpdate = true;
        // New ground, open sky until skyViewRings lands for it (never the previous ground's AO).
        s.geo.attributes.aSkyView.array.fill(1); s.geo.attributes.aSkyView.needsUpdate = true;
        // What the mesh draws as ground: max(0, h) per vertex (bathymetry is not drawn), for the
        // camera's floor (groundHeightAt).
        s.groundM = new Float32Array(n);
        for (let q = 0; q < n; q++) s.groundM[q] = h[q] > 0 ? h[q] : 0;
        s.dem = { h, w, z: r.z, valid: r.valid, n: r.n, tiles: r.tiles, loaded: r.loaded, maxM: r.maxM, sources: r.sources ?? null };
        s.detailWant = r.detailTiles ? { dem: s.dem, tiles: r.detailTiles } : null;
        // LAND COVER (plan 4.4): its tiles load beside the heights and are never awaited by the
        // mesh. When they land after this ring's detail pass already ran without them, run it
        // again (once) so the water mask reaches the texture.
        // THE SEA FLOOR (plan 3.4): depths land later, from coarser tiles; the mesh never waits.
        s.bathy = null;
        if (r.bathymetry && typeof r.bathymetry.then === 'function') {
            const dem = s.dem, geo = s.geo;
            r.bathymetry.then((b) => {
                if (s.dem !== dem || s.geo !== geo || !b) return;
                const A = geo.attributes.aBathy;
                A.array.set(b.depth.subarray(0, Math.min(b.depth.length, n)));
                A.needsUpdate = true;
                s.bathy = { z: b.z, wet: b.wet, deep: b.deep, n: b.n };
                this._summariseBathy();
            }, () => {});
        }
        this._summariseBathy();
        if (r.landcover && typeof r.landcover.then === 'function') {
            const dem = s.dem;
            r.landcover.then(() => {
                if (s.dem !== dem) return;
                s.landcoverReady = dem;
                if (s.detailFor === dem && !s.detailInfo?.landcover) { s.detailFor = null; this._runDetail(); }
            }, () => {});
        }
    }

    /** After any swap or landing: holes, morph targets, the aggregate DEM summary, and new passes. */
    _afterChange() {
        const on = this._slots.filter((s) => s.plan);
        for (let i = 0; i < on.length; i++) {
            const s = on[i], child = on[i - 1] && on[i - 1].k === s.k - 1 ? on[i - 1] : null;
            const parent = on[i + 1] && on[i + 1].k === s.k + 1 ? on[i + 1] : null;
            const hole = child ? holeFor(s.plan, child.plan) : null;
            const hk = hole ? `${hole.i0},${hole.j0},${hole.size}` : '';
            if (s.hole !== hk) { s.geo.setIndex(new this._THREE.BufferAttribute(gridIndex(s.plan.segs, hole), 1)); s.hole = hk; }
            s.uniforms.u_morph.value.z = parent && holeFor(parent.plan, s.plan) ? 1 : 0;
            this._morphTargets(s, parent);
        }
        this._summariseDem(on);
        this._topo++;
        this._lightDirty = true; this._drainDirty = true; this._skyDirty = true;
        this._runDrain();
        this._runSky();
        this._syncDetail();
        this._runDetail();
    }

    // ── detail: each ring's slope at twice its mesh resolution, drawn per pixel ──────────────
    /** One ring at a time, FINEST first (it is what the camera stands on); in the worker. */
    _runDetail() {
        if (this._detailBusy || !this._detailOn) return;
        const s = this._slots.find((x) => x.plan && x.dem && x.detailWant && x.detailWant.dem === x.dem && x.detailFor !== x.dem);
        if (!s) return;
        const want = s.detailWant, plan = s.plan;
        let tiles;
        try { tiles = want.tiles(); } catch (e) { s.detailWant = null; return; }
        this._detailBusy = true;
        const t0 = performance.now();
        this._jobs.run({ kind: 'detail', box: this._box(plan), tiles }).then((res) => {
            this._detailBusy = false;
            if (s.plan !== plan || s.dem !== want.dem) { this._runDetail(); return; }
            s.detailFor = want.dem;
            if (res.valid) this._setDetailTexture(s, res);
            this._detailMs = performance.now() - t0;
            this._syncDetail();
            this._runDetail();
        }).catch(() => { this._detailBusy = false; s.detailWant = null; this._runDetail(); });
    }

    _setDetailTexture(s, res) {
        const THREE = this._THREE;
        const tex = new THREE.DataTexture(res.tex, res.size, res.size, THREE.RGBAFormat, THREE.HalfFloatType);
        tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false; tex.flipY = false;
        tex.needsUpdate = true;
        s.detailTex?.dispose();
        s.detailTex = tex; s.detailCells = res.cells;
        s.matTex?.dispose(); s.matTex = null;
        // ALWAYS a material texture now: R/G the canopy (zero without land cover — u_tmat_has says
        // whether there is any), B/A the fine shadow margin the light pass writes (plan 4.2 slice 3).
        s.matHas = !!res.mat; s.fineOn = false;
        s.fineDem = res.h ? { h: res.h, w: res.w, box: res.box, dem: s.detailFor } : null;
        {
            const m = new THREE.DataTexture(res.mat || new Uint8Array(res.size * res.size * 4), res.size, res.size, THREE.RGBAFormat, THREE.UnsignedByteType);
            m.minFilter = THREE.LinearFilter; m.magFilter = THREE.LinearFilter;
            m.wrapS = m.wrapT = THREE.ClampToEdgeWrapping;
            m.generateMipmaps = false; m.flipY = false;
            m.needsUpdate = true;
            s.matTex = m;
        }
        s.detailInfo = { valid: res.valid, n: res.n, withSlope: res.withSlope, landcover: res.landcover ?? null };
        if (s.k < FINE_SHADOW.rings) this._lightDirty = true;      // march its shadow on the new grid
    }

    _clearDetail(s) {
        s.detailTex?.dispose(); s.matTex?.dispose(); s.matTex = null; s.matHas = false; s.fineOn = false; s.fineDem = null;
        s.detailTex = null; s.detailFor = null; s.detailWant = null; s.detailInfo = null;
    }

    /** Each ring's own texture and its PARENT's (the blend in the morph band), and the summary. */
    _syncDetail() {
        let rings = 0, finest = null;
        for (const s of this._slots) {
            const U = s.uniforms;
            const has = !!(s.plan && s.detailTex);
            U.u_tdet.value = has ? s.detailTex : s.blank;
            U.u_tdet_cells.value = has ? s.detailCells : 1;
            U.u_tdet_on.value = has && this._detailOn ? 1 : 0;
            U.u_tmat.value = has && s.matTex ? s.matTex : s.blank;
            U.u_tmat_has.value = has && s.matTex && s.matHas && this._detailOn ? 1 : 0;
            U.u_tshd_on.value = has && s.matTex && s.fineOn && this._detailOn ? 1 : 0;
            const parent = this._slots[s.k + 1];
            const link = has && parent?.plan && parent.detailTex && holeFor(parent.plan, s.plan);
            U.u_tdet_p.value = link ? parent.detailTex : s.blank;
            U.u_tdet_pcells.value = link ? parent.detailCells : 1;
            U.u_tdet_pon.value = link ? 1 : 0;
            if (link) U.u_tdet_pa.value.fromArray(parentUvAffine(parent.plan, s.plan));
            if (has) { rings++; if (!finest) finest = s; }
        }
        const on = this._slots.filter((s) => s.plan).length;
        this.detailState = finest ? {
            rings, of: on, on: this._detailOn,
            texelM: ringCellM(finest.plan) / DETAIL, cells: finest.detailCells,
            withSlope: finest.detailInfo?.withSlope ?? 0, n: finest.detailInfo?.n ?? 0,
            landcover: finest.detailInfo?.landcover ?? null,
            ms: this._detailMs ?? null,
        } : (on ? { rings: 0, of: on, on: this._detailOn } : null);
    }

    /** The A/B: per-pixel detail slope on (default) or the per-vertex slope alone. */
    setDetailEnabled(on) { this._detailOn = !!on; this._syncDetail(); if (on) this._runDetail(); }

    _morphTargets(s, parent) {
        const n = s.gridCount, C = s.geo.attributes.aDemC;
        C.array.fill(0);
        if (parent?.dem && holeFor(parent.plan, s.plan)) {
            const { v, w } = sampleParent(parent.dem.h, parent.plan, s.plan, { weights: parent.dem.w });
            for (let q = 0; q < n; q++) { C.array[2 * q] = v[q]; C.array[2 * q + 1] = w[q]; }
        }
        C.needsUpdate = true;
    }

    /** The finest ring with depths, for the LOD readout and the gates. */
    _summariseBathy() {
        const s = this._slots.find((x) => x.plan && x.bathy);
        this.bathyState = s ? { ...s.bathy, ring: s.k, on: this.bathymetryEnabled } : null;
    }

    _summariseDem(on) {
        const prev = this.demState;
        if (!on.length || on.some((s) => !s.landed) || !on.some((s) => s.dem)) {
            this.demState = null;
        } else {
            const withH = on.filter((s) => s.dem);
            const sum = (f) => withH.reduce((a, s) => a + (f(s) || 0), 0);
            const src = withH.every((s) => s.dem.sources) ? {
                glo30: sum((s) => s.dem.sources.glo30), aws: sum((s) => s.dem.sources.aws), holes: sum((s) => s.dem.sources.holes),
                glo30Tiles: sum((s) => s.dem.sources.glo30Tiles), awsTiles: sum((s) => s.dem.sources.awsTiles),
            } : null;
            this.demState = {
                // n counts EVERY ring on screen: a ring left without heights is vertices without heights.
                z: withH[0].dem.z, valid: sum((s) => s.dem.valid), n: on.reduce((a, s) => a + s.gridCount, 0),
                tiles: sum((s) => s.dem.tiles), loaded: sum((s) => s.dem.loaded),
                maxM: Math.max(...withH.map((s) => s.dem.maxM ?? -Infinity)), sources: src,
                rings: on.length, missingRings: on.length - withH.length, levels: this.levels,
            };
        }
        if (this.demState && this.demState !== prev) document.dispatchEvent(new CustomEvent('earth-terrain-dem', { detail: this.demState }));
    }

    // ── per frame ───────────────────────────────────────────────────────────
    _frame(renderer, camera) {
        const fid = renderer?.info?.render?.frame;
        if (fid != null && fid === this._frameId) return;
        this._frameId = fid;
        if (!this._active) return;
        this._camFov = camera?.fov ?? 40;
        this._viewH = renderer?.domElement?.clientHeight || 900;
        const v = camera.position.clone();
        this._parent.worldToLocal(v);
        const r = v.length();
        if (r <= 1) return;
        const lat = Math.asin(Math.max(-1, Math.min(1, v.y / r))) / DEG, lon = Math.atan2(-v.z, v.x) / DEG;
        for (const s of this._slots) {
            if (!s.plan) continue;
            const [u, w] = viewerUv(s.plan, lat, lon);
            s.uniforms.u_morph.value.x = u; s.uniforms.u_morph.value.y = w;
        }
        const now = performance.now();
        if (now - this._checkAt > 200) {
            this._checkAt = now;
            // The finest cell is sized for the camera's height above the GROUND it looks at, not
            // above sea level: over a 3 km plateau a camera 300 m up is 300 m from the ground.
            const g = this.groundHeightAt(lat, lon);
            const altKm = Math.max(0.05, (r - 1) * 6371.0088 - (g ? g.m * this.exaggeration / 1000 : 0));
            // Where the camera looks, in the Earth's frame: heading (clockwise from north) and
            // pitch below the local horizon — the rings lead a low view (plan 3.3).
            let headingDeg = null, pitchDownDeg = null;
            if (camera.getWorldDirection && this._parent.getWorldQuaternion) {
                const T = this._THREE;
                const q = this._parent.getWorldQuaternion(new T.Quaternion()).invert();
                const d = camera.getWorldDirection(new T.Vector3()).applyQuaternion(q);
                const la = lat * DEG, lo = lon * DEG;
                const up = v.clone().divideScalar(r);
                const east = new T.Vector3(-Math.sin(lo), 0, -Math.cos(lo));
                const north = new T.Vector3(-Math.sin(la) * Math.cos(lo), Math.cos(la), Math.sin(la) * Math.sin(lo));
                pitchDownDeg = Math.asin(Math.max(-1, Math.min(1, -d.dot(up)))) / DEG;
                headingDeg = Math.atan2(d.dot(east), d.dot(north)) / DEG;
            }
            this.view = { headingDeg, pitchDownDeg };
            try { this._relayout(lat, lon, altKm, this._camFov, this._viewH, (r - 1) * 6371.0088, headingDeg, pitchDownDeg); } catch (e) { /* keep what is drawn */ }
        }
        this._tickLight(now);
    }

    // ── light: per ring, coarse → fine, each ring handing the next its outside shadow ───────
    _tickLight(now = performance.now()) {
        if (this._lightBusy) return;
        const sv = this._earthUniforms.u_sun_dir_obj?.value;
        if (!sv) return;
        const sun = [sv.x, sv.y, sv.z];
        if (!this._lightDirty && this._lightSun && (!sunMoved(this._lightSun, sun) || now - this._lightAt < LIGHT_MIN_MS)) return;
        const on = this._slots.filter((s) => s.plan && s.dem).reverse();      // coarsest first
        if (!on.length) return;
        this._lightBusy = true; this._lightDirty = false;
        const topo = this._topo, t0 = performance.now();
        (async () => {
            const res = await this._jobs.run({ kind: 'lightRings', sun, rings: on.map((s) => {
                const child = this._slots[s.k - 1];
                return { h: s.dem.h, w: s.dem.w, box: this._box(s.plan), hole: child?.plan ? holeFor(s.plan, child.plan) : null };
            }) });
            if (topo !== this._topo) return false;
            on.forEach((s, i) => { s.light = res.rings[i]; });
            // The outside shadow passes inward ring by ring (coarsest first): each ring takes what
            // its parent's terrain casts into it AND what the parent itself was handed.
            for (const s of on) {
                const parent = this._slots[s.k + 1];
                s.inherited = null; s.inheritedH = null;
                if (parent?.plan && parent.light && holeFor(parent.plan, s.plan)) {
                    const pm = parent.light.ext ? Float32Array.from(parent.light.ext) : new Float32Array(parent.light.shadow.length);
                    if (parent.inherited) for (let q = 0; q < pm.length; q++) pm[q] = Math.max(pm[q], parent.inherited[q]);
                    s.inherited = inheritMask(pm, parent.plan, s.plan);
                    // The same hand-down as an ANGLE (plan 4.2): the outside terrain's horizon,
                    // and what the parent was itself handed, read at this ring's vertices.
                    const ph = parent.light.extH ? Float32Array.from(parent.light.extH) : new Float32Array(parent.light.shadow.length);
                    if (parent.inheritedH) for (let q = 0; q < ph.length; q++) ph[q] = Math.max(ph[q], parent.inheritedH[q]);
                    s.inheritedH = sampleParent(ph, parent.plan, s.plan).v;
                }
            }
            return true;
        })().then((ok) => {
            this._lightBusy = false;
            if (!ok) { this._lightDirty = true; return; }
            let shaded = 0, lit = 0, withSlope = 0, sunAA = null, night = false;
            for (const s of on) {
                const L = s.light, n = s.gridCount, parent = this._slots[s.k + 1];
                const gA = s.geo.attributes.aDemGrad, gC = s.geo.attributes.aDemGradC, sA = s.geo.attributes.aShadow;
                const mA = s.geo.attributes.aSunMargin, alt = L.sun?.altitudeDeg ?? -90;
                gA.array.set(L.grad);
                gC.array.fill(0);
                if (parent?.light && parent.plan && holeFor(parent.plan, s.plan)) {
                    for (let c = 0; c < 3; c++) {
                        const { v } = sampleParent(parent.light.grad, parent.plan, s.plan, { stride: 3, comp: c });
                        for (let q = 0; q < n; q++) gC.array[3 * q + c] = v[q];
                    }
                }
                for (let q = 0; q < n; q++) {
                    const sh = Math.max(L.shadow[q], s.inherited ? s.inherited[q] : 0);
                    sA.array[q] = sh;
                    // The Sun's height above the horizon this vertex sees toward it: its own ring's
                    // terrain and everything handed in from outside. Night is not a shadow.
                    const hz = Math.max(L.horizon ? L.horizon[q] : 0, s.inheritedH ? s.inheritedH[q] : 0);
                    mA.array[q] = L.night || !(alt > 0) ? 90 : alt - hz;
                    if (!night && s.dem.w[q] > 0.5) { if (sh) shaded++; else lit++; }
                }
                gA.needsUpdate = true; gC.needsUpdate = true; sA.needsUpdate = true; mA.needsUpdate = true;
                withSlope += L.withSlope; night = L.night; sunAA = L.sun;
            }
            if (night) { shaded = 0; lit = 0; }
            this._lightSun = sun; this._lightAt = performance.now();
            this.lightState = { sun: sunAA, night, shaded, lit, withSlope, rings: on.length, ms: performance.now() - t0 };
            this._fineDirty = true;
            this._runFineShadow(sun, topo);
        }).catch(() => { this._lightBusy = false; this._lightSun = sun; this._lightAt = performance.now(); });
    }

    _box(l) { return { latMin: l.latMin, latMax: l.latMax, lonMin: l.lonMin, lonSpan: l.lonSpan, segs: l.segs }; }

    // ── the sky-view factor: per ring, coarse → fine, each taking its parent's horizon ───────
    // ── the finest rings' shadow on their DETAIL grid (plan 4.2 slice 3) ─────────────────────
    /** After a vertex light pass: march the finest rings' detail heights toward the same Sun on
     *  the second worker, then write the margin (own fine horizon vs the horizon the vertex pass
     *  handed in from outside) into B/A of each ring's material texels. No worker ⇒ not run. */
    _runFineShadow(sun, topo) {
        if (this._fineBusy || !this._fineDirty || !this._skyJobs || !this._detailOn) return;
        const rings = this._slots.filter((s) => s.plan && s.dem && s.k < FINE_SHADOW.rings && s.light
            && s.matTex && s.fineDem && s.fineDem.dem === s.dem && s.detailFor === s.dem);
        if (!rings.length) return;
        this._fineBusy = true; this._fineDirty = false;
        const t0 = performance.now();
        const hand = rings.map((s) => ({ s, light: s.light, inh: s.inheritedH, dem: s.dem }));
        this._skyJobs.run({ kind: 'fineShadow', sun, rings: rings.map((s) => ({ h: s.fineDem.h, w: s.fineDem.w, box: s.fineDem.box })) })
            .then((res) => {
                this._fineBusy = false;
                // A newer Sun since the request is applied anyway (the next pass is already dirty and
                // follows); only a new layout makes the result meaningless.
                if (topo !== this._topo) { this._fineDirty = true; this._runFineShadow(this._lightSun, this._topo); return; }
                hand.forEach(({ s, light, inh, dem }, i) => {
                    if (s.dem !== dem || !s.matTex || s.fineDem?.dem !== dem) return;
                    const alt = light.sun?.altitudeDeg ?? -90;
                    fineMarginBytes(s.matTex.image.data, res.rings[i], alt, light.night, inh, s.plan.segs, DETAIL);
                    s.matTex.needsUpdate = true; s.fineOn = true;
                });
                this.fineShadowState = { rings: hand.length, ms: performance.now() - t0 };
                this._syncDetail();
                if (this._fineDirty) this._runFineShadow(this._lightSun, this._topo);
            })
            .catch(() => { this._fineBusy = false; this.fineShadowState = { state: 'error' }; });
    }

    /** The A/B for the detail-grid shadow (plan 4.2 slice 3): off = the per-vertex margin. */
    setFineShadowEnabled(on) { this._shared.u_fine_shd_on.value = on ? 1 : 0; }
    get fineShadowEnabled() { return this._shared.u_fine_shd_on.value > 0.5; }

    setAOEnabled(on) { this._shared.u_ao_on.value = on ? 1 : 0; }
    get aoEnabled() { return this._shared.u_ao_on.value > 0.5; }

    _runSky() {
        if (this._skyBusy || !this._skyDirty) return;
        if (!this._skyJobs) { this.skyViewState = { state: 'no-worker' }; return; }
        const on = this._slots.filter((s) => s.plan && s.dem).reverse();
        if (!on.length) return;
        this._skyBusy = true; this._skyDirty = false;
        const topo = this._topo, t0 = performance.now();
        this._skyJobs.run({ kind: 'skyRings', rings: on.map((s) => ({ h: s.dem.h, w: s.dem.w, box: this._box(s.plan) })) })
            .then((res) => {
                this._skyBusy = false;
                if (topo !== this._topo) { this._skyDirty = true; this._runSky(); return; }
                on.forEach((s, i) => {
                    const a = s.geo.attributes.aSkyView;
                    a.array.set(res.rings[i].view); a.needsUpdate = true;
                });
                const fine = res.rings[res.rings.length - 1];
                this.skyViewState = {
                    rings: on.length, min: Math.min(...res.rings.map((r) => r.min)),
                    fineMean: fine.mean, fineMin: fine.min, ms: performance.now() - t0,
                };
                if (this._skyDirty) this._runSky();
            })
            .catch(() => { this._skyBusy = false; this.skyViewState = { state: 'error' }; });
    }

    // ── drainage: per ring, coarse → fine, each ring handing the next the water it routes in ──
    _runDrain() {
        if (this._drainBusy || !this._drainDirty) return;
        const on = this._slots.filter((s) => s.plan && s.dem).reverse();
        if (!on.length) return;
        this._drainBusy = true; this._drainDirty = false;
        const topo = this._topo, t0 = performance.now();
        (async () => {
            // Coarsest first and only consecutive rings: the worker hands each the water its
            // parent routes across its edge (parentInflow).
            const res = await this._jobs.run({ kind: 'drainRings', rings: on.map((s) => ({ h: s.dem.h, w: s.dem.w, box: this._box(s.plan), plan: s.plan })) });
            if (topo !== this._topo) return false;
            on.forEach((s, i) => { s.drain = res.rings[i]; this._drawRivers(s, s.drain); });
            return true;
        })().then((ok) => {
            this._drainBusy = false;
            if (!ok) { this._drainDirty = true; this._runDrain(); return; }
            const rs = on.map((s) => s.drain);
            const fine = on[on.length - 1].drain;
            this.riverState = {
                state: rs.every((r) => r.state === 'ok') ? 'ok' : rs.some((r) => r.state === 'holes') ? 'holes' : 'error',
                segments: rs.reduce((a, r) => a + (r.segments?.length || 0), 0),
                channelCells: rs.reduce((a, r) => a + (r.channelCells || 0), 0),
                minAreaKm2: fine.minAreaKm2 ?? null,
                maxAreaKm2: Math.max(...rs.map((r) => r.maxAreaKm2 ?? 0)),
                resolutionKm: fine.resolutionKm ?? null, rings: on.length, ms: performance.now() - t0,
            };
            if (this._drainDirty) this._runDrain();
        }).catch(() => { this._drainBusy = false; this.riverState = { state: 'error' }; });
    }

    _clearRivers(s) {
        const c = s.riverCanvas;
        if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
        if (s.riverTex) s.riverTex.needsUpdate = true;
    }

    /**
     * Paint one ring's channels into its own texture (canvas top row = the ring's NORTH edge;
     * the CanvasTexture's flipY puts it at v = 1, where aPatchUv puts north). The two finest rings
     * get RIVER_TEX pixels a side, the rest half of it (each ring is one ring-width of screen).
     */
    _drawRivers(s, r) {
        if (typeof document === 'undefined') return;
        const S = s.k < 2 ? RIVER_TEX : RIVER_TEX / 2;
        if (!s.riverCanvas) {
            s.riverCanvas = document.createElement('canvas');
            s.riverCanvas.width = s.riverCanvas.height = S;
            s.riverTex = new this._THREE.CanvasTexture(s.riverCanvas);
            s.riverTex.minFilter = this._THREE.LinearMipmapLinearFilter;
            s.uniforms.u_river.value = s.riverTex;
        }
        const ctx = s.riverCanvas.getContext('2d');
        ctx.clearRect(0, 0, S, S);
        ctx.strokeStyle = '#fff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        // TRUE width: each stroke is the river's modelled width in this ring's ground metres
        // (js/earth-drainage.js segmentStroke), fading out where it is thinner than a texel.
        const mpp = riverMetresPerPx(r, S);
        for (const sg of r.segments || []) {
            const st = segmentStroke(sg, mpp);
            ctx.lineWidth = st.width;
            ctx.globalAlpha = st.alpha;
            ctx.beginPath();
            ctx.moveTo(sg.a[0] * S, (1 - sg.a[1]) * S);
            ctx.lineTo(sg.b[0] * S, (1 - sg.b[1]) * S);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        s.riverTex.needsUpdate = true;
    }

    dispose() {
        document.removeEventListener('focus-footprint-change', this._onFootprint);
        for (const w of this._workers || []) w.terminate();
        for (const s of this._slots) {
            this._parent.remove(s.mesh);
            s.geo.dispose(); s.mat.dispose(); s.riverTex?.dispose();
        }
    }
}
