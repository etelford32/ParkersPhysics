#!/usr/bin/env python3
"""Figures from the WACCM4 + CARMA bc_strat soot test (run in the container).

  plot-soot.py <soot-run-dir> <control-run-dir> <out-dir> <soot-initial-file>

The soot branch starts from NCAR's own 5 Tg India–Pakistan initial state (the
one CESM 2.1.3's waccm_carma_bc_2013_cam4 use case names); the control starts
from the same file with SOOT01 set to zero (zero-soot.py) and nothing else
changed. Tape 2 holds 6-hourly MEANS (a record stamped t is the mean over the
six hours ENDING at t). Draws:
  p0-soot-maps.png     soot column at the start and three later times
  p0-soot-lofting.png  zonal-mean soot against pressure at the same times
  p0-soot-rise.png     how high the soot is and how much is airborne, by time
  p0-soot-heating.png  zonal-mean sunlight heating and temperature, soot − control
  p0-soot-sunlight.png surface sunlight, soot − control
and p0-soot-results.json. Every number is CESM's own output or a sum of it;
only the colour scales and the 7 km scale height on the right-hand axes (a
LABEL, not used in any number) are chosen here. Present-day Earth: this is the
toolchain's test of self-lofting soot, NOT a Chicxulub run.
"""
import glob, sys, os, json
import numpy as np
import netCDF4 as nc
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.colors import LogNorm, TwoSlopeNorm

imp_dir, ctl_dir, out, ic_file = sys.argv[1:5]
os.makedirs(out, exist_ok=True)

def load(d):
    fs = sorted(glob.glob(os.path.join(d, '*.cam.h1.*.nc')))
    assert fs, 'no tape-2 files in ' + d
    ds = [nc.Dataset(f) for f in fs]
    return ds[0], (lambda v: np.concatenate([x[v][:] for x in ds]).astype('f8'))

d0, I0 = load(imp_dir)
assert d0['time'].units.startswith('days since 2013-01-01'), d0['time'].units
# the t = 0 record (zero-width bounds) repeats the starting state: keep records after it.
# A record's stamp is the END of its 6-h mean.
keep = I0('time') > 0
I = lambda v: I0(v)[keep]
HAVE_CTL = ctl_dir != '-'
if HAVE_CTL:
    _, C0 = load(ctl_dir); keepC = C0('time') > 0; C = lambda v: C0(v)[keepC]
n = min(len(I('time')), len(C('time'))) if HAVE_CTL else len(I('time'))
lat = d0['lat'][:].astype('f8'); lon = d0['lon'][:].astype('f8')
land = d0['LANDFRAC'][0]
hours = I('time')[:n] * 24                                    # record end, hours after start
hyai, hybi = d0['hyai'][:].astype('f8'), d0['hybi'][:].astype('f8')
hyam, hybm = d0['hyam'][:].astype('f8'), d0['hybm'][:].astype('f8')
p0 = float(d0['P0'][:]); g = 9.80616; R = 6.37122e6
dlat = lat[1] - lat[0]
band = np.sin(np.deg2rad(np.clip(lat + dlat / 2, -90, 90))) - np.sin(np.deg2rad(np.clip(lat - dlat / 2, -90, 90)))
cell = 2 * np.pi * R**2 / len(lon) * band                     # m², per column in a latitude row

def column_state(soot, ps):
    """layer mass of soot (kg) and mid-layer pressure (Pa) for one or more times"""
    pi = hyai[None, :, None, None] * p0 + hybi[None, :, None, None] * ps[:, None]
    pm = hyam[None, :, None, None] * p0 + hybm[None, :, None, None] * ps[:, None]
    m = soot * np.diff(pi, axis=1) / g * cell[None, None, :, None]
    return m, pm

# the soot's mass mixing ratio: SOOT01 (bc_strat) or CRSOOTMR (meteor_impact, all bins), SOOT_VAR overrides
SOOT_VAR = os.environ.get('SOOT_VAR', 'SOOT01')
sI, psI = I(SOOT_VAR)[:n], I('PS')[:n]
mI, pmI = column_state(sI, psI)
if ic_file != '-':                                            # a starting state that already holds the soot
    ic = nc.Dataset(ic_file)
    s0 = ic['SOOT01'][:].astype('f8'); ps0 = ic['PS'][:].astype('f8')
    m0, pm0 = column_state(s0, ps0)
    M = np.concatenate([m0, mI]); PM = np.concatenate([pm0, pmI])
    T = np.concatenate([[0.0], hours])
else:                                                         # '-': the soot is EMITTED during the run
    M, PM, T = mI, pmI, hours
tot = M.sum(axis=(1, 2, 3))

def median_p(m, pm):
    flat_m, flat_p = m.ravel(), pm.ravel()
    o = np.argsort(flat_p)
    c = np.cumsum(flat_m[o]) / flat_m.sum()
    return flat_p[o][np.searchsorted(c, 0.5)]
med = np.array([median_p(M[i], PM[i]) for i in range(len(T))])
above = lambda pcut: np.array([(M[i][PM[i] < pcut]).sum() / tot[i] for i in range(len(T))])
a100, a50 = above(1e4), above(5e3)
def pctile_p(m, pm, q):
    flat_m, flat_p = m.ravel(), pm.ravel()
    o = np.argsort(flat_p); c = np.cumsum(flat_m[o]) / flat_m.sum()
    return flat_p[o][np.searchsorted(c, q)]
p10 = np.array([pctile_p(M[i], PM[i], 0.10) for i in range(len(T))])   # 10 % of the soot is above this

BG = '#0b1120'; FG = '#d7deea'; GRID = '#1e2a40'
plt.rcParams.update({'figure.facecolor': BG, 'axes.facecolor': BG, 'savefig.facecolor': BG,
  'text.color': FG, 'axes.labelcolor': FG, 'xtick.color': FG, 'ytick.color': FG,
  'axes.edgecolor': '#3a4660', 'font.size': 11})
L2 = np.where(lon > 180, lon - 360, lon); o = np.argsort(L2)
# an optional 5th argument names the load when the starting state was scaled (scale-soot.py)
LOAD = sys.argv[5] if len(sys.argv) > 5 else "NCAR's 5 Tg India–Pakistan soot start state"
TAG = (f'CESM 2.1.3 · {os.environ.get("MODEL_TAG", "WACCM4 + CARMA bc_strat")} · {LOAD}'
       ' · PRESENT-DAY Earth, not a Chicxulub run')
H_LABEL_KM = 7.0
def km_axis(ax):
    sec = ax.secondary_yaxis('right', functions=(lambda p: H_LABEL_KM * np.log(1000 / np.maximum(p, 1e-3)),
                                                   lambda z: 1000 * np.exp(-z / H_LABEL_KM)))
    sec.set_ylabel('≈ km (7 km scale height, label only)')
    from matplotlib.ticker import FixedLocator, FormatStrFormatter, NullLocator
    sec.yaxis.set_major_locator(FixedLocator([5, 10, 15, 20, 25, 30, 35, 40, 50]))
    sec.yaxis.set_minor_locator(NullLocator()); sec.yaxis.set_major_formatter(FormatStrFormatter('%g'))

picks = [0] + [int(np.argmin(np.abs(T - h))) for h in (24, 72, T[-1])]
def lab(i): return 'starting state (NCAR file)' if i == 0 else f'{T[i]-6:.0f}–{T[i]:.0f} h (6-h mean)'

# 1. column maps
col = M.sum(axis=1) / cell[None, :, None]                  # kg/m²
vmax = col[picks].max(); norm = LogNorm(vmin=vmax * 1e-4, vmax=vmax)
fig, axs = plt.subplots(2, 2, figsize=(13, 7.2), constrained_layout=True)
for ax, i in zip(axs.flat, picks):
    ax.contourf(L2[o], lat, land[:, o], levels=[0.5, 2], colors=['#2a3346'])
    m = ax.pcolormesh(L2[o], lat, np.ma.masked_less(col[i][:, o], vmax * 1e-4), norm=norm, cmap='magma', shading='auto')
    ax.set_xlim(-180, 180); ax.set_ylim(-90, 90); ax.set_aspect('equal')
    ax.set_xticks(range(-180, 181, 60)); ax.set_yticks(range(-90, 91, 30)); ax.set_title(lab(i))
fig.colorbar(m, ax=axs, shrink=0.8, label='soot column (kg/m², log scale)')
fig.suptitle(TAG, fontsize=11)
fig.savefig(os.path.join(out, 'p0-soot-maps.png'), dpi=110)

# 2. zonal mean against pressure (each column's own pressures, contourf invents no cell edges)
fig, axs = plt.subplots(1, 4, figsize=(16, 4.6), sharey=True, constrained_layout=True)
mmr = np.concatenate([s0, sI])
zmax = mmr[picks].mean(axis=-1).max(); lo = zmax * 1e-3
lev = np.logspace(np.log10(lo), np.log10(zmax), 16)
for ax, i in zip(axs, picks):
    zm = mmr[i].mean(axis=-1); pz = PM[i].mean(axis=-1) / 100
    cs = ax.contourf(np.broadcast_to(lat, pz.shape), pz, np.clip(zm, lo, None), levels=lev, norm=LogNorm(lo, zmax), cmap='magma')
    ax.axhline(100, color='#7fd4ff', ls=':', lw=1)
    ax.set_yscale('log'); ax.set_ylim(1000, 1); ax.set_xlim(-30, 90); ax.set_xlabel('latitude (°)'); ax.set_title(lab(i), fontsize=10)
axs[0].set_ylabel('pressure (hPa)'); axs[0].text(-28, 85, '100 hPa', color='#7fd4ff', fontsize=9)
km_axis(axs[-1])
cb = fig.colorbar(cs, ax=axs, label='zonal-mean soot (kg/kg, log)')
fig.suptitle('Soot climbing on its own sunlight: ' + TAG, fontsize=10)
fig.savefig(os.path.join(out, 'p0-soot-lofting.png'), dpi=110)

# 3. how high and how much, small multiples on ONE time axis
fig, axs = plt.subplots(3, 1, figsize=(8, 8.4), sharex=True, constrained_layout=True)
axs[0].plot(T, med / 100, color='#f0a54a', lw=2, marker='o', ms=3, label='half the soot above')
axs[0].plot(T, p10 / 100, color='#9aa7bd', lw=2, marker='o', ms=3, label='10 % of the soot above')
axs[0].set_yscale('log'); axs[0].invert_yaxis(); axs[0].set_ylabel('pressure (hPa)')
from matplotlib.ticker import FixedLocator, FormatStrFormatter, NullLocator
axs[0].yaxis.set_major_locator(FixedLocator([300, 200, 100, 70, 50, 30, 20, 10, 7]))
axs[0].yaxis.set_minor_locator(NullLocator()); axs[0].yaxis.set_major_formatter(FormatStrFormatter('%g'))
# daylight over India (77°E: local noon 06:52 UT; sunrise ~01:30, sunset ~12:15 UT in early January, rounded)
for ax in axs:
    for d0 in range(0, int(T[-1]) + 24, 24):
        ax.axvspan(d0 + 1.5, min(d0 + 12.25, T[-1] + 3), color='#f0a54a', alpha=0.07, lw=0)
axs[2].text(T[-1], 0.25, 'shaded: daylight over India', ha='right', color='#9aa7bd', fontsize=9)
axs[0].legend(facecolor=BG, edgecolor='#3a4660', labelcolor=FG, fontsize=9); km_axis(axs[0])
axs[1].plot(T, a100 * 100, color='#f0a54a', lw=2, marker='o', ms=3, label='above 100 hPa')
axs[1].plot(T, a50 * 100, color='#9aa7bd', lw=2, marker='o', ms=3, label='above 50 hPa')
axs[1].set_ylabel('share of the soot (%)'); axs[1].legend(facecolor=BG, edgecolor='#3a4660', labelcolor=FG, fontsize=9)
axs[2].plot(T, tot / 1e9, color='#f0a54a', lw=2, marker='o', ms=3)
axs[2].set_ylabel('airborne soot (Tg)'); axs[2].set_ylim(0, max(5.5, tot.max() / 1e9 * 1.05))
axs[2].set_xlabel('hours after the starting state (0 = the NCAR file; then 6-h means)')
for ax in axs: ax.grid(color=GRID)
fig.suptitle('How high the soot is, and how much is left', fontsize=12)
fig.savefig(os.path.join(out, 'p0-soot-rise.png'), dpi=110)

# 4. heating and temperature, soot − control, last day
if not HAVE_CTL:
    res = dict(hours=[round(float(h), 1) for h in T], airborne_Tg=[round(float(x) / 1e9, 4) for x in tot],
      median_soot_hPa=[round(float(x) / 100, 1) for x in med], p10_soot_hPa=[round(float(x) / 100, 1) for x in p10],
      share_above_100hPa=[round(float(x), 4) for x in a100], share_above_50hPa=[round(float(x), 4) for x in a50], records=int(n), control=False)
    json.dump(res, open(os.path.join(out, 'p0-soot-results.json'), 'w'), indent=1)
    print(json.dumps({k: (v[-1] if isinstance(v, list) else v) for k, v in res.items()}, indent=1)); sys.exit(0)
last = slice(max(0, n - 4), n)
pzc = (hyam[:, None] * p0 + hybm[:, None] * psI[last].mean(axis=(0, 2))[None]) / 100
extremes = {}
fig, axs = plt.subplots(1, 2, figsize=(14, 4.6), sharey=True, constrained_layout=True)
for ax, (v, unit, scale, title) in zip(axs, [('QRS', 'K/day', 86400, 'sunlight heating'), ('T', 'K', 1, 'temperature')]):
    d = (I(v)[:n][last] - C(v)[:n][last]).mean(axis=(0, 3)) * scale
    shown = pzc >= 1.0                                    # the scale follows what is DRAWN (1000–1 hPa), not the model top
    lim = float(np.nanpercentile(np.abs(d[shown]), 99.5)) or 1
    k = np.unravel_index(np.nanargmax(np.where(shown, d, -np.inf)), d.shape)
    extremes[v] = dict(max=round(float(d[k]), 2), at_hPa=round(float(pzc[k]), 1), at_lat=round(float(lat[k[1]]), 1), unit=unit)
    cs = ax.contourf(np.broadcast_to(lat, pzc.shape), pzc, d, levels=np.linspace(-lim, lim, 21), cmap='RdBu_r', norm=TwoSlopeNorm(0, -lim, lim), extend='both')
    fig.colorbar(cs, ax=ax, label=unit)
    ax.set_yscale('log'); ax.set_ylim(1000, 1); ax.set_xlabel('latitude (°)'); ax.axhline(100, color='#7fd4ff', ls=':', lw=1)
    ax.set_title(f'zonal-mean {title}, soot − control, last day')
axs[0].set_ylabel('pressure (hPa)'); km_axis(axs[1])
fig.suptitle(TAG, fontsize=10)
fig.savefig(os.path.join(out, 'p0-soot-heating.png'), dpi=110)

# 5. surface sunlight
fi, fc = I('FSDS')[:n], C('FSDS')[:n]
wmean = lambda f: (f * cell[None, :, None]).sum(axis=(1, 2)) / (cell.sum() * len(lon))
dmap = (fi[last] - fc[last]).mean(axis=0)
fig, axs = plt.subplots(1, 2, figsize=(14, 4.4), constrained_layout=True)
axs[0].contourf(L2[o], lat, land[:, o], levels=[0.5, 2], colors=['#2a3346'])
lim = float(np.nanpercentile(np.abs(dmap), 99.9)) or 1
m = axs[0].pcolormesh(L2[o], lat, dmap[:, o], cmap='RdBu_r', norm=TwoSlopeNorm(0, -lim, lim), shading='auto')
axs[0].set_xlim(-180, 180); axs[0].set_ylim(-90, 90); axs[0].set_aspect('equal')
fig.colorbar(m, ax=axs[0], label='W/m²', shrink=0.9); axs[0].set_title('surface sunlight, soot − control, last day')
gi, gc = wmean(fi), wmean(fc)
axs[1].plot(hours, gc, color='#9aa7bd', lw=2, label='control (no soot)')
axs[1].plot(hours, gi, color='#f0a54a', lw=2, label='soot branch')
axs[1].set_xlabel('hours after the starting state'); axs[1].set_ylabel('global-mean surface sunlight (W/m²)')
axs[1].legend(facecolor=BG, edgecolor='#3a4660', labelcolor=FG); axs[1].set_title('global mean, 6-h means')
fig.suptitle(TAG, fontsize=10)
fig.savefig(os.path.join(out, 'p0-soot-sunlight.png'), dpi=110)

res = dict(hours=[round(float(h), 1) for h in T], airborne_Tg=[round(float(x) / 1e9, 4) for x in tot],
  median_soot_hPa=[round(float(x) / 100, 1) for x in med], p10_soot_hPa=[round(float(x) / 100, 1) for x in p10],
  share_above_100hPa=[round(float(x), 4) for x in a100], share_above_50hPa=[round(float(x), 4) for x in a50],
  global_fsds_soot=[round(float(x), 2) for x in gi], global_fsds_control=[round(float(x), 2) for x in gc],
  last_day_global_dF=float(wmean(dmap[None])[0]), zonal_last_day_peaks=extremes, records=int(n))
json.dump(res, open(os.path.join(out, 'p0-soot-results.json'), 'w'), indent=1)
print(json.dumps({k: (v[-1] if isinstance(v, list) else v) for k, v in res.items()}, indent=1))
