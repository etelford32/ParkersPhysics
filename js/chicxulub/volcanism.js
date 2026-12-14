/**
 * chicxulub/volcanism.js — could the impact have set off volcanoes? PURE.
 * Node-gated by tests/chicxulub.mjs §14.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * THE QUESTION IS INTERPRETIVE, THE NUMBERS UNDER IT ARE NOT. The Deccan
 * Traps — a million cubic kilometres of basalt in western India — were
 * erupting across the K–Pg boundary, and the idea that the impact's shaking
 * made them erupt faster (Richards et al. 2015, GSA Bulletin) is a real,
 * unsettled hypothesis. This module does not decide it. It computes the four
 * things that bound it, each from the rest of the reconstruction:
 *
 *   1. WHERE India was. The plate model (paleo-sites.js, generated) puts the
 *      Deccan 129° from the crater at 66 Ma — 51° short of the antipode, so
 *      "the waves focused on the far side and broke it open" does not fit the
 *      Deccan; the gain at the Deccan against the antipode is computed below.
 *   2. HOW HARD it shook there (seismic.js): peak ground velocity and
 *      dynamic stress, and — the robust form, because the model's recalled
 *      coefficients cancel — the modern earthquake that would shake the
 *      Deccan as hard, run through the SAME model.
 *   3. THE ENERGY. The heat carried by the Deccan's magma dwarfs the energy
 *      the waves brought to India by ~10⁸ and the impact's whole kinetic
 *      energy several-fold. An impact cannot MAKE a large igneous province;
 *      at most it can release magma that a mantle plume had already made.
 *   4. THE CLOCK. The eruptions began hundreds of thousands of years BEFORE
 *      the impact (so the impact did not start them), and the dating cannot
 *      resolve a change much finer than ~10 kyr — so "faster after" is a
 *      claim about rates over tens of thousands of years, which the two
 *      published chronologies (Ar–Ar and U–Pb) do not yet agree on.
 *
 * Every number about the Deccan is RECALLED (`DECCAN.verified: false`); the
 * triggering levels are recalled ranges from studies of modern earthquakes,
 * offered as a scale, not a threshold the volcano knows about.
 *
 * Also here: the crater's OWN volcano — the melt sheet it made in minutes
 * (impact-model.js `meltVolume`), set beside the Deccan for scale.
 */

import { PALEO_SITES } from './paleo-sites.js';
import { impactQuake, equivalentDistanceKm, HALF_CIRCUMFERENCE_KM, SEISMIC } from './seismic.js';

export const DECCAN = Object.freeze({
    verified: false,
    source: 'recalled: Jay & Widdowson 2008 (volume); Renne et al. 2015, Sprain et al. 2019 (Ar–Ar), Schoene et al. 2019 (U–Pb) (timing); Richards et al. 2015 (the triggering hypothesis)',
    volumeKm3: 1.0e6, volumeRangeKm3: Object.freeze([0.5e6, 1.5e6]),
    magmaDensity: 2800,          // kg/m³, basalt
    eruptionTempK: 1450, ambientK: 290,
    heatCapacity: 1200,          // J kg⁻¹ K⁻¹, basaltic melt
    latentHeat: 4.0e5,           // J/kg
    onsetBeforeKyr: 300, onsetRangeKyr: Object.freeze([250, 600]),   // eruptions under way this long before the K–Pg
    datingResolutionKyr: 10,     // the finest change either chronology can resolve near 66 Ma (order of)
    shareAfterArAr: 0.7,         // Ar–Ar: most of the volume (the Wadi subgroup) after the boundary
    uPbLargestPulseBefore: true, // U–Pb: the largest pulse starts tens of kyr BEFORE the boundary
});

/**
 * Dynamic stresses at which modern earthquakes have been followed by activity
 * far away (recalled ranges, verified: false). A SCALE to read the impact's
 * shaking against, not a threshold a volcano obeys.
 */
export const TRIGGERING = Object.freeze({
    verified: false,
    remoteSeismicityPa: Object.freeze([1e3, 1e4]),    // remotely triggered earthquakes: from ~1–10 kPa
    volcanicUnrestPa: Object.freeze([1e5, 1e6]),       // unrest at volcanoes after large earthquakes: ~0.1–1 MPa
    richards2015Pa: Object.freeze([1e5, 1e6]),         // the dynamic stress Richards et al. 2015 estimated at the Deccan
});

/** How much more energy the waves carry at the top of the seismic-efficiency range than at its centre. */
export const SEISMIC_MAX_FACTOR = SEISMIC.efficiencyRange[1] / SEISMIC.efficiency;

/** Heat (J) carried by a volume of basalt magma above ambient, melt included. */
export function magmaHeatJ(volumeKm3 = DECCAN.volumeKm3) {
    const D = DECCAN, mass = volumeKm3 * 1e9 * D.magmaDensity;
    return mass * (D.heatCapacity * (D.eruptionTempK - D.ambientK) + D.latentHeat);
}

/** The Deccan seen from the crater at 66 Ma (the plate model's numbers). */
export function deccanGeometry() {
    const s = PALEO_SITES.deccan;
    const rKm = s.distance66Km, deg = rKm / HALF_CIRCUMFERENCE_KM * 180;
    return { rKm, deg, bearingDeg: s.bearing66Deg, fromAntipodeDeg: 180 - deg, fromAntipodeKm: HALF_CIRCUMFERENCE_KM - rKm,
             today: s.today, at66: s.at66, plate: s.plate, plateName: s.plateName };
}

/**
 * Everything the page says about volcanoes, for one impact. `fwd` is
 * impact-model.js `forward()`, `sourceDurationS` the crater's opening time.
 * `regionKm` is the width of the Deccan's magma province taken to intercept
 * the waves (for the energy that reached it).
 */
export function volcanismAssessment(fwd, { sourceDurationS, regionKm = 1000 } = {}) {
    const q = impactQuake(fwd, { sourceDurationS });
    const g = deccanGeometry();
    const at = q.at(g.rKm), antipode = q.at(HALF_CIRCUMFERENCE_KM);
    const lo = q.at(g.rKm, { eff: q.efficiencyRange[0] }), hi = q.at(g.rKm, { eff: q.efficiencyRange[1] });
    // the weakest shaking anywhere on the planet beyond the near field (the global floor)
    let floor = { velocityMs: Infinity };
    for (let r = 500; r <= HALF_CIRCUMFERENCE_KM; r += 100) { const a = q.at(r); if (a.velocityMs < floor.velocityMs) floor = a; }
    const heat = magmaHeatJ(), heatRange = DECCAN.volumeRangeKm3.map(magmaHeatJ);
    const intercepted = at.energyPerM * regionKm * 1000;               // J that crossed a regionKm-wide strip of the Deccan
    return {
        quake: q, geometry: g, deccan: at, antipode, floor,
        stressRangePa: [lo.stressPa, hi.stressPa],
        antipodeGain: antipode.velocityMs / at.velocityMs,
        equivalent: { m9Km: equivalentDistanceKm(at.velocityMs, 9), m8Km: equivalentDistanceKm(at.velocityMs, 8), m7Km: equivalentDistanceKm(at.velocityMs, 7) },
        triggering: {
            aboveRemoteSeismicity: at.stressPa / TRIGGERING.remoteSeismicityPa[1],
            inVolcanicUnrestRange: at.stressPa >= TRIGGERING.volcanicUnrestPa[0] && at.stressPa <= TRIGGERING.volcanicUnrestPa[1],
            globalFloorPa: floor.stressPa, globalFloorKm: floor.rKm,
        },
        energy: {
            impactJ: fwd.energyJ, seismicJ: q.Es, deccanHeatJ: heat, deccanHeatRangeJ: heatRange,
            interceptedJ: intercepted, heatOverImpact: heat / fwd.energyJ, heatOverIntercepted: heat / intercepted, regionKm,
        },
        melt: { craterKm3: fwd.meltKm3, deccanKm3: DECCAN.volumeKm3, share: fwd.meltKm3 / DECCAN.volumeKm3 },
        clock: { onsetBeforeKyr: DECCAN.onsetBeforeKyr, onsetRangeKyr: DECCAN.onsetRangeKyr, resolutionKyr: DECCAN.datingResolutionKyr },
    };
}

/**
 * The three readings, as data. Each says what it needs and what this page
 * measured for it; none is marked "true". `a` is volcanismAssessment().
 */
export function readings(a) {
    const g = a.geometry;
    return [
        { id: 'coincidence', title: 'Coincidence in time',
          needs: 'Two independent catastrophes in the same few hundred thousand years.',
          found: `The eruptions were already under way about ${DECCAN.onsetBeforeKyr} thousand years before the impact (${DECCAN.onsetRangeKyr[0]}–${DECCAN.onsetRangeKyr[1]} in the published dates), so the impact did not start them.` },
        { id: 'acceleration', title: 'The shaking sped up eruptions already happening',
          needs: 'Dynamic stress high enough to open up a plumbing system already full of magma, and an eruption rate that rises within ~10⁴ years.',
          found: `The waves reached the Deccan with ~${(a.deccan.stressPa / 1e6).toFixed(2)} MPa of dynamic stress (${(a.stressRangePa[0] / 1e6).toFixed(2)}–${(a.stressRangePa[1] / 1e6).toFixed(1)} across the seismic-efficiency range)${a.triggering.inVolcanicUnrestRange ? ' — inside the range at which volcanoes near large modern earthquakes have stirred' : ''}, roughly what a magnitude 9 earthquake does ${Math.round((a.equivalent.m9Km ?? 0) / 100) * 100} km away. Whether the eruption rate then rose is a question for the dating, and the two chronologies do not yet agree.` },
        { id: 'antipode', title: 'The waves focused on the far side',
          needs: 'A volcanic province at or near the antipode, where the surface waves converge.',
          found: `At 66 Ma the Deccan was ${Math.round(g.deg)}° from the crater, ${Math.round(g.fromAntipodeDeg)}° (${Math.round(g.fromAntipodeKm / 100) * 100} km) short of the antipode. The focus there shook ${a.antipodeGain.toFixed(0)}× harder than the Deccan felt — the Deccan was not where it focused.` },
    ];
}
