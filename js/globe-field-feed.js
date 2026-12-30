/**
 * globe-field-feed.js — which whole-globe fields the page needs now, and loading them.
 *
 * The page says WHAT it draws (`setNeeds`) and WHEN (`setTime`); the feed loads the two leads that
 * bracket the clock for those variables only, in a worker, and announces each arrival with
 * `onData`. `pair(v)` answers what is on hand for the clock, or null — the caller then draws its
 * 5° frame. Nothing is drawn for a time the run does not cover, and a lead that failed is not
 * replaced by its neighbour.
 *
 * While the clock is being moved quickly the half-resolution files are asked for (a third of the
 * size) and the full ones once it rests. `res: '0p50'` (phones, software renderers) never asks for
 * the full ones.
 */
import { VARS, bracketAt, isMissing, sampleBlend, sourceLine, HOUR } from './globe-field.js';

const INDEX_EVERY_MS = 20 * 60_000, RETRY_MS = 60_000, REST_MS = 500, MAX_FLIGHT = 4, KEEP = 26;

export class GlobeFieldFeed {
    constructor({ res = '0p25', onData = () => {}, worker = true } = {}) {
        this.res = res; this.onData = onData; this.index = null; this.down = null;
        this.needs = new Set(); this.t = NaN; this.dir = 1; this._movedAt = -1e9;
        this._have = new Map(); this._flight = new Map(); this._failed = new Map(); this._indexAt = 0; this._n = 0;
        this._useWorker = worker && typeof Worker !== 'undefined';
        this._wait = new Map();
    }
    setNeeds(vars) {
        const next = new Set(vars);
        if (next.size === this.needs.size && [...next].every((v) => this.needs.has(v))) return;
        this.needs = next; this._pump();
    }
    /** The clock. `live` = it runs at wall speed, so a small step is not "moving". */
    setTime(t) {
        if (!Number.isFinite(t)) return;
        const d = t - this.t;
        if (Number.isFinite(d) && Math.abs(d) > 5 * 60_000) { this.dir = Math.sign(d); this._movedAt = performance.now(); }
        this.t = t; this._pump();
    }
    get moving() { return performance.now() - this._movedAt < REST_MS; }

    /** { A, B, f, res } for a variable at the clock, or null. */
    pair(v, t = this.t) {
        const b = bracketAt(this.index, t, VARS[v]);
        if (!b) return null;
        for (const res of this.res === '0p25' ? ['0p25', '0p50'] : ['0p50']) {
            const A = this._get(v, b.a, res), B = this._get(v, b.b, res);
            if (A && B) return { A: A.field, B: B.field, a: A, b: B, f: b.f, res };
        }
        return null;
    }
    /** Value at a point in the stored unit, or null. */
    sample(v, lat, lon, t = this.t) {
        const p = this.pair(v, t); if (!p) return null;
        const x = sampleBlend(p, lat, lon); return Number.isFinite(x) ? x : null;
    }
    /** The blended 360 × 180 lattice of a variable, or null. */
    lattice(v, t = this.t) {
        const p = this.pair(v, t); if (!p) return null;
        const A = p.a.lattice, B = p.b.lattice, f = p.f;
        if (f === 0) return A;
        const out = new Float32Array(A.length);
        for (let k = 0; k < A.length; k++) out[k] = A[k] + (B[k] - A[k]) * f;
        return out;
    }
    /** What the page may say about its forecast fields. */
    status() {
        const drawn = [...this.needs].filter((v) => this.pair(v)), covers = !!bracketAt(this.index, this.t, 'inst');
        return { down: this.down, run: this.index?.run ?? null, freshness: this.index?.freshness ?? null, covers, needs: [...this.needs], drawn,
                 loading: this._flight.size > 0, res: this.pair(drawn[0])?.res ?? null,
                 line: drawn.length ? sourceLine(this.index, this.t, this.pair(drawn[0]).res) : null };
    }

    _get(v, lead, res) {
        const k = `${v}|${lead}|${res}`, h = this._have.get(k);
        if (h) { this._have.delete(k); this._have.set(k, h); }
        return h ?? null;
    }
    _wanted() {
        const out = [], quick = this.res === '0p25' && this.moving ? '0p50' : this.res;
        const add = (v, lead, res) => { if (!isMissing(this.index, v, lead) && !out.some((o) => o.v === v && o.lead === lead && o.res === res)) out.push({ v, lead, res }); };
        for (const v of this.needs) { const b = bracketAt(this.index, this.t, VARS[v]); if (b) { add(v, b.a, quick); add(v, b.b, quick); } }
        // One step on in the direction the clock is moving, so crossing a lead finds it loaded.
        if (this.moving) for (const v of this.needs) { const b = bracketAt(this.index, this.t + this.dir * 3 * HOUR, VARS[v]); if (b) add(v, this.dir > 0 ? b.b : b.a, quick); }
        return out;
    }
    async _loadIndex() {
        if (this._indexing || performance.now() - this._indexAt < (this.index ? INDEX_EVERY_MS : RETRY_MS) && this._indexAt) return;
        this._indexing = true; this._indexAt = performance.now() || 1;
        try {
            const r = await fetch('/api/climalytix/globe', { signal: AbortSignal.timeout(20_000) });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const j = await r.json();
            if (!j.vars || j.freshness === 'expired') throw new Error(j.reasons?.[0] ?? 'expired');
            if (this.index?.runMs !== j.runMs) { this._have.clear(); this._failed.clear(); }
            this.index = j; this.down = null;
        } catch (e) { this.down = String(e?.message ?? e); if (!this.index) this.index = null; }
        this._indexing = false; this.onData(null); this._pump();
    }
    _pump() {
        if (!this.needs.size || (typeof document !== 'undefined' && document.hidden)) return;
        this._loadIndex();
        if (!this.index) return;
        const now = performance.now();
        for (const w of this._wanted()) {
            if (this._flight.size >= MAX_FLIGHT) break;
            const k = `${w.v}|${w.lead}|${w.res}`;
            if (this._have.has(k) || this._flight.has(k) || now - (this._failed.get(k) ?? -1e9) < RETRY_MS) continue;
            const run = this.index.runMs;
            this._flight.set(k, true);
            this._prepare(w).then((p) => {
                if (this.index?.runMs !== run) return;
                this._have.set(k, p);
                while (this._have.size > KEEP) { const [old, x] = this._have.entries().next().value; this._have.delete(old); x.dispose?.(); }
                this.onData(w.v);
            }, (e) => { this._failed.set(k, performance.now()); console.warn(`[globe-field] ${w.v} +${w.lead} h: ${e.message}`); })
                .finally(() => { this._flight.delete(k); this._pump(); });
        }
        clearTimeout(this._rest);
        if (this.moving) this._rest = setTimeout(() => this._pump(), REST_MS + 50);
    }
    async _prepare({ v, lead, res }) {
        if (this._useWorker) {
            try { return await this._viaWorker({ v, lead, res }); } catch (e) { if (!e.noWorker) throw e; this._useWorker = false; }
        }
        return (await import('./globe-field-load.js')).prepare(this.index, v, lead, res);
    }
    _viaWorker(job) {
        if (!this._w) {
            const fail = () => { const e = new Error('worker'); e.noWorker = true; for (const { no } of this._wait.values()) no(e); this._wait.clear(); this._w = null; };
            try { this._w = new Worker(new URL('./globe-field-worker.js', import.meta.url), { type: 'module' }); } catch { const e = new Error('worker'); e.noWorker = true; return Promise.reject(e); }
            this._w.onerror = fail;
            this._w.onmessage = ({ data }) => { const j = this._wait.get(data.id); this._wait.delete(data.id); if (j) data.ok ? j.yes(data.p) : j.no(new Error(data.error)); };
        }
        return new Promise((yes, no) => { const id = ++this._n; this._wait.set(id, { yes, no }); this._w.postMessage({ id, index: this.index, ...job }); });
    }
}
