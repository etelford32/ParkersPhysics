/**
 * chicxulub/witness.js — STAND THERE: what one person at one place would see,
 * feel and hear. PURE (no DOM, no three.js, no fetch, no ambient time).
 * Node-gated by tests/chicxulub-witness.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 * Everything that travels to the place is another kernel's: the shaking is
 * seismic.js, the heat of returning rock is glow.js, the air blast and the
 * fireball are impact-model.js, the dust is the dust model the page hands in.
 * What is added here is the geometry of standing somewhere, and four things:
 *
 * 1. THE ROCK OVERHEAD (`debrisCloud`). glow.js already assumes where the sky's
 *    heat comes from: the worldwide 3 mm layer, thrown out at the impact at
 *    30°–60°, landing evenly over the planet. The same rock can be followed on
 *    the way: each launch is an exact Kepler ellipse, so at any moment the
 *    cloud's density at every distance and height is known, and with grains of
 *    a stated size so is how much light a sight-line through it loses. What
 *    comes out was not put in: the cloud stands above the horizon of a place
 *    3,000 km away about a minute after impact, with an optical depth of tens to
 *    hundreds, and it covers a midday Sun
 *    minutes before the first rock arrives. It is THIS PAGE'S OWN CALCULATION,
 *    not a published result, and it stands on glow.js's assumptions plus three
 *    more (`CLOUD`): one grain size, one instant of launch, and a cloud that
 *    does not run into itself. MEASURED at Tanis at midday: with a tenth of the
 *    rock the Sun still goes, less than a minute later; with a hundredth it is
 *    only dimmed by half. When it goes follows from ballistic flight alone.
 *
 * 2. THE FALL THROUGH THE AIR (`fallThroughAir`). glow.js stops the rock 70 km
 *    up. The grains then sink at terminal speed: Schiller & Naumann's drag law
 *    for a sphere, integrated down an exponential atmosphere.
 *
 * 3. LIGHT, in lux. The Sun and sky are the site's air model (earth-sky.js, in
 *    units of the zenith beam); the cloud and the dust take their share of it;
 *    the glowing sky and the fireball are their heat × how much of a blackbody's
 *    light at that temperature the eye can use (from Planck and the CIE
 *    observer). At 1,600 K that is 0.2 lumens per watt against daylight's ~100,
 *    which is why a sky that burns skin is, to the eye, only a dull orange.
 *
 * 4. THE HEAT AT THE GROUND. glow.js's number is what arrives at the TOP of the
 *    air. Published radiative transfer puts the peak at the ground at 5–15
 *    kW/m² (Goldin & Melosh 2009; `GROUND_HEAT`), and that range is what is
 *    used here, with glow.js's timing and its change with distance.
 *
 * AN INDEPENDENT CHECK. DePalma et al. 2019 worked out, for Tanis, P, S and
 * Rayleigh waves at 6, 10 and 13 minutes and rock launched at 30°–60° reaching
 * the top of the air from 13 to 25 minutes after impact (`TANIS_PAPER`, read in
 * the paper). This page's numbers were made without them and agree (gated).
 *
 * SKETCH, and said so on the page: how fast the river surge rises and falls
 * (its HEIGHT is the paper's), how strong the first tremors are beside the
 * surface waves, how long the blast wind blows, and every loudness.
 * NOT MODELLED: fires, animals, clouds and weather, lightning, what the heated
 * upper air does to the wind, and any protection from hills.
 */

import { ballisticFlight, airBlast, ejectaThickness, fireballRadius, SIGMA_SB, SCALING, J_PER_MT, G0, R_EARTH } from './impact-model.js';
import { AIR, airDensity } from './atmosphere.js';
import * as GL from './glow.js';
import { fireballState, frontsAt } from './scene-model.js';
import { SEASON } from './seasons.js';
import { underVeil } from './sea-air.js';
import { PALEO_SITES } from './paleo-sites.js';
import { planck, cmf } from '../exoplanet/sky.js';
import { sunTransmittance, skyIrradiance, EARTH_SKY } from '../earth-sky.js';

const DAY_S = 86400, RAD = Math.PI / 180, R_KM = R_EARTH / 1000, MU_KM = 398600.4418;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (x) => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };

// ── the places ──────────────────────────────────────────────────────────────
/** Tanis, as the paper reads it (DePalma et al. 2019, PNAS 116, 8190; read in full on PMC). */
export const TANIS_PAPER = Object.freeze({
    source: 'DePalma et al. 2019, PNAS 116, 8190 (doi:10.1073/pnas.1817407116)', verified: true,
    distanceKm: 3050, pMin: 6, sMin: 10, rayleighMin: 13, debrisTopMin: Object.freeze([13, 25]),
    runupM: 10,                                   // "at least ~10 m", up a river valley cut into the plain; absent from the plain itself
    surges: 2,                                    // "at least two successive surges", inland (westward) up an east-flowing river
    grainMm: Object.freeze([0.3, 1.4]), biggestMm: 3,
});
const site = (key) => ({ rKm: PALEO_SITES[key].distance66Km, latDeg: PALEO_SITES[key].at66.latDeg, lonDeg: PALEO_SITES[key].at66.lonDeg, bearingDeg: PALEO_SITES[key].bearing66Deg });
/** The point at (distance°, bearing°) from a place on the sphere. */
function pointAt(lat, lon, dDeg, bDeg) {
    const p = lat * RAD, d = dDeg * RAD, b = bDeg * RAD;
    const s = Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b), la = Math.asin(clamp(s, -1, 1));
    const lo = lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * s) / RAD;
    return { latDeg: la / RAD, lonDeg: ((lo + 540) % 360) - 180 };
}
/** Compass bearing (deg) from A to B. */
export function bearing(latA, lonA, latB, lonB) {
    const a = latA * RAD, b = latB * RAD, dl = (lonB - lonA) * RAD;
    return (Math.atan2(Math.sin(dl) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl)) / RAD + 360) % 360;
}
const CRATER = PALEO_SITES.chicxulub.at66;
/**
 * The Gulf shore: the row of data/chicxulub/tsunami-66.json's run-up table whose shore lies nearest El Mimbral's own
 * bearing (the gate holds these numbers to that file). `bearingFrame` is that run's bearing; `turn` takes it into the
 * plate model's (the two reconstructions turn the crater's block by slightly different angles).
 */
export const GULF_ROW = Object.freeze({ shoreDeg: 8.94, bearingRun: 295.5, runBearingShiftDeg: 12.9576, rKm: 994, runupM: 351.1, inlandKm: 204, depthM: 307, flowMs: 88.6, floodMin: 85 });
const gulfBearing = GULF_ROW.bearingRun - GULF_ROW.runBearingShiftDeg + 12.2149;
export const PLACES = Object.freeze([
    Object.freeze({ key: 'tanis', name: 'Tanis, North Dakota', short: 'Tanis', where: 'on a river bank in what is now North Dakota', scene: 'river', ...site('tanis'),
        grainMm: TANIS_PAPER.grainMm, biggestMm: TANIS_PAPER.biggestMm, grainsVerified: true, grainsSource: TANIS_PAPER.source }),
    Object.freeze({ key: 'gulf', name: 'Gulf shore, north-east Mexico', short: 'Gulf shore', where: 'on the Gulf shore of what is now north-east Mexico', scene: 'shore', rKm: GULF_ROW.rKm, bearingDeg: gulfBearing,
        ...pointAt(CRATER.latDeg, CRATER.lonDeg, GULF_ROW.rKm / R_KM / RAD, gulfBearing),
        grainMm: Object.freeze([3, 5]), biggestMm: 15, grainsVerified: true, grainsSource: 'spherules at El Mimbral, 1,044 km away (Smit et al. 1992, as given by DePalma et al. 2019)' }),
    Object.freeze({ key: 'deccan', name: 'Deccan Traps, India', short: 'India', where: 'on the lava plateaus of what is now western India', scene: 'plateau', ...site('deccan'),
        grainMm: Object.freeze([0.1, 0.4]), biggestMm: 0.8, grainsVerified: false, grainsSource: 'distal spherules, recalled' }),
].map((p) => Object.freeze({ ...p, toCraterDeg: bearing(p.latDeg, p.lonDeg, CRATER.latDeg, CRATER.lonDeg), arcDeg: p.rKm / R_KM / RAD })));
export const placeOf = (key) => PLACES.find((p) => p.key === key) ?? PLACES[0];

// ── the horizon and the Sun ─────────────────────────────────────────────────
/** How high above the crater the first thing visible over the curve of the Earth stands (km; Infinity past a quarter of the way round). No refraction. */
export function hiddenBelowKm(rKm) { const d = rKm / R_KM; return d >= Math.PI / 2 ? Infinity : R_KM * (1 / Math.cos(d) - 1); }
/**
 * The local time of the impact is not recorded, so the hour is the reader's choice. The season is: spring in the north
 * (the fish of Tanis), read as `SEASON.sunLonDeg` of the Sun's yearly path, reconstruct.js's own default.
 */
export { SEASON };
export const HOURS = Object.freeze([
    { key: 'morning', hour: 8, label: 'Morning' }, { key: 'midday', hour: 12, label: 'Midday' },
    { key: 'evening', hour: 18.4, label: 'Evening' }, { key: 'night', hour: 23, label: 'Night' }]);
export const declinationDeg = () => Math.asin(Math.sin(SEASON.obliquityDeg * RAD) * Math.sin(SEASON.sunLonDeg * RAD)) / RAD;
/** Local solar time (h) at a place when it is `hour` at the crater, t seconds after impact. */
export const localHour = (place, hour, t = 0) => (((hour + (place.lonDeg - CRATER.lonDeg) / 15 + t / 3600) % 24) + 24) % 24;
/** The Sun's altitude and compass azimuth (deg) there and then. */
export function sunAt(place, hour, t = 0) {
    const H = (localHour(place, hour, t) - 12) * 15 * RAD, d = declinationDeg() * RAD, p = place.latDeg * RAD;
    const sinA = Math.sin(p) * Math.sin(d) + Math.cos(p) * Math.cos(d) * Math.cos(H);
    const e = -Math.cos(d) * Math.sin(H), n = Math.cos(p) * Math.sin(d) - Math.sin(p) * Math.cos(d) * Math.cos(H);
    return { altDeg: Math.asin(clamp(sinA, -1, 1)) / RAD, azDeg: (Math.atan2(e, n) / RAD + 360) % 360 };
}
/** Unit vector in the place's own frame: x toward the crater along the ground, y to its right, z up. */
export function dirOf(place, azDeg, altDeg) {
    const a = (azDeg - place.toCraterDeg) * RAD, e = altDeg * RAD;
    return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

// ── 1. the rock overhead ────────────────────────────────────────────────────
export const CLOUD = Object.freeze({
    verified: false,
    grainMm: 0.7,                     // the middle of Tanis's range; the opacity goes as 1/size
    density: GL.GLOW.layerDensity,
    albedo: 0.3,                      // of one grain (dark glass and rock dust): how bright its sunlit face is
    landings: 600, elevations: 16,    // the launches followed
    thetaBins: 180, heightBins: 72, h0Km: 150, topKm: 60000,
});
/** Area a kilogram of grains blocks (m²/kg): 3 / (2 ρ d), geometric. */
export const blockM2Kg = (grainMm = CLOUD.grainMm) => 1.5 / (CLOUD.density * grainMm / 1000);
/** Launch speed (km/s) that lands a rock `phi` radians away when it leaves at elevation g (rad): the vacuum range equation on a sphere; null if no bound path does. */
export function launchSpeed(phi, g) {
    const tn = Math.tan(phi / 2), q = tn / (Math.sin(g) * Math.cos(g) + Math.cos(g) ** 2 * tn);
    return q > 0 && q < 1.999 ? Math.sqrt(q * MU_KM / R_KM) : null;
}
/**
 * The layer's rock in flight. `at(t)` places every launch on its ellipse and spreads the mass over a grid of angular
 * distance from the crater × height (rings: the picture is the same all round the crater's axis). Rock that has come
 * back down is no longer in it. `tau(p, d)` is the optical depth from a point p (km, Earth-centred, z = the crater's
 * axis) along d.
 */
export function debrisCloud({ grainMm = CLOUD.grainMm, kgM2 = GL.LAYER_KG_M2, elevLoDeg = GL.GLOW.elevLoDeg, elevHiDeg = GL.GLOW.elevHiDeg } = {}) {
    const nL = CLOUD.landings, nE = CLOUD.elevations, NT = CLOUD.thetaBins, NH = CLOUD.heightBins, H0 = CLOUD.h0Km, AH = Math.asinh(CLOUD.topKm / H0);
    const paths = [], total = kgM2 * 4 * Math.PI * R_EARTH * R_EARTH;
    for (let i = 0; i < nL; i++) {
        const phi = Math.acos(1 - 2 * (i + 0.5) / nL), row = [];           // even over the planet's surface
        for (let j = 0; j < nE; j++) {
            const g = (elevLoDeg + (elevHiDeg - elevLoDeg) * (j + 0.5) / nE) * RAD, v = launchSpeed(phi, g);
            if (!v) continue;
            const eps = v * v / 2 - MU_KM / R_KM, h = R_KM * v * Math.cos(g), a = -MU_KM / (2 * eps), e = Math.sqrt(Math.max(0, 1 + 2 * eps * h * h / (MU_KM * MU_KM)));
            const nu0 = Math.PI - phi / 2, E0 = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu0 / 2), Math.sqrt(1 + e) * Math.cos(nu0 / 2)), M0 = E0 - e * Math.sin(E0), n = Math.sqrt(MU_KM / (a * a * a));
            row.push({ a, e, nu0, M0, n, flightS: 2 * (Math.PI - M0) / n, phi, g, v, kg: 0 });
        }
        for (const p of row) { p.kg = total / nL / row.length; paths.push(p); }
    }
    const D = new Float64Array(NT * NH), vol = new Float64Array(NT * NH), hOf = (j) => H0 * Math.sinh(j / NH * AH);
    for (let i = 0; i < NT; i++) for (let j = 0; j < NH; j++) vol[i * NH + j] = 2 * Math.PI * (Math.cos(i * Math.PI / NT) - Math.cos((i + 1) * Math.PI / NT)) * ((R_KM + hOf(j + 1)) ** 3 - (R_KM + hOf(j)) ** 3) / 3 * 1e9;
    const kap = blockM2Kg(grainMm) * 1000;           // × kg/m³ × km
    const S = { t: null, aloftKg: 0 };
    /** Where path p is at t: { theta (rad from the crater), hKm } or null when it has not left or has landed. */
    const where = (p, t) => {
        if (!(t > 0) || t >= p.flightS) return null;
        const M = p.M0 + p.n * t; let E = M + p.e * Math.sin(M);
        for (let k = 0; k < 8; k++) { const dE = (E - p.e * Math.sin(E) - M) / (1 - p.e * Math.cos(E)); E -= dE; if (Math.abs(dE) < 1e-7) break; }
        const r = p.a * (1 - p.e * Math.cos(E)); let nu = 2 * Math.atan2(Math.sqrt(1 + p.e) * Math.sin(E / 2), Math.sqrt(1 - p.e) * Math.cos(E / 2));
        if (nu < 0) nu += 2 * Math.PI;
        return { theta: Math.abs(nu - p.nu0), hKm: Math.max(0, r - R_KM) };
    };
    const at = (t) => {
        if (S.t === t) return api;
        S.t = t; S.aloftKg = 0; D.fill(0);
        for (const p of paths) {
            const w = where(p, t); if (!w) continue;
            S.aloftKg += p.kg;
            const x = clamp(w.theta / Math.PI * NT - 0.5, 0, NT - 1.0001), y = clamp(Math.asinh(w.hKm / H0) / AH * NH - 0.5, 0, NH - 1.0001), i = Math.floor(x), j = Math.floor(y), f = x - i, q = y - j, i1 = Math.min(NT - 1, i + 1), j1 = Math.min(NH - 1, j + 1);
            D[i * NH + j] += p.kg * (1 - f) * (1 - q); D[i1 * NH + j] += p.kg * f * (1 - q); D[i * NH + j1] += p.kg * (1 - f) * q; D[i1 * NH + j1] += p.kg * f * q;
        }
        // each launch stands for a spread of them: its mass is shared with the neighbouring cells (1-2-1, twice in distance, once in
        // height; nothing is lost), or the finite set of launches shows up as rings in the sky
        for (let pass = 0; pass < 2; pass++) for (let j = 0; j < NH; j++) {
            let prev = D[j];
            for (let i = 0; i < NT; i++) { const c = D[i * NH + j], nx = i < NT - 1 ? D[(i + 1) * NH + j] : c; D[i * NH + j] = 0.25 * prev + 0.5 * c + 0.25 * nx; prev = c; }
        }
        for (let i = 0; i < NT; i++) { let prev = D[i * NH]; for (let j = 0; j < NH; j++) { const c = D[i * NH + j], nx = j < NH - 1 ? D[i * NH + j + 1] : c; D[i * NH + j] = 0.25 * prev + 0.5 * c + 0.25 * nx; prev = c; } }
        for (let k = 0; k < D.length; k++) D[k] /= vol[k];
        return api;
    };
    /** Density (kg/m³) at a point (km, Earth-centred; z toward the crater). */
    const density = (x, y, z) => {
        const r = Math.sqrt(x * x + y * y + z * z), h = r - R_KM;
        if (h <= 0 || h >= CLOUD.topKm) return 0;
        const X = clamp(Math.acos(clamp(z / r, -1, 1)) / Math.PI * NT - 0.5, 0, NT - 1.0001), q0 = h / H0, Y = clamp(Math.log(q0 + Math.sqrt(q0 * q0 + 1)) / AH * NH - 0.5, 0, NH - 1.0001);
        const i = Math.floor(X), j = Math.floor(Y), f = X - i, q = Y - j, a = i * NH + j, b = Math.min(NT - 1, i + 1) * NH + j, up = j < NH - 1 ? 1 : 0;
        return (1 - f) * ((1 - q) * D[a] + q * D[a + up]) + f * ((1 - q) * D[b] + q * D[b + up]);
    };
    /** Optical depth from p along d out to `far` km, steps crowding toward p. Zero where the Earth is in the way and `shadow` asks for it. */
    const tau = (p, d, { n = 48, far = 24000 } = {}) => {
        let s = 0, sum = 0;
        for (let k = 1; k <= n; k++) { const u = k / n, s1 = far * u * u * u, m = (s + s1) / 2; sum += density(p[0] + d[0] * m, p[1] + d[1] * m, p[2] + d[2] * m) * (s1 - s); s = s1; }
        return sum * kap;
    };
    const api = { at, where, density, tau, paths, totalKg: total, kap, grid: { D, NT, NH, H0, AH }, get aloftKg() { return S.aloftKg; }, get t() { return S.t; },
        massOnGrid() { let m = 0; for (let k = 0; k < D.length; k++) m += D[k] * vol[k]; return m; } };
    return api;
}
/** The place's own frame inside the cloud's (Earth-centred, z = the crater's axis): where it is and how its x, y, z point. */
export function frameOf(place) {
    const D = place.arcDeg * RAD, up = [Math.sin(D), 0, Math.cos(D)], to = [-Math.cos(D), 0, Math.sin(D)], right = [0, 0, 0];
    // right = to × up made right-handed as seen looking at the crater: x forward, y right, z up
    right[0] = 0; right[1] = 1; right[2] = 0;
    return { up, to, right, at: (hKm = 0.002) => up.map((c) => c * (R_KM + hKm)), dir: (v) => [0, 1, 2].map((k) => v[0] * to[k] + v[1] * right[k] + v[2] * up[k]) };
}
/** Does the Earth hide the Sun from p (km) looking along unit d? */
const behindEarth = (p, d) => { const b = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; return b < 0 && p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - b * b < R_KM * R_KM; };

/** How the sky picture's rows run from the horizon to overhead: crowded near the horizon, where the cloud first shows. */
export const VIEW = Object.freeze({ az: 90, el: 44, power: 1.7, litShow: 0.12 });
export const viewElDeg = (v) => 90 * clamp(v, 0, 1) ** VIEW.power;
export const viewRow = (elDeg) => (Math.max(0, elDeg) / 90) ** (1 / VIEW.power);
/**
 * What the cloud looks like from the place at the moment it was last put at (`from`–`to`: only those rows, into `out`): for each direction, how opaque it is
 * (0–1) and how bright its sunlit rock (the sky model's unit: white in full overhead sunlight = 1). Single scattering,
 * the Sun's light dimmed by the rock it crosses on the way in. `az` columns run round from the crater's direction.
 * MEASURED, and not what one would guess: from Tanis with the Sun high the side that faces you is in shadow (the cloud
 * spreads like an umbrella and you are under its rim), so it cannot be told from the black of space behind the blue air:
 * nobody would see it coming. With the Sun low it is a pale dome; at night the rock above the Earth's shadow is in full
 * sunlight and lights the ground.
 */
export function cloudView(cloud, place, sunDir, { az: NA = VIEW.az, el: NE = VIEW.el, out = null, from = 0, to = NE } = {}) {
    const F = frameOf(place), obs = F.at(), L = F.dir(sunDir);
    const o = out ?? { opacity: new Float32Array(NA * NE), lit: new Float32Array(NA * NE) };
    // What is seen is ∫ e^(−τ) e^(−τ_sun) dτ along the line: three depths, each standing for a third of 1 − e^(−τ total)
    const NS = 44, far = 24000, kap = cloud.kap, cum = new Float64Array(NS + 1), sAt = new Float64Array(NS + 1), p = [0, 0, 0];
    for (let k = 1; k <= NS; k++) sAt[k] = far * (k / NS) ** 3;
    for (let j = from; j < to; j++) {
        const el = viewElDeg((j + 0.5) / NE) * RAD, ce = Math.cos(el), se = Math.sin(el);
        for (let i = 0; i < NA; i++) {
            const a = (i + 0.5) / NA * 2 * Math.PI, d = F.dir([ce * Math.cos(a), ce * Math.sin(a), se]); let last = NS;
            for (let k = 1; k <= NS; k++) { const m = (sAt[k - 1] + sAt[k]) / 2; cum[k] = cum[k - 1] + cloud.density(obs[0] + d[0] * m, obs[1] + d[1] * m, obs[2] + d[2] * m) * (sAt[k] - sAt[k - 1]) * kap; if (cum[k] > 12) { last = k; break; } }
            const full = 1 - Math.exp(-cum[last]), id = j * NA + i; let lit = 0;
            if (full > 1e-4) for (let q = 0, k = 1; q < 3; q++) {
                const want = -Math.log(1 - (q + 0.5) / 3 * full); while (k < last && cum[k] < want) k++;
                const dt = cum[k] - cum[k - 1], sm = sAt[k - 1] + (dt > 0 ? (want - cum[k - 1]) / dt : 0) * (sAt[k] - sAt[k - 1]);
                p[0] = obs[0] + d[0] * sm; p[1] = obs[1] + d[1] * sm; p[2] = obs[2] + d[2] * sm;
                if (!behindEarth(p, L)) lit += full / 3 * Math.exp(-cloud.tau(p, L, { n: 14, far: 12000 }));
            }
            o.opacity[id] = full; o.lit[id] = CLOUD.albedo / 4 * lit;
        }
    }
    return o;
}
/** The same picture with neighbouring directions averaged once (1-2-1 both ways): the sunlit rim is thinner than one direction's step, and unsmoothed it breaks up into blocks. */
export function smoothView(v, { az: NA = VIEW.az, el: NE = VIEW.el } = {}) {
    for (const key of ['lit', 'opacity']) {
        const s = v[key], q = new Float32Array(s.length);
        for (let j = 0; j < NE; j++) for (let i = 0; i < NA; i++) q[j * NA + i] = 0.25 * s[j * NA + (i + NA - 1) % NA] + 0.5 * s[j * NA + i] + 0.25 * s[j * NA + (i + 1) % NA];
        for (let j = 0; j < NE; j++) for (let i = 0; i < NA; i++) s[j * NA + i] = 0.25 * q[Math.max(0, j - 1) * NA + i] + 0.5 * q[j * NA + i] + 0.25 * q[Math.min(NE - 1, j + 1) * NA + i];
    }
    return v;
}
/** Light on the ground from the cloud's sunlit rock (lux; its dimming by the air is left out) and the share of the sky it covers, from a `cloudView`. */
export function cloudLux(v, { az = VIEW.az, el = VIEW.el } = {}) {
    let s = 0, cover = 0, whole = 0;
    for (let j = 0; j < el; j++) {
        const a = viewElDeg(j / el) * RAD, b = viewElDeg((j + 1) / el) * RAD, solid = (Math.sin(b) - Math.sin(a)) * 2 * Math.PI / az, up = Math.sin((a + b) / 2);
        for (let i = 0; i < az; i++) { const k = j * az + i; s += v.lit[k] * up * solid / Math.PI; cover += v.opacity[k] * solid; whole += solid; }
    }
    return { lux: s * LUX_PER_UNIT, cover: cover / whole };
}
/** Share of the Sun's beam that gets through the rock to a point `x` km toward the crater and `y` km to the right of the place, 5 km up. */
export function sunThrough(cloud, place, sunDir, x = 0, y = 0) {
    const F = frameOf(place), L = F.dir(sunDir), c = [0, 1, 2].map((k) => F.up[k] * R_KM + F.to[k] * x + F.right[k] * y), r = Math.hypot(...c), p = c.map((v) => v * (R_KM + 5) / r);
    return behindEarth(p, L) ? 0 : Math.exp(-cloud.tau(p, L, { n: 40 }));
}

// ── 2. the fall through the air ─────────────────────────────────────────────
export const FALL = Object.freeze({ verified: false, fromKm: GL.GLOW.shellKm, density: GL.GLOW.layerDensity, bins: 64, tail: 10, note: 'Schiller & Naumann 1935 drag for a sphere (recalled); viscosity held at one value' });
/** Terminal speed (m/s) of a bead of diameter d (mm) at height z (m). */
export function terminalSpeed(dMm, zM = 0) {
    const d = dMm / 1000, rho = airDensity(zM); let v = Math.sqrt(4 * G0 * d * FALL.density / (3 * 0.44 * rho));
    for (let k = 0; k < 40; k++) {
        const Re = Math.max(1e-6, rho * v * d / AIR.viscosity), Cd = Re < 1000 ? 24 / Re * (1 + 0.15 * Re ** 0.687) : 0.44;
        const v1 = Math.sqrt(4 * G0 * d * FALL.density / (3 * Cd * rho)); if (Math.abs(v1 - v) < 1e-9 * v) return v1; v = 0.5 * (v + v1);
    }
    return v;
}
const _fall = new Map();
/** Seconds a bead of diameter d (mm) takes from where it stopped, 70 km up, to the ground. */
export function fallThroughAir(dMm, fromKm = FALL.fromKm) {
    const key = `${dMm}|${fromKm}`; if (_fall.has(key)) return _fall.get(key);
    const n = 160, h = fromKm * 1000 / n; let s = 0;
    for (let i = 0; i <= n; i++) s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) / terminalSpeed(dMm, i * h);
    const t = s * h / 3; _fall.set(key, t); return t;
}
/** Rock landing at a place: sizes spread evenly in log diameter over the place's range (a few per cent up to its biggest), each class arriving with the re-entry pulse and then falling. */
export function beadFall(place, transientKm) {
    const pulse = GL.reentryPulse(place.rKm); if (!pulse) return null;
    const blanketM = ejectaThickness(transientKm * 1000, place.rKm * 1000) ?? 0, kgM2 = Math.max(GL.LAYER_KG_M2, blanketM * GL.GLOW.layerDensity * (1 - GL.GLOW.porosity));
    const [lo, hi] = place.grainMm, nb = FALL.bins, cls = [];
    for (let b = 0; b < nb; b++) cls.push({ mm: lo * (hi / lo) ** ((b + 0.5) / nb), share: 0.96 / nb });
    for (let b = 0; b < FALL.tail; b++) cls.push({ mm: hi * (place.biggestMm / hi) ** ((b + 1) / FALL.tail), share: 0.04 / FALL.tail });
    for (const c of cls) { c.fallS = fallThroughAir(c.mm); c.startS = pulse.startS + c.fallS; c.endS = pulse.endS + c.fallS; c.kg = Math.PI / 6 * FALL.density * (c.mm / 1000) ** 3; }
    const D = pulse.durationS;
    const at = (t) => {
        let rate = 0, n = 0, down = 0, block = 0;
        for (const c of cls) {
            const u = clamp((t - c.startS) / D, 0, 1), m = c.share * kgM2;
            down += m * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI));
            if (u > 0 && u < 1) { const q = m * (1 - Math.cos(2 * Math.PI * u)) / D; rate += q; n += q / c.kg; block += q / terminalSpeed(c.mm) * 1.5 / (FALL.density * c.mm / 1000); }
        }
        // how far one sees through them: the distance over which the beads in the air hide 98 % of a dark object (Koschmieder)
        return { kgM2S: rate, grainsM2S: n, downKgM2: down, blockPerM: block, visibilityM: block > 0 ? 3.912 / block : Infinity, depthMm: down / (GL.GLOW.layerDensity * (1 - GL.GLOW.porosity)) * 1000 };
    };
    const firstS = Math.min(...cls.map((c) => c.startS)), lastS = Math.max(...cls.map((c) => c.endS));
    // when half has landed, and the ten-to-ninety per cent stretch
    const when = (f) => { let a = firstS, b = lastS; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (at(m).downKgM2 < f * kgM2) a = m; else b = m; } return b; };
    return { at, firstS, lastS, halfS: when(0.5), p10S: when(0.1), p90S: when(0.9), kgM2, depthMm: kgM2 / (GL.GLOW.layerDensity * (1 - GL.GLOW.porosity)) * 1000, classes: cls };
}

// ── 3. and 4. light and heat ────────────────────────────────────────────────
/** Published peak heat at the ground from the returning rock, W/m². The distance where it applies: the intermediate ranges their model covers. */
export const GROUND_HEAT = Object.freeze({ loWm2: 5000, hiWm2: 15000, atKm: 3000, verified: 'search',
    source: 'Goldin & Melosh 2009, Geology 37, 1135, and their LPSC abstract 2342: a pulse at the ground "peaking at 5–15 kW/m²", above normal sunlight for about 30 minutes ("analogous to an oven set on broil")' });
/** Lumens per watt of a blackbody's light: ∫V(λ)B(λ)dλ over σT⁴/π. */
export function lumensPerWatt(T) {
    let v = 0; for (let nm = 380; nm <= 780; nm += 5) v += Math.PI * planck(nm * 1e-9, T) * cmf(nm)[1] * 5e-9;
    return 683 * v / (SIGMA_SB * T ** 4);
}
/** Lux of the sky model's unit: the overhead Sun's direct beam at sea level (~1.0 × 10⁵, recalled). */
export const LUX_PER_UNIT = 1.0e5;
const SHARE = (() => { const top = GL.reentryPulse(GROUND_HEAT.atKm).peakWm2; return Object.freeze({ lo: GROUND_HEAT.loWm2 / top, hi: GROUND_HEAT.hiWm2 / top, mid: Math.sqrt(GROUND_HEAT.loWm2 * GROUND_HEAT.hiWm2) / top }); })();
export const groundShare = () => SHARE;
/** Heat reaching the ground at distance rKm from the sky above it (W/m²): lo–hi. */
export function groundHeat(rKm, t) { const f = GL.reentryFluxAt(rKm, t); return { loWm2: f * SHARE.lo, hiWm2: f * SHARE.hi, midWm2: f * SHARE.mid }; }

/** Where a sight-line (elevation, azimuth from the crater's direction, deg) meets the glowing layer: distance from the crater (km), how far away, and how much longer the path through the layer is than straight up. */
export function shellPoint(place, elDeg, relAzDeg, shellKm = GL.GLOW.shellKm) {
    const e = elDeg * RAD, a = relAzDeg * RAD, Rs = R_KM + shellKm, se = Math.sin(e), s = -R_KM * se + Math.sqrt(R_KM * R_KM * se * se + Rs * Rs - R_KM * R_KM);
    const x = s * Math.cos(e) * Math.cos(a), y = s * Math.cos(e) * Math.sin(a), z = R_KM + s * se, D = place.arcDeg * RAD;
    // the crater's axis in the place's frame is (sin D, 0, cos D)
    const c = (x * Math.sin(D) + z * Math.cos(D)) / Rs, up = (s + R_KM * se) / Rs;      // cosine between the ray and the layer's normal there
    return { rKm: Math.acos(clamp(c, -1, 1)) * R_KM, slantKm: s, slant: Math.min(GLOW_SLANT_MAX, 1 / Math.max(1e-3, up)) };
}
export const GLOW_SLANT_MAX = 3;
/** Mean of the slant factor over the sky, weighed as the ground receives it: dividing by it makes an even layer light the ground with exactly its flux. */
export const SLANT_MEAN = (() => { let s = 0; const n = 2000, Rs = R_KM + GL.GLOW.shellKm; for (let i = 0; i < n; i++) { const m = (i + 0.5) / n, l = Math.sqrt(R_KM * R_KM * m * m + Rs * Rs - R_KM * R_KM); s += Math.min(GLOW_SLANT_MAX, Rs / l) * 2 * m / n; } return s; })();
const GLOW_LM = lumensPerWatt(GL.GLOW.spheruleK);
/** Brightness of the glowing layer straight up at distance rKm (the sky model's unit). */
export const glowUnit = (rKm, t) => GL.reentryFluxAt(rKm, t) * SHARE.mid * GLOW_LM / LUX_PER_UNIT;
/** Light on the ground from the glowing layer (lux): its brightness over the whole sky, weighed by height. */
export function glowLux(place, t) {
    let s = 0; const nE = 8, nA = 12;
    for (let j = 0; j < nE; j++) { const m = (j + 0.5) / nE, el = Math.asin(m) / RAD; for (let i = 0; i < nA; i++) { const p = shellPoint(place, el, (i + 0.5) * 360 / nA); s += glowUnit(p.rKm, t) * p.slant * 2 * m / nE / nA; } }
    return s / SLANT_MEAN * LUX_PER_UNIT;
}
/** The first moment any part of the sky seen from the place glows brighter than `unit` (the sky model's unit). */
export function glowFirstS(place, unit = 1e-6) {
    const seen = (t) => { for (const el of [0.5, 2, 6, 15, 40, 90]) for (const az of [0, 40, 90, 180]) if (glowUnit(shellPoint(place, el, az).rKm, t) > unit) return true; return false; };
    let lo = 1, hi = GL.reentryPulse(place.rKm).startS + 60; if (!seen(hi)) return hi;
    // from the crater outward the pulse sets off in order, so the first glow is a single crossing… unless a nearer ring has already gone out: scan, then refine
    for (let t = 30; t < hi; t *= 1.03) if (seen(t)) { hi = t; lo = t / 1.03; break; }
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (seen(m)) hi = m; else lo = m; }
    return hi;
}
/**
 * The fireball seen from the place: how much of it stands above the horizon (Collins, Melosh & Marcus 2005, eq. 36: a
 * ball resting on the ground, cut by the horizon plane), how high it reaches, and the light and heat it sends. Its
 * size, fade and temperature are the stage's (scene-model.js, glow.js). Beyond ~1,500 km all of it is below the horizon.
 */
export function fireballSeen(tl, place, t) {
    const none = { visible: false, share: 0, topDeg: 0, halfDeg: 0, heatWm2: 0, lux: 0, unit: 0, temperatureK: 0, radiusKm: 0, opacity: 0 };
    const fb = fireballState(tl, t); if (!(fb.radiusKm > 0)) return none;
    const D = place.arcDeg * RAD, h = (1 - Math.cos(D)) * R_KM, Rf = fb.radiusKm;
    if (h >= Rf || D >= 1) return { ...none, radiusKm: Rf };
    const g = Math.acos(h / Rf), share = 2 / Math.PI * (g - h / Rf * Math.sin(g));
    const dist = R_KM * Math.sin(D), T = GL.fireballTemperatureK(t), omega = Math.PI * Rf * Rf / 2 / (dist * dist) * share;    // half a disc (it sits on the ground) × what shows
    const heat = SIGMA_SB * T ** 4 / Math.PI * omega * fb.opacity;
    return { visible: true, share, topDeg: Math.atan2(Rf - h, dist) / RAD, halfDeg: Math.atan2(Rf * Math.sin(g), dist) / RAD, heatWm2: heat, lux: heat * lumensPerWatt(T), unit: SIGMA_SB * T ** 4 * lumensPerWatt(T) / LUX_PER_UNIT, temperatureK: T, radiusKm: Rf, opacity: fb.opacity };
}

/** The light of a clear moonless night (lux, recalled). Whether the Moon was up is not known; it is left out. */
export const STARS = Object.freeze({ lux: 0.001, verified: false });
/** Everything that lights the ground at a moment (lux), and what is left of the Sun. `dust` is the page's dust model. */
export function lightAt(place, hour, t, { cloud, dust, tl, grid = VIEW, view: given = null }) {
    const sun = sunAt(place, hour, t), L = [Math.cos(sun.altDeg * RAD), 0, Math.sin(sun.altDeg * RAD)], mu = L[2];
    const T = sunTransmittance([0, 0, EARTH_SKY.R + 0.002], L), y = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const front = t > 0 ? frontsAt(t).debris.km : 0, veil = dust ? underVeil(dust, t, front, place.rKm) : { light: 1, tau: 0, covered: 0 };
    let through = 1;
    if (t > 0 && cloud) { cloud.at(t); through = sunThrough(cloud, place, dirOf(place, sun.azDeg, sun.altDeg)); if (sun.altDeg < -1) through = 0; }
    const direct = Math.max(0, mu) * y(T) * LUX_PER_UNIT, sky = y(skyIrradiance(mu)) * LUX_PER_UNIT, left = through * veil.light;
    const glow = t > 0 ? glowLux(place, t) : 0, fire = t > 0 && tl ? fireballSeen(tl, place, t) : { lux: 0, heatWm2: 0 };
    const view = given ?? (t > 0 && cloud ? smoothView(cloudView(cloud, place, dirOf(place, sun.azDeg, sun.altDeg), grid), grid) : null), rock = view ? cloudLux(view, grid) : { lux: 0, cover: 0 }, stars = STARS.lux * (1 - rock.cover);
    return { sun, sunShare: through, veil, direct: direct * left, sky: sky * left, glow, fire: fire.lux, cloud: rock.lux * veil.light, cover: rock.cover, view, lux: (direct + sky) * left + (rock.lux + stars) * veil.light + glow + fire.lux, clearLux: direct + sky + STARS.lux };
}
/** Words for an amount of light (lux), brightest first. */
const LUX_WORDS = [[120000, 'brighter than any sunlight'], [30000, 'full daylight'], [5000, 'daylight, hazy'], [1000, 'an overcast day'], [200, 'a dark, stormy day'], [20, 'dusk'], [1, 'deep twilight'], [0.05, 'moonlight'], [0.0005, 'starlight']];
export const luxWords = (lux) => (LUX_WORDS.find(([v]) => lux >= v) ?? [0, 'blackness'])[1];

/**
 * DISPLAY: how far the eye (the camera) opens. The picture's brightness goes as the light to the power `keep`, so a
 * sky ten thousand times dimmer is drawn a dozen times darker, not black; and below `floorLux` a faint even light is
 * drawn that was not there, or there would be nothing on the screen. Both are said on the page.
 */
export const EYE = Object.freeze({ verified: false, refLux: 60000, keep: 0.27, floorLux: 0.6, maxGain: 4500 });
export function eyeGain(lux) { const e = Math.max(EYE.floorLux, lux); return Math.min(EYE.maxGain, (e / EYE.refLux) ** (EYE.keep - 1)); }

// ── shaking, wind, water ────────────────────────────────────────────────────
/** SKETCH: the P and S trains beside the surface waves the seismic model computes: share of their peak speed, how long they last (s), period (s). */
export const BODY = Object.freeze({ verified: false, P: Object.freeze({ share: 0.05, lastS: 90, periodS: 2 }), S: Object.freeze({ share: 0.18, lastS: 120, periodS: 5 }) });
/** The ground at a place at time t. `w` is seismic.js impactQuake().at(rKm). */
export function shakeAt(w, t) {
    const env = (from, last) => { const u = (t - from) / last; return u > 0 && u < 1 ? Math.sin(Math.PI * Math.sqrt(u)) ** 2 : 0; };
    const p = env(w.pS, BODY.P.lastS), s = env(w.sS, BODY.S.lastS), u = t - w.arrivalS, r = u > 0 && u < w.trainS ? Math.sin(Math.PI * u / w.trainS) ** 2 : 0;
    const velocityMs = w.velocityMs * Math.max(BODY.P.share * p, BODY.S.share * s, r);
    return { velocityMs, P: p, S: s, R: r, waves: r > 0.02 ? 'surface' : s > 0.02 ? 'S' : p > 0.02 ? 'P' : null, displacementM: r * w.displacementM * Math.sin(2 * Math.PI * u / w.periodS) };
}
/** Blown-down trees (share) for a peak wind: 30 % at 40 m/s, up to 90 % at 62 (Glasstone & Dolan 1977, quoted by Collins, Melosh & Marcus 2005; read). */
export const TREES = Object.freeze({ verified: true, at: Object.freeze([[25, 0], [40, 0.3], [62, 0.9], [90, 1]]) });
export function treesDown(windMs) { const a = TREES.at; if (windMs <= a[0][0]) return 0; for (let i = 1; i < a.length; i++) if (windMs <= a[i][0]) return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * (windMs - a[i - 1][0]) / (a[i][0] - a[i - 1][0]); return 1; }
/** SKETCH: how long the blast pushes outward: ~0.35 s for a kiloton (recalled), growing with the cube root of the energy like the rest of the law. */
export const PHASE = Object.freeze({ verified: false, perKtS: 0.35 });
/** The air blast at a place: arrival, peak, and the pressure and wind at time t. */
export function blastAt(energyJ, rKm) {
    const b = airBlast(energyJ, rKm * 1000), lastS = PHASE.perKtS * Math.cbrt(energyJ / (J_PER_MT / 1000));
    return { ...b, lastS, treesDown: treesDown(b.windMs), at(t) { const u = (t - b.arrivalS) / lastS; if (!(u >= 0) || u > 1) return { overpressurePa: 0, windMs: 0 }; const f = (1 - u) * Math.exp(-u); return { overpressurePa: b.overpressurePa * f, windMs: b.windMs * f * (1 - u) }; } };
}
/** SKETCH in time. At Tanis the height and the number of surges are the paper's; when they come (soon after the strongest shaking) and how long they last ("tens of minutes") is drawn. On the Gulf shore the depth is the run-up run's; how fast the water gets there (`gulfRiseS`) is drawn. */
export const SURGE = Object.freeze({ verified: false, afterS: 120, lastS: 30 * 60, gapS: 5 * 60, second: 0.75, gulfRiseS: 300 });
/** How far the water stands above its usual level (m), and how fast it is rising (m/s). */
export function waterAt(place, w, t) {
    if (place.key === 'gulf') {
        // the sea leaves first? the run says no: at this shore the crest leads. It climbs to the depth the run records at the old shoreline
        const s = GULF_ROW.floodMin * 60, riseS = SURGE.gulfRiseS, u = (t - s) / riseS, h = GULF_ROW.depthM * smooth(u);
        return { m: h, rateMs: u > 0 && u < 1 ? GULF_ROW.depthM * 6 * u * (1 - u) / riseS : 0, startS: s, peakS: s + riseS, topM: GULF_ROW.depthM };
    }
    if (place.key !== 'tanis') return { m: 0, rateMs: 0, startS: null, peakS: null, topM: 0 };
    const s1 = w.arrivalS + SURGE.afterS, s2 = s1 + SURGE.lastS + SURGE.gapS, H = TANIS_PAPER.runupM;
    const one = (from, h) => { const u = (t - from) / SURGE.lastS; return u > 0 && u < 1 ? { m: h * Math.sin(Math.PI * u) ** 2, r: h * Math.PI / SURGE.lastS * Math.sin(2 * Math.PI * u) } : { m: 0, r: 0 }; };
    const a = one(s1, H), b = one(s2, H * SURGE.second);
    return { m: a.m + b.m, rateMs: a.r + b.r, startS: s1, peakS: s1 + SURGE.lastS / 2, secondS: s2 + SURGE.lastS / 2, topM: H };
}

// ── what it sounds like ─────────────────────────────────────────────────────
/**
 * How loud each layer of the sound is (0–1): a log scale of the quantity behind it. SOUND IS SYNTHESISED and every
 * loudness is a display choice; WHEN each thing can be heard is not. Two silences are physics: the burning sky makes no
 * sound at the ground (the rock stops 70 km up in air 10,000 times thinner than ours), and the impact itself is not heard
 * until its blast has crossed the distance at the speed of sound.
 */
export const LOUD = Object.freeze({ verified: false, shakeMs: [1e-3, 1], beadKg: [1e-6, 0.05], blastPa: [100, 2e5], windMs: [3, 120], flowMs: [1e-4, 0.2] });
const lg = (x, [a, b]) => (x > a ? clamp(Math.log(x / a) / Math.log(b / a), 0, 1) : 0);

// ── the whole story of one place ────────────────────────────────────────────
export const spell = (s) => { const m = s / 60; return m < 1.95 ? `${Math.round(s)} seconds` : m < 10 ? `${m.toFixed(1).replace(/\.0$/, '')} minutes` : m < 100 ? `${Math.round(m)} minutes` : `${(m / 60).toFixed(1)} hours`; };
const km = (x) => Math.round(x).toLocaleString('en-US');
export const compass = (deg) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const round2 = (x) => { const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, x))) - 1); return (Math.round(x / p) * p).toLocaleString('en-US'); };
/**
 * Stand at `placeKey` when it is `hour` o'clock at the crater. `tl` is scene-model.js timeline(), `quake` seismic.js
 * impactQuake(), `dust` the page's dust model. Returns every quantity at time t, the ordered events, and a clock.
 */
export function witness(placeKey, { hour = 12, tl, quake, dust, cloud = debrisCloud() }) {
    const place = placeOf(placeKey), w = quake.at(place.rKm), pulse = GL.reentryPulse(place.rKm), beads = beadFall(place, 2 * tl.transientRadiusKm), blast = blastAt(tl.energyJ, place.rKm);
    const ctx = { cloud, dust, tl }, quick = { ...ctx, grid: { az: 40, el: 20 } }, sun0 = sunAt(place, hour, 0), up = sun0.altDeg > -0.8, water0 = waterAt(place, w, 0), toward = compass(place.toCraterDeg), F = frameOf(place);
    const first = (test, a, b, step = 1.06) => { let lo = a, hi = null; for (let t = a; t < b; t *= step) { if (test(t)) { hi = t; break; } lo = t; } if (hi == null) return null; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; } return hi; };
    const opaque = (elDeg, t) => { const e = elDeg * RAD; return cloud.at(t).tau(F.at(), F.dir([Math.cos(e), 0, Math.sin(e)])) > 1; };
    /** Share of the Sun's beam that reaches the place; 0 at night. `by` splits it into rock overhead and dust. */
    const beam = (t) => { const s = sunAt(place, hour, t); if (s.altDeg < -0.5) return { left: 0, rock: 0, dust: 1 }; const d = dust ? underVeil(dust, t, frontsAt(t).debris.km, place.rKm).light : 1, r = sunThrough(cloud.at(t), place, dirOf(place, s.azDeg, s.altDeg)); return { left: d * r, rock: r, dust: d }; };
    // when the cloud first stands two degrees above the crater's horizon, and when the Sun is gone (down to 1 %, from half)
    const riseS = first((t) => opaque(2, t), 10, 5 * 3600), sunGoneS = up ? first((t) => beam(t).left < 0.01, 10, 6 * 3600) : null, half = up ? first((t) => beam(t).left < 0.5, 10, 6 * 3600) : null;
    const byDust = sunGoneS != null && beam(sunGoneS).rock > 0.2, glowS = glowFirstS(place), peakHeat = groundHeat(place.rKm, pulse.peakS);
    /** Everything at time t. `view`: the picture of the rock at t, when the caller has already made it (row by row, smoothed). */
    const at = (t, view = null) => {
        const l = lightAt(place, hour, t, view ? { ...ctx, view } : ctx), sh = t > 0 ? shakeAt(w, t) : { velocityMs: 0, P: 0, S: 0, R: 0, waves: null, displacementM: 0 };
        const b = t > 0 ? beads.at(t) : { kgM2S: 0, grainsM2S: 0, downKgM2: 0, depthMm: 0, blockPerM: 0, visibilityM: Infinity }, bl = blast.at(t), wa = waterAt(place, w, t), fb = fireballSeen(tl, place, t), h = t > 0 ? groundHeat(place.rKm, t) : { loWm2: 0, hiWm2: 0, midWm2: 0 };
        return { t, ...l, shake: sh, beads: b, blast: bl, water: wa, fireball: fb, heat: h,
            sound: { rumble: lg(sh.velocityMs, LOUD.shakeMs), beads: lg(b.kgM2S, LOUD.beadKg), blast: lg(bl.overpressurePa, LOUD.blastPa), wind: lg(bl.windMs, LOUD.windMs), water: lg(Math.abs(wa.rateMs), LOUD.flowMs) } };
    };
    /** The five curves of the strip above the slider, without the full picture of the sky (cheap). */
    const sample = (t) => { const l = lightAt(place, hour, t, quick), fb = fireballSeen(tl, place, t); return { lux: l.lux, shakeMs: t > 0 ? shakeAt(w, t).velocityMs : 0, heatWm2: (t > 0 ? groundHeat(place.rKm, t).midWm2 : 0) + fb.heatWm2, beadKgM2S: t > 0 ? beads.at(t).kgM2S : 0, windMs: blast.at(t).windMs }; };
    // ── events: what happens there, in order ──
    const ev = [], add = (t, id, label, title, text, basis) => { if (t != null && Number.isFinite(t)) ev.push({ t, id, label, title, text, basis }); };
    const below = hiddenBelowKm(place.rKm), fbTop = fireballRadius(tl.energyJ) / 1000, near = fbTop > below, close = place.rKm < 1500;
    add(0, 'impact', 'impact', 'Nothing happens', `${km(place.rKm)} km away the asteroid strikes. You see nothing: the curve of the Earth hides everything ${Number.isFinite(below) ? `lower than ${km(below)} km above the crater` : 'on that side of the planet'}. You hear nothing: sound will take ${spell(blast.arrivalS)} to get here.`, 'computed');
    if (near) {
        const fireS = first((t) => fireballSeen(tl, place, t).topDeg > 0.05, 2, 120, 1.05); let pk = { heatWm2: 0 }; for (let t = fireS; t < 200; t += 1) { const f = fireballSeen(tl, place, t); if (f.heatWm2 > pk.heatWm2) pk = f; }
        add(fireS, 'fire', 'second sun', 'A second sun comes up', `${Math.round(fireS)} seconds later the fireball climbs over the ${toward}ern horizon. It is ${km(2 * fbTop)} km across. At its brightest its heat here is ${round2(pk.heatWm2 / 1000)} kW on every square metre, ${round2(pk.heatWm2 / 1000)} times full sunlight, for about a minute. Whatever can burn, burns. No one standing here would live; the view goes on without you.`, 'computed, a rough figure this far out');
    }
    // the rock overhead: hidden by day, sunlit at night
    const look = 0.75 * Math.min(sunGoneS ?? Infinity, pulse.startS), seen = lightAt(place, hour, look, quick), bright = seen.cloud > 0.15 * seen.lux && seen.cloud > 1;
    if (!near) {
        if (!up && bright) {
            const s = first((t) => lightAt(place, hour, t, quick).cloud > 5, riseS, pulse.startS * 1.5, 1.05); let pk = 0; for (let t = s; t < Math.max(pulse.startS, 1.2 * s); t += Math.max(15, s / 20)) pk = Math.max(pk, lightAt(place, hour, t, quick).cloud);
            add(s, 'cloud', 'light in the sky', 'A light in the wrong sky', `${place.rKm < 9000 ? `An arch of pale light climbs the ${toward}ern sky, with blackness under it.` : `A pale light spreads up from the ${toward}ern horizon.`} It is rock thrown out of the crater, thousands of kilometres up, where it has come out of the Earth's shadow into sunlight. It will light the ground like ${luxWords(pk)}: about ${round2(pk)} lux, where the stars gave a thousandth of one.`, 'our calculation');
        } else add(riseS, 'cloud', bright ? 'pale dome' : 'unseen cloud', bright ? 'Something is climbing the sky' : 'It is already coming', `The rock thrown out of the crater is in space and spreading. ${cap(spell(riseS))} after impact it stands above your ${toward}ern horizon, a wall of beads and dust thousands of kilometres high. ${up ? (bright ? 'The low Sun lights the side that faces you: a pale dome, growing.' : 'You cannot see it. The side facing you is in shadow, and the bright air in front hides it, the way the day sky hides the stars.') : 'It is in the Earth\'s shadow, and hides the stars one after another.'}`, 'our calculation');
    }
    add(w.pS, 'p', 'first tremor', 'The first tremor', `The fastest waves have come through the Earth itself, not along it: ${spell(w.pS)} for ${km(place.rKm)} km. A light, quick trembling.`, 'computed');
    if (sunGoneS != null) add(sunGoneS, 'sunout', 'Sun goes out', 'The Sun goes out', byDust ? `The dust has reached the sky above you. In ${spell(sunGoneS - half)} the Sun fades from half its strength to nothing.`
        : `The edge of the rock cloud crosses the Sun. ${sunGoneS - half < 60 ? 'In less than a minute' : `In ${spell(sunGoneS - half)}`} ${glowLux(place, sunGoneS) > 50 ? 'the last of the daylight goes. It does not get dark: the sky itself is already glowing.' : `day turns to night, and the dark sweeps in from the ${toward}. It is like a total eclipse, except that nothing will uncover it.`}${w.arrivalS > sunGoneS + 60 && !close ? ' The strong shaking has not even arrived.' : ''}`, byDust ? 'our dust model' : 'our calculation');
    add(w.sS, 's', 'second waves', 'It comes again, harder', `The second kind of wave, slower through the rock, and sideways: ${spell(w.sS)} after impact.`, 'computed');
    if (!near) add(glowS, 'glow', 'horizon glows', 'The horizon starts to glow', `The first rock is falling back into the air, far off toward the crater. Each bead comes in at several kilometres a second and glows, 70 km up. A dull red line opens along the ${toward}ern horizon and starts to climb.`, 'computed');
    add(w.arrivalS + w.trainS * 0.3, 'r', 'ground rolls', 'The ground rolls', `The surface waves. The ground heaves up and down ${w.displacementM >= 1 ? `${w.displacementM.toFixed(1)} m` : `${Math.round(w.displacementM * 100)} cm`}, slowly, one swell every ${Math.round(w.periodS)} seconds, for ${spell(w.trainS)}. ${close ? 'It is hard to stay standing.' : 'You feel it in your balance more than you see it.'}`, 'computed');
    const hot = pulse.peakWm2 > 5e4, sk = lightAt(place, hour, pulse.peakS, quick);
    add(pulse.peakS, 'sky', hot ? 'sky burns' : 'sky glows', hot ? 'The whole sky burns' : 'The whole sky glows', `Rock is falling into the air everywhere above you${hot ? `. The heat on your skin is ${(peakHeat.loWm2 / 1000).toFixed(0)} to ${(peakHeat.hiWm2 / 1000).toFixed(0)} times full sunlight; the people who worked it out compared it to an oven set to broil. Most of it is infrared: to the eye the sky is a dull orange, about ${round2(sk.glow)} lux` : `, thinly this far away, but for hours. The heat is ${round2(peakHeat.loWm2)} to ${round2(peakHeat.hiWm2)} W/m², less than full sunlight; the light is a dim red-orange, about ${round2(sk.glow)} lux`}. And it is silent. It is happening 70 km up, where there is almost no air to carry a sound.`, 'published heat, our timing');
    if (place.key === 'tanis') add(water0.startS + SURGE.lastS * 0.24, 'surge', 'river rises', 'The river comes the wrong way', `The shaking has set the inland sea rocking, and it pushes up the river, against the current. At Tanis the water climbed at least ${TANIS_PAPER.runupM} m, twice, and buried fish with beads of impact glass in their gills. That bed is how we know.`, 'published height, sketched timing');
    const big = beads.classes[beads.classes.length - 1], many = beads.at(beads.halfS).grainsM2S;
    add(beads.firstS + 0.35 * pulse.durationS, 'first', 'first beads', 'It starts to rain glass', `The biggest beads, ${place.biggestMm} mm across, reach the ground first. They took ${spell(big.fallS)} to sink through the last 70 km of air, and they are no longer hot.`, 'computed');
    add(beads.halfS, 'hail', 'beads pour', 'Glass sand pours down', `Half of it has landed: beads ${place.grainMm[0]} to ${place.grainMm[1]} mm across, about ${round2(many)} on every square metre each second. They will lie ${beads.depthMm < 10 ? beads.depthMm.toFixed(0) : beads.depthMm < 95 ? Math.round(beads.depthMm) : Math.round(beads.depthMm / 10) * 10} mm deep.`, 'computed');
    add(blast.arrivalS + 8, 'blast', 'blast arrives', close ? 'The blast' : 'Now you hear it', `The sound of the impact, ${spell(blast.arrivalS)} late. ${blast.overpressurePa > 5000 ? 'It is not a sound any more but a wall of air' : 'Even here it is a blow, not a sound'}: ${blast.overpressurePa >= 1e4 ? `${Math.round(blast.overpressurePa / 1000)}` : (blast.overpressurePa / 1000).toFixed(1)} kPa, with a wind of ${Math.round(blast.windMs)} m/s behind it. ${blast.treesDown > 0.95 ? 'No tree stays standing.' : blast.treesDown > 0.05 ? `At that speed about ${Math.round(blast.treesDown * 10) * 10} % of trees go down.` : 'Strong enough to break windows, had there been any, on the far side of the world.'}`, 'computed, a rough figure this far out');
    if (place.key === 'gulf') add(GULF_ROW.floodMin * 60 + 5, 'sea', 'sea arrives', 'The sea arrives', `The tsunami crosses the old shoreline ${GULF_ROW.floodMin} minutes after impact and keeps rising: ${GULF_ROW.depthM} m of water where you stand, running ${GULF_ROW.inlandKm} km inland. El Mimbral, near here, still holds the bed it left.`, 'computed');
    // the first morning that should have come
    let dawnS = null; for (let t = 600; t < 30 * 3600; t += 120) if (sunAt(place, hour, t).altDeg > 6 && sunAt(place, hour, t - 120).altDeg <= 6) { dawnS = t; break; }
    const lastE = ev.reduce((m, e) => Math.max(m, e.t), 0);
    add(dawnS, 'dawn', 'no morning', 'Morning does not come', `The Sun has been up for half an hour, above the dust. None of it gets down here. In the published climate run this page uses, it stays too dark for any plant to grow for 20 months.`, 'our dust model; the 20 months are the run\'s');
    ev.sort((a, b) => a.t - b.t);
    const endS = 1.04 * Math.max(lastE, dawnS ?? 0) + 600;
    return { place, hour, w, pulse, beads, blast, events: ev, at, sample, beam, cloud, sun0, sunUp: up, riseS, sunGoneS, sunHalfS: half, glowS, endS, clock: standClock(ev, endS), peakHeat, sunShare: (t) => beam(t).left };
}

// ── the clock ───────────────────────────────────────────────────────────────
export const LEAD_S = 12;
/**
 * The slider's clock for one place: every event gets its share of the slider, long waits are squeezed (the stretch
 * between two events grows as the 0.3 power of the wait) and the join is smooth (a monotone cubic through the events), so the
 * pace never jumps. `rate(s)` is how many seconds pass per slider unit there. `perYear`: at least this much of it for every year (where there are
 * seasons to see).
 */
export function standClock(events, endS, { startS = null, perYear = 0 } = {}) {
    const T = startS == null ? [-LEAD_S, 0] : [startS]; for (const e of events) if (e.t > T[T.length - 1] + 1 && e.t <= endS) T.push(e.t);
    if (T[T.length - 1] < endS) T.push(endS);
    const W = T.slice(1).map((t, i) => (i === 0 && startS == null ? 0.55 : Math.max(clamp(((t - T[i]) / 120) ** 0.3, 0.62, 1.9), perYear * (t - T[i]) / 31557600))), sum = W.reduce((a, x) => a + x, 0), S = [0]; for (const x of W) S.push(S[S.length - 1] + x / sum);
    const n = T.length, h = S.slice(1).map((s, i) => s - S[i]), d = T.slice(1).map((t, i) => (t - T[i]) / h[i]), m = new Array(n);
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }     // Fritsch–Butland: never overshoots
    const seg = (s) => { let i = 0; while (i < n - 2 && s > S[i + 1]) i++; return i; };
    const time = (s0) => { const s = clamp(s0, 0, 1), i = seg(s), u = (s - S[i]) / h[i], u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * T[i] + (u3 - 2 * u2 + u) * h[i] * m[i] + (-2 * u3 + 3 * u2) * T[i + 1] + (u3 - u2) * h[i] * m[i + 1]; };
    const slider = (t) => { if (t <= T[0]) return 0; if (t >= T[n - 1]) return 1; let lo = 0, hi = 1; for (let i = 0; i < 50; i++) { const c = (lo + hi) / 2; if (time(c) < t) lo = c; else hi = c; } return (lo + hi) / 2; };
    return { time, slider, rate: (s) => (time(Math.min(1, s + 1e-4)) - time(Math.max(0, s - 1e-4))) / (Math.min(1, s + 1e-4) - Math.max(0, s - 1e-4)), startS: T[0], endS: T[n - 1], stops: T };
}
/** The event being lived through at time t: the last one that has started, or the lead-in. */
export function eventAt(wit, t) {
    let e = null; for (const x of wit.events) if (x.t <= t + 1e-6) e = x;
    if (e) return e;
    const h = localHour(wit.place, wit.hour), hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return { id: 'before', t: -LEAD_S, title: `${wit.place.name}, 66 million years ago`, basis: null,
        text: `You are standing ${wit.place.where}, ${km(wit.place.rKm)} km from the impact, facing it. It is spring in the north, about ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} here${wit.sunUp ? '' : ', and dark'}. The season is recorded in fossil fish; the hour is a choice, because nothing recorded it.` };
}
