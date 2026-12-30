#!/usr/bin/env python3
"""
Three winters from one model's own output (plan §AI, §AL): light by month, and temperature by latitude, land and sea apart, for the
soot run the page is told by; then the same for the dust and the sulfur run, and the seasons of all three.

  Tabor, C. R., Bardeen, C., Otto-Bliesner, B. L., Garcia, R. & Toon, O. B. (2019), "Simulations of the Impact Winter at the
  Cretaceous-Paleogene Boundary", PANGAEA, doi 10.1594/PANGAEA.909529, CC BY 4.0. Supplement to Tabor et al. 2020, GRL 47, e60121.
  CESM/WACCM, 15,000 Tg of soot, monthly for 20 years, 1.9 x 2.5 degrees, with a 30-year mean of the world before.

    python3 scripts/build-chicxulub-soot-run.py --dir DIR [--check]

  DIR holds cntl_mon_30yr.nc.gz (7 MB) and soot_, dust_ and SO2_mon_20yr.nc.gz (137 MB each), from hs.pangaea.de/model/Tabor-etal_2019/
  (the big ones may be loaded from tape: the server answers 503 "please wait" for a few minutes). All sha-pinned. Needs numpy and scipy.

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
Writes js/chicxulub/soot-run-data.js, and js/chicxulub/winter-runs-data.js:
  DUST, SULFUR  the same reduction of the other two runs (LIGHT, GLOBAL, ONSET, CHANGE), on the soot run's own land.
  SEASONS    what the year adds to those yearly means, for all three: each belt's own monthly temperature minus the yearly mean that
             after.js would give for the middle of that month (`mean_at` here is after.js `when`, line for line), in steps of 0.4 degrees, one
             byte each; the world before first (12 months), then months 1 to 120 of each run. Put back together they are the run's
             own months (tests/chicxulub-seasons.mjs).
  RAIN       rain and snow, and what evaporates, mm a day on land at the three places' latitudes, by month: before, and in each run.
"""
import argparse, base64, gzip, hashlib, io, json, os, sys
import numpy as np
from scipy.io import netcdf_file
SHA = {'cntl_mon_30yr.nc.gz': '3988f6d1fb7e758b832b9b22e25a42942d0103705242f99c920ed879bd2a83ff', 'soot_mon_20yr.nc.gz': '33ff30faa6915044ecab4e3ebe05cd28b2099073262bc0b5781afdd03a968414',
       'dust_mon_20yr.nc.gz': '270684f8dd6467cfe21b450facb3ec8a4b607c081f358be63e5f95244d1787ad', 'SO2_mon_20yr.nc.gz': '10979a1cf486322702edca504345400e639e353f36dcac369b71f87f52b83b23'}
HERE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'js', 'chicxulub')
OUT, OUT3 = os.path.join(HERE, 'soot-run-data.js'), os.path.join(HERE, 'winter-runs-data.js')
SEASON_MONTHS, SEASON_STEP, RAIN_AT = 120, 0.4, {'tanis': (45, 52.5), 'gulf': (22.5, 30), 'deccan': (-30, -15)}
DAYS = np.array([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31.])
ROWS, STEP, COOLS, ARCTIC = 24, 7.5, -13.0, 78.0
TIMES = list(range(6, 37)) + list(range(39, 121, 3)) + list(range(126, 235, 6))

def load(d, name, keys):
    raw = open(os.path.join(d, name), 'rb').read(); got = hashlib.sha256(raw).hexdigest()
    if got != SHA[name]: sys.exit(f'{name}: sha256 {got}, expected {SHA[name]}')
    f = netcdf_file(io.BytesIO(gzip.decompress(raw)), 'r', mmap=False)
    lat = np.array(f.variables['lat'][:], float); shape = (-1, len(lat), len(f.variables['lon'][:]))
    return lat, {k: np.array(f.variables[k][:], dtype=np.float32).astype(float).reshape(shape) for k in keys}

def land_of(lat, C, S):
    """Land by how it cools in the soot run (header): the same cells for all three runs."""
    fall = S['TS'] - C['TS'][np.arange(S['TS'].shape[0]) % 12]; north = fall[5:8].mean(0); south = np.minimum(fall[1:3].mean(0), fall[11:14].mean(0))
    return (np.where((lat > 0)[:, None], north, south) < COOLS) & (lat < ARCTIC)[:, None]

def grid(lat, C): return np.cos(np.radians(lat))[:, None] * np.ones(C['TS'].shape[2]), np.minimum(ROWS - 1, ((90 - lat) / STEP).astype(int))

def belt_means(field, mask, W, row):
    out = []
    for r in range(ROWS):
        w = W * mask * (row == r)[:, None]; out.append(float((field * w).sum() / w.sum()) if w.sum() > 0.35 else None)   # (fewer than one or two cells: left empty)
    return out

def build(lat, C, S):
    """soot-run-data.js."""
    W, row = grid(lat, C); land = land_of(lat, C, S); belts = lambda f, m: belt_means(f, m, W, row); T, _ = reduce_run(lat, C, S, land, row, W)
    light, yearly, onset, ch, n, months = T['light'], T['global'], T['onset'], T['change'], S['TREFHT'].shape[0], TIMES; years = n // 12
    share = [float((W * land * (row == r)[:, None]).sum() / (W * (row == r)[:, None]).sum()) for r in range(ROWS)]
    ann = (C['TREFHT'] * DAYS[:, None, None]).sum(0) / DAYS.sum() - 273.15
    def belt(a, b): w = W * land * ((lat >= a) & (lat < b))[:, None]; return [round(float((C['TREFHT'][m] * w).sum() / w.sum()) - 273.15, 1) for m in range(12)], [round(float((S['TREFHT'][m] * w).sum() / w.sum()) - 273.15, 1) for m in range(36)]
    mon = {k: dict(zip(('before', 'run'), belt(*v))) for k, v in {'tanis': (45, 52.5), 'gulf': (22.5, 30)}.items()}
    r1 = lambda v: [None if x is None else round(x, 1) for x in v]
    body = lambda k: '[\n' + ''.join('    ' + json.dumps(v, separators=(',', ':')) + ',\n' for v in ch[k]) + ']'
    return f'''/**
 * chicxulub/soot-run-data.js: GENERATED by scripts/build-chicxulub-soot-run.py. Do not edit.
 * Tabor et al. 2019, PANGAEA, doi 10.1594/PANGAEA.909529, CC BY 4.0: the soot run (15,000 Tg) of Tabor et al. 2020 (GRL 47, e60121),
 * reduced here to a planet's mean of sunlight and to belts of latitude. What was done to it is in the script's header.
 */
/** Sunlight at the ground, planet's mean, as a share of the same month's before: month 1, 2, 3 … ({n} of them). */
export const LIGHT_BY_MONTH = {json.dumps(light, separators=(',', ':'))};
/** Yearly mean change of the whole planet's temperature, °C: years 1 to {years}. */
export const GLOBAL_BY_YEAR = {json.dumps(yearly, separators=(',', ':'))};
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

def mean_at(ch, onset, x):
    """after.js `when`: the yearly-mean change x months in, from the rounded tables that ship (rows of TIMES by belt; None where there is no ground)."""
    T = TIMES; f = lambda r: np.array([np.nan if v is None else v / 10 for v in r])
    if x >= T[-1]: return f(ch[-1])
    if x < T[0]:
        u = x + 0.5; i = min(6, int(np.floor(u))); v = lambda j: 0 if j <= 0 else 1 if j > 6 else onset[j - 1]
        return f(ch[0]) * (onset[0] * x / 0.5 if x < 0.5 else v(i) + (v(i + 1) - v(i)) * (u - i))
    i = 0
    while T[i + 1] <= x: i += 1
    a, b = f(ch[i]), f(ch[i + 1]); return a + (b - a) * (x - T[i]) / (T[i + 1] - T[i])

def reduce_run(lat, C, S, land, row, W):
    """The tables of soot-run-data.js for any run, on the same land: { light, global, onset, change: { land, sea } } and its own months by belt."""
    n = S['TREFHT'].shape[0]; cyc = np.arange(n) % 12; an = S['TREFHT'] - C['TREFHT'][cyc]; days = DAYS[cyc]
    light = (S['FSDS'] * W).sum((1, 2)) / (C['FSDS'][cyc] * W).sum((1, 2))
    cum = np.concatenate([np.zeros((1,) + an.shape[1:]), np.cumsum(an * days[:, None, None], 0)]); cd = np.concatenate([[0], np.cumsum(days)])
    def at(x): i = min(n - 1, int(np.floor(x + 1e-9))); f = x - i; return cum[i] + f * (cum[i + 1] - cum[i]), cd[i] + f * (cd[i + 1] - cd[i])
    belts = lambda f, m: belt_means(f, m, W, row); ch = {'land': [], 'sea': []}
    for m in TIMES:
        (b, db), (a, da) = at(m + 6), at(m - 6); f = (b - a) / (db - da)
        for k, mask in (('land', land), ('sea', ~land)): ch[k].append([None if v is None else int(round(10 * v)) for v in belts(f, mask)])
    trop = (np.abs(lat) < 30)[:, None]; onset = {}
    for k, mask in (('land', land), ('sea', ~land)):
        w = W * mask * trop; s = [(an[m] * w).sum() / w.sum() for m in range(12)]; whole = float((np.array(s) * DAYS).sum() / DAYS.sum()); onset[k] = [round(float(x), 3) for x in np.minimum(1, np.maximum.accumulate(np.array(s[:6]) / whole))]
    yearly = [float((((an[12 * y:12 * y + 12] * DAYS[:, None, None]).sum(0) / DAYS.sum()) * W).sum() / W.sum()) for y in range(n // 12)]
    own = {k: [belts(S['TREFHT'][m] - 273.15, mask) for m in range(SEASON_MONTHS)] for k, mask in (('land', land), ('sea', ~land))}
    return {'light': [float(f'{x:.3g}') for x in light], 'global': [round(x, 2) for x in yearly], 'onset': onset, 'change': ch}, own

def build3(lat, C, runs):
    """winter-runs-data.js."""
    W, row = grid(lat, C); land = land_of(lat, C, runs['soot']); belts = lambda f, m: belt_means(f, m, W, row)
    ann = (C['TREFHT'] * DAYS[:, None, None]).sum(0) / DAYS.sum() - 273.15; masks = {'land': land, 'sea': ~land}
    before = {k: np.array([np.nan if v is None else round(v, 1) for v in belts(ann, m)]) for k, m in masks.items()}
    out, season = {}, {'before': np.array([[np.array([np.nan if v is None else v for v in belts(C['TREFHT'][c] - 273.15, masks[k])]) - before[k] for k in ('land', 'sea')] for c in range(12)])}
    for name, R in runs.items():
        t, own = reduce_run(lat, C, R, land, row, W); out[name] = t
        season[name] = np.array([[np.array([np.nan if v is None else v for v in own[k][m]]) - before[k] - mean_at(t['change'][k], t['onset'][k], m + 0.5) for k in ('land', 'sea')] for m in range(SEASON_MONTHS)])
    def pack(a):
        q = np.round(np.nan_to_num(a, nan=-128 * SEASON_STEP) / SEASON_STEP); assert q[~np.isnan(a)].min() > -128 and q.max() < 128; return base64.b64encode(q.astype(np.int8).tobytes()).decode()
    rain = {}
    for k, (a, b) in RAIN_AT.items():
        w = W * land * ((lat >= a) & (lat < b))[:, None]; g = lambda R, m: [round(float((x * w).sum() / w.sum()) * 86400 * f, 2) for x, f in ((R['PRECC'][m] + R['PRECL'][m], 1000), (R['QFLX'][m], 1))]
        rain[k] = {'before': [list(v) for v in zip(*[g(C, m) for m in range(12)])], **{n: [list(v) for v in zip(*[g(R, m) for m in range(SEASON_MONTHS)])] for n, R in runs.items()}}
    j = lambda x: json.dumps(x, separators=(',', ':')); rows = lambda v: '[\n' + ''.join('        ' + j(r) + ',\n' for r in v) + '    ]'
    one = lambda n: f"""{{
    light: {j(out[n]['light'])},
    global: {j(out[n]['global'])},
    onset: {j(out[n]['onset'])},
    land: {rows(out[n]['change']['land'])},
    sea: {rows(out[n]['change']['sea'])},
}}"""
    return f"""/**
 * chicxulub/winter-runs-data.js: GENERATED by scripts/build-chicxulub-soot-run.py. Do not edit.
 * Tabor et al. 2019, PANGAEA, doi 10.1594/PANGAEA.909529, CC BY 4.0: the dust and the sulfur run of Tabor et al. 2020 (GRL 47, e60121), reduced
 * the way soot-run-data.js is, and the seasons and the rain of all three runs. What was done is in the script's header.
 */
/** As in soot-run-data.js: `light` by month, `global` by year, `onset`; change of temperature in tenths of a degree at that file's TIMES, by belt. */
export const DUST = {one('dust')};
export const SULFUR = {one('sulfur')};
/** Months of each run in SEASONS and RAIN. */
export const SEASON_MONTHS = {SEASON_MONTHS};
export const SEASON_STEP = {SEASON_STEP};
/** What the year adds to the yearly mean: signed bytes, steps of SEASON_STEP degrees (−128: no such ground), [month][land, sea][24 belts from the north]. Before: January to December. */
export const SEASONS = {{
{''.join(f"    {n}: '{pack(season[n])}'," + chr(10) for n in ('before', 'soot', 'dust', 'sulfur'))}}};
/** Rain and snow, then evaporation, mm of water a day, on land at the places' latitudes ({', '.join(f'{k} {a} to {b}' for k, (a, b) in RAIN_AT.items())}), by month. */
export const RAIN = {{
{''.join(f"    {k}: {{ " + ', '.join(f'{n}: {j(v)}' for n, v in r.items()) + ' },' + chr(10) for k, r in rain.items())}}};
"""

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--dir', required=True); ap.add_argument('--check', action='store_true'); a = ap.parse_args()
    keys = ['TREFHT', 'TS', 'FSDS', 'PRECC', 'PRECL', 'QFLX']; lat, C = load(a.dir, 'cntl_mon_30yr.nc.gz', keys); runs = {k: load(a.dir, f'{f}_mon_20yr.nc.gz', keys)[1] for k, f in (('soot', 'soot'), ('dust', 'dust'), ('sulfur', 'SO2'))}
    ok = True
    for path, s in ((OUT, build(lat, C, runs['soot'])), (OUT3, build3(lat, C, runs))):
        if a.check: same = os.path.exists(path) and open(path, encoding='utf8').read() == s; ok &= same; print(os.path.basename(path), 'in sync' if same else 'STALE: run without --check')
        else: open(path, 'w', encoding='utf8').write(s); print(f'wrote {path} ({len(s) / 1024:.0f} KB)')
    sys.exit(0 if ok else 1)
