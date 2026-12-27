/**
 * TON 618 has ONE mass on this site — run: node tests/ton618-mass.mjs
 * ═══════════════════════════════════════════════════════════════════════════
 * js/ton618/units.js types the published masses once; the observatory derives
 * everything from them. This gate holds the places that must carry the number
 * as TEXT (meta tags, JSON-LD, nav, catalogue, hub pages, the galaxy map's
 * literal CATALOG) to that file, because they disagreed for months and nothing
 * could notice.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    HBETA_MEASUREMENT, MASS_ESTIMATES, TON618_MASS_SOLAR, R_S_METERS, M_IN_KPC,
    M_METERS, KPC_M, AU_M, massRows, schwarzschildRadiusM,
} from '../js/ton618/units.js';
import { hawkingTemperatureK, kerrHawkingTemperatureK } from '../js/ton618/physics.js';
import { extractGalacticCatalog } from '../scripts/build-skyview-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { ge2019, shemmer2004 } = MASS_ESTIMATES;
const [now, older] = massRows();
const ok = (label) => console.log(`  ✓ ${label}`);

// 1. Both published masses are the SAME Hβ measurement through two scalings.
//    Swapping the scalings is the control: it misses by ~0.2 dex.
for (const e of [ge2019, shemmer2004]) {
    assert.ok(Math.abs(e.scaling(HBETA_MEASUREMENT) - e.logM) < 0.005, `${e.cite}: scaling reproduces log M`);
}
assert.ok(Math.abs(shemmer2004.scaling(HBETA_MEASUREMENT) - ge2019.logM) > 0.2);
ok('one Hβ width and luminosity give 10.610 and 10.82 through the two scalings');

// 2. The radius follows from the mass (2.953 km per M_sun, the textbook check).
assert.equal(TON618_MASS_SOLAR, 10 ** ge2019.logM);
assert.ok(Math.abs(schwarzschildRadiusM(1) - 2953.25) < 1);
assert.ok(Math.abs(R_S_METERS / AU_M - 804) < 1);
assert.equal(M_IN_KPC, M_METERS / KPC_M);
assert.deepEqual([now.rs, older.rs], ['800 AU', '1,300 AU']);
ok('r_s = 2GM/c²: 804 AU, and 1,305 AU on the older calibration');

// The HUD's Kerr T_H once lacked a 1/c and read 3×10⁸ too hot; at zero spin it
// must be the Schwarzschild one (6.17e-8 K for one solar mass, over the mass).
assert.ok(Math.abs(kerrHawkingTemperatureK(0) / hawkingTemperatureK() - 1) < 1e-9);
assert.ok(Math.abs(hawkingTemperatureK() * TON618_MASS_SOLAR / 6.17e-8 - 1) < 0.01);
ok('Hawking temperature: Kerr at zero spin equals Schwarzschild, 1.5e-18 K');

// 3. Nothing else under js/ton618 types the mass or a length made from it.
for (const f of fs.readdirSync(path.join(ROOT, 'js/ton618'), { recursive: true })) {
    if (!f.endsWith('.js') || f === 'units.js') continue;
    assert.doesNotMatch(read(`js/ton618/${f}`), /6\.6e10|4\.07e10|3\.1\d*e-0?6|1\.95e-0?6/, `js/ton618/${f}`);
}
ok('units.js is the only module holding the number');

// 4. ton618.html: the panel is filled from units.js; the tags carry its numbers.
const page = read('ton618.html');
const body = page.slice(page.indexOf('<body'));
assert.match(body, /massRows\(\)/);
assert.doesNotMatch(body, /6\.6 ?× ?10|4\.0?\d? ?× ?10¹⁰|\d ?billion/, 'no mass typed in the page body');
const described = [
    ...page.matchAll(/<meta (?:property="og|name="twitter):description" content="([^"]*)"/g),
    ...page.matchAll(/"description": "([^"]*)"/g),
].map((m) => m[1]);
assert.equal(described.length, 3);
for (const text of [...described, ...['seo_inject', 'seo_fix_pass', 'jsonld_inject'].map((f) => {
    // adjacent Python string literals joined, as Python would
    const src = read(`scripts/${f}.py`).replace(/"\s*\n\s*"/g, '');
    return src.split('\n').find((l) => l.includes('visualization of TON 618'));
})]) {
    assert.ok(text.includes(`~${now.billions} solar mass`) && text.includes(older.billions), text);
}
assert.doesNotMatch(page, /most massive known black hole/, 'not a record this mass supports');
ok('ton618.html tags, JSON-LD and the scripts that write them');

// 5. Short labels: the mass to one figure.
const short = `~${Number(TON618_MASS_SOLAR.toPrecision(1)) / 1e10}×10¹⁰ M☉`;
for (const f of ['js/nav.js', 'js/simulations-catalog.js', 'simulations.html', 'deep-space.html', 'black-hole-fluid.html']) {
    const text = read(f);
    assert.ok(text.includes(short), `${f} says ${short}`);
    assert.doesNotMatch(text, /6\.6 ?× ?10¹⁰/, `${f} still says 6.6×10¹⁰`);
}
ok(`nav, catalogue, hub pages and the fluid preset say ${short}`);

// 6. The galaxy map's card: literals, so they are checked rather than derived.
const card = extractGalacticCatalog(read('galactic-map.html')).find((o) => o.id === 'ton618');
const props = Object.fromEntries(card.props);
const bare = (s) => s.replace(/ (?=×|10)/g, '');
assert.ok(bare(props['BH mass']).startsWith(`~${now.mass}`), props['BH mass']);
assert.ok(bare(props['BH mass']).includes(older.mass.replace(' M☉', '')), props['BH mass']);
assert.ok(props['BH mass'].includes(now.cite) && props['BH mass'].includes(older.cite), props['BH mass']);
assert.equal(props['Schwarzschild radius'], `~${now.rs}`);
assert.ok(card.desc.includes(now.billions) && card.desc.includes('66 billion'), card.desc);
// Neither value is a newer observation or another emission line (§1).
assert.doesNotMatch(card.desc + props['BH mass'], /newest measurement|older emission line|C ?IV/i);
ok('galactic-map.html card: same mass, same radius, both sources');

console.log('ton618-mass: all checks passed');
