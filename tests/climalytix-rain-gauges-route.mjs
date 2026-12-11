#!/usr/bin/env node
/**
 * climalytix-rain-gauges-route.mjs — node gate for /api/climalytix/rain-gauges.
 *
 * The handler runs for real against a FAKE R2 bucket behind a stubbed presigned-URL fetch
 * (the climalytix-nwp-route.mjs arrangement). The bucket holds the gauge-weeks fixture
 * (tests/fixtures/precip/gauge-weeks/product.json, written by gauge_weeks.py) under a GEFS
 * `latest` pointer. Then every degraded path — R2 unset, no run, a run without the product,
 * a product for a different run — each a 200 + expired + reason, never a 5xx.
 *
 *   node tests/climalytix-rain-gauges-route.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { decodeGaugeWeeks } from '../js/earth-rain-model.js';

const FIX = new URL('./fixtures/precip/gauge-weeks/', import.meta.url);
const man = JSON.parse(readFileSync(new URL('manifest.json', FIX)));
const prod = JSON.parse(readFileSync(new URL('product.json', FIX)));
let passed = 0;
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

const BUCKET = 'pp-test';
let objects = new Map();
function resetBucket({ runMs = Date.now() - 30 * 3600_000, publish = true, product = true, prodRunMs = null } = {}) {
    objects = new Map();
    const m = { ...man, schema: 'climalytix.point-tiles.v1', runMs, products: product ? { gaugeWeeks: 'fixture/gauge-weeks.json.gz' } : {} };
    objects.set('fixture/manifest.json.gz', gzipSync(JSON.stringify(m)));
    objects.set('fixture/gauge-weeks.json.gz', gzipSync(JSON.stringify({ ...prod, run: m.run, runMs: prodRunMs ?? runMs })));
    if (publish) {
        objects.set('climalytix/nwp/gefs/0p50/latest.json.gz',
            gzipSync(JSON.stringify({ schema: 'climalytix.latest.v1', run: m.run, runMs, manifest: 'fixture/manifest.json.gz' })));
    }
}
globalThis.fetch = async (input) => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    assert.ok(u.searchParams.get('X-Amz-Signature'), 'every R2 read is presigned');
    const key = decodeURIComponent(u.pathname.slice(`/${BUCKET}/`.length));
    const body = objects.get(key);
    return body ? new Response(body, { status: 200 }) : new Response('NoSuchKey', { status: 404 });
};
async function call() {
    const { default: handler } = await import('../api/climalytix/rain-gauges.js');
    const { _resetCache } = await import('../api/_lib/climalytix-r2.js');
    _resetCache();
    const res = await handler(new Request('https://x.test/api/climalytix/rain-gauges'));
    return { status: res.status, body: await res.json() };
}

console.log('climalytix rain-gauges route');

await ok('R2 not configured → 200 + expired + reason, no gauges', async () => {
    const { execFileSync } = await import('node:child_process');
    const env = { ...process.env };
    for (const k of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) delete env[k];
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `
        const { default: h } = await import(${JSON.stringify(new URL('../api/climalytix/rain-gauges.js', import.meta.url).href)});
        const r = await h(new Request('https://x.test/api/climalytix/rain-gauges'));
        console.log(JSON.stringify({ status: r.status, body: await r.json() }));`], { env, encoding: 'utf8' });
    const { status, body } = JSON.parse(out);
    assert.equal(status, 200);
    assert.equal(body.freshness, 'expired');
    assert.deepEqual(body.reasons, ['r2_not_configured']);
    assert.equal(body.gauges, null);
    assert.throws(() => decodeGaugeWeeks(body), /unavailable: r2_not_configured/);
});

Object.assign(process.env, {
    R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'AKIDTEST', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: BUCKET,
    R2_ENDPOINT: 'https://r2.test',
});

await ok('the published product is served whole, graded by the GEFS run age, and decodes', async () => {
    resetBucket();
    const { status, body } = await call();
    assert.equal(status, 200);
    assert.equal(body.freshness, 'fresh', '30 h is fresh for GEFS (it is ~27 h old when complete)');
    assert.equal(body.n, prod.n);
    assert.deepEqual(body.fc, prod.fc);
    assert.equal(decodeGaugeWeeks(body).n, prod.n);
    resetBucket({ runMs: Date.now() - 60 * 3600_000 });
    assert.equal((await call()).body.freshness, 'stale');
});

for (const [why, opts, reason] of [
    ['no run published', { publish: false }, 'no_run_published'],
    ['a run without the product', { product: false }, 'no_gauge_product'],
    ['a product for a different run', { prodRunMs: 1 }, 'gauge_product_mismatch'],
]) {
    await ok(`${why} → 200 + expired + ${reason}`, async () => {
        resetBucket(opts);
        const { status, body } = await call();
        assert.equal(status, 200);
        assert.equal(body.freshness, 'expired');
        assert.deepEqual(body.reasons, [reason]);
        assert.equal(body.gauges, null);
    });
}

console.log(`\n${passed} passed`);
