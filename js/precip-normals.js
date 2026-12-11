/**
 * precip-normals.js — read a place's rain normal from the baked gauge normals.
 * PURE: no fetch, no DOM. Node-gated by tests/precip-normals.mjs.
 *
 * The files are data/precip/normals/*.json, baked by scripts/build-precip-normals.py
 * from GHCN-Daily 2016-2024 with scripts/precip_climatology.py — the SAME function and
 * years the operational fit in data/precip/calibration.json was trained against, so
 * js/precip-outlook.js is fed the predictor it was fitted on. The bake also writes
 * tests/fixtures/precip/normals-check.json: its own reads of a sample of gauges, which
 * this reader must reproduce exactly.
 *
 * THE RULES
 *   - A normal is a GAUGE's, and the nearest one is used only within NORMAL_MAX_KM;
 *     past that there is no normal and the outlook says so ('no-normal'), never a
 *     neighbour's from across a mountain range quietly passed off as this place's.
 *     The distance is returned so every reading can print it.
 *   - The day of year is the bake's: dayofyear − 1 of the CALENDAR date, 0..365,
 *     circular with period 366 (pandas convention — Dec 31 of a non-leap year is 364).
 *   - Samples every 5 days, read by linear interpolation; the error against the exact
 *     daily normal is MEASURED by the bake (index.json `sampling_error`).
 *   - A quantity the gauge could not form (no complete 7-day window) is null — never 0.
 */

export const NORMAL_MAX_KM = 75;
export const SHARD_DEG = 10;
const R_KM = 6371.0088;

/** The shard a point falls in: 'N40W110' style (floor of lat, lon to 10°). */
export function shardName(lat, lon) {
    const la = Math.floor(lat / SHARD_DEG) * SHARD_DEG;
    const lo = Math.floor(lon / SHARD_DEG) * SHARD_DEG;
    return `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
}

/**
 * Every shard a gauge within `maxKm` of (lat, lon) could be in: the site's own plus
 * any neighbour whose box lies within reach. `available` (the index's shard names)
 * drops the empty ones, so no request is made for an ocean box.
 */
export function shardsNear(lat, lon, { maxKm = NORMAL_MAX_KM, available = null } = {}) {
    const dLat = maxKm / 111.2;
    const cos = Math.max(0.01, Math.cos(Math.min(89.9, Math.abs(lat) + dLat) * Math.PI / 180));
    const dLon = Math.min(180, maxKm / (111.2 * cos));
    const out = new Set();
    for (const la of [lat - dLat, lat, lat + dLat]) {
        if (la < -90 || la > 90) continue;
        for (const lo of [lon - dLon, lon, lon + dLon]) {
            const w = ((lo + 540) % 360) - 180;
            out.add(shardName(Math.min(89.999, Math.max(-90, la)), w));
        }
    }
    const list = [...out].sort();
    return available ? list.filter((n) => available.includes(n)) : list;
}

export function distanceKm(lat1, lon1, lat2, lon2) {
    const r = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * r / 2) ** 2
        + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
    return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The nearest gauge across the loaded shards, or null past maxKm. Ties: the lower id. */
export function nearestGauge(shards, lat, lon, { maxKm = NORMAL_MAX_KM } = {}) {
    let best = null;
    for (const sh of shards) {
        if (!sh || !Array.isArray(sh.ids)) continue;
        for (let i = 0; i < sh.ids.length; i++) {
            const d = distanceKm(lat, lon, sh.lat[i], sh.lon[i]);
            if (d > maxKm) continue;
            if (!best || d < best.km || (d === best.km && sh.ids[i] < best.id)) {
                best = { id: sh.ids[i], lat: sh.lat[i], lon: sh.lon[i], elev: sh.elev?.[i] ?? null, km: d,
                         wet: sh.wet[i], heavy: sh.heavy[i], wkm: sh.wkm[i], q1: sh.q1[i], q2: sh.q2[i] };
            }
        }
    }
    return best;
}

/** dayofyear − 1 of a calendar date given as 'YYYY-MM-DD' (or {y, m, d}). */
export function doyIndex(date) {
    const [y, m, d] = typeof date === 'string' ? date.split('-').map(Number) : [date.y, date.m, date.d];
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000);
}

const SCALE = { wet: 1000, heavy: 1000, wkm: 10, q1: 10, q2: 10 };

/** One quantity's sampled series at doy (circular linear interpolation), or null. */
export function readSamples(values, samples, doy) {
    if (!Array.isArray(values) || values.some((x) => x == null)) return null;
    const xs = [...samples, 366];
    let j = 0;
    for (let i = 0; i < xs.length; i++) if (xs[i] <= doy) j = i;
    const n = samples.length;
    if (xs[j] === doy || j === xs.length - 1) return values[j % n];
    const a = values[j], b = values[(j + 1) % n];
    const t = (doy - xs[j]) / (xs[j + 1] - xs[j]);
    return a + (b - a) * t;
}

/**
 * The gauge's normal on a calendar date: { wet, heavy } as probabilities, { wkm, q1, q2 }
 * in mm (the 7-day total starting that day: its mean and terciles). Nulls stay null.
 */
export function normalAt(gauge, samples, date) {
    const doy = typeof date === 'number' ? date : doyIndex(date);
    const out = { doy };
    for (const k of Object.keys(SCALE)) {
        const vals = gauge?.[k];   // scaled BEFORE interpolating — the bake's order of operations
        out[k] = readSamples(Array.isArray(vals) ? vals.map((x) => (x == null ? null : x / SCALE[k])) : null, samples, doy);
    }
    return out;
}
