/**
 * tests/chicxulub-seasons.mjs — the dark years month by month, in three winters (js/chicxulub/seasons.js, after.js makeWinter, later.js,
 * winter-runs-data.js) and what hangs over the climb out of them (ascent.js hazeAt). The oracle is the published runs' own months: a
 * start on 1 January must give them back. Plain node, a few seconds.
 */
import fs from 'node:fs';
import * as AF from '../js/chicxulub/after.js';
import * as WD from '../js/chicxulub/winter-runs-data.js';
import * as Se from '../js/chicxulub/seasons.js';
import * as LA from '../js/chicxulub/later.js';
import * as W from '../js/chicxulub/witness.js';
import * as A from '../js/chicxulub/ascent.js';
import * as O from '../js/chicxulub/observations.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as SM from '../js/chicxulub/scene-model.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, section = (s) => console.log(`\n${s}`), read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'), mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const tl = SM.timeline(M.forward({ diameterKm: 16.5, speedKms: 18, angleDeg: 50, density: 2.7 }), { fromAzimuthDeg: 45 }), YR = AF.YEAR, KEYS = ['soot', 'sulfur', 'dust'], REF = 0.4;
const belt = { tanis: 48.75, gulf: 26.25 };

section('1. the time of year');
{
    ok(Se.SEASON.verified === false && Se.SEASON === W.SEASON && Se.monthName(0) === 'April' && Se.seasonName(48, 0) === 'spring' && Se.seasonName(-30, 0) === 'autumn', 'the impact is in the northern spring, late in April, and the day is marked as assumed');
    ok([0, 0.3, 2.7, 9.4].every((y) => near(Se.monthAt(y + 1), Se.monthAt(y), 1e-9) && near(Se.declination(y), -Se.declination(y + 0.5), 1e-9)), 'a year later it is the same month; half a year later the Sun stands as far on the other side');
    // against the page's other Sun, worked out from an hour angle (witness.js, first day)
    ok(W.PLACES.every((p) => near(Math.max(...Array.from({ length: 289 }, (_, i) => W.sunAt(p, i / 12, 0).altDeg)), Se.noonSun(p.latDeg, 0).altDeg, 0.1)), 'the noon Sun on the first day is the highest the first day\'s own Sun gets');
    const j = Se.nextMonth(6.5); ok(near(Se.monthAt(j), 6.5, 1e-9) && j > 0.2 && j < 0.3 && near(Se.nextMonth(6.5, j), j + 1, 1e-9) && Se.monthName(j) === 'July', 'the first July is three months on, the next a year after it');
    ok(Se.noonSun(80, 0.68).altDeg < 0 && Se.noonSun(80, 0.18).altDeg > 30, 'near the pole the noon Sun does not rise in winter');
}

section('2. the published months come back');
{
    const src = read('js/chicxulub/winter-runs-data.js'); ok(/GENERATED/.test(src) && /10\.1594\/PANGAEA\.909529/.test(src) && /CC BY 4\.0/.test(src), 'the data say where they are from, under which licence, and that they are generated');
    // started on 1 January, the elapsed month and the calendar month are the same: then the two-pass rule must return the run's own months
    let worst = 0, shifted = 0, noSeason = 0;
    for (const [k, la] of Object.entries(belt)) AF.MONTHS[k].run.forEach((v, i) => { const y = (i + 0.5) / 12, m = i % 12 + 0.5; if (i < 6) return; worst = Math.max(worst, Math.abs(AF.monthlyAt(la, true, y, REF, m) - v)); shifted += Math.abs(AF.monthlyAt(la, true, y, REF, (m + 6) % 12) - v); noSeason += Math.abs(AF.tempAt(la, true, y, REF) - v); });
    const n = (AF.MONTHS.tanis.run.length - 6) + (AF.MONTHS.gulf.run.length - 6);
    ok(worst < 0.3, `started in January, every month from the seventh on is the run's own to ${worst.toFixed(2)} °C (${n} months)`);
    ok(shifted / n > 3 && noSeason / n > 2, `half a year out it misses by ${(shifted / n).toFixed(1)} °C on average, with no seasons by ${(noSeason / n).toFixed(1)}`);
    ok(Object.entries(belt).every(([k, la]) => AF.MONTHS[k].before.every((v, i) => near(AF.monthlyAt(la, true, -1, REF, i + 0.5), v, 0.35))), 'and the world before has its own twelve months');
}

section('3. three runs');
{
    for (const k of KEYS) {
        const w = AF.WINTERS[k], T = w.track(), Y = AF.yearly(T), pub = AF.RUNS[AF.RUN_OF[k]], own = k === 'soot' ? AF.GLOBAL_BY_YEAR : WD[k.toUpperCase()].global, d = own.map((v, i) => Math.abs(Y[i + 1].global - v)), e = own.map((v, i) => Math.abs(pub[i + 1] - v));
        ok(Math.max(...d) < 0.45 && mean(e) < 0.5, `${k}: its belts add up to the run's own planet to ${Math.max(...d).toFixed(2)} °C, and the review's figure shows the same run (${mean(e).toFixed(2)} °C apart on average)`);
        const other = KEYS.filter((q) => q !== k).map((q) => mean(own.map((v, i) => Math.abs(AF.RUNS[AF.RUN_OF[q]][i + 1] - v)))); ok(Math.min(...other) > 3 * mean(e), `… and not another one (${other.map((x) => x.toFixed(1)).join(', ')} °C)`);
        // a year of months is that year's mean
        ok([-20, 10, 48.75].every((la) => near(mean(Array.from({ length: 48 }, (_, i) => w.monthlyAt(la, true, 9 + i / 48))), mean(Array.from({ length: 48 }, (_, i) => w.tempAt(la, true, 9 + i / 48))), 0.5)), `${k}: over a year the seasons cancel`);
        ok(near(w.clearing(12), 1, 0.02) && Array.from({ length: 200 }, (_, i) => w.clearing(0.01 + i * 0.06)).every((x) => x >= 0 && x <= 1), `${k}: a share of the light, and all of it in the end`);
    }
    const [s, u, d] = KEYS.map((k) => AF.WINTERS[k].track());
    ok(near(s.lightYr, 20 / 12, 0.1) && u.lightYr == null && u.leastLight > 0.2 && d.leastLight > 0.01 && d.leastLight < 0.05, `soot: too dark for plants for ${(12 * s.lightYr).toFixed(0)} months; sulfur never below ${(100 * u.leastLight).toFixed(0)} %; dust ${(100 * d.leastLight).toFixed(1)} % at worst`);
    ok(s.coldestK > 15 && u.coldestK > 13 && d.coldestK < 5 && d.nearlyYr < 3 && s.nearlyYr > 8 && u.nearlyYr > 8, `coldest years ${[s, u, d].map((t) => `−${t.coldestK.toFixed(1)}`).join(', ')} °C; within 2 °C again after ${[s, u, d].map((t) => t.nearlyYr.toFixed(1)).join(', ')} years`);
    // in the dark there is hardly a year: the swing between July and January at Tanis
    const swing = (w, y) => { const v = Array.from({ length: 24 }, (_, i) => w.monthlyAt(48, true, y + i / 24)); return Math.max(...v) - Math.min(...v); }, before = (() => { const v = Array.from({ length: 24 }, (_, i) => AF.monthlyAt(48, true, -1, REF, i / 2)); return Math.max(...v) - Math.min(...v); })();
    ok(swing(AF.WINTERS.soot, 1) < 0.7 * before && swing(AF.WINTERS.soot, 9) > 0.85 * before && swing(AF.WINTERS.dust, 2) > 0.85 * before, `Tanis: ${before.toFixed(0)} °C from winter to summer before, ${swing(AF.WINTERS.soot, 1).toFixed(0)} in the second year of soot, ${swing(AF.WINTERS.soot, 9).toFixed(0)} in the tenth`);
    ok(AF.winterOf('nothing') === AF.WINTERS.soot && AF.takesOver(0.9 * 86400) === 0 && AF.takesOver(2 * 86400) === 1, 'an unknown name is the soot; the runs take over from this page\'s own first day during day two');
    ok(near(AF.WINTERS.soot.frozenLand(-0.5, { seasons: true }), AF.WINTERS.dust.frozenLand(-0.5, { seasons: true }), 1e-9), 'all three start from the same world');
    ok(['soot', 'sulfur', 'dust'].every((k) => W.PLACES.every((p) => [0.1, 0.8, 3, 7].every((y) => { const r = AF.WINTERS[k].rainAt(p.key, y); return r.fall >= 0 && r.dries >= 0 && r.share > 0 && r.share < 3; }))) && AF.rainAt('deccan', 1.7).fall < 0.4 * AF.rainAt('deccan', -0.3).fall, 'rain is never negative, and in India the rains fail');
}

section('4. the same places, three times');
{
    const all = KEYS.flatMap((k) => W.PLACES.map((p) => LA.later(p.key, { tl, winter: k })));
    ok(all.every((w) => w.events.length >= 5 && w.events.every((e, i, a) => (i === 0 || e.t > a[i - 1].t) && e.t <= w.endS && !/NaN|undefined|null/.test(e.title + e.text) && e.basis)), 'nine sets of moments, each in order, no hole in any sentence');
    ok(all.every((w) => Array.from({ length: 60 }, (_, i) => w.at(w.startS + (w.endS - w.startS) * i / 59)).every((a) => Object.values(a.years).every((x) => typeof x !== 'number' || Number.isFinite(x)) && a.years.snow >= 0 && a.years.snow <= 1 && w.rows(a).every(([k, v]) => k && v && !/NaN|undefined/.test(v)))), 'and every number is one, all the way through');
    const [so, su, du] = KEYS.map((k) => LA.later('tanis', { tl, winter: k })), ids = (w) => w.events.map((e) => e.id);
    ok(!ids(su).includes('light') && !ids(su).includes('glimmer') && ids(so).includes('glimmer') && ids(so).includes('snowjuly') && !ids(du).includes('snowjuly'), 'under sulfur the light never went, so it cannot come back; dust brings no snow in July');
    // the snow is a budget: it cannot hold more than has fallen, and a warm control has none
    for (const [k, w] of [['soot', so], ['sulfur', su]]) { let fell = 0, worst = 0; for (let y = 0.005; y < 6; y += 0.01) { fell += AF.WINTERS[k].rainAt('tanis', y).fall * 3.6525; worst = Math.max(worst, w.scenery(y).snowM * LA.PACK.kgM3 - fell); } ok(worst <= 1, `${k}: the snow on the ground is never more than what has fallen`); }
    ok(Array.from({ length: 200 }, (_, i) => LA.later('gulf', { tl, winter: 'soot' }).scenery(0.02 + i * 0.05).snowM).every((x) => x < 0.02), 'the Gulf shore, which never freezes, has none (the control)');
    ok(LA.PACK.verified === false, 'and the rules of thumb behind it are marked as recalled');
    // the film crosses six years in nine seconds: it is told without seasons, as before
    const f = LA.later('tanis', { tl, winter: 'soot', seasons: false }); ok([0.3, 1, 3, 6].every((y) => f.scenery(y).tempC === AF.tempAt(f.place.latDeg, true, y, 0.2)) && f.scenery(0.3).sunAltDeg === f.scenery(0.8).sunAltDeg && so.scenery(0.3).sunAltDeg !== so.scenery(0.8).sunAltDeg, 'the film has yearly means and one Sun; the page has the months');
}

section('5. up out of it (ascent.js hazeAt)');
{
    ok(A.HAZE.soot.verified === true && O.PAPERS[A.HAZE.soot.readIn] && ['sulfur', 'dust'].every((k) => A.HAZE[k].verified === false && O.PAPERS[A.HAZE[k].start.readIn]), 'the height of the soot is read in a paper; of the other two only where they began is, and how they sank is marked as assumed');
    ok(['sulfur', 'dust'].every((k) => A.HAZE[k].topKm[0][1] === A.HAZE[k].start.soonBelowKm && A.HAZE[k].start.km > A.HAZE[k].start.soonBelowKm && A.HAZE[k].baseKm === A.HAZE.soot.baseKm), 'put in at 70 km, drawn from below 50 down, on the same floor as the soot: the top of the weather');
    ok(A.HAZE.soot.topKm[0][1] === 90 && A.HAZE.soot.topKm[1][1] === 48 && A.HAZE.soot.baseKm === 15, 'lifted to 90 km, below 48 km by the third year, from about 15 km');
    for (const k of KEYS) {
        const w = AF.WINTERS[k], hz = [0.05, 0.4, 0.9, 1.3, 3, 5].map((y) => A.hazeAt(w, y)).filter(Boolean);
        ok(hz.length >= 2 && hz.every((h) => near(A.hazeLight(h, 0), h.light, 1e-5) && A.hazeLight(h, h.topKm + 1) === 1 && A.hazeAbove(h, 0) === 0 && A.hazeAbove(h, 200) === 1 && Array.from({ length: 60 }, (_, i) => A.hazeLight(h, 2 * i)).every((x, i, a) => !i || x >= a[i - 1] - 1e-12)), `${k}: the light goes from the ground's to the Sun's and never falls on the way up`);
        ok(hz.every((h, i) => h.topKm > h.baseKm + 5 && (!i || h.topKm <= hz[i - 1].topKm + 1e-9)) && A.hazeAt(w, 9) === null && A.hazeAt(w, -1) === null, `${k}: the layer only sinks, and it goes`);
    }
    const w = LA.later('tanis', { tl, winter: 'soot' }), top = 17600, ms = (y, k = 'soot') => A.milestonesAfter(k === 'soot' ? w : LA.later('tanis', { tl, winter: k }), { top, haze: A.hazeAt(AF.WINTERS[k], y), month: Se.monthName(y), snow: 1 });
    ok(KEYS.every((k) => [0.1, 1.24, 3, 8].every((y) => { const m = ms(y, k); return m[0].id === 'stand' && m.at(-1).id === 'whole' && m.every((x, i) => (!i || x.hM > m[i - 1].hM) && !/NaN|undefined|null/.test(x.title + x.text)); })), 'the heights that mean something come in order, in every winter');
    ok(ms(1.24).some((m) => m.id === 'hot') && !ms(4).some((m) => m.id === 'hot') && !ms(8).some((m) => ['haze', 'out', 'left'].includes(m.id)) && ms(1.24).some((m) => m.id === 'left' && m.basis === 'display'), 'hot air only while the paper has it; nothing to climb through once the sky is clear; and taking the haze away is called what it is');
    const s = W.PLACES[0], at = { dDeg: 27, bDeg: 340 }, a = A.sunInStage(s, 12, 0, at), b = A.sunInStage(s, 12, 0, at, W.sunAt(s, 12, 0)); ok(a.every((x, i) => x === b[i]), 'the climb\'s Sun is the one it is given');
    ok(['rise.js', 'stage-climb.js'].every((f) => !/Math\.exp\([^)]*topKm/.test(read(`js/chicxulub/${f}`))), 'the renderers take the light from the kernel');
}

section('6. plain arithmetic');
for (const f of ['seasons.js', 'after.js', 'later.js', 'ascent.js']) { const src = read(`js/chicxulub/${f}`); ok(!/from 'three'|document\.|window\.|Date\.now|performance\./.test(src), `${f}: no three.js, no page, no clock`); }

console.log(`\n${checks - failed}/${checks} checks passed`); if (failed) process.exit(1);
