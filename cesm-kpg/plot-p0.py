#!/usr/bin/env python3
"""P0 figures from the CARMA meteor_impact toolchain test (run in the container).

  plot-p0.py <impact-run-dir> <control-run-dir> <out-dir> [<impact-repeat-dir>]

Reads tape 2 (6-hourly MEANS; a record stamped t is the mean over the six
hours ENDING at t) of an impact branch and its no-injection control, and draws:
  p0-dust-maps.png    dust column at four times on the model's own land mask
  p0-dust-zonal.png   zonal-mean dust density against height, last time
  p0-dust-budget.png  airborne dust against time
  p0-sunlight.png     surface sunlight, impact minus control (the effect with
                      the weather cancelled: same start, same model, same layout)
With a repeat directory it also reports whether a second run of the impact
branch reproduced the first bit for bit (determinism, plan §1).
Every number is CESM's own output; only the colour scales are chosen here.
"""
import glob, sys, os, json
import numpy as np
import netCDF4 as nc
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.colors import LogNorm, TwoSlopeNorm

imp_dir, ctl_dir, out = sys.argv[1:4]
rep_dir = sys.argv[4] if len(sys.argv) > 4 else None
os.makedirs(out, exist_ok=True)

def load(d):
    fs = sorted(glob.glob(os.path.join(d, '*.cam.h1.*.nc')))
    assert fs, 'no tape-2 files in ' + d
    ds = [nc.Dataset(f) for f in fs]
    cat = lambda v: np.concatenate([x[v][:] for x in ds])
    return ds[0], cat

d0, I = load(imp_dir)
_, C = load(ctl_dir)
lat = d0['lat'][:]; lon = d0['lon'][:]
land = d0['LANDFRAC'][0]
time = I('time')
hours = time * 24
hyai, hybi, p0 = d0['hyai'][:], d0['hybi'][:], float(d0['P0'][:])
g = 9.80616; R = 6.37122e6
ps = I('PS')
pi = hyai[None, :, None, None] * p0 + hybi[None, :, None, None] * ps[:, None]
col = (I('CRDUSTMR') * np.diff(pi, axis=1)).sum(axis=1) / g          # kg/m2
dlat = lat[1] - lat[0]
band = np.sin(np.deg2rad(np.clip(lat + dlat / 2, -90, 90))) - np.sin(np.deg2rad(np.clip(lat - dlat / 2, -90, 90)))
cell = 2 * np.pi * R**2 / len(lon) * band
airborne_kg = (col * cell[None, :, None]).sum(axis=(1, 2))
wmean = lambda f: (f * cell[None, :, None]).sum(axis=(1, 2)) / (cell.sum() * len(lon))

BG = '#0b1120'; FG = '#d7deea'
plt.rcParams.update({'figure.facecolor': BG, 'axes.facecolor': BG, 'savefig.facecolor': BG,
  'text.color': FG, 'axes.labelcolor': FG, 'xtick.color': FG, 'ytick.color': FG,
  'axes.edgecolor': '#3a4660', 'font.size': 11})
L2 = np.where(lon > 180, lon - 360, lon); o = np.argsort(L2)
TAG = 'CESM 2.1.3 · CAM6 + CARMA meteor_impact · toolchain test on PRESENT-DAY Earth, not a reconstruction'

def basemap(ax):
    ax.contourf(L2[o], lat, land[:, o], levels=[0.5, 2], colors=['#2a3346'])
    ax.plot(-89.5, 21.4, marker='+', color='#7fd4ff', ms=12, mew=2)
    ax.set_xlim(-180, 180); ax.set_ylim(-90, 90); ax.set_aspect('equal')
    ax.set_xticks(range(-180, 181, 60)); ax.set_yticks(range(-90, 91, 30))

at = lambda h: int(np.argmin(np.abs(hours - h)))
picks = [at(h) for h in (6, 24, 48, 72)]

# 1. dust maps
vmax = col[picks].max(); norm = LogNorm(vmin=vmax * 1e-5, vmax=vmax)
fig, axs = plt.subplots(2, 2, figsize=(13, 7.2), constrained_layout=True)
for ax, i in zip(axs.flat, picks):
    basemap(ax)
    m = ax.pcolormesh(L2[o], lat, np.ma.masked_less(col[i][:, o], vmax * 1e-5), norm=norm, cmap='magma', shading='auto')
    ax.set_title(f'{hours[i]-6:.0f}–{hours[i]:.0f} h after injection (6-h mean)', color=FG)
fig.colorbar(m, ax=axs, shrink=0.8, label='dust column (kg/m², log scale)')
fig.suptitle(TAG + '\n2×10¹⁵ kg of dust (the page\'s estimate) put into the column over Chicxulub in the first hour', color=FG, fontsize=12)
fig.savefig(os.path.join(out, 'p0-dust-maps.png'), dpi=110)

# 2. zonal mean against height (contourf: Z3 varies by column, so no cell edges are invented)
i = picks[-1]
zm = I('CRDUSTMD')[i].mean(axis=-1) * 1e3                         # g/cm3 -> kg/m3
zz = I('Z3')[i].mean(axis=-1) / 1e3
lo = zm.max() * 1e-5
lev = np.logspace(np.log10(lo), np.log10(zm.max()), 16)
fig, ax = plt.subplots(figsize=(9, 4.6), constrained_layout=True)
cs = ax.contourf(np.broadcast_to(lat, zz.shape), zz, np.clip(zm, lo, None), levels=lev, norm=LogNorm(lo, zm.max()), cmap='magma')
ax.set_ylim(0, 42); ax.set_xlabel('latitude (°)'); ax.set_ylabel('height (km)')
ax.axhline(zz.max(), color='#7fd4ff', ls=':', lw=1); ax.text(-88, zz.max() - 2.2, 'model top', color='#7fd4ff', fontsize=9)
ax.set_title(f'zonal-mean dust density, {hours[i]-6:.0f}–{hours[i]:.0f} h')
cb = fig.colorbar(cs, label='kg/m³ (log)', ticks=[t for t in (1e-8, 1e-7, 1e-6, 1e-5, 1e-4, 1e-3, 1e-2) if lo <= t <= zm.max()])
cb.ax.set_yticklabels([f'1e{int(np.log10(t))}' for t in cb.get_ticks()])
fig.savefig(os.path.join(out, 'p0-dust-zonal.png'), dpi=110)

# 3. budget
fig, ax = plt.subplots(figsize=(7.5, 3.8), constrained_layout=True)
ax.plot(hours[1:], airborne_kg[1:] / 1e15, color='#f0a54a', lw=2, marker='o', ms=3)
ax.axhline(2.0, color='#7fd4ff', ls='--', lw=1); ax.text(hours[-1], 2.0, ' injected', va='center', color='#7fd4ff')
ax.set_xlabel('hours after injection (6-h means)'); ax.set_ylabel('airborne dust (10⁶ Tg)')
ax.set_ylim(0, 2.2); ax.set_title('airborne dust in the model')
fig.savefig(os.path.join(out, 'p0-dust-budget.png'), dpi=110)

# 4. sunlight at the surface: impact minus control
fsds_i, fsds_c = I('FSDS'), C('FSDS')
dF = fsds_i - fsds_c
day = slice(at(54), at(72) + 1)                                   # the third day
dmap = dF[day].mean(axis=0)
ratio = np.where(fsds_c[day].mean(axis=0) > 5, fsds_i[day].mean(axis=0) / fsds_c[day].mean(axis=0), np.nan)
fig, axs = plt.subplots(1, 2, figsize=(14, 4.4), constrained_layout=True)
basemap(axs[0])
lim = float(np.nanpercentile(np.abs(dmap), 99.9))
m = axs[0].pcolormesh(L2[o], lat, dmap[:, o], cmap='RdBu_r', norm=TwoSlopeNorm(0, -lim, lim), shading='auto')
fig.colorbar(m, ax=axs[0], label='W/m²', shrink=0.9)
axs[0].set_title('surface sunlight, impact − control, day 3 mean')
gi, gc = wmean(fsds_i), wmean(fsds_c)
axs[1].plot(hours[1:], gc[1:], color='#9aa7bd', lw=2, label='control (no dust)')
axs[1].plot(hours[1:], gi[1:], color='#f0a54a', lw=2, label='impact branch')
axs[1].set_xlabel('hours after injection'); axs[1].set_ylabel('global-mean surface sunlight (W/m²)')
axs[1].legend(facecolor=BG, edgecolor='#3a4660', labelcolor=FG); axs[1].set_title('global mean, 6-h means')
fig.suptitle(TAG, color=FG, fontsize=11)
fig.savefig(os.path.join(out, 'p0-sunlight.png'), dpi=110)

res = dict(hours=[round(float(h), 1) for h in hours],
  airborne_Tg=[round(float(a) / 1e9) for a in airborne_kg],
  global_fsds_impact=[round(float(x), 2) for x in gi], global_fsds_control=[round(float(x), 2) for x in gc],
  day3_min_ratio=float(np.nanmin(ratio)), day3_global_dF=float(wmean(dF[day].mean(axis=0, keepdims=True))[0]),
  max_dust_top_km=float(zz.max()))
if rep_dir:
    _, Rr = load(rep_dir)
    a, b = I('CRDUSTMR'), Rr('CRDUSTMR')
    res['repeat_bitwise_identical'] = bool(a.shape == b.shape and np.array_equal(a.view(np.uint32), b.view(np.uint32)))
    res['repeat_max_abs_diff'] = float(np.abs(a - b).max())
json.dump(res, open(os.path.join(out, 'p0-results.json'), 'w'), indent=1)
print(json.dumps({k: v for k, v in res.items() if not isinstance(v, list)}, indent=1))
