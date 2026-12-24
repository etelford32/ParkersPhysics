#!/usr/bin/env bash
# Fetch CESM release-cesm2.1.3 with every component pinned by Externals.cfg.
#
# TWO PATCHES, both forced by upstream infrastructure, neither changes physics:
#  1. COSP2 is listed as `svn` from github.com/CFMIP/COSPv2.0/tags/ — GitHub
#     shut down its Subversion bridge in January 2024, so that URL no longer
#     answers. We clone the SAME tag (v2.1.4cesm) by git and copy its src/,
#     which is exactly what the svn path pointed at (CESM 2.1.5 made the same
#     switch). cosp2 is then marked not-required so checkout_externals does not
#     try the dead URL again.
#  2. CARMA and chem_proc still come from NCAR's svn-ccsm-models server by
#     svn — that host must be reachable.
# Usage: fetch-cesm.sh <dest-dir>
set -euo pipefail
DEST=${1:?dest dir}
TAG=release-cesm2.1.3
COSP_TAG=v2.1.4cesm
git clone -q --depth 1 -b "$TAG" https://github.com/ESCOMP/CESM.git "$DEST"
cd "$DEST"
./manage_externals/checkout_externals || true   # stops at cosp2 (patch 1)
python3 - <<'PY'
import re
p = 'components/cam/Externals_CAM.cfg'; s = open(p).read()
blk = re.search(r'\[cosp2\][^\[]*', s).group(0)
open(p, 'w').write(s.replace(blk, blk.replace('required = True', 'required = False')))
PY
tmp=$(mktemp -d)
git clone -q --depth 1 -b "$COSP_TAG" https://github.com/CFMIP/COSPv2.0 "$tmp/cosp"
rm -rf components/cam/src/physics/cosp2/src
mkdir -p components/cam/src/physics/cosp2
cp -r "$tmp/cosp/src" components/cam/src/physics/cosp2/src
./manage_externals/checkout_externals
for c in cism clm pop; do (cd components/$c && ../../manage_externals/checkout_externals -e Externals_*.cfg); done
./manage_externals/checkout_externals -S
