/**
 * gravity-depth.js — the satellite instrument: depth predicted from the sea surface's gravity, and
 * SCORED against ship soundings it never saw (SEA_FLOOR_EARTH_PLAN.md S3). PURE.
 *
 * WHAT IT DOES. Over each site window (data/seafloor/<id>.grav.bin.gz: 2′ cells of SRTM15+ depth,
 * Sandwell & Smith V34.1 free-air gravity, its error, and how many of each cell's 15″ cells a ship
 * measured) it follows the classical recipe in the spirit of Smith & Sandwell (1994):
 *   1. LINEAR GRAVITY OF TOPOGRAPHY (Parker's series to first order): a topography h(k) at mean depth
 *      d̄ makes, at the sea surface, Δg(k) = 2πGΔρ e^(−k d̄) h(k)  (k angular wavenumber). Upward
 *      continuation e^(−k d̄) is why the satellites cannot see small things deep down.
 *   2. INVERT IN A BAND: h_band = IFFT[ T(k)·H(k)·Δg(k) ] with T = Z/(Z² + ε) — downward continuation
 *      with a Wiener damping whose cutoff wavelength λ_c is CHOSEN BY THE SOUNDINGS (the candidate with
 *      the lowest misfit on the training cells) — and H a high-pass keeping λ < ~160 km.
 *   3. THE LONG WAVELENGTHS COME FROM THE SOUNDINGS: regional depth = low-pass (λ > ~160 km) of the
 *      depth grid. In the hold-out, the held block is first ERASED and filled from its surroundings
 *      (Laplace in-painting), so the regional field at the block knows nothing of the block.
 *   4. CALIBRATE LOCALLY: depth = regional + S·h_band + c, with S and c least-squares on the training
 *      cells. S absorbs the density contrast and any isostatic compensation in the band, and is
 *      printed — it is a measurement of the window, not a constant.
 * THE SCORE: the window is cut into ~1° blocks; for each block with enough fully-measured cells,
 * everything above is refitted WITHOUT the block, and the block's measured cells are predicted.
 * Reported beside two controls fitted the same way: REGIONAL ONLY (no gravity — what the soundings
 * alone say between ship tracks) and NO DOWNWARD CONTINUATION (the gravity used as it is measured at
 * the surface). The method has to beat both, on cells it never saw, or the page says it did not.
 *
 * WHAT IS FROM MEMORY (`verified: false` in `CONSTANTS`): the density contrast, the 160 km regional
 * break, the candidate cutoffs, the published comparison figure is the SRTM15+ README's own (V2.6:
 * "RMS error improved to 138 m from 165 m") and is quoted, never a target. Flat-earth geometry over
 * the window (±3.5°) is a stated approximation (cos φ at the window centre).
 */
import { fft } from '../frequency-analysis.js';

export const CONSTANTS = Object.freeze({
    G: 6.674e-11,                  // m³ kg⁻¹ s⁻²
    RHO_WATER: 1030, RHO_CRUST: 2800,   // kg/m³ — verified: false (textbook values)
    G0: 9.81,
    REGIONAL_BREAK_KM: 160, REGIONAL_TAPER_KM: [120, 200],   // verified: false (Smith & Sandwell's band, from memory)
    CUTOFF_CANDIDATES_KM: [12, 16, 20, 25, 32, 40, 50, 64],
    BLOCK_DEG: 1, MIN_TRUTH_PER_BLOCK: 40,
    DEG_KM: 111.195,
    PUBLISHED_RMS: { value_m: 138, source: 'SRTM15+ README V2.6 (Harper & Sandwell 2024, global ML prediction)', verified: 'readme' },
    verified: false,
});
export const DELTA_RHO = CONSTANTS.RHO_CRUST - CONSTANTS.RHO_WATER;
/** Bouguer slab factor 2πGΔρ in mGal per metre of relief. */
export const BOUGUER_MGAL_PER_M = 2 * Math.PI * CONSTANTS.G * DELTA_RHO * 1e5;

// ── decoding ────────────────────────────────────────────────────────────────
export function decodeWindow(meta, u8) {
    const n = meta.nx * meta.ny;
    if (u8.byteLength !== 6 * n) throw new Error(`gravity window ${meta.id}: ${u8.byteLength} bytes for ${meta.nx}×${meta.ny}×6`);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const elev = new Float64Array(n), grav = new Float64Array(n), err = new Float64Array(n), meas = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
        elev[k] = dv.getInt16(2 * k, true);
        grav[k] = dv.getInt16(2 * n + 2 * k, true) / 10;
        const e = u8[4 * n + k]; err[k] = e === 255 ? NaN : e / 10;
        meas[k] = u8[5 * n + k];
    }
    const latC = meta.north - meta.ny * meta.step_deg / 2;
    return { ...meta, elev, grav, err, meas, latC,
        dxKm: meta.step_deg * CONSTANTS.DEG_KM * Math.cos(latC * Math.PI / 180), dyKm: meta.step_deg * CONSTANTS.DEG_KM };
}
export const isOcean = (w, k) => w.meas[k] !== 255;
export const isTruth = (w, k) => w.meas[k] === 64;

// ── 2-D FFT on reflection-padded grids ──────────────────────────────────────
// THE PAD IS EXACTLY 2n (an even extension): that is the only length at which the reflected grid is
// PERIODIC. Padded instead to the next power of two, the copy wrapped with a step at its seam and the
// downward continuation (×e^(kd), up to ×10⁴ here) blew that step up — an exact forward-then-inverse
// recovered 4 % of a planted relief (measured; the gate's negative control). 2n is rarely a power of
// two, so lengths that are not go through Bluestein's chirp-z on the radix-2 transform.
const pow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };
const chirps = new Map();
function bluestein(n) {
    if (chirps.has(n)) return chirps.get(n);
    const m = pow2(2 * n - 1), wr = new Float64Array(n), wi = new Float64Array(n), br = new Float64Array(m), bi = new Float64Array(m);
    for (let k = 0; k < n; k++) { const a = Math.PI * ((k * k) % (2 * n)) / n; wr[k] = Math.cos(a); wi[k] = -Math.sin(a); }
    br[0] = wr[0]; bi[0] = -wi[0];
    for (let k = 1; k < n; k++) { br[k] = br[m - k] = wr[k]; bi[k] = bi[m - k] = -wi[k]; }
    fft(br, bi);
    const c = { m, wr, wi, br, bi };
    chirps.set(n, c); return c;
}
/** In-place forward DFT of any length (radix-2 when it can, Bluestein otherwise). */
function fftAny(re, im) {
    const n = re.length;
    if ((n & (n - 1)) === 0) return fft(re, im);
    const { m, wr, wi, br, bi } = bluestein(n), ar = new Float64Array(m), ai = new Float64Array(m);
    for (let k = 0; k < n; k++) { ar[k] = re[k] * wr[k] - im[k] * wi[k]; ai[k] = re[k] * wi[k] + im[k] * wr[k]; }
    fft(ar, ai);
    for (let k = 0; k < m; k++) { const r = ar[k] * br[k] - ai[k] * bi[k]; ai[k] = ar[k] * bi[k] + ai[k] * br[k]; ar[k] = r; }
    for (let k = 0; k < m; k++) ai[k] = -ai[k];
    fft(ar, ai);
    for (let k = 0; k < n; k++) { const xr = ar[k] / m, xi = -ai[k] / m; re[k] = xr * wr[k] - xi * wi[k]; im[k] = xr * wi[k] + xi * wr[k]; }
}
function fft2(re, im, nx, ny, inverse = false) {
    const pass = (len, get, set) => {
        const a = new Float64Array(len), b = new Float64Array(len);
        get(a, b); if (inverse) for (let i = 0; i < len; i++) b[i] = -b[i];
        fftAny(a, b);
        if (inverse) for (let i = 0; i < len; i++) { a[i] /= len; b[i] = -b[i] / len; }
        set(a, b);
    };
    for (let j = 0; j < ny; j++) pass(nx, (a, b) => { for (let i = 0; i < nx; i++) { a[i] = re[j * nx + i]; b[i] = im[j * nx + i]; } }, (a, b) => { for (let i = 0; i < nx; i++) { re[j * nx + i] = a[i]; im[j * nx + i] = b[i]; } });
    for (let i = 0; i < nx; i++) pass(ny, (a, b) => { for (let j = 0; j < ny; j++) { a[j] = re[j * nx + i]; b[j] = im[j * nx + i]; } }, (a, b) => { for (let j = 0; j < ny; j++) { re[j * nx + i] = a[j]; im[j * nx + i] = b[j]; } });
}
export { fft2 as _fft2, fftAny as _fftAny };

/** Reflect a grid into an N×M array (even symmetry: no edge step, so no edge ringing). */
function reflectPad(v, nx, ny, NX, NY) {
    const out = new Float64Array(NX * NY);
    const ref = (i, n) => { const p = 2 * n; i = ((i % p) + p) % p; return i < n ? i : p - 1 - i; };
    for (let j = 0; j < NY; j++) { const sj = ref(j, ny); for (let i = 0; i < NX; i++) out[j * NX + i] = v[sj * nx + ref(i, nx)]; }
    return out;
}
/** Angular wavenumber (rad/km) of FFT bin (i, j). */
function kOf(i, j, NX, NY, dx, dy) {
    const fx = (i <= NX / 2 ? i : i - NX) / (NX * dx), fy = (j <= NY / 2 ? j : j - NY) / (NY * dy);
    return 2 * Math.PI * Math.hypot(fx, fy);
}
/** Apply a radial filter f(k) to a grid; returns the filtered grid at the original size. */
export function radialFilter(v, nx, ny, dx, dy, f, { pad = 'exact' } = {}) {
    const NX = pad === 'pow2' ? pow2(2 * nx) : 2 * nx, NY = pad === 'pow2' ? pow2(2 * ny) : 2 * ny;   // exactly the reflection period — see the note above fftAny
    const re = reflectPad(v, nx, ny, NX, NY), im = new Float64Array(NX * NY);
    fft2(re, im, NX, NY);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const w = f(kOf(i, j, NX, NY, dx, dy)); re[j * NX + i] *= w; im[j * NX + i] *= w; }
    fft2(re, im, NX, NY, true);
    const out = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[j * nx + i] = re[j * NX + i];
    return out;
}

// ── the physics ─────────────────────────────────────────────────────────────
/** Surface gravity per metre of relief at angular wavenumber k (rad/km), mean depth dKm. mGal/m. */
export const admittance = (k, dKm) => BOUGUER_MGAL_PER_M * Math.exp(-k * dKm);
/** The high-pass that leaves the long wavelengths to the soundings (1 below the taper, 0 above). */
export function highPass(k) {
    const lam = k > 0 ? 2 * Math.PI / k : Infinity, [a, b] = CONSTANTS.REGIONAL_TAPER_KM;
    if (lam <= a) return 1; if (lam >= b) return 0;
    return 0.5 * (1 + Math.cos(Math.PI * (lam - a) / (b - a)));
}
/** The band-limited, Wiener-damped downward continuation gravity → relief (m per mGal). */
export function inverseTransfer(k, dKm, cutKm, { continuation = true } = {}) {
    if (!continuation) return highPass(k) / BOUGUER_MGAL_PER_M;
    const Z = admittance(k, dKm), Zc = admittance(2 * Math.PI / cutKm, dKm);
    return highPass(k) * Z / (Z * Z + Zc * Zc);
}

/** Least squares y ≈ S·x + c over index list; returns { S, c }. */
function fitSc(x, y, idx) {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const k of idx) { n++; sx += x[k]; sy += y[k]; sxx += x[k] * x[k]; sxy += x[k] * y[k]; }
    const den = n * sxx - sx * sx;
    const S = Math.abs(den) > 1e-12 ? (n * sxy - sx * sy) / den : 0;
    return { S, c: n ? (sy - S * sx) / n : 0 };
}
const fitC = (y, idx) => { let s = 0, n = 0; for (const k of idx) { s += y[k]; n++; } return n ? s / n : 0; };

/** Coarse (8×8-cell) block means of the depth grid, NaN-free (land included: it is the regional field). */
function coarsen(v, nx, ny, f) {
    const cx = Math.ceil(nx / f), cy = Math.ceil(ny / f), out = new Float64Array(cx * cy), cnt = new Float64Array(cx * cy);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const c = Math.floor(j / f) * cx + Math.floor(i / f); out[c] += v[j * nx + i]; cnt[c]++; }
    for (let c = 0; c < out.length; c++) out[c] /= cnt[c];
    return { v: out, cx, cy };
}
/** Laplace in-painting of the cells where mask[c] is true (Jacobi; the rest are fixed). */
export function inpaint(v, cx, cy, mask, iters = 400) {
    const out = Float64Array.from(v);
    let s = 0, n = 0; for (let c = 0; c < v.length; c++) if (!mask[c]) { s += v[c]; n++; }
    const mean = n ? s / n : 0;
    for (let c = 0; c < v.length; c++) if (mask[c]) out[c] = mean;
    for (let it = 0; it < iters; it++) {
        for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
            const c = j * cx + i; if (!mask[c]) continue;
            let a = 0, m = 0;
            if (i > 0) { a += out[c - 1]; m++; } if (i < cx - 1) { a += out[c + 1]; m++; }
            if (j > 0) { a += out[c - cx]; m++; } if (j < cy - 1) { a += out[c + cx]; m++; }
            out[c] = a / m;
        }
    }
    return out;
}
/** Regional depth at the window cells: low-pass of the coarse grid, bilinear back to cells. */
function regionalField(w, eraseBlock = null) {
    const F = 8, co = coarsen(w.elev, w.nx, w.ny, F);
    let cv = co.v;
    if (eraseBlock) {
        const mask = new Uint8Array(co.cx * co.cy);
        for (let j = 0; j < co.cy; j++) for (let i = 0; i < co.cx; i++) {
            const j0 = j * F, i0 = i * F;
            if (j0 + F > eraseBlock.j0 && j0 < eraseBlock.j1 && i0 + F > eraseBlock.i0 && i0 < eraseBlock.i1) mask[j * co.cx + i] = 1;
        }
        cv = inpaint(cv, co.cx, co.cy, mask);
    }
    const low = radialFilter(cv, co.cx, co.cy, w.dxKm * F, w.dyKm * F, (k) => 1 - highPass(k));
    const out = new Float64Array(w.nx * w.ny);
    for (let j = 0; j < w.ny; j++) for (let i = 0; i < w.nx; i++) {
        const fj = Math.min(Math.max((j + 0.5) / F - 0.5, 0), co.cy - 1), fi = Math.min(Math.max((i + 0.5) / F - 0.5, 0), co.cx - 1);
        const j0 = Math.min(Math.floor(fj), co.cy - 2 < 0 ? 0 : co.cy - 2), i0 = Math.min(Math.floor(fi), co.cx - 2 < 0 ? 0 : co.cx - 2);
        const j1 = Math.min(j0 + 1, co.cy - 1), i1 = Math.min(i0 + 1, co.cx - 1), v = fj - j0, u = fi - i0;
        out[j * w.nx + i] = (low[j0 * co.cx + i0] * (1 - u) + low[j0 * co.cx + i1] * u) * (1 - v) + (low[j1 * co.cx + i0] * (1 - u) + low[j1 * co.cx + i1] * u) * v;
    }
    return out;
}

/** Mean ocean depth of the window (km, positive). */
export function meanDepthKm(w) {
    let s = 0, n = 0; for (let k = 0; k < w.elev.length; k++) if (isOcean(w, k) && w.elev[k] < 0) { s -= w.elev[k]; n++; }
    return n ? s / n / 1000 : 0;
}
/** Gravity with its window mean removed (the band filter takes care of the rest). */
function centredGravity(w) { let s = 0; for (const v of w.grav) s += v; const m = s / w.grav.length; return w.grav.map((v) => v - m); }

/** The band-limited relief from gravity for each cutoff candidate, plus the no-continuation control. */
export function bandRelief(w, { cuts = CONSTANTS.CUTOFF_CANDIDATES_KM } = {}) {
    const d = meanDepthKm(w), g = centredGravity(w);
    const bands = {};
    for (const cut of cuts) bands[cut] = radialFilter(g, w.nx, w.ny, w.dxKm, w.dyKm, (k) => inverseTransfer(k, d, cut));
    const flat = radialFilter(g, w.nx, w.ny, w.dxKm, w.dyKm, (k) => inverseTransfer(k, d, 0, { continuation: false }));
    return { dKm: d, bands, flat };
}

const rms = (a) => a.length ? Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length) : null;
const medAbs = (a) => { if (!a.length) return null; const b = a.map(Math.abs).sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };

/** Fit on `train`, return { pred(k), S, c, cut } for the best cutoff by training misfit. */
function calibrate(w, rel, regional, train) {
    const y = new Float64Array(w.elev.length); for (let k = 0; k < y.length; k++) y[k] = w.elev[k] - regional[k];
    let best = null;
    for (const cut of Object.keys(rel.bands).map(Number)) {
        const x = rel.bands[cut], { S, c } = fitSc(x, y, train);
        let ss = 0; for (const k of train) { const r = y[k] - S * x[k] - c; ss += r * r; }
        if (!best || ss < best.ss) best = { cut, S, c, ss };
    }
    const flat = fitSc(rel.flat, y, train), c0 = fitC(y, train);
    return {
        ...best,
        ours: (k) => regional[k] + best.S * rel.bands[best.cut][k] + best.c,
        regionalOnly: (k) => regional[k] + c0,
        noContinuation: (k) => regional[k] + flat.S * rel.flat[k] + flat.c,
        flatS: flat.S,
    };
}

/**
 * The hold-out score for one window. Every fully measured cell in a block is predicted by a model
 * that never saw the block (neither its soundings in the regional field nor in the calibration).
 */
export function holdoutScore(w, { blockDeg = CONSTANTS.BLOCK_DEG, minTruth = CONSTANTS.MIN_TRUTH_PER_BLOCK, rel = bandRelief(w) } = {}) {
    const B = Math.max(4, Math.round(blockDeg / w.step_deg));
    const truth = []; for (let k = 0; k < w.elev.length; k++) if (isTruth(w, k)) truth.push(k);
    const res = { ours: [], regional: [], control: [] }, blocks = [];
    for (let j0 = 0; j0 < w.ny; j0 += B) for (let i0 = 0; i0 < w.nx; i0 += B) {
        const blk = { j0, j1: Math.min(w.ny, j0 + B), i0, i1: Math.min(w.nx, i0 + B) };
        const { test, train, cal } = blockFit(w, rel, blk, truth);
        if (test.length < minTruth || train.length < minTruth) continue;
        for (const k of test) { res.ours.push(cal.ours(k) - w.elev[k]); res.regional.push(cal.regionalOnly(k) - w.elev[k]); res.control.push(cal.noContinuation(k) - w.elev[k]); }
        const ss = (f) => test.reduce((a, k) => { const r = f(k) - w.elev[k]; return a + r * r; }, 0);
        blocks.push({ ...blk, n: test.length, cut: cal.cut, S: cal.S, ss: { ours: ss(cal.ours), regional: ss(cal.regionalOnly), control: ss(cal.noContinuation) } });
    }
    const r = { ours: rms(res.ours), regional: rms(res.regional), control: rms(res.control) };
    return {
        n: res.ours.length, blocks: blocks.length, dKm: rel.dKm,
        rms: r, medianAbs: { ours: medAbs(res.ours), regional: medAbs(res.regional), control: medAbs(res.control) },
        vsRegional: blockVerdict(blocks, 'regional'), vsControl: blockVerdict(blocks, 'control'),
        blockDetail: blocks.map(({ ss, ...b }) => ({ ...b, rmsOurs: Math.sqrt(ss.ours / b.n), rmsRegional: Math.sqrt(ss.regional / b.n), rmsControl: Math.sqrt(ss.control / b.n), ss })),
    };
}

/** ONE block of the hold-out: the test cells, the training cells, and the model fitted without the block. */
function blockFit(w, rel, blk, truth) {
    const inB = (k) => { const j = Math.floor(k / w.nx), i = k - j * w.nx; return j >= blk.j0 && j < blk.j1 && i >= blk.i0 && i < blk.i1; };
    const test = truth.filter(inB), train = truth.filter((k) => !inB(k));
    return { test, train, cal: test.length && train.length ? calibrate(w, rel, regionalField(w, blk), train) : null };
}
/** The hold-out predictions for one block, by the SAME path the score uses (the leak gate reads this). */
export function _holdoutPredictions(w, rel, blk) {
    const truth = []; for (let k = 0; k < w.elev.length; k++) if (isTruth(w, k)) truth.push(k);
    const { test, cal } = blockFit(w, rel, blk, truth);
    return test.map((k) => cal.ours(k));
}

/** Seeded uniform generator (mulberry32) — the bootstrap must reproduce exactly. */
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * RMS(ours) − RMS(other) with a BLOCK bootstrap 95 % interval (blocks are the unit — neighbouring cells
 * are not independent). 'ahead' / 'behind' only when the whole interval clears zero, else 'level';
 * fewer than 3 blocks is 'untested' (the Bz rule: never round a tie up to a win).
 */
export function blockVerdict(blocks, other, { draws = 2000, seed = 7 } = {}) {
    if (blocks.length < 3) return { verdict: blocks.length ? 'too few blocks' : 'untested', diff: null, lo: null, hi: null };
    const stat = (bs) => { let n = 0, a = 0, b = 0; for (const x of bs) { n += x.n; a += x.ss.ours; b += x.ss[other]; } return Math.sqrt(a / n) - Math.sqrt(b / n); };
    const diff = stat(blocks), r = rng(seed), d = [];
    for (let t = 0; t < draws; t++) { const bs = []; for (let i = 0; i < blocks.length; i++) bs.push(blocks[Math.floor(r() * blocks.length)]); d.push(stat(bs)); }
    d.sort((x, y) => x - y);
    const lo = d[Math.floor(0.025 * draws)], hi = d[Math.floor(0.975 * draws)];
    return { verdict: hi < 0 ? 'ahead' : lo > 0 ? 'behind' : 'level', diff, lo, hi };
}

/** The whole-window prediction (calibrated on ALL truth cells) — what the page draws. Not a score. */
export function predictWindow(w, rel = bandRelief(w)) {
    const truth = []; for (let k = 0; k < w.elev.length; k++) if (isTruth(w, k)) truth.push(k);
    if (truth.length < CONSTANTS.MIN_TRUTH_PER_BLOCK) return null;
    const cal = calibrate(w, rel, regionalField(w), truth);
    const pred = new Float64Array(w.elev.length); for (let k = 0; k < pred.length; k++) pred[k] = cal.ours(k);
    return { pred, S: cal.S, cut: cal.cut, dKm: rel.dKm, nTruth: truth.length };
}

// ── the teaching instrument: one Gaussian seamount ─────────────────────────
/**
 * Peak free-air anomaly (mGal) and sea-surface (geoid) bump (m) above a Gaussian seamount
 * h(r) = H·exp(−r²/2σ²) whose summit region sits at depth dM below the surface (the anomaly is
 * continued up from the mean sea floor at depth floorM). Linear theory, by the Hankel integral
 *   Δg(0) = ∫₀^∞ 2πGΔρ e^(−k d) · Hσ² e^(−k²σ²/2) · k dk,   N(0) = ∫ (2πGΔρ/g₀) e^(−k d) Hσ² e^(−k²σ²/2) dk
 * — exact identities: with d = 0, Δg(0) = 2πGΔρH (the Bouguer slab) for any σ.
 */
export function seamountSignal({ heightM, sigmaKm, floorM, deltaRho = DELTA_RHO }) {
    const H = heightM, s = sigmaKm * 1000, d = floorM, A = 2 * Math.PI * CONSTANTS.G * deltaRho;
    const kMax = Math.min(12 / s, 40 / Math.max(d, 1));
    const N = 4000, h = kMax / N;
    let g = 0, n = 0;
    for (let i = 0; i <= N; i++) {
        const k = i * h, w = (i === 0 || i === N) ? 0.5 : 1;
        const base = A * Math.exp(-k * d) * H * s * s * Math.exp(-k * k * s * s / 2);
        g += w * base * k; n += w * base / CONSTANTS.G0;
    }
    return { gravityMgal: g * h * 1e5, geoidM: n * h, bouguerMgal: A * H * 1e5 };
}
