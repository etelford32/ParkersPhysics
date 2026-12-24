/**
 * js/cloud-shadow.js — where a cloud's shadow falls on the ground (PURE)
 * ═══════════════════════════════════════════════════════════════════════
 * EarthView plan 4.3 (EARTHVIEW_TERRAIN_ZOOM_PLAN.md §6). The ground's cloud
 * shadow is the BEAM TRANSMITTANCE exp(−τ) along the ray from each ground
 * point toward the Sun, through the cloud volume's OWN field
 * (js/cloud-volume.js CLOUD_FIELD_GLSL — densityGeo + sigmaPerKm). The pass
 * that integrates it is js/cloud-shadow-map.js; this module is the geometry
 * it marches along and the window it covers, three-free so the node gate can
 * hold it to closed forms.
 *
 * THE RAY IS MARCHED IN REAL KILOMETRES. The drawn volume is vertically
 * exaggerated (atmo-scale), the ground shadow is not: a deck at height h with
 * the Sun at elevation e throws its shadow h·cot(e) toward the anti-Sun —
 * 1.8 km of cloud at 10° is 10 km east of it at sunset, and that is what the
 * ground shows. The legacy shade (earth-skin.js cloudShadowShade) offset a
 * FIXED 7.5 km deck by H / max(sin e, 0.20): a deck at 1.8 km read four times
 * too far away at noon and the offset stopped growing below 11.5° — the
 * node gate keeps it as the negative control.
 *
 * The march is uniform in ALTITUDE (the decks are altitude bands) with
 * ds/dh = (R + h)/√(R²μ² + 2Rh + h²), μ = cos of the solar zenith angle,
 * and the path length to altitude h written without cancellation:
 *   s(h) = (2Rh + h²) / (Rμ + √(R²μ² + 2Rh + h²)).
 * The ground is the sphere: terrain height is not subtracted, exactly as the
 * drawn volume stands on the sphere (disclosed in the plan).
 *
 * The map covers a WINDOW around the camera: the horizon angle seen from the
 * camera's altitude × MARGIN (so the feathered edge lies beyond the horizon),
 * the whole globe past GLOBAL_DEG. The window centre snaps to a grid of its
 * own span so a slow drift does not re-render it every frame.
 */
import { R_EARTH_KM, VOLUME_TOP_KM, VOLUME_BASE_KM } from './atmo-scale.js';

export const CLOUD_SHADOW = Object.freeze({
    steps: 24,          // altitude samples between the volume's base and top
    margin: 1.4,        // window half-span ÷ horizon angle (the 12 % feather then lies past the horizon)
    minHalfDeg: 0.75,   // smallest window half-span
    globalDeg: 50,      // a horizon wider than this covers the globe
    snap: 32,           // centre snaps to span / snap
    feather: 0.12,      // edge feather, fraction of the window (EARTH_FRAG)
});

const DEG = Math.PI / 180;

/** Path length (km) from a ground point at radius R to altitude hKm along a ray with cos-zenith mu. */
export function pathToAltitudeKm(mu, hKm, R = R_EARTH_KM) {
    const q = 2 * R * hKm + hKm * hKm;
    return q / (R * mu + Math.sqrt(R * R * mu * mu + q));
}

/** ds/dh along the same ray. */
export function pathPerAltitude(mu, hKm, R = R_EARTH_KM) {
    return (R + hKm) / Math.sqrt(R * R * mu * mu + 2 * R * hKm + hKm * hKm);
}

/** The GLSL twin, transliterated back by tests/cloud-shadow.mjs. NO BACKTICKS. */
export const CS_RAY_GLSL = /* glsl */`
const float CS_R_KM = ${R_EARTH_KM.toFixed(1)};
float csPathToAlt(float mu, float hKm) {
    float q = 2.0 * CS_R_KM * hKm + hKm * hKm;
    return q / (CS_R_KM * mu + sqrt(CS_R_KM * CS_R_KM * mu * mu + q));
}
float csPathPerAlt(float mu, float hKm) {
    return (CS_R_KM + hKm) / sqrt(CS_R_KM * CS_R_KM * mu * mu + 2.0 * CS_R_KM * hKm + hKm * hKm);
}
`;

/** Unit direction (canonical frame: +X Greenwich, +Y north, −Z 90° E) — js/geo/coords.glsl.js latLonToNormal. */
export function latLonToNormal(latDeg, lonDeg) {
    const la = latDeg * DEG, lo = lonDeg * DEG, cl = Math.cos(la);
    return [cl * Math.cos(lo), Math.sin(la), -cl * Math.sin(lo)];
}
export function normalToLatLon(n) {
    const r = Math.hypot(n[0], n[1], n[2]);
    return { lat: Math.asin(Math.max(-1, Math.min(1, n[1] / r))) / DEG, lon: Math.atan2(-n[2], n[0]) / DEG };
}

/**
 * Where the ray from the ground point n toward the Sun crosses altitude hKm:
 * { n: unit direction, s: path km, r: radius km }. Null with the Sun down.
 */
export function sunRayPoint(n, sun, hKm, R = R_EARTH_KM) {
    const mu = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2];
    if (mu <= 0) return null;
    const s = pathToAltitudeKm(mu, hKm, R);
    const p = [n[0] * R + sun[0] * s, n[1] * R + sun[1] * s, n[2] * R + sun[2] * s];
    const r = Math.hypot(p[0], p[1], p[2]);
    return { n: p.map((v) => v / r), s, r };
}

/** The legacy shade's sample point (earth-skin.js cloudShadowShade): a fixed 7.5 km deck, offset clamped at sin e = 0.20. */
export function legacySamplePoint(n, sun) {
    const H = 0.0012;   // globe radii, the GLSL's H_SHADOW
    const e = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2];
    const k = H / Math.max(e, 0.20);
    const p = [0, 1, 2].map((i) => n[i] + (sun[i] - n[i] * e) * k);
    const r = Math.hypot(p[0], p[1], p[2]);
    return p.map((v) => v / r);
}

/**
 * The window the map covers, seen from a camera over (lat, lon) at altKm.
 * { lonMin, latMin, lonSpan, latSpan, global } in degrees.
 */
export function shadowBox({ lat, lon, altKm }) {
    const C = CLOUD_SHADOW;
    const h = Math.max(0, altKm);
    const horizon = Math.acos(R_EARTH_KM / (R_EARTH_KM + h)) / DEG;
    const half = Math.max(C.minHalfDeg, horizon * C.margin);
    if (half >= C.globalDeg) return { lonMin: -180, latMin: -90, lonSpan: 360, latSpan: 180, global: true };
    const step = (2 * half) / C.snap;
    const latC = Math.round(lat / step) * step;
    let latMin = Math.max(-90, latC - half), latMax = Math.min(90, latC + half);
    const cosLat = Math.cos(Math.min(89, Math.max(Math.abs(latMin), Math.abs(latMax))) * DEG);
    let lonSpan = (2 * half) / Math.max(cosLat, 1e-3);
    let lonMin;
    if (lonSpan >= 360 || latMin <= -90 || latMax >= 90) { lonSpan = 360; lonMin = -180; }
    else {
        const lstep = lonSpan / C.snap;
        lonMin = Math.round(lon / lstep) * lstep - lonSpan / 2;
    }
    return { lonMin, latMin, lonSpan, latSpan: latMax - latMin, global: false };
}

/** Feathered weight of a point in the window (EARTH_FRAG's twin): 1 inside, 0 outside. A full-longitude window has no east/west edge, a pole-clamped one no polar edge. */
export function boxWeight(box, latDeg, lonDeg) {
    const u = (((lonDeg - box.lonMin) % 360) + 360) % 360 / box.lonSpan;
    const v = (latDeg - box.latMin) / box.latSpan;
    let ex = Math.min(u, 1 - u);
    // A pole is not an edge: a window clamped at ±90° keeps full weight there.
    const ey = Math.min(box.latMin <= -89.99 ? 1 : v, box.latMin + box.latSpan >= 89.99 ? 1 : 1 - v);
    if (box.lonSpan >= 359.9) ex = 1;
    const x = Math.min(ex, ey) / CLOUD_SHADOW.feather;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return x * x * (3 - 2 * x);
}

/** Altitude samples of the march: midpoints of `steps` equal bands from the volume's base to its top. */
export function marchAltitudes(steps = CLOUD_SHADOW.steps) {
    const dh = (VOLUME_TOP_KM - VOLUME_BASE_KM) / steps;
    return { dh, h: Array.from({ length: steps }, (_, i) => VOLUME_BASE_KM + (i + 0.5) * dh) };
}
