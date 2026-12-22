/**
 * Vercel Edge Function: /api/ring-current/dst-hourly
 *
 * The last N days (default 30, max 35) of HOURLY Kyoto quicklook Dst from our
 * own synchronized dataset (public.sw_geomag_dataset, through the ONE reader
 * api/_lib/sw-geomag-store.js) — the history the 1–7 day Dst outlook
 * (js/dst-outlook.js) needs: its 27-day recurrence term looks back one solar
 * rotation, which NOAA's 1-day kyoto-dst product (/api/noaa/dst) cannot reach.
 *
 *   GET /api/ring-current/dst-hourly            → 30 days
 *   GET /api/ring-current/dst-hourly?days=35
 *
 * Minute rows collapse to one value per hour, keyed by each row's native Dst
 * time (`dst_t`), never by row position (js/dst-outlook.js hourlyFromRows).
 * The same rows give the HOURLY L1 WIND the outlook's wind terms need
 * (VBs, √Pdyn, speed — js/dst-outlook.js hourlyWind, the ONE rule the bake
 * used on the archive), as `data.wind`.
 * The window is read in parallel 6-day chunks (each ≤ 8 640 rows).
 *
 * Never a 5xx: a failed or empty read is 200 + freshness:'expired' + reasons,
 * and a newest Dst older than 6 h is freshness:'stale'.
 */
import { jsonOk } from '../_lib/responses.js';
import { readSwGeomag } from '../_lib/sw-geomag-store.js';
import { hourlyFromRows, hourlyWind, windSamplesFromRows } from '../../js/dst-outlook.js';

export const config = { runtime: 'edge' };

const DAY = 86_400_000, CHUNK_DAYS = 6;
export const STALE_AFTER_MIN = 360;

/** PURE: the requested day count, clamped to [2, 35]. */
export function daysParam(params) {
    const n = Math.round(Number(params.get('days')));
    return Number.isFinite(n) && n > 0 ? Math.min(35, Math.max(2, n)) : 30;
}

/** PURE: the body for a set of hourly pairs at `nowMs`. */
export function body(pairs, nowMs, { days, reasons = [], wind = [] } = {}) {
    const last = pairs[pairs.length - 1];
    const ageMin = last ? (nowMs - last[0]) / 60_000 : null;
    const freshness = !pairs.length ? 'expired' : ageMin > STALE_AFTER_MIN ? 'stale' : 'fresh';
    if (!pairs.length && !reasons.length) reasons.push('no_dst_in_window');
    if (freshness === 'stale') reasons.push('dst_older_than_6h');
    const r3 = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
    const windOut = wind.filter((h) => Number.isFinite(h[1]) || Number.isFinite(h[2]) || Number.isFinite(h[3]))
        .map(([t, vbs, sqp, v]) => [new Date(t).toISOString().slice(0, 13), r3(vbs), r3(sqp), r3(v)]);
    if (pairs.length && !windOut.length) reasons.push('no_wind_in_window');
    return {
        source: 'Kyoto WDC quicklook Dst (via NOAA SWPC) as stored in parkersphysics sw_geomag_dataset',
        freshness,
        ...(reasons.length ? { reasons } : {}),
        age_min: ageMin == null ? null : Math.round(ageMin * 10) / 10,
        data: {
            updated: last ? new Date(last[0]).toISOString() : null,
            days,
            hours: pairs.map(([t, v]) => [new Date(t).toISOString().slice(0, 13), v]),
            wind: windOut,
        },
        units: {
            dst: 'nT, hourly; each value stamped at the start of its hour (Kyoto convention)',
            wind: '[hour, VBs mV/m, √Pdyn √nPa, speed km/s] — hourly means of L1 minutes, ≥ 30 of 60 present, else null',
        },
    };
}

export default async function handler(req) {
    const url = new URL(req.url);
    const days = daysParam(url.searchParams);
    const nowMs = Date.now();
    const end = Math.ceil(nowMs / 3_600_000) * 3_600_000, start = end - days * DAY;
    const chunks = [];
    for (let a = start; a < end; a += CHUNK_DAYS * DAY) chunks.push([a, Math.min(end, a + CHUNK_DAYS * DAY)]);
    const reasons = [];
    const got = await Promise.all(chunks.map(([a, b]) => readSwGeomag({
        startMs: a, endMs: b, select: 't,dst_nt,dst_t,dst_flag,sw_v_km_s,sw_n_cc,sw_bz_nt,sw_flag', maxRows: CHUNK_DAYS * 1440 + 10,
    }).then((r) => r.rows, (e) => { reasons.push(`read_failed:${String(e?.message ?? e).slice(0, 80)}`); return []; })));
    const rows = got.flat();
    const pairs = hourlyFromRows(rows);
    const wind = hourlyWind(windSamplesFromRows(rows));
    return jsonOk(body(pairs, nowMs, { days, reasons, wind }), { maxAge: pairs.length ? 900 : 120, swr: 300 });
}
