#!/usr/bin/env node
/**
 * globe-field.mjs — our 0.25° forecast on the globe: the reader (js/globe-field.js), the route
 * (/api/climalytix/globe) and the loader (js/globe-field-feed.js).
 *
 * The fields are read from files the PYTHON worker wrote from a real GFS message
 * (tests/climalytix_ingest_test.py --write), and their values are Python's bilinear reads.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import * as G from '../js/globe-field.js';
import { fromHalf } from '../js/earth-terrain-detail.js';
import { LAYER_VARS, needsOf } from '../js/earth-globe-fields.js';

const DIR = new URL('./fixtures/climalytix/globe/', import.meta.url);
const exp = JSON.parse(readFileSync(new URL('expected.json', DIR)));
const RUN = Date.UTC(2026, 11, 28);
const man = { run: '2026-12-28T00:00Z', runMs: RUN, globe: { ...exp.globe, leadsH: [0, 3, 6, 9, 12], missing: [['precipMm', 0]] } };
const index = G.describeRun(man);
const bytes = (res) => new Uint8Array(gunzipSync(readFileSync(new URL(`${res}-tempC-f006.bin.gz`, DIR))));
let passed = 0;
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m ?? ''} ${a} vs ${b}`);

await ok('the reader gives Python’s values, across Greenwich and at the poles', () => {
    const f = G.decodeField(index, 'tempC', '0p25', bytes('0p25'));
    assert.equal(f.gaps, 0);
    for (const p of exp.points) near(G.sampleField(f, p.lat, p.lon), p.tempC, 1e-6, p.name);
    // Control: the bytes read without the shuffle are not a temperature field.
    const raw = bytes('0p25'), bad = new Uint8Array(raw.length); for (let i = 0; i < raw.length / 2; i++) { bad[i] = raw[2 * i]; bad[raw.length / 2 + i] = raw[2 * i + 1]; }
    const g = G.decodeField(index, 'tempC', '0p25', bad);
    assert.ok(exp.points.filter((p) => Math.abs(G.sampleField(g, p.lat, p.lon) - p.tempC) > 5).length > 6);
});
await ok('the half-resolution file is every second node of the same field', () => {
    const a = G.decodeField(index, 'tempC', '0p25', bytes('0p25')), b = G.decodeField(index, 'tempC', '0p50', bytes('0p50'));
    for (let r = 0; r < b.nj; r += 7) for (let c = 0; c < b.ni; c += 5) assert.equal(b.q[r * b.ni + c], a.q[2 * r * a.ni + 2 * c]);
});
await ok('a gap in any corner is NaN, never a value', () => {
    const f = { q: Int16Array.from([1, 2, 3, 4, G.NODATA, 6]), ni: 3, nj: 2, deg: 90, scale: 1, offset: 0 };
    assert.ok(Number.isNaN(G.sampleField(f, 60, 30)));
    assert.equal(G.sampleField(f, 90, 180), 3);
});
await ok('time: an instant sits between its two leads; rain belongs to the middle of its three hours', () => {
    const h = 3_600_000;
    assert.deepEqual(G.bracketAt(index, RUN + 4.5 * h), { a: 3, b: 6, f: 0.5 });
    assert.equal(G.bracketAt(index, RUN - 1), null, 'nothing before the run');
    assert.equal(G.bracketAt(index, RUN + 12.01 * h), null, 'nothing after it');
    // Rain that fell only in the window 3–6 h: its rate must peak at 4 h 30.
    const amount = { 3: 0, 6: 6, 9: 0, 12: 0 }, rate = (t) => { const b = G.bracketAt(index, RUN + t * h, 'mean'); return (amount[b.a] * (1 - b.f) + amount[b.b] * b.f) / 3; };
    near(rate(4.5), 2, 1e-12); near(rate(3), 1, 1e-12); near(rate(6), 1, 1e-12);
    // Control: read like an instant, the same shower peaks at 6 h, 90 minutes late.
    const late = (t) => { const b = G.bracketAt(index, RUN + t * h); return (amount[b.a] * (1 - b.f) + (amount[b.b] ?? 0) * b.f) / 3; };
    near(late(6), 2, 1e-12); near(late(4.5), 1, 1e-12);
    assert.ok(G.isMissing(index, 'precipMm', 0) && !G.isMissing(index, 'precipMm', 3));
});
await ok('the picture is registered: a pixel’s centre is the mean of the four nodes round it', () => {
    // js/globe-field-gpu.js samples at ((lon/360) + 0.5/ni, (v·(nj−1) + 0.5)/nj); do the same in numbers.
    const ni = 1440, nj = 721, lin = (x, n) => x * n - 0.5;                 // a texture coordinate in texels
    for (const [i, j] of [[0, 0], [719, 360], [1439, 719]]) {
        const u = (i + 0.5) / 1440, v = (j + 0.5) / 720;
        const x = lin((u * 360 - 180) / 360 + 0.5 / ni, ni), y = lin((v * (nj - 1) + 0.5) / nj, nj);
        near(((x % 1) + 1) % 1, 0.5, 1e-9, 'column'); near(((y % 1) + 1) % 1, 0.5, 1e-9, 'row');
        near((x / 4 + 720) % 360 - ((i * 0.25 + 0.125) + 180) % 360, 0, 1e-9, 'longitude'); near(90 - y * 0.25, 90 - (j + 0.5) * 0.25, 1e-9, 'latitude');
    }
    const src = readFileSync(new URL('../js/globe-field-gpu.js', import.meta.url), 'utf8');
    assert.match(src, /vUv\.x \* 360\.0 - 180\.0\) \/ 360\.0\) \+ 0\.5 \/ N\.x, \(vUv\.y \* \(N\.y - 1\.0\) \+ 0\.5\) \/ N\.y/);
});
await ok('texels are the page’s own packing, to half-float precision', () => {
    const f = G.decodeField(index, 'tempC', '0p50', bytes('0p50')), t = G.halfTexels(f);
    for (let k = 0; k < t.length; k += 997) near(fromHalf(t[k]) * 110 - 60, f.q[k] * f.scale, 0.04);
});
await ok('the page’s lattice is an average of the cell, not a pick that aliases', () => {
    const ni = 1440, nj = 721, q = new Int16Array(ni * nj);
    for (let r = 0; r < nj; r++) for (let c = 0; c < ni; c++) q[r * ni + c] = 1000 + (c % 4 === 0 ? 400 : 0) + r;      // one node in four stands out
    const f = { q, ni, nj, deg: 0.25, scale: 1, offset: 0 }, L = G.latticeMean(f);
    const at = (lat, lon) => L[Math.round((lat + 90) * 179 / 180) * 360 + (lon + 180)];
    near(at(0, 0), 1000 + 100 + 360, 2.1); near(at(0, -180), at(0, 179), 0.01, 'date line');
    assert.equal(G.sampleField(f, 0, 0), 1760, 'control: the node itself reads 300 too much');
    assert.ok(at(60, 10) < at(-60, 10), 'north is north');
});
await ok('the page’s buffers: replaced where the run has a field, untouched elsewhere, the input never written', () => {
    const n = 360 * 180, mk = (v) => new Float32Array(n * 4).fill(v), bufs = { weather: mk(0.5), wind: mk(0.1), cloud: mk(0.2) }, full = (v) => new Float32Array(n).fill(v);
    const r = G.refineBuffers(bufs, (v) => ({ tempC: full(-5), uMs: full(30), vMs: full(-40), precipMm: full(6) }[v] ?? null));
    near(r.weather[0], 55 / 110, 1e-6); near(r.weather[3], 50 / 60, 1e-6, 'speed'); assert.equal(r.weather[1], 0.5, 'pressure kept');
    near(r.wind[0], 0.5, 1e-6); near(r.wind[1], -40 / 60, 1e-6); near(r.cloud[3], 0.2, 1e-6, '6 mm in 3 h = 2 mm/h'); assert.ok(bufs.weather.every((x) => x === 0.5));
    assert.deepEqual(r.replaced.sort(), ['precipMm', 'tempC', 'uMs', 'vMs']);
});
await ok('a layer asks for its own variables only; nothing on asks for nothing', () => {
    assert.equal(needsOf(() => false).size, 0);
    assert.deepEqual([...needsOf((id) => id === 'lyr-wind')], ['uMs', 'vMs']);
    for (const v of Object.values(LAYER_VARS).flat()) assert.ok(v in G.VARS, v);
});

// ── The route ───────────────────────────────────────────────────────────────
const objects = new Map(), real = globalThis.fetch;
globalThis.fetch = async (input) => { const b = objects.get(decodeURIComponent(new URL(input).pathname.slice('/b/'.length))); return b ? new Response(b) : new Response('no', { status: 404 }); };
const load = async (env) => { for (const k of ['ACCOUNT_ID', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', 'BUCKET', 'ENDPOINT']) delete process.env['R2_' + k]; Object.assign(process.env, env); return (await import('../api/climalytix/globe.js?' + Math.random())).default; };
const get = async (h, q = '') => { const r = await h(new Request('http://x/api/climalytix/globe' + q)); return { status: r.status, cache: r.headers.get('cache-control'), body: /json/.test(r.headers.get('content-type')) ? await r.json() : new Uint8Array(await r.arrayBuffer()) }; };
await ok('route, no archive configured: 200 expired with the reason', async () => {
    const r = await get(await load({}));
    assert.equal(r.status, 200); assert.equal(r.body.freshness, 'expired'); assert.deepEqual(r.body.reasons, ['r2_not_configured']); assert.equal(r.body.vars, null);
});
await ok('route: the index, a file, and honest refusals', async () => {
    const env = { R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b', R2_ENDPOINT: 'http://r2.test' };
    // The R2 client reads its settings when first loaded, so this part runs in a fresh process.
    const { execFileSync } = await import('node:child_process');
    const code = `import { readFileSync } from 'node:fs'; import { gzipSync } from 'node:zlib';
        const man = JSON.parse(process.argv[1]), objs = new Map(); const file = readFileSync(${JSON.stringify(new URL('0p25-tempC-f006.bin.gz', DIR).pathname)});
        globalThis.fetch = async (u) => { const b = objs.get(decodeURIComponent(new URL(u).pathname.slice(3))); return b ? new Response(b) : new Response('no', { status: 404 }); };
        const h = (await import(${JSON.stringify(new URL('../api/climalytix/globe.js', import.meta.url).href)})).default, { _resetCache } = await import(${JSON.stringify(new URL('../api/_lib/climalytix-r2.js', import.meta.url).href)});
        const get = async (q = '') => { const r = await h(new Request('http://x/api/climalytix/globe' + q)), t = r.headers.get('content-type'); return { s: r.status, c: r.headers.get('cache-control'), b: /json/.test(t) ? await r.json() : (await r.arrayBuffer()).byteLength }; };
        const out = {}; const put = (m) => { _resetCache(); objs.set('climalytix/nwp/gfs/0p25/latest.json.gz', gzipSync(JSON.stringify({ manifest: 'm' }))); objs.set('m', gzipSync(JSON.stringify(m))); };
        out.none = await get(); const { globe, ...old } = man; put(old); out.old = await get(); put(man); out.index = await get();
        objs.set('climalytix/nwp/gfs/0p25/20261228T00Z/g/0p25/tempC-f006.bin.gz', file); out.file = await get('?run=2026122800&var=tempC&lead=6'); out.gone = await get('?run=2026122800&var=tempC&lead=9');
        for (const [k, q] of Object.entries({ badVar: '?run=2026122800&var=../x&lead=6', badLead: '?run=2026122800&var=tempC&lead=7', badRun: '?run=20261228&var=tempC&lead=6', badRes: '?run=2026122800&var=tempC&lead=6&res=9' })) out[k] = (await get(q)).s;
        objs.set('climalytix/nwp/gfs/0p25/20261228T00Z/g/0p25/tempC-f009.bin.gz', 'oops'); out.junk = (await get('?run=2026122800&var=tempC&lead=9')).s;
        console.log(JSON.stringify(out));`;
    const o = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code, JSON.stringify({ ...man, schema: 'climalytix.point-tiles.v1', runMs: Date.now() - 6 * 3_600_000 })], { env: { ...process.env, ...env } }));
    assert.deepEqual(o.none.b.reasons, ['no_run_published']); assert.deepEqual(o.old.b.reasons, ['no_globe_layout'], 'a run from before the layout says so');
    assert.equal(o.index.b.freshness, 'fresh'); assert.equal(o.index.b.vars.length, 15); assert.equal(o.index.b.res['0p50'].deg * 1, exp.globe.res['0p50'].deg);
    assert.equal(o.file.s, 200); assert.ok(o.file.b > 40_000 && /immutable/.test(o.file.c));
    assert.equal(o.gone.s, 404); assert.ok(!/immutable/.test(o.gone.c), 'a missing file must not be remembered');
    assert.deepEqual([o.badVar, o.badLead, o.badRun, o.badRes, o.junk], [400, 400, 400, 400, 502]);
});

// ── The loader ──────────────────────────────────────────────────────────────
await ok('loader: loads only what is asked, for the two leads round the clock, and never fills a hole', async () => {
    globalThis.document = { hidden: false };
    const { GlobeFieldFeed } = await import('../js/globe-field-feed.js'), seen = [];
    globalThis.location = { origin: 'http://x' };
    globalThis.fetch = async (u) => {
        const q = new URL(u, 'http://x').searchParams;
        if (!q.get('var')) return new Response(JSON.stringify({ ...index, freshness: 'fresh' }), { headers: { 'content-type': 'application/json' } });
        seen.push(`${q.get('var')}+${q.get('lead')}@${q.get('res')}`);
        return q.get('lead') === '9' ? new Response('no', { status: 404 }) : new Response(readFileSync(new URL(`${q.get('res')}-tempC-f006.bin.gz`, DIR)));
    };
    const feed = new GlobeFieldFeed({ res: '0p50', worker: false }), wait = (f) => new Promise((yes, no) => { const t0 = Date.now(), k = setInterval(() => { if (f()) { clearInterval(k); yes(); } else if (Date.now() - t0 > 8000) { clearInterval(k); no(new Error('timeout')); } }, 20); });
    feed.setTime(RUN + 4 * 3_600_000); await new Promise((r) => setTimeout(r, 60)); assert.deepEqual(seen, [], 'nothing needed, nothing asked');
    feed.setNeeds(['tempC']); await wait(() => feed.pair('tempC'));
    assert.deepEqual(seen.sort(), ['tempC+3@0p50', 'tempC+6@0p50']);
    near(feed.sample('tempC', 40.015, -105.27), G.sampleField(G.decodeField(index, 'tempC', '0p50', bytes('0p50')), 40.015, -105.27), 1e-6);
    assert.equal(feed.sample('uMs', 0, 0), null, 'not asked for, not on hand');
    feed.setTime(RUN + 8 * 3_600_000); await wait(() => feed._failed.size); await new Promise((r) => setTimeout(r, 700));
    assert.equal(feed.pair('tempC'), null, 'the lead that failed is not replaced by its neighbour');
    feed.setTime(RUN - 3_600_000); assert.equal(feed.pair('tempC'), null, 'before the run: nothing');
    clearTimeout(feed._rest); feed.setNeeds([]);
    globalThis.fetch = real;
});
console.log(`\n${passed} passed`);
process.exit(0);
