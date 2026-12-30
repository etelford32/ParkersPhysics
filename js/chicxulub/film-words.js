/**
 * chicxulub/film-words.js — what is written under the film's pictures, with every number asked of the
 * module that works it out. PURE. (film.js decides when each line is up.)
 */
import * as SM from './scene-model.js';
import * as SW from './sea-wave.js';
import * as AF from './after.js';
import * as W from './witness.js';
import * as T from './today.js';
import { placeTemp } from './later.js';
import { monthAt, monthName, nextMonth } from './seasons.js';
import { arrivalS } from './seismic.js';
import { AFLOAT } from './opening.js';
import { CRATER } from './observations.js';

const YR = SM.YEAR_S;
export const EVEREST_KM = 8.85;
/** How deep the rock of the ring of hills lay before the impact, km: in the published run's own rock (crater-section; the gate reads it back). */
export const RING_FROM = Object.freeze({ lo: 5, hi: 14 });

/** The hole and the mountain in it, looked for along the whole ground every few seconds. */
function extremes(tl) {
    const scan = (t) => { let lo = 0, hi = 0; for (let r = 0; r <= 90; r += 1.5) for (let k = 0; k < 16; k++) { const h = SM.surfaceHeightKm(tl, r, t, k * Math.PI / 8); if (h < lo) lo = h; if (h > hi) hi = h; } return { lo, hi }; };
    let deep = { t: 0, km: 0 }, mount = { t: 0, km: 0 }, wall = 0;
    for (let t = 10; t <= 32; t += 1) { const s = scan(t); if (-s.lo > deep.km) deep = { t, km: -s.lo }; }
    wall = scan(deep.t).hi;
    for (let t = 135; t <= 260; t += 5) { let hi = 0; for (let r = 0; r <= 22; r += 1.5) for (let k = 0; k < 16; k++) hi = Math.max(hi, SM.surfaceHeightKm(tl, r, t, k * Math.PI / 8)); if (hi > mount.km) mount = { t, km: hi }; }
    return { deep, wall, mount };
}
/** When the front of the wave passes the place where the reader floats: the steepest rise of the water there. */
function wavePasses() {
    const r = Math.hypot(AFLOAT.east, AFLOAT.south), az = Math.atan2(AFLOAT.east, -AFLOAT.south); let best = 0, at = 0, top = 0;
    for (let t = 800; t <= 1400; t += 5) { const h = SW.surfaceKm(t, r, az), d = h - SW.surfaceKm(t - 10, r, az); if (d > best) { best = d; at = t; } if (h > top) top = h; }
    return { t: at, topM: top * 1000, rKm: r };
}
const deg = (c) => `${c < -0.5 ? '−' : ''}${Math.abs(Math.round(c))} °C`;

export function filmWords({ tl, wit, years, now }) {
    const X = extremes(tl), wave = wavePasses(), front = SW.frontNow(wave.t), kmh = Math.round((front.kmh[0] + front.kmh[1]) / 200) * 100, antipodeS = arrivalS('R', 180);
    let cold = { f: 0, t: 0 }; for (let y = 0.5; y < 6; y += 0.05) { const f = AF.frozenLand(y); if (f > cold.f) cold = { f, t: y * YR }; }
    const lightMonths = Math.round(AF.track().lightYr * 12), ring = RING_FROM, U = CRATER.drillSite;
    const numbers = { tanisKm: W.round2(W.placeOf('tanis').rKm), seaKm: Math.round(wave.rKm / 10) * 10, deepestS: X.deep.t, deepKm: X.deep.km, wallKm: X.wall, mountainKm: X.mount.km, mountainS: X.mount.t, waveS: wave.t, waveM: wave.topM, waveKmh: kmh, antipodeS, frozen: cold.f, coldestS: cold.t, coreTopM: U.coreTopMbsf, dayM: U.suevite[0], graniteM: U.granitoid[0] };
    const tanis = W.placeOf('tanis'), hot = nextMonth(6.5), july = years ? { run: placeTemp(tanis, hot, AF.WINTERS.soot, { seasons: true }), before: placeTemp(tanis, -1, AF.WINTERS.soot, { seasons: true, month: monthAt(hot) }) } : null, w = wit?.w, heat = wit?.peakHeat, blow = wit?.blast;
    return {
        rock: `A rock ${tl.diameterKm.toFixed(0)} km across is falling toward the sea where Yucatán is now.`,
        realTime: `This is real time. It covers ${tl.speedKms.toFixed(0)} km every second, and the air cannot slow it.`,
        contact: `It goes through the sea and into the crust in about ${tl.contactS < 1.5 ? 'a second' : `${tl.contactS.toFixed(0)} seconds`}.`,
        deep: `In ${X.deep.t} seconds the hole is ${X.deep.km.toFixed(0)} km deep, behind walls ${X.wall > 1.9 * EVEREST_KM ? 'twice as high as Everest' : `${X.wall.toFixed(0)} km high`}.`,
        springs: 'Cut open. Rock cannot stand that steep: the walls fall in, the floor springs back.',
        mountain: `For a minute a mountain ${X.mount.km.toFixed(0)} km high stands in the middle. Then it falls, too.`,
        ring: `Rock from ${ring.lo} to ${ring.hi} km down is left behind as a ring of hills.`,
        inSpace: 'What it threw out is already in space.',
        goNorth: `We go with it, ${numbers.tanisKm} km north, to a river bank in what is now North Dakota.`,
        ahead: 'This is the rock it threw out. The way down goes through it.',
        hour: 'Fossil fish say it was spring. Nothing recorded the hour: this afternoon is our choice.',
        quiet: 'Seven minutes on. One tremor has passed. Nothing else is here yet.',
        eclipse: 'Then thrown-out rock crosses the Sun. It will not uncover it again.',
        redLine: 'In the dark, a red line opens on the horizon: rock falling back into the air.',
        shakes: 'The ground shakes. These waves came through the Earth.',
        heaves: w ? `The strongest waves. The ground heaves by ${w.displacementM >= 1 ? `${w.displacementM.toFixed(1)} m` : `${Math.round(w.displacementM * 100)} cm`}, slowly, like a swell at sea.` : '',
        standsUp: 'In those same minutes, off the crater, the sea stands up.',
        waveIs: `It rises ${Math.round(wave.topM / 100) * 100} m. The front runs at about ${kmh} km/h, breaking all the way.`,
        burns: 'Nineteen minutes after. Rock is falling back everywhere at once, and the whole sky burns.',
        heat: heat ? `The heat is ${(heat.loWm2 / 1000).toFixed(0)} to ${(heat.hiWm2 / 1000).toFixed(0)} times full sunlight. There is no sound: it burns 70 km up.` : '',
        through: 'Straight up, at this one moment.',
        fromAbove: 'From above it is a ring of fire, spreading over the planet.',
        goOut: 'Falling rock, shaking, blast and sea go round the world, each at its own speed.',
        antipode: `After ${Math.abs(antipodeS / 60 - 90) < 6 ? 'an hour and a half' : `${Math.round(antipodeS / 60)} minutes`} the shaking meets itself on the far side.`,
        late: 'Two and a half hours after, the sound gets here.',
        wind: blow ? `A wind of ${Math.round(blow.windMs)} m/s. About ${Math.round(blow.treesDown * 10) * 10} % of the trees go down.` : '',
        closed: 'By the next day dust and soot have closed over the whole planet.',
        leaveOut: 'Here the dust is left out, so you can see what it does: the ground freezes.',
        july: july ? `The first ${monthName(hot)} averages ${deg(july.run)}. The year before it was ${deg(july.before)}.` : '',
        noLeaf: `For ${lightMonths} months there is not enough light for a single leaf.`,
        worst: `At its worst, ${Math.round(cold.f * 20) * 5 > 100 * cold.f ? 'nearly ' : ''}${Math.round(cold.f * 20) * 5} % of the land is frozen.`,
        slowly: 'As the soot comes down, the white draws back.',
        sunAgain: 'In the sixth year you can see the Sun again.',
        three: 'Three in four species are gone. In many places the first green is ferns.',
        slowStone: 'The crater lies under the sea. In its first thirteen million years, eleven metres settle.',
        limestone: 'Then limestone, on and on. The sea draws back and the land comes out.',
        metres: now ? `In all, ${Math.round(T.coverM(0) / 10) * 10} m of it lie over the ring of hills.` : '',
        nothing: 'Today. From space there is nothing to see.',
        groove: now ? `Colour the ground by its hollows: a groove ${now.along.depthM[1].toFixed(0)} m deep still bends round the buried crater.` : '',
        drill: 'In 2016 a drill went down to it.',
        oneDay: `This line is the end of that day. The ${CRATER.firstDayM.value} m of rock under it were laid down in about one day.`,
        granite: `And this granite came up from ${ring.lo} to ${ring.hi} km down, in minutes.`,
        last: 'Everything alive now descends from what was left.',
        numbers,
    };
}
