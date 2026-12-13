/**
 * tests/pq-tls.mjs — gate for the post-quantum TLS check (P0 of
 * POST_QUANTUM_DATABASE_PLAN.md).
 *
 *   node tests/pq-tls.mjs
 *
 * The probe is run against LOCAL servers we control, so the gate needs no
 * network: a hybrid server (X25519MLKEM768 offered) must read HYBRID and a
 * classical one (X25519 only) must read CLASSICAL — the second is the negative
 * control that proves step 1 of the method actually discriminates. The same
 * pair runs behind a mock Postgres SSLRequest. Certificates are generated at
 * run time with the `openssl` CLI (present on every runner) and verified
 * against an explicit CA, never skipped: a probe that does not verify would
 * happily measure an intercepting proxy.
 */

import assert from 'node:assert/strict';
import tls from 'node:tls';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    CHANNELS, AT_REST, SIGNATURES, STATUS, PQ_GROUP,
    channelsFrom, opensslSupportsPq, evaluate,
} from '../js/crypto-inventory.js';
import { probeChannel, clientOpenSsl } from '../api/_lib/pq-tls-probe.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed++; console.log(`  ✓ ${name}`); };

// ── 1. Pure: OpenSSL version rule ───────────────────────────────────────────
assert.equal(opensslSupportsPq('3.5.0'), true);
assert.equal(opensslSupportsPq('3.5.9'), true);
assert.equal(opensslSupportsPq('3.6.1'), true);
assert.equal(opensslSupportsPq('4.0.0'), true);
assert.equal(opensslSupportsPq('3.0.13+quic'), false);
assert.equal(opensslSupportsPq('1.1.1w'), false);
assert.equal(opensslSupportsPq(''), false);
assert.equal(opensslSupportsPq(undefined), false);
ok('opensslSupportsPq: ≥ 3.5 only');

// ── 2. Pure: the inventory is well-formed ───────────────────────────────────
{
    const ids = new Set();
    for (const c of CHANNELS) {
        assert.match(c.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${c.id}: kebab-case`);
        assert.ok(!ids.has(c.id), `${c.id}: duplicate`); ids.add(c.id);
        assert.ok(['https', 'postgres'].includes(c.protocol), `${c.id}: protocol`);
        assert.ok(c.host || c.hostEnv, `${c.id}: names a host (or the env it comes from)`);
        assert.ok(Number.isInteger(c.port) && c.port > 0, `${c.id}: port`);
        assert.ok(['hybrid', 'classical', 'unknown'].includes(c.expect), `${c.id}: expect`);
        assert.ok(c.from.length > 0 && c.from.every(v => v === 'ci' || v === 'vercel'), `${c.id}: from`);
        assert.ok(c.carries?.length > 5, `${c.id}: says what data it carries`);
        if (c.expect !== 'unknown') assert.ok(c.basis?.length > 10, `${c.id}: an expectation must cite its basis`);
    }
    for (const row of [...AT_REST, ...SIGNATURES]) {
        assert.equal(typeof row.pq, 'boolean', `${row.item}: pq flag`);
        assert.ok(row.algo?.length > 2, `${row.item}: names its algorithm`);
    }
    assert.ok(channelsFrom('ci').length > 0 && channelsFrom('vercel').length > 0);
    assert.ok(channelsFrom('vercel').some(c => c.id === 'r2'), 'R2 is measured from Vercel');
    assert.ok(!channelsFrom('ci').some(c => c.id === 'r2'), 'R2 host is a secret: never from CI');
    ok(`inventory: ${CHANNELS.length} channels, ${AT_REST.length + SIGNATURES.length} at-rest/signature rows`);
}

// ── 3. Pure: the verdict rule ───────────────────────────────────────────────
{
    const chans = [
        { id: 'a', label: 'A', expect: 'hybrid' },
        { id: 'b', label: 'B', expect: 'classical' },
        { id: 'c', label: 'C', expect: 'unknown' },
        { id: 'd', label: 'D', expect: 'hybrid' },
    ];
    const allGood = evaluate([
        { id: 'a', status: 'hybrid' }, { id: 'b', status: 'classical' },
        { id: 'c', status: 'classical' }, { id: 'd', status: 'hybrid' },
    ], chans);
    assert.equal(allGood.ok, true);
    assert.deepEqual(allGood.rows.map(r => r.verdict), ['as-expected', 'as-expected', 'measured', 'as-expected']);

    const regressed = evaluate([{ id: 'a', status: 'classical' }, { id: 'd', status: 'tls-refused' }], chans);
    assert.equal(regressed.ok, false, 'expected-hybrid read classical FAILS');
    assert.deepEqual(regressed.failures.map(f => f.id), ['a', 'd']);

    const unreachable = evaluate([{ id: 'a', status: 'unreachable' }, { id: 'd', status: 'client-unsupported' },
                                  { id: 'b', status: 'unreachable' }, { id: 'c', status: 'unreachable' }], chans);
    assert.equal(unreachable.ok, true, 'an unmeasured host is not a regression');
    assert.equal(unreachable.complete, false, 'but an unmeasured EXPECTED-HYBRID host makes the result incomplete');
    assert.deepEqual(unreachable.unmeasured.map(u => u.id), ['a', 'd']);
    assert.equal(unreachable.unreachable.length, 4);
    assert.ok(unreachable.rows.every(r => r.verdict === 'not-measured'), 'and never called a pass either');
    const onlyClassicalDown = evaluate([{ id: 'a', status: 'hybrid' }, { id: 'b', status: 'unreachable' }], chans);
    assert.equal(onlyClassicalDown.complete, true, 'an unreachable classical/unknown host does not block completeness');
    assert.equal(allGood.complete, true);

    const better = evaluate([{ id: 'b', status: 'hybrid' }, { id: 'c', status: 'hybrid' }], chans);
    assert.equal(better.ok, true);
    assert.deepEqual(better.drift.map(d => d.id), ['b', 'c'], 'unexpected hybrid is drift to pin');

    assert.throws(() => evaluate([{ id: 'zz', status: 'hybrid' }], chans), /unknown channel/);
    ok('evaluate: regress fails · unmeasured-hybrid incomplete · drift flagged · unknown id throws');
}

// ── 4. Live handshakes against local servers ────────────────────────────────
if (!opensslSupportsPq(clientOpenSsl())) {
    console.log(`  ! Node's OpenSSL ${clientOpenSsl()} < 3.5: handshake gates skipped`);
    const r = await probeChannel({ id: 'x', protocol: 'https', host: '127.0.0.1', port: 1 });
    assert.equal(r.status, STATUS.CLIENT_UNSUPPORTED);
} else {
    const dir = mkdtempSync(join(tmpdir(), 'pq-tls-'));
    try {
        execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
            '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1',
            '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'],
            { stdio: 'ignore' });
        const key = readFileSync(join(dir, 'k.pem'));
        const cert = readFileSync(join(dir, 'c.pem'));
        const trust = { tlsOptions: { ca: cert }, timeoutMs: 4000 };
        const servers = [];
        const listen = (srv) => new Promise(r => srv.listen(0, '127.0.0.1', () => { servers.push(srv); r(srv.address().port); }));

        const httpsServer = (groups) => tls.createServer({ key, cert, ecdhCurve: groups }, s => { s.on('error', () => {}); s.end(); });
        const pgServer = (groups, answer = 'S') => net.createServer(sock => {
            sock.on('error', () => {});
            sock.once('data', () => {
                sock.write(answer);
                if (answer !== 'S') return sock.end();
                const t = new tls.TLSSocket(sock, { isServer: true, key, cert, ecdhCurve: groups });
                t.on('error', () => {}); t.on('secure', () => t.end());
            });
        });

        const HYB = `${PQ_GROUP}:X25519`, CLS = 'X25519:P-256';
        const pHyb = await listen(httpsServer(HYB));
        const pCls = await listen(httpsServer(CLS));
        const qHyb = await listen(pgServer(HYB));
        const qCls = await listen(pgServer(CLS));
        const qNo  = await listen(pgServer(CLS, 'N'));
        const chan = (protocol, port) => ({ id: 't', protocol, host: '127.0.0.1', port });

        let r = await probeChannel(chan('https', pHyb), trust);
        assert.equal(r.status, STATUS.HYBRID, JSON.stringify(r));
        assert.equal(r.protocol, 'TLSv1.3');
        ok('https: hybrid server reads HYBRID');

        r = await probeChannel(chan('https', pCls), trust);
        assert.equal(r.status, STATUS.CLASSICAL, JSON.stringify(r));
        assert.match(r.detail, /refused X25519MLKEM768-only/);
        ok('https: classical server reads CLASSICAL (negative control)');

        r = await probeChannel(chan('postgres', qHyb), trust);
        assert.equal(r.status, STATUS.HYBRID, JSON.stringify(r));
        ok('postgres SSLRequest: hybrid server reads HYBRID');

        r = await probeChannel(chan('postgres', qCls), trust);
        assert.equal(r.status, STATUS.CLASSICAL, JSON.stringify(r));
        ok('postgres SSLRequest: classical server reads CLASSICAL (negative control)');

        r = await probeChannel(chan('postgres', qNo), trust);
        assert.equal(r.status, STATUS.TLS_REFUSED, JSON.stringify(r));
        ok("postgres SSLRequest: 'N' reads TLS-REFUSED");

        // Certificates are verified: without our CA the hybrid server must NOT read hybrid.
        r = await probeChannel(chan('https', pHyb), { timeoutMs: 4000 });
        assert.equal(r.status, STATUS.UNREACHABLE, JSON.stringify(r));
        assert.match(String(r.detail), /CERT|SELF_SIGNED|certificate/i);
        ok('an unverifiable certificate is UNREACHABLE, never measured (an intercepting proxy fails loudly)');

        const closed = await listen(net.createServer());
        servers.pop().close();
        r = await probeChannel(chan('https', closed), trust);
        assert.equal(r.status, STATUS.UNREACHABLE, JSON.stringify(r));
        ok('closed port reads UNREACHABLE');

        r = await probeChannel(chan('https', pHyb), { ...trust, openssl: '3.0.13' });
        assert.equal(r.status, STATUS.CLIENT_UNSUPPORTED);
        ok('OpenSSL < 3.5 reads CLIENT-UNSUPPORTED without connecting');

        r = await probeChannel({ id: 'r2', protocol: 'https', host: '', port: 443 });
        assert.equal(r.status, STATUS.UNREACHABLE);
        assert.match(r.detail, /not configured/);
        ok('a host that is not configured is reported, not probed');

        for (const s of servers) s.close();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

// ── 5. The Vercel route: inventory-only hosts, honest freshness ─────────────
{
    const src = readFileSync(join(ROOT, 'api/security/pq-tls.js'), 'utf8');
    assert.match(src, /channelsFrom\('vercel'\)/, 'route probes only the inventory');
    assert.match(src, /credentials: \{ server: \(\(\{ env, kind \}\) => \(\{ env, kind \}\)\)\(serverKeyInfo\(\)\) \}/,
        'route reports the credential kind and env name, never the key');
    assert.ok(!/searchParams|req\.query|url\.search/.test(src), 'route takes no parameters (no host from a request)');
    assert.match(src, /freshness: reasons\.length \? 'stale'/, 'a regression degrades freshness so status.html shows it');
    assert.match(src, /pq_unmeasured/, 'an unmeasured expected-hybrid channel degrades it too (no green with nothing proven)');
    assert.match(src, /runtime: 'nodejs'/, 'node:tls needs the Node runtime');
    assert.match(src, /typeof res\.setHeader === 'function'/, 'dual-mode default export (the trojans scar)');
    ok('api/security/pq-tls.js: fixed hosts, freshness, Node runtime, dual-mode export');
}

console.log(`\npq-tls: ${passed} checks passed (client OpenSSL ${clientOpenSsl()})`);
