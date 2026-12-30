"""globe.py — the WHOLE-GLOBE layout of a GFS run, beside its point tiles.

EARTHVIEW_VISUALS_PLAN.md Step 6.1. The point tiles (tiles.py) are time-major:
one site's ten days in one range read. EarthView needs the opposite — the whole
planet at one instant — which from the tiles would be every byte of the run. So
the same decoded fields are also written as ONE SMALL FILE PER VARIABLE PER LEAD:

    {prefix}/g/{res}/{var}-f{lead:03d}.bin.gz

A viewer downloads only the variables its switched-on layers need, for the two
leads that bracket its clock (~450 KB each at 0.25 degrees, ~150 KB at 0.5).

ENCODING is the site's existing world-grid one, 'q-delta-rows-shuffled' (int16
steps; every cell the difference from the cell to its west, the first of a row
from the first of the row above; low bytes, then high bytes; gzip), so
js/seafloor/bathy.js decodeWorld is the one reader. Differences wrap modulo
2^16, which makes NODATA (-32768) survive the round trip exactly.

NODES, NOT PIXELS: row 0 is 90 N, column 0 is 0 E, 721 x 1440 at 0.25 degrees.
'0p50' keeps every second node (361 x 720), never averages: a phone reads the
same model values at fewer places.

A field that could not be read has NO FILE and is listed in the manifest's
`globe.missing` — never a zero and never the lead before it.
"""

from __future__ import annotations

import gzip

import numpy as np

import tiles as T

ENCODING = 'q-delta-rows-shuffled'
RES = {'0p25': 1, '0p50': 2}      # name -> node stride on the 0.25 degree grid

# `from`: a GFS_VARS id (same decoded, converted, de-accumulated field) or a
# message of its own. The three cloud decks and the winds aloft are the globe's
# alone: the point tiles carry total cloud and the 10 m wind only. Scales are display precision, far coarser than
# the tiles' — these files draw a planet, a site's numbers come from the tiles.
GLOBE_VARS = [
    {'id': 'tempC',        'from': 'tempC',    'unit': 'degC', 'scale': 0.2,  'offset': 0.0},
    {'id': 'mslHpa',       'from': 'mslHpa',   'unit': 'hPa',  'scale': 0.1,  'offset': 1000.0},
    {'id': 'rhPct',        'from': 'rhPct',    'unit': '%',    'scale': 2.0,  'offset': 0.0},
    {'id': 'uMs',          'from': 'uMs',      'unit': 'm/s',  'scale': 0.25, 'offset': 0.0},
    {'id': 'vMs',          'from': 'vMs',      'unit': 'm/s',  'scale': 0.25, 'offset': 0.0},
    # mm over the 3 h ENDING at the lead, like precipMm in the tiles.
    {'id': 'precipMm',     'from': 'precipMm', 'unit': 'mm',   'scale': 0.05, 'offset': 0.0},
    {'id': 'cloudLowPct',  'grib': ('LCDC', 'low cloud layer'),    'unit': '%', 'scale': 2.0, 'offset': 0.0},
    {'id': 'cloudMidPct',  'grib': ('MCDC', 'middle cloud layer'), 'unit': '%', 'scale': 2.0, 'offset': 0.0},
    {'id': 'cloudHighPct', 'grib': ('HCDC', 'high cloud layer'),   'unit': '%', 'scale': 2.0, 'offset': 0.0},
] + [
    # Winds aloft: the 850, 500 and 250 hPa layers of EarthView's wind.
    {'id': f'{c}{lvl}', 'grib': (g, f'{lvl} mb'), 'unit': 'm/s', 'scale': 0.5, 'offset': 0.0}
    for lvl in (850, 500, 250) for c, g in (('u', 'UGRD'), ('v', 'VGRD'))
]
BY_SOURCE = {v['from']: v for v in GLOBE_VARS if 'from' in v}
EXTRA = [v for v in GLOBE_VARS if 'grib' in v]


def encode(q):
    """int16[nj, ni] -> gzip bytes in ENCODING."""
    w = np.asarray(q, dtype='<i2').astype(np.int32)
    d = np.empty_like(w)
    d[:, 1:] = w[:, 1:] - w[:, :-1]
    d[1:, 0] = w[1:, 0] - w[:-1, 0]
    d[0, 0] = w[0, 0]
    u = (d & 0xFFFF).astype('<u2')
    return gzip.compress((u & 0xFF).astype('u1').tobytes() + (u >> 8).astype('u1').tobytes(), 6, mtime=0)


def decode(blob, nj, ni):
    """The inverse of encode, written the other way round (cumulative sums) — the gate's check."""
    b = np.frombuffer(gzip.decompress(blob), dtype='u1').astype(np.int64)
    n = nj * ni
    d = (b[:n] + (b[n:] << 8)).reshape(nj, ni)
    d[:, 0] = np.cumsum(d[:, 0])
    return (np.cumsum(d, axis=1) & 0xFFFF).astype('<u2').view('<i2')


def key(prefix, res, var, lead):
    return f'{prefix}/g/{res}/{var}-f{lead:03d}.bin.gz'


def files(field, spec, prefix, lead):
    """[(key, bytes)] for one decoded field (stored unit, canonical N->S, 0 E first)."""
    q, _ = T.quantise(field, spec['scale'], spec['offset'])
    return [(key(prefix, res, spec['id'], lead), encode(q[::st, ::st])) for res, st in RES.items()]


def manifest(meta, prefix, leads, missing, total_bytes):
    """The manifest's `globe` section: everything the reader needs to ask for a file and decode it."""
    return {
        'encoding': ENCODING, 'nodata': T.NODATA,
        'keyPattern': f'{prefix}/g/{{res}}/{{var}}-f{{lead:03d}}.bin.gz',
        'lat0': meta['lat0'], 'lon0': meta['lon0'],
        'res': {r: {'ni': len(range(0, meta['ni'], st)), 'nj': len(range(0, meta['nj'], st)),
                    'deg': meta['dlat'] * st} for r, st in RES.items()},
        'vars': [{k: v[k] for k in ('id', 'unit', 'scale', 'offset')} for v in GLOBE_VARS],
        'leadsH': [int(h) for h in leads], 'missing': missing, 'bytes': int(total_bytes),
    }
