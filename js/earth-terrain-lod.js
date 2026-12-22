/**
 * earth-terrain-lod.js — the nested rings of EarthView's 3D terrain (a geometry clipmap). PURE.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * Until 2026-12 the 3D terrain was ONE 128-cell grid laid over the camera's footprint: about
 * 200 m a cell at the camera floor whatever the elevation source could give (GLO-30 is 30 m),
 * and NOTHING past the footprint — from the floor the camera tilts to the horizon, 560 km away,
 * and every mountain beyond ±12 km was the smooth globe. A mesh that is fine where you look and
 * coarse far away is a CLIPMAP (Losasso & Hoppe 2004): L square grids of the same vertex count,
 * each twice the cell and twice the span of the one inside it, all centred on the point under
 * the camera. Distance and cell size grow together, so a cell subtends about the same angle at
 * every ring. This module is the geometry of that arrangement; js/earth-terrain-patch.js draws
 * it. Every rule here is gated in tests/earth-terrain-lod.mjs.
 *
 * THE GRID IS A LATTICE, NOT A WINDOW. Level k's vertices sit at integer multiples of its cell
 * (lat = (I + i)·cellLat, lon = (J + j)·cellLon) and its origin index is EVEN, so every other
 * vertex of level k is a vertex of level k+1. Consequences, each load-bearing:
 *   · panning never slides the mesh under the ground: a level only ever moves by whole cells
 *     (re-snaps), and a re-snapped vertex lands on the same lattice point another vertex held;
 *   · a child's outer edge lies EXACTLY on its parent's grid lines, so the parent can cut a hole
 *     for it out of whole quads (`holeFor`) — no fragment discard, no overlap, no z-fighting;
 *   · the child's edge vertices are MORPHED to the parent's surface (`sampleParent`: exact at the
 *     shared vertices, linear between them, which is the parent triangle's edge) — the seam is
 *     closed by construction, and the skirts only hide T-junction slivers.
 * The cell sizes are powers of two of ONE ARC-SECOND (GLO-30's own latitude posting), and the
 * longitude cell is the latitude cell times a POWER OF TWO near 1/cos φ (`lonFactor`), so cells
 * stay within √2 of square and the factor only changes at discrete latitudes (with hysteresis).
 *
 * HOW FINE: the finest cell is the smallest power-of-two arc-second cell that spans
 * `PX_PER_CELL` screen pixels at the point under the camera (`pixelMetres`) and is never finer
 * than the source (1″ ≈ 31 m). The rings reach the HORIZON (capped at `MAX_REACH_DEG`) or stop
 * at `MAX_LEVELS`; a level that would cross ±`MAX_LAT` is not built (the tiles end at ±85°).
 *
 * WATER AND SHADOW CROSS THE RINGS. Each ring is routed and shadowed on its own grid, which on
 * its own would make a great river vanish where it enters a finer ring (an inner ring counts only
 * the area inside it) and cut every long shadow at a ring edge. So:
 *   · `parentInflow` hands the area the parent ring routes ACROSS the child's edge to the child
 *     vertex it enters at (parent cells strictly outside → the edge vertex inside, area converted
 *     to child cells); the child adds it down its own flow path (js/earth-drainage.js `inflow`);
 *   · the parent's light pass also runs with the child's area REMOVED AS AN OCCLUDER
 *     (js/earth-terrain-light.js `externalShadow`), which is the shadow cast INTO the child by
 *     terrain outside it; the child takes it (`inheritMask`) along with what the parent itself
 *     inherited, so a shadow cast from the outermost ring reaches the innermost.
 */

export const ARCSEC = 1 / 3600;                 // degrees
export const ARCSEC_M = 6371008.8 * Math.PI / 180 / 3600;   // metres of latitude in 1″ (30.92)
export const SEGS = 256;                        // cells per side of every level (divisible by 4)
export const PX_PER_CELL = 4;                   // finest cell ≈ this many pixels under the camera
export const MIN_CELL_ARCSEC = 1;               // GLO-30's posting — nothing finer is drawn
export const MAX_LEVELS = 8;
export const MAX_REACH_DEG = 12;                // the rings stop here even if the horizon is farther
export const MAX_LAT = 84.5;                    // the elevation tiles end at ±85°
export const MORPH_BAND = SEGS / 8;             // cells over which a level blends into its parent
/**
 * RE-SNAP HYSTERESIS (plan 3.2, measured 2026-12-21): a ring re-centred on the camera every time
 * the camera moved TWO of its cells — at the ground the finest ring (1″ cells) every 62 m, each
 * re-centre a new 256² mesh (~19 ms on the main thread), new heights and new light / drainage /
 * detail passes. A ring now stays where it is until the camera is LAG_CELLS of its own cells off
 * its centre. The nesting still holds: a child at most LAG cells off the camera inside a parent
 * at most LAG of ITS cells off — the child's far edge reaches 2·LAG + SEGS/2 = 192 of the parent's
 * 256 child-cell half-width (holeFor needs it a parent cell inside). `lagCells: 0` is the old
 * rule and the gate's negative control.
 */
export const LAG_CELLS = SEGS / 8;

/**
 * RINGS LEAD A LOW VIEW (plan 3.3, measured 2026-12-21). Concentric rings spend half their
 * vertices behind the camera, and in a low, near-horizontal view (Fly mode) every cell beyond the
 * finest ring is 10–20 px tall on screen (4 px is the target under the camera; a ring's cells are
 * 1/64–1/128 rad at its own distance band, whatever the ring). While the view is low each ring's
 * centre moves LEAD × half its span ahead along the (quantised) heading, so the same vertices
 * cover 1 + LEAD times as far forward and a cell at a given distance is 1 + LEAD times finer.
 * Nesting costs margin: child half-span S/4·(1 + LEAD) plus both lags (½λ + λ, in parent cells) +
 * rounding must stay inside S/2 − 1 — with LEAD 0.5 the lag drops to LEAD_LAG_CELLS (16). The
 * outermost ring must still reach the horizon BEHIND the camera. The heading is quantised to
 * HEADING_STEP with hysteresis: turning further re-centres every ring (one rebuild per turn).
 * The lead switches on below LEAD_ON_DEG of pitch and off above LEAD_OFF_DEG. `lead: 0` is the
 * old camera-centred rings and the gate's control.
 */
export const LEAD = 0.5;
export const LEAD_LAG_CELLS = 16;
export const HEADING_STEP = 45;
export const HEADING_HOLD = 35;              // keep the quantised heading while within this of it
export const LEAD_ON_DEG = 35;               // view pitch below the horizon (deg)
export const LEAD_OFF_DEG = 45;

/** The quantised heading (deg, clockwise from north) a plan leads along, with hysteresis. */
export function leadHeading(headingDeg, prev = null) {
    if (headingDeg == null || !Number.isFinite(headingDeg)) return null;
    const h = ((headingDeg % 360) + 360) % 360;
    if (prev != null) {
        const d = Math.abs(((h - prev + 540) % 360) - 180);
        if (d <= HEADING_HOLD) return prev;
    }
    return (Math.round(h / HEADING_STEP) * HEADING_STEP) % 360;
}

/** How far the rings lead (fraction of half a span): LEAD while the view is low, with hysteresis. */
export function leadFraction(pitchDownDeg, prevLead = 0, lead = LEAD) {
    if (pitchDownDeg == null || !Number.isFinite(pitchDownDeg) || !(lead > 0)) return 0;
    const limit = prevLead > 0 ? LEAD_OFF_DEG : LEAD_ON_DEG;
    return pitchDownDeg < limit ? lead : 0;
}
const R_KM = 6371.0088;

/** Ground metres per screen pixel straight below a camera `altKm` up (vertical fov in degrees). */
export function pixelMetres(altKm, fovDeg, heightPx) {
    return altKm * 1000 * 2 * Math.tan(fovDeg * Math.PI / 360) / Math.max(1, heightPx);
}

/**
 * Longitude cell ÷ latitude cell: a power of two near 1/cos φ, in [1, 8]. Kept at `prev` while
 * the ideal stays within 2^±0.65 of it (hysteresis: a camera parked on a threshold latitude
 * must not rebuild every level on every frame).
 */
export function lonFactor(latDeg, prev = null) {
    const ideal = 1 / Math.max(1e-6, Math.cos(latDeg * Math.PI / 180));
    if (prev && Math.abs(Math.log2(ideal / prev)) <= 0.65) return prev;
    return Math.min(8, Math.max(1, 2 ** Math.round(Math.log2(ideal))));
}

/** The finest cell (arc-seconds, a power of two ≥ MIN_CELL_ARCSEC), with hysteresis against `prev`. */
export function finestCellArcsec(targetM, prev = null) {
    if (prev && targetM / (prev * ARCSEC_M) > 0.4 && targetM / (prev * ARCSEC_M) <= 1.25) return prev;
    const m = Math.max(0, Math.ceil(Math.log2(Math.max(1e-9, targetM / ARCSEC_M))));
    return Math.max(MIN_CELL_ARCSEC, 2 ** m);
}

/** Great-circle angle (deg) from the point below a camera `altKm` up to its horizon. */
export function horizonDeg(altKm) {
    return Math.acos(R_KM / (R_KM + Math.max(0, altKm))) * 180 / Math.PI;
}

/**
 * The rings for a camera above (lat, lon).
 * @returns {{ c0Arcsec, lonFactor, reachDeg, pixelM, levels: Array<{k, cellLat, cellLon, I, J,
 *            latMin, latMax, lonMin, lonSpan, segs, key}> }}
 *   levels[0] is the finest; lonMin is UNWRAPPED (same convention as buildPatchArrays).
 */
export function planClipmap({
    lat, lon, altKm, fovDeg = 40, heightPx = 900, segs = SEGS,
    pxPerCell = PX_PER_CELL, maxLevels = MAX_LEVELS, maxReachDeg = MAX_REACH_DEG,
    prev = null, reachAltKm = null, lagCells = LAG_CELLS,
    headingDeg = null, pitchDownDeg = null, lead = LEAD,
}) {
    const pixelM = pixelMetres(altKm, fovDeg, heightPx);
    const c0Arcsec = finestCellArcsec(pxPerCell * pixelM, prev?.c0Arcsec ?? null);
    const f = lonFactor(lat, prev?.lonFactor ?? null);
    // altKm sizes the finest cell (height above the GROUND looked at); the horizon is a matter
    // of height above SEA LEVEL (reachAltKm when the caller knows both — a camera 300 m above a
    // 3 km plateau still sees ~200 km).
    const reachDeg = Math.min(maxReachDeg, horizonDeg(reachAltKm ?? altKm));
    const L = leadFraction(pitchDownDeg, prev?.lead ?? 0, lead);
    const hq = L > 0 ? leadHeading(headingDeg, prev?.lead > 0 ? prev.heading : null) : null;
    const lag = L > 0 ? Math.min(lagCells, LEAD_LAG_CELLS) : lagCells;
    // The lead in this plan's own cells: north in latitude cells, east in longitude cells (a
    // longitude cell is f latitude cells wide in degrees, cos φ of that on the ground).
    const hr = (hq ?? 0) * Math.PI / 180;
    const leadN = L * (segs / 2) * Math.cos(hr);
    const leadE = L * (segs / 2) * Math.sin(hr) / (Math.max(1e-6, Math.cos(lat * Math.PI / 180)) * f);
    const levels = [];
    for (let k = 0; k < maxLevels; k++) {
        const cellLat = c0Arcsec * 2 ** k * ARCSEC, cellLon = cellLat * f;
        const cI = lat / cellLat + leadN, cJ = lon / cellLon + leadE;   // the ring's target centre
        let I = 2 * Math.round((cI - segs / 2) / 2);
        let J = 2 * Math.round((cJ - segs / 2) / 2);
        // Keep the previous origin while the camera is within lagCells of that ring's centre
        // (same lattice only: same finest cell, longitude factor and size).
        const p = prev?.levels?.[k];
        if (lag > 0 && p && p.cellLat === cellLat && p.cellLon === cellLon && p.segs === segs
            && (prev.lead ?? 0) === L && (prev.heading ?? null) === hq
            && Math.abs(cI - (p.I + segs / 2)) <= lag
            && Math.abs(cJ - (p.J + segs / 2)) <= lag) { I = p.I; J = p.J; }
        const latMin = I * cellLat, latMax = (I + segs) * cellLat;
        if (latMin < -MAX_LAT || latMax > MAX_LAT || segs * cellLon > 360) break;
        levels.push({
            k, cellLat, cellLon, I, J, latMin, latMax,
            lonMin: J * cellLon, lonSpan: segs * cellLon, segs,
            key: `${k}:${c0Arcsec}:${f}:${I}:${J}:${segs}`,
        });
        // A ring may lag the camera by `lag` cells and lead it by L·S/2, so it must reach the
        // horizon BEHIND the camera from that far off (its shortest side).
        const backN = segs / 2 - lag - Math.abs(leadN);
        const backE = (segs / 2 - lag - Math.abs(leadE)) * f * Math.cos(lat * Math.PI / 180);
        // (lead 0 keeps the old latitude-only rule exactly)
        if ((L > 0 ? Math.min(backN, backE) : backN) * cellLat >= reachDeg) break;
    }
    return { c0Arcsec, lonFactor: f, reachDeg, pixelM, levels, lead: L, heading: hq };
}

/**
 * Where a child level sits in its parent, in PARENT cells: rows [i0, i0+size), cols [j0, j0+size)
 * are the parent's hole. Null when the two are not one ring apart on one lattice, or the child is
 * not at least one parent cell inside the parent's edge.
 */
export function holeFor(parent, child) {
    if (!parent || !child || parent.segs !== child.segs) return null;
    if (Math.abs(parent.cellLat - 2 * child.cellLat) > 1e-12 * parent.cellLat) return null;
    if (Math.abs(parent.cellLon - 2 * child.cellLon) > 1e-12 * parent.cellLon) return null;
    const di = child.I - 2 * parent.I, dj = child.J - 2 * parent.J;
    if (di % 2 || dj % 2) return null;
    const i0 = di / 2, j0 = dj / 2, size = child.segs / 2;
    if (i0 < 1 || j0 < 1 || i0 + size > parent.segs - 1 || j0 + size > parent.segs - 1) return null;
    return { i0, j0, size };
}

/**
 * A parent field read at the child's grid vertices: bilinear on the parent grid (patch order, row
 * i = 0 SOUTH), which is EXACT at the vertices the two share and LINEAR along the parent's grid
 * lines — the parent triangles' edges, so a child edge morphed to it meets the parent with no crack.
 * `weights` (parent, 1 known): a child vertex is known only where all four parent nodes are.
 * @returns {{ v: Float32Array, w: Float32Array }} per child grid vertex
 */
export function sampleParent(values, parent, child, { stride = 1, comp = 0, weights = null } = {}) {
    const ps = parent.segs, pv = ps + 1, cv = child.segs + 1;
    const v = new Float32Array(cv * cv), w = new Float32Array(cv * cv);
    for (let i = 0; i < cv; i++) {
        const fi = (child.I + i) / 2 - parent.I;
        const i0 = Math.min(ps - 1, Math.max(0, Math.floor(fi))), ti = fi - i0;
        for (let j = 0; j < cv; j++) {
            const fj = (child.J + j) / 2 - parent.J;
            const j0 = Math.min(ps - 1, Math.max(0, Math.floor(fj))), tj = fj - j0;
            if (fi < 0 || fj < 0 || fi > ps || fj > ps) continue;
            const a = i0 * pv + j0, b = a + 1, c = a + pv, d = c + 1;
            if (weights && !(weights[a] > 0.5 && weights[b] > 0.5 && weights[c] > 0.5 && weights[d] > 0.5)) continue;
            const at = (q) => values[q * stride + comp];
            v[i * cv + j] = (at(a) * (1 - tj) + at(b) * tj) * (1 - ti) + (at(c) * (1 - tj) + at(d) * tj) * ti;
            w[i * cv + j] = 1;
        }
    }
    return { v, w };
}

/**
 * A ring's vertex values read at one (lat, lon): bilinear between the four vertices of the cell
 * that holds the point — the same interpolation the mesh draws between its vertices (row i is
 * latitude, column j longitude, as buildPatchArrays lays them out). Null outside the ring or where
 * any of the four is not known (weight < ½): the caller must not invent a height there.
 */
export function sampleLevel(values, weights, level, latDeg, lonDeg) {
    if (!values || !level) return null;
    const segs = level.segs, nv = segs + 1;
    const lonC = level.lonMin + level.lonSpan / 2;
    const lon = lonDeg + 360 * Math.round((lonC - lonDeg) / 360);
    const fi = (latDeg - level.latMin) / level.cellLat, fj = (lon - level.lonMin) / level.cellLon;
    if (!(fi >= 0 && fj >= 0 && fi <= segs && fj <= segs)) return null;
    const i0 = Math.min(segs - 1, Math.floor(fi)), j0 = Math.min(segs - 1, Math.floor(fj));
    const ti = fi - i0, tj = fj - j0;
    const a = i0 * nv + j0, b = a + 1, c = a + nv, d = c + 1;
    if (weights && !(weights[a] > 0.5 && weights[b] > 0.5 && weights[c] > 0.5 && weights[d] > 0.5)) return null;
    return (values[a] * (1 - tj) + values[b] * tj) * (1 - ti) + (values[c] * (1 - tj) + values[d] * tj) * ti;
}

/** A 0/1 parent mask read at the child's vertices (bilinear ≥ ½). */
export function inheritMask(mask, parent, child) {
    const { v } = sampleParent(mask, parent, child);
    const out = new Float32Array(v.length);
    for (let q = 0; q < v.length; q++) out[q] = v[q] >= 0.5 ? 1 : 0;
    return out;
}

/** The viewer's position in a level's PATCH UV (east, north 0→1), longitude unwrapped near the level. */
export function viewerUv(level, latDeg, lonDeg) {
    const lonC = level.lonMin + level.lonSpan / 2;
    const lon = lonDeg + 360 * Math.round((lonC - lonDeg) / 360);
    return [(lon - level.lonMin) / level.lonSpan, (latDeg - level.latMin) / (level.latMax - level.latMin)];
}

/**
 * How far a vertex has blended into its parent (the JS twin of TERRAIN_VERT's morph): 0 inside,
 * rising over `band` cells to 1 at (segs/2 − 2) cells from the viewer (Chebyshev), and 1 on the
 * level's own edge whatever the viewer does — the edge is what must meet the parent.
 */
export function morphAlpha(uv, view = null, segs = SEGS, band = MORPH_BAND) {
    // `view` is kept for callers but no longer used: the band is measured from the ring's
    // CENTRE, which is the old viewer-centred law exactly when the camera is at the centre, and
    // keeps the full band on every side when the ring lags or leads the camera.
    const edge = Math.min(uv[0], uv[1], 1 - uv[0], 1 - uv[1]) < 1e-6;
    if (edge) return 1;
    const d = Math.max(Math.abs(uv[0] - 0.5), Math.abs(uv[1] - 0.5)) * segs;
    return Math.min(1, Math.max(0, (d - (segs / 2 - 2 - band)) / band));
}

/**
 * Area the parent routes INTO the child, per child grid vertex, in CHILD cells. `drain` is the
 * parent's js/earth-drainage.js result (kernel order: row r = 0 NORTH; `acc` already includes
 * whatever the parent itself was handed). A parent cell strictly outside the child whose D8
 * receiver is inside it (edge included) hands its whole upstream area to the child vertex at that
 * receiver — the vertex the two levels share there.
 */
export function parentInflow(drain, parent, child, childCellKm2) {
    const cv = child.segs + 1, inflow = new Float32Array(cv * cv);
    const hole = holeFor(parent, child);
    if (!drain?.acc || !drain.downstream || !hole || !(childCellKm2 > 0)) return inflow;
    const ps = parent.segs, pv = ps + 1, ratio = drain.cellKm2 / childCellKm2;
    const inside = (i, j) => i >= hole.i0 && i <= hole.i0 + hole.size && j >= hole.j0 && j <= hole.j0 + hole.size;
    for (let c = 0; c < pv * pv; c++) {
        const d = drain.downstream[c];
        if (d < 0) continue;
        const ic = ps - Math.floor(c / pv), jc = c % pv;
        if (inside(ic, jc)) continue;
        const id = ps - Math.floor(d / pv), jd = d % pv;
        if (!inside(id, jd)) continue;
        inflow[(id - hole.i0) * 2 * cv + (jd - hole.j0) * 2] += drain.acc[c] * ratio;
    }
    return inflow;
}
