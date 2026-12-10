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

## 2. Measured (pinned in the gates — do not tune toward or away)

- Earth today: 288 K, equator–pole 44 K, ice edge 70° (unasked), ~70 % ocean.
- EBM warm/frozen loop: a warm Earth freezes between S 0.80 and 0.79; a
  snowball melts between 1.00 and 1.02.
- Sun at ZAMS 0.716 L☉.
- Earth's future: the runaway starts ~+0.42 Gyr; ~231 bar of steam at
  ~1500 K for ~90 Myr while the water escapes; then the dry hothouse,
  787 K and 49 bar at +2 Gyr on both grids (740 K / 32 bar until 2026-12-10,
  when the moles-to-bar conversion was made exact — ledger row 9).
- Pressure following: the hothouse carries > 10× today's heat pole-ward; held
  at today's transport (the negative control) the equator–pole contrast is
  > 2.5× larger. Earth today's transport moves < 0.5 %.
- Worker playback: p95 16.7 ms, worst 33 ms over 20 s on SwiftShader.

## 3. Open (ranked)

0. **Rebuild the escape model** (ledger row 5): an XUV history per star and the
   energy-limited law, which today's constant overstates ~35× for the late Sun.
   It sets how long the steam phase lasts, so §2's 90 Myr will move.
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
| 5 | formation · escape | 26.2 m GEL Myr⁻¹ × S × g⊕/g | energy-limited escape | false — **checked, does not hold** | the energy-limited law (ε π R³ F_XUV / GM, the form Luger & Barnes 2015 use, ε 0.1–0.3) at today's solar XUV (~4.6 erg cm⁻² s⁻¹, from memory) gives ~0.75 m GEL Myr⁻¹ — 35× below the code; and it scales with the star's XUV, which FALLS with age, not with bolometric S. The 90 Myr steam phase rests on this number. Fixing it is a model change (XUV history per star), not a coefficient edit — open, §3 |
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

Progress: 7 of 31 rows checked (2026-12-09: rows 1, 2, 4, 6, 7, 10 — none needed its value changed; 2026-12-10: row 9, which DID — see its evidence). Row 5 was checked and FAILS: it stays `false` until the escape model is rebuilt. Rows 8, 11, 12 were searched without a source quoting the number. Since 2026-12-10 PubMed Central answers with a CAPTCHA, so no full text is readable from the sandbox. `tests/exoplanet-model.mjs` fails if this ledger's count of checked rows and the code's disagree, and on any checked row without evidence.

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
