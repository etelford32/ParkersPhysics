// js/exoplanet/stage.js — the Exoplanet Simulator's 3D stage (a RENDERER).
//
// It computes no physics: every temperature, surface class, orbit shape,
// habitable-zone edge and colour comes from js/exoplanet/model.js through the
// assessment the page hands it (source-text gated by the node test: no
// Stefan–Boltzmann, no Kepler solve, no greenhouse in here).
//
// TWO VIEWS, ONE SCENE:
//   System — the star at its TRUE radius relative to the orbit (1 unit =
//            1 % of the semi-major axis), the real orbit ellipse, the
//            habitable-zone annuli. The planet is drawn ENLARGED (true size
//            is sub-pixel for almost every system); the factor is printed.
//   Planet — the planet at radius 1, lit from the star's true direction,
//            with the star in the sky at its TRUE angular size as seen from
//            the planet.
// The camera follows the three.js rule used across the site: camera.up is +Y,
// OrbitControls is built ONCE, and a view change is a one-shot flight that the
// controls' 'start' event cancels — the page may start a flight, it may not
// hold the camera.
//
// WHAT IS INVENTED, and disclosed on the page: the geology's SEED (plates,
// plumes — js/exoplanet/geology.js; its heights, units and rivers follow from
// rules there) and the sub-grid roughness drawn on top of it, the cloud swirls, a giant's
// band pattern and its colour family, the rotation rate of a planet that is
// not tidally locked (no exoplanet's day length is known here). What is NOT
// invented: which parts are frozen / temperate / dry / molten (the kernel's
// surface classes) and how hot each part glows (the kernel's temperatures).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { orbitPosition, blackbodyRGB, decodeTemp, HC_OVER_LK_600, glowNormalisation, SURFACE_CLASS_GLSL, TEMP_TEXEL_GLSL, TEMP_RAMP_GLSL, tempRampRange, phaseOfTrueAnomaly, WATER } from './model.js';
import { FROZEN_SHARE_GLSL, solarLongitude, axisDirection } from './seasons.js';
import { UNITS } from './geology.js';
import { STAR_LIMB_GLSL } from './star.js';
import { WEATHER_GLSL } from './weather.js';
import { HABITAT_GLSL } from './habitat.js';

const NOISE_GLSL = /* glsl */ `
vec3 hash3(vec3 p){ p = vec3(dot(p,vec3(127.1,311.7,74.7)), dot(p,vec3(269.5,183.3,246.1)), dot(p,vec3(113.5,271.9,124.6)));
  return -1.0 + 2.0*fract(sin(p)*43758.5453123); }
float gnoise(vec3 p){ vec3 i=floor(p); vec3 f=fract(p); vec3 u=f*f*(3.0-2.0*f);
  return mix(mix(mix(dot(hash3(i+vec3(0,0,0)),f-vec3(0,0,0)),dot(hash3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),
                 mix(dot(hash3(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(hash3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
             mix(mix(dot(hash3(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(hash3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),
                 mix(dot(hash3(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(hash3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z); }
float fbm(vec3 p){ float a=0.5, s=0.0; for(int i=0;i<6;i++){ s+=a*gnoise(p); p*=2.03; a*=0.5; } return s; }
`;

// Temperature decode (the kernel's OWN generated decoder: 16-bit log, high
// byte in R, low byte in B — an 8-bit decode here staircases the ice edge)
// and blackbody glow.
const TEMP_GLSL = /* glsl */ `
${TEMP_TEXEL_GLSL}
// Thermal glow ON THE SAME EXPOSURE as reflected starlight: Planck at 600 nm
// over the starlight's own 600 nm radiance at this distance (uGlowNorm, from
// the kernel). The glow's HUE is a display ramp from deep red to orange-white.
uniform float uGlowNorm;
float glowAmount(float T){ return uGlowNorm / (exp(${HC_OVER_LK_600.toFixed(3)} / max(T, 30.0)) - 1.0); }
vec3 glowColour(float T){ return mix(vec3(1.0,0.10,0.01), vec3(1.0,0.72,0.42), clamp((T-900.0)/2500.0,0.0,1.0)); }
`;

const PLANET_VS = /* glsl */ `
varying vec2 vUv; varying vec3 vLocal; varying vec3 vNormalW; varying vec3 vPosW;
varying vec3 vEastW; varying vec3 vNorthW;
void main(){
  vUv = uv; vLocal = position;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  // the local east (direction of increasing texture u) and north, in world space, for the hillshade
  vec3 q = normalize(position);
  vec3 e = normalize(vec3(q.z, 0.0, -q.x) + vec3(1e-5, 0.0, 0.0));
  vEastW = normalize(mat3(modelMatrix) * e);
  vNorthW = normalize(mat3(modelMatrix) * cross(q, e));
  vec4 w = modelMatrix * vec4(position,1.0); vPosW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// Geologic unit colours: geology.js UNITS (one table — name and colour together).
const UNIT_COLOURS = UNITS.map(u => u.colour);

const PLANET_FS = /* glsl */ `
uniform sampler2D uTemp; uniform vec3 uStarPos; uniform vec3 uStarColour; uniform float uMode;
uniform float uSea; uniform float uSeed; uniform vec3 uGiantA; uniform vec3 uGiantB; uniform float uTime;
uniform float uWaterOn;
uniform sampler2D uElev; uniform sampler2D uGeo; uniform sampler2D uRiver;
uniform float uHasGeo; uniform float uSeaOn; uniform vec2 uTexel; uniform float uRelief; uniform float uRadiusKm;
uniform vec3 uUnitCol[${UNIT_COLOURS.length}]; uniform float uBoilK;
// the year (seasons.js): the anomaly's four coefficients per texel, and (cos λ, sin λ, cos 2λ, sin 2λ)
uniform sampler2D uSeason; uniform vec4 uSeasonCS; uniform float uSeasonOn; uniform float uSeasonHas;
// the temperature map (model.js TEMP_RAMP): 1 = on; (lo, white point, hi) in K; isotherm spacing in K
uniform float uView; uniform vec3 uRamp; uniform float uIsoStep;
// the weather (weather.js): (rain, its two seasonal terms, aridity) per texel; (zone, wind u, wind v, cyclone)
uniform sampler2D uWx; uniform sampler2D uWxK; uniform float uWxHas;
uniform sampler2D uHab; uniform sampler2D uHabK; uniform float uHabHas;
uniform sampler2D uVeg; uniform float uVegOn; uniform vec3 uVegCol;
varying vec2 vUv; varying vec3 vLocal; varying vec3 vNormalW; varying vec3 vPosW;
varying vec3 vEastW; varying vec3 vNorthW;
${NOISE_GLSL}
${TEMP_GLSL}
${SURFACE_CLASS_GLSL}
${FROZEN_SHARE_GLSL}
${TEMP_RAMP_GLSL}
${WEATHER_GLSL}
${HABITAT_GLSL}
vec3 unitColour(float u){ vec3 c = uUnitCol[0]; for (int i = 1; i < ${UNIT_COLOURS.length}; i++) { if (abs(u - float(i)) < 0.5) c = uUnitCol[i]; } return c; }
float elevAt(vec2 k){ return texture2D(uElev, k).r; }
void main(){
  vec2 uvk = vec2(vUv.x, 1.0 - vUv.y);                    // kernel row 0 = north; sphere v = 1 at the north pole
  vec4 t = texture2D(uTemp, uvk);
  float T = decodeTexelT(t);
  // THE YEAR: the kernel's seasonal anomaly about that annual mean, at the
  // solar longitude the planet stands at on its drawn orbit. Tmean is kept:
  // in the year-average view the snow shown is the SHARE OF THE YEAR a place
  // spends frozen (seasons.js frozenShare), not a line.
  float Tmean = T;
  vec4 sc = uSeasonHas > 0.5 ? texture2D(uSeason, uvk) : vec4(0.0);
  float swing = length(sc.rg) + length(sc.ba);
  if (uSeasonOn > 0.5) T = max(T + dot(sc, uSeasonCS), 3.0);
  vec4 wx = uWxHas > 0.5 ? texture2D(uWx, uvk) : vec4(0.0, 0.0, 0.0, 1.0);
  float rainNow = rainAt(wx, uSeasonOn > 0.5 ? uSeasonCS : vec4(0.0));
  float ed = 1.0; float coastE = 1.0; float hasCoast = 0.0;
  vec3 q = normalize(vLocal);
  vec3 L = normalize(uStarPos - vPosW);
  vec3 N = normalize(vNormalW);
  vec3 p = q * 2.2 + vec3(uSeed);
  float h = fbm(p);
  float cls = floor(t.g * 255.0 / 40.0 + 0.5);
  vec3 base; float wet = 0.0; float glint = 0.0;
  if (uMode > 0.5) {
    // giant: latitude bands with turbulence (pattern invented, colour family from the kernel's temperature class)
    float lat = q.y;
    float b = sin(lat * 18.0 + fbm(p * vec3(1.0, 6.0, 1.0) + vec3(uTime*0.02,0.0,0.0)) * 3.0);
    base = mix(uGiantA, uGiantB, 0.5 + 0.5 * b);
  } else if (uHasGeo > 0.5) {
    // THE GEOLOGY: class and unit are NEAREST lookups (a class is a category —
    // interpolating it invents a regime between two), dithered by a little
    // noise so cell edges are not squares; the height is LINEAR.
    vec2 jit = vec2(gnoise(q * 31.0 + vec3(uSeed)), gnoise(q * 31.0 + vec3(uSeed + 19.0))) * uTexel * 1.4;
    vec4 geo = texture2D(uGeo, uvk + jit);
    cls = surfaceClassGL(T, uBoilK);                        // the kernel's classifier on the interpolated temperature
    float unit = floor(geo.g * 255.0 / 16.0 + 0.5);
    float flags = floor(geo.b * 255.0 + 0.5);
    float e = elevAt(uvk);
    h = fbm(q * 28.0 + vec3(uSeed));                         // sub-grid roughness: INVENTED, ±~0.2 km
    ed = e + 0.18 * h; coastE = e; hasCoast = uSeaOn;
    // hillshade from the kernel's heights (exaggerated ×uRelief, disclosed);
    // over the sea the surface is the water's, so a coast casts no shadow
    float lo = uSeaOn > 0.5 ? 0.0 : -1e4;
    float ex = max(elevAt(uvk + vec2(uTexel.x, 0.0)), lo) - max(elevAt(uvk - vec2(uTexel.x, 0.0)), lo);
    float ey = max(elevAt(uvk - vec2(0.0, uTexel.y)), lo) - max(elevAt(uvk + vec2(0.0, uTexel.y)), lo);
    float lat = asin(clamp(q.y, -1.0, 1.0));
    float dx = 2.0 * uTexel.x * 6.2831853 * uRadiusKm * max(cos(lat), 0.05);
    float dy = 2.0 * uTexel.y * 3.1415927 * uRadiusKm;
    vec2 grad = vec2(ex / dx, ey / dy) * uRelief;
    bool sea = uSeaOn > 0.5 && ed < 0.0 && cls < 1.5;
    if (!sea) N = normalize(N - grad.x * vEastW - grad.y * vNorthW);
    vec3 rock = unitColour(unit) * (0.92 + 0.16 * fbm(q * 11.0 + vec3(uSeed + 3.0)));
    rock = mix(rock * 0.92, rock * 1.08, smoothstep(-0.5, 1.5, ed));                 // lowland darker, upland lighter
    rock = mix(rock, vec3(0.58, 0.56, 0.54), smoothstep(2.0, 6.0, ed) * 0.5);       // high ground: fresher, greyer rock
    // the freeze line, antialiased over about a pixel of temperature change
    float fw = max(fwidth(T) * 1.5, 0.25);
    float fz = uWaterOn > 0.5 ? smoothstep(${WATER.freezeK.toFixed(2)} + fw, ${WATER.freezeK.toFixed(2)} - fw, T) : 0.0;
    if (uWaterOn > 0.5 && uSeasonOn < 0.5 && swing > 0.5) fz = frozenShare(Tmean, swing, ${WATER.freezeK.toFixed(2)});
    // partial snow is PATCHY, not a grey wash: the share of ground covered follows fz (pattern invented)
    float snowPatch = 0.5 + 0.5 * clamp(fbm(q * 46.0 + vec3(uSeed + 7.0)) * 2.2, -1.0, 1.0);
    float snowCover = smoothstep(snowPatch - 0.14, snowPatch + 0.14, fz * 1.28 - 0.14);
    // THE GROUND'S TONE FOLLOWS ITS TEMPERATURE (a display tint on the unit's own
    // colour, disclosed — no vegetation is drawn): frost-pale below freezing,
    // dark and damp in the cool belts, ochre where it is warm, bleached sand
    // where it is hot. The temperature is the kernel's; the palette is not physics.
    float tc = T - ${WATER.freezeK.toFixed(2)};
    float lum = dot(rock, vec3(0.30, 0.59, 0.11));
    vec3 cold = mix(rock, vec3(lum), 0.65) * vec3(1.06, 1.10, 1.18);
    vec3 cool = mix(rock, vec3(lum), 0.25) * vec3(0.74, 0.76, 0.74);
    vec3 mild = rock * vec3(1.00, 0.96, 0.84);
    vec3 warm = rock * vec3(1.24, 1.02, 0.72);
    vec3 hot  = rock * vec3(1.42, 1.16, 0.84);
    vec3 toned = mix(cold, cool, smoothstep(-22.0, 2.0, tc));
    toned = mix(toned, mild, smoothstep(2.0, 14.0, tc));
    toned = mix(toned, warm, smoothstep(14.0, 30.0, tc));
    toned = mix(toned, hot, smoothstep(30.0, 55.0, tc));
    rock = toned;
    // THE GROUND'S TONE ALSO FOLLOWS ITS RAIN (weather.js aridity = rain ÷
    // potential evaporation; display tint, no vegetation): damp and dark where
    // it is wet, bleached and sandy where it is arid. And snow needs snowfall:
    // frozen ground with almost no rain stays bare (a frozen desert).
    float snowAvail = 1.0;
    if (uWxHas > 0.5 && uWaterOn > 0.5) {
      float dry = 1.0 - smoothstep(0.12, 0.65, wx.a);
      float thawed = smoothstep(-6.0, 8.0, tc);
      vec3 damp = rock * vec3(0.66, 0.72, 0.68);
      vec3 sand = mix(rock, vec3(0.86, 0.72, 0.50), 0.55) * (0.94 + 0.12 * fbm(q * 60.0 + vec3(uSeed + 11.0)));
      rock = mix(rock, mix(damp, sand, dry), thawed * 0.85);
      snowAvail = mix(0.10, 1.0, smoothstep(0.008, 0.06, wx.r));
    }
    if (uVegOn > 0.5) {
      // A WHAT-IF, drawn only when the reader switches it on (biomes.js): how
      // much of the ground foliage would cover is the kernel's productivity;
      // its colour is a guess from the star's light; that it thins in the
      // cold and the dry season is display.
      float cover = texture2D(uVeg, uvk).r;
      float leaf = smoothstep(-2.0, 8.0, tc);
      if (uWxHas > 0.5) leaf *= mix(0.45, 1.0, clamp(rainNow / max(wx.r, 1e-4), 0.0, 1.0));
      vec3 leafCol = uVegCol * (0.80 + 0.40 * (0.5 + 0.5 * fbm(q * 38.0 + vec3(uSeed + 17.0))));
      rock = mix(rock, leafCol, clamp(cover * leaf, 0.0, 1.0));
    }
    vec3 snow = mix(vec3(0.86,0.9,0.95), vec3(0.97,0.98,1.0), h*0.5+0.5);
    if (sea) {
      float d = max(-ed, 0.0);
      vec3 water = mix(vec3(0.12,0.36,0.46), vec3(0.015,0.06,0.18), smoothstep(0.0, 1.0, sqrt(d / 2.5)));
      vec3 ice = mix(vec3(0.84,0.89,0.95), vec3(0.93,0.96,1.0), h*0.5+0.5);
      // sea ice for part of the year is drawn as PACK ice (patches), not a haze over the water
      float iceCover = mix(fz, snowCover, step(0.02, fz) * step(fz, 0.98));
      base = mix(water, ice, iceCover);
      glint = 1.0 - iceCover;
    } else if (cls < 1.5 && uWaterOn > 0.5) {
      float river = texture2D(uRiver, uvk).a * (1.0 - fz);
      if (mod(floor(flags / 4.0), 2.0) > 0.5) river = 1.0 - fz;                  // a lake
      base = mix(mix(rock, vec3(0.08, 0.24, 0.36), river), snow, snowCover * snowAvail);
      wet = river;
    } else if (cls < 1.5) {
      base = rock * 1.05;                                                           // cold or mild bare rock, no water
    } else if (cls < 2.5) {
      base = mix(rock, vec3(0.80, 0.63, 0.44), 0.55);
    } else if (cls < 3.5) {
      base = rock * 0.5;
    } else {
      base = mix(vec3(0.08,0.05,0.04), vec3(0.2,0.1,0.06), h*0.5+0.5);
    }
  } else if (cls < 0.5) {                     // frozen
    base = uWaterOn > 0.5 ? mix(vec3(0.82,0.88,0.95), vec3(0.95,0.97,1.0), h*0.5+0.5) : mix(vec3(0.42,0.42,0.45), vec3(0.6,0.6,0.62), h*0.5+0.5);
  } else if (cls < 1.5) {                     // temperate: sea below the (invented) sea level, bare rock above
    vec3 land = mix(vec3(0.38,0.31,0.24), vec3(0.62,0.54,0.42), h*0.5+0.5);
    vec3 sea = mix(vec3(0.02,0.08,0.22), vec3(0.04,0.16,0.34), h*0.5+0.5);
    base = h < uSea ? sea : land;
  } else if (cls < 2.5) {                     // dry
    base = mix(vec3(0.55,0.38,0.24), vec3(0.78,0.6,0.42), h*0.5+0.5);
  } else if (cls < 3.5) {                     // hot rock
    base = mix(vec3(0.16,0.13,0.12), vec3(0.32,0.26,0.22), h*0.5+0.5);
  } else {                                    // molten
    base = mix(vec3(0.08,0.05,0.04), vec3(0.2,0.1,0.06), h*0.5+0.5);
  }
  base = pow(base, vec3(2.2));               // the picks above are sRGB; light adds in linear
  float mu = dot(N, L);
  if (uView > 2.5 && uMode < 0.5) {
    // THE HABITAT MAP: the share of the year a place is thawed and moist
    // (sea: not frozen over), through the kernel's own colour rule. The share
    // is read smoothly; what shuts a place and whether it is sea, per cell.
    vec4 hk = texture2D(uHabK, uvk);
    vec3 hc = habitatColour(texture2D(uHab, uvk).r, floor(hk.g * 255.0 + 0.5), hk.b, hk.r < 0.002 ? 1.0 : 0.0, hk.a);
    if (hasCoast > 0.5) {
      float dC = abs(coastE) / max(fwidth(coastE), 1e-6);
      hc = mix(hc, vec3(0.02, 0.03, 0.05), (1.0 - smoothstep(0.3, 1.2, dC)) * 0.8);
    }
    gl_FragColor = vec4(pow(hc, vec3(2.2)) * (0.55 + 0.45 * max(mu, 0.0)), 1.0);
    #include <colorspace_fragment>
    return;
  }
  if (uView > 1.5 && uMode < 0.5) {
    // THE RAIN MAP: the kernel's rain through the kernel's ramp, a dark line
    // on the coast, and a speckle that drifts DOWN the kernel's surface wind
    // (the speckle is display; its direction is not).
    vec3 rc = rainRamp(rainRampU(rainNow));
    vec2 wv = (texture2D(uWxK, uvk).gb * 255.0 - 128.0) / 127.0;
    vec3 E3 = normalize(vec3(q.z, 0.0, -q.x) + vec3(1e-6, 0.0, 0.0));
    vec3 W3 = wv.x * E3 + wv.y * cross(q, E3);
    float ph = fract(uTime * 0.22); float ph2 = fract(ph + 0.5);
    float n1 = gnoise((q - W3 * 0.07 * ph) * 64.0 + vec3(uSeed));
    float n2 = gnoise((q - W3 * 0.07 * ph2) * 64.0 + vec3(uSeed + 13.0));
    rc *= 1.0 + 0.30 * mix(n1, n2, abs(1.0 - 2.0 * ph)) * step(0.05, length(wv));
    if (hasCoast > 0.5) {
      float dC = abs(coastE) / max(fwidth(coastE), 1e-6);
      rc = mix(rc, vec3(0.02, 0.03, 0.05), (1.0 - smoothstep(0.3, 1.2, dC)) * 0.8);
    }
    gl_FragColor = vec4(pow(rc, vec3(2.2)) * (0.50 + 0.50 * max(mu, 0.0)), 1.0);
    #include <colorspace_fragment>
    return;
  }
  if (uView > 0.5 && uMode < 0.5) {
    // THE TEMPERATURE MAP: the kernel's temperature through the kernel's ramp,
    // with isotherms, the freezing line (white) and the coast (dark). Lit only
    // enough to show the relief and where the day is; nothing glows.
    vec3 rc = tempRamp(tempRampU(T, uRamp.x, uRamp.y, uRamp.z));
    float iso = T / uIsoStep;
    float dI = abs(fract(iso - 0.5) - 0.5) / max(fwidth(iso), 1e-6);
    rc = mix(rc, rc * 0.42, (1.0 - smoothstep(0.5, 1.5, dI)) * 0.65);
    if (uWaterOn > 0.5) {
      float dF = abs(T - ${WATER.freezeK.toFixed(2)}) / max(fwidth(T), 1e-6);
      rc = mix(rc, vec3(1.0), (1.0 - smoothstep(0.9, 2.2, dF)) * 0.95);
    }
    if (hasCoast > 0.5) {
      float dC = abs(coastE) / max(fwidth(coastE), 1e-6);
      rc = mix(rc, vec3(0.02, 0.03, 0.05), (1.0 - smoothstep(0.3, 1.2, dC)) * 0.7);
    }
    gl_FragColor = vec4(pow(rc, vec3(2.2)) * (0.50 + 0.50 * max(mu, 0.0)), 1.0);
    #include <colorspace_fragment>
    return;
  }
  vec3 lit = base * uStarColour * max(mu, 0.0) + base * 0.015;
  if (glint + wet > 0.0) {                    // sunlight off open water (display highlight)
    vec3 V = normalize(cameraPosition - vPosW);
    float sp = pow(max(dot(reflect(-L, N), V), 0.0), 120.0) * step(0.0, mu);
    lit += uStarColour * sp * 0.3 * max(glint, wet);
  }
  // thermal emission: the kernel's temperature, drawn as glow
  float g = glowAmount(T);
  if (cls > 3.5 && uMode < 0.5) g *= 0.6 + 0.8 * smoothstep(0.05, -0.15, h);   // crust cracks over the melt
  vec3 col = lit + glowColour(T) * g;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

// Analytic atmosphere shell: the fragment reconstructs its sightline and
// integrates a uniform-density shell from the impact parameter (never a
// power-of-rim term on a back face, which is identically 1 there).
const ATMO_FS = /* glsl */ `
uniform vec3 uCentre; uniform float uR; uniform float uH; uniform vec3 uStarPos; uniform vec3 uTint; uniform float uDensity;
varying vec3 vPosW;
void main(){
  vec3 ro = cameraPosition; vec3 rd = normalize(vPosW - cameraPosition);
  vec3 oc = uCentre - ro; float tca = dot(oc, rd);
  float b2 = dot(oc, oc) - tca*tca; float Rs = uR + uH;
  if (b2 > Rs*Rs) discard;
  float half_s = sqrt(Rs*Rs - b2);
  float t0 = tca - half_s; float t1 = tca + half_s;
  if (b2 < uR*uR) t1 = tca - sqrt(uR*uR - b2);   // stop at the ground
  float len = max(t1 - max(t0, 0.0), 0.0) / uH;
  vec3 mid = ro + rd * (0.5 * (max(t0,0.0) + t1));
  vec3 n = normalize(mid - uCentre);
  float sun = smoothstep(-0.25, 0.35, dot(n, normalize(uStarPos - mid)));
  float a = (1.0 - exp(-len * uDensity)) * sun;
  gl_FragColor = vec4(uTint * a, a);
  #include <colorspace_fragment>
}`;
const ATMO_VS = /* glsl */ `varying vec3 vPosW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vPosW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;

const CLOUD_FS = /* glsl */ `
uniform vec3 uStarPos; uniform float uCover; uniform float uTime; uniform float uSeed; uniform vec3 uTint;
// with a weather field the cover FOLLOWS THE MODELLED RAIN (weather.js cloudCover, a display mapping); the swirl stays invented
uniform sampler2D uWx; uniform float uWxHas; uniform vec4 uSeasonCS;
varying vec3 vLocal; varying vec3 vNormalW; varying vec3 vPosW; varying vec2 vUv;
${NOISE_GLSL}
${WEATHER_GLSL}
void main(){
  vec3 q = normalize(vLocal);
  float n = fbm(q * 3.0 + vec3(uSeed + 7.0, uTime * 0.01, 0.0)) * 0.5 + 0.5;
  float cover = uCover;
  if (uWxHas > 0.5) {
    n = clamp(0.5 + 1.25 * (0.55 * fbm(q * 3.0 + vec3(uSeed + 7.0, uTime * 0.01, 0.0)) + 0.45 * fbm(q * 11.0 + vec3(uSeed + 3.0, uTime * 0.02, 1.7))), 0.0, 1.0);
    vec2 uvk = vec2(vUv.x, 1.0 - vUv.y); vec2 d = vec2(2.0 / 360.0, 2.0 / 180.0);
    // a weather system is wider than one cell of the rain field: average a few cells, and cap a mountain's spike
    float pr = 0.0;
    pr += min(rainAt(texture2D(uWx, uvk), uSeasonCS), 2.5) * 0.4;
    pr += min(rainAt(texture2D(uWx, uvk + vec2(d.x, 0.0)), uSeasonCS), 2.5) * 0.15;
    pr += min(rainAt(texture2D(uWx, uvk - vec2(d.x, 0.0)), uSeasonCS), 2.5) * 0.15;
    pr += min(rainAt(texture2D(uWx, uvk + vec2(0.0, d.y)), uSeasonCS), 2.5) * 0.15;
    pr += min(rainAt(texture2D(uWx, uvk - vec2(0.0, d.y)), uSeasonCS), 2.5) * 0.15;
    cover = cloudCover(pr);
  }
  float a = uCover >= 0.99 ? 1.0 : smoothstep(1.0 - cover, 1.0 - cover + (uWxHas > 0.5 ? 0.26 : 0.18), n);
  float mu = dot(normalize(vNormalW), normalize(uStarPos - vPosW));
  vec3 tint = pow(uTint, vec3(2.2));
  vec3 c = tint * max(mu, 0.0) + tint * 0.01;
  gl_FragColor = vec4(c * a, a * 0.92);
  #include <colorspace_fragment>
}`;

// The star's surface: limb darkening is star.js's grey-atmosphere law per
// colour channel at THIS star's temperature (STAR_LIMB_GLSL, generated from
// sun-disc.js's constants — never retype it here), and the spots are star.js
// starLook's DISPLAY level (invented pattern, latitudes ±10–40°), turning
// with the mesh at the kernel's spin period. uSpots < 0 ⇒ no spots drawn.
const STAR_FS = /* glsl */ `
uniform vec3 uColour; uniform float uTeff; uniform float uSpots; uniform float uSeed;
varying vec3 vNormalW; varying vec3 vPosW; varying vec3 vLocal;
${NOISE_GLSL}
${STAR_LIMB_GLSL}
void main(){
  float mu = max(dot(normalize(vNormalW), normalize(cameraPosition - vPosW)), 0.0);
  vec3 col = uColour * limbRGB(mu, uTeff);
  if (uSpots >= 0.0) {
    vec3 q = normalize(vLocal);
    float lat = abs(q.y);
    float belt = smoothstep(0.12, 0.2, lat) * (1.0 - smoothstep(0.55, 0.7, lat));
    float n = fbm(q * 7.0 + vec3(uSeed)) * 0.5 + 0.5;
    float th = 0.68 - 0.16 * uSpots;
    float umbra = smoothstep(th, th + 0.03, n) * belt;
    float pen = smoothstep(th - 0.05, th, n) * belt;
    col *= 1.0 - 0.35 * pen - 0.5 * umbra;
  }
  gl_FragColor = vec4(col, 1.0);           // centre at the colour pick: a brighter gain clipped the limb law and the spots white
  #include <colorspace_fragment>
}`;

function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.2, 'rgba(255,255,255,0.35)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.06)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function starfield(n = 2500, R = 4000) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let s = 12345; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
        pos.set([R * r * Math.cos(th), R * u, R * r * Math.sin(th)], i * 3);
        const b = 0.35 + 0.65 * rnd() ** 3;
        col.set([b, b, b * (0.9 + 0.2 * rnd())], i * 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false });
    return new THREE.Points(g, m);
}

const GIANT_PALETTES = [
    // [maxTeqK, bandA, bandB] — Sudarsky-style families; ILLUSTRATIVE colours.
    [90, [0.42, 0.62, 0.78], [0.62, 0.8, 0.88]],     // cold, methane-blue (ice-giant look)
    [180, [0.76, 0.64, 0.48], [0.93, 0.87, 0.76]],   // ammonia clouds (Jupiter-like)
    [400, [0.86, 0.86, 0.9], [0.96, 0.96, 0.98]],    // water clouds, bright
    [900, [0.12, 0.25, 0.55], [0.22, 0.38, 0.7]],    // cloudless, Rayleigh-blue
    [1500, [0.08, 0.11, 0.24], [0.16, 0.22, 0.4]],    // alkali-absorbing, dark (HD 189733 b reads deep blue)
    [1e9, [0.32, 0.18, 0.12], [0.5, 0.3, 0.2]],      // silicate clouds, glowing nightside
];
export function giantPalette(teqK) { return GIANT_PALETTES.find(p => teqK <= p[0]); }

const HAZE_TINTS = {
    rayleigh: [0.35, 0.6, 1.0], dust: [0.85, 0.55, 0.35], sulfur: [0.95, 0.85, 0.55], hydrogen: [0.7, 0.8, 1.0],
    steam: [0.9, 0.93, 0.98],   // a runaway greenhouse's steam air (history frames only)
};

export class ExoStage {
    constructor(host) {
        this.host = host;
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.appendChild(this.renderer.domElement);
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x02040a);
        this.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 20000);
        this.camera.up.set(0, 1, 0);
        this.camera.position.set(0, 120, 260);
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.addEventListener('start', () => { this.flight = null; });
        this.stars = starfield();
        this.scene.add(this.stars);

        this.system = new THREE.Group();
        this.scene.add(this.system);
        this.glowTex = glowTexture();

        // star
        this.starMat = new THREE.ShaderMaterial({ uniforms: { uColour: { value: new THREE.Color(1, 1, 1) }, uTeff: { value: 5772 }, uSpots: { value: -1 }, uSeed: { value: 0 } }, vertexShader: PLANET_VS, fragmentShader: STAR_FS });
        this.star = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), this.starMat);
        this.system.add(this.star);
        this.starGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        this.system.add(this.starGlow);

        // planet (shared materials; one mesh)
        this.tempTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
        this.elevTex = this.geoTex = this.riverTex = null;
        this.riverCanvas = document.createElement('canvas');
        this.riverCanvas.width = 2048; this.riverCanvas.height = 1024;
        this.planetMat = new THREE.ShaderMaterial({
            uniforms: {
                uTemp: { value: this.tempTex }, uStarPos: { value: new THREE.Vector3() }, uStarColour: { value: new THREE.Color(1, 1, 1) },
                uMode: { value: 0 }, uSea: { value: -2 }, uSeed: { value: 0 }, uGiantA: { value: new THREE.Color() }, uGiantB: { value: new THREE.Color() },
                uTime: { value: 0 }, uWaterOn: { value: 0 }, uGlowNorm: { value: 0 },
                uElev: { value: null }, uGeo: { value: null }, uRiver: { value: null },
                uHasGeo: { value: 0 }, uSeaOn: { value: 0 }, uTexel: { value: new THREE.Vector2(1, 1) }, uRelief: { value: 12 }, uRadiusKm: { value: 6371 },
                uUnitCol: { value: UNIT_COLOURS.map(c => new THREE.Vector3(...c)) }, uBoilK: { value: -1 },
                uWx: { value: null }, uWxK: { value: null }, uWxHas: { value: 0 },
                uHab: { value: null }, uHabK: { value: null }, uHabHas: { value: 0 },
                uVeg: { value: null }, uVegOn: { value: 0 }, uVegCol: { value: new THREE.Vector3(0.18, 0.35, 0.13) },
                uSeason: { value: null }, uSeasonCS: { value: new THREE.Vector4(1, 0, 1, 0) }, uSeasonOn: { value: 0 }, uSeasonHas: { value: 0 },
                uView: { value: 0 }, uRamp: { value: new THREE.Vector3(200, WATER.freezeK, 320) }, uIsoStep: { value: 10 },
            },
            vertexShader: PLANET_VS, fragmentShader: PLANET_FS,
        });
        this.planet = new THREE.Group();
        this.planetMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), this.planetMat);
        this.planet.add(this.planetMesh);
        this.cloudMat = new THREE.ShaderMaterial({
            uniforms: { uStarPos: { value: new THREE.Vector3() }, uCover: { value: 0 }, uTime: { value: 0 }, uSeed: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
                uWx: { value: null }, uWxHas: { value: 0 }, uSeasonCS: { value: new THREE.Vector4(1, 0, 1, 0) } },
            vertexShader: PLANET_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false, premultipliedAlpha: true,
        });
        this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1.012, 96, 48), this.cloudMat);
        this.planetMesh.add(this.clouds);
        this.atmoMat = new THREE.ShaderMaterial({
            uniforms: { uCentre: { value: new THREE.Vector3() }, uR: { value: 1 }, uH: { value: 0.05 }, uStarPos: { value: new THREE.Vector3() }, uTint: { value: new THREE.Color(0.35, 0.6, 1) }, uDensity: { value: 1 } },
            vertexShader: ATMO_VS, fragmentShader: ATMO_FS, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.FrontSide,
        });
        this.atmo = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), this.atmoMat);
        this.planet.add(this.atmo);
        this.system.add(this.planet);

        // orbit + HZ
        this.orbitLine = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x8fb8ff, transparent: true, opacity: 0.55 }));
        this.system.add(this.orbitLine);
        this.hzGroup = new THREE.Group();
        this.system.add(this.hzGroup);
        // the planet's dynamics through time (trajectory.js geometry, drawn here and computed nowhere here):
        // the migration track + where it formed + the snow line, and an impactor's incoming path
        this.migGroup = new THREE.Group();
        this.migGroup.name = 'migration';
        this.system.add(this.migGroup);
        this.trajLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffb27a, transparent: true, opacity: 0.9, depthWrite: false }));
        this.trajLine.name = 'impact-trajectory';
        this.trajLine.visible = false;
        this.system.add(this.trajLine);

        // sky star for planet view (true angular size)
        this.skyStar = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), this.starMat);
        this.skyGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        this.scene.add(this.skyStar, this.skyGlow);

        this.view = 'system';
        this._noSeason = new THREE.Vector4(0, 0, 0, 0);
        this.surfaceView = 'natural';    // 'natural' | 'temperature'
        this.seasonMode = 'orbit';       // 'orbit' (the year follows the drawn orbit) | 'mean' (the year's average)
        this.seasonTex = null;
        this.seasonLambda = null;        // the solar longitude drawn this frame (null: no seasons)
        this.onProbe = null;             // (lat, lon, clientX, clientY) | (null) — the point of the planet under the pointer
        this.simDays = 0;
        this.rate = 1;          // orbits per 20 s by default (set by page)
        this.paused = false;
        this.flight = null;
        this.state = null;
        this._last = performance.now();
        this._resize = new ResizeObserver(() => this.resize());
        this._resize.observe(host);
        this.resize();
        this._visible = true;
        // ── siblings (the rest of the system) ─────────────────────────────
        this.siblings = [];
        this.sibGroup = new THREE.Group();
        this.system.add(this.sibGroup);
        this.labelLayer = document.createElement('div');
        this.labelLayer.className = 'xp-labels';
        host.appendChild(this.labelLayer);
        this.onPick = null;
        this.onTap = null;               // (lat, lon) — a tap on the planet itself (the page's 'stand here')
        // A TAP selects: pointerup within 6 px and 700 ms of its pointerdown,
        // on event.timeStamp (a busy frame delays the handler, not the event).
        // Anything longer is the camera's drag. Picking is in PIXELS against
        // each sibling's projected centre.
        const el = this.renderer.domElement;
        el.addEventListener('pointerdown', e => { this._down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
        el.addEventListener('pointermove', e => { this._probeAt = e.buttons ? null : { x: e.clientX, y: e.clientY }; this._probeDirty = true; });
        el.addEventListener('pointerleave', () => { this._probeAt = null; this._probeDirty = true; });
        el.addEventListener('pointerup', e => {
            const d = this._down; this._down = null;
            if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || e.timeStamp - d.t > 700) return;
            const hit = this.pickSibling(e.clientX, e.clientY);
            if (hit && this.onPick) { this.onPick(hit.name); return; }
            const at = !hit && this.onTap ? this.probe(e.clientX, e.clientY) : null;
            if (at) this.onTap(at.lat, at.lon);
        });
        new IntersectionObserver(es => { this._visible = es[0].isIntersecting; }).observe(host);
        this.renderer.setAnimationLoop(() => this.frame());
    }

    resize() {
        const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
        this.renderer.setSize(w, h, false);
        this.renderer.domElement.style.width = '100%';
        this.renderer.domElement.style.height = '100%';
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    /**
     * Load one assessment. `tex` is the kernel's temperature texture
     * ({data,width,height}); `seed` keys the invented terrain to the planet.
     * `geo` is the geology's textures + river segments (js/exoplanet/geology.js
     * geologyTextures / riverSegments), or null for the plain noise terrain.
     */
    setPlanet(r, tex, { seed = 0, drawnScale, geo = null, starLook = null, seasons = null, ramp = null, weather = null, habitat = null, biomes = null } = {}) {
        this.state = r;
        this.setSeasons(seasons, r);
        this.setWeather(weather);
        this.setHabitat(habitat);
        this.setBiomes(biomes);
        const rp = ramp || tempRampRange(r.climate.minK, r.climate.maxK, { water: r.atmosphere.water !== 'none' });
        this.ramp = rp;
        this.planetMat.uniforms.uRamp.value.set(rp.loK, rp.midK, rp.hiK);
        this.planetMat.uniforms.uIsoStep.value = rp.isoStepK;
        // the star's look (star.js starLook): temperature for the limb law, the
        // spot DISPLAY level (null ⇒ none drawn), and its modelled spin period
        const su = this.starMat.uniforms;
        su.uTeff.value = r.star.teffK;
        su.uSpots.value = starLook && starLook.spots != null ? starLook.spots : -1;
        su.uSeed.value = seed;
        this.starSpinDays = starLook ? starLook.spinDays : null;
        const a = r.orbit;
        const U = 100;                                    // 1 unit = 1 % of a
        const starR = U / a.aOverRstar;
        this.star.scale.setScalar(starR);
        const sc = blackbodyRGB(r.star.teffK);
        this.starMat.uniforms.uColour.value.setRGB(sc[0], sc[1], sc[2]);
        this.planetMat.uniforms.uStarColour.value.setRGB(0.25 + 0.75 * sc[0], 0.25 + 0.75 * sc[1], 0.25 + 0.75 * sc[2]);
        this.starGlow.material.color.setRGB(sc[0], sc[1], sc[2]);
        this.skyGlow.material.color.setRGB(sc[0], sc[1], sc[2]);
        this.starGlow.scale.setScalar(Math.max(starR * 7, 14));

        // planet: true radius in these units, enlarged to stay visible
        const trueR = U * (r.size.rE * 6.371e6) / (a.aAU * 1.495978707e11);
        this.planetScaleSystem = drawnScale ?? Math.max(trueR, 1.6);
        this.enlargement = this.planetScaleSystem / trueR;

        // orbit ellipse (kernel geometry), focus at the star
        this._drawKey = null;
        this._buildOrbitLine(1, a.e);

        // habitable zone annuli (kernel edges), in the same units
        this.hzGroup.clear();
        const hz = r.light.hz;
        if (hz) {
            const ring = (inner, outer, colour, opacity) => {
                const i = inner / a.aAU * U, o = outer / a.aAU * U;
                if (!(o > i) || i > 40 * U) return;
                const m = new THREE.Mesh(new THREE.RingGeometry(i, o, 160, 1), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
                m.rotation.x = -Math.PI / 2;
                this.hzGroup.add(m);
            };
            ring(hz.au.recentVenus, hz.au.runaway, 0x3fbf7f, 0.09);
            ring(hz.au.runaway, hz.au.maxGreenhouse, 0x3fbf7f, 0.22);
            ring(hz.au.maxGreenhouse, hz.au.earlyMars, 0x3fbf7f, 0.09);
        }

        // temperature texture
        this.tempTex.dispose();
        this.tempTex = new THREE.DataTexture(tex.data, tex.width, tex.height, THREE.RGBAFormat);
        this.tempTex.flipY = false;    // the shader flips v explicitly
        this.tempTex.magFilter = THREE.LinearFilter; this.tempTex.minFilter = THREE.LinearFilter;
        this.tempTex.wrapS = THREE.RepeatWrapping;
        this.tempTex.needsUpdate = true;
        const pu = this.planetMat.uniforms;
        pu.uTemp.value = this.tempTex;
        pu.uGlowNorm.value = glowNormalisation(r.star.teffK, 1 / a.aOverRstar);
        const giant = !r.climate.solidSurface;
        pu.uMode.value = giant ? 1 : 0;
        if (giant) {
            const pal = giantPalette(r.climate.teqK);
            pu.uGiantA.value.setRGB(...pal[1]); pu.uGiantB.value.setRGB(...pal[2]);
        }
        const w = r.atmosphere.water;
        pu.uWaterOn.value = w === 'none' ? 0 : 1;
        pu.uSea.value = w === 'ocean' ? 9 : w === 'seas' ? 0.0 : -9;
        pu.uSeed.value = seed;
        this.cloudMat.uniforms.uSeed.value = seed;
        this.setGeology(geo, r);

        const atm = r.atmosphere;
        const hasAir = giant || (atm.pressureBar > 0);
        this.atmo.visible = hasAir;
        const tint = HAZE_TINTS[atm.preset.haze] || HAZE_TINTS.rayleigh;
        this.atmoMat.uniforms.uTint.value.setRGB(...tint);
        // Display thickness: the true scale height is ~0.1–1 % of the radius;
        // drawn at a fixed visible 3–6 % (disclosed). Density follows pressure.
        this.atmoMat.uniforms.uH.value = giant ? 0.05 : 0.035;
        // Optical depth per scale-height of path: the radial column is ~1 unit,
        // the limb ~15, so the disc stays clear and the limb glows. Grows with
        // pressure (display law, disclosed as such).
        this.atmoMat.uniforms.uDensity.value = giant ? 0.035 : Math.min(0.012 + 0.03 * Math.log10(1 + 10 * (atm.pressureBar || 0)), 0.25);
        this._cloudsOn = !giant && atm.preset.clouds > 0;
        this.clouds.visible = this._cloudsOn;
        this.cloudMat.uniforms.uCover.value = atm.preset.clouds >= 1 ? 1 : atm.preset.clouds * 0.75;   // drawn cover (display)
        this.cloudMat.uniforms.uTint.value.setRGB(...(atm.preset.haze === 'sulfur' ? [0.95, 0.88, 0.66] : [1, 1, 1]));
        this.atmo.scale.setScalar(1);
        this.atmo.material.uniforms.uR.value = 1;
        this.applyView(this.view, { instant: !this._loadedOnce });
        this._loadedOnce = true;
    }

    /**
     * The other planets of this star: [{ name, aAU, e, rE, periodDays, colour }].
     * Drawn on their real orbits at the SAME enlargement as the selected planet
     * (so their sizes compare honestly); their PHASES are illustrative — the
     * catalogue gives no common epoch — while their periods are real, so how
     * they move against each other is right.
     */
    setSiblings(list) {
        for (const c of [...this.sibGroup.children]) { c.geometry?.dispose(); c.material?.dispose(); this.sibGroup.remove(c); }
        this.labelLayer.replaceChildren();
        const r = this.state; if (!r) return;
        this.selLabel = document.createElement('span');
        this.selLabel.className = 'xp-label xp-label-sel';
        this.selLabel.textContent = this.selName || '';
        this.labelLayer.appendChild(this.selLabel);
        const aSel = r.orbit.aAU, U = 100;
        this.siblings = list.map(p => {
            const pts = [];
            for (let i = 0; i < 192; i++) { const o = orbitPosition(i / 192, p.e || 0); pts.push(new THREE.Vector3(o.x * U * p.aAU / aSel, 0, -o.y * U * p.aAU / aSel)); }
            const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8fb8ff, transparent: true, opacity: 0.22 }));
            const trueR = U * (p.rE * 6.371e6) / (aSel * 1.495978707e11);
            const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(...p.colour) }));
            mesh.scale.setScalar(Math.max(trueR * (this.enlargement || 1), 0.9));
            this.sibGroup.add(ring, mesh);
            const label = document.createElement('button');
            label.type = 'button'; label.className = 'xp-label'; label.textContent = p.name;
            label.addEventListener('click', () => this.onPick && this.onPick(p.name));
            this.labelLayer.appendChild(label);
            let h = 0; for (const ch of p.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
            return { ...p, mesh, ring, label, phase0: (h % 1000) / 1000, scaleU: U * p.aAU / aSel };
        });
        this.systemExtent = Math.max(100 * (1 + r.orbit.e), ...this.siblings.filter(q => q.scaleU < 600).map(q => q.scaleU * (1 + (q.e || 0))));
        this.applyView(this.view, { instant: true });
    }

    pickSibling(cx, cy) {
        if (this.view !== 'system') return null;
        const rect = this.renderer.domElement.getBoundingClientRect();
        let best = null, bestD = 14;
        for (const q of this.siblings) {
            const v = q.mesh.getWorldPosition(new THREE.Vector3()).project(this.camera);
            if (v.z > 1) continue;
            const x = rect.left + (v.x + 1) / 2 * rect.width, y = rect.top + (1 - v.y) / 2 * rect.height;
            const d = Math.hypot(x - cx, y - cy);
            if (d < bestD) { bestD = d; best = q; }
        }
        return best;
    }

    /**
     * The year (seasons.js `seasonTexture`): the anomaly's coefficients as a
     * half-float texture, or null for a planet with no seasons. The planet is
     * drawn TILTED by the climate's obliquity, its axis leaning toward +X
     * (seasons.js `axisDirection`), so the season follows from where it
     * stands on its orbit (`solarLongitude`).
     */
    setSeasons(seasons, r = this.state) {
        const pu = this.planetMat.uniforms;
        this.seasonTex?.dispose(); this.seasonTex = null;
        const ob = r?.rotation?.locked ? 0 : (r?.climate?.obliquityDeg || 0);
        const ax = axisDirection(ob);
        this.planet.rotation.set(0, 0, -Math.atan2(ax[0], ax[1]));
        this.obliquityDeg = ob;
        pu.uSeasonHas.value = seasons ? 1 : 0;
        if (!seasons) { pu.uSeason.value = null; return; }
        const half = new Uint16Array(seasons.data.length);
        for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(seasons.data[i]);
        const t = this.seasonTex = new THREE.DataTexture(half, seasons.width, seasons.height, THREE.RGBAFormat, THREE.HalfFloatType);
        t.flipY = false; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        pu.uSeason.value = t;
    }
    /**
     * Upload the weather (weather.js weatherTextures): rain and aridity as a
     * half-float texture, zone and wind as bytes. `wet` false ⇒ winds only
     * (no rain to draw clouds or snow from). null ⇒ none.
     */
    setWeather(wx) {
        const pu = this.planetMat.uniforms, cu = this.cloudMat.uniforms;
        this.wxTex?.dispose(); this.wxKTex?.dispose(); this.wxTex = this.wxKTex = null;
        pu.uWxHas.value = wx ? 1 : 0; cu.uWxHas.value = wx && wx.wet ? 1 : 0;
        this.hasWeather = !!wx;
        if (!wx) { pu.uWx.value = pu.uWxK.value = cu.uWx.value = null; return; }
        const half = new Uint16Array(wx.field.length);
        for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(wx.field[i]);
        const t = this.wxTex = new THREE.DataTexture(half, wx.width, wx.height, THREE.RGBAFormat, THREE.HalfFloatType);
        t.flipY = false; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        const k = this.wxKTex = new THREE.DataTexture(wx.klass, wx.width, wx.height, THREE.RGBAFormat);
        k.flipY = false; k.magFilter = k.minFilter = THREE.NearestFilter; k.wrapS = THREE.RepeatWrapping; k.wrapT = THREE.ClampToEdgeWrapping; k.needsUpdate = true;
        pu.uWx.value = cu.uWx.value = t; pu.uWxK.value = k;
    }
    /**
     * Upload the habitat map (habitat.js habitatTexture): ONE byte array read
     * two ways — smoothly for the window's share, per cell for what shuts it.
     */
    setHabitat(hb) {
        const pu = this.planetMat.uniforms;
        this.habTex?.dispose(); this.habKTex?.dispose(); this.habTex = this.habKTex = null;
        pu.uHabHas.value = hb ? 1 : 0; this.hasHabitat = !!hb;
        if (!hb) { pu.uHab.value = pu.uHabK.value = null; return; }
        const mk = filter => { const t = new THREE.DataTexture(hb.data, hb.width, hb.height, THREE.RGBAFormat); t.flipY = false; t.magFilter = t.minFilter = filter; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t; };
        pu.uHab.value = this.habTex = mk(THREE.LinearFilter); pu.uHabK.value = this.habKTex = mk(THREE.NearestFilter);
    }
    /**
     * The what-if foliage (biomes.js biomeTexture + foliageColour), or null to
     * draw none. Natural colour only; the data views never show it.
     */
    setBiomes(bm) {
        const pu = this.planetMat.uniforms;
        this.vegTex?.dispose(); this.vegTex = null;
        pu.uVegOn.value = bm ? 1 : 0; this.hasBiomes = !!bm;
        if (!bm) { pu.uVeg.value = null; return; }
        const t = this.vegTex = new THREE.DataTexture(bm.data, bm.width, bm.height, THREE.RGBAFormat);
        t.flipY = false; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        pu.uVeg.value = t; pu.uVegCol.value.set(...bm.colour);
    }
    /** 'natural' (rock, water, snow), 'temperature' (model.js TEMP_RAMP), 'rain' (weather.js RAIN_RAMP + the wind) or 'habitat' (habitat.js). */
    setSurfaceView(v) { this.surfaceView = v === 'temperature' || v === 'rain' || v === 'habitat' ? v : 'natural'; }
    /** 'orbit' — the year follows the planet round its orbit; 'mean' — the year's average. */
    setSeasonMode(m) { this.seasonMode = m === 'mean' ? 'mean' : 'orbit'; }
    /** Put the planet where the solar longitude is `lambda` (π/2 = northern summer solstice). */
    jumpToSeason(lambda) {
        const r = this.state; if (!r) return;
        const e = this.epoch?.draw?.e ?? r.orbit.e;
        this.simDays = (Math.floor(this.simDays / r.orbit.periodDays) + phaseOfTrueAnomaly(lambda + Math.PI / 2, e)) * r.orbit.periodDays;
    }
    /** Mark the place the reader stands (display only): a ring on the ground at (lat, lon), or none. */
    setSite(lat, lon) {
        if (!this.siteMark) {
            const m = new THREE.Mesh(new THREE.RingGeometry(0.034, 0.048, 48), new THREE.MeshBasicMaterial({ color: 0xffd36b, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false }));
            const dot = new THREE.Mesh(new THREE.CircleGeometry(0.011, 20), m.material);
            m.add(dot); m.renderOrder = 5;
            this.planetMesh.add(m); this.siteMark = m;
        }
        const m = this.siteMark;
        m.visible = lat != null;
        if (lat == null) return;
        const c = Math.cos(lat);
        m.position.set(c * Math.cos(lon), Math.sin(lat), -c * Math.sin(lon)).multiplyScalar(1.012);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), m.position.clone().normalize());
    }
    /** The planet's lat/lon under a screen point (the kernel's frame), or null off the disc. */
    probe(cx, cy) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2((cx - rect.left) / rect.width * 2 - 1, 1 - (cy - rect.top) / rect.height * 2);
        const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
        const c = this.planet.getWorldPosition(new THREE.Vector3());
        const hit = ray.ray.intersectSphere(new THREE.Sphere(c, this.planet.scale.x), new THREE.Vector3());
        if (!hit) return null;
        const q = this.planetMesh.worldToLocal(hit).normalize();
        return { lat: Math.asin(Math.max(-1, Math.min(1, q.y))), lon: Math.atan2(-q.z, q.x) };
    }

    // ── camera ────────────────────────────────────────────────────────────
    /** Upload the geology (heights, classes/units, rivers). Draws nothing it computes. */
    setGeology(geo, r = this.state) {
        const pu = this.planetMat.uniforms;
        for (const k of ['elevTex', 'geoTex', 'riverTex']) { this[k]?.dispose(); this[k] = null; }
        pu.uHasGeo.value = geo ? 1 : 0;
        if (!geo) return;
        const { tex, rivers } = geo;
        const half = new Uint16Array(tex.elevKm.length);
        for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(tex.elevKm[i]);
        this.elevTex = new THREE.DataTexture(half, tex.width, tex.height, THREE.RedFormat, THREE.HalfFloatType);
        this.geoTex = new THREE.DataTexture(tex.data, tex.width, tex.height, THREE.RGBAFormat);
        for (const [t, f] of [[this.elevTex, THREE.LinearFilter], [this.geoTex, THREE.NearestFilter]]) {
            t.flipY = false; t.magFilter = f; t.minFilter = f; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
        }
        // rivers: the kernel's segments, drawn into an equirectangular canvas
        const c = this.riverCanvas, g = c.getContext('2d');
        g.clearRect(0, 0, c.width, c.height);
        g.strokeStyle = 'rgba(255,255,255,1)'; g.lineCap = 'round';
        const X = lon => (lon + Math.PI) / (2 * Math.PI) * c.width, Y = lat => (Math.PI / 2 - lat) / Math.PI * c.height;
        for (const s of rivers || []) {
            const x0 = X(s.a[1]), x1 = X(s.b[1]);
            if (Math.abs(x1 - x0) > c.width / 2) continue;
            g.lineWidth = 0.8 + 2.6 * s.w ** 2;
            g.beginPath(); g.moveTo(x0, Y(s.a[0])); g.lineTo(x1, Y(s.b[0])); g.stroke();
        }
        this.riverTex = new THREE.CanvasTexture(c);
        this.riverTex.flipY = false; this.riverTex.wrapS = THREE.RepeatWrapping;
        pu.uElev.value = this.elevTex; pu.uGeo.value = this.geoTex; pu.uRiver.value = this.riverTex;
        pu.uTexel.value.set(1 / tex.width, 1 / tex.height);
        pu.uSeaOn.value = geo.hasOcean ? 1 : 0;
        pu.uRadiusKm.value = (r?.size?.rE || 1) * 6371;
        pu.uRelief.value = geo.relief ?? 20;
        pu.uBoilK.value = r?.climate?.boilK ?? -1;
    }

    applyView(view, { instant = false } = {}) {
        this.view = view;
        const target = new THREE.Vector3();
        let pos;
        if (view === 'system') {
            const a = this.state?.orbit;
            // fit the selected orbit and every sibling within 6× of it
            const extent = Math.max(a ? 100 * (1 + a.e) : 100, this.systemExtent || 0, this.epochExtent || 0);
            target.set(0, 0, 0);
            const d = extent / Math.tan((this.camera.fov / 2) * Math.PI / 180) * 0.95;
            pos = new THREE.Vector3(0, d * 0.55, d * 0.85);
        } else {
            this.planet.getWorldPosition(target);
            const s = this.planetDrawnRadius();
            const L = target.clone().normalize();               // star → planet direction
            const side = new THREE.Vector3(-L.z, 0, L.x);
            // three-quarter lighting: mostly side-on so the terminator is in frame
            pos = target.clone().addScaledVector(L.clone().negate(), s * 1.5).addScaledVector(side, s * 2.6).add(new THREE.Vector3(0, s * 0.8, 0));
        }
        if (instant) {
            this.controls.target.copy(target); this.camera.position.copy(pos); this.flight = null;
        } else {
            this.flight = { t0: performance.now(), dur: 1100, fromT: this.controls.target.clone(), toT: target, fromP: this.camera.position.clone(), toP: pos, offset: pos.clone().sub(target) };
        }
    }

    planetDrawnRadius() { return this.view === 'planet' ? this._planetRadiusPlanetView() : this.planetScaleSystem; }
    _planetRadiusPlanetView() { return this.planetScaleSystem; }

    // ── frame ─────────────────────────────────────────────────────────────
    frame() {
        const now = performance.now();
        const dt = Math.min((now - this._last) / 1000, 0.1);
        this._last = now;
        if (!this.state || !this._visible) return;
        const r = this.state;
        const P = r.orbit.periodDays;
        if (!this.paused) this.simDays += dt * this.rate * P / 20;     // `rate` orbits per 20 s
        const phase = this.simDays / P;
        const spin = this.starSpinDays > 0 ? (this.simDays / this.starSpinDays) * 2 * Math.PI : 0;
        this.star.rotation.y = this.skyStar.rotation.y = spin;
        const ep = this.epoch;
        const dk = ep?.draw?.k ?? 1;
        const o = orbitPosition(phase, ep?.draw?.e ?? r.orbit.e);
        const ppos = new THREE.Vector3(o.x * 100 * dk, 0, -o.y * 100 * dk);
        this.planet.position.copy(ppos);
        if (this.trajLine.visible) {
            // the incoming path, in planet radii about the planet (its orientation is illustrative)
            this.trajLine.position.copy(ppos);
            this.trajLine.scale.setScalar(this.planetScaleSystem * (ep?.radiusFactor ?? 1));
        }
        this.planet.scale.setScalar(this.planetScaleSystem * (ep?.radiusFactor ?? 1));
        this._tickDisk(now, ppos);

        // spin: locked ⇒ the kernel's substellar meridian (texture u = 0.5 = local +X) faces the star.
        const toStar = ppos.clone().negate();
        const faceStar = Math.atan2(-toStar.z, toStar.x);
        // a solid planet turns at the day length the page gives it (weather.js reads the same number), never
        // faster than 5 h on screen; a giant's 10 h is ILLUSTRATIVE (disclosed)
        const rotDays = r.climate.solidSurface ? Math.max(r.rotation.dayHours > 0 ? r.rotation.dayHours / 24 : 1, 0.2) : 0.42;
        this.planetMesh.rotation.y = r.rotation.locked ? faceStar : (this.simDays / rotDays) * 2 * Math.PI;

        const starW = new THREE.Vector3(0, 0, 0);
        this.planetMat.uniforms.uStarPos.value.copy(starW);
        this.cloudMat.uniforms.uStarPos.value.copy(starW);
        this.atmoMat.uniforms.uStarPos.value.copy(starW);
        this.atmoMat.uniforms.uCentre.value.copy(ppos);
        this.atmoMat.uniforms.uR.value = this.planetScaleSystem;
        this.atmoMat.uniforms.uH.value = this.planetScaleSystem * (r.climate.solidSurface ? 0.035 : 0.05);
        this.atmo.scale.setScalar(1 + (r.climate.solidSurface ? 0.035 : 0.05));
        this.planetMat.uniforms.uTime.value = now / 1000;
        // the season: the solar longitude at this point of the orbit, for the kernel's anomaly
        const pu = this.planetMat.uniforms;
        const lam = solarLongitude(o.x, o.y);
        const yearOn = pu.uSeasonHas.value > 0.5 && this.seasonMode === 'orbit';
        pu.uSeasonOn.value = yearOn ? 1 : 0;
        pu.uSeasonCS.value.set(Math.cos(lam), Math.sin(lam), Math.cos(2 * lam), Math.sin(2 * lam));
        this.seasonLambda = pu.uSeasonHas.value > 0.5 ? lam : null;
        pu.uView.value = !r.climate.solidSurface ? 0 : this.surfaceView === 'temperature' ? 1 : this.surfaceView === 'rain' && this.hasWeather ? 2 : this.surfaceView === 'habitat' && this.hasHabitat ? 3 : 0;
        this.cloudMat.uniforms.uSeasonCS.value.copy(yearOn ? pu.uSeasonCS.value : this._noSeason);
        this.clouds.visible = pu.uView.value < 0.5 && this._cloudsOn;
        this.cloudMat.uniforms.uTime.value = this.simDays;

        // planet view: the star at its TRUE angular size from here, along its true direction
        const inPlanet = this.view === 'planet';
        this.star.visible = this.starGlow.visible = this.orbitLine.visible = this.hzGroup.visible = this.migGroup.visible = !inPlanet;
        this.skyStar.visible = this.skyGlow.visible = inPlanet;
        if (inPlanet) {
            const dist = 900;
            const dir = toStar.clone().normalize();
            const angR = Math.atan((r.star.radiusSun * 6.957e8) / (o.r * r.orbit.aAU * 1.495978707e11));
            this.skyStar.position.copy(ppos).addScaledVector(dir, dist);
            this.skyStar.scale.setScalar(Math.max(Math.tan(angR) * dist, 0.6));
            this.skyGlow.position.copy(this.skyStar.position);
            this.skyGlow.scale.setScalar(Math.max(Math.tan(angR) * dist * 9, 30));
            // in planet view the light comes from the star's direction, not the system origin
            const lightPos = ppos.clone().addScaledVector(dir, 1e4);
            this.planetMat.uniforms.uStarPos.value.copy(lightPos);
            this.cloudMat.uniforms.uStarPos.value.copy(lightPos);
            this.atmoMat.uniforms.uStarPos.value.copy(lightPos);
        }

        // camera: one-shot flight, then follow the planet by TRANSLATING the rig exactly
        // In the close-up the camera RIDES THE ORBIT: it is carried with the
        // planet and turned with the planet–star line, so the lighting the
        // reader composed (day side, terminator, night side) stays put while
        // the planet goes round. Drags still orbit freely within that frame.
        const az = Math.atan2(toStar.z, toStar.x);
        const dAz = this._prevAz == null ? 0 : az - this._prevAz;
        this._prevAz = az;
        const Y = new THREE.Vector3(0, 1, 0);
        if (this.flight) {
            const f = this.flight;
            const k = Math.min((now - f.t0) / f.dur, 1);
            const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
            if (inPlanet) {
                f.az = (f.az ?? 0) + dAz;
                f.toT = ppos.clone();
                f.toP = ppos.clone().add(f.offset.clone().applyAxisAngle(Y, -f.az));
            }
            this.controls.target.lerpVectors(f.fromT, f.toT, e);
            this.camera.position.lerpVectors(f.fromP, f.toP, e);
            if (k >= 1) this.flight = null;
        } else if (inPlanet) {
            const off = this.camera.position.clone().sub(this.controls.target).applyAxisAngle(Y, -dAz);
            this.controls.target.copy(ppos);
            this.camera.position.copy(ppos).add(off);
        }
        const s = this.planetScaleSystem;
        this.controls.minDistance = inPlanet ? s * 1.15 : 5;
        this.controls.maxDistance = inPlanet ? s * 40 : Math.max(4000, 6 * this._extent());
        this.camera.near = inPlanet ? s * 0.02 : 0.5;
        this.camera.far = inPlanet ? 5000 : Math.max(20000, 20 * this._extent());
        this.camera.updateProjectionMatrix();
        this.stars.position.copy(this.camera.position);
        this.controls.update();
        this.sibGroup.visible = !inPlanet && !this.epoch?.hideOthers;
        const rect = this.renderer.domElement.getBoundingClientRect();
        if (this.selLabel) {
            const v = ppos.clone().project(this.camera);
            const show = !inPlanet && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
            this.selLabel.hidden = !show;
            if (show) this.selLabel.style.transform = `translate(${((v.x + 1) / 2 * rect.width + 8).toFixed(0)}px, ${((1 - v.y) / 2 * rect.height - 9).toFixed(0)}px)`;
        }
        for (const q of this.siblings) {
            const oq = orbitPosition(this.simDays / q.periodDays + q.phase0, q.e || 0);
            q.mesh.position.set(oq.x * q.scaleU, 0, -oq.y * q.scaleU);
            const v = q.mesh.getWorldPosition(new THREE.Vector3()).project(this.camera);
            const show = !inPlanet && !this.epoch?.hideOthers && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
            q.label.hidden = !show;
            if (show) q.label.style.transform = `translate(${((v.x + 1) / 2 * rect.width + 8).toFixed(0)}px, ${((1 - v.y) / 2 * rect.height - 9).toFixed(0)}px)`;
        }
        this.renderer.render(this.scene, this.camera);
        this.lastPhase = phase;
        if (this.onProbe && (this._probeDirty || (this._probeAt && !this.paused))) {
            this._probeDirty = false;
            const at = this._probeAt, hit = at && this.probe(at.x, at.y);
            if (hit) this.onProbe(hit.lat, hit.lon, at.x, at.y); else this.onProbe(null);
        }
    }

    /**
     * The history's opening act and its star (js/exoplanet/history.js
     * `frameAt`): e = { disk: { gas, dust } | null, radiusFactor, flashKey } (the star
     * itself comes in through setPlanet, at its radius at that age) or null for the present-day view. Nothing here is physics:
     * the factors are the kernel's, the disk's look is a display.
     */
    _extent() { return Math.max(this.systemExtent || 0, this.epochExtent || 0); }

    _buildOrbitLine(k, e) {
        const key = `${k.toFixed(6)}|${(e || 0).toFixed(6)}`;
        if (key === this._drawKey) return;
        this._drawKey = key;
        const pts = [];
        for (let i = 0; i < 256; i++) {
            const o = orbitPosition(i / 256, e || 0);
            pts.push(new THREE.Vector3(o.x * 100 * k, 0, -o.y * 100 * k));
        }
        this.orbitLine.geometry.dispose();
        this.orbitLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    }

    /** The migration track, the ring where it formed and the snow line (units: the drawn orbit = 1). */
    _setMigration(m) {
        for (const c of [...this.migGroup.children]) { c.geometry?.dispose(); c.material?.dispose(); this.migGroup.remove(c); }
        if (!m) return;
        const U = 100;
        const ring = (k, colour, opacity, dashed) => {
            const pts = [];
            for (let i = 0; i <= 192; i++) { const a = 2 * Math.PI * i / 192; pts.push(new THREE.Vector3(Math.cos(a) * k * U, 0, -Math.sin(a) * k * U)); }
            const mat = dashed ? new THREE.LineDashedMaterial({ color: colour, transparent: true, opacity, dashSize: 4 * k, gapSize: 3 * k }) : new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity });
            const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
            if (dashed) l.computeLineDistances();
            this.migGroup.add(l);
        };
        ring(m.formK, 0xffd36b, 0.5, true);         // where it formed
        ring(m.snowK, 0x9fdcff, 0.35, true);        // the snow line
        if (m.spiral.length > 1) {
            const pts = m.spiral.map(q => new THREE.Vector3(q.x * U, 0, -q.y * U));
            this.migGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.8 })));
        }
    }

    /** The view as a PNG data URL (drawn and read in one task, so the buffer is still there). */
    snapshot() {
        if (!this.state) return null;
        this.renderer.render(this.scene, this.camera);
        return this.renderer.domElement.toDataURL('image/png');
    }

    setEpoch(e) {
        this.epoch = e || null;
        const d = e?.draw;
        this._buildOrbitLine(d?.k ?? 1, d?.e ?? this.state?.orbit.e ?? 0);
        this._setMigration(e?.migration || null);
        const tr = e?.trajectory;
        this.trajLine.visible = !!tr;
        if (tr) {
            this.trajLine.geometry.dispose();
            this.trajLine.geometry = new THREE.BufferGeometry().setFromPoints(tr.points.map(q => new THREE.Vector3(q.x, 0, -q.y)));
            this.trajLine.material.color.set(tr.kind === 'giant' ? 0xffb27a : 0xff6b6b);
        }
        // keep the planet and its migration track in frame: a one-shot flight when the extent the epoch
        // needs changes a lot (the page may START a flight; any drag still takes the camera)
        const need = e?.migration ? 105 * e.migration.formK : e?.draw ? 100 * e.draw.k * (1 + (e.draw.e || 0)) : 0;
        const had = this.epochExtent || 0;
        if (Math.abs(need - had) > 0.2 * Math.max(need, had, 100)) {
            this.epochExtent = need;
            if (this.view === 'system' && this.state) this.applyView('system');
        }
        if (e?.disk && this.disk && this.disk.userData.extent !== this._extent()) {
            for (const c of this.disk.children) { c.geometry.dispose(); c.material.dispose(); }
            this.system.remove(this.disk); this.disk = null;
        }
        if (e?.disk && !this.disk) this._buildDisk();
        if (this.disk) this.disk.visible = !!e?.disk;
        this.sibGroup.visible = !e?.hideOthers;
        if (e?.flashKey != null && e.flashKey !== this._flashKey) { this._flashKey = e.flashKey; this._flashT = performance.now(); }
        if (e?.flashKey == null) this._flashKey = null;
    }

    _buildDisk() {
        // ~9000 dust grains and ~900 gas puffs on Keplerian circles, from 15 %
        // of the planet's orbit out past the outermost sibling; inner grains
        // drawn hot (display).
        const U = 100, N = 9000, NG = 900;
        const outer = Math.max(2.6 * U, 1.3 * this._extent());
        const rng = (() => { let a = 1234567; return () => ((a = (a * 1103515245 + 12345) >>> 0) / 4294967296); })();
        const make = (n, size, opacity, hot) => {
            const pos = new Float32Array(3 * n), col = new Float32Array(3 * n), rad = new Float32Array(n), th = new Float32Array(n), hgt = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                const r = 0.15 * U + (outer - 0.15 * U) * rng() ** 2.2;
                rad[i] = r; th[i] = 2 * Math.PI * rng(); hgt[i] = (rng() - 0.5) * r * (hot ? 0.05 : 0.12);
                const f = Math.min(1, Math.sqrt(Math.max(0, r / U - 0.15) / 3));
                const c = hot ? [1.0 - 0.45 * f, 0.62 - 0.12 * f, 0.32 + 0.25 * f] : [0.55 + 0.2 * (1 - f), 0.5, 0.62 + 0.2 * f];
                col.set(c, 3 * i);
            }
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            g.setAttribute('color', new THREE.BufferAttribute(col, 3));
            const m = new THREE.PointsMaterial({ size, map: this.glowTex, vertexColors: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false });
            const pts = new THREE.Points(g, m);
            pts.userData = { rad, th, hgt, n };
            return pts;
        };
        this.disk = new THREE.Group();
        this.diskDust = make(N, 5, 0.8, true);
        this.diskGas = make(NG, 46, 0.10, false);
        this.disk.add(this.diskDust, this.diskGas);
        this.disk.userData.extent = this._extent();
        this.system.add(this.disk);
        if (!this.flash) this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffd6a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
        this.system.add(this.flash);
    }

    _tickDisk(now, ppos) {
        const e = this.epoch;
        if (this.disk?.visible && e?.disk) {
            this.diskDust.material.opacity = 0.75 * e.disk.dust;
            this.diskGas.material.opacity = 0.12 * e.disk.gas;
            this.diskGas.visible = e.disk.gas > 0.01;
            const t = now / 1000;
            for (const pts of [this.diskDust, this.diskGas]) {
                const { rad, th, hgt, n } = pts.userData;
                const pos = pts.geometry.attributes.position.array;
                for (let i = 0; i < n; i++) {
                    const a = th[i] + 0.9 * t * (100 / rad[i]) ** 1.5;      // display rate, Keplerian shear
                    pos[3 * i] = rad[i] * Math.cos(a); pos[3 * i + 1] = hgt[i]; pos[3 * i + 2] = -rad[i] * Math.sin(a);
                }
                pts.geometry.attributes.position.needsUpdate = true;
            }
        }
        if (this.flash) {
            const k = this._flashKey != null ? (now - (this._flashT || 0)) / 1600 : 2;
            this.flash.visible = k < 1;
            if (k < 1) {
                this.flash.position.copy(ppos);
                this.flash.scale.setScalar(this.planetScaleSystem * (6 + 30 * k));
                this.flash.material.opacity = (1 - k) ** 2;
            }
        }
    }

    setPaused(p) { this.paused = p; }
    setRate(r) { this.rate = r; }
    dispose() { this.renderer.setAnimationLoop(null); this.renderer.dispose(); }
}

export { decodeTemp };
