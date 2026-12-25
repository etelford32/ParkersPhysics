/**
 * ice-gap-model.js — a MODEL of the ice flow where ITS_LIVE has no measurement (PURE kernel).
 *
 * ITS_LIVE's Antarctic mosaic is empty south of 85.4° S (beyond its satellites' orbits) and in
 * ragged patches round that circle. The ice there is real; its speed was not measured. This module
 * fills that region with a MODEL, kept apart from the measurement everywhere (its own file, its own
 * arrays, its own mark on the map, "modelled" on every readout):
 *
 *   DIRECTION  ice flows down its own surface. The surface is the site's SRTM15+ relief
 *              (assets/earth/relief16-5m, 5′ means; Antarctica's ice surface is in it to the pole),
 *              sampled on the sheet's grid, smoothed by a Gaussian of GAP_MODEL.sigmaKm, and the
 *              direction is −∇h in the projection's frame. Polar stereographic is conformal, so a
 *              direction on the grid is the direction on the ground.
 *   SPEED      a HARMONIC in-fill of log10(speed) from the measured cells round the hole (the
 *              smoothest field that agrees with every measurement on the boundary; ∇² = 0 by SOR).
 *              It knows nothing of ice thickness, bed or accumulation — none is in this repo.
 *
 * BOTH ARE SCORED, NOT ASSUMED (scripts/build-ice-gap-model.mjs writes the numbers into the model's
 * JSON and the page prints them from there):
 *   - direction: against every measured grounded cell in the ring just outside the hole;
 *   - the whole model: HOLD-OUTS — a disc the size of the pole gap is cut out of measured ice
 *     elsewhere, filled the same way, and compared with what was measured inside it.
 * A good score there is evidence the method works on interior ice; it is not a measurement of the
 * pole. GAP_MODEL.verified is false: sigmaKm is a stated choice (the direction score is flat from
 * 8 to 25 km), and no published balance-velocity map was compared.
 *
 * No DOM, no fetch, no three.js. Gate: tests/ice-gap-model.mjs.
 */
import { xyOfPixel, pixelOf, unproject, speedOfByte, byteOfSpeed, angleOfByte, poleGap } from './ice-sheet-flow.js';

export const MODEL_URL = '/data/glaciers/icesheets/antarctica-model.json';
export const MODEL_FORMAT = 'ice-gap-model-v1';

export const GAP_MODEL = Object.freeze({
    sigmaKm: 15,          // Gaussian smoothing of the surface before the slope is taken (a choice; see header)
    reach: 1.6,           // the hole = unmeasured cells within reach × the gap's radius (the renderer's rule)
    omega: 1.9,           // SOR over-relaxation
    maxIter: 6000,
    tol: 2e-5,            // stop when the largest change in log10(speed) in a sweep is below this
    verified: false,
});

/** The surface height (m) at every cell centre of a sheet's grid. elevAt(lat, lon) → metres. */
export function surfaceGrid(sheet, elevAt) {
    const { nx, ny } = sheet, h = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const [x, y] = xyOfPixel(sheet, i + 0.5, j + 0.5), [lat, lon] = unproject(sheet.epsg, x, y);
        h[j * nx + i] = elevAt(lat, lon);
    }
    return h;
}

/** Separable Gaussian blur (edges clamped). sigma in cells. */
export function blur(a, nx, ny, sigma) {
    if (!(sigma > 0)) return Float32Array.from(a);
    const r = Math.ceil(sigma * 3), k = new Float64Array(2 * r + 1); let s = 0;
    for (let d = -r; d <= r; d++) { k[d + r] = Math.exp(-d * d / (2 * sigma * sigma)); s += k[d + r]; }
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        let v = 0; for (let d = -r; d <= r; d++) v += a[j * nx + Math.min(nx - 1, Math.max(0, i + d))] * k[d + r];
        t[j * nx + i] = v / s;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        let v = 0; for (let d = -r; d <= r; d++) v += t[Math.min(ny - 1, Math.max(0, j + d)) * nx + i] * k[d + r];
        o[j * nx + i] = v / s;
    }
    return o;
}

/**
 * The downslope direction of a surface on the grid: radians counter-clockwise from the projection's
 * +x with +y up (the sheet's own `dir` convention — rows run north → south, so +y is −row).
 * NaN where the surface is flat or on the grid's edge. Central differences in metres.
 */
export function downslope(h, nx, ny, dx, dy) {
    const ang = new Float32Array(nx * ny).fill(NaN);
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i, gx = (h[k + 1] - h[k - 1]) / (2 * dx), gy = -(h[k + nx] - h[k - nx]) / (2 * dy);
        if (Math.hypot(gx, gy) > 1e-9) ang[k] = Math.atan2(-gy, -gx);
    }
    return ang;
}

/** Smallest angle between two directions, degrees (0…180). */
export function angleBetweenDeg(a, b) {
    let d = Math.abs(a - b) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d;
    return d * 180 / Math.PI;
}

/** The cells to model: no measured speed, within reach × the pole gap's radius. Uint8 (1 = model it); null with no gap. */
export function gapRegion(sheet, reach = GAP_MODEL.reach) {
    const gap = poleGap(sheet); if (!gap) return null;
    const { nx, ny } = sheet, m = new Uint8Array(nx * ny), R = gap.rhoM * reach;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i; if (sheet.speed[k]) continue;
        const [x, y] = xyOfPixel(sheet, i + 0.5, j + 0.5);
        if (Math.hypot(x, y) < R) m[k] = 1;
    }
    return m;
}

/**
 * Harmonic in-fill, in place: every cell with fill[k] = 1 gets the value for which it equals the
 * mean of its four neighbours; cells with a finite value and fill = 0 are the fixed boundary; a
 * neighbour that is neither (NaN, not filled) or off the grid is skipped (no flux through it).
 * A fill cell with no path to any fixed cell stays NaN. Returns { iterations, change, n }.
 */
export function harmonicFill(val, fill, nx, ny, opts = {}) {
    const omega = opts.omega ?? GAP_MODEL.omega, maxIter = opts.maxIter ?? GAP_MODEL.maxIter, tol = opts.tol ?? GAP_MODEL.tol;
    const cells = []; let sum = 0, cnt = 0;
    for (let k = 0; k < nx * ny; k++) {
        if (fill[k]) { cells.push(k); continue; }
        if (!Number.isFinite(val[k])) continue;
        const i = k % nx, j = (k - i) / nx;        // a fixed cell touching the hole starts the average
        if ((i > 0 && fill[k - 1]) || (i < nx - 1 && fill[k + 1]) || (j > 0 && fill[k - nx]) || (j < ny - 1 && fill[k + nx])) { sum += val[k]; cnt++; }
    }
    if (!cnt) { for (const k of cells) val[k] = NaN; return { iterations: 0, change: 0, n: cells.length }; }
    const start = sum / cnt; for (const k of cells) val[k] = start;
    let it = 0, change = Infinity;
    for (; it < maxIter && change > tol; it++) {
        change = 0;
        for (let q = 0; q < cells.length; q++) {
            const k = cells[q], i = k % nx, j = (k - i) / nx; let s = 0, n = 0, v;
            if (i > 0 && Number.isFinite(v = val[k - 1])) { s += v; n++; }
            if (i < nx - 1 && Number.isFinite(v = val[k + 1])) { s += v; n++; }
            if (j > 0 && Number.isFinite(v = val[k - nx])) { s += v; n++; }
            if (j < ny - 1 && Number.isFinite(v = val[k + nx])) { s += v; n++; }
            if (!n) continue;
            const d = omega * (s / n - val[k]); val[k] += d; if (Math.abs(d) > change) change = Math.abs(d);
        }
    }
    return { iterations: it, change, n: cells.length };
}

/** log10(speed) of every measured cell (NaN elsewhere). */
export function logSpeedField(sheet) {
    const out = new Float32Array(sheet.nx * sheet.ny);
    for (let k = 0; k < out.length; k++) out[k] = sheet.speed[k] ? Math.log10(speedOfByte(sheet.speed[k], sheet.logMax)) : NaN;
    return out;
}

/** The smoothed surface's downslope direction on a sheet's grid. */
export function slopeDirection(sheet, elevAt, sigmaKm = GAP_MODEL.sigmaKm) {
    const { nx, ny, grid: g } = sheet, h = surfaceGrid(sheet, elevAt);
    return downslope(blur(h, nx, ny, sigmaKm * 1000 / g.dx_m), nx, ny, g.dx_m, g.dy_m);
}

/**
 * THE MODEL for a sheet's hole. `ang` = slopeDirection(sheet, …). Returns null with no pole gap, else
 * { i0, j0, w, h, speed: Uint8 (the sheet's own speed byte coding; 0 = not modelled), dir: Uint8, n, iterations }
 * over the bounding box of the region.
 */
export function modelGap(sheet, ang, opts = {}) {
    const fill = gapRegion(sheet, opts.reach); if (!fill) return null;
    const { nx, ny } = sheet, ls = logSpeedField(sheet), run = harmonicFill(ls, fill, nx, ny, opts);
    let i0 = nx, j0 = ny, i1 = -1, j1 = -1;
    for (let k = 0; k < nx * ny; k++) if (fill[k]) { const i = k % nx, j = (k - i) / nx; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    const w = i1 - i0 + 1, h = j1 - j0 + 1, speed = new Uint8Array(w * h), dir = new Uint8Array(w * h); let n = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * nx + i; if (!fill[k] || !Number.isFinite(ls[k]) || !Number.isFinite(ang[k])) continue;
        const q = (j - j0) * w + (i - i0);
        speed[q] = byteOfSpeed(Math.pow(10, ls[k]), sheet.logMax); dir[q] = dirByte(ang[k]); n++;
    }
    return { i0, j0, w, h, speed, dir, n, iterations: run.iterations };
}

/** Angle (rad, ccw from +x) → the sheet's direction byte. */
export function dirByte(a) { const t = a / (2 * Math.PI); return Math.round((t - Math.floor(t)) * 256) & 255; }

// ── scoring ──────────────────────────────────────────────────────────────────
const median = (a) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };
const quant = (a, p) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

/**
 * Direction score: the angle between the model's downslope direction and the MEASURED direction over
 * grounded measured cells with rMinM ≤ distance from the pole < rMaxM. { n, medianDeg, p90Deg, within30 }.
 */
export function directionScore(sheet, ang, rMinM, rMaxM) {
    const { nx, ny } = sheet, e = [];
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i; if (sheet.cls[k] !== 1 || !sheet.speed[k] || !Number.isFinite(ang[k])) continue;
        const [x, y] = xyOfPixel(sheet, i + 0.5, j + 0.5), r = Math.hypot(x, y);
        if (r < rMinM || r >= rMaxM) continue;
        e.push(angleBetweenDeg(ang[k], angleOfByte(sheet.dir[k])));
    }
    return { n: e.length, medianDeg: median(e), p90Deg: quant(e, 0.9), within30: e.length ? e.filter(d => d <= 30).length / e.length : NaN };
}

/**
 * HOLD-OUT: withhold every cell within radiusM of (cxM, cyM), fill it as the model fills the pole
 * gap, and compare with what was measured there. Returns
 * { n, speedFactor (median of max(m/o, o/m)), speedFactorP90, bias (median log10(model/measured)),
 *   flatFactor (the same score for ONE speed everywhere — the boundary's mean: the control),
 *   dirMedianDeg, dirP90Deg } over grounded measured cells in the disc.
 */
export function holdout(sheet, ang, cxM, cyM, radiusM, opts = {}) {
    const { nx, ny } = sheet, ls = logSpeedField(sheet), fill = new Uint8Array(nx * ny);
    const [pc, pr] = pixelOf(sheet, cxM, cyM), rc = radiusM / sheet.grid.dx_m;
    for (let j = Math.max(0, Math.floor(pr - rc - 1)); j <= Math.min(ny - 1, Math.ceil(pr + rc + 1)); j++)
        for (let i = Math.max(0, Math.floor(pc - rc - 1)); i <= Math.min(nx - 1, Math.ceil(pc + rc + 1)); i++) {
            const [x, y] = xyOfPixel(sheet, i + 0.5, j + 0.5);
            if (Math.hypot(x - cxM, y - cyM) < radiusM) { fill[j * nx + i] = 1; ls[j * nx + i] = NaN; }
        }
    let bs = 0, bn = 0;
    for (let k = 0; k < nx * ny; k++) {
        if (fill[k] || !Number.isFinite(ls[k])) continue;
        const i = k % nx, j = (k - i) / nx;
        if ((i > 0 && fill[k - 1]) || (i < nx - 1 && fill[k + 1]) || (j > 0 && fill[k - nx]) || (j < ny - 1 && fill[k + nx])) { bs += ls[k]; bn++; }
    }
    const flat = bn ? bs / bn : NaN;
    harmonicFill(ls, fill, nx, ny, opts);
    const fac = [], flatFac = [], bias = [], de = []; let total = 0;
    for (let k = 0; k < nx * ny; k++) {
        if (!fill[k]) continue; total++;
        if (sheet.cls[k] !== 1 || !sheet.speed[k] || !Number.isFinite(ls[k])) continue;
        const o = Math.log10(speedOfByte(sheet.speed[k], sheet.logMax)), d = ls[k] - o;
        fac.push(Math.pow(10, Math.abs(d))); flatFac.push(Math.pow(10, Math.abs(flat - o))); bias.push(d);
        if (Number.isFinite(ang[k])) de.push(angleBetweenDeg(ang[k], angleOfByte(sheet.dir[k])));
    }
    return { n: fac.length, measuredShare: total ? fac.length / total : 0, speedFactor: median(fac), speedFactorP90: quant(fac, 0.9), bias: median(bias),
        flatFactor: median(flatFac), dirMedianDeg: median(de), dirP90Deg: quant(de, 0.9) };
}

// ── the baked file ───────────────────────────────────────────────────────────
/** Bytes of the model's .bin (before gzip): speed plane then direction plane. */
export function encodeModel(m) { const out = new Uint8Array(2 * m.w * m.h); out.set(m.speed, 0); out.set(m.dir, m.w * m.h); return out; }

/** @param meta the model JSON  @param bytes Uint8Array (gunzipped) */
export function decodeModel(meta, bytes) {
    if (meta?.format !== MODEL_FORMAT) throw new Error('unexpected ice-gap-model format');
    const { i0, j0, w, h } = meta.box, n = w * h;
    if (bytes.length !== 2 * n) throw new Error(`gap model: expected ${2 * n} bytes, got ${bytes.length}`);
    return { sheet: meta.sheet, i0, j0, w, h, speed: bytes.subarray(0, n), dir: bytes.subarray(n, 2 * n), meta };
}

/** The model at a cell of its sheet: { v (m/yr), angle (rad) } or null (not modelled there). */
export function modelAtCell(model, logMax, i, j) {
    const a = i - model.i0, b = j - model.j0;
    if (a < 0 || b < 0 || a >= model.w || b >= model.h) return null;
    const q = b * model.w + a, s = model.speed[q];
    return s ? { v: speedOfByte(s, logMax), angle: angleOfByte(model.dir[q]) } : null;
}

/**
 * A view of the sheet for DRAWING motion: measured cells as measured, modelled cells with the model's
 * speed and direction (class 1 so a tracer may live there). `modelled` marks which is which. The
 * sheet itself is never changed — sampleAt, sheetStats and every measured number read the original.
 */
export function flowView(sheet, model) {
    const n = sheet.nx * sheet.ny, speed = Uint8Array.from(sheet.speed), dir = Uint8Array.from(sheet.dir), cls = Uint8Array.from(sheet.cls), modelled = new Uint8Array(n);
    for (let b = 0; b < model.h; b++) for (let a = 0; a < model.w; a++) {
        const q = b * model.w + a; if (!model.speed[q]) continue;
        const k = (b + model.j0) * sheet.nx + (a + model.i0); if (sheet.speed[k]) continue;
        speed[k] = model.speed[q]; dir[k] = model.dir[q]; if (!cls[k]) cls[k] = 1; modelled[k] = 1;
    }
    return { ...sheet, speed, dir, cls, modelled };
}

/**
 * The meridian a flow direction heads toward in a SOUTH polar stereographic grid (EPSG:3031: +y runs
 * toward 0° E, +x toward 90° E), degrees east in (−180, 180]. Away from the pole this is the direction
 * of travel on the map, not the longitude the ice will reach.
 */
export function headingMeridianDeg(angle) {
    let lon = 90 - angle * 180 / Math.PI; lon = ((lon + 540) % 360) - 180;
    return lon === -180 ? 180 : lon;
}

/**
 * Words for a modelled point (the pages print these and add nothing): m = { v, towardLonDeg, scores }.
 * → { speed: '≈ 12 m/yr', toward: '39° W', method, score }.
 */
export function describeModel(m) {
    const v = m.v, sp = v >= 1000 ? `${(v / 1000).toFixed(1)} km/yr` : v >= 10 ? `${Math.round(v)} m/yr` : `${v.toFixed(1)} m/yr`;
    const l = Math.round(m.towardLonDeg), toward = l === 0 ? '0°' : Math.abs(l) === 180 ? '180°' : `${Math.abs(l)}° ${l < 0 ? 'W' : 'E'}`;
    const s = m.scores?.interior, d = m.scores?.direction_ring;
    return {
        speed: `≈ ${sp}`, toward,
        method: 'Modelled, not measured: direction is down the ice surface’s slope, speed is filled in smoothly from the measured ice round the hole.',
        score: s && d ? `Checked on measured ice: discs this size cut out of the interior and filled the same way came back within ×${s.speed_factor} in speed (worst disc ×${s.speed_factor_worst}) and ${s.dir_median_deg}° in direction; beside the hole the direction is ${d.median_deg}° off (median).` : '',
    };
}
