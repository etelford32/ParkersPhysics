/**
 * site-sections.js — single source of truth for the site's TOP-LEVEL structure
 * ═══════════════════════════════════════════════════════════════════════════
 * Seven content sections, each with a hub page (2026-11-30 restructure —
 * see the note at the top of SITE_SECTIONS). Consumed by:
 *
 *   - js/nav.js                    the top-level dropdowns (id, label, hub
 *                                  href and the section headers inside each
 *                                  menu all come from here; nav.js owns only
 *                                  the CURATED item list per menu)
 *   - js/simulations-catalog.js    SIM_CATEGORIES is DERIVED from this list,
 *                                  so the catalog page's sections and the
 *                                  nav's top level cannot drift apart
 *   - scripts/build-section-pages.mjs
 *                                  bakes one static hub page per section
 *   - tests/site-sections.mjs      structural gate
 *
 * WHY THIS EXISTS
 * ───────────────
 * The nav grew to nine top-level items (Home · Simulations · Earth · Space
 * Weather · Hindcast Lab · Field Notes · Stars · Black Holes · Simulators) and
 * two failures followed from that, both measured on 2026-08-25:
 *
 *  1. HORIZONTAL. The bar fit every desktop width by 10–16px. That is not a
 *     margin, it is a coincidence — `.nav-menu` is `flex-wrap: nowrap` with
 *     `flex-shrink: 0` on everything except `.nav-utility-links`, over a `nav`
 *     that is `overflow: visible` on a body that does not scroll sideways, so
 *     the first item that does not fit becomes UNREACHABLE rather than
 *     clipped. One more menu, or a slightly wider system font, spent it.
 *
 *  2. VERTICAL — and this one was already live. "Space Weather" had grown to
 *     18 links across 3 sections: a 1110px panel hanging off a 50px bar. On
 *     every common laptop the bottom of it was simply off the screen, with
 *     nothing to scroll:
 *
 *          1366×768   7 links unreachable  (Jupiter … Galaxy)
 *          1536×864   5 links unreachable
 *          1440×900   4 links unreachable
 *          1920×1080  2 links unreachable
 *
 *     Exactly the same failure as the `max-height: 600px` mobile accordion
 *     bug documented in js/nav-styles.css, on the other axis, and for the same
 *     reason: a menu was allowed to grow without anything measuring it.
 *
 * The root cause behind both was an information architecture that had stopped
 * describing the product. "Space Weather" held Jupiter, Saturn, Uranus,
 * Neptune, the mission roster and the Milky Way map; "Simulators" was a
 * leftovers bin on a site where every page is a simulator; "Stars" and "Black
 * Holes" each spent a top-level slot on four to six links.
 *
 * So the top level is now FIVE physical domains plus the full catalog, each
 * one a real destination:
 *
 *      Space Weather   the Sun to the magnetosphere — the forecasting product
 *      Earth & Orbit   the near-Earth environment and the craft flying in it
 *      Local Space     the solar system and our galactic neighbourhood
 *      Deep Space      individual stars and strong-field spacetime
 *      Research        validation, methods, and the writing
 *      Simulations     the complete index (js/simulations-catalog.js)
 *
 * 2026-11-30: the owner's curiosity-first schema replaced the five domains
 * above with Earth · Space Weather · Solar System · Deep Space · Missions ·
 * Research · Tools (the flat "Simulations" link became Tools' first item).
 * Menus may now be WIDE (two columns, `{ column: true }` in NAV_ITEMS) and
 * carry compact nested items (`child: true`, counted as half a link) — the
 * cap below applies PER COLUMN.

 * INVARIANT — MENUS MUST FIT THE SCREEN
 * ─────────────────────────────────────
 * A nav menu is capped at ~10 links and ~3 section headers, which lands under
 * 700px and therefore fits the 768px-tall laptop that is the floor. That cap
 * is what the hub pages are FOR: the menu is the curated way in, the hub is
 * the complete one. `tests/nav-responsive.spec.js` measures the rendered panel
 * against the viewport at 768/864/900/1080 and fails on a single link that
 * falls below the fold, so this cannot rot again by accident.
 *
 * ADDING A SECTION
 * ────────────────
 *   1. Append an entry below.
 *   2. Add its curated item list to NAV_ITEMS in js/nav.js.
 *   3. Run `node scripts/build-section-pages.mjs` to bake its hub page.
 *   4. Register the hub page in NON_SIMULATION_PAGES.
 *   5. Run `node tests/site-sections.mjs tests/simulations-catalog.mjs`
 *      and `node scripts/lint-nav.mjs`.
 * Re-measure the bar afterwards: at 1281px the widest state (admin, system
 * font) had +16px of headroom with seven dropdowns, and a sixth top-level
 * item is what spends it.
 *
 * Field reference
 *   id        kebab-case key. Also the SIM_CATEGORIES id, so every simulation
 *             filed under this section carries `category: <id>`.
 *   label     the nav's top-level button text. Short — it is bar width.
 *   href      the section's hub page, root-relative.
 *   icon      glyph id from js/glyphs.js (GLYPH_IDS).
 *   tagline   hub hero eyebrow, above the headline.
 *   headline  hub hero <h1>. Says what the domain IS, not what we sell.
 *   intro     hub hero paragraph, one or two sentences.
 *   note      one line, used as the section's blurb on simulations.html.
 *   groups    sub-groups WITHIN the section. These are the section headers in
 *             the nav menu and the sub-headings on the hub page. Every
 *             simulation in this section must name one of these group ids.
 *   extras    OPTIONAL. Sub-groups whose entries are declared inline instead
 *             of coming from the catalog, for pages that belong on a hub but
 *             are not simulations — the Field Notes essays under Research are
 *             the case this exists for. Same shape as `groups`, plus a `links`
 *             array of { href, title, blurb, icon, badge? } (badge: never 'NEW' — see created-date.js). They render as
 *             ordinary cards after the catalog groups. Do NOT use this to
 *             smuggle a simulation onto a hub without cataloguing it: the
 *             catalog's drift gate cannot see these, so tests/site-sections.mjs
 *             requires every extra href to be in NON_SIMULATION_PAGES.
 */

export const SITE_SECTIONS = [
    // ── 2026-11-30 restructure (owner's schema) ─────────────────────────────
    // The top level now reads the way a CURIOUS visitor browses — by the
    // thing they want to look at (Earth, the Sun, Mars, a black hole), not by
    // the Sun-to-Earth causal chain the forecasting product runs on. Three
    // consequences, each deliberate:
    //   • Earth comes first, and it holds the geospace pages (TIGA, Ring
    //     Current, Upper Atmosphere, Shielding Lab) under "Earth's shield" —
    //     the planet's magnetic field is something people think of as
    //     belonging to Earth.
    //   • The planets left the old "Local Space" label for "Solar System";
    //     the Galaxy Map moved to Deep Space, the mission pages to Missions.
    //   • Missions and Tools are new sections. The flat "Simulations" link is
    //     now the first item of Tools.
    // Section IDS and hub HREFS that already existed are kept (earth-orbit,
    // local-space …) so no shipped URL or catalogue category moved; only
    // labels, groups and membership changed.
    {
        id: 'earth-orbit',
        label: 'Earth',
        href: 'earth-orbit.html',
        icon: 'earth',
        tagline: 'Our planet, live',
        headline: 'Earth — the weather, the ground beneath it, and the shield above it',
        intro: 'Live global weather and your own forecast, the sea floor and the deep interior, the magnetic '
             + 'field that shields us, and everything in orbit around us — on measured data, not illustrations.',
        note: 'Live weather, the ground beneath it, Earth’s magnetic shield, and what is orbiting overhead.',
        groups: [
            { id: 'live-planet', label: 'Live planet',
              note: 'The globe right now: weather, air, ice, volcanoes — and your own sky and forecast.' },
            { id: 'ground', label: 'The ground beneath',
              note: 'The sea floor, the deep interior, and the plates — back through 250 million years.' },
            { id: 'shield', label: 'Earth’s shield',
              note: 'The magnetic field, the ring current and the upper air that take the hit when the Sun erupts.' },
            { id: 'around-earth', label: 'Around Earth',
              note: 'Every tracked satellite, and the asteroids passing close by.' },
        ],
    },
    {
        id: 'space-weather',
        label: 'Space Weather',
        // NOT 'space-weather.html' — that is the sign-in-gated live console
        // (SPACE_WEATHER_DASHBOARD_PLAN.md §3), which bounces signed-out
        // visitors to signin.html and so cannot be the public landing page
        // for a whole nav section. The hub carries the -hub suffix and links
        // the console as its first card.
        href: 'space-weather-hub.html',
        icon: 'space-weather',
        tagline: 'The Sun, live',
        headline: 'Space weather, forecast from the physics',
        intro: 'The Sun erupts, the wind carries it, and 1–4 days later something happens to the magnetosphere. '
             + 'These pages run that chain end to end on live NOAA and NASA feeds — and score themselves against what actually arrived.',
        note: 'The live Sun, the storms it launches, and forecasts scored against what arrived.',
        groups: [
            { id: 'live', label: 'Live conditions',
              note: 'What the Sun, the solar wind and the aurora are doing right now.' },
            { id: 'forecast', label: 'Forecasting',
              note: 'Arrival times, CMEs in flight and regions rotating in — with the skill scores attached.' },
            { id: 'solar-physics', label: 'How the Sun works',
              note: 'The solvers underneath — flux ropes, MHD in the convection zone, and the Parker spiral.' },
        ],
    },
    {
        id: 'local-space',
        label: 'Solar System',
        href: 'local-space.html',
        icon: 'solar-system',
        tagline: 'Our system, live',
        headline: 'The solar system, on real ephemerides',
        intro: 'Every world here is drawn from measured data — JPL ephemerides, MOLA and LRO terrain, IAU coordinates — '
             + 'and every orbit is integrated rather than animated.',
        note: 'The planets and their moons, on real data — plus gravity you can play with.',
        groups: [
            { id: 'worlds', label: 'Planets & moons',
              note: 'The live orrery, surfaces you can descend to, and every giant planet’s moon system.' },
            { id: 'orbital-mechanics', label: 'Play with gravity',
              note: 'The integrators themselves — N-body, secular drift, and how planets form in a disc.' },
        ],
    },
    {
        id: 'deep-space',
        label: 'Deep Space',
        href: 'deep-space.html',
        icon: 'black-hole',
        tagline: 'Beyond the heliosphere',
        headline: 'Stars, black holes and the galaxy',
        intro: 'Each star here is rendered from its own measured parameters — radius, temperature, rotation, mass loss — '
             + 'not from an artist’s reference. The black holes are ray-marched against the metric.',
        note: 'Named stars from measured parameters, black holes, and the galaxy around us.',
        groups: [
            { id: 'stars', label: 'Stars',
              note: 'Named stars at close range, each built from its published parameters — and stars you can build.' },
            { id: 'black-holes', label: 'Black holes',
              note: 'Ray-marched horizons, accretion flows, and ultramassive mergers.' },
            { id: 'cosmic-web', label: 'Galaxy & beyond',
              note: 'The Milky Way in 3D, and structure on the largest scales.' },
        ],
    },
    {
        id: 'missions',
        label: 'Missions',
        href: 'space-missions.html',
        icon: 'rocket',
        tagline: 'Plan it, build it, fly it',
        headline: 'Space missions — plan them, build the craft, and fly them',
        intro: 'Track the fleet that is flying now, plan a transfer to the Moon or Mars, then design a rocket or a '
             + 'satellite and fly it through the same atmosphere and drag the operators see.',
        note: 'The live fleet, mission and launch planning, and spacecraft you design and fly.',
        groups: [
            { id: 'plan-track', label: 'Plan & track',
              note: 'Where the fleet is, where you could send one, and when it is safe to launch.' },
            { id: 'build-fly', label: 'Build & fly',
              note: 'Design a rocket or a satellite, then fly it against real physics.' },
        ],
    },
    {
        id: 'research',
        label: 'Research',
        href: 'research.html',
        icon: 'notebook',
        tagline: 'Show your working',
        headline: 'How we know the physics holds',
        intro: 'A forecast that is never scored is a guess with a chart. This is the evidence surface: real storms '
             + 'replayed hour by hour against what the models said at the time, and the write-ups behind them.',
        note: 'Real storms replayed against what the models said, and the write-ups behind them.',
        groups: [
            { id: 'hindcast', label: 'Hindcast Lab',
              note: 'Real storms, replayed hour by hour against the models that missed them.' },
        ],
        // Field Notes are the WRITING, and writing is not a simulation, so it
        // has no place in js/simulations-catalog.js. Without this block the
        // Research hub listed four replay pages and not one word of the
        // analysis the section exists to publish — the nav menu carried the
        // papers and the hub, which is meant to be the complete view of the
        // section, silently did not.
        //
        // The 2026-07-25 "run vs read" split is preserved: the Hindcast Lab
        // group above is run, this is read.
        extras: [
            // The validation record (2026-12-20, "physics you can check"
            // re-brand): every number the site is checked against, the test
            // that pins it, and where we are behind. Read, not run.
            {
                id: 'validation',
                label: 'Validation record',
                note: 'What each model is checked against — JPL, published test sets, real storms — and where it still falls short.',
                countNoun: 'record',
                links: [
                    { href: 'validation.html', title: 'Model tests and results', icon: 'target',
                      blurb: 'The numbers, the reference behind each one, the test that pins it — and the places we are behind.' },
                ],
            },
            {
                id: 'field-notes',
                label: 'Field Notes',
                note: 'Research notes, forecast comparisons and the methods behind our simulations.',
                countNoun: 'link',
                links: [
                    { href: 'blog.html', title: 'All Field Notes', icon: 'notebook',
                      blurb: 'Every post in one place: post-mortems, hindcast papers, method notes.' },
                    { href: 'blog-physics-you-can-check.html', title: 'Physics you can check', icon: 'paper',
                      blurb: 'How a straight line beat the ocean model, and what happened when we tested 16 more profiles.' },
                    { href: 'blog-why-aurora-forecasts-miss.html', title: 'NOAA said G1. Earth got G3.',
                      icon: 'chart-down',
                      blurb: 'July 2026 — why the Bz gap keeps turning quiet forecasts into real storms.' },
                    { href: 'blog-gannon-hindcast.html', title: 'The Index That Lied', icon: 'paper',
                      blurb: 'The Gannon G5 write-up, and the density the Ap ceiling could not report.' },
                    { href: 'blog-stpatrick-hindcast.html', title: 'The Storm Every Model Takes',
                      icon: 'paper',
                      blurb: "March 2015 — the community benchmark, and the second step models miss." },
                ],
            },
            // The build log (js/dev-log.js) is not a simulation either, and not
            // a field note — it is the record of what shipped, so it gets its
            // own heading rather than inflating the Field Notes count.
            {
                id: 'build-log',
                label: 'Build log',
                note: 'What shipped, sprint by sprint — new simulations, data sets, layers and fixes.',
                countNoun: 'log',
                links: [
                    { href: 'recent-development.html', title: 'Recent Development', icon: 'hourglass',
                      blurb: 'Every simulation, data set, layer and fix, grouped by sprint, with a link to open each one.' },
                ],
            },
        ],
    },
    {
        id: 'tools',
        label: 'Tools',
        href: 'tools.html',
        icon: 'engine',
        tagline: 'Under the hood',
        headline: 'Every simulation, and the engine they run on',
        intro: 'The complete index of everything we ship, the Rust-to-WebAssembly compute layer underneath it, '
             + 'and the place to tell us what to build next.',
        note: 'The full simulation index, the compute engine, and feedback.',
        groups: [
            { id: 'engine', label: 'Engine & methods',
              note: 'The compute layer: Rust compiled to WebAssembly, benchmarkable in the browser.' },
        ],
        extras: [
            {
                id: 'index',
                label: 'Find anything',
                note: 'The whole catalogue in one grid, and a line straight to us.',
                countNoun: 'page',
                links: [
                    { href: 'simulations.html', title: 'All Simulations', icon: 'solar-system',
                      blurb: 'Every simulation we ship, grouped by section, on one page.' },
                    { href: 'feedback.html', title: 'User Feedback', icon: 'notebook',
                      blurb: 'Report a bug, ask for a feature, and see what changed recently.' },
                ],
            },
        ],
    },
];

/** Section ids, in nav order. */
export const SECTION_IDS = SITE_SECTIONS.map(section => section.id);

/** The section with `id`, or undefined. */
export function sectionById(id) {
    return SITE_SECTIONS.find(section => section.id === id);
}

/**
 * Every `{ sectionId, group }` pair, flattened.
 *
 * Group ids are only unique WITHIN a section (two sections may both want a
 * 'live' group), so anything keying on a group globally has to carry the
 * section with it. That is what this returns.
 */
export function allGroups() {
    return SITE_SECTIONS.flatMap(section =>
        section.groups.map(group => ({ sectionId: section.id, group })));
}
