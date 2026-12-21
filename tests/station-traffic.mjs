/**
 * tests/station-traffic.mjs — gates js/station-traffic.js.
 *
 * Runs the REAL SGP4 kernel (js/sgp4-wasm, the committed binary) on
 * SYNTHETIC element sets built through the route's own normaliser
 * (api/_lib/omm.js), and on ONE REAL CelesTrak `stations` response
 * (tests/fixtures/station-traffic/celestrak-stations-2026-12-21.json, saved
 * byte-exact — never hand-edit; sha256 pinned below).
 *
 * Every geometric claim is checked against something the kernel did not
 * compute itself: LVLH components against hand-built vectors, the
 * finite-difference velocity against SGP4's own velocity, the coasting ETA
 * by propagating both orbits to it and measuring the phase there, and the
 * closest-approach refinement on a closed-form track.  The phase sign has a
 * negative control (the same vehicle mirrored to the other side).
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeOmmRecord } from '../api/_lib/omm.js';
import * as T from '../js/station-traffic.js';

const here = (p) => new URL(p, import.meta.url);
const wasm = await import('../js/sgp4-wasm/sgp4_wasm.js');
await wasm.default({ module_or_path: await readFile(here('../js/sgp4-wasm/sgp4_wasm_bg.wasm')) });

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };

const EPOCH = '2026-12-20T12:00:00.000';
const NOW = Date.parse(EPOCH + 'Z');

function omm(name, norad, el) {
    const r = normalizeOmmRecord({
        OBJECT_NAME: name, NORAD_CAT_ID: norad, EPOCH: el.epoch ?? EPOCH,
        MEAN_MOTION: el.n, ECCENTRICITY: el.e ?? 0.0004, INCLINATION: el.i,
        RA_OF_ASC_NODE: el.raan, ARG_OF_PERICENTER: el.argp ?? 0, MEAN_ANOMALY: el.M ?? 0,
        BSTAR: el.bstar ?? 0, MEAN_MOTION_DOT: 0, MEAN_MOTION_DDOT: 0, REV_AT_EPOCH: 1000,
    });
    assert.ok(r, `record ${name} normalises`);
    return r;
}
const args = (r) => [r.norad_id, r.epoch_jd, r.bstar ?? 0, r.inclination, r.raan, r.eccentricity,
    r.arg_perigee, r.mean_anomaly, r.mean_motion, Math.floor(r.rev_at_epoch ?? 0)];
const raw = (r, ms) => wasm.propagate_omm(...args(r), (ms - r.epoch_ms) / 60000);
const positionAt = (r, ms) => { const o = raw(r, ms); return [o[0], o[1], o[2]]; };

const ISS = { i: 51.64, raan: 100, n: 15.50 };
const CSS = { i: 41.47, raan: 220, n: 15.60 };
const recs = [
    omm('ISS (ZARYA)', 25544, ISS),
    omm('ISS (NAUKA)', 49044, { ...ISS, M: 0.001 }),
    omm('SOYUZ-MS 27', 63000, { ...ISS, M: 0.04 }),                    // ~5 km ahead
    omm('PROGRESS-MS 31', 63001, { ...ISS, n: 15.70, M: -20 }),        // lower, behind → catching up
    omm('DRAGON CRS-33', 63002, { ...ISS, n: 15.55, M: 5 }),           // lower, ahead → pulling away
    omm('CREW DRAGON 12', 63003, { i: 97.4, raan: 40, n: 15.2 }),      // free flyer, polar
    omm('CSS (TIANHE)', 48274, CSS),
    omm('CSS (WENTIAN)', 53239, { ...CSS, M: 0.001 }),
    omm('SHENZHOU-21', 63004, { ...CSS, M: 0.02 }),
    omm('TIANZHOU-9', 63005, { ...CSS, n: 16.25, e: 0.012, M: 150 }),  // perigee under 160 km
    omm('OBJECT A', 63006, { ...ISS, M: 0.08 }),                        // unnamed, at the ISS
    omm('ISS DEB', 63007, { i: 51.0, raan: 160, n: 15.9 }),            // other plane, not near
];

console.log('station-traffic');

ok('names: families, modules, stations, others', () => {
    const fam = (n) => T.classifyName(n).family?.id ?? T.classifyName(n).kind;
    assert.equal(fam('CREW DRAGON 11'), 'crew-dragon');
    assert.equal(fam('DRAGON CRS-33'), 'cargo-dragon', 'crew Dragon pattern must not swallow cargo');
    assert.equal(fam('SOYUZ-MS 28'), 'soyuz');
    assert.equal(fam('PROGRESS MS-30'), 'progress');
    assert.equal(fam('CYGNUS NG-23'), 'cygnus');
    assert.equal(fam('HTV-X1'), 'htv-x');
    assert.equal(fam('SHENZHOU-21'), 'shenzhou');
    assert.equal(fam('TIANZHOU-9'), 'tianzhou');
    assert.equal(fam('ISS (NAUKA)'), 'module');
    assert.equal(fam('CSS (MENGTIAN)'), 'module');
    assert.equal(fam('ISS DEB'), 'other');
    assert.equal(fam('ISS OBJECT XY'), 'other');
    assert.equal(T.stationOf({ norad_id: 25544, name: 'whatever' })?.id, 'iss', 'NORAD id beats the name');
    assert.equal(T.stationOf({ norad_id: 1, name: 'CSS (TIANHE)' })?.id, 'css');
});

ok('LVLH components against hand-built vectors', () => {
    const r = 6800, v = Math.sqrt(T.MU_KM3_S2 / r);
    const st = { r: [r, 0, 0], v: [0, v, 0] };            // ĥ = +z, Î = +y
    const up = T.relativeState(st, { r: [r + 10, 0, 0], v: [0, v, 0] });
    assert.ok(Math.abs(up.radialKm - 10) < 1e-9 && Math.abs(up.inTrackKm) < 1e-9 && Math.abs(up.crossKm) < 1e-9);
    const a = 0.01;                                        // 68 km ahead along track
    const ahead = T.relativeState(st, { r: [r * Math.cos(a), r * Math.sin(a), 0], v: [-v * Math.sin(a), v * Math.cos(a), 0] });
    assert.ok(ahead.inTrackKm > 67 && ahead.phaseDeg > 0, 'ahead is +in-track and +phase');
    assert.ok(Math.abs(ahead.phaseDeg - a * 180 / Math.PI) < 1e-9);
    const tilted = T.relativeState(st, { r: [r, 0, 0], v: [0, v * Math.cos(0.02), v * Math.sin(0.02)] });
    assert.ok(Math.abs(tilted.planeDeg - 0.02 * 180 / Math.PI) < 1e-9);
});

ok('finite-difference velocity agrees with SGP4’s own velocity', () => {
    for (const rec of recs.slice(0, 4)) {
        const s = T.stateAt(positionAt, rec, NOW + 3600e3);
        const o = raw(rec, NOW + 3600e3);
        // Measured ~2e-5 km/s: SGP4's positions carry cm-level iteration
        // noise over the 1 s baseline.  0.1 m/s is 1e-4° of plane angle.
        for (let k = 0; k < 3; k++) assert.ok(Math.abs(s.v[k] - o[3 + k]) < 1e-4, `v${k} ${s.v[k]} vs ${o[3 + k]}`);
    }
});

const snap = T.trafficSnapshot(recs, NOW, positionAt);
const iss = snap.stations.find((s) => s.id === 'iss');
const css = snap.stations.find((s) => s.id === 'css');
const row = (name) => [...iss.visitors, ...css.visitors, ...snap.elsewhere].find((v) => v.name === name);

ok('statuses from geometry', () => {
    assert.ok(iss.rec && css.rec, 'both stations found');
    assert.equal(row('SOYUZ-MS 27').status, 'at-station');
    assert.equal(row('PROGRESS-MS 31').status, 'approaching');
    assert.equal(row('DRAGON CRS-33').status, 'departing');
    assert.equal(row('CREW DRAGON 12').status, 'elsewhere');
    assert.ok(snap.elsewhere.some((v) => v.name === 'CREW DRAGON 12'), 'free flyer listed apart');
    assert.equal(row('SHENZHOU-21').status, 'at-station');
    assert.equal(row('SHENZHOU-21').station, 'css', 'matched to its own station, not the nearer-in-range one');
    assert.equal(row('TIANZHOU-9').status, 'reentering');
    assert.deepEqual(iss.modules, ['ISS (NAUKA)']);
    assert.deepEqual(css.modules, ['CSS (WENTIAN)']);
    assert.ok(snap.unrecognised.includes('OBJECT A') && row('OBJECT A').family === null);
    assert.ok(!row('ISS DEB'), 'an unnamed object far from both stations is counted, not listed');
    assert.equal(snap.otherCount, 2);
});

ok('phase sign: the mirrored vehicle opens instead of closing (negative control)', () => {
    const behind = row('PROGRESS-MS 31');
    assert.ok(behind.phaseDeg < 0 && behind.phaseRateDegDay > 0 && behind.dOrbitHeightKm < 0);
    const mirror = T.trafficSnapshot([recs[0], omm('PROGRESS-MS 31', 63001, { ...ISS, n: 15.70, M: 20 })], NOW, positionAt);
    const m = mirror.stations[0].visitors[0];
    assert.ok(m.phaseDeg > 0);
    assert.equal(m.status, 'departing', 'same orbit on the other side must not read as approaching');
});

ok('coasting ETA: both orbits propagated to it put the vehicle at the station’s phase', () => {
    const p = row('PROGRESS-MS 31');
    assert.ok(p.etaDays > 0.1 && p.etaDays < 1, `eta ${p.etaDays}`);
    const t = NOW + p.etaDays * 86400e3;
    const rel = T.relativeState(T.stateAt(positionAt, iss.rec, t), T.stateAt(positionAt, p.rec, t));
    assert.ok(Math.abs(rel.phaseDeg) < 0.5, `phase at ETA ${rel.phaseDeg.toFixed(3)}°`);
    const early = T.relativeState(T.stateAt(positionAt, iss.rec, NOW + 0.5 * p.etaDays * 86400e3),
        T.stateAt(positionAt, p.rec, NOW + 0.5 * p.etaDays * 86400e3));
    assert.ok(Math.abs(early.phaseDeg) > 5, 'halfway there it is not yet there');
});

ok('closest approach: parabola refinement on a closed-form track', () => {
    const tMin = 37.3;          // minutes after t0; linear pass 2 km off
    const pos = (rec, ms) => rec === 'S' ? [0, 0, 0] : [((ms - NOW) / 60000 - tMin) * 7, 2, 0];
    const tr = T.rangeTrack(pos, 'S', 'V', NOW, 2, 2);
    // Straight-line pass: range² is exactly quadratic, so the refinement is exact.
    assert.ok(Math.abs((tr.closest.t - NOW) / 60000 - tMin) < 1e-6, `t ${(tr.closest.t - NOW) / 60000}`);
    assert.ok(Math.abs(tr.closest.rangeKm - 2) < 1e-6, `miss ${tr.closest.rangeKm}`);
    assert.equal(tr.closest.edge, null);
    const away = T.rangeTrack((rec, ms) => rec === 'S' ? [0, 0, 0] : [5 + (ms - NOW) / 60000, 0, 0], 'S', 'V', NOW, 1, 2);
    assert.equal(away.closest.edge, 'start', 'an opening pair is closest at the window start');
    assert.equal(away.closest.rangeKm, 5);
    const real = T.rangeTrack(positionAt, iss.rec, row('PROGRESS-MS 31').rec, NOW, 24, 2);
    assert.equal(real.points.length, 24 * 30 + 1);
    assert.ok(real.closest && real.closest.rangeKm < row('PROGRESS-MS 31').rangeKm, 'coasting brings it closer');
});

ok('stale element sets are flagged; a missing station is reported, not invented', () => {
    const old = omm('SOYUZ-MS 27', 63000, { ...ISS, M: 0.04, epoch: '2026-12-10T12:00:00.000' });
    const s = T.trafficSnapshot([recs[0], old], NOW, positionAt);
    // Propagated 10 days, the old set's node has turned ~50° under J2 —
    // which is why a stale set can land anywhere; the flags must survive.
    const v = [...s.stations.flatMap((x) => x.visitors), ...s.elsewhere].find((x) => x.name === 'SOYUZ-MS 27');
    assert.equal(v.stale, true);
    assert.equal(v.olderThanStation, true);
    const none = T.trafficSnapshot(recs.filter((r) => r.norad_id !== 48274 && !/^CSS|SHENZHOU|TIANZHOU/.test(r.name)), NOW, positionAt);
    const c = none.stations.find((x) => x.id === 'css');
    assert.equal(c.rec, null);
    assert.equal(c.visitors.length, 0);
});

ok('formatting', () => {
    assert.equal(T.formatEta(0.5 / 24), '30 min');
    assert.equal(T.formatEta(3.25 / 24), '3 h 15 min');
    assert.equal(T.formatEta(2.5), '2.5 days');
    assert.equal(T.formatRange(0.25), '250 m');
    assert.equal(T.formatRange(12.34), '12.3 km');
    assert.equal(T.formatRange(12345), '12,345 km');
});

// ── the real catalogue (2026-12-21) ─────────────────────────────────────────
const FIX = here('./fixtures/station-traffic/celestrak-stations-2026-12-21.json');
const fixBytes = await readFile(FIX);
const { createHash } = await import('node:crypto');
const REAL = JSON.parse(fixBytes.toString('utf8')).map(normalizeOmmRecord).filter(Boolean);
const REAL_NOW = Date.parse('2026-12-21T00:00:00Z');

ok('real catalogue: fixture is the saved bytes, and every object normalises', () => {
    assert.equal(createHash('sha256').update(fixBytes).digest('hex'),
        '04e33902a17818f1d5350ab2628c474f03db0d2112af6f223899d5e99c2b660c');
    assert.equal(REAL.length, 17);
});

ok('real catalogue: every docked vehicle is at its station, named, and none is unrecognised', () => {
    const s = T.trafficSnapshot(REAL, REAL_NOW, positionAt);
    const iss = s.stations.find((x) => x.id === 'iss');
    const css = s.stations.find((x) => x.id === 'css');
    assert.deepEqual(iss.visitors.map((v) => v.name).sort(),
        ['CREW DRAGON 13', 'CYGNUS NG-25', 'PROGRESS-MS 34', 'PROGRESS-MS 35', 'PROGRESS-MS 36', 'SOYUZ-MS 29']);
    assert.deepEqual(css.visitors.map((v) => v.name).sort(), ['SHENZHOU-24 (SZ-24)', 'TIANZHOU-10']);
    for (const v of [...iss.visitors, ...css.visitors]) {
        assert.equal(v.status, 'at-station', v.name);
        assert.ok(v.family, v.name);
    }
    // POISK has no "ISS (" prefix; it is a module, never a visitor.
    assert.deepEqual(iss.modules.sort(), ['ISS (NAUKA)', 'POISK']);
    assert.deepEqual(css.modules.sort(), ['CSS (MENGTIAN)', 'CSS (WENTIAN)']);
    assert.deepEqual(s.unrecognised, []);
    assert.equal(T.classifyName('POISK').station, 'iss');
});

ok('real catalogue: the measured scatter — ISS visitors carry its own set, Tiangong 0.8 km', () => {
    const s = T.trafficSnapshot(REAL, REAL_NOW, positionAt);
    const iss = s.stations.find((x) => x.id === 'iss');
    const css = s.stations.find((x) => x.id === 'css');
    for (const v of iss.visitors) {
        assert.equal(v.sharedElements, true, v.name);
        assert.ok(v.rangeKm < 1e-3, `${v.name} ${v.rangeKm}`);   // ~2 mm measured
    }
    for (const v of css.visitors) {
        assert.equal(v.sharedElements, false, v.name);
        assert.ok(v.rangeKm > 0.5 && v.rangeKm < 1.5, `${v.name} ${v.rangeKm}`);
        assert.ok(v.planeDeg < 0.01, `${v.name} ${v.planeDeg}`);
    }
    // The thresholds are wide of that scatter by design (see CLASSIFY).
    assert.ok(T.CLASSIFY.atStationKm > 10 * Math.max(...css.visitors.map((v) => v.rangeKm)));
});

ok('real catalogue: a discarded Shenzhou orbital module is a part, not a spacecraft', () => {
    const id = T.classifyName('SZ-21 MODULE');
    assert.equal(id.family.id, 'shenzhou-om');
    assert.equal(T.classifyName('SHENZHOU-24 (SZ-24)').family.id, 'shenzhou');
    const s = T.trafficSnapshot(REAL, REAL_NOW, positionAt);
    const m = s.elsewhere.find((x) => x.name === 'SZ-21 MODULE');
    assert.equal(m.status, 'elsewhere');
    assert.ok(!s.stations.some((st) => st.visitors.some((v) => v.name === 'SZ-21 MODULE')));
});

console.log(`station-traffic: ${passed} checks passed`);
