/**
 * earth-globe-fields.js — EarthView reading our own 0.25° forecast (EARTHVIEW_VISUALS_PLAN.md 6.1).
 *
 * Joins the loader (js/globe-field-feed.js) and the blend on the graphics card (js/globe-field-gpu.js)
 * to the page: which variables the switched-on layers need, when to redraw, and handing the page's own
 * code the same numbers the globe is drawn from. With nothing on hand the page's 5° textures stay
 * bound, exactly as before; `?globefield=0` keeps them (the A/B and the gates' control).
 */
import { GlobeFieldFeed } from './globe-field-feed.js';
import { GlobeFieldGPU } from './globe-field-gpu.js';
import { refineBuffers, ALOFT_MS } from './globe-field.js';

/** Layer → what it draws from. `clouds` are added by the page only for a time no satellite has seen. */
export const LAYER_VARS = Object.freeze({
    'lyr-weather': ['tempC'], 'lyr-tempvol': ['tempC'],
    'lyr-humidity': ['rhPct'], 'lyr-mist': ['rhPct', 'cloudLowPct'],
    'lyr-precip-rate': ['precipMm'],
    'lyr-wind-850': ['u850', 'v850'], 'lyr-wind-500': ['u500', 'v500'], 'lyr-jet': ['u250', 'v250'],
    'lyr-wind': ['uMs', 'vMs'], 'lyr-convergence': ['uMs', 'vMs'],
    'lyr-isobars': ['mslHpa'], 'lyr-fronts': ['tempC', 'mslHpa', 'uMs', 'vMs'],
});
export const CLOUD_VARS = Object.freeze(['cloudLowPct', 'cloudMidPct', 'cloudHighPct']);
/** The variables a set of layers needs. */
export function needsOf(isOn, extra = []) {
    const s = new Set(extra);
    for (const [id, vars] of Object.entries(LAYER_VARS)) if (isOn(id)) for (const v of vars) s.add(v);
    return s;
}

const NEEDS_MS = 400, STEP_MS = 60_000, MIN_DRAW_MS = 30;

export class EarthGlobeFields {
    /**
     * base    the page's own { weather, cloud, wind } textures
     * bind    (textures) → every shader entry now reads these three
     * needs   () → Set of variables
     * refresh () → the page re-reads its frame for the current time (new numbers for its own code)
     */
    constructor({ THREE, renderer, base, bind, needs, refresh, onStatus = () => {}, small = false, enabled = true }) {
        Object.assign(this, { base, bind, needs, refresh, onStatus, enabled });
        this.fine = false; this._dirty = false; this._drawnAt = NaN; this._ms = 0; this._needsMs = -1e9; this._drawn = '';
        if (!enabled) return;
        this.feed = new GlobeFieldFeed({ res: small ? '0p50' : '0p25', onData: () => { this._dirty = true; } });
        this._gpu = () => (this.gpu ??= new GlobeFieldGPU({ THREE, renderer, base, width: small ? 720 : 1440 }));
    }
    /** Once a frame, before anything is drawn. */
    tick(simMs) {
        if (!this.enabled) return;
        const now = performance.now();
        if (now - this._needsMs > NEEDS_MS) { this._needsMs = now; const before = this.feed.needs; this.feed.setNeeds(this.needs()); if (before !== this.feed.needs) this._dirty = true; }
        this.feed.setTime(simMs);
        if (!this.feed.index && !this.fine) { if (this._dirty) { this._dirty = false; this.onStatus(this.feed.status()); } return; }
        if (!this._dirty && Math.abs(simMs - this._drawnAt) < STEP_MS || now - this._ms < MIN_DRAW_MS) return;
        this._ms = now; this._drawnAt = simMs; this._dirty = false;
        const on = [...this.feed.needs].filter((v) => this.feed.pair(v));
        if (on.length) {
            this._gpu().compose((v) => (this.feed.needs.has(v) ? this.feed.pair(v) : null));
            if (!this.fine) { this.fine = true; this.bind(this.gpu.out); }
        } else if (this.fine) { this.fine = false; this.bind(this.base); }
        const key = on.sort().join() + '|' + [...new Set(on.map((v) => this.feed.pair(v).res))];
        if (key !== this._drawn) { this._drawn = key; this.refresh(); }     // the page's own numbers follow the picture
        this.onStatus(this.feed.status());
    }
    /** The texture a wind level's trails move in: { tex, maxMs }, or null with nothing of ours on hand. */
    windTexture(level) {
        const p = this.gpu?.pass[level ? 'wind' + level : 'wind'];
        return p?.ready && (!level || this.has('u' + level)) ? { tex: p.rt.texture, maxMs: level ? ALOFT_MS : 60 } : null;
    }
    /** Is this variable drawn from the 0.25° run at the clock? */
    has(v) { return !!(this.enabled && this.feed.needs.has(v) && this.feed.pair(v)); }
    /** Its value at a point (stored unit), or null. */
    at(v, lat, lon) { return this.has(v) ? this.feed.sample(v, lat, lon) : null; }
    /** The page's three buffers with our run's numbers where it has them (js/globe-field.js refineBuffers). */
    refine(bufs, t) {
        if (!this.enabled || !this.feed.index || !bufs.weather || !bufs.wind || !bufs.cloud) return { ...bufs, replaced: [] };
        const need = this.feed.needs, memo = new Map();
        const lat = (v) => { if (!need.has(v)) return null; if (!memo.has(v)) memo.set(v, this.feed.lattice(v, t)); return memo.get(v); };
        if (![...need].some(lat)) return { ...bufs, replaced: [] };
        return refineBuffers(bufs, lat);
    }
}
