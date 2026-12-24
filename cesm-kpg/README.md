# cesm-kpg — CESM for the Chicxulub reconstruction

Phase P0 of `CHICXULUB_CESM_PLAN.md`: build CESM 2.1.3 in a container, run it,
and MEASURE what it costs. Nothing here is a reconstruction yet: the test
cases run on PRESENT-DAY Earth.

| File | What it is |
|---|---|
| `Dockerfile` | The toolchain only (gfortran 11, OpenMPI, NetCDF, Python for plots). |
| `fetch-cesm.sh` | Checks out `release-cesm2.1.3` and every component it pins, with the two infrastructure patches it now needs (header). |
| `cime/` | CIME machine and compiler files for the container (`--machine kpg-container`). |
| `run-p0.sh` | One case: create, fetch input data (verified against NCAR's checksum list where it has an entry), build, run, record timing to `runs/<case>.json`. |
| `user_nl/` | Per-case namelist additions (the CARMA impact branch and its control). |
| `plot-p0.py` | The P0 figures and `p0-results.json`, from CESM's own history files. |
| `results/` | What P0 measured (figures + JSON), committed. |

## Running it

```bash
docker build --network host -t cesm-kpg:p0 cesm-kpg        # add certs/*.crt behind a TLS proxy
cesm-kpg/fetch-cesm.sh /data/cesm                           # needs svn-ccsm-models.cgd.ucar.edu
docker run --rm -v /data/cesm:/work/cesm -v /data/inputdata:/work/inputdata \
  -v /data/scratch:/work/scratch -v /data/cases:/work/cases -v /data/runs:/work/runs \
  -v $PWD/cesm-kpg/user_nl:/work/user_nl:ro -v $PWD/cesm-kpg/run-p0.sh:/work/run-p0.sh:ro \
  cesm-kpg:p0 /work/run-p0.sh p0-cam6-f19 F2000climo f19_f19_mg17 5 4
```

WACCM6 (P0, 2026-12-21): `FWsc2000climo` runs as above. `FW2000climo` needs
`-e P0_XMLCHANGE='SSTICE_DATA_FILENAME=$DIN_LOC_ROOT/atm/cam/sst/sst_HadOIBl_bc_1.9x2.5_2000climo_c180511.nc'`
(the compset names an SST file that is not on NCAR's server) and more than
15 GB of memory at 1.9° on 4 ranks — on a 15 GB machine add a swap file; the
start-up peak sits in it and the timed part stays CPU-bound. Costs and the
chart (`plot-p0-cost.py results/` → `results/p0-cost.png`) are in
`CHICXULUB_CESM_PLAN.md` §5.

WACCM4 + CARMA soot (P0, 2026-12-21): `FW4madHIST`, `-carma=bc_strat`, 5 days
from `RUN_STARTDATE=2013-01-01` with `user_nl/p0-soot-impact.cam` (NCAR's 5 Tg
India–Pakistan initial state) and `p0-soot-control.cam` (the same file with the
soot zeroed by `zero-soot.py`). Then, in the container:
`plot-soot.py <soot-run> <control-run|-> <out> <ic-file>` (charts + numbers;
`-` = soot-only) and `bake-soot-view.py <ic-file> render/data <soot-run>
[<control-run>]` (the render volume, git-ignored). `python3 -m http.server`
at the repo root, then `node render/shoot.mjs <dir> http://localhost:8765
curtain:102` (stills: `view:hours[:exag[:height][:extra-query]]`, e.g. `curtain:102:30::field=heat`, views
hero / limb / curtain / wide) or `node render/animate.mjs <out.mp4> curtain 0
120 1` (set `PW_CHROMIUM` to a Chromium binary if Playwright's own is absent).
The renderer computes no physics: concentration is the model's SOOT01 × air
density, drawn heights are exaggerated and the drawing optics are assumed —
both printed on every frame.

More soot: `scale-soot.py <ic> <out> <factor>` multiplies the starting soot, and
`user_nl/p0-soot-x10|x100|x1000.cam` carry the dynamics substeps (32/16/16) a
50 Tg plume needs (it crashed without them). Bake each load into its own
folder (`render/data/x10`, with its `plot-soot.py` results copied in as
`soot-stats.json`) and draw it with `?set=x10` (e.g.
`curtain:120:30::set=x10`); `compare-soot-loads.py <out-dir> "5 Tg=a.json"
"50 Tg=b.json" …` charts the loads against each other.

Hosts it needs: github.com, svn-ccsm-models.cgd.ucar.edu (CARMA and chem_proc
source), svn-ccsm-inputdata.cgd.ucar.edu (input data by svn over HTTPS) and
ftp.cgd.ucar.edu (the checksum list, over HTTPS).
