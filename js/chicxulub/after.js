/**
 * chicxulub/after.js — THE YEARS AFTER: how dark, how cold, and where, from the
 * first day to twenty years. PURE — no DOM, no three.js, no ambient time.
 *
 * WHAT IS PUBLISHED, WHAT IS OURS
 *   Read off one figure (climate-runs-data.js; scripts/build-chicxulub-climate-runs.py):
 *   the yearly global mean of eight runs of three climate models, and maps of
 *   the ground temperature before the impact and in the coldest year. The soot
 *   run (Tabor et al. 2020) is the page's scenario: it is the same soot, 15,000
 *   Tg, as the evidence table's row, and its −15.95 °C is that row's −16.
 *   Ours: the two boxes below, which split that global mean between land and
 *   sea and fill in the days between its yearly points.
 *
 * TWO BOXES (WINTER)
 *     C_L dT_L/dt = F − λ T_L − (k/f)     (T_L − T_S)
 *     C_S dT_S/dt = F − λ T_S + (k/(1−f)) (T_L − T_S)      F = −S (1 − light)
 *   Land has almost no heat of its own: it follows the light within weeks. The
 *   sea is a 50 m surface layer over deep water; colder than the water under
 *   it, it SINKS and the two mix (why the sea cools so little), warmer it
 *   floats (why it can warm again without heating the whole depth). That is
 *   the recovery the page's old single box could not have: with one reservoir
 *   big enough for the cold, it was still −13 °C after ten years, where the
 *   published runs lie between +0 and −7.
 *   S is all the sunlight the planet absorbs, the darkness lasts the published
 *   two years. THREE numbers are fitted (λ, k, the deep layer), to the soot
 *   run's fifteen yearly points and to that study's own split, 28 °C on land
 *   and 11 at sea (`SPLIT`, seen in search results). The first four years alone
 *   do NOT fix the recovery (measured): the recovery is fitted, not predicted.
 *
 * WHAT IT WAS NOT FITTED TO (`HELD_OUT`, gated)
 *   · the DUST run of the same team: darkness of a few months. One number, how
 *     long, is set by its first year; the way back over the next years is then
 *     a prediction, within 0.6 °C.
 *   · another team's maps (Brugger et al. 2021, sulfur): there the land cools
 *     2.2 times as much as the sea; here 2.1.
 *
 * WHERE (tempAt)
 *   Land and sea by latitude from the maps before the impact, plus the change:
 *   the box's land or sea value spread over latitude the way the coldest-year
 *   map spreads it (pattern scaling: the sulfur run's pattern, the soot run's
 *   size). Longitude is averaged away — inland and coast are not told apart —
 *   and SO ARE THE SEASONS: every temperature here is a yearly mean.
 *
 * LIGHT
 *   `clearing(yr)` is what gets through the aerosol: the published duration of
 *   darkness on an exponential fall-out (impact-model.js §7). When the cloud
 *   closes over a place is not here: that is the debris front's business.
 */
import { GLOBAL_YEARLY, MAP_BEFORE, MAP_COLDEST, LAND_SHARE } from './climate-runs-data.js';
import { opticalDepth, lifetimeFromDarkness, lightFraction, ABSORBED_SOLAR, OCEAN_W_YR_PER_M, DARK_THRESHOLD } from './impact-model.js';
import { CLIMATE_TARGETS } from './observations.js';

export const YEAR = 365.25 * 86400;
export const RUNS = GLOBAL_YEARLY;
/** The eight published runs in words, in the figure's order. `scenario` is the one the page follows. */
export const RUN_LABELS = Object.freeze({
    'tabor-soot': 'soot (Tabor 2020)', 'tabor-sulfate': 'sulfur (Tabor 2020)', 'tabor-dust': 'dust (Tabor 2020)',
    'senel-soot': 'soot (Senel 2021)', 'senel-sulfate': 'sulfur (Senel 2021)', 'senel-dust': 'dust (Senel 2021)',
    'brugger-115': 'sulfur (Brugger 2021)', 'brugger-1615': 'sulfur + much CO₂ (Brugger 2021)',
});
export const SCENARIO = 'tabor-soot';
/** The soot study's own land and sea cooling (Bardeen et al. 2017, as the press quoted it: 50 °F and 20 °F). */
export const SPLIT = Object.freeze({ landK: 28, seaK: 11, verified: 'search' });
/** Fitted (the first three) and assumed (the rest); `fitWinter()` gives the first three again. */
export const WINTER = Object.freeze({ feedback: 1.63, exchange: 2.74, deepM: 438, surfaceM: 50, landHeat: 0.3, landShare: 0.283, verified: false });

const SOOT = CLIMATE_TARGETS.find((c) => c.id === 'soot');
export const TAU0 = opticalDepth(SOOT.massTg, SOOT.agent);
export const LIFE_YR = lifetimeFromDarkness(TAU0, SOOT.darkYears);
/** Share of normal sunlight that gets through what is still in the air, `yr` years on (0–1). */
export const clearing = (yr) => (yr > 0 ? lightFraction(TAU0, LIFE_YR, yr) : 0);

/** The two boxes, driven by any light curve. Steps of `dt` years; exact for the land, whose response is faster than a step. */
export function winterRun({ light = clearing, years = 30, dt = 1 / 120, P = WINTER } = {}) {
    const n = Math.round(years / dt), f = P.landShare, a = P.feedback + P.exchange / f, keep = Math.exp(-a / P.landHeat * dt), Cs = P.surfaceM * OCEAN_W_YR_PER_M;
    const land = new Float64Array(n + 1), sea = new Float64Array(n + 1), deep = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
        const F = -ABSORBED_SOLAR * (1 - light((i + 0.5) * dt)), eq = (F + P.exchange / f * sea[i]) / a;
        land[i + 1] = eq + (land[i] - eq) * keep;
        let s = sea[i] + (F - P.feedback * sea[i] + P.exchange / (1 - f) * (land[i + 1] - sea[i])) * dt / Cs, d = deep[i];
        if (s < d) s = d = (P.surfaceM * s + P.deepM * d) / (P.surfaceM + P.deepM);      // colder than the water under it: it sinks
        sea[i + 1] = s; deep[i + 1] = d;
    }
    return { n, dt, years, land, sea, deep, P };
}
/** Means over each whole year, as the published points are: [year] → { land, sea, global }; year 0 is before the impact. */
export function yearly(r) {
    const per = Math.round(1 / r.dt), out = [{ land: 0, sea: 0, global: 0 }], f = r.P.landShare;
    for (let y = 1; y * per <= r.n; y++) { let a = 0, b = 0; for (let i = (y - 1) * per + 1; i <= y * per; i++) { a += r.land[i]; b += r.sea[i]; } a /= per; b /= per; out.push({ land: a, sea: b, global: f * a + (1 - f) * b }); }
    return out;
}
/** Square root of the mean square distance from a published run over years `from`–`to`, °C. */
export function missOf(ys, run = GLOBAL_YEARLY[SCENARIO], from = 1, to = 15) { let e = 0; for (let y = from; y <= to; y++) e += (ys[y].global - run[y]) ** 2; return Math.sqrt(e / (to - from + 1)); }

/** The fit again, from scratch: least squares over λ, k and the deep layer (a coordinate search on their logarithms). */
export function fitWinter({ start = [1, 2, 300], rounds = 60 } = {}) {
    const cost = (q) => {
        const ys = yearly(winterRun({ years: 15, dt: 1 / 60, P: { ...WINTER, feedback: q[0], exchange: q[1], deepM: q[2] } })), L = Math.min(...ys.map((y) => y.land)), S = Math.min(...ys.map((y) => y.sea));
        return 15 * missOf(ys) ** 2 + (L + SPLIT.landK) ** 2 + (S + SPLIT.seaK) ** 2;
    };
    // (the valley runs along feedback × depth, so pairs of directions are tried as well as single ones)
    const dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, -1], [1, -1, 0], [0, 1, 1], [1, 1, 1], [1, 0, 1]]; let q = start.slice(), best = cost(q), h = 0.25;
    for (let r = 0; r < rounds && h > 5e-4; r++) { let moved = false; for (const d of dirs) for (const s of [h, -h]) { const p = q.map((v, i) => v * Math.exp(s * d[i])), c = cost(p); if (c < best) { best = c; q = p; moved = true; } } if (!moved) h /= 2; }
    return { feedback: q[0], exchange: q[1], deepM: q[2], cost: best };
}
/** Darkness that lifts after `m` years, over about a month: the dust run's, whose length its first year sets. */
export function pulseRun(target = GLOBAL_YEARLY['tabor-dust'][1], P = WINTER) {
    const light = (m) => (t) => (t < m ? 0 : 1 - Math.exp(-(t - m) / 0.08)); let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (yearly(winterRun({ light: light(m), years: 1, P }))[1].global < target) hi = m; else lo = m; }
    return { darkYr: lo, years: yearly(winterRun({ light: light(lo), years: 12, P })) };
}

/** Years until a published run is back within `k` °C for good; null if it is not within the twenty it shows. */
export function backWithin(run, k = 2) { let y = run.length - 1; while (y > 0 && run[y] > -k) y--; return y === run.length - 1 ? null : y + 1; }
/** The spread of that over all eight: the quickest, and the last year the slowest is still not there. */
export const BACK_RANGE = (() => { const b = Object.values(GLOBAL_YEARLY).map((r) => backWithin(r)); return Object.freeze({ lo: Math.min(...b.filter((y) => y != null)), hi: 20, never: b.filter((y) => y == null).length }); })();

// ── by latitude ─────────────────────────────────────────────────────────────
const RAD = Math.PI / 180, ROWS = 24, STEP = 7.5;
const rowArea = Array.from({ length: ROWS }, (_, r) => Math.sin((90 - STEP * r) * RAD) - Math.sin((90 - STEP * (r + 1)) * RAD));
/** One value a row for land (or sea): the mean of the cells that are mostly that, the gaps filled from the rows beside them, smoothed once. */
function byLatitude(map, wantLand) {
    const v = map.map((row, r) => { let s = 0, w = 0; row.forEach((x, c) => { const f = wantLand ? LAND_SHARE[r][c] : 1 - LAND_SHARE[r][c]; if (f > 0.6) { s += f * f * x; w += f * f; } }); return w ? s / w : null; });
    for (let r = 0; r < ROWS; r++) if (v[r] == null) { let a = r, b = r; while (a >= 0 && v[a] == null) a--; while (b < ROWS && v[b] == null) b++; v[r] = { fill: a < 0 ? v[b] : b >= ROWS ? v[a] : v[a] + (v[b] - v[a]) * (r - a) / (b - a) }; }
    const u = v.map((x) => (typeof x === 'number' ? x : x.fill)); return u.map((x, r) => (u[Math.max(0, r - 1)] + 2 * x + u[Math.min(ROWS - 1, r + 1)]) / 4);
}
const landArea = LAND_SHARE.map((row, r) => row.reduce((a, f) => a + f, 0) / 16 * rowArea[r]), seaArea = rowArea.map((a, r) => a - landArea[r]);
const areaMean = (v, w) => v.reduce((a, x, r) => a + x * w[r], 0) / w.reduce((a, x) => a + x, 0);
const B = { land: byLatitude(MAP_BEFORE, true), sea: byLatitude(MAP_BEFORE, false) }, K = { land: byLatitude(MAP_COLDEST, true), sea: byLatitude(MAP_COLDEST, false) };
const D = { land: K.land.map((x, r) => x - B.land[r]), sea: K.sea.map((x, r) => x - B.sea[r]) };
/** The maps by latitude: before, the change in their coldest year, and that change as a pattern with mean 1 over the land (or the sea). */
export const ZONES = Object.freeze({
    before: B, change: D, landArea, seaArea,
    pattern: { land: D.land.map((x) => x / areaMean(D.land, landArea)), sea: D.sea.map((x) => x / areaMean(D.sea, seaArea)) },
    landMeanK: areaMean(D.land, landArea), seaMeanK: areaMean(D.sea, seaArea),
});
/** A row table at a latitude: straight lines between the rows' middles. */
export function atLat(v, latDeg) { const u = Math.max(0, Math.min(ROWS - 1, (90 - latDeg) / STEP - 0.5)), i = Math.min(ROWS - 2, Math.floor(u)); return v[i] + (v[i + 1] - v[i]) * (u - i); }

/**
 * DISPLAY: when the story leaves the dust out of the picture (0–1). For the first week and from the second year on the planet is
 * drawn as it would look from space; in between the story looks underneath, or the freezing would happen where nobody can see it.
 */
export const PEEK = Object.freeze({ fromYr: [0.008, 0.03], toYr: [1.15, 1.7], verified: false });
export function peek(yr) { return yr > 0 ? ramp(PEEK.fromYr[0], PEEK.fromYr[1], yr) * (1 - ramp(PEEK.toYr[0], PEEK.toYr[1], yr)) : 0; }

let _track = null;
/** The page's own run: thirty years, with the turning points. */
export function track() {
    if (_track) return _track;
    const r = winterRun(), f = WINTER.landShare, T = Float64Array.from(r.land, (x, i) => f * x + (1 - f) * r.sea[i]);
    let c = 0; for (let i = 0; i <= r.n; i++) if (T[i] < T[c]) c = i;
    const back = (k) => { let i = r.n; while (i > c && T[i] > -k) i--; return (i + 1) * r.dt; };
    let lo = 1, hi = 6; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (clearing(m) < DARK_THRESHOLD) lo = m; else hi = m; }
    return (_track = { ...r, global: T, years: r.years, coldestYr: c * r.dt, coldestK: -T[c], landK: -Math.min(...r.land), seaK: -Math.min(...r.sea), lightYr: hi, halfLightYr: (() => { let a = hi, b = 10; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (clearing(m) < 0.5) a = m; else b = m; } return b; })(), backYr: back(1), nearlyYr: back(2) });
}
/** Change of the yearly-mean temperature `yr` years after the impact, °C: over land, over the sea, and the planet's mean. */
export function changeAt(yr) {
    const r = track(), u = Math.max(0, Math.min(r.n - 1e-9, yr / r.dt)), i = Math.floor(u), q = u - i, g = (v) => v[i] + (v[i + 1] - v[i]) * q;
    return yr > 0 ? { land: g(r.land), sea: g(r.sea), global: g(r.global) } : { land: 0, sea: 0, global: 0 };
}
/** Fall of temperature with height, °C per km (the usual mean; the maps' own land stands at about `refKm`). */
export const LAPSE = Object.freeze({ perKm: 6.5, refKm: 0.4, verified: false });
/** Yearly-mean temperature of the air at the ground, °C, at a latitude, on land or sea, `yr` years after the impact (0 = before). */
export function tempAt(latDeg, land, yr, heightKm = LAPSE.refKm) {
    const k = land ? 'land' : 'sea', c = changeAt(yr)[k];
    return atLat(ZONES.before[k], latDeg) + c * atLat(ZONES.pattern[k], latDeg) - (land ? LAPSE.perKm * (Math.max(0, heightKm) - LAPSE.refKm) : 0);
}
/** Share of the land whose yearly mean is below freezing. */
const BELTS = (() => { const share = landArea.map((x, r) => x / rowArea[r]), out = []; for (let la = -89.5; la < 90; la++) out.push([atLat(share, la) * Math.cos(la * RAD), atLat(ZONES.before.land, la), atLat(ZONES.pattern.land, la)]); return out; })();
export function frozenLand(yr) { const c = changeAt(yr).land; let s = 0, w = 0; for (const [a, before, p] of BELTS) { w += a; if (before + c * p < 0) s += a; } return s / w; }

// ── how the frozen ground is drawn ──────────────────────────────────────────
/**
 * DISPLAY: how white the ground is drawn. White means FROZEN on the yearly mean, not a depth of snow (none is computed), and
 * only what the winter itself froze: the published map already has its poles below zero before the impact, and whether snow lay
 * there all year is not this page's to say, so those places turn white as they cool further. The open sea turns white only where
 * the air over it is far colder than sea water freezes at.
 */
export const FROST = Object.freeze({ landC: [1.5, -5], seaC: [-7, -14], colderK: [2, 7], verified: false });
/**
 * INVENTED: how much of the green is gone (0–1). Leaves and stems die in the first dark months; the first new growth waits for the
 * light, and spreads slowly. What the fossils say is only this: in the best-studied places more than half the plant species did not
 * come back, and ferns covered the ground for centuries to thousands of years. Seeds and roots under the frozen ground are what grows.
 */
export const GREEN = Object.freeze({ diesYr: [0.05, 0.6], backYr: [3.5, 22], atMost: 0.75, verified: false });
export function withered(yr) { return yr > 0 ? ramp(GREEN.diesYr[0], GREEN.diesYr[1], yr) * (1 - GREEN.atMost * ramp(GREEN.backYr[0], GREEN.backYr[1], yr)) : 0; }
const ramp = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
export function frost(tempC, beforeC, land) { const r = land ? FROST.landC : FROST.seaC; return ramp(r[0], r[1], tempC) * ramp(FROST.colderK[0], FROST.colderK[1], beforeC - tempC); }
const g1 = (x) => (Number.isInteger(x) ? `${x}.0` : String(x));
/** The same for the planet's shader: `z` = (land °C now, land before, sea now, sea before) at this latitude, `hKm` the height. */
export const FROST_GLSL = /* glsl */`
float afRamp(float a, float b, float x) { float u = clamp((x - a) / (b - a), 0.0, 1.0); return u * u * (3.0 - 2.0 * u); }
float afFrost(vec4 z, float hKm, float land) {
    float up = ${g1(LAPSE.perKm)} * (max(hKm, 0.0) - ${g1(LAPSE.refKm)});
    float l = afRamp(${g1(FROST.landC[0])}, ${g1(FROST.landC[1])}, z.x - up) * afRamp(${g1(FROST.colderK[0])}, ${g1(FROST.colderK[1])}, z.y - z.x);
    float s = afRamp(${g1(FROST.seaC[0])}, ${g1(FROST.seaC[1])}, z.z) * afRamp(${g1(FROST.colderK[0])}, ${g1(FROST.colderK[1])}, z.w - z.z);
    return mix(s, l, land);
}`;
/** The table the shader reads: `n` steps of latitude from the south pole, four numbers each (see FROST_GLSL). */
export function zoneTable(yr, n = 64, out = new Float32Array(4 * n)) {
    for (let i = 0; i < n; i++) { const la = -90 + 180 * (i + 0.5) / n; out[4 * i] = tempAt(la, true, yr); out[4 * i + 1] = tempAt(la, true, 0); out[4 * i + 2] = tempAt(la, false, yr); out[4 * i + 3] = tempAt(la, false, 0); }
    return out;
}
