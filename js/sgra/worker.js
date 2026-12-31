/**
 * worker.js — traces light round Sagittarius A* off the main thread.
 * Messages in:  {id, type: 'edge', opt} · {id, type: 'map', opt, m, nu, spec, edge, c0, c1}
 *               {id, type: 'expose', opt, m, nu, wide} (brightness against tilt, for the 3D view)
 *               {id, type: 'curve', opt, m, times: [s since 1970]} · {id, type: 'predict', opt, m}
 * All of it is lens-map.js / variability.js; this file holds no physics.
 */
import { shadowEdge, traceRaster, raster, TG_S } from './flow.js';
import * as L from './lens-map.js';
import { GasField } from './variability.js';
import { NU, makeRasters, predict, geometry } from './model.js';

let C = null; // the coarse map and field the light curve is summed on, for one flow model
function curveKit(opt, m) {
    const key = JSON.stringify([opt, m]); if (C?.key === key) return C;
    const map = L.buildMap(opt, m, NU.mm, L.mapSpec({ nIn: 14, nOut: 40, nPsi: 44, K: 9 })), { nRow, nPsi } = map.spec, w = [];
    for (let j = 0; j < nRow; j++) for (let c = 0; c < nPsi; c++) w.push(L.cellArea(map, j, c));
    const G = new GasField(opt), sum = (g) => { let q = 0, i = 0; for (let j = 0; j < nRow; j++) for (let c = 0; c < nPsi; c++) q += w[i++] * L.sumSlots(map, j, c, g); return q; };
    return (C = { key, G, sum, still: sum() });
}
export function handle(d) {
    if (d.type === 'edge') return { edge: shadowEdge(d.opt, L.GRID.nEdge) };
    if (d.type === 'map') return L.traceColumns(d.opt, d.m, d.nu, d.spec, d.edge, d.c0, d.c1);
    if (d.type === 'expose') return L.TILTS.map((inc) => { const I = [...raster(traceRaster({ ...d.opt, inc, rmax: d.wide ? 110 : 60 }, 36, d.wide ? 130 : 40), d.m, d.nu).I].sort((a, b) => b - a); return I[Math.floor(I.length * 0.006)]; });
    if (d.type === 'curve') { const k = curveKit(d.opt, d.m), g = (lr, ph, z) => k.G.glow(lr, ph, z); return { times: d.times, ratio: d.times.map((t) => { k.G.at(t / TG_S); return k.sum(g) / k.still; }) }; }
    if (d.type === 'predict') { const p = predict(makeRasters(d.opt), d.m), g = geometry(d.opt); return { v: { ...p.v, shadow: g.shadow, spotPeriod: g.spotPeriod } }; }
    throw new Error(`unknown job ${d.type}`);
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = (e) => {
    try { const r = handle(e.data); self.postMessage({ id: e.data.id, r }, [r.rays?.buffer, r.high?.buffer, r.eq?.buffer].filter(Boolean)); } catch (x) { self.postMessage({ id: e.data.id, error: String(x) }); }
};
