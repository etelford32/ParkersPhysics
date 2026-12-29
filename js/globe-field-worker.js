/** globe-field-worker.js — download, unpack and prepare one whole-globe field off the main thread (js/globe-field-feed.js). */
import { prepare } from './globe-field-load.js';
self.onmessage = async ({ data: { id, index, v, lead, res } }) => {
    try {
        const p = await prepare(index, v, lead, res);
        self.postMessage({ id, ok: true, p }, [p.field.q.buffer, p.half.buffer, p.lattice.buffer]);
    } catch (e) { self.postMessage({ id, ok: false, error: String(e?.message ?? e) }); }
};
