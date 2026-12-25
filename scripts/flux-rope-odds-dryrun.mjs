#!/usr/bin/env node
// scripts/flux-rope-odds-dryrun.mjs — run TODAY's lock of the Solar Flux Rope
// Simulator's odds (api/cron/flux-rope-odds.js) against the LIVE feeds, with
// the database replaced by memory. Nothing is written anywhere.
//
//   NODE_USE_ENV_PROXY=1 node scripts/flux-rope-odds-dryrun.mjs [--json]
//
// It is the cron's own handler: the real DONKI (CCMC) catalogue, the real
// SWPC region file and the committed WASM. What it proves is that the engine
// runs end to end on today's Sun; what it cannot prove is the production
// database or the schedule (scripts/check-flux-rope-odds.mjs does that).
// Exit 0 = the run locked what it could and said why for the rest;
// exit 1 = the handler threw or answered an error.

const realFetch = globalThis.fetch;
const db = { cme_arrival_forecasts: [], cme_l1_observations: [], cme_events: [], cme_outlook_issues: [], validation_runs: [] };
const wrote = [];
const upstream = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host !== 'db.dryrun') {
        const t0 = Date.now();
        try {
            const r = await realFetch(url, init);
            upstream.push({ host: u.host, path: u.pathname.split('/').slice(-2).join('/'), status: r.status, ms: Date.now() - t0 });
            return r;
        } catch (e) {
            upstream.push({ host: u.host, path: u.pathname.split('/').slice(-2).join('/'), error: String(e?.cause?.code ?? e?.message ?? e).slice(0, 80), ms: Date.now() - t0 });
            throw e;
        }
    }
    const table = u.pathname.replace('/rest/v1/', '');
    const method = init.method ?? 'GET';
    if (method === 'GET') return json([]);                 // an empty production database
    const rows = [].concat(JSON.parse(init.body ?? '[]'));
    wrote.push({ table, method, rows });
    (db[table] ??= []).push(...rows);
    return json([], method === 'POST' ? 201 : 204);
};

process.env.SUPABASE_URL = 'https://db.dryrun';
process.env.SUPABASE_SERVICE_KEY = 'dryrun';
process.env.CRON_SECRET = 'dryrun';

const lines = [];
const log = console.log;
console.log = (...a) => { lines.push(a.map(String).join(' ')); };
const { default: handler } = await import('../api/cron/flux-rope-odds.js');
let out, status = 200, threw = null;
const t0 = Date.now();
try {
    await handler({ headers: { authorization: 'Bearer dryrun' } },
        { status(s) { status = s; return this; }, json(b) { out = b; return this; } });
} catch (e) { threw = e; }
console.log = log;
const tookS = (Date.now() - t0) / 1000;

if (process.argv.includes('--json')) {
    log(JSON.stringify({ status, tookS, out, upstream, wrote }, null, 1));
} else {
    log(`flux-rope-odds dry run — ${new Date().toISOString()} — ${tookS.toFixed(1)} s, HTTP ${status}`);
    log('\nupstream');
    for (const r of upstream) log(`  ${r.host} ${r.path} → ${r.error ?? r.status} (${r.ms} ms)`);
    log('\nwould write');
    for (const w of wrote) {
        for (const r of w.rows) {
            if (w.table === 'cme_outlook_issues') {
                log(`  ${r.model_id}  ${r.issue_day}  P = ${r.p_arrival == null ? '—' : (100 * r.p_arrival).toFixed(1) + ' %'}  ${JSON.stringify(r.inputs?.catalogued?.basis ?? r.inputs?.basis ?? '')}`);
            } else if (w.table === 'cme_arrival_forecasts') {
                log(`  ${r.model_id}  ${r.event_id}  P(hit) ${r.p_hit ?? r.inputs?.p_hit ?? '—'}  arrival ${r.predicted_arrival_utc ?? '—'}`);
            } else log(`  ${w.table} ${w.method} ${JSON.stringify(r).slice(0, 140)}`);
        }
    }
    if (!wrote.length) log('  nothing');
    log('\nhandler answer');
    log(JSON.stringify(out, null, 1));
}
if (threw) { console.error(threw); process.exit(1); }
process.exit(status >= 400 || out?.error ? 1 : 0);
