/**
 * Vercel Edge Function: /api/noaa/aurora-grid
 *
 * Source: OVATION Prime auroral nowcast
 *   ovation_aurora_latest.json   — 1° × 1° probability grid, 5-min cadence
 *
 * Why a second OVATION route (sibling to /api/noaa/aurora)
 * ───────────────────────────────────────────────────────
 * /api/noaa/aurora integrates the grid down to two hemispheric-power
 * scalars and throws the grid away — perfect for the earth-shader's oval
 * intensity, useless for "show me WHERE the aurora is right now." The
 * AurOracle 3D analyzer needs the actual footprint: the bright cells of
 * the oval, so it can plot them on a globe and call out the brightest
 * regions.
 *
 * The raw payload is ~1.5 MB (65k cells). We do NOT want the browser
 * pulling that every 5 minutes for a 300×400 widget, so this route
 * downsamples server-side to the auroral band (|lat| ≥ 40°), drops cells
 * below a visibility floor, strides longitude, sorts by probability and
 * caps the result — a few KB of "bright cells" plus hemispheric power
 * (SWPC's published value; the grid integral only as a flagged estimate —
 * `power_source` says which).
 */
import { jsonOk, jsonError, fetchWithTimeout, isoTag } from '../_lib/responses.js';
import {
    HEMI_POWER_URL, parseHemiPower, gridIntegral, gridEstimateGw, activityFor,
} from '../_lib/ovation-power.js';
import { encodeBand } from '../../js/ovation-grid.js';

export const config = { runtime: 'edge' };

const NOAA_AURORA = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const CACHE_TTL   = 300;   // 5 min — matches OVATION cadence

// Hemispheric power: SWPC's PUBLISHED value when the hemi-power file answers,
// else the grid integral as a flagged ESTIMATE — api/_lib/ovation-power.js is
// the one copy of both (the old private 0.025 scale read ~20× high).

// Downsample knobs. The auroral oval lives poleward of ~55° mag-lat; 40°
// geographic is a generous floor that still excludes the quiet mid-lats
// without clipping a big storm's equatorward edge.
const MIN_LAT     = 40;    // |latitude| floor (deg)
const MIN_PROB    = 4;     // drop near-zero cells (percent)
const LON_STRIDE  = 2;     // keep every Nth longitude column
const MAX_CELLS   = 700;   // hard cap on returned cells (payload guard)

export default async function handler() {
    // The published power file is ~10 KB; fetch it beside the grid.
    const hpP = fetchWithTimeout(HEMI_POWER_URL, { headers: { Accept: 'text/plain' }, timeoutMs: 8000 })
        .then(r => (r.ok ? r.text() : null)).catch(() => null);
    let raw;
    try {
        const res = await fetchWithTimeout(NOAA_AURORA, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        raw = await res.json();
    } catch (e) {
        return jsonError('upstream_unavailable', e.message, { source: 'NOAA SWPC' });
    }
    if (!raw || !Array.isArray(raw.coordinates)) {
        return jsonError('parse_error', 'Unexpected ovation_aurora format', { source: 'NOAA SWPC' });
    }

    // Collect the downsampled bright cells for the auroral band.
    const cells = [];
    for (const row of raw.coordinates) {
        if (!Array.isArray(row) || row.length < 3) continue;
        const lon  = parseFloat(row[0]);     // 0..359 East — "[Longitude, Latitude, Aurora]"
        const lat  = parseFloat(row[1]);     // -90..90
        const prob = parseFloat(row[2]);     // 0..100 (percent)
        if (!Number.isFinite(lat) || !Number.isFinite(prob)) continue;

        if (Math.abs(lat) < MIN_LAT) continue;
        if (prob < MIN_PROB) continue;
        if (!Number.isFinite(lon) || (Math.round(lon) % LON_STRIDE) !== 0) continue;
        // Compact: integers only. [lonEast, lat, prob].
        cells.push([Math.round(lon), Math.round(lat), Math.round(prob)]);
    }

    // Brightest first, then cap. The client wants the strongest cells most;
    // truncating the tail just thins the dim fringe of the oval.
    cells.sort((a, b) => b[2] - a[2]);
    const capped = cells.length > MAX_CELLS ? cells.slice(0, MAX_CELLS) : cells;
    // The COMPLETE grid (every 1° cell of the planet, no floor, no cap) —
    // the cap above drops a storm's dim equatorward edge first, so a map must
    // be drawn from `band`, never from `cells` (js/ovation-grid.js).
    const band = encodeBand(raw.coordinates);

    const rows = parseHemiPower(await hpP);
    const pub  = rows.length ? rows[rows.length - 1] : null;
    const est  = pub ? null : gridEstimateGw(gridIntegral(raw.coordinates));
    const northPower = pub ? pub.north : est?.north ?? null;
    const southPower = pub ? pub.south : est?.south ?? null;
    const powerSource = pub ? 'swpc-published' : 'grid-estimate';

    const forecastTime = raw['Forecast Time'] ?? raw.forecast_time ?? null;
    const updatedISO   = isoTag(forecastTime);
    const updatedMs    = updatedISO ? new Date(updatedISO).getTime() : NaN;
    const ageSeconds   = isNaN(updatedMs) ? null : Math.max(0, Math.floor((Date.now() - updatedMs) / 1000));

    return jsonOk({
        source:      'NOAA SWPC OVATION Prime ovation_aurora_latest via Vercel Edge',
        age_seconds: ageSeconds,
        data: {
            updated:   updatedISO,
            north_gw:  northPower,
            south_gw:  southPower,
            activity:  activityFor(northPower),
            power_source: powerSource,
            // [lonEast(0..359), lat(-90..90), prob(0..100)], brightest first.
            cells:     capped,
            cell_count: capped.length,
            // How many qualifying cells the 700 cap dropped (dimmest first).
            cells_dropped: cells.length - capped.length,
            band,
        },
        units: { power_GW: 'Gigawatts (hemispheric integrated power)', prob: 'percent chance of visible aurora' },
    }, { maxAge: CACHE_TTL });
}
