#!/usr/bin/env node
/**
 * validation-record.mjs — the fast gate for the data-driven validation page
 * (validation.html ← js/validation-page.js ← data/validation/record.json ← the tests).
 * It does NOT re-run the measurements (that is `node scripts/build-validation.mjs --verify`,
 * ≈ 2–4 min, run by .github/workflows/validation-record.yml). It checks that the record,
 * the receipt definitions and the page agree, and that the extraction refuses rather
 * than invents.
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECEIPTS, BEHIND, GROUPS, STATUS, extract, gatesOf } from '../js/validation-receipts.js';
import { renderPage, chartSvg } from '../js/validation-page.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALL = [...RECEIPTS, ...BEHIND];
const rec = JSON.parse(readFileSync(join(ROOT, 'data/validation/record.json'), 'utf8'));
const html = readFileSync(join(ROOT, 'validation.html'), 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// 1. definitions
ok(new Set(ALL.map((r) => r.id)).size === ALL.length, 'receipt ids are unique');
for (const r of ALL) {
    ok(existsSync(join(ROOT, 'tests', `${r.gate}.mjs`)), `${r.id}: its gate tests/${r.gate}.mjs exists`);
    ok(existsSync(join(ROOT, r.page.split('?')[0])), `${r.id}: its page ${r.page} exists`);
    ok(!!r.read !== !!r.data, `${r.id}: reads EITHER the gate's output OR a data file`);
    if (r.data) ok(existsSync(join(ROOT, r.data.file)), `${r.id}: ${r.data.file} exists`);
}
for (const r of RECEIPTS) ok(GROUPS.some((g) => g.id === r.group), `${r.id}: group ${r.group} exists`);

// 2. the record covers every receipt and every gate passed when it was measured
ok(rec.dirty === false, 'the record was measured on committed code (re-run --measure on a clean tree)');
ok(rec.schema === 1 && /^[0-9a-f]{7,}$/.test(rec.commit) && !Number.isNaN(Date.parse(rec.measuredAt)), 'record header');
for (const g of gatesOf()) ok(rec.gates[g]?.ok === true, `gate ${g} passed at measurement`);
for (const r of ALL) {
    const got = rec.receipts[r.id];
    ok(got && got.gate === r.gate, `${r.id}: in the record, from ${r.gate}`);
    const st = r.status(got.values);
    ok(st in STATUS, `${r.id}: status ${st} is a known status`);
    ok(!/undefined|NaN/.test(r.result(got.values)), `${r.id}: its sentence has every number`);
}
for (const [id, spec] of Object.entries(rec.charts)) {
    for (const s of spec.series) ok(s.values.length === spec.xLabels.length, `${id}: ${s.name} has one value per x label`);
    ok(spec.series.length <= 3, `${id}: at most the three validated colour slots`);
    ok(/<title/.test(chartSvg(spec, 'x')) && /<table>/.test(chartSvg(spec, 'x')), `${id}: hover titles and a table view`);
}

// 3. the page is exactly what the record renders
ok(renderPage(html, rec) === html, 'validation.html is in sync with the record (run node scripts/build-validation.mjs)');
const behindRows = (html.match(/data-status="behind"/g) || []).length;
ok(behindRows >= 1, `the page shows where we are behind (${behindRows} rows)`);

// 4. NEGATIVE CONTROLS — extraction refuses, it never invents
const reRow = ALL.find((r) => r.read && r.read.some((x) => x.re && !x.all));
assert.throws(() => extract(reRow, 'nothing useful printed'), /matches/, 'a regex read with no match must throw');
const msRow = ALL.find((r) => r.read && r.read.some((x) => x.measure));
assert.throws(() => extract(msRow, 'MEASURE something_else 1'), /printed no "MEASURE/, 'a missing MEASURE line must throw');
assert.throws(() => extract(msRow, msRow.read[0].measure.map((k) => `MEASURE ${k} oops`).join('\n')), /not a number/, 'a non-numeric value must throw');
n += 3;
// computed verdicts move with the numbers: give the flux rope the best arrival error and it leaves "behind"
const cme = BEHIND.find((r) => r.id === 'cme-paired');
ok(cme.status({ ballistic: 19.3, fluxRope: 21.7, dbm: 22.6, enlil: 30 }) === 'behind' && cme.status({ ballistic: 19.3, fluxRope: 12, dbm: 22.6, enlil: 30 }) !== 'behind', 'the CME verdict is computed from the scores');
// a failing gate withholds its numbers on the page
const failed = { ...rec, gates: { ...rec.gates, [RECEIPTS[0].gate]: { ok: false, seconds: 1 } } };
ok(/FAILING/.test(renderPage(html, failed)) && /number is withheld/.test(renderPage(html, failed)), 'a failing gate shows FAILING and withholds its number');

console.log(`validation-record: ${n} checks passed (${ALL.length} receipts, ${gatesOf().length} gates, measured ${rec.measuredAt.slice(0, 10)} at ${rec.commit})`);
