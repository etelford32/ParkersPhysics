# SEA_FLOOR_EARTH_PLAN.md — measuring the sea floor of planet Earth

> Status 2026-11-30: **S5 (the survey simulator) BUILT** — see §3 S5 "MEASURED".
> Status 2026-11-30: **S4 (the ship instrument: real multibeam, ray bending, swath) BUILT** — see §3 S4 "MEASURED". CSB was probed and NOT ingested (below).
> Status 2026-11-30: **S3 (gravity → depth, scored by hold-out) BUILT** — see §3 S3 "MEASURED". 
> Status 2026-11-29: **S1 (the globe + dives on SRTM15+, R2 archive) and S2 (coverage) BUILT** — owner
> decisions: R2 for the 15″ archive; S1 and S2 together. The 28 site windows deliberately stay on ETOPO1
> for now (moving them re-measures every trench fit — the next S1 step). S3–S7 are planned. Everything
> under "§2 measured" was probed from this environment on 2026-11-29. Read `CLAUDE.md`'s Sea Floor row and
> `data/seafloor/SOURCES.md` first — this plan extends that page and must keep every rule there.

## 0. The idea in one paragraph

Today `sea-floor.html` shows 28 places and a 0.25° globe from **ETOPO1 (2008)** via AWS Terrain
Tiles. The upgrade turns it into an instrument that answers the real question — *how do we measure
the floor of an ocean nobody can see, how much of it have we actually measured, and what would it
take to measure the rest?* Three instruments measure the sea floor, and the page should run all
three on real data and score them against each other:

1. **The ship** — sound down, echo back (single-beam, multibeam, crowdsourced, Deep Argo floats that
   touch bottom). Accurate to metres, covers a strip ~3–5× the depth wide, and has touched only a
   minority of the ocean.
2. **The satellite** — the sea surface bulges over seamounts by metres because their mass pulls water
   toward them; altimeters measure that surface, which gives gravity, which gives **predicted**
   depth. Covers everything, but blurred: nothing much smaller than ~2π × depth survives.
3. **The grid** — the fusion of the two (SRTM15+ / GEBCO), with a per-cell record of which
   instrument each depth came from.

The page's job is to keep those three honest: every depth it draws says which instrument it came
from and how wrong it could be.

## 1. What the page already has (keep it)

- Relief globe (`js/seafloor/globe.js`), dive-anywhere through `/api/climalytix/dem`, 28 baked sites,
  WOD temperature casts + adiabat, UNESCO-1983 seawater, echo sounder (straight rays), trench
  flexure (one- and two-thickness, age + sediment corrected, checked against Garcia 2019 / Zhang
  2018), plates (PB2002) and slabs (Slab2) through the Inner Earth kernels.
- Every rule in CLAUDE.md's Sea Floor row stands: depth is a grid not a survey; temperature only where
  an instrument went; no cast ⇒ no temperature; analytic picking; one dishonest number (vertical
  exaggeration), printed and removable.
- NOTE on the screenshot that prompted this plan: the "Flat map" panel is the old site picker further
  down the page; the globe is the first panel. §S6 merges the two (the flat map becomes a projection
  of the globe, not a second map).

## 2. Data ledger — MEASURED reachable 2026-11-29

| Source | What it is | Host (reachable) | Size / access | Use |
|---|---|---|---|---|
| **SRTM15+ V2.7** (Tozer et al. 2019; V2.7 Apr 2025, SWOT-improved predicted depth, Deep Argo soundings) | global 15″ topo/bathy, the base of GEBCO | `topex.ucsd.edu/pub/srtm15_plus/` | 6.1 GB netCDF-4, chunks 128×129 deflate+shuffle, **byte ranges accepted** | replaces ETOPO1 everywhere |
| **SID_V2.7** | per-15″-cell SOURCE ID: which cruise / dataset, 0 = predicted from gravity | same | 254 MB, same chunking; `sid_filelist_metadata` (1.2 MB) maps id → source | **the coverage map** — "where humans have measured" |
| **Sandwell & Smith global gravity V34.1** (Sep 2026) | free-air gravity, vertical gravity gradient (curv), deflections, **grav_error** | `topex.ucsd.edu/pub/global_grav_1min/` | ~600 MB netCDF each, 1′ | the satellite instrument (§S3) |
| **NOAA DCDB multibeam** | raw/processed multibeam by ship and cruise | `noaa-dcdb-bathymetry-pds` S3 (`mb/ships/<ship>/…`) | per-cruise files; format per ship (MB-System) — **probe first** | real swaths (§S4) |
| **NOAA DCDB crowdsourced (CSB)** | single-beam points from volunteer vessels, CSV by day | same bucket, `csb/csv/YYYY/MM/DD/` | KB–MB CSVs | real tracks, the easy first ingest |
| **WOD casts** (already used) | T/S profiles | `noaa-wod-pds` S3 | ranges | sound-speed profiles for ray bending |
| **Seton 2020 age**, **GlobSed** (already used), **PB2002**, **Slab2** | | earthbyte / repo | | layers on the globe |
| **USGS earthquakes** | live feed | `earthquake.usgs.gov` | | submarine quakes on the globe |

BLOCKED 2026-11-29 (do not plan on them): gebco.net, download.gebco.net, ncei.noaa.gov, ngdc,
gmrt.org, seabed2030.org, emodnet, pangaea, zenodo, argo.ucsd.edu, ifremer. SRTM15+ V2.7 is the
direct base of GEBCO_2025, so losing GEBCO costs little. **Licence of SRTM15+ / the gravity grids is
NOT yet confirmed** — read the full README and record it in `data/seafloor/SOURCES.md` before any
bake ships (first task of S1).

## 3. Phases

Each phase ships on its own, with a PURE kernel, a node gate against an independent oracle, a
negative control, and a browser gate — the house rule.

### S1 — A better grid: SRTM15+ V2.7 replaces ETOPO1

- `scripts/build-seafloor-srtm15.py`: read chunk offsets with h5py ONLY (the WOD-casts pattern),
  fetch chunks by HTTP Range from one thread, inflate + unshuffle ourselves; sha-pin the file by its
  ETag/length + a per-chunk checksum list; `--check`.
- Products: (a) the world grid at **1/16°** (the repo budget: ~2.6 MB gz est. — measure), (b) the 28
  site windows at 15″ (4× finer than today), (c) a **tile pyramid at 15″** for dives anywhere.
- **DECISION FOR THE OWNER: where the pyramid lives.** 15″ global ocean ≈ 7 GB raw int16 — not the
  repo. Options: R2 (as Climalytix does; needs the `R2_*` secrets, which are on Vercel) behind
  `/api/seafloor/tile`, or keep reading AWS Terrain Tiles for dives (ETOPO1-grade) and only bake
  SRTM15 for windows. Recommended: R2.
- Gate: every baked cell equals the netCDF value read by an independent path (netCDF4 library on a
  sample of chunks); ETOPO1-vs-SRTM15 differences at the 28 sites reported, not tuned.

### S2 — The coverage map: how much of the sea floor have we measured?

- Bake SID_V2.7 to a 15″ → 1′ **measured fraction** grid (share of 15″ cells inside each 1′ cell with a
  non-predicted source) + the class of source (multibeam / single-beam / Deep Argo / other compilation),
  decoded from `sid_filelist_metadata` — the decoding rule is the hard part; gate it on cruises
  whose type is stated in the metadata.
- PURE `js/seafloor/coverage.js`: area-weighted (true cell area, half cells at the poles — the
  seafloor-age rule) measured fraction for the world, each ocean, each depth band (0–200 m, shelf,
  slope, abyss, hadal), each latitude band.
- **The headline number is OURS, computed, with its definition printed** (a 15″ cell "counts" if any
  sounding touched it — a coarser cell inflates the fraction; the page shows the number at 15″, 1′
  and 5′ to make that visible). The often-quoted Seabed 2030 share (~¼ as recalled) is a
  comparison row, `verified: false`, never a target.
- Globe layer "What has been measured": measured cells lit, predicted cells dimmed — the most
  important picture on the page.

### S3 — The satellite instrument: predict depth from gravity ourselves

- Bake gravity V34.1 + VGG + grav_error at 1′ for the site windows (and a coarse world grid).
- PURE `js/seafloor/gravity-depth.js`: the classical linear transfer (Parker's series to first
  order; Smith & Sandwell 1994 band-pass): gravity → topography via 2πGΔρ·e^(−2πkd) inverted in a
  band, regional depth from the measured soundings. Every constant FROM MEMORY ⇒ `verified: false`
  until checked (the flare-realism rule).
- **Scored, not believed:** inside a window, hide the multibeam cells (SID), predict them from
  gravity, and score ours vs SRTM15's predicted surface vs the truth. Report RMS per depth band.
  Harper & Sandwell's 138 m (from the V2.6 README) is the comparison.
- The teaching instrument: a slider for a seamount's size and depth → the sea-surface bump in cm,
  the gravity anomaly in mGal, and whether the altimeter could resolve it — the same kernel.
- Negative controls: no upward continuation (predicts a sharp floor from a blurred signal: must
  fail the holdout), wrong density contrast sign.

**S3 MEASURED (2026-11-30)**, 27 site windows (Molloy skipped: past 80°N), 75 560 held-out
ship-measured 2′ cells in 21 scoreable windows: pooled RMS **525 m** from gravity vs **747 m** from the
soundings alone vs **521 m** with gravity used WITHOUT downward continuation. Block-bootstrap verdicts:
vs soundings-alone 18 ahead / 3 level / 0 behind; vs no-continuation 1 ahead / 17 level / 3 behind. The
continuation demonstrably recovers small planted seamounts (σ 3–8 km; the gate) but is LEVEL on these
trench windows, whose error is dominated by features too large for it to matter — recorded, not tuned.
The Argentine Basin gains nothing (thick sediment). One bug found and fixed on the way: reflection
padding to a power of two left a seam that the continuation amplified (exact inverse recovered 4 % of a
planted relief); the pad is now exactly 2n with a Bluestein FFT.
Next for S3: score at SHORT wavelengths only (where continuation should win), a local (moving-window)
scale S, and the 15″ R2 archive for dives anywhere.

### S4 — The ship instrument: real soundings, real swaths

- First ingest **CSB** (CSV, trivial): `scripts/build-seafloor-csb.py` keeps tracks crossing each
  site window; residual vs the grid per sounding (shows how a grid smooths what a sounder saw).
- Then **multibeam**: probe `mb/ships/` for formats; ingest one well-documented cruise per site
  (start with a single deep cruise over Mariana/Kermadec). If the formats need MB-System, run it in
  the bake (Actions), never the browser.
- Upgrade `sounder.js`: **ray bending** through the cast's sound-speed profile (Snell on layered
  c(z), the same UNESCO c) — straight rays are the negative control; at 60° beam angle refraction
  moves the footprint by percent of depth, which is exactly why survey ships drop sound-speed probes.
- Swath physics: width = 2·d·tan(θmax) capped by the absorption-limited range at the sonar
  frequency (Francois–Garrison absorption, `verified: false` until checked) — 12 kHz deep-water vs
  300 kHz shallow systems.
- Replay a survey: the ship's track crosses the globe, the swath paints measured cells.


**MEASURED (S4 built 2026-11-30).**
- **Which cruise is the source's own answer**: SRTM15+'s source list names the cruise behind each
  measured cell (`<CRUISE>.cm`) and those names are NCEI's bucket directories (`mb/ships/<ship>/<cruise>/`),
  so each site's cruise is the one SRTM15+ credits most within ±0.5° — no search, no guess.
- **The decoder is held to MB-System, file by file**: MB-System format 71 record version V4 (worked out
  from the bytes) must reproduce each file's `.inf` good / null / flagged beam counts EXACTLY, its depth
  limits to 2 quanta, and ≥ 99 % of pings' outer beams must land on the `.fnv` swath edges to 3 distance
  quanta (typically 5–40 cm). Two edge conventions exist in the archive (sonar-flagged 129 beams count
  in EX1502L2's `.fnv`; 65-flagged ones do not in TN309/AR23-01/HLY17TB) and the file passes by either,
  recorded. The older `nn` record version is REFUSED (7 cruises). 12 of 28 sites, 1 098 files, 58.5 M
  good beams; 1 098 accepted of 1 121 tried (the 23 refused have `.fnv` navigation that differs from the beams, or too few pings in the `.fnv`).
- **Ship against grid on the same 15″ cell**: where SRTM15+ credits the cruise, median 0–2 m, robust
  spread 1.5–24 m (the gridding's own error). Cells SRTM15+ marks `predicted` (source 0) that the cruise
  DID map agree on average (|median| < 20 m) but scatter more than the credited cells at EVERY site with
  ≥ 100 such cells (11 of 11; e.g. Izu–Bonin ±52 vs ±9 m) — a 'predicted' cell next to ship data still
  carries the soundings through the gridding, which S2's coverage numbers do not credit.
- **Ray bending** (`swath.js traceRay`, exact arcs on the column's linear layers) agrees with brute-force
  quadrature; straight-ray processing at 60° to 6 km is wrong by tens of metres (negative control).
- **The range model FAILED on real swaths, recorded**: Lambert + Francois–Garrison absorption (from
  memory), fitted on each cruise's shallow half, predicts the deep half's outer angle to 2–15° rms and
  beats spreading alone on 0 of 8 cruises. Operator angle limits and the nadir echo (absent from Lambert)
  govern; the archive records neither. The page says so per site. Do not tune it to win.
- **CSB was probed, not ingested**: the crowdsourced CSV is trivial to read but organised by day with no
  geographic index, and is overwhelmingly coastal; finding deep-site tracks needs a scan of the whole
  archive. Left for S7's provider.

### S5 — The plan to measure the rest: a survey simulator (centrepiece)

- PURE `js/seafloor/survey.js`: given the unmeasured cells from S2 and the swath law from S4, the
  ship-days to cover each depth band (lawnmower lines, overlap fraction, transit from port, ship
  speed), then fleet-years for the whole ocean. Every assumption is a slider and is printed.
- Modes on the globe: (a) draw a survey line → swath, days, newly measured km²; (b) "Map the Earth"
  — choose a fleet (research vessels, uncrewed surface vessels, Deep Argo floats) and watch the
  measured fraction grow over simulated years; (c) priority map — unmeasured AND where the
  satellite's predicted depth is least certain (grav_error × depth).
- Comparisons quoted, not fitted: published fleet-year estimates are `verified: false` rows.
- Gate: the coverage integral equals swath × track length on flat floors (identity); a lawnmower
  pattern leaves no gap when overlap ≥ 0; a deeper band needs fewer lines (swath ∝ depth).


**MEASURED (S5 built 2026-11-30).**
- **What is left**, from S2's coverage grid placed at the 0.25° world depths (`scripts/build-seafloor-survey.mjs`,
  `--check`): 314 M km² unmeasured deeper than 200 m; the ocean and measured totals equal the 15″ bake's
  (to 2e-4 / 0.015 %), while the per-band split differs from the 15″ bands because a 0.25° mean depth
  is not a 15″ depth (both printed in `survey-inputs.json`).
- **The swath law is the ships', not a sonar's rating**: swath width ÷ depth from the S4 cruises' own pings —
  12 kHz ≈ 3.0 at 3–4.5 km falling to ≈ 2.3–2.5 at 7–9.5 km; 30 kHz 1.9 → 0.5 (a strong range limit).
  No cruise sailed shallower than 3 km, so 24 % of the unmeasured deep area — and, because a swath
  there is narrow, 80 % of the SHIP TIME — is on a HELD width, said on the page. That is the weakest part
  of the answer; a shallow-water cruise in the bake is the next step. Four cruises whose sonar the archive does not name and the towed MR1 are left out.
- **Ship-years**: ~610 bare (no overlap, no transit, surveying all year) and ~1 550 with the default
  assumptions (10 % overlap, 10 kn, 200 days a year, 25 % transit) — against the commonly quoted ~350
  (Mayer et al. 2018, from memory, `verified: false`), the difference being mostly the swath: ~2.5 × depth
  achieved vs the wider figures plans assume. Not fitted, quoted.
- **Priority** = unmeasured × gravity error (Sandwell & Smith V34.1's own error grid, baked at 0.25° by
  `scripts/build-seafloor-survey-grav.py`) × depth: a ranking, labelled so. The grid agrees with the site
  windows' own error plane (max of 2×2 vs mean of 15×15, median ratio in [1, 1.6], gated).
- The fleet timeline and the "plan at year N" globe layer take the bands deepest-first (most km² per day)
  and, inside a band, the highest-priority cells first — that order is an assumption and the key says so.
  Deep Argo floats are not a platform (they map no floor) and the page says why.

### S6 — The globe, up to the standard of the other pages

- Reuse, never fork: EarthView's physically-lit surface kernel (`js/earth-surface-light.js` — opt in
  like earth.html does), the regional-LOD pattern (`js/cloud-regional.js` / `planRegionalDetail` idea:
  stream finer tiles only for the footprint), the shared `js/selection-reticle.js`, the tile-pyramid
  rules from `js/mars-tiles.js` (frozen catalogue, no passthrough URL).
- Layers panel (one at a time for fills): depth, measured coverage, gravity, VGG, seafloor age
  (Seton world grid — `js/earth-interior/seafloor-age.js`, its ONE ramp), sediment, plate boundaries
  + velocities, Slab2 in 3D (the `slab-layer.js` glass-crust view), live submarine quakes
  (`live-quakes.js`), submarine volcanoes (volcano engine, `EarthVolcanoLayer`), casts/Argo points.
- The flat map becomes the globe's equirectangular projection toggle (one camera model, one pick).
- Deep time: a scrubber that runs the ocean floor back with `js/deep-time/` (age grid + rotations) —
  floor older than the age shown is drawn as not-yet-made (the deep-time rule).
- Camera: the page may start a flight, it may not hold the camera (house rule); dive keeps the
  trench-axis approach.

### S7 — Integration: one sea-floor provider for every page

- `js/seafloor/provider.js` + `/api/seafloor/depth?lat&lon`: `depthAt` returning
  `{ depthM, source: 'measured'|'predicted'|'interpolated', sigmaM, grid: 'SRTM15+V2.7' }`.
- Consumers: Climalytix coast card (shelf depth for shoaling — today it has none), Chicxulub (66 Ma
  water depth via deep-time), NEO impact/tsunami, EarthView ocean mode, Glacier Watch calving fronts.
- Registered in `js/pipeline-registry.js`; dead store ⇒ 200 + `freshness:'expired'`, never a 5xx.

## 4. Order and first PR

1. S1 licence check + SRTM15 bake for the 28 windows and the 1/16° world (no R2 needed yet).
2. S2 coverage map — the headline and the most important picture.
3. S6 globe layers (coverage, gravity, age, quakes) on the new grid.
4. S3 gravity inversion with the holdout score.
5. S4 CSB, ray bending, then multibeam.
6. S5 survey simulator.
7. S7 provider + consumers.

## 5. Questions for the owner

- R2 for the 15″ pyramid (recommended) — OK to add `/api/seafloor/tile`?
- Start with S1+S2 as one PR, or S2 first on the existing grid?
- Should "Map the Earth" (S5) be the page's opening view, or the coverage globe?
