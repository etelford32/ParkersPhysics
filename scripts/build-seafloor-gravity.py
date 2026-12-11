#!/usr/bin/env python3
"""
build-seafloor-gravity.py — the satellite instrument's input at each site (SEA_FLOOR_EARTH_PLAN.md S3).

    python3 scripts/build-seafloor-gravity.py --grav <dir> --raw <srtm15 dir>          # bake
    python3 scripts/build-seafloor-gravity.py --grav <dir> --raw <srtm15 dir> --check  # byte-compare

SOURCES
  - Sandwell & Smith global marine gravity V34.1 (Sept 2026; free-air anomaly, mGal) and its error grid,
    topex.ucsd.edu/pub/global_grav_1min — 1′ pixel-registered, −80…+80° latitude. Derived from satellite
    ALTIMETRY only; no ship soundings go into it, which is what makes it an independent instrument.
  - SRTM15+ V2.7 depth and its source-ID grid (the same files build-seafloor-srtm15.py reads).
Both sha256-pinned below.

WHAT IT WRITES (data/seafloor/)
  <id>.grav.bin.gz   one window per site on a 2′ CELL grid (row 0 north), ±3.5° of latitude and
                     ±3.5°/cos φ of longitude (capped at 7°), four planes in this order:
                       int16 LE  elevation (m)        mean of the cell's 8 × 8 SRTM15+ 15″ cells
                       int16 LE  gravity (0.1 mGal)   mean of the cell's 2 × 2 1′ cells (the field is
                                                      low-passed at ~16 km by its makers, so a mean of
                                                      3.7 km cells removes nothing it carries)
                       uint8     gravity error (0.1 mGal, capped 254; 255 = none)   max of the 2 × 2
                       uint8     how many of the cell's 64 15″ cells a ship/survey fixed (0..64);
                                 255 = no ocean in the cell
  gravity-index.json geometry per site, the pins, and the sites left out (a window past ±80° has no
                     gravity — never filled).
A 2′ cell is TRUTH for the hold-out score only when all 64 of its 15″ cells were measured; the
mean of 64 measured depths is a measurement, not an interpolation.
"""
import argparse, gzip, hashlib, json, math, os, re, sys, time
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'seafloor')
GRAV = {   # name → (bytes, sha256), pinned 2026-11-30
    'grav_34.1.nc': (627693146, '95cee077c84c88dccba27489b6323c3a4e4fb7cd5fa102842b4a124795018cc0'),
    'grav_error_34.1.nc': (205665412, '8c34f9f0e14ec5183f078356f7b43f630e2116b507e137185ba3b6b9ede87f0c'),
}
GRAV_URL = 'https://topex.ucsd.edu/pub/global_grav_1min/'
BAKED = '2026-11-30'
STEP_MIN = 2                    # the window grid, arc-minutes
HALF_LAT = 3.5                  # degrees
HALF_LON_CAP = 7.0
PER15 = 240                     # SRTM15+ cells per degree
PER1 = 60                       # gravity cells per degree
GRAV_LAT_LIMIT = 80.0


def sha256(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''): h.update(b)
    return h.hexdigest()


def load_bake15():
    import importlib.util
    spec = importlib.util.spec_from_file_location('b15', os.path.join(ROOT, 'scripts', 'build-seafloor-srtm15.py'))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


def load_sites():
    src = open(os.path.join(ROOT, 'js', 'seafloor', 'sites.js'), encoding='utf-8').read()
    return [dict(id=m.group(1), lat=float(m.group(2)), lon=float(m.group(3))) for m in
            re.finditer(r"\{ id: '([^']+)',.*?lat: ([-\d.]+),\s*lon: ([-\d.]+)", src)]


def read_cols(ds, r0, r1, c0, c1, ncols):
    """Rows [r0, r1) × cols [c0, c1) of a global grid, columns wrapping at the dateline."""
    if c0 >= 0 and c1 <= ncols: return np.asarray(ds[r0:r1, c0:c1])
    idx = np.arange(c0, c1) % ncols
    lo, hi = idx.min(), idx.max() + 1
    blk = np.asarray(ds[r0:r1, lo:hi])
    return blk[:, idx - lo]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--grav', required=True); ap.add_argument('--raw', required=True)
    ap.add_argument('--check', action='store_true'); ap.add_argument('--no-verify', action='store_true')
    a = ap.parse_args()
    import h5py
    B = load_bake15()
    if not a.no_verify:
        for n, (size, dig) in GRAV.items():
            p = os.path.join(a.grav, n)
            if os.path.getsize(p) != size or sha256(p) != dig: raise SystemExit(f'{n}: does not match the pin')
        B.verify(a.raw)
    lut, _, _ = B.class_table(a.raw)
    fz = h5py.File(os.path.join(a.raw, 'SRTM15_V2.7.nc'), 'r')['z']
    fs = h5py.File(os.path.join(a.raw, 'SID_V2.7.nc'), 'r')['z']
    fg = h5py.File(os.path.join(a.grav, 'grav_34.1.nc'), 'r')['z']
    fe = h5py.File(os.path.join(a.grav, 'grav_error_34.1.nc'), 'r')['z']
    step = STEP_MIN / 60
    rows, skipped, outputs = [], [], {}
    for s in load_sites():
        north = math.ceil((s['lat'] + HALF_LAT) / step) * step
        south = math.floor((s['lat'] - HALF_LAT) / step) * step
        half_lon = min(HALF_LAT / max(math.cos(math.radians(s['lat'])), 0.2), HALF_LON_CAP)
        west = math.floor((s['lon'] - half_lon) / step) * step
        east = math.ceil((s['lon'] + half_lon) / step) * step
        if north > GRAV_LAT_LIMIT or south < -GRAV_LAT_LIMIT:
            skipped.append(dict(id=s['id'], reason=f'window reaches {max(abs(north), abs(south)):.1f}°; the gravity grid stops at ±80°'))
            continue
        ny, nx = int(round((north - south) / step)), int(round((east - west) / step))
        # SRTM15+ (south-first rows) over the window, then 8 × 8 blocks
        r0 = int(round((south + 90) * PER15)); r1 = r0 + ny * 8
        c0 = int(round((west + 180) * PER15)); c1 = c0 + nx * 8
        z = np.rint(read_cols(fz, r0, r1, c0, c1, 360 * PER15)).astype(np.int32)[::-1]
        sid = read_cols(fs, r0, r1, c0, c1, 360 * PER15).astype(np.int64)[::-1]
        sid[(sid < 0) | (sid > 65536)] = 0
        lake = (sid > 0) & (lut[sid] == B.C_LAKE)
        ocean = (z < 0) & ~lake
        meas = ocean & (sid > 0)
        elev = z.reshape(ny, 8, nx, 8).mean(axis=(1, 3))
        n_ocean = ocean.reshape(ny, 8, nx, 8).sum(axis=(1, 3))
        n_meas = meas.reshape(ny, 8, nx, 8).sum(axis=(1, 3))
        share = np.where(n_ocean > 0, n_meas, 255).astype(np.uint8)
        # gravity (1′, rows start at −80)
        g0 = int(round((south + 80) * PER1)); g1 = g0 + ny * 2
        h0 = int(round((west + 180) * PER1)); h1 = h0 + nx * 2
        g = read_cols(fg, g0, g1, h0, h1, 360 * PER1)[::-1]
        e = read_cols(fe, g0, g1, h0, h1, 360 * PER1)[::-1]
        if not np.isfinite(g).all():
            skipped.append(dict(id=s['id'], reason=f'{int((~np.isfinite(g)).sum())} gravity cells are empty (land or coast mask); the window is not filled'))
            continue
        gm = g.reshape(ny, 2, nx, 2).mean(axis=(1, 3))
        em = np.nanmax(e.reshape(ny, 2, nx, 2), axis=(1, 3))
        gq = np.clip(np.rint(gm * 10), -32768, 32767).astype('<i2')
        eq = np.where(np.isfinite(em), np.clip(np.rint(em * 10), 0, 254), 255).astype(np.uint8)
        raw = np.clip(np.rint(elev), -32768, 32767).astype('<i2').tobytes() + gq.tobytes() + eq.tobytes() + share.tobytes()
        name = f"{s['id']}.grav.bin.gz"
        outputs[name] = gzip.compress(raw, compresslevel=9, mtime=0)
        full = int((share == 64).sum())
        rows.append(dict(id=s['id'], file=name, north=round(north, 6), west=round(((west + 180) % 360) - 180, 6), step_deg=round(step, 8), nx=nx, ny=ny,
                         fully_measured_cells=full, ocean_cells=int((share != 255).sum()), bytes=len(outputs[name])))
        print(f"{s['id']:16s} {nx}x{ny}  fully measured 2′ cells {full:6d}  ({len(outputs[name]) / 1024:.0f} KB)", flush=True)
    index = dict(format='seafloor-gravity-windows-v1', baked=BAKED,
                 source='Sandwell & Smith marine gravity V34.1 (topex.ucsd.edu/pub/global_grav_1min) + SRTM15+ V2.7 and SID_V2.7',
                 pins={**{k: v[1] for k, v in GRAV.items()}, **{k: v[1] for k, v in B.SOURCES.items()}},
                 cell='2′ cells, centre-registered, row 0 north',
                 planes=['int16 elevation m (mean of 8×8 15″)', 'int16 free-air gravity 0.1 mGal (mean of 2×2 1′)', 'uint8 gravity error 0.1 mGal (max of 2×2; 255 none)', 'uint8 measured 15″ cells of 64 (255 = no ocean)'],
                 truth_rule='a cell is truth for the hold-out only when all 64 of its 15″ cells were measured',
                 sites=rows, skipped=skipped)
    outputs['gravity-index.json'] = (json.dumps(index, indent=1) + '\n').encode()
    if a.check:
        bad = [k for k, v in outputs.items() if open(os.path.join(OUT, k), 'rb').read() != v]
        if bad: raise SystemExit('stale: ' + ', '.join(bad))
        print('ok: reproduces byte-for-byte')
    else:
        for k, v in outputs.items(): open(os.path.join(OUT, k), 'wb').write(v)
        print(f'wrote {len(rows)} windows, skipped {len(skipped)}; {sum(len(v) for v in outputs.values()) / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
