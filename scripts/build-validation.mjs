#!/usr/bin/env node
/**
 * build-validation.mjs — the validation record: measure, then render
 * ═══════════════════════════════════════════════════════════════════
 *   node scripts/build-validation.mjs --measure
 *        RUNS every gate js/validation-receipts.js names (≈ 4 min, 4 at a time), reads each
 *        receipt's numbers from the gate's own output or the data file it pins, counts the
 *        test suite, and writes data/validation/record.json. Then renders the page.
 *        A read that matches nothing fails the run (exit 1) — no number is ever invented.
 *   node scripts/build-validation.mjs
 *        Renders validation.html's VD:* regions from the committed record (fast).
 *   node scripts/build-validation.mjs --check
 *        Fails if the page is not what the record renders (CI, fast).
 *   node scripts/build-validation.mjs --verify
 *        Measures into memory and fails if any VALUE differs from the committed record,
 *        or any gate fails (CI on a schedule: a moved number must be re-baked on purpose).
 *
 * The suite counts and the date live in the record, not computed at render time, so
 * adding a test anywhere does not make the page "stale" — re-measuring does that.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { RECEIPTS, BEHIND, gatesOf, extract } from '../js/validation-receipts.js';
import { renderPage } from '../js/validation-page.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RECORD = join(ROOT, 'data/validation/record.json');
const PAGE = join(ROOT, 'validation.html');
const ALL = [...RECEIPTS, ...BEHIND];
const args = new Set(process.argv.slice(2));

function runGate(gate) {
    return new Promise((resolve) => {
        const t0 = Date.now();
        const p = spawn(process.execPath, [join('tests', `${gate}.mjs`)], { cwd: ROOT, env: { ...process.env, NO_COLOR: '1' } });
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { out += d; });
        p.on('close', (code) => resolve({ gate, ok: code === 0, seconds: (Date.now() - t0) / 1000, out }));
    });
}

async function pool(items, n, fn) {
    const res = []; let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]); } }));
    return res;
}

function suiteCounts() {
    const ls = (d) => readdirSync(join(ROOT, d));
    return {
        nodeTests: ls('tests').filter((f) => f.endsWith('.mjs')).length,
        browserSpecs: ls('tests').filter((f) => f.endsWith('.spec.js')).length,
        workflows: ls('.github/workflows').filter((f) => /\.ya?ml$/.test(f)).length,
        kernels: ls('.').filter((d) => d.startsWith('rust-') && existsSync(join(ROOT, d, 'Cargo.toml'))).length,
    };
}

async function measure() {
    const gates = gatesOf();
    const t0 = Date.now();
    const runs = await pool(gates, Number(process.env.VD_JOBS || 4), async (g) => {
        const r = await runGate(g);
        console.log(`  ${r.ok ? 'pass' : 'FAIL'}  ${g}  ${r.seconds.toFixed(1)} s`);
        return r;
    });
    const byGate = Object.fromEntries(runs.map((r) => [r.gate, r]));
    const rec = {
        schema: 1,
        what: 'The Parkers Physics validation record: every number on validation.html, measured by running the tests that pin it. Written by scripts/build-validation.mjs --measure — never hand-edit.',
        measuredAt: new Date().toISOString(),
        commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim(),
        node: process.versions.node,
        // Uncommitted changes to anything a gate reads make "at commit X" untrue — say so.
        dirty: execFileSync('git', ['status', '--porcelain', '--', 'tests', 'js', 'data', 'scripts', ':!data/validation', ':!scripts/build-validation.mjs'], { cwd: ROOT }).toString().trim() !== '',
        totalSeconds: Math.round((Date.now() - t0) / 1000),
        suite: suiteCounts(),
        gates: Object.fromEntries(runs.map((r) => [r.gate, { ok: r.ok, seconds: Math.round(r.seconds * 10) / 10 }])),
        receipts: {},
        charts: {},
    };
    const errors = [];
    for (const r of ALL) {
        try {
            let values;
            if (r.data) values = r.data.values(JSON.parse(readFileSync(join(ROOT, r.data.file), 'utf8')));
            else values = extract(r, byGate[r.gate].out);
            rec.receipts[r.id] = { gate: r.gate, values };
            if (r.chart) rec.charts[r.id] = r.chart(JSON.parse(readFileSync(join(ROOT, r.data.file), 'utf8')));
        } catch (e) { errors.push(e.message); }
    }
    for (const r of runs) if (!r.ok) errors.push(`gate ${r.gate} FAILED:\n${r.out.split('\n').slice(-12).join('\n')}`);
    return { rec, errors };
}

const stable = (rec) => JSON.stringify({ receipts: rec.receipts, charts: rec.charts, gates: Object.fromEntries(Object.entries(rec.gates).map(([k, g]) => [k, g.ok])) });

if (args.has('--measure') || args.has('--verify')) {
    const { rec, errors } = await measure();
    if (errors.length) { console.error('\n✗ ' + errors.join('\n✗ ')); process.exit(1); }
    if (args.has('--verify')) {
        const old = JSON.parse(readFileSync(RECORD, 'utf8'));
        if (stable(old) !== stable(rec)) {
            for (const id of Object.keys(rec.receipts)) {
                const a = JSON.stringify(old.receipts[id]?.values), b = JSON.stringify(rec.receipts[id].values);
                if (a !== b) console.error(`  moved: ${id}\n    record ${a}\n    now    ${b}`);
            }
            console.error('\n✗ a measured number differs from data/validation/record.json — if the change is intended, run node scripts/build-validation.mjs --measure and commit the record + page.');
            process.exit(1);
        }
        console.log(`✅ validation record reproduced: ${Object.keys(rec.receipts).length} receipts, ${Object.keys(rec.gates).length} gates, same values.`);
        process.exit(0);
    }
    mkdirSync(dirname(RECORD), { recursive: true });
    writeFileSync(RECORD, JSON.stringify(rec, null, 1) + '\n');
    console.log(`wrote data/validation/record.json (${Object.keys(rec.receipts).length} receipts, ${rec.totalSeconds} s)`);
}

const rec = JSON.parse(readFileSync(RECORD, 'utf8'));
const missing = ALL.filter((r) => !rec.receipts[r.id]).map((r) => r.id);
if (missing.length) { console.error(`✗ the record has no values for: ${missing.join(', ')} — run --measure`); process.exit(1); }
const html = readFileSync(PAGE, 'utf8');
const next = renderPage(html, rec);
if (args.has('--check')) {
    if (next !== html) { console.error('✗ validation.html is not what data/validation/record.json renders — run node scripts/build-validation.mjs'); process.exit(1); }
    console.log(`✅ validation.html in sync with the record (${Object.keys(rec.receipts).length} receipts, measured ${rec.measuredAt.slice(0, 10)} at ${rec.commit}).`);
} else if (next !== html) {
    writeFileSync(PAGE, next);
    console.log('wrote validation.html');
} else console.log('validation.html already up to date');
