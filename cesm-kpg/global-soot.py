#!/usr/bin/env python3
"""Make a GLOBAL soot starting state for the WACCM4 test, laid out the way the
published K-Pg run did it (Bardeen et al. 2017, PNAS, methods: "we place it in
a Gaussian distribution centered on the local tropopause"; read 2026-12-22 on
PMC5594694): NCAR's 5 Tg India–Pakistan file with SOOT01 replaced by the same
mass per square metre in EVERY column, distributed in height as a Gaussian
centred on that column's own tropopause, scaled to a chosen total. Nothing
else in the file changes.

  global-soot.py <in.nc> <out.nc> <total-Tg> [<sigma-km>=2]

The tropopause is the WMO lapse-rate rule on the file's own temperatures (the
same rule as bake-soot-view.py). The Gaussian's WIDTH is not in the paper's
text and is OUR choice (default 2 km) — say so wherever the run is shown. The
paper also put the soot in over 24 h, added coarse soot near the surface and
water vapour, and used fractal soot optics; none of that is done here. Their
runs used modern continents and composition, as this file does."""
import shutil, sys
import numpy as np
from netCDF4 import Dataset
src, dst, tg = sys.argv[1], sys.argv[2], float(sys.argv[3])
sig = float(sys.argv[4]) * 1e3 if len(sys.argv) > 4 else 2000.0
G, P0, R, R_D = 9.80616, 1e5, 6.37122e6, 287.04
shutil.copyfile(src, dst)
with Dataset(dst, 'r+') as d:
    T = d['T'][0].astype('f8'); ps = d['PS'][0].astype('f8')
    hyai, hybi = d['hyai'][:].astype('f8'), d['hybi'][:].astype('f8')
    hyam, hybm = d['hyam'][:].astype('f8'), d['hybm'][:].astype('f8')
    lat = d['lat'][:].astype('f8'); nlon = d.dimensions['lon'].size
    pi = hyai[:, None, None] * P0 + hybi[:, None, None] * ps[None]
    pm = hyam[:, None, None] * P0 + hybm[:, None, None] * ps[None]
    dp = pi[1:] - pi[:-1]
    dz = R_D * T / G * np.log(pi[1:] / pi[:-1])
    zi = np.concatenate([np.cumsum(dz[::-1], axis=0)[::-1], np.zeros((1,) + ps.shape)])
    zm = 0.5 * (zi[1:] + zi[:-1])                                 # mid-level heights, top → bottom
    # WMO tropopause per column (bottom → top search)
    z, t, p = zm[::-1], T[::-1], pm[::-1]
    lapse = -(t[1:] - t[:-1]) / np.maximum(z[1:] - z[:-1], 1.0) * 1e3
    ztp = np.full(ps.shape, np.nan)
    for a in range(ps.shape[0]):
        for b in range(ps.shape[1]):
            for k in range(lapse.shape[0]):
                if p[k + 1, a, b] > 5e4 or lapse[k, a, b] > 2.0: continue
                top = min(np.searchsorted(z[:, a, b], z[k, a, b] + 2000.0), lapse.shape[0])
                if z[top, a, b] - z[k, a, b] <= 0: continue
                if -(t[top, a, b] - t[k, a, b]) / (z[top, a, b] - z[k, a, b]) * 1e3 <= 2.0:
                    ztp[a, b] = 0.5 * (z[k, a, b] + z[k + 1, a, b]); break
    miss = np.isnan(ztp).mean()
    ztp = np.where(np.isnan(ztp), np.nanmedian(ztp), ztp)
    dl = lat[1] - lat[0]
    band = np.sin(np.deg2rad(np.clip(lat + dl / 2, -90, 90))) - np.sin(np.deg2rad(np.clip(lat - dl / 2, -90, 90)))
    area = (2 * np.pi * R**2 / nlon * band)[:, None] * np.ones((1, nlon))
    w = np.exp(-0.5 * ((zm - ztp[None]) / sig) ** 2) * dz              # layer share of each column's soot
    w /= w.sum(axis=0, keepdims=True)
    per_m2 = tg * 1e9 / area.sum()                                     # kg/m2, the same in every column
    qn = w * per_m2 * G / dp
    d['SOOT01'][0] = qn
    tot = (qn * dp / G * area).sum() / 1e9
    d.history = (getattr(d, 'history', '') + f'\nSOOT01 spread globally to {tg:g} Tg as a Gaussian (sigma {sig/1e3:g} km) on each column\'s WMO tropopause by cesm-kpg/global-soot.py').strip()
lat2 = np.broadcast_to(lat[:, None], ztp.shape)
print(f'wrote {dst}: {tot:.1f} Tg, sigma {sig/1e3:g} km; tropopause {np.median(ztp[np.abs(lat2)<15])/1e3:.1f} km tropics, '
      f'{np.median(ztp[np.abs(lat2)>60])/1e3:.1f} km poleward of 60; {miss*100:.1f}% of columns had none (median used); '
      f'max mixing ratio {qn.max():.3e} kg/kg')
