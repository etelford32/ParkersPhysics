// js/exoplanet/history-worker.js — runs a planet's history off the main thread,
// and then makes each frame of it there too.
//
// A module Worker. It computes nothing of its own: it drives history.js's
// `runHistory` generator to the end, posts each progress step as it goes and
// then the history as LIGHT plain data (`toPlain(h, { light: true })` — the
// kernels that carry functions are rebuilt on the page by `fromPlain`, and
// the ~23 MB of plate snapshots and starting state STAY HERE). It keeps that
// full history and answers the page's frame requests with history-frame.js's
// `frameBundle` — the planet assessed at that age (the climate solve), its
// relief (history.js `reliefAt`: plates at that instant under that instant's
// water) and the textures — caching the tectonic state and the last few
// reliefs per key exactly as the page would. The textures are TRANSFERRED.
//
//   in:  { type: 'run', id, inputs, cfg }
//        { type: 'frame', id, seq, tMyr, base }      (id = the run it belongs to)
//   out: { type: 'progress', id, progress, label } … then
//        { type: 'done', id, plain, ms }  or  { type: 'error', id, message }
//        { type: 'frame', id, seq, plain, ms }  or  { type: 'frame-error', id, seq, message }

import { runHistory, toPlain, reliefAt, reliefKey } from './history.js';
import { frameBundle, frameToPlain } from './history-frame.js';

let cur = null;   // { id, h, inputs, tect, reliefs } — the one history this worker holds

self.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'run') return run(m);
    if (m.type === 'frame') return frame(m);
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
        cur = { id: m.id, h: r.value, inputs: m.inputs, tect: new Map(), reliefs: new Map() };
        // copied, not transferred: the worker keeps its own history to draw relief from
        self.postMessage({ type: 'done', id: m.id, plain: toPlain(r.value, { light: true }), ms: performance.now() - t0 });
    } catch (err) {
        self.postMessage({ type: 'error', id: m.id, message: String(err?.message || err) });
    }
}

function frame(m) {
    if (!cur || cur.id !== m.id) {
        self.postMessage({ type: 'frame-error', id: m.id, seq: m.seq, message: 'no such history in this worker' });
        return;
    }
    const t0 = performance.now();
    try {
        const reliefFor = (tMyr, gelM) => {
            const k = reliefKey(cur.h, tMyr, gelM).key;
            let geo = cur.reliefs.get(k);
            if (!geo) {
                geo = reliefAt(cur.h, tMyr, gelM, cur.tect);
                cur.reliefs.set(k, geo);
                if (cur.reliefs.size > 6) cur.reliefs.delete(cur.reliefs.keys().next().value);
            }
            return geo;
        };
        const { plain, transfer } = frameToPlain(frameBundle(cur.h, m.tMyr, m.base, cur.inputs, reliefFor));
        // the textures are made fresh for every frame: handed over, not copied
        self.postMessage({ type: 'frame', id: m.id, seq: m.seq, plain, ms: performance.now() - t0 }, transfer);
    } catch (err) {
        self.postMessage({ type: 'frame-error', id: m.id, seq: m.seq, message: String(err?.message || err) });
    }
}
