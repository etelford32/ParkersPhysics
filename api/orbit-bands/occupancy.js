/**
 * /api/orbit-bands/occupancy — how many catalogued objects fly in each
 * operational altitude band (orbit-bands.html).
 *
 * Reads CelesTrak's `active` group (every active payload, ~17 k objects,
 * ~7 MB of OMM JSON) and the four fragmentation-debris groups the site's
 * `debris` composite already uses, normalises them with the SAME
 * api/_lib/omm.js the TLE route uses, and bins them with js/orbit-bands.js
 * `occupancy` — so the browser downloads a few kilobytes instead of 11 MB.
 *
 * Each group fails on its own: a dead group is listed in `reasons` and the
 * answer is `freshness: 'stale'`; nothing answered ⇒ 200 + `freshness:
 * 'expired'` with every reason, never a 5xx (the status page reads the body).
 * No query parameters: the groups are fixed here, so there is nothing to
 * pass through.
 *
 * MEASURED 2026-12-21: CelesTrak answers HTTP 403 to a repeat request for a
 * group it served minutes earlier (it asks clients not to re-download
 * unchanged data), so the 6 h edge cache is load-bearing — never shorten it
 * toward CelesTrak's ~2 h update cadence for a "fresher" count.
 */
import { jsonOk, fetchWithTimeout } from '../_lib/responses.js';
import { normalizeOmmPayload } from '../_lib/omm.js';
import { occupancy, OPS_BANDS, HISTOGRAM, NEAR_CIRCULAR_SPREAD_KM } from '../../js/orbit-bands.js';

export const config = { runtime: 'edge' };

const CELESTRAK_BASE = 'https://celestrak.org/NORAD/elements/gp.php';
const CACHE_S = 6 * 3600;           // CelesTrak refreshes ~every 2 h; band counts move slowly
const SWR_S = 24 * 3600;

/** The populations, in the order the page draws them. */
export const POPULATIONS = Object.freeze([
    { id: 'active', label: 'Active satellites', groups: ['active'] },
    { id: 'debris', label: 'Fragmentation debris (four events)',
      groups: ['fengyun-1c-debris', 'cosmos-2251-debris', 'iridium-33-debris', 'cosmos-1408-debris'] },
]);

async function fetchGroup(group) {
    const res = await fetchWithTimeout(`${CELESTRAK_BASE}?GROUP=${group}&FORMAT=JSON`, {
        timeoutMs: 20000, headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let body;
    try { body = await res.json(); } catch { throw new Error('not JSON'); }
    if (!Array.isArray(body)) throw new Error('no OMM records');
    return body;
}

/**
 * The response body, with the upstream injectable (the node gate passes the
 * real saved catalogue).
 */
export async function occupancyBody({ fetchJson = fetchGroup, nowMs = Date.now() } = {}) {
    const groups = POPULATIONS.flatMap((p) => p.groups);
    const settled = await Promise.allSettled(groups.map((g) => fetchJson(g)));
    const byGroup = Object.fromEntries(groups.map((g, i) => [g, settled[i]]));
    const reasons = [];
    const groupReport = {};
    const populations = POPULATIONS.map((p) => {
        const recs = [];
        let ok = 0;
        for (const g of p.groups) {
            const s = byGroup[g];
            if (s.status === 'fulfilled') {
                const n = normalizeOmmPayload(s.value);
                recs.push(...n.records);
                groupReport[g] = { ok: true, received: n.received, rejected: n.rejected };
                ok++;
            } else {
                groupReport[g] = { ok: false, error: String(s.reason?.message ?? s.reason).slice(0, 120) };
                reasons.push(`group_failed:${g}`);
            }
        }
        // Newest element epoch in the population (what "as of" means here).
        let newest = null;
        for (const r of recs) if (Number.isFinite(r.epoch_ms) && (newest == null || r.epoch_ms > newest)) newest = r.epoch_ms;
        return {
            id: p.id, label: p.label, groups: p.groups,
            complete: ok === p.groups.length, answered: ok > 0,
            newestEpoch: newest != null ? new Date(newest).toISOString() : null,
            ...occupancy(recs),
        };
    });
    const any = populations.some((p) => p.answered);
    return {
        updated: new Date(nowMs).toISOString(),
        freshness: !any ? 'expired' : reasons.length ? 'stale' : 'fresh',
        reasons,
        source: 'CelesTrak GP (18 SDS)',
        datum: 'page altitude (above 6371 km); CelesTrak perigee/apogee converted from WGS-72',
        bands: OPS_BANDS.map((b) => ({ id: b.id, name: b.name, minKm: b.minKm, maxKm: b.maxKm })),
        histogram: { ...HISTOGRAM, nearCircularSpreadKm: NEAR_CIRCULAR_SPREAD_KM },
        groups: groupReport,
        populations,
    };
}

export default async function handler() {
    const body = await occupancyBody();
    // A failed or partial answer is cached briefly so a recovered upstream shows soon.
    const maxAge = body.freshness === 'fresh' ? CACHE_S : 300;
    return jsonOk(body, { maxAge, swr: body.freshness === 'fresh' ? SWR_S : 600 });
}
