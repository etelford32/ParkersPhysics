// tests/exoplanet-designer.mjs — gates for js/exoplanet/designer.js.
//   node tests/exoplanet-designer.mjs
// A design is plain data, so the gates are about what cannot go wrong: any
// input becomes an in-range design; a link reproduces its design exactly and
// a damaged link gives null; the designed star IS a real star at an anchor's
// mass and is monotonic between them; the planet really receives the light
// it was designed for (checked through model.js, with the eccentricity term
// dropped as the control); every starter and a thousand random designs pass
// the same model the real planets go through; and the checklist only reads.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as DZ from '../js/exoplanet/designer.js';
import * as M from '../js/exoplanet/model.js';
import * as GEO from '../js/exoplanet/geology.js';
import { STAR_PRESETS } from '../js/exoplanet/star.js';
import { decodeCatalog, modelInputs } from '../js/exoplanet/catalog.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const cat = decodeCatalog(JSON.parse(fs.readFileSync(new URL('../data/exoplanets/catalog.json', import.meta.url), 'utf8')));
const A = DZ.starAnchors(cat.stars);
const inRange = d => {
    for (const [path, [lo, hi]] of Object.entries(DZ.LIMITS)) {
        const [g, k] = path.split('.'); const v = d[g][k];
        assert.ok(v == null || (v >= lo && v <= hi), `${path} = ${v} outside [${lo}, ${hi}]`);
    }
    for (const [path, list] of Object.entries(DZ.ENUMS)) { const [g, k] = path.split('.'); assert.ok(list.includes(d[g][k]), `${path} = ${d[g][k]}`); }
};
const assessDesign = (d, extra = {}) => {
    const { planet, star } = modelInputs(DZ.designToRecord(d, A));
    const o = { ...extra };
    if (d.opts.atmosphere !== 'auto') o.atmosphere = d.opts.atmosphere;
    if (d.opts.water !== 'auto') o.water = d.opts.water;
    if (d.opts.obliquityDeg != null) o.obliquityDeg = d.opts.obliquityDeg;
    if (d.opts.locked !== 'auto') o.locked = d.opts.locked === 'locked';
    return M.assessPlanet(planet, star, o);
};

ok('anything becomes a complete, in-range design; junk falls back to the defaults', () => {
    for (const junk of [null, undefined, 7, 'x', [], {}, { star: 'no', planet: 3, opts: [], geo: null },
        { name: '<img src=x onerror=1>\u0000  spaced   out  ', star: { massSun: 1e9, ageGyr: -4 }, planet: { massME: NaN, radiusRE: 'big', sRel: Infinity, e: 5 },
            opts: { atmosphere: 'chlorine', water: 7, albedo: 40, tau: -1, locked: true, dayHours: 0, climateModel: 'gcm' }, geo: { world: 'flat', seed: 1e12, nPlates: 2.6, grain: 0, latBias: -9, regime: {} } }]) {
        const d = DZ.normalizeDesign(junk);
        inRange(d);
        assert.equal(d.v, DZ.DESIGN_VERSION);
        assert.ok(d.name.length >= 1 && d.name.length <= DZ.NAME_MAX && !/[<>\u0000-\u001f]/.test(d.name), `name ${JSON.stringify(d.name)}`);
    }
    const d = DZ.normalizeDesign({ name: '  spaced   out ', planet: { e: 5 }, geo: { nPlates: 2.6, seed: 1e12 }, opts: { atmosphere: 'chlorine', locked: true } });
    assert.equal(d.name, 'spaced out');
    assert.equal(d.planet.e, DZ.LIMITS['planet.e'][1]);
    assert.equal(d.geo.nPlates, 3); assert.equal(d.geo.seed, 999999);
    assert.equal(d.opts.atmosphere, 'auto'); assert.equal(d.opts.locked, 'auto');
    assert.equal(d.planet.radiusRE, null, 'no radius ⇒ auto (the mass–radius relation)');
    assert.deepEqual(DZ.normalizeDesign(d), d, 'normalising twice changes nothing');
});

ok('the enumerations are the model’s and the geology’s own lists', () => {
    assert.deepEqual(DZ.ENUMS['opts.atmosphere'], ['auto', ...Object.keys(M.ATMOSPHERES)]);
    assert.deepEqual(DZ.ENUMS['geo.world'], GEO.WORLD_TYPES.map(w => w.id));
    const html = fs.readFileSync(new URL('../exoplanet.html', import.meta.url), 'utf8');
    for (const [id, path] of [['xp-water', 'opts.water'], ['xp-lock', 'opts.locked'], ['xp-model', 'opts.climateModel'], ['xp-regime', 'geo.regime']]) {
        const sel = html.match(new RegExp(`<select id="${id}">([\\s\\S]*?)</select>`))[1];
        const values = [...sel.matchAll(/value="([^"]*)"/g)].map(m => m[1]);
        assert.deepEqual(values, DZ.ENUMS[path], `${id} options are the designer's ${path}`);
    }
});

ok('a link rebuilds its design exactly; a damaged or foreign link gives null', () => {
    for (let s = 1; s <= 300; s++) {
        const { design } = DZ.randomDesign(s * 7919);
        const code = DZ.encodeDesign(design);
        assert.ok(/^[A-Za-z0-9_-]+$/.test(code) && code.length < 700, `code ${code.length}`);
        assert.deepEqual(DZ.decodeDesign(code), design, `seed ${s}`);
        assert.equal(DZ.encodeDesign(DZ.decodeDesign(code)), code);
    }
    const d = DZ.normalizeDesign({ name: 'Κόσμος 🌍 “two”', star: { massSun: 0.123456789 }, opts: { tau: 1.23456789, dayHours: 33.3333333 }, geo: { seed: 42, clump: 0.55 } });
    assert.deepEqual(DZ.decodeDesign(DZ.encodeDesign(d)), d, 'non-ASCII names and long decimals survive');
    assert.equal(d.star.massSun, 0.123457, 'six significant figures: the design in memory is its link');
    const code = DZ.encodeDesign(d);
    for (const bad of [null, '', 12, 'not base64!', code.slice(0, -6), code + '=', 'A'.repeat(DZ.LINK_MAX + 1), btoa('[1,2]'), btoa('{"v":2,"n":"x"}'), btoa('null')]) assert.equal(DZ.decodeDesign(bad), null, `bad link ${String(bad).slice(0, 20)}`);
    // a hand-edited link cannot leave the limits
    const forged = btoa(JSON.stringify({ v: 1, n: 'x', s: { massSun: 50 }, p: { massME: 1e9, e: 2 }, o: { atmosphere: 'evil' } })).replace(/=+$/, '');
    inRange(DZ.decodeDesign(forged));
});

ok('the star: at an anchor’s mass it IS that catalogue star; between them it is monotonic; no relation is typed here', () => {
    assert.equal(A.length, STAR_PRESETS.length, 'every preset star is in the catalogue');
    for (const a of A) {
        const s = DZ.starFromMass(a.massSun, A);
        assert.ok(Math.abs(s.teffK - a.teffK) < 1e-6 && Math.abs(s.radiusSun - a.radiusSun) < 1e-9, `${a.name}`);
        const rec = cat.stars.find(x => x.name === a.name);
        assert.equal(a.teffK, rec.teffK); assert.equal(a.radiusSun, rec.radiusSun);
    }
    let prev = null;
    for (let lm = Math.log10(0.09); lm <= Math.log10(1.6); lm += 0.01) {
        const s = DZ.starFromMass(10 ** lm, A);
        if (prev) { assert.ok(s.teffK >= prev.teffK - 1e-9, `Teff falls at ${10 ** lm}`); assert.ok(s.radiusSun >= prev.radiusSun - 1e-12, `radius falls at ${10 ** lm}`); }
        prev = s;
    }
    assert.equal(DZ.starFromMass(0.3, A).gap, true, 'the 0.12–0.49 M☉ gap is flagged');
    assert.equal(DZ.starFromMass(0.9, A).gap, false);
    assert.equal(DZ.starFromMass(50, A).massSun, A[A.length - 1].massSun, 'held at the heaviest anchor, never extrapolated');
    // control: a linear (not log) interpolation misses the log-midpoint of two anchors
    const lo = A[2], hi = A[3], mid = Math.sqrt(lo.massSun * hi.massSun);
    const linear = lo.teffK + (mid - lo.massSun) / (hi.massSun - lo.massSun) * (hi.teffK - lo.teffK);
    assert.ok(Math.abs(DZ.starFromMass(mid, A).teffK - Math.sqrt(lo.teffK * hi.teffK)) < 1e-6);
    assert.ok(Math.abs(linear - Math.sqrt(lo.teffK * hi.teffK)) > 5, 'the control differs');
    const src = fs.readFileSync(new URL('../js/exoplanet/designer.js', import.meta.url), 'utf8');
    for (const banned of ['5.670', '** 3.5', '** 4)', 'Math.cbrt', 'SIGMA']) assert.ok(!src.includes(banned), `designer.js must not contain ${banned}`);
});

ok('the planet receives the light it was designed for, at any star and eccentricity (dropping the eccentricity term is the control)', () => {
    let worstControl = 0;
    for (const massSun of [0.09, 0.3, 0.81, 1, 1.6]) for (const sRel of [0.01, 0.43, 1, 30, 3000]) for (const e of [0, 0.3, 0.8]) {
        const d = DZ.normalizeDesign({ star: { massSun }, planet: { sRel, e, massME: 1 } });
        const r = assessDesign(d);
        assert.ok(r.ok, `${massSun} ${sRel} ${e}: ${r.reason}`);
        assert.ok(Math.abs(r.light.S / sRel - 1) < 1e-9, `S ${r.light.S} vs ${sRel}`);
        const L = M.stellarLuminosity(r.star.teffK, r.star.radiusSun);
        const aNoE = Math.sqrt(L / sRel);
        worstControl = Math.max(worstControl, Math.abs(M.instellation(L, aNoE, e) / sRel - 1));
    }
    assert.ok(worstControl > 0.5, `control off by ${worstControl}`);
    // changing the star keeps the light, not the distance
    const a1 = DZ.designToRecord({ star: { massSun: 1 }, planet: { sRel: 1 } }, A).semiMajorAU, a2 = DZ.designToRecord({ star: { massSun: 0.12 }, planet: { sRel: 1 } }, A).semiMajorAU;
    assert.ok(a1 > 0.95 && a1 < 1.05 && a2 < 0.06, `${a1} ${a2}`);
});

ok('a design is a record of the catalogue’s shape: radius auto ⇒ the model’s own mass–radius relation, explicit ⇒ kept', () => {
    const auto = DZ.designToRecord({ planet: { massME: 5 } }, A), fixed = DZ.designToRecord({ planet: { massME: 5, radiusRE: 2.4 } }, A);
    assert.equal(auto.radiusRJ, null); assert.equal(auto.custom, true); assert.equal(auto.star, -1);
    const ra = M.assessPlanet(modelInputs(auto).planet, modelInputs(auto).star), rf = M.assessPlanet(modelInputs(fixed).planet, modelInputs(fixed).star);
    assert.ok(Math.abs(ra.size.rE - M.radiusFromMass(5)) < 1e-9); assert.equal(ra.provenance.radius, 'modelled');
    assert.ok(Math.abs(rf.size.rE - 2.4) < 1e-9); assert.ok(Math.abs(rf.size.mE - 5) < 1e-9);
    assert.equal(DZ.autoRadius(5), M.radiusFromMass(5));
});

ok('every starter is a valid design the model accepts, and names a real world type', () => {
    const ids = new Set();
    for (const s of DZ.STARTERS) {
        assert.ok(!ids.has(s.id)); ids.add(s.id);
        assert.ok(GEO.WORLD_TYPES.some(w => w.id === s.world), `${s.id}: world ${s.world}`);
        const { design, world } = DZ.starterDesign(s.id);
        inRange(design); assert.equal(world, s.world);
        for (const [k, v] of Object.entries(s.star)) assert.equal(design.star[k], v, `${s.id} star.${k} inside the limits`);
        for (const [k, v] of Object.entries(s.planet)) assert.equal(design.planet[k], v, `${s.id} planet.${k} inside the limits`);
        const w = GEO.WORLD_TYPES.find(x => x.id === s.world);
        const r = assessDesign(design, w.atmosphere ? { atmosphere: w.atmosphere, water: w.water } : {});
        assert.ok(r.ok, `${s.id}: ${r.reason}`);
        assert.ok(r.rotation.ageGyrUsed === design.star.ageGyr);
    }
    const e = assessDesign(DZ.starterDesign('earth').design, { atmosphere: 'earth', water: 'seas' });
    assert.ok(Math.abs(e.climate.meanK - 288) < 1.5, `the Earth twin is Earth-like: ${e.climate.meanK} K`);
    assert.equal(assessDesign(DZ.starterDesign('giant').design).climate.solidSurface, false);
    assert.equal(assessDesign(DZ.starterDesign('eyeball').design, { atmosphere: 'earth', water: 'seas' }).rotation.lockedModel, true, 'the eyeball is locked by the tidal model too');
    assert.equal(DZ.starterDesign('nope').starter.id, DZ.STARTERS[0].id);
});

ok('a thousand random designs: in range, seeded, and every one assessable', () => {
    const names = new Set(); let solid = 0;
    for (let s = 0; s < 1000; s++) {
        const { design, world } = DZ.randomDesign(s);
        inRange(design); names.add(design.name);
        assert.ok(GEO.WORLD_TYPES.some(w => w.id === world));
        const r = assessDesign(design);
        assert.ok(r.ok, `seed ${s}: ${r.reason}`);
        if (r.climate.solidSurface) solid++;
    }
    assert.deepEqual(DZ.randomDesign(123), DZ.randomDesign(123), 'the same seed is the same world');
    assert.notDeepEqual(DZ.randomDesign(123).design, DZ.randomDesign(124).design);
    assert.ok(names.size > 150, `${names.size} distinct names`);
    assert.ok(solid > 700 && solid < 1000, `${solid} of 1000 have a surface`);
});

ok('saved worlds: newest first, one entry per id, capped, and a corrupted store reads as empty or as its good entries', () => {
    let list = [];
    for (let i = 0; i < DZ.SAVED_MAX + 5; i++) list = DZ.upsertSaved(list, `id${String(i).padStart(4, '0')}`, DZ.randomDesign(i).design, 1000 + i);
    assert.equal(list.length, DZ.SAVED_MAX); assert.equal(list[0].savedAt, 1000 + DZ.SAVED_MAX + 4);
    const again = DZ.upsertSaved(list, list[3].id, { name: 'Renamed' }, 9999);
    assert.equal(again.length, DZ.SAVED_MAX); assert.equal(again[0].name, 'Renamed'); assert.equal(again.filter(x => x.id === list[3].id).length, 1);
    assert.equal(DZ.removeSaved(again, again[0].id).length, DZ.SAVED_MAX - 1);
    assert.deepEqual(DZ.readSaved(JSON.stringify(list)), list, 'the store round-trips');
    for (const bad of [null, '', 'x', '{}', '[1,2,3]', '[{"id":"../../x","code":"a"}]']) assert.deepEqual(DZ.readSaved(bad), []);
    const mixed = JSON.stringify([{ id: 'good0001', code: list[0].code, savedAt: 5 }, { id: 'bad', code: '!!' }, { id: 'good0001', code: list[1].code }, { id: 'good0002', code: 'AAAA' }]);
    const read = DZ.readSaved(mixed);
    assert.equal(read.length, 1); assert.equal(read[0].id, 'good0001'); assert.equal(read[0].name, DZ.decodeDesign(list[0].code).name);
    let k = 0; const id = DZ.newId(() => (k++ % 36) / 36);
    assert.ok(/^[a-z0-9]{8}$/.test(id));
});

ok('the checklist reads the assessment: Earth twin all yes, a snowball / an airless rock / a giant / a dead star say so', () => {
    const state = (rows, id) => rows.find(x => x.id === id)?.state;
    const earth = assessDesign(DZ.starterDesign('earth').design, { atmosphere: 'earth', water: 'seas' });
    earth.rotation.dayHours = 24;
    const rows = DZ.designReport(earth, { geoStats: { oceanFraction: 0.7 }, wxStats: { meanRainMPerYr: 0.95, dryShare: 0.2, landShare: 0.3 } });
    for (const id of ['star', 'light', 'air', 'water', 'spin', 'land', 'rain']) assert.equal(state(rows, id), 'yes', id);
    assert.equal(state(rows, 'gravity'), 'info');
    assert.ok(rows.find(x => x.id === 'rain').text.includes('950 mm'));
    assert.ok(rows.find(x => x.id === 'spin').text.includes('24'));
    const without = DZ.designReport(earth);
    assert.ok(!without.some(x => x.id === 'land' || x.id === 'rain'), 'no geography or weather handed in ⇒ no such rows');
    const ice = assessDesign(DZ.normalizeDesign({ planet: { sRel: 0.5 } }), { atmosphere: 'earth', water: 'seas' });
    assert.equal(ice.climate.ebm.sol.snowball, true); const iceRows = DZ.designReport(ice);
    assert.equal(state(iceRows, 'climate'), 'no'); assert.equal(state(iceRows, 'water'), 'no');
    const rock = DZ.designReport(assessDesign(DZ.starterDesign('lava').design, { atmosphere: 'airless', water: 'none' }));
    assert.equal(state(rock, 'air'), 'no'); assert.equal(state(rock, 'water'), 'no'); assert.equal(state(rock, 'light'), 'no');
    const giant = DZ.designReport(assessDesign(DZ.starterDesign('giant').design));
    assert.equal(state(giant, 'surface'), 'no'); assert.ok(!giant.some(x => x.id === 'water'));
    const old = DZ.designReport(assessDesign(DZ.normalizeDesign({ star: { massSun: 1.6, ageGyr: 10 } })));
    assert.equal(state(old, 'star'), 'no', 'a 1.6 M☉ star does not last 10 Gyr');
    assert.deepEqual(DZ.designReport({ ok: false }), []);
    assert.deepEqual(DZ.designReport(null), []);
});

ok('page.js builds designs only through the kernel, and a designed world never borrows a Solar System planet’s known air', () => {
    const page = fs.readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8');
    assert.ok(!/KNOWN_ATMOSPHERES\[S\.planet\.name\](?!\))/.test(page.replace('S.planet?.custom ? null : M.KNOWN_ATMOSPHERES[S.planet.name]', '')), 'every known-atmosphere lookup goes through knownOf()');
    assert.ok(page.includes('DZ.designToRecord(') && page.includes('DZ.decodeDesign(') && page.includes('DZ.designReport('));
    for (const banned of ['starFromMass(', 'btoa(', 'atob(', 'JSON.parse(localStorage']) assert.ok(!page.includes(banned), `page.js must not contain ${banned}`);
    const html = fs.readFileSync(new URL('../exoplanet.html', import.meta.url), 'utf8');
    assert.ok(html.includes('data-kind="designed"'), 'the "your design" kind is in the page’s key');
    // the sliders cannot ask for more than the limits allow
    for (const [id, path, f] of [['xd-smass', 'star.massSun', v => 10 ** v], ['xd-sage', 'star.ageGyr', v => v], ['xd-light', 'planet.sRel', v => 10 ** v], ['xd-ecc', 'planet.e', v => v], ['xd-pmass', 'planet.massME', v => 10 ** v], ['xd-prad', 'planet.radiusRE', v => 10 ** v]]) {
        const m = html.match(new RegExp(`id="${id}" type="range" min="([-\\d.]+)" max="([-\\d.]+)"`));
        assert.ok(m, id);
        const [lo, hi] = DZ.LIMITS[path];
        const close = (x, y) => Math.abs(x - y) <= 0.01 * Math.abs(y) + 1e-12;
        assert.ok(close(f(+m[1]), lo) && close(f(+m[2]), hi), `${id}: ${f(+m[1])}…${f(+m[2])} vs ${lo}…${hi}`);
    }
});

console.log(`\n${n} checks passed — exoplanet designer`);
