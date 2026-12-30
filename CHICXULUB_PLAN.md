# Chicxulub reconstruction — status and next steps

*Written 2026-11-23, last section 2026-12-29 (§AI). Page: `chicxulub.html`. Kernels: `js/chicxulub/*`. Gates:
`node tests/chicxulub.mjs` (360 checks), `node tests/paleo-rotations.mjs` (23) and `tests/chicxulub-page.spec.js` (8).*

## 1. Where it stands

| Piece | State |
|---|---|
| Evidence table (59 rows, each saying how it was checked — §AC) | built |
| The planet of 66 Ma (one map for the land and the wave — §AD) | built |
| Forward scaling: crater, ejecta, quake, fireball, blast, tsunami, iridium | built — coefficients from memory |
| Backward: impactor posterior, escape hyperbola, orbit family by hour of day | built |
| Constraint lab: 7 fitted rows, 5 held out, sensitivities, stiff/loose directions | built |
| 3-D stage, one clock T−20 s → T+30 yr, planet view with four fronts | built — software-rendered only |
| The opening beside the asteroid, and the tsunami round the crater as one breaking front (§AH) | built |
| How the hole opens and falls in: the published iSALE-3D runs of Collins et al. 2020, read frame by frame, with the rock in section | built 2026-12-27 (§Z) — replaces the sketch |
| Climate: the output of a published soot run, by latitude, land and sea apart (§AI) | built 2026-12-29 — replaces the one-reservoir box; one run, one amount of soot |
| The years after on the planet and from the ground (§AI) | built — software-rendered only |
| … month by month, in three winters (soot, sulfur, dust), and the rise to orbit out of them (§AL) | built 2026-12-30 — software-rendered only |
| Earthquake (`seismic.js`): PREM arrival times, surface-wave ground motion and dynamic stress, antipodal focus, ripple on the stage | built 2026-12-14 — order of magnitude, coefficients from memory |
| Volcanism (`volcanism.js`): where the Deccan was, how hard it shook, the energy budget, three readings | built 2026-12-14 — interpretive; Deccan numbers from memory |

Current answer: a 13–21 km body at 13–25 km/s, 45–60° from the north-east,
with 5–20 % of its iridium in the global layer.

## 2. What limits it now (measured, in order of how much it matters)

1. **Nothing has been read from a paper.** 14 evidence rows and every scaling
   coefficient are from memory. A good fit means "consistent under these laws".
2. **The loosest direction is free by ×4.4** — size against speed against
   iridium share. Only the population speed prior holds it.
3. **Which ring is the rim** moves the size by ~20 %. The ejecta favour the
   inner rim (outer ring −2.5σ), resting on two sections.
4. **The trajectory uses today's geography**: site latitude, obliquity, and
   present-day distances to every ejecta site.
5. **The climate is one published model** (§AI, §AL), given soot, sulfur or dust one
   at a time; the story is told by 15,000 Tg of soot, which other evidence puts
   lower. By latitude, no weather, no carbon cycle, and never all three together.
6. The collapse is no longer a sketch (§Z), but it is one slice per angle at one
   speed, and the whole stage has never been seen on a GPU.

## 3. Next steps

Each step names what it would change and how we would know it worked.

### A. Verify the evidence and the laws — *needs network access to the papers*

- Read Collins 2005 (scaling), Collins 2020, Morgan 2022, Goderis 2021,
  Artemieva & Morgan 2017, Bardeen 2017, Senel 2023, Nesvorný 2021. Flip each
  `verified` flag; correct values that differ.
- Replace the recalled speed prior with Nesvorný's distribution for ≥10 km
  carbonaceous impactors.
- **Done when:** no fitted row and no scaling coefficient is `verified: false`,
  and the report is re-run. Expect the headline to move; that is the point.
- *One session. Highest value per hour. Blocked in this environment.*

### B. More constraints on the loose direction

- **Ejecta table with K–Pg distances.** Add Belize, Brazos, Tanis and a
  restored Beloc using a plate reconstruction; each is another D_tc⁴ row.
- **Melt volume** and **Moho uplift** as rows (both respond to energy and
  depth, not just crater width) — the first rows that see speed separately
  from size.
- **Spherule size or shocked-quartz reach** if a usable scaling exists.
- **Done when:** the loosest direction in `stiffness` is tighter than ×2
  without the speed prior, or we can say why it cannot be.

### C. Palaeo-geography — *done 2026-11-23 (two of three consumers)*

- **Built on a real published model, not recalled poles.** Müller et al. 2019
  (EarthByte, CC BY-SA 4.0) is baked by `scripts/build-paleo-model.py`
  (sha-pinned) into `data/paleo/` and read by the shared kernel
  `js/paleo/rotations.js`. `scripts/build-chicxulub-paleo.mjs` turns it into the
  66 Ma site table `js/chicxulub/paleo-sites.js`.
- **The gate** (`tests/paleo-rotations.mjs`, 23 checks): every file row is
  reproduced exactly, interpolation is the rotation-space geodesic, round
  trips, rigidity and refusals. It also checks the model against an
  INDEPENDENT dataset: the last 5 Myr of motion agree with Bird's PB2002 to
  15 % in speed and 6° in direction, and the sign flip is the negative control.
- **Results, measured:**
  - the crater was at 21.95°N, 74.53°W in the mantle frame (today 21.33°N,
    89.50°W). Its compass has since turned 12.2° clockwise, so "from the
    north-east" in today's geography becomes ~57° then;
  - the trajectory hardly moves: main-belt share 22 % vs 23 %, best hour 10 h
    both;
  - **Beloc was 1078 km from the crater, not 1796.** It rides the Caribbean
    plate. At that distance the held-out debris prediction is 33.6 cm against
    the 46 cm measured: **−0.29σ, where it was −1.7σ.** It stays HELD OUT. A
    prediction that lands is stronger evidence than a fit, and the deposit is
    reworked. Moving it into the fit is the owner's call;
  - El Mimbral, Raton and Tanis ride the crater's own plate, so their
    distances, and the fit, are unchanged (gated).
- **Not done:** the land/sea mask on the globe. The coastlines are baked, but
  they are TODAY's coastlines carried back. A K–Pg shoreline needs a
  palaeogeography dataset, which belongs to the deep-time Earth simulation
  (`DEEP_TIME_EARTH_PLAN.md`).
- **Still assumed:** the mantle frame, not the spin axis, and today's
  obliquity. **Measured 2026-11-25:** the second model on the deep-time page
  (Merdith et al. 2021, a palaeomagnetic frame) puts the crater at 25.0°N, 3.0°
  north of the mantle frame's 21.9°N — the size of the latitude systematic the
  trajectory carries. Not yet propagated into the trajectory (the hour-of-day
  family and the main-belt share would move a little); the two models are not
  independent, so 3° is a floor on the frame uncertainty, not its size.

### D. Climate that can recover — *first attempt measured out, 2026-11-23; done 2026-12-29 (§AI)*

- **Tried: a second ocean layer** (`impactWinterLayered`: surface 60 m takes
  the forcing; mixes with the water below when colder, floats when warmer).
  Same peak cooling, exact heat budget — and **no recovery**: −3.0 … −6.0 K
  at 30 yr across the exchange range (one box −7.3 K). Even cut off from the
  deep water the surface needs ~14 yr, because its own e-folding time is
  C_s/λ = 6.7 yr. The deep ocean was not the limit. Pinned in the gate; the
  page does not use it.
- **What it needs instead: LAND as its own box.** Land has almost no heat
  capacity, so it cools far more and recovers in about a year; the published
  global mean is a land/ocean average. That takes the published land/ocean
  split (and a recovery time to hold out) — both in step A. Do not build it
  on a recalled split.
- **Done when:** the recovery phase and its slider mark can be added back and
  the gate's "still cold at 30 yr" pin is replaced by a held-out check.

### E. A physical crater collapse — *first attempt measured out, 2026-11-23*

- **Tried: a depth-averaged Bingham layer** (`js/chicxulub/collapse.js`):
  axisymmetric, staggered grid so a frozen surface stays exactly frozen,
  yield strength calibrated once on Earth's simple-to-complex transition,
  acoustic-fluidisation viscosity and decay (recalled), the model's own
  ejecta blanket as the rim. It conserves mass to 1e-15, freezes in
  5–15 minutes and throws up a central uplift tens of km high — and **does
  not make a peak ring**:
  1. the central uplift does not converge with the grid (45 / 55 / 70 km at
     240 / 480 / 960 cells);
  2. where a ring appears it sits at the ASSUMED edge of the fluidised zone
     (1.1–1.3 × that radius at 60, 155 and 300 km craters) — the parameter,
     not a prediction;
  3. a layer on a rigid base fills the cavity only from the sides, so the
     basin comes out 3–4× too wide.
  Pinned in the gate (§11); the page does not use it.
- **Why, and what it needs instead:** a peak ring forms where the collapsing
  uplift flows outward OVER the rim material slumping in — the overturned
  stratigraphy the IODP core found. A single-valued surface cannot overturn.
  It takes an axisymmetric (r, z) continuum code: incompressible
  viscoplastic flow with a free surface, the same rheology (yield calibrated
  on D_c, decaying fluidisation), material tracers so the overturn can be
  seen. A particle-in-cell / material-point scheme fits that best (no mesh
  tangling). **Several sessions**, not one: the solver, its own gates
  (a Bingham slump with a known run-out, a viscous drop with a known decay
  rate, mass and grid convergence), then Chicxulub. Done when the ring's
  radius converges with the grid and does not track any one parameter.
- **Honest alternative** — **done 2026-12-27, §Z**: the stage now shows a published
  hydrocode's own frames, so our own (r, z) code is needed only for impacts nobody has run.

### F. Visuals — *needs a GPU session*

- *2026-12-25: the fireball is now a volume and the sky has air (§V); the GPU look and the homepage capture are still owed.*

- First look on real hardware; fix what a software renderer hid.
- Fireball as a volume, not a shell; debris curtain as particles on the
  kernel's ballistic paths; re-entry glow inside the debris ring; water
  returning to the crater.
- Capture for the homepage showcase and write the build-log entry.

### G. Site integration

- Open the PR, add the dev-log entry, decide whether it earns a nav slot
  (menus are at their cap) or stays on the Earth & Orbit hub.
- Cross-link: Near-Earth Watch (what a 10 km object looks like in the
  catalogue), Volcanoes (same climate box), Inner Earth (crater in section).

### H. The earthquake and the volcanoes — *built 2026-12-14*

`js/chicxulub/seismic.js` + `js/chicxulub/volcanism.js` (both PURE, `tests/chicxulub.mjs` §13–14),
drawn in the page's Step 3½ and on the stage (P / S / surface-wave rings on the planet, a ripple
crossing the ground ×1000, the Deccan / Tanis / antipode markers lighting as the surface waves pass).

* **When** is the Inner Earth page's PREM tracer (`js/earth-interior/phases.js`), read, never a second
  table: first P through the core reaches the antipode at ~20 min; the surface waves at 3.7 km/s
  converge there at ~1.5 h and come back.
* **How hard** is a surface-wave energy model written here (Rayleigh share of 10⁻⁴ of the energy on
  a ring 2πR·sinΔ, floored at one wavelength at the antipode, a train lengthening with dispersion, Q
  200, energy in a third of a wavelength): ~0.5 m/s and ~4 MPa at 1000 km, ~2 cm/s and ~0.15 MPa at
  the Deccan, never below ~0.13 MPa anywhere. Absolute numbers good to ×3–10; the page leans on
  RATIOS (antipode ÷ Deccan, the impact against a modern M 9 through the same model), in which the
  efficiency cancels exactly (gated).
* **MEASURED from the plate model:** at 66 Ma the Deccan was 129° from the crater, 51° short of the
  antipode (India, plate 501, via `paleo/plates.js plateAt` in `scripts/build-chicxulub-paleo.mjs`).
  The antipodal focus shook ~7× harder than the Deccan felt — antipodal focusing does not fit it.
* **The energy argument (robust):** the Deccan lava's heat (~5×10²⁴ J for 10⁶ km³) is ~7× the whole
  impact and ~10⁸× the wave energy that reached India — an impact cannot make a flood basalt; at
  most it released magma a plume had made. Gated across the volume and efficiency ranges.
* **Tanis:** P 6 min, surface waves 14 min, first debris 17 min — shaking first, the order its
  deposit has been read in.
* **Collins' effective magnitude** is read with the far-branch distance in RADIANS (the only reading
  under which its branches nearly meet at 700 km); it reads lower than the energy model and the
  page says so.

**Checked against the record (2026-12-14, `DECCAN_RECORD`).** The papers' own hosts were blocked, so
each row is `'search'` (confirmed in a search result quoting the paper) or `false`, printed per row on
the page: volume 0.6–1.3 × 10⁶ km³ (the old Jay & Widdowson attribution was NOT confirmed — they give
per-flow volumes); main phase began 250–400 kyr before the boundary (Schoene 2015 U–Pb 66.288 Ma,
Sprain 2019 Ar–Ar ~66.38 Ma); 80–90 % of the volume in 753 ± 38 kyr (Schoene 2015); U–Pb: four
pulses ≤ 100 kyr, one starting tens of kyr BEFORE the impact (Schoene 2019); Ar–Ar: > 75 % around or
after the boundary, rate possibly up after it (Sprain 2019); one date resolves ± ~30 kyr. The
triggering scale changed: the recalled 0.1–1 MPa "volcanic unrest" band was NOT confirmed; Manga &
Brodsky 2006 give 0.01–0.1 MPa as typical of earthquakes followed by distant eruptions (up to a few
MPa) and van der Elst & Brodsky 2010 triggering thresholds of 0.1–90 kPa — the Deccan's 0.15 MPa now
reads 1.5× ABOVE the typical band. **An independent check that passed:** Richards et al. 2015's
abstract gives seismic energy densities of 0.1–1 J/m³ in the upper ~200 km; this model's ½ρv² at the
Deccan is 0.54 J/m³ (0.05–5 across the efficiency range) — inside, unfitted (gated). The magma's
thermal constants are still from memory. Still to do: read the papers themselves (the hosts need
allowing), an azimuthal radiation pattern for an oblique impact, mid-ocean-ridge volcanism as a
fourth reading.

### I. The ejecta as fragments — *built 2026-12-14*

`scene-model.js` `ejectaFragments` / `fragmentAt` (`EJECTA.verified: false`, gated in §15): material
leaves the growing bowl as its edge passes, at the Housen–Holsapple point-source speed
v = C₂√(gR)(x/R)^(−1/μ) (μ 0.55, C₂ 0.6, recalled), 45°, uniform in excavated volume, flat-Earth
ballistic in vacuum (drag NOT modelled; inside the 460 km scene the flat arc is the exact Kepler flight
to 1.7 % in speed, 4 % in time — gated). MEASURED, not fitted: the mass landing beyond d falls as
d^−0.99 (the blanket law's r⁻³ gives d^−1), and the foot of the falling fragments lands within ~25 %
of the sketched `curtainState` at 90/150/300 s — the curtain EMERGES from the fragments. ~1 % of the
volume leaves above escape speed. The stage draws 5000 of them (white-hot → orange → dust by time
since launch — a display choice) and the old solid curtain is now a faint dust sheet. Also on the
stage, all display: a glowing wake behind the body while it is in the air (none above 100 km), a
fireball that cools white → orange → smoke as the kernel's fade runs, the crater tinted by its own
height (deeper darker, rims and the peak ring lighter) with the melt pooling inside the peak ring,
and a limb glow on the planet.

### J. The finished basin's structure — *built 2026-12-15*

At true scale the old final crater was a smooth dish (1.8 km deep across 148 km — shallower for its width
than a dinner plate) and read as "not much of a crater". `scene-model.js` `finalProfile` now draws the
STRUCTURE the published seismic sections show (Morgan et al. 1997; Gulick et al. 2008/2013), all of it
`SKETCH` (`verified: false`) in counts and sizes: a flat melt-sheet floor, a peak ring of hills (height
±50 % round the circle, crest wandering ±2 km) centred 5 % of the diameter DOWNRANGE (Collins et al.
2020, the `TRAJECTORY.evidence` row — the crest sits ~12 km farther out on the downrange side, gated),
an annular trough, four slump blocks tilted back toward the rim with fault scarps between them
(`terraceLevel`, exactly 0 → 1 floor → rim, gated), an outer ring of down-thrown faults at the measured
190 km rim scaled to the model's crater (a 150 m step, gated), and a lumpy ejecta blanket. The blocks
break away only in the second half of the collapse (gated: ≤ 1 bench early, ≥ 3 at the end). The
azimuth is an OPTIONAL argument: without it `surfaceHeightKm` is the radial profile every earlier gate
reads. `groundField` gives the stage the same numbers at 85 000 points with the structure worked out
once (the final profile is linear in how far the terraces have broken away), gated equal to
`surfaceHeightKm` to 1e-9 km — 64 → 17 ms a frame. The stage adds a LOW SUN (19°, from the west) with
cast shadows, which is how relief this shallow reads at ×1; a granite tint on the peak ring (IODP 364
cored uplifted granite there); a finer mesh (0.5 km rings inside 112 km); a lower crater camera; and a
hole in the planet sphere under the crater — at ×5 the basin's floor sank below the sphere, which drew
over it, and the floor read as sky (the browser gate's floor-pixel check fails with the hole removed).
NOT drawn: the sea returning into the basin (built next, §K).

### K. The returning sea — *built 2026-12-15*

`scene-model.js` `SEA` / `seaTimeline` / `seaField` (PURE, `tests/chicxulub.mjs` §16). The sea level is the
evidence table's ONE water depth (`TARGET.waterDepthKm`, 1 km). THE FINDING THAT SHAPED IT: the model's rim
(1.02 km) stands above that sea, so an unbreached rim lets NO water in — the gate's negative control closes the
breach and the basin stays dry. The drill cores (Gulick et al. 2019, 'search') show the sea came in through an
EMBAYMENT in the north-east rim, the deeper-water side (Gulick et al. 2008, 'search': ~100 m SW, over 1 km NE);
the breach (`channelWeight`, NE, 30 km wide, cut to the old sea floor) is a SKETCH, applied to the finished
profile WITH azimuth only (the radial profile every older gate reads is unchanged) and opening with the terraces
(linear in their break-away, so `groundField` stays exact). PHYSICS, two laws: the pushed-back water returns at
Ritter's dam-break speed 2√(gd) (198 m/s) and the breach passes critical flow over a broad-crested weir,
q = (2/3)^1.5 √g H^1.5 per metre (1.6 km³/s), drowned by Villemonte's (1 − (h₂/h₁)^1.5)^0.385 (exponents
recalled) as the basin rises; the level is the INTEGRAL of that flow into the kernel's own hypsometry (gated: the
water that came through is the water in the basin, to 1 %). MEASURED, not tuned: 90 m of water over the peak
ring 45 min after the breach opens, the basin 99 % full in 7.7 h — the cores' "breccia on the ring within an
hour" and "flooded within the first day". The stage draws the sea on the ground's own grid at the kernel's level
(×exaggeration), dry points laid flat UNDER the ground at the level they would have so the shore fades instead of
stretching up the wall; the grid's winding makes "up" its BACK face, so the water's normal is −y (an up normal
drew it black). No slider mark for the flooding: the stretch after "crater formed" is already full (measured).
NOT modelled: seiches, overflow back out, sediment.

### AE. The first minutes in one light — *built 2026-12-28*

Plan 2 of the zoom review. At T+2 min 50 s the scene read muted brown, violet or washed-out pink depending on where the
camera stood, because the dust's shadow was taken at the camera and the exposure followed the clock. `js/chicxulub/light.js`
(PURE) → `stage-air.js` (every material, the sky, the haze, the sea's mirror) and `stage.js` (exposure); gate
`tests/chicxulub-light.mjs` (37) and one test in `tests/chicxulub-page.spec.js`.

- **The light has no camera in it.** What is left of the Sun, the glowing sky and the melt by distance from the crater, plus
  the fire as an even ball (exact closed form, horizon included). One spot 175 km south of the centre, exposure held open,
  T+170 s: brightness 142 / 139 / 136 from 80, 240 and 700 km; its red varied ×1.6 before, ×1.05 now.
- **The fire is as bright as its temperature says.** On level ground it outshines the Sun for 4.2 min at 100 km and 2.4 min at
  300 km; at T+10 s it is 2.5 times daylight 27,000 km out. The temperatures are still a sketch, so these are too.
- **The camera** closes for the light where it stands (0.58 of daylight's brightness), follows the fire's colour part of the
  way, needs a moment (the first instant is white; not with reduced motion) and holds back what would still burn out. In
  daylight every term is exactly 1: the sea at T−5 s matches the old page to the digit. All display, on the page.
- **Also redrawn:** the hot tunnel, the billows and the smoke; the fire whole across the horizon (its upper half was at half
  strength against the sky); the fire in the water as a reflection of the drawn ball, not a smear; the curtain and fragments
  lit by the fire. The clock and the credit have a dark backing (they were unreadable over a white fire).
- **Measured cost** (SwiftShader, 640×448, old and new alternated): approach ×1.10, crater T+20 s ×1.35, T+170 s ×1.23, 2 h
  ×1.00, region ×1.07, planet ×1.15.
- **Not modelled:** shadows cast in the fire's light, an uneven fireball, light scattered by the smoke onto the ground.
- **Open:** never seen on a GPU. Next in the review: plan 3 (rock you can believe), plan 4 (one unbroken pull-back).

### AK. One film — *built 2026-12-29*

**Asked for:** "Start plan 4" of the review along the clock: a single Play from space to the ground at Tanis, up to orbit, through the dark years and on to today, with sound.

**Built.** 19 parts, 270 s. `js/chicxulub/film.js` (PURE) is the running order: for every second of the film, which picture is on, at which moment of the event, from where, what is written, what may be heard. `film-words.js`
(PURE) holds the lines, every number asked of the module that works it out. `film-view.js` puts it on the screen with the page's own pictures: `stage.film()`, `stand.js film` (ground and climb), `today-view.js film`. Between two of
them the last frame of the old one is laid over the new one and fades; far jumps in time go through black. "Watch the film" in the header, `?film=1`.

**Rules, each gated with a control** (`tests/chicxulub-film.mjs`): the event's clock never runs backwards although the film cuts between places; a line that names a moment is up while that moment passes; numbers are the modules' own (looked
for again, finer); at most 17 letters a second; one Sun; cameras that neither jump nor sink; no music where the point is that nothing could be heard (the impact, the burning sky, the seconds before the blast); a part that did not load
(no ground, no map of today) is left out and the film closes up.

**Choices.** The hour: 15:00 at the crater. At that hour the Sun stands clear of the trees at Tanis, 26° from the stage's own Sun, and goes out at 8.2 min, before the horizon glows at 10.1: dark first, then the red line, then the
sky. (At 16:18, nearest the stage's Sun, it went out behind the trees and after the glow.) The fall is in real time, 20 s. The way down to Tanis goes through the rock in flight: a second or two of darkness that
is computed, not a fade.
**Invented, and said so:** the music (eleven slow chords, about −27 dB of full scale), the landscape, the order and the cameras.

**FOUND ON THE WAY: PLAY STOOD STILL ON A SMOOTH SCREEN.** Play kept its place in the slider (`value` written, then read back). A range input rounds what it is given to its step (0.0005), and at 60 frames a second a step of the 70 s
story is 0.00024: rounded away, every time. At 20 frames a second it ran a third too slow. Proved on the code that was live (60 and 144 Hz: clock at T−20 s after 23 frames); every session here had only ever seen it on a software renderer at
3–10 frames a second, where the steps are big enough. The place is now kept in `W.s`; the browser gate drives Play at 60 and 240 Hz with the old way as the control. Also: Pause and Play within one frame started two clocks (`W.run`).

**Without a graphics card** each part is made when it is reached and the clock waits for it (making all of them first took most of a minute); with one they are made behind the title card.

**Not done.** Nobody has heard the sound or seen the film on a real graphics card. No subtitles in other languages, no file to download.

### AJ. The crater today — *built 2026-12-29*

**Asked for:** "Start plan 3" of the review along the clock: the crater as it is now, buried under Yucatán, with the 2016 drill site, and the faint groove in the ground.

**Built.**
- `scripts/build-chicxulub-today.py` (`--src DIR [--check]`) → `data/chicxulub/today.{json,bin.gz}`, `today-photo.webp`, `core/*.webp` (0.9 MB in all): a 300 km square on the crater's centre with the
  ground and sea floor (AWS Terrain Tiles z 10), the depth of its hollows (a grey closing with a disc 8 km across, after 0.8 km of smoothing), a simple Bouguer gravity map (Sandwell & Smith V34.1), Landsat's
  colours, twelve photographs of the core with their depths, and 719 measured densities.
- `js/chicxulub/today.js` (PURE): the ring test, the buried crater through the wells, how the hole filled, the rock in the drill hole, all captions. `stage-today.js` draws it in the stage's own renderer
  (`setGuest`); `today-view.js` is the controls. `?today=1|ground|gravity|under|hole`.
- Step 4¾ on the page: the wells against our crater, the ring against the published ones.

**The ring in the ground, measured.** 331,449 circles, centres on a 5 km grid over 480 × 330 km, radii 40–140 km, nothing about a crater put in. Best: centre 3.6 km from the catalogue's, radius 86.5 km. Twelve ways of measuring
(smoothing, disc, window, clipping): 1.0–4.2 km off, 84–87 km, each 1.2–3.0 ahead of the best circle elsewhere. A blind point falls that near once in ~3,000. The page's own second program, on the
300 km square, picks (0, 0) and 84 km. The groove is followed for 143 km, 2.1–3.7 m deep. **Held-out check, read on the same day:** Pope, Ocampo &
Duller 1993 traced a ring of more than 200 sinkholes on satellite pictures: 82.5 ± 2.5 km, centred on the coast 17 km east of Progreso, 8 km from the centre found here from heights alone. A radar track read hollows of
5–10 m where it crossed that ring; our map, smoothed over 800 m, reads 2–4.
**Why the first try failed** (review of 2026-12-28: "circles moved by 20 km scored about as well"): it used medians of height over 2 km rings and wide arcs. The groove is 2 km wide, and what marks it is depth against the
ground beside it, not height.

**Corrections of our own.**
1. The review said the groove "carries on from our calculated rim". It does not: it runs 12 km outside it (74 km), between two steps the seismic lines find (75 and 95 km).
2. **Our crater is too deep, held out.** Wells reach its rock 1.0–1.1 km down in the middle; ours is 2.8 km down with the kilometre of sea the page assumes, 1.8 with none. The published runs leave it as deep at 400 s, before the sea
   comes back; Collins et al.'s depth law gives the finished 1.8. No well finds a rim. Not tuned; the picture of today starts from the wells' crater and says so. OPEN: how much of the 0.8–1.8 km is infill on the first day
   (130 m measured on the ring), how much erosion of the rim, how much the assumed sea.
3. Gravity was asked the same question and gave no clear centre (a horseshoe low on a slope): nothing rests on it.

**A result nobody typed.** Sea-floor fossils put 600–700 m of water over the ring within ~30,000 years of the impact (Lowery et al. 2018, read). The same rock lies 637 m below the sea now. The hole did not sink or rise much; it filled up.
And it filled late: 11 m in the first 13.5 million years, 100 m in the next 4.2 (17 fossil dates, read in the expedition's report).

**Drawn, and said so.** The crater between the wells (after Morgan et al. 2022, Fig. 2; depths off that figure to ~100 m), the steady pace of the top 506 m (not cored), every place filling in step with the drill site (so the dates of
the first land are not dates), past land's green, the boat's size. Heights ×12. **Left out:** the plate's drift, the sea's rises and falls.

**Found on the way.** (1) three's camera sat in the wrong half for a cut through the hole until the half with only sea on it was the one taken away: the land stays behind the cut. (2) The buried surface came up through the sea floor in the far
north-west, past the shelf's edge (`underM`). (3) Contour lines on an 8-bit gravity map broke into squares where the map was flat: 16 bits.

**Speed** (no graphics card, 1050 × 548): 90–220 ms a frame, like the page's other views.

**The wells, read at the source** (the owner allowed the hosts the same day). Six of eight are now read. Chicxulub-1 had been put 28 km from the middle off a figure; its printed coordinates say 19, and its contact is 1,080 m, not
1,100. With that the drawn surface meets the seven other wells within 17 m (it was up to 56 m off), and our crater's miss grew from 0.7 to 0.8 km. Older readings of the oil wells' logs put the rock 40–170 m higher still.

**Not done.** A cenote seen from the ground; the planet's drift on the globe; the depths of UNAM-6 and -7 one by one (read only as "between 222 and 332 m"). Never seen on a real graphics card.

### AI. The years after — *built 2026-12-29*

**Asked for:** "Start plan 2" of the review along the clock: see through the dust to the light and cold on the ground, stand at Tanis after a week, a
year and at the first returning sunlight, and let land and sea cool separately so that the recovery matches the published models.

**What was wrong, measured.** (1) The page was 13 °C cold ten years on; the published soot run is within 2. (2) The page had two darknesses: the ground
went dark with the debris front, the readout and the strip on day 23. (3) From twelve hours to a year Play showed the same tan ball.

**Built twice on the same day.** The first version (f27c5aa) fitted two boxes of heat, land and sea, to the soot run's yearly curve as printed in Morgan
et al. 2022, on a made-up law for the light: dark for "almost two years", then clearing with an even fall-out. Its temperatures were within a degree. When the owner
allowed PANGAEA, the run's own output showed the LIGHT to be wrong: 69 % back after three years, where the run has 11. So the boxes went and the run
itself is used.
- `scripts/build-chicxulub-soot-run.py` → `soot-run-data.js` (20 KB): Tabor et al. 2019, PANGAEA.909529, CC BY 4.0, CESM/WACCM, 15,000 Tg of soot, monthly for
  20 years. Kept: sunlight at the ground by month (planet's mean), temperature by 24 belts of latitude, land and sea apart, before and at 78 moments.
  The files have no land mask; land is where the skin cools by more than 13 °C in its first lit season without light (27 % of the planet).
- `js/chicxulub/after.js` (PURE): that, joined into curves. Nothing fitted. `climate-runs-data.js` (eight runs off the review's figure) stays for the spread.
- The planet: newly frozen ground white, dead green brown, the dust left out of the picture by the story until the sky clears and by a button at any time (the stage says
  so, and how much light there really is). The snow line comes south for 2.7 years and goes back; most of the tropics never freeze. Seen from over the North Atlantic.
- `js/chicxulub/later.js` (PURE): Stand there, from the second day to the twelfth year, at the same three places. At Tanis the river freezes after two months, the summer does
  not come, noon is twilight after half a year, the coldest time is 2.7 years in at −21 °C, the ice goes out after 5.4 years and the Sun is back in the sixth.
- One light for the whole page: `clearing(yr)`, reached at each place when the debris front closes over it (the whole planet after 24 h).

**Checks.** The run's yearly means against the same run read off the figure: 0.27 °C (the nearest of the other seven runs is 1.4 away). Land 27 °C and sea 12 °C colder, against
28 and 11 as the press gave that study's. Land cools 2.2 times as much as sea; 1.9 in another team's maps. **Against the ground itself:** the page's surface sea at 35° N against the
6–7 °C measured off Texas and New Jersey (the table in Step 4).

**The first half year.** The run starts in January. In the far north its first weeks are WARMER than a usual January (heated upper air shining down on a polar winter: +6 °C at Tanis's
latitude). The event was in the northern spring (fossil fish), so for six months the pace of cooling is taken from the tropics, where the starting month hardly matters. The run's own
months are used in words only: the first July at Tanis's latitude averages −4 °C, where it used to be 25.

**Invented, and listed on the page.** How deep and patchy the snow lies, how leaves brown and fall, dead wood, the lamp, when and how thickly the
ferns come. **Left out:** seasons and hours in the picture (always noon at the equinox), whether the river ran with 70–80 % less rain, burnt forests, inland against coast.

**Found on the way.** (1) A sentence in a review ("below 1 % for almost two years") says nothing about how the light comes back; only the run does. (2) A constant haze greyed the sky in the
eleventh year. (3) Leaves punched out of the living trees' pictures left bare posts: the dead trees are painted as their own set, limbs and all.

**Speed** (no graphics card, 640 × 360): the crater, region and planet views and the ground view within 3 % of before; the planet with the dust left out is as fast.

**Not done.** No rise to orbit from the years (the climb hands over to a planet drawn for one Sun and one hour). The same archive holds the dust and sulfur runs, rain, and every month on a grid:
a choice of scenario, real seasons at each place, and maps instead of belts are all possible now. The run assumes 15,000 Tg of soot; Kaiho et al. 2016 have 500–2,600. Never seen on a real graphics card.

### AH. The opening, and the tsunami round the crater — *built 2026-12-29*

**Asked for:** a second review, along the clock instead of along the zoom; then "Start plan 1": the asteroid in the first picture on every
screen with stars behind it, and a tsunami with a real crest and broken foam. (Plans 2–4 of that review: the years after, the crater today,
one film. See "Next, from the review of 2026-12-28" below.)

**What was wrong, measured.** (1) The page opened on a fixed view of the whole path, 530 km off: at T−20 s the asteroid was above the top
of the picture for the first four seconds, and on a phone it came in behind the small globe. The only rock to be seen was the size
comparison on the sea. (2) From ~10 to 25 minutes the tsunami was a flat pale sheet with a hard edge: the sea was whitened wherever the
wave was tall for its depth, which is its whole slope (19 % of the sea round the crater), and the planet's painted wave lay over it.
(3) "From the sea" stood 19 km up: its height was given in the crater's level, and the Earth curves 8.7 km away by there.

**Built.**
- `js/chicxulub/opening.js` (PURE): `heroPose` (how big the body is, where it sits and how high the Earth's edge lies are chosen; distance,
  height and aim follow for any shape of picture), `openingShot` (the camera falls beside it; at every instant the aim is SOLVED in closed form so
  that the body is at a chosen point of the picture), `pathView` (the whole path as a still, for less motion). The flight itself is untouched.
- `js/chicxulub/sea-wave.js` (PURE): the twelve shallow-water lines as one surface. `frontAt`: between two lines a point is read on each at the
  same distance from that line's own front (one front, 3 km from foot to top; blended where they stand, 17). `foamLine`: foam is made at the
  front, as strongly as `tsunamiFoam` says there, then carried by the water at 2(√g(d+η) − √gd), and fades as its bubbles rise.
- `js/chicxulub/stage-wave.js` (renderer): the grid as one texture, read per pixel; the sea's rings gathered onto the front; lace and streaks
  tied to where the foam was made, so the water carries them.
- The story steps back to the region for the wave (`WAVE_CHAPTER`, 11–35 min) and the caption is about it (`wavePhase`).
- "From the sea": 300 m up, 330 km south, afloat. No camera is left under the wave (`keepDry`).
- Stars (invented, disclosed), earthshine on the asteroid's dark side (assumed), a wake without edges, a glow no longer cut off by the sea.

**A check nothing was fitted to.** The front moves at 0.95–1.08 of the exact speed of a breaking wave of its own height,
√(g h₂(h₁+h₂)/2h₁); a low wave's √(gh) would be at least a tenth too slow. And the planet's one-degree run is early by 351 s where the two meet
(first rise against wall, 1° cells): the globe's paint takes 350 s off near the crater, dying out by 1500 km.

**Found on the way.**
1. The sea was drawn from both sides, so the underside of the wave's far slope was painted over its near face. Only its top is drawn now (and
   there is half as much to draw).
2. Still sea level is one water depth ABOVE the scene's zero: the first "300 m up" was under water.
3. The highest point of the wave drifts forward as it steepens, so a speed taken from the crest read 950 km/h; from the front it is 700–850.

**Speed** (no graphics card, 640 × 360): the first picture 522 → 116 ms; the others 0.79–1.07 of before; a step of the clock during the wave 66 → 42 ms.

**Not done.** The wave's lines know nothing of their neighbours (no bending of the crest). At true height from 300 m up the front is a band 4°
tall when it is 10 km away and passes in 20 s, which Play crosses in a fraction of a second: that moment belongs to the film (plan 4). Nobody has
seen any of it on a real graphics card.

#### Next, from the review of 2026-12-28 (along the clock)

2. **The years after.** Done 2026-12-29: §AI.
3. **The crater today.** Done 2026-12-29: §AJ.
4. **One film.** Done 2026-12-29: §AK.

### AG. One unbroken pull-back, from a person to the planet — *built 2026-12-28*

**Asked for:** "Start plan 4": start beside a person at Tanis or on the Gulf shore and rise to orbit in a single move, all at the same moment.

**The problem.** Two pictures existed: a landscape in metres seen from 1.7 m (§AA) and a planet in kilometres (§AC–AF). Neither can stand
in for the other, and between them (a few hundred metres to ~100 km) there was nothing.

**Built.** `js/chicxulub/ascent.js` (PURE) → `stage-climb.js` (renderer) → `rise.js` (button, height scale, wheel, drag, captions).
- *One height*, `u` from 0 (1.7 m) to 1 (17,600 km on a 16:9 picture), even in the logarithm: 27 s up, 17 s down, never more than 1.2 % a frame. The
  camera moves in the one plane through the place, the crater and the Earth's centre, so it never rolls, and ends over a point
  halfway between them (at most 60° from the place: India is 132° away).
- *Hand-over at 70–700 m.* Both pictures are drawn from the same eye with the same lens, horizon and Sun, and one is laid over the other in
  linear light. The brightness is met there and let go by 60 km (`meetShare`).
- *The hour on the planet.* The reader chooses the hour, so the planet takes the Sun of that place at that hour (`sunInStage`, the same as
  `witness.js sunAt` to 1e-5°), through a table of light by the Sun's height that is exactly 1 at the stage's own Sun.
- *The rock overhead.* `witness.js`'s cloud (the grid that hides the Sun at Tanis) is drawn and marched at its calculated thickness. MEASURED, not
  chosen: ten minutes in it is an opaque umbrella (τ ≈ 44 over 20° from the crater) with a clear hole over the crater itself, and it hides the
  Sun from ~80 % of the day side at 19 minutes; an hour in one sees through it. Half of the rock in flight is above 2,500 km at 10 minutes.
  Its shadow falls on the planet: it reaches Tanis at 300 s on the map and by the direct sum. Before ~2–4 minutes the same material is the
  stage's glowing plume, so the grains fade in as that goes out (`grainsShown`, display).
- *The land between* is INVENTED (`stage-climb.js LAND_GLSL`: woods, clearings, rivers, coves, lava steps) and fades as the pixels outgrow it.
- *The crater's own scene* is laid on the sphere on the climb (`uBend`); flat, its edge stands over the horizon (`setBend(false)`, the control).

**Found on the way.**
1. The burning sky's picture in the sea was far brighter than the sky itself, because only the sky was rolled off. Both are now.
2. When the ground scene was curved with the Earth, its sea, one strip 60 km wide, sank 70 m below its own sea bed and the Gulf became
   sand. The sea lies on rings now, and the browser test looks for blue water.
3. Pixel directions taken from a matrix that held the camera's position lost their last digits at the horizon and drew it dashed. They come from the
   camera's rotation alone now.

**Not done.** The sky over the Gulf at 19 minutes is grey with falling beads in the ground scene and clear in the planet's, so it clears as one
rises through 70–700 m. The fireball is a dome from the ground and a plume from the planet; for two seconds one sees both. Nobody has seen it on
a real graphics card.

### AF. Rock you can believe — *built 2026-12-28*

**Asked for:** "Start plan 3": crater walls that show the published rock layers, broken blocks, landslides, cooling melt, and an
asteroid that looks like one.

**What was measured first.** The section raster of the 60° run (§Z) already holds which rock is where. Reading it level line by level line:
the outside of the standing wall is the old sea floor on 48 of 48; the crust stands behind it; the skin facing the hole is melt only on
the side the asteroid was heading for (10 of 13) and smeared sea-floor rock on the side it came from (23 of 23) — the first draft of
the page said "melt" for both and the gate caught it. The movie draws the asteroid in the crust's own grey; the grey between the melt
and the sky adds up to 53 → 23 % of the asteroid's own volume at 15–30 s, which is why it is read as what is left of it.

**The landslide is the run's.** The inner edge of the sea-floor rock (one piece with the undisturbed layer) goes out to 44.9 km and comes
back to 27.6 on the uprange side: 17.3 km in 2½ minutes, at up to 213 m/s over 20 s; 12 km on the other side. It ends under the peak ring.

**Built.** `scripts/build-chicxulub-surface-rock.mjs` (`--check`) → `js/chicxulub/rock-data.js` (derived, 28 KB) → `js/chicxulub/rock.js` (PURE:
`groundRock`, `wallSlide`, `slideNow`, `meltFace`, `slideBlocks`, `flyingBlocks`, `asteroidMap`) → `js/chicxulub/stage-rock.js` (renderer).
- *Walls*: four rock shares per vertex; in the shader noise decides which rock a pixel is, in proportion to its share. The pattern is
  carried with the sliding edge and climbs the wall by its own length (`climb`), so it does not smear on a cliff.
- *Melt*: a half-space skin (ε σ T⁴ = k ΔT / √(π κ age)), whose age is renewed as the floor moves (d age/dt = 1 − age·v/L). Checked against a
  stepped conducting column to 5 %. It reproduces the glow the page used to sketch to 9 % for the first eight minutes; `light.js meltAt` uses it now.
- *Blocks*: 1 900 (800 without a graphics card). Those on the slide go where the run's rock goes; those in the air fly `ejectaFragments`' arcs.
- *Asteroid*: an invented relief map (260 craters, N ∝ width⁻²).

**Found on the way.**
1. three.js keys compiled programs by the patch function's text, and `applyAir`'s is the same for every material: the asteroid was drawn with
   the PLANET's shader from §AD on, so it had neither relief nor its glowing front. `applyAir` now sets `customProgramCacheKey`.
2. The air-blast band was drawn inside the hole, as a glassy ring; it starts outside it now.
3. three's `computeVertexNormals` and a hole lookup per sea point were most of each step of the clock. With both replaced, a step costs less than
   before this change (58 → 33 ms at 60 s, 37 → 25 ms at 150 s on the build machine), although it does more.
4. The melt went on glowing, and lighting the bowl, under the sea that had come back over it (seen when a browser test that took "brighter than
   the bare floor" for steam failed: the bare floor is brighter now). `rock.js dryShare` puts the glow out as the sheet crosses the floor
   (468 s, for ~10 minutes) and no point under water glows.

**Not done.** The run's rock is one slice, so nothing here knows how the wall differs round the circle beyond its two ends. The blocks do not
collide or pile up. Dust off the landslide is not drawn. Nobody has seen it on a real graphics card.

### AD. The planet of 66 Ma, one map for the land and the wave — *built 2026-12-27*

Plan 1 of the zoom review (pictures at ten distances; the weakest were 1,000 km and out). `js/chicxulub/paleo-globe.js`
(PURE) → `PLANET_GLSL` in the globe's own material and the local sea's; gate `tests/chicxulub-globe.mjs` (29) and two
tests in `tests/chicxulub-page.spec.js`.

- **The bug under it.** The wave was run over Scotese & Wright's PaleoDEM and drawn over Müller et al.'s continental
  crust: 14.1 % of the sea it crossed lay under a drawn continent (the gate's control). Now 99.9 % of it is drawn as sea.
- **The authors' 0.2° grid was fetched and MEASURED OUT**: 193 m rms from the 1° grid, different along nearly every
  coast. The 1° grid (60 KB, replacing 382 KB of crust polygons on the page) is read through a cubic B-spline;
  Catmull–Rom, which keeps every node, broke a diagonal trench in Mexico into a chain of round lakes.
- **Two plate models.** A mark on the globe stands where the MAP's model puts it (`placesOn`): the page's own has the
  Deccan 407 km away, under 1.3 km of this map's sea, and Tanis 82 km away. Distances and arrival times are unchanged.
- **The join.** The map has ~270 m of land at the crater. The local sea floor holds to 2.5° and gives way by 5°
  (tsunami.js `JOIN`, as in the run); the local disc's ground fades out over 320–375 km and its sea over 370–450 km —
  both at once let the dark sea floor through as a ring.
- **The wave** is painted from the run's arrival times, land cells filled from their sea neighbours first (unfilled,
  2,637 coastal cells read "never"). **Flooded land** is painted by bearing from the run-up lines (near) and dotted
  (far), and fades after each run's last hour: the marks used to stand for ever, ten years on.
- **Labels**: none for a place over the horizon; the less important of two that overlap is left out.
- **The dust** at its own height (it was ×20), its opacity following the slant of the line of sight.
- **Cost** on a software renderer (1000×700, `airq=low`, main's own hook aimed at the planet first — un-aimed it timed an
  empty frame at 21 ms): planet 114 ms against 110, two hours in 130 against 149, region 434 against 367, crater 585
  against 551. The mesh was part of it: 160×100 segments, not 256×160.
- Left over: sites' glow and the P/S/surface rings use Müller distances, so at the Deccan a ring and the mark are up
  to 400 km apart; vegetation, ice and clouds are not drawn; the look is unchecked on a real graphics card.

### AC. The evidence table, checked against the papers — *built 2026-12-27*

Asked for by the owner (step 4, the last, of the 2026-12-27 review). `data/chicxulub/SOURCES.md` has the full list; in short:

- **Four rungs** instead of two: read in the paper, read as a quotation, seen in a search result, from memory. A row is marked by its
  weakest number. 26 of 59 rows are now read, each with a link and what the paper says; 2 are left from memory (it was 13 of 52).
- **What changed**: sulfur 67 ± 39 Gt measured beside 325 ± 130 simulated; the −26 °C sulfate run paired with the 100 Gt it was given;
  the iridium figure credited to Donaldson & Hildebrand 2001; energies computed from the published impactors; 2–4 impacts of over 10 km
  per billion years. The page lists them ("What reading the papers changed").
- **What did not**: nothing the asteroid is fitted to, so 16.5 km at 17.9 km/s stands. Raton's width in the fit was left alone
  (a factor of 2 instead of 2.5 would give 16.1 km) — the owner's call if it should be tightened.
- **Two held-out tests**: the spherule layer in south-west North Dakota, predicted 1.5 cm against 0.7–1.7 (+0.5σ); and the sea back over the
  peak ring, 21 min here against a published 30–60 — a miss, recorded.
- **Next, if wanted**: a climate run at 67 Gt of sulfur (the CESM plan's loads should use it); the tsunami and dust papers in full.

### AB. The 3-D view first, both scales at once, and the text folded — *built 2026-12-27*

Asked for by the owner (step 3 of the 2026-12-27 review, and "show that view zoomed out as well").

- **First screen**: title, buttons, the 3-D view, the far view beside it with the numbers under it, the timeline, the slider and its
  marks — all of it on one screen at 1440×900 and 1280×720 (gated). The introduction and the tiles come after. On anything narrower
  than 1000 px the picture is first, the far view sits in its corner, then the slider, then the buttons.
- **The far view** (`stage.js` `setOverview`): the SAME scene through a second camera, drawn into a corner of the stage's own canvas,
  copied to a small 2-D canvas, then drawn over. One scene, one clock, one WebGL context. It shows the whole planet, north up; when
  the large view is itself the planet it shows the crater instead. It turns under a drag; a press swaps the two. It also runs beside
  "Stand there", where it marks the reader (`setYou`) and turns so that the reader and the impact are both on the side that shows.
  Everything that depends on the camera is set by ONE function, `lookThrough(cam, distance, px)`, just before each draw. Labels are on
  layer 1 (large view only), the two markers on layer 2.
- **The planet preset** now frames the whole globe whatever the shape of the picture (`globePose`); it used to fill 27 % of the width
  and run off the bottom. From far out the near plane stands well off the camera, which ended the depth speckle on the coastlines.
- **Folds** (`.chx-more`, native `<details>`): 44 of them, 4 for "Stand there"; 13,500 words → about 3,500 in sight, 24 screens → 12 (56 → 18 on a phone). What must not be
  hidden stays in sight as one line under the view: what is computed, what is borrowed (with the Collins et al. credit) and what is
  sketched. A link to anything inside a fold opens it (`openTo`). Charts are drawn whether or not their fold is open.
- **A bug found on the way, in the shared `js/earth-sky.js`**: with the camera above 100 km the sky march starts ON the top of the
  air, and in 32-bit numbers "the next crossing" answered "here" for a good part of the pixels, which then had no sky: dotted lines
  along the horizon on every device. `esRaySphereFar` asks for the far crossing (gated in `tests/earth-sky.mjs` §5b with the old rule
  as the control). Views from inside the air are unchanged.
- **Marks** (`js/chicxulub/marks.js`, PURE): both clocks place their labels by how wide the words are; one with no room keeps its tick.

### AA. Stand there: the view from the ground — *built 2026-12-27*

Asked for by the owner (step 2 of the 2026-12-27 review: no human viewpoint, no sound). One person, one place, one hour.

- **Kernel** `js/chicxulub/witness.js` (PURE, gate `tests/chicxulub-witness.mjs`, ~8 s). Everything that TRAVELS to the place is
  another kernel's (seismic.js, glow.js, impact-model.js, the tsunami bake, the page's dust model). What it adds: the horizon and the
  Sun at a chosen hour, the rock overhead, the beads' fall through the air, light in lux, heat at the ground, and the ordered story.
- **Places**: Tanis (3,019 km), the Gulf shore at 994 km (a ROW of `tsunami-66.json`, number for number), the Deccan (14,339 km).
  Hours: morning, midday, evening (default), night. The season is known (spring, the fish of Tanis); the hour is not.
- **The independent check**: DePalma et al. 2019 (read in full) worked out P / S / surface waves at 6 / 10 / 13 min and 30°–60° rock
  at the top of the air from 13 to 25 min for Tanis. This page's kernels, made without them, give 5.7 / 10.4 / 13.6 and 12.9–24.8.
- **THE ROCK OVERHEAD IS OUR OWN CALCULATION AND THE PAGE SAYS SO.** `glow.js` already assumes the worldwide 3 mm layer leaves at
  30°–60° and lands evenly; `debrisCloud` follows the same rock on its Kepler ellipses. What comes out was not put in: at midday it
  covers the Sun at Tanis 5.1 min after impact, before the first tremor; by day its near side is in shadow and nobody would see it
  coming; near sunset it is a pale dome; at night it stands in sunlight above the Earth's shadow and lights the ground to ~1,300 lux.
  **Its sensitivity is measured, not guessed**: a tenth of the rock hides the midday Sun 50 s later, a hundredth only halves it
  (47 % left). The first draft claimed a hundredth would do; the gate caught it. Near sunset the depth in front of the Sun is only ~5,
  so THAT time depends on the grain size (0.7 mm, assumed).
- **Heat at the ground** is Goldin & Melosh 2009's 5–15 kW/m² (`'search'`), with glow.js's timing; glow.js's own ~100 kW/m² is what
  arrives at the TOP of the air. **Light**: a 1,600 K layer gives 0.18 lm/W, so a sky that burns skin is ~1,500 lux of dull orange.
- **The scene** `js/chicxulub/stage-ground.js` draws in the page's OWN renderer (`stage.setGuest(view)` lends the canvas; no second
  WebGL context). Landscapes are INVENTED (river plain, palm shore, lava plateau). Display, all in `GROUND_DISPLAY` / `EYE`: the eye's
  adaptation (light^0.27), a faint even light in total darkness, how far the picture shakes, the glow drawn at 0.62.
- **Sound** `js/chicxulub/stage-sound.js`: synthesised, created only on a press. The kernel says how loud and WHEN; two silences are
  physics (the impact until its blast arrives, the burning sky always). The blast plays once, when the clock passes its arrival.
- **The controls** `js/chicxulub/stand.js` (imported on the first press; `?stand=tanis|gulf|deccan&hour=morning|midday|evening|night`).
  `standClock` gives every event its share of the slider; "Real time" is one second per second. Near things always move at natural
  speed. The camera turns to each event until the reader drags; reduced motion ⇒ no shaking and no eased turns.
- **SKETCH, disclosed**: when and how long the river surges (height and number are the paper's), P and S strength beside the surface
  waves, how long the blast wind blows, how fast the Gulf deepens.
- **NOT modelled**: fires, animals, weather, the cloud running into itself, rock launched over more than an instant, shelter.
- **Not checked**: a real GPU, a real phone, and how it sounds on real speakers (the mix was measured on an offline render only).

### Z. The crater from published shock physics — *built 2026-12-27*

- **Source**: Collins et al. 2020 (Nat. Commun. 11, 1480, CC BY 4.0), four iSALE-3D runs with movies (90/60/45/30°, 12 km/s)
  and Table 1's eight sizes. Reachable from the build machine through PMC's open-access bucket
  (`https://pmc-oa-opendata.s3.amazonaws.com/PMC7251121.1/…`). `scripts/build-chicxulub-crater-runs.py --src <dir>`
  (sha256-pinned inputs, needs ffmpeg, pdftotext, numpy; `--check` reproduces the bytes) writes `js/chicxulub/crater-runs-data.js`
  (the ground every 5 s) and `data/chicxulub/crater-section.*` (the 60° run's rock on a 0.25 km raster).
- **Kernel** `js/chicxulub/crater-runs.js` (PURE; its header lists what is the runs' and what is ours). `scene-model.js timeline(fwd,
  { crater: 'sketch' })` is the old law, kept as the A/B and the negative control.
- **What was wrong before** (measured): the floor was deepest at 74 s, when the hole was widest; in the runs it is deepest at 20 s
  (29 km) and already rising while the hole still widens to 72 s. There were no walls (at least 25 km high downrange, ~18 uprange at 60°),
  the mountain came late, and the body touched down at the crater's centre instead of ~23 km uprange of it. The old WIDTH against time
  was about right.
- **Checks nobody fitted**: the 90° run is its own mirror image to 0.26 km rms; our own scaling law gives the eight runs' transient
  craters to ×1.015 on average (1.15 at 90° falling to 0.89 at 30°, recorded) and the depth of our own hole to 1 %.
- **Recorded, unexplained**: final hole widths read 4–7 % under Table 1's along-range diameters in every run. The runs' annular trough is
  4–5 km deep against the 1.8 km of the measured basin; from the time the mountain is gone the surface passes to the measured basin.
- **The cut** (`stage-section.js`, a renderer; button "Cut it open"): the run's rock laid on the stage's own ground. Before the impact it
  shows the first frame, which marks the rock that will melt and the rock that will become the ring (5–14 km down).
- **The view**: an iris (`glow.js irisGain`, display) closes while the fireball fills the picture, so the hole is no longer hidden behind a
  white blob from 3 to 40 s; the curtain is a sheet on the fragments' own launch laws; the pushed-back sea goes round the hole itself.
- **Not done**: the 20 km/s runs have no movies; nothing finer round the circle than downrange → uprange; the breach the sea returned
  through is still our sketch, though in the 60° run the uprange (north-east) rim ends 0.7 km high against 2.6 km downrange, which is
  the side the breach is thought to be on.

### V. The air and what glows — *built 2026-12-25*

Asked for by the owner ("lots of work to do on the modelling visuals and atmosphere"). Judged on frames
captured across the whole clock before and after (software renderer only — still unseen on a GPU).

- **What was wrong (measured on the frames):** the sky was black at every scale; the open bowl read as a flat
  grey disc; the fireball was a billboard that whited out the frame; the ×1000 seismic ripple, drawn in the
  ground's positions under a 19° Sun, threw spiral shadow bands across the whole sea; a straight edge crossed
  the water where its depth colour hit a hard cap; the dust veil was striped (sine mottle).
- **The sky and the haze** are EarthView's model (`js/earth-sky.js`, `EARTH_SKY_GLSL` interpolated — one copy):
  a far-plane sky pass, and the haze in front of the ground / sea / globe / continents patched into three's own
  materials before the tone curve (`js/chicxulub/stage-air.js applyAir`). From orbit the march starts at the
  100 km shell, so the limb is the air's true thickness; the drawn halo sprite is kept only for `?air=0`.
- **What glows** is `js/chicxulub/glow.js` (PURE, gate §24): Planck × CIE → colour (exoplanet/sky.js's
  functions, imported; 6500 K and 2856 K land on the Planckian locus); the fireball's temperature (a SKETCH:
  12 000 K → the scaling law's 3000 K → cooling with the fade, power ∝ T⁴); the lining's temperature from the
  stage's melt glow (SKETCH). The fireball and plume are ONE emission march (soft ball + widening column,
  noise billows are display, drawn translucent on purpose).
- **The re-entry heat pulse** (new physics): speed and timing at each distance are the exact Kepler flight
  (`ballisticFlight`), the pulse lasts from the flattest (30°) to the steepest (60°) launch's arrival
  (assumed), the mass is the 3 mm global layer spread evenly (assumed). MEASURED: ~45 kW/m² at 100 km,
  ~118 at 1000 km, ~133 at 2000 km, ~99 at 5000 km, ~25 at 10 000 km (top of the atmosphere, peak), lasting
  1.3 / 5 / 8 / 23 / 160 min. Its time-mean is `reentryHeating` at the same speed and duration (identity,
  gated). It is an UPPER bound and ~5–10× the ~10 kW/m² at the ground that published models give (recalled) —
  never tune toward that; the difference is self-shading, the up-going half and an even layer. Beyond
  ~12 000 km the paths are near-escape orbits and the pulse is spread over hours to days (jumpy with distance:
  which launch angles still reach changes).
- **Fixed on the way:** the ripple now rides in vertex attributes (height + radial slope), so it is drawn and
  shaded but casts no shadow, and the SEA SURFACE carries it too (the waves are ~100 km long over ~1 km of
  water); the water's depth colour saturates smoothly and runs out to the globe's ocean colour at the disc's
  edge; the veil's mottle is noise in its shader; the bare sea floor is sediment-coloured, not navy.
- **Second pass, same day:** the AIR BLAST is a pale band behind the kernel's front (`scene-model.js blastState`:
  `frontsAt` + `airBlast`, opacity a log stretch 1 kPa → 10 MPa; band width is display); the TSUNAMI is a wave on
  the sea at true height (`tsunamiCrest` / `tsunamiHeightKm`: the kernel's front and `tsunamiAt` height, the hump +
  trough shape `WAVE.verified` false), in a water-only vertex attribute; MEASURED on the frames: over the shallow
  south-west shelf (0.1 km of water) the trough drops the surface below the sea floor and the shelf is drawn bare —
  a drawdown the 1.5 km anchor implies there, not a tuned effect; the glowing re-entry sky LIGHTS THE GROUND under it
  (display gain, `AIR_DISPLAY.reentryLight`).
- **Not done (next):** fires; the plume as a lit ash cloud once it cools; the
  basin's concentric terrace shading still reads as rings at ×1; a first look on a GPU (the `high` rung —
  40 march steps, 4 noise octaves — has never been seen; the software rung is 20 steps and grainier).

### U. A full climate model (CESM on HPC) — *planned 2026-12-21*

The owner chose to run the reconstruction on CESM on real HPC rather than a small
model here. The plan is its own document, `CHICXULUB_CESM_PLAN.md`: reproduce a
published NCAR K-Pg run first, then a 66 Ma control and an impact ensemble forced
from this page's own kernels, baked into a replay bundle and scored against the
record and against `dust-column.js` / `dust-zonal.js`. Nothing is built yet.

### T. The continents of 66 Ma on the globe — *built 2026-12-20*

Next step (1) from §S. `scripts/build-chicxulub-paleo-map.mjs` runs the plate kernel
(`js/paleo/rotations.js` on Müller et al. 2019, CC BY-SA 4.0 — the derived file
carries that licence) on every continental-crust polygon that exists at 66.04 Ma and
on today's coastlines, and writes each point as (distance°, bearing°) from the crater
at 66 Ma (`data/chicxulub/paleo-map-66.json`, 373 KB, `--check`) — the frame the
stage already places the 66 Ma sites in. `js/chicxulub/paleo-map.js` (PURE) holds the
ONE `azimuthal`, point-in-polygon, spherical area, and the mesher; the stage only lays
the triangles on the globe 6 km up (depth precision at 40 000 km is ~1 km) and hides
them inside the local scene (the disc has its own ground and sea) and below 1800 km of
camera range.

MEASURED, not tuned: 420 of 420 polygons drawn, none dropped near the antipode; the
crust covers 38.56 % of the planet at 66 Ma and the same polygons today (rotation
preserves area, gated to 1e-4; measured flat in the crater-centred plane it reads
2.1× — the control); the reconstructed Deccan site lies in plate 501's crust (India)
and in NO crust if the plates are not moved (the control); Tanis lies in plate 101's.

ONE BUG FOUND ON THE WAY: triangulated in the crater-centred azimuthal plane, plate
566 (166–175° from the crater) overfilled 3.4× — near the antipode that plane
stretches a small polygon across 56° of bearing and its edges cross. Each ring is now
triangulated in an azimuthal plane about ITS OWN centre (`meshRings` `local: true`;
`local: false` is the gate's control): the drawn triangles cover the crust to 0.03 %
(worst polygon 7 %, the coarse rings' trapezoid area), and no edge is over 2° so no
chord sags under the 6 km lift. The browser gate reads a South-American crust point
as tan and an ocean point as blue, and the land point as ocean blue with the layer off.

WHAT IT IS NOT, and the page says so: the fill is continental CRUST, much of it under
shallow sea at 66 Ma (the crater sat in a flooded platform); the lines are TODAY's
coastlines carried back, not a palaeo-shoreline; the frame is the model's mantle frame,
not palaeomagnetic. A 66 Ma shoreline (a palaeogeography such as PALEOMAP's) would be a
separate, differently licensed dataset — not built.

### S. Lofting with seasons, speed, and the veil seen from space — *done 2026-12-20*

LOFTING WITH THE SEASONS (measured, `runZonal`, dt 2 d): the share of the dust's
heat that lifts it — 0 / 0.1 / 0.3 / 0.6 — clears the sky at 6.14 / 6.32 / 6.55 /
6.67 yr without seasons and 5.91 / 6.18 / 6.41 / 6.50 yr with them; darkness 3.6–3.8
yr in every case. The seasonal overturning takes ~0.15 yr OFF every lofting case.
Neither gets near the published ~15 yr: in this model rising heat plus a seasonal
stratosphere does not hold the dust up. What is left to try is outside the model:
mesospheric transport above 60 km, coagulation, and the published model's own
injection height and size distribution.

SPEED (measured on SwiftShader, 1440×900): the posterior's eight weighted quantiles
sorted 664 200 indices with a comparator each — now a stable LSD radix sort of the
values' IEEE bits (`sortedOrder`, gated ≡ the comparator order incl. ties, −0 and
negatives, with a tie-reversed order as the control; every reconstruction output
byte-identical): 1.16 → 0.71 s per reconstruction, longest load task 1.85 → 1.45 s.
The stage no longer recomputes positions and normals when the ground has not moved
(`skippedShape`), the melt-sheet crack pattern is worked out once per vertex, and the
sea field looks up each point's returning-sea speed once (`front[k]` = `frontAt(az)`,
gated against `edgeKm`; a 400-instant hash of levels/candidates/flow is identical to
the committed code). Scrubbing late in the timeline 31 → 11 ms. Frame time on a
software renderer is GPU emulation (~0.5 s/frame, 544 k triangles with the shadow
pass) — not JavaScript.

THE VEIL FROM SPACE: it was Lambert-lit by the same Sun the darkness dims, so the
post-impact planet read as a flat grey ball. The darkness is UNDER the dust; the
top of a layer with single-scattering albedo ~0.9 is in full sunlight. The veil now
has its own shader lit by the UNDIMMED Sun (day side, soft terminator, faint night
floor — display). Gate: the sunward half is bright at 120 days (< 0.1 % light below)
and goes dark when the light is turned round (`setVeilSun`, the control).

NEXT STEPS TOWARD A REALISTIC PICTURE (not built): (1) the 66 Ma continents from the
plate model (`js/paleo/*`, Müller 2019 — the coastlines are today's carried back and
must be labelled so) on the globe; (2) a scattering atmosphere shell (impact-parameter
shading, never `pow(rim, n)` on a back face) so the limb and the sky over the crater
read as air; (3) a volumetric dust plume and veil (ray-marched density from the
zonal model's own fields instead of a textured shell); (4) a shallow-water solver
for the returning sea (waves, run-up, the seiche) in place of the level-filling
sketch; (5) HDR bloom on the fireball and re-entering ejecta, and night-side glow
from the ~hours of infrared pulse; (6) a GPU-instanced ejecta curtain with
per-fragment cooling colour from its own flight.

### R. The overturning's seasons — *built 2026-12-20*

The Brewer–Dobson circulation in `dust-zonal.js` ran the same −P₂ pattern all
year. `BD_SEASONS` gives it seasons, on the vortex's own lagged calendar
(d = (bgN − bgS)/contrastMaxK): the winter pole takes `winterSplit` (0.8) more of
the sinking and the summer one less; the summer pole's sinking fades above
`summerTopKm` (20 km, over 5 km), because planetary waves cannot climb through the
summer easterlies; the whole pattern is scaled by 1 + b·d with
b = (r − 1)/(r + 1), r = `nhWinterRatio` (2); tropical upwelling is rescaled at
every face so the pattern keeps zero area mean (continuity, gated: an even tracer
stays even). Under the global-mean Sun, or `bdSeasons: false`, the old pattern is
used bit for bit (gated with `Object.is`).

Checked against search results ('search' rows in `ZONAL_RECORD`): the summer cell
below ~50 hPa (Rosenlof 1995 via Young et al. 2012; Birner & Bönisch 2011's single
deep winter cell) and the factor-of-two annual cycle of tropical upwelling with a
northern-winter maximum (ACP 2019 also finds it semi-annual higher up — not
modelled). The 0.8 split is a sketch (`bd-split`, false).

MEASURED, nothing tuned: winter descent at 30 km 1.19 mm/s north / 0.61 south
(0.51 without seasons); upwelling swing 0.68–1.32 (ratio 1.95, annual mean 1.001),
peaking ~36 days after the December solstice. Darkness 3.91 → 3.79 yr, clear
6.14 → 5.91 yr, poles ~0.2 yr shorter, hemispheres even after 1.25 yr instead of
1.48 from the cap start, loft 0.3 clear 6.55 → 6.41 yr. The same at 18, 36 and 72
bands. A stronger winter circulation brings dust DOWN faster; it does not explain
the 15-yr lifetime. The stronger flow's upwind spreading (~v·Δy/2) is no longer
under half the eddy K, so the §19 spreading gate was re-based on refinement
(J = 36 within 2 % of J = 18).

The page draws the tropics' upwelling and each pole's descent for three years
against the run without seasons (dashed), with a now-line and a readout; the note's
numbers are the runs' own.

### W. The tsunami, computed — *built 2026-12-25*

`js/chicxulub/tsunami.js` (PURE) replaces the sketched wave and the 1/r rule on the stage and adds Step 3⅔.

- **Start**: the published hand-off (Range et al. 2022, 'search'): 1.5 km high, ~50 km wide, 220 km out, 10 min.
  The first ten minutes stay a sketch between two published points (`earlyWave`).
- **First half hour**: a 1-D nonlinear shallow-water solver (`createSWE`: MUSCL + hydrostatic reconstruction +
  HLL, wet/dry, Manning) along lines out from the crater; the wave breaks and the bore destroys energy
  (1.5 → 0.9 × 10²¹ J). Gated on a lake at rest, Stoker, Ritter, √(gd), 1/√r, Green's law.
- **The planet**: its state at 30 min laid on a ¼° grid, 75° S–75° N (`createOcean`: C grid, forward–backward,
  depth-following speed, walls at coasts), run 40 h over the **Scotese & Wright 2018 PaleoDEM** (CC BY 4.0, from
  EarthByte; `scripts/build-chicxulub-paleodem.py`), the crater placed by the PALEOMAP rotations. Gated against the
  1-D solver on the sphere (two implementations, one answer) and for a continent's shadow.
- **Measured, nothing fitted**: Gulf crest at 1 h 320–690 m (published > 100 or > 300 m); far coasts typically
  7 m, most 0–27 m, 38 % over 10 m (published > 10 m on most N Atlantic and S Pacific coasts); flow there
  typically 1 m/s (published > 1 m/s); half of far coasts reached in 22 h, nine in ten in 33 h; 98.5 % of the sea
  rose ≥ 1 m. **Not matched and recorded**: the ring holds ~370,000× the 2004 tsunami's energy on our reading;
  the published figure is up to 30,000×.
- **A first version was measured out**: one line of sight per bearing over the plate model's continental crust —
  119 of 120 lines stopped at a Gulf coast, because that model has no shorelines. Hence the PaleoDEM and 2-D.
- **Not modelled**: dispersion, rotation, breaking after 30 min, run-up on land (coasts are walls), sub-1° sea
  floor. Next: a dispersive (Boussinesq) term; named coasts read off the map (Brazos, Tanis' seaway); run-up.
- Also added: Step 4½, what the fossil record says happened to life (`LIFE_RECORD`: 6 rows 'search', 3 recalled),
  set beside the effects the page computes. No biology is modelled.

### Y. The rain the steam comes back as, and the tsunami on land — *built 2026-12-25*

Asked for by the owner (the two items §X listed as not done).

- **Rain-out (`js/chicxulub/sea-air.js` `plumeColumn`, `rainHistory`; gate §27).** The plume equations of Morton,
  Taylor & Turner are INTEGRATED (top-hat, entrainment α = 0.1 recalled): they give the level where the plume stops
  being lighter than the air and spreads, the air mixed in by then, and the climb time (1.57/N at any power). The
  integrated top is 5.75 F^¼ N^-¾ against the recalled 5.0 — the first independent check that law has had here.
  Water in = the steam + the vapour in the air mixed in (RH 0.7 assumed); the cold air at the spreading level holds
  almost none of it, so 98 % condenses. ALL of it is taken to fall (upper bound), evenly under the cloud as it was
  when the water went up; the cloud spreads as a gravity current (R³ = 3λN·V·t/2π, λ recalled); drops fall at
  EarthView's own law (`js/weather-derived.js`, imported). MEASURED: 0.246 km³ of rain (0.241 steam + 0.009 from
  the air), a cloud growing to 88 km radius, rain from ~8 min to 3.7 h; 10 mm spread over the footprint, 4 mm at
  50 km, and a rough 0.4 m under the column (the even-spread rule concentrates early rain in a narrow cloud).
  Heights are scaled down together where the top passes the 30 km cap.
- **On the stage** (`stage-air.js`): the spreading cloud is a slab at the kernel's level, radius and thickness; the
  rain is a grey veil under it out to the rain's own radius. Ragged edge and streaks are display. `half` is a
  reserved GLSL word (hit here; `patch` and `flat` were hit on other pages).
- **Run-up (`js/chicxulub/run-up.js`, PURE; gate §28).** `createSWE` gained a `'forced'` inner edge (characteristic
  boundary: the incident simple wave's u + 2c in, the interior's u − 2c out; no other path changed — the bake's
  summary, decay and grid came out byte-identical). `runUpLine` runs the solver across the shoreline and up the land.
  It is held to two closed forms it was not built from: Keller & Keller's sine wave on a shelf and beach (2–4 %) and
  Synolakis's solitary wave (6 %; a beach half as steep as the control). Both laws are recalled.
- **The bake** (`scripts/build-chicxulub-tsunami.mjs` step 4, now ~6 min): 93 lines straight from the source for
  coasts within 1,500 km, 91 lines for far coasts driven by HALF the level the planet run recorded at a coast cell
  (a wall doubles a long wave). MEASURED: near coasts run-up 212 m (41–560), 202 km inland (78–310), flow 90 m/s at
  the old shore; 1,500–5,000 km: 43 m, 22 km; beyond: 9 m (0–28), 2 km (0–12). On the far coasts the water climbs to
  2.07 × the incident wave. 27 of 91 far lines stay dry (the PaleoDEM's shore rises too steeply for 0.5 m of water
  to get onto its first 2 km of land). 24 of 93 near lines reach the end of their land (lower bounds).
- **What limits it:** the land is the PaleoDEM's at 1°; distance inland goes as one over a slope that data cannot
  resolve. One line has no sideways spreading and no valleys. One Manning n (0.03) for all land. The near field is
  hundreds of metres of water moving at ~100 m/s: the shallow-water equations are being used far outside anything
  they were tested on.
- **Not done:** rain that evaporates on the way down; the heat the condensing steam gives the air; where the rain
  falls when the wind blows (none here); sediment the flood carried; a 2-D flood over real coastal relief; the
  published tsunami deposits as held-out checks (none was read).

### X. The sea, the hot rock and the air — *built 2026-12-25*

Asked for by the owner ("atmospherics and oceanic effects in more detail"). Judged on frames first: the sea was a
flat grey sheet under an orange sky; the sky over the site stayed clear blue for a day while the planet view
showed it under dust; nothing stood over the crater once the fireball faded; a label drew a hundred times too large.

- **`js/chicxulub/sea-air.js` (PURE, gate §26)**:
  - *The sea on the melt*: the cooling half-space, q = kΔT/√(πκt), exact and held to a finite-difference column
    (0.05 %). MEASURED for the best-fit impact: each m² of floor gives up ~340 MJ while the basin fills — a 14 cm
    film of sea boiled, or 0.09 K on a kilometre of water — so steam rises only where the water is still a sheet.
    Peak 4 × 10¹⁴ W, 160 kt of steam a second, 0.24 km³ in all over 2.9 h (0.0005 % of the water that refills the
    basin). `QUENCH` (k, ρ, c, 1700 K melt, melt inside the peak ring) is recalled / assumed.
  - *The plume*: MTT's z = 5 F^¼ N^-¾; agrees with Wilson's 8.2 P^¼ to 8 % (both recalled); gives 31 km at the
    peak — beyond either law, so held at 30 km and flagged.
  - *The sea under the glowing sky*: half the re-entry pulse into boiling the skin: up to 3 / 6 / 13 mm at
    1000 / 2000 / 5000 km (upper bound).
  - *The sky under the dust* (`underVeil`): the veil's own optical depth once the debris front is overhead —
    at the crater by 2 min, 420 km out by 10 min. The local scene is drawn at the display floor (0.45) from then.
- **Stage**: the sea is a Fresnel mirror of the sky model, the glowing shell and the Sun (`SEA_OPTICS_GLSL`; the
  ripple that breaks the mirror is display); broken water is white where the wave exceeds 0.78 of the depth
  (`tsunamiFoam`, recalled limit) — MEASURED: the surge over the south-west shelf is broken for ~150 km at 25 min;
  where a trough takes the surface to the floor no water is drawn; the steam is a LIT cloud in the emission march
  (premultiplied blending, so it hides what is behind it) and the plume turns to lit ash as it cools.
- **Fixed**: front labels were sized from a stale matrix after being moved (drawn ~100× too large for a frame).
- **Not done**: the steam is one column over the centre (the sheet really enters from the north-east); the melt
  under a thin crust convects (more heat than the half-space); fires; a look on a GPU. (Rain-out and run-up: §Y.)

### Q. The air's numbers, checked row by row — *done 2026-12-20*

Every recalled number in the dust column and the latitude model now has its own row (`COLUMN_RECORD`, `ZONAL_RECORD`) with a
`verified` flag and the evidence: `'search'` when a search result quoting a source supports the number or the range it sits in,
`false` when nothing was found. The papers' own pages were not reachable, so no row says it was read from the paper. The page
draws the table (`#chx-air-record`).

| Number | Used | Result |
|---|---|---|
| Vertical mixing at 20 km | 0.2 m²/s | supported (0.1–1 m²/s quoted) |
| Rain-out | 5 days | supported ("days to weeks") |
| Dust albedo | 0.92 | supported, but at the absorbing end (central 0.96) |
| Radiative relaxation profile | 38 → 6 days | supported within ~35 % (28 d at 100 hPa → 4 d at 1 hPa) |
| Tropopause | 17 / 9 km | supported (16–17 / 8–9 km) |
| Tropical upwelling | 0.3 mm/s | supported (0.21–0.33 mm/s) |
| Vortex edge | 60° | supported (60°N convention; Nash edge ≤ 65° S) |
| Vortex lag | 25 days | supported for the lower stratosphere; ~15 d at 20–40 km |
| Tropospheric vertical mixing, IR ratio | 10 m²/s, 0.5 | not found |
| Latitude mixing (Kyy) | 3e5 / 1e6 m²/s | not found (Schneider 2000: > ~1e5 required) |
| Vortex contrast, barrier, onset | 50 °C, ÷10, 15/35 °C | not found / sketch |

Measured (gated), not tuned: at albedo 0.96 the column's stratospheric warming falls from +16.3 to +8.1 °C and the darkness is
unchanged; a 15-day vortex lag centres the winter 5.5 days earlier and changes vortex-days by 1–2. Next: the Kyy and barrier
numbers need the 2-D model papers themselves (Newman et al. 1988; Haynes & Shuckburgh 2000).

### P. The polar vortexes — *built 2026-12-15*

`dust-zonal.js` `VORTEX` (recalled SKETCH, `verified: false`). Each hemisphere's vortex strength V ∈ [0, 1] ramps from
15 to 35 °C of a stratospheric CONTRAST (mid-latitudes 30°–edge minus the polar cap, 20–40 km) made of two parts: the
season's own (the cap's night beyond twelve hours, scaled to 50 °C, lagged by a 25-day radiative relaxation, spun up
three years before the impact) and the DUST's (this model's own warming of the mid-latitude stratosphere minus the cap's).
Latitude mixing across the band boundary nearest 60°, from the local tropopause to 50 km, is multiplied by 1 − 0.9·V.
The dust-free contrast is carried beside it, so the comparison is inside one run. Gates (§20): no seasons ⇒ bit-identical
to `vortex: false`; the winter is centred ~18 d after the solstice (lag 0 the control, 1 d); ~111 days a winter at half
strength; a cap tracer keeps 87 % of its dust over a winter with the vortex, 51 % without (the control); the dust adds 48
vortex-days over five years (its contrast off the control: 0).

MEASURED, nothing tuned: the darkness does not move (poles 6.85 yr with and without), because the dust starts evenly spread
and a barrier only holds back a difference — even the 60° cap start loses its hemispheric difference across the equator,
not across the vortex. The dust adds at most ~3 °C to a 50 °C seasonal contrast: its heating peaks at 35–43 km, above most
of the 20–40 km layer. The vortex is drawn on the page (contrast over ten years, small multiples per hemisphere), as a
wall on the latitude slice and as a ring on the stage's veil. NOT in it: planetary waves (the northern vortex breaks up
early in reality), the vortex's own winds and stronger descent, ozone, a seasonal Brewer–Dobson. Next, if wanted: make the
winter cell of the overturning stronger and its descent concentrate inside the vortex.

### O. The dust across latitudes — *built 2026-12-15*

`js/chicxulub/dust-zonal.js` (PURE) runs §N's column in J = 18 equal-area latitude bands — one copy of the
column's machinery, `columnKit` in dust-column.js (runColumn was refactored onto it, bit-identical: every
pinned §N number unchanged) — and adds what a column cannot hold:

- **The Sun by latitude and season**: daily-mean insolation and its sunlight-weighted mean slant in closed
  form (gated against quadrature; the year's area-mean is exactly S₀/4), circular orbit, today's obliquity,
  the run starting at the northern spring equinox (the impact's season is recalled, not checked).
- **The tropopause by latitude** (17 km → 9 km, recalled): rain and tropospheric mixing below the local one.
- **Eddy mixing along latitude** of the mixing ratio on the sphere (K_yy recalled): the north–south pattern
  decays at 2K/a² (ratio 0.997 at J 36); a flat strip is the control (1.13).
- **The Brewer–Dobson overturning**, a recalled SKETCH (0.3 mm/s tropical upwelling, 12–55 km), one P₂ pattern
  with zero area-mean at every height and the poleward drift from continuity — an even mixing ratio stays
  even (float32 storage, 6e-8); dropping the drift piles it up hundreds-fold (the control).
- **Self-lofting with continuity**: `loft` drives ascent only from the heating's anomaly about its band mean
  at each height (the diabatic circulation); the even part warms the air.

Gates (`tests/chicxulub.mjs` §19): the column identity (every band's optical depth equal to the column's at
every step with the global-mean Sun, a flat tropopause and no exchange), mass to 1e-12, the upwind scheme's own
spread (~v·Δy/2 = 1.1e5 m²/s) under half of K_yy.

MEASURED, nothing tuned:

| | dark (whole planet, last day) | sky clear |
|---|---|---|
| the model | 3.9 yr | 6.1 yr |
| without the overturning | 2.9 yr | 4.7 yr |
| 30 % of the heat into rising, with the return flow | 3.6 yr | 6.5 yr |
| — the same, no return flow (control) | 4.9 yr | 8.9 yr |
| — one column, all heat lifts (§N) | 4.2 yr | 15.1 yr |

The poles stay dark ~6.5–7 yr (a low Sun through a long slant; every winter darkens them again), the tropics
~3.8. Dust starting within 60° of the crater evens out between hemispheres in ~1.5 yr and changes the
darkness by < 2 %. **Lofting does not explain Senel et al.'s ~15 years** in this model: most of the dust's
heating is spread evenly over the planet and cannot lift anything once the air that rises must sink elsewhere.
Not modelled: the circulation answering the cooled ground, the polar vortex, longitude, the young Sun.
On the stage the veil's thickness follows each band (the column's veil law at the band's year-mean slant,
`veilAlphaAt`); the five page runs go through `dust-worker.js` (two Workers, inline fallback).

### N. The dust and the air over time — *built 2026-12-15*

`js/chicxulub/dust-column.js` (PURE) puts §M's grains in a global-mean COLUMN of air, 0–100 km in 1 km cells, twelve sizes, daily steps for 20 years, and lets the air act on them and them on it. Settling is atmosphere.js's own `settlingSpeed` (imported). Transport is a REMAP: each step the cell faces ride dz/dt = u(z) (RK4, sub-stepped) and each cell's mass, with a monotonised-central linear slope, is laid back on the grid — exactly conservative and positive at any Courant number. The first version used implicit upwind, and its blurring alone kept the dust up ~60 % longer at 1 km cells (it stays as `advect: 'upwind'`, the gate's control). Eddy mixing acts on the MIXING RATIO (flux −Kρ∂(c/ρ)/∂z); mixing the concentration would push dust up into thin air (the control). Rain washes out below 15 km over 5 days. Sunlight S₀/4 at μ = 0.5 is dimmed cell by cell from the top, 1 − ω = 8 % of each cell's extinction is absorbed, and each cell warms until the background (Newtonian) cooling and the dust's own linearised infrared emission balance it, solved implicitly.

MEASURED, nothing tuned: dark (light < 1 %) for **3.5 yr** with mixing and rain (2.1 falling alone; Senel ~620 d), sky clear (τ < 0.1) at **4.7 yr** (Senel's dust ~15 yr), **99.7 %** leaves by rain, the stratosphere warms by **+16 °C** — small because the thick layer radiates the sunlight straight back (without the dust's IR, several times more: gated). Halving the cells moves the darkness < 4 % (gated).

LOFTING IS A DIAL, NOT A RESULT: a global-mean column cannot hold net ascent (mass continuity), so `loft` ∈ [0, 1] is the share of the absorbed heat that goes into rising at w = Q/S instead of warming the air. 10 % → clear at 8.2 yr, 30 % → 15.1 yr — the ~15 yr is reached at about 30 % — while the darkness hardly moves (3.9, 4.2 yr): lifting stretches the faint tail, not the dark years. Whether the real dust rose that much needs winds between places; this column says so.

Recalled, `verified: false`: the K(z) profile, the 5-day rain-out, ω = 0.92, the IR/visible ratio 0.5, the background cooling time. Not modelled: coagulation, ground IR heating the dust, the young Sun (~0.6 % dimmer), transport between latitudes, the darkness weakening rain. The page draws a height–time map of the dust and of the warming (one soft-log time axis), the column's profile at the slider's time beside it, and the lofting chart; the stage's veil follows the column's optical depth and sits at its mean height ×20 (disclosed). The Sky row on the stage is still Step 4's published climate track, and the stage says the two differ. Next: transport between latitudes (a 2-D zonal model), coagulation, and checking the recalled coefficients.

### M. The air and the dust — *built 2026-12-15*

`js/chicxulub/atmosphere.js` (PURE, `tests/chicxulub.mjs` §17, browser test 'the air and the dust').
- **Passage**: drag on a constant-mass sphere through an exponential atmosphere, ln(v/v₀) = −3C_DΣ/(4ρD), Σ = (p₀/g)/sin θ —
  gated against RK4 on the same equation; the vertical column is the control. MEASURED: ~6 m/s lost of 18 km/s, 0.06 % of the energy;
  each kg of swept air takes ½C_D v² (~160 MJ/kg), the identity gated.
- **Air above the horizon**: m = 2π(p₀/g)H(R+2H), derived exactly for an exponential atmosphere on a sphere, gated against a
  volume quadrature (3.5×10¹⁵ kg, 0.066 %). Escaping it would cost ~30 % of the impact energy. Vickery & Melosh's ~25 km/s minimum
  and ≤ 7 % escaped are QUOTED (`BLOWOFF`, 'search'), never derived.
- **Rock to space**: scene-model's own EJECTA law (imported) — 7.7 % above the 100 km speed, 0.39 % above escape, gated against a
  count of `ejectaFragments` (a mass law ∝ x is the control).
- **Dust**: `VOLATILES.fineDustTg` is now 2×10⁶ Tg, 'search', from the EGU24-6595 ABSTRACT (not the paper). Stokes settling with
  Cunningham slip (slip off is the control: ×10 longer darkness), geometric extinction κ = 3Q/4ρr (reproduces the climate table's
  0.7 m²/g at r = 0.8 µm). MEASURED, not fitted: 2.1 yr of darkness (Senel: ~2 yr / 620 days), insensitive to mass (×100 → < 5 %),
  1.2–2.8 yr across the removal height 12–20 km; but settling clears the sky by ~2.1 yr where Senel kept dust ~15 yr — eddy mixing,
  solar lofting and coagulation are NOT modelled. Size shape (equal mass per log size), 20–60 km layer, 15 km removal are SKETCH.
- **Stage**: the hot tunnel (`WAKE`) and the plume venting up it (`PLUME`) are SKETCH puff clouds; the dust veil follows the debris
  front at `veilState`'s display stretch of τ (≤ 0.6, never opaque) and is drawn only from > 2500 km out (it would be a ceiling over
  the local scene).
- Next: eddy diffusion + solar lofting in the settling (would test the 15 yr), a size distribution from the paper, coagulation.

### L. The sloping sea floor — *built 2026-12-15*

`scene-model.js` `SEA_FLOOR` / `waterDepthKm` / `seaFloorOffsetKm` / `rimCrest` (PURE, `tests/chicxulub.mjs` §16).
The platform shoaled SW and deepened NE (Gulick et al. 2008, 'search'); the ramp runs through the evidence
table's OWN three depths (`TARGET.waterDepthKm` lo 0.1 / value 1 / hi 2 km — one copy) as a tanh along the NE
axis, length 120 km (SKETCH). The ground is the crater's relief (`craterHeightKm`, unchanged — every structure
gate reads it) PLUS the old sea floor; with no azimuth there is no slope, so the radial profile is untouched.
THE FINDING: on this floor the 1.02 km rim is UNDER the sea along 48 % of its length (N round to SE), so the
inflow is no longer one breach — every crest below the sea is a broad-crested weir (`rimCrest`, 1° azimuths, the
highest ground 0.85–1.3 R_f), drowned per crest; the breach stays the LOWEST crest (−0.51 km, at 45°, gated) and
closing it still lets the sea in over the drowned rim, more slowly (4.1 h vs 2.5 h — gated, the old "closed breach
⇒ dry" control is gone because the slope removed it; the new control is a sea below every crest ⇒ dry). The
hypsometry is now 2-D (every azimuth, the finished ground with breach and slope). The pushed-back sea returns at
2√(gd) over ITS OWN depth at the rim (NE 247 m/s, SW 141 m/s), and a SHEET
pours across the empty floor at 2√(gH) over the crest it came over (244 m/s over the breach): NE floor in 1.9 min,
centre 4.6, SW 7.3 (gated); behind its front it drains off high ground (display) and its leading edge and the
falls over the crest are drawn white (`flow`, 0–1). MEASURED, not tuned: 99 % full 2.5 h after the sea comes over
(was 7.7 h through the breach alone), 90 m over the peak ring at 16 min — both inside the cores' "within an hour" /
"within the first day". The stage tints the crater's relief NET of the slope (`groundField.rampAt`) and lowers the
globe by the deepest edge × exaggeration so it never covers the disc. A SCAR found here: the planet's graticule,
faded to opacity 0 near the ground, still WROTE DEPTH and cut a dark line through the (depth-write-off) water
drawn after it — now depthWrite false and hidden at 0; the browser gate's pixel row catches it (52 vs < 15).
NOT modelled: the sheet speeding up down the walls, the platform's real (non-axial) bathymetry.

## 4. Recommended order

**A → C → B → D**, with **F** whenever a GPU machine is available and **G**
when you want it visible. A first because every later number depends on it;
C before B because the new ejecta rows need palaeo-distances; D last of the
four because it needs the masses A confirms. E only if the page should make
claims about the peak ring.

If A stays blocked here, **C** is done (above) and the next best is **B**,
now that the ejecta distances are the 66 Ma ones. **D** was tried here and
now waits on A (see its entry).

## 5. Decisions needed from the owner

1. Can a session get paper access (or can PDFs be dropped into the repo)?
2. Is the page for the public showcase or a research tool first? (Sets how
   much of F and E is worth doing.)
3. Open the PR now, or after step A?

### AL. The dark years, longer: seasons, three winters, and the way up — *built 2026-12-30*

**Asked for:** "Extend the dark years": real seasons at the places, a choice between soot, dust and sulfur, and the rise to orbit after the first day.

**Data.** PANGAEA 909529 holds four files; the dust and the SO₂ run are read now too (`scripts/build-chicxulub-soot-run.py --dir … [--check]`, sha-pinned, one reduction for all three;
`soot-run-data.js` came out byte for byte as before; new `winter-runs-data.js`). Per run: light by month; land and sea by belt; what each calendar month adds to the yearly mean (0.4 °C steps, int8); rain and
evaporation at the three places' latitudes.

**Months** (`seasons.js`, PURE; `after.js seasonAdds`). The runs start on 1 January, the impact was in spring (about 20 April: the page's older choice, assumed). A month is the yearly mean at that moment plus what that calendar
month adds, read at the two times the run passed it, before and after, and joined. **The gate**: started in January the rule must give the run's own months back — it does, to 0.20 °C over 60 months; half a year out it misses
by 4.5 °C on average, without seasons by 2.4. The soot winter's yearly numbers did not change (65,302 compared, none different).

**Three winters** (`after.js makeWinter`, `WINTERS`): soot (dark 20 months, −15.9 °C, within 2 °C after 9.4 years), sulfur (never under 23 % of the light, −14.0, 10.1 years), dust (1.4 % at worst, −4.3, 1.6 years; its grains
clumped and fell — the other team's, the same mass, did not). Each is held to its own curve in the review's figure and not to another's. One switch for the page (`setWinter`, `?winter=`), beside both views and in Step 4, where Tanis is drawn month
by month in all three. The film stays with the soot and with yearly means (it crosses six years in nine seconds).

**On the ground** (`later.js`): the noon Sun of the date; snow and river ice as a day-by-day budget from the runs' rain and temperature with degree-day rules from memory (`PACK`, `verified: false`); a white sky under sulfur (the beam's
light moved into the sky, the total unchanged, drawn). At Tanis under soot: first July 1 °C (was 26), the river frozen from October of the first year to June of the sixth, snow in July of the second, −30 °C in the third winter, first real summer
in the sixth year. India: the rains fail (0.7 against 6.5 mm a day).

**On the planet**: while the clock stands still the picture is of that month (white to that month's frost, the Sun over its latitude); while it plays, the year's mean. Eased over half a second.

**Up out of it** (`ascent.js hazeAt`, `milestonesAfter`; `stage-climb.js` haze pass). **Bardeen et al. 2017 could be read at last** (PMC): soot put in at the tropopause (15 km), lifted to as much as 90 km, the air at 45–60 km more than 200 °C
warmer, below 48 km by year three; ozone down to 20 %, ultraviolet about three times normal in the sixth to eighth year (now in the caption where the Sun returns). Toon, Bardeen & Garcia 2016 (ACP 16, 13185) was read last, once its site was allowed: most of the sulfur and all of the dust come back with the hot debris near 70 km (Gaussian, half width 6.6 km) and may soon have sunk below 50 km, the rest is mixed above the tropopause; so both layers now start at 15 to 50 km (they had been guessed at 16 to 32 and 12 to 45) and how fast they sank is ASSUMED. The same paper sets the dust's mass, 2 × 10¹⁸ g, as an UPPER limit (the lower is zero), and the page says so. Light inside the layer is linear in its
logarithm. From 2,500 km up the layer is left out of the picture (display; the note and a mark on the scale say so). Changing the winter keeps the height: that is the comparison.

**Speed** (software renderer, 1280 × 720, median frame, live version → this): ground 180 → 165 ms, planet 204 → 209, a step of the clock 43 → 39. The climb through the haze is 414 ms.

**Tests**: `tests/chicxulub-seasons.mjs` (51), `tests/chicxulub-after.mjs` §6 rewritten, `tests/chicxulub-winters.spec.js` (4), `tests/chicxulub-years.spec.js` updated.

**Not done.** The three together (nobody ran them in this data set). Light by latitude (the poles clear about a year earlier in Bardeen et al. 2017). Night. Weather. Nobody has seen any of it on a real graphics card.
