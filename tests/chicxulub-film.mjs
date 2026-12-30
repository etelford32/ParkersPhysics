/**
 * THE FILM's running order (js/chicxulub/film.js + film-words.js), PURE: node tests/chicxulub-film.mjs
 * What it must keep: the event's clock never runs backwards; what a line says is happening while the line is up; the numbers in the
 * words are the modules' own; one side lit throughout; cameras that neither jump nor go under the ground; silence where nothing could
 * be heard; and a film that closes up round a part that could not be loaded. Each rule has a control that must fail.
 */
import fs from 'fs'; import zlib from 'zlib';
import * as SM from '../js/chicxulub/scene-model.js'; import * as SW from '../js/chicxulub/sea-wave.js'; import * as AF from '../js/chicxulub/after.js'; import * as W from '../js/chicxulub/witness.js';
import * as A from '../js/chicxulub/ascent.js'; import * as T from '../js/chicxulub/today.js'; import * as CR from '../js/chicxulub/crater-runs.js'; import * as LT from '../js/chicxulub/light.js';
import * as R from '../js/chicxulub/reconstruct.js'; import * as M from '../js/chicxulub/impact-model.js'; import * as Q from '../js/chicxulub/seismic.js'; import * as AT from '../js/chicxulub/atmosphere.js';
import * as LA from '../js/chicxulub/later.js'; import * as Se from '../js/chicxulub/seasons.js'; import { film as makeFilm, FILM, CHORDS, whenWords, drift, seaSound } from '../js/chicxulub/film.js'; import { RING_FROM, EVEREST_KM } from '../js/chicxulub/film-words.js';
import { openingPose, project, AFLOAT } from '../js/chicxulub/opening.js'; import { gainsFor } from '../js/chicxulub/stage-sound.js'; import { linearFlight } from '../js/galaxy-flight.js';

let bad = 0, n = 0; const ok = (c, m) => { n++; if (c) console.log(`  ✓ ${m}`); else { bad++; console.log(`  ✗ ${m}`); } }, near = (a, b, tol) => Math.abs(a - b) <= tol, head = (t) => console.log(`\n${t}`);
const D = 'data/chicxulub/', b = R.reconstructImpactor({ scenario: 'asteroid' }), fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med });
const tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), quake = Q.impactQuake(fwd, { sourceDurationS: tl.formS }), wit = W.witness('tanis', { hour: FILM.hour, tl, quake, dust: AT.dustModel(), cloud: W.debrisCloud() }), years = LA.later('tanis', { tl });
const h = JSON.parse(fs.readFileSync(`${D}today.json`)), map = T.decodeToday(new Uint8Array(zlib.gunzipSync(fs.readFileSync(`${D}today.bin.gz`))), h), ring = T.ringAnswer(h), now = { map, head: h, ring, along: T.grooveAlong(map, ring) };
const F = makeFilm({ tl, wit, years, now }), wide = { fovDeg: 38, aspect: 2.1 }, tall = { fovDeg: 38, aspect: 0.66 }, shot = (id) => F.shots.find((s) => s.id === id), textOf = (id) => shot(id).lines.map((l) => l.text).join(' ');

head('1. one film');
ok(F.shots.every((s, i) => near(s.startS, i ? F.shots[i - 1].startS + F.shots[i - 1].lengthS : 0, 1e-9)) && near(F.durationS, F.shots.reduce((a, s) => a + s.lengthS, 0), 1e-9), `${F.shots.length} parts follow each other without a gap, ${F.durationS.toFixed(1)} s in all`);
const page = fs.readFileSync('chicxulub.html', 'utf8'), said = Math.round(F.durationS / 30) / 2; ok(page.includes(`${String(said).replace('.5', '½')} minutes, with sound`), `the button says how long it is: ${said} minutes`);
ok(new Set(F.shots.map((s) => s.scene)).size === 4, 'it uses all four pictures: the stage, the ground, the climb and the crater today');

head('2. the event\'s clock never runs backwards');
const absolute = (o) => (o.ma != null ? (66.05 - o.ma) * 1e6 * SM.YEAR_S : o.depthM != null ? null : o.t), track = (film) => { const out = []; for (let f = 0; f < film.durationS; f += 0.05) { const t = absolute(film.at(f)); if (t != null) out.push([film.at(f).id, t]); } return out; };
const back = (tr) => tr.reduce((c, [, t], i) => c + (i && t < tr[i - 1][1] - 1e-6 * Math.abs(t) ? 1 : 0), 0), tr = track(F); ok(back(tr) === 0, `${tr.length} moments along the film, none earlier than the one before`);
const only = (id) => tr.filter(([i]) => i === id), swapped = [...only('wave'), ...only('dusk')]; ok(back(swapped) > 0, 'control: the wave before the Sun goes out would run back');
ok(shot('fall').lengthS === SM.APPROACH_S && near(F.at(10).t - F.at(4).t, 6, 1e-9), 'the fall is in real time, as the line under it says');

head('3. what a line says is going on is going on while it is up');
const during = (s, l, late = 0) => { const a = F.at(s.startS + Math.min(s.lengthS - 1e-6, l.from + late)), z = F.at(s.startS + Math.min(s.lengthS - 1e-6, l.to + late - 1e-6)), key = l.event.depthM != null ? 'depthM' : 't', pad = 0.12 * (z[key] - a[key]) + 1e-6; return l.event[key] >= a[key] - pad && l.event[key] <= z[key] + pad; };
const cued = F.shots.flatMap((s) => s.lines.filter((l) => l.event).map((l) => [s, l])), miss = cued.filter(([s, l]) => !during(s, l)); ok(cued.length >= 13 && miss.length === 0, `${cued.length} lines name something that happens at a known moment, and it happens under them${miss.length ? `: not ${miss.map(([s, l]) => `${s.id} "${l.text}"`).join('; ')}` : ''}`);
ok(cued.filter(([s, l]) => !during(s, l, l.to - l.from + 0.5)).length > cued.length / 2, 'control: moved on by their own length, most of them would be wrong');

head('4. the numbers in the words are the modules\' own');
const num = (id, re) => { const m = textOf(id).match(re); return m ? Number(m[1].replace(/,/g, '')) : NaN; }, scan = (t, f) => { let v = f === Math.min ? 1e9 : -1e9; for (let r = 0; r < 95; r += 0.75) for (let k = 0; k < 24; k++) v = f(v, SM.surfaceHeightKm(tl, r, t, k * Math.PI / 12)); return v; };
ok(near(num('fall', /rock (\d+) km across/), tl.diameterKm, 0.5) && near(num('fall', /covers (\d+) km/), tl.speedKms, 0.5), `the asteroid: ${textOf('fall').match(/\d+ km/g).join(', ')}`);
ok(near(num('strike', /hole is (\d+) km deep/), -scan(num('strike', /In (\d+) seconds/), Math.min), 0.6), `the hole at ${num('strike', /In (\d+) seconds/)} s: ${num('strike', /hole is (\d+)/)} km, scanned again twice as finely`);
const wall = scan(num('strike', /In (\d+) seconds/), Math.max); ok(textOf('strike').includes('twice as high as Everest') && wall > 1.9 * EVEREST_KM, `the walls: ${wall.toFixed(1)} km, against Everest's ${EVEREST_KM}`);
let top = 0; for (let t = 120; t <= 280; t += 3) for (let r = 0; r <= 22; r += 1) for (let k = 0; k < 24; k++) top = Math.max(top, SM.surfaceHeightKm(tl, r, t, k * Math.PI / 12)); ok(near(num('collapse', /mountain (\d+) km/), top, 0.6), `the mountain: ${top.toFixed(1)} km at its highest`);
{ const sec = CR.decodeSection(new Uint8Array(zlib.gunzipSync(fs.readFileSync(`${D}crater-section.bin.gz`))), JSON.parse(fs.readFileSync(`${D}crater-section.json`))), f = sec.frame(0), v = []; for (let j = 0; j < sec.nz; j++) for (let i = 0; i < sec.nx; i++) if ((f[j * sec.nx + i] & 7) === CR.SECTION_CLASS.ring) v.push((j + 0.5) * sec.cellKm - sec.topKm); v.sort((p, q) => p - q);
  ok(v.length > 20 && near(v[Math.floor(0.05 * v.length)], RING_FROM.lo, 0.8) && near(v[Math.floor(0.95 * v.length)], RING_FROM.hi, 0.8) && textOf('collapse').includes(`${RING_FROM.lo} to ${RING_FROM.hi} km down`), `the ring's rock starts ${v[Math.floor(0.05 * v.length)].toFixed(1)} to ${v[Math.floor(0.95 * v.length)].toFixed(1)} km down in the published run's own picture`); }
{ const r = Math.hypot(AFLOAT.east, AFLOAT.south), az = Math.atan2(AFLOAT.east, -AFLOAT.south); let up = 0; for (let t = 900; t < 1300; t += 7) up = Math.max(up, SW.surfaceKm(t, r, az)); ok(near(num('wave', /rises ([\d,]+) m/), up * 1000, 60), `the wave: ${Math.round(up * 1000)} m where the reader is`); const v = SW.frontNow(1000).kmh; ok(num('wave', /about ([\d,]+) km\/h/) > v[0] - 60 && num('wave', /about ([\d,]+) km\/h/) < v[1] + 60, `its front: ${v.map(Math.round).join('–')} km/h`); }
ok(near(num('dusk', /heaves by ([\d.]+) m/), wit.w.displacementM, 0.06) && near(num('fire', /heat is (\d+)/), wit.peakHeat.loWm2 / 1000, 0.6) && near(num('blast', /wind of (\d+)/), wit.blast.windMs, 0.6), 'the ground, the heat and the wind at Tanis are witness.js\'s');
let worst = 0; for (let y = 0.5; y < 6; y += 0.02) worst = Math.max(worst, AF.frozenLand(y)); ok(near(num('coldest', /(\d+) % of the land/), 100 * worst, 2.6), `frozen land at its worst: ${(100 * worst).toFixed(0)} %`);
// (the page's own first July: the runs start in January, the impact came in spring — tests/chicxulub-seasons.mjs)
const j = Se.nextMonth(6.5), run = LA.placeTemp(W.placeOf('tanis'), j, AF.WINTERS.soot, { seasons: true }), was = LA.placeTemp(W.placeOf('tanis'), -1, AF.WINTERS.soot, { seasons: true, month: 6.5 }); ok(textOf('winter').includes(`first July averages ${run < -0.5 ? '−' : ''}${Math.round(Math.abs(run))} °C`) && textOf('winter').includes(`${Math.round(was)} °C`) && was - run > 20, `the first July: ${run.toFixed(1)} °C against ${was.toFixed(1)}`);
ok(near(num('winter', /For (\d+) months/), AF.track().lightYr * 12, 0.6) && near(num('stone', /all, (\d+) m/), T.coverM(0), 6), 'the months without enough light, and the limestone over the ring');
ok(Math.abs(Q.arrivalS('R', 180) / 60 - 90) < 6 && textOf('round').includes('an hour and a half'), `surface waves reach the far side after ${(Q.arrivalS('R', 180) / 60).toFixed(0)} minutes`);

head('5. a line can be read while it is up');
const lines = F.shots.flatMap((s) => s.lines.map((l) => ({ ...l, s }))), fast = lines.filter((l) => l.text.length / (l.to - l.from) > FILM.charsPerS), over = F.shots.filter((s) => s.lines.some((l, i) => l.from < (i ? s.lines[i - 1].to : 0) || l.to > s.lengthS));
ok(lines.length > 30 && lines.every((l) => l.text && l.to - l.from >= 2.5) && fast.length === 0, `${lines.length} lines, the fastest ${Math.max(...lines.map((l) => l.text.length / (l.to - l.from))).toFixed(1)} letters a second (at most ${FILM.charsPerS})${fast.map((l) => `: ${l.text}`)}`);
ok(over.length === 0 && lines.every((l) => l.text.length <= 100), 'one at a time, inside their part, never more than two rows');

head('6. one Sun');
const unit = (v) => v.map((x) => x / Math.hypot(...v)), stageSun = unit(LT.STAGE_SUN), place = W.placeOf('tanis'), at = { dDeg: place.rKm / 6371 * 180 / Math.PI, bDeg: place.bearingDeg }, apart = (hour) => Math.acos(unit(A.sunInStage(place, hour, 420, at)).reduce((a, x, i) => a + x * stageSun[i], 0)) * 180 / Math.PI;
ok(apart(FILM.hour) < 30, `at the film's hour the Sun over Tanis stands ${apart(FILM.hour).toFixed(0)}° from the stage's`); ok(apart(8) > 90, `control: in the morning it would be ${apart(8).toFixed(0)}°`);
ok(wit.sunGoneS < wit.glowS && wit.sunGoneS > F.at(shot('dusk').startS).t, `and it goes out (${(wit.sunGoneS / 60).toFixed(1)} min) before the horizon glows (${(wit.glowS / 60).toFixed(1)} min), after the film gets there`);

head('7. the cameras');
const join = F.at(20, { view: wide }).cam, end = openingPose(tl, 0, wide); ok(join.pos.every((x, i) => near(x, end.pos[i], 1e-6)), 'at the impact the camera is where the fall left it');
for (const [name, view] of [['a wide picture', wide], ['a phone', tall]]) {
    let low = 1e9, zoom = 1, turn = 0, prev = null, lost = 0, cut = 0; const dir = (c) => unit(c.target.map((x, i) => x - c.pos[i]));
    for (let f = 20; f < F.durationS; f += 1 / 60) {
        const o = F.at(f, { view }); if (o.scene !== 'stage') { prev = null; continue; } const c = o.cam, r = Math.hypot(c.pos[0], c.pos[2]), az = Math.atan2(c.pos[0], -c.pos[2]), hKm = Math.hypot(c.pos[0], c.pos[1] + 6371, c.pos[2]) - 6371;
        if (hKm < 200) low = Math.min(low, hKm - Math.max(r < 120 ? SM.surfaceHeightKm(tl, r, o.t, az) : 0, r > 100 && r < 440 ? SW.surfaceKm(o.t, r, az) : 0));
        const d = Math.hypot(...c.target.map((x, i) => x - c.pos[i])); if (prev?.id === o.id) { zoom = Math.max(zoom, d / prev.d, prev.d / d); turn = Math.max(turn, Math.acos(Math.min(1, dir(c).reduce((a, x, i) => a + x * prev.dir[i], 0))) * 180 / Math.PI); } prev = { id: o.id, d, dir: dir(c) };
        const yaw = Math.atan2(dir(c)[0], -dir(c)[2]), pitch = Math.asin(dir(c)[1]);
        if (['strike', 'collapse'].includes(o.id)) { const p = project(c.pos, { yaw, pitch }, [0, 0, 0], view); if (!(p.ahead > 0 && Math.abs(p.x) < 0.5 && Math.abs(p.y) < 0.6)) lost++; }
        if (hKm > 9000 && !['away'].includes(o.id)) { const half = Math.atan(Math.tan(view.fovDeg * Math.PI / 360) * Math.min(1, view.aspect)); if (Math.asin(6371 / (6371 + hKm)) > half) cut++; }
    }
    ok(low > 1 && lost === 0 && cut === 0, `${name}: never closer than ${low.toFixed(1)} km to rock or water, the crater always in the picture, the planet always whole`);
    ok(zoom < 1.035 && turn < 0.8, `${name}: at 60 frames a second no step changes the scale by more than ×${zoom.toFixed(3)} or turns by more than ${turn.toFixed(2)}°`);
}
{ const s = shot('away'), a = s.from(wide), z = s.to(wide), q = linearFlight({ p0: a.pos, t0: a.target, p1: z.pos, t1: z.target, exactMs: s.lengthS * 1000 }); const steps = (at) => { let w = 0, p = null; for (let i = 0; i <= 660; i++) { const d = at(i); if (p) w = Math.max(w, Math.abs(Math.log(d / p))); p = d; } return w; }, ours = steps((i) => { const c = F.at(s.startS + i / 60 * 0.99999, { view: wide }).cam; return Math.hypot(...c.target.map((x, k) => x - c.pos[k])); }), straight = steps((i) => q.sample(i / 660).dist); ok(straight > 1.35 * ours, `control: along a straight line the pull-back would be ${(straight / ours).toFixed(1)} times as sudden`); }
{ const o = F.at(shot('wave').startS + 9, { view: wide }), km = SW.frontNow(o.t).km, d = unit(o.cam.target.map((x, i) => x - o.cam.pos[i])), r = (km[0] + km[1]) / 2, p = project(o.cam.pos, { yaw: Math.atan2(d[0], -d[2]), pitch: Math.asin(d[1]) }, [-20, -r * r / 2 / 6371, r], wide); ok(p.ahead > 0 && Math.abs(p.x) < 1 && Math.abs(p.y) < 0.8, 'the front of the wave is in the picture while the line is about it'); }

head('8. silence');
for (const id of ['strike', 'fire', 'blast']) { const s = shot(id), o = F.at(s.startS + s.lengthS / 2); ok(o.score.level === 0 && o.score.chord === null && !o.sea, `no music in "${s.chapter}"`); }
ok(Object.values(gainsFor({ rumble: 1, beads: 1, blast: 1, wind: 1, water: 1 }, 'none')).every((v) => v === 0) && gainsFor({ rumble: 1, beads: 0, blast: 0, wind: 0, water: 0 }, 'river').rumble > 0, 'above the air nothing sounds, whatever happens below; on the ground it does (the control)');
ok(F.shots.every((s) => !s.score || CHORDS[s.score[0]]?.every((x) => x > 50 && x < 400)) && seaSound(0).water > 0.95 && seaSound(-60).water < 0.3 && seaSound(0).rumble > 3 * seaSound(-40).rumble, 'every chord exists, and the sea is loudest when the crest passes');

head('9. a film without the parts that did not load');
for (const [name, parts] of [['no ground', { tl, now }], ['no crater today', { tl, wit, years }], ['only the stage', { tl }]]) { const g = makeFilm(parts), t = track(g); ok(g.shots.at(-1).id === 'end' && back(t) === 0 && g.shots.every((s) => s.lines.every((l) => l.text && !/undefined|NaN/.test(l.text))) && g.durationS < F.durationS, `${name}: ${g.shots.length} parts, ${g.durationS.toFixed(0)} s, still in order`); }

head('10. for a reader who asked for less motion');
{ let moves = 0; for (const s of F.shots) if (s.scene === 'stage' && !s.view && !s.flight) { const a = F.at(s.startS + 0.1, { view: wide, still: true }).cam.pos, z = F.at(s.startS + s.lengthS - 0.1, { view: wide, still: true }).cam.pos; if (Math.hypot(...a.map((x, i) => x - z[i])) > 1e-9) moves++; } const us = new Set(); const up = shot('up'); for (let x = 0; x <= 1; x += 0.02) us.add(F.at(up.startS + x * up.lengthS * 0.999, { still: true }).u); ok(moves === 0 && us.size === 5, 'the cameras stand, and the way up is five still pictures'); }

head('11. its words and its standing');
ok(whenWords({ t: -7.2 }) === '8 seconds before' && whenWords({ t: 60 }) === '60 seconds after' && whenWords({ t: 1130 }) === '19 minutes after' && whenWords({ t: 9150 }) === '2½ hours after' && whenWords({ t: 0.5 * SM.YEAR_S }) === '6 months after' && whenWords({ t: 5.85 * SM.YEAR_S }) === '5.8 years after' && whenWords({ ma: 0 }) === 'Today', 'the clock in words');
ok(F.shots.every((s) => s.how || s.id === 'end') && ['strike', 'collapse'].every((id) => shot(id).how.includes('Collins et al. 2020 (CC BY 4.0)')) && ['dark', 'coldest'].every((id) => shot(id).how.includes('Tabor et al. 2019')) && shot('core').how.includes('CC BY 4.0'), 'every part says how it is known, and credits whose it is');
ok(!FILM.verified && ['down', 'dusk', 'fire', 'blast'].every((id) => /landscape is invented/i.test(shot(id).how)), 'the landscape at Tanis is called invented wherever it is shown');
const pure = ['film.js', 'film-words.js'].map((f) => fs.readFileSync(`js/chicxulub/${f}`, 'utf8')); ok(pure.every((s) => !/document\.|window\.|from 'three'|fetch\(/.test(s)), 'the running order touches no page and no renderer');
ok(!/Math\.(pow|sqrt|exp|log)|\*\*/.test(fs.readFileSync('js/chicxulub/film-view.js', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')) && !/\d+ (km|m|°C|%)/.test(fs.readFileSync('js/chicxulub/film-view.js', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')), 'the projector works nothing out and types no number of the event');
void drift;
console.log(`\nMEASURE film_s ${F.durationS}\n${n - bad}/${n} checks passed`); process.exit(bad ? 1 : 0);
