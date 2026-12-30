/**
 * globe-field.js — the whole-globe layout of our own GFS run: read, interpolate, sample. PURE.
 *
 * EARTHVIEW_VISUALS_PLAN.md Step 6.1. Written by scripts/climalytix_ingest/globe.py (one gzip file
 * per variable per 3-hourly lead), served by /api/climalytix/globe, loaded by js/globe-field-feed.js,
 * blended on the graphics card by js/globe-field-gpu.js. No DOM, no fetch, no three.js.
 *
 * WHAT A VALUE IS
 *   · NODES. Row 0 is 90° N, column 0 is 0° E, 0.25° apart ('0p50' keeps every second node).
 *     `sampleField` is bilinear between nodes, longitude wraps, and a gap in any corner is NaN.
 *   · TIME. An instantaneous field is interpolated between the two leads that bracket the clock.
 *     Rain is an AMOUNT over the 3 h ending at its lead, so its rate belongs to the MIDDLE of that
 *     window: `bracketAt(…, 'mean')` interpolates between middles. Reading it at the end of the
 *     window shows every shower 90 minutes late (the gate's negative control).
 *   · NOTHING IS HELD. Outside the run, or with a lead missing, there is no value; the caller
 *     falls back to the 5° frame and says so.
 *
 * The encoding is the site's one world-grid encoding; js/seafloor/bathy.js decodeWorld is its ONE
 * decoder (imported). Gated by tests/globe-field.mjs against a file written by the Python worker.
 */
import { decodeWorld } from './seafloor/bathy.js';
import { toHalf } from './earth-terrain-detail.js';

export const SCHEMA = 'climalytix.globe.v1';
export const ROOT = 'climalytix/nwp/gfs/0p25';
export const RES = Object.freeze(['0p25', '0p50']);
export const NODATA = -32768;
export const HOUR = 3_600_000;
export const STEP_H = 3;
export const MAX_LEAD = 240;
/** The variables the files carry, and how a clock reads each one. */
export const VARS = Object.freeze({
    tempC: 'inst', mslHpa: 'inst', rhPct: 'inst', uMs: 'inst', vMs: 'inst',
    precipMm: 'mean', cloudLowPct: 'inst', cloudMidPct: 'inst', cloudHighPct: 'inst',
    u850: 'inst', v850: 'inst', u500: 'inst', v500: 'inst', u250: 'inst', v250: 'inst',
});

// ── The route's contract ────────────────────────────────────────────────────

const RUN_RE = /^20\d{6}(00|06|12|18)$/;
/** Validate ?run&var&lead&res. The key is rebuilt from the parts; nothing is passed through. */
export function parseFileQuery(q) {
    const run = String(q.run ?? ''), v = String(q.var ?? ''), res = String(q.res ?? '0p25');
    const lead = /^\d{1,3}$/.test(String(q.lead ?? '')) ? Number(q.lead) : NaN;
    if (!RUN_RE.test(run)) return { error: 'run must be YYYYMMDDHH' };
    if (!Object.hasOwn(VARS, v)) return { error: `var must be one of ${Object.keys(VARS).join(', ')}` };
    if (!RES.includes(res)) return { error: `res must be one of ${RES.join(', ')}` };
    if (!(lead >= 0 && lead <= MAX_LEAD && lead % STEP_H === 0)) return { error: `lead must be 0–${MAX_LEAD} in steps of ${STEP_H}` };
    return { run, var: v, lead, res };
}
export const fileKey = ({ run, var: v, lead, res }) => `${ROOT}/${run.slice(0, 8)}T${run.slice(8)}Z/g/${res}/${v}-f${String(lead).padStart(3, '0')}.bin.gz`;
export const filePath = ({ run, var: v, lead, res }) => `/api/climalytix/globe?run=${run}&var=${v}&lead=${lead}&res=${res}`;
export const runId = (runMs) => new Date(runMs).toISOString().replace(/[-T:]/g, '').slice(0, 10);

/** The route's index answer from a run manifest, or null when that run has no globe layout. */
export function describeRun(man) {
    const g = man?.globe;
    if (!g?.vars?.length) return null;
    return { schema: SCHEMA, source: 'climalytix-gfs', role: 'archive', run: man.run, runMs: man.runMs, runId: runId(man.runMs),
             encoding: g.encoding, nodata: g.nodata, lat0: g.lat0, lon0: g.lon0, res: g.res, vars: g.vars, leadsH: g.leadsH, missing: g.missing ?? [] };
}
export function degradedRun(reason, nowMs) {
    return { schema: SCHEMA, source: 'climalytix-gfs', role: 'archive', freshness: 'expired', reasons: [reason],
             generated_at: new Date(nowMs).toISOString(), vars: null, leadsH: null };
}

// ── Time ────────────────────────────────────────────────────────────────────

/**
 * The two leads whose fields bracket `t`, or null outside the run.
 * `kind` 'inst': the value AT the lead. 'mean': the 3 h mean centred 1.5 h before it.
 */
export function bracketAt(index, t, kind = 'inst') {
    const L = index?.leadsH;
    if (!L?.length || !Number.isFinite(t)) return null;
    const shift = kind === 'mean' ? STEP_H / 2 : 0;
    const h = (t - index.runMs) / HOUR + shift;
    const first = kind === 'mean' ? STEP_H : L[0], last = L[L.length - 1];
    if (h < first || h > last) {
        // The first and last windows of a mean cover their own 90 minutes either side of the middle.
        if (kind === 'mean' && h >= first - shift && h < first) return { a: first, b: first, f: 0 };
        if (kind === 'mean' && h > last && h <= last + shift) return { a: last, b: last, f: 0 };
        return null;
    }
    let i = 0;
    while (i < L.length - 2 && L[i + 1] <= h) i++;
    const a = L[i], b = L[i + 1] ?? a;
    return a === b ? { a, b, f: 0 } : { a, b, f: (h - a) / (b - a) };
}
export const isMissing = (index, v, lead) => !!index?.missing?.some(([id, l]) => id === v && l === lead);

// ── Fields ──────────────────────────────────────────────────────────────────

/** Gunzipped file bytes → { q, ni, nj, deg, scale, offset, gaps }. */
export function decodeField(index, v, res, bytes) {
    const spec = index.vars.find((x) => x.id === v), g = index.res[res];
    if (!spec || !g) throw new Error(`globe field: no ${v} at ${res}`);
    const { z } = decodeWorld({ nx: g.ni, ny: g.nj, encoding: index.encoding, quant_m: 1 }, bytes);
    let gaps = 0;
    for (let k = 0; k < z.length; k++) if (z[k] === NODATA) gaps++;
    return { id: v, q: z, ni: g.ni, nj: g.nj, deg: g.deg, scale: spec.scale, offset: spec.offset, gaps };
}

/** Bilinear value at a point in the stored unit; NaN if a corner is a gap. */
export function sampleField(f, lat, lon) {
    const y = Math.min(Math.max((90 - lat) / f.deg, 0), f.nj - 1), x0 = lon / f.deg, x = x0 - f.ni * Math.floor(x0 / f.ni);
    const r = Math.min(Math.floor(y), f.nj - 2), c = Math.floor(x) % f.ni, c1 = (c + 1) % f.ni, v = y - r, u = x - Math.floor(x);
    const q = f.q, A = q[r * f.ni + c], B = q[r * f.ni + c1], C = q[(r + 1) * f.ni + c], D = q[(r + 1) * f.ni + c1];
    if (A === NODATA || B === NODATA || C === NODATA || D === NODATA) return NaN;
    return ((A * (1 - u) + B * u) * (1 - v) + (C * (1 - u) + D * u) * v) * f.scale + f.offset;
}
/** Two fields blended at a point. */
export const sampleBlend = (p, lat, lon) => (p.f === 0 ? sampleField(p.A, lat, lon)
    : sampleField(p.A, lat, lon) * (1 - p.f) + sampleField(p.B, lat, lon) * p.f);

/**
 * What a shader reads for each variable: the page's own texture packing (js/weather-decode.js), so
 * the finer field can stand in the same texture. Rain is mm/h ÷ 10 and is NOT cut off at 10 mm/h.
 */
/** Full scale of the winds aloft in their texture, m/s. */
export const ALOFT_MS = 120;
export const PACK = Object.freeze({
    ...Object.fromEntries(['u850', 'v850', 'u500', 'v500', 'u250', 'v250'].map((k) => [k, [1 / ALOFT_MS, 0]])),
    tempC: [1 / 110, 60 / 110], mslHpa: [1 / 210, -850 / 210], rhPct: [1 / 100, 0], uMs: [1 / 60, 0], vMs: [1 / 60, 0],
    precipMm: [1 / STEP_H / 10, 0], cloudLowPct: [1 / 100, 0], cloudMidPct: [1 / 100, 0], cloudHighPct: [1 / 100, 0],
});
/** The field as binary16 texels in the shader's packing. One table lookup per node. */
export function halfTexels(f) {
    const [m, c] = PACK[f.id], lut = new Uint16Array(65536), out = new Uint16Array(f.q.length), seen = new Uint8Array(65536);
    for (let k = 0; k < f.q.length; k++) {
        const i = f.q[k] + 32768;
        if (!seen[i]) { seen[i] = 1; lut[i] = toHalf((f.q[k] * f.scale + f.offset) * m + c); }
        out[k] = lut[i];
    }
    return out;
}

/**
 * One field averaged over each cell of the page's 360 × 180 lattice (js/weather-decode.js: column i
 * at −180° + i, row j at −90° + j·180/179), in the stored unit. The page's own code — the fronts,
 * the uplift field, the cloud decode's ground temperature — keeps working on that lattice. A mean,
 * not a point sample: a 0.25° field picked at every fourth node aliases (the gate's control).
 */
export function latticeMean(f, W = 360, H = 180, half = 0.5) {
    const out = new Float32Array(W * H), { ni, nj, deg, q } = f, n = Math.round(half / deg), tmp = new Float32Array(W * nj);
    for (let r = 0; r < nj; r++) for (let i = 0; i < W; i++) {
        const c = Math.round((i - 180) / deg) + ni;
        let s = 0;
        for (let d = -n; d <= n; d++) s += q[r * ni + ((c + d) % ni)] * (d === -n || d === n ? 0.5 : 1);
        tmp[r * W + i] = s / (2 * n);
    }
    for (let j = 0; j < H; j++) {
        const r0 = Math.round((180 - (j * 180) / (H - 1)) / deg);
        for (let i = 0; i < W; i++) {
            let s = 0, w = 0;
            for (let d = -n; d <= n; d++) { const r = r0 + d; if (r < 0 || r >= nj) continue; const a = d === -n || d === n ? 0.5 : 1; s += tmp[r * W + i] * a; w += a; }
            out[j * W + i] = (s / w) * f.scale + f.offset;
        }
    }
    return out;
}

/**
 * The page's three 360 × 180 buffers (js/weather-decode.js packing) with every channel the run has
 * replaced by the run's own. `lat(v)` gives a variable's blended lattice or null. Returns NEW arrays:
 * the feed owns the ones handed in. `replaced` names what was replaced.
 */
export function refineBuffers({ weather, wind, cloud }, lat) {
    const n = weather.length / 4, W = weather.slice(), U = wind.slice(), C = cloud.slice(), replaced = [];
    const put = (buf, ch, v, lo = 0, hi = 1) => {
        const a = lat(v); if (!a) return null;
        const [m, c] = PACK[v];
        for (let k = 0; k < n; k++) buf[k * 4 + ch] = Math.max(lo, Math.min(hi, a[k] * m + c));
        replaced.push(v); return a;
    };
    put(W, 0, 'tempC'); put(W, 1, 'mslHpa'); put(W, 2, 'rhPct');
    const u = lat('uMs'), v = lat('vMs');
    if (u && v) {
        put(U, 0, 'uMs', -1); put(U, 1, 'vMs', -1);
        for (let k = 0; k < n; k++) W[k * 4 + 3] = U[k * 4 + 2] = Math.min(1, Math.hypot(u[k], v[k]) * PACK.uMs[0]);
    }
    put(C, 0, 'cloudLowPct'); put(C, 1, 'cloudMidPct'); put(C, 2, 'cloudHighPct'); put(C, 3, 'precipMm');
    return { weather: W, wind: U, cloud: C, replaced };
}

/** 'GFS 0.25° · 00Z run · +16 h' */
export function sourceLine(index, t, res = '0p25') {
    if (!index?.runMs) return null;
    const h = Math.round((t - index.runMs) / HOUR);
    return `GFS ${index.res?.[res]?.deg ?? 0.25}° · ${new Date(index.runMs).toISOString().slice(11, 13)}Z run · ${h >= 0 ? '+' : ''}${h} h`;
}
