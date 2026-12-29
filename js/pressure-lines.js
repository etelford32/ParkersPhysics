/**
 * pressure-lines.js — isobars, their labels, and the highs and lows, from a sea-level pressure field. PURE.
 *
 * EARTHVIEW_VISUALS_PLAN.md Step 6.2. Runs in js/weather-scrub-worker.js; drawn by js/isobar-engine.js.
 *
 *   1. SMOOTH by a fixed distance on the ground (`SMOOTH_KM`), as printed charts do. Sea-level
 *      pressure under mountains is an extrapolation and is rough at every node; a blur of so many
 *      grid cells is a different distance at every latitude (the old one was).
 *   2. CONTOUR every 4 hPa on a grid that wraps, so a line crosses the date line unbroken. Each
 *      crossing is a point on ONE grid edge and lines are followed edge to edge, never by matching
 *      rounded coordinates. A saddle is decided by the mean of its four corners.
 *   3. HIGHS AND LOWS BY PERSISTENCE: a low counts when the pressure must rise at least
 *      `SYSTEM_HPA` to leave it for a deeper one — it has a closed isobar of its own. Two dips in one
 *      trough are one low. The old rule (lowest of 11 × 11 cells, below 1006 hPa) marked both, and
 *      could not see a low of 1008.
 *   4. LABELS sit on the straightest stretch near regular steps along a line, in tiers: tier 0 shows
 *      from far away, later tiers as the camera comes in. No two of one tier or an earlier one stand
 *      closer than that tier's distance.
 *
 * Grid: rows north → south from 90° N, columns east from 0° E, `deg` apart; hPa.
 */
export const LEVEL_STEP = 4;
export const HEAVY_STEP = 20;           // 980, 1000, 1020 … drawn heavier
export const SMOOTH_KM = 90;            // Gaussian σ. Chosen by eye against the unsmoothed field.
export const SYSTEM_HPA = 3;            // rise needed to leave a system
export const STRONG_HPA = 9;            // systems shown from any distance
export const MIN_LOOP_KM = 700;         // a shorter closed line with no marked centre is not drawn
export const LABEL_TIERS_KM = Object.freeze([5200, 2600, 1300, 650]);
const D2R = Math.PI / 180, R_KM = 6371;

/** Unit vector in the site's frame (js/geo/coords.js): +X Greenwich, +Y north, −Z = 90° E. */
export function dir(lat, lon) { const c = Math.cos(lat * D2R); return [c * Math.cos(lon * D2R), Math.sin(lat * D2R), -c * Math.sin(lon * D2R)]; }
const angKm = (a, b) => R_KM * Math.atan2(Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);

const within = (a, b, km) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > Math.cos(km / R_KM);

// ── Grids ───────────────────────────────────────────────────────────────────

/** Two loaded fields (js/globe-field.js) blended at every `deg` degrees. */
export function gridFromFields(A, B, f, deg = 0.5) {
    const s = Math.max(1, Math.round(deg / A.deg)), ni = A.ni / s, nj = (A.nj - 1) / s + 1, p = new Float32Array(ni * nj);
    for (let r = 0; r < nj; r++) for (let c = 0; c < ni; c++) {
        const k = r * s * A.ni + c * s;
        p[r * ni + c] = (A.q[k] + (B.q[k] - A.q[k]) * f) * A.scale + A.offset;
    }
    return { p, ni, nj, deg: A.deg * s };
}
/** The page's 360 × 180 × 4 weather buffer (js/weather-decode.js: south first, pressure in G) at 1° nodes. */
export function gridFromBuffer(buf, W = 360, H = 180) {
    const ni = 360, nj = 181, p = new Float32Array(ni * nj);
    for (let r = 0; r < nj; r++) {
        const y = (180 - r) / 180 * (H - 1), y0 = Math.min(H - 2, Math.floor(y)), v = y - y0;
        for (let c = 0; c < ni; c++) { const i = (c + 180) % W; p[r * ni + c] = (buf[(y0 * W + i) * 4 + 1] * (1 - v) + buf[((y0 + 1) * W + i) * 4 + 1] * v) * 210 + 850; }
    }
    return { p, ni, nj, deg: 1 };
}

/** Three running means ≈ a Gaussian of σ `km` on the ground: rows widen toward the poles, a pole row is its own mean. */
export function smooth(g, km = SMOOTH_KM) {
    const { ni, nj, deg } = g, cell = deg * D2R * R_KM;
    let src = Float32Array.from(g.p), out = new Float32Array(ni * nj);
    const half = (sigma) => (Math.sqrt(4 * sigma * sigma + 1) - 1) / 2;      // running mean of 2h + 1 cells, three times
    for (let pass = 0; pass < 3; pass++) {
        for (let r = 0; r < nj; r++) {                                       // along the parallel
            const cs = Math.sin(r * deg * D2R), h = Math.min(half(km / (cell * Math.max(cs, 1e-6))), ni / 2 - 1), n = Math.floor(h), e = h - n, o = r * ni;
            if (cs < 1e-6) { let s = 0; for (let c = 0; c < ni; c++) s += src[o + c]; out.fill(s / ni, o, o + ni); continue; }
            let s = 0;
            for (let d = -n; d <= n; d++) s += src[o + ((d + ni) % ni)];
            for (let c = 0; c < ni; c++) {
                out[o + c] = (s + e * (src[o + ((c - n - 1 + 2 * ni) % ni)] + src[o + ((c + n + 1) % ni)])) / (2 * h + 1);
                s += src[o + ((c + n + 1) % ni)] - src[o + ((c - n + ni) % ni)];
            }
        }
        [src, out] = [out, src];
        const h = half(km / cell), n = Math.floor(h), e = h - n;
        // Over the pole a meridian carries on down the opposite one.
        const at = (r, c) => (r < 0 ? src[-r * ni + ((c + ni / 2) % ni)] : r >= nj ? src[(2 * (nj - 1) - r) * ni + ((c + ni / 2) % ni)] : src[r * ni + c]);
        for (let c = 0; c < ni; c++) {
            let s = 0;
            for (let d = -n; d <= n; d++) s += at(d, c);
            for (let r = 0; r < nj; r++) { out[r * ni + c] = (s + e * (at(r - n - 1, c) + at(r + n + 1, c))) / (2 * h + 1); s += at(r + n + 1, c) - at(r - n, c); }
        }
        [src, out] = [out, src];
    }
    return { ...g, p: src };
}

// ── Contours ────────────────────────────────────────────────────────────────

/** All isobars: [{ level, closed, pts: [[lat, lon], …] }]. */
export function contour(g, step = LEVEL_STEP) {
    const { p, ni, nj, deg } = g, segs = new Map();                          // level → segments as pairs of edge ids
    // Edge ids: 2k = from node k to its east neighbour, 2k + 1 = from node k to its south neighbour.
    for (let r = 0; r < nj - 1; r++) for (let c = 0; c < ni; c++) {
        const c1 = c + 1 === ni ? 0 : c + 1, a = r * ni + c, b = r * ni + c1, d = a + ni, e = b + ni;
        const A = p[a], B = p[b], D = p[d], E = p[e], lo = Math.min(A, B, D, E), hi = Math.max(A, B, D, E);
        for (let L = Math.floor(lo / step + 1) * step; L <= hi; L += step) {
            // Corner codes: NW 1, NE 2, SE 4, SW 8; edges north, east, south, west.
            const code = (A >= L ? 1 : 0) | (B >= L ? 2 : 0) | (E >= L ? 4 : 0) | (D >= L ? 8 : 0);
            if (code === 0 || code === 15) continue;
            const N = 2 * a, Ea = 2 * b + 1, S = 2 * d, We = 2 * a + 1;
            let list = segs.get(L); if (!list) segs.set(L, list = []);
            const mid = (A + B + D + E) / 4 >= L;
            switch (code) {
                case 1: case 14: list.push(We, N); break;
                case 2: case 13: list.push(N, Ea); break;
                case 4: case 11: list.push(Ea, S); break;
                case 8: case 7: list.push(S, We); break;
                case 3: case 12: list.push(We, Ea); break;
                case 6: case 9: list.push(N, S); break;
                case 5: mid ? list.push(N, Ea, S, We) : list.push(We, N, Ea, S); break;   // NW and SE high
                case 10: mid ? list.push(We, N, Ea, S) : list.push(N, Ea, S, We); break;  // NE and SW high
            }
        }
    }
    const place = (id, L) => {
        const k = id >> 1, r = Math.floor(k / ni), c = k % ni, a = p[k];
        if (id & 1) { const b = p[k + ni]; return [90 - (r + (L - a) / (b - a || 1)) * deg, c * deg]; }
        const b = p[c + 1 === ni ? k + 1 - ni : k + 1]; return [90 - r * deg, (c + (L - a) / (b - a || 1)) * deg];
    };
    const out = [];
    for (const [level, s] of [...segs].sort((a, b) => a[0] - b[0])) {
        const at = new Map();                                                // edge id → the (at most two) segments that end on it
        for (let i = 0; i < s.length; i++) { const q = at.get(s[i]); if (q === undefined) at.set(s[i], [i >> 1]); else q.push(i >> 1); }
        const used = new Uint8Array(s.length / 2);
        const walk = (seg, from) => { const ids = []; for (;;) { const end = s[2 * seg] === from ? s[2 * seg + 1] : s[2 * seg]; ids.push(end); const nx = at.get(end).find((q) => !used[q]); if (nx === undefined) return ids; used[nx] = 1; seg = nx; from = end; } };
        for (let i = 0; i < used.length; i++) {
            if (used[i]) continue;
            used[i] = 1;
            const fwd = walk(i, s[2 * i]), closed = fwd[fwd.length - 1] === s[2 * i];
            let ids = [s[2 * i], ...fwd];
            if (!closed) { const nx = at.get(s[2 * i]).find((q) => !used[q]); if (nx !== undefined) { used[nx] = 1; ids = [...walk(nx, s[2 * i]).reverse(), ...ids]; } }
            out.push({ level, closed, pts: ids.map((id) => place(id, level)) });
        }
    }
    return out;
}

// ── Highs and lows ──────────────────────────────────────────────────────────

/**
 * [{ type, hPa, lat, lon, depth }], strongest first. `depth` = how far the pressure must change to
 * leave it for a stronger one of its kind. Union–find over nodes in order of pressure, on the unique
 * nodes of a grid no finer than 1°.
 */
export function systems(g, minHpa = SYSTEM_HPA) {
    const s = Math.max(1, Math.round(1 / g.deg)), ni = g.ni / s, nj = (g.nj - 1) / s + 1, n = ni * nj, v = new Float32Array(n);
    for (let r = 0; r < nj; r++) for (let c = 0; c < ni; c++) v[r * ni + c] = g.p[r * s * g.ni + c * s];
    const out = [];
    for (const sign of [1, -1]) {                                            // 1: lows (rising order), −1: highs
        const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => sign * (v[a] - v[b]) || a - b);
        const root = new Int32Array(n).fill(-1);
        const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
        const done = (i, depth) => { if (depth >= minHpa) out.push({ type: sign > 0 ? 'L' : 'H', hPa: v[i], i, depth }); };
        for (const i of order) {
            const r = Math.floor(i / ni), c = i % ni; let me = -1;
            const see = (j) => {
                if (root[j] < 0) return;
                const o = find(j);
                if (me < 0) { me = o; return; }
                if (o === me) return;
                // Two basins meet here: the shallower one ends.
                const [keep, end] = sign * (v[o] - v[me]) < 0 ? [o, me] : [me, o];
                done(end, sign * (v[i] - v[end])); root[end] = keep; me = keep;
            };
            const row = (rr) => { for (const d of [-1, 0, 1]) see(rr * ni + ((c + d + ni) % ni)); };
            if (r > 0) row(r - 1); see(r * ni + ((c + ni - 1) % ni)); see(r * ni + ((c + 1) % ni)); if (r < nj - 1) row(r + 1);
            // A pole is one point: every node of its row touches.
            if ((r === 0 || r === nj - 1)) see(r * ni + ((c + ni / 2) % ni));
            root[i] = me < 0 ? i : me;
        }
        done(order[0], Infinity);                                            // the deepest of all never ends
    }
    return out.map(({ type, hPa, i, depth }) => {
        const lat = 90 - Math.floor(i / ni) * g.deg * s, lon = (i % ni) * g.deg * s;
        return { type, hPa, lat, lon: lon > 180 ? lon - 360 : lon, depth: Math.min(depth, 99) };
    }).sort((a, b) => b.depth - a.depth || a.lat - b.lat || a.lon - b.lon);
}

/** Steepest slope between 80° S and 80° N: { maxGrad hPa/100 km, maxLat, maxLon }. */
export function steepest(g) {
    const { p, ni, nj, deg } = g, km = deg * D2R * R_KM; let best = { maxGrad: 0, maxLat: 0, maxLon: 0 };
    for (let r = Math.ceil(10 / deg); r <= nj - 1 - 10 / deg; r++) {
        const cs = Math.sin(r * deg * D2R);
        for (let c = 0; c < ni; c++) {
            const gx = (p[r * ni + ((c + 1) % ni)] - p[r * ni + ((c + ni - 1) % ni)]) / (2 * km * cs), gy = (p[(r - 1) * ni + c] - p[(r + 1) * ni + c]) / (2 * km), m = Math.hypot(gx, gy) * 100;
            if (m > best.maxGrad) { const lon = c * deg; best = { maxGrad: m, maxLat: 90 - r * deg, maxLon: lon > 180 ? lon - 360 : lon }; }
        }
    }
    return best;
}

// ── The drawing: points on the sphere, distances along them, labels ─────────

/** Catmull–Rom through unit vectors, `k` pieces a segment, put back on the sphere. */
function refine(P, closed, k) {
    const n = P.length, out = [], at = (i) => (closed ? P[((i % (n - 1)) + (n - 1)) % (n - 1)] : P[Math.max(0, Math.min(n - 1, i))]);
    for (let i = 0; i < n - 1; i++) {
        const [a, b, c, d] = [at(i - 1), P[i], P[i + 1], at(i + 2)];
        for (let s = 0; s < k; s++) {
            const t = s / k, q = [0, 1, 2].map((x) => 0.5 * (2 * b[x] + (c[x] - a[x]) * t + (2 * a[x] - 5 * b[x] + 4 * c[x] - d[x]) * t * t + (3 * b[x] - a[x] - 3 * c[x] + d[x]) * t * t * t)), l = Math.hypot(...q);
            out.push([q[0] / l, q[1] / l, q[2] / l]);
        }
    }
    out.push(P[n - 1]);
    return out;
}

/**
 * The whole job. Returns transferable arrays:
 *   pos (xyz unit, per point), along (km from the line's start), gap (km to the nearest label of each
 *   tier: 4 per point), heavy (0/1 per point), start (index of each line's first point, plus the end),
 *   labels [{ level, pos, tan, tier }], systems, stats, lines (count), ms
 */
export function computePressureLines(grid, { smoothKm = SMOOTH_KM, step = LEVEL_STEP } = {}) {
    const t0 = globalThis.performance?.now?.() ?? 0, g = smooth(grid, smoothKm), sys = systems(g), marked = sys.map((s) => dir(s.lat, s.lon));
    const lines = [];
    for (const l of contour(g, step)) {
        // One point per ~0.6 cells is all the smoothed field holds; the curve through them is the drawing.
        const P = l.pts.map(([la, lo]) => dir(la, lo)), far = 0.6 * grid.deg * 111, Q = [P[0]];
        for (let i = 1; i < P.length - 1; i++) if (!within(P[i], Q[Q.length - 1], far)) Q.push(P[i]);
        Q.push(P[P.length - 1]);
        if (Q.length < 4) continue;
        const V = refine(Q, l.closed, grid.deg > 0.75 ? 3 : 2), along = new Float32Array(V.length);
        for (let i = 1; i < V.length; i++) along[i] = along[i - 1] + angKm(V[i - 1], V[i]);
        const len = along[V.length - 1];
        if (l.closed && len < MIN_LOOP_KM && !marked.some((m) => within(m, V[0], len / 2))) continue;
        lines.push({ level: l.level, closed: l.closed, V, along, len, labels: [] });
    }
    // Labels: heavy lines first, long before short, so the lines a reader looks for get theirs.
    const placed = [], order = [...lines].sort((a, b) => (b.level % HEAVY_STEP === 0) - (a.level % HEAVY_STEP === 0) || b.len - a.len);
    LABEL_TIERS_KM.forEach((S, tier) => {
        for (const l of order) {
            if (l.len < S * 0.45) continue;
            const n = Math.max(1, Math.round(l.len / S));
            for (let k = 0; k < n; k++) {
                const want = (k + 0.5) * l.len / n, lo = want - S * 0.22, hi = want + S * 0.22; let best = -1, bend = Infinity;
                let i0 = 0, i1 = l.V.length;                              // first point past `lo`
                while (i0 < i1) { const m = (i0 + i1) >> 1; if (l.along[m] < lo) i0 = m + 1; else i1 = m; }
                for (let i = Math.max(3, i0); i < l.V.length - 3 && l.along[i] <= hi; i++) {
                    const a = l.V[i - 3], b = l.V[i], c = l.V[i + 3], w = Math.hypot(a[0] + c[0] - 2 * b[0], a[1] + c[1] - 2 * b[1], a[2] + c[2] - 2 * b[2]) / (Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]) + 1e-9);
                    if (w < bend) { bend = w; best = i; }
                }
                if (best < 0 || placed.some((q) => within(q.p, l.V[best], S * 0.30)) || marked.some((m) => within(m, l.V[best], Math.min(260, S * 0.2)))) continue;
                const a = l.V[best - 2], b = l.V[best + 2], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...t);
                const lab = { level: l.level, p: l.V[best], tan: t.map((x) => x / L), tier, at: l.along[best] };
                placed.push(lab); l.labels.push(lab);
            }
        }
    });
    const N = lines.reduce((s, l) => s + l.V.length, 0), pos = new Float32Array(N * 3), along = new Float32Array(N), gap = new Float32Array(N * 4).fill(1e6), heavy = new Uint8Array(N), start = new Uint32Array(lines.length + 1);
    let k = 0;
    lines.forEach((l, li) => {
        start[li] = k;
        for (let i = 0; i < l.V.length; i++, k++) {
            pos.set(l.V[i], k * 3); along[k] = l.along[i]; heavy[k] = l.level % HEAVY_STEP === 0 ? 1 : 0;
            for (const q of l.labels) { let d = Math.abs(q.at - l.along[i]); if (l.closed) d = Math.min(d, l.len - d); if (d < gap[k * 4 + q.tier]) gap[k * 4 + q.tier] = d; }
        }
    });
    start[lines.length] = k;
    return { pos, along, gap, heavy, start, labels: placed.map(({ level, p, tan, tier }) => ({ level, pos: p, tan, tier })), systems: sys, stats: steepest(g), lines: lines.length,
             levels: [...new Set(lines.map((l) => l.level))].length, deg: grid.deg, ms: (globalThis.performance?.now?.() ?? 0) - t0 };
}
