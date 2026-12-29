/**
 * earth-sea-night.js — EarthView's measured sea, its city lights and its Moon:
 * loads the maps, runs the 500 m lights window and writes the uniforms the
 * surface and the clouds read. It computes nothing: the lamps are
 * js/night-lights.js, the Moon js/moonlight.js, the shading
 * js/earth-surface-light.js, the maps scripts/build-earthview-maps.py.
 *
 * Any map that fails to load leaves the old one in place, by itself.
 */
import { EarthDetailInset } from './earth-detail-inset.js';
import { NIGHT_LAYER, NIGHT_LIGHTS, lampPlane } from './night-lights.js';
import { moonAt } from './moonlight.js';
import { darkness } from './earth-surface-light.js';

const MAPS = 'assets/earth/';
const MOON_STEP_MS = 60_000;      // the Moon moves half a degree an hour
const D2R = Math.PI / 180;

const bitmap = async (file) => {
    const r = await fetch(MAPS + file);
    if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
    // The pixels are data: no colour management, no premultiplying.
    return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
};
const pixels = (bmp) => {
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, c.width, c.height).data;
};
const idle = () => new Promise((r) => ('requestIdleCallback' in window ? requestIdleCallback(r, { timeout: 3000 }) : setTimeout(r, 200)));

export class EarthSeaNight {
    constructor({ THREE, earthU, anisotropy = 1 }) {
        this._T = THREE; this._u = earthU; this._aniso = anisotropy;
        const q = new URLSearchParams(location.search);
        this._on = q.get('seanight') !== 'legacy' && q.get('earthlight') !== 'legacy';
        this._tex = {};               // { night: [old, new] }
        this._have = { sea: false, lights: false, window: false };
        this._why = {};
        this._moon = null; this._moonAt = NaN; this._sun = [1, 0, 0]; this._rot = 0;
        this._fp = null; this._winDark = false;
        const plain = matchMedia?.('(max-width: 640px)').matches || navigator.connection?.saveData;
        // By day the window would be fetched and never seen.
        this._inset = this._on && !plain ? new EarthDetailInset({
            layer: NIGHT_LAYER, eventPrefix: 'earth-night',
            activateSpanDeg: NIGHT_LIGHTS.activateSpanDeg, maxTilesAcross: NIGHT_LIGHTS.maxTilesAcross,
            wanted: (fp) => this._have.lights && this._dark(fp),
        }) : null;
        if (this._inset) {
            document.addEventListener('focus-footprint-change', (e) => { this._fp = e.detail; this._winDark = this._dark(e.detail); });
            document.addEventListener('earth-night-inset', (e) => this._window(e.detail));
            document.addEventListener('earth-night-clear', () => { this._have.window = false; this._apply(); });
        }
    }

    /** Is any of this footprint dark enough for lamps at the drawn moment? */
    _dark(fp) {
        if (!fp) return false;
        for (const la of [fp.latMin, fp.latMin + fp.spanLatDeg / 2, fp.latMin + fp.spanLatDeg]) {
            for (const k of [0, 0.5, 1]) {
                const lo = (fp.lonMin + fp.spanLonDeg * k) * D2R + this._rot, c = Math.cos(la * D2R);
                if (darkness(c * Math.cos(lo) * this._sun[0] + Math.sin(la * D2R) * this._sun[1] - c * Math.sin(lo) * this._sun[2]) > 0.05) return true;
            }
        }
        return false;
    }

    _data(plane, w, h, { flipY = false, repeat = false, mips = true } = {}) {
        const T = this._T, four = plane.length === w * h * 4;
        const t = new T.DataTexture(plane, w, h, four ? T.RGBAFormat : T.RedFormat);
        t.unpackAlignment = 1;
        t.flipY = flipY;
        t.wrapS = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping;
        t.wrapT = T.ClampToEdgeWrapping;
        t.magFilter = T.LinearFilter;
        t.minFilter = mips ? T.LinearMipmapLinearFilter : T.LinearFilter;
        t.generateMipmaps = mips;
        t.anisotropy = this._aniso;
        t.needsUpdate = true;
        return t;
    }

    /** Called once the page's own maps are in place (they would overwrite these). */
    async load() {
        if (!this._on) return;
        await Promise.all([this._sea().catch((e) => this._fail('sea', e)), this._lights().catch((e) => this._fail('lights', e))]);
        this._apply();
        this._refresh();
    }
    _fail(what, e) { this._why[what] = String(e?.message || e); console.warn(`[EarthSeaNight] ${what} map not loaded, keeping the old one:`, this._why[what]); }

    async _sea() {
        const [sea, water] = await Promise.all([bitmap('sea-2k.webp'), bitmap('water-2k.webp')]);
        await idle();
        const s = pixels(sea), w = pixels(water), out = new Uint8Array(s.length);
        // √ of linear reflectance, so a byte resolves dark water.
        const code = new Uint8Array(256).map((_, i) => { const x = i / 255; return Math.round(255 * Math.sqrt(x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); });
        for (let i = 0; i < s.length; i += 4) { out[i] = w[i]; out[i + 1] = code[s[i]]; out[i + 2] = code[s[i + 1]]; out[i + 3] = code[s[i + 2]]; }
        this._tex.sea = [this._u.u_specular.value, this._data(out, sea.width, sea.height, { repeat: true })];
        this._have.sea = true;
    }

    async _lights() {
        const bmp = await bitmap('lights-bm.webp');
        await idle();
        const p = pixels(bmp), out = new Uint8Array(p.length >> 2);
        for (let i = 0; i < out.length; i++) out[i] = p[i * 4];
        this._tex.night = [this._u.u_night.value, this._data(out, bmp.width, bmp.height, { repeat: true })];
        this._have.lights = true;
    }

    _window({ canvas, bounds }) {
        const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        const old = this._u.u_night_win.value;
        // Canvas row 0 is north, insetUV's v = 0 is south.
        const src = lampPlane(rgba), w = canvas.width, h = canvas.height, out = new Uint8Array(src.length);
        for (let y = 0; y < h; y++) out.set(src.subarray((h - 1 - y) * w, (h - y) * w), y * w);
        this._u.u_night_win.value = this._data(out, w, h);
        this._u.u_night_bounds.value.set(bounds.lonMin, bounds.latMin, bounds.lonSpan, bounds.latSpan);
        this._have.window = true;
        old?.dispose?.();
        this._apply();
    }

    _apply() {
        const u = this._u, k = this._on ? 1 : 0;
        if (this._have.sea) u.u_specular.value = this._tex.sea[k];
        if (this._have.lights) u.u_night.value = this._tex.night[k];
        u.u_sea_on.value = this._on && this._have.sea ? 1 : 0;
        u.u_lamps_bm.value = this._on && this._have.lights ? 1 : 0;
        u.u_night_win_on.value = this._on && this._have.lights && this._have.window ? 1 : 0;
    }

    _refresh() { if (this._inset && this._fp) this._inset._onFootprint({ detail: this._fp }); }

    /** Each frame: the moment on the page's clock, the drawn Sun (world), the globe's turn. */
    tick(ms, sun, rot) {
        this._sun = [sun.x, sun.y, sun.z]; this._rot = rot;
        if (this._fp && this._inset) {
            const d = this._dark(this._fp);
            if (d !== this._winDark) { this._winDark = d; this._refresh(); }
        }
        if (!(Math.abs(ms - this._moonAt) < MOON_STEP_MS)) {
            this._moonAt = ms;
            this._moon = moonAt(new Date(ms));
        }
        const m = this._override ?? this._moon;
        // Equatorial frame → scene: (x, z, −y), as sunDirectionEquatorial.
        this._u.u_moon.value.set(m.u[0], m.u[2], -m.u[1], this._on ? m.level : 0);
    }

    /** The A/B and the test hook. `moon` replaces the Moon ({ u, level }); null gives the real one back. */
    set(on, { moon } = {}) {
        if (on !== undefined) { this._on = !!on; this._apply(); }
        if (moon !== undefined) this._override = moon;
        return { on: this._on, ...this._have, why: { ...this._why }, year: NIGHT_LIGHTS.year, moon: this._moon, drawn: this._u.u_moon.value.toArray() };
    }
}
