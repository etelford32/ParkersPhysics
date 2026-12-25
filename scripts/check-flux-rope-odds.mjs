#!/usr/bin/env node
// scripts/check-flux-rope-odds.mjs — is the Solar Flux Rope Simulator's daily
// odds lock running on a deployment?
//
// Fetches /api/flux-rope/odds-skill and applies checkOddsPayload
// (js/flux-rope-page-odds.js, node-gated by tests/flux-rope-page-odds.mjs):
// the 06:50 UT cron must have locked within 26 h and all three probabilities
// (CMEs in flight · eruptions not yet seen · the headline) must be on record.
// A QUIET SUN PASSES; a lock that did not happen does not.
//
//   node scripts/check-flux-rope-odds.mjs [--base https://www.parkersphysics.com]
//
// Run daily by .github/workflows/cme-ledger-daily.yml (07:40 UT), beside the
// CME ledger probe. Exit 1 on any problem, 2 when the route is unreachable.

import { checkOddsPayload } from '../js/flux-rope-page-odds.js';

const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const base = arg('--base', process.env.CME_LEDGER_BASE || 'https://www.parkersphysics.com').replace(/\/$/, '');
const url = `${base}/api/flux-rope/odds-skill?probe=${Date.now()}`;   // past the 10-min CDN cache

let payload;
try {
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'parkersphysics-ledger-probe' },
        signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    payload = await res.json();
} catch (e) {
    console.error(`flux-rope-odds probe: ${url} unreachable — ${e?.message ?? e}`);
    process.exit(2);
}

const d = payload?.data ?? {};
const pct = (v) => (Number.isFinite(v) ? `${(100 * v).toFixed(1)} %` : '—');
console.log(`newest lock  ${d.updated ?? '—'}  (${d.age_h ?? '?'} h ago)   freshness ${payload?.freshness ?? '—'}`);
for (const [kind, r] of Object.entries(d.latest ?? {})) {
    console.log(`  ${kind.padEnd(10)} ${r ? `${r.issue_day}  P(hit) ${pct(r.p_hit)}  P(Bz<-10) ${pct(r.p10)}${r.basis ? `  [${r.basis}]` : ''}` : 'never locked'}`);
}
for (const [kind, m] of Object.entries(d.score?.models ?? {})) {
    console.log(`  score ${kind.padEnd(10)} resolved ${m.resolved ?? 0}  pending ${m.pending ?? 0}  verdict ${m.hit?.verdict ?? '—'}`);
}

const problems = checkOddsPayload(payload, Date.now());
if (problems.length) {
    for (const p of problems) console.error(`::error title=Flux-rope odds not locked::${p}`);
    process.exit(1);
}
console.log('flux-rope-odds probe: the daily lock is current');
