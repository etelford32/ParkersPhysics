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
 * THREE WINTERS (`WINTERS`: soot, dust, sulfur), the same model given one thing
 *   at a time (winter-runs-data.js). They differ most in the light: none for
 *   twenty months, little for one, never less than a fifth. Every function here is a
 *   method of a winter; the same names on their own are the soot winter's,
 *   which the page is told by.
 *
 * THE SEASONS: `tempAt` is a mean over the year around it; `monthlyAt` puts the
 *   time of year back. The runs start on 1 January, the event did not (seasons.js),
 *   so a month cannot be read straight off the run: its first July is six
 *   months in, ours under three. What each calendar month adds to the yearly
 *   mean is therefore read at the two times the run passed that month, before
 *   and after the moment asked for, and joined in between; ahead of its first
 *   pass, joined to the world before at the pace the cold came (`ONSET`).
 *   Started on 1 January it gives the run's own months back (gated).
 *   Longitude is averaged away: inland and coast are not told apart.
 *
 * LIGHT: when the cloud closes over a place is not here: that is the debris front's business.
 */
import { GLOBAL_YEARLY, MAP_BEFORE, MAP_COLDEST, LAND_SHARE } from './climate-runs-data.js';
import { LIGHT_BY_MONTH, GLOBAL_BY_YEAR, RUN_LAND_SHARE, BEFORE, ONSET, MONTHS, TIMES, CHANGE_LAND, CHANGE_SEA } from './soot-run-data.js';
import { DUST, SULFUR, SEASONS, SEASON_MONTHS, SEASON_STEP, RAIN } from './winter-runs-data.js';
import { DARK_THRESHOLD } from './impact-model.js';
import { VOLATILES } from './observations.js';
import { monthAt } from './seasons.js';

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
/** The three winters' names in that figure. */
export const RUN_OF = Object.freeze({ soot: 'tabor-soot', sulfur: 'tabor-sulfate', dust: 'tabor-dust' });
/** The soot study's land and sea cooling as the press quoted it (Bardeen et al. 2017: 50 °F and 20 °F): the run's own output agrees. */
export const QUOTED = Object.freeze({ landK: 28, seaK: 11, verified: 'search' });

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
const ramp = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const rowArea = Array.from({ length: ROWS }, (_, r) => Math.sin((90 - STEP * r) * RAD) - Math.sin((90 - STEP * (r + 1)) * RAD));
/** Belts with no ground of that kind take a straight line between the belts beside them. */
const filled = (v) => v.map((x, r) => { if (x != null) return x; let a = r, b = r; while (a >= 0 && v[a] == null) a--; while (b < ROWS && v[b] == null) b++; return a < 0 ? v[b] : b >= ROWS ? v[a] : v[a] + (v[b] - v[a]) * (r - a) / (b - a); });
const landArea = RUN_LAND_SHARE.map((f, r) => f * rowArea[r]), seaArea = rowArea.map((a, r) => a - landArea[r]);
const areaMean = (v, w) => v.reduce((a, x, r) => a + x * w[r], 0) / w.reduce((a, x) => a + x, 0);
const tenths = (rows) => rows.map((r) => filled(r).map((x) => x / 10)), BEFORE_FILLED = Object.freeze({ land: filled(BEFORE.land), sea: filled(BEFORE.sea) });
/** The soot run by latitude: before, and the change at each of TIMES (months). `share`: of the planet that is land. */
export const ZONES = Object.freeze({ before: BEFORE_FILLED, change: { land: tenths(CHANGE_LAND), sea: tenths(CHANGE_SEA) }, landArea, seaArea, share: landArea.reduce((a, x) => a + x, 0) / 2 });
/** What the year adds, by month, land and sea, belt: the world before (12 months), and each run (SEASON_MONTHS). */
const seasonTable = (b64) => { const raw = atob(b64), n = raw.length / (2 * ROWS), out = { land: [], sea: [] }; for (let m = 0; m < n; m++) for (const [j, k] of [[0, 'land'], [1, 'sea']]) out[k].push(filled(Array.from({ length: ROWS }, (_, r) => { const v = raw.charCodeAt((m * 2 + j) * ROWS + r) << 24 >> 24; return v === -128 ? null : v * SEASON_STEP; }))); return out; };
const SEASON_BEFORE = seasonTable(SEASONS.before);
/**
 * When the chosen winter's own cloud has taken over from the first day's rock and dust (0–1), which are the same whatever stays up afterwards. The
 * soot winter needs none of this: it is dark either way.
 */
export const takesOver = (t) => ramp(86400, 1.5 * 86400, t);
/** Another team's maps (Brugger et al. 2021, sulfur, off the figure): how the coldest year cools land and sea, °C, on the page's own land. */
export const OTHER = (() => { const m = (land) => { let s = 0, w = 0; MAP_BEFORE.forEach((row, r) => row.forEach((x, c) => { const f = land ? LAND_SHARE[r][c] : 1 - LAND_SHARE[r][c]; if (f > 0.6) { s += f * rowArea[r] * (MAP_COLDEST[r][c] - x); w += f * rowArea[r]; } })); return s / w; }; return Object.freeze({ landK: m(true), seaK: m(false) }); })();
/** A row table at a latitude: straight lines between the rows' middles. */
export function atLat(v, latDeg) { const u = Math.max(0, Math.min(ROWS - 1, (90 - latDeg) / STEP - 0.5)), i = Math.min(ROWS - 2, Math.floor(u)); return v[i] + (v[i + 1] - v[i]) * (u - i); }

/** Fall of temperature with height, °C per km (the usual mean; the maps' own land stands at about `refKm`). */
export const LAPSE = Object.freeze({ perKm: 6.5, refKm: 0.4, verified: false });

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

// ── a winter ────────────────────────────────────────────────────────────────
/**
 * DISPLAY: when the story leaves the dust out of the picture (0–1). For the first days and once the sky has nearly cleared the planet is
 * drawn as it would look from space; in between the story looks underneath, or the freezing would happen where nobody can see it.
 */
export const PEEK = Object.freeze({ fromYr: [0.008, 0.03], toYr: [4.8, 5.9], verified: false });

/**
 * One winter: { key, light (by month), onset, land, sea (change in tenths by TIMES and belt), season (its months), … }. What it returns is
 * described by the functions' own comments; `yr` is years after the impact throughout, and 0 or less is the world before.
 */
function makeWinter({ key, name, about, light, onset, land, sea, season, peekTo, green, rain }) {
    const L10 = light.map((x) => Math.log10(x)), darkest = Math.min(...L10), change = key === 'soot' ? ZONES.change : { land: tenths(land), sea: tenths(sea) }, own = seasonTable(season);
    /**
     * Share of normal sunlight that reaches the ground where the cloud is (0–1), planet's mean: the run's months, joined on the
     * logarithm. Its first month is left out (most of that month's light fell before the cloud had closed), and once it is above 1 (a drier, less cloudy world) it is 1.
     */
    function clearing(yr) {
        if (!(yr > 0)) return 0; const u = Math.max(1, yr * 12 - 0.5), i = Math.floor(u); if (i >= L10.length - 1) return 1;
        return Math.min(1, 10 ** (L10[i] + (L10[i + 1] - L10[i]) * (u - i)));
    }
    /** How much of the cloud's hold on the light is gone (0–1): the logarithm of what gets through, against its darkest month. */
    const lifted = (yr) => (yr > 0 ? 1 - Math.log10(clearing(yr)) / darkest : 0);
    /** How far the cold has come in the first six months: a share of the first of TIMES (ONSET). */
    const pace = (k, m) => { const o = onset[k], u = m + 0.5, i = Math.min(6, Math.floor(u)), v = (j) => (j <= 0 ? 0 : j > 6 ? 1 : o[j - 1]); return m <= 0 ? 0 : m < 0.5 ? o[0] * m / 0.5 : v(i) + (v(i + 1) - v(i)) * (u - i); };
    /** Which two of the run's moments, and how far between them; under six months a share of the first (ONSET). */
    function when(yr, k) {
        const m = yr * 12; if (m >= TIMES[TIMES.length - 1]) return [TIMES.length - 1, TIMES.length - 1, 0, 1];
        if (m < TIMES[0]) return [0, 0, 0, pace(k, m)];
        let i = 0; while (TIMES[i + 1] <= m) i++; return [i, i + 1, (m - TIMES[i]) / (TIMES[i + 1] - TIMES[i]), 1];
    }
    let _track = null;
    /** The run as one line for the land, one for the sea and one for the planet, thirty years, with the turning points (null: never that dark). */
    function track() {
        if (_track) return _track;
        const years = 30, dt = 1 / 120, n = years * 120, land = new Float64Array(n + 1), sea = new Float64Array(n + 1), global = new Float64Array(n + 1);
        const line = (k, w) => change[k].map((r) => areaMean(r, w)), Lm = line('land', landArea), Sm = line('sea', seaArea), f = ZONES.share;
        for (let i = 1; i <= n; i++) { const y = i * dt, [a, b, q, s] = when(y, 'land'), [c, d, p, z] = when(y, 'sea'); land[i] = s * (Lm[a] + (Lm[b] - Lm[a]) * q); sea[i] = z * (Sm[c] + (Sm[d] - Sm[c]) * p); global[i] = f * land[i] + (1 - f) * sea[i]; }
        let c = 0; for (let i = 0; i <= n; i++) if (global[i] < global[c]) c = i;
        const back = (k) => { let i = n; while (i > c && global[i] > -k) i--; return (i + 1) * dt; };
        // the last time there is less light than x
        const reach = (x) => { let lo = 8; while (lo > 0.05 && clearing(lo) >= x) lo -= 0.01; if (lo <= 0.05) return null; let hi = lo + 0.01; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (clearing(m) < x) lo = m; else hi = m; } return hi; };
        return (_track = { n, dt, years, land, sea, global, coldestYr: c * dt, coldestK: -global[c], landK: -Math.min(...land), seaK: -Math.min(...sea), lightYr: reach(DARK_THRESHOLD), halfLightYr: reach(0.5), clearYr: reach(0.95), backYr: back(1), nearlyYr: back(2), leastLight: 10 ** darkest });
    }
    /** Change of the yearly-mean temperature, °C: over land, over the sea, and the planet's mean. */
    function changeAt(yr) {
        const r = track(), u = Math.max(0, Math.min(r.n - 1e-9, yr / r.dt)), i = Math.floor(u), q = u - i, g = (v) => v[i] + (v[i + 1] - v[i]) * q;
        return yr > 0 ? { land: g(r.land), sea: g(r.sea), global: g(r.global) } : { land: 0, sea: 0, global: 0 };
    }
    /** Yearly-mean temperature of the air at the ground, °C, at a latitude, on land or sea (0 or less = before). */
    function tempAt(latDeg, land, yr, heightKm = LAPSE.refKm) {
        const k = land ? 'land' : 'sea', up = land ? LAPSE.perKm * (Math.max(0, heightKm) - LAPSE.refKm) : 0, before = atLat(ZONES.before[k], latDeg) - up; if (!(yr > 0)) return before;
        const [a, b, q, s] = when(yr, k), x = atLat(change[k][a], latDeg); return before + s * (q ? x + (atLat(change[k][b], latDeg) - x) * q : x);
    }
    /** What one calendar month (0–11, at its middle) adds to the yearly mean when `m` months have passed since the impact. */
    function monthAdds(k, latDeg, c, m) {
        const at = (j) => atLat(own[k][j], latDeg), first = c + 0.5, usual = () => atLat(SEASON_BEFORE[k][c], latDeg); if (m <= 0) return usual();
        if (m < first) { const s = pace(k, m) / Math.max(1e-6, pace(k, first)); return usual() + (at(c) - usual()) * Math.min(1, s); }
        const u = (m - first) / 12, i = Math.floor(u), last = SEASON_MONTHS - 12 + c; return c + 12 * i >= last ? at(last) : at(c + 12 * i) + (at(c + 12 * (i + 1)) - at(c + 12 * i)) * (u - i);
    }
    /** What the time of year adds to `tempAt`, °C. `month` (0–12): the calendar's, unless told. */
    function seasonAdds(latDeg, land, yr, month = monthAt(yr)) {
        const k = land ? 'land' : 'sea', x = month - 0.5, i = Math.floor(x), f = x - i, c = (i + 12) % 12; return (1 - f) * monthAdds(k, latDeg, c, 12 * yr - f) + f * monthAdds(k, latDeg, (c + 1) % 12, 12 * yr + 1 - f);
    }
    /** Temperature of that month, °C. */
    const monthlyAt = (latDeg, land, yr, heightKm = LAPSE.refKm, month = monthAt(yr)) => tempAt(latDeg, land, yr, heightKm) + seasonAdds(latDeg, land, yr, month);
    /** Share of the land below freezing: on the yearly mean, or that month. */
    function frozenLand(yr, { seasons = false } = {}) { let s = 0, w = 0; for (let la = -89.5; la < 90; la++) { const a = atLat(RUN_LAND_SHARE, la) * Math.cos(la * RAD); w += a; if ((seasons ? monthlyAt(la, true, yr) : tempAt(la, true, yr)) < 0) s += a; } return s / w; }
    /** Rain and snow on land at a place's latitude, mm of water a day (`fall`), what evaporates (`dries`), and `share` of what fell before, over the year around the moment. */
    function rainAt(placeKey, yr) {
        const R = rain[placeKey], [p0, e0] = R.before, [p, e] = R[key], x = monthAt(yr) - 0.5, i = Math.floor(x), f = x - i, usual = (v) => v[(i + 12) % 12] * (1 - f) + v[(i + 1 + 12) % 12] * f, m = 12 * yr;
        const over = (v, v0) => { const a = Math.max(0, Math.floor(m - 6)), b = Math.min(SEASON_MONTHS, Math.max(a + 3, Math.ceil(m + 6))); let s = 0, w = 0; for (let j = Math.min(a, SEASON_MONTHS - 12); j < b; j++) { s += v[j]; w += v0[j % 12]; } return s / w; };
        if (!(yr > 0)) return { fall: usual(p0), dries: usual(e0), share: 1 }; const share = over(p, p0); return { fall: usual(p0) * share, dries: usual(e0) * over(e, e0), share };
    }
    /** DISPLAY: how far the dust is left out of the picture by the story (0–1), see PEEK. */
    const peek = (yr) => (yr > 0 ? ramp(PEEK.fromYr[0], PEEK.fromYr[1], yr) * (1 - ramp(peekTo[0], peekTo[1], yr)) : 0);
    /** INVENTED: how much of the green is gone (0–1), see GREEN. */
    const withered = (yr) => (yr > 0 ? green.dies * ramp(green.diesYr[0], green.diesYr[1], yr) * (1 - green.atMost * ramp(green.backYr[0], green.backYr[1], yr)) : 0);
    /** The table the shader reads: `n` steps of latitude from the south pole, four numbers each (see FROST_GLSL); the yearly means, or that month's. */
    function zoneTable(yr, n = 64, out = new Float32Array(4 * n), { seasons = 0 } = {}) {
        for (let i = 0; i < n; i++) { const la = -90 + 180 * (i + 0.5) / n, a = seasons > 0 ? seasons * seasonAdds(la, true, yr) : 0, b = seasons > 0 ? seasons * seasonAdds(la, false, yr) : 0; out[4 * i] = tempAt(la, true, yr) + a; out[4 * i + 1] = tempAt(la, true, 0); out[4 * i + 2] = tempAt(la, false, yr) + b; out[4 * i + 3] = tempAt(la, false, 0); }
        return out;
    }
    return Object.freeze({ key, name, about, clearing, lifted, track, changeAt, tempAt, seasonAdds, monthlyAt, frozenLand, rainAt, peek, withered, zoneTable });
}
const gt = (row) => Math.round(row.value / 1000).toLocaleString('en-US');
/** Three winters. `about`: what was put in, and what speaks against it (observations.js says how each number was checked). */
export const WINTERS = Object.freeze({
    soot: makeWinter({ key: 'soot', name: 'Soot', about: `Soot from burning forests and burning rock, ${gt(VOLATILES.sootTg)} billion tonnes. Other evidence puts it at ${VOLATILES.sootLowTg.lo / 1000} to ${VOLATILES.sootLowTg.hi / 1000} billion, which would mean a shorter night.`, light: LIGHT_BY_MONTH, onset: ONSET, land: CHANGE_LAND, sea: CHANGE_SEA, season: SEASONS.soot, peekTo: PEEK.toYr, green: { ...GREEN, dies: 1 }, rain: RAIN }),
    sulfur: makeWinter({ key: 'sulfur', name: 'Sulfur', about: `Sulfur from the rock it struck. Recent climate models were given about ${VOLATILES.sulfurModelGt.value} billion tonnes; five sections of rock measured since say ${VOLATILES.sulfurGt.value} ± ${VOLATILES.sulfurGt.sigma}, which would mean a milder winter.`, light: SULFUR.light, onset: SULFUR.onset, land: SULFUR.land, sea: SULFUR.sea, season: SEASONS.sulfur, peekTo: [4.6, 6.2], green: { dies: 0.85, diesYr: [0.3, 1.6], backYr: [5.5, 20], atMost: 0.8 }, rain: RAIN }),
    dust: makeWinter({ key: 'dust', name: 'Dust', about: `Iron-rich dust that condensed from vaporised rock: as much as ${gt(VOLATILES.fineDustTg)} billion tonnes, the most there can have been. In this run the grains clump and fall within months. Another team's grains, the same mass, do not clump, and keep it cold for ten years.`, light: DUST.light, onset: DUST.onset, land: DUST.land, sea: DUST.sea, season: SEASONS.dust, peekTo: [0.8, 1.5], green: { dies: 0.6, diesYr: [0.08, 0.5], backYr: [1.1, 5], atMost: 0.9 }, rain: RAIN }),
});
export const winterOf = (key) => WINTERS[key] ?? WINTERS.soot;
/** The soot winter's functions, by their own names: what the page is told by. */
export const { clearing, lifted, track, changeAt, tempAt, seasonAdds, monthlyAt, frozenLand, rainAt, peek, withered, zoneTable } = WINTERS.soot;
