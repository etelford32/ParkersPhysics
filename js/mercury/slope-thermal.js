/**
 * mercury/slope-thermal.js — the ground's temperature on a REAL slope, under its REAL horizon
 * (MERCURY_MESSENGER_PLAN.md M4). PURE: no DOM, no three.js, no ambient time. Gated by
 * tests/mercury-slope-thermal.mjs.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * thermal.js runs a regolith column on LEVEL ground under a horizon that is the sphere's own.
 * Here the same column (`runColumn`, through its additive `flux` hook — one heat-flow code) is
 * driven by what a FACET at a site absorbs:
 *
 *   F = (1 − A)·S·μ_facet  +  Ψ·[ ε·εσT_g⁴ + (1 − A)·A·S·μ_level ]
 *
 *   μ_facet  the direct beam on the tilted facet: the Sun's disc cut by the facet's own plane
 *            (`discInsolation` at the Sun's elevation ABOVE THAT PLANE), with the share the
 *            terrain leaves (M3's horizon profile) taken as the smaller of the two visible
 *            shares — exact when the two cuts are parallel, which they are on level ground,
 *            where this IS M3's sunlight times (1 − A) (gated);
 *   Ψ        the share of the facet's sky that is GROUND: the hillside it tilts toward,
 *            (1 − cos β)/2, or the terrain's own horizon, mean over azimuth of sin²(H⁺) —
 *            the LARGER of the two, so the slope the facet lies on (which the horizon march
 *            also sees uphill) is not counted twice;
 *   T_g      that ground's temperature, taken as LEVEL ground at the same place and moment
 *            (the column run first) — a crater wall is not level ground, and the term is an
 *            estimate, said on the page;
 *   μ_level  the sunlight that ground scatters, once (single scattering, Lambert).
 *
 * Level ground with no terrain is Ψ = 0 and μ_facet = the level column's own μ, so the column
 * is BIT-IDENTICAL to thermal.js's (gated with Object.is). Energy closes exactly as it does
 * there: the column radiates what F delivers plus the geothermal flux.
 *
 * NOT modelled, and said so: the facet's temperature affecting its neighbours (no lateral
 * conduction, no mutual heating beyond Ψ's one-way estimate), roughness below the 5.3 km grid
 * (which on the real surface warms the morning side of every small crater), and any change of
 * the regolith's properties on slopes.
 */

import { THERMAL, SIGMA_SB, SOLAR_CONSTANT_1AU } from './orbit.js';
import { runColumn, sunTable, discInsolation, discVisibleFraction, absorbedFlux, SOLAR_DAY_DAYS } from './thermal.js';

const DEG = Math.PI / 180;

/** The approximations above, listed for the page's ledger. */
export const FACET = Object.freeze({
    verified: false,
    source: 'Single-scattering view-factor estimate (surroundings at level-ground temperature, Lambert ground, Ψ = max((1−cos β)/2, ⟨sin²H⁺⟩)) — a standard planetary-thermal approximation written from first principles here, not fitted to data',
});

/** The facet's outward normal in local east / north / up: tilted β toward the compass `aspect` it faces. */
export function facetNormal(slopeDeg, aspectDeg) {
    const b = slopeDeg * DEG, a = aspectDeg * DEG;
    return [Math.sin(b) * Math.sin(a), Math.sin(b) * Math.cos(a), Math.cos(b)];
}

/** The Sun's direction in east / north / up from its elevation e and compass azimuth az (rad). */
export function sunENU(e, az) {
    const ce = Math.cos(e);
    return [ce * Math.sin(az), ce * Math.cos(az), Math.sin(e)];
}

/**
 * The direct-beam factor μ on a facet (multiply by S): e, az the Sun's centre (rad); a its
 * angular radius; H the terrain's elevation toward it (rad, ≤ 0 = none above the sphere's
 * horizon); n the facet normal (null = level).
 */
export function facetDirect(e, az, a, H, n) {
    const ef = n ? Math.asin(Math.max(-1, Math.min(1, n[0] * Math.cos(e) * Math.sin(az) + n[1] * Math.cos(e) * Math.cos(az) + n[2] * Math.sin(e)))) : e;
    const mu = discInsolation(ef, a);
    if (mu <= 0) return 0;
    const vt = discVisibleFraction(e - Math.max(H, 0), a);      // what the terrain AND the sphere leave
    if (!(H > 0) && !n) return mu;                               // level, no terrain: the column's own μ
    const vf = discVisibleFraction(ef, a);
    return vt >= vf ? mu : mu * vt / vf;
}

/** The share of a facet's sky that is ground (see the header). `profile` = shadow.js horizonProfile, or null. */
export function groundViewFactor(slopeDeg, profile) {
    const tilt = (1 - Math.cos(slopeDeg * DEG)) / 2;
    let terr = 0;
    if (profile) {
        for (let k = 0; k < profile.el.length; k++) { const h = Math.max(profile.el[k], 0); const s = Math.sin(h); terr += s * s; }
        terr /= profile.el.length;
    }
    return Math.max(tilt, terr);
}

/** Read a horizon profile at an azimuth in RADIANS (shadow.js horizonAt takes degrees; same rule). */
function horizonRad(profile, az) {
    if (!profile) return 0;
    const n = profile.el.length, f = ((((az / DEG / profile.azStepDeg) % n) + n) % n);
    const k0 = Math.floor(f), k1 = (k0 + 1) % n, t = f - k0;
    return profile.el[k0] * (1 - t) + profile.el[k1] * t;
}

/** The Sun's elevation and compass azimuth at (lat, lon) for a Sun row (rad). Same arithmetic as shadow.js sunAt. */
export function sunAtRow(latDeg, lonDeg, row) {
    const φ = latDeg * DEG, d = (row.lonSS - lonDeg) * DEG;
    const e = Math.asin(Math.max(-1, Math.min(1, Math.cos(φ) * Math.cos(d))));
    const az = Math.atan2(Math.sin(d), -Math.sin(φ) * Math.cos(d));
    return { e, az: az < 0 ? az + 2 * Math.PI : az };
}

/**
 * One solar day of surface temperature at a site, for level ground (the A/B — thermal.js's
 * column, no terrain) and for the site's facet under its horizon.
 * @param slopeDeg, aspectDeg  the facet (0 = level)
 * @param profile  the site's horizon (shadow.js horizonProfile) or null (no terrain)
 * Days run from the perihelion with λ☉ = 0° E — the same clock as shadow.js siteSunDay.
 */
export function siteThermal(latDeg, lonDeg, { slopeDeg = 0, aspectDeg = 0, profile = null, steps = 1440,
    depthM = 0.3, psiOverride = null } = {}) {
    const sun = sunTable(steps);
    const level = runColumn(latDeg, lonDeg, { steps, sun });
    const n = slopeDeg > 0 ? facetNormal(slopeDeg, aspectDeg) : null;
    const psi = psiOverride ?? groundViewFactor(slopeDeg, profile);
    const A = THERMAL.bondAlbedo, eps = THERMAL.emissivity, es2 = eps * eps * SIGMA_SB;
    const Tg = level.Ts;
    // The surroundings' level-ground temperature at a fraction of the day (the coarse spin-up asks between samples).
    const TgAt = (ph) => {
        const f = ph * steps, i0 = Math.floor(f) % steps, i1 = (i0 + 1) % steps, t = f - Math.floor(f);
        return Tg[i0] * (1 - t) + Tg[i1] * t;
    };
    const flux = (row, ph) => {
        const S = SOLAR_CONSTANT_1AU / (row.rAU * row.rAU);
        const { e, az } = sunAtRow(latDeg, lonDeg, row);
        const mu = facetDirect(e, az, row.angRadius, horizonRad(profile, az), n);
        let F = S * (1 - A) * mu;
        if (psi > 0) {
            const T = TgAt(ph), muL = Math.max(0, absorbedFlux(latDeg, lonDeg, row) / (S * (1 - A)));
            F += psi * (es2 * T * T * T * T + (1 - A) * A * S * muL);
        }
        return F;
    };
    const flat = !n && psi === 0 && !(profile && profile.el.some(h => h > 0));
    const every = 4;
    const site = runColumn(latDeg, lonDeg, flat ? { steps, sun, record: { every } } : { steps, sun, flux, record: { every } });
    // The temperature at depth over the day, from the recorded profiles.
    const zi = site.z.reduce((b, z, i) => Math.abs(z - depthM) < Math.abs(site.z[b] - depthM) ? i : b, 0);
    let dMin = Infinity, dMax = -Infinity, dMean = 0;
    site.record.forEach(p => { dMin = Math.min(dMin, p[zi]); dMax = Math.max(dMax, p[zi]); dMean += p[zi] / site.record.length; });
    const days = new Float64Array(steps);
    for (let s = 0; s < steps; s++) days[s] = s / steps * SOLAR_DAY_DAYS;
    const stats = (Ts) => {
        let mx = -Infinity, mn = Infinity, sm = 0, iMax = 0, iMin = 0;
        for (let s = 0; s < steps; s++) { const T = Ts[s]; sm += T; if (T > mx) { mx = T; iMax = s; } if (T < mn) { mn = T; iMin = s; } }
        return { max: mx, min: mn, mean: sm / steps, maxDay: days[iMax], minDay: days[iMin] };
    };
    const hoursAbove = (Ts, K) => { let c = 0; for (let s = 0; s < steps; s++) if (Ts[s] > K) c++; return c / steps * SOLAR_DAY_DAYS * 24; };
    return {
        latDeg, lonDeg, slopeDeg, aspectDeg, psi, steps, dayDays: SOLAR_DAY_DAYS, days,
        Tlevel: level.Ts, Tsite: site.Ts, Flevel: level.F, Fsite: site.F,
        level: stats(level.Ts), site: stats(site.Ts),
        hoursAbove400: { level: hoursAbove(level.Ts, 400), site: hoursAbove(site.Ts, 400) },
        depth: { m: site.z[zi], min: dMin, max: dMax, mean: dMean },
        imbalance: { level: level.imbalance, site: site.imbalance }, cycles: { level: level.cycles, site: site.cycles },
        lonSS: Float64Array.from(sun, r => r.lonSS),
    };
}
