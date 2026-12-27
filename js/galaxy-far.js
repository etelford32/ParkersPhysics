/**
 * galaxy-far.js — the far end of the galaxy map (galactic-map.html)
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE: no DOM, no three.js, no clock. Three jobs:
 *
 * 1. WHERE A FAR OBJECT IS. A catalogue entry past the Local Group carries what
 *    its paper prints — `ra`, `dec` (J2000) and `z` — and `resolveFar` turns
 *    that into the map's l, b and distance. Nothing derived is typed into the
 *    catalogue any more: typed (l, b) had TRAPPIST-1 100° from its place, J0529
 *    14°, the Saraswati supercluster 36°, and nobody could see it. The map and
 *    SkyView's baker (scripts/build-skyview-catalog.mjs) both call this one
 *    function, so the two cannot disagree.
 *
 * 2. HOW FAR IT IS DRAWN. `dist` for an object with a redshift is where it is
 *    NOW (comoving), not how long its light took. The scale is
 *        ≤ 60,000 ly           1 unit = 1 ly
 *        60,000 ly … 2 Gly     logarithmic
 *        ≥ 2 Gly               LINEAR, at the slope the log has there
 *    so value and slope are both continuous and there is no third constant.
 *    All-log light-travel distance put every galaxy from z = 6 to z = 14 inside
 *    600 units, a twentieth of one sprite; they now span about 40,000.
 *
 * 3. WHAT THE CARD SAYS (`farRows`): both distances, the age of the universe
 *    when the light left, whether anything sent today could arrive, how settled
 *    the object is, and where the position came from.
 */
import {
    comovingGly, lookbackGyr, ageGyr, EVENT_HORIZON_GLY, LY_PER_PC,
} from './cosmology.js';
import { equatorialToGalactic } from './skyview/galactic-frame.js';

export const SCALE = Object.freeze({
    breakLy: 60_000,          // galactic disc edge: linear below
    logK: 30_000,             // scene units per decade in the log range
    linearFromLy: 2e9,        // linear again above, slope matched here
});
const R_LINEAR = SCALE.breakLy + SCALE.logK * Math.log10(SCALE.linearFromLy / SCALE.breakLy);
/** Scene units per light-year past 2 Gly: d/dd of the log law at that point. */
export const FAR_SLOPE = SCALE.logK / (Math.LN10 * SCALE.linearFromLy);

/** Real distance (ly) → scene radius from the Sun. */
export function mapDistToScene(ly) {
    if (ly <= SCALE.breakLy) return ly;
    if (ly <= SCALE.linearFromLy) return SCALE.breakLy + SCALE.logK * Math.log10(ly / SCALE.breakLy);
    return R_LINEAR + FAR_SLOPE * (ly - SCALE.linearFromLy);
}
/** Scene radius → real distance (ly). */
export function inverseMapDistToScene(r) {
    if (r <= SCALE.breakLy) return r;
    if (r <= R_LINEAR) return SCALE.breakLy * 10 ** ((r - SCALE.breakLy) / SCALE.logK);
    return SCALE.linearFromLy + (r - R_LINEAR) / FAR_SLOPE;
}

/** 'hh:mm:ss.s' or degrees → degrees. Throws on anything else. */
export function raToDeg(ra) {
    if (typeof ra === 'number' && ra >= 0 && ra < 360) return ra;
    const m = /^(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(ra);
    if (!m || +m[1] > 23 || +m[2] > 59 || +m[3] >= 60) throw new Error(`bad right ascension: ${ra}`);
    return (+m[1] + m[2] / 60 + m[3] / 3600) * 15;
}
/** '±dd:mm:ss.s' or degrees → degrees. The sign is read from the string (−00). */
export function decToDeg(dec) {
    if (typeof dec === 'number' && Math.abs(dec) <= 90) return dec;
    const m = /^([+-])(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(dec);
    if (!m || +m[2] > 90 || +m[3] > 59 || +m[4] >= 60) throw new Error(`bad declination: ${dec}`);
    return (m[1] === '-' ? -1 : 1) * (+m[2] + m[3] / 60 + m[4] / 3600);
}

const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;

/**
 * Fill in l, b (from ra/dec) and dist (from z) on a catalogue entry, in place.
 * An entry with neither is returned untouched. `z` places an object only when
 * the entry has no measured `dist`: nearby, a galaxy's own motion makes its
 * redshift a poor ruler.
 */
export function resolveFar(s) {
    if (s.ra != null && s.dec != null) {
        const g = equatorialToGalactic(raToDeg(s.ra), decToDeg(s.dec));
        s.l = round(g.lDeg, 4);
        s.b = round(g.bDeg, 4);
    }
    if (s.z != null && s.dist == null) {
        s.dist = Math.round(comovingGly(s.z) * 1e3) * 1e6;
        s.distFromZ = true;
    }
    return s;
}

/** How settled the object's nature is. The card prints the label. */
export const STATUS = Object.freeze({
    confirmed: { label: 'Confirmed', color: '#7ee0a8' },
    candidate: { label: 'Candidate', color: '#ffd37a' },
    disputed: { label: 'Disputed', color: '#ff9b8a' },
});

/** The JWST/HST deep fields: tiny patches that many record objects share. */
export const FIELDS = Object.freeze({
    cosmos: 'COSMOS',
    uds: 'Ultra Deep Survey field',
    a2744: 'Abell 2744 lens',
    goodss: 'GOODS-South',
    goodsn: 'GOODS-North',
});

const gly = (ly) => `${(ly / 1e9).toFixed(ly < 1e10 ? 2 : 1)} billion light-years`;
const gpc = (ly) => {
    const mpc = ly / LY_PER_PC / 1e6;
    return mpc < 1000 ? `${mpc.toFixed(0)} Mpc` : `${(mpc / 1000).toFixed(2)} Gpc`;
};
const gyr = (t) => (t < 1 ? `${Math.round(t * 1000)} million years` : `${t.toFixed(2)} billion years`);

/** True when a signal sent today can never reach the object. */
export const beyondReach = (s) => s.z != null && comovingGly(s.z) > EVENT_HORIZON_GLY;

/** Card rows for an entry with a redshift, a status or published coordinates. */
export function farRows(s) {
    const rows = [];
    if (s.z != null && s.distFromZ) {
        rows.push(['Where it is now', `${gly(s.dist)} (${gpc(s.dist)})`]);
        rows.push(['Its light travelled', gyr(lookbackGyr(s.z))]);
        if (s.z >= 0.1) {
            rows.push(['Universe was then', `${gyr(ageGyr(s.z))} old (now ${ageGyr(0).toFixed(1)} billion)`]);
        }
        if (s.z >= 0.1) {
            rows.push(['Could we signal it?', beyondReach(s)
                ? 'No. Light sent today would never arrive: space is stretching too fast'
                : 'Yes in principle: light sent today would get there']);
        }
    }
    if (s.z != null) rows.push(['Redshift', `z = ${s.z}`]);
    if (s.status) rows.push(['Status', `${STATUS[s.status[0]].label}. ${s.status[1]}`]);
    if (s.patch) rows.push(['Sky position', s.patch]);
    else if (s.ra != null) {
        const f = (x, d) => (typeof x === 'number' ? `${x.toFixed(d)}°` : x);
        rows.push(['RA / Dec (J2000)', `${f(s.ra, 4)}  ${f(s.dec, 4)}`]);
    }
    if (s.field) rows.push(['Deep field', FIELDS[s.field]]);
    if (s.src) rows.push(['Source', s.src]);
    return rows;
}

/**
 * Deep fields holding two or more catalogue objects: they look like one crowded
 * spot on the sky and are billions of light-years apart along it. Direction =
 * the members' mean; each keeps its own exact place.
 */
export function sharedSightlines(catalog) {
    const by = new Map();
    for (const s of catalog) {
        if (!s.field || s.isHeader) continue;
        if (!FIELDS[s.field]) throw new Error(`${s.id}: unknown field ${s.field}`);
        (by.get(s.field) ?? by.set(s.field, []).get(s.field)).push(s);
    }
    const out = [];
    for (const [field, members] of by) {
        if (members.length < 2) continue;
        const v = [0, 0, 0];
        for (const m of members) {
            const l = m.l * Math.PI / 180, b = m.b * Math.PI / 180;
            v[0] += Math.cos(b) * Math.cos(l); v[1] += Math.cos(b) * Math.sin(l); v[2] += Math.sin(b);
        }
        const n = Math.hypot(...v);
        members.sort((p, q) => p.dist - q.dist);
        out.push({
            field, name: FIELDS[field], ids: members.map((m) => m.id),
            l: (Math.atan2(v[1], v[0]) * 180 / Math.PI + 360) % 360,
            b: Math.asin(v[2] / n) * 180 / Math.PI,
            nearLy: members[0].dist, farLy: members.at(-1).dist,
        });
    }
    return out;
}
