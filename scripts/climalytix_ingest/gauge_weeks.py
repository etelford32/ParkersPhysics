"""gauge_weeks.py — the GEFS run's four weekly totals and weekly normals at every
rain gauge, so EarthView can colour 11,659 gauges with the calibrated week odds
without 11,659 point reads (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md P2 slice 2).

WHAT IT IS: a DERIVED product of one ingested run, written beside its tiles as
`<prefix>/gauge-weeks.json.gz` and named in the manifest (`products.gaugeWeeks`).
It holds no new science: for each gauge in data/precip/normals it reproduces,
number for number, what the site path computes for that gauge's coordinates —

  * the forecast: /api/climalytix/nwp?source=gefs (point-tile.js `locate` +
    `readStencil` + `siteBody`'s rounding to 0.001 mm) summed by
    js/climalytix/precip-site.js (`localShiftH`, `dailyTotals`, the week sum);
  * the normal: js/precip-normals.js `normalAt(...).wkm` at the week's first date.

`tests/climalytix_ingest_test.py` writes a cross-language fixture from a synthetic
cube and `tests/earth-rain-model.mjs` re-derives every number through the JS
modules above — so if either side changes its arithmetic, the gate fails.

THE RULES (each a rule of the site path, not a new one):
  * a gap (NODATA in any stencil corner, a missing lead) makes the DAY null and so
    the WEEK null — never 0;
  * the local day is the gauge's own longitude to the nearest 6 h;
  * weeks are lead days 7(w−1)+1 … 7w from the run's 00 UT date, the same for every
    gauge (only which buckets fall in a day depends on the longitude).
Values are stored in hundredths of a mm (ints), null for a gap.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import pathlib

import numpy as np

import tiles as T

SCHEMA = 'climalytix.gauge-weeks.v1'
WEEKS = 4
STEP_H = 6
DAY_MS = 86_400_000
REPO = pathlib.Path(__file__).resolve().parents[2]
NORMALS_DIR = REPO / 'data' / 'precip' / 'normals'
WKM_SCALE = 10          # data/precip/normals units: wkm in 0.1 mm
STORE_SCALE = 100       # this product: hundredths of a mm


def last_lead_needed():
    """The last 6-h lead a week-4 total can touch (shift +12 h, day 28's last bucket end)."""
    return 24 * WEEKS * 7 + 12 + 24


def load_gauges(normals_dir=NORMALS_DIR):
    """Every gauge, in the CANONICAL order: shard files sorted by name, then file order."""
    normals_dir = pathlib.Path(normals_dir)
    index = json.loads((normals_dir / 'index.json').read_text())
    ids, lat, lon, wkm = [], [], [], []
    for f in sorted(p for p in normals_dir.glob('*.json') if p.name != 'index.json'):
        sh = json.loads(f.read_text())
        ids += sh['ids']; lat += sh['lat']; lon += sh['lon']; wkm += sh['wkm']
    return {'ids': ids, 'lat': lat, 'lon': lon, 'wkm': wkm, 'samples': index['samples'],
            'sha': index.get('inputs_sha256_head')}


def js_round(x, d):
    """JS Math.round(x * 10**d) / 10**d (half rounds UP, unlike Python's round)."""
    p = 10.0 ** d
    return np.floor(np.asarray(x, dtype=np.float64) * p + 0.5) / p


def local_shift_h(lon):
    """precip-site.js localShiftH: STEP_H * floor(h / STEP_H + 0.5), h = −lon / 15."""
    h = -np.asarray(lon, dtype=np.float64) / 15
    return (STEP_H * np.floor(h / STEP_H + 0.5)).astype(int)


def locate(meta, lat, lon):
    """point-tile.js locate, vectorised: (r, c, c1, fy, fx)."""
    lat = np.asarray(lat, dtype=np.float64); lon = np.asarray(lon, dtype=np.float64)
    lon360 = np.mod(np.mod(lon, 360.0) + 360.0, 360.0)
    y = (meta['lat0'] - lat) / meta['dlat']
    x_raw = np.mod(np.mod(lon360 - meta['lon0'], 360.0) + 360.0, 360.0) / meta['dlon']
    r = np.clip(np.floor(y), 0, meta['nj'] - 2).astype(int)
    c_floor = np.floor(x_raw)
    c = np.mod(c_floor.astype(int), meta['ni'])
    return r, c, np.mod(c + 1, meta['ni']), y - r, x_raw - c_floor


def site_series(cube, var_k, scale, offset, meta, lat, lon):
    """[gauge, time] of what /api/climalytix/nwp returns for each gauge: bilinear of
    the dequantised corners (any NODATA corner → NaN), rounded to 0.001."""
    r, c, c1, fy, fx = locate(meta, lat, lon)
    q = [cube[r, c, var_k, :], cube[r, c1, var_k, :], cube[r + 1, c, var_k, :], cube[r + 1, c1, var_k, :]]
    gap = np.zeros(q[0].shape, dtype=bool)
    for x in q:
        gap |= x == T.NODATA
    a, b, d, e = (x.astype(np.float64) * scale + offset for x in q)
    fy = fy[:, None]; fx = fx[:, None]
    v = (1 - fy) * ((1 - fx) * a + fx * b) + fy * ((1 - fx) * d + fx * e)
    v = js_round(v, 3)
    v[gap] = np.nan
    return v


def read_samples(values, samples, doy):
    """precip-normals.js readSamples (values already in mm)."""
    if values is None or any(x is None for x in values):
        return None
    xs = list(samples) + [366]
    j = 0
    for i, s in enumerate(xs):
        if s <= doy:
            j = i
    n = len(samples)
    if xs[j] == doy or j == len(xs) - 1:
        return values[j % n]
    a, b = values[j], values[(j + 1) % n]
    t = (doy - xs[j]) / (xs[j + 1] - xs[j])
    return a + (b - a) * t


def doy_index(day):
    return (day - dt.date(day.year, 1, 1)).days


def gauge_weeks(cube, meta, leads_h, run_ms, gauges, var_k=0, scale=0.01, offset=0.0):
    """The product dict. `cube[nj, ni, nVar, nTime]` int16 as the ingest builds it."""
    lat = np.asarray(gauges['lat'], dtype=np.float64); lon = np.asarray(gauges['lon'], dtype=np.float64)
    n = len(lat)
    series = site_series(cube, var_k, scale, offset, meta, lat, lon)          # [n, T]
    col_of_start = {int(L) - STEP_H: i for i, L in enumerate(leads_h)}
    shift = local_shift_h(lon)
    days = np.full((n, WEEKS * 7), np.nan)
    for s in np.unique(shift):
        rows = np.nonzero(shift == s)[0]
        for k in range(1, WEEKS * 7 + 1):
            acc = np.zeros(len(rows))
            for h in range(24 * k + int(s), 24 * k + int(s) + 24, STEP_H):
                col = col_of_start.get(h)
                acc = acc + (series[rows, col] if col is not None else np.nan)
            days[rows, k - 1] = acc
    run_day0 = (run_ms // DAY_MS) * DAY_MS
    weeks, fc, clim = [], [], []
    for w in range(1, WEEKS + 1):
        ks = list(range(7 * (w - 1) + 1, 7 * w + 1))
        tot = np.zeros(n)
        for k in ks:
            tot = tot + days[:, k - 1]
        first = dt.datetime.fromtimestamp((run_day0 + ks[0] * DAY_MS) / 1000, dt.timezone.utc).date()
        last = dt.datetime.fromtimestamp((run_day0 + ks[-1] * DAY_MS) / 1000, dt.timezone.utc).date()
        weeks.append({'week': w, 'from': first.isoformat(), 'to': last.isoformat()})
        doy = doy_index(first)
        cw = []
        for vals in gauges['wkm']:
            mm = None if vals is None else [None if x is None else x / WKM_SCALE for x in vals]
            cw.append(read_samples(mm, gauges['samples'], doy))
        fc.append([hundredths(x) if math.isfinite(x) else None for x in tot])
        clim.append([None if x is None else hundredths(x) for x in cw])
    return {
        'schema': SCHEMA, 'units': 'hundredths of a mm (int); null = a gap, never 0',
        'definition': ('forecast = the GEFS 31-member-mean 7-day total at the gauge, exactly as '
                       '/api/climalytix/nwp?source=gefs + js/climalytix/precip-site.js compute it; '
                       'normal = js/precip-normals.js normalAt(...).wkm at the week\'s first date'),
        'normals': {'sha256_head': gauges.get('sha'), 'n': n},
        'weeks': weeks, 'n': n,
        'ids': list(gauges['ids']), 'lat': list(gauges['lat']), 'lon': list(gauges['lon']),
        'fc': fc, 'clim': clim,
    }


def hundredths(x):
    """mm → int hundredths, the way the product stores them (JS Math.round)."""
    return int(np.floor(float(x) * STORE_SCALE + 0.5))
