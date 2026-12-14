/**
 * crypto-inventory.js — the ONE list of where this product's data crosses a
 * network, and what key exchange each channel is EXPECTED to negotiate.
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE (no I/O, no DOM, no node:* imports): the probe lives in
 * api/_lib/pq-tls-probe.js, the GitHub check in scripts/check-pq-tls.mjs,
 * the Vercel check in api/security/pq-tls.js, the gate in tests/pq-tls.mjs.
 * Plan: POST_QUANTUM_DATABASE_PLAN.md.
 *
 * WHY KEY EXCHANGE AND NOT SIGNATURES. A quantum computer breaks public-key
 * cryptography. A recorded TLS session whose key exchange was classical
 * (X25519 / P-256) can be decrypted later ("harvest now, decrypt later"), so
 * every channel that carries database data must negotiate the HYBRID group
 * X25519MLKEM768. A forged signature only matters once such a computer
 * exists, so signatures are tracked here (AT_REST / SIGNATURES) but not
 * probed.
 *
 * WHAT `expect` MEANS.
 *   'hybrid'    a vendor says this host negotiates X25519MLKEM768. If the
 *               probe ever reads it classical, the check FAILS — either the
 *               claim was wrong or it regressed; either way someone must look.
 *   'classical' known not to (e.g. Postgres 17 cannot). Reading hybrid here is
 *               DRIFT, good news that the inventory must be updated to pin.
 *   'unknown'   not claimed by anyone we can cite; reported, never failed.
 * 'unreachable' (a network failure) is NEVER a pass: a dead host does not
 * tell us its key exchange. For an expected-'hybrid' channel it makes the
 * result INCOMPLETE (`complete: false`, listed in `unmeasured`) — otherwise a
 * vantage with no network at all would read green, the dead-feed trap. For
 * 'classical' / 'unknown' channels it is only reported.
 *
 * `from` lists where a channel can be measured: 'ci' (a GitHub runner, the
 * public internet's view) and/or 'vercel' (our own functions, i.e. the
 * server-to-server hop). R2 is 'vercel' only because its host carries the
 * account id, which lives in a secret.
 */

export const PQ_GROUP = 'X25519MLKEM768';

/** Probe outcomes. Order is irrelevant; spelling is the contract. */
export const STATUS = Object.freeze({
    HYBRID:      'hybrid',       // a handshake offering ONLY X25519MLKEM768 succeeded
    CLASSICAL:   'classical',    // that handshake was refused, a default one succeeded
    TLS_REFUSED: 'tls-refused',  // Postgres answered 'N' to SSLRequest: no TLS at all
    UNREACHABLE: 'unreachable',  // DNS / TCP / timeout: says nothing about crypto
    CLIENT_UNSUPPORTED: 'client-unsupported', // our OpenSSL < 3.5 cannot offer the group
});

export const CHANNELS = [
    { id: 'site',            label: 'Browser → parkersphysics.com (Vercel)',
      protocol: 'https', host: 'parkersphysics.com', port: 443,
      expect: 'hybrid', from: ['ci'],
      carries: 'every page and /api/* response; sign-in redirects',
      basis: 'Vercel: X25519MLKEM768 on by default since 2025-11-07' },

    { id: 'supabase-api',    label: 'Browser / functions → Supabase Data API + Auth',
      protocol: 'https', host: 'aijsboodkivnhzfstvdq.supabase.co', port: 443,
      expect: 'hybrid', from: ['ci', 'vercel'],
      carries: 'all database reads/writes from supabase-js and api/*; JWTs; passwords at sign-in',
      basis: 'Supabase blog (Dec 2026): hybrid by default on project APIs over TLS 1.3' },

    { id: 'supabase-postgres', label: 'Direct Postgres (db host, port 5432)',
      protocol: 'postgres', host: 'db.aijsboodkivnhzfstvdq.supabase.co', port: 5432,
      expect: 'classical', from: ['ci', 'vercel'],
      carries: 'Supabase dashboard / management API sessions only — no code in this repo connects here',
      basis: 'measured 2026-12-13: PG 17.6, ssl_ecdh_curve=prime256v1; hybrid needs PG 18 ssl_groups. '
           + 'The db host is IPv6-only on newer projects, so IPv4-only probes read unreachable' },

    { id: 'r2',              label: 'Functions → Cloudflare R2 (archive)',
      protocol: 'https', hostEnv: 'R2', port: 443,
      expect: 'hybrid', from: ['vercel'],
      carries: 'weather-frame and sw_geomag day archives (database offload)',
      basis: 'Cloudflare: hybrid PQ key exchange on its edge' },

    { id: 'stripe-api',      label: 'Functions → Stripe API',
      protocol: 'https', host: 'api.stripe.com', port: 443,
      expect: 'unknown', from: ['ci', 'vercel'],
      carries: 'customer and subscription ids' },

    { id: 'resend-api',      label: 'Functions → Resend API',
      protocol: 'https', host: 'api.resend.com', port: 443,
      expect: 'unknown', from: ['ci', 'vercel'],
      carries: 'recipient emails, alert contents' },
];

/** Cryptography that is NOT a network handshake — the rest of the inventory.
 *  Symmetric / hash constructions are not broken by Shor's algorithm. */
export const AT_REST = [
    { item: 'User passwords',            algo: 'bcrypt ($2a$)',          pq: true,  where: 'auth.users (Supabase Auth)' },
    { item: 'Postgres role passwords',   algo: 'SCRAM-SHA-256',          pq: true,  where: 'password_encryption; 0 md5 roles (2026-12-13)' },
    { item: 'Auth-failure email hashes', algo: 'HMAC-SHA-256 + pepper',  pq: true,  where: 'api/auth/log-failure.js' },
    { item: 'Webhook verification',      algo: 'HMAC-SHA-256',           pq: true,  where: 'api/stripe/webhook.js, api/subscribe/resend-webhook.js' },
    { item: 'R2 request signing',        algo: 'SigV4 (HMAC-SHA-256)',   pq: true,  where: 'api/_lib/r2-client.js' },
    { item: 'Personal API keys',         algo: 'SHA-256 of 256-bit secret', pq: true, where: 'supabase-api-keys-migration.sql (not applied)' },
    { item: 'Disk / object storage',     algo: 'AES-256 (vendor-managed)', pq: true, where: 'Supabase, Cloudflare R2' },
];

export const SIGNATURES = [
    { item: 'Supabase JWT (legacy anon + sessions)', algo: 'HS256 (HMAC)', pq: true,
      note: 'symmetric, so not broken by Shor; asymmetric ES256/RS256 keys would be' },
    { item: 'TLS certificates', algo: 'ECDSA / RSA (vendor CAs)', pq: false,
      note: 'not harvest-now exposure; rolls to ML-DSA as CAs and browsers adopt it' },
];

/** Channels measurable from a given vantage ('ci' | 'vercel'). */
export function channelsFrom(vantage) {
    return CHANNELS.filter(c => c.from.includes(vantage));
}

/** Is an OpenSSL version string (e.g. "3.5.9", "3.0.13+quic") ≥ 3.5? */
export function opensslSupportsPq(version) {
    const m = /^(\d+)\.(\d+)/.exec(String(version ?? ''));
    if (!m) return false;
    const major = Number(m[1]), minor = Number(m[2]);
    return major > 3 || (major === 3 && minor >= 5);
}

/**
 * Judge probe results against the inventory.
 * @param {Array<{id:string,status:string}>} results
 * @returns {{ ok:boolean, complete:boolean, failures:object[], drift:object[],
 *             unreachable:object[], unmeasured:object[], rows:object[] }}
 *   failures    expected hybrid, read classical / tls-refused  → ok = false
 *   unmeasured  expected hybrid, could not be measured          → complete = false
 *   drift       expected classical/unknown, read hybrid         → update the inventory
 *   unreachable every channel that could not be measured        → reported
 */
export function evaluate(results, channels = CHANNELS) {
    const byId = new Map(channels.map(c => [c.id, c]));
    const rows = [], failures = [], drift = [], unreachable = [], unmeasured = [];
    for (const r of results) {
        const ch = byId.get(r.id);
        if (!ch) throw new Error(`evaluate: result for unknown channel "${r.id}"`);
        let verdict;
        if (r.status === STATUS.UNREACHABLE || r.status === STATUS.CLIENT_UNSUPPORTED) {
            verdict = 'not-measured';
            unreachable.push(r);
            if (ch.expect === 'hybrid') unmeasured.push({ ...r, expect: ch.expect });
        } else if (ch.expect === 'hybrid') {
            verdict = r.status === STATUS.HYBRID ? 'as-expected' : 'REGRESSED';
            if (verdict === 'REGRESSED') failures.push({ ...r, expect: ch.expect });
        } else if (r.status === STATUS.HYBRID) {
            verdict = 'drift-better';
            drift.push({ ...r, expect: ch.expect });
        } else {
            verdict = ch.expect === 'classical' ? 'as-expected' : 'measured';
        }
        rows.push({ id: r.id, label: ch.label, expect: ch.expect, status: r.status, verdict, detail: r.detail ?? null });
    }
    return { ok: failures.length === 0, complete: unmeasured.length === 0,
             failures, drift, unreachable, unmeasured, rows };
}
