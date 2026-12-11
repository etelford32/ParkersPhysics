/**
 * swath.js — the ship instrument (SEA_FLOOR_EARTH_PLAN.md S4). PURE.
 *
 * Four things a multibeam echo sounder does, each written once here:
 *
 * 1. BENDS ITS RAYS. A beam leaves the transducer at angle θ₀ from vertical and Snell's law holds
 *    p = sin θ / c(z) fixed along it. On the column's levels c(z) is piecewise LINEAR, so each layer
 *    is a constant-gradient layer, where the ray is an exact circular arc:
 *        Δx = (cos θa − cos θb) / (p g),   Δt = (1/g) ln[ c_b (1 + cos θa) / (c_a (1 + cos θb)) ]
 *    (g = dc/dz; g → 0 is the straight segment). `traceRay` is that, layer by layer, with the same c
 *    the echo-time sounder uses (seawater.js UNESCO 1983 through profile.js). A ray whose p·c reaches 1
 *    TURNS and never reaches that depth (null, never extrapolated). The gate checks it against a
 *    brute-force quadrature of dx = tan θ dz, dt = dz / (c cos θ) and against the straight ray where
 *    the gradient is zero; the STRAIGHT RAY (`straightRayError`) is the negative control — what a
 *    processor that ignored the profile and used the surface sound speed would map.
 *
 * 2. LOSES ITS SOUND. Seawater absorbs sound by boric-acid and magnesium-sulphate relaxation plus
 *    pure-water viscosity: `absorptionDbPerKm`, Francois & Garrison (1982). THE COEFFICIENTS ARE FROM
 *    MEMORY (`SOURCES.francoisGarrison.verified: false`; the paper was not obtained) — the gate checks
 *    only the formula's structure (each relaxation term ∝ f² well below its frequency and flat above
 *    it, the pure-water term ∝ f², pressure only lowers it), never a remembered number.
 *
 * 3. RUNS OUT OF RANGE. The outer beams travel R = d / cos θ to the floor and back, lose
 *    40 log R + 2αR to spreading and absorption, gain 10 log R of insonified area, and Lambert's law
 *    takes 20 log cos θ of backscatter: loss(θ) = 30 log₁₀R + 2αR/1000 − 20 log₁₀ cos θ. Where loss
 *    reaches the system's figure of merit the swath ends. The figure of merit is NOT a catalogue
 *    number: `swathModel` FITS it on the shallow half of a real cruise's range-limited pings and
 *    PREDICTS the deep half — that prediction, and the same fit with absorption switched off
 *    (spreading only, the negative control), are what the page reports. The operator's angle limit is
 *    read off the cruise (`OPERATOR_PERCENTILE` of its outer angles), not assumed.
 *
 * 4. PAINTS THE FLOOR. `decodeMultibeam` reads scripts/build-seafloor-multibeam.py's file: every
 *    15″ cell a real ship's good beam fell in, with the ping that first reached it, the cruise's mean
 *    depth there and SRTM15+'s depth and source flags on the same cell. A replay is the cells whose
 *    first ping ≤ now; `residuals` compares the ship with the grid it helped build.
 */
const D2R = Math.PI / 180;

export const SOURCES = Object.freeze({
    francoisGarrison: Object.freeze({ cite: 'Francois & Garrison 1982, J. Acoust. Soc. Am. 72, 896 and 1879', verified: false,
        note: 'coefficients written from memory; structure gated, values not' }),
    lambert: Object.freeze({ cite: "Lambert's law for sea-floor backscatter (BS ∝ cos²θ)", verified: false, note: 'a textbook idealisation' }),
});
/** Nominal frequency (kHz) by the sonar named in the archive path; the source of each number is the maker's model line. */
export const SONAR_KHZ = Object.freeze({ em122: 12, em120: 12, em302: 30, em300: 30, em710: 70, em2040: 300, sb2112: 12, sb2100: 12, sb3012: 12, mr1: 11.5 });
export const OPERATOR_PERCENTILE = 0.95;
export const FILE_FAN_NULL = -32768;

// ── 1. rays ─────────────────────────────────────────────────────────────────────────────────────────
function layers(column) {
    const L = column.levels, out = [];
    if (L[0].z > 0) out.push({ za: 0, zb: L[0].z, ca: L[0].c, cb: L[0].c });   // the top few metres: first level's c held (as sounder.js)
    for (let i = 1; i < L.length; i++) if (L[i].z > L[i - 1].z) out.push({ za: L[i - 1].z, zb: L[i].z, ca: L[i - 1].c, cb: L[i].c });
    return out;
}

/** One constant-gradient layer from depth za (speed ca) to zb (speed cb) at ray parameter p. */
export function layerStep(p, za, zb, ca, cb) {
    const dz = zb - za, sa = p * ca, sb = p * cb;
    if (!(sa < 1) || !(sb < 1)) return null;                                  // the ray turns inside the layer
    const cosA = Math.sqrt(1 - sa * sa), cosB = Math.sqrt(1 - sb * sb);
    const g = (cb - ca) / dz;
    if (Math.abs(g) * dz < 1e-9 * ca) return { dx: dz * sa / cosA, dt: dz / (ca * cosA) };
    const dx = p === 0 ? 0 : (cosA - cosB) / (p * g);
    const dt = Math.log((cb * (1 + cosA)) / (ca * (1 + cosB))) / g;
    return { dx, dt };
}

/**
 * A beam launched at `launchDeg` from vertical, traced to `depthM`. Returns one-way horizontal range,
 * one-way time and the arrival angle, or null where the column stops or the ray turns above depthM.
 */
export function traceRay(column, launchDeg, depthM) {
    const Ls = layers(column);
    if (!Ls.length || depthM > Ls[Ls.length - 1].zb + 1e-9 || !(depthM >= 0)) return null;
    const c0 = Ls[0].ca, p = Math.sin(launchDeg * D2R) / c0;
    let x = 0, t = 0;
    for (const l of Ls) {
        if (l.za >= depthM) break;
        const zb = Math.min(l.zb, depthM), cb = l.ca + (l.cb - l.ca) * (zb - l.za) / (l.zb - l.za);
        const s = layerStep(p, l.za, zb, l.ca, cb);
        if (!s) return null;
        x += s.dx; t += s.dt;
        if (zb === depthM) return { depthM, acrossM: x, oneWayS: t, twoWayS: 2 * t, p, arrivalDeg: Math.asin(Math.min(1, p * cb)) / D2R, launchDeg };
    }
    return { depthM, acrossM: x, oneWayS: t, twoWayS: 2 * t, p, arrivalDeg: Math.asin(Math.min(1, p * Ls[Ls.length - 1].cb)) / D2R, launchDeg };
}

/** The inverse a sonar actually does: launch angle + two-way time → where the echo came from. */
export function solveBeam(column, launchDeg, twoWayS) {
    const Ls = layers(column), max = Ls.length ? Ls[Ls.length - 1].zb : 0;
    const full = traceRay(column, launchDeg, max);
    if (!full || full.twoWayS < twoWayS) return null;
    let lo = 0, hi = max;
    for (let k = 0; k < 64; k++) {
        const m = (lo + hi) / 2, r = traceRay(column, launchDeg, m);
        if (r && r.twoWayS < twoWayS) lo = m; else hi = m;
    }
    return traceRay(column, launchDeg, (lo + hi) / 2);
}

/**
 * What a processor that ignored the profile would map: the echo's two-way time placed along the
 * LAUNCH angle at one speed (default the speed at the transducer, which every multibeam measures).
 * dz > 0: mapped too deep; dx > 0: mapped too far out.
 */
export function straightRayError(column, launchDeg, depthM, { speed = null } = {}) {
    const r = traceRay(column, launchDeg, depthM);
    if (!r) return null;
    const c = speed ?? layers(column)[0].ca;
    const R = c * r.oneWayS;
    const z = R * Math.cos(launchDeg * D2R), x = R * Math.sin(launchDeg * D2R);
    return { trace: r, speed: c, mappedDepthM: z, mappedAcrossM: x, dz: z - depthM, dx: x - r.acrossM };
}

/** A fan of traced rays to the floor at `depthM`, for drawing (launch angles in degrees). */
export function rayFan(column, depthM, anglesDeg, steps = 40) {
    return anglesDeg.map((a) => {
        const pts = [[0, 0]];
        for (let k = 1; k <= steps; k++) {
            const z = depthM * k / steps, r = traceRay(column, Math.abs(a), z);
            if (!r) return { launchDeg: a, pts, turned: true };
            pts.push([Math.sign(a) * r.acrossM, z]);
        }
        const s = straightRayError(column, Math.abs(a), depthM);
        return { launchDeg: a, pts, turned: false, straight: s && [Math.sign(a) * s.mappedAcrossM, s.mappedDepthM], err: s };
    });
}

// ── 2. absorption ───────────────────────────────────────────────────────────────────────────────────
/** Francois & Garrison (1982) absorption, dB/km. fKHz kHz, T °C, S psu, zM metres, pH. FROM MEMORY. */
export function absorptionDbPerKm(fKHz, T, S, zM, pH = 8, terms = false) {
    const f2 = fKHz * fKHz, TK = T + 273;
    const c = 1412 + 3.21 * T + 1.19 * S + 0.0167 * zM;
    const A1 = (8.86 / c) * Math.pow(10, 0.78 * pH - 5), f1 = 2.8 * Math.sqrt(S / 35) * Math.pow(10, 4 - 1245 / TK);
    const A2 = 21.44 * (S / c) * (1 + 0.025 * T), P2 = 1 - 1.37e-4 * zM + 6.2e-9 * zM * zM;
    const fm = 8.17 * Math.pow(10, 8 - 1990 / TK) / (1 + 0.0018 * (S - 35));
    const A3 = T <= 20 ? 4.937e-4 - 2.59e-5 * T + 9.11e-7 * T * T - 1.5e-8 * T * T * T
                       : 3.964e-4 - 1.146e-5 * T + 1.45e-7 * T * T - 6.5e-10 * T * T * T;
    const P3 = 1 - 3.83e-5 * zM + 4.9e-10 * zM * zM;
    const boric = A1 * f1 * f2 / (f1 * f1 + f2), mgso4 = A2 * P2 * fm * f2 / (fm * fm + f2), water = A3 * P3 * f2;
    return terms ? { boric, mgso4, water, total: boric + mgso4 + water, f1, f2: fm } : boric + mgso4 + water;
}

/** Path-mean absorption (dB/km) of a vertical column from the surface to depthM, from its own T and S. */
export function columnAbsorption(column, fKHz, depthM) {
    const L = column.levels.filter((l) => Number.isFinite(l.t) && Number.isFinite(l.s));
    if (!L.length) return null;
    let sum = 0, w = 0;
    for (let i = 0; i < L.length; i++) {
        const za = i === 0 ? 0 : (L[i - 1].z + L[i].z) / 2, zb = i === L.length - 1 ? depthM : (L[i].z + L[i + 1].z) / 2;
        const a = Math.max(0, Math.min(zb, depthM) - za);
        if (a > 0) { sum += a * absorptionDbPerKm(fKHz, L[i].t, L[i].s, L[i].z); w += a; }
    }
    return w > 0 ? sum / w : null;
}

// ── 3. range ────────────────────────────────────────────────────────────────────────────────────────
export function swathLoss(thetaDeg, depthM, alphaDbKm) {
    const ct = Math.cos(thetaDeg * D2R), R = depthM / ct;
    return 30 * Math.log10(R) + 2 * alphaDbKm * R / 1000 - 20 * Math.log10(ct);
}

/** The outer angle where loss reaches `fom` (monotonic in θ), capped at the operator's limit. */
export function outerAngle(depthM, alphaDbKm, fom, limitDeg = 89) {
    if (swathLoss(0, depthM, alphaDbKm) >= fom) return 0;
    if (swathLoss(limitDeg, depthM, alphaDbKm) <= fom) return limitDeg;
    let lo = 0, hi = limitDeg;
    for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (swathLoss(m, depthM, alphaDbKm) < fom) lo = m; else hi = m; }
    return (lo + hi) / 2;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const quantile = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };

/** Each ping's two outer angles (deg), from its outermost GOOD beams: θ = atan(|across| / depth). */
export function outerAngles(mb) {
    const P = mb.pings, out = [];
    for (let i = 0; i < P.n; i++) {
        for (const [x, z] of [[P.px[i], P.pz[i]], [P.sx[i], P.sz[i]]]) if (z > 50) out.push({ depth: P.nadir[i] > 50 ? P.nadir[i] : z, deg: Math.atan2(Math.abs(x), z) / D2R });
    }
    return out;
}

/**
 * Fit the figure of merit on the SHALLOW half of the range-limited outer angles and predict the deep
 * half. `alphaAt(depthM)` gives the path absorption (dB/km); pass `() => 0` for the spreading-only
 * control. Returns null when the cruise never ran out of range (all angles at the operator limit).
 */
export function swathModel(mb, alphaAt, { bins = 12 } = {}) {
    const all = outerAngles(mb);
    if (all.length < 40) return null;
    const limit = quantile(all.map((a) => a.deg), OPERATOR_PERCENTILE);
    const limited = all.filter((a) => a.deg < limit - 3);
    if (limited.length < 40) return { limitDeg: limit, rangeLimited: limited.length, fit: null };
    const ds = limited.map((a) => a.depth).sort((x, y) => x - y), cut = ds[ds.length >> 1];
    const train = limited.filter((a) => a.depth <= cut), test = limited.filter((a) => a.depth > cut);
    const fom = median(train.map((a) => swathLoss(a.deg, a.depth, alphaAt(a.depth))));
    // binned medians across the whole depth range (for the chart), predictions from the one fitted fom
    const lo = Math.min(...all.map((a) => a.depth)), hi = Math.max(...all.map((a) => a.depth));
    const out = [];
    for (let b = 0; b < bins; b++) {
        const a0 = lo + (hi - lo) * b / bins, a1 = lo + (hi - lo) * (b + 1) / bins;
        const sel = all.filter((a) => a.depth >= a0 && (a.depth < a1 || b === bins - 1));
        if (sel.length < 8) continue;
        const d = median(sel.map((a) => a.depth));
        out.push({ depth: d, measuredDeg: median(sel.map((a) => a.deg)), n: sel.length, predictedDeg: outerAngle(d, alphaAt(d), fom, limit) });
    }
    const err = test.map((a) => outerAngle(a.depth, alphaAt(a.depth), fom, limit) - a.deg);
    return { limitDeg: limit, rangeLimited: limited.length, cutDepthM: cut, fom, trainN: train.length, testN: test.length,
        testMedianErrDeg: median(err), testRmsDeg: Math.sqrt(err.reduce((s, e) => s + e * e, 0) / err.length), bins: out };
}

// ── 4. the ship's file ──────────────────────────────────────────────────────────────────────────────
/** scripts/build-seafloor-multibeam.py's struct-of-arrays layout (little-endian). */
export function decodeMultibeam(meta, u8) {
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    let o = 0;
    const take = (Ctor, n) => { const bytes = n * Ctor.BYTES_PER_ELEMENT; const a = new Ctor(buf.slice(o, o + bytes)); o += bytes; return a; };
    const nc = meta.n_cells, np = meta.n_pings, nf = meta.n_fans, fb = meta.fan_beams;
    const cells = { n: nc, idx: take(Uint32Array, nc), first: take(Uint32Array, nc), depth: take(Int16Array, nc), count: take(Uint16Array, nc), srtm: take(Int16Array, nc), flags: take(Uint8Array, nc) };
    const pings = { n: np, ord: take(Uint32Array, np), t: take(Uint32Array, np), lon: take(Int32Array, np), lat: take(Int32Array, np), hdg: take(Uint16Array, np),
        nadir: take(Int16Array, np), px: take(Int16Array, np), pz: take(Int16Array, np), sx: take(Int16Array, np), sz: take(Int16Array, np) };
    const fans = { n: nf, beams: fb, ord: take(Uint32Array, nf), across: take(Int16Array, nf * fb), depth: take(Int16Array, nf * fb) };
    if (o !== buf.byteLength) throw new Error(`multibeam ${meta.id}: ${buf.byteLength - o} bytes left over — layout mismatch`);
    return { meta, cells, pings, fans, nx: meta.nx15, ny: meta.ny15, north: meta.north, west: meta.west, step: meta.step15_deg };
}

export const isMeasuredInSrtm = (mb, k) => (mb.cells.flags[k] & 1) === 1;
export const isCreditedInSrtm = (mb, k) => (mb.cells.flags[k] & 2) === 2;

/** Ship mean depth minus SRTM15+ depth on the same 15″ cell (m; > 0 ship deeper), split by what SRTM15+ says the cell is. */
export function residuals(mb) {
    const C = mb.cells, groups = { all: [], credited: [], otherSource: [], predicted: [] };
    for (let k = 0; k < C.n; k++) {
        if (!(C.srtm[k] < 0)) continue;
        const r = C.depth[k] + C.srtm[k];          // ship depth (down) − grid depth (down) = depth − (−elev)
        groups.all.push(r);
        (isCreditedInSrtm(mb, k) ? groups.credited : isMeasuredInSrtm(mb, k) ? groups.otherSource : groups.predicted).push(r);
    }
    const stat = (a) => { if (!a.length) return { n: 0, median: null, mad: null }; const m = median(a); return { n: a.length, median: m, mad: 1.4826 * median(a.map((x) => Math.abs(x - m))) }; };
    return { all: stat(groups.all), credited: stat(groups.credited), otherSource: stat(groups.otherSource), predicted: stat(groups.predicted) };
}

/** How many of the file's cells a replay has painted once ping `ord` has sounded (cells are first-sorted lazily). */
export function replayIndex(mb) {
    const C = mb.cells, order = Array.from({ length: C.n }, (_, k) => k).sort((a, b) => C.first[a] - C.first[b] || a - b);
    return { order, paintedBy: (ord) => { let lo = 0, hi = order.length; while (lo < hi) { const m = (lo + hi) >> 1; if (C.first[order[m]] <= ord) lo = m + 1; else hi = m; } return lo; } };
}

/** The ping (thinned track) nearest a fraction 0..1 of the survey, with its position and swath edges. */
export function pingAt(mb, frac) {
    const P = mb.pings; if (!P.n) return null;
    const i = Math.max(0, Math.min(P.n - 1, Math.round(frac * (P.n - 1))));
    return { i, ord: P.ord[i], t: P.t[i], lat: P.lat[i] / 1e6, lon: P.lon[i] / 1e6, heading: P.hdg[i] / 100, nadir: P.nadir[i],
        port: { across: P.px[i], depth: P.pz[i] }, stbd: { across: P.sx[i], depth: P.sz[i] } };
}

/** The real fan nearest ping ordinal `ord`: its good beams as [across, depth] pairs. */
export function fanNear(mb, ord) {
    const F = mb.fans; if (!F.n) return null;
    let best = 0;
    for (let a = 1; a < F.n; a++) if (Math.abs(F.ord[a] - ord) < Math.abs(F.ord[best] - ord)) best = a;
    const pts = [];
    for (let b = 0; b < F.beams; b++) { const x = F.across[best * F.beams + b], z = F.depth[best * F.beams + b]; if (x !== FILE_FAN_NULL && z !== FILE_FAN_NULL) pts.push([x, z]); }
    return { ord: F.ord[best], pts };
}

/** Area (km²) of the cells painted, by true 15″ cell size at each cell's latitude. */
export function paintedAreaKm2(mb, upto = mb.cells.n, order = null) {
    const C = mb.cells, cell = mb.step * D2R * 6371.0088;
    let a = 0;
    for (let q = 0; q < upto; q++) { const k = order ? order[q] : q; const j = Math.floor(C.idx[k] / mb.nx); a += cell * cell * Math.cos((mb.north - (j + 0.5) * mb.step) * D2R); }
    return a;
}

/** The frequency the archive path's sonar runs at (kHz), or null when the path names none we know. */
export function sonarKHz(meta) {
    const keys = (meta.files || []).map((f) => f.key.toLowerCase());
    for (const k of keys) for (const [name, f] of Object.entries(SONAR_KHZ)) if (k.includes(`/${name}/`) || k.includes(`${name}`)) return { name, kHz: f };
    if (/MR1/i.test(meta.sonar || '')) return { name: 'mr1', kHz: SONAR_KHZ.mr1 };
    if (/SB2100/i.test(meta.sonar || '')) return { name: 'sb2100', kHz: SONAR_KHZ.sb2100 };
    return null;
}
