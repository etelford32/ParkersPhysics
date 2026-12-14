/**
 * api/_lib/supabase-keys.js — the ONE place a server route picks its
 * Supabase credential and decides how to send it (PURE: env in, strings out).
 *
 * POST_QUANTUM_DATABASE_PLAN.md P2 item 2. Supabase has two generations of
 * API key, and they are sent DIFFERENTLY:
 *
 *   legacy  anon / service_role    HS256 JWTs (eyJ…)   apikey + Authorization: Bearer
 *   new     sb_publishable_… / sb_secret_…  opaque      apikey ONLY
 *
 * Supabase's docs ("Migrating to publishable and secret API keys", Known
 * limitations; read 2026-12-13): "You can't send a publishable or secret key
 * in the Authorization: Bearer … header. Send it on the apikey header
 * instead." — the gateway fills Authorization itself from the apikey. Every
 * route here used to send `Authorization: Bearer ${SUPABASE_KEY}`, which is
 * right for the legacy JWT and wrong for a secret key, so simply putting an
 * sb_secret_ key into the env would have broken ~50 routes. `bearerFor` is
 * the fix: a JWT (or anything we cannot classify — the old behaviour) keeps
 * its Bearer header; an sb_ key gets none.
 *
 * WHICH KEY: a real `sb_secret_…` in SUPABASE_SECRET_KEY wins; otherwise the
 * old order (SUPABASE_SERVICE_KEY, then SUPABASE_SECRET_KEY). So today's
 * deployment is unchanged, and the cut-over is one Vercel env change with no
 * deploy: set SUPABASE_SECRET_KEY to the project's secret key. After that,
 * remove SUPABASE_SERVICE_KEY and deactivate the legacy keys in the Supabase
 * dashboard (owner action; reversible there).
 *
 * Never log or return a key's VALUE — `serverKeyInfo` reports the env NAME
 * and the KIND only (the /api/security/pq-tls route prints it).
 */

export const SERVER_KEY_ENVS = Object.freeze(['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY']);

/** 'missing' | 'secret' | 'publishable' | 'legacy-jwt' | 'unknown' */
export function keyKind(key) {
    if (typeof key !== 'string' || key.length === 0) return 'missing';
    if (key.startsWith('sb_secret_'))      return 'secret';
    if (key.startsWith('sb_publishable_')) return 'publishable';
    if (/^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(key)) return 'legacy-jwt';
    return 'unknown';
}

/** The server credential and the env var it came from. */
export function serverKeyInfo(env = process.env) {
    const secret  = env.SUPABASE_SECRET_KEY  || '';
    const service = env.SUPABASE_SERVICE_KEY || '';
    if (keyKind(secret) === 'secret') return { key: secret, env: 'SUPABASE_SECRET_KEY', kind: 'secret' };
    if (service) return { key: service, env: 'SUPABASE_SERVICE_KEY', kind: keyKind(service) };
    if (secret)  return { key: secret,  env: 'SUPABASE_SECRET_KEY',  kind: keyKind(secret) };
    return { key: '', env: null, kind: 'missing' };
}

/** The server credential's value ('' when none). */
export function serverKey(env = process.env) {
    return serverKeyInfo(env).key;
}

/**
 * The Authorization header to send WITH `apikey: key`, as an object to
 * spread into a headers literal: `{ apikey: K, ...bearerFor(K) }`.
 * New sb_ keys → {} (apikey only); a JWT or unclassified value → Bearer.
 */
export function bearerFor(key) {
    const kind = keyKind(key);
    if (kind === 'secret' || kind === 'publishable' || kind === 'missing') return {};
    return { Authorization: `Bearer ${key}` };
}

/** `{ apikey, [Authorization] }` for a key. */
export function keyHeaders(key) {
    return { apikey: key, ...bearerFor(key) };
}
