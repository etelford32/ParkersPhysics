/**
 * earth-climalytix-link.mjs — the EarthView ↔ Climalytix hand-off (js/earth-climalytix-link.js)
 * Each direction is read back by the RECEIVING page's own parser, so the two
 * pages cannot drift apart: Climalytix's `?lat&lon&name` as page.js reads it,
 * EarthView's `?at=` through js/earth-regions.js `parseAtParam`.
 * Run: node tests/earth-climalytix-link.mjs
 */
import { readFileSync } from 'node:fs';
import { climalytixUrl, earthViewUrl, offerClimalytix } from '../js/earth-climalytix-link.js';
import { parseAtParam, VIEW_TIERS } from '../js/earth-regions.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.error(`  ✗ ${m}`); } else console.log(`  ✓ ${m}`); };
console.log('earth-climalytix-link');

const u = climalytixUrl({ lat: 46.55871, lon: 367.9 - 360, name: 'Bernese Alps' });
const q = new URLSearchParams(u.split('?')[1]);
ok(u.startsWith('climalytix.html?'), u);
ok(+q.get('lat') === 46.5587 && +q.get('lon') === 7.9 && q.get('name') === 'Bernese Alps', 'lat/lon/name as Climalytix reads them');
ok(+new URLSearchParams(climalytixUrl({ lat: 10, lon: 190 }).split('?')[1]).get('lon') === -170, 'longitude wrapped to ±180');
ok(climalytixUrl({ lat: NaN, lon: 1 }) === null, 'no link without a place');
// page.js must still read exactly these keys
const page = readFileSync(new URL('../js/climalytix/page.js', import.meta.url), 'utf8');
ok(/p\.get\('lat'\)/.test(page) && /p\.get\('lon'\)/.test(page) && /p\.get\('name'\)/.test(page), "Climalytix's resolveSite still reads ?lat&lon&name");

const e = earthViewUrl({ lat: -13.1631, lon: -72.5450, altKm: 400 });
const at = parseAtParam(new URLSearchParams(e.split('?')[1]).get('at'));
ok(e.startsWith('earth.html?at='), e);
ok(at && Math.abs(at.lat + 13.1631) < 1e-9 && Math.abs(at.lon + 72.545) < 1e-9 && Math.abs(at.dist - (1 + 400 / 6371)) < 1e-9,
    'EarthView\'s own parseAtParam reads it back to the same place and altitude');

ok(!offerClimalytix('global') && offerClimalytix('regional') && offerClimalytix('local'), 'offered from the regional tier inward');
ok(VIEW_TIERS.every((t) => ['global', 'regional', 'local'].includes(t.id)), 'tier ids are the ones the offer knows');

console.log(failed ? `\nearth-climalytix-link: ${failed} FAILED` : `\nearth-climalytix-link: ${checks} checks passed`);
if (failed) process.exitCode = 1;
