/**
 * simulations-catalog.js — single source of truth for "every simulation we ship"
 * ═══════════════════════════════════════════════════════════════════════════
 * ONE list. Consumed by:
 *
 *   - simulations.html            the public catalog grid (STATIC markup,
 *                                 generated from here by the builder below)
 *   - scripts/build-simulations-page.mjs
 *                                 regenerates that markup between the
 *                                 <!-- SIM-CATALOG:BEGIN/END --> sentinels
 *   - tests/simulations-catalog.mjs
 *                                 drift gate — see WHY THIS EXISTS
 *
 * WHY THIS EXISTS
 * ───────────────
 * The catalog page used to be hand-written cards. By 2026-08 it claimed
 * "46 simulations" while the repo shipped 55: Pollution Lab, Lunar Colony,
 * Ring Current, Shielding Lab, Flux Rope Sandbox Testing Lab, Solar Flux Rope Simulator, CME
 * Forecast and St. Patrick's Storm had all launched into the nav and never
 * reached the catalog. Nothing errored. The page just quietly stopped being
 * a catalog.
 *
 * That failure is silent by construction — a page that is missing from a
 * hand-maintained list looks exactly like a page that was deliberately left
 * out. So the list moved here and `tests/simulations-catalog.mjs` now fails
 * CI when a new `*.html` simulation is not registered. Deliberate omissions
 * are still possible; they just have to be *stated* (NON_SIMULATION_PAGES).
 *
 * ADDING A SIMULATION
 * ───────────────────
 *   1. Append an entry below, inside the right section AND group block.
 *   2. Run `node scripts/build-simulations-page.mjs` to regenerate the grid,
 *      then `node scripts/build-section-pages.mjs` for the hub pages.
 *   3. Run `node tests/simulations-catalog.mjs`.
 * Adding it to js/nav.js is a separate, independent step — the nav is a
 * curated menu, this is the complete index. They are allowed to differ, and
 * a page that appears here but not in a menu is a deliberate choice, not a
 * bug: the menus are capped so they fit the screen (see js/site-sections.js),
 * and the hub pages are where "everything in this section" lives.
 *
 * Field reference
 *   id        stable kebab-case key — matches the page basename
 *   href      root-relative page filename ('earth.html'); must exist on disk
 *   title     display name on the card
 *   blurb     one line, sentence case, ends with a period. This is the
 *             "little description below the title" — it is the ONLY body
 *             copy on the card, so it has to say what the thing actually
 *             simulates. Physics-first: name the model, the data, or the
 *             event. No generic "AI-powered" framing (see CLAUDE.md §7).
 *   category  the SECTION this belongs to — an id in js/site-sections.js.
 *             Decides which hub page carries it and which simulations.html
 *             section it renders into. A card with no valid category renders
 *             nowhere at all.
 *   group     the sub-group WITHIN that section — a group id declared on that
 *             section in js/site-sections.js. Drives the sub-headings on the
 *             hub page and the section headers in the nav menu.
 *   tier      'public' = open to everyone, 'free' = needs a free account.
 *             Mirrors the nav's tier vocabulary (js/nav.js _tierRequired).
 *   icon      glyph id from js/glyphs.js (GLYPH_IDS). Unknown ids render as
 *             raw text — tests/glyphs.mjs is what catches that.
 *   badge     optional 'PRO PREVIEW' | 'IN DEV' pill. There is no 'NEW'
 *             badge any more (owner, 2026-12-14): a "NEW" pill never says
 *             how new, and it was never taken off — 45 of 71 pages wore it.
 *             Every simulation carries its creation date instead.
 *   created   'YYYY-MM-DD' — the date the page FIRST appeared in the repo
 *             (the author date of the earliest commit touching its href,
 *             read from GitHub's history on 2026-12-14). Shown on every card
 *             and in the nav menu through js/created-date.js. A new page
 *             gets the day it merges. js/nav.js repeats it per menu item and
 *             tests/site-sections.mjs fails when the two disagree.
 */

import { SITE_SECTIONS } from './site-sections.js';

// ── Categories ──────────────────────────────────────────────────────────────
// DERIVED, not declared. The catalog page's sections ARE the site's top-level
// nav sections (js/site-sections.js), so a section renamed, reordered or added
// there moves the catalog page with it and the two cannot drift apart. That
// coupling is the point: a visitor who found something under "Local Space" in
// the menu finds it under "Local Space" here, in the same order.
export const SIM_CATEGORIES = SITE_SECTIONS.map(({ id, label, note }) => ({ id, label, note }));

// Sub-groups within a section — the section headers in the nav menu and the
// sub-headings on each hub page. Ids are unique only WITHIN a section, so this
// is keyed by the pair.
export const SIM_GROUPS = SITE_SECTIONS.flatMap(section =>
    section.groups.map(group => ({ category: section.id, ...group })));

// ── The catalog ─────────────────────────────────────────────────────────────
export const SIMULATIONS = [
    // ══ Earth ═══════════════════════════════════════════════════════════════
    // ── Live planet ───────────────────────────────────────────────────────
    { id: 'earth', href: 'earth.html', title: 'EarthView',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'earth', created: '2026-03-15',
      blurb: 'Predictive weather and the live magnetosphere on one 3D globe.' },
    { id: 'pollution', href: 'pollution.html', title: 'Pollution Lab',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'atmosphere', created: '2026-08-09',
      blurb: 'Live PM2.5 across ~105 cities, hotspot clustering, and a scrubbable CAMS history.' },
    { id: 'storm-watch', href: 'storm-watch.html', title: 'Storm Watch',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'storm', created: '2026-12-01',
      blurb: 'Every active hurricane, typhoon and cyclone on Earth, live from NOAA NHC and NASA EONET, with 5-day tracks.' },
    { id: 'glacier-watch', href: 'glacier-watch.html', title: 'Glacier Watch',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'glacier', created: '2026-11-09',
      blurb: '48 glaciers tracked from orbit every few days, plus every one of Earth’s 274,531 in the RGI 7.0 inventory.' },
    { id: 'volcanoes', href: 'volcanoes.html', title: 'Earth Volcanoes',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'volcano', created: '2026-11-04',
      blurb: 'All 2,661 GVP volcanoes, live eruption status, eruption odds, and a Monte-Carlo of volcanic climate forcing.' },
    { id: 'climalytix', href: 'climalytix.html', title: 'Climalytix',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'chart', created: '2026-11-09',
      blurb: 'One site, every dataset on one clock: ERA5 since 1940, the forecast, AO/NAO and geomagnetic activity.' },
    { id: 'skyview', href: 'skyview.html', title: 'SkyView',
      category: 'earth-orbit', group: 'live-planet',
      tier: 'public', icon: 'sky-dome', created: '2026-10-06',
      blurb: 'Your sky right now: the top 10 things you can see, and the galaxy map overhead.' },
    // ── The ground beneath ────────────────────────────────────────────────
    { id: 'sea-floor', href: 'sea-floor.html', title: 'Sea Floor',
      category: 'earth-orbit', group: 'ground',
      tier: 'public', icon: 'fluid', created: '2026-11-26',
      blurb: 'A 3D globe of the ocean floor you can dive beneath, with real deep temperature casts and an echo sounder.' },
    { id: 'earth-interior', href: 'earth-interior.html', title: 'Inner Earth',
      category: 'earth-orbit', group: 'ground',
      tier: 'public', icon: 'dynamo', created: '2026-11-19',
      blurb: 'Live earthquakes: seismic waves crossing a true-radius Earth to you, plus PREM structure and geoelectrics.' },
    { id: 'plate-tectonics', href: 'plate-tectonics.html', title: 'Plates Through Time',
      category: 'earth-orbit', group: 'ground',
      tier: 'public', icon: 'hourglass', created: '2026-11-25',
      blurb: '1.8 billion years of plates reconstructed: continents, ridges, trenches, the supercontinent cycle, measured.' },
    { id: 'deep-time-earth', href: 'deep-time-earth.html', title: 'Deep-Time Earth',
      category: 'earth-orbit', group: 'ground',
      tier: 'public', icon: 'hourglass', created: '2026-11-26',
      blurb: 'The plates over the last 250 million years on a published model, checked against its own reference software.' },
    { id: 'chicxulub', href: 'chicxulub.html', title: 'Chicxulub, Backwards',
      category: 'earth-orbit', group: 'ground',
      tier: 'public', icon: 'target', created: '2026-11-26',
      blurb: 'The end-Cretaceous impact run backwards: from crater and iridium layer to the asteroid and its orbit.' },
    // ── Earth's shield ────────────────────────────────────────────────────
    { id: 'tiga', href: 'tiga.html', title: 'TIGA · Geomagnetic',
      category: 'earth-orbit', group: 'shield',
      tier: 'public', icon: 'dynamo', created: '2026-07-26',
      blurb: 'Core field to IGRF-14 to a live estimate that publishes its own uncertainty.' },
    { id: 'ring-current', href: 'ring-current.html', title: 'Ring Current',
      category: 'earth-orbit', group: 'shield',
      tier: 'public', icon: 'magnet', created: '2026-07-10',
      blurb: 'Bounce-averaged ring-current transport driven by L1 — a live Dst digital twin.' },
    { id: 'upper-atmosphere', href: 'upper-atmosphere.html', title: 'Upper Atmosphere',
      category: 'earth-orbit', group: 'shield',
      tier: 'public', icon: 'atmosphere', created: '2026-04-23',
      blurb: 'Thermosphere and exosphere density — the drag that sets orbit decay.' },
    { id: 'shielding-lab', href: 'shielding-lab.html', title: 'Shielding Lab',
      category: 'earth-orbit', group: 'shield',
      tier: 'public', icon: 'shield', created: '2026-07-15',
      blurb: 'Magnetosphere–ionosphere coupling: SAPS and penetration electric fields.' },
    // ── Around Earth ──────────────────────────────────────────────────────
    { id: 'satellites', href: 'satellites.html', title: 'Satellite Tracker',
      category: 'earth-orbit', group: 'around-earth',
      tier: 'public', icon: 'satellite', created: '2026-04-03',
      blurb: 'Real-time SGP4 tracking of the operational fleet from live TLEs.' },
    { id: 'neo-watch', href: 'neo-watch.html', title: 'Near-Earth Watch',
      category: 'earth-orbit', group: 'around-earth',
      tier: 'public', icon: 'target', created: '2026-09-19',
      blurb: 'Everything catalogued around Earth right now, propagated live from JPL elements.' },

    // ══ Space Weather ═══════════════════════════════════════════════════════
    // ── Live conditions ───────────────────────────────────────────────────
    { id: 'space-weather', href: 'space-weather.html', title: 'Space Weather',
      category: 'space-weather', group: 'live',
      tier: 'public', icon: 'space-weather', created: '2026-03-18',
      blurb: 'The control room — live solar and geomagnetic data on a composable dashboard.' },
    { id: 'sun', href: 'sun.html', title: 'Sun Watch',
      category: 'space-weather', group: 'live',
      tier: 'public', icon: 'sun', created: '2026-03-10',
      blurb: 'The live Sun in 3D — DONKI flares & CMEs, per-region flare odds, coronal holes, solar cycle.' },
    { id: 'auroracle', href: 'auroracle.html', title: 'AurOracle',
      category: 'space-weather', group: 'live',
      tier: 'public', icon: 'aurora', created: '2026-06-18',
      blurb: 'Aurora visibility for your location — 7-night and 30-day outlooks.' },
    { id: 'bz', href: 'bz.html', title: 'Bz Column',
      category: 'space-weather', group: 'live',
      tier: 'public', icon: 'magnet', created: '2026-11-20',
      blurb: 'The interplanetary field from L1 to the ground — measured, estimated or forecast at each altitude, and scored.' },
    // ── Forecasting ───────────────────────────────────────────────────────
    { id: 'cme-forecast', href: 'cme-forecast.html', title: 'CME Forecast',
      category: 'space-weather', group: 'forecast',
      tier: 'public', icon: 'flux-rope', created: '2026-08-19',
      blurb: 'An arrival calendar of locked forecasts, scored against what actually hit.' },
    { id: 'flux-rope-live', href: 'flux-rope-live.html', title: 'Solar Flux Rope Simulator',
      category: 'space-weather', group: 'forecast',
      tier: 'public', icon: 'flux-rope', created: '2026-07-29',
      blurb: 'The rotating Sun, every CME in flight and the eruptions it may launch next, flown as flux ropes in real time.' },
    { id: 'far-side-watch', href: 'far-side-watch.html', title: 'Far-Side Watch',
      category: 'space-weather', group: 'forecast',
      tier: 'public', icon: 'far-side', created: '2026-06-01',
      blurb: 'Active regions rotating into view — the days-to-weeks warning horizon.' },
    // ── How the Sun works ─────────────────────────────────────────────────
    { id: 'flux-rope', href: 'flux-rope.html', title: 'Flux Rope Sandbox Testing Lab',
      category: 'space-weather', group: 'solar-physics',
      tier: 'public', icon: 'flux-rope', created: '2026-07-21',
      blurb: 'CME Bz forecasting — an ensemble flown Sun to Earth, with the knobs exposed.' },
    { id: 'solar-fluid', href: 'solar-fluid.html', title: 'Solar Fluid',
      category: 'space-weather', group: 'solar-physics',
      tier: 'public', icon: 'fluid', created: '2025-12-17',
      blurb: 'A Navier-Stokes MHD solver you can poke while it runs.' },
    { id: 'stellar-wind', href: 'stellar-wind.html', title: 'Stellar Wind',
      category: 'space-weather', group: 'solar-physics',
      tier: 'public', icon: 'wind', created: '2026-03-13',
      blurb: 'The Parker spiral and the stream structure it winds up.' },

    // ══ Solar System ════════════════════════════════════════════════════════
    // ── Planets & moons ───────────────────────────────────────────────────
    { id: 'solar-system', href: 'solar-system.html', title: 'Solar System',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'solar-system', created: '2026-05-24',
      blurb: '31 moons and a live Galilean N-body integration.' },
    { id: 'mercury', href: 'mercury.html', title: 'Mercury in the Solar Wind',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet', created: '2026-12-14',
      blurb: 'Where the solar wind reaches the ground through traced cusps, what it sputters, and the sodium tail.' },
    { id: 'moon', href: 'moon.html', title: 'The Moon',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'moon', created: '2026-04-10',
      blurb: 'Lunar radiation environment, interior structure, and a collisionless exosphere.' },
    { id: 'colony', href: 'colony.html', title: 'Lunar Colony',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'moon', created: '2026-07-31',
      blurb: 'Build a base and survive the real Sun — storms arrive on live data.' },
    { id: 'mars', href: 'mars.html', title: 'Real-Time Mars',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet', created: '2026-08-06',
      blurb: 'A MOLA terrain globe with Perseverance context and timestamped MEDA observations.' },
    { id: 'jupiter-system', href: 'jupiter-system.html', title: 'Jupiter System',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet', created: '2026-05-04',
      blurb: 'The Galilean moons locked in the 4:2:1 Laplace resonance.' },
    { id: 'grs-lab', href: 'grs-lab.html', title: 'Great Red Spot Lab',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet', created: '2026-05-31',
      blurb: 'Jupiter\'s storm treated as a shallow-water system.' },
    { id: 'saturn-system', href: 'saturn-system.html', title: 'Saturn System',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet', created: '2026-06-06',
      blurb: 'Moon-sculpted rings, the Cassini Division, and live density waves.' },
    { id: 'uranus-system', href: 'uranus-system.html', title: 'Uranus System',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet-ice', created: '2026-06-22',
      blurb: 'Tipped 98° — ε-ring shepherds and a crowded inner moon system.' },
    { id: 'neptune-system', href: 'neptune-system.html', title: 'Neptune System',
      category: 'local-space', group: 'worlds',
      tier: 'public', icon: 'planet-ice', created: '2026-05-29',
      blurb: 'Retrograde Triton, rings and arcs, under J₂ N-body dynamics.' },
    // ── Play with gravity ─────────────────────────────────────────────────
    { id: 'gravity-lab', href: 'gravity-lab.html', title: 'Gravity Lab',
      category: 'local-space', group: 'orbital-mechanics',
      tier: 'public', icon: 'gravity', created: '2026-05-02',
      blurb: 'Live N-body — moons, resonances, and the chaos in between.' },
    { id: 'orbit-precision', href: 'orbit-precision.html', title: 'Orbit Precision Lab',
      category: 'local-space', group: 'orbital-mechanics',
      tier: 'public', icon: 'gravity', created: '2026-12-12',
      blurb: 'Build the Moon’s orbit one force at a time, in 3D or live, and measure it against JPL DE440.' },
    { id: 'time-machine', href: 'time-machine.html', title: 'Orbital Time Machine',
      category: 'local-space', group: 'orbital-mechanics',
      tier: 'public', icon: 'hourglass', badge: 'IN DEV', created: '2026-05-02',
      blurb: 'N-body propagation of the solar system from ±10 kyr out to ±1 Myr.' },
    { id: 'accretion-disc', href: 'accretion-disc.html', title: 'Accretion Disc',
      category: 'local-space', group: 'orbital-mechanics',
      tier: 'public', icon: 'accretion', created: '2026-05-12',
      blurb: 'α-disc evolution, pebble accretion, and the Theia impact that made the Moon.' },

    // ══ Deep Space ══════════════════════════════════════════════════════════
    // ── Stars ─────────────────────────────────────────────────────────────
    { id: 'sirius', href: 'sirius.html', title: 'Sirius Binary',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'star-binary', created: '2026-03-10',
      blurb: 'An A1V primary and its white dwarf companion, in orbit.' },
    { id: 'exoplanet', href: 'exoplanet.html', title: 'Exoplanet Simulator',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'planet', created: '2026-12-01',
      blurb: 'Pick one of 4,500 real exoplanets and see, in 3D, what its starlight, orbit and size say it might be like.' },
    { id: 'sirius-planetary', href: 'sirius-planetary.html', title: 'Sirius Planetary',
      category: 'deep-space', group: 'stars',
      tier: 'free', icon: 'planet', created: '2026-05-24',
      blurb: 'A 3D stellar-system builder with Kepler integration.' },
    { id: 'betelgeuse', href: 'betelgeuse.html', title: 'Betelgeuse',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'star-red', created: '2026-03-10',
      blurb: 'Red supergiant convection at close range — M1-2 Ia.' },
    { id: 'vega', href: 'vega.html', title: 'Vega',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'star-bright', created: '2026-03-03',
      blurb: 'A rapid rotator flattened by its own spin — A0V.' },
    { id: 'achernar', href: 'achernar.html', title: 'Achernar',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'star-oblate', created: '2026-05-01',
      blurb: 'The oblate Be star — B6Vep, spinning near breakup.' },
    { id: 'wr102', href: 'wr102.html', title: 'WR-102',
      category: 'deep-space', group: 'stars',
      tier: 'free', icon: 'star-wr', created: '2026-03-01',
      blurb: 'Wolf-Rayet winds from the hottest star known.' },
    { id: 'star2d', href: 'star2d.html', title: '2D Stellar Modeler',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'chart', created: '2025-12-17',
      blurb: 'HR diagram and stellar classification, interactive.' },
    { id: 'star2d-advanced', href: 'star2d-advanced.html', title: 'Advanced 2D Solar',
      category: 'deep-space', group: 'stars',
      tier: 'free', icon: 'microscope', created: '2025-12-17',
      blurb: 'CMEs, Parker spirals, and fluid dynamics in 2D.' },
    { id: 'star-collider', href: 'star-collider.html', title: 'Star Collider Lab',
      category: 'deep-space', group: 'stars',
      tier: 'public', icon: 'collider', created: '2026-09-20',
      blurb: 'Collide real neutron stars, black holes and white dwarfs: EOS, PN inspiral, SPH merger, kilonova.' },
    // ── Black holes ───────────────────────────────────────────────────────
    { id: 'sagittarius', href: 'sagittarius.html', title: 'Sagittarius A*',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'black-hole-core', created: '2026-04-14',
      blurb: 'Watch gas fall into our galaxy’s black hole, throw things in yourself, then zoom out to the stars round it.' },
    { id: 'ton618', href: 'ton618.html', title: 'TON 618',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'black-hole', created: '2026-04-24',
      blurb: 'Research observatory for a ~4×10¹⁰ M☉ ultramassive black hole.' },
    { id: 'holm15a', href: 'holm15a.html', title: 'Holm 15A',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'black-hole', created: '2026-07-05',
      blurb: 'Merger simulation of the largest galactic core ever measured.' },
    { id: 'abell85', href: 'abell85.html', title: 'Abell 85 Pair Timeline',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'black-hole', created: '2026-07-05',
      blurb: 'An ultramassive binary\'s inspiral, laid out on a timeline.' },
    { id: 'merger-twins', href: 'merger-twins.html', title: 'Merger Twins',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'observatory', created: '2026-07-05',
      blurb: 'Two black-hole merger simulations side by side, one story.' },
    { id: 'blackhole-observatory', href: 'blackhole-observatory.html', title: 'Black Hole Observatory',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'observatory', created: '2026-07-06',
      blurb: 'Three ultramassive systems on one canvas, synced on proper time.' },
    { id: 'black-hole-fluid', href: 'black-hole-fluid.html', title: 'Black Hole Accretion',
      category: 'deep-space', group: 'black-holes',
      tier: 'public', icon: 'accretion', created: '2026-03-13',
      blurb: 'Fluid dynamics of an accretion flow onto a horizon.' },
    // ── Galaxy & beyond ───────────────────────────────────────────────────
    { id: 'galactic-map', href: 'galactic-map.html', title: 'Galaxy',
      category: 'deep-space', group: 'cosmic-web',
      tier: 'free', icon: 'galaxy', created: '2026-03-11',
      blurb: 'A 3D Milky Way star map — find your place in the galaxy.' },
    { id: 'cosmic-web', href: 'cosmic-web.html', title: 'Cosmic Web',
      category: 'deep-space', group: 'cosmic-web',
      tier: 'public', icon: 'web', created: '2026-12-27',
      blurb: 'Fly through a map of real galaxies — then scramble their distances and watch the web vanish.' },
    { id: 'bootes-void', href: 'bootes-void.html', title: 'Boötes Void',
      category: 'deep-space', group: 'cosmic-web',
      tier: 'public', icon: 'void', created: '2026-09-09',
      blurb: 'The dynamical footprint of a supervoid — delete it, subtract the two universes.' },

    // ══ Missions ════════════════════════════════════════════════════════════
    // ── Plan & track ──────────────────────────────────────────────────────
    { id: 'missions', href: 'missions.html', title: 'Space Missions',
      category: 'missions', group: 'plan-track',
      tier: 'public', icon: 'probe', created: '2026-04-22',
      blurb: 'The active space fleet placed live from JPL Horizons + SGP4, with the launch manifest.' },
    { id: 'mission-planner', href: 'mission-planner.html', title: 'Mission Planner',
      category: 'missions', group: 'plan-track',
      tier: 'public', icon: 'target', created: '2026-05-04',
      blurb: 'Launch rockets and plan Moon and Mars transfers on real trajectories.' },
    { id: 'launch-planner', href: 'launch-planner.html', title: 'Launch Planner',
      category: 'missions', group: 'plan-track',
      tier: 'public', icon: 'rocket', created: '2026-04-21',
      blurb: 'Upcoming launches next to the range weather that decides whether they fly.' },
    { id: 'station-traffic', href: 'station-traffic.html', title: 'Station Traffic',
      category: 'missions', group: 'plan-track',
      tier: 'public', icon: 'satellite', created: '2026-12-21',
      blurb: 'Crew and cargo vehicles arriving at, docked to and leaving the ISS and Tiangong.' },
    { id: 'orbit-bands', href: 'orbit-bands.html', title: 'Orbit Bands',
      category: 'missions', group: 'plan-track',
      tier: 'public', icon: 'atmosphere', created: '2026-12-21',
      blurb: 'The air in each band of low Earth orbit: drag, decay, lifetime, storms, and who flies there.' },
    { id: 'operations', href: 'operations.html', title: 'Operations',
      category: 'missions', group: 'plan-track',
      tier: 'public', icon: 'operations', badge: 'PRO PREVIEW', created: '2026-04-28',
      blurb: 'Fleet and debris console: NRLMSISE-00 decay watch and storm-time orbit margin.' },
    // ── Build & fly ───────────────────────────────────────────────────────
    { id: 'spaceship-designer', href: 'spaceship-designer.html', title: 'Space Ship Designer',
      category: 'missions', group: 'build-fly',
      tier: 'public', icon: 'rocket', created: '2026-06-07',
      blurb: 'Assemble a rocket stage by stage and fly it to orbit in 3D.' },
    { id: 'satellite-designer', href: 'satellite-designer.html', title: 'Satellite Designer',
      category: 'missions', group: 'build-fly',
      tier: 'public', icon: 'satellite', created: '2026-05-18',
      blurb: 'Build a spacecraft, then fly drag against thrust through a real storm.' },
    { id: 'satellite-game', href: 'satellite-game.html', title: 'Satellite Game',
      category: 'missions', group: 'build-fly',
      tier: 'public', icon: 'satellite', created: '2026-05-28',
      blurb: 'Fly a satellite through a live drag environment — the engine in arcade mode.' },

    // ══ Research ════════════════════════════════════════════════════════════
    // ── Hindcast Lab ──────────────────────────────────────────────────────
    { id: 'gannon-superstorm', href: 'gannon-superstorm.html', title: 'Gannon Superstorm',
      category: 'research', group: 'hindcast',
      tier: 'public', icon: 'storm', created: '2026-05-21',
      blurb: 'The May 2024 G5, replayed for 72 h — MHD-corrected density against the Ap ceiling.' },
    { id: 'st-patrick-storm', href: 'st-patrick-storm.html', title: 'St. Patrick\'s Storm',
      category: 'research', group: 'hindcast',
      tier: 'public', icon: 'storm-two-step', created: '2026-07-14',
      blurb: 'March 2015 G4 — the two-step main phase every model takes, and misses.' },

    // ══ Tools ═══════════════════════════════════════════════════════════════
    // ── Engine & methods ──────────────────────────────────────────────────
    { id: 'rust', href: 'rust.html', title: 'Rust/WASM Engine',
      category: 'tools', group: 'engine',
      tier: 'free', icon: 'engine', created: '2025-12-17',
      blurb: 'The WebAssembly compute module, exposed and benchmarkable.' },
    { id: 'hydro-demo', href: 'hydro-demo.html', title: 'FARGO Hydro',
      category: 'tools', group: 'engine',
      tier: 'public', icon: 'fluid', created: '2026-05-12',
      blurb: 'The WASM hydrodynamics proving ground.' },
];

/**
 * Pages that are `*.html` at the repo root but are NOT simulations.
 *
 * This list is the OTHER half of the drift gate: the test walks the repo,
 * subtracts SIMULATIONS and this set, and fails on whatever is left. So a
 * new page must be classified as one or the other — it can never be
 * silently neither, which is how eight simulations went missing from the
 * catalog in the first place.
 *
 * Keep it sorted; it makes the diff readable when a marketing page lands.
 */
export const NON_SIMULATION_PAGES = new Set([
    '404.html',
    'account.html',
    'admin.html',
    'api-policy.html',
    'auth-callback.html',
    'blog-gannon-hindcast.html',
    'blog-physics-you-can-check.html',
    'blog-stpatrick-hindcast.html',
    'blog-why-aurora-forecasts-miss.html',
    'blog.html',
    'contact-enterprise.html',
    'dashboard.html',
    'deep-space.html',          // section hub — scripts/build-section-pages.mjs
    'design-tokens.html',
    'dpa.html',
    'earth-orbit.html',         // section hub
    'eula.html',
    'feedback.html',
    'for-educators.html',
    'for-operators.html',
    'home-v2.html',
    'index.html',
    'live-sky.html',            // the live magnetosphere + sky console (the homepage hero until 2026-11-22)
    'local-space.html',         // section hub
    'pricing.html',
    'privacy.html',
    'recent-development.html',  // build log — js/dev-log.js
    'validation.html',          // validation record — the "physics you can check" receipts
    'request-access.html',
    'research.html',            // section hub
    'sample-fleet-assessment.html', // operator marketing page (Storm-Season Fleet Assessment proof + simulator)
    'reset-password.html',
    'settings.html',
    'signin.html',
    'signup.html',
    'simulations.html',
    'space-missions.html',      // section hub
    'space-weather-hub.html',   // section hub (space-weather.html is the gated console)
    'status.html',
    'superadmin.html',
    'tools.html',               // section hub
    'welcome.html',
]);

/** Total shipped simulations. The catalog page headline reads from this. */
export const SIM_COUNT = SIMULATIONS.length;

/** Simulations in `categoryId` (a section id), in declaration order. */
export function simulationsByCategory(categoryId) {
    return SIMULATIONS.filter(sim => sim.category === categoryId);
}

/** Categories paired with their entries, skipping any that came out empty. */
export function catalogSections() {
    return SIM_CATEGORIES
        .map(category => ({ category, sims: simulationsByCategory(category.id) }))
        .filter(section => section.sims.length > 0);
}

/** Simulations in one sub-group of one section, in declaration order. */
export function simulationsByGroup(categoryId, groupId) {
    return SIMULATIONS.filter(sim => sim.category === categoryId && sim.group === groupId);
}

/**
 * One section's hub-page shape: the full SITE_SECTIONS entry plus its groups,
 * each already paired with its simulations.
 *
 * Empty groups are dropped rather than rendered — a sub-heading over nothing
 * reads as a broken page. tests/simulations-catalog.mjs asserts none of them
 * are empty in the first place, so this filter should never fire; it is here
 * so a half-finished section in a working tree degrades quietly instead of
 * baking a headless heading into a committed page.
 */
export function sectionPage(sectionId) {
    const section = SITE_SECTIONS.find(candidate => candidate.id === sectionId);
    if (!section) return null;
    const groups = section.groups
        .map(group => ({ group, sims: simulationsByGroup(sectionId, group.id) }))
        .filter(entry => entry.sims.length > 0);

    // `extras` are inline, non-simulation entries (see js/site-sections.js).
    // They are shaped into the same { group, sims } pair the catalog groups
    // use so the builder has exactly one thing to render. `tier: 'public'`
    // and the derived id are synthesised here rather than repeated on every
    // declaration — an essay has no tier and no catalog key of its own.
    const extras = (section.extras || [])
        .filter(extra => extra.links?.length)
        .map(extra => ({
            group: extra,
            sims: extra.links.map(link => ({
                ...link,
                id: link.href.replace(/\.html$/, ''),
                category: sectionId,
                group: extra.id,
                tier: 'public',
            })),
        }));

    return {
        section,
        groups: [...groups, ...extras],
        count: simulationsByCategory(sectionId).length,
    };
}

/** Every section's hub-page shape, in nav order. */
export function sectionPages() {
    return SITE_SECTIONS.map(section => sectionPage(section.id)).filter(Boolean);
}
