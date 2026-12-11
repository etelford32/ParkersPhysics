/**
 * dem-tiles.mjs — the shared elevation-tile store (js/dem-tiles.js), no DOM.
 * ═══════════════════════════════════════════════════════════════════════════
 * fetch and decode are injected, so the queue, cache and dedupe rules are
 * checked exactly:
 *   1. every tile is fetched through OUR route's path (the one URL both
 *      engines share, so the browser cache serves one to the other)
 *   2. concurrent asks for one tile fetch it ONCE (dedupe)
 *   3. a settled tile is a cache hit; onSettle fires synchronously
 *   4. concurrency is capped and the NEWEST request starts first
 *   5. a 404 / undecodable tile is a HOLE (state 'err', data null), and the
 *      sampler returns null there rather than a height
 *   6. the LRU evicts the least-recently-touched settled tile, never one in flight
 *   7. retain() drops queued loads that are no longer wanted
 *   8. the sampler reads real metres from loaded tiles (Terrarium round trip)
 *
 * Run: node tests/dem-tiles.mjs
 */
import { DemTileStore } from '../js/dem-tiles.js';
import { terrariumEncode, tileXY, demPath } from '../js/climalytix/terrain.js';

let checks = 0, failed = 0;
function ok(cond, msg) { checks++; if (!cond) { failed++; console.error(`  ✗ ${msg}`); } else console.log(`  ✓ ${msg}`); }

const tile = (h) => {                                   // a flat tile at h metres
    const d = new Uint8ClampedArray(256 * 256 * 4);
    const [r, g, b] = terrariumEncode(h);
    for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; }
    return d;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function harness({ capacity = 8, concurrency = 2, missing = new Set() } = {}) {
    const calls = [], gates = [];
    const store = new DemTileStore({
        capacity, concurrency,
        fetchBytes: (path) => new Promise((resolve) => {
            calls.push(path);
            gates.push(() => resolve(missing.has(path) ? null : new ArrayBuffer(8)));
        }),
        decode: async () => tile(1234.5),
    });
    const release = async (n = Infinity) => {
        for (let i = 0; i < n && gates.length; i++) gates.shift()();
        for (let i = 0; i < 6; i++) await tick();
    };
    return { store, calls, release };
}

console.log('dem-tiles: shared elevation tile store');

// 1 + 2
{
    const { store, calls, release } = harness();
    const a = store.load(9, 100, 200), b = store.load(9, 100, 200);
    store.entry(9, 100, 200);
    await tick();
    ok(calls.length === 1, 'three asks for one tile → one fetch');
    ok(calls[0] === demPath({ z: 9, x: 100, y: 200 }) && calls[0].startsWith('/api/climalytix/dem?'),
        `fetched through the shared route (${calls[0]})`);
    await release();
    const [da, db] = await Promise.all([a, b]);
    ok(da && da === db, 'both waiters get the same decoded tile');

    // 3
    let syncFired = false;
    const e = store.entry(9, 100, 200, () => { syncFired = true; });
    ok(e.state === 'ok' && syncFired, 'a settled tile answers onSettle synchronously');
    ok(store.stats.hits >= 1 && calls.length === 1, 'and is a cache hit (no new fetch)');
}

// 4
{
    const { store, calls, release } = harness({ concurrency: 2 });
    for (let x = 0; x < 5; x++) store.entry(5, x, 3);
    await tick();
    ok(calls.length === 2, `concurrency capped at 2 (${calls.length} in flight)`);
    await release(1);
    ok(calls.length === 3, 'a finished fetch starts the next');
    ok(calls[2].includes('x=4'), 'of the queued tiles, the NEWEST starts first');
    await release();
}

// 5
{
    const missing = new Set([demPath({ z: 6, x: 1, y: 1 })]);
    const { store, release } = harness({ missing });
    const p = store.load(6, 1, 1);
    await release();
    ok((await p) === null && store.entry(6, 1, 1).state === 'err', 'a missing tile is a hole (err, null)');
    const s = store.sampler(6);
    const ll = (() => { const n = 64; return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * 1.5 / n))) * 180 / Math.PI, lon: 1.5 / n * 360 - 180 }; })();
    ok(s(ll.lat, ll.lon) === null, 'the sampler returns null over a hole, never a height');
}

// 6
{
    const { store, release } = harness({ capacity: 3, concurrency: 8 });
    for (let x = 0; x < 3; x++) store.entry(7, x, 0);
    await release();
    store.entry(7, 0, 0);                                   // touch x=0 → x=1 is now oldest
    store.entry(7, 9, 0);                                   // 4th tile, in flight
    ok(store.size === 3 && store.peek(7, 1, 0) === null && store.peek(7, 0, 0), 'LRU evicts the least-recently-touched settled tile');
    const flying = store.entry(7, 9, 0);
    ok(flying.state === 'loading', 'an in-flight tile is never evicted');
    await release();
}

// 7
{
    const { store, calls, release } = harness({ concurrency: 1 });
    store.entry(8, 1, 1); store.entry(8, 2, 2); store.entry(8, 3, 3);
    await tick();
    store.retain(new Set(['8/3/3']));                       // 1/1 in flight; 2/2 and 3/3 queued
    await release(); await release();
    ok(calls.length === 2 && !calls.some((c) => c.includes('x=2')) && store.size === 2,
        'retain() drops queued loads that are no longer wanted (in-flight ones finish)');
}

// 8
{
    const store = new DemTileStore({ fetchBytes: async () => new ArrayBuffer(4), decode: async () => tile(2500) });
    const lat = 46.5, lon = 7.9, z = 10;
    const t = tileXY(lat, lon, z);
    // bilinear stencils may cross into the neighbour tile — load the 2×2 block
    await store.loadAll([[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => ({ z, x: Math.floor(t.x) + dx, y: Math.floor(t.y) + dy })));
    const h = store.sampler(z)(lat, lon);
    ok(Math.abs(h - 2500) < 1 / 256, `sampler reads Terrarium metres (${h})`);
}

console.log(failed ? `\ndem-tiles: ${failed} of ${checks} FAILED` : `\ndem-tiles: ${checks} checks passed`);
if (failed) process.exitCode = 1;
