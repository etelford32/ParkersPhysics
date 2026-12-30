/**
 * chicxulub/film.js — THE FILM: one Play from twenty seconds before the impact to
 * the rock that lies there now. The running order — PURE (no DOM, no three.js).
 * ═══════════════════════════════════════════════════════════════════════════
 * The page already had four pictures of one event: the 3-D stage, a river bank at
 * Tanis (first day and years after), the climb between the two, and the crater
 * today. This module puts them in ONE order and says, for every second of the
 * film, which picture is on, at which moment of the event, from where it is seen,
 * what is written under it and what may be heard. film-view.js does what it says.
 *
 * Rules, each gated in tests/chicxulub-film.mjs with a control:
 *   · THE EVENT'S CLOCK NEVER RUNS BACKWARDS, although the film cuts between
 *     places: what is seen later happened later (or, in a climb, at one moment).
 *   · IT KNOWS NO PHYSICS. Every number in the words is asked of the module that
 *     works it out (scene-model, sea-wave, witness, later, after, today), and what
 *     a line says is going on is going on while the line is up (`event`).
 *   · ONE SUN. The hour of the day is not recorded; the film takes an afternoon in which the
 *     Sun over Tanis stands within 30° of the stage's own, so the light comes from one side.
 *   · A LINE CAN BE READ in the time it is up.
 *   · SILENCE WHERE NOTHING COULD BE HEARD: at the impact, and under the burning sky.
 *
 * What is DISPLAY (`FILM.verified` false): the order, the pace, the cameras, the
 * music. What is the event's: everything the pictures show, with each picture's
 * own standing, printed in the corner as `how`.
 */
import * as SM from './scene-model.js';
import * as SW from './sea-wave.js';
import * as AF from './after.js';
import * as W from './witness.js';
import * as T from './today.js';
import { filmWords } from './film-words.js';
import { openingPose, globeView } from './opening.js';
import { ease } from './ascent.js';
import { planFlight, toSpherical, fromSpherical } from '../galaxy-flight.js';

export const FILM = Object.freeze({ verified: false, hour: 15, place: 'tanis', charsPerS: 17, dissolveS: 1.1, blackS: 0.6 });
const YR = SM.YEAR_S, DAY = 86400, clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), mix = (a, b, w) => a + (b - a) * w;

/** Piecewise through [second, value]; `log`: the value moves by equal factors. */
export function through(knots, s, log = false) {
    let k = 1; while (k < knots.length - 1 && s > knots[k][0]) k++;
    const [a, u] = knots[k - 1], [b, v] = knots[k], w = clamp((s - a) / Math.max(1e-9, b - a));
    return log ? u * (v / u) ** w : mix(u, v, w);
}
/** The same with soft ends to every stretch: `j` picks the value; `jump`: for a reader who asked for less motion, straight from one stop to the next. */
function eased(knots, s, j = 1, jump = false) { let k = 1; while (k < knots.length - 1 && s > knots[k][0]) k++; const [a, b] = [knots[k - 1], knots[k]], w = ease(clamp((s - a[0]) / (b[0] - a[0])), 0.4); return mix(a[j], b[j], jump ? Math.round(w) : w); }
/** A slow move between two views of one thing: about the target, distance by equal factors, with soft ends. */
export function drift(a, b, x) {
    const w = ease(clamp(x), 0.3), p = toSpherical(a.pos.map((v, i) => v - a.target[i])), q = toSpherical(b.pos.map((v, i) => v - b.target[i]));
    const turn = Math.atan2(Math.sin(q.azimuth - p.azimuth), Math.cos(q.azimuth - p.azimuth)), target = a.target.map((v, i) => mix(v, b.target[i], w));
    const off = fromSpherical(p.r * (q.r / p.r) ** w, mix(p.polar, q.polar, w), p.azimuth + turn * w);
    return { pos: off.map((v, i) => v + target[i]), target };
}
/** On a picture narrower than this a local view stands back, so the crater still fits across it. */
const wide = (v, view, acrossKm) => { const d = Math.hypot(...v.pos.map((x, i) => x - v.target[i])), have = d * Math.tan(view.fovDeg * Math.PI / 360) * view.aspect, k = Math.max(1, acrossKm / have); return { pos: v.pos.map((x, i) => v.target[i] + (x - v.target[i]) * k), target: v.target }; };

/** "10 minutes after the impact" and its like: the one clock of the film, in words. */
export function whenWords(at) {
    if (at.ma != null) return T.maWords(at.ma);
    const t = at.t, n = (x) => String(Math.round(x)), one = (k, w) => `${n(k)} ${w}${Math.round(k) === 1 ? '' : 's'}`;
    if (t < 0) return `${one(Math.ceil(-t), 'second')} before`;
    if (t < 100) return `${one(t, 'second')} after`;
    if (t < 100 * 60) return `${one(t / 60, 'minute')} after`;
    if (t < 36 * 3600) return `${Math.round(t / 1800) / 2 < 9.75 ? String(Math.round(t / 1800) / 2).replace('.5', '½') : n(t / 3600)} hours after`;
    if (t < 60 * DAY) return `Day ${n(t / DAY + 0.5)}`;
    return t < 2 * YR ? `${one(t / YR * 12, 'month')} after` : `${(t / YR).toFixed(t < 9.95 * YR ? 1 : 0).replace(/\.0$/, '')} years after`;
}

/**
 * The film. `wit`, `years`: witness.js / later.js at Tanis (or null: no ground); `now`: { map, head, ring, along } of today.js (or null).
 * What is missing is left out and the rest closes up.
 */
export function film({ tl, wit = null, years = null, now = null }) {
    const S = filmWords({ tl, wit, years, now }), shots = [];
    const add = (id, chapter, scene, lengthS, o) => shots.push({ id, chapter, scene, lengthS, into: 'dissolve', lines: [], score: null, sound: null, where: '', how: '', ...o });
    const local = (pos, target, acrossKm = 80) => (view) => wide({ pos, target }, view, acrossKm), globe = (o) => (view) => globeView(view, o);
    const crater = local([-34, 52, 172], [2, -6, 6], 90), leaving = local([-52, 78, 214], [0, -4, 0], 110), cutA = local([88, 30, 104], [0, -9, 0]), cutB = local([112, 24, 78], [0, -4, 0]);
    const N = S.numbers, GULF = 'Over the Gulf of Mexico', TANIS = `Tanis, North Dakota, ${N.tanisKm} km from the impact`, COLLINS = 'Crater: published 3-D simulation, Collins et al. 2020 (CC BY 4.0)', LAND = 'What happens is calculated. The landscape is invented.';
    const YEARS_SUN = [0.38, 0.90, -0.10];

    add('fall', 'the fall', 'stage', 20, { into: 'black', where: GULF, how: 'The asteroid\'s size, speed and path are worked out here; its surface and the stars are invented', view: 'opening', clock: [[0, -SM.APPROACH_S], [SM.APPROACH_S, 0]],
        title: { from: 1, to: 6, text: 'Chicxulub', sub: 'Sixty-six million years ago, in spring' }, lines: [[6.6, 11.8, S.rock], [12.4, 19.6, S.realTime]], score: ['fall', 0.8] });
    add('strike', 'impact', 'stage', 11, { into: 'cut', where: GULF, how: COLLINS, clock: [[0, 0], [2.6, tl.contactS], [11, N.deepestS]], from: (v) => { const o = openingPose(tl, 0, v); return { pos: o.pos, target: o.target }; }, to: crater,
        lines: [[0.8, 4.8, S.contact], [5.4, 10.8, S.deep]], silent: true });
    add('collapse', 'the hole falls in', 'stage', 17, { where: GULF, how: COLLINS, cut: true, clock: [[0, N.deepestS + 1], [5, 100], [9.6, N.mountainS], [13, 236], [17, 300]], from: cutA, to: cutB, lines: [[0.8, 6, S.springs], [6.8, 11.6, S.mountain, { t: N.mountainS }], [12.2, 16.8, S.ring]], score: ['deep', 0.6] });
    add('away', 'pull back', 'stage', 11, { where: GULF, how: 'Falling rock, shaking and blast: worked out here', clock: [[0, 302], [11, wit ? 402 : 700]], from: leaving, to: globe({ fill: 0.8, lift: 0.1 }), flight: true, lines: [[0.8, 4.6, S.inSpace], ...(wit ? [[5.4, 10.8, S.goNorth]] : [])], score: ['wide', 0.8] });
    if (wit) {
        const at = (id) => wit.events.find((e) => e.id === id).t;
        add('down', 'down to Tanis', 'climb', 12, { where: TANIS, how: `${LAND} The rock in flight is our own calculation`, hold: 405, up: [[0, 1], [2.2, 0.985], [12, 0]], look: [[0, 58, 22], [12, 58, 22]], lines: [[0.7, 5, S.ahead], [5.6, 11.4, S.hour]], score: ['wide', 0.5] });
        add('dusk', 'the Sun goes out', 'ground', 26, { into: 'none', where: TANIS, how: `${LAND} The rock that hides the Sun is our own calculation`, clock: [[0, 405], [5.6, wit.sunHalfS - 18], [9.4, at('sunout')], [12.5, at('glow') - 6], [16.8, at('s')], [19.6, at('s') + 60], [21.6, at('r') - 30], [26, at('r') + 40]],
            look: [[0, 58, 22], [9.8, 62, 25], [14, 6, 10], [19, 2, 10], [26, -4, 12]], lines: [[1, 5, S.quiet], [5.8, 10.4, S.eclipse, { t: at('sunout') }], [11.2, 15.8, S.redLine, { t: at('glow') }], [16.4, 20, S.shakes, { t: at('s') }], [21, 25.6, S.heaves, { t: at('r') }]], score: ['dread', 0.35] });
    }
    add('wave', 'the wave', 'stage', 14, { where: 'The Gulf of Mexico, off the crater', how: 'The wave is worked out here; its foam is drawn', clock: [[0, N.waveS - 78], [14, N.waveS + 26]], from: () => ({ pos: [60, 24, 440], target: [-40, -9, 300] }), to: () => ({ pos: [10, -3.2, 374], target: [-32, -9, 318] }), lines: [[0.8, 5, S.standsUp], [5.8, 12, S.waveIs, { t: N.waveS }]], sound: 'sea' });
    if (wit) {
        const sky = wit.events.find((e) => e.id === 'sky').t, blast = wit.blast.arrivalS;
        add('fire', 'the sky burns', 'ground', 13, { where: TANIS, how: LAND, clock: [[0, Math.max(N.waveS + 63, sky - 18)], [4, sky], [13, sky + 55]], look: [[0, -4, 14], [13, -8, 36]], lines: [[1, 6.6, S.burns, { t: sky }], [7.2, 12.8, S.heat]], silent: true });
        add('up', 'up to orbit', 'climb', 17, { into: 'none', where: TANIS, how: `${LAND} The rock in flight is our own calculation`, hold: sky + 55, up: [[0, 0], [15.6, 1], [17, 1]], look: [[0, -8, 36], [17, -8, 36]], lines: [[2.6, 6, S.through], [12, 16.8, S.fromAbove]], score: ['rise', 0.9] });
    }
    const early = wit ? wit.events.find((e) => e.id === 'sky').t + 60 : N.waveS + 70, late = wit ? wit.blast.arrivalS - 300 : 9000;
    add('round', 'round the world', 'stage', 11, { where: 'Above the Earth of 66 million years ago', how: 'Falling rock, shaking, blast and tsunami: worked out here. Land: Scotese & Wright 2018', clock: [[0, early], [11, late]], log: true, from: globe({ az: -23, el: 54, fill: 0.8, lift: 0.1 }), to: globe({ az: 14, el: 40, fill: 0.84, lift: 0.1 }), lines: [[0.8, 5.6, S.goOut], [6.2, 10.8, S.antipode, { t: N.antipodeS }]], score: ['wide', 0.7] });
    if (wit) add('blast', 'the sound arrives', 'ground', 10.5, { where: TANIS, how: LAND, clock: [[0, wit.blast.arrivalS - 18], [4.6, wit.blast.arrivalS + 0.2], [10.5, wit.blast.arrivalS + 40]], look: [[0, 20, 6], [4.4, 30, 5], [10.5, 48, 4]], lines: [[0.6, 4.9, S.late, { t: wit.blast.arrivalS }], [5.6, 10.2, S.wind]], silent: true });
    const EARTH = { where: 'Above the Earth of 66 million years ago', how: 'Light and cold: one published climate run, Tabor et al. 2019. Its colours are drawn' };
    add('dark', 'the dark', 'stage', 11, { ...EARTH, clock: [[0, late + 700], [4.5, 1.4 * DAY], [6, 4 * DAY], [11, 0.30 * YR]], log: true, from: globe({ az: 14, el: 40, fill: 0.84, lift: 0.1 }), to: globe({ az: 118, el: 47, fill: 0.8, lift: 0.1 }), sun: [[0, 0], [4, 0], [8, 1]], sunTo: YEARS_SUN, lines: [[0.8, 5, S.closed], [5.8, 10.8, S.leaveOut]], score: ['cold', 0.7] });
    if (years) add('winter', 'winter at Tanis', 'ground', 13, { into: 'black', era: 'years', where: TANIS, how: 'Light and cold: one published climate run. Snow, lamp and plants are drawn', clock: [[0, 0.32 * YR], [6, 0.7 * YR], [13, 1.62 * YR]], look: [[0, 16, 5], [13, -10, 1]], lines: [[1, 6, S.july], [6.8, 12.4, S.noLeaf]], score: ['winter', 0.5] });
    add('coldest', 'frozen land', 'stage', 11, { ...EARTH, clock: [[0, (years ? 1.7 : 0.32) * YR], [11, 5.2 * YR]], from: globe({ az: 118, el: 47, fill: 0.8, lift: 0.1 }), to: globe({ az: 96, el: 38, fill: 0.86, lift: 0.1 }), sun: [[0, 1], [11, 1]], sunTo: YEARS_SUN, lines: [[0.8, 5.4, S.worst, { t: N.coldestS }], [6, 10.6, S.slowly]], score: ['cold', 0.6] });
    if (years) add('sun', 'the Sun again', 'ground', 14, { era: 'years', where: TANIS, how: 'Light and cold: one published climate run. The plants are drawn', clock: [[0, 5.3 * YR], [5, 6 * YR], [8, 7 * YR], [14, 11.6 * YR]], look: [[0, 12, 14], [5, 20, 16], [14, 14, -2]], lines: [[1.4, 6.2, S.sunAgain, { t: years.events.find((e) => e.id === 'sun').t }], [7.2, 13.2, S.three]], score: ['sun', 0.8] });
    if (now) {
        const YUC = 'Yucatán, heights drawn 12 times too tall';
        add('stone', 'buried', 'today', 18, { into: 'black', where: YUC, how: 'First 13 million years dated by fossils in the core, then a steady pace', lapse: [[0, 0], [18, 1]], pose: [['lapse', -16, 0.74], ['lapse', 8, 0.86]], lines: [[1, 7, S.slowStone], [7.8, 13.4, S.limestone], [14, 17.8, S.metres]], score: ['stone', 0.7] });
        add('today', 'today', 'today', 13, { into: 'none', where: YUC, how: 'Picture: NASA, Landsat. Ground: Space Shuttle radar', lapse: [[0, 1], [13, 1]], pose: [['lapse', 8, 0.86], ['ground', -4, 1.02]], looks: [[0, 'photo'], [5.4, 'ground']], lines: [[0.8, 4.6, S.nothing], [6, 12.6, S.groove]], score: ['stone', 0.8] });
        add('core', 'down the drill hole', 'today', 18.5, { where: 'The hole drilled into the ring of hills, 2016', how: 'Photographs of the core: IODP–ICDP Expedition 364 (CC BY 4.0)', depth: [[0, 0], [4.6, N.coreTopM], [6.8, N.dayM - 0.3], [12.4, N.dayM + 0.3], [14, N.graniteM + 0.2], [18.5, N.graniteM + 7]], pose: [['hole', -8, 1.06], ['hole', 4, 0.92]], lines: [[0.8, 4.8, S.drill], [6.6, 12.4, S.oneDay, { depthM: N.dayM }], [13.6, 18.2, S.granite, { depthM: N.graniteM }]], photos: true, score: ['core', 0.6] });
        add('end', 'end', 'today', 9, { where: 'Yucatán, today', how: '', lapse: [[0, 1], [9, 1]], pose: [['photo', 0, 0.9], ['photo', 8, 1.25]], looks: [[0, 'photo']], fade: [[0, 0], [5.6, 0], [9, 1]], lines: [[1, 7, S.last]], score: ['end', 1] });
    } else add('end', 'end', 'stage', 9, { ...EARTH, how: '', clock: [[0, 12 * YR], [9, 29 * YR]], from: globe({ az: 96, el: 38, fill: 0.86, lift: 0.1 }), to: globe({ az: 80, el: 30, fill: 0.7, lift: 0.05 }), sun: [[0, 1], [9, 1]], sunTo: YEARS_SUN, fade: [[0, 0], [5.6, 0], [9, 1]], lines: [[1, 7, S.last]], score: ['end', 1] });

    let s0 = 0; for (const s of shots) { s.startS = s0; s0 += s.lengthS; s.lines = s.lines.map(([from, to, text, event]) => ({ from, to, text, event: event ?? null })); }
    const durationS = s0, shotAt = (f) => { let i = 0; while (i < shots.length - 1 && f >= shots[i + 1].startS - 1e-9) i++; return i; };
    const flights = new Map();

    /** Everything about second f: the state film-view.js puts on the screen. `view`: { fovDeg, aspect } of the stage's lens; `still`: for a reader who asked for less motion. */
    function at(f0, { view = { fovDeg: 38, aspect: 16 / 9 }, still = false } = {}) {
        const f = clamp(f0, 0, durationS), i = shotAt(f), s = shots[i], sec = clamp(f - s.startS, 0, s.lengthS), x = sec / s.lengthS, o = { f, i, shot: s, id: s.id, scene: s.scene, sec, x };
        const cx = still ? 0.5 : x;
        if (s.clock) o.t = through(s.clock, sec, s.log); else if (s.hold != null) o.t = s.hold;
        if (s.up) { const u = eased(s.up, sec, 1); o.u = still ? Math.round(u * 4) / 4 : u; }
        if (s.look) o.look = [1, 2].map((j) => eased(s.look, sec, j, still));
        if (s.scene === 'today') {
            o.view = s.depth ? 'hole' : 'land'; o.lookAs = s.looks ? s.looks.filter(([a]) => sec >= a).at(-1)[1] : 'photo'; o.pose = { from: s.pose[0], to: s.pose[1], w: ease(cx, 0.3) };
            if (s.depth) { o.depthM = through(s.depth, sec); o.ma = null; const p = s.photos ? T.photoAt(now.head, o.depthM) : null, line = p && [N.dayM, N.graniteM].find((m) => m > p.topM && m < p.bottomM); o.photo = p?.key ?? null; o.mark = line ? (line - p.topM) / (p.bottomM - p.topM) : null; } else o.ma = T.sliderToMa(through(s.lapse, sec));
        }
        if (s.scene === 'stage') {
            if (s.view) o.cam = s.view; else {
                const a = s.from(view), b = s.to(view);
                if (s.flight) { const key = `${s.id}|${view.aspect.toFixed(4)}|${view.fovDeg}`; if (!flights.has(key)) flights.set(key, planFlight({ p0: a.pos, t0: a.target, p1: b.pos, t1: b.target, exactMs: s.lengthS * 1000 })); const q = flights.get(key).sample(still ? Math.round(x) : x); o.cam = { pos: q.pos, target: q.target }; }
                else o.cam = drift(a, b, cx);
            }
            o.cut = !!s.cut; o.clear = AF.peek(o.t / YR); o.sun = s.sun ? { to: s.sunTo, w: through(s.sun, sec) } : null;
        }
        o.line = s.lines.find((l) => sec >= l.from && sec < l.to) ?? null; o.title = s.title && sec >= s.title.from && sec < s.title.to ? s.title : null;
        // black between two shots that are far apart in time: down before the cut, up after it
        const next = shots[i + 1], B = FILM.blackS; o.black = Math.max(s.into === 'black' ? 1 - clamp(sec / (1.6 * B)) : 0, next?.into === 'black' ? 1 - clamp((s.lengthS - sec) / B) : 0, s.fade ? through(s.fade, sec) : 0);
        o.when = s.depth ? `${Math.max(0, Math.round(o.depthM))} m under the sea floor` : whenWords(o); o.where = s.where; o.how = s.how;
        o.score = s.score ? { chord: s.score[0], level: s.score[1] } : { chord: null, level: 0 }; o.sea = s.sound === 'sea' ? seaSound(o.t - N.waveS) : null; o.silent = !!s.silent;
        return o;
    }
    return { shots, durationS, at, numbers: N, chapters: shots.map((s) => ({ id: s.id, label: s.chapter, f: s.startS })), hour: FILM.hour, startOf: (id) => shots.find((s) => s.id === id)?.startS ?? 0 };
}
/** How loud the sea is while the wave goes by (DISPLAY): 0–1 of the surf layer, from a calm sea to the crest under you. */
export const seaSound = (dt) => ({ rumble: 0.55 * clamp(1 + dt / 45) ** 2 * (dt > 0 ? Math.exp(-dt / 90) : 1), beads: 0, blast: 0, wind: 0.10 + 0.34 * clamp(1 + dt / 30) * (dt > 0 ? Math.exp(-dt / 60) : 1), water: 0.22 + 0.78 * clamp(1 + dt / 30) ** 2 * (dt > 0 ? Math.exp(-dt / 80) : 1) });

/** The music: which notes sound under which part (Hz). Invented, like all music. */
export const CHORDS = Object.freeze({
    fall: [73.42, 110, 164.81], deep: [65.41, 98, 138.59], wide: [73.42, 110, 174.61, 220], dread: [73.42, 77.78, 110], rise: [73.42, 110, 164.81, 220, 329.63], cold: [58.27, 87.31, 146.83, 220],
    winter: [55, 82.41, 130.81], sun: [73.42, 110, 185, 277.18], stone: [98, 146.83, 246.94], core: [82.41, 123.47, 196], end: [73.42, 110, 146.83, 185, 329.63],
});
