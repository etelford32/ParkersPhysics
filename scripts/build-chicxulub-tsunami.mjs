#!/usr/bin/env node
/**
 * build-chicxulub-tsunami.mjs — the tsunami run over the oceans of 66 Ma.
 *
 *     node scripts/build-chicxulub-tsunami.mjs [--check]      (~6 min)
 *
 * 1. THE SEA FLOOR: data/chicxulub/paleodem-66.json.gz (Scotese & Wright 2018,
 *    CC BY 4.0, baked by scripts/build-chicxulub-paleodem.py), read bilinearly
 *    onto a 0.25° grid between 75° S and 75° N. The crater is placed in the
 *    PaleoDEM's OWN frame by js/paleo/rotations.js run on the PALEOMAP
 *    rotation rows the same file carries (the Yucatán block). Inside ~2.5° of
 *    the crater the stage's local sea is used; the two are mixed out to 5°
 *    (js/chicxulub/tsunami.js JOIN).
 * 2. THE FIRST HALF HOUR: the 1-D nonlinear solver (tsunami.js runLine) along
 *    120 lines out from the crater, from the published hand-off at 10 min —
 *    the wave is a kilometre high and must be allowed to break.
 * 3. THE PLANET: its state at 30 min is laid on the 2-D grid (tsunami.js
 *    createOcean) and run to 40 h. What is kept, on a 1° grid: the highest
 *    water, when it first rose a metre, the fastest flow; and the numbers the
 *    page prints (`summary`, `decay`).
 *
 * 4. THE LAND (js/chicxulub/run-up.js): the same nonlinear solver run across
 *    the shoreline and up the PaleoDEM's land. Near coasts (first shore within
 *    1,500 km along a bearing) are run straight from the source; far coasts
 *    are driven by the water level the planet run recorded at chosen coast
 *    cells (half of it: a wall doubles a long wave). Kept: `runup`.
 *
 * Output data/chicxulub/tsunami-66.json. --check fails if it is stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as PR from '../js/paleo/rotations.js';
import { PALEO_SITES, PALEO_AGE_MA } from '../js/chicxulub/paleo-sites.js';
import * as PM from '../js/chicxulub/paleo-map.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as TS from '../js/chicxulub/tsunami.js';
import * as RU from '../js/chicxulub/run-up.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'data/chicxulub/tsunami-66.json');
const AGE = Math.round(PALEO_AGE_MA), DEG = Math.PI / 180;
export const GRID = Object.freeze({ stepDeg: 0.25, latS: -75, nx: 1440, ny: 600, out: 4, untilS: 40 * 3600 });

const dem = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data/chicxulub/paleodem-66.json.gz'))));
const model = PR.createModel(dem.rotations);
const today = PALEO_SITES.chicxulub.today, plate = dem.meta.craterPlate;
const c66 = model.reconstruct(today.latDeg, today.lonDeg, plate, AGE);
const north = model.reconstruct(today.latDeg + 1, today.lonDeg, plate, AGE);
/** How far the block has turned: a line that bears x° at the crater today bore x + shift at 66 Ma (in the PaleoDEM's frame). */
const bearingShiftDeg = PM.azimuthal(north.lat, north.lon, c66.lat, c66.lon)[1];
const G = dem.meta.grid;
/** The PaleoDEM's height (m) at (lat, lon): bilinear between its nodes. */
function heightAt(lat, lon) {
    const y = Math.max(0, Math.min(G.nLat - 1, (G.lat0 - lat) / G.stepDeg)), x = (((lon - G.lon0) % 360) + 360) % 360 / G.stepDeg;
    const i0 = Math.min(G.nLat - 2, Math.floor(y)), j0 = Math.min(G.nLon - 2, Math.floor(x)), fy = y - i0, fx = x - j0;
    const at = (i, j) => dem.z[i * G.nLon + j];
    return (1 - fy) * ((1 - fx) * at(i0, j0) + fx * at(i0, j0 + 1)) + fy * ((1 - fx) * at(i0 + 1, j0) + fx * at(i0 + 1, j0 + 1));
}
const { nx, ny, stepDeg, latS } = GRID;
const azOf = (lat, lon) => PM.azimuthal(lat, lon, c66.lat, c66.lon);
/** The local model's depth (m) at distance sM along the 66 Ma bearing b (the block has turned by bearingShiftDeg since). */
const localDepth = (sM, b66) => 1000 * SM.waterDepthKm(sM / 1000, (b66 - bearingShiftDeg) * DEG);
/** Still-water depth (m; ≤ 0 land) at a 66 Ma point. */
function depthAtPoint(lat, lon) {
    const [d, b] = azOf(lat, lon), far = -heightAt(lat, lon);
    return d >= TS.JOIN.farDeg ? far : TS.joinedDepth(d, localDepth(d * TS.DEG_M, b), far);
}
const depth = new Float32Array(nx * ny);
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) depth[j * nx + i] = depthAtPoint(latS + (j + 0.5) * stepDeg, -180 + (i + 0.5) * stepDeg);

// ── the first half hour: one nonlinear line per bearing ─────────────────────
const H = TS.HANDOFF, lines = [];
const t0 = Date.now();
for (let k = 0; k < H.lines; k++) {
    const b = (k + 0.5) * 360 / H.lines;
    const depthAt = (sM) => { const [lat, lon] = TS.destination(c66.lat, c66.lon, sM / TS.DEG_M, b); return depthAtPoint(lat, lon); };
    let toM = H.toM, wall = false;
    for (let s = TS.SOURCE.radiusKm * 1000; s < H.toM; s += H.dsM) if (depthAt(s) < TS.JOIN.coastM) { toM = s; wall = true; break; }
    const run = TS.runLine({ depthAt, fromM: H.fromM, toM, dsM: H.dsM, untilS: H.handS, everyS: H.handS - TS.SOURCE.timeS, geometry: 'sphere', outer: wall ? 'wall' : 'open', keep: false });
    lines.push({ b, run, toM });
}
const energy10J = lines.reduce((a, l) => a + l.run.energy0J, 0) / lines.length;
const energy30LinesJ = lines.reduce((a, l) => a + l.run.energyJ, 0) / lines.length;
/** Surface height (m) and outward speed (m/s) at (sM, bearing) at the hand-off, between the two nearest lines. */
function handoffAt(sM, b) {
    const x = b / (360 / H.lines) - 0.5, k0 = ((Math.floor(x) % H.lines) + H.lines) % H.lines, k1 = (k0 + 1) % H.lines, f = x - Math.floor(x);
    const one = (l) => {
        const c = (sM - H.fromM) / H.dsM - 0.5, i = Math.round(c), sim = l.run.sim;
        if (i < 0 || i >= sim.n || sM > l.toM) return [0, 0];
        const h = sim.h[i];
        return [h + sim.z[i], h > TS.SWE.dryM ? sim.q[i] / h : 0];
    };
    const a = one(lines[k0]), c = one(lines[k1]);
    return [(1 - f) * a[0] + f * c[0], (1 - f) * a[1] + f * c[1]];
}

// ── the planet ──────────────────────────────────────────────────────────────
const ocean = TS.createOcean({ nx, ny, latS, stepDeg, depth });
const ue = new Float32Array(nx * ny), vn = new Float32Array(nx * ny), dist = new Float32Array(nx * ny);
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i, lat = latS + (j + 0.5) * stepDeg, lon = -180 + (i + 0.5) * stepDeg;
    const [d, b] = azOf(lat, lon); dist[c] = d;
    if (!ocean.wet[c] || d * TS.DEG_M > H.toM || d * TS.DEG_M < H.fromM) continue;
    const [eta, ur] = handoffAt(d * TS.DEG_M, b);
    ocean.eta[c] = Math.max(eta, -ocean.H[c]);
    const out = (PM.azimuthal(c66.lat, c66.lon, lat, lon)[1] + 180) * DEG;       // the way 'away from the crater' points here
    ue[c] = ur * Math.sin(out); vn[c] = ur * Math.cos(out);
}
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i, e = j * nx + (i + 1) % nx;
    if (ocean.wet[c] && ocean.wet[e]) ocean.u[c] = 0.5 * (ue[c] + ue[e]);
    if (j < ny - 1 && ocean.wet[c] && ocean.wet[c + nx]) ocean.v[c] = 0.5 * (vn[c] + vn[c + nx]);
}
ocean.time = H.handS;
const energy30J = ocean.energy();
ocean.begin();

// ── the far coasts whose water level is recorded for the run-up (step 4) ────
export const RUNUP = Object.freeze({ nearKm: 1500, dsM: 2000, inlandKm: 600, directUntilS: 5 * 3600, gaugeEveryS: 120, gaugeApartDeg: 11, landLookCells: 3 });
const isCoast = (c) => { const i = c % nx, j = Math.floor(c / nx); return ocean.wet[c] && (!ocean.wet[j * nx + (i + 1) % nx] || !ocean.wet[j * nx + (i + nx - 1) % nx] || (j > 0 && !ocean.wet[c - nx]) || (j < ny - 1 && !ocean.wet[c + nx])); };
const gauges = [];
for (let j = 8; j < ny - 8; j += 2) for (let i = 0; i < nx; i += 2) {
    const c = j * nx + i; if (!isCoast(c) || dist[c] * TS.DEG_M / 1000 <= RUNUP.nearKm) continue;
    const lat = latS + (j + 0.5) * stepDeg, lon = -180 + (i + 0.5) * stepDeg;
    if (gauges.some((g) => PM.azimuthal(lat, lon, g.lat, g.lon)[0] < RUNUP.gaugeApartDeg)) continue;
    // which way is inland: toward the middle of the dry cells around this one
    let ex = 0, ny2 = 0, k = 0; const L = RUNUP.landLookCells;
    for (let a = -L; a <= L; a++) for (let b = -L; b <= L; b++) {
        const jj = j + a, ii = (i + b + nx) % nx; if (ocean.wet[jj * nx + ii]) continue;
        ex += b * Math.cos(lat * DEG); ny2 += a; k++;
    }
    if (!k || Math.hypot(ex, ny2) < 1e-6) continue;
    gauges.push({ c, lat, lon, inlandDeg: (Math.atan2(ex, ny2) / DEG + 360) % 360, times: [], eta: [] });
}
let nextGauge = H.handS;
const sampleGauges = () => { if (ocean.time < nextGauge) return; nextGauge = ocean.time + RUNUP.gaugeEveryS; for (const g of gauges) { g.times.push(ocean.time); g.eta.push(ocean.eta[g.c]); } };
sampleGauges();
const pct = (xs, p) => { if (!xs.length) return null; const s = Float64Array.from(xs).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const three = (xs) => ({ lo: r1(pct(xs, 0.1)), mid: r1(pct(xs, 0.5)), hi: r1(pct(xs, 0.9)) });
let oneHour = null;
for (let t = H.handS + 1800; t <= GRID.untilS + 1; t += 1800) {
    ocean.runTo(t, sampleGauges);
    if (t === 3600) {
        // the crest one hour after impact, by 30° sector (deep water only)
        const sect = new Float64Array(12);
        for (let c = 0; c < nx * ny; c++) {
            if (!ocean.wet[c] || ocean.H[c] < 1000 || dist[c] > 15) continue;
            const lat = latS + (Math.floor(c / nx) + 0.5) * stepDeg, lon = -180 + (c % nx + 0.5) * stepDeg, k = Math.floor(azOf(lat, lon)[1] / 30) % 12;
            if (ocean.eta[c] > sect[k]) sect[k] = ocean.eta[c];
        }
        const live = Array.from(sect).filter((x) => x > 1);
        oneHour = { loM: r1(Math.min(...live)), midM: r1(pct(live, 0.5)), hiM: r1(Math.max(...live)), sectors: live.length };
    }
    if (!process.argv.includes('--quiet')) process.stderr.write(`\r${(t / 3600).toFixed(1)} h  ${((Date.now() - t0) / 1000).toFixed(0)} s `);
}
process.stderr.write('\n');

// the first half hour is not in the ocean solver's records: fold in the lines' own (highest water, first rise, fastest
// flow), and inside the hand-off ring the sketch's (the crest passed r at 10 min × r / 220 km, at the sketch's height then)
for (let c = 0; c < nx * ny; c++) {
    if (!ocean.wet[c]) continue;
    const sM = dist[c] * TS.DEG_M; if (sM > H.toM) continue;
    const lat = latS + (Math.floor(c / nx) + 0.5) * stepDeg, lon = -180 + (c % nx + 0.5) * stepDeg, b = azOf(lat, lon)[1];
    if (sM < TS.SOURCE.radiusKm * 1000) {
        const tPass = TS.SOURCE.timeS * sM / (TS.SOURCE.radiusKm * 1000), e = TS.earlyWave(Math.max(1, tPass));
        if (e && e.heightM > ocean.maxEta[c]) ocean.maxEta[c] = e.heightM;
        if (tPass < ocean.arrive[c]) ocean.arrive[c] = tPass;
    }
    const l = lines[((Math.round(b / (360 / H.lines) - 0.5) % H.lines) + H.lines) % H.lines], i = Math.round((sM - H.fromM) / H.dsM - 0.5);
    if (i < 0 || i >= l.run.n) continue;
    if (l.run.maxEta[i] > ocean.maxEta[c]) ocean.maxEta[c] = l.run.maxEta[i];
    if (l.run.arriveS[i] < ocean.arrive[c]) ocean.arrive[c] = l.run.arriveS[i];
    if (l.run.maxSpeed[i] > ocean.maxSpeed[c]) ocean.maxSpeed[c] = l.run.maxSpeed[i];
}

// ── the land: run-up ────────────────────────────────────────────────────────
const tR = Date.now(), sites = [];
const r0 = (x) => Math.round(x), r2 = (x) => Math.round(x * 100) / 100;
// near coasts: straight from the source along each bearing whose first shore is within reach
for (let k = 0; k < H.lines; k++) {
    const b = (k + 0.5) * 360 / H.lines, ds = RUNUP.dsM;
    const depthAt = (sM) => { const [lat, lon] = TS.destination(c66.lat, c66.lon, sM / TS.DEG_M, b); return depthAtPoint(lat, lon); };
    let sc = null;
    for (let s = TS.SOURCE.radiusKm * 1000; s <= RUNUP.nearKm * 1000; s += ds) if (depthAt(s) < TS.JOIN.coastM) { sc = s; break; }
    if (sc === null) continue;
    const n = Math.round((sc + RUNUP.inlandKm * 1000 - H.fromM) / ds), bed = new Float64Array(n);
    for (let i = 0; i < n; i++) { const d = depthAt(H.fromM + (i + 0.5) * ds); bed[i] = d < TS.JOIN.coastM ? Math.max(0, -d) : -d; }
    const r = RU.runUpLine({ bed, dsM: ds, s0: H.fromM, geometry: 'sphere', inner: 'open', fromS: TS.SOURCE.timeS, untilS: RUNUP.directUntilS, everyS: 60, start: (sim) => TS.addRing(sim) });
    if (!(r.inlandKm > 0)) continue;
    const off = r.sim.z.findIndex((z) => z >= 0);
    sites.push({ kind: 'direct', d0: r.shoreM / TS.DEG_M, b0: b, d1: (r.shoreM + r.inlandKm * 1000) / TS.DEG_M, b1: b, km: r.shoreM / 1000, r, incidentM: null, off });
}
const nDirect = sites.length;
// far coasts: driven by half the level the planet run recorded at the coast it treated as a wall
for (const g of gauges) {
    const ds = RUNUP.dsM, n = Math.round(RUNUP.inlandKm * 1000 / ds), bed = new Float64Array(n);
    for (let i = 0; i < n; i++) { const [lat, lon] = TS.destination(g.lat, g.lon, (i + 0.5) * ds / TS.DEG_M, g.inlandDeg); bed[i] = heightAt(lat, lon); }
    bed[0] = Math.min(bed[0], -ocean.H[g.c]);
    if (!bed.some((z) => z >= 0)) continue;                 // the line never leaves the sea (an island chain, a strait)
    let peak = 0; for (const e of g.eta) peak = Math.max(peak, e);
    if (!(peak > 0.2)) continue;
    const r = RU.runUpLine({ bed, dsM: ds, incident: RU.incidentFromWall(g.times, g.eta), fromS: g.times[0], untilS: g.times[g.times.length - 1], everyS: 120 });
    const [d0, b0] = azOf(...TS.destination(g.lat, g.lon, r.shore * ds / TS.DEG_M, g.inlandDeg)), [d1, b1] = azOf(...TS.destination(g.lat, g.lon, (r.shore * ds + r.inlandKm * 1000) / TS.DEG_M, g.inlandDeg));
    sites.push({ kind: 'gauge', d0, b0, d1, b1, km: d0 * TS.DEG_M / 1000, r, incidentM: 0.5 * peak });
}
if (!process.argv.includes('--quiet')) process.stderr.write(`run-up: ${nDirect} direct + ${sites.length - nDirect} gauge lines, ${((Date.now() - tR) / 1000).toFixed(0)} s\n`);
const band = (key) => sites.filter((s) => RU.bandOf(s.km) === key);
const runup = {
    note: 'Each row is one line run across the shoreline and up the PaleoDEM\'s land (1°): [kind (0 = straight from the source, 1 = driven by the planet run\'s coast level), shore distance° and bearing° from the crater, far end of the flooding (distance°, bearing°), km from the crater, incident wave m (driven lines), run-up m, inland km, deepest water at the old shore m, fastest flow there m/s, minutes after impact the shore flooded, 1 if the water reached the end of the line]',
    settings: { ...RUNUP, manningN: RU.LAND.manningN, wetM: RU.LAND.wetM },
    sites: sites.map((s) => [s.kind === 'direct' ? 0 : 1, r2(s.d0), r2(s.b0), r2(s.d1), r2(s.b1), r0(s.km), s.incidentM === null ? null : r1(s.incidentM), r1(s.r.runupM), r1(s.r.inlandKm), r1(s.r.depthShoreM), r1(s.r.speedShoreMs), s.r.arriveS === null ? null : r0(s.r.arriveS / 60), s.r.clipped ? 1 : 0]),
    bands: Object.fromEntries(RU.BANDS.map((bd) => { const xs = band(bd.key); return [bd.key, { n: xs.length, runupM: three(xs.map((s) => s.r.runupM)), inlandKm: three(xs.map((s) => s.r.inlandKm)), flowMs: three(xs.map((s) => s.r.speedShoreMs)), clipped: xs.filter((s) => s.r.clipped).length }]; })),
};

// ── what is kept ────────────────────────────────────────────────────────────
const coast = { near: [], far: [], nearSp: [], farSp: [], farArr: [] }, deep = [];
const NB = 24, binKm = 500, bins = Array.from({ length: NB }, () => []);
let antipodeM = 0, reached = 0, sea = 0;
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i; if (!ocean.wet[c]) continue;
    sea++; if (ocean.arrive[c] < Infinity) reached++;
    const km = dist[c] * TS.DEG_M / 1000, m = ocean.maxEta[c];
    if (km < 300) continue;
    if (dist[c] > 170) antipodeM = Math.max(antipodeM, m);
    const land = !ocean.wet[j * nx + (i + 1) % nx] || !ocean.wet[j * nx + (i + nx - 1) % nx] || (j > 0 && !ocean.wet[c - nx]) || (j < ny - 1 && !ocean.wet[c + nx]);
    if (land) {
        if (km < 1500) { coast.near.push(m); coast.nearSp.push(ocean.maxSpeed[c]); }
        else if (km > 3000) { coast.far.push(m); coast.farSp.push(ocean.maxSpeed[c]); if (ocean.arrive[c] < Infinity) coast.farArr.push(ocean.arrive[c]); }
    } else if (ocean.H[c] > 1000) { const q = Math.floor(km / binKm); if (q < NB) bins[q].push(m); deep.push(m); }
}
const summary = {
    energy10J: Number(energy10J.toPrecision(4)), energy30LinesJ: Number(energy30LinesJ.toPrecision(4)), energy30J: Number(energy30J.toPrecision(4)), energyEndJ: Number(ocean.energy().toPrecision(4)),
    oneHour, nearCoastM: three(coast.near), farCoastM: three(coast.far), nearCoastFlowMs: three(coast.nearSp), farCoastFlowMs: three(coast.farSp),
    farCoastOver10: r1(100 * coast.far.filter((m) => m > 10).length / coast.far.length), farCoastOver1: r1(100 * coast.far.filter((m) => m > 1).length / coast.far.length),
    farCoastArriveS: { mid: Math.round(pct(coast.farArr, 0.5)), most: Math.round(pct(coast.farArr, 0.9)), last: Math.round(pct(coast.farArr, 0.999)) },
    seaReachedPct: r1(100 * reached / sea), antipodeM: r1(antipodeM), openSeaM: three(deep),
    steps: ocean.steps, dtS: r1(ocean.dtMax), clamped: ocean.clamped,
};
const decay = bins.map((xs, q) => (xs.length > 20 ? { km: (q + 0.5) * binKm, ...three(xs) } : null)).filter(Boolean);
const K = GRID.out, ox = nx / K, oy = ny / K, DEPTH_STEP = 25;
const oDepth = new Uint8Array(ox * oy), oMax = new Uint8Array(ox * oy), oArr = new Uint8Array(2 * ox * oy), oSp = new Uint8Array(ox * oy);
for (let J = 0; J < oy; J++) for (let I = 0; I < ox; I++) {
    let wet = 0, dsum = 0, mx = 0, ar = Infinity, sp = 0;
    for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
        const c = (J * K + a) * nx + I * K + b; if (!ocean.wet[c]) continue;
        wet++; dsum += ocean.H[c]; mx = Math.max(mx, ocean.maxEta[c]); ar = Math.min(ar, ocean.arrive[c]); sp = Math.max(sp, ocean.maxSpeed[c]);
    }
    const o = J * ox + I, sea2 = wet * 2 >= K * K;
    oDepth[o] = sea2 ? Math.max(1, Math.min(255, Math.round(dsum / wet / DEPTH_STEP))) : 0;
    oMax[o] = sea2 ? TS.codeHeight(mx) : 0; oSp[o] = sea2 ? TS.codeHeight(sp) : 0;
    const mins = sea2 && ar < Infinity ? Math.min(65534, Math.round(ar / 60)) : 65535; oArr[2 * o] = mins & 255; oArr[2 * o + 1] = mins >> 8;
}
const b64 = (u8) => Buffer.from(u8).toString('base64');
const out = {
    meta: {
        ageMa: AGE, crater66: { latDeg: Math.round(c66.lat * 1e4) / 1e4, lonDeg: Math.round(c66.lon * 1e4) / 1e4 }, craterPlate: plate,
        bearingShiftDeg: Math.round(bearingShiftDeg * 1e4) / 1e4,
        credit: 'Sea floor and land: Scotese & Wright 2018, PALEOMAP PaleoDEM at the K–Pg boundary (CC BY 4.0), placed with the PALEOMAP 2016 plate model. Wave: parkersphysics.com.',
        licence: 'CC BY 4.0',
        frame: 'latitude and longitude of the PaleoDEM at 66 Ma (a palaeomagnetic frame); bearingShiftDeg = how far the crater\'s block has turned since (a line bearing x° today bore x + shift then)',
        run: { grid: `${stepDeg}° from ${latS}° to ${-latS}°`, untilH: GRID.untilS / 3600, handoff: TS.HANDOFF, source: TS.SOURCE, join: TS.JOIN, manningN: TS.SWE.manningN },
        encoding: 'grid arrays are base64 bytes on the 1° output grid, cell (i, j) = j·nx + i, i east from lon0, j north from latS: depth = byte × depthStepM (0 = land); max and speed = 0.1 × 10^((byte − 1)/40) (0 = none); arrive = uint16 little-endian minutes (65535 = never rose 1 m)',
        note: 'No dispersion, no rotation of the Earth, no u·∇u after the first half hour; in the planet run coasts are walls — the flooding of land is `runup`, one line at a time. The sea floor is known at 1°.',
    },
    summary, decay, runup,
    grid: { nx: ox, ny: oy, latS, lon0: -180, stepDeg: stepDeg * K, depthStepM: DEPTH_STEP, depth: b64(oDepth), max: b64(oMax), arrive: b64(oArr), speed: b64(oSp) },
};
const text = JSON.stringify(out) + '\n';
if (process.argv.includes('--check')) {
    const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (have !== text) { console.error('data/chicxulub/tsunami-66.json is stale — re-run node scripts/build-chicxulub-tsunami.mjs'); process.exit(1); }
    console.log('tsunami-66.json up to date');
} else {
    fs.writeFileSync(OUT, text);
    console.log('wrote', path.relative(ROOT, OUT), (text.length / 1024).toFixed(0), 'KB');
    console.log(JSON.stringify(summary, null, 1)); console.log(JSON.stringify(runup.bands, null, 1)); for (const s of runup.sites) console.log(s.join(' ')); console.log(decay.map((d) => `${d.km}: ${d.lo}/${d.mid}/${d.hi}`).join('  '));
}
