#!/usr/bin/env node
/**
 * check-pq-tls.mjs — the public internet's view of our post-quantum posture.
 *
 *   node scripts/check-pq-tls.mjs [--out result.json]
 *
 * Probes every js/crypto-inventory.js channel measurable from 'ci' with
 * api/_lib/pq-tls-probe.js and judges the results with `evaluate`:
 *   exit 0  every expected-hybrid host read hybrid (other unreachable hosts
 *           are reported; drift is reported as good news to pin)
 *   exit 1  an expected-hybrid host read classical — a regression, or a
 *           vendor claim that was never true; either way someone must look
 *   exit 3  an expected-hybrid host could not be measured: nothing was
 *           proven, so the run must not read green
 *   exit 2  this Node's OpenSSL cannot offer X25519MLKEM768 (needs ≥ 3.5):
 *           a broken check, not a result
 *
 * Run it on a GitHub runner (.github/workflows/pq-tls.yml) or any machine
 * with direct network access. NOT from a Claude Code cloud session: its
 * proxy terminates TLS, and the probe verifies certificates, so every host
 * reads unreachable there (by design — it must never measure a proxy).
 */

import { writeFileSync, appendFileSync } from 'node:fs';
import { channelsFrom, evaluate, opensslSupportsPq, PQ_GROUP } from '../js/crypto-inventory.js';
import { probeAll, clientOpenSsl } from '../api/_lib/pq-tls-probe.js';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : null;

const openssl = clientOpenSsl();
if (!opensslSupportsPq(openssl)) {
    console.error(`Node ${process.versions.node} links OpenSSL ${openssl}; ${PQ_GROUP} needs ≥ 3.5. Use Node ≥ 22.20.`);
    process.exit(2);
}

const results = await probeAll(channelsFrom('ci'));
const verdict = evaluate(results);

const lines = [
    `## Post-quantum TLS check (${PQ_GROUP}) — vantage: GitHub runner`,
    '',
    `Node ${process.versions.node} · OpenSSL ${openssl} · ${new Date().toISOString()}`,
    '',
    '| Channel | Expect | Measured | Verdict | Detail |',
    '|---|---|---|---|---|',
    ...verdict.rows.map(r => `| ${r.label} | ${r.expect} | ${r.status} | ${r.verdict} | ${String(r.detail ?? '').replace(/\|/g, '/')} |`),
    '',
];
if (verdict.failures.length) lines.push(`**REGRESSED:** ${verdict.failures.map(f => f.id).join(', ')} — expected hybrid, read classical.`);
if (verdict.drift.length) lines.push(`**Drift (better than recorded):** ${verdict.drift.map(d => d.id).join(', ')} — update js/crypto-inventory.js.`);
if (verdict.unmeasured.length) lines.push(`**Not measured (expected hybrid):** ${verdict.unmeasured.map(u => `${u.id} (${u.detail})`).join(', ')} — this run proves nothing for them.`);
if (verdict.unreachable.length) lines.push(`Not measured from here: ${verdict.unreachable.map(u => u.id).join(', ')}.`);

const text = lines.join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
if (outPath) {
    writeFileSync(outPath, JSON.stringify({
        vantage: 'ci', checked_at: new Date().toISOString(),
        node: process.versions.node, openssl, ok: verdict.ok, complete: verdict.complete,
        rows: verdict.rows, results,
    }, null, 2) + '\n');
}
process.exit(!verdict.ok ? 1 : !verdict.complete ? 3 : 0);
