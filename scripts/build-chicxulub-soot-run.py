#!/usr/bin/env python3
"""
The soot winter from the run's own output (plan §AI): light by month, and temperature by latitude, land and sea apart.

  Tabor, C. R., Bardeen, C., Otto-Bliesner, B. L., Garcia, R. & Toon, O. B. (2019), "Simulations of the Impact Winter at the
  Cretaceous-Paleogene Boundary", PANGAEA, doi 10.1594/PANGAEA.909529, CC BY 4.0. Supplement to Tabor et al. 2020, GRL 47, e60121.
  CESM/WACCM, 15,000 Tg of soot, monthly for 20 years, 1.9 x 2.5 degrees, with a 30-year mean of the world before.

    python3 scripts/build-chicxulub-soot-run.py --dir DIR [--check]

  DIR holds cntl_mon_30yr.nc.gz (7 MB) and soot_mon_20yr.nc.gz (137 MB), from hs.pangaea.de/model/Tabor-etal_2019/ (the big one is
  loaded from tape: the server answers 503 "please wait" for a few minutes). Both are sha-pinned. Needs numpy and scipy.

WHAT IS TAKEN, AND HOW
  LIGHT      downwelling sunlight at the surface (FSDS), planet's mean, over the same calendar month's before.
  LAND/SEA   the files carry no land mask. A cell is land where the skin temperature (TS), in its own hemisphere's first
             lit season after the light goes, falls by more than 13 degrees: land has no heat of its own and the sea has. North of 78 N
             everything is counted as sea (the Arctic Ocean, whose ice behaves like land). This gives 27 % land.
  BEFORE     yearly mean air temperature at the ground (TREFHT), 24 belts of 7.5 degrees from the north, land and sea apart.
  CHANGE     the run minus the same calendar month before, averaged over the year around each moment, so that the seasons drop
             out; in tenths of a degree, at TIMES, from month 6 on.
  ONSET      the first six months. The run starts in January, and in the far north the first weeks are WARMER than a usual January
             (the heated upper air shines down on a land that had little Sun to lose). That belongs to the starting month, not to the
             event, which fossils put in the northern spring. So how fast land and sea cool is taken from the tropics (30 S to
             30 N), where the starting month hardly matters: the share of the first year's mean cooling reached in each month.
  MONTHS     the run's own months at two belts of land, 45 to 52.5 N (Tanis) and 22.5 to 30 N (the Gulf shore), three years of them, and
             the same months before: the seasons that CHANGE leaves out.
Writes js/chicxulub/soot-run-data.js.
"""
import argparse, gzip, hashlib, io, json, os, sys
import numpy as np
from scipy.io import netcdf_file
SHA = {'cntl_mon_30yr.nc.gz': '3988f6d1fb7e758b832b9b22e25a42942d0103705242f99c920ed879bd2a83ff', 'soot_mon_20yr.nc.gz': '33ff30faa6915044ecab4e3ebe05cd28b2099073262bc0b5781afdd03a968414'}
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'js', 'chicxulub', 'soot-run-data.js')
DAYS = np.array([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31.])
ROWS, STEP, COOLS, ARCTIC = 24, 7.5, -13.0, 78.0

def load(d, name, keys):
    raw = open(os.path.join(d, name), 'rb').read(); got = hashlib.sha256(raw).hexdigest()
    if got != SHA[name]: sys.exit(f'{name}: sha256 {got}, expected {SHA[name]}')
    f = netcdf_file(io.BytesIO(gzip.decompress(raw)), 'r', mmap=False)
    lat = np.array(f.variables['lat'][:], float); shape = (-1, len(lat), len(f.variables['lon'][:]))
    return lat, {k: np.array(f.variables[k][:], dtype=np.float32).astype(float).reshape(shape) for k in keys}

def build(d):
    lat, C = load(d, 'cntl_mon_30yr.nc.gz', ['TREFHT', 'TS', 'FSDS']); _, S = load(d, 'soot_mon_20yr.nc.gz', ['TREFHT', 'TS', 'FSDS'])
    n = S['TREFHT'].shape[0]; nlon = C['TS'].shape[2]; years = n // 12; W = np.cos(np.radians(lat))[:, None] * np.ones(nlon); cyc = np.arange(n) % 12
    light = (S['FSDS'] * W).sum((1, 2)) / (C['FSDS'][cyc] * W).sum((1, 2))
    fall = S['TS'] - C['TS'][cyc]; north = fall[5:8].mean(0); south = np.minimum(fall[1:3].mean(0), fall[11:14].mean(0))
    land = (np.where((lat > 0)[:, None], north, south) < COOLS) & (lat < ARCTIC)[:, None]
    row = np.minimum(ROWS - 1, ((90 - lat) / STEP).astype(int))
    def belts(field, mask):
        out = []
        for r in range(ROWS):
            w = W * mask * (row == r)[:, None]; out.append(float((field * w).sum() / w.sum()) if w.sum() > 0.35 else None)   # (fewer than one or two cells: left empty)
        return out
    share = [float((W * land * (row == r)[:, None]).sum() / (W * (row == r)[:, None]).sum()) for r in range(ROWS)]
    ann = (C['TREFHT'] * DAYS[:, None, None]).sum(0) / DAYS.sum() - 273.15; an = S['TREFHT'] - C['TREFHT'][cyc]
    # running sums over months, weighted by their days, read at any fraction of a month
    days = DAYS[cyc]; cum = np.concatenate([np.zeros((1,) + an.shape[1:]), np.cumsum(an * days[:, None, None], 0)]); cd = np.concatenate([[0], np.cumsum(days)])
    def at(x):
        i = min(n - 1, int(np.floor(x + 1e-9))); f = x - i; return cum[i] + f * (cum[i + 1] - cum[i]), cd[i] + f * (cd[i + 1] - cd[i])
    months = list(range(6, 37)) + list(range(39, 121, 3)) + list(range(126, 12 * years - 5, 6))
    ch = {'land': [], 'sea': []}; glob = []
    for m in months:
        (b, db), (a, da) = at(m + 6), at(m - 6); f = (b - a) / (db - da); glob.append(float((f * W).sum() / W.sum()))
        for k, mask in (('land', land), ('sea', ~land)): ch[k].append([None if v is None else int(round(10 * v)) for v in belts(f, mask)])
    trop = (np.abs(lat) < 30)[:, None]; onset = {}
    for k, mask in (('land', land), ('sea', ~land)):
        w = W * mask * trop; s = [(an[m] * w).sum() / w.sum() for m in range(12)]; whole = float((np.array(s) * DAYS).sum() / DAYS.sum()); onset[k] = [round(float(x), 3) for x in np.minimum(1, np.maximum.accumulate(np.array(s[:6]) / whole))]
    def belt(a, b): w = W * land * ((lat >= a) & (lat < b))[:, None]; return [round(float((C['TREFHT'][m] * w).sum() / w.sum()) - 273.15, 1) for m in range(12)], [round(float((S['TREFHT'][m] * w).sum() / w.sum()) - 273.15, 1) for m in range(36)]
    mon = {k: dict(zip(('before', 'run'), belt(*v))) for k, v in {'tanis': (45, 52.5), 'gulf': (22.5, 30)}.items()}
    yearly = [float((((an[12 * y:12 * y + 12] * DAYS[:, None, None]).sum(0) / DAYS.sum()) * W).sum() / W.sum()) for y in range(years)]
    r1 = lambda v: [None if x is None else round(x, 1) for x in v]; sig = lambda x: float(f'{x:.3g}')
    body = lambda k: '[\n' + ''.join('    ' + json.dumps(v, separators=(',', ':')) + ',\n' for v in ch[k]) + ']'
    return f'''/**
 * chicxulub/soot-run-data.js: GENERATED by scripts/build-chicxulub-soot-run.py. Do not edit.
 * Tabor et al. 2019, PANGAEA, doi 10.1594/PANGAEA.909529, CC BY 4.0: the soot run (15,000 Tg) of Tabor et al. 2020 (GRL 47, e60121),
 * reduced here to a planet's mean of sunlight and to belts of latitude. What was done to it is in the script's header.
 */
/** Sunlight at the ground, planet's mean, as a share of the same month's before: month 1, 2, 3 … ({n} of them). */
export const LIGHT_BY_MONTH = {json.dumps([sig(x) for x in light], separators=(',', ':'))};
/** Yearly mean change of the whole planet's temperature, °C: years 1 to {years}. */
export const GLOBAL_BY_YEAR = {json.dumps([round(x, 2) for x in yearly], separators=(',', ':'))};
/** Share of each belt that is land in the run (24 belts of 7.5°, from the north pole). */
export const RUN_LAND_SHARE = {json.dumps([round(x, 3) for x in share], separators=(',', ':'))};
/** Yearly mean air temperature at the ground before the impact, °C, by belt (null: no such ground there). */
export const BEFORE = {{
    land: {json.dumps(r1(belts(ann, land)), separators=(',', ':'))},
    sea: {json.dumps(r1(belts(ann, ~land)), separators=(',', ':'))},
}};
/** Share of the first year's mean cooling reached in months 1 to 6, from the tropics. */
export const ONSET = {json.dumps(onset, separators=(',', ':'))};
/** The run's own monthly means on land, January first, °C: the year before, and the first three years. */
export const MONTHS = {json.dumps(mon, separators=(',', ':'))};
/** Months after the impact at which CHANGE is given; each is a mean over the year around it. */
export const TIMES = {json.dumps(months, separators=(',', ':'))};
/** Change of temperature in tenths of a degree, by TIMES and belt. */
export const CHANGE_LAND = {body('land')};
export const CHANGE_SEA = {body('sea')};
'''

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--dir', required=True); ap.add_argument('--check', action='store_true'); a = ap.parse_args(); s = build(a.dir)
    if a.check: ok = open(OUT, encoding='utf8').read() == s; print('in sync' if ok else 'STALE: run without --check'); sys.exit(0 if ok else 1)
    open(OUT, 'w', encoding='utf8').write(s); print(f'wrote {OUT} ({len(s) / 1024:.0f} KB)')
