// js/exoplanet/history-worker.js — runs a planet's history off the main thread,
// and then draws its relief there too.
//
// A module Worker. It computes nothing of its own: it drives history.js's
// `runHistory` generator to the end, posts each progress step as it goes and
// then the history as LIGHT plain data (`toPlain(h, { light: true })` — the
// kernels that carry functions are rebuilt on the page by `fromPlain`, and
// the ~23 MB of plate snapshots and starting state STAY HERE). It keeps that
// full history and answers the page's relief requests with history.js's own
// `reliefAt` (plates at that instant under that instant's water), caching
// the expensive tectonic state per key exactly as the page would.
//
//   in:  { type: 'run', id, inputs, cfg }
//        { type: 'relief', id, seq, tMyr, gelM }      (id = the run it belongs to)
//   out: { type: 'progress', id, progress, label } … then
//        { type: 'done', id, plain, ms }  or  { type: 'error', id, message }
//        { type: 'relief', id, seq, key, plain, ms }  or  { type: 'relief-error', id, seq, message }

import { runHistory, toPlain, reliefAt, reliefToPlain } from './history.js';

let cur = null;   // { id, h, cache } — the one history this worker holds

self.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'run') return run(m);
    if (m.type === 'relief') return relief(m);
};

function run(m) {
    const t0 = performance.now();
    cur = null;
    try {
        const g = runHistory(m.inputs, m.cfg || {});
        let r, last = 0;
        while (!(r = g.next()).done) {
            const now = performance.now();
            if (now - last > 120) { last = now; self.postMessage({ type: 'progress', id: m.id, progress: r.value.progress, label: r.value.label }); }
        }
        cur = { id: m.id, h: r.value, cache: new Map() };
        // copied, not transferred: the worker keeps its own history to draw relief from
        self.postMessage({ type: 'done', id: m.id, plain: toPlain(r.value, { light: true }), ms: performance.now() - t0 });
    } catch (err) {
        self.postMessage({ type: 'error', id: m.id, message: String(err?.message || err) });
    }
}

function relief(m) {
    if (!cur || cur.id !== m.id || cur.h.kind !== 'rocky') {
        self.postMessage({ type: 'relief-error', id: m.id, seq: m.seq, message: 'no such history in this worker' });
        return;
    }
    const t0 = performance.now();
    try {
        const geo = reliefAt(cur.h, m.tMyr, m.gelM, cur.cache);
        // copied: the relief shares arrays with the cached tectonic state
        self.postMessage({ type: 'relief', id: m.id, seq: m.seq, key: geo.reliefKey, plain: reliefToPlain(geo), ms: performance.now() - t0 });
    } catch (err) {
        self.postMessage({ type: 'relief-error', id: m.id, seq: m.seq, message: String(err?.message || err) });
    }
}
