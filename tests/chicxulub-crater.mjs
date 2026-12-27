/**
 * tests/chicxulub-crater.mjs — how the Chicxulub crater opens and falls in (js/chicxulub/crater-runs.js on the
 * published iSALE-3D runs of Collins et al. 2020), and what scene-model.js and the stage make of it. Plain node, ~3 s.
 * The old sketch (`timeline(…, { crater: 'sketch' })`) is the negative control where a claim is about the runs.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import * as CR from '../js/chicxulub/crater-runs.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import * as GL from '../js/chicxulub/glow.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, rel = (a, b) => Math.abs(a / b - 1);
const section = (s) => console.log(`\n${s}`);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url));
const b = R.reconstructImpactor({ scenario: 'asteroid' });
const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med });
const tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), old = SM.timeline(fwd, { fromAzimuthDeg: 45, crater: 'sketch' }), run = (a) => CR.RUNS.find((r) => r.angleDeg === a);

// ── 1 ───────────────────────────────────────────────────────────────────────
section('1. what was read off the published runs');
{
    ok(CR.RUNS.map((r) => r.angleDeg).join() === '90,60,45,30' && CR.RUNS.every((r) => r.speedKms === 12) && CR.TABLE20.length === 4, 'four runs with movies (12 km/s) and the four 20 km/s rows of Table 1');
    // the 90° run has no up- or downrange: its two halves are two independent readings of one shape
    const asym = (r, limit) => { let s = 0, n = 0; for (let i = 0; i < r.frames.length; i++) for (let x = 0; x < 80; x++) { const a = CR.sample(r.frames[i], x), c = CR.sample(r.frames[i], -x); if (Math.max(a, c) >= limit) continue; s += (a - c) ** 2; n++; } return Math.sqrt(s / n); };
    const a90 = asym(run(90), 20), a60 = asym(run(60), 20);
    ok(a90 < 0.3 && a60 > 5 * a90, `the straight-down run is its own mirror image to ${a90.toFixed(2)} km rms, every frame (60°, the control: ${a60.toFixed(1)} km)`);
    ok(CR.RUNS.every((r, i) => i === 0 || r.contactXKm > CR.RUNS[i - 1].contactXKm) && Math.abs(run(90).contactXKm) < 0.1, `the body touches down uprange of the final centre, the more so the shallower: ${CR.RUNS.map((r) => r.contactXKm.toFixed(0)).join(' / ')} km`);
    // widths, which nothing in the reading was fitted to, against Table 1
    const w = CR.RUNS.map((r) => 2 * r.holes[r.holes.length - 1].half / r.alongKm);
    ok(w.every((x) => x > 0.9 && x < 1), `the final hole read off the frames is ${w.map((x) => x.toFixed(2)).join(' / ')} of Table 1's along-range diameter (a few per cent small, the same in every run; recorded, not corrected)`);
    // our scaling law, which never saw these runs, against all eight
    const all = [...CR.RUNS, ...CR.TABLE20].map((r) => M.transientDiameter({ diameterM: r.diameterKm * 1000, speed: r.speedKms * 1000, angleDeg: r.angleDeg, density: 2630 }) / 1000 / r.transientKm);
    const gm = Math.exp(all.reduce((s, x) => s + Math.log(x), 0) / all.length);
    ok(near(gm, 1.02, 0.03) && Math.min(...all) > 0.85 && Math.max(...all) < 1.2, `the page's scaling law gives the eight runs' transient craters to ×${gm.toFixed(3)} on average, ${Math.min(...all).toFixed(2)}–${Math.max(...all).toFixed(2)} one by one`);
    ok(all[0] > all[1] && all[1] > all[2] && all[2] > all[3], 'and drifts with angle: too big straight down, too small at 30° (recorded)');
    const src = read('js/chicxulub/crater-runs-data.js').toString();
    ok(CR.CREDIT.licence === 'CC BY 4.0' && /10\.1038\/s41467-020-15269-x/.test(CR.CREDIT.doi) && /GENERATED/i.test(src.slice(0, 400)), 'the data carry the paper, the licence and the warning not to edit them');
}

// ── 2 ───────────────────────────────────────────────────────────────────────
section('2. scaling and blending');
{
    // at a run's own size and angle the kernel IS the run
    let worst = 0;
    for (const r of CR.RUNS) { const c = CR.craterFromRuns({ transientKm: r.transientKm, angleDeg: r.angleDeg });
        for (const i of [0, 3, 12, 30, 50, r.frames.length - 1]) { const t = r.timesS[i], h = r.holes[i];
            for (let k = 0; k * CR.SLICE.stepKm < 60; k += 7) for (const s of [-1, 1]) { const x = h.centre + s * k * CR.SLICE.stepKm; if (Math.abs(x) < 84) worst = Math.max(worst, Math.abs(c.heightKm(x, 0, t) - CR.sample(r.frames[i], x))); } } }
    ok(worst < 1e-9, `at a run's own size and angle every frame comes back exactly (${worst.toExponential(1)} km)`);
    // gravity scaling is exact: k× the size takes √k× the time
    const c1 = CR.craterFromRuns({ transientKm: 80, angleDeg: 52 }), k = 1.21, c2 = CR.craterFromRuns({ transientKm: 80 * k, angleDeg: 52 });
    let sc = 0; for (const t of [3, 20, 71, 150, 400]) for (const r of [5, 20, 44, 60]) for (const a of [0, 1, 2.5]) { const x = r * Math.cos(a), y = r * Math.sin(a), q = Math.max(0, 1); sc = Math.max(sc, q * Math.abs(c2.holeAt(t * 1.1).halfKm - k * c1.holeAt(t).halfKm), Math.abs(c2.holeAt(t * 1.1).centreKm - k * c1.holeAt(t).centreKm)); }
    ok(sc < 1e-9, `a crater ${k}× the size takes √${k}× the time, exactly`);
    const at = (deg, t, x) => CR.craterFromRuns({ transientKm: 80, angleDeg: deg }).heightKm(x, 0, t);
    let seam = 0; for (const d of [60, 45]) for (const t of [20, 100, 190, 600]) for (const x of [-60, -20, 0, 20, 60]) seam = Math.max(seam, Math.abs(at(d - 1e-6, t, x) - at(d + 1e-6, t, x)));
    ok(seam < 1e-3, 'no step where the angle passes a run');
    ok(CR.craterFromRuns({ transientKm: 80, angleDeg: 12 }).parts[0].angleDeg === 30, 'shallower than 30° the 30° run is held, not extrapolated');
    // the start: the hole grows out of the touchdown point
    const h0 = c1.holeAt(1e-6);
    ok(near(h0.centreKm, c1.contactXKm, 0.2) && h0.halfKm < 0.2 && c1.heightKm(0, 0, 0) === 0, 'the hole opens where the body touched down, from nothing');
}

// ── 3 ───────────────────────────────────────────────────────────────────────
section('3. the story at our impactor');
{
    const T = tl.runs;
    ok(near(2 * T.holeAt(T.bowlS).halfKm, 2 * tl.transientRadiusKm, 1.2) && T.bowlS === tl.formS, `the hole is as wide as our own transient crater (${(2 * tl.transientRadiusKm).toFixed(0)} km) at ${T.bowlS} s`);
    ok(rel(T.deepestKm, tl.transientDepthKm) < 0.12, `it is deepest at ${T.deepestKm.toFixed(1)} km; our scaling law, on its own, says ${tl.transientDepthKm.toFixed(1)}`);
    ok(T.deepestS > 15 && T.deepestS < 26 && T.deepestS < 0.4 * T.bowlS, `deepest at ${T.deepestS} s, long before it is widest (${T.bowlS} s)`);
    const deepestOf = (q) => { let z = 0, w = 0; for (let t = 1; t <= 300; t++) { const h = SM.surfaceHeightKm(q, 0, t); if (h < z - 1e-9) { z = h; w = t; } } return w; };
    ok(near(deepestOf(tl), T.deepestS, 6) && deepestOf(old) > 2.5 * T.deepestS, `the drawn ground does the same (${deepestOf(tl)} s); the old sketch put it at ${deepestOf(old)} s — the control`);
    ok(T.deepestS < T.bowlS && T.bowlS < T.risesS && T.risesS < T.peakS && T.peakS < T.goneS && T.goneS < T.settledS && T.settledS <= SM.END_S, `in order: deepest ${T.deepestS}, widest bowl ${T.bowlS}, floor through the surface ${T.risesS}, summit ${T.peakS}, gone ${T.goneS}, settled ${T.settledS} s`);
    ok(T.peakKm > 7 && T.peakKm < 10 && T.peakXKm < -5, `the mountain is ${T.peakKm.toFixed(1)} km high and leans ${(-T.peakXKm).toFixed(0)} km downrange`);
    const w = T.wallAt(T.bowlS - 5); ok(w.clipped && w.downKm > w.upKm + 3, `the downrange wall is the higher (at least ${w.downKm.toFixed(0)} against ${w.upKm.toFixed(0)} km) and the frames cut it off, so it is "at least"`);
    ok(T.contactXKm > 15 && T.contactXKm < 30 && near(Math.hypot(tl.touchdown.east, tl.touchdown.north), T.contactXKm, 1e-9) && tl.touchdown.east > 0 && tl.touchdown.north > 0 && old.touchdown.alongKm === 0, `touchdown is ${T.contactXKm.toFixed(0)} km uprange (north-east) of the crater's centre; the sketch had it at the centre`);
    // the drawn ground: finished basin untouched, no jumps in time, and the stage's cached field is the same numbers
    let end = 0; for (let r = 0; r < 200; r += 0.5) for (const a of [0, 1, 2, 4]) end = Math.max(end, Math.abs(SM.surfaceHeightKm(tl, r, SM.END_S, a) - SM.surfaceHeightKm(old, r, SM.END_S, a)));
    ok(end < 1e-9, 'the finished basin is the one the measurements give, exactly as before');
    let jump = 0; for (let t = 6; t < 700; t += 1) for (const [r, a] of [[0, 0], [8, 0.8], [8, 3.9], [100, 0.8], [100, 3.9], [140, 2]]) jump = Math.max(jump, Math.abs(SM.surfaceHeightKm(tl, r, t + 0.01, a) - SM.surfaceHeightKm(tl, r, t, a)));
    ok(jump < 0.05, `floor and far field never jump once the wall has passed (≤ ${(jump * 1000).toFixed(0)} m in 10 ms)`);
    ok(near(SM.holeCentre(tl, 0.01).alongKm, T.contactXKm, 3) && Math.abs(SM.holeCentre(tl, T.settledS + 1).alongKm) < 1e-9, 'the hole\'s centre slides from the touchdown point to the finished crater\'s');
    // the captions follow the clock, and the approach caption is true
    const titles = [5, 40, 100, 160, 230, 400].map((t) => SM.phaseAt(tl, t).title);
    ok(titles.join('|') === 'The hole opens|The hole opens|The hole falls in|A mountain rises|The mountain falls|The crater settles', titles.join(' → '));
    const ap = SM.phaseAt(tl, -3).text, back = tl.diameterKm;
    ok(!/still in space/.test(ap) && back < 100 && new RegExp(`still ${back.toFixed(0)} km up`).test(ap), `at contact the body's back is ${back.toFixed(0)} km up (a body as tall as it is wide), not "in space"`);
}

// ── 4 ───────────────────────────────────────────────────────────────────────
section('4. the sea, the curtain and the fire follow the hole');
{
    // the pushed-back sea goes round the hole, not round the final centre
    const sea = SM.seaTimeline(tl); let worst = Infinity, ctl = Infinity;
    for (const t of [0.5, 1, 2, 3, 5, 10, 20, 40, 70]) { const h = tl.runs.holeAt(t);
        for (const s of [-1, 1]) { const x = h.centreKm + s * h.halfKm, az = (45 + (x < 0 ? 180 : 0)) * Math.PI / 180; worst = Math.min(worst, -sea.outsideKm(t, Math.abs(x), az)); ctl = Math.min(ctl, SM.SEA.cavityFactor * h.halfKm - Math.abs(x)); } }
    ok(worst > 0 && ctl < 0, `the hole's edges are always inside the dry ring (by ≥ ${worst.toFixed(1)} km); a ring about the final centre leaves them ${(-ctl).toFixed(0)} km out in the water — the control`);
    let e = 0; for (const t of [2, 8, 30, 71, 74, 120]) for (let a = 0; a < 6.2; a += 0.3) { const r = sea.edgeKm(t, a); if (r > 0) e = Math.max(e, Math.abs(sea.outsideKm(t, r, a))); }
    ok(e < 1e-9, 'edgeKm and outsideKm are one edge');
    ok(near(sea.edgeKm(tl.formS - 1e-6, 1), sea.edgeKm(tl.formS + 1e-6, 1), 0.6), 'and it does not jump when the bowl is formed');
    // the curtain sheet and the fragments are one set of laws
    const fr = SM.ejectaFragments(tl, { n: 3000 }); let off = 0, n = 0;
    for (const t of [10, 25, 50]) { const sh = SM.curtainSheet(tl, t, 200);
        for (const f of fr) { const a = SM.fragmentAt(f, t); if (!a || a.h < 0.5) continue; const xf = f.x / tl.transientRadiusKm; let i = 0; while (i < sh.length - 2 && sh[i + 1].xf > xf) i++;
            const u = (xf - sh[i].xf) / (sh[i + 1].xf - sh[i].xf); if (u < 0 || u > 1) continue; off = Math.max(off, Math.abs(sh[i].h + (sh[i + 1].h - sh[i].h) * u - a.h) / Math.max(5, a.h)); n++; } }
    ok(n > 1000 && off < 0.05, `the curtain's sheet runs through the fragments in flight (${n} of them, within ${(off * 100).toFixed(1)} %)`);
    const s = SM.curtainSheet(tl, 30); ok(s.every((p) => p.mass >= 0 && p.mass <= 1) && near(s[0].h, 0, 0.3) && near(s[0].r, SM.craterRadiusKm(tl, 30), 0.5) && SM.curtainSheet(tl, 0.01).length === 0, 'it starts at the hole\'s edge, and there is none before the body is buried');
    // the iris
    ok(GL.irisGain(0, 6000, 1) === 1 && GL.irisGain(1, 6000, 0) === 1 && GL.IRIS.verified === false, 'no fire, or none in view: the camera is wide open');
    let mono = true; for (let i = 1; i <= 20; i++) if (GL.irisGain(1, 6000, i / 20) > GL.irisGain(1, 6000, (i - 1) / 20) + 1e-12) mono = false;
    ok(mono && near(GL.irisGain(1, 6000, 1), 1 / (1 + GL.IRIS.close), 1e-9) && GL.irisGain(0.5, 1200, 1) > 0.95, 'it closes as a bright fire fills the view, and opens again when the fire has cooled');
}

// ── 5 ───────────────────────────────────────────────────────────────────────
section('5. the rock in section');
{
    const head = JSON.parse(read('data/chicxulub/crater-section.json')), raw = zlib.gunzipSync(read('data/chicxulub/crater-section.bin.gz'));
    ok(createHash('sha256').update(raw).digest('hex') === head.sha256, 'the raster is the baked one');
    const sec = CR.decodeSection(raw, head), C = CR.SECTION_CLASS, cls = (f, i, j) => f[j * sec.nx + i] & 7;
    let threw = false; try { CR.decodeSection(raw.subarray(1), head); } catch { threw = true; } ok(threw, 'a short file is refused');
    // before anything happens: 3 km of sediment on 30 km of crust on mantle, in every column away from the body
    const f0 = sec.frame(0); let good = 0, cols = 0;
    for (let i = 40; i < sec.nx - 40; i += 10) { const x = sec.x0Km + (i + 0.5) * sec.cellKm; if (x > -20 && x < 40) continue; cols++; const at = (z) => cls(f0, i, Math.round((sec.topKm - z) / sec.cellKm - 0.5)); if (at(6) === C.sky && at(-1.5) === C.sediment && at(-15) === C.crust && at(-40) === C.mantle) good++; }
    ok(cols > 30 && good === cols, `frame 0 is the authors' layers: sediment, crust, mantle in all ${cols} columns tried`);
    // the ground read from the frames and the rock under it are two readings of one picture
    let bad = 0, n = 0; for (const s of [20, 60, 120, 190, 300, 600]) { const f = sec.frame(sec.timesS.indexOf(s)), z = run(60).frames[run(60).timesS.indexOf(s)];
        for (let i = 8; i < sec.nx - 8; i += 4) { const x = sec.x0Km + (i + 0.5) * sec.cellKm, g = CR.sample(z, x); if (g > 20) continue; n++; const j = Math.round((sec.topKm - (g - 1)) / sec.cellKm); if (cls(f, i, j) === C.sky) bad++; } }
    ok(bad / n < 0.03, `there is rock 1 km under the extracted ground in ${(100 * (1 - bad / n)).toFixed(1)} % of ${n} places`);
    const share = (s, c, x0, x1, z0, z1) => { const f = sec.frame(sec.timesS.indexOf(s)); let a = 0, m = 0; for (let j = 0; j < sec.nz; j++) { const z = sec.topKm - (j + 0.5) * sec.cellKm; if (z < z0 || z > z1) continue; for (let i = 0; i < sec.nx; i++) { const x = sec.x0Km + (i + 0.5) * sec.cellKm; if (x < x0 || x > x1) continue; m++; if (cls(f, i, j) === c) a++; } } return a / m; };
    // frame 0 also marks the rock that WILL melt and the rock that will become the ring of peaks
    const ring = (s) => { const f = sec.frame(sec.timesS.indexOf(s)), v = []; for (let j = 0; j < sec.nz; j++) for (let i = 0; i < sec.nx; i++) if (cls(f, i, j) === C.ring) v.push(sec.topKm - (j + 0.5) * sec.cellKm); v.sort((p, q) => p - q); return { lo: v[Math.floor(0.05 * v.length)], hi: v[Math.floor(0.95 * v.length)], mid: v[v.length >> 1] }; };
    const r0 = ring(0), r6 = ring(600);
    ok(near(-r0.lo, 14, 0.7) && near(-r0.hi, 5, 0.7) && r6.mid > r0.mid + 4, `the rock of the ring of peaks starts ${(-r0.hi).toFixed(0)}–${(-r0.lo).toFixed(0)} km down and ends ${(-r6.hi).toFixed(0)}–${(-r6.lo).toFixed(0)} km down (what the page's key says)`);
    ok(share(0, C.melt, -80, 30, -40, 20) > 0.01 && share(0, C.melt, -80, 80, 1, 25) === 0 && share(60, C.melt, -45, 45, -32, 0) > 0.02 && share(600, C.melt, -40, 40, -8, 1) > 0.05, 'the rock that will melt lies under the touchdown; it lines the open bowl; it is a sheet in the finished crater');
    const moho = (s, x) => { const f = sec.frame(sec.timesS.indexOf(s)), i = Math.round((x - sec.x0Km) / sec.cellKm); for (let j = 0; j < sec.nz; j++) if (cls(f, i, j) === C.mantle) return sec.topKm - j * sec.cellKm; return NaN; };
    ok(moho(20, -2) < moho(0, -2) - 0.5 && moho(190, -2) > moho(0, -2) + 1, `the top of the mantle under the centre goes down ${(moho(0, -2) - moho(20, -2)).toFixed(1)} km under the open hole and comes up ${(moho(190, -2) - moho(0, -2)).toFixed(1)} km with the rebound`);
    // the two frames a renderer blends
    const a = CR.sectionAt(sec, 63, 80), e = CR.sectionAt(sec, 2, 80), k = CR.sectionAt(sec, 60 * Math.sqrt(1.1), 88);
    ok(sec.timesS[a.i] === 60 && sec.timesS[a.j] === 65 && near(a.u, 0.6, 1e-9) && e.i === e.j && sec.timesS[e.i] === CR.FIRST_FRAME_S, 'it blends the two frames round the moment, and holds the first one before it');
    ok(sec.timesS[k.u > 0.5 ? k.j : k.i] === 60, 'on the same clock as the ground');
}

// ── 6 ───────────────────────────────────────────────────────────────────────
section('6. the renderer draws it and computes nothing');
{
    const src = read('js/chicxulub/crater-runs.js').toString(), st = read('js/chicxulub/stage.js').toString(), ss = read('js/chicxulub/stage-section.js').toString(), html = read('chicxulub.html').toString(), page = read('js/chicxulub-page.js').toString();
    ok(!/from 'three'|document\.|window\.|fetch\(/.test(src), 'crater-runs.js is pure');
    ok(!/impact-model|reconstruct\.js|Math\.pow|\*\* 0\./.test(ss) && /texelFetch/.test(ss), 'the cut face holds no physics');
    ok(/CR\.sectionAt\(/.test(st) && !/craterFromRuns/.test(st), 'the stage asks the kernels for the hole');
    ok(/CC BY 4\.0/.test(html) && /10\.1038\/s41467-020-15269-x/.test(html) && /CC BY 4\.0/.test(page), 'the page credits the paper and its licence, in the text and on the stage');
    ok(!/still in space when/.test(html + read('js/chicxulub/scene-model.js')), 'the false caption is gone everywhere');
}

console.log(`\n${checks - failed}/${checks} checks passed`);
if (failed) process.exit(1);
