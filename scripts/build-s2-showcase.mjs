#!/usr/bin/env node
/**
 * Bake the SHOWCASE places of EarthView's 10 m Sentinel-2 mosaic into R2
 * ahead of time, so their first visitor does not wait ~15 s a tile.
 *
 *   node scripts/build-s2-showcase.mjs [--period YYYY-MM-DD] [--places id,id]
 *        [--concurrency 3] [--require-r2] [--dry-run] [--report out.json]
 *        [--check-base https://www.parkersphysics.com]
 *
 * Places + the tiles each needs: js/s2-showcase.js (PURE). Building, encoding
 * and keeping a tile: api/_lib/s2-tile.js — the ROUTE's own code, so a baked
 * tile is what the route would have built. A tile already in R2 is skipped
 * (a period's tile is immutable); a tile whose reads failed is NOT kept (the
 * route's rule) and is counted as failed.
 *
 * --dry-run     list the tiles, build nothing.
 * --require-r2  exit 4 when R2 is not configured (the scheduled run: a bake
 *               that keeps nothing must be red, not green — the Climalytix
 *               ingest's first week, recorded in CLAUDE.md).
 * --check-base  afterwards, ask PRODUCTION for one baked tile and require it
 *               to come from R2 (X-S2-Cache: r2) — the job's bucket and the
 *               site's bucket are two configurations; only this compares them.
 * Without R2 (and without --require-r2) it builds and reports but keeps
 * nothing — useful to measure a place.
 *
 * Exit: 0 ok · 2 bad arguments · 3 too many failures (> 10 % of tiles) ·
 *       4 R2 required but not configured · 5 the site does not serve the bake.
 */
import { writeFileSync } from 'node:fs';
import { periodFor, periodWindow, r2Key } from '../js/s2-mosaic.js';
import { pickPlaces, showcaseTiles, showcaseLink } from '../js/s2-showcase.js';
import { s2Io, buildEncoded, isStored, store, preflight, R2_CONFIGURED } from '../api/_lib/s2-tile.js';

const argv = process.argv.slice(2);
const arg = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes(k);

const period = arg('--period', periodFor(Date.now()));
if (!periodWindow(period) || period > periodFor(Date.now())) { console.error(`bad --period ${period}`); process.exit(2); }
let places;
try { places = pickPlaces((arg('--places', '') || '').split(',').filter(Boolean)); } catch (e) { console.error(e.message); process.exit(2); }
const concurrency = Math.max(1, Math.min(8, Number(arg('--concurrency', 3)) || 3));
const dry = has('--dry-run');

// One entry per tile; neighbouring places may share none, but dedupe anyway.
const jobs = new Map();
for (const p of places) for (const t of showcaseTiles(p)) {
    const k = `${t.z}/${t.row}/${t.col}`;
    if (!jobs.has(k)) jobs.set(k, { ...t, period, place: p.id });
}
console.log(`period ${period} · ${places.length} place(s) · ${jobs.size} tiles · R2 ${R2_CONFIGURED ? 'configured' : 'NOT configured'}`);
for (const p of places) console.log(`  ${p.id.padEnd(14)} ${showcaseTiles(p).length} tiles  ${showcaseLink(p)}`);
if (dry) process.exit(0);
if (has('--require-r2') && !R2_CONFIGURED) {
    console.error('R2 is not configured (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET): nothing would be kept.');
    process.exit(4);
}
if (R2_CONFIGURED) {
    try { await preflight(); console.log('R2 preflight: wrote and read back one object'); }
    catch (e) { console.error(`R2 preflight failed: ${String(e?.message || e).slice(0, 200)} — nothing was built.`); process.exit(4); }
}

const io = s2Io(new Map(), 2000);
const results = [];
const t0 = Date.now();
let next = 0, done = 0, queue = [...jobs.values()];
const list = queue;
async function worker() {
    while (next < queue.length) {
        const t = queue[next++];
        const r = { tile: `${t.z}/${t.row}/${t.col}`, place: t.place };
        const s = Date.now();
        try {
            if (await isStored(t)) r.status = 'kept-already';
            else {
                const enc = await buildEncoded(t, io);
                r.coverage = Number(enc.coverage); r.looks = enc.looks; r.bytes = enc.png.length;
                if (!enc.storable) r.status = 'failed-reads';
                else if (!R2_CONFIGURED) r.status = enc.empty ? 'built-empty' : 'built';
                else { await store(t, enc); r.status = enc.empty ? 'stored-empty' : 'stored'; }
            }
        } catch (e) {
            r.status = 'error'; r.error = String(e?.message || e).slice(0, 120);
        }
        r.ms = Date.now() - s;
        if (t.retry) r.retry = true;
        results.push(r);
        done++;
        console.log(`  [${String(done).padStart(3)}/${queue.length}] ${r.place.padEnd(14)} ${r.tile.padEnd(14)} ${r.status}`
            + (r.coverage != null ? ` cov ${r.coverage.toFixed(2)}` : '') + (r.error ? ` — ${r.error}` : '') + ` ${(r.ms / 1000).toFixed(1)} s`);
    }
}
await Promise.all(Array.from({ length: concurrency }, worker));
// One retry pass for tiles whose reads failed (measured: 7 of 412 on a first run, all
// transient "fetch failed" / partial reads) — at lower concurrency; the retry's result stands.
const bad = (r) => r.status === 'error' || r.status === 'failed-reads';
const again = results.filter(bad).map((r) => jobs.get(r.tile));
if (again.length) {
    console.log(`retrying ${again.length} tile(s) once`);
    for (const r of results) if (bad(r)) r.superseded = true;
    queue = again.map((t) => ({ ...t, retry: true })); next = 0; done = 0;
    await Promise.all(Array.from({ length: Math.min(2, concurrency) }, worker));
}

const final = results.filter((r) => !r.superseded);
const count = (st) => final.filter((r) => r.status === st).length;
const failed = count('error') + count('failed-reads');
const summary = {
    period, places: places.map((p) => p.id), tiles: list.length, minutes: Math.round((Date.now() - t0) / 6000) / 10,
    stored: count('stored'), stored_empty: count('stored-empty'), kept_already: count('kept-already'),
    built_not_kept: count('built') + count('built-empty'), failed,
    retried: again.length,
    mean_coverage: (() => { const c = final.filter((r) => r.coverage != null); return c.length ? Math.round(1000 * c.reduce((a, r) => a + r.coverage, 0) / c.length) / 1000 : null; })(),
    per_place: Object.fromEntries(places.map((p) => {
        const rs = final.filter((r) => r.place === p.id), c = rs.filter((r) => r.coverage != null);
        return [p.id, { tiles: rs.length, failed: rs.filter((r) => r.status === 'error' || r.status === 'failed-reads').length,
            coverage: c.length ? Math.round(1000 * c.reduce((a, r) => a + r.coverage, 0) / c.length) / 1000 : null }];
    })),
};
console.log(JSON.stringify(summary, null, 2));
const out = arg('--report');
if (out) writeFileSync(out, JSON.stringify({ summary, results }, null, 2));

if (failed > Math.max(1, 0.1 * list.length)) { console.error(`${failed} of ${list.length} tiles failed`); process.exit(3); }

const base = arg('--check-base');
if (base && R2_CONFIGURED) {
    const ok = final.find((r) => r.status === 'stored' || r.status === 'kept-already');
    if (ok) {
        const [z, row, col] = ok.tile.split('/');
        const url = `${base.replace(/\/$/, '')}/api/imagery/s2?z=${z}&row=${row}&col=${col}&period=${period}`;
        let src = null, status = 0;
        try { const r = await fetch(url, { signal: AbortSignal.timeout(30_000) }); status = r.status; src = r.headers.get('x-s2-cache'); } catch (e) { src = String(e?.message || e); }
        // a CDN copy of a tile the route kept is also fine; 'built' means the site did NOT find our bake.
        console.log(`site check ${url} → HTTP ${status} X-S2-Cache ${src}`);
        if (status !== 200 || src === 'built') {
            console.error(`the site did not serve the baked tile (${r2Key(period, z, row, col)}): its R2 bucket is not the one this job wrote, or the route is not deployed.`);
            process.exit(5);
        }
    }
}
