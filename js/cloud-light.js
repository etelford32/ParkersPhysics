/**
 * cloud-light.js — how sunlight, skylight and city light reach a cloud
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE (no DOM, no three.js). The ONE copy of the cloud march's light model
 * (EARTHVIEW_VISUAL_DIALIN_PLAN.md §6.1); js/cloud-volume.js interpolates the
 * GLSL generated here and types none of these numbers. Gate:
 * `node tests/cloud-light.mjs`, which transliterates the GLSL back to JS.
 *
 * WHAT IS PHYSICS
 *   • THE SUN'S COLOUR AT A CLOUD. The direct beam crosses the air ABOVE the
 *     cloud on a slant path. Optical depths are the surface model's own
 *     (js/earth-surface-light.js SURFACE_LIGHT — imported, never retyped):
 *     Rayleigh and aerosol thin with altitude on their scale heights, ozone
 *     is a thin shell above every cloud. The slant factor of an exponential
 *     layer is a Chapman function, approximated in closed form (`chapman`)
 *     and gated against a numerical integration of the same atmosphere along
 *     the ray. A Sun below the local horizon still lights a high cloud: the
 *     ray then dips to a tangent height and comes back up, and its optical
 *     depth is the whole grazing chord minus the part beyond the cloud.
 *     White-balanced to the zenith beam AT THE CLOUD'S OWN ALTITUDE (the
 *     surface model's convention: an overhead Sun is white).
 *   • AIR IN FRONT OF THE CLOUD. The camera looks at the cloud through the
 *     same air: attenuation and single-scattered sunlight by the EXCESS over
 *     a vertical column, so a cloud seen straight down is unchanged and the
 *     haze builds toward the limb.
 *
 * WHAT IS A DISPLAY CHOICE (disclosed, `verified: false`)
 *   • Skylight levels and the twilight tint (`sky*`), the night floor
 *     (airglow + starlight on a cloud: far below anything a daylight
 *     exposure records — drawn faint and blue so an overcast night reads as
 *     night instead of a hole), and how much lamp light a cloud carries
 *     (`city*`: the night map blurred by a mip bias and put on the cloud's
 *     underside — the glow real night imagery shows over cities through thin
 *     cloud). Scale heights are textbook round numbers from memory.
 *
 * The drawn troposphere is vertically exaggerated, so "tangent height" is
 * taken in the DRAWN geometry and converted to kilometres by the caller —
 * the same geometry the march's planet shadow uses, so the colour and the
 * shadow line agree.
 */

import { SURFACE_LIGHT } from './earth-surface-light.js';

const S = SURFACE_LIGHT;

export const CLOUD_LIGHT = Object.freeze({
    verified: false,
    rEarthKm: 6371,
    hRayleighKm: 8.0,          // density scale height of the air
    hAerosolKm: 1.5,           // boundary-layer aerosol
    ozoneKm: 22,               // the ozone layer, as a thin shell
    // Skylight on a cloud (linear, relative to a white cloud in zenith sun):
    // dim and blue from below, brighter from above. The march's old numbers.
    skyLow:  Object.freeze([0.13, 0.17, 0.26]),
    skyHigh: Object.freeze([0.42, 0.50, 0.64]),
    skyMuGain: 1.6, skyMuBias: 0.36,                    // clamp(mu*gain + bias, 0, 1)
    twilightTint: Object.freeze([0.55, 0.70, 1.0]),     // the sky is deep blue once the Sun is down (Chappuis)
    twilightMu: Object.freeze([-0.10, 0.22]),
    // Night: airglow + starlight on the cloud deck. A display floor.
    night: Object.freeze([0.0059, 0.0085, 0.0162]),
    nightTopGain: 1.8,                                  // tops see the whole sky
    // City light carried by cloud above it.
    cityGain: 0.34,
    cityMipBias: 3.0,
    cityBM: 3.0,                                        // …from the Black Marble map, whose averages are far dimmer than its lamps
    cityUnder: 0.75,                                    // how much weaker at the top of the column
    // Air in front of the cloud.
    // The flat shells' one-sample light: what the 3-D march gives a sunlit top on
    // average (its phase functions, facet and gaps between turrets).
    topSun: 0.90, topSky: 0.55, topSkyLow: 0.40, topKm: 14,
    hazeGain: 0.25,                                     // the surface model's own 0.25 (pathRadiance)
});

const C = CLOUD_LIGHT;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const map3 = (f) => [f(0), f(1), f(2)];

/**
 * Slant factor of an exponential layer of scale height H seen from altitude h
 * at cosine mu ≥ 0: optical depth along the ray ÷ the VERTICAL depth above h.
 * c = √(π/2 · (R+h)/H) is the exact horizon value, and
 * 1/(mu + 1/(c·(1 + k·c·mu))) joins it to 1/mu; k = 0.42 is FITTED to a
 * numerical integration (worst error 0.9 % over both scale heights, 0–12 km,
 * every mu — the gate re-measures it; the simpler c/(c·mu + 1) is 16 % off).
 */
export const CHAPMAN_K = 0.42;
export function chapman(mu, hKm, HKm) {
    const c = Math.sqrt(1.5707963 * (C.rEarthKm + hKm) / HKm);
    const m = Math.max(mu, 0);
    return 1 / (m + 1 / (c * (1 + CHAPMAN_K * c * m)));
}

/** Slant factor of a thin shell at ozoneKm seen from below it. */
export function ozoneSlant(mu, hKm) {
    const s = (C.rEarthKm + hKm) / (C.rEarthKm + C.ozoneKm);
    return 1 / Math.sqrt(Math.max(1 - s * s * (1 - mu * mu), 1e-4));
}

/** Slant optical depth of one exponential species (vertical depth tau0 at sea level). */
function speciesTau(tau0, HKm, hKm, mu, tangentKm) {
    const above = tau0 * Math.exp(-hKm / HKm);
    if (mu >= 0) return above * chapman(mu, hKm, HKm);
    // Below the horizon: the whole chord through the tangent point minus the
    // part on the far side of the cloud.
    const atTan = tau0 * Math.exp(-tangentKm / HKm);
    return 2 * atTan * chapman(0, tangentKm, HKm) - above * chapman(-mu, hKm, HKm);
}

/** Real-geometry tangent height (km) of a ray leaving altitude h at cosine mu < 0. */
export function tangentKmReal(hKm, mu) {
    return (C.rEarthKm + hKm) * Math.sqrt(Math.max(1 - mu * mu, 0)) - C.rEarthKm;
}

/**
 * Optical depth of the Sun's beam down to a cloud at hKm, per channel.
 * tangentKm: the tangent height when mu < 0 (default: real geometry).
 */
export function sunPathTau(hKm, mu, tangentKm = null) {
    const tk = mu < 0 ? Math.max(tangentKm ?? tangentKmReal(hKm, mu), 0) : hKm;
    const oz = ozoneSlant(mu, hKm);
    return map3(c => speciesTau(S.tauR[c], C.hRayleighKm, hKm, mu, tk)
                   + speciesTau(S.tauA, C.hAerosolKm, hKm, mu, tk)
                   + S.tauO3[c] * oz);
}

/** The beam's colour at the cloud, white-balanced to an overhead Sun at that altitude. */
export function sunColour(hKm, mu, tangentKm = null) {
    const t = sunPathTau(hKm, mu, tangentKm), z = sunPathTau(hKm, 1);
    return map3(c => Math.exp(-(t[c] - z[c])));
}

/** Skylight + the night floor on a cloud. up: 0 at the volume base, 1 at its top. */
export function skyAmbient(mu, up) {
    const day = clamp(mu * C.skyMuGain + C.skyMuBias, 0, 1);
    const tw = smoothstep(C.twilightMu[0], C.twilightMu[1], mu);
    const nightK = 1 + (C.nightTopGain - 1) * up;
    return map3(c => (C.skyLow[c] + (C.skyHigh[c] - C.skyLow[c]) * up) * day
                     * (C.twilightTint[c] + (1 - C.twilightTint[c]) * tw)
                   + C.night[c] * nightK);
}

/** Lamp light on a cloud above a city. lamp: 0‥1 lamp fraction, dark: 0‥1 (surface model's darkness). */
export function cityGlow(lamp, dark, up) {
    const k = Math.pow(lamp, S.lampGamma) * S.lampGain * C.cityGain * dark * (1 - C.cityUnder * up);
    return map3(c => S.lamp[c] * k);
}

/**
 * Air between the camera and the cloud: { trans, add } per channel, by the
 * excess over a vertical column above hKm. cosScatter = dot(view ray, sun).
 */
export function airInFront(hKm, muV, muS, cosScatter, sunCol) {
    const eR = Math.exp(-hKm / C.hRayleighKm), eA = Math.exp(-hKm / C.hAerosolKm);
    const dR = Math.max(chapman(muV, hKm, C.hRayleighKm) - chapman(1, hKm, C.hRayleighKm), 0);
    const dA = Math.max(chapman(muV, hKm, C.hAerosolKm) - chapman(1, hKm, C.hAerosolKm), 0);
    const pR = 0.75 * (1 + cosScatter * cosScatter);
    const lit = smoothstep(S.shadowMu, 0.02, muS);
    const trans = [], add = [];
    for (let c = 0; c < 3; c++) {
        const tR = S.tauR[c] * eR * dR, tA = S.tauA * eA * dA;
        trans[c] = Math.exp(-(tR + tA));
        // Rayleigh only: the aerosol's forward peak belongs to the cloud's own phase function.
        add[c] = (1 - Math.exp(-tR)) * pR * C.hazeGain * Math.sqrt(sunCol[c]) * lit;
    }
    return { trans, add };
}

// ── GLSL ─────────────────────────────────────────────────────────────────────
const f = (x) => { const s = Number(x).toPrecision(7); return /[.e]/.test(s) ? s : s + '.0'; };
const v3 = (a) => `vec3(${a.map(f).join(', ')})`;

/**
 * GLSL ES 1.00. Every law is a SCALAR function of one channel's constants
 * (typed declarations, no arrays) so the node gate can transliterate it; the
 * vec3 functions at the bottom only call them per channel. NO BACKTICKS.
 */
export const CLOUD_LIGHT_GLSL = /* glsl */`
const float CL_R_KM   = ${f(C.rEarthKm)};
const float CL_H_R    = ${f(C.hRayleighKm)};
const float CL_H_A    = ${f(C.hAerosolKm)};
const float CL_OZ_KM  = ${f(C.ozoneKm)};
const float CL_TAU_A  = ${f(S.tauA)};

float clChapman(float mu, float hKm, float HKm) {
    float c = sqrt(1.5707963 * (CL_R_KM + hKm) / HKm);
    float m = max(mu, 0.0);
    return 1.0 / (m + 1.0 / (c * (1.0 + ${f(CHAPMAN_K)} * c * m)));
}
float clOzoneSlant(float mu, float hKm) {
    float s = (CL_R_KM + hKm) / (CL_R_KM + CL_OZ_KM);
    return 1.0 / sqrt(max(1.0 - s * s * (1.0 - mu * mu), 1e-4));
}
float clSpeciesSlant(float HKm, float hKm, float mu, float tangentKm) {
    float above = exp(-hKm / HKm);
    if (mu >= 0.0) return above * clChapman(mu, hKm, HKm);
    float atTan = exp(-tangentKm / HKm);
    return 2.0 * atTan * clChapman(0.0, tangentKm, HKm) - above * clChapman(-mu, hKm, HKm);
}
float clSunTau1(float tauR, float tauO3, float hKm, float mu, float tangentKm) {
    float tk = mu < 0.0 ? max(tangentKm, 0.0) : hKm;
    return tauR * clSpeciesSlant(CL_H_R, hKm, mu, tk)
         + CL_TAU_A * clSpeciesSlant(CL_H_A, hKm, mu, tk)
         + tauO3 * clOzoneSlant(mu, hKm);
}
float clSunCol1(float tauR, float tauO3, float hKm, float mu, float tangentKm) {
    return exp(-(clSunTau1(tauR, tauO3, hKm, mu, tangentKm) - clSunTau1(tauR, tauO3, hKm, 1.0, hKm)));
}
float clSky1(float lo, float hi, float tint, float night, float mu, float up) {
    float day = clamp(mu * ${f(C.skyMuGain)} + ${f(C.skyMuBias)}, 0.0, 1.0);
    float tw = smoothstep(${f(C.twilightMu[0])}, ${f(C.twilightMu[1])}, mu);
    return (lo + (hi - lo) * up) * day * (tint + (1.0 - tint) * tw)
         + night * (1.0 + ${f(C.nightTopGain - 1)} * up);
}
// Lamp fraction from the night map's linear red (earth-surface-light.js cityLights).
float clLampFraction(float nightRedLinear) {
    float v = max(nightRedLinear, 0.0);
    float code = (v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1.0 / 2.4) - 0.055) * 255.0;
    return clamp((code - ${f(S.lightsFloorCode)}) / ${f(S.lightsSpanCode)}, 0.0, 1.0);
}
float clDarkness(float mu) {
    return 1.0 - smoothstep(${f(S.darkMu[0])}, ${f(S.darkMu[1])}, mu);
}
float clCityK(float lamp, float dark, float up) {
    return pow(lamp, ${f(S.lampGamma)}) * ${f(S.lampGain * C.cityGain)} * dark * (1.0 - ${f(C.cityUnder)} * up);
}
float clAirTrans1(float tauR, float hKm, float muV) {
    float dR = max(clChapman(muV, hKm, CL_H_R) - clChapman(1.0, hKm, CL_H_R), 0.0);
    float dA = max(clChapman(muV, hKm, CL_H_A) - clChapman(1.0, hKm, CL_H_A), 0.0);
    return exp(-(tauR * exp(-hKm / CL_H_R) * dR + CL_TAU_A * exp(-hKm / CL_H_A) * dA));
}
float clAirAdd1(float tauR, float hKm, float muV, float muS, float cosScatter, float sunCol) {
    float dR = max(clChapman(muV, hKm, CL_H_R) - clChapman(1.0, hKm, CL_H_R), 0.0);
    float pR = 0.75 * (1.0 + cosScatter * cosScatter);
    float lit = smoothstep(${f(S.shadowMu)}, 0.02, muS);
    return (1.0 - exp(-tauR * exp(-hKm / CL_H_R) * dR)) * pR * ${f(C.hazeGain)} * sqrt(sunCol) * lit;
}
//VEC3
const vec3 CL_TAU_R  = ${v3(S.tauR)};
const vec3 CL_TAU_O3 = ${v3(S.tauO3)};
const vec3 CL_SKY_LOW  = ${v3(C.skyLow)};
const vec3 CL_SKY_HIGH = ${v3(C.skyHigh)};
const vec3 CL_TWILIGHT = ${v3(C.twilightTint)};
const vec3 CL_NIGHT    = ${v3(C.night)};
const vec3 CL_LAMP     = ${v3(S.lamp)};
vec3 clSunColour(float hKm, float mu, float tangentKm) {
    return vec3(clSunCol1(CL_TAU_R.r, CL_TAU_O3.r, hKm, mu, tangentKm),
                clSunCol1(CL_TAU_R.g, CL_TAU_O3.g, hKm, mu, tangentKm),
                clSunCol1(CL_TAU_R.b, CL_TAU_O3.b, hKm, mu, tangentKm));
}
vec3 clSkyAmbient(float mu, float up) {
    return vec3(clSky1(CL_SKY_LOW.r, CL_SKY_HIGH.r, CL_TWILIGHT.r, CL_NIGHT.r, mu, up),
                clSky1(CL_SKY_LOW.g, CL_SKY_HIGH.g, CL_TWILIGHT.g, CL_NIGHT.g, mu, up),
                clSky1(CL_SKY_LOW.b, CL_SKY_HIGH.b, CL_TWILIGHT.b, CL_NIGHT.b, mu, up));
}
// Shadow of the planet on a point (world units): the Sun is a disc and the air
// bends its light, so the edge is ~100 km wide.
float clPlanetShadow(vec3 p, vec3 sunDir, float rSurf) {
    float along = dot(p, sunDir);
    if (along > 0.0) return 1.0;
    return smoothstep(rSurf * 0.994, rSurf * 1.022, length(p - sunDir * along));
}
// Light on the top of a cloud drawn as a SURFACE (the flat shells): the march's
// own sunlight, facet and skylight, evaluated once. facet = cosine of the Sun's
// angle to the cloud top. See topLight.
vec3 clTopLight(float hKm, float sunEl, float tanKm, float facet, float shadow) {
    float day = mix(${f(C.topSkyLow)}, 1.0, smoothstep(-0.02, 0.40, sunEl));
    return clSunColour(hKm, sunEl, tanKm) * (${f(C.topSun)} * clamp((facet + 0.12) / 1.12, 0.03, 1.0) * shadow)
         + clSkyAmbient(sunEl, clamp(hKm / ${f(C.topKm)}, 0.0, 1.0)) * (${f(C.topSky)} * day);
}
vec3 clCityGlow(float lamp, float dark, float up) {
    return CL_LAMP * clCityK(lamp, dark, up);
}
vec3 clAirTrans(float hKm, float muV) {
    return vec3(clAirTrans1(CL_TAU_R.r, hKm, muV), clAirTrans1(CL_TAU_R.g, hKm, muV), clAirTrans1(CL_TAU_R.b, hKm, muV));
}
vec3 clAirAdd(float hKm, float muV, float muS, float cosScatter, vec3 sunCol) {
    return vec3(clAirAdd1(CL_TAU_R.r, hKm, muV, muS, cosScatter, sunCol.r),
                clAirAdd1(CL_TAU_R.g, hKm, muV, muS, cosScatter, sunCol.g),
                clAirAdd1(CL_TAU_R.b, hKm, muV, muS, cosScatter, sunCol.b));
}
`;
