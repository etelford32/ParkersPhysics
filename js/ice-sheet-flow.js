/**
 * ice-sheet-flow.js — the Antarctic and Greenland ice sheets' surface flow (PURE kernel).
 *
 * The ONE reader of data/glaciers/icesheets/* (scripts/build-ice-sheet-flow.py): NASA ITS_LIVE
 * v2's static velocity mosaics at one of each file's own overview levels — Antarctica ~3.84 km
 * a cell (EPSG:3031), Greenland ~1.92 km (EPSG:3413) — as three byte planes: speed (log-coded),
 * flow direction in the projection's frame, and ice class (grounded / floating).
 *
 * OBSERVED, not modelled: this is the measured mean surface velocity, and a cell with ice but
 * no measurement stays unmeasured (speed 0 → NaN) — never filled. What the kernel adds:
 *
 *   project / unproject / scaleFactor   WGS-84 polar stereographic (Snyder 1987, eqs 21-33 to
 *                                       21-41), the two EPSG definitions in PROJECTIONS. Held in
 *                                       the gate to the tracked glaciers' own projected flowlines.
 *   decodeSheet / speedOfByte           the bytes → numbers (speedOfByte is exact at the byte's
 *                                       own value; a byte is a 4 % step in speed)
 *   sampleAt(sheet, lat, lon)           the cell containing a point (nearest cell — a byte-coded
 *                                       log speed and a wrapped direction are not interpolated)
 *   sheetStats                          areas by class and speed band with each cell's TRUE area
 *                                       (dx·dy / k², k the projection's scale there)
 *   stepTracers                         tracer motion for the globe. THE ONE DISHONESTY, disclosed
 *                                       wherever tracers are drawn: their rate is LOG-compressed
 *                                       (tracerRate) — ice at 1 m/yr and at 3 km/yr must both
 *                                       visibly move — so order is kept and ratios are not.
 *                                       Direction is the measured one.
 *
 * No DOM, no fetch, no three.js.
 */

export const INDEX_URL = '/data/glaciers/icesheets/index.json';
export const SHEET_DIR = '/data/glaciers/icesheets/';

const A = 6378137, F = 1 / 298.257223563, E2 = 2 * F - F * F, E = Math.sqrt(E2);
const D2R = Math.PI / 180;

/** The two projections, as EPSG defines them. */
export const PROJECTIONS = Object.freeze({
    3031: Object.freeze({ epsg: 3031, south: true, latTs: -71, lon0: 0 }),      // Antarctic Polar Stereographic
    3413: Object.freeze({ epsg: 3413, south: false, latTs: 70, lon0: -45 }),    // NSIDC Sea Ice Polar Stereographic North
});

const tOf = (phi) => { const s = Math.sin(phi); return Math.tan(Math.PI / 4 - phi / 2) / Math.pow((1 - E * s) / (1 + E * s), E / 2); };
const mOf = (phi) => { const s = Math.sin(phi); return Math.cos(phi) / Math.sqrt(1 - E2 * s * s); };

function consts(p) { const c = Math.abs(p.latTs) * D2R; return { tc: tOf(c), mc: mOf(c) }; }

/** Geodetic lat/lon (degrees, east-positive) → projected metres [x, y]. */
export function project(epsg, latDeg, lonDeg) {
    const p = PROJECTIONS[epsg]; if (!p) throw new Error(`unknown projection ${epsg}`);
    const { tc, mc } = consts(p), sgn = p.south ? -1 : 1;
    const phi = sgn * latDeg * D2R, lam = sgn * (lonDeg - p.lon0) * D2R;
    const rho = A * mc * tOf(phi) / tc;
    return [sgn * rho * Math.sin(lam), -sgn * rho * Math.cos(lam)];
}

/** Projected metres → [lat, lon] in degrees. */
export function unproject(epsg, x, y) {
    const p = PROJECTIONS[epsg]; if (!p) throw new Error(`unknown projection ${epsg}`);
    const { tc, mc } = consts(p), sgn = p.south ? -1 : 1;
    const rho = Math.hypot(x, y), t = rho * tc / (A * mc);
    let phi = Math.PI / 2 - 2 * Math.atan(t);
    for (let i = 0; i < 6; i++) { const s = Math.sin(phi); phi = Math.PI / 2 - 2 * Math.atan(t * Math.pow((1 - E * s) / (1 + E * s), E / 2)); }
    const lam = rho === 0 ? 0 : Math.atan2(sgn * x, -sgn * y);
    let lon = p.lon0 + sgn * lam / D2R;
    lon = ((lon + 540) % 360) - 180;
    return [sgn * phi / D2R, lon];
}

/** The projection's linear scale at a latitude (1 on the standard parallel). */
export function scaleFactor(epsg, latDeg) {
    const p = PROJECTIONS[epsg], { tc, mc } = consts(p), phi = Math.abs(latDeg) * D2R;
    const m = mOf(phi);
    return m < 1e-12 ? (mc / tc) * 0.5 * Math.sqrt(Math.pow(1 + E, 1 + E) * Math.pow(1 - E, 1 - E)) : (mc * tOf(phi)) / (tc * m);
}

// ── the bytes ────────────────────────────────────────────────────────────────
/** Speed in m/yr for a speed byte (NaN for 0 = no measurement). */
export function speedOfByte(b, logMax) { return b === 0 ? NaN : Math.pow(10, (b - 1) / 254 * logMax); }
/** The byte the baker writes for a speed (the encoder's twin; used by the gate and the legend). */
export function byteOfSpeed(v, logMax) { return !(v >= 0) ? 0 : 1 + Math.round(254 * Math.min(1, Math.max(0, Math.log10(Math.max(v, 1)) / logMax))); }
/** Direction byte → radians, counter-clockwise from the projection's +x (+y up). */
export function angleOfByte(b) { return b / 256 * 2 * Math.PI; }

export const CLASS = Object.freeze({ NONE: 0, GROUNDED: 1, FLOATING: 2 });
export const CLASS_LABEL = Object.freeze(['no ice', 'grounded ice', 'floating ice (ice shelf)']);

/** @param meta one entry of index.sheets  @param bytes Uint8Array (gunzipped)  @param encoding index.encoding */
export function decodeSheet(meta, bytes, encoding) {
    const { nx, ny } = meta.grid, n = nx * ny;
    if (bytes.length !== 3 * n) throw new Error(`${meta.id}: expected ${3 * n} bytes, got ${bytes.length}`);
    return {
        id: meta.id, name: meta.name, epsg: meta.epsg, grid: meta.grid, nx, ny, logMax: encoding.log_max,
        speed: bytes.subarray(0, n), dir: bytes.subarray(n, 2 * n), cls: bytes.subarray(2 * n, 3 * n),
    };
}

/** Fractional pixel coordinates (column, row from the north/top edge) of a projected point. */
export function pixelOf(sheet, x, y) { const g = sheet.grid; return [(x - g.x_left_m) / g.dx_m, (g.y_top_m - y) / g.dy_m]; }
/** Projected metres of a fractional pixel coordinate (cell centres are at +0.5). */
export function xyOfPixel(sheet, px, py) { const g = sheet.grid; return [g.x_left_m + px * g.dx_m, g.y_top_m - py * g.dy_m]; }

/** The cell containing lat/lon → { v (m/yr, NaN unmeasured), angle (rad, projection frame), cls, i, j }, or null outside the grid. */
export function sampleAt(sheet, latDeg, lonDeg) {
    if (PROJECTIONS[sheet.epsg].south ? latDeg > -55 : latDeg < 55) return null;
    const [x, y] = project(sheet.epsg, latDeg, lonDeg), [px, py] = pixelOf(sheet, x, y);
    const i = Math.floor(px), j = Math.floor(py);
    if (i < 0 || j < 0 || i >= sheet.nx || j >= sheet.ny) return null;
    const k = j * sheet.nx + i;
    return { v: speedOfByte(sheet.speed[k], sheet.logMax), angle: angleOfByte(sheet.dir[k]), cls: sheet.cls[k], i, j };
}

export const SPEED_BANDS = Object.freeze([10, 100, 1000]);   // m/yr edges for the area-by-speed summary

/**
 * Areas in km², with each cell's true area (dx·dy/k²). Returns
 * { grounded, floating, ice, measured (ice cells with a speed), measuredShare, fast: [{ above, km2 }], maxSpeed, p50, p99 }
 * — p50/p99 are area-weighted over measured ice cells.
 */
/**
 * The projection's linear scale as a function of the distance from the pole on the map (it depends on
 * nothing else): a table of `n` exact values, read linearly. sheetStats called unproject + scaleFactor
 * per cell — 1.3 s for the two sheets on the page's main thread (measured); the table is ~40× faster and
 * agrees with the exact value to better than 1e-8 (gated). Returns rho (m) → k.
 */
export function scaleByRadius(epsg, rhoMax, n = 4096) {
    const t = new Float64Array(n + 1), step = rhoMax / n;
    for (let q = 0; q <= n; q++) t[q] = scaleFactor(epsg, unproject(epsg, q * step, 0)[0]);
    return (rho) => { const f = Math.min(n - 1e-9, Math.max(0, rho / step)), q = Math.floor(f), u = f - q; return t[q] * (1 - u) + t[q + 1] * u; };
}

export function sheetStats(sheet, opts = {}) {
    const { nx, ny, grid: g } = sheet, cell = g.dx_m * g.dy_m / 1e6;
    let grounded = 0, floating = 0, measured = 0, maxB = 0;
    const fast = SPEED_BANDS.map(() => 0), hist = new Float64Array(256);
    const bandByte = SPEED_BANDS.map(v => byteOfSpeed(v, sheet.logMax));
    const kOf = opts.exact ? (rho) => scaleFactor(sheet.epsg, unproject(sheet.epsg, rho, 0)[0])
        : scaleByRadius(sheet.epsg, Math.hypot(Math.max(Math.abs(g.x_left_m), Math.abs(g.x_left_m + nx * g.dx_m)), Math.max(Math.abs(g.y_top_m), Math.abs(g.y_top_m - ny * g.dy_m))));
    for (let j = 0; j < ny; j++) {
        const y = g.y_top_m - (j + 0.5) * g.dy_m;
        for (let i = 0; i < nx; i++) {
            const k = j * nx + i, c = sheet.cls[k];
            if (!c) continue;
            const x = g.x_left_m + (i + 0.5) * g.dx_m;
            const kk = kOf(Math.hypot(x, y)), a = cell / (kk * kk);
            if (c === 1) grounded += a; else floating += a;
            const b = sheet.speed[k];
            if (!b) continue;
            measured += a; hist[b] += a; if (b > maxB) maxB = b;
            for (let q = 0; q < bandByte.length; q++) if (b >= bandByte[q]) fast[q] += a;
        }
    }
    const pct = (p) => { let acc = 0; for (let b = 1; b < 256; b++) { acc += hist[b]; if (acc >= p * measured) return speedOfByte(b, sheet.logMax); } return NaN; };
    const ice = grounded + floating;
    return { grounded, floating, ice, measured, measuredShare: ice ? measured / ice : 0,
        fast: SPEED_BANDS.map((v, q) => ({ above: v, km2: fast[q] })), maxSpeed: speedOfByte(maxB, sheet.logMax), p50: pct(0.5), p99: pct(0.99) };
}

/**
 * THE POLE GAP. ITS_LIVE's mosaic has no data — and its ice mask is empty — poleward of the
 * latitude its satellites' orbits reach (measured on the Antarctic file: 85.4° S, 0.82 million km² inside that circle).
 * That is a hole in the PRODUCT, not in the ice sheet, so the page draws and names it as
 * "not covered" and never as open ground or as a speed. Returns { edgeLatDeg, km2, rhoM } — the
 * most poleward latitude that still has a classified cell, the true area beyond it, and that
 * latitude's radius in the projection — or null when the pole is not inside the grid.
 */
export function poleGap(sheet) {
    const g = sheet.grid, [ppx, ppy] = pixelOf(sheet, 0, 0);
    if (ppx < 0 || ppy < 0 || ppx >= sheet.nx || ppy >= sheet.ny) return null;
    let rhoMin = Infinity;
    for (let j = 0; j < sheet.ny; j++) for (let i = 0; i < sheet.nx; i++) {
        if (!sheet.cls[j * sheet.nx + i]) continue;
        const x = g.x_left_m + (i + 0.5) * g.dx_m, y = g.y_top_m - (j + 0.5) * g.dy_m, r = Math.hypot(x, y);
        if (r < rhoMin) rhoMin = r;
    }
    if (!Number.isFinite(rhoMin) || rhoMin < g.dx_m * 2) return null;
    const edgeLat = unproject(sheet.epsg, rhoMin, 0)[0];
    let km2 = 0;
    const cell = g.dx_m * g.dy_m / 1e6;
    for (let j = 0; j < sheet.ny; j++) for (let i = 0; i < sheet.nx; i++) {
        const x = g.x_left_m + (i + 0.5) * g.dx_m, y = g.y_top_m - (j + 0.5) * g.dy_m, r = Math.hypot(x, y);
        if (r >= rhoMin) continue;
        const k = scaleFactor(sheet.epsg, unproject(sheet.epsg, x, y)[0]); km2 += cell / (k * k);
    }
    return { edgeLatDeg: edgeLat, km2, rhoM: rhoMin };
}

// ── tracers ──────────────────────────────────────────────────────────────────
export const TRACER = Object.freeze({
    minRate: 0.06,       // of the full rate, for ice at ≤ 1 m/yr (display)
    fullAt: 3000,        // m/yr at which a tracer moves at the full rate (display)
    kmPerSecond: 55,     // ground distance a full-rate tracer covers per second of wall time (display)
    lifeS: [5, 11],      // a tracer lives this long, then starts again somewhere else
});

/** Log-compressed tracer rate, 0…1 of the full rate, for a speed in m/yr. Monotonic; not proportional. */
export function tracerRate(v) {
    if (!(v > 0)) return 0;
    const u = Math.min(1, Math.max(0, Math.log10(Math.max(v, 1)) / Math.log10(TRACER.fullAt)));
    return TRACER.minRate + (1 - TRACER.minRate) * u;
}

/** Deterministic PRNG (mulberry32) — the tracer field is reproducible for a seed. */
export function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The measured ice cells' indices (where a tracer may start). */
export function seedCells(sheet) {
    const out = [];
    for (let k = 0; k < sheet.nx * sheet.ny; k++) if (sheet.speed[k] && sheet.cls[k]) out.push(k);
    return Uint32Array.from(out);
}

/** @returns tracer state: px, py (pixel coords), age, life (s), rate (0…1), ang (rad) per tracer */
export function makeTracers(sheet, n, seed = 1) {
    const T = { n, px: new Float32Array(n), py: new Float32Array(n), age: new Float32Array(n), life: new Float32Array(n),
        rate: new Float32Array(n), ang: new Float32Array(n), cells: seedCells(sheet), rand: rng(seed) };
    for (let i = 0; i < n; i++) { respawn(sheet, T, i); T.age[i] = T.rand() * T.life[i]; }
    return T;
}

function respawn(sheet, T, i) {
    const k = T.cells[Math.floor(T.rand() * T.cells.length)] ?? 0;
    T.px[i] = (k % sheet.nx) + T.rand(); T.py[i] = Math.floor(k / sheet.nx) + T.rand();
    T.age[i] = 0; T.life[i] = TRACER.lifeS[0] + T.rand() * (TRACER.lifeS[1] - TRACER.lifeS[0]);
    T.rate[i] = tracerRate(speedOfByte(sheet.speed[k], sheet.logMax)); T.ang[i] = angleOfByte(sheet.dir[k]);
}

/**
 * Advance every tracer by dt seconds of wall time along the measured direction of the cell it is
 * in, at the log-compressed rate. A tracer that leaves measured ice, or whose life is over, starts
 * again at a random measured cell.
 */
export function stepTracers(sheet, T, dt) {
    const pxPerS = TRACER.kmPerSecond * 1000 / sheet.grid.dx_m;
    for (let i = 0; i < T.n; i++) {
        T.age[i] += dt;
        const ci = Math.floor(T.px[i]), cj = Math.floor(T.py[i]);
        const inside = ci >= 0 && cj >= 0 && ci < sheet.nx && cj < sheet.ny, k = cj * sheet.nx + ci;
        if (T.age[i] > T.life[i] || !inside || !sheet.speed[k] || !sheet.cls[k]) { respawn(sheet, T, i); continue; }
        const r = tracerRate(speedOfByte(sheet.speed[k], sheet.logMax)), a = angleOfByte(sheet.dir[k]);
        T.rate[i] = r; T.ang[i] = a;
        T.px[i] += Math.cos(a) * r * pxPerS * dt;
        T.py[i] -= Math.sin(a) * r * pxPerS * dt;          // rows run north → south: +y is up the grid
    }
}

export const fmtArea = (km2) => (km2 >= 1e5 ? `${(km2 / 1e6).toFixed(2)} million km²` : `${Math.round(km2).toLocaleString('en-US')} km²`);
