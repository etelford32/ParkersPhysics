// js/exoplanet/weather.js — the weather a planet could have: its circulation
// cells and prevailing winds, where rain falls and where it does not, and the
// climate each piece of land ends up with (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-weather.mjs` checks it.
//
// This is NOT a weather forecast and NOT a general circulation model. No
// exoplanet's weather has been observed. It is a diagnostic picture built from
// a handful of textbook scalings, each of which the gate checks as an identity
// or against a control, and whose coefficients are written from memory
// (`WX.verified` false — ledger row 51 in EXOPLANET_PLAN.md):
//
//   1. CIRCULATION. How far the tropical overturning (Hadley) cell reaches is
//      Held & Hou's (1980) angular-momentum limit, φ_H = √(5R/3) with the
//      thermal Rossby number R = g·H·Δ / (Ω a)²: a slowly turning planet has
//      one cell from equator to pole (Venus, Titan), a fast one a narrow
//      tropical cell and several belts beyond it. H is the tropopause height
//      in scale heights; that ONE factor is SOLVED so the modern Earth's cell
//      ends at 30° (`WX_CALIBRATION`, re-derived by the gate). Poleward of the
//      cell the belts have the Rhines width π√(U/β), U scaled as √(gHΔ) and
//      anchored at 15 m/s on Earth. Earth's three cells per hemisphere then
//      come out unasked (measured, pinned). A tidally locked planet is given
//      one overturning cell from the substellar point to the night side.
//   2. WINDS. Air at the ground flows toward the rising branches and is
//      turned by the planet's spin against friction (tan θ = f/κ): easterly
//      trade winds in the tropical cell, westerlies in the next belt, and so
//      on alternately — the sign is derived, not typed.
//   3. EVAPORATION. Open water evaporates the Priestley–Taylor share of the
//      surface's net radiation, α·s/(s + γ), with s the slope of the
//      saturation curve (the page's own Clausius–Clapeyron law, model.js
//      WATER) and γ the psychrometric constant of THIS air. Net radiation is
//      taken as Earth's share of absorbed sunlight (0.41). Nothing is fitted
//      to rainfall: Earth's ~80 W m⁻² of latent heat is a check.
//   4. RAIN. Everything that evaporates rains out somewhere (water is
//      conserved exactly — gated). WHERE: more under rising air, less under
//      sinking air, more where the air is warm enough to hold water; over
//      land the air is followed upwind to the sea, losing water as it rains,
//      so interiors are dry, windward slopes are wet and the far side of a
//      mountain range is in a rain shadow.
//   5. THE LAND'S CLIMATE. Budyko's curve splits rain into evaporation and
//      runoff from the aridity index (rain ÷ potential evaporation), and each
//      land cell is named by temperature and aridity: ice sheet, frozen
//      desert, desert, semi-arid, humid … No vegetation is implied.
//
// WHAT IT IS NOT: no storms are simulated (only where the ingredients for
// them exist), no monsoon (the rain belt moves with the season by one assumed
// share of the tilt, the same over land and sea), no ocean currents, no
// clouds' effect on the climate (the energy-balance model's albedo is
// unchanged by any of this), no superrotation on fast-turning locked planets
// (flagged, not drawn).

import { WATER, S_EARTH, DAY_S } from './model.js';
import { annualInsolation } from './ebm.js';
import { SEASON, yearExtremes } from './seasons.js';

const R_GAS = WATER.R;
const M_WATER = 0.018015;                 // kg/mol
const RHO_WATER = 1000;                   // kg/m³
const YEAR_S = 365.25 * DAY_S;            // rain is quoted per EARTH year
const OMEGA_EARTH = 2 * Math.PI / (23.9345 * 3600);

/** Every coefficient here is written from memory. */
export const WX = Object.freeze({
    hadleyEarthDeg: 30,        // the calibration target: Earth's Hadley cell edge
    eddyEarthMs: 15,           // eddy wind scale on Earth (sets the belts' Rhines width)
    singleCellDeg: 70,         // a cell reaching this far is called equator-to-pole
    frictionPerS: 3e-5,        // surface drag rate κ (≈ 9 h)
    deflectionMax: 6,          // cap on f/κ
    netRadShare: 0.41,         // surface net radiation ÷ absorbed sunlight (Earth: ~98 of ~239 W m⁻²)
    priestleyTaylor: 1.26,     // α (Priestley & Taylor 1972)
    ascentGain: 0.75,          // rain ∝ 1 + gain·w, w ∈ [−1, 1]
    ascentFloor: 0.15,         // … never below this
    holdExponent: 0.5,         // rain ∝ (saturation pressure)^this
    moistureKm: 2000,          // e-folding length of an air mass's water over raining land
    vapourScaleKm: 2.5,        // lifting air by this much wrings out an e-fold of its water
    recycling: 0.65,           // share of land rain that evaporates back into the same air
    interiorMoisture: 0.15,    // air that never met a sea upwind starts with this
    moistureFloor: 0.03,       // … and no air is ever wrung drier than this
    orographicMax: 6,          // cap on the windward enhancement
    itczShare: 0.4,            // the rain belt moves by this share of the tilt (≤ the cell width)
    iceAccumMPerYr: 0.03,      // snowfall an ice sheet needs
    cycloneSeaK: 299.65,       // 26.5 °C sea for tropical cyclones (Palmén; Gray 1968)
    cycloneMinLatDeg: 5,       // … and Earth's Coriolis parameter at this latitude
    aridity: Object.freeze({ arid: 0.2, semiArid: 0.5, subHumid: 0.65 }),   // UNEP classes (rain ÷ potential evaporation)
    hotWetK: 291.15,           // Köppen's 18 °C (used on the annual mean here)
    airlessBar: 1e-3,          // below this there is no weather to speak of
    earthLandRunoffMPerYr: 0.3,
    verified: false,
});

/** Earth, for the calibration and the checks. */
export const EARTH_WX = Object.freeze({
    rotationHours: 23.9345, radiusKm: 6371, gravity: 9.80665, meanK: 288, mu: 28.97, obliquityDeg: 23.44, pressureBar: 1.01325,
    // recalled observations the gate COMPARES with (never fits): W m⁻², m/yr, degrees
    latentWm2: 80, meanRainMPerYr: 1.0, cellsPerHemisphere: 3, verified: false,
});

const clamp = (x, a, b) => Math.min(Math.max(x, a), b);

/** Fractional equator-to-pole contrast of radiative equilibrium: T ∝ s^¼ linearised on the annual-mean sunlight. */
export function thermalContrast(obliquityDeg) {
    const d = (annualInsolation(0, obliquityDeg, 180) - annualInsolation(Math.PI / 2 - 1e-6, obliquityDeg, 180)) / 4;
    return { delta: Math.max(Math.abs(d), 0.02), reversed: d < 0 };
}

const scaleHeightM = (T, mu, g) => R_GAS * T / (mu * 1e-3 * g);

/** The two Earth-solved factors: tropopause height in scale heights, and the eddy wind as a share of √(gHΔ). */
export function solveCalibration() {
    const E = EARTH_WX, a = E.radiusKm * 1e3;
    const { delta } = thermalContrast(E.obliquityDeg);
    const phi = WX.hadleyEarthDeg * Math.PI / 180;
    const R = 3 * phi * phi / 5;
    const Ht = R * (OMEGA_EARTH * a) ** 2 / (E.gravity * delta);
    return { tropopauseScaleHeights: Ht / scaleHeightM(E.meanK, E.mu, E.gravity), eddyShare: WX.eddyEarthMs / Math.sqrt(E.gravity * Ht * delta) };
}
/** Baked (the gate re-derives them with solveCalibration). */
export const WX_CALIBRATION = Object.freeze({ tropopauseScaleHeights: 2.40378, eddyShare: 0.0795 });

/**
 * The circulation regime.
 *   rotationHours  length of the sidereal day (a locked planet: its orbital period)
 * Returns { regime: 'none'|'locked'|'single'|'banded', hadleyDeg, beltDeg, nBelts,
 *           cellsPerHemisphere, belts: [{ kind, fromDeg, toDeg, wind }], … }.
 */
export function circulation({ rotationHours, radiusKm = 6371, gravity = 9.80665, meanK = 288, mu = 29, obliquityDeg = 0, locked = false, pressureBar = 1 }) {
    if (!(pressureBar >= WX.airlessBar) || !(rotationHours > 0) || !(meanK > 0)) return { regime: 'none', belts: [], cellsPerHemisphere: 0 };
    const a = radiusKm * 1e3, omega = 2 * Math.PI / (Math.abs(rotationHours) * 3600);
    const Hs = scaleHeightM(meanK, mu, gravity), Ht = WX_CALIBRATION.tropopauseScaleHeights * Hs;
    const { delta, reversed } = thermalContrast(locked ? 0 : obliquityDeg);
    const rossby = gravity * Ht * delta / (omega * a) ** 2;
    const base = { omega, scaleHeightKm: Hs / 1e3, tropopauseKm: Ht / 1e3, thermalRossby: rossby, contrast: delta, reversed, rotationHours, radiusKm };
    if (locked) {
        // equatorial deformation radius ÷ planet radius: above 1 the day-to-night overturning fills the planet
        const c = Math.sqrt((2 / 7) * gravity * Hs);
        const deform = Math.sqrt(c * a / (2 * omega)) / a;
        return {
            ...base, regime: 'locked', hadleyDeg: 90, beltDeg: 0, nBelts: 0, cellsPerHemisphere: 1, deformRatio: deform, fastLocked: deform < 1,
            belts: [{ kind: 'overturning', fromDeg: 0, toDeg: 180, wind: 'toward the substellar point' }],
        };
    }
    const hadley = Math.min(Math.sqrt(5 * rossby / 3), Math.PI / 2);
    const hadleyDeg = hadley * 180 / Math.PI;
    if (hadleyDeg >= WX.singleCellDeg) {
        return {
            ...base, regime: 'single', hadleyDeg: 90, hadley: Math.PI / 2, beltDeg: 0, belt: 0, nBelts: 0, cellsPerHemisphere: 1, eddyMs: null,
            belts: [{ kind: 'hadley', fromDeg: 0, toDeg: 90, wind: 'toward the equator, barely turned' }],
        };
    }
    const U = WX_CALIBRATION.eddyShare * Math.sqrt(gravity * Ht * delta);
    const mid = (hadley + Math.PI / 2) / 2;
    const beta = 2 * omega * Math.cos(mid) / a;
    const rhines = Math.PI * Math.sqrt(U / beta) / a;                          // radians of latitude
    const nBelts = Math.max(1, Math.min(24, Math.round((Math.PI / 2 - hadley) / rhines)));
    const belt = (Math.PI / 2 - hadley) / nBelts, beltDeg = belt * 180 / Math.PI;
    const belts = [{ kind: 'hadley', fromDeg: 0, toDeg: hadleyDeg, wind: 'easterly (trade winds)' }];
    for (let i = 0; i < nBelts; i++) {
        const west = i % 2 === 0;
        belts.push({ kind: west ? 'westerly' : 'easterly', fromDeg: hadleyDeg + i * beltDeg, toDeg: hadleyDeg + (i + 1) * beltDeg, wind: west ? 'westerly (travelling storms)' : 'easterly' });
    }
    return { ...base, regime: 'banded', hadley, hadleyDeg, belt, beltDeg, nBelts, cellsPerHemisphere: 1 + nBelts, eddyMs: U, rhinesDeg: rhines * 180 / Math.PI, belts };
}

/**
 * Vertical motion at the top of the boundary layer, as a pattern in [−1, 1]
 * (+1 rising, −1 sinking), and its slope in latitude. `shift` moves the
 * rain belt off the equator (radians, + = north). Banded/single regimes.
 */
export function ascentAt(c, latRad, shift = 0) {
    const y = clamp(latRad - shift, -Math.PI / 2, Math.PI / 2), x = Math.abs(y), sg = y < 0 ? -1 : 1;
    const H = c.hadley ?? Math.PI / 2;
    if (x <= H || !(c.nBelts > 0)) {
        const t = Math.PI * Math.min(x, H) / H;
        return { w: Math.cos(t), dw: -sg * Math.sin(t) };                      // dw: sign and size of ∂w/∂φ (unit amplitude)
    }
    const s = (x - H) / c.belt, i = Math.min(Math.floor(s), c.nBelts - 1), f = clamp(s - i, 0, 1);
    const up = i % 2 === 0;                                                     // this belt runs from sinking to rising
    return { w: (up ? -1 : 1) * Math.cos(Math.PI * f), dw: sg * (up ? 1 : -1) * Math.sin(Math.PI * f) };
}

/**
 * Surface wind (unit-amplitude pattern): v northward toward the rising air,
 * u eastward from the spin's deflection against friction, u = v·f/κ.
 * Returns { u, v, speed } with speed ∈ [0, 1] (0 in the doldrums and under the sinking branches).
 */
export function surfaceWind(c, latRad, shift = 0) {
    const { dw } = ascentAt(c, latRad, shift);
    const k = clamp(2 * c.omega * Math.sin(latRad) / WX.frictionPerS, -WX.deflectionMax, WX.deflectionMax);
    const v = dw, u = k * dw, n = Math.hypot(1, k);
    return { u: u / n, v: v / n, speed: Math.abs(dw) };
}

/** Locked planets: w and the wind toward the substellar point at (0, 0). */
export function lockedFlow(latRad, lonRad) {
    const cz = Math.cos(latRad) * Math.cos(lonRad);
    const u = -Math.sin(lonRad), v = -Math.sin(latRad) * Math.cos(lonRad), n = Math.hypot(u, v);
    return { w: cz, u: n > 1e-9 ? u / n : 0, v: n > 1e-9 ? v / n : 0, speed: n };
}

/** Saturation vapour pressure (Pa): the page's own Clausius–Clapeyron law, so e_s(boilingPointK(p)) ≡ p. */
export function saturationPa(T) {
    return 101325 * Math.exp(-(WATER.L / R_GAS) * (1 / T - 1 / WATER.boil1atmK));
}
/** The share of net radiation that open water turns into evaporation: α·s/(s + γ), at most 1. */
export function evaporativeShare(T, pressureBar, mu = 29) {
    if (!(T > 0) || !(pressureBar > 0)) return 0;
    const es = saturationPa(T), s = WATER.L * es / (R_GAS * T * T);
    const cp = mu >= 40 ? SEASON.cpCO2 : SEASON.cpAir;
    const gamma = cp * pressureBar * 1e5 / ((M_WATER * 1e3 / mu) * (WATER.L / M_WATER));
    return Math.min(1, WX.priestleyTaylor * s / (s + gamma));
}
/** Potential evaporation (m per Earth year) under `absorbedWm2` of absorbed sunlight. */
export function potentialEvaporation(T, absorbedWm2, pressureBar, mu = 29) {
    return evaporativeShare(T, pressureBar, mu) * WX.netRadShare * Math.max(absorbedWm2, 0) / (RHO_WATER * WATER.L / M_WATER) * YEAR_S;
}
/** Budyko (1974): the share of rain that evaporates again, from the dryness index φ = potential evaporation ÷ rain. */
export function budyko(phi) {
    if (!(phi > 0)) return 0;
    if (phi > 1e6) return 1;
    return Math.min(1, Math.sqrt(phi * Math.tanh(1 / phi) * (1 - Math.exp(-phi))));
}

/** Land and sea classes. A cell is named by temperature and aridity; no vegetation is implied. */
export const ZONES = Object.freeze([
    { id: 0, key: 'ocean', name: 'Open sea' },
    { id: 1, key: 'seaice', name: 'Sea ice' },
    { id: 2, key: 'icesheet', name: 'Ice sheet (never thaws, snow accumulates)' },
    { id: 3, key: 'frozendesert', name: 'Frozen desert (never thaws, almost no snow)' },
    { id: 4, key: 'coldthaw', name: 'Cold, thaws in summer' },
    { id: 5, key: 'desert', name: 'Desert' },
    { id: 6, key: 'semiarid', name: 'Semi-arid' },
    { id: 7, key: 'subhumid', name: 'Sub-humid' },
    { id: 8, key: 'humid', name: 'Humid' },
    { id: 9, key: 'hotwet', name: 'Hot and wet' },
    { id: 10, key: 'scorched', name: 'Too hot for liquid water' },
    { id: 11, key: 'dryrock', name: 'Dry rock (no water on this world)' },
]);
const Z = Object.fromEntries(ZONES.map(z => [z.key, z.id]));

function cellAt(lat, lon, width, height) {
    const j = clamp(Math.floor((Math.PI / 2 - lat) / Math.PI * height), 0, height - 1);
    let i = Math.floor((lon + Math.PI) / (2 * Math.PI) * width) % width;
    if (i < 0) i += width;
    return j * width + i;
}

/**
 * One rain pattern (relative units) for a given position of the rain belt.
 * Returns Float64Array raw[k]. Land cells follow the air upwind to the sea.
 */
function rainPattern({ geo, circ, shift, hold, U, V, W, opts }) {
    const { width, height, grid } = geo, n = width * height;
    const stepRad = Math.PI / height, stepKm = stepRad * grid.radiusKm;
    const L = WX.moistureKm, maxSteps = Math.max(4, Math.ceil(3.5 * L / stepKm));
    const locked = circ.regime === 'locked';
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i;
        if (locked) { const f = lockedFlow(grid.lat[j], grid.lon[i]); U[k] = f.u; V[k] = f.v; W[k] = f.w; } else {
            // just off the exact lines of calm, so a direction always exists
            const a = ascentAt(circ, grid.lat[j], shift), s = surfaceWind(circ, grid.lat[j] + 1e-4, shift);
            const m = Math.hypot(s.u, s.v) || 1;
            U[k] = s.u / m; V[k] = s.v / m; W[k] = a.w;
        }
    }
    const raw = new Float64Array(n), path = new Int32Array(maxSteps + 1);
    const lift = k => 1 + WX.ascentGain * W[k];
    const rate = k => Math.max(WX.ascentFloor, lift(k));
    const hOf = k => geo.ocean[k] ? 0 : Math.max(geo.surf[k], 0);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i;
        if (geo.ocean[k]) { raw[k] = hold[k] * rate(k); continue; }
        // upwind to the sea
        let lat = grid.lat[j], lon = grid.lon[i], c = k, len = 0, sea = false;
        path[0] = k;
        if (opts.advect !== false) {
            while (len < maxSteps) {
                const cl = Math.max(Math.cos(lat), 0.05);
                lat = clamp(lat - V[c] * stepRad, -Math.PI / 2 + 1e-6, Math.PI / 2 - 1e-6);
                lon -= U[c] * stepRad / cl;
                if (lon > Math.PI) lon -= 2 * Math.PI; else if (lon < -Math.PI) lon += 2 * Math.PI;
                c = cellAt(lat, lon, width, height);
                path[++len] = c;
                if (geo.ocean[c]) { sea = true; break; }
            }
        }
        // … and back down the wind, raining as it goes
        let m = opts.advect === false || sea ? 1 : WX.interiorMoisture, oro = 0;
        for (let s = len - 1; s >= 0; s--) {
            const q = path[s], dh = opts.orography === false ? 0 : Math.max(0, hOf(q) - hOf(path[s + 1]));
            oro = dh / WX.vapourScaleKm;
            if (s > 0) m = Math.max(WX.moistureFloor, m - m * (1 - WX.recycling) * ((stepKm / L) * rate(q) + oro));
        }
        raw[k] = hold[k] * m * Math.min(WX.orographicMax, rate(k) + (L / stepKm) * oro);
    }
    if (opts.smooth === false) return raw;
    // A rain shadow is not one cell wide: one 1-2-1 pass each way (weather systems are broader than a grid cell).
    const tmp = new Float64Array(n);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const r = j * width;
        tmp[r + i] = 0.25 * raw[r + (i + width - 1) % width] + 0.5 * raw[r + i] + 0.25 * raw[r + (i + 1) % width];
    }
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const up = Math.max(j - 1, 0) * width + i, dn = Math.min(j + 1, height - 1) * width + i;
        raw[j * width + i] = 0.25 * tmp[up] + 0.5 * tmp[j * width + i] + 0.25 * tmp[dn];
    }
    return raw;
}

/**
 * The weather on the geology grid.
 *
 *   geo        geology.js result { width, height, grid, ocean, surf }
 *   tempAt     annual-mean temperature (lat, lon) → K, height included
 *   circ       circulation(…)
 *   S, albedo  starlight (Earth = 1) and the planet's effective Bond albedo
 *   pressureBar, mu, water (bool), boilK, obliquityDeg, locked
 *   seasons    seasons.js field (optional: the warmest month decides what thaws)
 *   advect / orography / smooth: false — the gate's controls
 *
 * Returns per-cell Float32 fields `rain` (annual mean, m per Earth year),
 * `rainS1`, `rainC2` (its year: rain(λ) = rain + rainS1·sin λ + rainC2·cos 2λ),
 * `pet`, `runoff`, `aridity`, `windU`, `windV`, `ascent`, Uint8 `zone` and
 * `cyclone`, plus `stats`. `active` is false with no air.
 */
export function weatherField({
    geo, tempAt, circ, S = 1, albedo = 0.3, pressureBar = 1, mu = 29, water = true, boilK = null,
    obliquityDeg = 0, locked = false, seasons = null, advect = true, orography = true, smooth = true,
}) {
    const { width, height, grid } = geo, n = width * height;
    const out = {
        active: false, wet: false, width, height, circ,
        rain: new Float32Array(n), rainS1: new Float32Array(n), rainC2: new Float32Array(n), pet: new Float32Array(n),
        runoff: new Float32Array(n), aridity: new Float32Array(n), windU: new Float32Array(n), windV: new Float32Array(n),
        ascent: new Float32Array(n), zone: new Uint8Array(n), cyclone: new Uint8Array(n), stats: null,
    };
    if (!circ || circ.regime === 'none') { for (let k = 0; k < n; k++) out.zone[k] = geo.ocean[k] ? Z.ocean : Z.dryrock; out.stats = weatherStats(out, geo, 0); return out; }
    out.active = true;
    const T = new Float64Array(n), hold = new Float64Array(n), U = new Float64Array(n), V = new Float64Array(n), W = new Float64Array(n);
    const Q = S * S_EARTH / 4 * (1 - albedo);
    const wet = !!water && boilK != null;
    out.wet = wet;
    let evapSea = 0;
    for (let j = 0; j < height; j++) {
        const lat = grid.lat[j], zonal = locked ? 0 : annualInsolation(lat, obliquityDeg, 72);
        for (let i = 0; i < width; i++) {
            const k = j * width + i, lon = grid.lon[i];
            const Tk = tempAt(lat, lon);
            T[k] = Tk;
            const ins = locked ? 4 * Math.max(Math.cos(lat) * Math.cos(lon), 0) : zonal;
            const liquidOk = wet && Tk <= boilK;
            out.pet[k] = wet ? potentialEvaporation(Tk, Q * ins, pressureBar, mu) : 0;
            hold[k] = liquidOk ? Math.pow(saturationPa(Math.min(Tk, boilK)) / 1705, WX.holdExponent) : 0;
            if (geo.ocean[k]) evapSea += out.pet[k] * grid.area[j];
        }
    }
    // the rain belt at the equinox and at the two solstices
    const shiftMax = locked || circ.regime === 'locked' ? 0 : WX.itczShare * Math.min(obliquityDeg * Math.PI / 180, circ.hadley ?? Math.PI / 2);
    const shifts = shiftMax > 1e-6 ? [0, shiftMax, -shiftMax] : [0];
    const pats = [], evapOf = [];
    for (const shift of shifts) {
        const raw = rainPattern({ geo, circ, shift, hold, U, V, W, opts: { advect, orography, smooth } });
        // water is conserved: everything that evaporates (sea + land) falls as rain
        let sumRaw = 0;
        for (let j = 0; j < height; j++) { const a = grid.area[j]; for (let i = 0; i < width; i++) sumRaw += raw[j * width + i] * a; }
        let c = 0;
        if (wet && sumRaw > 0 && evapSea > 0) {
            c = evapSea / sumRaw;
            for (let it = 0; it < 80; it++) {
                let landE = 0;
                for (let j = 0; j < height; j++) {
                    const a = grid.area[j];
                    for (let i = 0; i < width; i++) { const k = j * width + i; if (!geo.ocean[k] && raw[k] > 0) { const p = c * raw[k]; landE += p * budyko(out.pet[k] / p) * a; } }
                }
                const next = (evapSea + landE) / sumRaw;
                if (Math.abs(next - c) < 1e-12 * c) { c = next; break; }
                c = next;
            }
        }
        let total = 0;
        for (let j = 0; j < height; j++) { const a = grid.area[j]; for (let i = 0; i < width; i++) { raw[j * width + i] *= c; total += raw[j * width + i] * a; } }
        pats.push(raw);
        evapOf.push(c > 0 ? { rain: total, evap: evapSea + landEvaporation(raw, out.pet, geo) } : { rain: 0, evap: 0 });
        if (shift === 0) for (let k = 0; k < n; k++) { out.windU[k] = U[k]; out.windV[k] = V[k]; out.ascent[k] = W[k]; }
    }
    const fz = WATER.freezeK, f0 = 2 * OMEGA_EARTH * Math.sin(WX.cycloneMinLatDeg * Math.PI / 180);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i;
        const p0 = pats[0][k], pN = pats[1] ? pats[1][k] : p0, pS = pats[2] ? pats[2][k] : p0;
        const mean = (2 * p0 + pN + pS) / 4;
        out.rain[k] = mean; out.rainS1[k] = (pN - pS) / 2; out.rainC2[k] = p0 - mean;
        const pet = out.pet[k], land = !geo.ocean[k];
        const evap = land ? mean * budyko(mean > 0 ? pet / mean : Infinity) : pet;
        out.aridity[k] = pet > 0 ? mean / pet : (mean > 0 ? 99 : 0);
        const hiK = T[k] + (seasons?.active ? yearExtremes(seasons, k).hi : 0);
        out.runoff[k] = land && T[k] >= fz ? Math.max(0, mean - evap) : 0;
        let z;
        if (!land) z = wet && T[k] < fz ? Z.seaice : Z.ocean;
        else if (!wet) z = Z.dryrock;
        else if (T[k] > boilK) z = Z.scorched;
        else if (hiK < fz) z = mean >= WX.iceAccumMPerYr ? Z.icesheet : Z.frozendesert;
        else if (T[k] < fz) z = Z.coldthaw;
        else {
            const ai = out.aridity[k];
            z = ai < WX.aridity.arid ? Z.desert : ai < WX.aridity.semiArid ? Z.semiarid : ai < WX.aridity.subHumid ? Z.subhumid : (T[k] >= WX.hotWetK ? Z.hotwet : Z.humid);
        }
        out.zone[k] = z;
        if (!land && wet && !locked && hiK >= WX.cycloneSeaK && Math.abs(2 * circ.omega * Math.sin(grid.lat[j])) >= f0) out.cyclone[k] = 1;
    }
    // the year's budget: the equinox pattern counts twice, each solstice once (as the mean above)
    const wts = pats.length === 3 ? [0.5, 0.25, 0.25] : [1];
    out.stats = weatherStats(out, geo, evapOf.reduce((s, e, i) => s + wts[i] * e.evap, 0), evapOf.reduce((s, e, i) => s + wts[i] * e.rain, 0));
    return out;
}

function landEvaporation(rain, pet, geo) {
    const { width, height, grid } = geo;
    let e = 0;
    for (let j = 0; j < height; j++) {
        const a = grid.area[j];
        for (let i = 0; i < width; i++) { const k = j * width + i; if (!geo.ocean[k] && rain[k] > 0) e += rain[k] * budyko(pet[k] / rain[k]) * a; }
    }
    return e;
}

function weatherStats(f, geo, evapTotal, rainTotal = null) {
    const { width, height, grid } = geo;
    let rainAll = 0, rainLand = 0, rainSea = 0, landA = 0, seaA = 0, runoff = 0, cyc = 0;
    const zoneArea = new Float64Array(ZONES.length);
    let wettest = null, driest = null;
    for (let j = 0; j < height; j++) {
        const a = grid.area[j];
        for (let i = 0; i < width; i++) {
            const k = j * width + i, p = f.rain[k];
            rainAll += p * a; zoneArea[f.zone[k]] += a;
            if (geo.ocean[k]) { seaA += a; rainSea += p * a; if (f.cyclone[k]) cyc += a; } else {
                landA += a; rainLand += p * a; runoff += f.runoff[k] * a;
                const here = { mPerYr: p, lat: grid.lat[j], lon: grid.lon[i] };
                if (f.zone[k] >= 4 && f.zone[k] <= 9) {                       // thawed land only: the frozen interior is not "the driest place"
                    if (!wettest || p > wettest.mPerYr) wettest = here;
                    if (!driest || p < driest.mPerYr) driest = here;
                }
            }
        }
    }
    const share = keys => landA > 0 ? keys.reduce((s, key) => s + zoneArea[Z[key]], 0) / landA : null;
    return {
        meanRainMPerYr: rainTotal ?? rainAll,                                   // summed in double precision before the fields are stored as float32
        landRainMPerYr: landA > 0 ? rainLand / landA : null, seaRainMPerYr: seaA > 0 ? rainSea / seaA : null,
        landRunoffMPerYr: landA > 0 ? runoff / landA : null,
        evaporationMPerYr: evapTotal,                                          // global mean; equals meanRainMPerYr (gated)
        latentWm2: evapTotal * RHO_WATER * (WATER.L / M_WATER) / YEAR_S,
        landShare: landA, zoneArea: Array.from(zoneArea),
        desertShare: share(['desert']), dryShare: share(['desert', 'semiarid']), wetShare: share(['subhumid', 'humid', 'hotwet']),
        iceSheetShare: share(['icesheet']), frozenShare: share(['icesheet', 'frozendesert']),
        cycloneSeaShare: seaA > 0 ? cyc / seaA : null,
        wettest, driest,
    };
}

/** What a land cell's runoff is worth to the erosion model, Earth's mean land runoff = 1. */
export const runoffIndex = mPerYr => mPerYr / WX.earthLandRunoffMPerYr;

/** Bilinear read of one per-cell field at lat/lon (longitude wraps). */
export function fieldAt(f, key, lat, lon) {
    const { width, height } = f, a = f[key];
    const fy = (Math.PI / 2 - lat) / Math.PI * height - 0.5, fx = (lon + Math.PI) / (2 * Math.PI) * width - 0.5;
    const j0 = clamp(Math.floor(fy), 0, height - 1), j1 = Math.min(height - 1, j0 + 1), ty = clamp(fy - j0, 0, 1);
    const i0 = ((Math.floor(fx) % width) + width) % width, i1 = (i0 + 1) % width, tx = fx - Math.floor(fx);
    return (1 - ty) * ((1 - tx) * a[j0 * width + i0] + tx * a[j0 * width + i1]) + ty * ((1 - tx) * a[j1 * width + i0] + tx * a[j1 * width + i1]);
}
/** The mean of a field round each of `nBands` equal latitude bands, north to south: [{ latDeg, value }]. */
export function zonalMean(f, key, nBands = 36) {
    const { width, height } = f, a = f[key], out = [];
    for (let b = 0; b < nBands; b++) {
        let sum = 0, cnt = 0;
        for (let j = Math.floor(b * height / nBands); j < Math.floor((b + 1) * height / nBands); j++) for (let i = 0; i < width; i++) { sum += a[j * width + i]; cnt++; }
        out.push({ latDeg: 90 - (b + 0.5) * 180 / nBands, value: cnt ? sum / cnt : 0 });
    }
    return out;
}
/** Everything the page prints about one place (nearest cell for the class). */
export function weatherAt(f, lat, lon, lambda = null) {
    if (!f || !f.active) return null;
    const k = cellAt(lat, lon, f.width, f.height);
    const mean = fieldAt(f, 'rain', lat, lon);
    const now = lambda == null ? mean : Math.max(0, mean + fieldAt(f, 'rainS1', lat, lon) * Math.sin(lambda) + fieldAt(f, 'rainC2', lat, lon) * Math.cos(2 * lambda));
    const u = f.windU[k], v = f.windV[k];
    return { rainMPerYr: mean, rainNowMPerYr: now, aridity: f.aridity[k], zone: ZONES[f.zone[k]], windU: u, windV: v, windFrom: compass(-u, -v), cyclone: !!f.cyclone[k], runoffMPerYr: f.runoff[k] };
}
/** Compass name of a direction given as (east, north) components. */
export function compass(e, n) {
    if (Math.hypot(e, n) < 1e-9) return 'calm';
    const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return names[((Math.round(Math.atan2(e, n) / (Math.PI / 4)) % 8) + 8) % 8];
}

// ── what the renderer reads ────────────────────────────────────────────────
// The rain map's scale: logarithmic, 50 mm to 4 m a year, one hue light → dark.
export const RAIN_RANGE = Object.freeze({ loM: 0.05, hiM: 4, ticksMm: Object.freeze([50, 100, 250, 500, 1000, 2000, 4000]) });
export const RAIN_RAMP = Object.freeze(['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e']
    .map(h => Object.freeze([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255))));
export function rainRampU(mPerYr) { return clamp(Math.log(Math.max(mPerYr, 1e-9) / RAIN_RANGE.loM) / Math.log(RAIN_RANGE.hiM / RAIN_RANGE.loM), 0, 1); }
export function rainRampColour(u) {
    const m = RAIN_RAMP.length - 1, x = clamp(u, 0, 1) * m, i = Math.min(Math.floor(x), m - 1), f = x - i;
    return RAIN_RAMP[i].map((v, c) => v + (RAIN_RAMP[i + 1][c] - v) * f);
}
/** Drawn cloud cover from the modelled rain: a DISPLAY mapping (this is not a cloud model). */
export const CLOUD_DISPLAY = Object.freeze({ rainForFullM: 1.6, floor: 0.08, max: 0.74 });
export function cloudCover(mPerYr) { return CLOUD_DISPLAY.floor + (CLOUD_DISPLAY.max - CLOUD_DISPLAY.floor) * (1 - Math.exp(-Math.max(mPerYr, 0) / CLOUD_DISPLAY.rainForFullM)); }
/** The same three functions for the shader, generated from the tables above. */
export const WEATHER_GLSL = `
float rainRampU(float p) { return clamp(log(max(p, 1e-9) / ${RAIN_RANGE.loM.toFixed(4)}) / ${Math.log(RAIN_RANGE.hiM / RAIN_RANGE.loM).toFixed(6)}, 0.0, 1.0); }
vec3 rainRamp(float u) {
  float x = clamp(u, 0.0, 1.0) * ${(RAIN_RAMP.length - 1).toFixed(1)};
  vec3 c = vec3(${RAIN_RAMP[0].map(v => v.toFixed(4)).join(', ')});
${RAIN_RAMP.slice(1).map((s, i) => `  c = mix(c, vec3(${s.map(v => v.toFixed(4)).join(', ')}), clamp(x - ${i.toFixed(1)}, 0.0, 1.0));`).join('\n')}
  return c;
}
float cloudCover(float p) { return ${CLOUD_DISPLAY.floor.toFixed(4)} + ${(CLOUD_DISPLAY.max - CLOUD_DISPLAY.floor).toFixed(4)} * (1.0 - exp(-max(p, 0.0) / ${CLOUD_DISPLAY.rainForFullM.toFixed(4)})); }
float rainAt(vec4 wx, vec4 cs) { return max(wx.r + wx.g * cs.y + wx.b * cs.z, 0.0); }`;

/**
 * Two textures, row 0 = north: `field` Float32 RGBA (rain, rainS1, rainC2,
 * aridity) and `klass` Uint8 RGBA (zone id, wind u, wind v in 0…255 about
 * 128, cyclone flag).
 */
export function weatherTextures(f) {
    const n = f.width * f.height, field = new Float32Array(4 * n), klass = new Uint8Array(4 * n);
    for (let k = 0; k < n; k++) {
        field[4 * k] = f.rain[k]; field[4 * k + 1] = f.rainS1[k]; field[4 * k + 2] = f.rainC2[k]; field[4 * k + 3] = Math.min(f.aridity[k], 99);
        klass[4 * k] = f.zone[k]; klass[4 * k + 1] = Math.round(128 + 127 * f.windU[k]); klass[4 * k + 2] = Math.round(128 + 127 * f.windV[k]); klass[4 * k + 3] = f.cyclone[k] ? 255 : 0;
    }
    return { field, klass, width: f.width, height: f.height };
}
