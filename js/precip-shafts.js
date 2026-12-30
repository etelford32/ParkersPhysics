/**
 * precip-shafts.js — rain shafts and virga under EarthView's clouds
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A short raymarch through the SUB-CLOUD layer (ground → the highest cloud
 * base the kernel allows), drawn through its own half-resolution
 * `VolumeCompositor` (js/cloud-volume.js — the cloud march's compositor,
 * imported, not copied) at renderOrder 2.95: BELOW the cloud quad (3.0) and
 * the decal shells (3.0–3.2), so a cloud composites OVER the rain falling out
 * of it, and below the wind trails (3.31). Every number it draws comes from
 * js/weather-derived.js, whose GLSL twin (`PRECIP_SHAFT_GLSL`) is
 * interpolated here verbatim.
 *
 * WHAT IS DRAWN, AND FROM WHAT
 * ────────────────────────────
 *  • The shaft HANGS FROM THE CLOUD BASE (the LCL from the frame's own 2 m T
 *    and RH) and ends where the median drop has evaporated: at the ground,
 *    or above it — VIRGA. Nothing about where rain falls is invented: the
 *    precipitation rate is the weather frame's (the same `u_cloud_layers`
 *    alpha the cloud march reads, at the slider's instant).
 *  • It LEANS WITH THE WIND: the precipitation at a height h was released
 *    from the cloud base upwind by wind × (fall time from the base). Snow
 *    falls at ~1 m/s against rain's 3–5, so a snow shaft leans further.
 *  • Its OPACITY is a visible extinction coefficient per rain rate, thinned
 *    as the drops shrink (m^((2−b)/3), derived in the kernel). Optical depth
 *    is integrated over TRUE path length: the vertical part of each step is
 *    divided by the display exaggeration, so the 10–55× stretched column is
 *    not 10–55× more opaque seen from above.
 *  • Phase from the surface wet bulb: rain is grey-blue, snow is white.
 *
 * WHAT IS NOT REAL (said on the page)
 * ───────────────────────────────────
 *  • The cellular texture. The frame is a 5° field; real rain falls in cells
 *    and streaks. The shaft is broken into cells by noise whose AREA MEAN IS
 *    ~1, so the field's amount is kept and only its arrangement is invented
 *    — the same rule the cloud march's procedural detail follows.
 *  • The clouds themselves are still drawn at the fixed deck heights
 *    (atmo-scale.js); moving the low deck to the LCL is the plan's next step,
 *    so a shaft whose LCL is above the drawn deck starts inside the cloud.
 *
 * COST
 * ────
 * Only drawn when the layer is on AND the clouds are on AND either the cloud
 * governor is at a tier that marches (q > 0.45) or the reader switched the
 * layer on by hand. 20 steps, four texture taps a step, half resolution.
 */

import * as THREE from 'three';
import { GEO_GLSL } from './geo/coords.glsl.js';
import { VolumeCompositor, createNeutralWindTexture,
         SAT_CONSTS_GLSL, ADVECT_DIR_GLSL, SAT_COLUMN_GLSL } from './cloud-volume.js';
import { SAT_DETAIL_GLSL } from './cloud-mosaic-core.js';
import { INSET_GLSL_HELPERS } from './geo/inset.glsl.js';
import { SURFACE_CLEARANCE_R, R_EARTH_KM, radiusForAltitude } from './atmo-scale.js';
import { PRECIP_SHAFT_GLSL, BASE_MAX_KM, DROP, DECAL_FIXED_KM, shaftProfile } from './weather-derived.js';
import { R_EARTH_M } from './cloud-time.js';

const MAX_STEPS = 32;
/** Display colours (sRGB picks, decoded to linear in the shader). */
export const SHAFT_ALBEDO = Object.freeze({ rain: [0.60, 0.66, 0.76], snow: [0.96, 0.96, 1.0] });

const VERT = /* glsl */`
varying vec3 vWorldPos;
void main() {
    vWorldPos   = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const SHAFT_FRAG = /* glsl */`
precision highp float;
${GEO_GLSL}
varying vec3 vWorldPos;

uniform sampler2D u_cloud_layers;   // R=low G=mid B=high A=precip (mm/h ÷ 10)
uniform sampler2D u_weather;        // R=T (−60…50 °C) B=RH (0…100 %)
uniform sampler2D u_wind;           // RG = 10 m U,V  (x*2-1)*u_wind_max
uniform float u_wind_max;
uniform vec3  u_sun_dir;
uniform float u_earth_rot;
uniform float u_exag;
uniform float u_r_ground;           // SURFACE_CLEARANCE_R — altitude 0
uniform float u_r_top;              // radius of BASE_MAX_KM
uniform float u_sim_time;
uniform float u_frame;
uniform float u_gain;               // display opacity gain (1 = the extinction law)
uniform float u_no_evap;            // 1 = the gate's negative control: rain never evaporates
uniform int   u_steps;
// The observed column — the cloud march's OWN entries (synced by reference
// every frame from the volume uniforms), read through SAT_COLUMN_GLSL so a
// shaft hangs from the base the march draws.
uniform sampler2D u_satellite;
uniform sampler2D u_sat_prev;
uniform float u_satellite_on;
uniform float u_sat_weight;
uniform float u_sat_lead;
uniform float u_sat_prev_lead;
uniform float u_sat_blend;
uniform float u_flow_gain;
uniform float u_obs_base;           // 1 = an observed IR top below the LCL lowers the base (A/B: 0)
uniform float u_decal_mode;         // ≥ 0: the DECAL path — shafts leave the drawn shell (0 split low shell, 1 composite); < 0: the 3-D march's base
uniform float u_decal_bend;         // the shells' own bend switch (decalShellAltKm): 1 = on the cloud base, 0 = the fixed 1.2 / 4.5 km shells
uniform float u_obs_rh;             // 1 = evaporate in the layer saturated at the lowered base; 0 = the 2 m RH (A/B, control)

const float R_EARTH_KM_C = ${R_EARTH_KM.toFixed(1)};
const float R_EARTH_M_C  = ${R_EARTH_M.toFixed(1)};

${PRECIP_SHAFT_GLSL}
${INSET_GLSL_HELPERS}
#define SAT_TAP(tex, n) texture2DLodEXT(tex, normalToUV(n), 0.0)
${SAT_DETAIL_GLSL}
${SAT_CONSTS_GLSL}
${ADVECT_DIR_GLSL}
${SAT_COLUMN_GLSL}

float sh_hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}
float sh_noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(sh_hash(i), sh_hash(i + vec3(1,0,0)), f.x),
                   mix(sh_hash(i + vec3(0,1,0)), sh_hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(sh_hash(i + vec3(0,0,1)), sh_hash(i + vec3(1,0,1)), f.x),
                   mix(sh_hash(i + vec3(0,1,1)), sh_hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
vec3 sh_rotY(vec3 p, float a) {
    float c = cos(a), s = sin(a);
    return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
// Upstream displacement on the sphere (cloud-volume.js advectDir, gain 1).
vec3 sh_upstream(vec3 n, vec2 wind, float dtSec) {
    vec3 east = vec3(n.z, 0.0, -n.x);
    float el = length(east);
    east = el < 1e-6 ? vec3(1.0, 0.0, 0.0) : east / el;
    vec3 north = cross(n, east);
    return normalize(n - (east * wind.x + north * wind.y) * (dtSec / R_EARTH_M_C));
}
vec2 sh_ray(vec3 ro, vec3 rd, float R) {
    float b = dot(ro, rd);
    float c = dot(ro, ro) - R * R;
    float disc = b * b - c;
    if (disc < 0.0) return vec2(1.0, -1.0);
    float s = sqrt(disc);
    return vec2(-b - s, -b + s);
}
vec3 sh_decode(vec3 c) { return pow(c, vec3(2.2)); }

void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorldPos - cameraPosition);
    vec2 hTop = sh_ray(ro, rd, u_r_top);
    if (hTop.y <= 0.0) discard;
    vec2 hGnd = sh_ray(ro, rd, u_r_ground);
    float tEnter = max(hTop.x, 0.0);
    float tExit  = hTop.y;
    if (hGnd.y > 0.0 && hGnd.x > 0.0) tExit = min(tExit, hGnd.x);
    if (tExit <= tEnter) discard;

    float dt = (tExit - tEnter) / float(u_steps);
    float jitter = fract(52.9829189 * fract(0.06711056 * gl_FragCoord.x + 0.00583715 * gl_FragCoord.y)
                         + u_frame * 0.61803398875);
    float t = tEnter + dt * jitter;
    vec3  scattered = vec3(0.0);
    float trans = 1.0;
    vec3 rainAlb = sh_decode(vec3(${SHAFT_ALBEDO.rain.join(', ')}));
    vec3 snowAlb = sh_decode(vec3(${SHAFT_ALBEDO.snow.join(', ')}));

    for (int i = 0; i < ${MAX_STEPS}; i++) {
        if (i >= u_steps || trans < 0.02) break;
        vec3  p = ro + rd * t;
        float r = length(p);
        vec3  up = p / r;
        float altKm = (r - u_r_ground) * R_EARTH_KM_C / max(u_exag, 1e-4);
        vec3  nObj = sh_rotY(up, -u_earth_rot);
        vec2  uv = normalToUV(nObj);
        vec4  wx = texture2D(u_weather, uv);
        float tC = wx.r * 110.0 - 60.0;
        float rh = wx.b * 100.0;
        float baseKm = pdCloudBaseKm(tC, rh);
        // The reconciled base can only be LOWER than the LCL, so a sample
        // above the LCL is above the base either way — the satellite read is
        // paid only below it.
        // Under a base the observation lowered, the rain evaporates in the
        // well-mixed layer saturated at THAT base (pdSubCloudRhPct) — the
        // measured 2 m air would leave the drawn base dry.
        // topKm is where the shaft is DRAWN from; baseKm where it starts to
        // evaporate. They are one altitude on the 3-D path; on the decal path
        // the shaft leaves the drawn shell and evaporates from min(shell, LCL)
        // (shaftProfile's drawnBaseKm — read its comment).
        vec2  wind = vec2(0.0);
        float rhEvap = rh;
        float topKm = baseKm;
        if (u_decal_mode >= 0.0) {
            // The shell this column is drawn on: the SAME function the
            // shell's vertex shader displaces by (pdDecalShellAltKm).
            vec4 clT = texture2D(u_cloud_layers, uv);
            topKm = pdDecalShellAltKm(tC, rh, clT.r, clT.g, clT.b, u_decal_mode, u_decal_bend);
            float lclB = baseKm;
            baseKm = min(topKm, lclB);
            rhEvap = pdSubCloudRhPct(tC, rh, baseKm, lclB);
            if (altKm < topKm && altKm >= 0.0) wind = (texture2D(u_wind, uv).rg * 2.0 - 1.0) * u_wind_max;
        } else if (altKm < baseKm && altKm >= 0.0) {
            wind = (texture2D(u_wind, uv).rg * 2.0 - 1.0) * u_wind_max;
            if (u_obs_base > 0.5 && u_satellite_on > 0.5 && u_sat_weight > 0.001) {
                vec4 sat = satColumn(nObj, wind);
                float recBase = pdReconciledBaseKm(baseKm, satTopKm(sat, tC), sat.a);
                if (u_obs_rh > 0.5) rhEvap = pdSubCloudRhPct(tC, rh, recBase, baseKm);
                baseKm = recBase;
            }
            topKm = baseKm;
        }
        if (altKm < topKm && altKm >= 0.0) {
            float depthKm = topKm - altKm;
            float sf = pdSnowFraction(pdWetBulbC(tC, rh));
            // Rate at the column straight above, for the fall speed; then the
            // precipitation that is HERE fell from the base upwind.
            float rate0 = texture2D(u_cloud_layers, uv).a * 10.0;
            float v = pdFallMs(rate0, sf);
            vec3  nRel = sh_upstream(nObj, wind, depthKm * 1000.0 / max(v, 0.3));
            vec4  cl = texture2D(u_cloud_layers, normalToUV(nRel));
            float rate = cl.a * 10.0;
            if (rate >= ${DROP.rateFloor.toFixed(3)}) {
                float mass = 1.0;
                if (u_no_evap < 0.5) {
                    float evap = pdEvapDepthKm(tC, rhEvap, rate, baseKm);
                    mass = pdSurvivingMass(max(baseKm - altKm, 0.0), evap);
                }
                float ext = pdShaftExtinctionPerKm(rate, sf, mass);
                if (ext > 0.0) {
                    // Cells (~30 km) and streaks (~3 km), both riding the
                    // RELEASE point so they lean with the shaft; streaks
                    // scroll down at the fall speed on SIMULATION time.
                    // Area mean of the product ≈ 1 (see header).
                    float cell = sh_noise(nRel * 210.0 + vec3(0.0, 0.0, u_sim_time * 2.0e-5));
                    float strk = sh_noise(vec3(nRel.xz * 2100.0, (altKm + u_sim_time * v * 0.001) * 1.6));
                    float modu = clamp(0.25 + 1.5 * cell * cell * 2.0 * (0.55 + 0.9 * strk), 0.0, 4.0);
                    float rad = dot(rd, up);
                    float dlKm = dt * R_EARTH_KM_C * sqrt(max(1.0 - rad * rad, 0.0) + (rad / u_exag) * (rad / u_exag));
                    float tau = ext * modu * dlKm * u_gain;

                    float sunEl = dot(up, u_sun_dir);
                    float sunlit = smoothstep(-0.03, 0.10, sunEl);
                    float overcast = max(cl.r, cl.g);
                    vec3  sunCol = mix(vec3(1.0, 0.55, 0.28), vec3(1.0, 0.97, 0.93), smoothstep(-0.02, 0.28, sunEl));
                    vec3  light = sunCol * sunlit * mix(1.0, 0.32, overcast) * 0.9
                                + vec3(0.16, 0.19, 0.25) * clamp(sunEl * 1.6 + 0.36, 0.10, 1.0);
                    vec3  S = mix(rainAlb, snowAlb, sf) * light;
                    float Tst = exp(-tau);
                    scattered += trans * S * (1.0 - Tst);
                    trans *= Tst;
                }
            }
        }
        t += dt;
    }
    float alpha = 1.0 - trans;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(scattered, alpha);   // premultiplied, as the cloud march
}`;

/** The cloud march's observed-column entries the shafts read (by reference). */
export const SAT_KEYS = ['u_satellite', 'u_sat_prev', 'u_satellite_on', 'u_sat_weight', 'u_sat_lead',
    'u_sat_prev_lead', 'u_sat_blend', 'u_flow_gain', 'u_obs_base',
    'u_sat_detail', 'u_sat_detail_bounds', 'u_sat_detail_on', 'u_sat_motion', 'u_sat_motion_on'];
function satDefault(k) {
    if (k === 'u_sat_detail_bounds') return new THREE.Vector4(0, 0, 1, 1);
    if (k === 'u_satellite' || k === 'u_sat_prev' || k === 'u_sat_detail' || k === 'u_sat_motion') return null;
    return k === 'u_flow_gain' || k === 'u_obs_base' ? 1 : 0;
}

/** Build the layer. `shared` holds the page's live uniform entries
 *  (u_cloud_layers, u_weather, u_wind, u_wind_max, u_sun_dir) — shared by
 *  reference so the shafts read the same frame as the clouds. */
/** Shaft opacity by camera distance from the Earth's centre (Earth radii): whole below 1.06 (380 km up), gone at 1.15.
 *  From 1 150 km up they were a grey dotted film over half an ocean, ending on the 5° weather grid's own contour (2026-12-27). */
export function shaftRangeFade(dist) {
    const t = Math.min(1, Math.max(0, (1.15 - dist) / 0.09));
    return t * t * (3 - 2 * t);
}

export class PrecipShafts {
    constructor(renderer, shared, { scale = 0.5, steps = 20, satSource = null } = {}) {
        this.shared = shared;
        this.u = {
            u_cloud_layers: shared.u_cloud_layers,
            u_weather:      shared.u_weather,
            u_wind:         shared.u_wind,
            u_wind_max:     shared.u_wind_max,
            u_sun_dir:      shared.u_sun_dir,
            u_earth_rot:    { value: 0 },
            u_exag:         { value: 10 },
            u_r_ground:     { value: SURFACE_CLEARANCE_R },
            u_r_top:        { value: radiusForAltitude(BASE_MAX_KM, 10) },
            u_sim_time:     { value: 0 },
            u_frame:        { value: 0 },
            u_gain:         { value: 1 },
            u_no_evap:      { value: 0 },
            u_obs_rh:       { value: 1 },
            u_decal_mode:   { value: -1 },
            u_decal_bend:   { value: 1 },
            u_steps:        { value: steps },
        };
        // The observed column is the CLOUD MARCH's: these entries are copied
        // by reference from `satSource` (the volume uniforms) every update(),
        // so a planted or swapped entry there reaches the shafts too. With no
        // source the satellite is off and the shafts hang from the LCL.
        this.satSource = satSource;
        for (const k of SAT_KEYS) this.u[k] = satSource?.[k] ?? { value: satDefault(k) };
        const mat = new THREE.ShaderMaterial({
            vertexShader: VERT, fragmentShader: SHAFT_FRAG, uniforms: this.u,
            // The observed tap reads the seam-safe UV, as the cloud march does.
            defines: { GEO_SEAMLESS: 1 }, extensions: { derivatives: true },
            transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
            blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        });
        this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 16), mat);
        this.mesh.frustumCulled = false;
        this.compositor = new VolumeCompositor(renderer, this.mesh, { scale });
        this.compositor.quad.renderOrder = 2.95;
        this.compositor.quad.visible = false;
        this.visible = false;
        this._planted = null;
    }

    get quad() { return this.compositor.quad; }

    setVisible(on) {
        this.visible = !!on;
        this.compositor.quad.visible = this.visible;
    }

    /** Per-frame state. exag from atmo-scale; earthRot the planet spin. */
    /**
     * `fade`: 1 close in, 0 from orbit (`shaftRangeFade`). Rain hangs 1–4 km
     * under a cloud; from 13 000 km it is a sub-pixel, and what showed was the
     * weather grid's 5° cells as pale dotted discs over clear ocean.
     */
    update({ exag, earthRot, simSec, decalMode = -1, decalBend = 1, fade = 1 }) {
        const u = this.u;
        u.u_gain.value = fade;
        this.fade = fade;
        this.compositor.quad.visible = this.visible && fade > 0;
        u.u_exag.value = exag;
        u.u_earth_rot.value = earthRot;
        u.u_sim_time.value = simSec;
        u.u_frame.value = (u.u_frame.value + 1) % 4096;
        if (this.satSource) for (const k of SAT_KEYS) u[k] = this.satSource[k];
        u.u_decal_mode.value = decalMode;
        u.u_decal_bend.value = decalBend;
        // On the decal path the march is bounded by the highest a drawn shell
        // can stand (the composite's 4.5 km; a bent shell only sinks).
        u.u_r_top.value = radiusForAltitude(decalMode >= 0 ? DECAL_FIXED_KM.composite : BASE_MAX_KM, exag);
        this.mesh.scale.setScalar(u.u_r_top.value * 1.01);
    }

    render(renderer, camera) {
        if (this.visible && this.fade !== 0) this.compositor.render(renderer, camera);
    }

    /**
     * TEST/DEMO HOOK: replace the shafts' OWN weather (and, by default,
     * wind) inputs (never the
     * page's shared textures) with a planted disc of rain at (lat, lon).
     * `null` restores the live entries.
     */
    plant(spec) {
        if (!spec) {
            this.u.u_cloud_layers = this.shared.u_cloud_layers;
            this.u.u_weather = this.shared.u_weather;
            this.u.u_wind = this.shared.u_wind;
            this._planted = null;
            return null;
        }
        const { tC, rhPct, rateMmH, calm = true } = spec;
        const { weather, cloudLayers } = plantedWeatherTextures(spec);
        this.u.u_weather = { value: weather };
        this.u.u_cloud_layers = { value: cloudLayers };
        // Calm air by default, so a gate reads the evaporation, not the lean.
        this.u.u_wind = calm ? { value: createNeutralWindTexture() } : this.shared.u_wind;
        // The planted column's own profile; an observed top planted into the
        // MARCH (window.__cloudBase.plant({ sat })) reaches the shader through
        // satSource — pass the same `sat` here for the matching JS profile.
        const obs = spec.sat ? { topKm: spec.sat.topKm, conf: spec.sat.conf ?? 1 } : {};
        this._planted = { ...spec, profile: shaftProfile({ tC, rhPct, rateMmH, ...obs }) };
        return this._planted;
    }

    dispose() {
        this.compositor.dispose();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}

/**
 * TEST/DEMO: a 360×180 weather + cloud-layer pair (the page's own layout:
 * row 0 = south, flipY on upload) carrying uniform air (T, RH) everywhere
 * and a disc of low cloud (`low`) + precipitation (`rateMmH`) at (lat, lon).
 * Shared by the shafts' and the cloud march's plant hooks.
 */
export function plantedWeatherTextures({ lat, lon, radiusDeg = 4, tC, rhPct, rateMmH = 0, low = 0.9 }) {
    const W = 360, H = 180;
    const wx = new Float32Array(W * H * 4), cl = new Float32Array(W * H * 4);
    for (let j = 0; j < H; j++) {
        const la = -89.5 + j;                 // row 0 = south (flipY)
        for (let i = 0; i < W; i++) {
            const lo = -179.5 + i;
            const k = (j * W + i) * 4;
            const dLon = ((lo - lon + 540) % 360) - 180;
            const dd = Math.hypot(la - lat, dLon * Math.cos(lat * Math.PI / 180));
            const inside = dd <= radiusDeg;
            wx[k] = (tC + 60) / 110; wx[k + 1] = 0.5; wx[k + 2] = rhPct / 100; wx[k + 3] = 0;
            cl[k] = inside ? low : 0; cl[k + 3] = inside ? Math.min(1, rateMmH / 10) : 0;
        }
    }
    const mk = (data) => {
        const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
        t.magFilter = t.minFilter = THREE.LinearFilter;
        t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
        t.flipY = true; t.needsUpdate = true;
        return t;
    };
    return { weather: mk(wx), cloudLayers: mk(cl) };
}

/**
 * GPU PROBE: run the SAME GLSL kernel on the GPU for one planted column and
 * read back the surviving mass at `n` depths from the base to the ground.
 * This is what the browser gate compares with the JS kernel.
 */
export function gpuMassProfile(renderer, { tC, rhPct, rateMmH, noEvap = false, n = 64 }) {
    const rt = new THREE.WebGLRenderTarget(n, 1, { type: THREE.FloatType, depthBuffer: false });
    const mat = new THREE.ShaderMaterial({
        uniforms: { u_t: { value: tC }, u_rh: { value: rhPct }, u_rate: { value: rateMmH },
                    u_no_evap: { value: noEvap ? 1 : 0 }, u_n: { value: n } },
        vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: /* glsl */`
            precision highp float;
            uniform float u_t; uniform float u_rh; uniform float u_rate; uniform float u_no_evap; uniform float u_n;
            ${PRECIP_SHAFT_GLSL}
            void main() {
                float base = pdCloudBaseKm(u_t, u_rh);
                float depth = base * (gl_FragCoord.x - 0.5) / (u_n - 1.0);
                float evap = pdEvapDepthKm(u_t, u_rh, u_rate, base);
                float m = u_no_evap > 0.5 ? 1.0 : pdSurvivingMass(depth, evap);
                gl_FragColor = vec4(m, base, evap, depth);
            }`,
    });
    const scene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    scene.add(quad);
    const cam = new THREE.Camera();
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    const buf = new Float32Array(n * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, n, 1, buf);
    renderer.setRenderTarget(prev);
    rt.dispose(); mat.dispose(); quad.geometry.dispose();
    const out = [];
    for (let i = 0; i < n; i++) out.push({ mass: buf[i * 4], baseKm: buf[i * 4 + 1], evapKm: buf[i * 4 + 2], depthKm: buf[i * 4 + 3] });
    return out;
}
