/**
 * glo30.js — Copernicus GLO-30 elevation, read straight from its cloud-optimised GeoTIFFs
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE (no fetch, no DOM, no node:zlib): byte ranges and inflate are INJECTED,
 * so the route (api/elevation/glo30.js) and `node tests/glo30.mjs` run the same
 * code. It turns the public Copernicus DEM GLO-30 (ESA / Airbus WorldDEM, from
 * the TanDEM-X radar mission, 1″ ≈ 30 m) into the SAME Terrarium tiles every
 * elevation consumer already reads (js/climalytix/terrain.js `tileSampler`), so
 * the tile store, the sampler and EarthView's 3D terrain need no second path.
 *
 * THE SOURCE (measured 2026-12-11 on copernicus-dem-30m.s3.amazonaws.com):
 *   · one file per 1° square, `Copernicus_DSM_COG_10_{N|S}ll_00_{E|W}lll_00_DEM`;
 *     a square with no land has NO FILE (S3 answers 404) — that is the ocean,
 *     and some withheld countries; we never invent either;
 *   · float32, DEFLATE, PREDICTOR 3 (floating point: per-row byte planes, most
 *     significant first, then byte differencing — undone by `unpredictFloat`),
 *     1024² tiles, a full-resolution image + 2×, 4×, 8× overviews;
 *   · width depends on latitude (3600 below 50°, fewer columns poleward), so
 *     everything below reads the file's OWN width and pixel scale;
 *   · the geokeys say RasterPixelIsPoint and the tiepoint is (lon0, lat0 + 1):
 *     pixel (0, 0)'s CENTRE is the square's north-west corner. Read as
 *     PixelIsArea (the corner of a pixel) every height lands 15 m south-east
 *     of where it belongs — the gate's negative control. Nothing is assumed:
 *     `parseCog` reads the tiepoint, the scale and the raster type.
 *
 * A height between pixel centres is bilinear in the source's own grid; a
 * stencil pixel past a file's edge is taken from the neighbouring file's
 * nearest pixel (exact inside a latitude band, where neighbours share the
 * grid); a pixel in a square with no file is a HOLE, and a hole is null —
 * never 0, never a guess. In a Terrarium tile a hole is ALPHA 0
 * (`tileSampler` returns null there; AWS tiles are opaque, so nothing changes
 * for them).
 */

import { TILE_PX, terrariumEncode, tileLatLon } from './climalytix/terrain.js';

export const GLO30_HOST = 'https://copernicus-dem-30m.s3.amazonaws.com';
export const GLO30_MIN_Z = 8;            // "close-up": EarthView's terrain plans z8 from ~100 km down (measured)
export const GLO30_MAX_Z = 12;           // = the tile store's DEM_MAX_Z
export const GLO30_ATTRIBUTION =
    'Copernicus DEM GLO-30 — produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved';
export const HEADER_BYTES = 16384;       // the IFDs and their arrays sit in the file's first ~1.3 KB

const TAG = { W: 256, H: 257, BITS: 258, COMP: 259, SPP: 277, PRED: 317, TW: 322, TH: 323, OFFS: 324, COUNTS: 325, FMT: 339,
    SCALE: 33550, TIE: 33922, GEOKEYS: 34735, NODATA: 42113 };
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 11: 4, 12: 8, 16: 8 };

/** The file name for the 1° square whose south-west corner is (lat0, lon0). */
export function glo30Name(lat0, lon0) {
    const ns = lat0 >= 0 ? 'N' : 'S', ew = lon0 >= 0 ? 'E' : 'W';
    return `Copernicus_DSM_COG_10_${ns}${String(Math.abs(lat0)).padStart(2, '0')}_00_${ew}${String(Math.abs(lon0)).padStart(3, '0')}_00_DEM`;
}

export function glo30Url(lat0, lon0) {
    const n = glo30Name(lat0, lon0);
    return `${GLO30_HOST}/${n}/${n}.tif`;
}

const wrapLon0 = (lon0) => ((lon0 + 180) % 360 + 360) % 360 - 180;

/**
 * Parse a classic little-endian TIFF's IFD chain. `bytes` must hold the
 * header region (HEADER_BYTES is plenty for GLO-30). Returns the levels
 * (full resolution first) with their tile tables and raw tags. Throws on a
 * file that is not tiled or not DEFLATE — never guesses.
 */
export function parseTiffIfds(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8[0] !== 0x49 || u8[1] !== 0x49 || dv.getUint16(2, true) !== 42) throw new Error('not a little-endian classic TIFF');
    const read = (type, count, at) => {
        const out = [];
        for (let i = 0; i < count; i++) {
            const o = at + i * TYPE_SIZE[type];
            if (o + TYPE_SIZE[type] > u8.byteLength) throw new Error('header region too short');
            out.push(type === 3 ? dv.getUint16(o, true) : type === 4 ? dv.getUint32(o, true)
                : type === 12 ? dv.getFloat64(o, true) : type === 11 ? dv.getFloat32(o, true) : u8[o]);
        }
        return out;
    };
    const levels = [];
    let ifd = dv.getUint32(4, true);
    while (ifd) {
        const n = dv.getUint16(ifd, true), tags = {};
        for (let i = 0; i < n; i++) {
            const e = ifd + 2 + 12 * i;
            const tag = dv.getUint16(e, true), type = dv.getUint16(e + 2, true), count = dv.getUint32(e + 4, true);
            if (!TYPE_SIZE[type]) continue;
            const at = count * TYPE_SIZE[type] <= 4 ? e + 8 : dv.getUint32(e + 8, true);
            tags[tag] = type === 2 ? String.fromCharCode(...read(1, count, at)).replace(/\0+$/, '') : read(type, count, at);
        }
        const lv = {
            width: tags[TAG.W][0], height: tags[TAG.H][0],
            tileW: tags[TAG.TW]?.[0], tileH: tags[TAG.TH]?.[0],
            bits: tags[TAG.BITS]?.[0], compression: tags[TAG.COMP]?.[0], predictor: tags[TAG.PRED]?.[0] ?? 1,
            format: tags[TAG.FMT]?.[0] ?? 1, spp: tags[TAG.SPP]?.[0] ?? 1,
            offsets: tags[TAG.OFFS], counts: tags[TAG.COUNTS], tags,
        };
        if (!lv.tileW || !lv.offsets || !lv.counts) throw new Error('not a tiled TIFF');
        if (lv.compression !== 8 && lv.compression !== 32946) throw new Error(`compression ${lv.compression} not supported`);
        lv.tilesAcross = Math.ceil(lv.width / lv.tileW);
        lv.tilesDown = Math.ceil(lv.height / lv.tileH);
        levels.push(lv);
        ifd = dv.getUint32(ifd + 2 + 12 * n, true);
    }
    if (!levels.length) throw new Error('no images');
    return levels;
}

/**
 * Parse a GLO-30 COG: the IFD chain (`parseTiffIfds`, shared with the
 * Sentinel-2 reader in js/s2-mosaic.js), then the float32 checks and the
 * geographic georeference. Throws on anything this reader does not
 * understand — a wrong height is worse than no height.
 */
export function parseCog(bytes) {
    const levels = parseTiffIfds(bytes);
    for (const lv of levels) {
        if (lv.bits !== 32 || lv.format !== 3) throw new Error('expected float32 samples');
        if (lv.predictor !== 1 && lv.predictor !== 3) throw new Error(`predictor ${lv.predictor} not supported`);
    }
    const t0 = levels[0].tags;
    const scale = t0[TAG.SCALE], tie = t0[TAG.TIE], keys = t0[TAG.GEOKEYS];
    if (!scale || !tie) throw new Error('no georeference');
    let rasterType = 1;                                      // GeoTIFF default: PixelIsArea
    if (keys) for (let k = 4; k + 3 < keys.length; k += 4) if (keys[k] === 1025) rasterType = keys[k + 3];
    const nodataTxt = t0[TAG.NODATA];
    const nodata = nodataTxt != null && nodataTxt !== '' ? Number(nodataTxt) : null;
    // The geographic position of pixel (0,0)'s CENTRE, and the full-res spacing.
    const half = rasterType === 2 ? 0 : 0.5;
    const geo = {
        rasterType, nodata,
        lonC0: tie[3] + (half - tie[0]) * scale[0],
        latC0: tie[4] - (half - tie[1]) * scale[1],
        dLon: scale[0], dLat: scale[1],
    };
    for (const lv of levels) {
        lv.dLon = geo.dLon * levels[0].width / lv.width;
        lv.dLat = geo.dLat * levels[0].height / lv.height;
        // an overview pixel k covers full-res pixels [k·f, (k+1)·f): its centre
        // sits (f − 1)/2 full-res pixels further on.
        lv.lonC0 = geo.lonC0 + (lv.dLon - geo.dLon) / 2;
        lv.latC0 = geo.latC0 - (lv.dLat - geo.dLat) / 2;
    }
    return { levels, geo };
}

/**
 * Undo TIFF predictor 3 in place on one inflated tile and return its floats
 * (row-major, tileW × tileH). Each row is `bps` byte PLANES, most significant
 * first, stored as byte-wise differences along the row.
 */
export function unpredictFloat(raw, tileW, tileH) {
    const bps = 4, rowLen = tileW * bps;
    const out = new Float32Array(tileW * tileH);
    const tmp = new Uint8Array(4), f = new Float32Array(tmp.buffer);
    const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    for (let r = 0; r < tileH; r++) {
        const o = r * rowLen;
        for (let k = 1; k < rowLen; k++) raw[o + k] = (raw[o + k] + raw[o + k - 1]) & 255;
        for (let c = 0; c < tileW; c++) {
            for (let b = 0; b < bps; b++) {
                const v = raw[o + b * tileW + c];           // plane b = byte b, most significant first
                tmp[le ? bps - 1 - b : b] = v;
            }
            out[r * tileW + c] = f[0];
        }
    }
    return out;
}

/** Plain little-endian float32 tile (predictor 1). */
export function floatsLE(raw, tileW, tileH) {
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const out = new Float32Array(tileW * tileH);
    for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(4 * i, true);
    return out;
}

/** Decode one compressed tile's bytes (already inflated) for a level. */
export function decodeTile(inflated, lv) {
    if (inflated.length < lv.tileW * lv.tileH * 4) throw new Error('short tile');
    return lv.predictor === 3 ? unpredictFloat(inflated, lv.tileW, lv.tileH) : floatsLE(inflated, lv.tileW, lv.tileH);
}

/**
 * The coarsest level whose ground spacing is no coarser than `needM` metres
 * at latitude `lat` (so an output pixel never sees less detail than it can
 * show). Spacing is the larger of the N–S and E–W pixel sizes.
 */
export function chooseLevel(levels, needM, lat) {
    const M = 111_320, c = Math.cos(lat * Math.PI / 180);
    let best = 0;
    for (let k = 0; k < levels.length; k++) {
        const s = Math.max(levels[k].dLat * M, levels[k].dLon * M * c);
        if (s <= needM * 1.0001) best = k;
    }
    return best;
}

/** Ground size (m) of one output pixel of Web-Mercator tile (z, ·, y). */
export function mercPixelM(z, lat) {
    return 2 * Math.PI * 6_378_137 * Math.cos(lat * Math.PI / 180) / (TILE_PX * 2 ** z);
}

/**
 * The reader: headers and decoded tiles cached, I/O injected.
 *   fetchRange(url, start, endInclusive) → Promise<Uint8Array|null>  (null = no such file)
 *   inflate(Uint8Array) → Uint8Array | Promise<Uint8Array>
 * A fetch that THROWS is an upstream failure, not a hole; it propagates.
 */
export class Glo30Reader {
    constructor({ fetchRange, inflate, maxTiles = 24 } = {}) {
        this._fetch = fetchRange;
        this._inflate = inflate;
        this._heads = new Map();     // "lat0,lon0" → Promise<{levels, geo} | null>
        this._tiles = new Map();     // "lat0,lon0,k,t" → Float32Array (LRU)
        this.maxTiles = maxTiles;
        this.stats = { headers: 0, missing: 0, tiles: 0, bytes: 0 };
    }

    head(lat0, lon0) {
        lon0 = wrapLon0(lon0);
        const k = `${lat0},${lon0}`;
        if (!this._heads.has(k)) {
            this._heads.set(k, (async () => {
                const b = await this._fetch(glo30Url(lat0, lon0), 0, HEADER_BYTES - 1);
                if (!b) { this.stats.missing++; return null; }
                this.stats.headers++; this.stats.bytes += b.length;
                const cog = parseCog(b);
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
        if (!n) { d = new Float32Array(lv.tileW * lv.tileH).fill(NaN); }
        else {
            const b = await this._fetch(glo30Url(cog.lat0, cog.lon0), off, off + n - 1);
            if (!b) throw new Error('tile range vanished');
            this.stats.tiles++; this.stats.bytes += b.length;
            d = decodeTile(await this._inflate(b), lv);
        }
        this._tiles.set(key, d);
        while (this._tiles.size > this.maxTiles) this._tiles.delete(this._tiles.keys().next().value);
        return d;
    }

    /**
     * Render Terrarium RGBA for Web-Mercator tile (z, x, y). Resolves to
     * { rgba, valid, holes, level, files, missing } — `valid` 0 means every
     * pixel lies in a square with no file.
     */
    async renderTile(z, x, y) {
        const S = TILE_PX;
        const nw = tileLatLon(x, y, z), se = tileLatLon(x + 1, y + 1, z);
        const midLat = (nw.lat + se.lat) / 2;
        // Every square the tile (plus a one-pixel margin) touches.
        const squares = [];
        for (let la = Math.floor(se.lat - 0.01); la <= Math.floor(nw.lat + 0.01); la++)
            for (let lo = Math.floor(nw.lon - 0.01); lo <= Math.floor(se.lon + 0.01); lo++)
                if (la >= -90 && la < 90) squares.push([la, lo]);
        const heads = new Map();
        await Promise.all(squares.map(async ([la, lo]) => heads.set(`${la},${wrapLon0(lo)}`, await this.head(la, lo))));
        const anyHead = [...heads.values()].find(Boolean);
        if (!anyHead) return { rgba: null, valid: 0, holes: S * S, level: null, files: 0, missing: squares.length };
        const k = chooseLevel(anyHead.levels, mercPixelM(z, midLat), midLat);

        // Pass 1: the source pixels each output pixel needs, and their tiles.
        const centres = new Float64Array(S * S * 2);
        for (let r = 0; r < S; r++) for (let c = 0; c < S; c++) {
            const p = tileLatLon(x + (c + 0.5) / S, y + (r + 0.5) / S, z);
            centres[2 * (r * S + c)] = p.lat; centres[2 * (r * S + c) + 1] = p.lon;
        }
        const needed = new Map();
        const px = new SourcePixels(heads, k);
        for (let i = 0; i < S * S; i++) px.stencil(centres[2 * i], centres[2 * i + 1], (cog, t) => needed.set(`${cog.lat0},${cog.lon0},${t}`, [cog, t]));
        const tiles = new Map();
        await Promise.all([...needed.values()].map(async ([cog, t]) => tiles.set(`${cog.lat0},${cog.lon0},${t}`, await this.tile(cog, k, t))));
        px.tiles = tiles;

        // Pass 2: bilinear heights → Terrarium; holes are alpha 0.
        const rgba = new Uint8Array(S * S * 4);
        let valid = 0;
        for (let i = 0; i < S * S; i++) {
            const h = px.bilinear(centres[2 * i], centres[2 * i + 1]);
            if (h == null) continue;
            const [R, G, B] = terrariumEncode(h);
            rgba[4 * i] = R; rgba[4 * i + 1] = G; rgba[4 * i + 2] = B; rgba[4 * i + 3] = 255;
            valid++;
        }
        return { rgba, valid, holes: S * S - valid, level: k, files: [...heads.values()].filter(Boolean).length,
            missing: [...heads.values()].filter((h) => !h).length };
    }
}

/**
 * Source-pixel addressing across files at one level: the four stencil pixels
 * of a point, each resolved to (file, tile, index) — a pixel off a file's edge
 * is the neighbouring file's nearest pixel to that pixel's centre.
 */
export class SourcePixels {
    constructor(heads, k) { this.heads = heads; this.k = k; this.tiles = null; }

    /**
     * The file that OWNS (lat, lon): the one whose own pixel grid places the
     * point within half a pixel of its extent. Decided from each file's
     * georeference, not from a floor() — under PixelIsPoint a file's top row
     * sits ON its northern degree line, so floor(lat) names the wrong file
     * for the last half-pixel below every integer latitude.
     */
    _cogAt(lat, lon) {
        const fl = Math.floor(lat), fo = Math.floor(lon);
        for (let la = fl - 1; la <= fl + 1; la++) for (let lo = fo - 1; lo <= fo + 1; lo++) {
            const cog = this.heads.get(`${la},${wrapLon0(lo)}`);
            if (!cog) continue;
            const { fi, fj, lv } = this._frac(cog, lat, lon);
            if (fi >= -0.5 && fi < lv.height - 0.5 && fj >= -0.5 && fj < lv.width - 0.5) return cog;
        }
        return null;
    }

    /** Fractional pixel position of (lat, lon) in `cog` at this level. */
    _frac(cog, lat, lon) {
        const lv = cog.levels[this.k];
        let dl = lon - lv.lonC0;
        if (dl > 180) dl -= 360; else if (dl < -180) dl += 360;
        return { fj: dl / lv.dLon, fi: (lv.latC0 - lat) / lv.dLat, lv };
    }

    /** (cog, tile index, index in tile) of pixel (i, j) of `cog`, crossing into neighbours. */
    _pixel(cog, i, j) {
        const lv = cog.levels[this.k];
        if (i < 0 || j < 0 || i >= lv.height || j >= lv.width) {
            const lat = lv.latC0 - i * lv.dLat, lon = lv.lonC0 + j * lv.dLon;
            const n = this._cogAt(lat, lon);
            if (!n || n === cog) return null;
            const f = this._frac(n, lat, lon);
            const ii = Math.round(f.fi), jj = Math.round(f.fj);
            const nl = n.levels[this.k];
            if (ii < 0 || jj < 0 || ii >= nl.height || jj >= nl.width) return null;
            return this._pixel(n, ii, jj);
        }
        const tr = Math.floor(i / lv.tileH), tc = Math.floor(j / lv.tileW);
        return { cog, t: tr * lv.tilesAcross + tc, o: (i - tr * lv.tileH) * lv.tileW + (j - tc * lv.tileW) };
    }

    _stencil(lat, lon) {
        const cog = this._cogAt(lat, lon);
        if (!cog) return null;
        const { fi, fj } = this._frac(cog, lat, lon);
        const i0 = Math.floor(fi), j0 = Math.floor(fj);
        return { ai: fi - i0, aj: fj - j0, p: [this._pixel(cog, i0, j0), this._pixel(cog, i0, j0 + 1),
            this._pixel(cog, i0 + 1, j0), this._pixel(cog, i0 + 1, j0 + 1)] };
    }

    stencil(lat, lon, need) {
        const s = this._stencil(lat, lon);
        if (s) for (const p of s.p) if (p) need(p.cog, p.t);
    }

    value(p) {
        if (!p) return null;
        const d = this.tiles.get(`${p.cog.lat0},${p.cog.lon0},${p.t}`);
        const v = d ? d[p.o] : NaN;
        const nd = p.cog.geo.nodata;
        return Number.isFinite(v) && !(nd != null && v === nd) ? v : null;
    }

    bilinear(lat, lon) {
        const s = this._stencil(lat, lon);
        if (!s) return null;
        const [a, b, c, d] = s.p.map((p) => this.value(p));
        if (a == null || b == null || c == null || d == null) return null;
        return (a * (1 - s.aj) + b * s.aj) * (1 - s.ai) + (c * (1 - s.aj) + d * s.aj) * s.ai;
    }
}

// ── PNG (RGBA, 8-bit, filter 0) with an injected zlib deflate ───────────────
const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
})();
export function crc32(bytes, crc = 0xffffffff) {
    for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    return crc;
}

export function encodePng(rgba, w, h, deflate, { paeth = false, rgbIfOpaque = false } = {}) {
    // Options (off by default, so every existing caller's bytes are unchanged):
    //  · rgbIfOpaque — a tile with no transparent pixel is written as RGB (¼ smaller);
    //  · paeth — PNG filter 4 on every row (photographs compress ~30 % better).
    let ch = 4;
    if (rgbIfOpaque) {
        let opaque = true;
        for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
        if (opaque) ch = 3;
    }
    const stride = w * ch;
    const px = ch === 4 ? rgba : (() => {
        const o = new Uint8Array(w * h * 3);
        for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { o[j] = rgba[i]; o[j + 1] = rgba[i + 1]; o[j + 2] = rgba[i + 2]; }
        return o;
    })();
    const raw = new Uint8Array(h * (stride + 1));
    for (let r = 0; r < h; r++) {
        const o = r * (stride + 1), cur = px.subarray(r * stride, (r + 1) * stride);
        if (!paeth) { raw.set(cur, o + 1); continue; }
        raw[o] = 4;
        const prev = r ? px.subarray((r - 1) * stride, r * stride) : null;
        for (let i = 0; i < stride; i++) {
            const a = i >= ch ? cur[i - ch] : 0, b = prev ? prev[i] : 0, c = prev && i >= ch ? prev[i - ch] : 0;
            const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
            const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            raw[o + 1 + i] = (cur[i] - pred) & 255;
        }
    }
    const idat = deflate(raw);
    const chunk = (type, data) => {
        const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
        dv.setUint32(0, data.length);
        for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
        out.set(data, 8);
        dv.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
        return out;
    };
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = ch === 4 ? 6 : 2;
    const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
    const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
}

/** Validate a client's z/x/y for this source (null = fine, else a reason). */
export function parseGlo30Tile(q) {
    const z = Number(q.z), x = Number(q.x), y = Number(q.y);
    if (![z, x, y].every(Number.isInteger)) return { error: 'z, x and y must be integers' };
    if (z < GLO30_MIN_Z || z > GLO30_MAX_Z) return { error: `z must be ${GLO30_MIN_Z}–${GLO30_MAX_Z}` };
    const n = 2 ** z;
    if (x < 0 || y < 0 || x >= n || y >= n) return { error: 'x/y outside the zoom level' };
    return { z, x, y };
}

export const glo30Path = ({ z, x, y }) => `/api/elevation/glo30?z=${z}&x=${x}&y=${y}`;
