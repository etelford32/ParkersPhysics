/**
 * mercury/worker.js — runs the heavy passes off the main thread:
 *   'map'        the field-line tracing (~150 ms per map on a laptop);
 *   'thermal'    the heat-flow field, 120 regolith columns over a solar day,
 *                and the depth profiles under the hot and warm poles (~1 s;
 *                once per page load — it depends on nothing the reader can
 *                change);
 *   'terminator' the two fine lander columns at the current terminator
 *                (~0.15 s, per orbit position);
 *   'dem'        keep MESSENGER's DEM here (sent once, after it loads);
 *   'shadow'     the horizon toward the Sun at every DEM node (shadow.js, ~1 s; again only once
 *                the Sun has moved by half the grid's margin), half floats for the GPU;
 *   'winshadow'  the same over the close-up window's finer heights (plan M2), the global DEM
 *                beyond it;
 *   'sitethermal' two regolith columns at one site over a solar day — level ground and the
 *                site's tilted, shadowed facet (slope-thermal.js, plan M4; ~0.1 s);
 *   'landing'    the landing-site screen (landing.js, plan M6): prepared once from the DEM and
 *                the heat-flow field (~0.6 s), then re-judged per change of limits (~70 ms).
 * The page falls back to computing each inline when no module Worker is
 * available (and says so in its status line).
 */
import { computeMap } from './model.js';
import { computeThermalField, terminatorCrossings, depthProfiles } from './thermal.js';
import { shadowHorizonGrid, horizonHalfFloats, windowHorizonGrid } from './shadow.js';
import { toHalf } from '../earth-terrain-detail.js';
import { siteThermal } from './slope-thermal.js';
import { landingRun } from './landing.js';

let dem = null;
const landingState = {};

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
        } else if (kind === 'dem') {
            dem = req; self.postMessage({ id, ok: true });
        } else if (kind === 'shadow') {
            if (!dem) throw new Error('no DEM in the worker');
            const t0 = performance.now(), r = shadowHorizonGrid(dem, req.lonSSDeg);
            const half = horizonHalfFloats(r.H, toHalf);
            self.postMessage({ id, half, lonSSDeg: req.lonSSDeg, stats: r.stats, ms: performance.now() - t0 }, [half.buffer]);
        } else if (kind === 'winshadow') {
            if (!dem) throw new Error('no DEM in the worker');
            const t0 = performance.now(), r = windowHorizonGrid(req.win, dem, req.lonSSDeg, { stride: req.stride });
            const half = horizonHalfFloats(r.H, toHalf);
            self.postMessage({ id, half, nx: r.nx, ny: r.ny, lonSSDeg: req.lonSSDeg, stats: r.stats, ms: performance.now() - t0 }, [half.buffer]);
        } else if (kind === 'sitethermal') {
            const t0 = performance.now(), r = siteThermal(req.lat, req.lon, req.opts);
            self.postMessage({ id, r, ms: performance.now() - t0 });
        } else if (kind === 'landing') {
            if (!dem) throw new Error('no DEM in the worker');
            const out = landingRun(landingState, dem, req);
            self.postMessage({ id, ...out });
        } else if (kind === 'terminator') {
            self.postMessage({ id, term: terminatorCrossings(req.M) });
        }
    } catch (err) {
        self.postMessage({ id, error: String(err && err.message || err) });
    }
};
