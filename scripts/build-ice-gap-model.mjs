#!/usr/bin/env node
/**
 * scripts/build-ice-gap-model.mjs — bakes the MODEL of the ice flow in ITS_LIVE's Antarctic hole
 * (data/glaciers/icesheets/antarctica-model.{json,bin.gz}).
 *
 * DERIVED from two committed inputs by the PURE kernel js/ice-gap-model.js — never hand-edited:
 *   data/glaciers/icesheets/antarctica.bin.gz   the measured flow (scripts/build-ice-sheet-flow.py)
 *   assets/earth/relief16-5m.bin.gz             the surface (SRTM15+ V2.7, 5′ means)
 * and SCORED here against the measurement; the scores go into the JSON and the page prints them
 * from there. `--check` recomputes and fails on drift (bytes and scores).
 *
 * Usage: node scripts/build-ice-gap-model.mjs [--check]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import * as F from '../js/ice-sheet-flow.js';
import * as M from '../js/ice-gap-model.js';
import { decodeRelief, reliefAt } from '../js/earth-relief.js';

const ROOT = new URL('../', import.meta.url);
const rd = (p) => readFileSync(new URL(p, ROOT));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const r = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/** Hold-out discs (projected metres, EPSG:3031): measured interior ice, each the size of the pole gap. */
export const HOLDOUTS = Object.freeze([
    { id: 'east-plateau-90E', x: 1300e3, y: 0 },          // ~78° S 90° E
    { id: 'east-plateau-45E', x: 950e3, y: 950e3 },       // ~78° S 45° E
    { id: 'east-plateau-135E', x: 1000e3, y: -1000e3 },   // ~77° S 135° E
    { id: 'west-antarctica', x: -1100e3, y: -350e3 },     // ~79.5° S 108° W — fast, complex: the hard case
]);

export function build() {
    const index = JSON.parse(rd('data/glaciers/icesheets/index.json')), meta = index.sheets.find(s => s.id === 'antarctica');
    const flowGz = rd('data/glaciers/icesheets/' + meta.file), reliefGz = rd('assets/earth/relief16-5m.bin.gz');
    const sheet = F.decodeSheet(meta, new Uint8Array(gunzipSync(flowGz)), index.encoding);
    const reliefMeta = JSON.parse(rd('assets/earth/relief16-5m.json')), relief = decodeRelief(reliefMeta, new Uint8Array(gunzipSync(reliefGz)));
    const elevAt = (lat, lon) => reliefAt(relief, lat, lon);
    const ang = M.slopeDirection(sheet, elevAt), gap = F.poleGap(sheet);
    const model = M.modelGap(sheet, ang);
    const ring = M.directionScore(sheet, ang, gap.rhoM, gap.rhoM * 2.2);
    const holdouts = HOLDOUTS.map(h => ({ ...h, ...M.holdout(sheet, ang, h.x, h.y, gap.rhoM) }));
    const interior = holdouts.filter(h => h.id !== 'west-antarctica');
    const med = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
    const [pi, pj] = F.pixelOf(sheet, 0, 0).map(Math.floor), pole = M.modelAtCell(model, sheet.logMax, pi, pj);
    const speeds = []; for (const b of model.speed) if (b) speeds.push(F.speedOfByte(b, sheet.logMax)); speeds.sort((a, b) => a - b);
    const bin = M.encodeModel(model), gz = gzipSync(bin, { level: 9, mtime: 0 });
    const json = {
        format: M.MODEL_FORMAT, sheet: 'antarctica', file: 'antarctica-model.bin.gz',
        what: 'MODELLED ice flow where ITS_LIVE has no measurement: direction = down the smoothed surface slope, speed = harmonic in-fill of log speed from the measured boundary. Not a measurement.',
        method: { direction: 'downslope of the SRTM15+ 5-arcmin surface, Gaussian-smoothed', sigma_km: M.GAP_MODEL.sigmaKm, speed: 'harmonic (Laplace) in-fill of log10 speed', reach: M.GAP_MODEL.reach, verified: M.GAP_MODEL.verified },
        inputs: { flow_sha256: sha(flowGz), relief_sha256: sha(reliefGz), relief_source: reliefMeta.source.name },
        box: { i0: model.i0, j0: model.j0, w: model.w, h: model.h }, cells: model.n, iterations: model.iterations,
        gap: { edge_lat_deg: r(gap.edgeLatDeg, 3), km2: Math.round(gap.km2) },
        modelled: { median_m_yr: r(speeds[speeds.length >> 1], 1), p90_m_yr: r(speeds[Math.floor(0.9 * speeds.length)], 1), max_m_yr: r(speeds.at(-1), 1),
            pole: pole ? { v_m_yr: r(pole.v, 1), toward_lon_deg: r(M.headingMeridianDeg(pole.angle), 0) } : null },
        scores: {
            direction_ring: { where: 'measured grounded ice from the gap edge out to 2.2 gap radii', n: ring.n, median_deg: r(ring.medianDeg, 1), p90_deg: r(ring.p90Deg, 1), within_30deg: r(ring.within30, 3) },
            holdouts: holdouts.map(h => ({ id: h.id, x_m: h.x, y_m: h.y, n: h.n, measured_share: r(h.measuredShare, 3), speed_factor: r(h.speedFactor), speed_factor_p90: r(h.speedFactorP90),
                bias_log10: r(h.bias, 3), flat_factor: r(h.flatFactor), dir_median_deg: r(h.dirMedianDeg, 1), dir_p90_deg: r(h.dirP90Deg, 1) })),
            interior: { discs: interior.length, speed_factor: r(med(interior.map(h => h.speedFactor))), speed_factor_worst: r(Math.max(...interior.map(h => h.speedFactor))),
                speed_factor_p90_worst: r(Math.max(...interior.map(h => h.speedFactorP90))), dir_median_deg: r(med(interior.map(h => h.dirMedianDeg)), 1) },
        },
        raw_sha256: sha(bin), sha256: sha(gz), gz_bytes: gz.length,
    };
    return { json, gz };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const t0 = Date.now(), { json, gz } = build(), text = JSON.stringify(json, null, 1) + '\n';
    const jp = new URL('data/glaciers/icesheets/antarctica-model.json', ROOT), bp = new URL('data/glaciers/icesheets/antarctica-model.bin.gz', ROOT);
    if (process.argv.includes('--check')) {
        const okJ = readFileSync(jp, 'utf8') === text, okB = sha(readFileSync(bp)) === json.sha256;
        if (!okJ || !okB) { console.error(`ice gap model: STALE (${okJ ? '' : 'json '}${okB ? '' : 'bin'}) — run node scripts/build-ice-gap-model.mjs`); process.exit(1); }
        console.log('ice gap model: up to date');
    } else { writeFileSync(jp, text); writeFileSync(bp, gz); console.log(JSON.stringify(json.modelled), JSON.stringify(json.scores, null, 1)); console.log(`wrote ${json.cells} cells, ${gz.length} bytes gz, ${json.iterations} sweeps, ${Date.now() - t0} ms`); }
}
