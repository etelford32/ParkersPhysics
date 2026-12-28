#!/usr/bin/env python3
"""build-chicxulub-paleodem.py — the planet's surface at the K–Pg boundary, for the Chicxulub tsunami.

    python3 scripts/build-chicxulub-paleodem.py [--dem ZIP] [--model ZIP] [--check]      (pip: h5py numpy)

Source (both CC BY 4.0, from EarthByte's server, sha256-pinned below):
  * Scotese & Wright 2018, PALEOMAP Paleodigital Elevation Models (PaleoDEMs) for the Phanerozoic — the 1° grid
    'Map16 … KT_Boundary_65Ma' (its own history attribute names the 66 Ma map): land height and sea depth, metres.
  * Scotese 2016, PALEOMAP global plate model — only the rotation rows on the chain from the Yucatán block
    (plate 205) to the model's root, so js/paleo/rotations.js can place the crater in the SAME frame as the grid.

Nothing is resampled or smoothed: the output holds the grid's own 181 × 361 node values (rounded to whole metres),
rows north → south, columns from 180° W. --check re-reads the sources and fails if the output differs.
"""
import sys, os, io, json, gzip, zipfile, hashlib, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data/chicxulub/paleodem-66.json.gz')
BASE = 'https://www.earthbyte.org/webdav/ftp/Data_Collections/'
DEM = dict(url=BASE + 'Scotese_Wright_2018_PaleoDEM/Scotese_Wright_2018_Maps_1-88_1degX1deg_PaleoDEMS_nc.zip',
           sha256='7014767a168c28d3762f55117ebafcd0f6b6b90029a495e2d14fd23f94abc16d',
           member='Scotese_Wright_2018_Maps_1-88_1degX1deg_PaleoDEMS_nc_v2/Map16_PALEOMAP_1deg_KT_Boundary_65Ma.nc')
MODEL = dict(url=BASE + 'Scotese2016/PALEOMAP_GlobalPlateModel.zip',
             sha256='5e776adb4e26a812f1acb97c58e9ace7e33a972e5b615ee039bbc70611cf6d27',
             member='PALEOMAP_GlobalPlateModel/PALEOMAP_PlateModel.rot')
YUCATAN = 205
# the plates whose places the page names on the globe (js/chicxulub/paleo-globe.js PLACES), placed by the map's OWN plate model
NAMED = {101, 201, 301, 401, 501, 701, 801, 802}


def fetch(spec, local):
    if local:
        b = open(local, 'rb').read()
    else:
        b = urllib.request.urlopen(spec['url'], timeout=300).read()
    h = hashlib.sha256(b).hexdigest()
    if h != spec['sha256']:
        sys.exit(f"{spec['url']}: sha256 {h}, expected {spec['sha256']} — the source moved; nothing written")
    return zipfile.ZipFile(io.BytesIO(b)).read(spec['member'])


def parse_rot(text):
    """PLATES4 rows → [moving, fixed, [[age, lat, lon, angle], …]] in file order; a new sequence when the fixed plate changes."""
    seqs = []
    for line in text.splitlines():
        body = line.split('!')[0].split()
        if len(body) < 6:
            continue
        moving, age, lat, lon, ang, fixed = int(body[0]), float(body[1]), float(body[2]), float(body[3]), float(body[4]), int(body[5])
        if moving == 999:
            continue
        if seqs and seqs[-1][0] == moving and seqs[-1][1] == fixed:
            seqs[-1][2].append([age, lat, lon, ang])
        else:
            seqs.append([moving, fixed, [[age, lat, lon, ang]]])
    return seqs


def main():
    import h5py, numpy as np
    arg = lambda k: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None
    nc = fetch(DEM, arg('--dem'))
    f = h5py.File(io.BytesIO(nc), 'r')
    lat, lon, z = f['lat'][:], f['lon'][:], f['z'][:]
    assert z.shape == (181, 361) and abs(lat[0] + 90) < 1e-6 and abs(lat[-1] - 90) < 1e-6 and abs(lon[0] + 180) < 1e-6 and abs(lon[-1] - 180) < 1e-6, 'unexpected grid'
    assert not np.isnan(z).any(), 'grid has holes'
    zi = np.rint(z[::-1, :]).astype(int)                    # north → south
    seqs = parse_rot(fetch(MODEL, arg('--model')).decode('latin-1'))
    chain, want = [], {YUCATAN} | NAMED
    for _ in range(12):                                     # walk up every fixed plate the chain can reach
        add = {s[1] for s in seqs if s[0] in want} - want - {0}
        if not add:
            break
        want |= add
    chain = [s for s in seqs if s[0] in want]
    out = {
        'meta': {
            'title': 'PALEOMAP PaleoDEM at the K–Pg boundary (1°)',
            'citation': 'Scotese, C. R. & Wright, N. (2018). PALEOMAP Paleodigital Elevation Models (PaleoDEMS) for the Phanerozoic. PALEOMAP Project.',
            'modelCitation': 'Scotese, C. R. (2016). PALEOMAP PaleoAtlas for GPlates and the PaleoData Plotter Program (PALEOMAP global plate model).',
            'licence': 'CC BY 4.0', 'sources': [DEM, MODEL], 'history': f.attrs['history'].decode(),
            'grid': {'nLat': 181, 'nLon': 361, 'stepDeg': 1, 'lat0': 90, 'lon0': -180, 'rows': 'north→south', 'units': 'm; > 0 land, < 0 sea floor', 'registration': 'gridline'},
            'frame': 'PALEOMAP (palaeomagnetic) at the map\'s age — NOT the mantle frame of the page\'s other 66 Ma positions',
            'craterPlate': YUCATAN, 'range': [int(zi.min()), int(zi.max())],
        },
        'rotations': {'meta': {'model': 'PALEOMAP 2016 (the chains of plate 205, the crater, and of the plates the page names)'}, 'sequences': chain},
        'z': zi.flatten().tolist(),
    }
    raw = (json.dumps(out, separators=(',', ':')) + '\n').encode()
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode='wb', mtime=0, compresslevel=9) as g:
        g.write(raw)
    data = buf.getvalue()
    if '--check' in sys.argv:
        have = open(OUT, 'rb').read() if os.path.exists(OUT) else b''
        if gzip.decompress(have) != raw if have else True:
            sys.exit('data/chicxulub/paleodem-66.json.gz is stale — re-run scripts/build-chicxulub-paleodem.py')
        print('paleodem-66.json.gz up to date')
        return
    open(OUT, 'wb').write(data)
    print('wrote', os.path.relpath(OUT, ROOT), len(data), 'bytes;', len(chain), 'rotation sequences; z', zi.min(), '…', zi.max())


if __name__ == '__main__':
    main()
