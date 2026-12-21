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

Hosts it needs: github.com, svn-ccsm-models.cgd.ucar.edu (CARMA and chem_proc
source), svn-ccsm-inputdata.cgd.ucar.edu (input data by svn over HTTPS) and
ftp.cgd.ucar.edu (the checksum list, over HTTPS).
