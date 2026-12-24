// js/exoplanet/habitat.js — where and when a surface could hold liquid water
// in the open, and how much usable light falls there (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-habitat.mjs` checks it.
//
// NOTHING HERE ASSUMES LIFE. It is three physical statements about a place,
// each read from a model the page already runs:
//
//   1. THE LIQUID-WATER WINDOW. The share of the year in which the ground is
//      between freezing and boiling AND is kept moist (rain at least
//      `HAB.moistShare` of what the air could evaporate — the hydrological
//      "humid period" threshold). Temperature through the year is the climate's
//      annual mean plus seasons.js's anomaly; rain through the year is
//      weather.js's; potential evaporation is weather.js's own function at
//      the season's sunlight (ebm.js dailyInsolation). Over the sea the
//      window is simply the share of the year the surface is not frozen.
//      A planet with no year (no tilt, or tidally locked) has one steady
//      state, so a place's window is all of the year or none of it.
//      Each failing moment is charged to ONE cause in a fixed order — too
//      hot, frozen, dry — and the cause that costs a place most time is its
//      `limit`.
//   2. USABLE LIGHT. The photon flux in a wavelength band from a black body at
//      the star's temperature, scaled to the starlight the planet receives.
//      The band is 400–700 nm (what Earth's photosynthesis uses — quoted as a
//      yardstick, not as a claim about what anything would use) and, beside
//      it, 400–1100 nm. A black body is a poor match to a cool star's blue
//      and ultraviolet light; it is at the top of the air, with no clouds.
//   3. WHERE THE LIGHT FALLS. The year's mean sunlight at each place
//      (global mean = 1), and on a locked planet the ground the star never
//      rises over.
//
//      Where there is a year the ground is a BUCKET (Manabe 1969, 15 cm of
//      water): rain fills it, evaporation drains it in proportion to how full
//      it is, snow waits for the thaw, and the ground counts as moist while
//      it is at least `moistShare` full. In a steady state that is exactly
//      the rain ≥ moistShare × demand rule (gated as an identity).
//
// WHAT IT IS NOT: one bucket depth everywhere, no groundwater or rivers
// feeding dry land, no ocean under the ice, no flares. `HAB.verified` is false — the
// moisture threshold and the band edges are written from memory (ledger row
// 52 in EXOPLANET_PLAN.md).

import { WATER, S_EARTH, SIGMA } from './model.js';
import { dailyInsolation, annualInsolation } from './ebm.js';
import { anomalyOfCell } from './seasons.js';
import { potentialEvaporation } from './weather.js';

const H_PLANCK = 6.62607015e-34, C_LIGHT = 2.99792458e8, K_B = 1.380649e-23, N_A = 6.02214076e23;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const HAB = Object.freeze({
    verified: false,
    moistShare: 0.5,                 // moist while rain ≥ this share of potential evaporation
    minRainMPerYr: 0.01,             // … and some rain actually falls
    steps: 24,                       // samples of the year
    soilM: 0.15,                     // water the ground can hold (Manabe's bucket)
    spinUpYears: 3,
    par: Object.freeze([400e-9, 700e-9]),
    wide: Object.freeze([400e-9, 1100e-9]),
    sunTeffK: 5772,
    // class thresholds on the window's share of the year
    yearRound: 0.95, long: 0.5, short: 0.1,
});

// ── light ──────────────────────────────────────────────────────────────────
/** ∫ B_λ·λ^p dλ over [lo, hi] for a black body at T (Simpson in ln λ, so a wide band converges). p = 0 energy, p = 1 photons × hc. */
function planckMoment(T, lo, hi, p, n = 800) {
    const f = u => {
        const l = Math.exp(u), x = H_PLANCK * C_LIGHT / (l * K_B * T);
        return x > 700 ? 0 : 2 * H_PLANCK * C_LIGHT * C_LIGHT / (l ** 5 * Math.expm1(x)) * (p ? l : 1) * l;
    };
    const a = Math.log(lo), h = (Math.log(hi) - a) / n;
    let s = f(a) + f(a + n * h);
    for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2);
    return s * h / 3;
}
/** The share of a black body's energy between two wavelengths (m). */
export function bandEnergyShare(teffK, lo, hi) {
    return Math.PI * planckMoment(teffK, lo, hi, 0) / (SIGMA * teffK ** 4);
}
/**
 * Photon flux (µmol m⁻² s⁻¹) between two wavelengths, facing the star at the
 * top of the air, on a planet receiving `S` times Earth's sunlight from a
 * black body at `teffK`.
 */
export function photonFlux(teffK, S, lo, hi) {
    if (!(teffK > 0) || !(S > 0)) return 0;
    const perWatt = Math.PI * planckMoment(teffK, lo, hi, 1) / (H_PLANCK * C_LIGHT) / (SIGMA * teffK ** 4);   // photons per joule of ALL the star's light
    return S * S_EARTH * perWatt / N_A * 1e6;
}
/** Everything the page prints about the star's usable light at this planet. */
export function lightBudget(teffK, S) {
    if (!(teffK > 0) || !(S > 0)) return null;
    const [a, b] = HAB.par, [c, d] = HAB.wide;
    const par = photonFlux(teffK, S, a, b), wide = photonFlux(teffK, S, c, d);
    const parSun = photonFlux(HAB.sunTeffK, 1, a, b), wideSun = photonFlux(HAB.sunTeffK, 1, c, d);
    return {
        parMicromol: par, wideMicromol: wide,
        parShare: bandEnergyShare(teffK, a, b), parShareSun: bandEnergyShare(HAB.sunTeffK, a, b),
        parVsEarth: par / parSun, wideVsEarth: wide / wideSun, parEarthMicromol: parSun,
    };
}

// ── the classes ────────────────────────────────────────────────────────────
export const LIMITS = Object.freeze([
    { id: 0, key: 'none', name: 'nothing' },
    { id: 1, key: 'cold', name: 'cold (frozen)' },
    { id: 2, key: 'dry', name: 'dryness' },
    { id: 3, key: 'hot', name: 'heat (past boiling)' },
    { id: 4, key: 'nowater', name: 'no water on this world' },
]);
export const HABITATS = Object.freeze([
    { id: 0, key: 'opensea', name: 'Open sea all year' },
    { id: 1, key: 'seasonalice', name: 'Sea, frozen over for part of the year' },
    { id: 2, key: 'icesea', name: 'Sea under ice all year' },
    { id: 3, key: 'yearround', name: 'Land, thawed and moist all year' },
    { id: 4, key: 'long', name: 'Land, thawed and moist most of the year' },
    { id: 5, key: 'short', name: 'Land, thawed and moist for a season' },
    { id: 6, key: 'brief', name: 'Land, thawed and moist only briefly' },
    { id: 7, key: 'frozen', name: 'Land, never thaws' },
    { id: 8, key: 'dry', name: 'Land, never moist' },
    { id: 9, key: 'hot', name: 'Too hot for liquid water' },
    { id: 10, key: 'nowater', name: 'No liquid water' },
]);
const H = Object.fromEntries(HABITATS.map(h => [h.key, h.id]));

/** The class of one place from its window, its limit and whether it is sea. */
export function habitatClass(share, limit, sea) {
    if (limit === 4) return H.nowater;
    if (share <= 0) return limit === 3 ? H.hot : limit === 2 ? H.dry : sea ? H.icesea : H.frozen;
    if (sea) return share >= 0.999 ? H.opensea : H.seasonalice;
    return share >= HAB.yearRound ? H.yearround : share >= HAB.long ? H.long : share >= HAB.short ? H.short : H.brief;
}

/**
 * The habitat fields on the geology grid.
 *
 *   geo      geology.js result { width, height, grid, ocean }
 *   tempAt   annual-mean temperature (lat, lon) → K
 *   wx       weather.js weatherField result (rain, its year)
 *   seasons  seasons.js field or null
 *   S, albedo, pressureBar, mu, boilK, obliquityDeg, locked
 *   yearEarthYears  the planet's year in Earth years (the bucket's clock)
 *   moist: false — the gate's control (temperature alone decides)
 *   soil: false  — the gate's control (no storage: each moment's rain against that moment's demand)
 *
 * Returns Float32 `share` (the window, 0…1), `light` (the year's mean
 * sunlight, global mean 1), Uint8 `limit`, `klass`, `dark`, and `stats`.
 */
export function habitatField({
    geo, tempAt, wx, seasons = null, S = 1, albedo = 0.3, pressureBar = 1, mu = 29, boilK = null,
    obliquityDeg = 0, locked = false, moist = true, soil = true, yearEarthYears = 1,
}) {
    const { width, height, grid } = geo, n = width * height;
    const out = {
        width, height, wet: false, steps: 1,
        share: new Float32Array(n), light: new Float32Array(n), limit: new Uint8Array(n), klass: new Uint8Array(n), dark: new Uint8Array(n), stats: null,
    };
    const wet = !!(wx && wx.active && wx.wet && boilK != null);
    out.wet = wet;
    const year = !locked && seasons?.active ? seasons : null;
    const NS = year ? HAB.steps : 1;
    out.steps = NS;
    const beta = obliquityDeg * Math.PI / 180;
    const Q = S * S_EARTH / 4 * (1 - albedo), fz = WATER.freezeK;
    const lam = [], sinL = [], cos2L = [];
    for (let s = 0; s < NS; s++) { const l = 2 * Math.PI * (s + 0.5) / NS; lam.push(l); sinL.push(Math.sin(l)); cos2L.push(Math.cos(2 * l)); }
    const insNow = new Float64Array(NS), Ts = new Float64Array(NS), rainS = new Float64Array(NS), petS = new Float64Array(NS);
    const dt = yearEarthYears / NS;                                       // rain and evaporation are in m per EARTH year
    const rainOf = (k, s) => Math.max(0, wx.rain[k] + wx.rainS1[k] * sinL[s] + wx.rainC2[k] * cos2L[s]);
    const cnt = [0, 0, 0, 0];
    for (let j = 0; j < height; j++) {
        const lat = grid.lat[j];
        const zonal = locked ? 0 : annualInsolation(lat, obliquityDeg, 72);
        if (!locked) for (let s = 0; s < NS; s++) insNow[s] = year ? 4 * dailyInsolation(lat, Math.asin(Math.sin(beta) * sinL[s])) : zonal;
        for (let i = 0; i < width; i++) {
            const k = j * width + i, lon = grid.lon[i], sea = !!geo.ocean[k];
            const ins = locked ? 4 * Math.max(Math.cos(lat) * Math.cos(lon), 0) : zonal;
            out.light[k] = ins;
            if (!(ins > 1e-6)) out.dark[k] = 1;
            if (!wet) { out.limit[k] = 4; out.klass[k] = H.nowater; continue; }
            const Tm = tempAt(lat, lon);
            cnt[1] = cnt[2] = cnt[3] = 0;
            let ok = 0;
            const bucket = year && !sea && moist && soil;
            for (let s = 0; s < NS; s++) {
                const T = year ? Tm + anomalyOfCell(year, k, lam[s]) : Tm;
                Ts[s] = T;
                if (sea || !moist || T > boilK || T < fz) continue;
                rainS[s] = year ? Math.max(0, wx.rain[k] + wx.rainS1[k] * sinL[s] + wx.rainC2[k] * cos2L[s]) : wx.rain[k];
                petS[s] = potentialEvaporation(T, Q * (locked ? ins : insNow[s]), pressureBar, mu);
            }
            // The ground as a bucket (Manabe 1969): rain fills it, evaporation drains it in
            // proportion to how full it is, snow waits for the thaw. In a steady state it is
            // moist exactly when rain ≥ moistShare × demand, the rule used when there is no year.
            let W = -1, snow = 0;
            for (let y = bucket ? HAB.spinUpYears - 1 : 0; y >= 0; y--) for (let s = 0; s < NS; s++) {
                const T = Ts[s], last = y === 0;
                if (T > boilK) { if (W > 0) W = 0; snow = 0; if (last) cnt[3]++; continue; }
                if (T < fz) { if (bucket) snow += rainOf(k, s) * dt; if (last) cnt[1]++; continue; }
                if (sea || !moist) { if (last) ok++; continue; }
                let wetNow;
                if (bucket) {
                    const P = rainS[s], E = petS[s];
                    const Weq = E > 0 ? Math.min(HAB.soilM, P * HAB.soilM / E) : HAB.soilM;
                    if (W < 0) W = Weq;                                    // the first thawed moment starts in balance, not empty
                    W = Math.min(HAB.soilM, W + snow); snow = 0;
                    W = E > 0 ? Weq + (W - Weq) * Math.exp(-E * dt / HAB.soilM) : Math.min(HAB.soilM, W + P * dt);
                    wetNow = W >= HAB.moistShare * HAB.soilM * (1 - 1e-9);
                } else wetNow = rainS[s] >= HAB.minRainMPerYr && rainS[s] >= HAB.moistShare * petS[s];
                if (last) { if (wetNow) ok++; else cnt[2]++; }
            }
            const share = ok / NS;
            out.share[k] = share;
            const lim = ok === NS ? 0 : (cnt[3] >= cnt[1] && cnt[3] >= cnt[2] ? 3 : cnt[1] >= cnt[2] ? 1 : 2);
            out.limit[k] = lim;
            out.klass[k] = habitatClass(share, lim, sea);
        }
    }
    out.stats = habitatStats(out, geo);
    return out;
}

function habitatStats(f, geo) {
    const { width, height, grid } = geo;
    const area = new Float64Array(HABITATS.length), lost = [0, 0, 0, 0, 0];
    let landA = 0, seaA = 0, landWin = 0, seaWin = 0, darkA = 0, litWin = 0, all = 0;
    const nb = 36, bandWin = new Float64Array(nb), bandLand = new Float64Array(nb);
    for (let j = 0; j < height; j++) {
        const a = grid.area[j], b = Math.min(nb - 1, Math.floor(j * nb / height));
        for (let i = 0; i < width; i++) {
            const k = j * width + i, sh = f.share[k];
            area[f.klass[k]] += a; all += a;
            if (f.dark[k]) darkA += a;
            if (geo.ocean[k]) { seaA += a; seaWin += sh * a; } else {
                landA += a; landWin += sh * a; bandWin[b] += sh * a; bandLand[b] += a;
                lost[f.limit[k]] += (1 - sh) * a;
                if (sh > 0 && !f.dark[k]) litWin += a;
            }
        }
    }
    const profile = [];
    for (let b = 0; b < nb; b++) profile.push({ latDeg: 90 - (b + 0.5) * 180 / nb, share: bandLand[b] > 0 ? bandWin[b] / bandLand[b] : null });
    const lostAll = lost[1] + lost[2] + lost[3] + lost[4];
    return {
        landShare: all > 0 ? landA / all : 0, seaShare: all > 0 ? seaA / all : 0,
        classArea: Array.from(area, v => (all > 0 ? v / all : 0)),          // shares of the whole surface
        landWindow: landA > 0 ? landWin / landA : null,                      // mean share of the year, over the land
        seaOpen: seaA > 0 ? seaWin / seaA : null,                            // mean ice-free share of the year, over the sea
        landEverMoist: landA > 0 ? litWin / landA : null,                    // land with any window that the star also lights
        darkShare: all > 0 ? darkA / all : 0,
        // of the land's time OUTSIDE the window, what took it
        lostTo: lostAll > 0 ? { cold: lost[1] / lostAll, dry: lost[2] / lostAll, hot: lost[3] / lostAll, nowater: lost[4] / lostAll } : null,
        profile,
    };
}

/** Everything the page prints about one place (nearest cell). */
export function habitatAt(f, lat, lon) {
    if (!f) return null;
    const j = clamp(Math.floor((Math.PI / 2 - lat) / Math.PI * f.height), 0, f.height - 1);
    let i = Math.floor((lon + Math.PI) / (2 * Math.PI) * f.width) % f.width; if (i < 0) i += f.width;
    const k = j * f.width + i;
    return { share: f.share[k], limit: LIMITS[f.limit[k]], klass: HABITATS[f.klass[k]], light: f.light[k], dark: !!f.dark[k] };
}

// ── what the renderer reads ────────────────────────────────────────────────
// The window is ONE hue, light → dark (more of the year = darker). A place
// with no window at all is coloured by what keeps it shut; those colours and
// the ramp's hue are the dark steps of the reference categorical palette's
// first three slots, which pass its all-pairs colour-vision check together.
const hex = h => Object.freeze([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255));
export const WINDOW_RAMP = Object.freeze(['#c9f2e8', '#9be5d3', '#63d3bb', '#22bd9f', '#00a888', '#008a70', '#006b57'].map(hex));
export const LIMIT_COLOURS = Object.freeze({ cold: hex('#338ced'), dry: hex('#e76624'), hot: hex('#d9d9d9'), nowater: hex('#5a5a5a') });
export const SEA_COLOURS = Object.freeze({ open: hex('#12283f'), ice: hex('#b9c7d6') });
export const NIGHT_DIM = 0.45;
export function windowColour(u) {
    const m = WINDOW_RAMP.length - 1, x = clamp(u, 0, 1) * m, i = Math.min(Math.floor(x), m - 1), t = x - i;
    return WINDOW_RAMP[i].map((v, c) => v + (WINDOW_RAMP[i + 1][c] - v) * t);
}
/** The map colour of a place (sRGB 0…1): the ONE rule the shader mirrors. */
export function habitatColour(share, limitId, sea, dark = false) {
    let c;
    if (limitId === 4) c = LIMIT_COLOURS.nowater;
    else if (sea) c = limitId === 3 && share <= 0 ? LIMIT_COLOURS.hot : SEA_COLOURS.ice.map((v, q) => v + (SEA_COLOURS.open[q] - v) * clamp(share, 0, 1));
    else if (share <= 0) c = limitId === 3 ? LIMIT_COLOURS.hot : limitId === 2 ? LIMIT_COLOURS.dry : LIMIT_COLOURS.cold;
    else c = windowColour(share);
    return dark ? c.map(v => v * NIGHT_DIM) : c.slice();
}
const v3 = c => `vec3(${c.map(v => v.toFixed(4)).join(', ')})`;
/** The same rule for the shader, generated from the tables above. `zero` is 1 where the cell's window is exactly none. */
export const HABITAT_GLSL = `
vec3 windowRamp(float u) {
  float x = clamp(u, 0.0, 1.0) * ${(WINDOW_RAMP.length - 1).toFixed(1)};
  vec3 c = ${v3(WINDOW_RAMP[0])};
${WINDOW_RAMP.slice(1).map((s, i) => `  c = mix(c, ${v3(s)}, clamp(x - ${i.toFixed(1)}, 0.0, 1.0));`).join('\n')}
  return c;
}
vec3 habitatColour(float share, float limitId, float sea, float zero, float dark) {
  vec3 c;
  if (limitId > 3.5) c = ${v3(LIMIT_COLOURS.nowater)};
  else if (sea > 0.5) c = (limitId > 2.5 && zero > 0.5) ? ${v3(LIMIT_COLOURS.hot)} : mix(${v3(SEA_COLOURS.ice)}, ${v3(SEA_COLOURS.open)}, clamp(share, 0.0, 1.0));
  else if (zero > 0.5) c = limitId > 2.5 ? ${v3(LIMIT_COLOURS.hot)} : (limitId > 1.5 ? ${v3(LIMIT_COLOURS.dry)} : ${v3(LIMIT_COLOURS.cold)});
  else c = windowRamp(share);
  return dark > 0.5 ? c * ${NIGHT_DIM.toFixed(4)} : c;
}`;

/** One Uint8 RGBA texture, row 0 = north: (window × 255, limit id, sea 0/255, dark 0/255). */
export function habitatTexture(f, geo) {
    const n = f.width * f.height, data = new Uint8Array(4 * n);
    for (let k = 0; k < n; k++) {
        const sh = f.share[k];
        data[4 * k] = sh > 0 ? Math.max(1, Math.round(sh * 255)) : 0;      // a real window never rounds to none
        data[4 * k + 1] = f.limit[k]; data[4 * k + 2] = geo.ocean[k] ? 255 : 0; data[4 * k + 3] = f.dark[k] ? 255 : 0;
    }
    return { data, width: f.width, height: f.height };
}
