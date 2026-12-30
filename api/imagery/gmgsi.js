/**
 * Vercel Function (Node): /api/imagery/gmgsi
 *
 *   GET /api/imagery/gmgsi                       → JSON probe: the newest hour NOAA has published
 *   GET /api/imagery/gmgsi?t=YYYY-MM-DDTHH       → 2048×1024 PNG: R infrared code, G visible level, B how sure
 *
 * NOAA's hourly world composite (GMGSI) on a plain latitude/longitude grid, for
 * the places NASA's service has no geostationary satellite over: Africa, Europe,
 * the Indian Ocean. What the numbers mean and how they are regridded is the PURE
 * js/gmgsi.js; this file reads two public netCDF files, and keeps the result.
 *
 * An hour is built the first time someone asks (~5 s, ~12 MB read) and never
 * changes after, so it is kept in R2 and cached at the edge: no schedule to run,
 * nothing built when nobody looks, and past hours work for the time slider. An
 * hour NOAA does not have is a 404 that is not cached for long.
 *
 * The validated hour is the only input; the URL is rebuilt from a fixed host.
 * Node runtime for node:zlib, with the dual-mode default export.
 */
import zlib from 'node:zlib';
import * as hdf5 from '../../js/vendor/jsfive-0.4.0.mjs';
import { encodePng } from '../../js/glo30.js';
import { COMPOSITE, GRID, compositeHours, hourMs, hourPrefix, regridComposite } from '../../js/gmgsi.js';
import { jsonOk, jsonError, fetchWithTimeout } from '../_lib/responses.js';
import { R2_CONFIGURED, getSignedUrl, putObject } from '../_lib/r2-client.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const W = 2048, H = 1024;
const H5File = (hdf5.default ?? hdf5).File;
const r2Key = (hour) => `imagery/gmgsi/v1/${hour}.png`;
const CORS = { 'Access-Control-Allow-Origin': '*' };
const headers = (hour, how, coverage) => ({
    ...CORS, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600, s-maxage=2592000, immutable',
    'Access-Control-Expose-Headers': 'X-GMGSI-Hour, X-GMGSI-Coverage, X-GMGSI-Cache',
    'X-GMGSI-Hour': hour, 'X-GMGSI-Coverage': coverage, 'X-GMGSI-Cache': how,
});

async function listKey(product, hour) {
    const r = await fetchWithTimeout(`${COMPOSITE.host}/?list-type=2&prefix=${encodeURIComponent(hourPrefix(product, hour))}`, { timeoutMs: 10_000 });
    if (!r.ok) throw new Error(`listing HTTP ${r.status}`);
    return [...(await r.text()).matchAll(/<Key>([\w/.-]+\.nc)<\/Key>/g)].map((m) => m[1]).sort().at(-1) ?? null;
}

async function readPlane(key) {
    const r = await fetchWithTimeout(`${COMPOSITE.host}/${key}`, { timeoutMs: 25_000 });
    if (!r.ok) throw new Error(`object HTTP ${r.status}`);
    const d = new H5File(await r.arrayBuffer(), key).get('data');
    if (d.shape.at(-1) !== GRID.w || d.shape.at(-2) !== GRID.h) throw new Error('grid_changed');
    return d.value;
}

/** Build one hour: { png, coverage } or null when NOAA has not published it. A missing visible file costs only the visible channel. */
export async function buildHour(hour) {
    const [lwKey, visKey] = await Promise.all([listKey('LW', hour), listKey('VIS', hour)]);
    if (!lwKey) return null;
    const [lw, vis] = await Promise.all([readPlane(lwKey), visKey ? readPlane(visKey).catch(() => null) : null]);
    const lats = Float64Array.from({ length: GRID.h }, (_, j) => GRID.lat(j));
    const lons = Float64Array.from({ length: GRID.w }, (_, i) => GRID.lon(i));
    const { rgba, coverage } = regridComposite({ lw, vis, lats, lons, w: GRID.w, h: GRID.h }, W, H);
    const png = encodePng(rgba, W, H, (raw) => zlib.deflateSync(raw, { level: 6 }), { paeth: true, rgbIfOpaque: true });
    return { png, coverage: coverage.toFixed(3), complete: !!vis };
}

async function probe() {
    const base = { source: 'noaa-gmgsi', r2: R2_CONFIGURED };
    try {
        for (const hour of compositeHours(Date.now())) {
            const key = await listKey('LW', hour);
            if (!key) continue;
            const ageMin = Math.round((Date.now() - hourMs(hour)) / 60_000);
            const reasons = [...(ageMin > 150 ? ['newest_hour_old'] : []), ...(R2_CONFIGURED ? [] : ['r2_not_configured'])];
            return jsonOk({ ...base, newest: hour, updated: new Date(hourMs(hour)).toISOString(), age_min: ageMin, freshness: ageMin > 150 ? 'stale' : 'fresh', reasons }, { maxAge: 300, swr: 60 });
        }
        return jsonOk({ ...base, freshness: 'expired', reasons: ['no_recent_hour'] }, { maxAge: 120, swr: 60 });
    } catch (e) {
        return jsonOk({ ...base, freshness: 'expired', reasons: ['upstream_error'], note: String(e?.message || e).slice(0, 100) }, { maxAge: 120, swr: 60 });
    }
}

async function handler(req) {
    const hour = new URL(req.url, 'http://localhost').searchParams.get('t');
    if (hour == null) return probe();
    const ms = hourMs(hour);
    if (!Number.isFinite(ms) || ms < Date.UTC(2021, 0, 1) || ms > Date.now()) return jsonError('bad_request', 't must be a past UTC hour, YYYY-MM-DDTHH', { status: 400 });
    if (R2_CONFIGURED) {
        try {
            const r = await fetch(await getSignedUrl(r2Key(hour), { expiresIn: 300 }), { signal: AbortSignal.timeout(8000) });
            if (r.ok) return new Response(await r.arrayBuffer(), { status: 200, headers: headers(hour, 'r2', r.headers.get('x-amz-meta-coverage') || '') });
        } catch { /* build it instead */ }
    }
    let built;
    try { built = await buildHour(hour); } catch (e) {
        return new Response(JSON.stringify({ error: 'upstream', detail: String(e?.message || e).slice(0, 100) }), {
            status: 502, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }
    if (!built) return new Response(null, { status: 404, headers: { ...CORS, 'Cache-Control': 'public, max-age=60, s-maxage=60' } });
    if (R2_CONFIGURED && built.complete) {
        try { await putObject(r2Key(hour), built.png, { contentType: 'image/png', metadata: { coverage: built.coverage } }); } catch { /* serving it matters more than keeping it */ }
    }
    const h = headers(hour, 'built', built.coverage);
    if (!built.complete) h['Cache-Control'] = 'public, max-age=300, s-maxage=300';     // the visible file may still land
    return new Response(built.png, { status: 200, headers: h });
}

export default async function entry(req, res) {
    const response = await handler(req);
    if (res && typeof res.setHeader === 'function' && typeof res.end === 'function') {
        res.statusCode = response.status;
        response.headers.forEach((v, k) => { if (k !== 'content-length') res.setHeader(k, v); });
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
    }
    return response;
}
