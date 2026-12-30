#!/usr/bin/env python3
"""
build-earthview-maps.py: EarthView's two measured maps, from NASA GIBS.

  assets/earth/sea-2k.webp     the colour of the sea with no cloud over it (2048 x 1024, sRGB)
  assets/earth/lights-bm.webp  city lights (4096 x 2048, one channel: lamp light, sqrt-coded)
  assets/earth/earthview-maps.json   sources, sha256 of every input, statistics

THE SEA. Blue Marble's sea is a drawn DEPTH CHART: mid-ocean ridges in lighter blue, shelves in
bright blue, none of which any satellite sees. This one is measured: DAYS daily true-colour
pictures from VIIRS on NOAA-20 (cloud, haze and Sun glint only ever make a sea pixel BRIGHTER), and
at each pixel the mean of the looks between the LO and HI quantiles of brightness: dark enough to
be clear, not the very darkest, which are cloud shadow. Open water is then smoothed over ~1 degree
(it changes slowly; what is left at one pixel is thin cloud), and the detail is kept near coasts,
where the colour is real (banks, plumes, turbid shallows).

GIBS draws corrected reflectance through a brightening curve (STRETCH, the MODIS Rapid Response
one, from memory, `verified` false). It is undone here so the map holds reflectance, which is what
the page's lighting multiplies. Its check: the clearest water on Earth, the South Pacific gyre,
must come out at the reflectance ocean optics gives it (blue 2-5 %, red well under 1 %).

THE LIGHTS. NASA's Black Marble 2016 (VIIRS_Black_Marble, a yearly composite; it is a 2016 picture
and the page says so). It paints lamps in warm white over a blue moonlit ground; `lamp_light` takes
the ground out by its blue. js/night-lights.js does the same to the 500 m tiles drawn close in, and
tests/night-lights.mjs holds the two to the same bytes.

  python3 scripts/build-earthview-maps.py --raw DIR [--check]
"""
import argparse, base64, gzip, hashlib, io, json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'assets', 'earth')
WMS = ('https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1'
       '&SRS=EPSG:4326&LAYERS={layer}&BBOX={w},{s},{e},{n}&WIDTH={px}&HEIGHT={py}&FORMAT={fmt}&TIME={t}')
SEA_LAYER, LIGHT_LAYER = 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', 'VIIRS_Black_Marble'
DAYS = [(date(2025, 7, 2) + timedelta(days=7 * i)).isoformat() for i in range(52)]
W, H = 4096, 2048
LO, HI = 0.04, 0.16                    # quantiles of the looks that are averaged
STRETCH_IN  = [0, 30, 60, 120, 190, 255]   # reflectance (0-1.1) as 0-255 ...
STRETCH_OUT = [0, 110, 160, 210, 240, 255] # ... to display
HAZE = 0.006                           # sea haze left in the product (it removes the air's blue, not aerosol): the clearest
                                       # water on Earth reads 0.0098 in red here, where water itself sends back almost nothing
CLEAR_RED = 0.0045                     # what is left of that in red
COLD_SEA = (0.0045, 0.012, 0.026)      # polar water, chosen from the map's own 55-60 degree colour
GROUND_BLUE = 0.56                     # Black Marble's moonlit ground: red is this share of blue
GROUND_FLOOR = 3.0


def fetch(url, path):
    if not os.path.exists(path):
        for k in range(4):
            try:
                with urllib.request.urlopen(url, timeout=120) as r:
                    body, kind = r.read(), r.headers.get('Content-Type', '')
                if not kind.startswith('image/'):
                    raise IOError(f'{kind}: {body[:160]!r}')
                with open(path + '.part', 'wb') as f:
                    f.write(body)
                os.replace(path + '.part', path)
                break
            except Exception as e:
                if k == 3:
                    raise
                print('retry', os.path.basename(path), e, file=sys.stderr)
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def rgb(path):
    return np.asarray(Image.open(path).convert('RGB'))


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def lamp_light(px):
    """Display bytes -> lamp light 0-1 (linear). js/night-lights.js lampLight is its twin."""
    p = px.astype(np.float64)
    code = np.clip((p[..., 0] - GROUND_BLUE * p[..., 2] - GROUND_FLOOR) / (255 * (1 - GROUND_BLUE) - GROUND_FLOOR), 0, 1)
    return np.where(code <= 0.04045, code / 12.92, np.power((code + 0.055) / 1.055, 2.4))


def box(a, k, wrap=True):
    """Mean over (2k+1)^2, longitude wrapping; a is H x W (x C) float."""
    p = np.concatenate([a[:, -k:], a, a[:, :k]], 1)
    p = np.concatenate([p[:1].repeat(k, 0), p, p[-1:].repeat(k, 0)], 0)
    c = np.cumsum(np.cumsum(np.pad(p, [(1, 0), (1, 0)] + [(0, 0)] * (a.ndim - 2)), 0), 1)
    n = 2 * k + 1
    return (c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]) / n ** 2


def shallow():
    """1 where the sea is shallower than 100 m, 0 past 200 m (data/seafloor/world.bin.gz, 0.25 deg; js/seafloor/bathy.js decodeWorld).
    Silt and a visible bottom belong to shelves; a grey fringe over deep water is a coast's own cloud."""
    d = os.path.join(ROOT, 'data', 'seafloor')
    with open(os.path.join(d, 'index.json')) as f:
        m = json.load(f)['world']
    with gzip.open(os.path.join(d, m['file'])) as f:
        u = np.frombuffer(f.read(), np.uint8)
    n = m['nx'] * m['ny']
    dz = (u[:n].astype(np.uint16) | (u[n:].astype(np.uint16) << 8)).view(np.int16).reshape(m['ny'], m['nx']).astype(np.int64)
    dz[:, 0] = np.cumsum(dz[:, 0])
    depth = -np.cumsum(dz, 1) * m['quant_m']
    w = box(np.clip((200 - depth) / 100, 0, 1).astype(float), 1)
    im = Image.fromarray(w.astype(np.float32)).resize((W // 2, H // 2), Image.BILINEAR)
    return np.asarray(im).astype(float)


def build_sea(raw):
    files = [os.path.join(raw, f'sea-{d}.jpg') for d in DAYS]
    urls = [WMS.format(layer=SEA_LAYER, w=-180, s=-90, e=180, n=90, px=W, py=H, fmt='image/jpeg', t=d) for d in DAYS]
    with ThreadPoolExecutor(6) as ex:
        shas = list(ex.map(fetch, urls, files))
    stack = np.stack([rgb(f) for f in files])                     # n, H, W, 3
    out, looks = np.zeros((H, W, 3)), np.zeros((H, W))

    def rows(y0):
        s = stack[:, y0:y0 + 64].astype(np.int32)
        k = s.sum(3)
        k[(s.max(3) <= 6)] = 9999                                 # not imaged
        o = np.argsort(k, 0, kind='stable')
        n = (k < 9999).sum(0)
        rank = np.arange(len(DAYS))[:, None, None]
        lo, hi = np.floor(LO * n), np.maximum(np.floor(HI * n), np.floor(LO * n) + 1)
        use = ((rank >= lo) & (rank < hi) & (rank < n))[..., None]
        v = np.take_along_axis(s, o[..., None], 0)
        out[y0:y0 + 64] = (v * use).sum(0) / np.maximum(use.sum(0), 1)
        looks[y0:y0 + 64] = n
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(rows, range(0, H, 64)))
    refl = np.interp(out, STRETCH_OUT, STRETCH_IN) / 255 * 1.1
    # 2 x 2 to 2048 x 1024, then the sea alone.
    refl = refl.reshape(H // 2, 2, W // 2, 2, 3).mean((1, 3))
    looks = looks.reshape(H // 2, 2, W // 2, 2).min((1, 3))
    water = np.asarray(Image.open(os.path.join(OUT, 'water-2k.webp')).convert('L')) > 128
    lum = refl.mean(2)
    ok = water & (looks >= 8) & (lum < 0.30)                      # ice and never-seen water are not sea colour
    def fill(mask, v, ks):
        """v where mask, else the mean of the masked neighbours, from ever wider boxes."""
        r, done = np.where(mask[..., None], v, 0.0), mask.copy()
        for k in ks:
            m = box(mask.astype(float), k)
            f = box(np.where(mask[..., None], v, 0.0), k) / np.maximum(m, 1e-9)[..., None]
            new = ~done & (m > 1e-6)
            r[new] = f[new]; done |= new
        return r, done
    refl = refl - HAZE
    # The stormiest seas were hardly ever clear. Open water is BLACK in red, so red above CLEAR_RED is
    # what cloud and haze add, and they add it to every channel alike: take it off (the "black pixel"
    # correction of ocean colour). Not where red is REAL, near land: silt is as red as it is blue,
    # and sand under shallow water is greener than any cloud; cloud changes neither difference.
    land = (~water).astype(float)
    lat = 90 - (np.arange(H // 2) + 0.5) / (H // 2) * 180
    shore = np.clip(box(land, 12) * 8, 0, 1) * np.clip((64 - np.abs(lat)) / 8, 0, 1)[:, None]
    r3 = box(refl, 1)
    real = np.clip(np.maximum((0.021 - (r3[..., 2] - r3[..., 0])) / 0.010, (r3[..., 1] - r3[..., 0] - 0.0045) / 0.005), 0, 1)
    shore = shore * box(real, 1) * shallow()
    grey = np.maximum(refl[..., 0] - CLEAR_RED, 0) * (1 - shore)
    refl = refl - grey[..., None]
    # Beyond the ice edge there is no clear look at all: a cold-sea colour, blended in.
    polar = np.clip((np.abs(lat) - 62) / 8, 0, 1)[:, None, None]
    refl = refl * (1 - polar) + np.array(COLD_SEA) * polar
    open_sea = ok & (shore <= 0.02)
    m = box(open_sea.astype(float), 9)
    smooth = box(np.where(open_sea[..., None], refl, 0.0), 9) / np.maximum(m, 1e-9)[..., None]
    k = np.where(m > 0.05, 1 - shore, 0)[..., None]
    v = refl * (1 - k) + smooth * k
    # A cell touching land is part land: take its colour from the water beside it.
    clean = ok & (box(land, 1) < 1e-6)
    v, done = fill(clean, v, [1, 2])
    v, done = fill(done | ok, np.where(done[..., None], v, refl), [1, 2, 4, 8, 16, 40, 100, 300])
    v = np.maximum(v, 0.003)
    img = np.rint(srgb(v) * 255).astype(np.uint8)
    y, x = int((90 + 27) / 180 * 1024), int((180 - 110) / 360 * 2048)
    stats = {'gyre_reflectance': [round(float(c), 4) for c in v[y - 8:y + 9, x - 8:x + 9].mean((0, 1))],
             'looks_median': float(np.median(looks[water]))}
    return img, dict(zip(DAYS, shas)), stats


def build_lights(raw):
    # 500 m is 86400 across: read at 8192 (GIBS averages), 4 x 2 tiles, then average LIGHT to 4096.
    jobs = [(c, r) for r in range(2) for c in range(4)]
    paths = [os.path.join(raw, f'bm-{c}{r}.png') for c, r in jobs]
    urls = [WMS.format(layer=LIGHT_LAYER, w=-180 + 90 * c, e=-90 + 90 * c, n=90 - 90 * r, s=-90 * r,
                       px=2048, py=2048, fmt='image/png', t='2016-01-01') for c, r in jobs]
    with ThreadPoolExecutor(4) as ex:
        shas = list(ex.map(fetch, urls, paths))
    a = np.zeros((4096, 8192))
    for (c, r), p in zip(jobs, paths):
        a[r * 2048:r * 2048 + 2048, c * 2048:c * 2048 + 2048] = lamp_light(rgb(p))
    a = a.reshape(2048, 2, 4096, 2).mean((1, 3))
    img = np.rint(np.sqrt(a) * 255).astype(np.uint8)
    return img, {os.path.basename(p): s for p, s in zip(paths, shas)}, {'lit_share': round(float((a > 0.02).mean()), 5)}


def webp(img, **kw):
    b = io.BytesIO()
    Image.fromarray(img).save(b, 'WEBP', method=6, **kw)
    return b.getvalue()


def fixture(raw):
    """Real 500 m pixels and what lamp_light makes of them: the oracle for js/night-lights.js."""
    p = os.path.join(raw, 'bm-fixture.png')
    fetch(WMS.format(layer=LIGHT_LAYER, w=8.6, s=45.2, e=9.4, n=46.0, px=96, py=96, fmt='image/png', t='2016-01-01'), p)
    px = rgb(p)
    b64 = lambda x: base64.b64encode(x.astype(np.uint8).tobytes()).decode()
    out = {'source': 'NASA GIBS VIIRS_Black_Marble 2016, 8.6-9.4 E 45.2-46.0 N; written by scripts/build-earthview-maps.py --fixture',
           'w': 96, 'h': 96, 'rgb': b64(px), 'lamp': b64(np.rint(np.sqrt(lamp_light(px)) * 255))}
    with open(os.path.join(ROOT, 'tests', 'fixtures', 'earth-maps', 'black-marble.json'), 'w') as f:
        json.dump(out, f)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', required=True)
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--fixture', action='store_true', help='write tests/fixtures/earth-maps/black-marble.json (Milan and the Alps, real pixels)')
    a = ap.parse_args()
    os.makedirs(a.raw, exist_ok=True)
    if a.fixture:
        return fixture(a.raw)
    sea, sea_in, sea_stats = build_sea(a.raw)
    lights, light_in, light_stats = build_lights(a.raw)
    files = {'sea-2k.webp': webp(sea, quality=93), 'lights-bm.webp': webp(lights, quality=82)}
    meta = {
        'source': 'NASA GIBS (EOSDIS), public domain',
        'sea': {'layer': SEA_LAYER, 'days': len(DAYS), 'from': DAYS[0], 'to': DAYS[-1], 'quantiles': [LO, HI],
                'stretch': {'in': STRETCH_IN, 'out': STRETCH_OUT, 'verified': False}, **sea_stats, 'inputs': sea_in},
        'lights': {'layer': LIGHT_LAYER, 'year': 2016, 'groundBlue': GROUND_BLUE, 'groundFloor': GROUND_FLOOR,
                   'coding': 'sqrt of lamp light', **light_stats, 'inputs': light_in},
        'sha256': {k: hashlib.sha256(v).hexdigest() for k, v in files.items()},
    }
    files['earthview-maps.json'] = (json.dumps(meta, indent=1) + '\n').encode()
    bad = 0
    for k, v in files.items():
        p = os.path.join(OUT, k)
        if a.check:
            same = os.path.exists(p) and open(p, 'rb').read() == v
            print(('ok   ' if same else 'DRIFT'), k); bad += not same
        else:
            with open(p, 'wb') as f:
                f.write(v)
            print(k, len(v))
    print(sea_stats, light_stats)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
