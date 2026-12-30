/**
 * chicxulub/after.js — THE YEARS AFTER: how dark, how cold, and where, from the
 * first day to thirty years. PURE — no DOM, no three.js, no ambient time.
 *
 * THE PAGE'S SCENARIO IS ONE PUBLISHED RUN, READ FROM ITS OWN OUTPUT
 *   (soot-run-data.js; scripts/build-chicxulub-soot-run.py): the soot winter of
 *   Tabor et al. 2020, 15,000 Tg, monthly for twenty years (PANGAEA, CC BY 4.0).
 *   Light is the planet's mean at the ground. Temperature is by latitude, land
 *   and sea apart. Nothing is fitted here.
 *     Two earlier versions, both wrong, are the gate's controls. One box of
 *   ocean (until 2026-12-29) was still 13 °C cold ten years on. Two boxes on a
 *   made-up fall-out law had the temperature right to a degree and the LIGHT
 *   wrong: 69 % of normal after three years, where the run has 10. The review
 *   those were built from says only "below 1 % for almost two years".
 *
 * EIGHT RUNS (climate-runs-data.js, read off one figure) say how far published
 *   models disagree: back within 2 °C after 3 to more than 20 years.
 *
 * THE FIRST HALF YEAR
 *   The run starts in January. In the far north its first weeks are warmer than
 *   a usual January, because the heated upper air shines down on land that had
 *   little Sun to lose. The event was in the northern spring (fossil fish), so
 *   for six months the pace of cooling is taken from the tropics (`ONSET`).
 *
 * NO SEASONS in `tempAt`: every temperature is a mean over the year around it.
 *   In the dark there are hardly any to leave out: at Tanis's latitude the
 *   run's months stay between −1 and −5 °C from March to September of the first
 *   year, where they used to go from −2 to 25 (`MONTHS`).
 *   Longitude is averaged away: inland and coast are not told apart.
 *
 * LIGHT: when the cloud closes over a place is not here: that is the debris front's business.
 */
import { GLOBAL_YEARLY, MAP_BEFORE, MAP_COLDEST, LAND_SHARE } from './climate-runs-data.js';
import { LIGHT_BY_MONTH, GLOBAL_BY_YEAR, RUN_LAND_SHARE, BEFORE, ONSET, MONTHS, TIMES, CHANGE_LAND, CHANGE_SEA } from './soot-run-data.js';
import { DARK_THRESHOLD } from './impact-model.js';

export { MONTHS, GLOBAL_BY_YEAR };
export const YEAR = 365.25 * 86400;
export const RUNS = GLOBAL_YEARLY;
/** The eight published runs in words, in the figure's order. `scenario` is the one the page uses. */
export const RUN_LABELS = Object.freeze({
    'tabor-soot': 'soot (Tabor 2020)', 'tabor-sulfate': 'sulfur (Tabor 2020)', 'tabor-dust': 'dust (Tabor 2020)',
    'senel-soot': 'soot (Senel 2021)', 'senel-sulfate': 'sulfur (Senel 2021)', 'senel-dust': 'dust (Senel 2021)',
    'brugger-115': 'sulfur (Brugger 2021)', 'brugger-1615': 'sulfur + much CO₂ (Brugger 2021)',
});
export const SCENARIO = 'tabor-soot';
/** The soot study's land and sea cooling as the press quoted it (Bardeen et al. 2017: 50 °F and 20 °F): the run's own output agrees. */
export const QUOTED = Object.freeze({ landK: 28, seaK: 11, verified: 'search' });

/**
 * Share of normal sunlight that reaches the ground where the cloud is, `yr` years on (0–1), planet's mean: the run's months, joined on the
 * logarithm. Its first month is left out (most of that month's 8 % fell before the cloud had closed), and once it is above 1 (a drier, less cloudy world) it is 1.
 */
const L10 = LIGHT_BY_MONTH.map((x) => Math.log10(x));
export function clearing(yr) {
    if (!(yr > 0)) return 0; const u = Math.max(1, yr * 12 - 0.5), i = Math.floor(u); if (i >= L10.length - 1) return 1;
    return Math.min(1, 10 ** (L10[i] + (L10[i + 1] - L10[i]) * (u - i)));
}
/** How much of the soot's hold on the light is gone (0–1): the logarithm of what gets through, against its darkest month. */
export const lifted = (yr) => (yr > 0 ? 1 - Math.log10(clearing(yr)) / L10[1] : 0);

/** Means over each whole year of a track, as the published points are: [year] → { land, sea, global }; year 0 is before the impact. */
export function yearly(r) {
    const per = Math.round(1 / r.dt), out = [{ land: 0, sea: 0, global: 0 }];
    for (let y = 1; y * per <= r.n; y++) { const o = { land: 0, sea: 0, global: 0 }; for (let i = (y - 1) * per + 1; i <= y * per; i++) for (const k of ['land', 'sea', 'global']) o[k] += r[k][i] / per; out.push(o); }
    return out;
}

/** Years until a published run is back within `k` °C for good; null if it is not within the twenty it shows. */
export function backWithin(run, k = 2) { let y = run.length - 1; while (y > 0 && run[y] > -k) y--; return y === run.length - 1 ? null : y + 1; }
/** The spread of that over all eight: the quickest, and the last year the slowest is still not there. */
export const BACK_RANGE = (() => { const b = Object.values(GLOBAL_YEARLY).map((r) => backWithin(r)); return Object.freeze({ lo: Math.min(...b.filter((y) => y != null)), hi: 20, never: b.filter((y) => y == null).length }); })();

// ── by latitude ─────────────────────────────────────────────────────────────
const RAD = Math.PI / 180, ROWS = 24, STEP = 7.5;
const rowArea = Array.from({ length: ROWS }, (_, r) => Math.sin((90 - STEP * r) * RAD) - Math.sin((90 - STEP * (r + 1)) * RAD));
/** Belts with no ground of that kind take a straight line between the belts beside them. */
const filled = (v) => v.map((x, r) => { if (x != null) return x; let a = r, b = r; while (a >= 0 && v[a] == null) a--; while (b < ROWS && v[b] == null) b++; return a < 0 ? v[b] : b >= ROWS ? v[a] : v[a] + (v[b] - v[a]) * (r - a) / (b - a); });
const landArea = RUN_LAND_SHARE.map((f, r) => f * rowArea[r]), seaArea = rowArea.map((a, r) => a - landArea[r]);
const areaMean = (v, w) => v.reduce((a, x, r) => a + x * w[r], 0) / w.reduce((a, x) => a + x, 0);
/** The run by latitude: before, and the change at each of TIMES (months). `share`: of the planet that is land. */
export const ZONES = Object.freeze({ before: { land: filled(BEFORE.land), sea: filled(BEFORE.sea) }, change: { land: CHANGE_LAND.map((r) => filled(r).map((x) => x / 10)), sea: CHANGE_SEA.map((r) => filled(r).map((x) => x / 10)) }, landArea, seaArea, share: landArea.reduce((a, x) => a + x, 0) / 2 });
/** Another team's maps (Brugger et al. 2021, sulfur, off the figure): how the coldest year cools land and sea, °C, on the page's own land. */
export const OTHER = (() => { const m = (land) => { let s = 0, w = 0; MAP_BEFORE.forEach((row, r) => row.forEach((x, c) => { const f = land ? LAND_SHARE[r][c] : 1 - LAND_SHARE[r][c]; if (f > 0.6) { s += f * rowArea[r] * (MAP_COLDEST[r][c] - x); w += f * rowArea[r]; } })); return s / w; }; return Object.freeze({ landK: m(true), seaK: m(false) }); })();
/** Which two of the run's moments, and how far between them; under six months a share of the first (ONSET). */
function when(yr, k) {
    const m = yr * 12; if (m >= TIMES[TIMES.length - 1]) return [TIMES.length - 1, TIMES.length - 1, 0, 1];
    if (m < TIMES[0]) { const o = ONSET[k], u = m + 0.5, i = Math.min(6, Math.floor(u)), v = (j) => (j <= 0 ? 0 : j > 6 ? 1 : o[j - 1]); return [0, 0, 0, m < 0.5 ? o[0] * m / 0.5 : v(i) + (v(i + 1) - v(i)) * (u - i)]; }
    let i = 0; while (TIMES[i + 1] <= m) i++; return [i, i + 1, (m - TIMES[i]) / (TIMES[i + 1] - TIMES[i]), 1];
}
/** A row table at a latitude: straight lines between the rows' middles. */
export function atLat(v, latDeg) { const u = Math.max(0, Math.min(ROWS - 1, (90 - latDeg) / STEP - 0.5)), i = Math.min(ROWS - 2, Math.floor(u)); return v[i] + (v[i + 1] - v[i]) * (u - i); }

/**
 * DISPLAY: when the story leaves the dust out of the picture (0–1). For the first days and once the sky has nearly cleared the planet is
 * drawn as it would look from space; in between the story looks underneath, or the freezing would happen where nobody can see it.
 */
export const PEEK = Object.freeze({ fromYr: [0.008, 0.03], toYr: [4.8, 5.9], verified: false });
export function peek(yr) { return yr > 0 ? ramp(PEEK.fromYr[0], PEEK.fromYr[1], yr) * (1 - ramp(PEEK.toYr[0], PEEK.toYr[1], yr)) : 0; }

let _track = null;
/** The run as one line for the land, one for the sea and one for the planet, thirty years, with the turning points. */
export function track() {
    if (_track) return _track;
    const years = 30, dt = 1 / 120, n = years * 120, land = new Float64Array(n + 1), sea = new Float64Array(n + 1), global = new Float64Array(n + 1);
    const line = (k, w) => ZONES.change[k].map((r) => areaMean(r, w)), Lm = line('land', landArea), Sm = line('sea', seaArea), f = ZONES.share;
    for (let i = 1; i <= n; i++) { const y = i * dt, [a, b, q, s] = when(y, 'land'), [c, d, p, z] = when(y, 'sea'); land[i] = s * (Lm[a] + (Lm[b] - Lm[a]) * q); sea[i] = z * (Sm[c] + (Sm[d] - Sm[c]) * p); global[i] = f * land[i] + (1 - f) * sea[i]; }
    let c = 0; for (let i = 0; i <= n; i++) if (global[i] < global[c]) c = i;
    const back = (k) => { let i = n; while (i > c && global[i] > -k) i--; return (i + 1) * dt; };
    const reach = (x) => { let lo = 0.2, hi = 8; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (clearing(m) < x) lo = m; else hi = m; } return hi; };
    return (_track = { n, dt, years, land, sea, global, coldestYr: c * dt, coldestK: -global[c], landK: -Math.min(...land), seaK: -Math.min(...sea), lightYr: reach(DARK_THRESHOLD), halfLightYr: reach(0.5), clearYr: reach(0.95), backYr: back(1), nearlyYr: back(2) });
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
    const k = land ? 'land' : 'sea', up = land ? LAPSE.perKm * (Math.max(0, heightKm) - LAPSE.refKm) : 0, before = atLat(ZONES.before[k], latDeg) - up; if (!(yr > 0)) return before;
    const [a, b, q, s] = when(yr, k), x = atLat(ZONES.change[k][a], latDeg); return before + s * (q ? x + (atLat(ZONES.change[k][b], latDeg) - x) * q : x);
}
/** Share of the land whose yearly mean is below freezing. */
export function frozenLand(yr) { let s = 0, w = 0; for (let la = -89.5; la < 90; la++) { const a = atLat(RUN_LAND_SHARE, la) * Math.cos(la * RAD); w += a; if (tempAt(la, true, yr) < 0) s += a; } return s / w; }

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
export const GREEN = Object.freeze({ diesYr: [0.05, 0.6], backYr: [5.5, 22], atMost: 0.75, verified: false });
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
