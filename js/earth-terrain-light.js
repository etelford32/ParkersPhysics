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

// ── THE SKY THE TERRAIN LEAVES (plan 4.2, horizon AO) ─────────────────────────────────────────
/**
 * How much of the sky each vertex sees — the SKY-VIEW FACTOR, which scales the diffuse skylight
 * (EARTH_FRAG's `sky`): a valley floor between two walls is lit by the strip of sky between them,
 * a ridge top by all of it. It is Sun-independent, so it is computed when the HEIGHTS change,
 * never when the Sun moves.
 *
 *   V = (1/N) Σ_k cos² e_k        e_k = the terrain's horizon at azimuth k, floored at 0
 *
 * the isotropic sky's irradiance on a HORIZONTAL receiver under that horizon (an N-point
 * quadrature of (1/2π)∮cos²e dφ). Flat open ground is exactly 1. Two identities the node gate
 * holds it to: a node ON an infinite plane of slope α reads (1 + cos α)/2 — the tilted surface's
 * own isotropic view factor, so the plane's slope enters through its own horizon and no separate
 * slope term is needed (EARTH_FRAG's sky has none) — and the floor of an infinite V-trough whose
 * walls rise at β reads cos β. Over real terrain the horizontal-receiver weighting is an
 * APPROXIMATION for a tilted facet (disclosed).
 *
 * THE RINGS: each ring marches only SKY_VIEW.steps of its own cells (sparse, to 48) (a LOCAL horizon — the
 * full march to its edge cost seconds per ring), and every ring below the coarsest takes, per
 * azimuth, the larger of its own horizon and its PARENT's at the same ground point (the parent's
 * already holds its own parent's), so a valley floor in the finest ring is shaded by walls three
 * rings out. Both are estimates of one horizon; the finer sees near features the coarser smooths.
 * `viewC` is the parent's V at each vertex, which the vertex shader morphs to in the ring's
 * outer band exactly as it does the slope.
 *
 * @param rings coarse → fine, each { h, w, box }   (consecutive rings of one clipmap)
 * @returns {{ rings: { view:Float32Array, min:number, mean:number }[] }}  view = (V, V_parent) per vertex
 */
// The march: 12 step multiples out to 48 cells, denser near the node (a horizon's angle changes
// fastest close in). Every cell to 48 cost ~1 s per ring (measured); this ~0.25 s.
export const SKY_VIEW = { azimuths: 12, steps: [1, 2, 3, 4, 6, 8, 11, 15, 20, 27, 36, 48] };

export function skyViewRings(rings, { azimuths = SKY_VIEW.azimuths, steps = SKY_VIEW.steps, curvature = true } = {}) {
    const out = [];
    let parent = null;                                 // { box, hz: Float32Array[] per azimuth (patch order), V }
    for (const r of rings) {
        const g = patchGrid(r.h, r.w, r.box);
        const nv = r.box.segs + 1, n = nv * nv;
        const hz = [];
        for (let a = 0; a < azimuths; a++) {
            const H = horizonGrid(g, (360 * a) / azimuths, { curvature, floorDeg: 0, refine: 1, steps });
            const t = new Float32Array(n);
            for (let i = 0; i < nv; i++) {
                const row = (r.box.segs - i) * nv;
                for (let j = 0; j < nv; j++) { const e = H[row + j]; t[i * nv + j] = Number.isNaN(e) ? 0 : e; }
            }
            if (parent) {
                const pa = parent.hz[a];
                for (let k = 0; k < n; k++) {
                    const p = sampleRing(parent.box, pa, r.box, k);
                    if (p > t[k]) t[k] = p;
                }
            }
            hz.push(t);
        }
        const view = new Float32Array(2 * n);
        let min = 1, sum = 0;
        for (let k = 0; k < n; k++) {
            let v = 0;
            for (let a = 0; a < azimuths; a++) { const c = Math.cos(hz[a][k] * D2R); v += c * c; }
            v /= azimuths;
            view[2 * k] = v;
            view[2 * k + 1] = parent ? sampleRing(parent.box, parent.V, r.box, k) : v;
            if (v < min) min = v; sum += v;
        }
        const V = new Float32Array(n);
        for (let k = 0; k < n; k++) V[k] = view[2 * k];
        out.push({ view, min, mean: sum / n });
        parent = { box: r.box, hz, V };
    }
    return { rings: out };
}

/** The parent ring's per-vertex value (patch order) bilinear at the child's vertex k; held at its edge. */
function sampleRing(pb, vals, cb, k) {
    const cn = cb.segs + 1, ci = Math.floor(k / cn), cj = k - ci * cn;
    const lat = cb.latMin + (ci * (cb.latMax - cb.latMin)) / cb.segs;
    let dlon = cb.lonMin + (cj * cb.lonSpan) / cb.segs - pb.lonMin;
    dlon = ((dlon % 360) + 540) % 360 - 180;
    if (dlon < -1e-9 && dlon + 360 <= pb.lonSpan + 1e-9) dlon += 360;
    const pn = pb.segs + 1;
    const fi = Math.max(0, Math.min(pb.segs, ((lat - pb.latMin) / (pb.latMax - pb.latMin)) * pb.segs));
    const fj = Math.max(0, Math.min(pb.segs, (dlon / pb.lonSpan) * pb.segs));
    const i0 = Math.min(pb.segs - 1, Math.floor(fi)), j0 = Math.min(pb.segs - 1, Math.floor(fj));
    const a = fi - i0, b = fj - j0;
    return vals[i0 * pn + j0] * (1 - a) * (1 - b) + vals[i0 * pn + j0 + 1] * (1 - a) * b
         + vals[(i0 + 1) * pn + j0] * a * (1 - b) + vals[(i0 + 1) * pn + j0 + 1] * a * b;
}

// ── SHADOWS FINER THAN THE MESH (plan 4.2 slice 3) ───────────────────────────────────────────
/**
 * The cast shadow on each ring's DETAIL grid (js/earth-terrain-detail.js: DETAIL × the mesh's
 * cells, read from the same tiles): the SAME horizonGrid march as the vertex margin, on the finer
 * heights, so a shadow edge follows ridges the mesh cannot carry. Only the finest
 * FINE_SHADOW.rings rings get it (the cost is ~4× a vertex pass per ring; further out a mesh
 * cell is already a pixel or two). The page combines it with the horizon handed in from outside
 * the ring (`fineMarginBytes`) and uploads it into the material texture's free B/A channels as a
 * 16-bit margin — the terrain program has no sampler to spare.
 */
export const FINE_SHADOW = { rings: 2, range: 32 };

/** The detail grid's own horizon toward the Sun (deg, patch order, 0 where nothing rises). */
export function detailHorizon(dh, dw, dbox, sunObj, { curvature = true } = {}) {
    const g = patchGrid(dh, dw, dbox);
    const nv = dbox.segs + 1, out = new Float32Array(nv * nv);
    const latC = (dbox.latMin + dbox.latMax) / 2, lonC = dbox.lonMin + dbox.lonSpan / 2;
    const sun = sunAltAz(sunObj, latC, lonC);
    if (!(sun.altitudeDeg > 0)) return { horizon: out, sun, night: true };
    const H = horizonGrid(g, sun.azimuthDeg, { curvature, floorDeg: Math.max(0, sun.altitudeDeg - HORIZON_WINDOW_DEG) });
    for (let i = 0; i < nv; i++) {
        const r = dbox.segs - i;
        for (let j = 0; j < nv; j++) { const a = H[r * nv + j]; out[i * nv + j] = Number.isNaN(a) ? 0 : a; }
    }
    return { horizon: out, sun, night: false };
}

/**
 * The margin the shader reads, Sun altitude − max(the detail grid's own horizon, the horizon
 * handed in from outside the ring, bilinear from the mesh vertices), clamped to ±range and
 * written as 16 bits in (B, A) of an RGBA8 buffer (`into`, the ring's material texels). B and A
 * are filtered separately and recombined linearly, so LINEAR filtering interpolates the margin
 * itself. Night is not a shadow: +range everywhere.
 */
export function fineMarginBytes(into, detailH, alt, night, inheritedH, meshSegs, factor, range = FINE_SHADOW.range) {
    const dn = meshSegs * factor + 1, mn = meshSegs + 1;
    for (let i = 0; i < dn; i++) {
        const fi = i / factor, i0 = Math.min(meshSegs - 1, Math.floor(fi)), a = fi - i0;
        for (let j = 0; j < dn; j++) {
            const k = i * dn + j;
            let m = range;
            if (!night && alt > 0) {
                let ext = 0;
                if (inheritedH) {
                    const fj = j / factor, j0 = Math.min(meshSegs - 1, Math.floor(fj)), b = fj - j0;
                    ext = inheritedH[i0 * mn + j0] * (1 - a) * (1 - b) + inheritedH[i0 * mn + j0 + 1] * (1 - a) * b
                        + inheritedH[(i0 + 1) * mn + j0] * a * (1 - b) + inheritedH[(i0 + 1) * mn + j0 + 1] * a * b;
                }
                m = alt - Math.max(detailH[k], ext);
            }
            const q = encodeMargin(m, range);
            into[4 * k + 2] = q >> 8; into[4 * k + 3] = q & 255;
        }
    }
    return into;
}

export function encodeMargin(m, range = FINE_SHADOW.range) {
    const x = Math.max(-range, Math.min(range, m));
    return Math.round(((x + range) / (2 * range)) * 65535);
}
export function decodeMargin(hi, lo, range = FINE_SHADOW.range) {
    return ((hi * 256 + lo) / 65535) * 2 * range - range;
}
/** The shader's twin: `ba` is texture2D(...).ba, each in [0, 1] as an 8-bit channel. */
export const FINE_MARGIN_GLSL = /* glsl */`
float fineMargin(vec2 ba) { return (ba.x * 255.0 * 256.0 + ba.y * 255.0) / 65535.0 * ${(2 * FINE_SHADOW.range).toFixed(1)} - ${FINE_SHADOW.range.toFixed(1)}; }
`;
