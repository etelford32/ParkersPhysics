/**
 * chicxulub/later.js — STAND THERE, LATER: the same three places as witness.js,
 * from the second day to twelve years after. PURE — no DOM, no three.js.
 *
 * It hands the view from the ground (stage-ground.js, stand.js) an object of
 * the same shape witness.js makes for the first day, so one picture and one
 * set of controls serve both; what is new is under `years`.
 *
 *   READ (after.js, from the output of the published soot run)  how much sunlight
 *     gets through, and so how bright noon is; the yearly-mean temperature at
 *     this latitude, before and now, and so when it freezes, is coldest and
 *     thaws; for the two northern places also the run's own months (`MONTHS`).
 *   READ                 soot, 15,000 Tg if it all came down evenly: 29 g on
 *     each square metre (observations.js). Rain and snow 70–80 % less for at
 *     least six years (Morgan et al. 2022, read).
 *   INVENTED (`SCENE`, verified false)  how deep and how patchy the snow lies,
 *     how the leaves fall, when and how the green comes back, the lamp. The
 *     fossils say only that in many places ferns came first, and that more than half the plant
 *     species of the best-studied places did not come back.
 *   LEFT OUT             the seasons and the hours: it is always noon, with the
 *     Sun where it stands in spring and autumn, and every temperature is a
 *     yearly mean (the summer that did not come is told in words). Whether the river ran at all with so little rain.
 */
import * as AF from './after.js';
import { placeOf, blastAt, beadFall, standClock, luxWords, round2, compass, LUX_PER_UNIT, STARS } from './witness.js';
import { VOLATILES } from './observations.js';
import { sunTransmittance, skyIrradiance, EARTH_SKY } from '../earth-sky.js';

const RAD = Math.PI / 180, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), ramp = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
export const DAY = 86400, YEAR = AF.YEAR;
export const SPAN = Object.freeze({ fromS: 1.6 * DAY, toS: 12 * YEAR });
/** Soot on the ground once all of it is down, g/m², spread evenly over the planet. */
export const SOOT_GM2 = VOLATILES.sootTg.value * 1e12 / 5.101e14;
export const LESS_RAIN = Object.freeze({ lo: 70, hi: 80, years: 6, source: 'Morgan et al. 2022, Nat. Rev. Earth Environ. 3, 338', verified: true });
/** INVENTED or assumed: the lamp (candela, colour), and how fast the landscape follows the temperature and the light. */
export const SCENE = Object.freeze({
    lampCd: 22, lampK: 2300, lampOffLux: [1, 40], snowC: [2, -3], iceC: [0.5, -2], browning: [0.02, 0.12], bare: [0.10, 0.75], ferns: [5.6, 10.5], fernsC: [2, 6], verified: false,
});
/** Yearly-mean temperature at a place, °C: a shore is half land, half sea; the lava plateaus stand about 0.6 km up (assumed). */
export function placeTemp(place, yr) {
    if (place.scene === 'shore') return (AF.tempAt(place.latDeg, true, yr) + AF.tempAt(place.latDeg, false, yr)) / 2;
    return AF.tempAt(place.latDeg, true, yr, place.scene === 'plateau' ? 0.6 : 0.2);
}
/** The noon Sun of spring and autumn there. */
export function noonSun(place) { return { altDeg: 90 - Math.abs(place.latDeg), azDeg: place.latDeg >= 0 ? 180 : 0 }; }
/** Daylight at noon with a clear sky, lux: the Sun's beam and the sky's light. */
export function clearNoon(place) {
    const s = noonSun(place), mu = Math.sin(s.altDeg * RAD), y = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return { direct: mu * y(sunTransmittance([0, 0, EARTH_SKY.R + 0.002], [Math.cos(s.altDeg * RAD), 0, mu])) * LUX_PER_UNIT, sky: y(skyIrradiance(mu)) * LUX_PER_UNIT };
}
const deg = (x) => `${x < -0.5 ? '−' : ''}${Math.round(Math.abs(x))} °C`;
const spellYr = (yr) => (yr < 0.16 ? `${Math.round(yr * YEAR / DAY)} days` : yr < 1.95 ? `${Math.round(yr * 12)} months` : `${yr.toFixed(1).replace(/\.0$/, '')} years`);

/** One place through the years, in witness.js's shape. */
export function later(placeKey, { tl } = {}) {
    const place = placeOf(placeKey), noon = noonSun(place), clear = clearNoon(place), before = placeTemp(place, 0), blow = blastAt(tl.energyJ, place.rKm), beads = beadFall(place, 2 * tl.transientRadiusKm);
    const still = { velocityMs: 0, displacementM: 0, P: 0, S: 0, R: 0, waves: null }, noFire = { visible: false, share: 0, topDeg: 0, halfDeg: 0, heatWm2: 0, lux: 0, unit: 0, temperatureK: 1500, radiusKm: 1, opacity: 0 };
    const yearOf = (t) => t / YEAR, when = (test, a = SPAN.fromS / YEAR, b = SPAN.toS / YEAR, n = 1200) => { let lo = a; for (let i = 1; i <= n; i++) { const y = a * (b / a) ** (i / n); if (test(y)) { let hi = y; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; } return hi; } lo = y; } return null; };
    const noonLux = (yr) => (clear.direct + clear.sky) * AF.clearing(yr), temp = (yr) => placeTemp(place, yr);
    /** What the landscape has come to (0–1 each; drawn, see SCENE). */
    function scenery(yr) {
        const T = temp(yr), lit = noonLux(yr), dead = ramp(SCENE.bare[0], SCENE.bare[1], yr);
        return { yr, tempC: T, beforeC: before, light: AF.clearing(yr), noonLux: lit, snow: ramp(SCENE.snowC[0], SCENE.snowC[1], T) * ramp(0.004, 0.06, yr), ice: place.scene === 'river' ? ramp(SCENE.iceC[0], SCENE.iceC[1], T) : 0,
            brown: ramp(SCENE.browning[0], SCENE.browning[1], yr), bare: dead, ferns: ramp(SCENE.ferns[0], SCENE.ferns[1], yr) * ramp(SCENE.fernsC[0], SCENE.fernsC[1], T), soot: clamp(AF.lifted(yr), 0, 1), lamp: 1 - ramp(SCENE.lampOffLux[0], SCENE.lampOffLux[1], lit) };
    }
    const at = (t) => {
        const y = scenery(yearOf(t)), L = y.light;
        return { t, sun: noon, sunShare: 1, veil: { light: L, tau: -Math.log(Math.max(L, 1e-9)), covered: 1 }, direct: clear.direct * L, sky: clear.sky * L, glow: 0, fire: 0, cloud: 0, cover: 0, view: null, lux: (clear.direct + clear.sky + STARS.lux) * L, clearLux: clear.direct + clear.sky + STARS.lux,
            shake: still, beads: { ...beads.at(t), kgM2S: 0, grainsM2S: 0, blockPerM: (1 - L) / 9000 }, blast: { overpressurePa: 0, windMs: 1.5 }, water: { m: 0, rateMs: 0, startS: -1e9, peakS: -1e9 + 1, topM: 0 }, fireball: noFire, heat: { loWm2: 0, hiWm2: 0, midWm2: 0 }, years: y,
            sound: { rumble: 0, beads: 0, blast: 0, wind: 0.16 + 0.10 * y.snow, water: place.scene === 'plateau' ? 0 : 0.10 * (1 - y.ice) } };
    };
    // ── events ──
    const ev = [], add = (yr, id, label, title, text, basis) => { if (yr != null && Number.isFinite(yr) && yr * YEAR >= SPAN.fromS && yr * YEAR <= SPAN.toS) ev.push({ t: yr * YEAR, id, label, title, text, basis }); };
    const river = place.scene === 'river', sea = place.scene === 'shore', T = AF.track(), Tw = temp(7 * DAY / YEAR), dusk = when((y) => noonLux(y) > 1), months = AF.MONTHS[place.key], hot = months ? months.before.indexOf(Math.max(...months.before)) : null, name = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const low = (() => { let b = 0.5; for (let y = 0.5; y < 6; y += 0.01) if (temp(y) < temp(b)) b = y; return b; })(), limit = river ? SCENE.iceC[1] : 0, frozen = temp(low) < limit ? when((y) => temp(y) < limit) : null, thaw = temp(low) < 0 ? when((y) => y > low && temp(y) > 0, low, 12, 2000) : null, pct = (y) => { const x = 100 * AF.clearing(y); return x < 0.1 ? 'less than 0.1' : x < 9.5 ? x.toFixed(x < 1 ? 1 : 0) : String(Math.round(x)); };
    add(SPAN.fromS / YEAR, 'lamp', 'day two', 'The second day', `The Sun is ${Math.round(noon.altDeg)}° up. You cannot tell. The dust has closed over the whole planet and no light at all comes through. The lamp is ours; nobody was there to carry one. ${beads.depthMm >= 1 ? `The glass that fell on the first day lies ${Math.round(beads.depthMm)} mm deep.` : ''}`, 'computed; the lamp is invented');
    add(7 * DAY / YEAR, 'week', 'a week', 'A week without a Sun', `The cold comes more slowly than the dark. It is ${deg(Tw)}, ${Math.max(1, Math.round(before - Tw))} °C below what the year used to average. ${sea ? 'The sea is still giving back some of its warmth.' : 'The leaves are still on the trees. They have had no light for seven days.'}`, 'published run');
    add(frozen, 'freeze', river ? 'river freezes' : 'ground freezes', river ? 'The river freezes' : 'The ground freezes', `${spellYr(frozen ?? 0).replace(/^\w/, (c) => c.toUpperCase())} in, the average over the year is ${river ? `${deg(temp(frozen ?? 0))}, and there will be no summer to break the ice` : 'below zero'}${place.latDeg < 30 ? ', in what were the tropics' : ''}. What falls is thin dry snow and soot together. The published models have ${LESS_RAIN.lo} to ${LESS_RAIN.hi} % less rain and snow for at least ${LESS_RAIN.years} years.`, 'published run; the snow is drawn');
    if (months) add(0.33, 'summer', 'no summer', 'The summer that did not come', `It happened in spring, going by fossil fish, so this should be summer. In the published run the first ${name[hot]} at this latitude averages ${deg(months.run[hot])} on land. It used to average ${deg(months.before[hot])}. Without a Sun there are hardly any seasons.`, 'published run');
    add(dusk, 'glimmer', 'first glimmer', 'Something grey at noon', `After ${spellYr(dusk ?? 0)} the sky at midday is as bright as deep twilight: one part in ${round2(1 / AF.clearing(dusk ?? 1))} of what the Sun used to give, and the first light since the day it happened.`, 'published run');
    add(1, 'year', 'a year', 'A year in the dark', `Twelve months, and not one of them had a day. Noon is ${luxWords(noonLux(1))}. It is ${deg(temp(1))}, ${Math.round(before - temp(1))} °C below the old average${scenery(1).snow > 0.5 ? ', and the snow is grey with soot' : ''}. Nothing has grown.`, 'published run');
    add(T.lightYr, 'light', 'enough to grow', 'Enough light for a leaf', `${spellYr(T.lightYr).replace(/^\w/, (c) => c.toUpperCase())}. One hundredth of normal sunlight reaches the ground. To the eye that is ${luxWords(noonLux(T.lightYr) * 1.001)}; to a plant it is the least it can live on. It is ${deg(temp(T.lightYr))}.`, 'published run');
    add(low, 'coldest', 'coldest', 'The coldest time', `${deg(temp(low))}, ${Math.round(before - temp(low))} °C below the old average, ${spellYr(low)} after the impact. The light is coming back slowly: ${pct(low)} % of normal. It will not be half until ${spellYr(T.halfLightYr)} after the impact.`, 'published run');
    if (thaw != null) add(thaw, 'thaw', river ? 'ice goes out' : 'thaw', river ? 'The ice goes out' : 'The ground thaws', `The average over the year is above zero again, ${spellYr(thaw)} after the impact. The trees that were standing are dead wood. Whatever comes now comes from seeds, spores and roots that lay in the ground through all of it.`, 'published run; the landscape is invented');
    add(T.halfLightYr + 0.12, 'sun', 'the Sun', 'The Sun again', `You can see where it is. ${pct(T.halfLightYr + 0.12)} % of the light gets through a sky that is still brown, and in the run the last of the soot goes within half a year. It is ${deg(temp(T.halfLightYr + 0.12))}.`, 'published run');
    add(7, 'six', 'clear sky', 'A clear sky, and still cold', `Seven years. The light is all back. It is ${deg(temp(7))}, still ${Math.round(before - temp(7))} °C short: the sea was chilled to a great depth, and it keeps the land back.`, 'published run');
    add(11, 'green', 'eleven years', 'Eleven years', `${before - temp(11) < 1.5 ? 'Nearly as warm as before' : `Within ${Math.round(before - temp(11))} °C of before`}: ${deg(temp(11))}. The ferns here are drawn; when they came, and how thickly, is not known to the year. The fossils say that in many places ferns were the first plants back. About three in four species are gone for good.`, 'published run; invented green');
    ev.sort((a, b) => a.t - b.t);
    return {
        place, era: 'years', hour: 12, w: { arrivalS: 0, trainS: 0, displacementM: 1 }, pulse: { startS: 0, peakS: 0, endS: 0 }, beads, blast: { ...blow, arrivalS: 0, at: () => ({ overpressurePa: 0, windMs: 1.5 }) }, events: ev, at, scenery, cloud: { at: () => ({ tau: () => 0 }) }, beforeC: before, clear,
        startS: SPAN.fromS, endS: SPAN.toS, clock: standClock(ev, SPAN.toS, { startS: SPAN.fromS }), sun0: noon, sunUp: true, sunShare: (t) => AF.clearing(yearOf(t)),
        sample: (t) => scenery(yearOf(t)),
        /** The curves over the slider, each on its own scale 0–1. */
        curves: [['light at noon', 'light', (q) => clamp((Math.log10(Math.max(q.noonLux, 1e-3)) + 3) / 8.1, 0, 1)], ['temperature', 'temperature', (q) => clamp((q.tempC + 30) / 60, 0, 1)], ['snow and ice', 'frost', (q) => q.snow]],
        /** The numbers beside the picture. */
        rows(a) {
            const y = a.years, dark = y.noonLux < 0.0005;
            return [
                ['Light at noon', dark ? 'none at all' : `${luxWords(y.noonLux)} · ${y.noonLux >= 1 ? round2(y.noonLux) : y.noonLux.toPrecision(1)} lux · ${y.light < 0.001 ? 'less than 0.1' : y.light < 0.1 ? (100 * y.light).toFixed(1) : Math.round(100 * y.light)} % of normal`],
                ['Temperature', `${deg(y.tempC)} averaged over the year; before the impact, ${deg(y.beforeC)}`],
                [river ? 'River' : sea ? 'Sea' : 'Ground', river ? (y.ice > 0.9 ? 'frozen over' : y.ice > 0.1 ? 'ice along the banks' : 'open water') : sea ? `open water, its surface ${deg(AF.tempAt(place.latDeg, false, y.yr))} against ${deg(AF.tempAt(place.latDeg, false, 0))} before` : y.tempC < 0 ? 'frozen' : 'not frozen'],
                ...(months && y.yr < 3 ? [['That month', (() => { const m = Math.floor(y.yr * 12), k = m % 12; return `in the run, ${name[k]} of year ${1 + Math.floor(m / 12)} averages ${deg(months.run[m])} on land here; before, ${deg(months.before[k])}`; })()]] : []),
                ['Soot', `about ${Math.round(SOOT_GM2)} g on each square metre once all of it is down, if it fell evenly`],
                ['Plants', y.ferns > 0.15 ? 'ferns, drawn here; the fossils say they came first in many places' : y.light < 0.01 ? `no light to grow by for ${spellYr(y.yr)}` : 'enough light to grow, in ground that is still too cold'],
            ];
        },
        looking: compass(place.toCraterDeg),
    };
}
