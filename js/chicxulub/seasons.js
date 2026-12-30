/**
 * chicxulub/seasons.js — THE TIME OF YEAR: what month it is so many years after the impact, and where the Sun stands at noon.
 * PURE — no DOM, no three.js, no ambient time.
 *
 *   READ      the impact came in the northern spring (the growth lines in the bones of fossil fish at Tanis: observations.js).
 *   ASSUMED   which day of it: about 20 April, the Sun 30° past the equinox. The same choice the asteroid's path was worked back with.
 *   LEFT OUT  the year is a circle (no ellipse, which today moves these dates by up to two days), with today's tilt and today's months. Days were
 *             a little shorter, so there were some 372 of them in a year: "month" here is a twelfth of the year.
 */
const RAD = Math.PI / 180;
/** The Sun's longitude at the impact (0° the March equinox, 90° the June solstice), and the tilt. `verified` false: spring is known, the day is not. */
export const SEASON = Object.freeze({ sunLonDeg: 30, obliquityDeg: 23.44, verified: false });
/** Where on the calendar the March equinox falls: 20.5 March, in months from the start of January. */
const EQUINOX = 79.5 / 365 * 12;
export const MONTH_NAMES = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
const turn = (x, n) => ((x % n) + n) % n;
/** The Sun's longitude, degrees, `yr` years after the impact. */
export const sunLon = (yr) => turn(SEASON.sunLonDeg + 360 * yr, 360);
/** Months since the start of January (0–12), `yr` years after the impact. */
export const monthAt = (yr) => turn(EQUINOX + SEASON.sunLonDeg / 30 + 12 * yr, 12);
export const monthName = (yr) => MONTH_NAMES[Math.floor(monthAt(yr)) % 12];
/** How far north the Sun stands overhead, degrees. */
export const declination = (yr) => Math.asin(Math.sin(SEASON.obliquityDeg * RAD) * Math.sin(sunLon(yr) * RAD)) / RAD;
/** The noon Sun at a latitude: height above the horizon (below 0 it does not rise), and which way. */
export function noonSun(latDeg, yr) { const d = declination(yr); return { altDeg: 90 - Math.abs(latDeg - d), azDeg: latDeg >= d ? 180 : 0 }; }
/** The time of year in words for one side of the equator. */
export function seasonName(latDeg, yr) { const l = turn(sunLon(yr) + (latDeg < 0 ? 180 : 0), 360); return ['spring', 'summer', 'autumn', 'winter'][Math.floor(l / 90)]; }
/** The next time after `yr` that the calendar reads `month` (0–12, middle of July = 6.5), in years after the impact. */
export const nextMonth = (month, yr = 0) => { const w = turn(month - monthAt(yr), 12) / 12; return yr + (w < 1e-9 ? 1 : w); };
