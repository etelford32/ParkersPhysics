#!/usr/bin/env python3
"""
build-seafloor-survey-grav.py — the satellite gravity's own error, everywhere (SEA_FLOOR_EARTH_PLAN.md S5).

    python3 scripts/build-seafloor-survey-grav.py --grav <dir>           # bake
    python3 scripts/build-seafloor-survey-grav.py --grav <dir> --check   # byte-compare

Reads Sandwell & Smith V34.1's ERROR grid (grav_error_34.1.nc, 1′, −80…+80°, sha256-pinned in
build-seafloor-gravity.py — the ONE pin) and writes data/seafloor/survey-grav-error.bin.gz: the world on
the 0.25° grid of world.bin.gz (1440 × 720, row 0 north, cell-centred), uint8 = the MEAN 1′ error in
the cell × 10 (0.1 mGal, capped at 254), 255 = no value (land, or past ±80° where the grid stops —
never filled). It feeds the survey simulator's PRIORITY index only (js/seafloor/survey.js), which says
it is a ranking, not an error in metres.
"""
import argparse, gzip, hashlib, importlib.util, os
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'seafloor', 'survey-grav-error.bin.gz')
STEP = 0.25
PER1 = 60
N = int(STEP * PER1)    # 15 × 15 one-minute cells per output cell


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--grav', required=True); ap.add_argument('--check', action='store_true'); ap.add_argument('--no-verify', action='store_true')
    a = ap.parse_args()
    import h5py
    spec = importlib.util.spec_from_file_location('g', os.path.join(ROOT, 'scripts', 'build-seafloor-gravity.py'))
    G = importlib.util.module_from_spec(spec); spec.loader.exec_module(G)
    p = os.path.join(a.grav, 'grav_error_34.1.nc')
    size, dig = G.GRAV['grav_error_34.1.nc']
    if not a.no_verify:
        h = hashlib.sha256()
        with open(p, 'rb') as f:
            for b in iter(lambda: f.read(1 << 22), b''): h.update(b)
        if os.path.getsize(p) != size or h.hexdigest() != dig: raise SystemExit('grav_error_34.1.nc does not match the pin')
    z = h5py.File(p, 'r')['z']                       # rows start at −80 (south-first)
    ny, nx = int(180 / STEP), int(360 / STEP)
    out = np.full((ny, nx), 255, dtype=np.uint8)
    rows_band = 16 * N
    for r0 in range(0, z.shape[0], rows_band):
        blk = np.asarray(z[r0:r0 + rows_band, :], dtype=np.float64)
        nb = blk.shape[0] // N
        b = blk[:nb * N].reshape(nb, N, nx, N)
        ok = np.isfinite(b)
        cnt = ok.sum(axis=(1, 3)); s = np.where(ok, b, 0).sum(axis=(1, 3))
        mean = np.where(cnt > 0, s / np.maximum(cnt, 1), np.nan)
        q = np.where(np.isfinite(mean), np.clip(np.rint(mean * 10), 0, 254), 255).astype(np.uint8)
        # output row j counts from the north: latitude band south edge = −80 + (r0/N + k)·STEP
        for k in range(nb):
            south = -80 + (r0 // N + k) * STEP
            j = int(round((90 - (south + STEP)) / STEP))
            out[j] = q[k]
    blob = gzip.compress(out.tobytes(), compresslevel=9, mtime=0)
    if a.check:
        if open(OUT, 'rb').read() != blob: raise SystemExit('stale: survey-grav-error.bin.gz')
        print('ok: reproduces byte-for-byte')
    else:
        open(OUT, 'wb').write(blob)
        v = out[out != 255]
        print(f'wrote {len(blob) / 1024:.0f} KB; {v.size} cells, median {np.median(v) / 10:.1f} mGal')


if __name__ == '__main__':
    main()
