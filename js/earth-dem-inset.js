/**
 * earth-dem-inset.js — real elevation, in metres, at every vertex of EarthView's 3D terrain
 * ═══════════════════════════════════════════════════════════════════════════════
 * js/earth-terrain-patch.js draws a displaced mesh over the camera's ground
 * footprint. Until this module's tiles land it is raised by the GLOBAL relief
 * map (u_topology: 2048×1024, ~20 km a texel, 8-bit). This module fetches the
 * real elevation for that footprint and hands the patch ONE HEIGHT PER VERTEX.
 *
 * ONE SOURCE, SHARED WITH CLIMALYTIX (2026-12): the tiles are AWS Terrain
 * Tiles (Terrarium; SRTM 30 m on land, NED 10 m in the US, ETOPO1/GEBCO at
 * sea) through OUR route `/api/climalytix/dem`, loaded and cached by the one
 * store `js/dem-tiles.js`, with Climalytix's own tile math and bilinear
 * sampler (`js/climalytix/terrain.js` — `tilesFor`, `demZoomFor`,
 * `tileSampler`). The first version of this file carried private copies of all
 * three, fetched S3 directly (so nothing it loaded was cached for Climalytix),
 * decoded on the main thread, and resampled to a NEAREST-neighbour RGB canvas
 * that the vertex shader then sampled — packed RGB cannot be interpolated, so
 * every texel was a flat step. Heights are now bilinear in the tile's pixel
 * centres, computed on the CPU exactly at each vertex.
 *
 * The zoom is the one whose tile PIXEL is at most half the mesh's node
 * spacing (no detail is fetched that the mesh cannot draw), lowered until the
 * window needs ≤ DEM_MAX_TILES tiles. A vertex whose bilinear stencil touches
 * a missing tile gets weight 0 and keeps the global map's height — a hole is
 * never filled with a guess. Bathymetry (negative) is NOT drawn: the ocean's
 * surface is sea level.
 *
 * Pure planning + sampling are exported and pinned by tests/earth-dem-inset.mjs;
 * `EarthDemSource` is the thin async runtime.
 */

import { tilesFor, demZoomFor, DEM_MIN_Z, DEM_MAX_Z, TILE_PX } from './climalytix/terrain.js';
import { getDemTileStore, tileKey } from './dem-tiles.js';
import { GLO30_MIN_Z } from './glo30.js';
import { WC_MIN_Z, WC_MAX_Z } from './worldcover.js';
import { bathyPlan, sampleDepths, BATHY_Z } from './earth-water-depth.js';

export const DEM_MAX_TILES = 16;
const MERC_LAT = 84.5;

/** The patch footprint as a lat/lon box (lon unwrapped; lat inside Web-Mercator). */
export function patchBox(fp) {
    return {
        north: Math.min(MERC_LAT, fp.latMax),
        south: Math.max(-MERC_LAT, fp.latMin),
        west: fp.lonMin,
        east: fp.lonMin + fp.spanLonDeg,
    };
}

/** The box grown by `px` tile pixels at zoom z, so bilinear stencils on its edge have their neighbours. */
export function padBox(box, z, px = 2) {
    const d = px * 360 / (TILE_PX * 2 ** z);
    return {
        north: Math.min(MERC_LAT + 0.5, box.north + d), south: Math.max(-MERC_LAT - 0.5, box.south - d),
        west: box.west - d, east: box.east + d,
    };
}

/**
 * Tile zoom + tile list for a patch of `segs` cells across `box`. Fine enough
 * that a tile pixel is ≤ half a mesh cell (in longitude), coarsened until the
 * padded window needs ≤ maxTiles tiles.
 */
export function planDemZoom(box, segs, { maxTiles = DEM_MAX_TILES } = {}) {
    const spanLon = Math.max(1e-6, box.east - box.west);
    let z = demZoomFor(2 * segs / spanLon);
    let tiles = tilesFor(padBox(box, z), z);
    while (tiles.length > maxTiles && z > DEM_MIN_Z) { z--; tiles = tilesFor(padBox(box, z), z); }
    return { z: Math.min(DEM_MAX_Z, z), tiles };
}

/**
 * Heights at vertex lat/lons. `latLon` is [lat0, lon0, lat1, lon1, …];
 * `sample(lat, lon)` → metres or null. Returns metres (Float32, 0 where
 * unknown) and a weight (1 known, 0 hole) per vertex, plus counts.
 */
export function sampleHeights(latLon, sample) {
    const n = latLon.length / 2;
    const h = new Float32Array(n), w = new Float32Array(n);
    let valid = 0, maxM = -Infinity;
    for (let i = 0; i < n; i++) {
        const v = sample(latLon[2 * i], latLon[2 * i + 1]);
        if (v == null || !Number.isFinite(v)) continue;
        h[i] = v; w[i] = 1; valid++;
        if (v > maxM) maxM = v;
    }
    return { h, w, valid, n, maxM: valid ? maxM : null };
}

/**
 * Fill the holes of a first sampling from a second sampler. Returns the same
 * shape as sampleHeights plus `from`: per-vertex source (1 first, 2 second,
 * 0 hole) and the counts `primary` / `fallback`. A vertex the first source
 * knows is NEVER replaced (GLO-30 wins wherever it has a file).
 */
export function fillHeights(latLon, first, sample) {
    const n = first.n, from = new Uint8Array(n);
    let primary = 0, fallback = 0, maxM = first.maxM ?? -Infinity;
    for (let i = 0; i < n; i++) {
        if (first.w[i]) { from[i] = 1; primary++; continue; }
        if (!sample) continue;
        const v = sample(latLon[2 * i], latLon[2 * i + 1]);
        if (v == null || !Number.isFinite(v)) continue;
        first.h[i] = v; first.w[i] = 1; from[i] = 2; fallback++;
        if (v > maxM) maxM = v;
    }
    const valid = primary + fallback;
    return { h: first.h, w: first.w, from, valid, n, maxM: valid ? maxM : null, primary, fallback };
}

/**
 * Async runtime: plan → load through the shared store → sample. Latest request wins.
 *
 * CLOSE-UP SOURCE (2026-12): at z ≥ GLO30_MIN_Z (`glo30: true`, the default;
 * `?glo30=0` is the A/B) the heights come from Copernicus GLO-30
 * (/api/elevation/glo30, js/glo30.js) and only the vertices it has no file
 * for — open sea, withheld areas, a failed tile — are filled from the Terrain
 * Tiles, which are fetched ONLY when there is such a vertex. `last.sources`
 * says how many vertices each source supplied; the LOD readout prints it.
 */
export class EarthDemSource {
    constructor({ store = getDemTileStore(), maxTiles = DEM_MAX_TILES, glo30 = true, landcover = true, bathymetry = true } = {}) {
        this.store = store;
        this.maxTiles = maxTiles;
        this.glo30 = glo30;
        this.landcover = landcover;     // ESA WorldCover material fractions (js/worldcover.js) for the detail texture
        this.bathymetry = bathymetry;   // sea-floor depth under drawn sea level (js/earth-water-depth.js, plan 3.4)
        this._seqs = new Map();    // channel → latest request number
        this._keys = new Map();    // channel → the tile keys its latest request needs
        this.last = null;          // { z, tiles, loaded, valid, n, ms, sources } — read by the LOD readout + gates
        this.lastBy = new Map();   // channel → the same, per channel
    }

    /**
     * Resolves to { h, w, z, … } or null when superseded / nothing loaded. "Latest request wins"
     * holds PER CHANNEL: the nested terrain rings (js/earth-terrain-lod.js) each ask on their own
     * channel, so one ring's request never cancels another's, and the queue keeps the tiles every
     * channel's latest request needs (one channel's retain used to drop the others' queued loads).
     */
    async heightsFor(box, latLon, segs, { channel = 'main' } = {}) {
        const seq = (this._seqs.get(channel) || 0) + 1;
        this._seqs.set(channel, seq);
        const current = () => this._seqs.get(channel) === seq;
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const { z, tiles } = planDemZoom(box, segs, { maxTiles: this.maxTiles });
        const useGlo = this.glo30 && z >= GLO30_MIN_Z;
        const keys = new Set(tiles.map((t) => tileKey(t.z, t.x, t.y, 'aws')));
        if (useGlo) for (const t of tiles) keys.add(tileKey(t.z, t.x, t.y, 'glo30'));
        // LAND COVER (plan 4.4): the SAME tiles' WorldCover fractions, started now and NOT awaited —
        // the mesh never waits on them; the detail pass is re-run once they land (earth-terrain-patch).
        const useWc = this.landcover && z >= WC_MIN_Z && z <= WC_MAX_Z;
        if (useWc) for (const t of tiles) keys.add(tileKey(t.z, t.x, t.y, 'wc'));
        const landcover = useWc ? this.store.loadAll(tiles, 'wc') : null;
        this._keys.set(channel, keys);
        const all = new Set();
        for (const ks of this._keys.values()) for (const k of ks) all.add(k);
        this.store.retain(all);
        let out, loaded, sources;
        if (useGlo) {
            const gLoaded = await this.store.loadAll(tiles, 'glo30');
            if (!current()) return null;
            const first = sampleHeights(latLon, this.store.sampler(z, 'glo30'));
            let aLoaded = 0, fb = null;
            if (first.valid < first.n) {
                aLoaded = await this.store.loadAll(tiles, 'aws');
                if (!current()) return null;
                fb = this.store.sampler(z, 'aws');
            }
            out = fillHeights(latLon, first, fb);
            loaded = gLoaded + aLoaded;
            sources = { glo30: out.primary, aws: out.fallback, holes: out.n - out.valid, glo30Tiles: gLoaded, awsTiles: aLoaded };
        } else {
            loaded = await this.store.loadAll(tiles);
            if (!current()) return null;
            out = sampleHeights(latLon, this.store.sampler(z));
            sources = { glo30: 0, aws: out.valid, holes: out.n - out.valid, glo30Tiles: 0, awsTiles: loaded };
        }
        const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        this.last = { z, tiles: tiles.length, loaded, valid: out.valid, n: out.n, maxM: out.maxM, ms, sources, channel };
        this.lastBy.set(channel, this.last);
        // The SAME tiles, handed on for the per-ring detail slope (js/earth-terrain-detail.js):
        // read from the store when asked (the pixels are copied to the worker then), so nothing
        // is downloaded twice and a ring that never asks costs nothing.
        const tileSet = { z, tiles, glo: useGlo, aws: !useGlo || (sources.awsTiles > 0), wc: useWc };
        const detailTiles = () => this.tileData(tileSet);
        // THE SEA FLOOR (plan 3.4): only where this ring draws sea level somewhere, read from the
        // Terrain Tiles at BATHY_Z (finer tiles carry no sea floor near coasts — measured), NOT
        // awaited: the mesh never waits on it.
        let bathymetry = null;
        if (this.bathymetry && out.valid) {
            let sea = false;
            for (let i = 0; i < out.n && !sea; i++) sea = !out.w[i] || out.h[i] <= 0;
            if (sea) {
                const bp = bathyPlan(padBox(box, Math.min(z, BATHY_Z)), z);
                const bk = bp.tiles.map((t) => tileKey(t.z, t.x, t.y, 'aws'));
                for (const k of bk) keys.add(k);
                this.store.retain(new Set([...all, ...bk]));
                bathymetry = this.store.loadAll(bp.tiles, 'aws').then((got) => {
                    if (!got) return null;
                    const r = sampleDepths(latLon, out.h.map((v, i) => (out.w[i] ? v : 0)), this.store.sampler(bp.z, 'aws'));
                    return { ...r, z: bp.z, tiles: bp.tiles.length, loaded: got };
                });
            }
        }
        return out.valid ? { ...out, z, tiles: tiles.length, loaded, sources, detailTiles, landcover, bathymetry } : null;
    }

    /** { z, glo, aws } with each the [{ x, y, data }] the store still holds (an evicted tile is simply absent). */
    tileData({ z, tiles, glo, aws, wc }) {
        const pick = (src) => tiles.map((t) => ({ x: t.x, y: t.y, data: this.store.peek(t.z, t.x, t.y, src) })).filter((t) => t.data);
        return { z, glo: glo ? pick('glo30') : null, aws: aws ? pick('aws') : null, wc: wc ? pick('wc') : null };
    }
}
