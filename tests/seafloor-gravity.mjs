/**
 * seafloor-gravity.mjs — gates for the satellite instrument (js/seafloor/gravity-depth.js, SEA_FLOOR_EARTH_PLAN.md S3).
 *
 *   node tests/seafloor-gravity.mjs
 *
 * Identities and independent paths, never the kernel against itself:
 *  1. the 2-D FFT round trip, and a unit radial filter returning the grid unchanged;
 *  2. the Gaussian seamount: with the summit at the surface the Hankel integral IS the Bouguer slab
 *     (any width); and the Hankel peak agrees with a forward model run on a GRID by FFT (two paths);
 *  3. planted relief: gravity computed forward from a known topography and inverted back recovers it
 *     in the band; NEGATIVE CONTROL: without downward continuation the recovery is measurably worse;
 *  4. THE LEAK TEST: the hold-out prediction of a block must not change when that block's own depths
 *     are changed by 1 km (exactly); NEGATIVE CONTROL: a model that does NOT erase the block does move;
 *  5. the real windows decode to their index, and the committed scores reproduce (--check);
 *     the measured findings are pinned as measured, never as targets.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as GD from '../js/seafloor/gravity-depth.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p));
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`); n++; };
const corr = (a, b) => { let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length; let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; } return sab / Math.sqrt(saa * sbb); };

// ── 1. FFT ──────────────────────────────────────────────────────────────────
console.log('1. FFT round trip, identity filter');
{
    const nx = 64, ny = 32, re = new Float64Array(nx * ny), im = new Float64Array(nx * ny), r = GD.rng(3);
    for (let k = 0; k < re.length; k++) re[k] = r() - 0.5;
    const orig = Float64Array.from(re);
    GD._fft2(re, im, nx, ny); GD._fft2(re, im, nx, ny, true);
    let worst = 0; for (let k = 0; k < re.length; k++) worst = Math.max(worst, Math.abs(re[k] - orig[k]), Math.abs(im[k]));
    ok(worst < 1e-12, `2-D FFT forward + inverse is the identity (${worst.toExponential(1)})`);
    // Bluestein (any length) against the direct DFT sum
    for (const N of [7, 23, 210, 422]) {
        const a = new Float64Array(N).map(() => r() - 0.5), b = new Float64Array(N).map(() => r() - 0.5), ar = Float64Array.from(a), ai = Float64Array.from(b);
        GD._fftAny(ar, ai);
        let e = 0; for (let k = 0; k < N; k++) { let sr = 0, si = 0; for (let t = 0; t < N; t++) { const ang = -2 * Math.PI * k * t / N; sr += a[t] * Math.cos(ang) - b[t] * Math.sin(ang); si += a[t] * Math.sin(ang) + b[t] * Math.cos(ang); } e = Math.max(e, Math.abs(sr - ar[k]), Math.abs(si - ai[k])); }
        ok(e < 1e-9, `any-length FFT = the direct DFT sum (N = ${N}, ${e.toExponential(1)})`);
    }
    const v = new Float64Array(37 * 23).map(() => r() * 100), id = GD.radialFilter(v, 37, 23, 3.7, 3.7, () => 1);
    let w2 = 0; for (let k = 0; k < v.length; k++) w2 = Math.max(w2, Math.abs(id[k] - v[k]));
    ok(w2 < 1e-9, 'a unit filter on a reflection-padded grid returns the grid unchanged');
}

// ── 2. the seamount ─────────────────────────────────────────────────────────
console.log('2. seamount: Bouguer limit, Hankel vs grid');
{
    for (const s of [2, 10, 60]) near(GD.seamountSignal({ heightM: 1000, sigmaKm: s, floorM: 0 }).gravityMgal, GD.BOUGUER_MGAL_PER_M * 1000, 0.002 * GD.BOUGUER_MGAL_PER_M * 1000, `summit at the surface ⇒ the Bouguer slab (σ = ${s} km)`);
    near(GD.BOUGUER_MGAL_PER_M, 2 * Math.PI * 6.674e-11 * 1770 * 1e5, 1e-12, 'Bouguer factor = 2πGΔρ in mGal/m');
    // forward on a grid by FFT: a Gaussian planted on a 2 km grid, continued up 4 km
    const nx = 256, ny = 256, dx = 2, sig = 8, H = 1500, d = 4;
    const h = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = (i - nx / 2) * dx, y = (j - ny / 2) * dx; h[j * nx + i] = H * Math.exp(-(x * x + y * y) / (2 * sig * sig)); }
    const g = GD.radialFilter(h, nx, ny, dx, dx, (k) => GD.admittance(k, d));
    const peakGrid = g[(ny / 2) * nx + nx / 2], peakHankel = GD.seamountSignal({ heightM: H, sigmaKm: sig, floorM: d * 1000 }).gravityMgal;
    near(peakGrid, peakHankel, 0.01 * peakHankel, `grid FFT forward (${peakGrid.toFixed(2)} mGal) = Hankel (${peakHankel.toFixed(2)} mGal)`);
    const deep = GD.seamountSignal({ heightM: H, sigmaKm: sig, floorM: 8000 }).gravityMgal;
    ok(deep < peakHankel, 'the same seamount deeper down shows less gravity (upward continuation)');
}

// ── 3. planted relief recovered ─────────────────────────────────────────────
console.log('3. planted relief: forward, then invert');
{
    const nx = 192, ny = 160, dx = 2, d = 4.5, r = GD.rng(11);
    const h = new Float64Array(nx * ny);
    for (let s = 0; s < 120; s++) { const cx = r() * nx * dx, cy = r() * ny * dx, sg = 3 + r() * 5, A = (r() - 0.3) * 1500; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = i * dx - cx, y = j * dx - cy; h[j * nx + i] += A * Math.exp(-(x * x + y * y) / (2 * sg * sg)); } }
    const g = GD.radialFilter(h, nx, ny, dx, dx, (k) => GD.admittance(k, d));
    const band = GD.radialFilter(h, nx, ny, dx, dx, GD.highPass);
    const back = GD.radialFilter(g, nx, ny, dx, dx, (k) => GD.inverseTransfer(k, d, 4));
    const flat = GD.radialFilter(g, nx, ny, dx, dx, (k) => GD.inverseTransfer(k, d, 0, { continuation: false }));
    // the exact inverse is exact: forward then 1/Z in the band returns the band
    const exact = GD.radialFilter(g, nx, ny, dx, dx, (k) => GD.highPass(k) / GD.admittance(k, d));
    ok(1 - corr(exact, band) ** 2 < 1e-9, 'forward then the exact inverse returns the planted band');
    // NEGATIVE CONTROL: padded to a power of two the reflected copy has a seam, and continuation amplifies it
    const gp = GD.radialFilter(h, nx, ny, dx, dx, (k) => GD.admittance(k, d), { pad: 'pow2' });
    const seam = GD.radialFilter(gp, nx, ny, dx, dx, (k) => GD.highPass(k) / GD.admittance(k, d), { pad: 'pow2' });
    ok(1 - corr(seam, band) ** 2 > 0.5, `NEGATIVE CONTROL: power-of-two padding leaves a seam the continuation blows up (${(100 * (1 - corr(seam, band) ** 2)).toFixed(0)} % unexplained)`);
    // the pipeline FITS a scale, so judge the share of the band left unexplained after the best scale
    const unexplained = (p) => 1 - corr(p, band) ** 2;
    const ub = unexplained(back), uf = unexplained(flat);
    ok(ub < 0.02, `downward continuation recovers small planted seamounts (σ 3–8 km): ${(100 * ub).toFixed(2)} % unexplained`);
    ok(uf > 5 * ub, `NEGATIVE CONTROL: without it ${(100 * uf).toFixed(1)} % is unexplained — continuation matters for features of a few km, which is why it can be LEVEL on trench windows`);
}

// ── 4. the leak test ────────────────────────────────────────────────────────
console.log('4. hold-out does not see its own block');
const idx = JSON.parse(rd('data/seafloor/gravity-index.json'));
const load = (id) => { const m = idx.sites.find((s) => s.id === id); return GD.decodeWindow(m, new Uint8Array(zlib.gunzipSync(rd('data/seafloor/' + m.file)))); };
{
    const w = load('diamantina');
    const rel = GD.bandRelief(w);
    const base = GD.holdoutScore(w, { rel });
    const blk = base.blockDetail[Math.floor(base.blockDetail.length / 2)];
    const inB = (k) => { const j = Math.floor(k / w.nx), i = k - j * w.nx; return j >= blk.j0 && j < blk.j1 && i >= blk.i0 && i < blk.i1; };
    // predictions in the block: from the block's own residual sums (pred − truth); shift truth by +1000 m
    const w2 = { ...w, elev: Float64Array.from(w.elev, (v, k) => inB(k) ? v + 1000 : v) };
    const s2 = GD.holdoutScore(w2, { rel });
    const b2 = s2.blockDetail.find((b) => b.j0 === blk.j0 && b.i0 === blk.i0);
    // every prediction is unchanged, so every residual moves by exactly −1000: ss2 = ss − 2000·Σr + n·1e6
    // check via the regional-only control, whose prediction must also be blind to the block
    const pred1 = predsInBlock(w, rel, blk), pred2 = predsInBlock(w2, rel, blk);
    let worst = 0; for (let i = 0; i < pred1.length; i++) worst = Math.max(worst, Math.abs(pred1[i] - pred2[i]));
    ok(worst < 1e-6, `changing a held block's own depths by 1 km leaves its predictions unchanged (max ${worst.toExponential(1)} m)`);
    ok(b2 && b2.n === blk.n, 'the same block is scored');
    // NEGATIVE CONTROL: the whole-window fit (which sees everything) does move
    const p1 = GD.predictWindow(w, rel).pred, p2 = GD.predictWindow(w2, rel).pred;
    let moved = 0; for (let k = 0; k < p1.length; k++) if (inB(k)) moved = Math.max(moved, Math.abs(p1[k] - p2[k]));
    ok(moved > 50, `NEGATIVE CONTROL: a model that is NOT blind to the block moves by ${moved.toFixed(0)} m`);
}
function predsInBlock(w, rel, blk) {
    // re-run the kernel's own hold-out machinery for one block and read its predictions back
    const pr = GD._holdoutPredictions(w, rel, blk);
    return pr;
}

// ── 5. real windows + committed scores ──────────────────────────────────────
console.log('5. the real windows and the committed scores');
{
    for (const m of idx.sites) {
        const w = load(m.id);
        let full = 0, ocean = 0; for (let k = 0; k < w.meas.length; k++) { if (w.meas[k] === 64) full++; if (w.meas[k] !== 255) ocean++; }
        assert.equal(full, m.fully_measured_cells, `${m.id} truth cells`); assert.equal(ocean, m.ocean_cells, `${m.id} ocean cells`); n += 2;
    }
    ok(idx.skipped.some((s) => s.id === 'molloy' && /80/.test(s.reason)), 'Molloy Deep is skipped (past the ±80° gravity grid), never filled');
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-seafloor-gravity-scores.mjs'), '--check']).toString();
    ok(/reproduces/.test(out), 'gravity-scores.json reproduces from the kernel');
    const sc = JSON.parse(rd('data/seafloor/gravity-scores.json'));
    const p = sc.pooled_rms_m;
    // MEASURED 2026-11-30, pinned as measured — never as targets:
    ok(p.ours < p.regional_only * 0.8, `pooled: gravity beats the soundings alone (${p.ours} vs ${p.regional_only} m)`);
    ok(sc.tally.vs_regional_only.behind === 0 && sc.tally.vs_regional_only.ahead >= 12, `gravity is never behind the soundings alone (${JSON.stringify(sc.tally.vs_regional_only)})`);
    ok(Math.abs(p.ours - p.no_continuation) / p.ours < 0.03, `downward continuation is LEVEL with no continuation at this scale (${p.ours} vs ${p.no_continuation} m) — recorded, not tuned`);
    ok(sc.sites.find((s) => s.id === 'argentine').vs_regional_only.verdict !== 'ahead', 'the sediment-buried Argentine Basin gains nothing from gravity (measured)');
    ok(p.ours > sc.published_comparison.value_m, 'the hold-out RMS here is not the published global figure (whole 1° blocks hidden, trench windows) — the page says so');
}
console.log(`seafloor-gravity: ${n} checks passed`);
