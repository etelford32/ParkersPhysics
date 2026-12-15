/**
 * Runs dust-column.js and dust-zonal.js off the page's main thread (a run
 * takes a second to a few seconds). Column runs post back only the time
 * series the page draws; zonal runs post their plain data (dust-zonal.js
 * `zonalData`), which the page reads through `zonalAccessors`.
 */
import { runColumn } from './dust-column.js';
import { runZonal, zonalData } from './dust-zonal.js';
self.onmessage = (e) => {
    const { id, opts, kind = 'column' } = e.data;
    try {
        if (kind === 'zonal') { self.postMessage({ id, ok: true, r: zonalData(runZonal(opts)) }); return; }
        const r = runColumn(opts);
        self.postMessage({ id, ok: true, r: { t: r.t, light: r.light, tau: r.tau, centroidKm: r.centroidKm, darkEndS: r.darkEndS, clearS: r.clearS, halfMassS: r.halfMassS, peakDT: r.peakDT } });
    } catch (err) { self.postMessage({ id, ok: false, error: String(err?.message ?? err) }); }
};
