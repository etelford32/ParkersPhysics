/**
 * earth-detail-inset.js — GIBS WMTS imagery detail inset
 *
 * Phase 2 of the zoom-LOD plan: a detail INSET, not a tiling rewrite. The
 * whole Earth render stack (weather overlay, cloud shell, night lights,
 * terminator) lives on one sphere with one fragment shader sampling vUv,
 * so instead of rebuilding it around Cesium-style patch meshes we add a
 * second sampler: when the camera zooms past a threshold, this module
 * fetches NASA GIBS WMTS tiles covering the visible ground footprint
 * (js/focus-footprint.js — the same primitive that drives the high-res
 * weather patch), stitches them into one canvas, and hands the canvas to
 * earth.html, which uploads it as u_detail + u_detail_bounds. The shader
 * blends the inset over the global day texture with a soft edge falloff
 * (DETAIL_GLSL in js/earth-skin.js).
 *
 * GIBS WMTS geometry (EPSG:4326 / geographic, REST access)
 * ─────────────────────────────────────────────────────────
 *   https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/
 *       {Layer}/default/{Time}/{TileMatrixSet}/{z}/{row}/{col}.{ext}
 *
 *   - 512×512 px tiles. TileMatrix z has 2·2^z columns × 2^z rows, so a
 *     tile spans 180/2^z degrees on both axes. Row 0 starts at 90°N,
 *     col 0 at 180°W.
 *   - TileMatrixSet names give the nominal source resolution: "250m"
 *     tops out at level 8 (≈0.7°/tile ≈ 153 m/px at the equator),
 *     "500m" at level 7, etc.
 *   - {Time} accepts the literal string "default" → the layer's default
 *     (= most recent complete) day. Static layers (Blue Marble) use the
 *     same segment.
 *   - GIBS serves Access-Control-Allow-Origin: * — browser-direct is the
 *     supported access pattern (it's what Worldview itself does).
 *
 * Events (document):
 *   'earth-detail-inset'  { canvas, bounds, level, key, layerId }
 *   'earth-detail-clear'  {}
 *
 * The module never throws into the page: a failed tile run simply leaves
 * the previous inset (or the global texture) showing.
 */

import { CLEAR, periodStarts, clearest } from './clear-ground.js';

const GIBS_BASE  = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const TILE_PX    = 512;

export const GIBS_LAYERS = Object.freeze({
    // Daily true-colour imagery, ~250 m source resolution, from VIIRS on NOAA-20.
    // It was Suomi-NPP's VIIRS until 2026-12-20, when GIBS's own capabilities
    // showed that layer ENDING on 2026-11-02 (and that day's tile over Oklahoma
    // was 100 % black): its 'default' had drawn black ground ever since. NOAA-20
    // and NOAA-21 both carried complete tiles for the previous day (measured
    // 2026-12-20, 0 % black over Oklahoma) — NOAA-20 for its longer record.
    imagery: Object.freeze({
        id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor',
        matrixSet: '250m', maxLevel: 8, ext: 'jpg', time: 'default',
        // A daily SWATH layer: GIBS's 'default' time is its newest day, which is
        // often TODAY and only partly imaged — unacquired ground is pure black JPEG.
        // So it is asked for the last COMPLETE UTC day (`daily`, see layerTime) and
        // its no-data pixels are masked out of the stitch (`noDataMask`, see
        // maskNoData) so the base map shows through. Measured on production
        // 2026-12-20 20:38 UTC: sunlit Oklahoma drew black (EARTHVIEW_TERRAIN_ZOOM_PLAN.md B1).
        daily: true, noDataMask: true,
    }),
    // The ground without clouds: the clearest look of the last few 8-day composites
    // (js/clear-ground.js). `time` is chosen per window from the periods published.
    clearGround: Object.freeze({
        id: 'VIIRS_NOAA20_L3_SurfaceReflectance_BandsM5-M4-M3_8Day',
        matrixSet: '500m', maxLevel: 7, ext: 'jpg', periods: true,
    }),
    // Static Blue Marble Next Generation — used by stitchGlobalBase() to
    // upgrade the 4K CDN base texture to an 8K composite.
    blueMarble: Object.freeze({
        id: 'BlueMarble_NextGeneration',
        matrixSet: '500m', maxLevel: 7, ext: 'jpg', time: 'default',
    }),
    // Static greyscale shaded relief (ASTER GDEM, 83°N–83°S coverage —
    // polar tiles 404, which the all-or-nothing stitch turns into "no
    // inset" rather than a corrupt one). Feeds the surface shader's bump
    // pass at close range; it's a relief RENDERING rather than raw
    // elevation, but its gradients track ridges and valleys closely
    // enough to drive a convincing normal perturbation.
    topology: Object.freeze({
        id: 'ASTER_GDEM_Greyscale_Shaded_Relief',
        matrixSet: '31.25m', maxLevel: 9, ext: 'jpg', time: 'default',
    }),
});

// ── Pure tile math (exported for tests) ────────────────────────────────────
//
// CRITICAL — GIBS EPSG:4326 tile grids are NOT the power-of-two pyramid
// (2·2^z × 2^z at 180/2^z °/tile) that "web-mercator intuition" suggests.
// Per WMTSCapabilities.xml (verified 2026-07-15), every GIBS 4326 matrix
// set uses 512-px tiles spanning 288/2^z degrees, with matrix dims
// ceil(360/span) × ceil(180/span) and PADDED bottom/right edge tiles:
//   z0: 2×1 (288°)   z1: 3×2 (144°)   z2: 5×3 (72°)   z3: 10×5 (36°)
//   z4: 20×10 (18°)  …  z8: 320×160 (1.125°)
// The old 180/2^z math requested tiles past the real matrix edge (e.g.
// col 10–15 of the 10-wide level 3), which GIBS answers with HTTP 400 —
// and the all-or-nothing stitcher then dropped the whole run, so the 8K
// base upgrade NEVER landed and edge-adjacent insets silently vanished.
// Rows/cols that do exist were also mislabeled in degrees, warping any
// inset that did render. Do not "simplify" these back to powers of two.

export function tileSpanDeg(z)  { return 288 / 2 ** z; }
export function tilesAcross(z)  { return Math.ceil(360 / tileSpanDeg(z)); }
export function tilesDown(z)    { return Math.ceil(180 / tileSpanDeg(z)); }

/**
 * The {Time} segment a layer is asked for. A `daily` swath layer gets the
 * previous UTC day (YYYY-MM-DD) — the newest day that is fully imaged — never
 * 'default', which GIBS resolves to a day still being filled in. Static layers
 * keep their own `time` ('default').
 */
export function layerTime(layer, nowMs = Date.now(), daysBack = 1) {
    if (!layer?.daily) return layer?.time ?? 'default';
    const d = new Date(Math.floor(nowMs / 86_400_000) * 86_400_000 - daysBack * 86_400_000);
    return d.toISOString().slice(0, 10);
}

/**
 * How many days back a daily layer may reach when the newer day is not
 * published yet (GIBS answers 404 for a day it does not have): yesterday, then
 * the day before. An older day is a different picture and is not substituted.
 */
export const DAILY_FALLBACK_DAYS = 2;
/** A day whose window is less imaged than this counts as a miss and the older
 *  day is tried (the better-covered of the two is drawn). */
export const MIN_DAY_COVERAGE = 0.05;

/**
 * Pure-black pixels are GIBS's NO DATA (unimaged swath gaps, tiles past the
 * acquired area): make them transparent so the shader shows the base map there
 * instead of black ground. Mutates an RGBA buffer in place; returns the share of
 * pixels that carry data. Real imagery never reads this dark — a night or open
 * ocean pixel in corrected reflectance is ≥ ~10 counts in some channel — and the
 * ceiling allows a few JPEG-noise levels around the hard edge of a gap.
 */
export const NO_DATA_MAX = 6;
export function maskNoData(data) {
    let covered = 0;
    const n = data.length >> 2;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i] <= NO_DATA_MAX && data[i + 1] <= NO_DATA_MAX && data[i + 2] <= NO_DATA_MAX) {
            data[i] = data[i + 1] = data[i + 2] = 0;
            data[i + 3] = 0;
        } else {
            covered++;
        }
    }
    return n ? covered / n : 0;
}

export function buildTileUrl(layer, z, row, col, nowMs = Date.now(), daysBack = 1) {
    return `${GIBS_BASE}/${layer.id}/default/${layerTime(layer, nowMs, daysBack)}`
        + `/${layer.matrixSet}/${z}/${row}/${col}.${layer.ext ?? 'jpg'}`;
}

/**
 * Deepest zoom whose tile span keeps the footprint within maxTilesAcross
 * columns (the +1 slack absorbs the snap to tile edges).
 */
export function zoomForSpan(spanDeg, { maxTilesAcross = 5, maxLevel = 8 } = {}) {
    // 288 = tileSpanDeg(0); see the grid-geometry note above.
    const z = Math.floor(Math.log2(288 * (maxTilesAcross - 1) / Math.max(1e-6, spanDeg)));
    return Math.max(0, Math.min(maxLevel, z));
}

/**
 * Footprint → fetch plan: zoom level, tile rows/cols, canvas dims, and the
 * tile-snapped bounds the shader needs. Columns are stored UNwrapped
 * (colStart..colStart+nCols-1 may exceed the matrix width); fetchers wrap
 * with mod(tilesAcross) so an inset straddling the antimeridian stays one
 * contiguous canvas. Returns null when the footprint is too wide.
 *
 * @param {object} fp  focus-footprint detail
 * @param {object} [opts]
 * @param {number} [opts.activateSpanDeg=45]
 * @param {number} [opts.maxTilesAcross=5]
 * @param {number} [opts.maxLevel=8]
 */
export function planInset(fp, {
    activateSpanDeg = 45, maxTilesAcross = 5, maxLevel = 8,
} = {}) {
    if (!fp || fp.spanLatDeg > activateSpanDeg) return null;

    const z    = zoomForSpan(Math.max(fp.spanLonDeg, fp.spanLatDeg), { maxTilesAcross, maxLevel });
    const span = tileSpanDeg(z);
    const down = tilesDown(z);

    const latMax = Math.min(90, fp.latMax);
    const latMin = Math.max(-90, fp.latMin);
    const rowMin = Math.max(0, Math.min(down - 1, Math.floor((90 - latMax) / span)));
    const rowMax = Math.max(0, Math.min(down - 1, Math.floor((90 - latMin) / span)));

    const colStart = Math.floor((fp.lonMin + 180) / span);
    const nCols    = Math.min(maxTilesAcross,
        Math.max(1, Math.ceil((fp.lonMin + 180 + fp.spanLonDeg) / span) - colStart));
    const nRows    = rowMax - rowMin + 1;

    // Tile-snapped bounds for u_detail_bounds. lonMin normalised back to
    // [-180, 180); the shader's mod() handles the antimeridian.
    const bounds = {
        latMin:  90 - (rowMax + 1) * span,
        latSpan: nRows * span,
        lonMin:  ((colStart * span - 180 + 540) % 360) - 180,
        lonSpan: nCols * span,
    };

    return {
        z, rowMin, nRows, colStart, nCols,
        canvasW: nCols * TILE_PX,
        canvasH: nRows * TILE_PX,
        bounds,
        key: `${z}/${rowMin}+${nRows}/${colStart}+${nCols}`,
    };
}

// ── Tile fetching ───────────────────────────────────────────────────────────

/**
 * Fetch one tile as an ImageBitmap. Throws on any failure; callers decide
 * whether a run is all-or-nothing.
 */
async function fetchTileBitmap(url, signal) {
    const res = await fetch(url, { signal, mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    return createImageBitmap(blob);
}

/**
 * Fetch a rectangular tile block (wrapping columns) and draw it onto a
 * canvas. All-or-nothing: any failed tile aborts the whole stitch — a
 * half-painted inset over real imagery reads as data corruption, while
 * "no inset" is just the global texture.
 *
 * @returns {HTMLCanvasElement|null}
 */
export async function stitchTiles({
    layer, z, rowMin, nRows, colStart, nCols,
    signal = undefined, concurrency = 8, tileCache = null, daysBack = 1,
}) {
    const canvas = document.createElement('canvas');
    canvas.width  = nCols * TILE_PX;
    canvas.height = nRows * TILE_PX;
    const ctx = canvas.getContext('2d');

    const across = tilesAcross(z);
    const jobs = [];
    for (let r = 0; r < nRows; r++) {
        for (let c = 0; c < nCols; c++) {
            jobs.push({ r, c, row: rowMin + r, col: (colStart + c) % across });
        }
    }

    let cursor = 0;
    let failed = null;
    async function worker() {
        while (failed === null) {
            const idx = cursor++;
            if (idx >= jobs.length) return;
            const { r, c, row, col } = jobs[idx];
            const url = buildTileUrl(layer, z, row, col, Date.now(), daysBack);
            try {
                let bmp = tileCache?.get(url) ?? null;
                if (!bmp) {
                    bmp = await fetchTileBitmap(url, signal);
                    tileCache?.set(url, bmp);
                }
                ctx.drawImage(bmp, c * TILE_PX, r * TILE_PX);
            } catch (err) {
                failed = err;
                return;
            }
        }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (failed) {
        if (failed.name !== 'AbortError') {
            console.info('[DetailInset] tile stitch failed:', failed.message);
        }
        return null;
    }
    // No-data pixels become transparent (alpha = coverage). The canvas stores
    // premultiplied colour, so they upload as (0,0,0,0) and the shader blends
    // the texture PREMULTIPLIED (DETAIL_GLSL) — bilinear filtering across a gap
    // edge then fades to the base map instead of through black.
    canvas.coverage = 1;
    if (layer.noDataMask && typeof ctx.getImageData === 'function') {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        canvas.coverage = maskNoData(img.data);
        if (canvas.coverage < 1) ctx.putImageData(img, 0, 0);
    }
    return canvas;
}

// Insertion-order LRU for decoded tiles. ImageBitmaps are GPU-decodable
// and ~0.5 MB each at 512²; 160 entries ≈ 80 MB worst-case, but typical
// jpeg-decoded bitmaps are far smaller and panning reuse is what makes
// the inset feel instant.
class TileLRU {
    constructor(cap = 160) { this._cap = cap; this._m = new Map(); }
    get(k) {
        if (!this._m.has(k)) return null;
        const v = this._m.get(k);
        this._m.delete(k); this._m.set(k, v);
        return v;
    }
    set(k, v) {
        if (this._m.has(k)) this._m.delete(k);
        if (this._m.size >= this._cap) {
            const oldest = this._m.keys().next().value;
            this._m.get(oldest)?.close?.();
            this._m.delete(oldest);
        }
        this._m.set(k, v);
    }
    clear() {
        for (const bmp of this._m.values()) bmp?.close?.();
        this._m.clear();
    }
}

// ── EarthDetailInset ────────────────────────────────────────────────────────

export class EarthDetailInset {
    /**
     * @param {object} [opts]
     * @param {object} [opts.layer=GIBS_LAYERS.imagery]
     * @param {number} [opts.activateSpanDeg=45]  footprint span at which the
     *   inset starts paying for itself (an 8K base is ~0.044°/px; a level-4
     *   inset at 45° span is already 2× sharper, growing to ~150 m/px).
     * @param {number} [opts.maxTilesAcross=5]    ≤5×5 tiles ≈ ≤0.9 MB/refresh
     * @param {string} [opts.eventPrefix='earth-detail']  dispatches
     *   `${prefix}-inset` / `${prefix}-clear`, so multiple instances (the
     *   imagery window, the topology window) can coexist with one listener
     *   each instead of payload routing.
     */
    constructor({
        layer = GIBS_LAYERS.imagery,
        activateSpanDeg = 45,
        maxTilesAcross = 5,
        eventPrefix = 'earth-detail',
        wanted = null,
    } = {}) {
        this._wanted   = wanted;      // (footprint) => false: this window is not worth fetching now
        this._layer    = layer;
        this._events   = { update: `${eventPrefix}-inset`, clear: `${eventPrefix}-clear` };
        this._opts     = { activateSpanDeg, maxTilesAcross, maxLevel: layer.maxLevel };
        this._cache    = new TileLRU();
        this._abort    = null;
        this._liveKey  = null;    // key of the inset currently on screen
        this._wantKey  = null;    // key of the in-flight fetch
        this._stopped  = false;
        this._periods  = null;    // { asked, starts }: the 8-day periods NASA has published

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

    async _onFootprint(ev) {
        if (this._stopped) return;
        const plan = this._wanted && !this._wanted(ev.detail) ? null : planInset(ev.detail, this._opts);
        if (!plan) {
            this._abort?.abort();
            this._wantKey = null;
            this._clear();
            return;
        }
        plan.key += `@${layerTime(this._layer)}`;   // a new day is a new inset
        if (plan.key === this._liveKey || plan.key === this._wantKey) return;

        this._abort?.abort();
        const ac = new AbortController();
        this._abort   = ac;
        this._wantKey = plan.key;

        // A daily layer whose newest day is not published yet (a 404) falls back
        // one day at a time, up to DAILY_FALLBACK_DAYS; the readout prints the day drawn.
        // A day whose tiles exist but are (almost) all unimaged is a miss too:
        // measured 2026-12-21, the Front Range tile of 2026-12-20 was 0 % imaged while
        // 12-19 was whole — keep stepping back, and keep the best-covered day found.
        if (this._layer.periods) return this._clearGround(plan, ac);
        let canvas = null, daysBack = 1, best = null, bestDays = 1;
        const lastDay = this._layer.daily ? DAILY_FALLBACK_DAYS : 1;
        for (let d = 1; d <= lastDay; d++) {
            const c = await stitchTiles({
                layer: this._layer, ...plan,
                signal: ac.signal, tileCache: this._cache, daysBack: d,
            });
            if (ac.signal.aborted || this._stopped) return;
            if (c && (!best || (c.coverage ?? 1) > (best.coverage ?? 1))) { best = c; bestDays = d; }
            if (c && !(this._layer.noDataMask && (c.coverage ?? 1) < MIN_DAY_COVERAGE)) break;
        }
        canvas = best; daysBack = bestDays;
        if (!canvas || ac.signal.aborted || this._stopped) return;

        this._liveKey = plan.key;
        this._wantKey = null;
        document.dispatchEvent(new CustomEvent(this._events.update, {
            detail: {
                canvas,
                bounds:  plan.bounds,
                level:   plan.z,
                key:     plan.key,
                layerId: this._layer.id,
                date:     layerTime(this._layer, Date.now(), daysBack),
                coverage: canvas.coverage ?? 1,
            },
        }));
    }

    /** The published periods, newest first: found once with one tile, asked again after six hours. */
    async _publishedPeriods(plan, signal) {
        const now = Date.now();
        if (this._periods && now - this._periods.asked < 6 * 3_600_000) return this._periods.starts;
        const col = (((plan.colStart + (plan.nCols >> 1)) % tilesAcross(plan.z)) + tilesAcross(plan.z)) % tilesAcross(plan.z);
        const there = await Promise.all(periodStarts(now).map(async (time) => {
            try { (await this._tile({ ...this._layer, time }, plan.z, plan.rowMin + (plan.nRows >> 1), col, signal)).close?.(); return time; }
            catch (e) { if (e?.name === 'AbortError') throw e; return null; }
        }));
        const starts = there.filter(Boolean).slice(0, CLEAR.looks);
        if (starts.length) this._periods = { asked: now, starts };
        return starts;
    }

    _tile(layer, z, row, col, signal) { return fetchTileBitmap(buildTileUrl(layer, z, row, col), signal); }

    /** Clearest-look window, a tile at a time so the page keeps moving. A finished tile is kept for the next pan. */
    async _clearGround(plan, ac) {
        const done = () => ac.signal.aborted || this._stopped;
        try {
            const starts = await this._publishedPeriods(plan, ac.signal);
            if (done() || !starts.length) return;
            const canvas = document.createElement('canvas');
            canvas.width = plan.canvasW; canvas.height = plan.canvasH;
            const ctx = canvas.getContext('2d');
            const across = tilesAcross(plan.z), jobs = [];
            for (let r = 0; r < plan.nRows; r++) for (let c = 0; c < plan.nCols; c++) jobs.push({ r, c, row: plan.rowMin + r, col: (((plan.colStart + c) % across) + across) % across });
            const scratch = document.createElement('canvas');
            scratch.width = scratch.height = TILE_PX;
            const sctx = scratch.getContext('2d', { willReadFrequently: true });
            this._made ??= new TileLRU(60);
            let covered = 0, next = 0, failed = 0;
            const work = async () => {
                while (next < jobs.length && !done()) {
                    const { r, c, row, col } = jobs[next++], key = `${plan.z}/${row}/${col}@${starts[0]}`;
                    let made = this._made.get(key);
                    if (!made) {
                        const looks = (await Promise.all(starts.map((time) => this._tile({ ...this._layer, time }, plan.z, row, col, ac.signal)
                            .catch((e) => { if (e?.name === 'AbortError') throw e; return null; })))).filter(Boolean);
                        if (done()) return;
                        if (!looks.length) { failed++; continue; }
                        const px = looks.map((b) => { sctx.drawImage(b, 0, 0); b.close?.(); return sctx.getImageData(0, 0, TILE_PX, TILE_PX).data; });
                        const { data, coverage } = clearest(px);
                        made = { data: new ImageData(data, TILE_PX, TILE_PX), coverage };
                        this._made.set(key, made);
                        await new Promise((res) => setTimeout(res, 0));
                    }
                    ctx.putImageData(made.data, c * TILE_PX, r * TILE_PX);
                    covered += made.coverage;
                }
            };
            await Promise.all([work(), work(), work()]);
            if (done() || failed === jobs.length) return;
            this._liveKey = plan.key;
            this._wantKey = null;
            document.dispatchEvent(new CustomEvent(this._events.update, { detail: {
                canvas, bounds: plan.bounds, level: plan.z, key: plan.key, layerId: this._layer.id,
                periods: starts, coverage: covered / jobs.length,
            } }));
        } catch (e) {
            if (e?.name !== 'AbortError') console.info('[DetailInset] clear ground failed:', e?.message);
        } finally {
            if (this._wantKey === plan.key) this._wantKey = null;      // nothing drawn: a later move may ask again
        }
    }

    _clear() {
        if (this._liveKey === null) return;
        this._liveKey = null;
        document.dispatchEvent(new CustomEvent(this._events.clear, {}));
    }
}

// ── Global base-texture upgrade ─────────────────────────────────────────────

/**
 * Stitch a full-globe Blue Marble at the requested level for swapping over
 * the 4K CDN day texture. With the real GIBS grid geometry:
 *   level 3 → 10×5 tiles  = 5120×2560  (~50 jpegs, "5K")
 *   level 4 → 20×10 tiles = 10240×5120 (~200 jpegs, "10K")
 * Intended to run once on idle after first paint; GIBS edge-caches
 * aggressively so repeat visits are fast.
 *
 * Resolves to the canvas, or null on any failure (caller keeps the CDN
 * texture — strictly no-worse behaviour).
 */
export async function stitchGlobalBase({
    layer = GIBS_LAYERS.blueMarble,
    level = 3,
    concurrency = 8,
    signal = undefined,
} = {}) {
    return stitchTiles({
        layer, z: level,
        rowMin: 0, nRows: tilesDown(level),
        colStart: 0, nCols: tilesAcross(level),
        signal, concurrency,
        tileCache: null,    // one-shot; no reuse to cache
    });
}

export default EarthDetailInset;
