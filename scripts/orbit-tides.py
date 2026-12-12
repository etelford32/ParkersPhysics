"""Run from the repository with Python 3, NumPy and SciPy. SI, J2000 axes."""
import json
from pathlib import Path
import numpy as np
from scipy.integrate import solve_ivp

root = Path(__file__).resolve().parents[1] / "data/orbit-precision"
meta = json.loads((root / "epoch.json").read_text())
gm = np.array(meta["gm"])
ref = np.fromfile(root / "moon.f64", "<f8").reshape(-1, 19)[:121]
times = ref[:, 0]
assert np.array_equal(times, np.arange(121)*21600)
initial = np.zeros((3, 6))  # Sun, Earth, Moon
initial[[0, 2]] = np.reshape(meta["initial"], (2, 6))
initial -= gm @ initial / gm.sum()
# Illustrative lunar quadrupole and fixed approximate ecliptic north.
pole = np.array([0., -0.398, 0.9174])
pole /= np.linalg.norm(pole)
axes = np.array([[0., 0., 1.], pole])
strength = np.array([meta["j2"]*meta["radius"]**2, 203.3e-6*1738000**2])


def field(t, flat, level):
    y = flat.reshape(3, 6)
    x = y[:, :3]
    a = np.zeros_like(x)
    for i, k in ((0, 1), (0, 2), (1, 2)):
        d = x[k] - x[i]
        r2 = d @ d
        g = -d / r2**1.5
        for body in (i, k):
            if 0 < body <= level:
                n = axes[body-1]
                z = d @ n
                g += 1.5*strength[body-1]/r2**2.5*((5*z*z/r2-1)*d-2*z*n)
        a[k] += gm[i]*g
        a[i] -= gm[k]*g
    return np.column_stack((y[:, 3:], a)).ravel()


def tide(y):
    q, v = (y[0]-y[1:]).reshape(2, 2, 3).transpose(1, 0, 2)
    r2 = (q*q).sum(1, keepdims=True)
    f = gm[0]/r2**1.5
    a = f*q
    j = f*(v-3*q*(q*v).sum(1, keepdims=True)/r2)
    return a[1]-a[0], j[1]-j[0]


def rk4(level, h):
    assert 21600 % h == 0
    y = initial.ravel().copy()
    rows = [y]
    for _ in times[1:]:
        for _ in range(21600//h):
            k1 = field(0, y, level)
            k2 = field(0, y+h*k1/2, level)
            k3 = field(0, y+h*k2/2, level)
            k4 = field(0, y+h*k3, level)
            y = y+h*(k1+2*k2+2*k3+k4)/6
        rows.append(y)
    return np.array(rows)


def relative(rows):
    return rows[:, 12:15]-rows[:, 6:9]


def peak(delta):
    return np.linalg.norm(delta, axis=1).max()


if __name__ == "__main__":
    a, j = tide(initial)
    dy = field(0, initial.ravel(), 0).reshape(3, 6)
    fd = (tide(initial+60*dy)[0]-tide(initial-60*dy)[0])/120
    print("Solar tide and jerk", a, j)
    np.testing.assert_allclose(fd, j, rtol=1e-6, atol=1e-19)
    for level in range(3):
        sol = solve_ivp(field, (0, times[-1]), initial.ravel(), args=(level,),
                        method="DOP853", t_eval=times, max_step=21600,
                        rtol=3e-14, atol=1e-10)
        assert sol.success
        d = relative(sol.y.T)
        if level < 2:
            start = 7+6*level
            assert peak(d-ref[:, start:start+3]) < .01
        errors = [peak(relative(rk4(level, h))-d) for h in (7200, 3600, 1800)]
        print(level, "DE440s peak (m)", peak(d-ref[:, 1:4]), "RK4 peaks (m)", errors)
        assert errors[1] < 1 and 12 < errors[0]/errors[1] < 20
