/**
 * chicxulub/seismic.js — the earthquake: when each wave arrives, and how hard
 * the ground moves when it does. PURE (no DOM, no fetch, no ambient time).
 * Node-gated by tests/chicxulub.mjs §13.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * THREE PIECES, THREE KINDS OF CLAIM.
 *
 *   WHEN (physics, the site's own Earth). Body-wave arrival times are the
 *   Inner Earth page's PREM ray tracer (js/earth-interior/phases.js), never a
 *   second travel-time table: the first P wave is the earliest of P, Pdiff,
 *   PKP and PKIKP at each distance, the first S the earliest of S, Sdiff and
 *   SKS. The surface (Rayleigh) waves travel at one group speed, so their
 *   front is a straight line in time; they CONVERGE on the antipode and come
 *   back (R1 out, R2 the long way round, then R3 back at the crater).
 *
 *   HOW BIG (Collins, Melosh & Marcus 2005, recalled). The magnitude is
 *   impact-model.js `seismicMagnitude` — a seismic efficiency of 10⁻⁴ put
 *   through the Gutenberg–Richter energy relation (§13 checks that identity),
 *   and the paper's effective magnitude with distance and its Mercalli table.
 *
 *   HOW HARD (first principles here, every coefficient `SEISMIC.verified:
 *   false`). The surface waves carry a share of the seismic energy; at angular
 *   distance Δ it is spread round a ring of circumference 2πR·sinΔ, along a
 *   wave train that lengthens as the waves disperse, and down to a depth of a
 *   fraction of a wavelength; it is attenuated by Q. Equating the energy in
 *   that volume to ½ρv² gives the peak ground velocity v, and the dynamic
 *   stress is μ·v/c (strain is particle velocity over wave speed). Near the
 *   antipode sinΔ → 0 and the ring is not allowed to be shorter than one
 *   wavelength (a caustic is smeared over a wavelength), so the focus is
 *   finite. This is an ORDER-OF-MAGNITUDE model: its absolute numbers ride on
 *   the efficiency (×10 either way), the Rayleigh share and the depth. Its
 *   RATIOS — here against there, the impact against a modern earthquake run
 *   through the same model — are what the page leans on, because most of the
 *   assumptions cancel in them.
 *
 * NOT MODELLED: the source's radiation pattern (an oblique impact is not
 * symmetric), the ocean and the 3 km of sediment at the site, 3-D structure,
 * site amplification, and the near field (inside a few transient radii the
 * ground is being excavated, not shaken — `nearFieldKm`).
 */

import { travelTimeTable, arrivals } from '../earth-interior/phases.js';
import { premAt, R_EARTH_KM } from '../earth-interior/prem.js';
import { SCALING, seismicMagnitude } from './impact-model.js';

export const SEISMIC = Object.freeze({
    verified: false,
    source: 'surface-wave energy model written here; coefficients recalled (Miller & Pursey 1955; typical long-period Q and group speeds)',
    efficiency: 1e-4,                       // impact-model's (Collins et al. 2005, Schultz & Gault 1975)
    efficiencyRange: Object.freeze([1e-5, 1e-3]),
    rayleighShare: 0.67,                    // a vertical force on a Poisson half-space: 67 % Rayleigh, 26 % S, 7 % P
    groupKms: 3.7,                          // fundamental-mode Rayleigh group speed, 40–100 s
    dispersionSPerKm: 1 / 3.4 - 1 / 4.0,    // the train spreads as group speeds spread from 4.0 to 3.4 km/s
    Q: 200,                                 // long-period Rayleigh-wave quality factor
    depthFraction: 0.3,                     // Rayleigh energy sits within about this fraction of a wavelength
    periodRangeS: Object.freeze([20, 100]), // the source's dominant period is clipped to this band
    nearFieldRadii: 3,                      // inside this many transient-crater radii the ground is excavated, not shaken
});

/** The crust the waves move through: PREM at 10 km depth, the site's one Earth. */
export const CRUST = (() => { const p = premAt(R_EARTH_KM - 10); return Object.freeze({ rho: p.rhoKgM3, vs: p.vsKmS * 1000, mu: p.muGPa * 1e9 }); })();
const R_M = R_EARTH_KM * 1000;
export const HALF_CIRCUMFERENCE_KM = Math.PI * R_EARTH_KM;

// ── magnitudes ──────────────────────────────────────────────────────────────
/** Gutenberg–Richter energy relation, log10 Es = 1.5 M + 4.8 (Es in J). */
export const energyFromMagnitude = (M) => 10 ** (1.5 * M + 4.8);
export const magnitudeFromEnergy = (Es) => (Math.log10(Es) - 4.8) / 1.5;
/** Seismic energy (J) of an impact of kinetic energy E. */
export const seismicEnergy = (E, efficiency = SEISMIC.efficiency) => efficiency * E;
/**
 * Collins et al. 2005's effective magnitude at distance r (km): the magnitude
 * of a nearby earthquake that would shake the ground as much (recalled). The
 * far branch is read with the distance in RADIANS — the reading under which
 * the three branches nearly meet at 700 km (0.29 apart; in degrees or km they
 * miss by 3 and 6 magnitudes); §13 pins that.
 */
export function effectiveMagnitude(M, rKm) {
    if (rKm < 60) return M - 0.0238 * rKm;
    if (rKm < 700) return M - 0.0048 * rKm - 1.1644;
    return M - 1.66 * Math.log10(rKm / R_EARTH_KM) - 6.399;
}
const MMI = ['I', 'I–II', 'III–IV', 'IV–V', 'VI–VII', 'VII–VIII', 'IX–X', 'X–XI', 'XII'];
const MMI_WORDS = ['not felt', 'barely felt', 'felt indoors', 'felt by everyone, dishes rattle', 'furniture moves, weak buildings crack',
    'ordinary buildings damaged', 'well-built buildings badly damaged', 'most structures destroyed', 'total destruction, ground visibly rolls'];
/** Modified Mercalli intensity for an effective magnitude (Collins et al. 2005's table, recalled). */
export function mercalli(Meff) {
    const i = Math.max(0, Math.min(8, Math.floor(Meff)));
    return { roman: Meff < 0 ? '—' : MMI[i], words: Meff < 0 ? 'not felt' : MMI_WORDS[i] };
}

// ── when ────────────────────────────────────────────────────────────────────
const P_PHASES = ['P', 'Pdiff', 'PKP', 'PKIKP'], S_PHASES = ['S', 'Sdiff', 'SKS'];
let _first = null;
/**
 * First-arrival times (s) of P and S from a surface source, tabulated every
 * 0.5° from the PREM ray tracer. Built once (~0.4 s) and cached.
 */
export function firstArrivalTable() {
    if (_first) return _first;
    const tab = travelTimeTable(0, { names: [...P_PHASES, ...S_PHASES] });
    const deg = [], P = [], S = [];
    for (let d = 0.5; d <= 180; d += 0.5) {
        const a = arrivals(Math.min(d, 179.9), tab);
        const p = a.find((x) => P_PHASES.includes(x.phase)), s = a.find((x) => S_PHASES.includes(x.phase));
        deg.push(d); P.push(p ? p.timeS : NaN); S.push(s ? s.timeS : NaN);
    }
    // a tabulated gap (a shadow no listed phase fills) holds the last time: a front never runs backwards
    for (const arr of [P, S]) for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) arr[i] = i ? arr[i - 1] : 0;
    for (const arr of [P, S]) for (let i = 1; i < arr.length; i++) arr[i] = Math.max(arr[i], arr[i - 1]);
    return (_first = { deg, P, S });
}
/** First-arrival time (s) of wave 'P' | 'S' | 'R' at angular distance Δ (deg). */
export function arrivalS(wave, deltaDeg) {
    if (wave === 'R') return deltaDeg / 180 * HALF_CIRCUMFERENCE_KM / SEISMIC.groupKms;
    const t = firstArrivalTable(), arr = t[wave], d = Math.max(0, Math.min(180, deltaDeg));
    if (d <= t.deg[0]) return arr[0] * d / t.deg[0];
    const i = Math.min(t.deg.length - 2, Math.floor(d / 0.5) - 1), f = (d - t.deg[i]) / (t.deg[i + 1] - t.deg[i]);
    return arr[i] + f * (arr[i + 1] - arr[i]);
}
/**
 * How far (km along the ground) the first P, the first S and the surface waves
 * have reached at time t. The surface waves do not stop at the antipode: they
 * pass through it and head back, so `rKm` can exceed the half circumference
 * (R1 out to 20 000 km, then the converging pass back towards the crater).
 */
export function wavefrontsAt(t) {
    const inv = (wave) => {
        if (!(t > 0)) return { km: 0, done: false };
        const t180 = arrivalS(wave, 180);
        if (t >= t180) return { km: HALF_CIRCUMFERENCE_KM, done: true };
        let lo = 0, hi = 180;
        for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (arrivalS(wave, m) < t) lo = m; else hi = m; }
        return { km: lo / 180 * HALF_CIRCUMFERENCE_KM, done: false };
    };
    const rKm = t > 0 ? SEISMIC.groupKms * t : 0, lap = 2 * HALF_CIRCUMFERENCE_KM;
    return { P: inv('P'), S: inv('S'), R: { km: Math.min(rKm, HALF_CIRCUMFERENCE_KM), pathKm: rKm, orbit: Math.floor(rKm / HALF_CIRCUMFERENCE_KM) + 1, laps: rKm / lap } };
}

// ── how hard ────────────────────────────────────────────────────────────────
/** The source's dominant period (s): about half the time the crater takes to open, clipped to the long-period band. */
export function sourcePeriodS(sourceDurationS) {
    const [lo, hi] = SEISMIC.periodRangeS;
    return Math.max(lo, Math.min(hi, sourceDurationS / 2));
}
/**
 * Peak surface-wave ground motion at angular distance Δ (radians), for a
 * surface source radiating seismic energy Es (J) over sourceDurationS.
 * `orbit` 1 is the direct wave (R1), 2 the one that went the long way round.
 * Returns velocity (m/s), displacement (m), strain, dynamic stress (Pa), the
 * wave train's duration and its arrival time.
 */
export function surfaceWaveAt(deltaRad, { Es, sourceDurationS, periodS = sourcePeriodS(sourceDurationS), orbit = 1, Q = SEISMIC.Q } = {}) {
    const U = SEISMIC.groupKms * 1000, lam = U * periodS;
    const d = Math.max(0, Math.min(Math.PI, deltaRad));
    const pathM = (orbit === 1 ? d : orbit === 2 ? 2 * Math.PI - d : 2 * Math.PI * Math.floor(orbit / 2) + (orbit % 2 ? d : -d)) * R_M;
    const ringM = Math.max(lam, 2 * Math.PI * R_M * Math.sin(d));                     // never shorter than a wavelength
    const att = Math.exp(-2 * Math.PI * pathM / (U * Q * periodS));                   // ENERGY attenuation, e^(−ωx/UQ)
    const trainS = sourceDurationS + SEISMIC.dispersionSPerKm * pathM / 1000;
    const depthM = SEISMIC.depthFraction * lam;
    const energyPerM = SEISMIC.rayleighShare * Es * att / ringM;                      // J per metre of wavefront
    const v = Math.sqrt(2 * energyPerM / (CRUST.rho * U * trainS * depthM));         // ½ρv² × (U τ) × depth = energy per metre
    const strain = v / U;
    return { velocityMs: v, displacementM: v * periodS / (2 * Math.PI), strain, stressPa: CRUST.mu * strain,
             trainS, periodS, arrivalS: pathM / U, attenuation: att, ringM, energyPerM, pathKm: pathM / 1000 };
}
/**
 * Vertical ground displacement (m) at time t at a place whose surface-wave
 * numbers are `w` (one `surfaceWaveAt`/`at()` result): an oscillation at the
 * source period under a raised-cosine envelope that opens when the train
 * arrives and closes when it has passed. A DRAWING of the train (the real
 * seismogram is dispersed, longest periods first); its peak is the model's.
 */
export function rippleM(w, t) {
    const u = t - w.arrivalS;
    if (!(u >= 0) || u > w.trainS) return 0;
    return w.displacementM * Math.sin(Math.PI * u / w.trainS) ** 2 * Math.sin(2 * Math.PI * u / w.periodS);
}
/** How much the stage magnifies the ground's shaking so it can be seen at all (DISPLAY; printed beside it). */
export const SHAKE_DRAWN_X = 1000;
/** The near field (km): inside it the ground is excavated, not shaken. */
export const nearFieldKm = (transientKm) => SEISMIC.nearFieldRadii * transientKm / 2;

/**
 * A modern earthquake through the SAME model, for comparison. Rupture duration
 * grows with magnitude (log10 τ ≈ 0.5 M − 2.3: ~160 s for M 9, ~16 s for M 7 —
 * recalled scaling), and its energy is Gutenberg–Richter's.
 */
export function earthquakeAt(rKm, Mw) {
    const tau = 10 ** (0.5 * Mw - 2.3);
    return surfaceWaveAt(rKm / R_EARTH_KM, { Es: energyFromMagnitude(Mw), sourceDurationS: tau });
}
/**
 * The distance (km) at which an earthquake of magnitude Mw shakes the ground
 * as hard (same peak velocity) as `velocityMs`. Null if it never does
 * (beyond 20 km even directly above it).
 */
export function equivalentDistanceKm(velocityMs, Mw) {
    let lo = 20, hi = HALF_CIRCUMFERENCE_KM * 0.95;
    if (earthquakeAt(lo, Mw).velocityMs < velocityMs) return null;
    if (earthquakeAt(hi, Mw).velocityMs > velocityMs) return hi;
    for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (earthquakeAt(m, Mw).velocityMs > velocityMs) lo = m; else hi = m; }
    return Math.sqrt(lo * hi);
}

// ── the bundle the page and the stage read ──────────────────────────────────
/**
 * The earthquake of one impact. `fwd` is impact-model.js `forward()`;
 * `sourceDurationS` is how long the crater takes to open (scene-model's
 * `timeline().formS`, passed in so this module carries no crater sketch).
 */
export function impactQuake(fwd, { sourceDurationS, efficiency = SEISMIC.efficiency } = {}) {
    const Es = seismicEnergy(fwd.energyJ, efficiency);
    const M = seismicMagnitude(fwd.energyJ);
    return {
        Es, magnitude: M, momentEquivalent: magnitudeFromEnergy(Es), sourceDurationS, periodS: sourcePeriodS(sourceDurationS),
        nearFieldKm: nearFieldKm(fwd.transientKm), efficiency, efficiencyRange: SEISMIC.efficiencyRange,
        at(rKm, { orbit = 1, eff = efficiency } = {}) {
            const sw = surfaceWaveAt(rKm / R_EARTH_KM, { Es: seismicEnergy(fwd.energyJ, eff), sourceDurationS, orbit });
            const Meff = effectiveMagnitude(M, rKm);
            const deg = rKm / R_EARTH_KM * 180 / Math.PI;
            return { rKm, nearField: rKm < this.nearFieldKm, ...sw, Meff, intensity: mercalli(Meff),
                     pS: arrivalS('P', Math.min(180, deg)), sS: arrivalS('S', Math.min(180, deg)), rS: arrivalS('R', Math.min(180, deg)) };
        },
    };
}
export { SCALING };
