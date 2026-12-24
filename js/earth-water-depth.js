/**
 * HOW DEEP THE WATER IS, AND WHAT THAT DOES TO THE VIEW THROUGH IT (plan 3.4) — PURE.
 *
 * THE DEPTHS ARE REAL DATA, FROM THE TILES EARTHVIEW ALREADY LOADS. MEASURED (2026-12-23) on the
 * public AWS Terrain Tiles: at the zoom the close-up terrain uses (z12) the sea is exactly 0 m off
 * the Florida Keys, the Bahamas, Palm Jumeirah and Tampa (the land DEMs that make up those levels
 * carry no bathymetry); at z10 the same places carry real depths (off the Keys 74 % of the tile
 * lies 0–30 m deep; the Bahamas tile runs from banks to a 2.7 km trench). So depths are read at
 * BATHY_Z = 10 (~150 m a pixel at 25°), never finer — a finer tile would read "0 m" for open sea.
 * THE 15″ SRTM15+ ARCHIVE WAS MEASURED AGAINST THESE TILES AND IS NOT WORTH THE SWITCH HERE
 * (2026-12-23, read by HTTP range straight from Scripps' SRTM15_V2.7.nc + SID_V2.7.nc, 60 × 60
 * pixel-centre points of each 0.25° box, the z10 Terrarium value at the same points): where both
 * call it sea and either is < 50 m deep, the median difference is 0.7 m (Florida Keys), 1.0 m (off
 * Palm Jumeirah), 0.9 m (Tampa Bay) — 0.7–1.2 m on the cells SRTM15+ marks MEASURED too — and the
 * drawn fade (green, 35° down) moves by a median 0.013–0.020 (p90 0.05–0.14). The Bahamas box
 * differs by ~126 m on the wall of the Tongue of the Ocean, all of it deeper than this module
 * resolves (both fade to the deep colour). Wet/dry calls differ on 2–8 % of points, at the shore,
 * where WorldCover already decides the water. So the archive (published or not) stays the Sea
 * Floor page's; it plugs in at bathyPlan if a coast is ever found where the two disagree.
 *
 * THE MESH STAYS AT SEA LEVEL: the water's SURFACE is what a camera sees, and its glint and sky
 * reflection stay there. What depth changes is the light coming back UP from the sea floor: the
 * satellite photo shows the floor through the water as seen from (nearly) straight above; seen at
 * an angle, the upward path through the water is longer by 1/cos θw (θw the refracted view angle,
 * Snell with n = 1.34), so the floor fades toward the colour of optically deep water by
 *
 *     T = exp(−K · d · (1/cos θw − 1))      per colour channel,
 *
 * a RATIO to the nadir view — exactly 1 straight down (the photo as published, the rule every
 * other close-up layer follows) and → 0 over deep water at an angle. The drawn water colour is
 * then mix(deep, photo, T) — the shallow-water form R = R∞ + (R_bottom − R∞)·e^(−K·path)
 * (Maritorena, Morel & Gentili 1994) written as a change from the nadir view.
 *
 * K (the diffuse attenuation per channel) is WRITTEN FROM MEMORY for clear coastal water,
 * `verified: false` — it varies by an order of magnitude between a Bahamas bank and a turbid
 * estuary, and no satellite K map is loaded. The page says so.
 */

import { tilesFor, tileSampler } from './climalytix/terrain.js';

export const BATHY_Z = 10;                       // measured: z12 tiles carry no sea floor near coasts
export const N_WATER = 1.34;
export const WATER_K = Object.freeze({ r: 0.40, g: 0.08, b: 0.045, verified: false });   // m⁻¹
export const MAX_DEPTH_M = 200;                  // deeper is optically deep at every angle; clamp (display)

/** The refracted angle's cosine inside the water for a view cosine muV above it. */
export function refractedCos(muV) {
    const s2 = Math.max(0, 1 - muV * muV) / (N_WATER * N_WATER);
    return Math.sqrt(1 - s2);
}

/** Per channel [r, g, b]: the floor's light at this view over the same at nadir. 1 at muV = 1 or d = 0. */
export function upwellRatio(depthM, muV) {
    const d = Math.min(Math.max(depthM, 0), MAX_DEPTH_M);
    const extra = 1 / refractedCos(Math.min(Math.max(muV, 0), 1)) - 1;
    return [WATER_K.r, WATER_K.g, WATER_K.b].map((k) => Math.exp(-k * d * extra));
}

/** The z10 tiles over a ring's box ({ north, south, west, east }) and the zoom they are read at. */
export function bathyPlan(box, ringZ) {
    const z = Math.min(ringZ, BATHY_Z);
    return { z, tiles: tilesFor(box, z) };
}

/**
 * Depth (m, ≥ 0) at each vertex where the DRAWN ground is sea level (h ≤ 0 or no height) and the
 * bathymetry tile says the floor is below it; 0 everywhere else (land, unknown). `latLon` is
 * [lat0, lon0, …], `drawnH` the ring's heights, `sample(lat, lon)` → metres or null.
 */
export function sampleDepths(latLon, drawnH, sample) {
    const n = latLon.length / 2, depth = new Float32Array(n);
    let wet = 0, deep = 0;
    for (let i = 0; i < n; i++) {
        if (drawnH && drawnH[i] > 0) continue;
        const v = sample(latLon[2 * i], latLon[2 * i + 1]);
        if (v == null || !Number.isFinite(v) || v >= 0) continue;
        depth[i] = Math.min(-v, MAX_DEPTH_M);
        wet++;
        if (-v > 30) deep++;
    }
    return { depth, wet, deep, n };
}

/** Sampler over decoded Terrarium tiles at zoom z: getTile(z, x, y) → RGBA | null. */
export const bathySampler = (z, getTile) => tileSampler(z, getTile);

const g = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** The SAME ratio in GLSL, generated from the constants above. Scalar-only (transliterable). */
export const WATER_DEPTH_GLSL = /* glsl */`
vec3 waterUpwellRatio(float depthM, float muV) {
    float d = clamp(depthM, 0.0, ${g(MAX_DEPTH_M)});
    float m = clamp(muV, 0.0, 1.0);
    float s2 = max(0.0, 1.0 - m * m) / ${g(N_WATER * N_WATER)};
    float extra = 1.0 / sqrt(1.0 - s2) - 1.0;
    return vec3(exp(-${g(WATER_K.r)} * d * extra), exp(-${g(WATER_K.g)} * d * extra), exp(-${g(WATER_K.b)} * d * extra));
}
`;
