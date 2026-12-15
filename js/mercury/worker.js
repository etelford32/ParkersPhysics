/**
 * mercury/worker.js — runs the heavy passes off the main thread:
 *   'map'        the field-line tracing (~150 ms per map on a laptop);
 *   'thermal'    the heat-flow field, 120 regolith columns over a solar day,
 *                and the depth profiles under the hot and warm poles (~1 s;
 *                once per page load — it depends on nothing the reader can
 *                change);
 *   'terminator' the two fine lander columns at the current terminator
 *                (~0.15 s, per orbit position).
 * The page falls back to computing each inline when no module Worker is
 * available (and says so in its status line).
 */
import { computeMap } from './model.js';
import { computeThermalField, terminatorCrossings, depthProfiles } from './thermal.js';

self.onmessage = (ev) => {
    const { id, kind = 'map', req } = ev.data;
    try {
        if (kind === 'map') {
            const map = computeMap(req);
            const transfer = [map.kind.buffer, map.flux.buffer, ...map.lines.map(l => l.pts.buffer), ...map.lines.filter(l => l.B).map(l => l.B.buffer)];
            self.postMessage({ id, map }, transfer);
        } else if (kind === 'thermal') {
            const field = computeThermalField(req || {});
            const depth = { hot: depthProfiles(0, 0), warm: depthProfiles(0, 90) };
            self.postMessage({ id, field, depth }, [field.Ts.buffer, field.lonSSu.buffer]);
        } else if (kind === 'terminator') {
            self.postMessage({ id, term: terminatorCrossings(req.M) });
        }
    } catch (err) {
        self.postMessage({ id, error: String(err && err.message || err) });
    }
};
