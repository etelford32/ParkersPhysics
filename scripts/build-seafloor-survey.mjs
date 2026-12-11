#!/usr/bin/env node
/**
 * build-seafloor-survey.mjs — what the survey simulator starts from (SEA_FLOOR_EARTH_PLAN.md S5).
 *
 *   node scripts/build-seafloor-survey.mjs           # write data/seafloor/survey-inputs.json
 *   node scripts/build-seafloor-survey.mjs --check   # fail if it would change
 *
 * DERIVED from files already in the repo, never from the network:
 *  - THE OCEAN STILL TO MEASURE, by depth: every 0.125° cell of coverage-world.bin.gz (its ocean share
 *    and measured share, exact spherical cell areas — coverage.js's own arithmetic) placed at the depth
 *    the 0.25° world grid gives its centre (bathy.js worldElevationAt). Cells the world grid puts
 *    above sea level are counted in the shallowest band. CHECKED against coverage.json's by_depth
 *    (computed on all 15″ cells with their own depths): the totals must agree and the bands are
 *    reported side by side, because a 0.25° mean depth is not a 15″ depth.
 *  - THE SWATH LAW, MEASURED: every baked cruise's pings (multibeam-index.json + <id>.mb.bin.gz,
 *    js/seafloor/swath.js decode) give swath width ÷ depth below the ship (|port| + |starboard| across
 *    of the outermost GOOD beams, over the nadir depth), pooled in depth bins by sonar frequency.
 *    Towed sonars (MR1) and cruises whose sonar the archive does not name are left out.
 *    S4 measured that a physical range model does NOT predict real swaths (operator settings govern),
 *    so the simulator uses what the ships actually achieved.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeCoverage } from '../js/seafloor/coverage.js';
import { decodeWorld, worldElevationAt } from '../js/seafloor/bathy.js';
import { decodeMultibeam, sonarKHz } from '../js/seafloor/swath.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const D = (p) => path.join(ROOT, 'data/seafloor', p);
const OUT = D('survey-inputs.json');
const R = 6371.0088, D2R = Math.PI / 180;
const BAND_M = 250, MAX_M = 11000;
const LAW_BIN_M = 500;

const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(f * s.length))] : null; };
const r4 = (x) => Math.round(x * 1e4) / 1e4;

export function build() {
    const covMeta = JSON.parse(fs.readFileSync(D('coverage.json'), 'utf8'));
    const cov = decodeCoverage(covMeta.coverage_grid, zlib.gunzipSync(fs.readFileSync(D(covMeta.coverage_grid.file))));
    const idx = JSON.parse(fs.readFileSync(D('index.json'), 'utf8'));
    const world = decodeWorld(idx.world, zlib.gunzipSync(fs.readFileSync(D(idx.world.file))));
    const nb = MAX_M / BAND_M;
    const ocean = new Float64Array(nb), meas = new Float64Array(nb);
    for (let j = 0; j < cov.ny; j++) {
        const latN = 90 - j * cov.step, latS = latN - cov.step, lat = latN - cov.step / 2;
        const rowKm2 = R * R * (Math.sin(latN * D2R) - Math.sin(latS * D2R)) * cov.step * D2R;
        for (let i = 0; i < cov.nx; i++) {
            const k = j * cov.nx + i, f = cov.frac[k];
            if (f === 255) continue;
            const a = rowKm2 * cov.share[k] / 250, depth = -worldElevationAt(world, lat, -180 + (i + 0.5) * cov.step);
            const b = Math.min(nb - 1, Math.max(0, Math.floor(depth / BAND_M)));
            ocean[b] += a; meas[b] += a * f / 250;
        }
    }
    const bands = [];
    for (let b = 0; b < nb; b++) if (ocean[b] > 0) bands.push({ fromM: b * BAND_M, toM: (b + 1) * BAND_M, oceanKm2: Math.round(ocean[b]), measuredKm2: Math.round(meas[b]) });
    const sum = (k) => bands.reduce((s, x) => s + x[k], 0);
    // the 15″ bake's own bands, re-summed from ours for the side-by-side
    const cmpBands = [[0, 200], [200, 2000], [2000, 4000], [4000, 6000], [6000, 1e9]];
    const check = covMeta.by_depth.map((row, n) => {
        const [lo, hi] = cmpBands[n];
        let o = 0, m = 0;
        for (const x of bands) {
            // a 250 m band straddling 200 m is split in proportion (0–250 → 200/250 shelf)
            const ov = Math.max(0, Math.min(hi, x.toM) - Math.max(lo, x.fromM)) / (x.toM - x.fromM);
            o += ov * x.oceanKm2; m += ov * x.measuredKm2;
        }
        return { band: row.band, bake15s: { oceanKm2: row.ocean_km2, fraction: row.fraction }, grid0125: { oceanKm2: Math.round(o), fraction: r4(m / o) } };
    });

    // ── the swath law, from the ships ─────────────────────────────────────────────────────────────
    const mbIdx = JSON.parse(fs.readFileSync(D('multibeam-index.json'), 'utf8'));
    const groups = new Map(), cruises = [];
    for (const meta of mbIdx.sites) {
        const k = sonarKHz(meta);
        if (!k || /MR1/i.test(meta.sonar || '')) { cruises.push({ id: meta.id, cruise: meta.cruise, used: false, why: !k ? 'sonar not named in the archive' : 'towed sonar' }); continue; }
        const mb = decodeMultibeam(meta, zlib.gunzipSync(fs.readFileSync(D(meta.file))));
        const P = mb.pings, key = k.kHz <= 13 ? '12' : '30';
        if (!groups.has(key)) groups.set(key, new Map());
        const g = groups.get(key);
        let n = 0;
        for (let i = 0; i < P.n; i++) {
            const d = P.nadir[i], w = Math.abs(P.px[i]) + Math.abs(P.sx[i]);
            if (!(d > 100) || !(w > 0) || P.px[i] >= 0 || P.sx[i] <= 0) continue;     // a swath spans both sides of the ship
            const bin = Math.floor(d / LAW_BIN_M);
            if (!g.has(bin)) g.set(bin, { ratios: [], cruises: new Set() });
            g.get(bin).ratios.push(w / d); g.get(bin).cruises.add(meta.cruise); n++;
        }
        cruises.push({ id: meta.id, cruise: meta.cruise, sonar: k.name, kHz: k.kHz, used: true, pings: n });
    }
    const law = {};
    for (const [key, g] of [...groups].sort()) {
        law[key + 'kHz'] = [...g].sort((a, b) => a[0] - b[0]).filter(([, v]) => v.ratios.length >= 50).map(([bin, v]) => ({
            fromM: bin * LAW_BIN_M, toM: (bin + 1) * LAW_BIN_M, ratio: r4(median(v.ratios)), p25: r4(q(v.ratios, 0.25)), p75: r4(q(v.ratios, 0.75)),
            pings: v.ratios.length, cruises: [...v.cruises].sort(),
        }));
    }
    return {
        format: 'seafloor-survey-inputs-v1',
        from: ['coverage.json + coverage-world.bin.gz', 'index.json world.bin.gz', 'multibeam-index.json + *.mb.bin.gz'],
        bandM: BAND_M,
        ocean: { oceanKm2: sum('oceanKm2'), measuredKm2: sum('measuredKm2'), bake15sOceanKm2: covMeta.world.ocean_km2, bake15sMeasuredKm2: covMeta.world.measured_km2 },
        bands, checkAgainst15s: check,
        swathLaw: { binM: LAW_BIN_M, ratio: 'swath width ÷ depth below the ship, outermost good beams', law, cruises },
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const text = JSON.stringify(build(), null, 1) + '\n';
    if (process.argv.includes('--check')) {
        if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== text) { console.error('stale: data/seafloor/survey-inputs.json (run node scripts/build-seafloor-survey.mjs)'); process.exit(1); }
        console.log('ok: survey-inputs.json reproduces');
    } else { fs.writeFileSync(OUT, text); console.log(`wrote ${OUT} (${(text.length / 1024).toFixed(0)} KB)`); }
}
