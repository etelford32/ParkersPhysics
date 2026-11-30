/**
 * load.js — fetching the baked sea-floor data (data/seafloor/*). No physics.
 * `gunzip` checks the gzip MAGIC, not the URL: a host that sends Content-Encoding: gzip has
 * already decompressed the body in transit (the glacier-catalog scar).
 */
import { makeGrid, int16FromBytes, decodeWorld } from './bathy.js';
import { diveWindow, diveTiles, gridFromTiles, diveMeta, demPath, TILE_PX, DIVE_TILE_ZOOM } from './free-dive.js';
import { tilesForWindow, tilePath, decodeTile, srtmReader, gridFromSrtm, windowSurvey, SOURCE_LABEL } from './srtm15-tile.js';
import { decodeCoverage } from './coverage.js';

import { makeAgeGrid } from './age.js';
import { makeSedimentGrid } from './sediment.js';
import { decodePlates } from '../earth-interior/plates.js';
import { decodeSlabs } from '../earth-interior/slabs.js';

export const DATA_BASE = 'data/seafloor/';
/** The Inner Earth page's own baked files (Bird PB2002 plates, USGS Slab2) — read, never copied. */
export const TECTONICS_BASE = 'data/earth-interior/';

export async function gunzip(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function get(fetchFn, url) { const r = await fetchFn(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r; }

export async function loadIndex(fetchFn = fetch, base = DATA_BASE) { return (await get(fetchFn, base + 'index.json')).json(); }
export async function loadCasts(fetchFn = fetch, base = DATA_BASE) {
    const u8 = await gunzip(await (await get(fetchFn, base + 'casts.json.gz')).arrayBuffer());
    return JSON.parse(new TextDecoder().decode(u8));
}
export async function loadGrid(meta, fetchFn = fetch, base = DATA_BASE) {
    const u8 = await gunzip(await (await get(fetchFn, base + meta.id + '.bin.gz')).arrayBuffer());
    return makeGrid(meta, int16FromBytes(u8));
}
/** A trench site's WIDE window (index `wide` entry): coarser, ±5°, read only for the bending plate's far field. */
export async function loadWideGrid(meta, fetchFn = fetch, base = DATA_BASE) {
    if (!meta || !meta.wide) return null;
    const u8 = await gunzip(await (await get(fetchFn, base + meta.wide.file)).arrayBuffer());
    return makeGrid(meta.wide, int16FromBytes(u8));
}
/** The sea-floor age windows' index (Seton et al. 2020, baked by scripts/build-seafloor-age.py). */
export async function loadAgeIndex(fetchFn = fetch, base = DATA_BASE) { return (await get(fetchFn, base + 'age-index.json')).json(); }
/** One trench site's age window, or null when the index has none for it. */
export async function loadAgeGrid(ageIndex, id, fetchFn = fetch, base = DATA_BASE) {
    const m = ageIndex && ageIndex.sites.find((s) => s.id === id);
    if (!m) return null;
    const u8 = await gunzip(await (await get(fetchFn, base + m.file)).arrayBuffer());
    return makeAgeGrid(m, int16FromBytes(u8));
}
/** The sediment windows' index (GlobSed, baked by scripts/build-seafloor-sediment.py). */
export async function loadSedimentIndex(fetchFn = fetch, base = DATA_BASE) { return (await get(fetchFn, base + 'sediment-index.json')).json(); }
/** One trench site's sediment window, or null when the index has none for it. */
export async function loadSedimentGrid(sedIndex, id, fetchFn = fetch, base = DATA_BASE) {
    const m = sedIndex && sedIndex.sites.find((s) => s.id === id);
    if (!m) return null;
    const u8 = await gunzip(await (await get(fetchFn, base + m.file)).arrayBuffer());
    return makeSedimentGrid(m, int16FromBytes(u8));
}
export async function loadWorld(index, fetchFn = fetch, base = DATA_BASE) {
    const u8 = await gunzip(await (await get(fetchFn, base + index.world.file)).arrayBuffer());
    return decodeWorld(index.world, u8);
}

/** One Terrarium tile through our route → RGBA bytes (browser only: decoded on a canvas). */
async function tileRgba(t) {
    const r = await fetch(demPath(t));
    if (!r.ok) throw new Error(`tile ${t.z}/${t.x}/${t.y}: HTTP ${r.status}`);
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = document.createElement('canvas'); c.width = c.height = TILE_PX;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, TILE_PX, TILE_PX).data;
}

/** The 15″ SRTM15+ tiles a window needs, through /api/seafloor/tile. Throws on any failure. */
async function srtmTiles(win, fetchFn = fetch) {
    const got = new Map();
    await Promise.all(tilesForWindow(win).map(async (t) => {
        const r = await fetchFn(tilePath(t.ty, t.tx));
        if (!r.ok) throw new Error(`srtm15 tile ${t.ty}/${t.tx}: HTTP ${r.status}`);
        got.set(`${t.ty}/${t.tx}`, decodeTile(await gunzip(await r.arrayBuffer())));
    }));
    return got;
}

/**
 * The sea floor around ANY point. FIRST the 15″ SRTM15+ V2.7 archive in R2 (/api/seafloor/tile);
 * if any of its tiles cannot be read, the SAME ETOPO1 Terrain Tiles the baked windows came from —
 * and the result SAYS which (`source`, `fallback`). Throws when the point is outside the tiles or
 * the window has a hole: the page then draws nothing (never a flat sea floor where nothing was read).
 */
export async function loadDiveGrid(lat, lon, { fetchFn = fetch } = {}) {
    const win = diveWindow(lat, lon);
    if (!win) throw new Error('outside the tile pyramid');
    let fallback = null;
    try {
        const tiles = await srtmTiles(win, fetchFn);
        const reader = srtmReader((ty, tx) => tiles.get(`${ty}/${tx}`) || null);
        const sampled = gridFromSrtm(win, reader);
        if (sampled.holes) throw new Error(`${sampled.holes} grid nodes could not be read`);
        const meta = { ...diveMeta(win, sampled), source: 'srtm15', source_label: SOURCE_LABEL };
        return { meta, grid: makeGrid(meta, sampled.z), survey: windowSurvey(win, reader), source: 'srtm15', fallback: null };
    } catch (e) { fallback = String(e && e.message || e).slice(0, 160); }
    const tiles = diveTiles(win), got = new Map();
    await Promise.all(tiles.map(async (t) => { got.set(`${t.z}/${t.x}/${t.y}`, await tileRgba(t)); }));
    const sampled = gridFromTiles(win, (z, x, y) => got.get(`${z}/${x}/${y}`) || null, DIVE_TILE_ZOOM);
    if (sampled.holes) throw new Error(`${sampled.holes} grid nodes could not be read`);
    const meta = { ...diveMeta(win, sampled), source: 'etopo1', source_label: 'ETOPO1 1′ via AWS Terrain Tiles' };
    return { meta, grid: makeGrid(meta, sampled.z), survey: null, source: 'etopo1', fallback };
}

/**
 * The globe's close-range detail patch (js/seafloor/globe-view.js `patchPlan`): the SAME two sources a
 * dive reads, on the plan's grid — the 15″ archive for small patches, else (or when it cannot be read)
 * the Terrain Tiles at the plan's zoom. Tiles are cached (a pan re-reads nothing it already has).
 * Throws on a hole: the globe then keeps its overview grid (never a flat sea floor where nothing was read).
 */
const PATCH_CACHE_MAX = 96, patchCache = new Map();
function cached(key, make) {
    if (patchCache.has(key)) { const v = patchCache.get(key); patchCache.delete(key); patchCache.set(key, v); return v; }
    const v = make(); patchCache.set(key, v);
    v.catch(() => patchCache.delete(key));
    while (patchCache.size > PATCH_CACHE_MAX) patchCache.delete(patchCache.keys().next().value);
    return v;
}
export async function loadPatchGrid(plan, { fetchFn = fetch } = {}) {
    let fallback = null;
    if (plan.source === 'srtm15') {
        try {
            const got = new Map();
            await Promise.all(tilesForWindow(plan).map(async (t) => {
                got.set(`${t.ty}/${t.tx}`, await cached(`s/${t.ty}/${t.tx}`, async () => {
                    const r = await fetchFn(tilePath(t.ty, t.tx));
                    if (!r.ok) throw new Error(`srtm15 tile ${t.ty}/${t.tx}: HTTP ${r.status}`);
                    return decodeTile(await gunzip(await r.arrayBuffer()));
                }));
            }));
            const sampled = gridFromSrtm(plan, srtmReader((ty, tx) => got.get(`${ty}/${tx}`) || null));
            if (sampled.holes) throw new Error(`${sampled.holes} grid nodes could not be read`);
            return { z: sampled.z, source: 'srtm15', label: 'SRTM15+ V2.7, 15″', fallback: null };
        } catch (e) { fallback = String(e && e.message || e).slice(0, 160); }
    }
    const got = new Map();
    await Promise.all(diveTiles(plan, plan.z).map(async (t) => { got.set(`${t.z}/${t.x}/${t.y}`, await cached(`t/${t.z}/${t.x}/${t.y}`, () => tileRgba(t))); }));
    const sampled = gridFromTiles(plan, (z, x, y) => got.get(`${z}/${x}/${y}`) || null, plan.z);
    if (sampled.holes) throw new Error(`${sampled.holes} grid nodes could not be read`);
    return { z: sampled.z, source: 'etopo1', label: 'Terrain Tiles (ETOPO1 at sea)', fallback };
}

/** What has been measured: coverage.json + the 0.125° grid (data/seafloor). */
export async function loadCoverage(fetchFn = fetch, base = DATA_BASE) {
    const doc = await (await get(fetchFn, base + 'coverage.json')).json();
    const u8 = await gunzip(await (await get(fetchFn, base + doc.coverage_grid.file)).arrayBuffer());
    return { doc, grid: decodeCoverage(doc.coverage_grid, u8) };
}

async function gzJson(fetchFn, url) { return JSON.parse(new TextDecoder().decode(await gunzip(await (await get(fetchFn, url)).arrayBuffer()))); }
export async function loadPlates(fetchFn = fetch, base = TECTONICS_BASE) { return decodePlates(await gzJson(fetchFn, base + 'plates-pb2002.json.gz')); }
export async function loadSlabs(fetchFn = fetch, base = TECTONICS_BASE) { return decodeSlabs(await gzJson(fetchFn, base + 'slab2.json.gz')); }
