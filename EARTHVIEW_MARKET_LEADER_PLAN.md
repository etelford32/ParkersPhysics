# EarthView — the plan to be the best weather app there is

*Written 2026-12-27. Phase 0 shipped the same day (§2). Everything after it is planned, not built.*

The ask (owner, 2026-12-27): a planet that looks like Earth from outer space, real time,
high-definition 3-D you can zoom and pan — and a plan for it to become **the highest-quality
weather prediction app on the market**.

This file owns the ORDER and the SCOREBOARD. The engineering for each piece already has a plan;
this one points at them and does not repeat them:

| Piece | Its plan |
|---|---|
| Data, level of detail, panel UX | `EARTHVIEW_LOD_UX_PLAN.md` |
| How the planet looks: what is wrong now and the order to fix it | `EARTHVIEW_VISUALS_PLAN.md` |
| Colour, compositing, frame budget | `EARTHVIEW_VISUAL_DIALIN_PLAN.md` |
| Cloud volume and altitude | `CLOUD_WIND_DEPTH_PLAN.md` |
| Time, scrubbing, in-between physics | `EARTHVIEW_WEATHER_TIME_ENGINE_PLAN.md` |
| Terrain and close-up imagery | `EARTHVIEW_TERRAIN_ZOOM_PLAN.md` |
| Rain, days 1–35 | `EARTHVIEW_PRECIP_OUTLOOK_PLAN.md` |
| Pressure, temperature outlooks | `PRESSURE_OUTLOOK_ENGINE_PLAN.md`, `PLANETARY_TEMPERATURE_LAB_PLAN.md` |
| Our own forecast archive | `CLIMALYTIX_PLAN.md` §17–18 |

---

## 0. The short version

1. **"Best" has to be a number, or it is a slogan.** No consumer weather app we know of prints its
   own track record next to its forecast. We already measure ours for rain. Do it for everything,
   in public, against the models the others resell. (That none of them does is from general
   knowledge, not a survey: check before it goes in marketing copy.)
2. **The biggest single upgrade is resolution of the DATA, not the graphics.** The globe's wind,
   pressure, temperature and model cloud come from a **5° grid — one value per ~550 km**. We already
   ingest GFS at **0.25°** twice a day for Climalytix. EarthView does not read it. Phase 1 is
   joining the two.
3. **The planet should be observed first, modelled second.** Until 2026-12-27 it was the other way
   round without anyone knowing (§1). Keep it that way: every pixel is a measurement where a
   satellite looked, and says so where it is not.
4. **We cannot out-compute ECMWF, and do not need to.** The wins are post-processing (measured: it
   beats the raw model at a point), the newest satellite frame, being honest past the skill
   horizon, and a 3-D globe nobody else has.

---

## 1. Why the picture was broken — measured 2026-12-27

| What the screenshot showed | Cause | Now |
|---|---|---|
| Soft blobs of cloud, nothing like a satellite picture | Every infrared layer name carried a suffix NASA's service has never had, so **every infrared request failed**. The Americas fell back to a colour picture; **Asia, Africa, Europe and both poles had no observation at all** and were drawn from the 5° model and noise | Correct names, held to NASA's own published layer list by a test |
| Storms missing their middles | The infrared pictures are colour-coded and were read as brightness. On a real frame **33 % of cold storm-top pixels read as clear sky** | The colour is turned back into the temperature NASA's table gives it. Same pixels: 94 % cloud |
| No cloud over Africa and Europe | The service has no Meteosat layer. The app asked for one that does not exist | Filled from NOAA-20's infrared passes, newest first. Coverage is 100 % with no gap |
| Straight white scratches | Single scan lines the satellite dropped | Mended from the rows beside them |
| A rainbow ocean over everything | Sea-surface temperature, isobars, wind and city dots were all on at start | Off at start; one press of **Weather map** brings them back |
| A dotted lattice of discs | Rain shafts drawn from orbit, where one 5° model cell of rain is a ~550 km disc | They fade in between 3 800 and 1 900 km of camera altitude |
| A red arc across the planet | A ring-current band with no switch | Follows the radiation-belts switch |

**What we still cannot see.** Infrared is nearly blind to low stratus and fog: they are as warm as
the ground. Those regions read clearer than they are. That is Phase 2.1.

---

## 2. Phase 0 — the first ten seconds (SHIPPED 2026-12-27)

- Layers and the other panels stand at the **left**, folded, on **transparent** cells; the EarthView
  pill is right below them. Opening one pushes the rest down; none runs off the stage.
- **One menu** (later the same day): the EarthView card and the Layers panel are one panel with a
  Forecast and a Map tab. 94 switches in 14 sections became 16 controls; no layer was dropped. One
  search box finds places and layers. Next: fold Storm Watch, Space Weather and Weather Analysis in.
- The timeline is folded at the **upper right**: date and time only. A click opens the full bar.
- The planet turns at **1/100** of its old rate.
- It opens on the lit side of a planet: observed cloud, land, sea, air glow, city lights. Two
  buttons, **From space** and **Weather map**, switch the whole set of layers.
- The **3-D clouds** switch on for ordinary 60 Hz screens (they never had), with relief, shadows on
  each other and the air drawn along the limb (`CLOUD_WIND_DEPTH_PLAN.md` §6.6). Wants one look on a GPU.
- Observed cloud **replaces** the model where a satellite looked; it used to be one vote among several.

---

## 3. The scoreboard — what "highest quality" means here

One public page, updated daily, every row scored against observations and against the model
everyone else shows. A row we lose is printed as a loss.

| # | Measure | Truth | Today | Target |
|---|---|---|---|---|
| S1 | Rain / no rain, day 1 | 837 rain gauges | right **86 %** (climate normal 77 %); Brier skill 0.39 | beat raw ECMWF at every lead to day 10 |
| S2 | Rain, days 6–10 | same | Brier skill 0.13 → 0.03 | same rule |
| S3 | 2 m temperature, days 1–7 | station reports | not scored | beat raw ECMWF by ≥ 10 % RMSE at stations |
| S4 | 10 m wind, days 1–3 | station reports | not scored | as S3 |
| S5 | Cloud, 0–6 h | the satellite frame that arrives later | not scored | beat "the clouds stay where they are" at 1, 3, 6 h |
| S6 | Tropical-cyclone track, 24–120 h | NHC best track | kinematic only, labelled as not a forecast | show the official forecast; publish our error beside it |
| S7 | Age of the newest satellite pixel | its own time stamp | 24–54 min (one look, 2026-12-28) | ≤ 20 min median over the discs |
| S8 | First real planet on screen | phone and laptop | not measured on a GPU | ≤ 3 s on a mid laptop, ≤ 5 s on a phone |
| S9 | Frame rate while moving | same | not measured on a GPU | 60 laptop, 30 phone |

S1–S2 are measured and reproducible (`EARTHVIEW_PRECIP_OUTLOOK_PLAN.md` §1). The targets for S3–S9
are chosen, not derived. **The first job in S3–S5 is the "today" column**, before any claim.

---

## 4. The phases

### Phase 1 — real resolution (the biggest visible win)

1. **The globe reads our own 0.25° GFS.** `scripts/climalytix_ingest` already stores it; what is
   missing is a whole-globe layout. Write each time step as one small texture per variable
   (1440 × 721; wind, pressure, temperature, humidity, cloud, rain) beside the point tiles, and a
   route that serves a step. Wind particles, isobars and temperature sample it directly.
   *Size check first*: 1440 × 721 × 1 byte ≈ 1 MB raw a variable a step. Only two steps are needed
   at once, and phones take the 0.5° version.
2. **A 5° frame stays as the fallback and says so** in the source line.
3. **ECMWF open data at 0.25°** as the second model, credited (CC BY 4.0). Where the two disagree is
   itself information: draw the spread.
4. Gate: a front's temperature gradient on the globe against the same GFS file read a second way,
   with the 5° grid as the control that must smear it.

### Phase 2 — a sharper, truer planet

1. **See low cloud.** By day, add the visible channel where the Sun is up: low cloud is bright over
   dark sea. By night, the difference between two infrared channels shows fog. Score against a
   published cloud mask, not by eye.
2. **A finer mosaic.** 2048 × 1024 is 20 km a pixel at the equator, and the instruments see 2 km. Go to 4096 with the
   decoding in a worker; the regional window already goes finer close in.
3. **Motion between frames from the pictures themselves**: optical flow between the last two
   frames, not only the 10 m wind. This is also the 0–6 h cloud forecast that S5 scores.
4. **Rain shafts only where a cold cloud top was observed**, so a model shower under a clear sky
   is not drawn.
5. The look on a real graphics card: the cinematic pass has only been seen on a software renderer.

### Phase 3 — a forecast better than the model it starts from

The ladder in `CLIMALYTIX_PLAN.md` §18, in this order because each step pays for the next:

1. **Score the raw models** at stations (S3, S4). Nothing is tuned before this exists.
2. **Per-station correction** of temperature and wind, fitted out of sample, as rain already is.
3. **Blend GFS + ECMWF** by measured skill at each lead. For rain, ECMWF alone beat the average;
   do not assume a blend helps, measure it.
4. **Now to 6 hours**: radar and satellite extrapolation handed over to the model by skill.
5. **Severe weather**: ingredients (already on Climalytix) plus every official warning, on one
   globe. We relay official warnings; we never issue our own.
6. **Say nothing past the horizon.** Daily rain has no skill beyond ~day 12. An app that prints a
   45-day daily forecast is making it up, and saying so is part of the product.

### Phase 4 — the app

1. **Answer first**: "rain at 3 pm, 80 % sure, and that is right 8 times in 10". The pill's verdict card is the seed.
2. **Alerts that are scored** too: false alarms and misses, per user, visible.
3. **Phone**: bottom sheets, one thumb, works on a slow link; installable, with the last forecast
   available offline and marked with its age.
4. **Share a view**: a link that reproduces place, time, layers and camera exactly.
5. **Space weather on the same globe**: aurora, satellites, storms from the Sun. Nobody else has it.

---

## 5. Order, and what decides it

| Step | Why here | Size |
|---|---|---|
| 1.1 global 0.25° fields (**built 2026-12-29**, `EARTHVIEW_VISUALS_PLAN.md` Step 6) | every layer improves at once; data is already ours | 1–2 weeks |
| 3.1 score raw models at stations | every accuracy claim needs it | days |
| 2.2 + 2.1 finer mosaic, low cloud | the planet people see first | 1–2 weeks |
| 3.2 station correction | first forecast that is better than the source | 1–2 weeks |
| 2.3 / 3.4 cloud motion, 0–6 h | the app people open twice a day | 2–4 weeks |
| 4.1–4.3 answer, alerts, phone | turns quality into use | ongoing |

Sizes are rough and unmeasured.

## 6. Decisions that are the owner's

1. **Money.** Open-Meteo's free tier is non-commercial. A paid weather app needs our own ingest
   everywhere (Phase 1 does this) or a paid plan until then.
2. **Radar.** NOAA's is public for the US. Europe and Asia have per-country licences. Start US-only?
3. **The public scoreboard**: printed from day one, including the rows we lose?
4. **Default for returning visitors**: open on the planet every time, or on the last view they had?

## 7. Rules this plan holds to

- No number without a source and a test that can fail. Every gate carries a control that must fail it.
- Observed, modelled and invented are never drawn alike without the page saying which.
- A dead feed looks dead, never quiet.
- No framework, no bundler; heavy work goes to workers; phones get smaller data, not a different app.
