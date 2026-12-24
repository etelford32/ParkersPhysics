/**
 * landing.js — screening Mercury for landing sites (plan M6, second slice). PURE.
 *
 * A first cut, not a site certification: every 1° cell of the planet is judged on four things a
 * lander's designers would ask first, each from a model the page already runs, and the cells
 * that pass all of them are grouped into candidate REGIONS. A region is then handed to the
 * site card ("The Sun at one place"), which adds the terrain horizon and the slope's own
 * temperature.
 *
 *   1. SLOPE — the share of the cell's MESSENGER DEM nodes (5.3 km grid, the global map) whose
 *      slope is at most the limit. MEASURED heights, DERIVED slope over an 11 km baseline. A
 *      lander meets slopes on its own ~5 m scale, which are steeper: this is a LOWER BOUND on
 *      the slopes there, and the page says so. Each node's slope is surface.js slopeAt's own
 *      central difference (identical at the nodes, gated), computed once per map.
 *   2. PEAK GROUND TEMPERATURE — the hottest the level ground gets in a solar day, from the
 *      page's heat-flow field (thermal.js). MODELLED; between the field's columns the daily
 *      maxima are interpolated (gated against a column run at an off-grid place). The 3:2 lock
 *      makes the daily extremes depend on longitude modulo 180°.
 *   3. LANDING LIGHT — how many Earth days per solar day the Sun stands between two elevations
 *      (a low Sun to read the terrain's shadows by, not so low that the ground is dark). With
 *      the spin axis upright (2′), sin e = cos φ · cos(λ − λ☉) exactly, so the time the Sun
 *      spends in a window is a fraction of ONE sorted list of cos(λ − λ☉(t)) per longitude —
 *      the same at every latitude, read at sin e / cos φ (gated against direct sampling).
 *      DERIVED geometry, level ground, the Sun's centre: no terrain horizon here.
 *   4. (shown, not screened) the coldest night and the relief inside the cell.
 *
 * Not in the screen, and the page says so: rocks and craters below the DEM's resolution,
 * the terrain horizon (the site card has it), communication with Earth (date-dependent), how
 * a spacecraft gets there, and anything about the science.
 */
import { sunTable, SOLAR_DAY_DAYS } from './thermal.js';
import { R_SURFACE_KM } from './surface.js';

const DEG = Math.PI / 180;

/** The screening grid: 1° cells, rows north → south, columns from 180° W (the surface layout). */
export const GRID = Object.freeze({ nx: 360, ny: 180, stepDeg: 1 });
/** Time samples over one solar day for the light screen (uniform in time). */
export const LIGHT_STEPS = 1440;

/**
 * The defaults. They are a READER's choices, not physics: a lander team sets its own.
 * `verified: false` — no published Mercury lander requirement was read to choose them.
 */
export const DEFAULT_CRITERIA = Object.freeze({
    maxSlopeDeg: 3,          // at the 11 km baseline (steeper at a lander's scale)
    minSafeShare: 0.95,      // share of the cell's DEM nodes at or under the slope limit
    maxPeakK: 600,           // hottest level ground in a solar day
    lightLoDeg: 5,           // the landing-light window (Sun's centre above the horizon)
    lightHiDeg: 30,
    minLightDays: 10,        // Earth days per solar day with the Sun in the window
    verified: false,
});

/** True area of a cell (km²) on the 2439.4 km sphere. */
export function cellAreaKm2(j, { ny = GRID.ny, nx = GRID.nx } = {}) {
    const la1 = (90 - j * 180 / ny) * DEG, la2 = (90 - (j + 1) * 180 / ny) * DEG;
    return R_SURFACE_KM * R_SURFACE_KM * (2 * Math.PI / nx) * (Math.sin(la1) - Math.sin(la2));
}
export const cellCentre = (i, j) => ({ latDeg: 90 - (j + 0.5) * GRID.stepDeg, lonDeg: -180 + (i + 0.5) * GRID.stepDeg });

/**
 * Slope (deg) at every DEM node: surface.js slopeAt's central difference, evaluated on the nodes
 * (where its bilinear reads are the nodes themselves). Rows at the poles use the row beside them.
 */
export function nodeSlopes(g) {
    const { nx, ny, z } = g, out = new Float32Array(nx * ny);
    const dLat = 180 / ny, dLon = 360 / nx;
    const stepN = dLat * DEG * R_SURFACE_KM * 1e3;
    for (let j = 0; j < ny; j++) {
        const lat = 90 - (j + 0.5) * dLat;
        const stepE = dLon * DEG * R_SURFACE_KM * 1e3 * Math.max(Math.cos(lat * DEG), 0.02);
        // slopeAt reads lat ± dLat, clamped to the grid's first / last row
        const jn = Math.max(0, j - 1), js = Math.min(ny - 1, j + 1);
        const tN = j - 1 < 0 ? 0 : 1, tS = j + 1 > ny - 1 ? 0 : 1;   // clamp: the row itself
        for (let i = 0; i < nx; i++) {
            const ie = (i + 1) % nx, iw = (i - 1 + nx) % nx;
            const gE = (z[j * nx + ie] - z[j * nx + iw]) / (2 * stepE);
            const zN = tN ? z[jn * nx + i] : z[j * nx + i], zS = tS ? z[js * nx + i] : z[j * nx + i];
            const gN = (zN - zS) / (2 * stepN);
            out[j * nx + i] = Math.atan(Math.hypot(gE, gN)) / DEG;
        }
    }
    return out;
}

/**
 * Per-longitude sorted cos(λ − λ☉(t)) over one solar day, for λ at the screening cells' centres
 * modulo 180° (the 3:2 lock: λ and λ + 180° see the same day half a day apart).
 */
export function lightTables(steps = LIGHT_STEPS) {
    const sun = sunTable(steps), out = new Array(180);
    for (let k = 0; k < 180; k++) {
        const lam = k + 0.5, c = new Float64Array(steps);
        for (let s = 0; s < steps; s++) c[s] = Math.cos((lam - sun[s].lonSS) * DEG);
        c.sort();
        out[k] = c;
    }
    return { steps, tables: out };
}
const lowerBound = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; };
/** Earth days per solar day with the Sun's centre between elevations lo and hi (deg) at a cell. */
export function lightDays(light, latDeg, lonDeg, loDeg, hiDeg) {
    const k = Math.floor((((lonDeg % 180) + 180) % 180));
    const c = light.tables[Math.min(179, k)], cp = Math.cos(latDeg * DEG);
    if (cp <= 0 || hiDeg <= loDeg) return 0;
    const a = Math.sin(loDeg * DEG) / cp, b = Math.sin(hiDeg * DEG) / cp;
    if (a > 1) return 0;
    const n = lowerBound(c, Math.min(b, 1 + 1e-12) + (b >= 1 ? 1 : 0)) - lowerBound(c, a);
    return Math.max(0, n) / light.steps * SOLAR_DAY_DAYS;
}

/** Daily maximum and minimum of every column of the heat-flow field. */
export function columnExtremes(field) {
    const { lats, lons, steps, Ts } = field, n = lats.length * lons.length;
    const max = new Float32Array(n), min = new Float32Array(n);
    for (let c = 0; c < n; c++) {
        let hi = -Infinity, lo = Infinity;
        for (let s = 0; s < steps; s++) { const v = Ts[c * steps + s]; if (v > hi) hi = v; if (v < lo) lo = v; }
        max[c] = hi; min[c] = lo;
    }
    return { max, min };
}
/** Daily extreme at (lat, lon), bilinear in latitude and in longitude modulo 180°. */
export function extremeAt(field, ext, which, latDeg, lonDeg) {
    const { lats, lons } = field, nLo = lons.length, step = lons[1] - lons[0];
    const a = ext[which];
    const la = Math.min(Math.abs(latDeg), lats[lats.length - 1]);
    let i = 0; while (i < lats.length - 2 && la > lats[i + 1]) i++;
    const ti = Math.max(0, Math.min(1, (la - lats[i]) / (lats[i + 1] - lats[i])));
    const lon = ((lonDeg % 180) + 180) % 180;
    const j0 = Math.floor(lon / step) % nLo, j1 = (j0 + 1) % nLo, tj = (lon - j0 * step) / step;
    const v = (li) => a[li * nLo + j0] * (1 - tj) + a[li * nLo + j1] * tj;
    return v(i) * (1 - ti) + v(i + 1) * ti;
}

/**
 * What does not depend on the reader's limits, computed once per map: every node's slope, each
 * cell's relief and slope median, the light tables, and the field's daily extremes per cell.
 */
export function prepareScreen(g, field, { lightSteps = LIGHT_STEPS } = {}) {
    const { nx, ny } = GRID;
    if (g.nx % nx || g.ny % ny) throw new Error(`DEM ${g.nx}×${g.ny} does not tile the ${nx}×${ny} screen`);
    const fx = g.nx / nx, fy = g.ny / ny;
    const slope = nodeSlopes(g);
    const n = nx * ny;
    const relief = new Float32Array(n), slopeMed = new Float32Array(n);
    const peakK = new Float32Array(n), coldK = new Float32Array(n), area = new Float64Array(ny);
    const ext = field ? columnExtremes(field) : null;
    const buf = new Float32Array(fx * fy);
    for (let j = 0; j < ny; j++) {
        area[j] = cellAreaKm2(j);
        for (let i = 0; i < nx; i++) {
            let lo = Infinity, hi = -Infinity, k = 0;
            for (let y = j * fy; y < (j + 1) * fy; y++) for (let x = i * fx; x < (i + 1) * fx; x++) {
                const zz = g.z[y * g.nx + x]; if (zz < lo) lo = zz; if (zz > hi) hi = zz;
                buf[k++] = slope[y * g.nx + x];
            }
            const c = j * nx + i;
            relief[c] = hi - lo;
            buf.sort(); slopeMed[c] = buf[buf.length >> 1];
            if (ext) {
                const { latDeg, lonDeg } = cellCentre(i, j);
                peakK[c] = extremeAt(field, ext, 'max', latDeg, lonDeg);
                coldK[c] = extremeAt(field, ext, 'min', latDeg, lonDeg);
            }
        }
    }
    return { g, slope, fx, fy, relief, slopeMed, peakK: ext ? peakK : null, coldK: ext ? coldK : null,
             area, light: lightTables(lightSteps) };
}

/**
 * Judge every cell against the reader's limits. → { safeShare, lightDays, pass (Uint8: 1 pass),
 * fails (bit 1 slope, 2 heat, 4 light), passArea, totalArea }. Without a heat-flow field the
 * temperature test is NOT applied and `heatTested` says so (never a pass by default).
 */
export function screen(prep, criteria = DEFAULT_CRITERIA) {
    const C = { ...DEFAULT_CRITERIA, ...criteria };
    const { nx, ny } = GRID, n = nx * ny, { g, slope, fx, fy } = prep;
    const safeShare = new Float32Array(n), days = new Float32Array(n);
    const fails = new Uint8Array(n), pass = new Uint8Array(n);
    let passArea = 0, totalArea = 0;
    const per = fx * fy;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        let ok = 0;
        for (let y = j * fy; y < (j + 1) * fy; y++) for (let x = i * fx; x < (i + 1) * fx; x++) if (slope[y * g.nx + x] <= C.maxSlopeDeg) ok++;
        safeShare[c] = ok / per;
        const { latDeg, lonDeg } = cellCentre(i, j);
        days[c] = lightDays(prep.light, latDeg, lonDeg, C.lightLoDeg, C.lightHiDeg);
        let f = 0;
        if (safeShare[c] < C.minSafeShare) f |= 1;
        if (prep.peakK && prep.peakK[c] > C.maxPeakK) f |= 2;
        if (days[c] < C.minLightDays) f |= 4;
        fails[c] = f; pass[c] = f === 0 ? 1 : 0;
        totalArea += prep.area[j]; if (!f) passArea += prep.area[j];
    }
    return { criteria: C, safeShare, lightDays: days, fails, pass, passArea, totalArea, heatTested: !!prep.peakK };
}

/**
 * Passing cells grouped into regions (8-connected, longitude wraps), largest first. Each region
 * gives its area, centre (area-weighted, longitude as a circular mean), the worst of its peak
 * temperatures, the least light, and a SITE: the cell with the highest safe share (ties: the
 * smallest median slope) — what the page hands to the site card.
 */
export function regions(prep, res, { wrap = true, max = Infinity } = {}) {
    const { nx, ny } = GRID, label = new Int32Array(nx * ny).fill(-1), out = [];
    for (let s = 0; s < nx * ny; s++) {
        if (!res.pass[s] || label[s] >= 0) continue;
        const id = out.length, stack = [s]; label[s] = id;
        let A = 0, sx = 0, sy = 0, sz = 0, peak = -Infinity, light = Infinity, cells = 0, best = s;
        while (stack.length) {
            const c = stack.pop(), j = Math.floor(c / nx), i = c - j * nx;
            const a = prep.area[j], { latDeg, lonDeg } = cellCentre(i, j);
            A += a; cells++;
            sx += a * Math.cos(latDeg * DEG) * Math.cos(lonDeg * DEG); sy += a * Math.cos(latDeg * DEG) * Math.sin(lonDeg * DEG); sz += a * Math.sin(latDeg * DEG);
            if (prep.peakK) peak = Math.max(peak, prep.peakK[c]);
            light = Math.min(light, res.lightDays[c]);
            if (res.safeShare[c] > res.safeShare[best] || (res.safeShare[c] === res.safeShare[best] && prep.slopeMed[c] < prep.slopeMed[best])) best = c;
            for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
                if (!di && !dj) continue;
                const jj = j + dj; if (jj < 0 || jj >= ny) continue;
                let ii = i + di;
                if (ii < 0 || ii >= nx) { if (!wrap) continue; ii = (ii + nx) % nx; }
                const q = jj * nx + ii;
                if (res.pass[q] && label[q] < 0) { label[q] = id; stack.push(q); }
            }
        }
        const r = Math.hypot(sx, sy, sz);
        const bj = Math.floor(best / nx), bi = best - bj * nx;
        out.push({ id, cells, areaKm2: A,
            centre: { latDeg: Math.asin(sz / r) / DEG, lonDeg: Math.atan2(sy, sx) / DEG },
            peakK: prep.peakK ? peak : null, minLightDays: light,
            site: { ...cellCentre(bi, bj), safeShare: res.safeShare[best], slopeMedDeg: prep.slopeMed[best] } });
    }
    out.sort((a, b) => b.areaKm2 - a.areaKm2);
    return { regions: out.slice(0, max), count: out.length, label };
}

/**
 * The SMOOTHEST passing cells, at least `minSepKm` apart (great circle): the candidate SITES a
 * reader hands to the site card. Ranked by the median slope of the cell's DEM nodes, then by the
 * relief inside the cell — a smoothness ranking, nothing more: it knows nothing about science,
 * access or communication, and the page says so. Greedy: a cell is taken unless a better one
 * already sits within the separation.
 */
export function rankSites(prep, res, { n = 10, minSepKm = 400 } = {}) {
    const { nx } = GRID, idx = [];
    for (let c = 0; c < res.pass.length; c++) if (res.pass[c]) idx.push(c);
    idx.sort((a, b) => (prep.slopeMed[a] - prep.slopeMed[b]) || (prep.relief[a] - prep.relief[b]) || (a - b));
    const out = [], cosSep = Math.cos(minSepKm / R_SURFACE_KM);
    const unit = (la, lo) => [Math.cos(la * DEG) * Math.cos(lo * DEG), Math.cos(la * DEG) * Math.sin(lo * DEG), Math.sin(la * DEG)];
    for (const c of idx) {
        if (out.length >= n) break;
        const j = Math.floor(c / nx), i = c - j * nx, cc = cellCentre(i, j), u = unit(cc.latDeg, cc.lonDeg);
        if (out.some((o) => o.u[0] * u[0] + o.u[1] * u[1] + o.u[2] * u[2] > cosSep)) continue;
        out.push({ u, rank: out.length + 1, ...cc, slopeMedDeg: prep.slopeMed[c], reliefM: prep.relief[c], safeShare: res.safeShare[c],
                   peakK: prep.peakK ? prep.peakK[c] : null, coldK: prep.coldK ? prep.coldK[c] : null, lightDays: res.lightDays[c] });
    }
    return out.map(({ u, ...o }) => o);
}

/** One cell's numbers for the hover read-out. */
export function cellReport(prep, res, latDeg, lonDeg) {
    const { nx, ny } = GRID;
    const j = Math.min(ny - 1, Math.max(0, Math.floor((90 - latDeg) / GRID.stepDeg)));
    const i = ((Math.floor((lonDeg + 180) / GRID.stepDeg) % nx) + nx) % nx, c = j * nx + i;
    return { i, j, ...cellCentre(i, j), safeShare: res.safeShare[c], slopeMedDeg: prep.slopeMed[c], reliefM: prep.relief[c],
             peakK: prep.peakK ? prep.peakK[c] : null, coldK: prep.coldK ? prep.coldK[c] : null,
             lightDays: res.lightDays[c], fails: res.fails[c], pass: !!res.pass[c] };
}

/**
 * The worker's entry point (and the page's inline fallback — the same function): prepare once
 * per DEM + field (`state` caches it), then screen with `req.criteria`. Returns plain arrays
 * the page draws; the per-cell summary (slope, relief, temperatures) only when freshly prepared.
 */
export function landingRun(state, g, req) {
    const t0 = Date.now();
    let fresh = false;
    if (req.field || !state.prep || state.g !== g) {
        state.prep = prepareScreen(g, req.field || state.field || null);
        state.g = g; if (req.field) state.field = req.field; fresh = true;
    }
    const prep = state.prep, res = screen(prep, req.criteria);
    const reg = regions(prep, res);
    const sites = rankSites(prep, res, { n: req.nSites || 10, minSepKm: req.minSepKm || 400 });
    const out = { criteria: res.criteria, pass: res.pass, fails: res.fails, safeShare: res.safeShare, lightDays: res.lightDays,
                  passArea: res.passArea, totalArea: res.totalArea, heatTested: res.heatTested, regionCount: reg.count,
                  largestRegionKm2: reg.regions.length ? reg.regions[0].areaKm2 : 0, sites, ms: Date.now() - t0 };
    if (fresh || req.summary) Object.assign(out, { summary: { slopeMed: prep.slopeMed, relief: prep.relief, peakK: prep.peakK, coldK: prep.coldK } });
    return out;
}
