/**
 * tests/orbit-bands.mjs — gates js/orbit-bands.js and /api/orbit-bands/occupancy.
 *
 * The kernel adds bookkeeping over two oracles it must not re-derive: the
 * ONE density engine and the ops-bands King–Hele closed form.  So most checks
 * are IDENTITIES against those (edge metrics ≡ bandMetrics at the edge, a
 * driver against itself ≡ ratio 1, the lifetime ratio ≡ (H ratio)/(ρ ratio)).
 * Occupancy is checked on hand-made orbits (half-open edges, the datum
 * conversion — with the unconverted count as its negative control) and on
 * REAL data: the saved CelesTrak `stations` response, and the route's own
 * answer computed from the real `active` + debris groups of 2026-12-21
 * (tests/fixtures/orbit-bands/occupancy-2026-12-21.json — a DERIVED fixture,
 * written by running `occupancyBody` on those groups; the 7 MB inputs are not
 * committed).  Two MEASURED properties of the engine are pinned, not tuned:
 * the storm response peaks between 450 and 850 km, and the model's
 * Gannon response at 420 km (~×5) is well above the ~×2 the engine's own
 * preset note reports.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as B from '../js/orbit-bands.js';
import { bandMetrics, lifetimeKingHeleS } from '../js/upper-atmosphere-ops-bands.js';
import { density } from '../js/upper-atmosphere-engine.js';
import { normalizeOmmRecord } from '../api/_lib/omm.js';
import { occupancyBody, POPULATIONS } from '../api/orbit-bands/occupancy.js';

const here = (p) => new URL(p, import.meta.url);
let passed = 0;
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };
console.log('orbit-bands');
const band = (id) => B.OPS_BANDS.find((b) => b.id === id);

await ok('a band row is the ops-bands metrics at its reference altitude and both edges', () => {
    const b = band('station');
    const d = { f107: 140, ap: 12, ballisticKgM2: 40 };
    const r = B.bandRow(b, d);
    const m = (altKm) => bandMetrics(b, { f107Sfu: 140, ap: 12, ballisticKgM2: 40, altKm });
    assert.deepEqual(r.mid, bandMetrics(b, { f107Sfu: 140, ap: 12, ballisticKgM2: 40 }));
    assert.deepEqual(r.lo, m(b.minKm));
    assert.deepEqual(r.hi, m(b.maxKm));
    // Height lost per day = per-orbit loss × orbits per day.
    assert.ok(Math.abs(r.decayKmPerDay - r.mid.decayPerOrbitM * 1440 / r.mid.periodMin / 1000) < 1e-12);
    // Lifetime grows across the band (thinner air at the top).
    assert.ok(r.hi.lifetimeS > r.mid.lifetimeS && r.mid.lifetimeS > r.lo.lifetimeS);
});

await ok('the entry band is "under one orbit"; every band above it is not', () => {
    const rows = B.ladder(B.NOMINAL);
    assert.equal(rows.find((r) => r.band.id === 'entry').underOneOrbit, true);
    for (const r of rows.filter((x) => x.band.id !== 'entry')) assert.equal(r.underOneOrbit, false, r.band.id);
    // The decay zone's floor falls within a pass; its top lasts about a day.
    const dz = rows.find((r) => r.band.id === 'decay');
    assert.equal(dz.loUnderOneOrbit, true);
    assert.ok(dz.hi.lifetimeS > 6 * 3600 && dz.hi.lifetimeS < 5 * 86400, `${dz.hi.lifetimeS}`);
});

await ok('driver response: a driver against itself is exactly 1; the ratios are the engine’s', () => {
    for (const b of B.OPS_BANDS) {
        const r = B.driverResponse(b, B.NOMINAL, B.NOMINAL);
        assert.equal(r.rhoRatio, 1); assert.equal(r.lifetimeRatio, 1);
    }
    const b = band('constellation');
    const r = B.driverResponse(b, B.SOLAR_CYCLE.min, B.SOLAR_CYCLE.max);
    const lo = density({ altitudeKm: b.refKm, f107Sfu: 75, ap: 5 });
    const hi = density({ altitudeKm: b.refKm, f107Sfu: 200, ap: 15 });
    assert.equal(r.rhoRatio, hi.rho / lo.rho);
    // King–Hele L ∝ H/ρ at fixed altitude and B — so the lifetime ratio is (H ratio)/(ρ ratio).
    assert.ok(Math.abs(r.lifetimeRatio - (hi.H_km / lo.H_km) / (hi.rho / lo.rho)) < 1e-12);
    assert.ok(r.rhoRatio > 1 && r.lifetimeRatio < 1);
});

await ok('a storm is measured against the same Sun with a quiet field', () => {
    for (const s of B.namedDrivers().filter((d) => d.storm)) {
        const q = B.stormBase(s);
        assert.equal(q.f107, s.f107); assert.equal(q.ap, B.QUIET_AP);
    }
    // Negative control: against NOMINAL the Starlink 2022 day (F10.7 113)
    // reads as LESS drag than normal in VLEO — the flux, not the storm.
    const sl = B.namedDrivers().find((d) => d.id === 'starlink-2022');
    assert.ok(B.driverResponse(band('vleo'), B.NOMINAL, sl).rhoRatio < 1);
    assert.ok(B.driverResponse(band('vleo'), B.stormBase(sl), sl).rhoRatio > 1);
});

await ok('MEASURED: storm response peaks at 450–850 km (constellation / SSO); the model overshoots Gannon at 420 km', () => {
    for (const s of B.namedDrivers().filter((d) => d.storm)) {
        const rs = B.OPS_BANDS.map((b) => ({ id: b.id, x: B.driverResponse(b, B.stormBase(s), s).rhoRatio }));
        const top = rs.reduce((a, b) => (b.x > a.x ? b : a));
        assert.ok(['constellation', 'sso'].includes(top.id), `${s.id} peaks in ${top.id}`);
    }
    const g = B.namedDrivers().find((d) => d.id === 'gannon-may-2024');
    const x = B.driverResponse(band('station'), B.stormBase(g), g).rhoRatio;
    assert.ok(x > 4.5 && x < 5.6, `Gannon station ×${x}`);   // measured 5.09; the event's note says ~2
});

await ok('the lifetime curve is King–Hele on the engine at every sample', () => {
    const pts = B.lifetimeCurve(B.NOMINAL, { fromKm: 200, toKm: 800, n: 13, ballisticKgM2: 30 });
    assert.equal(pts.length, 13); assert.equal(pts[0].altKm, 200); assert.equal(pts[12].altKm, 800);
    for (const p of pts) {
        const s = density({ altitudeKm: p.altKm, f107Sfu: 150, ap: 15 });
        assert.equal(p.lifetimeS, lifetimeKingHeleS({ rhoKgM3: s.rho, scaleHeightKm: s.H_km, altKm: p.altKm, ballisticKgM2: 30 }));
    }
});

const rec = (perigee_km, apogee_km) => ({ perigee_km, apogee_km });

await ok('occupancy: living vs passing, half-open edges, every object accounted for', () => {
    const off = 6378.135 - 6371;            // catalogue altitude + off = page altitude
    const o = B.occupancy([
        rec(420 - off, 420 - off),           // lives in the station band
        rec(350 - off, 350 - off),           // exactly on the station band's floor ⇒ station (half-open)
        rec(450 - off, 450 - off),           // on its ceiling ⇒ constellation
        rec(300 - off, 900 - off),           // eccentric: passes vleo, station, constellation, sso, upper LEO (from 850)
        { perigee_km: null, apogee_km: 500 },
    ]);
    const row = (id) => o.bands.find((b) => b.id === id);
    assert.equal(o.total, 4); assert.equal(o.noOrbit, 1);
    assert.equal(row('station').resident, 2); assert.equal(row('station').crossing, 3);
    assert.equal(row('constellation').resident, 1); assert.equal(row('constellation').crossing, 2);
    assert.equal(row('vleo').resident, 0); assert.equal(row('vleo').crossing, 1);
    assert.equal(row('sso').crossing, 1); assert.equal(row('upper-leo').crossing, 1); assert.equal(row('leo-top').crossing, 0);
    for (const r of o.bands) assert.ok(r.resident <= r.crossing);
    assert.equal(o.eccentric, 1);
    assert.equal(o.hist.counts.reduce((a, b) => a + b, 0) + o.eccentric + o.belowFloor + o.aboveCeiling, o.total);
});

await ok('occupancy converts the catalogue datum (unconverted is the negative control)', () => {
    // 345 km above WGS-72 is 352 km above the page sphere: station band, not VLEO.
    const o = B.occupancy([rec(345, 345)]);
    assert.equal(o.bands.find((b) => b.id === 'station').resident, 1);
    assert.equal(o.bands.find((b) => b.id === 'vleo').resident, 0);
    const vleo = B.OPS_BANDS.find((b) => b.id === 'vleo');
    assert.ok(345 >= vleo.minKm && 345 < vleo.maxKm, 'unconverted it would be counted in VLEO');
});

const stations = JSON.parse(await readFile(here('./fixtures/station-traffic/celestrak-stations-2026-12-21.json'), 'utf8'))
    .map(normalizeOmmRecord).filter(Boolean);

await ok('real stations catalogue: both crewed stations and everything docked live in the station band', () => {
    const o = B.occupancy(stations);
    const st = o.bands.find((b) => b.id === 'station');
    const atStations = stations.filter((r) => /^(ISS|CSS) \(|POISK|PROGRESS|SOYUZ|DRAGON|CYGNUS|SHENZHOU|TIANZHOU/.test(r.name));
    assert.equal(atStations.length, 14);
    assert.ok(st.resident >= 14, `station band ${st.resident}`);
});

await ok('route: groups fail one at a time, and nothing answering is "expired" with every reason', async () => {
    const ok1 = await occupancyBody({ fetchJson: async (g) => (g === 'active' ? await readFile(here('./fixtures/station-traffic/celestrak-stations-2026-12-21.json'), 'utf8').then(JSON.parse) : []) });
    assert.equal(ok1.freshness, 'fresh');
    assert.equal(ok1.populations[0].total, 17);
    const part = await occupancyBody({ fetchJson: async (g) => { if (g === 'iridium-33-debris') throw new Error('HTTP 503'); return []; } });
    assert.equal(part.freshness, 'stale');
    assert.deepEqual(part.reasons, ['group_failed:iridium-33-debris']);
    assert.equal(part.populations.find((p) => p.id === 'debris').complete, false);
    const dead = await occupancyBody({ fetchJson: async () => { throw new Error('down'); } });
    assert.equal(dead.freshness, 'expired');
    assert.equal(dead.reasons.length, POPULATIONS.flatMap((p) => p.groups).length);
    assert.ok(dead.populations.every((p) => !p.answered));
});

await ok('real catalogue (2026-12-21): the constellation band holds most active satellites; debris is mostly eccentric', async () => {
    const body = JSON.parse(await readFile(here('./fixtures/orbit-bands/occupancy-2026-12-21.json'), 'utf8'));
    assert.equal(body.freshness, 'fresh');
    const act = body.populations.find((p) => p.id === 'active');
    const deb = body.populations.find((p) => p.id === 'debris');
    assert.equal(act.total, 16949); assert.equal(deb.total, 2686);
    const r = (p, id) => p.bands.find((b) => b.id === id);
    assert.equal(r(act, 'constellation').resident, 11102);
    assert.equal(deb.eccentric, 2108);
    for (const p of [act, deb]) {
        for (const b of p.bands) assert.ok(b.resident <= b.crossing);
        assert.equal(p.hist.counts.reduce((a, b) => a + b, 0) + p.eccentric + p.belowFloor + p.aboveCeiling, p.total);
    }
    // The bands the route reports are the kernel's (one table).
    assert.deepEqual(body.bands.map((b) => b.id), B.OPS_BANDS.map((b) => b.id));
});

console.log(`orbit-bands: ${passed} checks passed`);
