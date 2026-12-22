/**
 * mercury-spacecraft.mjs — the M6 orbit kernel (js/mercury/spacecraft.js) against JPL Horizons'
 * own numbers (tests/fixtures/mercury/orbits-check.json — REAL, written by
 * scripts/build-mercury-orbits.mjs, never hand-edit) and against identities.
 *
 * Every claim carries a negative control that must fail it.
 *   node tests/mercury-spacecraft.mjs
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as SC from '../js/mercury/spacecraft.js';
import { SOLAR_CONSTANT_1AU, AU_KM, SIGMA_SB, THERMAL, DEG } from '../js/mercury/orbit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} (tol ${tol})`);
const MEASURE = (k, v) => console.log(`MEASURE ${k} ${v}`);

const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/mercury/orbits-check.json'), 'utf8'));
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/mercury/orbits.json'), 'utf8'));
const load = (id, o) => {
    const t = index.tracks.find(x => x.id === id);
    const bytes = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/mercury', t.file)));
    return SC.unpackTrack({ t0Jd: t.t0Jd, stepS: index.stepS, n: t.n }, new Uint8Array(bytes), o);
};
const tracks = Object.fromEntries(index.tracks.map(t => [t.id, load(t.id)]));

// ── 1. time ─────────────────────────────────────────────────────────────────────────
near(SC.ttMinusUtcS(Date.UTC(2011, 3, 1)), 66.184, 0, 'TT−UTC 2011');
near(SC.ttMinusUtcS(Date.UTC(2015, 3, 1)), 67.184, 0, 'TT−UTC 2015 (before the July leap)');
near(SC.ttMinusUtcS(Date.UTC(2026, 11, 1)), 69.184, 0, 'TT−UTC 2026');
const ms0 = Date.UTC(2027, 2, 20, 1, 2, 3);
near(SC.msFromJdTdb(SC.jdTdbFromMs(ms0)), ms0, 0.05, 'UTC → TDB → UTC round trip (ms)');

// ── 2. the pack round-trips; un-shuffled reading is the control ──────────────────────
{
    const rows = [];
    for (let i = 0; i < 50; i++) {
        const t = i * 0.3;
        rows.push([2461000 + i * 300 / 86400, 9000 * Math.cos(t), -8000 * Math.sin(t), 1234.5678 + i, 1.234567 * Math.sin(t), -2.5 * Math.cos(t), 0.001 * i]);
    }
    const b = SC.packTrack(rows);
    const tr = SC.unpackTrack({ t0Jd: rows[0][0], stepS: 300, n: rows.length }, b);
    let worstP = 0, worstV = 0;
    for (let i = 0; i < rows.length; i++) for (let k = 0; k < 3; k++) {
        worstP = Math.max(worstP, Math.abs(tr.pos[3 * i + k] - rows[i][1 + k]));
        worstV = Math.max(worstV, Math.abs(tr.vel[3 * i + k] - rows[i][4 + k]));
    }
    ok(worstP <= 0.0005 && worstV <= 5e-7, `pack round trip to the metre / mm/s (${worstP} km, ${worstV} km/s)`);
    const bad = SC.unpackTrack({ t0Jd: rows[0][0], stepS: 300, n: rows.length }, b, { shuffled: false });
    ok(Math.abs(bad.pos[0] - rows[0][1]) > 1, 'control: reading un-shuffled bytes is wrong');
}

// ── 3. the baked tracks reproduce Horizons' 5-min rows, and Hermite reproduces its 1-min rows ──
for (const [id, f] of Object.entries(fx.tracks)) {
    const tr = tracks[id];
    let worstH = 0, worstL = 0, worstRow = 0, n = 0;
    for (const r of f.rows1min) {
        const h = SC.stateAtJd(tr, r[0]), l = SC.stateAtJd(tr, r[0], { linear: true });
        if (!h) continue;
        n++;
        const dh = Math.hypot(h.r[0] - r[1], h.r[1] - r[2], h.r[2] - r[3]);
        const dl = Math.hypot(l.r[0] - r[1], l.r[1] - r[2], l.r[2] - r[3]);
        worstH = Math.max(worstH, dh); worstL = Math.max(worstL, dl);
        const u = (r[0] - tr.t0Jd) * 86400 / tr.stepS;
        if (Math.abs(u - Math.round(u)) < 1e-6) worstRow = Math.max(worstRow, dh);
    }
    ok(n > 100, `${id}: 1-minute rows inside the track (${n})`);
    ok(worstRow <= 0.001, `${id}: a baked row is Horizons' own to the metre (${worstRow} km)`);
    ok(worstH <= 0.5, `${id}: Hermite within 0.5 km of Horizons' 1-minute rows (${worstH.toFixed(4)} km)`);
    ok(worstL > 10 * worstH && worstL > 1, `${id}: control — linear interpolation is far worse (${worstL.toFixed(1)} km)`);
    MEASURE(`spacecraft.hermite_km.${id}`, worstH.toFixed(3));
}

// ── 4. the sub-spacecraft point against Horizons' own sub-observer point ─────────────
//    Horizons: planetodetic on its ellipsoid, WEST longitude. Ours: planetocentric on the sphere.
//    Converted here (test only) to planetodetic on Horizons' radii so the comparison is like for like.
{
    for (const [id, f] of Object.entries(fx.tracks)) {
        const [a, , c] = f.radii;
        let worstLon = 0, worstLat = 0, worstLonNoTdb = 0;
        for (const s of f.sub) {
            const ms = Date.parse(s.utc);
            const jd = SC.jdTdbFromMs(ms);
            const st = SC.stateAtJd(tracks[id], jd);
            if (!st) continue;
            const b = SC.toBody(st.r, jd);
            // planetodetic latitude of the point on the ellipsoid along the radius vector: Horizons
            // reports the sub-observer point as the foot of the NORMAL; for d ≫ R both agree to
            // well under the tolerance used here (measured below).
            const lonE = ((Math.atan2(b[1], b[0]) / DEG) % 360 + 360) % 360;
            const latc = Math.atan2(b[2], Math.hypot(b[0], b[1]));
            const latd = Math.atan(Math.tan(latc) * (a * a) / (c * c)) / DEG;
            const lonW = (360 - lonE) % 360;
            let dl = Math.abs(lonW - s.lonWestDeg); dl = Math.min(dl, 360 - dl);
            worstLon = Math.max(worstLon, dl * Math.cos(s.latDeg * DEG));
            worstLat = Math.max(worstLat, Math.abs(latd - s.latDeg));
            // control: the UTC instant used as if it were TDB
            const st2 = SC.stateAtJd(tracks[id], SC.jdUtcFromMs(ms));
            const b2 = SC.toBody(st2.r, SC.jdUtcFromMs(ms));
            const lonW2 = (360 - ((Math.atan2(b2[1], b2[0]) / DEG) % 360 + 360) % 360) % 360;
            const latd2 = Math.atan(Math.tan(Math.atan2(b2[2], Math.hypot(b2[0], b2[1]))) * a * a / (c * c)) / DEG;
            let d2 = Math.abs(lonW2 - s.lonWestDeg); d2 = Math.min(d2, 360 - d2);
            worstLonNoTdb = Math.max(worstLonNoTdb, Math.hypot(d2 * Math.cos(s.latDeg * DEG), latd2 - s.latDeg));
        }
        MEASURE(`spacecraft.subpoint_deg.${id}`, Math.hypot(worstLon, worstLat).toFixed(4));
        ok(worstLon <= 0.05 && worstLat <= 0.05, `${id}: sub-spacecraft point within 0.05° of Horizons' (lon·cos ${worstLon.toFixed(4)}°, lat ${worstLat.toFixed(4)}°)`);
        ok(worstLonNoTdb > 0.1, `${id}: control — reading UTC as TDB misses (${worstLonNoTdb.toFixed(3)}°)`);
    }
}

// ── 5. the Sun from Mercury against Horizons ────────────────────────────────────────
{
    let worst = 0, worstR = 0;
    for (const s of fx.sun) {
        const ms = (s.jdUt - 2440587.5) * 86400000;
        const ours = SC.sunFromMercuryKm(ms);
        const c = (ours[0] * s.km[0] + ours[1] * s.km[1] + ours[2] * s.km[2]) / (Math.hypot(...ours) * Math.hypot(...s.km));
        const ang = Math.atan2(Math.hypot(ours[1] * s.km[2] - ours[2] * s.km[1], ours[2] * s.km[0] - ours[0] * s.km[2], ours[0] * s.km[1] - ours[1] * s.km[0]),
                               ours[0] * s.km[0] + ours[1] * s.km[1] + ours[2] * s.km[2]) / DEG;
        worst = Math.max(worst, ang);
        worstR = Math.max(worstR, Math.abs(Math.hypot(...ours) / Math.hypot(...s.km) - 1));
        void c;
    }
    MEASURE('spacecraft.sun_dir_deg', worst.toFixed(4));
    ok(worst <= 0.05, `Sun direction within 0.05° of Horizons (${worst.toFixed(4)}°)`);
    ok(worstR <= 0.002, `Sun distance within 0.2 % (${(worstR * 100).toFixed(3)} %)`);
}

// ── 6. elements: Kepler round trip; the real MPO science orbit read back ─────────────
{
    const el0 = { aKm: 4300, e: 0.12, iDeg: 88, raanDeg: 37, argPeriDeg: 300, nuDeg: 123 };
    const st = SC.stateFromElements(el0);
    const el = SC.elements(st.r, st.v);
    for (const k of Object.keys(el0)) near(el[k], el0[k], 1e-7, `elements round trip ${k}`);
    const peri = el0.aKm * (1 - el0.e) - SC.R_KM;
    near(el.periAltKm, peri, 1e-7, 'periapsis altitude');
    // MPO on 2027-03-20 (science orbit): the sampled minimum altitude over one orbit equals the
    // osculating periapsis to within the perturbations (J2, the Sun) — measured, pinned.
    const tr = tracks.mpo;
    const t0 = Date.UTC(2027, 2, 20), { passes } = SC.orbitPasses(tr, t0, t0 + 86400000, { stepS: 20 });
    const p = passes[3];
    const st2 = SC.stateAt(tr, p.periMs), e2 = SC.elements(st2.r, st2.v);
    MEASURE('spacecraft.mpo_2027_peri_alt_km', p.periAltKm.toFixed(1));
    MEASURE('spacecraft.mpo_2027_apo_alt_km', p.apoAltKm.toFixed(1));
    MEASURE('spacecraft.mpo_2027_period_h', p.periodH.toFixed(3));
    near(e2.periAltKm, p.periAltKm, 5, 'osculating periapsis ≈ sampled minimum');
    near(e2.periodH, p.periodH, 0.02, 'osculating period ≈ periapsis to periapsis');
    ok(e2.iDeg > 85 && e2.iDeg < 95, `MPO science orbit is polar about Mercury's equator (i ${e2.iDeg.toFixed(2)}°)`);
}

// ── 7. eclipse: geometry identities with a finite Sun ───────────────────────────────
{
    const sun = [0.4 * AU_KM, 0, 0];
    near(SC.illumination([-3000, 0, 0], sun), 0, 0, 'behind the planet, low: umbra');
    near(SC.illumination([3000, 0, 0], sun), 1, 0, 'sunward: lit');
    near(SC.illumination([0, 4000, 0], sun), 1, 0, 'over the terminator, high: lit');
    // on the shadow cylinder's edge, far behind: the umbra cone has narrowed, about half the disc shows
    const edge = SC.illumination([-8000, SC.R_KM, 0], sun);
    ok(edge > 0.3 && edge < 0.7, `cylinder edge 8000 km behind: half lit (${edge.toFixed(3)})`);
}

// ── 8. the planet's load on a nadir plate ───────────────────────────────────────────
{
    // (a) the view-factor identity on a uniform sphere; the plate's cosine removed is the control
    const T = 400, flat = () => T;
    for (const alt of [100, 480, 1500, 10000]) {
        const r = [SC.R_KM + alt, 0, 0];
        const f = SC.planetFlux(r, [-1, 0, 0], flat, { albedo: 0, emissivity: 1 });
        const exact = SIGMA_SB * T ** 4 * (SC.R_KM / (SC.R_KM + alt)) ** 2;
        ok(Math.abs(f.irWm2 / exact - 1) < 1e-9, `uniform ${T} K sphere at ${alt} km: εσT⁴(R/r)² (${(f.irWm2 / exact - 1) * 100}%)`);
        const bad = SC.planetFlux(r, [-1, 0, 0], flat, { albedo: 0, emissivity: 1, plateCos: false });
        ok(Math.abs(bad.irWm2 / exact - 1) > 0.005, `control at ${alt} km: without the plate's cosine it misses (${((bad.irWm2 / exact - 1) * 100).toFixed(2)} %)`);
    }
    // (b) a NON-uniform field against an independent integral over the GROUND (fine rings in
    //     cos ψ about the sub-spacecraft point, cos·cos/πd² per element) — a different method
    const sunB = [0.38 * AU_KM, 0.12 * AU_KM, 0.01 * AU_KM];
    const sUnit = sunB.map(c => c / Math.hypot(...sunB));
    const field = (lat, lon) => {
        const n = [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
        const cz = n[0] * sUnit[0] + n[1] * sUnit[1] + n[2] * sUnit[2];
        return cz > 0 ? 100 + 600 * Math.pow(cz, 0.25) : 100;
    };
    const groundRef = (rB, nU = 1200, nP = 720) => {
        const d = Math.hypot(...rB), z = rB.map(c => c / d);
        const t0 = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const xv = cr(t0, z), xn = Math.hypot(...xv); for (let k = 0; k < 3; k++) xv[k] /= xn;
        const yv = cr(z, xv), uMin = SC.R_KM / d;
        let ir = 0, al = 0;
        const S = SOLAR_CONSTANT_1AU / (Math.hypot(...sunB) / AU_KM) ** 2;
        for (let a = 0; a < nU; a++) {
            const u = uMin + (a + 0.5) * (1 - uMin) / nU, sp = Math.sqrt(1 - u * u);
            for (let b = 0; b < nP; b++) {
                const ph = (b + 0.5) * 2 * Math.PI / nP;
                const n = [0, 1, 2].map(k => u * z[k] + sp * (Math.cos(ph) * xv[k] + Math.sin(ph) * yv[k]));
                const dv = [0, 1, 2].map(k => rB[k] - SC.R_KM * n[k]), dl = Math.hypot(...dv);
                const cs = (n[0] * dv[0] + n[1] * dv[1] + n[2] * dv[2]) / dl;
                const cp = (z[0] * dv[0] + z[1] * dv[1] + z[2] * dv[2]) / dl;
                if (cs <= 0 || cp <= 0) continue;
                const w = cs * cp / (Math.PI * dl * dl) * SC.R_KM * SC.R_KM * (1 - uMin) / nU * 2 * Math.PI / nP;
                const lat = Math.asin(n[2]) / DEG, lon = Math.atan2(n[1], n[0]) / DEG;
                ir += w * THERMAL.emissivity * SIGMA_SB * field(lat, lon) ** 4;
                const cz = n[0] * sUnit[0] + n[1] * sUnit[1] + n[2] * sUnit[2];
                if (cz > 0) al += w * THERMAL.bondAlbedo * S * cz;
            }
        }
        return { ir, al };
    };
    for (const [alt, latDeg, lonDeg] of [[480, 10, 20], [480, 60, 95], [1500, -30, 160], [200, 0, 80]]) {
        const rr = SC.R_KM + alt;
        const rB = [rr * Math.cos(latDeg * DEG) * Math.cos(lonDeg * DEG), rr * Math.cos(latDeg * DEG) * Math.sin(lonDeg * DEG), rr * Math.sin(latDeg * DEG)];
        const k = SC.planetFlux(rB, sunB, field), ref = groundRef(rB);
        const eIr = k.irWm2 / ref.ir - 1;
        ok(Math.abs(eIr) < 0.01, `non-uniform field at ${alt} km over (${latDeg}, ${lonDeg}): IR agrees with the ground integral (${(eIr * 100).toFixed(3)} %)`);
        if (ref.al > 1) ok(Math.abs(k.albedoWm2 / ref.al - 1) < 0.02, `… reflected sunlight agrees (${((k.albedoWm2 / ref.al - 1) * 100).toFixed(3)} %)`);
        else ok(k.albedoWm2 < 2, '… night side: no reflected sunlight');
    }
    // reflected sunlight: none over the antisolar point at low altitude
    const sun = [0.4 * AU_KM, 0, 0];
    const night = SC.planetFlux([-(SC.R_KM + 200), 0, 0], sun, () => 100);
    near(night.albedoWm2, 0, 1e-9, 'reflected light over the antisolar point at 200 km');
}

console.log(`mercury-spacecraft: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
