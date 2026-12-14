/**
 * tests/supabase-keys.mjs — api/_lib/supabase-keys.js and every route's use
 * of it (POST_QUANTUM_DATABASE_PLAN.md P2 item 2).
 *
 *   node tests/supabase-keys.mjs
 *
 * The values below are FAKE (they only have the right shapes). `fetch` is
 * stubbed; nothing reaches the network.
 *
 * NEGATIVE CONTROL: the header shape every route used before — apikey AND
 * `Authorization: Bearer <same key>` — is built for a new secret key and the
 * header check must reject it (Supabase's gateway reads a Bearer value as a
 * JWT, and an sb_ key is not one).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keyKind, serverKeyInfo, serverKey, bearerFor, keyHeaders } from '../api/_lib/supabase-keys.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Built at runtime so no key-shaped literal is committed (GitHub's secret
// scanning blocks a push that contains one, fake or not).
const fake = (prefix) => prefix + 'X'.repeat(22) + '_' + '0'.repeat(8);
const JWT = ['eyJ' + 'hbGciOiJIUzI1NiJ9', 'eyJyb2xlIjoic2VydmljZV9yb2xlIn0', 'ZmFrZQ'].join('.');
const SECRET = fake('sb_' + 'secret_');
const PUB = fake('sb_' + 'publishable_');
let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

/** What Supabase accepts: an sb_ apikey must not also ride as a Bearer token. */
function headersOk(h) {
    const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
    if (!lower.apikey) return false;
    const sb = /^sb_(secret|publishable)_/.test(lower.apikey);
    if (sb) return !/^Bearer sb_/.test(lower.authorization || '');
    return lower.authorization === `Bearer ${lower.apikey}`;
}

console.log('supabase-keys gate');

await check('keyKind classifies every shape', () => {
    assert.equal(keyKind(SECRET), 'secret');
    assert.equal(keyKind(PUB), 'publishable');
    assert.equal(keyKind(JWT), 'legacy-jwt');
    assert.equal(keyKind('service'), 'unknown');
    assert.equal(keyKind(''), 'missing');
    assert.equal(keyKind(undefined), 'missing');
});

await check('serverKeyInfo: a real sb_secret wins, otherwise the old order', () => {
    assert.deepEqual(serverKeyInfo({ SUPABASE_SERVICE_KEY: JWT }), { key: JWT, env: 'SUPABASE_SERVICE_KEY', kind: 'legacy-jwt' });
    assert.deepEqual(serverKeyInfo({ SUPABASE_SERVICE_KEY: JWT, SUPABASE_SECRET_KEY: SECRET }), { key: SECRET, env: 'SUPABASE_SECRET_KEY', kind: 'secret' });
    // A legacy JWT stored under the new name does NOT jump the old order.
    assert.deepEqual(serverKeyInfo({ SUPABASE_SERVICE_KEY: JWT, SUPABASE_SECRET_KEY: 'eyJx.y.z' }).env, 'SUPABASE_SERVICE_KEY');
    assert.deepEqual(serverKeyInfo({ SUPABASE_SECRET_KEY: JWT }), { key: JWT, env: 'SUPABASE_SECRET_KEY', kind: 'legacy-jwt' });
    assert.deepEqual(serverKeyInfo({}), { key: '', env: null, kind: 'missing' });
    assert.equal(serverKey({ SUPABASE_SECRET_KEY: SECRET }), SECRET);
});

await check('bearerFor: JWT and unclassified keep Bearer; sb_ keys and missing get none', () => {
    assert.deepEqual(bearerFor(JWT), { Authorization: `Bearer ${JWT}` });
    assert.deepEqual(bearerFor('service'), { Authorization: 'Bearer service' });
    assert.deepEqual(bearerFor(SECRET), {});
    assert.deepEqual(bearerFor(PUB), {});
    assert.deepEqual(bearerFor(''), {});
    for (const k of [JWT, SECRET, PUB]) assert.ok(headersOk(keyHeaders(k)), k.slice(0, 10));
});

await check('NEGATIVE CONTROL: the old header shape with a secret key is rejected', () => {
    const old = { apikey: SECRET, Authorization: `Bearer ${SECRET}` };
    assert.equal(headersOk(old), false);
    assert.equal(headersOk({ apikey: JWT, Authorization: `Bearer ${JWT}` }), true);
});

const apiFiles = execFileSync('git', ['ls-files', 'api'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(f => f.endsWith('.js') && f !== 'api/_lib/supabase-keys.js');

await check('no route reads the service-key env vars or builds a key Bearer itself', () => {
    const bad = [];
    for (const f of apiFiles) {
        const s = readFileSync(join(ROOT, f), 'utf8');
        if (/process\.env\.SUPABASE_(SERVICE|SECRET)_KEY/.test(s)) bad.push(`${f}: reads the env directly`);
        if (/Bearer \$\{(SUPABASE_KEY|SERVICE_KEY|SUPABASE_ANON_KEY|SUPABASE_ANON)\}/.test(s)) bad.push(`${f}: builds a key Bearer`);
        for (const fn of ['serverKey', 'bearerFor', 'keyHeaders', 'serverKeyInfo']) {
            if (new RegExp(`\\b${fn}\\(`).test(s) && !new RegExp(`import \\{[^}]*\\b${fn}\\b[^}]*\\} from '[./]+(_lib/)?supabase-keys\\.js'`).test(s)) {
                bad.push(`${f}: uses ${fn} without importing it`);
            }
        }
    }
    assert.deepEqual(bad, []);
});

/** Run api/auth/log-failure.js with `env`, return the headers it sent. */
let n = 0;
async function sentHeaders(env) {
    const saved = { ...process.env }, realFetch = globalThis.fetch, calls = [];
    for (const k of ['AUTH_FAILURE_PEPPER', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY']) delete process.env[k];
    Object.assign(process.env, { AUTH_FAILURE_PEPPER: 'p'.repeat(40) }, env);
    globalThis.fetch = async (url, init) => { calls.push(init.headers); return new Response('true', { status: 200 }); };
    try {
        const mod = await import(`${pathToFileURL(join(ROOT, 'api/auth/log-failure.js')).href}?k=${++n}`);
        await mod.default(new Request('https://x/api/auth/log-failure', {
            method: 'POST', headers: { Origin: 'https://parkersphysics.com', 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'a@example.com', reason: 'x' }),
        }));
        assert.equal(calls.length, 1);
        return calls[0];
    } finally {
        globalThis.fetch = realFetch;
        for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
        Object.assign(process.env, saved);
    }
}

await check('a real route: legacy key unchanged (apikey + Bearer)', async () => {
    const h = await sentHeaders({ SUPABASE_SERVICE_KEY: JWT });
    assert.equal(h.apikey, JWT);
    assert.equal(h.Authorization, `Bearer ${JWT}`);
    assert.ok(headersOk(h));
});

await check('a real route: with a secret key set it sends apikey only', async () => {
    const h = await sentHeaders({ SUPABASE_SERVICE_KEY: JWT, SUPABASE_SECRET_KEY: SECRET });
    assert.equal(h.apikey, SECRET);
    assert.equal('Authorization' in h, false);
    assert.ok(headersOk(h));
});

console.log(`supabase-keys gate: ${passed} passed`);
