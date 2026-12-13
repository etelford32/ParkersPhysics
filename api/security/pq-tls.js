/**
 * Vercel Node Function: /api/security/pq-tls
 *
 * Measures, FROM OUR OWN FUNCTIONS, whether each channel in
 * js/crypto-inventory.js that carries database data negotiates the hybrid
 * post-quantum key exchange X25519MLKEM768 — the server-to-server hop that a
 * check from the public internet cannot see (POST_QUANTUM_DATABASE_PLAN.md
 * §3 P0). Its sibling scripts/check-pq-tls.mjs measures the public view from
 * a GitHub runner.
 *
 * Takes NO parameters: every host comes from the inventory (R2's from this
 * deployment's own R2_* env), so there is no SSRF surface.
 *
 * Never 5xx. A channel that the inventory expects to be hybrid and that reads
 * classical (`pq_regressed:<id>`) OR could not be measured at all
 * (`pq_unmeasured:<id>`) makes the body `freshness: 'stale'` with `reasons`,
 * so status.html shows it amber instead of scoring a 200 healthy — measured
 * 2026-12-13 from a sandbox with no egress, the first draft of this route
 * answered 'live' with every host unreachable. Unreachable channels the
 * inventory does not expect to be hybrid (the IPv6-only Postgres host) are
 * listed and do not degrade the body. Cached for 6 h at the edge: a
 * handshake per channel per probe is cheap, but nothing here changes faster
 * than a vendor rollout.
 */

import { jsonOk } from '../_lib/responses.js';
import { channelsFrom, evaluate, PQ_GROUP } from '../../js/crypto-inventory.js';
import { probeAll, clientOpenSsl } from '../_lib/pq-tls-probe.js';
import { serverKeyInfo } from '../_lib/supabase-keys.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

const CACHE_TTL = 6 * 3600;

function r2Host() {
    const endpoint = process.env.R2_ENDPOINT
        || (process.env.R2_ACCOUNT_ID ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '');
    try { return endpoint ? new URL(endpoint).hostname : ''; } catch { return ''; }
}

async function handler() {
    const channels = channelsFrom('vercel').map(c =>
        c.hostEnv === 'R2' ? { ...c, host: r2Host() } : c);
    const results = await probeAll(channels, { timeoutMs: 8000 });
    // The R2 host carries the account id: never echo it.
    for (const r of results) if (r.id === 'r2') r.host = r.host ? '<account>.r2.cloudflarestorage.com' : '';
    const verdict = evaluate(results);

    const reasons = [
        ...verdict.failures.map(f => `pq_regressed:${f.id}`),
        ...verdict.unmeasured.map(u => `pq_unmeasured:${u.id}`),
    ];
    const body = {
        freshness: reasons.length ? 'stale' : 'live',
        updated: new Date().toISOString(),
        vantage: 'vercel',
        group: PQ_GROUP,
        client_openssl: clientOpenSsl(),
        node: process.versions.node,
        ok: verdict.ok,
        complete: verdict.complete,
        channels: verdict.rows,
        results,
        drift: verdict.drift.map(d => d.id),
        unreachable: verdict.unreachable.map(u => u.id),
        // Which Supabase credential this deployment's routes use — the env
        // NAME and the KIND only, never the value (P2 item 2). 'secret' means
        // the cut-over to the new keys has happened here; 'legacy-jwt' means
        // the legacy keys cannot be deactivated yet. Informational: it does
        // not change freshness.
        credentials: { server: (({ env, kind }) => ({ env, kind }))(serverKeyInfo()) },
        ...(reasons.length ? { reasons } : {}),
    };
    return jsonOk(body, { maxAge: CACHE_TTL, swr: CACHE_TTL });
}

/**
 * DUAL-MODE ENTRY (see api/trojans/catalog.js): Vercel's Node runtime calls
 * the default export as (req, res) and ignores a returned Response;
 * dev-server.mjs and tests call it with one argument and want the Response.
 */
export default async function entry(req, res) {
    const response = await handler();
    if (res && typeof res.setHeader === 'function' && typeof res.end === 'function') {
        res.statusCode = response.status;
        response.headers.forEach((v, k) => { if (k !== 'content-length') res.setHeader(k, v); });
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
    }
    return response;
}
