/**
 * globe-view.js — how the sea-floor globe's camera zooms and what it draws at each height. PURE.
 * (sea-floor.html; the renderer is globe.js, the gate tests/seafloor-globe-view.mjs.)
 *
 * The globe zooms CONTINUOUSLY from the whole planet (14 Earth radii) down to `FLOOR_KM` above sea level.
 * Three rules make that one smooth motion instead of a hand-over to another view:
 *
 *  1. ZOOM IS LOG-ALTITUDE, EASED. A wheel notch moves a TARGET ln(altitude) by `WHEEL_LOG_PER_PX`
 *     × deltaY; the camera eases toward it with time constant `ZOOM_TAU_MS` (wall time, so a slow
 *     frame does not slow the zoom). Equal notches are equal ratios of height at every scale.
 *     The point under the cursor stays under the cursor (the renderer turns the camera about the
 *     centre after each step — globe.js); off the disc the zoom is toward the centre.
 *
 *  2. THE RELIEF EXAGGERATION EASES DOWN NEAR THE GROUND (`effectiveExaggeration`): the reader's
 *     setting (×30 by default) holds above `rampKm(user)`, and below it the exaggeration is
 *     altitude / `RAMP_KM_PER_X`, never under 1×. Driven by camera ALTITUDE ABOVE SEA LEVEL, never
 *     by height above the drawn ground (the exaggeration moves the ground — a controller on it feeds
 *     back; the Mars `regionalReliefScale` scar). 60 km per 1× keeps the whole drawn relief span
 *     (−11 to +9 km, exaggerated) under a third of the camera's height, so the view stays a view from
 *     above — at 12 km per 1× (the first try) ×30 cliffs filled the frame at 400 km; true scale below
 *     60 km. The page prints the number in use.
 *
 *  3. FINER DATA FADES IN UNDER `PATCH_ALT_KM` (`patchPlan`): a regional grid around the view centre,
 *     480 cells tall (a cell is 1–2 screen pixels — at 240 it was ~6), its half-height in latitude ∝ altitude (quantised to √2 LEVELS, so a small move
 *     does not re-read it) and wide enough in longitude to stay square on the ground. It is read from
 *     the SAME sources a dive reads — the 15″ SRTM15+ archive for the smallest patches, else the
 *     ETOPO1-based Terrain Tiles at the first zoom whose pixels are no coarser than the grid
 *     (`tileZoomFor`) — and coloured with the globe's own ramp and hillshade (page-model gridTexture).
 *     It is a PICTURE of the same data at a finer grid, never a model; the hover readout says which grid.
 *
 * Drag rotation is UNCHANGED over the range the globe could reach before (≥ 1.22 R, gated):
 * rotateSpeed = (d − 1)/1.6, clamped to 1, now continuing down instead of stopping at 0.08.
 */

export const R_KM = 6371.0088;
export const FLOOR_KM = 25;                  // the lowest the camera goes, above sea level
export const MAX_DIST_R = 14;
export const EVEREST_M = 8849;
export const RAMP_KM_PER_X = 60;             // below the ramp, exaggeration = altitude (km) / 60
export const PATCH_ALT_KM = 1500;            // finer data below this altitude
export const PATCH_ROWS = 480;               // cells per patch, north to south (~1–2 screen px per cell)
export const PATCH_MIN_HALF_DEG = 0.5;
export const PATCH_MAX_HALF_DEG = 0.5 * Math.SQRT2 ** 9;     // ≈ 11.3°
export const PATCH_HALF_PER_KM = 0.9 / 111.2;                // half-height ≈ 0.9 × altitude, in degrees
export const PATCH_MAX_LAT = 80;             // the tile pyramids end near the poles (the dive rule)
export const PATCH_SRTM_MAX_HALF_DEG = 1;    // the 15″ archive for patches up to ±1° (≤ ~9 one-degree tiles)
export const PATCH_MAX_NX = 1441;
export const WHEEL_LOG_PER_PX = 0.0022;      // one 100-px notch ≈ ×1.25 in altitude
export const WHEEL_MAX_LOG = 3;              // a guard against absurd deltas only: a burst the browser coalesces into one event sums its notches
export const ZOOM_TAU_MS = 110;
export const TERRAIN_TILE_PX = 256;
export const TILE_Z_MIN = 3, TILE_Z_MAX = 10;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const altitudeKm = (distR) => (distR - 1) * R_KM;
export const distR = (altKm) => 1 + altKm / R_KM;
export const MIN_DIST_R = distR(FLOOR_KM);

/** The altitude below which the reader's exaggeration starts easing down. */
export const rampKm = (user) => Math.max(1, user) * RAMP_KM_PER_X;

/** The relief exaggeration actually drawn at a camera altitude (km above sea level). */
export function effectiveExaggeration(user, altKm) {
    const u = Math.max(1, user);
    return clamp(altKm / RAMP_KM_PER_X, 1, u);
}

/** OrbitControls' rotateSpeed at camera distance d (Earth radii) — the old law, without the 0.08 floor. */
export function rotateSpeedFor(d) {
    return clamp((d - 1) / 1.6, 1e-5, 1);
}

/** Near / far planes (Earth radii) for a camera at distance d: near scales with altitude. */
export function nearFarFor(d) {
    const alt = Math.max(d - 1, 1e-6);
    return { near: clamp(alt * 0.25, 2e-5, 0.01), far: d + 1.5 };
}

/** How far marker sprites and boundary lines float above sea level (Earth radii): small up close. */
export function overlayLiftR(altKm, base) {
    return Math.min(base, clamp(altKm * 0.02, 0.3, 25) / R_KM);
}

/** A wheel event → change in ln(altitude). Lines and pages are converted to pixels first. */
export function wheelLogStep(deltaY, deltaMode = 0) {
    const px = deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1);
    return clamp(px * WHEEL_LOG_PER_PX, -WHEEL_MAX_LOG, WHEEL_MAX_LOG);
}
export const LOG_ALT_MIN = Math.log(FLOOR_KM), LOG_ALT_MAX = Math.log(altitudeKm(MAX_DIST_R));
export const clampLogAlt = (L) => clamp(L, LOG_ALT_MIN, LOG_ALT_MAX);

/** One frame of the eased zoom: current ln(alt) toward the target over dtMs (exact exponential). */
export function easeLogAlt(cur, target, dtMs) {
    const k = Math.exp(-Math.max(0, dtMs) / ZOOM_TAU_MS);
    const next = target + (cur - target) * k;
    return Math.abs(next - target) < 1e-4 ? target : next;
}

/** The smallest Terrain-Tiles zoom whose pixel (degrees of longitude) is no coarser than `stepDeg`. */
export function tileZoomFor(stepDeg) {
    const z = Math.ceil(Math.log2(360 / (TERRAIN_TILE_PX * stepDeg)) - 1e-9);
    return clamp(z, TILE_Z_MIN, TILE_Z_MAX);
}

/** The patch half-height (degrees of latitude) for an altitude, on the √2 ladder. */
export function patchHalfDeg(altKm) {
    const want = clamp(altKm * PATCH_HALF_PER_KM, PATCH_MIN_HALF_DEG, PATCH_MAX_HALF_DEG);
    const k = Math.round(Math.log(want / PATCH_MIN_HALF_DEG) / Math.log(Math.SQRT2));
    return PATCH_MIN_HALF_DEG * Math.SQRT2 ** k;
}

/**
 * The regional grid to draw for a camera at `altKm` looking at (lat, lon), or null (too high / too
 * near a pole). Same shape as a dive window: { north, west, step_deg, nx, ny, centre, halfLat,
 * halfLon, source: 'srtm15'|'terrain', z, key }. The centre snaps to an 8-cell lattice so nearby
 * views share a patch.
 */
export function patchPlan(lat, lon, altKm) {
    if (!(altKm < PATCH_ALT_KM) || !(Math.abs(lat) <= PATCH_MAX_LAT)) return null;
    const half = patchHalfDeg(altKm), step = 2 * half / PATCH_ROWS, snap = 8 * step;
    const cLat = clamp(Math.round(lat / snap) * snap, -PATCH_MAX_LAT + half, PATCH_MAX_LAT - half);
    let cLon = Math.round(lon / snap) * snap; cLon = ((cLon + 540) % 360) - 180;
    const halfLonWant = half / Math.max(Math.cos(cLat * Math.PI / 180), 0.05);
    const nx = Math.min(PATCH_MAX_NX, 2 * Math.round(halfLonWant / step) + 1);
    const halfLon = (nx - 1) / 2 * step;
    const source = half <= PATCH_SRTM_MAX_HALF_DEG + 1e-9 ? 'srtm15' : 'terrain';
    const r = (x) => +x.toFixed(8);
    return {
        north: r(cLat + half), west: r(cLon - halfLon), step_deg: r(step), nx, ny: PATCH_ROWS + 1,
        centre: { lat: r(cLat), lon: r(cLon) }, halfLat: half, halfLon, source, z: tileZoomFor(step),
        key: `${r(cLat)},${r(cLon)},${r(half)}`,
    };
}

/** Is (lat, lon) inside the plan's grid, inset by `insetCells` cells? (longitude wraps) */
export function patchCovers(plan, lat, lon, insetCells = 0) {
    if (!plan) return false;
    const inset = insetCells * plan.step_deg;
    const dLon = ((lon - plan.centre.lon + 540) % 360) - 180;
    return Math.abs(lat - plan.centre.lat) <= plan.halfLat - inset && Math.abs(dLon) <= plan.halfLon - inset;
}

/** Bilinear elevation (m) of a loaded patch grid { plan, z } at a point, or null outside it. */
export function patchElevationAt(p, lat, lon) {
    if (!p || !patchCovers(p.plan, lat, lon)) return null;
    const pl = p.plan, fj = (pl.north - lat) / pl.step_deg;
    const fi = (((lon - pl.west) % 360) + 360) % 360 / pl.step_deg;
    const j0 = clamp(Math.floor(fj), 0, pl.ny - 2), i0 = clamp(Math.floor(fi), 0, pl.nx - 2), v = clamp(fj - j0, 0, 1), u = clamp(fi - i0, 0, 1);
    const at = (i, j) => p.z[j * pl.nx + i];
    return (at(i0, j0) * (1 - u) + at(i0 + 1, j0) * u) * (1 - v) + (at(i0, j0 + 1) * (1 - u) + at(i0 + 1, j0 + 1) * u) * v;
}

/** The grid spacing a reader sees, in km (north–south). */
export const gridKm = (stepDeg) => stepDeg * Math.PI / 180 * R_KM;
