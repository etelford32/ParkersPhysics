/**
 * lens-map.js — the traced picture packed so a screen can animate it (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * Tracing light through Kerr spacetime takes seconds; the gas moves every
 * frame. But for a fixed hole and direction the RAYS never change, so they
 * are traced once, here, and each is boiled down to K slots holding equal
 * shares of the light that reaches us from it:
 *
 *     ln r · azimuth (light delay folded in) · emission · optical depth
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
import { makeTracer, shadowEdge, plasma, emissivity, planck, gasFlow, STRIDE, RG_CM } from './flow.js';

export const GRID = Object.freeze({ nEdge: 96, q: 4, smax: 4.2 });
const wrap = (x) => x - 2 * Math.PI * Math.round(x / 2 / Math.PI);

/** Texture row fraction (0 centre … yc the shadow's edge … 1 outside) → distance from the centre, in edge radii. */
export function rowToS(y, yc) {
    const E = Math.exp(GRID.q) - 1;
    return y < yc ? -Math.expm1(GRID.q * (1 - y / yc)) / E : GRID.smax * Math.expm1(GRID.q * (y - yc) / (1 - yc)) / E;
}
export function sToRow(s, yc) {
    const E = Math.exp(GRID.q) - 1;
    return s < 0 ? yc * (1 - Math.log1p(-s * E) / GRID.q) : yc + (1 - yc) * Math.log1p(s * E / GRID.smax) / GRID.q;
}
export const edgeAt = (r, psi) => { const n = r.length, q = ((psi / 2 / Math.PI) % 1 + 1) % 1 * n, k = Math.floor(q) % n, f = q - Math.floor(q); return r[k] * (1 - f) + r[(k + 1) % n] * f; };

/** One ray → K slots into out[o…] (4 numbers each) and up to 2 crossings of the equator into eq[e…]. */
export function packRay(ray, m, nu, rate, K, out, o, step, eq, e, estep) {
    const P = ray.path, N = ray.n, dI = packRay.b1, src = packRay.b2, dT = packRay.b3; let tau = 0, tot = 0;
    for (let k = 0; k < N; k++) {
        const p = k * STRIDE, g = tau < 14 ? plasma(m, P[p], P[p + 1]) : null; dI[k] = src[k] = dT[k] = 0; if (!g) continue;
        const inv = P[p + 2], ve = nu * inv, j = emissivity(ve, g.ne, g.Th, g.B); if (j < 1e-60) continue;
        const dl = P[p + 3] * RG_CM; src[k] = j / (inv * inv) * dl; dT[k] = j / planck(ve, g.Th) * inv * dl;
        dI[k] = src[k] * Math.exp(-tau) * (dT[k] < 1e-3 ? 1 : -Math.expm1(-dT[k]) / dT[k]); tau += dT[k]; tot += dI[k];
    }
    const at = (s) => o + s * step;
    for (let s = 0; s < K; s++) out[at(s) + 2] = out[at(s) + 3] = NaN;
    const W = packRay.w; W.fill(0, 0, K * 5); let cum = 0;
    if (tot > 0) for (let k = 0; k < N; k++) {
        if (!dI[k] && !dT[k]) continue; const p = k * STRIDE, s = Math.min(K - 1, Math.floor((cum + dI[k] / 2) / tot * K)) * 5; cum += dI[k];
        W[s] += dI[k]; W[s + 1] += dI[k] * Math.log(P[p]); W[s + 2] += dI[k] * (P[p + 4] + rate(P[p]) * P[p + 5]); W[s + 3] += src[k]; W[s + 4] += dT[k];
    }
    let lr = Math.log(20), ph = N ? P[4] : 0, first = -1; for (let s = 0; s < K; s++) if (W[s * 5] > 0) { first = s; break; }
    if (first > 0) { lr = W[first * 5 + 1] / W[first * 5]; ph = W[first * 5 + 2] / W[first * 5]; }
    for (let s = 0; s < K; s++) {
        const w = W[s * 5]; if (w > 0) { lr = W[s * 5 + 1] / w; ph = W[s * 5 + 2] / w; }
        const a = at(s); out[a] = lr; out[a + 1] = ph; out[a + 2] = W[s * 5 + 3]; out[a + 3] = W[s * 5 + 4];
    }
    let c = 0;
    for (let k = 1; k < N && c < 2; k++) {
        const p = k * STRIDE, a = p - STRIDE, z0 = P[a] * P[a + 1], z1 = P[p] * P[p + 1]; if (z0 * z1 > 0 || z0 === z1) continue;
        const f = z0 / (z0 - z1), mix = (q) => P[a + q] * (1 - f) + P[p + q] * f, i = e + c * estep;
        eq[i] = mix(0); eq[i + 1] = mix(4); eq[i + 2] = mix(5);
        eq[i + 3] = Math.min(8, mix(2) ** -(2 + SPOT_SLOPE) / Math.max(0.05, Math.abs(z1 - z0) / P[a + 3])); c++;
    }
    for (; c < 2; c++) { const i = e + c * estep; eq[i] = 99; eq[i + 1] = 0; eq[i + 2] = 0; eq[i + 3] = 0; }
}
packRay.b1 = new Float64Array(4100); packRay.b2 = new Float64Array(4100); packRay.b3 = new Float64Array(4100); packRay.w = new Float64Array(5 * 64);
/** Infrared flare light falls as ν^−0.5: νF_ν ∝ ν^0.5 for flares (GRAVITY 2020, arXiv:2004.07185 §4). */
export const SPOT_SLOPE = 0.5;

export const mapSpec = ({ nIn = 48, nOut = 112, nPsi = 128, K = 12 } = {}) => ({ nIn, nOut, nRow: nIn + nOut, nPsi, K, yc: nIn / (nIn + nOut) });

/** Trace columns [c0, c1) of the map. Workers share the columns out; joinMap puts them together. */
export function traceColumns(opt, m, nu, spec, edge, c0, c1) {
    const { nRow, nPsi, K, yc } = spec, w = c1 - c0, tr = makeTracer(opt), rate = gasFlow(opt.a, opt.mix).rate;
    const rays = new Float32Array(w * nRow * K * 4), eq = new Float32Array(w * nRow * 2 * 4), tmp = new Float64Array(K * 4), te = new Float64Array(8);
    for (let c = c0; c < c1; c++) {
        const psi = (c + 0.5) / nPsi * 2 * Math.PI, rc = edgeAt(edge.r, psi);
        for (let j = 0; j < nRow; j++) {
            const rho = rc * (1 + rowToS((j + 0.5) / nRow, yc));
            packRay(tr(edge.cx + rho * Math.cos(psi), edge.cy + rho * Math.sin(psi)), m, nu, rate, K, tmp, 0, 4, te, 0, 4);
            const at = (c - c0 + j * w); for (let s = 0; s < K; s++) for (let q = 0; q < 4; q++) rays[(s * nRow * w + at) * 4 + q] = tmp[s * 4 + q];
            for (let s = 0; s < 2; s++) for (let q = 0; q < 4; q++) eq[(s * nRow * w + at) * 4 + q] = te[s * 4 + q];
        }
    }
    return { c0, c1, rays, eq };
}

/** Columns → whole map; azimuths made continuous across it (stored as φ − side·ψ so they close on themselves). */
export function joinMap(parts, spec, edge, opt) {
    const { nRow, nPsi, K } = spec, side = Math.cos(opt.inc * Math.PI / 180) < 0 ? -1 : 1;
    const rays = new Float32Array(nPsi * nRow * K * 4), eq = new Float32Array(nPsi * nRow * 8); let top = 0;
    for (const p of parts) for (const [src, dst, L] of [[p.rays, rays, K], [p.eq, eq, 2]]) { const w = p.c1 - p.c0; for (let s = 0; s < L; s++) for (let j = 0; j < nRow; j++) dst.set(src.subarray((s * nRow + j) * w * 4, (s * nRow + j + 1) * w * 4), ((s * nRow + j) * nPsi + p.c0) * 4); }
    for (const [A, L] of [[rays, K], [eq, 2]]) for (let s = 0; s < L; s++) for (let j = nRow - 1; j >= 0; j--) for (let c = 0; c < nPsi; c++) {
        const i = ((s * nRow + j) * nPsi + c) * 4 + 1, psi = (c + 0.5) / nPsi * 2 * Math.PI; let q = A[i] - side * psi;
        const ref = c > 0 ? A[i - 4] : j < nRow - 1 ? A[i + nPsi * 4] : 0; A[i] = ref + wrap(q - ref);
    }
    for (let q = 2; q < rays.length; q += 4) top = Math.max(top, rays[q]);
    return { spec, edge, side, rays, eq, opt };
}

export function buildMap(opt, m, nu, spec = mapSpec()) {
    const edge = shadowEdge(opt, GRID.nEdge);
    return joinMap([traceColumns(opt, m, nu, spec, edge, 0, spec.nPsi)], spec, edge, opt);
}

/** Light arriving from map point (row j, column c) with slot gains gain(lnr, φ). The sum the shader does. */
export function sumSlots(map, j, c, gain = () => 1) {
    const { nRow, nPsi, K } = map.spec, psi = (c + 0.5) / nPsi * 2 * Math.PI; let I = 0, tau = 0;
    for (let s = 0; s < K; s++) {
        const i = ((s * nRow + j) * nPsi + c) * 4, A = map.rays, g = gain(A[i], A[i + 1] + map.side * psi), t = A[i + 3] * g;
        I += A[i + 2] * g * Math.exp(-tau) * (t < 1e-3 ? 1 - t / 2 : -Math.expm1(-t) / t); tau += t;
    }
    return I;
}
/** Solid-angle weight of map point (j, c), in (GM/c²)². */
export function cellArea(map, j, c) {
    const { nRow, nPsi, yc } = map.spec, rc = edgeAt(map.edge.r, (c + 0.5) / nPsi * 2 * Math.PI), a = 1 + rowToS(j / nRow, yc), b = 1 + rowToS((j + 1) / nRow, yc);
    return rc * rc * Math.abs(b * b - a * a) / 2 * 2 * Math.PI / nPsi;
}
