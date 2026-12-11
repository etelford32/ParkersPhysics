#!/usr/bin/env python3
"""
build-drainage-fixture.py — a REAL elevation window for tests/earth-drainage.mjs.

Samples the public AWS Terrain Tiles (Terrarium, the same tiles EarthView's 3D patch and Climalytix
read through /api/climalytix/dem) at the 3D patch's own vertex grid over a box, bilinear between
pixel centres, and writes heights in PATCH vertex order (row 0 = SOUTH), whole metres.
The fixture is REAL data — never hand-edit it; re-run this to rebake.

  python3 scripts/build-drainage-fixture.py   # writes tests/fixtures/earth-drainage/*.json
"""
import io, json, math, os, urllib.request
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
BOXES = {
    # The Grand Canyon: a deep, unambiguous drainage (the Colorado River) cut through plateaus.
    'grand-canyon': dict(latMin=35.95, latMax=36.45, lonMin=-112.65, lonSpan=0.6, segs=128, z=11),
}
_cache = {}


def tile(z, x, y):
    k = (z, x, y)
    if k not in _cache:
        raw = urllib.request.urlopen(URL.format(z=z, x=x, y=y), timeout=30).read()
        im = Image.open(io.BytesIO(raw)).convert('RGB')
        _cache[k] = im.load()
    return _cache[k]


def height(z, px, py):
    """Height at global pixel coords (pixel CENTRES at +0.5), nearest pixel of the Terrarium encoding."""
    x, y = int(px // 256), int(py // 256)
    p = tile(z, x, y)[int(px) % 256, int(py) % 256]
    return p[0] * 256 + p[1] + p[2] / 256 - 32768


def sample(z, lat, lon):
    n = 256 * 2 ** z
    fx = (lon + 180) / 360 * n - 0.5
    s = math.sin(math.radians(lat))
    fy = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n - 0.5
    x0, y0 = math.floor(fx), math.floor(fy); u, v = fx - x0, fy - y0
    h = lambda a, b: height(z, a + 0.5, b + 0.5)
    return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v


for name, b in BOXES.items():
    nv = b['segs'] + 1
    hs = []
    for i in range(nv):
        lat = b['latMin'] + (b['latMax'] - b['latMin']) * i / b['segs']
        for j in range(nv):
            hs.append(round(sample(b['z'], lat, b['lonMin'] + b['lonSpan'] * j / b['segs'])))
    out = dict(source='AWS Terrain Tiles (Terrarium), zoom %d, bilinear at the patch vertex grid' % b['z'],
               box={k: b[k] for k in ('latMin', 'latMax', 'lonMin', 'lonSpan', 'segs')}, rows='south-to-north', heights=hs)
    p = os.path.join(ROOT, 'tests', 'fixtures', 'earth-drainage', name + '.json')
    with open(p, 'w') as f: json.dump(out, f, separators=(',', ':'))
    print('wrote', os.path.relpath(p, ROOT), 'min', min(hs), 'max', max(hs))
