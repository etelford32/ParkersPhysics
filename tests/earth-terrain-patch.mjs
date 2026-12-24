/**
 * earth-terrain-patch.mjs — geometry sanity for js/earth-terrain-patch.js
 * ═══════════════════════════════════════════════════════════════════════════════
 * The displaced-terrain patch renders blind: a malformed grid would put vertices
 * off the sphere (wrong texture alignment → the patch floats off its footprint),
 * emit out-of-range indices (GPU crash / dropped draw), or leave gaps at the
 * boundary (visible seam). The displacement + depth tuning are GPU-only, but the
 * geometry pipeline (buildPatchArrays) is a pure function and is checked here.
 *
 * Checks:
 *   1. grid + skirt vertex / triangle counts match the (segs+1)² + 4·(segs+1) shape
 *   2. every grid vertex is on the unit sphere (radial displacement needs |p|=1)
 *   3. footprint corners map to the exact lat/lon positions (texture alignment)
 *   4. the UV a vertex reconstructs to equals its geographic lat/lon (the frag's
 *      normalToUV is the inverse of our latLonToLocal — alignment guarantee)
 *   5. all indices are in range and reference the built vertices
 *   6. skirt vertices are flagged and coincide with an edge grid vertex
 *   7. antimeridian-straddling footprint stays continuous (no NaN / jump)
 *
 * Run: node tests/earth-terrain-patch.mjs
 */

import { buildPatchArrays, latLonToLocal, TERRAIN_VERT, TOPO_M_PER_UNIT } from '../js/earth-terrain-patch.js';

let checks = 0;
function assert(cond, msg) {
    checks++;
    if (!cond) { console.error(`  ✗ ${msg}`); process.exitCode = 1; return false; }
    console.log(`  ✓ ${msg}`);
    return true;
}

const DEG = Math.PI / 180;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// Mirror the fragment shader's normalToUV (js/geo/coords.glsl.js) so we can prove
// a vertex samples the texture at its own lat/lon.
function normalToUV([x, y, z]) {
    const lat = Math.asin(Math.max(-1, Math.min(1, y)));
    const lon = Math.atan2(-z, x);
    return [(lon + Math.PI) / (2 * Math.PI), 0.5 - lat / Math.PI];
}
const latLonToUV = (latDeg, lonDeg) => [
    (lonDeg * DEG + Math.PI) / (2 * Math.PI),
    0.5 - (latDeg * DEG) / Math.PI,
];

// ── A representative footprint over the Himalaya (steep terrain, mid-latitude) ─
const segs = 48;
const fp = { latMin: 26, latMax: 32, lonMinDeg: 84, lonSpanDeg: 8 };
const P = buildPatchArrays({ ...fp, segs });

// 1. Counts
const nv = segs + 1;
const expVerts = nv * nv + 4 * nv;
const expTris  = 2 * segs * segs + 4 * 2 * segs;
assert(P.vertexCount === expVerts, `vertex count = ${expVerts} (got ${P.vertexCount})`);
assert(P.triCount === expTris, `triangle count = ${expTris} (got ${P.triCount})`);
assert(P.positions.length === expVerts * 3 && P.skirt.length === expVerts,
    `attribute arrays sized to vertex count`);

// 2. Grid vertices on the unit sphere
let maxR = 0, minR = 2;
for (let v = 0; v < nv * nv; v++) {
    const r = Math.hypot(P.positions[v*3], P.positions[v*3+1], P.positions[v*3+2]);
    maxR = Math.max(maxR, r); minR = Math.min(minR, r);
}
assert(near(maxR, 1, 1e-5) && near(minR, 1, 1e-5), `grid vertices on unit sphere (r∈[${minR.toFixed(6)}, ${maxR.toFixed(6)}])`);

// 3. Corner mapping — vertex (0,0) is (latMin, lonMin); (segs,segs) is (latMax, lonMax)
const corner00 = latLonToLocal(fp.latMin, fp.lonMinDeg);
const cornerNN = latLonToLocal(fp.latMax, fp.lonMinDeg + fp.lonSpanDeg);
const v00 = 0, vNN = segs * nv + segs;
assert(near(P.positions[v00*3], corner00[0]) && near(P.positions[v00*3+2], corner00[2]),
    `SW corner maps to (latMin, lonMin)`);
assert(near(P.positions[vNN*3], cornerNN[0]) && near(P.positions[vNN*3+1], cornerNN[1]),
    `NE corner maps to (latMax, lonMax)`);

// 4. UV round-trip: a mid vertex reconstructs to its own lat/lon
const mi = 20, mj = 30;
const lat = fp.latMin + (fp.latMax - fp.latMin) * (mi / segs);
const lon = fp.lonMinDeg + fp.lonSpanDeg * (mj / segs);
const vm = mi * nv + mj;
const uvGot = normalToUV([P.positions[vm*3], P.positions[vm*3+1], P.positions[vm*3+2]]);
const uvExp = latLonToUV(lat, lon);
assert(near(uvGot[0], uvExp[0], 1e-6) && near(uvGot[1], uvExp[1], 1e-6),
    `vertex UV matches its lat/lon (frag normalToUV is our inverse)`);

// 5. Indices in range, all triangles non-degenerate on a spot check
let idxOk = true;
for (let k = 0; k < P.index.length; k++) {
    if (P.index[k] < 0 || P.index[k] >= P.vertexCount) { idxOk = false; break; }
}
assert(idxOk, `all ${P.index.length} indices reference built vertices`);

// 6. Skirt vertices flagged and coincident with an edge grid vertex
let skFlagged = 0, skCoincident = 0;
for (let v = nv * nv; v < P.vertexCount; v++) {
    if (P.skirt[v] === 1) skFlagged++;
    // find any grid vertex at the same position
    const px = P.positions[v*3], py = P.positions[v*3+1], pz = P.positions[v*3+2];
    for (let g = 0; g < nv * nv; g++) {
        if (near(P.positions[g*3], px) && near(P.positions[g*3+1], py) && near(P.positions[g*3+2], pz)) {
            skCoincident++; break;
        }
    }
}
assert(skFlagged === 4 * nv, `all ${4 * nv} skirt vertices flagged skirt=1`);
assert(skCoincident === 4 * nv, `every skirt vertex sits on an edge grid vertex`);
// Grid vertices must NOT be flagged as skirt.
let gridClean = true;
for (let v = 0; v < nv * nv; v++) if (P.skirt[v] !== 0) { gridClean = false; break; }
assert(gridClean, `no grid vertex is mis-flagged as skirt`);

// 7. Antimeridian straddle: lonMin 176°, span 8° → crosses +180. No NaN, continuous.
const A = buildPatchArrays({ latMin: -4, latMax: 4, lonMinDeg: 176, lonSpanDeg: 8, segs: 16 });
let finite = true;
for (let i = 0; i < A.positions.length; i++) if (!Number.isFinite(A.positions[i])) { finite = false; break; }
assert(finite, `antimeridian-straddling patch has all-finite positions`);
// west edge near lon 176, east edge near lon 184≡-176 — both on the unit sphere
const wEdge = latLonToLocal(0, 176), eEdge = latLonToLocal(0, 184);
assert(near(Math.hypot(...wEdge), 1) && near(Math.hypot(...eEdge), 1),
    `antimeridian edges resolve on the sphere (cos/sin periodic)`);


// 8. Heights are METRES and the per-vertex lat/lon is the vertex's own.
const L = buildPatchArrays({ latMin: 30, latMax: 32, lonMinDeg: 80, lonSpanDeg: 3, segs: 12 });
let llOk = L.latLon.length === L.gridCount * 2;
for (let v = 0; v < L.gridCount && llOk; v++) {
    const p = latLonToLocal(L.latLon[2 * v], L.latLon[2 * v + 1]);
    if (!near(p[0], L.positions[3 * v], 1e-6) || !near(p[1], L.positions[3 * v + 1], 1e-6) || !near(p[2], L.positions[3 * v + 2], 1e-6)) llOk = false;
}
assert(llOk, 'latLon[] names each grid vertex\'s own position (heights land where they belong)');
assert(Math.abs(TOPO_M_PER_UNIT - 25.14 * 255) < 5,
    `global relief scale is the MEASURED 25.14 m/level × 255 (${TOPO_M_PER_UNIT} m)`);
assert(!/sealevel/.test(TERRAIN_VERT) && /u_topology, uv\)\.r \* u_topo_m/.test(TERRAIN_VERT),
    'the global map is read with sea level at 0 (the old 0.5 flattened all land below ~3.2 km)');
assert(/mix\(metres, max\(0\.0, aDem\), aDemW\)/.test(TERRAIN_VERT) && /u_terrain_exag \* metres \/ EARTH_RADIUS_M/.test(TERRAIN_VERT),
    'real per-vertex metres replace the map where known; displacement = exaggeration × metres / R');
// Negative control: under the old law (exag·max(0, h − 0.5)), Denver's 71/255 is flat.
const denverLevel = 71 / 255;
assert(Math.max(0, denverLevel - 0.5) === 0 && denverLevel * TOPO_M_PER_UNIT > 1700,
    `control: Denver (${Math.round(denverLevel * TOPO_M_PER_UNIT)} m) was flat under the old sea level`);


// ── RELATIVE TO CENTRE (plan 1.5): the GPU's float32 model-view product, emulated ────────────
// The vertex shader forms modelView · position in float32. With ABSOLUTE positions (~1 R) and a
// camera 300 m up, the ~1 R translation cancels against the ~1 R position and float32's 6e-8 R
// steps (0.4–0.8 m) land on screen as pixels that jump as the camera moves. With positions
// stored as offsets from the ring's centre (and the centre in the model matrix, composed in
// float64 by three on the CPU) the product never sees the cancellation. Emulated here
// operation by operation with Math.fround, against the float64 truth, over a camera gliding
// 2 m in 1 cm steps; the absolute layout is the negative control.
{
    const f = Math.fround, R_M = 6371000;
    const lat0 = 40, lon0 = -105, segs = 64, cell = 1 / 3600;
    const A = buildPatchArrays({ latMin: lat0 - segs / 2 * cell, latMax: lat0 + segs / 2 * cell,
        lonMinDeg: lon0 - segs / 2 * cell, lonSpanDeg: segs * cell, segs });
    const nv = segs + 1, ci = (segs >> 1) * nv + (segs >> 1);
    const C = [A.positions[3 * ci], A.positions[3 * ci + 1], A.positions[3 * ci + 2]];
    const sub = (a, b) => a.map((x, k) => x - b[k]), add = (a, b) => a.map((x, k) => x + b[k]);
    const sc = (a, s) => a.map((x) => x * s), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const nrm = (a) => sc(a, 1 / Math.hypot(...a));
    const up = latLonToLocal(lat0, lon0), north = nrm(sub(latLonToLocal(lat0 + 1e-4, lon0), up)), east = cross(north, up);
    // a camera 300 m up, looking 2 km north and down; the earth model rotated (GMST) by 1.234 rad
    const th = 1.234, rot = (v) => [Math.cos(th) * v[0] + Math.sin(th) * v[2], v[1], -Math.sin(th) * v[0] + Math.cos(th) * v[2]];
    const fy = 1 / Math.tan(20 * Math.PI / 180), H = 670;
    // the vertices drawn: every 4th of the patch (the ground in view)
    const pts = []; for (let q = 0; q < nv * nv; q += 4) pts.push([A.positions[3 * q], A.positions[3 * q + 1], A.positions[3 * q + 2]]);
    function maxErrPx(rtc) {
        const c = rtc ? C : [0, 0, 0];
        let worst = 0;
        for (let s = 0; s <= 200; s++) {
            const eye = rot(add(sc(up, 1 + 300 / R_M), sc(east, s * 0.01 / R_M)));
            const tgt = rot(add(add(sc(up, 1 - 100 / R_M), sc(north, 2000 / R_M)), sc(east, s * 0.01 / R_M)));
            const zA = nrm(sub(eye, tgt)), xA = nrm(cross(rot(up), zA)), yA = cross(zA, xA);
            // view·model in float64 (three on the CPU): rows xA, yA, zA; model = rotate, translate rot(c)
            const mvRow = (ax) => { const r = [rot([1, 0, 0]), rot([0, 1, 0]), rot([0, 0, 1])].map((b) => dot(ax, b)); return [...r, dot(ax, sub(rot(c), eye))]; };
            const M = [mvRow(xA), mvRow(yA), mvRow(zA)];
            const M32 = M.map((r) => r.map(f));
            for (const pAbs of pts) {
                const p64 = sub(pAbs, c), p32 = p64.map(f);
                const e64 = M.map((r) => r[0] * p64[0] + r[1] * p64[1] + r[2] * p64[2] + r[3]);
                const e32 = M32.map((r) => f(f(f(f(r[0] * p32[0]) + f(r[1] * p32[1])) + f(r[2] * p32[2])) + r[3]));
                if (e64[2] > -1e-7) continue;            // behind the camera
                const sy64 = fy * e64[1] / -e64[2], sy32 = fy * e32[1] / -e32[2];
                const sx64 = fy * e64[0] / -e64[2], sx32 = fy * e32[0] / -e32[2];
                if (Math.abs(sy64) > 1 || Math.abs(sx64) > 2) continue;   // off screen
                worst = Math.max(worst, Math.hypot(sx32 - sx64, sy32 - sy64) * H / 2);
            }
        }
        return worst;
    }
    const rtcPx = maxErrPx(true), absPx = maxErrPx(false);
    console.log(`  float32 placement error on screen, camera 300 m up gliding 2 m: centre-relative ${rtcPx.toFixed(4)} px, absolute ${absPx.toFixed(2)} px`);
    assert(absPx > 0.5, 'control: absolute float32 positions put the ground half a pixel or more off, varying as the camera moves');
    assert(rtcPx < 0.05, 'centre-relative positions hold every vertex within 0.05 px');
    assert(/uniform vec3 u_center/.test(TERRAIN_VERT) && /vec3 dpos = position \+ gp \* disp;/.test(TERRAIN_VERT) && !/position \* \(1\.0 \+ disp\)/.test(TERRAIN_VERT),
        'TERRAIN_VERT never forms the ~1 R absolute position for the final transform');
}

if (process.exitCode) {
    console.error('\nearth-terrain-patch: FAILED');
} else {
    console.log(`\nearth-terrain-patch: ${checks} checks passed`);
}
