#!/usr/bin/env python3
"""
seafloor_srtm15_test.py — the SRTM15+ tile bake against an INDEPENDENT read of the source file.

    python3 tests/seafloor_srtm15_test.py --raw <dir>            # check (needs SRTM15_V2.7.nc + SID_V2.7.nc)
    python3 tests/seafloor_srtm15_test.py --raw <dir> --write    # also (re)write the JS gate's fixture

The baker reads the netCDF through h5py's dataset slicing. This test reads the SAME cells a second
way — each HDF5 chunk's raw bytes from the file at the offset the chunk index gives, inflated with
zlib and un-shuffled by hand — and requires the two to agree exactly, then requires the baked tile
(scripts/build-seafloor-srtm15.py `band` + `tile_bytes`) to carry exactly those values, north-up.
NEGATIVE CONTROL: the same raw chunk read WITHOUT un-shuffling must disagree.

--write stores one REAL tile (the one holding Challenger Deep) and the independently-read values at
sample pixels in tests/fixtures/seafloor/, which tests/seafloor-srtm15.mjs reads through
js/seafloor/srtm15-tile.js — the two languages pinned to the same bytes (the Climalytix tile rule).
Never hand-edit the fixture.
"""
import argparse, gzip, importlib.util, json, os, sys, zlib
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location('bake', os.path.join(ROOT, 'scripts', 'build-seafloor-srtm15.py'))
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)
FIX = os.path.join(ROOT, 'tests', 'fixtures', 'seafloor')
TY, TX = 78, 322        # 11–12°N, 142–143°E: Challenger Deep, densely surveyed and predicted side by side


def raw_window(path, r0, r1, c0, c1, shuffle=True):
    """Rows [r0,r1) × cols [c0,c1) of variable z, read chunk by chunk from the file's own bytes."""
    import h5py
    f = h5py.File(path, 'r'); d = f['z']; ch = d.chunks; dt = d.dtype
    out = np.empty((r1 - r0, c1 - c0), dtype=dt)
    blob = open(path, 'rb')
    for cr in range(r0 // ch[0] * ch[0], r1, ch[0]):
        for cc in range(c0 // ch[1] * ch[1], c1, ch[1]):
            info = d.id.get_chunk_info_by_coord((cr, cc))
            blob.seek(info.byte_offset); raw = zlib.decompress(blob.read(info.size))
            n = ch[0] * ch[1]
            if shuffle: arr = np.frombuffer(raw, dtype=np.uint8).reshape(dt.itemsize, n).T.copy().view(dt).reshape(ch)
            else: arr = np.frombuffer(raw, dtype=dt).reshape(ch)
            a0, a1 = max(r0, cr), min(r1, cr + ch[0]); b0, b1 = max(c0, cc), min(c1, cc + ch[1])
            out[a0 - r0:a1 - r0, b0 - c0:b1 - c0] = arr[a0 - cr:a1 - cr, b0 - cc:b1 - cc]
    assert d.compression == 'gzip' and d.shuffle, 'the source is no longer deflate + shuffle; re-read the format'
    return out


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--raw', required=True); ap.add_argument('--write', action='store_true')
    a = ap.parse_args()
    import h5py
    pz, ps = os.path.join(a.raw, 'SRTM15_V2.7.nc'), os.path.join(a.raw, 'SID_V2.7.nc')
    north = 90 - TY; r1 = (north + 90) * B.PER_DEG; r0 = r1 - B.TILE; c0 = TX * B.TILE; c1 = c0 + B.TILE
    z_raw = raw_window(pz, r0, r1, c0, c1)[::-1]; s_raw = raw_window(ps, r0, r1, c0, c1)[::-1]
    fz = h5py.File(pz, 'r')['z']; fs = h5py.File(ps, 'r')['z']
    assert np.array_equal(z_raw, np.asarray(fz[r0:r1, c0:c1])[::-1]), 'chunk-level read != h5py slicing (SRTM15)'
    assert np.array_equal(s_raw, np.asarray(fs[r0:r1, c0:c1])[::-1]), 'chunk-level read != h5py slicing (SID)'
    bad = raw_window(pz, r0, r1, c0, c1, shuffle=False)[::-1]
    assert np.mean(bad != z_raw) > 0.5, 'NEGATIVE CONTROL: a read without un-shuffling should be garbage'
    print('ok  independent chunk read == h5py, un-shuffle control fails as it must')

    lut, _, _ = B.class_table(a.raw)
    elev, s, cls_of, ocean, meas, cls = B.band(fz, fs, lut, TY)
    te = elev[:, c0:c1]; tc = cls[:, c0:c1]
    assert np.array_equal(te, np.rint(z_raw).astype(np.int32)), 'baked elevation != source'
    sid = s_raw.astype(np.int64)
    assert np.array_equal(tc == B.C_PRED, (te < 0) & (sid == 0)), 'predicted cells are exactly ocean with source id 0'
    assert np.array_equal(tc == B.C_LAND, (te >= 0) & ~((sid > 0) & (lut[np.clip(sid, 0, 65536)] == B.C_LAKE))), 'land is elevation >= 0'
    tb = B.tile_bytes(np.clip(te, -32768, 32767), tc)
    raw = gzip.decompress(tb)
    assert len(raw) == 3 * B.TILE * B.TILE
    back = np.frombuffer(raw[:2 * B.TILE * B.TILE], dtype='<i2').reshape(B.TILE, B.TILE)
    assert np.array_equal(back, te), 'tile bytes round-trip'
    j, i = np.unravel_index(np.argmin(te), te.shape)
    print(f'ok  tile {TY}/{TX}: deepest {-te[j, i]} m, {100 * (tc[te < 0] != B.C_PRED).mean():.1f} % of its ocean cells measured')

    if a.write:
        os.makedirs(FIX, exist_ok=True)
        open(os.path.join(FIX, f'srtm15-tile-{TY}-{TX}.bin.gz'), 'wb').write(tb)
        rng = np.random.default_rng(7)
        pts = [(int(j), int(i))] + [(int(r), int(c)) for r, c in zip(rng.integers(0, B.TILE, 40), rng.integers(0, B.TILE, 40))]
        samples = [dict(row=r, col=c, lat=round(north - (r + 0.5) / B.PER_DEG, 9), lon=round(-180 + TX + (c + 0.5) / B.PER_DEG, 9),
                        elev=int(np.rint(z_raw[r, c])), sid=int(s_raw[r, c]), cls=int(tc[r, c])) for r, c in pts]
        # bilinear oracle at points between pixel centres, computed here from the independent read
        bil = []
        for _ in range(20):
            fr, fc = rng.uniform(1, B.TILE - 2), rng.uniform(1, B.TILE - 2)
            r, c = int(np.floor(fr)), int(np.floor(fc)); v, u = fr - r, fc - c
            Z = np.rint(z_raw).astype(np.float64)
            val = (Z[r, c] * (1 - u) + Z[r, c + 1] * u) * (1 - v) + (Z[r + 1, c] * (1 - u) + Z[r + 1, c + 1] * u) * v
            bil.append(dict(lat=north - (fr + 0.5) / B.PER_DEG, lon=-180 + TX + (fc + 0.5) / B.PER_DEG, elev=float(val)))
        json.dump(dict(ty=TY, tx=TX, source='SRTM15+ V2.7 + SID V2.7, read chunk by chunk (tests/seafloor_srtm15_test.py)',
                       deepest=dict(row=int(j), col=int(i), depth_m=int(-te[j, i])), samples=samples, bilinear=bil),
                  open(os.path.join(FIX, 'srtm15-oracle.json'), 'w'), indent=1)
        print('wrote the fixture')


if __name__ == '__main__':
    main()
