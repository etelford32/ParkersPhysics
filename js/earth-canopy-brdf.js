/**
 * HOW A FOREST AND A SNOWFIELD SCATTER SUNLIGHT (plan 4.4 slice 2) — PURE, no imports.
 *
 * The imagery under the terrain is a photograph taken looking (nearly) straight down. A canopy is
 * not a flat paint: leaves shade each other, so a forest looks BRIGHTER with the Sun behind the
 * viewer (the "hotspot": no shadows are visible there) and DARKER looking toward the Sun (only the
 * shaded sides of the crowns are seen). The model is the kernel-driven BRDF MODIS uses (MCD43,
 * "RossThick-LiSparse-Reciprocal"): R = f_iso + f_vol·K_vol + f_geo·K_geo, with
 *   K_vol  RossThick (Roujean et al. 1992) with Maignan et al. 2004's hotspot (ξ0 = 1.5°),
 *   K_geo  LiSparse-Reciprocal (Wanner, Li & Strahler 1995; Lucht et al. 2000), h/b = 2, b/r = 1
 *          — the MODIS operational shape constants.
 *
 * WHAT THE PAGE DRAWS is a RATIO, never a reflectance: factor = R(θs, θv, φ) / R(θs, 0, ·), the
 * light this surface sends toward the camera over the light it would send STRAIGHT UP under the
 * same Sun. So looking straight down (the Map camera) every factor is EXACTLY 1 and the imagery is
 * as published — the same rule the haze follows — and only an oblique view is reshaped.
 *
 * The per-class weights (f_vol, f_geo relative to f_iso) are WRITTEN FROM MEMORY of typical
 * MODIS retrievals, `verified: false`: a search (2026-12-23) found the product's definition but
 * no table of typical values per land cover. Snow and ice are given a weak volume term and no
 * geometric term: real snow is a FORWARD scatterer at grazing angles, which this kernel family
 * cannot express — so the snow factor is deliberately close to 1 and the page says so.
 *
 * φ is the RELATIVE AZIMUTH between the Sun and the camera, both seen from the ground (φ = 0:
 * the camera on the Sun's side, i.e. looking away from the Sun — the hotspot direction).
 */

export const HOTSPOT_XI0_DEG = 1.5;        // Maignan, Bréon & Lacaze 2004
export const LI_HB = 2;                    // h/b, MODIS operational
export const LI_BR = 1;                    // b/r, MODIS operational
export const THETA_MAX_DEG = 80;           // the kernels' sec θ terms are clamped here
export const FACTOR_RANGE = [0.25, 2.5];   // a display clamp, disclosed

export const CANOPY_CLASSES = Object.freeze({
    tree: Object.freeze({ fvol: 0.6, fgeo: 0.2, verified: false }),
    snow: Object.freeze({ fvol: 0.1, fgeo: 0.0, verified: false }),
});

const D2R = Math.PI / 180;

/** cos of the phase angle ξ between the Sun and the camera as seen from the ground. */
function cosPhase(ts, tv, phi) {
    return Math.cos(ts) * Math.cos(tv) + Math.sin(ts) * Math.sin(tv) * Math.cos(phi);
}

/** RossThick with Maignan's hotspot, in MODIS's normalisation (0 at θs = θv = 0 without the hotspot term's boost). */
export function kVol(ts, tv, phi) {
    const c = Math.min(1, Math.max(-1, cosPhase(ts, tv, phi)));
    const xi = Math.acos(c);
    const hot = 1 + 1 / (1 + xi / (HOTSPOT_XI0_DEG * D2R));
    return (4 / (3 * Math.PI)) * ((Math.PI / 2 - xi) * c + Math.sin(xi)) / (Math.cos(ts) + Math.cos(tv)) * hot - 1 / 3;
}

/** LiSparse-Reciprocal (b/r = 1 ⇒ θ' = θ). */
export function kGeo(ts, tv, phi) {
    const tsP = Math.atan(LI_BR * Math.tan(ts)), tvP = Math.atan(LI_BR * Math.tan(tv));
    const tS = Math.tan(tsP), tV = Math.tan(tvP);
    const secS = 1 / Math.cos(tsP), secV = 1 / Math.cos(tvP);
    const cP = Math.cos(tsP) * Math.cos(tvP) + Math.sin(tsP) * Math.sin(tvP) * Math.cos(phi);
    const D2 = Math.max(0, tS * tS + tV * tV - 2 * tS * tV * Math.cos(phi));
    const x = tS * tV * Math.sin(phi);
    const cosT = Math.min(1, Math.max(-1, LI_HB * Math.sqrt(D2 + x * x) / (secS + secV)));
    const t = Math.acos(cosT);
    const O = (1 / Math.PI) * (t - Math.sin(t) * cosT) * (secS + secV);
    return O - secS - secV + 0.5 * (1 + cP) * secS * secV;
}

/** R / f_iso for a class. */
export function relReflectance(cls, ts, tv, phi) {
    return 1 + cls.fvol * kVol(ts, tv, phi) + cls.fgeo * kGeo(ts, tv, phi);
}

/**
 * The drawn factor for one class: R(θs, θv, φ) / R(θs, 0), angles in RADIANS, clamped to
 * THETA_MAX and to FACTOR_RANGE. Exactly 1 at θv = 0.
 */
export function brdfFactor(cls, ts, tv, phi) {
    const m = THETA_MAX_DEG * D2R;
    const s = Math.min(Math.max(ts, 0), m), v = Math.min(Math.max(tv, 0), m);
    if (v === 0) return 1;
    const f = relReflectance(cls, s, v, phi) / relReflectance(cls, s, 0, 0);
    return Math.min(FACTOR_RANGE[1], Math.max(FACTOR_RANGE[0], f));
}

/** The factor for a ground pixel with tree fraction t and snow fraction s (the rest is Lambert, 1). */
export function surfaceFactor(tree, snow, ts, tv, phi) {
    return 1 + tree * (brdfFactor(CANOPY_CLASSES.tree, ts, tv, phi) - 1)
             + snow * (brdfFactor(CANOPY_CLASSES.snow, ts, tv, phi) - 1);
}

const g = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/**
 * The SAME function in GLSL, generated from the constants above (never retype a number into the
 * shader). Scalar-only so the node gate can transliterate it back. Inputs: cosθs, cosθv (clamped
 * inside), cos φ and sin φ, tree and snow fractions.
 */
export const CANOPY_BRDF_GLSL = /* glsl */`
float cbKVol(float ts, float tv, float cphi) {
    float c = clamp(cos(ts) * cos(tv) + sin(ts) * sin(tv) * cphi, -1.0, 1.0);
    float xi = acos(c);
    float hot = 1.0 + 1.0 / (1.0 + xi / ${g(HOTSPOT_XI0_DEG * D2R)});
    return ${g(4 / (3 * Math.PI))} * ((${g(Math.PI / 2)} - xi) * c + sin(xi)) / (cos(ts) + cos(tv)) * hot - ${g(1 / 3)};
}
float cbKGeo(float ts, float tv, float cphi, float sphi) {
    float tsP = atan(${g(LI_BR)} * tan(ts));
    float tvP = atan(${g(LI_BR)} * tan(tv));
    float tS = tan(tsP);
    float tV = tan(tvP);
    float secS = 1.0 / cos(tsP);
    float secV = 1.0 / cos(tvP);
    float cP = cos(tsP) * cos(tvP) + sin(tsP) * sin(tvP) * cphi;
    float D2 = max(0.0, tS * tS + tV * tV - 2.0 * tS * tV * cphi);
    float x = tS * tV * sphi;
    float cosT = clamp(${g(LI_HB)} * sqrt(D2 + x * x) / (secS + secV), -1.0, 1.0);
    float t = acos(cosT);
    float O = ${g(1 / Math.PI)} * (t - sin(t) * cosT) * (secS + secV);
    return O - secS - secV + 0.5 * (1.0 + cP) * secS * secV;
}
float cbFactor(float fvol, float fgeo, float ts, float tv, float cphi, float sphi) {
    if (tv <= 0.0) return 1.0;
    float r  = 1.0 + fvol * cbKVol(ts, tv, cphi) + fgeo * cbKGeo(ts, tv, cphi, sphi);
    float r0 = 1.0 + fvol * cbKVol(ts, 0.0, 1.0) + fgeo * cbKGeo(ts, 0.0, 1.0, 0.0);
    return clamp(r / r0, ${g(FACTOR_RANGE[0])}, ${g(FACTOR_RANGE[1])});
}
float canopySurfaceFactor(float tree, float snow, float muS, float muV, float cphi, float sphi) {
    float m = ${g(THETA_MAX_DEG * D2R)};
    float ts = min(acos(clamp(muS, 0.0, 1.0)), m);
    float tv = min(acos(clamp(muV, 0.0, 1.0)), m);
    return 1.0 + tree * (cbFactor(${g(CANOPY_CLASSES.tree.fvol)}, ${g(CANOPY_CLASSES.tree.fgeo)}, ts, tv, cphi, sphi) - 1.0)
               + snow * (cbFactor(${g(CANOPY_CLASSES.snow.fvol)}, ${g(CANOPY_CLASSES.snow.fgeo)}, ts, tv, cphi, sphi) - 1.0);
}
`;
