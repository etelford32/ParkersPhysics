/**
 * earth-rain-layer.js — EarthView's "Rain odds" globe layer: a dot at every rain gauge,
 * coloured by the calibrated week-N tercile odds. A RENDERER: every number is
 * js/earth-rain-model.js's (which calls js/precip-outlook.js, the one kernel); the inputs
 * come through js/precip-feed.js `loadRainGauges` (the one loader).
 *
 *   • ONE THREE.Points of 11,659 gauges, sized in CSS pixels (a call reads larger the
 *     stronger it is), round, with a dark rim so a dot reads over bright cloud and snow.
 *     A refused gauge (no forecast that week, no normal) is NOT drawn.
 *   • HOW IT SITS WITH CLOUDS AND WIND: renderOrder 3.25 — after the cloud volume's
 *     compositor quad (3.0) and the cloud decal shells (3.0–3.2), so the odds stay legible
 *     under an overcast picture of the hour; before the wind-trail composite (3.31) and the
 *     wind arrows (3.35), so moving air draws OVER the ground signal. Depth-tested against
 *     the globe only (depthWrite off), so the far side is hidden and nothing else is cut.
 *     Dots fade toward the limb, where 11,659 of them would otherwise pile into a rim.
 *   • THE WEEK FOLLOWS THE TIME SLIDER (`setTime` from the page's time bus) unless one is
 *     picked; the cloud layer shows the HOUR, this layer the WEEK that hour falls in.
 *   • OFF at boot, NOTHING fetched before the first enable (the Volcanoes rule); a degraded
 *     route draws nothing and the status says why — never a quiet globe.
 *   • PICKING IS ANALYTIC (the glacier-catalog rule): ray ∩ the layer's sphere, the hit as a
 *     unit vector in the canonical frame, the nearest DRAWN gauge within the pick radius.
 *
 * Interaction contract (the glacier layers'): getHovered(raycaster) → describe | null,
 * setHighlight(i), setVisible(on), tick(t, pixelScale).
 */
import * as R from './earth-rain-model.js';
import { loadRainGauges } from './precip-feed.js';

export const PICK_PX = 9;
export const RENDER_ORDER = 3.25;

export class EarthRainLayer {
    /**
     * @param opts { geoToXYZ(lat, lon) → THREE.Vector3, radius?, onStatus?(state, detail), load?,
     *   toneExposure? — the page's ACES exposure when its HDR OutputPass is on, else null
     *   (earth-rain-model.js sceneColorFor: the dots must land on the key's colours) }
     */
    constructor(THREE, { geoToXYZ, radius = 1.0036, onStatus, load, toneExposure = null } = {}) {
        this._sceneRGB = Object.fromEntries(Object.entries(R.DOT_RGB).map(([k, c]) => [k, R.sceneColorFor([...c], toneExposure)]));
        this._T = THREE; this._geoToXYZ = geoToXYZ; this._radius = radius;
        this._onStatus = onStatus || (() => {});
        this._load = load || (() => loadRainGauges());
        this._dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        this._pixelScale = 600; this._hi = -1;
        this.group = new THREE.Group(); this.group.visible = false;
        this.data = null; this.cal = null; this.calls = null;
        this._mode = 'follow'; this._timeMs = Date.now(); this._wk = { state: 'unknown', week: null };
        this._inv = new THREE.Matrix4(); this._ray = new THREE.Ray();
        this._sphere = new THREE.Sphere(new THREE.Vector3(), radius); this._hit = new THREE.Vector3();
    }

    get visible() { return this.group.visible; }
    get week() { return this._wk; }

    setVisible(on) {
        this.group.visible = !!on;
        if (on) this._ensureLoaded();
    }

    /** 'follow' or 1..4. */
    setWeekMode(mode) {
        const m = mode === 'follow' ? 'follow' : Number(mode);
        this._mode = Number.isInteger(m) ? m : 'follow';
        this._refreshWeek(true);
    }

    setTime(ms) {
        if (!Number.isFinite(ms)) return;
        this._timeMs = ms;
        if (this._mode === 'follow') this._refreshWeek(false);
    }

    async _ensureLoaded() {
        if (this.data || this._loading) return this._loading;
        this._onStatus('fetching', {});
        this._loading = (async () => {
            try {
                const { body, cal } = await this._load();
                if (!body) throw new Error('the rain-gauge route did not answer');
                if (!cal) throw new Error('calibration.json did not load');
                this.data = R.decodeGaugeWeeks(body);      // throws with the route's reasons on a degraded body
                this.cal = cal;
                this._units = R.unitVectors(this.data.lat, this.data.lon);
                this._build();
                this._refreshWeek(true);
            } catch (e) {
                this._onStatus('error', { error: e?.message ?? String(e) });
            } finally { this._loading = null; }
        })();
        return this._loading;
    }

    _refreshWeek(force) {
        if (!this.data) return;
        const wk = R.resolveWeek(this._mode, this.data.runMs, this._timeMs);
        const same = wk.state === this._wk.state && wk.week === this._wk.week;
        this._wk = wk;
        if (same && !force) return;
        this.calls = wk.state === 'in' ? R.gaugeCalls(this.data, this.cal, wk.week) : null;
        this._paint();
        this._onStatus('loaded', { n: this.data.n, week: wk, calls: this.calls, line: R.statusLine(this.data, this.calls, wk),
            run: this.data.run, freshness: this.data.freshness, weeks: this.data.weeks });
    }

    _build() {
        const T = this._T, n = this.data.n;
        const pos = new Float32Array(3 * n);
        for (let i = 0; i < n; i++) {
            const p = this._geoToXYZ(this.data.lat[i], this.data.lon[i]);
            pos[3 * i] = p.x * this._radius; pos[3 * i + 1] = p.y * this._radius; pos[3 * i + 2] = p.z * this._radius;
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.BufferAttribute(pos, 3));
        g.setAttribute('aColor', this._colAttr = new T.BufferAttribute(new Float32Array(3 * n), 3));
        g.setAttribute('aSize', this._sizeAttr = new T.BufferAttribute(new Float32Array(n), 1));
        g.setAttribute('aHi', this._hiAttr = new T.BufferAttribute(new Float32Array(n), 1));
        this._mat = new T.ShaderMaterial({
            transparent: true, depthWrite: false, depthTest: true,
            uniforms: { uDpr: { value: this._dpr }, uZoom: { value: 1 } },
            vertexShader: `
                attribute vec3 aColor; attribute float aSize; attribute float aHi;
                uniform float uDpr; uniform float uZoom;
                varying vec3 vColor; varying float vHi; varying float vFade;
                void main() {
                    vColor = aColor; vHi = aHi;
                    vec4 mv = modelViewMatrix * vec4(position, 1.0);
                    // limb fade: dots facing the camera full, edge-on ones faint
                    vec3 nrm = normalize(normalMatrix * normalize(position));
                    vFade = smoothstep(0.05, 0.45, dot(nrm, normalize(-mv.xyz)));
                    float px = aSize * uZoom + aHi * 6.0;
                    gl_PointSize = aSize > 0.0 ? px * uDpr : 0.0;
                    gl_Position = projectionMatrix * mv;
                }`,
            fragmentShader: `
                varying vec3 vColor; varying float vHi; varying float vFade;
                void main() {
                    float d = length(gl_PointCoord - 0.5);
                    if (d > 0.5) discard;
                    vec3 rim = mix(vec3(0.02, 0.04, 0.08), vec3(1.0), vHi);
                    vec3 c = mix(vColor, rim, smoothstep(0.30, 0.40, d));
                    float a = (1.0 - smoothstep(0.44, 0.5, d)) * 0.95 * max(vFade, vHi);
                    if (a < 0.01) discard;
                    gl_FragColor = vec4(c, a);
                }`,
        });
        this._points = new T.Points(g, this._mat);
        this._points.frustumCulled = false;
        this._points.renderOrder = RENDER_ORDER;
        this._points.name = 'rain-gauges';
        this.group.add(this._points);
    }

    _paint() {
        if (!this._colAttr) return;
        const n = this.data.n, col = this._colAttr.array, size = this._sizeAttr.array;
        for (let i = 0; i < n; i++) {
            const k = this.calls ? this.calls.cls[i] : R.CLS.NONE;
            const rgb = this._sceneRGB[k];
            if (rgb) { col[3 * i] = rgb[0]; col[3 * i + 1] = rgb[1]; col[3 * i + 2] = rgb[2]; }
            size[i] = R.dotPx(k, this.calls ? this.calls.top[i] : 0);
        }
        this._colAttr.needsUpdate = true; this._sizeAttr.needsUpdate = true;
        if (this._hi >= 0 && (!this.calls || this.calls.cls[this._hi] === R.CLS.NONE)) this.setHighlight(-1);
    }

    setHighlight(i) {
        if (!this._hiAttr || i === this._hi) return;
        if (this._hi >= 0) this._hiAttr.array[this._hi] = 0;
        this._hi = i;
        if (i >= 0) this._hiAttr.array[i] = 1;
        this._hiAttr.needsUpdate = true;
    }

    tick(_t, pixelScale) {
        if (Number.isFinite(pixelScale) && pixelScale > 0) this._pixelScale = pixelScale;
        // a whole-globe view holds 11,659 gauges (a third of them in the US): small there, larger
        // zoomed in so a region reads as a pattern (capped both ways)
        if (this._mat) this._mat.uniforms.uZoom.value = Math.max(0.55, Math.min(1.7, this._pixelScale / 1300));
    }

    /** The gauge under the ray (nearest drawn within PICK_PX on the near side) → describe, or null. */
    getHovered(raycaster) {
        if (!this.group.visible || !this.calls) return null;
        this.group.updateWorldMatrix(true, false);
        this._inv.copy(this.group.matrixWorld).invert();
        this._ray.copy(raycaster.ray).applyMatrix4(this._inv);
        if (!this._ray.intersectSphere(this._sphere, this._hit)) return null;
        const dist = this._ray.origin.distanceTo(this._hit);
        const rad = (PICK_PX * this._dpr / Math.max(1e-6, this._pixelScale)) * dist / this._radius;
        const h = this._hit.clone().normalize();
        const i = R.nearestDrawn(this._units, this.calls.cls, h.x, h.y, h.z, Math.max(rad, 1e-4));
        return i < 0 ? null : this.describe(i);
    }

    describe(i) { return R.describeGauge(this.data, this.cal, this._wk.week, i); }

    /** World position of gauge i (tests / console). */
    worldPosition(i) {
        return this._geoToXYZ(this.data.lat[i], this.data.lon[i]).multiplyScalar(this._radius).applyMatrix4(this.group.matrixWorld);
    }
}
