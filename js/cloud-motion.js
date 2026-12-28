/**
 * cloud-motion.js — how fast and which way the clouds are really moving, from
 * two satellite pictures an hour apart. PURE (no DOM, no three.js).
 *
 * WHY. Between satellite frames the page carries the clouds along. It used the
 * model's wind 10 m above the ground times 1.4 for everything, but a storm top
 * at 12 km moves with the jet, often another way. Weather services measure
 * cloud motion by following patterns from one picture to the next; this does
 * the same, coarsely.
 *
 * HOW. The two pictures are NOAA's hourly world composite (js/gmgsi.js), the
 * same codes on the same grid, one hour apart. A block about 6° across is slid
 * over the earlier picture and the place it matches best (normalised
 * correlation, then a parabola through the peak) says where it came from. A
 * block is believed only if it has a pattern, the match is good, no other place
 * matches as well, and its neighbours agree. Where it is not believed the
 * quality is 0 and the shaders fall back to the wind.
 *
 * LIMITS. One speed per place: high cloud over low cloud moves as whichever has
 * the stronger pattern (cold tops). The composite mixes satellites whose scans
 * are minutes apart. Thresholds are chosen by eye on real frames.
 */
export const MOTION = Object.freeze({
    w: 1024, h: 512,             // the pictures are matched at this size (0.35°, 39 km at the equator)
    cols: 128, rows: 64,         // one vector per 2.8°
    half: 8,                     // block half-width in picture pixels: 17 × 17, ~6°
    maxMs: 75,                   // fastest cloud looked for
    minSpread: 5,                // least pattern in a block (standard deviation, picture codes)
    corrFrom: 0.55, corrFull: 0.8,
    agreeMs: 14,                 // a vector further than this from its neighbours' median is dropped
    latMax: 66,                  // the composite ends near 72°
    scaleMs: 80,                 // texture: 0–1 stands for ∓ this many m/s
    verified: false,
});
/** Where no motion was measured the mosaic rides the 10 m wind times windGainAt of this height: a stated approximation. */
export const SAT_ADVECT_ALT_KM = 3.0;
const DEG = Math.PI / 180, M_PER_DEG = 111_195;

/** 2048 × 1024 (or any even multiple) composite infrared codes → the matching size; 0 = no data. */
export function motionPicture(rgba, W, H) {
    const { w, h } = MOTION, kx = W / w, ky = H / h, out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        let s = 0, n = 0;
        for (let y = Math.floor(j * ky); y < (j + 1) * ky; y++) for (let x = Math.floor(i * kx); x < (i + 1) * kx; x++) {
            const o = (y * W + x) * 4;
            if (rgba[o] > 0 && rgba[o + 2] > 40) { s += rgba[o]; n++; }
        }
        out[j * w + i] = n * 2 >= kx * ky ? s / n : 0;
    }
    return out;
}

/** The vectors, one per block: { u, v (m/s, east and north), q (0–1) }, row 0 = north. */
export function trackMotion(before, after, seconds) {
    const { w, h, cols, rows, half } = MOTION, n = cols * rows;
    const u = new Float32Array(n), v = new Float32Array(n), q = new Float32Array(n);
    const dDeg = 360 / w, patch = new Float32Array((2 * half + 1) ** 2);
    const at = (p, x, y) => p[y * w + ((x % w) + w) % w];
    for (let r = 0; r < rows; r++) {
        const cy = Math.floor(((r + 0.5) * h) / rows), lat = 90 - ((cy + 0.5) * 180) / h;
        if (Math.abs(lat) > MOTION.latMax) continue;
        const pxE = (M_PER_DEG * dDeg * Math.cos(lat * DEG)) / seconds, pxN = (M_PER_DEG * dDeg) / seconds;      // m/s per picture pixel moved
        const rx = Math.min(24, Math.ceil(MOTION.maxMs / pxE)), ry = Math.ceil(MOTION.maxMs / pxN);
        for (let c = 0; c < cols; c++) {
            const cx = Math.floor(((c + 0.5) * w) / cols);
            // the block now: its pattern, less its mean
            let m = 0, k = 0, hole = false;
            for (let y = -half; y <= half && !hole; y++) for (let x = -half; x <= half; x++) { const p = at(after, cx + x, cy + y); if (p === 0) { hole = true; break; } patch[k++] = p; m += p; }
            if (hole) continue;
            m /= k; let s2 = 0;
            for (let i = 0; i < k; i++) { patch[i] -= m; s2 += patch[i] * patch[i]; }
            if (Math.sqrt(s2 / k) < MOTION.minSpread) continue;
            const nx = 2 * rx + 1, score = new Float32Array(nx * (2 * ry + 1)).fill(-1);
            let best = -1, bx = 0, by = 0;
            for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) {
                let sb = 0, sbb = 0, sab = 0, i = 0, bad = false;
                for (let y = -half; y <= half && !bad; y++) {
                    const row = (cy + y + dy) * w; let xx = ((cx + dx - half) % w + w) % w;
                    for (let x = -half; x <= half; x++) { const b = before[row + xx]; if (++xx === w) xx = 0; if (b === 0) { bad = true; break; } sb += b; sbb += b * b; sab += patch[i++] * b; }
                }
                if (bad) continue;
                const vb = sbb - (sb * sb) / k, z = vb > 0 ? sab / Math.sqrt(s2 * vb) : -1;
                score[(dy + ry) * nx + dx + rx] = z;
                if (z > best) { best = z; bx = dx; by = dy; }
            }
            if (best < MOTION.corrFrom || Math.abs(bx) === rx || Math.abs(by) === ry) continue;
            const S = (dx, dy) => score[(dy + ry) * nx + dx + rx];
            const sub = (a, b, c2) => { const d = a - 2 * b + c2; return d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c2)) / d)) : 0; };
            const fx = bx + sub(S(bx - 1, by), best, S(bx + 1, by)), fy = by + sub(S(bx, by - 1), best, S(bx, by + 1));
            const o = r * cols + c, t = Math.min(1, (best - MOTION.corrFrom) / (MOTION.corrFull - MOTION.corrFrom));
            u[o] = -fx * pxE; v[o] = fy * pxN; q[o] = Math.max(0.05, t);        // it came from (+fx, +fy down): it moved the other way
        }
    }
    return agree({ u, v, q });
}

/** Drop vectors their neighbours contradict, then let good ones fill small gaps. */
function agree({ u, v, q }) {
    const { cols, rows, agreeMs } = MOTION, keep = Float32Array.from(q), med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    const near = (r, c, reach, src) => {
        const us = [], vs = [], qs = [];
        for (let dr = -reach; dr <= reach; dr++) for (let dc = -reach; dc <= reach; dc++) {
            const rr = r + dr; if ((!dr && !dc) || rr < 0 || rr >= rows) continue;
            const i = rr * cols + ((c + dc) % cols + cols) % cols;
            if (src[i] > 0) { us.push(u[i]); vs.push(v[i]); qs.push(src[i]); }
        }
        return { us, vs, qs };
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const i = r * cols + c; if (!(q[i] > 0)) continue;
        const { us, vs } = near(r, c, 1, q);
        if (us.length < 2 || Math.hypot(u[i] - med(us), v[i] - med(vs)) > agreeMs) keep[i] = 0;
    }
    // A weighted mean over 3 × 3: single vectors are good to a few m/s, and a gap beside good ones takes theirs.
    const U = new Float32Array(u.length), V = new Float32Array(u.length), Q = new Float32Array(u.length);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        let su = 0, sv = 0, sw = 0, sq = 0, sg = 0;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
            const rr = r + dr, g = (dr ? 1 : 2) * (dc ? 1 : 2); if (rr < 0 || rr >= rows) continue;
            const i = rr * cols + ((c + dc) % cols + cols) % cols, w = g * keep[i];
            su += w * u[i]; sv += w * v[i]; sw += w; sg += g; sq += g * keep[i];
        }
        const i = r * cols + c;
        if (sw > 0) { U[i] = su / sw; V[i] = sv / sw; Q[i] = Math.min(1, (1.6 * sq) / sg); }
    }
    return { u: U, v: V, q: Q, cols, rows, tracked: keep.reduce((s, x) => s + (x > 0), 0) };
}

/** RGBA8: R, G = east and north speed (0.5 = still), B = quality. Row 0 = north. */
export function motionTexels(m) {
    const px = new Uint8Array(m.cols * m.rows * 4), e = (x) => Math.round((Math.max(-1, Math.min(1, x / MOTION.scaleMs)) * 0.5 + 0.5) * 254);
    for (let i = 0; i < m.q.length; i++) { px[i * 4] = e(m.u[i]); px[i * 4 + 1] = e(m.v[i]); px[i * 4 + 2] = Math.round(m.q[i] * 255); px[i * 4 + 3] = 255; }
    return px;
}

/** GLSL: the drift (m/s) of the observed cloud at column n; the wind × gain where no motion was measured. NO BACKTICKS. */
export const SAT_MOTION_GLSL = /* glsl */`
uniform sampler2D u_sat_motion;       // R, G = measured cloud motion, B = how sure (js/cloud-motion.js)
uniform float u_sat_motion_on;
vec2 satDrift(vec2 uv, vec2 wind, float gain) {
    vec2 drift = wind * gain;
    if (u_sat_motion_on > 0.5) {
        vec4 m = texture2D(u_sat_motion, uv);
        drift = mix(drift, (m.rg * ${(255 / 254).toFixed(6)} * 2.0 - 1.0) * ${MOTION.scaleMs.toFixed(1)}, m.b);
    }
    return drift;
}
`;
