/**
 * observables.js — measure a picture the way the telescopes measured theirs (PURE)
 * ════════════════════════════════════════════════════════════════════════
 * Input: {N, fov, I} from flow.js raster(), sides in GM/c². Outputs in μas,
 * Gλ and fractions. Gate: node tests/sgra-flow.mjs.
 *
 * ring() follows the EHT's own ring extractor (REx, Paper III §3): the centre
 * is where the radius of peak brightness varies least round the ring; diameter
 * = twice the mean peak radius; width = full width at half maximum of the
 * profile; asymmetry A = first Fourier mode of brightness round the ring.
 */
import { RG_MUAS, MUAS_RAD } from './flow.js';

/** Visibility at (u east, v north) in Gλ of a picture whose up is position angle paDeg. Returns [re, im], unit total flux. */
export function visibility(im, uG, vG, paDeg = 0) {
    const { I, N, fov } = im, s = fov * RG_MUAS * MUAS_RAD / N, p = paDeg * Math.PI / 180, c = Math.cos(p), q = Math.sin(p);
    // right on the picture is WEST when up is north; rotate (u,v) into picture axes
    const kx = 2 * Math.PI * 1e9 * (-uG * c + vG * q) * s, ky = 2 * Math.PI * 1e9 * (uG * q + vG * c) * s;
    const cx = new Float64Array(N), sx = new Float64Array(N), cy = new Float64Array(N), sy = new Float64Array(N);
    for (let i = 0; i < N; i++) { const a = kx * (i - N / 2 + 0.5), b = ky * (N / 2 - i - 0.5); cx[i] = Math.cos(a); sx[i] = Math.sin(a); cy[i] = Math.cos(b); sy[i] = Math.sin(b); }
    let re = 0, ii = 0, S = 0;
    for (let j = 0; j < N; j++) {
        let a = 0, b = 0, t = 0; for (let i = 0; i < N; i++) { const v = I[j * N + i]; a += v * cx[i]; b += v * sx[i]; t += v; }
        re += a * cy[j] - b * sy[j]; ii += a * sy[j] + b * cy[j]; S += t;
    }
    return [re / S, -ii / S];
}
export const visAmp = (im, u, v, pa) => Math.hypot(...visibility(im, u, v, pa));

/** Interstellar scattering at 1.3 mm (EHT Paper II: 23.6 × 12.1 μas at PA 82°): the factor it leaves at (u, v) Gλ. */
export const SCATTER = Object.freeze({ maj: 23.6, min: 12.1, pa: 82 });
export function scatterFactor(uG, vG, k = SCATTER) {
    const t = k.pa * Math.PI / 180, a = (uG * Math.sin(t) + vG * Math.cos(t)) * 1e9, b = (uG * Math.cos(t) - vG * Math.sin(t)) * 1e9;
    return Math.exp(-(Math.PI ** 2) / (4 * Math.LN2) * ((a * k.maj * MUAS_RAD) ** 2 + (b * k.min * MUAS_RAD) ** 2));
}

/** Second-moment size: FWHM of the equivalent Gaussian along major and minor axes, and the centroid (μas, picture axes). */
export function moments(im) {
    const { I, N, fov } = im, s = fov * RG_MUAS / N; let S = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = I[j * N + i], X = (i - N / 2 + 0.5) * s, Yy = (N / 2 - j - 0.5) * s; S += v; x += v * X; y += v * Yy; xx += v * X * X; yy += v * Yy * Yy; xy += v * X * Yy; }
    x /= S; y /= S; xx = xx / S - x * x; yy = yy / S - y * y; xy = xy / S - x * y;
    const t = (xx + yy) / 2, d = Math.hypot((xx - yy) / 2, xy), k = Math.sqrt(8 * Math.LN2);
    return { maj: k * Math.sqrt(t + d), min: k * Math.sqrt(Math.max(t - d, 0)), x, y };
}

/** Circular Gaussian blur, FWHM in μas. */
export function blur(im, fwhm) {
    const { I, N, fov } = im, s = fwhm / 2.354820045 / (fov * RG_MUAS / N), R = Math.ceil(3 * s), k = []; let S = 0;
    for (let i = -R; i <= R; i++) { const v = Math.exp(-i * i / 2 / s / s); k.push(v); S += v; }
    const pass = (src, dx, dy) => { const o = new Float64Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let v = 0; for (let q = -R; q <= R; q++) { const a = i + q * dx, b = j + q * dy; if (a >= 0 && b >= 0 && a < N && b < N) v += src[b * N + a] * k[q + R]; } o[j * N + i] = v / S; } return o; };
    return { ...im, I: pass(pass(I, 1, 0), 0, 1) };
}

export function ring(im) {
    const { I, N, fov } = im, s = fov * RG_MUAS / N, K = 36, cs = [], sn = [];
    for (let k = 0; k < K; k++) { cs.push(Math.cos(2 * Math.PI * k / K)); sn.push(Math.sin(2 * Math.PI * k / K)); }
    const S = (x, y) => { const i = x / s + N / 2 - 0.5, j = N / 2 - 0.5 - y / s, a = Math.floor(i), b = Math.floor(j); if (a < 0 || b < 0 || a >= N - 1 || b >= N - 1) return 0; const u = i - a, w = j - b; return (I[b * N + a] * (1 - u) + I[b * N + a + 1] * u) * (1 - w) + (I[(b + 1) * N + a] * (1 - u) + I[(b + 1) * N + a + 1] * u) * w; };
    const prof = (cx, cy) => { const pk = [], lum = []; for (let k = 0; k < K; k++) { let b = -1, rb = 0; for (let r = 5; r < 60; r += 0.5) { const v = S(cx + r * cs[k], cy + r * sn[k]); if (v > b) { b = v; rb = r; } } pk.push(rb); lum.push(b); } const m = pk.reduce((a, b) => a + b) / K; return { m, sd: Math.sqrt(pk.reduce((a, b) => a + (b - m) ** 2, 0) / K), lum, cx, cy }; };
    let best = null; const go = (x0, y0, w, d) => { for (let x = x0 - w; x <= x0 + w + 1e-9; x += d) for (let y = y0 - w; y <= y0 + w + 1e-9; y += d) { const p = prof(x, y); if (!best || p.sd / p.m < best.sd / best.m) best = p; } };
    go(0, 0, 14, 3.5); go(best.cx, best.cy, 2.5, 1.25);
    const mean = best.lum.reduce((a, b) => a + b) / K; let c1 = 0, s1 = 0; best.lum.forEach((v, k) => { c1 += v * cs[k]; s1 += v * sn[k]; });
    const rp = []; for (let r = 0; r < 90; r += 0.5) { let v = 0; for (let k = 0; k < K; k++) v += S(best.cx + r * cs[k], best.cy + r * sn[k]); rp.push(v / K); }
    let p = rp.indexOf(Math.max(...rp)), hi = p, lo = p; while (hi < rp.length - 1 && rp[hi] > rp[p] / 2) hi++; while (lo > 0 && rp[lo] > rp[p] / 2) lo--;
    return { d: 2 * best.m, wd: (hi - lo) * 0.5 / (2 * best.m), A: Math.hypot(c1, s1) / K / mean, dir: Math.atan2(s1, c1), depth: 1 - S(best.cx, best.cy) / mean, cx: best.cx, cy: best.cy };
}

/** First minimum of |V| (Gλ) and the median |V| over 6–8 Gλ, along four directions, scattering removed (EHT Paper V §2.1). */
export function dips(im) {
    let nul = null, high = 0;
    for (const pa of [0, 45, 90, 135]) {
        const s = Math.sin(pa * Math.PI / 180), c = Math.cos(pa * Math.PI / 180); let p = 1;
        for (let u = 1.5; u < 5; u += 0.1) { const v = visAmp(im, u * s, u * c); if (v > p) { const f = u - 0.1; if (nul == null || Math.abs(f - 3) < Math.abs(nul - 3)) nul = f; break; } p = v; }
        const L = [6, 6.5, 7, 7.5, 8].map((u) => visAmp(im, u * s, u * c)).sort((a, b) => a - b); high = Math.max(high, L[2]);
    }
    return { nul, high };
}
