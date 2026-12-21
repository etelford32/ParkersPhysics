#!/usr/bin/env node
// scripts/ci-local.mjs — run the repo's CI gates LOCALLY, for the files you changed.
//
// WHY: CI is kept ultra light (owner decision 2026-12-21: "do all of the testing on
// our end, locally"). The heavy gates — Playwright, cross-browser, real devices,
// Docker — are manual-only on GitHub now, so they have to be easy to run here.
//
// THE WORKFLOWS ARE THE ONE SOURCE OF TRUTH. This script reads .github/workflows/*.yml
// — each workflow's `paths:` filter says which files it guards, each job's `run:`
// steps say what to run — so there is no second list to drift. Add a gate to a
// workflow and it is run here too.
//
// What it skips (and prints): install steps (npm ci, pip install, playwright install,
// apt-get, cargo install, rustup) — install once yourself; steps that read GitHub
// expressions (${{ … }}) or secrets; steps with an `if:`; scheduled / manual-only
// workflows that guard no paths (production probes, ingests, refreshes).
// Browser jobs (any step calling `playwright test`) run only with --browser.
//
// Usage:
//   node scripts/ci-local.mjs                 # gates for files changed vs origin/main (+ working tree)
//   node scripts/ci-local.mjs --browser       # … including Playwright jobs
//   node scripts/ci-local.mjs --all           # every path-filtered workflow
//   node scripts/ci-local.mjs --wf sun-kernels,bz-kernels
//   node scripts/ci-local.mjs --list          # show what would run, run nothing
//   node scripts/ci-local.mjs --base <ref>    # compare against another ref
//   node scripts/ci-local.mjs --keep-going    # run everything, report all failures
//   node scripts/ci-local.mjs --install       # also run the jobs' install steps (pip, npm ci, …)
//
// Exit code: 0 all passed (or nothing to run), 1 a gate failed, 2 usage/parse error.

import { readFileSync, readdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execSync, spawnSync } from 'node:child_process';
import { join, basename } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const WF_DIR = join(ROOT, '.github/workflows');

// ── A small YAML subset reader ────────────────────────────────────────────────
// Enough for GitHub workflow files: block mappings, block sequences (of scalars or
// mappings), `|` / `>` block scalars, quoted scalars, flow sequences [a, b], and
// comments. Gated against PyYAML on every workflow in the repo by
// tests/ci-local.mjs — if a workflow uses something this cannot read, that test fails.
export function parseYaml(text) {
    const lines = text.replace(/\t/g, '    ').split('\n');
    let i = 0;
    const indentOf = (l) => l.length - l.trimStart().length;
    const isBlank = (l) => /^\s*(#.*)?$/.test(l);
    const skipBlank = () => { while (i < lines.length && isBlank(lines[i])) i++; };

    function stripComment(s) {
        let q = null;
        for (let k = 0; k < s.length; k++) {
            const c = s[k];
            if (q) { if (c === q) q = null; continue; }
            if (c === '"' || c === "'") { if (k === 0 || /\s/.test(s[k - 1]) || s[k - 1] === ':' || s[k-1] === '[' || s[k-1] === ',') q = c; continue; }
            if (c === '#' && (k === 0 || /\s/.test(s[k - 1]))) return s.slice(0, k).trimEnd();
        }
        return s.trimEnd();
    }
    function scalar(raw) {
        const s = raw.trim();
        if (s === '' || s === '~' || s === 'null') return null;
        if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) return JSON.parse(s);
        if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
        if (s.startsWith('[') && s.endsWith(']')) {
            const inner = s.slice(1, -1).trim();
            if (!inner) return [];
            const out = []; let cur = ''; let q = null;
            for (const c of inner) {
                if (q) { cur += c; if (c === q) q = null; continue; }
                if (c === '"' || c === "'") { q = c; cur += c; continue; }
                if (c === ',') { out.push(scalar(cur)); cur = ''; continue; }
                cur += c;
            }
            out.push(scalar(cur));
            return out;
        }
        if (s.startsWith('{') && s.endsWith('}')) {
            const o = {};
            for (const part of s.slice(1, -1).split(',')) {
                if (!part.trim()) continue;
                const m = part.match(/^\s*([^:]+?)\s*:\s*(.*)$/);
                if (m) o[scalar(m[1])] = scalar(m[2]);
            }
            return o;
        }
        if (s === 'true') return true;
        if (s === 'false') return false;
        if (/^-?\d+$/.test(s)) return Number(s);
        if (/^-?\d+\.\d+$/.test(s)) return Number(s);
        return s;
    }
    function blockScalar(style, parentIndent) {
        const keepNL = style[0] === '|';
        const chomp = style.includes('-') ? 'strip' : style.includes('+') ? 'keep' : 'clip';
        const body = [];
        let ind = null;
        while (i < lines.length) {
            const l = lines[i];
            if (l.trim() === '') { body.push(''); i++; continue; }
            const n = indentOf(l);
            if (n <= parentIndent) break;
            if (ind === null) ind = n;
            if (n < ind) break;
            body.push(l.slice(ind)); i++;
        }
        while (body.length && body[body.length - 1] === '' && chomp !== 'keep') body.pop();
        let out;
        if (keepNL) out = body.join('\n');
        else {
            out = '';
            for (let k = 0; k < body.length; k++) {
                const b = body[k];
                if (k === 0) { out = b; continue; }
                const prev = body[k - 1];
                if (b === '' ) { out += '\n'; continue; }
                if (/^\s/.test(b) || /^\s/.test(prev)) out += '\n' + b;
                else out += (prev === '' ? '' : ' ') + b;
            }
        }
        if (chomp === 'strip') return out;
        return body.length ? out + '\n' : '';
    }
    function parseValueAfterKey(rest, keyIndent) {
        const v = stripComment(rest).trim();
        if (/^[|>][-+]?$/.test(v)) { i++; return blockScalar(v, keyIndent); }
        if (v !== '') { i++; return scalar(v); }
        i++; skipBlank();
        if (i >= lines.length) return null;
        const n = indentOf(lines[i]);
        if (lines[i].trimStart().startsWith('- ') || lines[i].trim() === '-') {
            if (n >= keyIndent) return parseBlock(n);
            return null;
        }
        if (n > keyIndent) return parseBlock(n);
        return null;
    }
    function parseMapping(ind, firstLineOverride) {
        const obj = {};
        let first = true;
        while (true) {
            skipBlank();
            if (i >= lines.length) break;
            let l = lines[i];
            let n = indentOf(l);
            if (first && firstLineOverride != null) { l = firstLineOverride; n = ind; }
            else if (n !== ind) break;
            first = false;
            const t = l.slice(n);
            if (t.startsWith('- ')) break;
            const m = t.match(/^("[^"]*"|'[^']*'|[^:#][^:]*?)\s*:(\s+|$)(.*)$/);
            if (!m) throw new Error(`yaml: cannot read line ${i + 1}: ${l}`);
            const key = scalar(m[1]);
            obj[key] = parseValueAfterKey(m[3], ind);
        }
        return obj;
    }
    function parseSequence(ind) {
        const arr = [];
        while (true) {
            skipBlank();
            if (i >= lines.length) break;
            const l = lines[i];
            const n = indentOf(l);
            if (n !== ind || !(l.slice(n).startsWith('- ') || l.slice(n) === '-')) break;
            const after = l.slice(n + 1);
            const content = after.replace(/^\s+/, '');
            const itemIndent = n + 1 + (after.length - content.length);
            const c = stripComment(content);
            if (c === '') { i++; skipBlank(); arr.push(i < lines.length && indentOf(lines[i]) > n ? parseBlock(indentOf(lines[i])) : null); continue; }
            if (/^("[^"]*"|'[^']*'|[^:#'"\[{][^:]*?)\s*:(\s+|$)/.test(c)) {
                // a mapping that starts on the dash line
                const fake = ' '.repeat(itemIndent) + content;
                arr.push(parseMapping(itemIndent, fake));
            } else if (/^[|>][-+]?$/.test(c)) {
                i++; arr.push(blockScalar(c, n));
            } else { i++; arr.push(scalar(c)); }
        }
        return arr;
    }
    function parseBlock(ind) {
        skipBlank();
        const t = lines[i].slice(ind);
        return (t.startsWith('- ') || t === '-') ? parseSequence(ind) : parseMapping(ind);
    }
    skipBlank();
    if (i >= lines.length) return null;
    return parseBlock(indentOf(lines[i]));
}

// ── Glob → RegExp, GitHub `paths:` semantics (** spans dirs, * does not) ─────
export function globToRe(glob) {
    let re = '';
    for (let k = 0; k < glob.length; k++) {
        const c = glob[k];
        if (c === '*') {
            if (glob[k + 1] === '*') {
                k++;
                if (glob[k + 1] === '/') { k++; re += '(?:.*/)?'; } else re += '.*';
            } else re += '[^/]*';
        } else if (c === '?') re += '[^/]';
        else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + re + '$');
}

export function matchesPaths(files, patterns) {
    if (!patterns || !patterns.length) return false;
    const inc = patterns.filter((p) => !p.startsWith('!')).map(globToRe);
    const exc = patterns.filter((p) => p.startsWith('!')).map((p) => globToRe(p.slice(1)));
    return files.some((f) => inc.some((r) => r.test(f)) && !exc.some((r) => r.test(f)));
}

const INSTALL_RE = /^\s*(sudo\s+)?(npm ci|npm install|pip3? install|python3? -m pip install|npx playwright install|apt-get|cargo install|rustup|corepack)\b/;

// The one job-level `if:` the local runner honours as runnable: manual dispatch —
// that is how heavy jobs are kept off GitHub's PR runs and handed to this script.
const MANUAL_IF = /^github\.event_name\s*==\s*'workflow_dispatch'$/;

const SAFE_ACTIONS = new Set(['actions/checkout', 'actions/setup-node', 'actions/setup-python',
    'actions/cache', 'actions/upload-artifact', 'actions/download-artifact', 'dtolnay/rust-toolchain']);

// A job's strategy.matrix → the list of combinations (lists crossed, then `include`
// added / merged, `exclude` removed — GitHub's rules, for the shapes used here).
export function expandMatrix(m) {
    if (!m || typeof m !== 'object' || typeof m === 'string') return [{}];
    const { include = [], exclude = [], ...axes } = m;
    let combos = [{}];
    for (const [k, vals] of Object.entries(axes)) {
        if (!Array.isArray(vals)) continue;
        combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [k]: v })));
    }
    if (!Object.keys(axes).length) combos = [];
    combos = combos.filter((c) => !exclude.some((e) => Object.entries(e).every(([k, v]) => c[k] === v)));
    for (const inc of include) {
        const hit = combos.filter((c) => Object.keys(axes).every((k) => !(k in inc) || c[k] === inc[k]) && Object.keys(axes).some((k) => k in inc));
        if (hit.length) hit.forEach((c) => Object.assign(c, inc));
        else combos.push({ ...inc });
    }
    return combos.length ? combos : [{}];
}

export function loadWorkflows(dir = WF_DIR) {
    return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => {
        const doc = parseYaml(readFileSync(join(dir, f), 'utf8'));
        const on = doc.on ?? doc.true ?? {};
        const paths = new Set();
        for (const ev of ['pull_request', 'push']) {
            const p = on?.[ev]?.paths;
            if (Array.isArray(p)) p.forEach((x) => paths.add(x));
        }
        // A pull_request trigger with no paths filter runs on EVERY pull request
        // (nav-lint, validation-record) — so it runs locally on every change too.
        const always = 'pull_request' in (on || {})
            && !(Array.isArray(on.pull_request?.paths) && on.pull_request.paths.length)
            && !Array.isArray(on.pull_request?.['paths-ignore']);
        const jobs = [];
        for (const [id, job] of Object.entries(doc.jobs || {})) {
            for (const mx of expandMatrix(job.strategy?.matrix)) {
                const sub = (v) => typeof v === 'string'
                    ? v.replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (m, k) => (k in mx ? String(mx[k]) : m))
                    : v;
                const runsOn = String(sub(job['runs-on'] ?? ''));
                const actions = (job.steps || []).map((s) => s?.uses).filter(Boolean).map((u) => u.split('@')[0]);
                const foreign = actions.filter((u) => !SAFE_ACTIONS.has(u));
                let jobSkip = null;
                const jif = job.if == null ? null : String(job.if).trim();
                if (jif && !MANUAL_IF.test(jif)) jobSkip = `runs on GitHub only when: ${jif}`;
                else if (!/^ubuntu/.test(runsOn)) jobSkip = `needs a ${runsOn || 'non-Linux'} runner`;
                else if (foreign.length) jobSkip = `needs ${foreign.join(', ')}`;
                const steps = (job.steps || []).filter((s) => s && typeof s.run === 'string').map((s) => {
                    const run = sub(s.run);
                    let skip = null;
                    if (s.if != null) skip = 'has an if:';
                    else if (/\$\{\{/.test(run)) skip = 'uses a GitHub expression';
                    else if (run.split('\n').every((l) => !l.trim() || INSTALL_RE.test(l) || /^\s*#/.test(l))) skip = 'install step';
                    const env = Object.fromEntries(Object.entries(s.env || {}).map(([k, v]) => [k, sub(String(v))]));
                    return { name: sub(s.name) || run.split('\n')[0].slice(0, 70), run, skip, env };
                });
                const browser = steps.some((s) => /playwright test/.test(s.run));
                jobs.push({ id: Object.keys(mx).length ? `${id}[${Object.values(mx).join(',')}]` : id,
                            name: sub(job.name) || id, steps, browser, jobSkip });
            }
        }
        return { file: f, id: basename(f).replace(/\.ya?ml$/, ''), paths: [...paths], always, jobs };
    });
}

function changedFiles(base) {
    const sh = (c) => { try { return execSync(c, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
    let mb = sh(`git merge-base HEAD ${base}`);
    const out = new Set();
    if (mb) sh(`git diff --name-only ${mb}...HEAD`).split('\n').filter(Boolean).forEach((f) => out.add(f));
    sh('git diff --name-only HEAD').split('\n').filter(Boolean).forEach((f) => out.add(f));
    sh('git ls-files --others --exclude-standard').split('\n').filter(Boolean).forEach((f) => out.add(f));
    return { files: [...out], baseFound: !!mb };
}

function main() {
    const argv = process.argv.slice(2);
    const flag = (n) => argv.includes(n);
    const val = (n) => { const k = argv.indexOf(n); return k >= 0 ? argv[k + 1] : null; };
    const base = val('--base') || 'origin/main';
    const only = val('--wf')?.split(',').map((s) => s.trim().replace(/\.ya?ml$/, ''));
    const browser = flag('--browser');
    const list = flag('--list');
    const keepGoing = flag('--keep-going');
    const install = flag('--install');
    let npmReady = false;

    let wfs;
    try { wfs = loadWorkflows(); } catch (e) { console.error(String(e.message || e)); process.exit(2); }

    let files = [];
    if (!flag('--all') && !only) {
        const ch = changedFiles(base);
        files = ch.files;
        if (!ch.baseFound) console.log(`(no merge-base with ${base} — comparing the working tree only; try: git fetch origin main)`);
        console.log(`${files.length} changed file(s) vs ${base}`);
    }
    const picked = wfs.filter((w) => only ? only.includes(w.id) : (flag('--all') ? (w.paths.length > 0 || w.always) : (w.always || matchesPaths(files, w.paths))));
    if (!picked.length) { console.log('No CI gate guards these files. Nothing to run.'); return 0; }

    const failures = [];
    const t0 = Date.now();
    // What a GitHub runner gives every step and the workflows use.
    const tmp = mkdtempSync(join(tmpdir(), 'ci-local-'));
    const ghEnv = { GITHUB_WORKSPACE: ROOT, RUNNER_TEMP: tmp, GITHUB_OUTPUT: join(tmp, 'output'),
        GITHUB_ENV: join(tmp, 'env'), GITHUB_STEP_SUMMARY: join(tmp, 'summary'), GITHUB_EVENT_NAME: 'workflow_dispatch' };
    process.on('exit', () => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });
    for (const w of picked) {
        for (const j of w.jobs) {
            const runnable = j.steps.filter((s) => !s.skip);
            if (!runnable.length) {
                if (j.steps.length) console.log(`\n· ${w.id} / ${j.id}: every run step needs GitHub (${[...new Set(j.steps.map((s) => s.skip))].join('; ')}) — not run locally`);
                continue;
            }
            if (j.jobSkip) { console.log(`\n· ${w.id} / ${j.id}: ${j.jobSkip} — not run locally`); continue; }
            if (j.browser && !browser) { console.log(`\n· ${w.id} / ${j.id}: browser job — skipped (add --browser)`); continue; }
            console.log(`\n━━ ${w.id} / ${j.name}`);
            const skippedInstalls = [];
            for (const s of j.steps) {
                if (s.skip === 'install step' && install) s.skip = null;
                // `npm ci` is cheap and every browser job needs it: run it once when
                // node_modules is missing. Browser downloads are never automatic.
                if (s.skip === 'install step' && /^\s*npm ci\s*$/.test(s.run) && !npmReady && !list
                    && !existsSync(join(ROOT, 'node_modules/@playwright/test'))) {
                    console.log('  … node_modules missing — running npm ci once');
                    npmReady = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit' }).status === 0;
                }
                if (s.skip) {
                    console.log(`  ↷ ${s.name}  [${s.skip}]`);
                    if (s.skip === 'install step') skippedInstalls.push(s.run.trim());
                    continue;
                }
                if (list) { console.log(`  • ${s.name}`); continue; }
                const st = Date.now();
                const env = { ...process.env, ...ghEnv, ...Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, String(v)])) };
                if (j.browser) for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) delete env[k];
                const r = spawnSync('bash', ['-eo', 'pipefail', '-c', s.run], { cwd: ROOT, env, stdio: 'inherit' });
                const secs = ((Date.now() - st) / 1000).toFixed(1);
                if (r.status === 0) console.log(`  ✓ ${s.name} (${secs}s)`);
                else {
                    console.log(`  ✗ ${s.name} (${secs}s, exit ${r.status})`);
                    if (skippedInstalls.length) console.log(`    (this job's install steps were skipped — if a module is missing, run once:\n      ${skippedInstalls.join('\n      ')}\n     or re-run with --install)`);
                    failures.push(`${w.id} / ${j.id} / ${s.name}`);
                    if (!keepGoing) { summary(); return 1; }
                }
            }
        }
    }
    function summary() {
        console.log(`\n${failures.length ? '✗ FAILED' : '✓ all gates passed'} — ${picked.map((w) => w.id).join(', ')} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
        failures.forEach((f) => console.log('  ✗ ' + f));
    }
    if (list) { console.log('\n(--list: nothing was run)'); return 0; }
    summary();
    return failures.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
