/**
 * earth-fine-inset.js — the 30 m imagery window (EARTHVIEW_TERRAIN_ZOOM_PLAN.md Phase 2).
 *
 * A third subscriber to 'focus-footprint-change' (after the VIIRS window and
 * the weather patch). Once the footprint is small enough that HLS's 31.25 m
 * tiles out-resolve VIIRS's 250 m (ACTIVATE_SPAN_DEG), it
 *   1. probes the tile under the footprint's centre for each recent day and
 *      sensor, NEWEST FIRST, until it has HLS_MAX_LOOKS looks that imaged at
 *      least HLS_MIN_LOOK_COVER of the tile (an empty day is a ~1 KB PNG, so
 *      the probe is cheap where nothing passed);
 *   2. fetches the rest of the window's tiles for those looks only;
 *   3. composites each tile with js/hls-composite.js medianComposite (the
 *      PURE rule: lower median by luminance, ≥ HLS_MIN_LOOKS per pixel, else
 *      transparent so the VIIRS window shows), yielding between tiles;
 *   4. dispatches 'earth-fine-inset' { canvas, bounds, level, key, looks,
 *      coverage, meanLooks } — or 'earth-fine-clear'.
 *
 * Closer still (S2_ACTIVATE_SPAN_DEG, GIBS levels 12–13 = 15 / 7.6 m a pixel)
 * it switches to OUR OWN 10 m Sentinel-2 mosaic (/api/imagery/s2, built by
 * js/s2-mosaic.js from each scene's own cloud mask): the 30 m composite of
 * the same ground is drawn first and dispatched at once, then each 10 m tile
 * is drawn OVER it as it arrives (its transparent pixels — too few clear looks
 * — keep showing the 30 m one) and the window is dispatched again. A tile the
 * route answers 404 (nothing clear) or fails on keeps the 30 m picture.
 * `s2: false` (EarthView's `?s2=0`) is the A/B.
 *
 * Nothing is invented: a pixel no satellite saw clearly enough is transparent.
 * The page never throws because of this module; a failed run leaves the
 * previous window (or none).
 */
import { planInset } from './earth-detail-inset.js';
import { periodFor, S2_ZOOMS } from './s2-mosaic.js';
import {
    HLS_MAX_LEVEL, HLS_TILE_PX, HLS_MAX_LOOKS, HLS_MIN_LOOKS, HLS_MIN_LOOK_COVER,
    candidateLooks, hlsTileUrl, validFraction, medianComposite, tileAt,
} from './hls-composite.js';

/** The footprint at which the window switches on: two level-10 tiles (61 m/px). */
export const ACTIVATE_SPAN_DEG = 0.3;
export const MAX_TILES_ACROSS  = 2;
/** The footprint at which the 10 m tier takes over: three level-12 tiles (15 m/px). */
export const S2_ACTIVATE_SPAN_DEG = 0.14;
export const S2_MAX_TILES_ACROSS  = 3;
export const S2_ROUTE = '/api/imagery/s2';
const S2_CONCURRENCY = 3;
const PROBE_CONCURRENCY = 4;
const FETCH_CONCURRENCY = 6;

// Decoded RGBA by URL. A 512² tile is 1 MB decoded; 48 entries ≈ 48 MB worst.
class RgbaLRU {
    constructor(cap = 48) { this._cap = cap; this._m = new Map(); }
    get(k) { if (!this._m.has(k)) return undefined; const v = this._m.get(k); this._m.delete(k); this._m.set(k, v); return v; }
    set(k, v) {
        if (this._m.has(k)) this._m.delete(k);
        if (this._m.size >= this._cap) this._m.delete(this._m.keys().next().value);
        this._m.set(k, v);
    }
    clear() { this._m.clear(); }
}

let _scratch = null;
function scratchCtx() {
    if (!_scratch) {
        const c = document.createElement('canvas');
        c.width = c.height = HLS_TILE_PX;
        _scratch = c.getContext('2d', { willReadFrequently: true });
    }
    return _scratch;
}

/** Fetch + decode one tile to straight-alpha RGBA. 404 ⇒ an empty tile (null). */
async function fetchRgba(url, signal) {
    const res = await fetch(url, { signal, mode: 'cors' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const ctx = scratchCtx();
    ctx.clearRect(0, 0, HLS_TILE_PX, HLS_TILE_PX);
    ctx.drawImage(bmp, 0, 0, HLS_TILE_PX, HLS_TILE_PX);
    bmp.close?.();
    return ctx.getImageData(0, 0, HLS_TILE_PX, HLS_TILE_PX).data.slice();
}

async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (i < items.length) { const k = i++; await fn(items[k], k); }
    }));
}

const yieldFrame = () => new Promise(r => setTimeout(r, 0));

/** The tiles of GIBS level `z` that cover geographic bounds (columns unwrapped). */
export function coverPlan(b, z) {
    const span = 288 / 2 ** z, eps = 1e-9;
    const latMax = b.latMin + b.latSpan;
    const rowMin = Math.floor((90 - latMax) / span + eps);
    const rowMax = Math.floor((90 - b.latMin) / span - eps);
    const colStart = Math.floor((b.lonMin + 180) / span + eps);
    const colEnd = Math.floor((b.lonMin + b.lonSpan + 180) / span - eps);
    const nRows = rowMax - rowMin + 1, nCols = colEnd - colStart + 1;
    return {
        z, rowMin, nRows, colStart, nCols, canvasW: nCols * HLS_TILE_PX, canvasH: nRows * HLS_TILE_PX,
        bounds: { latMin: 90 - (rowMax + 1) * span, latSpan: nRows * span, lonMin: colStart * span - 180, lonSpan: nCols * span },
        key: `${z}/${rowMin}+${nRows}/${colStart}+${nCols}`,
    };
}

/** Where plan `a`'s canvas lands on plan `b`'s (pixels of b): both on the same 4326 grid family. */
export function placeOn(a, b) {
    const sa = 288 / 2 ** a.z, sb = 288 / 2 ** b.z, ppd = HLS_TILE_PX / sb;
    return {
        x: (a.colStart * sa - b.colStart * sb) * ppd,
        y: (a.rowMin * sa - b.rowMin * sb) * ppd,
        w: a.nCols * sa * ppd, h: a.nRows * sa * ppd,
    };
}

export class EarthFineInset {
    constructor({ activateSpanDeg = ACTIVATE_SPAN_DEG, maxTilesAcross = MAX_TILES_ACROSS, now = () => Date.now(),
        s2 = true, s2Route = S2_ROUTE } = {}) {
        this._opts = { activateSpanDeg, maxTilesAcross, maxLevel: HLS_MAX_LEVEL };
        this._s2Opts = s2 ? { activateSpanDeg: S2_ACTIVATE_SPAN_DEG, maxTilesAcross: S2_MAX_TILES_ACROSS, maxLevel: Math.max(...S2_ZOOMS) } : null;
        this._s2Route = s2Route;
        this._now = now;
        this._cache = new RgbaLRU();
        this._abort = null;
        this._liveKey = null;
        this._wantKey = null;
        this._stopped = false;
        this.state = 'off';        // off | probing | compositing | s2 | live | none | error
        this.s2 = null;            // the last 10 m run: { tiles, served, failed, dates, coverage }
        this._onFootprint = this._onFootprint.bind(this);
        document.addEventListener('focus-footprint-change', this._onFootprint);
    }

    stop() {
        this._stopped = true;
        document.removeEventListener('focus-footprint-change', this._onFootprint);
        this._abort?.abort();
        this._cache.clear();
        this._clear();
    }

    async _get(url, signal) {
        const hit = this._cache.get(url);
        if (hit !== undefined) return hit;
        const v = await fetchRgba(url, signal);
        this._cache.set(url, v);
        return v;
    }

    async _onFootprint(ev) {
        if (this._stopped) return;
        const fp = ev.detail;
        const s2plan = this._s2Opts ? planInset(fp, this._s2Opts) : null;
        if (s2plan && s2plan.z >= Math.min(...S2_ZOOMS)) return this._runS2(s2plan, fp);
        const plan = planInset(fp, this._opts);
        if (!plan || plan.z < 9) {                // coarser than 122 m/px: VIIRS does as well
            this._abort?.abort();
            this._wantKey = null;
            this.state = 'off';
            this._clear();
            return;
        }
        const looksAll = candidateLooks(this._now());
        plan.key += `@${looksAll[0].date}`;
        if (plan.key === this._liveKey || plan.key === this._wantKey) return;

        this._abort?.abort();
        const ac = new AbortController();
        this._abort = ac;
        this._wantKey = plan.key;
        try {
            const res = await this._build(plan, fp, looksAll, ac.signal);
            if (ac.signal.aborted || this._stopped) return;
            this._wantKey = null;
            if (!res) { this.state = 'none'; this._clear(); return; }
            this._liveKey = plan.key;
            this.state = 'live';
            document.dispatchEvent(new CustomEvent('earth-fine-inset', {
                detail: { ...res, bounds: plan.bounds, level: plan.z, key: plan.key },
            }));
        } catch (err) {
            if (err?.name === 'AbortError' || ac.signal.aborted) return;
            this._wantKey = null;
            this.state = 'error';
            console.info('[FineInset] failed:', err?.message);
        }
    }

    async _build(plan, fp, looksAll, signal) {
        // 1. probe the centre tile, newest first, until enough looks.
        this.state = 'probing';
        const c = tileAt(plan, fp.centerLat, fp.centerLon);
        const looks = [];
        for (let i = 0; i < looksAll.length && looks.length < HLS_MAX_LOOKS; i += PROBE_CONCURRENCY) {
            const batch = looksAll.slice(i, i + PROBE_CONCURRENCY);
            const got = await Promise.all(batch.map(async (L) => {
                try {
                    const rgba = await this._get(hlsTileUrl(L.layerId, L.date, plan.z, c.row, c.col), signal);
                    return rgba && validFraction(rgba) >= HLS_MIN_LOOK_COVER ? L : null;
                } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
            }));
            for (const L of got) if (L && looks.length < HLS_MAX_LOOKS) looks.push(L);
        }
        if (looks.length < HLS_MIN_LOOKS) return null;

        // 2+3. every tile of the window, stacked over the chosen looks.
        this.state = 'compositing';
        const canvas = document.createElement('canvas');
        canvas.width = plan.canvasW; canvas.height = plan.canvasH;
        const ctx = canvas.getContext('2d');
        const across = Math.round(360 / (288 / 2 ** plan.z));
        let covSum = 0, looksSum = 0, nTiles = 0;
        for (let r = 0; r < plan.nRows; r++) {
            for (let cc = 0; cc < plan.nCols; cc++) {
                const row = plan.rowMin + r, col = (plan.colStart + cc) % across;
                const stack = [];
                await pool(looks, FETCH_CONCURRENCY, async (L, k) => {
                    try { stack[k] = await this._get(hlsTileUrl(L.layerId, L.date, plan.z, row, col), signal); }
                    catch (e) { if (e?.name === 'AbortError') throw e; stack[k] = null; }
                });
                if (signal.aborted) return null;
                const present = stack.filter(Boolean);
                const comp = medianComposite(present.length ? present : [new Uint8ClampedArray(HLS_TILE_PX * HLS_TILE_PX * 4)]);
                ctx.putImageData(new ImageData(comp.data, HLS_TILE_PX, HLS_TILE_PX), cc * HLS_TILE_PX, r * HLS_TILE_PX);
                covSum += comp.coverage; looksSum += comp.meanLooks * comp.coverage; nTiles++;
                await yieldFrame();
                if (signal.aborted) return null;
            }
        }
        const coverage = nTiles ? covSum / nTiles : 0;
        if (coverage <= 0) return null;
        return { canvas, looks, coverage, meanLooks: covSum ? looksSum / covSum : 0 };
    }

    /** The 10 m window: the 30 m composite of the same ground first, then our mosaic over it. */
    async _runS2(plan, fp) {
        const looksAll = candidateLooks(this._now());
        const period = periodFor(this._now());
        plan.key += `@s2:${period}`;
        if (plan.key === this._liveKey || plan.key === this._wantKey) return;
        this._abort?.abort();
        const ac = new AbortController(), signal = ac.signal;
        this._abort = ac;
        this._wantKey = plan.key;
        const canvas = document.createElement('canvas');
        canvas.width = plan.canvasW; canvas.height = plan.canvasH;
        const ctx = canvas.getContext('2d');
        let hls = null;
        const dispatch = (s2) => {
            this._liveKey = plan.key;
            document.dispatchEvent(new CustomEvent('earth-fine-inset', {
                detail: {
                    canvas, bounds: plan.bounds, level: plan.z, key: plan.key,
                    looks: hls?.looks || [], coverage: hls?.coverage || 0, meanLooks: hls?.meanLooks || 0, s2,
                },
            }));
        };
        try {
            // 1. the 30 m picture of the same ground, scaled under the 10 m tiles
            const hp = coverPlan(plan.bounds, HLS_MAX_LEVEL);
            try { hls = await this._build(hp, fp, looksAll, signal); }
            catch (e) { if (e?.name === 'AbortError' || signal.aborted) return; hls = null; }
            if (signal.aborted || this._stopped) return;
            if (hls) {
                const at = placeOn(hp, plan);
                ctx.imageSmoothingEnabled = true;
                ctx.drawImage(hls.canvas, at.x, at.y, at.w, at.h);
            }
            this.state = 's2';
            const run = { period, tiles: plan.nRows * plan.nCols, served: 0, empty: 0, failed: 0, dates: [], coverage: 0, pending: true };
            this.s2 = run;
            if (hls) dispatch({ ...run });
            // 2. our mosaic, tile by tile, newest picture after each
            const across = Math.round(360 / (288 / 2 ** plan.z));
            const jobs = [];
            for (let r = 0; r < plan.nRows; r++) for (let c = 0; c < plan.nCols; c++) jobs.push({ r, c });
            let covSum = 0;
            const dates = new Set();
            await pool(jobs, S2_CONCURRENCY, async ({ r, c }) => {
                const row = plan.rowMin + r, col = (((plan.colStart + c) % across) + across) % across;
                const url = `${this._s2Route}?z=${plan.z}&row=${row}&col=${col}&period=${period}`;
                try {
                    const res = await fetch(url, { signal });
                    if (res.status === 404) { run.empty++; return; }
                    if (!res.ok) { run.failed++; return; }
                    const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
                    if (signal.aborted) { bmp.close?.(); return; }
                    ctx.drawImage(bmp, c * HLS_TILE_PX, r * HLS_TILE_PX, HLS_TILE_PX, HLS_TILE_PX);
                    bmp.close?.();
                    for (const d of (res.headers.get('X-S2-Looks') || '').split(',')) if (d) dates.add(d);
                    covSum += Number(res.headers.get('X-S2-Coverage')) || 0;
                    run.served++;
                    run.dates = [...dates].sort();
                    run.coverage = covSum / run.tiles;
                    dispatch({ ...run });
                } catch (e) {
                    if (e?.name === 'AbortError' || signal.aborted) throw e;
                    run.failed++;
                }
            });
            if (signal.aborted || this._stopped) return;
            run.pending = false;
            this._wantKey = null;
            if (!run.served && !hls) { this.state = 'none'; this._clear(); return; }
            this.state = 'live';
            dispatch({ ...run });
        } catch (err) {
            if (err?.name === 'AbortError' || signal.aborted) return;
            this._wantKey = null;
            this.state = 'error';
            console.info('[FineInset] 10 m run failed:', err?.message);
        }
    }

    _clear() {
        if (this._liveKey === null) return;
        this._liveKey = null;
        document.dispatchEvent(new CustomEvent('earth-fine-clear', {}));
    }
}
