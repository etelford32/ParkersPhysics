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
 * The Deccan's volume and dates and the triggering levels are checked row by
 * row in DECCAN_RECORD / TRIGGERING against search results quoting the papers
 * ('search'); the magma's thermal constants are still from memory.
 *
 * Also here: the crater's OWN volcano — the melt sheet it made in minutes
 * (impact-model.js `meltVolume`), set beside the Deccan for scale.
 */

import { PALEO_SITES } from './paleo-sites.js';
import { impactQuake, equivalentDistanceKm, HALF_CIRCUMFERENCE_KM, SEISMIC, CRUST } from './seismic.js';

/**
 * What the published record says, ONE ROW PER NUMBER (2026-12-14). Every
 * paper host was egress-blocked, so nothing was read from a paper's own page:
 * `'search'` = confirmed in a search result quoting the source, `false` =
 * written from memory. The page prints each row with its badge.
 */
export const DECCAN_RECORD = Object.freeze([
    { id: 'volume', label: 'Volume erupted', value: '0.6–1.3 million km³ (≥ 1 million is the usual figure)', verified: 'search',
      evidence: 'quoted: "eventually erupting 0.6 to 1.3 × 10⁶ km³ of lava" (a PNAS paper); "at least 1 million km³ of basalt"; reviews list 0.25–10 million km³ — the large numbers count eroded and offshore lava differently. The old attribution to Jay & Widdowson 2008 was NOT confirmed (they give 1,000–6,000 km³ per Rajahmundry flow).' },
    { id: 'onset', label: 'Main phase began', value: '~250–400 thousand years before the impact', verified: 'search',
      evidence: 'Schoene et al. 2015 (Science 347:182): U–Pb 66.288 ± 0.027 Ma near the base of the main phase, "just 250,000 years before" the K–Pg boundary; Sprain et al. 2019: Ar–Ar onset ~66.38 Ma, ~300 kyr before; other work 300–400 kyr.' },
    { id: 'duration', label: 'How long', value: '80–90 % of the volume in 753 ± 38 thousand years', verified: 'search',
      evidence: 'Schoene et al. 2015: "753 ± 38 ky for an estimated 80 to 90% of the total eruptive volume".' },
    { id: 'pulses-upb', label: 'U–Pb (zircon) reading', value: 'four pulses, each ≤ 100 kyr; one began tens of thousands of years BEFORE the impact', verified: 'search',
      evidence: 'Schoene et al. 2019 (Science 363:862): "four high-volume eruptive periods … ≤100 kyr each, separated by periods of relative quiescence"; a pulse (Poladpur, 66.1–66.0 Ma) "initiating tens of thousands of years prior to both the bolide impact and extinction".' },
    { id: 'share-arar', label: 'Ar–Ar (plagioclase) reading', value: 'more than 75 % of the volume within ~650 kyr around or after the impact; the rate may have risen after it', verified: 'search',
      evidence: 'Sprain et al. 2019 (Science 363:866): ">75% of the DT volume erupted within ~650,000 years around or after the KPB … the mean extrusion rate may have increased after the KPB"; earlier time scales had ~80 % BEFORE.' },
    { id: 'resolution', label: 'What the dating can resolve', value: '± ~30 thousand years for one date (U–Pb, internal 2σ)', verified: 'search',
      evidence: 'Schoene et al. 2015 DEC13-30: 66.288 ± 0.027 (internal) / 0.047 / 0.085 Ma. A rate change faster than a few ×10⁴ years cannot be seen; a later evaluation (Geochronology preprint) says the two data sets\' rate changes have "frequently" been misread.' },
    { id: 'richards', label: 'The triggering hypothesis', value: 'seismic energy density 0.1–1 J/m³ through the upper ~200 km; an Mw > 10 equivalent', verified: 'search',
      evidence: 'Richards et al. 2015 (GSA Bull. 127:1507), abstract: "seismic energy densities of order 0.1–1.0 J/m³ throughout the upper ∼200 km of Earth\'s mantle"; margin collapses imply "the equivalent of a Mw > 10 event". The Wai Subgroup is their candidate for the triggered eruptions.' },
    { id: 'magma', label: 'Magma heat (density, temperature, heat capacity, latent heat)', value: '2800 kg/m³, 1450 K, 1200 J/kg/K, 400 kJ/kg', verified: false,
      evidence: 'textbook basalt values written from memory; the energy argument survives any of them by orders of magnitude (gated).' },
]);

export const DECCAN = Object.freeze({
    verified: false,             // per row in DECCAN_RECORD; the thermal constants below are still from memory
    volumeKm3: 1.0e6, volumeRangeKm3: Object.freeze([0.6e6, 1.3e6]),
    magmaDensity: 2800,          // kg/m³, basalt
    eruptionTempK: 1450, ambientK: 290,
    heatCapacity: 1200,          // J kg⁻¹ K⁻¹, basaltic melt
    latentHeat: 4.0e5,           // J/kg
    onsetBeforeKyr: 300, onsetRangeKyr: Object.freeze([250, 400]),   // main phase under way this long before the K–Pg
    datingResolutionKyr: 30,     // one U–Pb date's internal 2σ near 66 Ma (Schoene 2015: ±27 kyr)
    shareAfterArAr: 0.75,        // Sprain 2019: > 75 % "around or after" the boundary
    uPbLargestPulseBefore: true, // Schoene 2019: a pulse begins tens of kyr BEFORE the boundary
    richardsEnergyDensityJm3: Object.freeze([0.1, 1.0]),
});

/**
 * Dynamic stresses at which modern earthquakes have been followed by activity
 * far away. A SCALE to read the impact's shaking against, not a threshold a
 * volcano obeys. Each range 'search'-checked (2026-12-14):
 *  - remote earthquakes: van der Elst & Brodsky 2010 found minimum triggering
 *    stresses of ~0.1 kPa (globally) to ~90 kPa (Japan); tremor ~8 kPa.
 *  - far-field eruptions: Manga & Brodsky 2006 (Annu. Rev.): the stresses
 *    earthquakes bring are "typically 10⁻²–10⁻¹ MPa", reaching "a few MPa".
 * The recalled 0.1–1 MPa "volcanic unrest" band it replaced was NOT confirmed,
 * and the Deccan's 0.15 MPa now reads ABOVE the typical band.
 */
export const TRIGGERING = Object.freeze({
    verified: 'search',
    remoteSeismicityPa: Object.freeze([1e2, 9e4]),
    eruptionTypicalPa: Object.freeze([1e4, 1e5]),
    eruptionMaxPa: 3e6,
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
        // ½ρv² in the surface-wave layer at the Deccan — the quantity Richards et al. 2015 quote (0.1–1 J/m³)
        energyDensityJm3: 0.5 * CRUST.rho * at.velocityMs ** 2,
        energyDensityRangeJm3: [0.5 * CRUST.rho * lo.velocityMs ** 2, 0.5 * CRUST.rho * hi.velocityMs ** 2],
        antipodeGain: antipode.velocityMs / at.velocityMs,
        equivalent: { m9Km: equivalentDistanceKm(at.velocityMs, 9), m8Km: equivalentDistanceKm(at.velocityMs, 8), m7Km: equivalentDistanceKm(at.velocityMs, 7) },
        triggering: {
            aboveRemoteSeismicity: at.stressPa / TRIGGERING.remoteSeismicityPa[1],
            overTypicalEruption: at.stressPa / TRIGGERING.eruptionTypicalPa[1],
            belowEruptionMax: at.stressPa < TRIGGERING.eruptionMaxPa,
            globalFloorPa: floor.stressPa, globalFloorKm: floor.rKm,
        },
        energy: {
            impactJ: fwd.energyJ, seismicJ: q.Es, deccanHeatJ: heat, deccanHeatRangeJ: heatRange,
            interceptedJ: intercepted, heatOverImpact: heat / fwd.energyJ, heatOverIntercepted: heat / intercepted, regionKm,
        },
        melt: { craterKm3: fwd.meltKm3, deccanKm3: DECCAN.volumeKm3, share: fwd.meltKm3 / DECCAN.volumeKm3 },
        clock: { onsetBeforeKyr: DECCAN.onsetBeforeKyr, onsetRangeKyr: DECCAN.onsetRangeKyr, resolutionKyr: DECCAN.datingResolutionKyr },
        richards: { energyDensityJm3: DECCAN.richardsEnergyDensityJm3 },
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
          found: `The main phase was already under way ${DECCAN.onsetRangeKyr[0]}–${DECCAN.onsetRangeKyr[1]} thousand years before the impact (U–Pb and Ar–Ar agree on that), so the impact did not start it.` },
        { id: 'acceleration', title: 'The shaking sped up eruptions already happening',
          needs: `Dynamic stress high enough to open up a plumbing system already full of magma, and an eruption rate that rises within a few ×10⁴ years — about what one date can resolve (±${DECCAN.datingResolutionKyr} kyr).`,
          found: `The waves reached the Deccan with ~${(a.deccan.stressPa / 1e6).toFixed(2)} MPa of dynamic stress (${(a.stressRangePa[0] / 1e6).toFixed(2)}–${(a.stressRangePa[1] / 1e6).toFixed(1)} across the seismic-efficiency range) — ${a.triggering.overTypicalEruption >= 1 ? `${a.triggering.overTypicalEruption.toFixed(1)}× the top of` : 'inside'} the 0.01–0.1 MPa typical of the earthquakes after which distant volcanoes have erupted, and roughly what a magnitude 9 does ${Math.round((a.equivalent.m9Km ?? 0) / 100) * 100} km away. As energy density that is ~${a.energyDensityJm3.toFixed(1)} J/m³, inside the 0.1–1 J/m³ Richards et al. (2015) estimated. Whether the rate then rose splits the dating: Ar–Ar puts over 75 % of the lava around or after the impact and reads a faster rate after it; U–Pb puts a big pulse tens of thousands of years before it.` },
        { id: 'antipode', title: 'The waves focused on the far side',
          needs: 'A volcanic province at or near the antipode, where the surface waves converge.',
          found: `At 66 Ma the Deccan was ${Math.round(g.deg)}° from the crater, ${Math.round(g.fromAntipodeDeg)}° (${Math.round(g.fromAntipodeKm / 100) * 100} km) short of the antipode. The focus there shook ${a.antipodeGain.toFixed(0)}× harder than the Deccan felt — the Deccan was not where it focused.` },
    ];
}
