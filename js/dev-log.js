/**
 * dev-log.js — the ONE record of what shipped, sprint by sprint
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE data + helpers. No DOM, no fetch, no ambient time (every function that
 * needs "now" takes it as an argument). Consumed by:
 *
 *   - recent-development.html     the public "Recent Development" page —
 *                                 PRE-RENDERED by scripts/build-recent-
 *                                 development.mjs, re-rendered + filtered on
 *                                 load by js/recent-development.js
 *   - recent-development.xml      the RSS feed, written by the same builder
 *   - index.html #hero            the homepage LAUNCHPAD: its carousel is one
 *                                 slide per simulation, DERIVED from this log
 *                                 (js/home-launchpad-model.js). An entry's
 *                                 FIRST catalogued link decides which
 *                                 simulation it moves to the front — put the
 *                                 page the change is about first.
 *   - feedback.html               its "Recent changes" panel shows the newest
 *                                 few entries from here
 *   - scripts/dev-log-draft.mjs   lists merged PRs that are NOT logged yet and
 *                                 prints a stub entry for each
 *   - tests/dev-log.mjs           structural gate
 *
 * WHY THIS EXISTS
 * ───────────────
 * feedback.html carried a hand-written "Devlog" panel. Its last entry is
 * 2026-05-06; about sixty sprints of simulations, data sets and layers shipped
 * after it and none reached it. Nothing errored — a stale changelog looks
 * exactly like a quiet project. So the log is now data, it is rendered on two
 * pages from one copy, and `node scripts/dev-log-draft.mjs` turns `git log`
 * into the list of PRs still waiting for an entry. Shipping a sprint now ends
 * with: run the draft script, edit the stubs into entries, run the gate.
 *
 * ADDING AN ENTRY (after a PR merges)
 * ───────────────────────────────────
 *   1. `node scripts/dev-log-draft.mjs` — prints a stub per unlogged PR.
 *   2. Paste the stub at the TOP of DEV_LOG (newest first) and write it for a
 *      VISITOR: what can they now open, see, or trust that they could not
 *      before. Physics-first — name the model, the data, the event. No
 *      "AI-powered" copy (CLAUDE.md §7). Do not paste the PR title; PR titles
 *      are written for reviewers.
 *   3. A PR with nothing a visitor can see (test plumbing, a plan document)
 *      goes in UNLOGGED_PRS with a reason instead, so the draft script stops
 *      reporting it.
 *   4. If the date falls after the open sprint's window, close that sprint
 *      (give it an `end`) and open the next one in SPRINTS.
 *   5. `node scripts/build-recent-development.mjs` — re-bakes the page (it is
 *      pre-rendered so crawlers and link previews see every entry) and writes
 *      the RSS feed, recent-development.xml. CI fails if you skip this.
 *   6. `node tests/dev-log.mjs`.
 *
 * Field reference — DEV_LOG entries
 *   id         stable kebab-case anchor (recent-development.html#<id>)
 *   date       'YYYY-MM-DD' — the day it reached production (merge date)
 *   pr         GitHub PR number in etelford32/ParkersPhysics, or null
 *   title      short headline, sentence case, no trailing period
 *   kind       one of KINDS (what sort of change it is)
 *   section    a js/site-sections.js id, or 'platform' for account / ops /
 *              legal work that belongs to no physics section
 *   icon       a js/glyphs.js glyph id
 *   summary    one or two sentences, ends with a period — the only body copy
 *              on the collapsed card
 *   highlights optional bullets shown when the card is expanded
 *   links      [{ href, label? }] — where to go to see it. `href` is a root
 *              page (optionally with ?query / #hash). `label` may be omitted
 *              for catalogued simulations; it is then the catalog title.
 */

import { SITE_SECTIONS } from './site-sections.js';
import { SIMULATIONS } from './simulations-catalog.js';

export const REPO_URL = 'https://github.com/etelford32/ParkersPhysics';

/** What sort of change an entry is. Order = chip order on the page. */
export const KINDS = [
    { id: 'simulation',  label: 'New simulation', short: 'Simulation',
      note: 'A new page or lab you can open.' },
    { id: 'layer',       label: 'New layer / feature', short: 'Layer',
      note: 'Something new inside a simulation that already existed.' },
    { id: 'dataset',     label: 'Data set / feed', short: 'Data',
      note: 'A new catalogue, live feed, or validation record behind the pages.' },
    { id: 'improvement', label: 'Improvement', short: 'Improvement',
      note: 'Visuals, speed, controls, layout.' },
    { id: 'fix',         label: 'Correctness fix', short: 'Fix',
      note: 'Something that was wrong and is now right — and what it was.' },
    { id: 'platform',    label: 'Platform', short: 'Platform',
      note: 'Accounts, pricing, infrastructure, policy.' },
];
export const KIND_IDS = KINDS.map(k => k.id);

/** Sections an entry can belong to: the five site sections + 'platform'. */
export const LOG_SECTIONS = [
    ...SITE_SECTIONS.map(({ id, label }) => ({ id, label })),
    { id: 'platform', label: 'Platform' },
];
export const LOG_SECTION_IDS = LOG_SECTIONS.map(s => s.id);

/**
 * Sprints, newest first. An entry belongs to the sprint whose [start, end]
 * window holds its date (inclusive). The newest sprint may be OPEN
 * (`end: null`) — the page labels it "in progress". Windows must not overlap.
 */
export const SPRINTS = [
    { id: '2026-11-solar-system', start: '2026-11-03', end: null,
      label: 'Solar system, the Moon, and Earth hazards',
      goal: 'Put real ephemerides under every body on the site, give the Moon a measured interior and exosphere, '
          + 'and open an Earth-hazards lab — while moving bulk data out of the database.' },
    { id: '2026-10-earthview', start: '2026-10-26', end: '2026-11-02',
      label: 'EarthView dial-in',
      goal: 'Restore the live weather data EarthView had silently lost, light the globe physically, '
          + 'and make the time scrubber fast enough to drag.' },
    { id: '2026-10-forecast-loops', start: '2026-10-14', end: '2026-10-25',
      label: 'Forecast loops and deep space',
      goal: 'Close the loop on CME forecasting with an eruption outlook, and deepen the deep-space labs '
          + '(Boötes Void dynamics, Star Collider rendering).' },
    { id: '2026-10-builders', start: '2026-10-05', end: '2026-10-13',
      label: 'Builders, the sky, and the data plumbing',
      goal: 'Ship the design-and-fly tools and a live sky chart, and repair the DONKI feed after NASA moved it.' },
    { id: '2026-09-hero-earth', start: '2026-09-20', end: '2026-10-04',
      label: 'The real Earth on the homepage',
      goal: 'Replace the illustrative homepage globe with today\'s Earth and aurora, make Mars explorable, '
          + 'and give the upper atmosphere a flight model.' },
];

/** PRs deliberately left out of the public log (nothing a visitor can see). */
export const UNLOGGED_PRS = {
    1086: 'refinement of the bz-column entry (#1085) — one ground-station outlier rule',
    1083: 'ingest-worker diagnostics only (Climalytix archive publishing)',
    1082: 'ingest-worker failure handling only (Climalytix archive publishing)',
    1077: 'test fixtures only',
    1073: 'sitemap plumbing',
    1072: 'migration note only',
    1071: 'database function fix with no visible change',
    1058: 'test-harness plumbing (import resolution)',
    1053: 'plan document only (EARTHVIEW_LOD_UX_PLAN.md)',
    1030: 'test hardening only',
    1021: 'plan document + measured spike only (PRESSURE_OUTLOOK_ENGINE_PLAN.md)',
    1042: 'folded into the flux-rope-ledger entry (#1043) — one change, two PRs',
    1035: 'folded into the legal-refresh entry (#1037)',
    1034: 'folded into the legal-refresh entry (#1037)',
};

// ── The log — newest first ──────────────────────────────────────────────────
export const DEV_LOG = [
    // ══ Sprint: Solar system, the Moon, and Earth hazards ═══════════════════
    { id: 'earthview-firefox-menu', date: '2026-12-31', pr: 1146,
      title: 'EarthView: the menu works in Firefox, and a button leads down the page', kind: 'fix',
      section: 'earth-orbit', icon: 'earth',
      summary: 'In Firefox the menu and the camera controls could lose their dark backing over a bright planet, which left white text on white cloud. They are readable again in every browser.',
      highlights: [
          'Scrolling over the globe zooms it, so “More below” is now a button that takes you to the rest of the page, with “Back to the globe” to return.',
          'Fixed: a click that slipped by a pixel knocked the menu out of its place and pushed its last rows off the screen.',
          'We now test the menu in Firefox as well as Chrome.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'sagittarius-measured', date: '2026-12-30', pr: 1144,
      title: 'Sagittarius A*: watch gas fall into a black hole', kind: 'improvement',
      section: 'deep-space', icon: 'black-hole-core',
      summary: 'The page now opens on the black hole itself, in a 3D simulation of our own. Magnetised gas falls in, magnetic field piles up on the hole and bursts out again, and the spin drives power out along the axis. Throw things in yourself, then zoom out to the stars round it.',
      highlights: [
          'Two pictures of the same moment: how it would look, with every ray of light bent by the hole, and cut open, so you can see where the gas and the magnetic field are.',
          'Compare three holes: one that spins fast, one that does not spin, and one with no magnetic field, where the gas just keeps circling. The field bursts out of both magnetic ones, but only the spinning hole sends power out. Four questions walk you through it.',
          'Throw something in: drop it, push it, put it in orbit or shine light past. Ride along and it crosses the edge in minutes. Watch from far away and it never seems to.',
          'Nothing about how the gas moves was adjusted. The code was checked against known answers first, among them the power a spinning black hole should give off.',
          'Zoom out without a break from the hole to the small stars circling it and the giant stars whose winds feed it, all at true scale, with every star where it is today.',
          'See the stars and the plasma together: among the stars, a round lens enlarges the hole’s own plasma thousands of times and says by how much. Turn the stars and the plasma turns with them.',
          'Meet S301, the star announced in August that passes ten times closer than S2. Set a spin for the hole and watch it turn and tip the star’s orbit, against the same orbit with no spin. Charts show when the two would part on the sky, and when the spin could be known.',
          'Every star gives off light in the colour of its temperature, and the winds of 30 giant stars fill the scene with hot gas. Its X-rays near the hole match what the Chandra telescope measured; further out they are too faint, and the page says so.',
          'A table shows where the picture matches the Event Horizon Telescope, ALMA and GRAVITY results and where it misses.',
          'Stars had all started at closest approach whenever you opened the page, and the black hole was drawn about 2,400 times too large. Both are fixed. On the Galaxy Map, the stars near the centre had east and north swapped; they now follow the same published orbits.',
          'Nobody watches the hole all the time, so the gas and the flares are simulations, and are labelled as such.',
      ],
      links: [{ href: 'sagittarius.html' }, { href: 'galactic-map.html?focus=s2', label: 'S2 on the Galaxy Map' }] },
    { id: 'earthview-frame', date: '2026-12-30', pr: 1143,
      title: 'EarthView: one menu, readable over any cloud, planet first on phones', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Storm Watch, Space Weather and Weather Analysis are now tabs of EarthView’s one menu. The page opens with the day–night line across the planet, and on a phone the planet fills the screen.',
      highlights: [
          'Five tabs: Forecast, Map, Storms, Space and Data. A dot marks Storms or Space while something is going on there.',
          'The menu, the clock and the camera dial stay see-through but darken bright cloud behind them, so every label can be read. We check that over a pure white globe.',
          'The opening view shows day and night together, from whichever side is nearer to you.',
          'On a phone the bottom bar opens the same five tabs, and the planet stays in sight above them.',
          'Fixed: two buttons on the privacy notice were white on white in EarthView’s light theme.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'chicxulub-three-winters', date: '2026-12-30', pr: 1142,
      title: 'Chicxulub: the dark years month by month, in three winters', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'What hid the Sun after the impact: soot, sulfur or dust? Choose one, and the planet, the ground at Tanis and the charts follow a published climate run that was given that one alone, now with real seasons.',
      highlights: [
          'Under the soot the first July at Tanis in North Dakota averages 1 °C, where it used to be 26, and a year later the snow is still there in July. Under the sulfur it is never dark, and nearly as cold. Under the dust the first real summer is back after a year.',
          'Rise to orbit works in the dark years too: up through the soot, which a published study lifts as high as 90 km, out into full sunlight, and on until you see how far the ground is frozen that month.',
          'Stop the clock and the planet shows that month: snow far to the south in January, less in July. How deep the snow lies is a rule of thumb, and the landscape is invented; the page says which is which.',
      ],
      links: [{ href: 'chicxulub.html?stand=tanis&then=years', label: 'Stand there in the years after' }, { href: 'chicxulub.html' }] },
    { id: 'earthview-real-planet', date: '2026-12-30', pr: 1141,
      title: 'EarthView: the clouds, sea, night and weather a satellite would see', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'EarthView now draws the low cloud it had been missing, in true greys, with a clean blue horizon, real stars, moonlit nights and a sharper ground when you zoom in. The weather layers are redrawn on top.',
      highlights: [
          'Low cloud was missing: off Peru the page drew 2 % cloud where NASA’s mask had 64 %. By day it now adds visible-light pictures, and at night over the sea it compares infrared with the real sea temperature.',
          'Africa, Europe and the Indian Ocean use NOAA’s hourly picture. The tooltip gives each region’s source and age.',
          'City lights go down to single towns, clouds and sea are lit by the Moon at its real place and phase, and the stars are the real ones.',
          'Pressure lines carry their numbers, wind streaks stay evenly spread at every zoom, and forecast rain and satellite rain share one scale. They draw from our own forecast at about 28 km detail once a run is stored in the new form, and from the coarser one until then.',
          'The aurora has height. NOAA’s map sets where it is and how strong; its folds, the ripple on the sea and the finest cloud lumps are invented.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'chicxulub-film', date: '2026-12-29', pr: 1140,
      title: 'Chicxulub, the film: from space to stone in four and a half minutes', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'One Play runs through the whole page: the last twenty seconds in real time, the crater cut open, a river bank in North Dakota as the Sun goes out and the sky burns, up to orbit, the dark years, and the rock that lies there today.',
      highlights: [
          'The film uses the page’s own views, in the order things happened: it cuts between places, but its clock never runs backwards. The small line under the picture says what is calculated, published or invented.',
          'With sound, if you want it. When things are heard is calculated: the impact and the burning sky are silent, and the blast reaches North Dakota two and a half hours late. The music is invented.',
          'Touch the picture and it stops: look around, then press Play and it carries on. Nineteen marks on the slider take you straight to a part.',
      ],
      links: [{ href: 'chicxulub.html?film=1', label: 'Watch the film' }, { href: 'chicxulub.html' }] },
    { id: 'chicxulub-play-fixed', date: '2026-12-29', pr: null,
      title: 'Play on the Chicxulub page now runs on fast screens', kind: 'fix',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'On a computer that draws the page smoothly, pressing Play did nothing: the clock stayed at 20 seconds before the impact. It now runs at the right pace on every screen.',
      highlights: [
          'The clock kept its place in the slider, and the slider rounds. At 60 pictures a second each step was too small to survive the rounding. On slow computers the steps were big enough, so we had not seen it.',
          'The same fault made “Stand there” stand still and the filling of the crater run too slowly. A test now holds Play to its pace at 60 and 240 pictures a second.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-today', date: '2026-12-29', pr: null,
      title: 'Chicxulub today: buried, found, and drilled', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'Watch 66 million years of limestone bury the crater, then look for it: from space, in the bare ground, in gravity, or with the ground turned to glass. Then go down the hole drilled into it in 2016, beside photographs of the rock.',
      highlights: [
          'We tried 331,449 circles on a map of the hollows in the ground, all over the northern peninsula, with nothing said about a crater. The best one is centred 4 km from the crater’s known centre: a groove 2 to 4 m deep that bends round it for 140 km.',
          'Down the drill hole: 12 real photographs of the core, from sea-floor mud through the rock laid down on the day of the impact to shattered granite from deep in the crust.',
          'For its first 13 million years the crater gained only 11 m of mud. The first 111 m are dated by fossils; the rest is drawn at a steady pace, and marked.',
          'A miss, shown on the page: wells find the crater’s floor about 0.8 km higher than the crater this page works out, even if there had been no sea.',
      ],
      links: [{ href: 'chicxulub.html?today=ground', label: 'Find the ring in the ground' }, { href: 'chicxulub.html?today=hole', label: 'Go down the drill hole' }, { href: 'chicxulub.html' }] },
    { id: 'chicxulub-years-after', date: '2026-12-29', pr: null,
      title: 'Chicxulub: the dark years, and the way back', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'See under the dust as the continents freeze, stand at Tanis with a lamp a year after the impact, and watch the light come back. The page now uses the output of a published climate simulation; before, the page stayed cold for decades.',
      highlights: [
          'Correction: ten years on, the page was still 13 °C too cold. It now uses the output of a published soot simulation: 16 °C of cooling at worst, a tenth of the light back after three years, and within 2 °C of normal in ten.',
          'See through the dust: the frozen ground spreads south for almost three years, then draws back. Most of the tropics and the sea never freeze.',
          'Stand there now has “The years after”: the river at Tanis frozen in two months, a July that averages −4 °C, dead trees, the first Sun in the sixth year, and ferns.',
          'The snow, the lamp and the plants are drawn, and the page says so. The picture has no seasons: its temperatures are averages over a year.',
      ],
      links: [{ href: 'chicxulub.html?stand=tanis&then=years', label: 'Stand at Tanis, in the years after' }, { href: 'chicxulub.html' }] },
    { id: 'chicxulub-opening-wave', date: '2026-12-29', pr: null,
      title: 'Chicxulub: fall beside the asteroid, and a tsunami that breaks', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The page now opens beside the asteroid, 274 km up with the Earth below, and Play falls with it to the sea. The tsunami is a breaking front about a kilometre high instead of a flat pale sheet.',
      highlights: [
          'The asteroid is in the first picture on every screen. Before, it was off the top for the first seconds, and on a phone it hid behind the small globe.',
          'The wave breaks at its front and trails streaks of foam that the water carries away, and the story now stops to look at it.',
          'From the sea: you stand 300 m above the water, 330 km away, and rise over the wave when it comes.',
          'A check nobody tuned: the front runs at the speed theory gives for a breaking wave of its height, to within 8 %.',
          'The asteroid’s face and the stars are invented, and the page says so.',
      ],
      links: [{ href: 'chicxulub.html', label: 'Chicxulub reconstruction' }] },
    { id: 'earthview-one-menu', date: '2026-12-28', pr: 1138,
      title: 'EarthView: opens on a planet, with one menu', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'EarthView now opens on a quiet, slowly turning Earth with everything folded away. The forecast card and the layers panel are one menu, and clouds are drawn in 3-D on ordinary computers.',
      highlights: [
          'One menu with Forecast and Map tabs and one search box for places and layers. Ninety-four switches became 16 controls, and no layer was dropped.',
          'Clouds were wrong over much of the world: every infrared request asked NASA for a layer name that does not exist. They now show what the satellites saw.',
          'The 3-D clouds never switched on for a 60 Hz screen. They do now, and step back if the computer cannot keep up. Phones keep the flat clouds.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'chicxulub-climb', date: '2026-12-28', pr: null,
      title: 'Chicxulub: rise from the ground to orbit in one move', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'Stand on the river bank at Tanis, the Gulf shore or India’s lava plateaus, press Rise to orbit, and go straight up until the whole planet is in view, with the clock held at that one moment.',
      highlights: [
          'One unbroken move: the trees drop away, the horizon bends, the sky goes black, the crater comes over the edge of the planet.',
          'You rise through the thrown-out rock that has just put out the Sun, and see from outside how much of the planet it covers.',
          'Nineteen minutes in at Tanis, the burning sky overhead becomes a glowing floor beneath you.',
          'Stop anywhere, play the clock at any height, or set the height yourself with the scale beside the picture, the wheel or a pinch.',
          'The rock’s thickness is this page’s own calculation, and the land seen from a few hundred metres to about 100 km up is invented. The page says so.',
      ],
      links: [{ href: 'chicxulub.html?stand=tanis', label: 'Stand at Tanis' }] },
    { id: 'chicxulub-rock', date: '2026-12-28', pr: null,
      title: 'Chicxulub: rock you can believe', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The crater’s walls now show the rock they are made of, taken from the published simulation: the old sea floor bent upright on the outside, the Earth’s crust behind it, melt inside. Then the wall slides back in.',
      highlights: [
          'The landslide is the simulation’s own: the broken edge of the sea floor slides about 17 km back into the hole in two and a half minutes, at up to about 200 m/s. Broken blocks ride down with it.',
          'The pool of melt cools as you watch. While the floor heaves it stays torn open and yellow-hot; left alone, it grows a dark crust with glowing cracks.',
          'What is left of the asteroid lies on top of the melt, up to a few kilometres thick.',
          'The asteroid has craters and glows where it meets the air. It had been drawn with the planet’s shader by mistake, so it looked like a flat blob.',
          'The rock types and the slide come from published work. The fine texture, the blocks’ sizes and the asteroid’s surface are invented, and the page says so.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-one-light', date: '2026-12-28', pr: null,
      title: 'Chicxulub: the first minutes, lit by the fire', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'For the first few minutes the fireball is far brighter than the Sun, and now it lights everything you see: the sea, the crater walls, the sky and the planet from space. The scene looks like the same event from every distance.',
      highlights: [
          'It used to turn brown, violet or pale pink at the same moment depending on where you stood, because the shadow of the dust was taken at the camera. Each place now has its own light.',
          'The first flash burns out white for a moment, as it would in a camera. The readout says how many times brighter than full daylight it is where you are looking from.',
          '300 km away the fire outshines the Sun for about two and a half minutes. That is only as sure as the fireball’s temperature, which is a sketch.',
          'The fire is now mirrored in the sea, and it lights the curtain of thrown-out rock.',
          'What the camera does with the light (exposure, colour balance, glare) is a choice, and the page lists it.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-real-planet', date: '2026-12-27', pr: 1137,
      title: 'Chicxulub: the planet of 66 million years ago', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'Pull back from the impact and you now see the world as it was mapped for the end of the Cretaceous: a Gulf open to the sky, shallow seas, real coasts, and the tsunami crossing the same sea it was calculated on.',
      highlights: [
          'The wave used to run over the continents, because the land and the wave came from two different maps. They are one map now, and 99.9 % of the sea the wave crossed is drawn as sea.',
          'The flooded coast round the Gulf is painted on the land and fades after the hours we calculated. It used to be a pink fence that stood for ever.',
          'Fixed: “antipode” and “Deccan Traps” were printed on the near side of the globe. Places round the back have no label now.',
          'The dust is drawn at its true height, a thin skin on the planet, not a bubble around it.',
          'The heights are published (Scotese and Wright, 2018), one every 111 km. The colours and the fine detail of the coasts are drawn, and the page says so.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-evidence-read', date: '2026-12-27', pr: 1136,
      title: 'Chicxulub: the evidence, checked against the papers', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'Every number behind the Chicxulub reconstruction now says how it was checked, and 26 of the 59 link to the paper they were read in. Two are still from memory, down from 13.',
      highlights: [
          'The biggest correction is the sulfur. Rocks point to about 67 billion tonnes, five times less than the simulation figure this page used to quote alone. Both are now shown.',
          'A new test the reconstruction had never seen: it predicts 1.5 cm of thrown-out rock in south-western North Dakota, where the layer is 0.7 to 1.7 cm thick.',
          'A miss, shown as one: our sea floods back over the crater’s ring of peaks in 21 minutes. The published estimate is 30 to 60.',
          'The asteroid itself did not change: about 16.5 km across, arriving at about 18 km/s. Nothing it is fitted to had to be corrected.',
          'Fixed: a −26 °C cooling result stood beside the wrong amount of sulfur, and the global iridium figure credited the wrong study.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-view-first', date: '2026-12-27', pr: null,
      title: 'Chicxulub: the impact comes first, with the whole planet beside it', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The Chicxulub page now opens on the 3-D view, with the same moment seen from far away next to it. The long explanations are folded away until you want them.',
      highlights: [
          'While you watch the crater open, a small globe beside it shows the shaking, the falling rock and the tsunami spreading round the planet. Drag it to turn it; press it to swap the two views.',
          'The globe stays with you in “Stand there”, with a mark where you are standing, so you can see what is on its way to you.',
          'Everything you need to run it now fits on one screen, and on a phone the picture comes straight after the title.',
          'The page went from 24 screens to 12. Nothing was removed: more than 40 explanations and deeper charts each wait behind one line that says what is in them.',
          'Fixed: seen from more than 100 km up, dotted lines ran along the horizon. Rounding at the top of the air left some pixels with no sky.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-stand-there', date: '2026-12-27', pr: null,
      title: 'Chicxulub: stand on the ground and live through the impact', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'A new button on the Chicxulub page puts you on a river bank in North Dakota, on the Gulf shore or on the lava plateaus of India, at an hour you choose, and lets the day of the impact happen to you, with sound.',
      highlights: [
          'At Tanis, 3,000 km away, nothing seems to happen at first. Then the ground trembles, the Sun goes out, the whole sky burns, the river runs backwards, it rains glass, and two and a half hours later the sound arrives.',
          'What reaches you and when is calculated. The paper that described Tanis worked out its own times for the seismic waves and the falling rock; this page’s, made without them, match to within a minute.',
          'New here, and marked as our own calculation: the thrown-out rock itself. Followed through space, it covers a midday Sun at Tanis five minutes after impact, before the first tremor. At night it lights the ground.',
          'The hour is yours to choose, because nothing recorded it. Midday, evening and night are three different stories.',
          'Sound is synthesised and off until you ask for it. The burning sky is silent, as it would have been: it happens 70 km up, where there is almost no air.',
          'The landscapes are invented, and the page says what else is: the shape of the banks, the trees, how far the picture shakes.',
      ],
      links: [{ href: 'chicxulub.html?stand=tanis', label: 'Stand at Tanis' }] },
    { id: 'chicxulub-crater-from-shock-physics', date: '2026-12-27', pr: null,
      title: 'Chicxulub: the crater now forms the way published shock physics says it did', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The 3-D impact no longer sketches how the hole opens and falls in. It follows four published supercomputer simulations of this impact, frame by frame, and a new button cuts the Earth open so you can watch the rock move.',
      highlights: [
          'In 20 seconds the hole is 29 km deep, almost through the crust, with walls of rock standing more than 20 km high. The floor then springs back while the hole is still widening, and rises into a mountain 8 km tall about three minutes after impact.',
          'Cut it open shows sea-floor rock, crust, mantle and melt along the asteroid’s path. Before the impact it marks the rock that will melt, and the rock 5–14 km down that will end up as the crater’s ring of peaks.',
          'The asteroid now lands about 23 km from the finished crater’s centre, on the side it came from, as in the simulations, and the mountain leans the way it was heading.',
          'The view darkens while the fireball fills it, as a camera’s iris would, so the hole is no longer hidden behind a white blob in its most important seconds.',
          'Corrected: a caption said the asteroid was still in space when its front touched the sea. Its back was about 17 km up.',
          'The simulations are Collins et al. 2020 (CC BY 4.0). They cover one speed and one slice per angle; how this page scales and joins them is listed under the view.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'cosmic-web', date: '2026-12-27', pr: null,
      title: 'The Cosmic Web: fly through a map made of real galaxies', kind: 'simulation',
      section: 'deep-space', icon: 'web',
      summary: 'A new page draws the largest pattern in nature from measurements: over a million galaxies and quasars from the DESI survey, each at its real distance, on one true scale.',
      highlights: [
          'One button tests whether the web is real. It swaps the galaxies’ distances at random, and the walls and bubbles dissolve: a galaxy goes from 7 close neighbours to 1.',
          'Four views: a thin sheet with the Sloan Great Wall in it, the nearby universe in 3-D, everything DESI measured, and the whole visible universe out to the oldest light.',
          'Click any dot for that galaxy’s distance, surroundings and photograph. Colour the web by galaxy colour, by crowding or by distance, or switch on the voids DESI found.',
          'It shows what is missing too: the wedges our own Milky Way hides, and why some clusters look like spikes pointing at us.',
      ],
      links: [{ href: 'cosmic-web.html' }, { href: 'galactic-map.html' }] },
    { id: 'galaxy-map-far-end', date: '2026-12-27', pr: null,
      title: 'Galaxy Map: twenty exotic far objects, corrected positions, and real galaxies between them', kind: 'improvement',
      section: 'deep-space', icon: 'galaxy',
      summary: 'The far end of the map now holds twenty of the strangest objects known, from a runaway black hole to the most distant quasar, and the dots between the named objects are real galaxies instead of random ones.',
      highlights: [
          'Each new object has its own drawing, its source paper and a badge: confirmed, candidate or disputed. An Exotica tour visits them all.',
          'Far objects now say where they are today, how long their light travelled, and whether anything we send could ever reach them.',
          'Several positions were wrong and are fixed, TRAPPIST-1 by 100 degrees. They now come from published coordinates, and SkyView uses the same ones.',
          'Overtaken claims are corrected: HD1 is no longer a record holder, Ton 618’s black hole is about 40 billion Suns, and Andromeda’s merger with us is roughly a coin flip.',
      ],
      links: [{ href: 'galactic-map.html' }, { href: 'skyview.html' }] },
    { id: 'chicxulub-rain-and-run-up', date: '2026-12-25', pr: null,
      title: 'Chicxulub: the tsunami floods the land, and the steam comes back as rain', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The tsunami no longer stops at the coast: the wave is run across the shoreline and up the land of 66 million years ago. The steam off the flooding crater now spreads into a cloud and rains.',
      highlights: [
          'Near the Gulf the water climbs a typical 212 m above the old sea level and reaches about 200 km inland; an ocean away it climbs about 9 m and a couple of kilometres.',
          'Flooded land is drawn on the globe and on the tsunami map, coloured by how high the water climbed. A new table in Step 3⅔ gives the range by distance.',
          'The distances are only as good as the land data, which is known every 110 km, and the page says so. The heights are sturdier: far from the crater the water climbs to about twice the height of the wave that arrives.',
          'The steam plume levels off, spreads into a flat cloud up to 88 km in radius and rains: a quarter of a cubic kilometre over about three and a half hours, counted as an upper bound.',
          'The run-up solver is checked against two textbook results, and the plume equations are integrated and compared with the height law the page already used (5.75 against 5.0).',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-sea-and-sky', date: '2026-12-25', pr: null,
      title: 'Chicxulub: a sea that mirrors the burning sky, darkness under the dust, and steam off the flooding crater', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The sea and the air above the crater are now drawn from physics: the water reflects the sky, the sky goes dark when the dust arrives, and steam rises where the returning sea meets molten rock.',
      highlights: [
          'From the sea view the water is a mirror: blue before impact, then orange as the sky heated by falling rock passes overhead. It reflects the same sky model that draws the sky.',
          'Minutes later the sky goes dark and brown. The dust model already said no direct sunlight gets through; close views now show it, as the veil does from space.',
          'When the sea pours back into the crater it runs over melt at about 1,700 K. A white steam cloud rises for about three hours: at its strongest some 160 thousand tonnes of water boil every second, and the plume climbs past 30 km.',
          'The sea still wins. Each square metre of floor can boil only about 14 cm of water, a quarter of a cubic kilometre in all, against some 44,000 km³ that refill the basin.',
          'Where the tsunami stands taller than the water under it, it breaks and is drawn white: the surge over the shallow shelf is broken water for about 150 km.',
          'The crust and melt properties and the plume-height law are from memory and marked so; the cloud’s shape is drawn, not computed.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-tsunami', date: '2026-12-25', pr: null,
      title: 'Chicxulub: the tsunami, computed across the oceans of 66 million years ago', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The impact’s tsunami is now run with the shallow-water equations instead of drawn: from the published wave ten minutes after impact, out across a reconstruction of the land and sea of the time.',
      highlights: [
          'A new step shows the wave leaving the crater: over deep water it leans forward into a wall of water, over the shallow shelf it breaks at once. The sea in the 3-D view moves the same way, so the ring stops being round.',
          'A map of the whole planet as it was then shows the highest water in every sea and where the front stood every three hours. The wave bends round continents and squeezes through the seaway between the Americas.',
          'What it gives, with nothing fitted: 300–700 m in the Gulf after an hour, typically 7 m against coasts an ocean away with four in ten over 10 m, and nine far coasts in ten reached within 33 hours. The published ocean-model run is shown beside each number.',
          'One number does not match and the page says so: the starting wave holds about ten times the energy the published study quotes.',
          'Left out, and stated: the spreading of short waves into a train, the Earth’s rotation, and flooding of land. Far heights therefore lean high.',
          'Also new: what the fossil record says the impact did to life, line by line, each marked as checked or from memory. The page models no biology.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-air-and-glow', date: '2026-12-25', pr: null,
      title: 'Chicxulub: a real sky, a fireball coloured by its temperature, and the sky set glowing by falling rock', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The 3-D reconstruction of the impact now has air. The sky, the haze over the sea and the thin blue edge of the planet come from the same sunlight-scattering model EarthView uses, and everything hot is coloured by its temperature instead of painted.',
      highlights: [
          'The fireball and the plume it vents are drawn as glowing volumes: blue-white at first, settling toward 3,000 K and reddening as they fade. The open bowl and the melt sheet glow the same way as they cool.',
          'An orange band now spreads round the planet in the first hours: the sky heated by thrown-out rock coming back in. Its speed and timing at each distance come from the exact flight of the rock; the readout gives the heat at the top of the air, about 100 kW/m² at its peak, as an upper bound.',
          'The planet’s atmosphere is drawn at its true thickness, a few pixels from far out, in place of a drawn halo.',
          'The air blast is now a pale band moving out at the speed of sound, and the tsunami is a wave on the sea at its real height, 1.5 km near the crater. A new view, From the sea, watches it all from the water.',
          'Fixed: the magnified seismic waves threw dark spiral shadows across the sea, and a hard line crossed the water. The waves now move the sea surface with the sea floor.',
          'The temperatures over time are a sketch and say so. The fireball is drawn see-through so the crater can be watched forming; the real one was opaque.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'galaxy-map-measured-milky-way', date: '2026-12-25', pr: null,
      title: 'Galaxy Map: the measured Milky Way, and smooth travel through it', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'The Galaxy Map’s spiral arms, globular clusters and Sagittarius stream are now drawn from published measurements, the galaxy’s glow is a 3D volume, and flights between scales are smooth.',
      highlights: [
          'The spiral arms are the ones fitted to about 200 measured star-forming regions. They now wind the right way round; the old ones were a mirror image. Stretches beyond the measurements are drawn fainter, and a switch shows the measured sources and which parts of each arm are extrapolated.',
          'All 161 catalogued globular clusters sit at their measured positions, and the Sagittarius stream follows its measured track through the dwarf galaxy it is being pulled from. That check moved the dwarf itself: it had been placed 25% too near.',
          'Edge-on, the galaxy is a lit disc with a bulge and a dark dust lane. Nebulae, the Fermi lobes and the Magellanic Stream are soft clouds instead of dots.',
          'Flying between scales no longer lurches, the destination lands clear of the panels, and star names are readable and do not pile up.',
          'Twelve bugs are fixed, among them three display switches that did nothing and panels that covered each other’s buttons.',
          'Where the measurements stop, the map guesses and says so: the far side of the disc is extrapolated, and brightness everywhere is a display choice.',
      ],
      links: [{ href: 'galactic-map.html' }] },
    { id: 'flux-rope-odds-record', date: '2026-12-25', pr: null,
      title: 'Solar Flux Rope Simulator: its odds are now locked every day and checked against what arrived', kind: 'improvement',
      section: 'space-weather', icon: 'flux-rope',
      summary: 'The chance of an Earth hit shown on the Solar Flux Rope Simulator is now recorded each morning and scored about ten days later against the CMEs that actually reached the L1 spacecraft. A new panel, “Are these odds right?”, shows the record.',
      highlights: [
          'Three numbers are recorded daily: the odds from CMEs already in flight, the odds from eruptions that have not happened yet, and the headline that joins them.',
          'The record is empty today and says so. No verdict is given until 30 days have been checked, and a forecast only counts as useful if it beats simply quoting how often CMEs arrive.',
          'The new rope shape with a real width is now recorded beside the older circle on every Earth-directed CME, so the two can be compared on the same events.',
          'Until the record has something to say, the page keeps its warning that the predicted eruptions and the new shape are unscored.',
      ],
      links: [{ href: 'flux-rope-live.html' }] },
    { id: 'solar-flux-rope-simulator', date: '2026-12-24', pr: null,
      title: 'Solar Flux Rope Simulator: the Sun now rotates, and launches the CMEs it may produce next', kind: 'improvement',
      section: 'space-weather', icon: 'flux-rope',
      summary: 'The Compounding Watch is now the Solar Flux Rope Simulator. Besides the CMEs already in flight, it shows the rotating Sun with today’s active regions and flies eruptions that have not happened yet, drawn from NOAA’s flare odds for each region.',
      highlights: [
          'The Sun in the view is now a body that turns with the clock. Sunspot regions cross it at the rate for their latitude, glow with their CME odds, and each has a spoke pointing where a CME leaving it at that moment would go. “Sun close-up” moves the camera in.',
          'Each rope now has the width its CME was catalogued with: its two legs leave the Sun at that half-angle. Before, every rope was a full circle through the Sun whose legs left at 90°, so a narrow CME was drawn as wide as a halo. A switch brings the older shape back.',
          'Ropes are now drawn as solid, lit tubes with the model’s field lines wound round them, so the twist and handedness of each rope can be read off the picture. Edges are smooth where they used to be stair-stepped.',
          'Press “Play the next 3 days” to watch predicted ropes leave the Sun and interact with the ones already in flight. Each is launched from where its region will have rotated to, and is tagged “predicted”.',
          'One drawn future is a picture, not a forecast. “Another possible future” draws again, and the odds over 200 sampled futures now join the headline chance of an Earth hit.',
          'The predicted half and the new rope width are new and have not been scored against what happened. The page says so, shows the catalogued CMEs’ odds separately, and the scored daily forecast still uses the older shape. If the active-region feed is down, no predicted rope is drawn.',
          'The slider page for hand-fitting past storms, formerly the Flux Rope Simulator, is now the Flux Rope Sandbox Testing Lab.',
      ],
      links: [{ href: 'flux-rope-live.html' }, { href: 'flux-rope.html' }] },
    { id: 'space-weather-live-sun', date: '2026-12-24', pr: null,
      title: 'Space Weather dashboard: the Sun is today’s Sun', kind: 'improvement',
      section: 'space-weather', icon: 'sun',
      summary: 'The Sun on the Space Weather dashboard is now drawn from today’s observations: the latest NASA SDO image is laid onto the side of the Sun that faces Earth, with every numbered sunspot region, a structured corona, and flares shown where they happen. Open Solar Watch and switch between visible light, extreme ultraviolet and the magnetic map.',
      highlights: [
          'Three looks, each a real SDO image from the last few minutes: visible light (sunspots), extreme ultraviolet at 171 Å (coronal loops, with the corona you can see past the Sun’s edge), and the magnetic map (field toward us in orange, away in blue).',
          'Every active region is ringed and named with its magnetic class and NOAA’s own chance of an M-class flare. Scrub the time bar and the surface turns at the Sun’s real rate, faster at the equator than near the poles.',
          'A line under the look switch says what you are seeing: OBSERVED and which instrument, or MODEL when no image is available or the image is too old for the time you scrubbed to. The far side is always the model.',
          'Fixed: the old Sun showed the SDO image mirrored east to west and at the wrong size, and tinted the whole near side blue. Sunspot regions were also drawn about 13° too far west on this page, the homepage Sun and the Orbit Precision Lab; they now sit on their own sunspots.',
      ],
      links: [{ href: 'space-weather.html' }] },
    { id: 'exoplanet-sky-from-the-ground', date: '2026-12-24', pr: null,
      title: 'Exoplanet Simulator: stand on the surface and look up', kind: 'layer',
      section: 'deep-space', icon: 'planet',
      summary: 'Tap any planet with a surface and see its sky from that spot: the star at its true size, the sky colour its air and its star’s light would make, and the terrain on the horizon.',
      highlights: [
          'Earth’s sky comes out blue and its sunset warm from the physics alone. Under the red dwarf TRAPPIST-1 the same air gives a tan sky, lit by a star four times the Sun’s size that never moves.',
          'Drag the time of day or play a whole day and watch the star cross the sky. Airless worlds have a black sky over sunlit ground.',
          'The light on the ground is given in lux beside Earth’s, and the air thins if you stand on a mountain.',
          'Gas only: there are no clouds, dust or haze, so Mars and Venus look clearer than they are, and the page says so.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'exoplanet-life-what-if', date: '2026-12-24', pr: null,
      title: 'Exoplanet Simulator: a what-if switch for plants like Earth’s', kind: 'layer',
      section: 'deep-space', icon: 'planet',
      summary: 'A switch, off by default, asks what Earth’s own plants would make of a planet’s climate: which biomes, how much growth, and what the land would look like. It is a what-if, not evidence of life.',
      highlights: [
          'Switched on, the globe grows foliage where the climate allows it, thinning in the cold and the dry season, and a Biomes card lists forests, grassland, tundra and desert as shares of the land.',
          'Growth is scaled by the star’s usable light. Around a red dwarf it falls to a few percent of Earth’s, and you can choose whether the plants may use redder light.',
          'The foliage colour is a guess from the star’s light: green under a Sun-like star, darker toward black under a red dwarf.',
          'Checked on Earth-like test worlds with nothing fitted: land growth comes out at 650–810 grams per square metre a year, against about 800 on Earth.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'earthview-cloud-look', date: '2026-12-24', pr: 1124,
      title: 'EarthView: 3-D clouds with real shape, sunset colour and a proper night side', kind: 'improvement',
      section: 'earth-orbit', icon: 'atmosphere',
      summary: 'The 3-D clouds on EarthView have been redrawn. They are rounded, billowing bodies with shaded sides instead of flat rectangular patches, they stay detailed when you zoom in, and the light on them now follows the Sun: white at midday, gold then copper toward the terminator, faint blue at night, with city light glowing under cloud.',
      highlights: [
          'Cloud shapes no longer follow a square grid, and their sides are as structured as their tops, so a close-up shows towers and billows rather than streaks.',
          'Finer cloud detail appears as you zoom in, down to about 4 km, and only at cloud edges: it never adds cloud the weather data does not show.',
          'The Sun\'s colour on a cloud is worked out from the air its light crosses, so high cloud stays lit and pale after low cloud has gone red and dark.',
          'At night clouds are a faint blue instead of a grey veil, and cloud over a city carries its lamp light.',
          'The speckle in still frames is gone: the picture settles within about a third of a second once the view stops moving.',
          'This applies on desktop graphics cards, where EarthView draws clouds in 3-D. Phones still get the flat cloud layer. The old look is at earth.html?cloudlook=legacy for comparison.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'exoplanet-habitat-layer', date: '2026-12-23', pr: null,
      title: 'Exoplanet Simulator: where liquid water could stand, and under how much light', kind: 'layer',
      section: 'deep-space', icon: 'planet',
      summary: 'A new Habitat map and card show, for every place on a planet, how much of the year the ground is thawed and moist and how much usable light it gets. No life is assumed.',
      highlights: [
          'The Habitat view colours land by the share of the year it is thawed and moist, and marks what shuts the rest out: cold, dryness or heat. The sea is shaded by how long it is free of ice.',
          'Usable light is worked out from the star’s own colour. A red dwarf that warms a planet as much as the Sun warms Earth gives it about an eighth of Earth’s visible light.',
          'On planets that keep one face to their star, the half the star never rises over is dimmed.',
          'Checked on Earth-like test worlds with nothing fitted: land is thawed and moist for about a third of the year. That runs short at the middle latitudes, and the page says so.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'exoplanet-ui-first-screen', date: '2026-12-23', pr: null,
      title: 'Exoplanet Simulator: the view on the first screen, and sliders that keep up', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'The 3D view, its buttons and the parameters now fit one laptop screen, and dragging a slider no longer freezes the page.',
      highlights: [
          'A slider step used to block the page for over a second; it now takes well under a tenth. While you drag, the numbers follow at once and the rivers, weather and seasons are redone when you let go.',
          'The planet picker is one row you scroll sideways, so the view starts higher up — on a phone as well.',
          'A bar of section links follows you down the page, and a Full screen button fills the screen with the view.',
          'The long "How it works" text is folded until you open it.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'exoplanet-world-designer', date: '2026-12-23', pr: null,
      title: 'Exoplanet Simulator: design your own world from scratch', kind: 'simulation',
      section: 'deep-space', icon: 'planet',
      summary: 'Build a planet of your own: pick the star, the starlight it gets, its mass and size, then its air, spin, water and continents. The same model that runs the real planets works out its climate, land and weather. Save your worlds and share one with a link.',
      highlights: [
          'Start from one of eleven starters (Earth twin, ocean world, red-dwarf eyeball, lava world, gas giant…), roll a random world, or press Remix on any real planet to copy it into the designer.',
          'The star is a main-sequence star of the mass you choose, read between seven real stars in the catalogue. Change the star and the planet keeps its light by moving its orbit.',
          'Everything in a designed world is badged "your design" — nothing is presented as measured.',
          'A new Checklist on every planet: star, starlight, air, liquid water, climate, day and night, land and sea, rain — each read from the model. It says where water could stay liquid, not whether anything lives there.',
          'Saved worlds stay in this browser; the address-bar link rebuilds a world exactly. A Picture button saves the view as a PNG.',
          'Limits: one planet per design (no moons or sibling planets), and no star hotter than 1.6 or cooler than 0.09 solar masses.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'exoplanet-weather-land', date: '2026-12-23', pr: null,
      title: 'Exoplanet Simulator: winds, rain and deserts that follow the planet\'s spin, and more kinds of continents', kind: 'layer',
      section: 'deep-space', icon: 'planet',
      summary: 'Each rocky planet now gets the weather it could have: wind belts set by how fast it turns, rain that dries out far from the sea or behind mountains, and land named as desert, humid or ice sheet. New sliders set the length of the day, the size of the continents and where the land sits.',
      highlights: [
          'A model, not a forecast — nobody has observed weather on an exoplanet, and the page says so. One factor is set so Earth\'s tropical cell ends at 30°; Earth\'s three wind belts and about 0.9 m of rain a year then come out with nothing fitted to rain (the real figure is about 1.0, so it runs a little dry).',
          'Length of day is a new slider: a 6-hour day gives a narrow tropical belt and many wind belts, a day of several Earth days gives one cell from equator to pole. For exoplanets the real day is unknown — 24 hours is assumed and labelled.',
          'Rain & wind map: yearly rain in one colour scale with the wind drifting across it; point at a place for its rain, wind direction and climate.',
          'Rivers now follow the rain, clouds are drawn where it rains, dry land is pale and wet land dark, and frozen ground with no snowfall stays bare.',
          'Land: a Continent size slider (a few broad continents to a scatter of small ones), a slider for land at the equator or the poles, and three new world types.',
          'Not included: storms, monsoons, ocean currents, and weather in the "Through time" history. The coefficients are from memory and unchecked.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'exoplanet-seasons-rail', date: '2026-12-23', pr: null,
      title: 'Exoplanet Simulator: seasons on the continents, a temperature map, and the controls beside the view', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'A tilted planet now has a year: land follows the Sun within weeks while the sea barely moves, so continents show their own climate. The planet is drawn tilted, the snow line moves with the seasons, and a temperature map with a scale shows the numbers. Every adjustable assumption now sits in one panel next to the 3D view.',
      highlights: [
          'Seasons are computed, not painted: on Earth the model gives ±30 K in the middle of a continent at 50° north and ±3.4 K over open ocean, with nothing fitted — the land is at the harsh end of the real range, and the page says so.',
          'Temperature map: the model\'s surface temperature in colour with lines every few kelvin, the freezing line and the coast; point at the planet to read the temperature, its yearly range, the height and the rock.',
          'Go to a season, or switch to the year\'s average, where partly frozen ground and sea show as patches.',
          'All the what-if sliders — air, tilt, orbit, size, plates, water, seed — are in a panel beside the canvas; each one you move is marked, and one button resets them.',
          'Not yet: seasons in the "Through time" history, and seasons from an eccentric orbit\'s changing distance.',
      ],
      links: [{ href: 'exoplanet.html' }] },
    { id: 'earthview-fine-shadows', date: '2026-12-23', pr: null,
      title: 'EarthView: shadows as sharp as the terrain data', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Close to the ground, the 3D terrain now casts its shadows from elevation twice as fine as the mesh it draws, so a narrow ridge or a rock fin throws a shadow even where the mesh is too coarse to show the ridge itself, and shadow edges land where the real crest is.',
      highlights: [
          'In a test, a wall narrower than one mesh cell cast its shadow correctly everywhere, where the mesh alone got about half of it right.',
          'The finer shadows cover the area nearest the camera; further out the existing shadows are already a pixel or two across.',
          'Add ?fineshadow=0 to the address to compare with the old shadows.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-valley-shade', date: '2026-12-23', pr: null,
      title: 'EarthView: valleys see less of the sky', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'On the 3D terrain, a valley floor between two steep walls is now lit only by the strip of sky between them, and a ridge top by all of it. EarthView works out how much of the sky each point can see from the real elevation, so the soft light from the sky fades into gorges and hollows while direct sunlight is drawn as before.',
      highlights: [
          'Open flat ground is unchanged; only the light from the sky is reduced, never the Sun.',
          'Walls well outside the sharpest part of the view still count, read from the coarser terrain around it.',
          'Add ?ao=0 to the address to compare with the old view.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-water-depth', date: '2026-12-23', pr: null,
      title: 'EarthView: shallow seas look shallow from an angle', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Close to the coast, EarthView now knows how deep the water is. Looking straight down the sea is the satellite photo as before; looking out at an angle, deep water fades to deep-ocean blue while a shallow bank keeps its colour, as real water does, because light from the sea floor has further to travel back up through it.',
      highlights: [
          'Depths come from public elevation tiles at about 150 m, so reefs and channels smaller than that are not in them.',
          'How clear the water is, is an assumption: it varies a lot from a tropical bank to a muddy estuary.',
          'Add ?bathy=0 to the address to compare with the old view.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-forest-light', date: '2026-12-23', pr: null,
      title: 'EarthView: forests catch the light like forests', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Seen at an angle, a forest on the 3D terrain used to be lit like flat paint. It now scatters light the way a canopy does, using the 10 m land-cover map to find the trees: brighter with the Sun behind you, when no shadows between the crowns are visible, and darker looking toward the Sun.',
      highlights: [
          'Looking straight down the picture is exactly as before.',
          'Permanent snow and ice are mapped too but are drawn close to as before: this lighting model cannot show snow\'s glare toward the Sun.',
          'Add ?materials=0 to the address to compare with the old lighting.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-eye-adaptation', date: '2026-12-22', pr: null,
      title: 'EarthView: your eyes adjust to dusk close to the ground', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Close to the ground at dusk, EarthView used to show the same brightness as a sunlit planet from orbit, so the landscape went nearly black. It now brightens the view the way your eyes adjust, by an amount set by how much light falls where the camera is, not by what is in the picture, so turning to look at the sky or a dark valley never changes it.',
      highlights: [
          'Daylight views and the view from orbit are exactly as before.',
          'The brightening is partial and stops at four times, so dusk still looks like dusk and night like night.',
          'Add ?exposure=0 to the address to compare with the old view.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-landcover-water', date: '2026-12-22', pr: null,
      title: 'EarthView: real lakes, reservoirs and coastlines up close', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Up close, EarthView used to decide what was water from a global map with pixels about 20 km across, so reservoirs and lakes on the 3D terrain were drawn as land and coastlines were off by kilometres. It now reads ESA WorldCover, a 10 m map of what covers the ground, so lakes and rivers catch the sunlight and the sea meets the shore where it really does.',
      highlights: [
          'The water map is ESA WorldCover 2021, so a reservoir drained since then still shows as water.',
          'Its position was checked against an independent elevation map: the ground is flattest exactly under the water it marks.',
          'Add ?landcover=0 to the address to compare with the old view.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-sky-from-inside', date: '2026-12-22', pr: null,
      title: 'EarthView: a real sky, and haze that grows with distance, close to the ground', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Flying low over the 3D terrain used to show a black, starry sky in broad daylight, and the ground was buried under haze meant for a view from orbit. EarthView now draws the sky from inside the atmosphere, blue by day, red at sunset, and hazes the ground by how much air lies between you and it: near hills stay clear and distant ridges fade into the horizon.',
      highlights: [
          'The sky and the haze come from one model of the same air, so a distant ridge fades into exactly the colour of the sky behind it.',
          'Looking straight down, the imagery is shown as before; from orbit nothing changes.',
          'Add ?sky=0 to the address to compare with the old view.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-cloud-shadows', date: '2026-12-22', pr: null,
      title: 'EarthView: cloud shadows that fall where the clouds really cast them', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Cloud shadows used to assume every cloud sat 7.5 km up. They are now traced from the ground toward the Sun through the same 3D clouds EarthView draws in the sky, at their real height, so a low cloud\'s shadow sits beside it at noon and stretches out at sunset.',
      highlights: [
          'In a test with a cloud layer 0.7 to 2.3 km up, the shadow fell 4 km away with the Sun 25° up and 13 km away at 8°, as geometry predicts.',
          'Under a thick cloud the ground loses its direct sunlight but keeps the light from the sky, instead of a fixed one-third dimming.',
          'Add ?cloudshadow=legacy to the address to compare with the old shadows.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-soft-terrain-shadows', date: '2026-12-22', pr: null,
      title: 'EarthView: soft mountain shadows that follow the ridges', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'The shadows that mountains cast on the 3D terrain used to be decided once per corner of the terrain mesh, so their edges came out as a staircase of triangles. EarthView now works out how far above or below the ridge the Sun sits at every point, and draws the edge where it really falls, softened by the size of the Sun\'s disc.',
      highlights: [
          'In a test with a straight cliff, the shadow edge now lands within 1 % of a mesh cell of where geometry puts it; the old edge could be off by half a cell.',
          'Ridges between the sampling points are found more precisely, so diagonal ridges no longer cast sawtooth shadows.',
          'Add ?softshadow=0 to the address to compare with the old shadows.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-fly-terrain-ahead', date: '2026-12-22', pr: null,
      title: 'EarthView: sharper terrain ahead of you when flying low', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'In Fly mode near the ground, the 3D terrain used to spend half its detail behind the camera. When you look toward the horizon it now shifts that detail ahead of you, so the hills and ridges you are looking at are drawn about 1.3 times finer, with no extra cost to draw.',
      highlights: [
          'Measured from 2 to 60 km ahead at 300 m up: the terrain mesh cells you see shrank from about 14 to about 10 pixels on screen on average.',
          'Flying low no longer rebuilds the nearest terrain every 62 m; it now rebuilds a few times over 20 km.',
          'Turning sharply rebuilds the terrain once, which can cause a short pause. Add ?terrainlead=0 to the address to compare with the old behaviour.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'mercury-mission-planning', date: '2026-12-22', pr: 1121,
      title: 'Mercury: MESSENGER\'s real ground, shadows, the poles, spacecraft orbits and a landing-site screen', kind: 'improvement',
      section: 'local-space', icon: 'planet',
      summary: 'The Mercury page now stands on MESSENGER\'s own heights and imagery instead of a statistical crater pattern, and adds the tools to plan a mission: terrain shadows and the Sun at any site, ground temperatures on real slopes, permanently shadowed craters at the poles, BepiColombo and MESSENGER in orbit, and a first screen for where a lander could go.',
      highlights: [
          'The globe wears the USGS elevation map and MESSENGER\'s low-Sun image mosaic, with finer tiles loaded under the camera below 3,000 km (heights to 665 m, images to 166 m).',
          'Terrain casts shadows, and any site gets its horizon, sunrises and sunsets, longest night and ground temperature over a 176-day solar day, on its real slope.',
          'Both poles at 1 km: which ground never sees the Sun. In the north, on MESSENGER\'s laser altimetry, the map finds 95 % of the published cold-trap area near the pole; the south is an undercount and the page says so.',
          'BepiColombo\'s planned orbit and MESSENGER\'s flown one from JPL Horizons: ground tracks, eclipses and the planet\'s heat on the spacecraft, checked against Horizons to 0.016°.',
          'A landing screen judges every 1° cell on slope, peak ground temperature and low-Sun landing light against your own limits, and hands any site to the detailed site card. It ranks smoothness only; rocks below the map\'s 5 km scale are not in it.',
      ],
      links: [{ href: 'mercury.html' }] },
    { id: 'earthview-30m-toned-to-10m', date: '2026-12-21', pr: null,
      title: 'EarthView: the 30 m imagery now matches the colour of the 10 m imagery', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Zooming from the 30 m Landsat/Sentinel-2 view into our 10 m mosaic used to change the colours as well as the sharpness, because NASA renders the 30 m imagery much paler. The 30 m view is now drawn in the 10 m mosaic\'s colours, so zooming in mostly just sharpens the picture.',
      highlights: [
          'It is one colour curve per channel, measured from real imagery at 13 places from Denver to the Amazon. On places the curve was not fitted to, the typical colour difference between the two views fell by about half.',
          'It is worse over bright desert: at the Sahara and Palm Jumeirah the 30 m view now differs more from the 10 m one than before. That is a known limit of using one curve for the whole planet.',
          'The 10 m mosaic is never altered. Add ?tiermatch=0 to the address to see both as published.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-10m-showcase', date: '2026-12-21', pr: null,
      title: 'EarthView: eight places ready at 10 m the moment you arrive', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Downtown Denver, the Grand Canyon, Manhattan, the Giza pyramids, Palm Jumeirah, Venice, Cape Town and Uluru now have their 10 m imagery built ahead of time, so they load straight away instead of taking about 15 seconds a tile on a first visit.',
      highlights: [
          'They are rebuilt every two weeks from the newest passes, and each has a link that lands you in the Map view 6 km above it.',
          'A link can now open EarthView directly in the Map or Fly camera at a chosen height (add &cam=map or &cam=fly to an ?at= link).',
          'Fixed on the way: near the edge of a map zone some ground was missing from the 10 m imagery, because the satellite data there is filed under the neighbouring zone. Venice went from 20 % to fully covered, and a one-pixel line where two zones meet is gone.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-10m-imagery', date: '2026-12-21', pr: null,
      title: 'EarthView: our own 10 m cloud-free Sentinel-2 mosaic for the closest views', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Zoom in to a few kilometres and EarthView now draws a 10 m mosaic we build ourselves from Sentinel-2, three times sharper than the 30 m tier. Downtown Denver shows its ballpark, tower shadows and street grid.',
      highlights: [
          'Each tile is built from the last 75 days of passes, picking the clearest ones by each pass\'s own cloud mask over just that spot.',
          'For every pixel the middle look by brightness is kept whole, and a spot with fewer than two clear looks shows the 30 m picture instead; nothing is invented.',
          'The 30 m picture appears first and the 10 m tiles draw over it as they arrive; the first view of a new place takes about 15 seconds a tile, then it is kept.',
          'The detail line says what you are seeing and when it was taken, and credits the Copernicus Sentinel data.',
          'Fixed on the way: below 3.2 km up, and for any pan shorter than about 55 km, EarthView stopped updating its close-up imagery and detail; both now follow the camera all the way down.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-30m-imagery', date: '2026-12-21', pr: null,
      title: 'EarthView: 30 m satellite imagery close to the ground, with the clouds taken out', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Close in, EarthView now draws Landsat and Sentinel-2 imagery at up to 30 m per pixel, about eight times sharper than before. It is built from the last few weeks of passes, keeping for each spot a look where the ground was clear.',
      highlights: [
          'For every pixel the middle look by brightness is kept whole, so clouds (the brightest) and their shadows (the darkest) drop out while at least half the passes saw clear ground.',
          'Where fewer than three passes saw the ground, the coarser daily imagery shows instead; nothing is filled in from a single look.',
          'The detail line says what you are looking at, for example "median of 7 looks · 2026-12-11 – 2026-12-19 · Landsat + Sentinel-2".',
          'Fixed on the way: when yesterday\'s daily image existed but had not covered your area, EarthView now shows the day before instead of the base map.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-map-fly-cameras', date: '2026-12-21', pr: null,
      title: 'EarthView: a Map view that looks straight down, and a Fly view over the ground', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Close to the ground the globe camera swung in wide arcs, because it turns about a point deep under the surface. EarthView now has two ground cameras: Map looks straight down with north up, and Fly stands on the horizon.',
      highlights: [
          'In the Map, drag to move the ground with the pointer and scroll to zoom toward where you point. In Fly, W A S D move, Q and E go down and up, and a drag looks around.',
          'Scroll in at the closest globe view and push once more: you land in the Map over the place under the pointer. Push out twice at the top of the Map to return to the globe. Esc also returns.',
          'The Map and Fly views ride the turning Earth, so they stay over their place while the clock runs.',
          'The Orbit / Map / Fly switch is in the layer panel under "Go to a region", with a N↑ button to turn north up.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-land-camera', date: '2026-12-21', pr: null,
      title: 'EarthView: come down to 300 m above the ground, and zoom toward where you point', kind: 'improvement',
      section: 'earth-orbit', icon: 'earth',
      summary: 'With 3D terrain on, the camera now comes down to 300 m above the ground drawn under it, where it used to stop at 25 km. The height is read from the same terrain the view draws, so the camera can never end up inside a hill, and at that height the relief is drawn at its true scale.',
      highlights: [
          'The scroll wheel now zooms toward the ground under the pointer instead of the middle of the screen. Pointed at a valley off to one side, the valley stays under the pointer as you zoom.',
          'Close to the ground the terrain no longer shakes as the camera moves. Its positions are now stored relative to a nearby point, so the graphics card\'s rounding no longer moves the ground by up to a pixel.',
          'The detail of the terrain mesh now follows your height above the ground, not above sea level. Over high mountains it gets as fine as it should, while the view still reaches the horizon.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'rain-odds-ecmwf', date: '2026-12-21', pr: null,
      title: 'Rain odds now come from the ECMWF ensemble, after it won a head-to-head test', kind: 'improvement',
      section: 'earth-orbit', icon: 'atmosphere',
      summary: 'The daily rain odds on Climalytix and EarthView now come from the European ECMWF ensemble instead of NOAA\'s GEFS. We scored both the same way, on the same 834 rain gauges and 91 forecasts, and ECMWF was better on every day from 1 to 13.',
      highlights: [
          'Chance of a wet day, scored against each gauge\'s own normal: 0.43 on day 1 instead of 0.39, 0.25 on day 5 instead of 0.19, about a day and a half of extra lead.',
          'Averaging the two models did not beat ECMWF alone, so we did not ship a blend.',
          'ECMWF\'s free data stops at 15 days, so weeks 2 to 4 still come from GEFS. If ECMWF has no run, GEFS answers with its own calibration and the card says so.',
          'Every card names the model behind its numbers and credits ECMWF\'s open data (CC BY 4.0). The validation page now draws both models\' skill side by side.',
      ],
      links: [{ href: 'climalytix.html' }, { href: 'earth.html' }, { href: 'validation.html', label: 'Validation record' }] },
    { id: 'dst-outlook', date: '2026-12-21', pr: null,
      title: 'Ring Current: a 7-day Dst outlook, scored on our own archive', kind: 'improvement',
      section: 'space-weather', icon: 'chart',
      summary: 'The Ring Current page now forecasts the Dst index hour by hour for the next seven days, every day, not only when a CME is on its way, and only from what has already been measured: the L1 solar wind that has already passed the spacecraft out to a day and a half, then how Dst decays toward its typical level and where it stood one solar rotation earlier.',
      highlights: [
        'Every lead time was scored on 131 days of our own archive, on weeks the fit never saw, against two references: Dst staying where it is, and Dst at its typical level. Against the first, error falls by about a third in the first hours and by about half at 2–7 days. Against the typical level the margin is large in the first day but only about a tenth at 2–7 days. The table shows both, with 95 % intervals.',
        'The wind terms cut the error at 1 hour from 4.4 to 3.6 nT and at 1 day from 15.4 to 12.0 nT. In storm hours the first-hour forecast is now well ahead of Dst staying put, where Dst\'s history alone could not beat it.',
        'Each term is used only at the lead times where it measurably helped. The 27-day term shifted to 21, 25, 30 or 34 days never helps, so the effect is the Sun\'s rotation and not a fitting accident. If the wind feed has a gap, the first day falls back to Dst alone and the panel says so.',
        'The shaded band is the range the forecast missed by 80 % of the time on held-out weeks, and it covers 78–80 % of them.',
        'It cannot see a CME or stream that has not reached L1 yet, and storm onsets are its biggest misses. When a CME is in flight, the flux-rope forecast of its Dst is drawn beside it in violet, never blended.',
      ],
      links: [{ href: 'ring-current.html' }] },
    { id: 'orbit-bands', date: '2026-12-21', pr: null,
      title: 'Orbit Bands: the air, the drag and the traffic in each band of low Earth orbit', kind: 'simulation',
      section: 'missions', icon: 'atmosphere',
      summary: 'A new page that takes the altitude bands mission planners think in, from the entry interface at 80 km to the top of low Earth orbit at 2000 km, and asks of each one: how thick is the air, how fast does it bring a spacecraft down, how much does that change with the Sun and in a storm, and how many objects actually fly there.',
      highlights: [
          'Density, drag, height lost per day and orbital lifetime for every band under today\'s NOAA solar and geomagnetic indices, for the kind of spacecraft you pick, from a Starlink-class bus to a dense upper stage.',
          'A lifetime-against-altitude chart at solar minimum, now and solar maximum, with the 5-year and 25-year deorbit rules marked, on the same altitude axis as a histogram of the real catalogue: over 11,000 of the 17,000 active satellites live between 450 and 600 km.',
          'What each named storm does to each band, measured against the same day\'s Sun with a quiet magnetic field. The page says where the model overshoots: for the May 2024 storm it gives about five times the drag at the station band, where the measured jump was about two.',
          'Most break-up debris is on stretched orbits that cross several bands, so each band counts what lives there and what passes through.',
      ],
      links: [{ href: 'orbit-bands.html' }, { href: 'station-traffic.html' }] },
    { id: 'station-traffic', date: '2026-12-21', pr: null,
      title: 'Station Traffic: who is arriving at, docked to and leaving the ISS and Tiangong', kind: 'simulation',
      section: 'missions', icon: 'satellite',
      summary: 'A new page that tracks every crew and cargo vehicle around the two crewed stations — Crew and Cargo Dragon, Cygnus, Soyuz, Progress, Starliner, HTV-X, Shenzhou and Tianzhou — from the public orbital elements alone, and says for each one whether it is at the station, approaching, departing or flying somewhere else.',
      highlights: [
          'Every status comes from the orbits, not a schedule: a vehicle is approaching when it is in the station\'s orbital plane and closing in phase, which happens when it flies a lower, faster orbit behind the station.',
          'A phasing chart puts the station at the centre and every vehicle at its true distance ahead or behind along the orbit and its height above or below, with a line showing where it drifts in the next orbit.',
          'Pick a vehicle to see its range to the station over the next 48 hours and its closest coasting approach. These are computed with no engine burns, and the page says so: a real rendezvous is a planned series of burns.',
          'Checked against the real catalogue: every vehicle docked at the ISS is published with the ISS\'s own orbital elements, and each row now says when that is so. Docked and holding nearby still look the same from the elements, the docking port is unknown, and every set\'s age is shown with old ones flagged.',
      ],
      links: [{ href: 'station-traffic.html' }] },
    { id: 'earthview-close-zoom-fixes', date: '2026-12-20', pr: null,
      title: 'EarthView: no more black ground when you zoom in, and the camera gets closer', kind: 'fix',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Zooming in on EarthView could turn sunlit ground black. EarthView now takes its close-up imagery from VIIRS on NOAA-20, asks for yesterday\'s complete day, and shows the base map wherever a picture is still missing.',
      highlights: [
          'The old close-up imagery came from a satellite whose daily pictures stop on 2 November 2026, and it was asked for the current day, which is never fully imaged; the missing areas arrived as black pixels drawn at full strength.',
          'Close up, the ground was also covered in dark blocky streaks. They came from a shaded-relief picture being used as if it were a height map; it is switched off, and EarthView\'s own elevation data carries the relief.',
          'The location readout now says which day the close-up imagery is from and how much of your view it covers.',
          'The camera now comes down to about 25 km above the ground. A leftover limit had been stopping it at about 45 km.',
          'Dragging the globe while zoomed all the way in no longer throws you out to 2,200 km. The end of a drag was being read as a click on the nearest city.',
          'Rivers are now drawn at a modelled width in real metres (about 19 m for a river draining 1,000 km²) instead of a fixed number of pixels, so zoomed out they no longer cover the map in thick blue lines.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'physics-you-can-check', date: '2026-12-20', pr: null,
      title: 'Physics you can check: a new homepage line and a public validation record', kind: 'improvement',
      section: 'research', icon: 'target',
      summary: 'Parkers Physics now says what it can actually prove. A new page collects what the simulations are checked against, the numbers, and a link to the test that pins each one, including the places where we are still behind.',
      highlights: [
          'Orbits measured against JPL\'s DE440 ephemeris (the Moon 0.1 m off after 30 days), satellite positions against Vallado\'s published SGP4 test set (worst row 0.2 mm), and plate reconstructions against pyGPlates.',
          'A separate section lists where we are behind: the forecast at geostationary orbit loses to persistence, and the ring-current forecast falls behind past 6 hours. Coefficients written from memory are flagged as unchecked.',
          'Nothing on the page is typed by hand. A script runs the 23 tests behind it, reads each number from the test\'s own output or the data file it checks, and refuses to build if a number cannot be found. A failing test shows as failing and its number is withheld.',
          'Three charts drawn from the same data: the Moon\'s error falling as each force is added, rain skill against days ahead beside a control that uses no forecast, and the ring-current forecast\'s skill with its 95 % intervals.',
          'Where a verdict follows from the numbers it is computed. If a simpler model stops beating ours on CME arrivals, that row leaves "behind" by itself.',
          'The homepage headline is now "Physics you can check." It runs as a test against the previous line, so we can see whether the new one costs clicks.',
      ],
      links: [{ href: 'validation.html', label: 'Validation record' }, { href: 'index.html', label: 'Homepage' }] },
    { id: 'chicxulub-continents-66ma', date: '2026-12-20', pr: null,
      title: 'Chicxulub: the continents of 66 million years ago on the planet', kind: 'layer',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'Zoom out on the Chicxulub stage and the planet now shows where the plate model puts the continents at the moment of impact, with today\'s coastlines carried back on their plates. India sits far south of Asia, and the Deccan Traps marker lands on it. The shapes are continental crust, much of it under shallow sea then.',
      highlights: [
          'Rotating the plates keeps the continents\' total area exactly, and a test checks it.',
          'Switch the continents off with the new Show continents button.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-veil-from-space', date: '2026-12-20', pr: null,
      title: 'Chicxulub: the dusty Earth seen from space, and a faster page', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'From space the dust veil is now lit by the full Sun, with a day side and a night side, because the darkness is under the dust. The page opens faster and scrubbing late in the timeline is three times quicker, with identical results. Lofting with seasons still clears the sky in about 6.4 years, not 15.',
      highlights: [
          'The impactor estimate is worked out 40 % faster, with byte-identical numbers.',
          'The stage skips work when the crater has stopped changing.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-overturning-seasons', date: '2026-12-20', pr: null,
      title: 'Chicxulub: the stratosphere\'s circulation follows the seasons', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The slow circulation that carries the dust now sinks over whichever pole is in winter, stays shallow on the summer side and swings twice as strong in northern winter. A new chart follows it for three years. It brings dust down a little faster: the darkness ends about six weeks sooner.',
      highlights: [
          'Each winter pole sinks up to 1.2 mm/s (north) and 0.6 (south), against 0.5 all year before.',
          'The summer cell stopping near 20 km and the twofold swing are supported by search results; the share of sinking at the winter pole is a sketch.',
          'Measured at 18, 36 and 72 latitude bands: the result does not depend on the grid.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-air-numbers-checked', date: '2026-12-20', pr: null,
      title: 'Chicxulub: the dust and vortex numbers, checked', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'Every recalled number behind the dust and polar-vortex models now has its own row on the Chicxulub page, with the evidence found for it. Eight of sixteen are supported by published values; eight are still from memory, and the page says which.',
      highlights: [
          'Supported: the tropopause heights, the tropical upwelling, the vertical mixing, the rain-out time, the cooling times, and the vortex edge and lag.',
          'Not found: how fast dust mixes between latitudes, and how tightly the vortex holds it, so those results lean on memory.',
          'The dust\'s albedo is at the dark end of what desert dust measures. At the typical value the stratosphere warms half as much, and the darkness does not change.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-polar-vortex', date: '2026-12-15', pr: null,
      title: 'Chicxulub: the polar vortexes after the impact', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The dust model now has a polar vortex in each hemisphere: a ring of fast wind that forms over the pole every winter, slows air and dust crossing it, and breaks up in spring. A new chart follows both vortexes for ten years, and the latitude slice and the 3-D globe show the ring as it comes and goes.',
      highlights: [
          'It is a real barrier: over one winter, dust held inside the northern polar cap stays 87 % put with the vortex and 51 % without it.',
          'It barely changes the darkness, because the impact spread the dust evenly and a barrier only holds back a difference. The poles stay dark for the same 6.85 years either way.',
          'The dust heats the sunlit stratosphere but not the dark pole, so it adds up to 3 °C to the contrast that drives the vortex and keeps it standing a few days longer each winter.',
          'The vortex\'s timing and strength are recalled numbers, not solved ones, and the page says so.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-dust-latitudes', date: '2026-12-15', pr: null,
      title: 'Chicxulub: the impact dust from pole to pole', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The dust model now runs in eighteen bands of latitude, each with its own Sun and seasons. Eddies mix the bands, and the stratosphere slowly lifts air in the tropics and lowers it over the poles. New charts show the sunlight reaching the ground at every latitude for 20 years, and the dust and moving air at the time on the slider.',
      highlights: [
          'The poles stay too dark for plants for about 7 years, the tropics about 4: a low Sun shines through a longer path in the dust. Nothing was tuned to get either number.',
          'The stratosphere\'s slow overturning keeps the planet dark about a year longer than it would be without it.',
          'Dust that started near the crater reaches the far hemisphere in about a year and a half.',
          'Rising heat does not explain the 15-year lifetime a published model found. Once the air that rises has to sink somewhere else, 30 % of the heat keeps the sky hazy for 6.5 years, not 15.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-dust-column', date: '2026-12-15', pr: null,
      title: 'Chicxulub: watch the dust and the air act on each other for 20 years', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The Chicxulub page now follows the impact dust through a column of air for 20 years. Height-against-time maps show the layer sinking, the finest grains spreading through the stratosphere, rain washing out what drifts low, and the warm band the sunlit dust puts in the stratosphere. A profile beside them follows the time slider.',
      highlights: [
          'With mixing and rain the world stays too dark for plants for about 3.5 years, against 2.1 when the grains just fall. Nothing was tuned to get either number.',
          'The dust warms the stratosphere by about 16 °C. That is less than you might expect, because a thick dust layer radiates the heat straight back out.',
          'The sky clears in under 5 years, not the 15 a published climate model found. A new chart asks how much of the dust\'s heat would have to go into lifting it to match: about 30 %. A single column of air cannot say whether that happened.',
          'On the stage, the dust veil now follows this model and sits at the dust\'s height, drawn 20 times higher so you can see it fall.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-air-and-dust', date: '2026-12-15', pr: null,
      title: 'Chicxulub: the hole through the sky, and the dust that stayed up', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'A new step on the Chicxulub page follows the impact through the air. The rock crossed the atmosphere in about six seconds and hardly slowed, but it left a tunnel of superheated air behind it; on the stage the vapour plume now vents back up that tunnel, and a veil of dust spreads over the planet with the falling debris.',
      highlights: [
          'How much air could the impact throw into space? At most the air above the horizon at the impact point, about 0.07 % of the atmosphere, and throwing all of it off would have taken a third of the impact\'s energy. The atmosphere was not stripped.',
          'About 8 % of the rock blasted out was thrown above 100 km, and a fraction of a percent faster than escape speed.',
          'The fine dust: each grain size is followed as it falls through the stratosphere. Falling alone keeps the world dark for about 2 years, which matches a published climate model without being tuned to it. The amount of dust barely matters; the finest grains set how long it lasts.',
          'Where it disagrees, the page says so: falling alone clears the sky in about 2 years, while the climate model kept dust up for about 15. Mixing and sunlight lofting the dark grains are not modelled.',
          'The plume\'s speed and shape and the veil\'s look are drawn to read, not computed; the page marks which numbers are which.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-sea-floor-slope', date: '2026-12-15', pr: null,
      title: 'Chicxulub: the sea floor slopes, and the sea pours over the drowned rim', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The sea floor under Chicxulub sloped: shallow to the south-west, more than a kilometre deeper to the north-east. The stage now draws that slope, and it changed the story: on that floor about half the crater rim sits under the sea, so the water pours back in over the whole drowned north-east rim, not only through the breach.',
      highlights: [
          'The slope runs through the three water depths in the evidence table: 0.1 km, 1 km at the crater, 2 km. Its exact shape is drawn, not measured, and the page says so.',
          'Every stretch of rim below the sea passes water like a weir. The breach is still the lowest point, but even with it closed the crater fills, just more slowly.',
          'Watch a white-fronted sheet of water race across the empty crater floor from the north-east in a few minutes, at the speed of a breaking dam.',
          'Measured, not tuned: 90 m of water over the peak ring after about 16 minutes, and the crater full about 2.5 hours after the water starts pouring in. Both fit the drill cores.',
          'Fixed: a faint dark line across the water, from the planet\'s grid lines.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-returning-sea', date: '2026-12-15', pr: null,
      title: 'Chicxulub: the sea comes back into the crater', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The Chicxulub crater was cut in a shallow sea, and the sea came back. The stage now draws it: the water over the site before impact, pushed back by it, and pouring back into the crater through a breach in the north-east rim, where the drill cores show it entered, until the basin is full.',
      highlights: [
          'The crater\'s rim stands higher than the sea, so the water can only get in through the breach. Close the breach and the crater stays dry; that is one of the checks.',
          'How fast it fills is worked out, not timed: the water returns at the speed of a breaking dam and pours through the breach at the most a channel that size can carry, into the basin\'s own shape.',
          'Measured, not tuned: the peak ring is under 90 m of water about 45 minutes after the water starts pouring in, and the crater is full in under 8 hours. The cores say the ring was buried within an hour and the crater flooded within the first day.',
          'A "Show sea" button turns the water off, and the stage says how full the crater is.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-crater-structure', date: '2026-12-15', pr: null,
      title: 'Chicxulub: the finished crater has its real structure', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The finished Chicxulub crater was a smooth dish that hardly read as a crater. It now has the structure the seismic surveys found: slumped terraces stepping up to the rim, a broken ring of granite hills, a flat floor and an outer ring of faults, lit by a low sun that casts shadows.',
      highlights: [
          'Terraces: four great blocks of crust slid inward as the crater collapsed, each tilted back toward the rim. They break away late in the collapse, as the animation now shows.',
          'The peak ring is a ring of hills, not a wall, and it sits a few kilometres off-centre in the direction the asteroid was travelling, as Collins et al. (2020) found from the 3-D shape of the real crater.',
          'A low sun with cast shadows makes the relief readable even at true scale, where the basin is only 1.8 km deep across 148 km, shallower for its width than a dinner plate. The ×5 button shows the shape.',
          'Fixed: at ×5 the crater floor sank below the planet sphere drawn under the scene, and the inside of the crater showed as sky.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'mercury-solar-wind', date: '2026-12-14', pr: null,
      title: 'Mercury in the Solar Wind: where the wind reaches the ground, and the sodium it knocks loose', kind: 'simulation',
      section: 'local-space', icon: 'planet',
      summary: 'A new page that follows the solar wind down to Mercury\'s surface. It scales the wind to Mercury\'s distance today, traces Mercury\'s small magnetosphere field line by field line to find where the wind can reach the ground, works out how many atoms each ion knocks out of the rock, and flies the loosened sodium atoms until they land, escape or are ionised.',
      highlights: [
          'The cusps are found, not drawn: every patch of ground launches a field line through an offset dipole, its magnetopause image and part of the interplanetary field. The northern cusp comes out near 67° N, close to where MESSENGER saw it, and because the dipole sits about 480 km north of the centre, the southern cusp comes out larger.',
          'Push the CME preset and the magnetopause drops below one planetary radius: the dayside is bare and the solar wind strikes the rock directly.',
          'Sputtering yields come from nuclear stopping (Sigmund–Bohdansky with the ZBL potential) on Mercury\'s measured surface composition. The page shows the theory beside a version scaled to modern reference calculations, because the theory over-predicts for protons by about three times.',
          'The sodium budget shows the solar wind supplies about one per cent of Mercury\'s sodium, but the part that tracks the wind within minutes and lands at high latitudes. About half the sputtered sodium escapes, where sodium released by sunlight almost never does.',
          'Sunlight pushes the sodium away from the Sun most strongly between perihelion and aphelion, when Mercury\'s motion Doppler-shifts the Sun\'s dark sodium lines out of the way (the Swings effect). The page plots it around the orbit.',
          'The ground\'s temperature now comes from heat flowing through a regolith column over Mercury\'s 176-day solar day, not from instant equilibrium. The terminator gets real temperatures: dusk is warmer than dawn at the same Sun angle, the coldest ground is just before sunrise, and two landers on the equator show the ground warming at dawn and cooling at dusk. Near perihelion the Sun stops and goes backwards, and at 90° E it rises twice.',
          'A plasma section follows the wind through the bow shock. The page solves the exact shock jump, which comes out quasi-parallel at Mercury\'s nose because the spiral field is nearly radial there. It then slows the shocked plasma against the magnetopause and lets its heated ions into the cusps, where the sputtering is now worked out over their energy spectrum. Most of those ions mirror before they land: the page traces the loss cone, about 7 % of the flux in the north and 24 % in the south.',
          'Single particles, one at a time: sodium atoms fall back or blow into the tail as the sunlight push changes around the orbit; sodium ions are flung in loops a planet wide by the solar wind\'s electric field, north or south depending on the field\'s sector; protons spiral down a cusp line and either land or mirror. All three are drawn in the 3D view too.',
          'The 3D view is now lit and moved by the model. The ground is shaded the way the site shades every airless body, brightening by more than two times from aphelion to perihelion. The Sun is drawn at its true size as seen from Mercury, and a new view shows it rising over the limb.',
          'Each sodium atom glows by how much sunlight it actually scatters at 589 nm, which depends on its own speed toward or away from the Sun. Atoms in Mercury\'s shadow go dark. The solar wind visibly slows by the shock\'s own compression as it crosses the bow shock.',
          'The ions falling into the cusps now spiral at their true gyroradius and either land or bounce back up where the field gets strong. The share that lands matches the loss cone, and the page prints both side by side. Each landing throws up sodium on real ballistic arcs.',
          'Sodium ions now appear live in the 3D view: each one is born exactly where the sodium simulation ionised an atom, then flown by the same physics as the single-particle paths, so you can watch the solar wind\'s electric field pick them up and fling them away, and the few that come back down flash where they hit the ground.',
          'A thermal-infrared camera shows the planet the way a 10 µm instrument would, straight from the model\'s ground temperatures through Planck\'s law: the night side goes dark and the morning terminator is a steep wall of light.',
          'The sodium cloud now glows as a soft haze that brightens where atoms crowd, and a bloom pass (on with a graphics card) spreads the brightest light the way a lens does. Both are labelled as display.',
          'The bow shock is now coloured by the angle between the solar wind\'s field and the shock itself: where they run nearly parallel, ions stream back upstream and the shock turns turbulent. At Mercury that is the nose and the dawn flank, as at Earth.',
          'Where ions strike the ground now leaves a fading violet mark, so you can see the cusp footprints fill in; open field lines brighten where the field is strong and carry pulses down to the ground; and a ▶ Tour button flies through every view (any drag ends it).',
          'Every number carries a badge saying whether it is measured, derived, modelled or assumed, and a table at the bottom lists every coefficient written from memory and not yet checked against its paper.',
      ],
      links: [{ href: 'mercury.html' }] },
    { id: 'menu-dates', date: '2026-12-14', pr: null,
      title: 'Every simulation now shows the date it was created, and the menus got a new look', kind: 'improvement',
      section: 'tools', icon: 'solar-system',
      summary: 'The "NEW" tags are gone from the menus, the section pages and the catalogue: 45 of 71 simulations wore one, and it never said how new. Every simulation now shows the date it first went live instead, taken from the site\'s own history.',
      highlights: [
          'The Exoplanet Simulator is now in the Deep Space menu, under Stars, beside the Star Simulator.',
          'Each menu section has its own colour, icons sit in small tiles, and the date of each simulation lines up at the right edge of its row. The columns are a little wider, so the one-line descriptions no longer wrap.',
      ],
      links: [{ href: 'exoplanet.html' }, { href: 'simulations.html', label: 'All simulations' }] },
    { id: 'chicxulub-ejecta-deccan-check', date: '2026-12-14', pr: null,
      title: 'Chicxulub: the ejecta curtain made of real arcs, and the Deccan numbers checked', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The rock thrown out of the Chicxulub crater is now thousands of fragments, each on its own ballistic arc, and the familiar cone-shaped curtain appears from them on its own. The numbers about the Deccan Traps are now checked one by one against the published papers, and one of them changed the picture.',
      highlights: [
          'Watch the crater open: material leaves the bowl as its edge passes, the fast centre first, white-hot and cooling to dust as it flies. Where it comes down matches the earlier sketched curtain to within about a quarter, and how the amount falls off with distance matches the ejecta-blanket law, without either being fitted.',
          'The asteroid now trails a glowing wake through the air (and none above 100 km, where there is no air), the fireball cools from white to orange to smoke, and the finished crater shows its rim and ring of peaks with the melt pooled inside.',
          'A new table lists each published number about the Deccan with a badge saying how it was checked: its volume (0.6–1.3 million km³), that its main phase began 250–400 thousand years before the impact, and what the two dating methods say about the eruption rate.',
          'One check changed the reading: earthquakes that have been followed by eruptions far away typically bring 0.01–0.1 megapascals. The impact brought the Deccan about 0.15, above that range rather than inside it.',
          'An independent check that passed: Richards et al. (2015) estimated the impact put 0.1–1 joule per cubic metre of seismic energy into the upper mantle. This page\'s model gives about 0.5 at the Deccan, without being tuned to it.',
      ],
      links: [{ href: 'chicxulub.html' }] },
    { id: 'chicxulub-earthquake', date: '2026-12-14', pr: null,
      title: 'Chicxulub: the earthquake that rang the whole planet, and whether it set off the Deccan Traps', kind: 'improvement',
      section: 'earth-orbit', icon: 'volcano',
      summary: 'The Chicxulub page now follows the impact\'s earthquake, a magnitude 10 event larger than any ever recorded, across the planet, and asks whether it could have triggered the volcanoes erupting in India at the time. The volcano question is left open: the page shows what each explanation needs and what the numbers say, without declaring a winner.',
      highlights: [
          'In the 3-D view, the P waves, S waves and slower surface waves now cross the planet as three rings. The surface waves squeeze together on the far side about an hour and a half after impact and come back. In the crater view a ripple crosses the ground at the computed size, magnified ×1000 (the view says so).',
          'Where the Deccan Traps were 66 million years ago, from the plate model: 129° from the crater, 51° short of the point opposite it. The waves focused there and shook about seven times harder than the Deccan felt, so "the shock focused on the far side" does not fit them.',
          'How hard the Deccan shook: roughly what a magnitude 9 earthquake does 3,100 km away. Nowhere on Earth felt less than about a tenth of a megapascal of passing stress.',
          'An energy budget: the heat carried by the Deccan\'s lava was about seven times the whole impact and a hundred million times the wave energy that reached India. An impact cannot make a flood basalt; at most it could have released magma that was already there. The eruptions had also begun some 300,000 years before the impact.',
          'At Tanis, North Dakota, the ground shook about 14 minutes after impact, before the first debris fell at 17 minutes. That is the order in which the site\'s river deposit has been read.',
          'The marks under the time slider can all be clicked now. Two of them, "debris" and "blast", were covered by their neighbours and could not be clicked before.',
      ],
      links: [{ href: 'chicxulub.html' }, { href: 'earth-interior.html', label: 'Inner Earth (the seismic model)' }] },
    { id: 'moon-de440', date: '2026-12-12', pr: null,
      title: 'The Moon page now uses JPL\'s own Moon: exact distance, phase and libration', kind: 'improvement',
      section: 'local-space', icon: 'moon',
      summary: 'The Moon page\'s distance, phase, the sunrise line and the tilt of the face toward Earth now come from JPL\'s DE440 ephemeris for 2025 to 2035, instead of a short textbook formula. The formula was up to 478 km off in distance and missed the Moon\'s real wobble on its axis.',
      highlights: [
          'The libration (how much of the far side peeks over the edge) now includes the Moon\'s physical wobble, not only the geometric part, because it is read from the Moon\'s actual orientation as JPL models it.',
          'The data is copied unchanged from JPL\'s published ephemeris files and checked against JPL\'s own test values, and against a second, independent reading of the same ephemeris to a few hundredths of a millimetre.',
          'The sources list at the bottom of the page says which model drew what you see. Outside 2025–2035 the page falls back to the formula and says so.',
      ],
      links: [{ href: 'moon.html' }, { href: 'orbit-precision.html?mode=live', label: 'Orbit Precision Lab, live' }] },
    { id: 'orbit-precision-lab', date: '2026-12-12', pr: null,
      title: 'Orbit Precision Lab: the Moon\'s orbit to 11 cm over a month, Earth\'s to 55 cm, in 3D and live', kind: 'simulation',
      section: 'local-space', icon: 'gravity',
      summary: 'A new lab that simulates the Sun, Earth and Moon and measures both orbits against JPL\'s DE440 ephemeris. Add the physics one force at a time: over 30 days the Moon\'s error falls from 844 m to 11 cm, and Earth\'s around the Sun from 216 km to 55 cm.',
      highlights: [
          'The force ladder lists the measured gap to DE440 beside each step, for 30 days, a year and ten years. General relativity alone removes over 200 m in a month. The Moon\'s slightly egg-shaped figure, pointing at Earth, removes the last 20 m.',
          'With the full model, the integrator\'s own error matters: at a one-hour step Yoshida-4 is 19 m off where RKF 7/8 is 11 cm. Under the old physics, that difference was hidden behind a 314 m model gap.',
          'A 3D view in true scale: Earth turns at its real sidereal angle, the Moon is oriented by the same model its shape is pulled by, and both are lit by the computed Sun. A pink arrow shows the error to DE440, magnified by a printed factor, and a "From Earth" view shows the phase and libration.',
          'Eclipses are computed, not painted: each point on Earth and the Moon works out how much of the Sun it can see past the other body. The Moon turns copper in Earth\'s umbra on 7 September 2025, and the Moon\'s shadow crosses the North Atlantic on 12 August 2026 within a degree of NASA\'s published path. The lab opens looking back past Earth\'s night side, with the Sun in the frame at its true distance and direction, drawn enlarged with the planets (the switch says so). In the other views a marker on the frame\'s edge points to it. The Sun view now keeps the Sun in place as the clock runs (before, it drifted out of the frame within seconds of the run starting) until you move the camera yourself, and the 3D view can now be dragged and zoomed: a hidden layer had been sitting over it and catching every drag.',
          'Measurement tools: the error can be split into radial, along-track and cross-track parts, or read as an observer would measure it: the range from Earth, the angle on the sky (milliarcseconds), and how many seconds the Moon runs ahead or behind. A new panel shows what each force does to the orbit on its own. Over a month general relativity holds the Moon 0.3 s back along its path, and Earth\'s bulge moves it by over a kilometre. The six effects add up exactly to the full model\'s error, and both tables export as CSV.',
          'Laser ranging from an observatory: in live mode, pick a station (APOLLO in New Mexico, Grasse, McDonald, Matera, Wettzell, Kunming or your own location) and an Apollo or Lunokhod reflector, and the lab predicts the round trip of a laser pulse to nine decimals of a second. It moves the station, Earth and Moon during the 2.6 s flight, and adds the Sun\'s and Earth\'s relativistic (Shapiro) delays and the air. An error budget beside it re-solves the shot for each uncertain input. Earth\'s rotation, the dominant term at about 200 m, is now removed: polar motion and UT1 − UTC come from IERS Bulletin A (observed days, then its own predictions, with their stated errors).',
          'The station and reflector coordinates are now copied from a published laser-ranging solution (Pavlov, Williams & Suvorkin 2016) instead of written from memory, and the stations move along their published plate velocities: Grasse has drifted about 60 cm since 2000. The ground under each station also rises and falls with the solid-Earth tide (IERS 2010), by up to about 20 cm. With all three in place, the prediction\'s budget falls from about ±260 m to about ±60 m, and the largest remaining term is the Moon\'s orientation model (the IAU 2009 axes), which the page names.',
          'The Moon is now placed with JPL\'s own orientation for it: DE440\'s lunar librations and Earth\'s nutation, copied from JPL\'s published ephemeris files and checked against JPL\'s own test values. The laser-ranging prediction\'s error budget falls from about ±58 m to about ±1 m. The orbit itself does not change: the Moon\'s shape forces pointed by JPL\'s orientation instead of the approximate one move a week\'s Moon by under 3 mm, and the page says so. A new live readout measures the simulated Moon against JPL\'s at this instant, and the 3D arrow shows that gap as it happens.',
          'The time sliders mark the Moon\'s events: new, quarter and full Moons, perigee, apogee and eclipses, found in the simulated orbit itself and matching NASA\'s and USNO\'s published times to within about 30 s. Select a mark to go there, or step through them with the comma and full-stop keys. In live mode the slider covers two weeks either side of now, and you can type any date from 2025 to 2035 (for example the 12 August 2026 total solar eclipse) to go straight to it. On a phone the readouts fold away behind one button and the camera buttons sit in a row.',
          'Earth\'s orbit around the Sun is measured too: switch "Orbit measured" to Earth around the Sun and every chart, table, force budget and export scores Earth against DE440 instead of the Moon. With only the Sun, Earth and Moon, Earth is 12,400 km off after a year; the planets bring that to 57 km and general relativity to 180 m. The time slider marks perihelion, aphelion, the equinoxes and the solstices, which land within a minute of USNO\'s published times for 2025–2027.',
          'Live mode starts from DE440\'s state at the start of this week and integrates to the current second. The page prints how far a whole week of integration lands from DE440: about a centimetre for the Moon and 20 cm for Earth around the Sun. (Until this update that check stopped 86 microseconds short of the instant it compared against, which made the Moon look about 9 cm off and Earth 2.5 m off; it now compares at the same instant.) It also prints Earth\'s distance from the Sun, its orbital speed and the days to the next equinox or solstice, and how far the quick lunar formula used elsewhere on the site is from the model: tens of kilometres.',
          'Earth and the Sun now turn in sync with real time. Earth is turned exactly as the laser-ranging station is: Greenwich apparent sidereal time, nutation, and in live mode the measured Earth rotation (UT1) and pole wobble from IERS Bulletin A. Before, the drawn map was 100–240 m off the station\'s frame. The Sun turns by the IAU rotation model, and its central meridian, tilt and pole angle agree with an independent textbook calculation to under 0.2°.',
          'Today\'s Sun: in live mode the drawn Sun shows NOAA\'s numbered active regions at their reported positions, carried forward by the Sun\'s rotation, which is faster at the equator than near the poles. A new "Sun from Earth" telescope view shows them, with solar west on the right, and the readouts list the largest region. If NOAA\'s feed is down, no regions are drawn and the page says so.',
          'Every number is reproducible: the reference is baked from the JPL kernel by scripts in the repository and checked by tests. One check recovers Einstein\'s 43″ per century for Mercury from the relativity code.',
      ],
      links: [{ href: 'orbit-precision.html' }, { href: 'orbit-precision.html?mode=live', label: 'The Moon right now' }] },
    { id: 'cme-arrival-shock-signature', date: '2026-12-12', pr: null,
      title: 'CME Forecast: every observed arrival now carries its measured speed, magnetic field and shock signature', kind: 'fix',
      section: 'space-weather', icon: 'flux-rope',
      summary: 'Each CME arrival in our forecast ledger is now filled in with what the solar wind actually did: the speed it arrived at, its strongest southward magnetic field, and whether the jump looks like a real shock driven by a CME.',
      highlights: [
          'Fixed: every one of the ten arrivals on record was missing its arrival speed and its southward-field reading. They were filled in only while our own flux-rope forecast was still being scored, so older arrivals and CMEs we did not forecast were never filled in. That now runs on its own every day, and says what it did.',
          'New: a shock signature beside each arrival, measured from the half hour either side of it: the speed jump, how much the density and field were compressed, and a plain verdict (shock, weak shock, or no shock signature).',
          'What it already shows: the shared arrivals set aside last update are all weak or no shock. On 16 September the arrival claimed by two CMEs shows no speed jump and the density falling, so it may not be a CME arrival at all.',
          'The verdict is a description, not a filter: it does not change any score. Its thresholds are from memory and are marked unchecked.',
      ],
      links: [{ href: 'cme-forecast.html' }] },
    { id: 'cme-shared-shock-scoring', date: '2026-12-12', pr: null,
      title: 'CME Forecast: one shock, one score: arrivals claimed by several CMEs are now set aside until checked', kind: 'fix',
      section: 'space-weather', icon: 'flux-rope',
      summary: 'Our forecast ledger matches each CME to the solar-wind shock seen at L1, one CME at a time, so a single shock could be credited to two or three CMEs at once. Those shared arrivals are now marked on the page and kept out of every arrival-time score until a person confirms which CME it was.',
      highlights: [
          'Fixed: the leaderboard averaged every claim, so one shock on 9 September, credited to three different CMEs, made our flux-rope model look about a day early on average. On arrivals with a shock of their own it is within 12 hours on all three, with a mean error of 6.7 hours.',
          'Nothing is hidden: shared-shock arrivals stay in the record, are labelled "Shared shock at L1" with the CMEs they share it with, and still count for the magnetic-field scores. Each model on the leaderboard says how many arrivals were timed and how many were set aside.',
          'The samples are small (two or three unique arrivals per model so far), so these timing numbers are still fragile. The count of shared arrivals is shown so you can judge that yourself.',
      ],
      links: [{ href: 'cme-forecast.html' }, { href: 'flux-rope-live.html' }] },
    { id: 'flux-rope-kink-stability', date: '2026-12-11', pr: null,
      title: 'Flux Rope Simulator: will this CME twist itself out of shape before it reaches Earth?', kind: 'improvement',
      section: 'space-weather', icon: 'flux-rope',
      summary: 'Every CME forecast now says how far the rope\'s kink instability can grow on the way to Earth. A twisted magnetic rope can buckle into a corkscrew and turn, which would change the magnetic field it brings; the forecast assumes it arrives intact, and now checks that.',
      highlights: [
          'Built on recent research from NASA Goddard (Capellas Coderque, Balmaceda and Nieves-Chinchilla, 2026, and the 2020 study it extends): the growth rate of every way a twisted rope can buckle, worked out from the rope\'s own magnetic structure. Our solver reproduces the published equations exactly and a classic threshold from 1962.',
          'The answer for the CMEs we have fitted so far: the buckling grows too slowly in the solar wind to matter before Earth (at most about one e-folding against the 4–5 it needs). The forecast flags any ensemble member where that stops being true.',
          'The Flux Rope Simulator has a new Kink stability panel: turn the twist and field up and watch the rope cross into the regime where its predicted orientation can no longer be trusted.',
          'It is a check, not a change: the forecast fans and probabilities are exactly what they were. The rope density it assumes is recalled from the literature and the panel says so.',
          'The live Compounding Watch carries it too: for every CME in flight, how far the kink can grow, re-weighted as real solar-wind data arrives. We checked it against all 30 forecasts our daily ledger has locked: none came close to the line, so it confirms those forecasts rather than changing them.',
      ],
      links: [{ href: 'flux-rope.html' }, { href: 'flux-rope-live.html' }] },
    { id: 'earthview-3d-terrain', date: '2026-12-11', pr: null,
      title: 'EarthView: real 3D mountains when you zoom in, and one click to analyse the place in Climalytix', kind: 'simulation',
      section: 'earth-orbit', icon: 'earth',
      summary: 'Zoom in on EarthView and the ground now rises: mountain ranges stand up from the globe and break the horizon, built from real elevation measured from space (SRTM radar on land). '
             + 'Once the view is a region, a link opens Climalytix at the same place, and Climalytix can send you back to the globe.',
      highlights: [
          'Heights are real metres. Up close every point of the 3D surface uses the same 30 m-class elevation tiles Climalytix uses for its terrain, shadows and slope winds, so the two pages now agree about the ground.',
          'Mountains are stretched upward so they can be seen, and the page says by how much. The stretch shrinks as you get closer and never makes a peak taller than the camera is high: near the ground the mountains are within 2× of their true height.',
          'Fixed: the old experimental 3D terrain read the global height map with sea level in the wrong place, so every place lower than about 3,200 m (Denver, the Great Plains, the foothills of the Alps) was drawn completely flat.',
          'Faster: both pages now share one elevation-tile cache and decode tiles in the background instead of on the page, so a place you open in one is already loaded in the other.',
          'The mountains are lit by the real Sun on their own slopes, and ridges cast shadows across the valleys beside them. This uses the same shadow calculation as Climalytix, including the curve of the Earth. Sunward slopes brighten, lee slopes and the ground in a ridge\'s shadow darken, and the shadows move as the Sun does. The light follows the true slope; only the height is stretched.',
          'The whole globe\'s built-in relief is new: SRTM15+, the global elevation model from Scripps that also underlies the GEBCO ocean maps, at twice the old map\'s detail (about 9 km a point instead of 20) and in true metres instead of 25 m steps. The old map drew flat deserts and plains as stacks of terraces under a low Sun; the new one shades the actual ground. It is also what the 3D mountains stand on before the detailed tiles arrive.',
          'Up close the mountains now carry modelled drainage: the channels water would follow downhill, worked out from the same elevation with the flow model the Mars page uses for its ancient river valleys. They are drawn as water, catch the Sun\'s glint, and grow wider downstream. This is where the ground sends water, not a map of rivers: it knows nothing of rainfall, dams or canals, and the readout says so and gives the smallest area a channel drains.',
          'Up close the heights now come from Copernicus GLO-30, the European Space Agency\'s 30 m elevation model from the TanDEM-X radar satellites, read straight from its public files. Where it matters most is where the old tiles were weakest: at Mount Vinson in Antarctica they were 1.7 km too low across a whole tile, and they were coarse or offset over Greenland and the Arctic. Over the open sea, where GLO-30 has no file, the previous tiles fill in, and the readout says which source drew what.',
          'The 3D ground now reaches the horizon. It used to be a single patch under the camera, about 25 km across near the ground, so the mountains you saw on the horizon from low down were the smooth globe. It is now a set of nested rings: fine right under you (from the lowest camera height, 100 to 350 m a cell depending on your screen, and never finer than GLO-30\'s own 30 m spacing), each ring twice as coarse as the one inside it, out to the horizon. Ranges hundreds of kilometres away now break the skyline, and the readout says how fine the nearest ring is and how far the rings reach.',
          'The light on the ground is now finer than the mesh it is drawn on: each ring\'s slope is read at twice its mesh detail, the elevation tiles\' own resolution, and shaded pixel by pixel. Ridges and gullies smaller than a mesh cell, which used to blur into smooth slopes, now catch the Sun. The shape of the ground and its cast shadows are still drawn at mesh resolution, and the readout gives both numbers.',
          'The rings join without cracks: each ring blends into the next one\'s surface at its edge. Water and shadows cross from ring to ring, so a river keeps its full size where it enters a finer ring, and a long evening shadow from a distant ridge reaches the ground under you.',
          'If the elevation service is down, nothing is invented: the globe keeps its coarse built-in relief and the readout says the detailed elevation is still loading.',
          'It is on by default on computers with a graphics card. Phones and software graphics keep the flat globe for now (add ?terrain3d=1 to try it).',
      ],
      links: [{ href: 'earth.html?at=46.55,8.0,250', label: 'EarthView: the Bernese Alps in 3D' }, { href: 'climalytix.html?lat=46.55&lon=8&name=Bernese%20Alps', label: 'Climalytix: the same place' }] },
    { id: 'exoplanet-star-drawn', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: each star now looks like itself', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'The star on the stage is drawn from the same model as its card: its edge darkens and reddens for its temperature, it turns at its own spin, and it carries spots in proportion to how active it is.',
      highlights: [
        'A red dwarf is darker and redder toward its edge than the Sun; a hot A star is white and unspotted.',
        'Scrub back through a planet\'s history and its young star spins faster and shows more spots. The spot pattern itself is invented, and the page says so.',
      ],
      links: [{ href: 'exoplanet.html' }],
    },
    { id: 'exoplanet-swap-star', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: put a different star at the centre of any planet\'s system', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'Swap a planet\'s star for one of seven real stars, from a hot A star to a tiny red dwarf, and see what the planet becomes.',
      highlights: [
        'Keep the sunlight and the planet moves so it gets exactly the light it had; what still changes is the colour of that light, the tides, the year and the star\'s X-rays.',
        'Keep the orbit and the planet stays put while the light changes — Earth around TRAPPIST-1 gets a thousandth of its sunlight.',
      ],
      links: [{ href: 'exoplanet.html' }],
    },
    { id: 'exoplanet-star-card', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: meet the planet\'s star, side by side with the Sun', kind: 'layer',
      section: 'deep-space', icon: 'planet',
      summary: 'A new panel describes each planet\'s star — its class, gravity, age, how fast it spins and how active that makes it — next to the Sun, worked out by the same rules.',
      highlights: [
        'Spin comes from how stars slow down as they age, and X-ray activity from that spin; run on the Sun, the rules give its real 26-day spin and X-ray output.',
        'Stars too small or too large for those rules, like TRAPPIST-1 and Proxima Centauri, are shown without a spin and say why, rather than given a guess.',
      ],
      links: [{ href: 'exoplanet.html' }],
    },
    { id: 'exoplanet-mdwarf-xuv', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: red dwarfs stay at their most active for longer', kind: 'fix',
      section: 'deep-space', icon: 'planet',
      summary: 'A red dwarf now keeps its strongest X-ray and extreme-ultraviolet output for about a billion years at a third of the Sun\'s mass, and four and a half billion at a tenth, read off the published curve in Johnstone et al. 2021. Sun-like stars are unchanged.',
      highlights: [
        'The old rule cut that phase to a few hundred million years, so planets around red dwarfs were losing their water to space too slowly. This fixes the problem the last check of the simulator\'s numbers found.',
        'The values come from the paper\'s own figure for a star of typical spin, measured from the image; stars born spinning slower or faster can differ by up to about four times, and the simulator does not yet let you choose.',
      ],
      links: [{ href: 'exoplanet.html' }],
    },
    { id: 'exoplanet-ledger-pass-2', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: 16 more of its numbers checked against published sources', kind: 'fix',
      section: 'deep-space', icon: 'planet',
      summary: 'A second pass through the simulator\'s list of numbers written from memory: 25 of 42 are now checked, two values were corrected, and two problems are recorded for fixing.',
      highlights: [
        'Confirmed in quoted sources: how long gas disks last (~3 Myr), when Earth-like planets finish growing, how long magma oceans last, a rocky planet\'s radius from its mass, the star\'s mass–radius and lifetime laws, the tidal-locking and orbit-rounding formulas, the "cosmic shoreline", the snow line, the planet-forming disk\'s density, when a planet clears a gap, how much air a giant impact blows off, and the rock densities behind the landscape.',
        'Corrected: Mars\'s mean temperature in the calibration is now NASA\'s 208 K (it was 210 K), and the rock-melting temperature is now labelled as mantle rock, which is what 1400 K is, rather than basalt.',
        'Found, not yet fixed: the model has smaller red dwarfs leaving their most active X-ray phase too early, so their planets\' early water loss is probably underestimated. And the way the page spreads heat from day to night is its own rule, not the published one it cited; the citation now says so.',
        'Still unchecked because the papers can\'t be reached from here: the mass–radius exponents, the disk-migration rate, the star\'s limb darkening and the colour-matching fit.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-dynamics-drawn', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: watch a planet drift in through its disk, and see where impactors came from', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'The system view now draws a planet\'s orbit as it was at each moment of its history, the track it drifted along while the gas disk lasted, and the path of each big impactor.',
      highlights: [
        'Scrub into the gas-disk era and the planet sits where it was then: a gold dashed ring marks where it formed, a blue one the snow line, and a gold spiral the drift so far. The spiral\'s distances are the model\'s; its few turns are only a picture of a track that really ran for thousands of orbits.',
        'At a giant or late impact, the impactor\'s final approach is drawn beside the planet: the curved path that arrives at the impact\'s speed and angle. Its direction in space is illustrative, and the readout says so.',
        'After the disk is gone the orbit keeps changing where the tides round it off, and the planet follows that ellipse.',
        'When the planet\'s track reaches far beyond today\'s orbit, as for TRAPPIST-1\'s planets, the view zooms out once to show all of it. Any drag still moves the camera freely.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-formation-migration', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: how a planet was built — giant impacts with real numbers, and the drift that brought it to its orbit', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'The opening act of a planet\'s history now has physics: how fast its building blocks collided, how much each impact melted, where the planet formed, and the water that left it with.',
      highlights: [
        'Each giant impact now has a speed, an energy and an angle. Earth\'s arrive at about 9 km/s with roughly 10³¹ joules, enough to melt up to four-fifths of the mantle into a magma ocean over a thousand kilometres deep. The readout shows the latest one while you scrub.',
        'Planets drift inward through the gas disk while it lasts, and the model works out where each one started so that it always ends on its catalogued orbit. Earth barely moved; TRAPPIST-1\'s planets started far beyond their star\'s snow line, so they were built from icy, water-rich material. These starting distances are likely too far out, and the page labels them as modelled.',
        'How much water a planet was built with is now an output, and a wide range: rock from beyond the snow line is wet, and one impactor from out there can bring dozens of oceans to a dry planet. A new starting condition, "what its impacts delivered", runs the history from that water.',
        'Neighbouring planets whose orbits are in step, like TRAPPIST-1\'s 3:2 pairs, are noted as likely caught in step while they migrated. That is a reading of today\'s orbits, not a simulation, and the page says so. Migration can be switched off in Starting conditions.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-late-impacts', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: late impacts — asteroids keep hitting after the surface forms, and the big ones boil the oceans', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'A planet\'s history now includes its bombardment: thousands of basin-sized impacts, most in the first billion years, drawn on the time line and on the globe.',
      highlights: [
        'How many and how big come from the Moon\'s crater record (the same one the Moon page uses), scaled to each planet\'s size, gravity and orbital speed. Each impact\'s crater uses the same physics as the Chicxulub page, so on Earth the craters match it exactly.',
        'The largest impacts boil the whole ocean. Earth\'s history shows several in its first 300 million years, each raining back out within a few thousand years. Above the runaway-greenhouse limit the water stays in the air.',
        'Craters appear on the globe and fade over time. Early on, the giant basins hold so much water that much more land shows; by today they are gone.',
        'A new "Large impacts" row on the chart marks every basin-sized impact, with ocean-boiling ones in red. The readout names the latest impact at any moment. In Starting conditions you can turn impacts off or roll another bombardment.',
        'Assumed and said on the page: another star\'s asteroids are unknown, so the Solar System\'s bombardment is applied. Not modelled yet: the water and carbon dioxide impactors bring or blow away.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-tidal-orbits', date: '2026-12-11', pr: null,
      title: 'Exoplanet Simulator: eccentric orbits now round off over time, and close-in planets are heated by tides', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'A planet\'s orbit is no longer frozen at today\'s shape: the star\'s tides round it off, and the energy they take out heats the planet from inside.',
      highlights: [
        'Running a planet\'s history now evolves its orbit: an eccentric orbit was more stretched in the past and rounds off on a timescale set by tides, keeping the same orbital angular momentum. The starlight the planet received through time follows the orbit\'s shape.',
        'Close-in planets are heated by the tides once they keep one face to their star. TRAPPIST-1 b gets about 127 W per square metre from this, far more than Earth\'s internal heat, and the climate warms with it. The readout shows the eccentricity, the orbit, and the tidal heat.',
        'When a planet\'s orbit could not have stayed this eccentric on its own (its past orbit would have been wildly stretched), the page says something must keep pumping it, likely its neighbours, and holds the eccentricity instead of inventing a past.',
        'Earth\'s orbit is unchanged by this, as it should be. Not modelled yet: the planet\'s spin slowing down, and the neighbours that pump eccentricity.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'earthview-clouds-cloud-base', date: '2026-12-11', pr: 1102,
      title: 'EarthView: clouds stand on their real cloud base, and rain falls out of them', kind: 'layer',
      section: 'earth-orbit', icon: 'earth',
      summary: 'EarthView used to draw every low cloud at the same fixed height. Each cloud now starts where the air at that spot would form one, worked out from the temperature and humidity at the ground, '
             + 'and rain or snow hangs from its base. In dry air the rain dries up before it reaches the ground, as virga.',
      highlights: [
        'Where a weather satellite measured a cloud top lower than the air suggests, the satellite wins and the cloud is drawn beneath it.',
        'The mid and high cloud layers move to the height the satellite measured, and stay at their usual heights where it measured nothing.',
        'Rain falls through drier air at the ground and evaporates faster in it; how far it falls comes from drop physics, checked against a step-by-step calculation of the same physics.',
        'Seen from beneath, a thick cloud deck is darker than a thin wisp. Phones and computers without 3-D clouds get the same cloud bases and rain on their simpler flat cloud layers.',
        'Fixed along the way: the clouds\' depth effect slid sideways as you turned the globe, on every page that draws these cloud layers.',
      ],
      links: [{ href: 'earth.html', label: 'EarthView' }] },
    { id: 'exoplanet-xuv-escape', date: '2026-12-10', pr: null,
      title: 'Exoplanet Simulator: water now escapes at the rate the star\'s X-ray and ultraviolet light allows', kind: 'fix',
      section: 'deep-space', icon: 'planet',
      summary: 'The water-escape rate found wrong last time is rebuilt on the physics it should follow, and Earth\'s far future changes with it.',
      highlights: [
        'Each star now has an X-ray and extreme-ultraviolet history: very active while young (about a thousandth of its light for the Sun\'s first ~60 million years, for billions of years around a red dwarf), then fading. The Sun\'s curve passes through today\'s measured value and the published fit of how it faded.',
        'Water is driven off at the standard energy-limited rate set by that light, not by the star\'s total brightness. For today\'s Sun that is under a metre of ocean per million years, about 35 times slower than before.',
        'What changes: when Earth\'s oceans boil in about 420 million years they now stay in the air as a hot steam atmosphere for billions of years; about 70 % is still there 2 billion years from now. A planet with little water, or around a red dwarf, still dries out and becomes a carbon-dioxide hothouse.',
        'Not modelled, and said on the page: the oxygen the escaping hydrogen leaves behind.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-co2-moles', date: '2026-12-10', pr: null,
      title: 'Exoplanet Simulator: volcanic CO₂ now counted in moles, and a known flaw in the water-escape rate', kind: 'fix',
      section: 'deep-space', icon: 'planet',
      summary: 'Checking the next coefficients against their sources found one wrong number, now fixed, and one that does not hold, now marked as such.',
      highlights: [
        'Fixed: how much pressure the volcanoes\' CO₂ adds. The model now counts it in moles at the published global rate (6×10¹² mol a year) and turns that into pressure exactly. The old constant was right while CO₂ is rare but too slow once CO₂ fills the air, so Earth\'s far-future hothouse now reaches 787 K under 49 bar of CO₂ at +2 billion years (it was 740 K under 32 bar).',
        'Found: the rate at which water escapes to space during the boiling phase is about 35 times faster than the standard energy-limited escape law gives for today\'s Sun, and it follows the wrong kind of starlight. It is flagged as unverified and is next on the list to rebuild; the roughly 90-million-year steam phase depends on it.',
        'Searched without finding a quoted source: how fast volcanoes wind down over billions of years, how long a young star takes to settle, and how a star\'s lifetime scales with its mass. They stay marked as written from memory.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-sources-checked', date: '2026-12-09', pr: null,
      title: 'Exoplanet Simulator: the first coefficients checked against their sources', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'Six of the simulator\'s 31 numbers that were written from memory have now been checked against published sources, and the page\'s automated tests now run on every change.',
      highlights: [
        'Confirmed: the 282 W m⁻² steam limit, the CO₂ warming law (5.35 ln C/C₀), the faint young Sun\'s brightening law, the weathering law\'s two exponents, and the habitable-zone edges for a Sun-like star, which match the published values to the second decimal.',
        'The steam surface temperature turned out to be a range: one source puts it near 1400 K, the other near 1600 K. The readout now says so instead of quoting a single number.',
        'Still unchecked, and labelled that way: how the habitable zone shifts for cooler and hotter stars, the escape rate, and 25 other numbers. A list of all of them is kept with the code, and a test fails if that list and the code ever disagree.',
        'The page\'s 12 browser tests now run automatically on every change; until today they ran only by hand.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-steam', date: '2026-12-09', pr: null,
      title: 'Exoplanet Simulator: oceans boil into a steam atmosphere, and you set how a planet starts', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'When a brightening star pushes a planet past the runaway greenhouse, its oceans now boil into a thick steam atmosphere near 1500 K before escaping, and the air\'s pressure follows what is in it.',
      highlights: [
        'Earth\'s future in this model: about 400 million years from now the oceans become some 230 bar of steam, the surface sits near 1500 K for about 90 million years while the water escapes, and then the dry hothouse takes over.',
        'The steam phase is shaded on the history chart, and the readout shows the air\'s total pressure, how much of it is steam and CO₂, and how much heat it carries toward the poles compared with today.',
        'The air\'s pressure now follows its CO₂ and steam, and a thicker air evens out the planet\'s temperatures. Earth today is unchanged.',
        'New "Starting conditions" controls: start with a set amount of water, choose the background gas pressure, or start the planet frozen over.',
        'The steam model\'s numbers (the 282 W m⁻² limit, the 1500 K window) were written from memory and marked unverified; both were checked the same day (see the next entry).',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'earthview-rain-odds', date: '2026-12-09', pr: null,
      title: 'Rain odds for the next month: daily for ten days, then weekly', kind: 'layer',
      section: 'earth-orbit', icon: 'earth',
      summary: 'EarthView and Climalytix now show the chance of rain where you are: a daily outlook for the next ten days and weekly odds of a wetter, normal or drier week out to four weeks. '
             + 'Every number is calibrated against real rain gauges and says how often it has been right.',
      highlights: [
        'Daily forecasts stop at day 10 because past that, on our measurements, they are no better than the usual weather for the time of year.',
        'Weeks three and four show their three odds but no headline: on our measurements they are not reliable enough to call.',
        'A strip under EarthView\'s time slider shows each day\'s odds; tap a day and the clouds, wind and Sun move to it.',
        'A new Rain odds layer on the globe colours over eleven thousand rain gauges by whether that week looks wetter or drier than usual.',
      ],
      links: [{ href: 'earth.html', label: 'EarthView' }, { href: 'climalytix.html', label: 'Climalytix' }] },
    { id: 'exoplanet-hothouse', date: '2026-12-08', pr: null,
      title: 'Exoplanet Simulator: when the oceans are gone, the planet turns into Venus', kind: 'improvement',
      section: 'deep-space', icon: 'planet',
      summary: 'Far in a planet\'s future its brightening star boils the oceans away. The simulator used to stop there; now, with no rain left to remove volcanic carbon dioxide, the planet heats toward Venus.',
      highlights: [
        'Earth\'s own future, as this model sees it: the oceans are gone about 400 million years from now, and 2 billion years from now the air holds about 34 times Earth\'s whole atmosphere in carbon dioxide, with the surface near 746 K (470 °C).',
        'The carbon dioxide builds up at the same rate the model already uses under a frozen "snowball" planet, through the same greenhouse law fitted to Earth and Venus. It stops at Venus\'s 92 bar, where that law ends.',
        'While oceans are still boiling away, the temperature shown is marked as a lower bound: this climate model has no steam atmosphere, and the readout says so.',
        'The real path is probably faster: hot rock releasing its stored carbon, and the heat-spreading of a thick atmosphere, are not modelled. The readout says this too.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'exoplanet-history-worker', date: '2026-12-07', pr: null,
      title: 'Exoplanet Simulator: a planet\'s history grows in the background', kind: 'fix',
      section: 'deep-space', icon: 'planet',
      summary: 'Growing a planet\'s history (thousands of climate solves and billions of years of plate motion) now runs in a background thread, '
             + 'and so does working out each moment\'s climate and surface as you scrub or play through time, so the 3D planet keeps turning smoothly while it works.',
      highlights: [
          'Measured on a test machine without a graphics card: the page held about 60 frames a second while the history grew, against about 20 before, with no stall longer than 33 ms (before: 350 ms). The history itself took 9.2 s instead of 11.1 s.',
          'Everything the 3D view needs at each moment of the history is now worked out in the background thread too: the climate at that age, the surface (where the plates stood then, under that moment\'s water) and the maps drawn onto the globe. While the history plays, the test machine now draws a smooth 60 frames a second, with no frame longer than 33 ms. When the page does all of this itself, frames take up to 133 ms.',
          'Changing the planet while its history is still growing now stops that run. Before, the old run could finish later and show a history for a planet that was no longer on screen.',
          'Where a browser cannot run the background thread, the page grows the history itself, as it did before, and says which way it was done.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'earthview-taps-respond', date: '2026-12-07', pr: null,
      title: 'EarthView answers taps faster on slow devices, and the cookie notice no longer hides the phone toolbar', kind: 'fix',
      section: 'earth-orbit', icon: 'earth',
      summary: 'On a slow computer or phone EarthView spent nearly all its time drawing the globe, so a tap on a panel could wait a second or two before anything happened. '
             + 'The globe now leaves a gap between frames when it is slow and steps aside the moment you press a panel.',
      highlights: [
        'The location card and the Storm Watch buttons are also ready earlier, before the rest of the page finishes setting up.',
        'Measured on a test computer slowed six times: a panel click now responds in about 0.85 seconds instead of about 1.6, and the location card appears two seconds sooner. On a fast graphics card nothing changes.',
        'On phones the cookie notice used to sit on top of the bottom toolbar on a first visit; it now sits just above it.',
      ],
      links: [{ href: 'earth.html', label: 'EarthView' }] },
    { id: 'exoplanet-history', date: '2026-12-06', pr: null,
      title: 'Exoplanet Simulator: watch a planet live its whole life', kind: 'layer',
      section: 'deep-space', icon: 'planet',
      summary: 'A new "Through time" panel grows any planet\'s history, from the disk of gas and dust its star was born in to a billion years past today, '
             + 'and lets you scrub or play through it in 3D: the star brightening, the plates drifting, the oceans filling and the climate holding steady (or not).',
      highlights: [
          'It opens on the disk: dust and gas circling the young star, a planet assembling from it, giant impacts flashing, and a molten surface that freezes once the last impact is over.',
          'The star changes as it ages. Young stars are far brighter while they contract, and the Sun started about 30 % fainter than today. A red dwarf like TRAPPIST-1 spends its first billion years so bright that a planet in its habitable zone today can boil off several oceans first; the page shows that loss, and the water coming back out of the rock afterwards.',
          'Plates drift through time: ridges open new ocean floor, trenches swallow old floor, continents collide and raise mountain ranges that slowly wear down, and the plate boundaries are redrawn every 150–300 million years. Continents grow at volcanic arcs.',
          'A carbon-dioxide thermostat keeps the climate in range: when the star is faint, CO₂ builds up; as it brightens, rain and rock pull CO₂ out of the air. Earth\'s history comes out at about 288 K and close to pre-industrial CO₂ today, with far more CO₂ early on, which is how it got past the faint young Sun.',
          'Five small charts on one time axis show the starlight, temperature, CO₂, water and continents, with a list of key moments you can jump to. The past is labelled a reconstruction and anything after today a projection.',
          'The disk, the impacts and the magma ocean are a sketch of planet-formation results, and the other coefficients were written from memory and are marked unverified. The history lands on today\'s star, water and continent area, but its plates have moved for billions of years, so its coastlines are its own.',
      ],
      links: [{ href: 'exoplanet.html', label: 'Exoplanet Simulator' }] },
    { id: 'earthview-card-sooner', date: '2026-12-06', pr: null,
      title: 'EarthView: the location card appears seconds sooner, and Storm Watch is never buried', kind: 'fix',
      section: 'earth-orbit', icon: 'earth',
      summary: 'EarthView\'s location card used to wait until every image on the page had finished loading, which on a slow connection or phone could be 20 seconds or more. It now starts as soon as the globe is up. '
             + 'Visitors who had once dragged the Storm Watch panel could find it hidden under the card for good; a panel left mostly covered is now moved back beside the card.',
      highlights: [
          'Measured before the change: the card showed after 18 to 28 seconds in a test browser. It now shows when the page\'s own code is ready, without waiting for the satellite images still downloading.',
          'We also measured how accurate a month-long rain forecast can be, against real rain gauges: useful daily for about ten days, weekly odds with a small edge out to four weeks. That work comes next.',
      ],
      links: [{ href: 'earth.html', label: 'EarthView' }] },
    { id: 'exoplanet-geology', date: '2026-11-30', pr: null,
      title: 'Exoplanet Simulator: continents, oceans and rivers that follow from rules', kind: 'simulation',
      section: 'deep-space', icon: 'planet',
      summary: 'No exoplanet\'s surface has ever been seen, so the simulator now grows one: plates, mountain ranges, volcanoes, ocean basins and rivers that come out of simple versions of the processes that shape real planets, '
             + 'started from a random seed you can re-roll. A new Geography panel shows the numbers behind the picture.',
      highlights: [
          'Plates move, and where they meet the page decides what happens from their actual motion: mountain ranges where continents collide, volcanic arcs and deep trenches where one plate sinks under another, ridges where they part.',
          'Heights come from floating crust: thick, light continental crust stands kilometres above thin ocean floor, and the ocean floor deepens as it ages away from its ridge. That is why a plate planet\'s heights fall into two groups, as Earth\'s do; a planet with one rigid shell, like Mars or Venus, does not.',
          'Volcanoes grow until rock can bear no more, and that limit falls with gravity: about 10 km on Earth and 26 km on Mars, which is why Mars can carry Olympus Mons. On a moving plate a volcano hotspot leaves a chain of older and older volcanoes, like Hawaii.',
          'You set how much water the planet has. The oceans fill until they hold exactly that much, so the coastlines move as you change it. With Earth\'s amount of water an Earth-like planet comes out about 70 % ocean.',
          'Where the climate lets rain fall as liquid, rivers run downhill, cut valleys and carry every bit of eroded rock out to sea. Mountains are colder than lowlands, so high ground can carry snow.',
          'The seed and the fine texture are invented, and the page says so. Whether a given planet has moving plates at all is an open question, so the default is labelled an assumption you can change.',
          'You choose the world: pick a world type (Earth-like, supercontinent, archipelago, ocean world, desert world, Mars-like, Venus-like), type or roll a seed, and set the number of plates and volcano hotspots. The link carries the seed and world type, so anyone who opens it grows the same planet.',
      ],
      links: [{ href: 'exoplanet.html?planet=Earth', label: 'Exoplanet Simulator: a re-grown Earth' }, { href: 'exoplanet.html?planet=Mars', label: 'Exoplanet Simulator: Mars, one rigid shell' }] },
    { id: 'exoplanet-simulator', date: '2026-11-30', pr: null,
      title: 'Exoplanet Simulator: what might a real exoplanet be like?', kind: 'simulation',
      section: 'deep-space', icon: 'planet',
      summary: 'Pick any of 4,563 confirmed exoplanets and see it in 3D beside its star: how much starlight it gets, whether it sits in the habitable zone, whether tides have locked one face to its star, '
             + 'whether its gravity can hold air, and a map of where its surface would be frozen, temperate, dry or molten.',
      highlights: [
          'The star, the orbit and the planet\'s mass or radius come from the Open Exoplanet Catalogue. Nobody has measured the atmosphere of a small exoplanet, so the page assumes one, says so, and lets you change it.',
          'The greenhouse is calibrated on Venus, Earth and Mars: each of those atmospheres reproduces its own planet\'s temperature exactly. Putting Earth\'s on TRAPPIST-1 e is a what-if, not a prediction.',
          'Every number carries a badge: measured, minimum, derived, modelled, assumed, or what-if.',
          'A hot world glows on the same exposure as the starlight it reflects, so a lava planet\'s day side glows only as brightly as Planck\'s law allows.',
          'Close-up, the planet\'s star hangs in its sky at its true angular size. TRAPPIST-1 looks about four times as wide from planet e as the Sun does from Earth.',
          'A climate model with heat transport and ice: tuned only on Earth\'s average temperature and its equator-to-pole difference, it puts Earth\'s ice edge at 70° on its own. Tidally locked worlds come out as "eyeballs", open water under the star and ice on the night side.',
          'Some planets can hold two climates under the same starlight, warm or frozen solid. The page shows both, and you can switch the globe between them (TRAPPIST-1 f is one).',
          'The whole planetary system is drawn, and you can click any other planet of the star to open it.',
          'A transit chart: the dip in starlight as the planet crosses its star, how long the crossing takes, whether it can be seen from Earth at all, and how deep the eclipse is when the planet goes behind the star.',
      ],
      links: [{ href: 'exoplanet.html' }, { href: 'exoplanet.html?planet=55%20Cancri%20e', label: 'Exoplanet Simulator: 55 Cancri e, a lava world' }] },
    { id: 'storm-watch-page', date: '2026-11-30', pr: null,
      title: 'Storm Watch gets its own page, and the EarthView panel is readable again by day', kind: 'simulation',
      section: 'earth-orbit', icon: 'storm',
      summary: 'Every active hurricane, typhoon and cyclone on Earth now has a full page: ranked by wind, on a map that zooms to the storms, '
             + 'with each storm\'s projected 5-day track, a scrubber, and a table of which ocean basins the feeds can currently see.',
      highlights: [
          'The Storm Watch panel on EarthView was unreadable in the daytime light theme: storm names were drawn in pale peach on white. Every colour on its cards now has a light-theme version.',
          'The page and the panel read the same feed and print the same sentences. A dead feed is never shown as a quiet ocean, and a basin whose feed is down reads "unknown", never zero.',
          'Select a storm for its details and a table of projected positions with valid times. The projection follows the storm\'s current motion; it is not NHC\'s or JTWC\'s official forecast, and the page links to theirs.',
          'The panel on EarthView now lists every active storm. It used to stop at five, even when its header counted more.',
          'On phones the Storm Watch panel, and every button in the bottom bar, now work about two seconds into a visit instead of ten.',
          'The phone sheet now sits on top of the bottom bar instead of sliding behind it, so the last storms in the list can be reached.',
          'The panel on EarthView has a new ⤢ button that opens the full page, and the page links each storm back to the globe.',
      ],
      links: [{ href: 'storm-watch.html', label: 'Storm Watch' }, { href: 'earth.html', label: 'EarthView' }] },
    { id: 'sea-floor-globe-zoom', date: '2026-11-30', pr: null,
      title: 'Sea Floor: zoom straight down to the sea floor from space', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'The sea-floor globe now zooms toward whatever is under your cursor, smoothly, from the whole planet down to 25 km above the waves, '
             + 'and finer depth data fades in as you come down instead of the view stopping at 1,400 km.',
      highlights: [
          'Scroll over a trench, a seamount or a ridge and the camera closes in on that spot; each notch eases in over a few frames.',
          'Below 1,500 km a finer grid of the same data a dive uses fades in over the 25 km overview, down to a few hundred metres up close; hovering says which grid you are reading.',
          'The 30× relief eases toward true scale as you come down, so the sea floor never towers over the camera, and the page prints the exaggeration in use at every height.',
          'Dragging turns the globe exactly as before.',
      ],
      links: [{ href: 'sea-floor.html', label: 'Sea Floor: the globe' }] },
    { id: 'sea-floor-survey-plan', date: '2026-11-30', pr: null,
      title: 'Sea Floor: how long would it take to map the rest?', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'A survey simulator now works out how many ship-years it would take to map the sea floor nobody has measured. '
             + 'It uses the swath widths real ships actually achieved rather than a sonar\'s rated maximum, and every assumption is a slider.',
      highlights: [
          'With the default assumptions the deep ocean (below 200 m) needs about 1,550 ship-years; with no overlap, no transit and surveying all year, about 610. The often-quoted figure of about 350 is shown beside ours for comparison, not fitted to it.',
          'The page says where its answer is weakest: 80 % of that ship time falls in shallower water than any of the cruises sailed, where the swath width is held rather than measured.',
          'Add research ships and robot boats and watch the measured share grow year by year, then paint the plan onto the globe for any year.',
          'A priority map shows where a ship would most improve on the satellite estimate: deep, unmeasured, and where the gravity data is noisiest.',
          'Click twice on the globe to draw a survey line and see how many days it takes and how much never-measured sea floor it would cover.',
      ],
      links: [{ href: 'sea-floor.html?site=izu-bonin', label: 'Sea Floor: the plan to measure the rest' }] },
    { id: 'sea-floor-ship-instrument', date: '2026-11-30', pr: null,
      title: 'Sea Floor: real survey ships, replayed beam by beam', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'Twelve sites now carry a real research cruise from NOAA\'s multibeam archive: 58.5 million soundings that you can replay as the ship maps the sea floor swath by swath. '
             + 'Each cruise is the one the modern global grid itself credits for that sea floor, and every file was checked against the processing software\'s own summary before it was used.',
      highlights: [
          'Press Replay to watch the cruise sail its track and paint the cells its sonar reached, with the depth under the ship and the swath width live.',
          'One real ping is drawn with its beams, and with the rays bent through the site\'s own temperature cast. It also shows where the echoes would land if the sound-speed profile were ignored, which is tens of metres off at the outer beams.',
          'The ship and the grid are compared cell by cell. Where the grid is built from this cruise they agree to a metre or two. Where the grid marks cells as never measured but the ship did map them, they still agree on average but scatter more.',
          'A textbook model of how wide a sonar can see was tested on 8 cruises and does not predict them; the operator\'s settings decide. The page says so.',
      ],
      links: [{ href: 'sea-floor.html?site=izu-bonin', label: 'Sea Floor: the ship instrument' }] },
    { id: 'sea-floor-from-space', date: '2026-11-30', pr: null,
      title: 'Sea Floor: measuring the ocean floor from space, and scoring it honestly', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'Most of the sea floor has never been reached by a ship, so its depth comes from satellites that measure the shape of the sea surface. '
             + 'The page now does that itself from the satellite gravity map, then checks the result against ship soundings it was never shown.',
      highlights: [
          'For each of 27 sites you see three maps side by side: the gravity the satellites measured, the depth we predict from it, and where ships actually measured.',
          'The test is strict: each one-degree block of ship-measured sea floor is hidden and predicted by a model that never saw it. Across 75,560 hidden cells the typical error is 525 m, against 747 m from the ship soundings alone.',
          'Continuing the gravity back down to the sea floor helps for small seamounts, but in these trench-sized windows it comes out level with not doing it. The page says so.',
          'In the Argentine Basin gravity adds nothing, because thick sediment buries the relief.',
          'A new slider asks whether a seamount of a given height, width and depth would show up in the satellite data at all.',
      ],
      links: [{ href: 'sea-floor.html?site=ne-pacific', label: 'Sea Floor: measuring from space' }] },
    { id: 'sea-floor-measured', date: '2026-11-29', pr: null,
      title: 'Sea Floor: how much of the ocean floor has anyone actually measured?', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'The globe and every dive now use SRTM15+ V2.7, the 15-arc-second grid GEBCO is built on, instead of the 2008 ETOPO1 grid. '
             + 'Every cell of it says whether a ship measured that depth or a satellite predicted it, and the page now adds that up.',
      highlights: [
          '13.2 % of the ocean floor has had its depth fixed by a ship or a survey when counted in 460 m cells. The rest is predicted from the shape of the sea surface measured by satellites.',
          'The same soundings count as 32 % in 1.9 km cells and 65 % in 9 km cells, because a coarse cell counts as measured if any sounding touched it. The page shows all three.',
          'The deep trenches are the best-surveyed sea floor (28 % below 6 km); the shelves are the least (7 %), and the Southern and Arctic oceans lag at about 6–7 %.',
          'A new globe layer colours the ocean by what measured it: multibeam, single-beam tracks, charts and other surveys.',
          'Dives anywhere read the finer grid and say what share of the window a ship measured. If the new archive cannot be reached, a dive uses the old grid and says so.',
          'The 28 named sites still use the old grid for now; a table compares their deepest points (Mariana: 10,822 m before, 11,058 m now).',
      ],
      links: [{ href: 'sea-floor.html', label: 'Sea Floor' }] },
    { id: 'sea-floor-sediment', date: '2026-11-25', pr: null,
      title: 'Sea Floor: the weight of the sediment taken off the plate', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'Sediment lying on a plate weighs it down, and a thick pile near a margin can look like bending. The page now removes that weight before fitting the two-thickness plate, '
             + 'as the published trench studies do.',
      highlights: [
          'Sediment thickness comes from GlobSed (Straume and others, 2019). The copy used is unofficial, so the page checks it against the sea-floor age map: the sediment thins toward young sea floor, as it should.',
          'The weight is taken off with the densities in Zhang and others\' table, so each metre of sediment deepens the sea floor by 0.57 m.',
          'Fewer sections now pin down both thicknesses (16 of 72 instead of 19). Only Philippine and Izu–Bonin are quoted; Japan and Middle America drop out.',
          'Where a section is pinned down, Zhang and others\' numbers fall inside ours more often for every quantity. All three agree at 7 of 15 sections, up from 5 of 19.',
          'Each section shows how much sediment it carries. If the sediment map cannot be loaded, the page says the sediment was not removed.',
      ],
      links: [{ href: 'sea-floor.html?site=philippine', label: 'Sea Floor: Philippine Trench' }] },
    { id: 'sea-floor-age', date: '2026-11-25', pr: null,
      title: 'Sea Floor: the age of the sea floor, and the plate before it bends', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'The page now knows how old the sea floor under each trench is. As the published studies do, it removes the deepening that comes with age before fitting the two-thickness plate, '
             + 'and that is what lets the stiffer plate further from the trench show up.',
      highlights: [
          'Sea-floor ages come from the map of Seton and others (2020). Where it overlaps Garcia and others\' table, the ages agree to within about 2 million years.',
          'On the old plates of the western Pacific, cooling explains almost none of the tilt the earlier fit had taken up. That tilt had been standing in for the stiffer plate further out.',
          'With the cooling removed, both thicknesses are pinned down at 19 of 72 cross-sections instead of 8. Four trenches can now be quoted: Philippine, Izu–Bonin, Japan and Middle America.',
          'At Izu–Bonin the plate is 30 km thick near the trench and at least 38–56 km before it bends. Zhang and others give 31 and 57.',
          'Each section also shows how deep a cooling plate of its age stays below 600 °C. At 8 of the 19 sections the fit asks for more than that, and the page says to read those with care.',
      ],
      links: [{ href: 'sea-floor.html?site=izu-bonin', label: 'Sea Floor: Izu–Bonin Trench' }] },
    { id: 'sea-floor-two-plates', date: '2026-11-23', pr: null,
      title: 'Sea Floor: a plate that weakens as it bends', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'The trench model now includes the one both published studies use: a plate that is thinner near the trench than beyond it. '
             + 'The page fits it at every cross-section, says where it is needed, and checks each answer against Zhang and others (2018).',
      highlights: [
          'The new plate is solved exactly. With its two thicknesses equal it becomes the earlier single-thickness plate, so the two are compared on the same sea floor.',
          'A second thickness counts only when it beats one by more than chance. It does at 28 of the 72 cross-sections, and at Tonga it halves the misfit (152 m to 60 m).',
          'Both thicknesses are pinned down at 8 sections. Beyond the break the data often give only a lower limit, and the page says "at least".',
          'Middle America is the one trench with three sections that agree well enough to quote: about 16 km near the trench, with a break about 30 km out.',
          'At 4 of the 8 sections, Zhang and others\' published thicknesses and break distance fall within ours (Tonga twice, Izu–Bonin, Middle America). At the other 4 they do not, and the page says so.',
          'The bending chart draws the two-thickness plate beside the single-thickness one and marks where the plate breaks.',
      ],
      links: [{ href: 'sea-floor.html?site=tonga', label: 'Sea Floor: Tonga Trench' }] },
    { id: 'sea-floor-plates', date: '2026-11-22', pr: null,
      title: 'Sea Floor: the plates behind the trenches', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'The Sea Floor page now shows why each trench is where it is: the plate boundaries on the globe, which plate sinks under which and how fast, '
             + 'where the sunken plate goes, and a first model of the plate bending as it goes down.',
      highlights: [
          'Plate boundaries are drawn on the globe and on each 3D block, coloured by whether the plates there are colliding, spreading or sliding. They are Peter Bird\'s 2003 plate model.',
          'Each trench names its plates and their speed. At Tonga the Pacific plate goes under at 109 mm a year, the width of a hand; at the Mariana Trench it is 25 mm a year, coming in at a 42° slant.',
          'A true-scale section shows the sunken plate from the USGS Slab2 model. Under Japan it goes down at 26°, under the Marianas at 56°, and at true scale the deepest trench on Earth is a notch.',
          'New model: seaward of a trench the plate bends like a stiff sheet and pushes up a low outer rise. The page fits that curve to 500 km of sea floor at five cross-sections 80 km apart along each trench, and reads a plate thickness from it.',
          'Four trenches give an answer: about 6 km at the Middle America Trench, 16 km at Kuril, 21 km at Japan and 26 km at the Aleutian. The five sections disagree by up to a factor of two along one trench, and the page prints that range beside every number.',
          'Every fit is shown with its tests, and seamounts left out of a fit are shaded on the chart. Most trenches fail, the Mariana among them, and the page then draws the rejected curve and quotes no thickness.',
          'Each number is shown beside two published studies of the same trench (Garcia and others 2019; Zhang and others 2018). Ours fall inside the published range for the bent plate at all four trenches, and the page also shows the published thickness of the plate before it bends, which is two to three times greater.',
          'The Romanche, Cayman and Puerto Rico deeps are shown as what Bird\'s model says they are: places where plates slide past each other, with no sinking plate.',
      ],
      links: [{ href: 'sea-floor.html?site=kuril', label: 'Sea Floor: Kuril–Kamchatka Trench' }] },
    { id: 'sea-floor', date: '2026-11-22', pr: null,
      title: 'Sea Floor: a 3D globe of the ocean floor you can dive beneath', kind: 'simulation',
      section: 'earth-orbit', icon: 'fluid',
      summary: 'A new page shows the whole ocean floor as a relief globe. Click anywhere on the sea and dive under the surface to the '
             + 'bottom; at 28 trenches and abyssal plains the water on the way down is the deepest real temperature profile ever archived there.',
      highlights: [
          'Turn the globe, drain the ocean with one tick, and click any point of sea to read its depth. Dive there and the page loads the sea floor around it at 1.8 km detail and flies you under.',
          'On the way down a readout gives your depth, the pressure, how much sunlight is left and the height of the floor below you. About 1 % of surface light remains at 115 m and none below a few hundred metres.',
          'Temperature is from 221 real casts in NOAA\'s World Ocean Database, including a 1992 cast to 10,861 m in the Mariana Trench. Where no cast lies within 150 km the page shows no temperature at all.',
          'The water at the bottom of Challenger Deep is 2.46 °C, a full degree warmer than the coldest water 6 km above it. Compression alone does that, and the page shows it on the measured profile.',
          'Fire the echo sounder: an echo from 10.8 km takes 13.9 seconds, and at the 1500 m/s a sounder assumes it reads about 370 m too shallow. A wide beam reads shallower still, from an echo off the trench wall.',
          'Under water the sea is drawn clear and the floor is lit artificially, because real sea water lets you see only tens of metres. The page says so on the view.',
      ],
      links: [{ href: 'sea-floor.html' }] },
    { id: 'home-launchpad', date: '2026-11-22', pr: null,
      title: 'Homepage: the newest simulations first', kind: 'improvement', section: 'platform', icon: 'target',
      summary: 'The first screen of the homepage is now a launchpad: a carousel of the simulations most recently '
             + 'built or improved, drawn from this build log, beside six real-time simulations that are always one click away.',
      highlights: [
          'The carousel is this log: when an entry is added here, its simulation moves to the front of the homepage with the date and what changed.',
          'Six permanent doors — Galaxy, Solar System, EarthView, Climalytix, Real-Time Mars and Sun Watch — each showing its most recent logged change.',
          'The newest log entries and all five sections are listed directly under the carousel.',
          'The live magnetosphere and personal sky console that used to open the homepage now have their own page.',
          'A one-tap "Sign up with Google" button sits above the dashboard button: no form and no password. Signed-in visitors do not see it.',
          'A strip under the headline gives the live counts: simulations, what shipped in the last 30 days, and the date of the last update.',
      ],
      links: [{ href: 'index.html', label: 'Home' }, { href: 'live-sky.html', label: 'Live Sky Console' },
              { href: 'simulations.html', label: 'All simulations' }] },
    { id: 'bz-column', date: '2026-11-20', pr: 1085,
      title: 'Bz Column: the Sun\'s north–south field followed from L1 to the ground', kind: 'simulation',
      section: 'space-weather', icon: 'magnet',
      summary: 'A new page follows the interplanetary field down through ten altitudes, from three spacecraft a million '
             + 'and a half kilometres upstream to fourteen observatories on the ground, and marks every value as '
             + 'measured, estimated or forecast. Each prediction it makes is scored in public against the simplest alternative.',
      highlights: [
          'The page opens on a cut through Earth from noon to midnight: each arrow is one minute of solar wind an L1 spacecraft has already measured, drawn where that wind is right now on its way in.',
          'Three L1 spacecraft are kept separate and combined into one value with an error bar, instead of the single-spacecraft number most displays show.',
          'USGS ground data is read once a second. A one-minute product reads the peak rate of change several times too low, and the page prints both.',
          'Tested over 131 days of our own record: given the measured wind, the ring-current model beats "no change" during disturbed periods from 2 to 24 hours. As a forecast beyond about an hour it does not, and the page says so.',
          'Where a prediction loses to its control it is shown as losing. On the first live day, two of them did.',
          'One rung, low Earth orbit, is marked "not built": no public instrument reports there in real time.',
          'Correction: the route that feeds live observatory data to TIGA and Inner Earth was reading station coordinates from a field USGS does not send, and returned an error while USGS was healthy. It now returns all fourteen stations.',
      ],
      links: [{ href: 'bz.html' }, { href: 'tiga.html' }] },
    { id: 'inner-earth', date: '2026-11-19', pr: 1084,
      title: 'Inner Earth: live earthquakes crossing a true-radius planet', kind: 'simulation',
      section: 'earth-orbit', icon: 'dynamo',
      summary: 'A new page opens on the latest USGS earthquakes and draws their seismic waves travelling through '
             + 'the Earth to where you are, on a cutaway built from the PREM reference model. It also carries the '
             + 'observed magnetic field at the core, the tectonic plates and the subducting slabs in 3D.',
      highlights: [
          'Rays and wavefronts are traced through PREM, the standard one-dimensional Earth model, and the structure is checked against an independent seismology library.',
          'Each arrival is listed with its phase, its travel time and its relative strength; where the earthquake has a published mechanism, the radiation pattern is the event\'s own.',
          'The magnetic field view is the CHAOS-8.1 field model from 1997 to now, drawn at the core–mantle boundary. It is the observed field, not a dynamo simulation.',
          'Plates are Bird\'s PB2002 boundaries with their velocities; slabs are USGS Slab2 surfaces, shown at true depth with live hypocentres.',
          'A geoelectric nowcast estimates the electric field a geomagnetic disturbance induces in the ground beneath an observatory.',
          'If the earthquake feed is down, no earthquake is drawn.',
      ],
      links: [{ href: 'earth-interior.html' }] },
    { id: 'climalytix-terrain-temperature', date: '2026-11-09', pr: 1081,
      title: 'Climalytix: temperature on the real terrain, with sun, shade and cold-air pooling', kind: 'layer',
      section: 'research', icon: 'chart',
      summary: 'The Climalytix map now corrects the forecast temperature for the actual height of the ground, then '
             + 'adds modelled warming on sunlit slopes, cooling in terrain shadow and cold air settling in valleys at night. '
             + 'The System Status page also says why a feed is not healthy.',
      highlights: [
          'The lapse rate is fitted from the forecast itself for each view and instant, so night-time inversions are kept rather than erased by a textbook constant.',
          'Cast shadows include the curvature of the Earth, and a new chart shows today\'s sun path at the site against its terrain horizon.',
          'The map clock is the current minute: fields are interpolated between forecast frames instead of showing the nearest three-hourly one.',
          'The colour scale fits the range in view by default and says so; the absolute scale is one click away.',
          'These are modelled terms on top of the GFS forecast — direction and timing are the claims, sizes are approximate — and every surface labels them.',
      ],
      links: [{ href: 'climalytix.html' }, { href: 'status.html', label: 'System status' }] },
    { id: 'cme-calendar-daily-ledger', date: '2026-11-09', pr: 1080,
      title: 'CME forecast calendar: every day now says what was checked', kind: 'fix',
      section: 'space-weather', icon: 'flux-rope',
      summary: 'The calendar had shown nothing newer than mid-October and could not say whether that was a quiet Sun '
             + 'or a stalled pipeline. It was a quiet Sun — and each day now carries the record that proves it, '
             + 'alongside eruption odds that had been locking at 0 % by mistake.',
      highlights: [
          'The header states when the daily forecast run last happened and what it found ("44 CMEs screened, 2 Earth-relevant, none Earth-directed"), and turns amber if a run is more than a day late. It used to show the time you loaded the page.',
          'Each day cell shows the locked eruption odds for that day and a mark for whether the run happened; a day with no run on record is hatched as a gap rather than left looking quiet.',
          'Glancing CMEs — aimed just outside the cone our flux-rope engine forecasts — now appear as hollow markers with the drag-model or WSA-ENLIL arrival time, labelled as a baseline and never as our forecast. Three since mid-October had been invisible.',
          'Correction: NOAA publishes a new day\'s sunspot regions hours before it fills in their flare probabilities, so the 06:30 UT outlook read 0 % for every region on 9 of its first 13 days — including a region NOAA rated 60 % for M-class flares. The outlook now carries the previous day\'s odds until the new ones are published, and says so. Past issues stay as they were locked.',
          'The ledger tape lists the newest resolved forecasts first; it had been pinned to the oldest ones, from August.',
          'A daily automated check of the production ledger now fails if the run did not happen.',
      ],
      links: [{ href: 'cme-forecast.html' }] },
    { id: 'home-showcase-light-hero', date: '2026-11-09', pr: 1079,
      title: 'Homepage: a daylight theme that works, and a showcase of the simulations', kind: 'improvement',
      section: 'platform', icon: 'target',
      summary: 'In daylight the homepage is now white and blue end to end, with the live magnetosphere framed in a '
             + 'dark instrument window instead of a black block; below it, a new Simulation Showcase replaces the '
             + 'background slideshow and the embedded EarthView with one card per simulation.',
      highlights: [
          'Each card names the physics the page runs, the data behind it and what you can do there; hover plays a short captured loop, click opens the simulation.',
          'Filter the showcase by the site\'s own sections — Space Weather, Earth & Orbit, Local Space, Deep Space.',
          'A new "Built like an instrument" band for researchers and operators: named published models, hindcast receipts, the locked-then-scored forecast ledger, provenance rules, and where to start by who you are.',
          'Captures are dated on every card and say when they were rendered in software; the pages themselves run live.',
      ],
      links: [{ href: 'index.html', label: 'Home' }, { href: 'simulations.html', label: 'All simulations' }] },
    { id: 'climalytix', date: '2026-11-09', pr: 1078,
      title: 'Climalytix: one place, every dataset on one clock', kind: 'simulation', section: 'research', icon: 'chart',
      summary: 'A new workspace for a single location: the reanalysis record, the current forecast, climate '
             + 'indices and geomagnetic activity on one shared time axis, under a map of temperature, airflow, air quality and terrain.',
      highlights: [
          'Series are aligned by instant and never upsampled; a gap is drawn as a gap, not as zero.',
          'The forecast comes from our own archive of NOAA\'s GFS model. When that archive is unavailable the page says so and substitutes nothing.',
          'Map layers include 10 m airflow, PM2.5, elevation and slope, sun exposure, orographic lift, slope winds, thermals and storm ingredients — each with its assumptions stated beside it.',
          'Public data only.',
      ],
      links: [{ href: 'climalytix.html' }] },
    { id: 'glacier-watch', date: '2026-11-08', pr: 1076,
      title: 'Glacier Watch: 48 glaciers tracked from orbit', kind: 'simulation', section: 'earth-orbit', icon: 'glacier',
      summary: 'A new page follows 48 glaciers with NASA ITS_LIVE satellite velocities — a decade of annual speeds plus '
             + 'image pairs from the last few weeks — beside WGMS mass-balance records, and lists every one of Earth\'s '
             + '274,531 glaciers from the RGI 7.0 inventory.',
      highlights: [
          '"Faster than usual" is judged against each glacier\'s own seasonal cycle and needs to clear the measurement error.',
          'Where a glacier moves too slowly for the satellites to resolve, the page says that instead of plotting noise.',
          'Ice thickness and bed shape are a model inverted from the observed speed, and are labelled as a model everywhere.',
          'Missing mass-balance years are left as gaps and never counted as zero change.',
          'Also an EarthView layer: tracked glaciers, and the full inventory on the globe.',
      ],
      links: [{ href: 'glacier-watch.html' }, { href: 'earth.html' }] },
    { id: 'recent-development-page', date: '2026-11-08', pr: 1075,
      title: 'Recent Development: this build log, and an RSS feed', kind: 'platform', section: 'platform', icon: 'notebook',
      summary: 'Everything that ships is now recorded on one page, sprint by sprint, written for visitors rather than '
             + 'reviewers, with a feed you can subscribe to. The hand-written changelog it replaces had stopped in May.',
      links: [{ href: 'recent-development.html', label: 'Recent Development' }, { href: 'feedback.html', label: 'Feedback' }] },
    { id: 'light-theme', date: '2026-11-08', pr: 1074,
      title: 'A daylight theme: white and blue while your Sun is up', kind: 'platform', section: 'platform', icon: 'sun',
      summary: 'Reading pages — the home page, the catalogue, the section hubs, pricing, the blog — now switch to a light '
             + 'theme between your local sunrise and sunset. A switch under the logo pins either one.',
      highlights: [
          'The simulations themselves stay dark on purpose: space is black.',
          'Sunrise and sunset come from your saved location; without one the page uses 07:00–19:00 local time and says which.',
      ],
      links: [{ href: 'simulations.html', label: 'All simulations' }] },
    { id: 'weather-feed-paced', date: '2026-11-08', pr: 1070,
      title: 'EarthView\'s primary weather feed, back within its rate limit', kind: 'fix', section: 'earth-orbit',
      icon: 'earth',
      summary: 'Every hourly weather update had been rejected for sending requests too fast, so EarthView fell back '
             + 'to a coarse 10° field. Requests are now paced across a few minutes and the full-resolution grid '
             + 'returns.',
      links: [{ href: 'earth.html' }, { href: 'status.html', label: 'System status' }] },
    { id: 'launch-planner-black-stage', date: '2026-11-08', pr: 1069,
      title: 'Launch Planner: the 3D stage no longer goes black', kind: 'fix', section: 'earth-orbit', icon: 'rocket',
      summary: 'On some graphics cards a single invalid pixel spread through the glow effect and blacked out the '
             + 'whole vehicle view. Those pixels are now filtered out, and the stage watches its own output and steps '
             + 'down its effects if a frame ever comes out black.',
      highlights: [
          'Links straight to a Falcon 9 or Starship launch now show that vehicle, not the Shuttle.',
          'The "Next launches" strip fills in even when the launch feed arrives before the 3D view.',
          'Now tested in Firefox and Safari\'s engine as well as Chrome.',
      ],
      links: [{ href: 'launch-planner.html' }] },
    { id: 'earth-volcanoes', date: '2026-11-04', pr: 1068,
      title: 'Earth Volcanoes lab', kind: 'simulation', section: 'earth-orbit', icon: 'volcano',
      summary: 'All 2,661 Smithsonian GVP volcanoes on one page and as an EarthView layer, with live eruption status '
             + 'from USGS and NASA EONET, eruption odds, and a Monte-Carlo of volcanic climate forcing.',
      highlights: [
          'Status is a rule on the record — erupting, recent, historical, dormant, unconfirmed, inactive — never a guess.',
          'Eruption odds are an empirical-Bayes onset rate fitted over every Holocene volcano, including the quiet ones.',
          'A VEI-to-climate consequence calculator: Pinatubo through it gives −3.05 W m⁻² and −0.34 K.',
          'If a live feed is down the page says "live status unavailable" — never a quiet planet.',
      ],
      links: [{ href: 'volcanoes.html' }, { href: 'earth.html', label: 'EarthView · Volcanoes layer' }] },
    { id: 'supabase-r2-offload', date: '2026-11-03', pr: 1067,
      title: 'Bulk weather and geomagnetic history moved to object storage', kind: 'platform', section: 'platform',
      icon: 'engine',
      summary: 'Weather frames and sealed days of geomagnetic minute data are archived to R2, and the hourly '
             + 'temperature-extremes pass now runs in 0.04 s instead of 31–36 s.',
      links: [{ href: 'status.html', label: 'System status' }] },
    { id: 'moon-live', date: '2026-11-03', pr: 1066,
      title: 'The Moon, lit by today\'s Sun', kind: 'layer', section: 'local-space', icon: 'moon',
      summary: 'The Moon page now runs on a live lunar ephemeris — phase, libration and terminator are today\'s — and gains '
             + 'a stagnant-lid mantle, a Monte-Carlo exosphere, and a Neukum crater field.',
      highlights: [
          'Phase, synodic age and distance in the HUD come from the same geometry that draws the terminator.',
          '"Earth\'s view" puts the camera where you are standing tonight.',
          'The interior reproduces the measured moment of inertia (0.3930 vs 0.3931).',
          'Exosphere atoms hop, escape, photoionise and cold-trap — argon piles up before dawn, as observed.',
          'Proposed colony sites and Earth-launch windows link straight into the Mission Planner.',
      ],
      links: [{ href: 'moon.html' }, { href: 'colony.html' }, { href: 'mission-planner.html' }] },
    { id: 'hero-sun-neo-board', date: '2026-11-03', pr: 1065,
      title: 'Homepage Sun: flares, prominences, EUV waves — and the ten nearest NEOs', kind: 'improvement',
      section: 'space-weather', icon: 'sun',
      summary: 'Flares on the homepage Sun now release a field-aligned flow and launch EUV waves, prominences come from '
             + 'observed filament detections, and a new board lists the ten nearest near-Earth objects right now.',
      highlights: [
          'Every visual exaggeration on the Sun is printed in its legend.',
          'The NEO board uses the same catalogue and propagator as the orrery and Near-Earth Watch.',
      ],
      links: [{ href: 'index.html', label: 'Homepage' }] },
    { id: 'jupiter-trojans', date: '2026-11-03', pr: 1064,
      title: 'Jupiter Trojan population and proper elements', kind: 'dataset', section: 'local-space',
      icon: 'solar-system',
      summary: 'A catalogue of Jupiter\'s Trojan asteroids integrated under the Sun, Jupiter and Saturn, with '
             + 'frequency-analysed proper elements validated against AstDyS.',
      links: [{ href: 'solar-system.html' }] },
    { id: 'neo-watch-gravity', date: '2026-11-03', pr: 1063,
      title: 'Earth–Moon gravity layer on Near-Earth Watch', kind: 'layer', section: 'earth-orbit', icon: 'gravity',
      summary: 'Lagrange points, Jacobi constants and a zero-velocity map in the live Earth–Moon frame, plus an '
             + 'acceleration budget for every tracked object.',
      links: [{ href: 'neo-watch.html' }] },
    { id: 'horizons-frame-fix', date: '2026-11-03', pr: 1062,
      title: 'Live JPL Horizons positions actually load now', kind: 'fix', section: 'local-space', icon: 'planet',
      summary: 'Every Horizons query had used a parameter the API rejects, so the orrery and space-weather pages '
             + 'had always fallen back to analytic positions. They now get the real ephemeris.',
      links: [{ href: 'solar-system.html' }, { href: 'space-weather.html' }] },
    { id: 'space-missions', date: '2026-11-03', pr: 1061,
      title: 'Space Missions: the live fleet map', kind: 'simulation', section: 'local-space', icon: 'probe',
      summary: 'Every active mission drawn from the best source available — JPL Horizons state vectors, then SGP4, '
             + 'then a labelled model — with upcoming launches and recent rocket bodies alongside.',
      highlights: [
          'Each marker says which source placed it.',
          'L1 sentinels are visible for the first time — they used to sit inside the drawn Earth.',
      ],
      links: [{ href: 'missions.html' }] },

    // ══ Sprint: EarthView dial-in ═══════════════════════════════════════════
    { id: 'launch-planner-night-pad', date: '2026-11-01', pr: 1059,
      title: 'Launch Planner: a floodlit night pad', kind: 'improvement', section: 'earth-orbit', icon: 'rocket',
      summary: 'The 3D vehicle view is now a floodlit night launch pad with simulated exhaust and deluge steam, '
             + 'bloom, and a camera that adapts to your screen shape.',
      links: [{ href: 'launch-planner.html' }] },
    { id: 'weather-time-engine', date: '2026-11-01', pr: 1057,
      title: 'EarthView time scrubber: meteogram strip and smooth scrubbing', kind: 'layer', section: 'earth-orbit',
      icon: 'hourglass',
      summary: 'A meteogram strip under the time slider with event markers, loop playback, and isobar contouring '
             + 'moved off the main thread — a scrub repaint went from 68 ms to 7 ms.',
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-physical-light', date: '2026-10-30', pr: 1056,
      title: 'EarthView: a physically lit globe and regional detail', kind: 'improvement', section: 'earth-orbit',
      icon: 'earth',
      summary: 'Sunlight now reddens through the real atmospheric path, the night side is dark, oceans glint with '
             + 'the live wind, and zooming into a region streams 2 km satellite cloud imagery.',
      highlights: [
          'Fixed: hovering or double-clicking the globe used to pick the point on the opposite side of the Earth.',
          '"Go to a region" and shareable ?region= links.',
      ],
      links: [{ href: 'earth.html' }] },
    { id: 'wind-palette', date: '2026-10-27', pr: 1055,
      title: 'Wind colour: one palette across every altitude', kind: 'improvement', section: 'earth-orbit',
      icon: 'wind',
      summary: 'Brighter means faster and deeper means lower, on the globe and in every legend alike; dense wind '
             + 'no longer washes out to white.',
      links: [{ href: 'earth.html' }] },
    { id: 'earthview-data-restored', date: '2026-10-27', pr: 1054,
      title: 'EarthView\'s live weather data is back', kind: 'fix', section: 'earth-orbit', icon: 'earth',
      summary: 'The primary weather feed had been rejecting our requests for a month and every frame was a coarse '
             + 'fallback. Requests are now sized correctly, pressure is sea-level throughout, and stale data shows '
             + 'an amber marker.',
      links: [{ href: 'earth.html' }, { href: 'status.html', label: 'System status' }] },

    // ══ Sprint: Forecast loops and deep space ═══════════════════════════════
    { id: 'star-collider-hd', date: '2026-10-25', pr: 1052,
      title: 'Star Collider: gas drawn as kernels, HDR bloom', kind: 'improvement', section: 'deep-space',
      icon: 'collider',
      summary: 'Merger gas is now rendered as the SPH kernels themselves, with HDR bloom and new velocity, '
             + 'compression, mixing and shock views read straight from the engine.',
      links: [{ href: 'star-collider.html' }] },
    { id: 'verdict-day-view', date: '2026-10-25', pr: 1051,
      title: 'EarthView: tap a weekday for the whole day', kind: 'layer', section: 'earth-orbit', icon: 'chart',
      summary: 'The verdict card\'s week strip opens a full-screen day view: hour-by-hour conditions, dayparts, '
             + 'and that night\'s sky and aurora odds.',
      links: [{ href: 'earth.html' }] },
    { id: 'orrery-ephemeris', date: '2026-10-20', pr: 1050,
      title: 'Orrery planets placed from the ephemeris', kind: 'fix', section: 'local-space', icon: 'solar-system',
      summary: 'Planets were placed on circles that were only right at page load — Mercury drifted 41° in a month. '
             + 'They now sit on their real ellipses at the simulation date.',
      links: [{ href: 'solar-system.html' }] },
    { id: 'public-test-signup', date: '2026-10-15', pr: 1049,
      title: 'Public test sign-up and two-plan pricing', kind: 'platform', section: 'platform', icon: 'target',
      summary: 'Sign-up is open for testers, with simplified pricing and routing by what you came to do.',
      links: [{ href: 'pricing.html', label: 'Pricing' }, { href: 'signup.html', label: 'Sign up' }] },
    { id: 'decay-time-varying', date: '2026-10-15', pr: 1048,
      title: 'Orbital decay with time-varying solar drivers', kind: 'layer', section: 'earth-orbit',
      icon: 'operations',
      summary: 'Decay forecasts now step through a day-by-day F10.7 and Ap schedule instead of holding today\'s '
             + 'values constant for the whole lifetime.',
      links: [{ href: 'operations.html' }] },
    { id: 'fleet-assessment', date: '2026-10-15', pr: 1047,
      title: 'Storm-Season Fleet Assessment', kind: 'simulation', section: 'platform', icon: 'satellite',
      summary: 'A sample assessment for satellite operators, with an interactive simulator of drag exposure '
             + 'across a storm season.',
      links: [{ href: 'sample-fleet-assessment.html', label: 'Sample Fleet Assessment' }] },
    { id: 'cme-outlook', date: '2026-10-15', pr: 1046,
      title: 'CME Outlook: seven-day eruption probability', kind: 'layer', section: 'space-weather', icon: 'flux-rope',
      summary: 'The chance of an Earth-arriving CME on each of the next seven days, from eruptions that have not '
             + 'happened yet — each visible region\'s flare odds flown through the flux-rope engine.',
      highlights: [
          'Days three and beyond are lower bounds, and say so.',
          'Scored daily against what actually arrives.',
      ],
      links: [{ href: 'cme-forecast.html' }] },
    { id: 'tiga-geospace', date: '2026-10-14', pr: 1045,
      title: 'TIGA: Sun and Moon geospace layer', kind: 'layer', section: 'space-weather', icon: 'dynamo',
      summary: 'The magnetopause and bow shock drawn on the live L1 solar wind, with the Moon\'s monthly passage '
             + 'through Earth\'s magnetotail.',
      links: [{ href: 'tiga.html' }] },

    // ══ Sprint: Builders, the sky, and the data plumbing ════════════════════
    { id: 'bootes-dynamics', date: '2026-10-12', pr: 1044,
      title: 'Boötes Void: galaxy tracker, N-body forecast, force probe', kind: 'layer', section: 'deep-space',
      icon: 'void',
      summary: 'Probe the void\'s gravity at any point, follow its galaxies through cosmic time, and run a '
             + '35,000-particle N-body forecast and reconstruction in your browser.',
      links: [{ href: 'bootes-void.html' }] },
    { id: 'flux-rope-ledger', date: '2026-10-11', pr: 1043,
      title: 'Flux-rope forecasts scored on real arrivals', kind: 'dataset', section: 'research', icon: 'chart',
      summary: 'The daily CME forecast ledger is scored only on forecasts locked before each shock arrived, '
             + 'against real L1 data — the published skill numbers are now an honest record.',
      links: [{ href: 'cme-forecast.html' }, { href: 'flux-rope-live.html' }] },
    { id: 'stage-rebuild', date: '2026-10-11', pr: 1040,
      title: 'Upper Atmosphere: a stage you can arrange', kind: 'improvement', section: 'earth-orbit',
      icon: 'atmosphere',
      summary: 'Every panel over the 3D view is a movable, resizable window, and operational altitude bands '
             + '(VLEO, station, constellation, SSO) are drawn as a ruler you can click.',
      links: [{ href: 'upper-atmosphere.html' }] },
    { id: 'donki-host-move', date: '2026-10-11', pr: 1039,
      title: 'CME data restored after NASA moved DONKI', kind: 'fix', section: 'space-weather', icon: 'flux-rope',
      summary: 'NASA moved its DONKI service and the old addresses began returning a web page instead of data. '
             + 'All CME, flare and notification feeds now use the new host with a fallback.',
      links: [{ href: 'flux-rope-live.html' }, { href: 'space-weather.html' }] },
    { id: 'neo-sizing', date: '2026-10-11', pr: 1038,
      title: 'Near-Earth objects drawn at their real size', kind: 'improvement', section: 'local-space',
      icon: 'solar-system',
      summary: 'Asteroids are lit and sized from published photometry, become 3D rocks when they resolve on '
             + 'screen, and meteor showers are drawn as parallel streaks.',
      links: [{ href: 'solar-system.html' }] },
    { id: 'donki-notification-text', date: '2026-10-11', pr: 1041,
      title: 'Space-weather notifications show NASA\'s real text', kind: 'fix', section: 'space-weather',
      icon: 'space-weather',
      summary: 'DONKI notifications were sometimes rendered as a bare "##" heading. They now show the message '
             + 'NASA actually published, or nothing at all.',
      links: [{ href: 'space-weather.html' }] },
    { id: 'legal-refresh', date: '2026-10-11', pr: 1037,
      title: 'Privacy Policy v3.0, Terms v1.3, and a DPA', kind: 'platform', section: 'platform', icon: 'paper',
      summary: 'Updated privacy and terms pages covering location, analytics and retention, plus a Data '
             + 'Processing Agreement for organisations.',
      links: [{ href: 'privacy.html', label: 'Privacy Policy' }, { href: 'eula.html', label: 'Terms of Service' },
              { href: 'dpa.html', label: 'Data Processing Agreement' }] },
    { id: 'orrery-deselect', date: '2026-10-11', pr: 1036,
      title: 'Orrery: let go of a locked body', kind: 'improvement', section: 'local-space', icon: 'solar-system',
      summary: 'A clear way to deselect a planet, moon or asteroid and return to the free camera, with panels '
             + 'that no longer misjudge their own size.',
      links: [{ href: 'solar-system.html' }] },
    { id: 'spaceship-true-scale', date: '2026-10-06', pr: 1033,
      title: 'Space Ship Designer: real-size engines and a guided ascent', kind: 'improvement',
      section: 'earth-orbit', icon: 'rocket',
      summary: 'Engines are built at their published sizes, each design flies its own optimised two-burn ascent '
             + 'at true scale with winds aloft, and the result card charts the climb.',
      links: [{ href: 'spaceship-designer.html' }] },
    { id: 'temperature-lab-normals', date: '2026-10-05', pr: 1032,
      title: 'Planetary Temperature Lab: 1991–2020 normals', kind: 'dataset', section: 'earth-orbit',
      icon: 'chart',
      summary: 'Climate normals for every grid cell, so "unusually hot" can be measured against the calendar '
             + 'rather than against last month.',
      links: [{ href: 'status.html', label: 'System status' }] },
    { id: 'skyview', date: '2026-10-05', pr: 1031,
      title: 'SkyView: your sky, right now', kind: 'simulation', section: 'local-space', icon: 'sky-dome',
      summary: 'A real-time sky chart for your location that ranks the ten things you can actually see tonight, '
             + 'with a 30-night forecast of the best nights.',
      links: [{ href: 'skyview.html' }] },
    { id: 'satellite-designer', date: '2026-10-05', pr: 1029,
      title: 'Satellite Designer: build a spacecraft that closes', kind: 'simulation', section: 'earth-orbit',
      icon: 'satellite',
      summary: 'Pick a bus and subsystems from a component library, see them placed in 3D, and get an engineering '
             + 'review of mass, power, thermal and drag budgets.',
      links: [{ href: 'satellite-designer.html' }] },
    { id: 'satellite-suites', date: '2026-10-05', pr: 1028,
      title: 'Upper Atmosphere: satellite suites and orbit rings', kind: 'layer', section: 'earth-orbit',
      icon: 'satellite',
      summary: 'Toggle families of real satellites with their orbit rings and an altitude ladder, on the same '
             + 'clock as the atmosphere.',
      links: [{ href: 'upper-atmosphere.html' }] },

    // ══ Sprint: The real Earth on the homepage ══════════════════════════════
    { id: 'upper-atmosphere-camera-cme', date: '2026-09-30', pr: 1027,
      title: 'Upper Atmosphere: camera rig and incoming CMEs', kind: 'layer', section: 'earth-orbit',
      icon: 'atmosphere',
      summary: 'Pan, swivel, change lens and frame any layer edge-on from the limb — and watch an incoming CME\'s '
             + 'flux rope approach Earth.',
      links: [{ href: 'upper-atmosphere.html' }] },
    { id: 'upper-atmosphere-flight', date: '2026-09-29', pr: 1026,
      title: 'Upper Atmosphere: fly through the thermosphere', kind: 'layer', section: 'earth-orbit',
      icon: 'atmosphere',
      summary: 'A flight-dynamics layer with gravity, J2 and drag against the rotating air, and one consistent '
             + 'Earth-fixed frame for the Sun, bulge and satellites.',
      links: [{ href: 'upper-atmosphere.html' }] },
    { id: 'mars-firefox', date: '2026-09-27', pr: 1025,
      title: 'Mars 3D now runs in Firefox', kind: 'fix', section: 'local-space', icon: 'planet',
      summary: 'A script-ordering bug had stopped the Mars 3D engine starting in Firefox for seven weeks.',
      links: [{ href: 'mars.html' }] },
    { id: 'mars-explorable', date: '2026-09-26', pr: 1024,
      title: 'Mars: an explorable map, and the right season', kind: 'improvement', section: 'local-space',
      icon: 'planet',
      summary: 'A searchable feature index, a top-down map view, zoom-through to the surface, and a season '
             + 'computed correctly from JPL.',
      links: [{ href: 'mars.html' }] },
    { id: 'climate-lab', date: '2026-09-25', pr: 1023,
      title: 'Climate Lab dashboard', kind: 'simulation', section: 'platform', icon: 'chart',
      summary: 'Your account dashboard is now an instrument bench: a home weather station, meteogram, alert '
             + 'console and satellite pass tracker.',
      links: [{ href: 'dashboard.html', label: 'Dashboard' }] },
    { id: 'hero-next-24h', date: '2026-09-24', pr: 1022,
      title: 'Homepage: the Sun\'s next 24 hours', kind: 'layer', section: 'space-weather', icon: 'sun',
      summary: 'The homepage opens on today\'s Sun — real NOAA active regions — and plays the next 24 hours of '
             + 'CMEs through the flux-rope engine.',
      links: [{ href: 'index.html', label: 'Homepage' }] },
    { id: 'hero-real-earth', date: '2026-09-23', pr: 1020,
      title: 'Homepage: today\'s Earth and NOAA\'s aurora', kind: 'improvement', section: 'space-weather',
      icon: 'aurora',
      summary: 'The homepage globe is NASA imagery turned to today\'s sunlight and season, with the live OVATION '
             + 'aurora oval on the real magnetic dipole.',
      links: [{ href: 'index.html', label: 'Homepage' }] },
    { id: 'cloud-time-aware', date: '2026-09-23', pr: 1019,
      title: 'EarthView clouds follow the clock', kind: 'layer', section: 'earth-orbit', icon: 'earth',
      summary: 'Scrubbing time now shows archived satellite cloud frames for that moment, a wind-advected '
             + 'nowcast just ahead, and model-only clouds further out.',
      links: [{ href: 'earth.html' }] },
    { id: 'temp-outlook', date: '2026-09-21', pr: 1018,
      title: 'Homepage 30-day temperature outlook', kind: 'layer', section: 'earth-orbit', icon: 'chart',
      summary: 'A daily-candle temperature chart and a 30-day calendar for your location, relaxing from the '
             + 'forecast toward the local normal.',
      links: [{ href: 'index.html', label: 'Homepage' }] },
];

// ── Helpers (PURE) ──────────────────────────────────────────────────────────

const DAY_MS = 86400000;

/** 'YYYY-MM-DD' → UTC midnight ms, or NaN. */
export function dateMs(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NaN;
    const t = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? t : NaN;
}

/** Display label for a link: explicit, else the catalog title, else null. */
export function linkLabel(link) {
    if (link.label) return link.label;
    const page = link.href.split(/[?#]/)[0];
    const sim = SIMULATIONS.find(s => s.href === page);
    return sim ? sim.title : null;
}

/** The sprint whose window holds `iso`, or null. */
export function sprintFor(iso, sprints = SPRINTS) {
    const t = dateMs(iso);
    return sprints.find(s => t >= dateMs(s.start) && (s.end == null || t <= dateMs(s.end))) || null;
}

/** Does `entry` match a filter { kind, section, q }? Empty fields match all. */
export function matches(entry, { kind = '', section = '', q = '' } = {}) {
    if (kind && entry.kind !== kind) return false;
    if (section && entry.section !== section) return false;
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    const hay = [entry.title, entry.summary, ...(entry.highlights || []),
                 ...entry.links.map(l => linkLabel(l) || l.href), entry.pr ? `#${entry.pr}` : '']
        .join(' ').toLowerCase();
    return needle.split(/\s+/).every(word => hay.includes(word));
}

/**
 * Entries grouped by sprint, newest sprint first, filter applied.
 * Sprints with no matching entries are dropped.
 */
export function groupBySprint(entries = DEV_LOG, filter = {}, sprints = SPRINTS) {
    return sprints
        .map(sprint => ({ sprint, entries: entries.filter(e => matches(e, filter) && sprintFor(e.date, sprints) === sprint) }))
        .filter(g => g.entries.length > 0);
}

/** Count of entries per kind id. */
export function countByKind(entries = DEV_LOG) {
    const out = Object.fromEntries(KIND_IDS.map(id => [id, 0]));
    for (const e of entries) out[e.kind] = (out[e.kind] || 0) + 1;
    return out;
}

/** True when the entry shipped within `days` of `nowMs`. */
export function isFresh(entry, nowMs, days = 14) {
    const t = dateMs(entry.date);
    return Number.isFinite(t) && nowMs - t >= -DAY_MS && nowMs - t <= days * DAY_MS;
}

/** The newest `n` entries (DEV_LOG is kept newest first; this does not trust that). */
export function latest(n = 3, entries = DEV_LOG) {
    return [...entries].sort((a, b) => dateMs(b.date) - dateMs(a.date)).slice(0, n);
}

/** Human date: '2026-11-04' → 'Nov 4, 2026'. UTC, locale-independent. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatDate(iso, { year = true } = {}) {
    const t = dateMs(iso);
    if (!Number.isFinite(t)) return iso;
    const d = new Date(t);
    return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${year ? `, ${d.getUTCFullYear()}` : ''}`;
}

/** 'Since Nov 3, 2026' (open — the page adds an "In progress" badge) / 'Oct 26 – Nov 2, 2026'. */
export function sprintRange(sprint) {
    if (sprint.end == null) return `Since ${formatDate(sprint.start)}`;
    return `${formatDate(sprint.start, { year: false })} – ${formatDate(sprint.end)}`;
}

export function prUrl(pr) { return `${REPO_URL}/pull/${pr}`; }
