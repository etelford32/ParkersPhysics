/**
 * chicxulub/later.js — STAND THERE, LATER: the same three places as witness.js,
 * from the second day to twelve years after. PURE — no DOM, no three.js.
 *
 * It hands the view from the ground (stage-ground.js, stand.js) an object of
 * the same shape witness.js makes for the first day, so one picture and one
 * set of controls serve both; what is new is under `years`.
 *
 *   COMPUTED (after.js)  how much sunlight gets through, and so how bright noon
 *     is; the yearly-mean temperature here, before and now; when the ground
 *     freezes and thaws; when noon first looks like dusk, and like a day.
 *   READ                 soot, 15,000 Tg if it all came down evenly: 29 g on
 *     each square metre (observations.js). Rain and snow 70–80 % less for at
 *     least six years (Morgan et al. 2022, read).
 *   INVENTED (`SCENE`, verified false)  how deep and how patchy the snow lies,
 *     how the leaves fall, when and how the green comes back, the lamp. The
 *     fossils say only that in many places ferns came first, and that more than half the plant
 *     species of the best-studied places did not come back.
 *   LEFT OUT             the seasons and the hours: it is always noon, with the
 *     Sun where it stands in spring and autumn, and every temperature is a
 *     yearly mean. Whether the river ran at all with so little rain.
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
/** Share of the soot that has come down by `yr` (the same fall-out that lets the light back in). */
export const sootDown = (yr) => (yr > 0 ? 1 - Math.exp(-yr / AF.LIFE_YR) : 0);
export const LESS_RAIN = Object.freeze({ lo: 70, hi: 80, years: 6, source: 'Morgan et al. 2022, Nat. Rev. Earth Environ. 3, 338', verified: true });
/** INVENTED or assumed: the lamp (candela, colour), and how fast the landscape follows the temperature and the light. */
export const SCENE = Object.freeze({
    lampCd: 22, lampK: 2300, lampOffLux: 1500, snowC: [1, -6], iceC: [-1.5, -5], browning: [0.02, 0.12], bare: [0.10, 0.75], ferns: [3.2, 9], fernsC: [2, 6], verified: false,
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
            brown: ramp(SCENE.browning[0], SCENE.browning[1], yr), bare: dead, ferns: ramp(SCENE.ferns[0], SCENE.ferns[1], yr) * ramp(SCENE.fernsC[0], SCENE.fernsC[1], T), soot: sootDown(yr), sootGm2: SOOT_GM2 * sootDown(yr), lamp: 1 - ramp(SCENE.lampOffLux * 0.02, SCENE.lampOffLux, lit) };
    }
    const at = (t) => {
        const y = scenery(yearOf(t)), L = y.light;
        return { t, sun: noon, sunShare: 1, veil: { light: L, tau: AF.TAU0 * Math.exp(-y.yr / AF.LIFE_YR), covered: 1 }, direct: clear.direct * L, sky: clear.sky * L, glow: 0, fire: 0, cloud: 0, cover: 0, view: null, lux: (clear.direct + clear.sky + STARS.lux) * L, clearLux: clear.direct + clear.sky + STARS.lux,
            shake: still, beads: { ...beads.at(t), kgM2S: 0, grainsM2S: 0, blockPerM: (1 - L) / 9000 }, blast: { overpressurePa: 0, windMs: 1.5 }, water: { m: 0, rateMs: 0, startS: -1e9, peakS: -1e9 + 1, topM: 0 }, fireball: noFire, heat: { loWm2: 0, hiWm2: 0, midWm2: 0 }, years: y,
            sound: { rumble: 0, beads: 0, blast: 0, wind: 0.16 + 0.10 * y.snow, water: place.scene === 'plateau' ? 0 : 0.10 * (1 - y.ice) } };
    };
    // ── events ──
    const ev = [], add = (yr, id, label, title, text, basis) => { if (yr != null && Number.isFinite(yr) && yr * YEAR >= SPAN.fromS && yr * YEAR <= SPAN.toS) ev.push({ t: yr * YEAR, id, label, title, text, basis }); };
    const river = place.scene === 'river', sea = place.scene === 'shore', T = AF.track(), Tw = temp(7 * DAY / YEAR), dusk = when((y) => noonLux(y) > 1), frozen = when((y) => temp(y) < (river ? SCENE.iceC[1] : 0)), low = (() => { let b = 0; for (let y = 0.5; y < 4; y += 0.01) if (!b || temp(y) < temp(b)) b = y; return b; })(), thaw = temp(low) < 0 ? when((y) => y > low && temp(y) > 0, low, 12, 2000) : null;
    add(SPAN.fromS / YEAR, 'lamp', 'day two', 'The second day', `The Sun is ${Math.round(noon.altDeg)}° up. You cannot tell. The dust has closed over the whole planet and no light at all comes through. The lamp is ours; nobody was there to carry one. ${beads.depthMm >= 1 ? `The glass that fell on the first day lies ${Math.round(beads.depthMm)} mm deep.` : ''}`, 'computed; the lamp is invented');
    add(7 * DAY / YEAR, 'week', 'a week', 'A week without a Sun', `Land has little heat of its own. Already it is ${Math.round(before - Tw)} °C colder: ${deg(Tw)} where the year used to average ${deg(before)}. ${sea ? 'The sea still gives back some of its warmth here.' : 'The leaves are still on the trees. They have had no light for seven days.'}`, 'computed');
    if (frozen != null && Math.abs(frozen - 7 / 365) > 0.01) add(frozen, 'freeze', river ? 'river freezes' : 'ground freezes', river ? 'The river freezes' : 'The ground freezes', `${spellYr(frozen).replace(/^\w/, (c) => c.toUpperCase())} in, ${river ? `it is ${deg(temp(frozen))}, leaving the season out: the ice will hold you` : 'it is below zero, leaving the season out'}${place.latDeg < 30 ? ', in what were the tropics' : ''}. What falls is thin dry snow and soot together. The published models have ${LESS_RAIN.lo} to ${LESS_RAIN.hi} % less rain and snow for at least ${LESS_RAIN.years} years.`, 'computed; the snow is drawn');
    add(1, 'year', 'a year', 'A year in the dark', `Twelve months, and not one of them had a day. It is ${deg(temp(1))}, ${Math.round(before - temp(1))} °C below the old average. Nine tenths of the soot has come down: about ${Math.round(SOOT_GM2 * sootDown(1))} grams on every square metre, and the ${temp(1) < 0 ? 'snow' : 'ground'} is grey with it. Nothing has grown.`, 'computed');
    add(dusk, 'glimmer', 'first glimmer', 'Something grey at noon', `After ${spellYr(dusk)} the sky at midday is as bright as deep twilight. It is one part in ${round2(1 / AF.clearing(dusk))} of what the Sun gives, and the first light since the day it happened.`, 'computed');
    add(T.lightYr, 'light', 'enough to grow', 'Enough light for a leaf', `Two years. One hundredth of normal sunlight reaches the ground. To the eye that is ${luxWords(noonLux(T.lightYr) * 1.001)}; to a plant it is the least it can live on. It is also the coldest time here: ${deg(temp(low))}.`, 'published darkness; computed cold');
    add(T.halfLightYr + 0.25, 'sun', 'the Sun', 'The Sun again', `You can see where it is. The sky is still brown with what has not come down, but ${Math.round(100 * AF.clearing(T.halfLightYr + 0.25))} % of the light gets through, and the land warms at once: ${deg(temp(T.halfLightYr + 0.25))}.`, 'computed');
    if (thaw != null && thaw > T.halfLightYr + 0.4) add(thaw, 'thaw', river ? 'ice goes out' : 'thaw', river ? 'The ice goes out' : 'The ground thaws', `The yearly average is above zero again, ${spellYr(thaw)} after the impact. The trees that were standing are dead wood. Whatever comes now comes from seeds, spores and roots that lay in the ground through all of it.`, 'computed; the landscape is invented');
    add(6.5, 'six', 'six years', 'Six and a half years', `${deg(temp(6.5))}: still ${Math.round(before - temp(6.5))} °C short. The sea was stirred cold to a depth of hundreds of metres, and it keeps the land back.`, 'computed');
    add(11, 'green', 'eleven years', 'Eleven years', `${before - temp(11) < 1.5 ? 'Nearly as warm as before' : `Within ${Math.round(before - temp(11))} °C of before`}: ${deg(temp(11))}. The ferns here are drawn; when they came, and how thickly, is not known to the year. The fossils say that in many places ferns were the first plants back. About three in four species are gone for good.`, 'computed warmth; invented green');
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
                ['Soot come down', `about ${Math.round(y.sootGm2)} g on each square metre, ${Math.round(100 * y.soot)} % of all of it, if it fell evenly`],
                ['Plants', y.ferns > 0.15 ? 'ferns, drawn here; the fossils say they came first in many places' : y.light < 0.01 ? `no light to grow by for ${spellYr(y.yr)}` : 'enough light to grow, in ground that is still too cold'],
            ];
        },
        looking: compass(place.toCraterDeg),
    };
}
