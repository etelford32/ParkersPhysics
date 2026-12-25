/**
 * ice-sheet-flow.mjs — the ice sheets' surface flow (js/ice-sheet-flow.js over
 * data/glaciers/icesheets/*, baked by scripts/build-ice-sheet-flow.py from NASA ITS_LIVE).
 *
 * The bake is checked against an INDEPENDENT read of ITS_LIVE: the tracked glaciers' own
 * archive (data/glaciers/glaciers.json — per-glacier windows of the annual composites, with
 * each flowline's projected x/y written by a different baker).
 *
 *  1. polar stereographic ≡ the tracked flowlines' own projected coordinates (controls: a
 *     sphere, the wrong central meridian); identities (round trip, k = 1 on the standard
 *     parallel, k against a finite difference, the pole)
 *  2. the committed files are the ones the index names; the byte code is its own inverse
 *  3. REGISTRATION: speed along the ice-sheet outlets' flowlines agrees with their archive
 *     (control: the grid mirrored east–west)
 *  4. DIRECTION: the baked flow direction follows the flowlines (control: vy's sign flipped)
 *  5. areas with true cell area — printed, pinned as measured, and loosely bounded
 *  6. tracers: reproducible, move along the measured direction at the stated rate, restart
 *     off the ice; the rate is monotonic and NOT proportional (it is disclosed as such)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import * as I from '../js/ice-sheet-flow.js';
import { decodeIndex } from '../js/glacier-engine.js';

const root = new URL('../', import.meta.url);
const index = JSON.parse(fs.readFileSync(new URL('data/glaciers/icesheets/index.json', root)));
const glaciers = decodeIndex(JSON.parse(fs.readFileSync(new URL('data/glaciers/glaciers.json', root))));
let n = 0; const ok = (name) => { n++; console.log(`  ✓ ${name}`); };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// ── 1. projection ────────────────────────────────────────────────────────────
{
    let worst = 0, worstSphere = 0, worstLon0 = 0, pts = 0;
    for (const g of glaciers) {
        if (!I.PROJECTIONS[g.epsg]) continue;
        const f = g.flowline;
        for (let k = 0; k < f.n; k++) {
            const [x, y] = I.project(g.epsg, f.lat[k], f.lon[k]);
            worst = Math.max(worst, Math.hypot(x - f.x[k], y - f.y[k])); pts++;
            // controls
            const p = I.PROJECTIONS[g.epsg], sgn = p.south ? -1 : 1, R = 6371000;
            const rho = 2 * R * Math.tan(Math.PI / 4 - sgn * f.lat[k] * Math.PI / 360) * (1 + Math.sin(Math.abs(p.latTs) * Math.PI / 180)) / 2;
            const lam = sgn * (f.lon[k] - p.lon0) * Math.PI / 180;
            worstSphere = Math.max(worstSphere, Math.hypot(sgn * rho * Math.sin(lam) - f.x[k], -sgn * rho * Math.cos(lam) - f.y[k]));
            const lam2 = sgn * (f.lon[k] - (p.lon0 + 45)) * Math.PI / 180, r2 = Math.hypot(x, y);
            worstLon0 = Math.max(worstLon0, Math.hypot(sgn * r2 * Math.sin(lam2) - f.x[k], -sgn * r2 * Math.cos(lam2) - f.y[k]));
            const [la, lo] = I.unproject(g.epsg, f.x[k], f.y[k]);
            assert(Math.abs(la - f.lat[k]) < 2e-5 && Math.abs(lo - f.lon[k]) < 1e-4, `${g.id}: inverse`);
        }
    }
    assert(pts > 300, `flowline points in the two projections: ${pts}`);
    // the archive stores lat/lon to 1e-5° (≈ 1.1 m) and x/y to the metre
    assert(worst < 3, `projection within 3 m of the tracked flowlines (worst ${worst.toFixed(2)} m over ${pts} points)`);
    assert(worstSphere > 1000, `NEGATIVE CONTROL: a spherical Earth misses by km (${(worstSphere / 1000).toFixed(1)} km)`);
    assert(worstLon0 > 1e5, 'NEGATIVE CONTROL: the wrong central meridian is caught');
    for (const epsg of [3031, 3413]) {
        const p = I.PROJECTIONS[epsg];
        assert(Math.abs(I.scaleFactor(epsg, p.latTs) - 1) < 1e-12, 'k = 1 on the standard parallel');
        const pole = I.project(epsg, p.south ? -90 : 90, 12);
        assert(Math.hypot(...pole) < 1e-6, 'the pole is the origin');
        for (const lat of [p.south ? -62 : 62, p.latTs, p.south ? -85 : 85, p.south ? -89.9 : 89.9]) {
            const d = 1e-4, a = I.project(epsg, lat - d, 30), b = I.project(epsg, lat + d, 30);
            const s = Math.sin(lat * Math.PI / 180), e2 = 2 / 298.257223563 - (1 / 298.257223563) ** 2;
            const M = 6378137 * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5);
            const kFd = Math.hypot(b[0] - a[0], b[1] - a[1]) / (M * 2 * d * Math.PI / 180);
            assert(Math.abs(kFd - I.scaleFactor(epsg, lat)) < 2e-6, `k at ${lat}° matches a finite difference`);
        }
        assert(Math.abs(I.scaleFactor(epsg, 90) - I.scaleFactor(epsg, 89.9999)) < 1e-6, 'k is continuous at the pole');
        for (const [la, lo] of [[p.south ? -70 : 70, 0], [p.south ? -80 : 80, 179.5], [p.south ? -66 : 61, -120]]) {
            const [la2, lo2] = I.unproject(epsg, ...I.project(epsg, la, lo));
            assert(Math.abs(la2 - la) < 1e-9 && Math.abs(lo2 - lo) < 1e-9, 'round trip');
        }
    }
    // orientation: in 3031 the Greenwich meridian is up and 90° E is right; in 3413 45° W is down
    assert(I.project(3031, -80, 0)[1] > 0 && Math.abs(I.project(3031, -80, 0)[0]) < 1e-6 && I.project(3031, -80, 90)[0] > 0);
    assert(I.project(3413, 70, -45)[1] < 0 && Math.abs(I.project(3413, 70, -45)[0]) < 1e-6 && I.project(3413, 70, 45)[0] > 0);
    console.log(`MEASURE proj_worst_m ${worst.toFixed(2)}`);
    ok(`polar stereographic ≡ ${pts} tracked flowline points to ${worst.toFixed(2)} m (sphere ${(worstSphere / 1000).toFixed(1)} km — caught)`);
}

// ── 2. files ────────────────────────────────────────────────────────────────
const sheets = {};
{
    assert.equal(index.format, 'ice-sheet-flow-v1');
    for (const m of index.sheets) {
        const gz = fs.readFileSync(new URL(`data/glaciers/icesheets/${m.file}`, root));
        assert.equal(crypto.createHash('sha256').update(gz).digest('hex'), m.sha256, `${m.id}: the committed file is the one the index names`);
        assert(gz.length < 2.2e6, `${m.id}: download stays under 2.2 MB (${(gz.length / 1e6).toFixed(2)})`);
        const s = sheets[m.id] = I.decodeSheet(m, new Uint8Array(zlib.gunzipSync(gz)), index.encoding);
        assert(I.PROJECTIONS[s.epsg], 'known projection');
        let measured = 0, ice = 0, bad = 0;
        for (let k = 0; k < s.nx * s.ny; k++) { measured += s.speed[k] > 0; ice += s.cls[k] > 0; bad += s.cls[k] > 2; }
        assert.equal(measured, m.measured_cells); assert.equal(ice, m.ice_cells); assert.equal(bad, 0);
        assert.throws(() => I.decodeSheet(m, new Uint8Array(10), index.encoding), /expected/);
    }
    for (let b = 1; b < 256; b++) assert.equal(I.byteOfSpeed(I.speedOfByte(b, 4.3), 4.3), b, 'the byte code is its own inverse');
    assert(Number.isNaN(I.speedOfByte(0, 4.3)), 'byte 0 is no measurement, never 0 m/yr');
    assert.equal(I.sampleAt(sheets.antarctica, 10, 0), null); assert.equal(I.sampleAt(sheets.greenland, -80, 0), null);
    ok('files match the index; the byte code round-trips; outside the grid is null');
}

// ── 3 + 4. against the tracked glaciers' archive ─────────────────────────────
{
    const mirrored = (s) => { const m = { ...s, speed: new Uint8Array(s.speed.length), dir: s.dir, cls: s.cls };
        for (let j = 0; j < s.ny; j++) for (let i = 0; i < s.nx; i++) m.speed[j * s.nx + i] = s.speed[j * s.nx + (s.nx - 1 - i)]; return m; };
    const ratios = [], ratiosMirror = [], dAng = [], dAngFlip = [], per = {};
    for (const g of glaciers) {
        if (g.kind !== 'ice-sheet outlet') continue;
        const s = g.epsg === 3031 ? sheets.antarctica : g.epsg === 3413 ? sheets.greenland : null;
        assert(s, `${g.id}: an ice-sheet outlet lies in one of the two grids`);
        const f = g.flowline, sm = mirrored(s), mine = [];
        for (let k = 1; k < f.n - 1; k++) {
            const v0 = g.climatology.v0[k];
            if (!(v0 > 100)) continue;
            const a = I.sampleAt(s, f.lat[k], f.lon[k]), b = I.sampleAt(sm, f.lat[k], f.lon[k]);
            if (a && a.v > 0) {
                ratios.push(a.v / v0); mine.push(a.v / v0);
                const tang = Math.atan2(f.y[k + 1] - f.y[k - 1], f.x[k + 1] - f.x[k - 1]);
                const d = (x) => Math.abs(((x - tang + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180 / Math.PI;
                dAng.push(d(a.angle)); dAngFlip.push(d(-a.angle));
            }
            ratiosMirror.push(b && b.v > 0 ? b.v / v0 : 0);
        }
        per[g.id] = mine.length ? +median(mine).toFixed(2) : null;
    }
    console.log('    sheet speed ÷ archive v0, median per outlet:', JSON.stringify(per));
    assert(ratios.length > 150, `comparable flowline points: ${ratios.length}`);
    const mr = median(ratios), mm = median(ratiosMirror), within = ratios.filter(r => r > 0.5 && r < 2).length / ratios.length;
    console.log(`MEASURE outlet_speed_ratio ${mr.toFixed(3)}`); console.log(`MEASURE outlet_within_2x ${(100 * within).toFixed(1)}`);
    assert(mr > 0.75 && mr < 1.25, `median sheet/archive speed ratio ${mr.toFixed(3)} (a ${(sheets.antarctica.grid.dx_m / 1000).toFixed(1)} km cell against a 120 m point)`);
    assert(within > 0.85, `${(100 * within).toFixed(0)} % of points within a factor 2`);
    assert(mm < 0.5, `NEGATIVE CONTROL: the east–west mirrored grid reads ${mm.toFixed(3)} of the archive`);
    const ma = median(dAng), mf = median(dAngFlip);
    console.log(`MEASURE outlet_direction_deg ${ma.toFixed(1)}`);
    assert(ma < 12, `the baked direction follows the flowlines (median ${ma.toFixed(1)}° off)`);
    assert(mf > 45, `NEGATIVE CONTROL: with vy's sign flipped it is ${mf.toFixed(0)}° off`);
    ok(`registration: speed ×${mr.toFixed(2)} of the archive (${ratios.length} points, mirror ×${mm.toFixed(2)}); direction ${ma.toFixed(1)}° (flipped ${mf.toFixed(0)}°)`);
}

// ── 5. areas ─────────────────────────────────────────────────────────────────
{
    const a = I.sheetStats(sheets.antarctica), g = I.sheetStats(sheets.greenland);
    // the page's fast path (scale read from a table by map radius) is the exact per-cell computation
    for (const [fast, sh] of [[a, sheets.antarctica], [g, sheets.greenland]]) {
        const ex = I.sheetStats(sh, { exact: true });
        for (const key of ['grounded', 'floating', 'measured']) assert.ok(Math.abs(fast[key] - ex[key]) <= 1e-8 * Math.max(1, ex[key]), `${sh.id} ${key}: table ${fast[key]} vs exact ${ex[key]}`);
        assert.equal(fast.p50, ex.p50); assert.equal(fast.p99, ex.p99); assert.equal(fast.maxSpeed, ex.maxSpeed);
    }
    // NEGATIVE CONTROL: a 4-entry table is not the projection
    { const k4 = I.scaleByRadius(3031, 3.6e6, 4), kx = I.scaleFactor(3031, I.unproject(3031, 1.3e6, 0)[0]); assert.ok(Math.abs(k4(1.3e6) - kx) > 1e-4, 'coarse table differs'); }
    for (const [id, s] of [['antarctica', a], ['greenland', g]]) {
        console.log(`    ${id}: grounded ${(s.grounded / 1e6).toFixed(3)} M km², floating ${(s.floating / 1e6).toFixed(3)} M km², measured ${(100 * s.measuredShare).toFixed(1)} %, ` +
            `median ${s.p50.toFixed(1)} m/yr, p99 ${s.p99.toFixed(0)}, max ${s.maxSpeed.toFixed(0)}; > 100 m/yr: ${(s.fast[1].km2 / 1e6).toFixed(3)} M km²`);
        assert(s.fast[0].km2 >= s.fast[1].km2 && s.fast[1].km2 >= s.fast[2].km2, 'faster bands are subsets');
        assert(s.measured <= s.ice + 1e-6);
    }
    // Commonly quoted areas, FROM MEMORY (unverified): Antarctica ~12.3 M km² grounded + ~1.5–1.6 M km² of
    // ice shelves; Greenland's ice sheet ~1.71 M km² (this mask also holds its peripheral glaciers). Loose
    // bounds only — a grid read at the wrong scale lands far outside them.
    // MEASURED 2026-12-25: ITS_LIVE's land-ice mask holds 11.40 M km² of grounded Antarctic ice — ~7 % under
    // the remembered figure — because the mosaic (mask included) is EMPTY round the pole, beyond its
    // satellites' orbits: `poleGap` measures the circle inside that hole at 0.82 M km² south of 85.4° S, and mask + hole
    // is 12.22 M km² (checked below). Greenland's mask holds no floating ice at this overview (recorded,
    // not explained). The page prints areas as "in ITS_LIVE's mask", and the hole as "not covered".
    const gap = I.poleGap(sheets.antarctica);
    console.log(`    antarctic pole gap: south of ${gap.edgeLatDeg.toFixed(2)}°, ${(gap.km2 / 1e6).toFixed(3)} M km²`);
    assert(gap && gap.edgeLatDeg < -84 && gap.edgeLatDeg > -88, 'the hole starts between 84° and 88° S');
    const cap = 2 * Math.PI * 6371 ** 2 * (1 - Math.sin(-gap.edgeLatDeg * Math.PI / 180));
    assert(Math.abs(gap.km2 - cap) / cap < 0.03, `the hole's area is a polar cap's (${(gap.km2 / 1e6).toFixed(3)} vs ${(cap / 1e6).toFixed(3)} M km² on a sphere)`);
    assert(a.grounded + gap.km2 > 11.8e6 && a.grounded + gap.km2 < 12.7e6, `grounded mask + pole hole = ${((a.grounded + gap.km2) / 1e6).toFixed(2)} M km²`);
    assert.equal(I.poleGap(sheets.greenland), null, 'Greenland\'s grid does not hold the pole: no gap is claimed there');
    for (let k = 0; k < sheets.antarctica.nx * sheets.antarctica.ny; k++) {     // no measured cell lies inside the hole
        if (!sheets.antarctica.speed[k]) continue;
        const [x, y] = I.xyOfPixel(sheets.antarctica, (k % sheets.antarctica.nx) + 0.5, Math.floor(k / sheets.antarctica.nx) + 0.5);
        assert(Math.hypot(x, y) >= gap.rhoM, 'a measured cell inside the pole gap'); }
    console.log(`MEASURE antarctica_pole_gap_Mkm2 ${(gap.km2 / 1e6).toFixed(3)}`);
    assert(a.grounded > 10.8e6 && a.grounded < 13e6, `Antarctic grounded ice ${(a.grounded / 1e6).toFixed(2)} M km²`);
    assert(a.floating > 1.2e6 && a.floating < 1.9e6, `Antarctic floating ice ${(a.floating / 1e6).toFixed(2)} M km²`);
    assert(g.ice > 1.6e6 && g.ice < 2.0e6, `Greenland ice ${(g.ice / 1e6).toFixed(2)} M km²`);
    // NEGATIVE CONTROL: the same sum without the projection's area factor
    const flat = sheets.antarctica.cls.reduce((n2, c) => n2 + (c > 0), 0) * sheets.antarctica.grid.dx_m * sheets.antarctica.grid.dy_m / 1e6;
    assert(Math.abs(flat - a.ice) / a.ice > 0.015, `control: ignoring k² changes the Antarctic area by ${(100 * (flat - a.ice) / a.ice).toFixed(1)} %`);
    assert(a.measuredShare > 0.9, 'most of Antarctica is measured');
    console.log(`MEASURE antarctica_ice_Mkm2 ${(a.ice / 1e6).toFixed(3)}`); console.log(`MEASURE greenland_ice_Mkm2 ${(g.ice / 1e6).toFixed(3)}`);
    ok('areas use true cell area and land inside the commonly quoted figures');
}

// ── 6. tracers ───────────────────────────────────────────────────────────────
{
    const s = sheets.greenland;
    const A = I.makeTracers(s, 400, 7), B = I.makeTracers(s, 400, 7), C = I.makeTracers(s, 400, 8);
    for (let k = 0; k < 30; k++) { I.stepTracers(s, A, 0.05); I.stepTracers(s, B, 0.05); I.stepTracers(s, C, 0.05); }
    assert.deepEqual(Array.from(A.px), Array.from(B.px), 'same seed, same field');
    assert.notDeepEqual(Array.from(A.px), Array.from(C.px), 'another seed, another field');
    for (let i = 0; i < A.n; i++) { const k = Math.floor(A.py[i]) * s.nx + Math.floor(A.px[i]); assert(s.speed[k] && s.cls[k] || A.age[i] > 0, 'tracers live on measured ice'); }
    // a uniform synthetic field: every tracer moves along the stated direction at the stated rate
    const nx = 40, ny = 40, u = { id: 'u', epsg: 3413, nx, ny, logMax: 4.3, grid: { nx, ny, x_left_m: 0, y_top_m: 0, dx_m: 2000, dy_m: 2000 },
        speed: new Uint8Array(nx * ny).fill(I.byteOfSpeed(3000, 4.3)), dir: new Uint8Array(nx * ny).fill(64), cls: new Uint8Array(nx * ny).fill(1) };   // 64/256 turn = +y = up
    const T = I.makeTracers(u, 1, 3); T.px[0] = 20.5; T.py[0] = 30.5; T.age[0] = 0; T.life[0] = 99;
    I.stepTracers(u, T, 0.1);
    const r = I.tracerRate(I.speedOfByte(u.speed[0], 4.3));
    assert(Math.abs(T.px[0] - 20.5) < 1e-4, 'no sideways motion');
    assert(Math.abs((30.5 - T.py[0]) * 2 - r * I.TRACER.kmPerSecond * 0.1) < 1e-3, 'moves up the grid by rate × km/s × dt');
    T.px[0] = 39.9; T.py[0] = 0.01; T.age[0] = 0; I.stepTracers(u, T, 1);   // leaves the grid → restarts inside
    I.stepTracers(u, T, 0.001);
    assert(T.px[0] >= 0 && T.px[0] < nx && T.py[0] >= 0 && T.py[0] < ny, 'a tracer that leaves the ice starts again on it');
    let last = 0; for (const v of [0.5, 1, 3, 10, 100, 1000, 3000, 9000]) { const q = I.tracerRate(v); assert(q >= last && q <= 1); last = q; }
    assert.equal(I.tracerRate(NaN), 0);
    assert(I.tracerRate(3000) / I.tracerRate(3) < 10, 'the rate is LOG-compressed: ×1000 in speed is under ×10 in rate (disclosed on the page)');
    ok('tracers: reproducible, along the measured direction, restart off the ice; rate monotonic and log-compressed');
}
console.log(`ice-sheet-flow: ${n} groups passed`);
