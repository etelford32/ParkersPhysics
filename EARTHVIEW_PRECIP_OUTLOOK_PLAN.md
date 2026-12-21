# EarthView precipitation outlook — 1 to 35 days, with its accuracy measured

*Written 2026-12-01..08. Status: **MEASURED; EarthView step E built; P1 slices 1–3 + P2 slices 1–2 built (2026-12-09).** The
numbers in §1 are real — GEFS forecasts scored against rain gauges — and reproduce
with `scripts/precip_skill_spike/` (§9). §7 #1–#4, #6, #7 are built; the first P1
slice (the baked calibration + the JS evaluator, §8) is built, slice 2 fitted it
on 20 years of reforecasts (§8 — it confirmed slice 1 and corrected item 4 below), and
slice 3 put it on a page: GEFS (mean + 5 members) in the Climalytix archive, baked gauge
normals, and the Rain outlook card on climalytix.html. P2 slice 1 put it on EarthView (the
verdict card's Rain odds + a rain lane on the time strip) and settled the weekly headline rule (§5);
P2 slice 2 put the WEEK odds on the globe: a dot at every one of the 11,659 gauges (the Rain odds layer).*

The ask: a precipitation forecast on EarthView reaching a month out, daily and
weekly dialled in as close to reality as we can get, and **a calculation of
exactly how accurate it could be**. This document answers the last part first,
because it decides what the product is allowed to say at each lead.

---

## 0. The answer in five lines

1. **Days 1–5 are a real forecast.** Calibrated "will it rain ≥ 1 mm at this
   gauge" beats the local normal by a Brier skill of **0.39 on day 1, 0.19 on
   day 5**; the rain/no-rain call is right **86 %** of the time on day 1 against
   **77 %** for always saying the usual.
2. **Days 6–10 are a fading forecast** (BSS 0.13 → 0.03). Worth showing, with
   the odds pulled toward normal — which calibration does on its own.
3. **Daily rain past day ~12 has NO measurable skill** (BSS ≤ 0.007, CI touching
   0 by day 28). We must not draw daily rain beyond day ~10–12 as a forecast.
4. **Weekly totals keep a little skill to week 4**: anomaly correlation
   **0.65 / 0.33 / 0.20 / 0.15** for weeks 1–4; tercile RPSS **0.25 / 0.06 /
   0.025 / 0.018**. Week 3–4 is "a tilt of the odds", strongest in the tropics.
   **CORRECTED by slice 2 (2026-12-07):** a fit with NO forecast in it scores RPSS
   **0.016** on 2025–26 at every week — the 2016–2024 normals have drifted — so
   the forecast's own margin is 0.24 / 0.05 / **0.009 / 0.003**. With normals from
   the same era (20 reforecast years, 4-fold) week 4 is **0.038 tropics, 0.033 SH,
   0.003 NH extratropics**: weeks 3–4 are a tropics-and-south signal only, and the
   normal must be kept current or its drift masquerades as skill.
5. **The ceiling** (the model's own predictability, §1.3) is **0.91 → 0.43**:
   day 1 r = 0.91, week 2 0.54, weeks 3–4 ≈ 0.44. We realise ~80 % of it on
   day 1 and only ~35–45 % of it in weeks 3–4 — that gap is what calibration,
   more models and more members can still win; the ceiling itself is physics.

---

## 1. What was measured

### 1.1 Set-up (the honest version)

| | |
|---|---|
| Forecast | **NOAA GEFS v12 ensemble mean**, 00Z, every 7 days, **92 inits 2025-01-01 → 2026-09-30**, every 6-h APCP bucket to 840 h (35 d), 0.5°, byte-ranged from the public `noaa-gefs-pds` bucket |
| Truth | **GHCN-Daily rain gauges** (QC-passed PRCP), public `noaa-ghcn-pds` bucket — real observations, not a model analysis |
| Gauges | **837**, ≥ 90 % complete 2025-01 → 2026-11 and ≥ 80 % complete 2016–2024, thinned to **one per 2° box** (the US network would otherwise be half the sample). 21 % tropics, 65 % NH extratropics, 14 % SH extratropics |
| Baseline | each gauge's **own 2016–2024 climatology** for that time of year (±15 d): wet-day frequency, mean, weekly-total terciles |
| Honesty rule | every fitted thing — the gauge's reporting-day offset (GHCN days end at local observation time, 06–07 local for many), the P(wet) logistic, the quantile map, the tercile model — is **fitted on one calendar year and scored on the other** (2-fold by year). No number below is scored on the data that fitted it |
| CIs | 95 % block bootstrap **over inits** (a whole forecast is one block) |

Gauge-point verification of a 0.5° (~50 km) model is the **harsh** test — a
gauge sees a thunderstorm the grid box averages away. That is the test that
matches the user's question ("as accurate as we can to reality"), and it is
why day-1 numbers sit below gridded-analysis scores in the literature.

### 1.2 Daily — "will it rain at my place on day N?" (calibrated)

| Lead | BSS P(≥1 mm) vs normal [95 %] | rain/no-rain right | normal's rate | ETS ≥1 mm | ETS ≥10 mm | anomaly r | MAE mm (fc / normal) |
|---|---|---|---|---|---|---|---|
| 1 | **0.387** [0.372, 0.401] | 85.8 % | 76.9 % | 0.43 | 0.34 | 0.72 | 1.82 / 3.05 |
| 2 | 0.326 [0.312, 0.341] | 84.4 % | 76.9 % | 0.39 | 0.30 | 0.67 | 2.03 / 3.09 |
| 3 | 0.279 [0.265, 0.291] | 83.0 % | 76.7 % | 0.35 | 0.27 | 0.63 | 2.17 / 3.09 |
| 4 | 0.243 | 81.9 % | 76.7 % | 0.32 | 0.26 | 0.59 | 2.34 / 3.17 |
| 5 | 0.186 [0.173, 0.203] | 80.3 % | 76.5 % | 0.28 | 0.22 | 0.52 | 2.57 / 3.18 |
| 6 | 0.134 | 79.4 % | 77.2 % | 0.23 | 0.18 | 0.47 | 2.54 / 3.06 |
| 7 | 0.092 [0.078, 0.105] | 78.7 % | 77.4 % | 0.20 | 0.16 | 0.41 | 2.62 / 3.05 |
| 8 | 0.072 | 78.0 % | 76.9 % | 0.18 | 0.14 | 0.37 | 2.72 / 3.05 |
| 10 | 0.027 [0.020, 0.035] | 77.1 % | 76.6 % | 0.13 | 0.12 | 0.25 | 3.00 / 3.10 |
| 12 | 0.016 | 76.8 % | 76.6 % | 0.13 | 0.12 | 0.21 | 3.21 / 3.18 |
| 14 | 0.007 [0.003, 0.012] | 77.6 % | 77.4 % | 0.11 | 0.11 | 0.17 | 3.01 / 3.06 |
| 21 | 0.003 [0.001, 0.006] | 77.5 % | 77.3 % | 0.10 | 0.10 | 0.14 | 3.08 / 3.06 |
| 28 | 0.002 [−0.000, 0.004] | 77.5 % | 77.4 % | 0.10 | 0.10 | 0.14 | 3.09 / 3.05 |

Read it this way: the **BSS** column is the product's honest headline (it
scores probabilities against the local normal). ETS ≈ 0.10 at long leads is
NOT skill — it is the gauge's seasonal wet/dry pattern being reproduced
(the same reason the "anomaly r" floor sits at ~0.14: forecast and gauge
share the season). The MAE crossover is ~day 11: past it a single amount is
worse than the normal. Days 34–35 rest on a small, region-biased subset
(only gauges whose reporting day ends before 00Z fit inside 840 h) — ignore.

### 1.3 Weekly totals — "wetter or drier than normal this week?"

| Week | anomaly r (log) [95 %] | RPSS terciles [95 %] | tercile hit | the ceiling r (perfect model, ∞ members) |
|---|---|---|---|---|
| 1 (d1–7) | **0.654** [0.636, 0.669] | **0.254** [0.238, 0.270] | 56.9 % | 0.83 |
| 2 (d8–14) | 0.334 [0.306, 0.359] | 0.063 [0.049, 0.074] | 45.8 % | 0.54 |
| 3 (d15–21) | 0.198 [0.179, 0.217] | 0.025 [0.018, 0.031] | 41.9 % | 0.44 |
| 4 (d22–28) | 0.146 [0.125, 0.166] | 0.018 [0.012, 0.024] | 41.3 % | 0.43 |

Tercile chance is 33.3 %. By region (anomaly r / RPSS):

| | week 1 | week 2 | week 3 | week 4 |
|---|---|---|---|---|
| Tropics | 0.62 / 0.20 | 0.35 / 0.076 | **0.26 / 0.058** | **0.18 / 0.048** |
| NH extratropics | 0.64 / 0.25 | 0.32 / 0.052 | 0.18 / 0.015 | 0.14 / 0.009 |
| SH extratropics | 0.73 / 0.35 | 0.38 / 0.107 | 0.22 / 0.051 | 0.14 / 0.039 |
| CONUS | 0.63 / 0.24 | 0.34 / 0.064 | 0.18 / 0.023 | 0.13 / 0.018 |

Weeks 3–4 are best in the tropics (MJO / ENSO teleconnection signal) and
weakest in the NH mid-latitudes — the literature's picture, measured here.

### 1.4 "Exactly how accurate it could be" — the ceiling

The ceiling is measured, not quoted. For 13 inits (one every 7 weeks, all
seasons) we pulled **11 GEFS members**; one member plays the truth and the
mean of the other 10 the forecast (perfect-model / potential predictability).
Splitting the variance into signal (the members agree) and noise (they
don't) gives the **infinite-ensemble limit** r∞ = √(S/(S+N)):

| Lead | r, real (vs gauges) | r, perfect model (10-member mean) | **r∞ ceiling** | signal/noise |
|---|---|---|---|---|
| day 1 | 0.72 | 0.90 | **0.91** | 5.0 |
| day 3 | 0.63 | 0.80 | 0.82 | 2.0 |
| day 5 | 0.52 | 0.68 | 0.71 | 1.0 |
| day 7 | 0.41 | 0.56 | 0.60 | 0.57 |
| day 10 | 0.25 | 0.38 | 0.45 | 0.25 |
| day 14 | 0.17 | 0.34 | 0.41 | 0.21 |
| day 21/28 | 0.14 | 0.28 | 0.36 | 0.15 |
| week 1 | 0.65 | 0.81 | **0.83** | 2.2 |
| week 2 | 0.33 | 0.48 | 0.54 | 0.41 |
| week 3 | 0.20 | 0.37 | 0.44 | 0.24 |
| week 4 | 0.15 | 0.36 | 0.43 | 0.23 |

Two honest caveats about the ceiling: (1) it is **GEFS's own world** — a
model can over- or under-state its predictability (the "signal-to-noise
paradox" runs both ways), so it is an estimate of the bound, not a law;
(2) the long-lead ceiling includes the shared seasonal cycle (both sides are
anomalies from the gauge normal, and a model's own normal differs from it),
which inflates r∞ at weeks 3–4 a little. Even so, the gap (real 0.15 vs
ceiling ~0.4 in week 4) says **weeks 3–4 are where post-processing and
multi-model averaging have the most to win**, and days 1–3 the least
(80 % of the ceiling already realised; the rest is gauge representativeness
— a point sees what a 50 km box cannot).

---

## 2. What EarthView has today, and why none of it can do this

| Piece | What it is | Why it can't carry a 35-day forecast |
|---|---|---|
| `weather_grid_cache` / `WeatherHistory` channel 8 | Open-Meteo (or MET Norway fallback) hourly precip on a **5° 72×36** grid | 5° is ~550 km — it cannot say anything about a place. Only **22 days** of genuine Open-Meteo frames exist (archive since 2026-11-09; before that every frame was the MET Norway fallback). Since the 11-08 pacing fix Open-Meteo wins ~2/3 of hourly runs |
| `js/precip-forecast.js` (climatology / anomaly-persistence / AR(3)) | Browser-side statistical forecasters on that grid | Statistical persistence of 5° rain fields has no skill past hours; they were built to beat persistence, not NWP |
| `js/precip-climatology.js`, `js/precip-bias-tracker.js` | Per-browser IndexedDB climatology + EWMA bias | A climatology learned in one visitor's browser over days is not a climatology. The real one (§1.1) needs years of gauges |
| `js/nasa-precip-extractor.js` | IMERG **inverted from GIBS display colours** (±20 % by its own header) | Fine as a picture; not a truth to calibrate against |
| `js/air-quality-feed.js` (verdict card) | Open-Meteo per-location, 8 days, `precipitation_probability` | The best piece today — but it's a single bootstrap model, uncalibrated, stops at day 8, and nothing scores it |

Keep all of them (the globe uses them; the AR forecasters are the
pipeline's own baselines). The outlook is a **new, separate product**, the
same way the CME eruption outlook is separate from the flux-rope forecast.

---

## 3. Architecture — reuse, don't fork

```
GitHub Actions (Climalytix ingest worker, scripts/climalytix_ingest/)
  ├─ GEFS 00Z: geavg + 30 members, APCP 6-h buckets f006..f840, 0.5°  (byte-range, ~17 MB/member)
  ├─ [phase 2] ECMWF open-data ENS 0.25°, tp to 360 h (ecmwf-forecasts bucket, reachable)
  └─ calibrate (§4) → R2 point tiles / 1° outlook tiles  (the Climalytix tile format, point-tile.js)
        ↓
/api/precip/outlook?lat&lon     (one route: daily d1–10 + weekly w1–4, every value with its skill tag)
        ↓
EarthView: verdict-card week strip + day view (days 1–10) · "Next 4 weeks" strip (weekly terciles)
           · globe layer "Rain outlook" (week-N tercile tilt map, 1°)
Climalytix: the same series as a ladder member (SiteSeries contract)
        ↓
cron: lock every issued outlook → score against GHCN daily → the ledger (§6)
```

- **One ingest**, the Climalytix one (`CLIMALYTIX_PLAN.md` §17): it already
  byte-ranges GFS from AWS on GitHub Actions and writes R2 point tiles with a
  Python↔JS byte-pinned format. GEFS is a second product on the same worker;
  the spike's `fetch_gefs.py` is the proof that it is ~3.5 s per member-run.
- **No Supabase growth** for fields (R2 only, the offload plan's rule). The
  ledger rows are small (per gauge-week), like `cme_outlook_issues`.
- **Members, not just the mean**: P(≥1 mm) and terciles need the spread.
  The spike calibrated off the mean alone; members are phase 1's first gain.

## 4. Calibration — the "dialled in" part

Everything is fitted on **GEFS v12 reforecasts** (public `noaa-gefs-retrospective`,
2000–2019, Days 1–10 and 10–35, verified reachable) against **GHCN gauges
2000–2019**, then checked out-of-sample on the live 2025–26 archive above.
Twenty years is what the spike's one-year-per-fold fits lack.

| Product | Method | Fitted where |
|---|---|---|
| Daily P(≥1 mm), P(≥10 mm), d1–10 | logistic regression on log1p(ens mean), member wet fraction, logit(local normal) — the spike's model plus spread | per lead day, per climate zone (Köppen or 10° band), seasonal window ±30 d |
| Daily amount (median + 10/90 %) | censored quantile mapping (wet-day amounts) | same |
| Weekly terciles w1–4 | logistic on the standardised log weekly anomaly (spike's model) **+ MJO phase/amplitude + Niño-3.4** as predictors | per week, per zone; MJO/ENSO terms only where they verify |
| Gridded (globe layer) | the same fits evaluated at 1° using a gauge-free normal (ERA5 or the reforecast's own climatology — the model-climate bias correction) | — |

Rules the gates will pin (each from the spike):
- Calibrated probabilities **shrink to the normal** by themselves as skill
  fades — never hand-truncate; a week-4 tilt of 38 / 33 / 29 is the honest output.
- Every fit is scored out-of-sample; a calibration that "improves" in-sample
  and not out-of-sample is rejected (the Boötes rule: judge on the held-out set).
- The gauge's reporting-day offset is FITTED, never assumed (the spike found
  eight different offsets in use: 250 gauges at +6 h, 122 at −24 h…).

Expected gains (to be measured, not promised): members + reforecast
calibration typically add 0.02–0.05 BSS at days 1–5; MJO/ENSO conditioning
lifts week 3–4 RPSS where those modes are active (tropics, ENSO winters);
an ECMWF+GEFS blend usually buys ~0.5–1 day of lead in week 1–2.

## 5. What EarthView shows (and the words it may use)

| Lead | Shown | Wording rule |
|---|---|---|
| Days 1–5 | daily chance of rain + expected amount + range, hourly in the day view (existing hourly Open-Meteo for d1–2 stays) | "forecast" |
| Days 6–10 | daily chance + amount range, visibly wider | "outlook" + the skill chip |
| Days 11–35 | **NO daily values.** Weekly totals only | — |
| Weeks 1–4 | wetter / near / drier odds vs this place's normal, and the normal itself in mm | "Odds tilt wetter" only when the top tercile ≥ 40 %; else "close to normal — no strong signal" |

Every value carries a **skill chip** read from the ledger (§6), seeded with
§1's numbers until the ledger has its own: e.g. *"Day 7 · right about rain
79 % of the time here (normal 77 %)"*; *"Week 3 · weak signal (tercile right
42 % vs 33 % by chance)"*. Never a probability without its track record.
The globe layer shows the week-N tercile map with the same rule (pale where
no tercile reaches 40 %).

**MEASURED 2026-12-07 (P1 slice 1, out of sample): the 40 % rule is too loose as
written.** Some tercile reaches 40 % in **79 / 72 / 71 / 78 %** of weeks 1–4, and in
week 4 that top tercile is right only **42 %** of the time (33 % by chance) — the
probabilities are calibrated, so a 40 % call is a 40 % call, but "Odds tilt …" on
three weeks in four reads as more signal than week 4 has. Before P2 draws the
strip: pick the threshold from the reliability of the TOP tercile per week
(out of sample), or show the three odds and drop the headline phrase past week 2.
`tiltOf` in `js/precip-outlook.js` holds the rule in one place.

**SETTLED 2026-12-08 (P2 slice 1), from the top tercile's own reliability, out of sample.**
The bake now stores, per week, how often the most likely tercile was the one observed at
each call strength (`top_tercile_reliability`, p ≥ 0.40 … 0.70) and the smallest threshold
at which it is right **≥ 50 %** of the time on **≥ 5 %** of weeks (`tilt_min`):

| Week | right at p ≥ 0.40 (share) | at ≥ 0.45 | at ≥ 0.50 | `tilt_min` |
|---|---|---|---|---|
| 1 | 62 % (79 %) | 66 % (67 %) | 69 % (56 %) | **0.40** |
| 2 | 49 % (72 %) | 53 % (44 %) | 58 % (25 %) | **0.45** |
| 3 | 43 % (71 %) | 50 % (23 %) | 60 % (4.7 %) | **none** |
| 4 | 42 % (78 %) | 51 % (8.7 %) | 67 % (0.2 %) | **none** (measured 0.45, see below) |

Week 4's 51 % at 0.45 against week 3's 49.7 % is noise: the threshold is read on the pairs
it is scored on, and the pairs are spatially correlated. **Skill does not come back with
lead**, so the bake makes the thresholds non-decreasing and gives no headline to any week
after the first that earns none (`tilt_min_measured` keeps what was read). The result is
the "drop the phrase past week 2" option, reached from data. Weeks 3–4 show their three
odds with *"No call this far out — the three odds as measured"*; the odds are still the
calibrated ones.

## 6. The ledger — accuracy measured forever, not once

The CME ledger pattern (`js/cme-ledger-status.js`): a daily cron locks each
issued outlook (per gauge in a fixed verification set — the spike's 837 —
plus the user's saved places), and scores it when the GHCN day arrives
(GHCN-D lags 1–3 days). Published on a Precipitation Skill card: BSS by
lead, weekly RPSS, reliability diagram, by region. `pipeline_heartbeat`
`precip_ledger`, registered in `js/pipeline-registry.js` so status.html
watches it. A missing day is a gap, never "dry".

## 7. EarthView itself first — it is slow and partly broken

Measured 2026-12-01 (SwiftShader, feeds failing fast; scripts in the session
scratchpad). Adding a precip product on top of a page whose panels respond
in 1–7 s would bury it.

| # | Finding | Status |
|---|---|---|
| 1 | The verdict card started on `window 'load'`, which waits for every image in flight (three-globe textures, GIBS retries): card visible at **18–28 s** (desktop / phone) | **FIXED in this branch** — starts when the module reaches it (~7 s desktop on SwiftShader) |
| 2 | A Storm Watch position saved before its home moved beside the card is restored inline **under** the card (z 70 > 60) — returning users see no Storm Watch at all | **FIXED in this branch** — re-homed when > 50 % covered (desktop only) |
| 3 | The card block sits at the very end of the module, after the top-level `await wxGridHistory.open()` and ~7,000 lines of WebGL setup | **FIXED 2026-12-07** — boots next to `swFeed`; `nwsAlerts` / `satTracker` reached lazily (`window.__evNwsAlerts` / `__evSatTracker`), flights through `_stormFly`'s pending queue. Measured (sandbox, warm cache): card at 4.9 → 3.6 s; at 6× CPU throttle 10.8 → 8.8 s |
| 4 | The render loop runs every rAF back to back; on a slow renderer every tap waits behind whole frames | **FIXED 2026-12-07** — main-thread duty cycle in `animate()`: after a frame ≥ 60 ms the next waits half its length, and a pointerdown on page chrome skips frames for 350 ms (inert on a GPU; `?evduty=0` is the A/B). Measured at 6× CPU throttle, 10 clicks each: median click round-trip ~1.6 s → ~0.85 s. A keydown yield was tried and REMOVED — it made the day view's Escape read as not closing in `verdict-card-smoke` (reproducible, mechanism not pinned) |
| 5 | First frame compiles every shader on the main thread (one 4.4–5 s long task) | **still planned** — not attempted: three's `compileAsync` threw on disposed materials on the homepage hero (CLAUDE.md), so this needs its own measured pass |
| 6 | Storm Watch minimise/drag wiring landed after the await (~7 s) | **FIXED 2026-12-07** — the panel chrome block (minimise, restore, drag, double-click reset) moved up beside the Storm Watch mount |
| 7 | Phone: the consent banner (z 9000) covers the dock button on a first visit | **FIXED 2026-12-07** — ≤ 768 px it docks above the toolbar via the measured `--ev-sheet-bottom` |

Gates: `storm-watch-visibility`, `verdict-card-smoke`, `storm-watch-earthview`,
`earth-time-controls-position` green. `earth-smoke` fails the same three tests
(console errors from blocked feeds, layer toggles, ≥ 25 fps) on the commit
before this work in the sandbox — not caused by it.

On a real GPU #4–#5 shrink a lot; #1–#3 and #6–#7 do not depend on the GPU.

## 8. Phases

| Phase | Deliverable | Gate |
|---|---|---|
| **E** | §7 #3–#7 | **done except #5** (2026-12-07) — numbers in §7 |
| **P0** | spike (this doc) | `results-2026-12-01.json` reproduces |
| **P1** | GEFS members in the Climalytix ingest; reforecast calibration bake (`scripts/build-precip-calibration.py`, sha-pinned, `--check`); PURE `js/precip-outlook.js` kernel (the logistic/quantile/tercile evaluators — JS mirror byte-pinned to the Python fit) | out-of-sample BSS/RPSS ≥ the spike's, by lead; node gate on the kernel |
|  ↳ P1 slice 1 (2026-12-07) | `scripts/build-precip-calibration.py` bakes `data/precip/calibration.json` from the spike's archive (`--check` reproduces it byte-for-byte; inputs identified by a digest); `js/precip-outlook.js` evaluates it with the §5 refusals and wording; `node tests/precip-outlook.mjs` pins the JS to the Python's own evaluation (84 cases, worst 1.7e-16; a no-logit control misses by 0.32) | **TRAINED ON 2025–26 OPERATIONAL GEFS, NOT THE REFORECASTS** — the shipped skill is the 2-fold out-of-sample score. Zoned fits (tropics / NH / SH) won out of sample at every day 1–10 and ship (BSS d1 **0.393** vs the spike's pooled 0.387). Members exist for only 13 inits, too few to fit a spread term. |
|  ↳ P1 slice 2 (2026-12-07) | GEFS v12 REFORECAST, 1 043 Wednesday 00Z inits 2000–2019, 5 members (c00 + p01–p04; `fetch_reforecast.py` — days 1–10 are 0.25° and SUBSAMPLED onto the 0.5° nodes so every lead is sampled as the operational fields are), at 1 462 gauges ≥ 80 % complete 2000–2019, one per 2° box (`reforecast_stations.py`). The bake fits it 4-fold out of sample by 5-year block (normals, reporting offset and fits from the other 15 years) BESIDE slice 1's operational fit, and ships per lead/week whichever scores better on the 2025–26 operational pairs (`row.source`; both scores stored). Two forecast-free controls are stored beside every score. `--check` reproduces byte-for-byte (~5 min). | **MEASURED:** the reforecast fit, never shown a 2025–26 forecast, lands within 0.001–0.012 BSS of the operational fit on 2025–26 and ships for days 2–3 only (+0.001, noise-sized); it trails past day 4 (5-member vs 31-member mean). Its own 20-year out-of-sample BSS is 0.368 d1 / 0.148 d5 / 0.015 d10. **Spread** (share of the 5 members ≥ 1 mm) adds **+0.012 BSS days 1–5**, +0.003 by day 10 — measured, NOT shipped (no members at inference). The daily forecast-free control is ≤ 0.002; the WEEKLY one is 0.016 (item 4 corrected). MAE was dropped as the amount-map chooser: a scrambled forecast "beat" the real one on it (it rewards dry-leaning maps). Still open: members in the ingest (for the spread term), a current gridded normal. |
|  ↳ P1 slice 3 (2026-12-08) | **GEFS in our archive + the first page.** `scripts/climalytix_ingest/gefs.py` (GitHub Actions job `gefs` in `climalytix-ingest.yml`, 04:41 + 10:41 UT) ingests the 00z GEFS v12 run — APCP only, the published 31-member mean (`geavg`, what the operational fit was trained on) and members c00 + p01–p04 (the five the reforecast carries), 6-hourly 6–840 h at 0.5° — into R2 point tiles under `climalytix/nwp/gefs/0p50/`, served by `/api/climalytix/nwp?source=gefs` (registered, own freshness limits). **Gauge normals**: `scripts/build-precip-normals.py` bakes `data/precip/normals/` — every GHCN gauge ≥ 80 % complete 2016–2024, one per 0.25° box, through `scripts/precip_climatology.py` (the SAME function and years the operational fit used, now ONE copy imported by both bakes), sampled every 5 days, `--check`-reproducible. `js/precip-normals.js` reads the nearest gauge within 75 km (none ⇒ no odds, said). `js/climalytix/precip-site.js` assembles local calendar days (to the nearest 6 h) and weeks and hands them to `js/precip-outlook.js`; `precip-view.js` is the card. | **MEASURED:** the ingest's tiles equal the spike's independently fetched 2026-09-30 `geavg` arrays to float16 precision (4.6e-4 relative) at five tiles × 8 leads. Only 00z reaches 840 h, and its f840 files land ~02:30 (members) / 03:30 (mean) UT the next day — the archive's newest run is always ~1 day old. Normals: 19 553 gauges pass coverage, 11 659 kept; the 5-day sampling error is p99 0.018 in wet-day frequency (published in `index.json`). Not yet: the spread term fitted on OPERATIONAL members (the members are now archived daily — a few months of them will fit it); the members' count is shown RAW and labelled so; a day is the local calendar day while the fit used each gauge's reporting day (disclosed). |
| **P2** | `/api/precip/outlook` + verdict card day view (d1–10) + "Next 4 weeks" strip | browser gate with a synthetic outlook; dead feed ⇒ no numbers, says why |
|  ↳ P2 slice 1 (2026-12-08) | **EarthView's rain odds.** The verdict card gains a "Rain odds" section (days 1–10 as calibrated chance of a ≥ 1 mm day with the date's normal as a tick, then weeks 1–4 as drier / near / wetter) and the time strip under the slider gains a 3 px **rain lane** on the slider's own axis: one cell per LOCAL day to day 10, then the week the remaining days belong to, coloured by its call. Both read ONE source (`js/verdict-rain.js`, imported after the card paints) over ONE loader shared with Climalytix (`js/precip-feed.js`); layout is the PURE `js/verdict-rain-model.js`. A tapped day moves the CLOCK to that day's local noon through the slider's own value + events, so clouds, wind and the Sun go with it. No new API route: the archive route already serves it (`/api/precip/outlook` was not needed). The headline rule is settled (§5). | `node tests/verdict-rain-model.mjs` (lane cells are local midnights on the strip's own axis; the rain falls in its own days; UTC-midnight control moves buckets; weeks only past day 10; a refusal draws nothing) + `tests/earth-rain-outlook.spec.js` (card and lane carry the source's own numbers; a tap sets the slider; no GEFS run ⇒ no odds, no lane, said). |
|  ↳ P2 slice 2 (2026-12-09) | **The Rain odds globe layer.** The GEFS ingest now writes a derived product beside each run, `gauge-weeks.json.gz` (`scripts/climalytix_ingest/gauge_weeks.py`, named in the manifest as `products.gaugeWeeks`, ~280 KB gz, 0.4 s): the four weekly totals and weekly normals at every gauge, computed EXACTLY as the site path computes them for that gauge (the point reader's bilinear, the route's 0.001 mm rounding, `precip-site.js`'s local days and week sums, `normalAt(...).wkm`). `/api/climalytix/rain-gauges` serves it (200 + expired + reasons when absent). EarthView's WEATHER section gains **Rain odds (weeks)** (`js/earth-rain-layer.js` over the PURE `js/earth-rain-model.js`): off at boot, one dot per gauge coloured by `weeklyOutlook`'s call — wetter blue / drier amber / near pale / small grey "no call" — sized by strength, refusals not drawn; the week FOLLOWS the time slider (or is picked); hover/tap prints the three odds and the two numbers behind them. **It sits between the clouds and the wind** (renderOrder 3.25: after the cloud volume 3.0 and decals ≤ 3.2, before the wind-trail composite 3.31 and arrows 3.35) and its colours are passed through the EXACT inverse of the page's ACES + sRGB OutputPass so the dots come out as the key's colours (the first render drew amber as pale cream; the wetter blue became (80,155,235) everywhere because ACES cannot produce a 255 blue beside red 80). Only gauges: the calibration's normal is a gauge's, so nothing is filled between them. | `python3 tests/climalytix_ingest_test.py` writes a cross-language fixture (synthetic cube, planted gaps, 67 real gauges incl. the date line and the 45°/135° W shift boundaries; UTC-day control) and `node tests/earth-rain-model.mjs` re-derives EVERY number through the JS site path (UTC-day and offset-stencil controls must miss), the class rule, the colour round trip (raw-pick control) and picking; `node tests/climalytix-rain-gauges-route.mjs` (fake R2, four degraded paths); `tests/earth-rain-layer.spec.js` (lazy, kernel colours/sizes, render order, follows the slider into week 2, a picked week holds, hover prints the odds, no-run control). **The first real product appears with the next GEFS ingest** (an already-published run has none — the route says `no_gauge_product`). |
| **P3** | the ledger cron + skill card + status registration | `node tests/precip-ledger.mjs`; production probe workflow like `cme-ledger-daily.yml` |
| **P4** | ECMWF open-data ENS blend; MJO/ENSO predictors for weeks 3–4 (the globe tercile layer shipped as P2 slice 2) | each kept ONLY if it beats P1 out of sample |
|  ↳ P4 bake-off (2026-12-21) | **ECMWF vs GEFS, measured.** `fetch_ecmwf.py` pulls the IFS ensemble's `tp` from ECMWF open data (Google Cloud mirror — the AWS mirror answers SlowDown to every request; the 2026 files carry no control member, so the mean is the 50 perturbed members on every date) onto GEFS's 0.5° layout (orientation: day-1 field r 0.89 with GEFS, 0.10 rolled 180° and 0.10 flipped). `bakeoff.py` scores GEFS (G), ECMWF (E), their equal mean (B) and both as fitted predictors (GE) with the SHIPPED logistic, zoned, out of sample by year, the reporting offset chosen once from GEFS; paired block-bootstrap CIs over inits. Result in `bakeoff-2026-12-21.json`, 91 inits (2025-02-12 is missing from the mirror), 834 gauges. | **MEASURED:** G reproduces the spike (day-1 pooled BSS 0.385 vs 0.387). **ECMWF beats GEFS at every lead 1–13 and the 95 % interval of the gap excludes zero everywhere**: BSS(≥1 mm) d1 0.392 → 0.429, d3 0.285 → 0.335, d5 0.194 → 0.249, d7 0.094 → 0.145, d10 0.025 → 0.046 — about **1.5 days of lead** (ECMWF day 6 ≈ GEFS day 4–5); heavy (≥10 mm) d1 0.296 → 0.334, d5 0.139 → 0.183; weekly RPSS days 1–7 0.253 → 0.298, days 8–13 0.072 → 0.096. **The blend does NOT beat ECMWF alone** (B is below E at every lead past day 1); fitting both (GE) adds ≤ +0.006, inside noise past day 2. So: ECMWF becomes the forecast for days 1–15, GEFS stays only for days 16–35 (ECMWF open data stops at 360 h). Not yet: ECMWF in the ingest, a recalibrated `calibration.json` on it, the member wet-share (spread) term on ECMWF's 50 members. |
|  ↳ P4 slice 1 (2026-12-21) | **ECMWF IN THE ARCHIVE AND IN THE CALIBRATION.** `scripts/climalytix_ingest/ecmwf.py` (job `ecmwf` in `climalytix-ingest.yml`, 09:17 + 14:17 UT — the 00z run is complete on the Google mirror ~08:30 UT, measured) ingests the 50-member mean onto GEFS's 0.5° nodes into `climalytix/nwp/ecmwf/0p50/`, served by `/api/climalytix/nwp?source=ecmwf` (registered, limits fresh 36 h / stale 60 h). The bake takes `ECMWFDIR` and offers ECMWF as a THIRD candidate for days 1–13 and week 1 on the SAME operational pairs (the inits both models have, 91; offsets chosen from GEFS); where it wins, the row's `forecast` is `ecmwf` and its `fallback` keeps the better GEFS candidate whole with its own skill (calibration `version` 3). The reader (`js/climalytix/precip-site.js`) evaluates every row ONLY on the model it was fitted on, at THAT model's lead for the date (the two newest runs are usually a day apart); ECMWF down ⇒ GEFS's fallback rows, said on every surface (`sourcesLine`); EarthView's globe layer reads GEFS totals and so always takes GEFS coefficients (`gefsModel`). | **MEASURED (the bake):** ECMWF ships days 1–13 and week 1 — BSS d1 0.429 (GEFS 0.392), d5 0.249 (0.195), d10 0.046 (0.025); week 1 RPSS 0.298 (0.253); weeks 2–4 stay GEFS. `--check` reproduces byte-for-byte (~6.5 min). Not yet: the spread term on ECMWF's members, ECMWF week 1 when its run is a day newer than GEFS's (then week 1 is GEFS's fallback — the weeks are anchored on the GEFS run, disclosed). |

## 9. Reproduce §1

```
pip install eccodes numpy pandas
python scripts/precip_skill_spike/ghcn_prcp.py 2025 ghcn   # and 2016..2024, 2026 (~3 min, streams 1.9 GB)
curl -o ghcn/ghcnd-stations.txt https://noaa-ghcn-pds.s3.amazonaws.com/ghcnd-stations.txt
python scripts/precip_skill_spike/fetch_gefs.py gefs avg $(dates every 7 d 20250101..20260930)   # ~6 min, 6.7 GB
python scripts/precip_skill_spike/fetch_gefs.py members c00 <13 dates>   # and p01..p10, ~10 min, 10 GB
python scripts/precip_skill_spike/spike.py gefs ghcn out.json members   # ~10 min
```

Slice 2's reforecast and the bake:

```
python scripts/precip_skill_spike/ghcn_prcp.py 2000 ghcn   # and 2001..2015 (~4 min with -P 4)
python scripts/precip_skill_spike/reforecast_stations.py ghcn rf          # ~2 min: stations + obs.npy
python scripts/precip_skill_spike/fetch_reforecast.py rf/fc rf/stations.npy $(Wednesdays 20000105..20191225)   # ~85 min, ~190 GB streamed, 1.3 GB kept
python scripts/build-precip-calibration.py rf gefs ghcn [--check]        # ~5 min
```

Slice 3's normals and a local GEFS ingest:

```
python3 scripts/build-precip-normals.py ghcn [--check]                   # ~4 min: data/precip/normals/
python3 scripts/climalytix_ingest/gefs.py --run 2026120600 --max-lead 48 --out /tmp/cx   # dry run, ~5 s
```

Exact inits are in `results-2026-12-01.json` (`init_range`, every 7 days; members
every 49 days from 2025-01-08). Both buckets are public and need no credentials.
