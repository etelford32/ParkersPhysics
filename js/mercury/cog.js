/**
 * js/mercury/cog.js — read tiles of the USGS MESSENGER cloud-optimised GeoTIFFs (PURE).
 *
 * MERCURY_MESSENGER_PLAN.md M2. Two files, both classic little-endian TIFF, both TILED
 * and LZW-compressed with no predictor (measured 2026-12-21 on the bucket
 * asc-pds-services.s3.us-west-2.amazonaws.com):
 *   - the USGS global DEM v2 COG, int16 metres, 512² tiles, 6 overviews;
 *   - the MDIS LOI mosaic, uint8, 256² tiles, no overviews.
 * The reader needs only a `fetchRange(start, end) → Uint8Array` (bytes, inclusive end). It
 * reads the header once, the tile tables in 4 KB BLOCKS as they are needed (the LOI's tables
 * are 518 KB — no cold start reads them whole), and coalesces neighbouring tiles into one
 * range (the LOI's tiles are contiguous row by row; the DEM's are 8 bytes apart — GDAL's
 * per-tile leader/trailer).
 *
 * A wrong height is worse than no height: anything this reader does not understand THROWS.
 * Gated by tests/mercury-tiles.mjs on REAL bytes from both files (fixtures written by
 * scripts/build-mercury-tile-fixtures.py) against a SECOND, independent read of the same
 * pixels from the uncompressed files.
 */

export const HEADER_BYTES = 16384;
export const TABLE_BLOCK = 1024;          // tile-table entries per block (4 KB of LONGs)
export const COALESCE_GAP = 16384;        // merge ranges closer than this…
export const COALESCE_MAX = 4 << 20;      // …up to this many bytes per request

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 6: 1, 7: 1, 8: 2, 9: 4, 11: 4, 12: 8, 16: 8 };
const TAG = { W: 256, H: 257, BITS: 258, COMP: 259, SPP: 277, PRED: 317, TW: 322, TH: 323,
    OFFS: 324, COUNTS: 325, FMT: 339, SCALE: 33550, TIE: 33922, GEOKEYS: 34735, NODATA: 42113 };

/** Thrown when a value lies outside the bytes given; `at` / `len` say what to fetch. */
export class NeedBytes extends Error {
    constructor(at, len) { super(`header region too short: need ${len} bytes at ${at}`); this.at = at; this.len = len; }
}

/**
 * Parse the IFD chain of a classic little-endian TIFF. `bytes` is the file's start, `extra` any
 * further pieces [{ at, bytes }]. Values are read wherever a piece holds them; one that no piece
 * holds throws NeedBytes (the MDIS LOI file keeps its georeference AFTER its 518 KB tile tables).
 * The TILE TABLES are returned as references ({at, count, type}) so they can be read in blocks.
 */
export function parseTiff(bytes, extra = []) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8[0] !== 0x49 || u8[1] !== 0x49 || dv.getUint16(2, true) !== 42) throw new Error('not a little-endian classic TIFF');
    const pieces = [{ at: 0, bytes: u8 }, ...extra];
    const read = (type, count, at) => {
        const size = TYPE_SIZE[type], len = size * count;
        const pc = pieces.find((p) => at >= p.at && at + len <= p.at + p.bytes.length);
        if (!pc) throw new NeedBytes(at, len);
        const pv = new DataView(pc.bytes.buffer, pc.bytes.byteOffset, pc.bytes.byteLength);
        const out = [];
        for (let i = 0; i < count; i++) {
            const o = at - pc.at + i * size;
            out.push(type === 3 ? pv.getUint16(o, true) : type === 4 ? pv.getUint32(o, true)
                : type === 8 ? pv.getInt16(o, true) : type === 12 ? pv.getFloat64(o, true)
                : type === 11 ? pv.getFloat32(o, true) : pc.bytes[o]);
        }
        return out;
    };
    const levels = [];
    let ifd = dv.getUint32(4, true);
    while (ifd) {
        if (ifd + 2 > u8.byteLength) throw new NeedBytes(ifd, 2);
        const n = dv.getUint16(ifd, true), tags = {};
        if (ifd + 2 + 12 * n + 4 > u8.byteLength) throw new NeedBytes(ifd, 2 + 12 * n + 4);
        for (let i = 0; i < n; i++) {
            const e = ifd + 2 + 12 * i;
            const tag = dv.getUint16(e, true), type = dv.getUint16(e + 2, true), count = dv.getUint32(e + 4, true);
            if (!TYPE_SIZE[type]) continue;
            const inline = count * TYPE_SIZE[type] <= 4;
            const at = inline ? e + 8 : dv.getUint32(e + 8, true);
            if (tag === TAG.OFFS || tag === TAG.COUNTS) { tags[tag] = { at, count, type, inline }; continue; }
            tags[tag] = type === 2 ? String.fromCharCode(...read(1, count, at)).replace(/\0+$/, '') : read(type, count, at);
        }
        const lv = {
            width: tags[TAG.W][0], height: tags[TAG.H][0],
            tileW: tags[TAG.TW]?.[0], tileH: tags[TAG.TH]?.[0],
            bits: tags[TAG.BITS]?.[0], spp: tags[TAG.SPP]?.[0] ?? 1,
            compression: tags[TAG.COMP]?.[0], predictor: tags[TAG.PRED]?.[0] ?? 1,
            format: tags[TAG.FMT]?.[0] ?? 1, offsets: tags[TAG.OFFS], counts: tags[TAG.COUNTS], tags,
        };
        if (!lv.tileW || !lv.offsets || !lv.counts) throw new Error('not a tiled TIFF');
        if (lv.spp !== 1) throw new Error('one sample per pixel expected');
        if (lv.compression !== 5 && lv.compression !== 1) throw new Error(`compression ${lv.compression} not supported`);
        if (lv.predictor !== 1) throw new Error(`predictor ${lv.predictor} not supported`);
        if (!((lv.bits === 16 && lv.format === 2) || (lv.bits === 8 && lv.format === 1))) {
            throw new Error(`samples ${lv.bits}-bit format ${lv.format} not supported`);
        }
        lv.kind = lv.bits === 16 ? 'int16' : 'uint8';
        lv.tilesAcross = Math.ceil(lv.width / lv.tileW);
        lv.tilesDown = Math.ceil(lv.height / lv.tileH);
        if (lv.offsets.count !== lv.tilesAcross * lv.tilesDown) throw new Error('tile table size');
        levels.push(lv);
        ifd = dv.getUint32(ifd + 2 + 12 * n, true);
    }
    const t0 = levels[0].tags;
    const scale = t0[TAG.SCALE], tie = t0[TAG.TIE];
    if (!scale || !tie) throw new Error('no georeference');
    const nodataTxt = t0[TAG.NODATA];
    return { levels, scale, tie, nodata: nodataTxt != null && nodataTxt !== '' ? Number(nodataTxt) : null };
}

/**
 * The geographic frame of the file, from ITS OWN georeference (never from its name): degrees
 * per pixel and the west / north edges. A projected (metres) equirectangular file is turned
 * into degrees on the sphere of radius `radiusM` (the USGS files' own 2439.4 km).
 */
export function geoFrame(tiff, radiusM = 2439400) {
    const { scale, tie, levels } = tiff;
    if (tie[0] !== 0 || tie[1] !== 0) throw new Error('tie point not at pixel (0,0)');
    const projected = Math.abs(scale[0]) > 1;         // metres per pixel, not degrees
    const k = projected ? 180 / (Math.PI * radiusM) : 1;
    const f = { dLon: scale[0] * k, dLat: scale[1] * k, west: tie[3] * k, north: tie[4] * k };
    // Every file this module reads is GLOBAL: 360° across from 180° W, 180° down from 90° N.
    const w0 = levels[0].width;
    if (Math.abs(f.west + 180) > 1e-6 || Math.abs(f.north - 90) > 1e-6
        || Math.abs(f.dLon * w0 - 360) > 1e-6 || Math.abs(f.dLat * levels[0].height - 180) > 1e-6) {
        throw new Error('not a global grid from 180° W, 90° N');
    }
    return { ...f, ppd: 1 / f.dLon, projected };
}

/**
 * TIFF LZW (MSB-first codes, 9–12 bits, the "early change" width switch). Writes at most
 * `outLen` bytes; a truncated stream decodes as far as it goes (`decoded` says how far).
 */
export function lzwDecode(src, outLen) {
    const out = new Uint8Array(outLen);
    const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), first = new Uint8Array(4096);
    const len = new Uint16Array(4096);
    for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; first[i] = i; len[i] = 1; }
    let next = 258, nbits = 9, bitPos = 0, op = 0, prev = -1;
    const total = src.length * 8;
    const put = (code) => {
        const l = len[code];
        let c = code;
        for (let k = l - 1; k >= 0; k--) { if (op + k < outLen) out[op + k] = suffix[c]; c = prefix[c]; }
        op += l;
    };
    while (bitPos + nbits <= total && op < outLen) {
        const b = bitPos >> 3;
        const chunk = (src[b] << 16) | ((b + 1 < src.length ? src[b + 1] : 0) << 8) | (b + 2 < src.length ? src[b + 2] : 0);
        const code = (chunk >>> (24 - (bitPos & 7) - nbits)) & ((1 << nbits) - 1);
        bitPos += nbits;
        if (code === 256) { next = 258; nbits = 9; prev = -1; continue; }
        if (code === 257) break;
        if (prev === -1) {
            if (code > 255) throw new Error('LZW: first code after a clear is not a literal');
            put(code);
        } else if (code < next) {
            put(code);
            if (next < 4096) { prefix[next] = prev; suffix[next] = first[code]; first[next] = first[prev]; len[next] = len[prev] + 1; next++; }
        } else if (code === next && next < 4096) {
            prefix[next] = prev; suffix[next] = first[prev]; first[next] = first[prev]; len[next] = len[prev] + 1; next++;
            put(code);
        } else throw new Error('LZW: code out of range');
        prev = code;
        const n = next + 1;
        nbits = n >= 2048 ? 12 : n >= 1024 ? 11 : n >= 512 ? 10 : 9;
    }
    return { bytes: out, decoded: Math.min(op, outLen) };
}

/** Decode one stored tile into a typed array (row-major, tileW × tileH). */
export function decodeTile(raw, lv) {
    const n = lv.tileW * lv.tileH * (lv.bits / 8);
    let bytes;
    if (lv.compression === 5) {
        const r = lzwDecode(raw, n);
        if (r.decoded < n) throw new Error(`LZW tile short: ${r.decoded} of ${n} bytes`);
        bytes = r.bytes;
    } else {
        if (raw.length < n) throw new Error('uncompressed tile short');
        bytes = raw.slice(0, n);
    }
    if (lv.kind === 'uint8') return bytes;
    const v = new Int16Array(lv.tileW * lv.tileH), dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < v.length; i++) v[i] = dv.getInt16(2 * i, true);
    return v;
}

/** Merge sorted byte ranges [{start, end, ...}] that lie within `gap` of each other. */
export function coalesce(ranges, gap = COALESCE_GAP, maxBytes = COALESCE_MAX) {
    const s = ranges.slice().sort((a, b) => a.start - b.start);
    const out = [];
    for (const r of s) {
        const last = out[out.length - 1];
        if (last && r.start - last.end - 1 <= gap && Math.max(last.end, r.end) - last.start + 1 <= maxBytes) {
            last.end = Math.max(last.end, r.end); last.parts.push(r);
        } else out.push({ start: r.start, end: r.end, parts: [r] });
    }
    return out;
}

/**
 * One COG. `fetchRange(start, end)` resolves to the bytes (inclusive end) or throws.
 * Header and table blocks are cached for the reader's life; decoded tiles in a small LRU.
 */
export class CogReader {
    constructor({ fetchRange, headerBytes = HEADER_BYTES, maxTiles = 96, global = true }) {
        this._fetch = fetchRange;
        this._global = global;          // false: a projected file that is NOT a global grid (the polar mosaics)
        this._headerBytes = headerBytes;
        this._tiff = null;
        this._blocks = new Map();
        this._tiles = new Map();
        this.maxTiles = maxTiles;
        this.stats = { requests: 0, bytes: 0, tiles: 0 };
    }

    async _get(start, end) {
        this.stats.requests++;
        const b = await this._fetch(start, end);
        if (!b || b.length !== end - start + 1) throw new Error(`range ${start}-${end}: ${b ? b.length : 0} bytes`);
        this.stats.bytes += b.length;
        return b;
    }

    open() {
        if (!this._tiff) {
            this._tiff = (async () => {
                const h = await this._get(0, this._headerBytes - 1);
                const extra = [];
                let t = null;
                for (let tries = 0; !t; tries++) {
                    try { t = parseTiff(h, extra); } catch (e) {
                        if (!(e instanceof NeedBytes) || tries >= 8) throw e;
                        const len = Math.max(e.len, 4096);
                        extra.push({ at: e.at, bytes: await this._get(e.at, e.at + len - 1) });
                    }
                }
                t.header = h;
                t.frame = this._global ? geoFrame(t) : null;
                return t;
            })();
            this._tiff.catch(() => { this._tiff = null; });   // a failed open is retried next time
        }
        return this._tiff;
    }

    /** Tile-table entries [offset, count] for tile k of level li. */
    async entry(li, k) {
        const t = await this.open(), lv = t.levels[li];
        const read = async (ref) => {
            if (ref.inline) throw new Error('single-tile table not supported');
            const size = TYPE_SIZE[ref.type];
            const blk = Math.floor(k / TABLE_BLOCK);
            const n = Math.min(TABLE_BLOCK, ref.count - blk * TABLE_BLOCK);
            const at = ref.at + blk * TABLE_BLOCK * size;
            const key = `${at}`;
            if (!this._blocks.has(key)) {
                const p = (at + n * size <= t.header.length)
                    ? Promise.resolve(t.header.subarray(at, at + n * size))
                    : this._get(at, at + n * size - 1);
                this._blocks.set(key, p);
                p.catch(() => this._blocks.delete(key));
            }
            const b = await this._blocks.get(key);
            const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
            const i = (k - blk * TABLE_BLOCK) * size;
            return size === 4 ? dv.getUint32(i, true) : Number(dv.getBigUint64(i, true));
        };
        return [await read(lv.offsets), await read(lv.counts)];
    }

    /** Decoded tiles of level li: Map k → typed array. Neighbouring tiles share one request. */
    async tiles(li, ks) {
        const t = await this.open(), lv = t.levels[li];
        const out = new Map(), want = [];
        for (const k of new Set(ks)) {
            const key = `${li}:${k}`, hit = this._tiles.get(key);
            if (hit) { this._tiles.delete(key); this._tiles.set(key, hit); out.set(k, hit); }
            else want.push(k);
        }
        const ent = await Promise.all(want.map((k) => this.entry(li, k)));
        const ranges = [];
        want.forEach((k, i) => {
            const [o, n] = ent[i];
            if (!n) out.set(k, null);                       // a tile the file does not store
            else ranges.push({ k, start: o, end: o + n - 1 });
        });
        await Promise.all(coalesce(ranges).map(async (g) => {
            const b = await this._get(g.start, g.end);
            for (const r of g.parts) {
                const d = decodeTile(b.subarray(r.start - g.start, r.end - g.start + 1), lv);
                this.stats.tiles++;
                out.set(r.k, d);
                this._tiles.set(`${li}:${r.k}`, d);
            }
        }));
        while (this._tiles.size > this.maxTiles) this._tiles.delete(this._tiles.keys().next().value);
        return out;
    }
}
