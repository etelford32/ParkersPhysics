/** sgra-eht.mjs — the EHT comparison: data sane, scoring honest, shipped scores current.   node tests/sgra-eht.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as E from '../js/sgra/eht.js';
import { SCORES } from '../js/sgra/eht-scores.js';
import { scatterFactor, visibility } from '../js/sgra/observables.js';
import { MUAS_RAD, RG_MUAS } from '../js/sgra/flow.js';
let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const D = JSON.parse(fs.readFileSync(new URL('../data/sgra/eht-2017.json', import.meta.url)));
{ // the data themselves
    const z = D.amp.filter((r) => Math.hypot(r[4], r[5]) < 0.01 && r[0] === 97).map((r) => r[6]).sort((a, b) => a - b), med = z[z.length >> 1]; assert.ok(med > 2 && med < 2.8, `${med}`);
    const L = (lo, hi) => { const q = D.amp.filter((r) => { const l = Math.hypot(r[4], r[5]); return l > lo && l < hi; }).map((r) => r[6]).sort((a, b) => a - b); return q[q.length >> 1]; };
    assert.ok(L(2.5, 3.5) < L(4, 5.5) * 1.6 && L(6, 8) < 0.12 * med); // station geometry from the file against the (u,v) it lists: |uv| can never exceed the straight line between two telescopes
    const X = (s) => { const [la, lo] = D.sites[s].map((q) => q * Math.PI / 180), R = 6371.0; return [R * Math.cos(la) * Math.cos(lo), R * Math.cos(la) * Math.sin(lo), R * Math.sin(la)]; }; let w = 0; for (const r of D.amp) { const a = X(r[2]), b = X(r[3]), km = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), l = Math.hypot(r[4], r[5]) * 299792.458 / D.freqGHz / 1; if (km > 100) w = Math.max(w, l / km); } assert.ok(w > 0.98 && w < 1.01, `${w}`);
    ok(`${D.amp.length} amplitudes, ${D.clo.length} closure phases; ${med.toFixed(2)} Jy on the shortest baselines; no baseline is longer than its two telescopes are apart`);
}
{ // the scorer finds a planted source, and a wrong shape scores worse
    const R = E.rowsFor(D, 97), t = E.CONTROLS.ring.make([54, 18]), planted = { amp: R.amp.map((r) => [...r.slice(0, 6), 2.4 * Math.abs(t(r[4], r[5])) * scatterFactor(r[4], r[5]), r[7]]), clo: R.clo }, b = E.bestControl(planted, 'ring'), g = E.bestControl(planted, 'blob');
    assert.deepEqual(b.p, [54, 18]); assert.ok(b.rms < 1e-6 && Math.abs(b.flux - 2.4) < 1e-9 && g.rms > 0.15); ok('a planted 54 μas ring is recovered exactly; a blob fitted to it scores badly');
}
{ // closure phase of an off-centre pair of points, and turning a picture
    const N = 64, fov = 24, I = new Float64Array(N * N); I[20 * N + 40] = 1; I[40 * N + 22] = 0.6; const im = { N, fov, I }, T = E.visTable(im, 9.5, 161), q = T(2.3, -1.7), p = visibility(im, 2.3, -1.7); assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.02);
    // up at PA 90° means the picture's top points east: a source at the top must behave as one displaced east
    const J = new Float64Array(N * N); J[12 * N + 32] = 1; const f = E.turned((u, v) => visibility({ N, fov, I: J }, u, v), 90), l = (N / 2 - 12 - 0.5) * fov * RG_MUAS / N * MUAS_RAD, s = f(3, 0), ph = Math.atan2(s[1], s[0]), want = -2 * Math.PI * 3e9 * l; const small = visibility({ N, fov, I: J }, 0, 3); assert.ok(Math.abs(Math.atan2(Math.sin(ph - Math.atan2(small[1], small[0])), Math.cos(ph - Math.atan2(small[1], small[0])))) < 0.12, `${ph} ${want}`); ok('pictures turn east of north, and tabulated visibilities match direct ones');
}
{ // what the page says
    for (const d of [96, 97]) { const s = SCORES.days[d], m = s.models.map((q) => q.best.rms); assert.ok(Math.max(...m) < s.controls.disc.rms && s.controls.disc.rms < s.controls.blob.rms, 'a ring must beat blob and disc'); assert.ok(Math.min(...m) > s.controls.ring.rms, 'the model now beats the plain ring: change what the page says'); }
    ok('on both days the model beats a blob and a disc and does not beat a plain blurred ring');
}
execFileSync(process.execPath, [new URL('../scripts/build-sgra-scores.mjs', import.meta.url).pathname, '--check'], { stdio: 'inherit' });
console.log(`sgra-eht: ${n} checks passed`);
