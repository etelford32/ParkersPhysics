/**
 * chicxulub-rock.mjs — which rock the crater shows, how its wall slid in, the crust on the melt, the blocks, the asteroid's skin.
 *
 * What was read off the published run is checked against the raster it came from by a second, simpler reading; the melt's
 * skin against a conducting column stepped through time; and the claim that the grey on top of the melt is the asteroid
 * against the asteroid's own volume. Each has a control that must fail.
 * Run: node tests/chicxulub-rock.mjs
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import * as CR from '../js/chicxulub/crater-runs.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import * as RK from '../js/chicxulub/rock.js';
import * as SA from '../js/chicxulub/sea-air.js';
import * as GL from '../js/chicxulub/glow.js';
import * as LT from '../js/chicxulub/light.js';
import { ROCK_RUN as D } from '../js/chicxulub/rock-data.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const section = (s) => console.log(`\n${s}`), near = (a, b, tol) => Math.abs(a - b) <= tol, rel = (a, b) => Math.abs(a / b - 1);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url));
const b = R.reconstructImpactor({ scenario: 'asteroid' });
const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med });
const tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), old = SM.timeline(fwd, { fromAzimuthDeg: 45, crater: 'sketch' });
const sec = CR.decodeSection(zlib.gunzipSync(read('data/chicxulub/crater-section.bin.gz')), JSON.parse(read('data/chicxulub/crater-section.json'))), K = CR.SECTION_CLASS, C = sec.cellKm, run60 = CR.RUNS.find((r) => r.angleDeg === 60);
const cells = (t) => { const f = sec.frame(sec.timesS.indexOf(t)); return (i, j) => f[j * sec.nx + i] & 7; }, X = (i) => sec.x0Km + (i + 0.5) * C, colOf = (x) => Math.round((x - sec.x0Km) / C - 0.5), rowOf = (z) => Math.round((sec.topKm - z) / C - 0.5);
const strip = (t, x) => RK.runRock(D.timesS.indexOf(t), x);

section('1. the rock at the ground, against the raster it was read from');
{
    ok(/matches/.test(execFileSync('node', ['scripts/build-chicxulub-surface-rock.mjs', '--check'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })), 'rock-data.js is what the baker makes of the committed section');
    // straight along a level line through the standing wall, from the outside in: which rock comes first, what lies behind the skin that faces the hole, and what that skin is
    let outside = 0, middle = 0, thick = 0, n = 0; const skin = { melt: [0, 0], sea: [0, 0], n: [0, 0] };
    for (const t of [15, 20, 25, 30, 40, 50]) for (const [side, zs] of [[-1, [5, 6.5, 8, 9.5]], [1, [2, 2.5, 3, 4]]]) for (const z of zs) {
        const k = cells(t), j = rowOf(z), h = run60.holes[run60.timesS.indexOf(t)], a = [];
        for (let i = side < 0 ? 0 : sec.nx - 1; side < 0 ? X(i) < h.centre : X(i) > h.centre; i -= side) { const q = k(i, j); if (q !== K.sky) a.push(q); }
        if (a.length < 12) continue; n++; if (a[0] === K.sediment) outside++;
        if (a.length < 40) continue; thick++; const mid = a.slice(-14, -4); if (mid.filter((q) => q === K.crust || q === K.ring).length > 0.7 * mid.length) middle++;
        const s = side < 0 ? 0 : 1, last = a.slice(-4); skin.n[s]++; if (last.filter((q) => q === K.melt).length >= 2) skin.melt[s]++; if (last.filter((q) => q === K.sediment).length >= 2) skin.sea[s]++;
    }
    ok(n > 30 && outside === n, `the outside of the standing wall is the old sea floor on ${outside} of ${n} level lines through it`);
    ok(thick > 25 && middle > 0.85 * thick, `… where it is 10 km thick or more the 2½ km behind its inner skin is crust (${middle} of ${thick})`);
    ok(skin.melt[0] > 0.7 * skin.n[0] && skin.sea[1] > 0.8 * skin.n[1] && skin.melt[1] === 0, `… and the skin facing the hole is melt on the side the asteroid was heading for (${skin.melt[0]} of ${skin.n[0]}) and smeared sea-floor rock on the side it came from (${skin.sea[1]} of ${skin.n[1]})`);
    // the baked shares against a plain majority of the first kilometre under the ground
    let agree = 0, wrong = 0, m = 0;
    for (const t of [5, 20, 45, 90, 150, 240, 600]) { const k = cells(t), G = run60.frames[run60.timesS.indexOf(t)]; for (let x = -80; x <= 80; x += 2.5) {
        const j0 = Math.max(0, rowOf(CR.sample(G, x))), c = [0, 0]; for (let j = j0; j < j0 + 5; j++) { const q = k(colOf(x), j); if (q !== K.sky) c[q === K.sediment ? 0 : 1]++; } if (c[0] + c[1] < 3) continue;
        m++; const sea = c[0] > c[1]; if ((strip(t, x)[0] > 0.5) === sea) agree++; if ((strip(t, -x)[0] > 0.5) === sea) wrong++; } }
    ok(agree / m > 0.9, `the share of sea-floor rock agrees with a plain look down each column at ${agree} of ${m} places`); ok(wrong < agree - 40, `… and the slice read the wrong way round does not (${wrong})`);
    const g0 = RK.groundRock(tl, -5)(10, 3), gs = RK.groundRock(old, 60)(0, 0); ok(g0.join() === '1,0,0' && gs.join() === '1,0,0', 'before the impact, and with the old sketch, all of it is sea-floor rock');
    let bad = 0; for (const t of [3, 20, 60, 130, 300, 900]) { const g = RK.groundRock(tl, t); for (let x = -140; x <= 140; x += 7) for (const y of [0, 20, 60]) { const v = g(x, y), s = v[0] + v[1] + v[2]; if (v.some((q) => !(q >= 0)) || s > 1.08) bad++; } } ok(bad === 0, 'shares are never negative and never add up to more than all of it');
    // at our size and angle: along the path it is the run's own slice, hole matched to hole
    const t = 60, h = tl.runs.holeAt(t), rho = 1.02, mid = RK.groundRock(tl, t), up = mid(h.centreKm + rho * h.halfKm, 0), dn = mid(h.centreKm - rho * h.halfKm, 0), side = mid(h.centreKm, rho * h.halfKm);
    ok(up.every((v, i) => near((v + dn[i]) / 2, side[i], 1e-9)), 'square to the path a point is half one side and half the other');
    let gap = 0; for (const q of [12, 60, 133, 400]) { const c = tl.runs.holeAt(q).centreKm, g = RK.groundRock(tl, q), xs = [], ds = [], ys = []; for (let i = 0; i < 900; i++) { const x = -110 + (i * 37 % 221), y = i * 53 % 97; xs.push(x); ys.push(y); ds.push(Math.hypot(x - c, y)); } const o = RK.groundRockInto(tl, q, xs, ds, new Float32Array(3600)); let s = 0; xs.forEach((x, i) => { const v = g(x, ys[i]); for (let a = 0; a < 3; a++) s += Math.abs(v[a] - o[4 * i + a]) / 2700; }); gap = Math.max(gap, s); } ok(gap < 0.012, `the quick way the stage uses agrees with it to ${gap.toFixed(3)} on average`);
}

section('2. the grey on top of the melt is what is left of the asteroid');
{
    // revolve the run's own slice: grey cells between the melt and the sky, each side its own half circle
    const volume = (t, every) => { const k = cells(t), h = run60.holes[run60.timesS.indexOf(t)]; let v = 0; for (let i = 0; i < sec.nx; i++) { if (Math.abs(X(i) - h.centre) > h.half) continue; let grey = 0, met = false; for (let j = 0; j < sec.nz; j++) { const q = k(i, j); if (q === K.melt && !every) { met = true; break; } if (q === K.crust) { grey++; if (every && grey * C >= 4) break; } } if (met || every) v += grey * C * C * Math.PI * Math.abs(X(i) - h.centre); } return v; };
    const body = 4 / 3 * Math.PI * 8.5 ** 3, got = [15, 20, 25, 30].map((t) => volume(t, false) / body), all = volume(20, true) / body;
    ok(got.every((x) => x > 0.1 && x < 1), `carried round the circle it is ${got.map((x) => (x * 100).toFixed(0)).join(', ')} % of the asteroid's own volume at 15–30 s: part of it, never more than all of it (the rest was thrown out)`);
    ok(all > 2, `… while the first 4 km of ALL the grey under the bowl is ${all.toFixed(1)} times it (control: that is crust in place)`);
    const a = RK.asteroidLeftKm(tl, 30); ok(a.floorKm > 0 && a.mostKm >= a.floorKm && a.mostKm < 3, `at 30 s it lines the bowl up to ${a.mostKm.toFixed(1)} km thick`);
}

section('3. the landslide');
{
    const { up, down } = RK.RUN_SLIDE;
    ok(near(up.distanceKm, 17.25, 0.3) && near(down.distanceKm, 12, 0.3) && up.startS >= 90 && up.endS <= 260, `in the run the sea floor's broken edge slides ${up.distanceKm.toFixed(1)} km in on the uprange side and ${down.distanceKm} km on the other, from ${up.startS} to ${up.endS} s`);
    ok(up.peakMs > 150 && up.peakMs < 260, `… at up to ${up.peakMs.toFixed(0)} m/s over 20 s`);
    // a second reading: the innermost column where the layer is still a kilometre thick in one piece
    const edge = (t, s) => { const k = cells(t); let best = null; for (let i = s > 0 ? sec.nx - 1 : 0, gap = 0; s > 0 ? X(i) > 0 : X(i) < 0; i -= s) { let r = 0, m = 0; for (let j = 0; j < sec.nz; j++) { const q = k(i, j); r = q === K.sediment ? r + 1 : 0; m = Math.max(m, r); } if (m * C >= 1) { best = X(i); gap = 0; } else if (++gap > 12) break; } return Math.abs(best); };
    const d = []; for (const t of [90, 110, 130, 150, 170, 190, 220, 250, 300, 600]) for (const [s, q] of [[-1, 0], [1, 1]]) d.push(Math.abs(D.tips[D.timesS.indexOf(t)][q][0]) - edge(t, s)); d.sort((a, x) => a - x);
    ok(Math.abs(d[10]) < 1.2 && Math.abs(edge(100, 1) - edge(600, 1) - up.distanceKm) < 3, `a second way of finding the edge agrees to a median ${Math.abs(d[10]).toFixed(1)} km, and gives ${(edge(100, 1) - edge(600, 1)).toFixed(1)} km for the uprange slide (to where the layer is still a kilometre thick: it thins to its broken edge)`);
    const fall = Math.sqrt(2 * 9.81 * 1000 * Math.max(...D.tips.map((p, i) => (D.timesS[i] >= up.startS ? D.tips[D.timesS.indexOf(up.startS)][1][1] - p[1][1] : 0)))); ok(up.peakMs < fall, `it is slower than falling free from the same height would be (${fall.toFixed(0)} m/s)`);
    const last = D.tips[D.tips.length - 1], ring = CR.RUNS.find((r) => r.angleDeg === 60).peakRingKm ?? 67; ok(Math.abs(last[1][0]) < ring / 2, `the uprange edge ends ${Math.abs(last[1][0])} km out, under the ring of peaks (${ring / 2} km): where the seismic lines find slumped sea-floor rock`);
    const s = RK.wallSlide(tl); ok(RK.wallSlide(old) === null && RK.slideBlocks(old).length === 0, 'the old sketch has no slide');
    let jump = 0, prev = s.at(80).up.xKm; for (let t = 81; t < 460; t++) { const x = s.at(t).up.xKm; jump = Math.max(jump, Math.abs(x - prev)); prev = x; } ok(jump < 0.35, `drawn on our crater it moves smoothly (at most ${(jump * 1000).toFixed(0)} m in a second)`);
    const n = [120, 160, 400].map((t) => RK.slideNow(tl, t)); ok(n[0].ms > 80 && n[1].movedKm > n[0].movedKm && n[2].over && near(n[2].movedKm, up.distanceKm * tl.transientRadiusKm * 2 / 80, 0.6), `what the page prints: ${n.map((q) => `${q.movedKm.toFixed(1)} km at ${q.ms.toFixed(0)} m/s`).join(', ')}`); ok(RK.slideNow(tl, 60).movedKm === 0, 'nothing has slid while the hole is still opening');
    ok(near(RK.carried(30, 45, 120, 0), 30, 1e-12) && near(RK.carried(30, 45, 120, 75), 120, 1e-9) && RK.carried(45, 45, 120, 12) === 57 && RK.carried(30, 45, 120, 10) < 55, 'rock at the edge moves with it, rock at the hinge does not move, and in between it moves in proportion');
}

section('4. the crust on the melt');
{
    const k = SA.QUENCH.conductivity, sig = 5.670374e-8;
    let worst = 0; for (const age of [1, 30, 500, 1e4, 1e6]) { const T = RK.skinK(age), q = k * (SA.QUENCH.meltK - T) / Math.sqrt(Math.PI * SA.KAPPA * age); worst = Math.max(worst, rel(0.95 * sig * T ** 4, q)); } ok(worst < 1e-6, `what the skin radiates is what comes up through it (to ${worst.toExponential(0)})`);
    // a conducting column with a radiating top, stepped in time from uniform melt: no similarity solution, no assumption that the skin's temperature was always what it is now
    const column = (S, eps = 0.95) => { const N = 240, L = 7 * Math.sqrt(SA.KAPPA * S), dz = L / N, dt = 0.35 * dz * dz / SA.KAPPA, n = Math.ceil(S / dt), h = S / n; let T = new Float64Array(N + 1).fill(SA.QUENCH.meltK), U = T.slice(); for (let i = 0; i < n; i++) { for (let j = 1; j < N; j++) U[j] = T[j] + SA.KAPPA * h * (T[j - 1] - 2 * T[j] + T[j + 1]) / (dz * dz); U[N] = SA.QUENCH.meltK; let lo = 200, hi = SA.QUENCH.meltK; for (let q = 0; q < 40; q++) { const m = (lo + hi) / 2; if (eps * sig * m ** 4 > k * (4 * U[1] - U[2] - 3 * m) / (2 * dz)) hi = m; else lo = m; } U[0] = (lo + hi) / 2; [T, U] = [U, T]; } return T[0]; };
    const e = [20, 200, 2000].map((S) => [column(S), RK.skinK(S)]); ok(e.every(([a, c]) => rel(a, c) < 0.05), `a cooling column gives ${e.map(([a, c]) => `${a.toFixed(0)} K (law: ${c.toFixed(0)})`).join(', ')} after 20, 200 and 2000 s`);
    ok(rel(column(200, 0.2), RK.skinK(200)) > 0.15, 'a surface that radiates a fifth as well does not (control)');
    let up = 0; for (let t = 2; t < 1000; t += 7) if (RK.skinK(t) >= RK.skinK(t - 1)) up++; ok(up === 0, 'the longer it is left alone the cooler it is');
    // the floor's motion and the skin's age
    const v = [30, 100, 150, 300, 460].map((t) => RK.floorSpeedMs(tl, t)); ok(v[1] > 100 && v[4] < 10 && RK.floorSpeedMs(tl, 1e4) === 0, `the middle of the floor moves at ${v.map((x) => x.toFixed(0)).join(', ')} m/s at 30, 100, 150, 300 and 460 s`);
    ok(near(RK.skinAge(tl, 100), 1000 * RK.MELT.tearKm / v[1], 0.6) && near(RK.skinAge(tl, 3000) - RK.skinAge(tl, 2000), 1000, 1e-6), `heaving, its skin is never older than ${RK.skinAge(tl, 100).toFixed(1)} s; left alone it ages a second a second`);
    const f = [100, 300, 600, 900].map((t) => RK.meltFace(tl, t)); ok(f.every((q) => q.skinK < q.effectiveK && q.effectiveK <= q.bulkK && rel(q.effectiveK ** 4, (1 - q.open) * q.skinK ** 4 + q.open * q.bulkK ** 4) < 1e-9), 'its one temperature sends out exactly what its skin and its tears do together');
    ok(f[0].open > 0.9 && f[3].open < 0.03 && f[3].skinK > 850 && f[3].skinK < 1050, `torn open at 100 s (${(f[0].open * 100).toFixed(0)} %), crusted over at 15 minutes (${(f[3].open * 100).toFixed(1)} %, crust ${f[3].skinK.toFixed(0)} K)`);
    const gap = Math.max(...[60, 120, 200, 300, 420, 500].map((t) => rel(RK.meltFace(tl, t).effectiveK, GL.meltTemperatureK(SM.meltGlow(tl, t))))); ok(gap < 0.1, `the glow the page used to sketch was right to ${(gap * 100).toFixed(0)} % for the first eight minutes`);
    const w = SA.steamHistory(tl), dry = [w.startS - 5, w.startS + w.crossS / 2, w.startS + w.crossS + 1].map((t) => RK.dryShare(tl, t)); ok(dry[0] === 1 && near(dry[1], 0.5, 1e-9) && dry[2] === 0 && LT.meltAt(tl, w.startS + w.crossS + 1).unit === 0 && LT.meltAt(tl, w.startS - 5).unit > 0, `the glow goes out as the returning sea crosses the floor, from ${w.startS.toFixed(0)} s for ${w.crossS.toFixed(0)} s`);
    ok(LT.meltAt(tl, 300).temperatureK === f[1].effectiveK && RK.meltFace(tl, -1).effectiveK === 0, 'the light the lining gives the scene is this temperature\'s');
}

section('5. the blocks');
{
    const B = RK.slideBlocks(tl, { n: 1000 }), F = RK.flyingBlocks(tl, { n: 900 }), s = RK.wallSlide(tl);
    ok(B.length === 1000 && B.every((q) => q.sizeKm >= RK.BLOCKS.slideKm[0] && q.sizeKm <= 2.6 && q.sizeKm < CR.SEDIMENT_KM) && F.every((q) => q.sizeKm <= RK.BLOCKS.flyKm[1]), 'none is thicker than the 3 km layer it broke from');
    const [lo, hi] = RK.BLOCKS.slideKm; let sum = 0; for (const q of B) sum += Math.log(q.sizeKm / lo); const e = B.length / sum; ok(e > RK.BLOCKS.slope && e < RK.BLOCKS.slope + 0.6 && hi > lo, `their sizes follow the stated law (index ${e.toFixed(2)} for ${RK.BLOCKS.slope}, cut off at the largest)`);
    let out = 0, moved = 0, far = 0; for (const q of B) { const a = RK.slideBlockAt(tl, q, 130), z = RK.slideBlockAt(tl, q, 900), z2 = RK.slideBlockAt(tl, q, 4000); if (z.fromHoleKm > a.fromHoleKm + 0.4) out++; moved += a.fromHoleKm - z.fromHoleKm; if (Math.abs(z2.xKm - z.xKm) + Math.abs(z2.turned - z.turned) > 1e-6) far++; }
    ok(out === 0 && moved / B.length > 5 && far === 0, `from 130 s to the end they all go inward, ${(moved / B.length).toFixed(1)} km on average, and then lie still`);
    const q = { ...B[0], m: 0, up: 1, psi: 0 }; ok([110, 150, 200, 300].every((t) => near(RK.slideBlockAt(tl, q, t).fromHoleKm, s.at(t).up.fromHoleKm, 1e-9)), 'a block at the very edge stays at the edge');
    const G = SM.ejectaFragments(tl, { n: 900, seed: 1905 }); ok(F.every((f, i) => f.x === G[i].x && f.landKm === G[i].landKm && f.tLaunch === G[i].tLaunch), 'the ones in the air fly the same laws as the rest of the thrown-out rock');
    const share = (a, z) => { const w = F.filter((f) => f.x / tl.transientRadiusKm >= a && f.x / tl.transientRadiusKm < z); return w.filter((f) => f.seaFloor).length / w.length; }; ok(share(0.85, 1) > 0.9 && share(0, 0.45) < 0.4, `those from the lip are sea-floor rock (${(share(0.85, 1) * 100).toFixed(0)} %), those from deep inside mostly crust (${(share(0, 0.45) * 100).toFixed(0)} %)`);
}

section('6. the asteroid\'s surface, and the ground\'s pattern');
{
    const m = RK.asteroidMap({ w: 256, h: 128 }), m2 = RK.asteroidMap({ w: 256, h: 128 }); let bad = 0, vol = 0, w = 0, turned = 0;
    for (let j = 0; j < m.h; j++) for (let i = 0; i < m.w; i++) { const k = j * m.w + i, th = Math.PI * j / (m.h - 1), ph = 2 * Math.PI * i / m.w, d = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)], n = [m.normal[3 * k], m.normal[3 * k + 1], m.normal[3 * k + 2]]; if (!near(Math.hypot(...n), 1, 1e-3)) bad++; if (d[0] * n[0] + d[1] * n[1] + d[2] * n[2] <= 0.1) turned++; vol += Math.sin(th) * m.height[k] ** 3; w += Math.sin(th); }
    ok(bad === 0 && turned < 0.002 * m.w * m.h, 'every slope is a unit vector pointing outward'); ok(near(Math.cbrt(vol / w), 1, 0.06), `it keeps the asteroid's volume (mean radius ${Math.cbrt(vol / w).toFixed(3)})`); ok(m.height.every((x, i) => x === m2.height[i]), 'the same one every visit');
    const c = RK.asteroidCraters(), wide = (x) => c.filter((q) => q.width > x).length; ok(c.length === RK.ASTEROID.craters && near(wide(0.1) / wide(0.2), 4, 1.2), `its craters follow the stated law: ${wide(0.2)} wider than a tenth of the body, ${wide(0.1)} wider than a twentieth`);
    const ring = Float64Array.from({ length: 41 }, (_, i) => i), H = new Float64Array(1 + 40 * 8), out = new Float32Array(H.length); RK.climb(ring, 8, H, out); ok(out.every((x) => x === 0), 'level ground adds nothing to the way across it'); for (let i = 1; i <= 40; i++) for (let j = 0; j < 8; j++) H[1 + (i - 1) * 8 + j] = i; RK.climb(ring, 8, H, out); ok(near(out[1], 39 * (Math.SQRT2 - 1), 1e-5), 'a 45° slope adds √2 − 1 of it');
}

section('7. what is drawn, and what the page says');
{
    const st = read('js/chicxulub/stage-rock.js').toString(), stage = read('js/chicxulub/stage.js').toString(), air = read('js/chicxulub/stage-air.js').toString(), page = read('js/chicxulub-page.js').toString(), html = read('chicxulub.html').toString().replace(/\s+/g, ' ');
    ok(!/Math\.(sqrt|pow|exp)\b|\w \*\* /.test(st.replace(/`[\s\S]*?`/g, '')) && !/5\.67|skinK\s*=|KAPPA/.test(st), 'the renderer holds no law of its own');
    ok(/customProgramCacheKey/.test(air) && /JSON\.stringify\(extra/.test(air), 'every patched material has its own shader (without a key of its own the asteroid was drawn with the planet\'s)');
    ok(/RK\.groundRock/.test(stage) && /RK\.slideBlockAt/.test(stage) && /RK\.meltFace/.test(stage) && /setRock\(on\)/.test(stage), 'the stage takes the rock, the slide and the melt from the kernel, and can switch them off');
    ok(/id="chx-rock-key"/.test(html) && /RK\.slideNow/.test(page), 'the page names the colours and prints the slide');
    ok(/<b>Invented:<\/b> the bedding, joints, rubble and grain of the rock/.test(html) && /The asteroid's<\/b> shape, craters and colour are invented/.test(html) && /taken here to be what is left of the asteroid/.test(html) && /drawn closer together/.test(html), '… and says what is invented, what is inferred, and what is drawn differently from how it would look');
    ok(html.includes('about 17 km back into the hole in two and a half minutes, at up to about 200 m/s (760 km/h)') && Math.round(RK.RUN_SLIDE.up.distanceKm) === 17 && Math.round((RK.RUN_SLIDE.up.endS - RK.RUN_SLIDE.up.startS) / 30) === 5 && Math.abs(RK.RUN_SLIDE.up.peakMs - 200) < 15, 'its words are the kernel\'s numbers');
    ok([RK.MELT, RK.BLOCKS, RK.ASTEROID].every((x) => x.verified === false), 'what is ours is marked unverified');
}
console.log(`\n${failed ? '✗' : '✓'} chicxulub-rock: ${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
