/**
 * tests/chicxulub-after.mjs — the years after (js/chicxulub/after.js): the published runs read off one figure, the two boxes
 * held to them, what those boxes predict that they were not fitted to, and where on the planet. Plain node, a few seconds.
 * The one box of ocean the page used until 2026-12-29 is the failing control.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as A from '../js/chicxulub/after.js';
import * as D from '../js/chicxulub/climate-runs-data.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as O from '../js/chicxulub/observations.js';
import * as SM from '../js/chicxulub/scene-model.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, section = (s) => console.log(`\n${s}`), read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const RAD = Math.PI / 180, fx = (a, d = 1) => a.map((x) => x.toFixed(d)).join(' ');
const area = (r) => Math.sin((90 - 7.5 * r) * RAD) - Math.sin((82.5 - 7.5 * r) * RAD), mean = (g) => { let s = 0, w = 0; g.forEach((row, r) => row.forEach((x) => { s += area(r) * x; w += area(r); })); return s / w; };

section('1. what was read off the figure');
{
    const keys = Object.keys(D.GLOBAL_YEARLY); ok(keys.length === 8 && keys.every((k) => D.GLOBAL_YEARLY[k].length === 21 && D.GLOBAL_YEARLY[k][0] === 0 && A.RUN_LABELS[k]), 'eight runs, one number a year for twenty years, all starting at no change');
    ok([D.MAP_BEFORE, D.MAP_COLDEST, D.LAND_SHARE].every((m) => m.length === 24 && m.every((r) => r.length === 16 && r.every(Number.isFinite))), 'two maps and the land share, 24 × 16 cells');
    // the maps and the curve come from different panels of the figure: the change between the maps is that team's curve in year 3
    const change = mean(D.MAP_COLDEST) - mean(D.MAP_BEFORE), curve = D.GLOBAL_YEARLY['brugger-115'][3], upside = mean([...D.MAP_COLDEST].reverse().map((r, i) => r.map((x, c) => (i < 12 ? x : D.MAP_COLDEST[i][c])))) - mean(D.MAP_BEFORE);
    ok(near(change, curve, 1.6), `the maps differ by ${change.toFixed(1)} °C over the planet, the same run's curve says ${curve} in year 3`);
    ok(Math.min(...D.GLOBAL_YEARLY['brugger-115']) === curve && Number.isFinite(upside), 'and year 3 is its coldest, as the map is titled');
    const all = D.LAND_SHARE.reduce((s, r, i) => s + area(i) * r.reduce((a, x) => a + x, 0) / 16, 0) / 2; ok(near(all, A.WINTER.landShare, 0.004), `land is ${(100 * all).toFixed(1)} % of the page's own map`);
    const dem = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/chicxulub/paleodem-66.json.gz', import.meta.url)))), g = dem.meta.grid; let s = 0, w = 0; for (let j = 0; j < g.nLat; j++) for (let i = 0; i < g.nLon - 1; i++) { const c = Math.cos((90 - j) * RAD); w += c; if (dem.z[j * g.nLon + i] > 0) s += c; } ok(near(s / w, all, 0.004), `… counted a second way on its one-degree nodes, ${(100 * s / w).toFixed(1)} %`);
    const L = [0, 0], S = [0, 0]; D.MAP_BEFORE.forEach((row, r) => row.forEach((x, c) => { const d = D.MAP_COLDEST[r][c] - x, f = D.LAND_SHARE[r][c]; if (f > 0.9) { L[0] += area(r) * d; L[1] += area(r); } if (f < 0.03) { S[0] += area(r) * d; S[1] += area(r); } }));
    const turned = [0, 0]; D.MAP_BEFORE.forEach((row, r) => row.forEach((x, c) => { if (D.LAND_SHARE[r][(c + 8) % 16] > 0.9) { turned[0] += area(r) * (D.MAP_COLDEST[r][c] - x); turned[1] += area(r); } }));
    ok(L[0] / L[1] < -38 && S[0] / S[1] > -22 && turned[0] / turned[1] > L[0] / L[1] + 5, `on the page's own land the maps cool by ${(-L[0] / L[1]).toFixed(0)} °C, on its open sea by ${(-S[0] / S[1]).toFixed(0)}; control: with the land turned half round the planet, ${(-turned[0] / turned[1]).toFixed(0)}`);
}

section('2. the two boxes');
const T = A.track(), Y = A.yearly(T), run = D.GLOBAL_YEARLY[A.SCENARIO];
{
    // conservation: heat stored = heat in, summed by hand; the exchange between land and sea cancels
    const P = A.WINTER, W = M.OCEAN_W_YR_PER_M, r = A.winterRun({ years: 6, dt: 1 / 2000 }); let inn = 0; for (let i = 0; i < r.n; i++) { const F = -M.ABSORBED_SOLAR * (1 - A.clearing((i + 0.5) * r.dt)), f = P.landShare; inn += (F - P.feedback * (f * (r.land[i] + r.land[i + 1]) / 2 + (1 - f) * (r.sea[i] + r.sea[i + 1]) / 2)) * r.dt; }
    const held = P.landShare * P.landHeat * r.land[r.n] + (1 - P.landShare) * W * (P.surfaceM * r.sea[r.n] + P.deepM * r.deep[r.n]); ok(Math.abs(held / inn - 1) < 0.01, `heat stored = heat in, to ${(100 * Math.abs(held / inn - 1)).toFixed(2)} %`);
    const dark = A.winterRun({ light: () => 0, years: 800, dt: 1 / 20 }), eq = -M.ABSORBED_SOLAR / P.feedback; ok(near(dark.land[dark.n], eq, 1) && near(dark.sea[dark.n], eq, 1), `left in the dark for ever both settle at −S/λ (${eq.toFixed(0)} °C)`);
    ok(T.sea.every((x, i) => x >= T.deep[i] - 1e-12), 'the surface is never colder than the water under it');
    const fine = A.yearly(A.winterRun({ years: 10, dt: 1 / 960 })); ok(fine.every((y, i) => near(y.global, Y[i].global, 0.12)), 'the step is fine enough: eight times finer changes no year by 0.12 °C');
    const miss = A.missOf(Y); ok(miss < 0.85, `the published soot run, years 1–15, to ${miss.toFixed(2)} °C (${fx(Y.slice(1, 7).map((y) => y.global))} against ${fx(run.slice(1, 7))})`);
    const C = M.impliedOceanDepth({ tau0: A.TAU0, lifetimeYr: A.LIFE_YR, targetCoolingK: 16 }).heatCapacity, one = M.impactWinter({ tau0: A.TAU0, lifetimeYr: A.LIFE_YR, heatCapacity: C, years: 20 }), at = (y) => one.T[Math.round((y - 0.5) * 48)]; let e = 0; for (let y = 1; y <= 15; y++) e += (at(y) - run[y]) ** 2;
    ok(Math.sqrt(e / 15) > 6 && at(10) < -12, `control: the one box of ocean the page had misses it by ${Math.sqrt(e / 15).toFixed(1)} °C, and is still at ${at(10).toFixed(0)} in year 10`);
    const f = A.fitWinter({ start: [3, 5, 600] }); ok(near(f.feedback, P.feedback, 0.02) && near(f.exchange, P.exchange, 0.03) && near(f.deepM, P.deepM, 6), `fitted again from elsewhere: λ ${f.feedback.toFixed(2)}, k ${f.exchange.toFixed(2)}, ${f.deepM.toFixed(0)} m`);
    ok(near(T.landK, A.SPLIT.landK, 2) && near(T.seaK, A.SPLIT.seaK, 2.5), `land down to −${T.landK.toFixed(0)}, sea −${T.seaK.toFixed(0)} °C; the study's own numbers are −${A.SPLIT.landK} and −${A.SPLIT.seaK}`);
    ok(near(A.SPLIT.landK * P.landShare + A.SPLIT.seaK * (1 - P.landShare), -Math.min(...run), 0.3), 'which, over the page\'s own land and sea, average to the curve\'s coldest year: two sources, one study');
    ok(P.verified === false && A.SPLIT.verified === 'search', 'flags: the box is ours, the split was seen in search results');
}

section('3. what it was not fitted to');
{
    const p = A.pulseRun(), pub = D.GLOBAL_YEARLY['tabor-dust'], off = p.years.slice(2, 9).map((y, i) => Math.abs(y.global - pub[i + 2])); ok(p.darkYr > 0.2 && p.darkYr < 0.7 && Math.max(...off) < 0.6, `the dust run: ${(12 * p.darkYr).toFixed(0)} months of darkness set by its first year, then ${fx(p.years.slice(2, 7).map((y) => y.global))} against the published ${fx(pub.slice(2, 7))}`);
    const C = M.impliedOceanDepth({ tau0: A.TAU0, lifetimeYr: A.LIFE_YR, targetCoolingK: 16 }).heatCapacity, slow = pub[1] * Math.exp(-1.2 * 4 / C); ok(slow < pub[5] - 2.5, `control: the old box would still be at ${slow.toFixed(1)} °C five years after that pulse; published ${pub[5]}`);
    const theirs = A.ZONES.landMeanK / A.ZONES.seaMeanK, ours = T.landK / T.seaK; ok(near(ours, theirs, 0.35), `another team's maps cool the land ${theirs.toFixed(1)} times as much as the sea; here ${ours.toFixed(1)}`);
    const early = (() => { let best = null; for (const l of [0.8, 1.6, 3.2]) for (const d of [250, 440, 700]) for (const k of [1.5, 2.7, 5]) { const ys = A.yearly(A.winterRun({ years: 12, dt: 1 / 60, P: { ...A.WINTER, feedback: l, deepM: d, exchange: k } })), a = A.missOf(ys, run, 1, 4), b = A.missOf(ys, run, 5, 12); if (a < 1.6) best = [Math.min(best?.[0] ?? 9, b), Math.max(best?.[1] ?? 0, b)]; } return best; })();
    ok(early[1] > 2.5 * early[0], `the first four years alone do not fix the recovery (boxes that fit them miss the next eight by ${early[0].toFixed(1)} to ${early[1].toFixed(1)} °C): it is fitted, and the page says so`);
    ok(A.backWithin(run) === 10 && near(T.nearlyYr, 10, 0.8) && A.BACK_RANGE.lo === 3 && A.BACK_RANGE.never === 1, `within 2 °C after ${T.nearlyYr.toFixed(1)} yr here, in its year 10 in the published run; the eight runs span ${A.BACK_RANGE.lo} to more than ${A.BACK_RANGE.hi}`);
}

section('4. where');
{
    const Z = A.ZONES, m = (v, w) => v.reduce((a, x, r) => a + x * w[r], 0) / w.reduce((a, x) => a + x, 0); ok(near(m(Z.pattern.land, Z.landArea), 1, 1e-12) && near(m(Z.pattern.sea, Z.seaArea), 1, 1e-12), 'the patterns average to one, so spreading the change over latitude leaves the land\'s and the sea\'s means alone');
    let l = 0, w = 0; for (let la = -89.5; la < 90; la++) { const a = A.atLat(Z.landArea.map((x, r) => x / area(r)), la) * Math.cos(la * RAD); w += a; l += a * (A.tempAt(la, true, 2) - A.tempAt(la, true, 0)); } ok(near(l / w, A.changeAt(2).land, 0.5), `summed over the land at one-degree steps: ${(l / w).toFixed(1)} against the box's ${A.changeAt(2).land.toFixed(1)} °C`);
    ok(near(A.tempAt(0, true, 0), 28, 2) && near(A.tempAt(52, true, 0), 8, 3) && A.tempAt(80, false, 0) < 0, 'before: hot at the equator, mild at Tanis, cold at the poles, as mapped');
    ok(A.tempAt(52, true, 2) < -12 && A.tempAt(0, true, 2) < 1 && A.tempAt(0, false, 2.4) > 8, `two years in: ${A.tempAt(52, true, 2).toFixed(0)} °C at Tanis's latitude, ${A.tempAt(0, true, 2).toFixed(0)} on the equator's land, ${A.tempAt(0, false, 2.4).toFixed(0)} over its sea`);
    ok(near(A.tempAt(30, true, 1, 2.4) - A.tempAt(30, true, 1, 0.4), -13, 1e-9), 'two kilometres up it is 13 °C colder'); ok(A.frozenLand(0) < 0.2 && A.frozenLand(1.5) > 0.95 && A.frozenLand(15) < A.frozenLand(0) + 0.02, `frozen land ${(100 * A.frozenLand(0)).toFixed(0)} % before, ${(100 * A.frozenLand(1.5)).toFixed(0)} % in the dark, ${(100 * A.frozenLand(15)).toFixed(0)} % after 15 years`);
    let mono = true; for (let la = -85; la <= 85; la += 5) for (const land of [true, false]) if (A.tempAt(la, land, 1.8) > A.tempAt(la, land, 0)) mono = false; ok(mono, 'nowhere warms in the dark');
}

section('5. drawing it, and the light');
{
    ok(A.frost(10, 10, true) === 0 && A.frost(-15, 8, true) === 1 && A.frost(-9, -9, true) === 0 && A.frost(-2, 14, false) === 0 && A.FROST.verified === false, 'white is newly frozen ground: not warm ground, not what was cold before, not the open sea at −2 °C');
    // the shader's copy, run here
    const js = A.FROST_GLSL.replace(/float (\w+)\(([^)]*)\) \{/g, (_, n, a) => `function ${n}(${a.replace(/float |vec4 /g, '')}) {`).replace(/float (\w+) =/g, 'let $1 =').replace(/clamp\(/g, 'C(').replace(/\bmax\(/g, 'Math.max(').replace(/\bmix\(/g, 'X('), f = new Function('z', 'h', 'l', `const C=(x,a,b)=>Math.min(b,Math.max(a,x)),X=(a,b,t)=>a+(b-a)*t;${js};return afFrost(z,h,l);`);
    let worst = 0; for (const yr of [0.05, 0.5, 2, 4, 7]) for (let la = -80; la <= 80; la += 8) for (const h of [0.1, 1, 3]) for (const land of [1, 0]) { const z = { x: A.tempAt(la, true, yr), y: A.tempAt(la, true, 0), z: A.tempAt(la, false, yr), w: A.tempAt(la, false, 0) }, up = 6.5 * (h - 0.4); worst = Math.max(worst, Math.abs(f(z, h, land) - (land ? A.frost(z.x - up, z.y - up, true) : A.frost(z.z, z.w, false)))); } ok(worst < 1e-9, 'the shader\'s frost is the kernel\'s');
    const z = A.zoneTable(2); ok(z.length === 256 && near(z[4 * 32], A.tempAt(-90 + 180 * 32.5 / 64, true, 2), 1e-5), 'its table is tempAt by latitude');
    ok(A.clearing(1.9) < M.DARK_THRESHOLD && A.clearing(2.1) > M.DARK_THRESHOLD && A.clearing(4) > 0.9 && near(T.lightYr, 2, 1e-6), 'the light: under 1 % for the published two years, nearly whole in the fourth');
    // one light for the whole page: where the front has passed it is dark from the first hour, and light again when the published models say
    const dark = SM.climateTrack(); ok(dark.darkStartS < 2 * 86400 && SM.daylightLeft(60) > 0.95 && SM.daylightLeft(10 * 86400) < 1e-6, `the whole planet dark after ${(dark.darkStartS / 3600).toFixed(0)} hours, as the front closes over it (it used to be day 23)`);
    const LT = await import('../js/chicxulub/light.js'), AT = await import('../js/chicxulub/atmosphere.js'); const dm = AT.dustModel(), F = M.forward({ diameterKm: 16.5, speedKms: 18, angleDeg: 50, density: 2.7 }), tl = SM.timeline(F, { fromAzimuthDeg: 45 }), at = (yr) => LT.lightAtKm(LT.groundLight(tl, yr * SM.YEAR_S, { dust: dm }), 3000).sun;
    ok(at(1) < 1e-6 && near(at(3), A.clearing(3), 0.02) && near(at(2.5), A.clearing(2.5), 0.02) && at(5) > 0.98 && Math.abs(dm.lightAt(2.5 * SM.YEAR_S) - A.clearing(2.5)) > 0.3, `on the ground 3000 km away: ${at(1).toExponential(0)} in year 1, ${at(2.5).toFixed(2)} in the middle of year 3, ${at(3).toFixed(2)} at its end; control: this page's dust alone, falling, would have it at ${dm.lightAt(2.5 * SM.YEAR_S).toFixed(2)}`);
    const src = read('js/chicxulub/after.js'); ok(!/from 'three'|document\.|window\.|Date\.now|performance/.test(src), 'plain arithmetic: no three.js, no page, no clock');
}

section('6. standing there, later (later.js)');
{
    const LA = await import('../js/chicxulub/later.js'), W = await import('../js/chicxulub/witness.js');
    const tl = SM.timeline(M.forward({ diameterKm: 16.5, speedKms: 18, angleDeg: 50, density: 2.7 }), { fromAzimuthDeg: 45 }), Yr = A.YEAR, all = W.PLACES.map((p) => LA.later(p.key, { tl })), [ta, gu, de] = all;
    ok(all.every((w) => w.events.length >= 7 && w.events[0].t === LA.SPAN.fromS && w.events.every((e, i, a) => (i === 0 || e.t > a[i - 1].t) && e.t <= w.endS && e.title && e.text && e.basis)), 'each place has its moments in order, the first at the start of the clock, each saying what it rests on');
    ok(all.every((w) => { let good = true; for (let s = 0; s <= 1; s += 0.01) good &&= near(w.clock.slider(w.clock.time(s)), s, 1e-3); return good && near(w.clock.time(0), w.startS, 1) && near(w.clock.time(1), w.endS, 10); }), 'its slider runs from the second day to the twelfth year and back again');
    // the numbers are after.js's at this place, not its own
    ok([0.02, 1, 2.5, 8].every((y) => { const q = ta.scenery(y); return q.tempC === A.tempAt(ta.place.latDeg, true, y, 0.2) && q.light === A.clearing(y) && near(q.noonLux, (ta.clear.direct + ta.clear.sky) * A.clearing(y), 1e-6); }), 'temperature and light are after.js at that latitude and year');
    // the Sun at noon in spring and autumn: the page's own solar geometry agrees
    ok(all.every((w) => near(w.sun0.altDeg, 90 - Math.abs(w.place.latDeg), 1e-9)) && ta.sun0.azDeg === 180 && de.sun0.azDeg === 0, 'noon Sun: to the south at Tanis, to the north in India, which was south of the equator');
    { const best = Math.max(...Array.from({ length: 97 }, (_, i) => W.sunAt(ta.place, i / 4, 0).altDeg)); ok(Math.abs(best - ta.sun0.altDeg) < 24, `the first day's Sun climbs to ${best.toFixed(0)}° there, this one to ${ta.sun0.altDeg.toFixed(0)}°`); }
    // what the events claim, looked up again
    const at = (w, id) => w.events.find((e) => e.id === id), yr = (w, id) => at(w, id)?.t / Yr;
    ok(ta.scenery(yr(ta, 'freeze') + 0.01).ice > 0.98 && ta.scenery(yr(ta, 'freeze') - 0.02).tempC > ta.scenery(yr(ta, 'freeze')).tempC && near(ta.scenery(yr(ta, 'thaw')).tempC, 0, 0.05) && yr(ta, 'thaw') > yr(ta, 'sun'), `the river at Tanis freezes after ${(365 * yr(ta, 'freeze')).toFixed(0)} days and opens after ${yr(ta, 'thaw').toFixed(1)} years`);
    ok(near(ta.scenery(yr(ta, 'glimmer')).noonLux, 1, 0.02) && all.every((w) => yr(w, 'light') >= A.track().lightYr && near(w.scenery(yr(w, 'light')).light, 0.01, 0.004)), 'the first glimmer is one lux, and there is light enough to grow by after the published two years');
    ok(!at(gu, 'freeze') && Math.min(...Array.from({ length: 240 }, (_, i) => gu.scenery(i / 20).tempC)) > 0 && at(de, 'freeze') && gu.scenery(1).ice === 0, 'the Gulf shore never freezes, beside a sea that stays warmer; the high ground in India does');
    ok(near(LA.SOOT_GM2, 15000e12 / (4 * Math.PI * 6371008 ** 2), 0.05) && near(LA.SOOT_GM2, 29.4, 0.2) && LA.sootDown(0) === 0 && LA.sootDown(20) > 0.999, `${LA.SOOT_GM2.toFixed(1)} g of soot on each square metre when all of it is down`);
    // the drawing follows the numbers: control, a place that stays warm gets no snow however dark it is
    const q = ta.scenery(1), warm = gu.scenery(1); ok(q.snow === 1 && q.bare === 1 && q.lamp === 1 && q.ferns === 0 && warm.snow === 0 && warm.bare === 1, 'a year in: snow, bare trees and a lamp at Tanis; no snow on the warmer Gulf shore'); ok(ta.scenery(11).ferns > 0.95 && ta.scenery(11).snow === 0 && ta.scenery(4).lamp === 0 && LA.SCENE.verified === false, 'eleven years on: ferns, no snow, no lamp, and all of that marked as invented');
    // the same shape as the first day's, so one view draws both
    const day = W.witness('tanis', { hour: 12, tl, quake: (await import('../js/chicxulub/seismic.js')).impactQuake(tl.energyJ ?? 7.6e23), dust: null }), a = day.at(3600), b = ta.at(Yr), keys = (o) => Object.keys(o).filter((k) => k !== 'years'); ok(keys(a).every((k) => k in b), `what the view reads is all there (${keys(a).filter((k) => !(k in b)).join(', ') || 'nothing missing'})`);
    ok(['place', 'events', 'at', 'sample', 'clock', 'blast', 'beads', 'pulse', 'w', 'endS', 'cloud', 'sun0'].every((k) => k in ta), 'and the same handles');
    ok(ta.rows(ta.at(Yr)).every(([k, v]) => k && v && !/NaN|undefined/.test(v)) && all.every((w) => w.events.every((e) => !/NaN|undefined|null/.test(e.text))), 'no hole in any sentence');
    const src = read('js/chicxulub/later.js'); ok(!/from 'three'|document\.|window\.|Date\.now|performance/.test(src), 'plain arithmetic: no three.js, no page, no clock');
}

console.log(`\n${checks - failed}/${checks} checks passed`); if (failed) process.exit(1);
