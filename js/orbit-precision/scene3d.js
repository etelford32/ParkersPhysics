// The lab's 3D view. A RENDERER: it draws vectors it is handed and computes no
// dynamics. Everything geometric about it is stated here once:
//
//  · Frame: geocentric, J2000 axes turned to the ECLIPTIC (scene +Y = ecliptic
//    north), then to three's axes as (x, z, −y) — a rotation, never a mirror.
//    One scene unit = 1000 km. Distances are TRUE.
//  · Earth turns by the SAME chain the laser-ranging prediction uses
//    (orient.js earthAxes over observe.js earthToJ2000): polar motion, GAST,
//    nutation, precession, with UT1 from IERS Bulletin A where the page has
//    it. The page passes those inputs and says which were available.
//  · The Sun turns by the IAU rotation model (orient.js sunAxes, whose
//    prime meridian is the Carrington zero) at the instant its light left,
//    and live mode draws today's NOAA active regions on it at their reported
//    Stonyhurst positions, carried by differential rotation.
//  · The Moon is oriented by the IAU 2009 model — the SAME axes the force
//    model's C22 term uses, so what you see is the shape that pulls.
//  · Lighting comes from the integrated Sun direction, so phase, terminator
//    and the lunar libration you see are the model's, not a texture trick.
//  · The only exaggeration is the optional body scale (radii only, labelled
//    on the page) and the error arrow's magnification (printed beside it).
//  · Shadows are computed, not painted: every fragment of Earth and Moon asks
//    how much of the SOLAR DISC it can see past the other body (eclipse-
//    geometry's occultedFraction, at TRUE radii — a fragment of an enlarged
//    body is mapped back onto the true sphere first), so penumbra, umbra and
//    the Moon's shadow on Earth fall where and when they really do.
//  · Display choices, all disclosed on the page: a soft glow around the Sun,
//    Earth's night lights (a composite NASA map, not tonight's), the Moon's
//    umbral copper drawn ×4 brighter than the 1.2 % transmission
//    (UMBRAL_TRANSMISSION) and earthshine drawn far above its real ~10⁻⁴ level.
//  · The Sun is at its true distance, so in most framings it is off screen;
//    an edge marker points to it and the "Sun" view frames it behind Earth.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { moonAxes } from './forces.js';
import { earthAxes, sunAxes } from './orient.js';
import { MOON_TEXTURES } from '../moon-skin.js';
import { AIRLESS_GLSL } from '../airless-body.js';
import { UMBRAL_TRANSMISSION, UMBRAL_TINT } from '../eclipse-geometry.js';

const UNIT = 1e6;                                  // metres per scene unit
const EPS = 23.43928 * Math.PI / 180;             // J2000 mean obliquity
const R_EARTH = 6378.137, R_MOON = 1737.4, R_SUN = 695700;   // km

// J2000 equatorial → scene. Rows act on (x, y, z)_eq.
const A = new THREE.Matrix3().set(
    1, 0, 0,
    0, -Math.sin(EPS), Math.cos(EPS),
    0, -Math.cos(EPS), -Math.sin(EPS));
// Body-fixed (x Greenwich / prime meridian, z pole) → the textured sphere's own
// axes (+x lon 0, +y north, −z lon 90° E). Its transpose undoes it.
const C_T = new THREE.Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0);

export function toScene(v, out = new THREE.Vector3()) {
    return out.set(v[0], v[1], v[2]).applyMatrix3(A).multiplyScalar(1 / UNIT);
}
function bodyMatrix(cols, out) {
    // cols: body x, y, z axes in J2000 → mesh matrix A · B · Cᵀ
    const B = new THREE.Matrix3().set(cols[0], cols[3], cols[6], cols[1], cols[4], cols[7], cols[2], cols[5], cols[8]);
    const m = new THREE.Matrix3().multiplyMatrices(A, B).multiply(C_T);
    const e = m.elements;
    return out.set(e[0], e[3], e[6], 0, e[1], e[4], e[7], 0, e[2], e[5], e[8], 0, 0, 0, 0, 1);
}

export { earthAxes };
/** The textured sphere's mesh matrix for body axes `cols` (J2000), unscaled. */
export function meshMatrix(cols, out = new THREE.Matrix4()) { return bodyMatrix(cols, out); }


// Fraction of the solar disc visible from p past an occulter. atan2 of
// |a×b| and a·b keeps the separation exact at the few-arcminute scale where
// acos of a float32 dot product loses it.
const LIT_GLSL = /* glsl */`
${AIRLESS_GLSL}
float litFrom(vec3 p, vec3 sunC, float rS, vec3 occC, float rO) {
    vec3 a = sunC - p, b = occC - p;
    float da = length(a), db = length(b);
    if (db >= da || db <= 0.0) return 1.0;
    float sA = asin(clamp(rS / da, 0.0, 1.0));
    float oA = db <= rO ? 1.5707963 : asin(clamp(rO / db, 0.0, 1.0));
    float sep = atan(length(cross(a, b)), dot(a, b));
    return 1.0 - occultedFraction(sA, oA, sep);
}`;
const BODY_VS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * w;
    #include <logdepthbuf_vertex>
}`;
const EARTH_FS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D u_day, u_lights, u_water;
uniform float u_hasDay, u_hasNight, u_scale, u_rSun, u_rMoon;
uniform vec3 u_sun, u_moon;
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
${LIT_GLSL}
void main() {
    #include <logdepthbuf_fragment>
    vec3 N = normalize(vN), L = normalize(u_sun - vW), V = normalize(cameraPosition - vW);
    float mu = dot(N, L);
    float lit = litFrom(vW / u_scale, u_sun, u_rSun, u_moon, u_rMoon);
    vec3 day = u_hasDay > 0.5 ? texture2D(u_day, vUv).rgb : vec3(0.06, 0.16, 0.36);
    float water = u_hasDay > 0.5 ? texture2D(u_water, vUv).r : 1.0;
    vec3 col = day * max(mu, 0.0) * lit;
    // Twilight: a thin band of scattered light just past the terminator.
    col += day * 0.05 * smoothstep(-0.12, 0.0, mu) * (1.0 - smoothstep(0.0, 0.2, mu)) * lit;
    // Sun glint on water (Blinn lobe, Schlick Fresnel).
    vec3 H = normalize(L + V);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col += vec3(1.0, 0.93, 0.82) * water * pow(max(dot(N, H), 0.0), 320.0) * (0.25 + fres) * 0.8 * step(0.0, mu) * lit;
    // Night lights where the Sun is down — or hidden by the Moon.
    float dark = 1.0 - smoothstep(-0.08, 0.1, mu * lit);
    if (u_hasNight > 0.5) col += texture2D(u_lights, vUv).r * vec3(1.0, 0.72, 0.38) * 0.9 * dark;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
}`;
const ATMO_FS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 u_sun;
uniform float u_R, u_Rs;
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
void main() {
    #include <logdepthbuf_fragment>
    // Each pixel's sight-line is characterised by its closest approach b to
    // Earth's centre: above the limb (b > R) the glow falls off with the
    // tangent height and is zero at the shell, so the shell's own silhouette is
    // never drawn; over the disc a thin haze thickens toward the limb.
    vec3 d = normalize(vW - cameraPosition);
    vec3 P = cameraPosition + d * dot(-cameraPosition, d);       // closest point to the centre
    float b = length(P);
    float a;
    if (b > u_R) {
        float t = clamp((b - u_R) / (u_Rs - u_R), 0.0, 1.0);
        a = exp(-4.5 * t) * (1.0 - t) * 0.85;
    } else {
        float x = b / u_R;
        a = 0.06 + 0.5 * pow(x, 10.0);
    }
    float mu = dot(normalize(P), normalize(u_sun));
    float day = smoothstep(-0.18, 0.12, mu);
    vec3 sky = mix(vec3(1.0, 0.42, 0.16), vec3(0.32, 0.6, 1.0), smoothstep(-0.02, 0.3, mu));
    a *= day;
    gl_FragColor = vec4(sky * a, a);
    #include <colorspace_fragment>
}`;
const CONE_VS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying float vAlong; varying vec3 vW; varying vec3 vN;
void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vAlong = uv.y;
    gl_Position = projectionMatrix * viewMatrix * w;
    #include <logdepthbuf_vertex>
}`;
const CONE_FS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 u_color; uniform float u_opacity, u_fadeIn;
varying float vAlong; varying vec3 vW; varying vec3 vN;
void main() {
    #include <logdepthbuf_fragment>
    // A guide, not a wall: brightest at its silhouette, faded near the body
    // that casts it so a close-up of Earth or the Moon is not washed over.
    float edge = 1.0 - abs(dot(normalize(vN), normalize(cameraPosition - vW)));
    float a = u_opacity * (0.25 + 0.75 * pow(edge, 3.0)) * smoothstep(0.0, u_fadeIn, vAlong) * (1.0 - 0.6 * vAlong);
    gl_FragColor = vec4(u_color * a, a);
    #include <colorspace_fragment>
}`;
const MOON_FS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D u_map;
uniform float u_hasMap, u_scale, u_rSun, u_rEarth, u_earthshine, u_umbral;
uniform vec3 u_sun, u_center, u_tint;
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
${LIT_GLSL}
void main() {
    #include <logdepthbuf_fragment>
    vec3 N = normalize(vN), L = normalize(u_sun - vW), V = normalize(cameraPosition - vW);
    vec3 p = u_center + (vW - u_center) / u_scale;            // the TRUE-radius point
    float mu0 = dot(N, L), mu = dot(N, V);
    float lit = litFrom(p, u_sun, u_rSun, vec3(0.0), u_rEarth);
    float alpha = atan(length(cross(normalize(u_sun - u_center), V)), dot(normalize(u_sun - u_center), V));
    vec3 alb = u_hasMap > 0.5 ? texture2D(u_map, vUv).rgb : vec3(0.55, 0.55, 0.53);
    float sun = lommelSeeliger(mu0, mu) * oppositionSurge(alpha, 0.35, 0.07) * step(0.0, mu0) * 0.85;
    vec3 col = alb * (sun * lit + u_tint * u_umbral * max(mu0, 0.0) * (1.0 - lit));
    col += alb * max(dot(N, normalize(-u_center)), 0.0) * u_earthshine;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
}`;
export const MAX_SPOTS = 12;
const SUN_FS = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vW; varying vec3 vN; varying vec2 vUv;
// Active regions: xyz = unit direction from the Sun's centre (scene axes),
// w = angular radius of the cap holding the region's reported spot area.
uniform vec4 u_spots[${MAX_SPOTS}];
uniform int u_nSpots;
uniform float u_gain;
void main() {
    #include <logdepthbuf_fragment>
    vec3 N = normalize(vN);
    float m = max(dot(N, normalize(cameraPosition - vW)), 0.0);
    // Limb darkening, Eddington approximation (0.4 + 0.6 mu), warmer at the limb.
    vec3 col = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.96, 0.86), sqrt(m)) * (0.4 + 0.6 * m) * u_gain;
    // One dark cap per region (penumbra), a darker core (umbra ~ a fifth of
    // the area, the usual ratio), and a faint facular ring that shows near the limb.
    float shade = 1.0, fac = 0.0;
    for (int i = 0; i < ${MAX_SPOTS}; i++) {
        if (i >= u_nSpots) break;
        vec4 sp = u_spots[i];
        float d = acos(clamp(dot(N, sp.xyz), -1.0, 1.0));
        float pen = 1.0 - smoothstep(sp.w * 0.85, sp.w * 1.05, d);
        float umb = 1.0 - smoothstep(sp.w * 0.38, sp.w * 0.5, d);
        shade *= 1.0 - 0.42 * pen - 0.4 * umb;
        fac += (1.0 - smoothstep(sp.w * 1.05, sp.w * 3.0, d)) * (1.0 - pen) * (1.0 - m);
    }
    col *= shade;
    col += vec3(1.0, 0.9, 0.7) * 0.35 * min(fac, 1.0);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
}`;

function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [k, v] of [[0, '#fff8e0'], [.07, '#ffe7a0'], [.16, '#ffb34a88'], [.4, '#ff8a3a22'], [1, '#ff700000']]) r.addColorStop(k, v);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

export function createScene(host, labels) {
    const canvas = document.createElement('canvas');
    host.append(canvas);
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true }); }
    catch (e) { canvas.remove(); throw e; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#02050f');
    const camera = new THREE.PerspectiveCamera(38, 1, .5, 4e5);
    camera.up.set(0, 1, 0);                      // ecliptic north, before the controls cache it
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.minDistance = 12; controls.maxDistance = 6000;
    const loader = new THREE.TextureLoader();
    let bodyScale = 1, mode = 'overview', running = true, dirty = true, framedOnce = false;

    // Stars: a fixed random backdrop on a far sphere (decoration, labelled as such on the page).
    {
        let s = 99; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
        const pos = [], col = [];
        for (let i = 0; i < 2500; i++) {
            const u = 2 * rnd() - 1, th = 2 * Math.PI * rnd(), r = Math.sqrt(1 - u * u), b = .25 + .75 * rnd() ** 3;
            pos.push(3e5 * r * Math.cos(th), 3e5 * u, 3e5 * r * Math.sin(th));
            col.push(b * .85, b * .9, b);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true })));
    }

    const tex = (url, srgb, done) => loader.load(url, t => {
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4;
        done(t); dirty = true;
    }, undefined, () => {});
    const shared = { u_sun: { value: new THREE.Vector3(1, 0, 0) }, u_rSun: { value: R_SUN / 1000 }, u_scale: { value: 1 } };
    const earthMat = new THREE.ShaderMaterial({
        vertexShader: BODY_VS, fragmentShader: EARTH_FS,
        uniforms: {
            ...shared, u_moon: { value: new THREE.Vector3(384, 0, 0) }, u_rMoon: { value: R_MOON / 1000 },
            u_day: { value: null }, u_lights: { value: null }, u_water: { value: null },
            u_hasDay: { value: 0 }, u_hasNight: { value: 0 },
        },
    });
    const eu = earthMat.uniforms;
    const earthUrl = f => new URL(`../../assets/earth/${f}`, import.meta.url).href;
    // The day map and water mask arrive together or the oceans glint as grey land.
    let dayT = null, waterT = null;
    const both = () => { if (dayT && waterT) { eu.u_day.value = dayT; eu.u_water.value = waterT; eu.u_hasDay.value = 1; } };
    tex(earthUrl('day-2k.webp'), true, t => { dayT = t; both(); });
    tex(earthUrl('water-2k.webp'), false, t => { waterT = t; both(); });
    tex(earthUrl('lights-2k.webp'), true, t => { eu.u_lights.value = t; eu.u_hasNight.value = 1; });
    const earth = new THREE.Mesh(new THREE.SphereGeometry(R_EARTH / 1000, 128, 96), earthMat);
    earth.matrixAutoUpdate = false;
    // The drawn atmosphere is ~140 km deep (1.022 R), about twice the air that
    // matters to the eye, so the limb reads at planetary scale.
    const ATMO_K = 1.022;
    const atmoU = { u_sun: shared.u_sun, u_R: { value: R_EARTH / 1000 }, u_Rs: { value: R_EARTH / 1000 * ATMO_K } };
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(R_EARTH / 1000 * ATMO_K, 96, 64), new THREE.ShaderMaterial({
        vertexShader: BODY_VS, fragmentShader: ATMO_FS, uniforms: atmoU,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    earth.add(atmo);
    const moonMat = new THREE.ShaderMaterial({
        vertexShader: BODY_VS, fragmentShader: MOON_FS,
        uniforms: {
            u_sun: shared.u_sun, u_rSun: shared.u_rSun, u_scale: shared.u_scale,
            u_center: { value: new THREE.Vector3() }, u_rEarth: { value: R_EARTH / 1000 },
            u_map: { value: null }, u_hasMap: { value: 0 }, u_earthshine: { value: 0 },
            u_umbral: { value: UMBRAL_TRANSMISSION * 4 },
            u_tint: { value: new THREE.Vector3(UMBRAL_TINT.r, UMBRAL_TINT.g, UMBRAL_TINT.b) },
        },
    });
    const mu = moonMat.uniforms;
    // TextureLoader requests CORS by default. Without the map the plain sphere
    // still shows the phase and eclipses; only the libration needs the surface.
    tex(MOON_TEXTURES.surface, true, t => { mu.u_map.value = t; mu.u_hasMap.value = 1; });
    const moon = new THREE.Mesh(new THREE.SphereGeometry(R_MOON / 1000, 96, 64), moonMat);
    moon.matrixAutoUpdate = false;
    scene.add(earth, moon);

    const sunGroup = new THREE.Group();
    // The drawn Sun follows "Bodies ×8" like Earth and the Moon (at true size it
    // is 0.53° across, a few pixels in the opening view). Shadows and eclipses
    // still use its true radius (u_rSun).
    // u_gain: 1.6 is the glare of the wide views; through the Sun telescope 1.0, so
    // the disc is not clipped to white and the limb darkening and regions show.
    const spotU = { u_spots: { value: Array.from({ length: MAX_SPOTS }, () => new THREE.Vector4()) }, u_nSpots: { value: 0 }, u_gain: { value: 1.6 } };
    const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(R_SUN / 1000, 96, 48),
        new THREE.ShaderMaterial({ vertexShader: BODY_VS, fragmentShader: SUN_FS, uniforms: spotU }));
    sunDisc.matrixAutoUpdate = false;
    const sunM = new THREE.Matrix4();
    sunGroup.add(sunDisc);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
    }));
    const glowScale = k => R_SUN / 1000 * (14 + 7 * k);
    glow.scale.setScalar(glowScale(1));
    sunGroup.add(glow);
    scene.add(sunGroup);

    // Shadow cones at TRUE scale: Earth's umbra (converging, ~1.38 million km
    // long) and penumbra (diverging), and the Moon's umbra toward Earth. They
    // are where the eclipse shading above comes from, drawn faint as guides.
    const coneMat = (color, opacity, fadeIn) => new THREE.ShaderMaterial({
        vertexShader: CONE_VS, fragmentShader: CONE_FS,
        uniforms: { u_color: { value: new THREE.Color(color) }, u_opacity: { value: opacity }, u_fadeIn: { value: fadeIn } },
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const makeCone = (mat) => { const m = new THREE.Mesh(new THREE.BufferGeometry(), mat); m.frustumCulled = false; scene.add(m); return m; };
    const earthUmbra = makeCone(coneMat('#d06a40', .09, .35)), earthPenumbra = makeCone(coneMat('#7487d6', .05, .35));
    const moonUmbra = makeCone(coneMat('#d06a40', .14, .12));
    // A truncated cone from radius r0 at the body to r1 at length len, along -dir.
    function setCone(mesh, origin, dir, r0, r1, len) {
        mesh.geometry.dispose();
        const g = new THREE.CylinderGeometry(Math.max(r1, 1e-3), r0, len, 48, 1, true);
        g.translate(0, len / 2, 0);
        mesh.geometry = g;
        mesh.position.copy(origin);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().negate());
    }
    function updateCones() {
        const d = sunPos.length(), s = sunPos.clone().normalize();
        const rS = R_SUN / 1000, rE = R_EARTH / 1000, rM = R_MOON / 1000;
        const lu = rE * d / (rS - rE);                                   // Earth's umbra length
        const reach = Math.min(lu, moonPos.length() * 1.5);
        setCone(earthUmbra, new THREE.Vector3(), s, rE, rE * (1 - reach / lu), reach);
        setCone(earthPenumbra, new THREE.Vector3(), s, rE, rE + reach * (rS + rE) / d, reach);
        const toSun = sunPos.clone().sub(moonPos), dm = toSun.length();
        const lm = rM * dm / (rS - rM);                                  // the Moon's umbra, ~374 000 km
        setCone(moonUmbra, moonPos, toSun.normalize(), rM, 0, lm);
    }

    const sunLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineDashedMaterial({ color: '#ffb072', dashSize: 8, gapSize: 10, transparent: true, opacity: .55 }));
    const moonLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ color: '#abcbe9', transparent: true, opacity: .35 }));
    scene.add(sunLine, moonLine);

    let track = null;
    const trackMat = new THREE.LineBasicMaterial({ color: '#59dcff', transparent: true, opacity: .7 });
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, '#ff5a8c', 3, 1.6);
    arrow.visible = false;
    scene.add(arrow);

    const moonPos = new THREE.Vector3(), sunPos = new THREE.Vector3(), lastMoon = new THREE.Vector3();
    const tmpM = new THREE.Matrix4(), tmpS = new THREE.Matrix4(), tmpV = new THREE.Vector3();

    function applyScale() {
        earth.matrix.copy(tmpM).multiply(tmpS.makeScale(bodyScale, bodyScale, bodyScale));
        earth.matrixWorldNeedsUpdate = true;
        shared.u_scale.value = bodyScale;
        atmoU.u_R.value = R_EARTH / 1000 * bodyScale; atmoU.u_Rs.value = R_EARTH / 1000 * bodyScale * ATMO_K;
        sunDisc.matrix.copy(sunM).multiply(tmpS.makeScale(bodyScale, bodyScale, bodyScale)); sunDisc.matrixWorldNeedsUpdate = true;
        glow.scale.setScalar(glowScale(bodyScale));
    }

    // The Moon's orientation: the IAU 2009 axes by default; live mode hands in
    // DE440's own librations (rows = PA axes in J2000), null outside its data.
    let moonAxesSrc = null;
    const moonAxesFor = jd => {
        const R = moonAxesSrc?.(jd);
        return R ? Float64Array.of(...R[0], ...R[1], ...R[2]) : moonAxes(jd);
    };
    const api = {
        renderer, camera, controls, scene,
        setMoonAxes(fn) { moonAxesSrc = fn; dirty = true; },
        /** Active regions: [{ dir: unit J2000 from the Sun's centre, rad }], or [] for none. */
        setSpots(list) {
            const n = Math.min(list?.length ?? 0, MAX_SPOTS);
            for (let i = 0; i < n; i++) {
                const v = toScene(list[i].dir, tmpV).normalize();
                spotU.u_spots.value[i].set(v.x, v.y, v.z, list[i].rad);
            }
            spotU.u_nSpots.value = n; dirty = true;
        },
        /**
         * jdTdb, jdUt1 and geocentric J2000 Moon / Sun vectors (m). `earth` =
         * earthToJ2000's options (polar motion, DE440 nutation) where known.
         */
        setInstant({ jdTdb, jdUt1, moon: m, sun: s, earth: eo = {} }) {
            toScene(m, moonPos); toScene(s, sunPos);
            bodyMatrix(earthAxes(jdUt1, jdTdb, eo), tmpM);
            // The Sun as it was when the light now arriving left it (~499 s).
            bodyMatrix(sunAxes(jdTdb - Math.hypot(s[0], s[1], s[2]) / 299792458 / 86400), sunM);
            applyScale();
            bodyMatrix(moonAxesFor(jdTdb), moon.matrix);
            moon.matrix.multiply(tmpS.makeScale(bodyScale, bodyScale, bodyScale)).setPosition(moonPos);
            moon.matrixWorldNeedsUpdate = true;
            sunGroup.position.copy(sunPos);
            shared.u_sun.value.copy(sunPos);
            eu.u_moon.value.copy(moonPos);
            mu.u_center.value.copy(moonPos);
            // Earthshine follows Earth's phase as seen from the Moon (full at new Moon).
            const cosE = sunPos.clone().normalize().dot(moonPos.clone().normalize());
            mu.u_earthshine.value = .035 * (1 - cosE) / 2;
            updateCones();
            if (labels.sunDist) labels.sunDist.textContent = `${(sunPos.length() / 1000).toFixed(1)} million km`;
            const dir = sunPos.clone().normalize();
            sunLine.geometry.setFromPoints([new THREE.Vector3(), dir.multiplyScalar(700)]);
            sunLine.computeLineDistances();
            moonLine.geometry.setFromPoints([new THREE.Vector3(), moonPos]);
            if (!framedOnce) { framedOnce = true; api.view('sun', true); }
            if (mode === 'follow') { camera.position.add(moonPos.clone().sub(lastMoon)); controls.target.copy(moonPos); }
            holdSun();
            if (mode === 'telescope' || mode === 'sunscope') aimTelescope();
            lastMoon.copy(moonPos);
            dirty = true;
        },
        /** points: Float32Array of scene positions (x,y,z…). */
        setTrack(points, color) {
            if (track) { scene.remove(track); track.geometry.dispose(); }
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(points, 3));
            trackMat.color.set(color);
            track = new THREE.Line(g, trackMat);
            track.frustumCulled = false;
            if (mode === 'telescope' || mode === 'sunscope') track.layers.set(1);
            scene.add(track); dirty = true;
        },
        setTrackWindow(lo, hi) { if (track) { track.geometry.setDrawRange(lo, Math.max(0, hi - lo + 1)); dirty = true; } },
        /** err: model − reference (m, J2000), or null; magnify: drawn length per metre. */
        setError(err, magnify, target = 'moon') {
            if (!err || !(magnify > 0)) { arrow.visible = false; dirty = true; return; }
            const v = toScene(err.map(x => -x), new THREE.Vector3()).multiplyScalar(UNIT);   // metres, toward the reference
            const len = v.length() * magnify / UNIT;
            arrow.visible = len > .05 && mode !== 'telescope' && mode !== 'sunscope';
            // Earth's orbit is measured about the Sun; in this geocentric scene its
            // error is drawn at Earth (a shift of Earth is the same as an opposite
            // shift of the Sun seen from it).
            if (target === 'earth') arrow.position.set(0, 0, 0); else arrow.position.copy(moonPos);
            arrow.setDirection(v.normalize());
            arrow.setLength(Math.max(len, .05), Math.min(3, len * .3), Math.min(1.6, len * .16));
            dirty = true;
        },
        setBodyScale(k) {
            bodyScale = k; applyScale();
            const e = moon.matrix.elements, p = new THREE.Vector3(e[12], e[13], e[14]);
            const q = new THREE.Quaternion(); moon.matrix.decompose(new THREE.Vector3(), q, new THREE.Vector3());
            moon.matrix.compose(p, q, new THREE.Vector3(k, k, k)); moon.matrixWorldNeedsUpdate = true;
            controls.minDistance = 12 * Math.max(1, k * .5); dirty = true;
        },
        /** 'overview' | 'follow' | 'sun' | 'telescope' | 'sunscope'. The page may START a view, the user's drag ends a held one. */
        view(name, instant) {
            mode = name;
            camera.fov = 38; controls.enabled = true;
            if (name === 'overview') {
                const side = new THREE.Vector3(0, 1, 0).cross(sunPos.clone().normalize()).normalize();
                const pos = side.multiplyScalar(-900).add(new THREE.Vector3(0, 520, 0));
                fly(pos, new THREE.Vector3(), instant);
            } else if (name === 'follow') {
                const away = moonPos.clone().normalize();
                const side = new THREE.Vector3(0, 1, 0).cross(away).normalize();
                fly(moonPos.clone().add(away.multiplyScalar(28 * bodyScale)).add(side.multiplyScalar(18 * bodyScale)).add(new THREE.Vector3(0, 10 * bodyScale, 0)), moonPos.clone(), instant);
            } else if (name === 'sun') {
                fly(sunPose(), new THREE.Vector3(), instant);
            } else if (name === 'telescope' || name === 'sunscope') {
                controls.enabled = false;
                aimTelescope();
            }
            // Through the telescope only the Moon is in view; the guide lines would cross it.
            const scope = name === 'telescope' || name === 'sunscope';
            if (scope) arrow.visible = false;
            glow.visible = name !== 'sunscope';
            spotU.u_gain.value = name === 'sunscope' ? 1 : 1.6;
            if (!scope) camera.clearViewOffset();
            for (const o of [track, sunLine, moonLine, earthUmbra, earthPenumbra, moonUmbra]) if (o) o.layers.set(scope ? 1 : 0);
            camera.updateProjectionMatrix(); dirty = true;
        },
        get mode() { return mode; },
        /** Guides (orbit lines, shadow cones) on or off. */
        setGuides(on) {
            for (const o of [sunLine, moonLine, earthUmbra, earthPenumbra, moonUmbra]) o.visible = on;
            dirty = true;
        },
        /**
         * Test hooks. `earthTexturePoint`: where the day map's (lat, lon) lands in
         * the scene (three's SphereGeometry uv convention, through the drawn mesh)
         * — the gate holds it to the geographic point turned by the ranging chain.
         * `sunSurfaceScreen`: CSS px of the drawn Sun's surface point in J2000
         * direction `dir` from its centre, and whether it faces the camera.
         */
        earthTexturePoint(latDeg, lonDeg) {
            const phi = (lonDeg + 180) / 360 * 2 * Math.PI, th = (90 - latDeg) / 180 * Math.PI, r = R_EARTH / 1000;
            const v = new THREE.Vector3(-r * Math.cos(phi) * Math.sin(th), r * Math.cos(th), r * Math.sin(phi) * Math.sin(th)).applyMatrix4(earth.matrix);
            return [v.x, v.y, v.z];
        },
        sunSurfaceScreen(dir) {
            const n = toScene(dir, new THREE.Vector3()).normalize();
            const p = n.clone().multiplyScalar(R_SUN / 1000 * bodyScale).add(sunPos);
            const facing = n.dot(camera.position.clone().sub(p)) > 0;
            p.project(camera);
            return { x: (p.x + 1) / 2 * canvas.clientWidth, y: (1 - p.y) / 2 * canvas.clientHeight, facing };
        },
        toSceneDir(dir) { const v = toScene(dir, new THREE.Vector3()).normalize(); return [v.x, v.y, v.z]; },
        /** Where the Sun is on screen, for the page and its tests: { onScreen, x, y } in CSS px. */
        sunScreen() {
            camera.updateMatrixWorld();
            tmp.copy(sunPos).project(camera);
            const w = canvas.clientWidth, h = canvas.clientHeight;
            return { onScreen: tmp.z < 1 && Math.abs(tmp.x) <= 1 && Math.abs(tmp.y) <= 1, x: (tmp.x + 1) / 2 * w, y: (1 - tmp.y) / 2 * h };
        },
        resize() {
            const { width, height } = host.getBoundingClientRect();
            if (!width || !height) return;
            renderer.setSize(width, height, false);
            camera.aspect = width / height; camera.updateProjectionMatrix(); dirty = true;
            if (mode === 'telescope' || mode === 'sunscope') aimTelescope();
            holdSun();
        },
        render() { dirty = true; },
        /** Draw now, synchronously: a test can read the frame back in the same task (the buffer is not preserved). */
        renderNow() { placeLabels(); renderer.render(scene, camera); },
        dispose() { running = false; renderer.dispose(); canvas.remove(); },
        get canvas() { return canvas; },
    };

    // The telescopes stand on Earth's surface under the target, ecliptic north
    // up. 'telescope' frames the Moon, 'sunscope' the Sun (its glow sprite is
    // hidden there: it would wash out the disc it is centred on).
    function aimTelescope() {
        const sun = mode === 'sunscope', target = sun ? sunPos : moonPos, r = (sun ? R_SUN : R_MOON) / 1000;
        const dir = target.clone().normalize();
        camera.position.copy(dir.clone().multiplyScalar(R_EARTH / 1000 * bodyScale * 1.001));
        camera.lookAt(target);
        // Frame the disc at about 45 % of the view height.
        const dist = camera.position.distanceTo(target);
        camera.fov = 2 * Math.atan(r * bodyScale / dist) * 180 / Math.PI / .45;
        // On a wide frame the readouts cover the left third: put the disc's
        // centre a little right of the middle, clear of them and of the buttons.
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (w > 1.2 * h) camera.setViewOffset(w, h, -0.12 * w, 0, w, h); else camera.clearViewOffset();
        camera.updateProjectionMatrix();
    }

    let flight = null;
    // The Sun view (the page's opening view). Stand off Earth's night side, up
    // to 20° off the Sun line, looking at Earth: the Sun sits beside it, far
    // behind, a fixed share of the frame's half-width to the right of Earth and
    // a little below it (the readouts sit top-left, the camera buttons
    // top-right), so it stays in frame on a portrait phone too. The pose is a
    // function of the Sun's CURRENT direction and the frame's aspect, and the
    // view HOLDS it: as the clock runs the Sun moves ~1°/day around Earth, and a
    // pose taken once at load let the Sun slide out of frame within seconds of
    // the benchmark's auto-play (2026-12-12: "I want to see the Sun in the
    // default view"). Any drag, zoom or pinch releases it (mode → 'orbit'),
    // like the Moon-follow view — the page may hold this framing only until the
    // user takes the camera. The distance is fixed (the Moon's apogee × 2.6
    // < 1150), so the frame does not breathe with the Moon's distance.
    function sunPose() {
        const s = sunPos.clone().normalize(), up = new THREE.Vector3(0, 1, 0);
        const side = up.clone().cross(s).normalize();
        const half = Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect);
        const a = Math.max(6 * Math.PI / 180, Math.min(20 * Math.PI / 180, .6 * half));
        const D = 1150 / Math.min(1, camera.aspect);
        return s.clone().multiplyScalar(-Math.cos(a) * D).add(side.multiplyScalar(-Math.sin(a) * D)).add(up.multiplyScalar(-D * .07));
    }
    function holdSun() {
        if (mode !== 'sun') return;
        if (flight) { flight.p1 = sunPose(); return; }
        camera.position.copy(sunPose()); controls.target.set(0, 0, 0); controls.update();
    }
    function fly(pos, target, instant) {
        if (instant) { camera.position.copy(pos); controls.target.copy(target); controls.update(); return; }
        flight = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now() };
    }
    controls.addEventListener('start', () => {
        flight = null;
        if (mode === 'telescope' || mode === 'sunscope') api.view('overview');
        else if (mode === 'follow' || mode === 'sun') {
            mode = 'orbit';
            // The page's view buttons follow: no preset is pressed once the user holds the camera.
            canvas.dispatchEvent(new CustomEvent('viewchange', { bubbles: true, detail: mode }));
        }
    });
    controls.addEventListener('change', () => { dirty = true; });

    const tmp = new THREE.Vector3();
    function placeLabels() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        const placed = [];
        for (const [el, obj, r] of [[labels.earth, new THREE.Vector3(), R_EARTH / 1000 * bodyScale],
            [labels.moon, moonPos, R_MOON / 1000 * bodyScale], [labels.sun, sunPos, R_SUN / 1000 * bodyScale]]) {
            if (!el) continue;
            tmp.copy(obj).project(camera);
            const visible = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1 && mode !== 'telescope' && mode !== 'sunscope';
            el.hidden = !visible;
            if (!visible) continue;
            const d = camera.position.distanceTo(obj), px = Math.max(r / d / Math.tan(camera.fov * Math.PI / 360) * h / 2, 4);
            const x = (tmp.x + 1) / 2 * w, cy = (1 - tmp.y) / 2 * h, lw = el.offsetWidth + 8, lh = el.offsetHeight + 2;
            // Below the body, unless that lands on a label already placed: then above it.
            let y = cy + px + 6;
            if (placed.some(q => Math.abs(q.x - x) < (lw + q.w) / 2 && Math.abs(q.y - y) < lh)) y = cy - px - 6 - lh;
            placed.push({ x, y, w: lw });
            el.style.transform = `translate(${x}px, ${y}px) translate(-50%, 0)`;
        }
        // The Sun's edge marker: where to turn to find it when it is out of frame.
        const edge = labels.sunEdge;
        if (!edge) return;
        const v = tmp.copy(sunPos).applyMatrix4(camera.matrixWorldInverse);    // view space, -z ahead
        const ndc = sunPos.clone().project(camera);
        const inFrame = v.z < 0 && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1;
        edge.hidden = inFrame || mode === 'telescope' || mode === 'sunscope';
        if (edge.hidden) return;
        let dx = v.x, dy = v.y;
        if (v.z < 0) { dx = ndc.x * camera.aspect; dy = ndc.y; }
        const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
        // Keep clear of the camera buttons on the right and the readouts at the top.
        const left = 90, right = w - 90, top = 70, bottom = h - 70;
        const cx = (left + right) / 2, cy = (top + bottom) / 2;
        const k = Math.min((right - left) / 2 / Math.max(Math.abs(dx), 1e-6), (bottom - top) / 2 / Math.max(Math.abs(dy), 1e-6));
        let x = cx + dx * k, y = cy - dy * k;
        // Slide off any readout it would cover (the page's own panels).
        const host0 = canvas.getBoundingClientRect(), bw = edge.offsetWidth / 2 + 6, bh = edge.offsetHeight / 2 + 6;
        for (const r of avoidRects()) {
            const l = r.left - host0.left, t = r.top - host0.top, rr = l + r.width, bb = t + r.height;
            if (x + bw < l || x - bw > rr || y + bh < t || y - bh > bb) continue;
            if (Math.abs(dx) >= Math.abs(dy)) y = (y < (t + bb) / 2 && t - bh > 0) ? t - bh : bb + bh;
            else x = (x < (l + rr) / 2 && l - bw > 0) ? l - bw : rr + bw;
        }
        edge.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        edge.style.setProperty('--ang', `${Math.atan2(-dy, dx)}rad`);
    }

    function avoidRects() {
        const root = host.parentElement;
        if (!root) return [];
        return [...root.querySelectorAll('.hud, .live-hud, .views, .tides')]
            .filter(e => e.offsetParent !== null).map(e => e.getBoundingClientRect()).filter(r => r.width > 0);
    }

    function loop(now) {
        if (!running) return;
        requestAnimationFrame(loop);
        if (flight) {
            const k = Math.min(1, (now - flight.start) / 900), e = k * k * (3 - 2 * k);
            camera.position.lerpVectors(flight.p0, flight.p1, e);
            controls.target.lerpVectors(flight.t0, flight.t1, e);
            if (k >= 1) flight = null;
            dirty = true;
        }
        if (controls.enabled) controls.update();
        if (!dirty) return;
        dirty = false;
        placeLabels();
        renderer.render(scene, camera);
    }
    new ResizeObserver(() => api.resize()).observe(host);
    api.resize();
    requestAnimationFrame(loop);
    return api;
}
