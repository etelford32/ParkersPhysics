/**
 * cloud-volume.js — volumetric cloud renderer for earth.html
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A single-pass raymarch through the troposphere shell, replacing the three
 * alpha-blended noise DECALS in earth-skin.js's CLOUD_FRAG at the top
 * governor tiers. Same data, given real vertical extent — and, since
 * 2026-09, real MOTION: everything time-dependent below is a function of
 * SIMULATION time, and the motion comes from the wind field.
 *
 * WHAT THIS FIXES
 * ───────────────
 * The decal shader had hit its ceiling. Three shells of FBM alpha stacked
 * over a lit sphere can produce a coverage map, but it cannot produce a
 * cloud: there is no depth to integrate through, so there are no dark bases,
 * no bright tops, no shafts, no limb puff, and every fragment resolves to
 * roughly the same mid-grey. That is the "grey soup" the layered
 * compositing, the mass-clumping S-curve and the relief-bump pass were each
 * trying to fake, and it is why the globe read as smeared rather than
 * cloudy. Integrating along the view ray gets all of it for free, because
 * all of it is the same phenomenon: light attenuating through a medium.
 *
 * WHAT IT DOES NOT CHANGE
 * ───────────────────────
 * The DATA. Coverage still comes from the Open-Meteo low/mid/high channels
 * and the satellite mosaic exactly as CLOUD_FRAG consumed them, including
 * the Phase-2.5 IR deck routing. The march decides where the mass SITS in
 * the column and how light moves through it; it never invents coverage.
 * Research / measured-only mode does NOT use this path at all (see the
 * routing note below) — a volumetric render implies vertical structure the
 * measured fields did not supply.
 *
 * THE CLOCK (Phase 4 — js/cloud-time.js is the ONE copy of the rules)
 * ─────────────────────────────────────────────────────────────────────
 * Three things used to run on three clocks: the coverage grid on the time
 * bus, the mosaic on wall-clock, the noise on clock.getElapsedTime(). Now:
 *
 *   • `u_sim_time` is simulation seconds (relative to a page epoch — a raw
 *     epoch-ms value has 128 s of float32 precision, which is useless).
 *     Pause freezes the clouds; 60× runs them 60× faster; revisiting an
 *     instant reproduces it. The MORPH rate is per sim-MINUTE what the old
 *     wall-clock drift was per second (FLOW.morphRatePerSec) — real cloud
 *     morphology evolves over hours, and the wind carries the visible motion.
 *   • The procedural noise is a two-phase FLOW MAP advected by the surface
 *     wind (scaled aloft by windGainAt): the sample point is displaced
 *     upstream by phase × period × wind on two layers half a period apart,
 *     cross-faded so each layer's reset hides under the other. Bounded
 *     distortion, no pops, and the clouds stream along the jet and spiral
 *     into lows because that is what the wind field does.
 *   • The mosaic is sampled UPSTREAM by `u_sat_lead` (sim time − frame
 *     time) × wind — a 10-min frame MOVES for the ten minutes it stands in
 *     for, the next frame lands where the last one had drifted to, and the
 *     same displacement with a lead of hours is the persistence-advection
 *     NOWCAST cloud-time.js resolves for the near future. `u_sat_prev` +
 *     `u_sat_blend` cross-fade frame swaps; `u_sat_weight` is the mode's
 *     confidence (0 in the deep future — the render is model-only there,
 *     and the page says so).
 *
 * The phase numbers (`u_flow` = (phaseA·T, phaseB·T, blend)) are computed
 * on the JS side from the same kernel, once per frame, so the branch on
 * the blend weight below is UNIFORM across pixels and a fresh reset costs
 * one noise evaluation, not two.
 *
 * THE IR TOP IS THE VOLUME'S TOP
 * ──────────────────────────────
 * The mosaic's B channel is an IR brightness-temperature proxy; decoded
 * against 2 m temperature and a 6.5 K/km lapse it is an OBSERVED cloud-top
 * height. The decal shader could only use it to pick which of three flat
 * shells to paint. Here it sets the actual top of the marched column, so a
 * measured 13 km overshoot renders as a tower that is 13 km tall. Where no
 * IR disc saw the pixel the column falls back to the model's nominal deck
 * extents — procedural-fill regions grow no fake towers.
 *
 * GEOMETRY / COVERAGE
 * ───────────────────
 * The carrier mesh is a unit sphere scaled just past the volume top, drawn
 * `side: BackSide, depthTest: false`. BackSide is what makes the same
 * material work from OUTSIDE the volume (back faces cover exactly the
 * shell's silhouette) and from INSIDE it (back faces surround you) — which
 * the altitude ramp needs, because the camera is allowed to descend into
 * the stack. depthTest is off because the march establishes its own
 * occlusion: it clips at the planet sphere analytically, so the ground
 * hides cloud correctly without the depth buffer, and a fragment whose ray
 * misses the shell early-outs before any march cost.
 *
 * The march runs in WORLD space (concentric spheres are rotation-invariant,
 * so intersections need no frame change) and only the SAMPLE DIRECTION is
 * rotated into the Earth-fixed frame by `u_earth_rot`. Do not re-add a
 * per-vertex object-space transform for this — `inverse()` is GLSL3-only
 * and the mesh must stay un-rotated for the scale-tracking to be one line.
 *
 * PLANET SHADOW IS REAL HERE
 * ──────────────────────────
 * The light march tests the sun ray against the planet sphere, so the
 * terminator, the long shadow-side falloff and the reddening all fall out
 * of geometry instead of the decal shader's hand-tuned NdotL biases and
 * per-deck `u_shell_lift` constants. That is why those uniforms have no
 * analogue here.
 *
 * COST + ROUTING
 * ──────────────
 * This is fragment-bound and expensive. Two things keep it on screen on
 * hardware that used to lose it:
 *
 *   1. HALF-RESOLUTION. `VolumeCompositor` renders the carrier mesh into an
 *      offscreen target at `scale` (default 0.5) of the drawing buffer and
 *      composites it into the scene through a screen quad with the SAME
 *      premultiplied blend, at the same renderOrder the mesh had. Clouds are
 *      low-frequency; a 2× bilinear upsample of a raymarch is standard
 *      practice and buys ~4× on fill rate. `?cloud_res=1` disables it.
 *   2. The light march runs on ALTERNATE primary steps and the result is
 *      reused: sun transmittance varies slowly along the ray and it is the
 *      dominant term (light steps × primary steps density evaluations).
 *
 * The routing (earth.html `_updateCloudShellMode`) now keeps the march live
 * one governor tier down — at the 28-step rung instead of the 48 — rather
 * than swapping to the decals. THAT SWAP WAS THE "KEEPS REGRESSING" REPORT:
 * the governor is reactive, the march pushed a mid-range GPU over the
 * demotion threshold, the decals ran fast enough to promote it back, and
 * the page ping-ponged between two different-looking planets. A cheaper
 * march is the same planet with less detail. Every other state — the floor
 * tier, research mode, the whole software-GL path CI runs on — still falls
 * back to the composite CLOUD_FRAG shell. Both paths stay live and neither
 * is dead code. Step counts come from `marchLadder()` so the ladder is
 * data, not scattered magic numbers.
 *
 * Altitudes, radii and the exaggeration factor all come from
 * js/atmo-scale.js; timing rules from js/cloud-time.js. This module owns no
 * geometry or timing constants of its own.
 */

import * as THREE from 'three';
import { GEO_GLSL } from './geo/coords.glsl.js';
import { INSET_GLSL_HELPERS } from './geo/inset.glsl.js';
import { SAT_DETAIL_GLSL } from './cloud-mosaic-core.js';
import {
    R_EARTH_KM, DECK_ALTITUDE_KM, VOLUME_TOP_KM, VOLUME_BASE_KM,
    SURFACE_CLEARANCE_R,
} from './atmo-scale.js';
import { CLOUD_BASE_GLSL, OBS_TOP_FADE_KM, MARCH_CAP } from './weather-derived.js';
import { FLOW, R_EARTH_M, AGE_FULL_SCALE_S, windGainAt, flowPhase } from './cloud-time.js';
import { CLOUD_LIGHT, CLOUD_LIGHT_GLSL } from './cloud-light.js';
import { MOON_GLSL } from './moonlight.js';
import { EARTH_SKY, EARTH_SKY_GLSL_STRETCHED } from './earth-sky.js';

/** The least top height of a cloud the satellite measured, km (a display floor: fog can be lower). */
const LOW_SHEET_TOP_KM = 0.9;
/** Samples of the air between the camera and the cloud (js/earth-sky.js groundSteps). */
const CLOUD_AIR_STEPS = EARTH_SKY.groundSteps;
/**
 * Light from below in the air over cloud: half of it (isotropic scattering, the
 * lower half of the sky) × the mean albedo of a cloudy scene, 0.6. The albedo is
 * from memory, verified: false.
 */
export const CLOUD_BOUNCE = 0.5 * 0.6;
import { CLOUD_TONE_GLSL } from './cloud-tone.js';
import { CLOUD_NEAR_GLSL } from './cloud-near.js';
import { SAT_MOTION_GLSL, SAT_ADVECT_ALT_KM } from './cloud-motion.js';

/**
 * THE LOOK (2026-12-24, `u_look`: 1 = shipped, 0 = the look until then —
 * `?cloudlook=legacy`, the A/B and the gates' negative control). Four
 * things, each answering something measured on the old frames:
 *
 *   SHAPE   The base field was value noise whose octaves all shared one
 *           axis-aligned lattice, so clouds were 2.6° rectangles (1/22 rad —
 *           the lattice cell). It is now gradient noise with every octave
 *           ROTATED. Its spread equals the value FBM's (σ 0.1126 vs 0.1132 at
 *           4 octaves, 0.1366 vs 0.1374 at 2 — measured), so the coverage
 *           remap gives the same cloud amount.
 *   DETAIL  Edges are eroded by cellular (Worley) billows instead of more
 *           value noise, and by finer tiers that switch on only where a
 *           pixel resolves them (`u_px_angle`: target radians per pixel ×
 *           the sample's distance). The finest noise used to be 28 km, so a
 *           close-up was mush. Detail erodes EDGES only — it never adds
 *           cover the data did not supply.
 *   LIGHT   js/cloud-light.js: the Sun's colour through the air above the
 *           cloud (it was white until 16° elevation, then one orange), a
 *           twilight-blue sky, a faint blue night floor (it was a grey
 *           veil), lamp light under cloud over cities, and the air in front
 *           of the cloud toward the limb.
 *   NOISE   The start-offset jitter is integrated over frames while the
 *           view holds still (VolumeCompositor `accumulate`) instead of
 *           being left as a stipple for the bloom to hide.
 */
export const LOOK = Object.freeze({
    // Edge-erosion tiers: [frequency × the base field's, strength, cellular?].
    // Wavelengths 67 / 26 / 10 / 4 km on the 290 km base cell.
    billowA: 4.3, billowB: 11.0, wispC: 28.0, wispD: 70.0,
    // A tier is drawn where its wavelength spans this many target pixels.
    resolvePx: Object.freeze([2.0, 5.0]),
    baseScale: 22.0,
});

/**
 * Primary / light march step budget per quality tier. Mirrors the tiering of
 * CLOUD_FRAG's `u_quality` so a governor step changes both shaders' cost in
 * the same direction. The top two rungs are reachable by the governor (the
 * volumetric path routes at q > 0.45); the floor rung exists for the URL
 * override (`?cloud_quality=`).
 */
export function marchLadder(quality) {
    if (quality > 0.83) return { primary: 48, light: 6 };
    if (quality > 0.45) return { primary: 28, light: 4 };
    return { primary: 16, light: 3 };
}

/** Hard ceilings the GLSL loops are compiled with (GLSL ES 1.00 needs
 *  constant bounds; the uniforms break out early below these). */
const EDGE_STEPS = 12;           // quarter steps a ray may spend on cloud edges (three edges)
const MAX_PRIMARY_STEPS = 64 + EDGE_STEPS;
const MAX_LIGHT_STEPS   = 8;

export { SAT_ADVECT_ALT_KM };


// ── Shared GLSL: the observed column ────────────────────────────────────────
// ONE copy of how a march reads the satellite at a column: upstream by the
// frame lead × wind, each disc by its own age, cross-faded with the previous
// frame, confidence × the mode weight; and the IR top decoded against the
// 2 m temperature. VOLUME_FRAG and the rain shafts (js/precip-shafts.js)
// interpolate these strings — a shaft hangs from the base the march draws.
// SAT_COLUMN_GLSL requires GEO_GLSL, INSET_GLSL_HELPERS, SAT_DETAIL_GLSL,
// SAT_CONSTS_GLSL, ADVECT_DIR_GLSL, R_EARTH_M_C and the uniforms u_satellite,
// u_sat_prev, u_sat_lead, u_sat_prev_lead, u_sat_blend, u_sat_weight,
// u_flow_gain. NO BACKTICKS in here.
export const SAT_CONSTS_GLSL = /* glsl */`
const float SAT_WIND_GAIN  = ${windGainAt(SAT_ADVECT_ALT_KM).toFixed(4)};
// Seconds a FULL G code (255) adds to the frame lead: the mosaic's G channel
// is each disc's age behind the newest disc (cloud-time.js encodeAgeCode,
// MOSAIC.ageCodeMin minutes per code), so every disc is advected by its own
// lead — Phase 0.6, "EVERY DISC HAS ITS OWN TIME" in cloud-time.js.
const float SAT_AGE_S      = ${AGE_FULL_SCALE_S.toFixed(1)};
`;

export const ADVECT_DIR_GLSL = /* glsl */`
// ── Wind advection (mirrors cloud-time.js tangentFrame / advectDirection) ───
// Local east / north at unit direction n in the Earth-fixed frame (spin axis
// +Y, lon 0 at +X, 90°E at −Z — js/geo/coords.js). Displace UPSTREAM by the
// wind for dtSec: the material at n now was at the returned direction dtSec
// ago. First-order semi-Lagrangian; the leads are clamped on the JS side.
vec3 advectDir(vec3 n, vec2 wind, float dtSec, float gain) {
    vec3  east = vec3(n.z, 0.0, -n.x);
    float el   = length(east);
    east = el < 1e-6 ? vec3(1.0, 0.0, 0.0) : east / el;
    vec3  north = cross(n, east);
    float k = dtSec * gain * u_flow_gain / R_EARTH_M_C;
    return normalize(n - (east * wind.x + north * wind.y) * k);
}
`;

export const SAT_COLUMN_GLSL = /* glsl */`
${SAT_MOTION_GLSL}
vec3 g_satDir = vec3(0.0);   // where satColumn last read the current frame
// The observed sample at column nObj (Earth-fixed unit direction) with the
// 10 m wind there; .a is the confidence already times u_sat_weight. Call only
// while u_satellite_on > 0.5 && u_sat_weight > 0.001.
vec4 satColumn(vec3 nObj, vec2 wind) {
    // The observed frame is sampled UPSTREAM of the sample point by the
    // lead × wind: a frame stands in for an instant it was not taken
    // at, and the cloud that is here now was there then. The same tap
    // with an hours-long lead is the nowcast (see header).
    // The drift is the clouds' own, measured from two pictures
    // (js/cloud-motion.js), the wind × gain where none was measured.
    vec2 drift = satDrift(normalToUV(nObj), wind, SAT_WIND_GAIN);
    vec3 nSat = advectDir(nObj, drift, u_sat_lead, 1.0);
    vec4 sat  = sampleSat(nSat);   // seam-safe global + regional window (SAT_DETAIL_GLSL)
    // Per-disc lead: an older disc is advected further by exactly its
    // age behind the newest (G). The newest disc (g = 0) pays no second
    // fetch; the branch is uniform within a disc.
    if (sat.g > 0.001) {
        nSat = advectDir(nObj, drift, u_sat_lead + sat.g * SAT_AGE_S, 1.0);
        sat  = sampleSat(nSat);
    }
    if (u_sat_blend > 0.001) {
        vec3 nPrev = advectDir(nObj, drift, u_sat_prev_lead, 1.0);
        vec4 prev  = SAT_TAP(u_sat_prev, nPrev);
        if (prev.g > 0.001) {
            nPrev = advectDir(nObj, drift, u_sat_prev_lead + prev.g * SAT_AGE_S, 1.0);
            prev  = SAT_TAP(u_sat_prev, nPrev);
        }
        sat = mix(sat, prev, u_sat_blend);
    }
    sat.a *= u_sat_weight;
    g_satDir = nSat;
    return sat;
}
// IR cloud-top height (km) from the observed sample against the 2 m
// temperature; -1 where the frame carries no IR top. Keep the
// 26.85 - b*105 ramp in lockstep with IR_BT_WARM_K / IR_BT_COLD_K in
// cloud-mosaic-core.js and with CLOUD_FRAG's copy.
float satTopKm(vec4 sat, float t2mC) {
    if (sat.b <= 0.02) return -1.0;
    float btC = 26.85 - sat.b * 105.0;
    return clamp((t2mC - btC) / 6.5, 0.0, 17.0);
}
`;

export const VOLUME_VERT = /* glsl */`
varying vec3 vWorldPos;
void main() {
    vWorldPos   = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// ── THE CLOUD FIELD ──────────────────────────────────────────────────────────
// Everything that defines WHERE the cloud is and how much light it stops:
// uniforms, noise, the column, densityGeo/densityAt and sigmaScale. The march
// (VOLUME_FRAG below) and the ground cloud-shadow map (js/cloud-shadow-map.js,
// plan 4.3) both interpolate THIS string, so a shadow on the ground is cast by
// the same field the sky draws — there is no second cloud model.
export const CLOUD_FIELD_GLSL = /* glsl */`
${GEO_GLSL}

uniform sampler2D u_cloud_layers;   // R=low G=mid B=high A=precip  [0-1]
uniform sampler2D u_satellite;      // R=cover  G=disc age code  B=IR top proxy  A=confidence
uniform sampler2D u_sat_prev;       // the frame being cross-faded FROM
uniform sampler2D u_weather;        // R=temp (t2m, normalised)
uniform sampler2D u_wind;           // RG = 10 m wind U,V  (x*2-1)*u_wind_max m/s

uniform vec3  u_sun_dir;            // world space, unit
uniform float u_earth_rot;          // planet spin, radians (world → Earth-fixed)
uniform float u_sim_time;           // SIMULATION seconds, relative to the page epoch
uniform vec3  u_flow;               // (phaseA·T, phaseB·T, blend) — cloud-time.js flowPhase
uniform float u_flow_gain;          // display exaggeration of the advection (1 = physical)
uniform float u_wind_max;           // m/s at texel value 1
uniform float u_sat_lead;           // s the CURRENT mosaic frame is advected by
uniform float u_sat_prev_lead;      // s the PREVIOUS frame is advected by
uniform float u_sat_blend;          // weight of the previous frame [0,1]
uniform float u_sat_weight;         // mode confidence (0 = model only)
uniform float u_frame;              // frame counter (jitter decorrelation)
uniform float u_exag;               // vertical exaggeration (atmo-scale)
uniform float u_r_base;             // volume inner radius, world units
uniform float u_r_top;              // volume outer radius, world units
uniform float u_r_surface;          // planet sphere, for shadow + clipping
uniform float u_satellite_on;
uniform float u_cloud_data_strength;
uniform float u_lcl_base;           // 1 = low deck stands on the LCL, 0 = fixed deck (A/B, negative control)
uniform float u_obs_base;           // 1 = an observed IR top below the LCL lowers the base, 0 = it only caps (A/B)
${INSET_GLSL_HELPERS}
uniform float u_sat_lod;            // mip of the satellite frame one target pixel covers
#define SAT_TAP(tex, n) texture2DLodEXT(tex, normalToUV(n), u_sat_lod)
${SAT_DETAIL_GLSL}
uniform float u_density;            // global optical-depth scale (tuning knob)
uniform int   u_steps;              // primary march steps
uniform int   u_light_steps;        // light march steps
uniform float u_look;               // 1 = the 2026-12 look, 0 = legacy (A/B, negative control)
uniform sampler2D u_night;          // the surface's city-light map (linear red)
uniform float u_city_lights;        // the Lights layer's switch
uniform float u_lamps_bm;           // u_night is the Black Marble map (raw, root-coded)
uniform float u_px_angle;           // radians per TARGET pixel (the half-res buffer's)
uniform float u_tone;               // 1 = thickness sets opacity and brightness (js/cloud-tone.js), 0 = every cloud white (A/B)
uniform float u_sat_texel_km;       // one pixel of the satellite frame at the equator, km
uniform float u_sat_detail_km;      // …and of the regional window
uniform float u_relief;             // 1 = clouds have relief and shade each other, 0 = as before 2026-12-27 (A/B)

const float R_EARTH_KM_C   = ${R_EARTH_KM.toFixed(1)};
const float R_EARTH_M_C    = ${R_EARTH_M.toFixed(1)};
const float R_CLEAR_C      = ${SURFACE_CLEARANCE_R.toFixed(6)};
const float VOL_TOP_KM     = ${VOLUME_TOP_KM.toFixed(2)};
const float VOL_BASE_KM    = ${VOLUME_BASE_KM.toFixed(3)};
const float LOW_BASE_KM    = ${DECK_ALTITUDE_KM.low.base.toFixed(2)};
const float LOW_TOP_KM     = ${DECK_ALTITUDE_KM.low.top.toFixed(2)};
const float MID_BASE_KM    = ${DECK_ALTITUDE_KM.mid.base.toFixed(2)};
const float MID_TOP_KM     = ${DECK_ALTITUDE_KM.mid.top.toFixed(2)};
const float HIGH_BASE_KM   = ${DECK_ALTITUDE_KM.high.base.toFixed(2)};
const float HIGH_TOP_KM    = ${DECK_ALTITUDE_KM.high.top.toFixed(2)};
const float OBS_TOP_FADE_KM = ${OBS_TOP_FADE_KM.toFixed(2)};
// Depth of the thin-at-the-base density ramp: 9 % of the marched volume, as before.
const float BASE_RAMP_KM = ${(0.09 * (VOLUME_TOP_KM - VOLUME_BASE_KM)).toFixed(4)};
// The LCL cloud base — generated by js/weather-derived.js, the rain shafts' own copy.
${CLOUD_BASE_GLSL}
// Timing constants — interpolated from js/cloud-time.js FLOW, never typed.
const float FLOW_PERIOD_S  = ${FLOW.periodSec.toFixed(1)};
const float MORPH_RATE     = ${FLOW.morphRatePerSec.toExponential(6)};
const float WIND_GAIN_ALOFT = ${FLOW.windGainAloft.toFixed(3)};
const float WIND_GAIN_TOP_KM = ${FLOW.windGainTopKm.toFixed(2)};
${SAT_CONSTS_GLSL}

// ── Noise ────────────────────────────────────────────────────────────────────
// Same hash/value-noise construction as CLOUD_FRAG so the two paths share a
// visual family — a governor flip between them must not look like a different
// planet's weather.
float hash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    float x00 = mix(n000, n100, f.x);
    float x10 = mix(n010, n110, f.x);
    float x01 = mix(n001, n101, f.x);
    float x11 = mix(n011, n111, f.x);
    return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}

// NORMALISED to [0,1] — divide by the amplitude actually summed, not by a
// constant. The coverage remap in densityAt() thresholds against (1 - cover),
// so it assumes its input spans the unit interval. An un-normalised 3-octave
// sum tops out at 0.875 and averages ~0.44, which silently made every cell
// with less than ~55% cover render as clear sky: the globe came back almost
// cloudless and it read as "the data isn't arriving" rather than as a
// one-line scaling bug. Keep the division.
float fbm3(vec3 p, int octaves) {
    float v = 0.0, a = 0.5, f = 1.0, norm = 0.0;
    for (int i = 0; i < 5; i++) {
        if (i >= octaves) break;
        v += a * vnoise3(p * f);
        norm += a;
        f *= 2.17;      // non-integer lacunarity: keeps octaves from
        a *= 0.5;       // re-aligning into visible lattice grids
    }
    return v / max(norm, 1e-5);
}

// ── The 2026-12 shape field (u_look = 1) ─────────────────────────────────────
vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}
// Gradient noise, about [-0.6, 0.6]. Its zero set is not tied to the lattice
// the way a value noise's blobs are, which is what removes the rectangles.
float gnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = dot(hash33(i) * 2.0 - 1.0, f);
    float n100 = dot(hash33(i + vec3(1.0, 0.0, 0.0)) * 2.0 - 1.0, f - vec3(1.0, 0.0, 0.0));
    float n010 = dot(hash33(i + vec3(0.0, 1.0, 0.0)) * 2.0 - 1.0, f - vec3(0.0, 1.0, 0.0));
    float n110 = dot(hash33(i + vec3(1.0, 1.0, 0.0)) * 2.0 - 1.0, f - vec3(1.0, 1.0, 0.0));
    float n001 = dot(hash33(i + vec3(0.0, 0.0, 1.0)) * 2.0 - 1.0, f - vec3(0.0, 0.0, 1.0));
    float n101 = dot(hash33(i + vec3(1.0, 0.0, 1.0)) * 2.0 - 1.0, f - vec3(1.0, 0.0, 1.0));
    float n011 = dot(hash33(i + vec3(0.0, 1.0, 1.0)) * 2.0 - 1.0, f - vec3(0.0, 1.0, 1.0));
    float n111 = dot(hash33(i + vec3(1.0, 1.0, 1.0)) * 2.0 - 1.0, f - vec3(1.0, 1.0, 1.0));
    return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
               mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
// Every octave turned by a fixed rotation, so no two share lattice axes.
const mat3 OCT_ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
// Centred on 0.5 with the value FBM's spread (measured — see LOOK), clamped
// to the unit interval the coverage remap assumes.
float gfbm3(vec3 p, int octaves) {
    float v = 0.0, a = 0.5, norm = 0.0;
    for (int i = 0; i < 5; i++) {
        if (i >= octaves) break;
        v += a * gnoise3(p);
        norm += a;
        p = OCT_ROT * p * 2.17;
        a *= 0.5;
    }
    return clamp(0.5 + v / max(norm, 1e-5), 0.0, 1.0);
}
// Cellular (Worley) F1 distance, 0 at a feature point. 1 - worley3 is a field
// of rounded bumps: eroding a cloud edge with it leaves billows. Searched over
// the 2x2x2 cells around the point (8 hashes, not 27): it misses the true
// nearest point now and then, which an erosion pattern does not show.
float worley3(vec3 p) {
    vec3 i = floor(p - 0.5);
    vec3 f = p - i;
    float d = 1.0;
    for (int x = 0; x <= 1; x++) {
        for (int y = 0; y <= 1; y++) {
            for (int z = 0; z <= 1; z++) {
                vec3 g = vec3(float(x), float(y), float(z));
                vec3 r = g + hash33(i + g) - f;
                d = min(d, dot(r, r));
            }
        }
    }
    return sqrt(d);
}
// 1 where a noise of frequency 'freq' (in base-field units) spans enough
// target pixels at distance 'dist' to be drawn, 0 where it would alias.
float resolved(float freq, float dist) {
    float px = (1.0 / (${LOOK.baseScale.toFixed(1)} * freq)) / max(dist * u_px_angle, 1e-7);
    return smoothstep(${LOOK.resolvePx[0].toFixed(1)}, ${LOOK.resolvePx[1].toFixed(1)}, px);
}

// Interleaved gradient noise (Jimenez 2014): a per-pixel jitter with a far
// better spectrum than a hash of the fragment coordinate, and cheaper. The
// golden-ratio frame offset decorrelates it frame to frame.
float ign(vec2 p) {
    return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
}

vec3 rotateY(vec3 p, float a) {
    float c = cos(a), s = sin(a);
    return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}

${ADVECT_DIR_GLSL}
// Surface → aloft wind gain (cloud-time.js windGainAt).
float windGain(float altKm) {
    float x = clamp(altKm / WIND_GAIN_TOP_KM, 0.0, 1.0);
    return 1.0 + WIND_GAIN_ALOFT * x * x * (3.0 - 2.0 * x);
}

vec2 windAt(vec2 uv) {
    return (texture2D(u_wind, uv).rg * 2.0 - 1.0) * u_wind_max;
}

// ── Ray/sphere ───────────────────────────────────────────────────────────────
// Origin-centred sphere of radius R. Returns (tNear, tFar); tFar < 0 or
// tFar < tNear means "no useful hit". Kept branch-free — it is called up to
// four times per fragment before any march decision is made.
vec2 raySphere(vec3 ro, vec3 rd, float R) {
    float b = dot(ro, rd);
    float c = dot(ro, ro) - R * R;
    float disc = b * b - c;
    if (disc < 0.0) return vec2(1.0, -1.0);
    float s = sqrt(disc);
    return vec2(-b - s, -b + s);
}

// Real altitude (km) at a world radius, undoing the exaggeration. Every
// physical decision below is made in KILOMETRES, never in globe radii, so
// the ramp can move the geometry without changing a single cloud's shape.
float altitudeKm(float r) {
    return (r - R_CLEAR_C) * R_EARTH_KM_C / max(u_exag, 0.0001);
}

// Soft vertical membership of a deck [base, top]: 1 through the middle,
// easing out over the outer 35% so decks blend instead of stacking as slabs.
float deckProfile(float altKm, float base, float top) {
    // NB: 'half' is a GLSL reserved word — do not shorten halfSpan back to it.
    float mid     = 0.5 * (base + top);
    float halfSpan = max(0.5 * (top - base), 0.001);
    float d       = abs(altKm - mid) / halfSpan;
    return 1.0 - smoothstep(0.65, 1.0, d);
}

// ── Column properties ────────────────────────────────────────────────────────
// Everything that depends only on WHERE ON THE GLOBE the sample is (not how
// high). Sampled per march step, but all taps are on smoothly-upsampled
// coarse fields so the cost is texture bandwidth, not detail.
struct Column {
    float covLow;
    float covMid;
    float covHigh;
    float precip;
    float topKm;      // observed cloud-top height, < 0 when no IR estimate
    float conf;       // satellite observation confidence (× mode weight)
    float tone;       // brightness per unit of opacity: a thin cloud is dim (js/cloud-tone.js)
    vec2  wind;       // 10 m wind, m/s east/north — drives every advection
    float lowBaseKm;  // the low deck's base: the column's LCL (weather-derived.js)
    float lowTopKm;   //   …and its top, base + the deck's nominal depth
    float valley;     // 0 on a turret, 1 in the gap between turrets (relief only)
    float surfKm;     // height of the cloud's upper surface, for its shading (relief only)
    float heave;      // stretch of an UNOBSERVED column above its base, 1 = none (relief only)
    float seen;       // observed reflectance, 0–1 (js/cloud-tone.js)
    float texKm;      // pixel size of the satellite picture here, km (1000 = no picture)
    float lclW;       // 1 where the LCL deck is drawn, 0 = the fixed deck law
};

${CLOUD_TONE_GLSL}
${SAT_COLUMN_GLSL}
float g_detailDist = 0.0;   // see densityGeo
// Invented lumps of wavelength lamKm: 1 where the satellite picture is too coarse
// to show them, 0 where it shows the real ones (two pixels a wavelength).
float unseen(float lamKm, float texKm) { return smoothstep(0.7, 1.4, 2.0 * texKm / lamKm); }
Column columnAt(vec3 nObj) {
    Column c;
    vec2 uv   = normalToUV(nObj);
    vec4 cl   = texture2D(u_cloud_layers, uv);
    float g   = clamp(u_cloud_data_strength * 2.0, 0.0, 1.0);
    // Data-GATED coverage, lockstep with CLOUD_FRAG: a clear grid cell must
    // read as clear. A base floor here is what made the old globe
    // permanently half-overcast.
    c.covLow  = mix(0.55, mix(0.02, 1.00, cl.r), g);
    c.covMid  = mix(0.40, mix(0.02, 0.95, cl.g), g);
    c.covHigh = mix(0.30, mix(0.01, 0.90, cl.b), g);
    c.precip  = cl.a;
    c.topKm   = -1.0;
    c.conf    = 0.0;
    c.seen    = 0.0;
    c.texKm   = 1000.0;
    c.valley  = 0.0;
    c.surfKm  = -1.0;
    c.heave   = 1.0;
    c.tone    = u_tone > 0.5 ? ctGain(ctFromAlpha(max(c.covLow, max(c.covMid, c.covHigh)))) : 1.0;
    float seen = 0.0, bump = 0.0;
    c.wind    = windAt(uv);

    // LOW DECK ON THE LCL. The base is the lifting condensation level from
    // this cell's 2 m T and RH — the SAME function the rain shafts hang from
    // (CLOUD_BASE_GLSL, generated by js/weather-derived.js), so the drawn
    // cloud base and the top of the shaft are one number. Gated on a loaded
    // weather frame: before the feed lands the buffer is all zeros, which
    // reads as −60 °C / 0 % and would lift every deck to the 4.5 km clamp.
    vec4 wx0 = texture2D(u_weather, uv);
    c.lclW      = u_lcl_base * step(0.0005, wx0.b) * g;
    c.lowBaseKm = LOW_BASE_KM;
    c.lowTopKm  = LOW_TOP_KM;
    if (c.lclW > 0.0) {
        c.lowBaseKm = pdCloudBaseKm(wx0.r * 110.0 - 60.0, wx0.b * 100.0);
    }

    if (u_satellite_on > 0.5 && u_sat_weight > 0.001) {
        // The observed column (SAT_COLUMN_GLSL — the rain shafts read the
        // SAME function, so the base they hang from is the base drawn here).
        vec4 sat = satColumn(nObj, c.wind);
        c.conf   = sat.a;
        seen = ctReflectance(sat.r);
        c.seen = seen;
        float satShape = u_tone > 0.5 ? ctAlpha(seen) : smoothstep(0.02, 0.92, sat.r);
        c.topKm   = satTopKm(sat, wx0.r * 110.0 - 60.0);
        // A cloud as warm as the air at the ground still has a top above it. Read as
        // 0 km it counted as 'no height measured' and stood 2 km tall, beside
        // neighbours squashed into the ground: a dark line round every low sheet.
        if (u_tone > 0.5 && c.topKm >= 0.0) c.topKm = max(c.topKm, ${LOW_SHEET_TOP_KM.toFixed(1)});
        c.tone    = u_tone > 0.5 ? mix(c.tone, ctGain(seen), c.conf)
                  : mix(1.0, mix(0.80, 1.03, smoothstep(0.15, 0.75, sat.b)), c.conf);
        c.texKm = u_sat_texel_km;
        if (u_sat_detail_on > 0.5) c.texKm = mix(c.texKm, u_sat_detail_km, insetWeight(insetUV(normalToUV(g_satDir), u_sat_detail_bounds)));
        if (u_relief > 0.5) {
            // LUMPS FROM THE PICTURE: thicker than its surroundings (~8 pixels
            // round it) means a higher top. The temperature that gives the
            // height is smooth over ~20 km; the visible picture is not.
            float round8 = ctReflectance(texture2DLodEXT(u_satellite, normalToUV(g_satDir), max(u_sat_lod, 0.0) + 3.0).r);
            bump = clamp((seen - round8) * 2.2, -0.6, 0.6) * c.conf;
        }
        // OBSERVATION RULES WHERE IT LOOKED (lockstep with CLOUD_FRAG): the
        // column is the measured cover up to the measured top, and the
        // model's decks fade out with the confidence that says so. At 0.85 /
        // 0.68 / 0.6 of a vote each, clear sky the satellite had seen was
        // still painted with 5° blobs of model cloud.
        // Thick cover fills the column under its top; thin cover is one deck
        // (a veil of cirrus does not stand on two more decks of itself).
        float wHigh = smoothstep(5.0, 8.5, c.topKm);
        float wMid  = smoothstep(1.6, 4.2, c.topKm) * (1.0 - wHigh);
        float wLow  = 1.0 - wMid - wHigh;
        c.covLow  = mix(c.covLow,  satShape * mix(satShape, 1.0, wLow),         c.conf);
        c.covMid  = mix(c.covMid,  satShape * mix(satShape, 1.0, wMid + wLow),  c.conf);
        c.covHigh = mix(c.covHigh, satShape * mix(satShape, 1.0, wHigh),        c.conf);
        // Rain in the model cannot raise a cloud where the sky was seen clear.
        c.precip *= 1.0 - c.conf * (1.0 - smoothstep(0.05, 0.40, sat.r));
    }
    if (u_relief > 0.5) {
        // RELIEF. The infrared top is one smooth height per ~20 km pixel, and a
        // model column has only three flat decks, so a storm was a table with a
        // flat lid and nothing on it could catch the light. The tops are broken
        // into turrets: invented, zero-mean, in proportion to how tall the cloud
        // is, and only at sizes the picture does not resolve (unseen): where it
        // does, its own bright lumps are the relief (bump, above).
        vec3 q = OCT_ROT * nObj * 47.0;                         // cells of 135, 58 and 25 km
        float obs = c.topKm > 0.0 ? c.conf : 0.0;
        float turret = obs < 0.99 ? gnoise3(q) * 0.42 * (1.0 - obs) : 0.0;
        float w58 = mix(0.36, 0.20 * unseen(58.0, c.texKm), obs), w25 = mix(0.22, 0.45 * unseen(25.0, c.texKm), obs);
        q = OCT_ROT * q * 2.33; if (w58 > 0.01) turret += gnoise3(q) * w58;
        q = OCT_ROT * q * 2.33; if (w25 > 0.01) turret += gnoise3(q) * w25;
        q = OCT_ROT * q * 2.33;
        float w11 = 0.40 * obs * unseen(11.0, c.texKm) * resolved(23.4, g_detailDist);
        if (w11 > 0.01) turret += gnoise3(q) * w11;
        turret += bump;
        c.valley = 1.0 - smoothstep(-0.28, 0.18, turret);
        // Flat stratus barely heaves; deep convection boils.
        float mTop = mix(c.lowBaseKm + 1.6, 6.0, smoothstep(0.25, 0.75, max(c.covMid, c.precip * 2.0)));
        float top0 = c.topKm > 0.0 ? mix(mTop, c.topKm, c.conf) : mTop;
        float amp = mix(u_tone > 0.5 ? 0.14 : 0.22, 0.50, smoothstep(2.0, 9.0, top0));
        // From orbit the stack is drawn ten times too tall; lumps stretched with
        // it stood taller than wide and a low Sun filled the cloud with holes
        // of shadow. They grow to full height as the stretch goes away.
        if (u_tone > 0.5) amp *= min(1.0, 3.5 / max(u_exag, 1.0));
        float lift = 1.0 + amp * turret;
        if (c.topKm > 0.0) c.topKm = max(0.3, c.topKm * lift);
        c.heave  = mix(1.0 + 1.1 * turret, 1.0, c.topKm > 0.0 ? c.conf : 0.0);
        c.surfKm = max(0.3, top0 * lift);
    }
    if (c.lclW > 0.0) {
        // AN OBSERVED TOP OUTRANKS THE LCL (weather-derived.js
        // reconcileLowBase): where the IR top leaves less than
        // OBS_TOP_FADE_KM of cloud above the LCL, the base comes down under
        // the observed top, weighted by the observation's confidence.
        // Capped at the top, an LCL deck above it deleted the cloud the
        // satellite saw.
        if (u_obs_base > 0.5) c.lowBaseKm = pdReconciledBaseKm(c.lowBaseKm, c.topKm, c.conf);
        c.lowTopKm = pdLowDeckTopKm(c.lowBaseKm);
    }
    return c;
}

// ── Density ──────────────────────────────────────────────────────────────────
// The 'cheap' flag skips the detail octaves — used by the light march and by the
// empty-space skip, where only "is there anything here" matters. This split
// is the difference between ~48 and ~300 noise evaluations per pixel.
// densityGeo is the field at an Earth-fixed unit direction and a REAL
// altitude; densityAt (the march) only converts its exaggerated world
// position to those two and calls it.
//
// g_detailDist: distance (world units) from the camera to the sample, which
// decides the edge-detail tiers a target pixel resolves (u_look = 1). The
// march sets it before a detailed sample; cheap samples (light march, ground
// shadow map) never read it.
float densityGeo(vec3 nObj, float altKm, Column col, bool cheap);
float sigmaPerKmUnit() { return 55.0 / (VOL_TOP_KM - VOL_BASE_KM); }   // extinction of unit density per kilometre
float densityAt(vec3 pWorld, Column col, bool cheap) {
    float r     = length(pWorld);
    float altKm = altitudeKm(r);
    if (altKm < VOL_BASE_KM || altKm > VOL_TOP_KM) return 0.0;
    return densityGeo(rotateY(pWorld / r, -u_earth_rot), altKm, col, cheap);
}
float densityGeo(vec3 nObj, float altKm, Column col, bool cheap) {
    if (altKm < VOL_BASE_KM || altKm > VOL_TOP_KM) return 0.0;
    // The DRAWN radius of this altitude (altitudeKm's inverse) and the detail
    // distance: u_look samples the noise at the drawn 3-D point, so the ground
    // shadow map (real km) reads the same field the sky draws.
    float r    = R_CLEAR_C + altKm * max(u_exag, 0.0001) / R_EARTH_KM_C;
    float dist = g_detailDist;

    // A column no satellite saw heaves above its own base (relief); the base is
    // a level surface and stays where it is.
    float realKm = altKm;
    float base0  = mix(LOW_BASE_KM, col.lowBaseKm, col.lclW);
    if (altKm > base0) altKm = base0 + (altKm - base0) / max(col.heave, 0.45);

    // Vertical coverage: each deck contributes over its own extent.
    float pLow  = deckProfile(altKm, LOW_BASE_KM,  LOW_TOP_KM);
    if (col.lclW > 0.0) {
        // A sharp condensation edge at the LCL, the old soft fade at the top.
        pLow = mix(pLow, pdLowDeckProfile(altKm, col.lowBaseKm, col.lowTopKm), col.lclW);
    }
    float pMid  = deckProfile(altKm, MID_BASE_KM,  MID_TOP_KM);
    float pHigh = deckProfile(altKm, HIGH_BASE_KM, HIGH_TOP_KM);
    float cov   = col.covLow * pLow + col.covMid * pMid + col.covHigh * pHigh;

    // Deep convection: where rain is falling, bridge the gap between the low
    // and mid decks so a storm renders as ONE tower rather than two
    // disconnected sheets. This is the volumetric form of CLOUD_FRAG's
    // precip→cloud coupling, and it exists for the same reason: the decks
    // are separate channels but the storm is one object.
    float wet = smoothstep(0.02, 0.30, col.precip);
    if (wet > 0.0) {
        float bridge = deckProfile(altKm, LOW_BASE_KM, MID_TOP_KM);
        if (col.lclW > 0.0) {
            // The storm tower stands on the same base as the deck it grows from.
            bridge = mix(bridge, pdLowDeckProfile(altKm, col.lowBaseKm, max(MID_TOP_KM, col.lowTopKm)), col.lclW);
        }
        cov = max(cov, bridge * wet * 0.95);
    }
    altKm = realKm;

    // Observed top: hard-cap the column at the IR cloud-top height, and let
    // it BUILD up to that height. Confidence-weighted, so a feathered disc
    // edge relaxes back to the model's nominal decks instead of snapping.
    if (col.topKm > 0.0) {
        // (MARCH_CAP: the ONE copy — the flat path's mid/high shells stand
        // at the centroid of exactly this cap + anvil, weather-derived
        // deckShellAltKm.)
        float capped = 1.0 - smoothstep(col.topKm - OBS_TOP_FADE_KM, col.topKm + ${MARCH_CAP.aboveKm.toFixed(2)}, altKm);
        cov = mix(cov, cov * capped, col.conf);
        // Tall observed tops thicken the column they belong to — this is the
        // anvil, and it is measured, not invented.
        float anvil = smoothstep(${MARCH_CAP.anvilFromKm.toFixed(1)}, ${MARCH_CAP.anvilFullKm.toFixed(1)}, col.topKm) * col.conf;
        cov += anvil * deckProfile(altKm, col.topKm - ${MARCH_CAP.anvilDepthKm.toFixed(1)}, col.topKm) * ${MARCH_CAP.anvilGain.toFixed(2)};
    }

    cov = clamp(cov, 0.0, 1.0);
    float dSeen = 0.0;
    if (u_tone > 0.5 && col.conf > 0.0) {
        // THE OBSERVED COLUMN HOLDS THE OPACITY THAT WAS MEASURED: spread
        // evenly from its base to its top, with noise only modulating it. Laid
        // over the fixed decks, a cap through a deck threw part of it away and
        // thin cloud all but vanished. A storm stands on the low base; a veil
        // is a thin sheet under its own top.
        float top  = col.topKm > 0.0 ? col.topKm : base0 + 1.6;
        float base = base0;
        if (u_obs_base > 0.5) {
            base = min(base0, top - 0.6);
            base = mix(max(base, top - 1.4), base, smoothstep(0.25, 0.60, col.seen));
        }
        float depth = max(top - base, 0.6);
        float body  = smoothstep(base, base + 0.25, altKm) * (1.0 - smoothstep(top - 0.35, top, altKm));
        float tau   = -log(max(1.0 - ctAlpha(col.seen), 0.004));
        dSeen = tau / (sigmaPerKmUnit() * (depth - 0.30)) * body;
    }
    if (dSeen <= 0.0 && (cov <= 0.001 || (u_tone > 0.5 && col.conf > 0.99))) return 0.0;
    cov = max(cov, 0.001);

    // Within-deck vertical density gradient: thin at the base, dense toward
    // the top. This is what gives cumulus a flat dark bottom and a piled
    // bright crown instead of a symmetric blob.
    float hFrac = clamp((altKm - VOL_BASE_KM) / (VOL_TOP_KM - VOL_BASE_KM), 0.0, 1.0);
    // The thin-at-the-base ramp starts at the column's OWN base (the LCL), so
    // a high desert deck gets its flat dark bottom where it actually is — and
    // under an OBSERVED top it is no deeper than half the column the top
    // leaves: at its full 1.26 km a 0.9 km deck reconciled under a low IR
    // top lost nearly all its density to the ramp (alpha 0.30, measured).
    float grad;
    if (col.lclW > 0.0) {
        float b0 = mix(VOL_BASE_KM, col.lowBaseKm, col.lclW);
        float rampKm = BASE_RAMP_KM;
        if (col.topKm > 0.0) {
            rampKm = mix(rampKm, min(rampKm, 0.5 * max(col.topKm - b0, 0.1)), col.conf);
        }
        grad = smoothstep(0.0, rampKm, altKm - b0) * (1.0 - smoothstep(0.55, 1.0, hFrac));
    } else {
        grad = smoothstep(0.0, 0.09, hFrac) * (1.0 - smoothstep(0.55, 1.0, hFrac));
    }
    // A cloud the satellite measured is solid up to the top it measured: the
    // fade above half the volume's height made every deep storm a fog bank.
    if (u_relief > 0.5 && col.topKm > 0.0) {
        grad = mix(grad, max(grad, smoothstep(0.0, BASE_RAMP_KM, altKm - mix(VOL_BASE_KM, col.lowBaseKm, col.lclW))), col.conf);
    }
    // Cirrus is a veil, not a mass — flatten its gradient so it doesn't get a
    // cumulus crown.
    grad = mix(grad, 0.55, clamp(pHigh, 0.0, 1.0) * (u_relief > 0.5 ? 1.0 - col.conf : 1.0));

    // Sampling direction in the Earth-fixed frame (nObj, from densityAt).
    // Noise rides the SPHERE, never equirectangular UV — that is what keeps
    // the poles free of the UV-stretch smear the decal shader had to fix.

    // FLOW MAP: two copies of the noise field, each displaced upstream by
    // its phase × period × wind (stronger aloft), cross-faded by u_flow.z.
    // Layer A resets at phase 0 under full B weight and vice versa, so the
    // domain distortion stays bounded and neither reset is visible. The
    // morph (z-drift) is per sim-second — see the header for the rate.
    float gainA = windGain(altKm);
    float drift = u_sim_time * MORPH_RATE * (1.0 + hFrac * 1.6);
    vec3  qA = advectDir(nObj, col.wind, u_flow.x, gainA) * 22.0 + vec3(0.0, 0.0, drift);
    vec3  qB = advectDir(nObj, col.wind, u_flow.y, gainA) * 22.0 + vec3(0.0, 0.0, drift);
    // Vertical detail is sampled in REAL km so the noise cell shape is
    // physical — without this the exaggeration stretches every cloud
    // vertically as the ramp climbs, and the whole stack smears on zoom.
    //
    // u_look = 1: the field is sampled at the DRAWN 3-D point instead (unit
    // direction × drawn radius), so it is isotropic in the geometry the eye
    // sees. In real km at 0.42 one cell was 290 km wide and 2.4 km tall — a
    // cloud was a stack of unrelated thin sheets that slid over each other
    // into shards at any angle off the vertical; with no vertical term at
    // all a cloud is an extruded prism, and close in (stack drawn ×50) its
    // sides were streaks radiating from the point under the camera. Both
    // measured on captures. The cost, stated: the field shifts with the
    // exaggeration, so clouds evolve a little while the camera zooms through
    // the ramp (0.8 of a base cell at 5 km over the whole ramp).
    float vK = u_look > 0.5 ? 0.0 : 0.42;
    if (u_look > 0.5) {
        qA = (qA - vec3(0.0, 0.0, drift)) * r + vec3(0.0, 0.0, drift);
        qB = (qB - vec3(0.0, 0.0, drift)) * r + vec3(0.0, 0.0, drift);
    }
    qA.y += altKm * vK;
    qB.y += altKm * vK;

    // DOMAIN WARP — not optional. Value noise on a cubic-interpolated lattice
    // leaves axis-aligned straight edges, and the coverage threshold below
    // turns those into hard rectangular blobs: the globe came back looking
    // tiled rather than cloudy. CLOUD_FRAG hit the same wall and fixed it the
    // same way (see its warpedFbm3 note about "horizontal strips"). One octave
    // per axis is enough to decorrelate the lattice and is a third the cost of
    // warping with full FBM.
    //
    // Evaluated ONCE, at the un-advected point, and applied to both flow
    // layers: the warp's job is to break the lattice, which a static
    // large-scale distortion does just as well, and warping per layer would
    // double the most expensive taps in the shader.
    //
    // Applied on BOTH the cheap and detailed paths on purpose: the light march
    // uses the cheap one, and if the two disagree about where a cloud IS, the
    // self-shadowing lands next to the cloud casting it.
    vec3 q0 = nObj * (u_look > 0.5 ? 22.0 * r : 22.0) + vec3(0.0, 0.0, drift);
    q0.y += altKm * vK;
    vec3 warp = vec3(
        vnoise3(q0 * 0.55 + vec3( 17.3, -3.1,  0.0)),
        vnoise3(q0 * 0.55 + vec3( -9.6, 12.4,  5.2)),
        vnoise3(q0 * 0.55 + vec3(  4.2,  7.8, -8.1))
    ) - 0.5;
    qA += warp * 1.35;
    qB += warp * 1.35;

    // u_flow.z is a UNIFORM, so this branch is coherent: a layer at (almost)
    // zero weight is simply not evaluated.
    int   oct   = cheap ? 2 : 4;
    float shape;
    if (u_look > 0.5) {
        if      (u_flow.z < 0.01) shape = gfbm3(qA, oct);
        else if (u_flow.z > 0.99) shape = gfbm3(qB, oct);
        else                      shape = mix(gfbm3(qA, oct), gfbm3(qB, oct), u_flow.z);
    } else {
        if      (u_flow.z < 0.01) shape = fbm3(qA, oct);
        else if (u_flow.z > 0.99) shape = fbm3(qB, oct);
        else                      shape = mix(fbm3(qA, oct), fbm3(qB, oct), u_flow.z);
    }

    // Coverage-thresholded remap: as cov → 1 the threshold → 0 and the
    // column fills. Standard, and the reason clear cells read as truly clear.
    float d = clamp((shape - (1.0 - cov)) / max(cov, 0.001), 0.0, 1.0);
    // OBSERVED COVER ALREADY HAS ITS SHAPE. The threshold above lets 290 km
    // noise cells decide where cloud is — right for a 5° model fraction, wrong
    // for a 20 km satellite pixel: it turned fronts and spiral bands into round
    // puffs. There, density is the optical depth that hides cov of the ground
    // (-ln(1-cov), ~5 per unit density through a deck), and noise only
    // modulates it.
    float dObs = -log(1.0 - min(cov, 0.985)) * 0.24 * clamp(1.0 + (shape - 0.5) * 3.0, 0.25, 1.9);
    d = mix(d, clamp(dObs, 0.0, 1.0), col.conf);
    d *= grad;
    if (u_tone > 0.5 && col.conf > 0.0) d = mix(d, clamp(dSeen * clamp(1.0 + (shape - 0.5) * 0.6, 0.25, 1.9), 0.0, 1.0), col.conf);
    // Hard cut on the bottom of the density range. Densities of a few
    // thousandths contribute nothing individually but accumulate over ~48
    // steps into a uniform grey veil across the whole globe — the same haze
    // the decal shader's base-coverage floor produced, arriving by a
    // different route. Clear air has to integrate to exactly zero.
    d = max(0.0, d - 0.035 * (1.0 - col.conf)) * 1.036;

    if (!cheap && d > 0.0) {
        // Edge erosion: high-frequency detail bites into the boundary only,
        // which is where real clouds are wispy. Applying it everywhere just
        // lowers the mean density and brings back the haze. The detail rides
        // layer A's advected frame so it streams with the cloud it erodes.
        float edge = 1.0 - smoothstep(0.0, 0.30, d);
        if (u_look > 0.5) {
            if (edge > 0.01) {
                // Billows at the low and mid decks, fibres in the cirrus veil
                // (a cellular pattern on cirrus reads as scales).
                float veil = clamp(pHigh, 0.0, 1.0);
                float wA = resolved(${LOOK.billowA.toFixed(1)}, dist);
                float wB = resolved(${LOOK.billowB.toFixed(1)}, dist);
                float wC = resolved(${LOOK.wispC.toFixed(1)}, dist);
                float wD = resolved(${LOOK.wispD.toFixed(1)}, dist);
                if (u_tone > 0.5) {
                    // Nothing is carved at a size the satellite picture shows.
                    wA *= mix(1.0, unseen(67.0, col.texKm), col.conf);
                    wB *= mix(1.0, unseen(26.0, col.texKm), col.conf);
                    wC *= mix(1.0, unseen(10.0, col.texKm), col.conf);
                    wD *= mix(1.0, unseen(4.0,  col.texKm), col.conf);
                }
                float e = 0.0;
                if (wA > 0.0) e += wA * 0.34 * mix(worley3(qA * ${LOOK.billowA.toFixed(1)} + vec3(11.7, 3.1, 0.0)),
                                                  vnoise3(qA * ${LOOK.billowA.toFixed(1)} * vec3(1.0, 3.0, 1.0)), veil);
                if (wB > 0.0) e += wB * 0.22 * worley3(qA * ${LOOK.billowB.toFixed(1)} + vec3(-4.2, 9.9, 2.7)) * (1.0 - 0.6 * veil);
                if (wC > 0.0) e += wC * 0.16 * vnoise3(qA * ${LOOK.wispC.toFixed(1)} + vec3(3.3, -7.1, 5.5));
                if (wD > 0.0) e += wD * 0.11 * vnoise3(qA * ${LOOK.wispD.toFixed(1)} + vec3(-8.8, 1.9, -2.4));
                // Observed thin cloud is thinned by the detail, never deleted.
                d = clamp(d - e * edge * mix(1.0, min(1.0, d * 1.6), col.conf), 0.0, 1.0);
            }
        } else {
            float det  = fbm3(qA * 4.3 + vec3(11.7, 3.1, 0.0), 2);
            d = clamp(d - det * edge * 0.42, 0.0, 1.0);
        }
    }
    return d * u_density;
}

// ── Extinction scale ─────────────────────────────────────────────────────────
// Optical depth must be a property of the CLOUD, not of how far the
// exaggeration ramp has stretched the shell it is drawn in. Scaling by the
// shell thickness keeps a given density at a fixed optical depth as the ramp
// fans the column from 0.022 R out to 0.12 R — without this, zooming in
// silently thickens every cloud into a white wall.
//
// 55 is calibrated so a fully-covered deck reaches optical depth ~18 through
// a vertical column: solidly opaque, which is what overcast is.
float sigmaScale() {
    return u_density * 55.0 / max(u_r_top - u_r_base, 1e-5);
}
// The same extinction per PHYSICAL kilometre of path: a fully covered deck
// reaches the same vertical optical depth whatever the drawn exaggeration,
// and the ground shadow (which marches in real km) uses this one.
float sigmaPerKm() {
    return u_density * sigmaPerKmUnit();
}
`;

export const VOLUME_FRAG = /* glsl */`
precision highp float;

${CLOUD_FIELD_GLSL}

varying vec3 vWorldPos;
uniform float u_es_r;               // js/earth-sky.js: the planet's radius ÷ the air's stretch, km
uniform float u_air_march;          // 1 = the sky's own air in front of the cloud, 0 = js/cloud-light.js clAir (A/B)
uniform vec4  u_edge;               // horizon strip: x 1 = draw only the strip; y‥z its closest-approach radii, w feather
${EARTH_SKY_GLSL_STRETCHED}
// ── Phase function ───────────────────────────────────────────────────────────
// Dual-lobe Henyey-Greenstein: a strong forward lobe (the silver lining when
// you look toward the sun) plus a weak back lobe (the glow when it is behind
// you). Normalised so that ISOTROPIC == 1 (the 4π cancels the 1/4π in hg),
// which is what makes the radiance below land in [0,1] without a fudge
// factor. 'ani' scales both lobes toward isotropic for the multiple-scattering
// orders.
float hg(float cosT, float g) {
    float g2 = g * g;
    float d  = 1.0 + g2 - 2.0 * g * cosT;
    return (1.0 - g2) / (12.566370614 * d * sqrt(max(d, 1e-4)));
}
float phaseTwoLobe(float cosT, float ani) {
    return mix(hg(cosT, 0.80 * ani), hg(cosT, -0.30 * ani), 0.28) * 12.566370614;
}

// Multiple-scattering approximation (the standard Wrenninge octave trick):
// approximate each successive scattering order with less extinction and a
// flatter phase, reusing the ONE light-march result. This is not a
// refinement — it is the difference between a cloud and a smudge. Single
// scattering alone is always far too dark, because almost every photon that
// reaches your eye from a real cloud has bounced many times; without these
// orders you get exactly the flat grey the decal shader was already stuck at.
//
// NORMALISED by the octaves' total weight (1 + 0.52 + 0.27). Summed raw, a
// sunlit top reached radiance ~1.8 (three orders × the back lobe, plus the
// sky ambient) and the ACES shoulder plus bloom turned every cloud on the
// sunward hemisphere into a flat white cut-out with no gradation — measured
// on the sun-facing capture. The octaves are a shape for the multiple-
// scattering FALLOFF, not extra energy; a cloud's albedo is still ≤ 1.
vec3 msScatter(float lt, float cosT, vec3 sunCol) {
    vec3 sum = vec3(0.0);
    float att = 1.0;   // energy remaining in this order
    float ext = 1.0;   // extinction exponent
    float ani = 1.0;   // phase anisotropy
    float norm = 0.0;
    for (int k = 0; k < 3; k++) {
        sum  += att * sunCol * pow(max(lt, 1e-5), ext) * phaseTwoLobe(cosT, ani);
        norm += att;
        att *= 0.52;
        ext *= 0.55;
        ani *= 0.60;
    }
    return sum / norm;
}

${CLOUD_LIGHT_GLSL}
// Planet shadow with a penumbra. A hard raySphere test gives a razor-sharp
// terminator, which is wrong twice over: the Sun is a 0.53 deg disc, not a
// point, and the atmosphere refracts and scatters light well past the
// geometric line. Both smear the shadow edge over roughly a hundred km.
//
// Cheaper than the intersection test it replaces: the shadow of an
// origin-centred sphere is a cylinder, so "am I in it" is one dot product
// (are we anti-sunward at all) plus one perpendicular distance.
${MOON_GLSL}
// THE LIGHT THE CLOUD STANDS IN: the Sun, or deep in the night the real Moon
// (js/moonlight.js). One march serves both, so a storm has a lit and a shaded side
// under the Moon too; the two never overlap (the Sun has left every drawn cloud by
// the time clDarkness passes one half).
vec3 g_light = vec3(1.0, 0.0, 0.0);
float planetShadow(vec3 p) { return clPlanetShadow(p, g_light, u_r_surface); }

// How squarely the Sun strikes the cloud's surface here: the observed top's
// slope toward the Sun, in the DRAWN geometry (written by lightTransmittance,
// whose first sample stands on the next patch of cloud). -1 = no surface known.
float g_facet = -1.0;

// Transmittance of sunlight arriving at p: planet shadow first (cheap), then
// a short march through the medium.
float lightTransmittance(vec3 p, Column col) {
    g_facet = -1.0;
    float shadow = planetShadow(p);
    if (shadow <= 0.001) return 0.0;

    // SHADOWS IN PROPORTION. The stack is drawn u_exag times too tall, so the
    // real Sun direction cast shadows u_exag times too long: from orbit every
    // step in a storm's top threw a dark patch 50 km across. The ray climbs
    // faster instead, as if the stack were only the square root as stretched.
    // The cloud above a point counts by its depth, not its slant path: light
    // scatters down through a deck, and the facet already carries the Sun's height
    // (counted twice, a storm under a low Sun went dark blue).
    vec3  toSun = g_light;
    float slant = 1.0, stretch = 1.0;
    float mu0 = dot(normalize(p), g_light);
    if (u_tone > 0.5 && mu0 > 0.0) {
        stretch = sqrt(max(u_exag, 1.0));
        toSun = normalize(g_light + normalize(p) * mu0 * (stretch - 1.0));
        slant = dot(toSun, normalize(p));
    }
    vec2 hitTop = raySphere(p, toSun, u_r_top);
    float span  = max(hitTop.y, 0.0);
    if (span <= 0.0) return shadow;

    int   n  = u_light_steps;
    float dt = span / float(n);
    float grow = 1.35;
    if (u_relief > 0.5) {
        // CLOUDS SHADE EACH OTHER. The samples toward the Sun used to reuse the
        // column they started in, so a storm tower cast nothing on the deck
        // beside it and every sunlit top came out the same white. Now each one
        // reads the column it is really in, and they are laid out from fine
        // (the turret next door) to coarse (the tower on the horizon) over the
        // whole way out of the cloud layer.
        grow = 2.1;
        dt = span * (grow - 1.0) / (pow(grow, float(n)) - 1.0);
    }
    float tau = 0.0;
    float t   = dt * 0.5;
    for (int i = 0; i < ${MAX_LIGHT_STEPS}; i++) {
        if (i >= n) break;
        vec3 sp = p + toSun * t;
        if (u_relief > 0.5) {
            float top0 = col.surfKm;
            col = columnAt(rotateY(normalize(sp), -u_earth_rot));
            if (i == 0) {
                float mu = mu0;
                float s  = sqrt(max(1.0 - mu * mu, 0.0));
                float run = length(sp - normalize(p) * dot(sp, normalize(p)));   // ground covered toward the Sun
                // Rise of the top per unit of ground toward the Sun.
                float slope = (top0 > 0.0 && col.surfKm > 0.0)
                    ? (col.surfKm - top0) * (u_exag / stretch) / (R_EARTH_KM_C * max(run, 1e-4)) : 0.0;
                slope = clamp(slope, -2.0, 2.0) * smoothstep(0.02, 0.15, s);
                g_facet = (mu - slope * s) / sqrt(1.0 + slope * slope);
            }
        }
        // Cheap density: the light march only needs bulk opacity, and the
        // detail octaves cost more here than anywhere (n× per primary step).
        tau += densityAt(sp, col, true) * dt;
        // Geometric step growth — the far end of a light ray contributes
        // little and does not deserve uniform sampling.
        t  += u_relief > 0.5 ? 0.5 * dt * (1.0 + grow) : dt;
        dt *= grow;
    }
    return exp(-tau * slant * sigmaScale()) * shadow;
}

${CLOUD_NEAR_GLSL}
void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorldPos - cameraPosition);

    // ── Establish the march interval ────────────────────────────────────────
    // THE HORIZON STRIP (VolumeCompositor 'edge'): sight lines are told apart by
    // how close they come to the planet's centre. A pixel of the strip with
    // nothing in it must still be WRITTEN (it replaces last frame's).
    if (u_edge.x > 0.5) {
        float b = length(cross(ro, rd));
        if (b < u_edge.y || b > u_edge.z) discard;
    }
#define NOTHING { if (u_edge.x > 0.5) { gl_FragColor = vec4(0.0); return; } discard; }
    vec2 hTop  = raySphere(ro, rd, u_r_top);
    if (hTop.y <= 0.0) NOTHING                 // ray never reaches the shell
    vec2 hBase = raySphere(ro, rd, u_r_base);
    vec2 hSurf = raySphere(ro, rd, u_r_surface);

    float tEnter = max(hTop.x, 0.0);            // 0 when the camera is inside
    float tExit  = hTop.y;

    // The planet is opaque: stop at the ground.
    if (hSurf.y > 0.0 && hSurf.x > 0.0) tExit = min(tExit, hSurf.x);
    // A grazing sight line that dips under the cloud base and comes out again
    // meets the clouds BEYOND the horizon on its way up. They were cut off
    // until 2026-12-28, which left a thin line of empty air along the limb.
    if (u_air_march < 0.5 && hBase.x > 0.0 && hSurf.x <= 0.0) tExit = min(tExit, hBase.x);

    if (tExit <= tEnter) NOTHING

    int   n      = u_steps;
    float span   = tExit - tEnter;
    float dt     = span / float(n);

    // Interleaved-gradient jitter on the start offset. Without it a 48-step
    // march across a 0.02 R shell bands visibly into concentric rings; with
    // it the banding becomes per-pixel noise the bloom pass swallows. The
    // golden-ratio frame offset keeps the pattern from sitting still.
    float jitter = fract(ign(gl_FragCoord.xy) + u_frame * 0.61803398875);

    vec3  scattered    = vec3(0.0);
    vec3  seenAt       = vec3(0.0);     // Σ weight · (unit direction from the centre), and
    float seenKm       = 0.0;           // Σ weight · real altitude: where the cloud this pixel shows is
    float transmittance = 1.0;
    float t = tEnter + dt * jitter;

    g_light = u_sun_dir;
    float cosT  = dot(rd, u_sun_dir);
    float moonK = 0.0;                  // > 0: this stretch of the ray is lit by the Moon
    float sigK  = sigmaScale();

    // Light transmittance is evaluated on ALTERNATE steps and reused: it is
    // the dominant cost (light steps × density evaluations per primary step)
    // and it varies slowly along the ray. A step that finds density after an
    // empty one re-evaluates regardless, so a cloud edge is never lit with a
    // stale value from clear air.
    float lt      = 1.0;
    bool  ltValid = false;
    float facet   = 1.0;
    int   fineLeft = 0;                 // quarter steps still to take over an edge
    int   edgeBudget = ${EDGE_STEPS};   // …and how many the ray may spend on edges
    bool  wasEmpty = true;
    // The light's colour and the skylight ride the same cadence (u_look = 1):
    // both vary as slowly along the ray as the transmittance does.
    vec3  sunColC  = vec3(1.0);
    vec3  ambientC = vec3(0.0);

    for (int i = 0; i < ${MAX_PRIMARY_STEPS}; i++) {
        if (t > tExit || i >= n + ${EDGE_STEPS} || transmittance < 0.012) break;

        vec3  p    = ro + rd * t;
        float r    = length(p);
        vec3  nObj = rotateY(p / r, -u_earth_rot);
        Column col = columnAt(nObj);

        g_detailDist = t;
        float d = densityAt(p, col, false);
        // THE EDGE OF A CLOUD is found to a quarter of a step: the first sample
        // inside sends the march back over the step that crossed the edge, in
        // four. Without it a cloud's surface lands wherever the jitter put it,
        // which is the stipple on every tower.
        if (d > 0.002 && u_relief > 0.5 && fineLeft == 0 && wasEmpty && edgeBudget >= 4) {
            edgeBudget -= 4;
            fineLeft = 4;
            t -= 0.75 * dt;
            wasEmpty = false;
            continue;
        }
        float ds = fineLeft > 0 ? 0.25 * dt : dt;
        if (fineLeft > 0) fineLeft--;
        wasEmpty = d <= 0.002;
        if (d > 0.002) {
            float sigma = d * sigK;
            float sunEl = dot(p / r, u_sun_dir);
            float hKm   = altitudeKm(r);
            float up    = clamp(hKm / VOL_TOP_KM, 0.0, 1.0);
            if (!ltValid || mod(float(i), 2.0) < 0.5) {
                float dark = clDarkness(sunEl);
                moonK = u_look > 0.5 && u_moon.w > 0.0 ? smoothstep(0.5, 1.0, dark) : 0.0;
                g_light = moonK > 0.0 ? u_moon.xyz : u_sun_dir;
                cosT    = dot(rd, g_light);
                lt = lightTransmittance(p, col);
                ltValid = true;
                // A cloud is a bright MATT surface: what it sends back goes with
                // how squarely it is lit. Every sunlit top used to come out at
                // one level, whatever its slope and however low the Sun.
                facet = u_relief > 0.5 && g_facet > -0.99 ? 1.42 * clamp((g_facet + 0.12) / 1.12, 0.03, 1.0) : 1.0;
                // Skylight: from the whole sky on a turret, from a slot of it in a
                // gap, and fading with the Sun that makes it (left at its daytime
                // level it turned a sunset cloud blue).
                float skyK = u_relief > 0.5 ? 0.60 * (1.0 - 0.45 * col.valley) * mix(0.40, 1.0, smoothstep(-0.02, 0.40, sunEl)) : 1.0;
                if (u_look > 0.5) {
                    // The tangent height of the sun ray in the DRAWN geometry
                    // (the planet shadow's own), in real kilometres.
                    float along = dot(p, u_sun_dir);
                    float tanKm = altitudeKm(length(p - u_sun_dir * along));
                    sunColC  = clSunColour(hKm, sunEl, tanKm);
                    ambientC = clSkyAmbient(sunEl, up) * skyK;
                    if (moonK > 0.0) {
                        sunColC = moonOn(1.0, moonK);
                        // …and a little of it from the moonlit cloud and air around.
                        ambientC += sunColC * (0.16 * up * max(dot(p / r, u_moon.xyz), 0.0));
                    }
                    if (u_city_lights > 0.5 && dark > 0.0) {
                        // The lamps under the column, spread by a mip bias:
                        // cloud diffuses a city into a glow.
                        float lampT = texture2D(u_night, normalToUV(nObj), ${CLOUD_LIGHT.cityMipBias.toFixed(1)}).r;
                        float lamp = u_lamps_bm > 0.5 ? min(lampT * lampT * ${CLOUD_LIGHT.cityBM.toFixed(1)}, 1.0) : clLampFraction(lampT);
                        ambientC += clCityGlow(lamp, dark, up);
                    }
                }
            }

            // Sun colour reddens through the long slant path near the
            // terminator — the same reason a real sunset is orange. Driven by
            // the local solar elevation, so it tracks the shadow line exactly.
            vec3  sunCol = u_look > 0.5 ? sunColC
                         : mix(vec3(1.00, 0.52, 0.24), vec3(1.00, 0.97, 0.93),
                               smoothstep(-0.02, 0.28, sunEl));

            // Powder / dark-edge term: an approximation of the multiple
            // scattering that makes cloud EDGES darker than their interiors
            // when lit from BEHIND THE VIEWER (back-scatter: cosT → −1, the
            // sun-facing hemisphere seen from orbit). Without it thin edges
            // read as uniformly bright and the whole field flattens. The
            // blend weight used to be clamp(cosT·0.5 + 0.5) — full weight
            // when looking TOWARD the sun and zero in back-scatter, i.e.
            // exactly reversed; the sunward capture showed flat white
            // silhouettes with no edge falloff at all.
            float powder = 1.0 - exp(-d * 14.0);
            powder = mix(1.0, powder, clamp(-cosT * 0.5 + 0.5, 0.0, 1.0));

            // Sky ambient: bright from above, dim and blue from below, so
            // undersides fill with sky rather than going black.
            vec3 ambient = mix(vec3(0.13, 0.17, 0.26), vec3(0.42, 0.50, 0.64), up);
            // Ambient must also die on the night side or the dark hemisphere
            // glows with daylight sky — but NOT to zero. A night cloud is a
            // dim blue silhouette (moonlight, airglow, and city light from
            // underneath), not a hole in the planet: at floor 0 the whole
            // dark hemisphere rendered as a black cut-out wherever it was
            // overcast, which reads as a rendering failure rather than as
            // night. The floor is deliberately low enough that the terminator
            // still reads as a terminator.
            ambient *= clamp(sunEl * 1.6 + 0.36, 0.11, 1.0);
            if (u_look > 0.5) ambient = ambientC;

            vec3 beam = msScatter(lt, cosT, sunCol) * powder;
            // A thick deck is MATT: light has bounced out of it in every
            // direction, however the Sun stands to the viewer. The forward-
            // throwing phase functions above belong to thin cloud and edges.
            if (u_tone > 0.5) beam = max(beam, sunCol * (0.80 * sqrt(lt) * smoothstep(0.10, 0.55, col.conf > 0.0 ? col.seen : 0.0)));
            vec3 S = (beam * facet + ambient) * col.tone;
            if (u_look > 0.5 && u_air_march < 0.5) {
                // The air between the camera and this sample (excess over a
                // vertical column: a cloud seen straight down is unchanged).
                float muV = dot(p / r, -rd);
                S = S * clAirTrans(hKm, muV) + clAirAdd(hKm, muV, sunEl, cosT, sunCol);
            }

            // Energy-conserving integration of a constant-density step:
            // ∫ S·T dt over the step, in closed form. Summing S·T·dt instead
            // makes the result step-count dependent, so a governor tier flip
            // would visibly change cloud brightness.
            float Tstep = exp(-sigma * ds);
            float seenW = transmittance * (1.0 - Tstep);
            scattered += seenW * S;
            seenAt    += seenW * (p / r);
            seenKm    += seenW * hKm;
            transmittance *= Tstep;
        } else {
            ltValid = false;
        }
        t += ds;
    }

    float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
    if (alpha < 0.002) NOTHING
    // THE AIR IN FRONT OF THE CLOUD is the sky's own (js/earth-sky.js): the
    // same march, stopped at the cloud, so a cloud far down the limb fades into
    // the blue it stands in. Per pixel, at the altitude the cloud REALLY has.
    // Straight down it is nothing (only the excess over a vertical column).
    if (u_air_march > 0.5 && u_look > 0.5) {
        vec3 airT;
        vec3 airS = esHazeFrom(ro * u_es_r, normalize(seenAt) * (u_es_r + seenKm / alpha), u_sun_dir, ${CLOUD_AIR_STEPS}, airT);
        // The air over cloud is lit from below as well: what the cloud tops send
        // up is scattered toward the camera in proportion to what the air takes
        // away. Without it far cloud turned pink and shaded cloud near-black.
        float sunUp = max(dot(normalize(seenAt), u_sun_dir), 0.0);
        airS += (1.0 - airT) * clSunColour(seenKm / alpha, sunUp, 0.0) * (${CLOUD_BOUNCE.toFixed(2)} * sunUp);
        scattered = scattered * airT + airS * alpha;
    }
    // Close to the camera the picture has no more detail and the ground behind it does.
    if (u_cloud_near > 0.0 && hSurf.x > 0.0) {
        float km = length(normalize(seenAt) * (u_r_surface + seenKm / alpha * u_exag / ${R_EARTH_KM.toFixed(1)}) - ro) * ${R_EARTH_KM.toFixed(1)};
        float k = cloudNearShare(km, dot(-rd, normalize(ro)));
        scattered *= k; alpha *= k;
    }
    // 'scattered' is already transmittance-weighted along the ray, i.e. it is
    // PREMULTIPLIED radiance. The material blends with (ONE,
    // ONE_MINUS_SRC_ALPHA) for exactly this reason — standard
    // (SRC_ALPHA, ONE_MINUS_SRC_ALPHA) would multiply by alpha a second time
    // and halve every cloud's brightness.
    gl_FragColor = vec4(scattered, alpha);
}`;

/** A 1×1 "calm" wind texture (U = V = 0) so the shader never advects by the
 *  −u_wind_max a black default would decode to. */
export function createNeutralWindTexture() {
    const tex = new THREE.DataTexture(new Uint8Array([128, 128, 0, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
}

/**
 * Uniform block. Shares the SAME uniform entry objects as the decal shader
 * for every input both consume (`Object.assign` in earth.html copies the
 * references), so one `cloudU.u_x.value = …` write still reaches both paths
 * and the fallback can never render stale data.
 */
export function createVolumeUniforms(sunDir = new THREE.Vector3(1, 0, 0)) {
    const ladder = marchLadder(1);
    const neutralWind = createNeutralWindTexture();
    return {
        u_cloud_layers: { value: null },
        u_satellite:    { value: null },
        u_sat_prev:     { value: null },
        // Tier-B regional window (SAT_DETAIL_GLSL); earth.html shares cloudU's entries.
        u_sat_detail:        { value: null },
        u_sat_detail_bounds: { value: new THREE.Vector4(0, 0, 1, 1) },
        u_sat_detail_on:     { value: 0 },
        u_weather:      { value: null },
        u_wind:         { value: neutralWind },
        u_sun_dir:      { value: sunDir },
        u_earth_rot:    { value: 0 },
        u_sim_time:     { value: 0 },
        u_flow:         { value: new THREE.Vector3(0, FLOW.periodSec * 0.5, 1) },
        u_flow_gain:    { value: 1 },
        u_wind_max:     { value: 60 },
        u_sat_lead:     { value: 0 },
        u_sat_prev_lead: { value: 0 },
        u_sat_blend:    { value: 0 },
        u_sat_weight:   { value: 1 },
        u_frame:        { value: 0 },
        u_exag:         { value: 10 },
        u_r_base:       { value: 1.0031 },
        u_r_top:        { value: 1.025 },
        u_r_surface:    { value: 1.0 },
        u_satellite_on: { value: 0 },
        u_cloud_data_strength: { value: 0.5 },
        u_lcl_base:     { value: 1 },
        u_obs_base:     { value: 1 },
        // Optical-depth scale. Tuned so a fully-covered low deck reads as
        // solid overcast without the limb going to a white wall; exposed as a
        // knob because it is the one number that trades "dramatic" against
        // "washed out" and it will want retuning against real mosaics.
        u_density:      { value: 1.0 },
        u_steps:        { value: ladder.primary },
        u_light_steps:  { value: ladder.light },
        // The 2026-12 look (see LOOK). earth.html shares the surface's
        // u_night / u_city_lights entries.
        u_look:         { value: 1 },
        u_night:        { value: null },
        u_city_lights:  { value: 0 },
        u_lamps_bm:     { value: 0 },
        u_cloud_near:   { value: 0 },   // js/cloud-near.js
        u_moon:         { value: new THREE.Vector4(1, 0, 0, 0) },   // js/moonlight.js
        u_px_angle:     { value: 0.003 },
        u_es_r:         { value: EARTH_SKY.R },
        u_air_march:    { value: 1 },
        u_edge:         { value: new THREE.Vector4(0, 0, 0, 0) },
        u_relief:       { value: 1 },
        u_tone:         { value: 1 },
        u_sat_texel_km: { value: 20 },
        u_sat_detail_km: { value: 3 },
        u_sat_motion:   { value: null },
        u_sat_motion_on: { value: 0 },
        u_sat_lod:      { value: 0 },
    };
}

/**
 * Per-frame timing write: sim seconds → u_sim_time + the flow-map phases.
 * One place, so the shader's u_flow can never disagree with the kernel.
 * @param {object} uniforms   from createVolumeUniforms (or any sharing u_flow)
 * @param {number} simSec     simulation seconds relative to the page epoch
 */
export function writeFlowUniforms(uniforms, simSec) {
    const ph = flowPhase(simSec, FLOW.periodSec);
    uniforms.u_sim_time.value = simSec;
    uniforms.u_flow.value.set(ph.p0 * FLOW.periodSec, ph.p1 * FLOW.periodSec, ph.w);
}

/**
 * Build the carrier mesh. Radius-1 sphere: the caller scales it to track the
 * volume top as the exaggeration ramp moves (one `setScalar` per frame),
 * which is why nothing here bakes a radius into the geometry.
 */
export function createVolumeMesh(uniforms) {
    // Detail 16 (three's detail is LINEAR: 20·(d+1)² = 5 780 faces). The hull
    // only decides which pixels run the march, and an inscribed polyhedron's
    // silhouette is SMALLER than the sphere the march integrates: at the old
    // detail 4 (500 faces) the edge sag was 0.6 % of the radius, so rays
    // grazing the cloud tops at the limb found no fragment and the stack's
    // horizon was a polygon. At 16 the sag is 0.05 % (≈3 km).
    const geo = new THREE.IcosahedronGeometry(1, 16);
    const mat = new THREE.ShaderMaterial({
        vertexShader: VOLUME_VERT,
        fragmentShader: VOLUME_FRAG,
        uniforms,
        // Seam-safe mosaic taps (normalToUVMip, js/geo/coords.glsl.js):
        // fwidth is core in WebGL2 and the derivatives extension in WebGL1.
        defines: { GEO_SEAMLESS: 1 },
        extensions: { derivatives: true },
        transparent: true,
        depthWrite: false,
        depthTest: false,       // the march owns its own occlusion — see header
        side: THREE.BackSide,   // works from outside AND inside the volume
        // PREMULTIPLIED alpha: the march returns radiance already weighted by
        // transmittance. Do not "simplify" this back to NormalBlending — that
        // applies alpha twice and the clouds come out half-lit and grey.
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;   // the camera can sit inside it
    return mesh;
}

// ── Half-resolution compositor ───────────────────────────────────────────────

const COMPOSITE_VERT = /* glsl */`
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_edge_tex;   // the horizon strip at full resolution
uniform vec4 u_edge;            // x on, y..z closest-approach radii, w feather
uniform vec3 u_cam;
uniform mat4 u_inv_proj;
uniform mat4 u_cam_world;
varying vec2 vUv;
void main() {
    // Premultiplied radiance straight through — the blend state on the
    // material composites it exactly as the carrier mesh's did.
    vec4 col = texture2D(u_tex, vUv);
    if (u_edge.x > 0.5) {
        vec4 v = u_inv_proj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
        vec3 d = normalize(mat3(u_cam_world) * v.xyz);
        float b = length(cross(u_cam, d));
        float w = smoothstep(u_edge.y, u_edge.y + u_edge.w, b) * (1.0 - smoothstep(u_edge.z - u_edge.w, u_edge.z, b));
        if (w > 0.0) col = mix(col, texture2D(u_edge_tex, vUv), w);
    }
    gl_FragColor = col;
}`;

/**
 * THE HORIZON STRIP, PURE: the closest-approach radii (world units) of the
 * sight lines that are marched at full resolution. At half resolution the
 * planet's edge and the cloud's edge fall on different pixels, which drew a
 * dotted line and saw-tooth cloud tops along it (measured 2026-12-28).
 * camR: camera distance; rSurf / rTop: the planet and the top of the cloud;
 * px: radians per HALF-resolution pixel. The strip runs from EDGE.below px
 * under the horizon to the top of the cloud, never more than EDGE.above px.
 * Null when the camera is inside the cloud layer's reach of the ground (no
 * horizon to speak of).
 */
export const EDGE = Object.freeze({ below: 3, above: 32, feather: 1.5 });
export function horizonStrip(camR, rSurf, rTop, px) {
    if (!(camR > rSurf * 1.0005) || !(px > 0)) return null;
    const perPx = Math.sqrt(camR * camR - rSurf * rSurf) * px;      // closest approach gained per pixel at the horizon
    const f = EDGE.feather * perPx;
    return { lo: rSurf - EDGE.below * perPx, hi: Math.min(rTop + f, rSurf + EDGE.above * perPx), feather: f };
}

/**
 * How much of the new frame the accumulation takes, from how far the picture
 * moved since the last one. PURE. `motion` = Σ|Δ camera matrix| + the page's
 * own term (Sun, planet spin, exaggeration, a clock jump).
 *   still        → ACCUM.still: the jitter averages out over ~1/still frames
 *   drifting     → ACCUM.drift: an auto-rotating camera smears by ~2 px
 *   really moved → 1: nothing of the old view is kept
 * This is the rule for everything reprojection cannot follow: the horizon strip
 * (its history is not carried) and, through `accumFloor`, what is not the camera
 * (the Sun, the clock, the exaggeration).
 */
export const ACCUM = Object.freeze({ still: 0.12, drift: 0.4, driftAt: 0.03, movedAt: 0.3,
    settled: 0.06,          // least share of a new frame once a still view has settled
    moving: 0.15, movingFar: 0.5,   // share of a new frame where the picture slides: close up the dots are the
    soft: 0.5,                      // fault; from orbit there are hardly any and a long mean only blurs the detail
    nearR: 0.25, farR: 1.0,         // camera height (planet radii) between the two
    clip: 1.25,             // history held to the new frame's 3 × 3 mean ± this many deviations
    carryAt: 0.3 });        // the carrying sphere's height, share of the way up the cloud layer
/** Share of the new frame in a carried mean, for the n-th frame of a view (n from 0): 1/(n+1), never below what `other` motion asks. */
export const accumFloor = (n, other) => Math.max(1 / (n + 1), ACCUM.settled + ((accumAlpha(other) - ACCUM.still) / (1 - ACCUM.still)) * (1 - ACCUM.settled));
export function accumAlpha(motion) {
    if (!(motion >= 0)) return 1;
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    return ACCUM.still + (ACCUM.drift - ACCUM.still) * ss(0, ACCUM.driftAt, motion)
         + (1 - ACCUM.drift) * ss(ACCUM.driftAt, ACCUM.movedAt, motion);
}

// FRAME ACCUMULATION WITH REPROJECTION (2026-12-29, plan Step 5.1). Every frame
// of the march is a scatter of dots (its jitter); the picture is their running
// mean. The mean used to be dropped the moment the camera moved, so a pan or a
// zoom was drawn as the dots themselves. Now each pixel finds where its piece of
// cloud stood in the LAST frame, on a sphere at the clouds' typical height,
// turned with the planet, and carries that value along:
//   history = last mean at that place, held to what the new frame shows nearby
//             (mean +- u_clip sigma of its 3 x 3) so a wrong guess cannot ghost;
//   nothing to carry (first frame, a place just come into view) = the new frame
//   smoothed over its 3 x 3, never the raw dots.
// NO BACKTICKS in here.
const ACCUM_FRAG = /* glsl */`
precision highp float;
uniform sampler2D u_cur;
uniform sampler2D u_hist;
uniform vec2  u_size;           // target pixels
uniform float u_alpha;          // share of the new frame while the view holds still
uniform float u_alpha_moving;   // ... and where the picture slides
uniform float u_soft;           // how much of the new frame is its 3 x 3 mean where the picture slides
uniform float u_valid;          // 0 = there is no history
uniform float u_moved;          // 0 = same camera, same planet: every pixel reads its own place
uniform float u_carry;          // 0 = no reprojection (the A/B)
uniform vec3  u_cam;
uniform mat4  u_inv_proj;
uniform mat4  u_cam_world;
uniform mat4  u_prev_vp;        // last frame's projection x view
uniform float u_turn;           // how far the planet turned since, radians about +y
uniform float u_r;              // sphere the clouds are carried on
varying vec2 vUv;
// Catmull-Rom through five bilinear taps: read bilinearly frame after frame, a
// carried picture blurs a little more each time.
vec4 histAt(vec2 uv) {
    vec2 p = uv * u_size, c = floor(p - 0.5) + 0.5, f = p - c;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
    vec2 a = (c - 1.0) / u_size, b = (c + w2 / w12) / u_size, d = (c + 2.0) / u_size;
    float k0 = w12.x * w0.y, k1 = w0.x * w12.y, k2 = w12.x * w12.y, k3 = w3.x * w12.y, k4 = w12.x * w3.y;
    return (texture2D(u_hist, vec2(b.x, a.y)) * k0 + texture2D(u_hist, vec2(a.x, b.y)) * k1 + texture2D(u_hist, b) * k2
          + texture2D(u_hist, vec2(d.x, b.y)) * k3 + texture2D(u_hist, vec2(b.x, d.y)) * k4) / (k0 + k1 + k2 + k3 + k4);
}
void main() {
    vec4 cur = texture2D(u_cur, vUv);
    if (u_carry < 0.5) { gl_FragColor = u_valid > 0.5 ? mix(texture2D(u_hist, vUv), cur, u_alpha) : cur; return; }
    vec4 m1 = vec4(0.0), m2 = vec4(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec4 c = texture2D(u_cur, vUv + vec2(float(x), float(y)) / u_size);
        m1 += c; m2 += c * c;
    }
    m1 /= 9.0; m2 /= 9.0;
    vec2 was = vec2(-1.0);
    if (u_valid > 0.5 && u_moved < 0.5) was = vUv;
    else if (u_valid > 0.5) {
        vec4  v = u_inv_proj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
        vec3  d = normalize(mat3(u_cam_world) * v.xyz);
        float b = dot(u_cam, d);
        float h = b * b - dot(u_cam, u_cam) + u_r * u_r;
        // Nearest point of the sphere on this sight line; past its edge, the closest approach.
        float t = h > 0.0 ? (-b - sqrt(h) > 0.0 ? -b - sqrt(h) : -b + sqrt(h)) : max(-b, 0.0);
        vec3  p = u_cam + d * t;
        float c = cos(u_turn), s = sin(u_turn);
        p = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        vec4  q = u_prev_vp * vec4(p, 1.0);
        if (q.w > 0.0) was = q.xy / q.w * 0.5 + 0.5;
    }
    vec2 e = min(was, 1.0 - was);
    if (min(e.x, e.y) < 0.0) { gl_FragColor = m1; return; }
    float slide = length((was - vUv) * u_size);
    // A view that holds still reads its own texel exactly: no resampling, no blur.
    float k = smoothstep(0.02, 0.5, slide);
    vec4 hist = k > 0.0 ? histAt(was) : texture2D(u_hist, vUv);
    if (k > 0.0) {
        vec4 dev = ${ACCUM.clip.toFixed(2)} * sqrt(max(m2 - m1 * m1, 0.0)) + 0.002;
        hist = mix(hist, clamp(hist, m1 - dev, m1 + dev), k);
    }
    gl_FragColor = max(mix(hist, mix(cur, m1, k * u_soft), max(u_alpha, u_alpha_moving * k)), 0.0);
}`;

/**
 * Renders the volumetric carrier mesh into an offscreen target at a fraction
 * of the drawing-buffer resolution and composites it into the main scene
 * through a screen quad with the SAME premultiplied blend. See the header's
 * COST section. The mesh lives in the compositor's private scene; the quad
 * goes in the page scene where the mesh used to be.
 *
 *   const vc = new VolumeCompositor(renderer, cloudVolumeMesh, { scale: 0.5 });
 *   scene.add(vc.quad);
 *   … per frame, before the main render: if (mesh.visible) vc.render(renderer, camera);
 *
 * The target is HalfFloat where the context can render to it (WebGL2 with
 * EXT_color_buffer_(half_)float) so the march's HDR radiance survives into
 * the ACES/bloom chain unclamped; otherwise 8-bit, which merely caps the
 * brightest sunlit tops at 1.0 before the tonemap.
 */
/** Segments round the horizon ring. */
const RING_N = 160;
/**
 * The strip's own geometry, PURE: 2 × (RING_N + 1) points round the direction
 * to the planet's centre, just outside the strip's edges, `dist` from the
 * camera. The strip is DRAWN as this ring, never as the whole cloud hull with
 * the rest discarded: a discarded pixel still cost its march (measured on a
 * software renderer 2026-12-29: ×3 on the whole frame, against ×1.2 this way).
 */
export function ringPoints(out, cam, strip, pxAngle, dist) {
    const d = Math.hypot(...cam), z = cam.map((v) => -v / d), a = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let x = cross(a, z); const l = Math.hypot(...x); x = x.map((v) => v / l);
    const y = cross(z, x), lo = Math.asin(Math.min(1, strip.lo / d));
    // A camera under the cloud tops sees the strip run on past the horizontal.
    const hi = strip.hi < d ? Math.asin(strip.hi / d) : Math.PI - lo, sag = 1 / Math.cos(Math.PI / RING_N);
    const edge = [Math.max(0, lo - pxAngle), hi < Math.PI / 2 ? Math.min(Math.PI / 2, Math.atan(Math.tan(hi) * sag) + pxAngle) : hi + pxAngle];
    for (let i = 0, o = 0; i <= RING_N; i++) {
        const t = (2 * Math.PI * i) / RING_N, c = Math.cos(t), q = Math.sin(t);
        for (const e of edge) for (let k = 0, S = Math.sin(e) * dist, C = Math.cos(e) * dist; k < 3; k++) out[o++] = cam[k] + S * (c * x[k] + q * y[k]) + C * z[k];
    }
    return out;
}

export class VolumeCompositor {
    constructor(renderer, mesh, { scale = 0.5, accumulate = false, edge = false } = {}) {
        this.scene = new THREE.Scene();
        this.scene.add(mesh);
        this.mesh  = mesh;
        this.scale = 1;
        this.setScale(scale);

        const gl2 = renderer.capabilities.isWebGL2;
        const canHalf = gl2 && (renderer.extensions.has('EXT_color_buffer_float')
                              || renderer.extensions.has('EXT_color_buffer_half_float'));
        this.hdr = canHalf;
        this.rt = new THREE.WebGLRenderTarget(2, 2, {
            type:            canHalf ? THREE.HalfFloatType : THREE.UnsignedByteType,
            format:          THREE.RGBAFormat,
            minFilter:       THREE.LinearFilter,
            magFilter:       THREE.LinearFilter,
            depthBuffer:     false,
            stencilBuffer:   false,
            generateMipmaps: false,
        });

        const mat = new THREE.ShaderMaterial({
            vertexShader:   COMPOSITE_VERT,
            fragmentShader: COMPOSITE_FRAG,
            uniforms:       {
                u_tex: { value: this.rt.texture }, u_edge_tex: { value: null },
                u_edge: { value: new THREE.Vector4(0, 0, 0, 0) }, u_cam: { value: new THREE.Vector3() },
                u_inv_proj: { value: new THREE.Matrix4() }, u_cam_world: { value: new THREE.Matrix4() },
            },
            transparent:    true,
            depthWrite:     false,
            depthTest:      false,
            blending:       THREE.CustomBlending,
            blendSrc:       THREE.OneFactor,
            blendDst:       THREE.OneMinusSrcAlphaFactor,
            blendSrcAlpha:  THREE.OneFactor,
            blendDstAlpha:  THREE.OneMinusSrcAlphaFactor,
        });
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
        this.quad.frustumCulled = false;
        this.quad.visible = false;

        this._size  = new THREE.Vector2();
        this._clear = new THREE.Color();

        // FRAME ACCUMULATION (opt-in; the cloud march asks for it, the rain
        // shafts do not). 'rt' stays the RAW march — probes and gates read it
        // — and the quad shows the accumulated history. Needs a half-float
        // target: an 8-bit running mean bands and never converges.
        this.accumulate = !!accumulate && canHalf;
        this.extraMotion = 0;      // the page's own motion term for the next render
        this.lastAlpha = 1;
        if (this.accumulate) {
            const mk = () => new THREE.WebGLRenderTarget(2, 2, {
                type: THREE.HalfFloatType, format: THREE.RGBAFormat,
                minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
                depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
            });
            this._acc = [mk(), mk()];
            this._accIdx = 0;
            this._accValid = false;
            this._accMat = new THREE.ShaderMaterial({
                vertexShader: COMPOSITE_VERT, fragmentShader: ACCUM_FRAG,
                uniforms: {
                    u_cur: { value: this.rt.texture }, u_hist: { value: null }, u_size: { value: new THREE.Vector2(2, 2) },
                    u_alpha: { value: 1 }, u_alpha_moving: { value: ACCUM.moving }, u_soft: { value: 0 }, u_valid: { value: 0 }, u_carry: { value: 1 }, u_moved: { value: 1 },
                    u_cam: { value: new THREE.Vector3() }, u_inv_proj: { value: new THREE.Matrix4() }, u_cam_world: { value: new THREE.Matrix4() },
                    u_prev_vp: { value: new THREE.Matrix4() }, u_turn: { value: 0 }, u_r: { value: 1 },
                },
                depthWrite: false, depthTest: false, blending: THREE.NoBlending,
            });
            const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._accMat);
            q.frustumCulled = false;
            this._accScene = new THREE.Scene();
            this._accScene.add(q);
            this._lastCam = new Float64Array(32);
            this._vp = new THREE.Matrix4();
            this._accN = 0;            // frames in the current mean
            this._lastRot = 0;
        }

        // THE HORIZON STRIP at full resolution (opt-in, needs the running
        // mean): the same march, drawn only where horizonStrip says, straight
        // into ONE full-size target whose blending IS the running mean. Pixels
        // outside the strip leave before any cloud is looked up.
        this.edge = !!edge && this.accumulate;
        this.edgeOn = this.edge;
        if (this.edge) {
            this.edgeRt = new THREE.WebGLRenderTarget(2, 2, {
                type: THREE.HalfFloatType, format: THREE.RGBAFormat,
                minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
                depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
            });
            const m = mesh.material;
            this._edgeMat = new THREE.ShaderMaterial({
                vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, uniforms: m.uniforms,
                defines: m.defines, extensions: m.extensions,
                transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
                blending: THREE.CustomBlending,
                blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor,
                blendSrcAlpha: THREE.ConstantAlphaFactor, blendDstAlpha: THREE.OneMinusConstantAlphaFactor,
            });
            this._edgeMat.blendAlpha = 1;
            const g = new THREE.BufferGeometry(), idx = [];
            for (let i = 0; i < RING_N; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
            g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * (RING_N + 1)), 3));
            g.setIndex(idx);
            this._ring = new THREE.Mesh(g, this._edgeMat);
            this._ring.frustumCulled = false;
            this._edgeScene = new THREE.Scene();
            this._edgeScene.add(this._ring);
            this._edgeValid = false;
            mat.uniforms.u_edge_tex.value = this.edgeRt.texture;
        }
    }

    /** The horizon strip on or off (off = the half-resolution edge: the A/B). */
    setEdge(on) {
        if (!this.edge) return false;
        this.edgeOn = !!on; this._edgeValid = false;
        return this.edgeOn;
    }

    /** Drop the accumulated history (the next frame is shown as it is). */
    resetAccumulation() { this._accValid = false; this._edgeValid = false; }
    setAccumulate(on) {
        if (!this._acc) return false;
        this.accumulate = !!on;
        this._accValid = false;
        if (!on) this.quad.material.uniforms.u_tex.value = this.rt.texture;
        return this.accumulate;
    }

    /** Carry the mean along with the camera (off = drop it on motion, the look until 2026-12-29: the A/B). */
    setCarry(on) {
        if (!this._acc) return false;
        this._accMat.uniforms.u_carry.value = on ? 1 : 0;
        this._accValid = false;
        return !!on;
    }

    /** Resolution fraction of the drawing buffer, clamped to [0.25, 1]. */
    setScale(s) {
        const v = Number(s);
        this.scale = Number.isFinite(v) ? Math.max(0.25, Math.min(1, v)) : 0.5;
        return this.scale;
    }

    /** Current target size in device pixels (for probes / tests). */
    get targetSize() { return { width: this.rt.width, height: this.rt.height }; }

    render(renderer, camera) {
        renderer.getDrawingBufferSize(this._size);
        const w = Math.max(1, Math.round(this._size.x * this.scale));
        const h = Math.max(1, Math.round(this._size.y * this.scale));
        let resized = false;
        if (this.rt.width !== w || this.rt.height !== h) { this.rt.setSize(w, h); resized = true; }
        // Radians per target pixel, for the march's resolve-limited detail.
        const uPx = this.mesh.material?.uniforms?.u_px_angle;
        if (uPx && camera.isPerspectiveCamera) {
            uPx.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (h * (camera.zoom || 1));
            // The satellite texel that pixel covers on the cloud deck below.
            const lod = this.mesh.material.uniforms.u_sat_lod;
            const texW = this.mesh.material.uniforms.u_satellite?.value?.image?.width;
            if (lod) lod.value = texW > 1 ? Math.max(0, Math.log2(uPx.value * Math.max(0.01, camera.position.length() - 1) * texW / (2 * Math.PI))) : 0;
        }

        const prevTarget = renderer.getRenderTarget();
        const prevAuto   = renderer.autoClear;
        renderer.getClearColor(this._clear);
        const prevAlpha  = renderer.getClearAlpha();

        renderer.setRenderTarget(this.rt);
        renderer.setClearColor(0x000000, 0);
        renderer.autoClear = false;
        renderer.clear(true, false, false);
        renderer.render(this.scene, camera);

        if (this.accumulate) {
            const [a, b] = this._acc;
            if (resized || a.width !== w || a.height !== h) { a.setSize(w, h); b.setSize(w, h); this._accValid = false; }
            const e = camera.matrixWorld.elements, pj = camera.projectionMatrix.elements;
            const U = this.mesh.material.uniforms, A = this._accMat.uniforms;
            const rot = U.u_earth_rot?.value ?? 0, turn = rot - this._lastRot;
            this._lastRot = rot;
            let motion = Math.abs(turn) * 10;
            for (let i = 0; i < 16; i++) {
                motion += Math.abs(e[i] - this._lastCam[i]) + Math.abs(pj[i] - this._lastCam[16 + i]);
                this._lastCam[i] = e[i]; this._lastCam[16 + i] = pj[i];
            }
            A.u_moved.value = motion > 0 ? 1 : 0;
            motion += this.extraMotion;
            const carry = A.u_carry.value > 0.5;
            if (!this._accValid) this._accN = 0;
            // New data (a satellite frame, the regional window, a weather hour) is a
            // new picture of the same view: the mean starts over, fading from the old.
            let data = 0;
            for (const k in U) { const t = U[k].value; if (t?.isTexture) data = (data * 31 + t.id * 7 + t.version) % 1e9; }
            data += (U.u_sat_detail_on?.value ?? 0) + (U.u_sat_blend?.value ?? 0) + (U.u_sat_weight?.value ?? 0);
            if (data !== this._data) { this._data = data; this._accN = Math.min(this._accN, 1); }
            this._edgeAlpha = this._accValid ? accumAlpha(motion) : 1;
            const alpha = !carry ? this._edgeAlpha : accumFloor(this._accN++, this.extraMotion);
            this.lastAlpha = alpha;
            const src = this._acc[this._accIdx], dst = this._acc[1 - this._accIdx];
            A.u_hist.value  = src.texture;
            A.u_alpha.value = alpha;
            A.u_valid.value = this._accValid ? 1 : 0;
            A.u_size.value.set(w, h);
            const near = 1 - Math.min(1, Math.max(0, (camera.position.length() - 1 - ACCUM.nearR) / (ACCUM.farR - ACCUM.nearR)));
            A.u_alpha_moving.value = ACCUM.movingFar + (ACCUM.moving - ACCUM.movingFar) * near;
            A.u_soft.value = ACCUM.soft * near;
            A.u_cam.value.copy(camera.position);
            A.u_inv_proj.value.copy(camera.projectionMatrixInverse);
            A.u_cam_world.value.copy(camera.matrixWorld);
            A.u_turn.value = turn;
            A.u_r.value = U.u_r_surface ? U.u_r_surface.value + ACCUM.carryAt * (U.u_r_top.value - U.u_r_surface.value) : 1;
            A.u_prev_vp.value.copy(this._vp);
            this._vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
            renderer.setRenderTarget(dst);
            renderer.render(this._accScene, camera);
            this._accIdx = 1 - this._accIdx;
            this._accValid = true;
            this.quad.material.uniforms.u_tex.value = dst.texture;
        }
        if (this.edge) this._renderEdge(renderer, camera);

        renderer.setRenderTarget(prevTarget);
        renderer.setClearColor(this._clear, prevAlpha);
        renderer.autoClear = prevAuto;
    }

    /** The horizon strip, straight into its own running mean. */
    _renderEdge(renderer, camera) {
        const Q = this.quad.material.uniforms, U = this.mesh.material.uniforms;
        const strip = this.edgeOn && this.accumulate && this.scale < 1 && camera.isPerspectiveCamera
            ? horizonStrip(camera.position.length(), U.u_r_surface.value, U.u_r_top.value, U.u_px_angle.value) : null;
        if (!strip) { Q.u_edge.value.x = 0; this._edgeValid = false; return; }
        const { x: w, y: h } = this._size;
        if (this.edgeRt.width !== w || this.edgeRt.height !== h) { this.edgeRt.setSize(w, h); this._edgeValid = false; }
        Q.u_edge.value.set(1, strip.lo, strip.hi, strip.feather);
        Q.u_cam.value.copy(camera.position);
        Q.u_inv_proj.value.copy(camera.projectionMatrixInverse);
        Q.u_cam_world.value.copy(camera.matrixWorld);
        // The march asks what one TARGET pixel covers: here the full-size one.
        const px = U.u_px_angle.value, lod = U.u_sat_lod.value;
        U.u_px_angle.value = px * this.scale;
        U.u_sat_lod.value = Math.max(0, lod + Math.log2(this.scale));
        U.u_edge.value.copy(Q.u_edge.value);
        this._edgeMat.blendAlpha = this._edgeValid ? this._edgeAlpha : 1;
        const pos = this._ring.geometry.attributes.position;
        ringPoints(pos.array, camera.position.toArray(), strip, px, Math.min(Math.max(camera.near * 4, 0.2), camera.far * 0.5));
        pos.needsUpdate = true;
        renderer.setRenderTarget(this.edgeRt);
        renderer.render(this._edgeScene, camera);
        U.u_edge.value.x = 0;
        U.u_px_angle.value = px; U.u_sat_lod.value = lod;
        this._edgeValid = true;
    }

    dispose() {
        this.rt.dispose();
        if (this.edge) { this.edgeRt.dispose(); this._edgeMat.dispose(); this._ring.geometry.dispose(); }
        if (this._acc) { this._acc[0].dispose(); this._acc[1].dispose(); this._accMat.dispose(); }
        this.quad.geometry.dispose();
        this.quad.material.dispose();
    }
}
