#!/usr/bin/env python3
"""Make the CONTROL starting state for the WACCM4 soot test: a byte copy of
NCAR's 5 Tg soot initial file with SOOT01 set to zero and nothing else
changed. Usage: zero-soot.py <in.nc> <out.nc>"""
import shutil, sys
from netCDF4 import Dataset
src, dst = sys.argv[1], sys.argv[2]
shutil.copyfile(src, dst)
with Dataset(dst, 'r+') as d:
    d['SOOT01'][:] = 0.0
    d.history = (getattr(d, 'history', '') + '\nSOOT01 set to 0 by cesm-kpg/zero-soot.py (control branch)').strip()
print('wrote', dst)
