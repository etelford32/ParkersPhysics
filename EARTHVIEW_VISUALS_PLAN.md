# EarthView — the plan for better visuals

*Written 2026-12-28, from a survey of the live page over that day's satellite data.*

**Built so far:** Steps 0.1, 0.2 and 1 to 7 (2026-12-28 to 30). 0.3 still needs a real graphics card. Results in §3; §1 and §2
describe the page as it was before them.

This file says **what looks wrong now, why, and in what order to fix it**. The engineering detail of
each piece stays in its own plan (table in `EARTHVIEW_MARKET_LEADER_PLAN.md`); this one points there.

## 1. The short version

1. **We are not drawing the clouds that are there.** Off South America the satellite photo shows
   about 80 % cloud. EarthView draws 2 %. Our infrared picture cannot see low cloud: it is as warm as
   the sea. The service we already use also offers a visible-light picture of the same places at the
   same times. Step 1 uses it.
2. **The clouds we do draw are one flat white.** Half or more of our cloud on the flat path is
   near-white; in the satellite photo 6 % is. Real cloud is mostly grey, and the greys are what show
   its shape. Step 2.
3. **The 3-D view gives itself away at its edges**: a grey disc for the Sun on the sea, a brown rim
   and a dotted line on the horizon, a mesh of dots close up. Steps 3 to 5.
4. **Data before effects.** Steps 1 and 2 change the picture more than any new shader would.

![The satellite photo beside EarthView, same view](docs/earthview-visuals/satellite-vs-earthview-2026-12-28.jpg)

## 2. What the survey measured

Real page, live NASA and NOAA imagery, 14:33–14:38 UTC on 2026-12-28, software renderer, 1280 × 800.
The satellite photo is GOES-East GeoColor at 13:00; our infrared frame was 13:40. Cloud moves little in
40 minutes over areas this large.

| Measure | Satellite photo | EarthView |
|---|---|---|
| Cloud over the south-east Pacific (8–30° S, 78–92° W) | 75–82 % (three thresholds) | **2.3 %** |
| Cloud over the North Atlantic front (25–45° N, 30–55° W) | 67–76 % | 58 % |
| Cloud over the South Atlantic (5–30° S, 5–30° W) | 7–14 % | 2.5 % |
| Share of bright-cloud pixels that are near-white (> 215 of 255) | 6 % | 32 % in 3-D, **55 %** flat |
| Age of the newest picture at 14:34 | | GOES-West 24 min; GOES-East and Himawari 54 min |

The "satellite" cloud shares are a brightness threshold over sea, not a cloud product; Step 1 replaces
them with one. The near-white row compares display levels of two differently processed pictures, so
read it as "far too white", not as an exact ratio.

![Six flaws](docs/earthview-visuals/flaws-2026-12-28.jpg)

| # | What it looks like | Cause |
|---|---|---|
| 1 | The Sun on the sea is a grey fog disc | Not settled. The wave law is physical (`earth-surface-light.js`); the missing low cloud in front of it, the exposure and the lack of any wind pattern in it are the suspects |
| 2 | Panel text disappears over bright cloud | The cells are transparent, as asked; the text has no protection of its own |
| 3 | Night cloud is bright, flat lavender on the flat path | The flat shells never got the 3-D path's night light (`CLOUD_WIND_DEPTH_PLAN.md` §7) |
| 4 | A brown rim and a black dotted line on the horizon | Settled and fixed in Step 3 |
| 5 | Close up, a mesh of dots and torn blocks | The march's per-frame jitter before it has averaged out, plus a 20 km cloud picture stretched over a 120 km high view |
| 6 | Low-pressure badges pile up; isobars are bent polygons; wind is a few dashes | A 5° weather grid (~550 km), blurred, then contoured |
| 7 | Cloud tops look like cotton balls, all one size | The relief is invented noise at fixed sizes, not taken from the picture (`cloud-volume.js`, `u_relief`) |
| 8 | On a phone, a first visitor sees the privacy notice instead of the planet, **and its buttons are off the right edge** | `earth.html` caps the notice's height, so its wrapping column spills into a second one. Measured: the buttons start at x = 386 on a 390-wide screen. EarthView only; since 2026-12-11 |
| 9 | Zoomed in to a region, faint streaks of cloud that do not match the clouds above them | The daily ground picture (VIIRS) has yesterday's clouds in it. Seen with the first survey run, 2026-12-28; belongs to Step 5 |

## 3. The steps

Every "done when" is a test with a control: the same check run on the old behaviour must fail.
Sizes are rough guesses, not measurements.

### Step 0 — ground work (about a day)

| | Do | Done when |
|---|---|---|
| 0.1 | **Fix the phone privacy notice**: stop it wrapping, and make it short enough to leave the planet in view | All three buttons can be pressed at 390 × 664; the old rule fails the same check |
| 0.2 | **One command that repeats this survey**: ten fixed views, the satellite photo beside them, the numbers in §2 | Running it twice on stored data gives the same numbers |
| 0.3 | **One look on a real graphics card**, with frame times at the ten views | The numbers are written here. Until then nothing below may claim to be fast |

**Status.** 0.1 done: the notice is 185 px tall instead of 460, with every button on screen, on every page
(`tests/consent-phone.spec.js`). 0.2 done: `node scripts/earthview-survey.mjs`, and `--again <dir>` repeats
it on the stored pictures. 0.3 open: run it with `--gpu` on a computer with a graphics card.

### Step 1 — draw the clouds that are there (1–2 weeks) — the biggest change

**Built 2026-12-28.** Cloud cover against NASA's own VIIRS cloud mask, on real stored frames
(`tests/vis-cloud.mjs`). The mask replaced the cloud-thickness product as the judge: it says cloud or
clear for every pixel, and comes a day sooner.

| Where | NASA | Before (infrared alone) | Now |
|---|---|---|---|
| Pacific off South America, day | 53 % | 28 % | 43 % |
| The same place, night | 84 % | 43 % | 78 % |
| Sahara, day | 19 % | 19 % | 25 % (100 % if the ground's own brightness is ignored) |

On the live page the next survey (2026-12-28 17:00 UTC, a day the method was not tuned on), EarthView against
NASA's mask of the last pass: Pacific off Peru 68 / 64 %, North Atlantic 83 / 85, South Atlantic 32 / 44,
Namibia and Angola coast 35 / 46, Sahara 41 / 35, Mediterranean 50 / 52, southern Africa 71 / 70, Indian Ocean
53 / 57. The pass can be hours away from the picture, so a few points mean nothing.

![Satellite photo, 3-D clouds, flat clouds, after Step 1](docs/earthview-visuals/after-step-1-2026-12-28.jpg)

The clouds are in the right places and still **too white and too solid**: that is Step 2. In this survey
46–59 % of bright cloud over the Americas is near white, 8 % in the photograph.

The live page read about 2 % before, most likely because its warm reference was the cloud itself; the stored
frame has no 2 m weather field, which is kinder to the old method. What changed from the plan:

- **1.1** uses NASA's daily measured ground brightness to tell desert, snow and ice from cloud, instead of
  letting infrared decide everywhere the ground is bright.
- **1.2** has no hourly job. An hour is built when someone first asks for it and kept, so past hours work
  for the time slider and nothing runs when nobody looks.
- **1.3** The two-channel method was tried and separates only about half the cases at 8 bits. Comparing the
  infrared with NASA's daily sea temperature does the job instead, over sea. **Fog on land at night is
  still not seen.**
- **1.4** 4096 wide on computers with room for it; phones, software renderers and data saver keep 2048.
- **Found on the way:** the Himawari infrared picture does not follow its own colour table (3 K cold over
  warm sea, up to 14 K warm on storm tops). Storms over Asia and Australia were drawn too low. Corrected.
- **Still short:** thin and broken cloud (43 against 53 %), and winter Europe, where the Sun is low.

| | Do | Notes |
|---|---|---|
| 1.1 | **Add the visible-light picture by day.** GOES-East, GOES-West (band 2) and Himawari (band 3) at 1 km, from the NASA service we already read, at the same 10-minute times | Checked today: a real frame came back for 13:40, the same time as our infrared one. Bright over dark sea is cloud; desert, snow, ice and Sun glint are bright too, so it needs a clear-sky brightness per place, and infrared decides where the ground is bright |
| 1.2 | **Fill Africa, Europe and the Indian Ocean from NOAA's hourly world composite** (GMGSI, public bucket, 8 km, visible and infrared) in place of day-old polar passes | Checked today: the 13:00 files were up at 13:39, cover those regions, and our own file reader opens each in about 1.3 s. It has visible steps where satellites meet, a missing corner over Russia and nothing past 72.7° latitude, so it fills gaps and never replaces a disc. Needs a small hourly job (Vercel → R2, no GitHub Actions) and its 0–255 codes turned into temperatures |
| 1.3 | **Fog and low cloud at night** from the difference between two infrared channels | The composite carries the second channel (GMGSI_SW). Unproven at 8 bits; if it cannot be separated from noise, say so and stop |
| 1.4 | **A 4096-wide cloud picture, decoded in a worker** (today 2048, or 20 km a pixel) | Phones keep 2048 |

**Done when:** on stored real frames, cloud in the Pacific box agrees with NASA's own VIIRS cloud
product (independent of ours, 1 km, one to two days behind) to within 10 points, and the clear Sahara
and Antarctica do not turn to cloud. Control: infrared alone, which reads about 2 %.
**The page must say** which places are seen in visible light, which in infrared, and how old each is.

### Step 2 — clouds with tone and shape (1–2 weeks)

**Built 2026-12-28.** On the stored survey pictures (17:21 UTC), share of bright cloud that is near white:

| View | Photo | 3-D before → now | Flat before → now |
|---|---|---|---|
| The Americas | 8 % | 59 → 3 % | 46 → 3 % |
| Off Peru | 0 % | 73 → 0 % | 27 → 6 % |
| Southern Ocean | 7 % | 53 → 3 % | 76 → **33 %** |

Average brightness against the photo (0–255): the Americas 146 → 100 in 3-D and 119 → 99 flat (photo 112); off Peru
199 → 166 and 181 → 173 (photo 141). **What did not move:** how well light and dark line up with the photo place by
place (correlation 0.86 → 0.87 and 0.87 → 0.89 for the Americas, 0.53 → 0.52 and 0.57 → 0.51 off Peru). That number is
mostly about where the clouds are, which Step 1 settled. A frame costs the same as before to within 4 % on a software
renderer.

![Photo, 3-D before, 3-D now, flat now](docs/earthview-visuals/after-step-2-2026-12-28.jpg)

- **2.1** The cloud picture now stores how much light a cloud sends back, not whether there is one. By day that is
  measured; at night it follows a curve measured on two satellites (0.3 at 12 K colder than the sea, 0.5 at 45 K,
  0.75 at 88 K). Opacity and brightness both come from it. Cloud cover against NASA's mask is unchanged.
- **2.2** Lumps are where the picture is brighter than its surroundings. Invented ones remain only below what the
  picture can show. From orbit the stack is drawn ten times too tall, so lumps and shadows are now scaled down
  with it: a low Sun used to fill storms with shadows 50 km long.
- **2.3** The flat clouds use the 3-D clouds' own light. The bright lavender night clouds are gone; night cloud is
  now very faint on both, until the Moon lights it (4.4).
- **2.4** Cloud motion is tracked between two hours of NOAA's world picture at about 5,000 places. Moved with it, a
  picture is 30 % closer to the next hour than if the clouds stood still. Where nothing could be tracked the wind
  is still used.
- **Still wrong:** the flat clouds over the Southern Ocean are too white; thin, broken cloud is drawn too solid close
  in; a line of gaps shows where the sea-ice edge changes the method (fixed in Step 3). One place has one speed, so high
  cloud passing over low cloud moves as one.

| | Do |
|---|---|
| 2.1 | **Brightness from thickness.** Today a cloud 43 K colder than the ground is already at 95 % strength, and storm tops are far colder than that, so most deep cloud is the same white. By day take the tone from the visible picture; at night from temperature. Thin cirrus becomes a veil, storm cores stay white |
| 2.2 | **Relief from the picture.** Height from temperature, lumps from the 1 km visible detail. Keep invented lumps only below what the picture resolves, and vary their size with cloud type: sheets stay flat, storms tower |
| 2.3 | **The same light on the flat clouds**: tone, dusk colour, night level. Phones and 3-D should look like one planet |
| 2.4 | **Motion between pictures** measured from the last two frames, not from the 10 m wind |

**Done when:** near-white falls from 32 / 55 % to under 15 % on the survey view, and the drawn tones
follow the visible picture's (correlation reported, old look as the control).
Detail: `CLOUD_WIND_DEPTH_PLAN.md` §6.5–7.

### Step 3 — a clean edge to the planet (about a week)

**Built 2026-12-29.** Ten horizons over a planted world of broken cloud, 250 to 16,000 km up:

| | Before | Now |
|---|---|---|
| Brown share of the rim | 43–99 % | 0 % |
| Outline's wander from a smooth curve, 250–400 km up | 2–6 pixels | 0.3 |
| The same from 800–3,000 km | 0.4–1.2 pixels | 0.3 |
| The same from 12,000 km and more (a quartic no longer fits a whole circle, so this is a ceiling) | 0.7–0.9 | 0.7 |

![Before and now, from 400 km and as the page opens](docs/earthview-visuals/after-step-3-2026-12-29.jpg)

- **3.1** Three causes. *Brown*: the cloud had its own rule for the air in front of it, which took light away and gave
  back too little; sky, ground and cloud now use one air model. *Dotted line*: at half resolution the planet's edge and
  the cloud's edge fell on different pixels. *A thin cyan line* in the blue band: the ozone layer had a hard lower
  face, which the few samples of a software renderer hit or missed; it is now a smooth layer with the same total.
- **3.2** A strip a few pixels deep along the horizon is drawn at full resolution. First tried by discarding every
  pixel outside it, which tripled the cost of a frame; drawn as a ring it adds a fifth from orbit and 6 % at 400 km
  (software renderer).
- **3.3** Clouds and air share one vertical stretch: five times from orbit, true scale below 100 km. The light and
  shade on clouds at a low Sun is unchanged (0.185 against 0.193).
- **3.4** The 5,044 naked-eye stars from SkyView's list, in place, with their brightness and colour. The 3,000
  solar-wind dots that were always drawn among them now belong to Near space.
- **Also:** the line of gaps at the sea-ice edge is gone (the sea's own method now comes in gradually with the
  water's temperature), and so is a dark line round low cloud sheets in 3-D: a cloud as warm as the air at the ground
  was read as having no height.
- **Tones** did not move: the survey's near-white shares are within a point of Step 2.
- **Still wrong:** the flat clouds over the Southern Ocean (34 % near white, photo 7 %). Low cloud over sea ice is
  still only partly seen. Cloud 120 km below the camera is smooth and soft: the picture is 20 km a pixel (Step 5).

| | Do |
|---|---|
| 3.1 | **Find and remove the brown rim and the dotted line.** Switch cloud, air and terrain off one at a time to see which draws them |
| 3.2 | **Sharper cloud edges against space**: full resolution within a few pixels of the horizon, half elsewhere |
| 3.3 | **The air over the horizon in proportion.** Clouds should sit in the blue band, not stand above it |
| 3.4 | **Stars that look like stars**: real positions and brightness from the star list SkyView uses. Today they are random square dots of one size |

**Done when:** no dark pixel run inside the lit horizon at ten poses, and the edge is smooth to a
pixel. Control: today's page, which must show the line.

### Step 4 — sea and night (1–2 weeks)

**Built 2026-12-29.**

On planted scenes (software renderer), and on the survey's stored pictures of 2026-12-28:

| | Before | Now |
|---|---|---|
| Middle of the Sun's reflection on open sea (red, green, blue) | 102, 108, 126 | 162, 150, 140 |
| Middle against edge: brighter / warmer | 2.7 / 2.3 times | 4.5 / 3.2 times |
| Night cloud, new, quarter and full Moon (of 255) | 1 at any phase | 1, 41, 96 in 3-D; 0, 24, 68 flat |
| Bahama Bank against the deep Atlantic | drawn from a depth chart | 39, 91, 105 against 3, 9, 31, measured |
| Open sea from orbit; the satellite photo has 1, 34, 54 | 22, 43, 77 | 21, 40, 72 |

- **4.1** The cause was two things. The low cloud that stands in front of the glint off Peru was missing until Step 1.
  And the wave law gives the *average* over the waves, evenly and with no colour of its own. The glint is now the colour
  of sunlight that has gone down through the air and back (warm), its middle is lifted three times (display: a camera
  burns out on glitter), and it carries a faint swirl for the wind the 5° grid cannot hold. The swirl is invented,
  averages to nothing, and is only drawn in the glint.
- **4.2** The map's sea was a drawn depth chart. It is now measured: the clearest looks out of 52 weekly satellite
  pictures. The clearest water on Earth comes out at the reflectance ocean optics expects; the Bahama Banks are
  green-blue and the Yellow Sea brown with silt. A share (18 %) of the blue the air adds over dark water is put back;
  how much is a display choice.
- **4.3** Black Marble for the whole planet at 10 km and live at up to 500 m close in, fetched only over ground that is
  dark. The switch says it is a 2016 picture. Phones keep the 10 km map.
- **4.4** The Moon where it is, at its real phase, on clouds, land and sea. Its light falls off with phase by the real
  law, taken to the half power as an eye adapts: a quarter Moon gives about a third of a full one.
- **Cost:** none measurable; a frame takes as long as after Step 3 (software renderer, five views). The surface program
  now uses all 16 texture slots a browser guarantees: the next map must share one.
- The picture's "before" city lights are a half-size copy of the old map, which the test bench uses; the live page's old map
  was twice as fine (about 10 km a pixel).
- **Also:** the Aurora layer's solar-flare glow no longer draws a hard blue line along the sunrise.
- **Still wrong:** open sea from orbit is still bluer and lighter than the satellite photo's; the calm belts of the 5°
  wind grid cross the glint as straight dark bands (Step 6 brings finer wind).

![Before and now](docs/earthview-visuals/after-step-4-2026-12-29.jpg)

| | Do |
|---|---|
| 4.1 | **Sun on the sea** as a warm bright core with a soft skirt, broken by the wind field and by low cloud. Settle the cause first (§2, flaw 1) |
| 4.2 | **Sea colour**: greener shallows, less navy. Compare against the photo, not by eye |
| 4.3 | **City lights at 500 m** from NASA's Black Marble (same service) close in; today 2048 wide, which turns cities into blobs. It is a 2016 picture and must say so |
| 4.4 | **Night clouds lit by the real Moon**: the phase and position are already computed for SkyView. Full Moon silver, new Moon almost nothing |

**Done when:** the glint's centre is brighter and warmer than its edge and moves with the Sun; night
cloud brightness follows the Moon's phase. Control: today's constant level.

### Step 5 — close up (about 2 weeks)

**Built 2026-12-29.**

Software renderer; the pictures are real satellite data of 2026-12-28 and a planted cloud in the browser gate.

| | Before | Now |
|---|---|---|
| Grain of a moving view over low cloud (gate); a still view had 0.021 | 0.055 | 0.014 |
| How far a moving frame is from the settled picture, 120 km up (rms light) | 0.079 | 0.022 |
| Cloud window by day, 5° across | 2.0 km a pixel | 1.0 km |
| Ground between 45° and 0.3° across | one day's photograph, clouds and all | the clearest of four 8-day pictures |
| Overcast view from 45 km up | flat grey | rivers, valleys and towns at 120 m through a thin veil |

- **5.1** Each pixel now finds where its piece of cloud stood in the last frame and carries that value along, held to what
  the new frame shows round it. It works for pans, zooms and the planet's own turning. A still view also settles about
  twice as far. New data starts the averaging over, so an old picture does not linger. The strip along the horizon is not
  carried: it is redrawn while the view moves, as before.
- **5.2** NASA's 1 km daylight picture, at twice the infrared's size. At night the window stays at 2 km.
- **5.3** The ground is NASA's 8-day surface picture (500 m), the clearest look of the last four. So it has this winter's
  colours and snow line, but nothing newer than a week or two: fresh snow, smoke and floods are not in it. Its dates are
  in the detail readout. `?ground=daily` shows yesterday's photograph.
- **5.4** Cloud nearer than 100 km thins, to 12 % from 20 km, only where ground is behind it, and its shadow thins too. The
  readout says so. To give it something to uncover, the 30 m satellite tier now starts at 0.9° across instead of 0.3°
  (120 to 240 m a pixel, about 5 MB a view; not on phones or data saver).
- **Also fixed:** cloud came out in 20 km squares close up, because the map of ground brightness was read cell by cell. And
  the 30 m and 10 m ground was only drawn when the coarser picture had loaded.
- **Still wrong:** in persistently cloudy places (the Amazon in its wet season) specks of old cloud stay in the ground. In a
  slanted view the fine windows sit under the camera, not where it looks, so the far half stays coarse.

![Before and now](docs/earthview-visuals/after-step-5-2026-12-29.jpg)

| | Do |
|---|---|
| 5.1 | **Settle at once.** Start from a smoother pattern and reuse the last frame while the camera moves, so no mesh of dots is ever seen |
| 5.2 | **Sharper cloud under the camera**: the 1 km visible window by day, in the existing regional window |
| 5.3 | **No clouds in the ground.** Between about 45° and 0.3° across, the ground is yesterday's photograph, clouds included (§2, flaw 9). Use the cloud-free base map there, or a median of several days |
| 5.4 | **Fade out honestly.** Below about 100 km the picture has no more detail; thin the cloud so the ground, which is sharp to 10 m, shows |

**Done when:** the pixel-to-pixel noise of a moving view is under the still view's present level.
Terrain and ground imagery are in `EARTHVIEW_TERRAIN_ZOOM_PLAN.md`.

### Step 6 — weather layers worth looking at (2–3 weeks)

**Built 2026-12-29.** Software renderer; real GFS data of 28 December, real satellite cloud and rain.

| | Before | Now |
|---|---|---|
| Forecast grid behind temperature, wind, rain, pressure, model cloud | 5° (about 550 km) | 0.25° (28 km); 0.5° on phones |
| Pressure | one-pixel coloured lines on a 1° picture, no numbers, two marks on one trough, no low above 1006 hPa | even lines every 4 hPa, numbered, one H or L a system |
| Wind trails in view, 400 km against 3,000 km up (gate) | under 0.4 as many | the same, within 25 % |
| Rain | faint wash over the globe | its own colours, one scale for forecast and satellite |
| Aurora from the side | flat green shell | about 240 km tall: green foot, red top |

- **6.1** The forecast run we already collect twice a day is now also stored as whole-globe files, one per quantity and
  3-hour step (`scripts/climalytix_ingest/globe.py`), served by `/api/climalytix/globe`. Only what a switched-on layer
  needs is loaded: about 0.45 MB a file, two files a quantity for the moment on the clock (0.15 MB on phones). **It appears
  once the collection has run with this code**; until then, or if a file is missing, the page shows the 5° frame and the
  legend names what is drawn. `?globefield=0` is the old frame.
- **6.2** `js/pressure-lines.js`. Smoothing is 70 km everywhere (it was a number of cells, so four times narrower across at
  75° N). A mark needs to stand 3 hPa clear of its surroundings. About 0.4 s in the background worker. `?isobars=old`.
- **6.3** `js/wind-gpu.js`. Trails are born at random points of the screen, so they are even by construction, and move at one
  pace at every zoom: colour is the speed, and the page says so. `?wind=cpu`.
- **6.4** Forecast rain and NASA's half-hourly satellite rain (IMERG) are two choices under Colour. NASA's was 5 hours old on
  28 December; its time and age are in the tooltip. If NASA is down nothing is drawn.
- **6.5** `js/aurora-volume.js`. NOAA's map sets where and how strong; the folds and the heights of the colours are a display,
  from memory. `?aurora=shell`.
- **Found on the way:** with background workers off, pressure lines stopped after the first picture. Zooming out left the
  wind trails bunched in the middle for a few seconds. Both fixed and gated.
- **Still wrong:** two wind levels at once crowd a bright sky. The aurora costs a software renderer up to five times a plain
  frame when it fills the view; never timed on a graphics card. Cloud edges still show square steps near some coasts.

![The new layers](docs/earthview-visuals/after-step-6-2026-12-29.jpg)

| | Do |
|---|---|
| 6.1 | **The globe reads our own 0.25° forecast** (`EARTHVIEW_MARKET_LEADER_PLAN.md` Phase 1.1). Everything else here waits on it |
| 6.2 | **Isobars** as smooth, labelled lines; one H or L per system, never two touching |
| 6.3 | **Wind** at an even density at every zoom, moved to the graphics card (`EARTHVIEW_VISUAL_DIALIN_PLAN.md` §7) |
| 6.4 | **Rain** as its own colour layer: the forecast, with NASA's half-hourly satellite rain beside it. That was 6 hours old today, so it is a check on the past, not "now" |
| 6.5 | **Aurora** drawn as curtains with height, using the homepage's version (dial-in plan §8) |

### Step 7 — a frame that suits the picture — BUILT 2026-12-30

- **Readable over anything (7.1).** The cells still have no plate. They now turn down what is behind them to a fifth
  (`--ev-dim`), so black sky stays exactly black and only bright cloud is darkened. Judged harder than planned: the globe is
  painted pure white and every run of text is scored against its real pixels, in both site themes and on a phone, on a planted
  bad space-weather day (`tests/earth-readable.spec.js`). Before: 28 of about 530 labels were under 4.5 : 1, the worst 1.7,
  and with the turning-down off more than half fail. Now none. The test also found the feed warning in white on orange (2.4),
  and the privacy notice's "Reject" and "Accept" white on white in EarthView's light theme.
  **Corrected 2026-12-31:** the turning-down was a `backdrop-filter`, which Firefox never drew, and only Chromium was tested.
  It is a clear black background now, and the same test runs in Firefox.
- **One menu (7.2).** Storm Watch, Space Weather and Weather Analysis are its tabs Storms, Space and Data. A tab gets a dot
  while a hurricane-strength storm is out there or Kp is 5 or more.
- **Phones (7.3).** Under the site bar the screen is the planet. The strip above it went (the Space tab has the numbers), the
  toolbar's five buttons are the menu's five tabs, and a sheet leaves the top third free with the planet moved up into it.
- **Opening shot (7.4).** The camera stands 64° round from the point under the Sun (it was 40°), on the evening or morning
  side, whichever is nearer the reader. About 70 % of the disc is lit.
- **Also:** the stage ended 32 px below the fold on every desktop and now ends on it, and a second copy of the space-weather
  numbers that this would have uncovered is not shown.
- **Not checked:** a real phone, and what the blur and shade cost on a real graphics card.

![The new frame](docs/earthview-visuals/after-step-7-2026-12-30.jpg)

| | Do |
|---|---|
| 7.1 | **Text readable over anything**, keeping the cells transparent: a soft shade that follows the text and strengthens only over bright cloud |
| 7.2 | **Fold Storm Watch, Space Weather and Weather Analysis into the one menu** (already agreed) |
| 7.3 | **Phones**: planet first. Today the site bar, the space-weather strip and the clock stand above it |
| 7.4 | **Opening shot**: arrive with the day–night line in view instead of a full flat disc |

**Done when:** every label has a contrast of at least 4.5 over the brightest cloud in the survey views. *Met, over pure white.*

## 4. Order

| Order | Step | Why there |
|---|---|---|
| 1 | 0 | The phone fault is live; the survey is how the rest is judged |
| 2 | 1 | Largest visible error, and everything in 2, 4 and 5 is judged over it |
| 3 | 2 | Uses the new picture at once |
| 4 | 7.1, 3 | Short, and they remove what looks broken |
| 5 | 4, 5 | Need Steps 1 and 2 underneath |
| 6 | 6 | Biggest job; waits on the 0.25° fields |

About two to three months of steady work in all, on the guesses above. Each step ships by itself.

## 5. What it must not cost

- 60 frames a second on a mid-range laptop and 30 on a phone. **Neither has been measured** (0.3).
- The 3-D clouds still switch themselves off when a computer cannot keep up (`js/frame-governor.js`).
- The terrain shader is one texture short of the limit every browser guarantees (15 of 16). New cloud
  data shares an existing texture or goes in the cloud pass.
- More detail means more download: visible pictures only where the Sun is up, and never on data saver.

## 6. Rules

- Observed, modelled and invented are never drawn alike without the page saying which.
- A dead feed looks dead, never like clear sky.
- "Near-white under 15 %" and the other targets are chosen, not derived. If a better-looking picture
  misses one, change the target in this file and say why.

## 7. Decisions for the owner

1. **Realism or drama?** Recommended: true tones from space, the stronger 3-D relief as you get close.
2. **Freshness or completeness?** NOAA's composite is up to about 100 minutes old over Africa and
   Europe. Recommended: use it, and print the age.
3. **Opening shot**: full sunlit disc, or the day–night line (7.4)? Built with the line; one number in
   `js/earth-opening.js` changes it.

## 8. How the survey was made

`earth.html` in headless Chromium with live imagery through a local relay; the page's own test camera
(`__evTestPose`). 3-D frames with `?volumetric=1&cloud_quality=1&cloud_steps=24`. Blocked from the build
machine, so absent from the frames: the local 2 m weather and the regional wind. The 5° frame was the
page's own from 27 December. Nothing here has been seen on a graphics card.
