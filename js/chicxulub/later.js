/**
 * chicxulub/later.js — STAND THERE, LATER: the same three places as witness.js,
 * from the second day to the twelfth year, in any of three winters. PURE — no DOM, no three.js.
 *
 * It hands the view from the ground (stage-ground.js, stand.js) an object of
 * the same shape witness.js makes for the first day, so one picture and one
 * set of controls serve both; what is new is under `years`.
 *
 *   READ (after.js, from the output of three published runs)  how much sunlight
 *     gets through; the temperature of that month at this latitude, now and
 *     before; how much rain or snow falls, and how much dries up again.
 *   COMPUTED (seasons.js)  how high the noon Sun stands on that date.
 *   RULES OF THUMB (`PACK`, verified false)  how snow gathers and melts and how thick
 *     the river's ice grows on that month's temperature. The run's files do not
 *     hold its own snow.
 *   INVENTED (`SCENE`, `WINTER_SCENE`, verified false)  how the leaves fall, when and how
 *     the green comes back, the lamp, the colour of the haze. The fossils say only
 *     that in many places ferns came first, and that more than half the plant
 *     species of the best-studied places did not come back.
 *   LEFT OUT             the hours: it is always noon. Weather: every day of a month is that month's mean. Whether the
 *     river ran at all with so little rain. And each run holds ONE cloud: in truth there was dust, soot and sulfur together.
 *
 * `seasons: false` (the film, which crosses six years in nine seconds) leaves the time of year out: yearly means, the Sun of
 * spring and autumn, snow by temperature alone.
 */
import * as AF from './after.js';
import { monthName, monthAt, nextMonth, noonSun as sunOn, seasonName } from './seasons.js';
import { placeOf, blastAt, beadFall, standClock, luxWords, round2, compass, LUX_PER_UNIT, STARS } from './witness.js';
import { VOLATILES } from './observations.js';
import { sunTransmittance, skyIrradiance, EARTH_SKY } from '../earth-sky.js';

const RAD = Math.PI / 180, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), ramp = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
export const DAY = 86400, YEAR = AF.YEAR;
export const SPAN = Object.freeze({ fromS: 1.6 * DAY, toS: 12 * YEAR });
/** Soot on the ground once all of it is down, g/m², spread evenly over the planet. */
export const SOOT_GM2 = VOLATILES.sootTg.value * 1e12 / 5.101e14;
/** Rules of thumb for snow and river ice, from memory: at which temperatures it falls as snow, how fast it melts, how heavy it lies, and ice as `iceM` × √(degree-days of frost). */
export const PACK = Object.freeze({ allBelowC: -1, noneAboveC: 3, meltMmPerDegreeDay: 4, kgM3: 300, iceM: 0.017, iceMeltMPerDegreeDay: 0.006, coverMm: [2, 25], stepYr: 1 / 180, verified: false });
/** INVENTED or assumed: the lamp (candela, colour), and how fast the landscape follows the temperature and the light. */
export const SCENE = Object.freeze({
    lampCd: 22, lampK: 2300, lampOffLux: [1, 40], snowC: [2, -3], iceC: [0.5, -2], browning: [0.02, 0.12], bare: [0.10, 0.75], ferns: [5.6, 10.5], fernsC: [2, 6], verified: false,
});
/**
 * INVENTED, winter by winter: when the leaves brown and go (years), whether trees live to leaf again and from when, when ferns spread; the colour
 * the haze gives the light (red kept, green, blue, at no light left), how thick it lies near the ground (1 = soot's), and how grey
 * the snow is with it.
 */
export const WINTER_SCENE = Object.freeze({
    soot: Object.freeze({ browning: SCENE.browning, bare: SCENE.bare, leafAgain: null, ferns: SCENE.ferns, tint: [1, 0.70, 0.38], milk: 0, murk: 1, dirt: 1, endS: 12 * YEAR }),
    sulfur: Object.freeze({ browning: [0.30, 0.50], bare: [0.38, 0.72], leafAgain: null, ferns: [5.0, 8.5], tint: [1, 0.97, 0.88], milk: 0.92, murk: 0.35, dirt: 0, endS: 12 * YEAR }),
    dust: Object.freeze({ browning: [0.04, 0.16], bare: [0.14, 0.55], leafAgain: [1.05, 3.1], ferns: [1.05, 2.6], tint: [1, 0.72, 0.42], milk: 0.35, murk: 1, dirt: 0.35, endS: 6 * YEAR }),
    verified: false,
});
const heightOf = (place) => (place.scene === 'plateau' ? 0.6 : 0.2);
/** At a place, °C: a shore is half land, half sea; the lava plateaus stand about 0.6 km up (assumed). The yearly mean, or with `seasons` that month's. */
export function placeTemp(place, yr, winter = AF.WINTERS.soot, { seasons = false, month } = {}) {
    const f = seasons ? (land, h) => winter.monthlyAt(place.latDeg, land, yr, h, month) : (land, h) => winter.tempAt(place.latDeg, land, yr, h);
    return place.scene === 'shore' ? (f(true) + f(false)) / 2 : f(true, heightOf(place));
}
/** The noon Sun of spring and autumn there. */
export function noonSun(place) { return { altDeg: 90 - Math.abs(place.latDeg), azDeg: place.latDeg >= 0 ? 180 : 0 }; }
/** Daylight at noon with a clear sky, lux, for a Sun at that height: the Sun's beam and the sky's light. */
export function clearNoon(place, s = noonSun(place)) {
    const mu = Math.sin(Math.max(0, s.altDeg) * RAD), y = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return { direct: mu * y(sunTransmittance([0, 0, EARTH_SKY.R + 0.002], [Math.sqrt(1 - mu * mu), 0, mu])) * LUX_PER_UNIT, sky: y(skyIrradiance(mu)) * LUX_PER_UNIT };
}
/**
 * Snow on the ground (mm of water) and ice on the river (m) through the years, from bare ground and open water at the impact. Snow: what falls while it
 * freezes stays, some of it dries away, the rest melts with the warmth. Returns { snowMm(yr), iceM(yr) }.
 */
export function pack(place, winter, years = 12.2) {
    const h = PACK.stepYr, d = 365.25 * h, n = Math.ceil(years / h), S = new Float32Array(n + 1), I = new Float32Array(n + 1);
    for (let i = 1; i <= n; i++) {
        const y = (i - 0.5) * h, T = placeTemp(place, y, winter, { seasons: true }), r = winter.rainAt(place.key, y), flakes = clamp((PACK.noneAboveC - T) / (PACK.noneAboveC - PACK.allBelowC), 0, 1);
        S[i] = Math.max(0, S[i - 1] + d * (r.fall * flakes - (T < 0 ? Math.min(r.dries, 0.9 * r.fall) : 0) - PACK.meltMmPerDegreeDay * Math.max(0, T)));
        I[i] = T < 0 ? Math.sqrt(I[i - 1] ** 2 + PACK.iceM ** 2 * -T * d) : Math.max(0, I[i - 1] - PACK.iceMeltMPerDegreeDay * T * d);
    }
    const read = (v) => (yr) => { const u = clamp(yr / h, 0, n - 1e-6), i = Math.floor(u); return v[i] + (v[i + 1] - v[i]) * (u - i); };
    return { snowMm: read(S), iceM: read(I) };
}
const deg = (x) => `${x < -0.5 ? '−' : ''}${Math.round(Math.abs(x))} °C`, cap = (x) => x.replace(/^\w/, (c) => c.toUpperCase());
const spellYr = (yr) => (yr < 0.16 ? `${Math.round(yr * YEAR / DAY)} days` : yr < 1.95 ? `${Math.round(yr * 12)} months` : `${yr.toFixed(1).replace(/\.0$/, '')} years`);
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'], nth = (n) => NTH[n] ?? `${n + 1}th`;
const thick = (m) => (m < 0.095 ? `${Math.max(1, Math.round(m * 100))} cm` : m < 0.95 ? `${Math.round(m * 10) * 10} cm` : `${m.toFixed(1)} m`);
const share = (x) => (100 * x < 0.1 ? 'less than 0.1' : 100 * x < 9.5 ? (100 * x).toFixed(100 * x < 1 ? 1 : 0) : String(Math.round(100 * x)));

/** One place through the years of one winter, in witness.js's shape. */
export function later(placeKey, { tl, winter: key = 'soot', seasons = true } = {}) {
    const place = placeOf(placeKey), winter = AF.winterOf(key), look = WINTER_SCENE[winter.key], endS = look.endS, noon = noonSun(place), evenClear = clearNoon(place), before = placeTemp(place, 0), blow = blastAt(tl.energyJ, place.rKm), beads = beadFall(place, 2 * tl.transientRadiusKm), lies = seasons ? pack(place, winter, endS / YEAR + 0.1) : null;
    const still = { velocityMs: 0, displacementM: 0, P: 0, S: 0, R: 0, waves: null }, noFire = { visible: false, share: 0, topDeg: 0, halfDeg: 0, heatWm2: 0, lux: 0, unit: 0, temperatureK: 1500, radiusKm: 1, opacity: 0 };
    const river = place.scene === 'river', sea = place.scene === 'shore', end = endS / YEAR, start = SPAN.fromS / YEAR;
    const yearOf = (t) => t / YEAR, when = (test, a = start, b = end, n = 2400) => { if (test(a)) return a; let lo = a; for (let i = 1; i <= n; i++) { const y = a * (b / a) ** (i / n); if (test(y)) { let hi = y; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; } return hi; } lo = y; } return null; };
    const sunAt = (yr) => (seasons ? sunOn(place.latDeg, yr) : noon), clearAt = (yr) => (seasons ? clearNoon(place, sunAt(yr)) : evenClear);
    const mean = (yr) => placeTemp(place, yr, winter), temp = seasons ? (yr) => placeTemp(place, yr, winter, { seasons: true }) : mean, usual = seasons ? (yr) => placeTemp(place, -1, winter, { seasons: true, month: monthAt(yr) }) : () => before;
    const light = winter.clearing, noonLux = (yr) => { const c = clearAt(yr); return (c.direct + c.sky) * light(yr); };
    const chill = (() => { let c = 99; for (let y = 0.1; y < Math.min(7, end); y += 0.02) c = Math.min(c, temp(y)); return c; })(), hurt = winter.key === 'sulfur' ? 1 - 0.8 * ramp(2, 14, chill) : 1;      // (in the light, it is the cold that takes the leaves)
    /** What the landscape has come to (0–1 each; drawn, see SCENE), and the numbers behind it. */
    function scenery(yr) {
        const T = temp(yr), c = clearAt(yr), L = light(yr), lit = (c.direct + c.sky) * L, snowMm = lies?.snowMm(yr) ?? 0, iceM = river ? lies?.iceM(yr) ?? 0 : 0;
        // leaves: gone with the light or the frost; where the trees live they come again with the warm months, more of them each year
        const gone = hurt * ramp(look.bare[0], look.bare[1], yr), again = look.leafAgain ? ramp(look.leafAgain[0], look.leafAgain[1], yr) * ramp(6, 12, T) : 0;
        return { yr, winter: winter.key, tint: look.tint, milk: look.milk * (1 - L), tempC: T, meanC: mean(yr), usualC: usual(yr), beforeC: before, light: L, noonLux: lit, sunAltDeg: sunAt(yr).altDeg, snowM: snowMm / PACK.kgM3, iceM,
            snow: seasons ? ramp(PACK.coverMm[0], PACK.coverMm[1], snowMm) : ramp(SCENE.snowC[0], SCENE.snowC[1], T) * ramp(0.004, 0.06, yr), ice: !river ? 0 : seasons ? ramp(0.01, 0.12, iceM) : ramp(SCENE.iceC[0], SCENE.iceC[1], T),
            brown: hurt * ramp(look.browning[0], look.browning[1], yr) * (1 - again), bare: gone * (1 - again), ferns: ramp(look.ferns[0], look.ferns[1], yr) * ramp(SCENE.fernsC[0], SCENE.fernsC[1], T), soot: clamp(winter.lifted(yr), 0, 1), dirt: (seasons ? look.dirt * (1 - ramp(6.3, 7.6, yr)) : 1) * clamp(winter.lifted(yr), 0, 1), lamp: 1 - ramp(SCENE.lampOffLux[0], SCENE.lampOffLux[1], lit) };
    }
    const at = (t) => {
        const yr = yearOf(t), y = scenery(yr), L = y.light, c = clearAt(yr);
        return { t, sun: sunAt(yr), sunShare: 1, veil: { light: L, tau: -Math.log(Math.max(L, 1e-9)), covered: 1 }, direct: c.direct * L, sky: c.sky * L, glow: 0, fire: 0, cloud: 0, cover: 0, view: null, lux: (c.direct + c.sky + STARS.lux) * L, clearLux: c.direct + c.sky + STARS.lux,
            shake: still, beads: { ...beads.at(t), kgM2S: 0, grainsM2S: 0, blockPerM: look.murk * (1 - L) / 9000 }, blast: { overpressurePa: 0, windMs: 1.5 }, water: { m: 0, rateMs: 0, startS: -1e9, peakS: -1e9 + 1, topM: 0 }, fireball: noFire, heat: { loWm2: 0, hiWm2: 0, midWm2: 0 }, years: y,
            sound: { rumble: 0, beads: 0, blast: 0, wind: 0.16 + 0.10 * y.snow, water: place.scene === 'plateau' ? 0 : 0.10 * (1 - y.ice) } };
    };
    // ── events ──
    const ev = [], add = (yr, id, label, title, text, basis = 'published run') => { if (yr != null && Number.isFinite(yr) && yr * YEAR >= SPAN.fromS && yr * YEAR <= endS) ev.push({ t: yr * YEAR, id, label, title, text, basis }); };
    const T = winter.track(), k = winter.key, warmMonth = place.latDeg >= 0 ? 6.5 : 0.5, warm = (n) => nextMonth(warmMonth) + n, inWords = (yr) => cap(spellYr(yr)), said = (yr) => `${monthName(yr)} averages ${deg(temp(yr))} here. It used to average ${deg(usual(yr))}`;
    const low = (() => { let b = 0.1; for (let y = 0.1; y < Math.min(7, end); y += 1 / 120) if (temp(y) < temp(b)) b = y; return b; })();
    const wet = (yr) => { const r = winter.rainAt(place.key, yr), u = winter.rainAt(place.key, yr - Math.ceil(yr)).fall; return `In an ordinary ${monthName(yr)} ${u.toFixed(1)} mm of rain falls each day; now it is ${r.fall.toFixed(1)}.`; };
    const s2 = scenery(start), dark2 = k === 'soot' ? `You cannot tell. The dust has closed over the whole planet and no light at all comes through. The lamp is ours; nobody was there to carry one.`
        : k === 'dust' ? `In this run it is dust alone that hides it, iron-rich grains finer than smoke that condensed out of vaporised rock. ${share(s2.light)} % of the light gets through: noon is no brighter than under a thundercloud.`
            : `It is a pale place in a white sky. In this run the rock thrown up on the first day has fallen and only the sulfur stays up. It lets ${share(s2.light)} % of the light through: it will get dimmer than this, but never dark.`;
    add(start, 'lamp', 'day two', 'The second day', `The Sun is ${Math.round(sunAt(start).altDeg)}° up. ${dark2}${beads.depthMm >= 1 ? ` The glass that fell on the first day lies ${Math.round(beads.depthMm)} mm deep.` : ''}`, k === 'soot' ? 'computed; the lamp is invented' : 'published run');
    const w1 = 7 * DAY / YEAR; add(w1, 'week', 'a week', k === 'sulfur' ? 'A week under a white sky' : 'A week without a Sun', `The cold comes more slowly than the dark. It is ${deg(temp(w1))}, ${Math.max(1, Math.round(usual(w1) - temp(w1)))} °C below what this time of year used to be. ${sea ? 'The sea is still giving back some of its warmth.' : k === 'sulfur' ? 'The leaves are still on the trees, and there is still light for them.' : 'The leaves are still on the trees. They have had almost no light for seven days.'}`);
    const s1 = warm(0), cold1 = temp(s1) < 0.35 * usual(s1);
    if (river || sea) add(s1, 'summer', cold1 ? 'no summer' : 'cold summer', cold1 ? 'The summer that did not come' : 'A cold summer', `It happened in spring, going by fossil fish, so this is midsummer. ${said(s1)}. ${k === 'soot' ? 'Without a Sun there are hardly any seasons.' : k === 'sulfur' ? `${share(light(s1))} % of the light gets through: enough to grow by, in a summer like a cold spring.` : `${share(light(s1))} % of the light gets through, and more every week.`}`);
    else add(s1, 'summer', 'no rains', 'The rains that did not come', `${monthName(s1)} is midsummer south of the equator, and the season of rain. ${wet(s1)} ${said(s1)}.`);
    const freeze = river ? when((y) => lies ? lies.iceM(y) > 0.1 : temp(y) < SCENE.iceC[1]) : temp(low) < 0 ? when((y) => temp(y) < 0) : null;
    const thaw = freeze == null ? null : river && lies ? when((y) => y > low && lies.iceM(y) < 0.01 && lies.snowMm(y) < 1, low, end, 2400) : when((y) => y > low && temp(y) > 3, low, end, 2400), stays = freeze == null || thaw == null ? 0 : Math.round(2 * (thaw - freeze)) / 2;
    if (freeze != null) add(freeze, 'freeze', river ? 'river freezes' : 'ground freezes', river ? 'The river freezes' : 'The ground freezes', river
        ? `${inWords(freeze)} in, in ${monthName(freeze)}. ${freeze < 0.3 ? `At this time of year the land should be turning green. The ice goes again for a few weeks of summer and is back in autumn.` : `It used to freeze every winter and open every spring. This ice will stay for about ${String(Math.floor(stays)).replace(/^0$/, '')}${stays % 1 ? '½' : ''} years.`} Rain and snow are down to ${share(winter.rainAt(place.key, freeze).share)} % of what they were.`
        : `${inWords(freeze)} in, ${monthName(freeze)} averages below zero${Math.abs(place.latDeg) < 30 ? ', in what were the tropics' : ''}. Little falls: rain and snow are down to ${share(winter.rainAt(place.key, freeze).share)} % of what they were.`, 'published run; ice and snow by rule of thumb');
    if (k === 'soot') { const dusk = when((y) => noonLux(y) > 1); add(dusk, 'glimmer', 'first glimmer', 'Something grey at noon', `After ${spellYr(dusk ?? 0)} the sky at midday is as bright as deep twilight: one part in ${round2(1 / light(dusk ?? 1))} of what the Sun used to give, and the first light since the day it happened.`); }
    const q1 = scenery(1); add(1, 'year', 'a year', k === 'soot' ? 'A year in the dark' : k === 'dust' ? 'A year on' : 'A year of dim days', `${k === 'soot' ? 'Twelve months, and not one of them had a day.' : k === 'dust' ? 'The dust is coming down.' : 'It has not been dark, and it has not been warm.'} ${k === 'soot' ? `Noon is ${luxWords(noonLux(1))}.` : `Noon has ${share(q1.light)} % of its old light.`} ${said(1)}${q1.snow > 0.5 ? `, and the snow lies ${thick(q1.snowM)} deep${k === 'soot' ? ', grey with soot' : ''}` : ''}. ${k === 'soot' ? 'Nothing has grown.' : k === 'dust' ? `It is ${seasonName(place.latDeg, 1)} again, and there is light for it.` : temp(1) < 6 ? 'The trees dropped their leaves in autumn. It is too cold for new ones.' : 'What is alive here lives on less than a third of its light.'}`);
    if (T.lightYr) add(T.lightYr, 'light', 'enough to grow', 'Enough light for a leaf', `${inWords(T.lightYr)}. One hundredth of normal sunlight reaches the ground. To the eye that is ${luxWords(noonLux(T.lightYr) * 1.001)}; to a plant it is the least it can live on. It is ${monthName(T.lightYr)}, and it averages ${deg(temp(T.lightYr))}.`);
    if (lies && river) for (let n = 1; n < 6; n++) if (warm(n) < end && lies.snowMm(warm(n)) > 30) { add(warm(n), 'snowjuly', 'snow in July', 'Snow in July', `The ${nth(n)} July averages ${deg(temp(warm(n)))}. ${n > 1 ? 'For the first time the' : 'The'} snow of last winter is still here at midsummer, ${thick(lies.snowMm(warm(n)) / PACK.kgM3)} deep.`, 'published run; snow by rule of thumb'); break; }
    add(low, 'coldest', 'coldest', 'The coldest time', `${said(low)}. ${river ? `This is the ${nth(Math.max(0, Math.floor(low)))} winter. ` : ''}The light is ${share(light(low))} % of normal.${river && lies ? ` The snow lies ${thick(lies.snowMm(low) / PACK.kgM3)} deep and the ice on the river is ${thick(lies.iceM(low))} thick.` : ''}${T.halfLightYr && T.halfLightYr > low + 1 ? ` It will not be bright again soon: half the light is back ${spellYr(T.halfLightYr)} after the impact.` : ''}`, river ? 'published run; ice and snow by rule of thumb' : 'published run');
    const top = river && lies ? (() => { let b = 0; for (let y = 0; y < end; y += 0.02) b = Math.max(b, lies.snowMm(y)); return b; })() : 0;
    if (thaw != null) add(thaw, 'thaw', river ? 'ice goes out' : 'thaw', river ? 'The ice goes out' : 'The ground thaws', river
        ? `${monthName(thaw)}, ${spellYr(thaw)} after the impact. ${k === 'dust' ? 'The river opens, a little later than it used to.' : `The last of the snow goes too; it was ${thick(top / PACK.kgM3)} deep at its deepest.`} ${k === 'dust' ? 'The trees that lived through it can leaf again.' : 'The trees that were standing are dead wood. Whatever comes now comes from seeds, spores and roots that lay in the ground through all of it.'}`
        : `${inWords(thaw)} after the impact it is above freezing again, and stays so. ${k === 'dust' ? '' : 'What comes now comes from seeds, spores and roots that lay in the ground.'}`, 'published run; the landscape is invented');
    const sum = (() => { for (let n = 1; n < 11; n++) if (warm(n) > low && warm(n) < end && temp(warm(n)) > usual(warm(n)) - 12 && (river || sea)) return n; return null; })();
    if (sum && (temp(s1) < usual(s1) - 12)) add(warm(sum), 'again', 'a summer', 'A summer again', `${said(warm(sum))}. It is the first real summer in ${sum + 1} years, with ${share(light(warm(sum)))} % of the light.`.replace('in 2 years', 'since the impact'));
    if (k !== 'sulfur') add(T.halfLightYr + 0.12, 'sun', 'the Sun', 'The Sun again', `You can see where it is. ${share(light(T.halfLightYr + 0.12))} % of the light gets through a sky that is still brown${k === 'soot' ? ', and in the run the last of the soot goes within half a year' : ', and it clears from week to week'}. ${said(T.halfLightYr + 0.12)}.${k === 'soot' ? ' It burns, too: the hot, wet air up there has eaten most of the ozone, and for a year or two the ultraviolet light is about three times what it was.' : ''}`, k === 'soot' ? 'published run; ozone: Bardeen et al. 2017' : 'published run');
    const clear = k === 'dust' ? 2.6 : 7; add(clear, 'six', 'clear sky', k === 'dust' ? 'A clear sky' : 'A clear sky, and still cold', `${k === 'dust' ? 'Two and a half years' : 'Seven years'}. The light is all back. Over the year it averages ${deg(mean(clear))}, still ${Math.max(1, Math.round(before - mean(clear)))} °C short: the sea was chilled${k === 'dust' ? '' : ' to a great depth'}, and it keeps the land back.${river ? ` Winters are the last to mend: January averages ${deg(temp(nextMonth(0.5, clear)))}, against ${deg(usual(nextMonth(0.5, clear)))} before.` : ''}`);
    const g = k === 'dust' ? 5.24 : 11.24; add(g, 'green', k === 'dust' ? 'five years' : 'eleven years', k === 'dust' ? 'Five years' : 'Eleven years', `${before - mean(g) < 1.5 ? 'Nearly as warm as before' : `Within ${Math.round(before - mean(g))} °C of before`}: ${deg(mean(g))} over the year. ${k === 'dust' ? `In this run most of what stood here could have lived; the fossils say that much of it did not. Here the grains clumped and fell within months. Another team gave its model the same mass of dust, in grains that do not clump: its winter is still ${Math.round(-AF.RUNS['senel-dust'][5])} °C deep in the fifth year.` : 'The ferns here are drawn; when they came, and how thickly, is not known to the year. The fossils say that in many places ferns were the first plants back.'} About three in four species are gone for good.`, 'published run; invented green');
    ev.sort((a, b) => a.t - b.t);
    return {
        place, era: 'years', winter, seasons, hour: 12, w: { arrivalS: 0, trainS: 0, displacementM: 1 }, pulse: { startS: 0, peakS: 0, endS: 0 }, beads, blast: { ...blow, arrivalS: 0, at: () => ({ overpressurePa: 0, windMs: 1.5 }) }, events: ev, at, scenery, cloud: { at: () => ({ tau: () => 0 }) }, beforeC: before, clear: evenClear,
        startS: SPAN.fromS, endS, clock: standClock(ev, endS, { startS: SPAN.fromS, perYear: seasons ? 0.75 : 0 }), sun0: noon, sunUp: true, sunShare: (t) => light(yearOf(t)),
        sample: (t) => scenery(yearOf(t)),
        /** The curves over the slider, each on its own scale 0–1. */
        curves: [['light at noon', 'light', (q) => clamp((Math.log10(Math.max(q.noonLux, 1e-3)) + 3) / 8.1, 0, 1)], ['temperature', 'temperature', (q) => clamp((q.tempC + 35) / 70, 0, 1)], ['snow', 'frost', (q) => (seasons ? clamp(q.snowM / 1.9, 0, 1) : q.snow)]],
        /** The numbers beside the picture. */
        rows(a) {
            const y = a.years, dark = y.noonLux < 0.0005, r = winter.rainAt(place.key, y.yr), m = monthName(y.yr);
            return [
                ['Light at noon', dark ? 'none at all' : `${y.light < 0.97 && y.noonLux > 12000 ? 'dimmed daylight' : luxWords(y.noonLux)} · ${y.noonLux >= 1 ? round2(y.noonLux) : y.noonLux.toPrecision(1)} lux · ${share(y.light)} % of normal`],
                ['Time of year', `${m}, ${seasonName(place.latDeg, y.yr)} here; the noon Sun stands ${Math.round(y.sunAltDeg)}° up`],
                ['Temperature', `${m} averages ${deg(y.tempC)}; before the impact, ${deg(y.usualC)}`],
                ['Over the year', `${deg(y.meanC)}; before, ${deg(y.beforeC)}`],
                [river ? 'River' : sea ? 'Sea' : 'Ground', river ? (y.iceM > 0.1 ? `frozen over, about ${thick(y.iceM)} of ice` : y.iceM > 0.01 ? 'ice along the banks' : 'open water') : sea ? `open water, its surface ${deg(winter.monthlyAt(place.latDeg, false, y.yr))} against ${deg(winter.monthlyAt(place.latDeg, false, -1, undefined, monthAt(y.yr)))} before` : y.tempC < 0 ? 'frozen' : 'not frozen'],
                ...(river ? [['Snow', y.snowM > 0.007 ? `about ${thick(y.snowM)} deep` : 'none lies']] : []),
                ['Rain and snow', `${share(r.share)} % of what used to fall here in a year`],
                ...(k === 'soot' ? [['Soot', `about ${Math.round(SOOT_GM2)} g on each square metre once all of it is down, if it fell evenly`]] : []),
                ['Plants', y.ferns > 0.15 ? 'ferns, drawn here; the fossils say they came first in many places' : y.light < 0.01 ? `no light to grow by for ${spellYr(y.yr)}` : y.tempC < 5 ? 'enough light to grow, and too cold' : 'enough light and warmth to grow'],
            ];
        },
        looking: compass(place.toCraterDeg),
    };
}
