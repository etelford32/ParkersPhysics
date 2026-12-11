# EXOPLANET_PLAN.md — the Exoplanet Simulator (exoplanet.html)

Status as of 2026-12-09. The code's own headers are the detailed record (start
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
| F4 · late impacts: seeded bombardment from the Moon's record, ocean boiling + rain-out, craters on the relief | `impacts.js` | 2026-12-11 |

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
- Worker playback: p95 16.7 ms, worst 33 ms over 20 s on SwiftShader.

## 3. Open (ranked)

0. ~~Rebuild the escape model~~ — done 2026-12-10 (ledger rows 5, 32–34).
   Left open there: the oxygen the escaping hydrogen leaves behind (an abiotic
   O₂ atmosphere, Luger & Barnes 2015), a diffusion limit at low XUV, and an
   efficiency that falls at high flux.
1. **Check the coefficients (§4).** Start with the ones that set the newest
   phases: the steam limit and plateau, the runaway edge, the escape rate.
2. **A steam atmosphere during the early magma ocean.** `formation.js`'s type-II
   magma ocean has its own schematic cooling; it should use `steam.js` above the
   runaway limit so both steam phases are one model.
3. **Clouds and vegetation driven by the climate** — today clouds are invented
   and nothing grows. Both would be labelled modelled.
4. **Carbonate breakdown in a hot crust** — the last "not modelled" item on the
   hothouse path (it makes the real path faster).
5. **Real-GPU look check** — every visual was judged on SwiftShader.
6. **Formation and dynamics** — designed below (§3a), not built.

### 3a. Formation and dynamics (designed 2026-12-10, not built)

Today `formation.js` `assembly()` draws 2–5 random giant impacts with random
mass fractions and a period-scaled assembly time; nothing moves the orbit and
nothing hits the planet after the last giant impact. Five phases, each a PURE
kernel with a node gate, identities as the oracle and a negative control, and
each feeding the existing history through ONE seam (no physics in the page):

- **F1 · Accretion as events with physics.** Embryos and giant impacts drawn
  with impactor/target mass ratios, impact speeds v_imp² = v_esc² + v_∞²
  (v_∞ from the local Keplerian shear), and impact angles (the sin 2θ
  distribution, Shoemaker). Each impact's energy sets a melt fraction (the
  magma ocean's depth instead of today's one schematic) and a local
  atmosphere loss (Schlichting et al. 2015, from memory, `verified: false`).
  Water arrives with impactors from beyond the snow line, so the starting
  inventory becomes an OUTPUT with a range, while 'calibrated' stays the
  default. Gate: energy and mass conserved per impact; the Moon-forming
  impact's ~10³¹–10³² J as a sanity bound; uniform-angle draws as the control.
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
- **F3 · Migration.** Type I drift of a growing embryo while the gas disk lives
  (the 3 Myr disk already modelled), a gas giant's type II migration, and
  resonance capture for compact chains (TRAPPIST-1). The planet's formation
  distance becomes a model input with a range, which decides its water (inside
  or beyond the snow line). Never re-places today's catalogued orbit: migration
  ends where the catalogue says the planet is. Gate: the drift rate scales as
  the published Tanaka 2002 form (to be checked), and a no-disk control does
  not move.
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
- **F5 · Seeing it.** The system view draws the migration track and a(t)/e(t)
  over the time slider; the history chart gains an impacts row; a selected
  impact shows its incoming trajectory as the Kepler conic it arrived on
  (computed in the kernel, drawn by the stage).

Order: F2 first (small, self-contained, and it changes S(t) for every eccentric
catalogued planet), then F4 (reuses two gated kernels), then F1, F3, F5.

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
| 11 | stellar · zams | 40 Myr · M^−1.4 | PMS track fit | false | searched 2026-12-10: Baraffe et al. 2015 (A&A 577, A42) has the tracks but its host and arXiv are blocked; no result quoted a contraction time |
| 12 | stellar · lifetime | 10 Gyr · M^−2.5 | textbook | false | searched 2026-12-10: no result stated the scaling |
| 13 | formation · disk | ~3 Myr | Haisch, Lada & Lada 2001 | false | |
| 14 | formation · assembly | 10–100 Myr at 1 AU | Chambers 2004 | false | |
| 15 | formation · magma | type I ~Myr, type II ~100 Myr | Hamano, Abe & Genda 2013 | false | |
| 16 | formation · degassing | most at solidification, rest ~0.5 Gyr | schematic | false | |
| 17 | ebm · calibration targets | 288 K, 44 K contrast | | false | |
| 18 | model · calibration | Bond albedo + mean T of Venus/Earth/Mars | NASA fact sheets | false | |
| 19 | model · massRadius | Forecaster mean relation | Chen & Kipping 2017 | false | |
| 20 | model · rockyRadius | R ∝ M^(1/3.7) | Zeng, Sasselov & Jacobsen 2016 | false | |
| 21 | model · redistribution | ε, day/night | Cowan & Agol 2011 | false | |
| 22 | model · tidalLock | despinning timescale | Gladman et al. 1996 | false | |
| 23 | model · shoreline | I ∝ v_esc⁴ | Zahnle & Catling 2017 | false | |
| 24 | model · stellarMR | R ∝ M^0.8 / M^0.57 | textbook | false | |
| 25 | model · rockMelt | basalt solidus ~1400 K | | false | |
| 26 | model · blackbody | CIE 1931 analytic fits | Wyman, Sloan & Shirley 2013 | false | |
| 27 | model · giantColours | cloud classes by T | Sudarsky et al. 2000/2003 | false (colours illustrative) | |
| 28 | geology · DENSITY | 3.3 / 2.8 / 2.9 / 1.03 g cm⁻³ | | false | |
| 29 | geology · STRENGTH_CAP | 10 km × g⊕/g | rock strength / ρg | false | |
| 30 | evolution · orogen / growth / reorg | τ 150 Myr; growth curve; 150–300 Myr | schematic | false | |
| 31 | transit · LIMB | u1 0.44, u2 0.23 | Sun-like visible | false | |
| 32 | stellar · xuvSun | F(t) = 29.7 t^−1.23 erg cm⁻² s⁻¹ at 1 AU; today 4.64 | Ribas et al. 2005 | search | fit and present-day value quoted in search results citing Ribas 2005; 29.7/4.64 = 6.4 matches the normalised 6.40 t^−1.23 of a 2006 MNRAS letter; original not read. The model passes through 4.64 exactly and within 2 % of the fit 0.5–3 Gyr (gated) |
| 33 | stellar · xuvSaturation | L_XUV/L_bol = 10⁻³ while saturated | Jackson et al. 2012; Pizzolato et al. 2003 | search | ~10⁻³ for Ro < 0.1 and 10^(−3.2±0.3) quoted in search results; applying the X-ray ratio to the whole 1–1200 Å band is the model's choice. The Sun's saturation time is SOLVED from rows 32–33 (59 Myr), not typed |
| 34 | stellar · xuvSatMass | t_sat ∝ M^−1.4 | from memory (~100 Myr FGK, ~Gyr M dwarfs) | false | the ~100 Myr FGK figure was quoted in search results; the mass exponent was not |
| 35 | orbit · tides | constant-Q e-damping and heating (Goldreich & Soter 1966 form) with model.js k₂/Q | from memory | false | not yet searched; the 21/2 coefficient and the free/forced 0.5 threshold are both unchecked |
| 36 | impacts · bombardment | v∞ 17 km/s at 1 AU ∝ orbital speed; 25 % of the energy boils water; survival 200 / 1000 / 4000 Myr; impactor density 2500 | from memory (Sleep et al. 1989 for the ocean-boiling scale) | false | the Earth/Moon ratio 1.40 it implies is the textbook ~1.4 (also from memory); nothing searched yet |

Progress: 9 of 36 rows checked (2026-12-09: rows 1, 2, 4, 6, 7, 10 — none needed its value changed; 2026-12-10: row 9, which DID — see its evidence; rows 32, 33 the new XUV history). Row 5 was checked, FAILED, and is now REBUILT (an XUV-driven energy-limited law); its ε stays `false`, the XUV inputs it now rests on are rows 32–33 (checked) and 34 (not). Rows 8, 11, 12 were searched without a source quoting the number. Since 2026-12-10 PubMed Central answers with a CAPTCHA, so no full text is readable from the sandbox. `tests/exoplanet-model.mjs` fails if this ledger's count of checked rows and the code's disagree, and on any checked row without evidence.

Order of work: rows 1, 2, 4, 5 (they set the runaway and steam phases), then
6–12 (the carbon cycle and the star's history, which set the whole time line),
then the rest.

## 5. Testing

- **Node gates (CI `exoplanet-kernels.yml`, job `kernels`)**: `exoplanet-model`
  29 · `exoplanet-ebm` 14 · `exoplanet-geology` 19 · `exoplanet-transit` 9 ·
  `exoplanet-history` 35 — 106 checks.
- **Browser (CI job `browser`, since 2026-12-09)**: `tests/exoplanet.spec.js`,
  12 tests, ~1.2 min on Chromium/SwiftShader. Until 2026-12-09 it ran only by
  hand.
- Not covered: real-GPU rendering; the coefficients themselves (the gates prove
  self-consistency, not that a recalled number is right — that is §4).
