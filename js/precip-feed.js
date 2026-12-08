/**
 * precip-feed.js — the ONE loader of the precipitation outlook's three inputs, shared by
 * Climalytix's Rain outlook card (js/climalytix/precip-view.js) and EarthView's rain strip
 * (js/verdict-rain.js). It fetches and hands them to js/climalytix/precip-site.js — the one
 * assembly — and computes nothing itself:
 *
 *   · /api/climalytix/nwp?source=gefs  OUR GEFS archive (31-member mean + 5 members)
 *   · data/precip/normals/             the nearest long-record rain gauge's normals
 *   · data/precip/calibration.json     the coefficients and their measured skill
 *
 * A failed fetch is null and is never cached (the next ask retries); a dead archive comes
 * back as the route's own degraded body, which buildPrecipOutlook turns into state 'down'.
 */

import { nwpPath } from './climalytix/point-tile.js';
import { shardsNear, nearestGauge } from './precip-normals.js';
import { buildPrecipOutlook, isoDate } from './climalytix/precip-site.js';

const cache = new Map();
export function getJson(url) {
    if (!cache.has(url)) {
        cache.set(url, fetch(url, { headers: { Accept: 'application/json' } })
            .then((r) => (r.ok ? r.json() : null)).catch(() => null)
            .then((j) => { if (!j) cache.delete(url); return j; }));
    }
    return cache.get(url);
}

/** The nearest gauge's normals for a site: { gauge, samples, index } or { gauge: null }. */
export async function loadNormals(site, base = 'data/precip') {
    const index = await getJson(`${base}/normals/index.json`);
    if (!index) return { gauge: null, samples: null, index: null, failed: true };
    const names = shardsNear(site.lat, site.lon, { available: Object.keys(index.shards || {}) });
    const shards = await Promise.all(names.map((n) => getJson(`${base}/normals/${n}.json`)));
    if (shards.some((s) => !s)) return { gauge: null, samples: index.samples, index, failed: true };
    return { gauge: nearestGauge(shards, site.lat, site.lon), samples: index.samples, index };
}

/** The site's local UTC offset (s): the caller's, else the longitude's nominal zone. */
export function siteOffsetS(site, utcOffsetS) {
    return Number.isFinite(utcOffsetS) && utcOffsetS !== 0 ? utcOffsetS : Math.round(site.lon / 15) * 3600;
}

/**
 * Fetch the three inputs and assemble the outlook for `site` ({ lat, lon }).
 * Returns { model, normalsFailed } — model is buildPrecipOutlook's answer.
 */
export async function loadPrecipOutlook(site, { utcOffsetS, nowMs = Date.now(), base = 'data/precip' } = {}) {
    const [nwp, normals, cal] = await Promise.all([
        fetch(nwpPath({ ...site, source: 'gefs' }), { headers: { Accept: 'application/json' } })
            .then((r) => (r.ok ? r.json() : null)).catch(() => null),
        loadNormals(site, base),
        getJson(`${base}/calibration.json`),
    ]);
    const today = isoDate(nowMs + siteOffsetS(site, utcOffsetS) * 1000);
    const model = buildPrecipOutlook({ body: nwp, site, gauge: normals.gauge, samples: normals.samples, cal, today });
    return { model, normalsFailed: !!normals.failed };
}
