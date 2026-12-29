/**
 * chicxulub/stage-rock.js — the rock you see: the walls, the crust on the melt, the broken blocks, the asteroid's skin. A RENDERER: no physics.
 * ═══════════════════════════════════════════════════════════════════════════
 * WHAT COMES FROM THE KERNEL (rock.js): which rock lies at each point of the ground (four shares per vertex), how far the
 * sea-floor rock has slid (the pattern below is carried with it), the melt's two temperatures and how much of its skin is
 * torn, where every block is, and the asteroid's relief map.
 * WHAT IS INVENTED HERE, and the page says so: everything finer than about a kilometre — bedding, joints, rubble, the
 * pattern of cracks on the melt, the grain of the asteroid. A pixel mixes two rocks by letting noise decide which one it
 * is, so a share of 30 % is drawn as 30 % of the ground, not as a blend of colours. Each layer of detail fades out where a
 * pixel is wider than it. Colours are display (limestone cream, crust grey-brown, granite pink, basalt-dark melt).
 *
 * The materials are three's own, lit and hazed by stage-air.js applyAir like the rest of the scene.
 * NO BACKTICKS inside the GLSL.
 */
import * as THREE from 'three';
import * as RK from './rock.js';
import { NOISE_GLSL } from './stage-air.js';

/** Display colours (sRGB picks). */
export const ROCK_COLORS = Object.freeze({ seaFloor: '#b09f7c', crust: '#74685f', ring: '#b58c7f', melt: '#2a201c', asteroid: '#857a6d' });
const lin = (h) => { const c = new THREE.Color(h); return new THREE.Vector3(c.r, c.g, c.b); };

/**
 * The pattern's own functions. Every octave stands down where a pixel is wider than a third of it. The joints and the plates on the
 * melt are cells (distance to the nearest wall between two seeds): broken rock and a cooling crust part along straight lines.
 */
const PATTERN_GLSL = `
    ${NOISE_GLSL}
    float rkFbm(vec3 p, float px, int oct) {
        float a = 0.53; float s = 0.0;
        for (int k = 0; k < 6; k++) { if (k >= oct) break; float w = 1.0 - smoothstep(0.18, 0.5, px); if (w <= 0.0) break; s += a * w * (chxNoise(p) - 0.5); p = p * 2.03 + vec3(11.7, 3.1, 7.3); px *= 2.03; a *= 0.5; }
        return s;
    }
    #ifdef RK_CELLS
    // x: distance to the nearest wall (0 on it), y: the cell's own number; the first coordinate wraps every wrap cells (0: it does not)
    vec2 rkCells(vec2 p, float wrap) {
        vec2 n = floor(p); vec2 f = p - n; float a = 9.0; float b = 9.0; float id = 0.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j)); vec2 c = n + g; if (wrap > 0.0) c.x = mod(c.x, wrap);
            vec2 o = vec2(chxHash(vec3(c, 1.7)), chxHash(vec3(c, 8.3))); vec2 r = g + 0.1 + 0.8 * o - f; float d = length(r);
            if (d < a) { b = a; a = d; id = chxHash(vec3(c, 4.1)); } else if (d < b) b = d;
        }
        return vec2(b - a, id);
    }
    #else
    vec2 rkCells(vec2 p, float wrap) { float n = chxNoise(vec3(p * 0.9, 2.0)); return vec2(abs(2.0 * n - 1.0) * 0.8, chxNoise(vec3(p * 0.5, 9.0))); }
    #endif`;

/** The ground's own additions for applyAir, and the uniforms the stage sets. `fine`: all the detail; otherwise half of it (software renderers). */
export function groundRock({ fine = true } = {}) {
    const OCT = fine ? 5 : 2, uniforms = {
        uRkOn: { value: 1 }, uRkHole: { value: new THREE.Vector2() }, uRkAlong: { value: new THREE.Vector2(1, 0) }, uRkTip: { value: new THREE.Vector2(44, 44) }, uRkTip0: { value: new THREE.Vector2(44, 44) }, uRkHinge: { value: 110 },
        uRkMelt: { value: new THREE.Vector4(1000, 1700, 0, 1000) }, uRkSea: { value: lin(ROCK_COLORS.seaFloor) }, uRkCrust: { value: lin(ROCK_COLORS.crust) }, uRkRing: { value: lin(ROCK_COLORS.ring) }, uRkMeltC: { value: lin(ROCK_COLORS.melt) },
    };
    return {
        uniforms,
        vertexHead: 'attribute vec4 aRock; attribute float aRkRise; varying vec4 vRock; varying float vRkRise;',
        vertexMove: 'vRock = aRock; vRkRise = aRkRise;',
        fragmentHead: `${fine ? '#define RK_CELLS' : ''}
            ${PATTERN_GLSL}
            varying vec4 vRock; varying float vRkRise;
            uniform float uRkOn; uniform vec2 uRkHole; uniform vec2 uRkAlong; uniform vec2 uRkTip; uniform vec2 uRkTip0; uniform float uRkHinge;
            uniform vec4 uRkMelt; uniform vec3 uRkSea; uniform vec3 uRkCrust; uniform vec3 uRkRing; uniform vec3 uRkMeltC;
            float rkH = 0.0; float rkMelt = 0.0; float rkFine = 0.0; float rkPx = 0.0; vec2 rkE = vec2(1.0, 0.0);
            // where this rock lay before it moved: the pattern is carried with the sea-floor rock's edge (rock.js carried) and climbs the wall with it
            vec3 rkWhere() {
                vec2 d = vAirW.xz - uRkHole; float r = max(length(d), 0.01); rkE = d / r; float w = 0.5 * (1.0 - dot(rkE, uRkAlong));
                float tip = mix(uRkTip.y, uRkTip.x, w); float tip0 = mix(uRkTip0.y, uRkTip0.x, w);
                float q = r < tip ? tip0 + (r - tip) : r < uRkHinge ? uRkHinge - (uRkHinge - r) * (uRkHinge - tip0) / max(uRkHinge - tip, 1.0) : r;
                return vec3(rkE * max(r, 45.0), q - vRkRise);
            }`,
        fragmentColour: `
            if (uRkOn > 0.5) {
                rkPx = 0.6 * length(fwidth(vAirW)); vec3 p = rkWhere(); vec3 fn = normalize(cross(dFdx(vAirW), dFdy(vAirW))); float steep = smoothstep(0.12, 0.6, 1.0 - abs(fn.y));
                float lump = rkFbm(p * 0.31, rkPx * 0.31, 2); float fine = rkFbm(p * 1.3 + 17.0, rkPx * 1.3, ${OCT}); rkFine = fine;
                float calm = mix(0.45, 1.0, smoothstep(0.05, 2.5, vRkRise));                // the old sea floor where nothing has bent it is mud
                // joints: slabs longer round the hole than across it, as rock bent over an edge parts; a second, finer set
                float fj = (1.0 - smoothstep(0.35, 1.1, rkPx)) * smoothstep(0.05, 2.5, vRkRise) * smoothstep(-0.16, 0.12, rkFbm(p * 0.13 + 41.0, rkPx * 0.13, 2));      // only where the ground has been bent, and in patches
                float joint = 0.0; float slab = 0.5;
                if (fj > 0.0) { float az = atan(rkE.y, rkE.x) / 6.2831853 + 0.5; vec2 c = rkCells(vec2(az * 128.0, p.z * 0.6) + vec2(1.6 * lump + 0.5 * fine, 1.2 * lump - 0.6 * fine), 128.0); joint = 1.0 - smoothstep(0.01, 0.05 + 0.5 * rkPx, c.x); slab = c.y; }
                joint *= fj; slab = mix(0.5, slab, fj);
                float toss = lump * 1.5 + fine * 1.0;
                // noise decides which rock a point is, in proportion to its share
                float solid = max(1.0 - vRock.z, 0.02); float sea = clamp(vRock.x / solid, 0.0, 1.0); float ring = clamp(vRock.y / solid, 0.0, 1.0);
                float isSea = smoothstep(0.36, 0.64, sea + toss * 4.0 * sea * (1.0 - sea)); float isRing = smoothstep(0.36, 0.64, ring - toss * 4.0 * ring * (1.0 - ring));
                rkMelt = smoothstep(0.3, 0.62, vRock.z - toss * 3.2 * vRock.z * (1.0 - vRock.z));
                // bedding shows where the rock is cut steeply
                float beds = vAirW.y * 0.9 + lump * 2.0; float band = (0.6 * sin(6.2832 * beds) + 0.4 * sin(6.2832 * 0.37 * beds + 1.0)) * steep * (1.0 - smoothstep(0.15, 0.5, rkPx));
                vec3 seaC = uRkSea * (1.0 + calm * (1.0 * lump + 1.1 * fine) + 0.3 * band + 0.3 * (slab - 0.5));
                vec3 crustC = uRkCrust * (1.0 + 0.8 * lump + 1.5 * fine + 0.12 * band + 0.35 * (slab - 0.5));
                vec3 rk = mix(mix(crustC, uRkRing * (1.0 + 0.9 * lump + 1.2 * fine + 0.3 * (slab - 0.5)), isRing), seaC, isSea);
                rk *= 1.0 - 0.5 * joint * (1.0 - 0.9 * vRock.w);
                // thrown-out rubble: both rocks broken small, in proportions the page does not know
                vec3 rubble = mix(uRkCrust, uRkSea, clamp(0.55 + 0.9 * fine, 0.0, 1.0)) * (0.85 + 0.6 * lump + 0.9 * fine);
                rk = mix(rk, rubble, vRock.w);
                rk = mix(rk, uRkMeltC * (1.0 + 1.6 * fine + 0.8 * lump), rkMelt);
                diffuseColor.rgb *= max(rk, vec3(0.004));
                rkH = (lump * 1.2 + fine * 0.5 + (slab - 0.5) * 0.12 * (1.0 - joint)) * mix(1.0, 0.35, rkMelt) * mix(calm, 0.55, vRock.w) + 0.06 * band;
            }`,
        // the relief of that pattern, as a lean of the surface (its height is not drawn): the same derivative rule as three's bump map
        fragmentNormal: `
            if (uRkOn > 0.5) {
                vec3 sx = dFdx(-vViewPosition); vec3 sy = dFdy(-vViewPosition); vec3 r1 = cross(sy, normal); vec3 r2 = cross(normal, sx); float det = dot(sx, r1);
                vec3 g = sign(det) * (dFdx(rkH) * r1 + dFdy(rkH) * r2); float gl = length(g); float lim = 0.8 * abs(det); if (gl > lim) g *= lim / max(gl, 1e-9);
                if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - g);
            }`,
        // the melt: a dark skin at its own temperature with the melt showing through where it is torn (rock.js meltFace). The share torn is the
        // kernel's; the plates are invented. A tear is a thousand times brighter than the skin beside it, more than any picture holds: the two are
        // drawn closer together about the brightness they have as a whole (display)
        fragmentEmissive: `
            if (uRkOn > 0.5 && rkMelt > 0.01) {
                vec2 mp = vAirW.xz * 0.24 + 1.4 * vec2(rkFbm(vec3(vAirW.xz * 0.16, 1.0), rkPx * 0.16, 2), rkFbm(vec3(vAirW.xz * 0.16, 7.0), rkPx * 0.16, 2)); vec2 c = rkCells(mp, 0.0);
                float open = uRkMelt.z; float w = 0.03 + 0.5 * open; float ew = 0.24 * rkPx * 1.6;
                float tear = exp(-c.x / w) * w / (w + ew); float fresh = smoothstep(c.y - 0.12, c.y + 0.12, 1.25 * open - 0.12);      // whole plates go under while the floor heaves
                float hot = clamp(max(tear * (1.0 - smoothstep(0.0, 1.0, c.x / (3.0 * w))), fresh * (0.72 + 0.28 * tear)) + 0.5 * rkFine * open, 0.0, 1.0);
                float Tk = mix(uRkMelt.x * (1.0 + 0.1 * rkFine), uRkMelt.y * (1.0 + 0.16 * rkFine), hot); vec3 E = chxHot(Tk); vec3 M = chxHot(uRkMelt.w); const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
                totalEmissiveRadiance += E * pow(max(dot(E, Y), 1e-12) / max(dot(M, Y), 1e-12), -0.6) * rkMelt * smoothstep(700.0, 850.0, Tk) * clamp(1.0 + vGlowK, 0.0, 1.0);      // (−1: under water)
                chxHotShare = 1.0;
            }`,
    };
}

/** A broken block: a lump with flat faces, one shape for all of them (each is squashed and turned its own way). */
function blockGeometry() {
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, v = new THREE.Vector3(), seen = new Map(); let a = 7;
    const rnd = () => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return a / 0x7fffffff; };
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`; if (!seen.has(k)) seen.set(k, 0.72 + 0.42 * rnd()); v.multiplyScalar(seen.get(k)); p.setXYZ(i, v.x, v.y, v.z); }
    g.computeVertexNormals(); return g;
}
/** Two crowds of blocks: `slide` rides the landslide, `fly` is thrown out. Each `set(i, …)` places one; `hide(i)` takes it away. */
export function createBlocks({ applyAir, n }) {
    const geo = blockGeometry(), heat = new THREE.InstancedBufferAttribute(new Float32Array(n), 1), g = geo.clone(); g.setAttribute('aHeat', heat);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.96, metalness: 0, flatShading: true });
    applyAir(mat, { vertexHead: 'attribute float aHeat; varying float vHeat; varying vec3 vBk;', vertexMove: 'vHeat = aHeat; vBk = position * 2.6 + instanceMatrix[3].xyz;',
        fragmentHead: `varying float vHeat; varying vec3 vBk;\n${NOISE_GLSL}`, fragmentColour: 'diffuseColor.rgb *= 0.62 + 0.76 * chxFbm(vBk, 2);',
        fragmentEmissive: 'if (vHeat > 700.0) { totalEmissiveRadiance += chxHot(vHeat); chxHotShare = 1.0; }' });
    const mesh = new THREE.InstancedMesh(g, mat, n); mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
    const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), A = new THREE.Vector3(), Z = new THREE.Vector3(), none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < n; i++) { mesh.setMatrixAt(i, none); mesh.setColorAt(i, new THREE.Color(1, 1, 1)); }
    const drawn = new Uint8Array(n);
    return {
        mesh, material: mat,
        colour(i, c) { mesh.setColorAt(i, c); mesh.instanceColor.needsUpdate = true; },
        set(i, x, y, z, sizeKm, shape, axis, turn, heatK = 0) { drawn[i] = 1; mesh.setMatrixAt(i, M.compose(P.set(x, y, z), Q.setFromAxisAngle(A.set(axis[0], axis[1], axis[2]), turn), Z.set(shape[0], shape[1], shape[2]).multiplyScalar(sizeKm / 2))); heat.array[i] = heatK; },
        hide(i) { if (drawn[i]) { drawn[i] = 0; mesh.setMatrixAt(i, none); } },
        done() { mesh.instanceMatrix.needsUpdate = true; heat.needsUpdate = true; let k = 0; for (const d of drawn) k += d; mesh.visible = k > 0; return k; },
    };
}
/** The colour of a block of one rock or the other (display). */
export function blockColour(seaFloor, tint, out) { return out.set(seaFloor ? ROCK_COLORS.seaFloor : ROCK_COLORS.crust).multiplyScalar(0.8 + 0.5 * tint); }

/** The share of the sunlight falling on it that the ground and sea below the asteroid send back up: assumed, not a measurement of that day. */
const EARTHSHINE = 0.30;
/** The asteroid: rock.js's map as a sphere pushed in and out, its slopes read per pixel. `material(heat)` for the falling one and the one standing beside Everest. */
export function createAsteroid({ applyAir, mapWidth = 512, lead }) {
    const m = RK.asteroidMap({ w: mapWidth, h: mapWidth / 2 }), { w, h } = m, tex = new Uint8Array(4 * w * h);
    for (let i = 0; i < w * h; i++) { for (let c = 0; c < 3; c++) tex[4 * i + c] = Math.round(127.5 + 127.5 * m.normal[3 * i + c]); tex[4 * i + 3] = Math.round(127.5 + 127.5 * m.cav[i]); }
    const map = new THREE.DataTexture(tex, w, h); map.wrapS = THREE.RepeatWrapping; map.minFilter = THREE.LinearMipmapLinearFilter; map.magFilter = THREE.LinearFilter; map.generateMipmaps = true; map.needsUpdate = true;
    const geo = new THREE.SphereGeometry(1, 192, 96), p = geo.attributes.position, uv = geo.attributes.uv, nn = geo.attributes.normal;
    for (let k = 0; k < p.count; k++) {
        const ix = k % 193, iy = (k - ix) / 193, i = Math.round(ix / 192 * w) % w, j = Math.round(iy / 96 * (h - 1)), q = j * w + i, r = m.height[q];
        p.setXYZ(k, p.getX(k) * r, p.getY(k) * r, p.getZ(k) * r); nn.setXYZ(k, m.normal[3 * q], m.normal[3 * q + 1], m.normal[3 * q + 2]); uv.setXY(k, ix / 192 + 0.5 / w, (iy / 96 * (h - 1) + 0.5) / h);
    }
    geo.computeBoundingSphere();
    const uLead = { value: lead }, colour = lin(ROCK_COLORS.asteroid);
    const material = (uHeat) => applyAir(new THREE.MeshStandardMaterial({ color: new THREE.Color(colour.x, colour.y, colour.z), roughness: 0.97, metalness: 0 }), {
        uniforms: { uAst: { value: map }, uHeat, uLead }, vertexHead: 'varying vec3 vAs; varying vec2 vAsUv;', vertexMove: 'vAs = position; vAsUv = uv;',
        fragmentHead: `varying vec3 vAs; varying vec2 vAsUv; uniform sampler2D uAst; uniform mat3 normalMatrix; uniform float uHeat; uniform vec3 uLead; vec3 asN = vec3(0.0, 1.0, 0.0);\n${NOISE_GLSL}`,
        // hollows hold dark dust, crests are fresher rock (display)
        fragmentColour: 'vec4 as4 = texture2D(uAst, vAsUv); asN = normalize(as4.xyz * 2.0 - 1.0); float asG = chxFbm(vAs * 9.0, 3); diffuseColor.rgb *= (0.62 + 0.75 * asG) * (1.0 + 0.55 * (as4.w * 2.0 - 1.0));',
        // the map's slope, and a grain finer than the map (invented)
        fragmentNormal: 'vec3 gN = vec3(chxNoise(vAs * 21.0), chxNoise(vAs * 21.0 + 31.0), chxNoise(vAs * 21.0 + 67.0)) - 0.5; normal = normalize(normalMatrix * normalize(asN + 0.42 * (gN - asN * dot(gN, asN))));',
        // only the face it shows the air glows (display): white-hot at the front, dark rock behind
        // … and its dark side is lit by the sunlit Earth under it, which fills half its sky (EARTHSHINE is assumed: a sea with little cloud over it)
        fragmentEmissive: `vec3 esUp = vAirW - uAirCentre; float esR = length(esUp); esUp /= esR; float esF = ${EARTHSHINE.toFixed(2)} * max(dot(esUp, uAirSun), 0.0) * (6371.0 / esR) * (6371.0 / esR) * 0.5 * (1.0 - dot((vec4(normal, 0.0) * viewMatrix).xyz, esUp)); totalEmissiveRadiance += diffuseColor.rgb * vec3(0.72, 0.95, 1.30) * esF * 0.70; float rl = smoothstep(-0.15, 1.0, dot(asN, uLead)); totalEmissiveRadiance += uHeat * rl * rl * (0.7 + 0.6 * asG) * mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.8, 0.5), rl * rl) * 2.6;`,
    });
    return { geometry: geo, material };
}
