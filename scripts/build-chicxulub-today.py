#!/usr/bin/env python3
"""
build-chicxulub-today.py: Yucatan as it is now, for "The crater today" on chicxulub.html.

    python3 scripts/build-chicxulub-today.py --src DIR            # fetch what DIR lacks, bake
    python3 scripts/build-chicxulub-today.py --src DIR --check    # bake again in memory, compare

Needs numpy, scipy, pillow, h5py and pdfimages (poppler). About a minute once DIR is filled (~120 MB).

SOURCES (every byte used is pinned in PINS; a moved source stops the bake)
  ground   AWS Terrain Tiles, zoom 10 (~143 m here; SRTM on land, ETOPO1 at sea). Public domain / see the tiles' attribution.
  gravity  Sandwell & Smith V34.1 free-air anomaly, 1 arc-minute (topex.ucsd.edu). From satellites over the sea; over land the
           grid carries a global gravity model (its notes do not name it here). Turned into a simple Bouguer anomaly below.
  photo    Landsat WELD annual true colour (1998-2000, per-pixel middle of three) with Blue Marble's large-scale colour, both NASA
           GIBS. Land only: the sea is painted by its depth.
  core     IODP-ICDP Expedition 364 Proceedings (Gulick et al. 2017; CC BY 4.0): photographs of the core, pulled out of the PDFs
           as they are and turned so that down is down. Section tops and densities: PANGAEA 862027 and 883480 (CC BY 3.0).

WHAT IT WRITES
  data/chicxulub/today.json      geometry, the ring test, densities, photo list, pins
  data/chicxulub/today.bin.gz    three planes over a 300 km square centred on the crater, row 0 north:
                                 int16 height (0.1 m, sea floor negative), uint8 groove depth (0.05 m), int16 gravity (0.05 mGal, 2 km grid)
  data/chicxulub/today-photo.webp, data/chicxulub/core/*.webp

THE RING TEST. Every circle with its centre on a 5 km grid over a 480 x 330 km region (all of the northern peninsula) and a radius of
40 to 140 km is laid on the map of how deep the ground's grooves are, and scored by how much deeper than usual the ground is along it.
Nothing about the crater goes in. The whole search is repeated under twelve settings and all twelve answers are written out.
"""
import argparse, gzip, hashlib, io, json, math, os, subprocess, sys, tempfile, urllib.request, concurrent.futures as cf
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter, grey_closing, distance_transform_edt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT = os.path.join(ROOT, 'data', 'chicxulub')
CENTRE = (21 + 20 / 60, -89.5)                  # js/chicxulub/observations.js CRATER.centre
R_KM = 6371.0088; HALF = 150.0; STEP = 0.4; GSTEP = 2.0; PHOTO = 2048
Z = 10; BOX = (-92.0, -87.0, 19.0, 23.4)        # W E S N of the ground tiles
GRAV_BOX = (-92.2, -86.8, 18.8, 23.8)
SIGMA_KM, CLOSE_KM, COAST_KM = 0.8, 4.0, 3.0
PDFS = {'upper': 10582297, 'lower': 10582300, 'after': 10582295}
# photographs: (key, PDF, page, image number on that page, section, cm at its left edge, cm per image, what the report calls it)
CORE = [
    ('lime-549', 'after', 7, 'D', '17R-3', 32, 41),   ('lime-584', 'after', 7, 'C', '29R-2', 11, 20),
    ('lime-607', 'after', 7, 'E', '37R-1', 26, 33),   ('contact-617', 'upper', 3, 1, '40R-1', 98, 123),
    ('suevite-618', 'upper', 4, 0, '40R-2', 77, 86),  ('suevite-699', 'upper', 4, 1, '72R-2', 29, 38),
    ('contact-722', 'upper', 3, 3, '87R-2', 79, 103), ('melt-725', 'upper', 4, 3, '88R-3', 46, 55),
    ('melt-744', 'upper', 4, 4, '94R-3', 81, 90),     ('contact-747', 'upper', 3, 5, '95R-3', 98, 123),
    ('granite-753', 'lower', 3, 'A', '97R-3', 35, 47), ('granite-1312', 'lower', 3, 'B', '296R-2', 57, 70),
]
UA = {'User-Agent': 'Mozilla/5.0'}


def sha(b): return hashlib.sha256(b).hexdigest()
def get(url, path, data=None):
    if not os.path.exists(path):
        for k in range(4):
            try:
                b = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90).read(); break
            except Exception as e:
                if k == 3: raise SystemExit(f'could not fetch {url}: {e}')
        os.makedirs(os.path.dirname(path), exist_ok=True); open(path, 'wb').write(b)
    return open(path, 'rb').read()


class Ranged(io.RawIOBase):
    """a remote file read by byte range, with a block cache (the gravity grid is 600 MB and the window is 200 KB)"""
    def __init__(s, url, block=1 << 18):
        s.url, s.b, s.c, s.p = url, block, {}, 0
        s.n = int(urllib.request.urlopen(urllib.request.Request(url, method='HEAD', headers=UA), timeout=60).headers['Content-Length'])
    def readable(s): return True
    def seekable(s): return True
    def tell(s): return s.p
    def seek(s, o, w=0): s.p = o if w == 0 else s.p + o if w == 1 else s.n + o; return s.p
    def readinto(s, buf):
        n = min(len(buf), s.n - s.p)
        if n <= 0: return 0
        out = b''
        for i in range(s.p // s.b, (s.p + n - 1) // s.b + 1):
            if i not in s.c:
                r = urllib.request.Request(s.url, headers={**UA, 'Range': f'bytes={i * s.b}-{min(s.n, (i + 1) * s.b) - 1}'}); s.c[i] = urllib.request.urlopen(r, timeout=90).read()
            out += s.c[i]
        o = s.p % s.b; buf[:n] = out[o:o + n]; s.p += n; return n


# ── map geometry: kilometres east and north of the crater's centre, azimuthal equidistant (js/chicxulub/today.js toLatLon) ──
def to_lat_lon(E, N):
    d, az, p = np.hypot(E, N) / R_KM, np.arctan2(E, N), math.radians(CENTRE[0])
    la = np.arcsin(np.sin(p) * np.cos(d) + np.cos(p) * np.sin(d) * np.cos(az))
    return np.degrees(la), CENTRE[1] + np.degrees(np.arctan2(np.sin(az) * np.sin(d) * np.cos(p), np.cos(d) - np.sin(p) * np.sin(la)))


def ground(src, pins):
    n = 2 ** Z; fx = lambda lo: (lo + 180) / 360 * n; fy = lambda la: (1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * n
    x0, x1, y0, y1 = int(fx(BOX[0])), int(fx(BOX[1])), int(fy(BOX[3])), int(fy(BOX[2])); M = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float64); H = hashlib.sha256()
    todo = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    with cf.ThreadPoolExecutor(24) as ex: blobs = list(ex.map(lambda a: get(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{Z}/{a[0]}/{a[1]}.png', f'{src}/tiles/{Z}_{a[0]}_{a[1]}.png'), todo))
    for (x, y), b in zip(todo, blobs):
        H.update(b); im = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float64)
        M[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
    pins['ground'] = H.hexdigest(); N_ = n * 256
    def at(la, lo): return map_coordinates(M, [(1 - np.arcsinh(np.tan(np.radians(la))) / math.pi) / 2 * N_ - y0 * 256 - .5, (lo + 180) / 360 * N_ - x0 * 256 - .5], order=1, mode='nearest')
    return at


def gravity(src, pins):
    p = f'{src}/grav-window.npy'
    if not os.path.exists(p):
        import h5py
        h = h5py.File(io.BufferedReader(Ranged('https://topex.ucsd.edu/pub/global_grav_1min/grav_34.1.nc'), 1 << 18), 'r'); la, lo = h['lat'][:], h['lon'][:]
        r, c = np.where((la >= GRAV_BOX[2]) & (la <= GRAV_BOX[3]))[0], np.where((lo >= GRAV_BOX[0]) & (lo <= GRAV_BOX[1]))[0]
        np.save(p, {'z': h['z'][r[0]:r[-1] + 1, c[0]:c[-1] + 1].astype('<f4'), 'la0': float(la[r[0]]), 'lo0': float(lo[c[0]])}, allow_pickle=True)
    q = np.load(p, allow_pickle=True).item(); pins['gravity'] = sha(q['z'].tobytes()); z = q['z'].astype(float)
    return lambda la, lo: map_coordinates(z, [(la - q['la0']) * 60, (lo - q['lo0']) * 60], order=1, mode='nearest')


# ── grooves: how far the ground lies below the rim of ground around it (a grey closing), in metres ──
def groove_map(at, sigma, rad, step, half, coast=COAST_KM):
    ax = np.arange(half[0], half[1] + step / 2, step); ay = np.arange(half[2], half[3] + step / 2, step)[::-1]; E, N = np.meshgrid(ax, ay); la, lo = to_lat_lon(E, N); z = at(la, lo)
    land = (z > .5) & (la < 23.3) & (la > 19.05) & (lo > -91.95) & (lo < -87.05); w = land.astype(float)
    F = np.where(land, gaussian_filter(np.where(land, z, 0), sigma / step) / np.maximum(gaussian_filter(w, sigma / step), 1e-3), 0)
    k = int(round(rad / step)); a = np.arange(-k, k + 1); disk = a[None] ** 2 + a[:, None] ** 2 <= k * k
    ok = land & (distance_transform_edt(land) * step > coast); return ax, ay, np.where(ok, grey_closing(F, footprint=disk) - F, 0), ok, F, z, land


def unusual(D, ok, step, win, clip, blur):
    """groove depth against what is usual within `win` km, in local standard deviations"""
    v, w = np.minimum(D, clip), ok.astype(float); g = lambda a, s: gaussian_filter(np.where(ok, a, 0), s / step) / np.maximum(gaussian_filter(w, s / step), 1e-3)
    m = g(v, win); s = np.sqrt(np.maximum(g(v * v, win) - m * m, .05)); return np.where(ok, g(np.where(ok, (v - m) / s, 0), blur), 0)


def search(ax, ay, F, ok, step, cE, cN, Rs, min_arc=120.0):
    th = np.radians(np.arange(0, 360, 1.)); H, W = F.shape; best = []; O = ok.astype(np.float32); J = np.rint((cE - ax[0]) / step).astype(int); I = np.rint((ay[0] - cN) / step).astype(int)
    for R in Rs:
        jj = J[None, :, None] + np.rint(R * np.sin(th) / step).astype(int); ii = I[:, None, None] - np.rint(R * np.cos(th) / step).astype(int)
        g = (jj >= 0) & (jj < W) & (ii >= 0) & (ii < H); ci, cj = np.clip(ii, 0, H - 1), np.clip(jj, 0, W - 1); n = (O[ci, cj] * g).sum(2); L = n * math.radians(1) * R
        s = np.where(L >= min_arc, (F[ci, cj] * g).sum(2) / np.maximum(n, 1) * np.sqrt(L / 2.2), -9); k = np.unravel_index(np.argsort(-s, axis=None)[:3], s.shape); best += [(float(s[i, j]), float(cE[j]), float(cN[i]), float(R)) for i, j in zip(*k)]
    best.sort(reverse=True); return best


SETTINGS = [(.8, 4, 12, 12, .6), (.6, 4, 12, 12, .6), (1.1, 4, 12, 12, .6), (.8, 3, 12, 12, .6), (.8, 5.5, 12, 12, .6), (.8, 4, 8, 12, .6), (.8, 4, 20, 12, .6), (.8, 4, 12, 6, .6), (.8, 4, 12, 25, .6), (.8, 4, 12, 12, 1.2), (.8, 4, 12, 12, .3), (1.0, 5, 15, 8, .8)]
REGION = (-150., 330., -210., 120.)
def one_setting(a):
    src, (sg, rad, win, clip, blur) = a; at = ground(src, {}); ax, ay, D, ok, *_ = groove_map(at, sg, rad, .5, REGION); F = unusual(D, ok, .5, win, clip, blur)
    b = search(ax, ay, F, ok, .5, np.arange(-150, 331, 5.), np.arange(-210, 121, 5.), np.arange(40, 141, 2.)); s, e, n, r = b[0]
    f = search(ax, ay, F, ok, .5, np.arange(e - 6, e + 6.1, 1.), np.arange(n - 6, n + 6.1, 1.), np.arange(r - 4, r + 4.1, .5))[0]; far = next(q for q in b if math.hypot(q[1] - f[1], q[2] - f[2]) > 60)
    return {'smoothKm': sg, 'closeKm': rad, 'windowKm': win, 'clipM': clip, 'blurKm': blur, 'score': round(f[0], 2), 'eastKm': f[1], 'northKm': f[2], 'radiusKm': f[3], 'fromCentreKm': round(math.hypot(f[1], f[2]), 1), 'bestElsewhere': round(far[0], 2)}


def photo(src, pins, at):
    H = hashlib.sha256(); W_, E_, S_, N_ = -91.1, -87.9, 19.85, 22.8
    def layer(name, tms, z, ext, date):
        t = 512 * .5625 / 2 ** z; c0, c1, r0, r1 = int((W_ + 180) / t), int((E_ + 180) / t), int((90 - N_) / t), int((90 - S_) / t); todo = [(r, c) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]
        with cf.ThreadPoolExecutor(16) as ex: bl = list(ex.map(lambda a: get(f'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/{name}/default{"/" + date if date else ""}/{tms}/{z}/{a[0]}/{a[1]}.{ext}', f'{src}/gibs/{name[:12]}_{date}_{z}_{a[0]}_{a[1]}'), todo))
        im = np.zeros(((r1 - r0 + 1) * 512, (c1 - c0 + 1) * 512, 3))
        for (r, c), b in zip(todo, bl): H.update(b); im[(r - r0) * 512:(r - r0 + 1) * 512, (c - c0) * 512:(c - c0 + 1) * 512] = np.asarray(Image.open(io.BytesIO(b)).convert('RGB'))
        px = t / 512; a = (np.arange(PHOTO) + .5) / PHOTO * 2 * HALF - HALF; E, N = np.meshgrid(a, -a); la, lo = to_lat_lon(E, N)
        return np.stack([map_coordinates(im[..., k], [(90 - r0 * t - la) / px - .5, (lo + 180 - c0 * t) / px - .5], order=1, mode='nearest') for k in range(3)], -1), la, lo
    yr = [layer('Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual', '31.25m', 9, 'jpg', f'{y}-12-01')[0] for y in (1998, 1999, 2000)]; bm, la, lo = layer('BlueMarble_NextGeneration', '500m', 7, 'jpeg', '')
    lum = np.stack([q @ [.2126, .7152, .0722] for q in yr]); mid = np.argsort(lum, 0)[1]; im = np.take_along_axis(np.stack(yr), mid[None, ..., None], 0)[0]
    z = at(la, lo); land = z > .5; w = land.astype(float); s = 15 / (2 * HALF / PHOTO); blur = lambda q, sg: gaussian_filter(q * w, sg) / np.maximum(gaussian_filter(w, sg), 1e-3)
    out = np.zeros_like(im)                      # Landsat's detail on Blue Marble's large-scale colour: takes the seams between scenes out
    for k in range(3): out[..., k] = im[..., k] * np.clip((blur(bm[..., k], s) + 12) / (blur(im[..., k], s) + 12), .4, 2.2)
    out = np.clip(out * 1.5, 0, 255)             # (display: as bright as the page's other daylight pictures)
    d = np.clip(-gaussian_filter(np.minimum(z, 0), 3 / (2 * HALF / PHOTO)), 0, 400)[..., None]; t1, t2 = np.clip(d / 14, 0, 1), np.clip((d - 14) / 140, 0, 1)
    sea = np.array([92, 170, 168.]) * (1 - t1) + np.array([32, 104, 138.]) * t1; sea = sea * (1 - t2) + np.array([12, 46, 92.]) * t2; e = np.clip(gaussian_filter(w, 1.2) * 1.6 - .3, 0, 1)[..., None]
    pins['photo'] = H.hexdigest(); return Image.fromarray(np.uint8(np.clip(out * e + sea * (1 - e), 0, 255)))


def core_photos(src, pins, tops):
    out = []
    with tempfile.TemporaryDirectory() as tmp:
        for key, pdf, page, which, sect, c0, c1 in CORE:
            path = f'{src}/iodp-{PDFS[pdf]}.pdf'; pins[f'iodp-{pdf}'] = sha(get(f'https://par.nsf.gov/servlets/purl/{PDFS[pdf]}', path)); pre = f'{tmp}/{pdf}{page}'
            if not any(f.startswith(f'{pdf}{page}-') for f in os.listdir(tmp)): subprocess.run(['pdfimages', '-all', '-f', str(page), '-l', str(page), path, pre], check=True)
            files = sorted(f for f in os.listdir(tmp) if f.startswith(f'{pdf}{page}-')); big = [f for f in files if (lambda s: s[0] > 480 and s[1] > 400)(Image.open(f'{tmp}/{f}').size)]
            out.append((key, sect, c0, c1, Image.open(f'{tmp}/{pick(big, which, key, tmp)}').convert('RGB')))
    lst, blobs = [], {}
    for key, sect, c0, c1, im in out:
        core, n = sect.split('-'); top = tops[core][int(n) - 1]; im = im.rotate(-90, expand=True); im = im.resize((360, round(im.height * 360 / im.width)), Image.LANCZOS); b = io.BytesIO(); im.save(b, 'WEBP', quality=80, method=6); blobs[key] = b.getvalue()
        lst.append({'key': key, 'section': sect, 'topM': round(top + c0 / 100, 2), 'bottomM': round(top + c1 / 100, 2), 'w': im.width, 'h': im.height})
    return lst, blobs


# which picture on the page is which: the report's letters follow the ruler printed above each piece, read once by eye and pinned by size here
PICK = {'lime-549': 'after7:(962, 997)', 'lime-584': 'after7:(964, 989)', 'lime-607': 'after7:(767, 990)', 'granite-753': 'lower3:0', 'granite-1312': 'lower3:1'}
def pick(big, which, key, tmp):
    if isinstance(which, int): return big[which]
    rule = PICK[key].split(':')[1]
    if rule.isdigit():
        g = [f for f in big if Image.open(f'{tmp}/{f}').size[0] > 1200]; return g[int(rule)]
    m = [f for f in big if str(Image.open(f'{tmp}/{f}').size) == rule]; assert len(m) == 1, (key, rule, [(f, Image.open(f'{tmp}/{f}').size) for f in big]); return m[0]


def pangaea(src, pins, i):
    b = get(f'https://doi.pangaea.de/10.1594/PANGAEA.{i}?format=textfile', f'{src}/pangaea-{i}.txt'); body = b.decode().split('*/')[1].strip(); pins[f'pangaea-{i}'] = sha(body.encode()); return [l.split('\t') for l in body.split('\n')[1:]]


def bake(src):
    pins = {}; at = ground(src, pins); grav = gravity(src, pins); half = (-HALF, HALF, -HALF, HALF); ax, ay, D, ok, F, z, land = groove_map(at, SIGMA_KM, CLOSE_KM, STEP, (-HALF - 20, HALF + 20, -HALF - 20, HALF + 20))
    c = int(round(20 / STEP)); cut = lambda q: q[c:-c, c:-c]; height = np.where(cut(land), cut(F), np.minimum(gaussian_filter(cut(z), 1.5), -.2)); g_ = np.arange(-HALF, HALF + 1, GSTEP); E, N = np.meshgrid(g_, g_[::-1]); la, lo = to_lat_lon(E, N); zg = at(la, lo)
    B = grav(la, lo) - .1119 * np.maximum(zg, 0) - .0687 * np.minimum(zg, 0)          # a flat slab of rock taken off, a flat slab of sea filled in
    planes = [np.round(height * 10).clip(-32000, 32000).astype('<i2'), np.round(cut(D) / .05).clip(0, 254).astype('u1'), np.round(B * 20).clip(-32000, 32000).astype('<i2')]; planes[1][~cut(ok)] = 255
    d0 = planes[0].astype('<i4'); d0[1:] -= planes[0][:-1].astype('<i4'); raw, gr = d0.astype('<i2').tobytes(), planes[2].tobytes(); body = raw[0::2] + raw[1::2] + planes[1].tobytes() + gr[0::2] + gr[1::2]
    with cf.ProcessPoolExecutor(4) as ex: ring = list(ex.map(one_setting, [(src, s) for s in SETTINGS]))
    rows = pangaea(src, pins, 862027); tops = {}
    for r in rows: tops.setdefault(r[0].split('-')[-1], []).append(float(r[3]))
    dens = sorted((round(float(r[-1]), 2), float(r[3])) for r in pangaea(src, pins, 883480) if r[3]); pics, blobs = core_photos(src, pins, tops); b = io.BytesIO(); photo(src, pins, at).save(b, 'WEBP', quality=74, method=6)
    head = {'about': 'Yucatan now; written by scripts/build-chicxulub-today.py, never by hand', 'centre': {'latDeg': round(CENTRE[0], 5), 'lonDeg': CENTRE[1]}, 'halfKm': HALF, 'n': len(planes[0]), 'stepKm': STEP, 'heightUnitM': .1, 'grooveUnitM': .05, 'gravity': {'n': len(g_), 'stepKm': GSTEP, 'unitMgal': .05},
            'groove': {'smoothKm': SIGMA_KM, 'closeKm': CLOSE_KM, 'coastKm': COAST_KM}, 'ring': {'region': REGION, 'centres': 97 * 67, 'radii': 51, 'settings': ring}, 'density': dens, 'photos': pics,
            'sources': {'ground': 'AWS Terrain Tiles (SRTM on land, ETOPO1 at sea)', 'gravity': 'Sandwell & Smith V34.1', 'photo': 'NASA GIBS: Landsat WELD 1998-2000 with Blue Marble', 'core': 'IODP-ICDP Expedition 364, Gulick et al. 2017 (CC BY 4.0); PANGAEA 862027, 883480 (CC BY 3.0)'}, 'pins': pins}
    files = {'today.json': (json.dumps(head, separators=(',', ':')) + '\n').encode(), 'today.bin.gz': gzip.compress(body, 9, mtime=0), 'today-photo.webp': b.getvalue(), **{f'core/{k}.webp': v for k, v in blobs.items()}}; return files, head


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('--src', required=True); p.add_argument('--check', action='store_true'); a = p.parse_args(); os.makedirs(a.src, exist_ok=True); files, head = bake(a.src); bad = []
    for name, b in files.items():
        path = os.path.join(OUT, name)
        if a.check:
            old = open(path, 'rb').read() if os.path.exists(path) else b''
            same = gzip.decompress(old) == gzip.decompress(b) if name.endswith('.gz') and old else old == b
            if not same: bad.append(name)
        else: os.makedirs(os.path.dirname(path), exist_ok=True); open(path, 'wb').write(b)
        print(f'{len(b) / 1024:8.0f} KB  {name}')
    for r in head['ring']['settings']: print('  circle: centre', r['fromCentreKm'], 'km from the crater, radius', r['radiusKm'], 'score', r['score'], 'elsewhere', r['bestElsewhere'])
    if bad: sys.exit('DIFFERS: ' + ', '.join(bad))
    print('in sync' if a.check else 'written')
