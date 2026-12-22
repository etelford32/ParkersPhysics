/**
 * surface.js — MESSENGER's Mercury, as baked by scripts/build-mercury-surface.py (PURE).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * MERCURY_MESSENGER_PLAN.md M0 + M1. Two baked grids, ONE convention (rows north → south,
 * columns from 180° W eastward, planetocentric latitude, east-positive longitude):
 *
 *   dem-8ppd.bin.gz    USGS global DEM v2 (Becker et al. 2016), 8×8 box means of the 665 m
 *                      posting → 2880×1440 (≈5.3 km), metres above the 2439.4 km sphere.
 *                      Decoded by the sea-floor world grid's ONE decoder (bathy.js decodeWorld).
 *   albedo-10ppd.jpg   MDIS low-incidence (LOI) basemap, 24×24 box means → 3840×1920 (≈4 km).
 *
 * What is MEASURED and what is not, and the page must keep saying so:
 *   - heights are the DEM's; its REAL resolving power is coarser than its 665 m posting
 *     (stereo + laser tracks), and coarser again here after the 8×8 mean;
 *   - the file carries NO per-pixel quality layer; the planning doc once claimed the far south
 *     was interpolated — MEASURED on this grid it is not smoother than the north (cell-to-cell
 *     relief 46–68 m south of 55° S vs 33–58 m north of 55° N; tests/mercury-surface.mjs), so no
 *     such claim is made AT THIS GRID'S SCALE — at the DEM's own 665 m posting the south polar cap
 *     DOES carry planar (TIN) interpolations around the pole, which polar.js (plan M5) flags;
 *   - brightness is the LOI mosaic relative to its own median, so the page's mean albedo is
 *     unchanged and only the PATTERN is MESSENGER's (`relativeAlbedo`);
 *   - slope is DERIVED from the heights (2-node central difference, cos φ), at the grid's scale.
 *
 * Nothing below the grid's scale is synthesised: up close the ground is as smooth as the data.
 */

import { decodeWorld } from '../seafloor/bathy.js';
import { toHalf } from '../earth-terrain-detail.js';

export const R_SURFACE_KM = 2439.4;
export const CREDIT = 'MESSENGER: NASA / JHU APL / Carnegie Institution of Washington · DEM: USGS Astrogeology (Becker et al. 2016)';

/** Vertical exaggeration of the DRAWN relief (display): ×5 from far out, true scale up close. */
export const EXAGGERATION = Object.freeze({ far: 5, near: 1, farDist: 2.5, nearDist: 1.5 });

/** Decode the baked DEM (gunzipped bytes) with its surface.json entry. */
export function decodeDem(meta, u8) {
    const g = decodeWorld({ ...meta, polar_cap_deg: 0 }, u8);
    return { nx: g.nx, ny: g.ny, z: g.z };
}

const wrapCol = (g, fi) => fi - g.nx * Math.floor(fi / g.nx);

/** Bilinear height (m) at planetocentric lat / east lon (any range). */
export function elevationAt(g, latDeg, lonDeg) {
    const fj = Math.min(Math.max((90 - latDeg) * g.ny / 180 - 0.5, 0), g.ny - 1);
    const fi = wrapCol(g, (lonDeg + 180) * g.nx / 360 - 0.5);
    const j0 = Math.min(Math.floor(fj), g.ny - 2), v = fj - j0;
    const i0 = Math.floor(fi), i1 = (i0 + 1) % g.nx, u = fi - i0;
    const z = g.z, w = g.nx;
    return (z[j0 * w + i0] * (1 - u) + z[j0 * w + i1] * u) * (1 - v)
         + (z[(j0 + 1) * w + i0] * (1 - u) + z[(j0 + 1) * w + i1] * u) * v;
}

/**
 * Slope from the heights: east and north gradients (dimensionless rise / run), the slope angle
 * and the aspect (the compass direction the slope FACES, downhill). Central difference over two
 * grid steps, with the east step shortened by cos φ.
 */
export function slopeAt(g, latDeg, lonDeg) {
    const dLat = 180 / g.ny, dLon = 360 / g.nx;
    const stepN = dLat * Math.PI / 180 * R_SURFACE_KM * 1e3;
    const cosφ = Math.max(Math.cos(latDeg * Math.PI / 180), 0.02);
    const stepE = dLon * Math.PI / 180 * R_SURFACE_KM * 1e3 * cosφ;
    const gE = (elevationAt(g, latDeg, lonDeg + dLon) - elevationAt(g, latDeg, lonDeg - dLon)) / (2 * stepE);
    const gN = (elevationAt(g, latDeg + dLat, lonDeg) - elevationAt(g, latDeg - dLat, lonDeg)) / (2 * stepN);
    const slopeDeg = Math.atan(Math.hypot(gE, gN)) * 180 / Math.PI;
    let aspectDeg = Math.atan2(-gE, -gN) * 180 / Math.PI;
    if (aspectDeg < 0) aspectDeg += 360;
    return { gE, gN, slopeDeg, aspectDeg, baselineKm: 2 * dLat * Math.PI / 180 * R_SURFACE_KM };
}

/** The drawn exaggeration at a camera distance (planet radii): log-interpolated, a DISPLAY choice. */
export function exaggerationAt(dist) {
    const { far, near, farDist, nearDist } = EXAGGERATION;
    if (dist >= farDist) return far;
    if (dist <= nearDist) return near;
    const t = Math.log(dist / nearDist) / Math.log(farDist / nearDist);
    return Math.exp(Math.log(near) + t * (Math.log(far) - Math.log(near)));
}

/** LOI brightness relative to the mosaic's own median: the albedo PATTERN, mean level unchanged. */
export const relativeAlbedo = (dn, medianDn) => dn / medianDn;

/** Half-float heights in KM for the GPU (bilinear-filterable), row 0 = north. */
export function heightHalfFloats(g) {
    const out = new Uint16Array(g.nx * g.ny);
    for (let k = 0; k < out.length; k++) out[k] = toHalf(g.z[k] / 1000);
    return out;
}

/**
 * The GLSL of the height lookup and the slope normal — the fragment and vertex shaders read the
 * DEM ONLY through these, and tests/mercury-surface.mjs transliterates them back and runs them
 * against `elevationAt` / `slopeAt`. Body frame: x → 0° E, y → 90° E, z → north.
 */
export const SURFACE_GLSL = /* glsl */`
    vec2 surfUv(float lat, float lon) {          // lon in (−π, π]: column 0 starts at 180° W
        return vec2((lon + 3.14159265) / 6.28318531, 0.5 - lat / 3.14159265);
    }
    float surfHeightKm(sampler2D dem, float lat, float lon) {
        return texture2D(dem, surfUv(lat, lon)).r;
    }
    // Slope normal in the BODY frame from the heights, two grid steps either side.
    vec3 surfNormal(sampler2D dem, vec2 demSize, vec3 Nb, float R) {
        float lat = asin(clamp(Nb.z, -1.0, 1.0));
        float lon = atan(Nb.y, Nb.x);
        float dLat = 3.14159265 / demSize.y;
        float dLon = 6.28318531 / demSize.x;
        float cphi = max(cos(lat), 0.02);
        float gE = (surfHeightKm(dem, lat, lon + dLon) - surfHeightKm(dem, lat, lon - dLon)) / (2.0 * dLon * R * cphi);
        float gN = (surfHeightKm(dem, min(lat + dLat, 1.5707963), lon) - surfHeightKm(dem, max(lat - dLat, -1.5707963), lon)) / (2.0 * dLat * R);
        vec3 E = vec3(-sin(lon), cos(lon), 0.0);
        vec3 Nn = vec3(-sin(lat) * cos(lon), -sin(lat) * sin(lon), cos(lat));
        return normalize(Nb - gE * E - gN * Nn);
    }
`;
