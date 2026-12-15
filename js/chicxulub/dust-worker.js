/**
 * Runs dust-column.js off the page's main thread (the lofting cases take a
 * second or two each). Posts back only the time series the page draws.
 */
import { runColumn } from './dust-column.js';
self.onmessage = (e) => {
    const { id, opts } = e.data;
    try {
        const r = runColumn(opts);
        self.postMessage({ id, ok: true, r: { t: r.t, light: r.light, tau: r.tau, centroidKm: r.centroidKm, darkEndS: r.darkEndS, clearS: r.clearS, halfMassS: r.halfMassS, peakDT: r.peakDT } });
    } catch (err) { self.postMessage({ id, ok: false, error: String(err?.message ?? err) }); }
};
