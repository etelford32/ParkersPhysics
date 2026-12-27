/**
 * Gate for the far end of the galaxy map: js/cosmology.js, js/galaxy-far.js,
 * js/galaxy-exotic-sprites.js and the CATALOG they serve (galactic-map.html).
 * Run: node tests/galaxy-far.mjs
 *
 * WHY. Until 2026-12-27 the catalogue held typed galactic coordinates and typed
 * distances. TRAPPIST-1 was 100° from its place, Wolf 359 21°, J0529 14°, the
 * Saraswati supercluster 36°; HD1 was drawn at z = 13 two years after JWST put
 * it at z = 4; two cards both said "most distant". Nothing could notice. Here:
 *   1. distances through the cosmology against numbers OTHERS published;
 *   2. the scale: exact inverse, value and slope continuous, room at the far end;
 *   3. positions against sources the map does not read (OpenNGC, and the
 *      coordinates written into the objects' own names), old values as control;
 *   4. the catalogue's own rules (nothing derived is typed; status; dated records).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    COSMOLOGY, comovingGly, lookbackGyr, ageGyr, luminosityGly, OMEGA_R, HUBBLE_GLY,
    LY_PER_PC, Z_LAST_SCATTERING, PARTICLE_HORIZON_GLY, EVENT_HORIZON_GLY,
} from '../js/cosmology.js';
import {
    SCALE, FAR_SLOPE, mapDistToScene, inverseMapDistToScene, raToDeg, decToDeg, resolveFar,
    farRows, beyondReach, sharedSightlines, STATUS, FIELDS,
} from '../js/galaxy-far.js';
import { EXOTIC_PAINTERS, EXOTIC_SPRITE_OF } from '../js/galaxy-exotic-sprites.js';
import { COSMOLOGY as VOID_COSMOLOGY } from '../js/bootes-void-model.js';
import {
    equatorialToGalactic, galacticToEquatorial, angularSeparationDeg,
} from '../js/skyview/galactic-frame.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
let n = 0;
const ok = (name) => { n++; console.log('ok', n, name); };

const page = read('galactic-map.html');
const start = page.indexOf('const CATALOG = [');
const literal = page.slice(start + 'const CATALOG = '.length, page.indexOf('\n];', start) + 2);
const load = () => new Function(`"use strict"; return ${literal};`)().filter((s) => !s.isHeader);
const raw = load();                       // as typed
const cat = load().map(resolveFar);       // as the page and SkyView use it
const by = new Map(cat.map((s) => [s.id, s]));

// 1. Cosmology against published numbers.
{
    assert.equal(VOID_COSMOLOGY, COSMOLOGY, 'one parameter set, shared with the Boötes Void page');
    // Planck 2018 table 2 (TT,TE,EE+lowE+lensing+BAO): r*/θ* and the age.
    const rStar = 144.57, thetaStar = 1.04101e-2;
    const dStar = comovingGly(Z_LAST_SCATTERING) * 1000 / LY_PER_PC;
    near(dStar / (rStar / thetaStar), 1, 1.5e-3, 'distance to last scattering');
    near(ageGyr(0), 13.787, 0.02, 'age of the universe (Planck 2018)');
    // Control: without radiation the CMB is half a per cent too far.
    const f = (a) => 1 / (a * a * Math.sqrt(COSMOLOGY.omegaM / a ** 3 + 1 - COSMOLOGY.omegaM));
    let s = 0; const N = 4000, x0 = -Math.log(1 + Z_LAST_SCATTERING), h = -x0 / N;
    for (let i = 0; i <= N; i++) { const a = Math.exp(x0 + i * h); s += (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * f(a) * a; }
    const noRad = HUBBLE_GLY * s * h / 3 * 1000 / LY_PER_PC;
    assert.ok(noRad / (rStar / thetaStar) - 1 > 4e-3, 'the radiation term is what makes it match');
    // Andreoni et al. 2022: AT 2022cmc, z = 1.19325, D_L = 8.44 Gpc.
    near(luminosityGly(1.19325) / LY_PER_PC, 8.44, 0.02, 'luminosity distance in the AT 2022cmc paper');
    // Euclid 2026: z = 8.129 is "about 630 million years" after the Big Bang.
    near(ageGyr(8.129) * 1000, 630, 10, 'age at the z = 8.13 quasar');
    near(lookbackGyr(8.129) + ageGyr(8.129), ageGyr(0), 1e-6, 'travel time + age then = age now');
    near(PARTICLE_HORIZON_GLY, 46.2, 0.3, 'edge of the observable universe');
    assert.ok(EVENT_HORIZON_GLY > 16 && EVENT_HORIZON_GLY < 17.5, `event horizon ${EVENT_HORIZON_GLY}`);
    assert.ok(OMEGA_R > 8e-5 && OMEGA_R < 1e-4);
    ok('cosmology matches Planck 2018 and two discovery papers (control: no radiation)');
}

// 2. The scale.
{
    let prev = -1;
    for (let e = 0; e <= 10.7; e += 0.01) {
        const d = 10 ** e, r = mapDistToScene(d);
        assert.ok(r > prev, 'monotonic'); prev = r;
        near(inverseMapDistToScene(r) / d, 1, 1e-9, 'inverse');
    }
    for (const at of [SCALE.breakLy, SCALE.linearFromLy]) {
        near(mapDistToScene(at * (1 + 1e-9)) / mapDistToScene(at), 1, 1e-6, `continuous at ${at}`);
    }
    const D = SCALE.linearFromLy, slope = (x, y) => (mapDistToScene(y) - mapDistToScene(x)) / (y - x);
    near(slope(D * 0.999, D) / slope(D, D * 1.001), 1, 2e-3, 'slope continuous at 2 Gly');
    near(slope(D * 5, D * 6) / FAR_SLOPE, 1, 1e-9, 'linear beyond');
    // Room at the far end: the earliest galaxies used to share 600 units.
    const span = mapDistToScene(by.get('mom_z14').dist) - mapDistToScene(by.get('earendel').dist);
    const oldLaw = (gly) => 60000 + 30000 * Math.log10(gly * 1e9 / 60000);
    const oldSpan = oldLaw(13.53) - oldLaw(12.9);
    assert.ok(span > 35000, `z 5.9 → 14.4 spans ${span.toFixed(0)} units`);
    assert.ok(oldSpan < 700, `control: ${oldSpan.toFixed(0)} units on the all-log light-travel scale`);
    ok(`far-end scale: exact inverse, smooth joins, z 5.9 → 14.4 spans ${span.toFixed(0)} units (was ${oldSpan.toFixed(0)})`);
}

// 3. Coordinates: parsing, the frame, and the positions.
{
    near(raToDeg('01:00:00'), 15, 1e-12, 'RA'); near(decToDeg('-00:30:00'), -0.5, 1e-12, 'the sign of −00°');
    for (const bad of ['24:00:00', '1:2:3', '12h30m', 400]) assert.throws(() => raToDeg(bad), undefined, `RA ${bad}`);
    for (const bad of ['05:00:00', '+91:00:00', 95]) assert.throws(() => decToDeg(bad), undefined, `Dec ${bad}`);
    // Norris et al. 2021 print ORC 1 in both frames: an outside check of the rotation.
    const orc = equatorialToGalactic(315.74292, -62.00444);
    near(orc.lDeg, 333.416, 0.002, 'ORC 1 l'); near(orc.bDeg, -39.009, 0.002, 'ORC 1 b');

    const fx = JSON.parse(read('tests/fixtures/galactic-map/positions.json'));
    const sepTo = (s, ra, dec) => {
        const e = galacticToEquatorial(s.l, s.b);
        return angularSeparationDeg(e.raDeg, e.decDeg, ra, dec);
    };
    const bad = []; let checked = 0;
    const check = (id, ra, dec, tol, src) => {
        const s = by.get(id);
        assert.ok(s, `${id} is on the map`);
        const d = sepTo(s, ra, dec); checked++;
        if (d > tol) bad.push(`${id} is ${d.toFixed(2)}° from ${src}`);
    };
    for (const [id, [name, ra, dec]] of Object.entries(fx.openngc)) check(id, raToDeg(ra), decToDeg(dec), 0.35, name);
    for (const [id, [src, ra, dec]] of Object.entries(fx.stars)) check(id, raToDeg(ra), decToDeg(dec), 0.05, src);
    for (const [id, j] of Object.entries(fx.names)) {
        // Jhhmm±ddmm is truncated: compare with the middle of its box.
        const m = /^J(\d\d)(\d\d)([+-])(\d\d)(\d\d)$/.exec(j);
        const sg = m[3] === '-' ? -1 : 1;
        check(id, (+m[1] + (+m[2] + 0.5) / 60) * 15, sg * (+m[4] + (+m[5] + 0.5) / 60), 0.35, j);
    }
    assert.deepEqual(bad, [], 'positions');
    // Control: the values typed on the map until 2026-12-27 fail this same check.
    const old = { trappist1: [263.17, -22.46, 100], wolf359: [205.76, 57.19, 20], j0529_4351: [256.4, -45.5, 13] };
    for (const [id, [l, b, atLeast]] of Object.entries(old)) {
        const e = galacticToEquatorial(by.get(id).l, by.get(id).b);
        assert.ok(sepTo({ l, b }, e.raDeg, e.decDeg) > atLeast, `control: ${id}'s old place is far off`);
    }
    ok(`${checked} positions agree with OpenNGC, star catalogues or the objects' own names`);
}

// 4. Members of one deep field sit together on the sky and far apart along it.
{
    const lines = sharedSightlines(cat);
    assert.ok(lines.length >= 4, `${lines.length} shared sightlines`);
    for (const f of lines) {
        const c = galacticToEquatorial(f.l, f.b);
        for (const id of f.ids) {
            const m = by.get(id), e = galacticToEquatorial(m.l, m.b);
            const d = angularSeparationDeg(e.raDeg, e.decDeg, c.raDeg, c.decDeg);
            assert.ok(d < 1, `${id} is ${d.toFixed(2)}° from the middle of ${f.name}`);
        }
        assert.ok(f.farLy > f.nearLy);
    }
    const uds = lines.find((f) => f.field === 'uds');
    assert.ok(uds.farLy - uds.nearLy > 5e9, 'The Cliff and MoM-BH*-1: one spot, billions of light-years apart');
    assert.throws(() => sharedSightlines([{ id: 'x', field: 'nowhere' }]), /unknown field/);
    ok(`deep fields: ${lines.map((f) => `${f.name} ${f.ids.length}`).join(', ')}`);
}

// 5. The catalogue's rules.
{
    const DERIVED = /^(Distance( from Sun| to cent(roid|re))?|Galactic l \/ b|Redshift|Light travel time|Universe age at emission|Lookback time)$/;
    for (const s of raw) {
        if (s.z != null && s.dist == null) {
            const dup = s.props.filter(([k]) => DERIVED.test(k)).map(([k]) => k);
            assert.deepEqual(dup, [], `${s.id}: z gives these, so they must not be typed`);
        }
        if (s.ra != null) {
            assert.ok(s.l == null && s.b == null, `${s.id}: ra/dec gives l, b — do not type them too`);
            assert.ok(!s.props.some(([k]) => k === 'Galactic l / b'), `${s.id}: typed l/b row beside ra/dec`);
        }
        assert.ok(s.z != null || s.dist != null, `${s.id} has a distance`);
        if (s.status) {
            assert.ok(STATUS[s.status[0]] && s.status[1]?.length > 10, `${s.id}: status is [known kind, why]`);
        }
        if (s.field) assert.ok(FIELDS[s.field], `${s.id}: field`);
    }
    for (const s of cat) {
        assert.ok(Number.isFinite(s.l) && Number.isFinite(s.b) && Number.isFinite(s.dist), `${s.id} resolves`);
        // Farther than "now" can be seen from: a light-travel distance typed as a place would not be.
        assert.ok(s.dist < PARTICLE_HORIZON_GLY * 1e9, `${s.id} is inside the observable universe`);
        if (s.dist > 2e9) assert.ok(s.distFromZ, `${s.id}: beyond 2 Gly the distance must come from z`);
    }
    const ex = raw.filter((s) => s.isExotic && s.id !== 'hd1');
    assert.ok(ex.length >= 20, `${ex.length} exotic objects`);
    for (const s of ex) {
        assert.ok(s.src && /arXiv|OpenNGC|ApJ|Nature/.test(s.src), `${s.id} names its source`);
        assert.ok(s.status, `${s.id} says how settled it is`);
        assert.ok(s.ra != null && s.dec != null, `${s.id} carries its published position`);
        assert.ok(EXOTIC_SPRITE_OF[s.id], `${s.id} has a drawing`);
        assert.ok(s.desc.length < 520, `${s.id}: description is ${s.desc.length} characters`);
    }
    for (const id of Object.keys(EXOTIC_SPRITE_OF)) assert.ok(by.has(id), `drawing for ${id}, which is not on the map`);
    ok(`catalogue rules hold for ${raw.length} objects, ${ex.length} of them exotic`);
}

// 6. Records: at most one object per claim, and every claim is dated.
{
    const claims = new Map();
    for (const s of cat) {
        const t = `${s.type} | ${s.desc} | ${s.props.map((p) => p.join(' ')).join(' | ')}`;
        if (/most distant|largest known|longest known/i.test(s.type)) {
            assert.ok(!claims.has(s.type), `${s.id} and ${claims.get(s.type)} both claim "${s.type}"`);
            claims.set(s.type, s.id);
            assert.ok(/as of (Dec )?2026/.test(t), `${s.id}: "${s.type}" needs the date it was checked`);
        }
    }
    assert.equal(claims.size, 4, [...claims].join('; '));
    // The claims must be true of this catalogue.
    const far = (f) => cat.filter((s) => s.z != null && f(s)).sort((a, b) => b.z - a.z)[0].id;
    assert.equal(claims.get('Most Distant Galaxy'), far(() => true), 'nothing on the map is farther than the record galaxy');
    assert.equal(claims.get('Most Distant Quasar'), far((s) => /quasar/i.test(s.type)), 'the record quasar is the farthest quasar');
    assert.match(by.get('sn_eos').props.find(([k]) => k === 'Record')[1], /with its own spectrum/, 'a farther supernova was imaged');
    assert.equal(claims.get('Most Distant Fast Radio Burst'), far((s) => s.spectral === 'FRB'));
    assert.ok(by.get('hd1').z === 4 && !by.get('hd1').isCosmicDawn, 'HD1 is not a dawn galaxy');
    assert.ok(!/will merge|merger is expected|collision course/i.test(by.get('m31').desc), 'Andromeda: no certain merger');
    ok('one dated holder per record, and each is true of the catalogue');
}

// 7. Card rows.
{
    const rows = Object.fromEntries(farRows(by.get('dun_aonghasa')));
    assert.equal(rows['Where it is now'], '29.9 billion light-years (9.17 Gpc)');
    assert.equal(rows['Its light travelled'], '13.16 billion years');
    assert.match(rows['Universe was then'], /^624 million years old/);
    assert.match(rows['Could we signal it?'], /^No/);
    assert.match(Object.fromEntries(farRows(by.get('rbh1')))['Could we signal it?'], /^Yes/);
    assert.ok(beyondReach(by.get('the_cliff')) && !beyondReach(by.get('at2022cmc')));
    const gw = farRows(by.get('gw150914')).map(([k]) => k);
    assert.ok(gw.includes('Sky position') && !gw.includes('RA / Dec (J2000)'), 'an event with no measured place says so');
    assert.deepEqual(farRows({ id: 'x', l: 1, b: 1, dist: 5 }), [], 'ordinary objects are untouched');
    ok('card rows');
}

// 8. The page uses these modules and carries no copy of them.
{
    assert.match(page, /from '\.\/js\/galaxy-far\.js'/);
    assert.ok(!/function (inverseM|m)apDistToScene/.test(page), 'the scale is not retyped in the page');
    assert.ok(!/COSMIC_HORIZON\s*=/.test(page), 'the horizon is not retyped in the page');
    assert.ok(!/isCosmicDawn: true[^}]*dist: 1[23]_/.test(page));
    for (const p of Object.values(EXOTIC_PAINTERS)) assert.equal(typeof p, 'function');
    const src = read('js/galaxy-exotic-sprites.js');
    assert.ok(/SYMBOLS, NOT IMAGES/.test(src) && /'Picture', 'A drawing of what kind of thing/.test(page),
        'the card says the drawings are drawings');
    ok('the page imports the kernels');
}

console.log(`galaxy-far: ${n} checks passed`);
