/**
 * chicxulub/observations.js — what is KNOWN about the Chicxulub impact (PURE data).
 * ═══════════════════════════════════════════════════════════════════════════
 * The ONE table of evidence the reconstruction reads. Every entry carries:
 *
 *   value / lo / hi / sigma   the number and its stated range
 *   kind      'measured'  — read off the rock (seismic images, cores, layers)
 *             'inferred'  — a published MODEL result (hydrocode, GCM); it is a
 *                           target to compare with, never a measurement
 *   source    the publication
 *   verified  HOW IT WAS CHECKED, strongest first (2026-12-27 pass):
 *             true        — read in the paper that reports it (`readIn`)
 *             'quoted'    — read in a paper that quotes the original (`readIn`
 *                           is the paper read, `source` the original)
 *             'search'    — seen only in a search result quoting the source
 *             false       — RECALLED from the literature, not checked
 *             A row is only as good as the WEAKEST number it displays: 14 km
 *             seen in a search result beside a density from memory is not
 *             'read'. `says` is what the paper has, in our words. Every `true`
 *             and 'quoted' row carries both (gated), and PAPERS is the list
 *             of what was actually opened. Flipping a flag means opening the
 *             paper and writing down where the number stands.
 *
 * data/chicxulub/SOURCES.md is the prose version, with what is still missing.
 * tests/chicxulub.mjs pins the internal consistency of this table (ranges
 * ordered, every row flagged, the Ir bookkeeping).
 */

const row = (o) => Object.freeze(o);

/** The papers that were OPENED for this table (not merely cited), with a link a reader can follow. */
export const PAPERS = Object.freeze({
    bardeen2017: row({ cite: 'Bardeen et al. 2017, PNAS 114', url: 'https://doi.org/10.1073/pnas.1708980114' }),
    carry2012: row({ cite: 'Carry 2012, Planet. Space Sci. (arXiv copy)', url: 'https://arxiv.org/abs/1203.4336' }),
    chiarenza2020: row({ cite: 'Chiarenza et al. 2020, PNAS 117', url: 'https://doi.org/10.1073/pnas.2006087117' }),
    collins2005: row({ cite: 'Collins, Melosh & Marcus 2005, Meteorit. Planet. Sci. 40', url: 'https://impact.ese.ic.ac.uk/static/effects.pdf' }),
    collins2020: row({ cite: 'Collins et al. 2020, Nat. Commun. 11, 1480', url: 'https://doi.org/10.1038/s41467-020-15269-x' }),
    depalma2019: row({ cite: 'DePalma et al. 2019, PNAS 116', url: 'https://doi.org/10.1073/pnas.1817407116' }),
    during2022: row({ cite: 'During et al. 2022, Nature 603', url: 'https://doi.org/10.1038/s41586-022-04446-1' }),
    goderis2021: row({ cite: 'Goderis et al. 2021, Sci. Adv. 7', url: 'https://doi.org/10.1126/sciadv.abe3647' }),
    gulick2019: row({ cite: 'Gulick et al. 2019, PNAS 116', url: 'https://doi.org/10.1073/pnas.1909479116' }),
    gulick2017: row({ cite: 'Gulick et al. 2017, Proc. IODP 364 (the drilling expedition\'s report)', url: 'https://doi.org/10.14379/iodp.proc.364.2017' }),
    kaiho2016: row({ cite: 'Kaiho et al. 2016, Sci. Rep. 6', url: 'https://doi.org/10.1038/srep28427' }),
    lowery2018: row({ cite: 'Lowery et al. 2018, Nature 558', url: 'https://doi.org/10.1038/s41586-018-0163-6' }),
    nesvorny2021: row({ cite: 'Nesvorný, Bottke & Marchi 2021, Icarus (arXiv copy)', url: 'https://arxiv.org/abs/2107.03458' }),
    tabor2019: row({ cite: 'Tabor et al. 2019, the soot run\'s output (PANGAEA)', url: 'https://doi.org/10.1594/PANGAEA.909529' }),
    morgan2022: row({ cite: 'Morgan et al. 2022, Nat. Rev. Earth Environ. 3, 338 (accepted copy)', url: 'https://doi.org/10.1038/s43017-022-00283-y' }),
    rodiouchkina2025: row({ cite: 'Rodiouchkina et al. 2025, Nat. Commun. 16', url: 'https://doi.org/10.1038/s41467-024-55145-6' }),
    toon2016: row({ cite: 'Toon, Bardeen & Garcia 2016, Atmos. Chem. Phys. 16', url: 'https://doi.org/10.5194/acp-16-13185-2016' }),
    wilf2023: row({ cite: 'Wilf et al. 2023, Cambridge Prisms: Extinction 1', url: 'https://doi.org/10.1017/ext.2023.13' }),
});

// ── 1. The structure ────────────────────────────────────────────────────────
export const CRATER = Object.freeze({
    centre: row({
        latDeg: 21 + 20 / 60, lonDeg: -(89 + 30 / 60), kind: 'measured',
        source: 'Impact Earth / crater listings (N 21°20′, W 89°30′)', verified: 'search',
    }),
    rimDiameterKm: row({
        value: 190, lo: 180, hi: 200, kind: 'measured',
        source: 'Morgan et al. 1997; Gulick et al. 2008 (seismic reflection, 1996 + 2005 surveys)',
        verified: true, readIn: 'gulick2019', says: 'the "∼200-km-diameter Chicxulub impact structure"; Kring et al. 2020 (also read) has a ~180 km peak-ring crater inside a ~240 km multi-ring basin',
        note: 'Outer rim. Which ring is "the" rim is a real ambiguity: 150 km is also quoted.',
    }),
    innerRimDiameterKm: row({
        value: 155, lo: 140, hi: 170, kind: 'measured',
        source: 'Gulick et al. 2013 (topographic inner rim)', verified: 'search',
    }),
    peakRingDiameterKm: row({
        value: 85, lo: 80, hi: 90, kind: 'measured',
        source: 'Morgan et al. 1997 (~80 km); Rae et al. 2019 (80–90 km, up to 400 m relief)',
        verified: 'quoted', readIn: 'goderis2021', says: 'a uniquely preserved peak ring, 80 to 90 km in diameter',
    }),
    transientCavityDiameterKm: row({
        value: 90, lo: 80, hi: 100, kind: 'inferred',
        source: 'Collins et al. 2020 (80–83 km at 12 km/s, 81–84 km at 20 km/s, for 45–60°); Artemieva & Morgan 2017 (90–100 km); Gulick et al. 2019 (100 km)',
        verified: true, readIn: 'collins2020', says: 'supplementary Table 1; the other two were read in Rodiouchkina et al. 2025 and in Gulick et al. 2019',
        note: 'Reconstructed, not observed. NOT used as a constraint.',
    }),
    mohoUpliftKm: row({
        value: 1.75, lo: 1.5, hi: 2, kind: 'measured',
        source: 'Christeson et al. 2009 (seismic travel times)', verified: 'search',
    }),
    burialDepthKm: row({
        value: 1, lo: 0.6, hi: 1.1, kind: 'measured',
        source: 'Cenozoic carbonate cover: 617 m at the drill site on the peak ring, about 1 km in the middle (Exp. 364 Proceedings; Morgan et al. 2022)',
        verified: true, readIn: 'gulick2017', says: '617.33 m at the drill site; the 1 km in the middle was read off the seismic section in Morgan et al. 2022, Fig. 2',
    }),
    drillSite: row({
        name: 'IODP–ICDP Expedition 364, Hole M0077A',
        latDeg: 21 + 26.996 / 60, lonDeg: -(89 + 56.968 / 60),
        coreTopMbsf: 505.70, coreBottomMbsf: 1334.69,
        suevite: [617.33, 747.02], granitoid: [747.02, 1334.69],
        firstDayDepositM: 130, kind: 'measured',
        source: 'Morgan, Gulick et al., Exp. 364 Proceedings; Gulick et al. 2019 PNAS',
        verified: true, readIn: 'gulick2017', says: 'in 19.8 m of water; crater rock from 617.33 to 747.02 m below the sea floor, granite from there to the bottom at 1334.69 m',
    }),
    firstDayM: row({
        value: 130, kind: 'measured', source: 'Gulick et al. 2019 PNAS (melt rock and broken rock laid on the peak ring in the first day)',
        verified: true, readIn: 'gulick2019', says: '~130 m on the first day of the Cenozoic; the lowest ~40 m of it within minutes',
    }),
    resurgeMin: row({
        lo: 30, hi: 60, kind: 'inferred', source: 'Gulick et al. 2019 PNAS (the sea back over the peak ring, from a dam-break estimate)',
        verified: true, readIn: 'gulick2019', says: 'full resurge 30 to 60 minutes after the impact, for water deeper than 1 km at the rim',
        note: 'HELD OUT: this page\'s own flood was worked out without it, and is quicker. Its sea is over the ring about 21 minutes after the impact.',
    }),
});

// ── 2. When ─────────────────────────────────────────────────────────────────
export const AGE = Object.freeze({
    ma: row({
        value: 66.043, sigma: 0.011, kind: 'measured',
        source: 'Renne et al. 2013 Science (⁴⁰Ar/³⁹Ar, tektites vs the boundary)', verified: 'search',
        note: 'The papers read here use 66.02 to 66.05 million years.',
    }),
    season: row({
        value: 'boreal spring', kind: 'measured',
        source: 'During et al. 2022 Nature (fish bone growth at Tanis)',
        verified: true, readIn: 'during2022', says: 'the impact took place during boreal spring; a second study of the same fossils (DePalma et al. 2021, also read) says spring or summer',
    }),
});

// ── 3. The target ───────────────────────────────────────────────────────────
export const TARGET = Object.freeze({
    sedimentThicknessKm: row({
        value: 3, lo: 2.5, hi: 3.5, kind: 'measured',
        source: 'Yucatán platform carbonates + evaporites over granitoid basement',
        verified: true, readIn: 'collins2020', says: 'a sedimentary sequence more than 3 km thick; 3 km in the simulations',
    }),
    lithology: row({
        value: 'marine carbonates and evaporites (anhydrite) over granitoid crust', kind: 'measured',
        source: 'Gulick et al. 2019 PNAS',
        verified: true, readIn: 'gulick2019', says: 'carbonates and evaporites, 30–50 % evaporites — and almost none of those left in the crater\'s rock',
    }),
    crustDensity: row({ value: 2700, kind: 'inferred', source: 'granitoid upper crust', verified: false, note: 'Collins et al. 2020 use 2630.' }),
    waterDepthKm: row({
        value: 1, lo: 0.1, hi: 2, kind: 'inferred',
        source: 'Range et al. 2022 fiducial run (1 km seafloor depth); shallow on the platform, deeper to the NE',
        verified: 'search',
        note: 'Gulick et al. 2019 (read): open to the ocean on the north-north-east, where the water reached about 2 km; shallow to the south and south-west.',
    }),
});

// ── 4. What the impactor left behind ────────────────────────────────────────
export const EARTH_AREA_CM2 = 4 * Math.PI * (6371e5) ** 2;      // 5.10e18 cm²

export const IRIDIUM = Object.freeze({
    fluenceNgCm2: row({
        value: 55, sigma: 3, kind: 'measured',
        source: 'Donaldson & Hildebrand 2001 (mean of 52 marine + non-marine sections)',
        verified: 'quoted', readIn: 'goderis2021', says: 'a mean global fluence of 55 ± 3 ng/cm², calculated from 52 sections',
    }),
    fluenceLowNgCm2: row({
        value: 28, kind: 'measured',
        source: 'Moore & Sharma 2013 LPSC abstract 2431 (revised global Ir fluence)', verified: 'search',
        note: 'A lower published value; the reconstruction reports both.',
    }),
    nearCraterNgCm2: row({
        lo: 10, hi: 45, kind: 'measured', source: 'Goderis et al. 2021 (sites near the crater)',
        verified: true, readIn: 'goderis2021', says: '10 to 45 ng/cm² close to or within the crater; about 20 at the drill site',
    }),
    // Bulk Ir of the candidate impactor classes, ng/g. Compilations differ by ~10 %.
    abundanceNgG: row({
        CM: 595, CI: 470, CV: 760, CO: 735, H: 760, L: 490,
        kind: 'measured', source: 'Wasson & Kallemeyn 1988 (chondrite group means)', verified: false,
    }),
});

export const IMPACTOR_TYPE = Object.freeze([
    row({ evidence: '⁵⁴Cr in boundary sediments', result: 'CM2-type carbonaceous chondrite (~80 % of boundary Cr from the projectile)',
          source: 'Trinquier et al. 2006; Quitté et al. 2007', verified: 'search' }),
    row({ evidence: 'Ru isotopes at three boundary sites', result: 'carbonaceous-type asteroid formed beyond Jupiter; a comet is disfavoured',
          source: 'Fischer-Gödde et al. 2024 Science 385, 752', verified: 'search' }),
    row({ evidence: 'a 2 cm fossil meteorite in a North Pacific boundary core', result: 'carbonaceous chondrite',
          source: 'Kyte 1998 Nature', verified: 'search' }),
    row({ evidence: 'dynamics of the main belt', result: 'main-belt asteroid, ~60 % likely from beyond 2.5 au; bodies over 10 km hit Earth 2–4 times per billion years',
          source: 'Nesvorný, Bottke & Marchi 2021 Icarus',
          verified: true, readIn: 'nesvorny2021', says: '2–4 impacts of bodies over 10 km in 1 Gyr, about half of them dark, primitive asteroids; mean speed at Earth 20.3 km/s, median 19.3' }),
]);

// Bulk density of the candidate body, kg/m³. A CM meteorite is ~2200–2300; a
// CM-like ASTEROID with macroporosity is lower. The hydrocodes use 2630.
export const IMPACTOR_DENSITY = Object.freeze({
    lo: 1400, value: 2200, hi: 2700, hydrocode: 2630, kind: 'inferred',
    source: 'CM meteorites and C-complex asteroids (Carry 2012); Collins et al. 2020 used 2630',
    verified: true, readIn: 'carry2012', says: 'CM meteorites 2250 ± 80 kg/m³ (33 samples); most C-complex asteroids between about 1300 and 2900',
});

// ── 5. Published trajectory and impactor reconstructions (MODEL results) ────
export const TRAJECTORY = Object.freeze({
    angleDeg: row({
        lo: 45, hi: 60, kind: 'inferred',
        source: 'Collins et al. 2020 Nature Communications 11, 1480 (iSALE-3D vs crater asymmetry)',
        verified: true, readIn: 'collins2020', says: 'a steeply inclined impact, 45–60° to the horizontal; several lines of evidence rule out less than 30°',
    }),
    fromAzimuthDeg: row({
        value: 45, lo: 15, hi: 75, kind: 'inferred',
        source: 'Collins et al. 2020: "from the northeast"', verified: true, readIn: 'collins2020', says: 'the implied direction of impact is northeast to southwest',
        note: 'The compass direction is published; the ±30° width is OUR reading of "northeast".',
    }),
    evidence: row({
        value: 'peak-ring centre offset downrange (~5 % of the crater diameter), mantle-uplift centre offset uprange; no gap in the peak ring',
        source: 'Collins et al. 2020', verified: true, readIn: 'collins2020', says: 'about 5 % of the crater diameter in all three oblique runs',
    }),
    peakRingOffsetKm: row({
        value: 7.6, kind: 'measured', source: 'Collins et al. 2020, supplementary Fig. 1 (from the gravity low inside the crater)',
        verified: true, readIn: 'collins2020', says: 'the ring\'s centre is about 7.6 km south-west of the crater\'s',
        note: 'South-west, down the asteroid\'s path. Their 60° runs give 5.0 and 5.2 km the same way.',
    }),
    mantleOffsetKm: row({
        value: 9.3, kind: 'measured', source: 'Collins et al. 2020, supplementary Fig. 1 (after Christeson et al. 2009)',
        verified: true, readIn: 'collins2020', says: 'the centre of the mantle uplift is 9.3 km north-north-east of the crater\'s',
        note: 'North-north-east, back up the path. Their 60° runs give 2.7 and 7.9 km the same way.',
    }),
});

export const PUBLISHED_IMPACTORS = Object.freeze([
    row({ label: 'Collins 2020 (3-D, slower)', diameterKm: 17, speedKms: 12, angleDeg: 60, density: 2630,
          source: 'Collins et al. 2020', verified: true, readIn: 'collins2020', says: 'supplementary Table 1: radius 8.5 km at 12 km/s and 60°, 2630 kg/m³' }),
    row({ label: 'Collins 2020 (3-D, faster)', diameterKm: 13, speedKms: 20, angleDeg: 60, density: 2630,
          source: 'Collins et al. 2020', verified: true, readIn: 'collins2020', says: 'supplementary Table 1: radius 6.5 km at 20 km/s and 60°, for the same crater' }),
    row({ label: 'Range 2022 (tsunami)', diameterKm: 14, speedKms: 12, angleDeg: 90, density: 2650,
          source: 'Range et al. 2022 AGU Advances', verified: 'search',
          note: '14 km and 12 km/s confirmed; angle and density recalled.' }),
    row({ label: 'Artemieva & Morgan 2017', diameterKm: 12, speedKms: 18, angleDeg: 60, density: 2630,
          source: 'Artemieva & Morgan 2017 GRL', verified: 'search',
          note: '12 km is the press release\'s. Rodiouchkina et al. 2025 (read) list this run as 10 km at 18 km/s and 60°. Density recalled.' }),
]);

/** ½mv² of a sphere, J. */
const kineticJ = (q) => Math.PI / 12 * q.density * (q.diameterKm * 1000) ** 3 * (q.speedKms * 1000) ** 2;
export const ENERGY = Object.freeze({
    // The spread of the published impactors' own energies, worked out from the rows above plus Collins et al.'s 45° run at 20 km/s (14 km).
    joules: row({ lo: Math.min(...PUBLISHED_IMPACTORS.map(kineticJ)), hi: kineticJ({ diameterKm: 14, speedKms: 20, density: 2630 }), kind: 'inferred',
        source: 'worked out here (½mv²) from the size, speed and density of the published impactors', verified: 'search',
        note: 'From Range et al. 2022 at the low end to Collins et al. 2020\'s 45° run at 20 km/s. Reviews round to "about 10²³ J" (Morgan et al. 2022); 4×10²³ is also widely quoted.' }),
    seismicMw: row({ lo: 10, hi: 11.5, kind: 'inferred',
        source: 'studies cited in DePalma et al. 2019 PNAS', verified: 'quoted', readIn: 'depalma2019', says: 'moment magnitude in the range of ~10 to 11.5 (their summary says 10 to 11)' }),
});

// ── 6. Ejecta ───────────────────────────────────────────────────────────────
// Coordinates are present-day and approximate; `distanceKm` is computed from
// them by the kernel (present separation — Haiti has since moved with the
// Caribbean plate, so its K–Pg distance was somewhat different).
export const EJECTA_SITES = Object.freeze([
    row({ name: 'Beloc, Haiti', latDeg: 18.4, lonDeg: -72.6, thicknessM: 0.46, hiM: 1.25,
          source: 'Kring (LPI): primary deposit ~46 cm; reworked up to 125 cm', verified: 'search', coordsVerified: false }),
    row({ name: 'El Mimbral, NE Mexico', latDeg: 23.2, lonDeg: -98.7, thicknessM: 0.5, loM: 0, hiM: 1.0,
          source: 'NE Mexico spherule beds 0–1.0 m', verified: 'search', coordsVerified: false,
          fit: true, logSigma: Math.LN2,          // a factor of two: the range is 0–1 m
          note: 'The search confirmed 0–1 m for NE Mexico, not this named section.' }),
    row({ name: 'Raton Basin, USA', latDeg: 37.0, lonDeg: -104.5, thicknessM: 0.015,
          source: 'boundary claystone 1–2 cm thick (USGS and New Mexico Geological Society descriptions)', verified: 'search', coordsVerified: false,
          // The factor of 2.5 was set when the thickness was recalled. It is now confirmed, and the width is LEFT ALONE: it still has to
          // cover how well a blanket law holds 2,260 km out. MEASURED: a factor of 2 would move the median body from 16.5 to 16.1 km.
          fit: true, logSigma: Math.log(2.5) }),
    // The lower, spherule-bearing half of the two-part layer — the thrown-out rock. The upper half (4 mm to ~1 cm, the iridium) is the
    // global fallout and is not what the blanket law describes. HELD OUT, never fitted (constraints.js).
    row({ name: 'Tanis, North Dakota', latDeg: 46.0, lonDeg: -103.4, thicknessM: 0.011, loM: 0.007, hiM: 0.017,
          source: 'DePalma et al. 2019 PNAS (lower layer, south-western North Dakota)',
          verified: true, readIn: 'depalma2019', says: 'the lower layer, mostly spherules, varies from 0.7 to 1.7 cm in south-western North Dakota', coordsVerified: false,
          note: 'HELD OUT: the reconstruction never saw this one. The river bank itself is a surge deposit, not a settled layer.' }),
]);
export const DISTAL_LAYER = row({
    thicknessMm: 3, beyondKm: 5000, kind: 'measured',
    source: 'Hildebrand; Morgan et al. 2022 — a ~3 mm global clay with spherules, shocked minerals and the Ir peak',
    verified: 'quoted', readIn: 'goderis2021', says: 'about 3 mm of reddish clay at sites more than 5000 km away; Gulick et al. 2019 has 2 to 3 mm beyond 6000 km',
});

// Peak-ring basins: ring diameter ≈ half the rim diameter (lunar and terrestrial
// basins). A recalled rule of thumb — used ONLY as a held-out test.
export const PEAK_RING_RATIO = row({ value: 0.5, kind: 'inferred', source: 'peak-ring basin morphometry (Pike & Spudis 1987; Baker et al. 2011)', verified: 'search',
    note: 'A search result has the main rim at about twice the peak ring, and Baker et al. 2011 finding that the ratio changes with size.' });

// ── 7. Ocean ────────────────────────────────────────────────────────────────
export const TSUNAMI = Object.freeze({
    earlyWave: row({ heightKm: 4.5, atMin: 2.5, kind: 'inferred', source: 'Range et al. 2022 (ejecta-curtain wave)', verified: 'search' }),
    ringWave: row({ heightKm: 1.5, atMin: 10, radiusKm: 220, kind: 'inferred', source: 'Range et al. 2022', verified: 'search' }),
    gulfOpenOceanM: row({ lo: 100, kind: 'inferred', source: 'Range et al. 2022 (>100 m in the Gulf of Mexico)', verified: 'search' }),
    farCoastsM: row({ lo: 10, kind: 'inferred', source: 'Range et al. 2022 (>10 m on most N. Atlantic and S. Pacific coasts)', verified: 'search' }),
    energyVs2004: row({ value: 30000, kind: 'inferred', source: 'Range et al. 2022', verified: 'search' }),
    ringWidthKm: row({ value: 50, kind: 'inferred', source: 'NOAA PMEL\'s summary of Range et al. 2022 ("about 50 km wide" at 10 min)', verified: 'search' }),
    gulfOneHourM: row({ lo: 100, hi: 300, kind: 'inferred', source: 'Range et al. 2022: open-sea height in the Gulf one hour after impact — more than 100 m (University of Michigan release) or 300 m (AGU release)', verified: 'search',
        note: 'The two press releases give different numbers; the paper was not read.' }),
    coastFlowMs: row({ lo: 1, kind: 'inferred', source: 'Range et al. 2022 plain-language summary: offshore flow faster than 1 m/s near most North Atlantic and South Pacific coasts', verified: 'search' }),
});

// ── 8. Atmosphere and climate (GCM results — targets, never measurements) ───
export const VOLATILES = Object.freeze({
    sulfurGt: row({ value: 67, sigma: 39, kind: 'measured', source: 'Rodiouchkina et al. 2025 Nature Communications (sulfur and its isotopes in five boundary sections on land)',
        verified: true, readIn: 'rodiouchkina2025', says: '67 ± 39 Gt (2σ), about five times less than the recent model estimate',
        note: 'All five sections are in North America, 3000–4300 km from the crater.' }),
    sulfurModelGt: row({ value: 325, sigma: 130, kind: 'inferred', source: 'Artemieva & Morgan 2017 GRL (shock simulation)',
        verified: 'quoted', readIn: 'rodiouchkina2025', says: '325 ± 130 Gt, the figure recent climate models used; Gulick et al. 2019 quotes it as ± 60' }),
    co2Gt: row({ value: 425, sigma: 160, kind: 'inferred', source: 'Artemieva & Morgan 2017 GRL', verified: 'search' }),
    sootTg: row({ value: 15000, kind: 'inferred', source: 'Bardeen et al. 2017 PNAS (from Wolbach\'s boundary soot)',
        verified: true, readIn: 'bardeen2017', says: '15,000 Tg of fine soot in the boundary layer (Wolbach et al.); 5,000 Tg would still keep sunlight below 1 % for a year',
        note: 'Put in near the tropopause, heated by the Sun and lifted to as much as 90 km. The same paper ran 750 Tg too: 5 to 10 % of the light for two years, and nearly as cold.' }),
    sootLowTg: row({ lo: 500, hi: 2600, kind: 'inferred', source: 'Kaiho et al. 2016 Scientific Reports (black carbon in the stratosphere, from molecules in the boundary clay)',
        verified: true, readIn: 'kaiho2016', says: 'three cases: 500, 1500 and 2600 Tg of black carbon',
        note: 'Six to thirty times less than the figure above. How much soot reached the stratosphere is not settled.' }),
    fineDustTg: row({ value: 2e6, kind: 'inferred', source: 'Toon, Bardeen & Garcia 2016 ACP: the most rock vapour that can have condensed to fine dust; climate models have used it since',
        verified: true, readIn: 'toon2016', says: '2 × 10¹⁸ g is an upper limit; the lower limit is zero',
        note: 'Two teams gave their models this mass and got two different winters: in one the grains clumped and fell out after a few months (Morgan et al. 2022). The 2023 paper on the micrometre-sized silicate dust (Senel et al., Nature Geoscience) was not read; its group\'s EGU 2024 ABSTRACT has the same mass.' }),
});

export const CLIMATE_TARGETS = Object.freeze([
    row({ id: 'soot', agent: 'soot', massTg: 15000, peakCoolingK: 16, darkYears: 2,
          source: 'Bardeen et al. 2017 PNAS: −16 °C global mean; sunlight below 1 % for almost 2 yr',
          verified: true, readIn: 'bardeen2017', says: 'the global mean falls by as much as 16 °C, about 28 on land and over 11 in the ocean; sunlight under 1 % for nearly 2 years',
          note: 'The same team\'s soot run (its own output, read): −15.7 °C in its coldest year, the third; under 1 % of sunlight for 20 months; land 27 °C colder, sea 12.' }),
    row({ id: 'dust', agent: 'fine silicate dust', massTg: null, peakCoolingK: 15, darkYears: 2,
          source: 'Senel et al. 2023: up to −15 °C; photosynthesis shut down for almost 2 yr; dust lingers ~15 yr',
          verified: 'search', note: 'Cooling and duration confirmed; the injected mass is not, so the box is not run for it.' }),
    row({ id: 'sulfate', agent: 'sulfate aerosol', massTg: 100000 * 98 / 32, peakCoolingK: 26, darkYears: null,
          source: 'Brugger, Feulner & Petri 2017 GRL: at least −26 °C global annual mean, about 30 yr to recover', verified: 'quoted', readIn: 'morgan2022', says: 'sulfate models: 15 to 26 °C colder in the second to fourth year, 15 to 30 years to recover',
          note: 'For 100 Gt of sulfur (Gulick et al. 2019, read), carried here as sulfuric acid (×98/32). This row used to pair the result with 325 Gt.' }),
]);

export const EXTINCTION = row({
    speciesLostPct: 75, kind: 'measured', source: 'standard K–Pg estimate (~75 % of species)',
    verified: 'quoted', readIn: 'wilf2023', says: 'about 75 % of marine species and similar numbers of land animals; Lowery et al. 2018 (read) has 76 %',
});

/**
 * WHAT HAPPENED TO LIFE — the fossil record's reading, row by row. This page models no biology: these rows are
 * set beside the physical effects it does compute (`bearsOn`). Same ladder of flags as the table above.
 */
export const LIFE_RECORD = Object.freeze([
    { id: 'species', label: 'Species lost, land and sea', value: 'about three-quarters', verified: 'quoted', readIn: 'wilf2023', bearsOn: 'dark',
      evidence: 'About 75 % of marine species, and similar numbers of land animals.' },
    { id: 'dinosaurs', label: 'Non-avian dinosaurs', value: 'all lost; birds came through', verified: true, readIn: 'chiarenza2020', bearsOn: 'dark',
      evidence: 'Gone at 66 million years with many other groups. In that study\'s climate models the impact\'s cold left them almost no liveable ground; the volcanoes\' warmth did not.' },
    { id: 'plants', label: 'Land plants', value: 'more than half of species in most places; no major group lost', verified: true, readIn: 'wilf2023', bearsOn: 'dark',
      evidence: 'At least 57 % of species in the best-sampled place, the Dakotas; losses uneven from place to place; no plant family or major group lost.' },
    { id: 'ferns', label: 'First plants back', value: 'a fungal spike, then a fern spike, within the first few thousand years', verified: 'search', bearsOn: 'dark',
      evidence: 'Ferns were abundant in the first few thousand years after the impact (NOVA); a fungal spike precedes the fern spike at New Zealand sites (National Geographic). Wilf et al. 2023 (read) has the fern spike in Colorado and New Zealand, and a conifer spike instead in Patagonia.' },
    { id: 'crater', label: 'Life inside the crater', value: 'back within years; a thriving sea-floor and plankton community within 30,000 years', verified: true, readIn: 'lowery2018', bearsOn: null,
      evidence: 'Burrows and small plankton in the crater\'s first sediment, sooner than at many sites far away.' },
    { id: 'mammals', label: 'Mammals afterwards', value: 'about 45 kg within 700,000 years', verified: 'search', bearsOn: null,
      evidence: 'The Corral Bluffs fossils, as reported by NOVA: by 700,000 years after the boundary mammals reached around 100 pounds.' },
    { id: 'seafloor', label: 'Sea-floor burrowers', value: 'a full layered community back within about 700,000 years', verified: 'search', bearsOn: null,
      evidence: 'A trace-fossil study quoted in the search result: a well-developed tiered community re-established within ~700 kyr.' },
    { id: 'plankton', label: 'Shell-building plankton', value: 'more than nine in ten species of calcareous nannoplankton and planktic foraminifera lost', verified: 'search', bearsOn: 'dark',
      evidence: 'Gibbs et al. 2020 (read) has more than 90 % of coccolithophore species gone; the same figure for planktic foraminifera was seen in a search result.' },
    { id: 'marine', label: 'Large sea animals', value: 'ammonites, mosasaurs and plesiosaurs lost', verified: 'search', bearsOn: 'dark', evidence: 'Several search results agree. Sea turtles and some crocodile relatives came through.' },
    { id: 'size', label: 'Who survived on land', value: 'mostly animals under about 25 kg; burrowers, freshwater animals and feeders on dead matter did best', verified: 'search', bearsOn: 'heat',
      evidence: 'Search results give the 25 kg line, with crocodile relatives and sea turtles as exceptions, and few losses in rivers and lakes, which live on washed-in dead matter.' },
]);

/** What opening the papers changed (2026-12-27), for the page's list. The test never fitted (Tanis) is worked out on the page. */
export const CORRECTIONS = Object.freeze([
    { id: 'recovery', readIn: 'tabor2019', text: 'The recovery: this page was still 13 °C cold ten years on. It now uses the output of a published soot run, land and sea apart, which is within 2 °C by then. In that run the light comes back slowly, too: a tenth of it after three years, half after nearly six.' },
    { id: 'sulfur', readIn: 'rodiouchkina2025', text: 'Sulfur: about five times less than this table said. Rocks from five places give 67 ± 39 billion tonnes; the 325 came from a simulation. Climate models that used 325 probably made the first years too cold, though cooling does not fall in step with sulfur.' },
    { id: 'sulfate-run', readIn: 'gulick2019', text: 'The −26 °C sulfate result stood beside the wrong amount: that model was given 100 billion tonnes of sulfur, not 325.' },
    { id: 'iridium', readIn: 'goderis2021', text: 'The iridium figure, 55 ± 3, is Donaldson and Hildebrand\'s of 2001. This table had credited the paper that quotes it.' },
    { id: 'energy', readIn: 'collins2020', text: 'Energy: the published impactors carry 2.7 to 7.6 × 10²³ J, not 1 to 4. One crater can be dug by a 17 km body at 12 km/s or a 13 km body at 20 km/s.' },
    { id: 'rate', readIn: 'nesvorny2021', text: 'Bodies over 10 km strike 2 to 4 times per billion years. This table had said about every 250 million years, which is only the fast end.' },
    { id: 'laws', readIn: 'collins2005', text: 'The crater, melt, debris, earthquake and fireball formulas, first written from memory, match the paper that published them.' },
]);

// ── 9. Still missing ────────────────────────────────────────────────────────
export const OPEN_DATA = Object.freeze([
    'Range et al. 2022 (the tsunami) and Senel et al. 2023 (the dust), read in full: their publishers refuse automated readers, so their rows rest on search results',
    'a climate run with 67 rather than 325 billion tonnes of sulfur',
    'how much soot reached the stratosphere: published figures run from 500 to 15,000 million tonnes',
    'a palaeomagnetic (spin-axis) position for the Yucatán at 66 Ma (the plate model used is mantle-framed) and the obliquity then',
    'the spread of impact speeds for carbonaceous bodies over 10 km (the mean and median are now matched)',
    'a fitted ejecta thickness–distance table (Belize, Brazos, with K–Pg distances)',
    'Brugger 2017 and Bardeen 2017 land/ocean splits and durations',
    'the gravity and magnetic anomaly grids (the asymmetry itself, not its published reading)',
]);

/** Every row in this module, flattened — for the gate and the page's evidence table. */
export function allRows() {
    const out = [];
    const walk = (group, obj) => {
        for (const [k, v] of Object.entries(obj)) {
            if (v && typeof v === 'object' && 'source' in v) out.push({ group, key: v.label ?? v.name ?? v.id ?? v.evidence ?? k, ...v });
        }
    };
    walk('crater', CRATER); walk('age', AGE); walk('target', TARGET); walk('iridium', IRIDIUM);
    walk('type', IMPACTOR_TYPE); walk('trajectory', TRAJECTORY); walk('published', PUBLISHED_IMPACTORS);
    walk('energy', ENERGY); walk('ejecta', EJECTA_SITES); walk('ejecta', { distal: DISTAL_LAYER });
    walk('tsunami', TSUNAMI); walk('volatiles', VOLATILES); walk('climate', CLIMATE_TARGETS);
    walk('extinction', { extinction: EXTINCTION }); walk('density', { density: IMPACTOR_DENSITY });
    return out;
}
