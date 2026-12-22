#!/usr/bin/env python3
"""How the WACCM4 + CARMA soot lofting SCALES with the load.
  compare-soot-loads.py <out-dir> <label>=<results.json> ...
Each results file is plot-soot.py's own output for one load (same plume shape,
same place, SOOT01 scaled by scale-soot.py) against the SAME no-soot control.
Draws the height of the soot's median over time per load, and the last-day
numbers against the load. Computes nothing new: every number is plot-soot's.
Present-day Earth; the K-Pg estimate (15 000 Tg, global) is marked for scale
only and is never reached by a single plume over India."""
import json, os, sys
import numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.ticker import FixedLocator, FormatStrFormatter

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
runs = []
for a in sys.argv[2:]:
    lab, f = a.split('=', 1); d = json.load(open(f)); runs.append((lab, d))
runs.sort(key=lambda r: r[1]['airborne_Tg'][0])
BG = '#0b1120'; FG = '#d7deea'; GRID = '#1e2a40'
plt.rcParams.update({'figure.facecolor': BG, 'axes.facecolor': BG, 'savefig.facecolor': BG,
  'text.color': FG, 'axes.labelcolor': FG, 'xtick.color': FG, 'ytick.color': FG, 'axes.edgecolor': '#3a4660',
  'font.size': 11})
# one ordered sequential ramp: more soot = brighter (the load is an ordered quantity)
cols = ['#6b4a3a', '#b5652e', '#f08c2a', '#ffd08a'][-len(runs):] if len(runs) <= 4 else plt.cm.copper(np.linspace(0.3, 1, len(runs)))
H_KM = 7.0
fig, axs = plt.subplots(1, 3, figsize=(17, 5), constrained_layout=True)
for (lab, d), c in zip(runs, cols):
    h = np.array(d['hours']); md = np.array(d['median_soot_hPa'])
    axs[0].plot(h, md, color=c, lw=2.2, label=lab if 'Tg' in lab else f"{lab} ({d['airborne_Tg'][0]:.0f} Tg)")
    axs[1].plot(h, 100 * np.array(d['share_above_100hPa']), color=c, lw=2.2)
ax = axs[0]; ax.set_yscale('log'); ax.set_ylim(400, 5)
ax.yaxis.set_major_locator(FixedLocator([300, 200, 100, 50, 30, 20, 10, 5])); ax.yaxis.set_major_formatter(FormatStrFormatter('%g'))
ax.set_ylabel('pressure with half the soot above it (hPa)'); ax.set_xlabel('hours after the starting state')
ax.axhline(100, color='#7fd4ff', ls=':', lw=1); ax.legend(facecolor=BG, edgecolor='#3a4660', labelcolor=FG, fontsize=9, loc='lower right')
ax.set_title('How high the soot\'s middle climbs')
axs[1].set_ylabel('share of the soot above 100 hPa (%)'); axs[1].set_xlabel('hours after the starting state'); axs[1].set_ylim(0, 100)
axs[1].set_title('How much reached the stratosphere')
load = np.array([d['airborne_Tg'][0] for _, d in runs])
heat = np.array([d.get('zonal_last_day_peaks', {}).get('QRS', {}).get('max', np.nan) for _, d in runs])
dT = np.array([d.get('zonal_last_day_peaks', {}).get('T', {}).get('max', np.nan) for _, d in runs])
dF = np.array([-d.get('last_day_global_dF', np.nan) for _, d in runs])
ax = axs[2]
ax.plot(load, dT, 'o-', color='#ff6b4a', lw=2, label='peak stratospheric warming (K)')
ax.plot(load, heat, 's-', color='#ffd08a', lw=2, label='peak sunlight heating (K/day)')
ax.plot(load, dF, 'D-', color='#7fb4ff', lw=2, label='global-mean surface sunlight lost (W/m²)')
ax.set_xscale('log'); ax.set_yscale('log'); ax.set_xlabel('soot load (Tg)')
ax.axvline(15000, color='#9aa7bd', ls='--', lw=1); ax.text(15000, 0.97, 'K-Pg estimate \n(global, 15 000 Tg) ', color='#9aa7bd', fontsize=9, va='top', ha='right', transform=ax.get_xaxis_transform())
ax.set_xlim(2, 3e4)
ax.set_title('Last day, soot − control'); ax.legend(facecolor=BG, edgecolor='#3a4660', labelcolor=FG, fontsize=9, loc='lower right')
for a in axs: a.grid(color=GRID)
fig.suptitle('CESM 2.1.3 · WACCM4 + CARMA bc_strat · the same India–Pakistan plume with more soot · PRESENT-DAY Earth, 5 days, not a Chicxulub run', fontsize=10)
fig.savefig(os.path.join(out, 'p0-soot-loads.png'), dpi=110)
summ = [dict(label=lab, load_Tg=round(d['airborne_Tg'][0], 2), left_Tg=round(d['airborne_Tg'][-1], 2),
  median_hPa_end=d['median_soot_hPa'][-1], above_100hPa_end=d['share_above_100hPa'][-1],
  peak_heating_K_day=d.get('zonal_last_day_peaks', {}).get('QRS', {}).get('max'),
  peak_warming_K=d.get('zonal_last_day_peaks', {}).get('T', {}).get('max'),
  global_dF_last_day=d.get('last_day_global_dF')) for lab, d in runs]
json.dump(summ, open(os.path.join(out, 'p0-soot-loads.json'), 'w'), indent=1)
print(json.dumps(summ, indent=1))
