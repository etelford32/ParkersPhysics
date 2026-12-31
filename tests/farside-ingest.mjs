/**
 * tests/farside-ingest.mjs — gate for api/cron/farside-ingest.js, the 12-hourly
 * far-side map ingest.
 *
 *   node tests/farside-ingest.mjs
 *
 * WHY: Vercel's Node runtime calls the default export as (req, res) — headers
 * are a plain object and a returned Response is ignored. The handler was
 * written for the web shape only, so it threw on every production run and
 * never reached its first heartbeat; nothing here ever called it the way
 * production does. So this gate calls it BOTH ways: through a real node:http
 * server (genuine IncomingMessage / ServerResponse, which is what Vercel hands
 * over) and with one web Request (which is what dev-server.mjs does).
 *
 * NEGATIVE CONTROLS: each half of the old code is put back into the CURRENT
 * source (an anchor that no longer matches throws) and must fail — the header
 * read (the production TypeError, word for word) and the returned Response
 * (never answers).
 *
 * §6–7 run on a REAL map: tests/fixtures/farside/ is NSO's own file of
 * 2026-12-31 00:00 UT and the candidate list NSO published for it (never
 * hand-edit; courtesy NSO/NISP GONG). The list is the independent check that
 * our rows, longitudes, normalisation and detector are right.
 *
 * No network and no Supabase: globalThis.fetch is a stub that records every
 * call and throws on a URL it does not know. The only socket is loopback.
 */
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

let checks = 0;
const ok = (name) => { checks++; console.log(`  ✓ ${name}`); };

// The handler reads its environment at import time: set it first, and make
// sure nothing real (R2, an upstream override) can leak in from the shell.
const SB = 'https://supabase.invalid', SECRET = 'cron-secret-for-this-test';
for (const k of Object.keys(process.env)) if (/^(R2_|FARSIDE_|SUPABASE_|NEXT_PUBLIC_SUPABASE_)/.test(k)) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: SB, SUPABASE_SERVICE_KEY: 'service-key-for-this-test', CRON_SECRET: SECRET });

const { default: handler } = await import('../api/cron/farside-ingest.js');
const { SOURCES, MAX_SLOTS, upstreamCandidates, fetchNewest } = await import('../api/_lib/farside-sources.js');
const { readFITS, zNormalize } = await import('../api/_lib/fits.js');
const { detectSignatures, isStrong } = await import('../js/farside/farside-detect.js');
const { wrap180 } = await import('../js/farside/carrington.js');
const { default: proxy } = await import('../api/solar/farside.js');
const fixture = (name) => readFileSync(new URL(`./fixtures/farside/${name}`, import.meta.url));

// ── A synthetic 360×180 float FITS map with one deep signature ─────────────
function fitsMap({ dateObs = '2026-12-30T12:00:00', lon = 200, lat = 15 } = {}) {
    const NX = 360, NY = 180;
    const card = (k, v) => `${k.padEnd(8)}= ${v}`.padEnd(80);
    const head = [card('SIMPLE', 'T'), card('BITPIX', '-32'), card('NAXIS', '2'), card('NAXIS1', String(NX)),
        card('NAXIS2', String(NY)), card('DATE-OBS', `'${dateObs}'`), 'END'.padEnd(80)].join('').padEnd(2880);
    const buf = Buffer.alloc(2880 + Math.ceil(NX * NY * 4 / 2880) * 2880);
    buf.write(head, 0, 'ascii');
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
        const d2 = (i - lon) ** 2 + (j - 90 - lat) ** 2;
        buf.writeFloatBE(0.01 * Math.sin(i * 1.7 + j * 0.9) - 0.3 * Math.exp(-d2 / 50), 2880 + 4 * (j * NX + i));
    }
    return buf;
}

// ── The outside world ───────────────────────────────────────────────────────
let calls = [], upstream = {}, supabase = {};
globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    if (u.startsWith(SB)) {
        const what = u.slice(SB.length).replace(/^\/rest\/v1\//, '').replace(/^rpc\//, '').replace(/\?.*/, '');
        assert.ok(['farside_maps', 'record_pipeline_success', 'record_pipeline_failure', 'trim_farside_maps'].includes(what), `unexpected Supabase call: ${what}`);
        return supabase[what]?.() ?? new Response(what === 'trim_farside_maps' ? '3' : null, { status: what === 'trim_farside_maps' ? 200 : 201 });
    }
    for (const source of SOURCES) for (const picture of [false, true]) {
        const slot = upstreamCandidates(source, Date.now(), { picture }).indexOf(u);
        if (slot >= 0) return upstream[source]?.({ slot, picture }) ?? new Response('not found', { status: 404 });
    }
    throw new Error(`the test must not reach the network: ${u}`);
};
const fresh = (up = {}, sb = {}) => { calls = []; upstream = up; supabase = sb; };
const sent = (name) => calls.filter((c) => c.url.includes(`/${name}`)).map((c) => c.body);
const FITS = (opts) => () => new Response(fitsMap(opts), { status: 200, headers: { 'content-type': 'application/fits' } });

// ── The two callers ─────────────────────────────────────────────────────────
/** As Vercel's Node runtime: a real server, `fn(req, res)`, whatever fn returns is ignored. */
async function viaNode(fn, headers = {}, { waitMs = 5000 } = {}) {
    let threw = null;
    const server = createServer((req, res) => { Promise.resolve().then(() => fn(req, res)).catch((e) => { threw = e; res.destroy(); }); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
        return await new Promise((resolve) => {
            const timer = setTimeout(() => { req.destroy(); resolve({ hung: true }); }, waitMs);
            const req = httpRequest({ host: '127.0.0.1', port: server.address().port, path: '/api/cron/farside-ingest', headers }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, type: res.headers['content-type'], body: JSON.parse(Buffer.concat(chunks).toString()) }); });
            });
            req.on('error', () => { clearTimeout(timer); resolve({ threw }); });
            req.end();
        });
    } finally { server.closeAllConnections(); server.close(); }
}
/** As dev-server.mjs: one web Request, the Response is the answer. */
async function viaWeb(fn, headers = {}) {
    const res = await fn(new Request('http://localhost:3000/api/cron/farside-ingest', { headers }));
    assert.ok(res instanceof Response, 'the web caller gets a Response back');
    return { status: res.status, type: res.headers.get('content-type'), body: await res.json() };
}
const CALLERS = { '(req, res)': viaNode, 'web Request': viaWeb };

// ── 1. A good run, both ways ────────────────────────────────────────────────
for (const [name, call] of Object.entries(CALLERS)) {
    fresh({ gong: FITS() });
    const r = await call(handler, { 'x-vercel-cron': '1' });
    assert.equal(r.status, 200, `${name}: ${JSON.stringify(r)}`);
    assert.match(r.type, /application\/json/);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.trimmed, 3);
    assert.deepEqual(r.body.results.map((x) => [x.source, x.ok]), [['gong', true], ['solo', false], ['stereo', false], ['hmi', false]]);

    const rows = sent('farside_maps');
    assert.equal(rows.length, 1, 'one row: the three optional sources were down');
    assert.equal(rows[0].source, 'gong');
    assert.equal(rows[0].observed_at, '2026-12-30T12:00:00.000Z');
    assert.equal(rows[0].synthetic, false);
    assert.equal(Buffer.from(rows[0].grid_b64, 'base64').length, 360 * 180 * 4);
    assert.equal(rows[0].n_detections, 1, 'the planted signature, and nothing else');
    assert.ok(Math.abs(rows[0].detections[0].lon - 200) < 1 && Math.abs(rows[0].detections[0].lat - 15) < 1);
    assert.deepEqual(sent('record_pipeline_success'), [{ p_name: 'farside_ingest', p_source: 'gong' }]);
    assert.equal(sent('record_pipeline_failure').length, 0, 'a down OPTIONAL source is not a pipeline failure');
    ok(`${name}: a GONG map becomes one row, a success heartbeat and a 200`);
}

// ── 2. Authorization: the same rules, both ways ─────────────────────────────
for (const [name, call] of Object.entries(CALLERS)) {
    for (const [what, headers, allowed] of [
        ['no credentials',        {},                                            false],
        ['a wrong secret',        { authorization: 'Bearer wrong' },             false],
        ['the secret, no Bearer', { authorization: SECRET },                     false],
        ['an empty cron header',  { 'x-vercel-cron': '' },                       false],
        ['the cron secret',       { authorization: `Bearer ${SECRET}` },         true],
        ['the Vercel cron header', { 'x-vercel-cron': '1' },                     true],
    ]) {
        fresh({ gong: FITS() });
        const r = await call(handler, headers);
        assert.equal(r.status, allowed ? 200 : 401, `${name}, ${what}`);
        if (!allowed) {
            assert.deepEqual(r.body, { error: 'unauthorized' });
            assert.equal(calls.length, 0, `${name}, ${what}: a refused call touches nothing, heartbeat included`);
        }
    }
    ok(`${name}: 401 without the secret or the cron header, and nothing is fetched or written`);
}

// ── 3. A failing run leaves a READABLE reason in the heartbeat ──────────────
const refused = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
const gongHost = 'farside.nso.edu';
for (const [what, up, sb, reason] of [
    ['no map for 4 days',   {},                 {}, `upstream_404 ${gongHost}: no map in the last 8 slots`],
    ['an unknown host',     { gong: refused },  {}, `upstream_unreachable ${gongHost}: fetch failed (ENOTFOUND)`],
    ['a web page with 200', { gong: () => new Response('<html>moved</html>', { headers: { 'content-type': 'text/html' } }) }, {}, `upstream_not_a_map ${gongHost}: text/html`],
    ['a page named .fits',  { gong: () => new Response('<html>moved</html>') }, {}, `upstream_not_a_map ${gongHost}: text/plain;charset=UTF-8`],
    ['a cut-off FITS file', { gong: () => new Response(fitsMap().subarray(0, 5000)) }, {}, 'fits_truncated_data'],
    ['a refused write',     { gong: FITS() },   { farside_maps: () => new Response('no such table', { status: 404 }) }, 'upsert 404: no such table'],
]) {
    fresh(up, sb);
    const r = await viaNode(handler, { 'x-vercel-cron': '1' });
    assert.equal(r.status, 502, what);
    assert.deepEqual(sent('record_pipeline_failure'), [{ p_name: 'farside_ingest', p_reason: reason }], what);
    assert.equal(sent('record_pipeline_success').length, 0, what);
}
ok('no map, unknown host, HTML page, truncated FITS, refused write: 502 and one failure heartbeat that says which');

// ── 4. A slow optional source cannot cost the run its heartbeat ─────────────
{
    let release; const gate = new Promise((r) => { release = r; });
    fresh({ gong: FITS(), solo: async () => { await gate; return new Response('', { status: 404 }); } });
    const running = viaNode(handler, { 'x-vercel-cron': '1' });
    for (let i = 0; i < 200 && !sent('record_pipeline_success').length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(sent('record_pipeline_success').length, 1, 'the GONG heartbeat is written while SolO still hangs');
    release();
    assert.equal((await running).status, 200);
    ok('the heartbeat is written as soon as GONG is settled, not after the optional sources');
}

// ── 5. Negative controls: the old code, one half at a time ──────────────────
{
    const file = new URL('../api/cron/farside-ingest.js', import.meta.url);
    const dir = mkdtempSync(join(tmpdir(), 'farside-ingest-'));
    const variant = async (name, ...edits) => {
        let src = readFileSync(file, 'utf8').replace(/from '(\.\.?\/[^']+)'/g, (_, p) => `from '${new URL(p, file).href}'`);
        for (const [from, to] of edits) {
            assert.equal(src.split(from).length, 2, `control "${name}": anchor must match exactly once — ${from}`);
            src = src.replace(from, () => to);
        }
        const out = join(dir, `${name}.mjs`);
        writeFileSync(out, src);
        return (await import(pathToFileURL(out).href)).default;
    };
    try {
        const oldHeaders = await variant('old-header-read',
            ["headerOf(req, 'authorization') ?? ''", "req.headers.get('authorization') ?? ''"],
            ["if (headerOf(req, 'x-vercel-cron'))", "if (req.headers.get('x-vercel-cron'))"]);
        fresh({ gong: FITS() });
        const a = await viaNode(oldHeaders, { 'x-vercel-cron': '1' });
        assert.ok(a.threw instanceof TypeError, 'the old header read throws under (req, res)');
        assert.equal(a.threw.message, 'req.headers.get is not a function', "production's own error");
        assert.equal(calls.length, 0, 'and it dies before any heartbeat, which is why nobody saw it');
        assert.equal((await viaWeb(oldHeaders, { 'x-vercel-cron': '1' })).status, 200, 'while the web shape works, which is why nobody caught it');

        const oldReturn = await variant('old-returned-response',
            ['export default async function entry(req, res) {', 'export default async function entry(req) { const res = null;']);
        fresh({ gong: FITS() });
        const b = await viaNode(oldReturn, { 'x-vercel-cron': '1' }, { waitMs: 1500 });
        assert.equal(sent('record_pipeline_success').length, 1, 'fixing the headers alone does run the job…');
        assert.equal(b.hung, true, '…but a returned Response answers nobody: the function hangs to its 60 s limit');
        ok('controls: the old header read throws the production error; the old returned Response never answers');
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ── 6. Finding the newest map ───────────────────────────────────────────────
{
    const at = (iso, opt) => upstreamCandidates('gong', Date.parse(iso), opt);
    const list = at('2027-01-01T01:30:00Z');
    assert.equal(list.length, MAX_SLOTS);
    assert.equal(list[0], 'https://farside.nso.edu/oQR/f6u/202701/mrf6u270101/mrf6u270101t0000_fsrs.fits.gz');
    assert.equal(list[2], 'https://farside.nso.edu/oQR/f6u/202612/mrf6u261231/mrf6u261231t0000_fsrs.fits.gz', 'across the year: this is the name of the real fixture');
    assert.match(at('2027-01-01T13:30:00Z')[0], /mrf6u270101t1200_fsrs\.fits\.gz$/);
    assert.equal(at('2026-12-31T01:30:00Z', { picture: true })[0], 'https://farside.nso.edu/oQR/f6r/202612/mrf6r261231/mrf6r261231t0000.jpg');
    process.env.FARSIDE_GONG_URL = 'https://mirror.invalid/latest.fits';
    assert.deepEqual(at('2026-12-31T01:30:00Z'), ['https://mirror.invalid/latest.fits'], 'a plain override is the only candidate');
    delete process.env.FARSIDE_GONG_URL;
    assert.deepEqual(upstreamCandidates('nope'), []);

    const walk = async (statuses) => { let n = 0; const r = await fetchNewest(list, async () => new Response('', { status: statuses[n++] ?? 404 })); return [n, r.res.status]; };
    assert.deepEqual(await walk([404, 404, 200]), [3, 200], '404 is "not published yet": try the slot before');
    assert.deepEqual(await walk([404, 503, 200]), [2, 503], 'an outage ends the walk');
    assert.deepEqual(await walk([]), [MAX_SLOTS, 404]);
    ok('the walk: 12 h slots, newest first, past 404s only, across a new year, override wins');
}

// ── 7. A real NSO map, end to end ───────────────────────────────────────────
const NSO = fixture('mrf6x261231t0000.txt').toString().split('\n').filter((l) => /^\d/.test(l)).map((l) => l.trim().split(/\s+/).map(Number));
const near = (d, [lon, lat]) => Math.abs(d.lat - lat) < 10 && Math.abs(wrap180(d.lon - lon)) * Math.cos(lat * Math.PI / 180) < 12;
{
    fresh({ gong: ({ slot, picture }) => (slot < 2 || picture ? null : new Response(fixture('mrf6u261231t0000_fsrs.fits.gz'), { headers: { 'content-type': 'application/x-gzip' } })) });
    const r = await viaNode(handler, { 'x-vercel-cron': '1' });
    assert.equal(r.status, 200, JSON.stringify(r));
    const [row] = sent('farside_maps');
    assert.equal(row.observed_at, '2026-12-31T00:00:00.000Z', 'from TIME0: this product has no DATE-OBS');
    assert.equal(row.carrington_l0, 174.707, 'OBS_L0, the Earth side (REF_L0 is the far side, 180° away)');
    assert.equal(row.image_url, upstreamCandidates('gong')[2], 'the row says which file it came from');
    assert.equal(row.meta.duty_cycle, 0.99);
    assert.ok(row.meta.measured > 0.45 && row.meta.measured < 0.55, 'half the map is the far side');

    assert.equal(NSO.length, 4);
    for (const c of NSO) assert.ok(row.detections.some((d) => near(d, c)), `NSO's candidate at ${c[0]}°, ${c[1]}° is found`);
    const strong = row.detections.filter(isStrong);
    assert.equal(row.n_strong, 1);
    assert.ok(near(strong[0], NSO[0]) && NSO[0][4] === Math.max(...NSO.map((c) => c[4])), 'the one strong region is the one NSO gives the highest odds');
    for (const d of row.detections) assert.ok(Math.abs(wrap180(d.lon - 174.707)) > 80, 'nothing is detected on the Earth side, which this map does not measure');
    // Controls: a map read upside down or mirrored would miss NSO's list.
    for (const [what, flip] of [['rows flipped', (c) => [c[0], -c[1]]], ['longitude mirrored', (c) => [360 - c[0], c[1]]]]) {
        assert.ok(NSO.filter((c) => row.detections.some((d) => near(d, flip(c)))).length < NSO.length, `control, ${what}`);
    }
    ok("a real map: right time and frame, all 4 of NSO's candidates found, 1 strong and it is NSO's likeliest");
}
{
    const raw = gunzipSync(fixture('mrf6u261231t0000_fsrs.fits.gz'));
    const { data } = readFITS(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const grid = { nLon: 360, nLat: 180, latMin: -90 };
    let m = 0, v = 0;                                  // the old rule: σ over every pixel, the unmeasured half included
    for (const x of data) m += x / data.length;
    for (const x of data) v += (x - m) ** 2 / data.length;
    const old = detectSignatures({ grid, data: Float32Array.from(data, (x) => (x - m) / Math.sqrt(v)) }).filter(isStrong);
    assert.equal(old.length, 10, 'control: counting the unmeasured half in σ calls ten regions strong');
    assert.ok(old.filter((d) => !NSO.some((c) => near(d, c))).length >= 5, 'most of them nowhere near an NSO candidate');
    assert.deepEqual([...zNormalize(Float32Array.of(1, 3)).data], [-1, 1], 'with no unmeasured pixel the normalisation is what it was');

    const blank = Buffer.from(raw); blank.fill(0, 5760);
    fresh({ gong: () => new Response(gzipSync(blank)) });
    assert.equal((await viaNode(handler, { 'x-vercel-cron': '1' })).status, 502);
    assert.match(sent('record_pipeline_failure')[0].p_reason, /^blank_map farside\.nso\.edu: mrf6u\d{6}t\d{4}_fsrs/);
    ok('σ over measured pixels only (the old rule: 10 "strong", most of them noise); a blank map is a failure, not a quiet Sun');
}

// ── 8. The page's thumbnail comes from the same source list ─────────────────
{
    const image = async (up) => { fresh({ gong: up }); const r = await proxy(new Request('http://localhost/api/solar/farside?source=gong')); return [r.status, r.headers.get('content-type')]; };
    assert.deepEqual(await image(({ picture, slot }) => (picture && slot === 2 ? new Response('jpg', { headers: { 'content-type': 'image/jpeg' } }) : null)), [200, 'image/jpeg']);
    assert.deepEqual(await image(() => new Response('gz', { headers: { 'content-type': 'application/x-gzip' } })), [502, 'application/json'], 'a FITS file is never served as a picture');
    const meta = await (await proxy(new Request('http://localhost/api/solar/farside?source=gong&format=meta'))).json();
    assert.equal(meta.upstream, upstreamCandidates('gong')[0]);
    ok('/api/solar/farside walks the same slots for the picture and refuses anything that is not one');
}

console.log(`farside-ingest: ${checks} checks passed`);
