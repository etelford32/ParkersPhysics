/**
 * ovation-analysis.js — PURE measurements on NOAA's OVATION nowcast grid.
 *
 * EarthView draws the oval as a probability texture; this module turns the SAME
 * bytes (js/ovation-grid.js `decodeBand`: 360 × 181, row = lat + 90, column =
 * longitude east, value = whole percent) into the numbers a reader needs to
 * analyse it rather than just look at it:
 *
 *   probabilityAt(u8, lat, lon)   bilinear, the exact rule `probabilityTexture`
 *                                 uses for its texels (so the hover reads what
 *                                 the globe draws, to the texture's 1/255 step)
 *   isolines(u8, level)           marching squares on the 1° lattice; segments in
 *                                 degrees, closed across the 0°/360° seam
 *   equatorwardEdge(u8, level, h) per longitude, the most equatorward crossing
 *                                 of `level` (linearly interpolated between nodes)
 *   areaAbove(u8, level, h)       km² of nodes ≥ level, each node weighted by its
 *                                 TRUE cell area R²·Δλ·(sin φ₊ − sin φ₋)
 *   expectedArea(u8, h)           Σ (p/100)·A — the area over which aurora is
 *                                 expected to be visible, a probability-weighted
 *                                 sum, NOT the oval's footprint
 *   ovalSummary(u8)               all of the above per hemisphere
 *
 * What these numbers ARE: properties of NOAA's MODEL nowcast (OVATION Prime),
 * not observations. "Probability" is NOAA's probability of aurora being
 * visible overhead given darkness and clear sky — the page says so beside every
 * number. No smoothing, no inflation: a node is counted if NOAA's integer says so.
 *
 * Gate: tests/ovation-analysis.mjs (identities + NOAA's real 2026-12-09 file,
 * each with a negative control).
 */
import { GRID_W, GRID_H, gridRow } from './ovation-grid.js';

/** Mean Earth radius (km) — the area unit. */
export const R_EARTH_KM = 6371.0088;
/** Probability levels the globe contours and the readout quotes (percent). */
export const ISO_LEVELS = [10, 30, 50];
/** Below this |latitude| OVATION carries no aurora; edges are not searched there. */
export const EDGE_LAT_FLOOR = 30;

const DEG = Math.PI / 180;
const wrapLon = (lon) => ((Math.round(lon) % 360) + 360) % 360;

/** Raw node value (percent) at an integer lat / lon (east, any sign). */
export function nodeAt(u8, lat, lon) {
    const r = gridRow(Math.max(-90, Math.min(90, lat)));
    return u8[r * GRID_W + wrapLon(lon)];
}

/** Bilinear probability (%) at any point — `probabilityTexture`'s own rule. */
export function probabilityAt(u8, lat, lon) {
    if (!u8 || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const la = Math.max(-90, Math.min(90, lat));
    const lonE = ((lon % 360) + 360) % 360;
    const la0 = Math.floor(la), fy = la - la0;
    const lo0 = Math.floor(lonE), fx = lonE - lo0;
    const p = (nodeAt(u8, la0, lo0) * (1 - fx) + nodeAt(u8, la0, lo0 + 1) * fx) * (1 - fy)
            + (nodeAt(u8, la0 + 1, lo0) * (1 - fx) + nodeAt(u8, la0 + 1, lo0 + 1) * fx) * fy;
    return Math.min(100, p);
}

/** True area (km²) of the 1° cell centred on node latitude `lat`. */
export function cellAreaKm2(lat) {
    const hi = Math.min(90, lat + 0.5) * DEG, lo = Math.max(-90, lat - 0.5) * DEG;
    return R_EARTH_KM * R_EARTH_KM * DEG * (Math.sin(hi) - Math.sin(lo));
}

const inHemi = (lat, hemi) => hemi === 'N' ? lat > 0 : hemi === 'S' ? lat < 0 : true;

/** km² of nodes with p ≥ level (hemi 'N' | 'S' | undefined for both). */
export function areaAbove(u8, level, hemi) {
    let a = 0;
    for (let r = 0; r < GRID_H; r++) {
        const lat = r - 90;
        if (!inHemi(lat, hemi)) continue;
        const ca = cellAreaKm2(lat);
        let n = 0;
        for (let c = 0; c < GRID_W; c++) if (u8[r * GRID_W + c] >= level) n++;
        a += n * ca;
    }
    return a;
}

/** Σ (p/100)·A (km²) — the probability-weighted area of visible aurora. */
export function expectedArea(u8, hemi) {
    let a = 0;
    for (let r = 0; r < GRID_H; r++) {
        const lat = r - 90;
        if (!inHemi(lat, hemi)) continue;
        let s = 0;
        for (let c = 0; c < GRID_W; c++) s += u8[r * GRID_W + c];
        a += (s / 100) * cellAreaKm2(lat);
    }
    return a;
}

/** Highest node in a hemisphere: { p, lat, lon } (lon east 0..359), or null. */
export function peakOf(u8, hemi) {
    let best = null;
    for (let r = 0; r < GRID_H; r++) {
        const lat = r - 90;
        if (!inHemi(lat, hemi)) continue;
        for (let c = 0; c < GRID_W; c++) {
            const p = u8[r * GRID_W + c];
            if (p > 0 && (!best || p > best.p)) best = { p, lat, lon: c };
        }
    }
    return best;
}

/**
 * The oval's EQUATORWARD EDGE at `level`: for every longitude, the lowest
 * |latitude| at which the probability crosses `level`, interpolated linearly
 * between the node ≥ level and its equatorward neighbour. Longitudes with no
 * node ≥ level are null (the oval does not reach the level there).
 * @returns {{ perLon: (number|null)[], lat: number|null, lon: number|null,
 *             median: number|null, covered: number }}
 *   `lat`/`lon` = the furthest-equatorward point; `median` over covered longitudes.
 */
export function equatorwardEdge(u8, level, hemi = 'N') {
    const s = hemi === 'S' ? -1 : 1;
    const perLon = new Array(GRID_W).fill(null);
    for (let c = 0; c < GRID_W; c++) {
        // Walk from the floor latitude poleward; the first node ≥ level is the edge.
        for (let a = EDGE_LAT_FLOOR; a <= 90; a++) {
            const p = u8[gridRow(s * a) * GRID_W + c];
            if (p < level) continue;
            const pEq = a > EDGE_LAT_FLOOR ? u8[gridRow(s * (a - 1)) * GRID_W + c] : p;
            // Crossing between |lat| a−1 (pEq < level) and a (p ≥ level).
            const t = p > pEq ? (level - pEq) / (p - pEq) : 1;
            perLon[c] = s * (a - 1 + Math.max(0, Math.min(1, t)));
            break;
        }
    }
    let lat = null, lon = null;
    const vals = [];
    for (let c = 0; c < GRID_W; c++) {
        const v = perLon[c];
        if (v == null) continue;
        vals.push(Math.abs(v));
        if (lat == null || Math.abs(v) < Math.abs(lat)) { lat = v; lon = c; }
    }
    vals.sort((x, y) => x - y);
    const median = vals.length ? s * (vals.length % 2 ? vals[(vals.length - 1) / 2]
        : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2) : null;
    return { perLon, lat, lon, median, covered: vals.length };
}

/**
 * Marching squares at `level` over the whole 1° lattice. Each cell spans
 * lat la..la+1, lon lo..lo+1 (lo = 359 wraps to 0). Crossings lie on cell EDGES,
 * where bilinear interpolation is linear, so `probabilityAt` of every endpoint
 * equals `level` exactly (the gate checks it). Saddles are split by the cell's
 * centre value. Returns segments [[lat, lon], [lat, lon]] (lon east, may be 360).
 * Only cells with |lat| ≥ latMin are scanned (the oval lives poleward of 30°).
 */
export function isolines(u8, level, { latMin = EDGE_LAT_FLOOR } = {}) {
    const segs = [];
    for (let la = -90; la < 90; la++) {
        if (Math.max(Math.abs(la), Math.abs(la + 1)) < latMin) continue;
        for (let lo = 0; lo < GRID_W; lo++) {
            const v00 = nodeAt(u8, la, lo), v10 = nodeAt(u8, la, lo + 1);
            const v01 = nodeAt(u8, la + 1, lo), v11 = nodeAt(u8, la + 1, lo + 1);
            const idx = (v00 >= level ? 1 : 0) | (v10 >= level ? 2 : 0)
                      | (v11 >= level ? 4 : 0) | (v01 >= level ? 8 : 0);
            if (idx === 0 || idx === 15) continue;
            const f = (a, b) => (level - a) / (b - a);
            // Edge points: S (la, lo→lo+1), E (lo+1, la→la+1), N (la+1), W (lo).
            const S = () => [la, lo + f(v00, v10)];
            const E = () => [la + f(v10, v11), lo + 1];
            const N = () => [la + 1, lo + f(v01, v11)];
            const W = () => [la + f(v00, v01), lo];
            const centre = (v00 + v10 + v01 + v11) / 4 >= level;
            switch (idx) {
                case 1: case 14: segs.push([S(), W()]); break;
                case 2: case 13: segs.push([S(), E()]); break;
                case 3: case 12: segs.push([W(), E()]); break;
                case 4: case 11: segs.push([E(), N()]); break;
                case 6: case 9:  segs.push([S(), N()]); break;
                case 7: case 8:  segs.push([W(), N()]); break;
                case 5:  // v00, v11 high
                    if (centre) { segs.push([S(), E()]); segs.push([W(), N()]); }
                    else        { segs.push([S(), W()]); segs.push([E(), N()]); }
                    break;
                case 10: // v10, v01 high
                    if (centre) { segs.push([S(), W()]); segs.push([E(), N()]); }
                    else        { segs.push([S(), E()]); segs.push([W(), N()]); }
                    break;
            }
        }
    }
    return segs;
}

/** Everything the layer row and the readout quote, per hemisphere. */
export function ovalSummary(u8) {
    const hemi = (h) => ({
        peak: peakOf(u8, h),
        edge10: equatorwardEdge(u8, 10, h),
        area10: areaAbove(u8, 10, h),
        area30: areaAbove(u8, 30, h),
        expected: expectedArea(u8, h),
    });
    return { N: hemi('N'), S: hemi('S') };
}
