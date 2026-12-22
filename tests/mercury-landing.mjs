// Gate for js/mercury/landing.js — the landing-site screen (plan M6, second slice).
// Identities against the kernels it reads (surface.js slopeAt, thermal.js columns, the Sun's
// geometry), each with a negative control, then the screen on MESSENGER's real DEM.
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as S from '../js/mercury/surface.js';
import * as TH from '../js/mercury/thermal.js';
import * as L from '../js/mercury/landing.js';

let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error('  ✗ ' + m); } };
const DEG = Math.PI / 180;

const DIR = new URL('../data/mercury/', import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL('surface.json', DIR)));
const g = S.decodeDem(meta.dem, zlib.gunzipSync(fs.readFileSync(new URL(meta.dem.file, DIR))));

// 1 ─ node slopes ARE surface.js slopeAt at the nodes
{
    const sl = L.nodeSlopes(g);
    let worst = 0, ctl = 0, rng = 7;
    const rand = () => (rng = (rng * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 400; k++) {
        const j = 1 + Math.floor(rand() * (g.ny - 2)), i = Math.floor(rand() * g.nx);
        const lat = 90 - (j + 0.5) * 180 / g.ny, lon = -180 + (i + 0.5) * 360 / g.nx;
        const ref = S.slopeAt(g, lat, lon).slopeDeg;
        worst = Math.max(worst, Math.abs(sl[j * g.nx + i] - ref));
        // control: the slope with the east step NOT shortened by cos φ
        const dLon = 360 / g.nx, gE = (S.elevationAt(g, lat, lon + dLon) - S.elevationAt(g, lat, lon - dLon)) / (2 * dLon * DEG * S.R_SURFACE_KM * 1e3);
        const gN = (S.elevationAt(g, lat + 180 / g.ny, lon) - S.elevationAt(g, lat - 180 / g.ny, lon)) / (2 * 180 / g.ny * DEG * S.R_SURFACE_KM * 1e3);
        ctl = Math.max(ctl, Math.abs(Math.atan(Math.hypot(gE, gN)) / DEG - ref));
    }
    ok(worst < 1e-4, `node slopes equal slopeAt at 400 nodes (worst ${worst.toExponential(1)}°)`);
    ok(ctl > 0.1, `control: no cos φ on the east step misses by ${ctl.toFixed(2)}°`);
}

// 2 ─ cell areas add up to the sphere; centres
{
    let A = 0; for (let j = 0; j < L.GRID.ny; j++) A += L.cellAreaKm2(j) * L.GRID.nx;
    const sphere = 4 * Math.PI * S.R_SURFACE_KM ** 2;
    ok(Math.abs(A / sphere - 1) < 1e-12, `cell areas sum to 4πR² (${(A / 1e6).toFixed(3)} M km²)`);
    const c = L.cellCentre(0, 0); ok(c.latDeg === 89.5 && c.lonDeg === -179.5, 'cell (0,0) is the NW corner');
}

// 3 ─ landing light: the sorted-table count equals direct sampling of sin e = cos φ cos(λ − λ☉)
{
    const light = L.lightTables(L.LIGHT_STEPS), sun = TH.sunTable(L.LIGHT_STEPS);
    let worst = 0, ctl = 0;
    for (const [lat, lon, lo, hi] of [[0.5, 0.5, 5, 30], [45.5, 90.5, 5, 30], [-61.5, -5.5, 5, 30], [70.5, 137.5, 2, 15], [27.5, 237.5, 10, 45]]) {
        let cnt = 0, cntC = 0;
        for (const r of sun) {
            const cz = Math.cos(lat * DEG) * Math.cos((lon - r.lonSS) * DEG);
            const e = Math.asin(cz) / DEG; if (e >= lo && e < hi) cnt++;
            const e2 = Math.asin(Math.cos((lon - r.lonSS) * DEG)) / DEG; if (e2 >= lo && e2 < hi) cntC++;   // control: no cos φ
        }
        const d = cnt / L.LIGHT_STEPS * TH.SOLAR_DAY_DAYS, dc = cntC / L.LIGHT_STEPS * TH.SOLAR_DAY_DAYS;
        const got = L.lightDays(light, lat, lon, lo, hi);
        worst = Math.max(worst, Math.abs(got - d)); ctl = Math.max(ctl, Math.abs(dc - d));
    }
    ok(worst < 0.25, `landing-light days equal direct sampling (worst ${worst.toFixed(3)} d, one step = ${(TH.SOLAR_DAY_DAYS / L.LIGHT_STEPS).toFixed(3)} d)`);
    ok(ctl > 5, `control: dropping cos φ misses by ${ctl.toFixed(1)} d`);
    ok(L.lightDays(light, 89.5, 0, 5, 30) === 0, 'at 89.5° the Sun never reaches 5°: no landing light');
    ok(Math.abs(L.lightDays(light, 0.5, 10.5, -90, 90) - TH.SOLAR_DAY_DAYS) < 1e-9, 'the whole sky window is the whole solar day');
    // the 3:2 lock: λ and λ + 180° have the same light
    ok(Math.abs(L.lightDays(light, 20.5, 30.5, 5, 30) - L.lightDays(light, 20.5, 210.5, 5, 30)) < 1e-9, '3:2 lock: λ and λ+180° share the same days');
}

// 4 ─ daily extremes from the field
const field = TH.computeThermalField();
{
    const ext = L.columnExtremes(field);
    // at a column the lookup is the column's own max
    const li = 3, lj = 4, la = field.lats[li], lo = field.lons[lj];
    let mx = -Infinity; for (let s = 0; s < field.steps; s++) mx = Math.max(mx, field.Ts[(li * field.lons.length + lj) * field.steps + s]);
    ok(Math.abs(L.extremeAt(field, ext, 'max', la, lo) - mx) < 1e-3, `at a field column the peak is the column's own (${mx.toFixed(1)} K)`);
    // off the grid, against a column run there (interpolation error)
    const r = TH.runColumn(25, 37, { steps: field.steps, sun: TH.sunTable(field.steps) });
    let rmx = -Infinity, rmn = Infinity; for (const v of r.Ts) { rmx = Math.max(rmx, v); rmn = Math.min(rmn, v); }
    const gmx = L.extremeAt(field, ext, 'max', 25, 37), gmn = L.extremeAt(field, ext, 'min', 25, 37);
    ok(Math.abs(gmx - rmx) < 6, `peak at 25° N 37° E: interpolated ${gmx.toFixed(1)} K vs a column run there ${rmx.toFixed(1)} K`);
    ok(Math.abs(gmn - rmn) < 6, `coldest at 25° N 37° E: interpolated ${gmn.toFixed(1)} K vs ${rmn.toFixed(1)} K`);
    // the 3:2 lock in the physics: the column at 217° E has the same extremes as 37° E
    const r2 = TH.runColumn(25, 217, { steps: field.steps, sun: TH.sunTable(field.steps) });
    let r2mx = -Infinity; for (const v of r2.Ts) r2mx = Math.max(r2mx, v);
    ok(Math.abs(r2mx - rmx) < 0.5, `3:2 lock: 217° E peaks with 37° E (${r2mx.toFixed(1)} vs ${rmx.toFixed(1)} K)`);
    // the hot pole is hotter than the warm pole
    const hot = L.extremeAt(field, ext, 'max', 0.5, 0.5), warm = L.extremeAt(field, ext, 'max', 0.5, 90.5);
    ok(hot - warm > 80, `hot pole peaks above the warm pole by ${(hot - warm).toFixed(0)} K`);
    console.log(`MEASURE landing_hot_pole_peak_K ${hot.toFixed(1)}`);
    console.log(`MEASURE landing_warm_pole_peak_K ${warm.toFixed(1)}`);
}

// 5 ─ synthetic DEMs: a flat sphere passes the slope test; a 5° tilt fails a 3° limit
{
    const flat = { nx: g.nx, ny: g.ny, z: new Float32Array(g.nx * g.ny) };
    const tilt = { nx: g.nx, ny: g.ny, z: new Float32Array(g.nx * g.ny) };
    const stepN = 180 / g.ny * DEG * S.R_SURFACE_KM * 1e3;
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) tilt.z[j * g.nx + i] = -j * stepN * Math.tan(5 * DEG);
    const pf = L.prepareScreen(flat, null), pt = L.prepareScreen(tilt, null);
    const C = { maxSlopeDeg: 3, minSafeShare: 0.95, minLightDays: 0 };
    const rf = L.screen(pf, C), rt = L.screen(pt, C);
    let failF = 0, passT = 0; for (let c = 0; c < rf.pass.length; c++) { if (rf.fails[c] & 1) failF++; if (!(rt.fails[c] & 1)) passT++; }
    ok(failF === 0, 'flat sphere: no cell fails the slope test');
    ok(passT === 0, `5° tilt: every cell fails a 3° limit (${passT} pass)`);
    const mid = pt.slopeMed[90 * 360 + 10];
    ok(Math.abs(mid - 5) < 1e-3, `5° tilt: median slope reads ${mid.toFixed(4)}°`);
    ok(rf.heatTested === false && !rf.fails.some((f) => f & 2), 'with no heat-flow field the heat test is not applied, and says so');
    // relief of a cell on the tilt: 8 rows of 5.3 km at tan 5°
    const want = 7 * stepN * Math.tan(5 * DEG);
    ok(Math.abs(pt.relief[90 * 360 + 10] - want) < 1, `5° tilt: relief inside a cell ${pt.relief[90 * 360 + 10].toFixed(1)} m = 7 node steps`);
}

// 6 ─ regions: 8-connected, joined across the antimeridian (and not without the wrap)
{
    const prep = { area: Float64Array.from({ length: L.GRID.ny }, (_, j) => L.cellAreaKm2(j)), peakK: null,
                   slopeMed: new Float32Array(L.GRID.nx * L.GRID.ny) };
    const pass = new Uint8Array(L.GRID.nx * L.GRID.ny), res = { pass, safeShare: new Float32Array(pass.length).fill(1), lightDays: new Float32Array(pass.length).fill(20) };
    for (let j = 80; j < 85; j++) { pass[j * 360 + 0] = 1; pass[j * 360 + 359] = 1; }
    pass[100 * 360 + 50] = 1; pass[101 * 360 + 51] = 1;   // diagonal neighbours
    const w = L.regions(prep, res), nw = L.regions(prep, res, { wrap: false });
    ok(w.count === 2, `with the wrap the antimeridian strip is one region (${w.count} regions)`);
    ok(nw.count === 3, `control: without the wrap it splits (${nw.count})`);
    const strip = w.regions.find((r) => r.cells === 10);
    ok(strip && Math.abs(Math.abs(strip.centre.lonDeg) - 180) < 1e-6, `the strip's centre is on 180° (circular mean, ${strip && strip.centre.lonDeg.toFixed(3)})`);
}

// 7 ─ the screen on MESSENGER's DEM
{
    const prep = L.prepareScreen(g, field);
    const res = L.screen(prep);
    const share = res.passArea / res.totalArea;
    ok(res.heatTested, 'the heat test is applied with a field');
    ok(share > 0.10 && share < 0.45, `default limits pass ${(100 * share).toFixed(1)} % of the surface`);
    console.log(`MEASURE landing_pass_share_pct ${(100 * share).toFixed(1)}`);
    // each test bites on its own: loosening one raises the pass share
    const loose = (c) => { const r = L.screen(prep, c); return r.passArea / r.totalArea; };
    ok(loose({ maxSlopeDeg: 90 }) > share && loose({ maxPeakK: 1000 }) > share && loose({ minLightDays: 0 }) > share, 'each of slope, heat and light removes ground on its own');
    // every passing cell meets every limit
    let viol = 0;
    for (let c = 0; c < res.pass.length; c++) if (res.pass[c]) {
        if (res.safeShare[c] < res.criteria.minSafeShare || prep.peakK[c] > res.criteria.maxPeakK || res.lightDays[c] < res.criteria.minLightDays) viol++;
    }
    ok(viol === 0, 'every passing cell meets every limit');
    // tighter is a subset of looser
    const tight = L.screen(prep, { maxSlopeDeg: 2 }); let notSub = 0;
    for (let c = 0; c < res.pass.length; c++) if (tight.pass[c] && !res.pass[c]) notSub++;
    ok(notSub === 0, 'a tighter slope limit passes a subset');
    // the ranked sites
    const sites = L.rankSites(prep, res, { n: 10, minSepKm: 400 });
    ok(sites.length === 10, '10 ranked sites');
    let sorted = true, sepOk = true;
    for (let k = 1; k < sites.length; k++) if (sites[k].slopeMedDeg < sites[k - 1].slopeMedDeg) sorted = false;
    for (let a = 0; a < sites.length; a++) for (let b = a + 1; b < sites.length; b++) {
        const A = sites[a], B = sites[b];
        const c = Math.sin(A.latDeg * DEG) * Math.sin(B.latDeg * DEG) + Math.cos(A.latDeg * DEG) * Math.cos(B.latDeg * DEG) * Math.cos((A.lonDeg - B.lonDeg) * DEG);
        if (Math.acos(Math.min(1, c)) * S.R_SURFACE_KM < 400) sepOk = false;
    }
    ok(sorted, 'sites ranked by median slope');
    ok(sepOk, 'sites at least 400 km apart');
    ok(sites.every((s) => res.pass[L.cellReport(prep, res, s.latDeg, s.lonDeg).j * 360 + L.cellReport(prep, res, s.latDeg, s.lonDeg).i]), 'every site is a passing cell');
    console.log(`MEASURE landing_site1 ${sites[0].latDeg} ${sites[0].lonDeg} slope ${sites[0].slopeMedDeg.toFixed(2)} relief ${sites[0].reliefM}`);
    const rep = L.cellReport(prep, res, 27.6, 57.6);
    ok(rep.latDeg === 27.5 && rep.lonDeg === 57.5, 'cellReport finds Rachmaninoff\'s cell');
}

console.log(`${n - bad}/${n} landing checks passed`);
if (bad) process.exit(1);
