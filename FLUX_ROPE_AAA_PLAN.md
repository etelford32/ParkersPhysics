# Solar Flux Rope Simulator — plan to AAA analysis and visuals

Owner direction, 2026-12-25: *"keep going on the drawings, make a plan to get
AAA quality analysis and visuals."* Page: `flux-rope-live.html`. This plan
sits on top of `FLUX_ROPE_SIMULATOR_PLAN.md` (status + history) and
`FLUX_ROPE_PHYSICS_SPEC.md` (normative physics) and does not replace either.

## 0. What "AAA" means here

Two bars, and the page has to clear both:

- **Analysis.** Every number on the page is either scored against what
  happened, with its track record printed beside it, or labelled as unscored.
  Uncertainty is calibrated (a 70 % band holds about 70 % of the time). A
  reader can ask "what would a spacecraft HERE measure" and get the kernel's
  answer.
- **Visuals.** The frame reads as physical objects — a Sun with a surface, ropes
  that are tubes of twisted field, shocks ahead of them — at 60 fps on an
  ordinary GPU, with no aliasing, banding or label clutter, and it has been
  LOOKED AT on real hardware. Everything that is display rather than physics
  is said on the page.

## 1. Where it stands (2026-12-25, measured)

| | state |
|---|---|
| Rope surface | Drawn at bisected ray crossings (front and far faces), lit as a tube, with the model's field lines on the skin (this pass). |
| Rope shape | §23 half-angle axis on the page; the scored ledger still flies the §3 circle. Legs meet at the Sun's centre. |
| Sun | A body in the scene (8.6× true size): limb darkening, Carrington grid, schematic spot pairs, invented mottle. No observed disc. |
| Wind | Uniform ambient speed. No streams, no Parker spiral drawn. |
| Predicted eruptions | Seeded draws from SWPC flare odds; blended into the headline; NOT scored. |
| Frame time | Software renderer, 1440×900, 6 ropes, half resolution: 0.35 s at +30 h, 0.81 s at +70 h after the stage grew to 528 px and the camera began framing the train tightly (0.19 / 0.47 s before, on the 420 px stage). Full resolution (`--hq`): 1.1 s / 3.1 s. **Never measured on a GPU.** |
| Camera | Opens following the train; five named shots; a drag releases it (V7 first slice, 2026-12-25). |
| Stage | Viewport-tall (528 px at 1440×900). Ropes wear an identity colour; predicted ropes are ghosted with dashed lines. |
| Verification | Mocked feeds + SwiftShader only (full-resolution frames via `--hq`). No real-GPU look. The scoring cron HAS run against live DONKI + SWPC (dry run, database in memory). |

The skin's field lines are the kernel's field in its straight-tube form:
measured against `kernel.fieldAt`, they slip by ≤ 7 % on the §3 circle and by
up to 33 % on the nose of a 35° rope (the slip is the tube radius ÷ the bend
radius; gated in `tests/flux-rope-axis.mjs` with the other handedness as the
control).

## 2. Analysis track

Ordered by how much each one changes what the page is entitled to say.

**A1 — Score what the page shows.** Nothing else in this track counts until
this exists.
- Shadow lock `flux-rope-v1-width` beside `flux-rope-v1` (the
  `flux-rope-v1-src` pattern in `api/cron/validation-rerun.js`): same CMEs,
  §23 axis. Compare P(hit) Brier score and arrival MAE once ≥ 10 timed
  arrivals exist.
- A daily lock of the page's 72 h P(Earth hit) and P(Bz < −10) (catalogued,
  predicted, blended — three rows), resolved against the same L1 truth the
  ledger uses. Output: a reliability table on the page.
- Gate: the lock/resolve rules reuse `selectScorableLock` /
  `filterLockableRows`; node test on the real ledger fixture.

**A1 status — BUILT 2026-12-25, accumulating.** Nothing is scored yet; the
machinery is in and gated.

- *Width shadow.* `api/cron/flux-rope-odds.js` (daily 06:50 UT) runs the
  shared provider with its new opt-in `axisFromWidth` and locks
  `flux-rope-v1-width` beside `flux-rope-v1` under the same guards;
  `validation-rerun` scores it on the same events as `metrics.shadowWidth`.
- *The page's odds.* The same cron locks three rows a day in
  `cme_outlook_issues` (model ids `frl-odds-catalogued-v1`,
  `frl-odds-predicted-v0`, `frl-odds-blended-v0` — no migration; every
  reader of that table filters on model_id) and resolves them ~10.5 days
  later against `cme_l1_observations`. Rules: `js/flux-rope-page-odds.js`
  (PURE). The events are exactly what each number claims: a train CME
  arriving after the issue; a CME launched in the next 72 h arriving; either.
- *The table.* `/api/flux-rope/odds-skill` scores on read (no stored score —
  `validation_runs.kind` has a CHECK that would need a migration);
  flux-rope-live.html draws it as "Are these odds right?". No verdict below
  30 resolved days; days with nothing in flight are left out of the
  catalogued row.
- *Measured on real data, the same rules:* on the 2026-09 production ledger
  the CIRCLE model's daily P(hit), on the 10 lock days that were still
  forecasts, scores Brier 0.389 against a base rate of 0.210 (7 of 10 days
  saw an arrival; it said 51 % and 71 % before no arrival and 13–14 % before
  three arrivals). Ten correlated days around two shared shocks — a
  starting point, not a verdict (`tests/flux-rope-page-odds.mjs` §4).
- *Not done:* the first production run (crons fire only on production);
  the cron has no `pipeline_heartbeat` row — the read route's freshness is
  its monitor; glancing / late-catalogued arrivals belong to no row and are
  not counted; the lock uses the page's seeds but 64 members where the page
  flies 500 for the train drawn on screen.

**A2 — Fit what is currently assumed.** Needs A1's data.
- Catalogue half-angle → α (today: identity, clamped 20–80°).
- Tilt and handedness of live and predicted ropes from the source region
  (`js/cme-source-prior.js`) — switch on only if its shadow wins.
- Independence of predicted and catalogued CMEs in the blend — measure the
  interaction rate over the sampled futures and count it.

**A3 — Structured solar wind.** The largest physics gap for arrival time.
- Ambient speed per longitude from the L1 record one rotation earlier
  (the recurrence the Dst outlook already measures), then from a
  PFSS/WSA-style map (`rust-sunfield` has the PFSS field; the speed law is
  new and must be scored against L1 before use).
- Kernel: `w` becomes a function of heliolongitude (spec section, cargo
  tests, default uniform = bit-identical).
- Gate: hindcast on the ledger; arrival MAE with and without.

**A4 — The corona inside 21.5 R☉.** Rope feet rooted at the source region,
early deflection toward the current sheet, and a launch direction that is
not simply the catalogue's. Needs a spec section first; every fitted preset
must stay pinned.

**A5 — Complete the predicted population.** Far-side regions arriving over
the limb (`js/farside/*`), newly emerging regions as a base rate, filament
eruptions (HEK filaments × an eruption rate — unscored until A1 covers it).

**A6 — Analysis tools on the page.**
- A virtual spacecraft: click any point (or pick Earth, STEREO-A, Mars) and
  get the kernel's B, speed and density trace there, with the ensemble band.
- Measured L1 over the forecast band, residual printed.
- Per-rope cut-through with field vectors (the sandbox's interface view,
  shared, not copied).
- A track-record panel fed by A1.

**A7 — Calibration.** Coverage of the arrival and Bz bands measured on the
ledger; widen or narrow by a MEASURED factor, never by eye; the page prints
nominal vs measured coverage.

## 3. Visual track

**V1 — Rope surface (done this pass).** Bisected crossings, tube lighting,
skin field lines, soft silhouettes, far fade, star field.

**V2 — See it on a GPU.** Blocks every later visual judgement.
- A capture run on real hardware (`FLUX_GPU=1`, the `SUN_GPU` pattern):
  the six reference frames in §5, frame time, and an image baseline.
- Until then every visual claim says "software renderer".

**V3 — Image quality.**
- Render to a half-float target; one output pass (tone curve, sRGB, dither)
  — reuse `js/hero-color.js` / `js/sun-post.js` rules, no thresholded bloom.
- Temporal accumulation while the camera and clock are still (jittered
  sub-pixel rays; reset on motion — the corona-accumulate rule).
- Analytic edge coverage from the SDF instead of the one-sample silhouette.

**V4 — The inside of a rope.**
- Nested flux surfaces: 2–3 inner shells with their own field lines, so the
  twist profile reads (Gold–Hoyle uniform, Lundquist tightening outward).
- Volume glow ∝ |B| along the chord (closed form on a cylinder).
- Sheath: draped field lines and a compression tint from the kernel's X(M);
  any turbulence texture is display and labelled.
- The skin lines' bend-radius slip (33 % on tight noses) removed by
  integrating the line coordinate with the curvature term.

**V5 — The Sun as it is.**
- Observed disc on the drawn body: SDO/HMI + AIA through the existing
  `/api/solar/aia`, with `js/sun-observed.js` projection and the
  observed/model provenance chip (the sun.html rules, imported).
- Coronal holes (the source of fast streams — ties to A3), HEK filaments,
  far-side regions ghosted on the far hemisphere.
- An eruption sequence at launch: flare flash → EUV wave → rope rising out
  of its region with rooted feet (needs A4) — each phase the director's
  (`js/sun-flare-director.js`), never typed.
- Coronagraph ring (LASCO) behind the Sun when the camera is close.

**V6 — The heliosphere around the ropes.**
- Parker-spiral field lines from the wind model, the current sheet as a
  faint warped surface, fast-stream sectors tinted (A3's map).
- Mercury, Venus, Mars, STEREO-A at ephemeris positions
  (`js/orrery-planets.js`), each a possible virtual spacecraft (A6).
- Ensemble: replace the spaghetti of axis lines with an arrival-front band.

**V7 — Camera and story.** *First slice built 2026-12-25:* `js/flux-rope/
camera-shots.js` (PURE) — follow-the-train by default, Ride the lead rope,
At Earth, From above, Sun close-up; eased flights; any hand on the stage
releases the camera. Still to do: the directed "next 3 days" sequence and
the hand-off to the magnetosphere view.
- Named shots, one-shot flights (the page may start a flight, never hold
  the camera): Sun close-up, follow a rope's nose, Earth arrival, top-down.
- "Play the next 3 days" as a directed sequence that cuts between them.
- Earth arrival hands off to the magnetosphere view (link, not a merge).

**V8 — Readability.** Label collision at every zoom, a colour key validated
for colour-blind readers, phone layout, keyboard control of the clock.

**V9 — Performance budget.** 60 fps at 1440p with six ropes on an
integrated GPU; ≥ 2 fps on a software renderer.
- Per-rope bounding volumes computed in JS (ray–torus slab) so empty sky
  costs nothing; the shader's axis solve only inside them.
- Half-resolution march + depth-aware upsample as the low tier.

## 4. Order

| step | what | needs | done when |
|---|---|---|---|
| 1 | V2 GPU capture | owner's machine or a GPU runner | six frames + frame time recorded |
| 2 | A1 scoring locks — **built 2026-12-25** | first production run | reliability table live; shadow rows accumulating |
| 3 | V3 image quality | step 1 | no visible aliasing/banding in the six frames |
| 4 | V5 observed Sun + coronal holes | `/api/solar/aia` | real-frame gate passes |
| 5 | A6 virtual spacecraft + L1 overlay | — | node gate: trace ≡ `kernel.series` |
| 6 | V4 rope interior | step 3 | slip gate < 10 % at every half-angle |
| 7 | A3 structured wind | spec section | ledger hindcast, with/without |
| 8 | V6 heliosphere context | step 7 | — |
| 9 | A4 corona + rooted feet, then V5's eruption sequence | spec section | fitted presets still pinned |
| 10 | A2, A5, A7 | ≥ 10 scored events from step 2 | — |
| 11 | V7 camera and story, V8, V9 | steps 3–8 | budget met on GPU |

Steps 1 and 2 are the gates: without a GPU look the visuals cannot be
judged, and without scoring the analysis cannot be quoted.

## 5. Reference frames (every visual step is judged on these)

Mocked train of two live CMEs + predicted draws, 1440×900:
1. Whole train at +30 h (two ropes inside 0.6 AU).
2. Whole train at +70 h (six ropes, lead past Earth).
3. Sun close-up with six regions.
4. One rope's nose from 0.3 AU (field lines, sheath).
5. A merged pair with its envelope (sandbox `merge-pair`).
6. Phone, 390×844.

`node scripts/capture-flux-rope.mjs --out <dir> [--hq] [--shot nose]` writes frames 1–4 with
mocked feeds and prints ms/frame and the renderer; frames 4–6 and an image
baseline belong to step 1.

## 6. Rules that carry over

- The kernel is the oracle. The shader mirrors it; anything new the shader
  draws gets a JS twin and a node gate with a negative control.
- A new physics term is spec first, default off, bit-identical when off.
- Display choices (exaggeration, shading, fades, textures) are printed on
  the page.
- No inset globe. No framework, no bundler.
- Nothing unscored is quoted as a forecast.
