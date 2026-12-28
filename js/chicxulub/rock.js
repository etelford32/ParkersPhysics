/**
 * chicxulub/rock.js — what the crater is made of: the rock in its walls, the landslide, the crust on the melt (PURE).
 * ═══════════════════════════════════════════════════════════════════════════
 * No DOM, no three.js. Node-gated by tests/chicxulub-rock.mjs. The renderer is stage-rock.js.
 *
 * READ OFF THE PUBLISHED RUN (rock-data.js, from the 60° movie of Collins et al. 2020, CC BY 4.0)
 *   1. WHICH ROCK LIES AT THE GROUND, second by second: sea-floor rock, crust, the rock that ends as the peak ring, and
 *      the LINING — melted rock with what is left of the asteroid on top of it. The outside of the standing wall is the old
 *      sea floor, bent upright; behind it is crust; the skin facing the hole is melt on the side the asteroid was heading
 *      for and smeared sea-floor rock on the side it came from.
 *   2. HOW THE WALL SLID IN: the inner edge of the sea-floor rock, still one piece with the layer it was torn from, moves out
 *      while the hole opens and then slides back into it. Its path and speed are `wallSlide`.
 * IDENTITIES / PHYSICS
 *   3. THE CRUST ON THE MELT. A melt surface radiating into the dark is a half-space losing heat by conduction: it grows a
 *      skin whose temperature balances ε σ T⁴ against k (T_melt − T) / √(π κ · age) (`skinK`, solved; the same constants as
 *      sea-air.js). `skinAge` is how long it has been left alone: d(age)/dt = 1 − age · v / L, with v the floor's own speed
 *      in the runs — while the floor heaves the skin never gets older than L / v.
 * OURS, `verified: false`
 *   • MELT: L, how far the floor moves before its skin is torn; how long a tear stays open; how fast the superheat goes.
 *   • BLOCKS: how many pieces, how big, how they tumble. A block riding the slide goes where the run's own rock goes
 *     (`carried`): it is their size and shape that nobody knows. The pieces in the air fly scene-model.js's ballistic arcs.
 *   • THE ASTEROID'S SURFACE (`asteroidMap`): craters and hollows on scene-model.js's invented lump. Nobody has seen it.
 *
 * Mapping the run to our crater is crater-runs.js's: hole matched to hole across, one slice carried round the circle
 * with the weight (1 + cos ψ)/2 between the downrange and the uprange side.
 */
import { ROCK_RUN as D } from './rock-data.js';
import * as CR from './crater-runs.js';
import * as SM from './scene-model.js';
import { QUENCH, KAPPA, steamHistory } from './sea-air.js';
import { GLOW } from './glow.js';

const RUN = CR.RUNS.find((r) => r.angleDeg === D.angleDeg), HOLES = D.timesS.map((t) => RUN.holes[RUN.timesS.indexOf(t)]), NF = D.timesS.length, STRIPS = decode();
function decode() {
    const bin = typeof atob === 'function' ? atob(D.rle) : Buffer.from(D.rle, 'base64').toString('binary'), all = new Uint8Array(3 * D.nx * D.timesS.length); let o = 0;
    for (let i = 0; i < bin.length; i += 2) { all.fill(bin.charCodeAt(i), o, o + bin.charCodeAt(i + 1)); o += bin.charCodeAt(i + 1); }
    if (o !== all.length) throw new Error('rock-data: wrong size');
    return D.timesS.map((_, f) => all.subarray(f * 3 * D.nx, (f + 1) * 3 * D.nx));
}
export const CREDIT = Object.freeze({ doi: D.doi, licence: D.licence, angleDeg: D.angleDeg, reachKm: D.reachKm });
const smooth = (u) => { const x = Math.max(0, Math.min(1, u)); return x * x * (3 - 2 * x); };
function bracket(t) { if (t <= D.timesS[0]) return [0, 0, 0]; if (t >= D.timesS[NF - 1]) return [NF - 1, NF - 1, 0]; let i = 0; while (D.timesS[i + 1] <= t) i++; return [i, i + 1, (t - D.timesS[i]) / (D.timesS[i + 1] - D.timesS[i])]; }
/** The run's own time for ours. */
const ownTime = (tl, t) => Math.max(0, t) / Math.sqrt(2 * tl.transientRadiusKm / RUN.transientKm);

// ── 1. the rock at the ground ───────────────────────────────────────────────
/** One run frame's shares (0–1) at x km along the run's plane: [sea-floor rock, peak-ring rock, lining]. */
export function runRock(frame, x, out = [0, 0, 0]) {
    const q = Math.max(0, Math.min(D.nx - 1, (x - D.x0Km) / D.dxKm - 0.5)), i = Math.min(D.nx - 2, Math.floor(q)), u = q - i, s = STRIPS[frame];
    for (let c = 0; c < 3; c++) out[c] = (s[c * D.nx + i] * (1 - u) + s[c * D.nx + i + 1] * u) / D.steps;
    return out;
}
/**
 * The rock at the ground of OUR crater at time t: a function (x km along the path, + uprange; y km across) → [sea-floor rock,
 * peak-ring rock, lining]; what is left of 1 is crust. Before the impact, and with the old sketch, all of it is sea-floor rock.
 */
export function groundRock(tl, t) {
    if (!tl.runs || !(t > 0)) return (x, y, out = [0, 0, 0]) => { out[0] = 1; out[1] = out[2] = 0; return out; };
    const hole = tl.runs.holeAt(t), [i, j, u] = bracket(ownTime(tl, t)), A = HOLES[i], B = HOLES[j], a = [0, 0, 0], half = Math.max(hole.halfKm, 0.05);
    const side = (sd, rho, w, out) => {
        if (w <= 0) return;
        runRock(i, A.centre + sd * rho * A.half, a); for (let c = 0; c < 3; c++) out[c] += w * (1 - u) * a[c];
        if (u > 0) { runRock(j, B.centre + sd * rho * B.half, a); for (let c = 0; c < 3; c++) out[c] += w * u * a[c]; }
    };
    return (x, y, out = [0, 0, 0]) => {
        const dx = x - hole.centreKm, d = Math.hypot(dx, y), w = d > 1e-9 ? 0.5 * (1 - dx / d) : 0.5;
        out[0] = out[1] = out[2] = 0; side(-1, d / half, w, out); side(1, d / half, 1 - w, out);
        return out;
    };
}
/**
 * The same for many points at once: `x` (km along the path), `d` (km from the hole's centre at t), into out[4k … 4k+2]. The two sides are
 * laid out once on a grid of the run's own half-kilometres, so 85 000 points take a few milliseconds.
 */
const TAB = 700, tabs = [0, 1].map(() => new Float32Array(3 * TAB));
export function groundRockInto(tl, t, x, d, out) {
    const n = x.length; if (!tl.runs || !(t > 0)) { for (let k = 0; k < n; k++) { out[4 * k] = 1; out[4 * k + 1] = out[4 * k + 2] = 0; } return out; }
    const c = tl.runs.holeAt(t).centreKm, at = groundRock(tl, t), v = [0, 0, 0], step = 0.25;
    for (let i = 0; i < TAB; i++) for (let s = 0; s < 2; s++) { at(c + (s ? 1 : -1) * Math.max(i * step, 1e-6), 0, v); tabs[s][3 * i] = v[0]; tabs[s][3 * i + 1] = v[1]; tabs[s][3 * i + 2] = v[2]; }
    const [dn, up] = tabs;
    for (let k = 0; k < n; k++) {
        const D0 = d[k], q = Math.min(TAB - 1.001, D0 / step), i = 3 * (q | 0), u = q - (q | 0), w = D0 > 1e-9 ? 0.5 * (1 - (x[k] - c) / D0) : 0.5, z = 1 - w, o = 4 * k;
        for (let a = 0; a < 3; a++) out[o + a] = w * (dn[i + a] + (dn[i + 3 + a] - dn[i + a]) * u) + z * (up[i + a] + (up[i + 3 + a] - up[i + a]) * u);
    }
    return out;
}
/** What is left of the asteroid in the bowl of the run at time t: how thick at the lowest point and at most (km). */
export function asteroidLeftKm(tl, t) { const [i, j, u] = bracket(ownTime(tl, t)), m = (c) => (D.bodyKm[i][c] * (1 - u) + D.bodyKm[j][c] * u) * 2 * tl.transientRadiusKm / RUN.transientKm; return { floorKm: m(0), mostKm: m(1) }; }

// ── 2. the landslide ────────────────────────────────────────────────────────
// the edge's path in the hole's own measure (ρ = distance from the hole's centre ÷ its half-width), a 5-frame mean over the 0.25 km raster
const EDGE = [0, 1].map((s) => {
    const x = D.tips.map((p, i) => Math.abs(p[s][0] - HOLES[i].centre) / HOLES[i].half), z = D.tips.map((p) => p[s][1]);
    const mean = (a) => a.map((_, i) => { let v = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(a.length - 1, i + 2); k++) { const w = 3 - Math.abs(k - i); v += w * a[k]; n += w; } return v / n; });
    return { rho: mean(x), z: mean(z) };
});
/** The slide in the published 60° run's own kilometres and seconds, nothing scaled: what the page quotes. Distances over the whole slide, the speed over 20 s. */
export const RUN_SLIDE = Object.freeze(Object.fromEntries(['down', 'up'].map((k, s) => {
    const x = D.tips.map((p) => Math.abs(p[s][0])), z = D.tips.map((p) => p[s][1]), T = D.timesS; let i0 = 0; x.forEach((v, i) => { if (v > x[i0]) i0 = i; }); const last = x[NF - 1]; let i1 = NF - 1; while (i1 > i0 && Math.abs(x[i1 - 1] - last) <= 1) i1--;
    let ms = 0; for (let i = i0; i < i1; i++) { let j = i + 1; while (j < NF - 1 && T[j] - T[i] < 20) j++; ms = Math.max(ms, (x[i] - x[j]) / (T[j] - T[i]) * 1000); }
    return [k, Object.freeze({ startS: T[i0], endS: T[i1], distanceKm: x[i0] - last, dropKm: z[i0] - z[NF - 1], peakMs: ms })];
})));
const slides = new WeakMap();
/**
 * The inner edge of the sea-floor rock on each side: `at(t).down/up` = { fromHoleKm, xKm (from the final centre, + uprange), zKm,
 * inMs (speed toward the crater's middle, m/s) }; `down`/`up`: when it starts to slide in, when it stops, how far, how much lower, how fast at most.
 */
export function wallSlide(tl) {
    if (!tl.runs) return null; const hit = slides.get(tl); if (hit) return hit;
    const scale = 2 * tl.transientRadiusKm / RUN.transientKm;
    const spot = (t) => { const h = tl.runs.holeAt(Math.max(0.01, t)), [i, j, u] = bracket(ownTime(tl, t)); return EDGE.map((e, s) => { const r = (e.rho[i] * (1 - u) + e.rho[j] * u) * h.halfKm; return { fromHoleKm: r, xKm: h.centreKm + (s ? r : -r), zKm: (e.z[i] * (1 - u) + e.z[j] * u) * scale }; }); };
    // (a mean over 20 s: the hole's own edge is read to half a kilometre, and its jumps would shake the blocks)
    const place = (t) => { const o = [0, 1].map(() => ({ fromHoleKm: 0, xKm: 0, zKm: 0 })), h = Math.min(10, Math.max(0, t)); for (let k = -2; k <= 2; k++) spot(t + k * h / 2).forEach((p, s) => { for (const q in o[s]) o[s][q] += p[q] / 5; }); return o; };
    const at = (t) => { const p = place(t), a = place(t - 5), b = place(t + 5); return { down: { ...p[0], inMs: (b[0].xKm - a[0].xKm) * 100 }, up: { ...p[1], inMs: (a[1].xKm - b[1].xKm) * 100 } }; };
    const sum = (k, sg) => {
        const end = Math.ceil(tl.collapseEndS), P = Array.from({ length: end + 1 }, (_, t) => at(t)[k]); let start = 0, stop = 0, peakMs = 0, peakS = 0;
        for (let t = 0; t <= end; t++) if (sg * P[t].xKm > sg * P[start].xKm) start = t;
        for (let t = start; t <= end; t++) { if (P[t].inMs > peakMs) { peakMs = P[t].inMs; peakS = t; } if (sg * (P[t].xKm - P[end].xKm) > 0.5) stop = t + 1; }
        return { startS: start, endS: stop, distanceKm: sg * (P[start].xKm - P[end].xKm), dropKm: P[start].zKm - P[end].zKm, peakMs, peakS };
    };
    const out = { at, down: sum('down', -1), up: sum('up', 1), hingeKm: 1.6 * tl.finalRadiusKm };
    slides.set(tl, out); return out;
}
/** Where rock that lay `m` km outside the edge when the slide began is now, from the hole's centre: it moves with the edge, less and less out to the hinge, where nothing moved (ours: the runs' layer is one piece). */
export function carried(edge, edge0, hinge, m) { return edge + m * (hinge - edge) / (hinge - edge0); }
/** How much farther it is along the ground than across it (km), from the outermost ring in to each point of a polar grid (point 0 the centre, then ring by ring, `segs` round): the length a pattern needs to climb a wall unstretched. */
export function climb(ringR, segs, H, out) {
    const n = ringR.length - 1, up = new Float64Array(segs);
    for (let i = n; i >= 1; i--) for (let j = 0; j < segs; j++) {
        const k = 1 + (i - 1) * segs + j;
        if (i < n) { const dr = ringR[i + 1] - ringR[i], dh = H[k + segs] - H[k]; up[j] += Math.sqrt(dr * dr + dh * dh) - dr; }
        out[k] = up[j];
    }
    out[0] = up[0]; return out;
}

// ── 3. the crust on the melt ────────────────────────────────────────────────
export const MELT = Object.freeze({
    verified: false,
    tearKm: 0.3,             // the floor's skin is torn and renewed each time the floor has moved this far
    openS: 5,                // a tear shows the melt under it for about this long
    superheatS: 100,         // the first melt's superheat is gone with this e-fold
    emissivity: 0.95,
});
const SIGMA = 5.670374e-8;
/** The melt under the skin (K): superheated at first, then near its liquidus for as long as this page runs. */
export const bulkK = (t) => QUENCH.meltK + (GLOW.meltHotK - QUENCH.meltK) * Math.exp(-Math.max(0, t) / MELT.superheatS);
/** The skin's surface (K) after it has been left alone for ageS: radiation out = conduction up. */
export function skinK(ageS, meltK = QUENCH.meltK, emissivity = MELT.emissivity) {
    const g = QUENCH.conductivity / Math.sqrt(Math.PI * KAPPA * Math.max(ageS, 1e-3)); let lo = 200, hi = meltK;
    for (let i = 0; i < 44; i++) { const T = (lo + hi) / 2; if (emissivity * SIGMA * T ** 4 > g * (meltK - T)) hi = T; else lo = T; }
    return (lo + hi) / 2;
}
/** How fast the middle of the floor is rising or falling at t in the runs (m/s, rms by area over the inner 45 %). */
export function floorSpeedMs(tl, t) {
    if (!tl.runs || !(t > 0) || t >= tl.collapseEndS) return 0;
    const a = tl.runs.sliceAt(Math.max(0.5, t - 2)), b = tl.runs.sliceAt(t + 2), dt = t + 2 - Math.max(0.5, t - 2), n = Math.max(2, Math.floor(0.45 * b.halfKm / CR.SLICE.stepKm)); let s = 0, w = 0;
    for (let k = 0; k < n; k++) for (const c of ['down', 'up']) { s += (k + 0.5) * ((b[c][k] - a[c][k]) / dt) ** 2; w += k + 0.5; }
    return 1000 * Math.sqrt(s / w);
}
const ages = new WeakMap();
/** How long the floor's skin has been left alone at t (s, mean): d(age)/dt = 1 − age·v/L, stepped implicitly a second at a time while the floor moves. */
export function skinAge(tl, t) {
    if (!(t > 0)) return 0;
    let A = ages.get(tl); if (!A) { const n = Math.ceil(tl.collapseEndS); A = new Float64Array(n + 1); for (let s = 1; s <= n; s++) A[s] = (A[s - 1] + 1) / (1 + floorSpeedMs(tl, s) / (1000 * MELT.tearKm)); ages.set(tl, A); }
    const n = A.length - 1; if (t >= n) return A[n] + (t - n); const i = Math.floor(t); return A[i] + (A[i + 1] - A[i]) * (t - i);
}
/** The melt's face at t: `skinK` and `bulkK`, the share of it torn open, and the one temperature that glows as much heat (`effectiveK`). */
export function meltFace(tl, t) {
    if (!(t > 0)) return { ageS: 0, skinK: 0, bulkK: 0, open: 0, effectiveK: 0 };
    const ageS = skinAge(tl, t), b = bulkK(t), s = skinK(ageS, b), open = 1 - Math.exp(-MELT.openS / Math.max(ageS, 1e-3));
    return { ageS, skinK: s, bulkK: b, open, effectiveK: ((1 - open) * s ** 4 + open * b ** 4) ** 0.25 };
}
/** The share of the floor the returning sea has not reached yet (sea-air.js: its sheet crosses the floor in minutes). A film of water puts the glow out at once. */
export function dryShare(tl, t) { if (!(t > tl.collapseEndS / 2)) return 1; const h = steamHistory(tl); return h.ok ? Math.max(0, Math.min(1, 1 - (t - h.startS) / h.crossS)) : 1; }

// ── 4. broken blocks ────────────────────────────────────────────────────────
export const BLOCKS = Object.freeze({
    verified: false,
    slope: 2.4,              // number larger than a size falls as size^−slope
    flyKm: [0.35, 2.0], slideKm: [0.5, 2.6],   // drawn lengths, smallest and largest. Slumped megablocks round the real crater are hundreds of metres to kilometres long
    reachKm: 24,             // the slide's blocks come from this far outside the edge
    buried: [0.35, 0.8],     // how deep a block sits: when it stops, and once the fallout has buried its foot (share of its height)
});
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const sizeOf = (u, [lo, hi]) => Math.min(hi, lo * (1 - u * (1 - (lo / hi) ** BLOCKS.slope)) ** (-1 / BLOCKS.slope));
const spin = (r) => { const z = 2 * r() - 1, a = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z); return [q * Math.cos(a), q * Math.sin(a), z]; };
/** Pieces of the wall that ride the landslide: bearing from the hole's centre (0 = uprange), how far outside the edge they lay, size, when they break off. */
export function slideBlocks(tl, { n = 700, seed = 41 } = {}) {
    const s = wallSlide(tl); if (!s) return []; const r = rng(seed), out = [];
    for (let i = 0; i < n; i++) {
        const psi = 2 * Math.PI * (i + r()) / n, up = 0.5 * (1 + Math.cos(psi)), from = up * s.up.startS + (1 - up) * s.down.startS, m = BLOCKS.reachKm * r() ** 1.6;
        out.push({ psi, up, m, sizeKm: sizeOf(r(), BLOCKS.slideKm), breaksS: from - 25 + 45 * r() + m, axis: spin(r), shape: [0.7 + 0.5 * r(), 0.45 + 0.35 * r(), 0.7 + 0.5 * r()], turn: 2 * Math.PI * r(), tint: r() });
    }
    return out;
}
/** One of them at t: how far from the hole's centre (km), its place (x along the path, y across), how much of it has broken free (0–1), how far it has turned (rad), how deep it sits (share of its height). */
export function slideBlockAt(tl, b, t, now = wallSlide(tl).at(t), hole = tl.runs.holeAt(Math.max(0.01, t))) {
    const s = wallSlide(tl), mix = (u, d) => b.up * u + (1 - b.up) * d, first = mix(s.at0?.up ?? (s.at0 = { up: s.at(s.up.startS).up.fromHoleKm, down: s.at(s.down.startS).down.fromHoleKm }).up, s.at0.down);
    const edge = mix(now.up.fromHoleKm, now.down.fromHoleKm), r = carried(edge, first, s.hingeKm, b.m), free = smooth((t - b.breaksS) / 12);
    const moved = Math.max(0, first + b.m - r), rest = smooth((t - tl.collapseEndS) / 600);
    return { fromHoleKm: r, xKm: hole.centreKm + r * Math.cos(b.psi), yKm: r * Math.sin(b.psi), free, turned: b.turn + free * Math.min(9, 0.9 * moved / b.sizeKm), sunk: BLOCKS.buried[0] + (BLOCKS.buried[1] - BLOCKS.buried[0]) * rest };
}
/** The largest pieces thrown out: scene-model.js's fragments with a size, a shape, a tumble, and which rock they are (the outermost are sea-floor rock, the innermost crust). */
export function flyingBlocks(tl, { n = 700, seed = 1905 } = {}) {
    const r = rng(seed + 1), Rt = tl.transientRadiusKm;
    return SM.ejectaFragments(tl, { n, seed }).map((f) => ({ ...f, sizeKm: sizeOf(r(), BLOCKS.flyKm), axis: spin(r), rate: (0.25 + 0.75 * r()) * (r() < 0.5 ? -1 : 1), shape: [0.7 + 0.5 * r(), 0.5 + 0.4 * r(), 0.7 + 0.5 * r()], seaFloor: r() < smooth((f.x / Rt - 0.35) / 0.5), tint: r() }));
}

// ── 5. the asteroid's surface (invented) ────────────────────────────────────
export const ASTEROID = Object.freeze({
    verified: false,
    craters: 260, largest: 0.95, smallest: 0.07,   // widths in units of its radius; number wider than w falls as w^−2
    depth: 0.17, rim: 0.045,                       // a fresh one's depth and rim height ÷ its width (small bodies: shallower than the Moon's 0.2)
});
const craterShape = (q) => (q < 1 ? ASTEROID.depth * (q * q - 1) + ASTEROID.rim * q ** 6 : ASTEROID.rim * q ** -4);
/** The craters: a unit direction, a width (radii) and how fresh each is. */
export function asteroidCraters({ seed = 66 } = {}) {
    const r = rng(seed), A = ASTEROID, out = [];
    for (let i = 0; i < A.craters; i++) { const u = (i + r()) / A.craters, w = 1 / Math.sqrt(1 / A.largest ** 2 + u * (1 / A.smallest ** 2 - 1 / A.largest ** 2)); out.push({ dir: spin(r), width: w, fresh: 0.3 + 0.7 * r() }); }
    return out;
}
/**
 * Its surface on an equirectangular grid (row 0 = the +y pole): `h` the distance from its centre in mean radii, `n` the unit
 * normal of that surface (object space), `cav` how far each point stands above (+) or below its lump, −1…1.
 */
export function asteroidMap({ w = 512, h = 256, seed = 66 } = {}) {
    const H = new Float32Array(w * h), base = new Float32Array(w * h), N = new Float32Array(3 * w * h), cav = new Float32Array(w * h), cs = new Float64Array(w), sn = new Float64Array(w);
    for (let i = 0; i < w; i++) { const a = 2 * Math.PI * i / w; cs[i] = -Math.cos(a); sn[i] = Math.sin(a); }      // three's SphereGeometry: x = −cos φ sin θ, y = cos θ, z = sin φ sin θ
    const row = (j) => { const th = Math.PI * j / (h - 1); return [Math.sin(th), Math.cos(th)]; };
    for (let j = 0; j < h; j++) { const [s, y] = row(j); for (let i = 0; i < w; i++) base[j * w + i] = H[j * w + i] = SM.lumpiness(cs[i] * s, y, sn[i] * s, seed); }
    for (const c of asteroidCraters({ seed })) {                         // oldest and largest first: a later one cuts into what is there
        const half = c.width / 2, reach = Math.min(Math.PI, 2.4 * half), k = c.width * c.fresh, th = Math.acos(c.dir[1]), cosR = Math.cos(reach);
        for (let j = Math.max(0, Math.floor((th - reach) / Math.PI * (h - 1))); j <= Math.min(h - 1, Math.ceil((th + reach) / Math.PI * (h - 1))); j++) {
            const [s, y] = row(j);
            for (let i = 0; i < w; i++) { const d = cs[i] * s * c.dir[0] + y * c.dir[1] + sn[i] * s * c.dir[2]; if (d < cosR) continue; const q = Math.acos(Math.min(1, d)) / half; H[j * w + i] += k * craterShape(q) * (q < 1 ? 1 : 1 - smooth((q - 1) / 1.4)); }
        }
    }
    const P = (i, j, o) => { const [s, y] = row(j), q = H[j * w + i]; o[0] = q * cs[i] * s; o[1] = q * y; o[2] = q * sn[i] * s; return o; }, a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], d = [0, 0, 0];
    for (let j = 0; j < h; j++) {
        const [s, y] = row(j), st = Math.max(1, Math.min(w >> 3, Math.round(1 / Math.max(s, 1e-3))));       // near a pole the columns crowd: step wider
        for (let i = 0; i < w; i++) {
            const o = 3 * (j * w + i), jj = Math.max(1, Math.min(h - 2, j));
            P((i + st) % w, jj, a); P((i - st + w) % w, jj, b); P(i, jj + 1, c); P(i, jj - 1, d);
            const ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2];
            let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1, sg = nx * cs[i] * s + ny * y + nz * sn[i] * s < 0 ? -1 : 1;
            N[o] = sg * nx / l; N[o + 1] = sg * ny / l; N[o + 2] = sg * nz / l;
            cav[j * w + i] = Math.max(-1, Math.min(1, (H[j * w + i] - base[j * w + i]) / 0.06));
        }
    }
    return { w, h, height: H, normal: N, cav };
}

// ── 6. what the page says ───────────────────────────────────────────────────
// the run's own path of the edge, |x| from its final centre (km), 5-frame mean: the page quotes the run, not our mapping of it
const PATH = [0, 1].map((s) => { const x = D.tips.map((p) => Math.abs(p[s][0])); return x.map((_, i) => { let v = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(NF - 1, i + 2); k++) { const w = 3 - Math.abs(k - i); v += w * x[k]; n += w; } return v / n; }); });
/** The slide at our time t in the published run, at our crater's size: how far the edge has come back in (km) and how fast (m/s), on the side that moves most. */
export function slideNow(tl, t) {
    const scale = 2 * tl.transientRadiusKm / RUN.transientKm, clock = Math.sqrt(scale), o = ownTime(tl, t), at = (s, q) => { const [i, j, u] = bracket(q); return PATH[s][i] * (1 - u) + PATH[s][j] * u; }, out = { movedKm: 0, ms: 0, side: null, over: o >= Math.max(RUN_SLIDE.up.endS, RUN_SLIDE.down.endS) };
    for (const [s, k] of [[1, 'up'], [0, 'down']]) { if (o < RUN_SLIDE[k].startS) continue; const m = (at(s, RUN_SLIDE[k].startS) - at(s, o)) * scale; if (m > out.movedKm) { out.movedKm = m; out.ms = Math.max(0, (at(s, o - 5) - at(s, o + 5)) * 100 * scale / clock); out.side = k; } }
    return out;
}
