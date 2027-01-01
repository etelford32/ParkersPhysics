/**
 * tests/pipeline-watchdog.mjs — gate for api/cron/pipeline-watchdog.js and the
 * rule it reads, js/pipeline-registry.js `overduePipelines`.
 *
 *   node tests/pipeline-watchdog.mjs
 *
 * WHY: the watchdog used to look only at rows with consecutive_fail >= 3. A
 * job that crashes before its first heartbeat writes no row, so farside_ingest
 * failed twice a day for three months and nothing said so. The old rule is
 * kept here as the negative control. No network: fetch is a stub that throws
 * on any URL it does not know.
 */
import assert from 'node:assert/strict';
import { HEARTBEAT_PIPELINES, overduePipelines } from '../js/pipeline-registry.js';

let checks = 0;
const ok = (name) => { checks++; console.log(`  ✓ ${name}`); };
const MIN = 60e3, H = 60 * MIN;
const ago = (ms, now = Date.now()) => new Date(now - ms).toISOString();

/** Every registered pipeline healthy; `edit` maps a key to changes, or to null for "no row". */
const table = (edit = {}, now = Date.now()) => HEARTBEAT_PIPELINES.flatMap((p) => (edit[p.key] === null ? [] : [{
    pipeline_name: p.key, last_success_at: ago(p.warnMin * MIN / 2, now), last_failure_at: null, last_failure_reason: null,
    last_source: 'test', consecutive_fail: 0, last_alert_at: null, updated_at: ago(0, now), ...edit[p.key],
}]));
const oldRule = (rows) => rows.filter((r) => r.consecutive_fail >= 3).map((r) => r.pipeline_name);
const keys = ({ missing, overdue }) => [missing.map((s) => s.key), overdue.map((o) => o.spec.key)];

// ── 1. The rule ─────────────────────────────────────────────────────────────
{
    const now = Date.parse('2026-12-31T12:00:00Z'), crit = HEARTBEAT_PIPELINES.find((p) => p.key === 'farside_ingest').critMin;
    const at = (edit) => keys(overduePipelines(table({ farside_ingest: edit }, now), now));
    assert.deepEqual(at({}), [[], []], 'all healthy: nothing');
    assert.deepEqual(at(null), [['farside_ingest'], []], 'no row: missing');
    assert.deepEqual(at({ last_success_at: ago((crit - 1) * MIN, now) }), [[], []], 'inside the limit');
    assert.deepEqual(at({ last_success_at: ago((crit + 1) * MIN, now) }), [[], ['farside_ingest']], 'past the limit');
    const never = { last_success_at: null, consecutive_fail: 1 };
    assert.deepEqual(at({ ...never, last_failure_at: ago(H, now) }), [[], []], 'never succeeded, row opened an hour ago: its first run may still be ahead');
    assert.deepEqual(at({ ...never, last_failure_at: ago((crit + 1) * MIN, now) }), [[], ['farside_ingest']], 'never succeeded and silent past the limit');
    assert.deepEqual(keys(overduePipelines([], now))[0].length, HEARTBEAT_PIPELINES.length);
    assert.deepEqual(oldRule(table({ farside_ingest: null }, now)), [], 'control: the streak rule sees nothing when the row is missing');
    assert.deepEqual(oldRule(table({ farside_ingest: { last_success_at: ago(90 * 24 * H, now) } }, now)), [], 'control: nor when a job simply stopped');
    ok('overduePipelines: missing row, past critMin, never succeeded; the streak rule alone misses all three');
}

// ── 2. The cron, end to end on stubs ────────────────────────────────────────
const SB = 'https://supabase.invalid';
for (const k of Object.keys(process.env)) if (/^(SUPABASE_|NEXT_PUBLIC_SUPABASE_|PERF_ALERT_|SLACK_|RESEND_|ALERT_)/.test(k)) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: SB, SUPABASE_SERVICE_KEY: 'service-key-for-this-test', CRON_SECRET: 's', RESEND_API_KEY: 'r', ALERT_OPS_EMAIL: 'ops@example.invalid' });
const { default: watchdog } = await import('../api/cron/pipeline-watchdog.js');

let rows = [], mails = [], rpcs = [];
globalThis.fetch = async (url, init = {}) => {
    const u = String(url), body = init.body ? JSON.parse(init.body) : null;
    if (u.startsWith(`${SB}/rest/v1/pipeline_heartbeat?`)) {
        assert.ok(!u.includes('consecutive_fail=gte'), 'the whole table is read: a filter on the streak hides silent jobs');
        return Response.json(rows);
    }
    if (u.startsWith(`${SB}/rest/v1/rpc/`)) { rpcs.push([u.split('/').pop(), body]); return Response.json([]); }
    if (u === 'https://api.resend.com/emails') { mails.push(body); return Response.json({ id: 'm1' }); }
    throw new Error(`the test must not reach the network: ${u}`);
};
const tick = async (edit, headers = { 'x-vercel-cron': '1' }) => {
    rows = Array.isArray(edit) ? edit : table(edit); mails = []; rpcs = [];
    const res = await watchdog(new Request('http://localhost/api/cron/pipeline-watchdog', { headers }));
    return { status: res.status, body: await res.json() };
};
const calls = (name) => rpcs.filter(([n]) => n === name).map(([, b]) => b.p_name);

{
    const r = await tick({});
    assert.deepEqual([r.status, r.body.candidates, r.body.opened, mails.length], [200, 0, [], 0]);
    assert.equal(calls('record_pipeline_failure').length, 0);
    ok('all healthy: no candidate, no email, no write');
}
{
    const r = await tick({ farside_ingest: null });
    assert.deepEqual(r.body.opened, ['farside_ingest']);
    assert.deepEqual(calls('record_pipeline_failure'), ['farside_ingest']);
    assert.match(rpcs.find(([n]) => n === 'record_pipeline_failure')[1].p_reason, /^never reported/);
    assert.equal(mails.length, 0, 'a pipeline with no row yet may simply not have had its first run');
    ok('a registered job with no row: the row is opened with a readable reason, no email yet');
}
{
    const row = { last_success_at: null, last_failure_at: ago(27 * H), last_failure_reason: 'never reported: …', consecutive_fail: 1 };
    const r = await tick({ farside_ingest: row });
    assert.equal(r.body.alerted, 1);
    assert.match(mails[0].subject, /farside_ingest overdue — no success for 27 h/);
    assert.match(mails[0].text, /limit 26 h/);
    assert.match(mails[0].text, /Last success: never/);
    assert.deepEqual(calls('record_pipeline_alert_sent'), ['farside_ingest'], 'stamped, so the cooldown holds');
    const again = await tick({ farside_ingest: { ...row, last_alert_at: ago(H) } });
    assert.deepEqual([again.body.alerted, mails.length], [0, 0], 'inside the 6 h cooldown');
    ok('still silent past critMin: one email that says "overdue", then the cooldown');
}
{
    const r = await tick({ farside_ingest: { last_success_at: ago(20 * H), last_failure_at: ago(H), last_failure_reason: 'upstream_404 gong.nso.edu', consecutive_fail: 3 } });
    assert.equal(r.body.alerted, 1);
    assert.match(mails[0].subject, /farside_ingest failing — streak 3/);
    assert.match(mails[0].text, /upstream_404 gong\.nso\.edu/);
    const extra = await tick([...table(), { ...table()[0], pipeline_name: 'not_registered', consecutive_fail: 4 }]);
    assert.equal(extra.body.alerted, 1, 'a row nobody registered still alerts on its streak');
    ok('a reported failure streak still emails as before, registered or not');
}
{
    const r = await tick([]);
    assert.deepEqual([r.body.opened, calls('record_pipeline_failure').length], [[], 0]);
    ok('an entirely empty table is a bad read, not fifteen dead jobs: nothing is written');
}
{
    const r = await tick({ farside_ingest: null }, {});
    assert.deepEqual([r.status, rpcs.length], [401, 0]);
    ok('unauthorized: 401 and nothing written');
}

console.log(`pipeline-watchdog: ${checks} checks passed`);
