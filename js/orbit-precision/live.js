// THE LAB'S 'NOW' MODE. PURE: no DOM, no fetch.
//
// live.f64 holds DE440's barycentric states of the eleven bodies once a week
// (scripts/bake-orbit-ladder.py). The page seeds the full force model from the
// latest row at or before the instant it wants and integrates the rest of the
// way — at most a week, where the measured model gap from the 2024 benchmark is
// a few centimetres. Nothing here fetches a live feed: the 'live' part is the
// clock. Outside the table's range the mode refuses rather than extrapolating.
import { makeModel, propagate, precessionMatrix, FULL_MODEL } from './forces.js';
import { moonGeocentric } from '../horizons.js';

const DAY = 86400;
export const ROW = 66;

export function decodeLive(buffer, meta) {
    const view = new DataView(buffer), { rows } = meta.live;
    if (view.byteLength !== rows * ROW * 8) throw new Error('Incomplete live table.');
    const out = new Float64Array(rows * ROW);
    for (let i = 0; i < out.length; i++) out[i] = view.getFloat64(8 * i, true);
    if (!out.every(Number.isFinite)) throw new Error('Invalid live table.');
    return out;
}

// UTC → TDB. TT − UTC = 32.184 s + 37 leap seconds (in force since 2017-01-01;
// a future leap second would make this one second short, which moves the Moon
// about one kilometre — the page says which offset it used). TDB − TT is the
// 1.657 ms annual term.
export const TT_MINUS_UTC = 69.184;
export function utcMsToJd(ms) { return ms / 864e5 + 2440587.5; }
export function tdbFromUtcMs(ms) {
    const jdTt = utcMsToJd(ms) + TT_MINUS_UTC / DAY;
    const g = (357.53 + 0.98560028 * (jdTt - 2451545)) * Math.PI / 180;
    return jdTt + (0.001657 * Math.sin(g)) / DAY;
}

export function liveRange(meta) {
    const { jd0, stepDays, rows } = meta.live;
    return { first: jd0, last: jd0 + (rows - 1) * stepDays, stepDays };
}

/**
 * A propagator that holds the full model's state and walks it to any TDB
 * instant inside the table. Each call integrates from wherever it is now, so a
 * clock ticking forward costs a step or two per frame. A jump of more than a
 * week re-seeds from DE440 instead of integrating the whole way.
 */
export function createLive(ladder, table, opts = {}) {
    const { first, last, stepDays } = liveRange(ladder);
    let model = null, y = null, t = 0, seedRow = -1, h = 3600;
    function seed(row) {
        const jd = first + row * stepDays;
        model = makeModel(ladder, FULL_MODEL, jd, opts);
        y = Float64Array.from(table.subarray(row * ROW, (row + 1) * ROW));
        t = 0; seedRow = row; h = 3600;
    }
    return {
        range: { first, last },
        advanceTo(jdTdb) {
            if (!(jdTdb >= first && jdTdb <= last)) return null;
            const row = Math.min(Math.floor((jdTdb - first) / stepDays), Math.max(0, (last - first) / stepDays - 1));
            const target = (jdTdb - (first + row * stepDays)) * DAY;
            if (row !== seedRow || Math.abs(target - t) > stepDays * DAY) seed(row);
            if (target !== t) { h = propagate(model, t, y, target - t, 1e-13, Math.sign(target - t) * Math.abs(h)); t = target; }
            return this.state(jdTdb);
        },
        state(jdTdb) {
            return {
                jdTdb, seedJd: first + seedRow * stepDays, integratedS: t,
                moon: [y[12] - y[6], y[13] - y[7], y[14] - y[8], y[15] - y[9], y[16] - y[10], y[17] - y[11]],
                sun: [y[0] - y[6], y[1] - y[7], y[2] - y[8], y[3] - y[9], y[4] - y[10], y[5] - y[11]],
                // Barycentric Sun, Earth, Moon 6-states (observe.js solves light time in this frame).
                bary: Array.from(y.subarray(0, 18)),
            };
        },
        /**
         * Seed at table row `row` and integrate EXACTLY one table step: the state
         * to compare with reference(row + 1). (advanceTo() at the boundary would
         * re-seed from the next row, and stopping 1e-9 day short — what the check
         * did until 2026-12-12 — leaves 86 µs of motion: 8.8 cm for the Moon at
         * 1 km/s, 2.6 m for Earth at 30 km/s, which was most of the "gap" it read.)
         */
        endOfStep(row) {
            seed(row);
            h = propagate(model, 0, y, stepDays * DAY, 1e-13, h);
            t = stepDays * DAY;
            return this.state(first + (row + 1) * stepDays);
        },
        /** DE440's own Sun minus Earth at table row `row` (Earth's orbit, for checks). */
        referenceSun(row) {
            const r = table.subarray(row * ROW, (row + 1) * ROW);
            return [r[0] - r[6], r[1] - r[7], r[2] - r[8], r[3] - r[9], r[4] - r[10], r[5] - r[11]];
        },
        /** DE440's own geocentric Moon at table row `row` (for checks). */
        reference(row) {
            const r = table.subarray(row * ROW, (row + 1) * ROW);
            return [r[12] - r[6], r[13] - r[7], r[14] - r[8], r[15] - r[9], r[16] - r[10], r[17] - r[11]];
        },
    };
}

// The site's quick lunar formula (js/horizons.js, Meeus ch. 47 top terms),
// moved into the same J2000 equatorial axes: ecliptic of date → equator of
// date (mean obliquity) → J2000 through the transpose of the precession matrix.
export function meeusMoonJ2000(jdTdb) {
    const m = moonGeocentric(jdTdb), r = m.dist_km * 1000;
    const T = (jdTdb - 2451545) / 36525;
    const eps = (84381.448 - 46.8150 * T - 0.00059 * T * T + 0.001813 * T ** 3) * Math.PI / 648000;
    const cb = Math.cos(m.lat_rad);
    const xe = r * cb * Math.cos(m.lon_rad), ye = r * cb * Math.sin(m.lon_rad), ze = r * Math.sin(m.lat_rad);
    const date = [xe, ye * Math.cos(eps) - ze * Math.sin(eps), ye * Math.sin(eps) + ze * Math.cos(eps)];
    const P = precessionMatrix(jdTdb);
    return [0, 1, 2].map(k => P[0][k] * date[0] + P[1][k] * date[1] + P[2][k] * date[2]);
}

// ─── Readouts, from geocentric J2000 vectors ───

export function phase(moon, sun) {
    const dot = moon[0] * sun[0] + moon[1] * sun[1] + moon[2] * sun[2];
    const rm = Math.hypot(moon[0], moon[1], moon[2]), rs = Math.hypot(sun[0], sun[1], sun[2]);
    const elongation = Math.acos(Math.max(-1, Math.min(1, dot / (rm * rs))));
    // Phase angle at the Moon, Sun–Moon–Earth.
    const sm = [sun[0] - moon[0], sun[1] - moon[1], sun[2] - moon[2]];
    const cosI = -(sm[0] * moon[0] + sm[1] * moon[1] + sm[2] * moon[2]) / (Math.hypot(...sm) * rm);
    const illuminated = (1 + cosI) / 2;
    // Waxing when the Moon is east of the Sun: (sun × moon) points to the north pole of the ecliptic-ish equator.
    const cz = sun[0] * moon[1] - sun[1] * moon[0];
    return { elongation, illuminated, waxing: cz > 0 };
}

export function raDec(v) {
    const r = Math.hypot(v[0], v[1], v[2]);
    let ra = Math.atan2(v[1], v[0]);
    if (ra < 0) ra += 2 * Math.PI;
    return { ra, dec: Math.asin(v[2] / r), r };
}

/** The point on Earth with the body overhead, from a J2000 vector, GMST and TDB. */
export function subPoint(v, gmst, jdTdb) {
    const P = precessionMatrix(jdTdb);
    const d = P.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
    const r = Math.hypot(...d);
    let lon = Math.atan2(d[1], d[0]) - gmst;
    lon = ((lon + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return { lat: Math.asin(d[2] / r), lon };
}

// ── Eclipses, from the integrated geometry ────────────────────────────────────
// Lunar: the Moon's disc against Earth's shadow at the Moon's distance, in the
// classical parallax form (Meeus ch. 54): umbra radius π☾ + π☉ − s☉, penumbra
// π☾ + π☉ + s☉. The ~2 % atmospheric enlargement of the real shadow is NOT
// applied, so contacts read a minute or two early/late at the edges.
// Solar: whether the Moon's penumbra (any eclipse) or umbra/antumbra (central:
// total or annular) reaches Earth's sphere, from the shadow axis's closest
// approach to Earth's centre.
const R_EQ = 6378137, R_SUN_M = 695700e3, R_MOON_M = 1737400;
const asinC = x => Math.asin(Math.max(-1, Math.min(1, x)));
export function eclipse(moon, sun) {
    const rm = Math.hypot(...moon), rs = Math.hypot(...sun);
    const piM = asinC(R_EQ / rm), piS = asinC(R_EQ / rs), sS = asinC(R_SUN_M / rs), sM = asinC(R_MOON_M / rm);
    const anti = sun.map(x => -x / rs);
    const th = Math.atan2(Math.hypot(
        moon[1] * anti[2] - moon[2] * anti[1], moon[2] * anti[0] - moon[0] * anti[2], moon[0] * anti[1] - moon[1] * anti[0]),
        moon[0] * anti[0] + moon[1] * anti[1] + moon[2] * anti[2]);
    const umbra = piM + piS - sS, pen = piM + piS + sS;
    const lunar = th < umbra - sM ? 'total' : th < umbra + sM ? 'partial' : th < pen + sM ? 'penumbral' : null;
    // Solar: the axis from the Moon away from the Sun.
    const ms = moon.map((x, i) => x - sun[i]), D = Math.hypot(...ms), ax = ms.map(x => x / D);
    const t = -(moon[0] * ax[0] + moon[1] * ax[1] + moon[2] * ax[2]);
    let solar = null, axisM = Infinity;
    if (t > 0) {
        const dist = axisM = Math.hypot(moon[0] + t * ax[0], moon[1] + t * ax[1], moon[2] + t * ax[2]);
        const rPen = R_MOON_M + t * (R_SUN_M + R_MOON_M) / D;
        const rUmb = R_MOON_M - t * (R_SUN_M - R_MOON_M) / D;     // < 0 beyond the umbra's tip: antumbra
        if (dist < R_EQ + Math.abs(rUmb)) solar = rUmb > 0 ? 'total' : 'annular';
        else if (dist < R_EQ + rPen) solar = 'partial';
    }
    // axisM: how far the Moon's shadow axis passes from Earth's centre (∞ when it
    // points away); its minimum is greatest solar eclipse, as th's is lunar.
    return { lunar, solar, shadowSepRad: th, umbraRad: umbra, penumbraRad: pen, axisM };
}
