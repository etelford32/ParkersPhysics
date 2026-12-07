// js/exoplanet/history-worker.js — runs a planet's history off the main thread.
//
// A module Worker. It computes nothing of its own: it drives history.js's
// `runHistory` generator to the end, posts each progress step as it goes and
// then the history as plain data (`toPlain` drops the kernels that carry
// functions; the page rebuilds them with `fromPlain` from the same inputs).
//
//   in:  { type: 'run', id, inputs, cfg }
//   out: { type: 'progress', id, progress, label } … then
//        { type: 'done', id, plain, ms }  or  { type: 'error', id, message }

import { runHistory, toPlain, transferList } from './history.js';

self.onmessage = e => {
    const m = e.data || {};
    if (m.type !== 'run') return;
    const t0 = performance.now();
    try {
        const g = runHistory(m.inputs, m.cfg || {});
        let r, last = 0;
        while (!(r = g.next()).done) {
            const now = performance.now();
            if (now - last > 120) { last = now; self.postMessage({ type: 'progress', id: m.id, progress: r.value.progress, label: r.value.label }); }
        }
        const plain = toPlain(r.value);
        self.postMessage({ type: 'done', id: m.id, plain, ms: performance.now() - t0 }, transferList(plain));
    } catch (err) {
        self.postMessage({ type: 'error', id: m.id, message: String(err?.message || err) });
    }
};
