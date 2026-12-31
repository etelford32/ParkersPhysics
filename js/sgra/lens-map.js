/**
 * lens-map.js — the traced picture packed so a screen can animate it (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * Tracing light through Kerr spacetime takes seconds; the gas moves every
 * frame. But for a fixed hole and direction the RAYS never change, so they
 * are traced once, here, and each is boiled down to K slots holding equal
 * shares of the light that reaches us from it:
 *
 *     ln r · azimuth (light delay folded in) · emission · optical depth
 *     and, beside them, height above the disc's middle in scale heights
 *
 * The screen (stage.js) multiplies each slot by the gas density there and
 * then and adds them front to back. With no turbulence that sum IS
 * flow.js rayIntensity (gated), so the shader holds no physics.
 *
 * GRID: rings round the shadow, packed exponentially tight against its edge
 * (shadowEdge), because the photon ring is thinner than any pixel grid.
 * LIGHT DELAY: light from the far side left minutes earlier. A pattern turning
 * at Ω seen with delay δ is the present pattern turned by Ω·δ, so the stored
 * azimuth is φ + Ω(r)·δ.
 */
import { makeTracer, shadowEdge, plasma, emissivity, planck, gasFlow, heights, STRIDE, RG_CM } from './flow.js';

export const GRID = Object.freeze({ nEdge: 64, q: 4 });
const wrap = (x) => x - 2 * Math.PI * Math.round(x / 2 / Math.PI);

/** Texture row fraction (0 centre … yc the shadow's edge … 1 outside) → distance from the centre, in edge radii. */
export function rowToS(y, yc, smax) {
    const E = Math.exp(GRID.q) - 1;
    return y < yc ? -Math.expm1(GRID.q * (1 - y / yc)) / E : smax * Math.expm1(GRID.q * (y - yc) / (1 - yc)) / E;
}
export function sToRow(s, yc, smax) {
    const E = Math.exp(GRID.q) - 1;
    return s < 0 ? yc * (1 - Math.log1p(-s * E) / GRID.q) : yc + (1 - yc) * Math.log1p(s * E / smax) / GRID.q;
}
export const edgeAt = (r, psi) => { const n = r.length, q = ((psi / 2 / Math.PI) % 1 + 1) % 1 * n, k = Math.floor(q) % n, f = q - Math.floor(q); return r[k] * (1 - f) + r[(k + 1) % n] * f; };

/** How the K slots are divided between first, second and later crossings of the disc. */
export const slotShare = (K) => { const c = Math.max(1, Math.round(K / 12)), b = Math.round((K - c) * 0.42); return [K - b - c, b, c]; };
/**
 * Index where the crossing that begins at k0 ends: where the ray turns back toward
 * the disc after it. The turn is there BEFORE a second crossing is, so light moves
 * from one crossing's slots to the next smoothly from ray to ray.
 */
function crossingEnd(P, N, k0) {
    let crossed = false, best = -1, at = N;
    for (let k = k0 + 1; k < N; k++) { const z0 = P[(k - 1) * STRIDE + 1], z1 = P[k * STRIDE + 1]; if (!crossed) { if (z0 * z1 <= 0 && z0 !== z1) crossed = true; else continue; } if (Math.abs(z1) >= best) { best = Math.abs(z1); at = k; } else if (best > 0.02) return at; }
    return N;
}

/** One ray → K slots into out[o…] (5 numbers each) and up to 2 crossings of the equator into eq[e…]. */
export function packRay(ray, m, nu, rate, K, out, o, step, eq, e, estep, share = slotShare(K)) {
    const P = ray.path, N = ray.n, dI = packRay.b1, src = packRay.b2, dT = packRay.b3; let tau = 0, tot = 0;
    for (let k = 0; k < N; k++) {
        const p = k * STRIDE, g = tau < 14 ? plasma(m, P[p], P[p + 1]) : null; dI[k] = src[k] = dT[k] = 0; if (!g) continue;
        const inv = P[p + 2], ve = nu * inv, j = emissivity(ve, g.ne, g.Th, g.B); if (j < 1e-60) continue;
        const dl = P[p + 3] * RG_CM; src[k] = j / (inv * inv) * dl; dT[k] = j / planck(ve, g.Th) * inv * dl;
        dI[k] = src[k] * Math.exp(-tau) * (dT[k] < 1e-3 ? 1 : -Math.expm1(-dT[k]) / dT[k]); tau += dT[k]; tot += dI[k];
    }
    // Each crossing of the disc owns its slots: the near side, the far side seen over
    // the hole, and everything that went round again. Shared slots flip between the
    // two sides from one ray to the next and draw false streaks beside the photon ring.
    const W = packRay.w; W.fill(0, 0, K * 6); let s0 = 0, k0 = 0;
    for (let q = 0; q < 3; q++) {
        if (!share[q]) break; const k1 = q < 2 && share[q + 1] ? crossingEnd(P, N, k0) : N;
        let sum = 0, cum = 0; for (let k = k0; k < k1; k++) sum += dI[k];
        if (sum > 1e-7 * tot) for (let k = k0; k < k1; k++) {
            if (!dI[k] && !dT[k]) continue; const p = k * STRIDE, s = (s0 + Math.min(share[q] - 1, Math.floor((cum + dI[k] / 2) / sum * share[q]))) * 6; cum += dI[k];
            W[s] += dI[k]; W[s + 1] += dI[k] * Math.log(P[p]); W[s + 2] += dI[k] * (P[p + 4] + rate(P[p]) * P[p + 5]); W[s + 3] += src[k]; W[s + 4] += dT[k]; W[s + 5] += dI[k] * heights(m.H, P[p + 1]);
        }
        s0 += share[q]; k0 = k1;
    }
    for (let s = 0; s < K; s++) { const i = o + s * step, q = s * 6, w = W[q]; out[i] = w > 0 ? W[q + 1] / w : NaN; out[i + 1] = w > 0 ? W[q + 2] / w : NaN; out[i + 2] = w > 0 ? W[q + 3] : 0; out[i + 3] = w > 0 ? W[q + 4] : 0; out[i + 4] = w > 0 ? W[q + 5] / w : 0; }
    let c = 0;
    for (let k = 1; k < N && c < 2; k++) {
        const p = k * STRIDE, a = p - STRIDE, z0 = P[a] * P[a + 1], z1 = P[p] * P[p + 1]; if (z0 * z1 > 0 || z0 === z1) continue;
        const f = z0 / (z0 - z1), mix = (q) => P[a + q] * (1 - f) + P[p + q] * f, i = e + c * estep;
        eq[i] = mix(0); eq[i + 1] = mix(4); eq[i + 2] = mix(5);
        eq[i + 3] = Math.min(8, mix(2) ** -(2 + SPOT_SLOPE) / Math.max(0.05, Math.abs(z1 - z0) / P[a + 3])); c++;
    }
    for (; c < 2; c++) { const i = e + c * estep; eq[i] = 99; eq[i + 1] = 0; eq[i + 2] = 0; eq[i + 3] = 0; }
}
packRay.b1 = new Float64Array(4100); packRay.b2 = new Float64Array(4100); packRay.b3 = new Float64Array(4100); packRay.w = new Float64Array(6 * 64);
/** Infrared flare light falls as ν^−0.5: νF_ν ∝ ν^0.5 for flares (GRAVITY 2020, arXiv:2004.07185 §4). */
export const SPOT_SLOPE = 0.5;

/** shared: the gate's control, one pool of slots for all crossings. smax: how far out the map reaches, in shadow radii beyond the edge. */
export const mapSpec = ({ nIn = 40, nOut = 104, nPsi = 112, K = 12, smax = 4.2, shared = false } = {}) => ({ shared, nIn, nOut, nRow: nIn + nOut, nPsi, K, smax, yc: nIn / (nIn + nOut) });

/** Trace columns [c0, c1) of the map. Workers share the columns out; joinMap puts them together. */
export function traceColumns(opt, m, nu, spec, edge, c0, c1) {
    const { nRow, nPsi, K, yc, smax } = spec, w = c1 - c0, tr = makeTracer(opt), rate = gasFlow(opt.a, opt.mix).rate;
    const rays = new Float32Array(w * nRow * K * 4), high = new Float32Array(w * nRow * K), eq = new Float32Array(w * nRow * 2 * 4), tmp = new Float64Array(K * 5), te = new Float64Array(8);
    for (let c = c0; c < c1; c++) {
        const psi = (c + 0.5) / nPsi * 2 * Math.PI, rc = edgeAt(edge.r, psi);
        for (let j = 0; j < nRow; j++) {
            const rho = rc * (1 + rowToS((j + 0.5) / nRow, yc, smax));
            packRay(tr(edge.cx + rho * Math.cos(psi), edge.cy + rho * Math.sin(psi)), m, nu, rate, K, tmp, 0, 5, te, 0, 4, spec.shared ? [K, 0, 0] : undefined);
            const at = (c - c0 + j * w); for (let s = 0; s < K; s++) { for (let q = 0; q < 4; q++) rays[(s * nRow * w + at) * 4 + q] = tmp[s * 5 + q]; high[s * nRow * w + at] = tmp[s * 5 + 4]; }
            for (let s = 0; s < 2; s++) for (let q = 0; q < 4; q++) eq[(s * nRow * w + at) * 4 + q] = te[s * 4 + q];
        }
    }
    return { c0, c1, rays, high, eq };
}

/**
 * Columns → whole map. One extra column each side repeats the other end, so the
 * screen's interpolation never crosses the ψ = 0 seam. Azimuths are stored as
 * φ − side·ψ and unwrapped, so neighbours never differ by a whole turn.
 */
export function joinMap(parts, spec, edge, opt) {
    const { nRow, nPsi, K } = spec, W = nPsi + 2, side = Math.cos(opt.inc * Math.PI / 180) < 0 ? -1 : 1;
    const rays = new Float32Array(W * nRow * K * 4), high = new Float32Array(W * nRow * K), eq = new Float32Array(W * nRow * 8);
    for (const p of parts) for (const [src, dst, L, n] of [[p.rays, rays, K, 4], [p.high, high, K, 1], [p.eq, eq, 2, 4]]) { const w = p.c1 - p.c0; for (let s = 0; s < L; s++) for (let j = 0; j < nRow; j++) dst.set(src.subarray((s * nRow + j) * w * n, (s * nRow + j + 1) * w * n), ((s * nRow + j) * W + p.c0 + 1) * n); }
    // a slot with no light takes the place of the nearest one that has some, so nothing sweeps as it fades out
    for (let s = 0; s < K; s++) for (let c = 1; c <= nPsi; c++) { const at = (j) => ((s * nRow + j) * W + c) * 4, full = []; for (let j = 0; j < nRow; j++) if (!Number.isNaN(rays[at(j)])) full.push(j); let q = 0; for (let j = 0; j < nRow; j++) { if (!full.length) { rays[at(j)] = Math.log(20); rays[at(j) + 1] = 0; continue; } while (q + 1 < full.length && Math.abs(full[q + 1] - j) <= Math.abs(full[q] - j)) q++; if (full[q] !== j) { rays[at(j)] = rays[at(full[q])]; rays[at(j) + 1] = rays[at(full[q]) + 1]; high[at(j) / 4] = high[at(full[q]) / 4]; } } }
    for (let s = 0; s < K * nRow; s++) { high[s * W] = high[s * W + nPsi]; high[(s + 1) * W - 1] = high[s * W + 1]; }
    for (const [A, L] of [[rays, K], [eq, 2]]) for (let s = 0; s < L; s++) for (let j = nRow - 1; j >= 0; j--) {
        const row = (s * nRow + j) * W * 4;
        for (let c = 1; c <= nPsi; c++) { const i = row + c * 4 + 1, q = A[i] - side * (c - 0.5) / nPsi * 2 * Math.PI, ref = c > 1 ? A[i - 4] : j < nRow - 1 ? A[i + W * 4] : 0; A[i] = ref + wrap(q - ref); }
        A.copyWithin(row, row + nPsi * 4, row + (nPsi + 1) * 4); A.copyWithin(row + (nPsi + 1) * 4, row + 4, row + 8);
        A[row + 1] = A[row + 5] + wrap(A[row + 1] - A[row + 5]); const e = row + (nPsi + 1) * 4 + 1; A[e] = A[e - 4] + wrap(A[e] - A[e - 4]);
    }
    return { spec, edge, side, rays, high, eq, opt, W };
}

export function buildMap(opt, m, nu, spec = mapSpec()) {
    const edge = shadowEdge(opt, GRID.nEdge);
    return joinMap([traceColumns(opt, m, nu, spec, edge, 0, spec.nPsi)], spec, edge, opt);
}

/** Light arriving from map point (row j, column c) with slot gains gain(lnr, φ, height). The sum the shader does. */
export function sumSlots(map, j, c, gain = () => 1) {
    const { nRow, nPsi, K } = map.spec, psi = (c + 0.5) / nPsi * 2 * Math.PI; let I = 0, tau = 0;
    for (let s = 0; s < K; s++) {
        const i = ((s * nRow + j) * map.W + c + 1) * 4, A = map.rays, g = gain(A[i], A[i + 1] + map.side * psi, map.high[i / 4]), t = A[i + 3] * g;
        I += A[i + 2] * g * Math.exp(-tau) * (t < 1e-3 ? 1 - t / 2 : -Math.expm1(-t) / t); tau += t;
    }
    return I;
}
/** The averaged picture as a square raster (nearest map cell), for sizes, blurs and exposure. */
export function mapRaster(map, N, fov) {
    const { nRow, nPsi, yc, smax } = map.spec, I = new Float64Array(N * N), seen = new Map();
    for (let q = 0; q < N * N; q++) {
        const x = ((q % N + 0.5) / N - 0.5) * fov - map.edge.cx, y = (0.5 - (Math.floor(q / N) + 0.5) / N) * fov - map.edge.cy, psi = Math.atan2(y, x), s = Math.hypot(x, y) / edgeAt(map.edge.r, psi) - 1; if (s >= smax) continue;
        const j = Math.min(nRow - 1, Math.floor(sToRow(s, yc, smax) * nRow)), c = Math.floor(((psi / 2 / Math.PI) % 1 + 1) % 1 * nPsi) % nPsi, k = j * nPsi + c; if (!seen.has(k)) seen.set(k, sumSlots(map, j, c)); I[q] = seen.get(k);
    }
    return { N, fov, I };
}
/** Tilts at which the 3D view's exposure is worked out; the time-averaged picture is the same from i and 180° − i. */
export const TILTS = Object.freeze([1, 20, 40, 55, 70, 80, 90]);
/** Bright end of the averaged picture at tilt i, from the values at TILTS. */
export function brightAt(e, i) { const x = i > 90 ? 180 - i : i; let k = 0; while (k < TILTS.length - 2 && x > TILTS[k + 1]) k++; const f = Math.min(1, Math.max(0, (x - TILTS[k]) / (TILTS[k + 1] - TILTS[k]))); return e[k] ** (1 - f) * e[k + 1] ** f; }
/** Solid-angle weight of map point (j, c), in (GM/c²)². */
export function cellArea(map, j, c) {
    const { nRow, nPsi, yc, smax } = map.spec, rc = edgeAt(map.edge.r, (c + 0.5) / nPsi * 2 * Math.PI), a = 1 + rowToS(j / nRow, yc, smax), b = 1 + rowToS((j + 1) / nRow, yc, smax);
    return rc * rc * Math.abs(b * b - a * a) / 2 * 2 * Math.PI / nPsi;
}
