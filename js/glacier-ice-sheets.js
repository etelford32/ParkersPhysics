/**
 * glacier-ice-sheets.js — the Antarctic and Greenland ice sheets on Glacier Watch's globe.
 *
 * A RENDERER of js/ice-sheet-flow.js (PURE) — it holds no projection, no decoding and no
 * tracer law of its own:
 *   • each sheet is ONE mesh laid on the globe at the kernel's own unprojected positions,
 *     textured with the baked bytes (NEAREST — a log-coded speed is not interpolated) and
 *     coloured through ICE_RAMP on a log scale from 1 m/yr to RAMP_MAX. ICE_RAMP is this
 *     layer's own ramp (display): slow ice is ICE-WHITE, so a sheet reads as ice on the dark
 *     globe, and colour is spent only where the ice moves (blue → violet → magenta). The
 *     page's one-hue `rampColor` (dark = slow) painted the whole of Antarctica the colour of
 *     the ocean round it. Ice that was NOT MEASURED — cells ITS_LIVE's mask holds without a
 *     speed, and the product's own hole round the South Pole (the kernel's `poleGap`) — is
 *     drawn as ICE a shade dimmer under ONE fine hatch, never as a speed and never as open
 *     ground, and the edge of the pole gap (the limit of the satellites' coverage) is a dashed circle; the
 *     grounded/floating boundary is a thin dark line;
 *   • WHERE NOTHING WAS MEASURED ROUND THE SOUTH POLE THE FLOW IS MODELLED (js/ice-gap-model.js, its own
 *     baked file): the model's speed in the same colours under the hatch at lower contrast, tracers along
 *     the model's direction, and every readout says "modelled". setModel(false) / a missing file draw the
 *     hole as plain hatched ice. The measured arrays are never altered (the kernel's flowView is a copy);
 *   • tracers are the kernel's `stepTracers` (measured direction, LOG-compressed rate —
 *     the layer's one disclosed dishonesty), drawn as short streaks whose length is the
 *     ground they cover in STREAK_S seconds and whose opacity rises with that rate, so the
 *     slow interior is quiet and the ice streams carry the motion (display).
 *
 * Lifecycle: nothing is fetched until load() (the page calls it once the globe has drawn);
 * a failed load reports through onStatus and draws nothing.
 */
import * as I from './ice-sheet-flow.js';
import * as G from './ice-gap-model.js';

export const RAMP_MAX = 3000;        // m/yr at the top of the colour ramp (display; faster ice clips to it)
const STREAK_S = 0.9, CELLS_PER_QUAD = 6;

// [ramp position, sRGB] — lightness falls all the way, so the order survives greyscale (display)
export const ICE_RAMP = Object.freeze([[0, [242, 247, 251]], [0.14, [214, 234, 246]], [0.29, [160, 208, 240]], [0.575, [62, 146, 230]], [0.78, [86, 88, 222]], [0.92, [156, 60, 204]], [1, [208, 44, 128]]]);
/** PURE: the ice ramp's colour [r, g, b] (0…255) at a ramp position 0…1. */
export function iceRampColor(f) {
    const x = Math.max(0, Math.min(1, f));
    for (let i = 1; i < ICE_RAMP.length; i++) if (x <= ICE_RAMP[i][0]) {
        const [p0, a] = ICE_RAMP[i - 1], [p1, b] = ICE_RAMP[i], t = (x - p0) / (p1 - p0);
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    return ICE_RAMP[ICE_RAMP.length - 1][1].slice();
}

/** PURE: ramp position 0…1 for a speed (log from 1 m/yr to RAMP_MAX). */
export function rampPos(v) { return !(v > 0) ? 0 : Math.max(0, Math.min(1, Math.log10(Math.max(v, 1)) / Math.log10(RAMP_MAX))); }

export class IceSheetLayer {
    /**
     * @param opts { geoToXYZ(lat, lon) → THREE.Vector3 (unit), radius?, tracers?: { antarctica, greenland }, onStatus?, fetchJson,
     *   sceneColor?([r, g, b] 0…1 sRGB) → the colour to WRITE so that pick reaches the screen (a page that tone-maps
     *   its scene afterwards — EarthView's ACES OutputPass — passes earth-rain-model.js `sceneColorFor`; default: as is),
     *   renderOrder? }
     */
    constructor(THREE, { geoToXYZ, radius = 1.0016, tracers = { antarctica: 6000, greenland: 1800 }, onStatus, fetchJson, sceneColor = null, renderOrder = 4 } = {}) {
        this._T = THREE; this._geoToXYZ = geoToXYZ; this._radius = radius; this._nTr = tracers;
        this._sc = sceneColor ?? ((c) => c); this._ro = renderOrder;
        this._fetchJson = fetchJson ?? (async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
        this._onStatus = onStatus ?? (() => {});
        this.group = new THREE.Group(); this.sheets = {}; this.stats = {}; this.gaps = {}; this.index = null; this._parts = [];
        this.flow = true; this.status = 'idle'; this.showModel = true; this.model = null; this.modelError = null;
    }

    get visible() { return this.group.visible; }
    setVisible(on) { this.group.visible = !!on; }
    /** Draw (or not) the MODELLED flow in the unmeasured region; off, the hole is plain hatched ice and readouts carry no model. */
    setModel(on) {
        this.showModel = !!on;
        for (const p of this._parts) { p.mesh.material.uniforms.uModel.value = this.showModel ? 1 : 0; p.tr.cells = I.seedCells(this.showModel ? p.view : p.sheet); }
    }
    setFlow(on) { this.flow = !!on; for (const p of this._parts) p.lines.visible = this.flow; }

    async load() {
        if (this.status === 'loading' || this.status === 'loaded') return;
        this.status = 'loading'; this._onStatus('loading', {});
        try {
            const [index, { gunzip }] = await Promise.all([this._fetchJson(I.INDEX_URL), import('./glacier-catalog.js')]);
            if (index?.format !== 'ice-sheet-flow-v1') throw new Error('unexpected ice-sheet format');
            this.index = index;
            // the MODEL of the unmeasured region (js/ice-gap-model.js) — optional: without it the hole is drawn as plain unmeasured ice
            this.model = null;
            try {
                const mm = await this._fetchJson(G.MODEL_URL), mr = await fetch(I.SHEET_DIR + mm.file);
                if (!mr.ok) throw new Error(`HTTP ${mr.status}`);
                this.model = G.decodeModel(mm, await gunzip(await mr.arrayBuffer()));
            } catch (e) { this.modelError = e?.message ?? String(e); }
            await Promise.all(index.sheets.map(async (m) => {
                const r = await fetch(I.SHEET_DIR + m.file);
                if (!r.ok) throw new Error(`${m.id}: HTTP ${r.status}`);
                const sheet = I.decodeSheet(m, await gunzip(await r.arrayBuffer()), index.encoding);
                this.sheets[m.id] = sheet; this.stats[m.id] = I.sheetStats(sheet); this.gaps[m.id] = I.poleGap(sheet);
                await new Promise(r => setTimeout(r));      // the build is ~100 ms of loops: its own task, so a frame can be drawn between the two sheets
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
        const gap = this.gaps[sheet.id] ?? null, pp = I.pixelOf(sheet, 0, 0);
        const poleUv = [pp[0] / nx, pp[1] / ny], gapR = gap ? [gap.rhoM / (nx * sheet.grid.dx_m), gap.rhoM / (ny * sheet.grid.dy_m)] : [0, 0];
        const idx = new Uint32Array(sx * sy * 6);
        // only quads that hold ice (or the pole gap) are drawn at all — the grids' corners are open ocean
        let o = 0;
        for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
            let any = !!gap && Math.hypot(((i + 0.5) / sx - poleUv[0]) / gapR[0], ((j + 0.5) / sy - poleUv[1]) / gapR[1]) < 1.7;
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
        // B = the MODELLED speed byte where there is no measurement (0 = no model there)
        const model = this.model && this.model.sheet === sheet.id ? this.model : null, view = model ? G.flowView(sheet, model) : sheet;
        if (model) for (let k = 0; k < nx * ny; k++) if (view.modelled[k]) data[4 * k + 2] = view.speed[k];
        const tex = new T.DataTexture(data, nx, ny, T.RGBAFormat); tex.minFilter = tex.magFilter = T.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
        const lut = new Uint8Array(256 * 4);
        for (let b = 1; b < 256; b++) { const c = this._sc(iceRampColor(rampPos(I.speedOfByte(b, sheet.logMax))).map(v => v / 255)); lut.set([c[0] * 255, c[1] * 255, c[2] * 255, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), 4 * b); }
        const lutTex = new T.DataTexture(lut, 256, 1, T.RGBAFormat); lutTex.minFilter = lutTex.magFilter = T.NearestFilter; lutTex.needsUpdate = true;
        const mat = new T.ShaderMaterial({
            transparent: true, depthWrite: false, side: T.DoubleSide,
            uniforms: { uData: { value: tex }, uLut: { value: lutTex }, uTexel: { value: new T.Vector2(1 / nx, 1 / ny) }, uAlpha: { value: 0.96 }, uModel: { value: this.showModel ? 1 : 0 }, uPole: { value: new T.Vector2(...poleUv) }, uGapR: { value: new T.Vector2(...gapR) },
                uNoneA: { value: new T.Vector3(...this._sc([0.84, 0.88, 0.93])) }, uNoneB: { value: new T.Vector3(...this._sc([0.70, 0.76, 0.84])) },
                uRing: { value: new T.Vector3(...this._sc([0.20, 0.30, 0.46])) }, uLine: { value: new T.Vector3(...this._sc([0.10, 0.20, 0.36])) } },
            vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `
                uniform float uModel; uniform sampler2D uData; uniform sampler2D uLut; uniform vec2 uTexel; uniform float uAlpha; uniform vec2 uPole; uniform vec2 uGapR; uniform vec3 uNoneA; uniform vec3 uNoneB; uniform vec3 uRing; uniform vec3 uLine; varying vec2 vUv;
                float cls(vec2 uv) { return floor(texture2D(uData, uv).g * 255.0 + 0.5); }
                void main() {
                    vec4 t = texture2D(uData, vUv);
                    float sb = floor(t.r * 255.0 + 0.5), c = floor(t.g * 255.0 + 0.5);
                    // not measured — the product's hole round the pole, and masked ice with no speed: it IS ice, so it is
                    // drawn as ice, a shade dimmer under a fine hatch (never a speed, never open ground)
                    float h = step(0.74, fract((gl_FragCoord.x + gl_FragCoord.y) / 6.0));
                    vec4 none = vec4(mix(uNoneA, uNoneB, h), 0.96);
                    vec2 q = uGapR.x > 0.0 ? (vUv - uPole) / uGapR : vec2(9.0);
                    float qr = length(q);
                    // the limit of the satellites' coverage: a dashed circle on the gap's edge
                    if (qr > 0.975 && qr < 1.0 && fract(atan(q.y, q.x) * 9.5493) < 0.6) { gl_FragColor = vec4(uRing, 0.95); return; }
                    // MODELLED, not measured (js/ice-gap-model.js): the model's speed in the key's own colours, under the
                    // same hatch at lower contrast — the hatch is what says "not a measurement"
                    float mb = floor(t.b * 255.0 + 0.5);
                    if (uModel > 0.5 && sb < 0.5 && mb > 0.5) none = vec4(mix(texture2D(uLut, vec2((mb + 0.5) / 256.0, 0.5)).rgb, uNoneB, h * 0.55), 0.96);
                    if (c < 0.5) {
                        if (qr >= 1.6) discard;       // cells with no mask just outside the kernel's inscribed circle are the same hole (all ice this far south)
                        gl_FragColor = none;
                        return;
                    }
                    vec4 col = sb < 0.5 ? none : vec4(texture2D(uLut, vec2((sb + 0.5) / 256.0, 0.5)).rgb, uAlpha);
                    // where grounded ice goes afloat: a thin dark line
                    float e = 0.0;
                    for (int k = 0; k < 4; k++) {
                        vec2 d = k == 0 ? vec2(uTexel.x, 0.0) : k == 1 ? vec2(-uTexel.x, 0.0) : k == 2 ? vec2(0.0, uTexel.y) : vec2(0.0, -uTexel.y);
                        float n = cls(vUv + d);
                        if (n > 0.5 && abs(n - c) > 0.5) e = 1.0;
                    }
                    col.rgb = mix(col.rgb, uLine, e * 0.45);
                    gl_FragColor = col;
                }`,
        });
        const mesh = new T.Mesh(geo, mat); mesh.renderOrder = this._ro; mesh.frustumCulled = false;
        // tracers
        const n = this._nTr[sheet.id] ?? 1500, tr = I.makeTracers(this.showModel ? view : sheet, n, sheet.id === 'antarctica' ? 19 : 5);
        const lp = new Float32Array(n * 6), la = new Float32Array(n * 2);
        const lg = new T.BufferGeometry();
        lg.setAttribute('position', new T.BufferAttribute(lp, 3)); lg.setAttribute('aA', new T.BufferAttribute(la, 1));
        const lines = new T.LineSegments(lg, new T.ShaderMaterial({
            transparent: true, depthWrite: false,
            vertexShader: `attribute float aA; varying float vA; void main() { vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `varying float vA; void main() { gl_FragColor = vec4(1.0, 1.0, 1.0, vA); }`,
        }));
        lines.renderOrder = this._ro + 0.01; lines.frustumCulled = false; lines.visible = this.flow;
        this.group.add(mesh, lines);
        this._parts.push({ sheet, view, mesh, lines, tr, lp, la, unit, sx, sy, pxPerS: I.TRACER.kmPerSecond * 1000 / sheet.grid.dx_m });
    }

    /** Advance the tracers by dt seconds of wall time and redraw their streaks. */
    tick(dt) {
        if (!this.group.visible || !this.flow) return;
        const R = this._radius + 0.0006;
        for (const P of this._parts) {
            const { sheet, tr, lp, la, unit, sx, sy } = P, nx = sheet.nx, ny = sheet.ny;
            I.stepTracers(this.showModel ? P.view : sheet, tr, dt);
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
                const u = Math.max(0, (tr.rate[i] - I.TRACER.minRate) / (1 - I.TRACER.minRate));     // 0 at ≤ 1 m/yr … 1 at the full rate
                la[2 * i] = 0; la[2 * i + 1] = Math.max(0, f) * (0.04 + 0.9 * u * u);
            }
            P.lines.geometry.attributes.position.needsUpdate = true; P.lines.geometry.attributes.aA.needsUpdate = true;
        }
    }

    /** What the ice is doing under a point: { sheet, name, v, cls, classLabel } or null (off both grids / no ice). */
    sample(lat, lon) {
        for (const s of Object.values(this.sheets)) {
            const h = I.sampleAt(s, lat, lon);
            const m = h && !(h.v >= 0) && this.model && this.model.sheet === s.id && this.showModel ? G.modelAtCell(this.model, s.logMax, h.i, h.j) : null;
            const model = m ? { v: m.v, towardLonDeg: G.headingMeridianDeg(m.angle), scores: this.model.meta.scores, sigmaKm: this.model.meta.method.sigma_km } : null;
            if (model) model.text = G.describeModel(model);
            if (h && h.cls) return { sheet: s.id, name: s.name, v: h.v, cls: h.cls, classLabel: I.CLASS_LABEL[h.cls], model };
            const gap = this.gaps[s.id];
            if (h && gap && Math.abs(lat) > Math.abs(gap.edgeLatDeg)) return { sheet: s.id, name: s.name, v: NaN, cls: 0, gap: true, gapEdgeLat: gap.edgeLatDeg, model };
            if (h && model) return { sheet: s.id, name: s.name, v: NaN, cls: 0, unmasked: true, model };
        }
        return null;
    }
}

export default IceSheetLayer;
