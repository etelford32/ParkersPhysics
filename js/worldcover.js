/**
 * worldcover.js — ESA WorldCover 10 m land cover, read as MATERIAL FRACTIONS (PURE)
 * ═══════════════════════════════════════════════════════════════════════════
 * EarthView's 3D terrain (plan 4.4, EARTHVIEW_TERRAIN_ZOOM_PLAN.md) gets what the
 * ground is MADE of from ESA WorldCover v200 (2021), a 10 m classification of the
 * whole land surface, CC BY 4.0, public on AWS (s3://esa-worldcover, eu-central-1).
 * The globe's own water mask is a 2048-wide picture (~20 km a texel at the
 * equator): it misses every reservoir, lake and river the 3D close-up shows, and
 * along a coast it puts land in the sea and sea on the land by kilometres.
 *
 * What this module does, and nothing else:
 *   · names the 3° × 3° file holding a point (`wcName`, by its SOUTH-WEST corner,
 *     the dataset's own convention — measured: N39W105 is tied at 42°N, 105°W, i.e.
 *     it covers 39–42°N);
 *   · parses a WorldCover COG (`parseWorldCover`: 8-bit classes, DEFLATE,
 *     predictor 1, tiled 1024², PixelIsArea — read from the file, never assumed;
 *     anything else THROWS);
 *   · renders one Web-Mercator tile (z 8–14) as FRACTIONS, not classes: each
 *     output pixel takes a K × K grid of samples inside its own footprint and
 *     counts how many land in each material. A fraction filters linearly; a class
 *     code does not (a blend of "water" 80 and "tree" 10 is "built-up" 50).
 *
 *   R = water        (class 80, permanent water bodies)
 *   G = snow and ice (class 70, PERMANENT snow and ice — seasonal snow is not here)
 *   B = tree cover   (class 10)
 *   A = coverage     (share of samples with a file AND a classified pixel; 0 = no data)
 *
 * The client (js/earth-terrain-detail.js) folds R and A into the alpha channel of
 * each ring's detail texture, so the terrain shader reads it with no new sampler.
 * A WorldCover map is ARCHIVAL (imagery of 2021); a reservoir drained since is
 * still water here, and the LOD readout says which year it is.
 *
 * No such file under the whole tile (open ocean: the dataset has no files there)
 * is `valid: 0`, which the route answers 404 and the client treats as "no land
 * cover" — the globe's mask decides there, exactly as before.
 *
 * The parsing, the predictor check, the resampling and the PNG are here; the
 * route (api/landcover/worldcover.js) only does I/O. Gate: tests/worldcover.mjs.
 */

import { TILE_PX, tileLatLon, tileXY } from './climalytix/terrain.js';
import { parseTiffIfds, mercPixelM } from './glo30.js';

export const WC_HOST = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com';
export const WC_VERSION = 'v200';
export const WC_YEAR = 2021;
export const WC_MIN_Z = 8;              // the terrain's close-up rings (the same floor as GLO-30)
export const WC_MAX_Z = 14;             // ≈ 10 m a pixel at the equator: the data's own scale
export const WC_SAMPLES = 4;            // K: a K × K grid of samples per output pixel
export const WC_HEADER_BYTES = 65536;   // IFDs + the 768-entry colour maps of 7 levels (measured: ends near 12 KB)
export const WC_ATTRIBUTION = '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0)';

/** The ESA WorldCover v200 legend (the codes in the files). */
export const WC_CLASS = Object.freeze({
    tree: 10, shrub: 20, grass: 30, crop: 40, built: 50, bare: 60, snow: 70, water: 80,
    wetland: 90, mangrove: 95, moss: 100,
});
export const WC_NODATA = 0;

/** The file name for the 3° square whose south-west corner is (lat0, lon0) (both multiples of 3). */
export function wcName(lat0, lon0) {
    const ns = lat0 >= 0 ? 'N' : 'S', ew = lon0 >= 0 ? 'E' : 'W';
    const la = String(Math.abs(lat0)).padStart(2, '0'), lo = String(Math.abs(lon0)).padStart(3, '0');
    return `ESA_WorldCover_10m_${WC_YEAR}_${WC_VERSION}_${ns}${la}${ew}${lo}_Map`;
}
export const wcUrl = (lat0, lon0) => `${WC_HOST}/${WC_VERSION}/${WC_YEAR}/map/${wcName(lat0, lon0)}.tif`;

/** The SW corner of the 3° square holding (lat, lon) — the square whose [lat0, lat0+3) × [lon0, lon0+3) contains it. */
export function wcSquare(lat, lon) {
    let lo = ((lon + 180) % 360 + 360) % 360 - 180;
    if (lo === 180) lo = -180;
    return { lat0: Math.floor(lat / 3) * 3, lon0: Math.floor(lo / 3) * 3 };
}

/**
 * Parse a WorldCover COG header region. Returns { levels, geo } with the geographic
 * position of pixel (0,0)'s north-west CORNER and the spacing per level. Throws on
 * anything else — a wrong class is worse than no class.
 */
export function parseWorldCover(bytes) {
    const levels = parseTiffIfds(bytes);
    for (const lv of levels) {
        if (lv.bits !== 8 || lv.spp !== 1) throw new Error('expected 8-bit single-band classes');
        if (lv.predictor !== 1) throw new Error(`predictor ${lv.predictor} not supported`);
    }
    const t0 = levels[0].tags;
    const scale = t0[33550], tie = t0[33922], keys = t0[34735];
    if (!scale || !tie) throw new Error('no georeference');
    let rasterType = 1;                                       // GeoTIFF default: PixelIsArea
    if (keys) for (let k = 4; k + 3 < keys.length; k += 4) if (keys[k] === 1025) rasterType = keys[k + 3];
    // The NW corner of pixel (0,0): under PixelIsArea the tie point IS that corner; under
    // PixelIsPoint it is the pixel's centre, half a pixel further in.
    const half = rasterType === 2 ? 0.5 : 0;
    const geo = {
        rasterType,
        lonW: tie[3] - (tie[0] + half) * scale[0],
        latN: tie[4] + (tie[1] + half) * scale[1],
        dLon: scale[0], dLat: scale[1],
    };
    for (const lv of levels) {
        lv.dLon = geo.dLon * levels[0].width / lv.width;
        lv.dLat = geo.dLat * levels[0].height / lv.height;
    }
    return { levels, geo };
}

/** Level index whose ground spacing (the larger of N–S, E–W) is the coarsest still ≤ needM. */
export function wcLevel(levels, needM, lat) {
    const M = 111_320, c = Math.cos(lat * Math.PI / 180);
    let best = 0;
    for (let k = 0; k < levels.length; k++) {
        const s = Math.max(levels[k].dLat * M, levels[k].dLon * M * c);
        if (s <= needM * 1.0001) best = k;
    }
    return best;
}

/** Validate a client's z/x/y (an object with an `error` otherwise). */
export function parseWcTile(q) {
    const z = Number(q.z), x = Number(q.x), y = Number(q.y);
    if (![z, x, y].every(Number.isInteger)) return { error: 'z, x and y must be integers' };
    if (z < WC_MIN_Z || z > WC_MAX_Z) return { error: `z must be ${WC_MIN_Z}–${WC_MAX_Z}` };
    const n = 2 ** z;
    if (x < 0 || y < 0 || x >= n || y >= n) return { error: 'x/y outside the zoom level' };
    return { z, x, y };
}
export const wcPath = ({ z, x, y }) => `/api/landcover/worldcover?z=${z}&x=${x}&y=${y}`;

/**
 * The sample positions of output pixel (r, c) of tile (z, x, y): K × K points spread over its
 * own footprint at (r + (a + ½)/K, c + (b + ½)/K), in [lat, lon] pairs.
 */
export function samplePoints(z, x, y, r, c, K = WC_SAMPLES) {
    const out = new Float64Array(2 * K * K);
    let i = 0;
    for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
        const p = tileLatLon(x + (c + (b + 0.5) / K) / TILE_PX, y + (r + (a + 0.5) / K) / TILE_PX, z);
        out[i++] = p.lat; out[i++] = p.lon;
    }
    return out;
}

/**
 * Count the materials among a list of classes. Returns [water, snow, tree, valid] counts
 * (`valid` = classified, i.e. not no-data and with a file).
 */
export function countMaterials(classes) {
    let w = 0, s = 0, t = 0, v = 0;
    for (const c of classes) {
        if (c == null || c === WC_NODATA) continue;
        v++;
        if (c === WC_CLASS.water) w++; else if (c === WC_CLASS.snow) s++; else if (c === WC_CLASS.tree) t++;
    }
    return [w, s, t, v];
}

/**
 * The reader: headers and inflated tiles cached, I/O injected (the GLO-30 reader's shape).
 *   fetchRange(url, start, endInclusive) → Promise<Uint8Array|null>   (null = no such file)
 *   inflate(Uint8Array) → Uint8Array | Promise<Uint8Array>
 * A fetch that THROWS is an upstream failure, not a hole; it propagates.
 */
export class WorldCoverReader {
    constructor({ fetchRange, inflate, maxTiles = 48 } = {}) {
        this._fetch = fetchRange;
        this._inflate = inflate;
        this._heads = new Map();
        this._tiles = new Map();
        this.maxTiles = maxTiles;
        this.stats = { headers: 0, missing: 0, tiles: 0, bytes: 0 };
    }

    head(lat0, lon0) {
        const k = `${lat0},${lon0}`;
        if (!this._heads.has(k)) {
            this._heads.set(k, (async () => {
                const b = await this._fetch(wcUrl(lat0, lon0), 0, WC_HEADER_BYTES - 1);
                if (!b) { this.stats.missing++; return null; }
                this.stats.headers++; this.stats.bytes += b.length;
                const cog = parseWorldCover(b);
                cog.lat0 = lat0; cog.lon0 = lon0;
                return cog;
            })());
        }
        return this._heads.get(k);
    }

    async tile(cog, k, t) {
        const key = `${cog.lat0},${cog.lon0},${k},${t}`;
        let d = this._tiles.get(key);
        if (d) { this._tiles.delete(key); this._tiles.set(key, d); return d; }
        const lv = cog.levels[k];
        const off = lv.offsets[t], n = lv.counts[t];
        if (!n) d = new Uint8Array(lv.tileW * lv.tileH);             // an empty tile: no data
        else {
            const b = await this._fetch(wcUrl(cog.lat0, cog.lon0), off, off + n - 1);
            if (!b) throw new Error('tile range vanished');
            this.stats.tiles++; this.stats.bytes += b.length;
            d = await this._inflate(b);
            if (d.length < lv.tileW * lv.tileH) throw new Error('short tile');
        }
        this._tiles.set(key, d);
        while (this._tiles.size > this.maxTiles) this._tiles.delete(this._tiles.keys().next().value);
        return d;
    }

    /**
     * Render material fractions for Web-Mercator tile (z, x, y): RGBA as described in the
     * header. Resolves to { rgba, valid, level, files, missing } — `valid` 0 means no output
     * pixel has a single classified sample.
     */
    async renderTile(z, x, y, { K = WC_SAMPLES } = {}) {
        const S = TILE_PX;
        const nw = tileLatLon(x, y, z), se = tileLatLon(x + 1, y + 1, z);
        const midLat = (nw.lat + se.lat) / 2;
        const squares = new Map();
        for (let la = Math.floor(se.lat / 3) * 3; la <= Math.floor(nw.lat / 3) * 3; la += 3)
            for (let lo = Math.floor(nw.lon / 3) * 3; lo <= Math.floor(se.lon / 3) * 3; lo += 3) {
                const sq = wcSquare(la + 1.5, lo + 1.5);
                squares.set(`${sq.lat0},${sq.lon0}`, sq);
            }
        const heads = new Map();
        await Promise.all([...squares.values()].map(async (sq) => heads.set(`${sq.lat0},${sq.lon0}`, await this.head(sq.lat0, sq.lon0))));
        const any = [...heads.values()].find(Boolean);
        if (!any) return { rgba: null, valid: 0, level: null, files: 0, missing: squares.size };
        // The coarsest level that still puts two source pixels across one output pixel.
        const k = wcLevel(any.levels, mercPixelM(z, midLat) / 2, midLat);

        // Pass 1: every sample's (file, tile, index); the tiles they need.
        const N = S * S * K * K;
        const where = new Int32Array(N).fill(-1), tileOf = new Int32Array(N);
        const files = [], fileIx = new Map(), need = new Map();
        let n = 0;
        for (let r = 0; r < S; r++) for (let c = 0; c < S; c++) {
            const pts = samplePoints(z, x, y, r, c, K);
            for (let q = 0; q < K * K; q++, n++) {
                const lat = pts[2 * q], lon = pts[2 * q + 1];
                const sq = wcSquare(lat, lon), key = `${sq.lat0},${sq.lon0}`;
                const cog = heads.get(key);
                if (!cog) continue;
                const lv = cog.levels[k];
                const i = Math.floor((cog.geo.latN - lat) / lv.dLat), j = Math.floor((lon - cog.geo.lonW) / lv.dLon);
                if (i < 0 || j < 0 || i >= lv.height || j >= lv.width) continue;
                const tr = Math.floor(i / lv.tileH), tc = Math.floor(j / lv.tileW);
                const t = tr * lv.tilesAcross + tc;
                if (!fileIx.has(key)) { fileIx.set(key, files.length); files.push(cog); }
                const f = fileIx.get(key);
                where[n] = (i - tr * lv.tileH) * lv.tileW + (j - tc * lv.tileW);
                tileOf[n] = f * 1_000_000 + t;
                need.set(tileOf[n], [cog, t]);
            }
        }
        const data = new Map();
        await Promise.all([...need].map(async ([id, [cog, t]]) => data.set(id, await this.tile(cog, k, t))));

        // Pass 2: count per output pixel.
        const rgba = new Uint8Array(S * S * 4), KK = K * K, cls = new Array(KK);
        let valid = 0;
        for (let p = 0; p < S * S; p++) {
            for (let q = 0; q < KK; q++) {
                const m = p * KK + q;
                cls[q] = where[m] < 0 ? null : data.get(tileOf[m])[where[m]];
            }
            const [w, s, t, v] = countMaterials(cls);
            if (!v) continue;
            rgba[4 * p] = Math.round(255 * w / v);
            rgba[4 * p + 1] = Math.round(255 * s / v);
            rgba[4 * p + 2] = Math.round(255 * t / v);
            rgba[4 * p + 3] = Math.round(255 * v / KK);
            valid++;
        }
        return { rgba, valid, level: k, files: files.length, missing: [...heads.values()].filter((h) => !h).length };
    }
}

/**
 * The value the terrain's detail texture carries in ALPHA for one node, from the land cover
 * sampled there (water fraction `w` 0..1, coverage `c` 0..1):  a = w·c + 2·(1 − c).
 * a ≤ 1: the water fraction where the land cover is known; a → 2: no land cover, the globe's
 * mask decides. Linear in both, so the shader's bilinear filtering of `a` blends the two cases
 * smoothly. `wcAlphaWater` is the shader's reading of it (WC_ALPHA_GLSL, transliterated by the
 * gate): water = mix(min(a, 1), globalWater, clamp(a − 1, 0, 1)).
 */
export const WC_NONE = 2;

/**
 * The client's reading of a zoom's land-cover tiles: (lat, lon) → the detail-texture alpha
 * `wcAlpha(water, coverage)`, bilinear between pixel CENTRES on the COVERAGE-PREMULTIPLIED water
 * (Σ wt·R·A, Σ wt·A), so a pixel with no land cover — or a tile that is missing — pulls toward
 * "no land cover" rather than toward "land". getTile(z, x, y) → RGBA Uint8 (256² × 4) | null.
 */
export function landcoverSampler(z, getTile) {
    const n = 2 ** z, S = TILE_PX, W = n * S;
    const at = (gx, gy) => {
        if (gy < 0 || gy >= W) return [0, 0];
        const X = ((gx % W) + W) % W, tx = Math.floor(X / S), ty = Math.floor(gy / S);
        const d = getTile(z, tx, ty);
        if (!d) return [0, 0];
        const o = ((gy - ty * S) * S + (X - tx * S)) * 4;
        const c = d[o + 3] / 255;
        return [d[o] / 255 * c, c];
    };
    return (lat, lon) => {
        const t = tileXY(lat, lon, z);
        const fx = t.x * S - 0.5, fy = t.y * S - 0.5;
        const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
        const p = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
        const wts = [(1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
        let wc = 0, c = 0;
        for (let i = 0; i < 4; i++) { wc += wts[i] * p[i][0]; c += wts[i] * p[i][1]; }
        return wc + WC_NONE * (1 - c);                                 // = wcAlpha(wc / c, c)
    };
}
/**
 * The tree and permanent snow/ice fractions for the canopy BRDF (plan 4.4 slice 2,
 * js/earth-canopy-brdf.js): (lat, lon) → [tree, snow], bilinear between pixel centres on the
 * COVERAGE-PREMULTIPLIED fractions (Σ wt·B·A, Σ wt·G·A). Where WorldCover has no file the
 * fractions fall to 0 — i.e. Lambert, which is how the ground is lit without land cover.
 */
export function materialSampler(z, getTile) {
    const n = 2 ** z, S = TILE_PX, W = n * S;
    const at = (gx, gy) => {
        if (gy < 0 || gy >= W) return null;
        const X = ((gx % W) + W) % W, tx = Math.floor(X / S), ty = Math.floor(gy / S);
        const d = getTile(z, tx, ty);
        if (!d) return null;
        return [d, ((gy - ty * S) * S + (X - tx * S)) * 4];
    };
    return (lat, lon) => {
        const t = tileXY(lat, lon, z);
        const fx = t.x * S - 0.5, fy = t.y * S - 0.5;
        const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
        const p = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
        const wts = [(1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
        let tree = 0, snow = 0;
        for (let i = 0; i < 4; i++) {
            if (!p[i]) continue;
            const [d, o] = p[i], c = d[o + 3] / 255;
            tree += wts[i] * (d[o + 2] / 255) * c;
            snow += wts[i] * (d[o + 1] / 255) * c;
        }
        return [tree, snow];
    };
}
export const wcAlpha = (w, c) => w * c + WC_NONE * (1 - c);
export function wcAlphaWater(a, globalWater) {
    const t = Math.min(Math.max(a - 1, 0), 1);
    return Math.min(a, 1) * (1 - t) + globalWater * t;
}
export const WC_ALPHA_GLSL = /* glsl */`
float wcAlphaWater(float a, float globalWater) {
    float t = clamp(a - 1.0, 0.0, 1.0);
    return mix(min(a, 1.0), globalWater, t);
}
`;
