/**
 * sgra-variability.mjs — the simulated weather round Sagittarius A* has the
 * statistics that were measured, is the same for every visitor, and its gas
 * turns the right way.                       node tests/sgra-variability.mjs
 */
import assert from 'node:assert/strict';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import * as V from '../js/sgra/variability.js';
import * as F from '../js/sgra/flow.js';
import * as L from '../js/sgra/lens-map.js';
import { CONSTRAINTS as K } from '../js/sgra/constraints.js';
import { FITS } from '../js/sgra/fit-data.js';
import { INC } from '../js/sgra/model.js';

const f = FITS[2], opt = { a: f.a, inc: INC, mix: f.mix }, median = (x) => [...x].sort((a, b) => a - b)[x.length >> 1];
const M3 = (z) => { const m = z.reduce((a, b) => a + b) / z.length; return Math.sqrt(z.reduce((a, b) => a + (b - m) ** 2, 0) / z.length) / m; };

if (!isMainThread) { // light curves in three threads
    const map = L.buildMap(opt, f.m, 230e9, L.mapSpec({ nIn: 24, nOut: 56, nPsi: 56, K: 10 })), sp = map.spec, A = []; for (let j = 0; j < sp.nRow; j++) for (let c = 0; c < sp.nPsi; c++) A.push(L.cellArea(map, j, c));
    const G = new V.GasField(opt), px = (F.RG_MUAS * F.MUAS_RAD) ** 2 / F.JY, flux = (g) => { let q = 0, i = 0; for (let j = 0; j < sp.nRow; j++) for (let c = 0; c < sp.nPsi; c++) q += A[i++] * L.sumSlots(map, j, c, g); return q * px; };
    const still = flux(), out = []; for (let w = workerData; w < 24; w += 3) { const t0 = 1.79e9 + w * 86400 * 3.3, x = [], y = []; for (let q = 0; q < 18; q++) { G.at((t0 + q * 600) / F.TG_S); const v = flux((lr, ph, z) => G.glow(lr, ph, z)); x.push(v); y.push(v / still * V.slowFlux(t0 + q * 600)); } out.push([M3(x), M3(y), y.reduce((a, b) => a + b) / 18]); }
    parentPort.postMessage({ still, out });
} else {
    let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
    const jobs = [0, 1, 2].map((k) => new Promise((r, e) => new Worker(new URL(import.meta.url), { workerData: k }).on('message', r).on('error', e)));
    { let v = 0, lag = 0, p = 0; const G = [0, 0], N = 200000; for (let k = 0; k < N; k++) { V.normals(1, 7, 84900000 + k, G); v += G[0] ** 2; lag += p * G[0]; p = G[0]; } assert.ok(Math.abs(v / N - 1) < 0.02 && Math.abs(lag / N) < 0.01, `${v / N} ${lag / N}`); ok('random draws have unit spread and neighbours are independent'); }
    { // everyone sees the same: opened now, opened earlier and left running, and scrubbed back
        const t = 1.7985e9 / F.TG_S + 0.37, a = new V.GasField(opt), b = new V.GasField(opt); b.at(t - 2000); for (let k = 1900; k > 0; k -= 100) b.at(t - k);
        const x = Float32Array.from(a.at(t)), y = b.at(t); let w = 0; for (let i = 0; i < x.length; i++) w = Math.max(w, Math.abs(x[i] - y[i])); assert.ok(w < 0.02, `${w}`);
        a.at(t + 500); const z = a.at(t); w = 0; for (let i = 0; i < x.length; i++) w = Math.max(w, Math.abs(x[i] - z[i])); assert.ok(w < 1e-6, `${w}`);
        ok('the same instant gives the same gas whenever the page was opened, and after scrubbing back');
        // smooth between steps
        const u = Float32Array.from(a.at(Math.ceil(t) - 1e-6)), v = a.at(Math.ceil(t) + 1e-6); w = 0; for (let i = 0; i < u.length; i++) w = Math.max(w, Math.abs(u[i] - v[i])); assert.ok(w < 1e-3, `${w}`);
        // spread 1 everywhere it shines
        const { nr, nphi } = V.FIELD, vr = new Float64Array(nr); for (let k = 0; k < 160; k++) { const T = a.at(t + 40 * k); for (let j = 0; j < nr; j++) for (let p = 0; p < nphi; p++) vr[j] += T[j * nphi + p] ** 2 / nphi / 160; }
        assert.ok(vr.every((q) => q > 0.5 && q < 1.7), [...vr].map((q) => q.toFixed(2)).join(' ')); ok('the gas pattern is smooth in time and equally rough at every radius');
        { // height: the same spread at every height, and gas z scale heights apart is alike by cos(lift·z); without the second layer it would be one curtain from top to bottom
            const ln = (z, k) => { const lr = Math.log(3 + (k % 17)), p = k * 0.7; return Math.log(a.glow(lr, p, z)) / V.FIELD.sigma + V.FIELD.sigma / 2; }, Z = [0, 0.5, 1, 2], s = Z.map(() => [0, 0]); let N = 0; for (let q = 0; q < 120; q++) { a.at(t + 40 * q); for (let k = 0; k < 90; k++) { N++; const u = ln(0, k); Z.forEach((z, i) => { const v = ln(z, k); s[i][0] += u * v; s[i][1] += v * v; }); } }
            Z.forEach((z, i) => { assert.ok(Math.abs(s[i][1] / N - 1) < 0.2, `spread at height ${z}: ${s[i][1] / N}`); assert.ok(Math.abs(s[i][0] / N - Math.cos(V.FIELD.lift * z)) < 0.12, `height ${z}: ${s[i][0] / N} vs ${Math.cos(V.FIELD.lift * z)}`); }); ok(`the gas changes with height: alike by ${(s[2][0] / N).toFixed(2)} one scale height up (${Math.cos(V.FIELD.lift).toFixed(2)} intended, 1 would be a curtain)`); a.at(t);
        }
        // turning: the pattern at 8 GM/c² goes round at the flow's rate
        const j = Math.round((Math.log(8) - a.l0) / a.dl), A = Float32Array.from(a.at(t)).slice(j * nphi, (j + 1) * nphi), B = a.at(t + 6).slice(j * nphi, (j + 1) * nphi); let best = [-9, 0]; for (let s = -40; s <= 40; s++) { let c = 0; for (let p = 0; p < nphi; p++) c += A[p] * B[(p + s + nphi * 2) % nphi]; if (c > best[0]) best = [c, s]; }
        const want = F.gasFlow(f.a, f.mix).rate(8) * 6 / (2 * Math.PI) * nphi; assert.ok(Math.abs(best[1] - want) < 2.5, `${best[1]} vs ${want}`); ok(`gas at 8 GM/c² is carried round at the flow's own speed (${best[1]} cells, ${want.toFixed(1)} expected)`);
    }
    { const x = []; for (let k = 0; k < 400 * 24 * 12; k++) x.push(V.nirFlux(1.6e9 + k * 300)); x.sort((a, b) => a - b); const P = [0.05, 0.14, 0.5, 0.86, 0.95].map((p) => x[Math.floor(p * x.length)]), E = [0.07, 0.1, 0.3, 1.7, 3.8]; P.forEach((v, k) => assert.ok(Math.abs(v - K.nirPct.value[k]) < E[k], `${v}`)); assert.ok(x.at(-1) <= V.NIR_TOP + 1e-9);
        const fl = V.flaresBetween(1.6e9, 1.6e9 + 90 * 86400).filter((q) => q.t1 - q.t0 >= 1200).length / 90; assert.ok(fl > 1 && fl < 6, `${fl}`); ok(`infrared: ${P.map((v) => v.toFixed(2)).join(' / ')} mJy at 5/14/50/86/95 %, as GRAVITY measured; ${fl.toFixed(1)} flares a day last 20 minutes or more`); }
    { let t = 1.7985e9; while (!V.flareAt(t, 0.5)) t += 600; const q = V.flareAt(t, 0.5); assert.ok(Math.abs(q.periodS / 60 - 60) < 1.5 && q.age >= 0); const r = V.flareAt(t + 60, 0.5); if (r && r.t0 === q.t0) { const d = r.phase - q.phase; assert.ok(Math.abs(Math.atan2(Math.sin(d), Math.cos(d)) - 2 * Math.PI * 60 / q.periodS) < 1e-6); } ok('a flare goes round at 8.9 GM/c² once an hour'); }
    const got = await Promise.all(jobs), all = got.flatMap((g) => g.out), gas = median(all.map((q) => q[0])), tot = all.map((q) => q[1]), med = median(tot);
    assert.ok(med > 0.029 && med < 0.055, `${med}`); assert.ok(gas < med && gas > 0.012, `${gas}`); const alma = [0.049, 0.029, 0.040, 0.040, 0.115];
    ok(`230 GHz varies by ${(100 * med).toFixed(1)} % within 3 hours; ALMA's five 2017 values have median ${(100 * median(alma)).toFixed(1)} % (gas pattern alone ${(100 * gas).toFixed(1)} %)`);
    // the packed map is the same picture as the direct calculation
    assert.ok(Math.abs(got[0].still / f.v.flux230 - 1) < 0.01, `${got[0].still}`);
    const map = L.buildMap(opt, f.m, 230e9, L.mapSpec({ nIn: 8, nOut: 16, nPsi: 12, K: 12 })), tr = F.makeTracer(opt); let worst = 0;
    for (let j = 0; j < 24; j += 3) for (let c = 0; c < 12; c += 2) { const psi = (c + 0.5) / 12 * 2 * Math.PI, rho = L.edgeAt(map.edge.r, psi) * (1 + L.rowToS((j + 0.5) / 24, map.spec.yc, map.spec.smax)), q = tr(map.edge.cx + rho * Math.cos(psi), map.edge.cy + rho * Math.sin(psi)), I = F.rayIntensity(q, f.m, 230e9); if (I > 1e-7) worst = Math.max(worst, Math.abs(L.sumSlots(map, j, c) / I - 1)); }
    assert.ok(worst < 0.03, `${worst}`); for (const y of [0.05, 0.29, 0.31, 0.9]) assert.ok(Math.abs(L.sToRow(L.rowToS(y, 0.3, 4), 0.3, 4) - y) < 1e-9);
    for (const o of [opt, { ...opt, inc: 70 }]) { const q = L.buildMap(o, f.m, 230e9, L.mapSpec({ nIn: 12, nOut: 30, nPsi: 40, K: 8 })), { nRow, K: KK } = q.spec; let bad = 0, tot = 0; for (let s = 0; s < KK; s++) for (let j = 0; j < nRow; j++) for (let c = 0; c < q.W - 1; c++) { const i = ((s * nRow + j) * q.W + c) * 4 + 1; tot++; if (Math.abs(q.rays[i + 4] - q.rays[i]) > 3.2) bad++; } assert.equal(bad, 0, `${bad}/${tot}`); }
    { // no false streaks: from row to row across the photon ring, a slot that carries light never jumps from the near side of the disc to the far side
        const jumps = (shared) => { const q = L.buildMap(opt, f.m, 230e9, L.mapSpec({ nIn: 20, nOut: 52, nPsi: 24, K: 12, shared })), { nRow, K: KK } = q.spec, tot = (j, c) => { let t = 0; for (let s = 0; s < KK; s++) t += q.rays[((s * nRow + j) * q.W + c) * 4 + 2]; return t; }; let peak = 0, top = 0, n = 0; for (let c = 1; c <= 24; c++) for (let j = 0; j < nRow; j++) peak = Math.max(peak, tot(j, c));
            for (let c = 1; c <= 24; c++) for (let j = 0; j + 1 < nRow; j++) { const t = tot(j, c); if (t < 1e-3 * peak) continue; for (let s = 0; s < KK - 1; s++) { const i = ((s * nRow + j) * q.W + c) * 4, k = i + q.W * 4, d = q.rays[k + 1] - q.rays[i + 1]; if (Math.min(q.rays[i + 2], q.rays[k + 2]) > 0.03 * t) { n++; top = Math.max(top, Math.abs(Math.atan2(Math.sin(d), Math.cos(d)))); } } } return { top, n }; };
        const now = jumps(false), old = jumps(true); assert.ok(now.top < 0.8 && now.n > 2000 && old.top > 1.2, JSON.stringify([now, old])); assert.deepEqual(L.slotShare(12), [6, 5, 1]);
    }
    ok(`the map the screen draws from matches the direct calculation (worst ray ${(100 * worst).toFixed(1)} %)`);
    console.log(`sgra-variability: ${n} checks passed`);
}
