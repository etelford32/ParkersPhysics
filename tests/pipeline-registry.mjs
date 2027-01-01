/**
 * Structural gate for js/pipeline-registry.js — the single source of truth for
 * "the list of pipelines we serve".
 *
 * The registry is consumed by four surfaces that never see each other at
 * runtime (status.html, admin.html, the three prewarm crons, and dev-server's
 * route table), so a malformed or unregistered entry fails SILENTLY: a pipeline
 * with no registry row simply never appears on the status board and never gets
 * pre-warmed. Nothing errors. That is exactly how /api/mars/weather shipped and
 * then sat unmonitored.
 *
 * This gate makes those omissions loud.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
    CATEGORIES,
    COLD_PIPELINES,
    HEARTBEAT_PIPELINES,
    HOT_PIPELINES,
    MEDIUM_PIPELINES,
    PIPELINES,
    pipelinesByCategory,
} from '../js/pipeline-registry.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VALID_PREWARM = new Set(['hot', 'medium', 'cold', null, undefined]);
const categoryIds = new Set(CATEGORIES.map(category => category.id));

// ── Every entry is well-formed ──────────────────────────────────────────────
const seenIds = new Set();
const seenEndpoints = new Set();
for (const pipeline of PIPELINES) {
    const where = pipeline.id || JSON.stringify(pipeline).slice(0, 60);
    assert.match(pipeline.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${where}: id is kebab-case`);
    assert.ok(!seenIds.has(pipeline.id), `${where}: duplicate id`);
    seenIds.add(pipeline.id);

    assert.ok(pipeline.label?.length > 2, `${where}: has a human label`);
    assert.ok(pipeline.upstream?.length > 2, `${where}: names its upstream`);
    assert.match(pipeline.endpoint, /^\/api\//, `${where}: endpoint is a same-origin /api/ path`);
    assert.ok(!seenEndpoints.has(pipeline.endpoint), `${where}: duplicate endpoint ${pipeline.endpoint}`);
    seenEndpoints.add(pipeline.endpoint);

    // A category missing from CATEGORIES renders NO table on the status page —
    // the entry is probed and then silently dropped from the output.
    assert.ok(categoryIds.has(pipeline.category), `${where}: category "${pipeline.category}" is declared in CATEGORIES`);
    assert.ok(VALID_PREWARM.has(pipeline.prewarm), `${where}: prewarm tier "${pipeline.prewarm}" is hot|medium|cold|null`);

    assert.ok(Number.isFinite(pipeline.cadence_s) && pipeline.cadence_s > 0, `${where}: positive cadence_s`);
    assert.ok(Number.isFinite(pipeline.warnAgeS) && pipeline.warnAgeS > 0, `${where}: positive warnAgeS`);
    assert.ok(Number.isFinite(pipeline.critAgeS), `${where}: numeric critAgeS`);
    assert.ok(pipeline.critAgeS > pipeline.warnAgeS, `${where}: critAgeS must exceed warnAgeS`);
    // Warn below the upstream's own publish cadence flags every healthy probe.
    assert.ok(pipeline.warnAgeS >= pipeline.cadence_s,
        `${where}: warnAgeS (${pipeline.warnAgeS}s) must not fire before one upstream cadence (${pipeline.cadence_s}s)`);

    if (pipeline.probePath != null) {
        assert.match(pipeline.probePath, /^\/api\//, `${where}: probePath is a same-origin /api/ path`);
    }
    if (pipeline.probeTimeoutMs != null) {
        assert.ok(pipeline.probeTimeoutMs >= 1000 && pipeline.probeTimeoutMs <= 30_000,
            `${where}: probeTimeoutMs within 1–30 s`);
    }
}

// ── Every endpoint has a handler on disk ────────────────────────────────────
// Catches the reverse omission: a registry row whose route was renamed or never
// created. The prewarm cron would fan out to a 404 forever without complaining.
for (const pipeline of PIPELINES) {
    const path = new URL(`http://x${pipeline.endpoint}`).pathname;
    const file = join(ROOT, `${path.replace(/^\//, '')}.js`);
    assert.ok(existsSync(file), `${pipeline.id}: expected a handler at ${path}.js`);
}

// ── Tier filters partition the registry ─────────────────────────────────────
const tiered = HOT_PIPELINES.length + MEDIUM_PIPELINES.length + COLD_PIPELINES.length;
const unprewarmed = PIPELINES.filter(p => !p.prewarm).length;
assert.equal(tiered + unprewarmed, PIPELINES.length, 'every pipeline lands in exactly one prewarm tier or none');
for (const [tier, list] of [['hot', HOT_PIPELINES], ['medium', MEDIUM_PIPELINES], ['cold', COLD_PIPELINES]]) {
    for (const pipeline of list) assert.equal(pipeline.prewarm, tier, `${pipeline.id}: in the ${tier} filter`);
}

// ── Every category is populated ─────────────────────────────────────────────
for (const category of CATEGORIES) {
    assert.ok(pipelinesByCategory(category.id).length > 0, `${category.id}: category has at least one pipeline`);
}

// ── Heartbeat specs ─────────────────────────────────────────────────────────
const heartbeatKeys = new Set();
for (const spec of HEARTBEAT_PIPELINES) {
    assert.match(spec.key, /^[a-z0-9_]+$/, `${spec.key}: snake_case heartbeat key`);
    assert.ok(!heartbeatKeys.has(spec.key), `${spec.key}: duplicate heartbeat key`);
    heartbeatKeys.add(spec.key);
    assert.ok(spec.label?.length > 2, `${spec.key}: has a label`);
    assert.ok(spec.critMin > spec.warnMin, `${spec.key}: critMin must exceed warnMin`);
}

// ── Every heartbeat a server file writes is registered ──────────────────────
// An unlisted heartbeat has no cadence, and — the case that happened — if its
// job dies before the first write, no row exists and NOTHING looks for it:
// farside_ingest crashed twice a day for three months (to 2026-12-31).
{
    const jsFiles = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? jsFiles(`${dir}/${e.name}`) : e.name.endsWith('.js') ? [`${dir}/${e.name}`] : []);
    const written = new Map();
    for (const file of [...jsFiles('api'), 'js/cme-ledger-status.js']) {
        const source = readFileSync(join(ROOT, file), 'utf8');
        if (file.startsWith('api/') && !/record_pipeline_(success|failure)|PIPELINE\s*=/.test(source)) continue;
        for (const [, key] of source.matchAll(/(?:\bp_name:\s*|PIPELINE\s*=\s*)'([a-z0-9_]+)'/g)) written.set(key, file);
    }
    assert.ok(written.size >= 13, `heartbeat writers found by the scan (${written.size}) — did the writers' spelling change?`);
    for (const [key, file] of written) {
        assert.ok(heartbeatKeys.has(key), `${file} writes heartbeat '${key}' but HEARTBEAT_PIPELINES does not list it: if that job dies, nobody is told`);
    }

    // ── Every Node-runtime route takes (req, res) ───────────────────────────
    // Vercel's Node runtime calls the default export as (req, res) and ignores
    // a returned Response (the trojans and farside-ingest routes were both
    // written web-style first). No `runtime` in the file means Node, too.
    const webOnly = /export default (?:async )?(?:function\s*\w*\s*)?\(\s*\w*\s*\)/;
    assert.ok(webOnly.test('export default async function handler(req) {') && !webOnly.test('export default async function entry(req, res) {'));
    for (const file of jsFiles('api').filter(f => !/\/_/.test(f))) {
        const source = readFileSync(join(ROOT, file), 'utf8');
        if (/runtime:\s*['"]edge['"]/.test(source)) continue;
        assert.ok(!webOnly.test(source), `${file}: Node runtime, but the default export takes no \`res\` — it would hang to its timeout on Vercel`);
    }
}

// ── The Mars pipelines specifically ─────────────────────────────────────────
// mars.html degrades rather than failing, so all three of its routes answer 200
// with a fallback. `freshness: 'stale'` is the ONLY signal that tells the status
// board the difference between "live" and "serving the bundled snapshot" — if
// these rows lose it, a dead NASA feed renders green.
const marsIds = ['mars-ephemeris', 'mars-route', 'mars-weather'];
for (const id of marsIds) {
    const pipeline = PIPELINES.find(entry => entry.id === id);
    assert.ok(pipeline, `${id}: registered`);
    assert.equal(pipeline.category, 'planetary', `${id}: filed under planetary`);
    assert.ok(pipeline.notes?.length > 20, `${id}: carries an operator note about its degraded state`);
}
for (const route of ['api/mars/ephemeris.js', 'api/mars/route.js', 'api/mars/weather.js']) {
    const source = readFileSync(join(ROOT, route), 'utf8');
    assert.match(source, /freshness: 'stale'/,
        `${route}: must emit freshness:'stale' when degraded, or the status page scores a fallback as healthy`);
}
// ── The ocean routes + ENSO/MJO (Phase 0.8) ─────────────────────────────────
// Live since 2026-08 and never registered. Each answers 200 + freshness:'stale'
// with flagged reference markers (ocean) or null indices (enso-mjo) when its
// upstream is down — `freshness: 'stale'` is what keeps a dead NOAA feed from
// scoring green, exactly as for Mars.
const oceanIds = ['ocean-tides', 'ocean-buoys', 'ocean-dart'];
for (const id of oceanIds) {
    const pipeline = PIPELINES.find(entry => entry.id === id);
    assert.ok(pipeline, `${id}: registered`);
    assert.equal(pipeline.category, 'ocean', `${id}: filed under ocean`);
    assert.match(pipeline.probePath ?? '', /\?mode=stations$/, `${id}: probes the catalogue (the bare endpoint 400s by design)`);
    assert.ok(pipeline.notes?.includes('freshness:stale'), `${id}: note names the degraded state`);
}
const enso = PIPELINES.find(entry => entry.id === 'enso-mjo');
assert.ok(enso, 'enso-mjo: registered');
assert.equal(enso.category, 'atmosphere');
for (const route of ['api/ocean/tides.js', 'api/ocean/buoys.js', 'api/ocean/dart.js', 'api/weather/enso-mjo.js']) {
    const source = readFileSync(join(ROOT, route), 'utf8');
    assert.match(source, /freshness: 'stale'|freshness: 'live'|out\.freshness = /,
        `${route}: must emit a freshness field, or the status page scores a fallback as healthy`);
    assert.ok(!/jsonError\('upstream_unavailable'/.test(source),
        `${route}: an upstream failure is a degraded 200, never a 503`);
}
// The status page must read that statement BEFORE its freshnessExempt
// short-circuit, or an exempt route's stale answer scores green. The rule
// lives in js/status-health.js (status.html imports it; tests/status-health.mjs
// gates the behaviour — this pins the ORDER in the source).
{
    assert.match(readFileSync(join(ROOT, 'status.html'), 'utf8'), /from '\.\/js\/status-health\.js'/,
        'status.html scores feeds with js/status-health.js');
    const statusSrc = readFileSync(join(ROOT, 'js/status-health.js'), 'utf8');
    const iStale  = statusSrc.indexOf("p.body?.freshness === 'stale'");
    const iExempt = statusSrc.indexOf('p.spec.freshnessExempt) return');
    assert.ok(iStale > 0 && iExempt > 0 && iStale < iExempt,
        'status-health.js: freshness=stale is checked before the freshnessExempt healthy short-circuit');
}

// Local routing is covered by the handler-on-disk check above: dev-server.mjs
// falls back to Vercel's file-based convention (/api/foo/bar → api/foo/bar.js)
// for anything not in its explicit alias table, so a handler that exists is a
// handler that resolves both locally and in production.

console.log(`pipeline-registry: ${PIPELINES.length} pipelines across ${CATEGORIES.length} categories, ${HEARTBEAT_PIPELINES.length} heartbeats — structure, handlers, tiers, and Mars degradation signals passed`);
