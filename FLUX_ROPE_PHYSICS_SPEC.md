# Flux Rope Simulator — physics specification (v1)

> The normative spec for `rust-flux-rope/` (crate `flux-rope-core`). The Rust
> implementation transcribes THIS document; if code and spec disagree, one of
> them has a bug and the fix must land in both. Model class: 3DCORE-style
> semi-empirical tapered torus (Möstl et al. 2018; Weiss et al. 2021 lineage)
> with Gold-Hoyle internal field and drag-based (DBM) kinematics
> (Vršnak et al. 2013). Every symbol, unit, and sign convention used by the
> kernel is defined here.

## 1. Units and constants

Internal units: **km, s, nT, degrees at the API boundary / radians internally**.

| Constant | Value |
|---|---|
| `AU_KM` | 1.495978707e8 km |
| `RSUN_KM` | 6.957e5 km |
| L1 observer default | r = 0.99 AU, lon 0°, lat 0° (HEEQ-like) |
| Proton mass (for Pdyn) | 1.67262192e-27 kg |

Dynamic pressure (SolarWindDriver derived field):
`Pdyn [nPa] = 1.6726e-6 · n[cm⁻³] · v[km/s]²` (protons only — matches the
convention in the existing SWPC ingestion).

## 2. Heliocentric frame and the GSE mapping

Heliocentric right-handed frame `H`, fixed for a run (Earth assumed static
over the ≤5-day propagation window — orbital motion of ~1°/day is folded into
the launch-longitude prior, not modeled):

- `ê_r` — Sun → Earth unit vector (Earth at `+r ê_r`).
- `ê_N` — ecliptic/solar north.
- `ê_E = ê_N × ê_r` — Earth's orbital-motion direction ("east").

A launch direction (longitude `φ₀`, latitude `θ₀`, both **degrees**, HEEQ-like,
Earth at `(0°, 0°)`, `+φ` toward `ê_E`, `+θ` toward `ê_N`):

```
ê_dir = cosθ₀ cosφ₀ · ê_r + cosθ₀ sinφ₀ · ê_E + sinθ₀ · ê_N
```

**GSE output frame** at the observer (X Earth→Sun, Z ecliptic north,
Y = Z × X duskward):

```
Bx_GSE = −B·ê_r      By_GSE = −B·ê_E      Bz_GSE = +B·ê_N
```

(v1 ignores the ~7° GSE/GSM difference; the driver schema records the frame
per source. The downstream ring-current VBs coupling uses |Bz| south, which is
frame-insensitive at this fidelity.)

## 3. Geometry — tapered torus ("croissant")

The rope axis is a **circle through the Sun center and the apex**, in the
plane spanned by `ê_dir` and the in-plane perpendicular `ê_p`, where the
**tilt** `γ` (degrees) rotates that plane about `ê_dir`:

```
ê_E' = normalize(ê_N × ê_dir)   ê_N' = ê_dir × ê_E'   (LOCAL east/north at ê_dir)
ê_p  = cosγ · ê_E' + sinγ · ê_N'        n̂ = ê_dir × ê_p   (axis-plane normal)
```

(The local basis keeps ê_p ⊥ ê_dir for off-Sun–Earth-line launches; at
`(φ₀, θ₀) = (0, 0)` it reduces to `ê_p = cosγ·ê_E + sinγ·ê_N`.)

With apex distance `d(t)` (km, from §5), the axis is parameterized by
`ψ ∈ [0, 2π)`, `ψ = 0` at the Sun, `ψ = π` at the apex:

```
A(ψ) = (d/2)·[(1 − cosψ)·ê_dir + sinψ·ê_p]        (circle, radius d/2)
t̂(ψ) = sinψ·ê_dir + cosψ·ê_p                      (unit tangent)
```

Consequences of the convention (verified by cargo tests):
- apex position `A(π) = d·ê_dir`; apex tangent `t̂(π) = −ê_p`.
- `γ = 0` → apex axis lies east–west (low-inclination rope: axial field maps
  mostly into ±By at the observer); `γ = ±90°` → axis north–south (axial
  field maps into ∓/±Bz). Sign: at `γ = +90°`, `t̂(π) = −ê_N` → axial field
  `+B` along `t̂` gives **negative** Bz_GSE.

**Tapered cross-section** (fat at apex, pinched at the footpoints):

```
σ(ψ, t) = σ_apex(t) · sin²(ψ/2)
```

`σ_apex(t)` is the apex minor radius from the self-similar expansion law (§5).

**Inside test / local field frame** for a field point `P` (km, frame `H`):

```
u = P·ê_dir     w = P·ê_p     h = P·n̂          (decompose)
q = (u − d/2, w)                                 (in-plane offset from center C)
ρ_ip = |q|                                       (in-plane distance from C)
ψ    = atan2(w, −(u − d/2))  wrapped to [0, 2π)  (ψ=0 at Sun ✓, ψ=π at apex ✓)
s    = √( (ρ_ip − d/2)² + h² )                   (distance from the axis circle)
```

`P` is **inside the rope** iff `s < σ(ψ, t)`. Local orthonormal field frame:

```
N  = C + (d/2)·q̂  (lifted to H)     r̂ = (P − N)/s     φ̂ = t̂(ψ) × r̂
```

(`s = 0` on the axis: return the pure axial field along `t̂`.)

## 4. Internal magnetic field

Two profiles behind one interface; **Gold-Hoyle (uniform twist)** is the v1
default, **Lundquist** is the alternate for comparison.

Axial field strength scales with apex distance (self-similar flux erosion):

```
B_axis(d) = B₁AU · (d / AU)^(−n_B)          n_B = 1.64 default
```

`B₁AU` (nT) is a prior/fit parameter — specifying the field at 1 AU makes
priors directly comparable to L1 data.

**Twist**: `τ` = total field-line turns from footpoint to footpoint. The axis
circle has radius `d/2`, so the footpoint-to-footpoint axis length is its full
circumference `L = 2π·(d/2) = π·d`, and the twist per unit length is
`T = 2π·τ / L = 2τ/d` [rad/km]. Total turns are
conserved as the rope lengthens — twist per length dilutes as `1/d`
(physical: winding is frozen-in).

**Gold-Hoyle** (force-free, uniform twist), with chirality `H = ±1`
(+1 right-handed):

```
B_axial(s)    = B_axis / (1 + T²s²)
B_poloidal(s) = H · B_axis · T·s / (1 + T²s²)
B(P) = B_axial·t̂ + B_poloidal·φ̂
```

**Lundquist** (linear force-free), boundary at first zero of J₀
(`α·σ = 2.4048`):

```
B_axial(s)    = B_axis · J₀(α·s)
B_poloidal(s) = H · B_axis · J₁(α·s)      α = 2.4048 / σ(ψ, t)
```

J₀/J₁ via polynomial approximations (Abramowitz & Stegun 9.4.1/9.4.4,
|error| < 5e-8 on the needed range — adequate at nT scale).

Outside the rope (`s ≥ σ`): `B = 0` and the inside flag is false. v1 has **no
sheath model** — the observed sheath interval ahead of the rope will show as a
systematic miss in validation, and that is reported honestly (sheath is
Phase 5).

## 5. Kinematics — drag-based model (DBM) + self-similar expansion

Apex equation of motion (Vršnak et al. 2013):

```
dv/dt = −Γ·(v − w)·|v − w|
```

`w` = ambient solar-wind speed (km/s, constant in v1; the Parker-solver
profile is a later tie-in), `Γ` = drag parameter [km⁻¹], typical range
0.1e-7 … 2e-7 km⁻¹.

Closed-form solution used by the kernel (no ODE integration; `Δv₀ = v₀ − w`,
`sgn = sign(Δv₀)`, launch at `t = 0` from `d₀`):

```
v(t) = w + Δv₀ / (1 + Γ·|Δv₀|·t)
d(t) = d₀ + w·t + sgn·ln(1 + Γ·|Δv₀|·t) / Γ
```

(Decelerates toward `w` when `v₀ > w`, accelerates toward `w` when `v₀ < w`;
`Γ = 0` degenerates to `d₀ + v₀·t` — guard the division.)

**Self-similar expansion** of the apex cross-section radius (Leitner et al.
2007 statistics: minor radius ∝ d^1.14, B ∝ d^−1.64):

```
σ_apex(d) = σ₁AU · (d / AU)^(n_σ)           n_σ = 1.14 default
```

`σ₁AU` default 0.115 AU (Lepping-class mean rope diameter ≈ 0.23 AU at 1 AU).

## 6. Virtual spacecraft

An observer at fixed heliocentric `(r_obs, φ_obs, θ_obs)` is flown through the
evolving rope: for each sample time `t` on a uniform grid, evaluate §3–§5 at
the observer position and emit `(Bx, By, Bz)_GSE` plus an inside flag. This is
the synthetic in situ time series — the money output. Arrival time = first
sample with inside flag true; duration = inside-flag dwell; min Bz over the
window is the geoeffectiveness headline.

## 7. Ensemble layer

Deterministic seeded PRNG (**splitmix64 → xoshiro256\*\***; same seed → same
ensemble, bit-for-bit, in WASM and native — no `Math.random`, no ambient
entropy). Members sample the launch parameters:

| Parameter | Prior |
|---|---|
| lon, lat, tilt | Normal(fit, σ), σ per-parameter |
| v₀ | Normal(fit, σ_v) |
| B₁AU, σ₁AU, Γ | Log-normal around fit (multiplicative spread) |
| τ (twist) | Normal, clamped to `sign(τ_fit)` half-line |
| chirality H | flips with probability `p_flip` |

Normal deviates via Box–Muller on the PRNG stream. Outputs on the common time
grid: per-time-step percentiles {5, 25, 50, 75, 95} of Bz_GSE and of |B|;
per-member arrival time (NaN if a miss); scalar probabilities
`P(hit)`, `P(min Bz < threshold)` for caller-supplied thresholds.

Percentile convention: linear interpolation between order statistics
(NIST/Excel "inclusive" definition), computed over **hit members only** for
field percentiles at times where ≥5% of members are inside; else 0-filled with
the hit-fraction channel exposed so the UI can fade the fan by coverage.

## 8. St. Patrick's 2015 reference fit (Phase 1 validation)

Ground truth: `data/hindcast/st_patrick_mar_2015_replay.json` — observed 5-min
OMNI Bz/V/N over 2015-03-16T12:00Z → 03-19T12:00Z; shock at +16.8 h
(≈ 03-17T04:48Z); obs min Bz ≈ −26 nT (read live from the bundle by the smoke
test, never hard-coded).

Reference fit (hand fit, DONKI-informed launch; recorded as a **fit**, not a
blind forecast — see plan §6): CME launch 2015-03-15T01:15Z ≈ **50 h before
shock arrival**. The smoke test pins: arrival-time error < ±6 h, min Bz within
±35% of observed, Bz-shape correlation over the rope interval > 0.55,
duration within a factor of 2. Tolerances are deliberately honest — a
sheathless single-rope v1 cannot do better without overfitting, and the gate
exists to catch *regressions*, not to flatter the model. The fitted parameter
values live in ONE place, `js/flux-rope-presets.js` (`ST_PATRICK_FIT` —
imported by both the smoke test and the page), so re-fits are diffable and
test-gated.

## 9. ABI sketch (informative)

Single global engine behind `extern "C"` (rust-ring-current precedent): one
statically-capped output buffer (`MAX_STEPS = 4096` samples × channel), maps
COPIED out by `js/flux-rope-kernel.js` (`.slice()` — every call refills the
shared buffer). `fr_set_rope(...)` resets to a single §3–§5 rope (v1 API);
`fr_clear_ropes()` / `fr_push_rope(..., t_launch_s)` build a §10 train;
`fr_series(...)` fills the synthetic in situ series (channel 3 = containment
count); `fr_field_at(t, x, y, z)` samples the superposed field at an
arbitrary heliocentric point (the page's GLSL view mirrors the same math
in-shader; the kernel is the oracle); `fr_ens_run(seed, n, ...)` +
percentile/arrival/probability getters expose §7, with
`fr_ens_member_params_ptr` laid out member-major over
`fr_ens_ropes_per_member()` records. §16 compounding-analyzer probes
(read-only, 2026-07-27): `fr_rope_leader(idx)` (§16 partner, −1 = none),
`fr_rear_c_at(idx, t)` (live rear squeeze), `fr_upstream_kms_at(idx, t)`
(the wake flow a follower's sheath Mach runs against), `fr_v_ms_kms()` —
the interaction state the series path already computes, exposed so pages
can EXPLAIN the compounding without re-deriving it. Pure-function probes
(2026-07-30): `fr_compression_x(M)` (§14 X) and `fr_standoff_fr(M)`
(§17 FR) — the GLSL view and pages render shock compression
oracle-direct; the view's JS mirrors of X/FR/V_MS are pinned against
these by the kernel smoke gate.

## 10. Multi-rope trains (v1.1, Phase 2)

A CME **train** is a sequence of up to `MAX_ROPES = 6` ropes (raised from 4
on 2026-07-27 — active periods put more than four Earth-relevant CMEs in
flight at once; the GLSL view's uniform arrays move in lockstep), each with its
own §3–§5 parameterization and a launch offset `t_launch` [s] relative to
one reference epoch (the first rope's launch by convention). The v1 train
model makes exactly one assumption, stated loudly:

> **The ropes do not interact.** Each propagates §5 kinematics
> independently; where two ropes contain the same point, the field is the
> plain vector **superposition** and the sample's `containment count` is
> ≥ 2. No momentum exchange, no compression, no deflection, no merging.

A rope contributes nothing before its launch (`t < t_launch` — the DBM is
undefined for negative time; the guard skips, never extrapolates). The
containment-count channel replaces the boolean inside flag in the series
output (0/1 for single ropes — bitwise-compatible with v1 consumers) and is
the **honest diagnostic**: count ≥ 2 marks exactly where the no-interaction
assumption breaks. Real trains also break it *without* overlap — the Gannon
fit's compact, strong rope A (σ 0.085 AU, 55 nT at 1 AU) is absorbing real
compression by the train behind it — so validation reports state both the
overlap fraction and the compression-shaped parameter fits. CME–CME
interaction physics (momentum exchange + compression heuristics) is the
Phase 5 fix.

The ensemble layer (§7) samples **every rope of the train independently per
member** (sequential draws from one stream — order is part of the
determinism contract; launch offsets stay fixed at the fit values), then
flies the observer through each member's superposed train. A 1-rope train
reproduces the v1 single-rope ensemble draw-for-draw.

**Gannon May 2024 reference fit** (`GANNON_FIT` in
`js/flux-rope-presets.js`, pinned by the smoke test against
`data/hindcast/gannon_may_2024_l1_replay.json` — baked from the SWMF OMNI fixture
by `scripts/build-gannon-l1-replay.mjs`): two ropes anchored to the AR 13664
flare catalog (X1.0 2024-05-08T21:08Z → launch 21:30 = epoch; X2.2
2024-05-09T~17:20Z → launch 17:45, +20.25 h), X3.9/X5.8 CMEs unmodeled.
Holds: global min Bz −43.8 vs −44.17 nT observed (0.9%), min-Bz timing
Δ1.0 h, full-window shape r = 0.71, both southward episodes reproduced,
southward dwell (< −10 nT) 18.5 vs 15.9 h.

## 11. Assimilation — sequential importance reweighting (Phase 3)

The particle-filter step conditions a stored ensemble (§7) on observed Bz
without re-running any member. Observations `y_i` [nT, GSM] live on the SAME
time grid as the run (NaN = gap), over step indices `[i0, i1)` — the page's
"now-line". Per member m:

```
log w_m = −(1 / 2σ²) · Σ_i (bz_m(t_i) − y_i)²      (finite y_i only)
```

with the convention that a member OUTSIDE the rope predicts **0 nT** (the
engine models no ambient IMF), so `σ` is a combined observation +
representativeness error — default **4 nT** to absorb the unmodeled ±5 nT
background and sheath. Weights are normalized via log-sum-exp; every fan
statistic, hit fraction, P(hit) and P(min Bz < thr) becomes weight-weighted
(weighted quantiles use the midpoint-CDF convention, with negligible-weight
members excluded so killed members cannot drag interpolation).

**Degeneracy guard (likelihood tempering).** A product likelihood over
hundreds of strongly-autocorrelated 5-min samples is wildly overconfident:
untempered, ESS collapses to ~1 on real data. When ESS would fall below
`ess_floor_frac · n` (default 0.1), the log-likelihood is annealed —
`λ · log w`, λ bisected in (0, 1] — to hold ESS at the floor, and **the
applied temperature λ is stored on the result and shown in the UI**, never
hidden. λ ≈ 0.05 reads as "these correlated observations carry ≈ 1/20 the
nominal information."

**Semantics.** Reweight-only, no resampling: every call re-conditions the
ORIGINAL prior ensemble on the full observed window, so an advancing
now-line never accumulates degeneracy across calls, and `reset` restores
bit-identical prior statistics. The unweighted (`weights: None`) statistics
path is bit-identical to the pre-Phase-3 computation — pinned Phase 1/2
numbers never move.

**Validated behavior on St. Patrick's 2015** (pinned by the smoke test):
conditioning on the pre-shock QUIET window kills too-early members and
raises P(min Bz < −10) from 0.61 to 0.75; conditioning through the sheath
interval temporarily dips it (**known v1 artifact — the model has no
sheath**, Phase 5); once the now-line passes the rope front the call
recovers to 0.80–0.93 and the 5–95% fan over the remaining passage narrows
from ≈34 to ≈15 nT. Native gates additionally pin: posterior collapse onto
a synthetic truth member, held-out mid-storm RMSE improvement, uniform
prior on all-gap windows, and determinism.

## 12. Live launch seeding — DONKI conventions (Phase 3)

NASA DONKI CMEAnalysis cone fits map onto the engine with no unit
conversion (`js/flux-rope-live.js`, fixture-gated by
tests/flux-rope-live.mjs):

| DONKI field | Engine parameter |
|---|---|
| `time21_5` | launch epoch — the 21.5 R☉ crossing IS the launch surface `d0` |
| `speed` | `v0` [km/s] (measured at 21.5 R☉) |
| `latitude`/`longitude` (Stonyhurst; Earth at 0°,0°) | launch `lat`/`lon` |
| `halfAngle` | apex-size prior: σ₁AU = clamp(0.115 · halfAngle/30°, 0.06, 0.2 AU) |

What a cone fit does NOT constrain — B₁AU, twist, tilt, chirality — gets
climatological defaults with deliberately WIDE priors (tilt σ 40°,
chirality flip probability 0.5 = "unknown"): that honest prior is the
starting posterior the §11 filter narrows as STEREO-A / L1 data arrives.
(2026-10-14: an OPT-IN source-region prior for flare-associated CMEs —
Hale + Joy + hemispheric helicity → γ, H, p_flip 0.3, σ_tilt unchanged —
lives in `js/cme-source-prior.js` and is scored as the shadow model
`flux-rope-v1-src`; these defaults remain flux-rope-v1. See
CME_OUTLOOK_PLAN.md §3.)
Ambient wind `w` is seeded from the live RTSW plasma mean when available.

### §12.1 Compounding-train seeding (2026-07-27)

The live pipeline seeds the WHOLE current system, not the newest cone fit
(`selectTrainCmes` + `donkiToTrainPreset` in js/flux-rope-live.js,
fixture-gated):

- **Membership.** Earth-RELEVANT CMEs (strictly Earth-directed, or within
  20° of the cone edge — glancing candidates that can §16-couple to an
  aligned anchor) that either launched inside the window (default 24 h)
  or are still plausibly at/inside 1 AU (ballistic arrival + 30 h dwell
  margin not yet past — a relevance FILTER only; the DBM owns real
  kinematics). At least one strictly Earth-directed ANCHOR is required —
  partners alone are idle, and a fully-passed storm is `idle`
  (`cme-train-passed`), never a "forecast" of the past. Over the cap the
  oldest non-anchor drops first, then the oldest anchor.
- **Epoch.** Rope 0 = the EARLIEST launch; every consumer probe
  (`fr_apex_km_at(0, …)`, the Stage's rope actor) assumes it. Later
  launches carry `t_launch` offsets.
- **Interaction.** §16 ON with engine defaults — wake kinematics, dynamic
  rear compression, wake-conditioned follower sheaths.
- **Spreads.** The kernel samples ONE §7 spread set across all ropes, so
  the per-CME cone priors merge by MAX — the honest merge of unequal
  priors is the widest.
- **Seed.** Fold every member identity in launch order
  (`trainSeed = fold(eventSeed)`): a new CME joining the train is a new
  forecast system state; the same train replays bit-identically; a 1-CME
  train reproduces the historical single-event seed exactly.
- **Background noise (js/flux-rope-noise.js).** The trailing observed L1
  record is measured with robust MAD statistics — σ_bg (full background
  about the window median) and σ_hf (successive differences / √2, never
  across a data gap). Two formerly-fixed knobs derive from it, disclosed
  wherever used: the §14 sheath seed `δ = clamp(σ_bg, 1, 6)` (hindcast
  fits keep their fitted δ) and the §11 observation error
  `σ = clamp(√(3² + σ_bg²), 3, 8)` — which reproduces the spec's 4 nT
  default at the previously-assumed ~2.6 nT background. Unmeasured →
  the spec constants apply and the UI says so.

## 13. STEREO-A pre-arrival conditioning (Phase 3 close-out)

The off-Sun–Earth-line constraint: a spacecraft the CME's flank brushes
hours before L1 turns the §11 filter into a genuine EARLY-WARNING update.

**Auxiliary observer.** The ensemble run optionally records each member's
Bz at ONE auxiliary position (STEREO-A) alongside the primary L1 series.
Recording draws nothing from the PRNG and never touches the primary
statistics — the L1 prior is bit-identical with or without it (pinned).
The §2 GSE z-mapping is reused at the aux position; at STA offsets of
±20° the frame error is small against the 4 nT observation sigma.

**Joint update.** L1 and STA observations are independent, so their
log-likelihoods ADD, and the §11 degeneracy guard tempers the JOINT
likelihood once — a Bayesian combination, not two chained filters. An
empty aux window (or a run without aux recording) reduces bit-exactly to
the primary-only update. ABI: `fr_aux_set/clear`, `fr_obs_aux_ptr`,
`fr_assimilate_joint(i0, i1, σ, aux_i0, aux_i1, σ_aux, floor)`.

**Ephemeris.** STA's assumed position comes from a disclosed drift
approximation (`staPositionApprox`): anchored at the 2023-08-12 Earth
conjunction, +0.0549°/day ahead, r 0.96 AU, good to ≈ ±3° over 2023–2028
(Gannon epoch: +14.9° vs ≈ +13° in the event literature). The page
DISPLAYS the assumption and lets the user edit it; live beacon data rides
the same fixture-gated parser as RTSW with a fail-quiet candidate-URL
fetcher (SWPC unreachable from the dev sandbox — see js/flux-rope-live.js).

**Validation — the OSSE.** With no committed STA fixture for the hindcast
events, the claim is validated as an Observing System Simulation
Experiment (standard practice, labeled synthetic everywhere): a truth rope
(OSSE_STA.truth, kernel-verified to graze STA at +38.5 h with −18 nT and
reach L1 only at +41.2 h) generates "observations" at both spacecraft;
conditioning the deliberately-off prior on the pre-arrival window pins,
in cargo AND against the committed WASM:
- the posterior collapses (ESS → floor, λ ≈ 0.2–0.6 — information, not
  noise) with the truth member carrying the top weight;
- P(Earth hit) RISES before L1 measures anything (0.51 → 0.60);
- the forecast median for the entirely-in-the-future L1 storm moves
  toward the truth (Σ|median − truth| 774 → 342 nT);
- depth probabilities firm only as the flank crossing deepens — the
  honest information ordering of a graze: arrival first, amplitude later.
Real-storm STA validation (Gannon-era beacon archive → a committed
fixture bundle) is the natural follow-on once archived beacon data is
baked, and slots into this exact machinery unchanged.

## 14. Sheath model (v1.1 — the first Phase 5 increment)

The single biggest documented v1 miss: both hindcasts showed a shocked
SHEATH between the SSC and the rope onset that the pure rope model could
not represent, forcing fits to slide the rope into the sheath window.

**Existence + geometry.** A sheath exists only while the apex outruns the
ambient wind faster than the fast-magnetosonic speed (`V_MS = 70 km/s`
fixed, §1-class ambient): `M = (v_apex − w)/V_MS > 1`. The sheath is the
FRONT-SIDE shell around the rope surface,

```
σ(ψ) ≤ s < σ(ψ)·(1 + k)        (k = sheath_k, default 0.8)
```

restricted to points farther from the Sun than the local axis (sheaths
pile up ahead of the obstacle, never in its wake). Thickness rides the
rope's own taper — thickest at the nose, vanishing at the legs.

**Compression.** Perpendicular fast-shock Rankine–Hugoniot ratio, γ = 5/3:

```
X(M) = (γ+1)M² / ((γ−1)M² + 2)      → 1 at M = 1, capped at 4
```

**Sheath field — the honesty decision.** Sheath Bz is compressed upstream
turbulence: its AMPLITUDE is predictable, its sign/phase is not. So:

- The DETERMINISTIC series carries no sheath Bz — only phase flags
  (series count code = rope_count + 100·sheath_count).
- Each ENSEMBLE member gets its own zero-mean Ornstein–Uhlenbeck Bz
  realization (correlation time 1 h, std X(M)·δ with δ = `sheath_delta_nt`,
  the ambient variability; compressed |B| envelope X·B_amb for |B|), from
  SEPARATE per-member seeded streams — parameter draws stay bit-identical
  with the sheath on or off, and δ = 0 disables everything (every v1 pin
  holds untouched).
- Fans, hit fractions, and min-Bz statistics use the FULL series (the fan
  shows the sheath band; P(min Bz < thr) includes sheath-driven storms);
  ASSIMILATION scores the rope-only clean series (§11/§13) — the filter
  matches structure, never each member's private noise.

**Measured value (pinned).** St. Patrick's v1.1 `sheathFit`: the model
shock lands ON the observed SSC (+51.6 vs +51.55 h; the baseline's first
disturbance was 2.3 h early) and the rope-onset error drops 10.5 → 3.3 h,
with min Bz −20.6 (15%) and shape r = 0.62. Gannon `sheathRopes`: sheath
on rope A only (rope B runs in A's wake, where the fresh-upstream
assumption fails — honest until CME–CME interaction lands); model shock
+43.3 vs observed SSC +43.6 h with the validated rope train untouched.
Storm probabilities never drop vs the sheathless baseline (pinned ≥).

**Next miss, on record.** The observed Bz minimum hugs the rope's LEADING
EDGE (front compression/erosion); the model's minimum sits mid-passage —
that asymmetry is now the largest remaining structural error, and it is
the natural next Phase 5 increment (deformation/erosion).

## 15. Front compression (v1.2 — leading-edge asymmetry)

The §14 re-fit measured the next structural miss: the OBSERVED Bz minimum
hugs the rope's leading edge (St. Patrick's: 10 min before the rope-onset
boundary) while the symmetric §3–§4 model puts its extremum mid-passage.
Physics: a decelerating rope snowplows — its front is compressed against
the ambient wind while its wake is not.

**Model.** One parameter, `front_c = c ∈ [0, 0.6]` (0 = off, bit-identical
v1 path). The cross-section boundary is distorted by the angle θ between
the local cross-section radial r̂ and the anti-Sunward direction ô
(the Sun→axis-point direction projected ⊥ t̂):

```
f(θ) = 1 − c·(1 + cosθ)/2          σ_eff(θ) = σ(ψ)·f
```

— thinnest at the nose (θ = 0 → f = 1−c), untouched in the wake (θ = π).
The field structure maps onto the compressed geometry via the reference
radius `ŝ = s/f` (boundary → boundary), with a flux-conservation boost
`B → B/f` (one squeezed dimension, p = 1). The §14 sheath shell rides the
compressed boundary (σ_eff ≤ s < σ_eff·(1+k)). Degenerate geometries
(on-axis, footpoints) fall back to f = 1.

**Effect, unit-pinned:** the crossing's Bz extremum moves from mid-passage
into the front third of the dwell; the front boundary thins (a probe at
s = 0.8σ ahead of the apex exits the c = 0.4 rope); the front interior
field is boosted ≥ 1.2×; c = 0 is bit-identical.

**Measured value (pinned) — St. Patrick's `frontFit` (v1.2):** shock still
on the observed SSC (+51.7 vs +51.55 h), **min Bz −23.8 vs −24.25 nT
(1.9%) at Δ0.5 h timing** (v1.1: 8–12 h), minimum at 23% of the dwell,
shape r = 0.635, rope onset 4.1 h early. The geoeffective peak — value AND
time — moved from the model's weakest point to its strongest.

**Per-event honesty — Gannon:** front compression was tested and REJECTED
there (fc = 0 wins 3 of 4 metrics; Gannon's minimum sat 4.5 h into the
passage, not at the front). `front_c` is per-event physics recovered by
fitting, not a universal knob — and the pinned Gannon preset carries none.

**Remaining structural residual:** rope-onset timing (~4 h early on
St. Patrick's with shock + minimum both pinned) — the sheath-thickness /
standoff relation is the next candidate (Mach-dependent standoff), then
CME–CME interaction for the Gannon train.

## 16. CME–CME interaction (v1.3 — the train becomes a system)

The §10 train is a superposition of NON-interacting ropes, and both its
documented misses are interaction physics: rope A's Gannon fit is
suspiciously compact/strong (σ 0.085 AU, 55 nT — it absorbs real
compression by the train behind it), and rope B was left sheathless
because its front runs inside rope A's wake where the §14 fresh-upstream
assumption fails. The observed L1 series carries the signature directly:
an internal shock-like jump at +48.7 h (V 684→748 km/s, N 20→24 /cc)
while Bz already sat at −38 nT, 2.5 h before the −44.17 nT global
minimum — a follower-driven disturbance compressing the leader's rear.

**Partner selection.** Ropes interact PAIRWISE, follower→leader. Rope j's
LEADER is the most recently launched earlier rope i whose launch
direction aligns with j's: `ê_dir,i · ê_dir,j > 0.5`. Chains (A←B←C)
resolve leader-first in launch order. Misaligned ropes never interact.

**Wake kinematics (the follower).** A follower flies through wind
preconditioned by its leader, not the quiet ambient:

```
w_eff,j = max(w_j, v_i(t_launch,j − t_launch,i))     (frozen at launch)
Γ_eff,j = Γ_j · wake_gamma_frac                       (default 0.5)
```

— the leader's (already wake-modified, if chained) apex speed when the
follower launches, so the §5 closed form survives. Freezing w at launch
is the v1.3 approximation, stated: the leader keeps decelerating and the
follower may eventually outrun the wake; neither is modeled.

**Rear compression (the leader).** The follower's approach squeezes the
leader's rear — the counterpart of §15's front lobe, but DYNAMIC. At
train time t, with apex distances d, apex minor radii σ̂, and apex speeds
v from the effective kinematics:

```
gap(t)  = (d_i − σ̂_i) − (d_j + σ̂_j)                 (nose-to-tail line)
q(t)    = clamp(1 − gap / (comp_reach·σ̂_i), 0, 1)    (reach default 1.5)
M_rel   = max(0, (v_j − v_i) / V_MS)
rear_c(t) = clamp(comp_c · (1 − 1/X(M_rel)) · q, 0, 0.75)
```

X is the §14 Rankine–Hugoniot ratio (X ≤ 4 → rear_c ≤ 0.75 → boost ≤ 4,
the same cap), so a follower that is not closing super-magnetosonically
compresses nothing (X(M≤1) = 1). `comp_c ∈ [0,1]` (default 1) is the one
honest scale knob. The §15 boundary distortion generalizes to two lobes:

```
f(θ) = 1 − front_c·(1 + cosθ)/2 − rear_c·(1 − cosθ)/2
```

with the same σ_eff = σ·f boundary, ŝ = s/f reference mapping, and 1/f
flux-conservation boost — the leader's rear thins and its field
strengthens as the follower closes. A leader with several aligned
followers takes the strongest rear_c. Mutual compression of the
FOLLOWER's front by the pile-up is NOT auto-derived — it remains the
per-rope static `front_c` (§15) if a fit wants it.

**Wake-conditioned sheath (the follower).** The §14 existence test uses
the wake flow, not fresh wind: `M_j = (v_j − v_up)/V_MS` with
`v_up = max(w_j, v_i(t))` evaluated LIVE. A follower slower than its
leader's wake drives no shock (the honest kill that justified leaving
Gannon rope B sheathless in v1.1); one that genuinely outruns the wake
gains a sheath whose X(M_j) compression uses the same wake Mach. The
leader's own sheath is untouched (fresh upstream ahead of it).

**Determinism + scope.** The interaction config
`{enabled, wake_gamma_frac, comp_c, comp_reach}` is engine-level, shared
across ensemble members (not sampled); each member's partner selection,
wake speeds and gaps derive from that member's OWN sampled parameters, so
interaction uncertainty enters the fan through the §7 draws with no new
RNG stream. `enabled = false` (default) is bit-identical to §10 —
every pre-v1.3 pin holds. NOT modeled, on record: momentum exchange (the
leader is compressed but not pushed; the follower loses no momentum at
contact beyond its wake drag), merging/reconnection, erosion, deflection.
The §10 containment count stays the honesty diagnostic where structures
overlap.

**Measured value (pinned) — Gannon `interactionRopes` (v1.3):** rope A
relaxes to plausible values (σ 0.12 AU, 38 nT vs the v1 absorbed
0.085 AU / 55 nT) with the follower squeeze supplying the minimum:
**−44.3 vs −44.17 nT (0.3%) at Δ1.5 h**; rope B's wake shock reproduces
the observed mid-storm internal disturbance **+48.9 vs +48.7 h**; shock
stays on the SSC (+43.2 vs +43.6 h); dwell 16.8 vs 15.9 h observed
(v1.1: 18.5); zero overlap superposition. Attribution pinned: disabling
interaction on the same ropes shallows the min by ~5 nT and mistimes the
internal disturbance by ~5 h. Honest trades: full-window r 0.66 vs
v1.1's 0.71 (deterministic zeros through the 54–56 h sheath handover —
§14 keeps sheath Bz ensemble-only — where v1.1's overlong rope-A dwell
happened to cover the data), and rope B's `sheath_k = 2.0` standing in
for the missing Mach-dependent shock standoff (§15 residual).

### 16.1 Many ropes: where the train model holds and where it ends (2026-12-13)

MEASURED on synthetic cascades of 2–6 Earth-directed ropes (6–12 h apart,
600–2100 km/s) and the five-rope `cascade-5` scenario: §16 as fitted
(frozen-at-launch wake, no momentum) lets a fast follower pass CLEAN
THROUGH its leader before 1 AU in most runs: two flux ropes in one place,
summed. For `cascade-5`, ropes 2→1, 3→2 and 4→3 pass at +33 / +49 / +58 h
(0.58 / 0.90 / 1.14 AU), and 33 % of L1's in-rope time is two ropes
summed. Three consequences, each handled:

- **The squeeze ends where its geometry does (kernel fix).** The rear-
  compression ramp `q` clamped to 1 for every gap ≤ 0, so a follower that
  had flown through and was AHEAD still squeezed its leader's rear at the
  cap (rear_c 0.71, B ×1.55) for the rest of the run. `q` now carries a
  pass taper `clamp((d_i − d_j)/σ̂_i, 0, 1)`: 1 until the follower's apex is
  within one leader σ̂ of the leader's apex, 0 once they are level. Inert at
  every pinned hindcast (Gannon's pair never gets that close inside 1 AU;
  all kernel smoke pins unchanged). Gate: `cargo test
  rear_compression_ends_when_the_follower_passes_through` (the old clamp
  is its negative control).
- **A pile-up moves as one body (kernel fix, §19.2 with ε = 0).** The
  pairwise impulse moved only the struck rope, so when rope 3 struck rope
  2 (already merged with rope 1), rope 2 alone sped up and flew through
  rope 1: 3 pass-throughs on `cascade-5` WITH momentum on. With ε = 0 a
  contacted pair is one co-moving body; the impulse now acts between the
  two BODIES (connected components of earlier ε = 0 merges, masses summed,
  every member pushed to the body's speed). For ε > 0 nothing merges and a
  two-rope train is the pairwise formula exactly. Measured on `cascade-5`
  with §19 + §20: four strikes at +21 / +31 / +38 / +45 h, no
  pass-through, the five fly at one speed after the last strike, and rope
  1 arrives 14 h earlier than alone (it is pushed). Gate: `cargo test
  a_pile_up_moves_as_one_body` (pairwise-only is its negative control).
- **The model's reach is MEASURED and SAID** (`js/flux-rope-train-health.js`,
  PURE, over the kernel's own probes). Per pair it reports the first contact
  (gap 0, inside the model), the pass (apexes level, OUTSIDE it — the trust
  horizon of both ropes), the merge (§19 ε = 0), how long the squeeze sits at
  ≥ 90 % of its 0.75 cap (a saturated squeeze no longer tells a hard push from
  a harder one), and the frozen wake's excess over the leader's LIVE speed
  while the follower is still behind (Gannon: 144 km/s). For the train it
  reports ropes dropped past `MAX_ROPES` (6; the kernel ignores extra pushes
  silently, and `assessTrain` now walks only the flown ropes) and the L1
  share of two-rope sums. `growthBeyond` says how much of a rope's §22
  growth accrues after its horizon (cascade rope 1: 26 %). Gate:
  `node tests/flux-rope-train-health.mjs`.

What remains NOT modelled, stated: a merged body is still the SUM of its
ropes' fields (no reconnection, no erosion of the shared boundary); the
squeeze is the single strongest follower's, never a sum, even when several
are stacked; the leader relation is fixed at launch. `MAX_ROPES` stays 6
(the GLSL view's uniform arrays move with it). The fitted presets keep
§19–§20 OFF; flux-rope.html offers "+ pile-ups (§19–20)" as a what-if,
and every preset change resets it.

## 17. Mach-dependent sheath standoff (v1.4)

The §14 shell has a FIXED fractional thickness `k·σ(ψ)` — one number
welded to the rope surface, setting shock arrival and rope onset
together. Both hindcasts exposed it: St. Patrick's v1.2 pins the shock
ON the SSC and the minimum at Δ0.5 h yet the rope onset runs ~4 h early
(the observed sheath is ~8 h thick; a fixed k cannot thicken the shell
without dragging the shock earlier), and Gannon rope B needed
`sheath_k = 2.0` as an undisguised stand-in.

**Model.** The shell thickness becomes the blunt-body shock standoff
(Farris & Russell 1994), evaluated per point and per time:

```
Δ(ψ, t) = η · FR(M) · R_c(ψ, t)
FR(M)   = ((γ−1)M² + 2) / ((γ+1)(M² − 1))     γ = 5/3, clamped ≤ 3
R_c     = sqrt(σ_eff(ψ) · d/2)
shell:    σ_eff ≤ s < σ_eff + Δ                (front side, as before)
```

- `FR` is the classic standoff ratio: → 1/4 for a strong shock,
  diverging as M → 1⁺ where the shock detaches and dies — clamped at 3
  (η·3·R_c) so the dissolving shock fades instead of exploding.
- `R_c` is the obstacle's nose curvature proxy: the geometric mean of
  the cross-section minor radius σ_eff (distorted per §15/§16) and the
  torus major radius d/2 — a croissant nose is much blunter than its
  cross-section alone. Δ ∝ √σ(ψ) still tapers to zero at the legs.
- `M` is the §14 shock Mach, WAKE-conditioned for §16 followers.
- `η = sheath_eta` is the one calibration knob (literature anchor
  η ≈ 1.1 for a smooth blunt body). **η = 0 (default) keeps the legacy
  fixed-k shell bit-identical** — every pre-v1.4 pin holds; η > 0
  replaces k entirely for that rope.

**The physics this buys.** M falls as the rope decelerates, so FR — and
the sheath — GROWS toward 1 AU, exactly the observed behavior a fixed k
cannot represent: the shock pulls ahead of the rope late in transit.
The rope onset decouples from the shock arrival through measurable
physics rather than a hand-tuned fraction.

**Honesty note.** The blunt-body relation describes a QUIET-WIND
sheath. A §16 follower ramming its leader's wake accumulates pileup the
flank flow cannot evacuate; its fitted η is expected ABOVE the
literature ~1 and is reported as such, not hidden inside the geometry.

**Measured value (pinned).** St. Patrick's `standoffFit` (v1.4), at the
LITERATURE η = 1.1 with no retuning of the coefficient: shock ON the
observed SSC (error 0.0 h), **rope-onset error 1.4 h (v1.2: 4.1 h — the
residual that motivated this section)**, min Bz −24.6 vs −24.25 nT
(1.3%) at Δ1.8 h, shape r = 0.686 (the best of any generation),
southward dwell 14.0 vs 17.8 h (< −5 nT). Remaining residual: the
observed minimum sits AT the leading edge (10 min after onset); the
model's sits at 22% of the dwell — the §15 clamp (c ≤ 0.6) is now the
limiting mechanism. Gannon `standoffRopes` (v1.4): η replaces both fixed
fractions on the interacting train with the rope fields BIT-IDENTICAL
(the shell carries flags, not deterministic field); shock −0.8 h,
internal disturbance **+48.8 vs +48.7 h observed**; η_B = 3.0 ≈ 2.7×
blunt-body (wake pileup, as predicted above), η_A = 0.3 sub-blunt-body
(the pre-train wind was itself disturbed; documented, not hidden).

## 18. Cross-section pancaking (v1.5 — elliptical deformation)

Real magnetic clouds at 1 AU are not circular: lateral expansion in the
diverging wind flattens the cross-section perpendicular to the radial
direction — literature aspect ratios run ~2–6 (Riley & Crooker 2004;
Savani et al. 2011). The circular §3 section conflates two things a
flattened one separates: the RADIAL thickness (what one spacecraft's
dwell measures) and the TRANSVERSE footprint (what decides who gets
hit). The v1 σ fits carry both jobs in one number.

**Model.** One parameter per rope, `pancake_a = A ≥ 1` (1 = circular,
bit-identical). The boundary becomes an ellipse in the cross-section
plane with principal axes along ô (the §15 anti-Sunward projection —
radial) and ⊥ ô (transverse):

```
g(θ) = 1 / sqrt(A·cos²θ + sin²θ/A)        (even in cosθ)
σ_eff(θ) = σ(ψ) · g(θ) · f(θ)              (f = the §15/§16 odd lobes)
ŝ = s / (g·f)                              boost = 1/f  (NOT 1/(g·f))
```

— semi-axes σ/√A (radial, thinned) and σ·√A (transverse, widened).
Deformation factorizes cleanly: `g` is EVEN (pure flattening), `f` is
ODD (front/rear asymmetry). Pancaking is AREA-PRESERVING (π·σ²/√A·√A =
π·σ²): flux per unit length is conserved, so it carries NO field boost —
only the genuinely compressive f lobes do. The §14/§17 sheath shell
rides the same distorted boundary.

**What it buys, honestly scoped.** For a nose crossing, A is largely
DEGENERATE with σ in a single time series (both set the radial dwell) —
one spacecraft cannot measure it alone. Its testable content is
geometric: at FIXED nose dwell, a pancaked rope has a √A-wider
transverse footprint (flank observers that a circular rope misses get
hit — pinned in the kernel tests), flatter duration-vs-impact-parameter,
and correspondingly different ensemble hit statistics. Hindcast fits may
therefore accept or reject A per event exactly like §15's front_c; a
rejection is a result, not a failure.

**Approximations, stated.** A is constant with distance (real pancaking
GROWS in transit; a distance-dependent A(d) is future work). A is NOT
ensemble-sampled — the §7 draw order is a determinism contract, and the
parameter is structural. The GLSL view renders the circular section
(display-only omission, like the sheath and the lobes — the kernel
remains the oracle). DONKI live seeds keep A = 1 until a validated
half-angle → (σ, A) mapping exists.

**Measured value (pinned).** Mechanism: an 8° flank observer misses the
circular rope and catches A = 2.5 (kernel + WASM pinned); the nose dwell
shrinks by the thinned radial axis; the on-axis field is boost-free
(area preservation). Hindcast outcome — REJECTED per event, the §15
precedent: St. Patrick's co-scaled A = 2 gives r 0.676 vs 0.686 with
the minimum still at 22% of dwell; Gannon co-scaled A = 2 trades the
minimum (0.3% → 10.1%) for r +0.006. The fitted presets stay circular.
The pinned calibration warning: at IDENTICAL spreads, co-scaled A = 2
lifts ensemble P(hit) 0.54 → 0.83 — the aspect is unconstrained by
single-point data, and storm-probability calibration inherits that
sensitivity. Resolving it needs multi-point data (the §13 machinery) or
a population prior; both are future work, stated.

## 19. Segmented kinematics + momentum exchange (v1.6)

The two documented §16 approximations — the leader is squeezed but never
PUSHED, the follower loses no momentum at contact — put an opposite-sign
timing bias on every interacting train: leaders arrive too late,
followers too early. Fixing either requires kinematics the single §5
closed form cannot express, so v1.6 first generalizes the kinematics,
then adds the physics.

**§19.0 Segment chains.** A rope's apex motion becomes a chain of up to
`MAX_SEGS = 32` DBM segments. Segment k is `(t_k, d_k, v_k, w_k, Γ_k)`,
valid on `[t_k, t_{k+1})`, evaluated with the §5 closed form from its own
initial conditions. `d` is continuous across boundaries; `v` is
continuous except at impulses (§19.2 — the idealized collision). A
one-segment chain with the rope's own `(w, Γ)` is **bit-identical to §5**
— every pre-v1.6 pin holds through this machinery, and §16's
frozen-at-launch wake is simply a one-segment chain with `(w_eff, Γ_eff)`.

**§19.1 Contact detection.** For follower j with §16 leader i, the
contact time `t_c` is the first root of the §16 nose-to-tail gap

```
gap(t) = (d_i(t) − σ̂_i(t)) − (d_j(t) + σ̂_j(t))
```

evaluated over the CURRENT segment chains, found by bisection (60
iterations over [max launch, horizon]; no crossing → no contact). With
several pairs, contacts resolve in TIME order: the earliest contact's
impulse is applied, affected chains rebuilt, and the search repeats —
chains (A←B←C) therefore see post-impulse speeds. **One contact per
pair** (stated approximation: post-impulse closing speed is ≤ 0; a
drag-driven re-approach is not re-collided).

**§19.2 Momentum exchange.** At `t_c`, with pre-contact apex speeds
`v_i⁻, v_j⁻` and closing speed `u = v_j⁻ − v_i⁻ > 0`, the 1-D two-body
collision with restitution `ε` and mass ratio `r = m_j/m_i`:

```
v_i⁺ = v_i⁻ + (1+ε) · r/(1+r) · u
v_j⁺ = v_j⁻ − (1+ε) · 1/(1+r) · u
```

Momentum `m_i v_i + m_j v_j` is conserved exactly (kernel-pinned);
`ε = 0` (default) is perfectly inelastic (common post-contact speed),
`ε = 1` elastic; the literature spans inelastic → super-elastic
(Shen et al. 2012), so ε is the ONE calibration knob, fit per event and
reported. **Mass proxy:** `m ∝ σ₁AU²` (cross-section area; both ropes'
lengths scale with the same d at contact) — fixed exponent, not a knob.
Post-contact segments: the leader keeps its CURRENT flow regime at
`v_i⁺`; the follower ADOPTS that same regime (merged-system
approximation) — with `ε = 0` the identical `(v, w, Γ)` keep the pair
exactly co-moving, so the §16 rear squeeze relaxes (`M_rel = 0`) instead
of a stale frozen wake artificially re-closing them; with `ε > 0` the
bounce separates them under the shared ambient. Kernel-pinned.

**Config + determinism.** `momentum: { enabled, restitution }` on the
engine-level train config, shared across members; each member's contact
times derive from its OWN sampled parameters (no new RNG stream).
`enabled = false` (default) is bit-identical to v1.5. NOT modeled, on
record: mass loss/merging, magnetic tension rebound, oblique-impact
geometry (contacts are apex-line 1-D).

**Validation obligation.** Kernel pins: momentum conservation to 1e-9,
ε-limit behavior, contact time = independent gap bisection, off-path
bitwise identity. Hindcast: the Gannon v1.4 train re-measured with
momentum ON at defaults — accepted into the preset ONLY if it improves
the pinned arrival/internal-disturbance metrics; otherwise the
measurement is recorded and the preset keeps ε unfitted (the §15/§18
accept-or-reject discipline). The daily validation ledger
(CME_FORECAST_VALIDATION_PLAN.md) is the real referee: per-event arrival
errors for interacting trains, flux-rope-v1 vs the non-interacting
baseline.

**Measured value (2026-07-28, pinned) — REJECTED for the fitted Gannon
preset, mechanism recorded.** On `standoffRopes` at defaults: the B→A
contact lands at **+53.5 h** — inside the observed late storm, the
mechanism's timing is plausible — but ε = 0 deepens the minimum to
−54.6 vs −44.17 nT observed (23% overshoot, Δt +6.7 h, dwell 22.2 vs
15.9 h; shape r ticks up 0.663 → 0.681), and ε = 0.7 walks smoothly
back to the pinned numbers. §20 refreshes alone: min −43.2, r 0.660 —
also slightly degrading. Diagnosis, on record: the v1.4 hand fit was
tuned UNDER the frozen-wake/no-momentum approximations, so its
parameters (v0_B = 900 as a wake-frozen fit, the η_B = 3 pileup) already
absorb the physics — enabling it without a re-fit double-counts the
compression. The fitted preset therefore keeps every v1.6 knob OFF; the
smoke test pins this measurement as a tripwire; and the per-flare daily
ledger — where no hand fit absorbs anything — is where ε, the refresh
cadence, and the §21 knobs get fitted against fresh events.

### 19.3 Merging: contact pressure and interface reconnection (2026-12-13)

**Why.** With ε = 0 a contacted pair co-moves (§19.2), but both ropes keep
expanding, so the two flew INTO each other: the merged pair of the
`merge-pair` scenario overlapped by ~half a radius before 1 AU and the
kernel SUMMED the two fields there. Where the fields are opposed the sum
CANCELS them — the L1 |B| peak read 21 nT where the two ropes carry 20 and
24 nT. Real merging ropes do two things instead: they PRESS on each other
(the interface is a pressure balance, not an overlap) and, where their
fields meet at an angle, they RECONNECT. Both are now modelled, default
OFF (`TrainCfg::merge_contact`, `recon_m`; ABI `fr_set_merge_contact`,
`fr_set_reconnection`), and act only on MERGED pairs (momentum on, ε = 0):
nothing else shares a lasting interface. Every earlier pin is bit-identical
(`field_at_eroded` with zero depths IS `field_at_dyn`; gated with
`to_bits`).

**Contact squeeze** (`contact_squeeze`, every ERO_DT_S = 1 h from the
contact). The overlap of the two pole radii along the apex line,
o = (d_j + a_j) − (d_i − a_i) with a = σ̂·shape·(1 − peel), is removed by
squeezing the leader's trailing pole by c_i and the follower's leading pole
by c_j with a_i c_i + a_j c_j = o, split so the COMPRESSED fields balance,
b_i/(1 − c_i) = b_j/(1 − c_j) (low β: magnetic pressure carries the
interface). The weaker field gives way more; a side never expands (if the
balance would need it, the weaker side takes the whole overlap). Each c is
capped at PRESS_CAP = 0.75 (the §16 ×4 ceiling); the leftover is reported
(`fr_pair_press_capped_s`) and summed as before. The squeeze is
flux-conserving and rides the §15/§16 odd-lobe machinery, composed
multiplicatively: 1 − c = (1 − c_lobe)(1 − c_press).

**Interface reconnection.** The fields that meet are the leader's at its
trailing pole and the follower's at its leading pole, each at its current
peeled depth and boosted by its squeeze. With shear θ between them the
reconnecting component of each is |B|·sin(θ/2) (the rest is guide field).
The sheet's electric field is E = M·v_A·B̄ with B̄ = 2b_i b_j/(b_i + b_j)
and v_A = 21.81·B̄/√n, n = 8 (r/AU)^−2.4 cm⁻³ — the §22 stability layer's
recalled ICME density, pinned equal by `tests/flux-rope-train-health.mjs`.
The sheet consumes the SAME flux per unit length from both sides, so each
side is peeled at E/b_k (the weaker rope loses more depth). The peel is a
second odd lobe applied in the reference coordinates: the boundary at θ
moves in to σ·shape·(1 − e_f(1+cosθ)/2 − e_r(1−cosθ)/2) and the field
inside is UNCHANGED — reconnected flux has LEFT the rope (no boost, unlike
compression). In reference depth the squeeze cancels out of the peel rate
except through E: compression drives reconnection by strengthening the
field it brings together. `fr_eroded_flux_at` gives the share of the pole's
poloidal flux removed (Lundquist 1 − J0(αs), Gold–Hoyle ln(1 + T²s²)),
gated against quadrature. M is a CHOICE (0.01–0.1, the fast-reconnection
range); the density law is recalled — both `verified: false`.

**Measured (pinned in `tests/flux-rope-train-health.mjs` §6 and the cargo
gates, each with a negative control).** `merge-pair` (leader 20 nT, the
follower's axis turned over with opposite chirality, merged at +22 h):

| | L1 overlap | L1 |B| peak | min Bz | flux reconnected by 1.1 AU (rear / front) |
|---|---|---|---|---|
| pile-ups, summed | 49 % | 21.0 nT | −15.6 | — |
| merging, M = 0 (pressed) | 0 | 64.7 nT | −31.3 | 0 / 0 (squeezed 72 % / 61 %) |
| merging, M = 0.05 | 0 | 48.7 nT | −20.8 | 47 % / 41 % (shear 177°) |
| merging, M = 0.1 | 0 | 38.4 nT | −14.1 | 70 % / 63 % |

The same pair with the follower's axis turned back (same axis, opposite
chirality) meets at 3°: almost nothing reconnects. Flipping only the
chirality is NOT the parallel case — the axial fields stay opposed (107°).
On the five-rope cascade with merging at M = 0.05 the four interfaces meet
at 29–39°, are squeezed 39–71 % and lose 6–12 % of their flux by 1.1 AU;
the L1 overlap goes from 60 % to 0 and no squeeze hits its cap before
1.1 AU. THE FINDING: summing a pile-up both double-counts where fields are
parallel and cancels where they are opposed; pressing doubles or triples
the interface field (min Bz −32 → −57 nT on a pair with crossed axes), and
reconnection then takes back what the shear allows.

**Not modelled, said on the page:** (until §19.3.2) the reconnected flux
was removed from both ropes and formed no common envelope field; the interface is taken on
each rope's own apex line; reconnection changes no kinematics (mass, drag);
only the first-contact pairs reconnect (no multi-body sheet).

#### 19.3.1 The merged body stretches (2026-12-13)

Co-moving members (identical v, w, Γ after an ε = 0 contact) do not expand
as one body: the gap between their apexes is frozen while each radius grows
as d^n_σ, so the overlap the squeeze must take grows without bound and past
the cap it returns (on `merge-pair` ~41 h after contact; on the cascade all
four interfaces cap at +80…+164 h). `merge_stretch` (default OFF; on by
default inside the page's "+ merging") replaces that with HOMOLOGOUS
expansion of the merged body about its mass-weighted centre:

    D   = Σ m_k d_k / Σ m_k,        v_D = Σ m_k v_k / Σ m_k   (at the contact)
    λ_k = d_k / D                    (held from then on)
    member k flies the DBM (λ_k v_D, λ_k w, Γ/λ_k) from the contact.

This is EXACT, not an approximation of the constraint: with d₀ = λD₀ the
DBM closed form gives d_k(t) = λ_k·D(t) and v_k = λ_k·v_D identically
(λw + λ(v−w)/(1 + (Γ/λ)·λ|v−w|t) — the gate holds d_i/d_j to 1e-9 over
10 days). Momentum (σ₁AU² masses) is conserved at the impulse to 1e-8;
kinetic energy still FALLS at every merge (measured −12 % on `merge-pair`,
−0.4…−9 % on the cascade) — the expansion is paid for out of the collision,
none is created. A later contact on a member takes the whole union (both
bodies) and re-derives λ for every member, the leader's base regime
recovered as (w/λ_i, Γ·λ_i). Because n_σ = 1.14 > 1 the radii still
outgrow the stretch slowly, so the contact squeeze keeps a small, bounded
squeeze; with n_σ < 1 the stretch pulls the members APART, the interface
opens (`apart_s`) and reconnection stops there (gated). Stretch off is
bit-identical to the co-moving law.

| merged pair (`merge-pair`, M = 0.05) | L1 \|B\| peak | min Bz | L1 crossing | squeeze (max) | reconnected by 1.1 AU |
|---|---|---|---|---|---|
| co-moving (old law) | 48.7 nT | −20.8 | 46.3 → 64.7 h | 62 % / 51 % | 47 % / 41 % |
| stretched | 24.9 nT | −10.0 | 44.2 → 70.5 h | 6 % / 0 | 18 % / 15 % |

| five-rope cascade, merging M = 0.05 | L1 \|B\| peak | min Bz | L1 crossing | λ front → back | squeeze cap |
|---|---|---|---|---|---|
| co-moving | 57.4 nT | −42.5 | 46.3 → 77.0 h | 1 (all) | all 4 interfaces (+80…+164 h) |
| stretched | 28.0 nT | −23.8 | 42.7 → 106.3 h | 1.38, 1.12, 0.92, 0.76, 0.64 | none |

THE FINDING: letting the body expand halves the field the pile-up brings
to L1 and stretches it over a longer passage (the cascade's merged body
takes 64 h to cross instead of 31 h); and because it is pressed far less,
its interfaces reconnect less — compression was doing most of the work.
The members merged close to the Sun (contacts at +21…+45 h), where a
modest spread in distance becomes, held as a FIXED fraction, a body 0.4 AU
deep at 1 AU. Real complex ejecta are long (two to four days at L1), but
whether they expand this homologously is not settled: radial widths of
single ICMEs grow as r^~0.8, sub-homologous — the stretch is an upper
bound on the spreading, the co-moving law a lower one. Disclosed: the
rear member flies against a reduced ambient (λw) with a larger drag
coefficient (Γ/λ) — that is what holds it on the homologous track, not an
independent drag law per member.

#### 19.3.2 The reconnected flux becomes a shared envelope (2026-12-13)

Merging two islands of the same circulation reconnects their facing,
antiparallel field: every unit of flux the sheet takes from the two facing
shells (E·dt per unit length — the SAME amount from each side) is a field
line that now goes round BOTH. `merge_envelope` (default OFF; on by default
inside the page's "+ merging", the "shared envelope" checkbox is the A/B)
keeps that flux in the model instead of letting it leave:

- **How much.** ψ(t) = ψ̃·B_axis,lead(d)·σ_lead(d), with
  ψ̃ = Σ E·dt / (B_axis·σ) accumulated hourly with the erosion — the
  reconnected flux per unit length at the apex, carried by the expansion
  by the SAME law as the leader's own poloidal flux (B·σ ∝ d^(n_σ − n_B)).
  Gated: over a window with no reconnection ψ/(B_axis·σ) is constant to
  1e-5; holding ψ fixed instead (the negative control) fails.
- **Where.** A sleeve δ thick round the HULL of the two free cross-sections
  — a tapered capsule between the two axes, both taken in the LEADER's
  frame (the follower's frame is not used; merged ropes fly close to
  co-directional) — tapered toward the legs like the ropes (δ·sin²(ψ/2)).
  A point inside either rope is the rope's (the envelope adds field only
  where no rope is, and is not counted as a rope in the containment code).
- **How strong.** Pressure balance with what it wraps: B_env = the mean |B|
  at the two OUTER poles (leader front, follower rear), so δ = ψ/B_env,
  capped at the larger tube radius (B rising so B·δ = ψ still). The field
  runs along the hull, B = H_lead·B_env·(t̂ × n̂): it circulates in the
  leader's poloidal sense.

Gates (cargo, each with a negative control): flux per unit length across
the sleeve = ψ to 2e-3 outside BOTH outer poles (Lundquist and Gold–Hoyle;
a doubled field fails); the sleeve is parallel to each rope's own poloidal
field at its OUTER pole and antiparallel to the facing poles (cos > 0.999;
a flipped sense fails); envelope off, or nothing reconnected, is the
series bit for bit; inside a rope every L1 sample is unchanged.

| at L1, M = 0.05, contact on | min Bz | envelope at L1 | envelope's own min Bz | δ / σ_max at arrival |
|---|---|---|---|---|
| `merge-pair`, stretched, no envelope | −10.0 nT | — | — | — |
| `merge-pair`, stretched + envelope | −12.5 nT | 1.8 h | −12.5 | 7 % (B_env 24.5 nT) |
| `merge-pair`, co-moving + envelope | −20.8 nT (rope interior) | 5.0 h | −13.6 | 18 % (22.1 nT) |
| five-rope cascade, stretched + envelope | −23.8 nT (unchanged) | 1.0 h | −17.6 | 0.2–0.5 % |

THE FINDING: the envelope is thin (a few % of a rope radius on the
stretched pair) but it is not weak — it carries the outer-edge field, so it
adds a southward layer in front of and behind the merged body: on the
stretched pair that layer is the deepest Bz at L1 (−10.0 → −12.5 nT). On the
cascade the interfaces reconnect so little under the stretch that the
sleeves are sub-percent and change no extreme.

**Not modelled, stated:** the envelope carries only the reconnecting
(antiparallel) component; the guide field the two sides share is not
added to it. In a cascade each merged pair gets its own sleeve round its two
ropes (the true topology of three or more islands merging is not built);
sleeves can lie in the gaps a stretching body opens. The envelope's field
is uniform across the sleeve and its own pressure is not fed back on the
ropes.

**Drawn in the 3-D view too (2026-12-13).** `js/flux-rope/view.js`
`envSdf` is a GLSL transcription of `body_circle` + `envelope_field`: both
FREE circles taken in the leader's frame at the sample's own ψ, the capsule
radius interpolated along the segment, the shell δ_flat·taper thick, the
sleeve's field B·(t̂ × n̂) in the leader's hand for its Bz tint. It is fed
only kernel numbers per follower (`fr_rope_leader`, `fr_envelope_at` 1 and
2, the ropes' apex d and σ̂). A rope surface closer along the ray wins (the
kernel's sleeve is where no rope is); the ray marches through a sleeve
without re-hitting it. Display choices, not physics: the violet colour
(the 2D cut's), a grazing-angle rim from the shell's gradient, and faint
rings at fixed ψ — the sleeve's field runs round the pair, so its field
lines are those rings. A sub-pixel sleeve is still drawn as a surface (the
march's hit tolerance), so the picture shows WHERE it is, not its true
thickness — the cut gives that. Gate: `envelopeSdf`, the GLSL's line-for-line
JS twin, agrees with the kernel's `fieldAt().envelope` at every one of 1428
random points outside the ropes round `merge-pair` (control: the two radii
swapped, 1160), the GLSL is held to the twin by source text, and the stage
gains ~9 800 violet pixels with the envelope on (0 between two frames with
it off).

#### 19.3.3 Three or more merged ropes are one structure (2026-12-13)

§19.3.2 gives every merged PAIR its own sleeve. In a pile-up of three or
more the pairs share members, so the sleeves of neighbouring interfaces sit
round overlapping hulls — two sleeves where there is one body. With
`merge_body` (default OFF; needs `merge_envelope`; on by default inside the
page's merging mode, checkbox `#fr-recon-body` is the A/B) the ropes LINKED
by reconnected interfaces (a pair whose ψ > 0 at that hour) form one
structure, and a structure of ≥ 3 carries ONE sleeve:

- **Flux.** ψ_net = Σ_pairs ψ_pair · H_lead(pair) · H_front — the signed sum of
  every interface's reconnected flux, each in its own leader's poloidal
  sense, read in the FRONT member's sense. A pair sleeve circulates with its
  leader's handedness, so in a train whose chirality ALTERNATES the
  neighbouring sleeves wind opposite ways and CANCEL — stated assumption:
  opposite-sense sleeve flux that meets round one body reconnects with
  itself at once (an upper bound on how fast the structure becomes one).
- **Field.** B_env = mean |B| at the front member's front pole and the
  rear-most member's rear pole (the pair rule, at the body's two outer
  poles); δ = |ψ_net|/B_env, capped at the largest member radius with B raised
  so B·δ = |ψ_net|.
- **Geometry.** The members, ordered by apex distance, all in the FRONT
  member's frame; the hull is the union of the tapered capsules between
  neighbours; the sleeve wraps the NEAREST capsule, circulating as
  sign(ψ_net)·H_front·(t̂ × n̂). Inside any capsule is inside the hull.
- **Storage.** On the REAR-MOST member (`dyns[tail].body`: front = signed
  ψ_net, rear = B_env), hourly like every §19.3 track; each pair's own ψ is
  kept as its `link` (membership), and the pair sleeves of a ≥ 3 body are
  zeroed at those hours (absorbed). When a member joins, the pair sleeve and
  the body sleeve hand over within one hourly step (linear in time) —
  stated.

A body of TWO is the pair sleeve bit for bit (cargo
`a_two_rope_body_is_the_pair_sleeve_bit_for_bit`, and the committed binary's
L1 series on `merge-pair`); off, the new tracks are never written. Cargo
gates on a three-rope pile-up: ψ_net equals the signed sum of the pair
tracks; the flux across the one sleeve outside the front member's front
pole AND outside the rear member's rear pole is |ψ_net| (± 0.3 %), no point
sits in two sleeves, and with one structure off the front pole carries its
own pair's ψ instead (the control); sleeves winding the same way add and
opposite ways subtract, and the field's sense is sign(ψ_net) × the front
rope's.

**Measured on `cascade-5`** (chirality + − + − +, M = 0.05): all five ropes
are one structure from +30 h. The pair sleeves wind alternately, so the one
sleeve carries only the NET — 2.9 % of the four interfaces' summed
reconnected flux at 1.1 AU on the stretching body, and its sign flips
during the transit as the interfaces reconnect at different rates (+ at
48 h, − by 72 h); on the co-moving body (stretch off) it keeps the + sense
and 16 % at +48 h falling to 6 % by +96 h. The
sleeve stays thin (≤ 0.002 AU) and changes nothing at L1 (minimum Bz
−23.8 nT either way). A train of same-handed ropes would add instead — the
cascade is the cancelling case by construction.

The 3-D view draws the chain: `envSdf` walks rear → front through a
per-rope `u_envNext` (the next member toward the front), every circle in
the front member's frame, and its JS twin `envelopeChainSdf` agrees with the
kernel's `fieldAt().envelope` at all 12 863 sampled points round the co-moving
cascade at +96 h (control: the front pair's capsule alone catches 60 of the
103 sleeve points). The 2-D cut through a body shows every member, in the
front member's frame, with one hull (the convex hull of the cut circles —
at the apex they lie nearly on one line, so it is the capsule chain).

Not modelled, stated: the cancelled flux does not heat or move anything;
a body that SPLITS (an interface's ψ returning to 0) is not possible here
(ψ only grows); the sleeve's own pressure still does not push back.

#### 19.3.4 The sleeve's field lies along its own surface; the train in 3-D (2026-12-13)

**A correction found by tracing.** The shared envelope's field is
H·B·(t̂ × n̂), circulating round the hull, with n̂ the direction from the
nearest point of the capsule's axis segment. Where the two (or more) member
circles have DIFFERENT radii the capsule between them is a CONE, and its
surface is tilted from that direction by atan(Δr/L) — so on the cone the
field crossed its own sleeve, and every field line traced through it left
the sleeve after part of a turn (0 of 6 closed in the cargo gate; on
merge-pair, Δr/L ≈ 0.25, 14°). `sleeve_normal` (rope.rs) now uses the
cone's outward normal, n̂ = (ô − (Δr/L) ŝ)/|…| for 0 < tt < 1 (ô the
direction from the segment, ŝ along it from the rear circle to the front);
the spherical end caps are unchanged. Both the pair sleeve and the
one-structure sleeve use it, and view.js's shader shading mirrors it. Gate:
`sleeve_field_lines_stay_in_the_sleeve_and_close` (cargo — every traced
sleeve line closes inside its sleeve, pair and body; with the old direction
0 of 6 close) and `tests/flux-rope-train-3d.mjs` §4 (15 of 15 rings close on
merge-pair, never leave the sleeve, and each winds once round BOTH ropes).
Flux and |B| are unchanged; the flux per unit length across the sleeve is
measured at the outer poles, where the cap applies, and is unchanged; no
pinned L1 number moved (merge-pair −12.55 / −20.83 nT, cascade −23.76 /
−42.50 nT, stretching / co-moving). Across the cone the sleeve's thickness
measured along its normal is δ·cos α, so the flux there is under-carried by
1 − cos α (3 % at 14°) — stated, not corrected.

**The train in 3-D** (flux-rope.html, "The ropes in 3-D") draws only the
kernel, through two read-only probes added for it: `fr_rope_field_at`
(rope i ALONE — its live squeeze, peel and contact press, no other rope, no
envelope; Σ over ropes ≡ `fr_field_at`, gated at 6000 points to 7e-8) and
`fr_rope_frame` (the frame rope i flies in, §21 deflection included; ≡
`ropeFrame` with deflection off). `js/flux-rope/train-3d-model.js` (PURE):

* **Shells** are where `fr_rope_field_at` stops saying "inside", found by
  marching out from the axis in 24 directions at 37 stations and bisecting —
  so a pressed or peeled boundary is drawn where the model has it (merge-pair
  +60 h: rope 1 down to 85 %, rope 2 to 90 % of the free radius). Gated: every
  vertex has 0.995× inside and 1.005× outside; a lone undistorted rope's shell
  is the free tube to 8e-7; control: the free tube is outside the rope at 418
  pressed vertices.
* **Field lines** are midpoint-RK2 streamlines of each rope's own field,
  ending on the last point inside. A Gold–Hoyle rope's lines wind τ turns per
  full axis at every radius (uniform twist: median within 2 %; two outer lines
  that leave early through the tapering wall read 7 % low); control: a
  Lundquist rope's lines do not — 15.6 (inner) and 21.2 (outer) turns for the
  same rope, set by its radius (α = j₀₁/σ), not by τ. **The τ slider does not
  change a Lundquist rope's field** — measured here, stated on the page.
* **Envelope lines** are streamlines of the train's field kept while in a
  sleeve: closed rings round every member. A sleeve thinner than 0.3 % of the
  lead rope's radius is NOT traced (a quarter-thickness step is ~10⁵ steps per
  ring and it is far below a pixel) and is listed with its thickness instead —
  the cancelled cascade-5 body is 981 km (0.004 %) at +56 h.
* The kink overlay is view.js's construction in 3-D (display only).

Heliocentric → three.js is (x, y, z) → (x, z, −y), a rotation (det +1, gated),
so handedness is drawn as it is.

**Both pages mount the ONE panel** (`js/flux-rope/train-3d-panel.js`): the
sandbox (flux-rope.html, with the kink overlay and the envelope switch) and the
Compounding Watch (flux-rope-live.html, the live or DEMO train, kink overlay and
envelope switch hidden — that page flies §16 as fitted, with no merging, so no
envelope can form and the caption says so). The page hands the panel getters
(kernel, ropes, cursor), not copies, and calls `markDirty()` whenever it
changes the train (the live page on every `recompute()`); a build in progress
read the old train and is discarded. Gannon DEMO at +40 h: rope 1 winds 4.0
turns (τ 4), rope 2 −4.9 (τ 5).

**Renderer cost and the two tiers (2026-12-14).** The view is rebuilt from the
model only when the train or the hour changes; a colour or cut switch reuses the
tessellated tubes (cached by their point arrays) and the shells (cached by their
positions, only the colour attribute swapped), and anything the current call did
not use is disposed. MEASURED on SwiftShader (the live train, 2 ropes, 18 lines):
a colour switch went from 42 ms of re-tessellation to 0.4 ms, 30 draw calls,
82 k triangles. The renderer picks a TIER from `WEBGL_debug_renderer_info`: a
software rasteriser (SwiftShader / llvmpipe / softpipe) draws 6-sided tubes with
one segment per traced point and pixel ratio ≤ 1.5; a GPU draws 10-sided tubes
at two segments per point (≤ 1600), pixel ratio ≤ 2 and a damped camera
(286 k triangles — the same lines, finer; gated). `?t3dtier=software|gpu` forces
one. The GPU look itself has NOT been checked on real hardware.

**Run on real data (2026-12-14).** DONKI's live catalogue (via the moved CCMC
host) put two Earth-relevant CMEs in flight (12-10 12:32Z at 460 km/s,
12-11 21:01Z at 639 km/s). At +86.9 h the panel draws rope 1 squeezed to 38 %
of its free radius by its follower and winding 4.6–5.6 turns against τ 4 — a
squeezed rope's lines no longer wind the free value — while rope 2 winds 4.0.

## 20. Evolving wake (v1.6 — releasing the frozen-at-launch approximation)

§16 froze a follower's ambient at its launch (`w_eff = v_i(t_launch,j)`)
so the closed form survived. With §19.0 segments the honest
time-dependence is affordable:

- **Refresh schedule.** While a follower rides a wake, its ambient
  re-freezes every `wake_refresh_h` hours (default 6; 0 = off, the
  frozen-at-launch legacy — bit-identical): at refresh time `t_k`, a new
  segment starts with `w_eff = max(w_j, v_i(t_k))` from the leader's
  live (segmented) speed. Piecewise-constant, monotone-decaying wake —
  the leader keeps decelerating, so late-transit followers feel less
  entrainment than the launch freeze pretended.
- **Overtake.** If the follower's nose passes the leader's apex
  (`d_j + σ̂_j > d_i`, checked at refresh times), the follower re-enters
  FRESH wind: `(w_j, Γ_j)` raw from that segment on. (After a §19
  contact the follower is co-moving instead — contact handling wins.)

`wake_refresh_h` lives on the train config, shared across members, no
new RNG. Kernel pins: refresh monotonicity (each refresh can only lower
w_eff toward w_j), overtake restores raw drag, 0 = bit-identical.

## 21. Deflection (v1.6 — trajectory in direction space)

The engine has never moved a launch direction, yet direction error is
the dominant P(hit) error source and both deflection mechanisms are
well-documented. Two EMPIRICAL launch-time corrections, both default 0
(bit-identical off), both applied to the effective frame the train
layer hands the geometry (raw entries untouched):

- **Pair wake attraction** (`defl_pair ∈ [0, 1]`): a follower's launch
  direction rotates toward its §16 leader's by the fraction `defl_pair`
  of their angular separation (great-circle slerp of ê_dir, capped at
  20°). Physics: the leader evacuates a low-density channel the
  follower refracts into.
- **East–west drag drift** (`defl_ew_deg`, degrees): longitude shift
  `Δφ = defl_ew_deg · clamp((v₀ − w)/w, −1, 1)` — slow CMEs (v₀ < w)
  deflect east (negative), fast CMEs west, the Parker-spiral blocking
  asymmetry (Wang et al. 2004 lineage).

Members apply the same corrections to their OWN sampled directions
(engine-level config, no RNG). The knobs stay 0 until the daily
validation ledger's Brier/reliability scores on P(hit) justify fitted
values — deflection is exactly the mechanism single-event hindcasts
cannot constrain but a per-flare ledger can.

## 22. Instability growth (v1.7 — a diagnostic layer, measured before it was coupled)

Source: Capellas Coderque, Balmaceda & Nieves-Chinchilla (Sol. Phys.
2026, doi:10.1007/s11207-026-02778-z) generalise the kink growth-rate
analysis of Florido-Llinas, Nieves-Chinchilla & Linton (Sol. Phys. 295,
118, 2020; method of Linton, Longcope & Fisher 1996) to instabilities of
ANY azimuthal order on the circular-cylindrical model. The 2026 paper was
NOT readable from the build machine (Springer is egress-blocked; no
arXiv preprint) — its findings are quoted from search results and carry
`verified: 'search'` (`PAPER_FINDINGS` in js/flux-rope-instability.js).
The 2020 paper was read in full and is the equation oracle.

**Solver** (`js/flux-rope-instability.js`, PURE). Straight cylinder of
radius R, B = Bθ(r)θ̂ + Bz(r)ẑ, uniform density, INCOMPRESSIBLE
displacement ξ ∝ exp(i(mθ + kz) + γt), FREE boundary, field-free plasma
of the same density outside. With λ = ργ² (μ0 = 1), F = kBz + mBθ/r,
D = λ + F², M = m² + k²r²:

```
(f ξ')' = g ξ,   f = r³D/M
g = rD[1 + (k²r² − m²)/M²] − k²r²(|B|²)'/M
    − 2k²r[Bθ²(m² − k²r²) + 2kmrBθBz]/M² − 4k²rBθ²F²/(MD)
𝔇(λ) = R D ξ'(R) + [λ + k²|B(R)|² + λ M K_m(κ)/(κ(−K_m'(κ)))] ξ(R),  κ = |k|R
```

derived symbolically (linearised incompressible momentum; ξθ, ξz and the
total-pressure perturbation eliminated) and EXACT to the 2020 paper's
eqs. 10–11 at m = 1 (gate: |Δ| < 1e-12). Growth γ = √λ̃ · v_A0/R. Roots
are bracketed on a log λ scan and found by Brent; the k search is DENSE
beside the boundary resonance k_R = −mBθ(R)/(RBz(R)) plus a coarse sweep
— the unstable bands are narrow (Δk̃ ≈ 0.05 for Lundquist).

**Measured (pinned in `tests/flux-rope-instability.mjs`).**
- Lundquist in a rigid wall: threshold α ∈ (3.165, 3.19) — Voslamber &
  Callebaut's 3.176. Free boundary: α ∈ (3.165, 3.21) (2020 paper: 3.2,
  by extrapolation). NEGATIVE CONTROL: a 0.25-step uniform k grid steps over
  the band and calls α = 3.19 stable — which is how the first build of
  this solver got 3.22.
- The kernel's Lundquist rope (ασ = 2.405) is always kink-stable.
- Gold–Hoyle (the kernel default): growth rises steeply but continuously
  with q = TR — λ̃ = 2e-5 at q 0.6, 5.9e-4 at 1.0, 1.6e-3 at 1.2, 1.3e-2
  at 2.0. The 2020 paper's q_crit = 1.2 (an exponential fit to λ̃ ∈
  1e-10…1e-8, extrapolated to zero) is NOT a zero of growth here: a band
  at k̃ ≈ −(0.75…1)q is unstable below it. Recorded as a disagreement,
  not tuned. An INFINITE twisted cylinder is unstable at any twist
  (Kruskal–Shafranov read for L → ∞), so the physical cut is length: only
  |k̃| ≥ 2πR/L fits in the rope (L = πd ⇒ |k̃| ≥ q/τ), and a rope of ≤ 1
  turn cannot host the kink (Φ ≤ 2π, recovered).
- Force-free ropes: m = 1 is the fastest mode (GH q 2, Lundquist α 3.6).
  Non-force-free CC[1,1] τ 2, C̃ 0.6: λ̃ = 5.4e-3 / 9.5e-3 / 1.3e-2 for
  m = 1 / 2 / 3 — the 2026 paper's "Lorentz forces let elliptical and
  higher modes outgrow the kink", reproduced qualitatively.

**Rope layer** (`js/flux-rope-stability.js`, PURE). Along the kernel's
OWN §4–§5 laws (DBM d(t), σ(d), B(d)): q(d) = 2τσ(d)/d — growing as
d^(n_σ−1), so a rope is MORE kink-prone at 1 AU than at 21.5 R☉ —
growth from the baked table `GH_KINK_GROWTH[1/τ][q]`
(`scripts/bake-flux-rope-instability.mjs`, `--check`; q > 4 is HELD, so
past it N is a lower bound), γ = growth · v_A/σ with v_A from the rope density
n = 8 cm⁻³ (d/AU)^−2.4 (`DENSITY`, FROM MEMORY, `verified: false`), and
the e-fold count N(t) = ∫γ dt. A ~1 % seed perturbation reaches order
unity at N = ln 100 = 4.6 (`EFOLD_NONLINEAR`).

**The finding that decided the coupling.** No fitted preset (16 ropes)
reaches 4.6 e-folds before 1 AU: N = 0.09–1.07 (St. Patrick v1, τ 7,
q₁AU 2.03, is the most twisted: N 1.07, growth time ~190 h at 1 AU
against a 60 h transit). Kink growth is slow in the heliosphere because
v_A/σ is small; a rope launched at 21.5 R☉ arrives as the coherent tube
the kernel assumes, with its twist and orientation intact. A kernel
"twist relaxation" knob would therefore be inert on every event we can
score, so it was NOT built. What it takes to cross the line (measured): τ 15,
σ 0.2 AU and a slow launch still stop at 3.1 e-folds with B₁AU 30 nT and
reach 6.2 with 60 nT (N ∝ B exactly — v_A ∝ B). What ships instead:

- the kernel's per-member record gained `twist_turns` and `b_1au_nt`
  (`MEMBER_STRIDE` 7 → 9, APPENDED — every stride-reading consumer is
  unchanged);
- the shared provider (`js/flux-rope-forecast.js`) returns `stability`
  — per rope, the (assimilation-weighted) e-fold median / p95, q at
  1 AU and the fraction of members past the nonlinear line. It is a
  DIAGNOSTIC: it never feeds back into the fan. A member or fit that
  crosses 4.6 is a rope whose sampled twist the kernel cannot honestly
  carry to Earth unchanged (twist → writhe → axis rotation), and the
  forecast says so instead of silently flying it.

**Measured on the scored population (2026-12-11).** The 30 forecasts the
daily loop LOCKED in Aug–Sep 2026 (`tests/fixtures/flux-rope-ledger-2026-09.json`,
production data) were re-seeded from their frozen DONKI kinematics through
the live preset (`donkiToPreset`: twist 4 ± 1.5 turns, B₁AU 20 nT × e^±0.4)
and run through the REAL kernel ensemble: the worst 95th-percentile member
reaches 2.09 e-folds and at most 1 % of any lock's members cross 4.6.
Dropping or relaxing those members cannot move a scored forecast; the
ledger's arrival errors (mostly 8–50 h EARLY) are kinematic. Gated in
`tests/flux-rope-instability.mjs` §9 — a failure there means this section's
decision must be revisited, not the bound loosened. The live page
(`flux-rope-live.html`, "Kink stability") computes members' e-folds ONCE
per ensemble (`ensembleEfolds`) and re-weights them on every particle-filter
update (`summarizeStability`).

**What the kink looks like, and how far a rope is from it (2026-12-13).**
The layer now draws its own numbers (`js/flux-rope/kink-view.js`, a renderer):
- `eigenmode(profile, m, k, λ)` (js/flux-rope-instability.js) records the
  SAME Euler–Lagrange integration (`integrate`'s additive `record` — bit-
  identical when unused, gated with `Object.is`) at rtol 1e-11 and resamples
  ξ(r) by cubic Hermite with the ODE's own slope. Gated against an
  independent fixed-step RK4 (2e-9), against its own free boundary (𝔇 ≈
  1e-12 at the eigenvalue; 0.22 at 1.3 λ — the NEGATIVE CONTROL), nodeless
  for the fastest m = 1, ξ(0) → 0 for m = 2.
- The bake now also writes `GH_KINK_K` — the fastest k̃ per cell — and
  `kinkShape(q, τ)` solves the eigenvalue at the rope's OWN q at that k̃, so
  the drawn ξ(r) is an exact eigenfunction, not a grid node's (~15 ms).
- MEASURED: the Gold–Hoyle free-boundary kink is INTERNAL — ξ(R)/ξ(0) is
  2 % at q 0.9 and 5 % at q 5. To first order each flux surface shifts by
  ε ξ(r): the axis winds into a helix of wavelength 2πR/|k̃| (8.3 R at
  q 0.9, 2.9 R at q 5.5) while the boundary the kernel and the shader use
  barely moves. That is why the 3-D stage draws only the KINKED AXIS
  (`view.setKink`, the kernel's sin²(ψ/2) taper pins it at the feet; |k̃|τ/q
  ≥ 1 helix turns along the rope by the finite-length cut) and never warps
  the raymarched tube.
- `kinkAmplitude(N)` = 1 % × e^N — the same seed as the 4.6 line
  (`SEED_FRACTION`, one number for both) — held at the radius past the line.
  Every fitted rope's true amplitude is ≤ 3 % of R, so the pages offer an
  "exaggerated" scale whose multiplier is printed; "true size" is gated to
  draw exactly the kernel's amplitude (pixel spread < ⅓ of the exaggerated
  one — the browser control).
- `kinkMargin(rope)`: e-folds are EXACTLY ∝ B, so the field that reaches the
  line is B·4.6/N (gated as an identity); the twist that reaches it is a
  bisection, null when even 40 turns does not (q held at 4 — a lower
  bound). MEASURED: St. Patrick v1 needs B₁AU ≈ 154 nT (×4.3) and no twist
  alone gets there; the default sandbox rope ~390 nT. The kink needs a field
  no observed ICME carries, which restates the coupling decision above.
- The stability MAP (both pages) is the baked growth over (q, 1/τ) with each
  rope's transit path q₀ → q₁ and its members at 1 AU — ≤ 3 ropes in colour.

**The m = 2 and m = 3 modes, and the rope inside a train (2026-12-13).**
- The bake writes `GH_MODE2_*` / `GH_MODE3_*` (growth and k̃, same grid,
  same finite-length cut, one worker thread per mode); `modeGrowth(m, q, τ)`
  / `modeK` / `modeShape` are `kinkGrowth` / `kinkK` / `kinkShape` for any m
  (m = 1 IS the old function, gated with `Object.is`). `assessRope` carries
  every mode's e-folds (`modes`, `dominant`; `efolds` stays the kink's,
  unchanged), the ensemble summary carries per-mode quantiles, and the
  verdict and `kinkMargin` read the FASTEST mode.
- MEASURED: the length cut NEVER binds m = 2, 3 — their fastest |k̃| exceeds
  q (≈ 1.8–2.8 q), so every 1/τ row of their tables is the same. In a
  force-free rope the kink outgrows m = 2 by ×1.3–3.2 at τ = 4; m = 2 wins
  only where the cut removes the kink's long wavelength (1/τ = 0.9, q ≥ 1.4),
  which needs σ/d ≳ 0.6 — fatter than any CME. The verdict names the mode
  when it happens (gated on a deliberately fat one-turn rope).
- MEASURED: m = 2, 3 are INTERNAL too. ξ is zero on the axis, peaks on one
  flux surface (r ≈ 0.44 R at q 0.6, 0.17 R at q 3.8, moving inward with
  twist) and the edge moves < 1 % of the peak. The pictures therefore show
  that inner surface (shaded amber in the tube, rings at r_peak·σ on the
  stage) inside a boundary that barely moves — never a warped boundary.
- At high twist these modes are so localised that 𝔇(λ) is a near-STEP: λ is
  pinned to ~1e-6 (the tables stand) but the outward shot at that λ still
  carries the edge-growing solution (𝔇 −6.4, ξ(R) 0.08 for m = 3 at q 3.2
  — the gate's NEGATIVE CONTROL). `eigenmode` then shoots from BOTH ends
  (inward RK4 from the free-boundary condition, joined in value at the
  peak); the halves meet in slope to ~1e-9 (gated). Well-conditioned modes
  (every kink) stay one-sided, bit-for-bit as before.
- `assessTrainRope(rope, trainProbe(kernel, i))` walks the SAME e-fold
  integral along the kernel's own per-rope probes (apex, σ, §16 rear_c), so a
  follower in its leader's wake and any v1.6 train physics come for free.
  The §16 squeeze enters as a UNIFORM squeeze at its azimuthal mean
  f̄ = 1 − rear_c/2 (radius σf̄, field B/f̄, density n/f̄² ⇒ v_A unchanged,
  q·f̄) — a stated approximation of a one-sided squeeze; the static §15
  front lobe is a fitted profile shape and is left out, as `assessRope`
  leaves it out (gated). With interaction off the walk IS `assessRope`
  (2e-16). MEASURED on Gannon (interaction on): the follower arrives 9.5 h
  sooner through the wake and grows LESS (0.53 → 0.47 e-folds); the leader's
  rear is squeezed to field ×1.44 late in transit, which thins it, lowers q
  and moves its count by −0.004 — removing rear_c (the control) restores the
  solo count exactly. Flying together makes neither rope kink.
- Pages: the simulator's panel has a mode selector (tube, cross-section,
  growth track, map and stage overlay follow it), a train table (in train vs
  alone, the squeeze, the transit change; rows select the rope), the mode
  spectrum (`drawModeSpectrum`: three small multiples on one e-fold scale,
  bar = in the train, tick = alone) and every rope's track on one clock;
  the Compounding Watch adds the spectrum and the per-mode lines.

**The modes in detail (2026-12-13).** Three panels under the kink picture
show why each mode grows as it does, every number solved, none baked:
(1) the DISPERSION √λ̃(k̃) of m = 1, 2, 3 at the rope's twist now
(`dispersionCurve`: an eigenvalue per k̃ on the solver's own clustered grid,
then 16 golden-section steps round the fastest wave that fits — the grid
alone misses the m = 3 peak by 10 %, the gate's control), with the waves
longer than the rope (|k̃| < q/τ) shaded; (2) each mode's eigenfunction
ξ(r) and where it lives (`modeProfiles`: peak radius, edge and axis shares);
(3) every rope's e-folds of each mode over the train's clock, in the train
(solid) against alone (dashed). Solved in a module Worker
(`js/flux-rope/dispersion-worker.js`, ~1.5 s for the three modes; the same
functions in time slices without one, `?dispworker=0`). MEASURED: at the
table's nodes the fastest wave that fits IS the baked growth to 1e-3 — except
right AT the length cut (q 1, 1/τ 0.9, m = 1), where the refined curve finds
5.7 % more than the bake's grid stepped onto (pinned; the e-folds there read
slightly low). Each band sits below |k̃| = m·q — 0.84–0.96 of it at q 1,
0.6–0.95 at q 2 — so higher m means shorter waves and slower growth.

**Not modelled, stated.** The rope is straight, uniformly twisted and
isolated (no ambient field or flow shear); growth is linear and
quasi-static; the corona below 21.5 R☉ — where eruption-time kinking
actually happens — is outside the kernel; a kinked rope's rotation
(sense set by chirality, Green et al. 2007 — unverified here) is not
applied. Lundquist ropes are skipped (always stable at ασ = 2.405).

## 23. Axis angular half-width (v1.8 — the rope's legs leave the Sun at ±α)

The §3 axis is a circle through the Sun centre and the apex. In polar form
that is `r(θ) = d·cosθ`, `|θ| ≤ 90°`: the rope's legs leave the Sun
PERPENDICULAR to its launch direction, whatever the CME's width, and the
axis sweeps over every direction within 90° once `d` is large enough. So an
observer far on the flank is always crossed eventually (through a thin,
tapered leg), and a narrow CME is drawn — and flown — as wide as a halo.

**Model.** One parameter per rope, `axis_half_deg = α ∈ [10°, 90°]`
(90 = the §3 circle, the default, evaluated by the original closed form —
bit-identical). With `k = 90°/α`:

```
r(θ) = d·cos(kθ),  |θ| ≤ α            (legs along the rays θ = ±α, apex at d·ê_dir)
ψ ↦ θ = (π − ψ)/2k,  r = d·sin(ψ/2)   (the §3 parameter: ψ = 0 Sun, π apex)
A(ψ) = d·sin(ψ/2)·[cosθ·ê_dir + sinθ·ê_p]
```

At `k = 1` this IS §3's `A(ψ)`. The taper `σ(ψ) = σ_apex·sin²(ψ/2)`, the
apex tangent `−ê_p`, the §4 profiles, §5 kinematics and the §15/§16/§18
boundary distortion are unchanged; every one of them reads the axis through
ONE function (`rope.rs axis_point`: ψ, distance s, nearest axis point,
tangent).

**Nearest point.** The circle has a closed form. A §23 axis does not: two
starts (the axis point at the field point's polar angle; the one at its
heliocentric distance, on its side) are each refined by five safeguarded
Newton steps on `(P − A)·A′ = 0` (full second derivative where it is safely
positive, the Gauss–Newton `|A′|²` otherwise) and the nearer is kept.
Against a 40 000-point scan of the curve the error is < 2·10⁻⁵ d (cargo
gate; the unrefined polar-angle guess is the negative control).

**What follows from the shape.**
- Axis length `L = π·d·ℓ(α)`, `ℓ = (2/π)·E(1 − 1/k²)` (complete elliptic
  integral, by the arithmetic–geometric mean; gated against quadrature):
  ℓ = 0.709 at 30°, 0.749 at 40°, 0.842 at 60°. Total turns are conserved,
  so the Gold–Hoyle twist per length is `T = 2τ/(d·ℓ)` — a narrower rope is
  more tightly wound (the §22 layer reads the same factor).
- Nose radius of curvature `d/(1 + k²)` (d/2 for the circle) — the §17
  standoff's `√(σ_eff·R_c)`.
- The footprint: an observer 55° off the launch direction is crossed by the
  circle (71 half-hour steps, default rope) and never by a 30° rope; the
  nose crossing is the same for both (34 steps). Pinned on the committed
  binary (`tests/flux-rope-axis.mjs`).

**ABI.** `fr_set_axis_half(idx, α)` after `fr_set_rope`/`fr_push_rope` (the
20-argument rope call is unchanged), `fr_axis_half`, `fr_axis_at(idx, t, ψ,
which)` — the axis as it flies, for renderers — and
`fr_axis_length_factor`. Ensemble members inherit α; it is NOT sampled (the
§7 draw order is a determinism contract).

**Approximations, stated.** α is constant with distance (real CMEs are
deflected and over-expand low in the corona; the kernel starts at 21.5 R☉).
The legs meet at the Sun's CENTRE along rays ±α in the axis plane — the
real footpoints sit near the source region, a few degrees apart; inside
21.5 R☉ the shape is a drawing convention, not a model. The §19.3 merge
envelope (`body_circle`) and the eroded-flux integral still use the circle:
merging is a sandbox what-if and is not combined with §23. The GLSL view
mirrors the axis but refines ONE start by three Newton steps (display).

**Where it is on.** DEFAULT OFF. The fitted presets and the shared
provider (the scored `flux-rope-v1` ledger) keep the circle. The Solar Flux
Rope Simulator turns it on for live and predicted CMEs with
`α = clamp(DONKI half-angle, 20°, 80°)` (`axisHalfFromWidth` — a mapping
chosen, not fitted, `verified: false`), behind a switch back to the circle.
NOT SCORED: the page's P(hit) under §23 differs from the ledger's, and
which is right is a question for a shadow lock in the daily ledger — not
yet built.
