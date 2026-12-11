/**
 * srtm15-tile.js — the sea floor's 15″ tile archive (SRTM15+ V2.7 in R2). PURE.
 *
 * WRITTEN BY scripts/build-seafloor-srtm15.py (the ONE description of the format), served by
 * /api/seafloor/tile, read here. A tile is 1° × 1°, keyed (ty, tx): ty = 0 is 89–90°N, tx = 0 is
 * 180–179°W. After gunzip it is 240 × 240 int16 LE ELEVATION (m, + up, row 0 north, pixel centres at
 * (k + ½)·15″ from the tile's north-west corner) followed by 240 × 240 uint8 CLASS:
 *   0..5 the SOURCE that fixed the depth (multibeam, single-beam track, charts & compilations,
 *        survey of unstated type, a source added after the published V2.4 list, lake),
 *   254 ocean whose depth was PREDICTED from satellite gravity, 255 land.
 * Every one of the 64 800 tiles exists (land too) — so a missing tile is an ERROR, never 'land'.
 *
 * The page's dive window is still the 1′ grid every downstream kernel expects (bathy, sounder, the
 * trench fits); `gridFromSrtm` samples it BILINEARLY from the 15″ pixel centres (four times finer than
 * the nodes), and `windowSurvey` reports what the 15″ cells themselves say — the deepest one and how
 * many of them a ship measured — so nothing finer than the window grid is thrown away unreported.
 */

export const SCHEMA = 'seafloor-srtm15-tile-v1';
export const VERSION = 'v2.7';
export const TILE_PX = 240;
export const PX_DEG = 1 / TILE_PX;
export const CLASSES = Object.freeze(['multibeam', 'single-beam track', 'charts & compilations', 'survey, type not stated', 'unlisted (added after V2.4)', 'lake']);
export const C_LAKE = 5, C_PRED = 254, C_LAND = 255;
export const isMeasured = (c) => c <= 4;
export const SOURCE_LABEL = 'SRTM15+ V2.7 (Tozer et al. 2019; Scripps, 15″)';

export const tilePath = (ty, tx) => `/api/seafloor/tile?ty=${ty}&tx=${tx}`;

/** The tile holding (lat, lon). Latitude 90 belongs to row 0, −90 to row 179; longitude wraps. */
export function tileOf(lat, lon) {
    const ty = Math.min(179, Math.max(0, Math.floor(90 - lat)));
    const tx = ((Math.floor(lon + 180) % 360) + 360) % 360;
    return { ty, tx };
}

/** Decode a gunzipped tile. Throws on a wrong length (a truncated or foreign object is never read). */
export function decodeTile(u8) {
    const n = TILE_PX * TILE_PX;
    if (!u8 || u8.byteLength !== 3 * n) throw new Error(`srtm15 tile: ${u8 ? u8.byteLength : 0} bytes, expected ${3 * n}`);
    const elev = new Int16Array(n);
    for (let k = 0; k < n; k++) elev[k] = ((u8[2 * k] | (u8[2 * k + 1] << 8)) << 16) >> 16;
    return { elev, cls: u8.slice(2 * n, 3 * n) };
}

/** Global pixel indices (row from the north pole, column from 180°W) of the pixel whose centre is nearest. */
const rowOf = (lat) => (90 - lat) / PX_DEG - 0.5;
const colOf = (lon) => (lon + 180) / PX_DEG - 0.5;

/**
 * A reader over `getTile(ty, tx)` → decoded tile or null (not loaded). Pixel access wraps in longitude
 * and clamps at the poles. `elevationAt` is bilinear on pixel centres; `classAt` is the nearest pixel.
 * Either returns null when a tile it needs is not available — the caller counts that as a HOLE.
 */
export function srtmReader(getTile) {
    const px = (r, c) => {
        r = Math.min(180 * TILE_PX - 1, Math.max(0, r));
        c = ((c % (360 * TILE_PX)) + 360 * TILE_PX) % (360 * TILE_PX);
        const t = getTile(Math.floor(r / TILE_PX), Math.floor(c / TILE_PX));
        return t ? (r % TILE_PX) * TILE_PX + (c % TILE_PX) : -1;
    };
    const tileAt = (r, c) => getTile(Math.floor(Math.min(180 * TILE_PX - 1, Math.max(0, r)) / TILE_PX), Math.floor((((c % (360 * TILE_PX)) + 360 * TILE_PX) % (360 * TILE_PX)) / TILE_PX));
    function pixel(r, c, field) { const k = px(r, c); if (k < 0) return null; return tileAt(r, c)[field][k]; }
    return {
        elevationAt(lat, lon) {
            const fr = rowOf(lat), fc = colOf(lon), r0 = Math.floor(fr), c0 = Math.floor(fc), v = fr - r0, u = fc - c0;
            const a = pixel(r0, c0, 'elev'), b = pixel(r0, c0 + 1, 'elev'), c = pixel(r0 + 1, c0, 'elev'), d = pixel(r0 + 1, c0 + 1, 'elev');
            if (a == null || b == null || c == null || d == null) return null;
            return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
        },
        classAt(lat, lon) { return pixel(Math.round(rowOf(lat)), Math.round(colOf(lon)), 'cls'); },
        pixel,
    };
}

/** The tiles a 1′ window needs, with a one-pixel margin for the bilinear stencil. */
export function tilesForWindow(win) {
    const south = win.north - (win.ny - 1) * win.step_deg, east = win.west + (win.nx - 1) * win.step_deg;
    const a = tileOf(Math.min(90, win.north + PX_DEG), win.west - PX_DEG), b = tileOf(Math.max(-90, south - PX_DEG), east + PX_DEG);
    const out = [];
    let nCols = b.tx - a.tx; if (nCols < 0) nCols += 360;
    for (let ty = a.ty; ty <= b.ty; ty++) for (let k = 0; k <= nCols; k++) out.push({ ty, tx: (a.tx + k) % 360 });
    return out;
}

/** The 1′ window grid from the 15″ archive — the same return shape as free-dive.js gridFromTiles. */
export function gridFromSrtm(win, reader) {
    const out = new Int16Array(win.nx * win.ny);
    let holes = 0, k = 0, kMin = 0;
    for (let j = 0; j < win.ny; j++) {
        const lat = win.north - j * win.step_deg;
        for (let i = 0; i < win.nx; i++, k++) {
            const h = reader.elevationAt(lat, win.west + i * win.step_deg);
            if (h == null || !Number.isFinite(h)) { holes++; out[k] = 0; continue; }
            out[k] = Math.max(-32768, Math.min(32767, Math.round(h)));
            if (out[k] < out[kMin]) kMin = k;
        }
    }
    const jm = Math.floor(kMin / win.nx), im = kMin - jm * win.nx;
    return { z: out, holes, deepest: { lat: +(win.north - jm * win.step_deg).toFixed(5), lon: +(win.west + im * win.step_deg).toFixed(5), depth_m: -out[kMin] } };
}

/**
 * What the 15″ cells inside the window say, read directly (no interpolation): the deepest cell, and
 * how many ocean cells each source fixed. Area weights are cos φ (exact to < 0.01 % across 4°).
 */
export function windowSurvey(win, reader) {
    const south = win.north - (win.ny - 1) * win.step_deg, east = win.west + (win.nx - 1) * win.step_deg;
    const r0 = Math.ceil(rowOf(win.north)), r1 = Math.floor(rowOf(south)), c0 = Math.ceil(colOf(win.west)), c1 = Math.floor(colOf(east));
    const byClass = new Array(CLASSES.length).fill(0);
    let ocean = 0, predicted = 0, holes = 0, deep = 0, at = null;
    for (let r = r0; r <= r1; r++) {
        const w = Math.cos((90 - (r + 0.5) * PX_DEG) * Math.PI / 180);
        for (let c = c0; c <= c1; c++) {
            const cl = reader.pixel(r, c, 'cls'), e = reader.pixel(r, c, 'elev');
            if (cl == null || e == null) { holes++; continue; }
            if (cl === C_LAND || cl === C_LAKE) continue;
            ocean += w;
            if (cl === C_PRED) predicted += w; else byClass[cl] += w;
            if (e < deep) { deep = e; at = { lat: +(90 - (r + 0.5) * PX_DEG).toFixed(5), lon: +((((c + 0.5) * PX_DEG) % 360 + 360) % 360 - 180).toFixed(5) }; }
        }
    }
    const measured = ocean - predicted;
    return {
        holes, oceanWeight: ocean,
        measuredShare: ocean > 0 ? measured / ocean : null,
        byClass: Object.fromEntries(CLASSES.map((n, c) => [n, ocean > 0 ? byClass[c] / ocean : 0])),
        deepest15s: at ? { ...at, depth_m: -deep } : null,
    };
}

/** The route's request validation (pure, shared with the node gate): two integers in range, nothing else. */
export function parseTileQuery(q) {
    const keys = Object.keys(q);
    if (keys.some((k) => k !== 'ty' && k !== 'tx')) return { error: 'only ty and tx are accepted' };
    const ty = Number(q.ty), tx = Number(q.tx);
    if (!/^\d{1,3}$/.test(String(q.ty ?? '')) || !/^\d{1,3}$/.test(String(q.tx ?? ''))) return { error: 'ty and tx must be integers' };
    if (ty > 179 || tx > 359) return { error: 'ty must be 0–179 and tx 0–359' };
    return { ty, tx };
}
/** The object key of a tile in R2 — the ONE copy (the baker writes `${R2_ROOT}/15s/<ty>/<tx>.bin.gz`). */
export const R2_ROOT = `seafloor/srtm15/${VERSION}`;
export const tileKey = (ty, tx) => `${R2_ROOT}/15s/${ty}/${tx}.bin.gz`;
export const MANIFEST_KEY = `${R2_ROOT}/manifest.json.gz`;
