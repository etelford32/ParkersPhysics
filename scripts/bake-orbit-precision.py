"""Regenerate the public, network-free Orbit Precision Lab reference.
Run from the repository root with a local JPL DE440s SPK (see docs).
"""
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
from jplephem.spk import SPK
from scipy.integrate import solve_ivp

JD = 2460401.5  # 2024-04-01 00:00 TDB
DAY = 86400
# https://ssd.jpl.nasa.gov/astro_par.html, SI
SUN, EARTH, MOON = 1.32712440041279419e20, 3.98600435507e14, 4.902800118e12
R, J2 = 6378137, 1.08263e-3
# One shared table. Quarterly-day output through year one, daily thereafter.
days = np.r_[np.arange(0, 365.25, .25), np.arange(366, 3653)]


def vectors(path):
    """Geometric Earth-relative J2000 equatorial states. No light-time corrections."""
    with SPK.open(str(path)) as k:
        def state(a, b):
            r, v = k[a, b].compute_and_differentiate(JD, days)
            return np.vstack([r*1000, v*(1000/DAY)]).T
        earth = state(3, 399)
        return state(0, 10)-state(0, 3)-earth, state(3, 301)-earth


def field(t, y, use_j2):
    # Independent formulation: integrate Sun−Earth and Moon−Earth in their
    # accelerated origin. The browser instead advances three barycentric states.
    sx, sy, sz, su, sv, sw, x, v, z, u, w, q = y
    s2 = sx*sx+sy*sy+sz*sz
    r2 = x*x+v*v+z*z
    si, ri = 1/(s2*math.sqrt(s2)), 1/(r2*math.sqrt(r2))
    dx, dy, dz = sx-x, sy-v, sz-z
    d2 = dx*dx+dy*dy+dz*dz
    di = 1/(d2*math.sqrt(d2))
    def oblate(a, b, c, length2, inv):
        if not use_j2:
            return (0, 0, 0)
        f = 1.5*J2*R*R*inv/length2
        g = 5*c*c/length2-1
        return f*g*a, f*g*b, f*(g-2)*c
    sj = oblate(sx, sy, sz, s2, si)
    mj = oblate(x, v, z, r2, ri)
    out = [su, sv, sw, 0, 0, 0, u, w, q, 0, 0, 0]
    for i, (a, b, d) in enumerate(((sx,x,dx), (sy,v,dy), (sz,z,dz))):
        earth = SUN*(a*si-sj[i])+MOON*(b*ri-mj[i])
        out[i+3] = EARTH*(sj[i]-a*si)-MOON*d*di-earth
        out[i+9] = EARTH*(mj[i]-b*ri)+SUN*d*di-earth
    return out


def model(initial, j2, cap):
    sol = solve_ivp(field, (0, days[-1]*DAY), initial, args=(j2,),
                    method='DOP853', rtol=3e-14, atol=1e-10,
                    max_step=cap, t_eval=days*DAY)
    if not sol.success:
        raise RuntimeError(sol.message)
    return sol.y[6:].T


def bake(path):
    sun, moon = vectors(path)
    initial = np.r_[sun[0], moon[0]]
    models, checks = [], []
    for j2 in (False, True):
        standard = model(initial, j2, 43200)
        fine = model(initial, j2, 21600)
        diff = np.linalg.norm(standard[:, :3]-fine[:, :3], axis=1)
        checks.append([float(diff[days<=n].max()) for n in (30,365,3652)])
        print('J2', j2, 'max refinement changes (m)', checks[-1], flush=True)
        models.append(fine)
    directory = Path('data/orbit-precision')
    directory.mkdir(parents=True, exist_ok=True)
    data = dict(jd=JD, kernel='de440s.bsp', sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                gm=[SUN, EARTH, MOON], radius=R, j2=J2, initial=initial.tolist(),
                refinementMeters=checks)
    (directory/'epoch.json').write_text(json.dumps(data, indent=2)+'\n')
    # One row = elapsed seconds + DE440, point DOP853, J2 DOP853 (6 SI values each).
    rows = np.column_stack((days*DAY, moon, *models))
    assert np.isfinite(rows).all() and rows.shape == (4748, 19)
    rows.astype('<f8').tofile(directory/'moon.f64')


if __name__ == '__main__':
    bake(Path(sys.argv[1]))
