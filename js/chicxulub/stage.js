/**
 * chicxulub/stage.js — the 3-D stage. A RENDERER of scene-model.js.
 * ═══════════════════════════════════════════════════════════════════════════
 * 1 scene unit = 1 km, true scale. Axes: +x east, +y up, +z SOUTH (so north
 * is −z and the map reads north-up from the default camera).
 *
 * It computes no physics: every position, radius, height and opacity is read
 * from the kernel at the current time. The one display choice it owns is the
 * VERTICAL EXAGGERATION of the ground (×1 by default; the toggle says ×5) —
 * and a LOW SUN (19°) with cast shadows, so the shallow basin's terraces read at ×1 —
 * the body, the fireball and the curtain are never exaggerated. The sea's surface is
 * the kernel's level (seaField) on the same grid, raised with the ground's exaggeration;
 * its colour by depth and the brown of the inflow are display. The seismic
 * ripple crossing the ground is seismic.js's own displacement, magnified by
 * seismic.js `SHAKE_DRAWN_X` (printed on the stage while it is drawn): at
 * true scale a few metres of motion on a 900 km disc is invisible.
 *
 * camera.up stays +Y and OrbitControls is built ONCE (the r160 orbit-axis scar
 * cannot occur). Presets are one-shot tweens that any drag, wheel or pinch
 * cancels: the page may START a flight, it may not HOLD the camera.
 * Rendering is ON DEMAND (time change, camera change, resize) — nothing is
 * drawn while the picture is not changing.
 *
 * The ATMOSPHERE (atmosphere.js): after contact the hot tunnel the body cut
 * glows and widens, the vapour plume vents up it (both SKETCH, the kernel's
 * PLUME/WAKE), and on the planet a dust veil spreads with the debris front at
 * an opacity that is the kernel's display stretch of the dust's optical depth
 * (veilState) — drawn only from far enough out that it is not a ceiling over
 * the local scene, and never opaque.
 *
 * THE CRATER FORMING is published shock physics (crater-runs.js, through scene-model.js): the
 * hole opens where the body touched down, uprange of the final centre, so everything about it
 * is coloured by distance from the HOLE's centre, not the origin. THE CUT (setCut) removes the
 * ground on the viewer's side of the asteroid's path and shows the run's rock (stage-section.js).
 *
 * THE LIGHT is light.js's: a table of what is left of the Sun, the falling rock's glow and the melt's light at every distance from
 * the crater, and the fireball as a ball of light, read by every material through stage-air.js. No camera goes into it. The camera
 * sets only the exposure and the white balance (closeIris), and both are display.
 *
 * Only built-in three.js materials are used on the ground, so the renderer's tone curve and
 * output encode apply to every pixel through three's own chunks.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as OP from './opening.js';
import { createWave } from './stage-wave.js';
import { readField, surfaceKm } from './sea-wave.js';
import * as SM from './scene-model.js';
import { wavefrontsAt, rippleM, SHAKE_DRAWN_X } from './seismic.js';
import * as AT from './atmosphere.js';
import { IMPACT_LAT_DEG } from './dust-zonal.js';
import * as PM from './paleo-map.js';
import * as PG from './paleo-globe.js';
import * as GL from './glow.js';
import * as LT from './light.js';
import { createAir, AIR_DISPLAY, NOISE_GLSL, SEA_OPTICS_GLSL, seaOptics } from './stage-air.js';
import * as SA from './sea-air.js';
import * as CR from './crater-runs.js';
import { createSection, SECTION_COLORS } from './stage-section.js';
import * as RK from './rock.js';
import { groundRock, createBlocks, blockColour, createAsteroid } from './stage-rock.js';
import { createClimb } from './stage-climb.js';
import * as AS from './ascent.js';
import * as AF from './after.js';
import { declination, monthAt } from './seasons.js';

// ground mesh: uniform 0.5 km rings across the crater and its rim (the terraces are a few km wide), stretching beyond
const INNER_KM = 112, INNER_RINGS = 224, RINGS = INNER_RINGS + 70, SEGS = 288;
// the sea floor: carbonate-platform sediment (display). It shows only where the sea has been thrown off it.
const GROUND = new THREE.Color('#6a6557'), GROUND_LINE = new THREE.Color('#5b7896');
const HOT = new THREE.Color('#ff7a2a'), ROCK = new THREE.Color('#6b6258'), BLANKET = new THREE.Color('#8a8378');
const GRANITE = new THREE.Color('#c9a99a');       // the peak ring is uplifted granite (pink-grey, display)
const DEEP = new THREE.Color('#1d1814'), RIDGE = new THREE.Color('#a39a8c'), MELT = new THREE.Color('#ffb15a');
// a fragment's colour by the time since it left the ground: white-hot melt and vapour → orange → rock dust
const FRAG_HOT = new THREE.Color('#fff1cf'), FRAG_WARM = new THREE.Color('#ff8a3a'), FRAG_COOL = new THREE.Color('#8f8476');
// the sea: its colour by depth is the planet's (paleo-globe.js); the inflow brown with debris (display; silt fade is the kernel's)
const FOAM = new THREE.Color('#dfeaec'), SILT = new THREE.Color('#9a8160');
const FIRE_HOT = new THREE.Color('#fff3d8'), FIRE_MID = new THREE.Color('#ff9440'), FIRE_SMOKE = new THREE.Color('#4a3a33');

function label(text, { size = 46, color = '#cfd6ea' } = {}) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    g.font = `600 ${size}px Segoe UI, system-ui, sans-serif`;
    c.width = Math.ceil(g.measureText(text).width) + 24; c.height = size + 22;
    g.font = `600 ${size}px Segoe UI, system-ui, sans-serif`; g.fillStyle = color; g.textBaseline = 'middle';
    g.fillText(text, 12, c.height / 2);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));      // (print, not light: the iris must not dim it)
    s.userData.aspect = c.width / c.height;
    s.renderOrder = 10;
    return s;
}
function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.25, 'rgba(255,214,150,.75)'); grd.addColorStop(0.7, 'rgba(255,120,40,.12)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** A soft round dot for the fragments (white; the colour is per vertex). */
function dotTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.45, 'rgba(255,255,255,.55)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
}
/** A soft halo for the planet's limb (display only: the air is ~100 km thick, drawn wider so it reads). */
function haloTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.86, 'rgba(0,0,0,0)'); grd.addColorStop(0.9, 'rgba(110,160,255,.55)'); grd.addColorStop(0.93, 'rgba(70,120,230,.22)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const WATER_SHINE = '#2a2f36';
const R_KM = 6371, GLOBE_SINK_KM = 2;            // the globe sits just under the local ground disc
// … with a hole under the crater, or an exaggerated basin's floor sinks below it and the globe hides it
const GLOBE_HOLE_RAD = 300 / R_KM;   // (set to 0 to see the bug: the ×5 floor vanishes under the globe)
// The three seismic fronts are one family (greens, light → dark = fast → slow);
// the others keep the validated dark slots + a neutral. Each ring is labelled.
const FRONTS = [
    { key: 'P', label: 'P waves (through the Earth)', color: '#a6ecd0', az: 225, wave: true },
    { key: 'S', label: 'S waves', color: '#4cc79c', az: 190, wave: true },
    { key: 'R', label: 'surface waves', color: '#199e70', az: 205, wave: true },
    { key: 'debris', label: 'falling debris', color: '#d95926', az: 250 },
    { key: 'blast', label: 'air blast', color: '#f3f5ff', az: 160 },
    { key: 'tsunami', label: 'tsunami', color: '#3987e5', az: 115 },
];

/** A ring with a dot, for the small view's two markers. */
function markerTexture(color) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    g.lineWidth = 12; g.strokeStyle = 'rgba(4,7,15,.75)'; g.beginPath(); g.arc(32, 32, 21, 0, 7); g.stroke(); g.lineWidth = 6; g.strokeStyle = color; g.beginPath(); g.arc(32, 32, 21, 0, 7); g.stroke(); g.fillStyle = color; g.beginPath(); g.arc(32, 32, 7, 0, 7); g.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** A software rasteriser gets the cheap rung of the air (fewer march steps); a GPU the full one. */
function softwareGL(renderer) {
    try { const gl = renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return /swiftshader|llvmpipe|software/i.test(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''); } catch { return false; }
}

export function createStage(canvas, tl, { latDeg = 21.3, onUserMove = null, onSettle = null, quake = null, sites = [], air: airOn = true, quality = null } = {}) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const EXPOSURE = 1.05;
    renderer.toneMappingExposure = EXPOSURE;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#04070f');
    const legacyFog = new THREE.Fog('#04070f', 900, 2600);   // the old distance fade, used only with the air switched off
    scene.fog = airOn ? null : legacyFog;
    const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 6000);
    const SKY = new THREE.Color('#04070f');
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 12; controls.maxDistance = 42000; controls.maxPolarAngle = Math.PI * 0.497;

    const hemi = new THREE.HemisphereLight('#9fb6d8', '#141a26', 0.9); scene.add(hemi);
    const SUN_INTENSITY = 2.2, sun = new THREE.DirectionalLight('#fff3df', SUN_INTENSITY); sun.position.set(...LT.STAGE_SUN); scene.add(sun);
    // low sun, cast shadows: the scarps and the rim throw shadows kilometres long, which is how relief this shallow reads
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -240, right: 240, top: 240, bottom: -240, near: 200, far: 1200 });
    sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.9;
    scene.add(sun.target);
    const flash = new THREE.PointLight('#ffb070', 0, 0, 0); flash.position.set(0, 30, 0); scene.add(flash);

    // ── ground: a polar grid, dense near the centre ──────────────────────────
    const ringR = new Float32Array(RINGS + 1);
    for (let i = 0; i <= RINGS; i++) ringR[i] = i <= INNER_RINGS ? INNER_KM * i / INNER_RINGS
        : INNER_KM + (SM.SCENE_RADIUS_KM - INNER_KM) * ((i - INNER_RINGS) / (RINGS - INNER_RINGS)) ** 1.5;
    const nV = 1 + RINGS * SEGS, pos = new Float32Array(nV * 3), col = new Float32Array(nV * 3), idx = [];
    const vr = new Float32Array(nV), va = new Float32Array(nV);
    for (let i = 1; i <= RINGS; i++) for (let j = 0; j < SEGS; j++) {
        const k = 1 + (i - 1) * SEGS + j, a = j / SEGS * Math.PI * 2;
        pos[3 * k] = ringR[i] * Math.sin(a); pos[3 * k + 2] = -ringR[i] * Math.cos(a); vr[k] = ringR[i]; va[k] = a;
    }
    for (let j = 0; j < SEGS; j++) idx.push(0, 1 + j, 1 + (j + 1) % SEGS);
    for (let i = 1; i < RINGS; i++) for (let j = 0; j < SEGS; j++) {
        const a = 1 + (i - 1) * SEGS + j, b = 1 + (i - 1) * SEGS + (j + 1) % SEGS, c = a + SEGS, d = b + SEGS;
        idx.push(a, c, b, b, c, d);
    }
    // the surface-wave numbers at each ring of the ground (the kernel's; null inside the near field)
    const ringWave = Array.from(ringR, (r) => (quake && r >= quake.nearFieldKm ? quake.at(r) : null));
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    gGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    gGeo.setIndex(idx);
    // drawn in the vertex shader, so they cast no shadow: the seismic ripple (×SHAKE_DRAWN_X) and its radial slope; and the lining's temperature
    const aRip = new THREE.BufferAttribute(new Float32Array(nV), 1), aRipSlope = new THREE.BufferAttribute(new Float32Array(nV), 1), aGlowK = new THREE.BufferAttribute(new Float32Array(nV), 1);
    gGeo.setAttribute('aRip', aRip); gGeo.setAttribute('aRipSlope', aRipSlope); gGeo.setAttribute('aGlowK', aGlowK);
    // which rock lies there (rock.js: sea-floor rock, peak-ring rock, melt lining; the 4th is thrown-out cover), and how much longer the way to it is than level ground
    const aRock = new THREE.BufferAttribute(new Float32Array(nV * 4), 4), aRkRise = new THREE.BufferAttribute(new Float32Array(nV), 1); for (let k = 0; k < nV; k++) aRock.array[4 * k] = 1;
    gGeo.setAttribute('aRock', aRock); gGeo.setAttribute('aRkRise', aRkRise);
    // The local disc ends at SCENE_RADIUS_KM: over its last stretch both its ground and its sea fade out, and the planet under them
    // (which carries the same sea floor there, paleo-globe.js) shows through — no edge. `setEdgeFade(false)` is the browser gate's control.
    // (the ground goes first: with both half gone at once the dark sea floor showed through as a ring)
    const EDGE = { ground: [320, 375], sea: [400, 456] }, uEdgeOn = { value: 1 };
    const edgeGlsl = ([a, b]) => `gl_FragColor.a *= 1.0 - uEdgeOn * smoothstep(${a}.0, ${b}.0, length(vAirW.xz));`;
    const ground = new THREE.Mesh(gGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.FrontSide, transparent: true, forceSinglePass: true }));
    ground.renderOrder = -5;                         // (after the sky, before everything else that is seen through)
    ground.castShadow = ground.receiveShadow = true;
    scene.add(ground);

    // ── the sea: the same grid, its surface the kernel's level (NaN = dry, drawn transparent under the ground) ──
    const wPos = new Float32Array(nV * 3), wCol = new Float32Array(nV * 4), wNrm = new Float32Array(nV * 3);
    for (let k = 0; k < nV; k++) { wPos[3 * k] = pos[3 * k]; wPos[3 * k + 2] = pos[3 * k + 2]; wNrm[3 * k + 1] = -1; }   // the grid winds clockwise seen from above: up is its BACK face, and three flips a back face's normal
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
    wGeo.setAttribute('normal', new THREE.BufferAttribute(wNrm, 3));
    wGeo.setAttribute('color', new THREE.BufferAttribute(wCol, 4));
    wGeo.setIndex(idx);
    wGeo.setAttribute('aRip', aRip); wGeo.setAttribute('aRipSlope', aRipSlope);
    // the tsunami's height over each point of the grid (sea-wave.js), for what is decided point by point here; the surface itself reads it on the graphics card (stage-wave.js)
    const waveAt = new Float32Array(nV);
    const water = new THREE.Mesh(wGeo, new THREE.MeshPhongMaterial({ vertexColors: true, transparent: true, depthWrite: false, shininess: 90, specular: WATER_SHINE, side: THREE.BackSide }));      // (its top only: drawn from both sides, the underside of the wave's far slope was painted over its near face)
    water.receiveShadow = false; water.renderOrder = 1;
    scene.add(water);

    // ── the planet: a sphere with a graticule, true radius, the crater on top ──
    // The 66 Ma continents are laid on it by setPaleoMap (the plate model's crust, baked by
    // scripts/build-chicxulub-paleo-map.mjs); without them the planet is plain ocean-blue.
    const centre = new THREE.Vector3(0, -R_KM, 0);
    const OCEAN = new THREE.Color('#1c4a6e');        // the open ocean on the globe, the colour the local sea runs out to (display)
    const globeMat = new THREE.MeshStandardMaterial({ color: OCEAN, roughness: 0.95, metalness: 0 });
    const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true;
    const PGU = { uPgZone: { value: blank }, uPgYears: { value: new THREE.Vector2(0, 0) }, uPgMap: { value: blank }, uPgWave: { value: blank }, uPgFlood: { value: blank }, uPgFrame: { value: new THREE.Matrix3() }, uPgReady: { value: 0 }, uPgOn: { value: 1 }, uPgWaveOn: { value: 0 }, uPgHours: { value: 0 }, uPgNear: { value: new THREE.Vector2(450, 0) },
        uPgFloodInk: { value: 1 }, uPgMapGrid: { value: new THREE.Vector4() }, uPgWaveGrid: { value: new THREE.Vector4() } };
    // ── the air: EarthView's sky and haze, the emission march, the glowing re-entry shell (stage-air.js) ──
    const sunDir = sun.position.clone().normalize(), HOT_RAMP = LT.hotLut(256), lowTier = (quality ?? (softwareGL(renderer) ? 'low' : 'high')) === 'low';
    const air = createAir({ centre, sunDir, hot: HOT_RAMP, hotRange: GL.LUT_RANGE_K, glowColour: LT.hotColour(GL.GLOW.spheruleK), glowOnGround: LT.softened(LT.hotColour(GL.GLOW.spheruleK)), shellShare: LT.SHELL_SHARE, nodes: LT.LIGHT.nodes, quality: quality ?? (softwareGL(renderer) ? 'low' : 'high'), shellKm: GL.GLOW.shellKm });
    scene.add(air.sky); scene.add(air.emit);
    // The local scene is a flat disc, true to a few km near the crater. Seen from far off along the ground its edge would stand 16 km above
    // the sea it should lie on, so for the climb (stage-climb.js) it is laid on the sphere. (off: the gate's control)
    const uBend = { value: 0 };
    const RIPPLE = { vertexHead: 'attribute float aRip; attribute float aRipSlope; uniform float uBend;', vertexMove: `transformed.y += aRip; if (uBend > 0.0) { float bd = dot(position.xz, position.xz); transformed.y -= uBend * bd / (${R_KM}.0 + sqrt(${R_KM}.0 * ${R_KM}.0 - bd)); }`,
        // (the grid winds clockwise seen from above, so the stored normal is the DOWN one three flips: the tilt is added, not subtracted)
        vertexNormal: 'objectNormal = normalize(objectNormal + aRipSlope * vec3(normalize(position.xz + vec2(1e-6)), 0.0).xzy);' };
    const RG = groundRock({ fine: !lowTier });
    air.applyAir(ground.material, { ...RIPPLE, uniforms: { uEdgeOn, uBend, ...RG.uniforms }, fragmentLast: edgeGlsl(EDGE.ground), vertexHead: `${RIPPLE.vertexHead} attribute float aGlowK; varying float vGlowK; ${RG.vertexHead}`, vertexMove: `${RIPPLE.vertexMove} vGlowK = aGlowK; ${RG.vertexMove}`,
        fragmentHead: `uniform float uEdgeOn; varying float vGlowK;\n${RG.fragmentHead}`, fragmentColour: RG.fragmentColour, fragmentNormal: RG.fragmentNormal,
        // the lining glows at its own temperature (glow.js meltTemperatureK), in Planck's colour and at the brightness that goes with it (light.js)
        fragmentEmissive: `if (vGlowK > 1.0) { totalEmissiveRadiance += chxHot(vGlowK); chxHotShare = 1.0; } ${RG.fragmentEmissive}` });
    // the sea also carries the tsunami (scene-model.js tsunamiSurfaceKm: the shallow-water run), at true height
    // (the wave before the ripple and the climb's bend: both go by where a point is drawn)
    const WAVE = createWave({ fine: !lowTier, sun: LT.STAGE_SUN });
    air.applyAir(water.material, { ...RIPPLE, vertexHead: `${RIPPLE.vertexHead} ${WAVE.vertexHead}`, vertexMove: `${WAVE.vertexMove} ${RIPPLE.vertexMove}`,
        // the sea is a mirror at a glancing angle: the sky model along the reflected ray, the glowing shell, the Sun's glint (stage-air.js)
        fragmentHead: `uniform float uEdgeOn;\n${NOISE_GLSL}\n${PG.PLANET_GLSL}\n${WAVE.fragmentHead}`, fragmentLit: seaOptics('smoothstep(0.02, 0.3, gl_FragColor.a) * (1.0 - 0.9 * wvFoam)'), fragmentLast: edgeGlsl(EDGE.sea), uniforms: { ...PGU, ...WAVE.uniforms, uEdgeOn, uBend },
        // from far out the sea of the local disc is painted with the computed wave like the rest of the ocean
        fragmentColour: `if (uPgReady > 0.5 && uPgWaveOn > 0.0) { vec3 pn = normalize(vAirW - uAirCentre); vec3 pw = pgWaveAt(pgLatLon(pn), pgLag(pn)); pw.x *= uPgWaveOn * smoothstep(80.0, 115.0, length(vAirW.xz)) * pgOutside(pn); diffuseColor.rgb = mix(diffuseColor.rgb, pgWavePaint(pw), pw.x); }\n${WAVE.fragmentColour}`,
        fragmentNormal: WAVE.fragmentNormal,
    });
    // the planet paints itself (paleo-globe.js): the 66 Ma map's height gives the colour, the coast and the relief's lean; the sea is the
    // same mirror as the local one; the computed tsunami and the ground it went over are painted on it, never on dry land
    const light = air.quality === 'low';     // no graphics card: fewer octaves, and the ocean mirrors the Sun but not the sky (at planet scale the sky's share is a rim)
    const planetPatch = (fine, cover = 'pgO.sea * (1.0 - 0.7 * pgO.wave)') => ({ uniforms: PGU, fragmentHead: `${light ? '#define PG_OCT 3\n' : ''}${NOISE_GLSL}\n${PG.PLANET_GLSL}\nPgLook pgO; float pgPx;`,
        fragmentColour: 'pgPx = length(fwidth(vAirW)); if (uPgReady > 0.5) { pgO = pgLook(normalize(vAirW - uAirCentre)); diffuseColor.rgb = pgO.rgb; } else { pgO.sea = 0.0; pgO.wave = 0.0; pgO.normal = vec3(0.0, 1.0, 0.0); }',
        fragmentNormal: 'if (uPgReady > 0.5) normal = normalize((viewMatrix * vec4(pgO.normal, 0.0)).xyz);',
        // a painted wave is a measurement on a map: it keeps a little light of its own, so it reads on the night side too
        fragmentEmissive: 'totalEmissiveRadiance += diffuseColor.rgb * pgO.wave * 0.10;',
        fragmentLit: light ? 'if (pgO.sea > 0.5) { vec3 lV = normalize(cameraPosition - vAirW); gl_FragColor.rgb += esSunTrans(airP, uAirSun) * (pow(max(dot(reflect(-lV, normalize(airP)), uAirSun), 0.0), 28.0) * 0.02 * uSeaGlint * 0.28 * uAirGain * chxSun * chxK); }'
            : seaOptics(cover, '1.0 - smoothstep(0.3, 1.2, pgPx)', 'mix(600.0, 28.0, smoothstep(0.5, 8.0, pgPx))', fine) });
    air.applyAir(globeMat, planetPatch());
    const globe = new THREE.Mesh(new THREE.SphereGeometry(R_KM - GLOBE_SINK_KM, 160, 100, 0, Math.PI * 2, GLOBE_HOLE_RAD, Math.PI - GLOBE_HOLE_RAD), globeMat);
    globe.position.copy(centre); scene.add(globe);
    // (the drawn halo is the old limb, kept for the air-off view: with the air on the limb is the sky model's own, at true thickness)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    halo.position.copy(centre); halo.scale.setScalar(2 * R_KM / 0.9 * 1.0); halo.renderOrder = -1; scene.add(halo);
    const phi = latDeg * Math.PI / 180;
    const pole = new THREE.Vector3(0, Math.sin(phi), -Math.cos(phi));           // north is −z, up is +y
    const eqX = new THREE.Vector3(1, 0, 0), eqY = new THREE.Vector3().crossVectors(pole, eqX);
    const onGlobe = (lat, lon, lift = 4) => new THREE.Vector3().addScaledVector(pole, Math.sin(lat)).addScaledVector(eqX, Math.cos(lat) * Math.cos(lon)).addScaledVector(eqY, Math.cos(lat) * Math.sin(lon)).multiplyScalar(R_KM + lift).add(centre);
    const gratPts = [];     // (about the map's own pole once the map is here: setPlanet)
    for (let la = -60; la <= 60; la += 30) for (let k = 0; k < 180; k++) gratPts.push(onGlobe(la * Math.PI / 180, k * 2 * Math.PI / 180), onGlobe(la * Math.PI / 180, (k + 1) * 2 * Math.PI / 180));
    for (let lo = 0; lo < 360; lo += 30) for (let k = -88; k < 88; k += 2) gratPts.push(onGlobe(k * Math.PI / 180, lo * Math.PI / 180), onGlobe((k + 2) * Math.PI / 180, lo * Math.PI / 180));
    const graticule = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gratPts), new THREE.LineBasicMaterial({ toneMapped: false, color: GROUND_LINE, transparent: true, opacity: 0.32, depthWrite: false }));
    scene.add(graticule);   // (no depth write: at opacity 0 a faded line still wrote depth and cut a dark seam through the sea drawn after it)
    // the four fronts: small circles about the impact point
    const frontObjs = FRONTS.map((f) => {
        const line = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(257 * 3), 3)), new THREE.LineBasicMaterial({ toneMapped: false, color: f.color, transparent: true, opacity: 0.95 }));
        line.frustumCulled = false; scene.add(line);
        const tag = label(f.label, { color: f.color }); Object.assign(tag.userData, { px: 15, rank: 1, onPlanet: true }); scene.add(tag);
        return { ...f, line, tag };
    });
    const ringPoint = (deltaRad, azDeg, lift) => { const a = azDeg * Math.PI / 180, r = R_KM + lift; return new THREE.Vector3(r * Math.sin(deltaRad) * Math.sin(a), r * Math.cos(deltaRad) - R_KM, -r * Math.sin(deltaRad) * Math.cos(a)); };
    // places the page asks about, and the antipode: first where the page's own plate model puts them, then — once the map is here —
    // where the map's does (the two differ by 80–400 km, and a place has to stand on the land that is drawn: paleo-globe.js)
    const placeSite = (dot, tag, dDeg, bDeg) => { dot.position.copy(ringPoint(dDeg * Math.PI / 180, bDeg, 12)); tag.position.copy(ringPoint(dDeg * Math.PI / 180, bDeg, 12)); };
    const siteObjs = [...sites, { key: 'antipode', label: 'antipode', rKm: SM.HALF_CIRCUMFERENCE_KM, bearingDeg: 0 }].map((st) => {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ toneMapped: false, color: st.key === 'antipode' ? '#f3f5ff' : '#ffb070', transparent: true, opacity: 0.95 }));
        scene.add(dot);
        const tag = label(st.label, { color: st.key === 'antipode' ? '#f3f5ff' : '#ffc890' }); Object.assign(tag.userData, { px: 14, rank: 2, onPlanet: true, below: 14 }); scene.add(tag);
        placeSite(dot, tag, st.rKm / R_KM * 180 / Math.PI, st.bearingDeg);
        return { ...st, dot, tag, wave: quake ? quake.at(Math.min(st.rKm, SM.HALF_CIRCUMFERENCE_KM)) : null };
    });

    // THE FALLBACK if the map does not load (setPaleoMap): continental CRUST (land or shallow sea) and today's coastlines
    // carried back on their plates — neither is a 66 Ma shoreline. Positions are the baked plate model's;
    // this only lays them on the globe (lift clears the globe by 6 km: depth precision at 40 000 km is ~1 km).
    const LAND = new THREE.Color('#857d5c');
    const landMat = new THREE.MeshStandardMaterial({ color: LAND, roughness: 0.95, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    air.applyAir(landMat);
    const land = new THREE.Mesh(new THREE.BufferGeometry(), landMat); land.visible = false; scene.add(land);
    // the computed tsunami on the planet (setTsunami): where each ray's water has been, coloured by the highest wave
    // the run recorded there, and the front as a line. Positions, times and heights are the baked run's.
    // It is painted by the planet's own shader (paleo-globe.js pgWaveAt); this keeps the run's cells for the front's label and the counts.
    let tsu = null, runSites = null, planet = null, mapDepthKm = null;
    const TSU_BAND_S = 1500;      // cells the front crossed within this long count as the front
    const halfTex = (data, w, h, filter = THREE.LinearFilter) => {
        const half = new Uint16Array(data.length); for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
        const t = new THREE.DataTexture(half, w, h, data.length === 2 * w * h ? THREE.RGFormat : THREE.RGBAFormat, THREE.HalfFloatType); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.minFilter = t.magFilter = filter; t.needsUpdate = true; return t;
    };
    function buildTsunami(d) {
        const w = PG.waveField(d), n = w.nx * w.ny, px = new Float32Array(2 * n);
        for (let q = 0; q < n; q++) { px[2 * q] = w.hours[q]; px[2 * q + 1] = w.show[q]; }
        PGU.uPgWave.value = halfTex(px, w.nx, w.ny); PGU.uPgWaveGrid.value.set(w.latS, w.lon0, w.stepDeg, w.ny);
        tsu = { ...d, n: d.nx * d.ny, key: null, wetCells: 0, frontCells: 0, tagAt: -1 };
    }
    function updateTsunami(t, tagAz) {
        const on = !!tsu && !!planet && S.tsunami && t > 0;
        S.tsuWant = on; PGU.uPgHours.value = t / 3600;
        if (!on) return false;
        const key = Math.round(t);
        if (tsu.key !== key) {
            tsu.key = key; let wet = 0, front = 0, best = -1, bd = 999;
            for (let q = 0; q < tsu.n; q++) {
                const a = tsu.arriveS[q]; if (!(a <= t) || !(tsu.depthM[q] > 0)) continue;
                wet++; if (t - a >= TSU_BAND_S) continue;
                front++; const dd = Math.abs(((tsu.bDeg[q] - tagAz + 540) % 360) - 180); if (dd < bd) { bd = dd; best = q; }
            }
            tsu.wetCells = wet; tsu.frontCells = front; tsu.tagAt = best;
        }
        return true;
    }
    // THE FLOODED LAND (run-up.js, baked). Near the crater the lines came straight from the source, 3° apart: the ground each one went
    // over is painted on the land, bearing by bearing. Far coasts were sampled one line at a time: a dot at each, coloured by how high
    // the water climbed. Both fade once the run's last hour is past — how the water drained is not modelled.
    const runDots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, map: dotTexture(), fog: false }));
    runDots.frustumCulled = false; runDots.renderOrder = 2; runDots.visible = false; scene.add(runDots);
    const [RUN_LO, RUN_HI] = SM.RUNUP_RAMP.map((c) => new THREE.Color(c));
    function buildRunUp(sites) {
        const live = sites.filter((s) => s.arriveS !== null && s.inlandKm > 0), far = live.filter((s) => !s.direct), n = 720;
        PGU.uPgFlood.value = halfTex(PG.floodByBearing(sites, 0, { n }), n, 1, THREE.NearestFilter);
        const p = new Float32Array(far.length * 3), c = new Float32Array(far.length * 4), col = new THREE.Color();
        far.forEach((s, q) => { const v = ringPoint(s.d0 * Math.PI / 180, s.b0, 9); p.set([v.x, v.y, v.z], 3 * q); col.copy(RUN_LO).lerp(RUN_HI, SM.runupShow(s.runupM)); c.set([col.r, col.g, col.b, 0], 4 * q); });
        runDots.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 4)); runDots.geometry = g;
        runSites = { live, far, key: null, shown: 0, ink: 0 };
    }
    function updateRunUp(t, on) {
        const h = t / 3600, near = on && runSites ? PG.floodInk(h) : 0, far = on && runSites ? PG.floodInk(h, PG.DISPLAY.farHoldH) : 0;
        PGU.uPgFloodInk.value = near;
        if (!runSites) return;
        runSites.ink = Math.max(near, far);
        const key = on ? Math.round(t / 30) : -1; if (runSites.key === key) return; runSites.key = key;
        runSites.shown = runSites.live.filter((s) => (s.direct ? near : far) > 0 && t >= s.arriveS).length;
        const c = runDots.geometry.attributes.color; let any = false;
        runSites.far.forEach((s, q) => { const a = t >= s.arriveS ? 0.95 * far : 0; if (a > 0) any = true; c.array[4 * q + 3] = a; }); c.needsUpdate = true;
        S.runDots = any;
    }
    // THE MAP (data/chicxulub/paleodem-66.json.gz) laid on the globe: the kernel's field as a texture, the frame, the named places
    const placeTags = [];
    function buildPlanet(dem, frame) {
        const f = PG.buildField(dem, frame, { localDepthM: (d, b) => 1000 * SM.waterDepthKm(d * Math.PI / 180 * R_KM, b * Math.PI / 180) }), n = f.nx * f.ny, px = new Float32Array(4 * n);
        for (let q = 0; q < n; q++) { px[4 * q] = f.h[q] / 1000; px[4 * q + 1] = f.gE[q]; px[4 * q + 2] = f.gN[q]; }
        PGU.uPgMap.value = halfTex(px, f.nx, f.ny); PGU.uPgMapGrid.value.set(f.lat0, f.lon0, f.stepDeg, f.nx); PGU.uPgFrame.value.set(...frame.m); PGU.uPgReady.value = 1;
        // beyond the join's inner edge (2.5°) the sea is coloured by the joined depth, so it is the ocean's own colour where the disc fades into it
        mapDepthKm = Float32Array.from(vr, (r, k) => { const d = r / R_KM * 180 / Math.PI; return d < 2.5 ? 0 : Math.max(0, -PG.fieldHeight(f, ...PG.toMap(frame, d, va[k] * 180 / Math.PI)) / 1000); });
        const places = PG.placesOn(dem, frame);
        planet = { frame, field: f, places };
        for (const p of places) {
            const st = siteObjs.find((x) => x.key === p.key); if (st) { placeSite(st.dot, st.tag, p.dDeg, p.bDeg); continue; }
            if (p.kind !== 'land') continue;
            const t = label(p.label, { color: '#e9ead8' }); Object.assign(t.userData, { px: 13, rank: 3, onPlanet: true, place: p.key }); t.position.copy(ringPoint(p.dDeg * Math.PI / 180, p.bDeg, 12)); t.layers.set(1); scene.add(t); labels.push(t); placeTags.push(t);
        }
        // the graticule turns about the map's pole, so its lines are the map's latitudes and longitudes
        const at = (lat, lon) => { const [d, b] = PG.fromMap(frame, lat, lon); return ringPoint(d * Math.PI / 180, b, 4); }, g = [];
        for (let la = -60; la <= 60; la += 30) for (let k = 0; k < 180; k++) g.push(at(la, 2 * k), at(la, 2 * k + 2));
        for (let lo = 0; lo < 360; lo += 30) for (let k = -88; k < 88; k += 2) g.push(at(k, lo), at(k + 2, lo));
        graticule.geometry.dispose(); graticule.geometry = new THREE.BufferGeometry().setFromPoints(g);
        if (over.you) setYouAt(over.you);
        if (tsu) tsu.key = null; if (runSites) runSites.key = null;
    }
    const coastLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ toneMapped: false, color: '#e2d6ad', transparent: true, opacity: 0.55, depthWrite: false }));
    coastLine.visible = false; scene.add(coastLine);
    const LAND_HOLE_DEG = SM.SCENE_RADIUS_KM / R_KM * 180 / Math.PI;   // the local scene has its own ground and sea
    let landStats = { triangles: 0, coastSegments: 0, loaded: false };
    function buildLand(json) {
        const M = PM.decodeMap(json);
        const tri = PM.meshRings(M.rings, (c) => THREE.ShapeUtils.triangulateShape(c.map((p) => new THREE.Vector2(p.x, p.y)), []), { maxEdgeDeg: 2, holeDeg: LAND_HOLE_DEG });
        const pos = new Float32Array(tri.length / 2 * 3);
        for (let i = 0, k = 0; i < tri.length; i += 2, k += 3) { const v = ringPoint(tri[i] * Math.PI / 180, tri[i + 1], 4); pos[k] = v.x; pos[k + 1] = v.y; pos[k + 2] = v.z; }
        land.geometry.dispose(); land.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)); land.geometry.computeVertexNormals();
        const cp = [];
        for (const line of M.lines) for (let i = 0; i + 3 < line.length; i += 2) {
            if (line[i] < LAND_HOLE_DEG && line[i + 2] < LAND_HOLE_DEG) continue;
            const a = ringPoint(line[i] * Math.PI / 180, line[i + 1], 8), b = ringPoint(line[i + 2] * Math.PI / 180, line[i + 3], 8);
            cp.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
        coastLine.geometry.dispose(); coastLine.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(cp), 3));
        // coverage: the drawn triangles' area on the sphere ÷ the polygons' own (the browser gate's number; the hole is left out of both)
        const full = PM.meshRings(M.rings, (c) => THREE.ShapeUtils.triangulateShape(c.map((p) => new THREE.Vector2(p.x, p.y)), []), { maxEdgeDeg: 2 });
        let ta = 0, ra = 0;
        for (let i = 0; i < full.length; i += 6) ta += PM.triangleArea(PM.toVec(full[i], full[i + 1]), PM.toVec(full[i + 2], full[i + 3]), PM.toVec(full[i + 4], full[i + 5]));
        for (const r of M.rings) ra += PM.sphericalArea(r.pts);
        landStats = { triangles: tri.length / 6, coastSegments: cp.length / 6, loaded: true, rings: M.rings.length, coverage: ta / ra, landShare: ra / (4 * Math.PI) };
    }


    const rings = new THREE.Group(); scene.add(rings);
    for (let km = 100; km <= 400; km += 100) {
        const pts = []; for (let j = 0; j <= 128; j++) { const a = j / 128 * Math.PI * 2; pts.push(new THREE.Vector3(km * Math.sin(a), 0.6 - SM.curvatureDropKm(km), -km * Math.cos(a))); }
        rings.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ toneMapped: false, color: GROUND_LINE, transparent: true, opacity: 0.55 })));
        const l = label(`${km} km`); l.position.set(km * 0.707, 4, km * 0.707); Object.assign(l.userData, { px: 15, rank: 5 }); rings.add(l);
    }
    const north = label('N', { color: '#f3f5ff' }); north.position.set(0, 6, -SM.SCENE_RADIUS_KM * 0.93); Object.assign(north.userData, { px: 20, rank: 4 }); rings.add(north);

    const azF = tl.fromAzimuthDeg * Math.PI / 180, along = new THREE.Vector3(Math.sin(azF), 0, -Math.cos(azF));      // uprange, in the scene

    // ── the body ─────────────────────────────────────────────────────────────
    // its craters and hollows are invented (rock.js asteroidMap); only the face it shows the air glows
    const uHeat = { value: 0 }, uLead = { value: new THREE.Vector3(0, -1, 0) };
    const AST = createAsteroid({ applyAir: air.applyAir, mapWidth: lowTier ? 512 : 1024, lead: uLead.value }), rockGeo = AST.geometry;
    const rockMat = AST.material(uHeat);
    const rock = new THREE.Mesh(rockGeo, rockMat); scene.add(rock);
    const glowTex = glowTexture();
    // (it is glare, not a thing in the scene: tested against the depth of the sea it was cut off flat along the water)
    const bow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, opacity: 0, fog: false }));
    scene.add(bow);
    // the glowing wake: shocked air streaming off behind the body (display: a tapered cone, brightest at the body)
    const wakeGeo = new THREE.ConeGeometry(1, 1, 40, 12, true);
    { const wp = wakeGeo.attributes.position, wc = new Float32Array(wp.count * 4);
      for (let i = 0; i < wp.count; i++) { const u = wp.getY(i) + 0.5; const a = 0.5 * (1 - u) ** 2.4 * Math.min(1, 12 * u);      /* (nothing at its open end, which cut a flat disc across the body) */ wc[4 * i] = a; wc[4 * i + 1] = a * (0.45 + 0.4 * (1 - u) ** 2); wc[4 * i + 2] = a * (0.15 + 0.6 * (1 - u) ** 6); wc[4 * i + 3] = a; }
      wakeGeo.setAttribute('color', new THREE.BufferAttribute(wc, 4)); wakeGeo.translate(0, 0.5, 0); }
    const wakeMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    // gas has no edge: where the sight line only grazes the cone there is little of it, so it fades there (display)
    wakeMat.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWkN; varying vec3 vWkP;').replace('#include <project_vertex>', '#include <project_vertex>\nvWkN = normalMatrix * normal; vWkP = -mvPosition.xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWkN; varying vec3 vWkP;').replace('#include <opaque_fragment>', 'float wkF = abs(dot(normalize(vWkN), normalize(vWkP))); diffuseColor.a *= smoothstep(0.0, 0.85, wkF); outgoingLight *= smoothstep(0.0, 0.85, wkF);\n#include <opaque_fragment>');
    };
    wakeMat.customProgramCacheKey = () => 'chx-wake';
    const wake = new THREE.Mesh(wakeGeo, wakeMat);
    scene.add(wake);
    bow.renderOrder = wake.renderOrder = 3;            // (they write no depth: drawn before the sea, the sea painted them out below the horizon)
    const upAxis = new THREE.Vector3(0, 1, 0);
    // the path it came down, to where it touched down (uprange of the final crater's centre)
    const land0 = new THREE.Vector3(tl.touchdown.east, 0, -tl.touchdown.north);
    const dir = SM.travelDirection(tl), far = SM.impactorState(tl, -SM.APPROACH_S * 1.6);
    const pathGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(far.east, far.up, -far.north), new THREE.Vector3(land0.x, tl.diameterKm / 2, land0.z)]);
    uLead.value.set(dir.east, dir.up, -dir.north);
    const path = new THREE.Line(pathGeo, new THREE.LineDashedMaterial({ toneMapped: false, color: '#f3f5ff', dashSize: 6, gapSize: 5, transparent: true, opacity: 0.45 }));
    path.computeLineDistances(); path.renderOrder = 3; scene.add(path);
    const trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ toneMapped: false, color: '#ffb070', transparent: true, opacity: 0.9 }));
    trail.renderOrder = 3; scene.add(trail);
    const karman = label('100 km · edge of space'); karman.userData.px = 14;
    { const k = SM.REFERENCE.karmanKm / -dir.up; karman.position.set(land0.x - dir.east * k + 14, SM.REFERENCE.karmanKm, land0.z + dir.north * k); } scene.add(karman);

    // ── scale comparison, standing on the ground uprange-left ────────────────
    const scale = new THREE.Group(); scale.position.set(-70, 0, 70); scale.rotation.y = Math.PI / 4; scene.add(scale);
    const ghost = new THREE.Mesh(rockGeo, AST.material({ value: 0 }));
    ghost.scale.setScalar(tl.diameterKm / 2); ghost.position.set(0, tl.diameterKm / 2 * 0.98, 0); scale.add(ghost);
    const everest = new THREE.Mesh(new THREE.ConeGeometry(SM.REFERENCE.everestKm * 0.9, SM.REFERENCE.everestKm, 6), new THREE.MeshStandardMaterial({ color: '#b9c2da', roughness: 0.9, flatShading: true }));
    everest.position.set(tl.diameterKm * 0.95, SM.REFERENCE.everestKm / 2, 0); scale.add(everest);
    const lE = label('Everest, 8.8 km'); lE.position.set(tl.diameterKm * 0.95, SM.REFERENCE.everestKm + 2.2, 0); lE.userData.px = 14; scale.add(lE);
    const lA = label(`the asteroid, ${tl.diameterKm.toFixed(0)} km`); lA.position.set(0, tl.diameterKm + 2.4, 0); lA.userData.px = 14; scale.add(lA);
    const cruise = new THREE.Mesh(new THREE.RingGeometry(tl.diameterKm * 1.5, tl.diameterKm * 1.5 + 0.25, 64), new THREE.MeshBasicMaterial({ color: '#7fb0ff', side: THREE.DoubleSide, transparent: true, opacity: 0.7 }));
    cruise.rotation.x = -Math.PI / 2; cruise.position.set(tl.diameterKm * 0.45, SM.REFERENCE.cruiseKm, 0); scale.add(cruise);
    const lC = label('airliners fly here, 11 km'); lC.position.set(tl.diameterKm * 0.45 - tl.diameterKm * 1.5, SM.REFERENCE.cruiseKm + 1.6, 0); lC.userData.px = 13; scale.add(lC);

    // ── fireball and curtain ─────────────────────────────────────────────────
    const fire = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: '#ffb46a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide }));
    scene.add(fire);
    // the fireball's glow as a soft billboard of its own radius (the dome above is only its faint edge)
    const haze = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, fog: false }));
    scene.add(haze);
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 }));
    scene.add(core);
    const curtain = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 72, 1, true),
        new THREE.MeshStandardMaterial({ color: '#9a8f82', roughness: 1, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, emissive: '#ff6a20', emissiveIntensity: 0 }));
    scene.add(curtain);
    let curtainKey = '';
    const fc = new THREE.Color();
    // the curtain as a sheet (scene-model.js curtainSheet: the fragments' own laws): where it is and how heavy are the
    // kernel's, the rays it breaks into round the circle are display
    // (thrown-out rock is coloured with the light on it, below; the camera's white balance is applied like everywhere else, and the
    // sheet fades where it is seen edge-on: a surface has no thickness, and its outline was a hard line)
    const uTint = { value: new THREE.Vector3(1, 1, 1) };
    const balanced = (m, soft) => { m.onBeforeCompile = (sh) => { sh.uniforms.uTint = uTint; if (soft) sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vShW;').replace('#include <project_vertex>', '#include <project_vertex>\nvShW = mvPosition.xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uTint;${soft ? ' varying vec3 vShW;' : ''}`).replace('#include <tonemapping_fragment>', `gl_FragColor.rgb *= uTint;${soft ? ' { vec3 fn = normalize(cross(dFdx(vShW), dFdy(vShW))); gl_FragColor.a *= smoothstep(0.02, 0.6, abs(dot(fn, normalize(vShW)))); }' : ''}\n#include <tonemapping_fragment>`); }; m.customProgramCacheKey = () => `chx-balanced-${soft}`; return m; };
    const SH_N = 28, SH_SEG = 240, shPos = new Float32Array(SH_N * SH_SEG * 3), shCol = new Float32Array(SH_N * SH_SEG * 4), shIdx = [];
    for (let i = 0; i < SH_N - 1; i++) for (let j = 0; j < SH_SEG; j++) { const a = i * SH_SEG + j, b = i * SH_SEG + (j + 1) % SH_SEG; shIdx.push(a, b, a + SH_SEG, a + SH_SEG, b, b + SH_SEG); }
    const shGeo = new THREE.BufferGeometry();
    shGeo.setAttribute('position', new THREE.BufferAttribute(shPos, 3)); shGeo.setAttribute('color', new THREE.BufferAttribute(shCol, 4)); shGeo.setIndex(shIdx);
    const sheet = new THREE.Mesh(shGeo, balanced(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }), true));
    sheet.frustumCulled = false; sheet.renderOrder = 3; sheet.visible = false; scene.add(sheet);
    const rays = Float32Array.from({ length: SH_SEG }, (_, j) => { const a = j / SH_SEG * 2 * Math.PI; return 0.55 + 0.45 * Math.sin(7 * a + 1.3 * Math.sin(3 * a)) * Math.sin(23 * a + 2 * Math.sin(5 * a)) + 0.2 * Math.sin(61 * a + 4 * Math.sin(9 * a)); });
    function updateSheet(t) {
        const pts = tl.runs ? SM.curtainSheet(tl, t, SH_N) : [];
        sheet.visible = pts.length > 0 && pts.some((p) => !p.landed);
        if (!sheet.visible) return;
        for (let i = 0; i < SH_N; i++) {
            const p = pts[i], u = i / (SH_N - 1), hot = Math.exp(-p.ageS / 14), y = Math.max(p.h, -1), soft = 1 - Math.exp(-7 * p.mass);
            inFlight(p.east, y, -p.north + p.r, p.r, hot, fc); const lift = 1;
            for (let j = 0; j < SH_SEG; j++) {
                const a = j / SH_SEG * 2 * Math.PI, k = i * SH_SEG + j;
                shPos[3 * k] = p.east + p.r * Math.sin(a); shPos[3 * k + 1] = y - SM.curvatureDropKm(p.r); shPos[3 * k + 2] = -p.north - p.r * Math.cos(a);
                shCol[4 * k] = fc.r * lift; shCol[4 * k + 1] = fc.g * lift; shCol[4 * k + 2] = fc.b * lift;
                shCol[4 * k + 3] = p.landed ? 0 : Math.max(0, Math.min(1, 0.5 * soft * (1 - u) ** 2.5 * (rays[j] + 0.25)));
            }
        }
        shGeo.attributes.position.needsUpdate = true; shGeo.attributes.color.needsUpdate = true;
    }
    /** What a cloud of thrown-out rock at (x, y, z) looks like: its own heat, the fire on it, and what is left of the Sun (light.js; its reflectance is display). */
    function inFlight(x, y, z, rKm, hot, out) {
        if (!S.air) { if (hot > 0.5) out.copy(FRAG_WARM).lerp(FRAG_HOT, hot * 2 - 1); else out.copy(FRAG_COOL).lerp(FRAG_WARM, hot * 2); return out.multiplyScalar(hot > 0.2 ? 1 : shadeDim); }
        const l = LT.lightAtKm(S.lit, rKm), fire = FL.light > 0 ? 0.5 * LT.ballShare(1, FL.radiusKm / Math.max(1, Math.hypot(x - land0.x, y - FL.heightKm, z - land0.z))) * FL.light : 0;
        const g = LT.opened(l.sun + (l.glow + fire) / LT.DAY) * AIR_DISPLAY.gain, q = Math.max(0, Math.min(HOT_RAMP.length / 4 - 1, Math.round((900 + 1500 * hot - GL.LUT_RANGE_K[0]) / (GL.LUT_RANGE_K[1] - GL.LUT_RANGE_K[0]) * (HOT_RAMP.length / 4 - 1)))), own = 10 ** HOT_RAMP[4 * q + 3];
        const day = 0.5 * LT.DAY * l.sun, c = FL.colour, ch = (k, a) => g * (a * (fire * c[k] + day + l.glow * glowRgb[k]) + own * HOT_RAMP[4 * q + k]);
        return out.setRGB(ch(0, 0.42), ch(1, 0.36), ch(2, 0.30));
    }
    // the ejecta as fragments: scene-model.js's ballistic arcs, drawn as soft dots
    const FR = SM.ejectaFragments(tl, { n: 5000 });
    const frPos = new Float32Array(FR.length * 3), frCol = new Float32Array(FR.length * 4);
    const frGeo = new THREE.BufferGeometry();
    frGeo.setAttribute('position', new THREE.BufferAttribute(frPos, 3)); frGeo.setAttribute('color', new THREE.BufferAttribute(frCol, 4));
    const frags = new THREE.Points(frGeo, balanced(new THREE.PointsMaterial({ size: 1.9, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }), false));
    frags.frustumCulled = false; scene.add(frags);
    // the largest pieces as solid blocks: those thrown out fly the same arcs, those that broke off the wall ride the landslide (rock.js)
    const SLIDE = tl.runs ? RK.wallSlide(tl) : null, FB = RK.flyingBlocks(tl, { n: lowTier ? 380 : 900 }), SB = RK.slideBlocks(tl, { n: lowTier ? 420 : 1000 });
    const blocks = createBlocks({ applyAir: air.applyAir, n: FB.length + SB.length }); scene.add(blocks.mesh);
    FB.forEach((f, i) => blocks.colour(i, blockColour(f.seaFloor, f.tint, fc))); SB.forEach((b, i) => blocks.colour(FB.length + i, blockColour(true, b.tint, fc)));
    // a block that comes down clear of the finished crater stays where it fell
    for (const f of FB) { const e = f.east0 + f.landKm * Math.sin(f.az), n = f.north0 + f.landKm * Math.cos(f.az), r = Math.hypot(e, n); f.rest = r > 1.04 * tl.finalRadiusKm && r < 240 ? { e, n, r, h: SM.surfaceHeightKm(tl, r, tl.collapseEndS, Math.atan2(e, n)) } : null; }
    function updateBlocks(t) {
        const on = S.rock && tl.runs && t > 0 && t <= SM.END_S * 4;
        if (!on) { if (S.blocks !== 0) { for (let i = 0; i < FB.length + SB.length; i++) blocks.hide(i); S.blocks = blocks.done(); } return; }
        for (let i = 0; i < FB.length; i++) {
            const f = FB[i], at = SM.fragmentAt(f, t);
            if (at) blocks.set(i, f.east0 + at.r * Math.sin(f.az), at.h - SM.curvatureDropKm(at.r) + 0.2, -f.north0 - at.r * Math.cos(f.az), f.sizeKm, f.shape, f.axis, f.rate * at.age, f.x < 0.55 * tl.transientRadiusKm ? 800 + 1000 * Math.exp(-at.age / 40) : 0);
            else if (f.rest && t > f.tLaunch) blocks.set(i, f.rest.e, f.rest.h + 0.12 * f.sizeKm - SM.curvatureDropKm(f.rest.r), -f.rest.n, f.sizeKm, f.shape, f.axis, f.rate * f.flightS);
            else blocks.hide(i);
        }
        // (they stand on the ground as it is drawn: read off its own grid, updateGround having just laid it)
        const now = SLIDE.at(t), hole = tl.runs.holeAt(Math.max(0.01, t)), top = (r, x, z) => { const i = Math.max(1, Math.min(INNER_RINGS - 1, r * INNER_RINGS / INNER_KM)), i0 = Math.floor(i), u = i - i0, a = Math.atan2(x, -z) / (2 * Math.PI) * SEGS, j = ((Math.round(a) % SEGS) + SEGS) % SEGS; return H[1 + (i0 - 1) * SEGS + j] * (1 - u) + H[1 + i0 * SEGS + j] * u; };
        for (let k = 0; k < SB.length; k++) {
            const b = SB[k], q = RK.slideBlockAt(tl, b, t, now, hole), i = FB.length + k;
            if (q.free < 0.02) { blocks.hide(i); continue; }
            // x along the path (+ uprange), y across it → the scene
            const x = q.xKm * along.x + q.yKm * -along.z, z = q.xKm * along.z + q.yKm * along.x, r = Math.hypot(x, z), h = top(r, x, z), sz = b.sizeKm * q.free;
            blocks.set(i, x, h * S.exaggeration - SM.curvatureDropKm(r) + sz * b.shape[1] * (0.5 - q.sunk), z, sz, b.shape, b.axis, q.turned);
        }
        S.blocks = blocks.done();
    }

    // ── the atmosphere: the hot tunnel, the plume up it, the dust veil (atmosphere.js) ──
    let DM = AT.dustModel();          // replaced by the dust column (dust-column.js) once the page has run it: setDust
    const backDir = new THREE.Vector3(-dir.east, -dir.up, dir.north).normalize();
    const tunnelLen = SM.REFERENCE.karmanKm / -dir.up;
    // perpendicular basis about the tunnel, for the puffs
    const side1 = new THREE.Vector3().crossVectors(backDir, upAxis).normalize(), side2 = new THREE.Vector3().crossVectors(backDir, side1).normalize();
    // the tunnel and the plume are clouds of soft puffs (display); where they sit and how wide comes from the kernel
    function puffCloud(n, seed) {
        let a = seed >>> 0; const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        const u = new Float32Array(n), ang = new Float32Array(n), rr = new Float32Array(n), jit = new Float32Array(n);
        for (let i = 0; i < n; i++) { u[i] = (i + rnd()) / n; ang[i] = rnd() * Math.PI * 2; const q = rnd(); rr[i] = q * (2 - q) * 0.85; jit[i] = rnd(); }
        const pos = new Float32Array(n * 3), col = new Float32Array(n * 4), geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true, blending: THREE.AdditiveBlending, fog: false }));
        pts.frustumCulled = false; scene.add(pts);
        return { n, u, ang, rr, jit, pos, col, geo, pts };
    }
    const tunnelC = puffCloud(900, 7), plumeC = puffCloud(2600, 11);
    const plumeR0 = tl.diameterKm / 2;
    const pv = new THREE.Vector3();
    // the light on the ground at this moment (light.js groundLight: no camera in it), and the fire as a ball of light
    const glowRgb = LT.hotColour(GL.GLOW.spheruleK), FL = { light: 0, radiusKm: 1, heightKm: 0, colour: [1, 1, 1] };
    /** lay a cloud along the tunnel: length (km), radius at base and top, colour by height fraction u */
    function layCloud(c, len, r0, r1, colour) {
        for (let i = 0; i < c.n; i++) {
            const u = c.u[i], r = (r0 + (r1 - r0) * u) * c.rr[i];
            pv.copy(backDir).multiplyScalar(u * len).addScaledVector(side1, r * Math.cos(c.ang[i])).addScaledVector(side2, r * Math.sin(c.ang[i]));
            pv.add(land0); c.pos[3 * i] = pv.x; c.pos[3 * i + 1] = pv.y; c.pos[3 * i + 2] = pv.z;
            colour(i, u, c.col);
        }
        c.geo.attributes.position.needsUpdate = true; c.geo.attributes.color.needsUpdate = true;
    }
    const plumeHead = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ffd9b0', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, fog: false }));
    scene.add(plumeHead);
    // the dust veil: a shell about the crater, opacity per vertex = the kernel's veil × a soft edge at the cap
    const VEIL_LIFT = 60, VEIL_MIN = 12;    // km: the shell's own radius; and the lowest it is drawn, so it clears the ground as the last dust settles
    const VEIL_TINT = { soot: [1, 1, 1], dust: [1, 1, 1], sulfur: [1.18, 1.62, 2.55] };      // (display: a sulfur haze is white, not tan)
    const veilGeo = new THREE.SphereGeometry(R_KM + VEIL_LIFT, 128, 96);
    const veilMottle = new Float32Array(veilGeo.attributes.position.count), veilTheta = new Float32Array(veilGeo.attributes.position.count), veilCol = new Float32Array(veilGeo.attributes.position.count * 4);
    { const vp = veilGeo.attributes.position; for (let i = 0; i < vp.count; i++) { veilTheta[i] = Math.acos(Math.max(-1, Math.min(1, vp.getY(i) / (R_KM + VEIL_LIFT)))); const m = 1; /* the mottle is noise in the shader */ veilMottle[i] = 1; veilCol[4 * i] = 0.74 * m; veilCol[4 * i + 1] = 0.52 * m; veilCol[4 * i + 2] = 0.30 * m; } }
    // each vertex's sine of latitude about the 66 Ma pole (north is −z at the crater): picks its band in the zonal dust model
    const veilSinLat = new Float32Array(veilGeo.attributes.position.count);
    { const vp = veilGeo.attributes.position, la = IMPACT_LAT_DEG * Math.PI / 180, py = Math.sin(la), pz = -Math.cos(la);
      for (let i = 0; i < vp.count; i++) veilSinLat[i] = (vp.getY(i) * py + vp.getZ(i) * pz) / (R_KM + VEIL_LIFT); }
    veilGeo.setAttribute('color', new THREE.BufferAttribute(veilCol, 4));
    // The veil is lit by the UNDIMMED Sun: the darkness the kernel computes is UNDER the dust, while the top of the
    // layer (single-scattering albedo ~0.9) is in full sunlight — from space the post-impact Earth is a bright tan
    // ball with a day side and a night side, not a grey one. A soft terminator (the layer is ~40 km thick, so the
    // twilight band is a few degrees) and a faint earthshine-level floor on the night side are display choices.
    const veilMat = new THREE.ShaderMaterial({
        uniforms: { uSunDir: { value: sun.position.clone().normalize() }, uOpacity: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) } },
        vertexShader: `
            attribute vec4 color;
            varying vec4 vCol; varying vec3 vN; varying vec3 vW;
            void main() { vCol = color; vN = normalize(position); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
            uniform vec3 uSunDir; uniform float uOpacity; uniform vec3 uTint;
            varying vec4 vCol; varying vec3 vN; varying vec3 vW;
            ${NOISE_GLSL}
            void main() {
                // the mottle of the dust deck: noise (display) — sine patterns here drew stripes
                vec3 nq = normalize(vN);
                float mot = 0.55 + 0.75 * chxFbm(nq * 4.5 + vec3(2.0 * chxFbm(nq * 2.2, 3)), 4);
                float mu = dot(normalize(vN), uSunDir);
                float day = smoothstep(-0.08, 0.12, mu);                 // the twilight band across the terminator
                float lit = 0.035 + 1.05 * day * (0.4 + 0.6 * max(mu, 0.0));
                // a slanting line of sight crosses more of the layer: what gets through is the vertical share to the power 1/cos
                float slant = 1.0 / max(0.12, abs(dot(nq, normalize(cameraPosition - vW))));
                float a = 1.0 - pow(1.0 - clamp(vCol.a * (0.7 + 0.45 * mot), 0.0, 0.995), slant);
                gl_FragColor = vec4(vCol.rgb * uTint * lit * mot, a * uOpacity);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`,
        transparent: true, depthWrite: false, fog: false,
    });
    const veil = new THREE.Mesh(veilGeo, veilMat);
    veil.position.copy(centre); veil.renderOrder = 2; scene.add(veil);
    let veilKey = '';
    // the polar vortexes (dust-zonal.js VORTEX): a ring at the vortex edge about each 66 Ma pole, on the veil's shell, as strong as the vortex
    const vortexRings = ['north', 'south'].map((h) => {
        const la = IMPACT_LAT_DEG * Math.PI / 180, p = new THREE.Vector3(0, Math.sin(la), -Math.cos(la)), e1 = new THREE.Vector3(0, Math.cos(la), Math.sin(la)), e2 = new THREE.Vector3(1, 0, 0);
        const line = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(181 * 3), 3)), new THREE.LineBasicMaterial({ toneMapped: false, color: '#bfe0ff', transparent: true, opacity: 0, depthWrite: false, fog: false }));
        line.renderOrder = 3; line.position.copy(centre); line.visible = false; scene.add(line);
        const tag = label('polar vortex', { color: '#bfe0ff' }); Object.assign(tag.userData, { px: 13, rank: 4 }); tag.visible = false; scene.add(tag);
        return { h, line, tag, p, e1, e2, edgeDeg: null };
    });
    const placeVortexRing = (vr, edgeDeg, liftKm) => {
        const L = edgeDeg * Math.PI / 180, r = R_KM + liftKm, a = vr.line.geometry.attributes.position, sL = Math.sin(L), cL = Math.cos(L), q = new THREE.Vector3();
        for (let k = 0; k <= 180; k++) { const az = k * 2 * Math.PI / 180; q.copy(vr.p).multiplyScalar(sL).addScaledVector(vr.e1, cL * Math.cos(az)).addScaledVector(vr.e2, cL * Math.sin(az)).multiplyScalar(r); a.setXYZ(k, q.x, q.y, q.z); }
        a.needsUpdate = true; vr.line.geometry.computeBoundingSphere();
        q.copy(vr.p).multiplyScalar(sL).addScaledVector(vr.e2, cL).multiplyScalar(r + 260); vr.tag.position.copy(q).add(centre); vr.tag.userData.onPlanet = true;
    };

    // ── the cut along the asteroid's path (stage-section.js, crater-runs.js): the viewer's half of the ground is taken away ──
    const CUT_FIRE = 0.05;                           // the fireball is thinned to this in the cut, so the rock can be seen (display); it lights the scene as before
    const cutPlane = new THREE.Plane(new THREE.Vector3(along.z, 0, -along.x), 0);      // keeps the far side; the removed side faces the section view
    const section = createSection({ glowRgb: GL.blackbodyRgb(1700).rgb.map((x) => 2.4 * x) });
    section.mesh.rotation.y = Math.atan2(-along.z, along.x); scene.add(section.mesh);
    const cutTags = new THREE.Group(); cutTags.visible = false; scene.add(cutTags);
    for (const [text, s, y, col] of [['sea-floor rock, 3 km thick', 112, 3.6, '#f6e2bd'], ['the Earth\'s crust', 118, -17, '#e6dcd2'], ['mantle, 33 km down', 118, -39, '#a9c8b4'],
        ['10 km', -122, -10, '#cfd6ea'], ['20 km', -122, -20, '#cfd6ea'], ['30 km down', -122, -30, '#cfd6ea']]) {
        const l = label(text, { color: col }); l.userData.px = 15; l.position.copy(along).multiplyScalar(s).addScaledVector(cutPlane.normal, -1); l.position.y = y - SM.curvatureDropKm(Math.abs(s)); cutTags.add(l);
    }
    const cutNow = () => !!(S.cut && section.loaded && tl.runs && S.t <= SM.END_S);
    function applyCut() {
        const on = cutNow();
        S.cutOn = on; section.mesh.visible = on; cutTags.visible = on;
        const planes = on ? [cutPlane] : null;
        for (const m of [ground.material, water.material, curtain.material, sheet.material, frags.material, blocks.material]) if (m.clippingPlanes !== planes && (m.clippingPlanes?.length ?? 0) !== (planes?.length ?? 0)) { m.clippingPlanes = planes; m.needsUpdate = true; }
        renderer.localClippingEnabled = on;
        rings.children.forEach((o) => { o.visible = !on || o === north; });
        for (const f of frontObjs) f.line.material.clippingPlanes = planes;
        blastBand.material.clippingPlanes = planes;
        if (!on) return;
        const at = CR.sectionAt(section.rock, S.t, 2 * tl.transientRadiusKm), hole = tl.runs.holeAt(Math.max(0.01, S.t));
        section.setWhole(S.t <= 0 ? 2 * tl.transientRadiusKm / at.run.transientKm : 0);
        section.update({ at, hole, sampleRun: CR.sample, exaggeration: S.exaggeration, dim: shadeDim, melt: SM.meltGlow(tl, S.t * 0.5),
            groundAt: (s) => SM.surfaceHeightKm(tl, Math.abs(s), S.t, s >= 0 ? azF : azF + Math.PI) });
    }

    const labels = [];
    scene.traverse((o) => { if (o.isSprite && o.userData.px) labels.push(o); });

    // ── state ────────────────────────────────────────────────────────────────
    const S = { t: -SM.APPROACH_S, exaggeration: 1, dirty: true, preset: 'approach', visible: true, frames: 0, light: 1, shake: !!quake, shaking: false, land: true, tsunami: true, air: !!airOn, rock: true, clear: 0, clearWant: 0, winter: AF.WINTERS.soot, season: 0, seasonWant: 0 };
    const dim = new THREE.Color();
    const c3 = new THREE.Color();
    const field = SM.groundField(tl, vr, va), H = new Float64Array(nV), Hd = new Float64Array(nV);
    const seaF = SM.seaField(tl, vr, va), Lw = new Float64Array(nV), Lc = new Float64Array(nV), Fw = new Float32Array(nV);
    // the globe sits under the DEEPEST part of the sloping sea floor at the disc's edge, so it never covers the disc
    // the outermost vertices nearest the NE and SW axes (for the probe)
    let kNE = 0, kSW = 0, bNE = Infinity, bSW = Infinity;
    for (let k = 0; k < nV; k++) {
        if (vr[k] < 0.95 * vr[nV - 1]) continue;
        const dNE = Math.abs(Math.sin(va[k] - Math.PI / 4)) + (Math.cos(va[k] - Math.PI / 4) < 0 ? 9 : 0), dSW = Math.abs(Math.sin(va[k] - Math.PI / 4)) + (Math.cos(va[k] - Math.PI / 4) > 0 ? 9 : 0);
        if (dNE < bNE) { bNE = dNE; kNE = k; } if (dSW < bSW) { bSW = dSW; kSW = k; }
    }
    const deepEdgeKm = Math.max(0, -SM.seaFloorOffsetKm(SM.SCENE_RADIUS_KM, SM.SEA_FLOOR.axisDeg * Math.PI / 180));
    S.sea = true;
    // the melt sheet's cracks: a fixed display pattern per vertex, worked out once (it was a noise call per vertex per frame)
    const crackAt = new Float32Array(nV);
    for (let k = 0; k < nV; k++) crackAt[k] = 0.75 + 0.25 * Math.sin(17 * SM.lumpiness(pos[3 * k] / 40, 0.3, pos[3 * k + 2] / 40, 7));
    // heights last drawn: when nothing moved (a settled crater, no ripple, same exaggeration) positions and normals are kept
    const Hprev = new Float64Array(nV).fill(NaN);
    let shapeKey = '', rippled = false;
    S.skippedShape = 0;
    // the rock at every vertex (rock.js groundRock), how far its pattern has been carried, and the melt's two temperatures
    const RX = new Float64Array(nV); let rockKey = '';
    for (let k = 0; k < nV; k++) RX[k] = pos[3 * k] * along.x + pos[3 * k + 2] * along.z;
    if (SLIDE) { RG.uniforms.uRkAlong.value.set(along.x, along.z); RG.uniforms.uRkHinge.value = SLIDE.hingeKm; RG.uniforms.uRkTip0.value.set(SLIDE.at(SLIDE.down.startS).down.fromHoleKm, SLIDE.at(SLIDE.up.startS).up.fromHoleKm); }
    function updateRock(on) {
        RG.uniforms.uRkOn.value = on ? 1 : 0; if (!on) return;
        const t = S.t, c = tl.runs.holeAt(Math.max(0.01, t)).centreKm, e = SLIDE.at(t), m = RK.meltFace(tl, t); S.melt = m;
        RG.uniforms.uRkHole.value.set(c * along.x, c * along.z); RG.uniforms.uRkTip.value.set(t > 0 ? e.down.fromHoleKm : 44, t > 0 ? e.up.fromHoleKm : 44); RG.uniforms.uRkMelt.value.set(m.skinK, m.bulkK, m.open, Math.max(600, m.effectiveK));
        const key = t <= 0 ? 'before' : t > 700 ? 'after' : `${t}`; if (key === rockKey) return; rockKey = key;
        const a = RK.groundRockInto(tl, t, RX, Hd, aRock.array), Rc = SM.craterRadiusKm(tl, t), land = SM.landingRadiusKm(t); RK.climb(ringR, SEGS, H, aRkRise.array);
        for (let k = 0; k < nV; k++) {
            const r = Hd[k]; if (t > tl.formS) a[4 * k + 1] = Math.max(a[4 * k + 1], 0.8 * field.ringAt(t, k)); if (r >= Rc) a[4 * k + 2] = 0;
            a[4 * k + 3] = t > 0 && r >= Rc && r < Math.max(land, Rc) ? 0.85 * Math.min(1, 2.56 * Math.min(1, (Rc / Math.max(r, 1)) ** 2) + 0.1) : 0;
        }
        aRock.needsUpdate = aRkRise.needsUpdate = true;
    }
    // three's computeVertexNormals on plain arrays (each face's normal, by its area, added to its corners): the same numbers in a fifth of the time
    gGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nV * 3), 3)); const tri = Uint32Array.from(idx);
    function layNormals() {
        const P = pos, n = gGeo.attributes.normal.array; n.fill(0);
        for (let i = 0; i < tri.length; i += 3) {
            const a = 3 * tri[i], b = 3 * tri[i + 1], c = 3 * tri[i + 2], ux = P[c] - P[b], uy = P[c + 1] - P[b + 1], uz = P[c + 2] - P[b + 2], vx = P[a] - P[b], vy = P[a + 1] - P[b + 1], vz = P[a + 2] - P[b + 2];
            const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
            n[a] += x; n[a + 1] += y; n[a + 2] += z; n[b] += x; n[b + 1] += y; n[b + 2] += z; n[c] += x; n[c + 1] += y; n[c + 2] += z;
        }
        for (let k = 0; k < n.length; k += 3) { const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1; n[k] /= l; n[k + 1] /= l; n[k + 2] /= l; }
        gGeo.attributes.normal.needsUpdate = true;
    }
    function updateGround() {
        const p = gGeo.attributes.position, cA = gGeo.attributes.color, gk = aGlowK.array;
        field.heightsAt(S.t, H); field.holeDistances(S.t, Hd);
        const Rc = SM.craterRadiusKm(tl, S.t), glow = SM.meltGlow(tl, S.t), land = SM.landingRadiusKm(S.t);
        const ripple = new Float32Array(RINGS + 1);
        if (S.shake && S.t > 0) for (let i = 1; i <= RINGS; i++) if (ringWave[i]) ripple[i] = rippleM(ringWave[i], S.t) * SHAKE_DRAWN_X / 1000;
        S.shaking = ripple.some((x) => x !== 0);
        // the ripple rides in two vertex attributes (height and radial slope), not in the positions: it is drawn ×SHAKE_DRAWN_X
        // and a kilometre-high ring under a low Sun threw shadow bands right across the sea
        if (S.shaking || rippled) {
            const ra = aRip.array, rs = aRipSlope.array;
            for (let k = 1; k < nV; k++) { const i = 1 + Math.floor((k - 1) / SEGS); ra[k] = ripple[i]; rs[k] = (ripple[Math.min(RINGS, i + 1)] - ripple[i - 1]) / (ringR[Math.min(RINGS, i + 1)] - ringR[i - 1]); }
            aRip.needsUpdate = aRipSlope.needsUpdate = true; rippled = S.shaking;
        }
        const key = `${S.exaggeration}`;
        let same = key === shapeKey; const rocky = S.rock && !!tl.runs; updateRock(rocky);
        if (same) for (let k = 0; k < nV; k++) if (H[k] !== Hprev[k]) { same = false; break; }
        if (same) S.skippedShape++;
        shapeKey = key; Hprev.set(H);
        for (let k = 0; k < nV; k++) {
            const r = Hd[k], h = H[k]; let hotK = 0;
            if (!same) p.array[3 * k + 1] = h * S.exaggeration - SM.curvatureDropKm(vr[k]);
            if (rocky) {
                // the shader paints the rock (stage-rock.js): the vertex carries only the relief tint — deeper is darker, raised rings and rims lighter
                let tint = 1;
                if (S.t > 0 && r < Rc) { const hc = h - field.rampAt(k); tint = hc < 0 ? 1 - 0.8 * Math.min(0.75, -hc / Math.max(0.5, tl.finalDepthKm) * 0.45) : 1 + 0.6 * Math.min(0.7, hc / 0.4 * 0.5); }
                else if (S.t > 0 && r < Math.max(land, Rc)) { const near = Math.min(1, (Rc / Math.max(r, 1)) ** 2); hotK = GL.meltTemperatureK(0.42 * glow * near * near); }
                gk[k] = hotK; cA.array[3 * k] = cA.array[3 * k + 1] = cA.array[3 * k + 2] = tint; continue;
            }
            c3.copy(GROUND);
            if (S.t > 0 && r < Math.max(land, Rc) && r >= Rc) {
                const near = Math.min(1, (Rc / Math.max(r, 1)) ** 2);
                c3.lerp(BLANKET, 0.55 * Math.min(1, 2.56 * near + 0.25));
                // the blanket closest to the rim is melt-rich and lands hot (a sketch on the kernel's melt glow)
                hotK = GL.meltTemperatureK(0.42 * glow * near * near);
            }
            if (r < Rc) {
                c3.lerp(ROCK, 0.7);
                // relief you can read at true scale: deeper is darker, raised rings and rims lighter (display tint of the kernel's height)
                // (the crater's own relief: the sloping old sea floor under it is taken off first)
                const hc = h - field.rampAt(k);
                if (hc < 0) c3.lerp(DEEP, Math.min(0.75, -hc / Math.max(0.5, tl.finalDepthKm) * 0.45));
                else c3.lerp(RIDGE, Math.min(0.7, hc / 0.4 * 0.5));
                c3.lerp(GRANITE, 0.4 * field.ringAt(S.t, k));
                // the melt sheet pools inside the peak ring and cools from its edge inward (display; the kernel's meltGlow sets how hot)
                const inner = Math.max(0, 1 - r / Math.max(1, Math.min(Rc, tl.peakRingRadiusKm * 1.05)));
                const crack = crackAt[k];
                c3.lerp(HOT, glow * (0.35 + 0.65 * inner)).lerp(MELT, 0.6 * Math.min(1, glow * 4) * inner * crack * (S.t > tl.formS ? 1 : 0));
                // … and it GLOWS at its own temperature (glow.js): the whole lining while the bowl is open, then the melt sheet
                // inside the peak ring, its crust cracking as it cools (the crack pattern is display)
                hotK = GL.meltTemperatureK(glow * (S.t > tl.formS ? (0.25 + 0.75 * inner) * crack : 0.55 + 0.45 * inner));
            }
            gk[k] = hotK;
            cA.array[3 * k] = c3.r; cA.array[3 * k + 1] = c3.g; cA.array[3 * k + 2] = c3.b;
        }
        cA.needsUpdate = true; aGlowK.needsUpdate = true;
        if (!same) { p.needsUpdate = true; layNormals(); }
        updateWater();
    }
    function updateWater() {
        water.visible = S.sea;
        if (!S.sea) return;
        seaF.levelsAt(S.t, H, Lw, Lc, Fw);
        const gk = aGlowK.array, wp = wGeo.attributes.position.array, wc = wGeo.attributes.color.array, silt = seaF.sea.silt(S.t), hb = seaF.sea.levelAt(S.t);
        // the tsunami first (its height decides where the sea is white): the solver's surface at every vertex, with its slope for the light
        const inScene = SM.tsunamiActive(S.t);
        S.wave = inScene ? SM.tsunamiCrest(S.t) : null;
        if (inScene || waved) {
            const fld = WAVE.update(S.waveOff ? -1 : S.t);
            if (inScene) for (let k = 1; k < nV; k++) waveAt[k] = readField(fld, vr[k], va[k]); else waveAt.fill(0);
            waved = inScene;
        }
        // (the painted wave of the whole planet takes over once the front has left this sea)
        { const x = Math.max(0, Math.min(1, (S.t - 1500) / 1200)); PGU.uPgNear.value.y = inScene ? 1 - x * x * (3 - 2 * x) : 0; }
        const wav = waveAt;
        let wet = 0, flowing = 0, breaking = 0;
        const pushing = S.t > 0 && S.t < seaF.sea.inflowS;
        for (let k = 0; k < nV; k++) {
            if (Fw[k] > 0.3) flowing++;
            const L = Lw[k], drop = SM.curvatureDropKm(vr[k]);
            if (L === L) {
                wet++;
                const depth = L - H[k];
                wp[3 * k + 1] = L * S.exaggeration - drop;
                if (S.t > 0 && vr[k] < tl.finalRadiusKm) gk[k] = -1;                      // (under water nothing glows: stage-rock.js)
                // colour by depth (display); the water that came in through the breach is brown at first
                // colour by depth: the planet's own ramp (paleo-globe.js), so the local sea and the ocean round it are one colour
                c3.fromArray(PG.planetRgb(Math.min(-1e-3, -1000 * (mapDepthKm && mapDepthKm[k] > 0 ? mapDepthKm[k] : depth)), 0));
                if (vr[k] < tl.finalRadiusKm) {
                    c3.lerp(SILT, 0.6 * silt);
                }
                // moving water — the sheet's leading edge, the film behind it, the falls over the crest — is white (display)
                if (Fw[k] > 0) c3.lerp(FOAM, 0.85 * Fw[k]);
                // where the tsunami is too high for the water under it, it breaks: white (scene-model.js tsunamiFoam)
                // (a trough that takes the surface down to the floor leaves the floor bare: no water is drawn there)
                let bare = 0;
                if (waved && vr[k] > tl.finalRadiusKm) {
                    const left = depth + wav[k]; bare = left < 0.03 ? 1 - Math.max(0, left) / 0.03 : 0;
                    if (readField(WAVE.field, vr[k], va[k], 3) > 0.5) breaking++;      // (where the water breaks and where its foam goes: sea-wave.js; drawn by stage-wave.js)
                }
                // the pushed-back sea ends in a soft edge a few cells wide (display): on this grid a hard one is a staircase
                // (measured across the edge, not along the radius: where the edge spirals inward the two differ tenfold)
                let edge = 1;
                if (pushing) {
                    const e0 = seaF.sea.outsideKm(S.t, vr[k], va[k]);
                    if (e0 < 160) {
                        const slope = S.t < tl.formS ? 0 : (seaF.sea.edgeKm(S.t, va[k] + DAZ) - seaF.sea.edgeKm(S.t, va[k])) / (DAZ * Math.max(1, vr[k]));
                        edge = Math.min(1, Math.max(0, e0 / (featherAt[k] * Math.hypot(1, slope))));
                        const sh = Math.min(1, depth / 0.18), far = Math.max(0, e0 / 160);      // and thins out where the lifted ground breaks the surface
                        edge *= far + (1 - far) * sh * sh * (3 - 2 * sh);
                    }
                }
                wc[4 * k] = c3.r; wc[4 * k + 1] = c3.g; wc[4 * k + 2] = c3.b; wc[4 * k + 3] = Math.max(0.55 + 0.4 * Math.min(1, depth / 0.15), 0.9 * Fw[k]) * (1 - bare) * edge;
            } else {
                // a dry point: clear, and flat at the level the water would have there (under the ground), so the
                // shore is a sheet fading out at the waterline instead of a skirt stretched up the wall
                const c = Lc[k], y = c === c ? Math.min(c, H[k]) : H[k] - 0.05;
                wp[3 * k + 1] = y * S.exaggeration - drop - 0.002;
                wc[4 * k + 3] = 0;
            }
        }
        S.wet = wet; S.flowing = flowing; S.breaking = breaking;
        // water depth at the disc's edge, deep-water axis and opposite (the slope, read off what is drawn)
        S.deepNE = Lw[kNE] === Lw[kNE] ? Lw[kNE] - H[kNE] : 0; S.deepSW = Lw[kSW] === Lw[kSW] ? Lw[kSW] - H[kSW] : 0;
        wGeo.attributes.position.needsUpdate = true; wGeo.attributes.color.needsUpdate = true;
    }
    const DAZ = 2 * Math.PI / SEGS, featherAt = Float32Array.from(vr, (r, k) => { const i = k ? 1 + Math.floor((k - 1) / SEGS) : 0; return Math.max(5, 2.5 * (ringR[Math.min(RINGS, i + 1)] - ringR[Math.max(0, i - 1)]) / 2); });
    let shadeDim = 1, waved = false;
    // the air blast: a pale band hugging the surface behind the front, as strong as the kernel's overpressure (scene-model.js blastState)
    const BL_SEG = 180, BL_ROWS = [[-1, 0], [-0.35, 0.35], [-0.04, 1], [0.03, 0]];      // (offset in band widths, alpha): soft behind, sharp in front
    const blPos = new Float32Array(BL_SEG * BL_ROWS.length * 3), blCol = new Float32Array(BL_SEG * BL_ROWS.length * 4), blIdx = [];
    for (let j = 0; j < BL_SEG; j++) for (let q = 0; q < BL_ROWS.length - 1; q++) { const a = j * BL_ROWS.length + q, b = ((j + 1) % BL_SEG) * BL_ROWS.length + q; blIdx.push(a, b, a + 1, a + 1, b, b + 1); }
    const blGeo = new THREE.BufferGeometry();
    blGeo.setAttribute('position', new THREE.BufferAttribute(blPos, 3)); blGeo.setAttribute('color', new THREE.BufferAttribute(blCol, 4)); blGeo.setIndex(blIdx);
    const blastBand = new THREE.Mesh(blGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    let blastOn = false; blastBand.frustumCulled = false; blastBand.renderOrder = 2; blastBand.visible = false; scene.add(blastBand);
    function updateBlast(t) {
        const bs = SM.blastState(tl, t); S.blast = bs;
        blastOn = blastBand.visible = bs.visible && bs.km > SM.craterRadiusKm(tl, t);      // (inside the hole there is no air for it to run in)
        if (!blastBand.visible) return;
        // pale vapour behind the front, in the light that is there (light.js); what it reflects is display
        const L = S.air ? LT.daysOfLight(tl, t, S.lit, bs.km) : 1, lum = S.air ? 0.8 * L * LT.opened(L) : shadeDim;
        for (let j = 0; j < BL_SEG; j++) for (let q = 0; q < BL_ROWS.length; q++) {
            const k = j * BL_ROWS.length + q, v = ringPoint(Math.max(0, bs.km + BL_ROWS[q][0] * bs.bandKm) / R_KM, j * 360 / BL_SEG, 2.5);
            blPos[3 * k] = v.x; blPos[3 * k + 1] = v.y; blPos[3 * k + 2] = v.z;
            blCol[4 * k] = 0.93 * lum; blCol[4 * k + 1] = 0.95 * lum; blCol[4 * k + 2] = lum; blCol[4 * k + 3] = (t <= SM.END_S ? 0.28 : 0.6) * bs.show * BL_ROWS[q][1];
        }
        blGeo.attributes.position.needsUpdate = true; blGeo.attributes.color.needsUpdate = true;
    }
    // THE YEARS AFTER (after.js): what is frozen, what has died, and the dust taken away so that it can be seen. `S.clear` (0–1) is
    // how far the dust is left out: the veil goes, and the ground is lit as if the Sun still reached it (the page says so while it is).
    // `S.winter`: which of the three published runs. `S.season` (0–1): how much of the time of year is in the picture: the Sun over that
    // month's latitude and that month's frost; none while the years race by, all of it when the clock stands still.
    let zoneKey = '';
    function frostNow(t) {
        const yr = t / SM.YEAR_S, on = t > 86400, w = S.winter, k = S.season; PGU.uPgYears.value.set(on ? 1 : 0, on ? w.withered(yr) : 0);
        const c = on ? w.changeAt(yr) : null, key = on ? `${w.key}${c.land.toFixed(1)}${c.sea.toFixed(1)}${k > 0 ? `|${k.toFixed(2)}|${monthAt(yr).toFixed(1)}` : ''}` : '';
        if (key !== zoneKey) { zoneKey = key; if (on) { if (PGU.uPgZone.value !== blank) PGU.uPgZone.value.dispose(); PGU.uPgZone.value = halfTex(w.zoneTable(yr, 64, undefined, { seasons: k }), 1, 64); } }
    }
    /** The picture goes over to that month, or back to the year's average, in half a second. */
    function seasonStep(now) {
        const d = S.seasonWant - S.season; if (!d) { S.seasonAt = now; return; }
        S.season += Math.sign(d) * Math.min(Math.abs(d), Math.min(0.25, (now - (S.seasonAt || now)) / 1000) / 0.5); S.seasonAt = now; frostNow(S.t); shine(); S.dirty = over.dirty = true;
    }
    function yearsAfter(t) {
        const on = t > 86400; frostNow(t);
        S.clear = on ? S.clearWant * Math.min(1, (t - 86400) / 86400) : 0;
        if (S.clear > 0) for (let i = 0; i < S.lit.n; i++) S.lit.sun[i] += S.clear * (1 - S.lit.sun[i]);
    }
    function apply() {
        const t = S.t, st = SM.impactorState(tl, t);
        shadeDim = SM.skyShade(t, S.winter).dim; if (S.season > 0 || S.seasoned) shine();
        // THE LIGHT, before anything is drawn with it (light.js): the fire, and what is left on the ground at every distance
        const fl = LT.fireAt(tl, t); FL.light = fl.light; FL.radiusKm = Math.max(0.5, fl.coreKm); FL.heightKm = fl.heightKm; FL.colour = LT.hotColour(fl.temperatureK); S.cutOn = cutNow();
        S.lit = LT.groundLight(tl, t, { dust: DM, winter: S.winter, out: S.lit }); yearsAfter(t);
        S.reentryOn = air.setGroundLight(S.lit, LT.GLOW_UNIT.whole, LT.softened(LT.hotColour(LT.meltAt(tl, t).temperatureK)));
        updateGround();
        globe.position.y = centre.y - deepEdgeKm * S.exaggeration;
        // body
        rock.visible = st.remaining > 0.02;
        rock.position.set(st.east, st.up, -st.north);
        rock.scale.setScalar(st.radiusKm * Math.max(0.05, st.remaining) ** (1 / 3));
        const heat = st.inAtmosphere ? 1 - st.altitudeKm / SM.REFERENCE.karmanKm : t > 0 ? 1 : 0;
        uHeat.value = heat;
        bow.visible = rock.visible && heat > 0.02;
        // the wake points back up the path; it is as long as the air the body has already crossed, and fades with heat
        wake.visible = t <= 0 && heat > 0.02;
        if (wake.visible) {
            const back = new THREE.Vector3(-dir.east, -dir.up, dir.north);
            const len = Math.max(st.radiusKm, (SM.REFERENCE.karmanKm - st.altitudeKm) / -dir.up) * 0.9;
            wake.quaternion.setFromUnitVectors(upAxis, back);
            wake.scale.set(st.radiusKm * 0.95, len, st.radiusKm * 0.95);
            wake.position.copy(rock.position);
            wake.material.opacity = Math.min(1, 0.25 + heat);
        }
        bow.position.copy(rock.position).addScaledVector(new THREE.Vector3(dir.east, dir.up, -dir.north), st.radiusKm * 0.5);
        bow.scale.setScalar(st.radiusKm * (2.6 + 3.4 * heat)); bow.material.opacity = 0.85 * heat;
        path.visible = t <= 0; karman.visible = t <= 0;
        trail.visible = t <= 0 && heat > 0;
        if (trail.visible) {
            const k = st.radiusKm, top = SM.impactorState(tl, t - Math.min(4, (SM.REFERENCE.karmanKm - st.altitudeKm) / (tl.speedKms * -dir.up)));
            trail.geometry.setFromPoints([new THREE.Vector3(top.east, top.up, -top.north), new THREE.Vector3(st.east, st.up + k * 0.2, -st.north)]);
        }
        scale.visible = t <= 0 && S.preset === 'size';      // (the yardsticks belong to "How big": in the opening picture they were taken for the asteroid)
        // fireball
        const fb = SM.fireballState(tl, t);
        S.fbVisible = fb.opacity > 0.01 && fb.radiusKm > 0.5;
        const legacy = !S.air;      // air off: the old billboards stand in for the emission march
        fire.visible = legacy && S.fbVisible;
        fire.scale.setScalar(Math.max(fb.radiusKm, 0.001)); fire.material.opacity = 0.05 * fb.opacity ** 1.5;
        // it cools as it fades (display: the colour follows the kernel's fade, white-hot → orange → smoke)
        if (fb.opacity > 0.55) fire.material.color.copy(FIRE_MID).lerp(FIRE_HOT, (fb.opacity - 0.55) / 0.45); else fire.material.color.copy(FIRE_SMOKE).lerp(FIRE_MID, fb.opacity / 0.55);
        core.material.color.copy(fire.material.color);
        haze.visible = fire.visible; haze.material.color.copy(fire.material.color);
        haze.position.set(0, fb.radiusKm * 0.35, 0); haze.scale.setScalar(fb.radiusKm * 2.3); haze.material.opacity = 0.55 * fb.opacity ** 2;
        core.visible = legacy && t > 0 && fb.opacity > 0.02;
        core.position.set(0, Math.min(40, fb.radiusKm * 0.25), 0);
        core.scale.setScalar(Math.max(1, Math.min(fb.radiusKm, 260) * 1.6)); core.material.opacity = 0.9 * fb.opacity * fb.opacity;
        S.flash = 3 * fb.opacity * fb.opacity * (t > 0 ? 1 : 0);      // no distance falloff: keep it small
        flash.position.set(land0.x, 60, land0.z);
        // curtain
        const cu = SM.curtainState(tl, t);
        updateSheet(t);
        curtain.visible = !tl.runs && cu.visible && cu.opacity > 0.01;      // (the old cone, for the old sketch)
        if (curtain.visible) {
            const key = `${cu.baseKm.toFixed(1)}|${cu.heightKm.toFixed(1)}`;
            if (key !== curtainKey) {
                curtain.geometry.dispose();
                curtain.geometry = new THREE.CylinderGeometry(cu.topKm, cu.baseKm, cu.heightKm, 72, 1, true);
                curtainKey = key;
            }
            curtain.position.set(cu.east, cu.heightKm / 2 - SM.curvatureDropKm(cu.baseKm), -cu.north);
            curtain.material.opacity = 0.22 * cu.opacity;         // a faint dust sheet: the fragments below carry the shape
            curtain.material.emissiveIntensity = 0.5 * SM.meltGlow(tl, t * 3);
        }
        // fragments in flight (the curtain is their locus)
        let nAir = 0;
        for (let i = 0; i < FR.length; i++) {
            const f = FR[i], at = SM.fragmentAt(f, t);
            if (!at) { frCol[4 * i + 3] = 0; continue; }
            nAir++;
            const r = at.r;
            frPos[3 * i] = f.east0 + r * Math.sin(f.az); frPos[3 * i + 1] = at.h - SM.curvatureDropKm(r) + 0.3; frPos[3 * i + 2] = -f.north0 - r * Math.cos(f.az);
            inFlight(frPos[3 * i], frPos[3 * i + 1], frPos[3 * i + 2], r, Math.exp(-at.age / (8 + 30 * f.jitter)), fc);
            frCol[4 * i] = fc.r; frCol[4 * i + 1] = fc.g; frCol[4 * i + 2] = fc.b;
            frCol[4 * i + 3] = 0.85 * Math.min(1, (f.flightS - at.age) / 6 + 0.15) * (S.rock ? 1 - (f.x / tl.transientRadiusKm) ** 6 : 1);      // (the slowest, at the lip, are the blocks')
        }
        frGeo.attributes.position.needsUpdate = true; frGeo.attributes.color.needsUpdate = true;
        frags.visible = nAir > 0; S.airborne = nAir; updateBlocks(t);
        // the atmosphere: tunnel, plume, veil (atmosphere.js; the plume and tunnel are its sketches)
        const tu = AT.tunnelState(tl, t);
        S.tunnel = tu; tunnelC.pts.visible = legacy && tu.visible;
        if (tunnelC.pts.visible) {
            tunnelC.pts.material.size = tu.radiusKm * 1.6;
            layCloud(tunnelC, tunnelLen, tu.radiusKm, tu.radiusKm, (i, u, col) => { const a = 0.16 * tu.glow * (0.6 + 0.4 * tunnelC.jit[i]) * (1 - 0.5 * u); col[4 * i] = a; col[4 * i + 1] = a * 0.5; col[4 * i + 2] = a * 0.22; col[4 * i + 3] = 1; });
        }
        const pl = AT.plumeState(tl, t);
        S.plVisible = pl.visible && pl.opacity > 0.01;
        plumeC.pts.visible = legacy && S.plVisible;
        let plLen = 0, plWide = plumeR0;
        if (S.plVisible) {
            const len = Math.min(pl.headKm, 3 * tunnelLen), wide = plumeR0 + AT.PLUME.spread * len;
            plLen = len; plWide = wide;
            plumeC.pts.material.size = Math.max(4, wide * 0.55);
            const cool = 1 - pl.opacity;    // the plume cools from white-hot to grey as it fades
            layCloud(plumeC, len, plumeR0, wide, (i, u, col) => {
                const a = 0.11 * pl.opacity * (0.45 + 0.55 * u) * (0.5 + 0.5 * plumeC.jit[i]);
                col[4 * i] = a; col[4 * i + 1] = a * (0.86 - 0.3 * cool - 0.2 * (1 - u)); col[4 * i + 2] = a * (0.68 - 0.45 * cool - 0.3 * (1 - u)); col[4 * i + 3] = 1;
            });
            plumeHead.visible = legacy; plumeHead.position.copy(backDir).multiplyScalar(len * 0.92).add(land0);
            plumeHead.scale.setScalar(wide * 2.2); plumeHead.material.opacity = 0.5 * pl.opacity;
        } else plumeHead.visible = false;
        // the emission march: the fireball at its temperature, the plume cooling from the fireball's as it fades (glow.js)
        const fbK = GL.fireballTemperatureK(t), thin = S.cutOn ? CUT_FIRE : 1;
        air.setFire({ t, radiusKm: fb.radiusKm, coreKm: FL.radiusKm, liftKm: LT.LIGHT.liftShare * fb.radiusKm, opacity: S.fbVisible ? fb.opacity * thin : 0, temperatureK: fbK, light: S.fireOff ? 0 : FL.light, colour: FL.colour,
            axis: backDir, from: land0, plumeLenKm: plLen, plumeR0, plumeR1: plWide, plumeOpacity: S.plVisible ? pl.opacity * thin : 0, plumeK: fbK,
            tunnelGlow: tu.visible ? tu.glow * thin : 0, tunnelR: tu.radiusKm, tunnelLen, tunnelK: LT.tunnelTemperatureK(tu.glow) });
        S.fbOpacity = S.fbVisible ? fb.opacity : 0; S.fbKm = fb.radiusKm;
        // where thrown-out rock is coming back in, and how hard it heats the sky there
        S.reentry = t > 0 ? GL.reentryPeakAt(t) : { wm2: 0, rKm: 0, solar: 0 };
        const vs = AT.veilState(DM, t, SM.frontsAt(t).debris.km);
        // the veil clears as the light on the ground comes back: at the published pace (after.js), not this page's dust alone
        const soot = t > 0 ? AF.clearing(t / SM.YEAR_S) : 0, cleared = t > 0 && S.winter.key !== 'soot' ? soot + (S.winter.clearing(t / SM.YEAR_S) - soot) * AF.takesOver(t) : soot; vs.alpha *= 1 - cleared; vs.left = 1 - cleared;
        // with the column, the veil sits at the dust's own mean height, at true scale (it was drawn 20 times higher until 2026-12, and read as a bubble)
        vs.heightKm = DM.centroidAt ? DM.centroidAt(t) : null;
        vs.drawnLiftKm = vs.heightKm != null ? Math.max(VEIL_MIN, vs.heightKm) : VEIL_LIFT;
        veil.scale.setScalar((R_KM + vs.drawnLiftKm) / (R_KM + VEIL_LIFT));
        S.veil = vs;
        // with the zonal model the veil's thickness follows each latitude band (dust-zonal.js veilAlphaAt), interpolated between band centres
        const band = DM.veilAlphaAt ? DM.veilAlphaAt(t) : null;
        if (band) { for (let j = 0; j < band.length; j++) band[j] *= 1 - cleared; vs.bandAlpha = band; vs.alpha = band.reduce((a, x) => Math.max(a, x), 0); }
        const vKey = `${vs.capRad.toFixed(3)}|${band ? band.map((x) => x.toFixed(3)).join(',') : vs.alpha.toFixed(3)}`;
        if (vKey !== veilKey) {
            veilKey = vKey;
            const edge = 0.06, J = band ? band.length : 0;
            for (let i = 0; i < veilTheta.length; i++) {
                const x = (vs.capRad - veilTheta[i]) / edge;
                let a = vs.alpha;
                if (band) { const u = Math.max(0, Math.min(J - 1, (veilSinLat[i] + 1) / 2 * J - 0.5)), j0 = Math.floor(u), j1 = Math.min(J - 1, j0 + 1); a = band[j0] + (u - j0) * (band[j1] - band[j0]); }
                veilCol[4 * i + 3] = a * veilMottle[i] * (x >= 1 ? 1 : x <= 0 ? 0 : x * x * (3 - 2 * x));
            }
            veilGeo.attributes.color.needsUpdate = true;
        }
        // the polar vortexes ride on the veil's shell, at its drawn height
        const vx = DM.vortexAt && DM.vortexEdgeDeg ? DM.vortexAt(t) : null;
        S.vortex = vx ? { north: vx.north, south: vx.south } : null;
        for (const vr of vortexRings) {
            vr.V = vx && t > 0 ? vx[vr.h] : 0;
            const edge = vx ? DM.vortexEdgeDeg[vr.h] : null, key = `${edge}|${vs.drawnLiftKm.toFixed(0)}`;
            if (edge != null && vr.key !== key) { vr.key = key; placeVortexRing(vr, edge, vs.drawnLiftKm); }
        }
        applyCut();
        updateBlast(t);
        // the planet: fronts and the sky
        const fr = { ...SM.frontsAt(t), ...wavefrontsAt(t) };
        const tsuOn = updateTsunami(t, FRONTS.find((f) => f.key === 'tsunami').az);
        updateRunUp(t, tsuOn);
        for (const f of frontObjs) {
            const st2 = fr[f.key];
            // the surface waves pass through the antipode and come back: they are drawn for three passes, fading
            const pathKm = f.key === 'R' ? st2.pathKm : st2.km, delta = pathKm / R_KM;
            let show = t > 0 && pathKm > 30 && (f.key === 'R' ? st2.orbit <= 3 : !st2.done);
            if (f.key === 'tsunami' && tsuOn) {
                // the computed run replaces the round estimate: the front is the bright edge of tsuMesh; the label rides it
                f.line.visible = false; f.want = f.tag.visible = tsu.tagAt >= 0;
                if (tsu.tagAt >= 0) f.tag.position.copy(ringPoint(tsu.dDeg[tsu.tagAt] * Math.PI / 180, tsu.bDeg[tsu.tagAt], 60));
                continue;
            }
            f.line.visible = show; f.want = f.tag.visible = show;
            if (!show) continue;
            f.show = f.key === 'R' ? 0.95 / st2.orbit : 0.95;
            const p = f.line.geometry.attributes.position;
            for (let k = 0; k <= 256; k++) { const v = ringPoint(delta, k * 360 / 256, 9); p.setXYZ(k, v.x, v.y, v.z); }
            p.needsUpdate = true;
            f.tag.position.copy(ringPoint(delta, f.az, 60));
        }
        if (S.cutOn) for (const f of frontObjs) f.want = f.tag.visible = false;      // the cut is about the rock
        // a place glows while the surface waves are passing it
        for (const st of siteObjs) {
            const w = st.wave, on = w && t > 0 && [1, 2].some((o) => { const a = o === 1 ? w.arrivalS : (2 * SM.HALF_CIRCUMFERENCE_KM - st.rKm) / (st.rKm / w.arrivalS); return t >= a && t <= a + w.trainS; });
            st.lit = !!on;
            st.dot.material.color.set(on ? '#ffffff' : st.key === 'antipode' ? '#f3f5ff' : '#ffb070');
        }
        // darkness dims the ground; never to black, so the scene stays readable (the readout carries the number)
        const shade = SM.skyShade(t, S.winter);
        S.light = shade.light; S.frontKm = SM.frontsAt(t).debris.km;
        globeMat.emissive.setRGB(0.02 * shade.cold, 0.05 * shade.cold, 0.09 * shade.cold);      // a cold cast as the oceans give up heat
        // the steam where the returning sea lands on the melt (sea-air.js): how wide, how high, how strong are the kernel's
        const stm = SA.steamHistory(tl).at(t); S.steam = stm;
        air.setSteam({ radiusKm: stm.radiusKm, topKm: stm.topM / 1000, opacity: S.sea ? SA.steamShow(stm.powerW) : 0, baseKm: Math.min(0, seaF.sea.floorKm) * S.exaggeration });
        // … and what it comes back as: the cloud it spreads into and the rain under it (sea-air.js rainHistory)
        const rh = SA.rainHistory(tl), cl = rh.cloudAt(t), rn = rh.at(t); S.rain = rn; S.cloud = cl;
        air.setRain({ radiusKm: cl.radiusKm, levelKm: cl.baseKm, thickKm: cl.thickKm, cloud: S.sea ? SA.cloudShow(cl) : 0, rain: S.sea ? SA.rainShow(rn.rateMmH) : 0, rainRadiusKm: rn.radiusKm });
        S.dirty = over.dirty = true;
    }
    // The light on the GROUND is a table by place (light.js groundLight), read by every material: nothing here changes it. What this
    // works out is what the camera itself stands in — under the falling rock and dust, or above it — for the readout, the lit clouds
    // and the sky's glow. With the air off (the old look) the whole scene is dimmed by the planet's light instead.
    function applyShade(dCam, cam = camera) {
        let light = S.light, under = null;
        if (S.air && dCam < 5000) {
            const x = Math.max(0, Math.min(1, (dCam - 2500) / 2500)), w = 1 - x * x * (3 - 2 * x);
            under = SA.underVeil(DM, S.t, S.frontKm ?? 0, S.climbing ? S.climbing.arcKm : Math.min(SM.SCENE_RADIUS_KM, Math.hypot(cam.position.x, cam.position.z)), S.winter);
            light *= 1 - w * (1 - under.light);
        }
        S.localLight = light; S.under = under; const d = SM.shadeDim(S.light); S.tint = d;
        sun.intensity = SUN_INTENSITY * (S.air ? 1 : d); globeMat.color.copy(dim.copy(OCEAN).multiplyScalar(S.air ? 1 : d)); landMat.color.copy(dim.copy(LAND).multiplyScalar(S.air ? 1 : d));
    }

    /** Where the Sun stands (a unit vector): the lamp, the veil's light and the air's all from the one direction. */
    const HOME_SUN = sun.position.clone(), sunNow = HOME_SUN.clone().normalize(), sunBase = sunNow.clone(), sunEq = new THREE.Vector3();
    function turnSun(dir) { sunBase.copy(dir); shine(); }
    /** The view's own Sun, moved north or south to where it stands at that time of year (in the years after; a reader's own hour already has it). */
    function shine() {
        S.seasoned = S.season > 0 && !S.moment && S.t > SM.YEARS_FROM_S; if (!S.seasoned) { lightFrom(sunBase); return; }
        const s0 = sunBase.dot(pole), s = s0 + (Math.sin(declination(S.t / SM.YEAR_S) * Math.PI / 180) - s0) * S.season;
        lightFrom(sunEq.copy(sunBase).addScaledVector(pole, -s0).normalize().multiplyScalar(Math.cos(Math.asin(s))).addScaledVector(pole, s));
    }
    function lightFrom(dir) { sunNow.copy(dir); sun.position.copy(dir).multiplyScalar(HOME_SUN.length()); sun.castShadow = dir.y > 0.03; veilMat.uniforms.uSunDir.value.copy(S.veilSun ?? dir); air.uniforms.uAirSun.value.copy(dir); }
    // ── camera ───────────────────────────────────────────────────────────────
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const R = tl.diameterKm / 2;
    const PRESETS = {
        // from the south-east, square-on to the plane the body flies in, so the slant of its path reads true
        approach: { pos: [300, 85, 300], target: [45, 75, -45] },
        size: { pos: [-70 + R * 4.6, R * 1.5, 70 + R * 4.6], target: [-70 + R * 0.35, R * 0.95, 70 - R * 0.35] },
        sea: { afloat: true },                                        // on the water, 330 km south (seaPose)
        crater: { pos: [-20, 45, 150], target: [0, -5, 10], fitKm: 70 },        // low, so the terraces and the peak ring read
        section: { pos: [141, 34, 141], target: [0, -5, 0], fitKm: 80 },        // square-on to the cut along the asteroid's path
        region: { pos: [-140, 560, 760], target: [0, 0, 20] },
        planet: { globe: true },                                      // the whole globe, whatever the shape of the picture (globePose)
        // the years after: the same globe from over the Atlantic, where most of the land is, at noon there (over years it is noon everywhere)
        years: { globe: true, from: { az: 118, el: 47 }, sun: [0.38, 0.90, -0.10] },
    };
    /** Where to stand to see the whole globe (opening.js globeView). */
    function globePose(cam, opts) { const g = OP.globeView({ fovDeg: cam.fov, aspect: cam.aspect }, opts); return { pos: new THREE.Vector3(...g.pos), target: new THREE.Vector3(...g.target), d: g.d }; }
    /**
     * From the sea: 300 m over the water, 330 km south of the impact, looking level — and AFLOAT: when the wave comes the view rises over it
     * as a ship would. (The sea there lies 8.7 km below the crater's own level, because the Earth is round: until 2026-12-29 this view was
     * given in the crater's level and stood 19 km up.)
     */
    const { AFLOAT } = OP;
    /** The drawn water at distance r on a bearing: still sea level over the curved Earth, and the wave on it. */
    const waterY = (r, az) => SM.SEA_LEVEL_KM * S.exaggeration + surfaceKm(S.t, r, az) - SM.curvatureDropKm(r);
    function seaPose() {
        const r = Math.hypot(AFLOAT.east, AFLOAT.south), y = AFLOAT.upKm + waterY(r, Math.atan2(AFLOAT.east, -AFLOAT.south)), u = (r - 60) / r;
        return { pos: new THREE.Vector3(AFLOAT.east, y, AFLOAT.south), target: new THREE.Vector3(AFLOAT.east * u, y - 0.6, AFLOAT.south * u) };
    }
    /** No camera is left under the wave: over the sea of the scene it is lifted clear of the water that is there now. */
    function keepDry() {
        const r = Math.hypot(camera.position.x, camera.position.z); if (S.guest || !(S.t > 0) || r > SM.SCENE_RADIUS_KM || r < 100) return;
        const up = 0.12 + waterY(r, Math.atan2(camera.position.x, -camera.position.z)) - camera.position.y;
        if (up > 0) { camera.position.y += up; controls.target.y += up; controls.update(); }
    }
    let tween = null;
    // ── the opening (opening.js): while "Camera follows" is on the camera falls beside the asteroid; its place at every instant is the kernel's ──
    function openingPose() { const o = OP.openingPose(tl, S.t, { fovDeg: camera.fov, aspect: camera.aspect }, { calm }); return { pos: new THREE.Vector3(...o.pos), target: new THREE.Vector3(...o.target) }; }
    function rideAlong() {
        if (S.guest) return;
        if (S.afloat && S.preset === 'sea') { const p = seaPose(); if (tween) tween.to = p; else { camera.position.copy(p.pos); controls.target.copy(p.target); controls.update(); S.dirty = true; } return; }
        keepDry();
        if (!S.riding || S.preset !== 'approach' || S.t > 0) return;
        const to = openingPose(); if (tween) { tween.to = to; return; }
        camera.position.copy(to.pos); controls.target.copy(to.target); controls.update(); S.dirty = true;
    }
    function fly(name, { instant = false } = {}) {
        const p = PRESETS[name]; if (!p) return;
        S.preset = name; S.afloat = !!p.afloat; if (S.t <= 0) scale.visible = name === 'size';
        const to = name === 'approach' && S.t <= 0 ? openingPose() : p.afloat ? seaPose() : p.globe ? globePose(camera, { fill: 0.8, lift: 0.08, ...(p.from ?? {}) }) : { pos: new THREE.Vector3(...p.pos), target: new THREE.Vector3(...p.target) };      // (lifted a little: the caption lies over the foot of the picture)
        // on a narrow (phone) stage stand farther back, so the crater still fits across it
        if (p.fitKm) { const across = to.pos.distanceTo(to.target) * Math.tan(camera.fov * Math.PI / 360) * camera.aspect; if (across < p.fitKm) to.pos.sub(to.target).multiplyScalar(p.fitKm / across).add(to.target); }
        const sun0 = sunBase.clone(), sun1 = p.sun ? new THREE.Vector3(...p.sun).normalize() : HOME_SUN.clone().normalize();
        if (instant) { camera.position.copy(to.pos); controls.target.copy(to.target); controls.update(); tween = null; if (!S.moment) turnSun(sun1); S.dirty = true; return; }
        tween = { sun0, sun1, from: { pos: camera.position.clone(), target: controls.target.clone() }, to, t0: performance.now(), ms: 900 };
        S.dirty = true;
    }
    controls.addEventListener('start', () => { tween = null; S.riding = S.afloat = false; onUserMove?.(); });
    controls.addEventListener('change', () => { S.dirty = true; S.moved = performance.now(); });

    function resize() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); S.dirty = over.dirty = over.hurry = true; S.guest?.resize(); rideAlong();
    }
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver((e) => { S.visible = e[0].isIntersecting; if (S.visible) S.dirty = true; }).observe(canvas);

    const tmp = new THREE.Vector3();
    // The exposure: the light that reaches the camera where it stands, not where it looks (light.js cameraLight), through the same law as
    // the eye in the view from the ground. In daylight it is 1 and nothing changes.
    const camP = [0, 0, 0];
    function closeIris(cam = camera) {
        camP[0] = cam.position.x; camP[1] = cam.position.y; camP[2] = cam.position.z;
        const up = new THREE.Vector3().copy(cam.position).sub(centre), r = up.length(), h = r - R_KM, rKm = Math.acos(Math.max(-1, Math.min(1, up.y / r))) * R_KM;
        const l = LT.lightAtKm(S.lit, rKm), cl = LT.cameraLight(tl, S.t, camP), above = S.climbing && S.moment?.haze ? AS.hazeAbove(S.moment.haze, h) : LT.aboveDust(h);
        // (on the climb the Sun is the reader's hour's, and the rock in flight may be in front of it)
        const shadow = S.climbing ? S.climbing.shadow : 1, day = S.climbing ? S.climbing.days : 1, seenDay = S.climbing ? 1 + (day - 1) * S.climbing.open : 1, sunHere = l.sun * shadow + (1 - l.sun * shadow) * above;
        // (… and the camera closes for a high Sun as the eye does on the ground (witness.js eyeGain), so the two views meet at one brightness)
        const bright = S.climbing ? AS.dayExposure(day * sunHere, h) : 1, closed = S.air && !S.irisOff ? bright * LT.exposure(1 + (cl.L - 1) * bright) : 1; S.camLight = cl.L; S.iris = LT.flashExposure(closed, S.t, calm);      // (`iris: closed`: a bright place is held back for the camera that has had time to close, so the first instant burns out)
        const shellOwn = LT.opened(sunHere * seenDay + (l.glow + l.melt) / LT.DAY + cl.fire + LT.glowInView(S.lit, rKm, S.climbing ? 960 + AS.horizonKm(h) : 900)); let shellFrom = shellOwn;      // (how far the eye opens for the glowing sky)
        air.setCamera({ sun: sunHere, above, opened: shellOwn, cloudSun: LT.lightAtKm(S.lit, 40).sun, glare: cl.fire * LT.DAY, glareColour: FL.colour, balance: LT.whiteBalance(S.air ? cl.colour : [1, 1, 1]), iris: closed });
        uTint.value.copy(air.uniforms.uWB.value);
        S.climbOpened = LT.opened(sunHere * seenDay + (l.glow + l.melt) / LT.DAY + cl.fire);
        // the climb leaves the ground at the brightness the view from there had (`meet`), and comes to the stage's own by the edge of space
        const m = S.climbing?.meet, Lg = sunHere * seenDay + (l.glow + l.melt) / LT.DAY + cl.fire, white = EXPOSURE * AIR_DISPLAY.gain * S.iris * S.climbOpened * (Lg + LT.FLOOR) * LT.DAY;
        // (by day the two skies meet, in the dark the two grounds: there is no sky then)
        const w = m ? AS.meetShare(h) : 0, byDay = m ? AS.dayShare(Lg) : 0, match = m ? Math.max(0.1, Math.min(10, (m.gain / (EXPOSURE * AIR_DISPLAY.gain * S.iris * S.climbOpened)) ** byDay * (m.white / white) ** (1 - byDay))) ** w : 1;
        if (S.climbing) { S.climbing.match = match; const show = EXPOSURE * AIR_DISPLAY.gain * S.iris * match; if (m) shellFrom = shellOwn * (m.glow / show / shellOwn) ** w; air.setShell(shellFrom, above, show); }
        renderer.toneMappingExposure = EXPOSURE * S.iris * match; section.setIris(S.iris);
        flash.intensity = S.air ? 0 : S.flash;         // (the old lamp over the crater: only without the air; the fire lights the ground in the shaders)
    }
    /** Everything in the scene that depends on who is looking and from how far: set for one camera, just before it draws. */
    function lookThrough(cam, dCam, hPx) {
        // the scene spans 20 km to 40 000 km: near, far and the fog follow the camera's range
        // (from far out, most of the way to the planet is empty: a near plane well off the camera buys the depth buffer the few kilometres
        // between the globe, the crust laid on it and the coastlines)
        const off = cam.position.distanceTo(centre) - R_KM; cam.near = off > 3000 ? 0.45 * off : Math.max(0.5, dCam / 500); cam.far = Math.max(6000, dCam * 2.2 + 16000);
        if (S.climbing) { const h = S.climbing.hKm; if (off <= 3000) cam.near = Math.max(0.002, 0.08 * h); cam.far = Math.max(1500, 2.2 * AS.horizonKm(h) + 3 * h + 1200); }
        cam.updateProjectionMatrix();
        legacyFog.near = 900 + Math.max(0, dCam - 700) * 8; legacyFog.far = legacyFog.near + 1700 + dCam * 6;
        const px = 2 * Math.tan(cam.fov * Math.PI / 360) / hPx; WAVE.setPixel(px); air.update(cam, px); applyShade(dCam, cam); closeIris(cam);
        for (const l of labels) if (l.userData.hid) { l.visible = true; l.userData.hid = false; }      // (what printLabels left out last time gets its chance again)
        graticule.material.opacity = Math.min(0.32, Math.max(0, (dCam - 500) / 4000)); graticule.visible = graticule.material.opacity > 0;
        halo.visible = !S.air && dCam > 6000; halo.material.opacity = Math.min(1, (dCam - 6000) / 6000) * shadeDim;
        const low = !S.climbing && off < 15;      // seen from the water itself
        rings.visible = dCam < 2200 && !low && !(cam === camera && S.preset === 'approach' && S.t <= 0);      // (no distances on the sea while the asteroid is still coming)
        // close in, the fronts are thin lines crossing the picture and their labels pile up over the crater: faint, and unlabelled
        const near = dCam < 900;
        // (and from the water itself they are only lines across the sky, and the band behind the air blast a flat bar: neither is drawn there)
        blastBand.visible = blastOn && !low;
        water.renderOrder = low ? 5 : 1;      // (seen from the water, the plume 300 km off stands behind the wave, not in front of it)
        for (const f of frontObjs) { f.line.material.opacity = low ? 0 : (f.show ?? 0.95) * (near ? 0.35 : 1); f.tag.visible = !!f.want; f.tag.material.opacity = near && f.key !== 'blast' ? 0 : 1; }
        lE.visible = lC.visible = cruise.visible = dCam < 170; lA.visible = !S.cutOn && dCam < 900; karman.visible = dCam < 700 && S.t < 5;      // the small print of the size comparison, only where it can be read
        // the computed wave is paint on a map: it comes in as the camera leaves the scene where the wave itself can be seen
        const far = Math.max(0, Math.min(1, (dCam - 550) / 650)); PGU.uPgWaveOn.value = S.tsuWant ? far * far * (3 - 2 * far) : 0; PGU.uPgOn.value = S.land ? 1 : 0;
        runDots.visible = !!S.runDots && dCam > 1800;
        water.material.polygonOffset = dCam > 1200; water.material.polygonOffsetUnits = -400;      // (from far out the depth buffer cannot tell a shallow sea from its floor: dark specks)
        // the veil is drawn only from far enough out that it is not a ceiling over the local scene
        veil.visible = S.veil && S.veil.alpha > 0.005 && dCam > 2500; veilMat.uniforms.uOpacity.value = Math.min(1, (dCam - 2500) / 2500) * (1 - 0.97 * (S.clear ?? 0));
        if (S.climbing) climbShow(cam, dCam);
        for (const vr of vortexRings) { vr.line.visible = veil.visible && vr.V > 0.05; vr.line.material.opacity = (0.25 + 0.6 * (vr.V ?? 0)) * veilMat.uniforms.uOpacity.value; vr.tag.visible = vr.line.visible && vr.V > 0.3; if (cam !== camera && !S.climbing) vr.line.visible = false; }
        const k = 2 * Math.tan(cam.fov * Math.PI / 360) / hPx;
        for (const st of siteObjs) { st.dot.visible = st.tag.visible = dCam > 2500; st.dot.scale.setScalar((st.lit ? 7 : 4.5) * k * st.dot.getWorldPosition(tmp).distanceTo(cam.position)); }
        for (const t of placeTags) t.visible = S.land && dCam > 5000;
        land.visible = coastLine.visible = S.land && !planet && landStats.loaded && dCam > 1800;
        // labels hold a constant size on screen
        for (const l of labels) { const d = l.getWorldPosition(tmp).distanceTo(cam.position), s = l.userData.px * k * d; l.scale.set(s * l.userData.aspect, s, 1); }
        path.material.opacity = S.cinema ? 0 : 0.45;
        if (S.cinema && cam === camera && dCam < 2500) { rings.visible = false; for (const f of frontObjs) f.line.material.opacity = 0; for (const l of labels) if (l.visible) { l.visible = false; l.userData.hid = true; } }      // (in the film the words are under the picture, not in it)
        if (S.climbing) for (const l of labels) if (!l.userData.onPlanet && l.visible) { l.visible = false; l.userData.hid = true; }
        if (cam === camera || S.climbing) printLabels(cam, k, hPx);
    }
    // Which labels are printed: a place or a front on the far side of the planet has none (they were drawn through the globe until 2026-12,
    // 'antipode' in the middle of the Pacific), and where two would overlap the more important one stays. Placed names sit under their dot.
    const camC = new THREE.Vector3(), nrm = new THREE.Vector3(), upV = new THREE.Vector3();
    function printLabels(cam, k, hPx) {
        cam.updateMatrixWorld(); camC.copy(cam.position).sub(centre); upV.setFromMatrixColumn(cam.matrixWorld, 1);
        const list = [], boxes = [], cv = [camC.x, camC.y, camC.z], w = hPx * cam.aspect;
        for (const l of labels) {
            if (!l.visible || l.material.opacity < 0.02) continue;
            let on = true; for (let o = l.parent; o; o = o.parent) if (!o.visible) { on = false; break; }
            if (!on) continue;
            const u = l.userData, p = l.getWorldPosition(tmp);
            if (u.onPlanet && !S.labelsThrough) { nrm.copy(p).sub(centre).normalize(); if (!PG.inSight([nrm.x, nrm.y, nrm.z], cv, R_KM)) { l.visible = false; u.hid = true; continue; } }
            l.center.set(0.5, u.below ? 0.5 + (u.below / u.px) : 0.5);
            const d = p.distanceTo(cam.position), q = p.project(cam); if (q.z > 1 || Math.abs(q.x) > 1.1 || Math.abs(q.y) > 1.1) continue;
            list.push(l); boxes.push({ x: (q.x + 1) / 2 * w, y: (1 - q.y) / 2 * hPx + (u.below ?? 0), w: u.px * u.aspect * 0.86, h: u.px * 0.8, rank: u.rank ?? 0 });
        }
        S.labelBoxes = boxes;
        if (S.labelsThrough) return;
        PG.declutter(boxes).forEach((keep, i) => { if (!keep) { list[i].visible = false; list[i].userData.hid = true; } });
    }
    // ── the climb from the ground to orbit (ascent.js): the same scene from a camera of its own ──
    // `S.moment` is the hour and the place the reader chose (one Sun for the ground, the climb and the small planet beside it);
    // `S.climbing` is set only while a frame of the climb is drawn.
    let climb = null; const climbCam = new THREE.PerspectiveCamera(60, 1, 0.1, 60000), cv3 = new THREE.Vector3(); climbCam.layers.enable(1); climbCam.layers.enable(2);
    function setMoment(m) {
        S.moment = m; turnSun(m ? cv3.set(...m.sun).normalize() : cv3.copy(HOME_SUN).normalize());
        if (m) { climb ??= createClimb({ scene, air, centre, planet: planetPatch, low: lowTier }); if (climb.key !== m.key) { climb.setPlace(m.at, m.kind); climb.key = m.key; } climb.setMoment({ sun: m.sun, cloud: m.cloud, t: S.t, fine: !!m.fine }); climb.setYears(m.haze ?? null, m.years ?? null, m.murkPerM ?? 0); climb.hide(); }
        else climb?.clear();
        S.dirty = over.dirty = true;
    }
    /** Where a place is drawn on the globe: the map's own, where it has one (paleo-globe.js); the shore on the map's coast, found along its own bearing. */
    function placeOnGlobe(p) {
        const on = planet?.places.find((x) => x.key === p.key); if (on) return { dDeg: on.dDeg, bDeg: on.bDeg };
        const at = { dDeg: p.rKm / R_KM * 180 / Math.PI, bDeg: p.bearingDeg }; if (!planet || p.scene !== 'shore') return at;
        const h = (d) => PG.fieldHeight(planet.field, ...PG.toMap(planet.frame, d, at.bDeg)); let lo = at.dDeg - 2, hi = at.dDeg + 2; if (h(lo) > 0 || h(hi) < 0) return at;
        for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (h(m) < 0) lo = m; else hi = m; }
        return { dDeg: hi, bDeg: at.bDeg };
    }
    function climbShow(cam, dCam) {
        const h = S.climbing.hKm, up = Math.max(0, Math.min(1, (h - 90) / 500));
        veil.visible = !!S.veil && S.veil.alpha > 0.005 && up > 0; veilMat.uniforms.uOpacity.value = up * (S.moment?.haze ? 1 - 0.97 * (S.clear ?? 0) : 1);
        if (S.moment?.haze) veil.scale.setScalar((R_KM + S.moment.haze.topKm) / (R_KM + VEIL_LIFT));      // (one layer, whichever way it is drawn)
        rings.visible = false; water.material.specular.setScalar(0); if (h < 150) for (const f of frontObjs) f.line.visible = false;
        climb.show(h, { opened: LT.aboveDust(h) + (1 - LT.aboveDust(h)) * (S.climbOpened ?? 1), haze: 1 - up });
        hemi.position.copy(cam.position).sub(centre).normalize();
    }
    /** Draw one frame of the climb. `pose`: ascent.js climbPose; `meet`: how bright the view from the ground is at this moment, so that the two meet: { gain: what it multiplies the sky model's unit by, white: white ground there, glow: the glowing sky over its reckoned brightness }. */
    function drawClimb(pose, meet = null) {
        const cam = climbCam, n = pose.pos, r = Math.hypot(...n), hPx = canvas.clientHeight || 1; cam.fov = pose.fovDeg; cam.aspect = camera.aspect;
        cam.position.set(n[0], n[1], n[2]).add(centre); const m = cam.matrixWorld.makeBasis(new THREE.Vector3(...pose.right), new THREE.Vector3(...pose.up), new THREE.Vector3(...pose.fwd).negate()); cam.quaternion.setFromRotationMatrix(m); cam.updateMatrixWorld(true);
        const end = asClimb(n, meet), seen = [hit.visible, you.visible]; lookThrough(cam, Math.max(1, pose.hKm), hPx);
        // the place the reader left, once it is a point (the small view's own marker)
        hit.visible = false; you.visible = !!over.you && pose.hKm > 250; if (you.visible) { const k = 2 * Math.tan(cam.fov * Math.PI / 360) / hPx; you.scale.setScalar(20 * k * you.position.distanceTo(cam.position)); }
        renderer.render(scene, cam); [hit.visible, you.visible] = seen; S.climbMatch = S.climbing.match; end(); S.climbDrawn = (S.climbDrawn ?? 0) + 1;
    }
    /** Set the scene for a camera at n (km from the Earth's centre) in the reader's hour; returns what puts it back. */
    function asClimb(n, meet = null) {
        const r = Math.hypot(...n), mu = (n[0] * S.moment.sun[0] + n[1] * S.moment.sun[1] + n[2] * S.moment.sun[2]) / r, lines = frontObjs.map((f) => f.line.visible);
        S.climbing = { hKm: r - R_KM, arcKm: Math.acos(Math.max(-1, Math.min(1, n[1] / r))) * R_KM, days: AS.hourLight(mu).days, shadow: climb.state.rock ? climb.shadowAt(n.map((x) => x / r)) : 1, meet, match: 1, open: AS.nightOpen(r - R_KM) };
        air.uniforms.uHourOpen.value = S.climbing.open;
        air.uniforms.uDimK.value = mixTo(AS.meetShare(r - R_KM), meet ? 0.11 : 1);
        uBend.value = S.bendOff ? 0 : 1;
        return () => { frontObjs.forEach((f, i) => { f.line.visible = lines[i]; }); climb.hide(); if (S.veil) veil.scale.setScalar((R_KM + S.veil.drawnLiftKm) / (R_KM + VEIL_LIFT)); hemi.position.set(0, 1, 0); water.material.specular.set(WATER_SHINE); uBend.value = 0; air.uniforms.uDimK.value = 1; air.setShell(1, 0, 0); S.climbing = null; };
    }
    const mixTo = (w, low) => 1 + (low - 1) * w;
    // ── the second view: the same scene at the other scale ───────────────────
    // Drawn into a corner of this canvas, copied to a small one (`overview`), then drawn over: one scene, one clock, one WebGL
    // context. While the large view is close in, it shows the whole planet; when the large view is the planet, the crater.
    // Labels are on layer 1 (the large view only); the two markers of the small view, the impact and the reader, on layer 2.
    camera.layers.enable(1); for (const l of labels) l.layers.set(1);
    const marker = (color) => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture(color), transparent: true, depthWrite: false, fog: false, toneMapped: false })); m.layers.set(2); m.renderOrder = 9; scene.add(m); return m; };
    const hit = marker('#ff8a4c'), you = marker('#ffffff'); hit.position.copy(ringPoint(0, 0, 60)); you.visible = false;
    const yUp = new THREE.Vector3(0, 1, 0), meridian = yUp.clone().addScaledVector(pole, -yUp.dot(pole)).normalize(), eastward = new THREE.Vector3().crossVectors(pole, meridian);
    const over = { cv: null, ctx: null, cam: new THREE.PerspectiveCamera(30, 1, 1, 60000), shows: 'planet', turn: { planet: [0, 0], crater: [0, 0] }, look: { lat: 6, lon: -12 }, dirty: true, hurry: false, at: -1e9, frames: 0, on: true };
    over.cam.layers.enable(2);
    function setYouAt(p) {
        over.you = p; over.turn.planet = [0, 0]; over.look = { lat: 6, lon: -12 }; over.dirty = over.hurry = true; if (!p) return;
        const on = planet?.places.find((x) => x.key === p.key);      // (on the land that is drawn: the map's own place, where it has one)
        you.position.copy(on ? ringPoint(on.dDeg * Math.PI / 180, on.bDeg, 90) : ringPoint(p.rKm / R_KM, p.bearingDeg, 90));
        // the globe turns so that the reader and the crater are both on the side that shows: halfway between them faces us
        const m = you.position.clone().sub(centre).normalize().add(yUp).normalize(), la = Math.asin(m.dot(pole)), lo = Math.atan2(m.dot(eastward), m.dot(meridian));
        over.look = { lat: la * 180 / Math.PI, lon: lo * 180 / Math.PI };
    }
    function drawOverview(now) {
        const cv = over.cv; if (!cv || !over.on) return false;
        const far = S.guest ? (S.guest.hKm ?? 0) > (over.shows === 'crater' ? 2500 : 4000) : camera.position.distanceTo(controls.target) > (over.shows === 'crater' ? 4500 : 6000), shows = far ? 'crater' : 'planet';
        if (shows !== over.shows) { over.shows = shows; over.dirty = true; over.onChange?.(shows); }
        if (!over.dirty || (!over.hurry && now - over.at < (air.quality === 'low' ? 300 : 45))) return false;
        const w = cv.clientWidth, h = cv.clientHeight, buf = renderer.domElement, pr = renderer.getPixelRatio(); if (!w || !h) return false;
        const px = Math.min(pr, buf.width / w, buf.height / h), W = Math.floor(w * px), H = Math.floor(h * px); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        const cam = over.cam, [az, el] = over.turn[shows]; cam.aspect = w / h; let d;
        if (shows === 'planet') {
            // north up, like a map: from above a latitude and a longitude counted east from the crater's
            const la = Math.max(-85, Math.min(85, over.look.lat + el)) * Math.PI / 180, lo = (over.look.lon + az) * Math.PI / 180; d = globePose(cam, { fill: 0.93 }).d;
            cam.position.copy(centre).addScaledVector(pole, d * Math.sin(la)).addScaledVector(meridian, d * Math.cos(la) * Math.cos(lo)).addScaledVector(eastward, d * Math.cos(la) * Math.sin(lo)); cam.up.copy(pole); cam.lookAt(centre);
        } else { const a = (-14 + az) * Math.PI / 180, e = Math.max(4, Math.min(88, 34 + el)) * Math.PI / 180; d = 420; cam.up.copy(yUp); cam.position.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)).multiplyScalar(d); cam.lookAt(0, 0, 0); }
        const c = cam.position.clone().sub(centre), end = S.moment && shows === 'planet' ? asClimb([c.x, c.y, c.z]) : null;      // (with a reader on the ground, the small planet has their Sun and the rock over their head)
        cam.updateMatrixWorld(true); lookThrough(cam, d, h);
        const k = 2 * Math.tan(cam.fov * Math.PI / 360) / h; hit.visible = shows === 'planet'; hit.scale.setScalar(13 * k * d * 0.8); you.visible = shows === 'planet' && !!over.you; you.scale.setScalar(20 * k * d * 0.8);
        renderer.shadowMap.autoUpdate = false; renderer.setViewport(0, 0, W / pr, H / pr); renderer.setScissor(0, 0, W / pr, H / pr); renderer.setScissorTest(true);
        renderer.render(scene, cam); end?.();
        renderer.setScissorTest(false); renderer.setViewport(0, 0, canvas.clientWidth, canvas.clientHeight); renderer.shadowMap.autoUpdate = true;
        over.ctx.drawImage(buf, 0, buf.height - H, W, H, 0, 0, W, H);
        over.at = now; over.dirty = false; over.hurry = false; over.frames++; return true;
    }
    function frame(now) {
        requestAnimationFrame(frame);
        if (S.moved && !tween && now - S.moved > 250) { S.moved = 0; onSettle?.(); }        // the camera has come to rest somewhere else: the words beside the picture may depend on where
        if (S.guest) { if (S.visible) { const drew = drawOverview(now); S.guest.frame(now, drew); } return; }        // the view from the ground (stage-ground.js) has the canvas
        seasonStep(now);
        if (tween) {
            const u = Math.min(1, (now - tween.t0) / tween.ms), e = u * u * (3 - 2 * u);
            camera.position.lerpVectors(tween.from.pos, tween.to.pos, e);
            controls.target.lerpVectors(tween.from.target, tween.to.target, e);
            if (tween.sun1 && !S.moment) turnSun(new THREE.Vector3().lerpVectors(tween.sun0, tween.sun1, e).normalize());
            if (u >= 1) tween = null;
            S.dirty = true;
        }
        if (controls.update()) S.dirty = true;
        if (!S.visible) return;
        const drew = drawOverview(now);
        if (!S.dirty && !drew) return;
        lookThrough(camera, camera.position.distanceTo(controls.target), canvas.clientHeight || 1);
        renderer.render(scene, camera);
        S.dirty = false; S.frames++;
    }

    air.setEnabled(S.air);
    resize(); fly('approach', { instant: true }); apply();
    scene.updateMatrixWorld(true);
    requestAnimationFrame(frame);

    return {
        setTime(t) { S.t = Math.max(-SM.APPROACH_S, Math.min(SM.LONG_END_S, t)); rideAlong(); apply(); },
        /** "Camera follows", before the impact: fall beside the asteroid (opening.js) as the clock moves. Any drag ends it (the page turns it off). */
        ride(on) { S.riding = !!on; rideAlong(); },
        setExaggeration(x) { S.exaggeration = x; apply(); },
        setShake(on) { S.shake = !!on && !!quake; apply(); },
        setSea(on) { S.sea = !!on; apply(); },
        /** The rock in section: hand it over once (crater-runs.js decodeSection), then switch the cut on and off. */
        setSection(sec) { section.setRock(sec); section.rock = sec; apply(); },
        setCut(on) { S.cut = !!on; apply(); },
        /** the rock, the blocks and the melt's crust (rock.js); off = the plain tinted ground, the browser gate's control */
        setRock(on) { S.rock = !!on; rockKey = ''; shapeKey = ''; Hprev.fill(NaN); apply(); },
        sectionColours: SECTION_COLORS,
        /** test hook: hold the exposure open (the old white-out) — the browser gate's control. */
        setIris(on) { S.irisOff = !on; S.dirty = true; },
        /** test hook: the fire lights nothing (off = the gate's control). */
        setFireLight(on) { S.fireOff = !on; apply(); },
        /** The air (sky, haze, emission march, glowing shell) on or off — off is the old look, and the browser gate's control. */
        setAir(on) { S.air = !!on; air.setEnabled(S.air); scene.fog = S.air ? null : legacyFog; apply(); },
        /** Lay the 66 Ma continents (data/chicxulub/paleo-map-66.json) on the globe; setLand(false) hides them (the browser control). */
        setPaleoMap(json) { buildLand(json); S.dirty = over.dirty = true; },
        setLand(on) { S.land = !!on; S.dirty = over.dirty = true; },
        /** The dust left out of the picture (0–1), so that the ground under it can be seen; from the second day on. */
        setClear(x) { const v = Math.max(0, Math.min(1, x)); if (v === S.clearWant) return; S.clearWant = v; apply(); S.dirty = over.dirty = true; },
        /** Which published winter the years after follow (after.js WINTERS): its light, its cold, and (drawn) the colour of its haze. */
        setWinter(w) { if (w === S.winter) return; S.winter = w; zoneKey = veilKey = ''; veilMat.uniforms.uTint.value.set(...(VEIL_TINT[w.key] ?? VEIL_TINT.soot)); apply(); S.dirty = over.dirty = over.hurry = true; },
        /** How much of the time of year is in the picture (0: the year's average, 1: that month), eased unless `instant`. */
        setSeason(x, { instant = false } = {}) { S.seasonWant = x; if (instant && S.season !== x) { S.season = x; frostNow(S.t); shine(); S.dirty = over.dirty = true; } },
        /** Lay the 66 Ma map on the globe: the decoded PaleoDEM (paleodem-66.json.gz) and how its axes meet the stage's (paleo-globe.js frameOf). */
        setPlanet(dem, frame) { buildPlanet(dem, frame); apply(); S.dirty = over.dirty = over.hurry = true; },
        /** test hooks: the local disc's old hard edge (off = the bug), and labels drawn through the planet as they were. */
        setEdgeFade(on) { uEdgeOn.value = on ? 1 : 0; S.dirty = true; },
        setLabelsThrough(on) { S.labelsThrough = !!on; S.dirty = true; },
        /** The planet-wide tsunami run on its output grid ({ nx, ny, dDeg, bDeg (stage frame), maxM, arriveS, depthM }); setTsunamiOn(false) puts the round estimate back (the browser control). */
        setTsunami(d) { buildTsunami(d); if (d.runup) buildRunUp(d.runup); apply(); S.dirty = true; },
        setTsunamiOn(on) { S.tsunami = !!on; if (tsu) tsu.key = null; if (runSites) runSites.key = null; apply(); S.dirty = over.dirty = true; },
        /** test hook: the sea round the crater without its wave (off = the browser gate's control). */
        setWave(on) { S.waveOff = !on; waved = true; apply(); },
        /** test hook: where a point (distance°, bearing° from the crater at 66 Ma) lands on the canvas, in CSS px, and whether it faces the camera. */
        screenAt(dDeg, bDeg, lift = 4) {
            const v = ringPoint(dDeg * Math.PI / 180, bDeg, lift), n = v.clone().sub(centre).normalize(), toCam = camera.position.clone().sub(v).normalize();
            const p = v.clone().project(camera);
            return { x: (p.x + 1) / 2 * canvas.clientWidth, y: (1 - p.y) / 2 * canvas.clientHeight, facing: n.dot(toCam) > 0.2 };
        },
        /** Hand the stage the dust column (dust-column.js runColumn) or the zonal model (dust-zonal.js runZonal): the veil then follows its optical depth and height — band by band for the zonal one. */
        /** test hook: point the veil's light somewhere else (the browser gate's negative control); null restores the Sun. */
        setVeilSun(v) { S.veilSun = v ? new THREE.Vector3(...v).normalize() : null; veilMat.uniforms.uSunDir.value.copy(S.veilSun ?? sunNow); S.dirty = true; },
        setDust(col) { if (col?.tauAt) { DM = col; veilKey = ''; apply(); } },
        /** Lend the canvas to another view (stage-ground.js: { frame(now), resize() }), or take it back with null. */
        setGuest(view) { S.guest = view; controls.enabled = !view; tween = null; if (view) view.resize(); else { resize(); apply(); } },
        fly,
        /** For the film (film-view.js): the camera where the film says, now; `sun`: { to, w } turns the light toward another side of the planet. */
        film(p) {
            if (!p) { S.cinema = false; S.dirty = true; return; }
            tween = null; S.riding = S.afloat = false; S.preset = 'film'; S.cinema = true; scale.visible = false;
            controls.enableDamping = false; controls.update(); controls.enableDamping = true;      // (what is left of the reader's last drag would push the film's view aside)
            camera.position.set(...p.pos); controls.target.set(...p.target); controls.update();
            if (!S.moment) turnSun(new THREE.Vector3(...LT.STAGE_SUN).normalize().lerp(tmp.set(...(p.sun?.to ?? LT.STAGE_SUN)).normalize(), p.sun?.w ?? 0).normalize()); S.dirty = true;
        },
        /** The film's opening and its view from the water are the page's own. */
        cinema(on) { S.cinema = !!on; S.dirty = true; },
        get lens() { return { fovDeg: camera.fov, aspect: camera.aspect }; },
        /** capture hook: put the camera somewhere by hand (a one-shot, like a preset). */
        pose(pos, target) { tween = null; camera.position.set(...pos); controls.target.set(...target); controls.update(); S.dirty = true; },
        get state() { return { t: S.t, clear: S.clear ?? 0, winter: S.winter.key, season: S.season, sun: sunNow.toArray(), exaggeration: S.exaggeration, preset: S.preset, frames: S.frames, flying: !!tween, light: S.light, shake: S.shake, shaking: S.shaking, shakeX: SHAKE_DRAWN_X, airborne: S.airborne ?? 0, sea: S.sea, land: S.land, air: S.air, airQuality: air.quality, reentry: S.reentry ?? null, filled: seaF.sea.filled(S.t), cut: !!S.cutOn, rock: S.rock, blocks: S.blocks ?? 0, iris: S.iris ?? 1, cameraDays: S.air ? LT.cameraLight(tl, S.t, camera.position.toArray()).L : 1 }; },
        /** test hook: world positions and sizes of what is drawn (no physics). */
        probe() {
            const p = gGeo.attributes.position.array;
            return {
                rock: { visible: rock.visible, x: rock.position.x, y: rock.position.y, z: rock.position.z, radius: rock.scale.x },
                centreY: p[1], section: { on: !!S.cutOn, loaded: section.loaded }, water: { visible: water.visible, wet: S.wet ?? 0, flowing: S.flowing ?? 0, deepNE: S.deepNE ?? null, deepSW: S.deepSW ?? null, centreY: wGeo.attributes.position.array[1], centreAlpha: wGeo.attributes.color.array[3] }, fireball: { visible: !!S.fbVisible, radius: fire.scale.x, temperatureK: GL.fireballTemperatureK(S.t) }, curtain: { visible: curtain.visible || sheet.visible },
                fragments: { drawn: frags.visible, airborne: S.airborne ?? 0, n: FR.length }, wake: { visible: wake.visible, length: wake.scale.y },
                tunnel: { visible: !!S.tunnel?.visible, radius: S.tunnel?.radiusKm ?? 0 }, plume: { visible: !!S.plVisible, head: plumeHead.position.toArray(), headKm: plumeHead.position.distanceTo(land0) },
                veil: { visible: veil.visible, alpha: S.veil?.alpha ?? 0, capRad: S.veil?.capRad ?? 0, tau: S.veil?.tau ?? 0, light: S.veil?.light ?? 1, heightKm: S.veil?.heightKm ?? null, drawnLiftKm: S.veil?.drawnLiftKm ?? VEIL_LIFT, column: !!DM.centroidAt, bands: S.veil?.bandAlpha ? S.veil.bandAlpha.length : 0, bandAlpha: S.veil?.bandAlpha ?? null },
                vortex: { north: S.vortex?.north ?? 0, south: S.vortex?.south ?? 0, ringsVisible: vortexRings.map((vr) => vr.line.visible) },
                wave: S.wave ? { foamCells: WAVE.field.data.reduce((a, x, i) => a + (i % 4 === 1 && x > 0.05 ? 1 : 0), 0), km: S.wave.km, heightKm: S.wave.heightKm, drawnMax: WAVE.field.topKm } : null,
                blast: { visible: blastBand.visible, km: S.blast?.km ?? 0, show: S.blast?.show ?? 0, overpressurePa: S.blast?.overpressurePa ?? 0 },
                steam: { powerW: S.steam?.powerW ?? 0, topM: S.steam?.topM ?? 0, areaKm2: S.steam?.areaKm2 ?? 0 }, rain: { rateMmH: S.rain?.rateMmH ?? 0, rainRadiusKm: S.rain?.radiusKm ?? 0, radiusKm: S.cloud?.radiusKm ?? 0, levelKm: S.cloud?.baseKm ?? 0 }, localLight: S.localLight ?? 1, breaking: S.breaking ?? 0,
                air: { on: S.air, quality: air.quality, ...air.state, reentryOn: !!S.reentryOn, reentry: S.reentry ?? null, skyVisible: air.sky.visible },
                rockPx: (() => { const v = rock.position.clone().project(camera), d = rock.position.distanceTo(camera.position); return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight, r: rock.scale.x / d / Math.tan(camera.fov * Math.PI / 360) * canvas.clientHeight / 2 }; })(), scaleShown: scale.visible, overWaterKm: camera.position.y - waterY(Math.hypot(camera.position.x, camera.position.z), Math.atan2(camera.position.x, -camera.position.z)),
                camera: camera.position.toArray(), target: controls.target.toArray(), up: camera.up.toArray(),
                fronts: Object.fromEntries(frontObjs.map((f) => { const a = f.line.geometry.attributes.position; return [f.key, { visible: f.line.visible, x: a.getX(0), y: a.getY(0), z: a.getZ(0) }]; })),
                globe: { radius: globe.geometry.parameters.radius, y: globe.position.y, holeKm: globe.geometry.parameters.thetaStart * R_KM, shadows: renderer.shadowMap.enabled && sun.castShadow && ground.receiveShadow, tint: S.tint ?? 1 }, sun: sun.intensity,
                ripple: (() => { let mx = 0; for (let i = 1; i <= RINGS; i++) mx = Math.max(mx, Math.abs((ringWave[i] ? rippleM(ringWave[i], S.t) : 0))); return mx; })(),
                land: { ...landStats, on: S.land, visible: land.visible, coastVisible: coastLine.visible }, planet: planet ? { ready: PGU.uPgReady.value === 1, on: PGU.uPgOn.value === 1, nodes: planet.field.nx * planet.field.ny, places: planet.places, waveOn: PGU.uPgWaveOn.value } : null,
                labels: labels.filter((l) => l.visible && l.userData.onPlanet).map((l) => l.position.toArray()), edge: uEdgeOn.value,
                tsunami: { loaded: !!tsu, on: S.tsunami, visible: !!S.tsuWant && PGU.uPgWaveOn.value > 0, wetCells: tsu ? tsu.wetCells : 0, frontCells: tsu ? tsu.frontCells : 0, cells: tsu ? tsu.n : 0, runupLines: runSites ? runSites.live.length : 0, runupShown: runSites ? runSites.shown : 0, runupVisible: runSites ? runSites.shown > 0 : false, floodInk: PGU.uPgFloodInk.value },
                sites: siteObjs.map((st) => ({ key: st.key, x: st.dot.position.x, y: st.dot.position.y, z: st.dot.position.z, lit: !!st.lit, tagVisible: st.tag.visible, onMap: planet ? planet.places.some((p) => p.key === st.key) : false })),
            };
        },
        renderNow() { scene.updateMatrixWorld(true); lookThrough(camera, camera.position.distanceTo(controls.target), canvas.clientHeight || 1); renderer.render(scene, camera); },
        /** The second, small view: the canvas it is copied to, and what to call when it changes from the planet to the crater or back. Dragging it turns it; a press that does not move is `onPress`. */
        setOverview(cv, { onChange = null, onPress = null } = {}) {
            over.cv = cv; over.ctx = cv.getContext('2d'); over.onChange = onChange; over.dirty = over.hurry = true; new ResizeObserver(() => { over.dirty = over.hurry = true; }).observe(cv);
            let g = null; const turn = (dx, dy) => { const t = over.turn[over.shows], lim = over.shows === 'planet' ? [-85 - over.look.lat, 85 - over.look.lat] : [-30, 54]; t[0] -= dx * 0.5; t[1] = Math.max(lim[0], Math.min(lim[1], t[1] + dy * 0.5)); over.dirty = over.hurry = true; };
            cv.addEventListener('pointerdown', (e) => { g = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 }; try { cv.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ } });
            cv.addEventListener('pointermove', (e) => { if (!g || e.pointerId !== g.id) return; const dx = e.clientX - g.x, dy = e.clientY - g.y; g.far += Math.abs(dx) + Math.abs(dy); g.x = e.clientX; g.y = e.clientY; if (g.far > 5) turn(dx, dy); });
            cv.addEventListener('pointerup', () => { if (g && g.far <= 5) onPress?.(over.shows); g = null; }); cv.addEventListener('pointercancel', () => { g = null; });
            cv.addEventListener('keydown', (e) => { const s = { ArrowLeft: [16, 0], ArrowRight: [-16, 0], ArrowUp: [0, 16], ArrowDown: [0, -16] }[e.key]; if (s) { e.preventDefault(); turn(...s); } });
        },
        /** Where the reader stands (km and bearing from the crater), or null. */
        setYou(p) { setYouAt(p); },
        /** The hour and place of the view from the ground: { sun (stage axes), at, kind, key, cloud }, or null for the stage's own Sun. Set again whenever the clock moves. */
        setMoment, placeOnGlobe, drawClimb,
        /** What a white surface on level ground at a place is drawn at, before the tone curve, over what falls on it in the sky model's unit (the view from the ground is met at this). */
        get climb() { return climb; },
        get climbMatch() { return S.climbMatch; },
        airUniforms: () => air.uniforms,
        /** test hook: the local scene left flat on the climb (the gate's control). */
        setBend(on) { S.bendOff = !on; },
        get overview() {
            const at = (v) => { const p = v.clone().project(over.cam), n = v.clone().sub(centre).normalize(); return { x: (p.x + 1) / 2, y: (1 - p.y) / 2, facing: n.dot(over.cam.position.clone().sub(v).normalize()) }; };
            return { shows: over.shows, moment: !!S.moment, frames: over.frames, turn: [...over.turn[over.shows]], on: !!over.cv, you: over.you ? at(you.position) : null, impact: at(hit.position) };
        },
        fronts: FRONTS.map(({ key, label: text, color }) => ({ key, label: text, color })),
        renderer, groundGeometry: gGeo,
    };
}
