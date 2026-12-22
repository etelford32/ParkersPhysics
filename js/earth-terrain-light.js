/**
 * earth-terrain-light.js — how the Sun lights EarthView's 3D terrain patch. PURE.
 * ═══════════════════════════════════════════════════════════════════════════════
 * The patch (js/earth-terrain-patch.js) raises real elevation, but until this
 * module its slopes were shaded by the GLOBE's bump pass (the 8-bit global
 * relief map, ~20 km per pixel) and nothing cast a shadow: a valley floor and
 * the ridge above it were lit alike. This module ports Climalytix's terrain
 * light onto the patch's own vertex heights — it computes NOTHING of its own:
 *
 *   slope          js/climalytix/terrain.js     slopeAspect  (Sobel, 2-node baseline, cos φ)
 *   cast shadow    js/climalytix/sun-terrain.js shadowGrid   (ray toward the Sun over the
 *                                                             DEM grid, with Earth curvature)
 *
 * What it adds is the plumbing between the two worlds and one geometric rule:
 *   · `patchGrid`     the patch's (segs+1)² vertex heights (rows SOUTH → north,
 *                     js/earth-terrain-patch.js buildPatchArrays) as a Climalytix
 *                     grid (rows NORTH → south), a vertex without real elevation
 *                     is NaN — a hole stays a hole, it is never a height of 0
 *   · `sunAltAz`      the Sun's altitude / azimuth at a ground point, read off the
 *                     SAME direction the globe's shader lights with
 *                     (earthU.u_sun_dir_obj, the globe's object frame) — one Sun,
 *                     so the cast shadows can never disagree with the terminator
 *                     or with the __evSetSunDir test hook
 *   · `terrainNormal` the slope normal n = normalize(up − gx·east − gy·north),
 *                     whose Lambert cosine against the Sun IS Climalytix's
 *                     `incidence(slope, aspect, alt, az)` (the node gate's oracle)
 *   · `lightAttributes` the per-vertex arrays the patch uploads: aDemGrad
 *                     (gx, gy, weight), aShadow (1 = a ridge blocks the Sun) and
 *                     the terrain's HORIZON toward the Sun (deg), from which the
 *                     page forms aSunMargin = Sun altitude − horizon
 *
 * SOFT SHADOWS (plan 4.2, 2026-12-22): the shadow test is Climalytix's
 * `horizonGrid` — shadowGrid's own ray followed to the end, so it says by how
 * many degrees the Sun clears or misses the ridge (the node gate holds the two
 * to the same mask). That margin varies smoothly over the ground where the 0/1
 * mask steps, so interpolated across each triangle and put through the EXACT
 * visible share of the Sun's disc (`sunDiscVisible`) per PIXEL it places the
 * shadow edge between the vertices, with the Sun's own 0.53° penumbra — the 0/1
 * per vertex drew every shadow edge as a staircase of triangles.
 *
 * LIMITS (each disclosed where the result is shown — the LOD readout and the
 * CLAUDE.md row):
 *   · slopes and shadows are at the MESH's resolution (one vertex per cell, the
 *     cell the readout prints), interpolated across each triangle
 *   · lighting uses the TRUE slope, not the drawn ×N exaggeration: shading and
 *     shadow say where the real Sun reaches, the geometry's height is the only
 *     thing exaggerated
 *   · a ridge OUTSIDE the patch casts nothing into it (sun-terrain's own limit:
 *     a shadow is a lower bound near the edges); one Sun position for the whole
 *     patch, taken at its centre; the Sun is a point (no penumbra)
 *   · the patch's border ring has no Sobel slope (needs both neighbours): it
 *     keeps the globe's bump shading (weight 0)
 *
 * Node gate: tests/earth-terrain-light.mjs.
 */
import { slopeAspect } from './climalytix/terrain.js';
import { horizonGrid } from './climalytix/sun-terrain.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/**
 * How far below the Sun the horizon is still MEASURED (deg). Below it a horizon is reported as
 * (Sun − this): that vertex is fully lit either way, and the only thing the floor can move is
 * where an interpolated margin crosses zero in a triangle whose lit vertex clears the ridge by
 * more than this — measured in tests/earth-terrain-light.mjs (§9) against the unfloored march.
 */
export const HORIZON_WINDOW_DEG = 16;

/** Local east / north / up at (lat, lon) in the globe frame of js/earth-terrain-patch.js latLonToLocal. */
export function localFrame(latDeg, lonDeg) {
    const f = latDeg * D2R, l = lonDeg * D2R;
    const cf = Math.cos(f), sf = Math.sin(f), cl = Math.cos(l), sl = Math.sin(l);
    return {
        up:    [cf * cl, sf, -cf * sl],
        east:  [-sl, 0, -cl],
        north: [-sf * cl, cf, sf * sl],
    };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The Sun's altitude and azimuth (compass, clockwise from north) at a ground
 * point, from a unit Sun direction in the globe's object frame. Geometric (no
 * refraction): it is the direction the shader lights with.
 */
export function sunAltAz(sunObj, latDeg, lonDeg) {
    const len = Math.hypot(sunObj[0], sunObj[1], sunObj[2]) || 1;
    const s = [sunObj[0] / len, sunObj[1] / len, sunObj[2] / len];
    const { up, east, north } = localFrame(latDeg, lonDeg);
    const u = dot(s, up), e = dot(s, east), n = dot(s, north);
    return {
        altitudeDeg: Math.atan2(u, Math.hypot(e, n)) * R2D,   // atan2, not asin: exact at the zenith
        azimuthDeg: (Math.atan2(e, n) * R2D + 360) % 360,
    };
}

/**
 * The slope normal for a rise of gx (m per m, toward EAST) and gy (toward
 * NORTH) at (lat, lon). The GLSL twin in TERRAIN_VERT is the same expression.
 */
export function terrainNormal(latDeg, lonDeg, gx, gy) {
    const { up, east, north } = localFrame(latDeg, lonDeg);
    const v = [0, 1, 2].map(k => up[k] - gx * east[k] - gy * north[k]);
    const m = Math.hypot(v[0], v[1], v[2]);
    return v.map(c => c / m);
}

/**
 * The patch's vertex heights as a Climalytix grid.
 * @param {Float32Array} h  heights (m), patch vertex order: i = south → north, j = west → east
 * @param {Float32Array} w  1 where h is real elevation
 * @param {{latMin, latMax, lonMin, lonSpan, segs}} box
 */
export function patchGrid(h, w, { latMin, latMax, lonMin, lonSpan, segs }) {
    const nv = segs + 1, values = new Float32Array(nv * nv);
    for (let i = 0; i < nv; i++) {
        const r = segs - i;                            // grid row r = 0 is NORTH
        for (let j = 0; j < nv; j++) {
            const k = i * nv + j;
            values[r * nv + j] = w[k] > 0.5 ? h[k] : NaN;
        }
    }
    return {
        latN: latMax, lonW: lonMin,
        dlat: (latMax - latMin) / segs, dlon: lonSpan / segs,
        nRows: nv, nCols: nv, values,
    };
}

/**
 * The real-elevation slope per vertex, in PATCH vertex order: Climalytix's slopeAspect (Sobel on
 * a 2-node baseline, cos φ east spacing) on the grid. Shared by lightAttributes (the mesh's
 * vertices) and js/earth-terrain-detail.js (the finer per-ring detail grid) — one copy.
 * @returns {{ grad:Float32Array, withSlope:number }} grad (gx, gy, weight) per vertex
 */
export function slopeGradient(h, w, box, g = patchGrid(h, w, box)) {
    const nv = box.segs + 1, n = nv * nv;
    const { dzdx, dzdy } = slopeAspect(g);
    const grad = new Float32Array(n * 3);
    let withSlope = 0;
    for (let i = 0; i < nv; i++) {
        const r = box.segs - i;
        for (let j = 0; j < nv; j++) {
            const k = i * nv + j, q = r * nv + j;
            const gx = dzdx[q], gy = dzdy[q];
            // Sobel never reads the centre node, so a hole would get its
            // neighbours' slope; a hole is drawn from the global map, so it
            // keeps the globe's shading too.
            if (w[k] > 0.5 && Number.isFinite(gx) && Number.isFinite(gy)) {
                grad[3 * k] = gx; grad[3 * k + 1] = gy; grad[3 * k + 2] = 1; withSlope++;
            }
        }
    }
    return { grad, withSlope };
}

/**
 * The per-vertex light inputs for the patch, in PATCH vertex order.
 * @returns {{ grad:Float32Array, shadow:Float32Array, sun:{altitudeDeg,azimuthDeg},
 *             night:boolean, shaded:number, lit:number, withSlope:number }}
 *   grad   (gx, gy, weight) per vertex — weight 0 where Sobel has no slope
 *   shadow 1 where a ridge blocks the Sun, else 0 (night: all 0 — night is not a shadow)
 */
export function lightAttributes(h, w, box, sunObj, { curvature = true, shadows = true } = {}) {
    const g = patchGrid(h, w, box);
    const nv = box.segs + 1, n = nv * nv;
    const latC = (box.latMin + box.latMax) / 2, lonC = box.lonMin + box.lonSpan / 2;
    const sun = sunAltAz(sunObj, latC, lonC);
    const { grad, withSlope } = slopeGradient(h, w, box, g);

    const shadow = new Float32Array(n), horizon = new Float32Array(n);
    let shaded = 0, lit = 0;
    const night = !(sun.altitudeDeg > 0);
    if (shadows && !night) {
        const H = horizonGrid(g, sun.azimuthDeg, { curvature, floorDeg: Math.max(0, sun.altitudeDeg - HORIZON_WINDOW_DEG) });
        for (let i = 0; i < nv; i++) {
            const r = box.segs - i;
            for (let j = 0; j < nv; j++) {
                const a = H[r * nv + j];
                if (Number.isNaN(a)) continue;               // no terrain: no horizon, no shadow
                horizon[i * nv + j] = a;
                if (a > sun.altitudeDeg) { shadow[i * nv + j] = 1; shaded++; } else lit++;
            }
        }
    }
    return { grad, shadow, horizon, sun, night, shaded, lit, withSlope };
}

/**
 * The shadow cast INTO a hole of this grid by the terrain OUTSIDE it (EarthView's nested rings,
 * js/earth-terrain-lod.js): the same Climalytix shadowGrid, with every node of the hole — its
 * edge included, which the inner ring draws — removed as an OCCLUDER but kept as a receiver.
 * @param hole {i0, j0, size} in patch rows (south → north) and columns
 * @returns {Float32Array} 1 where the outside terrain blocks the Sun, in PATCH vertex order
 */
export function externalShadow(h, w, box, sunObj, hole, { curvature = true } = {}) {
    const { horizon, sun } = externalHorizon(h, w, box, sunObj, hole, { curvature });
    const out = new Float32Array(horizon.length);
    if (sun.altitudeDeg > 0) for (let q = 0; q < out.length; q++) if (horizon[q] > sun.altitudeDeg) out[q] = 1;
    return out;
}

/**
 * The HORIZON toward the Sun that the terrain OUTSIDE the hole raises over every node (deg,
 * PATCH vertex order, 0 = nothing): externalShadow's geometry, kept as an angle so the inner
 * ring can take the larger of its own horizon and this one (plan 4.2).
 * @returns {{ horizon:Float32Array, sun:{altitudeDeg, azimuthDeg} }}
 */
export function externalHorizon(h, w, box, sunObj, hole, { curvature = true } = {}) {
    const g = patchGrid(h, w, box);
    const nv = box.segs + 1, out = new Float32Array(nv * nv);
    const latC = (box.latMin + box.latMax) / 2, lonC = box.lonMin + box.lonSpan / 2;
    const sun = sunAltAz(sunObj, latC, lonC);
    if (!hole || !(sun.altitudeDeg > 0)) return { horizon: out, sun };
    const occ = Float32Array.from(g.values);
    for (let i = hole.i0; i <= hole.i0 + hole.size; i++) {
        const r = box.segs - i;
        for (let j = hole.j0; j <= hole.j0 + hole.size; j++) occ[r * nv + j] = NaN;
    }
    const H = horizonGrid(g, sun.azimuthDeg, { curvature, occluders: occ, floorDeg: Math.max(0, sun.altitudeDeg - HORIZON_WINDOW_DEG) });
    for (let i = 0; i < nv; i++) {
        const r = box.segs - i;
        for (let j = 0; j < nv; j++) { const a = H[r * nv + j]; if (!Number.isNaN(a)) out[i * nv + j] = a; }
    }
    return { horizon: out, sun };
}

/**
 * When the shadows must be recomputed: the Sun has moved more than `minDeg`
 * (one mesh cell's worth of shadow edge at low sun is far below this; at
 * 0.1° the Sun crosses it in 24 s of real time, every frame under warp — so
 * the caller also rate-limits).
 */
export function sunMoved(a, b, minDeg = 0.1) {
    if (!a || !b) return true;
    const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) /
        ((Math.hypot(...a) || 1) * (Math.hypot(...b) || 1));
    return Math.acos(Math.max(-1, Math.min(1, c))) * R2D > minDeg;
}
