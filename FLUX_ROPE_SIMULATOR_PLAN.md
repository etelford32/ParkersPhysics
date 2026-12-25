# Flux Rope Simulator — engine & page plan

> Status doc. Product name: **Flux Rope Simulator**. Page: `flux-rope.html`.
> Engine: `rust-flux-rope/` (crate `flux-rope-core`) → committed WASM at
> `js/flux-rope-wasm/flux_rope_core.wasm`, loaded by `js/flux-rope-kernel.js`.
> Physics equations live in `FLUX_ROPE_PHYSICS_SPEC.md` — the Rust is a
> transcription of that spec, not of a paper. Read the spec before editing
> the crate. `cargo test` in `rust-flux-rope/` gates the physics;
> `node tests/flux-rope-kernel-smoke.mjs` pins the committed WASM against the
> St. Patrick's 2015 ground truth in `data/hindcast/`.

## 1. Why this exists

Every downstream sim on the platform — ring current, Shielding Lab / SAPS,
EarthView verdicts, AurOracle, the Dst pipeline — is driven by solar wind Bz,
and today can only be driven by *observed* L1 data (30–60 min of physical lead
time). The flux rope engine models the CME itself as a magnetized structure
(3DCORE-class semi-empirical torus), propagates it Sun→Earth with drag-based
kinematics, and produces a **forecast Bz(t) at L1 with 1–3 days of lead time**.
That forecast then drives everything else.

The differentiated claim: **browser-native ensemble flux-rope forecasting with
real-time data assimilation.** WSA-Enlil is a cone model — no internal field,
no Bz. Research codes in this class (3DCORE, OSPREI) are offline Python tools.
A Rust/WASM core that runs a 1,000-member ensemble in the browser in under a
second, updates its posterior as spacecraft data arrives, and pipes the result
into a validated Dst pipeline is the SBIR Phase I feasibility exhibit.

**The engine is the product; the page is the demo.** `flux-rope-core` is a
pure library — no rendering, no DOM, no fetch — consumed by the flux rope
page, later by ring-current forecast mode, the space-weather dashboard,
AurOracle tiers, and (SBIR deliverable path) a native server-side API build of
the same crate.

## 2. Decisions on record (2026-07-21)

| Question | Decision |
|---|---|
| Page / product name | `flux-rope.html`, **Flux Rope Simulator** |
| Dashboard integration target | `space-weather.html` (exists) — add rope predictions; make the page more customizable / user-centric (Phase 4) |
| Heliosphere rendering stack | **GLSL/WASM** (repo-native WebGL2 + kernel), NOT Three.js |
| AurOracle alert-sender fix | **rides along** with Phase 4 alert integration, not sequenced before |
| Legacy repo pass | `Clstl_Smltr` is retired — this repo is the only target |

## 3. Architecture

- **`rust-flux-rope/`** — standalone crate (repo convention: excluded from the
  root workspace; own Cargo.lock). No wasm-bindgen: plain `extern "C"`
  exports, loaded with `WebAssembly.instantiate` in browser AND Node.
  Modules: `geometry` (tapered torus, frames, HEEQ→GSE), `field` (Gold-Hoyle +
  Lundquist behind one enum), `kinematics` (DBM analytic + self-similar
  expansion), `spacecraft` (synthetic in situ series), `ensemble`
  (deterministic seeded sampling, percentile fans, arrival stats).
- **`js/flux-rope-kernel.js`** — loader/wrapper mirroring
  `js/ring-current-kernel.js` (URL or bytes source; map getters copy out of
  WASM memory).
- **`js/solar-wind-driver.js`** — the **universal driver contract** (Phase 0):
  every sim consumes a stream of `{ t, n, v, bx, by, bz, pdyn, source,
  confidence? }` and does not care whether the source is `observed`,
  `forecast`, `hindcast`, or `synthetic`. This is the single most important
  architectural commitment: forecast mode, hindcast mode, and what-if mode
  come for free on every page that adopts it. Test: `tests/solar-wind-driver.mjs`.
- **`build-wasm.sh`** — builds the crate on deploy; the committed binary at
  `js/flux-rope-wasm/flux_rope_core.wasm` is the fallback (rust-shielding /
  rust-ring-current precedent). Refresh it after ANY kernel edit.

## 4. Phasing (dependency order)

- **Phase 0 — Contracts.** `FLUX_ROPE_PHYSICS_SPEC.md` + SolarWindDriver
  schema. ✅ this commit
- **Phase 1 — Deterministic core.** Single rope: tapered-torus geometry,
  Gold-Hoyle field, DBM kinematics, virtual L1 spacecraft. Validated against
  St. Patrick's Day 2015 (`data/hindcast/st_patrick_mar_2015_replay.json`
  observed Bz/V/N series). Page renders one rope + in situ chart.
  ✅ this commit (see §6 for the validation numbers)
- **Phase 2 — Ensembles.** Prior sampling around the launch fit, Bz percentile
  fans, arrival-time distribution, P(min Bz < −10/−20 nT), ensemble envelope
  rendering. Basic percentile machinery ships with Phase 1 (it is cheap in
  Rust); Gannon sequential-rope hindcast completes this phase.
  ✅ complete (2026-07-21): multi-rope trains in the kernel (spec §10 —
  superposition + containment-count overlap diagnostic + joint per-member
  ensemble sampling), `GANNON_FIT` 2-rope hand fit (X1.0 + X2.2 AR 13664
  launches, +20.25 h apart) vs the baked L1 driver bundle
  (`scripts/build-gannon-l1-replay.mjs` → `data/hindcast/
  gannon_may_2024_l1_replay.json`): min Bz −43.8 vs −44.17 nT (0.9%), timing
  Δ1.0 h, full-window r = 0.71, both southward episodes reproduced.
  Honest misses on record: X3.9/X5.8 CMEs unmodeled; no rope–rope
  compression (rope A's compact/strong fit absorbs it) — the Phase 5 case.
- **Phase 3 — Live + corrections.** DONKI CME ingestion, live DSCOVR overlay,
  sequential importance resampling (particle filter) over the ensemble as L1 /
  STEREO-A data arrives, dashboard fan integration.
  ✅ complete (2026-07-21): kernel particle filter (spec §11 — Gaussian
  reweighting, weighted fans/probabilities, ESS-floor likelihood tempering
  with the temperature SURFACED, reweight-only so the advancing now-line
  never degenerates), DONKI seeding conventions (spec §12,
  `js/flux-rope-live.js` + fixture gate), live RTSW L1 driver via the
  SolarWindDriver contract, page: the scrub cursor is the now-line (fan
  narrows live, ESS/λ chip, weight-faded spaghetti, on/off toggle), τ-clock
  time discipline (sim time = τ × wall clock, ×1/×100/×1000/×10000),
  true-3D raymarched WebGL2 heliosphere with orbit camera, and the first
  space-weather.html insertion (`js/flux-rope-dashboard.js` — the fail-quiet
  "next" panel under the arrival-only DBM section).
  ✅ STEREO-A pre-arrival conditioning (2026-07-21, spec §13): auxiliary
  observer in the ensemble run (RNG-free — L1 prior bit-identical), JOINT
  L1+STA likelihood with a single temper, drift ephemeris (disclosed ±3°,
  editable on the page), fail-quiet beacon fetcher, and the OSSE
  validation: pre-arrival STA flank data collapses ESS to the floor,
  raises P(hit) 0.51→0.60 before L1 sees anything, and cuts the future-L1
  forecast error 774→342 nT. Remaining Phase 3+ items: resample-move for
  iterated filtering; archived-beacon STA fixture for a real-storm
  (Gannon-era) STA validation.
- **Phase 4 — Consumers.** ring-current forecast mode via SolarWindDriver,
  space-weather.html customizable dashboard + rope fan, AurOracle tiered
  alerts (Watch → Warning → Nowcast; alert-sender fix rides along), EarthView
  3-day outlook, Gannon three-way validation page (observed vs rope ensemble
  vs BATS-R-US through the same Dst pipeline).
  ✅ first consumer wave (2026-07-22): the SHARED forecast provider
  `js/flux-rope-forecast.js` (one pipeline — DONKI → seeded ensemble →
  particle-filter conditioning on live L1 — returning the fan, a
  SolarWindDriver with source 'forecast', and a scalar summary; fixture
  gate tests/flux-rope-forecast.mjs; the space-weather dashboard panel now
  consumes it instead of its private copy). Consumers wired:
  · RING CURRENT — js/ring-current-outlook.js: the forecast driver's
    samples feed the SAME integrateDst as the live pipeline (the Phase 0
    driver-contract bet paying out literally) → days-ahead min-Dst /
    storm-class / arrival panel, fail-quiet on ring-current.html.
  · EARTHVIEW — pure `stormOutlook()` in js/verdict-engine.js (fixture-
    tested; watch / warning / arriving tiers) renders a third verdict-card
    sky row from the provider summary; earth.html fills it off the boot
    path, fail-quiet.
  · AURORACLE — THE ALERT-SENDER FIX: api/cron/aurora-alerts.js (Node
    runtime, */15) finally READS the per-subscriber kp_threshold/lat/lon
    columns (write-only since the prefs migration) and implements the
    documented Sender v1 contract, extended to tiers (pure logic in
    api/_lib/aurora-tiers.js + tests/aurora-tiers.mjs): WATCH (1–3 d,
    NOAA 3-day + flux-rope ensemble window) → WARNING (< 24 h) → NOWCAST
    (observed Kp), per-subscriber escalation/cooldown debounce, per-
    recipient Resend sends with token unsubscribe. The flux-rope layer
    runs the committed WASM SERVER-SIDE through the shared provider with
    injected sources — the engine's first server-side consumer (the SBIR
    "API build" seed). Ledger migration
    supabase-aurora-tiered-alerts-migration.sql is committed but PENDING
    apply; the cron self-detects and refuses to send until it lands.
  ✅ Gannon three-way Dst validation (2026-07-22,
  gannon-superstorm.html + js/gannon-dst-compare.js): ONE pipeline
  (integrateDst) driven three ways over the identical window — observed
  SYM-H truth, observed L1 drivers (the pipeline CEILING), and the v1.4
  flux-rope train at launch-time knowledge — with the BATS-R-US GM/IE
  Dst trace wired as an auto-lighting bundle slot (dst_nt in
  gannon_may_2024_hindcast.gm_ie.json; pending the workstation re-run,
  reported honestly on-page). Pinned offline
  (tests/gannon-dst-compare.mjs) + browser gate
  (tests/gannon-dst-smoke.spec.js). THE finding, pinned: even with
  PERFECT L1 knowledge the empirical integrator bottoms at −280 vs the
  published −412 nT (~32% G5 saturation miss) — the page's own argument
  for MHD ground truth, now quantified; the rope leg adds only 35 nT
  RMSE / Δ1.3 h min-timing of DRIVER error on top (its closer −377
  minimum vs truth is labeled as error cancellation, not skill; the fit
  is reproduction, not blind forecast). Remaining Phase 4:
  space-weather customizable dashboard.
- **Phase 5 — Depth.** Empirical sheath model, cross-section deformation,
  CME–CME interaction, EEGGL/SWMF comparison runs, server-side API build.
  ✅ sheath model (2026-07-21, spec §14): R–H-compressed front-side shell,
  phase-flagged deterministic series, per-member zero-mean OU sheath Bz in
  the ensemble (fan carries the sheath band; the filter scores rope-only
  structure). v1.1 fits pinned: St. Patrick's model shock ON the observed
  SSC (baseline 2.3 h early) with rope-onset error 10.5 → 3.3 h; Gannon
  shock +43.3 vs +43.6 h observed with the rope train untouched. New
  largest documented miss: leading-edge Bz compression asymmetry
  (deformation/erosion is next).
  ✅ front-compression asymmetry (2026-07-21, spec §15): pileup-flattened
  front — thinner cross-section, flux-conservation-boosted field, angle-
  weighted by cos of the anti-Sunward angle. v1.2 St. Patrick fit pinned:
  min Bz −23.8 vs −24.25 nT (1.9%) at Δ0.5 h timing (v1.1 had the minimum
  mid-passage, 8–12 h late), shock still on the SSC, minimum lands in the
  front third of the dwell. Per-event physics, not a universal knob:
  tested and REJECTED for Gannon (fc = 0 wins 3 of 4 metrics — its min
  sat 4.5 h into the passage), and the rejection is itself smoke-pinned.
  Honest residual: rope onset ~4 h early with shock and min both pinned —
  a Mach-dependent sheath standoff is the candidate fix.
  ✅ CME–CME interaction (2026-07-22, spec §16): the train becomes a
  system — pairwise nearest-aligned-predecessor partners, wake kinematics
  for followers (frozen-at-launch w_eff + reduced Γ, closed form kept),
  DYNAMIC rear compression of leaders (R–H-capped follower squeeze
  through the generalized two-lobe §15 boundary distortion), and
  wake-conditioned follower sheaths (shock Mach vs the leader's live wake,
  not fresh wind). Gannon v1.3 fit pinned: both v1 absorptions come back
  out — rope A relaxes to plausible values (σ 0.12 AU, 38 nT vs the
  absorbed 0.085 AU / 55 nT) with the squeeze supplying the −44.3 vs
  −44.17 nT minimum (0.3%, Δ1.5 h), and rope B's wake shock reproduces
  the observed MID-STORM internal disturbance (+48.9 vs +48.7 h — a
  feature no earlier generation could represent). Shock stays on the SSC
  (+43.2 vs +43.6 h), dwell 16.8 vs 15.9 h observed (v1.1: 18.5), zero
  overlap superposition; attribution pinned (disabling interaction
  shallows the min 5 nT and mistimes the internal disturbance ~5 h).
  Honest trades on record: full-window r 0.66 vs v1.1's 0.71 (the
  deterministic series now carries zeros through the sheath handover that
  v1.1's overlong rope-A dwell papered over) and rope B's sheath_k = 2.0
  standing in for the missing Mach-dependent standoff.
  ✅ Mach-dependent sheath standoff (2026-07-22, spec §17): the shell
  thickness becomes the Farris–Russell blunt-body standoff
  η·FR(M)·√(σ_eff·d/2) — Mach-dependent, GROWING as the decelerating
  shock weakens, wake-conditioned for §16 followers; η = 0 keeps the
  legacy fixed-k shell bit-identical. v1.4 fits pinned: St. Patrick's at
  the LITERATURE η = 1.1 lands the shock ON the SSC with the rope-onset
  error down 4.1 → 1.4 h and r = 0.686 (best of any generation, dwell
  14.0 vs obs 17.8 h at < −5 nT); Gannon keeps every v1.3 rope-field
  metric bit-identical while η_B = 3.0 (≈2.7× blunt-body — wake pileup,
  honestly reported) puts the internal shock at +48.8 vs +48.7 h and
  retires the k = 2.0 stand-in. New limiting residual, on record: the
  observed St. Patrick's minimum sits AT the leading edge; the model's
  at 22% of dwell — the §15 front-compression clamp is now the
  bottleneck.
  ✅ cross-section pancaking (2026-07-22, spec §18): elliptical
  deformation σ/√A radial × σ·√A transverse, area-preserving (no field
  boost — only the compressive §15/§16 lobes boost), composed cleanly
  with the odd lobes as the even factor of one boundary distortion.
  Honest outcome, pinned: the nose chord is near-degenerate under
  (σ·√A, A) co-scaling — MEASURED on St. Patrick's (r 0.676 vs 0.686,
  onset Δ0.3 h) — so no fitted preset carries an aspect (the §15
  rejection precedent; Gannon trades min 0.3% → 10.1% for r +0.006).
  What the flattening genuinely changes is pinned instead: an 8° flank
  observer misses circular and catches A = 2.5, and ensemble P(hit)
  jumps 0.54 → 0.83 at identical spreads — the documented calibration
  sensitivity of storm probabilities to an aspect single-point data
  cannot constrain (multi-point/§13 or a population prior resolves it;
  future work). Remaining Phase 5: momentum exchange, EEGGL/SWMF
  comparison runs, server-side API build.
  ✅ compounding goes LIVE (2026-07-27, preceded by the deep review in
  FLUX_ROPE_SIMULATOR_REVIEW.md — read it for the findings this closes):
  the validated §16 train physics becomes the live product instead of a
  hindcast-only capability. Kernel: MAX_ROPES 4 → 6 (view uniforms in
  lockstep) + read-only §16 analyzer probes (leader / rear_c / upstream /
  V_MS — spec §9). Seeding: spec §12.1 train conventions
  (selectTrainCmes + donkiToTrainPreset in js/flux-rope-live.js) — the
  last-24 h window ∪ still-in-transit Earth-relevant CMEs as ONE
  interacting train, epoch = earliest = rope 0, MAX-merged spreads,
  identity-folded seeds. Background noise MEASURED (js/flux-rope-noise.js,
  robust MAD of the trailing L1 record; gate tests/flux-rope-noise.mjs)
  and wired — disclosed — into the §14 sheath δ and the §11 filter σ; the
  Bz chart carries the measured ±σ band. The SHARED provider
  (js/flux-rope-forecast.js) models the train for every consumer —
  interaction ON, per-rope driver V fix, honest `cme-train-passed` idle
  (replays opt out via relevanceFilter: false), summary + nRopes — so the
  dashboard panel, Stage, ring-current outlook, verdict card and aurora
  cron inherit compounding forecasts unchanged. NEW PAGE
  flux-rope-live.html — **Compounding Flux Rope Simulator** (nav
  "Compounding Watch"): real-time now-line (τ ×1, filter re-conditioning
  as L1 arrives), the compounding analyzer (pair wake/squeeze facts from
  the new probes + live interaction ON/OFF attribution, the pinned Gannon
  methodology), the noise panel, membership honesty line, and the
  clearly-badged Gannon-hindcast DEMO fallback when the corridor is quiet
  or feeds are down. Gates: tests/flux-rope-live-page.spec.js (offline
  demo + mocked live train), extended flux-rope-live/forecast node gates;
  flux-rope.html and every pinned number untouched.
  ✅ v1.6 + the DAILY PER-FLARE VALIDATION LOOP (2026-07-28): the engine
  gains the remaining compounding math and joins the shipped CME
  validation program as a scored model.
  · KERNEL (spec §19–§21, everything default-off and bit-identical off,
    cargo 72/72): §19.0 piecewise-DBM segment chains (SegDbm — the
    machinery every remaining mechanism shares), §19 contact-impulse
    MOMENTUM EXCHANGE (gap-root bisection, σ²-mass, restitution ε,
    merged-system post-contact regime; momentum conserved to 1e-9),
    §20 EVOLVING WAKE (6-h re-freeze + overtake → fresh wind),
    §21 DEFLECTION (pair wake attraction + east–west drag drift, the
    P(hit) knobs only a ledger can fit). Probes: fr_pair_contact_s +
    setters; dyns cache added (chains made train_dyn genuinely costly).
    HONEST HINDCAST OUTCOME, pinned as a smoke tripwire: momentum at
    defaults on the fitted Gannon train lands the B→A contact at +53.5 h
    (plausible) but OVERSHOOTS the min (−54.6 vs −44.17 nT) — the v1.4
    hand fit already absorbs the approximations, so the preset keeps
    every v1.6 knob OFF and the daily ledger fits ε/refresh/deflection
    on fresh events (spec §19 measured value).
  · MATH MODULES (pure, node-gated): js/forecast-verification.js (exact
    ensemble CRPS + locked-quantile CRPS, Brier + reliability, PIT/rank
    histograms, amplification factor; Gaussian analytic anchor pinned)
    and js/flux-rope-inversion.js (closed-form §5 inversion — Γ from
    transit, (Γ, w) from transit + arrival speed, honesty refusals, and
    retrievedPopulation → the measured priors feedback loop).
  · DAILY LOOP (CME_FORECAST_VALIDATION_PLAN.md program, model_id
    flux-rope-v1): validation-rerun now runs the SHARED provider on the
    committed WASM server-side, locks ONE row per FLARE-ASSOCIATED CME
    of the modeled train (DONKI FLR association, frozen replayable
    inputs, parametric ±σ_v0 arrival windows from the effective wake
    kinematics, train-onset arrival quantiles on the first-arriving
    row), enriches resolved events with Bz-structure truth from
    sw_geomag_dataset (coverage-guarded), and scores arrival error +
    CRPS + Brier trio + min-Bz error + the per-event drag inversion →
    validation_runs kind='flux-rope' with the retrieved-Γ/w population.
    Pure logic in js/flux-rope-validation.js
    (tests/flux-rope-validation.mjs); /api/cme/skill exposes the compact
    flux-rope subset; flux-rope-live.html renders the per-flare
    VALIDATION LEDGER (locked vs truth, skill chips vs the baselines).
  ✅ compounding made VISIBLE (2026-07-30): the GLSL heliosphere view
  renders the interaction physics it previously listed as display-only
  omissions — the §15/§16 two-lobe boundary distortion + §18 pancaking
  (verbatim mirror of rope.rs boundary_distortion: σ_eff = σ·g·f,
  ŝ = s/(g·f), 1/f boost, with the LIVE rear_c(t) squeeze arriving
  through fr_rear_c_at every frame) and the §14/§17 front-side sheath
  shell (fixed-k or η·FR(M) standoff; the shock front draws as a hot rim
  shaded by X(M), the shell interior stays faint so the rope's Bz colors
  read through). Both pages feed the wake-conditioned Mach inputs
  (rearC/apexVKms/upstreamKms) via the probes argument — the view stays
  kernel-call-free, and its X/FR/V_MS mirrors are pinned against the new
  pure ABI probes fr_compression_x / fr_standoff_fr by the kernel smoke.
  flux-rope-live.html additionally gains the INTERACTION MAP
  (drawTrainMap in js/flux-rope/charts.js: heliocentric distance vs time,
  nose→tail ribbons per rope, §16 rear-squeeze glow on the leader's tail,
  first nose-to-tail contact markers, now-line) and the LIVE §16 EQUATION
  readout (gap/q/M_rel/X(M_rel)/rear_c and the wake-shock Mach evaluated
  at the cursor — the real numbers inside the real equations, re-rendered
  as the clock runs; equation cards are nowrap so the panel height never
  oscillates mid-playback). The live-page browser gate now pre-seeds
  cookie consent (the sun-smoke idiom) — the scrub bar sits within px of
  the banner's edge and the click hit-test flaked without it.
  ✅ COMPOUNDING SCORED AGAINST OUTCOMES (2026-08-30): the §16 interaction
  physics itself now gets measured on real events, not just believed.
  · js/flux-rope-compounding.js (extracted from the sun.html consumer —
    ONE implementation shared by the page and the cron): the strict
    counterfactual — second kernel, identical ropes/priors/seed/grid,
    §16 OFF (kernel-documented bit-identical to the non-interacting
    train), prior ensembles both sides, scalars from COPIED member
    arrays (the live pMinBzBelow closure is stale post-assimilation).
    `quantileLevels` emits per-side train-onset arrival quantiles.
  · LOCK (validation-rerun, trains ≥ 2): per-rope `inputs.wake` (leader,
    wake Δv, drag ratio, interaction arrival shift, INDEPENDENT-run
    arrival UTC) + train-level `inputs.compounding` on the
    first-arriving row (ON/OFF scalars + deltas, predicted min-Bz
    amplification via amplificationFactor, OFF-side arrival_q_off).
  · SCORE (flux-rope-validation.js): the SAME shock/min-Bz truth scores
    both sides — arrival |err| ON vs OFF (gain > 0 = §16 helped), CRPS
    gain from the two quantile sets, min-Bz gain, Brier(−20) both
    sides, ampObs vs ampPred over the same independent baseline.
  · AGGREGATE → validation_runs kind='flux-rope'
    metrics.compounding: the §19–§21 FITTING SIGNALS — followerBiasOnH
    (signed; negative with a smaller OFF bias = wake pulls followers in
    too early, the Gannon momentum-overshoot direction ⇒ ε / wake
    refresh DOWN; the reverse = wake too weak), preferOnFrac, and
    ampObs/ampPred (§16 under- vs over-amplification of min Bz).
    /api/cme/skill exposes the compact face (wake_delta_h + train
    deltas + amp_pred) per flux-rope-v1 row. The v1.6 knobs stay
    default-off until this evidence accumulates — fitting them from
    fewer than a handful of scored trains would be curve-fitting noise.
  Remaining Phase 5: EEGGL/SWMF comparison runs, server-side API build;
  the actual ε / wake_refresh_h / §21 fits once metrics.compounding has
  accumulated enough scored trains (the evidence base now exists).

  ✅ THE LEDGER SCORED AGAINST REAL DATA — AND REPAIRED (2026-10-11).
  First audit of what the daily loop actually did in production
  (Supabase + Vercel logs). It had locked 55 flux-rope-v1 rows and seen 8
  real L1 arrivals, but had NEVER produced a skill number:
  · validation_runs_kind_check admitted only backmap/recurrence/cme, so
    every kind='flux-rope' insert failed 23514 (logged 2026-09-16 with 10
    scored events, discarded). Migration addendum in
    supabase-validation-runs-migration.sql — APPLIED 2026-10-11 on the
    author's go (constraint + honest cme_model_skill view).
  · Bz truth never resolved: 48 h of 1-min rows were read in ONE PostgREST
    request, which Supabase caps at 1000 rows → 35% coverage < the 60%
    floor → 'pending' forever. sbGetAll pages it.
  · CCMC moved DONKI on 2026-09-30 and both old hosts began answering an
    HTML announcements page; every caller's res.json() threw, so the WHOLE
    ledger (all four CME models) locked nothing for 11 days. Fixed on main
    by #1039 (api/_lib/donki-upstream.js: the new ccmc.gsfc.nasa.gov
    DONKI-API host raced against the gateway); the cron now also logs
    which host answered each product.
  · LEAKAGE: no issue-before-arrival guard on the flux-rope lock, and
    scoring took the LATEST lock — on 4 of 8 arrivals it was issued AFTER
    the shock (already assimilated from live L1); 7 locks predicted an
    arrival already in the past. filterLockableRows (lock) +
    selectScorableLock (score, /api/cme/skill, and the cme_model_skill
    view in the same migration) fix it; the SQL view and the JS rule were
    cross-checked against each other on production and agree to 0.01 h.
  · The §5 two-observable inversion refused 8/8 real events: the
    "arrival speed" is downstream plasma speed, below the shock speed, so
    no DBM profile fits both. Fallback: transit-only Γ against the
    MEASURED 6 h upstream wind — never the lock's w_eff (a follower's wake
    speed, 775–1229 km/s).
  HONEST REAL-DATA SKILL (6 arrivals with a pre-shock lock, mean lead
  51 h; tests/flux-rope-ledger-real.mjs pins all of it on an md5-verified
  fixture of the production rows + NOAA RTSW minute data): arrival MAE
  18.1 h, bias −17.9 h (EARLY), 3/6 within ±12 h, min-Bz MAE 4.0 nT,
  Brier(hit) 0.30. Paired on the 5 events every model scored: ballistic
  19.3 < flux-rope 21.7 < dbm 22.6 < enlil 30.0 h — all early. (The old
  leaked scoring said 26.4 h.) THE PHYSICS SIGNAL, recorded and NOT acted
  on (6 events is curve-fitting territory — the standing rule): followers
  are early by −16.3 h with §16 ON vs −13.2 h OFF (the wake makes it
  worse), and the 3 retrievable events felt Γ_retrieved/Γ_locked ≈ 3.9×
  the drag the ensemble flew with (locks fly Γ_eff 1–2×10⁻⁸ km⁻¹). Both
  point the same way as the Gannon momentum overshoot: too little drag /
  too strong a wake. The ledger now accumulates this automatically
  (metrics.dragRatioMedian, compounding.followerBias*, paired); revisit
  the Γ prior and §20 wake refresh once ≥5 retrievals land. Also on
  record: the resolver attributed ONE shock (09-09 04:30) to three CMEs,
  and for the 873 km/s Sep 5 CME no drag law reaches an 86 h transit —
  attribution, not drag, is that miss.
  WHERE THE EARLY BIAS COMES FROM (2026-12-11, measured, section 7 of
  tests/flux-rope-ledger-real.mjs): the 8 resolved arrivals claim only 5
  distinct Pdyn steps — resolveEventTruth resolves each event alone, so
  the 09-09 04:30 step is credited to three CMEs and 09-16 11:00 to two.
  On the 3 scored events that have a step of their own the flux rope is
  within ±12 h on all 3 (MAE 6.7 h); on the 3 sharing the 09-09 step it
  is 26–34 h early, past MATCH_H — the step was found near ANOTHER model's
  prediction. And the drag signal above does NOT survive out of sample:
  scaling Γ by the other events' median retrieved ratio (leave-one-out)
  makes arrivals WORSE (MAE 18.1 → 21.9 h), because slow CMEs (v0 < w)
  are accelerated harder. So the Γ prior stays; the open decision is the
  ASSOCIATION rule (one step, one CME — or shared steps marked ambiguous
  and kept out of timing skill). It changes what the ledger scores, so it
  is the author's call. Confirming the 09-09 step needs the R2-archived
  L1 minutes for Sep 7–9 (no longer in Postgres).
  DECIDED 2026-12-12 (owner): a shock credited to several CMEs is
  AMBIGUOUS and stays out of the TIMING score until a person checks it
  (`confirmed_by_human`). `js/validation-scoring.js` `shockAssociation`
  is the one rule (pairwise, 1 h — detected steps are ≥ 3 h apart);
  the cron flags ambiguous scores and records `metrics.association`
  (arrivals, distinct shocks, claims per shock, which events) plus the
  all-claims timing as `metrics.allArrivals`; `/api/cme/skill` flags each
  event's truth (`ambiguous`, `shared_with`) and serves `association`.
  Arrivals and the Bz scores keep every claim. MEASURED: on the fixture,
  timing on the 3 unique arrivals is MAE 6.7 h (3/3 within ±12 h) vs
  18.1 h over all claims, and the "3.9× more drag" signal falls to
  ×1.08 on the two unique retrievals — the drag excess was the shared
  step. Production (read 2026-12-12): 10 arrivals on 6 shocks, THREE
  shared (09-09 ×3, 09-16 11:00 ×2, and 12-04 09:15 ×2 — new), 7
  ambiguous; the leaderboard view under the rule reads flux-rope 6.7 h
  on 3 timed. The view's twin is `supabase-cme-shared-shock-migration.sql`
  (APPLIED 2026-12-12: view gained n_timed / n_ambiguous; cme-forecast.html
  shows shared-shock arrivals and the timed/excluded counts). Still open: the eruption-outlook resolver and
  the catalogue 'cme' study match shocks on their own and are not ported.
  WHY THE TIMING IS FRAGILE, AND THE TRUTH IT LACKED (2026-12-12): each
  model is timed on 2–3 unique arrivals (7 of 10 ambiguous, 0 confirmed),
  and ALL 10 production arrivals had null observed_speed_kms and
  observed_bz_min_nt — the cron filled them only inside the flux-rope
  scorer, for events with a lock < 20 days old, behind a bare catch, so
  the September arrivals aged out while the 1000-row bug kept them pending
  and the Dec 4 CMEs (no flux-rope lock) were never filled. Fix:
  `enrichArrivalTruth` (validation-rerun.js) runs every arrival on its
  own, newest shock first, ≤ 6 per run, through `readSwGeomag` (R2 for
  old days) and `arrivalTruthPatch` (flux-rope-validation.js), and
  reports {shocks, resolved, pending, failed, reasons}. NEW: a SHOCK
  SIGNATURE per arrival (`shockSignature`, validation-scoring.js: 30-min
  medians either side with a 10-min skip; shock = Δv ≥ 20 km/s, n ×≥ 1.2,
  |B| ×≥ 1.2; thresholds from memory, verified:false) — a DESCRIPTION,
  never a filter. MEASURED on the archive: 09-15 18:30 (unique) shock
  +294 km/s ×1.61; 09-09 04:30 (×3) marginal +25 km/s ×1.40; 09-16 00:15
  none; 09-16 11:00 (×2) none, −4 km/s, density ×0.27; 09-17 01:30 none,
  density ×0.39; 12-04 09:15 (×2) weak, +50 km/s, n ×1.23, B ×0.91. The
  detector (one Pdyn sample ≥ 2× the prior median) has no speed or
  compression test, so several "arrivals" are not fast-forward shocks.
  The column is `supabase-cme-shock-signature-migration.sql` — APPLIED
  2026-12-12; without it (other environments) speed + min Bz still land and the run says
  signature_column_missing. `/api/cme/skill` serves `truth.signature`
  (soft read); cme-forecast.html prints it. OPEN (owner's call): whether
  a 'none' signature should leave the timing score or tighten the
  detector.
  COST (measured on production 2026-12-12): one shock's 49 h window is
  ~2 900 rows / ~146 KB from Postgres, or three sealed R2 days for older
  shocks (151 days archived back to 2026-07-12). The cron has 60 s and
  already used ~37 s, so the step has a 12 s wall-clock BUDGET (no new
  shock started past it, the rest counted in `remaining`); shocks still
  gathering data go first and older ones ROTATE by the day
  (`enrichOrder`), so one that never resolves cannot hold a slot; and with
  the column a shock older than 3 days and still unresolved is marked
  `truth: 'insufficient'` and never re-read. In steady state the step reads
  a new arrival for at most 3 days, then never again.
  NEW GATES (now in CI — .github/workflows/flux-rope-validation.yml; no
  flux-rope node gate ran in CI before): tests/flux-rope-ledger-real.mjs,
  tests/validation-rerun-ledger.mjs (the cron end-to-end vs a fake
  PostgREST with the 1000-row cap + kind CHECK and an HTML gateway; the
  pre-fix cron fails 8/9).

### v1.7 — instability growth (2026-12-11, spec §22) — a DIAGNOSTIC, measured before coupling

Adapted from Capellas Coderque, Balmaceda & Nieves-Chinchilla (Sol. Phys.
2026 — not readable from the build machine; findings `verified: 'search'`)
on the method of Florido-Llinas, Nieves-Chinchilla & Linton (2020, read in
full). Built: `js/flux-rope-instability.js` (general-m linear ideal-MHD
growth solver, free boundary; reduces exactly to the 2020 paper at m = 1;
reproduces Voslamber & Callebaut's wall threshold 3.176), the baked
Gold–Hoyle kink table (`scripts/bake-flux-rope-instability.mjs`), the rope
layer `js/flux-rope-stability.js` (e-folds along the kernel's own §4–§5
laws), the kernel's member record extended with twist + B₁AU (stride 9),
`stability` on the shared provider, and readouts on flux-rope.html (Kink
stability panel) and the dashboard forecast panel.

**Decision on record:** the kernel is NOT coupled to the kink. Every
fitted preset reaches 0.09–1.07 e-folds before 1 AU (nonlinear ≈ 4.6), so a
twist-relaxation / rotation knob would be inert on every event we can
score. Revisit only if the ledger produces events whose posterior members
cross the line (the provider's `stability[*].fracNonlinear` says when).
On the 30 REAL locked forecasts (Aug–Sep 2026) the worst member p95 is
2.09 e-folds and ≤ 1 % of members cross — measured and gated (§9 of the
instability test); the live Compounding Watch carries the layer as a
filter-weighted panel. The ledger's systematic EARLY arrivals are the
accuracy lever, not the kink — and they turned out to be mostly truth
ASSOCIATION, not drag (see the ledger note above).
Open: the rope density law is recalled (`DENSITY.verified: false`); the
2026 paper's ζ (Lorentz-force) parameterisation is not reproduced because
its definition could not be read; q > 4 is held by the table; the GH
disagreement with the 2020 paper's q_crit = 1.2 is recorded, not resolved.

## 5. Data inputs

Launch parameters seeded from NASA DONKI CME analyses (manual entry is the v1
fallback — the parameter panel doubles as the manual-fit tool). Real-time L1
from the SWPC feeds already ingested. STEREO-A beacon for pre-arrival
assimilation (Phase 3). OMNI/hindcast bundles for validation. Coronagraph
imagery is display-context only until v3+.

## 6. Validation

Hindcast targets map onto the existing backlog: **St. Patrick's 2015** ✅
(clean single rope — the community benchmark, and the replay bundle already
carries observed 5-min Bz/V/N), **Gannon May 2024** ✅ (CME train — v1 treats
it as sequential single ropes and reports honestly where the no-interaction
assumption breaks; spec §10 records the fit and its misses), then Feb 2022
Starlink, Sep 2017. Metrics: arrival-time error,
min-Bz error, rope-duration error, Bz-shape correlation, Dst-through-pipeline
error, rank histograms for ensemble calibration, skill vs. persistence.
Publish the numbers, including the misses.

The Phase 1 St. Patrick reference fit (parameters + tolerances) is pinned in
`tests/flux-rope-kernel-smoke.mjs` and documented in the spec §8. It is a
**hand fit** (DONKI-informed launch, hand-fit magnetic configuration) — the
honest Phase 1 claim is that the machinery reproduces the event end-to-end,
not that it forecast it blind. Objective fitting arrives with the Phase 3
particle filter.

## 7. SBIR framing

Capability sentence: "A validated, real-time ensemble flux-rope forecasting
engine that predicts the geoeffective magnetic field of Earth-directed CMEs
1–3 days in advance, continuously corrected by in situ data assimilation, and
coupled to a ground-truth-validated geomagnetic index pipeline — delivered as
an API and operator dashboard." The EEGGL/BATS-R-US bridge (already in
`swmf/`) supplies the full-physics cross-check no competitor at this size can
write. Phase I feasibility = working v1 + St. Patrick + Gannon hindcasts.

---

## 2026-12-24 — Solar Flux Rope Simulator: the rotating Sun and predicted eruptions

`flux-rope-live.html` is renamed **Solar Flux Rope Simulator** (it was the
Compounding Watch); `flux-rope.html` is now the **Flux Rope Sandbox Testing
Lab**. URLs are unchanged.

Built (owner decisions: seeded scenario draws; their odds blended into the
headline):

- `js/eruption-forecast.js` — eruptions that have not happened yet, sampled
  from the CME outlook's own rates (SWPC per-region M/X odds × P(CME | flare)
  × the class speed law), each launched from where differential rotation
  will have carried its region. One draw is shown in the simulation; the
  odds over 200 draws join the headline as an independent union with the
  catalogued CMEs' odds.
- `js/flux-rope/sun-rotation-model.js` + `sun-rotation-view.js` — the Sun
  from Earth at the simulation time (Carrington grid, regions at their
  latitude's rate) and a spoke per region in the 3-D view.

Not done, in order of value:

1. **Score it.** Nothing locks a scenario's odds. The outlook ledger
   (`cme_outlook_issues`) scores P(arrival on day D); the page's 72-hour
   P(hit) is a different quantity and needs its own daily lock before it is
   quoted as a forecast.
2. Predicted ropes use the cone-fit defaults (tilt and handedness unknown).
   `js/cme-source-prior.js` could seed them from Hale + Joy — only once the
   shadow model wins its ledger comparison.
3. Far-side and newly emerging regions are missing, so later hours are lower
   bounds. `js/farside/*` already projects far-side regions onto the disc.
4. Filament eruptions (no flare, no SWPC odds) are not drawn.
5. The headline treats predicted and catalogued CMEs as independent; a
   predicted rope that catches a catalogued one is shown in the drawn future
   but not counted.
6. ~~The Sun in the 3-D view is a glow; the rotating disc is the inset.~~
   Done 2026-12-24 (below): the inset is gone, the Sun is a body in the scene.

### 2026-12-24 (second pass) — a rope shape with a width, and the Sun in the scene

Owner direction: improve the shape model itself and how it is drawn, remove
the corner disc, show more of the Sun's behaviour on its surface.

- **Spec §23, kernel v1.8** — the axis gets an angular half-width α: legs
  leave the Sun radially at ±α (`r = d·cos(θ·90°/α)`), where the §3 circle's
  legs always left at 90°. Default off (circle, bit-identical; all 93
  earlier cargo tests and every node pin unchanged). On for live and
  predicted CMEs on the live page, α from the catalogue's half-angle.
- **The Sun is drawn in the view's shader** (`HeliosphereView.setSun`): a
  sphere 8.6× true size (disclosed) with limb darkening, the Carrington
  graticule and a mottle that turn with it, each region as a leading and
  following spot with plage that glows with its CME odds and flashes at a
  predicted launch, and a corona brighter over active regions. "Sun
  close-up" / "Whole train" move the camera.
- On a software renderer the raymarch is drawn at 0.6 resolution.

Measured (SwiftShader, 1440×900, mocked train of 6): 302 → 412 ms/frame at
+30 h and 1003 → 1492 ms at +110 h with §23 on at full resolution; 678 ms
at +110 h at the 0.6 scale. Unmeasured on a GPU.

Owed, in order:

1. **A shadow lock for §23** (`flux-rope-v1-width`, beside `flux-rope-v1`
   as `flux-rope-v1-src` is) so the ledger says whether the width helps
   P(hit) and arrival. Until then the page and the ledger fly two shapes.
2. The half-angle → α mapping is the identity, clamped. DONKI's cone
   half-angle includes the cross-section; a fitted mapping needs (1).
3. Footpoints: the legs meet at the Sun's centre. Rooting each leg at its
   source region (and letting the feet co-rotate) needs a model inside
   21.5 R☉.
4. The rope skin still shows only the sign and size of Bz. Twisted field
   lines on the main canvas (the 3-D panel below has them) are not drawn.
5. Coronal holes / fast streams, filaments and far-side regions are not on
   the drawn Sun.

### 2026-12-25 (third pass) — ropes drawn as surfaces; the AAA plan

Owner direction: keep going on the drawings; plan AAA analysis and visuals.
The plan is `FLUX_ROPE_AAA_PLAN.md` (two tracks, an order, reference
frames). Built in this pass (its step V1):

- The shader finds each rope's surfaces by bisection instead of sampling
  the interior at fixed jumps, and shades them as tubes: sunlight wrapped
  round the tube, a grazing rim, front and far faces, a soft silhouette.
- **Field lines on the skin** — χ = φ − hand·T·l, the kernel's field in its
  straight-tube form. Held to `kernel.fieldAt` in `tests/flux-rope-axis.mjs`
  §6: slip ≤ 7 % on the circle, up to 33 % on a 35° rope's nose (tube radius
  ÷ bend radius). Removing that slip is plan step V4.
- Ropes fade out between 1.5 and 2.6 AU; a hashed star field; an on-page
  key (`#frl-key`).
- `scripts/capture-flux-rope.mjs` writes the reference frames.

Measured (SwiftShader, 1440×900, six ropes, 0.5 resolution): 0.31 s/frame at
+30 h, 0.68 s at +70 h, 1.29 s at +110 h. At full resolution with the GPU
step: 0.66 s and 2.5 s at +30 / +70 h. Unmeasured on a GPU.

## 2026-12-25 (fourth pass) — the page's odds are locked and scored

`FLUX_ROPE_AAA_PLAN.md` A1. A daily cron (`api/cron/flux-rope-odds.js`,
06:50 UT) locks the §23 width shape as the shadow `flux-rope-v1-width` and
the page's three headline probabilities (catalogued · predicted · blended)
as rows in `cme_outlook_issues`; they resolve ~10.5 days later against the
ledger's L1 truth and `/api/flux-rope/odds-skill` scores them for the page's
"Are these odds right?" panel. Rules in `js/flux-rope-page-odds.js`; gates
`tests/flux-rope-page-odds.mjs`, `tests/flux-rope-odds-cron.mjs`,
`tests/flux-rope-record.spec.js`. Nothing has resolved yet. The page still
says the predicted half and the width are unscored, and must until a
verdict exists.

**Made functional the same day.** `scripts/flux-rope-odds-dryrun.mjs` runs the
cron's own handler against the LIVE DONKI and SWPC feeds with the database in
memory (2026-12-25 05:32 UT: 1.1 s; nothing Earth-directed in flight, 1.3 %
from eruptions not yet seen) and the rows were checked against production's
`cme_outlook_issues` columns and constraints. Measured there:
`cme_arrival_forecasts.event_id` references `cme_events`, so a width-shadow
row for a CME the ledger has not registered yet is left for the next run and
counted (`unregistered`). `scripts/check-flux-rope-odds.mjs`
(`checkOddsPayload`) is the production probe; it runs as a step of the
existing `cme-ledger-daily.yml` (07:40 UT), not a new schedule.

## 2026-12-25 (fifth pass) — camera shots, a taller stage, rope identity

`FLUX_ROPE_AAA_PLAN.md` V7 (first slice). Judged on full-resolution frames
(`scripts/capture-flux-rope.mjs --hq`, which boots at the page's cheap
setting and then calls `view.setQuality`).

- **`js/flux-rope/camera-shots.js` (PURE)** owns the camera: the basis and
  projection (view.js imports them — one copy), `fitPose` (closed-form
  distance for a fixed viewing direction, target re-centred), the five named
  shots, and easing as an exact exponential in wall time.
- **The page opens following the train**: Sun, Earth and every launched rope
  (kernel axis points ± 1.15 σ, pulled in to 1.7 AU) stay in the frame as the
  clock runs. A drag, wheel or pinch releases it; double-click follows again.
  Shots: Whole train · Ride the lead rope · At Earth · From above · Sun
  close-up, in a dock on the stage.
- **The stage is viewport-tall** (`clamp(420px, 100vh − 372px, 780px)`): 528 px
  at 1440×900 with the scrubber and the five headline tiles still on the
  first screen.
- **Identity and ghosts (display)**: each rope's rim and field lines lean
  toward its own colour (`ROPE_TINTS`, the axis line's); a predicted rope is
  drawn at half opacity with dashed lines. Opt-in per rope (`tint`, `ghost`
  in `setRopes`) — the sandbox page is unchanged.
- Pinch zoom on touch screens (the canvas had drag only).

Gates: `node tests/flux-rope-camera-shots.mjs` (33 checks: 300 random scenes
fitted tight and centred; the kernel's own train held at +6 … +110 h with the
old fixed pose as the control; frame-rate-independent easing with a
per-frame fraction as the control) and `tests/flux-rope-camera.spec.js`
(follow, release by drag and by wheel, one-shot flight, double-click, ghosts
with predictions off as the control).
