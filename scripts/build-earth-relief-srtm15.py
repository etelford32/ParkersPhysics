#!/usr/bin/env python3
"""
build-earth-relief-srtm15.py — EarthView's global relief map, baked from SRTM15+.

WHAT IT REPLACES. EarthView's globe was shaded and (in the 3D terrain patch, before real
tiles arrive) raised from `earth-topology.png`: 2048×1024 (0.176°, ~20 km), EIGHT BITS,
sea level at 0, 25.14 m a level (MEASURED, scripts/calibrate-earth-relief.py). Eight bits
is the problem: over the Sahara the whole map holds 85 levels and the median step between
neighbouring texels is under one level, so every derivative read the quantisation
staircase (js/earth-skin.js topoGradient's comment). Its provenance is whatever the
three-globe example set credits (assets/earth/SOURCES.md).

WHAT THIS WRITES. `assets/earth/relief16-5m.bin.gz` + `relief16-5m.json`: 4320×2160 cells of
5′ (0.0833°, ~9 km at the equator), each the MEAN of the 20×20 SRTM15+ 15″ cells it covers,
WITH EVERY CELL BELOW SEA LEVEL COUNTED AS 0 — the old map's own convention (ocean,
the Caspian and the Dead Sea all at 0, a coastline cell the land share of its height), so
every consumer that reads `u_topology` keeps its meaning. Quantised to 1 m and stored as the
sea-floor world grid is (js/seafloor/bathy.js `decodeWorld`, encoding
'q-delta-rows-shuffled': row-delta int16, low bytes then high bytes, gzip), rows NORTH →
SOUTH (EarthView samples with flipY false, v = 0 at the north pole). Bathymetry is NOT in
this file on purpose: the globe does not draw the sea floor (data/seafloor/world.bin.gz
carries it at 0.25° for sea-floor.html).

SOURCE: Tozer et al. (2019) SRTM15+ V2.7 (Earth and Space Science 6, doi:10.1029/2019EA000658),
public domain per its README, the SAME pinned file scripts/build-seafloor-srtm15.py reads
(86400×43200 pixel-registered 15″ cells, row 0 = SOUTH — flipped once, here). On land
SRTM15+ is SRTM / ASTER / ArcticDEM / REMA as Tozer compiled them.

USAGE
  python3 scripts/build-earth-relief-srtm15.py --raw <dir> [--download]   # writes the two files
  python3 scripts/build-earth-relief-srtm15.py --raw <dir> --check        # rebuilds, compares byte for byte
Needs numpy + h5py. ~3–6 min on one core; reads the 6.6 GB file once, one 1° band at a time.
"""
import argparse, gzip, hashlib, json, os, sys, time

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'assets', 'earth')
BIN, META = 'relief16-5m.bin.gz', 'relief16-5m.json'
BASE_URL = 'https://topex.ucsd.edu/pub/srtm15_plus/'
NAME = 'SRTM15_V2.7.nc'
PIN = (6558708000, 'd8d1c2bbec955919ef585a3f25f653eb2d79136d074d7a065a38cb5352784772')   # = build-seafloor-srtm15.py's pin
N_LON, N_LAT, PER_DEG = 86400, 43200, 240
FACTOR = 20                     # 15″ cells per 5′ cell, each axis
QUANT_M = 1
NX, NY = N_LON // FACTOR, N_LAT // FACTOR
STEP_DEG = FACTOR / PER_DEG


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''): h.update(b)
    return h.hexdigest()


def bake(raw):
    import h5py
    p = os.path.join(raw, NAME)
    if os.path.getsize(p) != PIN[0]: raise SystemExit(f'{NAME}: {os.path.getsize(p)} bytes, pinned {PIN[0]}')
    print('verifying sha256 …', flush=True)
    if sha256(p) != PIN[1]: raise SystemExit(f'{NAME}: sha256 does not match the pin')
    z = h5py.File(p, 'r')['z']
    assert z.shape == (N_LAT, N_LON), z.shape
    mean = np.zeros((NY, NX), dtype=np.float64)        # row 0 = SOUTH while accumulating
    t0 = time.time()
    band = PER_DEG                                        # one degree of 15″ rows
    for r0 in range(0, N_LAT, band):
        blk = np.asarray(z[r0:r0 + band, :], dtype=np.float64)
        np.maximum(blk, 0, out=blk)                       # below sea level counts as 0 (the old map's convention)
        k = band // FACTOR
        mean[r0 // FACTOR: r0 // FACTOR + k] = blk.reshape(k, FACTOR, NX, FACTOR).mean(axis=(1, 3))
        if (r0 // band) % 20 == 0: print(f'  lat {-90 + r0 / PER_DEG:+5.0f}°  {time.time() - t0:5.0f} s', flush=True)
    mean = mean[::-1]                                     # flip ONCE: north row first
    q = np.rint(mean / QUANT_M).astype(np.int32)
    d = q.copy(); d[:, 1:] = q[:, 1:] - q[:, :-1]; d[1:, 0] = q[1:, 0] - q[:-1, 0]
    if np.abs(d).max() > 32767: raise SystemExit('delta overflows int16')
    b2 = np.frombuffer(d.astype('<i2').tobytes(), dtype=np.uint8).reshape(-1, 2)
    blob = gzip.compress(np.concatenate([b2[:, 0], b2[:, 1]]).tobytes(), compresslevel=9, mtime=0)
    land = q > 0
    meta = dict(
        file=BIN, encoding='q-delta-rows-shuffled', quant_m=QUANT_M, step_deg=STEP_DEG, nx=NX, ny=NY,
        north=90, west=-180, cell='centre', rows='north-to-south', polar_cap_deg=None,
        content='mean elevation of the 15″ cells in each 5′ cell, below-sea-level cells counted as 0 (m)',
        source=dict(name='SRTM15+ V2.7', citation='Tozer et al. 2019, Earth and Space Science 6, doi:10.1029/2019EA000658',
                    url=BASE_URL + NAME, bytes=PIN[0], sha256=PIN[1], licence='public domain (SRTM15+ README)'),
        stats=dict(max_m=int(q.max()), land_cells=int(land.sum()),
                   mean_land_m=round(float(q[land].mean()), 1)),
        bytes=len(blob), sha256=hashlib.sha256(blob).hexdigest(),
    )
    return blob, (json.dumps(meta, indent=1) + '\n').encode()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', required=True, help='directory holding SRTM15_V2.7.nc')
    ap.add_argument('--download', action='store_true')
    ap.add_argument('--check', action='store_true', help='rebuild and compare with the committed files')
    a = ap.parse_args()
    p = os.path.join(a.raw, NAME)
    if a.download and not os.path.exists(p):
        import urllib.request
        print('downloading', NAME, flush=True)
        urllib.request.urlretrieve(BASE_URL + NAME, p + '.part'); os.replace(p + '.part', p)
    if not os.path.exists(p): raise SystemExit(f'missing {p} (use --download)')
    blob, meta = bake(a.raw)
    outs = {BIN: blob, META: meta}
    if a.check:
        bad = [n for n, b in outs.items() if open(os.path.join(OUT_DIR, n), 'rb').read() != b]
        if bad: raise SystemExit(f'stale: {bad} — re-run without --check')
        print('check OK: relief files reproduce byte for byte'); return
    for n, b in outs.items():
        with open(os.path.join(OUT_DIR, n), 'wb') as f: f.write(b)
        print(f'wrote assets/earth/{n} ({len(b):,} bytes)')


if __name__ == '__main__':
    main()
