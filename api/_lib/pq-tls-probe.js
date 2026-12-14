/**
 * pq-tls-probe.js — does a host negotiate the hybrid post-quantum group?
 * ═══════════════════════════════════════════════════════════════════════════
 * The method, measured 2026-12-13 on Node 22.23.5 / OpenSSL 3.5.9 against
 * local servers (tests/pq-tls.mjs keeps both cases as its gate):
 *
 *   1. Offer ONLY X25519MLKEM768 (`ecdhCurve`). A server that supports it
 *      completes the handshake; one that does not answers with a handshake
 *      alert — it cannot HelloRetry onto a group we never offered.
 *   2. If (1) failed for ANY reason, repeat with Node's default groups. If
 *      that succeeds the host is reachable and CLASSICAL; if it also fails the
 *      host is UNREACHABLE and the default attempt's error is the detail.
 *
 * Why not read the negotiated group back: Node 22's
 * `socket.getEphemeralKeyInfo()` returns `{}` for the hybrid group (it names
 * only classical ECDH groups), so a read-back cannot positively say "hybrid".
 * Step 1 can.
 *
 * Certificates are VERIFIED (rejectUnauthorized) — a probe through an
 * intercepting proxy must fail loudly, not measure the proxy. That is also
 * why this cannot be run from a Claude Code cloud session (its proxy
 * terminates TLS); it runs on GitHub runners and on Vercel.
 *
 * Postgres speaks TLS only after an SSLRequest (8 bytes: length 8, code
 * 80877103); the server answers 'S' (go ahead) or 'N' (no TLS).
 *
 * No host here comes from a request: callers pass entries of
 * js/crypto-inventory.js CHANNELS only.
 */

import tls from 'node:tls';
import net from 'node:net';
import { PQ_GROUP, STATUS, opensslSupportsPq } from '../../js/crypto-inventory.js';

const DEFAULT_TIMEOUT_MS = 8000;
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]); // 80877103

export function clientOpenSsl() {
    return process.versions.openssl || '';
}

/** Open a TCP socket and perform Postgres's SSLRequest. Resolves the socket
 *  ready for TLS, or rejects with code 'PG_TLS_REFUSED' on 'N'. */
function postgresUpgrade(host, port, timeoutMs) {
    return new Promise((resolve, reject) => {
        const sock = net.connect({ host, port });
        const fail = (err) => { sock.destroy(); reject(err); };
        sock.setTimeout(timeoutMs, () => fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
        sock.once('error', fail);
        sock.once('connect', () => sock.write(SSL_REQUEST));
        sock.once('data', (buf) => {
            sock.setTimeout(0);
            sock.removeListener('error', fail);
            const answer = String.fromCharCode(buf[0]);
            if (answer === 'S' && buf.length === 1) return resolve(sock);
            fail(Object.assign(new Error(`SSLRequest answered '${answer}'`),
                { code: answer === 'N' ? 'PG_TLS_REFUSED' : 'PG_BAD_ANSWER' }));
        });
    });
}

/** One TLS handshake. `groups` null = Node's defaults. Resolves
 *  { ok, protocol, error } — never rejects. */
async function handshake(channel, groups, opts) {
    const { host, port } = channel;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let socket = null;
    if (channel.protocol === 'postgres') {
        try { socket = await postgresUpgrade(host, port, timeoutMs); }
        catch (err) { return { ok: false, error: err.code || err.message, pgRefused: err.code === 'PG_TLS_REFUSED' }; }
    }
    return new Promise((resolve) => {
        const options = {
            host, port, servername: net.isIP(host) ? undefined : host,
            minVersion: 'TLSv1.2', rejectUnauthorized: true,
            ...(socket ? { socket } : {}),
            ...(groups ? { ecdhCurve: groups } : {}),
            ...(opts.tlsOptions || {}),
        };
        let done = false;
        const finish = (r) => { if (done) return; done = true; clearTimeout(timer); try { conn.destroy(); } catch {} resolve(r); };
        const conn = tls.connect(options, () => finish({ ok: true, protocol: conn.getProtocol() }));
        conn.once('error', (err) => finish({ ok: false, error: err.code || err.message }));
        const timer = setTimeout(() => finish({ ok: false, error: 'ETIMEDOUT' }), timeoutMs);
    });
}

/**
 * Probe one inventory channel.
 * @param {{id:string, protocol:'https'|'postgres', host:string, port:number}} channel
 * @param {{timeoutMs?:number, tlsOptions?:object, openssl?:string}} [opts]
 * @returns {Promise<{id:string, host:string, status:string, protocol?:string, detail?:string, ms:number}>}
 */
export async function probeChannel(channel, opts = {}) {
    const t0 = Date.now();
    const base = { id: channel.id, host: channel.host };
    if (!channel.host) {
        return { ...base, status: STATUS.UNREACHABLE, detail: 'host not configured on this deployment', ms: 0 };
    }
    if (!opensslSupportsPq(opts.openssl ?? clientOpenSsl())) {
        return { ...base, status: STATUS.CLIENT_UNSUPPORTED,
            detail: `client OpenSSL ${opts.openssl ?? clientOpenSsl()} < 3.5 cannot offer ${PQ_GROUP}`, ms: 0 };
    }
    const pq = await handshake(channel, PQ_GROUP, opts);
    if (pq.ok) return { ...base, status: STATUS.HYBRID, protocol: pq.protocol, ms: Date.now() - t0 };
    if (pq.pgRefused) return { ...base, status: STATUS.TLS_REFUSED, detail: 'server answered N to SSLRequest', ms: Date.now() - t0 };

    const dflt = await handshake(channel, null, opts);
    if (dflt.ok) {
        return { ...base, status: STATUS.CLASSICAL, protocol: dflt.protocol,
            detail: `refused ${PQ_GROUP}-only offer (${pq.error})`, ms: Date.now() - t0 };
    }
    if (dflt.pgRefused) return { ...base, status: STATUS.TLS_REFUSED, detail: 'server answered N to SSLRequest', ms: Date.now() - t0 };
    return { ...base, status: STATUS.UNREACHABLE, detail: dflt.error, ms: Date.now() - t0 };
}

/** Probe several channels concurrently (the inventory is small). */
export async function probeAll(channels, opts = {}) {
    return Promise.all(channels.map(c => probeChannel(c, opts)));
}
