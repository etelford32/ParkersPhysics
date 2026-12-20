/**
 * paleo-map.js — PURE geometry for the 66 Ma continents on the Chicxulub stage.
 *
 * The positions are not made here: scripts/build-chicxulub-paleo-map.mjs runs
 * js/paleo/rotations.js (Müller et al. 2019, CC BY-SA 4.0) and writes every
 * point as (angular distance°, bearing°) from the crater at 66 Ma — the frame
 * the stage already places the 66 Ma sites in. This module only:
 *   azimuthal      lat/lon → (distance°, bearing°) about a centre (the ONE copy
 *                  the baker and the gate use)
 *   decodeMap      the baked JSON → rings and lines
 *   contains       point-in-polygon in the azimuthal plane (a ring that does
 *                  not wrap the antipode is a simple polygon there)
 *   sphericalArea  the area a ring encloses on the unit sphere, ∮(1 − cos d) db
 *                  about the centre (the ring must not contain the centre)
 *   meshRings      triangles for the stage: the ring is triangulated in the
 *                  azimuthal plane by the CALLER's triangulator (the stage
 *                  passes three's earcut) and split until no edge is longer
 *                  than `maxEdgeDeg`, so a chord never sinks under the globe.
 *                  Triangles wholly inside `holeDeg` (the local scene) are
 *                  dropped. Output stays in (distance°, bearing°).
 * What it is NOT: the continents are continental CRUST (land or shallow sea)
 * and the coast is TODAY's coastline carried back — neither is a 66 Ma
 * shoreline, and the page says so.
 */

const DEG = Math.PI / 180;

/** (distance°, bearing°) of (lat, lon) from (lat0, lon0); bearing from north, clockwise. */
export function azimuthal(lat, lon, lat0, lon0) {
    const p1 = lat0 * DEG, p2 = lat * DEG, dl = (lon - lon0) * DEG;
    const c = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
    const s = Math.hypot(Math.cos(p2) * Math.sin(dl), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
    const d = Math.atan2(s, c) / DEG;
    const b = (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / DEG + 360) % 360;
    return [d, b];
}

const plane = (d, b) => [d * Math.sin(b * DEG), d * Math.cos(b * DEG)];

/** Baked JSON → { meta, rings: [{ plate, pts: Float64Array(d,b,…) }], lines: [Float64Array] }. */
export function decodeMap(json) {
    return {
        meta: json.meta,
        rings: json.continents.map(([plate, flat]) => ({ plate, pts: Float64Array.from(flat) })),
        lines: json.coast.map((flat) => Float64Array.from(flat)),
    };
}

/** Is (d, b) inside the ring (flat d,b pairs)? Even–odd rule in the azimuthal plane. */
export function contains(pts, d, b) {
    const [x, y] = plane(d, b);
    let inside = false;
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
        const [xi, yi] = plane(pts[2 * i], pts[2 * i + 1]), [xj, yj] = plane(pts[2 * j], pts[2 * j + 1]);
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

/** Unsigned area on the unit sphere (steradians) of a ring that does not contain the centre. */
export function sphericalArea(pts) {
    let a = 0;
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const db = ((pts[2 * j + 1] - pts[2 * i + 1] + 540) % 360 - 180) * DEG;
        a += db * (1 - Math.cos(0.5 * (pts[2 * i] + pts[2 * j]) * DEG));
    }
    return Math.abs(a);
}

/** Area of the same ring measured flat in the azimuthal plane, in steradians-equivalent (deg² → rad²) — the gate's negative control. */
export function planeArea(pts) {
    let a = 0;
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [x1, y1] = plane(pts[2 * i], pts[2 * i + 1]), [x2, y2] = plane(pts[2 * j], pts[2 * j + 1]);
        a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a / 2) * DEG * DEG;
}

/** (d°, b°) about the crater → unit vector [east, north, along the crater's radius]. */
export function toVec(d, b) { const sd = Math.sin(d * DEG); return [sd * Math.sin(b * DEG), sd * Math.cos(b * DEG), Math.cos(d * DEG)]; }
/** unit vector → (d°, b°) about the crater. */
export function fromVec(v) { return [Math.atan2(Math.hypot(v[0], v[1]), v[2]) / DEG, (Math.atan2(v[0], v[1]) / DEG + 360) % 360]; }

/** A local azimuthal frame about the ring's own mean direction: far from the crater (near its antipode)
 *  the crater-centred plane stretches a small ring across tens of degrees of bearing and its edges cross. */
function localFrame(pts) {
    const n = pts.length / 2;
    let c = [0, 0, 0];
    for (let i = 0; i < n; i++) { const v = toVec(pts[2 * i], pts[2 * i + 1]); c[0] += v[0]; c[1] += v[1]; c[2] += v[2]; }
    const L = Math.hypot(...c) || 1; c = c.map((x) => x / L);
    const ref = Math.abs(c[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let e1 = [ref[1] * c[2] - ref[2] * c[1], ref[2] * c[0] - ref[0] * c[2], ref[0] * c[1] - ref[1] * c[0]];
    const l1 = Math.hypot(...e1); e1 = e1.map((x) => x / l1);
    const e2 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const to = (v) => { const z = dot(v, c), x = dot(v, e1), y = dot(v, e2), r = Math.atan2(Math.hypot(x, y), z) / DEG, h = Math.hypot(x, y) || 1; return [r * x / h, r * y / h]; };
    const back = (x, y) => { const r = Math.hypot(x, y), sr = Math.sin(r * DEG) / (r || 1), cr = Math.cos(r * DEG); return [cr * c[0] + sr * (x * e1[0] + y * e2[0]), cr * c[1] + sr * (x * e1[1] + y * e2[1]), cr * c[2] + sr * (x * e1[2] + y * e2[2])]; };
    return { to, back };
}

/** Area on the unit sphere of a triangle given as three unit vectors (Van Oosterom & Strackee). */
export function triangleArea(a, b, c) {
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    return Math.abs(2 * Math.atan2(det, 1 + dot(a, b) + dot(b, c) + dot(c, a)));
}

/**
 * Triangles for the stage. `triangulate(contour)` takes [{x, y}, …] and returns
 * [[i, j, k], …] (three's ShapeUtils.triangulateShape(contour, [])). Each ring is
 * triangulated in an azimuthal plane about ITS OWN centre (`local: false` uses the
 * crater-centred plane — the gate's negative control), split until no edge is longer
 * than `maxEdgeDeg`, and returned as (d°, b°) about the crater: 6 numbers per triangle.
 */
export function meshRings(rings, triangulate, { maxEdgeDeg = 2, holeDeg = 0, local = true } = {}) {
    const out = [];
    const max2 = maxEdgeDeg * maxEdgeDeg;
    for (const r of rings) {
        const n = r.pts.length / 2;
        const F = local ? localFrame(r.pts) : null;
        const fwd = (d, b) => (F ? F.to(toVec(d, b)) : plane(d, b));
        const inv = (x, y) => (F ? fromVec(F.back(x, y)) : [Math.hypot(x, y), (Math.atan2(x, y) / DEG + 360) % 360]);
        const emit = (a, b, c, depth) => {
            const e1 = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, e2 = (b[0] - c[0]) ** 2 + (b[1] - c[1]) ** 2, e3 = (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2;
            const m = Math.max(e1, e2, e3);
            if (m > max2 && depth < 14) {
                if (m === e1) { const p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; emit(a, p, c, depth + 1); emit(p, b, c, depth + 1); }
                else if (m === e2) { const p = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2]; emit(a, b, p, depth + 1); emit(a, p, c, depth + 1); }
                else { const p = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2]; emit(a, b, p, depth + 1); emit(p, b, c, depth + 1); }
                return;
            }
            const tri = [a, b, c].map(([x, y]) => inv(x, y));
            if (holeDeg > 0 && tri.every(([d]) => d < holeDeg)) return;
            for (const [d, bb] of tri) out.push(d, bb);
        };
        const contour = [];
        for (let i = 0; i < n; i++) { const [x, y] = fwd(r.pts[2 * i], r.pts[2 * i + 1]); contour.push({ x, y }); }
        let tris;
        try { tris = triangulate(contour); } catch { continue; }
        for (const [i, j, k] of tris) emit([contour[i].x, contour[i].y], [contour[j].x, contour[j].y], [contour[k].x, contour[k].y], 0);
    }
    return Float32Array.from(out);
}

/**
 * A plain ear-clipping triangulator with the same contract as three's
 * ShapeUtils.triangulateShape(contour, []) — so the node gate can mesh the map
 * without three.js (the stage uses three's earcut). O(n²) per ring; fine here.
 */
export function earClip(contour) {
    const n = contour.length;
    if (n < 3) return [];
    let area = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) area += contour[j].x * contour[i].y - contour[i].x * contour[j].y;
    const idx = [];
    for (let i = 0; i < n; i++) idx.push(area > 0 ? i : n - 1 - i);         // counter-clockwise
    const P = (k) => contour[k];
    const cross = (a, b, c) => (P(b).x - P(a).x) * (P(c).y - P(a).y) - (P(b).y - P(a).y) * (P(c).x - P(a).x);
    const inTri = (a, b, c, p) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
    const out = [];
    let guard = 0;
    while (idx.length > 3 && guard < n * n) {
        guard++;
        let clipped = false;
        for (let i = 0; i < idx.length; i++) {
            const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
            if (cross(a, b, c) <= 0) continue;
            let ear = true;
            for (const k of idx) { if (k !== a && k !== b && k !== c && inTri(a, b, c, k)) { ear = false; break; } }
            if (!ear) continue;
            out.push([a, b, c]); idx.splice(i, 1); clipped = true; break;
        }
        if (!clipped) { const a = idx[0], b = idx[1], c = idx[2]; out.push([a, b, c]); idx.splice(1, 1); }   // degenerate remainder
    }
    if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
    return out;
}
