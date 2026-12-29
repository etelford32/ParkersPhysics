/**
 * The tsunami on the stage's sea — a RENDERER: it draws sea-wave.js's surface
 * and computes no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * The kernel's grid (height, how white, where that foam was made, breaking now;
 * distance × bearing) goes to the graphics card as one small texture, and the
 * water's own material reads it per PIXEL: the lean of the surface, so that the
 * wall catches the light or stands in its own shadow, and the foam.
 *
 * The surface itself is lifted by the same texture, at TRUE height. The water's
 * grid is 6–8 km between rings out there and the wall is two or three across,
 * so the rings near the wall are drawn together onto it (`GATHER`): they slide,
 * the sea they carry does not.
 *
 * DISPLAY, not data: the pattern the foam breaks into (lace and streaks: noise
 * tied to the water, so it is carried and squeezed with it), its colour, and
 * the softness of the shadow the wall throws.
 */
import * as THREE from 'three';
import * as SW from './sea-wave.js';

/** The rings within `withinKm` of the wall crowd toward it: offset x → sign(x)·W·(|x|/W)². */
export const GATHER = Object.freeze({ withinKm: 26, fromKm: 150 });
const FOAM_COLOUR = [0.68, 0.74, 0.77];
const { fromKm, stepKm, nR, nAz } = SW.WAVE_GRID, F = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

export function createWave({ fine = true, sun = [-1, 0.35, 0] } = {}) {
    const half = THREE.DataUtils.toHalfFloat, field = SW.waveField(-1);
    const data = new Uint16Array(nR * nAz * 4), tex = new THREE.DataTexture(data, nR, nAz, THREE.RGBAFormat, THREE.HalfFloatType);
    const fr = new Uint16Array(nAz * 4), frTex = new THREE.DataTexture(fr, nAz, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    for (const t of [tex, frTex]) { t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; }
    tex.wrapT = THREE.RepeatWrapping; frTex.wrapS = THREE.RepeatWrapping;
    const hs = Math.hypot(sun[0], sun[2]) || 1;
    const uniforms = { uWv: { value: tex }, uWvFront: { value: frTex }, uWvOn: { value: 0 }, uWvPx: { value: 1e-3 }, uWvSun: { value: new THREE.Vector3(sun[0] / hs, sun[1] / hs, sun[2] / hs) } };
    // (row j is centred on bearing j; column k on fromKm + k·stepKm)
    const read = `uniform sampler2D uWv; uniform float uWvOn;
vec4 wvAt(vec2 xz) { float r = length(xz); if (uWvOn < 0.5 || r < ${F(fromKm)}) return vec4(0.0); float az = atan(xz.x, 1e-6 - xz.y) / 6.28318531; return textureLod(uWv, vec2(((r - ${F(fromKm)}) / ${F(stepKm)} + 0.5) / ${F(nR)}, az + 0.5 / ${F(nAz)}), 0.0); }`;
    return {
        uniforms, field,
        vertexHead: `${read} uniform sampler2D uWvFront;`,
        // (the lift is the water's true height: the relief exaggeration is for the ground)
        vertexMove: `if (uWvOn > 0.5) {
    float wr = length(position.xz); vec2 wh = position.xz / max(wr, 1e-4); float wf = textureLod(uWvFront, vec2(atan(wh.x, 1e-6 - wh.y) / 6.28318531 + 0.5 / ${F(nAz)}, 0.5), 0.0).r, wx = wr - wf;
    if (wf > ${F(GATHER.fromKm)} && abs(wx) < ${F(GATHER.withinKm)}) {
        float w2 = wf + sign(wx) * wx * wx / ${F(GATHER.withinKm)}; transformed.xz = wh * w2;
        transformed.y += (wr * wr - w2 * w2) / 12742.0;      // (the new place lies as far below the level as the Earth has curved by there)
    }
    transformed.y += wvAt(transformed.xz).r;
}`,
        fragmentHead: `${read} uniform float uWvPx; uniform vec3 uWvSun; vec4 wvC = vec4(0.0); float wvFoam = 0.0; float wvShade = 0.0; float wvRough = 0.0; float wvSlope = 0.0;`,
        // foam: broken into lace and streaks, finer the closer one looks and as white as the kernel says on average
        fragmentColour: `if (uWvOn > 0.5) {
    wvC = wvAt(vAirW.xz); float wr = length(vAirW.xz), km = length(vAirW - cameraPosition) * uWvPx; vec2 wh = vAirW.xz / max(wr, 1e-4); float h1 = max(1.0, 0.7 * km);
    wvSlope = (wvAt(vAirW.xz + wh * h1).r - wvAt(vAirW.xz - wh * h1).r) / (2.0 * h1);
    // how much water one pixel covers: far more where the sight line only skims it
    km /= max(0.05, abs(dot(normalize(cameraPosition - vAirW), normalize(vec3(-wvSlope * wh.x, 1.0, -wvSlope * wh.y)))));
    if (wvC.g > 0.004) {
        vec3 wq = vec3(wh * 120.0, (wr + wvC.b) / 7.0);      // (one cell: ~2.5 km along the wave, 7 km the way the water was moving)
        float k1 = 1.0 - smoothstep(1.4, 5.0, km), k2 = 1.0 - smoothstep(0.5, 1.8, km), k3 = 1.0 - smoothstep(0.18, 0.6, km);
        float n1 = chxNoise(wq), n2 = k2 > 0.0 ? chxNoise(wq * vec3(2.7, 2.7, 1.9) + 13.0) : 0.5${fine ? ', n3 = k3 > 0.0 ? chxNoise(wq * vec3(7.3, 7.3, 5.0) + 29.0) : 0.5' : ', n3 = 0.5'};
        float broad = chxNoise(wq * vec3(0.24, 0.24, 0.16) + 7.0);                                       // … in patches some 10 km across and 40 long
${fine ? `        float k4 = 1.0 - smoothstep(0.05, 0.17, km), n4 = k4 > 0.0 ? 0.65 * chxNoise(wq * vec3(23.0, 23.0, 40.0) + 41.0) + 0.35 * chxNoise(wq * vec3(61.0, 61.0, 110.0) + 3.0) : 0.5;` : '        float n4 = 0.5, k4 = 0.0;'}
        float lace = mix(0.5, 1.0 - abs(2.0 * n1 - 1.0), k1) * 0.5 + mix(0.5, 1.0 - abs(2.0 * n2 - 1.0), k2) * 0.32 + mix(0.5, n3, k3) * 0.18;
        // old foam covers less and less of the water, and what is left is thin enough to see through
        float c = wvC.g * smoothstep(95.0, 175.0, wr), left = c * (0.30 + 0.75 * broad), soft = mix(0.40, 0.17, k1);
        float old = smoothstep(1.02 - left - soft, 1.02 - left + soft, lace + k4 * 0.35 * (n4 - 0.5)) * (0.16 + 0.42 * c);
        float now = wvC.a * (0.70 + 0.45 * lace) * mix(1.0, 0.35 + 1.3 * n4, k4); wvRough = k4 * wvC.a;
        wvFoam = clamp(max(old, now), 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(${FOAM_COLOUR.join(', ')}), vec3(1.0, 0.99, 0.95), smoothstep(0.15, 0.7, wvC.a)), wvFoam);
        diffuseColor.a = mix(diffuseColor.a, 1.0, wvFoam);
    }
    // the wall stands in front of a low Sun
    for (int i = 1; i <= ${fine ? 4 : 2}; i++) { float d = float(i) * ${fine ? '1.1' : '2.0'}; wvShade = max(wvShade, smoothstep(0.0, 0.18, wvAt(vAirW.xz + uWvSun.xz * d).r - wvC.r - d * uWvSun.y)); }
    diffuseColor.rgb *= 1.0 - 0.6 * wvShade;
}`,
        // the lean of the surface, taken over no less than a pixel
        fragmentNormal: `if (uWvOn > 0.5) {
    vec2 wh = vAirW.xz / max(length(vAirW.xz), 1e-4); float s = wvSlope; vec3 wn = inverseTransformDirection(normal, viewMatrix); float up = wn.y < 0.0 ? -1.0 : 1.0;
    vec3 lump = vec3(0.0);
    // the breaking face is a heap of tumbling water: lumps of it, a hundred metres and up, catch the light (display)
    if (wvRough > 0.01) { vec3 lq = vec3(vAirW.x, wvC.r * 1.7, vAirW.z); lump = (vec3(chxNoise(lq * 5.5), 0.5, chxNoise(lq * 5.5 + 19.0)) - 0.5) * 1.1 + (vec3(chxNoise(lq * 17.0 + 5.0), 0.5, chxNoise(lq * 17.0 + 37.0)) - 0.5) * 0.7; lump *= wvRough; }
    normal = normalize((viewMatrix * vec4(normalize(wn * up - vec3(wh.x, 0.0, wh.y) * s + lump) * up, 0.0)).xyz);
}`,
        /** Refill for time t (the kernel's grid); returns the field. */
        update(t) {
            SW.waveField(t, field); uniforms.uWvOn.value = field.on ? 1 : 0; if (!field.on) return field;
            for (let i = 0; i < data.length; i++) data[i] = half(field.data[i]);
            for (let j = 0; j < nAz; j++) { fr[4 * j] = half(field.front[2 * j]); fr[4 * j + 1] = half(field.front[2 * j + 1]); }
            tex.needsUpdate = frTex.needsUpdate = true; return field;
        },
        /** How much of the scene one CSS pixel covers at a distance of 1 (radians). */
        setPixel(px) { uniforms.uWvPx.value = px; },
    };
}
