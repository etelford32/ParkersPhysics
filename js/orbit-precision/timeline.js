// THE LAB'S TIMELINE EVENTS. PURE: no DOM, no fetch.
//
// Finds the Moon's phases, perigees, apogees and eclipses in a run of
// integrated geocentric states, so the time sliders can mark them and jump to
// them. Every event is a root or a minimum of the SAME states the page draws,
// interpolated between samples with the cubic Hermite polynomial through each
// pair's positions and velocities (the display interpolation; at the lab's
// 1.5–6 h spacing it is good to metres, i.e. well under a second of timing),
// and refined by bisection to 0.1 s.
//
// Definitions, each a convention the gate pins:
//  · Phases are the APPARENT geocentric ecliptic longitude of the Moon minus
//    the Sun's reaching 0° (new), 90° (first quarter), 180° (full), 270° (last
//    quarter) — the almanac definition. "Apparent" here is light time with the
//    geocentric relative velocity (r − v·r/c), which for the Sun is the 20.5″
//    of annual aberration and moves a phase by ~40 s; nutation is common to
//    both longitudes and cancels in the difference. The longitudes are taken
//    on the J2000 ecliptic: precession turns both the same way, and the
//    ecliptic's own slow tilt moves the difference by far less than a second.
//    The minimum of the Sun–Moon angle is NOT new moon (it can be an hour off
//    when the Moon is far from the ecliptic) — that is the gate's control.
//  · Perigee and apogee are zeros of the radial velocity r·v.
//  · Greatest eclipse is the minimum of the Moon's angular distance from the
//    axis of Earth's shadow (lunar) or of the Moon's shadow axis from Earth's
//    centre (solar), searched within ±6 h of each full or new moon; the type is
//    live.js eclipse() at that instant (classical shadows, no 2 % enlargement).
//  · EARTH'S ORBIT (2026-12-12): perihelion and aphelion are zeros of the
//    radial velocity of Earth's CENTRE about the Sun (the Sun-minus-Earth state
//    the samples carry; r·v is the same for its negative). That is the
//    almanac's convention, and it is not the Earth–Moon barycentre's: the
//    monthly wobble moves the centre's perihelion by up to ~1.5 days.
//    Equinoxes and solstices are the Sun's APPARENT geocentric longitude OF
//    DATE reaching 0°, 90°, 180°, 270°: light time with the relative velocity
//    (the aberration), then IAU 1976 precession to the mean equator of date
//    (forces.js precessionMatrix, the one the force model uses), the mean
//    obliquity of date, and sun-precise.js's 4-term nutation in longitude
//    (good to ~0.5″, ~12 s of time). Without precession the season moves by
//    ~9 h by 2026 — the gate's control. Needs opts.jd0, the TDB Julian day at
//    t = 0.
//
// Times are whatever the samples carry (seconds), so the bench (TDB seconds
// from its epoch) and live mode (TDB seconds from the window start) share it.
import { eclipse } from './live.js';
import { precessionMatrix } from './forces.js';
import { nutation } from '../sun-precise.js';

export const C_LIGHT = 299792458;
export const OBLIQUITY_J2000 = 84381.406 * Math.PI / 648000;   // IAU 2006
const TAU = 2 * Math.PI;
const wrap = a => a - TAU * Math.floor((a + Math.PI) / TAU);   // → [−π, π)

/** Position and velocity at fraction u of a step of h seconds (cubic Hermite). */
export function hermite6(a, b, u, h) {
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const d00 = (6 * u2 - 6 * u) / h, d10 = 3 * u2 - 4 * u + 1, d01 = (-6 * u2 + 6 * u) / h, d11 = 3 * u2 - 2 * u;
    const out = new Array(6);
    for (let k = 0; k < 3; k++) {
        out[k] = h00 * a[k] + h10 * h * a[k + 3] + h01 * b[k] + h11 * h * b[k + 3];
        out[k + 3] = d00 * a[k] + d10 * a[k + 3] + d01 * b[k] + d11 * b[k + 3];
    }
    return out;
}

/** The interpolated state at time t, or null outside the samples. */
export function stateAt(samples, t, interp = hermite6) {
    const n = samples.length;
    if (!n || t < samples[0].t || t > samples[n - 1].t) return null;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (samples[mid].t <= t) lo = mid; else hi = mid; }
    const a = samples[lo], b = samples[hi] ?? a, h = b.t - a.t;
    if (!(h > 0)) return { t, moon: a.moon, sun: a.sun };
    const u = (t - a.t) / h;
    return { t, moon: interp(a.moon, b.moon, u, h), sun: interp(a.sun, b.sun, u, h) };
}

/** Light time with the relative velocity: the apparent geocentric direction. */
export function apparent(v6) {
    const tau = Math.hypot(v6[0], v6[1], v6[2]) / C_LIGHT;
    return [v6[0] - v6[3] * tau, v6[1] - v6[4] * tau, v6[2] - v6[5] * tau];
}
/** Longitude on the J2000 ecliptic of an ICRF/J2000 equatorial vector. */
export function eclipticLongitude(v) {
    const c = Math.cos(OBLIQUITY_J2000), s = Math.sin(OBLIQUITY_J2000);
    return Math.atan2(v[1] * c + v[2] * s, v[0]);
}
/** Moon minus Sun apparent ecliptic longitude, wrapped to [−π, π). */
export function phaseLongitude(st, opts = {}) {
    const m = opts.geometric ? st.moon : apparent(st.moon), s = opts.geometric ? st.sun : apparent(st.sun);
    return wrap(eclipticLongitude(m) - eclipticLongitude(s));
}
/** The Sun–Moon angle seen from Earth (only as the gate's negative control). */
export function elongation(st) {
    const m = st.moon, s = st.sun, d = m[0] * s[0] + m[1] * s[1] + m[2] * s[2];
    return Math.atan2(Math.hypot(m[1] * s[2] - m[2] * s[1], m[2] * s[0] - m[0] * s[2], m[0] * s[1] - m[1] * s[0]), d);
}

export const PHASES = [
    { kind: 'new', angle: 0, label: 'New Moon' },
    { kind: 'first', angle: Math.PI / 2, label: 'First quarter' },
    { kind: 'full', angle: Math.PI, label: 'Full Moon' },
    { kind: 'last', angle: -Math.PI / 2, label: 'Last quarter' },
];
export const KINDS = ['new', 'first', 'full', 'last', 'perigee', 'apogee', 'solar-eclipse', 'lunar-eclipse'];
export const SEASONS = [
    { kind: 'march-equinox', angle: 0, label: 'March equinox' },
    { kind: 'june-solstice', angle: Math.PI / 2, label: 'June solstice' },
    { kind: 'september-equinox', angle: Math.PI, label: 'September equinox' },
    { kind: 'december-solstice', angle: -Math.PI / 2, label: 'December solstice' },
];
export const EARTH_KINDS = ['perihelion', 'aphelion', ...SEASONS.map(s => s.kind)];

/**
 * The Sun's apparent geocentric ecliptic longitude of date (rad, [−π, π)) for a
 * Sun-minus-Earth J2000 state at TDB Julian day jd. opts.precess === false
 * (the gate's control) skips precession and nutation (J2000 ecliptic).
 */
export function solarLongitudeOfDate(sun, jd, opts = {}) {
    const v = opts.geometric ? sun : apparent(sun);
    if (opts.precess === false) return eclipticLongitude(v);
    const P = precessionMatrix(jd);
    const d = [0, 1, 2].map(i => P[i][0] * v[0] + P[i][1] * v[1] + P[i][2] * v[2]);
    const n = nutation((jd - 2451545) / 36525);
    const c = Math.cos(n.eps0), s = Math.sin(n.eps0);
    return wrap(Math.atan2(d[1] * c + d[2] * s, d[0]) + n.dPsi);
}

function bisect(f, a, b, fa, tol) {
    for (let i = 0; i < 80 && b - a > tol; i++) {
        const m = (a + b) / 2, fm = f(m);
        if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m;
    }
    return (a + b) / 2;
}
function golden(f, a, b, tol) {
    const g = (Math.sqrt(5) - 1) / 2;
    let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
    for (let i = 0; i < 120 && b - a > tol; i++) {
        if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
        else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
    }
    return (a + b) / 2;
}

/**
 * Events in [samples[0].t, samples[last].t], sorted by time.
 * opts.kinds — which to find (default all); opts.tol — seconds (default 0.1);
 * opts.interp / opts.geometric — the gate's controls.
 */
export function findEvents(samples, opts = {}) {
    const kinds = new Set(opts.kinds ?? KINDS), tol = opts.tol ?? 0.1, interp = opts.interp ?? hermite6;
    const at = t => stateAt(samples, t, interp), out = [];
    const n = samples.length;
    if (n < 2) return out;
    const t0 = samples[0].t, t1 = samples[n - 1].t;
    const D = samples.map(s => phaseLongitude(s, opts));
    const syzygies = [];
    for (const p of PHASES) {
        const want = kinds.has(p.kind) || (p.kind === 'new' && kinds.has('solar-eclipse')) || (p.kind === 'full' && kinds.has('lunar-eclipse'));
        if (!want) continue;
        const g = t => wrap(phaseLongitude(at(t), opts) - p.angle);
        for (let i = 0; i < n - 1; i++) {
            const a = wrap(D[i] - p.angle), b = wrap(D[i + 1] - p.angle);
            // The Moon gains on the Sun, so g rises through zero; a jump of
            // more than a right angle is the wrap at ±π, not a root.
            if (!(a < 0 && b >= 0 && b - a < Math.PI / 2)) continue;
            const t = a === 0 ? samples[i].t : bisect(g, samples[i].t, samples[i + 1].t, a, tol);
            if (kinds.has(p.kind)) out.push({ kind: p.kind, t, label: p.label });
            if (p.kind === 'new' || p.kind === 'full') syzygies.push({ kind: p.kind, t });
        }
    }
    if (kinds.has('perigee') || kinds.has('apogee')) {
        const rdot = s => s.moon[0] * s.moon[3] + s.moon[1] * s.moon[4] + s.moon[2] * s.moon[5];
        const f = t => rdot(at(t));
        for (let i = 0; i < n - 1; i++) {
            const a = rdot(samples[i]), b = rdot(samples[i + 1]);
            if ((a < 0) === (b < 0) || a === 0) continue;
            const kind = a < 0 ? 'perigee' : 'apogee';
            if (!kinds.has(kind)) continue;
            const t = bisect(f, samples[i].t, samples[i + 1].t, a, tol), s = at(t);
            out.push({ kind, t, label: kind === 'perigee' ? 'Perigee' : 'Apogee', distanceM: Math.hypot(s.moon[0], s.moon[1], s.moon[2]) });
        }
    }
    if (kinds.has('perihelion') || kinds.has('aphelion')) {
        const rdot = s => s.sun[0] * s.sun[3] + s.sun[1] * s.sun[4] + s.sun[2] * s.sun[5];
        const f = t => rdot(at(t));
        for (let i = 0; i < n - 1; i++) {
            const a = rdot(samples[i]), b = rdot(samples[i + 1]);
            if ((a < 0) === (b < 0) || a === 0) continue;
            const kind = a < 0 ? 'perihelion' : 'aphelion';
            if (!kinds.has(kind)) continue;
            const t = bisect(f, samples[i].t, samples[i + 1].t, a, tol), s = at(t);
            out.push({ kind, t, label: kind === 'perihelion' ? 'Perihelion' : 'Aphelion', distanceM: Math.hypot(s.sun[0], s.sun[1], s.sun[2]) });
        }
    }
    const seasons = SEASONS.filter(p => kinds.has(p.kind));
    if (seasons.length) {
        if (!Number.isFinite(opts.jd0)) throw new Error('Seasons need opts.jd0.');
        const lam = (s, t) => solarLongitudeOfDate(s.sun, opts.jd0 + t / 86400, opts);
        const L = samples.map(s => lam(s, s.t));
        for (const p of seasons) {
            const g = t => wrap(lam(at(t), t) - p.angle);
            for (let i = 0; i < n - 1; i++) {
                const a = wrap(L[i] - p.angle), b = wrap(L[i + 1] - p.angle);
                if (!(a < 0 && b >= 0 && b - a < Math.PI / 2)) continue;
                out.push({ kind: p.kind, t: a === 0 ? samples[i].t : bisect(g, samples[i].t, samples[i + 1].t, a, tol), label: p.label });
            }
        }
    }
    for (const z of syzygies) {
        const lunar = z.kind === 'full';
        if (!kinds.has(lunar ? 'lunar-eclipse' : 'solar-eclipse')) continue;
        const a = Math.max(t0, z.t - 6 * 3600), b = Math.min(t1, z.t + 6 * 3600);
        const geo = t => { const s = at(t); return eclipse(apparent(s.moon), apparent(s.sun)); };
        const f = lunar ? t => geo(t).shadowSepRad : t => { const e = geo(t); return Number.isFinite(e.axisM) ? e.axisM : 1e12; };
        const t = golden(f, a, b, tol), e = geo(t), type = lunar ? e.lunar : e.solar;
        if (!type) continue;
        const name = type[0].toUpperCase() + type.slice(1) + (lunar ? ' lunar eclipse' : ' solar eclipse');
        out.push({ kind: lunar ? 'lunar-eclipse' : 'solar-eclipse', t, type, label: name });
    }
    return out.sort((x, y) => x.t - y.t);
}

/** Which events the slider shows for a span: everything for a month, the main phases for a year, eclipses only for a decade. */
export function kindsForSpan(days, body = 'moon') {
    if (body === 'earth') return days <= 400 ? [...EARTH_KINDS, 'solar-eclipse', 'lunar-eclipse'] : ['perihelion', 'aphelion', ...EARTH_KINDS.slice(2)];
    if (days <= 62) return KINDS;
    if (days <= 400) return ['new', 'full', 'solar-eclipse', 'lunar-eclipse'];
    return ['solar-eclipse', 'lunar-eclipse'];
}

/** The event nearest t within tol seconds, eclipses first, or null. */
export function eventNear(events, t, tol) {
    let best = null;
    for (const e of events) {
        const d = Math.abs(e.t - t);
        if (d > tol) continue;
        const rank = e.kind.endsWith('eclipse') ? 0 : EARTH_KINDS.includes(e.kind) ? 1 : 2;
        if (!best || rank < best.rank || (rank === best.rank && d < best.d)) best = { e, d, rank };
    }
    return best?.e ?? null;
}
/** The next (dir +1) or previous (dir −1) event strictly beyond t (by more than eps seconds). */
export function stepEvent(events, t, dir, eps = 1) {
    if (dir > 0) return events.find(e => e.t > t + eps) ?? null;
    for (let i = events.length - 1; i >= 0; i--) if (events[i].t < t - eps) return events[i];
    return null;
}
