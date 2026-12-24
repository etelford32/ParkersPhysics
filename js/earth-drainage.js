/**
 * earth-drainage.js — modelled drainage on EarthView's 3D terrain patch. PURE: no three.js, no DOM.
 *
 * WHERE WATER WOULD GO, NOT A MAP OF RIVERS. The patch already carries real elevation at every
 * vertex (Climalytix's tiles through js/dem-tiles.js). This runs the Mars page's flow code on it —
 * js/terrain-wfc.js `flowAccumulation`, imported, never copied: priority-flood pit filling
 * (Barnes 2014), D8 steepest descent on the filled surface, upstream area accumulated high → low —
 * and keeps the cells whose upstream area passes a threshold. What it draws is therefore a
 * DRAINAGE MODEL at the mesh's resolution: it puts channels in valley floors because that is where
 * the elevation sends water, and the page says so. It knows nothing of rainfall, aridity,
 * infiltration, dams or canals: a dry wash and a great river with the same upstream area look alike.
 *
 * Rules, each gated in tests/earth-drainage.mjs:
 *   · CONVERGENCE, NOT PATH LENGTH (the Mars recipe's rule): on a tilted plane D8 degenerates into
 *     parallel columns whose accumulation grows to ≈ `cells` with no channel at all, so a channel
 *     needs ≥ CONVERGENCE × cells upstream CELLS — a plane draws nothing (the control).
 *   · UPSTREAM AREA IS A LOWER BOUND: water entering across the patch edge is not counted (the
 *     patch is all the elevation there is), so a great river crossing the view appears only from
 *     where enough area has gathered inside it. `area` says so in its name (`areaInsideKm2`). Inside
 *     the nested rings (js/earth-terrain-lod.js) an inner ring is handed the area the ring outside
 *     it routes across its edge (`inflow`), so the bound is the OUTERMOST ring's, not each ring's.
 *   · THE SEA ENDS A RIVER: cells at or below sea level are clamped to 0 for the flood (bathymetry
 *     is not drawn) and no channel is drawn on them.
 *   · A HOLE IN THE ELEVATION STOPS THE MODEL: routing across missing ground would invent a course,
 *     so any hole returns `state: 'holes'` and nothing is drawn.
 *   · Cells are routed with unit spacing (the kernel's D8), which on this lat/lon grid means an
 *     east–west step is shorter than a north–south one by cos φ — DISCLOSED, small below ~50°.
 */
import { flowAccumulation } from './terrain-wfc.js';

/** Upstream cells per grid edge a channel needs (the Mars recipe's ramp starts at 1.0 × cells). */
export const CONVERGENCE = 1.25;
const KM_PER_DEG = 111.195;

/** Area of one grid cell (km²) at the box's middle latitude — the unit of `acc` and `inflow`. */
export function cellAreaKm2(box) {
    const latMid = (box.latMin + box.latMax) / 2;
    const dyKm = (box.latMax - box.latMin) / box.segs * KM_PER_DEG;
    const dxKm = box.lonSpan / box.segs * KM_PER_DEG * Math.cos(latMid * Math.PI / 180);
    return dxKm * dyKm;
}

/**
 * @param {Float32Array} h  patch heights in PATCH vertex order (row i = 0 SOUTH, (segs+1)² values)
 * @param {Float32Array} w  1 where the height is known
 * @param {{latMin,latMax,lonMin,lonSpan,segs}} box
 * @returns {{ state:'ok'|'holes', cells, threshold, cellKm2, segments:Array, channelCells, maxAreaKm2 }}
 *   segments: { a:[u,v], b:[u,v], areaInsideKm2, order } in PATCH uv (u east 0→1, v SOUTH 0 → NORTH 1)
 */
export function drainageNetwork(h, w, box, { convergence = CONVERGENCE, inflow = null } = {}) {
    const nv = box.segs + 1, n = nv * nv;
    const elev = new Float64Array(n), sea = new Uint8Array(n);
    for (let i = 0; i < nv; i++) {
        const r = box.segs - i;                       // kernel row 0 = NORTH
        for (let j = 0; j < nv; j++) {
            const k = i * nv + j;
            if (!(w[k] > 0.5) || !Number.isFinite(h[k])) return { state: 'holes', segments: [], channelCells: 0 };
            const z = h[k];
            sea[r * nv + j] = z <= 0 ? 1 : 0;
            elev[r * nv + j] = Math.max(0, z);
        }
    }
    const cellKm2 = cellAreaKm2(box);
    const drain = flowAccumulation(elev, nv, Math.sqrt(cellKm2) * 1000);
    const threshold = convergence * nv;
    // INFLOW (2026-12, the nested rings — js/earth-terrain-lod.js parentInflow): area routed INTO
    // this grid across its edge by a coarser grid outside it, in cells of THIS grid, per patch
    // vertex. Accumulation is additive along the flow path, so it is added down the receiver chain
    // from where it enters. No inflow ⇒ `acc` IS the kernel's accumulation (bit-identical).
    const acc = Float64Array.from(drain.accumulation);
    if (inflow) {
        for (let i = 0; i < nv; i++) {
            for (let j = 0; j < nv; j++) {
                const a = inflow[i * nv + j];
                if (!(a > 0)) continue;
                for (let c = (box.segs - i) * nv + j, guard = 0; c >= 0 && guard < n; c = drain.downstream[c], guard++) acc[c] += a;
            }
        }
    }

    // Strahler order over the channel network (upstream first = high → low on the filled surface).
    const isCh = new Uint8Array(n);
    let channelCells = 0, maxAcc = 0;
    for (let c = 0; c < n; c++) {
        if (acc[c] >= threshold && !sea[c]) { isCh[c] = 1; channelCells++; }
        if (!sea[c] && acc[c] > maxAcc) maxAcc = acc[c];
    }
    const order = new Uint8Array(n), top = new Uint8Array(n), cnt = new Uint8Array(n);
    const byHeight = Array.from({ length: n }, (_, i) => i).filter((c) => isCh[c])
        .sort((a, b) => (drain.filled[b] - drain.filled[a]) || (a - b));
    for (const c of byHeight) {
        if (order[c] === 0) order[c] = 1;
        const d = drain.downstream[c];
        if (d < 0 || !isCh[d]) continue;
        if (order[c] > top[d]) { top[d] = order[c]; cnt[d] = 1; } else if (order[c] === top[d]) cnt[d]++;
        order[d] = Math.max(order[d], cnt[d] >= 2 ? top[d] + 1 : top[d]);
    }

    const uvOf = (c) => { const x = c % nv, r = (c - x) / nv; return [x / box.segs, (box.segs - r) / box.segs]; };
    const segments = [];
    for (const c of byHeight) {
        const d = drain.downstream[c];
        if (d < 0) continue;
        // A channel runs to its downstream cell even when that cell is the sea (the mouth).
        segments.push({ a: uvOf(c), b: uvOf(d), areaInsideKm2: acc[c] * cellKm2, order: order[c] });
    }
    return {
        state: 'ok', cells: nv, threshold, cellKm2, segments, channelCells,
        minAreaKm2: threshold * cellKm2, maxAreaKm2: maxAcc * cellKm2,
        resolutionKm: Math.sqrt(cellKm2),
        // Kernel order (row 0 NORTH): what a finer grid inside this one needs for its inflow.
        acc, downstream: drain.downstream,
    };
}

/**
 * How wide a channel draining `areaKm2` is, in metres: the hydraulic-geometry
 * form w = c·A^b (Leopold & Maddock's width–discharge law with discharge taken
 * ∝ drainage area, i.e. no rainfall in the model). c, b are FROM MEMORY and
 * `verified: false`: they put a 1 000 km² river at ~19 m and the Mississippi's
 * 3·10⁶ km² at ~1 km — the right order, not a fit. The readout says "width ∝ √area".
 */
export const RIVER_WIDTH = Object.freeze({ coefM: 0.6, exponent: 0.5, verified: false });
export function riverWidthM(areaKm2) {
    return RIVER_WIDTH.coefM * Math.max(0, areaKm2) ** RIVER_WIDTH.exponent;
}

/** Thinnest stroke actually drawn (texture px); thinner rivers keep this width and fade instead. */
export const MIN_STROKE_PX = 0.75;

/**
 * Stroke for a segment on a texture whose pixel is `metresPerPx` of ground: the river's TRUE
 * width, and below `MIN_STROKE_PX` a fixed thin line whose ALPHA carries what is left of the
 * width (alpha is what the shader reads as "river"). The law it replaced was a DISPLAY width,
 * (size/512)·(1 + 0.8·log₂(A/A_min)) texture px — independent of the ground a pixel covers, so
 * on a coarse outer ring (8 km cells) a trunk drew tens of km wide: the blue veins over
 * Oklahoma in the owner's 2026-12-20 screenshot (EARTHVIEW_TERRAIN_ZOOM_PLAN.md B5).
 */
export function segmentStroke(seg, metresPerPx) {
    const px = riverWidthM(seg.areaInsideKm2) / Math.max(1e-9, metresPerPx);
    return px >= MIN_STROKE_PX ? { width: px, alpha: 1 } : { width: MIN_STROKE_PX, alpha: px / MIN_STROKE_PX };
}

/** Ground metres one texture pixel covers when a drainage result is painted on a `size`-px canvas. */
export function riverMetresPerPx(result, size) {
    return result.resolutionKm * 1000 * (result.cells - 1) / size;
}
