/**
 * tests/auth-failure-pepper.mjs — api/auth/log-failure.js fails CLOSED
 * without a pepper (POST_QUANTUM_DATABASE_PLAN.md P2).
 *
 *   node tests/auth-failure-pepper.mjs
 *
 * The route reads its env at import, so each case re-imports it with a
 * fresh query string. `fetch` is stubbed: the test records what the route
 * would have sent to Supabase and never touches the network.
 *
 * NEGATIVE CONTROL: the route as it was before the fix (fallback pepper
 * written in the source) is reconstructed from the CURRENT source text and
 * must FAIL the "nothing stored" check — otherwise this gate could not see
 * the bug it exists for.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here   = dirname(fileURLToPath(import.meta.url));
const ROUTE  = join(here, '..', 'api', 'auth', 'log-failure.js');
const SOURCE = readFileSync(ROUTE, 'utf8');
const ORIGIN = 'https://parkersphysics.com';
const GOOD   = 'x'.repeat(40);
let n = 0, passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

/** Import `file` with the given env and run one POST through it. */
async function run(file, env, body = { email: 'Someone@Example.com ', reason: 'Invalid credentials' }) {
    const saved = { ...process.env };
    const realFetch = globalThis.fetch;
    const calls = [];
    for (const k of ['AUTH_FAILURE_PEPPER', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY']) delete process.env[k];
    Object.assign(process.env, env);
    globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        return new Response('true', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
        const mod = await import(`${pathToFileURL(file).href}?case=${++n}`);
        const res = await mod.default(new Request('https://x/api/auth/log-failure', {
            method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }));
        return { mod, status: res.status, json: await res.json(), calls };
    } finally {
        globalThis.fetch = realFetch;
        for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
        Object.assign(process.env, saved);
    }
}

console.log('auth-failure pepper gate');

await check('source holds no fallback pepper', () => {
    assert.doesNotMatch(SOURCE, /AUTH_FAILURE_PEPPER\s*\|\|\s*['"`][^'"`]+['"`]/,
        'a non-empty default after AUTH_FAILURE_PEPPER ||');
    assert.doesNotMatch(SOURCE, /replace-me/);
});

await check('pepperStatus: missing / short / ok', async () => {
    const { pepperStatus, PEPPER_MIN_LENGTH } = await import(`${pathToFileURL(ROUTE).href}?case=${++n}`);
    assert.equal(PEPPER_MIN_LENGTH, 32);
    assert.deepEqual(pepperStatus(undefined), { ok: false, reason: 'pepper_not_configured' });
    assert.deepEqual(pepperStatus(''),        { ok: false, reason: 'pepper_not_configured' });
    assert.deepEqual(pepperStatus('a'.repeat(31)), { ok: false, reason: 'pepper_too_short' });
    assert.deepEqual(pepperStatus('a'.repeat(32)), { ok: true, reason: null });
});

await check('no pepper → 202, nothing hashed or stored', async () => {
    const r = await run(ROUTE, { SUPABASE_SERVICE_KEY: 'svc' });
    assert.equal(r.status, 202);
    assert.deepEqual(r.json, { ok: true, logged: false, reason: 'pepper_not_configured' });
    assert.equal(r.calls.length, 0);
});

await check('short pepper → 202, nothing stored', async () => {
    const r = await run(ROUTE, { SUPABASE_SERVICE_KEY: 'svc', AUTH_FAILURE_PEPPER: 'short' });
    assert.deepEqual(r.json, { ok: true, logged: false, reason: 'pepper_too_short' });
    assert.equal(r.calls.length, 0);
});

await check('good pepper → stores HMAC-SHA-256(lower(trim(email)), pepper)', async () => {
    const r = await run(ROUTE, { SUPABASE_SECRET_KEY: 'svc', AUTH_FAILURE_PEPPER: GOOD });
    assert.equal(r.status, 202);
    assert.deepEqual(r.json, { ok: true, logged: true });
    assert.equal(r.calls.length, 1);
    assert.match(r.calls[0].url, /\/rest\/v1\/rpc\/log_auth_failure$/);
    const want = createHmac('sha256', GOOD).update('someone@example.com').digest('hex');
    assert.equal(r.calls[0].body.p_email_hash, want);
    assert.doesNotMatch(JSON.stringify(r.calls[0].body), /example\.com/i, 'plaintext email left the route');
});

await check('invalid email still rejected when configured', async () => {
    const r = await run(ROUTE, { SUPABASE_SERVICE_KEY: 'svc', AUTH_FAILURE_PEPPER: GOOD }, { email: 'nope' });
    assert.equal(r.status, 400);
    assert.equal(r.calls.length, 0);
});

await check('NEGATIVE CONTROL: the old fallback stores a hash with no pepper set', async () => {
    const old = SOURCE.replace(
        /const PEPPER = process\.env\.AUTH_FAILURE_PEPPER \|\| '';/,
        "const PEPPER = process.env.AUTH_FAILURE_PEPPER || 'pp-auth-failure-v1-dev-pepper-replace-me';");
    assert.notEqual(old, SOURCE, 'could not rebuild the old route from the source');
    const dir = mkdtempSync(join(tmpdir(), 'pepper-ctl-'));
    try {
        // The copy runs from a temp dir, so its one relative import is
        // pointed back at the real helper.
        const helper = pathToFileURL(join(here, '..', 'api', '_lib', 'supabase-keys.js')).href;
        const file = join(dir, 'log-failure.js');
        writeFileSync(file, old.replace("'../_lib/supabase-keys.js'", `'${helper}'`));
        const r = await run(file, { SUPABASE_SERVICE_KEY: 'svc' });
        assert.equal(r.calls.length, 1, 'old route should have stored a row');
        let caught = false;
        try { assert.equal(r.calls.length, 0); } catch { caught = true; }
        assert.ok(caught, 'the "nothing stored" check did not catch the old fallback');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

console.log(`auth-failure pepper gate: ${passed} passed`);
