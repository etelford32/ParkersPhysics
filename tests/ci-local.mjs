// tests/ci-local.mjs — gate for scripts/ci-local.mjs, the local CI runner.
//
// The runner reads .github/workflows/*.yml with its own small YAML reader so it
// needs no dependency. If a workflow uses YAML that reader cannot handle, the
// local runner would silently run the wrong gates — so every workflow is parsed
// here, and when PyYAML is available the result must equal PyYAML's exactly.
//
// It also pins the local-first CI policy (2026-12-21): no test workflow runs on
// `push` (pull_request is the one trigger — push + PR ran every gate twice), and
// every Playwright / macOS / Windows job is off pull requests (manual-only; the
// scheduled production probe in dashboard-probe.yml runs daily on purpose).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parseYaml, globToRe, matchesPaths, expandMatrix, loadWorkflows } from '../scripts/ci-local.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const WF = join(ROOT, '.github/workflows');
let n = 0;
const ok = (msg) => { n++; console.log('  ✓ ' + msg); };

// 1. The reader on shapes the workflows use.
{
    const y = parseYaml([
        'name: t  # comment',
        'on:',
        '  pull_request:',
        '    paths:',
        "      - 'js/**'",
        '      - "a b.js"',
        'jobs:',
        '  k:',
        '    runs-on: ubuntu-latest',
        '    strategy:',
        '      matrix:',
        '        include:',
        '          - { browser: chromium, project: chromium }',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - name: multi',
        '        run: |',
        '          set -e',
        '          node a.mjs   # keep #',
        '      - run: >',
        '          npx playwright test',
        '          --reporter=list',
        "        env: { CI: 'true' }",
    ].join('\n'));
    assert.deepEqual(y.on.pull_request.paths, ['js/**', 'a b.js']);
    assert.equal(y.jobs.k.steps[1].run, 'set -e\nnode a.mjs   # keep #\n');
    assert.equal(y.jobs.k.steps[2].run, 'npx playwright test --reporter=list\n');
    assert.deepEqual(y.jobs.k.strategy.matrix.include, [{ browser: 'chromium', project: 'chromium' }]);
    assert.equal(y.jobs.k.steps[2].env.CI, 'true');
    ok('YAML subset: block/folded scalars, flow maps, quoted scalars, comments');
}

// 2. Glob semantics (GitHub paths): ** spans directories, * does not.
{
    assert.ok(globToRe('js/**').test('js/a/b/c.js'));
    assert.ok(globToRe('js/**/x.js').test('js/x.js'));
    assert.ok(globToRe('tests/bz-*.mjs').test('tests/bz-geo.mjs'));
    assert.ok(!globToRe('tests/bz-*.mjs').test('tests/sub/bz-geo.mjs'));
    assert.ok(!globToRe('js/*.js').test('js/a/b.js'));
    assert.ok(globToRe('data/earth-interior/seafloor-age.*').test('data/earth-interior/seafloor-age.bin.gz'));
    assert.ok(matchesPaths(['js/a.js'], ['js/**', '!js/vendor/**']));
    assert.ok(!matchesPaths(['js/vendor/x.js'], ['js/**', '!js/vendor/**']));
    ok('path globs: ** / * / ? and ! exclusions');
}

// 3. Matrix expansion.
{
    assert.deepEqual(expandMatrix({ include: [{ a: 1 }, { a: 2 }] }), [{ a: 1 }, { a: 2 }]);
    assert.equal(expandMatrix({ os: ['x', 'y'], b: ['p', 'q'] }).length, 4);
    assert.deepEqual(expandMatrix({ os: ['x', 'y'], exclude: [{ os: 'y' }] }), [{ os: 'x' }]);
    assert.deepEqual(expandMatrix(undefined), [{}]);
    ok('matrix: cross product, include, exclude');
}

// 4. Every workflow parses; equals PyYAML when PyYAML is present.
const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).sort();
{
    for (const f of files) {
        const doc = parseYaml(readFileSync(join(WF, f), 'utf8'));
        assert.ok(doc && doc.jobs && (doc.on ?? doc.true), `${f}: no on/jobs`);
    }
    const py = spawnSync('python3', ['-c', `
import yaml,json,sys,glob,os
out={}
for f in sorted(glob.glob(os.path.join(sys.argv[1],'*.yml'))):
    d=yaml.safe_load(open(f))
    if True in d: d['on']=d.pop(True)
    out[os.path.basename(f)]=d
print(json.dumps(out,default=str))`, WF], { encoding: 'utf8' });
    if (py.status === 0) {
        const ref = JSON.parse(py.stdout);
        for (const f of files) {
            const mine = JSON.parse(JSON.stringify(parseYaml(readFileSync(join(WF, f), 'utf8'))));
            assert.deepEqual(mine, ref[f], `${f}: differs from PyYAML`);
        }
        ok(`all ${files.length} workflows parse identically to PyYAML`);
    } else ok(`all ${files.length} workflows parse (PyYAML not available — exact comparison skipped)`);
}

// 5. The local-first policy.
{
    const wfs = loadWorkflows(WF);
    const allowedPush = new Set(); // deploy.yml went manual-only too (2026-12-21)
    for (const f of files) {
        const doc = parseYaml(readFileSync(join(WF, f), 'utf8'));
        const on = doc.on ?? doc.true;
        const id = f.replace(/\.ya?ml$/, '');
        if (!allowedPush.has(id)) assert.ok(!('push' in on), `${f}: runs on push — CI is pull_request-only (local-first, 2026-12-21)`);
        for (const [jid, job] of Object.entries(doc.jobs)) {
            const pw = (job.steps || []).some((s) => typeof s?.run === 'string' && /playwright test/.test(s.run))
                || (job.steps || []).some((s) => /playwright install/.test(String(s?.run)));
            const devices = /macos|windows/.test(String(job['runs-on'])) || JSON.stringify(job.strategy || {}).match(/macos|windows/);
            if (pw || devices) {
                const manual = /workflow_dispatch/.test(String(job.if ?? ''));
                const triggers = Object.keys(on);
                assert.ok(manual || !triggers.includes('pull_request'),
                    `${f} / ${jid}: browser/device job must be manual-only on GitHub (if: github.event_name == 'workflow_dispatch')`);
            }
        }
    }
    for (const id of ['nav-lint', 'validation-record']) {
        const w = wfs.find((x) => x.id === id);
        assert.ok(w && w.always, `${id}: an unfiltered pull_request workflow must run locally on every change`);
    }
    assert.ok(!wfs.find((x) => x.id === 'sun-kernels').always, 'a path-filtered workflow is not "always"');
    const guarded = wfs.filter((w) => w.paths.length);
    assert.ok(guarded.length >= 30, 'path-filtered workflows found');
    for (const w of guarded) assert.ok(w.jobs.some((j) => j.steps.some((s) => !s.skip) || j.jobSkip), `${w.id}: nothing runnable locally`);
    ok(`policy: no push triggers; every browser/device job manual; ${guarded.length} path-guarded workflows have local steps`);
}

console.log(`ci-local: ${n} checks passed`);
