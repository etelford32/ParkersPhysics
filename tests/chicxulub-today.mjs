/**
 * tests/chicxulub-today.mjs — THE CRATER TODAY (js/chicxulub/today.js) and its baked map.
 *   node tests/chicxulub-today.mjs      (~8 s)
 * What the page may say about the crater now, held to the data it is said to come from, each with a control that fails.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as T from '../js/chicxulub/today.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import * as O from '../js/chicxulub/observations.js';

let n = 0, bad = 0; const ok = (c, m) => { n++; if (c) console.log(`  ok  ${m}`); else { bad++; console.log(`FAIL  ${m}`); } }, near = (a, b, t, m) => ok(Math.abs(a - b) <= t, `${m} (${typeof a === 'number' ? +a.toFixed(3) : a} against ${b})`);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url)), src = (p) => read(p).toString();
const head = JSON.parse(src('data/chicxulub/today.json')), raw = new Uint8Array(gunzipSync(read('data/chicxulub/today.bin.gz'))), map = T.decodeToday(raw, head);
const b = R.reconstructImpactor({ scenario: 'asteroid' }), tl = SM.timeline(M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med }), { fromAzimuthDeg: 45 });

console.log('§1 the map is where it says it is');
near(head.centre.latDeg, O.CRATER.centre.latDeg, 1e-4, 'the baked square is centred on the evidence table\'s crater'); near(head.centre.lonDeg, O.CRATER.centre.lonDeg, 1e-4, '… in longitude too');
{ let w = 0; for (const [E, N] of [[0, 0], [120, -80], [-149, 149], [33, 7]]) { const q = T.toLatLon(E, N), p = T.fromLatLon(q.latDeg, q.lonDeg); w = Math.max(w, Math.hypot(p.E - E, p.N - N)); } ok(w < 1e-6, 'kilometres to latitude and back'); }
for (const t of T.TOWNS) ok(map.heightM(t.E, t.N) > 0.3 || t.key !== 'merida', `${t.name} stands on land (${map.heightM(t.E, t.N).toFixed(1)} m)`);
near(-map.heightM(T.DRILL.E, T.DRILL.N), T.DRILL.seaM, 6, 'the sea at the drill site, m: the map against the drilling report');
ok(map.heightM(0, 120) < -10 && map.heightM(20, -120) > 5, 'sea to the north, land to the south'); ok(!(map.heightM(0, -120) < -10), '… and not the other way round (the control: a map read bottom up)');
{ let threw = false; try { T.decodeToday(raw.slice(0, raw.length - 1), head); } catch { threw = true; } ok(threw, 'a cut-off file is refused, never drawn'); }

console.log('§2 the ring in the ground');
const A = T.ringAnswer(head), U = T.unusualGrooves(map);
ok(A.ways === 12 && A.offSpan[1] <= 5, `twelve ways of measuring, and every best circle is centred within ${A.offSpan[1]} km of the crater`); ok(A.radiusSpan[0] >= 83 && A.radiusSpan[1] <= 88, `… with radii of ${A.radiusSpan.join('–')} km`); ok(Math.min(...A.margins) > 1, `… each ahead of the best circle elsewhere by at least ${Math.min(...A.margins).toFixed(1)}`);
{ // a second program, the page's own, asked the same of the square it has: no crater goes in
    const f = T.findRing(U, { spanKm: 120, stepKm: 5, radii: [42, 128, 2] }); ok(f.fromCentreKm <= 8 && Math.abs(f.radiusKm - A.radiusKm) <= 4, `the page's own search of ${f.tried.toLocaleString('en-US')} circles agrees: ${f.fromCentreKm.toFixed(0)} km off, radius ${f.radiusKm} km`);
    // control: the same ground with every row slid along by a different amount keeps its hollows and loses the ring
    const S = { ...U, U: Float64Array.from(U.U) }, k = U.n; for (let i = 0; i < k; i++) { const d = Math.floor(k * ((i * 0.6180339887) % 1)); for (let j = 0; j < k; j++) S.U[i * k + j] = U.U[i * k + (j + d) % k]; }
    const g = T.findRing(S, { spanKm: 120, stepKm: 10, radii: [42, 128, 4] }); ok(g.score < f.score - 2, `the control, the same hollows shuffled, holds no such ring (${g.score.toFixed(1)} against ${f.score.toFixed(1)})`); }
{ const g = T.grooveAlong(map, A); ok(g.lengthKm > 100 && g.lengthKm < 200, `the groove can be followed for ${g.lengthKm.toFixed(0)} km`); ok(g.depthM[0] > 1.5 && g.depthM[2] < 6, `… ${g.depthM.map((x) => x.toFixed(1)).join(' / ')} m deep`); const off = T.grooveAlong(map, { ...A, E: A.E + 40, N: A.N + 40 }); ok(off.lengthKm < 0.6 * g.lengthKm, `the control, the circle moved 57 km: ${off.lengthKm.toFixed(0)} km`); }
{ const C = T.CENOTE_CENTRE, d = Math.hypot(A.E - C.E, A.N - C.N); ok(d < 12, `held out: the ring of sinkholes traced on satellite pictures in 1993 is centred ${d.toFixed(0)} km from the circle found here in the heights`); ok(A.radiusSpan[0] < 82.5 + 2.5 + 1, '… and is as large, within its own 2.5 km and one more'); }
{ const ours = tl.finalRadiusKm; ok(A.radiusSpan[0] > ours + 5 && A.radiusSpan[1] < 95, `the groove lies outside the rim worked out here (${ours.toFixed(0)} km) and inside the outer step (95): the page says so`); }

console.log('§3 the buried crater goes through the wells');
near(T.buriedM(T.DRILL.E, T.DRILL.N), -(617.33 + 19.8), 0.5, 'at the drill site it is the measured depth');
{ const byWell = T.WELLS.filter((w) => w.key !== 'M0077').map((w) => { let s = 0; for (let k = 0; k < 36; k++) { const a = k * Math.PI / 18; s += T.buriedM(T.BURIED_CENTRE.E + w.rKm * Math.sin(a), T.BURIED_CENTRE.N + w.rKm * Math.cos(a)); } return [w.key, -s / 36 - w.depthM]; }); ok(byWell.every(([, d]) => Math.abs(d) < 30), `its mean round the middle meets the other seven wells (${byWell.map(([k, d]) => `${k} ${d.toFixed(0)}`).join(', ')} m)`); }
near(Math.hypot(T.DRILL.E - T.BURIED_CENTRE.E, T.DRILL.N - T.BURIED_CENTRE.N), 45, 2, 'the drill site is as far from the middle as published, km');
{ let k = 0; for (let N = -148; N <= 148; N += 4) for (let E = -148; E <= 148; E += 4) if (T.underM(map, E, N) > map.heightM(E, N) - 59) k++; ok(k === 0, 'nowhere does it come up through today\'s ground'); }
{ const c = T.compareFloor(tl); ok(c.floorOursM - c.assumedSeaM > c.floorWellsM + 400, `held out, and missed: our floor is ${((c.floorOursM - c.assumedSeaM - c.floorWellsM) / 1000).toFixed(1)} km too deep even with no sea over it (the page says so; not tuned)`); ok(c.ringNowM > c.ringThenM[0] && c.ringNowM < c.ringThenM[1], 'the ring lies as deep below the sea now (637 m) as the first fossils put it then (600–700 m)'); }
ok(T.WELLS.filter((w) => w.verified === true).length === 6 && T.WELLS.every((w) => (w.verified === true) === !/search/.test(w.source)) && T.RINGS.every((q) => q.verified === true), 'only what was read is marked read (six wells of eight, the four rings)');
{ const k = T.WELLS.find((w) => w.key === 'C1'), s = T.WELLS.find((w) => w.key === 'S1'), p = T.fromLatLon(21.125, -89.5283), q = T.fromLatLon(21.1428, -89.3397); near(Math.hypot(p.E - q.E, p.N - q.N), 18, 2.5, 'the two oil wells near the middle are as far apart as their paper says, km'); ok(k.rKm < s.rKm, 'Chicxulub-1 is the nearer to the middle'); }

console.log('§4 how it filled');
near(T.coverM(0), 617.33, 1e-6, 'today the whole cover'); near(T.coverM(O.AGE.ma.value), 0, 1e-6, 'at the impact none'); near(T.coverM(52.54), 10.84, 1e-6, 'eleven metres after thirteen and a half million years'); near(T.coverM(48.31), 111, 1e-6, '111 m at the last dated level');
{ let last = -1, up = true; for (let a = 66; a >= 0; a -= 0.05) { const c = T.coverM(a); if (c < last - 1e-9) up = false; last = c; } ok(up, 'the cover never shrinks'); }
{ const f = (E, N, a) => T.topM(map, E, N, a); near(f(20, -120, 0), map.heightM(20, -120), 1e-6, 'filled up, it is today\'s ground'); near(f(-4, -4, O.AGE.ma.value), T.underM(map, -4, -4), 1e-6, 'empty, it is the crater'); const L = T.landTimes(map); ok(L.firstMa > L.meridaMa && L.meridaMa > 0 && L.firstMa < T.LAST_DATED_MA, `land rises first in the south (${L.firstMa.toFixed(0)}, Mérida ${L.meridaMa.toFixed(1)} million years ago), in the undated part only`); }
for (const s of [0, 0.1, 0.24, 0.5, 0.9, 1]) near(T.maToSlider(T.sliderToMa(s)), s, 1e-9, `the slider and the years, back and forth at ${s}`);

console.log('§5 the hole');
{ let gap = 0; T.UNITS.forEach((u, i) => { if (i && Math.abs(u.topM - T.UNITS[i - 1].bottomM) > 1e-9) gap++; }); ok(gap === 0 && T.UNITS.at(-1).bottomM === 1334.69, 'the rock runs from the sea to 1,334.69 m without a gap'); }
for (const s of [0, 0.03, 0.2, 0.45, 0.6, 0.99]) near(T.depthToSlider(T.sliderToDepth(s)), s, 1e-9, `the slider and the depth, back and forth at ${s}`);
ok(head.photos.length === 12 && head.photos.every((p) => existsSync(new URL(`../data/chicxulub/core/${p.key}.webp`, import.meta.url)) && T.PHOTO_WORDS[p.key]), 'twelve photographs, each with its file and its words');
ok(head.photos.every((p, i) => !i || p.topM > head.photos[i - 1].topM) && head.photos.every((p) => p.bottomM - p.topM < 0.3), '… in order of depth, none taller than 30 cm of core');
{ const on = (k, m) => { const p = head.photos.find((q) => q.key === k); return p.topM < m && p.bottomM > m; }; ok(on('contact-617', 617.33) && on('contact-722', 721.69) && on('contact-747', 747.02), 'the three photographs of boundaries hold the depths of those boundaries'); ok(!on('contact-617', 747.02), '… and not one another\'s (the control)'); }
for (const [m, k] of [[300, null], [560, 'lime-549'], [617.4, 'contact-617'], [700, 'suevite-699'], [740, 'melt-725'], [900, 'granite-753'], [1330, 'granite-1312']]) ok((T.photoAt(head, m)?.key ?? null) === k, `at ${m} m the picture is ${k ?? 'none'}`);
{ const mid = (a, z) => { const v = head.density.filter(([d]) => d >= a && d < z).map((q) => q[1]).sort((p, q) => p - q); return v[v.length >> 1]; }; ok(head.density.length === 719, '719 pieces were weighed'); ok(mid(747, 1200) < 2.55 && mid(747, 1200) > mid(617, 721), `the ring's granite is light (${mid(747, 1200)} g/cm³) and the broken rock over it lighter (${mid(617, 721)})`); }
ok(T.ageAtDepth(300) === null && T.ageAtDepth(900) === null, 'no age where nothing dates the rock'); near(T.ageAtDepth(506.33), 48.31, 0.1, 'the top of the core, million years');
ok(T.drillEvents().every((e, i, a) => !i || e.m > a[i - 1].m) && T.lapseEvents(map).every((e, i, a) => !i || e.ma < a[i - 1].ma), 'both stories run one way');

console.log('§6 who computes what');
for (const f of ['js/chicxulub/stage-today.js', 'js/chicxulub/today-view.js']) { const s = src(f); ok(!/617\.|1334|66\.04|82\.5|86\.5/.test(s.replace(/up to 617 m|617 metres today/g, '')), `${f} types no measured number`); }
ok(!/today\.js/.test(src('js/chicxulub/reconstruct.js') + src('js/chicxulub/impact-model.js') + src('js/chicxulub/constraints.js')), 'nothing here feeds the reconstruction: the wells and the ring stay held out');
{ const s = src('js/chicxulub/stage-today.js'), glsl = s.split('/* glsl */`').slice(1).map((x) => x.slice(0, x.indexOf('`;'))); ok(glsl.length === 6 && glsl.every((g) => !/`/.test(g) && !/\b(patch|half|flat|sample)\b\s*[=;(]/.test(g)), 'the shaders hold no stray backtick and no reserved word'); }
{ const h = src('chicxulub.html'), p = src('js/chicxulub-page.js'); ok(/Expedition 364/.test(h) && /CC BY 4\.0/.test(h) && /883480/.test(h) && /Landsat/.test(h) && /Sandwell/.test(h), 'the sources are credited on the page'); ok(/id="chx-today"/.test(h) && /setToday\(true/.test(p), 'the page has the button'); }
{ const kb = ['today.json', 'today.bin.gz', 'today-photo.webp'].reduce((s, f) => s + statSync(new URL(`../data/chicxulub/${f}`, import.meta.url)).size, 0) / 1024; ok(kb < 900, `the first press fetches ${kb.toFixed(0)} KB`); }

console.log(`\n${n - bad}/${n} checks passed`); if (bad) process.exit(1);
