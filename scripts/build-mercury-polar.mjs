#!/usr/bin/env node
/**
 * build-mercury-polar.mjs — Mercury's poles for the page (MERCURY_MESSENGER_PLAN.md M5).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * Reads, from USGS Astrogeology's public bucket (asc-pds-services, the source M1–M3 use):
 *   - the USGS global DEM v2 COG (64 px/°, 665 m) — the polar caps poleward of 71°, the SOUTH's
 *     heights and the north's beyond 76°;
 *   - the 250 m polar stereographic MDIS mosaics (the MESSENGER morphology basemap, and the
 *     750 nm mosaic for the frame check);
 *   - the tiled LOI global mosaic at 32 px/° (the frame check's independent reference).
 * and from the PDS Geosciences Node:
 *   - MLA's 250 m north polar height grid (HDEM_75N_250M, MESS-E/V/H-MLA-4-GDR-V2.0) — the
 *     NORTH's heights poleward of 76°, box-meaned to 1 km (MLA below).
 *
 * WHY MLA IN THE NORTH (measured 2026-12-21, against the published cold traps in
 * js/mercury/polar-literature.js): on DEM v2 the sweep found 14–16 % of the published permanent
 * shadow at those traps — DEM v2 is ~3× smoother than MLA at 1 km and its near-polar craters are
 * shallow (r with MLA 0.93 at 80–84°, 0.29 poleward of 88°); on MLA's heights it finds 67–94 %,
 * and the cells only MLA calls dark image dark in MESSENGER's basemap (68 / 78 / 92 % at ≤ 10 DN
 * in 80–84 / 84–87 / 87–90° against 2 / 9 / 28 % of lit ground). The 1 km box mean is chosen BY
 * that image check (250 m point samples: 57 / 70 / 88 %, recall 96 / 70 %), not by any total.
 * MLA has no south polar grid, so the south stays on DEM v2 and the page prints its shortfall.
 * and writes, per pole, a 1 km polar stereographic map poleward of 80° (js/mercury/polar.js
 * decodePolar): heights, the sunlit fraction / permanent shadow from OUR OWN sweep of the Sun
 * through the solar day over the DEM (polar.js nodeSun), the basemap box-meaned to the cell, and
 * a quality flag where the DEM is a planar interpolation, not a measurement.
 *
 * Output: data/mercury/polar-north.bin.gz, polar-south.bin.gz, polar.json (never hand-edit).
 *
 *   node scripts/build-mercury-polar.mjs           write
 *   node scripts/build-mercury-polar.mjs --check   recompute and compare byte for byte
 *   --cache <dir>   keep downloaded caps / mosaic pieces between runs (development)
 *   --workers <n>   sweep threads (default: CPU count)
 *
 * Needs network (NODE_USE_ENV_PROXY=1 behind a proxy). ~5 min on 4 cores; ~350 MB downloaded.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { CogReader } from '../js/mercury/cog.js';
import * as P from '../js/mercury/polar.js';
import * as LIT from '../js/mercury/polar-literature.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'data', 'mercury');
const BUCKET = 'https://asc-pds-services.s3.us-west-2.amazonaws.com/';
const SRC = {
    dem: 'wms_basemaps3/Mercury/Messenger/Mercury_Messenger_USGS_DEM_Global_665m_v2_32bit_clon0_cog_noOffset.tif',
    loi: 'mosaic/Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_256ppd.tif',
    base: { north: 'wms_basemaps3/Mercury/north_pole/Mercury_MESS_basemap_250mpp_NP_8bit_cog.tif',
        south: 'wms_basemaps3/Mercury/south_pole/Mercury_MESS_basemap_250mpp_SP_8bit_cog.tif' },
    c750: { north: 'wms_basemaps3/Mercury/north_pole/mdis_v8_750nm_250mpp_npolar_cog.tif',
        south: 'wms_basemaps3/Mercury/south_pole/mdis_v8_750nm_250mpp_spolar_cog.tif' },
};
// MLA HDEM_75N_250M: 5120² int16 LE, DN × 0.5 m above 2440 km, polar stereographic north,
// 250 m, centre at pixel 2559.5 (both axes), line increasing away from +y — the label's numbers,
// and the bake's frame check (`checks.heights`) holds it against DEM v2 with flipped controls.
const MLA = Object.freeze({
    url: 'https://pds-geosciences.wustl.edu/messenger/mess-e_v_h-mla-3_4-cdr_rdr-data-v2/messmla_2101/gdr/img/hdem_75n_250m.img',
    label: 'https://pds-geosciences.wustl.edu/messenger/mess-e_v_h-mla-3_4-cdr_rdr-data-v2/messmla_2101/gdr/img/hdem_75n_250m.lbl',
    n: 5120, cellM: 250, centre: 2559.5, scale: 0.5, offsetM: 2440000 - P.R_M,
    bytes: 52428800, sha256: '314a1e3aaab5a201d1539fcb1920fc5788a92c49f6baa0dbc4098b670d985ad1',
    fromDeg: 75.5, fullDeg: 76, box: 2,          // blend 75.5→76°; box = half-width in pixels (4 × 4 = 1 km)
});
const DEM_PPD = 64, DEM_W = 360 * DEM_PPD, DEM_H = 180 * DEM_PPD, CAP_ROWS = 19 * DEM_PPD;   // to 71°

// Planar-interpolation detector (the DEM's TIN-filled gaps): a native pixel is PLANAR when every
// second difference in a 5 × 5 window (rows of latitude; columns strided to ~665 m on the ground)
// is ≤ 1 m — a plane in the grid's own coordinates rounded to whole metres. A map cell is flagged
// when more than PLANAR_SHARE of the native pixels within PLANAR_RADIUS_M of it are planar.
const PLANAR = Object.freeze({ d2MaxM: 1, half: 2, radiusM: 4000, share: 0.15 });

// ── Worker: the sweep ────────────────────────────────────────────────────────
if (!isMainThread) {
    const { pole, n, cell, half, R, zbuf, nodes } = workerData;
    const G = { pole, n, cell, half, R, capDeg: P.POLAR.capDeg, z: new Float32Array(zbuf), offGrid: 0 };
    const day = P.solarDayTable();
    const out = new Float64Array(nodes.length);
    for (let q = 0; q < nodes.length; q += 2) {
        const { lat, lon } = P.stereoInverse(pole, nodes[q], nodes[q + 1], R);
        const r = P.nodeSun(G, lat, lon, day);
        out[q] = r.psr ? 1 : 0; out[q + 1] = r.sunlit;
    }
    parentPort.postMessage({ out, offGrid: G.offGrid }, [out.buffer]);
} else main().catch((e) => { console.error(e); process.exit(1); });

function arg(name, dflt) { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; }

async function fetchRange(url, s, e) {
    for (let t = 0; ; t++) {
        try {
            const res = await fetch(url, { headers: { Range: `bytes=${s}-${e}` } });
            if (res.status !== 206) throw new Error(`HTTP ${res.status}`);
            return new Uint8Array(await res.arrayBuffer());
        } catch (err) {
            if (t > 5) throw new Error(`${url} ${s}-${e}: ${err.message}`);
            await new Promise((r) => setTimeout(r, 1500 * (t + 1)));
        }
    }
}
async function headOf(key) {
    const res = await fetch(BUCKET + key, { method: 'HEAD' });
    if (!res.ok) throw new Error(`HEAD ${key}: ${res.status}`);
    return { etag: (res.headers.get('etag') || '').replace(/"/g, ''), bytes: Number(res.headers.get('content-length')) };
}
async function loadMla(cache) {
    const f = cache && path.join(cache, 'mla-hdem_75n_250m.img');
    let b;
    if (f && fs.existsSync(f)) b = fs.readFileSync(f);
    else {
        const res = await fetch(MLA.url);
        if (!res.ok) throw new Error(`MLA: HTTP ${res.status}`);
        b = Buffer.from(await res.arrayBuffer());
        if (f) fs.writeFileSync(f, b);
    }
    if (b.length !== MLA.bytes) throw new Error(`MLA: ${b.length} bytes, expected ${MLA.bytes}`);
    const sha = crypto.createHash('sha256').update(b).digest('hex');
    if (sha !== MLA.sha256) throw new Error(`MLA: sha256 ${sha} — the file moved; check it before accepting`);
    const H = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const N = MLA.n, B = MLA.box;
    // box mean of the (2B)² native pixels nearest the point; NaN off the grid
    const at = (xs, ys) => {
        const ic = Math.round(MLA.centre + xs / MLA.cellM), jc = Math.round(MLA.centre - ys / MLA.cellM);
        if (ic - B < 0 || jc - B < 0 || ic + B > N || jc + B > N) return NaN;
        let s = 0;
        for (let dj = -B; dj < B; dj++) for (let di = -B; di < B; di++) s += H[(jc + dj) * N + ic + di];
        return s / (4 * B * B) * MLA.scale + MLA.offsetM;
    };
    return { at, sha };
}
const reader = (key, global = true) => new CogReader({ fetchRange: (s, e) => fetchRange(BUCKET + key, s, e), maxTiles: 64, global });

/** Rows [r0, r0 + rows) of level 0 of a COG as one array (whole width). */
async function readRows(rd, li, r0, rows) {
    const t = await rd.open(), lv = t.levels[li];
    const W = lv.width, out = lv.kind === 'int16' ? new Int16Array(rows * W) : new Uint8Array(rows * W);
    const ty0 = Math.floor(r0 / lv.tileH), ty1 = Math.floor((r0 + rows - 1) / lv.tileH);
    for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx0 = 0; tx0 < lv.tilesAcross; tx0 += 16) {
            const ks = [];
            for (let tx = tx0; tx < Math.min(lv.tilesAcross, tx0 + 16); tx++) ks.push(ty * lv.tilesAcross + tx);
            const m = await rd.tiles(li, ks);
            for (const [k, tile] of m) {
                const tx = k % lv.tilesAcross;
                for (let y = 0; y < lv.tileH; y++) {
                    const R = ty * lv.tileH + y - r0;
                    if (R < 0 || R >= rows) continue;
                    for (let x = 0; x < lv.tileW; x++) {
                        const C = tx * lv.tileW + x;
                        if (C < W) out[R * W + C] = tile ? tile[y * lv.tileW + x] : (lv.kind === 'int16' ? -32768 : 0);
                    }
                }
            }
        }
    }
    return { W, data: out, kind: lv.kind };
}

/** A pixel window [x0, x0+w) × [y0, y0+h) of level 0 of a (non-global) COG. */
async function readWindow(rd, x0, y0, w, h) {
    const t = await rd.open(), lv = t.levels[0], out = new Uint8Array(w * h);
    const tx0 = Math.floor(x0 / lv.tileW), tx1 = Math.floor((x0 + w - 1) / lv.tileW);
    const ty0 = Math.floor(y0 / lv.tileH), ty1 = Math.floor((y0 + h - 1) / lv.tileH);
    for (let ty = ty0; ty <= ty1; ty++) {
        const ks = [];
        for (let tx = tx0; tx <= tx1; tx++) ks.push(ty * lv.tilesAcross + tx);
        const m = await rd.tiles(0, ks);
        for (const [k, tile] of m) {
            const tx = k % lv.tilesAcross;
            for (let y = 0; y < lv.tileH; y++) {
                const Y = ty * lv.tileH + y - y0; if (Y < 0 || Y >= h) continue;
                for (let x = 0; x < lv.tileW; x++) {
                    const X = tx * lv.tileW + x - x0; if (X < 0 || X >= w) continue;
                    out[Y * w + X] = tile ? tile[y * lv.tileW + x] : 0;
                }
            }
        }
    }
    return out;
}

/** The polar stereographic georeference of a mosaic, from ITS OWN GeoKeys. */
function polarGeo(t) {
    const tags = t.levels[0].tags, keys = tags[34735], dbl = tags[34736];
    const kv = {};
    for (let i = 4; i < keys.length; i += 4) {
        const [id, loc, , off] = [keys[i], keys[i + 1], keys[i + 2], keys[i + 3]];
        kv[id] = loc === 0 ? off : loc === 34736 ? dbl[off] : loc;
    }
    if (kv[3075] !== 15) throw new Error(`coordinate transform ${kv[3075]}, expected 15 (polar stereographic)`);
    if (kv[1025] !== 1) throw new Error('raster type is not PixelIsArea');
    const geo = { latOrigin: kv[3081], scale: kv[3092], fe: kv[3082] ?? 0, fn: kv[3083] ?? 0,
        lon0: kv[3095] ?? kv[3080] ?? 0, a: kv[2057], b: kv[2058] };
    if (geo.a !== geo.b) throw new Error('mosaic is not on a sphere');
    if (geo.scale !== 1 || geo.fe !== 0 || geo.fn !== 0 || geo.lon0 !== 0) throw new Error(`unexpected projection ${JSON.stringify(geo)}`);
    return { ...geo, x0: t.tie[3], y0: t.tie[4], px: t.scale[0], width: t.levels[0].width, height: t.levels[0].height };
}

// Bilinear in a native equirect DEM cap (rows from the pole outward, whole width).
function capSampler(cap, pole) {
    const r0g = pole > 0 ? 0 : DEM_H - CAP_ROWS, W = DEM_W, Z = cap.data;
    return (latDeg, lonDeg) => {
        let fr = (90 - latDeg) * DEM_PPD - 0.5 - r0g;
        fr = Math.min(Math.max(fr, 0), CAP_ROWS - 1);
        let fc = (lonDeg + 180) * DEM_PPD - 0.5; fc -= W * Math.floor(fc / W);
        const j0 = Math.min(Math.floor(fr), CAP_ROWS - 2), v = fr - j0, i0 = Math.floor(fc), i1 = (i0 + 1) % W, u = fc - i0;
        const a = j0 * W, b = a + W;
        return (Z[a + i0] * (1 - u) + Z[a + i1] * u) * (1 - v) + (Z[b + i0] * (1 - u) + Z[b + i1] * u) * v;
    };
}

function planarMask(cap, pole) {
    const W = DEM_W, Z = cap.data, rows = CAP_ROWS;
    const latOf = (r) => pole > 0 ? 90 - (r + 0.5) / DEM_PPD : -90 + (rows - 1 - r + 0.5) / DEM_PPD;
    const stride = (r) => Math.max(1, Math.round(1 / Math.cos(Math.abs(latOf(r)) * Math.PI / 180)));
    const d = new Uint8Array(rows * W);
    for (let r = 1; r < rows - 1; r++) {
        const s = stride(r);
        for (let c = 0; c < W; c++) {
            const k = r * W + c;
            const dl = Math.abs(Z[k - W] - 2 * Z[k] + Z[k + W]);
            const dn = Math.abs(Z[r * W + (c - s + W) % W] - 2 * Z[k] + Z[r * W + (c + s) % W]);
            d[k] = Math.min(255, Math.max(dl, dn));
        }
    }
    const flat = new Uint8Array(rows * W), H = PLANAR.half;
    for (let r = H + 1; r < rows - H - 1; r++) {
        const s = stride(r);
        for (let c = 0; c < W; c++) {
            let ok = 1;
            for (let dr = -H; dr <= H && ok; dr++) for (let dc = -H; dc <= H; dc++) {
                if (d[(r + dr) * W + (((c + dc * s) % W) + W) % W] > PLANAR.d2MaxM) { ok = 0; break; }
            }
            flat[r * W + c] = ok;
        }
    }
    const r0g = pole > 0 ? 0 : DEM_H - CAP_ROWS;
    return (latDeg, lonDeg) => {
        const r = Math.round((90 - latDeg) * DEM_PPD - 0.5) - r0g;
        const c = ((Math.round((lonDeg + 180) * DEM_PPD - 0.5) % W) + W) % W;
        return r >= 0 && r < rows ? flat[r * W + c] : 0;
    };
}

const pearson = (a, b) => {
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
    const cov = sab / n - sa / n * sb / n;
    return cov / Math.sqrt((saa / n - (sa / n) ** 2) * (sbb / n - (sb / n) ** 2));
};

async function buildPole(name, cache, workers, loiRows, mla) {
    const pole = name === 'north' ? 1 : -1;
    const t0 = Date.now();
    // 1. the DEM cap
    let cap;
    const capFile = cache && path.join(cache, `dem-cap-${name}.i16`);
    if (capFile && fs.existsSync(capFile)) cap = { data: new Int16Array(fs.readFileSync(capFile).buffer.slice(0)) };
    else {
        const rd = reader(SRC.dem);
        const t = await rd.open();
        if (t.levels[0].width !== DEM_W || t.levels[0].height !== DEM_H) throw new Error('DEM layout moved');
        cap = await readRows(rd, 0, pole > 0 ? 0 : DEM_H - CAP_ROWS, CAP_ROWS);
        if (capFile) fs.writeFileSync(capFile, Buffer.from(cap.data.buffer));
    }
    for (const v of cap.data) if (v === -32768) throw new Error(`${name}: DEM cap has no-data`);
    const capAt = capSampler(cap, pole);
    // THE HEIGHTS: MLA in the north poleward of 76° (blended in from 75.5°), DEM v2 elsewhere
    const mlaW = (latDeg) => (pole > 0 && mla) ? Math.min(1, Math.max(0, (latDeg - MLA.fromDeg) / (MLA.fullDeg - MLA.fromDeg))) : 0;
    const heightAt = (latDeg, lonDeg) => {
        const w = mlaW(latDeg), d = capAt(latDeg, lonDeg);
        if (w <= 0) return d;
        const [x, y] = P.stereoForward(pole, latDeg, lonDeg);
        const m = mla.at(x, y);
        return Number.isFinite(m) ? d * (1 - w) + m * w : d;
    };
    // 2. the 500 m height grid to 72°
    const G = P.gridGeometry(pole, P.POLAR.capDeg, P.POLAR.heightCellM);
    G.z = new Float32Array(G.n * G.n);
    for (let j = 0; j < G.n; j++) for (let i = 0; i < G.n; i++) {
        const [x, y] = P.nodeXY(G, i, j), { lat, lon } = P.stereoInverse(pole, x, y);
        G.z[j * G.n + i] = Math.abs(lat) >= P.POLAR.capDeg - 0.5 ? heightAt(lat, lon) : -1e4;   // past the cap: below everything
    }
    // 3. the 1 km map
    const M = P.gridGeometry(pole, P.POLAR.mapDeg, P.POLAR.mapCellM);
    const nn = M.n * M.n, inMap = new Uint8Array(nn), lat = new Float64Array(nn), lon = new Float64Array(nn);
    const nodes = [];
    for (let j = 0; j < M.n; j++) for (let i = 0; i < M.n; i++) {
        const [x, y] = P.nodeXY(M, i, j), ll = P.stereoInverse(pole, x, y), k = j * M.n + i;
        lat[k] = ll.lat; lon[k] = ll.lon;
        if (Math.abs(ll.lat) >= P.POLAR.mapDeg) { inMap[k] = 1; nodes.push(k); }
    }
    console.log(`${name}: height grid ${G.n}², map ${M.n}² (${nodes.length} cells), ${((Date.now() - t0) / 1e3).toFixed(1)} s`);
    // 4. the sweep, in threads
    const t1 = Date.now();
    const chunks = Array.from({ length: workers }, () => []);
    nodes.forEach((k, q) => chunks[q % workers].push(k));
    const psr = new Uint8Array(nn), frac = new Float64Array(nn);
    let offGrid = 0;
    const sweepFile = cache && path.join(cache, `sweep-${name}.f64`);
    if (sweepFile && fs.existsSync(sweepFile)) {
        const b = new Float64Array(fs.readFileSync(sweepFile).buffer.slice(0));
        for (let k = 0; k < nn; k++) { psr[k] = b[2 * k]; frac[k] = b[2 * k + 1]; }
        offGrid = b[2 * nn];
    } else await Promise.all(chunks.map((ks) => new Promise((resolve, reject) => {
        const xy = new Float64Array(ks.length * 2);
        ks.forEach((k, q) => { const [x, y] = P.nodeXY(M, k % M.n, Math.floor(k / M.n)); xy[2 * q] = x; xy[2 * q + 1] = y; });
        const zbuf = new SharedArrayBuffer(G.z.byteLength); new Float32Array(zbuf).set(G.z);
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: { pole, n: G.n, cell: G.cell, half: G.half, R: G.R, zbuf, nodes: xy } });
        w.on('message', ({ out, offGrid: og }) => {
            ks.forEach((k, q) => { psr[k] = out[2 * q]; frac[k] = out[2 * q + 1]; });
            offGrid += og; resolve();
        });
        w.on('error', reject);
    })));
    console.log(`${name}: sweep ${((Date.now() - t1) / 1e3).toFixed(1)} s, off-grid samples ${offGrid}`);
    if (sweepFile && !fs.existsSync(sweepFile)) {
        const b = new Float64Array(2 * nn + 1);
        for (let k = 0; k < nn; k++) { b[2 * k] = psr[k]; b[2 * k + 1] = frac[k]; }
        b[2 * nn] = offGrid; fs.writeFileSync(sweepFile, Buffer.from(b.buffer));
    }
    // 5. quality flag
    const planarAt = planarMask(cap, pole);
    const flags = new Uint8Array(nn);
    const rCells = Math.round(PLANAR.radiusM / M.cell * 2);     // half-km sampling
    for (const k of nodes) {
        if (mlaW(lat[k]) > 0) continue;                 // the flag describes DEM v2; MLA's heights are not it
        const i = k % M.n, j = Math.floor(k / M.n);
        let f = 0, t = 0;
        for (let dy = -rCells; dy <= rCells; dy++) for (let dx = -rCells; dx <= rCells; dx++) {
            if (dx * dx + dy * dy > rCells * rCells) continue;
            const x = (i - M.half + dx / 2) * M.cell, y = (M.half - j - dy / 2) * M.cell, ll = P.stereoInverse(pole, x, y);
            t++; f += planarAt(ll.lat, ll.lon);
        }
        if (f / t > PLANAR.share) flags[k] |= 1;
    }
    // 6. imagery: the 250 m basemap, box-meaned (4 × 4 sub-samples, bilinear) to each 1 km cell
    const baseRd = reader(SRC.base[name], false), baseT = await baseRd.open(), geo = polarGeo(baseT);
    if (Math.sign(geo.latOrigin) !== pole) throw new Error(`${name} mosaic origin latitude ${geo.latOrigin}`);
    const sc = geo.a / P.R_M;                 // our sphere → the mosaic's
    const rho = 2 * geo.a * Math.tan((90 - P.POLAR.mapDeg + 0.2) * Math.PI / 360);
    const px0 = Math.max(0, Math.floor((-rho - geo.x0) / geo.px) - 2), px1 = Math.min(geo.width, Math.ceil((rho - geo.x0) / geo.px) + 2);
    const py0 = Math.max(0, Math.floor((geo.y0 - rho) / geo.px) - 2), py1 = Math.min(geo.height, Math.ceil((geo.y0 + rho) / geo.px) + 2);
    const winW = px1 - px0, winH = py1 - py0;
    let win;
    const winFile = cache && path.join(cache, `base-${name}.u8`);
    if (winFile && fs.existsSync(winFile)) win = new Uint8Array(fs.readFileSync(winFile));
    else { win = await readWindow(baseRd, px0, py0, winW, winH); if (winFile) fs.writeFileSync(winFile, win); }
    const imgAt = (xs, ys) => {     // bilinear at mosaic metres; 0 (no image) poisons the sample
        const fx = (xs - geo.x0) / geo.px - 0.5 - px0, fy = (geo.y0 - ys) / geo.px - 0.5 - py0;
        const i0 = Math.floor(fx), j0 = Math.floor(fy), u = fx - i0, v = fy - j0;
        if (i0 < 0 || j0 < 0 || i0 + 1 >= winW || j0 + 1 >= winH) return -1;
        const a = win[j0 * winW + i0], b = win[j0 * winW + i0 + 1], c = win[(j0 + 1) * winW + i0], d = win[(j0 + 1) * winW + i0 + 1];
        if (!a || !b || !c || !d) return -1;
        return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    };
    const image = new Uint8Array(nn);
    for (const k of nodes) {
        const i = k % M.n, j = Math.floor(k / M.n);
        let s = 0, c = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
            const x = ((i - M.half) + (sx + 0.5) / 4 - 0.5) * M.cell * sc, y = ((M.half - j) - (sy + 0.5) / 4 + 0.5) * M.cell * sc;
            const v = imgAt(x, y); if (v >= 0) { s += v; c++; }
        }
        image[k] = c >= 8 ? Math.max(1, Math.round(s / c)) : 0;
    }
    // 7. heights at the map cells, whole metres
    const elev = new Int16Array(nn).fill(P.ELEV_NONE);
    for (const k of nodes) elev[k] = Math.round(heightAt(lat[k], lon[k]));
    const sunlit = new Uint8Array(nn);
    for (const k of nodes) sunlit[k] = P.encodeSunlit(psr[k] === 1, frac[k]);

    // ── checks (recorded in polar.json; tests/mercury-polar.mjs reads them) ──
    const checks = {};
    // (a) THE FRAME: the 750 nm polar mosaic against the tiled LOI global mosaic over 66–79°,
    //     with the mirrored (x → −x) and quarter-turned projections as controls.
    const cRd = reader(SRC.c750[name], false), cT = await cRd.open(), cGeo = polarGeo(cT);
    const ringLat = pole > 0 ? [66, 79] : [-79, -66];
    const samples = loiRows[name];
    const want = (variant) => samples.map(([la, lo]) => {
        let [x, y] = P.stereoForward(pole, la, lo, cGeo.a);
        if (variant === 'mirror') x = -x;
        if (variant === 'quarter') [x, y] = [-y, x];
        return [Math.floor((x - cGeo.x0) / cGeo.px), Math.floor((cGeo.y0 - y) / cGeo.px)];
    });
    const variants = {};
    for (const v of ['as-read', 'mirror', 'quarter']) {
        const px = want(v);
        // fetch the needed pixels tile by tile
        const lv = cT.levels[0], byTile = new Map();
        px.forEach(([X, Y], q) => {
            if (X < 0 || Y < 0 || X >= lv.width || Y >= lv.height) return;
            const k = Math.floor(Y / lv.tileH) * lv.tilesAcross + Math.floor(X / lv.tileW);
            if (!byTile.has(k)) byTile.set(k, []); byTile.get(k).push(q);
        });
        const val = new Float64Array(px.length).fill(NaN);
        const keys = [...byTile.keys()];
        for (let o = 0; o < keys.length; o += 24) {
            const m = await cRd.tiles(0, keys.slice(o, o + 24));
            for (const [k, tile] of m) for (const q of byTile.get(k)) {
                const [X, Y] = px[q]; const v = tile ? tile[(Y % lv.tileH) * lv.tileW + (X % lv.tileW)] : 0;
                if (v) val[q] = v;
            }
        }
        const a = [], b = [];
        samples.forEach(([, , l], q) => { if (val[q] > 0) { a.push(val[q]); b.push(l); } });
        variants[v] = { r: +pearson(a, b).toFixed(4), n: a.length };
    }
    checks.frame = { reference: 'tiled LOI global mosaic (256 px/°), 50 points in each of 120 of its 1° tiles', mosaic: SRC.c750[name], ring: ringLat, ...variants };
    // (b) the permanently dark cells are dark in MESSENGER's images (a never-lit floor is imaged
    //     only by light scattered from sunlit walls), against the same cells turned 180° about the
    //     pole (control).
    const darkStat = (pick) => {
        const vals = [];
        for (const k of nodes) { if (!pick(k)) continue; if (image[k] > 0 && !flags[k]) vals.push(image[k]); }
        vals.sort((x, y) => x - y);
        return { n: vals.length, medianDn: vals.length ? vals[vals.length >> 1] : null };
    };
    const allImg = darkStat(() => true);
    const psrImg = darkStat((k) => sunlit[k] === 0);
    const rotImg = darkStat((k) => sunlit[nn - 1 - k] === 0 && inMap[nn - 1 - k]);
    const mir = (k) => Math.floor(k / M.n) * M.n + (M.n - 1 - (k % M.n));       // x → −x
    const mirImg = darkStat((k) => sunlit[mir(k)] === 0 && inMap[mir(k)]);
    let pd = 0, pn = 0; for (const k of nodes) if (sunlit[k] === 0 && image[k] > 0) { pn++; if (image[k] <= 10) pd++; }
    checks.darkness = { psrImagedDarkShare: +(pd / (pn || 1)).toFixed(3), allMedianDn: allImg.medianDn, psrMedianDn: psrImg.medianDn, psrN: psrImg.n,
        turnedMedianDn: rotImg.medianDn, turnedN: rotImg.n, mirroredMedianDn: mirImg.medianDn, mirroredN: mirImg.n };
    // (c) the planar share in the map, and the stats
    let flagged = 0; for (const k of nodes) if (flags[k]) flagged++;
    checks.planarFlaggedPct = +(100 * flagged / nodes.length).toFixed(3);
    checks.offGridSamples = offGrid;
    // (d) the heights' source, and — for MLA — its frame against DEM v2 in latitude bands, with
    //     the mirrored (x → −x) and flipped (y → −y) MLA grids as controls
    if (mlaW(90 * pole) > 0) {
        const cmp = (lo, hi, fx, fy) => {
            const a = [], b = [];
            for (const k of nodes) {
                if (Math.abs(lat[k]) < lo || Math.abs(lat[k]) >= hi || (k % 3)) continue;
                const [x, y] = P.stereoForward(pole, lat[k], lon[k]);
                const m = mla.at(fx * x, fy * y);
                if (Number.isFinite(m)) { a.push(capAt(lat[k], lon[k])); b.push(m); }
            }
            const d = a.map((v, q) => v - b[q]).sort((p, q) => p - q);
            return { r: +pearson(a, b).toFixed(4), medianDemMinusMlaM: Math.round(d[d.length >> 1]), n: a.length };
        };
        checks.heights = { source: 'MLA HDEM_75N_250M (1 km box mean) poleward of 76°, DEM v2 below', mlaSha256: mla.sha,
            bands: [[80, 84], [84, 88], [88, 90]].map(([lo, hi]) => ({ lat: [lo, hi], ...cmp(lo, hi, 1, 1),
                mirroredR: cmp(lo, hi, -1, 1).r, flippedR: cmp(lo, hi, 1, -1).r })) };
    } else checks.heights = { source: 'USGS DEM v2 (no MLA polar grid for this pole)' };
    // (e) THE PUBLISHED TRAPS (js/mercury/polar-literature.js): our shadow near each published
    //     cold trap against its area, with mirrored and turned circles as controls
    {
        const Mq = P.decodePolar({ pole: name, n: M.n, cellM: M.cell, radiusM: M.R, mapDeg: P.POLAR.mapDeg },
            (() => { const r = new Uint8Array(nn * 5), dv = new DataView(r.buffer); for (let k = 0; k < nn; k++) dv.setInt16(2 * k, elev[k], true);
                r.set(sunlit, 2 * nn); r.set(image, 3 * nn); r.set(flags, 4 * nn); return r; })());
        const ts = P.trapScore(Mq, LIT.TRAPS[name]);
        checks.traps = { source: LIT.SOURCE.traps, skipped: ts.skipped, bands: ts.bands.map((b) => ({ lat: [b.latFrom, b.latTo], n: b.n,
            publishedKm2: Math.round(b.publishedKm2), oursKm2: Math.round(b.oursKm2), mirroredKm2: Math.round(b.mirroredKm2),
            turnedKm2: Math.round(b.turnedKm2), recall: +b.recall.toFixed(3) })) };
    }

    // ── write ──
    const raw = Buffer.alloc(nn * 5);
    for (let k = 0; k < nn; k++) raw.writeInt16LE(elev[k], 2 * k);
    raw.set(sunlit, 2 * nn); raw.set(image, 3 * nn); raw.set(flags, 4 * nn);
    const gz = zlib.gzipSync(raw, { level: 9, mtime: 0 });
    const Mp = P.decodePolar({ pole: name, n: M.n, cellM: M.cell, radiusM: M.R, mapDeg: P.POLAR.mapDeg }, new Uint8Array(raw));
    const stats = P.polarStats(Mp).map((b) => ({ latDeg: b.latDeg, areaKm2: Math.round(b.areaKm2), psrKm2: +b.psrKm2.toFixed(1),
        psrInterpKm2: +b.psrInterpKm2.toFixed(1), interpKm2: +b.interpKm2.toFixed(1), psrPct: +b.psrPct.toFixed(3), sunlitMean: +b.sunlitMean.toFixed(4), capAreaKm2: Math.round(P.capAreaKm2(b.latDeg)) }));
    let zMin = Infinity, zMax = -Infinity; for (const k of nodes) { zMin = Math.min(zMin, elev[k]); zMax = Math.max(zMax, elev[k]); }
    console.log(`${name}: done in ${((Date.now() - t0) / 1e3).toFixed(0)} s`, JSON.stringify({ stats, checks }));
    return {
        gz, meta: {
            file: `polar-${name}.bin.gz`, pole: name, n: M.n, cellM: M.cell, radiusM: M.R, mapDeg: P.POLAR.mapDeg,
            layers: ['elev int16 LE (m above 2439.4 km; -32768 off the map)', 'sunlit uint8 (0 = permanent shadow; else round(fraction × 255), ≥ 1)',
                'image uint8 (250 m basemap box-meaned; 0 = no image)', 'flags uint8 (bit 0: DEM v2 is a planar interpolation here — never set where the heights are MLA\'s)'],
            rawSha256: crypto.createHash('sha256').update(raw).digest('hex'),
            fileSha256: crypto.createHash('sha256').update(gz).digest('hex'),
            elevRangeM: [zMin, zMax], mosaic: { key: SRC.base[name], geo: { ...geo } },
            stats, checks,
        },
    };
}

async function main() {
    const check = process.argv.includes('--check');
    const cache = arg('--cache', null); if (cache) fs.mkdirSync(cache, { recursive: true });
    const workers = Number(arg('--workers', os.cpus().length));
    const heads = {};
    for (const [k, v] of Object.entries({ dem: SRC.dem, loi: SRC.loi, baseN: SRC.base.north, baseS: SRC.base.south, c750N: SRC.c750.north, c750S: SRC.c750.south })) heads[k] = { key: v, ...(await headOf(v)) };
    const mla = await loadMla(cache);
    heads.mla = { url: MLA.url, label: MLA.label, bytes: MLA.bytes, sha256: mla.sha };
    // the frame check's reference: the tiled LOI global mosaic (256 px/°, no overviews), read at
    // 120 of its 1° tiles per pole in the 66–79° ring — 50 points inside each tile
    const loiRd = reader(SRC.loi), loiT = await loiRd.open(), lv = loiT.levels[0];
    const loiRows = {};
    for (const name of ['north', 'south']) {
        const pts = [];
        const f = cache && path.join(cache, `loi-pts-${name}.json`);
        if (f && fs.existsSync(f)) loiRows[name] = JSON.parse(fs.readFileSync(f, 'utf8'));
        else {
            const tiles = new Map();
            for (let q = 0; q < 120; q++) {
                const la = (name === 'north' ? 66 : -79) + 13 * ((q * 0.6180339887) % 1);
                const lo = -180 + 360 * ((q * 0.4142135624) % 1);
                const ty = Math.floor((90 - la)), tx = Math.floor(lo + 180);
                tiles.set(ty * lv.tilesAcross + tx, [ty, tx]);
            }
            const m = await loiRd.tiles(0, [...tiles.keys()]);
            for (const [k, tile] of m) {
                const [ty, tx] = tiles.get(k);
                for (let q = 0; q < 50; q++) {
                    const X = Math.floor(256 * ((q * 0.7548776662 + 0.1) % 1)), Y = Math.floor(256 * ((q * 0.5698402910 + 0.3) % 1));
                    const v = tile ? tile[Y * 256 + X] : 0;
                    if (v) pts.push([90 - ty - (Y + 0.5) / 256, -180 + tx + (X + 0.5) / 256, v]);
                }
            }
            loiRows[name] = pts;
            if (f) fs.writeFileSync(f, JSON.stringify(pts));
        }
    }
    const meta = {
        generated_by: 'scripts/build-mercury-polar.mjs',
        licence: 'NASA / USGS — US government works (public domain)',
        credit: 'MESSENGER: NASA / JHU APL / Carnegie Institution of Washington · DEM: USGS Astrogeology (Becker et al. 2016) · north polar heights: MESSENGER MLA team, NASA PDS Geosciences Node · polar mosaics: USGS Astrogeology',
        projection: 'polar stereographic on the 2439.4 km sphere, true scale at the pole, central meridian 0° E (js/mercury/polar.js)',
        sources: heads, polar: { ...P.POLAR }, planar: { ...PLANAR }, mla: { fromDeg: MLA.fromDeg, fullDeg: MLA.fullDeg, boxKm: 2 * MLA.box * MLA.cellM / 1000, offsetM: MLA.offsetM }, poles: {},
    };
    const files = {};
    for (const name of ['north', 'south']) {
        const r = await buildPole(name, cache, workers, loiRows, mla);
        files[r.meta.file] = r.gz; meta.poles[name] = r.meta;
    }
    files['polar.json'] = Buffer.from(JSON.stringify(meta, null, 2) + '\n');
    if (check) {
        let bad = 0;
        for (const [f, b] of Object.entries(files)) {
            const cur = fs.readFileSync(path.join(OUT, f));
            if (!cur.equals(b)) { console.error(`DRIFT: ${f}`); bad++; } else console.log(`same: ${f}`);
        }
        process.exit(bad ? 2 : 0);
    }
    for (const [f, b] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), b);
    console.log('wrote', Object.keys(files).join(', '));
}
