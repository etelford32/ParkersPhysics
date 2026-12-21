#!/usr/bin/env bash
# P0 throughput case, run INSIDE the cesm-kpg container:
#   run-p0.sh <case-name> <compset> <res> <stop_n days> [ntasks] [extra CAM_CONFIG_OPTS]
# Writes /work/runs/<case>.json with the image, source tag, layout and CIME's
# own timing numbers (model years per wall-clock day), so every throughput we
# quote can be traced to one run.
set -euo pipefail
# Input data comes by svn over HTTPS: CIME 5.6.32's default list tries ftp
# first and then crashes on a NoneType server (a CIME bug fixed in later tags),
# and an HTTPS-only proxy cannot carry ftp anyway.
CASE=$1 COMPSET=$2 RES=$3 STOP_N=$4 NTASKS=${5:-$(nproc)} CAMOPTS="${*:6}"
SRC=/work/cesm
CASEDIR=/work/cases/$CASE
mkdir -p /work/cases /work/runs /work/inputdata
rm -rf "$CASEDIR" /work/scratch/$CASE
$SRC/cime/scripts/create_newcase --case "$CASEDIR" --compset "$COMPSET" --res "$RES" \
  --machine kpg-container --compiler gnu --mpilib openmpi --run-unsupported
cd "$CASEDIR"
./xmlchange NTASKS=$NTASKS,NTHRDS=1,ROOTPE=0
./xmlchange STOP_OPTION=ndays,STOP_N=$STOP_N,REST_OPTION=never,DOUT_S=FALSE
[ -n "$CAMOPTS" ] && ./xmlchange --append CAM_CONFIG_OPTS="$CAMOPTS"
# Optional extra xmlchange settings (P0_XMLCHANGE="A=b,C=d"). FW2000climo in
# CESM 2.1.3 points SSTICE_DATA_FILENAME at atm/cam/sst/f2000.waccm-mam3_*.nc,
# which does not exist on NCAR's server (that file is a WACCM initial state
# under atm/waccm/ic/): the WACCM P0 run gives it the 2000 climatological SST
# that FWsc2000climo uses.
[ -n "${P0_XMLCHANGE:-}" ] && ./xmlchange "$P0_XMLCHANGE"
# Optional per-case namelist additions, committed beside this script.
[ -f /work/user_nl/$CASE.cam ] && cat /work/user_nl/$CASE.cam >> user_nl_cam
./case.setup
./preview_namelists > /dev/null
# CIME verifies every downloaded file against NCAR's inputdata_checksum.dat,
# which lives only on the ftp tree (the svn server has none, and CIME 5.6.32
# then stops after one file). ftp.cgd.ucar.edu serves the same file over
# HTTPS, so fetch it into the run directory first and let CIME check md5s.
T0=$(date +%s)
RUNDIR=$(./xmlquery RUNDIR --value); mkdir -p "$RUNDIR"
curl -sSf --max-time 300 -o "$RUNDIR/inputdata_checksum.dat.raw" \
  https://ftp.cgd.ucar.edu/cesm/inputdata_checksum.dat
python3 - "$RUNDIR" "$SRC" <<'PYC'
import sys; sys.path.insert(0, sys.argv[2] + '/cime/scripts/lib')
from CIME.case.check_input_data import _reformat_chksum_file
_reformat_chksum_file(sys.argv[1] + '/inputdata_checksum.dat', sys.argv[1] + '/inputdata_checksum.dat.raw')
PYC
./check_input_data --download --chksum --protocol svn \
  --server https://svn-ccsm-inputdata.cgd.ucar.edu/trunk/inputdata
T1=$(date +%s)
./case.build 2>&1 | tail -3; T2=$(date +%s)
# CIME 5.6.32's --no-batch submit reports "No result from jobs" even after a
# successful run; trust CaseStatus instead.
./case.submit --no-batch 2>&1 | tail -3 || true; T3=$(date +%s)
grep -q "case.run success" CaseStatus || { echo "RUN FAILED"; exit 1; }
TIMING=$(ls -t timing/cesm_timing.* | head -1)
python3 - "$CASE" "$COMPSET" "$RES" "$STOP_N" "$NTASKS" "$CAMOPTS" $T0 $T1 $T2 $T3 "$TIMING" <<'PY'
import json, re, sys, subprocess
case, comp, res, stop, nt, opts, t0, t1, t2, t3, timing = sys.argv[1:]
txt = open(timing).read()
def num(pat):
    m = re.search(pat, txt); return float(m.group(1)) if m else None
out = dict(case=case, compset=comp, res=res, stop_days=int(stop), ntasks=int(nt),
  cam_config_opts=opts, source_tag='release-cesm2.1.3',
  input_download_s=int(t1)-int(t0), build_s=int(t2)-int(t1), run_wall_s=int(t3)-int(t2),
  model_years_per_day=num(r'Model Throughput:\s+([\d.]+)\s+simulated_years/day'),
  model_cost_pe_hrs_per_year=num(r'Model Cost:\s+([\d.]+)\s+pe-hrs/simulated_year'),
  init_s=num(r'Init Time\s+:\s+([\d.]+) seconds'),
  run_s=num(r'Run Time\s+:\s+([\d.]+) seconds'),
  cpu=subprocess.run(['sh','-c',"grep -m1 'model name' /proc/cpuinfo | cut -d: -f2"],capture_output=True,text=True).stdout.strip(),
  timing_file=timing)
json.dump(out, open(f'/work/runs/{case}.json','w'), indent=1); print(json.dumps(out, indent=1))
PY
