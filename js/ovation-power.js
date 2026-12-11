/**
 * js/ovation-power.js — hemispheric auroral power, PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * ONE copy of how NOAA's OVATION products become gigawatts — for the routes
 * (/api/noaa/aurora, /api/noaa/aurora-grid, via the api/_lib/ovation-power.js
 * re-export) AND the browser (js/swpc-feed.js → earth.html, sun.html,
 * solar-system.html, space-weather.html). It lives in js/ because api/ is not
 * served statically. Node-gated by tests/ovation-power.mjs on REAL SWPC files
 * (tests/fixtures/aurora/ — never hand-edit them).
 *
 * THE PUBLISHED NUMBER WINS. SWPC publishes the hemispheric power it computes
 * from OVATION in text/aurora-nowcast-hemi-power.txt (5-min cadence, today's
 * rows since 00:00 UT). That is the authority; `parseHemiPower` reads it.
 *
 * THE GRID INTEGRAL IS ONLY A FALLBACK, AND IT IS AN ESTIMATE. The JSON grid
 * carries probabilities, not energy flux, so Σ p·cos(lat) → GW is an
 * empirical scale. Until 2026-12-07 that scale was 0.025, "tuned so quiet days
 * (sum ~250) → ~6 GW" — but a real quiet grid integrates to 7 000–20 000
 * (OVATION carries a low-probability floor over the whole polar cap), so
 * every route read ~20× high: 510 GW "extreme" on a Kp 2.7 day while SWPC's
 * own file said 26 GW. MEASURED pairs (grid integral ↔ published GW at the
 * SAME forecast time):
 *     2026-12-06 17:41  N 20 390 ↔ 26   S 19 244 ↔ 23
 *     2026-12-07 14:50  N  7 012 ↔ 11   S  9 544 ↔ 11
 * Ratios 0.00115–0.00157; GRID_GW_PER_UNIT is their pooled value. Both pairs
 * are QUIET — a storm may not scale linearly — so a grid-derived number is
 * always returned with `source: 'grid-estimate'` and clients must say "≈".
 */

export const HEMI_POWER_URL = 'https://services.swpc.noaa.gov/text/aurora-nowcast-hemi-power.txt';
export const PLANETARY_K_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';

/** GW per unit of Σ prob·cos(lat) — fitted to the pairs in the header. */
export const GRID_GW_PER_UNIT = 0.0013;

/**
 * DISPLAY brightness 0..1 for a hemispheric power in GW — the ONE mapping the
 * globe shaders (earth-skin u_aurora_power, sun.html u_aurora_north/south)
 * read. LOG between POWER_NORM_FLOOR_GW (→ 0) and POWER_NORM_FULL_GW (→ 1):
 *     2 GW 0 · 5 GW 0.20 · 10 GW 0.35 · 20 GW 0.50 · 50 GW 0.70 · 100 GW 0.85 · 200 GW 1
 * A display choice, not physics. It replaced `gw / 600` on the ~20× grid
 * number, which put a quiet day at 0.3–0.8 and SATURATED every storm; on the
 * real scale a linear /600 would put a quiet day at ~0.02 (an oval that
 * vanishes). The log keeps a quiet day where the visuals were tuned and gives
 * storms room to brighten. Unknown power → null (caller keeps its default).
 */
export const POWER_NORM_FLOOR_GW = 2;
export const POWER_NORM_FULL_GW  = 200;
export function auroraPowerNorm(gw) {
    if (gw == null || !Number.isFinite(Number(gw))) return null;
    const v = Math.max(Number(gw), POWER_NORM_FLOOR_GW);
    const n = Math.log(v / POWER_NORM_FLOOR_GW) / Math.log(POWER_NORM_FULL_GW / POWER_NORM_FLOOR_GW);
    return Math.min(1, Math.max(0, n));
}

/**
 * The CURRENT row of a parsed hemi-power file: the newest row whose
 * OBSERVATION time is at or before nowMs (the file's last rows are the
 * nowcast's ~30-min look-ahead, stamped by valid time; the observation stamp
 * is when the number was made). null when there is none.
 */
export function currentHemiPower(rows, nowMs) {
    if (!Array.isArray(rows)) return null;
    let best = null;
    for (const r of rows) if (r.obsMs <= nowMs && (!best || r.obsMs >= best.obsMs)) best = r;
    return best;
}

/** Activity class on the published-GW scale (thresholds the whole site uses). */
export function activityFor(gw) {
    if (!Number.isFinite(gw)) return 'unknown';
    if (gw >= 100) return 'extreme';
    if (gw >= 50)  return 'high';
    if (gw >= 20)  return 'active';
    if (gw >= 5)   return 'moderate';
    return 'quiet';
}

const _stamp = (s) => {
    // YYYY-MM-DD_HH:MM (UTC)
    const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2}):(\d{2})$/.exec(s || '');
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
};
const _gw = (s) => {
    if (s == null || /n\/a/i.test(s)) return null;
    const v = Number(s);
    return Number.isFinite(v) && v >= 0 ? v : null;
};

/**
 * Parse aurora-nowcast-hemi-power.txt → rows oldest-first:
 *   { obsMs, validMs, north, south }   (GW; null where NOAA wrote n/a)
 * Comment lines (#) and anything unparseable are skipped, never zero-filled.
 */
export function parseHemiPower(text) {
    if (typeof text !== 'string') return [];
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
        if (!line || line[0] === '#') continue;
        const f = line.trim().split(/\s+/);
        if (f.length < 4) continue;
        const obsMs = _stamp(f[0]), validMs = _stamp(f[1]);
        if (!Number.isFinite(obsMs) || !Number.isFinite(validMs)) continue;
        const north = _gw(f[2]), south = _gw(f[3]);
        if (north == null && south == null) continue;
        rows.push({ obsMs, validMs, north, south });
    }
    rows.sort((a, b) => a.validMs - b.validMs);
    return rows;
}

/** Σ prob·cos(lat) per hemisphere over an OVATION coordinates grid. */
export function gridIntegral(coordinates) {
    if (!Array.isArray(coordinates) || !coordinates.length) return null;
    let north = 0, south = 0, n = 0;
    for (const row of coordinates) {
        if (!Array.isArray(row) || row.length < 3) continue;
        const lat = Number(row[1]), p = Number(row[2]);
        if (!Number.isFinite(lat) || !Number.isFinite(p)) continue;
        const w = p * Math.cos(lat * Math.PI / 180);
        if (lat >= 0) north += w; else south += w;
        n++;
    }
    return n ? { north, south } : null;
}

/** Grid integral → GW estimate (see header: an ESTIMATE, quiet-day fit). */
export function gridEstimateGw(integral) {
    if (!integral) return null;
    return { north: integral.north * GRID_GW_PER_UNIT, south: integral.south * GRID_GW_PER_UNIT };
}

/**
 * Parse SWPC products/noaa-planetary-k-index.json (array of objects with
 * time_tag + Kp; older payloads are a header-row table) → [{ tMs, kp }]
 * oldest-first. Each Kp describes the 3-hour block STARTING at tMs.
 */
export function parsePlanetaryK(json) {
    if (!Array.isArray(json) || !json.length) return [];
    const out = [];
    if (Array.isArray(json[0])) {
        const head = json[0].map(String);
        const ti = head.indexOf('time_tag'), ki = head.findIndex(h => /^kp$/i.test(h));
        if (ti < 0 || ki < 0) return [];
        for (const r of json.slice(1)) out.push({ t: r[ti], kp: r[ki] });
    } else {
        for (const r of json) out.push({ t: r?.time_tag, kp: r?.Kp ?? r?.kp });
    }
    return out
        .map(r => ({ tMs: Date.parse(String(r.t || '').replace(' ', 'T') + (/Z$/.test(r.t || '') ? '' : 'Z')), kp: Number(r.kp) }))
        .filter(r => Number.isFinite(r.tMs) && Number.isFinite(r.kp) && r.kp >= 0 && r.kp <= 9)
        .sort((a, b) => a.tMs - b.tMs);
}

/** Observed Kp for the 3-hour block CONTAINING tMs, else null (never the nearest). */
export function kpAt(kpRows, tMs) {
    for (let i = kpRows.length - 1; i >= 0; i--) {
        const r = kpRows[i];
        if (r.tMs <= tMs) return tMs < r.tMs + 3 * 3600e3 ? r.kp : null;
    }
    return null;
}

/**
 * Compact series for clients: [[validMs, north, south, kp|null], …] oldest-first.
 * Rows at or before `nowMs` only carry observed Kp; a valid time past the
 * newest observed block gets null (the client may not invent one).
 */
export function seriesWithKp(rows, kpRows) {
    return rows.map(r => [r.validMs, r.north, r.south, kpRows.length ? kpAt(kpRows, r.validMs) : null]);
}
