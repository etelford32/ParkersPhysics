/**
 * Vercel Edge Function: /api/noaa/aurora
 *
 * Hemispheric auroral power (GW) — the number AurOracle's live drivers and
 * ensemble forecaster run on. The rules live in api/_lib/ovation-power.js
 * (PURE, node-gated by tests/ovation-power.mjs); read its header first.
 *
 *   1. SWPC's PUBLISHED value (text/aurora-nowcast-hemi-power.txt) is the
 *      authority, and its rows since 00:00 UT come back as `series` so a
 *      client's forecaster has history on its first load instead of after an
 *      hour with the tab open. Each row carries the OBSERVED planetary Kp of
 *      its 3-hour block (null where none is observed yet — never invented).
 *   2. Only when that file is down is the OVATION grid integrated, and the
 *      result is labelled `source: 'grid-estimate'` + `freshness: 'stale'`:
 *      it is a quiet-day empirical scale (the old one read ~20× high).
 *   3. Both down ⇒ 503 (the clients keep their last value and say so).
 *
 *   data.current: { aurora_power_north_GW, aurora_power_south_GW,
 *                   aurora_activity, source: 'swpc-published'|'grid-estimate',
 *                   derived: bool }
 *   data.series:  [[validMs, north, south, kp|null], …] oldest-first
 */
import { jsonOk, jsonError, fetchWithTimeout, isoTag } from '../_lib/responses.js';
import {
    HEMI_POWER_URL, PLANETARY_K_URL, parseHemiPower, parsePlanetaryK, seriesWithKp,
    gridIntegral, gridEstimateGw, activityFor,
} from '../_lib/ovation-power.js';

export const config = { runtime: 'edge' };

const NOAA_AURORA = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const CACHE_TTL   = 300;

async function getText(url) {
    const r = await fetchWithTimeout(url, { headers: { Accept: 'text/plain' }, timeoutMs: 8000 });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
}
async function getJson(url) {
    const r = await fetchWithTimeout(url, { headers: { Accept: 'application/json' }, timeoutMs: 8000 });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
}
const ageOf = (ms) => Number.isFinite(ms) ? Math.max(0, Math.floor((Date.now() - ms) / 1000)) : null;

export default async function handler() {
    const [hp, kp] = await Promise.allSettled([getText(HEMI_POWER_URL), getJson(PLANETARY_K_URL)]);
    const rows   = hp.status === 'fulfilled' ? parseHemiPower(hp.value) : [];
    const kpRows = kp.status === 'fulfilled' ? parsePlanetaryK(kp.value) : [];
    const reasons = [];
    if (hp.status !== 'fulfilled') reasons.push(`hemi-power: ${hp.reason?.message || 'failed'}`);
    else if (!rows.length) reasons.push('hemi-power: no rows');
    if (kp.status !== 'fulfilled') reasons.push(`planetary-k: ${kp.reason?.message || 'failed'}`);

    if (rows.length) {
        const last = rows[rows.length - 1];
        return jsonOk({
            source: 'NOAA SWPC aurora-nowcast-hemi-power (published) via Vercel Edge',
            age_seconds: ageOf(last.obsMs),
            ...(reasons.length ? { reasons } : {}),
            data: {
                updated: new Date(last.validMs).toISOString(),
                observed: new Date(last.obsMs).toISOString(),
                current: {
                    aurora_power_north_GW: last.north,
                    aurora_power_south_GW: last.south,
                    aurora_activity: activityFor(last.north),
                    source: 'swpc-published',
                    derived: false,
                },
                series: seriesWithKp(rows, kpRows),
            },
            units: { power_GW: 'Gigawatts (hemispheric integrated power)', series: '[validMs, northGW, southGW, observedKp|null]' },
        }, { maxAge: CACHE_TTL });
    }

    // Fallback: integrate the grid — an ESTIMATE, flagged as one.
    let raw;
    try { raw = await getJson(NOAA_AURORA); }
    catch (e) { return jsonError('upstream_unavailable', [...reasons, `ovation: ${e.message}`].join('; '), { source: 'NOAA SWPC' }); }
    const est = gridEstimateGw(gridIntegral(raw?.coordinates));
    if (!est) return jsonError('parse_error', 'Unexpected ovation_aurora format', { source: 'NOAA SWPC' });
    const updatedISO = isoTag(raw['Forecast Time'] ?? raw.forecast_time ?? null);
    return jsonOk({
        source: 'NOAA SWPC OVATION grid (integrated estimate) via Vercel Edge',
        freshness: 'stale',
        reasons: [...reasons, 'grid-estimate'],
        age_seconds: ageOf(updatedISO ? Date.parse(updatedISO) : NaN),
        data: {
            updated: updatedISO,
            current: {
                aurora_power_north_GW: est.north,
                aurora_power_south_GW: est.south,
                aurora_activity: activityFor(est.north),
                source: 'grid-estimate',
                derived: true,
            },
            series: [],
        },
        units: { power_GW: 'Gigawatts (hemispheric integrated power)' },
    }, { maxAge: CACHE_TTL });
}
