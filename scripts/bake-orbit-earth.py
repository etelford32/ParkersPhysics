"""Bake the Orbit Precision Lab's reference for EARTH'S ORBIT AROUND THE SUN.

Run from the repository root with the same local JPL DE440s SPK as the other bakes:

    python3 scripts/bake-orbit-earth.py ../de440s.bsp            # write
    python3 scripts/bake-orbit-earth.py ../de440s.bsp --check    # rebuild, compare

The lab integrates the Sun, Earth and Moon (and, from rung 3, the planets) as
one N-body system, so Earth's heliocentric orbit comes out of every run. Until
2026-12-12 only the Moon was scored against DE440. This file supplies the
same two things for Earth that moon.f64 and ladder.f32 supply for the Moon:

  earth.f64   per sample row (moon.f64's own 4748-row time grid), 48 little-
              endian float64: DE440's geometric Earth-minus-Sun state (6, SI,
              J2000 equatorial), then for each of the seven rungs 0..6 the
              DOP853 solution's Earth-minus-Sun state MINUS DE440's (6 each).
              float64, not float32: the point-mass rung is wrong by ~10^8 m at
              ten years, where float32 would leave a ~6 m quantisation floor.
  earth.json  the measured peak gap per rung and span, and the step-halving
              refinement of the DOP853 solutions.

Rungs 0 and 1 use bake-orbit-precision.py's own equations of motion (the
browser's original three-body physics, integrated in Earth's accelerated
frame); rungs 2..6 use bake-orbit-ladder.py's. Both are imported, never
copied, so the Earth and Moon references come from one implementation each.
"""
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
from jplephem.spk import SPK
from scipy.integrate import solve_ivp

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), HERE / f'{name}.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ORIG = load('bake-orbit-precision')
LAD = load('bake-orbit-ladder')
DAY = LAD.DAY
DAYS = LAD.DAYS
SPANS = (30, 365, 3652)
OUT = Path('data/orbit-precision')
assert np.array_equal(DAYS, ORIG.days)


def original(rung_j2, y0, cap):
    """Rungs 0/1: the original Sun-Earth / Moon-Earth formulation. Returns Earth - Sun."""
    t = DAYS * DAY
    sol = solve_ivp(ORIG.field, (0, t[-1]), y0, args=(rung_j2,), method='DOP853',
                    rtol=3e-14, atol=1e-10, max_step=cap, t_eval=t)
    if not sol.success:
        raise RuntimeError(sol.message)
    return -sol.y[:6].T


def ladder(rung, y0, cap):
    """Rungs 2..6: the ladder's barycentric N-body model. Returns Earth - Sun."""
    f, n = LAD.rhs_for(rung)
    t = DAYS * DAY
    sol = solve_ivp(f, (0, t[-1]), y0[:n].ravel(), method='DOP853', rtol=3e-14, atol=1e-10,
                    max_step=cap, t_eval=t)
    if not sol.success:
        raise RuntimeError(sol.message)
    Y = sol.y.reshape(n, 6, -1)
    return (Y[1] - Y[0]).T


def bake(path):
    with SPK.open(str(path)) as kernel:
        state = LAD.barycentric(kernel, LAD.JD, DAYS * DAY)
    ref = (state[1] - state[0]).T                     # DE440 geometric Earth - Sun
    sun_e, moon_e = ORIG.vectors(path)                 # the original bake's initial state
    y_orig = np.r_[sun_e[0], moon_e[0]]
    y_lad = state[:, :, 0]
    peaks, checks, blocks = [], [], []
    for k, rung in enumerate(LAD.RUNGS):
        if k < 2:
            fine, coarse = original(k == 1, y_orig, 21600), original(k == 1, y_orig, 43200)
        else:
            fine, coarse = ladder(rung, y_lad, 21600), ladder(rung, y_lad, 43200)
        gap = np.linalg.norm(fine[:, :3] - ref[:, :3], axis=1)
        dif = np.linalg.norm(fine[:, :3] - coarse[:, :3], axis=1)
        peaks.append([float(gap[DAYS <= s].max()) for s in SPANS])
        checks.append([float(dif[DAYS <= s].max()) for s in SPANS])
        print(rung['id'], 'Earth peak gap (m)', peaks[-1], 'refinement (m)', checks[-1], flush=True)
        blocks.append(fine - ref)
    rows = np.column_stack([ref] + blocks).astype('<f8')
    assert np.isfinite(rows).all() and rows.shape == (4748, 48)
    meta = dict(
        jd=LAD.JD, kernel='de440s.bsp', sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        body='Earth - Sun', rungs=[r['id'] for r in LAD.RUNGS], spans=list(SPANS),
        peakGap=peaks, refinementMeters=checks, rowFloats=48,
    )
    return rows, meta


def main(argv):
    path = Path(argv[1])
    rows, meta = bake(path)
    files = {'earth.f64': rows.tobytes(), 'earth.json': (json.dumps(meta, indent=1) + '\n').encode()}
    bad = 0
    for name, data in files.items():
        target = OUT / name
        if '--check' in argv:
            same = target.exists() and target.read_bytes() == data
            print(name, 'reproduced' if same else 'DIFFERS')
            bad += not same
        else:
            target.write_bytes(data)
            print('wrote', target, len(data), 'bytes')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
