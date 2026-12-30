/**
 * chicxulub/scene-model.js — what the 3-D stage draws, as numbers (PURE).
 * ═══════════════════════════════════════════════════════════════════════════
 * No DOM, no three.js, no ambient time. Node-gated by tests/chicxulub.mjs §9.
 * js/chicxulub/stage.js is a renderer of this module and computes no physics.
 *
 * Units: kilometres and seconds. t = 0 is FIRST CONTACT with the ground.
 * Local frame: east, north, up from the crater centre.
 *
 * WHAT IS PHYSICS AND WHAT IS A SKETCH — the split the stage must keep saying:
 *
 *   FROM THE RECONSTRUCTION   the body's size, speed, angle and bearing; the
 *       transient and final crater diameters and depths (impact-model.js);
 *       how long the body takes to cross the atmosphere and to bury itself;
 *       where thrown-out rock is landing at time t (the exact ballistic flight
 *       of impact-model.js, inverted); the fireball's final radius.
 *   MEASURED                  the peak ring's radius and relief.
 *   PUBLISHED SHOCK PHYSICS   how the hole opens, springs back and falls in:
 *       crater-runs.js, the ground read off the movies of Collins et al. 2020's
 *       3-D runs, scaled to this transient crater and blended to this angle
 *       (2026-12-27). Until then this was a sketch, and it was wrong in a way
 *       that mattered: right width against time, right depths, but the floor
 *       was deepest at 74 s where the runs have it at 20 s, the central peak
 *       came a minute late, and there were no walls. `timeline(fwd, { crater:
 *       'sketch' })` is that old law, kept as the A/B and the gate's control.
 *   A SKETCH (`SKETCH`, verified:false)   the finished basin's terraces and
 *       ring of hills (the runs' cells are 0.5 km, too coarse for them; they
 *       are faded in as the runs' own ground comes to rest), the curtain's
 *       height, and the fireball's growth and fading.
 *
 * The approach is a straight line: over the last 20 s Earth's gravity changes
 * the velocity by < 0.2 km/s and the direction by a fraction of a degree.
 * The body is not slowed or broken by the air (impact-model.js header).
 */

import {
    G0, SCALING, ballisticFlight, R_EARTH, SEISMIC_SPEED, SOUND_SPEED, tsunamiAt, airBlast,
    DARK_THRESHOLD,
} from './impact-model.js';
import { CRATER, CLIMATE_TARGETS, TARGET } from './observations.js';
import * as AF from './after.js';
import { wavefrontsAt } from './seismic.js';
import { craterFromRuns } from './crater-runs.js';
import * as TS from './tsunami.js';

const RAD = Math.PI / 180;

export const SKETCH = Object.freeze({
    verified: false,
    formCoeff: 0.8,          // transient crater forms in c·√(D_tc/g)
    growthExp: 0.4,          // bowl radius and depth ∝ t^0.4 while it opens
    collapseCoeff: 2.5,      // collapse lasts c·√(D_final/g) more
    upliftFraction: 0.8,     // centre rebounds by this × the transient depth, then falls back
    upliftWidth: 0.28,       // … over this fraction of the transient radius
    transientRimRatio: 1 / 14.1,   // transient rim height / diameter (Collins et al. 2005, recalled)
    finalDepthCoeff: 0.4, finalDepthExp: 0.3,   // final depth, km = 0.4 D_final^0.3 (recalled)
    rimCoeff: 0.07,          // final rim height = 0.07 D_tc⁴ / D_final³ (recalled)
    peakRingWidthKm: 6,
    // the final basin's STRUCTURE (display; the published seismic sections — Morgan et al. 1997, Gulick et al. 2008/2013 —
    // show a flat central basin, a broken peak ring, an annular trough, a terrace zone of slumped blocks stepping up to the
    // inner rim, and an outer ring of down-thrown faults; the counts and sizes here are a picture of that, not a measurement)
    terraceBlocks: 4,        // slump blocks between the annular trough and the inner rim
    terraceTilt: 0.3,        // each block's top tilts back toward the rim by this share of one step
    scarpFraction: 0.2,      // … and ends in a fault scarp this share of the block wide
    terraceWobble: 0.12,     // the scarps wander by this share of the terrace zone around the circle
    peakRingMassif: 0.5,     // the ring's height varies ±this around the circle (it is a ring of hills, not a wall)
    peakRingWander: 2,       // … and its crest wanders ±this many km in radius
    outerThrowKm: 0.15,      // the outer ring faults drop the ground inside them by this much
    hummockFraction: 0.35,   // the ejecta blanket is lumpy by this share of its own thickness
    floorHummockKm: 0.04,    // the melt-sheet floor is not glass-flat
    curtainSlope: 0.55,      // curtain height / its base radius
    curtainMaxKm: 140,
    fireballRiseS: 18, fireballFadeS: 150,
    meltGlowS: 240,
    softLogS: 3,             // the slider is linear in time below ~this, logarithmic above
});

export const REFERENCE = Object.freeze({ everestKm: 8.849, cruiseKm: 11, karmanKm: 100 });
export const APPROACH_S = 20;
export const END_S = 900;                       // the LOCAL scene: crater in place
export const YEAR_S = 3.156e7;
export const LONG_END_S = 30 * YEAR_S;          // the whole clock: to the recovery
export const HALF_CIRCUMFERENCE_KM = Math.PI * R_EARTH / 1000;   // crater → antipode
export const SCENE_RADIUS_KM = 460;

const smooth = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };

/** The clock and the sizes of one impact, from a forward() bundle. */
const RUNS_CACHE = new Map();
function runsFor(transientKm, angleDeg) {
    const key = `${transientKm}|${angleDeg}`;
    if (!RUNS_CACHE.has(key)) { if (RUNS_CACHE.size > 8) RUNS_CACHE.clear(); RUNS_CACHE.set(key, craterFromRuns({ transientKm, angleDeg })); }
    return RUNS_CACHE.get(key);
}
export function timeline(fwd, { fromAzimuthDeg = 45, crater = 'runs' } = {}) {
    const { diameterKm, speedKms, angleDeg } = fwd.input;
    const sinT = Math.sin(angleDeg * RAD);
    const Dtc = fwd.transientKm, Dfr = fwd.finalKm;
    // how the hole opens and falls in: the published runs at our size and angle (crater-runs.js), or the old sketch
    const runs = crater === 'runs' ? runsFor(Dtc, angleDeg) : null;
    const formS = runs ? runs.bowlS : SKETCH.formCoeff * Math.sqrt(Dtc * 1000 / G0);           // the hole is as wide as the transient crater
    const collapseEndS = runs ? runs.settledS : formS + SKETCH.collapseCoeff * Math.sqrt(Dfr * 1000 / G0);
    const land = runs ? runs.contactXKm : 0, azF = fromAzimuthDeg * RAD;
    return {
        runs,
        // where the body touches down, from the final crater's centre: uprange (the crater ends up centred downrange of it)
        touchdown: { alongKm: land, east: land * Math.sin(azF), north: land * Math.cos(azF) },
        diameterKm, speedKms, angleDeg, fromAzimuthDeg,
        contactS: diameterKm / (speedKms * sinT),                // time to bury its own diameter
        atmosphereS: REFERENCE.karmanKm / (speedKms * sinT),     // 100 km → ground
        formS, collapseEndS,
        transientRadiusKm: Dtc / 2, transientDepthKm: Dtc * SCALING.depthRatio,
        transientRimKm: Dtc * SKETCH.transientRimRatio,
        finalRadiusKm: Dfr / 2,
        finalDepthKm: SKETCH.finalDepthCoeff * Dfr ** SKETCH.finalDepthExp,
        finalRimKm: SKETCH.rimCoeff * Dtc ** 4 / Dfr ** 3,
        peakRingRadiusKm: Math.min(CRATER.peakRingDiameterKm.value / 2, 0.7 * Dfr / 2),
        peakRingReliefKm: 0.4,                                   // measured: up to 400 m
        // the peak ring is centred ~5 % of the crater diameter DOWNRANGE (Collins et al. 2020) — travel is away from fromAzimuth
        peakRingOffsetKm: 0.05 * Dfr, downrangeAzRad: ((fromAzimuthDeg + 180) % 360) * RAD,
        // the outer ring faults, at the measured outer rim scaled to this crater
        outerRingRadiusKm: Dfr / 2 * CRATER.rimDiameterKm.value / CRATER.innerRimDiameterKm.value,
        fireballKm: fwd.fireballKm,
        energyJ: fwd.energyJ,
    };
}

// ── the body ────────────────────────────────────────────────────────────────
/**
 * Centre of the impactor at time t (east, north, up — km) and how much of it
 * is left. Before contact it flies a straight line; from contact it keeps
 * going down while it is consumed over `contactS`.
 */
export function impactorState(tl, t) {
    const th = tl.angleDeg * RAD, az = tl.fromAzimuthDeg * RAD, R = tl.diameterKm / 2;
    const d = -t * tl.speedKms;                                   // distance still to fly (negative after contact)
    const remaining = t <= 0 ? 1 : Math.max(0, 1 - t / tl.contactS);
    return {
        east: tl.touchdown.east + d * Math.cos(th) * Math.sin(az), north: tl.touchdown.north + d * Math.cos(th) * Math.cos(az), up: R + d * Math.sin(th),
        altitudeKm: Math.max(0, d * Math.sin(th)), remaining,
        inAtmosphere: t <= 0 && d * Math.sin(th) < REFERENCE.karmanKm,
        radiusKm: R,
    };
}
/** Unit vector the body travels along (east, north, up). */
export function travelDirection(tl) {
    const th = tl.angleDeg * RAD, az = tl.fromAzimuthDeg * RAD;
    return { east: -Math.cos(th) * Math.sin(az), north: -Math.cos(th) * Math.cos(az), up: -Math.sin(th) };
}
/**
 * A lumpy rock: radius factor for a unit direction, deterministic in `seed`.
 * A SHAPE FOR THE EYE — nothing is known about the real body's shape.
 */
export function lumpiness(x, y, z, seed = 66) {
    const s = seed * 0.37;
    const a = Math.sin(2.1 * x + 1.3 * y + s) * Math.cos(1.7 * z - 0.6 * x + 2 * s);
    const b = Math.sin(4.3 * y - 2.2 * z + 3 * s) * Math.cos(3.9 * x + 1.1 * z - s);
    const c = Math.sin(8.7 * x + 7.1 * y - 6.3 * z + 5 * s);
    return 1 + 0.11 * a + 0.06 * b + 0.022 * c;
}

// ── the ground ──────────────────────────────────────────────────────────────
function transientProfile(r, tl, grow) {
    const Rt = tl.transientRadiusKm * grow, dt = tl.transientDepthKm * grow, hr = tl.transientRimKm * grow;
    if (!(Rt > 0)) return 0;
    if (r < Rt) return -dt * (1 - (r / Rt) ** 2) + hr * (r / Rt) ** 6;      // bowl, turning up into the lip
    return hr * (Rt / r) ** 3;                                               // the lip and the blanket beyond it
}
/** A smooth wobble around the circle, mean 0, roughly ±1; deterministic in `seed`. */
function wobble(az, seed) {
    let v = 0;
    for (let k = 2; k <= 9; k++) v += Math.sin(k * az + seed * (1.7 + k * 0.913)) / Math.sqrt(k);
    return v / 1.6;
}
/** Lumpy ground: isotropic value noise on the plane (two octaves), mean ~0, within ±1; deterministic in `seed`. */
function lattice(i, j, seed) {
    let h = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296 * 2 - 1;
}
function valueNoise(x, y, seed) {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = lattice(i, j, seed), b = lattice(i + 1, j, seed), c = lattice(i, j + 1, seed), d = lattice(i + 1, j + 1, seed);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function hummock(x, y, scaleKm, seed) {
    return (valueNoise(x / scaleKm, y / scaleKm, seed) * 0.67 + valueNoise(x / scaleKm * 2.3, y / scaleKm * 2.3, seed + 1) * 0.33);
}
/**
 * The terrace zone, as a share 0 → 1 of the climb from floor to rim at fraction u
 * of the zone: N slump blocks, each tilted back toward the rim and ending in a
 * fault scarp. Exactly 0 at u = 0 and 1 at u = 1.
 */
export function terraceLevel(u) {
    const N = SKETCH.terraceBlocks, x = Math.max(0, Math.min(1, u)) * N;
    const k = Math.min(N - 1, Math.floor(x)), f = x - k;
    const top = (k + 1 - SKETCH.terraceTilt * f) / N;                         // the block's tilted top
    const next = (k + 2) / N;                                                 // the next block up
    const s = smooth((f - (1 - SKETCH.scarpFraction)) / SKETCH.scarpFraction);
    const lvl = top + (next - top) * s - 1 / N;                               // so the first block starts at 0
    return k === N - 1 && f >= 1 - 1e-12 ? 1 : Math.min(1, lvl);
}
/** Where the terrace zone begins (km): just outside the peak ring. */
export function terraceStartKm(tl) { return Math.min(tl.peakRingRadiusKm + 2 * SKETCH.peakRingWidthKm, 0.85 * tl.finalRadiusKm); }
function finalProfile(r, tl, az = null, form = 1) {
    const h = baseProfile(r, tl, az, form);
    if (az === null || az === undefined) return h;
    // the breach in the north-east rim the sea came back through (SEA): it cuts the
    // finished rim and rampart down to the sill, so it opens as the terraces do
    const w = channelWeight(tl, r, az);
    if (!(w > 0)) return h;
    const g = smooth((form - 0.5) / 0.5);
    return h - g * w * Math.max(0, baseProfile(r, tl, az, 1) - SEA.sillKm);
}
function baseProfile(r, tl, az = null, form = 1) {
    const Rf = tl.finalRadiusKm, dF = tl.finalDepthKm, hr = tl.finalRimKm, Rp = tl.peakRingRadiusKm, w = SKETCH.peakRingWidthKm;
    const has = az !== null && az !== undefined;
    const x = has ? r * Math.sin(az) : 0, y = has ? r * Math.cos(az) : 0;
    if (r >= Rf) {
        // the blanket and the outer ring faults
        const blanket = hr * (Rf / r) ** 3;
        const rOut = tl.outerRingRadiusKm ?? Rf;
        const throwKm = rOut > Rf ? -SKETCH.outerThrowKm * smooth((r - Rf) / 4) * smooth((rOut + (has ? 1.5 * wobble(az, 11) : 0) - r) / 1.2) : 0;
        const lumps = has ? SKETCH.hummockFraction * blanket * hummock(x, y, 6, 23) : 0;
        return blanket + throwKm + lumps;
    }
    // the terrace zone: from just outside the peak ring to the inner rim
    const r0 = terraceStartKm(tl);
    let h;
    if (r <= r0) h = -dF;
    else {
        const u = (r - r0) / (Rf - r0);
        const uw = has ? u + SKETCH.terraceWobble * Math.sin(Math.PI * u) * wobble(az, 5 + 2.7 * u) : u;   // each scarp wanders its own way
        // the blocks break away late in the collapse: a smooth wall first, the steps as it finishes
        const g = smooth((form - 0.5) / 0.5);
        h = -dF + (hr + dF) * ((1 - g) * smooth(uw) + g * terraceLevel(uw));
    }
    // the peak ring: a ring of hills, its centre offset DOWNRANGE (Collins et al. 2020)
    let rr = r, relief = tl.peakRingReliefKm;
    if (has) {
        const o = tl.peakRingOffsetKm ?? 0, down = tl.downrangeAzRad ?? 0;
        rr = Math.sqrt(r * r + o * o - 2 * r * o * Math.cos(az - down)) + SKETCH.peakRingWander * wobble(az, 3);
        relief *= 1 + SKETCH.peakRingMassif * (0.6 * wobble(az, 7) + 0.4 * hummock(x, y, 4, 9));
    }
    const inside = 1 - smooth((r - (Rf - 3)) / 3);                            // nothing of the ring survives onto the rim
    h += Math.max(0, relief) * Math.exp(-(((rr - Rp) / w) ** 2)) * inside;
    if (has) h += SKETCH.floorHummockKm * hummock(x, y, 4, 31) * (1 - smooth((r - r0) / 3));
    return h;
}
/** How far the collapse has run, 0 → 1. */
export function collapseProgress(tl, t) { return smooth((t - tl.formS) / (tl.collapseEndS - tl.formS)); }
/** How much of the ground is the finished basin's structure, 0 → 1: with the runs, from the moment the central peak has fallen back until their ground is at rest. */
export function structureShare(tl, t) { return tl.runs ? smooth((t - tl.runs.goneS) / (tl.collapseEndS - tl.runs.goneS)) : collapseProgress(tl, t); }
/** Along the trajectory (+ uprange) and across it, km from the final crater's centre. */
const alongOf = (tl, r, az) => r * Math.cos(az - tl.fromAzimuthDeg * RAD);
const acrossOf = (tl, r, az) => r * Math.sin(az - tl.fromAzimuthDeg * RAD);
/**
 * The hole's own centre at time t (km east, north of the final crater's centre): with the runs it opens where the body
 * touched down and its centre moves downrange as it grows; it is the origin once the basin is finished.
 */
export function holeCentre(tl, t) {
    if (!tl.runs || !(t > 0)) return { alongKm: tl.runs ? tl.touchdown.alongKm : 0, east: tl.touchdown.east, north: tl.touchdown.north };
    const c = tl.runs.holeAt(t).centreKm * (1 - structureShare(tl, t)), a = tl.fromAzimuthDeg * RAD;
    return { alongKm: c, east: c * Math.sin(a), north: c * Math.cos(a) };
}
/** Radius of the open hole at time t (km): the growing bowl, then the widening crater. */
export function craterRadiusKm(tl, t) {
    if (t <= 0) return 0;
    if (tl.runs) {
        // the runs' half-width where the ground crosses its old level; it stops widening for a while before the rim settles (dips < 1 km are held)
        const g = structureShare(tl, t), w = tl.runs.widestS, half = tl.runs.holeAt(Math.min(t, w)).halfKm;
        return half + (tl.finalRadiusKm - half) * g;
    }
    if (t < tl.formS) return tl.transientRadiusKm * (t / tl.formS) ** SKETCH.growthExp;
    return tl.transientRadiusKm + (tl.finalRadiusKm - tl.transientRadiusKm) * collapseProgress(tl, t);
}
/** Height of the ground (km, negative = down) at distance r from the centre, at time t. With no azimuth: the mean of the up- and downrange sides at r from the HOLE's centre. */
export function surfaceHeightKm(tl, rKm, t, az = null) {
    return craterHeightKm(tl, rKm, t, az) + seaFloorOffsetKm(rKm, az);
}
/** The crater's own relief (km) — the height above the old sea floor the impact made, without the sea floor's slope. */
export function craterHeightKm(tl, rKm, t, az = null) {
    if (t <= 0) return 0;
    if (tl.runs) {
        if (t >= tl.collapseEndS) return finalProfile(rKm, tl, az);
        const s = tl.runs.sliceAt(t), g = structureShare(tl, t), has = az !== null && az !== undefined;
        const z = has ? tl.runs.fromSlice(s, alongOf(tl, rKm, az), acrossOf(tl, rKm, az)) : tl.runs.fromSlice(s, s.centreKm, rKm);
        return g > 0 ? (1 - g) * z + g * finalProfile(rKm, tl, az, 1) : z;
    }
    if (t < tl.formS) return transientProfile(rKm, tl, (t / tl.formS) ** SKETCH.growthExp);
    if (t >= tl.collapseEndS) return finalProfile(rKm, tl, az);
    const s = collapseProgress(tl, t);
    const uplift = SKETCH.upliftFraction * tl.transientDepthKm * Math.sin(Math.PI * s)
        * Math.exp(-((rKm / (SKETCH.upliftWidth * tl.transientRadiusKm)) ** 2));
    return (1 - s) * transientProfile(rKm, tl, 1) + s * finalProfile(rKm, tl, az, s) + uplift;
}
/**
 * How much of the ground at (r, az) is the peak ring, 0–1, once it has formed: the
 * uplifted granite basement IODP–ICDP Expedition 364 cored (a display weight for
 * its colour; the same offset centre as the hills).
 */
export function peakRingWeight(tl, r, az, t) {
    if (!(t > tl.formS)) return 0;
    const o = tl.peakRingOffsetKm ?? 0, down = tl.downrangeAzRad ?? 0;
    const rr = Math.sqrt(r * r + o * o - 2 * r * o * Math.cos(az - down)) + SKETCH.peakRingWander * wobble(az, 3);
    return structureShare(tl, t) * Math.exp(-(((rr - tl.peakRingRadiusKm) / SKETCH.peakRingWidthKm) ** 2));
}
/**
 * The ground at many fixed points at once — what the stage draws every frame. The
 * same numbers as `surfaceHeightKm` at each (r, az) (gated), with the expensive
 * part, the final basin's structure, worked out once: the final profile is linear in
 * how far the terraces have broken away, so two copies of it are enough.
 */
export function groundField(tl, rs, azs) {
    const n = rs.length, F0 = new Float64Array(n), F1 = new Float64Array(n), ring = new Float64Array(n), ramp = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n);
    for (let k = 0; k < n; k++) {
        ramp[k] = seaFloorOffsetKm(rs[k], azs[k]);
        if (tl.runs) { X[k] = alongOf(tl, rs[k], azs[k]); Y[k] = acrossOf(tl, rs[k], azs[k]); } else F0[k] = finalProfile(rs[k], tl, azs[k], 0);
        F1[k] = finalProfile(rs[k], tl, azs[k], 1);
        ring[k] = peakRingWeight(tl, rs[k], azs[k], tl.collapseEndS + 1);
    }
    return {
        /** heights (km) at time t into `out`. */
        heightsAt(t, out) {
            if (t <= 0) { for (let k = 0; k < n; k++) out[k] = ramp[k]; return out; }
            if (tl.runs && t < tl.collapseEndS) {
                const s = tl.runs.sliceAt(t), g = structureShare(tl, t);
                for (let k = 0; k < n; k++) { const z = tl.runs.fromSlice(s, X[k], Y[k]); out[k] = (g > 0 ? (1 - g) * z + g * F1[k] : z) + ramp[k]; }
                return out;
            }
            if (t < tl.formS) { const g = (t / tl.formS) ** SKETCH.growthExp; for (let k = 0; k < n; k++) out[k] = transientProfile(rs[k], tl, g) + ramp[k]; return out; }
            if (t >= tl.collapseEndS) { for (let k = 0; k < n; k++) out[k] = F1[k] + ramp[k]; return out; }
            const s = collapseProgress(tl, t), g = smooth((s - 0.5) / 0.5), up = SKETCH.upliftFraction * tl.transientDepthKm * Math.sin(Math.PI * s);
            const w = SKETCH.upliftWidth * tl.transientRadiusKm;
            for (let k = 0; k < n; k++) {
                const r = rs[k];
                out[k] = (1 - s) * transientProfile(r, tl, 1) + s * ((1 - g) * F0[k] + g * F1[k]) + up * Math.exp(-((r / w) ** 2)) + ramp[k];
            }
            return out;
        },
        /** the old sea floor's own height at point k (km; the slope, not the crater) — the stage tints relief net of it. */
        rampAt(k) { return ramp[k]; },
        /** the peak-ring colour weight at time t (as `peakRingWeight`). */
        ringAt(t, k) { return t > tl.formS ? structureShare(tl, t) * ring[k] : 0; },
        /** distance of every point from the HOLE's centre at time t (km) into `out` — the hole opens uprange of the final centre. */
        holeDistances(t, out) {
            const c = holeCentre(tl, t).alongKm;
            if (!c) { for (let k = 0; k < n; k++) out[k] = rs[k]; return out; }
            for (let k = 0; k < n; k++) out[k] = Math.hypot(X[k] - c, Y[k]);
            return out;
        },
    };
}
// ── the returning sea ───────────────────────────────────────────────────────
/**
 * The crater was cut in a shelf sea, and the sea came back. Drill cores of the
 * peak ring (IODP–ICDP Expedition 364) show it flooding the basin through an
 * EMBAYMENT in the north-east rim — the side where the water was deeper
 * (Gulick et al. 2008 seismic: ~100 m to the SW, over a kilometre to the NE) —
 * laying ~90 m of breccia on the ring within about an hour and filling the
 * basin within the first day (Gulick et al. 2019). Both read from search
 * results quoting the papers, not the papers themselves.
 *
 * THE SEA FLOOR SLOPES (SEA_FLOOR): the platform shoaled to the south-west and
 * deepened to the north-east. The ramp runs through the evidence table's OWN
 * three numbers (TARGET.waterDepthKm lo / value / hi — one copy): the centre
 * keeps its 1 km of water, the SW shoals toward 0.1 km and the NE deepens
 * toward 2 km. Its shape (a tanh along the NE axis) and length are a SKETCH.
 * The impact is cut into that tilted surface — the crater's relief is added to
 * the old sea floor, so the NE rim stands DEEPER than the SW one, and with a
 * 1 km rim on a floor already ~0.5 km below the centre's, the NE rim is UNDER
 * the sea. That is an output, not a choice: the inflow is therefore summed
 * around the WHOLE rim, crest by crest, and the breach is simply where the
 * crest is lowest.
 *
 * PHYSICS here, and only two laws:
 *   • a front of water runs at the DAM-BREAK speed 2√(g d) (Ritter 1892) —
 *     the pushed-back sea over its own local depth, and the sheet that pours
 *     into the empty basin over the head above the crest it came over;
 *   • each part of the rim passes water as a BROAD-CRESTED WEIR: critical
 *     flow, q = (2/3)^{3/2} √g H^{3/2} per metre of crest (exact for an ideal
 *     weir), drowned as the basin rises past that crest (Villemonte 1947,
 *     exponents recalled) — so the inflow slows to nothing as the basin reaches
 *     sea level. The basin fills by that discharge into its own shape (the
 *     kernel's ground, every azimuth): level(t) is an INTEGRAL, not a timing.
 * SKETCH (verified:false): the ramp's shape and length, the breach's
 * direction, width and sill, how far the water was pushed out, how long the
 * inflow sheet stays on high ground, and the silt fading from the water. No
 * seiches, no overflow back out, no acceleration of the sheet down the walls.
 */
export const SEA = Object.freeze({
    verified: false,
    channelAzDeg: 45,          // the breach faces NE (the embayment of Gulick et al. 2019, 'search')
    channelWidthKm: 30,        // its width (sketch)
    channelEdgeKm: 6,          // its banks
    sillKm: 0,                 // cut down to the old sea floor where it crosses the rim (sketch)
    reachFactor: 2.5,          // it runs out across the rampart to this × the crater radius
    cavityFactor: 2,           // the impact pushes the sea back to this × the transient radius (sketch)
    villemonteExp: 0.385,      // drowned-weir correction (1 − (h₂/h₁)^1.5)^0.385 (recalled)
    cascadeFilmKm: 0.03,       // the water pouring over the crest is drawn this thick (display)
    sheetDrainS: 20 * 60,      // the inflow sheet drains off high ground over this time (display)
    frontBandKm: 6,            // the leading edge of the sheet is drawn white this wide (display)
    siltFadeS: 6 * 3600,       // the inflow is brown with debris; it settles out over hours (display)
});
/** The sloping sea floor: the deep-water axis, and how far the ramp takes to approach the table's extremes. */
export const SEA_FLOOR = Object.freeze({ verified: false, axisDeg: 45, lengthKm: 120 });
/** The sea's surface above the old sea floor at the crater centre (km): the site's water depth. */
export const SEA_LEVEL_KM = TARGET.waterDepthKm.value;
/** Water depth over the old sea floor at (r, az) (km): the table's lo → value → hi along the NE axis. */
export function waterDepthKm(r, az) {
    const d = TARGET.waterDepthKm;
    if (az === null || az === undefined) return d.value;
    const u = r * Math.cos(az - SEA_FLOOR.axisDeg * RAD), th = Math.tanh(u / SEA_FLOOR.lengthKm);
    return d.value + (u > 0 ? d.hi - d.value : d.value - d.lo) * th;
}
/** Height of the old sea floor at (r, az) above its height at the crater centre (km; 0 with no azimuth). */
export function seaFloorOffsetKm(r, az) { return az === null || az === undefined ? 0 : SEA_LEVEL_KM - waterDepthKm(r, az); }
/** Critical-flow discharge over a broad-crested weir, m² s⁻¹ per metre of width, head H (m). */
export function weirDischarge(Hm) { return Hm > 0 ? (2 / 3) ** 1.5 * Math.sqrt(G0) * Hm ** 1.5 : 0; }
/** Dam-break front speed over still water of depth d (km) — Ritter's 2√(g d), km/s. */
export function damBreakSpeedKms(dKm) { return dKm > 0 ? 2 * Math.sqrt(G0 * dKm * 1000) / 1000 : 0; }
/** How much of the ground at (r, az) is the breach, 0–1. */
export function channelWeight(tl, r, az) {
    const a = az - SEA.channelAzDeg * RAD, along = r * Math.cos(a), lat = Math.abs(r * Math.sin(a));
    if (!(along > 0)) return 0;
    const Rf = tl.finalRadiusKm, b = SEA.channelWidthKm / 2, e = SEA.channelEdgeKm;
    const across = 1 - smooth((lat - b + e / 2) / e);
    const from = smooth((r - terraceStartKm(tl)) / 4), to = 1 - smooth((r - SEA.reachFactor * Rf) / (0.3 * Rf));
    return across * from * to;
}
/** The finished ground (km above the centre's old sea floor) at (r, az), the sloping floor included. */
function finishedGround(tl, r, az, { sillKm = SEA.sillKm } = {}) {
    const h = baseProfile(r, tl, az, 1), w = channelWeight(tl, r, az);
    return h - w * Math.max(0, h - sillKm) + seaFloorOffsetKm(r, az);
}
/**
 * The rim's CREST, azimuth by azimuth: the highest ground between the basin and
 * the open sea (km), and the width of rim each sample stands for. Water crosses
 * where the crest is below the sea.
 */
export function rimCrest(tl, { dAzDeg = 1, sillKm = SEA.sillKm } = {}) {
    const Rf = tl.finalRadiusKm, out = [];
    for (let a = dAzDeg / 2; a < 360; a += dAzDeg) {
        const az = a * RAD; let crest = -Infinity, at = Rf;
        for (let r = 0.85 * Rf; r <= 1.3 * Rf; r += 0.25) { const h = finishedGround(tl, r, az, { sillKm }); if (h > crest) { crest = h; at = r; } }
        out.push({ az, crestKm: crest, rKm: at, widthKm: at * dAzDeg * RAD });
    }
    return out;
}
/** The basin's shape from the finished ground at every azimuth: its floor, and area / volume below level h (km², km³). */
export function basinHypsometry(tl, { dr = 0.25, dAzDeg = 2.5, sillKm = SEA.sillKm } = {}) {
    const Rf = tl.finalRadiusKm, hs = [], as = [];
    for (let r = dr / 2; r < Rf; r += dr) for (let a = dAzDeg / 2; a < 360; a += dAzDeg) {
        hs.push(finishedGround(tl, r, a * RAD, { sillKm })); as.push(r * dr * dAzDeg * RAD);
    }
    let floor = Infinity; for (const h of hs) if (h < floor) floor = h;
    return {
        floorKm: floor,
        area(h) { let A = 0; for (let i = 0; i < hs.length; i++) if (hs[i] < h) A += as[i]; return A; },
        volume(h) { let V = 0; for (let i = 0; i < hs.length; i++) if (hs[i] < h) V += as[i] * (h - hs[i]); return V; },
    };
}
const SEA_CACHE = new WeakMap();
/**
 * The sea's clock for one impact: when the water comes back to the rim, when it
 * starts over the crest, and the basin level as it fills. `sillKm` and
 * `seaLevelKm` are overridable (the gates' negative controls).
 */
export function seaTimeline(tl, { sillKm = SEA.sillKm, seaLevelKm = SEA_LEVEL_KM, steps = 1500 } = {}) {
    const key = sillKm === SEA.sillKm && seaLevelKm === SEA_LEVEL_KM && steps === 1500;
    if (key && SEA_CACHE.has(tl)) return SEA_CACHE.get(tl);
    const s = seaLevelKm, Rf = tl.finalRadiusKm, pushedKm = SEA.cavityFactor * tl.transientRadiusKm;
    const crest = rimCrest(tl, { sillKm });
    const over = crest.filter((c) => c.crestKm < s);                 // the parts of the rim the sea crosses
    const lowest = crest.reduce((m, c) => (c.crestKm < m.crestKm ? c : m), crest[0]);
    // the pushed-back sea closes in at Ritter's speed over its OWN depth, azimuth by azimuth
    const frontAt = (az) => damBreakSpeedKms(s - seaFloorOffsetKm(Rf, az));
    const atRimAt = (az) => tl.formS + Math.max(0, pushedKm - Rf) / frontAt(az);
    const atRimS = over.length ? Math.min(...over.map((c) => atRimAt(c.az))) : Infinity;
    const inflowS = over.length ? Math.max(atRimS, tl.collapseEndS) : Infinity;   // the basin exists once the collapse is done
    const hyp = basinHypsometry(tl, { sillKm }), h0 = hyp.floorKm;
    /** inflow (m³/s) with the basin at level h (km): every crest below the sea is a weir, drowned by the basin. */
    const discharge = (h) => {
        let Q = 0;
        for (const c of over) {
            const H = (s - c.crestKm) * 1000, sub = Math.max(0, (h - c.crestKm) * 1000) / H;
            if (sub < 1) Q += weirDischarge(H) * c.widthKm * 1000 * (1 - sub ** 1.5) ** SEA.villemonteExp;
        }
        return Q;
    };
    const ts = [inflowS], hs = [h0];
    let total = Infinity;
    if (over.length) {
        let t = inflowS;
        for (let i = 1; i <= steps; i++) {
            const ha = h0 + (s - h0) * (i - 1) / steps, hb = h0 + (s - h0) * i / steps;
            const dV = (hyp.volume(hb) - hyp.volume(ha)) * 1e9, Q = discharge(0.5 * (ha + hb));
            t += Q > 0 ? dV / Q : Infinity;
            ts.push(t); hs.push(hb);
        }
        total = hyp.volume(s) * 1e9;
    }
    const levelAt = (t) => {
        if (!(t >= inflowS) || !over.length) return null;
        if (t >= ts[ts.length - 1]) return s;
        let lo = 0, hi = ts.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
        return hs[lo] + (hs[hi] - hs[lo]) * (t - ts[lo]) / (ts[hi] - ts[lo]);
    };
    let fullS = Infinity;
    if (over.length) { for (let i = 0; i < ts.length; i++) if (hyp.volume(hs[i]) * 1e9 >= 0.99 * total) { fullS = ts[i]; break; } }
    // the sheet that pours into the empty basin: from each crest it crosses, at 2√(g H) over that crest's head
    const sheet = over.map((c) => ({ x: c.rKm * Math.sin(c.az), z: -c.rKm * Math.cos(c.az), v: damBreakSpeedKms(s - c.crestKm) }));
    const out = {
        levelKm: s, pushedKm, atRimS, inflowS, fullS, floorKm: h0, volumeKm3: total / 1e9,
        peakFlowM3s: over.length ? discharge(h0) : 0, discharge, levelAt, hypsometry: hyp, table: { ts, hs },
        crest, over, lowest, sheet,
        /** the share of the rim's length the sea crosses, 0–1. */
        overShare: over.length / crest.length,
        /** front speed of the returning sea at azimuth az (km/s), and when it reaches the rim there (s). */
        frontAt, atRimAt,
        /** fastest sheet speed (km/s): the one over the lowest crest. */
        sheetKms: sheet.length ? Math.max(...sheet.map((q) => q.v)) : 0,
        /** where the edge of the pushed-back sea is at t, azimuth az (km from the centre; 0 = no hole in the water). */
        edgeKm(t, az = SEA_FLOOR.axisDeg * RAD) {
            if (!(t > 0)) return 0;
            if (t < tl.formS) {
                // a circle about the hole's own centre (which slides to the crater's by the time the bowl is formed): its far crossing
                const R = SEA.cavityFactor * craterRadiusKm(tl, t), c = cavityAlongKm(tl, t), th = az - tl.fromAzimuthDeg * RAD, q = R * R - (c * Math.sin(th)) ** 2;
                return c === 0 ? R : q < 0 ? 0 : Math.max(0, c * Math.cos(th) + Math.sqrt(q));
            }
            return Math.max(Rf, pushedKm - frontAt(az) * (t - tl.formS));
        },
        /** how far outside that edge a point is (km, negative inside; measured across the circle while the bowl opens). */
        outsideKm(t, r, az) {
            if (!(t > 0)) return Infinity;
            return t < tl.formS ? cavityOutsideKm(tl, t, r, az) : r - this.edgeKm(t, az);
        },
        /** when the inflow sheet reaches the point (x, z) on the plane (s; Infinity if no water comes). */
        sheetArrivalS(x, z) {
            let best = Infinity;
            for (const q of sheet) { const d = Math.hypot(x - q.x, z - q.z), tt = d / q.v; if (tt < best) best = tt; }
            return inflowS + best;
        },
        /** share of the basin's volume filled at t, 0–1. */
        filled(t) { const h = levelAt(t); return h === null || !(total > 0) ? 0 : hyp.volume(h) * 1e9 / total; },
        /** how brown the inflow is at t, 0–1 (display). */
        silt(t) { return t >= inflowS ? Math.exp(-(t - inflowS) / SEA.siltFadeS) : 0; },
    };
    if (key) SEA_CACHE.set(tl, out);
    return out;
}
const cavityAlongKm = (tl, t) => holeCentre(tl, t).alongKm * (1 - t / tl.formS);
const cavityOutsideKm = (tl, t, r, az, c = cavityAlongKm(tl, t), R = SEA.cavityFactor * craterRadiusKm(tl, t)) => Math.hypot(alongOf(tl, r, az) - c, acrossOf(tl, r, az)) - R;
/**
 * The water surface at many fixed points (what the stage draws): the level in km
 * above the centre's old sea floor, NaN where the point is dry. `ground` is the
 * ground's height at the same points at the same time (groundField's own
 * numbers). Inside the basin a point is wet only once the inflow sheet has
 * reached it; behind the front the sheet lies thin on high ground and drains
 * to the pool (display), and `flow` (optional) gets how much of it is moving
 * water — the front's white band and the falls over the crest, 0–1.
 */
export function seaField(tl, rs, azs) {
    const sea = seaTimeline(tl), n = rs.length, Rf = tl.finalRadiusKm, s = sea.levelKm;
    const arrive = new Float64Array(n), crestIdx = new Int16Array(n), front = new Float64Array(n);
    for (let k = 0; k < n; k++) {
        const r = rs[k], az = azs[k];
        front[k] = sea.frontAt(az);           // the returning sea's speed along this point's azimuth (fixed; edgeKm's own)
        arrive[k] = r < Rf ? sea.sheetArrivalS(r * Math.sin(az), -r * Math.cos(az)) : Infinity;
        const a = ((az / RAD) % 360 + 360) % 360; crestIdx[k] = Math.min(sea.crest.length - 1, Math.floor(a / (360 / sea.crest.length)));
    }
    return {
        sea,
        /** `cand` (optional) receives the level the water WOULD have at each point (NaN where none applies) — the
         *  stage lays a dry point's surface there, so the shoreline is a flat sheet fading out, not a skirt up the wall. */
        levelsAt(t, ground, out, cand = null, flow = null) {
            const hb = sea.levelAt(t), film = SEA.cascadeFilmKm;
            // sea.edgeKm(t, az) with the per-azimuth speed looked up once (the same arithmetic, gated)
            const opening = t > 0 && t < tl.formS, cAt = opening ? cavityAlongKm(tl, t) : 0, cR = opening ? SEA.cavityFactor * craterRadiusKm(tl, t) : 0, back = t - tl.formS, pushed = sea.pushedKm;
            for (let k = 0; k < n; k++) {
                const r = rs[k], g = ground[k];
                let L = NaN, f = 0;
                if (t <= 0 || (opening ? cavityOutsideKm(tl, t, r, azs[k], cAt, cR) >= 0 : r >= Math.max(Rf, pushed - front[k] * back))) L = s;                              // the open sea (and the sea floor not yet dug)
                else if (r < Rf && hb !== null && t >= arrive[k]) {
                    // the sheet has reached this point: the pool, or a thin film of moving water on the ground above it
                    const since = t - arrive[k], thin = film * Math.exp(-since / SEA.sheetDrainS);
                    L = Math.max(hb, g + thin);
                    const band = Math.max(0, 1 - since * sea.sheetKms / SEA.frontBandKm);
                    f = L > hb + 1e-6 ? Math.max(band, 0.5) : band;
                }
                // over a drowned crest the sea pours in: the falls
                if (r >= 0.85 * Rf && r < 1.3 * Rf && hb !== null && hb < s && sea.crest[crestIdx[k]].crestKm < s && L === s && g > hb) f = Math.max(f, 0.35);
                if (cand) cand[k] = L;
                out[k] = L > g ? L : NaN;
                if (flow) flow[k] = out[k] === out[k] ? f : 0;
            }
            return out;
        },
    };
}

/** Drop of a spherical Earth's surface below the tangent plane at distance r (km). */
export function curvatureDropKm(rKm) { return rKm * rKm / (2 * R_EARTH / 1000); }
/** How hot the crater floor looks, 0–1 (a display quantity). */
export function meltGlow(tl, t) { return t <= 0 ? 0 : Math.exp(-t / SKETCH.meltGlowS); }

// ── the sky ─────────────────────────────────────────────────────────────────
let _landing = null;
function landingTable() {
    if (_landing) return _landing;
    const r = [], T = [];
    for (let km = 20; km <= 19900; km *= 1.05) { const f = ballisticFlight(km * 1000); if (!f) break; r.push(km); T.push(f.timeS); }
    return (_landing = { r, T });
}
/**
 * Distance (km) at which thrown-out rock is LANDING at time t: the inverse of
 * the exact ballistic flight time. Launch is taken as t = 0 (the excavation
 * itself lasts ~a minute, so this leads the real front by up to that much).
 */
export function landingRadiusKm(t) {
    const { r, T } = landingTable();
    if (!(t > T[0])) return 0;
    if (t >= T[T.length - 1]) return HALF_CIRCUMFERENCE_KM;
    let lo = 0, hi = T.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
    return r[lo] + (r[hi] - r[lo]) * (t - T[lo]) / (T[hi] - T[lo]);
}
/** The ejecta curtain: an outward-leaning cone standing on `baseKm`. */
export function curtainState(tl, t) {
    const c = holeCentre(tl, Math.min(t, tl.formS));
    if (t <= tl.contactS) return { visible: false, baseKm: 0, heightKm: 0, topKm: 0, opacity: 0, east: c.east, north: c.north };
    const baseKm = Math.max(craterRadiusKm(tl, t), landingRadiusKm(t));
    const heightKm = Math.min(SKETCH.curtainMaxKm, SKETCH.curtainSlope * baseKm);
    const thin = Math.min(1, (tl.transientRadiusKm / baseKm) ** 1.5);
    return { visible: baseKm < SCENE_RADIUS_KM * 1.1, baseKm, heightKm, topKm: baseKm + heightKm, opacity: 0.55 * thin + 0.08, east: c.east, north: c.north };
}
/**
 * THE EJECTA AS FRAGMENTS (2026-12-14). The curtain above is a sketched cone;
 * this is what the cone is made of: material leaving the growing bowl on
 * ballistic arcs. Three recalled laws, `EJECTA.verified: false`:
 *   - launch SPEED falls with launch radius x as the point-source scaling of
 *     Housen & Holsapple: v = C₂ √(g R) (x/R)^(−1/μ), R the transient radius;
 *   - material leaves when the hole's edge passes it (the runs' own width
 *     against time, crater-runs.js), so the fast centre goes first, from
 *     wherever the hole's centre then is;
 *   - launch mass is uniform in excavated VOLUME (M(<x) ∝ x³), at 45°.
 * Flight is flat-Earth ballistic in vacuum (the fireball has pushed the air
 * aside; drag is NOT modelled). Within the 460 km local scene that is within
 * a few % of the exact spherical flight (gated), and anything faster simply
 * leaves the scene, as it did. The curtain then EMERGES as the locus of the
 * fragments in flight — an inverted cone whose foot is where rock is landing.
 * Gated and MEASURED: the mass landing beyond distance d falls as d^−0.99
 * over 100–400 km (the blanket law, ejectaThickness ∝ r⁻³, gives d^−1 — two
 * recalled laws, agreeing without being fitted; 3μ/2 = 0.83 is what the speed
 * law alone would give, the launch radius adds the rest); and the foot of the
 * curtain the fragments form lands within ~25 % of the sketched curtainState.
 * The fastest fragments, from the centre, pass escape speed and leave.
 */
/** When the opening hole's edge reaches x km from its centre (s). */
export function edgePassesS(tl, x) {
    if (!tl.runs) return tl.formS * (x / tl.transientRadiusKm) ** (1 / SKETCH.growthExp);
    let lo = 0, hi = tl.formS;
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (tl.runs.holeAt(m).halfKm < x) lo = m; else hi = m; }
    return hi;
}
export const EJECTA = Object.freeze({ verified: false, mu: 0.55, c2: 0.6, launchDeg: 45, minLaunchRadiusFraction: 0.08 });
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** n fragments: launch radius, azimuth, time, speed (km/s), and where each lands (km, flat). */
export function ejectaFragments(tl, { n = 4000, seed = 66 } = {}) {
    const rnd = mulberry(seed), R = tl.transientRadiusKm, gK = G0 / 1000, el = EJECTA.launchDeg * RAD;
    const u0 = EJECTA.minLaunchRadiusFraction ** 3, out = new Array(n);
    // launch time (and, with the runs, the hole's centre then) against launch radius, once on a fine grid
    const NG = 400, tab = Array.from({ length: NG + 1 }, (_, i) => { const xf = Math.max(1e-6, i / NG), t = edgePassesS(tl, xf * R), c = holeCentre(tl, t); return { t, e: c.east, n: c.north }; });
    const at = (xf) => { const q = Math.min(NG - 1e-9, xf * NG), i = Math.floor(q), f = q - i, a = tab[i], b = tab[i + 1]; return { t: a.t + (b.t - a.t) * f, e: a.e + (b.e - a.e) * f, n: a.n + (b.n - a.n) * f }; };
    for (let i = 0; i < n; i++) {
        const u = u0 + (1 - u0) * (i + rnd()) / n;                   // stratified in excavated volume
        const xf = Math.cbrt(u), x = R * xf;
        const v = EJECTA.c2 * Math.sqrt(gK * R) * xf ** (-1 / EJECTA.mu);   // km/s
        const from = at(xf), tLaunch = tl.runs ? from.t : tl.formS * xf ** (1 / SKETCH.growthExp);
        const vh = v * Math.cos(el), vz = v * Math.sin(el), flight = 2 * vz / gK;
        out[i] = { x, az: rnd() * 2 * Math.PI, tLaunch, speedKms: v, vh, vz, flightS: flight, landKm: x + vh * flight, jitter: rnd(), east0: tl.runs ? from.e : 0, north0: tl.runs ? from.n : 0 };
    }
    return out;
}
/**
 * The curtain as a SHEET: the same three laws as the fragments, followed along one line. Each point left the ground
 * where the hole's edge was `ageS` ago and has flown since, so the sheet starts at the edge, runs up the standing wall
 * and leans outward above it. `mass` is the rock per unit area of the sheet, relative to the densest point.
 * Returned from the edge outward: distance from the hole's centre at each point's launch, height (km), age, that centre.
 */
export function curtainSheet(tl, t, n = 28) {
    if (!(t > tl.contactS)) return [];
    const R = tl.transientRadiusKm, gK = G0 / 1000, el = EJECTA.launchDeg * RAD, out = [];
    const xEdge = t >= tl.formS ? 1 : Math.min(1, craterRadiusKm(tl, t) / R), x0 = EJECTA.minLaunchRadiusFraction;
    if (!(xEdge > x0)) return [];
    for (let i = 0; i < n; i++) {
        const xf = xEdge * (x0 / xEdge) ** (i / (n - 1)), tL = edgePassesS(tl, xf * R), age = Math.max(0, t - tL), c = holeCentre(tl, tL);
        const v = EJECTA.c2 * Math.sqrt(gK * R) * xf ** (-1 / EJECTA.mu), r = xf * R + v * Math.cos(el) * age, h = v * Math.sin(el) * age - 0.5 * gK * age * age;
        out.push({ xf, r, h, ageS: age, east: c.east, north: c.north, landed: h < 0 });
    }
    let top = 0;
    for (let i = 0; i < n; i++) {
        const a = out[Math.max(0, i - 1)], b = out[Math.min(n - 1, i + 1)], dl = Math.hypot(b.r - a.r, b.h - a.h);
        out[i].mass = dl > 0 ? 3 * out[i].xf ** 2 * Math.abs(a.xf - b.xf) / (dl * Math.max(1, out[i].r)) : 0; top = Math.max(top, out[i].mass);
    }
    for (const p of out) p.mass = top > 0 ? p.mass / top : 0;
    return out;
}
/** Where one fragment is at time t: radius from where the hole's centre was at its launch (`east0`, `north0`) and height (km); null before launch or after landing. */
export function fragmentAt(f, t) {
    const tau = t - f.tLaunch;
    if (!(tau >= 0) || tau > f.flightS) return null;
    const gK = G0 / 1000;
    return { r: f.x + f.vh * tau, h: f.vz * tau - 0.5 * gK * tau * tau, age: tau, rising: tau < f.flightS / 2 };
}

/** The fireball: grows to its scaling-law radius, then fades. */
export function fireballState(tl, t) {
    if (t <= 0) return { radiusKm: 0, opacity: 0 };
    const radiusKm = tl.fireballKm * (1 - Math.exp(-t / SKETCH.fireballRiseS));
    return { radiusKm, opacity: Math.exp(-t / SKETCH.fireballFadeS) };
}

// ── the planet ──────────────────────────────────────────────────────────────
/**
 * How far each front has travelled from the crater along the ground (km), up
 * to the antipode. Speeds are impact-model.js's own: first strong shaking at
 * SEISMIC_SPEED, the air blast at the speed of sound, the tsunami at the
 * shallow-water speed past its published anchor, and falling debris at the
 * exact ballistic flight time (launch taken as t = 0).
 */
export function frontsAt(t) {
    const cap = (km) => ({ km: Math.max(0, Math.min(HALF_CIRCUMFERENCE_KM, km)), done: km >= HALF_CIRCUMFERENCE_KM });
    if (!(t > 0)) return { seismic: cap(0), debris: cap(0), blast: cap(0), tsunami: cap(0) };
    const anchor = tsunamiAt(1), far = tsunamiAt(1e7);          // inside the anchor; well outside it
    const aKm = 220, aS = aKm * 1000 / (1 / anchor.arrivalS);   // anchor: 220 km at aS seconds
    const wave = t <= aS ? aKm * t / aS : aKm + (t - aS) * far.speedMs / 1000;
    return {
        seismic: cap(SEISMIC_SPEED * t / 1000), debris: cap(landingRadiusKm(t)),
        blast: cap(SOUND_SPEED * t / 1000), tsunami: cap(wave),
    };
}
/**
 * THE TSUNAMI ON THE LOCAL SEA — COMPUTED (tsunami.js). After the published hand-off (10 min: a ring 1.5 km high,
 * ~50 km wide, 220 km out) the wave is the shallow-water solver's, run along `LOCAL_WAVE.azimuths` lines over this
 * scene's own sloping sea floor (`waterDepthKm`): fast and long-lived over the deep north-east, a slow bore over the
 * shallow south-west — so the ring stops being round. Before the hand-off it is tsunami.js `earlyWave`, a SKETCH
 * between the two published points. Each line knows nothing of its neighbours (no bending of the crest sideways).
 * Drawn at TRUE height.
 */
export const LOCAL_WAVE = Object.freeze({ azimuths: 12, fromKm: 100, toKm: 640, dsKm: 2, untilS: 2.5 * 3600, everyS: 30 });
let localWaveCache = null;
/** The runs (one per azimuth, clockwise from north, today's bearings), made on first use (~0.5 s). */
export function localTsunami() {
    if (localWaveCache) return localWaveCache;
    const runs = [];
    for (let a = 0; a < LOCAL_WAVE.azimuths; a++) {
        const az = a * 2 * Math.PI / LOCAL_WAVE.azimuths;
        runs.push(TS.runLine({ depthAt: (sM) => 1000 * waterDepthKm(sM / 1000, az), fromM: LOCAL_WAVE.fromKm * 1000, toM: LOCAL_WAVE.toKm * 1000, dsM: LOCAL_WAVE.dsKm * 1000, untilS: LOCAL_WAVE.untilS, everyS: LOCAL_WAVE.everyS }));
    }
    return (localWaveCache = { runs, endS: LOCAL_WAVE.untilS });
}
/** Is there a wave on the local sea at time t? */
export function tsunamiActive(t) { return t > 0 && t < LOCAL_WAVE.untilS; }
/** Height of the sea surface above its still level (km) at (r, az) and time t. */
export function tsunamiSurfaceKm(t, rKm, az = SEA_FLOOR.axisDeg * RAD) {
    if (!(t > 0) || t >= LOCAL_WAVE.untilS) return 0;
    if (t < TS.SOURCE.timeS) { const e = TS.earlyWave(t); return TS.ringShape(rKm * 1000, { heightM: e.heightM, radiusKm: e.km, widthKm: e.widthKm }) / 1000; }
    const { runs } = localTsunami(), n = runs.length, x = (((az / (2 * Math.PI)) % 1) + 1) % 1 * n, a0 = Math.floor(x) % n, f = x - Math.floor(x);
    return ((1 - f) * TS.sampleLine(runs[a0], t, rKm * 1000) + f * TS.sampleLine(runs[(a0 + 1) % n], t, rKm * 1000)) / 1000;
}
/** Where the crest is and how high (km) along azimuth az at time t: the sketch before the hand-off, the run's own record after. */
export function tsunamiCrest(t, az = SEA_FLOOR.axisDeg * RAD) {
    if (!(t > 0) || t >= LOCAL_WAVE.untilS) return null;
    if (t < TS.SOURCE.timeS) { const e = TS.earlyWave(t); return { km: e.km, heightKm: e.heightM / 1000, computed: false }; }
    const { runs } = localTsunami(), n = runs.length, run = runs[Math.round((((az / (2 * Math.PI)) % 1) + 1) % 1 * n) % n];
    const c = run.crest[Math.min(run.crest.length - 1, Math.round((t - run.times[0]) / LOCAL_WAVE.everyS))];
    if (!(c.heightM > 1) || c.km > LOCAL_WAVE.toKm - 3 * LOCAL_WAVE.dsKm) return null;      // it has left the local sea
    return { km: c.km, heightKm: c.heightM / 1000, computed: true };
}
/**
 * Is the wave breaking here? The ratio of the wave's height to the water under it, against the depth-limited
 * breaking ratio (0.78: McCowan's solitary-wave limit, recalled — `BREAKING.verified` false). 0 below `onset`
 * of that ratio, 1 at it: what the stage whitens. A trough that bares the floor counts as fully broken water.
 */
/** DISPLAY: how flooded land is drawn on the planet — colour by run-up (log, 3 m → 300 m), and how wide a line's strip is (degrees of arc). */
export const RUNUP_RAMP = Object.freeze(['#ffb454', '#ff4d6d']);
export const RUNUP_DRAW = Object.freeze({ loM: 3, hiM: 300 });
export function runupShow(m) { return m > RUNUP_DRAW.loM ? Math.min(1, Math.log(m / RUNUP_DRAW.loM) / Math.log(RUNUP_DRAW.hiM / RUNUP_DRAW.loM)) : 0; }
export const BREAKING = Object.freeze({ verified: false, ratio: 0.78, onset: 0.45 });
export function tsunamiFoam(etaKm, depthKm) {
    if (!(depthKm > 0)) return 0;
    const x = (Math.abs(etaKm) / depthKm / BREAKING.ratio - BREAKING.onset) / (1 - BREAKING.onset);
    return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
}
/** The display stretch of a wave height and its colours (tsunami.js's own, handed on to the stage). */
export const tsunamiShow = TS.waveShow;
export const TSUNAMI_RAMP = TS.WAVE_RAMP;
/**
 * THE AIR BLAST AS A SHOCK. Where it is (the speed of sound: `frontsAt`) and how strong (impact-model.js `airBlast`,
 * an order-of-magnitude law this far outside its calibration) are the kernels'. `show` is a DISPLAY stretch of the
 * overpressure: 0 at 1 kPa (windows rattle), 1 at 10 MPa. The width of the band the stage draws behind the front is display.
 */
export const BLAST_SHOW = Object.freeze({ loPa: 1e3, hiPa: 1e7, bandFraction: 0.07, bandMinKm: 5, bandMaxKm: 300 });
export function blastState(tl, t) {
    const f = frontsAt(t).blast;
    if (!(t > 0) || !(f.km > 1) || f.done) return { visible: false, km: 0, overpressurePa: 0, windMs: 0, show: 0, bandKm: 0 };
    const b = airBlast(tl.energyJ, f.km * 1000);
    const show = Math.max(0, Math.min(1, Math.log10(b.overpressurePa / BLAST_SHOW.loPa) / Math.log10(BLAST_SHOW.hiPa / BLAST_SHOW.loPa)));
    return { visible: show > 0.01, km: f.km, overpressurePa: b.overpressurePa, windMs: b.windMs, show, bandKm: Math.min(BLAST_SHOW.bandMaxKm, Math.max(BLAST_SHOW.bandMinKm, BLAST_SHOW.bandFraction * f.km)) };
}
/** Seconds for a front to travel `km` from the crater (default: to the antipode). */
export function frontArrivalS(name, km = HALF_CIRCUMFERENCE_KM) {
    let lo = 1, hi = 40 * 86400;
    for (let i = 0; i < 60; i++) { const mid = Math.sqrt(lo * hi); if (frontsAt(mid)[name].km >= km) hi = mid; else lo = mid; }
    return hi;
}
/**
 * Debris launched at 45° takes ever longer to reach the far side (the last
 * stretch needs near-escape speed and days aloft), so "most of the planet" is
 * the useful mark: 90 % of the way to the antipode.
 */
export const DEBRIS_MOST_KM = 0.9 * HALF_CIRCUMFERENCE_KM;

const _climate = new Map(), SOOT = AF.WINTERS.soot;
/**
 * The dark years (after.js): when the page's marks fall. Night falls place by
 * place as the cloud of dust and soot closes over (the debris front, hours),
 * and lifts as the published soot run has it (20 months under 1 %, half back
 * after 5.7 years); the temperature is that run's too, land and sea apart.
 * (Until 2026-12-29 this was soot alone, spreading for weeks, over ONE box of
 * ocean: dark from day 23, when the same page had already put out the Sun over
 * most of the planet, and still 13 °C cold after ten years.)
 * `winter` (after.js): soot unless told; the other two are never this dark, and say null where a mark has no meaning.
 */
export function climateTrack(winter = SOOT) {
    if (_climate.has(winter.key)) return _climate.get(winter.key);
    const soot = CLIMATE_TARGETS.find((c) => c.id === 'soot'), k = winter.track(), at = (x) => (x == null ? null : x * YEAR_S);
    let lo = 1, hi = 30 * 86400;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (daylightLeft(mid) < DARK_THRESHOLD) hi = mid; else lo = mid; }
    _climate.set(winter.key, {
        winter, run: k, lightAt: (t) => daylightLeft(t, winter), targetCoolingK: soot.peakCoolingK, darkStartS: hi, darkEndS: at(k.lightYr), halfLightS: at(k.halfLightYr),
        coldestS: k.coldestYr * YEAR_S, coldestK: k.coldestK, landK: k.landK, seaK: k.seaK, nearlyS: k.nearlyYr * YEAR_S, recoveredS: k.backYr * YEAR_S,
    });
    return _climate.get(winter.key);
}
/** Share of the planet under the cloud (0–1): the cap the debris front has swept. */
export function underCloud(t) { return t > 0 ? (1 - Math.cos(Math.min(Math.PI, frontsAt(t).debris.km / (HALF_CIRCUMFERENCE_KM / Math.PI)))) / 2 : 0; }
/** Share of its normal sunlight that reaches the ground, averaged over the whole planet. */
export function daylightLeft(t, winter = SOOT) {
    if (!(t > 0)) return 1; let through = AF.clearing(t / YEAR_S); if (winter !== SOOT) through += (winter.clearing(t / YEAR_S) - through) * AF.takesOver(t);      // (the first day is the same in all three)
    return 1 - underCloud(t) * (1 - through);
}
/** Sunlight at the ground (0–1, the planet's mean) and the change of the yearly-mean temperature (°C): the planet's, the land's and the sea's. */
export function skyAt(t, winter = SOOT) {
    if (!(t > 0)) return { light: 1, tempK: 0, landK: 0, seaK: 0 };
    const c = winter.changeAt(Math.min(t, LONG_END_S) / YEAR_S);
    return { light: daylightLeft(t, winter), tempK: c.global, landK: c.land, seaK: c.sea };
}
/**
 * How the stage shades the planet (DISPLAY quantities, 0–1): `dim` follows the
 * square root of the sunlight and never falls below 0.45, so the darkest years
 * are drawn dim, not black; `cold` is the cooling as a share of the deepest.
 */
export const shadeDim = (light) => 0.45 + 0.55 * Math.sqrt(Math.max(0, Math.min(1, light)));
export function skyShade(t, winter = SOOT) {
    const sky = skyAt(t, winter), c = climateTrack();
    return { dim: shadeDim(sky.light), cold: Math.max(0, Math.min(1, -sky.tempK / c.targetCoolingK)), light: sky.light };
}

// ── the clock ───────────────────────────────────────────────────────────────
// One slider for everything: the approach is linear, and after contact time is
// "soft-logarithmic" — linear for the first few seconds, logarithmic beyond —
// so seconds, hours and decades each get room. Exact inverse below.
const SPLIT = 0.2;
const LOGSPAN = Math.log(1 + LONG_END_S / SKETCH.softLogS);
/** Slider 0–1 → seconds since contact. */
export function sliderToTime(s) {
    const u = Math.max(0, Math.min(1, s));
    return u < SPLIT ? -APPROACH_S * (1 - u / SPLIT) : SKETCH.softLogS * Math.expm1(LOGSPAN * (u - SPLIT) / (1 - SPLIT));
}
export function timeToSlider(t) {
    if (t <= 0) return SPLIT * (1 + Math.max(-APPROACH_S, t) / APPROACH_S);
    return SPLIT + (1 - SPLIT) * Math.log1p(Math.min(LONG_END_S, t) / SKETCH.softLogS) / LOGSPAN;
}
export function formatClock(t) {
    const a = Math.abs(t), sign = t < 0 ? '−' : '+';
    if (a < 60) return `T${sign}${a < 10 ? a.toFixed(1) : Math.round(a)} s`;
    if (a < 3600) return `T${sign}${Math.floor(a / 60)} min ${String(Math.floor(a % 60)).padStart(2, '0')} s`;
    if (a < 2 * 86400) return `T${sign}${Math.floor(a / 3600)} h ${String(Math.floor(a % 3600 / 60)).padStart(2, '0')} min`;
    if (a < YEAR_S) return `T${sign}${Math.round(a / 86400)} days`;
    return `T${sign}${(a / YEAR_S).toFixed(1)} years`;
}
/** Which scale the stage should be showing. */
export function chapterAt(t) { return t <= 0 ? 'approach' : t <= WAVE_CHAPTER.fromS ? 'crater' : t <= WAVE_CHAPTER.toS ? 'region' : t <= YEARS_FROM_S ? 'planet' : 'years'; }
/** When the story turns to the years after: the waves are done and the whole planet is under the cloud. */
export const YEARS_FROM_S = 1.5 * 86400;
/**
 * DISPLAY: how fast Play runs along the slider at slider position s, 1 = the usual pace. The slider is logarithmic, so half a day to
 * three months, when little changes, takes a fifth of it, and the ten years in which the planet freezes and thaws a tenth: Play
 * hurries through the one and takes its time over the other.
 */
export const PACE = Object.freeze([[0, 1], [0.575, 1], [0.60, 2.0], [0.69, 2.0], [0.72, 0.8], [0.82, 0.8], [0.845, 0.42], [0.95, 0.42], [0.975, 1], [1, 1]]);
export function playPace(s) { let i = 0; while (i < PACE.length - 2 && s > PACE[i + 1][0]) i++; const [a, u] = PACE[i], [b, v] = PACE[i + 1]; return u + (v - u) * Math.max(0, Math.min(1, (s - a) / (b - a))); }
/** When the story steps back from the crater to the sea round it: the tsunami's wall is up, and it leaves the scene at about half an hour. */
export const WAVE_CHAPTER = Object.freeze({ fromS: 660, toS: 2100 });

export const PHASES = Object.freeze(['approach', 'atmosphere', 'contact', 'excavation', 'collapse', 'aftermath', 'fallout', 'waves', 'freeze', 'darkness', 'light', 'thaw', 'after']);
/** Which part of the event t falls in, with the sentence the stage shows. */
export function phaseAt(tl, t, winter = SOOT, { seasons = false } = {}) {
    const st = impactorState(tl, t);
    if (t <= 0 && !st.inAtmosphere) return { id: 'approach', title: 'Approach',
        text: `A ${tl.diameterKm.toFixed(0)} km body, ${st.altitudeKm.toFixed(0)} km up, closing at ${tl.speedKms.toFixed(0)} km/s from the north-east.` };
    if (t <= 0) return { id: 'atmosphere', title: 'Through the air',
        text: `It crosses the whole atmosphere in ${tl.atmosphereS.toFixed(1)} s. The air cannot slow it. When its front touches the sea its back is still ${tl.diameterKm.toFixed(0)} km up, higher than airliners fly.` };
    if (t <= tl.contactS) return { id: 'contact', title: 'Contact',
        text: `In ${tl.contactS.toFixed(1)} s the body buries itself. It and the rock under it turn to vapour and melt.` };
    if (tl.runs && t < tl.collapseEndS) return runPhase(tl, t);
    if (t < tl.formS) return { id: 'excavation', title: 'The hole opens',
        text: `A bowl ${(2 * craterRadiusKm(tl, t)).toFixed(0)} km across and growing. It will reach ${(2 * tl.transientRadiusKm).toFixed(0)} km wide and ${tl.transientDepthKm.toFixed(0)} km deep in about ${Math.round(tl.formS)} s.` };
    if (t < tl.collapseEndS) return { id: 'collapse', title: 'The hole collapses',
        text: `The bowl is too deep to stand. Its floor rebounds, the walls slump inward, and the centre rises and falls back outward to leave the peak ring.` };
    const wallKm = tl.finalRadiusKm - terraceStartKm(tl), wallDeg = Math.atan2(tl.finalRimKm + tl.finalDepthKm, wallKm) / RAD;
    if (t <= END_S) return { id: 'aftermath', title: 'The crater',
        text: `A basin ${(2 * tl.finalRadiusKm).toFixed(0)} km across and about ${tl.finalDepthKm.toFixed(1)} km deep, with a ring of peaks ${(2 * tl.peakRingRadiusKm).toFixed(0)} km across, inside a ring of slumped terraces. At true scale it is shallower for its width than a dinner plate: the terraced wall climbs ${(tl.finalRimKm + tl.finalDepthKm).toFixed(1)} km over ${wallKm.toFixed(0)} km, a slope of about ${wallDeg.toFixed(0)}° (Relief ×5, under Layers, shows the shape). ${(() => { const sea = seaTimeline(tl), f = sea.filled(t); return Number.isFinite(sea.fullS) ? `The sea is pouring back in over the drowned north-east rim (${Math.round(sea.overShare * 100)} % of the rim is below it, lowest at the breach), ${(sea.peakFlowM3s / 1e9).toFixed(1)} km³ a second; the basin is ${f < 0.01 ? 'just starting to fill' : `${Math.round(f * 100)} % full`} and will be full in about ${Math.round((sea.fullS - sea.inflowS) / 3600)} hours.` : ''; })()}` };
    const fr = frontsAt(t), c = climateTrack(winter), sky = skyAt(t, winter), pct = (x) => (x < 0.001 ? 'less than 0.1' : x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100));
    if (fr.debris.km < DEBRIS_MOST_KM) return { id: 'fallout', title: 'Debris falls around the world',
        text: `Rock thrown out of the crater is coming down ${Math.round(fr.debris.km / 100) * 100} km away, re-entering fast enough to glow. ${(() => { const w = wavefrontsAt(t); return w.P.done ? `Seismic waves have already gone through the whole planet; the surface waves ${w.R.orbit === 1 ? `are ${Math.round(w.R.km / 100) * 100} km out` : 'met at the far side and are coming back'}.` : `The first seismic waves are ${Math.round(w.P.km / 100) * 100} km out.`; })()}` };
    if (!fr.tsunami.done) return { id: 'waves', title: 'The slow waves',
        text: `The air blast has gone ${fr.blast.done ? 'right round the planet' : `${Math.round(fr.blast.km / 100) * 100} km`}; the tsunami is ${Math.round(fr.tsunami.km / 100) * 100} km out and still crossing the oceans. Dust, and soot from the fires, hang over ${Math.min(99, Math.round(100 * underCloud(t)))} % of the planet; under them it is night at noon.` };
    return yearsPhase(t, c, sky, pct, seasons);
}
/** The dark years, in words (after.js). Every temperature is a yearly mean; the frozen share is that month's where the picture is (`seasons`). */
function yearsPhase(t, c, sky, pct, seasons) {
    const deg = (k) => `${Math.abs(k) < 0.95 ? Math.abs(k).toFixed(1) : Math.round(Math.abs(k))} °C`, yr = t / YEAR_S, w = c.winter, ice = Math.round(w.frozenLand(yr, { seasons }) * 20) * 5;
    if (w !== SOOT) return otherYears(t, c, sky, pct, deg, ice);
    if (yr < 0.25) return { id: 'freeze', title: 'The land freezes first',
        text: `No sunlight reaches the ground. Land has almost no heat of its own: it is already ${deg(sky.landK)} colder, and about ${ice} % of it is frozen. The sea has barely noticed: ${deg(sky.seaK)}.` };
    if (t < c.darkEndS) return { id: 'darkness', title: 'Frozen in the dark',
        text: `Too dark for plants to grow, for ${Math.round(c.run.lightYr * 12)} months in the published run. The land is ${deg(sky.landK)} colder and ${ice >= 95 ? 'nearly all of it is' : `about ${ice} % of it is`} frozen. The sea, ${deg(sky.seaK)} colder, stays open away from the poles.` };
    if (t < c.run.clearYr * YEAR_S) return { id: 'light', title: 'The light comes back',
        text: `${t < c.halfLightS ? `Slowly: ${pct(sky.light)} % of normal, enough for something to grow.` : `${pct(sky.light)} % of normal, and the last of the soot is going.`} ${yr < c.run.coldestYr + 0.35 ? 'It is still getting colder, or as cold as it will get.' : 'The land warms with the light. The sea was chilled to a great depth and follows slowly.'} Land ${deg(sky.landK)} colder than before, sea ${deg(sky.seaK)}.` };
    if (t < c.nearlyS) return { id: 'thaw', title: 'The thaw',
        text: `The sky is ${sky.light > 0.97 ? 'clear' : 'clearing'}. The land is still ${deg(sky.landK)} colder than before and the sea ${deg(sky.seaK)}; about ${ice} % of the land is frozen.` };
    return { id: 'after', title: 'Warm again, not the same',
        text: `Within ${deg(Math.max(0.1, -sky.tempK))} of the climate before. Published models take anywhere from ${AF.BACK_RANGE.lo} to more than ${AF.BACK_RANGE.hi} years to come this close. About three in four species are gone. “The crater today” shows what is left of it.` };
}

/** The same for a winter of sulfur, or of dust: never as dark, and not the page's own story, so it says which run this is. */
function otherYears(t, c, sky, pct, deg, ice) {
    const w = c.winter, yr = t / YEAR_S, sulfur = w.key === 'sulfur', T = c.run, light = `${pct(sky.light)} % of the sunlight reaches the ground`;
    if (yr < Math.max(0.25, T.coldestYr - 1.2) && yr < 1) return { id: 'freeze', title: sulfur ? 'If it had been sulfur alone' : 'If it had been dust alone',
        text: `${sulfur ? 'A white haze, not a black one' : 'Dark at first, for weeks rather than years'}: ${light}. The land is ${deg(sky.landK)} colder than before and the sea ${deg(sky.seaK)}. About ${ice} % of the land is frozen.` };
    if (yr < T.coldestYr + 0.6) return { id: 'darkness', title: sulfur ? 'Dim, and getting colder' : 'One cold year',
        text: `${light[0].toUpperCase()}${light.slice(1)}${sulfur ? ', never less than a fifth, so something can always grow where it is warm enough' : ', and more every month'}. The land is ${deg(sky.landK)} colder, the sea ${deg(sky.seaK)}. About ${ice} % of the land is frozen.` };
    if (t < c.nearlyS) return { id: 'thaw', title: 'The way back',
        text: `${light[0].toUpperCase()}${light.slice(1)}. The land is still ${deg(sky.landK)} colder than before and the sea ${deg(sky.seaK)}. ${sulfur ? 'It comes back as slowly as after the soot: the sea was chilled to a great depth.' : 'In this run the dust clumped and fell within months.'}` };
    return { id: 'after', title: 'Warm again', text: `Within ${deg(Math.max(0.1, -sky.tempK))} of the climate before, ${sulfur ? 'about as late as after the soot' : 'years sooner than after the soot'}. ${w.about}` };
}

/** The opening and the collapse, in the runs' own numbers (crater-runs.js). */
function runPhase(tl, t) {
    const R = tl.runs, km = (x) => Math.abs(x).toFixed(0), h = R.holeAt(t), e = R.extremesAt(t), w = R.wallAt(t), top = R.floorTopAt(t);
    const wall = `${w.clipped ? 'at least ' : ''}${km(Math.max(w.downKm, w.upKm))} km high`;
    if (t < R.deepestS) return { id: 'excavation', title: 'The hole opens',
        text: `${km(2 * h.halfKm)} km across and ${km(e.lowKm)} km deep already. In ${Math.max(1, Math.round(R.deepestS - t))} more seconds it will be ${km(R.deepestKm)} km deep, almost through the Earth's crust. The rock around it is standing up into a wall ${wall}.` };
    if (t < tl.formS) return { id: 'excavation', title: 'The hole opens',
        text: `Its floor ${R.deepestKm + e.lowKm < 0.6 ? `is as deep as it will get, ${km(R.deepestKm)} km, and is about to spring back` : `is already springing back, up ${km(R.deepestKm + e.lowKm)} km since it was deepest`}, while the walls are still being thrown outward: ${km(2 * h.halfKm)} km apart and ${wall}.` };
    if (t < R.risesS) return { id: 'collapse', title: 'The hole falls in',
        text: `Nothing can hold a hole this deep open. The walls topple outward, the rim slumps in, and the floor keeps rising: it is ${km(top.z)} km below the old sea floor, from ${km(R.deepestKm)} km.` };
    if (t < R.peakS) return { id: 'collapse', title: 'A mountain rises',
        text: `The floor has overshot. A mountain of deep rock and melt stands ${top.z.toFixed(1)} km above the old sea floor and is still climbing${Math.abs(top.x) > 3 ? `, leaning ${km(top.x)} km ${top.x < 0 ? 'downrange, the way the asteroid was heading' : 'uprange'}` : ''}.` };
    if (t < R.goneS) return { id: 'collapse', title: 'The mountain falls',
        text: `It was ${R.peakKm.toFixed(1)} km high${R.peakKm > REFERENCE.everestKm * 0.9 ? ', about as tall as Everest' : ''}, and too heavy to stand. It is sinking (${Math.max(0, top.z).toFixed(1)} km now) and flowing outward over the rock that slumped in from the rim. Where the two meet is the ring of peaks.` };
    return { id: 'collapse', title: 'The crater settles',
        text: `The mountain is gone ${Math.round(R.goneS / 60 * 10) / 10} minutes after impact. What is left is a flat floor of melt, a ring of peaks around it, and a rim that is still slumping.` };
}

/** The moments worth a mark on the slider, in order. */
export function timelineEvents(tl, winter = SOOT) {
    const c = climateTrack(winter);
    return [
        { t: 0, id: 'contact', label: 'impact' },
        tl.runs ? { t: tl.runs.deepestS, id: 'bowl', label: 'deepest' } : { t: tl.formS, id: 'bowl', label: 'bowl open' },
        { t: tl.collapseEndS, id: 'crater', label: 'crater formed' },
        { t: frontArrivalS('debris', DEBRIS_MOST_KM), id: 'debris', label: 'debris over most of the planet' },
        { t: frontArrivalS('tsunami'), id: 'tsunami', label: 'tsunami across the oceans' },
        { t: frontArrivalS('blast'), id: 'blast', label: 'blast round the planet' },
        { t: c.darkStartS, id: 'dark', label: 'dark everywhere' },
        c.darkEndS ? { t: c.darkEndS, id: 'light', label: 'light returns' } : { t: c.halfLightS, id: 'light', label: 'half the light back' },
        { t: c.coldestS, id: 'coldest', label: 'coldest' },
        { t: c.nearlyS, id: 'warm', label: 'nearly warm again' },
    ].sort((a, b) => a.t - b.t).map((e) => ({ ...e, slider: timeToSlider(e.t) }));
}
