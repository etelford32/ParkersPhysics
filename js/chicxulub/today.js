/**
 * chicxulub/today.js — THE CRATER TODAY: what is left of it, 66 million years
 * on, and how one can know. PURE — no DOM, no three.js.
 *
 * Positions are kilometres east and north of the crater's centre (observations.js
 * CRATER.centre); heights are metres above today's sea level.
 *
 *   MEASURED  the ground and the sea floor, the grooves in the ground, gravity (data/chicxulub/today.*, baked by
 *     scripts/build-chicxulub-today.py); the drill hole: which rock lies at which depth, the photographs, the densities and the ages
 *     (IODP-ICDP Expedition 364 Proceedings, read); how deep the crater's rock lies in other wells (`WELLS`).
 *   TESTED    the ring in the ground (`ringScore`, `findRing`): the circle that the grooves fit best, tried all over the peninsula with
 *     nothing about the crater put in. The baker runs it over the whole region twelve ways; the gate runs it again here.
 *   DRAWN     the buried crater between the wells (`buriedM`), after the published section (Morgan et al. 2022, Fig. 2, read); its hills;
 *     how fast the hole filled where no layer is dated (`coverM`); that every place filled in step with the drill site.
 *
 * The buried crater here is the one the WELLS find. The one the page's own reconstruction leaves is deeper: by 0.8 km in the middle even
 * with no sea over it, by 1.8 with the kilometre of sea the page assumes (`freshM`, `compareFloor`). A miss of ours, shown and not repaired.
 */
import * as SM from './scene-model.js';
import { AGE, CRATER } from './observations.js';

const RAD = Math.PI / 180, R_KM = 6371.0088, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), ramp = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
/** Straight lines between [x, y] pairs, held at the ends. */
export const between = (knots, x) => { let k = 1; while (k < knots.length - 1 && x > knots[k][0]) k++; const [a, b] = [knots[k - 1], knots[k]]; return a[1] + (b[1] - a[1]) * clamp((x - a[0]) / (b[0] - a[0]), 0, 1); };

// ── where things are ────────────────────────────────────────────────────────
export const CENTRE = Object.freeze({ latDeg: CRATER.centre.latDeg, lonDeg: CRATER.centre.lonDeg });
export const HALF_KM = 150;
/** Latitude and longitude of a point (km east, km north): azimuthal equidistant about the centre, as the baker has it. */
export function toLatLon(E, N) {
    const d = Math.hypot(E, N) / R_KM, az = Math.atan2(E, N), p = CENTRE.latDeg * RAD, la = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(az));
    return { latDeg: la / RAD, lonDeg: CENTRE.lonDeg + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(la)) / RAD };
}
/** … and back. */
export function fromLatLon(latDeg, lonDeg) {
    const p = CENTRE.latDeg * RAD, q = latDeg * RAD, l = (lonDeg - CENTRE.lonDeg) * RAD, d = 2 * Math.asin(Math.sqrt(Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(l / 2) ** 2)) * R_KM;
    const az = Math.atan2(Math.sin(l) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l)); return { E: d * Math.sin(az), N: d * Math.cos(az) };
}
const site = (o) => Object.freeze({ ...o, ...fromLatLon(o.latDeg, o.lonDeg) });
/** Names on the map. Positions from memory, to about a kilometre. */
export const TOWNS = Object.freeze([
    site({ key: 'merida', name: 'Mérida', note: 'a city of a million people, inside the ring', latDeg: 20.97, lonDeg: -89.62 }),
    site({ key: 'pueblo', name: 'Chicxulub', note: 'the village it is named after', latDeg: 21.294, lonDeg: -89.608 }),
    site({ key: 'progreso', name: 'Progreso', note: '', latDeg: 21.283, lonDeg: -89.664 }),
]);
export const DRILL = site({ key: 'drill', name: 'Drill site M0077', latDeg: CRATER.drillSite.latDeg, lonDeg: CRATER.drillSite.lonDeg, seaM: 19.8, bottomM: CRATER.drillSite.coreBottomMbsf });

// ── the baked map ───────────────────────────────────────────────────────────
/** `bytes`: today.bin unpacked; `head`: today.json. Throws on a size that does not fit, so a damaged file is never drawn. */
export function decodeToday(bytes, head) {
    const n = head.n, m = head.gravity.n, want = n * n * 3 + m * m * 2; if (bytes.length !== want) throw new Error(`today.bin holds ${bytes.length} bytes, not ${want}`);
    const height = new Float32Array(n * n), groove = new Float32Array(n * n), gravity = new Float32Array(m * m), row = new Int32Array(n);
    for (let i = 0, k = 0; i < n; i++) for (let j = 0; j < n; j++, k++) { row[j] = (row[j] + ((bytes[k] | (bytes[n * n + k] << 8)) << 16 >> 16)) << 16 >> 16; height[k] = row[j] * head.heightUnitM; }
    for (let k = 0; k < n * n; k++) { const v = bytes[2 * n * n + k]; groove[k] = v === 255 ? NaN : v * head.grooveUnitM; }
    for (let k = 0; k < m * m; k++) gravity[k] = ((bytes[3 * n * n + k] | (bytes[3 * n * n + m * m + k] << 8)) << 16 >> 16) * head.gravity.unitMgal;
    const read = (F, N_, step) => (E, N) => {
        const x = clamp((E + head.halfKm) / step, 0, N_ - 1), y = clamp((head.halfKm - N) / step, 0, N_ - 1), i = Math.min(N_ - 2, Math.floor(y)), j = Math.min(N_ - 2, Math.floor(x)), u = x - j, v = y - i, k = i * N_ + j;
        return (F[k] * (1 - u) + F[k + 1] * u) * (1 - v) + (F[k + N_] * (1 - u) + F[k + N_ + 1] * u) * v;
    };
    return { n, stepKm: head.stepKm, halfKm: head.halfKm, height, groove, gravity, gravityN: m, gravityStepKm: head.gravity.stepKm, heightM: read(height, n, head.stepKm), grooveM: read(groove, n, head.stepKm), gravityMgal: read(gravity, m, head.gravity.stepKm) };
}

// ── the ring in the ground ──────────────────────────────────────────────────
/** Published rings to set beside it. The first three were read in Morgan et al. 2022 (average radii in the marine seismic lines). */
export const RINGS = Object.freeze([
    { key: 'peak', name: 'ring of peaks', radiusKm: 40, how: 'seismic lines at sea', verified: true, source: 'Morgan et al. 2022' },
    { key: 'terrace', name: 'top of the slumped rim', radiusKm: 75, how: 'seismic lines at sea', verified: true, source: 'Morgan et al. 2022' },
    { key: 'cenotes', name: 'ring of sinkholes (cenotes)', radiusKm: 82.5, pm: 2.5, how: 'more than 200 sinkholes on land', verified: true, source: 'Pope, Ocampo & Duller 1993' },
    { key: 'scarp', name: 'outer step in the rock', radiusKm: 95, how: 'seismic lines at sea', verified: true, source: 'Morgan et al. 2022' },
]);
/** Where that paper centres the ring of sinkholes: on the coast 17 km east of Progreso. Found from satellite pictures of the sinkholes, not from heights: a check on `ringAnswer`, never put into it. */
export const CENOTE_CENTRE = Object.freeze((() => { const p = TOWNS.find((t) => t.key === 'progreso'); return { E: p.E + 17, N: p.N }; })());
/** A running-window blur of a masked field (three box passes ≈ a Gaussian of `sKm`). */
function blur(F, ok, n, sPx) {
    const r = Math.max(1, Math.round((Math.sqrt(4 * sPx * sPx + 1) - 1) / 2)); let A = new Float64Array(n * n), W = new Float64Array(n * n); for (let k = 0; k < n * n; k++) { W[k] = ok[k]; A[k] = ok[k] ? F[k] : 0; }
    const pass = (S, dk, dl) => { const O = new Float64Array(n * n); for (let l = 0; l < n; l++) { let sum = 0; for (let i = -r; i < n; i++) { if (i + r < n) sum += S[l * dl + (i + r) * dk]; if (i - r - 1 >= 0) sum -= S[l * dl + (i - r - 1) * dk]; if (i >= 0) O[l * dl + i * dk] = sum / (2 * r + 1); } } return O; };
    for (let q = 0; q < 3; q++) { A = pass(pass(A, 1, n), n, 1); W = pass(pass(W, 1, n), n, 1); } for (let k = 0; k < n * n; k++) A[k] = W[k] > 1e-3 ? A[k] / W[k] : 0; return A;
}
/** How much deeper than usual the grooves are, in local standard deviations (what the baker's `unusual` does, on the square this page has). */
export function unusualGrooves(map, { windowKm = 12, clipM = 12, blurKm = 0.6 } = {}) {
    const n = map.n, ok = new Uint8Array(n * n), F = new Float64Array(n * n), F2 = new Float64Array(n * n); for (let k = 0; k < n * n; k++) if (map.groove[k] === map.groove[k]) { ok[k] = 1; F[k] = Math.min(map.groove[k], clipM); F2[k] = F[k] * F[k]; }
    const s = windowKm / map.stepKm, m = blur(F, ok, n, s), q = blur(F2, ok, n, s), U = new Float64Array(n * n); for (let k = 0; k < n * n; k++) if (ok[k]) U[k] = (F[k] - m[k]) / Math.sqrt(Math.max(q[k] - m[k] * m[k], 0.05));
    const V = blur(U, ok, n, blurKm / map.stepKm); for (let k = 0; k < n * n; k++) if (!ok[k]) V[k] = NaN; return { U: V, n, stepKm: map.stepKm, halfKm: map.halfKm };
}
/** One circle: the mean of `U` along the part of it that lies on land, times √(how many separate 2.2 km stretches that is). Under `minArcKm` of land it does not count. */
export function ringScore(U, E, N, R, { minArcKm = 120 } = {}) {
    let s = 0, m = 0; for (let a = 0; a < 360; a++) { const x = Math.round((E + R * Math.sin(a * RAD) + U.halfKm) / U.stepKm), y = Math.round((U.halfKm - N - R * Math.cos(a * RAD)) / U.stepKm); if (x < 0 || y < 0 || x >= U.n || y >= U.n) continue; const v = U.U[y * U.n + x]; if (v === v) { s += v; m++; } }
    const arc = m * RAD * R; return arc < minArcKm ? { score: -Infinity, arcKm: arc } : { score: s / m * Math.sqrt(arc / 2.2), arcKm: arc };
}
/** The best circle among centres on a grid of `stepKm` within ±`spanKm`, and radii `radii`. */
export function findRing(U, { spanKm = 120, stepKm = 10, radii = [40, 130, 3], about = [0, 0], minArcKm = 120 } = {}) {
    let best = { score: -Infinity }, tried = 0;
    for (let N = about[1] - spanKm; N <= about[1] + spanKm + 1e-9; N += stepKm) for (let E = about[0] - spanKm; E <= about[0] + spanKm + 1e-9; E += stepKm) for (let R = radii[0]; R <= radii[1] + 1e-9; R += radii[2]) { tried++; const q = ringScore(U, E, N, R, { minArcKm }); if (q.score > best.score) best = { ...q, E, N, radiusKm: R }; }
    return { ...best, tried, fromCentreKm: Math.hypot(best.E, best.N) };
}
/** The baker's twelve answers as one: the usual setting's circle and the spread of all of them. */
export function ringAnswer(head) {
    const S = head.ring.settings, col = (k) => S.map((s) => s[k]), span = (k) => [Math.min(...col(k)), Math.max(...col(k))];
    return { E: S[0].eastKm, N: S[0].northKm, radiusKm: S[0].radiusKm, fromCentreKm: S[0].fromCentreKm, radiusSpan: span('radiusKm'), offSpan: span('fromCentreKm'), score: S[0].score, elsewhere: S[0].bestElsewhere, margins: S.map((s) => s.score - s.bestElsewhere), tried: head.ring.centres * head.ring.radii, ways: S.length,
        // how often a centre picked blindly in the searched region would fall as near
        luck: Math.PI * Math.max(...col('fromCentreKm')) ** 2 / ((head.ring.region[1] - head.ring.region[0]) * (head.ring.region[3] - head.ring.region[2])) };
}
/** The groove along that circle: how long it can be followed and how deep it is (m, middle half of its points), where it is at least `overM` deep over a stretch. */
export function grooveAlong(map, ring, { reachKm = 3, overM = 1.5 } = {}) {
    const d = []; for (let a = 0; a < 360; a += 0.5) { let m = NaN; for (let r = -reachKm; r <= reachKm; r += 0.5) { const R = ring.radiusKm + r, E = ring.E + R * Math.sin(a * RAD), N = ring.N + R * Math.cos(a * RAD); if (Math.max(Math.abs(E), Math.abs(N)) > map.halfKm) continue; const g = map.grooveM(E, N); if (g === g && !(g <= m)) m = g; } d.push(m); }
    // the longest unbroken stretch, letting go only after 3° without it
    let best = [0, 0], from = -1, last = -1; d.forEach((g, k) => { if (g >= overM) { if (from < 0 || k - last > 6) from = k; last = k; if (last - from > best[1] - best[0]) best = [from, last]; } });
    const on = d.slice(best[0], best[1] + 1).filter((g) => g === g).sort((a, b) => a - b), q = (p) => on[Math.floor(p * (on.length - 1))];
    return { fromDeg: best[0] / 2, toDeg: best[1] / 2, lengthKm: (best[1] - best[0]) / 2 * RAD * ring.radiusKm, depthM: on.length ? [q(0.25), q(0.5), q(0.75)] : [0, 0, 0] };
}

// ── under the ground ────────────────────────────────────────────────────────
/** The crater's own middle as the seismic survey has it, 5 km from the catalogue's (the drill site then lies 45 km out, as published). */
export const BURIED_CENTRE = Object.freeze({ ...fromLatLon(21.30, -89.54) });
/** How deep the crater's rock lies in the wells (m below the ground or the sea floor), and how far they are from the middle (km). `verified`: the depth, read where `source` says ('search': seen quoted only).
 *  The oil company's three are at the coordinates that paper prints, measured from `BURIED_CENTRE`; the others at the distances published. Older readings of the oil wells' logs put the rock 40 to 170 m higher. */
const URRUTIA25 = 'Urrutia-Fucugauchi et al. 2025', URRUTIA11 = 'Urrutia-Fucugauchi et al. 2011', fromMiddle = (la, lo) => { const p = fromLatLon(la, lo); return Math.round(Math.hypot(p.E - BURIED_CENTRE.E, p.N - BURIED_CENTRE.N)); };
export const WELLS = Object.freeze([
    { key: 'C1', name: 'Chicxulub-1', rKm: fromMiddle(21.125, -89.5283), depthM: 1080, verified: true, source: URRUTIA25 }, { key: 'S1', name: 'Sacapuc-1', rKm: fromMiddle(21.1428, -89.3397), depthM: 1000, verified: true, source: URRUTIA25 },
    { key: 'M0077', name: 'M0077, 2016', rKm: 45, depthM: 617.33, verified: true, source: 'Gulick et al. 2017' }, { key: 'Y6', name: 'Yucatán-6', rKm: fromMiddle(20.8572, -89.7542), depthM: 1060, verified: true, source: URRUTIA25 },
    { key: 'Yax1', name: 'Yaxcopoil-1', rKm: 62, depthM: 794, verified: true, source: URRUTIA11 }, { key: 'U5', name: 'UNAM-5', rKm: 110, depthM: 332, verified: true, source: URRUTIA11 },
    { key: 'U7', name: 'UNAM-7', rKm: 127, depthM: 222.2, verified: 'search', source: 'in search results' }, { key: 'U6', name: 'UNAM-6', rKm: 152, depthM: 282.8, verified: 'search', source: 'in search results' },
]);
/** Top of the crater's rock by distance (km → m, sea level 0): through the wells; the ring's crest, the trough and the rim after the seismic lines (read off Fig. 2 of Morgan et al. 2022, to about 100 m). */
export const BURIED_KNOTS = Object.freeze([[0, -1040], [12, -1070], [20, -1080], [27, -1000], [33, -950], [37, -740], [41, -560], [45.1, -637], [48, -900], [50.5, -1060], [54, -1070], [57, -1040], [62, -794], [68, -700], [75, -610], [79, -470], [86, -420], [95, -350], [110, -325], [127, -215], [152, -270], [230, -270]]);
const wob = (az, seed) => 0.5 * Math.sin(3 * az + seed) + 0.3 * Math.sin(7 * az + 2.1 * seed) + 0.2 * Math.sin(13 * az + 3.7 * seed);
const smoothKnots = (r) => { let s = 0, w = 0; for (let k = -2; k <= 2; k++) { const g = Math.exp(-k * k / 2.5); s += g * between(BURIED_KNOTS, Math.abs(r + k * 0.8)); w += g; } return s / w; };
const AT_DRILL = Math.hypot(DRILL.E - BURIED_CENTRE.E, DRILL.N - BURIED_CENTRE.N);
/** Height of the crater's rock (m, negative) at a point. The hills round the ring and the wander of the rim are drawn; at the drill site it is the measured depth. */
export function buriedM(E, N) {
    const x = E - BURIED_CENTRE.E, y = N - BURIED_CENTRE.N, r = Math.hypot(x, y), az = Math.atan2(x, y), near = Math.exp(-((E - DRILL.E) ** 2 + (N - DRILL.N) ** 2) / 90), free = 1 - near;
    const rr = r + free * ramp(12, 34, r) * (2.2 * wob(az, 1.3) + ramp(60, 80, r) * 3 * wob(az, 4.2)), ring = Math.exp(-(((rr - 41) / 5) ** 2));
    const z = smoothKnots(rr) + free * (ring * 150 * wob(2 * az, 2.7) + 28 * Math.sin(x / 5.3 + 1.7 * Math.sin(y / 7.1)) * Math.sin(y / 6.1 + 1.3 * Math.sin(x / 8.3)));
    return near * -(CRATER.drillSite.suevite[0] + DRILL.seaM) + free * z;
}
/** … and never above the ground: past the edge of the shelf, in the far north-west, the sea floor lies below it. */
export const underM = (map, E, N) => Math.min(buriedM(E, N), map.heightM(E, N) - 60);
export const RING_RADIUS_KM = 41, RIM_RADIUS_KM = 75;
/** Which rock is at the crater's surface (0–1 each): granite of the ring, melt-bearing rock of the basin, old sea-floor rock outside. For colours only. */
export function buriedRock(E, N) { const r = Math.hypot(E - BURIED_CENTRE.E, N - BURIED_CENTRE.N), ring = Math.exp(-(((r - RING_RADIUS_KM) / 6.5) ** 2)); return { ring, basin: (1 - ring) * (1 - ramp(58, 78, r)), old: (1 - ring) * ramp(58, 78, r) }; }

/** The crater this page's own reconstruction leaves (m, sea level then = 0): its mean over all directions, under the sea depth the page assumes. */
export function freshM(tl, rKm) { let s = 0; for (let k = 0; k < 16; k++) s += SM.craterHeightKm(tl, rKm, SM.LONG_END_S, k * Math.PI / 8); return (s / 16 - SM.SEA_LEVEL_KM) * 1000; }
/** Sea-floor fossils laid down within about 30,000 years of the impact put the water over the ring at this depth. */
export const EARLY_SEA_M = Object.freeze({ lo: 600, hi: 700, verified: true, source: 'Lowery et al. 2018, Nature 558', readIn: 'lowery2018' });
/** Held out: how deep our crater's floor and ring stand against what the wells and the fossils say. */
export function compareFloor(tl) {
    const inner = WELLS.filter((w) => w.key === 'C1' || w.key === 'S1'), well = inner.reduce((s, w) => s + w.depthM, 0) / inner.length;
    return { ringOursM: -freshM(tl, AT_DRILL), ringThenM: [EARLY_SEA_M.lo, EARLY_SEA_M.hi], ringNowM: CRATER.drillSite.suevite[0] + DRILL.seaM, floorOursM: -freshM(tl, 24), floorWellsM: well, rimOursM: freshM(tl, 76) + SM.SEA_LEVEL_KM * 1000, assumedSeaM: SM.SEA_LEVEL_KM * 1000 };
}

// ── how the hole filled ─────────────────────────────────────────────────────
/** Dated levels in the hole: [million years ago, metres of cover by then]. From the report's 17 fossil dates, leaving out those it says are cut off by gaps; the first 505 m were drilled without taking samples. */
export const COVER = Object.freeze([[AGE.ma.value, 0], [66.0, 0.99], [65.72, 1.07], [65.25, 2.25], [64.81, 4.70], [63.9, 5.03], [63, 6.72], [62.6, 8.49], [59.94, 9.69], [54.95, 10.28], [52.54, 10.84], [50.5, 47.19], [50.2, 53.30], [49.11, 91.19], [48.31, 111.0], [0, 617.33]].map(([a, m]) => Object.freeze([a, m])));
const COVER_UP = COVER.slice().reverse();
export const LAST_DATED_MA = 48.31, SLOW_END_MA = 52.54;
/** Metres of limestone and mud over the crater at the drill site, `ma` million years ago. */
export const coverM = (ma) => between(COVER_UP, clamp(ma, 0, AGE.ma.value));
export const fillShare = (ma) => coverM(ma) / COVER[COVER.length - 1][1];
/** Height of the sea floor or the land at a point then (m): every place is taken to have filled in step with the drill site, up to today's ground. */
export const topM = (map, E, N, ma) => { const b = underM(map, E, N), g = map.heightM(E, N); return b + (g - b) * fillShare(ma); };
/** When the first land of this square, and when its shore at the coast road north of Mérida, stood above the sea in that picture (Ma). */
export function landTimes(map) {
    const when = (E, N) => { const b = underM(map, E, N), g = map.heightM(E, N); if (!(g > 0)) return null; const share = -b / (g - b); let lo = 0, hi = AGE.ma.value; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (fillShare(m) > share) lo = m; else hi = m; } return lo; };
    let first = 0; for (let N = -145; N <= 0; N += 5) for (let E = -145; E <= 145; E += 5) { const t = when(E, N); if (t > first) first = t; }
    const m = TOWNS[0]; return { firstMa: first, meridaMa: when(m.E, m.N) };
}

// ── the clock: 66 million years on one slider ───────────────────────────────
export const SPAN_KNOTS = Object.freeze([[0, AGE.ma.value], [0.24, SLOW_END_MA], [0.46, LAST_DATED_MA], [1, 0]]);
export const LAPSE_S = 26;
export const sliderToMa = (s) => between(SPAN_KNOTS, clamp(s, 0, 1));
export const maToSlider = (ma) => between(SPAN_KNOTS.map(([a, b]) => [b, a]).reverse(), clamp(ma, 0, AGE.ma.value));
const n1 = (x) => (x >= 9.95 ? x.toFixed(0) : x.toFixed(1));
export const maWords = (ma) => (ma < 0.05 ? 'Today' : `${n1(ma)} million years ago`);

/** The story of the filling: [{ id, ma, label, title, text, basis? }], oldest first. */
export function lapseEvents(map) {
    const L = landTimes(map), top = CRATER.drillSite.suevite[0];
    return [
        { id: 'open', ma: AGE.ma.value, label: 'crater', title: 'A hole in the sea floor', text: `Thirty years on, and long after. The sea is ${EARLY_SEA_M.lo} to ${EARLY_SEA_M.hi} m deep over the ring of peaks: the shells of sea-floor animals in the first mud say so. This is the crater as wells and seismic lines find it. The one this page works out in the other views is deeper, by more than half a kilometre.` },
        { id: 'mud', ma: 65.6, label: '', title: 'The mud settles', text: 'Three quarters of a metre of fine mud, stirred up by the impact, comes down first. There are burrows in it: something was living on this sea floor again within years.' },
        { id: 'slow', ma: 62, label: 'almost nothing falls', title: 'Thirteen million years, eleven metres', text: 'Hardly anything is laid down here, or it is washed away again. The crater stays an open basin under the sea.' },
        { id: 'fast', ma: SLOW_END_MA, label: 'it fills', title: 'Then a hundred metres in four million', text: 'Shells and lime mud pile up more than ten times as fast. The dates come from fossils in the core.' },
        { id: 'steady', ma: LAST_DATED_MA, label: 'no dates from here', title: 'Limestone, on and on', text: `The drill went through the last ${CRATER.drillSite.coreTopMbsf.toFixed(0)} m without bringing up samples, so from here the filling is drawn at one steady pace, and in step everywhere.` },
        { id: 'land', ma: L.firstMa, label: 'land', title: 'The south comes out of the sea', text: 'First the hills in the south, then the plain, then the coast. That order fits a slope that dips to the north. The dates in this picture are not measured.' },
        { id: 'now', ma: 0, label: 'today', title: 'Today: can you see a crater?', text: `Sixty-six million years later there are ${top.toFixed(0)} m of limestone over the ring of peaks and about a kilometre over the middle. Forest, villages and a city of a million people lie on its southern half; the Gulf covers the rest. Nothing shows. Now look at the ground alone, at gravity, or underneath.` },
    ];
}
export const lapseAt = (events, ma) => { let e = events[0]; for (const x of events) if (ma <= x.ma + 1e-9) e = x; return e; };

/** What each way of looking shows. */
export function lookWords(look, { ring, along } = {}) {
    if (look === 'ground') return { title: 'A groove you could walk across without noticing', text: `This is the ground alone, measured by radar from the Space Shuttle, and coloured by how deep its hollows are. One groove, ${along.depthM[0].toFixed(0)} to ${along.depthM[2].toFixed(0)} m deep, bends round the south-east for ${(Math.round(along.lengthKm / 10) * 10).toFixed(0)} km. The dashed circle is the one that fits the ground best out of ${Math.round(ring.tried / 1000)},000 tried all over the peninsula, with nothing said about a crater. Its centre is ${ring.fromCentreKm.toFixed(0)} km from the crater's.` };
    if (look === 'gravity') return { title: 'Where the ground pulls less', text: 'Broken, melted rock is lighter than whole rock, so it pulls a little less. The low is a ring with a bump in the middle, where heavier rock from deep in the crust was brought up. Maps like this, and magnetic ones, are how oil geologists found the crater in the 1970s. The proof, shocked rock from old wells, came in 1990.' };
    if (look === 'under') return { title: 'The limestone turned to glass', text: 'The crater is still down there: a basin 150 km across, a ring of granite hills inside it, and a floor a kilometre down. Heights are drawn 12 times too tall, or you would see a flat plate. Between the wells its shape is drawn after published seismic sections.' };
    return null;
}

// ── down the hole ───────────────────────────────────────────────────────────
const U_ = CRATER.drillSite;
/** The rock in the hole, top to bottom (m below the sea floor). Boundaries read in the expedition's report. */
export const UNITS = Object.freeze([
    { key: 'sea', topM: -DRILL.seaM, bottomM: 0, name: 'The Gulf of Mexico', colour: '#2b6f95' },
    { key: 'cover', topM: 0, bottomM: U_.coreTopMbsf, name: 'Limestone, drilled through without samples', colour: '#c9bd9b' },
    { key: 'eocene', topM: U_.coreTopMbsf, bottomM: 607.27, name: 'Limestone and marl', colour: '#ad8a55' },
    { key: 'paleocene', topM: 607.27, bottomM: 616.58, name: 'The first nine million years', colour: '#d8cfae' },
    { key: 'mud', topM: 616.58, bottomM: U_.suevite[0], name: 'The mud that settled', colour: '#5d4a3e' },
    { key: 'suevite', topM: U_.suevite[0], bottomM: 721.61, name: 'Broken and melted rock', colour: '#5d776f' },
    { key: 'melt', topM: 721.61, bottomM: U_.granitoid[0], name: 'Rock that was liquid', colour: '#2a2433' },
    { key: 'granite', topM: U_.granitoid[0], bottomM: U_.granitoid[1], name: 'Granite from deep in the crust', colour: '#c98270' },
].map(Object.freeze));
export const unitAt = (m) => UNITS.find((u) => m < u.bottomM) ?? UNITS[UNITS.length - 1];
/** The slider of the descent gives the thin, telling layers room: [slider, metres below the sea floor]. */
export const DEPTH_KNOTS = Object.freeze([[0, -DRILL.seaM], [0.05, 0], [0.16, U_.coreTopMbsf], [0.30, 607.27], [0.38, 616.58], [0.48, U_.suevite[0]], [0.52, 618.6], [0.68, 721.61], [0.78, U_.granitoid[0]], [0.82, 753], [1, U_.granitoid[1]]]);
export const sliderToDepth = (s) => between(DEPTH_KNOTS, clamp(s, 0, 1));
export const depthToSlider = (m) => between(DEPTH_KNOTS.map(([a, b]) => [b, a]), m);
export const DESCENT_S = 48;
/** How old the layer at a depth is, in million years; null where nothing dates it. */
export const ageAtDepth = (m) => (m < U_.coreTopMbsf || m > U_.suevite[0] ? null : between(COVER.map(([a, c]) => [U_.suevite[0] - c, a]).reverse(), m));
/** Middle value of the densities measured within `withinM` of a depth (g/cm³), or null. */
export function densityNear(head, m, withinM = 8) { const v = head.density.filter(([z]) => Math.abs(z - m) <= withinM).map(([, d]) => d).sort((a, b) => a - b); return v.length ? { gCm3: v[Math.floor(v.length / 2)], n: v.length } : null; }
/** How far down each photograph the thing to look at is (0–1), where it is not the middle. */
export const PHOTO_FOCUS = Object.freeze({ 'contact-617': 0.46, 'contact-722': 0.46, 'contact-747': 0.80 });
/** The photograph to show at a depth: the last one passed, if it is of the rock the bit is in or of its boundary. */
export function photoAt(head, m) { const u = unitAt(m); let p = null; for (const q of head.photos) if (q.topM <= m + 0.6) p = q; const next = head.photos.find((q) => q.bottomM >= u.topM && q.topM <= u.bottomM); if (p && p.bottomM >= u.topM - 0.2) return p; return m >= U_.coreTopMbsf ? next ?? p : null; }
export const PHOTO_WORDS = Object.freeze({
    'lime-549': 'Limestone, about 50 million years old. Quiet sea floor, layer on layer.', 'lime-584': 'Limestone with burrows filled in: animals lived in this mud.', 'lime-607': 'Close to a gap. Within about a metre of rock here, some seven million years go by, and most of them left nothing.',
    'contact-617': 'The end of the impact. Below the lowest dark layers: the last sand it left. Above: the fine mud that settled as the water grew still.',
    'suevite-618': 'Pieces of melt glass and shattered rock, sorted by water: the sea was already pouring back.', 'suevite-699': 'Deeper, the pieces are bigger. The largest are wider than the core.',
    'contact-722': 'Where the broken rock meets the melt. The green is melt that has turned to clay.', 'melt-725': 'Melt rock. It was liquid when it came to rest here.', 'melt-744': 'Black melt rock with a few bits of rock that did not melt.',
    'contact-747': 'Black melt lying on granite. The granite came from many kilometres down.', 'granite-753': 'Granite of the ring of peaks. It looks whole, but it is cracked all through and lighter than granite should be.', 'granite-1312': 'Red granite near the bottom of the hole.',
});
export function drillEvents() {
    return [
        { id: 'sea', m: -DRILL.seaM, label: 'sea', title: 'Spring 2016, 25 km off the coast', text: `A lift boat stands on three legs in ${DRILL.seaM.toFixed(0)} m of water, over the buried ring of peaks.` },
        { id: 'cover', m: 0, label: 'sea floor', title: 'Half a kilometre of limestone', text: `The drill goes straight down through the first ${U_.coreTopMbsf.toFixed(0)} m. No samples: everything here came long after.` },
        { id: 'core', m: U_.coreTopMbsf, label: 'first core', title: 'The first core', text: 'From here on every metre comes up as a column of rock 8 cm wide. This one is 48 million years old.' },
        { id: 'gap', m: 607.27, label: 'gap', title: 'Ten metres for thirteen million years', text: 'Almost nothing settled here for that long, or it was washed away again. Several gaps lie one on top of the other.' },
        { id: 'mud', m: 616.58, label: 'mud', title: 'The last 75 centimetres', text: 'Mud that hung in the water after the impact and settled within years, or a few thousand at most. Its top has burrows. Its bottom has none.' },
        { id: 'day', m: U_.suevite[0], label: 'the day itself', title: 'The day itself', text: `From here down, ${CRATER.firstDayM.value} m of rock were laid down in about one day: melt and rubble, then what the sea carried back in. The lowest 40 m took minutes.` },
        { id: 'melt', m: 721.61, label: 'melt', title: 'Rock that was liquid', text: 'Twenty-five metres of melt, black and green. It was still flowing as it set: you can see the bands.' },
        { id: 'granite', m: U_.granitoid[0], label: 'granite', title: 'Granite that came up in minutes', text: 'In the published simulation this rock started 5 to 14 km down. It rose, fell outward and came to rest as a ring of hills within minutes.' },
        { id: 'bottom', m: U_.granitoid[1], label: 'bottom', title: `The bottom: ${U_.granitoid[1].toFixed(0)} m`, text: 'The hole ends here, still in the ring. The granite is cracked through and lighter than granite should be.' },
    ];
}
export const drillAt = (events, m) => { let e = events[0]; for (const x of events) if (m >= x.m - 1e-9) e = x; return e; };

// ── the picture ─────────────────────────────────────────────────────────────
/** Choices of the picture, not of the rock. */
export const DISPLAY = Object.freeze({ tall: 12, bottomM: -3200, grooveFullM: 6, gravity: [-10, 10, 40], glass: 0.86, verified: false });
