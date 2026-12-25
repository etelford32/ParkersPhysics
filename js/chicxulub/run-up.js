/**
 * chicxulub/run-up.js — the tsunami on land. PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * The planet-wide run (tsunami.js createOcean) treats every coast as a wall.
 * Here the same nonlinear shallow-water solver that carries the first half
 * hour (tsunami.js createSWE: wetting and drying, bores, bed friction) is run
 * ACROSS the shoreline and up the land, along one line at a time:
 *
 *   • `runUpLine` — a line whose seaward edge is driven by an incident wave
 *     (the 'forced' edge: the wave goes in, what the shore sends back goes
 *     out) and whose bed rises out of the sea onto land. What comes back is
 *     how high the water climbed (run-up: the height above the still sea of
 *     the highest ground it flooded), how far past the old shoreline it went,
 *     and how deep and fast it was at the shoreline. 'Flooded' means at least
 *     LAND.wetM of water (a film thinner than that creeps on for ever over a
 *     flat plain in any such solver, and means nothing). Only the first
 *     stretch of land counts: if the line reaches another sea, the flooding
 *     stops there and the result is marked `clipped` (a lower bound).
 *   • `incidentFromWall` — the wave to send in, from the water level the
 *     planet run recorded at a coast it treated as a wall: for a long wave a
 *     wall doubles the incident wave, so the incident wave is HALF the
 *     recorded level (exact for small long waves at normal incidence; an
 *     estimate for the kilometre-scale near field, which is why the near
 *     coasts are run directly from the source instead — the bake).
 *
 * The gate holds the solver to two closed forms it was not built from:
 *   • Synolakis (1987): a non-breaking solitary wave of height H in depth d
 *     climbs a plane beach of slope β to  R/d = 2.831 √(cot β) (H/d)^(5/4);
 *   • Keller & Keller (1964): a small sine wave of amplitude A over a shelf of
 *     depth d that meets a plane beach of length L climbs to
 *     R = 2A / √(J₀²(χ) + J₁²(χ)),  χ = 2ωL/√(g d)   (linear theory, exact).
 * Both are written from memory (`LAWS.verified: false`); that an independent
 * solver lands on both is the evidence for them and for it.
 *
 * WHAT LIMITS THE ANSWER, said wherever it is shown: the land is the
 * PaleoDEM's, known at 1° (about 110 km) — a coastal plain's real slope, its
 * river valleys and its barrier ridges are not in it, and inundation DISTANCE
 * goes as one over that slope. Run-up HEIGHT depends on it much less. One
 * line knows nothing of water spreading sideways or funnelling up a valley.
 * Land friction is one Manning n for everything (forest, bare ground).
 */

import { createSWE, stillSea, G, SWE } from './tsunami.js';

/** The two closed forms the solver is checked against (recalled). */
export const LAWS = Object.freeze({
    verified: false,
    synolakisCoeff: 2.831, synolakisPower: 1.25,
    /** a solitary wave breaks on the way up when H/d exceeds this × (cot β)^(-10/9) */
    synolakisBreak: 0.8183,
    source: 'Synolakis 1987 J. Fluid Mech. 185, 523; Keller & Keller 1964 (both recalled)',
});
/** Manning's n over land, and the depth of water that counts as flooded (both chosen). */
export const LAND = Object.freeze({ verified: false, manningN: 0.03, wetM: 0.5 });

/** Synolakis's run-up law: metres climbed by a solitary wave of height H (m) in depth d (m) on a beach of slope tanβ; null if it would break. */
export function synolakisRunUp(H, d, tanBeta) {
    const cot = 1 / tanBeta;
    return { runupM: d * LAWS.synolakisCoeff * Math.sqrt(cot) * Math.pow(H / d, LAWS.synolakisPower), breaks: H / d > LAWS.synolakisBreak * Math.pow(cot, -10 / 9) };
}
/** Bessel J₀ and J₁ by their power series (fine for the arguments used here, χ < ~25). */
export function besselJ(nu, x) {
    let term = nu === 0 ? 1 : x / 2, sum = term;
    for (let k = 1; k < 200; k++) { term *= -(x * x / 4) / (k * (k + nu)); sum += term; if (Math.abs(term) < 1e-17 * Math.abs(sum)) break; }
    return sum;
}
/** Keller & Keller: run-up (m) of a sine wave of amplitude A (m), period T (s), over a shelf of depth d meeting a beach of length L. */
export function kellerRunUp(A, periodS, d, beachLengthM) {
    const chi = 2 * (2 * Math.PI / periodS) * beachLengthM / Math.sqrt(G * d);
    return 2 * A / Math.hypot(besselJ(0, chi), besselJ(1, chi));
}

/**
 * Run a wave up a line.
 *   bed        Float64Array: ground height (m) at cell centres, cell 0 at the seaward edge (must be under water)
 *   dsM        cell size
 *   incident   (t) → metres above the still sea of the wave sent in at the seaward edge
 *   fromS/untilS  the span run
 *   start      optional (sim) → void: lay a starting wave on the still sea instead of (or as well as) forcing the edge
 *   inner      'forced' (default) | 'open' | 'wall'
 */
export function runUpLine({ bed, dsM, incident = null, fromS = 0, untilS, everyS = 30, manning = LAND.manningN, geometry = 'planar', s0 = 0, start = null, inner = 'forced', wetM = LAND.wetM }) {
    const n = bed.length;
    const sim = stillSea(createSWE({ s0, ds: dsM, n, bed, geometry, manning, inner, outer: 'wall' }));
    sim.incident = incident; sim.time = fromS;
    if (start) start(sim);
    // the old shoreline: the first cell whose ground is above the still sea
    let shore = n; for (let i = 0; i < n; i++) if (sim.z[i] >= 0) { shore = i; break; }
    const volume0 = sim.volume();
    // the first stretch of land: from the old shoreline to where the ground next drops below the sea (or the line ends)
    let landEnd = n; for (let i = shore; i < n; i++) if (sim.z[i] < 0) { landEnd = i; break; }
    let far = shore - 1, groundM = 0, surfaceM = 0, depthShore = 0, speedShore = 0, tMax = null, tShore = null;
    const flooded = new Float32Array(n);          // deepest water seen over each land cell (m)
    const note = () => {
        for (let i = shore; i < landEnd; i++) {
            const h = sim.h[i];
            if (h > flooded[i]) flooded[i] = h;
            if (h > wetM) {
                if (i > far) { far = i; tMax = sim.time; }
                if (sim.z[i] > groundM) groundM = sim.z[i];
                if (sim.z[i] + h > surfaceM) surfaceM = sim.z[i] + h;
            }
        }
        if (shore < n) {
            const h = sim.h[shore];
            if (h > depthShore) depthShore = h;
            if (h > wetM) { if (tShore === null) tShore = sim.time; const u = Math.abs(sim.q[shore] / h); if (u > speedShore) speedShore = u; }
        }
    };
    for (let t = fromS + everyS; t <= untilS + 1e-9; t += everyS) sim.runTo(t, note);
    const reached = far >= shore;
    return {
        sim, shore, landEnd, shoreM: s0 + shore * dsM, flooded,
        /** run-up: the highest ground the water flooded, above the still sea (m) — with the water standing on it at the limit */
        runupM: reached ? Math.max(groundM, sim.z[far] + flooded[far]) : 0,
        /** the highest the water's surface stood anywhere on the land (m) */
        surfaceM,
        /** how far past the old shoreline (km) */
        inlandKm: reached ? (far - shore + 1) * dsM / 1000 : 0,
        /** true when the water reached the end of the land on this line (the line's end, or another sea): distance and run-up are then lower bounds */
        clipped: reached && far >= landEnd - 2,
        depthShoreM: depthShore, speedShoreMs: speedShore, arriveS: tShore, timeOfMaxS: tMax, volume0,
    };
}

/** The wave to send in, from a water level recorded at a coast the planet run treated as a wall: half of it. */
export function incidentFromWall(times, eta) {
    const n = times.length;
    return (t) => {
        if (t <= times[0] || n < 2) return 0.5 * eta[0];
        if (t >= times[n - 1]) return 0.5 * eta[n - 1];
        let lo = 0, hi = n - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
        const f = (t - times[lo]) / (times[hi] - times[lo]);
        return 0.5 * ((1 - f) * eta[lo] + f * eta[hi]);
    };
}
/** A solitary wave of height H (m) over depth d (m), centred at x0: surface height at x (Boussinesq's shape). */
export function solitary(x, x0, H, d) { const k = Math.sqrt(3 * H / (4 * d * d * d)), sch = 1 / Math.cosh(k * (x - x0)); return H * sch * sch; }

/** How run-up heights and distances are grouped for the page: by distance from the crater (km). */
export const BANDS = Object.freeze([{ key: 'near', label: 'within 1,500 km', toKm: 1500 }, { key: 'mid', label: '1,500–5,000 km', toKm: 5000 }, { key: 'far', label: 'beyond 5,000 km', toKm: Infinity }]);
export const bandOf = (km) => BANDS.find((b) => km < b.toKm).key;
