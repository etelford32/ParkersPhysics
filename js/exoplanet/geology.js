// js/exoplanet/geology.js — emergent, procedural geography for a rocky planet. PURE.
//
// No exoplanet's surface has been seen. This module does NOT pretend to know
// one: it builds a PLAUSIBLE surface from a seed by running simple versions of
// the processes that shape real ones, so that the landforms are CONSEQUENCES
// of rules, not painted shapes. What is invented is the seed (where the plates
// are, which way they move, where the plumes rise); what follows from it is
// physics with every law named, and every number from memory says so.
//
// THE CHAIN (each step reads only the ones before it):
//   1. PLATES      — a noisy flood fill from seeded points on the sphere; each
//                    plate gets a random Euler pole and a speed of 1–10 cm/yr.
//                    A STAGNANT LID planet has one plate and no boundaries.
//   2. BOUNDARIES  — the RELATIVE velocity of the two plates at each boundary
//                    cell, split into approach and shear: convergent,
//                    divergent or transform (`classifyBoundary`, gated).
//   3. CRUST       — continental vs oceanic (a seeded field cut at the chosen
//                    area fraction); ocean-floor AGE = distance from the
//                    nearest ridge over the local half-spreading rate.
//   4. ELEVATION   — ISOSTASY, not a noise height: continental crust floats
//                    on the mantle by Airy's rule (crust thickness × density
//                    contrast), ocean floor deepens as it cools (GDH1, the
//                    Sea Floor page's own law — imported, never copied), and
//                    each convergent boundary THICKENS crust (a collision
//                    range, a volcanic arc) or bends a plate down (a trench
//                    with its outer rise, the elastic line-load shape).
//                    Everything is computed DRY (no water load); water
//                    loads the floor when the ocean is poured in (step 6).
//   5. VOLCANOES   — mantle plumes. Under a MOVING plate each eruption is
//                    carried away along the plate's own rotation, so hotspot
//                    CHAINS emerge with ages increasing downstream; under a
//                    stagnant lid every eruption piles on one spot and the
//                    shield grows until the STRENGTH CAP stops it.
//   6. THE CAP     — no landform can stand taller than rock can bear:
//                    H_max = 10 km × (g⊕ / g), from memory (verified: false).
//                    Mars's gravity gives ~26 km — Olympus Mons is ~22–26 km
//                    above its plains, which is the point of the law.
//   7. OCEAN       — the water inventory (a global equivalent layer, GEL) is
//                    poured in: sea level is solved so the flooded volume,
//                    WITH the water's own isostatic load, equals the
//                    inventory (exact; gated). Earth's oceans are a 2.62 km GEL.
//   8. EROSION     — where liquid water falls (the climate says where), rivers
//                    route over the land (priority-flood drainage, depressions
//                    filled as lakes), cut by stream power (Braun & Willett's
//                    implicit scheme), and every cubic metre removed is laid
//                    down offshore — MASS IS CONSERVED (gated). A display-scale
//                    sketch of tens of Myr, not a calibrated landscape age.
//   9. UNITS       — each cell is named by the process that made it (ridge,
//                    trench, abyssal plain, shelf, craton, fold mountains,
//                    volcanic arc, rift, volcanic province, sediment fan,
//                    lava plains, highlands, impact basin).
//
// Earth's hypsometry is BIMODAL — continents and ocean floor are two levels —
// because continental and oceanic crust differ in thickness and density. A
// plate-tectonic planet here comes out bimodal for the same reason; a stagnant
// lid without continents does not (gated: that is an emergent property, not a
// target the code was tuned to).
//
// GRID: equirectangular, row 0 = north, longitude −π … π at u = 0 … 1 — the
// SAME layout as model.js temperatureTexture, so the two textures line up.

import { subsidenceDepth, SUBSIDENCE } from '../seafloor/age.js';

// ── constants ──────────────────────────────────────────────────────────────
export const G_EARTH = 9.80665;
export const R_EARTH_KM = 6371.0;
/** Densities (kg m⁻³ / 1000), typical textbook values written from memory. */
export const DENSITY = Object.freeze({ mantle: 3.3, continental: 2.8, oceanic: 2.9, water: 1.03, verified: 'search',
    evidence: 'search results 2026-12-11: the standard teaching set for Airy isostasy — continental 2.8, oceanic 2.9 (Nature 1984: 2.89 ± 0.04), mantle 3.3, seawater ~1.03 g cm⁻³; published averages range 2.6–3.4, so it is a simplification' });
/** Crust thicknesses (km): continental and oceanic, Earth's typical values. */
export const CRUST_KM = Object.freeze({ continental: 35, oceanic: 7, stagnant: 45 });
/** The tallest a landform can stand on Earth's gravity; scales as 1/g. From memory. */
export const STRENGTH_CAP = Object.freeze({ km: 10, verified: false, basis: 'max relief ~ rock strength / (ρ g)' });
/** Earth's ocean volume as a global equivalent layer (1.335e9 km³ over 5.1e8 km²). */
export const EARTH_GEL_M = 2620;
/** Default water inventories for the page's three water presets (GEL, m). */
export const GEL_PRESETS = Object.freeze({ none: 0, seas: EARTH_GEL_M, ocean: 30000 });
export const SOURCES = Object.freeze({
    subsidence: SUBSIDENCE.name,
    isostasy: 'Airy isostasy (local, equal mass to a compensation depth)',
    flexure: 'Elastic plate under a line load: w = w₀ e^(−x/α) cos(x/α) (Turcotte & Schubert)',
    erosion: 'Stream-power incision, implicit (Braun & Willett 2013)',
    drainage: 'Priority-flood depression filling (Barnes et al. 2014)',
    cone: 'Shield volcano as a cone of 5° flank slope',
    verified: false,
});

/** Geologic units — a cell is named by the process that made it. */
export const UNITS = Object.freeze([
    // colour: the renderer's sRGB pick (bare rock and sediment — NO vegetation
    // is drawn, because nothing is known about life on any of these worlds)
    { id: 0, key: 'abyssal', name: 'Abyssal plain (old ocean floor)', colour: [0.30, 0.30, 0.32] },
    { id: 1, key: 'ridge', name: 'Mid-ocean ridge (new ocean floor)', colour: [0.24, 0.24, 0.26] },
    { id: 2, key: 'trench', name: 'Subduction trench', colour: [0.20, 0.20, 0.22] },
    { id: 3, key: 'shelf', name: 'Continental shelf (flooded continent)', colour: [0.52, 0.46, 0.38] },
    { id: 4, key: 'craton', name: 'Continental lowland / craton', colour: [0.50, 0.41, 0.32] },
    { id: 5, key: 'orogen', name: 'Fold mountains (collision)', colour: [0.56, 0.52, 0.48] },
    { id: 6, key: 'arc', name: 'Volcanic arc', colour: [0.36, 0.32, 0.30] },
    { id: 7, key: 'rift', name: 'Rift valley', colour: [0.46, 0.35, 0.27] },
    { id: 8, key: 'volcanic', name: 'Volcanic province (plume)', colour: [0.22, 0.21, 0.21] },
    { id: 9, key: 'sediment', name: 'Sediment fan / delta', colour: [0.66, 0.57, 0.44] },
    { id: 10, key: 'plains', name: 'Lava plains', colour: [0.33, 0.31, 0.30] },
    { id: 11, key: 'highland', name: 'Highlands (thick crust)', colour: [0.58, 0.53, 0.47] },
    { id: 12, key: 'basin', name: 'Impact basin', colour: [0.42, 0.40, 0.38] },
    { id: 13, key: 'melt', name: 'Magma ocean / crust rafts', colour: [0.10, 0.06, 0.05] },
]);
const U = Object.fromEntries(UNITS.map(u => [u.key, u.id]));

/**
 * WORLD TYPES — named bundles of the reader's own choices (tectonic regime,
 * water inventory, continental crust, plate count, a supercontinent clump,
 * and the atmosphere/water presets of model.js). Each is a WHAT-IF: picking
 * one changes the inputs, never the physics, and the climate still follows
 * the real star and orbit (a "desert world" around a hot star is still hot).
 * 'auto' means the planet's own defaults.
 */
export const WORLD_TYPES = Object.freeze([
    { id: 'auto', name: 'This planet (defaults)', blurb: 'The page’s default assumptions for this planet.' },
    { id: 'earthlike', name: 'Earth-like', regime: 'mobile', gelM: EARTH_GEL_M, continentalFraction: 0.35, atmosphere: 'earth', water: 'seas',
        blurb: 'Moving plates, Earth’s air and Earth’s amount of water.' },
    { id: 'supercontinent', name: 'Supercontinent', regime: 'mobile', gelM: EARTH_GEL_M, continentalFraction: 0.33, continentClump: 0.85, nPlates: 8, atmosphere: 'earth', water: 'seas',
        blurb: 'Earth’s ingredients, with the continental crust gathered on one side — like Pangaea.' },
    { id: 'archipelago', name: 'Archipelago world', regime: 'mobile', gelM: 4200, continentalFraction: 0.18, nPlates: 22, atmosphere: 'earth', water: 'seas',
        blurb: 'Little continental crust, many plates and more water: island arcs and small land masses.' },
    { id: 'scattered', name: 'Many small continents', regime: 'mobile', gelM: EARTH_GEL_M, continentalFraction: 0.33, continentGrain: 2.4, nPlates: 16, atmosphere: 'earth', water: 'seas',
        blurb: 'Earth’s ingredients broken into many small land masses: no place is far from the sea.' },
    { id: 'equatorial', name: 'Equatorial continents', regime: 'mobile', gelM: EARTH_GEL_M, continentalFraction: 0.33, continentLatBias: -0.8, atmosphere: 'earth', water: 'seas',
        blurb: 'The land gathered in a belt around the equator, the poles open sea.' },
    { id: 'polar', name: 'Polar continents', regime: 'mobile', gelM: EARTH_GEL_M, continentalFraction: 0.33, continentLatBias: 0.8, atmosphere: 'earth', water: 'seas',
        blurb: 'The land gathered at the poles, where it can carry ice sheets; the tropics are open sea.' },
    { id: 'ocean', name: 'Ocean world', regime: 'mobile', gelM: 30000, continentalFraction: 0.3, atmosphere: 'earth', water: 'ocean',
        blurb: 'Thirty kilometres of water: nothing stands above the sea.' },
    { id: 'desert', name: 'Desert world', regime: 'mobile', gelM: 60, continentalFraction: 0.6, atmosphere: 'earth', water: 'seas',
        blurb: 'Earth’s air with about 2 % of Earth’s water: lakes and seas only in the deepest basins.' },
    { id: 'mars', name: 'Mars-like', regime: 'stagnant', gelM: 0, atmosphere: 'mars', water: 'none',
        blurb: 'One rigid shell, thin CO₂ air, no surface water: giant volcanoes and old basins.' },
    { id: 'venus', name: 'Venus-like', regime: 'stagnant', gelM: 0, atmosphere: 'venus', water: 'none',
        blurb: 'One rigid shell under a thick CO₂ atmosphere, no water.' },
]);

export const REGIMES = Object.freeze({
    mobile: 'Plate tectonics (mobile lid)',
    stagnant: 'Stagnant lid (one rigid shell)',
    magma: 'Magma ocean (no lasting crust)',
});

// ── seeded randomness and noise ────────────────────────────────────────────
export function rng(seed) {
    let a = (Math.floor(seed * 1e6) ^ 0x9e3779b9) >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Seeded 3-D gradient noise (Perlin-style) and fractal sum, in [−1, 1]-ish. */
export function makeNoise(seed) {
    const r = rng(seed + 0.123);
    const perm = new Uint8Array(512);
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    const G = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
    const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
    const grad = (h, x, y, z) => { const g = G[h % 12]; return g[0] * x + g[1] * y + g[2] * z; };
    function noise(x, y, z) {
        const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
        x -= X; y -= Y; z -= Z;
        const xi = X & 255, yi = Y & 255, zi = Z & 255;
        const u = fade(x), v = fade(y), w = fade(z);
        const A = perm[xi] + yi, AA = perm[A] + zi, AB = perm[A + 1] + zi;
        const B = perm[xi + 1] + yi, BA = perm[B] + zi, BB = perm[B + 1] + zi;
        const l = (a, b, t) => a + t * (b - a);
        return l(l(l(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u),
            l(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
        l(l(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u),
            l(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v), w);
    }
    function fbm(x, y, z, oct = 5) {
        let a = 0.5, s = 0, f = 1;
        for (let i = 0; i < oct; i++) { s += a * noise(x * f, y * f, z * f); f *= 2.03; a *= 0.5; }
        return s * 1.6;
    }
    return { noise, fbm };
}

// ── the grid ───────────────────────────────────────────────────────────────
/** A grid cell's area (the ONE copy; `makeGrid` and history.js `fromPlain` attach it). */
export const cellAreaOf = (area, width) => k => area[(k / width) | 0];

export function makeGrid(width = 360, height = 180) {
    const n = width * height;
    const lat = new Float64Array(height), lon = new Float64Array(width);
    const area = new Float64Array(height);              // per cell, fraction of the sphere
    for (let j = 0; j < height; j++) {
        lat[j] = Math.PI / 2 - (j + 0.5) * Math.PI / height;
        const top = Math.PI / 2 - j * Math.PI / height, bot = top - Math.PI / height;
        area[j] = (Math.sin(top) - Math.sin(bot)) / (2 * width);   // exact: Σ = 1
    }
    for (let i = 0; i < width; i++) lon[i] = -Math.PI + (i + 0.5) * 2 * Math.PI / width;
    const xyz = new Float64Array(3 * n);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i, c = Math.cos(lat[j]);
        xyz[3 * k] = c * Math.cos(lon[i]); xyz[3 * k + 1] = Math.sin(lat[j]); xyz[3 * k + 2] = -c * Math.sin(lon[i]);
    }
    // 8 neighbours with longitude wrap; across a pole the neighbour is the
    // same row half a turn away (so plates and rivers can cross the pole).
    const nb = new Int32Array(8 * n), nbAng = new Float64Array(8 * n);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i;
        let m = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            if (!dj && !di) continue;
            let jj = j + dj, ii = i + di;
            if (jj < 0) { jj = 0; ii += width / 2; } else if (jj >= height) { jj = height - 1; ii += width / 2; }
            ii = ((ii % width) + width) % width;
            const q = jj * width + ii;
            nb[8 * k + m] = q === k ? -1 : q;
            const d = xyz[3 * k] * xyz[3 * q] + xyz[3 * k + 1] * xyz[3 * q + 1] + xyz[3 * k + 2] * xyz[3 * q + 2];
            nbAng[8 * k + m] = Math.acos(Math.min(1, Math.max(-1, d)));
            m++;
        }
    }
    return { width, height, n, lat, lon, area, xyz, nb, nbAng, cellArea: cellAreaOf(area, width), radiusKm: R_EARTH_KM };
}

// The page frame: scene (x, y, z) with +X at lon 0, +Y north, −Z at 90° E —
// the canonical js/geo/coords.js frame (and the same as xyz above).
export function latLonToXYZ(lat, lon) { const c = Math.cos(lat); return [c * Math.cos(lon), Math.sin(lat), -c * Math.sin(lon)]; }
export function xyzToLatLon(x, y, z) { return [Math.asin(Math.max(-1, Math.min(1, y))), Math.atan2(-z, x)]; }

// ── a binary heap of (key, value) ──────────────────────────────────────────
export class Heap {
    constructor(cap) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
    push(key, val) {
        if (this.n >= this.k.length) { const k = new Float64Array(this.k.length * 2); k.set(this.k); this.k = k; const v = new Int32Array(this.v.length * 2); v.set(this.v); this.v = v; }
        let i = this.n++;
        while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= key) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
        this.k[i] = key; this.v[i] = val;
    }
    pop() {
        const key = this.k[0], val = this.v[0];
        const lk = this.k[--this.n], lv = this.v[this.n];
        let i = 0;
        for (;;) {
            let c = 2 * i + 1; if (c >= this.n) break;
            if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
            if (this.k[c] >= lk) break;
            this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
        }
        this.k[i] = lk; this.v[i] = lv;
        this.lastKey = key;
        return val;
    }
}

/** The noisy cost field plates grow across (irregular, not Voronoi, outlines). */
export function plateRoughness(grid, noise) {
    const rough = new Float64Array(grid.n), { xyz } = grid;
    for (let k = 0; k < grid.n; k++) rough[k] = Math.exp(0.9 * noise.fbm(xyz[3 * k] * 2.2, xyz[3 * k + 1] * 2.2, xyz[3 * k + 2] * 2.2, 4));
    return rough;
}

/**
 * Grow plates from their seed cells across the sphere (Dijkstra on a noisy
 * cost; a faster-growing plate gets bigger). Writes plate ids into `plate`
 * (Int32Array filled with −1). ≤ 64 plates.
 */
export function floodPlates(grid, plates, rough, plate) {
    const { n, nb, nbAng } = grid;
    const heap = new Heap(n * 2);
    for (const pl of plates) heap.push(0, pl.seedCell * 64 + pl.id);
    while (heap.n) {
        const v = heap.pop(), cost = heap.lastKey;
        const k = (v / 64) | 0, p = v % 64;
        if (plate[k] >= 0) continue;
        plate[k] = p;
        for (let m = 0; m < 8; m++) {
            const q = nb[8 * k + m]; if (q < 0 || plate[q] >= 0) continue;
            heap.push(cost + nbAng[8 * k + m] * rough[q] / plates[p].growth, q * 64 + p);
        }
    }
    return plate;
}

/** The soft strength cap on a construct's relief (km): ~linear below capKm, → capKm above. */
export function capRelief(x, capKm) { return Number.isFinite(capKm) && x > 0 ? x / Math.pow(1 + (x / capKm) ** 6, 1 / 6) : x; }

// Rotation of vector v about unit axis a by angle t (Rodrigues).
export function rotate(v, a, t) {
    const c = Math.cos(t), s = Math.sin(t);
    const d = a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
    const x = [a[1] * v[2] - a[2] * v[1], a[2] * v[0] - a[0] * v[2], a[0] * v[1] - a[1] * v[0]];
    return [v[0] * c + x[0] * s + a[0] * d * (1 - c), v[1] * c + x[1] * s + a[1] * d * (1 - c), v[2] * c + x[2] * s + a[2] * d * (1 - c)];
}

/**
 * Plate velocity (cm/yr) at unit position r for a plate rotating about unit
 * pole `pole` at angular rate omega (rad/yr), on a planet of radius R (km):
 * v = ω × r · R.
 */
export function plateVelocity(pole, omega, r, radiusKm) {
    const s = omega * radiusKm * 1e5;    // km → cm
    return [s * (pole[1] * r[2] - pole[2] * r[1]), s * (pole[2] * r[0] - pole[0] * r[2]), s * (pole[0] * r[1] - pole[1] * r[0])];
}

/**
 * Classify a plate boundary from the two plates' velocities at the boundary
 * and the unit tangent normal n pointing FROM plate A TOWARD plate B.
 * approach > 0: A moves toward B (convergent); < 0: apart (divergent).
 * A boundary whose shear dominates and whose approach is under 1 cm/yr is a
 * transform. Rates in cm/yr.
 */
export function classifyBoundary(vA, vB, n) {
    const d = [vA[0] - vB[0], vA[1] - vB[1], vA[2] - vB[2]];
    const approach = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    const sx = d[0] - approach * n[0], sy = d[1] - approach * n[1], sz = d[2] - approach * n[2];
    const shear = Math.hypot(sx, sy, sz);
    let kind;
    if (Math.abs(approach) < Math.max(1, 0.5 * shear)) kind = 'transform';
    else kind = approach > 0 ? 'convergent' : 'divergent';
    return { kind, approach, shear };
}

/** Airy isostasy: surface height (km) of a crustal column of thickness t (km)
 *  and density ρc floating on mantle, relative to a column with no crust. */
export function airyHeightKm(tKm, rhoCrust, rhoMantle = DENSITY.mantle) { return tKm * (rhoMantle - rhoCrust) / rhoMantle; }

/** Cone height (km) of a shield of volume V (km³) with flank slope θ: V = π h³ / (3 tan²θ). */
export function coneHeightKm(volumeKm3, slopeDeg = 5) {
    const t = Math.tan(slopeDeg * Math.PI / 180);
    return Math.cbrt(3 * volumeKm3 * t * t / Math.PI);
}

/** The strength cap (km) on a planet of surface gravity g (m s⁻²). */
export function strengthCapKm(g) { return STRENGTH_CAP.km * G_EARTH / g; }

/** Elastic plate under a line load at x = 0 (broken plate): the deflection
 *  shape, unit amplitude, flexural parameter α. w(0) = 1; the outer rise is
 *  the negative lobe at x = 3πα/4 … */
export function flexureShape(x, alpha) { const s = x / alpha; return Math.exp(-s) * Math.cos(s); }

/** Ocean-floor elevation (km, DRY = without the water load) relative to a
 *  zero-age ridge crest, from GDH1. GDH1 is a water-loaded law: unloading
 *  shrinks the subsidence by (ρm − ρw)/ρm. */
export function oceanFloorDryKm(ageMyr) {
    const loaded = subsidenceDepth(Math.max(0, ageMyr)) - SUBSIDENCE.d0;      // m below the crest, water-loaded
    return -loaded / 1000 * (DENSITY.mantle - DENSITY.water) / DENSITY.mantle;
}

/** Flooded-volume factor: a column of dry depth x below sea level holds
 *  x·ρm/(ρm − ρw) of water once the water's own weight has pressed it down. */
export const WATER_LOAD_FACTOR = DENSITY.mantle / (DENSITY.mantle - DENSITY.water);

/**
 * Solve the sea level S (km, dry datum) that holds a water inventory of
 * gelKm (global equivalent layer) over a dry surface h (km): Σ area · max(S − h, 0)
 * · WATER_LOAD_FACTOR = gelKm. Exact to the bisection tolerance; S is null
 * when there is no water.
 */
export function solveSeaLevel(h, area, gelKm, { width } = {}) {
    if (!(gelKm > 0)) return null;
    const n = h.length;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < n; k++) { if (h[k] < lo) lo = h[k]; if (h[k] > hi) hi = h[k]; }
    const vol = S => { let v = 0; for (let k = 0; k < n; k++) { const d = S - h[k]; if (d > 0) v += d * area[(k / width) | 0]; } return v * WATER_LOAD_FACTOR; };
    // above the highest point the volume grows linearly: solve that branch exactly
    const vTop = vol(hi);
    if (vTop <= gelKm) return hi + (gelKm - vTop) / WATER_LOAD_FACTOR;
    for (let it = 0; it < 80; it++) { const m = 0.5 * (lo + hi); if (vol(m) < gelKm) lo = m; else hi = m; }
    return 0.5 * (lo + hi);
}

/** Which regime a planet gets by default (an ASSUMPTION, labelled on the page). */
export function defaultRegime({ massEarth, liquidWater, moltenFraction }) {
    if (moltenFraction > 0.5) return { regime: 'magma', why: 'most of the surface is above rock’s melting point' };
    if (!liquidWater) return { regime: 'stagnant', why: 'no liquid water — water is thought to weaken faults enough for plates to move (an open question)' };
    if (massEarth < 0.3) return { regime: 'stagnant', why: 'a small planet cools fast and its lid thickens (as on Mars)' };
    return { regime: 'mobile', why: 'liquid water and an Earth-like size: plates assumed to move (whether super-Earths have plates is debated)' };
}

// ── the build ──────────────────────────────────────────────────────────────
/**
 * Build one planet's geology.
 * @param {object} o
 *   seed           number — everything random derives from it
 *   gravity        m s⁻² (strength cap)
 *   radiusEarth    R⊕ (km scale of the grid)
 *   regime         'mobile' | 'stagnant' | 'magma'
 *   gelM           water inventory, global equivalent layer (m)
 *   continentalFraction  share of the surface under continental crust (mobile lid)
 *   runoffAt(lat, lon) → 0…1, where liquid water falls (optional; no erosion without it)
 *   erosionSteps   number of implicit stream-power steps (0 = none)
 *   nPlates, nPlumes, continentClump   the reader's overrides (null/0 = automatic)
 *   width, height  grid
 *   options.cap    false disables the strength cap (the gate's negative control)
 */
export function buildTectonics(o) { return reliefFromState(initialState(o), o); }

/** The cell of the grid that holds a unit vector. */
export function cellOfGrid(grid, x, y, z) {
    const { width, height } = grid;
    const [la, lo] = xyzToLatLon(x, y, z);
    const j = Math.min(height - 1, Math.max(0, Math.floor((Math.PI / 2 - la) / Math.PI * height)));
    const i = ((Math.floor((lo + Math.PI) / (2 * Math.PI) * width) % width) + width) % width;
    return j * width + i;
}

/**
 * The first half of the build: the plates and where the continental crust
 * is. The history engine (evolution.js) moves this STATE through time and
 * hands each instant back to `reliefFromState` — so a planet's past and its
 * snapshot are drawn by the same code. `draws` counts the random numbers
 * used, so the relief continues the SAME random sequence (bit-identity with
 * the single-call build is gated).
 */
export function initialState(o) {
    const t0 = Date.now();
    const width = o.width || 360, height = o.height || 180;
    const grid = makeGrid(width, height);
    const { n, xyz, area } = grid;
    grid.radiusKm = (o.radiusEarth || 1) * R_EARTH_KM;
    const cellArea = k => area[(k / width) | 0];
    const R = (o.radiusEarth || 1) * R_EARTH_KM;
    const g = o.gravity || G_EARTH;
    const regime = o.regime || 'mobile';
    const seed = o.seed ?? 1;
    const r0 = rng(seed);
    let draws = 0;
    const rand = () => { draws++; return r0(); };
    const N1 = makeNoise(seed), N2 = makeNoise(seed + 71.3);
    const P = k => [xyz[3 * k], xyz[3 * k + 1], xyz[3 * k + 2]];
    const cellOf = (x, y, z) => cellOfGrid(grid, x, y, z);

    // ── 1. plates ──
    const plate = new Int32Array(n).fill(-1);
    const plates = [];
    const nPlatesAuto = regime === 'mobile' ? Math.max(5, Math.min(28, Math.round(10 * (o.radiusEarth || 1) ** 2 * (0.8 + 0.5 * rand())))) : 1;
    // The reader may choose the number of plates (2–40); the auto rule above
    // still draws its random number, so every other draw is unchanged.
    const nPlates = regime === 'mobile' && o.nPlates > 0 ? Math.max(2, Math.min(40, Math.round(o.nPlates))) : nPlatesAuto;
    for (let p = 0; p < nPlates; p++) {
        const z = 2 * rand() - 1, th = 2 * Math.PI * rand(), s = Math.sqrt(1 - z * z);
        const seedCell = cellOf(s * Math.cos(th), z, s * Math.sin(th));
        const pz = 2 * rand() - 1, pth = 2 * Math.PI * rand(), ps = Math.sqrt(1 - pz * pz);
        const speedCm = 1 + 9 * rand();                                      // at 90° from the pole
        plates.push({
            id: p, seedCell, growth: 0.55 + 0.9 * rand(),
            pole: [ps * Math.cos(pth), pz, ps * Math.sin(pth)],
            omega: regime === 'mobile' ? speedCm / (R * 1e5) : 0,             // rad/yr
            speedCm: regime === 'mobile' ? speedCm : 0,
            continentBias: rand(),
        });
    }
    floodPlates(grid, plates, plateRoughness(grid, N1), plate);
    const plateArea = new Float64Array(nPlates);
    for (let k = 0; k < n; k++) plateArea[plate[k]] += cellArea(k);
    plates.forEach((p, i) => { p.area = plateArea[i]; });

    // ── 3a. crust type ──
    const continental = new Uint8Array(n);
    let fc = regime === 'mobile' ? (o.continentalFraction ?? (0.28 + 0.17 * rand())) : 0;
    fc = Math.max(0, Math.min(0.9, fc));
    if (fc > 0) {
        const f = new Float64Array(n);
        // CLUMP gathers the continental crust toward one side of the planet
        // (a supercontinent) — a degree-1 term on its own seeded axis, so
        // clump 0 is EXACTLY the field without it (gated).
        const clump = Math.max(0, Math.min(1, o.continentClump || 0));
        const cr = rng(seed + 5.5), cz = 2 * cr() - 1, cth = 2 * Math.PI * cr(), cs = Math.sqrt(1 - cz * cz);
        const cax = [cs * Math.cos(cth), cz, cs * Math.sin(cth)];
        // GRAIN sets the size of the pieces: the crust field's wavelength is
        // divided by it and the plates' own bias fades as it grows, so 0.5 is
        // a few broad continents and 3 a scatter of small ones. LATITUDE BIAS
        // pulls the crust toward the poles (+) or the equator (−) with a
        // degree-2 term. Both are the reader's what-ifs; at 1 and 0 the field
        // is EXACTLY the one without them (gated).
        const grain = o.continentGrain > 0 ? Math.max(0.4, Math.min(4, o.continentGrain)) : 1;
        const latBias = Math.max(-1, Math.min(1, o.continentLatBias || 0));
        const fq = 1.4 * grain, wBias = grain === 1 ? 0.8 : 0.8 / grain;
        for (let k = 0; k < n; k++) {
            const [x, y, z] = P(k);
            f[k] = N2.fbm(x * fq, y * fq, z * fq, 5) + wBias * (plates[plate[k]].continentBias - 0.5);
            if (clump > 0) f[k] += 2.4 * clump * (x * cax[0] + y * cax[1] + z * cax[2]);
            if (latBias !== 0) f[k] += 1.6 * latBias * (1.5 * y * y - 0.5);
        }
        const thr = areaQuantile(f, grid, 1 - fc);
        for (let k = 0; k < n; k++) continental[k] = f[k] > thr ? 1 : 0;
    }
    return { o, t0, width, height, grid, R, g, regime, seed, plate, plates, nPlates, fc, continental, draws };
}

/**
 * The second half: boundaries, ocean-floor age, mountains, trenches,
 * volcanoes, the dry surface. `carried` (from the history engine) may supply
 * the ocean floor's AGE and the accumulated collisional thickening (OROGEN)
 * that a single instant cannot know; without it both are derived here, as
 * the snapshot always has. `stagnantAgeMyr` (in o) is how long a stagnant
 * lid's volcanoes have been piling up.
 */
export function reliefFromState(st, o = st.o, carried = null) {
    const tStart = Date.now();
    const { width, height, grid, R, g, regime, seed, plate, plates, nPlates, fc, continental } = st;
    const { n, xyz, nb, nbAng, area } = grid;
    const rand = rng(seed);
    for (let i = 0; i < st.draws; i++) rand();
    const N1 = makeNoise(seed), N2 = makeNoise(seed + 71.3);
    const capKm = o.cap === false ? Infinity : strengthCapKm(g);
    const P = k => [xyz[3 * k], xyz[3 * k + 1], xyz[3 * k + 2]];
    const cellOf = (x, y, z) => cellOfGrid(grid, x, y, z);

    // ── 2. boundaries ──
    const bKind = new Int8Array(n);           // 0 none, 1 convergent, 2 divergent, 3 transform
    const bRate = new Float64Array(n), bOther = new Int32Array(n).fill(-1);
    const boundaryKm = { convergent: 0, divergent: 0, transform: 0 };
    const vel = k => { const p = plates[plate[k]]; return plateVelocity(p.pole, p.omega, P(k), R); };
    if (regime === 'mobile') {
        for (let k = 0; k < n; k++) {
            let best = null;
            for (const m of [1, 3, 4, 6]) {                                  // N, W, E, S
                const q = nb[8 * k + m]; if (q < 0 || plate[q] === plate[k]) continue;
                const r = P(k), rq = P(q);
                const d = [rq[0] - r[0], rq[1] - r[1], rq[2] - r[2]];
                const dr = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
                const t = [d[0] - dr * r[0], d[1] - dr * r[1], d[2] - dr * r[2]];
                const tl = Math.hypot(...t) || 1;
                const nrm = [t[0] / tl, t[1] / tl, t[2] / tl];
                const c = classifyBoundary(vel(k), plateVelocity(plates[plate[q]].pole, plates[plate[q]].omega, r, R), nrm);
                const mag = Math.abs(c.approach) + c.shear;
                if (!best || mag > best.mag) best = { ...c, mag, q };
            }
            if (best) {
                bKind[k] = best.kind === 'convergent' ? 1 : best.kind === 'divergent' ? 2 : 3;
                bRate[k] = best.approach; bOther[k] = best.q;
                boundaryKm[best.kind] += 0.5 * R * Math.PI / height;      // each boundary is two cells wide (both sides)
            }
        }
    }

    // Multi-source Dijkstra inside each plate, from the cells a predicate picks.
    function distanceFrom(isSource) {
        const dist = new Float64Array(n).fill(Infinity), src = new Int32Array(n).fill(-1);
        const heap = new Heap(n * 2);
        for (let k = 0; k < n; k++) if (isSource(k)) { dist[k] = 0; src[k] = k; heap.push(0, k); }
        while (heap.n) {
            const k = heap.pop(); const dk = heap.lastKey;
            if (dk > dist[k]) continue;
            for (let m = 0; m < 8; m++) {
                const q = nb[8 * k + m]; if (q < 0 || plate[q] !== plate[k]) continue;
                const d = dk + nbAng[8 * k + m] * R;
                if (d < dist[q]) { dist[q] = d; src[q] = src[k]; heap.push(d, q); }
            }
        }
        return { dist, src };
    }

    // ── 3b. ocean-floor age ──
    const age = new Float64Array(n).fill(NaN);
    if (carried?.age) { for (let k = 0; k < n; k++) if (!continental[k]) age[k] = carried.age[k]; }
    else {
    const ridge = distanceFrom(k => bKind[k] === 2 && !continental[k]);
    // A plate with no ridge of its own still has a youngest edge — the one it
    // is moving away from; without a ridge to measure from, its floor ages
    // from its boundary at the plate's own half-speed, starting old (60 Myr).
    const edge = distanceFrom(k => bKind[k] > 0 && !continental[k]);
    for (let k = 0; k < n; k++) {
        if (continental[k]) continue;
        const s = ridge.src[k];
        if (s < 0) {
            const v = Math.max(plates[plate[k]].speedCm / 2, 1) * 10;
            age[k] = Math.min(180, 60 + (Number.isFinite(edge.dist[k]) ? edge.dist[k] : 3000) / v);
            continue;
        }
        const halfRateKmPerMyr = Math.max(Math.abs(bRate[s]) / 2, 1) * 10;   // cm/yr → km/Myr
        age[k] = Math.min(180, ridge.dist[k] / halfRateKmPerMyr);
    }
    }

    // ── 4. dry elevation (km relative to a zero-age ridge crest) ──
    const elev = new Float64Array(n);
    const crust = new Float64Array(n);
    const oldFloorKm = oceanFloorDryKm(1000);   // the asymptote: mature ocean floor
    const contAboveOld = airyHeightKm(CRUST_KM.continental, DENSITY.continental) - airyHeightKm(CRUST_KM.oceanic, DENSITY.oceanic);
    const thick = new Float64Array(n);          // crustal thickening (km) from convergence
    const thickArc = new Float64Array(n);
    const thin = new Float64Array(n);
    const flex = new Float64Array(n);           // trench + outer rise (km, not isostatic)
    const role = new Int8Array(n);              // per convergent boundary cell: 1 collision, 2 overriding, 3 subducting
    for (let k = 0; k < n; k++) {
        if (bKind[k] !== 1) continue;
        const q = bOther[k];
        const ck = continental[k], cq = continental[q];
        if (ck && cq) role[k] = 1;
        else if (ck && !cq) role[k] = 2;
        else if (!ck && cq) role[k] = 3;
        else role[k] = (age[k] >= age[q]) ? 3 : 2;                          // ocean–ocean: the older, denser plate sinks
    }
    if (regime === 'mobile') {
        const conv = distanceFrom(k => bKind[k] === 1);
        const rift = distanceFrom(k => bKind[k] === 2 && continental[k]);
        for (let k = 0; k < n; k++) {
            const s = conv.src[k];
            if (s >= 0) {
                const d = conv.dist[k], rate = Math.max(bRate[s], 0);
                if (role[s] === 1) {                                         // collision: thickened crust, a range and a plateau
                    const W = 250 + 60 * rate;
                    if (d < W && !carried?.orogen) thick[k] += Math.min(40, 5 * rate) * (1 - d / W) ** 1.5;
                } else if (role[s] === 2) {                                  // overriding: an arc set back from the trench
                    thickArc[k] += Math.min(continental[k] ? 30 : 22, 4 * rate) * Math.exp(-(((d - 170) / 80) ** 2));
                } else if (role[s] === 3) {                                  // subducting: bent down at the trench
                    const w0 = 2.5 + 0.25 * rate;                            // km
                    flex[k] -= w0 * flexureShape(d, 70);
                }
            }
            if (rift.src[k] >= 0 && continental[k]) {
                const d = rift.dist[k];
                thin[k] += 10 * Math.exp(-((d / 45) ** 2));
            }
        }
    }

    // ── 5. plumes and volcanoes ──
    const volcanoes = [];
    const volc = new Float64Array(n), swell = new Float64Array(n);
    const nPlumesAuto = regime === 'magma' ? 0 : 3 + Math.floor(rand() * 5);
    const nPlumes = regime !== 'magma' && o.nPlumes != null && o.nPlumes >= 0 ? Math.min(16, Math.round(o.nPlumes)) : nPlumesAuto;
    const tanS = Math.tan(5 * Math.PI / 180);
    for (let i = 0; i < nPlumes; i++) {
        const z = 2 * rand() - 1, th = 2 * Math.PI * rand(), s = Math.sqrt(1 - z * z);
        const r0 = [s * Math.cos(th), z, s * Math.sin(th)];
        const c0 = cellOf(...r0);
        const pl = plates[plate[c0]];
        const fluxKm3yr = 0.015 * Math.exp(1.2 * (rand() - 0.5) * 2);       // ~Hawaii's long-term order, invented spread
        const chain = [];
        if (regime === 'mobile' && pl.omega > 0) {
            const dt = 3;                                                     // Myr between edifices
            for (let a = 0; a <= 60; a += dt) {
                // carried by its plate: rotated about the plate's pole by ω·t
                const r = rotate(r0, pl.pole, pl.omega * a * 1e6);
                const hKm = Math.min(coneHeightKm(fluxKm3yr * dt * 1e6), capKm) * Math.exp(-a / 25);
                chain.push({ r, ageMyr: a, hKm });
            }
        } else {
            const vol = fluxKm3yr * (o.stagnantAgeMyr ?? 1000) * 1e6;          // a billion years on one spot (or the history's elapsed time)
            chain.push({ r: r0, ageMyr: 0, hKm: Math.min(coneHeightKm(vol), capKm), capped: coneHeightKm(vol) > capKm });
        }
        volcanoes.push({ lat: xyzToLatLon(...r0)[0], lon: xyzToLatLon(...r0)[1], plate: pl.id, fluxKm3yr, chain });
        for (let k = 0; k < n; k++) {
            const r = P(k);
            const cosd0 = r[0] * r0[0] + r[1] * r0[1] + r[2] * r0[2];
            const d0 = Math.acos(Math.min(1, Math.max(-1, cosd0))) * R;
            if (d0 < 1800) swell[k] = Math.max(swell[k], 1.0 * Math.exp(-((d0 / 700) ** 2)));
            for (const v of chain) {
                const baseKm = v.hKm / tanS;
                const dot = r[0] * v.r[0] + r[1] * v.r[1] + r[2] * v.r[2];
                if (dot < Math.cos(Math.min(Math.PI, baseKm / R))) continue;
                const dd = Math.acos(Math.min(1, Math.max(-1, r[0] * v.r[0] + r[1] * v.r[1] + r[2] * v.r[2]))) * R;
                if (dd < baseKm) volc[k] = Math.max(volc[k], v.hKm * (1 - dd / baseKm) ** 1.2);
            }
        }
    }

    // ── 4 (cont.), 6: assemble the dry surface; cap every construct ──
    const capRel = x => capRelief(x, capKm);
    const stagnantField = new Float64Array(n);
    const basins = [];
    if (regime === 'stagnant') {
        // A one-plate shell: crust thickness varies smoothly (a dichotomy-like
        // degree-1 term plus lumps), floating by Airy; a few old impact basins.
        const ax = latLonToXYZ(Math.asin(2 * rand() - 1), 2 * Math.PI * rand());
        const dich = 0.3 + 0.7 * rand();
        for (let k = 0; k < n; k++) {
            const [x, y, z] = P(k);
            const deg1 = x * ax[0] + y * ax[1] + z * ax[2];
            stagnantField[k] = dich * Math.tanh(2.2 * deg1) + 0.6 * N2.fbm(x * 1.3, y * 1.3, z * 1.3, 5);
        }
        const nB = 2 + Math.floor(rand() * 5);
        for (let b = 0; b < nB; b++) {
            const z = 2 * rand() - 1, th = 2 * Math.PI * rand(), s = Math.sqrt(1 - z * z);
            basins.push({ r: [s * Math.cos(th), z, s * Math.sin(th)], radiusKm: R * (0.05 + 0.18 * rand() ** 2) });
        }
    }
    for (let k = 0; k < n; k++) {
        const [x, y, z] = P(k);
        let h;
        if (regime === 'magma') {
            h = 0.15 * N1.fbm(x * 3, y * 3, z * 3, 4);
            crust[k] = 0;
        } else if (regime === 'stagnant') {
            crust[k] = CRUST_KM.stagnant * (1 + 0.35 * stagnantField[k]);
            h = airyHeightKm(crust[k], DENSITY.oceanic) - airyHeightKm(CRUST_KM.stagnant, DENSITY.oceanic);
            for (const b of basins) {
                const d = Math.acos(Math.min(1, Math.max(-1, x * b.r[0] + y * b.r[1] + z * b.r[2]))) * R / b.radiusKm;
                const depth = 1.2 + 2.5 * Math.min(1, b.radiusKm / 1500);
                if (d < 1.6) h += d < 1 ? -depth * (1 - d * d) + 0.4 * depth * d ** 6 : 0.4 * depth * Math.exp(-(((d - 1) / 0.15) ** 2));
            }
        } else if (continental[k]) {
            const t = CRUST_KM.continental + (carried?.orogen ? carried.orogen[k] : thick[k]) - thin[k];
            crust[k] = t;
            const iso = airyHeightKm(t, DENSITY.continental) - airyHeightKm(CRUST_KM.continental, DENSITY.continental);
            h = oldFloorKm + contAboveOld + capRel(iso) + capRel(airyHeightKm(thickArc[k], DENSITY.continental));
        } else {
            crust[k] = CRUST_KM.oceanic + thickArc[k];
            h = oceanFloorDryKm(age[k]) + capRel(airyHeightKm(thickArc[k], DENSITY.oceanic)) + flex[k];
        }
        // invented small-scale roughness: abyssal hills, uplands
        const rough = regime === 'magma' ? 0 : (continental[k] || regime === 'stagnant' ? 0.35 : 0.15);
        h += rough * N1.fbm(x * 9, y * 9, z * 9, 4);
        h += swell[k] + capRel(volc[k]);
        elev[k] = h;
    }
    const tectonicMaxKm = elev.reduce((m, v) => (v > m ? v : m), -Infinity);

    return {
        o, regime, seed, width, height, grid, R, capKm,
        plate, plates, nPlates, fc, continental, age, crust, elev, bKind, boundaryKm,
        thick: carried?.orogen ? Float64Array.from(carried.orogen) : thick, thin, thickArc, flex, volc, stagnantField, basins, volcanoes, tectonicMaxKm,
        ms: Date.now() - (st.t0 ?? tStart),
    };
}

/**
 * The surface water and what it does: pour in the inventory, erode where it
 * rains, re-level the sea, name every cell. Cheap next to the tectonics, so
 * the page re-runs it when the climate moves and re-uses the tectonics.
 *   gelM, runoffAt, erosionSteps — as in buildGeology
 */
export function finishGeology(t, o = {}) {
    const t0 = Date.now();
    const { regime, seed, width, height, grid, R, capKm, plate, plates, nPlates, fc, continental, age, crust, bKind, boundaryKm,
        thick, thin, thickArc, flex, volc, stagnantField, basins, volcanoes, tectonicMaxKm } = t;
    const { n, area, xyz } = grid;
    const cellArea = k => area[(k / width) | 0];
    const P = k => [xyz[3 * k], xyz[3 * k + 1], xyz[3 * k + 2]];
    const elev = Float64Array.from(t.elev);
    // ── 7. the ocean ──
    const gelKm = Math.max(0, (o.gelM ?? 0) / 1000);
    let seaKm = solveSeaLevel(elev, area, gelKm, { width });

    // ── 8. erosion ──
    let erodedKm3 = 0, depositedKm3 = 0;
    const sediment = new Float64Array(n);
    let drain = null;
    const steps = o.erosionSteps ?? 6;
    const runoff = new Float64Array(n);
    if (o.runoffAt) for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) runoff[j * width + i] = o.runoffAt(grid.lat[j], grid.lon[i]);
    const wet = runoff.some(v => v > 0);
    const sphereKm2 = 4 * Math.PI * R * R;
    if (wet && steps > 0 && regime !== 'magma') {
        const scratch = { dist: new Float64Array(n), seen: new Int32Array(n), stamp: 0, heap: new Heap(4096) };
        const pending = new Float64Array(n);
        for (let s = 0; s < steps; s++) {
            drain = drainage(elev, seaKm, grid, runoff, sphereKm2);
            const before = elev.slice();
            const KDT = 0.07;
            for (const k of drain.order) {
                const r = drain.receiver[k];
                if (r < 0 || drain.ocean[k]) continue;
                if (elev[k] <= elev[r]) continue;                             // a filled depression: a lake, not a slope
                const F = KDT * Math.sqrt(drain.flow[k]) / drain.distKm[k];
                if (F <= 0) continue;
                const hNew = (elev[k] + F * elev[r]) / (1 + F);
                elev[k] = Math.max(hNew, elev[r]);
            }
            // route what was removed to the sea along the receivers
            const load = new Float64Array(n);
            for (let k = 0; k < n; k++) { const dh = before[k] - elev[k]; if (dh > 0) { const v = dh * cellArea(k); load[k] = v; erodedKm3 += v * sphereKm2; } }
            for (let idx = drain.order.length - 1; idx >= 0; idx--) {      // donors before receivers
                const k = drain.order[idx];
                if (!load[k]) continue;
                const r = drain.receiver[k];
                if (r >= 0 && !drain.ocean[k]) { load[r] += load[k]; load[k] = 0; }
            }
            for (let k = 0; k < n; k++) if (load[k] > 0) pending[k] += load[k];
        }
        // The fans are laid down once, after the rivers have cut: what the sea
        // floor receives does not change how the land above it erodes.
        for (let k = 0; k < n; k++) if (pending[k] > 0) depositedKm3 += spreadSediment(k, pending[k], elev, seaKm, grid, sediment, scratch) * sphereKm2;
        seaKm = solveSeaLevel(elev, area, gelKm, { width });
        drain = drainage(elev, seaKm, grid, runoff, sphereKm2);
    }

    // ── final surface: water-loaded where flooded ──
    const datum = seaKm ?? areaQuantile(elev, grid, 0.5);
    const surf = new Float64Array(n);       // km relative to sea level (or to the median on a dry planet), loaded
    const ocean = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
        if (seaKm != null && elev[k] < seaKm) { ocean[k] = 1; surf[k] = -(seaKm - elev[k]) * WATER_LOAD_FACTOR; }
        else surf[k] = elev[k] - datum;
    }
    const river = new Uint8Array(n), lake = new Uint8Array(n);
    const rivers = [];
    if (drain) {
        const land = [];
        for (let k = 0; k < n; k++) if (!ocean[k] && drain.flow[k] > 0) land.push(drain.flow[k]);
        land.sort((a, b) => a - b);
        const thrFlow = Math.max(land.length ? land[Math.floor(land.length * 0.93)] : Infinity, 4e4);
        for (let k = 0; k < n; k++) {
            if (ocean[k]) continue;
            if (drain.filled[k] - elev[k] > 0.02 && drain.flow[k] > 0) lake[k] = 1;
            if (drain.flow[k] >= thrFlow && drain.receiver[k] >= 0) {
                river[k] = 1;
                rivers.push({ from: k, to: drain.receiver[k], flowKm2: drain.flow[k] });
            }
        }
    }

    // ── 9. units ──
    const unit = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
        let u;
        if (regime === 'magma') u = U.melt;
        else if (regime === 'stagnant') {
            u = stagnantField[k] > 0.45 ? U.highland : U.plains;
            for (const b of basins) {
                const r = P(k);
                if (Math.acos(Math.min(1, Math.max(-1, r[0] * b.r[0] + r[1] * b.r[1] + r[2] * b.r[2]))) * R < b.radiusKm) u = U.basin;
            }
        } else if (continental[k]) {
            u = ocean[k] ? U.shelf : U.craton;
            if (thin[k] > 3) u = U.rift;
            if (thickArc[k] > 6) u = U.arc;
            if (thick[k] > 8) u = U.orogen;
        } else {
            u = age[k] < 10 ? U.ridge : U.abyssal;
            if (thickArc[k] > 6) u = U.arc;
            if (flex[k] < -1.2) u = U.trench;
        }
        if (volc[k] > 0.8 && regime !== 'magma') u = U.volcanic;
        if (sediment[k] > 0.25) u = U.sediment;
        unit[k] = u;
    }

    // ── statistics ──
    let oceanA = 0, landSum = 0, landA = 0, depthSum = 0;
    let hi = { k: 0, v: -Infinity }, lo = { k: 0, v: Infinity };
    for (let k = 0; k < n; k++) {
        const a = cellArea(k);
        if (ocean[k]) { oceanA += a; depthSum += -surf[k] * a; } else { landA += a; landSum += surf[k] * a; }
        if (surf[k] > hi.v) hi = { k, v: surf[k] };
        if (surf[k] < lo.v) lo = { k, v: surf[k] };
    }
    const at = k => ({ lat: grid.lat[(k / width) | 0], lon: grid.lon[k % width], km: surf[k], unit: UNITS[unit[k]].key });
    const hyps = hypsometry(surf, grid);
    const unitArea = new Float64Array(UNITS.length);
    for (let k = 0; k < n; k++) unitArea[unit[k]] += cellArea(k);

    return {
        regime, seed, width, height, grid,
        plate, continental, age, crust, elev, surf, ocean, unit, river, lake, sediment, rivers, bKind,
        plates: plates.map(p => ({ id: p.id, area: p.area, speedCm: p.speedCm, pole: p.pole, omega: p.omega })),
        volcanoes, basins,
        seaKm, datumKm: datum, gelKm, capKm, tectonicMaxKm,
        stats: {
            plates: nPlates, continentalFraction: fc,
            oceanFraction: oceanA, landFraction: landA,
            meanLandKm: landA > 0 ? landSum / landA : null,
            meanOceanDepthKm: oceanA > 0 ? depthSum / oceanA : null,
            highest: at(hi.k), deepest: at(lo.k),
            boundaryKm, erodedKm3, depositedKm3,
            continents: countComponents(k => !ocean[k], grid, 0.002),
            landMasses: landMasses(ocean, grid),
            hypsometry: hyps,
            unitArea: Array.from(unitArea),
            lakes: lake.reduce((s, v) => s + v, 0),
        },
        ms: Date.now() - t0 + t.ms,
    };
}

/** The whole build in one call (tectonics, then water and erosion). */
export function buildGeology(o) { return finishGeology(buildTectonics(o), o); }

// Area-weighted quantile of a field.
export function areaQuantile(f, grid, q) {
    const idx = Array.from(f.keys()).sort((a, b) => f[a] - f[b]);
    let acc = 0;
    for (const k of idx) { acc += grid.area[(k / grid.width) | 0]; if (acc >= q) return f[k]; }
    return f[idx[idx.length - 1]];
}

/** Area histogram of surface height (km), 0.5 km bins. */
export function hypsometry(surf, grid, binKm = 0.5) {
    let lo = Infinity, hi = -Infinity;
    for (const v of surf) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const b0 = Math.floor(lo / binKm), b1 = Math.floor(hi / binKm);
    const areaPerBin = new Float64Array(b1 - b0 + 1);
    for (let k = 0; k < surf.length; k++) areaPerBin[Math.floor(surf[k] / binKm) - b0] += grid.area[(k / grid.width) | 0];
    return { binKm, startKm: b0 * binKm, area: Array.from(areaPerBin) };
}

/** Peaks of a hypsometry (smoothed over ±1 km), each holding ≥ minShare of the area. */
export function hypsometryPeaks(h, minShare = 0.04) {
    const a = h.area, w = Math.max(1, Math.round(1 / h.binKm));
    const s = a.map((_, i) => { let t = 0; for (let j = i - w; j <= i + w; j++) t += a[j] || 0; return t; });
    const peaks = [];
    for (let i = 0; i < s.length; i++) {
        if (s[i] < minShare) continue;
        if ((s[i - 1] ?? -1) < s[i] && (s[i + 1] ?? -1) <= s[i]) peaks.push({ km: h.startKm + (i + 0.5) * h.binKm, share: s[i] });
    }
    // merge peaks closer than 1.5 km (keep the larger)
    return peaks.filter((p, i) => !peaks.some((q, j) => j !== i && Math.abs(q.km - p.km) < 1.5 && (q.share > p.share || (q.share === p.share && j < i))));
}

/**
 * The connected pieces of land, largest first: each one's share of the
 * SPHERE and the latitude of its centre of area. `count` is every piece,
 * `list` the eight largest; `largestShareOfLand` is how much of the land the
 * biggest one holds (1 = a single supercontinent).
 */
export function landMasses(ocean, grid) {
    const { n, width, nb, xyz } = grid, area = grid.area;
    const seen = new Uint8Array(n), stack = [], out = [];
    let land = 0;
    for (let s = 0; s < n; s++) {
        if (seen[s] || ocean[s]) continue;
        let a = 0, cx = 0, cy = 0, cz = 0;
        seen[s] = 1; stack.push(s);
        while (stack.length) {
            const k = stack.pop(), ak = area[(k / width) | 0];
            a += ak; cx += xyz[3 * k] * ak; cy += xyz[3 * k + 1] * ak; cz += xyz[3 * k + 2] * ak;
            for (let m = 0; m < 8; m++) { const q = nb[8 * k + m]; if (q >= 0 && !seen[q] && !ocean[q]) { seen[q] = 1; stack.push(q); } }
        }
        land += a;
        const [lat, lon] = xyzToLatLon(...(h => [cx / h, cy / h, cz / h])(Math.hypot(cx, cy, cz) || 1));
        out.push({ share: a, lat, lon });
    }
    out.sort((p, q) => q.share - p.share);
    return { count: out.length, land, largestShareOfLand: land > 0 ? out[0].share / land : null, list: out.slice(0, 8) };
}

function countComponents(isIn, grid, minArea) {
    const seen = new Uint8Array(grid.n); let count = 0;
    for (let k0 = 0; k0 < grid.n; k0++) {
        if (seen[k0] || !isIn(k0)) continue;
        let a = 0; const stack = [k0]; seen[k0] = 1;
        while (stack.length) {
            const k = stack.pop(); a += grid.area[(k / grid.width) | 0];
            for (let m = 0; m < 8; m++) { const q = grid.nb[8 * k + m]; if (q >= 0 && !seen[q] && isIn(q)) { seen[q] = 1; stack.push(q); } }
        }
        if (a >= minArea) count++;
    }
    return count;
}

/**
 * Drainage: priority-flood from the sea (or, with no sea, from the lowest
 * cell) gives every land cell a receiver downhill along a path that crosses
 * depressions by filling them (lakes). Flow = upstream area × runoff (km²).
 * `order` lists cells receivers-first.
 */
export function drainage(elev, seaKm, grid, runoff, sphereKm2) {
    const { n, nb, nbAng, width } = grid;
    const filled = Float64Array.from(elev);
    const receiver = new Int32Array(n).fill(-1);
    const distKm = new Float64Array(n);
    const ocean = new Uint8Array(n);
    const done = new Uint8Array(n);
    const heap = new Heap(n * 2);
    const order = [];
    const R = Math.sqrt(sphereKm2 / (4 * Math.PI));
    if (seaKm != null) { for (let k = 0; k < n; k++) if (elev[k] < seaKm) { ocean[k] = 1; heap.push(elev[k], k); done[k] = 1; } }
    if (!heap.n) { let m = 0; for (let k = 1; k < n; k++) if (elev[k] < elev[m]) m = k; heap.push(elev[m], m); done[m] = 1; }
    while (heap.n) {
        const k = heap.pop();
        order.push(k);
        for (let m = 0; m < 8; m++) {
            const q = nb[8 * k + m]; if (q < 0 || done[q]) continue;
            done[q] = 1;
            filled[q] = Math.max(elev[q], filled[k] + 1e-7);
            receiver[q] = k; distKm[q] = nbAng[8 * k + m] * R;
            heap.push(filled[q], q);
        }
    }
    const flow = new Float64Array(n);
    for (let idx = order.length - 1; idx >= 0; idx--) {
        const k = order[idx];
        if (ocean[k]) continue;
        flow[k] += runoff[k] * grid.area[(k / width) | 0] * sphereKm2;
        const r = receiver[k];
        if (r >= 0 && !ocean[r]) flow[r] += flow[k];
    }
    return { receiver, distKm, flow, filled, ocean, order };
}

// Lay a sediment volume (sphere-fraction × km) down from the river mouth at
// cell k: a fan that fills the sea floor outward, nearest cells first, up to
// a level that starts 50 m below sea level and deepens 4 m per km from the
// mouth (a delta front and its slope; display values, disclosed). With no sea
// the pile spreads over the lowest ground around the mouth the same way. If
// nothing is left to fill, the rest is spread evenly over the cells reached.
// Returns the volume laid down — always the volume handed in (gated).
function spreadSediment(k, vol, elev, seaKm, grid, sediment, scratch) {
    const { nb, nbAng, width } = grid;
    const total = vol;
    const a = q => grid.area[(q / width) | 0];
    const R = grid.radiusKm || R_EARTH_KM;
    const base = seaKm != null ? seaKm - 0.05 : elev[k] + 0.2;
    const st = ++scratch.stamp;
    const D = scratch.dist, S = scratch.seen;
    const getD = q => (S[q] === st ? D[q] : Infinity);
    D[k] = 0; S[k] = st;
    const heap = scratch.heap; heap.n = 0;
    heap.push(0, k);
    const reached = [];
    while (heap.n && vol > 0 && reached.length < 20000) {
        const c = heap.pop(), d = heap.lastKey;
        if (d > getD(c)) continue;
        reached.push(c);
        const target = base - 0.004 * d;
        const room = Math.max(0, target - elev[c]) * a(c);
        const put = Math.min(vol, room);
        if (put > 0) { elev[c] += put / a(c); sediment[c] += put / a(c); vol -= put; }
        for (let m = 0; m < 8; m++) {
            const q = nb[8 * c + m]; if (q < 0) continue;
            if (seaKm != null && elev[q] >= seaKm) continue;              // a fan grows on the sea floor, not up the land
            const dq = d + nbAng[8 * c + m] * R;
            if (dq < getD(q)) { D[q] = dq; S[q] = st; heap.push(dq, q); }
        }
    }
    if (vol > 0) {
        // Nothing left to fill (a landlocked sea, a full basin): blanket the
        // ground around it — widening until the blanket is at most 200 m thick.
        const set = new Set(reached); const queue = [...reached];
        let A = 0; for (const c of reached) A += a(c);
        for (let qi = 0; qi < queue.length && A * 0.2 < vol; qi++) {
            const c = queue[qi];
            for (let m = 0; m < 8; m++) { const q = nb[8 * c + m]; if (q >= 0 && !set.has(q)) { set.add(q); queue.push(q); A += a(q); } }
        }
        const dh = vol / A;
        for (const c of set) { elev[c] += dh; sediment[c] += dh; }
    }
    return total;
}

// ── climate coupling ───────────────────────────────────────────────────────
/**
 * How much colder the surface gets per km of height. With air, the lapse
 * rate: moist (Earth's mean environmental 6.5 K/km) when water is present,
 * else 0.75 of the dry adiabat g/cp (Venus's observed ratio) — both scaled by
 * gravity. How strongly the AIR sets the SURFACE temperature is a coupling
 * p/(p + 0.1 bar) (assumed; Mars's thin air barely does). Airless: 0.
 */
export function lapseRate({ gravity, pressureBar, mu = 29, water }) {
    if (!(pressureBar > 0)) return { kPerKm: 0, coupling: 0, basis: 'airless: no lapse rate' };
    const cp = mu >= 40 ? 850 : 1004;
    const gamma = water ? 6.5 * gravity / G_EARTH : 0.75 * gravity / cp * 1000;
    const coupling = pressureBar / (pressureBar + 0.1);
    return { kPerKm: gamma * coupling, gamma, coupling, basis: water ? 'moist lapse rate (Earth’s 6.5 K/km, × g)' : 'dry: 0.75 × g/cp' };
}

/** Bilinear surface height (km; sea surface where flooded) at lat, lon. */
export function surfaceHeightAt(geo, lat, lon) {
    const { width, height } = geo;
    const fy = (Math.PI / 2 - lat) / Math.PI * height - 0.5;
    const fx = (lon + Math.PI) / (2 * Math.PI) * width - 0.5;
    const j0 = Math.max(0, Math.min(height - 1, Math.floor(fy))), j1 = Math.min(height - 1, j0 + 1);
    const ty = Math.max(0, Math.min(1, fy - j0));
    const i0 = ((Math.floor(fx) % width) + width) % width, i1 = (i0 + 1) % width, tx = fx - Math.floor(fx);
    const v = (j, i) => { const k = j * width + i; return geo.ocean[k] ? 0 : geo.surf[k]; };
    return (1 - ty) * ((1 - tx) * v(j0, i0) + tx * v(j0, i1)) + ty * ((1 - tx) * v(j1, i0) + tx * v(j1, i1));
}

/**
 * A temperature field with height in it: T − Γ·(z − z̄), where z̄ is the
 * area-mean surface height (sea surface over oceans). Subtracting the mean
 * keeps the climate's area-mean temperature EXACTLY (gated) — mountains are
 * colder and lowlands warmer than the climate's mean surface, which is what
 * the climate model computed.
 */
export function lapseAdjust(tempAt, geo, kPerKm) {
    if (!(kPerKm > 0)) return tempAt;
    let zbar = 0;
    for (let k = 0; k < geo.surf.length; k++) zbar += (geo.ocean[k] ? 0 : geo.surf[k]) * geo.grid.area[(k / geo.width) | 0];
    return (lat, lon) => tempAt(lat, lon) - kPerKm * (surfaceHeightAt(geo, lat, lon) - zbar);
}

// ── textures for the renderer ──────────────────────────────────────────────
/**
 * Two arrays the stage uploads as textures, at the geology grid:
 *   elevKm  Float32 — surface height (km) rel. sea level, water-loaded; LINEAR filtered
 *   geo     RGBA8   — R surface class ×40, G unit ×16, B flags (1 ocean, 2 river, 4 lake); NEAREST
 * `classAt(lat, lon)` gives the surface class (the climate's, with height in it).
 */
export function geologyTextures(geo, classAt) {
    const { width, height, grid } = geo;
    const elevKm = new Float32Array(width * height);
    const data = new Uint8Array(width * height * 4);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const k = j * width + i;
        elevKm[k] = geo.surf[k];
        data[4 * k] = classAt(grid.lat[j], grid.lon[i]) * 40;
        data[4 * k + 1] = geo.unit[k] * 16;
        data[4 * k + 2] = (geo.ocean[k] ? 1 : 0) | (geo.river[k] ? 2 : 0) | (geo.lake[k] ? 4 : 0);
        data[4 * k + 3] = 255;
    }
    return { width, height, elevKm, data };
}

/** River segments as lat/lon pairs with a width weight (log flow), for drawing. */
export function riverSegments(geo) {
    const { grid, width } = geo;
    const ll = k => [grid.lat[(k / width) | 0], grid.lon[k % width]];
    let fmax = 0; for (const r of geo.rivers) fmax = Math.max(fmax, r.flowKm2);
    return geo.rivers.map(r => ({ a: ll(r.from), b: ll(r.to), w: Math.log(r.flowKm2) / Math.log(fmax || 2) }));
}
