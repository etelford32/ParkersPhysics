/**
 * mercury/stage.js — the 3D view. A RENDERER: every position, surface and
 * colour it draws comes from the kernels via page.js; it computes no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * Frame: the kernels work in Mercury's Sun-fixed frame (x → Sun, z → north,
 * y → dusk, units of R_M). The scene is that frame ROTATED (never mirrored)
 * into three's Y-up axes: scene = (x, z, −y), determinant +1. camera.up stays
 * +Y and OrbitControls is built ONCE; presets are one-shot flights that any
 * drag cancels — the page may start a flight, it may not hold the camera.
 *
 * What is NOT data, and the page's legend says so: the crater pattern (the
 * Moon page's statistical crater kernel at Mercury's radius — Mercury's
 * real map is not loaded), the drawn solar-wind streamlines (a display of
 * the flow's direction that bends at the bow shock; the sheath flow is not
 * modelled) and the speed of the falling-ion tracers (they ride the traced
 * cusp field lines at a display pace).
 *
 * The particle PATHS layer draws single trajectories computed by
 * trajectories.js (sodium atoms, sodium ions after photoionisation, protons
 * in a cusp) at true scale and true shape — only their sampling is thinned.
 * LIGHTING AND PARTICLE DYNAMICS (third pass) come from mercury/fx.js, never
 * from here: the globe is shaded by the site's ONE airless-body law
 * (js/airless-body.js — Lommel–Seeliger + Hapke's opposition surge + the
 * disclosed display compression) at Mercury's geometric albedo, lit by the
 * sunlight at THIS orbit point relative to the mean distance; the Sun is
 * drawn at its TRUE apparent size from Mercury (the halo is display); the
 * sodium atoms glow by their own 589 nm photon rate (dark in the planet's
 * shadow), streaked by their true speed; the wind slows by the shock's own
 * compression; cusp ions gyrate at their true gyroradius and mirror or land
 * by the loss-cone rule, and a landing throws sodium on real ballistic arcs.
 *
 * FOURTH PASS: the sodium also draws as a HAZE — every atom's 589 nm rate
 * spread over a wide soft kernel, so where atoms crowd the cloud brightens
 * (a kernel estimate of the column emission; the width is display); Na⁺
 * pick-up ions are born where the Monte Carlo ionises atoms and flown by
 * trajectories.js's own Boris step (fx.createPickupIons — computed in the
 * page, drawn here with their gyrating trails); a THERMAL-INFRARED camera
 * shows the Planck radiance of the model ground at 10 µm (fx.irTone, a
 * texture this file only colours); and an optional bloom pass (display,
 * off on software renderers) spreads the brightest light as a lens would.
 *
 * The terminator ring is the geometric terminator (the Sun's centre on the
 * horizon): dawn half blue, dusk half orange; the band the finite solar
 * disc makes (~70 km) is far thinner than the drawn line.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CRATER_GLSL, bandOccupancy } from '../moon-craters.js';
import { R_MERCURY_KM } from './orbit.js';
import { magnetopauseR, bowShockGeometry } from './magnetosphere.js';
import { AIRLESS_GLSL, OPPOSITION } from '../airless-body.js';
import * as FX from './fx.js';
import * as SURF from './surface.js';
import { SHADOW_GLSL } from './shadow.js';
import { INSET_GLSL } from './tiles.js';

export const toScene = (x, y, z) => new THREE.Vector3(x, z, -y);

/** Crater bands drawn on the globe — occupancy from the lunar chronology at 4.0 Ga. */
export const MERCURY_CRATER_AGE_GA = 4.0;
const BANDS = [
    { cellKm: 520, seed: 11.0 }, { cellKm: 260, seed: 23.0 }, { cellKm: 130, seed: 37.0 },
    // Finer bands for the close-up views (sixth pass); skipped on software renderers (u_crDetail).
    { cellKm: 65, seed: 53.0 }, { cellKm: 32, seed: 71.0 },
].map(b => ({ ...b, occ: bandOccupancy({ cellKm: b.cellKm }, MERCURY_CRATER_AGE_GA).occupancy }));

const GLOBE_VS = /* glsl */`
    // MESSENGER relief (surface.js): the vertex rides the DEM at the DRAWN exaggeration u_exag
    // (0 when the statistical globe is shown). The mesh is Sun-fixed; the body turns under it.
    // PATCH (plan M2): the close-up window's own mesh. Its vertices are BODY-frame directions
    // (the window is fixed to the ground), turned into the Sun-fixed frame here; inside the window
    // the height is the window's finer DEM, blended to the baseline over the feather band so the
    // patch's edge lies on the globe.
    uniform sampler2D u_dem;      // heights in km, surface.js heightHalfFloats
    uniform float u_real, u_exag, u_subsolarLon, u_R;
    varying vec3 vMso;
    varying vec3 vDir;
    ${SURF.SURFACE_GLSL}
    ${INSET_GLSL}
    void main() {
    #ifdef PATCH
        float cs = cos(u_subsolarLon), sn = sin(u_subsolarLon);
        vec3 dir = vec3(cs * position.x + sn * position.y, -sn * position.x + cs * position.y, position.z);
    #else
        vec3 dir = vec3(position.x, -position.z, position.y);
    #endif
        float h = 0.0;
        if (u_real > 0.5 && u_exag > 0.0) {
            float c = cos(u_subsolarLon), s = sin(u_subsolarLon);
            vec3 Nb = vec3(c * dir.x - s * dir.y, s * dir.x + c * dir.y, dir.z);
            float lat = asin(clamp(Nb.z, -1.0, 1.0)), lon = atan(Nb.y, Nb.x);
            h = surfHeightKm(u_dem, lat, lon);
            vec2 iu = insUv(lat, lon);
            float w = insWeight(iu);
            if (w > 0.0) h = mix(h, insHeightKm(iu), w);
        }
        float r = 1.0 + u_exag * h / u_R;
        vDir = dir;
        vMso = dir * r;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(vec3(dir.x, dir.z, -dir.y) * r, 1.0);
    }
`;
const GLOBE_FS = /* glsl */`
    precision highp float;
    uniform sampler2D u_overlay;
    uniform float u_overlayOn;
    uniform float u_subsolarLon;
    uniform vec3 u_camMso;
    uniform float u_R;
    uniform float u_crOcc0; uniform float u_crOcc1; uniform float u_crOcc2; uniform float u_crOcc3; uniform float u_crOcc4;
    uniform float u_crDetail;   // 1: the three coarse bands; 2: all five (GPU)
    uniform float u_albedo;     // geometric albedo (fx.js MERCURY_PHOTOMETRY)
    uniform float u_illum;      // sunlight / sunlight at the mean distance (fx.js sunLook)
    uniform float u_gain; uniform float u_stretch; uniform float u_B0; uniform float u_hOpp;
    uniform sampler2D u_irTex;  // fx.irTone of the model ground temperature, in R
    uniform float u_camIR;      // 0 visible, 1 the 10 µm camera
    uniform sampler2D u_impact; // fx.createImpactMap tone (energy per area, log), in R
    uniform float u_impactOn;
    uniform float u_sunAng;     // the Sun's true angular radius from Mercury (fx.sunLook), rad
    uniform float u_isoTone[8]; // fx.IR_ISOTHERMS through fx.irTone: the 10 µm camera's isotherms (−1 = unused)
    uniform float u_real;       // 1: MESSENGER's ground (surface.js), 0: the statistical crater pattern
    uniform sampler2D u_dem;    // heights, km
    uniform vec2 u_demSize;
    uniform sampler2D u_albTex; // MDIS LOI brightness (DN/255)
    uniform float u_albMedian;  // the mosaic's own median DN/255: brightness is RELATIVE to it
    uniform sampler2D u_hor;    // shadow.js: the terrain's horizon toward the Sun per DEM node, rad
    uniform float u_shadowOn;   // 1: cast shadows drawn (needs u_real and a computed grid)
    uniform sampler2D u_insHor; // the close-up window's own horizon toward the Sun (shadow.js windowHorizonGrid), rad
    uniform float u_insHorOn;
    varying vec3 vMso;
    varying vec3 vDir;
    // False-colour ramp for the 10 µm camera (display): black → red → orange → yellow → white.
    vec3 irRamp(float t) {
        vec3 c = mix(vec3(0.0), vec3(0.42, 0.04, 0.14), smoothstep(0.0, 0.35, t));
        c = mix(c, vec3(0.88, 0.3, 0.05), smoothstep(0.3, 0.65, t));
        c = mix(c, vec3(1.0, 0.74, 0.2), smoothstep(0.6, 0.9, t));
        return mix(c, vec3(1.0, 0.96, 0.82), smoothstep(0.92, 1.0, t));
    }
    ${CRATER_GLSL}
    ${AIRLESS_GLSL}
    ${FX.DISC_INSOLATION_GLSL}
    ${SURF.SURFACE_GLSL}
    ${SHADOW_GLSL}
    ${INSET_GLSL}
    float albedoDn(float lat, float lon) {
        vec2 uv = surfUv(lat, lon);
    #if __VERSION__ >= 300
        // The longitude wraps: take the texture's gradients across the seam the short way.
        vec2 gx = dFdx(uv), gy = dFdy(uv);
        gx.x -= floor(gx.x + 0.5); gy.x -= floor(gy.x + 0.5);
        return textureGrad(u_albTex, uv, gx, gy).r;
    #else
        return texture2D(u_albTex, uv).r;
    #endif
    }
    void main() {
        vec3 N = normalize(vDir);
        vec3 L = vec3(1.0, 0.0, 0.0);
        vec3 V = normalize(u_camMso - vMso);
        float c = cos(u_subsolarLon), s = sin(u_subsolarLon);
        vec3 Nb = vec3(c * N.x - s * N.y, s * N.x + c * N.y, N.z);
        vec3 Lb = vec3(c, s, 0.0);
        vec3 P = Nb * u_R;
        float relAlbedo, shade;
        vec3 Nl = N;              // the normal the light sees
        float sunEl = asin(clamp(dot(N, L), -1.0, 1.0));
        if (u_real > 0.5) {
            // MESSENGER: brightness pattern from the LOI mosaic, slope from the DEM (TRUE slope —
            // only the drawn height is exaggerated). Nothing below the grid's scale is synthesised.
            vec3 Ns = surfNormal(u_dem, u_demSize, Nb, u_R);
            float latb = asin(clamp(Nb.z, -1.0, 1.0)), lonb = atan(Nb.y, Nb.x);
            float aDn = albedoDn(latb, lonb);
            // The close-up window (plan M2): the finer DEM's slope and the finer LOI brightness,
            // blended into the baseline over the window's feather band; no image (DN 0) keeps the baseline.
            vec2 iu = insUv(latb, lonb);
            float wIn = insWeight(iu);
            if (wIn > 0.0) {
                Ns = normalize(mix(Ns, insNormal(iu, Nb, latb, lonb, u_R), wIn));
                float ai = texture2D(u_insImg, iu).r;
                aDn = mix(aDn, ai, wIn * step(0.5 / 255.0, ai));
            }
        #ifndef PATCH
            if (wIn >= 0.999) discard;      // the patch's own finer mesh draws the window's core
        #endif
            Nl = vec3(c * Ns.x + s * Ns.y, -s * Ns.x + c * Ns.y, Ns.z);
            relAlbedo = clamp(aDn / u_albMedian, 0.15, 3.0);
            shade = 1.0;
        } else {
            vec2 b0 = crBand(P, Nb, Lb, ${BANDS[0].cellKm.toFixed(1)}, u_crOcc0, ${BANDS[0].seed.toFixed(1)}, u_R);
            vec2 b1 = crBand(P, Nb, Lb, ${BANDS[1].cellKm.toFixed(1)}, u_crOcc1, ${BANDS[1].seed.toFixed(1)}, u_R);
            vec2 b2 = crBand(P, Nb, Lb, ${BANDS[2].cellKm.toFixed(1)}, u_crOcc2, ${BANDS[2].seed.toFixed(1)}, u_R);
            // The crater pattern MODULATES the level; the level is the geometric albedo.
            relAlbedo = (0.12 + 0.22 * (b0.x + b1.x) + 0.12 * b2.x) / 0.12;
            shade = b0.y * b1.y * mix(1.0, b2.y, 0.6);
            if (u_crDetail > 1.5) {
                vec2 b3 = crBand(P, Nb, Lb, ${BANDS[3].cellKm.toFixed(1)}, u_crOcc3, ${BANDS[3].seed.toFixed(1)}, u_R);
                vec2 b4 = crBand(P, Nb, Lb, ${BANDS[4].cellKm.toFixed(1)}, u_crOcc4, ${BANDS[4].seed.toFixed(1)}, u_R);
                shade *= mix(1.0, b3.y, 0.5) * mix(1.0, b4.y, 0.4);
                relAlbedo *= 1.0 + 0.2 * (b3.x + b4.x);
            }
        }
        // The Sun is a DISC (0.6–0.9° in radius here): it sets over a band ~70 km wide, not on a line.
        // On a slope the local horizon tilts; past the sphere's own terminator by more than ~3°
        // (the highest relief's reach) nothing is lit.
        float mu0 = discInsolation(asin(clamp(dot(Nl, L), -1.0, 1.0)), u_sunAng)
                  * smoothstep(-0.05, 0.0, sunEl + u_sunAng);
        // Cast shadows (shadow.js): the share of the disc the terrain's horizon toward the Sun leaves.
        if (u_real > 0.5 && u_shadowOn > 0.5) {
            float latS = asin(clamp(Nb.z, -1.0, 1.0)), lonS = atan(Nb.y, Nb.x);
            float H = texture2D(u_hor, surfUv(latS, lonS)).r;
            if (u_insHorOn > 0.5) {
                vec2 iuS = insUv(latS, lonS);
                float wS = insWeight(iuS);
                if (wS > 0.0) H = mix(H, texture2D(u_insHor, iuS).r, wS);
            }
            mu0 *= terrainShadow(sunEl, H, u_sunAng);
        }
        float mu = max(dot(Nl, V), 1e-3);
        float phase = acos(clamp(dot(L, V), -1.0, 1.0));
        float brdf = lommelSeeliger(mu0, mu) * oppositionSurge(phase, u_B0, u_hOpp);
        float radiance = u_albedo * relAlbedo * u_illum * brdf * shade;
        vec3 col = vec3(airlessTone(radiance, u_gain, u_stretch)) * vec3(1.0, 0.965, 0.92);
        col += vec3(0.045, 0.05, 0.065);                   // display floor: the night side is not black on screen
        // A thin cool limb so the night side reads against black (display).
        col += pow(1.0 - mu, 4.0) * vec3(0.05, 0.06, 0.09);
        // Overlay in the Sun-fixed frame: lat and angle from noon
        float lat = asin(clamp(N.z, -1.0, 1.0));
        float lon = atan(N.y, N.x);
        vec2 uv = vec2((lon + 3.14159265) / 6.2831853, (lat + 1.5707963) / 3.14159265);
        if (u_camIR > 0.5) {
            // The 10 µm camera: emitted light, no sunlight term. The crater shading is
            // NOT applied — the model's temperature knows nothing of the craters.
            float t = texture2D(u_irTex, uv).r;
            col = irRamp(t) + vec3(0.02, 0.02, 0.035);
            // Isotherms of the model ground, every 100 K: the dayside spans only the top of the
            // log stretch, so without them it reads as one flat colour.
            float fw = max(fwidth(t), 1e-4);
            float iso = 0.0;
            for (int k = 0; k < 8; k++) {
                if (u_isoTone[k] < 0.0) continue;
                iso = max(iso, 1.0 - smoothstep(0.6 * fw, 1.6 * fw, abs(t - u_isoTone[k])));
            }
            col = mix(col, vec3(0.06, 0.03, 0.1), 0.7 * iso);
        }
        vec4 ov = texture2D(u_overlay, uv);
        // The relief shows through the overlay: it is tinted by the crater pattern, not painted over it.
        float relief = mix(1.0, clamp(shade * sqrt(relAlbedo), 0.35, 1.4), 0.55);
        col = mix(col, ov.rgb * relief, ov.a * u_overlayOn);
        // Impact memory (display): where ions struck in the last few seconds, energy per area.
        float im = texture2D(u_impact, uv).r * u_impactOn;
        col += im * sqrt(im) * vec3(0.55, 0.38, 0.85) * 0.7;
        gl_FragColor = vec4(col, 1.0);
    }
`;

/** Soft additive glow points: per-point colour (brightness carried in it) and WORLD size. */
const GLOW_VS = /* glsl */`
    attribute vec3 aColor;
    attribute float aSize;
    uniform float u_pxPerUnit;
    uniform float u_maxPx;      // fx.CLOSE_UP: past this size a sprite stops growing (display)
    uniform float u_fade;       // 1: and fades as (cap/size)² — the haze kernel (fx.spriteCap)
    uniform float u_gain;       // fx.CLOSE_UP.irMarkerGain in the 10 µm view (markers over a bright ground), else 1
    varying vec3 vColor;
    void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float px = aSize * u_pxPerUnit / max(1e-3, -mv.z);
        float k = (px > u_maxPx && u_fade > 0.5) ? (u_maxPx / px) * (u_maxPx / px) : 1.0;
        vColor = aColor * k * u_gain;
        gl_PointSize = clamp(px, 1.5, u_maxPx);
        gl_Position = projectionMatrix * mv;
    }
`;
const GLOW_FS = /* glsl */`
    varying vec3 vColor;
    void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);
        if (r2 > 1.0) discard;
        float a = exp(-r2 * 4.0) + 0.35 * exp(-r2 * 18.0);
        gl_FragColor = vec4(vColor * a, a);
    }
`;

/** The haze: the same per-point colour, a wide Gaussian and no core (a kernel density estimate). */
const HAZE_FS = /* glsl */`
    varying vec3 vColor;
    void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);
        if (r2 > 1.0) discard;
        float a = exp(-r2 * 3.0) - 0.0498;
        gl_FragColor = vec4(vColor * a, a);
    }
`;

const SHELL_VS = /* glsl */`
    varying vec3 vN; varying vec3 vV;
    void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
    }
`;
const SHELL_FS = /* glsl */`
    uniform vec3 u_color; uniform float u_opacity;
    varying vec3 vN; varying vec3 vV;
    void main() {
        // The shell's apex vertex has a zero-length normal (its triangles are degenerate):
        // normalize(0) is NaN on some GPUs, and a NaN through the bloom blacks the frame.
        if (dot(vN, vN) < 1e-12) discard;
        float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float a = u_opacity * (0.25 + 0.75 * rim * rim);
        gl_FragColor = vec4(u_color * a, a);
    }
`;

/** The bow shock coloured by θ_Bn (fx.js THETA_BN_GLSL): quasi-parallel warm and rippled (display). */
const SHOCK_FS = /* glsl */`
    uniform vec3 u_perp; uniform vec3 u_par; uniform float u_opacity; uniform vec3 u_imf; uniform float u_time;
    varying vec3 vN; varying vec3 vV; varying vec3 vW;
    ${FX.THETA_BN_GLSL}
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float vnoise(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    void main() {
        if (dot(vN, vN) < 1e-12) discard;
        vec3 n = normalize(vN);
        float w = (dot(u_imf, u_imf) > 0.0) ? foreshockWeight(shockThetaBnDeg(n, u_imf)) : 0.0;
        float rim = 1.0 - abs(dot(n, normalize(vV)));
        // The ripple drifts down the flank with the flow (display).
        float rip = vnoise(vW * 5.0 + vec3(u_time * 0.9, 0.0, 0.0)) * 0.6 + vnoise(vW * 11.0 - vec3(u_time * 1.7, 0.0, 0.0)) * 0.4;
        float a = u_opacity * (0.25 + 0.75 * rim * rim) * (1.0 + w * (0.6 + 1.6 * rip));
        vec3 c = mix(u_perp, u_par, w);
        gl_FragColor = vec4(c * a, a);
    }
`;
const SHOCK_VS = /* glsl */`
    varying vec3 vN; varying vec3 vV; varying vec3 vW;
    void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = mat3(modelMatrix) * normal;
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
    }
`;
/** Field lines: brighter where |B| is strong; on open lines, pulses run DOWN toward the ground (display pace). */
const LINE_VS = /* glsl */`
    attribute float aS; attribute float aTone; varying float vS; varying float vTone;
    void main() { vS = aS; vTone = aTone; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const LINE_FS = /* glsl */`
    uniform vec3 u_color; uniform float u_opacity; uniform float u_flow; uniform float u_time;
    varying float vS; varying float vTone;
    void main() {
        float ph = fract((vS + u_time * ${FX.FIELD_TONE.pulseRMs.toFixed(4)}) / ${FX.FIELD_TONE.spacingRM.toFixed(4)});
        float pulse = u_flow * exp(-pow((ph - 0.5) / 0.07, 2.0));
        float a = u_opacity * (0.45 + 0.55 * vTone) + 0.5 * pulse;
        gl_FragColor = vec4(u_color * (0.8 + 0.5 * vTone) + vec3(pulse * 0.55), min(a, 1.0));
    }
`;

const COLORS = {
    closed: new THREE.Color('#6f7fa6'), cusp: new THREE.Color('#e76624'), lobe: new THREE.Color('#00a888'),
    mp: new THREE.Color('#338ced'), bs: new THREE.Color('#9aa6c8'), bsPar: new THREE.Color('#f2b26f'),
    wind: new THREE.Color('#bcd2ff'), ion: new THREE.Color('#ffb27a'),
    naSputter: new THREE.Color('#ff9a3c'), naPsd: new THREE.Color('#8a7438'),
    dawn: new THREE.Color('#338ced'), dusk: new THREE.Color('#e76624'),
    pathNa: new THREE.Color('#ffc36b'), pathNaIon: new THREE.Color('#c99bff'), pathProton: new THREE.Color('#9fd6ff'),
    na589: new THREE.Color('#ffc04a'), sheath: new THREE.Color('#eaf3ff'), ionUp: new THREE.Color('#8fd2ff'),
    splash: new THREE.Color('#ffd27a'), flash: new THREE.Color('#fff4dc'),
    naIon: new THREE.Color('#c99bff'), naIonFlash: new THREE.Color('#efe0ff'),
};
export const STAGE_COLORS = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, '#' + v.getHexString()]));

function dotTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); return t;
}

export function createStage(host) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(0x02030a, 1);
    host.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Mercury, its magnetosphere and its sodium exosphere in 3D');
    const scene = new THREE.Scene();
    let post = null;      // the bloom chain (declared here: resize() reads it before initPost runs)
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 400);
    camera.up.set(0, 1, 0);
    camera.position.set(2.6, 2.4, 9.8);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(-1.0, 0, 0);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    // The close-up views stand a few hundred km above the ground and look at a point ON it,
    // so the orbit distance may be small; the ground clearance (fx.clearGround) is what keeps
    // the camera out of the rock.
    controls.minDistance = 0.08; controls.maxDistance = 60;
    controls.update();
    const dot = dotTexture();

    // Stars (display backdrop): a steep brightness distribution (most faint, a few bright)
    // and a spread of colour temperatures. Invented — no catalogue is loaded.
    {
        const g = new THREE.BufferGeometry(); const n = 2600;
        const a = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
        let seed = 99; const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const tints = [[0.62, 0.72, 1.0], [0.8, 0.86, 1.0], [1.0, 1.0, 1.0], [1.0, 0.93, 0.8], [1.0, 0.8, 0.6]];
        for (let i = 0; i < n; i++) {
            const u = r() * 2 - 1, t = r() * Math.PI * 2, sn = Math.sqrt(1 - u * u);
            a.set([180 * sn * Math.cos(t), 180 * u, 180 * sn * Math.sin(t)], i * 3);
            const b = Math.pow(r(), 6);                     // most stars faint
            const tint = tints[Math.min(4, Math.floor(r() * r() * 5 + (r() < 0.5 ? 1 : 0)))];
            const k = 0.18 + 0.9 * b;
            col.set([tint[0] * k, tint[1] * k, tint[2] * k], i * 3);
            size[i] = 1.6 + 5.5 * b;
        }
        g.setAttribute('position', new THREE.BufferAttribute(a, 3));
        g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
        g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
        const starMat = new THREE.ShaderMaterial({
            vertexShader: `attribute vec3 aColor; attribute float aSize; varying vec3 vC;
                void main(){ vC = aColor; gl_PointSize = aSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `varying vec3 vC; void main(){ vec2 q = gl_PointCoord * 2.0 - 1.0; float r2 = dot(q, q);
                if (r2 > 1.0) discard; float a = exp(-r2 * 5.0); gl_FragColor = vec4(vC * a, a); }`,
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
        const stars = new THREE.Points(g, starMat); stars.renderOrder = -2; scene.add(stars);
    }
    // The Sun, along +x, at its TRUE apparent size from Mercury (fx.sunLook);
    // the halo around it is display. Scaled every orbit change (setSunlight).
    const SUN_DIST = 120;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: 0xffc98a, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.55 }));
    const corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: 0xfff0d0, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.9 }));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: 0xfffbf0, depthWrite: false }));
    for (const o of [halo, corona, disc]) { o.position.copy(toScene(SUN_DIST, 0, 0)); scene.add(o); }
    disc.renderOrder = -1;
    let sunlight = FX.sunLook(0.387);
    function setSunlight(rAU) {
        sunlight = FX.sunLook(rAU);
        const rDisc = SUN_DIST * Math.tan(sunlight.angRadiusRad);
        disc.scale.setScalar(rDisc);
        corona.scale.setScalar(rDisc * 4.2);
        halo.scale.setScalar(rDisc * 14 * Math.sqrt(sunlight.illum));
        halo.material.opacity = Math.min(0.85, 0.42 * sunlight.illum);
        globeMat.uniforms.u_illum.value = sunlight.illum;
        globeMat.uniforms.u_sunAng.value = sunlight.angRadiusRad;
    }

    // Globe
    const overlayData = new Uint8Array(72 * 90 * 4);
    const overlayTex = new THREE.DataTexture(overlayData, 72, 90, THREE.RGBAFormat);
    overlayTex.magFilter = THREE.LinearFilter; overlayTex.minFilter = THREE.LinearFilter;
    overlayTex.wrapS = THREE.RepeatWrapping; overlayTex.needsUpdate = true;
    const irData = new Uint8Array(72 * 90 * 4);
    const irTex = new THREE.DataTexture(irData, 72, 90, THREE.RGBAFormat);
    irTex.magFilter = THREE.LinearFilter; irTex.minFilter = THREE.LinearFilter;
    irTex.wrapS = THREE.RepeatWrapping; irTex.needsUpdate = true;
    // Impact memory (fx.createImpactMap): every drawn landing, fading by an exact exponential.
    const placeholderTex = (type) => {
        const t = new THREE.DataTexture(type === THREE.HalfFloatType ? new Uint16Array(1) : new Uint8Array(4),
            1, 1, type === THREE.HalfFloatType ? THREE.RedFormat : THREE.RGBAFormat, type);
        t.needsUpdate = true; return t;
    };
    const impacts = FX.createImpactMap();
    const impactData = new Uint8Array(impacts.nLon * impacts.nLat * 4);
    const impactTex = new THREE.DataTexture(impactData, impacts.nLon, impacts.nLat, THREE.RGBAFormat);
    impactTex.magFilter = THREE.LinearFilter; impactTex.minFilter = THREE.LinearFilter;
    impactTex.wrapS = THREE.RepeatWrapping; impactTex.needsUpdate = true;
    let impactLit = 0, impactClock = 0;
    const puSeen = new WeakSet();
    const globeMat = new THREE.ShaderMaterial({
        vertexShader: GLOBE_VS, fragmentShader: GLOBE_FS,
        uniforms: {
            u_overlay: { value: overlayTex }, u_overlayOn: { value: 1 }, u_subsolarLon: { value: 0 },
            u_camMso: { value: new THREE.Vector3() }, u_R: { value: R_MERCURY_KM },
            u_crOcc0: { value: BANDS[0].occ }, u_crOcc1: { value: BANDS[1].occ }, u_crOcc2: { value: BANDS[2].occ },
            u_crOcc3: { value: BANDS[3].occ }, u_crOcc4: { value: BANDS[4].occ }, u_crDetail: { value: 1 },
            u_albedo: { value: FX.MERCURY_PHOTOMETRY.geometricAlbedo }, u_illum: { value: 1 },
            u_gain: { value: FX.MERCURY_DISPLAY.gain }, u_stretch: { value: FX.MERCURY_DISPLAY.stretch },
            u_B0: { value: OPPOSITION.B0 }, u_hOpp: { value: OPPOSITION.h },
            u_irTex: { value: irTex }, u_camIR: { value: 0 },
            u_impact: { value: impactTex }, u_impactOn: { value: 1 },
            u_sunAng: { value: 0.0127 },
            u_real: { value: 0 }, u_exag: { value: 0 },
            u_hor: { value: placeholderTex(THREE.HalfFloatType) }, u_shadowOn: { value: 0 },
            u_dem: { value: placeholderTex(THREE.HalfFloatType) }, u_demSize: { value: new THREE.Vector2(1, 1) },
            u_albTex: { value: placeholderTex(THREE.UnsignedByteType) }, u_albMedian: { value: 0.5 },
            u_insDem: { value: placeholderTex(THREE.HalfFloatType) }, u_insImg: { value: placeholderTex(THREE.UnsignedByteType) },
            u_insRect: { value: new THREE.Vector4(0, 0, 1, 1) }, u_insDemSize: { value: new THREE.Vector2(1, 1) }, u_insOn: { value: 0 },
            u_insHor: { value: placeholderTex(THREE.HalfFloatType) }, u_insHorOn: { value: 0 },
            u_isoTone: { value: FX.IR_ISOTHERMS.map(T => { const t = FX.irTone(T); return t > 0.01 && t < 0.999 ? t : -1; })
                .concat(Array(8).fill(-1)).slice(0, 8) },
        },
        extensions: { derivatives: true },
    });
    // Fine enough that the drawn relief (×5 from far out) is carried by the vertices: 0.75° facets.
    const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 480, 240), globeMat);
    scene.add(globe);

    // ── MESSENGER's ground (surface.js; MERCURY_MESSENGER_PLAN.md M1) ──────────────────
    // The page hands the baked grids over once they have loaded; until then (or if they fail, or
    // with ?surface=stat) the statistical crater pattern is drawn and the page says so.
    const surface = { loaded: false, on: false, exag: 0, dem: null, meta: null };
    function setSurface({ dem, albedoImage, meta }) {
        const t = new THREE.DataTexture(SURF.heightHalfFloats(dem), dem.nx, dem.ny, THREE.RedFormat, THREE.HalfFloatType);
        t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
        t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        const a = new THREE.Texture(albedoImage);
        a.colorSpace = THREE.NoColorSpace; a.wrapS = THREE.RepeatWrapping; a.wrapT = THREE.ClampToEdgeWrapping;
        a.minFilter = THREE.LinearMipmapLinearFilter; a.magFilter = THREE.LinearFilter;
        a.anisotropy = renderer.capabilities.getMaxAnisotropy(); a.needsUpdate = true;
        const u = globeMat.uniforms;
        u.u_dem.value = t; u.u_demSize.value.set(dem.nx, dem.ny);
        u.u_albTex.value = a; u.u_albMedian.value = meta.albedo.median_dn / 255;
        Object.assign(surface, { loaded: true, dem, meta });
        setSurfaceOn(true);
    }
    function setSurfaceOn(on) {
        surface.on = !!on && surface.loaded;
        globeMat.uniforms.u_real.value = surface.on ? 1 : 0;
        syncInset();
    }
    // ── Close-ups (tiles.js; plan M2) ───────────────────────────────────────────────────
    // The page fetches the window's tiles and hands over its grids; the PATCH draws the window on
    // its own mesh (same shaders, same uniforms, define PATCH) and the globe discards the window's
    // core. Shadows stay the 5.3 km grid's.
    const patchMat = new THREE.ShaderMaterial({
        vertexShader: GLOBE_VS, fragmentShader: GLOBE_FS, uniforms: globeMat.uniforms, defines: { PATCH: 1 },
        extensions: { derivatives: true }, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    const patch = new THREE.Mesh(new THREE.BufferGeometry(), patchMat);
    patch.frustumCulled = false; patch.visible = false;
    scene.add(patch);
    const inset = { want: true, plan: null, demTex: null, imgTex: null, horTex: null, horLonSS: null, segs: [0, 0] };
    function patchGeometry(w) {
        const nx = Math.max(8, Math.min(256, w.demW)), ny = Math.max(8, Math.min(256, w.demH));
        const D = Math.PI / 180, pos = new Float32Array((nx + 1) * (ny + 1) * 3), idx = [];
        for (let j = 0; j <= ny; j++) {
            const lat = (w.north - (w.north - w.south) * j / ny) * D, cl = Math.cos(lat), sl = Math.sin(lat);
            for (let i = 0; i <= nx; i++) {
                const lon = (w.west + (w.east - w.west) * i / nx) * D, q = 3 * (j * (nx + 1) + i);
                pos[q] = cl * Math.cos(lon); pos[q + 1] = cl * Math.sin(lon); pos[q + 2] = sl;
            }
        }
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
            const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
            idx.push(a, c, b, b, c, d);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setIndex(idx);
        inset.segs = [nx, ny];
        return g;
    }
    /** Draw a close-up window: w from tiles.planWindow, heights as half floats in KM (demW × demH), LOI DN (imgW × imgH). */
    function setInset(w, demHalf, img) {
        const u = globeMat.uniforms;
        if (inset.demTex) inset.demTex.dispose();
        if (inset.imgTex) inset.imgTex.dispose();
        const t = new THREE.DataTexture(demHalf, w.demW, w.demH, THREE.RedFormat, THREE.HalfFloatType);
        t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        const a = new THREE.DataTexture(img, w.imgW, w.imgH, THREE.RedFormat, THREE.UnsignedByteType);
        a.magFilter = THREE.LinearFilter; a.minFilter = THREE.LinearMipmapLinearFilter; a.generateMipmaps = true;
        a.wrapS = a.wrapT = THREE.ClampToEdgeWrapping; a.unpackAlignment = 1;
        a.anisotropy = renderer.capabilities.getMaxAnisotropy(); a.needsUpdate = true;
        inset.demTex = t; inset.imgTex = a; inset.plan = w;
        u.u_insDem.value = t; u.u_insImg.value = a; u.u_insDemSize.value.set(w.demW, w.demH);
        const D = Math.PI / 180;
        u.u_insRect.value.set(w.west * D, w.north * D, (w.east - w.west) * D, (w.north - w.south) * D);
        patch.geometry.dispose(); patch.geometry = patchGeometry(w);
        setInsetHorizon(null);            // a new window: its shadows are computed afresh
        syncInset();
    }
    /** The window's own horizon toward the Sun (nx × ny rad half floats spanning the window), or null to drop it. */
    function setInsetHorizon(half, nx, ny, lonSSDeg) {
        if (inset.horTex) { inset.horTex.dispose(); inset.horTex = null; }
        inset.horLonSS = null;
        if (half && inset.plan) {
            const t = new THREE.DataTexture(half, nx, ny, THREE.RedFormat, THREE.HalfFloatType);
            t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
            t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
            inset.horTex = t; inset.horLonSS = lonSSDeg;
            globeMat.uniforms.u_insHor.value = t;
        }
        globeMat.uniforms.u_insHorOn.value = inset.horTex ? 1 : 0;
    }
    function clearInset() {
        setInsetHorizon(null);
        if (inset.demTex) inset.demTex.dispose();
        if (inset.imgTex) inset.imgTex.dispose();
        inset.demTex = inset.imgTex = inset.plan = null;
        globeMat.uniforms.u_insDem.value = placeholderTex(THREE.HalfFloatType);
        globeMat.uniforms.u_insImg.value = placeholderTex(THREE.UnsignedByteType);
        syncInset();
    }
    function setInsetOn(on) { inset.want = !!on; syncInset(); }
    function syncInset() {
        const on = inset.want && !!inset.plan && surface.on;
        globeMat.uniforms.u_insOn.value = on ? 1 : 0;
        patch.visible = on;
    }
    // ── Cast shadows (shadow.js; plan M3): the page computes the horizon grid (in the worker)
    // whenever the Sun has moved by half its margin and hands it over here.
    const shadows = { want: true, lonSSDeg: null, tex: null };
    function setShadowHorizon(half, nx, ny, lonSSDeg) {
        if (!shadows.tex || shadows.tex.image.width !== nx || shadows.tex.image.height !== ny) {
            if (shadows.tex) shadows.tex.dispose();
            const t = new THREE.DataTexture(half, nx, ny, THREE.RedFormat, THREE.HalfFloatType);
            t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
            t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
            shadows.tex = t; globeMat.uniforms.u_hor.value = t;
        } else shadows.tex.image.data = half;
        shadows.tex.needsUpdate = true;
        shadows.lonSSDeg = lonSSDeg;
        globeMat.uniforms.u_shadowOn.value = shadows.want ? 1 : 0;
    }
    function setShadowsOn(on) {
        shadows.want = !!on;
        globeMat.uniforms.u_shadowOn.value = shadows.want && shadows.tex ? 1 : 0;
    }

    const shellMat = (color, opacity) => new THREE.ShaderMaterial({
        vertexShader: SHELL_VS, fragmentShader: SHELL_FS, transparent: true, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { u_color: { value: color.clone() }, u_opacity: { value: opacity } },
    });
    const mpMesh = new THREE.Mesh(new THREE.BufferGeometry(), shellMat(COLORS.mp, 0.34));
    const shockMat = new THREE.ShaderMaterial({
        vertexShader: SHOCK_VS, fragmentShader: SHOCK_FS, transparent: true, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { u_perp: { value: COLORS.bs.clone() }, u_par: { value: COLORS.bsPar.clone() }, u_opacity: { value: 0.16 },
            u_imf: { value: new THREE.Vector3() }, u_time: { value: 0 } },
    });
    const bsMesh = new THREE.Mesh(new THREE.BufferGeometry(), shockMat);
    scene.add(mpMesh, bsMesh);

    const lineGroup = new THREE.Group(); scene.add(lineGroup);
    const lineTime = { value: 0 };   // shared by every field-line material
    let lineFlow = true, lineState = { open: 0, closed: 0 };

    // ── Glow points + streaks: one material each, shared by every particle kind ──
    const glowMat = new THREE.ShaderMaterial({ vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { u_pxPerUnit: { value: 600 }, u_maxPx: { value: FX.CLOSE_UP.markerPx }, u_fade: { value: 0 }, u_gain: { value: 1 } } });
    // Sodium atoms are MARKERS: their own material, capped small so up close they stay dots.
    const naMat = glowMat.clone(); naMat.uniforms.u_pxPerUnit = glowMat.uniforms.u_pxPerUnit;
    naMat.uniforms.u_maxPx = { value: FX.CLOSE_UP.atomPx }; naMat.uniforms.u_fade = { value: 0 };
    naMat.uniforms.u_gain = glowMat.uniforms.u_gain;
    function glowPoints(max) {
        const g = new THREE.BufferGeometry();
        const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), size = new Float32Array(max);
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
        g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
        g.setDrawRange(0, 0);
        const pts = new THREE.Points(g, glowMat); pts.frustumCulled = false; scene.add(pts);
        return { pts, pos, col, size, max, set(n) { g.setDrawRange(0, Math.min(n, max));
            for (const k of ['position', 'aColor', 'aSize']) g.attributes[k].needsUpdate = true; } };
    }
    const streakMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    function streaks(max) {
        const g = new THREE.BufferGeometry();
        const pos = new Float32Array(max * 6), col = new Float32Array(max * 6);
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.setDrawRange(0, 0);
        const ls = new THREE.LineSegments(g, streakMat); ls.frustumCulled = false; scene.add(ls);
        return { ls, pos, col, max, set(n) { g.setDrawRange(0, 2 * Math.min(n, max));
            g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true; } };
    }
    // Write one particle: head (bright), tail (black — additive, so it fades to nothing).
    const put = (S, i, hx, hy, hz, tx, ty, tz, c, k) => {
        S.pos[i * 6] = tx; S.pos[i * 6 + 1] = ty; S.pos[i * 6 + 2] = tz;
        S.pos[i * 6 + 3] = hx; S.pos[i * 6 + 4] = hy; S.pos[i * 6 + 5] = hz;
        S.col[i * 6] = S.col[i * 6 + 1] = S.col[i * 6 + 2] = 0;
        S.col[i * 6 + 3] = c.r * k; S.col[i * 6 + 4] = c.g * k; S.col[i * 6 + 5] = c.b * k;
    };
    const dotAt = (G, i, x, y, z, c, k, size) => {
        G.pos[i * 3] = x; G.pos[i * 3 + 1] = y; G.pos[i * 3 + 2] = z;
        G.col[i * 3] = c.r * k; G.col[i * 3 + 1] = c.g * k; G.col[i * 3 + 2] = c.b * k; G.size[i] = size;
    };

    // The sodium haze: a second, wide, coreless pass over the same atoms.
    const hazeMat = new THREE.ShaderMaterial({ vertexShader: GLOW_VS, fragmentShader: HAZE_FS,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { u_pxPerUnit: glowMat.uniforms.u_pxPerUnit, u_maxPx: { value: FX.CLOSE_UP.hazePx }, u_fade: { value: 1 }, u_gain: { value: 1 } } });
    let hazeG = null;
    // Adaptive kernel: narrow near the ground where atoms are dense and the cloud is thin,
    // wide out in the tail where they are sparse (bandwidth grows with altitude — display).
    const HAZE = { sizeMinRM: 0.05, sizePerRM: 0.32, sizeMaxRM: 0.75, gain: 0.12, stride: 2 };
    const hazeSize = (x, y, z) => Math.min(HAZE.sizeMaxRM, HAZE.sizeMinRM + HAZE.sizePerRM * Math.max(0, Math.hypot(x, y, z) - 1));

    // ── Na⁺ pick-up ions (fx.createPickupIons, run by the page) ────────────
    const PU_MAX = FX.PICKUP.max;
    const puG = glowPoints(PU_MAX + 64), puS = streaks(PU_MAX * FX.PICKUP.trail);
    let puState = { live: 0, trailSegs: 0, impacts: 0 };

    // ── Solar wind: streaks moving with fx.windVelocity ─────────────────────
    const WIND_N = 900;
    const windP = new Float32Array(WIND_N * 3);          // MSO R_M
    const windS = streaks(WIND_N), windG = glowPoints(WIND_N);
    let wseed = 7; const wr = () => { wseed = (wseed * 16807) % 2147483647; return wseed / 2147483647; };
    const resetWind = (i, anywhere) => {
        windP[i * 3] = anywhere ? -10 + wr() * 20 : 10;
        windP[i * 3 + 1] = (wr() * 2 - 1) * 6; windP[i * 3 + 2] = (wr() * 2 - 1) * 6;
    };
    for (let i = 0; i < WIND_N; i++) resetWind(i, true);
    let flowGeom = null, compression = 3.5;

    // ── Cusp ions (fx.createCuspRain) and the splashes they throw ───────────
    const ION_N = 360;
    let rain = null, ionKT = 0.3;
    const ionG = glowPoints(ION_N), ionS = streaks(ION_N);
    const ionPrev = new Float32Array(ION_N * 3);
    const splashes = FX.createSplashes({ seed: 9 });
    const splashG = glowPoints(FX.SPLASH.maxAtoms + 64);
    const splashCount = { landings: 0 };

    // ── Sodium atoms (the Monte Carlo's own) ────────────────────────────────
    let naG = null, naS = null, naMode = 'glow', naShadowed = 0, naShown = 0;

    let state = { Rss: 1.3, offset: 0.196, alpha: 0.5, Rbs: 1.9 };
    const layers = { lines: true, mp: true, bs: true, wind: true, ions: true, na: true, overlay: true, terminator: true, paths: true, pickup: true, haze: true, impacts: true, flow: true, craft: true };

    // Terminator ring (x = 0 great circle, just above the ground)
    const termGroup = new THREE.Group(); scene.add(termGroup);
    for (const [side, sgn] of [['dawn', -1], ['dusk', 1]]) {
        const pts = [];
        for (let k = 0; k <= 96; k++) {
            const a = -Math.PI / 2 + Math.PI * k / 96;      // from south pole to north pole
            pts.push(toScene(0, sgn * 1.004 * Math.cos(a), 1.004 * Math.sin(a)));
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        termGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS[side], transparent: true, opacity: 0.9 })));
    }

    // A spacecraft's orbit (plan M6): points already in the stage's frame (spacecraft.js
    // toStageMso), R_M; orange in sunlight, blue in Mercury's shadow, the spacecraft a fixed-size dot.
    const craftGroup = new THREE.Group(); scene.add(craftGroup);
    const craftDotMat = new THREE.PointsMaterial({ color: 0xffffff, size: 9, sizeAttenuation: false, map: dot, transparent: true, depthWrite: false });
    let craftState = null;
    function setCraft(c) {
        for (const o of [...craftGroup.children]) { o.geometry.dispose(); if (o.material !== craftDotMat) o.material.dispose(); craftGroup.remove(o); }
        craftState = c ? { n: c.pts.length, marker: c.marker ? c.marker.slice() : null } : null;
        if (!c || c.pts.length < 2) return;
        const col = { lit: new THREE.Color(0xe76624), dark: new THREE.Color(0x338ced) };
        const pos = [], cols = [];
        for (let i = 0; i + 1 < c.pts.length; i++) {
            const a = toScene(...c.pts[i]), b = toScene(...c.pts[i + 1]);
            const k = c.lit[i] >= 0.5 ? col.lit : col.dark, f = c.past && c.past[i] ? 0.4 : 1;
            pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
            for (let r = 0; r < 2; r++) cols.push(k.r * f, k.g * f, k.b * f);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
        const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 }));
        ls.frustumCulled = false; craftGroup.add(ls);
        if (c.marker) {
            const mg = new THREE.BufferGeometry().setFromPoints([toScene(...c.marker)]);
            const m = new THREE.Points(mg, craftDotMat); m.frustumCulled = false; craftGroup.add(m);
        }
        craftGroup.visible = layers.craft;
    }

    // Particle paths (+ a bead riding each on the path's own clock)
    const pathGroup = new THREE.Group(); scene.add(pathGroup);
    const PATH_COLOR = { na: COLORS.pathNa, naIon: COLORS.pathNaIon, proton: COLORS.pathProton };
    let beadPaths = [], beadClock = 0;
    const beadG = glowPoints(64), beadS = streaks(64 * 10);
    function setPaths(paths) {
        for (const c of [...pathGroup.children]) { c.geometry.dispose(); c.material.dispose(); pathGroup.remove(c); }
        const byKind = {};
        for (const p of paths) {
            const arr = (byKind[p.kind] ||= []);
            const P = p.pts;
            for (let i = 0; i + 1 < P.length; i++) {
                const a = toScene(P[i][0], P[i][1], P[i][2]), b = toScene(P[i + 1][0], P[i + 1][1], P[i + 1][2]);
                arr.push(a.x, a.y, a.z, b.x, b.y, b.z);
            }
        }
        for (const [k, arr] of Object.entries(byKind)) {
            if (!arr.length) continue;
            const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
            pathGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: PATH_COLOR[k], transparent: true,
                opacity: k === 'na' ? 0.45 : k === 'naIon' ? 0.32 : 0.6, depthWrite: false })));
        }
        beadPaths = paths.filter(p => p.ts && p.ts.length === p.pts.length && p.ts[p.ts.length - 1] > 0).slice(0, 64);
        pathGroup.visible = layers.paths;
    }

    function buildShells(Rss, offset, alpha, Rbs) {
        state = { Rss, offset, alpha, Rbs };
        const nT = 70, nP = 72;
        const mk = (rOf, thMax, cx) => {
            const pos = [], idx = [];
            for (let i = 0; i <= nT; i++) {
                const th = thMax * i / nT; const r = rOf(th);
                for (let j = 0; j <= nP; j++) {
                    const ph = 2 * Math.PI * j / nP;
                    const x = cx + r * Math.cos(th), rr = r * Math.sin(th);
                    const v = toScene(x, rr * Math.cos(ph), offset + rr * Math.sin(ph));
                    pos.push(v.x, v.y, v.z);
                }
            }
            for (let i = 0; i < nT; i++) for (let j = 0; j < nP; j++) {
                const a = i * (nP + 1) + j, b = a + nP + 1;
                idx.push(a, b, a + 1, b, b + 1, a + 1);
            }
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            g.setIndex(idx); g.computeVertexNormals();
            return g;
        };
        // Magnetopause to x ≈ −6 R_M down the tail
        let thMax = Math.PI * 0.5;
        while (thMax < Math.PI * 0.97 && offsetX(magnetopauseR(thMax, Rss, alpha), thMax) > -6) thMax += 0.01;
        mpMesh.geometry.dispose(); mpMesh.geometry = mk((th) => magnetopauseR(th, Rss, alpha), thMax, 0);
        const bs = bowShockGeometry(Rbs);
        let tb = Math.PI * 0.3;
        while (tb < Math.PI * 0.9 && bs.focusX + bs.r(tb) * Math.cos(tb) > -6 && bs.r(tb) < 30) tb += 0.01;
        bsMesh.geometry.dispose(); bsMesh.geometry = mk(bs.r, tb, bs.focusX);
    }
    const offsetX = (r, th) => r * Math.cos(th);

    function setFieldLines(lines) {
        for (const c of [...lineGroup.children]) { c.geometry.dispose(); lineGroup.remove(c); }
        const groups = { closed: { p: [], s: [], t: [] }, cusp: { p: [], s: [], t: [] }, lobe: { p: [], s: [], t: [] } };
        for (const l of lines) {
            const pts = l.pts, G = groups[l.kind];
            const arc = FX.arcLengths(pts);
            const tone = (k) => l.B ? FX.fieldLineTone(l.B[k]) : 0.5;
            for (let i = 0; i + 5 < pts.length; i += 3) {
                const k = i / 3;
                const a = toScene(pts[i], pts[i + 1], pts[i + 2]), b = toScene(pts[i + 3], pts[i + 4], pts[i + 5]);
                G.p.push(a.x, a.y, a.z, b.x, b.y, b.z); G.s.push(arc[k], arc[k + 1]); G.t.push(tone(k), tone(k + 1));
            }
        }
        lineState = { open: 0, closed: 0 };
        for (const k of Object.keys(groups)) {
            const G = groups[k];
            if (!G.p.length) continue;
            const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(G.p, 3));
            g.setAttribute('aS', new THREE.Float32BufferAttribute(G.s, 1)); g.setAttribute('aTone', new THREE.Float32BufferAttribute(G.t, 1));
            const m = new THREE.ShaderMaterial({ vertexShader: LINE_VS, fragmentShader: LINE_FS, transparent: true, depthWrite: false,
                uniforms: { u_color: { value: COLORS[k].clone() }, u_opacity: { value: k === 'closed' ? 0.42 : 0.62 },
                    u_flow: { value: k === 'closed' ? 0 : (lineFlow ? 1 : 0) }, u_time: lineTime } });
            const ls = new THREE.LineSegments(g, m); ls.userData.open = k !== 'closed';
            lineGroup.add(ls);
            lineState[k === 'closed' ? 'closed' : 'open'] += G.p.length / 6;
        }
        rain = FX.createCuspRain({ lines: lines.filter(l => l.kind === 'cusp' && l.B).map(l => ({ pts: l.pts, B: l.B, hemi: l.lat >= 0 ? 'N' : 'S' })),
            count: ION_N, seed: 5, kTkeV: ionKT });
        ionPrev.fill(NaN);
    }
    function setIonTemperature(kTkeV) { if (kTkeV > 0) ionKT = kTkeV; }
    function setWindGeometry({ compression: r }) { if (r > 1) compression = r; }
    function setRadiation(accelMs2) { splashes.setRadiation(accelMs2); }

    function setOverlay(rgba) { overlayData.set(rgba); overlayTex.needsUpdate = true; }
    function setSubsolarLon(rad) { globeMat.uniforms.u_subsolarLon.value = rad; }

    /**
     * @param o.heads  MSO R_M Float32Array n·3   @param o.tails  MSO R_M (fx.streakTails)
     * @param o.src    0 sputtered / 1 desorbed   @param o.alive
     * @param o.glow   per-atom photon rate (fx.naGlow) — drawn through fx.glowTone in 'glow' mode
     */
    function setSodium({ heads, tails, src, alive, glow }) {
        const n = src.length;
        if (!naG || naG.max < n) {
            if (naG) { scene.remove(naG.pts); scene.remove(naS.ls); }
            naG = glowPoints(n); naS = streaks(n); naG.pts.material = naMat;
            if (hazeG) scene.remove(hazeG.pts);
            hazeG = glowPoints(Math.ceil(n / HAZE.stride)); hazeG.pts.material = hazeMat; hazeG.pts.renderOrder = 1;
        }
        let nh = 0;
        let shadowed = 0, shown = 0;
        for (let i = 0; i < n; i++) {
            const j = i * 3;
            const hx = heads[j], hy = heads[j + 2], hz = -heads[j + 1];
            const tx = tails[j], ty = tails[j + 2], tz = -tails[j + 1];
            let c, k;
            if (!alive[i]) { c = COLORS.na589; k = 0; }
            else if (naMode === 'glow') { c = COLORS.na589; k = FX.glowTone(glow[i]); if (k === 0) shadowed++; }
            else { c = src[i] === 0 ? COLORS.naSputter : COLORS.naPsd; k = 0.9; }
            if (k > 0) shown++;
            put(naS, i, hx, hy, hz, tx, ty, tz, c, k * 0.4);
            dotAt(naG, i, hx, hy, hz, c, k, 0.055);
            if (i % HAZE.stride === 0) dotAt(hazeG, nh++, hx, hy, hz, c, k * HAZE.gain * HAZE.stride, hazeSize(hx, hy, hz));
        }
        naShadowed = shadowed; naShown = shown;
        naS.set(n); naG.set(n); hazeG.set(nh);
        naG.pts.visible = naS.ls.visible = layers.na;
    }
    function setSodiumMode(m) { naMode = m === 'source' ? 'source' : 'glow'; }

    /** Draw the live Na⁺ (fx.createPickupIons): a head, a fading trail, a flash where one came back down. */
    function setPickupIons(pu) {
        let ng = 0, ns = 0;
        for (const ion of pu.ions) {
            const hx = ion.x[0] / R_MERCURY_KM, hy = ion.x[1] / R_MERCURY_KM, hz = ion.x[2] / R_MERCURY_KM;
            const tr = ion.trail, m = tr.length;
            for (let k = 0; k < m && ns < puS.max; k++) {
                const a = tr[k], b = k + 1 < m ? tr[k + 1] : [hx, hy, hz];
                const w = (k + 1) / m;
                put(puS, ns++, b[0], b[2], -b[1], a[0], a[2], -a[1], COLORS.naIon, 0.25 + 0.85 * w);
            }
            dotAt(puG, ng++, hx, hz, -hy, COLORS.naIon, 1.25, 0.065);
        }
        for (const F of pu.impacts) {
            if (!puSeen.has(F)) { puSeen.add(F); impacts.deposit(F.u, F.EeV / 1000); }
            if (ng >= puG.max) break;
            const life = 1 - F.age / FX.PICKUP.flashLife;
            dotAt(puG, ng++, F.u[0] * 1.004, F.u[2] * 1.004, -F.u[1] * 1.004, COLORS.naIonFlash, life * life * 1.1, 0.1 * (0.5 + 0.5 * life));
        }
        puG.set(ng); puS.set(ns);
        puState = { live: pu.ions.length, trailSegs: ns, impacts: pu.impacts.length };
        puG.pts.visible = puS.ls.visible = layers.pickup;
    }
    /** The 10 µm camera's tone texture (fx.irTexture, 72 × 90, the overlay's layout). */
    function setThermalIR(rgba) { irData.set(rgba); irTex.needsUpdate = true; }
    let camMode = 'visible';
    function setCamera(mode) {
        camMode = mode === 'ir' ? 'ir' : 'visible';
        globeMat.uniforms.u_camIR.value = camMode === 'ir' ? 1 : 0;
        applyVisibility();
    }

    function stepDisplay(dt) {
        lineTime.value += dt; shockMat.uniforms.u_time.value += dt;
        impacts.decay(dt);
        impactClock += dt;
        if (impactClock > 0.1) { impactClock = 0; impactLit = impacts.texture(impactData).lit; impactTex.needsUpdate = true; }
        const bsGeom = bowShockGeometry(state.Rbs);
        flowGeom = { Rss: state.Rss, alpha: state.alpha, offset: state.offset, bs: bsGeom, compression };
        // Wind: speed 1 upstream (display), the shock's own 1/r behind it.
        const WIND_SPEED = 1.7, TAIL = 0.32;
        for (let i = 0; i < WIND_N; i++) {
            const j = i * 3;
            const f = FX.windVelocity([windP[j], windP[j + 1], windP[j + 2]], flowGeom);
            if (f.region === 'inside') { resetWind(i, false); continue; }
            for (let c = 0; c < 3; c++) windP[j + c] += f.v[c] * WIND_SPEED * dt;
            if (windP[j] < -10 || Math.abs(windP[j + 1]) > 8 || Math.abs(windP[j + 2]) > 8) { resetWind(i, false); continue; }
            const sheath = f.region === 'sheath';
            const c = sheath ? COLORS.sheath : COLORS.wind;
            // Brightness ∝ density: the sheath carries r× the upstream density (display tone).
            const k = sheath ? 0.28 * Math.pow(compression, 0.6) : 0.28;
            const x = windP[j], y = windP[j + 1], z = windP[j + 2];
            // Streak length ∝ the local flow speed: short in the slowed sheath.
            put(windS, i, x, z, -y, x - f.v[0] * TAIL, z - f.v[2] * TAIL, -(y - f.v[1] * TAIL), c, k);
            dotAt(windG, i, x, z, -y, c, k * 0.6, 0.035);
        }
        windS.set(WIND_N); windG.set(WIND_N);
        // Cusp ions
        let nIon = 0;
        if (rain && rain.count) {
            const landings = rain.step(dt);
            for (const L of landings) { if (layers.ions) splashes.emit(L.u, L.EkeV); splashCount.landings++; impacts.deposit(L.u, L.EkeV); }
            const P = rain.positions;
            for (let i = 0; i < rain.count; i++) {
                const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
                const up = ionPrev[i * 3] === ionPrev[i * 3] && Math.hypot(x, y, z) > Math.hypot(ionPrev[i * 3], ionPrev[i * 3 + 1], ionPrev[i * 3 + 2]) + 1e-4;
                const c = up ? COLORS.ionUp : COLORS.ion;
                const jump = ionPrev[i * 3] !== ionPrev[i * 3] || Math.hypot(x - ionPrev[i * 3], y - ionPrev[i * 3 + 1], z - ionPrev[i * 3 + 2]) > 0.3;
                const tx = jump ? x : ionPrev[i * 3], ty = jump ? y : ionPrev[i * 3 + 1], tz = jump ? z : ionPrev[i * 3 + 2];
                put(ionS, i, x, z, -y, tx, tz, -ty, c, 0.9);
                dotAt(ionG, i, x, z, -y, c, 0.95, 0.04);
                ionPrev[i * 3] = x; ionPrev[i * 3 + 1] = y; ionPrev[i * 3 + 2] = z;
            }
            nIon = rain.count;
        }
        ionG.set(nIon); ionS.set(nIon);
        // Splashes: ejected sodium on ballistic arcs + a brief flash where the ion landed.
        splashes.step(dt);
        let ns = 0;
        for (const A of splashes.atoms) {
            if (ns >= splashG.max) break;
            const x = A.p[0] / R_MERCURY_KM, y = A.p[1] / R_MERCURY_KM, z = A.p[2] / R_MERCURY_KM;
            const lit = FX.inShadowKm(A.p[0], A.p[1], A.p[2]) ? 0.25 : 1;
            dotAt(splashG, ns++, x, z, -y, COLORS.splash, 0.8 * lit, 0.03);
        }
        for (const F of splashes.flashes) {
            if (ns >= splashG.max) break;
            const life = 1 - F.age / FX.SPLASH.flashLife;
            dotAt(splashG, ns++, F.u[0] * 1.003, F.u[2] * 1.003, -F.u[1] * 1.003, COLORS.flash, life * life, 0.09 * (0.6 + 0.4 * life));
        }
        splashG.set(ns);
        // Beads on the single-particle paths, each kind on its own loop clock.
        beadClock += dt;
        let nb = 0, ns2 = 0;
        for (const p of beadPaths) {
            const dur = p.ts[p.ts.length - 1];
            const loop = FX.BEAD_LOOP_S[p.kind] || 8;
            const t = ((beadClock % loop) / loop) * dur;
            const trail = FX.pathTrail(p, t, 10, dur * 0.06);
            const c = PATH_COLOR[p.kind];
            for (let k = 0; k + 1 < trail.length; k++) {
                const a = trail[k], b = trail[k + 1];
                put(beadS, ns2++, b[0], b[2], -b[1], a[0], a[2], -a[1], c, 0.25 + 0.75 * (k + 1) / trail.length);
            }
            const h = trail[trail.length - 1];
            dotAt(beadG, nb++, h[0], h[2], -h[1], c, 1.1, 0.07);
        }
        beadG.set(nb); beadS.set(ns2);
        applyVisibility();
    }

    function applyVisibility() {
        windS.ls.visible = windG.pts.visible = layers.wind;
        ionG.pts.visible = ionS.ls.visible = splashG.pts.visible = layers.ions && !!rain;
        beadG.pts.visible = beadS.ls.visible = layers.paths;
        if (naG) naG.pts.visible = naS.ls.visible = layers.na;
        const ir = camMode === 'ir';
        // The haze is the 589 nm emission: a 10 µm camera cannot see it (the atoms stay as markers).
        if (hazeG) hazeG.pts.visible = layers.na && layers.haze && naMode === 'glow' && !ir;
        puG.pts.visible = puS.ls.visible = layers.pickup;
        // The 10 µm camera sees no sunlight: the Sun's disc and glare are dimmed behind it.
        halo.visible = corona.visible = !ir;
        // Particle markers are symbols, not 10 µm light: dimmed so they do not saturate on the hot ground.
        glowMat.uniforms.u_gain.value = ir ? FX.CLOSE_UP.irMarkerGain : 1;
    }

    function setLayer(name, on) {
        layers[name] = on;
        lineGroup.visible = layers.lines; craftGroup.visible = layers.craft; mpMesh.visible = layers.mp; bsMesh.visible = layers.bs;
        globeMat.uniforms.u_overlayOn.value = layers.overlay ? 1 : 0;
        globeMat.uniforms.u_impactOn.value = layers.impacts ? 1 : 0;
        lineFlow = layers.flow;
        for (const l of lineGroup.children) l.material.uniforms.u_flow.value = (lineFlow && l.userData.open) ? 1 : 0;
        termGroup.visible = layers.terminator; pathGroup.visible = layers.paths;
        applyVisibility();
    }

    // One-shot flights
    let flight = null;
    controls.addEventListener('start', () => { flight = null; tour = null; });
    const VIEWS = {
        overview: { pos: [2.6, 2.4, 9.8], target: [-1.0, 0, 0] },
        dayside: { pos: [5.5, 1.2, 2.2], target: [0, 0, 0] },
        north: { pos: [0.6, 6.2, 0.4], target: [0, 0, 0] },
        south: { pos: [0.6, -6.2, 0.4], target: [0, 0, 0] },
        tail: { pos: [-2, 4, 17], target: [-5, 0, 0] },
        // Close to the ground (≈ 500–1000 km up): the subsolar region, and each terminator seen
        // from the day side across the finite-disc sunset band. Scene z = −MSO y: dawn is +z.
        subsolar: { pos: [1.42, 0.40, 0.26], target: [1.0, 0.0, -0.06] },
        // Standing over the terminator south of the view and looking north ALONG it, so day and
        // night fall on either side of the screen (looking at it from the day side put it on the horizon).
        dawn: { pos: [0.06, -0.42, 1.36], target: [0.0, 0.1, 1.0] },
        dusk: { pos: [0.06, -0.42, -1.36], target: [0.0, 0.1, -1.0] },
        // From the night side, the Sun just clearing the limb (its true size: the disc
        // is 0.6–0.9° in radius; the planet hides it by ordinary depth testing).
        limb: { pos: [-3.2, 0.06, 1.07], target: [2.0, 0.0, 0.0] },
    };
    let tour = null;
    /** The tour (fx.tourSchedule): from where the camera is now through the named views. Any drag ends it. */
    function startTour() {
        const here = { pos: camera.position.toArray(), target: controls.target.toArray() };
        flight = null;
        tour = { t: 0, sched: FX.tourSchedule([here, ...FX.TOUR.views.map(n => VIEWS[n])]) };
    }
    function setIMF(imf) {
        const v = imf ? toScene(imf.Bx, imf.By, imf.Bz) : new THREE.Vector3();
        shockMat.uniforms.u_imf.value.copy(v);
    }
    function flyTo(name) {
        const v = VIEWS[name]; if (!v) return;
        tour = null;
        flight = { t: 0, from: { pos: camera.position.toArray(), target: controls.target.toArray() }, to: v };
    }

    function resize() {
        const w = host.clientWidth, h = host.clientHeight;
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
        camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
        glowMat.uniforms.u_pxPerUnit.value = renderer.getPixelRatio() * h * 0.5 * camera.projectionMatrix.elements[5];
        if (post) { post.composer.setPixelRatio(renderer.getPixelRatio()); post.composer.setSize(w, h); }
    }
    new ResizeObserver(resize).observe(host); resize();

    // ── Bloom (DISPLAY): a lens's spread of the brightest light. Off on software
    // renderers (fill-rate) unless ?bloom=1; ?bloom=0 turns it off anywhere. The scene is
    // drawn into an sRGB-tagged half-float target so every material writes exactly what it
    // writes to the screen; the high pass is SANITIZED (the launch planner's one copy — a
    // single NaN smeared by the blur turned that page black on real GPUs) and the final
    // copy is raw (no second encode).
    const glName = (() => { try { const gl = renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)); } catch { return ''; } })();
    const software = /swiftshader|llvmpipe|software|basic render/i.test(glName);
    // Crater detail: all five bands on a GPU, the three coarse ones on a software renderer
    // (fill rate); ?craters=1|2 forces either.
    const crParam = new URLSearchParams(location.search).get('craters');
    globeMat.uniforms.u_crDetail.value = crParam === '1' ? 1 : crParam === '2' ? 2 : (software ? 1 : 2);
    const bloomParam = new URLSearchParams(location.search).get('bloom');
    const wantBloom = bloomParam === '1' || (bloomParam !== '0' && !software);
    const BLOOM = { strength: 0.5, radius: 0.5, threshold: 0.92 };
    async function initPost() {
        if (!renderer.capabilities.isWebGL2) return;
        const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { ShaderPass }, { sanitizeBloomInput, SANITIZE_GLSL }] = await Promise.all([
            import('three/addons/postprocessing/EffectComposer.js'), import('three/addons/postprocessing/RenderPass.js'),
            import('three/addons/postprocessing/UnrealBloomPass.js'), import('three/addons/postprocessing/ShaderPass.js'),
            import('../launch-scene-fx.js')]);
        const size = renderer.getDrawingBufferSize(new THREE.Vector2());
        const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
        rt.texture.colorSpace = THREE.SRGBColorSpace;
        const composer = new EffectComposer(renderer, rt);
        composer.renderTarget2.texture.colorSpace = THREE.SRGBColorSpace;
        composer.addPass(new RenderPass(scene, camera));
        const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
        sanitizeBloomInput(bloom);
        composer.addPass(bloom);
        const out = new ShaderPass({
            uniforms: { tDiffuse: { value: null } },
            vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; ${SANITIZE_GLSL}
                void main(){ vec3 c = lpSanitize(texture2D(tDiffuse, vUv).rgb); gl_FragColor = vec4(min(c, vec3(1.0)), 1.0); }`,
        });
        composer.addPass(out);
        post = { composer, bloom, on: true };
        resize();
    }
    if (wantBloom) initPost().catch(() => { post = null; });

    const inv = new THREE.Vector3();
    function render(dt) {
        if (tour) {
            tour.t += Math.min(dt, 0.1);
            const q = FX.tourAt(tour.sched, tour.t);
            camera.position.set(...q.pos); controls.target.set(...q.target);
            if (q.done) tour = null;
        }
        if (flight) {
            flight.t = Math.min(1, flight.t + dt / 1.4);
            const e = flight.t < 0.5 ? 2 * flight.t * flight.t : 1 - Math.pow(-2 * flight.t + 2, 2) / 2;
            // Around the planet, never through it (fx.orbitFlightAt).
            const q = FX.orbitFlightAt(flight.from, flight.to, e);
            camera.position.set(...q.pos); controls.target.set(...q.target);
            if (flight.t >= 1) flight = null;
        }
        controls.update();
        // Ground clearance: whatever moved the camera (a wheel, a pan, the tour), it stays above the rock.
        const cl = FX.clearGround(camera.position.toArray());
        camera.position.set(...cl);
        // Near plane rides the altitude so a camera 25 km up does not clip the ground in front of it.
        const alt = Math.max(0.002, camera.position.length() - 1);
        const near = Math.min(0.01, alt * 0.25);
        if (Math.abs(camera.near - near) > 1e-6) { camera.near = near; camera.updateProjectionMatrix(); }
        inv.copy(camera.position);
        globeMat.uniforms.u_camMso.value.set(inv.x, -inv.z, inv.y);
        surface.exag = surface.on ? SURF.exaggerationAt(camera.position.length()) : 0;
        globeMat.uniforms.u_exag.value = surface.exag;
        if (post && post.on) post.composer.render(dt); else renderer.render(scene, camera);
    }

    setSunlight(0.387);
    return { renderer, scene, camera, controls, buildShells, setFieldLines, setOverlay, setSubsolarLon,
        setSodium, setSodiumMode, setPaths, stepDisplay, setLayer, flyTo, render, layers,
        setSunlight, setIonTemperature, setWindGeometry, setRadiation, setPickupIons, setThermalIR, setCamera,
        setIMF, startTour, setCraft, get craft() { return craftState; },
        /** A point on the drawn bow shock (polar angle th about its focus, azimuth ph about x), scene coords. */
        shockPoint(th, ph) { const g = bowShockGeometry(state.Rbs), r = g.r(th), rho = r * Math.sin(th);
            return toScene(g.focusX + r * Math.cos(th), rho * Math.cos(ph), state.offset + rho * Math.sin(ph)).toArray(); }, get flying() { return !!flight; }, get touring() { return tour ? { t: tour.t, duration: tour.sched.duration } : null; },
        /** Where the view's centre meets the ground, MSO (fx.groundUnderView): exact geometry. */
        groundProbe() {
            const c = camera.position, d = new THREE.Vector3(); camera.getWorldDirection(d);
            const g = FX.groundUnderView([c.x, -c.z, c.y], [d.x, -d.z, d.y]);
            return { ...g, sunAngDeg: sunlight.angRadiusDeg, subsolarLonDeg: globeMat.uniforms.u_subsolarLon.value / Math.PI * 180 };
        },
        setSurface, setSurfaceOn, setShadowHorizon, setShadowsOn, setInset, clearInset, setInsetOn, setInsetHorizon,
        get inset() { return { want: inset.want, drawn: patch.visible, plan: inset.plan, segs: inset.segs.slice(),
            horizon: !!inset.horTex && patch.visible, horizonLonSS: inset.horLonSS }; },
        get shadows() { return { want: shadows.want, drawn: globeMat.uniforms.u_shadowOn.value > 0.5 && surface.on, lonSSDeg: shadows.lonSSDeg }; },
        /** MESSENGER's ground: loaded, drawn, the drawn exaggeration and the grids. */
        get surface() { return { loaded: surface.loaded, on: surface.on, exag: surface.exag, dem: surface.dem, meta: surface.meta }; },
        setBloom(on) { if (post) post.on = !!on; else if (on) initPost().catch(() => {}); },
        get bloomAvailable() { return !!post; }, get software() { return software; },
        get state() { return state; }, get pathCount() { return pathGroup.children.length; },
        /** What the animation is doing, for the page's readout and the browser gate. */
        fx() {
            return { sunlight, naMode, naShadowed, naShown, beads: beadPaths.length,
                rain: rain ? { count: rain.count, stats: rain.stats, lines: rain.lines.map(l => ({ hemi: l.hemi, Btop: l.Btop, Bground: l.Bground })) } : null,
                splashAtoms: splashes.atoms.length, flashes: splashes.flashes.length, landings: splashCount.landings,
                compression, globeIllum: globeMat.uniforms.u_illum.value, pickup: puState, camMode,
                haze: hazeG ? { drawn: hazeG.pts.geometry.drawRange.count, visible: hazeG.pts.visible } : null,
                bloom: post ? post.on : false,
                impacts: { total: impacts.total, count: impacts.count, lit: impactLit, tauS: impacts.tauS },
                lines: { ...lineState, flow: lineFlow }, impactOn: globeMat.uniforms.u_impactOn.value,
                shockImf: shockMat.uniforms.u_imf.value.toArray(), tour: tour ? { t: tour.t, duration: tour.sched.duration } : null };
        } };
}
