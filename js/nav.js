/**
 * nav.js — Shared navigation component with rich dropdowns + tier gating
 *
 * Generates a full navigation bar with:
 *   - Logo + brand (which IS the home link — there is no separate "Home"
 *     item; it was redundant with the brand and cost bar width the ladder
 *     could not spare)
 *   - Seven section dropdowns from js/site-sections.js — Earth, Space
 *     Weather, Solar System, Deep Space, Missions, Research, Tools (the full
 *     catalog is the first item of Tools). Menu CONTENTS live in NAV_ITEMS
 *     below; the top level lives in js/site-sections.js.
 *   - Tier-gated items (public, free, advanced) where 'advanced' ≡ PRO
 *     (Advanced + Institution + Enterprise). See auth.isPro().
 *   - Auth state (Sign In / Dashboard / Admin badge)
 *   - Compact utility text-links in the auth area (Dashboard · Account ·
 *     Pricing) plus an inline PRO promo for non-pro users.
 *   - Mobile burger with full menu expansion + accordion dropdowns
 *   - Robust hover with delay for desktop, touch-aware for hybrid devices
 *   - Keyboard support (Escape, Tab focus management)
 *
 * SPLIT TOP-LEVEL CONTROLS
 * ────────────────────────
 * Each section renders as TWO controls that read as one chip:
 *
 *     <a class="nav-drop-btn" href="/local-space.html">Local Space</a>
 *     <button class="nav-drop-toggle" aria-expanded>▾</button>
 *
 * The label navigates to the section's hub page; the caret opens the menu.
 * Before this the top-level items were bare <button>s that only toggled, so
 * "Space Weather" led nowhere and the menu had to carry the whole section —
 * which is how it grew to 18 links and ran off the bottom of the screen.
 *
 * A link that also opens a menu on click is the pattern that breaks on touch
 * (you can never reach the menu, or you can never follow the link). Splitting
 * the two gives both a real target — two 44px hit areas in burger mode — and,
 * just as importantly, leaves the scarred hover/touch detection below
 * completely untouched: the toggle behaves exactly as the old button did.
 */

// Side-effect import: OAuth/OTP misland sentinel. Runs first so a token that
// landed on the wrong page (Supabase Site-URL fallback) is detected + forwarded
// to /auth-callback.html before anything else can consume or clear the hash.
// See js/oauth-sentinel.js.
import './oauth-sentinel.js';

// Side-effect import: cross-page guided tour controller. Hooks the hero CTA
// on the home page and renders a progress banner on each tour stop.
import './explore-tour.js';
import { tierLevel as _cfgTierLevel, PAID_PLAN_IDS } from './tier-config.js';
// Side-effect import: boots the telemetry singleton (window.onerror,
// unhandledrejection, Web-Vitals observers). Every page that mounts
// the nav gets autocapture for free; pages without the nav (rare,
// embedded simulators) opt-in by importing js/telemetry.js directly.
import './telemetry.js';
// Side-effect import: site-wide visitor-flow instrumentation (enter/exit
// per pageview on the consent-exempt operational pipeline). Riding nav.js
// gives every page that mounts the nav full-population flow/bounce/
// engagement measurement for free — the consent-gated analytics pipeline
// only ever sees the ~2% of visitors who accept the cookie banner.
import './page-flow.js';
import { glyph } from './glyphs.js';
import { formatCreated } from './created-date.js';
// Site theme: light (white + blue) by daylight on the reading pages, dark
// elsewhere. Imported here because nav.js is the one module on every page;
// theme.js starts itself and is a no-op on pages without data-theme-support.
import './theme.js';
// The light / dark switch under the logo (owns its markup, styles and
// behaviour; mounts itself into this nav and survives its re-renders).
import './theme-switch.js';
// The top-level structure — id, label and hub href per section. This module is
// the single source shared with js/simulations-catalog.js and the hub-page
// builder, so the bar, the catalog page and the hubs cannot disagree about
// what the sections are or what they are called.
import { SITE_SECTIONS } from './site-sections.js';

// Root-absolute so the shared nav renders identically from any directory
// depth — pages under /satellite-operator/ etc. would otherwise 404 the
// logo and every nav link (relative paths resolve against the subdir).
// The brand mark is SVG (icons/logo-mark.svg), not the 266 KB
// ParkersPhysics_logo2.jpg it replaced. That JPEG was being downloaded on
// every one of the ~55 pages that mount the nav and then drawn at 30px —
// roughly 1 % of its pixels. The vector is ~1 KB, sharp on HiDPI, and needs
// no circular crop because it is drawn to fit rather than being a square
// photo. The JPEG stays in the repo: it is still the og:image for social
// cards, where a raster IS required.
const LOGO_IMG = '/icons/logo-mark.svg';

/**
 * Render a nav item's icon.
 *
 * Falls back to emitting the raw value when it is not a known glyph id, so a
 * literal character or emoji left anywhere in NAV_DROPDOWNS still renders
 * instead of vanishing. tests/glyphs.mjs is what stops that fallback from
 * becoming a silent hiding place for typos.
 */
function navIcon(icon) {
    if (!icon) return '';
    return glyph(icon, { size: 20 }) || icon;
}

// ── Navigation Structure ─────────────────────────────────────────────────────

/**
 * Per-section menu contents.
 *
 * THE TOP LEVEL LIVES IN js/site-sections.js, not here. This object owns only
 * the CURATED item list for each section — the id, label and hub href come
 * from there, so the menu, the hub page and simulations.html cannot disagree
 * about what a section is called or where it lives.
 *
 * CURATED IS THE POINT — AND THERE IS A HARD CAP
 * ──────────────────────────────────────────────
 * A dropdown panel hangs off a 50px bar and is `position: absolute` inside a
 * `nav` with `overflow: visible`. Nothing scrolls it and nothing clips it, so
 * whatever does not fit the viewport is simply UNREACHABLE — the same failure
 * the mobile accordion had with `max-height: 600px`, on the vertical axis.
 *
 * That was live: "Space Weather" had grown to 18 links and 1110px, and on a
 * 1366×768 laptop its bottom SEVEN links (Jupiter, Saturn, Uranus, Neptune,
 * Space Missions, Mission Planner, Galaxy) could not be reached at all.
 *
 * So: **at most ~10 links and ~3 section headers per menu**, which lands under
 * ~700px and clears the 768px-tall laptop that is the floor. `.nav-drop-menu`
 * now also carries a `max-height` + `overflow-y: auto` backstop so a future
 * overrun degrades to a scroll instead of vanishing, but the backstop is the
 * seatbelt, not the design. tests/nav-responsive.spec.js measures every panel
 * against the viewport and fails on one link below the fold.
 *
 * Anything that does not make the cut is NOT lost — it is on the section's hub
 * page, which is what the top-level label now links to, and in the full
 * catalog at simulations.html. Deciding what to leave out is a real editorial
 * choice; making the menu longer is not an option.
 */
const NAV_ITEMS = {
    // 2026-11-30 restructure — the owner's schema (curiosity first: name the
    // thing a visitor came to look at). Three item shapes:
    //   { section: '…' }            a header
    //   { href, label, sub, … }     a full item (icon + title + one-line sub)
    //   { href, label, child: true } a COMPACT item nested under the full
    //                               item above it (EarthView → AurOracle …).
    //                               No sub-line and no badge (it still shows
    //                               its creation date): it is about
    //                               half the height of a full item, which is
    //                               what the cap below counts.
    //   { column: true }            starts the second column of a WIDE panel.
    // Wide panels are two columns side by side on desktop (one column in the
    // burger accordion), so each COLUMN is held to the height cap rather than
    // the whole menu — tests/site-sections.mjs counts per column, child = ½.
    'earth-orbit': [
        { section: 'Live planet' },
        { href: 'earth.html',         label: 'EarthView',      sub: 'Live global weather · clouds · wind · aurora', tier: 'public', icon: 'earth', created: '2026-03-15' },
        { href: 'auroracle.html',     label: 'AurOracle · Aurora',  child: true, tier: 'public', icon: 'aurora', id: 'auroracle', created: '2026-06-18' },
        { href: 'pollution.html',     label: 'Pollution Lab',       child: true, tier: 'public', icon: 'atmosphere', id: 'pollution', created: '2026-08-09' },
        { href: 'glacier-watch.html', label: 'Glacier Watch',       child: true, tier: 'public', icon: 'glacier', id: 'glacier-watch', created: '2026-11-09' },
        { href: 'volcanoes.html',     label: 'Earth Volcanoes',     child: true, tier: 'public', icon: 'volcano', id: 'volcanoes', created: '2026-11-04' },
        { href: 'climalytix.html',    label: 'Climalytix',     sub: 'Your local weather · every dataset, one clock', tier: 'public', icon: 'chart', id: 'climalytix', created: '2026-11-09' },
        { href: 'skyview.html',       label: 'SkyView',        sub: 'Your sky tonight · the top 10 to see',          tier: 'public', icon: 'sky-dome', id: 'skyview', created: '2026-10-06' },
        { section: 'The ground beneath' },
        { href: 'sea-floor.html',       label: 'Sea Floor',          sub: 'Dive the deepest trenches · real bathymetry', tier: 'public', icon: 'fluid', id: 'sea-floor', created: '2026-11-26' },
        { href: 'earth-interior.html',  label: 'Inner Earth',        sub: 'Live earthquakes · seismic waves to the core', tier: 'public', icon: 'dynamo', id: 'earth-interior', created: '2026-11-19' },
        { href: 'plate-tectonics.html', label: 'Plates Through Time', sub: 'Continents drifting over 1.8 billion years', tier: 'public', icon: 'hourglass', id: 'plate-tectonics', created: '2026-11-25' },
        { href: 'deep-time-earth.html', label: 'Deep-Time Earth',    sub: 'The planet over the last 250 million years', tier: 'public', icon: 'hourglass', id: 'deep-time-earth', created: '2026-11-26' },
        { href: 'chicxulub.html',       label: 'Chicxulub, Backwards', sub: 'The dinosaur-killer impact, reconstructed', tier: 'public', icon: 'target', id: 'chicxulub', created: '2026-11-26' },
        { column: true },
        { section: 'Earth’s shield' },
        { href: 'tiga.html',             label: 'Earth’s Magnetic Field', sub: 'TIGA · core to field to live estimate', tier: 'public', icon: 'dynamo', id: 'tiga', created: '2026-07-26' },
        { href: 'ring-current.html',     label: 'Ring Current',      sub: 'The storm-time current around Earth · live', tier: 'public', icon: 'magnet', id: 'ring-current', created: '2026-07-10' },
        { href: 'upper-atmosphere.html', label: 'Upper Atmosphere',  sub: 'Where satellites fly · drag and airglow',    tier: 'public', icon: 'atmosphere', id: 'upper-atmosphere', created: '2026-04-23' },
        { href: 'shielding-lab.html',    label: 'Shielding Lab',     sub: 'How the shield couples to the ionosphere',   tier: 'public', icon: 'shield', id: 'shielding-lab', created: '2026-07-15' },
        { section: 'Around Earth' },
        { href: 'satellites.html',   label: 'Satellite Tracker', sub: 'Every tracked satellite, in real time',  tier: 'public', icon: 'satellite', created: '2026-04-03' },
        { href: 'neo-watch.html',    label: 'Near-Earth Watch',  sub: 'Asteroids passing by · live from JPL',   tier: 'public', icon: 'target', id: 'neo-watch', created: '2026-09-19' },
    ],

    'space-weather': [
        { section: 'Live conditions' },
        { href: 'space-weather.html', label: 'Space Weather Console', sub: 'Live solar + geomagnetic dashboard', tier: 'public', icon: 'space-weather', id: 'weather', created: '2026-03-18' },
        { href: 'sun.html',           label: 'Sun Watch',       sub: 'The live Sun in 3D · flares · CMEs',        tier: 'public', icon: 'sun', created: '2026-03-10' },
        { href: 'auroracle.html',     label: 'AurOracle',       sub: 'Aurora forecast · 7-night + 30-day',        tier: 'public', icon: 'aurora', id: 'auroracle', created: '2026-06-18' },
        { href: 'bz.html',            label: 'Bz Column',       sub: 'The solar wind’s field, L1 to the ground',  tier: 'public', icon: 'magnet', id: 'bz', created: '2026-11-20' },
        { section: 'Forecasting' },
        { href: 'cme-forecast.html',   label: 'CME Forecast',      sub: 'Arrival calendar · scored against what hit', tier: 'public', icon: 'flux-rope', id: 'cme-forecast', created: '2026-08-19' },
        { href: 'flux-rope-live.html', label: 'Solar Flux Rope Simulator', sub: 'Rotating Sun · CMEs in flight and predicted', tier: 'public', icon: 'flux-rope', id: 'flux-rope-live', created: '2026-07-29' },
        { href: 'far-side-watch.html', label: 'Far-Side Watch',    sub: 'Active regions rotating into view',          tier: 'public', icon: 'far-side', id: 'far-side-watch', created: '2026-06-01' },
        { section: 'How the Sun works' },
        { href: 'flux-rope.html',    label: 'Flux Rope Sandbox Testing Lab', sub: 'Launch your own CME at Earth', tier: 'public', icon: 'flux-rope', id: 'flux-rope', created: '2026-07-21' },
        { href: 'solar-fluid.html',  label: 'Solar Fluid',         sub: 'Poke a live MHD solver',       tier: 'public', icon: 'fluid', created: '2025-12-17' },
        { href: 'stellar-wind.html', label: 'Stellar Wind',        sub: 'The Parker spiral, wound up',  tier: 'public', icon: 'wind', created: '2026-03-13' },
    ],

    'local-space': [
        { section: 'Planets & moons' },
        { href: 'solar-system.html',   label: 'Solar System',   sub: 'The live orrery · every planet, today',   tier: 'public', icon: 'solar-system', id: 'solar', created: '2026-05-24' },
        { href: 'mercury.html',        label: 'Mercury',        sub: 'Solar-wind sputtering · the sodium tail', tier: 'public', icon: 'planet', id: 'mercury', created: '2026-12-14' },
        { href: 'moon.html',           label: 'The Moon',       sub: 'Today’s phase · interior · land on it',   tier: 'public', icon: 'moon', created: '2026-04-10' },
        { href: 'colony.html',         label: 'Lunar Colony',   child: true, tier: 'public', icon: 'moon', id: 'colony', created: '2026-07-31' },
        { href: 'mars.html',           label: 'Real-Time Mars', sub: 'Perseverance on a NASA terrain globe',    tier: 'public', icon: 'planet', id: 'mars', created: '2026-08-06' },
        { href: 'jupiter-system.html', label: 'Jupiter System', sub: 'Galilean moons · the Laplace resonance',  tier: 'public', icon: 'planet', id: 'jupiter-system', created: '2026-05-04' },
        { href: 'grs-lab.html',        label: 'Great Red Spot Lab', child: true, tier: 'public', icon: 'planet', id: 'grs-lab', created: '2026-05-31' },
        { href: 'saturn-system.html',  label: 'Saturn System',  sub: 'Moon-sculpted rings · density waves',     tier: 'public', icon: 'planet', id: 'saturn-system', created: '2026-06-06' },
        { href: 'uranus-system.html',  label: 'Uranus System',  sub: 'Tipped 98° · ring shepherds',             tier: 'public', icon: 'planet-ice', id: 'uranus-system', created: '2026-06-22' },
        { href: 'neptune-system.html', label: 'Neptune System', sub: 'Retrograde Triton · rings & arcs',        tier: 'public', icon: 'planet-ice', id: 'neptune-system', created: '2026-05-29' },
        { column: true },
        { section: 'Play with gravity' },
        { href: 'gravity-lab.html',    label: 'Gravity Lab',          sub: 'Live N-body · moons and resonances', tier: 'public', icon: 'gravity', id: 'gravity-lab', created: '2026-05-02' },
        { href: 'orbit-precision.html', label: 'Orbit Precision Lab', sub: 'The Moon to 11 cm, in 3D and live', tier: 'public', icon: 'gravity', id: 'orbit-precision', created: '2026-12-12' },
        { href: 'time-machine.html',   label: 'Orbital Time Machine', sub: 'The solar system ±1 million years', tier: 'public', icon: 'hourglass', badge: 'IN DEV', id: 'time-machine', created: '2026-05-02' },
        { href: 'accretion-disc.html', label: 'Accretion Disc',       sub: 'How planets form in a disc',   tier: 'public', icon: 'accretion', id: 'accretion-disc', created: '2026-05-12' },
    ],

    'deep-space': [
        { section: 'Stars' },
        { href: 'betelgeuse.html',    label: 'Betelgeuse',    sub: 'The red supergiant',           tier: 'public', icon: 'star-red', created: '2026-03-10' },
        { href: 'vega.html',          label: 'Vega',          sub: 'Flattened by its own spin', tier: 'public', icon: 'star-bright', created: '2026-03-03' },
        { href: 'achernar.html',      label: 'Achernar',      sub: 'Spinning near break-up',      tier: 'public', icon: 'star-oblate', created: '2026-05-01' },
        { href: 'sirius.html',        label: 'Sirius Binary', sub: 'The brightest star + its white dwarf', tier: 'public', icon: 'star-binary', created: '2026-03-10' },
        { href: 'sirius-planetary.html', label: 'Sirius Planetary', child: true, tier: 'free', icon: 'planet', id: 'sirius-planetary', created: '2026-05-24' },
        { href: 'wr102.html',         label: 'WR-102',        sub: 'The hottest star known',       tier: 'free',   icon: 'star-wr', created: '2026-03-01' },
        { href: 'star2d.html',        label: 'Star Simulator', sub: 'The HR diagram, interactive', tier: 'public', icon: 'chart', id: 'star2d', created: '2025-12-17' },
        { href: 'star2d-advanced.html', label: 'Advanced 2D Solar', child: true, tier: 'free', icon: 'microscope', id: 'star2d-advanced', created: '2025-12-17' },
        { href: 'exoplanet.html',     label: 'Exoplanet Simulator', sub: 'Any of 4,500 real worlds, in 3D', tier: 'public', icon: 'planet', id: 'exoplanet', created: '2026-12-01' },
        { href: 'star-collider.html', label: 'Star Collider Lab', sub: 'Neutron-star and black-hole mergers', tier: 'public', icon: 'collider', id: 'star-collider', created: '2026-09-20' },
        { column: true },
        { section: 'Black holes' },
        { href: 'sagittarius.html',           label: 'Sagittarius A*',         sub: 'The black hole at our galaxy’s centre', tier: 'public', icon: 'black-hole-core', id: 'sagittarius', created: '2026-04-14' },
        { href: 'ton618.html',                label: 'TON 618',                sub: 'One of the largest known · 6.6×10¹⁰ M☉', tier: 'public', icon: 'black-hole', id: 'ton618', created: '2026-04-24' },
        { href: 'holm15a.html',               label: 'Holm 15A',               child: true, tier: 'public', icon: 'black-hole', id: 'holm15a', created: '2026-07-05' },
        { href: 'abell85.html',               label: 'Abell 85 Pair Timeline', child: true, tier: 'public', icon: 'black-hole', id: 'abell85', created: '2026-07-05' },
        { href: 'merger-twins.html',          label: 'Merger Twins',           child: true, tier: 'public', icon: 'observatory', id: 'merger-twins', created: '2026-07-05' },
        { href: 'blackhole-observatory.html', label: 'Black Hole Observatory', sub: 'Three giants on one canvas', tier: 'public', icon: 'observatory', id: 'blackhole-observatory', created: '2026-07-06' },
        { href: 'black-hole-fluid.html',      label: 'Black Hole Accretion',   sub: 'Gas spiralling into a horizon', tier: 'public', icon: 'accretion', id: 'black-hole-fluid', created: '2026-03-13' },
        { section: 'Galaxy & beyond' },
        { href: 'galactic-map.html', label: 'Galaxy Map',  sub: 'The Milky Way in 3D',             tier: 'free',   icon: 'galaxy', created: '2026-03-11' },
        { href: 'cosmic-web.html',   label: 'Cosmic Web',  sub: 'A million real galaxies, one true scale', tier: 'public', icon: 'web', id: 'cosmic-web', created: '2026-12-27' },
        { href: 'bootes-void.html',  label: 'Boötes Void', sub: 'The great emptiness, and its pull', tier: 'public', icon: 'void', id: 'bootes-void', created: '2026-09-09' },
    ],

    missions: [
        { section: 'Plan & track' },
        { href: 'missions.html',        label: 'Space Missions',  sub: 'Live fleet map · every mission flying now', tier: 'public', icon: 'probe', id: 'missions', created: '2026-04-22' },
        { href: 'mission-planner.html', label: 'Mission Planner', sub: 'Plan a transfer to the Moon or Mars',      tier: 'public', icon: 'target', id: 'mission-planner', created: '2026-05-04' },
        { href: 'launch-planner.html',  label: 'Launch Planner',  sub: 'Upcoming launches + launch-day weather',   tier: 'public', icon: 'rocket', id: 'launch-planner', created: '2026-04-21' },
        { href: 'station-traffic.html', label: 'Station Traffic', sub: 'Arrivals & departures at the ISS and Tiangong', tier: 'public', icon: 'satellite', id: 'station-traffic', created: '2026-12-21' },
        { href: 'orbit-bands.html',     label: 'Orbit Bands',     sub: 'Drag, lifetime & traffic in each band of LEO', tier: 'public', icon: 'atmosphere', id: 'orbit-bands', created: '2026-12-21' },
        { href: 'operations.html',      label: 'Operations',      sub: 'Fleet & debris analysis console',          tier: 'public', icon: 'operations', badge: 'PRO PREVIEW', id: 'operations', created: '2026-04-28' },
        { section: 'Build & fly' },
        { href: 'spaceship-designer.html', label: 'Space Ship Designer', sub: 'Build a rocket · fly it to orbit in 3D', tier: 'public', icon: 'rocket', id: 'spaceship-designer', created: '2026-06-07' },
        { href: 'satellite-designer.html', label: 'Satellite Designer',  sub: 'Build a craft · fly drag vs thrust',     tier: 'public', icon: 'satellite', id: 'satellite-designer', created: '2026-05-18' },
        { href: 'satellite-game.html',     label: 'Satellite Game',      sub: 'Fly live drag · arcade mode', tier: 'public', icon: 'satellite', id: 'satellite-game', created: '2026-05-28' },
    ],

    // Research keeps the 2026-07-25 "run vs read" split the author asked for:
    // Hindcast Lab is the interactive replay for each validation-database
    // event (they land in HINDCAST_BACKLOG.md order); Field Notes is the
    // writing. Each event's replay page still links its own paper in-page.
    //
    // ACTIVE-ID NOTE: the Field Notes hub's id is 'field-notes', NOT 'blog'.
    // The active-item match below is a prefix match in both directions, so an
    // id of 'blog' would light up every 'blog-*' post at once.
    research: [
        { section: 'Hindcast Lab' },
        { href: 'gannon-superstorm.html', label: 'Gannon Superstorm',  sub: 'May 2024 G5 · 72 h replay vs the Ap ceiling', tier: 'public', icon: 'storm', id: 'gannon-superstorm', created: '2026-05-21' },
        { href: 'st-patrick-storm.html',  label: "St. Patrick's Storm", sub: 'Mar 2015 G4 · the community benchmark',      tier: 'public', icon: 'storm-two-step', id: 'st-patrick-storm', created: '2026-07-14' },
        { section: 'Field Notes' },
        { href: 'blog.html',                          label: 'All Field Notes',           sub: 'Post-mortems, hindcasts, methods', tier: 'public', icon: 'notebook', id: 'field-notes' },
        { href: 'blog-physics-you-can-check.html',     label: 'Physics you can check',       sub: 'Oceans, rain, orbits and storms', tier: 'public', icon: 'paper', id: 'blog-physics-you-can-check' },
        { href: 'blog-why-aurora-forecasts-miss.html', label: 'NOAA said G1. Earth got G3.', sub: 'July 4 2026 · the Bz gap',      tier: 'public', icon: 'chart-down', id: 'blog-why-aurora-forecasts-miss' },
        { href: 'blog-gannon-hindcast.html',           label: 'The Index That Lied',        sub: 'Gannon G5 · EN/ES/FR',           tier: 'public', icon: 'paper', id: 'blog-gannon-hindcast' },
        { href: 'blog-stpatrick-hindcast.html',        label: 'The Storm Every Model Takes', sub: "St. Patrick's 2015 · EN/ES/FR", tier: 'public', icon: 'paper', id: 'blog-stpatrick-hindcast' },
        { section: 'Build log' },
        { href: 'recent-development.html',             label: 'Recent Development',        sub: 'What shipped, sprint by sprint', tier: 'public', icon: 'hourglass', id: 'recent-development' },
    ],

    tools: [
        { section: 'Find anything' },
        { href: 'simulations.html', label: 'All Simulations', sub: 'Every simulation we ship, on one page', tier: 'public', icon: 'solar-system', id: 'simulations' },
        { href: 'feedback.html',    label: 'User Feedback',   sub: 'Report a bug · ask for a feature',      tier: 'public', icon: 'notebook', id: 'feedback' },
        { section: 'Engine & methods' },
        { href: 'rust.html',       label: 'Rust/WASM Engine', sub: 'The WebAssembly compute layer', tier: 'free', icon: 'engine', created: '2025-12-17' },
        { href: 'hydro-demo.html', label: 'FARGO Hydro Demo', sub: 'The WASM hydrodynamics proving ground',   tier: 'public', icon: 'fluid', id: 'hydro-demo', created: '2026-05-12' },
    ],
};

// The top level: one dropdown per site section, in js/site-sections.js order.
// `href` is the section's hub page — the label is a real link now, not just a
// menu toggle. See the markup notes in initNav().
// The creation date at the right edge of a menu row (replaced the NEW pill —
// see js/created-date.js). Empty for items that are not simulations.
function _createdMarkup(item) {
    const text = formatCreated(item.created);
    return text
        ? `<time class="ndl-date" datetime="${item.created}" title="Created ${text}">${text}</time>`
        : '';
}

const NAV_DROPDOWNS = SITE_SECTIONS.map(section => ({
    id: section.id,
    label: section.label,
    href: section.href,
    items: NAV_ITEMS[section.id] || [],
}));

// ── Auth helpers ──────────────────────────────────────────────────────────────

const AUTH_KEY = 'pp_auth';

function _getAuth() {
    let auth = null;
    try { auth = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch (_) {}
    if (!auth) { try { auth = JSON.parse(sessionStorage.getItem(AUTH_KEY) || 'null'); } catch (_) {} }
    if (!auth?.signedIn) return null;
    // Superadmin "view as user" override (js/view-as.js). Anti-escalation:
    // applyTo() returns the input unchanged unless the real role is
    // 'superadmin' — anyone else who plants the sessionStorage key is
    // ignored. Server-side calls keep using the real session JWT.
    try {
        const raw = sessionStorage.getItem('pp-view-as');
        if (raw && auth.role === 'superadmin') {
            const o = JSON.parse(raw);
            if (o && o.role) {
                return { ...auth, role: o.role, plan: o.plan ?? auth.plan, _viewAs: true, _realRole: 'superadmin' };
            }
        }
    } catch (_) {}
    return auth;
}

// Tier level determines which menu items + features a user can see.
// Educator sits alongside Basic (level 2) — same data feeds, plus embed
// permission. Institution + Enterprise are Advanced-equivalent (level 3).
// The mapping itself lives in js/tier-config.js (single source of truth);
// this wrapper keeps the existing 0 fallback for blank-plan accounts.
function _tierLevel(plan, role) {
    const lvl = _cfgTierLevel(plan, role);
    return lvl > 0 ? lvl : 0;
}

function _tierRequired(tier) {
    if (tier === 'advanced') return 3;
    if (tier === 'intro') return 2;
    if (tier === 'free') return 1;
    return 0;
}

// ── Global-listener guard ──────────────────────────────────────────────────
// initNav() is called once on import and again on every `auth-changed`
// event (so the admin badge / sign-in state stays fresh). Without this
// guard each re-entry would stack ANOTHER copy of the document/window
// event listeners — the earliest ones then reference stale burger/menu
// DOM nodes (nav.innerHTML = html blows them away on every build), which
// on mobile produced the "can't re-toggle the burger" bug: the original
// click handler was wired to a now-detached element.
//
// We bind once, then always resolve burger/menu via document.getElementById
// so we're operating on the live DOM regardless of how many re-renders
// have happened.
let _globalListenersBound = false;

// Width at or below which the bar collapses to the burger. MUST stay in sync
// with the `@media (max-width: 1280px)` block in js/nav-styles.css — the CSS
// decides what the user sees, this decides whether hover logic may run, and a
// mismatch means hover handlers firing on an accordion (or not firing on a
// bar). tests/nav-responsive.spec.js pins the two together.
const MOBILE_NAV_MAX = 1280;

// Timestamp of the last touchstart, used to ignore the COMPATIBILITY mouse
// events browsers synthesize after a tap. See _canHover().
let _lastTouchAt = 0;

function _getBurger() { return document.getElementById('nav-burger'); }
function _getMenu()   { return document.getElementById('nav-menu');  }

/**
 * May the hover-to-open dropdown behaviour run for this pointer event?
 *
 * THREE gates, and all three earned their place:
 *
 *  1. Not in burger mode. Below MOBILE_NAV_MAX the dropdowns are accordions
 *     inside a panel; hover has no meaning there.
 *  2. The event came from a MOUSE (`pointerType`). This replaced
 *     `matchMedia('(hover: hover) and (pointer: fine)')` in 2026-12: that
 *     query describes the PRIMARY input device, not the one in use, so it
 *     was false on touchscreen laptops driven by a trackpad and in Firefox
 *     configurations that report no hover — menus then never opened on hover
 *     at all (measured: Firefox failed every hover gate in CI). A touch tap
 *     fires pointer events with pointerType 'touch', so this gate keeps the
 *     hover path off touch just as the media query did, per EVENT.
 *  3. The last input was not a touch — the belt to gate 2's braces on
 *     hybrid devices.
 *
 * Gate 3 alone used to be the whole check, and it did not work. After a tap,
 * browsers synthesize a compatibility `mousemove`, which set the flag back to
 * 'false' BEFORE the click landed. The sequence measured on a real tap was:
 * touchstart (flag→true) → mouseover → mouseenter (correctly skipped) →
 * mousemove (flag→false) → click → openDrop() → mouseleave → scheduleClose().
 * So every tap on a dropdown opened it and then closed it ~250ms later, and
 * the mobile menu's dropdowns could not be opened at all. Hence the 800ms
 * quiet period in the touchstart/mousemove listeners below: a mousemove that
 * arrives on the heels of a touch is the browser talking, not the user.
 * (The hover handlers now listen to pointer events, whose pointerType says
 * 'touch' for a tap; the compatibility-mouse trap is still why gate 3 stays.)
 */
function _canHover(e) {
    if (window.innerWidth <= MOBILE_NAV_MAX) return false;
    if (!e || e.pointerType !== 'mouse') return false;
    return document.body.dataset.ppLastWasTouch !== 'true';
}

/**
 * Keep a desktop panel inside the viewport. Panels hang `left: 0` under their
 * chip; a two-column panel under a chip on the right half of the bar would
 * otherwise run off the right edge — and the body does not scroll sideways, so
 * that part of the menu would be unreachable (the horizontal twin of the
 * vertical clip documented in nav-styles.css). Shift it left by exactly the
 * overrun. A no-op in the burger accordion, where the panel is in flow.
 */
function _fitPanel(panel) {
    if (!panel) return;
    panel.style.left = '';
    if (window.innerWidth <= MOBILE_NAV_MAX) return;
    const rect = panel.getBoundingClientRect();
    const over = rect.right - (document.documentElement.clientWidth - 8);
    if (over > 0) panel.style.left = `${-Math.min(over, rect.left - 8)}px`;
}

function _closeAll() {
    const menu = _getMenu();
    const burger = _getBurger();
    menu?.classList.remove('open');
    burger?.classList.remove('open');
    burger?.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
    document.querySelectorAll('nav .nav-drop.open').forEach(d => {
        d.classList.remove('open');
        delete d.dataset.pinned;
        d.querySelector('.nav-drop-toggle')?.setAttribute('aria-expanded', 'false');
    });
}

// ── Nav Builder ──────────────────────────────────────────────────────────────

export function initNav(activeId = '') {
    const nav = document.querySelector('nav');
    if (!nav) return;

    // Lazy-load the cookie-consent banner — module ensures single-mount.
    if (!window._ppConsentLoaded) {
        window._ppConsentLoaded = true;
        import('./cookie-consent.js').catch(() => { window._ppConsentLoaded = false; });
    }

    // Lazy-load the "View as user" widget (superadmin-only; self-gates).
    // Real-role check happens inside view-as.js — non-superadmins get nothing.
    if (!window._ppViewAsLoaded) {
        window._ppViewAsLoaded = true;
        import('./view-as.js').then(m => m.mount?.()).catch(() => { window._ppViewAsLoaded = false; });
    }

    const auth = _getAuth();
    const userTier = _tierLevel(auth?.plan, auth?.role);
    const isSignedIn = !!auth;
    const isAdmin = auth?.role === 'admin' || auth?.role === 'superadmin';

    // Educator tier carries a "Powered by Parkers Physics" attribution
    // requirement. Mount the badge once; it self-renders on auth-changed
    // so a plan switch toggles visibility without a reload. Cheap to
    // import even when no badge is shown — the module is ~1.5kb.
    import('./attribution-badge.js')
        .then(m => m.mountAttributionBadge?.())
        .catch(() => { /* nav must not break if the badge module fails */ });

    // First-party analytics: auto-tracks page views, time-on-page, scroll
    // depth, and (opt-in) clicks. Side-effect import — singleton inside.
    //
    // Shared identify bootstrap: identify() was previously only wired into
    // the auth pages (signin/signup/auth-callback/settings/welcome), so a
    // returning user landing straight on an app page never tagged their
    // analytics_events rows with a user_id. The admin "unique users" KPIs
    // filter out null user_id, so they read 0 despite real traffic. nav.js
    // loads on every page and re-runs on `auth-changed`, so this is the
    // single place that reliably knows "who is signed in, on every page".
    // Guarded on the user id so re-renders don't spam identify()/heartbeat;
    // a sign-out (auth → null) resets the guard so a later sign-in
    // re-identifies.
    import('./analytics.js')
        .then(m => {
            const uid = auth?.id;
            if (uid && window._ppAnalyticsIdentified !== uid) {
                window._ppAnalyticsIdentified = uid;
                m.analytics?.identify?.(uid, { plan: auth.plan, role: auth.role });
            } else if (!uid) {
                window._ppAnalyticsIdentified = null;
            }
        })
        .catch(() => { /* analytics must not break nav */ });

    // Re-render nav when profile fetches real role (fixes admin button
    // not showing because nav rendered before fetchProfile() resolved)
    if (!nav._authListener) {
        nav._authListener = true;
        window.addEventListener('auth-changed', () => initNav(activeId));
    }

    // The brand IS the home link, and carries aria-current on the home page.
    // There used to be a separate "Home" nav-item beside it; it pointed at the
    // same URL and cost ~60px of a bar that had 16px of headroom at 1281px.
    let html = `
        <a href="/index.html" class="nav-brand" aria-label="Parkers Physics home"${activeId === 'home' ? ' aria-current="page"' : ''}>
            <img src="${LOGO_IMG}" class="nav-logo-img" alt="Parkers Physics">
            Parkers Physics
        </a>
        <button type="button" class="nav-burger" id="nav-burger" aria-label="Menu" aria-expanded="false">
            <span class="burger-line"></span>
            <span class="burger-line"></span>
            <span class="burger-line"></span>
        </button>
        <div class="nav-menu" id="nav-menu">
    `;

    // Dropdown menus — one per section, from js/site-sections.js.
    for (const dd of NAV_DROPDOWNS) {
        // The hub page itself is active (activeId is the section id, which is
        // what each generated hub passes to initNav). Exact match, not the
        // prefix match used for items: 'space-weather' is both a section id
        // and a page basename, and a prefix match would light the section up
        // from unrelated ids that happen to share a stem.
        const sectionActive = activeId === dd.id;
        // An EMPTY activeId (pages that call initNav("")) matches nothing:
        // ''.startsWith test below is true for every id, and lit all five
        // sections as active on signin/dpa/… until 2026-11.
        const anyActive = sectionActive || (!!activeId && dd.items.some(i => {
            if (i.section || i.column) return false;
            const itemId = i.id || i.href.replace('.html', '');
            return itemId === activeId || itemId.startsWith(activeId) || activeId.startsWith(itemId);
        }));

        html += `<div class="nav-drop" data-drop="${dd.id}">`;
        // Two controls, one chip. See the SPLIT TOP-LEVEL CONTROLS note in the
        // file header: the label is a real link to the section hub, the caret
        // is the menu disclosure. Keeping them separate is what lets the touch
        // path stay identical to the old bare-button behaviour.
        html += `<a href="/${dd.href}" class="nav-drop-btn${anyActive ? ' active' : ''}"${sectionActive ? ' aria-current="page"' : ''}>${dd.label}</a>`;
        html += `<button type="button" class="nav-drop-toggle" aria-haspopup="true" aria-expanded="false" aria-controls="navdrop-${dd.id}" aria-label="${dd.label} menu"><span class="nav-caret">&#9662;</span></button>`;
        // `.nav-drop-inner` exists for the MOBILE accordion: the panel
        // animates `grid-template-rows: 0fr → 1fr`, which needs exactly one
        // grid child to size against. That replaced a `max-height: 600px`
        // hack that silently clipped the Space Weather menu — 1015px of
        // content, so its last 7 links were unreachable on every phone.
        // role="none" keeps the wrapper out of the a11y tree so the links
        // stay direct menuitem children of role="menu".
        // WIDE panels: a `{ column: true }` marker splits the menu into two
        // side-by-side columns on desktop; in the burger accordion the
        // columns simply stack (nav-styles.css). Both columns live INSIDE
        // `.nav-drop-inner`, which must stay the accordion's single grid child.
        const wide = dd.items.some(i => i.column);
        html += `<div class="nav-drop-menu${wide ? ' nav-drop-menu--wide' : ''}" id="navdrop-${dd.id}" role="menu"><div class="nav-drop-inner" role="none">`;
        if (wide) html += `<div class="nav-drop-cols" role="none"><div class="nav-drop-col" role="none">`;

        for (const item of dd.items) {
            if (item.column) {
                html += `</div><div class="nav-drop-col" role="none">`;
                continue;
            }
            if (item.section) {
                html += `<div class="nav-drop-section">${item.section}</div>`;
                continue;
            }
            // Compact nested item (EarthView → AurOracle …): title only, no
            // sub-line or badge, indented under its parent. Tier gating still
            // applies — a gated child points at sign-in like any other item.
            if (item.child) {
                const okChild = userTier >= _tierRequired(item.tier) || item.tier === 'public';
                const _cid = item.id || item.href.replace('.html', '');
                const _cAct = okChild && !!activeId && (_cid === activeId || _cid.startsWith(activeId) || activeId.startsWith(_cid));
                html += `<a href="${okChild ? `/${item.href}` : '/signin.html'}" class="nav-drop-link nav-drop-link--child${_cAct ? ' active' : ''}" role="menuitem"${okChild ? '' : ' style="opacity:0.45" title="Sign up for free to access"'}>
                    <span class="ndl-icon">${navIcon(item.icon)}</span>
                    <span class="ndl-body"><span class="ndl-title">${item.label}</span></span>${_createdMarkup(item)}
                </a>`;
                continue;
            }

            const required = _tierRequired(item.tier);
            const hasAccess = userTier >= required || item.tier === 'public';

            if (!hasAccess && item.tier === 'advanced') {
                html += `<a href="/pricing.html" class="nav-drop-link" style="opacity:0.5" role="menuitem" title="Available on Advanced plan">
                    <span class="ndl-icon">${navIcon(item.icon)}</span>
                    <span class="ndl-body">
                        <span class="ndl-title">${item.label} <span class="nav-badge-pro">PRO</span></span>
                        <span class="ndl-sub">${item.sub}</span>
                    </span>${_createdMarkup(item)}
                </a>`;
            } else if (!hasAccess) {
                html += `<a href="/signin.html" class="nav-drop-link" style="opacity:0.4" role="menuitem" title="Sign up for free to access">
                    <span class="ndl-icon">${navIcon(item.icon)}</span>
                    <span class="ndl-body">
                        <span class="ndl-title">${item.label} <span style="font-size:.6rem;color:#665">Sign up</span></span>
                        <span class="ndl-sub">${item.sub}</span>
                    </span>${_createdMarkup(item)}
                </a>`;
            } else {
                const _hid = item.id || item.href.replace('.html','');
                const _isAct = !!activeId && (_hid === activeId || _hid.startsWith(activeId) || activeId.startsWith(_hid));
                html += `<a href="/${item.href}" class="nav-drop-link${_isAct ? ' active' : ''}" role="menuitem">
                    <span class="ndl-icon">${navIcon(item.icon)}</span>
                    <span class="ndl-body">
                        <span class="ndl-title">${item.label}${item.badge
                            ? ` <span class="nav-badge-pro nav-badge-note">${item.badge}</span>`
                            : ''}</span>
                        <span class="ndl-sub">${item.sub}</span>
                    </span>${_createdMarkup(item)}
                </a>`;
            }
        }

        if (wide) html += `</div></div>`;   // .nav-drop-col / .nav-drop-cols
        // Every menu ends on its hub page: the menu is the curated way in, the
        // hub is the complete one, and this says so in the panel itself.
        html += `<a href="/${dd.href}" class="nav-drop-all" role="menuitem">See everything in ${dd.label} <span aria-hidden="true">→</span></a>`;
        html += `</div></div></div>`;   // .nav-drop-inner / .nav-drop-menu / .nav-drop
    }

    // The full catalog (simulations.html) is the first item of the Tools
    // menu since the 2026-11-30 restructure, replacing the flat "Simulations"
    // link that used to sit here — the bar had room for seven section chips
    // only by giving that slot up. tests/simulations-catalog.mjs pins the
    // catalog's place in NAV_ITEMS so a refactor cannot orphan it.

    // Spacer + auth
    html += '<span class="nav-spacer"></span>';

    // Utility text-links (Dashboard · Account · Pricing) + PRO promo.
    // Signed-out users only get Pricing (Dashboard/Account require auth).
    // The PRO promo nudges Free/Basic users toward the simulations
    // unlocked by Advanced: Satellites, Launch Planner, Upper Atmosphere.
    const isPro = userTier >= 3;
    html += `<div class="nav-utility-links">`;
    if (isSignedIn) {
        html += `<a href="/dashboard.html" class="nav-util-link">Dashboard</a>`;
        html += `<a href="/account.html" class="nav-util-link">Account</a>`;
    }
    html += `<a href="/pricing.html" class="nav-util-link">Pricing</a>`;
    if (!isPro) {
        html += `<a href="/pricing.html" class="nav-pro-promo" title="Unlock Satellites, Launch Planner & Upper Atmosphere with PRO">
            <span class="nav-pro-spark">✨</span><span class="nav-pro-text">PRO unlocks Satellites · Launch Planner · Upper Atmosphere</span><span class="nav-pro-arrow" aria-hidden="true">→</span>
        </a>`;
    }
    html += `</div>`;

    html += '<span class="nav-auth-sep"></span>';

    if (isSignedIn) {
        // Notification bell (any paid tier or admin). PAID_PLAN_IDS is the
        // canonical set from js/tier-config.js.
        const canAlert = PAID_PLAN_IDS.has(auth?.plan) || isAdmin;
        if (canAlert) {
            html += `<div class="nav-bell-wrap" id="nav-bell-wrap">
                <button class="nav-bell" id="nav-bell-btn" title="Alerts" aria-label="Notifications">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                    </svg>
                    <span class="nav-bell-badge" id="nav-bell-badge" style="display:none">0</span>
                </button>
                <div class="nav-bell-dropdown" id="nav-bell-dropdown" style="display:none">
                    <div class="nav-bell-header">
                        <span style="font-weight:700;font-size:.82rem;color:#ccc">Alerts</span>
                        <button id="nav-bell-read-all" style="background:none;border:none;color:var(--accent,#0cf);cursor:pointer;font-size:.68rem;font-family:inherit">Mark all read</button>
                    </div>
                    <div class="nav-bell-list" id="nav-bell-list">
                        <div style="padding:20px;text-align:center;color:#556;font-size:.78rem">No alerts yet</div>
                    </div>
                    <a href="/dashboard.html" class="nav-bell-footer">View all alerts</a>
                </div>
            </div>`;
        }
        if (auth?.role === 'tester') {
            html += `<span class="nav-item" style="background:rgba(0,200,200,.12);color:#0cc;border-color:rgba(0,200,200,.25);font-weight:700;font-size:.7rem;cursor:default">TESTER</span>`;
        }
        if (isAdmin) {
            html += `<a href="/admin.html" class="nav-item nav-admin-link">${auth.role === 'superadmin' ? 'SUPER' : 'ADMIN'}</a>`;
        }
        html += `<button class="nav-item nav-signout" id="nav-signout-btn">Sign Out</button>`;
    } else {
        html += `<a href="/signin.html" class="nav-item nav-login">Sign In</a>`;
        html += `<a href="/signup.html" class="nav-item nav-signup">Sign Up Free</a>`;
    }

    html += '</div>';

    // ── Preserve the open menu across a re-render ────────────────────────
    //
    // initNav() re-runs on `auth-changed`, which lands ~2-3s after load once
    // the Supabase session resolves — comfortably after a mobile visitor has
    // tapped the burger. `nav.innerHTML = html` then replaces the menu, so
    // the .open class went with it: the panel vanished mid-use, the burger
    // reverted to aria-expanded="false", and — the real damage —
    // `document.body.style.overflow` stayed 'hidden' because only _closeAll()
    // ever clears it. Nothing reopened the menu, so nothing ever cleared the
    // lock: the page was left permanently unscrollable on touch.
    //
    // Snapshot before, restore after, keyed by dropdown id rather than index
    // so tier gating cannot shift the mapping.
    //
    // DESKTOP FLICKER (2026-12): `auth-changed` fires several times per load
    // (initial session, profile fetch, every token refresh) and almost always
    // produces the SAME bar. Each one used to rebuild it anyway, and the
    // snapshot above only covered the burger panel — so a desktop menu the
    // pointer was resting in vanished, and because the pointer was already
    // inside the new element no `mouseenter` fired to bring it back. That is
    // the "nav flickers on hover" report. Two fixes, both needed:
    //   1. identical markup ⇒ do not touch the DOM at all;
    //   2. a real rebuild restores a desktop menu that was PINNED by a click
    //      or still under the pointer (`:hover` read on the OLD node, before
    //      it is replaced), with transitions off for that frame so it does
    //      not replay its fade-in from opacity 0.
    if (nav._ppNavHtml === html && document.getElementById('nav-menu')) return;

    const _prevMenu = document.getElementById('nav-menu');
    const _wasOpen = !!_prevMenu?.classList.contains('open');
    const _openDropIds = [...nav.querySelectorAll('.nav-drop.open')]
        .filter(d => _wasOpen || d.dataset.pinned === '1' || d.matches(':hover'))
        .map(d => ({ id: d.dataset.drop, pinned: d.dataset.pinned === '1' }));

    if (_openDropIds.length) nav.classList.add('nav-no-anim');
    nav.innerHTML = html;
    nav._ppNavHtml = html;

    if (_wasOpen) {
        const menuEl = document.getElementById('nav-menu');
        const burgerEl = document.getElementById('nav-burger');
        menuEl?.classList.add('open');
        burgerEl?.classList.add('open');
        burgerEl?.setAttribute('aria-expanded', 'true');
        document.body.style.overflow = 'hidden';
    }
    for (const { id, pinned } of _openDropIds) {
        const drop = nav.querySelector(`.nav-drop[data-drop="${id}"]`);
        if (!drop) continue;
        drop.classList.add('open');
        if (pinned) drop.dataset.pinned = '1';
        drop.querySelector('.nav-drop-toggle')?.setAttribute('aria-expanded', 'true');
        _fitPanel(drop.querySelector('.nav-drop-menu'));
    }
    if (_openDropIds.length) {
        // Two frames: the first paints the restored state with no transition,
        // the second hands transitions back for the user's next move.
        requestAnimationFrame(() => requestAnimationFrame(
            () => nav.classList.remove('nav-no-anim')));
    }

    // ── Event handlers ────────────────────────────────────────────────────

    // ── Per-render, bound to the FRESH burger/menu DOM nodes ──────────────
    // These two listeners live on elements that were just created by
    // `nav.innerHTML = html`, so each initNav re-entry gets them anew
    // without any stale references. The globally-bound listeners below
    // always look up the live DOM by id.
    const burger = document.getElementById('nav-burger');
    const menu   = document.getElementById('nav-menu');

    burger?.addEventListener('click', (e) => {
        // stopPropagation keeps the "close on outside click" handler
        // below from firing on the same event bubble path.
        e.stopPropagation();
        const willOpen = !menu.classList.contains('open');
        if (willOpen) {
            menu.classList.add('open');
            burger.classList.add('open');
            burger.setAttribute('aria-expanded', 'true');
            document.body.style.overflow = 'hidden';
        } else {
            _closeAll();
        }
    });

    menu?.addEventListener('click', e => {
        // `.nav-drop-btn` is in this list because it is a LINK now (to the
        // section hub), not the menu toggle it used to be. Without it, tapping
        // a section label in burger mode navigated away and left the panel
        // open over the page that had just loaded — the exact symptom the
        // MOBILE_NAV_MAX note below describes, reintroduced by a new element.
        // The caret (`.nav-drop-toggle`) is deliberately NOT here: it opens
        // the accordion, so closing the whole panel on it would make the
        // section menus unreachable on touch.
        if (e.target.closest('.nav-drop-link') || e.target.closest('.nav-item')
            || e.target.closest('.nav-drop-btn') || e.target.closest('.nav-drop-all')) {
            // Only close on mobile — on desktop, dropdown link clicks
            // navigate normally and the menu goes away with the page.
            // MOBILE_NAV_MAX, not a second hardcoded breakpoint: this used to
            // say 1024 and silently disagreed with the CSS the moment the
            // burger threshold moved, leaving the panel open over the page a
            // visitor had just navigated to.
            if (window.innerWidth <= MOBILE_NAV_MAX) _closeAll();
        }
    });

    // ── Global listeners — bound ONCE across all initNav re-entries ───────
    if (!_globalListenersBound) {
        _globalListenersBound = true;

        // Track whether last interaction was touch (for hybrid devices).
        // Attached to document (not nav) so the flag survives re-renders.
        document.addEventListener('touchstart', () => {
            _lastTouchAt = Date.now();
            document.body.dataset.ppLastWasTouch = 'true';
        }, { passive: true });
        document.addEventListener('mousemove', () => {
            // Ignore the compatibility mousemove a browser fires just after a
            // tap — treating it as "the user picked up a mouse" is what broke
            // dropdowns on touch. See _canHover() for the measured sequence.
            if (Date.now() - _lastTouchAt < 800) return;
            document.body.dataset.ppLastWasTouch = 'false';
        }, { passive: true });

        // Close on outside click.
        document.addEventListener('click', e => {
            if (!e.target.closest('nav')) _closeAll();
        });
        // …and on an outside TAP. WebKit (iPad / iOS Safari) sends no click
        // for a tap on a part of the page that is not itself clickable, so on
        // an iPad in landscape — the hover bar, driven by touch — a menu tapped
        // open could not be tapped shut from the page (measured 2026-12,
        // tests/nav-touch.spec.js on webkit-nav). A finger that SCROLLS ends in
        // pointercancel, not pointerup, so swiping the page does not close it.
        document.addEventListener('pointerup', e => {
            if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
            if (!e.target.closest || e.target.closest('nav')) return;
            _closeAll();
        }, { passive: true });

        // Escape closes dropdowns and mobile menu — and moves focus ONLY when
        // the nav actually had something open. This used to focus the burger
        // on EVERY Escape anywhere on the page, stealing focus from any page
        // dialog/panel that closes on Esc (the EarthView day view lost its
        // focus-return to it). It also looked for the open dropdown AFTER
        // _closeAll() had closed it, so it could never find one; the snapshot
        // below is taken first.
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            const openBtn = document.querySelector('nav .nav-drop.open .nav-drop-toggle');
            const menuOpen = !!_getMenu()?.classList.contains('open');
            if (!openBtn && !menuOpen) return;
            _closeAll();
            if (openBtn && openBtn.offsetParent !== null) openBtn.focus();
            else _getBurger()?.focus();
        });
    }

    // ── Dropdown hover (desktop) + click (touch/mobile) ──────────────────
    nav.querySelectorAll('.nav-drop').forEach(drop => {
        const btn = drop.querySelector('.nav-drop-toggle');
        const dropMenu = drop.querySelector('.nav-drop-menu');
        let closeTimer = null;

        function openDrop() {
            clearTimeout(closeTimer);
            // Close sibling dropdowns — on the BAR only. In the burger the
            // menus are stacked accordions, and collapsing one ABOVE the row
            // just tapped pulled that row up by the collapsed menu's height
            // (measured 2026-12 at 390×844: 300–730 px, i.e. off the screen,
            // tests/nav-touch.spec.js "jump"). There each accordion opens and
            // closes on its own caret only.
            const burger = window.innerWidth <= MOBILE_NAV_MAX;
            nav.querySelectorAll('.nav-drop.open').forEach(d => {
                if (d !== drop && !burger) {
                    d.classList.remove('open');
                    delete d.dataset.pinned;
                    d.querySelector('.nav-drop-toggle')?.setAttribute('aria-expanded', 'false');
                }
            });
            const wasOpen = drop.classList.contains('open');
            drop.classList.add('open');
            btn?.setAttribute('aria-expanded', 'true');
            // Re-fit only on the closed→open edge: re-entering an already
            // open panel must not reset and re-measure its offset under the
            // pointer.
            if (!wasOpen) _fitPanel(dropMenu);
        }

        function closeDrop() {
            clearTimeout(closeTimer);
            drop.classList.remove('open');
            delete drop.dataset.pinned;
            btn?.setAttribute('aria-expanded', 'false');
        }

        function scheduleClose() {
            clearTimeout(closeTimer);
            closeTimer = setTimeout(closeDrop, 250);
        }

        // Desktop: hover with 250ms grace period. _canHover() is what keeps
        // this entire path off touch devices and out of the burger menu.
        drop.addEventListener('pointerenter', e => {
            if (!_canHover(e)) return;
            openDrop();
        });
        drop.addEventListener('pointerleave', e => {
            if (_canHover(e)) scheduleClose();
        });

        // Keep open when hovering the dropdown menu itself.
        //
        // NO `pointerleave` on the menu (removed 2026-12): the menu is a
        // DESCENDANT of the drop, so the drop's own pointerleave already
        // fires when the pointer leaves both. A menu-level leave fired when
        // the pointer moved from the panel back onto its own chip — and the
        // panel's ::before hover bridge reaches 12px up INTO the chip row, so
        // approaching a chip from below put the pointer on the freshly opened
        // bridge first; the next pixel up "left the menu" and closed it 250ms
        // later with the pointer resting on the chip. Found by the recorded
        // gate (tests/nav-flicker.spec.js 'dwell on each chip'); every chip,
        // every engine.
        if (dropMenu) {
            dropMenu.addEventListener('pointerenter', e => {
                if (_canHover(e)) clearTimeout(closeTimer);
            });
        }

        // Click/tap toggle — works on all devices, EXCEPT that a mouse click
        // on the caret of a menu the pointer is HOVERING never closes it
        // (owner, 2026-12: "i dont want it to close if its hovered"). It
        // used to toggle unless the click landed within 700 ms of the hover
        // that opened it, so a reader who hovered, read, then clicked the
        // caret saw the menu vanish under the pointer — and a slow driver or
        // a slow hand crossed that window (measured 720 ms on real macOS
        // Chrome/Edge). The click PINS instead; leaving still closes (the
        // drop's pointerleave), as do Esc and a click elsewhere. Taps
        // (touch / pen, or the burger accordion) and the keyboard (detail 0
        // — an Enter/Space on the focused caret) keep the plain toggle:
        // :hover sticks after a tap on some phones and a keyboard user has
        // no other way to close it.
        btn?.addEventListener('click', e => {
            e.stopPropagation();
            e.preventDefault();
            const hoveredByMouse = e.detail > 0
                && window.innerWidth > MOBILE_NAV_MAX
                && e.pointerType !== 'touch' && e.pointerType !== 'pen'
                && document.body.dataset.ppLastWasTouch !== 'true'
                && drop.matches(':hover');
            if (drop.classList.contains('open') && !hoveredByMouse) {
                closeDrop();
            } else {
                clearTimeout(closeTimer);
                openDrop();
                drop.dataset.pinned = '1';
            }
        });
    });

    // Sign out — use auth module to clear Supabase session + local storage
    document.getElementById('nav-signout-btn')?.addEventListener('click', async () => {
        try {
            const { auth } = await import('./auth.js');
            await auth.ready();
            auth.signOut('/index.html');
        } catch (_) {
            // Fallback if auth module fails to load
            try { localStorage.removeItem(AUTH_KEY); } catch (_e) {}
            try { sessionStorage.removeItem(AUTH_KEY); } catch (_e) {}
            window.location.href = '/index.html';
        }
    });

    // ── Notification bell ────────────────────────────────────────────────
    const bellBtn      = document.getElementById('nav-bell-btn');
    const bellDropdown = document.getElementById('nav-bell-dropdown');
    const bellBadge    = document.getElementById('nav-bell-badge');
    const bellList     = document.getElementById('nav-bell-list');

    if (bellBtn && bellDropdown) {
        // Toggle dropdown on click
        bellBtn.addEventListener('click', e => {
            e.stopPropagation();
            const open = bellDropdown.style.display === 'none';
            bellDropdown.style.display = open ? 'block' : 'none';
        });

        // Close on outside click
        document.addEventListener('click', e => {
            if (!e.target.closest('#nav-bell-wrap')) {
                bellDropdown.style.display = 'none';
            }
        });

        // Mark all read
        document.getElementById('nav-bell-read-all')?.addEventListener('click', () => {
            window.dispatchEvent(new CustomEvent('alert-mark-all-read'));
        });

        // Listen for alert updates
        window.addEventListener('user-alert', e => {
            const { recent, unread } = e.detail;
            // Update badge
            if (bellBadge) {
                bellBadge.textContent = unread > 99 ? '99+' : unread;
                bellBadge.style.display = unread > 0 ? '' : 'none';
            }
            // Update list (show last 8)
            if (bellList && recent) {
                if (!recent.length) {
                    bellList.innerHTML = '<div style="padding:20px;text-align:center;color:#556;font-size:.78rem">No alerts yet</div>';
                    return;
                }
                bellList.innerHTML = recent.slice(0, 8).map(a => {
                    const age = _relTime(a.created_at);
                    const sevCol = a.severity === 'critical' ? '#ff4444' : a.severity === 'warning' ? '#ffaa00' : '#44cc88';
                    const readCls = a.read ? ' style="opacity:.5"' : '';
                    return `<div class="nav-bell-item"${readCls}>
                        <span class="nav-bell-dot" style="background:${sevCol}"></span>
                        <div class="nav-bell-content">
                            <div class="nav-bell-title">${_escHtml(a.title)}</div>
                            <div class="nav-bell-body">${_escHtml(a.body?.slice(0, 100) ?? '')}</div>
                            <div class="nav-bell-time">${age}</div>
                        </div>
                    </div>`;
                }).join('');
            }
        });
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function _relTime(isoStr) {
    const ms = Date.now() - new Date(isoStr).getTime();
    if (ms < 60_000) return 'Just now';
    if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
    if (ms < 86400_000) return `${Math.floor(ms / 3600_000)}h ago`;
    return `${Math.floor(ms / 86400_000)}d ago`;
}

function _escHtml(s) {
    return s == null ? '' : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
