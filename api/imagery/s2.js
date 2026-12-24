/**
 * Vercel Function (Node): /api/imagery/s2
 *
 *   GET /api/imagery/s2                         → JSON capability probe (lists one square, reads one header)
 *   GET /api/imagery/s2?z=&row=&col=[&period=]  → one 512² PNG of our 10 m cloud-free Sentinel-2 mosaic
 *
 * EarthView's finest imagery tier (EARTHVIEW_TERRAIN_ZOOM_PLAN.md Phase 2, 10 m).
 * Everything — the projection, the scene ranking by each scene's own SCL pixels,
 * the predictor, the composite — is the PURE js/s2-mosaic.js (gated by
 * tests/s2-mosaic.mjs); this file only does I/O and caching.
 *
 * A tile is IMMUTABLE per period (the 1st or 16th; its window is the 75 days
 * before it), so a finished tile is kept in R2 under `r2Key` and served from
 * there afterwards; the CDN caches it for a year. The first request for a tile
 * builds it (~15 s, ~60 MB read from the public archive, measured over Denver):
 * only tiles someone looked at are ever built. A tile with no clear pixels is
 * stored as an EMPTY object and answered 404 — the client draws the 30 m tier
 * there. Without R2 the route still builds, it just builds every time.
 *
 * Validated z/row/col/period are the only input; every URL is rebuilt from the
 * frozen host (no passthrough). Node runtime for node:zlib, with the dual-mode
 * default export (the trojans scar).
 */
import {
    validTile, periodFor, periodWindow, mgrsSquare, listSquare, parseSceneName,
    readSceneFile, planTile, S2_ATTRIBUTION, S2_VERSION,
} from '../../js/s2-mosaic.js';
import { jsonOk, jsonError } from '../_lib/responses.js';
import { s2Io, buildEncoded, readStored, store, R2_CONFIGURED } from '../_lib/s2-tile.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const TILE_HEADERS = {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'X-S2-Looks, X-S2-Coverage, X-S2-Period, X-S2-Cache',
};
const EMPTY_HEADERS = { 'Cache-Control': 'public, max-age=86400, s-maxage=2592000', 'Access-Control-Allow-Origin': '*' };

// One header cache per warm instance: neighbouring tiles share scenes.
const _io = s2Io();
const io = () => _io;

function parseQuery(q) {
    const z = Number(q.z), row = Number(q.row), col = Number(q.col);
    if (!validTile(z, row, col)) return { error: 'z must be 12 or 13 and row/col a tile of the GIBS 4326 grid' };
    const now = periodFor(Date.now());
    const period = q.period || now;
    if (!periodWindow(period)) return { error: 'period must be YYYY-MM-01 or YYYY-MM-16' };
    if (period > now) return { error: 'that period has not ended yet' };
    return { z, row, col, period };
}

const PROBE = { lat: 39.25, lon: -105.5 };     // the Front Range square 13SDD, imaged every few days

async function probe() {
    const sq = mgrsSquare(PROBE.lat, PROBE.lon);
    const period = periodFor(Date.now());
    const base = { source: 'sentinel-2-l2a-cogs', version: S2_VERSION, period, square: sq.id, r2: R2_CONFIGURED, attribution: S2_ATTRIBUTION };
    try {
        const names = await listSquare(sq, sq.band, periodWindow(period), io());
        const scenes = names.map(parseSceneName).filter(Boolean).sort((a, b) => b.ms - a.ms);
        if (!scenes.length) return jsonOk({ ...base, ok: false, freshness: 'stale', reasons: ['no_scenes_listed'] }, { maxAge: 300, swr: 60 });
        const g = planTile(13, Math.floor((90 - PROBE.lat) / (288 / 8192)), Math.floor((PROBE.lon + 180) / (288 / 8192))).squares[0];
        const head = await readSceneFile(scenes[0], 'SCL.tif', { ...g, minE: g.maxE, minN: g.maxN }, { spp: 1, res: 20 }, io());
        const ok = !!head;
        const ageDays = (Date.now() - scenes[0].ms) / 86400000;
        const reasons = [];
        if (!ok) reasons.push('header_unreadable');
        if (ageDays > 12) reasons.push('newest_scene_old');
        if (!R2_CONFIGURED) reasons.push('r2_not_configured');
        return jsonOk({
            ...base, ok, scenes: scenes.length, newest: scenes[0].date, newest_age_days: Math.round(ageDays * 10) / 10,
            freshness: ok && ageDays <= 12 ? 'fresh' : 'stale', reasons,
        }, { maxAge: 3600, swr: 600 });
    } catch (e) {
        return jsonOk({ ...base, ok: false, freshness: 'stale', reasons: ['upstream_error'], note: String(e?.message || e).slice(0, 100) },
            { maxAge: 300, swr: 60 });
    }
}

async function handler(req) {
    const url = new URL(req.url, 'http://localhost');
    const q = Object.fromEntries(url.searchParams);
    if (!('z' in q) && !('row' in q) && !('col' in q)) return probe();
    const t = parseQuery(q);
    if (t.error) return jsonError('bad_request', t.error, { status: 400 });
    const hit = await readStored(t);
    if (hit) {
        if (!hit.bytes.length) return new Response(null, { status: 404, headers: EMPTY_HEADERS });
        return new Response(hit.bytes, { status: 200, headers: { ...TILE_HEADERS, 'X-S2-Looks': hit.looks, 'X-S2-Coverage': hit.coverage, 'X-S2-Period': t.period, 'X-S2-Cache': 'r2' } });
    }

    let enc;
    try {
        enc = await buildEncoded(t, io());
    } catch (e) {
        return new Response(JSON.stringify({ error: 'upstream', detail: String(e?.message || e).slice(0, 100) }), {
            status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
        });
    }
    // a run with failed reads is served but not kept: the next request may do better
    if (R2_CONFIGURED && enc.storable) {
        try { await store(t, enc); } catch { /* serving the tile matters more than keeping it */ }
    }
    if (enc.empty) return new Response(null, { status: 404, headers: EMPTY_HEADERS });
    return new Response(enc.png, { status: 200, headers: { ...TILE_HEADERS, 'X-S2-Looks': enc.looks, 'X-S2-Coverage': enc.coverage, 'X-S2-Period': t.period, 'X-S2-Cache': 'built' } });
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
