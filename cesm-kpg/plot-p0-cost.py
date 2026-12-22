#!/usr/bin/env python3
"""P0 cost chart: core-hours per simulated year for every P0 case, read from
the run records in results/ (never typed). Usage: plot-p0-cost.py <results-dir>"""
import json, os, sys
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt

d = sys.argv[1]
CASES = [  # (record, label) — cheapest first, all f19, 4 MPI tasks
    ('p0-cam6-f19', 'CAM6 (low top, 32 levels)'),
    ('p0-carma-impact', 'CAM6 + CARMA meteor_impact'),
    ('p0-waccm-sc-lean', 'WACCM6 (70 levels), specified chem.'),
    ('p0-waccm-full-lean', 'WACCM6 (70 levels), full chemistry'),
]
rec = {k: json.load(open(os.path.join(d, k + '.json'))) for k, _ in CASES}
cost = [rec[k]['model_cost_pe_hrs_per_year'] for k, _ in CASES]
base = cost[0]

BG, FG, MUTED, BAR = '#0b1120', '#d7deea', '#8a96ab', '#338ced'
plt.rcParams.update({'figure.facecolor': BG, 'axes.facecolor': BG, 'savefig.facecolor': BG,
  'text.color': FG, 'axes.labelcolor': MUTED, 'xtick.color': MUTED, 'ytick.color': FG,
  'axes.edgecolor': '#3a4660', 'font.size': 11})
fig, ax = plt.subplots(figsize=(9.5, 3.9))
y = list(range(len(CASES)))[::-1]
ax.barh(y, cost, height=0.55, color=BAR)
for yi, c in zip(y, cost):
    ax.text(c + 15, yi, f'{c:,.0f}  (×{c / base:.1f})', va='center', color=FG)
ax.set_yticks(y, [l for _, l in CASES])
ax.set_xlim(0, max(cost) * 1.28)
ax.set_xlabel('core-hours per simulated year (CESM timing file, 4 cores, 1.9°×2.5°)')
for s in ('top', 'right', 'left'): ax.spines[s].set_visible(False)
ax.tick_params(axis='y', length=0)
ax.xaxis.grid(True, color='#1e2a40'); ax.set_axisbelow(True)
ax.set_title('CESM 2.1.3 cost, measured in P0 — ×N is relative to CAM6 alone', loc='left', color=FG)
fig.text(0.01, 0.01, 'Present-day Earth, toolchain test — not a reconstruction. Full chemistry needed a swap file to start\n'
         '(peak > 15 GB); ~100 MB was swapped back in during the timed part, CPU-bound throughout.',
         fontsize=8, color=MUTED)
fig.tight_layout(rect=(0, 0.08, 1, 1))
fig.savefig(os.path.join(d, 'p0-cost.png'), dpi=110)
print({k: c for (k, _), c in zip(CASES, cost)})
