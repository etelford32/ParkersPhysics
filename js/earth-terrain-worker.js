/**
 * earth-terrain-worker.js — the terrain rings' light and drainage passes, off the main thread.
 *
 * EarthView's 3D terrain draws up to eight nested rings (js/earth-terrain-lod.js); each needs a
 * slope + cast-shadow pass (~25 ms at 256 cells, twice for a ring with a finer ring inside it) and
 * a drainage pass (~50 ms). Eight of them on the main thread is a visible stutter every time
 * the Sun moves or the camera re-snaps a ring, so they run here. It computes nothing of its own:
 * it calls the same PURE kernels the page used to call inline (js/earth-terrain-light.js,
 * js/earth-drainage.js) and returns their arrays. js/earth-terrain-patch.js runs the very same
 * functions inline when a Worker cannot be made, so the two paths cannot disagree.
 */
import { lightAttributes, externalHorizon, skyViewRings, detailHorizon } from './earth-terrain-light.js';
import { drainageNetwork, cellAreaKm2 } from './earth-drainage.js';
import { parentInflow, holeFor } from './earth-terrain-lod.js';
import { detailTexture } from './earth-terrain-detail.js';

/** One job → its result and the buffers to transfer. Shared with the inline fallback. */
export function runTerrainJob(job) {
    if (job.kind === 'light') {
        const r = lightAttributes(job.h, job.w, job.box, job.sun);
        // The outside terrain's horizon over the hole (plan 4.2) — and its 0/1 shadow, derived
        // from it exactly as externalShadow does, for the per-vertex A/B.
        let ext = null, extH = null;
        if (job.hole) {
            extH = externalHorizon(job.h, job.w, job.box, job.sun, job.hole).horizon;
            ext = new Float32Array(extH.length);
            if (r.sun.altitudeDeg > 0) for (let q = 0; q < ext.length; q++) if (extH[q] > r.sun.altitudeDeg) ext[q] = 1;
        }
        return {
            result: { grad: r.grad, shadow: r.shadow, horizon: r.horizon, ext, extH, sun: r.sun, night: r.night, shaded: r.shaded, lit: r.lit, withSlope: r.withSlope },
            transfer: [r.grad.buffer, r.shadow.buffer, r.horizon.buffer, ...(ext ? [ext.buffer, extH.buffer] : [])],
        };
    }
    if (job.kind === 'drain') {
        const r = drainageNetwork(job.h, job.w, job.box, { inflow: job.inflow });
        return { result: r, transfer: r.acc ? [r.acc.buffer, r.downstream.buffer] : [] };
    }
    // ALL RINGS IN ONE JOB (coarsest first): one round trip per pass instead of one per ring —
    // a reply waits for the page's next idle moment, and on a slow frame that wait, not the
    // arithmetic, was the cost (measured: ~10 s for a light pass on a software renderer).
    if (job.kind === 'lightRings') {
        const out = [], transfer = [];
        for (const r of job.rings) {
            const one = runTerrainJob({ kind: 'light', h: r.h, w: r.w, box: r.box, sun: job.sun, hole: r.hole });
            out.push(one.result); transfer.push(...one.transfer);
        }
        return { result: { rings: out }, transfer };
    }
    // THE FINEST RINGS' SHADOW ON THEIR DETAIL GRID (plan 4.2 slice 3): ~0.9 s a ring at a low
    // Sun, so it runs on its own worker after the vertex light pass, never inside it.
    if (job.kind === 'fineShadow') {
        const out = job.rings.map((r) => detailHorizon(r.h, r.w, r.box, job.sun).horizon);
        return { result: { rings: out }, transfer: out.map((h) => h.buffer) };
    }
    // THE SKY-VIEW FACTOR (plan 4.2): coarse → fine, each ring taking its parent's horizon.
    if (job.kind === 'skyRings') {
        const res = skyViewRings(job.rings);
        return { result: res, transfer: res.rings.map((r) => r.view.buffer) };
    }
    if (job.kind === 'drainRings') {
        // Each ring is handed the water its parent (the ring before it in the list) routes in.
        const out = [], transfer = [];
        for (let i = 0; i < job.rings.length; i++) {
            const r = job.rings[i], up = i > 0 ? job.rings[i - 1] : null, upRes = i > 0 ? out[i - 1] : null;
            const inflow = up && upRes?.acc && holeFor(up.plan, r.plan) ? parentInflow(upRes, up.plan, r.plan, cellAreaKm2(r.box)) : null;
            const res = drainageNetwork(r.h, r.w, r.box, { inflow });
            out.push(res);
        }
        for (const res of out) if (res.acc) transfer.push(res.acc.buffer, res.downstream.buffer);
        return { result: { rings: out }, transfer };
    }
    // THE PER-RING DETAIL SLOPE (js/earth-terrain-detail.js): sample the ring's own tiles on a
    // grid twice as fine as its mesh (~90 ms for 513² — measured — too much for the page's
    // thread), take Climalytix's slope on it, pack it as half floats.
    if (job.kind === 'detail') {
        const r = detailTexture(job.box, job.tiles);
        return { result: r, transfer: [r.tex.buffer, r.h.buffer, r.w.buffer, ...(r.mat ? [r.mat.buffer] : [])] };
    }
    throw new Error(`unknown terrain job ${job.kind}`);
}

if (typeof self !== 'undefined' && typeof window === 'undefined' && typeof self.postMessage === 'function') {
    self.onmessage = (ev) => {
        const { id, job } = ev.data;
        const t0 = performance.now();
        try {
            const { result, transfer } = runTerrainJob(job);
            result.ms = performance.now() - t0;
            self.postMessage({ id, result }, transfer);
        } catch (e) {
            self.postMessage({ id, error: String(e?.message || e) });
        }
    };
}
