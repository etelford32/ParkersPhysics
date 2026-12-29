/**
 * model.js — one flow model → every number the page prints about it (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * The ONE assembly: the fit script, the gate, the worker and the page call it.
 * predict() keys its answers by the ids in constraints.js.
 */
import { traceRaster, raster, shadowEdge, plasma, RG_MUAS, orbitMinutes } from './flow.js';
import { blur, ring, dips, moments } from './observables.js';
import { CONSTRAINTS } from './constraints.js';
import { angularMomentumPA } from './orbits.js';

export const NU = Object.freeze({ mm: 230e9, mm3: 86e9, sub: 345e9, nir: 2.99792458e14 / 2.2 });
/** The EHT's reconstructions have about this resolution; the ring is measured on a picture this sharp. */
export const RING_BLUR_MUAS = 15;
/** How the hole's spin points on the sky if it lies along the flares' orbit (GRAVITY 2023). The EHT ring gives no direction. */
export const SPIN_PA = angularMomentumPA(CONSTRAINTS.node.value);
export const INC = CONSTRAINTS.inc.value;

export function makeRasters(opt, { N = 56 } = {}) {
    return { near: traceRaster(opt, N, 40), wide: traceRaster({ ...opt, rmax: 110 }, N, 150), opt };
}

/** The density that gives the wanted flux at 230 GHz, everything else held. */
export function solveDensity(near, m, want = CONSTRAINTS.flux230.value) {
    let lo = Math.log(1e3), hi = Math.log(1e10), x = Math.log(m.n0 || 2e7), im;
    for (let k = 0; k < 40; k++) {
        im = raster(near, { ...m, n0: Math.exp(x) }, NU.mm);
        if (Math.abs(im.flux / want - 1) < 2e-4) break;
        if (im.flux > want) hi = x; else lo = x;
        let n = x - Math.log(im.flux / want) / 1.6; if (!(n > lo && n < hi)) n = (lo + hi) / 2; x = n;
    }
    return { n0: Math.exp(x), im };
}

/** Everything the telescopes measured, predicted. m.n0 is solved when absent. */
export function predict(R, m0, { nir = true } = {}) {
    const s = m0.n0 ? { n0: m0.n0, im: raster(R.near, m0, NU.mm) } : solveDensity(R.near, m0), m = { ...m0, n0: s.n0 };
    const im = s.im, r = ring(blur(im, RING_BLUR_MUAS)), d = dips(im), mo = moments(im), w = raster(R.wide, m, NU.mm3);
    const p = plasma(m, 4.5, 0);
    return {
        m, im,
        v: {
            flux230: im.flux, ringD: r.d, ringW: r.wd, ringA: r.A, nul: d.nul ?? NaN, longV: d.high, size230: mo.maj,
            flux86: w.flux, size86: moments(w).maj, nirCap: nir ? raster(R.near, m, NU.nir).flux * 1e3 : NaN,
            oneZoneN: p.ne, oneZoneT: p.Th,
        },
        extra: { depth: r.depth, dir: r.dir, sizeMin: mo.min, field: p.B },
    };
}

/** Numbers that need no gas at all. */
export function geometry(opt) {
    const e = shadowEdge(opt, 24); let A = 0;
    for (let k = 0; k < 24; k++) A += 0.5 * e.r[k] * e.r[(k + 1) % 24] * Math.sin(2 * Math.PI / 24);
    return { shadow: 2 * Math.sqrt(A / Math.PI) * RG_MUAS, spotPeriod: orbitMinutes(CONSTRAINTS.spotR.value, opt.a), edge: e };
}

/** Misfit used by the fit: 0 inside a published range, squared distance in half-ranges outside it. */
export function misfit(v) {
    let c = 0;
    for (const k of ['ringD', 'ringW', 'ringA', 'nul', 'longV', 'size230', 'flux86', 'size86', 'nirCap']) {
        const q = CONSTRAINTS[k], x = v[k], w = (q.hi - q.lo) / 2;
        if (!Number.isFinite(x)) { c += 25; continue; }
        c += q.value != null ? ((x - q.value) / w) ** 2 : x < q.lo ? ((q.lo - x) / w * 2) ** 2 : x > q.hi ? ((x - q.hi) / w * 2) ** 2 : 0;
    }
    // room for the turbulence the page adds on top, which makes the ring more lopsided
    c += Math.max(0, (v.ringA - 0.2) / 0.05) ** 2;
    // The ring alone cannot tell a thin, dense, cool disc from a thick, thin-aired, hot
    // one. The EHT's one-zone estimate can: held loosely, a factor of four costs 1.
    c += (Math.log(v.oneZoneT / 10) / Math.log(4)) ** 2 + (Math.log(v.oneZoneN / 1e6) / Math.log(4)) ** 2;
    return c;
}
