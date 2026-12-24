# EXOPLANET_PLAN.md — the Exoplanet Simulator (exoplanet.html)

Status as of 2026-12-11 (snapshot in §0b, roadmap in §3). The code's own headers are the detailed record (start
with `js/exoplanet/model.js`); CLAUDE.md's Exoplanet row lists the
load-bearing rules. This file is the PLAN: what is built, what was measured,
what is open, and the ledger of numbers that still have to be checked against
their sources.

---

## 0. Decisions (the page's contract)

1. **Every readout carries a kind badge** — measured · minimum (msini) · derived
   · modelled · assumed · what-if. No small exoplanet has a measured atmosphere,
   so a default atmosphere is ALWAYS labelled assumed.
2. **Kernels are PURE and node-gated; the page and stage compute no physics**
   (source-text gated: `page.js`, `history-view.js`, `history-worker.js`,
   `history-frame.js` may not contain the solver names or σ).
3. **Calibrate, never type** — the greenhouse τ is SOLVED from Venus/Earth/Mars,
   the EBM's open albedo and transport from Earth, the steam albedo from the
   page's own runaway limit, the CO₂ law through three anchors.
4. **Emergent results are measured, never targeted** — Earth's ~70 % ocean, the
   bimodal hypsometry, the 787 K / 49 bar far future, the ~90 Myr steam phase.
   No parameter is tuned toward them.
5. **A coefficient written from memory says so** (`verified: false`) until it is
   checked against its source (§4). Checking is real work, not a formality.
6. **Every gate that can carry a negative control does** — the old or wrong
   behaviour is run and must FAIL the gate.

## 0b. Where we are (snapshot, 2026-12-11)

**The page today.** Pick any catalogued planet (or a featured one) and the
simulator gives: its host star described beside the Sun (S1) and drawn from
the same model (S2), with a what-if that swaps in one of seven real stars
(S3); the planet's size, orbit, tides and lock; a climate from the
energy-balance model with the calibrated grey greenhouse (and the steam limit
above the runaway); a surface grown by plate tectonics, isostasy, water and
erosion; the transit and eclipse; and a 4.5-billion-year history run in a
worker — the star's brightening and XUV, formation with migration and giant
impacts, the magma ocean, the water ledger with XUV-driven escape, the carbon
thermostat, snowballs, the steam phase and the dry hothouse, tidal orbit
evolution and the late bombardment — every frame drawable on the stage, with
the reader's starting conditions.

**Kernels** (all PURE, all node-gated): model, ebm, transit, geology,
evolution, stellar, formation, carbon, steam, orbit, impacts, accretion,
migration, trajectory, star, history (+ history-frame, history-worker).
**Gates:** 11 node test files (model 29, transit 9, ebm 14, geology 19,
history 46, orbit 6, impacts 7, accretion 5, migration 4, trajectory 3,
star 17) and 14 browser tests, all in CI (`exoplanet-kernels.yml`, both jobs).

**The ledger** (§4): 31 of 49 coefficient rows checked against a source
(`'search'` or `true`). The rest are written from memory and labelled so.

**Where the sources stand** (this environment, 2026-12-11): arxiv.org and
vizier's front page answer; vizier's table service, iopscience, aanda and
PubMed Central refuse automated reads (the publishers' own bot walls — no
environment setting changes that). So a paper is read when it has an arXiv
preprint; a table that lives only on VizieR (Claret's limb darkening) or
behind a publisher cannot be read from here.

**Known weak spots, in the order they matter:**
1. 18 ledger rows still unchecked — several drive the newest features (the
   tidal k₂/Q, migration efficiencies, impactor speeds, the energy share that
   boils water, crater survival, giant-impact atmosphere loss).
2. The transit uses ONE Sun-like limb law for every star; the drawn star's
   grey law over-darkens the Sun ~9 %. Real per-star coefficients are needed.
3. Late M dwarfs (TRAPPIST-1, Proxima — the page's headline systems) get no
   spin and no activity: the Barnes and Wright laws stop at 0.15 / 0.09 M☉.
4. The main-sequence lifetime is 10·M^−2.5 — rough below ~0.75 M☉ (late M
   dwarfs read thousands of Gyr).
5. Migration rates overshoot (TRAPPIST-1 e "forms" at ~2.4 AU): the starting
   distances are upper bounds.
6. Every visual has been judged on a software renderer only.

## 1. What is built

| Piece | Module | Since |
|---|---|---|
| Catalogue bake (Open Exoplanet Catalogue, sha-pinned) | `scripts/build-exoplanet-catalog.mjs`, `catalog.js` | 2026-11 |
| Planet assessment: orbit, size, light, HZ, lock, atmosphere presets, grey greenhouse | `model.js` | 2026-11 |
| Energy-balance climate (rotating + locked, ice, bistability) | `ebm.js` | 2026-11-30 |
| Transits (limb-darkened ring integral) | `transit.js` | 2026-11 |
| Geology grown from plates (isostasy, trenches, hotspots, erosion, sea level) | `geology.js` | 2026-11-30 |
| Reader-set seed, plates, plumes, clumping, world types | `geology.js`, `page.js` | 2026-12-01 |
| The planet through time: star, formation, magma ocean, water ledger, carbon cycle, plates | `history.js`, `stellar.js`, `formation.js`, `carbon.js`, `evolution.js` | 2026-12-06 |
| History in a Web Worker; frame relief, then the whole frame, in the worker | `history-worker.js`, `history-frame.js` | 2026-12-07/08 |
| The dry hothouse (CO₂ piles up once the oceans are gone) | `carbon.js dryStep` | 2026-12-08 |
| The steam atmosphere; air pressure that follows CO₂ and steam; starting conditions | `steam.js`, `history.js` | 2026-12-09 |
| Water escape driven by each star's XUV history (energy-limited) | `stellar.js xuvHistory`, `formation.js escapeRate` | 2026-12-10 |
| F2 · tidal orbital evolution: e(t), a(t) at fixed a(1−e²), orbit-averaged flux, tidal heating | `orbit.js` | 2026-12-11 |
| F1 · giant impacts with physics (speeds, energies, melt, atmosphere loss) and the water they deliver | `accretion.js` | 2026-12-11 |
| F3 · migration in the gas disk (type I/II, ending on today's orbit), resonances read off today's periods | `migration.js` | 2026-12-11 |
| F5 · the dynamics drawn: the orbit at each epoch, the migration track + where it formed + the snow line, an impact's incoming conic | `trajectory.js`, `history-frame.js epochDynamics`, `stage.js` | 2026-12-11 |
| F4 · late impacts: seeded bombardment from the Moon's record, ocean boiling + rain-out, craters on the relief | `impacts.js` | 2026-12-11 |
| S2 · the star drawn from the kernel: grey-atmosphere limb darkening per channel, its modelled spin, spots as a display of its activity | `star.js starLook`, `stage.js` | 2026-12-11 |
| S3 · swap the star (seven real catalogue stars; keep the sunlight or keep the orbit) | `star.js swapStar` | 2026-12-11 |
| S1 · the host star beside the Sun: class, gravity, density, escape speed, age, spin (Barnes 2010), activity and X-rays (Wright et al. 2011), the two saturation estimates side by side | `star.js` | 2026-12-11 |
| The year: seasonal swing of land vs sea (linear response about the EBM), the planet drawn tilted, the season following the orbit | `seasons.js`, `stage.js` | 2026-12-23 |
| The temperature map (kernel ramp, isotherms, freezing line, coast) + the probe under the pointer; ground tone by temperature in natural colour | `model.js TEMP_RAMP`, `stage.js`, `page.js` | 2026-12-23 |
| Potential weather: circulation cells from the spin (Held–Hou + Rhines belts), winds at the ground, evaporation, rain with dry interiors and rain shadows, the land's climate classes; rain feeds the rivers; clouds drawn where it rains; the Rain & wind map; a Length-of-day control | `weather.js`, `stage.js`, `page.js` | 2026-12-23 |
| The world designer: a planet from scratch (star mass and age, starlight, eccentricity, mass, radius) through the SAME model as the real planets; eleven starters, a seeded random world, Remix of any real planet, worlds saved in the browser, a link that rebuilds the design exactly; the "your design" badge; the Checklist card (every planet); the Picture button | `designer.js`, `page.js`, `stage.js snapshot` | 2026-12-23 |
| Land masses: continent size (grain) and where the land sits (latitude bias) as controls, a land-mass census, three more world types | `geology.js`, `page.js` | 2026-12-23 |
| Page layout: planet picker in the hero, at-a-glance tiles over the view, ALL what-if and geography controls in a parameter rail beside the canvas (moved controls marked and counted) | `exoplanet.html`, `page.js` | 2026-12-23 |

## 2. Measured (pinned in the gates — do not tune toward or away)

- Earth today: 288 K, equator–pole 44 K, ice edge 70° (unasked), ~70 % ocean.
- EBM warm/frozen loop: a warm Earth freezes between S 0.80 and 0.79; a
  snowball melts between 1.00 and 1.02.
- Sun at ZAMS 0.716 L☉.
- Earth's future: the runaway starts ~+0.42 Gyr and ~256 bar of steam rises
  at ~1500 K. Since 2026-12-10 the water escapes at the XUV-driven energy-
  limited rate (ledger row 5): 0.6–0.7 m Myr⁻¹, so ~70 % of the ocean is still
  in the air at +2 Gyr and there is NO dry hothouse inside the window (it was
  ~90 Myr of steam, then 787 K / 49 bar at +2 Gyr, under the old rule ~35×
  too fast). A desert Earth (150 m of water) still dries, at ~+0.63 Gyr, and
  its hothouse is the gate's: 765 K / 41 bar at +2 Gyr.
- The Sun's XUV: saturated at 10⁻³ L_bol for 59 Myr (SOLVED from Ribas 2005's
  slope and today's 4.64 erg cm⁻² s⁻¹), then t^−1.23; within 2 % of the
  Ribas fit from 0.5 to 3 Gyr.
- Pressure following: the hothouse carries > 10× today's heat pole-ward; held
  at today's transport (the negative control) the equator–pole contrast is
  > 2.5× larger. Earth today's transport moves < 0.5 %.
- F2 tides (constant Q, `TIDAL` k₂/Q from model.js, unverified): Earth's
  e-damping time is ~1e11 Myr — its 0.0167 moves the flux < 1e-6 and heats
  nothing; TRAPPIST-1 b is FORCED (its free past e would exceed 0.5 within
  0.8 Myr) and heated at ~127 W m⁻² (T_int ~218 K); TRAPPIST-1 e forced at
  ~0.05 W m⁻²; Proxima b (e 0.1) free with τ_e ~4.8 Gyr, born at e ~0.27,
  flux ×0.91 at 100 Myr. Heat ≡ the orbital energy lost to O(e²) (the kernel
  holds τ at today's orbit while a moves by O(e²) — bounded at 8e² in the gate).
- F4 late impacts (Earth, seed 5, 120×60 grid): ~6300 basin-sized impacts
  (≥ 300 km as a lunar crater) after the surface freezes at 54 Myr, > 90 %
  before 1 Gyr; 8 boil the whole ocean, the first at 57 Myr (a ~355 km body),
  the last at ~280 Myr (~500 km); each rains back out in ~1–3 thousand years
  (the steam's net loss below the runaway limit). Earth/Moon impacts per km²:
  1.40 from focusing alone (v∞ 17 km/s, not tuned). The relief at 300 Myr is
  47 % ocean with the basins (93 % without — the basins swallow the water)
  and back to ~70 % by today (the 200 Myr survival time). Hadean basins on a
  hot planet relax faster than this model lets them — not modelled.
- F1 giant impacts (Earth, seed 5): four impacts of 3–14 % of the target's
  mass at 8.4–9.5 km/s, just above the mutual escape speed (v∞ ≈ 1 km/s at
  1 AU), 8×10³⁰–1.9×10³¹ J each, melting 28–79 % of the mantle (magma oceans
  530–1820 km deep); a Mars into a 0.9 Earth gives 2.2×10³¹ J and 76 % melt.
  Delivered surface water: ~1.1 Earth oceans for a planet formed dry with no
  wet impactor; ~43 % of assemblies draw one from beyond the snow line and
  end with up to ~34 oceans (the range IS the result).
- F3 migration (type I efficiency 0.1, α 10⁻³ — both assumed): Earth formed at
  ~1.13 AU (it barely moves); TRAPPIST-1 e at ~2.4 AU and b at ~4 AU, far
  beyond their star's 0.06 AU snow line, so built wet; a 51 Peg b-like hot
  Jupiter from ~37 AU and Jupiter from ~49 AU (pure type II, no Grand Tack).
  These starting distances are probably too far out — the type I/II rates
  are known to overshoot, and the published TRAPPIST-1 picture forms them
  near the snow line — so the numbers are an upper bound, and the page says
  "modelled". TRAPPIST-1 d–e and e–f read 3:2, f–g 4:3, c–d 5:3.
- Worker playback: p95 16.7 ms, worst 33 ms over 20 s on SwiftShader.
- The Sun through `star.js` (the check: the same rules on the IAU 2015 nominal Sun):
  G2, log g 4.438, 1.41 g/cm³, escape 617.7 km/s, rotation 26.1 d (fast–slow
  starts 25.7–26.5 d), Rossby 1.80, L_X 2.3×10²⁷ erg/s (observed range
  10²⁷–10²⁸; the β = −2 control over-predicts). The two independent saturation
  ends (spin route vs Johnstone's XUV) agree within 1.6× for 0.3–1.0 M☉:
  0.35 M☉ 1.05 vs 1.12 Gyr, 0.6 M☉ 0.23 vs 0.31, 1 M☉ 44 vs 59 Myr; at 0.15 M☉
  the spin route is about half (1.45 vs 2.73) — shown, not reconciled.
**Seasons (2026-12-23, `tests/exoplanet-seasons.mjs`; nothing fitted).** On
the calibrated Earth at 50° N a land column swings ±29.7 K, warmest 33 days
after the solstice; an open-ocean column ±3.4 K, 86 days after. Recalled real
values (unverified): ±15–25 K / ~30 d (Siberia ±30 K) and ±3–5 K / ~75 d — the
land is at the harsh end (no clouds, snow or soil moisture in the model). On
the page's own Earth geography (area means, coasts mixed): land ±13.6 K, sea
±4.5 K, largest ±30.5 K. The closed form equals an RK4 integration with the
full insolation to 0.5 %; the ground term equals a finite-difference
conduction column to 2 % (a one-skin-depth slab runs > 7 days late — the
control).

**Open on the seasons:** (1) no seasonal ice-albedo feedback (the anomaly sees
the annual mean's ice); (2) eccentric orbits: no distance seasons and time is
uniform in solar longitude; (3) the land's swing is not softened by snow,
cloud or soil moisture; (4) history frames carry no seasons (the worker's
frame bundle would have to ship the field); (5) the climate chart does not yet
draw the summer/winter envelope; (6) the EBM's annual mean itself has no
land–sea difference (surface albedo by surface type is the next physical
step); (7) row 50 below is unchecked.

**Weather (2026-12-23, `tests/exoplanet-weather.mjs`).** One factor (the
tropopause at 2.40 scale heights) is SOLVED so Earth's Hadley cell ends at 30°,
and the eddy wind is anchored at 15 m/s on Earth; nothing is fitted to rain.
MEASURED, pinned, never a target: Earth's three cells per hemisphere come out
unasked (belts 0–30–60–90°, Rhines width 32°); on three Earth-like seeds the
global rain is 0.86–0.97 m a year (Earth ~1.0), the latent heat 62–69 W m⁻²
(Earth ~80 — the model runs ~20 % dry), land rain 0.64–0.77 m, land runoff
0.16–0.21 m (Earth ~0.3), deserts 5–18 % of the land, cyclone-warm seas
23–28 %. A day of 6 h gives a 7.5° tropical cell and 6 belts beyond it; 96 h
or longer gives one cell per hemisphere. On a flat planted continent in the
westerlies the rain falls 691 → 177 → 64 mm from the windward coast inward
(776 mm everywhere without the march — the control), and a 3.5 km range is
wet to windward and dry behind (orography off is the control). Water is
conserved to 1e-9 in every case. The page's river network now follows the
runoff (Earth: 706 river reaches where the all-or-nothing rule drew 364).

**Habitat layer (2026-12-23, `js/exoplanet/habitat.js`, PURE — assumes NO life).** Three physical
statements per place: the share of the year the ground is between freezing and boiling AND moist
(a 15 cm soil bucket that rain fills, evaporation drains and snow tops up at the thaw; moist while
≥ half full, which in a steady state IS rain ≥ ½ potential evaporation — gated as an identity);
over the sea the ice-free share; and the usable light (Planck at the star's temperature as photons
in 400–700 and 400–1100 nm). MEASURED, nothing fitted: Earth-like worlds (three seeds) are thawed
and moist 31–40 % of the year on land (tropics ~80 %, middle latitudes ~20 % — short, because the
seasons model's continental winters are harsh), the sea 88–91 % ice-free, the lost time split
between cold and dryness; the Sun's visible share 36.6 % (2,277 µmol m⁻² s⁻¹); a 2,566 K star at
the same starlight gives 0.117 of Earth's visible photons (0.46 counting to 1100 nm). The bucket
moved Earth's land window by only +0.01 (kept: snowmelt and wet-season carry-over need it, both
gated with the no-storage control). New surface view "Habitat" (one hue for the window; never
thaws / never moist / past boiling / no water as categories; night side dimmed), a Habitat card,
and the hover readout. NEXT (owner's call, not built): potential biomes as a labelled what-if
switch, a ground-level sky view, habitat in "Through time" frames. Ledger row 52.

**The life what-if (2026-12-24, `js/exoplanet/biomes.js`, PURE; OFF by default, `?life=1`).** With
the reader's switch on: biome names from Köppen's lines on the warmest/coldest month and the
aridity classes, growth from the Miami model cut to zero where the habitat layer finds the ground
never thawed and moist, scaled by the star's usable photons (never above Earth's; the reader picks
400–700 nm or out to 1100 nm). MEASURED, nothing fitted: Earth-like worlds grow 646–812 g m⁻² a
year on land against Earth's ~800, 71–75 % of the land grows something, deserts 14–25 %;
TRAPPIST-1 e 4.7 g m⁻² (6.5 % of Earth's visible light, half its land in permanent night). The
globe draws foliage in natural colour only (cover from the growth; colour a guess from the star —
green at the Sun, toward black at a red dwarf; thinning in the cold and the dry season is
display), a pink chip marks the view, the Biomes card and the hover line are badged what-if. The
default page still never speaks of life. NOT built: sea life, a categorical biome map, biomes in
"Through time", the switch inside a saved design. Ledger row 53.

**The sky from the ground (2026-12-24, `js/exoplanet/sky.js`, PURE → `js/exoplanet/sky-view.js`, the "The sky from the ground" panel).** Tap the planet and stand there. Four things are computed, none of them painted: where the star is (spherical astronomy from latitude, the season's declination and the hour; on a locked planet from the place's angle to the substellar point) and how large (2·asin(R★/d)); the air's Rayleigh optical depth (hydrostatic column p/(g·m), Earth air's cross-section solved from its measured 0.097 at 550 nm, a per-gas factor, λ⁻⁴, thinned with the site's height at the model's scale height); the sky's light per wavelength — the star as a blackbody scaled to the planet's starlight, the direct beam, single scattering in closed form, and what is scattered again as an even glow sized so the ground receives the Eddington two-stream transmission; and the colour a human eye would record (CIE 1931 → sRGB), with Y in real units so the ground's light is in lux. The horizon is the grown terrain's elevation angle round the compass on the sphere. MEASURED, nothing fitted, pinned in the gate: 6500 K → (0.3134, 0.3235) against the known (0.3135, 0.3237); the Sun above the air 125 klx; Earth's zenith chromaticity (0.234, 0.233) — blue — and 104–120 klx on the ground; a 2,566 K star through one bar gives a tan sky (red over blue 2–3×) and ~3.6 klx on TRAPPIST-1 e; 92 bar of CO₂ is flagged thick, loses the star's disc and is even. NOT in it, said on the page: clouds, dust and haze (so Mars is a thin dark blue, not butterscotch, and Venus has no cloud deck), absorption (ozone, water, the star's own lines), twilight, refraction, relief narrower than a grid cell (~100 km), and any adaptation of the eye to the star's colour. The ground's hue is the globe's own surface colour (display); its lighting is the model's. History frames have no sky view.

**UI pass (2026-12-23).** Measured before/after at 1440×900 on Earth: the canvas started at
y = 519 and now at 313, with its buttons and the whole parameter rail on the first screen; the page
is 3,930 px tall instead of 6,640 (phone 9,670 instead of 16,580). A slider step cost ~1.2 s of
main thread (SwiftShader machine) and now ~70 ms: the drag state is an explicit flag (`S.live`,
set by a range `input`, cleared 200 ms after the last one or by `change`, then ONE full pass if
anything was held back) — the old "under 60 ms since the input" test was already false by the time
`recompute` reached the heavy fields, so nothing was ever deferred; the habitable-zone chart
re-assessed all 24 featured planets on every redraw (now once); and a mass/radius drag keeps the
land already grown until the hand stops. Not done: tabs for the analysis cards, a settings search,
real-GPU check of the look.

**The designer (2026-12-23).** A design is plain data and adds no physics. Its star is a
main-sequence star of the chosen mass read between the seven REAL catalogue stars the star
swap already uses (log-interpolated: TRAPPIST-1 0.089, Proxima 0.12, GJ 887 0.49, HD 219134
0.81, the Sun, υ And A 1.27, KELT-19 A 1.62 M☉) — no mass–luminosity law was typed, so there
is no new ledger row; the cost is a wide gap (0.12–0.49 M☉, flagged on the page) and that each
anchor is one star with its own age and composition (υ And A is already 1.63 R☉). The orbit is
set by starlight and the distance comes from `model.js instellation`, so a new star keeps the
planet's light. Numbers are held to six significant figures so the design in memory IS its
link. The checklist's cut-offs (10 % / 50 % of the surface for "partly" / "yes") are reading
aids, not physics. **Open on the designer:** (1) one planet only — no designed siblings or
moons; (2) Teff and radius cannot be set apart from the mass (no evolved or young stars);
(3) saved worlds live in this browser only (no account sync); (4) no colour or palette
choices — the surface colours stay the model's; (5) a starter's numbers were picked by hand.

**Open on the weather:** (1) the moisture length (2,000 km) and the recycled
share (0.65) were CHOSEN so an equatorial continent stays wet to ~3,000 km —
they are not derived, and row 51 is unchecked; (2) no monsoon (the rain belt
moves by 0.4 × the tilt, the same over land and sea); (3) Held–Hou is known to
under-predict how the cell widens with warming, and the Rhines belts use one
eddy-speed scaling; (4) a fast-turning locked planet's east–west jets are
flagged, not drawn; (5) the unknown day length of every exoplanet is an
ASSUMED 24 h (a slider) — the largest single uncertainty in this layer;
(6) history frames carry no weather (their rain is still all-or-nothing);
(7) clouds do not feed back on the climate's albedo; (8) no ocean currents,
so west and east coasts differ only by the wind; (9) storms are named where
their ingredients exist, never simulated.

## 3. Open (ranked roadmap, rewritten 2026-12-11)

Done since the last ranking: the escape rebuild, the M-dwarf XUV saturation
(0b-a), F1–F5 (formation and dynamics, §3a), S1–S3 (the star, §3b), the
browser spec in CI. The old item list is kept in git history.

**Near term — correctness first**
1. **Finish the ledger (§4).** Read the arXiv preprint for each remaining
   row, newest features first: `TIDAL` k₂/Q (row 35), the impact rows (36),
   accretion / Schlichting 2015 (37), migration C_TYPE_I and α (38), the
   ε pattern finding (row 21, 0b-b). A row that fails gets REBUILT the way
   the escape was, not nudged.
2. **Per-star limb darkening for transits.** Claret's tables (TESS 2017,
   Kepler 2011) are the source; fetch on a networked machine into a baked,
   sha-pinned file under `data/exoplanets/`, read by `transit.js` per star
   (interpolated in Teff, log g), with today's `LIMB` as the fallback and the
   gate's control. Then compare the drawn star's grey law against it.
3. **Spin and activity below 0.15 M☉.** A fully-convective spin-down law
   (e.g. Matt et al. 2015 / Garraffo et al. 2018 — check on arXiv) so
   TRAPPIST-1 and Proxima get a modelled spin, Rossby number and spots.
4. **A better main-sequence lifetime** for M dwarfs (a published fit, or
   stellar-track ages from Baraffe 2015 on arXiv), replacing 10·M^−2.5 below
   ~0.75 M☉.
5. **Initial rotation as a reader's choice** (slow / medium / fast rotator)
   feeding BOTH the spin card and Johnstone's XUV curve — they are the same
   physical choice and should move together.

**The star, continued (§3b)**
6. **Flares** — a flare-frequency distribution scaled with activity (a
   published one, read and checked), drawn on the stage and fed to the
   atmosphere's erosion; until a law is read, no flares are drawn.
7. **S4 · Beyond the main sequence** — subgiant brightening, the red-giant
   branch with Reimers mass loss, orbits widening as the star loses mass,
   engulfment, the white dwarf; extends the history's future window.
8. **S5 · The star's wind at the planet** — a Parker wind from the star's
   mass, radius and coronal temperature, its pressure at the planet, a dipole
   magnetopause standoff, CME rate with flare rate; connects to the site's
   space-weather kernels (reuse, never fork: `js/geomag/geospace.js`'s Shue
   boundary, the flux-rope work).

**The planet, continued**
9. **One steam model** — the early magma ocean above the runaway uses
   `steam.js`, so both steam phases are one physics.
10. **Abiotic oxygen** — the O₂ the escaping hydrogen leaves (Luger & Barnes
    2015), a diffusion limit at low XUV, an efficiency falling at high flux.
11. **Carbonate breakdown in a hot crust** — the last "not modelled" item on
    the hothouse path.
12. **Clouds and vegetation from the climate** — replacing the invented
    clouds; plants where it is wet and temperate; both labelled modelled.
13. **Impactor water and CO₂** delivered and eroded by the late bombardment.
14. **Spin evolution** (despinning, not just the lock time).

**Look and feel**
15. **A real-GPU look check** of the planet, the star close-up, the history
    playback and the dynamics drawing — none has been seen off SwiftShader.
16. **The star in the planet view** — spots and limb on the sky-star at its
    true angular size, and the planet lit by the star's limb-darkened disc
    (matters for close-in M-dwarf planets, where the star is degrees across).

### 3a. Formation and dynamics (designed 2026-12-10, not built)

Today `formation.js` `assembly()` draws 2–5 random giant impacts with random
mass fractions and a period-scaled assembly time; nothing moves the orbit and
nothing hits the planet after the last giant impact. Five phases, each a PURE
kernel with a node gate, identities as the oracle and a negative control, and
each feeding the existing history through ONE seam (no physics in the page):

- **F1 · Accretion as events with physics — BUILT 2026-12-11** (`accretion.js`).
  formation.js still decides WHEN the giant impacts fall and each impactor's
  share; this kernel gives each one a target (the planet as assembled by
  then), a speed (mutual escape + v∞ = e·v_K), a sin 2θ angle, an energy
  (½μv²), a melt fraction and magma-ocean depth, and an atmosphere loss
  (Schlichting et al. 2015, recalled). The WATER the planet is built with is
  an output: wet if it formed beyond the snow line (F3 decides), plus any
  impactor drawn from beyond it — a wide range, printed. The calibrated
  water ledger stays the default; "what its impacts delivered" is a new
  starting condition. NOT changed: the magma ocean's duration (still the
  schematic; only its depth is now computed). Gate `tests/exoplanet-accretion.mjs`.
- **F2 · Orbital evolution — BUILT 2026-12-11** (`orbit.js`). Constant-Q tides
  damp e at fixed a(1−e²) (the planet's spin is assumed synchronous, so the
  orbit's angular momentum is conserved alone); the history's S(t) carries the
  orbit-averaged factor [(1−e²)/(1−e_now²)]^{3/2} (exactly 1 for a circular
  orbit); tidal heating enters the climate as an extra internal flux once the
  planet is locked. A free past e above 0.5 means today's e is FORCED (held,
  something keeps pumping it — not modelled). The spin evolution (lock time as
  a consequence) is NOT built: the existing lock time is kept. Gate
  `tests/exoplanet-orbit.mjs` (+ two history checks: e = 0 is bit for bit,
  heating off is the negative control).
- **F3 · Migration — BUILT 2026-12-11** (`migration.js`). Type I
  (Tanaka et al. 2002 on a minimum-mass disk, efficiency 0.1) or type II
  (viscous, α 10⁻³, slowed by the planet's inertia) once Crida et al. 2006's
  gap criterion holds; integrated BACKWARD from today's orbit while the gas
  lasts, so the catalogue is never moved and the starting distance decides
  the water (F1). S(t) in the gas era carries (a_now/a(t))² — after the gas
  is gone the history is bit-identical to the no-migration one (gated).
  Resonances are an INTERPRETATION of today's period ratios. NOT modelled:
  the disk's inner edge, outward migration, scattering. Gate
  `tests/exoplanet-migration.mjs` (the backward drift re-integrated forward
  lands on today's orbit).
- **F4 · Late impacts through time — BUILT 2026-12-11** (`impacts.js`). The
  Moon page's chronology (`chronologyN1`, from the system's birth) and
  production function (continued past 200 km by its own slope, cut at SPA's
  2500 km) give the flux; each lunar crater is turned back into its impactor
  and that impactor hits the planet through the Chicxulub page's laws (D_c
  rescaled by 1/g exactly; Earth's craters ARE the Chicxulub page's); per-area
  focusing (1 + v_esc²/v∞²); a quarter of the energy boils water, which rains
  back out at the steam limit's net loss (never above the runaway). Seeded
  (reader's seed + 🎲, or off); basins ≥ 300 km lunar are listed, 100–300 km
  counted; craters are stamped on the relief with saturation (deepest cavity /
  highest rim wins) and fade with an assumed survival time. NOT modelled:
  water/CO₂ delivered or air eroded, Hadean basin relaxation, another star's
  debris (the Solar System's is applied — disclosed). Gate
  `tests/exoplanet-impacts.mjs` + a history check with impacts off as the
  negative control.
- **F5 · Seeing it — BUILT 2026-12-11** (`trajectory.js` PURE → `history-frame.js
  epochDynamics` → `stage.js`, which computes nothing). Each frame carries the
  orbit's size and shape then (k = a(t)/a_drawn, e(t) — migration in the gas
  era, tidal rounding after it; the planet rides that ellipse), in the gas era
  the migration track (gold dashed ring where it formed, blue dashed snow line,
  a gold spiral whose RADII are the kernel's a(t) and whose few turns are a
  display choice, disclosed), and at an impact the incoming two-body conic
  (60 contact radii, speed and angle at contact gated; its ORIENTATION is
  illustrative). The stage frames the whole track with a one-shot flight when
  the needed extent changes (never held). The chart's impacts row was F4.
  Gate `tests/exoplanet-trajectory.mjs` + a frame check in the history gate +
  the browser spec (track drawn in the gas era, path drawn at a giant impact).
All five built 2026-12-11 (F2, F4, F1, F3, F5 in that order).

### 3b. The star (designed 2026-12-11; S1–S3 built, S4–S5 open)

The host star becomes part of the simulation. Every phase keeps the rule that
the Sun is the check: anything the star kernel says about a star, it says about
the Sun too, and the Sun's column must come out as the Sun.

- **S1 · The star card — BUILT 2026-12-11** (`star.js` PURE → page "The star"
  panel). Class (Harvard bands from Teff; the catalogue's type shown when it
  has one), gravity, density, escape speed, age and main-sequence fraction,
  where it gives Earth's sunlight, spin, Rossby number, X-ray ratio and
  luminosity, and the XUV ratio the water escape uses. TWO TURNOVER TIMES ON
  PURPOSE: spin-down reads Barnes & Kim 2010's global τc (the one Barnes 2010
  was fitted with), activity reads Wright 2011's eq. 11 (the one their
  Ro–R_X fit used). Refused, never extrapolated: spin below 0.15 M☉ or above
  1.25 M☉ (outside the τc table), activity outside 0.09–1.36 M☉. Gate
  `tests/exoplanet-star.mjs` (9) + the browser spec (the Sun's card; Proxima
  refused).
- **S2 · Draw the star from the kernel — BUILT 2026-12-11** (`star.js`
  `limbRGB` / `STAR_LIMB_GLSL` / `starLook` → `stage.js` STAR_FS). Limb
  darkening is sun.html's grey-atmosphere Eddington–Barbier law
  (`js/sun-disc.js limbDarkeningEB`, IMPORTED) per colour channel at the
  star's own temperature, its GLSL GENERATED from sun-disc's constants and
  transliterated back by the gate — so a cool star darkens more and reddens
  at the limb. MEASURED on the Sun it over-darkens by ~9 % at μ = 0.5 / 550 nm
  (0.667 vs Neckel & Labs 0.731, pinned), so it only DRAWS the star: the
  transit keeps `LIMB` (Claret's tables via VizieR were refused on
  2026-12-11 — open). The star turns at its MODELLED spin period, and spots
  are a disclosed DISPLAY of its X-ray activity (log scale from a decade below
  the Sun's level to saturation; the Sun ~0.25; invented pattern at ±10–40°);
  a star outside the spin/activity laws (A stars, TRAPPIST-1, Proxima) is
  drawn without spin or spots — the browser gate's negative control. History
  frames draw the star AT THAT AGE (a young Sun spins fast and is spotty).
  The stage's star gain is 1 (×1.6 clipped the limb and the spots white).
  Not built: flares (no verified rate law yet).
- **S3 · Swap the star — BUILT 2026-12-11** (`star.js` `STAR_PRESETS` +
  `swapStar` → the star panel's "Swap the star" row, `?star=&starmode=`).
  Seven presets, each a REAL catalogue star read BY NAME (the Sun, KELT-19 A
  A8 V, υ And A F8 V, HD 219134 K3 V, GJ 887 M1 V, Proxima M5.5 V, TRAPPIST-1
  M8 V) — no value typed. KEEP THE SUNLIGHT moves the planet to a·√(L/L₀) so
  S is EXACTLY unchanged (gated identity); KEEP THE ORBIT holds a and the
  light changes. The year is re-derived (Kepler III, new mass). The system
  keeps its own age unless that is past the new star's main-sequence life
  (an A star at 4.57 Gyr is dead), then the star's own catalogued age, else
  half its life — and the panel says which. Everything downstream (climate,
  tides, XUV escape, the history) follows because the swapped star is the
  kernel's INPUT; temperature and age are badged what-if and the siblings
  are hidden (their orbits belonged to the old star). Gates: 4 node checks
  (keep-orbit around TRAPPIST-1 is the negative control) + the browser spec.
- **S4 · Beyond the main sequence.** Subgiant brightening, the red-giant
  branch, mass loss (Reimers), orbits widening as the star loses mass, and
  engulfment where the star's radius reaches the planet; then the white dwarf
  and its cooling. The history's future window extends past +2 Gyr for stars
  near the end of their lives.
- **S5 · The star's wind at the planet.** A Parker wind from the star's mass,
  radius and activity (coronal temperature from the X-ray ratio), the pressure
  it puts on the planet, a magnetopause standoff for a dipole field, and CME
  rate scaled with flare rate — the space-weather side of habitability.
- Open for S1: spin for stars below 0.15 M☉ (TRAPPIST-1, Proxima) needs a
  fully-convective spin-down law; the main-sequence lifetime is 10·M^−2.5 and
  is rough outside ~0.75–3 M☉ (late M dwarfs read thousands of Gyr).

## 4. Verification ledger

Status: `false` = written from memory; `search` = confirmed in a search result
that quotes the source (the Chicxulub convention); `true` = read from the
source itself. A row moves only with its evidence written here and the flag
changed in the code in the SAME commit. A number that turns out wrong is fixed
in the code, the gates re-run, and the measured results in §2 re-measured.

Paper hosts reachable from the build sandbox (2026-12-09): core.ac.uk and
pmc.ncbi.nlm.nih.gov answer; arXiv, ADS, Nature, IOP and UW are blocked.

| # | Module · key | Value used | Source | Status | Evidence |
|---|---|---|---|---|---|
| 1 | steam · limit | 282 W m⁻² | Goldblatt et al. 2013; Kopparapu et al. 2013 | search | the abstract's 282 W m⁻², quoted in search results; the paper's max absorbed flux 294 → 286 (published correction) is not used |
| 2 | steam · window | T_w 1500 K (1400–1600) | Goldblatt & Watson 2012 (~1400 K); Goldblatt et al. 2013 (~1600 K) | search | the two sources disagree by 200 K; 1500 is the midpoint, the plateau moves ~1:1 with it and the page now prints the range |
| 3 | steam · emissivity, thick column | 0.5, 1 bar | model choices | n/a (choices) | plateau insensitive: 100 W m⁻² moves T < 1 K (gated) |
| 4 | model · habitableZone | Kopparapu Seff(Teff) quartics | Kopparapu et al. 2013 (+erratum) | search | Sun-star terms READ in Kasting, Kopparapu et al. 2014 (PNAS, PMC4156685): 1.78 / 1.04 / 1.01 / 0.35 / 0.32, all five match (gated); runaway and recent-Venus a-terms quoted from a reproduced Table 3; **b, c, d terms still unchecked** — the cool-star edges rest on them |
| 5 | formation · escape | energy-limited 9·ε·F_XUV/(4ρ_w g R), ε 0.15; F_XUV from the star's own XUV history (rows 32–34) | Luger & Barnes 2015 form | false (ε, and the H-only loss, are from memory) | **REBUILT 2026-12-10** after the check failed: the old 26.2 m Myr⁻¹ × S rule was ~35× fast and followed the wrong light. The new law is gated as a closed form against ε π R³ F/(GM) built from G and M, gives 0.79 m Myr⁻¹ for Earth at today's solar XUV, and the old rule is its negative control. Consequence (emergent, not tuned): Earth's oceans boil from ~+0.42 Gyr and ~70 % are still in the air at +2 Gyr; no dry hothouse inside the window. Not modelled: the oxygen left behind (abiotic O₂), a diffusion limit, ε varying with flux |
| 6 | carbon · forcing | ΔF = 5.35 ln(C/C₀) | Myhre et al. 1998 | search | IPCC TAR WG1 Table 6.2, citing Myhre et al. 1998b |
| 7 | carbon · weathering | β ≈ 0.3, T_e ≈ 13.7 K | Walker, Hays & Kasting 1981 | search | both quoted by later papers citing WHAK; 13.7 K includes the runoff term (17.7 K without); original not read; sea-floor term unchecked |
| 8 | carbon · outgassing | e-folding ~2.5 Gyr | parameterisation | false | searched 2026-12-10: later papers confirm the exponential-decline FORM anchored on today's rate, but no result quoted a time scale; Sleep & Zahnle 2001 itself not reached |
| 9 | carbon · accumulation | 6×10¹² mol yr⁻¹ (was 7); moles→bar DERIVED | Marty & Tolstikhin 1998 | search | global magmatic CO₂ 6 (4–10)×10¹² mol/a quoted in search results; the remembered '1 bar ≈ 2×10²⁰ mol' was neither convention (1.80×10²⁰ trace in air, 1.18×10²⁰ pure CO₂) and is now exact (`pressureFromMoles`, gated with its round trip, both slopes and 280 ppm ≡ 603 GtC). **Value changed**: the dry hothouse fills ~1.5× faster — Earth at +2 Gyr 740 K / 32 bar → 787 K / 49 bar |
| 10 | stellar · gough | L = L☉ / (1 + 0.4(1 − t/t☉)) | Gough 1981 | search | same form, β = 2/5, t☉ 4.57 Gyr in Feulner 2012 and a helioseismology review |
| 11 | stellar · zams | 40 Myr · M^−1.4 | PMS track fit | false | searched 2026-12-10: Baraffe et al. 2015 (A&A 577, A42) has the tracks but its host and arXiv are blocked; no result quoted a contraction time; 2026-12-11: ~40 Myr for the Sun is a common estimate (25–50 Myr by ZAMS definition) — the M^−1.4 scaling is still unchecked |
| 12 | stellar · lifetime | 10 Gyr · M^−2.5 | textbook | search | 2026-12-11: τ* ≈ 1.0×10¹⁰ yr (m/M☉)^−2.5 quoted for 0.75–3 M☉ (arXiv 1606.08448); other slopes below 0.75 and 0.25 M☉ — an approximation there |
| 13 | formation · disk | ~3 Myr | Haisch, Lada & Lada 2001 | search | 2026-12-11: reviews attribute a mean disk lifetime ~3 Myr (large dispersion) and a ~6 Myr maximum to Haisch, Lada & Lada 2001 |
| 14 | formation · assembly | 10–100 Myr at 1 AU | Chambers 2004 | search | 2026-12-11: Earth’s last giant impact ~30–150 Myr after CAIs; 56 % of N-body Earth analogues within 50 Myr, 75 % within 100 Myr (arXiv 1511.03663). The ∝-period scaling is ours, unchecked |
| 15 | formation · magma | type I ~Myr, type II ~100 Myr | Hamano, Abe & Genda 2013 | search | 2026-12-11: the abstract — type I solidify within several Myr and keep their water; type II last up to ~100 Myr; split near 0.75 AU |
| 16 | formation · degassing | most at solidification, rest ~0.5 Gyr | schematic | false | |
| 17 | ebm · calibration targets | 288 K, 44 K contrast | | false | |
| 18 | model · calibration | Bond albedo + mean T of Venus/Earth/Mars | NASA fact sheets | search | 2026-12-11: NASA — Venus 737 K, Earth 15 °C, Mars −65 °C = 208 K (CORRECTED from 210); Bond albedo Earth 0.306, Mars 0.250; Venus 0.76 lies between two fact-sheet copies (0.75, 0.77) |
| 19 | model · massRadius | Forecaster mean relation | Chen & Kipping 2017 | false 2026-12-11: the 2.0 (+0.7/−0.6) M⊕ Terran break is quoted; the exponents were not (arXiv blocked) |
| 20 | model · rockyRadius | R ∝ M^(1/3.7) | Zeng, Sasselov & Jacobsen 2016 | search | 2026-12-11: R/R⊕ = (1.07 − 0.21 CMF)(M/M⊕)^(1/3.7), 1–8 M⊕; prefactor 1.00 at Earth’s CMF; Valencia 2006 gives M^0.267–0.272 |
| 21 | model · redistribution | ε, day/night | Cowan & Agol 2011 | false | 2026-12-11: FINDING — Cowan & Agol’s day-side law T_d ∝ (2/3 − 5/12 ε)^¼ was confirmed, but the page does NOT use it: its ε pattern T⁴ = T_s⁴(ε + (1 − ε)w) is its own area-mean-preserving law. The citation was relabelled to say so; the pattern itself has no source |
| 22 | model · tidalLock | despinning timescale | Gladman et al. 1996 | search | 2026-12-11: τ_lock = ω a⁶ I Q/(3 G M² k₂ R⁵) attributed to Gladman 1996 (arXiv 1407.1214) — the form used; TIDAL’s k₂, Q, α and spin are unchecked |
| 23 | model · shoreline | I ∝ v_esc⁴ | Zahnle & Catling 2017 | search | 2026-12-11: I ∝ v_esc⁴ quoted — drawn by eye on Solar System bodies (energy-limited would be v_esc³√ρ); a 2025 test finds p ≈ 5.9 |
| 24 | model · stellarMR | R ∝ M^0.8 / M^0.57 | textbook | search | 2026-12-11: exponents 0.80 below 1 M☉ and 0.57 above, quoted in arXiv 1407.2281 from Kippenhahn & Weigert / Salaris & Cassisi |
| 25 | model · rockMelt | basalt solidus ~1400 K | | search | 2026-12-11: Hirschmann 2000 peridotite solidus 1120.7 °C = 1394 K at the surface (a later fit lowers it ~35 K). The label said basalt; it is mantle rock — relabelled |
| 26 | model · blackbody | CIE 1931 analytic fits | Wyman, Sloan & Shirley 2013 | false 2026-12-11: the paper (JCGT 2(2), 2013) exists and fits CIE XYZ with multi-lobe Gaussians; its hosts are blocked, so the coefficients are unread |
| 27 | model · giantColours | cloud classes by T | Sudarsky et al. 2000/2003 | false (colours illustrative) | |
| 28 | geology · DENSITY | 3.3 / 2.8 / 2.9 / 1.03 g cm⁻³ | | search | 2026-12-11: the standard Airy teaching set 2.8 / 2.9 / 3.3 / 1.03 g cm⁻³ (oceanic 2.89 ± 0.04, Nature 1984); published averages span 2.6–3.4 — a simplification |
| 29 | geology · STRENGTH_CAP | 10 km × g⊕/g | rock strength / ρg | false | |
| 30 | evolution · orogen / growth / reorg | τ 150 Myr; growth curve; 150–300 Myr | schematic | false | |
| 31 | transit · LIMB | u1 0.44, u2 0.23 | Sun-like visible | false 2026-12-11: no search result printed a solar quadratic pair; Claret 2011 / Sing 2010 are the tables to read (blocked) |
| 32 | stellar · xuvSun | F(t) = 29.7 t^−1.23 erg cm⁻² s⁻¹ at 1 AU; today 4.64 | Ribas et al. 2005 | search | fit and present-day value quoted in search results citing Ribas 2005; 29.7/4.64 = 6.4 matches the normalised 6.40 t^−1.23 of a 2006 MNRAS letter; original not read. The model passes through 4.64 exactly and within 2 % of the fit 0.5–3 Gyr (gated) |
| 33 | stellar · xuvSaturation | L_XUV/L_bol = 10⁻³ while saturated | Jackson et al. 2012; Pizzolato et al. 2003 | search | ~10⁻³ for Ro < 0.1 and 10^(−3.2±0.3) quoted in search results; applying the X-ray ratio to the whole 1–1200 Å band is the model's choice. The Sun's saturation time is SOLVED from rows 32–33 (59 Myr), not typed |
| 34 | stellar · xuvSatMass | medium-rotator saturation age, digitised: 4.48 Gyr at 0.1 M☉, 1.12 at 0.35, 0.505 at 0.5, 0.305 at 0.6; log-log to the Sun's solved 59 Myr; M^−1.4 above 1 M☉ | Johnstone, Bartel & Güdel 2021 (A&A 649, A96), Fig. 10 | true | 2026-12-11: READ — the arXiv preprint (2009.07695) became reachable; its Fig. 10 green curve was digitised from a 200 dpi render with the axis ticks located in pixels (the axis is log below 1000 Myr, linear above). The text agrees: "by 1 Gyr most stars > 0.4 M☉ … are unsaturated; by 5 Gyr almost all … except ~0.1 M☉". FIXED: the old M^−1.4 law gave 0.26 Gyr at 0.35 M☉ (the gate's negative control). Ours, not the paper's: the Sun's 59 Myr (the paper's medium 1 M☉ is 23 Myr), the 0.6–1 M☉ join, the >1 M☉ slope, and a single (median) rotator — slow/fast span ~0.6–1.3× at 0.35 M☉ and ~0.25–1.7× at 0.5 M☉ |
| 35 | orbit · tides | constant-Q e-damping and heating (Goldreich & Soter 1966 form) with model.js k₂/Q | from memory | search | 2026-12-11: Goldreich & Soter’s (21/2) n (k₂/Q)(M*/Mp)(R/a)⁵ confirmed via arXiv 2110.05628’s τ_e = (4/63)(Q′/n)(Mp/M*)(a/R)⁵, Q′ = 3Q/2k₂ — first order in e. The 0.5 free/forced threshold is ours |
| 36 | impacts · bombardment | v∞ 17 km/s at 1 AU ∝ orbital speed; 25 % of the energy boils water; survival 200 / 1000 / 4000 Myr; impactor density 2500 | from memory (Sleep et al. 1989 for the ocean-boiling scale) | false | the Earth/Moon ratio 1.40 it implies is the textbook ~1.4 (also from memory); nothing searched yet 2026-12-11: published Earth/Moon per-area factors span 1.3–1.8 (arXiv 0907.4104, 1503.03885, 1402.5490) — 1.40 is inside, not quoted |
| 37 | accretion · giant impacts and water | e 0.03; 30 % of the energy heats the mantle; water 5×10⁻⁴ / 10 %; 15 % of impactors from beyond the snow line; half the water at the surface | from memory | false | nothing searched; the Moon-forming energy 10³¹–10³² J is the only cross-check (also from memory) |
| 38 | migration · disk and rates | h/a 0.033 a^¼; Tanaka 2002 type I with efficiency 0.1; α 10⁻³; disk edge 50 AU × M* | from memory | false | nothing searched; the efficiency and α are free choices the result depends on |
| 39 | accretion · atmosphere loss | 0.4x + 1.4x² − 0.8x³ | Schlichting, Sari & Yalinewich 2015 | search | 2026-12-11: the arXiv 1406.6435 abstract — isothermal atmosphere (0.4x + 1.8x² − 1.2x³ adiabatic) |
| 40 | accretion · snow line | 2.7 AU √(L/L☉) | Hayashi 1981 | search | 2026-12-11: a_ice = 2.7 (L*/L☉)^½ AU quoted (the 170 K line); later disk models put the Sun’s nearer 1–2 AU |
| 41 | migration · MMSN | Σ = 1700 (a/AU)^−1.5 g cm⁻² | Hayashi 1981 | search | 2026-12-11: quoted as Hayashi’s minimum-mass nebula (Weidenschilling 1977 ~4200); later models are more massive |
| 42 | migration · gap | (3/4)H/R_H + 50/(qRe) ≤ 1 | Crida, Morbidelli & Masset 2006 | search | 2026-12-11: written so by Malik et al. 2015; it neglects migration |
| 43 | star · IAU nominal Sun | R 6.957e8 m, L 3.828e26 W, Teff 5772 K, GM 1.3271244e20 | IAU 2015 Resolution B3 (Prša et al. 2016) | true | 2026-12-11: READ on arXiv 1510.07674 (the resolution's constants block and endnotes 4–5) |
| 44 | star · turnover (spin-down) | global τc per mass, 0.15–1.25 M☉ | Barnes & Kim 2010, Table 1 | true | 2026-12-11: READ on arXiv 1104.2350; column "Global τc (d)" copied (`TURNOVER_BK10`) |
| 45 | star · spin-down law | t = (τ/kC)ln(P/P0) + (kI/2τ)(P² − P0²), kC 0.646, kI 452, P0 0.12/1.1/3.4 d | Barnes 2010 | search | 2026-12-11: form and constants quoted by later papers (CoRoT 2012 Eq. 6, M48 2015); Barnes & Kim (read) give kC 0.65 at solar mass; the 2010 paper was not reachable |
| 46 | star · turnover (activity) | log τ = 1.16 − 1.49 log M − 0.54 log² M, 0.09–1.36 M☉ | Wright et al. 2011, eq. 11 | true | 2026-12-11: READ on arXiv 1109.4634 §5 |
| 47 | star · activity law | log R_X,sat −3.13 at Ro ≤ 0.13; R_X ∝ Ro^−2.70 | Wright et al. 2011 | true | 2026-12-11: READ on arXiv 1109.4634 (§3, §3.1.1); their −2.18 all-sample fit over-predicts the Sun 2–3× (the gate's negative control uses −2) |
| 48 | star · spectral bands | Harvard class by Teff (O > 30 000 K … M 2400–3700 K) | textbook | false | from memory; the subclass is a linear position in the band, approximate |
| 49 | star · Sun's rotation | ~25 d equator to ~35 d poles, Carrington 25.38 d | textbook | false | from memory; used only as the Sun's comparison band |
| 50 | seasons · heat capacities and mixing | 50 m mixed layer; water ρc 4.1e6, soil ρc 2.0e6 J m⁻³ K⁻¹; soil κ 1e-6 m² s⁻¹; air mixing 800 km; cap at 0.7 of the mean | textbook orders of magnitude | false | from memory; the mixed-layer depth and the mixing length are assumptions the land/sea contrast near coasts depends on |

| 51 | weather.js · circulation, evaporation, rain, classes (`WX`, `EARTH_WX`) | Held–Hou φ_H = √(5R/3); Rhines width π√(U/β); Earth's cell edge 30° and eddy wind 15 m/s (the two calibration targets); friction 3e-5 s⁻¹; surface net radiation 0.41 of absorbed sunlight; Priestley–Taylor α 1.26; Budyko's curve; moisture length 2,000 km, vapour scale height 2.5 km, recycling 0.65; rain belt shift 0.4 × tilt; UNEP aridity 0.2 / 0.5 / 0.65; Köppen 18 °C; cyclone sea 26.5 °C and 5° latitude; Earth's land runoff 0.3 m/yr | Held & Hou 1980; Rhines 1975; Priestley & Taylor 1972; Budyko 1974; Trenberth, Fasullo & Kiehl 2009; Gray 1968; UNEP 1992 | false | every number from memory; the moisture length and recycling were chosen by look (see "Open on the weather") |
| 52 | habitat.js · moisture threshold, soil bucket, light bands (`HAB`) | moist while the ground holds ≥ 0.5 of the air's demand (rain ≥ 0.5 × potential evaporation in a steady state); 15 cm soil bucket; photosynthetic band 400–700 nm, wider band 400–1100 nm | FAO length-of-growing-period rule; Manabe 1969; McCree 1972; Kiang et al. 2007 | false | from memory; the threshold decides where "moist" ends, so the dry share of the lost time moves with it |
| 53 | biomes.js · the life what-if (`BIO`, `FOLIAGE`) | Miami model NPP = min(3000/(1+e^(1.315−0.119T)), 3000(1−e^(−0.000664P))); Köppen lines 0 / 10 / 18 / −3 °C; no Earth-like photosynthesis above a 50 °C warmest month; Earth's land mean ~800 g m⁻² yr⁻¹; foliage colour by star temperature | Lieth 1975; Köppen; Kiang et al. 2007 | false | from memory; a WHAT-IF, off by default — the foliage colour is display, not a result |
| 54 | sky.js · the sky from the ground (`SKY`) | Rayleigh optical depth of Earth's air 0.097 at 550 nm (the anchor; the cross-section 4.5e-31 m² is solved from it); per-gas factor H₂/He 0.21 · H₂O 0.75 · air 1 · CO₂ 2.6; λ⁻⁴; single scattering I = F·P/4π·μ₀/(μ₀−μ)·(e^(−τ/μ₀) − e^(−τ/μ)); Eddington transmission (2/3 + μ₀ + (2/3 − μ₀)e^(−τ/μ₀))/(4/3 + τ); CIE 1931 observer as the Wyman–Sloan–Shirley 2013 multi-lobe fit; 683 lm/W; XYZ → sRGB matrix | Bodhaine et al. 1999; Chandrasekhar / any radiative-transfer text; Wyman, Sloan & Shirley 2013; IEC 61966-2-1 | false | from memory. Checked only by consequence (gated, nothing fitted): 6500 K and 2856 K blackbodies land within 0.002 of their known chromaticities, a 5772 K blackbody at 1361 W m⁻² gives 125 klx (measured ~128), the single-scattering form equals a numerical integration, Earth's zenith is blue and its low Sun red. The per-gas factors and the even shape of the again-scattered glow are the weakest parts |

Progress: 31 of 54 rows checked (2026-12-11: rows 12–15, 18, 20, 22–25, 28, 35, 39–42 — row 18 DID change (Mars 210 → 208 K), rows 21 and 34 are recorded FINDINGS; 2026-12-09: rows 1, 2, 4, 6, 7, 10 — none needed its value changed; 2026-12-10: row 9, which DID — see its evidence; rows 32, 33 the new XUV history). Row 5 was checked, FAILED, and is now REBUILT (an XUV-driven energy-limited law); its ε stays `false`, the XUV inputs it now rests on are rows 32–33 (checked) and 34 (not). Rows 8, 11, 12 were searched without a source quoting the number. Since 2026-12-10 PubMed Central answers with a CAPTCHA, so no full text is readable from the sandbox. `tests/exoplanet-model.mjs` fails if this ledger's count of checked rows and the code's disagree, and on any checked row without evidence.

Order of work: rows 1, 2, 4, 5 (they set the runaway and steam phases), then
6–12 (the carbon cycle and the star's history, which set the whole time line),
then the rest.

## 5. Testing

- **Node gates (CI `exoplanet-kernels.yml`, job `kernels`)**: `exoplanet-model`
  29 · `exoplanet-ebm` 14 · `exoplanet-geology` 19 · `exoplanet-transit` 9 ·
  `exoplanet-history` 35 — 106 checks.
- `exoplanet-seasons` 12 (2026-12-23).
- `exoplanet-weather` 16 · `exoplanet-geology` 20 (2026-12-23).
- **Browser (CI job `browser`, since 2026-12-09)**: `tests/exoplanet.spec.js`,
  12 tests, ~1.2 min on Chromium/SwiftShader. Until 2026-12-09 it ran only by
  hand.
- Not covered: real-GPU rendering; the coefficients themselves (the gates prove
  self-consistency, not that a recalled number is right — that is §4).
