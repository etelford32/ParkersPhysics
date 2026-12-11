// js/exoplanet/impacts.js — F4: late impacts through a planet's history (PURE).
//
// What it does. From the moment the magma ocean freezes, impactors keep
// arriving. This kernel draws a SEEDED bombardment for one planet and works
// out what each large impact does. It invents no flux and no scaling law of
// its own:
//
//   * HOW MANY: the lunar crater chronology the Moon page already gates
//     (js/moon-craters.js `chronologyN1`, Neukum 2001 — imported, never
//     copied), read as "craters ≥ 1 km per km² since the system formed",
//     with time measured from THIS system's birth (T_lunar = 4.57 Gyr − t).
//     Before ~4.1 Ga the fit is an EXTRAPOLATION past the oldest dated lunar
//     sample, and after 4.57 Gyr it is held at its present-day slope.
//   * HOW BIG: the Neukum production function (`neukumProductionPerKm2`,
//     valid to 300 km) to `NPF_EXTEND_KM`, continued as a power law with the
//     function's OWN local slope there, up to the largest lunar basin
//     (`LARGEST_LUNAR_KM`, South Pole–Aitken).
//   * MOON → PLANET: each lunar crater is turned back into the impactor that
//     made it, and that impactor hits the planet, through the Chicxulub page's
//     π-group scaling (js/chicxulub/impact-model.js `transientDiameter`,
//     `finalDiameter`, `transientFromFinal`, `impactorMass`, `kineticEnergy` —
//     imported). The simple-to-complex diameter goes as 1/g, applied EXACTLY:
//     final(k·x) = k·final(x) when D_c is scaled by k (`finalOnBody`).
//   * PER AREA: gravitational focusing, (1 + v_esc²/v∞²), relative to the Moon
//     — with the Solar System's v∞ this reproduces the Earth/Moon rate ratio
//     of ~1.4 (gated).
//   * THE OCEAN: a fraction `F_VAPOUR` of the impact's energy goes into
//     heating and boiling water; the depth boiled is capped by the water
//     there; it rains back out at the rate the steam atmosphere can lose heat
//     — the Simpson–Nakajima limit minus the absorbed sunlight (steam.js
//     `excessW`, the same limit the history's runaway uses). Above the
//     runaway limit it does not rain out at all.
//
// ASSUMED (disclosed on the page): another star's debris is unknown, so the
// Solar System's bombardment, as the Moon recorded it, is applied per unit
// area to every planet; the impactors' speed at infinity scales with the
// planet's orbital speed; impact angles follow sin 2θ; craters on the relief
// fade with a survival time that depends on plates and water (`SURVIVAL`).
// NOT modelled: water or CO₂ DELIVERED by the impactors, atmosphere eroded by
// them (both are counted where cheap and printed as "not added").

import { chronologyN1, neukumProductionPerKm2, SIMPLE_COMPLEX_TRANSITION_KM, freshDepthKm, freshRimHeightKm } from '../moon-craters.js';
import { transientDiameter, finalDiameter, transientFromFinal, impactorMass, kineticEnergy, SCALING, G0 } from '../chicxulub/impact-model.js';
import { excessW } from './steam.js';
import { rng } from './geology.js';

export const SOLAR_SYSTEM_AGE_MYR = 4570;
export const MOON = Object.freeze({ g: 1.62, vEscKms: 2.38, radiusKm: 1737.4 });
export const V_INF_1AU_KMS = 17;            // the Solar System's impactors at 1 AU (assumed; gives ~20 km/s at Earth)
export const V_ORB_1AU_KMS = 29.78;
export const IMPACTOR_DENSITY = 2500;       // kg m⁻³ — a rocky/carbonaceous mix (assumed)
export const NPF_EXTEND_KM = 200;           // the production function is continued past here by its own slope
export const LARGEST_LUNAR_KM = 2500;       // South Pole–Aitken: nothing bigger is drawn
export const LIST_MIN_LUNAR_KM = 300;       // impacts at least this big (as a lunar crater) are listed one by one
export const COUNT_MIN_LUNAR_KM = 100;      // smaller than that down to this: counted, not listed
export const F_VAPOUR = 0.25;               // share of the impact energy that heats and boils water (assumed)
export const WATER = Object.freeze({ rho: 1000, cp: 4186, latent: 2.257e6, dT: 85 });
export const SURVIVAL = Object.freeze({ mobileWet: 200, stagnantWet: 1000, dry: 4000, verified: false,
    basis: 'crater survival e-folding times in Myr: recycled by plates and eroded by water fastest; a dry stagnant lid keeps them (cf. the Moon, Mars) — assumed' });
const YEAR_S = 365.25 * 86400;

export const SOURCES = [
    { what: 'lunar chronology N(≥1 km), Neukum 2001 (via js/moon-craters.js)', verified: false, note: 'gated on the Moon page as a transcription; not re-checked here' },
    { what: 'Earth/Moon impact-rate ratio ~1.4 from focusing with v∞ ≈ 17 km/s', verified: false },
    { what: 'ocean-vaporising impacts: ~25 % of the energy into the water (Sleep et al. 1989 scale)', verified: false },
    { what: 'crater survival times (SURVIVAL)', verified: false },
];

// ── 1. The flux ──────────────────────────────────────────────────────────────
// the present-day slope of the chronology, per Gyr (its constant term, read off the function)
const RATE_NOW_PER_GYR = (chronologyN1(1e-6) - chronologyN1(0)) / 1e-6;

/** Craters ≥ 1 km per km² (lunar-equivalent, Moon-like target) accumulated from the system's birth to t (Myr). */
export function cumulativeN1(tMyr) {
    const t = Math.max(0, tMyr);
    const T0 = SOLAR_SYSTEM_AGE_MYR / 1000;
    if (t <= SOLAR_SYSTEM_AGE_MYR) return chronologyN1(T0) - chronologyN1(T0 - t / 1000);
    return chronologyN1(T0) + RATE_NOW_PER_GYR * (t - SOLAR_SYSTEM_AGE_MYR) / 1000;
}

// ── 2. The sizes ────────────────────────────────────────────────────────────
const NPF1 = neukumProductionPerKm2(1);
const SLOPE_EXT = Math.log(neukumProductionPerKm2(NPF_EXTEND_KM * 1.001) / neukumProductionPerKm2(NPF_EXTEND_KM)) / Math.log(1.001);
/** N(≥D)/N(≥1 km) for lunar craters: the production function, continued by its own slope, cut at the largest basin. */
export function sizeFraction(dKm) {
    if (dKm >= LARGEST_LUNAR_KM) return 0;
    if (dKm <= NPF_EXTEND_KM) return neukumProductionPerKm2(dKm) / NPF1;
    const cut = (LARGEST_LUNAR_KM / NPF_EXTEND_KM) ** SLOPE_EXT;
    return neukumProductionPerKm2(NPF_EXTEND_KM) / NPF1 * (((dKm / NPF_EXTEND_KM) ** SLOPE_EXT) - cut) / (1 - cut);
}
export const EXTENSION_SLOPE = SLOPE_EXT;

/** Inverse: the lunar crater diameter (km) with N(≥D)/N(≥dLo) = u, between dLo and the largest basin. */
export function sizeForFraction(u, dLo) {
    const target = u * sizeFraction(dLo);
    let lo = Math.log(dLo), hi = Math.log(LARGEST_LUNAR_KM);
    for (let i = 0; i < 60; i++) { const m = 0.5 * (lo + hi); if (sizeFraction(Math.exp(m)) > target) lo = m; else hi = m; }
    return Math.exp(0.5 * (lo + hi));
}

// ── 3. Moon → impactor → planet ─────────────────────────────────────────────
/** Final crater on a body with surface gravity g: D_c scales as 1/g, exactly (final(k·x) = k·final(x)). */
export function finalOnBody(transientM, g, dcKm) {
    const k = dcKm / SCALING.simpleToComplexKm;
    return k * finalDiameter(transientM / k);
}
export function transientOnBody(finalM, g, dcKm) {
    const k = dcKm / SCALING.simpleToComplexKm;
    return k * transientFromFinal(finalM / k);
}
/**
 * The simple-to-complex diameter (km) on a PLANET of gravity g: Earth's
 * (the Chicxulub page's `simpleToComplexKm`) by 1/g, so on Earth the craters
 * here are the Chicxulub page's exactly. The Moon keeps its own measured
 * ~15 km (moon-craters.js) — the 1/g law between the two anchors is only
 * approximate (it would give the Moon 19 km), which is why each body keeps
 * the value its own page uses.
 */
export function complexOnsetKm(g) { return SCALING.simpleToComplexKm * G0 / g; }

/** The impactor (diameter m) that makes a lunar crater of final diameter dKm at speed v (m/s) and angle θ. */
export function impactorForLunarCrater(dKm, vMs, angleDeg) {
    const tc = transientOnBody(dKm * 1000, MOON.g, SIMPLE_COMPLEX_TRANSITION_KM);
    const one = transientDiameter({ diameterM: 1, speed: vMs, angleDeg, density: IMPACTOR_DENSITY, g: MOON.g });
    return (tc / one) ** (1 / SCALING.expL);
}

/** The planet's encounter speeds: v∞ (scaled by orbital speed) and the speed at the ground. */
export function encounter({ aAU, starMassSun, gravity, radiusEarth }) {
    const vOrb = V_ORB_1AU_KMS * Math.sqrt(starMassSun / aAU);
    const vInf = V_INF_1AU_KMS * vOrb / V_ORB_1AU_KMS;
    const R = radiusEarth * 6371e3;
    const vEsc = Math.sqrt(2 * gravity * R) / 1000;
    return { vInfKms: vInf, vEscKms: vEsc, vImpactKms: Math.hypot(vInf, vEsc), vOrbKms: vOrb };
}

/** Impacts per km² on the planet relative to the Moon at 1 AU (gravitational focusing). */
export function focusingRatio(vInfKms, vEscKms) {
    const moon = 1 + (MOON.vEscKms / V_INF_1AU_KMS) ** 2;
    return (1 + (vEscKms / vInfKms) ** 2) / moon;
}

/** The ocean depth (m) one impact of energy E (J) can boil on a planet of radius R (m). */
export function boiledDepthM(energyJ, radiusM) {
    const A = 4 * Math.PI * radiusM * radiusM;
    return F_VAPOUR * energyJ / (WATER.rho * A * (WATER.cp * WATER.dT + WATER.latent));
}

/** Years for a boiled layer to rain back out: its latent heat over what the steam can radiate beyond the sunlight. */
export function rainOutYears(boiledM, S, runawayS) {
    const net = -excessW(S, runawayS);                 // W m⁻² lost when below the runaway limit
    if (!(net > 0)) return Infinity;
    return WATER.rho * boiledM * WATER.latent / net / YEAR_S;
}

// ── 4. The bombardment ──────────────────────────────────────────────────────
function poisson(lambda, rand) {
    if (!(lambda > 0)) return 0;
    if (lambda > 30) {                                 // normal approximation (Box–Muller), never negative
        const z = Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-300))) * Math.cos(2 * Math.PI * rand());
        return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * z));
    }
    let k = 0, p = Math.exp(-lambda), s = p; const u = rand();
    while (u > s && k < 1000) { k++; p *= lambda / k; s += p; }
    return k;
}

/**
 * The seeded bombardment from tStart to tEnd (Myr since the system formed).
 *   planet: { aAU, starMassSun, gravity, radiusEarth }
 *   steps:  the history's time steps (a sorted array); counts are kept per interval
 *   waterAt(t) → surface water (m GEL), sAt(t) → starlight (× Earth), runawayS
 * Returns { listed: [...impact], counts: [{ t0, t1, expected, n }], expectedListed, enc, focus }.
 */
export function bombardment({ seed = 1, planet, tStart, tEnd, steps = null, waterAt = () => 0, sAt = () => 1, runawayS = Infinity }) {
    const rand = rng(seed + 0.731);
    const enc = encounter(planet);
    const focus = focusingRatio(enc.vInfKms, enc.vEscKms);
    const R = planet.radiusEarth * 6371e3;
    const areaKm2 = 4 * Math.PI * (R / 1000) ** 2;
    const perN1 = areaKm2 * focus;                     // impacts ≥ 1 km lunar-equivalent per unit of N1
    const fList = sizeFraction(LIST_MIN_LUNAR_KM), fCount = sizeFraction(COUNT_MIN_LUNAR_KM);
    const edges = (steps && steps.length ? steps : [tStart, tEnd]).filter(t => t >= tStart && t <= tEnd);
    if (!edges.length || edges[0] > tStart) edges.unshift(tStart);
    if (edges[edges.length - 1] < tEnd) edges.push(tEnd);
    const vMoon = Math.hypot(V_INF_1AU_KMS, MOON.vEscKms) * 1000;
    const dcP = complexOnsetKm(planet.gravity);
    const listed = [], counts = [];
    let expectedListed = 0;
    for (let i = 0; i + 1 < edges.length; i++) {
        const t0 = edges[i], t1 = edges[i + 1];
        const dN1 = cumulativeN1(t1) - cumulativeN1(t0);
        const lamList = dN1 * perN1 * fList, lamSmall = dN1 * perN1 * (fCount - fList);
        expectedListed += lamList;
        const nList = poisson(lamList, rand), nSmall = poisson(lamSmall, rand);
        counts.push({ t0, t1, expected: lamList + lamSmall, n: nList + nSmall, nListed: nList });
        for (let j = 0; j < nList; j++) {
            // when: the rate rises steeply toward the past, so draw it from the cumulative curve in the interval
            const uT = rand(), target = cumulativeN1(t0) + uT * dN1;
            let a = t0, b = t1;
            for (let s = 0; s < 50; s++) { const m = 0.5 * (a + b); if (cumulativeN1(m) < target) a = m; else b = m; }
            const tMyr = 0.5 * (a + b);
            const lunarKm = sizeForFraction(rand(), LIST_MIN_LUNAR_KM);
            const angleDeg = Math.asin(Math.sqrt(rand())) * 180 / Math.PI;   // P ∝ sin 2θ
            const lat = Math.asin(2 * rand() - 1), lon = (rand() * 2 - 1) * Math.PI;
            const dImp = impactorForLunarCrater(lunarKm, vMoon, angleDeg);
            const v = enc.vImpactKms * 1000;
            const tc = transientDiameter({ diameterM: dImp, speed: v, angleDeg, density: IMPACTOR_DENSITY, g: planet.gravity });
            const craterKm = finalOnBody(tc, planet.gravity, dcP) / 1000;
            const mass = impactorMass(dImp, IMPACTOR_DENSITY), energyJ = kineticEnergy(mass, v);
            const gel = Math.max(0, waterAt(tMyr) || 0);
            const boiledM = Math.min(gel, boiledDepthM(energyJ, R));
            listed.push({
                tMyr, lat, lon, angleDeg, lunarKm, impactorKm: dImp / 1000, speedKms: v / 1000, massKg: mass, energyJ, craterKm,
                boiledM, boiledAll: gel > 0 && boiledM >= gel - 1e-9, rainYears: boiledM > 0 ? rainOutYears(boiledM, sAt(tMyr), runawayS) : 0,
            });
        }
    }
    listed.sort((p, q) => p.tMyr - q.tMyr);
    return { listed, counts, expectedListed, enc, focus, areaKm2 };
}

// ── 5. Craters on the relief ────────────────────────────────────────────────
/** The survival e-folding time (Myr) of a crater on this kind of world. */
export function survivalMyr({ regime, wet }) {
    if (!wet) return SURVIVAL.dry;
    return regime === 'mobile' ? SURVIVAL.mobileWet : SURVIVAL.stagnantWet;
}

/**
 * A crater's fresh depth and rim on a planet of gravity g (km), from the lunar
 * Pike laws in GRAVITY-SCALED form: depth(D, g) = (g_M/g)·depth_M(D·g/g_M).
 */
export function craterShapeKm(dKm, g) {
    const s = g / MOON.g, dm = dKm * s;
    return { depth: freshDepthKm(dm) / s, rim: freshRimHeightKm(dm) / s };
}

/**
 * Stamp the craters visible at tMyr onto an elevation field (km), in place,
 * fading each by exp(−age/survival). Only craters wider than `minCells` grid
 * cells are drawn. Overlaps SATURATE rather than add: within any crater's rim
 * the deepest cavity wins, outside them the highest rim skirt wins — summing
 * them piled hundreds of Hadean rims into continents (measured: Earth's ocean
 * at 28 % with sums, ~70 % without craters). Returns the number drawn.
 */
export function stampCraters(elev, grid, radiusKm, craters, tMyr, g, survival, minCells = 1.5) {
    const { width, height, lat, lon } = grid;
    const cellKm = Math.PI * radiusKm / height;
    const cav = new Float64Array(width * height), skirt = new Float64Array(width * height);
    const inside = new Uint8Array(width * height);
    let drawn = 0;
    for (const c of craters) {
        if (c.tMyr > tMyr) break;
        const R = c.craterKm / 2;
        if (c.craterKm < minCells * cellKm) continue;
        const fade = Math.exp(-(tMyr - c.tMyr) / survival);
        if (fade < 0.02) continue;
        const sh = craterShapeKm(c.craterKm, g);
        const dep = sh.depth * fade, rim = sh.rim * fade;
        const ang = 2.2 * R / radiusKm;                       // reach: the rim's skirt
        const cl = Math.cos(c.lat), sl = Math.sin(c.lat);
        const j0 = Math.max(0, Math.floor((Math.PI / 2 - (c.lat + ang)) / Math.PI * height) - 1);
        const j1 = Math.min(height - 1, Math.ceil((Math.PI / 2 - (c.lat - ang)) / Math.PI * height) + 1);
        for (let j = j0; j <= j1; j++) {
            const la = lat[j], cla = Math.cos(la), sla = Math.sin(la);
            for (let i = 0; i < width; i++) {
                const cosd = sl * sla + cl * cla * Math.cos(lon[i] - c.lon);
                const d = Math.acos(Math.max(-1, Math.min(1, cosd)));
                if (d > ang) continue;
                const r = d * radiusKm / R, k = j * width + i;    // r in crater radii
                if (r < 1) { const z = -dep * (1 - r * r) + rim * r ** 3; if (!inside[k] || z < cav[k]) cav[k] = z; inside[k] = 1; }
                else { const z = rim * Math.exp(-(((r - 1) / 0.35) ** 2)); if (z > skirt[k]) skirt[k] = z; }
            }
        }
        drawn++;
    }
    if (drawn) for (let k = 0; k < elev.length; k++) elev[k] += inside[k] ? cav[k] : skirt[k];
    return drawn;
}
