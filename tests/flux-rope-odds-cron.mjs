// tests/flux-rope-odds-cron.mjs — hermetic run of api/cron/flux-rope-odds.js
// (the daily lock of the Solar Flux Rope Simulator's headline odds + the
// §23 width shadow) and of the public read route /api/flux-rope/odds-skill.
// Fake PostgREST + fake DONKI/SWPC; the committed WASM runs for real.
//
//   node tests/flux-rope-odds-cron.mjs

import { readFileSync } from 'node:fs';

let failures = 0, n = 0;
function check(label, ok, detail = '') {
    n++;
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}

let NOW = Date.parse('2026-10-14T06:50:00Z');
Date.now = () => NOW;
const DAY = 86.4e6;

const CME = { associatedCMEID: '2026-10-13T23:24:00-CME-001', time21_5: '2026-10-14T00:00:00Z', speed: 1100,
    latitude: 5, longitude: 0, halfAngle: 45, isMostAccurate: true, type: 'O' };
const EID = 'PP-RT-2026-10-13T23:24:00-CME-001';
const FLR = { flrID: '2026-10-13T22:40:00-FLR-001', classType: 'X1.4', beginTime: '2026-10-13T22:40Z',
    peakTime: '2026-10-13T23:05Z', sourceLocation: 'S16W08', activeRegionNum: 14321 };
const REGIONS = [
    { region: 14321, observed_date: '2026-10-14', location: 'S16W08', area: 520, m_flare_probability: 65, x_flare_probability: 20 },
    { region: 14325, observed_date: '2026-10-14', location: 'N10E35', area: 180, m_flare_probability: 25, x_flare_probability: 5 },
];

let db, sent, donkiDown, regionsDown, cmeList;
// The CME is REGISTERED by default: validation-rerun runs 20 min before this
// cron and cme_arrival_forecasts.event_id is a foreign key into cme_events.
const fresh = ({ registered = true } = {}) => ({ cme_arrival_forecasts: [], cme_l1_observations: [],
    cme_events: registered ? [{ event_id: 'PP-RT-2026-10-13T23:24:00-CME-001', launch_time_utc: '2026-10-14T00:00:00Z' }] : [],
    cme_outlook_issues: [], validation_runs: [] });
function filt(rows, params) {
    return rows.filter((r) => {
        for (const [k, v] of params) {
            if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
            const [op, ...rest] = v.split('.'); const val = rest.join('.');
            const x = r[k];
            const cmp = (a) => (/(_utc|_at|_day)$/.test(k) ? Date.parse(a) : a);
            if (op === 'eq' && String(x) !== val) return false;
            if (op === 'in' && !val.slice(1, -1).split(',').map(decodeURIComponent).includes(x)) return false;
            if (op === 'gte' && !(cmp(x) >= cmp(val))) return false;
            if (op === 'lte' && !(cmp(x) <= cmp(val))) return false;
            if (op === 'is' && val === 'null' && x != null) return false;
        }
        return true;
    });
}
const json = (body, status = 200) => ({ ok: status < 300, status, headers: { get: () => 'application/json' },
    json: async () => body, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'ccmc.gsfc.nasa.gov') {
        if (donkiDown) throw new Error('donki down (test)');
        const p = u.pathname.split('/').pop();
        return json(p === 'CMEAnalysis' ? cmeList : p === 'FLR' ? [FLR] : []);
    }
    if (u.host === 'api.nasa.gov' || u.host === 'kauai.ccmc.gsfc.nasa.gov') throw new Error('old host');
    if (u.host === 'services.swpc.noaa.gov') {
        if (u.pathname.endsWith('/solar_regions.json') && !regionsDown) return json(REGIONS);
        throw new Error('egress blocked (test)');
    }
    if (u.host !== 'db.test') throw new Error(`unexpected fetch ${url}`);
    const table = u.pathname.replace('/rest/v1/', '');
    const method = init.method ?? 'GET';
    if (method === 'GET') {
        let rows = filt(db[table] ?? [], u.searchParams);
        if (/order=issued_at\.desc/.test(u.search)) rows = [...rows].sort((a, b) => Date.parse(b.issued_at) - Date.parse(a.issued_at));
        if (table === 'cme_outlook_issues') rows = rows.map((r) => ({ ...r, basis: r.inputs?.catalogued?.basis ?? null }));
        if (table === 'validation_runs') rows = rows.map((r) => ({ window_end: r.window_end, shadowWidth: r.metrics?.shadowWidth ?? null }));
        const off = Number(u.searchParams.get('offset') ?? 0);
        return json(rows.slice(off, off + 1000));
    }
    if (method === 'POST') {
        const list = [].concat(JSON.parse(init.body));
        sent.push({ table, url: String(url), prefer: init.headers?.Prefer ?? '', rows: list });
        if (table === 'cme_outlook_issues') {
            for (const r of list) {
                if (!db[table].some((x) => x.model_id === r.model_id && x.issue_day === r.issue_day && x.valid_day === r.valid_day)) {
                    db[table].push({ id: db[table].length + 1, resolved_at: null, ...r });
                }
            }
        } else db[table].push(...list.map((r) => ({ issued_at: new Date(NOW).toISOString(), ...r })));
        return json([], 201);
    }
    if (method === 'PATCH') {
        const body = JSON.parse(init.body);
        for (const r of filt(db[table] ?? [], u.searchParams)) Object.assign(r, body);
        sent.push({ table, patch: true, body });
        return json([], 204);
    }
    throw new Error(`unhandled ${method} ${url}`);
};

process.env.SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_SERVICE_KEY = 'service';
process.env.CRON_SECRET = 'secret';
const realLog = console.log, realErr = console.error;
const quiet = (f) => (...a) => { if (!/^(flux-rope-odds|validation-rerun)/.test(String(a[0]))) f(...a); };
const { default: handler } = await import('../api/cron/flux-rope-odds.js');
const { default: skill } = await import('../api/flux-rope/odds-skill.js');
const { PAGE_ODDS_MODELS: M, WIDTH_MODEL_ID, RESOLVE_AFTER_MS } = await import('../js/flux-rope-page-odds.js');
async function run(headers = { authorization: 'Bearer secret' }) {
    sent = [];
    console.log = quiet(realLog); console.error = quiet(realErr);
    let out, status = 200;
    await handler({ headers }, { status(s) { status = s; return this; }, json(b) { out = b; return this; } });
    console.log = realLog; console.error = realErr;
    return { ...out, _status: status };
}
const reset = () => { db = fresh(); donkiDown = false; regionsDown = false; cmeList = [CME]; };
const odds = () => sent.filter((s) => s.table === 'cme_outlook_issues' && !s.patch).flatMap((s) => s.rows);
const widthRows = () => sent.filter((s) => s.table === 'cme_arrival_forecasts').flatMap((s) => s.rows);

console.log('1 · a CME in flight and an active Sun');
reset();
let out = await run();
{
    const o = odds(), w = widthRows();
    check('the cron answers 200 and says what it did', out._status === 200 && out.ok === true && out.odds?.issued, JSON.stringify(out.odds));
    check('three odds rows: catalogued, predicted, blended', o.length === 3
        && o.map((r) => r.model_id).join() === [M.catalogued, M.predicted, M.blended].join());
    const post = sent.find((s) => s.table === 'cme_outlook_issues' && !s.patch);
    check('…inserted on the day key with ignore-duplicates (first issue of the day is the record)',
        /on_conflict=model_id,issue_day,valid_day/.test(post.url) && /ignore-duplicates/.test(post.prefer));
    const [c, p, b] = o;
    check('catalogued is the Earth-relevant train, on the width shape', c.inputs.catalogued.basis === 'earth-train'
        && c.inputs.catalogued.event_ids.join() === EID && c.inputs.shape === 'width' && c.p_arrival > 0.2 && c.p_arrival < 1, `P(hit) ${c.p_arrival}`);
    check('predicted comes from 200 sampled futures of today\'s regions', p.inputs.predicted.draws === 200
        && p.inputs.predicted.flown > 0 && p.inputs.predicted.regions.length === 2 && p.p_arrival > 0 && p.p_arrival < 0.5,
        `P(hit) ${p.p_arrival} · ${p.inputs.predicted.flown} flown`);
    check('the blend is the two joined as independent', Math.abs(b.p_arrival - (1 - (1 - c.p_arrival) * (1 - p.p_arrival))) < 1e-9
        && b.p_arrival >= Math.max(c.p_arrival, p.p_arrival));
    check('the width shadow is locked beside the ledger, never as flux-rope-v1', w.length === 1
        && w[0].model_id === WIDTH_MODEL_ID && w[0].event_id === EID && out.width.locked === 1);
    check('…and its row records the §23 axis half-angle it flew', w[0].inputs.axis_half_deg === 45, String(w[0].inputs.axis_half_deg));
    check('…with the probabilistic content the scorer reads', Number.isFinite(w[0].inputs.p_hit) && Number.isFinite(w[0].inputs.p10)
        && Date.parse(w[0].predicted_arrival_utc) > NOW);
    check('nothing was written to the scored model', !widthRows().some((r) => r.model_id === 'flux-rope-v1'));
    // The seeds are the page's: the same day gives the same numbers.
    const first = o.map((r) => r.p_arrival).join();
    db = fresh(); const again = (await run(), odds().map((r) => r.p_arrival).join());
    check('the same day gives the same odds (seeded)', first === again);
}
console.log('2 · a second run the same day');
{
    const before = db.cme_outlook_issues.length;
    NOW += 3600e3; out = await run(); NOW -= 3600e3;
    check('rewrites nothing: the day\'s first issue stands', db.cme_outlook_issues.length === before && before === 3);
    check('…and does not re-issue an unchanged width lock', out.width.locked === 0 && db.cme_arrival_forecasts.length === 1);
}
console.log('3 · the train\'s CME already has L1 truth');
reset();
db.cme_l1_observations.push({ event_id: EID, arrived: true, shock_arrival_utc: '2026-10-14T05:00:00Z', observed_bz_min_nt: -12 });
out = await run();
{
    const o = odds();
    check('no catalogued row and no blend (the forecast has seen the shock)', o.length === 1 && o[0].model_id === M.predicted
        && out.odds.skipped.catalogued === 'train-already-resolved');
    check('…and no width lock for it either', out.width.locked === 0 && out.width.dropped?.resolved === 1);
}
console.log('4 · feeds down');
reset(); donkiDown = true; out = await run();
check('DONKI down ⇒ the predicted half is still locked, alone', odds().length === 1 && odds()[0].model_id === M.predicted
    && out.odds.skipped.catalogued === 'catalogue-down' && out.width.reason === 'catalogue-down');
reset(); regionsDown = true; out = await run();
check('regions down ⇒ catalogued alone, no predicted row locked as 0 %', odds().length === 1 && odds()[0].model_id === M.catalogued
    && out.odds.skipped.predicted === 'regions-down');
console.log('5 · nothing in flight');
reset(); cmeList = []; out = await run();
{
    const o = odds();
    check('catalogued is 0 with basis none-in-flight; the blend is then the predicted half', o.length === 3
        && o[0].p_arrival === 0 && o[0].inputs.catalogued.basis === 'none-in-flight'
        && Math.abs(o[2].p_arrival - o[1].p_arrival) < 1e-12 && out.width.idle);
}
console.log('5b · a CME the ledger has not registered yet');
{
    reset(); db = fresh({ registered: false });
    out = await run();
    check('no width row is sent for it (the events foreign key would refuse the whole insert)',
        widthRows().length === 0 && out.width.locked === 0 && out.width.unregistered === 1, JSON.stringify(out.width));
    check('…and the day\'s odds are still locked', odds().length === 3);
    db.cme_events.push({ event_id: EID, launch_time_utc: '2026-10-14T00:00:00Z' });
    NOW += DAY; out = await run(); NOW -= DAY;
    check('once registered, the next run locks it', out.width.locked === 1 && out.width.unregistered === 0);
}
console.log('6 · resolution, ~10.5 days later');

reset();
out = await run();
db.cme_events.push({ event_id: 'PP-RT-LATER', launch_time_utc: '2026-10-15T12:00:00Z' });
db.cme_l1_observations.push({ event_id: EID, arrived: true, shock_arrival_utc: '2026-10-15T20:00:00Z', observed_bz_min_nt: -18 },
    { event_id: 'PP-RT-LATER', arrived: false, shock_arrival_utc: null, observed_bz_min_nt: null });
const T_ISSUE = NOW;
NOW = T_ISSUE + RESOLVE_AFTER_MS - 3600e3; cmeList = []; out = await run();
check('nothing resolves before the window closes', db.cme_outlook_issues.filter((r) => r.issue_day === '2026-10-14').every((r) => r.resolved_at == null));
NOW = T_ISSUE + RESOLVE_AFTER_MS + 3600e3; out = await run();
{
    const by = Object.fromEntries(db.cme_outlook_issues.filter((r) => r.issue_day === '2026-10-14').map((r) => [r.model_id, r]));
    check('catalogued: the train\'s CME arrived, Bz −18 ⇒ hit + geo', by[M.catalogued].obs_arrival === true && by[M.catalogued].obs_geo === true);
    check('predicted: the CME launched inside the 72 h did not arrive ⇒ no hit', by[M.predicted].obs_arrival === false && by[M.predicted].obs_geo === false);
    check('blended: either ⇒ hit', by[M.blended].obs_arrival === true && out.resolve.resolved === 3);
}
check('an unauthorised call is refused', (await run({}))._status === 401);

console.log('7 · the public read route');
{
    const r = await skill(); const body = await r.json();
    const s = body.data.score.models;
    check('serves the scored record', r.status === 200 && s.catalogued.resolved === 1 && s.blended.hit.n === 1 && s.predicted.hit.events === 0);
    check('…with no verdict on one day', s.catalogued.hit.verdict === 'too-few' && body.data.score.paired?.verdict === 'too-few');
    check('freshness is the age of the newest lock', ['fresh', 'stale', 'expired'].includes(body.freshness)
        && typeof body.data.updated === 'string' && body.data.latest.catalogued?.basis === 'none-in-flight');
    check('the width shadow slot is there, empty until an arrival is scored', body.data.width_shadow.model === WIDTH_MODEL_ID
        && body.data.width_shadow.comparison === null);
    db.validation_runs.push({ kind: 'flux-rope', window_end: '2026-10-25T06:30:00Z',
        metrics: { shadowWidth: { model: WIDTH_MODEL_ID, events: 2, width: { brierHit: 0.1 }, v1: { brierHit: 0.2 } } } });
    const b2 = await (await skill()).json();
    check('…and carries the comparison once the daily run has one', b2.data.width_shadow.comparison?.events === 2);
    db = fresh();
    const b3 = await (await skill()).json();
    check('nothing locked yet ⇒ 200, expired, and says why (never a quiet green)', b3.freshness === 'expired'
        && b3.reasons?.includes('no_issue_locked') && b3.data.score.models.blended.locked === 0);
}
{
    const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).crons;
    const at = (p) => { const [m, h] = v.find((c) => c.path === p).schedule.split(' ').map(Number); return h * 60 + m; };
    check('the cron is scheduled after validation-rerun has resolved the day\'s truth',
        at('/api/cron/flux-rope-odds') - at('/api/cron/validation-rerun') >= 15);
}

console.log(failures ? `\nflux-rope-odds-cron: ${failures} of ${n} FAILED` : `\nflux-rope-odds-cron: all ${n} checks passed`);
process.exit(failures ? 1 : 0);
