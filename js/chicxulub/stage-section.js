/**
 * chicxulub/stage-section.js — the Earth cut open along the asteroid's path. A RENDERER: no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * A vertical face through the crater, along the trajectory, painted with the rock of the published 60° run
 * (crater-runs.js `decodeSection`: sediment, crust, mantle, melt, the rock that becomes the peak ring, and the
 * authors' tracer grid, which shows how the rock folded). The face is laid on the STAGE'S OWN ground: each column of
 * the run is slid and stretched so that its surface is the ground the stage is drawing there (hole matched to hole
 * across, surface matched to surface up and down, the bottom of the frame held still), so the cut and the crater
 * never disagree. Between two of the run's frames the two are cross-faded. The colours are display: they name the
 * layers. Below the frame (45 km down) nothing is known here, and the face fades out.
 *
 * NO BACKTICKS inside the GLSL. Ends in three's tonemapping + colorspace chunks, like every shader on this stage.
 */
import * as THREE from 'three';

/** Display colours of the layers (sRGB picks). */
export const SECTION_COLORS = Object.freeze({ sediment: '#cf9f58', crust: '#74665c', mantle: '#2f4438', melt: '#ff7a2a', ring: '#ef8fa6' });
const HALF_KM = 460, COLS = 1840, TOP = 75, BOTTOM = -120;

export function createSection({ glowRgb }) {
    const lin = (h) => { const c = new THREE.Color(h); return new THREE.Vector3(c.r, c.g, c.b); };
    const colData = new Float32Array(COLS * 4), colTex = new THREE.DataTexture(colData, COLS, 1, THREE.RGBAFormat, THREE.FloatType);
    colTex.minFilter = colTex.magFilter = THREE.NearestFilter;
    const blank = new THREE.DataArrayTexture(new Uint8Array(1), 1, 1, 1); blank.format = THREE.RedFormat; blank.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uRock: { value: blank }, uCol: { value: colTex }, uLayers: { value: new THREE.Vector3() },
            uHole: { value: new THREE.Vector2(0, 1) }, uHoleA: { value: new THREE.Vector2(0, 1) }, uHoleB: { value: new THREE.Vector2(0, 1) },
            uFrame: { value: new THREE.Vector4(-85, 25, 0.25, 1) }, uSize: { value: new THREE.Vector2(680, 280) },
            uWhole: { value: 0 }, uEx: { value: 1 }, uIris: { value: 1 }, uDim: { value: 1 }, uMelt: { value: 1 }, uEarthR: { value: 6371 },
            uSed: { value: lin(SECTION_COLORS.sediment) }, uCrust: { value: lin(SECTION_COLORS.crust) }, uMantle: { value: lin(SECTION_COLORS.mantle) },
            uRing: { value: lin(SECTION_COLORS.ring) }, uMeltCool: { value: lin('#5a2418') }, uMeltTag: { value: lin(SECTION_COLORS.melt) }, uMeltHot: { value: new THREE.Vector3(...glowRgb) },
        },
        vertexShader: `
            varying vec2 vSY;
            void main() { vSY = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
            precision highp float; precision highp sampler2DArray;
            varying vec2 vSY;
            uniform sampler2DArray uRock; uniform sampler2D uCol; uniform vec3 uLayers;
            uniform vec2 uHole; uniform vec2 uHoleA; uniform vec2 uHoleB; uniform vec4 uFrame; uniform vec2 uSize;
            uniform float uWhole; uniform float uEx; uniform float uDim; uniform float uIris; uniform float uMelt; uniform float uEarthR;
            uniform vec3 uSed; uniform vec3 uCrust; uniform vec3 uMantle; uniform vec3 uRing; uniform vec3 uMeltCool; uniform vec3 uMeltHot; uniform vec3 uMeltTag;
            // the rock of one frame at run coordinates (x, z): colour, and 0 in a for sky
            vec4 rockAt(float layer, float x, float z) {
                float bottom = uFrame.y - uFrame.z * uSize.y;
                vec2 c = vec2((x - uFrame.x) / uFrame.z, (uFrame.y - z) / uFrame.z);
                if (c.y < 0.0) return vec4(0.0);
                // past the frame's edge the ground is undisturbed layers: the last column, without the tracer grid
                float edge = smoothstep(0.0, 32.0, min(c.x, uSize.x - c.x));
                c = clamp(c, vec2(2.5, 0.5), uSize - vec2(3.5, 0.5));
                float b = floor(texelFetch(uRock, ivec3(ivec2(c), int(layer)), 0).r * 255.0 + 0.5);
                float k = mod(b, 8.0), ink = floor(b / 8.0) / 3.0;
                if (k < 0.5) return vec4(0.0);
                vec3 col = k < 1.5 ? uSed : k < 2.5 ? uCrust : k < 3.5 ? uMantle : k < 4.5 ? (uWhole > 0.0 ? mix(uCrust, uMeltTag, 0.45) : mix(uMeltCool, uMeltHot, uMelt)) : uRing;
                return vec4(col * (1.0 - (k > 3.5 && k < 4.5 ? 0.12 : 0.55) * ink * edge), 1.0);
            }
            void main() {
                float s = vSY.x, z = (vSY.y + s * s / (2.0 * uEarthR)) / uEx;
                float q = (s / ${HALF_KM.toFixed(1)} * 0.5 + 0.5) * ${COLS.toFixed(1)} - 0.5, qf = clamp(floor(q), 0.0, ${(COLS - 2).toFixed(1)}), qu = clamp(q - qf, 0.0, 1.0);
                vec4 col = mix(texelFetch(uCol, ivec2(int(qf), 0), 0), texelFetch(uCol, ivec2(int(qf) + 1, 0), 0), qu);
                float bottom = uFrame.y - uFrame.z * uSize.y;
                float rho = (s - uHole.x) / max(uHole.y, 0.05);
                // up and down: below the ground each column is stretched so its surface is the stage's; above it (the thrown-up sheet) it is slid
                float zA = z <= col.x ? bottom + (z - bottom) * (col.y - bottom) / (col.x - bottom) : col.y + (z - col.x);
                float zB = z <= col.x ? bottom + (z - bottom) * (col.z - bottom) / (col.x - bottom) : col.z + (z - col.x);
                vec4 a = rockAt(uLayers.x, uHoleA.x + rho * uHoleA.y, zA), b = rockAt(uLayers.y, uHoleB.x + rho * uHoleB.y, zB);
                vec4 c = mix(a, b, uLayers.z);
                if (z <= col.x && c.a < 0.5) c = vec4(uCrust, 1.0);              // the stage's ground is never see-through
                // before the impact: the run's first frame, undisturbed, with the rock marked that will melt and that will become the ring
                if (uWhole > 0.0) { if (z > col.x) discard; c = rockAt(0.0, s / uWhole, min(-0.13, (z - col.x) / uWhole)); if (c.a < 0.5) c = vec4(uSed, 1.0); }
                if (c.a < 0.5) discard;
                vec3 rock = c.rgb / c.a;
                rock *= 1.0 - 0.45 * smoothstep(-20.0, -45.0, z);
                if (z < bottom) rock = uMantle * 0.55 * exp((z - bottom) / 22.0);
                // depth lines every 10 km (display)
                float d = abs(fract(z / 10.0 + 0.5) - 0.5) * 10.0, w = fwidth(z);
                if (z < -5.0 && z > bottom) rock = mix(rock, vec3(0.8), 0.1 * (1.0 - smoothstep(0.3 * w, 0.9 * w, d)));
                float glow = max(rock.r - 1.0, 0.0);
                gl_FragColor = vec4(rock * (glow > 0.0 ? 1.0 : 0.95 * uDim) / uIris, 1.0);      // (the iris is the fireball's: it must not dim the drawing)
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`,
        side: THREE.DoubleSide, fog: false,
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-HALF_KM, BOTTOM, 0, HALF_KM, BOTTOM, 0, HALF_KM, TOP * 5, 0, -HALF_KM, TOP * 5, 0], 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.visible = false;
    let rock = null;
    return {
        mesh, columns: COLS, halfKm: HALF_KM,
        setIris(x) { mat.uniforms.uIris.value = x; },
        /** before the impact: the scale of our crater to the run's, else 0. */
        setWhole(scale) { mat.uniforms.uWhole.value = scale; },
        colourOf: (k) => SECTION_COLORS[k],
        get loaded() { return !!rock; },
        /** The raster, once: crater-runs.js decodeSection. */
        setRock(sec) {
            rock = sec;
            const n = sec.nx * sec.nz, data = new Uint8Array(n * sec.timesS.length);
            for (let i = 0; i < sec.timesS.length; i++) data.set(sec.frame(i), i * n);
            const tex = new THREE.DataArrayTexture(data, sec.nx, sec.nz, sec.timesS.length);
            tex.format = THREE.RedFormat; tex.type = THREE.UnsignedByteType; tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.unpackAlignment = 1; tex.needsUpdate = true;
            mat.uniforms.uRock.value = tex; mat.uniforms.uSize.value.set(sec.nx, sec.nz); mat.uniforms.uFrame.value.set(sec.x0Km, sec.topKm, sec.cellKm, 1);
        },
        /**
         * Lay it on the ground at one moment. `at` is crater-runs.js sectionAt; `hole` the stage's own hole { centreKm, halfKm };
         * `groundAt(s)` the stage's ground (km) along the cut; `sampleRun(frame ground, x)` the run's own surface.
         */
        update({ at, hole, groundAt, sampleRun, exaggeration, dim, melt }) {
            const u = mat.uniforms;
            for (let k = 0; k < COLS; k++) {
                const s = ((k + 0.5) / COLS * 2 - 1) * HALF_KM, rho = (s - hole.centreKm) / Math.max(hole.halfKm, 0.05);
                colData[4 * k] = groundAt(s);
                colData[4 * k + 1] = sampleRun(at.a.ground, at.a.hole.centre + rho * at.a.hole.half);
                colData[4 * k + 2] = sampleRun(at.b.ground, at.b.hole.centre + rho * at.b.hole.half);
            }
            colTex.needsUpdate = true;
            u.uLayers.value.set(at.i, at.j, at.u); u.uHole.value.set(hole.centreKm, hole.halfKm);
            u.uHoleA.value.set(at.a.hole.centre, at.a.hole.half); u.uHoleB.value.set(at.b.hole.centre, at.b.hole.half);
            u.uEx.value = exaggeration; u.uDim.value = dim; u.uMelt.value = melt;
        },
    };
}
