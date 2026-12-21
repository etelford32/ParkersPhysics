/**
 * orbit-bands.js — the altitude bands spacecraft use, analysed (PURE)
 * ═══════════════════════════════════════════════════════════════════════════
 * orbit-bands.html asks, band by band: how thick is the air, how fast does it
 * take a spacecraft down, how much does that change with the Sun and in a
 * storm, and how many objects actually fly there.
 *
 * NO NEW PHYSICS LIVES HERE.  The bands are `upper-atmosphere-ops-bands.js`
 * `OPS_BANDS` (the ONE table — the Upper Atmosphere page draws the same
 * rings), every density is `upper-atmosphere-engine.js` `density()` (the ONE
 * density model, a Bates/Jacchia-style surrogate), and every lifetime is that
 * module's King–Hele closed form.  What this module adds is bookkeeping:
 *   • the band's numbers at its BOTTOM and TOP edges, not only at `refKm`
 *     (a lifetime varies by orders of magnitude across one band);
 *   • the same numbers under other drivers (solar minimum / maximum, the
 *     engine's named storms), as RATIOS against a base — a storm is a decay
 *     RATE multiplier while it lasts, never a lifetime (nobody's storm lasts
 *     a lifetime);
 *   • how many catalogued objects live in, or pass through, each band.
 *
 * TWO DATUMS (the `upper-atmosphere-datum.js` seam): the bands and the density
 * engine use the page datum (altitude above a 6371 km sphere); CelesTrak's
 * perigee/apogee are above WGS-72's 6378.135 km.  Catalogue altitudes are
 * converted ONCE, in `orbitAltitudes`, before they are compared with a band
 * edge (unconverted, every object sits 7 km low — a band-edge error that
 * moves objects between bands).
 *
 * The solar-cycle drivers are ROUND CLIMATOLOGY, not a forecast: minimum is
 * the engine's own "quiet" preset, maximum is F10.7 200 sfu at the same Ap
 * as nominal.  `SOLAR_CYCLE.verified` is false.
 */

import {
    OPS_BANDS, REF_BALLISTIC_KG_M2, bandMetrics, lifetimeKingHeleS, lifetimeLabel,
} from './upper-atmosphere-ops-bands.js';
import { density, stormPresets } from './upper-atmosphere-engine.js';
import { catalogToPageAltKm } from './upper-atmosphere-datum.js';

export { OPS_BANDS, REF_BALLISTIC_KG_M2, lifetimeLabel };

/** Round solar-cycle drivers (assumed climatology — see the header). */
export const SOLAR_CYCLE = Object.freeze({
    min: Object.freeze({ id: 'solar-min', name: 'Solar minimum', f107: 75, ap: 5 }),
    max: Object.freeze({ id: 'solar-max', name: 'Solar maximum', f107: 200, ap: 15 }),
    verified: false,
});

/** The engine's nominal operating point — the base every ratio is against. */
export const NOMINAL = Object.freeze({ id: 'nominal', name: 'Nominal', f107: 150, ap: 15 });

/** Named drivers the page offers: the cycle ends plus the engine's storms. */
export function namedDrivers() {
    const storms = stormPresets.filter((p) => !['quiet', 'nominal'].includes(p.id))
        .map((p) => ({ id: p.id, name: p.name, f107: p.f107, ap: p.ap, date: p.date, storm: true }));
    return [SOLAR_CYCLE.min, NOMINAL, SOLAR_CYCLE.max, ...storms];
}

/** Ap of a geomagnetically quiet day (the engine's "quiet" preset). */
export const QUIET_AP = 5;

/**
 * What a storm is measured against: the SAME solar flux at a quiet Ap.
 * Measuring against `NOMINAL` would mix in the storm day's own F10.7 (the
 * Starlink 2022 case had F10.7 113 — below nominal — and read as LESS drag
 * than nominal in VLEO), so the ratio is the geomagnetic part alone.
 */
export function stormBase(d) {
    return { id: `${d.id}-quiet`, name: `${d.name}, quiet field`, f107: d.f107, ap: QUIET_AP };
}

/** Ballistic coefficients the page offers (kg/m²; from the ops-bands header). */
export const BALLISTIC_PRESETS = Object.freeze([
    { id: 'starlink', label: 'Starlink-class bus', b: 15 },
    { id: 'smallsat', label: 'Generic smallsat (reference)', b: REF_BALLISTIC_KG_M2 },
    { id: 'cubesat', label: '1U CubeSat', b: 60 },
    { id: 'iss', label: 'ISS', b: 75 },
    { id: 'dense', label: 'Dense upper stage', b: 200 },
]);

const SECONDS_PER_DAY = 86400;

/**
 * One band under one driver: the ops-bands metrics at its representative
 * altitude, plus the lifetime at the band's bottom and top edges.
 */
export function bandRow(band, { f107, ap, ballisticKgM2 = REF_BALLISTIC_KG_M2 }) {
    const mid = bandMetrics(band, { f107Sfu: f107, ap, ballisticKgM2 });
    const lo = bandMetrics(band, { f107Sfu: f107, ap, ballisticKgM2, altKm: band.minKm });
    const hi = bandMetrics(band, { f107Sfu: f107, ap, ballisticKgM2, altKm: band.maxKm });
    const orbitsPerDay = SECONDS_PER_DAY / (mid.periodMin * 60);
    return {
        band, mid, lo, hi,
        // Height a circular orbit loses per day at refKm: Δa per orbit × orbits/day.
        decayKmPerDay: mid.decayPerOrbitM * orbitsPerDay / 1000,
        // Under one orbital period nothing orbits: say that, not "1 min".
        // `underOneOrbit` — the whole band (even its top edge); `loUnderOneOrbit`
        // — only its bottom edge (the decay zone: 120 km falls in one pass,
        // 200 km lasts about a day).
        underOneOrbit: hi.lifetimeS < hi.periodMin * 60,
        loUnderOneOrbit: lo.lifetimeS < lo.periodMin * 60,
    };
}

/** The whole ladder under one driver. */
export function ladder(driver, ballisticKgM2 = REF_BALLISTIC_KG_M2) {
    return OPS_BANDS.map((b) => bandRow(b, { f107: driver.f107, ap: driver.ap, ballisticKgM2 }));
}

/**
 * How another driver changes a band, as ratios against a base driver at the
 * band's representative altitude.  ρ ratio = decay-rate ratio = drag ratio
 * (all linear in ρ at fixed altitude and B); the lifetime ratio also carries
 * the scale-height change, so it is not simply 1/ρ ratio.
 */
export function driverResponse(band, base, other, ballisticKgM2 = REF_BALLISTIC_KG_M2) {
    const z = band.refKm;
    const a = density({ altitudeKm: z, f107Sfu: base.f107, ap: base.ap });
    const b = density({ altitudeKm: z, f107Sfu: other.f107, ap: other.ap });
    const la = lifetimeKingHeleS({ rhoKgM3: a.rho, scaleHeightKm: a.H_km, altKm: z, ballisticKgM2 });
    const lb = lifetimeKingHeleS({ rhoKgM3: b.rho, scaleHeightKm: b.H_km, altKm: z, ballisticKgM2 });
    return {
        band: band.id, altKm: z,
        rhoRatio: b.rho / a.rho,
        lifetimeRatio: lb / la,
        scaleHeightRatio: b.H_km / a.H_km,
    };
}

/**
 * Lifetime against altitude under one driver: `n` linear
 * altitude samples from `fromKm` to `toKm` (inclusive), King–Hele at each.
 */
export function lifetimeCurve(driver, { fromKm = 150, toKm = 1200, n = 106, ballisticKgM2 = REF_BALLISTIC_KG_M2 } = {}) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const z = fromKm + (toKm - fromKm) * (i / (n - 1));
        const s = density({ altitudeKm: z, f107Sfu: driver.f107, ap: driver.ap });
        out.push({ altKm: z, lifetimeS: lifetimeKingHeleS({ rhoKgM3: s.rho, scaleHeightKm: s.H_km, altKm: z, ballisticKgM2 }) });
    }
    return out;
}

// ── who flies there ──────────────────────────────────────────────────────────

/**
 * A normalised CelesTrak record's perigee and apogee in the PAGE datum, or
 * null when either is missing.  Uses the record's own `perigee_km` /
 * `apogee_km` (WGS-72, from api/_lib/omm.js).
 */
export function orbitAltitudes(rec) {
    const p = Number(rec?.perigee_km), a = Number(rec?.apogee_km);
    if (!Number.isFinite(p) || !Number.isFinite(a) || rec?.perigee_km == null || rec?.apogee_km == null) return null;
    return { perigeeKm: catalogToPageAltKm(Math.min(p, a)), apogeeKm: catalogToPageAltKm(Math.max(p, a)) };
}

/** Histogram layout shared by the route and the page. */
export const HISTOGRAM = Object.freeze({ fromKm: 80, toKm: 2000, binKm: 10 });

/** Spread under which an orbit counts as near-circular for the histogram. */
export const NEAR_CIRCULAR_SPREAD_KM = 50;

/**
 * Count one population.  For each band:
 *   resident — perigee AND apogee inside the band (the orbit lives there);
 *   crossing — the orbit spends some of each revolution in the band
 *              (perigee below the top edge and apogee at or above the bottom).
 * Every resident is also crossing.  Bands are half-open [min, max).
 * The histogram counts NEAR-CIRCULAR orbits (apogee − perigee <
 * NEAR_CIRCULAR_SPREAD_KM) by mean altitude; the rest are counted, not binned.
 */
export function occupancy(records, { bands = OPS_BANDS, hist = HISTOGRAM } = {}) {
    const nBins = Math.round((hist.toKm - hist.fromKm) / hist.binKm);
    const bins = new Array(nBins).fill(0);
    const rows = bands.map((b) => ({ id: b.id, resident: 0, crossing: 0 }));
    let total = 0, noOrbit = 0, eccentric = 0, belowFloor = 0, aboveCeiling = 0;
    for (const rec of records ?? []) {
        const o = orbitAltitudes(rec);
        if (!o) { noOrbit++; continue; }
        total++;
        bands.forEach((b, i) => {
            if (o.perigeeKm < b.maxKm && o.apogeeKm >= b.minKm) rows[i].crossing++;
            if (o.perigeeKm >= b.minKm && o.apogeeKm < b.maxKm) rows[i].resident++;
        });
        if (o.apogeeKm - o.perigeeKm >= NEAR_CIRCULAR_SPREAD_KM) { eccentric++; continue; }
        const mean = (o.perigeeKm + o.apogeeKm) / 2;
        if (mean < hist.fromKm) { belowFloor++; continue; }
        if (mean >= hist.toKm) { aboveCeiling++; continue; }
        bins[Math.floor((mean - hist.fromKm) / hist.binKm)]++;
    }
    return { total, noOrbit, eccentric, belowFloor, aboveCeiling, bands: rows, hist: { ...hist, counts: bins } };
}
