/**
 * Colour-matching EarthView's imagery tiers (EARTHVIEW_TERRAIN_ZOOM_PLAN.md 2.2).
 *
 * PURE: no DOM, no fetch. Used by js/earth-fine-inset.js to match
 *   the 10 m Sentinel-2 mosaic to the 30 m HLS composite beneath it, and
 *   the 30 m HLS composite to the daily VIIRS picture beneath that,
 * so that zooming in SHARPENS the picture instead of changing its colour.
 *
 * THE MODEL: one gain and one offset per channel, fine' = g·fine + o, in
 * 8-bit sRGB values (an offset is roughly haze; a gain roughly a different
 * stretch or sun). It is fitted on BLOCK MEANS — both pictures averaged over
 * the same lat/lon boxes, a few coarse pixels across — so a pixel of
 * misregistration and the difference in resolution do not enter the fit;
 * only the colour does. The finer tier keeps every bit of its detail.
 *
 * THE FIT IS ROBUST, and that is load-bearing: the tiers are different
 * days (a 45-day median against yesterday's swath, a 75-day mosaic against
 * a 45-day median), so clouds, cloud shadows, snow and a filled reservoir
 * differ between them. A plain least-squares line chases those blocks
 * (the gate's negative control). Blocks whose residual exceeds
 * TRIM_SIGMA robust σ in ANY channel are dropped and the line refitted,
 * three times. A fit that keeps too few blocks, or whose gain/offset is
 * implausible, is REFUSED (`ok: false`, identity) and says why — the tiers
 * are then drawn as they are, never pulled toward a bad match.
 *
 * MEASURED ON REAL TILES (2026-12-21, live GIBS + our mosaic, 120 m / 500 m blocks):
 *   Denver  10 m → 30 m  gain 0.43–0.48, offset +73…+80, 2946/3072 kept, ΔE 12.7 → 4.2
 *           30 m → VIIRS REFUSED: gain −0.02…−0.05 (yesterday's swath was snow/cloud-bright)
 *   Giza    10 m → 30 m  gain 0.30–0.38, offset +50…+65, 5420/6144 kept, ΔE 26.3 → 2.5
 *           30 m → VIIRS gain 0.56–0.92, offset −24…+33, 3385/3976 kept, ΔE 15.4 → 3.2
 * i.e. our 10 m mosaic (ESA's TCI stretch) carries 2–3× the contrast of GIBS's
 * HLS rendering. Matching DOWN therefore makes every 10 m view as pale as the
 * 30 m one — so this per-window MATCH-DOWN is only an A/B (`?tiermatch=down`).
 * The owner chose the 10 m look (2026-12-21): the DEFAULT is the pooled tone
 * curve at the bottom of this file, which tones the 30 m tier UP to it.
 * A single VIIRS day is a weather-dependent reference; a negative gain means
 * the two pictures are of different weather, never a colour, and is refused.
 *
 * ONE FIT PER WINDOW, not per tile: the caller pools the block pairs of
 * every tile it has, so adjacent tiles get the same transform and no seam
 * appears between them.
 */

export const TRIM_SIGMA   = 2.5;     // robust σ beyond which a block is a change, not colour
export const TRIM_ROUNDS  = 3;
export const MIN_BLOCKS   = 48;      // fewer kept blocks than this: no fit
export const MIN_KEPT     = 0.5;     // share of blocks the fit must keep
export const GAIN_RANGE   = [0.2, 5];    // real tiers differ by up to ~3× in contrast (measured)
export const OFFSET_MAX   = 160;     // 8-bit levels
export const MIN_SPREAD   = 4;       // fine-channel σ below this (a flat scene): offset only

/**
 * Block means of a FINE picture and the COARSE picture under it.
 * fine/coarse: { data: RGBA (straight alpha), w, h, bounds: {latMin, latSpan, lonMin, lonSpan} }
 * (row 0 is the NORTH edge, as every GIBS-grid canvas here.)
 * blockPx: block size in fine pixels. A block counts only where every fine pixel
 * in it is opaque and the coarse pixels under it (their centres in the block's
 * box; or the one under its centre when the block is smaller than a coarse pixel)
 * are all opaque.
 * Returns { f: Float32Array(3n), c: Float32Array(3n), n }.
 */
export function pairBlocks(fine, coarse, blockPx) {
    const bw = Math.floor(fine.w / blockPx), bh = Math.floor(fine.h / blockPx);
    const f = new Float32Array(bw * bh * 3), c = new Float32Array(bw * bh * 3);
    const fb = fine.bounds, cb = coarse.bounds;
    const fDegX = fb.lonSpan / fine.w, fDegY = fb.latSpan / fine.h;
    const cPxX = coarse.w / cb.lonSpan, cPxY = coarse.h / cb.latSpan;
    // fine column → coarse column, with the antimeridian folded
    let dLon = fb.lonMin - cb.lonMin;
    dLon = ((dLon % 360) + 540) % 360 - 180;
    const latTopF = fb.latMin + fb.latSpan, latTopC = cb.latMin + cb.latSpan;
    let n = 0;
    const fd = fine.data, cd = coarse.data;
    for (let by = 0; by < bh; by++) {
        for (let bx = 0; bx < bw; bx++) {
            // fine mean
            let r = 0, g = 0, b = 0, bad = false;
            for (let y = by * blockPx; y < (by + 1) * blockPx && !bad; y++) {
                let i = (y * fine.w + bx * blockPx) * 4;
                for (let x = 0; x < blockPx; x++, i += 4) {
                    if (fd[i + 3] < 255) { bad = true; break; }
                    r += fd[i]; g += fd[i + 1]; b += fd[i + 2];
                }
            }
            if (bad) continue;
            // the block's box in coarse pixel coordinates
            const x0 = (dLon + bx * blockPx * fDegX) * cPxX;
            const x1 = (dLon + (bx + 1) * blockPx * fDegX) * cPxX;
            const y0 = (latTopC - (latTopF - by * blockPx * fDegY)) * cPxY;
            const y1 = (latTopC - (latTopF - (by + 1) * blockPx * fDegY)) * cPxY;
            let cx0 = Math.ceil(x0 - 0.5), cx1 = Math.floor(x1 - 0.5);
            let cy0 = Math.ceil(y0 - 0.5), cy1 = Math.floor(y1 - 0.5);
            if (cx1 < cx0) cx0 = cx1 = Math.floor((x0 + x1) / 2);
            if (cy1 < cy0) cy0 = cy1 = Math.floor((y0 + y1) / 2);
            if (cx0 < 0 || cy0 < 0 || cx1 >= coarse.w || cy1 >= coarse.h) continue;
            let R = 0, G = 0, B = 0, m = 0;
            for (let y = cy0; y <= cy1 && !bad; y++) {
                let i = (y * coarse.w + cx0) * 4;
                for (let x = cx0; x <= cx1; x++, i += 4) {
                    if (cd[i + 3] < 255) { bad = true; break; }
                    R += cd[i]; G += cd[i + 1]; B += cd[i + 2]; m++;
                }
            }
            if (bad || !m) continue;
            const k = blockPx * blockPx;
            f[n * 3] = r / k; f[n * 3 + 1] = g / k; f[n * 3 + 2] = b / k;
            c[n * 3] = R / m; c[n * 3 + 1] = G / m; c[n * 3 + 2] = B / m;
            n++;
        }
    }
    return { f: f.subarray(0, n * 3), c: c.subarray(0, n * 3), n };
}

/** Concatenate several pairBlocks results (one window = one pool). */
export function poolPairs(list) {
    const n = list.reduce((s, p) => s + p.n, 0);
    const f = new Float32Array(n * 3), c = new Float32Array(n * 3);
    let o = 0;
    for (const p of list) { f.set(p.f, o); c.set(p.c, o); o += p.n * 3; }
    return { f, c, n };
}

function lineFit(f, c, keep, ch) {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < keep.length; i++) {
        if (!keep[i]) continue;
        const x = f[i * 3 + ch], y = c[i * 3 + ch];
        n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const mx = sx / n, my = sy / n;
    const vx = sxx / n - mx * mx, cov = sxy / n - mx * my;
    if (vx < MIN_SPREAD * MIN_SPREAD) return { g: 1, o: my - mx };
    const g = cov / vx;
    return { g, o: my - g * mx };
}

const THEIL_SEN_MAX = 300;   // blocks sampled for the start (≈ 45 000 pairs)
function theilSen(f, c, n, ch) {
    const step = Math.max(1, Math.floor(n / THEIL_SEN_MAX));
    const xs = [], ys = [];
    for (let i = 0; i < n; i += step) { xs.push(f[i * 3 + ch]); ys.push(c[i * 3 + ch]); }
    const slopes = [];
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
        const dx = xs[j] - xs[i];
        if (Math.abs(dx) >= 1) slopes.push((ys[j] - ys[i]) / dx);
    }
    let sx = 0; for (const x of xs) sx += x; const mx = sx / xs.length;
    let vx = 0; for (const x of xs) vx += (x - mx) ** 2; vx /= xs.length;
    const g = (slopes.length && vx >= MIN_SPREAD * MIN_SPREAD) ? median(slopes) : 1;
    return { g, o: median(xs.map((x, i) => ys[i] - g * x)) };
}

function momentFit(f, c, keep, ch) {
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < keep.length; i++) {
        if (!keep[i]) continue;
        const x = f[i * 3 + ch], y = c[i * 3 + ch];
        n++; sx += x; sy += y; sxx += x * x; syy += y * y;
    }
    const mx = sx / n, my = sy / n;
    const vx = sxx / n - mx * mx, vy = syy / n - my * my;
    if (vx < MIN_SPREAD * MIN_SPREAD) return { g: 1, o: my - mx };
    const g = Math.sqrt(Math.max(vy, 0) / vx);
    return { g, o: my - g * mx };
}

/** The inverse transform of a fit (moved ↔ reference). */
export function invertFit(fit) {
    const gain = fit.gain.map(g => 1 / g), offset = fit.offset.map((o, ch) => -o / fit.gain[ch]);
    return { ...fit, gain, offset };
}

function median(a) {
    const s = Array.from(a).sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Fit fine → coarse. Returns { ok, reason, gain[3], offset[3], n, kept,
 * before, after } where before/after are the mean ΔE (CIE76) over the KEPT
 * blocks without and with the fit. `robust: false` is the negative control.
 */
export function fitTierMatch(pairs, { robust = true, estimator = 'line' } = {}) {
    const { f, c, n } = pairs;
    const ident = { gain: [1, 1, 1], offset: [0, 0, 0] };
    if (n < MIN_BLOCKS) return { ok: false, reason: 'too-few-blocks', ...ident, n, kept: 0, before: NaN, after: NaN };
    const keep = new Uint8Array(n).fill(1);
    // Start from a Theil–Sen line (breakdown ~29 %): a least-squares start is
    // dragged so far by a cloud field that the cloud blocks then sit INSIDE the
    // trimming band of the bad line and are never dropped (measured on the gate).
    let fit = [0, 1, 2].map(ch => (robust ? theilSen(f, c, n, ch) : lineFit(f, c, keep, ch)));
    for (let round = 0; robust && round < TRIM_ROUNDS; round++) {
        const res = [[], [], []];
        for (let i = 0; i < n; i++) for (let ch = 0; ch < 3; ch++) res[ch].push(c[i * 3 + ch] - (fit[ch].g * f[i * 3 + ch] + fit[ch].o));
        const sig = res.map(r => {
            const md = median(r);
            return Math.max(1.5, 1.4826 * median(r.map(v => Math.abs(v - md))));
        });
        const mds = res.map(median);
        let changed = false;
        for (let i = 0; i < n; i++) {
            const k = (Math.abs(res[0][i] - mds[0]) <= TRIM_SIGMA * sig[0]
                    && Math.abs(res[1][i] - mds[1]) <= TRIM_SIGMA * sig[1]
                    && Math.abs(res[2][i] - mds[2]) <= TRIM_SIGMA * sig[2]) ? 1 : 0;
            if (k !== keep[i]) { keep[i] = k; changed = true; }
        }
        let kn = 0; for (let i = 0; i < n; i++) kn += keep[i];
        if (kn < MIN_BLOCKS) break;
        fit = [0, 1, 2].map(ch => lineFit(f, c, keep, ch));
        if (!changed) break;
    }
    let kept = 0; for (let i = 0; i < n; i++) kept += keep[i];
    // 'moments' = histogram matching on the KEPT blocks (the robust line only
    // decides which blocks are the same ground): gain = σ_ref / σ_moved, so the
    // fit is SYMMETRIC — swapping the two pictures gives exactly its inverse.
    // The 'line' (least squares of the reference on the moved picture) is
    // biased toward 0 by anything that scatters the moved picture's block
    // means — noise, a sharper picture's texture — so it is NOT a colour
    // transform between two looks (measured on real tiles: see the header).
    if (estimator === 'moments' && kept >= MIN_BLOCKS) fit = [0, 1, 2].map(ch => momentFit(f, c, keep, ch));
    const gain = fit.map(x => x.g), offset = fit.map(x => x.o);
    const { before, after } = matchDeltaE(pairs, { gain, offset }, keep);
    const out = { gain, offset, n, kept, before, after };
    if (kept < MIN_BLOCKS || kept < MIN_KEPT * n) return { ok: false, reason: 'scenes-disagree', ...out, ...ident };
    if (gain.some(g => !(g >= GAIN_RANGE[0] && g <= GAIN_RANGE[1])) || offset.some(o => !(Math.abs(o) <= OFFSET_MAX))) {
        return { ok: false, reason: 'implausible', ...out, ...ident, fitted: { gain, offset } };
    }
    return { ok: true, reason: null, ...out };
}

/** 256-entry lookup per channel for a fit (identity when not ok). */
export function matchLut(fit) {
    const lut = new Uint8ClampedArray(768);
    for (let ch = 0; ch < 3; ch++) {
        const g = fit.ok ? fit.gain[ch] : 1, o = fit.ok ? fit.offset[ch] : 0;
        for (let v = 0; v < 256; v++) lut[ch * 256 + v] = Math.round(g * v + o);
    }
    return lut;
}

/** Apply a fit to RGBA in place (alpha untouched). */
export function applyTierMatch(data, fit) {
    if (!fit.ok) return data;
    const lut = matchLut(fit);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = lut[data[i]]; data[i + 1] = lut[256 + data[i + 1]]; data[i + 2] = lut[512 + data[i + 2]];
    }
    return data;
}

// ── ΔE ─────────────────────────────────────────────────────────────────────
function lin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
function labF(t) { return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116; }
/** sRGB 8-bit → CIE L*a*b* (D65). */
export function srgbToLab(r, g, b) {
    const R = lin(Math.min(255, Math.max(0, r))), G = lin(Math.min(255, Math.max(0, g))), B = lin(Math.min(255, Math.max(0, b)));
    const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    const fx = labF(X), fy = labF(Y), fz = labF(Z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
export function deltaE76(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

/** Mean ΔE between coarse and fine block means, before and after a fit, over `keep` (default all). */
export function matchDeltaE(pairs, fit, keep = null) {
    const { f, c, n } = pairs;
    let sb = 0, sa = 0, m = 0;
    for (let i = 0; i < n; i++) {
        if (keep && !keep[i]) continue;
        const C = srgbToLab(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
        const F = [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]];
        sb += deltaE76(C, srgbToLab(...F));
        sa += deltaE76(C, srgbToLab(...F.map((v, ch) => fit.gain[ch] * v + fit.offset[ch])));
        m++;
    }
    return { before: m ? sb / m : NaN, after: m ? sa / m : NaN };
}

/** One line for the LOD readout. */
export function describeMatch(fit) {
    if (!fit || fit.reason === 'off') return '';
    if (fit.look) return fit.ok ? `toned to the 10 m look (${fit.look})` : `not toned (${fit.reason})`;
    if (!fit.ok) return `colour not matched (${fit.reason})`;
    return `colour-matched: ΔE ${fit.before.toFixed(1)} → ${fit.after.toFixed(1)} on ${fit.kept}/${fit.n} blocks`;
}

/* ── THE 10 m LOOK FOR THE 30 m TIER (plan 2.2, owner decision 2026-12-21: "match UP") ──
 *
 * The tiers share our 10 m mosaic's look (ESA's TCI stretch), so the 30 m HLS
 * composite is TONED UP to it — the 10 m tiles are never touched. A per-window
 * line cannot do it: the 30 m view has no 10 m tiles to fit against, and the
 * relation is not a line anyway (TCI saturates bright ground; measured per-place
 * gains ran 0.5–2.5). It is ONE MONOTONE CURVE PER CHANNEL, pooled over block
 * pairs from many places (scripts/build-tier-looks.mjs bakes it from real
 * tiles): each moved value's bin holds the MEDIAN of the reference values seen
 * with it (robust to clouds and changed ground the way trimming is for the
 * line), bins with fewer than `minBin` blocks are left out, the medians are
 * made non-decreasing by pool-adjacent-violators weighted by bin count (a tone
 * curve that reverses would invert contrast), and values between knots are
 * interpolated linearly. Below the first knot the curve runs at slope 1 (held
 * ≥ 0); above the last it is HELD — what the pairs show there is saturation.
 */
export const CURVE_MIN_BIN = 5;

/** Fit the per-channel curve. `pairsList`: [{ f: moved, c: reference, n }]. */
export function fitToneCurve(pairsList, { minBin = CURVE_MIN_BIN } = {}) {
    const lut = [];
    const knots = [];
    let n = 0;
    for (const p of pairsList) n += p.n;
    for (let ch = 0; ch < 3; ch++) {
        const bins = Array.from({ length: 256 }, () => []);
        for (const p of pairsList) for (let i = 0; i < p.n; i++) {
            const v = Math.max(0, Math.min(255, Math.round(p.f[i * 3 + ch])));
            bins[v].push(p.c[i * 3 + ch]);
        }
        const blocks = [];
        for (let v = 0; v < 256; v++) {
            const b = bins[v];
            if (b.length < minBin) continue;
            b.sort((a, c) => a - c);
            const m = b.length & 1 ? b[b.length >> 1] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2;
            blocks.push({ x0: v, x1: v, xw: v * b.length, y: m, w: b.length });
            while (blocks.length > 1 && blocks[blocks.length - 2].y > blocks[blocks.length - 1].y) {
                const q = blocks.pop(), a = blocks.pop();
                blocks.push({ x0: a.x0, x1: q.x1, xw: a.xw + q.xw, y: (a.y * a.w + q.y * q.w) / (a.w + q.w), w: a.w + q.w });
            }
        }
        if (blocks.length < 2) return { ok: false, reason: 'too-few-blocks', n };
        // a pooled block's knot sits at its count-weighted mean value
        const kx = blocks.map(b => b.xw / b.w), ky = blocks.map(b => b.y);
        const L = new Uint8Array(256);
        let j = 0;
        for (let v = 0; v < 256; v++) {
            let y;
            if (v <= kx[0]) y = ky[0] + (v - kx[0]);
            else if (v >= kx[kx.length - 1]) y = ky[ky.length - 1];
            else {
                while (kx[j + 1] < v) j++;
                y = ky[j] + (v - kx[j]) / (kx[j + 1] - kx[j]) * (ky[j + 1] - ky[j]);
            }
            L[v] = Math.max(0, Math.min(255, Math.round(y)));
        }
        lut.push(L);
        knots.push(kx.length);
    }
    return { ok: true, lut, knots, n };
}

/** Apply a curve (three 256-entry LUTs) to RGBA in place; alpha untouched. */
export function applyToneCurve(data, lut) {
    if (!lut) return data;
    for (let i = 0; i < data.length; i += 4) {
        data[i] = lut[0][data[i]]; data[i + 1] = lut[1][data[i + 1]]; data[i + 2] = lut[2][data[i + 2]];
    }
    return data;
}

/** Median per-block ΔE between the reference and the moved values through `map(ch, v)`. */
export function blockMedianDeltaE(p, map = (ch, v) => v) {
    const e = new Float64Array(p.n);
    for (let i = 0; i < p.n; i++) {
        const a = srgbToLab(p.c[i * 3], p.c[i * 3 + 1], p.c[i * 3 + 2]);
        const b = srgbToLab(map(0, p.f[i * 3]), map(1, p.f[i * 3 + 1]), map(2, p.f[i * 3 + 2]));
        e[i] = deltaE76(a, b);
    }
    e.sort();
    return e.length ? e[e.length >> 1] : NaN;
}

/** `map` for blockMedianDeltaE through a LUT, interpolating between entries. */
export function lutMap(lut) {
    return (ch, v) => {
        const x = Math.max(0, Math.min(255, v)), i = Math.floor(x), t = x - i;
        return lut[ch][i] * (1 - t) + lut[ch][Math.min(255, i + 1)] * t;
    };
}
