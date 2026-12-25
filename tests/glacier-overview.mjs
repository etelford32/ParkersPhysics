/**
 * glacier-overview.mjs — the PURE half of Glacier Watch's global overview
 * (js/glacier-overview-model.js; renderer js/glacier-overview.js).
 *
 *  1. the globe frame is the site's canonical one, and three's own textured sphere is in it
 *  2. camera flights turn about the centre (the straight chord is the negative control)
 *  3. rows are COPIES of data/glaciers/summary.json — no arithmetic on a measurement
 *  4. every tracked glacier is listed under a named part of the world
 *  5. a below-detection glacier never prints a speed (the control prints one)
 *  6. the renderer holds no glacier physics and reuses EarthView's layers
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../js/vendor/three-0.160.0/three.module.js';
import * as M from '../js/glacier-overview-model.js';

const summary = JSON.parse(fs.readFileSync(new URL('../data/glaciers/summary.json', import.meta.url)));
let n = 0; const ok = (name) => { n++; console.log(`  ✓ ${name}`); };

// ── 1. frame ────────────────────────────────────────────────────────────────
{
    const near = (a, b, e = 1e-12) => a.every((v, i) => Math.abs(v - b[i]) < e);
    assert(near(M.geoDir(0, 0), [1, 0, 0]), '+X is Greenwich');
    assert(near(M.geoDir(90, 0), [0, 1, 0]), '+Y is north');
    assert(near(M.geoDir(0, 90), [0, 0, -1]), '−Z is 90° E');
    for (const [la, lo] of [[61.27, -146.92], [-75.1, -100.4], [46.5, 8.1], [-43.5, 170.2], [0, 179.9]]) {
        const [a, b] = M.dirToLatLon(...M.geoDir(la, lo));
        assert(Math.abs(a - la) < 1e-9 && Math.abs(b - lo) < 1e-9, 'round trip');
    }
    // three's SphereGeometry + an equirectangular map: the vertex whose uv is (u, v) must be the
    // direction of lon = 360u − 180, lat = 180v − 90 — i.e. the globe mesh needs no rotation.
    const g = new THREE.SphereGeometry(1, 48, 24), P = g.getAttribute('position'), U = g.getAttribute('uv');
    let worst = 0, mirrored = 0;
    for (let i = 0; i < P.count; i++) {
        const lat = 180 * U.getY(i) - 90, lon = 360 * U.getX(i) - 180;
        if (Math.abs(lat) > 89) continue;
        const d = M.geoDir(lat, lon), m = M.geoDir(lat, -lon);
        worst = Math.max(worst, Math.hypot(P.getX(i) - d[0], P.getY(i) - d[1], P.getZ(i) - d[2]));
        mirrored = Math.max(mirrored, Math.hypot(P.getX(i) - m[0], P.getY(i) - m[1], P.getZ(i) - m[2]));
    }
    assert(worst < 1e-6, `textured sphere is in the canonical frame (worst ${worst})`);
    assert(mirrored > 1.9, 'NEGATIVE CONTROL: an east-west mirrored frame is caught');
    ok('canonical frame; three\'s textured sphere needs no rotation (mirror caught)');
}

// ── 2. flights ───────────────────────────────────────────────────────────────
{
    const a = { dir: M.geoDir(61.3, -146.9), dist: 4 }, b = { dir: M.geoDir(-43.5, 170.2), dist: 2.8 };
    const s0 = M.flightAt(a, b, 0), s1 = M.flightAt(a, b, 1);
    assert(Math.hypot(...s0.dir.map((v, i) => v - a.dir[i])) < 1e-12 && s0.dist === a.dist, 'starts exactly at the start');
    assert(Math.hypot(...s1.dir.map((v, i) => v - b.dir[i])) < 1e-12 && Math.abs(s1.dist - b.dist) < 1e-12, 'ends exactly at the end');
    let minR = Infinity, minChord = Infinity, lastAng = -1;
    for (let k = 0; k <= 200; k++) {
        const u = k / 200, s = M.flightAt(a, b, u);
        assert(Math.abs(Math.hypot(...s.dir) - 1) < 1e-9, 'direction stays a unit vector');
        minR = Math.min(minR, s.dist);
        const ang = Math.acos(Math.min(1, s.dir[0] * a.dir[0] + s.dir[1] * a.dir[1] + s.dir[2] * a.dir[2]));
        assert(ang >= lastAng - 1e-9, 'monotonic along the great circle'); lastAng = ang;
        const c = a.dir.map((v, i) => v * a.dist * (1 - u) + b.dir[i] * b.dist * u);
        minChord = Math.min(minChord, Math.hypot(...c));
    }
    assert(minR >= 2.8 - 1e-9, 'the flight never comes closer than its nearer end');
    assert(minChord < 2.2, `NEGATIVE CONTROL: the straight chord dips toward the planet (${minChord.toFixed(2)})`);
    // antipodal ends still give a path on the unit sphere
    const anti = M.slerpDir([1, 0, 0], [-1, 0, 0], 0.5);
    assert(Math.abs(Math.hypot(...anti) - 1) < 1e-9 && Math.abs(anti[0]) < 1e-9, 'antipodal midpoint is on the sphere, a quarter turn away');
    assert(Math.abs(M.pixelScale(600, 90) - 300) < 1e-9, 'pixel scale: 90° over 600 px is 300 px/rad');
    ok('flights: exact ends, on the sphere, never dip (chord control), antipodes handled');
}

// ── 3–5. rows ────────────────────────────────────────────────────────────────
{
    const rows = M.overviewRows(summary);
    assert.equal(rows.length, summary.glaciers.length);
    assert(rows.length >= 25, 'the tracked tier is listed');
    rows.forEach((r, i) => {
        const g = summary.glaciers[i], m = g.gauges.find(q => q.id === 'middle');
        assert.equal(r.index, i); assert.equal(r.id, g.id);
        assert.equal(r.lat, g.lat); assert.equal(r.lon, g.lon);
        assert.equal(r.state, m.state, `${g.id}: state is the mid-glacier gauge's`);
        assert.equal(r.stateText, m.text);
        assert.equal(r.asOf, g.as_of ?? summary.as_of);
        assert.notEqual(r.area, 'other', `${g.id} (${g.country}) is listed under a named part of the world`);
        if (m.state === 'undetectable' || m.state === 'unknown') {
            assert.equal(r.speed, null, `${g.id}: no speed is printed below detection`);
            assert.equal(r.vLatest, null);
        } else {
            assert.equal(r.vLatest, m.v_latest, `${g.id}: the speed is the summary's own`);
            assert.equal(r.speed, M.fmtSpeed(m.v_latest));
        }
    });
    // NEGATIVE CONTROL: printing v_latest regardless of the state would print noise as a record
    const noisy = summary.glaciers.filter(g => M.stateOf(g) === 'undetectable' && Number.isFinite(M.midGauge(g).v_latest));
    assert(noisy.length > 5, `control: ${noisy.length} below-detection glaciers carry a v_latest the list must not print`);

    const byRegion = M.groupRows(rows, 'region');
    assert.equal(byRegion.reduce((a, g) => a + g.rows.length, 0), rows.length, 'every glacier appears exactly once');
    assert.deepEqual(byRegion.map(g => g.id), M.WORLD_AREAS.map(a => a.id).filter(id => rows.some(r => r.area === id)), 'groups in the table\'s order');
    const bySpeed = M.groupRows(rows, 'speed');
    const fast = bySpeed[0].rows.map(r => r.vLatest);
    assert(fast.every((v, i) => i === 0 || v <= fast[i - 1]), 'fastest first');
    assert(bySpeed[1].rows.every(r => r.vLatest == null), 'the unresolved are listed apart, never ranked');
    assert.equal(bySpeed.reduce((a, g) => a + g.rows.length, 0), rows.length);
    const byName = M.groupRows(rows, 'name');
    assert.equal(byName.length, 1); assert.equal(byName[0].rows.length, rows.length);
    const c = M.stateCounts(rows);
    assert.equal(Object.values(c).reduce((a, b) => a + b, 0), rows.length, 'state counts add up');
    assert.equal(M.areaOf('Atlantis').id, 'other', 'an unknown country is not silently filed under a region');
    const countries = M.WORLD_AREAS.flatMap(a => a.countries);
    assert.equal(new Set(countries).size, countries.length, 'no country is in two areas');
    // mass balance: quoted from the unbroken run only
    assert.equal(M.massBalanceText(null), null);
    assert.equal(M.massBalanceText({ starts: 1940, ends: 2025, last: -1.475, cumulative: -8.6, cumulative_since: 2020 }), '−1.48 m w.e. in 2025 · −8.60 m w.e. since 2020');
    ok(`rows copy the summary (${rows.length} glaciers, ${byRegion.length} areas); below detection prints no speed`);
}

// ── 5b. the nearest tracked glacier to a clicked place ───────────────────────
{
    assert(Math.abs(M.distanceKm(0, 0, 0, 90) - 6371 * Math.PI / 2) < 1e-6, 'a quarter of the equator');
    assert(Math.abs(M.distanceKm(-90, 0, 90, 123) - 6371 * Math.PI) < 1e-6, 'pole to pole, any longitude');
    assert(Math.abs(M.distanceKm(10, 179.5, 10, -179.5) - M.distanceKm(10, 0, 10, 1)) < 1e-9, 'across the date line');
    const rows = [{ id: 'a', lat: 60, lon: 10 }, { id: 'b', lat: -75, lon: -100 }, { id: 'c', lat: 60, lon: -170 }];
    assert.equal(M.nearestRow(rows, -80, 100).row.id, 'b');
    assert.equal(M.nearestRow(rows, 61, 175).row.id, 'c', 'the nearest is across the date line (a flat lon difference picks a: the control)');
    assert.equal(rows.slice().sort((p, q) => Math.hypot(61 - p.lat, 175 - p.lon) - Math.hypot(61 - q.lat, 175 - q.lon))[0].id, 'a');
    assert.equal(M.nearestRow([], 0, 0), null);
    ok('nearest tracked glacier: great-circle, date line and poles; flat-degrees control picks the wrong one');
}

// ── 6. the renderer computes nothing and forks nothing ───────────────────────
{
    const src = fs.readFileSync(new URL('../js/glacier-overview.js', import.meta.url), 'utf8');
    assert(/from '\.\/earth-glacier-layer\.js'/.test(src), 'markers are EarthView\'s Glaciers layer');
    assert(/import\('\.\/earth-glacier-catalog-layer\.js'\)/.test(src), 'the inventory layer is imported on demand');
    assert(!/from '\.\/glacier-catalog\.js'|from '\.\/earth-glacier-catalog-layer\.js'/.test(src), 'nothing of the inventory is imported at load');
    assert(!/glacier-engine/.test(src), 'no engine call: states come from the baked summary');
    assert(!/currentState|seasonalExpected|iceModel/.test(src), 'no glacier physics in the renderer');
    assert(/controls\.enableZoom = false/.test(src), 'the wheel does not zoom until the globe is pressed');
    const model = fs.readFileSync(new URL('../js/glacier-overview-model.js', import.meta.url), 'utf8');
    assert(!/^import /m.test(model), 'the model is import-free');
    ok('renderer reuses EarthView\'s layers; inventory lazy; no physics');
}
console.log(`glacier-overview: ${n} groups passed`);
