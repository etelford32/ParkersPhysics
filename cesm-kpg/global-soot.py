#!/usr/bin/env python3
"""Make a GLOBAL soot starting state for the WACCM4 test: NCAR's 5 Tg
India–Pakistan file with SOOT01 replaced by the same TOTAL VERTICAL SHAPE spread
evenly over the planet (the same mass per square metre in every column, level
by level), scaled to a chosen total. Nothing else in the file changes.

  global-soot.py <in.nc> <out.nc> <total-Tg>

Why: the K-Pg soot came from fires worldwide and the published CESM runs put it
in globally; one plume over India is not that. The vertical shape is NCAR's
own plume's (its mass in each model layer as a share of the total) — no
injection height is invented here. Spreading it uniformly is OUR choice and is
said so wherever the run is shown. Present-day Earth, so still not a
reconstruction: the 66 Ma geography, CO2 and ocean are not in this file."""
import shutil, sys
import numpy as np
from netCDF4 import Dataset
src, dst, tg = sys.argv[1], sys.argv[2], float(sys.argv[3])
G, P0, R = 9.80616, 1e5, 6.37122e6
shutil.copyfile(src, dst)
with Dataset(dst, 'r+') as d:
    q = d['SOOT01'][0].astype('f8'); ps = d['PS'][0].astype('f8')
    hyai, hybi = d['hyai'][:].astype('f8'), d['hybi'][:].astype('f8')
    lat = d['lat'][:].astype('f8'); nlon = d.dimensions['lon'].size
    dp = (hyai[1:, None, None] - hyai[:-1, None, None]) * P0 + (hybi[1:, None, None] - hybi[:-1, None, None]) * ps[None]
    dl = lat[1] - lat[0]
    band = np.sin(np.deg2rad(np.clip(lat + dl / 2, -90, 90))) - np.sin(np.deg2rad(np.clip(lat - dl / 2, -90, 90)))
    area = (2 * np.pi * R**2 / nlon * band)[:, None] * np.ones((1, nlon))
    layer_kg = (q * dp / G * area).sum(axis=(1, 2))            # the plume's mass per layer
    share = layer_kg / layer_kg.sum()
    per_m2 = share * tg * 1e9 / area.sum()                      # kg/m2 per layer, the same in every column
    qn = per_m2[:, None, None] * G / dp
    d['SOOT01'][0] = qn
    tot = (qn * dp / G * area).sum() / 1e9
    d.history = (getattr(d, 'history', '') + f'\nSOOT01 spread globally to {tg:g} Tg with the plume\'s own vertical shape by cesm-kpg/global-soot.py').strip()
print(f'wrote {dst}: {tot:.1f} Tg; layers holding 90% of it: {int((np.cumsum(np.sort(share)[::-1]) < 0.9).sum()) + 1}; max mixing ratio {qn.max():.3e} kg/kg')
