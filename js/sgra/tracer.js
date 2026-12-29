/**
 * tracer.js — a small pool of workers that builds lens maps, rough first.
 * No Worker (or a failed load) ⇒ the same jobs in slices on the page.
 */
import { joinMap, mapSpec } from './lens-map.js';

export function createTracer({ size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) } = {}) {
    let mode = 'worker', seq = 0, inline = null; const wait = new Map(), pool = [], edges = new Map();
    const fall = () => { if (mode === 'page') return; mode = 'page'; pool.forEach((w) => w.terminate()); pool.length = 0; for (const [, j] of wait) runInline(j); };
    const runInline = async (j) => { inline ||= import('./worker.js'); const { handle } = await inline; await new Promise((r) => setTimeout(r, 8)); if (!wait.has(j.id)) return; wait.delete(j.id); try { j.ok(handle(j.msg)); } catch (e) { j.no(e); } };
    if (typeof Worker === 'undefined') mode = 'page'; else for (let k = 0; k < size; k++) {
        const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); w.load = 0; pool.push(w); w.onerror = fall;
        w.onmessage = ({ data }) => { const j = wait.get(data.id); w.load--; if (!j) return; wait.delete(data.id); if (data.error) j.no(new Error(data.error)); else j.ok(data.r); };
    }
    /** The light curve keeps its own worker (the last one) so it never holds up the picture. */
    const post = (msg, lane) => new Promise((ok, no) => {
        const id = ++seq, j = { id, msg: { ...msg, id }, ok, no }; wait.set(id, j); if (mode === 'page') return runInline(j);
        const w = lane != null ? pool.at(-1) : pool.reduce((a, b) => (b.load < a.load ? b : a)); w.load++; w.postMessage(j.msg);
    });
    let turn = 0;
    return {
        get mode() { return mode; }, size: pool.length || 1,
        curve: (opt, m, times) => post({ type: 'curve', opt, m, times }, 0),
        expose: (opt, m, nu, wide) => post({ type: 'expose', opt, m, nu, wide }),
        predict: (opt, m) => post({ type: 'predict', opt, m }, 0),
        /** Calls onMap(map, stage) twice, rough then fine; a newer request silences an older one. */
        async build({ opt, m, nu, smax = 4.2, fine = {} }, onMap) {
            const my = ++turn, key = JSON.stringify(opt); if (!edges.has(key)) edges.set(key, (await post({ type: 'edge', opt })).edge); const edge = edges.get(key);
            for (const [stage, o] of [['rough', { nIn: 14, nOut: 38, nPsi: 48, K: 8 }], ['fine', fine]]) {
                if (my !== turn) return; const spec = mapSpec({ ...o, smax }), n = mode === 'page' ? 14 : pool.length * (stage === 'fine' ? 4 : 1), jobs = [];
                for (let k = 0; k < n; k++) { const c0 = Math.floor(spec.nPsi * k / n), c1 = Math.floor(spec.nPsi * (k + 1) / n); if (c1 > c0) jobs.push(post({ type: 'map', opt, m, nu, spec, edge, c0, c1 })); }
                const parts = await Promise.all(jobs); if (my !== turn) return; onMap(joinMap(parts, spec, edge, opt), stage);
            }
        },
    };
}
