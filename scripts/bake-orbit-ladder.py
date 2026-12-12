"""Bake the Orbit Precision Lab's force-model LADDER and its LIVE seed table.

Run from the repository root with a local JPL DE440s SPK (see ORBIT_PRECISION.md):

    python3 scripts/bake-orbit-ladder.py ../de440s.bsp            # write
    python3 scripts/bake-orbit-ladder.py ../de440s.bsp --check    # rebuild, compare
    python3 scripts/bake-orbit-ladder.py ../de440s.bsp --live     # live table only

Writes, under data/orbit-precision/:
  ladder.json  the N-body initial state at the benchmark epoch, the constants,
               and the MEASURED peak gap to DE440 of every rung
  ladder.f32   per sample row and rung 2..6: DOP853 Moon-minus-Earth state minus
               DE440's (6 little-endian float32, SI). The browser compares its
               own integration with these to separate numerical from model error.
  live.f64     weekly barycentric DE440 states of the eleven bodies, 2025 to 2036,
               which seed the page's 'Now' mode (66 little-endian float64 per row)

THE FORCE MODEL is the one js/orbit-precision/forces.js implements. Both are
transcriptions of the same formulas, so they are not independent PHYSICS; the
independent check of the physics is DE440 itself. What this file adds is an
independent IMPLEMENTATION (numpy, scipy DOP853) of those formulas, against which
the JavaScript integrators are measured.
"""
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
from jplephem.spk import SPK
from scipy.integrate import solve_ivp

JD = 2460401.5                     # benchmark epoch, 2024-04-01 00:00 TDB
DAY = 86400.0
C = 299792458.0
OUT = Path('data/orbit-precision')
DAYS = np.r_[np.arange(0, 365.25, .25), np.arange(366, 3653)]   # moon.f64's own grid

# Body order: the first three are the browser benchmark's Sun, Earth, Moon.
CODES = [10, 399, 301, 1, 2, 4, 5, 6, 7, 8, 9]
NAMES = ['Sun', 'Earth', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter',
         'Saturn', 'Uranus', 'Neptune', 'Pluto']
# DE440 GM values, km^3/s^2 (Park et al. 2021, Table 8); planets are SYSTEM
# barycentres (planet + its moons), which is what the SPK carries.
GM_KM3 = {10: 132712440041.279419, 399: 398600.435507, 301: 4902.800118,
          1: 22031.868551, 2: 324858.592, 4: 42828.375816, 5: 126712764.1,
          6: 37940584.8418, 7: 5794556.4, 8: 6836527.10058, 9: 975.5}
MU = np.array([GM_KM3[c] * 1e9 for c in CODES])

# Earth figure, DE440 values: zonal harmonics only, about the pole of date.
EARTH = dict(radius=6378136.3, J2=1.0826253900e-3, J3=-2.5324e-6, J4=-1.6204e-6)
# Moon figure, degree 2 (DE440 lunar gravity field, unnormalised).
MOON = dict(radius=1738000.0, J2=2.0321e-4, C22=2.2382e-5)

# The cumulative ladder. Rungs 0 and 1 are the benchmark's original physics
# and live in moon.f64; this file bakes rungs 2..6.
RUNGS = [
    dict(id='point', label='Sun, Earth, Moon point masses'),
    dict(id='j2', label='+ Earth J2 about the J2000 pole'),
    dict(id='earth', label='Earth J2-J4 about the pole of date', earth=True),
    dict(id='planets', label='+ Eight planets and Pluto', earth=True, planets=True),
    dict(id='relativity', label='+ General relativity (EIH 1PN)', earth=True, planets=True, eih=True),
    dict(id='moonJ2', label='+ Moon J2', earth=True, planets=True, eih=True, moon=1),
    dict(id='moonC22', label='+ Moon C22', earth=True, planets=True, eih=True, moon=2),
]

D2R = math.pi / 180
AS2R = math.pi / 648000


def precession_pole(t):
    """IAU 1976 pole of date in J2000 axes (nutation ignored, <= 9.2")."""
    T = (JD - 2451545.0 + t / DAY) / 36525
    zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T**3) * AS2R
    theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T**3) * AS2R
    return np.array([math.cos(zeta) * math.sin(theta), -math.sin(zeta) * math.sin(theta), math.cos(theta)])


def moon_axes(t):
    """IAU/WGCCRE 2009 lunar orientation (Archinal et al. 2011): body x, y, z in J2000 axes."""
    d = JD - 2451545.0 + t / DAY
    T = d / 36525
    E = [0, 125.045 - 0.0529921 * d, 250.089 - 0.1059842 * d, 260.008 + 13.0120009 * d,
         176.625 + 13.3407154 * d, 357.529 + 0.9856003 * d, 311.589 + 26.4057084 * d,
         134.963 + 13.0649930 * d, 276.617 + 0.3287146 * d, 34.226 + 1.7484877 * d,
         15.134 - 0.1589763 * d, 119.743 + 0.0036096 * d, 239.961 + 0.1643573 * d,
         25.053 + 12.9590088 * d]
    s = [math.sin(e * D2R) for e in E]
    c = [math.cos(e * D2R) for e in E]
    a0 = (269.9949 + 0.0031 * T - 3.8787 * s[1] - 0.1204 * s[2] + 0.0700 * s[3] - 0.0172 * s[4]
          + 0.0072 * s[6] - 0.0052 * s[10] + 0.0043 * s[13]) * D2R
    d0 = (66.5392 + 0.0130 * T + 1.5419 * c[1] + 0.0239 * c[2] - 0.0278 * c[3] + 0.0068 * c[4]
          - 0.0029 * c[6] + 0.0009 * c[7] + 0.0008 * c[10] - 0.0009 * c[13]) * D2R
    W = (38.3213 + 13.17635815 * d - 1.4e-12 * d * d + 3.5610 * s[1] + 0.1208 * s[2] - 0.0642 * s[3]
         + 0.0158 * s[4] + 0.0252 * s[5] - 0.0066 * s[6] - 0.0047 * s[7] - 0.0046 * s[8]
         + 0.0028 * s[9] + 0.0052 * s[10] + 0.0040 * s[11] + 0.0019 * s[12] - 0.0044 * s[13]) * D2R
    z = np.array([math.cos(d0) * math.cos(a0), math.cos(d0) * math.sin(a0), math.sin(d0)])
    node = np.array([-math.sin(a0), math.cos(a0), 0.0])
    q = np.cross(z, node)
    x = math.cos(W) * node + math.sin(W) * q
    return x, np.cross(z, x), z


def zonal(rel, mu, R, Js, p):
    """Acceleration at `rel` from the zonal harmonics (n, Jn) about unit axis p."""
    r = np.linalg.norm(rel)
    u = rel / r
    s = u @ p
    P, dP = [1.0, s], [0.0, 1.0]
    a = np.zeros(3)
    for n in range(2, max(n for n, _ in Js) + 1):
        P.append(((2 * n - 1) * s * P[-1] - (n - 1) * P[-2]) / n)
        dP.append(n * P[-2] + s * dP[-1])
    for n, Jn in Js:
        f = -Jn * mu * R**n / r**(n + 2)
        a += f * (-(n + 1) * P[n] * u + dP[n] * (p - s * u))
    return a


def degree2(rel, mu, R, J2, C22, axes):
    """Acceleration at `rel` from J2 and C22 in the body frame `axes`."""
    X, Y, Z = axes
    x, y, z = rel @ X, rel @ Y, rel @ Z
    r2 = x * x + y * y + z * z
    r = math.sqrt(r2)
    r5 = r2 * r2 * r
    r7 = r5 * r2
    k = mu * R * R
    A, B = -J2 / 2, 3 * C22
    f = A * (3 * z * z - r2) + B * (x * x - y * y)
    gx = k * ((-2 * A + 2 * B) * x / r5 - 5 * f * x / r7)
    gy = k * ((-2 * A - 2 * B) * y / r5 - 5 * f * y / r7)
    gz = k * (4 * A * z / r5 - 5 * f * z / r7)
    return gx * X + gy * Y + gz * Z


def rhs_for(rung):
    n = len(CODES) if rung.get('planets') else 3
    mu = MU[:n]
    c2 = C * C
    eye = np.eye(n, dtype=bool)

    def f(t, y):
        Y = y.reshape(n, 6)
        r, v = Y[:, :3], Y[:, 3:]
        d = r[None, :, :] - r[:, None, :]           # d[i, j] = r_j - r_i
        dist = np.sqrt((d * d).sum(2))
        dist[eye] = np.inf
        inv3 = 1 / dist**3
        a = np.einsum('j,ij,ijk->ik', mu, inv3, d)  # Newtonian point masses
        if rung.get('eih'):
            an = a
            pot = (mu[None, :] / dist).sum(1)      # sum_k mu_k / r_ik
            vv = (v * v).sum(1)
            vivj = v @ v.T
            # (r_i - r_j).v_j / r_ij  and  (r_j - r_i).a_j
            rv = -np.einsum('ijk,jk->ij', d, v) / dist
            ra = np.einsum('ijk,jk->ij', d, an)
            fac = (-4 * pot[:, None] - pot[None, :] + vv[:, None] + 2 * vv[None, :]
                   - 4 * vivj - 1.5 * rv**2 + 0.5 * ra) / c2
            fac[eye] = 0
            w = mu[None, :] * inv3
            corr = np.einsum('ij,ij,ijk->ik', w, fac, d)
            s = -np.einsum('ijk,ijk->ij', d, 4 * v[:, None, :] - 3 * v[None, :, :])
            corr += np.einsum('ij,ij,ijk->ik', w / c2, s, v[:, None, :] - v[None, :, :])
            corr += 3.5 / c2 * np.einsum('j,ij,jk->ik', mu, 1 / dist, an)
            a = a + corr
        if rung.get('earth'):
            p = precession_pole(t)
            for j in (0, 2):   # Sun, Moon
                g = zonal(r[j] - r[1], mu[1], EARTH['radius'],
                          [(2, EARTH['J2']), (3, EARTH['J3']), (4, EARTH['J4'])], p)
                a[j] += g
                a[1] -= g * mu[j] / mu[1]
        if rung.get('moon'):
            axes = moon_axes(t)
            c22 = MOON['C22'] if rung['moon'] > 1 else 0.0
            for j in (1, 0):   # Earth, Sun
                g = degree2(r[j] - r[2], mu[2], MOON['radius'], MOON['J2'], c22, axes)
                a[j] += g
                a[2] -= g * mu[j] / mu[2]
        out = np.empty_like(Y)
        out[:, :3] = v
        out[:, 3:] = a
        return out.ravel()
    return f, n


def barycentric(kernel, jd, t):
    """Barycentric J2000 states (SI) of CODES at JD jd + t/DAY, shape (11, 6, len(t))."""
    def get(a, b):
        r, v = kernel[a, b].compute_and_differentiate(jd, t / DAY)
        return np.vstack([r * 1000, v * (1000 / DAY)])
    emb = get(0, 3)
    out = []
    for code in CODES:
        out.append(emb + get(3, code) if code in (399, 301) else get(0, code))
    return np.array(out)


def run(rung, y0, cap):
    f, n = rhs_for(rung)
    t = DAYS * DAY
    sol = solve_ivp(f, (0, t[-1]), y0[:n].ravel(), method='DOP853', rtol=3e-14, atol=1e-10,
                    max_step=cap, t_eval=t)
    if not sol.success:
        raise RuntimeError(sol.message)
    Y = sol.y.reshape(n, 6, -1)
    return (Y[2] - Y[1]).T                         # Moon minus Earth, (rows, 6)


def bake_ladder(kernel, path):
    state = barycentric(kernel, JD, DAYS * DAY)
    moon = (state[2] - state[1]).T                 # DE440 geometric Moon - Earth
    y0 = state[:, :, 0]
    peaks, checks, blocks = [], [], []
    spans = (30, 365, 3652)
    for rung in RUNGS[2:]:
        fine = run(rung, y0, 21600)
        coarse = run(rung, y0, 43200)
        gap = np.linalg.norm(fine[:, :3] - moon[:, :3], axis=1)
        ref = np.linalg.norm(fine[:, :3] - coarse[:, :3], axis=1)
        peaks.append([float(gap[DAYS <= s].max()) for s in spans])
        checks.append([float(ref[DAYS <= s].max()) for s in spans])
        print(rung['id'], 'peak gap (m)', peaks[-1], 'refinement (m)', checks[-1], flush=True)
        blocks.append(fine - moon)
    resid = np.stack(blocks, axis=1).astype('<f4')            # (rows, 5, 6)
    assert np.isfinite(resid).all() and resid.shape == (4748, 5, 6)
    meta = dict(
        jd=JD, kernel='de440s.bsp', sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        bodies=NAMES, naif=CODES, gm=MU.tolist(), c=C,
        earth=EARTH, moon=MOON, rungs=[{k: v for k, v in r.items()} for r in RUNGS],
        spans=list(spans), peakGap=peaks, refinementMeters=checks,
        initial=y0.ravel().tolist(),
    )
    return meta, resid


# The live table: weekly, 2025-01-01 to 2036-01-01 TDB.
LIVE_JD0, LIVE_STEP, LIVE_ROWS = 2460676.5, 7, 523


def bake_live(kernel):
    t = np.arange(LIVE_ROWS) * LIVE_STEP * DAY
    s = barycentric(kernel, LIVE_JD0, t)              # (11, 6, rows)
    rows = np.transpose(s, (2, 0, 1)).reshape(LIVE_ROWS, 66).astype('<f8')
    assert np.isfinite(rows).all()
    return rows


def main(argv):
    path = Path(argv[1])
    check = '--check' in argv
    with SPK.open(str(path)) as kernel:
        files = {'live.f64': bake_live(kernel).tobytes()}
        if '--live' not in argv:
            meta, resid = bake_ladder(kernel, path)
            files['ladder.f32'] = resid.tobytes()
            meta['live'] = dict(jd0=LIVE_JD0, stepDays=LIVE_STEP, rows=LIVE_ROWS)
            files['ladder.json'] = (json.dumps(meta, indent=1) + '\n').encode()
    OUT.mkdir(parents=True, exist_ok=True)
    bad = 0
    for name, data in files.items():
        target = OUT / name
        if check:
            same = target.exists() and target.read_bytes() == data
            print(name, 'reproduced' if same else 'DIFFERS')
            bad += not same
        else:
            target.write_bytes(data)
            print('wrote', target, len(data), 'bytes')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
