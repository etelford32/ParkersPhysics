/**
 * chicxulub/crater-runs.js — how the hole opened and fell in, from published shock physics (PURE).
 * ═══════════════════════════════════════════════════════════════════════════
 * No DOM, no three.js. Node-gated by tests/chicxulub-crater.mjs.
 *
 * THE SOURCE is Collins et al. 2020 (Nature Communications 11, 1480, CC BY 4.0): four iSALE-3D runs
 * that end in a Chicxulub-size crater, at 90°, 60°, 45° and 30° and 12 km/s. Their supplementary movies
 * show the cross-section through the plane of the trajectory every 5 s. scripts/build-chicxulub-crater-runs.py
 * reads the ground off them (crater-runs-data.js) and, for the 60° run, the rock itself
 * (data/chicxulub/crater-section.*). This module only interpolates and scales what was read.
 *
 * WHAT IS THE RUNS'      the ground's height along the plane, second by second; the moving centre and width
 *     of the hole; where the body touched down relative to the final crater's centre; the layers and the melt.
 * WHAT IS OURS, stated so nobody has to find it:
 *   • SIZE. Every length is scaled by our transient crater ÷ the run's (Table 1), every time by the square
 *     root of that — gravity scaling. The factors are within a few per cent of 1 here. Rock strength and the
 *     acoustic fluidisation in the runs do not scale that way; over a few per cent it does not matter.
 *   • ANGLE. Between two runs the shapes are blended linearly in angle, hole matched to hole.
 *   • THE THIRD DIMENSION. The movies are one slice. Round the circle the profile goes smoothly from the
 *     downrange side to the uprange side, about the hole's own centre: (1 + cos ψ)/2. The authors find the
 *     plan view stays close to a circle; anything finer round the circle is not in the slice.
 *   • PAST THE FRAME. The slice ends 85 km out; beyond it the thrown-out rock thins as r⁻³. For a few minutes that
 *     stands above the shallow sea on the south-west side (the runs have no sea at all).
 *   • THE FIRST 5 s. Before the first frame the 5-s hole is shrunk toward the touchdown point as t^0.4.
 *   • SPEED. The movies are 12 km/s only. The paper's own 20 km/s runs (Table 1) end in craters of the same
 *     size to ~10 %, with the body made smaller to match; that is the reason for scaling on the crater.
 * The frames stop at +25 km, so a wall that reaches 25 km is AT LEAST that high (`wallAt().clipped`).
 *
 * x is measured along the trajectory from the FINAL crater's centre: negative = downrange (where the body
 * was heading), positive = uprange (where it came from).
 */
import { CRATER_RUNS as D } from './crater-runs-data.js';

export const CREDIT = Object.freeze({
    text: 'Collins et al. 2020, Nature Communications 11, 1480 (CC BY 4.0)', doi: D.doi, licence: D.licence,
    title: 'A steeply-inclined trajectory for the Chicxulub impact',
});
export const FIRST_FRAME_S = D.timesS[0], LAST_FRAME_S = D.timesS[D.timesS.length - 1], TOP_KM = D.topKm, CRUST_KM = D.crustKm, SEDIMENT_KM = D.sedimentKm;
export const EARLY_EXP = 0.4;                       // the hole's growth before the first frame (ours)
const HALF = -D.x0Km;                               // the frames reach ±85 km

function decode(b64, frames, nx, quant) {
    const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const out = []; let i = 0;
    for (let f = 0; f < frames; f++) {
        const z = new Float32Array(nx); let v = 0;
        for (let k = 0; k < nx; k++) {
            let u = 0, sh = 0, c;
            do { c = bin.charCodeAt(i++); u |= (c & 127) << sh; sh += 7; } while (c & 128);
            v += (u >>> 1) ^ -(u & 1); z[k] = v * quant;
        }
        out.push(z);
    }
    return out;
}
/** One frame's ground at x (km along the trajectory); past the frame's edge it thins as r⁻³. */
export const sample = (z, x) => {
    const f = (x - D.x0Km) / D.dxKm;
    if (f <= 0 || f >= D.nx - 1) return (f <= 0 ? z[0] : z[D.nx - 1]) * (HALF / Math.abs(x)) ** 3;   // past the frame: the blanket thins as r⁻³
    const i = Math.floor(f), u = f - i;
    return z[i] + (z[i + 1] - z[i]) * u;
};
/** The hole in one frame: where the ground crosses its old level on each side. */
function holeOf(z) {
    const x = (i) => D.x0Km + D.dxKm * i;
    let a = 0, b = D.nx - 1;
    while (a < D.nx && z[a] > -0.3) a++;
    while (b > 0 && z[b] > -0.3) b--;
    while (a > 0 && z[a] < 0) a--;
    while (b < D.nx - 1 && z[b] < 0) b++;
    const xa = x(a) + D.dxKm * z[a] / (z[a] - z[a + 1] || 1), xb = x(b) - D.dxKm * z[b] / (z[b] - z[b - 1] || 1);
    return { centre: (xa + xb) / 2, half: (xb - xa) / 2 };
}
/** The four runs, steepest first: sizes from Table 1, the ground in every frame, and the hole's centre and half-width. */
export const RUNS = Object.freeze(D.runs.map((r) => {
    const frames = decode(r.ground, D.timesS.length, D.nx, D.quantKm);
    return Object.freeze({ ...r, ground: undefined, frames, holes: frames.map(holeOf), timesS: D.timesS });
}));
export const TABLE20 = Object.freeze(D.table20.map(Object.freeze));
export const RUN_X = Object.freeze({ x0Km: D.x0Km, dxKm: D.dxKm, nx: D.nx });

function bracket(ts, t) {
    if (t <= ts[0]) return [0, 0, 0];
    const n = ts.length - 1; if (t >= ts[n]) return [n, n, 0];
    let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
    return [lo, hi, (t - ts[lo]) / (ts[hi] - ts[lo])];
}
/** One run's hole at its own time (s): centre, half-width and how much of the 5-s shape there is yet. */
function runHole(run, t) {
    if (t < FIRST_FRAME_S) {
        const g = t > 0 ? (t / FIRST_FRAME_S) ** EARLY_EXP : 0, h = run.holes[0];
        return { centre: run.contactXKm + (h.centre - run.contactXKm) * g, half: h.half * g, grow: g, i: 0, j: 0, u: 0 };
    }
    const [i, j, u] = bracket(D.timesS, t), a = run.holes[i], b = run.holes[j];
    return { centre: a.centre + (b.centre - a.centre) * u, half: a.half + (b.half - a.half) * u, grow: 1, i, j, u };
}
/** One run's ground at normalised distance ρ (1 = the edge of the hole) on one side (−1 downrange, +1 uprange). */
function runHeight(run, h, side, rho) {
    const a = run.holes[h.i], b = run.holes[h.j];
    const za = sample(run.frames[h.i], a.centre + side * rho * a.half);
    const zb = h.u > 0 ? sample(run.frames[h.j], b.centre + side * rho * b.half) : za;
    return (za + (zb - za) * h.u) * h.grow;
}

export const SLICE = Object.freeze({ stepKm: 0.25, reachKm: 150 });
const NS = Math.round(SLICE.reachKm / SLICE.stepKm) + 1;
/**
 * The published crater at our size and angle.
 *   sliceAt(t)            the profile at time t about the hole's centre: `down[k]`, `up[k]` at k·stepKm
 *   heightKm(x, y, t)     the ground at x km along the trajectory (+ uprange), y km across it
 *   holeAt(t)             { centreKm, halfKm }
 *   and the story's own moments, all read off the runs.
 */
export function craterFromRuns({ transientKm, angleDeg }) {
    const th = Math.max(30, Math.min(90, angleDeg));
    let hi = 0; while (hi < RUNS.length - 1 && RUNS[hi + 1].angleDeg >= th) hi++;
    const lo = Math.min(RUNS.length - 1, hi + 1), f = hi === lo ? 0 : (RUNS[hi].angleDeg - th) / (RUNS[hi].angleDeg - RUNS[lo].angleDeg);
    const parts = [[RUNS[hi], 1 - f], [RUNS[lo], f]].filter(([, w]) => w > 1e-9)
        .map(([run, w]) => { const scale = transientKm / run.transientKm; return { run, w, scale, clock: Math.sqrt(scale) }; });
    const mean = (g) => parts.reduce((s, p) => s + p.w * g(p), 0);
    // (asked for the same instant once per point of the sea: the last answer is kept)
    let heldT = NaN, held = null;
    const holeAt = (t) => {
        if (t === heldT) return held;
        const hs = parts.map((p) => runHole(p.run, Math.max(0, t) / p.clock));
        heldT = t; return held = { centreKm: parts.reduce((s, p, i) => s + p.w * p.scale * hs[i].centre, 0), halfKm: parts.reduce((s, p, i) => s + p.w * p.scale * hs[i].half, 0), hs };
    };
    const cache = new Map();
    const sliceAt = (t) => {
        const hit = cache.get(t); if (hit) return hit;
        const { centreKm, halfKm, hs } = holeAt(t), down = new Float64Array(NS), up = new Float64Array(NS);
        if (halfKm > 0) for (let k = 0; k < NS; k++) {
            const rho = k * SLICE.stepKm / halfKm;
            for (let i = 0; i < parts.length; i++) { const p = parts[i], q = p.w * p.scale; down[k] += q * runHeight(p.run, hs[i], -1, rho); up[k] += q * runHeight(p.run, hs[i], 1, rho); }
        }
        const out = { t, centreKm, halfKm, down, up };
        if (cache.size > 24) cache.delete(cache.keys().next().value);
        cache.set(t, out); return out;
    };
    /** Height from a slice, for a point (x along, y across). */
    const fromSlice = (s, x, y) => {
        const dx = x - s.centreKm, d = Math.sqrt(dx * dx + y * y);
        const w = d > 1e-9 ? 0.5 * (1 - dx / d) : 0.5, q = d / SLICE.stepKm;       // w: 1 straight downrange, 0 straight uprange
        if (q >= NS - 1) return (w * s.down[NS - 1] + (1 - w) * s.up[NS - 1]) * (SLICE.reachKm / d) ** 3;
        const i = q | 0, u = q - i;
        return w * (s.down[i] + (s.down[i + 1] - s.down[i]) * u) + (1 - w) * (s.up[i] + (s.up[i + 1] - s.up[i]) * u);
    };
    const heightKm = (x, y, t) => (t > 0 ? fromSlice(sliceAt(t), x, y) : 0);
    /** Lowest and highest ground on the plane inside the hole at t, and where (x). */
    const extremesAt = (t) => {
        const s = sliceAt(t); let lowKm = Infinity, lowX = 0, highKm = -Infinity, highX = 0;
        for (let k = 0; k * SLICE.stepKm < 0.8 * s.halfKm; k++) for (const sd of [-1, 1]) {
            const z = sd < 0 ? s.down[k] : s.up[k], x = s.centreKm + sd * k * SLICE.stepKm;
            if (z < lowKm) { lowKm = z; lowX = x; }
            if (z > highKm) { highKm = z; highX = x; }
        }
        return { lowKm, lowX, highKm, highX };
    };
    /** The highest rock on each side at t, and whether the runs' frames cut it off. */
    const wallAt = (t) => {
        const s = sliceAt(t); let downKm = 0, upKm = 0;
        for (let k = 0; k < NS; k++) { if (k * SLICE.stepKm < 0.8 * s.halfKm) continue; downKm = Math.max(downKm, s.down[k]); upKm = Math.max(upKm, s.up[k]); }
        const clipped = parts.some((p) => { const [i, j] = bracket(D.timesS, t / p.clock); return [i, j].some((q) => p.run.clippedS[D.timesS[q]]); });
        return { downKm, upKm, clipped };
    };
    // the story's moments, on a 1-s clock
    const endS = mean((p) => LAST_FRAME_S * p.clock);
    let widestS = 0, widest = 0, deepestS = 0, deepestKm = 0, bowlS = 0, peakS = 0, peakKm = -Infinity, peakXKm = 0, risesS = 0, goneS = 0, settledS = 0;
    const last = sliceAt(endS);
    for (let t = 1; t <= endS; t++) {
        const e = extremesAt(t), h = holeAt(t), c = inner(sliceAt(t));
        if (-e.lowKm > deepestKm) { deepestKm = -e.lowKm; deepestS = t; }
        if (!bowlS && 2 * h.halfKm >= transientKm) bowlS = t;
        if (h.halfKm >= widest && (widestS === t - 1 || !widestS)) { widest = h.halfKm; widestS = t; }      // it widens without a break until here
        if (t > 60 && c.z > 0 && c.z > peakKm) { peakKm = c.z; peakXKm = c.x; peakS = t; }
        if (t > 60 && !risesS && c.z > 0) risesS = t;
        if (peakS && t > peakS && !goneS && c.z <= 0) goneS = t;
        const s = sliceAt(t); let far = 0;
        for (let k = 0; k < NS; k++) far = Math.max(far, Math.abs(s.down[k] - last.down[k]), Math.abs(s.up[k] - last.up[k]));
        if (far > D.cellKm) settledS = t + 1;
    }
    /** the highest ground within half the hole's half-width of its centre (the rebounding floor, not the walls) */
    function inner(s) {
        let z = -Infinity, x = 0;
        for (let k = 0; k * SLICE.stepKm <= 0.45 * s.halfKm; k++) { if (s.down[k] > z) { z = s.down[k]; x = s.centreKm - k * SLICE.stepKm; } if (s.up[k] > z) { z = s.up[k]; x = s.centreKm + k * SLICE.stepKm; } }
        return { z, x };
    }
    return {
        parts: parts.map((p) => ({ angleDeg: p.run.angleDeg, weight: p.w, scale: p.scale, clock: p.clock })),
        contactXKm: mean((p) => p.scale * p.run.contactXKm),
        holeAt, sliceAt, fromSlice, heightKm, extremesAt, wallAt, floorTopAt: (t) => inner(sliceAt(t)),
        deepestS, deepestKm, bowlS, risesS, peakS, peakKm, peakXKm, goneS, settledS, widestS, endS,
    };
}

// ── the rock in section (the 60° run) ───────────────────────────────────────
export const SECTION_CLASS = Object.freeze({ sky: 0, sediment: 1, crust: 2, mantle: 3, melt: 4, ring: 5 });
/** The raster file as frames: `bytes` is the un-gzipped data/chicxulub/crater-section.bin.gz, `head` its JSON header. */
export function decodeSection(bytes, head) {
    const n = head.nx * head.nz;
    if (bytes.length !== n * head.timesS.length) throw new Error('crater section: wrong size');
    return { ...head, frame: (i) => bytes.subarray(i * n, (i + 1) * n) };
}
/**
 * Where the section's two bracketing frames are at our time t, and each one's hole: what a renderer needs to lay the
 * rock on the stage so that its surface is the stage's own ground. `clock` is √(our transient ÷ the run's).
 */
export function sectionAt(sec, t, transientKm) {
    const run = RUNS.find((r) => r.angleDeg === sec.angleDeg), clock = Math.sqrt(transientKm / run.transientKm), own = Math.max(0, t) / clock;
    const early = own < FIRST_FRAME_S, first = sec.timesS.indexOf(FIRST_FRAME_S);
    let [i, j, u] = bracket(sec.timesS, own);
    if (early) { i = j = first; u = 0; }
    const g = (k) => { const q = D.timesS.indexOf(sec.timesS[k]); return { hole: run.holes[q], ground: run.frames[q] }; };
    return { i, j, u, a: g(i), b: g(j), run };
}
