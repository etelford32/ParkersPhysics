/**
 * glacier-ice-sheets.js — the Antarctic and Greenland ice sheets on Glacier Watch's globe.
 *
 * A RENDERER of js/ice-sheet-flow.js (PURE) — it holds no projection, no decoding and no
 * tracer law of its own:
 *   • each sheet is ONE mesh laid on the globe at the kernel's own unprojected positions,
 *     textured with the baked bytes (NEAREST — a log-coded speed is not interpolated) and
 *     coloured through the page's one speed ramp (js/glacier-flowmap.js `rampColor`) on a
 *     log scale from 1 m/yr to RAMP_MAX; ice that ITS_LIVE's mask holds but did not measure
 *     is drawn grey, never as a speed; the grounded/floating boundary is drawn as a pale line;
 *     the product's own hole round the South Pole (the kernel's `poleGap`) is drawn HATCHED as
 *     "not covered" — neither open ground nor a speed;
 *   • tracers are the kernel's `stepTracers` (measured direction, LOG-compressed rate —
 *     the layer's one disclosed dishonesty), drawn as short streaks whose length is the
 *     ground they cover in STREAK_S seconds.
 *
 * Lifecycle: nothing is fetched until load() (the page calls it once the globe has drawn);
 * a failed load reports through onStatus and draws nothing.
 */
import * as I from './ice-sheet-flow.js';
import { rampColor } from './glacier-flowmap.js';

export const RAMP_MAX = 3000;        // m/yr at the top of the colour ramp (display; faster ice clips to it)
const STREAK_S = 0.45, CELLS_PER_QUAD = 6;

/** PURE: ramp position 0…1 for a speed (log from 1 m/yr to RAMP_MAX). */
export function rampPos(v) { return !(v > 0) ? 0 : Math.max(0, Math.min(1, Math.log10(Math.max(v, 1)) / Math.log10(RAMP_MAX))); }

export class IceSheetLayer {
    /** @param opts { geoToXYZ(lat, lon) → THREE.Vector3 (unit), radius?, tracers?: { antarctica, greenland }, onStatus?, fetchJson } */
    constructor(THREE, { geoToXYZ, radius = 1.0016, tracers = { antarctica: 6000, greenland: 1800 }, onStatus, fetchJson } = {}) {
        this._T = THREE; this._geoToXYZ = geoToXYZ; this._radius = radius; this._nTr = tracers;
        this._onStatus = onStatus ?? (() => {}); this._fetchJson = fetchJson;
        this.group = new THREE.Group(); this.sheets = {}; this.stats = {}; this.gaps = {}; this.index = null; this._parts = [];
        this.flow = true; this.status = 'idle';
    }

    get visible() { return this.group.visible; }
    setVisible(on) { this.group.visible = !!on; }
    setFlow(on) { this.flow = !!on; for (const p of this._parts) p.lines.visible = this.flow; }

    async load() {
        if (this.status === 'loading' || this.status === 'loaded') return;
        this.status = 'loading'; this._onStatus('loading', {});
        try {
            const [index, { gunzip }] = await Promise.all([this._fetchJson(I.INDEX_URL), import('./glacier-catalog.js')]);
            if (index?.format !== 'ice-sheet-flow-v1') throw new Error('unexpected ice-sheet format');
            this.index = index;
            await Promise.all(index.sheets.map(async (m) => {
                const r = await fetch(I.SHEET_DIR + m.file);
                if (!r.ok) throw new Error(`${m.id}: HTTP ${r.status}`);
                const sheet = I.decodeSheet(m, await gunzip(await r.arrayBuffer()), index.encoding);
                this.sheets[m.id] = sheet; this.stats[m.id] = I.sheetStats(sheet); this.gaps[m.id] = I.poleGap(sheet);
                this._build(sheet);
            }));
            this.status = 'loaded'; this._onStatus('loaded', { stats: this.stats });
        } catch (e) { this.status = 'error'; this._onStatus('error', { error: e?.message ?? String(e) }); }
    }

    _build(sheet) {
        const T = this._T, { nx, ny } = sheet, R = this._radius;
        const sx = Math.ceil(nx / CELLS_PER_QUAD), sy = Math.ceil(ny / CELLS_PER_QUAD);
        const pos = new Float32Array((sx + 1) * (sy + 1) * 3), uv = new Float32Array((sx + 1) * (sy + 1) * 2), unit = new Float32Array((sx + 1) * (sy + 1) * 3);
        for (let j = 0; j <= sy; j++) for (let i = 0; i <= sx; i++) {
            const px = i / sx * nx, py = j / sy * ny, [x, y] = I.xyOfPixel(sheet, px, py), [lat, lon] = I.unproject(sheet.epsg, x, y);
            const p = this._geoToXYZ(lat, lon), q = j * (sx + 1) + i;
            unit.set([p.x, p.y, p.z], 3 * q); pos.set([p.x * R, p.y * R, p.z * R], 3 * q); uv.set([px / nx, py / ny], 2 * q);
        }
        const gap = I.poleGap(sheet), pp = I.pixelOf(sheet, 0, 0);
        const poleUv = [pp[0] / nx, pp[1] / ny], gapR = gap ? [gap.rhoM / (nx * sheet.grid.dx_m), gap.rhoM / (ny * sheet.grid.dy_m)] : [0, 0];
        const idx = new Uint32Array(sx * sy * 6);
        // only quads that hold ice (or the pole gap) are drawn at all — the grids' corners are open ocean
        let o = 0;
        for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
            let any = !!gap && Math.hypot(((i + 0.5) / sx - poleUv[0]) / gapR[0], ((j + 0.5) / sy - poleUv[1]) / gapR[1]) < 1.2;
            const i0 = Math.floor(i / sx * nx), i1 = Math.min(nx, Math.ceil((i + 1) / sx * nx)), j0 = Math.floor(j / sy * ny), j1 = Math.min(ny, Math.ceil((j + 1) / sy * ny));
            for (let b = j0; b < j1 && !any; b++) for (let a = i0; a < i1; a++) if (sheet.cls[b * nx + a]) { any = true; break; }
            if (!any) continue;
            const a = j * (sx + 1) + i, b = a + 1, c = a + sx + 1, d = c + 1;
            idx.set([a, c, b, b, c, d], o); o += 6;
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.BufferAttribute(uv, 2));
        geo.setIndex(new T.BufferAttribute(idx.subarray(0, o), 1));
        const data = new Uint8Array(nx * ny * 4);
        for (let k = 0; k < nx * ny; k++) { data[4 * k] = sheet.speed[k]; data[4 * k + 1] = sheet.cls[k]; data[4 * k + 3] = 255; }
        const tex = new T.DataTexture(data, nx, ny, T.RGBAFormat); tex.minFilter = tex.magFilter = T.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
        const lut = new Uint8Array(256 * 4);
        for (let b = 1; b < 256; b++) { const c = rampColor(0.12 + 0.88 * rampPos(I.speedOfByte(b, sheet.logMax))); lut.set([c[0], c[1], c[2], 255], 4 * b); }
        const lutTex = new T.DataTexture(lut, 256, 1, T.RGBAFormat); lutTex.minFilter = lutTex.magFilter = T.NearestFilter; lutTex.needsUpdate = true;
        const mat = new T.ShaderMaterial({
            transparent: true, depthWrite: false, side: T.DoubleSide,
            uniforms: { uData: { value: tex }, uLut: { value: lutTex }, uTexel: { value: new T.Vector2(1 / nx, 1 / ny) }, uAlpha: { value: 0.9 }, uPole: { value: new T.Vector2(...poleUv) }, uGapR: { value: new T.Vector2(...gapR) } },
            vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `
                uniform sampler2D uData; uniform sampler2D uLut; uniform vec2 uTexel; uniform float uAlpha; uniform vec2 uPole; uniform vec2 uGapR; varying vec2 vUv;
                float cls(vec2 uv) { return floor(texture2D(uData, uv).g * 255.0 + 0.5); }
                void main() {
                    vec4 t = texture2D(uData, vUv);
                    float sb = floor(t.r * 255.0 + 0.5), c = floor(t.g * 255.0 + 0.5);
                    if (c < 0.5) {
                        // the product's hole round the pole: hatched "not covered" (never open ground, never a speed)
                        vec2 q = uGapR.x > 0.0 ? (vUv - uPole) / uGapR : vec2(9.0);
                        if (dot(q, q) >= 1.0) discard;
                        float h = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 9.0));
                        gl_FragColor = vec4(mix(vec3(0.20, 0.25, 0.34), vec3(0.42, 0.48, 0.58), h), 0.92);
                        return;
                    }
                    vec4 col = sb < 0.5 ? vec4(0.50, 0.57, 0.68, 0.45) : vec4(texture2D(uLut, vec2((sb + 0.5) / 256.0, 0.5)).rgb, uAlpha);
                    // the grounding line / calving front of the shelves: where grounded and floating ice meet
                    float e = 0.0;
                    for (int k = 0; k < 4; k++) {
                        vec2 d = k == 0 ? vec2(uTexel.x, 0.0) : k == 1 ? vec2(-uTexel.x, 0.0) : k == 2 ? vec2(0.0, uTexel.y) : vec2(0.0, -uTexel.y);
                        float n = cls(vUv + d);
                        if (n > 0.5 && abs(n - c) > 0.5) e = 1.0;
                    }
                    col.rgb = mix(col.rgb, vec3(0.93, 0.97, 1.0), e * 0.55);
                    gl_FragColor = col;
                }`,
        });
        const mesh = new T.Mesh(geo, mat); mesh.renderOrder = 4; mesh.frustumCulled = false;
        // tracers
        const n = this._nTr[sheet.id] ?? 1500, tr = I.makeTracers(sheet, n, sheet.id === 'antarctica' ? 19 : 5);
        const lp = new Float32Array(n * 6), la = new Float32Array(n * 2);
        const lg = new T.BufferGeometry();
        lg.setAttribute('position', new T.BufferAttribute(lp, 3)); lg.setAttribute('aA', new T.BufferAttribute(la, 1));
        const lines = new T.LineSegments(lg, new T.ShaderMaterial({
            transparent: true, depthWrite: false,
            vertexShader: `attribute float aA; varying float vA; void main() { vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `varying float vA; void main() { gl_FragColor = vec4(1.0, 1.0, 1.0, vA); }`,
        }));
        lines.renderOrder = 5; lines.frustumCulled = false; lines.visible = this.flow;
        this.group.add(mesh, lines);
        this._parts.push({ sheet, mesh, lines, tr, lp, la, unit, sx, sy, pxPerS: I.TRACER.kmPerSecond * 1000 / sheet.grid.dx_m });
    }

    /** Advance the tracers by dt seconds of wall time and redraw their streaks. */
    tick(dt) {
        if (!this.group.visible || !this.flow) return;
        const R = this._radius + 0.0006;
        for (const P of this._parts) {
            const { sheet, tr, lp, la, unit, sx, sy } = P, nx = sheet.nx, ny = sheet.ny;
            I.stepTracers(sheet, tr, dt);
            const put = (px, py, o) => {            // the sphere point of a pixel coordinate, from the mesh's own vertices
                const fx = Math.max(0, Math.min(sx - 1e-6, px / nx * sx)), fy = Math.max(0, Math.min(sy - 1e-6, py / ny * sy));
                const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, a = 3 * (j * (sx + 1) + i), b = a + 3, c = a + 3 * (sx + 1), d = c + 3;
                const w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = (1 - u) * v, w3 = u * v;
                const x = unit[a] * w0 + unit[b] * w1 + unit[c] * w2 + unit[d] * w3, y = unit[a + 1] * w0 + unit[b + 1] * w1 + unit[c + 1] * w2 + unit[d + 1] * w3,
                    z = unit[a + 2] * w0 + unit[b + 2] * w1 + unit[c + 2] * w2 + unit[d + 2] * w3, s = R / Math.hypot(x, y, z);
                lp[o] = x * s; lp[o + 1] = y * s; lp[o + 2] = z * s;
            };
            for (let i = 0; i < tr.n; i++) {
                const len = Math.max(0.5, tr.rate[i] * P.pxPerS * STREAK_S), c = Math.cos(tr.ang[i]), s = Math.sin(tr.ang[i]);
                put(tr.px[i] - c * len, tr.py[i] + s * len, 6 * i); put(tr.px[i], tr.py[i], 6 * i + 3);
                const f = Math.min(1, tr.age[i] / 0.6, (tr.life[i] - tr.age[i]) / 0.8);      // fade in and out (display)
                la[2 * i] = 0; la[2 * i + 1] = Math.max(0, f) * 0.85;
            }
            P.lines.geometry.attributes.position.needsUpdate = true; P.lines.geometry.attributes.aA.needsUpdate = true;
        }
    }

    /** What the ice is doing under a point: { sheet, name, v, cls, classLabel } or null (off both grids / no ice). */
    sample(lat, lon) {
        for (const s of Object.values(this.sheets)) {
            const h = I.sampleAt(s, lat, lon);
            if (h && h.cls) return { sheet: s.id, name: s.name, v: h.v, cls: h.cls, classLabel: I.CLASS_LABEL[h.cls] };
            const gap = this.gaps[s.id];
            if (h && gap && Math.abs(lat) > Math.abs(gap.edgeLatDeg)) return { sheet: s.id, name: s.name, v: NaN, cls: 0, gap: true, gapEdgeLat: gap.edgeLatDeg };
        }
        return null;
    }
}

export default IceSheetLayer;
