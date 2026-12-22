#!/usr/bin/env python3
"""Make a LARGER-LOAD starting state for the WACCM4 soot test: a byte copy of
NCAR's 5 Tg soot initial file with SOOT01 multiplied by a factor and nothing
else changed — same plume shape, same place, same particle size, more mass.
Usage: scale-soot.py <in.nc> <out.nc> <factor>
This is a scaling experiment on present-day Earth, NOT a Chicxulub run: the
K-Pg soot was global and came from fires worldwide, not one plume over India."""
import shutil, sys
from netCDF4 import Dataset
src, dst, k = sys.argv[1], sys.argv[2], float(sys.argv[3])
shutil.copyfile(src, dst)
with Dataset(dst, 'r+') as d:
    d['SOOT01'][:] = d['SOOT01'][:] * k
    d.history = (getattr(d, 'history', '') + f'\nSOOT01 multiplied by {k:g} by cesm-kpg/scale-soot.py').strip()
print('wrote', dst, 'x', k)
