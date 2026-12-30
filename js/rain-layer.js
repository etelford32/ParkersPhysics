/**
 * rain-layer.js — EarthView's two rain layers, drawn through one colour scale (js/rain-scale.js).
 *
 *   forecast    the page's rain texture: our own 0.25° GFS run where it covers the clock, else the 5° frame
 *   satellites  NASA IMERG, half-hourly, turned back into mm/h; the picture under the clock, or the newest
 *               there is (about 5½ hours old). A clock in the future shows nothing: nobody has seen it.
 *
 * A renderer and a loader; the scale, the decode and the choice of times are the kernel's. Both stand
 * over the clouds. Samples are smoothed with a cubic B-spline, because straight interpolation of a
 * shower a few cells wide draws diamonds.
 */
import * as THREE from 'three';
import { GEO_GLSL } from './geo/coords.glsl.js';
import { sceneColorSoft } from './earth-rain-model.js';
import { MIN_MMH, MAX_MMH, IMERG, rainTable, rainColor, rainAt, imergTimes, imergUrl, decodeImerg, usable, sampleCode } from './rain-scale.js';

const VS = /* glsl */`varying vec3 vN; void main() { vN = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS = /* glsl */`
precision highp float;
${GEO_GLSL}
uniform sampler2D uRain, uTable; uniform vec2 uSize; uniform float uSeen, uAlpha;
varying vec3 vN;
// Four linear fetches = one cubic B-spline.
vec4 cubic(sampler2D t, vec2 uv) {
    vec2 p = uv * uSize - 0.5, f = fract(p), i = p - f, a = 1.0 - f;
    vec2 w0 = a * a * a / 6.0, w1 = 2.0 / 3.0 - f * f * (2.0 - f) * 0.5, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3;
    vec2 u0 = (i - 0.5 + w1 / g0) / uSize, u1 = (i + 1.5 + w3 / g1) / uSize;
    return (texture2D(t, vec2(u0.x, u0.y)) * g0.x + texture2D(t, vec2(u1.x, u0.y)) * g1.x) * g0.y + (texture2D(t, vec2(u0.x, u1.y)) * g0.x + texture2D(t, vec2(u1.x, u1.y)) * g1.x) * g1.y;
}
void main() {
    vec4 c = cubic(uRain, normalToUV(normalize(vN)));
    float x = uSeen > 0.5 ? c.r * 255.0 / 254.0 - 1.0 / 254.0 : log2(max(c.a * 10.0, 1e-6) / ${MIN_MMH.toFixed(1)}) / ${Math.log2(MAX_MMH / MIN_MMH).toFixed(6)};
    if (x <= 0.0) discard;
    vec4 k = texture2D(uTable, vec2(clamp(x, 0.0, 1.0) * 0.99609375 + 0.001953125, 0.5));
    gl_FragColor = vec4(k.rgb, k.a * uAlpha);
}`;

export class RainLayers {
    /** parent: the globe; `exposure`: js/earth-rain-model.js sceneColorSoft's; `onStatus(state, text)`: the satellite row's light. */
    constructor(parent, { exposure = null, radius = 1.004, ico = 15, onStatus = () => {}, fetchPixels = loadPixels } = {}) {
        Object.assign(this, { onStatus, fetchPixels });
        const t = this.table = new THREE.DataTexture(rainTable(256, (c) => sceneColorSoft(c, exposure)), 256, 1, THREE.RGBAFormat, THREE.FloatType);
        t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
        const geo = new THREE.IcosahedronGeometry(radius, ico);
        const make = (seen) => {
            const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
                uniforms: { uRain: { value: null }, uTable: { value: t }, uSize: { value: new THREE.Vector2(1, 1) }, uSeen: { value: +seen }, uAlpha: { value: 0.92 } } }));
            m.renderOrder = 3.24; m.visible = false; parent.add(m); return m;
        };
        this.forecast = make(false); this.seen = make(true); this.frame = null; this._on = { forecast: false, seen: false }; this._has = false; this._t = Date.now(); this._bad = new Map(); this._n = 0;
    }
    /** The rain texture (alpha = mm/h ÷ 10) the forecast is drawn from. */
    setForecastTexture(tex) { const i = tex.image; this.forecast.material.uniforms.uRain.value = tex; this.forecast.material.uniforms.uSize.value.set(i.width, i.height); }
    /** Real numbers are in that texture (not the page's stand-in weather). */
    setHasForecast(v) { this._has = v; this._show(); }
    setForecastOn(v) { this._on.forecast = v; this._show(); }
    setSeenOn(v) { this._on.seen = v; this._show(); if (v) this._load(); }
    /** The page's clock. A picture is looked for when it has rested on another half-hour. */
    setTime(t) {
        const d = Math.abs(t - this._t); if (d < IMERG.stepMs / 2) return;
        this._t = t; this._show(); clearTimeout(this._wait); if (this._on.seen) this._wait = setTimeout(() => this._load(), 350);
    }
    _show() { this.forecast.visible = this._on.forecast && this._has; this.seen.visible = this._on.seen && !!this.frame && imergTimes(this._t, Date.now()).length > 0; }
    async _load() {
        const times = imergTimes(this._t, Date.now()), n = ++this._n;
        if (!times.length) { this._show(); this.onStatus('idle', 'Nothing to show: no satellite has seen the future'); return; }
        if (this.frame && times.includes(this.frame.t) && !(this.frame.t < times[0] && !this._bad.has(times[0]))) { this._say(); return; }
        this.onStatus('fetching', 'asking NASA for the rain picture…');
        let failed = null;
        for (const t of times) {
            if (this.frame?.t === t) break;                                     // nothing newer than what is drawn
            if (Date.now() - (this._bad.get(t) ?? 0) < 15 * 60_000) continue;
            try {
                const px = await this.fetchPixels(imergUrl(t)); if (n !== this._n) return;
                const d = decodeImerg(px.data);
                if (!usable(d)) { this._bad.set(t, Date.now()); continue; }      // blank: not published yet
                const tex = new THREE.DataTexture(d.code, px.width, px.height, THREE.RedFormat);
                tex.wrapS = THREE.RepeatWrapping; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
                this.frame?.tex.dispose(); this.frame = { t, tex, code: d.code, w: px.width, h: px.height, wet: d.wet };
                this.seen.material.uniforms.uRain.value = tex; this.seen.material.uniforms.uSize.value.set(px.width, px.height);
                break;
            } catch (e) { failed = e; if (n !== this._n) return; if (!/HTTP 4/.test(e.message)) break; }
        }
        if (!this.frame || !times.includes(this.frame.t)) { this.frame?.tex.dispose(); this.frame = null; this._show(); this.onStatus('error', `No satellite rain for this time${failed ? ` (${failed.message})` : ''}`); return; }
        this._show(); this._say();
    }
    _say() {
        const age = (Date.now() - this.frame.t) / 3_600_000;
        this.onStatus('loaded', `Rain and snow seen by satellites at ${new Date(this.frame.t).toISOString().slice(11, 16)} UT${this._t > Date.now() - 86_400_000 / 2 ? `, ${age.toFixed(1)} hours ago` : `, ${new Date(this.frame.t).toISOString().slice(0, 10)}`} · NASA GPM IMERG. Blank = under 0.1 mm/h or not seen`);
    }
    /** mm/h seen at a point, or null with no picture drawn. */
    seenAt(lat, lon) { return this.seen.visible ? sampleCode(this.frame, lat, lon) : null; }
    /** Paint the key on a canvas: the same table, on its own logarithmic axis. */
    static paintKey(cv) {
        const x = cv.getContext('2d');
        for (let i = 0; i < cv.width; i++) { const [r, g, b, a] = rainColor(rainAt(i / (cv.width - 1))); x.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${a})`; x.fillRect(i, 0, 1, cv.height); }
    }
}

async function loadPixels(url) {
    const r = await fetch(url, { mode: 'cors', signal: AbortSignal.timeout(40_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    // Colours are codes here: no colour management, no premultiplying.
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
    return x.getImageData(0, 0, cv.width, cv.height);
}
