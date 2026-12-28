#!/usr/bin/env node
/**
 * build-chicxulub-surface-rock.mjs — which rock lies at the surface of the published crater, and how its wall slid in.
 *
 * DERIVED from data/chicxulub/crater-section.bin.gz (the 60° run of Collins et al. 2020, Nature Communications 11, 1480,
 * CC BY 4.0, read off its movie by scripts/build-chicxulub-crater-runs.py) and the same run's ground. No new source.
 *
 * WHAT IS READ, per frame
 *   1. THE ROCK AT THE GROUND, every 0.5 km along the plane: the share of each class among the solid cells within
 *      REACH_KM of the ground there (a single cell would read the movie's tracer dots). Three shares are kept, 0–15:
 *      sea-floor rock; the rock that becomes the peak ring; and the LINING — melted rock and what lies on top of it.
 *      The rest is crust.
 *      "What lies on top of it": the movie draws the asteroid in the crust's own grey. A grey cell between the melt
 *      and the sky cannot be crust in place (the melt was the rock nearest the asteroid), so it is what is left of
 *      the asteroid (where the melt is a pool: BODY_MELT_KM2 or more within BODY_REACH_KM, or 0.75 km of it straight below). `bodyKm` is how thick that is, at the lowest point of the bowl and at most.
 *   2. THE EDGE OF THE SEA-FLOOR ROCK on each side: the innermost point of the layer that is still in one piece with
 *      the undisturbed layer at the frame's edge (tracer dots closed over, stray cells opened away). It is one piece
 *      of rock all the way through, so its path is the landslide's.
 *
 * OUTPUT  js/chicxulub/rock-data.js (GENERATED: never hand-edit).   USE  node scripts/build-chicxulub-surface-rock.mjs [--check]
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as CR from '../js/chicxulub/crater-runs.js';

const at = (p) => new URL(`../${p}`, import.meta.url), OUT = at('js/chicxulub/rock-data.js');
const head = JSON.parse(fs.readFileSync(at('data/chicxulub/crater-section.json'))), sec = CR.decodeSection(zlib.gunzipSync(fs.readFileSync(at('data/chicxulub/crater-section.bin.gz'))), head);
const { nx, nz, cellKm: C, x0Km, topKm } = sec, run = CR.RUNS.find((r) => r.angleDeg === sec.angleDeg), K = CR.SECTION_CLASS;
const REACH_KM = 1.25, BODY_REACH_KM = 4, BODY_MELT_KM2 = 1.5, DX = 0.5, NX = nx * C / DX;
const X = (i) => x0Km + (i + 0.5) * C, Zc = (j) => topKm - (j + 0.5) * C;

/** Distance (cells) of every solid cell from open sky, through the rock. */
function depthFromSky(k) {
    const d = new Int16Array(nx * nz).fill(-1), q = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) if (k[j * nx + i] === K.sky) { d[j * nx + i] = 0; q.push(j * nx + i); }
    for (let h = 0; h < q.length; h++) { const p = q[h], i = p % nx, j = (p - i) / nx; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = i + a, v = j + b; if (u < 0 || v < 0 || u >= nx || v >= nz) continue; const r = v * nx + u; if (d[r] < 0) { d[r] = d[p] + 1; q.push(r); } } }
    return d;
}
const box = (m, r, all) => { const o = new Uint8Array(m.length); for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let v = all ? 1 : 0; for (let b = -r; b <= r && v === (all ? 1 : 0); b++) for (let a = -r; a <= r; a++) { const u = Math.max(0, Math.min(nx - 1, i + a)), w = Math.max(0, Math.min(nz - 1, j + b)); if (all ? !m[w * nx + u] : m[w * nx + u]) { v = all ? 0 : 1; break; } } o[j * nx + i] = v; } return o; };
/** The innermost point of the sea-floor layer still joined to the frame's edge on one side. */
function tipOf(k, side) {
    let m = Uint8Array.from(k, (c) => (c === K.sediment ? 1 : 0)); m = box(box(m, 2, false), 2, true); m = box(box(m, 1, true), 1, false);
    const seen = new Uint8Array(nx * nz), q = [], i0 = side < 0 ? 0 : nx - 1; let best = null;
    for (let j = 0; j < nz; j++) if (m[j * nx + i0]) { seen[j * nx + i0] = 1; q.push(j * nx + i0); }
    for (let h = 0; h < q.length; h++) { const p = q[h], i = p % nx, j = (p - i) / nx; if (best === null || (side < 0 ? i > best.i : i < best.i)) best = { i, z: 0, n: 0 }; if (i === best.i) { best.z += Zc(j); best.n++; } for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = i + a, v = j + b; if (u < 0 || v < 0 || u >= nx || v >= nz) continue; const r = v * nx + u; if (m[r] && !seen[r]) { seen[r] = 1; q.push(r); } } }
    return best && [Math.round(X(best.i) * 100) / 100, Math.round(best.z / best.n * 100) / 100];
}
const strips = [], tips = [], bodyKm = [], times = sec.timesS.filter((t) => t > 0);
for (const t of times) {
    const f = sec.frame(sec.timesS.indexOf(t)), k = f.map((b) => b & 7), d = depthFromSky(k), G = run.frames[run.timesS.indexOf(t)], n = Math.round(REACH_KM / C), nb = Math.round(BODY_REACH_KM / C);
    // crust between the melt and the sky: is there melt near it that lies deeper than it does?
    // (a pool of it, not the few melt dots strewn over the thrown-out rock: BODY_MELT_KM2)
    const known = new Int8Array(nx * nz).fill(-1), need = BODY_MELT_KM2 / (C * C);
    const isBody = (i, j) => {
        if (j < 0 || i < 0 || i >= nx) return false;
        const p = j * nx + i; if (known[p] >= 0) return known[p] === 1; const me = d[p]; let m = 0;
        // straight above a pool, however thick the pile (it stands on the rebounding floor)
        for (let v = j + 1, run = 0; v < Math.min(nz, j + 28); v++) { run = k[v * nx + i] === K.melt ? run + 1 : 0; if (run >= 3) { m = need; break; } }
        for (let b = -nb; b <= nb && m < need; b++) for (let a = -nb; a <= nb; a++) { if (a * a + b * b > nb * nb) continue; const u = i + a, v = j + b; if (u >= 0 && v >= 0 && u < nx && v < nz && k[v * nx + u] === K.melt && d[v * nx + u] > me) m++; }
        known[p] = m >= need ? 1 : 0; return m >= need;
    };
    const strip = new Uint8Array(3 * NX); let thickest = 0, atFloor = 0, floorZ = Infinity;
    for (let c = 0; c < NX; c++) {
        const x = x0Km + (c + 0.5) * DX, z = CR.sample(G, x), i0 = (x - x0Km) / C - 0.5, j0 = (topKm - z) / C - 0.5; let s = 0, r = 0, l = 0, all = 0;
        for (let j = Math.max(0, Math.floor(j0 - n)); j <= Math.min(nz - 1, Math.ceil(j0 + n)); j++) for (let i = Math.max(0, Math.floor(i0 - n)); i <= Math.min(nx - 1, Math.ceil(i0 + n)); i++) {
            if ((i - i0) ** 2 + (j - j0) ** 2 > n * n) continue; const q = k[j * nx + i]; if (q === K.sky) continue; all++;
            if (q === K.sediment) s++; else if (q === K.ring) r++; else if (q === K.melt || isBody(i, j)) l++;
        }
        if (all) for (const [p, v] of [s, r, l].entries()) strip[p * NX + c] = Math.round(15 * v / all);
        // the asteroid's remains here: grey cells down the column until the first melt
        const i = Math.round(i0); let b = 0, met = false; for (let j = Math.max(0, Math.round(j0) - 1); j < nz && j < j0 + 20; j++) { const q = k[j * nx + i]; if (q === K.melt) { met = true; break; } if (q === K.crust && isBody(i, j)) b++; }
        if (met) { thickest = Math.max(thickest, b * C); if (z < floorZ) { floorZ = z; atFloor = b * C; } }
    }
    strips.push(strip); tips.push([tipOf(k, -1), tipOf(k, 1)]); bodyKm.push([Math.round(atFloor * 100) / 100, thickest]);
}
// run-length: (value, count) pairs, count ≤ 255
const bytes = []; { const all = Buffer.concat(strips.map((s) => Buffer.from(s))); for (let i = 0; i < all.length;) { let c = 1; while (i + c < all.length && all[i + c] === all[i] && c < 255) c++; bytes.push(all[i], c); i += c; } }
const js = `/* GENERATED by scripts/build-chicxulub-surface-rock.mjs from data/chicxulub/crater-section.bin.gz — never hand-edit.
 * Which rock lies at the ground of the 60° run of Collins et al. 2020 (Nature Communications 11, 1480, CC BY 4.0), and
 * where the sea-floor rock's edge is, frame by frame. Read by js/chicxulub/rock.js. */
export const ROCK_RUN = ${JSON.stringify({ doi: '10.1038/s41467-020-15269-x', licence: 'CC BY 4.0', angleDeg: sec.angleDeg, x0Km, dxKm: DX, nx: NX, reachKm: REACH_KM, timesS: times, channels: ['sea-floor rock', 'peak-ring rock', 'lining'], steps: 15, tips, bodyKm, rle: Buffer.from(bytes).toString('base64') })};
`;
if (process.argv.includes('--check')) { const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === js; console.log(same ? 'rock-data.js matches the section it is derived from' : 'rock-data.js is STALE: re-run scripts/build-chicxulub-surface-rock.mjs'); process.exit(same ? 0 : 1); }
fs.writeFileSync(OUT, js); console.log(`wrote rock-data.js, ${(js.length / 1024).toFixed(1)} KB`);
if (process.argv.includes('--verbose')) times.forEach((t, i) => console.log(t, 'tips', JSON.stringify(tips[i]), 'asteroid', JSON.stringify(bodyKm[i])));
