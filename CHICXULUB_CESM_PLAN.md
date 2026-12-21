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

**P0 — toolchain, on this machine (no HPC yet).** A `cesm-kpg/` container on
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
~70 000 Tg [search]; sulfur from the target's evaporites [memory]). Members: dust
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

## 5. Cost — to be MEASURED in P0

No number is written here until P0 measures one. What is known to dominate
[memory]: WACCM costs several times CAM per model year; the deep-ocean
spin-up dwarfs the impact runs unless a published restart is reused; an
ensemble of ~20–30 members × 10–30 years each is the impact-phase bill.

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
