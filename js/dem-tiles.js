/**
 * dem-tiles.js — the ONE browser loader + cache of elevation tiles
 * ═══════════════════════════════════════════════════════════════════════════
 * EarthView's 3D terrain (js/earth-dem-inset.js → js/earth-terrain-patch.js)
 * and Climalytix's map (js/climalytix/map.js) read the SAME tiles: AWS Terrain
 * Tiles (Terrarium PNG) through OUR route, `/api/climalytix/dem?z&x&y`
 * (`demPath` in js/climalytix/terrain.js — the pure half: tile math, decode,
 * the bilinear sampler). Before this module each engine had its own loader,
 * each decoding every PNG on the MAIN THREAD (Image → canvas → getImageData),
 * and EarthView fetched straight from S3, so nothing it loaded was in the
 * browser cache Climalytix reads.
 *
 * What this module adds, and nothing else:
 *   · ONE URL per tile — the route's. The route answers `immutable` for a
 *     year, so a tile EarthView loaded opens instantly in Climalytix (and back)
 *     from the HTTP cache, and repeat visits cost nothing at the edge.
 *   · DECODE OFF THE MAIN THREAD — the bytes are fetched here (on the page, so
 *     test routes intercept them) and decoded in js/dem-tile-worker.js with
 *     colour management OFF (`premultiplyAlpha: 'none'`,
 *     `colorSpaceConversion: 'none'` — a colour-converted Terrarium pixel is a
 *     wrong height, not a wrong colour). No Worker/OffscreenCanvas ⇒ the same
 *     decode inline, still with createImageBitmap's async decode.
 *   · An LRU of decoded tiles (256² RGBA = 256 KB each), in-flight dedupe and
 *     a concurrency cap; NEWEST requests start first (a pan makes the tiles it
 *     just asked for more urgent than the ones it left behind).
 *   · A tile that fails is a HOLE (`state: 'err'`, data null) — never a guess,
 *     never retried in the same page life; `tileSampler` returns null there.
 *
 * The queue / cache / dedupe logic takes injected `fetchBytes` and `decode`,
 * so `node tests/dem-tiles.mjs` pins it with no DOM.
 */

import { demPath, tileSampler, TILE_PX } from './climalytix/terrain.js';
import { glo30Path } from './glo30.js';
import { wcPath } from './worldcover.js';

/**
 * TWO SOURCES, ONE STORE (2026-12): 'aws' — the Terrain Tiles through
 * /api/climalytix/dem (the default, and what Climalytix reads) — and 'glo30',
 * Copernicus GLO-30 through /api/elevation/glo30 (js/glo30.js), in the same
 * Terrarium encoding with ALPHA 0 for holes. A tile's key carries its source,
 * so the two never alias; the AWS key is unchanged (`z/x/y`).
 */
export const DEM_SOURCES = Object.freeze({ aws: demPath, glo30: glo30Path, wc: wcPath });
export const tileKey = (z, x, y, src = 'aws') => (src === 'aws' ? `${z}/${x}/${y}` : `${src}:${z}/${x}/${y}`);
const key = tileKey;

export class DemTileStore {
    /**
     * @param {object} [o]
     * @param {number} [o.capacity=192]     decoded tiles kept (≈ 48 MB)
     * @param {number} [o.concurrency=8]   fetches in flight
     * @param {(path:string)=>Promise<ArrayBuffer|null>} [o.fetchBytes]
     * @param {(buf:ArrayBuffer)=>Promise<Uint8ClampedArray|null>} [o.decode]
     */
    constructor({ capacity = 192, concurrency = 8, fetchBytes, decode } = {}) {
        this.capacity = capacity;
        this.concurrency = concurrency;
        this._fetch = fetchBytes || defaultFetchBytes;
        this._decode = decode || defaultDecode;
        this._map = new Map();       // key → entry, insertion order = LRU order
        this._queue = [];            // entries waiting to start (newest at the end)
        this._active = 0;
        this.stats = { requests: 0, hits: 0, fetched: 0, failed: 0, bytes: 0, decodeMs: 0, evicted: 0 };
    }

    /**
     * The live entry for a tile: { state: 'loading'|'ok'|'err', data }. Starts
     * the load on first ask. `onSettle(entry)` fires once when it settles (at
     * once, synchronously, if it already has).
     */
    entry(z, x, y, onSettle, src = 'aws') {
        if (!DEM_SOURCES[src]) throw new Error(`unknown elevation source ${src}`);
        const k = key(z, x, y, src);
        this.stats.requests++;
        let e = this._map.get(k);
        if (e) {
            this._map.delete(k); this._map.set(k, e);          // touch (LRU)
            if (e.state === 'loading') {
                if (onSettle) e.waiters.push(onSettle);
                // re-prioritise: a tile asked for again is wanted NOW
                const qi = this._queue.indexOf(e);
                if (qi >= 0 && qi !== this._queue.length - 1) { this._queue.splice(qi, 1); this._queue.push(e); }
            } else {
                this.stats.hits++;
                if (onSettle) onSettle(e);
            }
            return e;
        }
        e = { z, x, y, src, key: k, state: 'loading', data: null, waiters: onSettle ? [onSettle] : [] };
        this._map.set(k, e);
        this._queue.push(e);
        this._evict();
        this._pump();
        return e;
    }

    /** Promise of a tile's RGBA (null for a hole). */
    load(z, x, y, src = 'aws') {
        return new Promise((resolve) => this.entry(z, x, y, (e) => resolve(e.data), src));
    }

    /** Promise of every tile in a list ({z,x,y}); resolves to the count that loaded. */
    async loadAll(tiles, src = 'aws') {
        const got = await Promise.all(tiles.map((t) => this.load(t.z, t.x, t.y, t.src || src)));
        return got.filter(Boolean).length;
    }

    /** Decoded RGBA if the tile is loaded, else null — never starts a load. */
    peek(z, x, y, src = 'aws') {
        const e = this._map.get(key(z, x, y, src));
        return e && e.state === 'ok' ? e.data : null;
    }

    /** A height sampler (metres or null) over what is loaded at zoom z. */
    sampler(z, src = 'aws') {
        return tileSampler(z, (zz, x, y) => this.peek(zz, x, y, src));
    }

    /** Drop QUEUED (not yet started) loads whose key is not in `keep`. */
    retain(keep) {
        const ks = keep instanceof Set ? keep : new Set(keep);
        this._queue = this._queue.filter((e) => {
            if (ks.has(e.key)) return true;
            this._map.delete(e.key);
            for (const w of e.waiters) { e.state = 'err'; w(e); }
            return false;
        });
    }

    get size() { return this._map.size; }

    _evict() {
        if (this._map.size <= this.capacity) return;
        for (const [k, e] of this._map) {
            if (this._map.size <= this.capacity) break;
            if (e.state === 'loading') continue;               // never drop what someone waits on
            this._map.delete(k);
            this.stats.evicted++;
        }
    }

    _pump() {
        while (this._active < this.concurrency && this._queue.length) {
            const e = this._queue.pop();                         // newest first
            this._active++;
            this._run(e).finally(() => { this._active--; this._pump(); });
        }
    }

    async _run(e) {
        let data = null;
        try {
            const buf = await this._fetch(DEM_SOURCES[e.src || 'aws'](e));
            if (buf) {
                this.stats.bytes += buf.byteLength || 0;
                const t0 = now();
                data = await this._decode(buf);
                this.stats.decodeMs += now() - t0;
                if (!data || data.length !== TILE_PX * TILE_PX * 4) data = null;
            }
        } catch { data = null; }
        e.data = data;
        e.state = data ? 'ok' : 'err';
        if (data) this.stats.fetched++; else this.stats.failed++;
        const ws = e.waiters; e.waiters = [];
        for (const w of ws) { try { w(e); } catch { /* a consumer's bug is not the store's */ } }
        this._evict();
    }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

async function defaultFetchBytes(path) {
    const r = await fetch(path);
    if (!r.ok) return null;                                    // 404 = a hole in the pyramid
    return r.arrayBuffer();
}

// ── Decode: a Worker when the browser can, inline otherwise ─────────────────
const BITMAP_OPTS = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
let _worker = null, _workerDead = false, _seq = 0;
const _pending = new Map();

function workerOrNull() {
    if (_worker || _workerDead) return _worker;
    try {
        if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('no worker');
        _worker = new Worker(new URL('./dem-tile-worker.js', import.meta.url), { type: 'module' });
        _worker.onmessage = (ev) => {
            const { id, data } = ev.data || {};
            const p = _pending.get(id);
            if (!p) return;
            _pending.delete(id);
            p(data ? new Uint8ClampedArray(data) : null);
        };
        _worker.onerror = () => {
            _workerDead = true; _worker = null;
            for (const [, p] of _pending) p(undefined);        // undefined ⇒ retry inline
            _pending.clear();
        };
    } catch { _workerDead = true; _worker = null; }
    return _worker;
}

async function decodeInline(buf) {
    const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }), BITMAP_OPTS);
    const w = bmp.width, h = bmp.height;
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h)
        : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(bmp, 0, 0);
    bmp.close?.();
    return w === TILE_PX && h === TILE_PX ? cx.getImageData(0, 0, w, h).data : null;
}

async function defaultDecode(buf) {
    const w = workerOrNull();
    if (w) {
        const copy = buf.slice(0);                              // keep the caller's buffer intact
        const got = await new Promise((resolve) => {
            const id = ++_seq;
            _pending.set(id, resolve);
            w.postMessage({ id, buf: copy }, [copy]);
        });
        if (got !== undefined) return got;
    }
    return decodeInline(buf);
}

/** The page's one store (both engines on one page share it; tests reset it). */
export function getDemTileStore() {
    const g = globalThis;
    if (!g.__demTiles) g.__demTiles = new DemTileStore();
    return g.__demTiles;
}
