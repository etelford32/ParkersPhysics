/**
 * api/_lib/farside-sources.js — shared far-side upstream resolution.
 *
 * Single source of truth for the far-side map upstreams, imported by BOTH the
 * browser-facing edge proxy (api/solar/farside.js) and the ingestion cron
 * (api/cron/farside-ingest.js) so the two never drift.
 *
 * The real NSO/ESA archive paths shift over time and may need allow-listing in
 * the deployment's network policy before they resolve, so each upstream is
 * OVERRIDABLE via a Vercel env var with no code change.
 *
 * WHAT ANSWERS (checked 2026-12-31, from a build machine and through production's
 * own /api/solar/farside): all four `…_latest.fits` URLs this file shipped with
 * answer 404. gong.nso.edu/data/farside/ stopped in June
 * 2012; NSO's live product is farside.nso.edu, and its older "legacy" pipeline
 * ends on 2027-01-01, so GONG reads the updated one (`f6u`). The other three
 * are still 404 and unreplaced: an imager's disc picture is not a Carrington
 * phase map, so a working URL alone would not make them maps.
 */

// GONG, updated pipeline: one 360×180 calibrated phase-shift map in Carrington
// longitude × latitude every 12 h, documented at farside.nso.edu/calib_info.html
// (`mrf6uYYMMDDtHHMM_fsrs.fits.gz`). There is no "latest" file: the {…} fields
// are filled per 12 h slot, newest first. Courtesy NSO/NISP GONG.
const GONG_MAP = 'https://farside.nso.edu/oQR/f6u/{YYYYMM}/mrf6u{YYMMDD}/mrf6u{YYMMDD}t{HHMM}_fsrs.fits.gz';

// In honest priority order: GONG always, imagers when geometry cooperates, HMI
// as a seismic cross-check. solo / stereo / hmi: 404, see the header.
export const DEFAULT_UPSTREAM = Object.freeze({
    gong:   GONG_MAP,
    solo:   'https://www.sidc.be/EUI/data/lastingestednonop/L2/farside_latest.fits',
    stereo: 'https://stereo-ssc.nascom.nasa.gov/beacon/latest_256/ahead_euvi_195_latest.fits',
    hmi:    'http://jsoc.stanford.edu/data/farside/farside_latest.fits',
});

/** The same map as a picture, for the page's 120 px thumbnail: NSO's far-side
 *  disc (33 KB; their longitude–latitude plot of it is 14 megapixels). */
const DEFAULT_PICTURE = Object.freeze({
    gong: 'https://farside.nso.edu/oQR/f6r/{YYYYMM}/mrf6r{YYMMDD}/mrf6r{YYMMDD}t{HHMM}.jpg',
});

export const ENV_KEY = Object.freeze({
    gong:   'FARSIDE_GONG_URL',
    solo:   'FARSIDE_SOLO_URL',
    stereo: 'FARSIDE_STEREO_URL',
    hmi:    'FARSIDE_HMI_URL',
});

export const SOURCES = Object.keys(DEFAULT_UPSTREAM);

export function isKnownSource(source) {
    return !!DEFAULT_UPSTREAM[String(source || '').toLowerCase()];
}

const SLOT_MS = 12 * 3600 * 1000;
/** How far back the walk goes: 4 days. Past that the feed has stopped, and the
 *  run must fail rather than re-store an old map as a success. */
export const MAX_SLOTS = 8;

/**
 * The URLs to try for a source, newest first. A plain URL (or env override) is
 * the only candidate; one with {YYYYMM} {YYMMDD} {HHMM} fields is expanded over
 * the last MAX_SLOTS 12 h slots. An override replaces the picture as well.
 */
export function upstreamCandidates(source, nowMs = Date.now(), { picture = false } = {}) {
    const s = String(source || '').toLowerCase();
    if (!DEFAULT_UPSTREAM[s]) return [];
    const url = process.env[ENV_KEY[s]] || (picture && DEFAULT_PICTURE[s]) || DEFAULT_UPSTREAM[s];
    if (!url.includes('{')) return [url];
    return Array.from({ length: MAX_SLOTS }, (_, k) => {
        const [, yyyy, mm, dd, hh] = new Date((Math.floor(nowMs / SLOT_MS) - k) * SLOT_MS).toISOString()
            .match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d)/);
        return url.replaceAll('{YYYYMM}', yyyy + mm).replaceAll('{YYMMDD}', yyyy.slice(2) + mm + dd).replaceAll('{HHMM}', `${hh}00`);
    });
}

/**
 * Walk candidates with `get(url)` → Response. A 404 is "not published yet"
 * (NSO posts a map ~14.5 h after its time); anything else — an answer, another
 * status, a throw — ends the walk, so an outage is not hammered eight times.
 * Returns the last { url, res }.
 */
export async function fetchNewest(urls, get) {
    let last = null;
    for (const url of urls) {
        last = { url, res: await get(url) };
        if (last.res.status !== 404) break;
    }
    return last;
}
