// js/exoplanet/biomes.js — A WHAT-IF: the biomes this planet's climate would
// carry IF it had land life like Earth's (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-biomes.mjs` checks it.
//
// THIS IS NOT A PREDICTION OF LIFE. No life has been found anywhere but
// Earth, and nothing here says any exists. It answers one conditional
// question — "if plants like Earth's grew here, what would the climate let
// them do?" — by reading Earth's own empirical rules against the modelled
// climate. It is OFF by default on the page, switched on by the reader, and
// everything it produces is badged what-if.
//
//   1. BIOME CLASS. Köppen's thermal lines on the warmest and coldest months
//      (seasons.js; a planet with no year has one temperature) and UNEP's
//      aridity classes (weather.js): permanent frost when the warmest month
//      is below 0 °C, tundra below 10 °C (the tree line), desert / grassland
//      by aridity, then tropical (coldest month ≥ 18 °C), boreal (coldest
//      < −3 °C) or temperate. Above `tooHotC` in the warmest month nothing
//      Earth-like photosynthesises.
//   2. PRODUCTIVITY. The Miami model (Lieth 1975): net primary production is
//      the smaller of a temperature curve and a rainfall curve fitted to
//      Earth's vegetation, both saturating at 3000 g of dry matter per m² a
//      year. Where habitat.js finds the ground never thawed and moist, it is
//      zero. LIGHT: Earth's fits already contain Earth's sunlight, so the
//      result is scaled by this star's usable photons relative to Earth's,
//      never above 1 (habitat.js lightBudget — production is proportional to
//      absorbed light when light is what is short; more light than Earth's
//      does not help where water or warmth is the limit). The reader chooses
//      whether the pigments stop at 700 nm, as Earth's do, or reach 1100 nm.
//   3. FOLIAGE COLOUR. A drawn guess: green under a Sun-like star, darker
//      toward black under cooler stars (pigments would need to absorb more of
//      a redder, scarcer light — after Kiang et al. 2007), bluer under hotter
//      ones. It is DISPLAY, not a result.
//
// `BIO.verified` is false: every coefficient is written from memory (ledger
// row 53 in EXOPLANET_PLAN.md).

import { WATER } from './model.js';
import { yearExtremes } from './seasons.js';
import { WX } from './weather.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const C0 = WATER.freezeK;

export const BIO = Object.freeze({
    verified: false,
    whatIf: true,
    // Miami model (Lieth 1975), g dry matter m⁻² yr⁻¹
    nppMax: 3000, tA: 1.315, tB: 0.119, pK: 0.000664,
    // Köppen thermal lines (°C)
    frostC: 0, treeLineC: 10, tropicalC: 18, borealC: -3,
    tooHotC: 50,                    // warmest month above this: no Earth-like photosynthesis
    earthLandNpp: 800,              // g m⁻² yr⁻¹, Earth's land mean (≈120 Pg of dry matter over 149 M km²) — a check
    bands: Object.freeze(['par', 'wide']),
});

/** Miami model: NPP (g dry matter m⁻² yr⁻¹) from the annual-mean temperature (°C) and rain (mm a year). */
export function miamiNpp(tC, rainMm) {
    const byT = BIO.nppMax / (1 + Math.exp(BIO.tA - BIO.tB * tC));
    const byP = BIO.nppMax * (1 - Math.exp(-BIO.pK * Math.max(rainMm, 0)));
    return { npp: Math.min(byT, byP), byT, byP, limit: byT <= byP ? 'warmth' : 'water' };
}

export const BIOMES = Object.freeze([
    { id: 0, key: 'sea', name: 'Sea' },
    { id: 1, key: 'frost', name: 'Permanent frost (no growth)' },
    { id: 2, key: 'tundra', name: 'Tundra' },
    { id: 3, key: 'desert', name: 'Desert' },
    { id: 4, key: 'grass', name: 'Grassland and steppe' },
    { id: 5, key: 'savanna', name: 'Savanna and dry woodland' },
    { id: 6, key: 'tropical', name: 'Tropical forest' },
    { id: 7, key: 'woodland', name: 'Temperate woodland and scrub' },
    { id: 8, key: 'temperate', name: 'Temperate forest' },
    { id: 9, key: 'boreal', name: 'Boreal forest' },
    { id: 10, key: 'toohot', name: 'Too hot for Earth-like plants' },
    { id: 11, key: 'barren', name: 'Barren (no liquid water)' },
    { id: 12, key: 'dark', name: 'No starlight' },
]);
const B = Object.fromEntries(BIOMES.map(b => [b.key, b.id]));

/**
 * The class of one piece of land.
 *   warmC, coldC   warmest and coldest month (°C)
 *   aridity        rain ÷ potential evaporation
 *   open           habitat.js: is it ever thawed and moist? (false ⇒ frost, desert or barren by `limit`)
 *   limit          habitat.js limit id when never open (1 cold, 2 dry, 3 hot, 4 no water)
 *   dark           the star never rises
 */
export function biomeClass({ warmC, coldC, aridity, open = true, limit = 0, dark = false }) {
    if (limit === 4) return B.barren;
    if (dark) return B.dark;
    if (warmC > BIO.tooHotC || (!open && limit === 3)) return B.toohot;
    if (warmC < BIO.frostC || (!open && limit === 1)) return B.frost;
    if (warmC < BIO.treeLineC) return B.tundra;
    const A = WX.aridity;
    if (aridity < A.arid || (!open && limit === 2)) return B.desert;
    if (aridity < A.semiArid) return B.grass;
    const humid = aridity >= A.subHumid;
    if (coldC >= BIO.tropicalC) return humid ? B.tropical : B.savanna;
    if (coldC < BIO.borealC) return humid ? B.boreal : B.woodland;
    return humid ? B.temperate : B.woodland;
}

/**
 * The what-if fields on the geology grid.
 *
 *   geo, tempAt     as everywhere
 *   wx              weather.js field (rain, aridity)
 *   hab             habitat.js field (window, limit, dark)
 *   seasons         seasons.js field or null
 *   lightVsEarth    usable photons relative to Earth's (habitat.js lightBudget, the reader's band)
 *
 * Returns Uint8 `klass`, Float32 `npp` (g m⁻² yr⁻¹) and `stats`.
 */
export function biomeField({ geo, tempAt, wx, hab, seasons = null, lightVsEarth = 1 }) {
    const { width, height, grid } = geo, n = width * height;
    const out = { width, height, klass: new Uint8Array(n), npp: new Float32Array(n), lightFactor: clamp(lightVsEarth, 0, 1), stats: null };
    const year = seasons?.active ? seasons : null;
    const lf = out.lightFactor;
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i;
        if (geo.ocean[k]) { out.klass[k] = B.sea; continue; }
        const Tm = tempAt(grid.lat[j], grid.lon[i]);
        const x = year ? yearExtremes(year, k) : { hi: 0, lo: 0 };
        const open = hab.share[k] > 0, wet = !!(wx && wx.active && wx.wet);
        const c = biomeClass({ warmC: Tm + x.hi - C0, coldC: Tm + x.lo - C0, aridity: wet ? wx.aridity[k] : 0, open, limit: open ? 0 : hab.limit[k], dark: !!hab.dark[k] });
        out.klass[k] = c;
        if (open && wet && c !== B.frost && c !== B.toohot && c !== B.barren && c !== B.dark) out.npp[k] = miamiNpp(Tm - C0, wx.rain[k] * 1000).npp * lf;
    }
    out.stats = biomeStats(out, geo);
    return out;
}

function biomeStats(f, geo) {
    const { width, height, grid } = geo, area = new Float64Array(BIOMES.length);
    let landA = 0, nppSum = 0, growA = 0, best = null;
    for (let j = 0; j < height; j++) {
        const a = grid.area[j];
        for (let i = 0; i < width; i++) {
            const k = j * width + i;
            if (geo.ocean[k]) continue;
            landA += a; area[f.klass[k]] += a; nppSum += f.npp[k] * a;
            if (f.npp[k] > 0) growA += a;
            if (!best || f.npp[k] > best.npp) best = { npp: f.npp[k], lat: grid.lat[j], lon: grid.lon[i], klass: f.klass[k] };
        }
    }
    return {
        landShareBy: Array.from(area, v => (landA > 0 ? v / landA : 0)),     // shares of the LAND
        landNpp: landA > 0 ? nppSum / landA : null,                           // g m⁻² yr⁻¹, mean over all land
        vsEarth: landA > 0 ? nppSum / landA / BIO.earthLandNpp : null,
        growingShare: landA > 0 ? growA / landA : null,                       // land that grows anything
        best: best && best.npp > 0 ? best : null,
        hasLand: landA > 0,
    };
}

/** What the page prints about one place (nearest cell). */
export function biomeAt(f, lat, lon) {
    if (!f) return null;
    const j = clamp(Math.floor((Math.PI / 2 - lat) / Math.PI * f.height), 0, f.height - 1);
    let i = Math.floor((lon + Math.PI) / (2 * Math.PI) * f.width) % f.width; if (i < 0) i += f.width;
    const k = j * f.width + i;
    return { biome: BIOMES[f.klass[k]], npp: f.npp[k] };
}

// ── what the renderer reads ────────────────────────────────────────────────
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
/** The drawn foliage colour by the star's temperature — DISPLAY, a guess (see the header). sRGB 0…1. */
export const FOLIAGE = Object.freeze([
    { teffK: 2600, colour: hex('#141016') },
    { teffK: 3600, colour: hex('#241a1c') },
    { teffK: 4600, colour: hex('#2c3a1c') },
    { teffK: 5772, colour: hex('#2f5a22') },
    { teffK: 7200, colour: hex('#235e5c') },
]);
export function foliageColour(teffK) {
    const t = clamp(teffK || 5772, FOLIAGE[0].teffK, FOLIAGE[FOLIAGE.length - 1].teffK);
    let i = 0; while (i < FOLIAGE.length - 2 && t > FOLIAGE[i + 1].teffK) i++;
    const a = FOLIAGE[i], b = FOLIAGE[i + 1], u = (t - a.teffK) / (b.teffK - a.teffK);
    return a.colour.map((v, q) => v + (b.colour[q] - v) * u);
}
/** How much of the ground the foliage covers, from the productivity: a DISPLAY mapping. */
export const COVER = Object.freeze({ fullNpp: 1400, max: 0.9 });
export const coverOf = npp => COVER.max * (1 - Math.exp(-2.2 * Math.max(npp, 0) / COVER.fullNpp));

/** One Uint8 RGBA texture, row 0 = north: (cover × 255, biome id, 0, 255). */
export function biomeTexture(f) {
    const n = f.width * f.height, data = new Uint8Array(4 * n);
    for (let k = 0; k < n; k++) { data[4 * k] = Math.round(coverOf(f.npp[k]) * 255); data[4 * k + 1] = f.klass[k]; data[4 * k + 3] = 255; }
    return { data, width: f.width, height: f.height };
}
