/**
 * mercury/worker.js — runs the field-line tracing off the main thread.
 * ~150 ms per map on a laptop; the page falls back to computing it inline
 * when no module Worker is available (and says so in its status line).
 */
import { computeMap } from './model.js';

self.onmessage = (ev) => {
    const { id, req } = ev.data;
    try {
        const map = computeMap(req);
        const transfer = [map.kind.buffer, map.flux.buffer, ...map.lines.map(l => l.pts.buffer)];
        self.postMessage({ id, map }, transfer);
    } catch (err) {
        self.postMessage({ id, error: String(err && err.message || err) });
    }
};
