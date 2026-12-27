# Chicxulub on CESM — the HPC reconstruction plan

Status: **PLANNED, nothing built** (2026-12-21). Owner's choice, the same day:
run the reconstruction on CESM on real HPC, not a small model on this machine.
Companion to `CHICXULUB_PLAN.md` (the page and its browser kernels) and to the
Gannon pattern (`GANNON_SIMULATION_DESIGN.md`, `swmf/Dockerfile`,
`HINDCAST_DATABASE_STANDARD.md`): an established model runs OFFLINE in a
container, its output is BAKED into a replay bundle, the page plays it back and
scores it. The page never runs the model.

Every claim below carries one of three marks, as everywhere on the page:
**[search]** confirmed in a search result quoting the source, **[memory]**
written from memory and unchecked, **[measured]** computed here.

---

## 1. What "deterministic" means here

- CESM is BIT-REPRODUCIBLE on the same machine, compiler, and processor layout
  [memory]. A run is therefore pinned by: model tag, compset, grid, every
  namelist and boundary file (sha-pinned), machine, compiler, PE layout. That
  pin is the run's frozen configuration (`hc-std` style id, §6).
- It is still a MODEL. The impact's own numbers (how much dust, soot, sulfur,
  water, where and how high) are uncertain by factors of 10–1000, and the
  climate's internal variability is real. So the headline is an ENSEMBLE:
  forcing members × a few initial-condition members (CAM's `pertlim`
  perturbation [memory]) — each member deterministic, the spread the honest
  uncertainty.
- Never call one member "the" reconstruction.

## 2. How the air and the planet were different 66 Ma ago

These are the boundary conditions a 66 Ma run needs. The page's own kernels
already carry some of them; the rest must come from published sets.

| Condition | 66 Ma | Source | Mark |
|---|---|---|---|
| Continents, ocean gateways, topography, bathymetry | Different: open Tethys and Central American seaway, closed Southern Ocean passages, Western Interior Seaway mostly gone, higher sea level | A palaeo-DEM. The plate model on the page (`data/paleo/`, Müller 2019) gives CRUST, not shorelines or heights, so it cannot be the boundary file | [memory] |
| Atmospheric CO₂ | ~400–1000 ppm (proxies disagree) | Ensemble over the proxy range | [memory] |
| Solar constant | 0.57 % fainter than today | Gough's law, L = L₀/(1 + 0.4(1 − t/t☉)), the same law `js/exoplanet/stellar.js` uses | [measured] |
| Day length | ~23.5 h (~372 days a year at ~70 Ma, from rudist shells, de Winter et al. 2020) | Changing CAM's rotation rate is a code change, not a namelist; published paleo runs often keep today's | [memory] |
| Orbit (eccentricity, obliquity, precession) | Not knowable in phase at 66 Ma (orbital solutions lose phase before then) | Two or three orbits spanning the range, not one | [memory] |
| Ice sheets | None | — | [memory] |
| Vegetation | No grasslands; forests to the poles | Prescribed land cover from a published Maastrichtian set | [memory] |
| Ocean | Warm deep ocean (much warmer than today) | Needs a long spin-up (§4, P2): the deep ocean takes thousands of model years to settle | [memory] |

The NCAR group's Cretaceous CESM boundary set (topography, greenhouse gases,
vegetation, solar constant) is the natural starting point: it is what their
2025 K-Pg soot runs used [search: Hu, Tabor & Bardeen, CESM PAWG 2025 slides].
Getting it (and, ideally, their spun-up restart files) from the authors or
NCAR's data archive is the cheapest path by far — see §7 decision 3.

## 3. Which model configuration

- **CESM 2.1.x with WACCM4 + CARMA aerosols on Cretaceous boundary conditions**
  — exactly what the published K-Pg runs use (Hu, Tabor & Bardeen 2025: CESM
  2.1.3, WACCM4, CARMA [search]; Bardeen et al. 2017 PNAS and Tabor et al. 2020
  GRL with the same model family [search]). WACCM is a high-top atmosphere
  with full chemistry (the ozone loss after the soot clears is in it) and CARMA
  is a sectional aerosol model (dust, soot and sulfate grains settle, coagulate
  and are heated by sunlight, i.e. self-lofting is SOLVED, not dialled as on
  our page).
- Releases are reachable from here (`git ls-remote` on ESCOMP/CESM lists
  `release-cesm2.1.3 … 2.1.5`, `release-cesm2.2.x`, `cesm3_0_beta11`
  [measured, 2026-12-21]). Pin **release-cesm2.1.3** first so the first run
  REPRODUCES a published one; move to 2.1.5 only once that reproduction holds.
- CESM3 is still beta (tags `cesm3_0_beta*`) — not for a headline run.
- Resolution: ~2° atmosphere with a ~1° ocean is the paleo norm [memory].
  Higher resolution buys little here: the forcing is global and the
  uncertainty is in the forcing, not the grid.

## 4. Phases

**P0 — toolchain, on this machine (no HPC yet). DONE 2026-12-21 (§5): CAM6,
CAM6 + CARMA, and WACCM6 with specified and with full chemistry all built,
ran and were timed.** A `cesm-kpg/` container on
the `swmf/` pattern (multi-stage, gfortran + OpenMPI + NetCDF/PnetCDF, CIME
machine file for a generic Linux box). Gate: an out-of-the-box coarse test case
(a few model days, a low-resolution atmosphere-only compset) builds and runs,
and its throughput is MEASURED. Needs network access to CESM's input-data
server (not yet allowed; see §7). Output: the measured cost per model-year,
which turns §5 into a real budget.

**P1 — reproduce a published run.** Same tag, same boundary set, same soot
injection as one of Tabor et al. 2020's cases. Gate: our surface-temperature
and sunlight curves match theirs within their own reported variability. This is
the step that earns the right to call anything else a reconstruction — the
Gannon equivalent of SWMF matching GRACE-FO.

**P2 — the 66 Ma control climate.** Reuse the authors' spun-up restart if we
can get it (§7). Otherwise spin up: a short atmosphere/slab-ocean run to check
the boundary set, then the fully coupled deep-ocean spin-up (the expensive part,
thousands of model years [memory]). The control must match Maastrichtian proxy
temperatures BEFORE any impact is run.

**P3 — the impact ensemble.** Branch from the control at the moment of impact.
Forcing comes FROM THE PAGE'S OWN KERNELS where they exist (one source of
truth): dust mass and sizes (`js/chicxulub/atmosphere.js` `VOLATILES`, Senel
2023's 0.8–8 µm), the ejecta re-entry pattern that sets WHERE material enters
the upper atmosphere (`scene-model.js` fragments), injection heights; soot,
sulfur and water from the published ranges (15 000 Tg of soot is "the amount
estimated to be present at the Cretaceous-Paleogene boundary" in Bardeen et al.
2017's abstract [search: UCAR library record], their runs spanning up to
~70 000 Tg [search]; sulfur 67 ± 39 Gt measured in boundary rocks (Rodiouchkina et al. 2025, read) against 325 ± 130 Gt simulated (Artemieva & Morgan 2017) — run both, they do not overlap). Members: dust
only, soot only, sulfur only, all three, × low/central/high amounts, × 2–3
initial conditions. Each member is a frozen config.

**P4 — bake and play.** A Python post-processor (xarray) turns monthly output
into a compact replay bundle: zonal means and coarse maps of surface
temperature, sunlight at the surface, aerosol optical depth by species, ozone,
precipitation and sea ice, 0–30 years. Large files go to R2 (the archive
pattern); the page gets a manifest. The stage's 66 Ma globe (plan §T) plays it,
and a new step on the page shows the curves with the ensemble spread.

**P5 — the scorecard, both ways.**
- *Against the record:* sea-surface cooling at K-Pg sections (TEX86 cooling of
  several °C, Vellekoop et al. 2014 [memory]), the duration of the
  photosynthesis shutdown, the soot layer's global deposition (the 2025 slides
  use it as their test [search]), and the published runs themselves.
- *Against our own browser kernels:* the GCM becomes the ORACLE for
  `dust-column.js` / `dust-zonal.js` (darkness, clearing time, stratospheric
  warming, the latitude pattern). That finally answers the 15-year-lifetime
  question the page has carried since plan §N: if CESM's self-lofting holds the
  dust up and our dial does not, the dial was the missing physics.

## 5. Cost — MEASURED in P0 (2026-12-21, `cesm-kpg/results/`)

P0 ran on this session's machine: 4 cores of an Intel Xeon VM, the
`cesm-kpg` container, `release-cesm2.1.3`, 1.9°×2.5° (`f19_f19_mg17`),
`F2000climo` (CAM6, prescribed ocean), 4 MPI tasks. CIME's own timing files are
committed beside the figures.

| Case | Core-hours per simulated year | Simulated years per day on 4 cores | Seconds per model day |
|---|---|---|---|
| CAM6 alone (`p0-cam6-f19`, 5 days) | **193** | 0.50 | 477 (atmosphere 96 %) |
| CAM6 + CARMA `meteor_impact`, dust radiatively active (`p0-carma-impact`, 3 days) | **273** | 0.35 | ~700 |
| WACCM6 specified chemistry, `FWsc2000climo`, default output (`p0-waccm-sc`, 2 days) | **418** | 0.23 | 1 030 |
| WACCM6 specified chemistry, short output list (`p0-waccm-sc-lean`, 2 days) | **406** | 0.24 | 1 002 (atmosphere 98 %) |
| WACCM6 full chemistry, `FW2000climo`, short output list (`p0-waccm-full-lean`, 2 days) | **1 213** | 0.08 | 2 991 (atmosphere 99 %) |

![P0 cost](cesm-kpg/results/p0-cost.png)

What follows from that, and what does NOT yet:
- CARMA's 42 size-bin tracers cost +41 % on CAM6 — measured.
- **WACCM6 full chemistry costs 6.3× CAM6 and 3.0× WACCM6 with specified
  chemistry — measured.** Against published numbers (Gettelman et al. 2019,
  ~1°, NCAR's machines [search]): WACCM6 ~7× CAM6 (Danabasoglu et al. 2020
  quote ~22 700 core-hours per year) and specified chemistry ~4× cheaper than
  full (their table: 5 700 vs 21 000–30 000). Our ratios sit just below
  theirs. Our absolute numbers are ~19× smaller: 1.9° has a quarter of the
  columns of 1° (both use a 30-minute step); the rest is machine, layout and
  scaling, not separated here.
- **Output is a few per cent:** WACCM6's default history (hundreds of 3-D
  fields) costs 3 % over a nine-field list (418 vs 406).
- **Full chemistry does not fit in 15 GB.** Four ranks were OOM-killed at
  ~4 GB each, two ranks at ~8 GB each, and a nine-field output list did not
  change that: the memory is the model, not its output. With a 12 GB swap file
  it started (peak ≈ 13.2 GB RAM + 2.4 GB swap) and the timed part was CPU-bound
  (0 % I/O wait; ~100 MB swapped back in over 100 minutes), so its timing is the
  model's. Plan **≥ 4 GB per rank** on the HPC target (a 1° run needs more).
- **Two configurations were tried and abandoned, recorded so nobody retries
  them blind:** WACCM6 at 4°×5° (no `GBXAR` on CESM 2.1.3's 4×5 topography
  file; with the old orographic gravity-wave scheme instead, the FV dynamics
  failed with crossing Lagrangian levels within 12 steps from the old CESM1
  initial state), and `FW2000climo` as shipped: its `SSTICE_DATA_FILENAME`
  names `atm/cam/sst/f2000.waccm-mam3_*.nc`, which does not exist on NCAR's
  server (that file is a WACCM initial state in `atm/waccm/ic/`) — `run-p0.sh`'s
  `P0_XMLCHANGE` gives it the 2000 climatological SST that `FWsc2000climo` uses.
- **WACCM4 + CARMA soot, RUN 2026-12-21** (`FW4madHIST` + `-carma=bc_strat`,
  NCAR's `waccm_carma_bc_2013_cam4` initial state: 5.00 Tg of black carbon over
  India–Pakistan, half of it below 229 hPa ≈ 10 km, none above 100 hPa
  [measured: in the file]; 5 days from 2013-01-01, 4 ranks, f19, user_nl in
  `cesm-kpg/user_nl/p0-soot-*.cam`). Cost **734 core-hours per simulated year**
  [measured: CESM timing file], 3.8× CAM6 and ~2.7× CAM6 + CARMA `meteor_impact`,
  peak ~8.7 GB. What the model did, with nothing tuned [measured:
  `cesm-kpg/results/p0-soot-results.json`]: **the soot lifted itself** — half of
  it above 61.5 hPa (≈ 19 km) after 120 h, 66 % above 100 hPa and 37 % above
  50 hPa, 10 % above 10.7 hPa (≈ 31 km); 4.71 Tg still airborne (6 % rained or
  settled out). The rise comes in DAYLIGHT STEPS: the 6-h records that span
  night over India are flat (42–48, 66–72, 90–96, 108–114 h) — sunlight heating
  the black carbon is the lift, the signature of self-lofting. This is the
  mechanism the K-Pg soot runs depend on, reproduced by the toolchain we would
  use; it is PRESENT-DAY Earth with a 5 Tg (not 15 000 Tg) load and is never a
  Chicxulub result. The matching no-soot control (same file, SOOT01 = 0,
  `cesm-kpg/zero-soot.py`) RAN 2026-12-22 (754 core-hours per simulated year
  [measured]; the first attempt was killed by a machine restart at step 23 and
  rerun from the start). Soot − control, with nothing tuned [measured:
  `cesm-kpg/results/p0-soot-results.json`]: on the last day the zonal-mean
  sunlight heating peaks at **+12.7 K/day** near 10.7 hPa over 6.6°S, the
  stratosphere is **up to +7.9 K warmer** (43 hPa, 21.8°N) with the warming
  confined above the tropopause, and the GLOBAL-mean surface sunlight is
  **−10.3 W/m²** on the last day — concentrated over South and South-East Asia
  and the western Pacific (−150 to −200 W/m² in the darkest cells); away from
  the plume the difference is weather noise of both signs. Rendered by
  `cesm-kpg/render/` (volumetric globe + a meridional curtain that also draws
  the model's WMO tropopause and, with `?field=heat|dT`, the soot − control
  heating and temperature; drawing optics and exaggeration printed on every
  frame). Measured on the renders: from space the 5 Tg plume over India is
  optically thick and draws as a sheet; the model's ground darkening seen from
  space is lost in the terminator — the 2-D sunlight map shows it better.
  **THE SAME PLUME WITH MORE SOOT (2026-12-22, `cesm-kpg/scale-soot.py`).** The
  starting soot ×10 (50 Tg) CRASHED at step 164 of 240 (82 h) with
  `te_map: Lagrangian levels are crossing` after chemistry-solver failures —
  the instability Bardeen et al. 2017 had to engineer around at K-Pg loads
  [record: `cesm-kpg/results/p0-soot-x10-crash.txt`]. Rerun with 32 dynamics
  substeps per physics step and a remap every 2 (`fv_nsplit`/`fv_nspltrac`/
  `fv_nspltvrm` = 32/16/16: the same 112.5 s between remaps as their 128/8 —
  their code changes were NOT made) it ran the full 5 days (1 128 core-hours
  per simulated year [measured]). Against the SAME no-soot control (which ran
  with the default 8/2/2 — Bardeen reports the setting barely moved their
  control; disclosed), nothing tuned [measured:
  `cesm-kpg/results/p0-soot-x10-results.json`, `p0-soot-loads.png`]: ten times
  the soot does NOT loft ten times as well — the share above 100 hPa after
  114 h is **30 %** (5 Tg: 66 %) and the level with half the soot above it
  stays at **~230 hPa, ending at 267** (5 Tg: rose to 62 hPa), while its top
  tenth still climbs to 20 hPa; zonal-mean heating peaks at **45.5 K/day**
  (1.2 hPa), warming **+22 K**, global surface sunlight **−25.6 W/m²**. The
  likely reason is SELF-SHADING (the top of an optically thick plume takes the
  sunlight and heats; the soot below it is in its shadow) — inferred from the
  heating map, not separately tested. Loads ×100 and ×1000 and a WACCM6 +
  CARMA `meteor_impact` run at 15 000 Tg (Bardeen-style: global, tropopause
  Gaussian, fractal soot with coagulation) are queued with the same
  substeps.
- **The ensemble, re-estimated (NOT measured as one run):** WACCM6 full
  chemistry + CARMA ≈ 1 213 + CARMA's cost. CARMA added 80 core-hours a year to
  32-level CAM6; scaled by levels (70/32) that is ~175, so **~1 400 core-hours
  per simulated year** at 1.9° [estimate]. 24 members × 15 years × 1 400 ≈
  **500 000 core-hours** (an ACCESS "Accelerate" or NCAR university-allocation
  scale request [memory]); specified chemistry would be ~600 × 360 ≈ 220 000,
  but it cannot destroy ozone, which is one of the results. The deep-ocean
  spin-up (P2) is not in either.
- Per-core speed on an HPC node will differ from this VM; the core-hour
  figure is the portable one, and P1's first job is to re-measure on the
  target machine.

**Determinism, measured:** the impact branch was run twice from scratch (fresh
build, same container, same 4-task layout); the dust field of all 13 output
records was **bit-for-bit identical** (`repeat_bitwise_identical: true`). The
control branch, with no injection, has no dust beyond CARMA's 1.5×10⁻³⁹ kg/kg
floor.

**What the test showed physically (present-day Earth, NOT a reconstruction):**
2×10¹⁵ kg of dust (the page's `VOLATILES` estimate) put into the column over
Chicxulub in the first hour, with Toon et al. 2012's vertical shape (half at the
ground, half about the tropopause — written for a 1 km impact, not for
Chicxulub's worldwide ballistic re-entry): the airborne mass peaks at
1.70×10⁶ Tg in the first six hours and is
0.64×10⁶ Tg after three days (the ground-level half
falls out first); the plume rides the westerlies across the Atlantic and
reaches the 40 km model top within three days; on day 3 the surface beneath it
is dark by day (impact/control sunlight ratio reaches 0) and the global-mean
surface sunlight is -13.7 W/m² below the control. The
difference map also shows small changes everywhere: the two branches' weather
has started to diverge — the reason P3 needs initial-condition members.

**Three upstream breakages P0 had to work around (all in `cesm-kpg/`):**
GitHub retired its Subversion bridge, so the tag's COSP2 external is cloned by
git at the same tag (`fetch-cesm.sh`); CIME 5.6.32 crashes on its own ftp
fallback and on the svn server's missing checksum list, so input data comes by
svn over HTTPS and the checksum list from ftp.cgd.ucar.edu over HTTPS
(`run-p0.sh`); gfortran 11 needs `-fallow-argument-mismatch
-fallow-invalid-boz` for CESM 2.1's Fortran (`cime/config_compilers.xml`). Of
the 72 input files the f19 case needed, 19 had an entry in NCAR's checksum list
and passed; 53 have no entry (CIME then cannot verify them).

**A finding for P3:** CESM 2.1.3 already ships Bardeen's CARMA
`meteor_impact` model (dust + soot, 21 bins each, an emission box, mass and
time window in the namelist) — the impact forcing does not have to be written,
only given Chicxulub's injection (global re-entry, not one column) and
radiatively active optics (`carma_do_optics`, which P0 used).

## 6. Storage and naming (follow `HINDCAST_DATABASE_STANDARD.md`)

- Event id `kpg-chicxulub-66ma`; each member a frozen config id with every
  input sha-pinned.
- Raw model output stays OFF the repo (HPC scratch → R2). The repo holds the
  run configs, the post-processor, the baked bundle and the scorecard JSON,
  each with a `--check`.
- The page reads only the bundle, never a live run — like every hindcast page.

## 7. Decisions that are the owner's

1. **Where it runs.** Options: an NSF ACCESS research allocation (free, needs a
   proposal), an NCAR allocation through a university partner, or a commercial
   cloud HPC cluster (pay per core-hour, available now). P0 runs here either
   way.
2. **How far to go.** Reproduce one published run (P1) as a first headline, or
   commit to the full ensemble (P3).
3. **Ask the authors.** The NCAR K-Pg group's boundary files and spun-up
   restarts would save the most expensive phase. Contacting them is an outreach
   decision.
   MEASURED 2026-12-21: NCAR's data-archive entries for Bardeen et al. 2017 and
   Tabor et al. 2020 are LIBRARY records of the papers (resource type
   `publication`, a homepage link only) — no model output, boundary files or
   restarts are published there, so the authors are the route to them.
4. **Network access for P0–P1.** `data.ucar.edu` and `www.cesm.ucar.edu` were
   allowed on 2026-12-21; CESM's input-data server will also need allowing
   before P0 can run a case.

## 8. What this plan does NOT change

The page's browser kernels stay as they are: fast, gated, and honest about
their limits. CESM output is added beside them and scored against them, never
pasted over them.
