#!/usr/bin/env python3
"""build-cosmic-web.py — the real cosmic web, from DESI Data Release 1.

    python3 scripts/build-cosmic-web.py --raw DIR [--check]

Needs numpy + scipy. Downloads (1.25 GB, about half a minute) into DIR what is
not there already, checks every file against the sha256 DESI publishes beside
it, and writes data/cosmic-web/. --check rebuilds in memory and compares bytes.

WHAT IS READ — DESI's large-scale-structure catalogues ("clustering", v1.5): the
galaxies the collaboration itself used, with only confident redshifts.
    BGS_ANY  bright galaxies          z 0.01–0.5
    LRG      luminous red galaxies    z 0.4–1.1
    ELG      emission-line galaxies   z 0.8–1.6   (quasars taken out)
    QSO      quasars                  z 0.8–3.5
and DESIVAST's VoidFinder list: the largest empty sphere in each void DESI finds.
CC BY 4.0. Credit: DESI Collaboration 2025 (arXiv:2503.14745); voids: Douglass
et al. (arXiv:2411.00148).

WHAT IS WRITTEN. Nothing is invented, averaged or moved: a galaxy is in or out.
    sheet.bin.gz   every BGS galaxy within 50 Mly of the plane of Earth's equator
    deep.bin.gz    LRG, ELG and QSO within 100 Mly of the same plane
    volume.bin.gz  BGS galaxies brighter than M_r −19 out to 1.45 Gly, all of the
                   sky DESI covered: volume-limited, so its density does not fade
    voids.bin.gz   the void spheres (centre, radius)
    map.bin.gz     a random 6,000 of all 11.26 million, for galactic-map.html
    index.json     provenance, layout, sky coverage of the sheet, measurements

A SHEET OF CONSTANT THICKNESS, not a wedge of constant angle: a wedge is 10 Mly
thick near us and 300 Mly thick at its far end, so its far half is a blur of
overlapping structure. The sheet is equally sharp everywhere.

Two numbers are MEASURED for each BGS galaxy:
  colour    (g − r) minus the red-sequence ridge at its redshift. The ridge is
            found in the data. Above −0.15: "red", mostly old stars (or dusty).
  crowding  the volume holding its 10 nearest neighbours — all 5.5 M galaxies
            searched, corrected for the share DESI has not measured yet — ranked
            against galaxies at the SAME distance. 0–255 = least to most crowded.
            Ranked, because DESI sees only the brighter galaxies far away and a
            raw density would call everything distant empty. Next to the edge of
            the surveyed sky it reads low.
"""
import argparse, gzip, hashlib, io, json, math, mmap, os, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'cosmic-web')
S3 = 'https://desidata.s3.amazonaws.com/'
LSS = 'dr1/survey/catalogs/dr1/LSS/iron/LSScats/v1.5/'
VAST = 'dr1/vac/dr1/desivast/v1.0/'
# sha256 as published by DESI in the .sha256sum file of each directory
SOURCES = {
    'BGS_ANY_NGC_clustering.dat.fits': (LSS, 'd7ab905c551d438d73811d4d610455d3253dc3a36cc6c2a1e47fd2132f496482'),
    'BGS_ANY_SGC_clustering.dat.fits': (LSS, 'eb42e382148a5880edcf5c70fd21747a13a1c850b0037176bdea9350a0428ba4'),
    'ELG_LOPnotqso_NGC_clustering.dat.fits': (LSS, '3c5cf1bc18867d63d11390ad7a375fa84ddeaa7323d75bb573fe999dba1221d5'),
    'ELG_LOPnotqso_SGC_clustering.dat.fits': (LSS, '0314f6ffb8a13e68b43dcfaf96c23fd5f8cfac611977cd6a87aae9f2d87a1c9f'),
    'LRG_NGC_clustering.dat.fits': (LSS, '84548c4ea5208232f1c2f04416ddf272c72fa31313e3bbb60e67d134f186a027'),
    'LRG_SGC_clustering.dat.fits': (LSS, 'ae478557d9ef70257cc689197052515f5ebbc0b23359c81159a8ad3289332e69'),
    'QSO_NGC_clustering.dat.fits': (LSS, '9d01efdc6dc3c2a403369e5a8e0f7129a8ff08b5e503d9b0c6b91b7bc589f784'),
    'QSO_SGC_clustering.dat.fits': (LSS, '875c67fe9ef5c03c1daf9fe5606f254b3ab6e91c4fb01ef304f6fa9a7a2c1bc4'),
    'DESIVAST_BGS_VOLLIM_VoidFinder_NGC.fits': (VAST, 'c69f2f7b2b1fed4554527475dd96584169b1ead5bbcd0c152164200e6a2f34c8'),
    'DESIVAST_BGS_VOLLIM_VoidFinder_SGC.fits': (VAST, '47c43b9b446f4bcb47cbc023115ac5297f9afb0045aea96d853649a80d7219c1'),
}

# js/cosmology.js COSMOLOGY (Planck 2018). tests/cosmic-web.mjs compares them.
H0, OM, OL, OR = 67.66, 0.3111, 0.6889, 4.183e-5 / 0.6766 ** 2
LY = 3.261563777                      # light-years per parsec
SHEET_HALF, DEEP_HALF = 50.0, 100.0   # Mly either side of the equator plane
VOL_R, VOL_M, VOL_MAG = 1450.0, -19.0, 19.5   # Mly, M_r, r (BGS Bright's limit)
Z_NEAR, Z_FAR = 0.5, 3.6              # full scale of the two 16-bit redshifts
MAP_N, SEED = 6000, 20250319          # DR1's release day


def fetch(raw):
    def one(name):
        path, sha = SOURCES[name]
        f = os.path.join(raw, name)
        if not os.path.exists(f):
            with urllib.request.urlopen(S3 + path + name, timeout=120) as r, open(f + '.part', 'wb') as o:
                while (b := r.read(1 << 20)):
                    o.write(b)
            os.replace(f + '.part', f)
        h = hashlib.sha256()
        with open(f, 'rb') as fh:
            while (b := fh.read(1 << 22)):
                h.update(b)
        if h.hexdigest() != sha:
            sys.exit(f'{name}: sha256 {h.hexdigest()} is not the published {sha}')
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, SOURCES))


TYPE = {'K': ('>i8', 8), 'D': ('>f8', 8), 'J': ('>i4', 4), 'E': ('>f4', 4), 'I': ('>i2', 2), 'A': ('S', 1), 'L': ('S1', 1), 'B': ('u1', 1)}


def fits_table(path, ext):
    """One BINTABLE extension of a FITS file as a memory-mapped record array."""
    size, p = os.path.getsize(path), 0
    with open(path, 'rb') as f:
        while p < size:
            card, end = {}, False
            while not end:
                f.seek(p)
                b = f.read(2880)
                p += 2880
                for i in range(36):
                    c = b[i * 80:i * 80 + 80].decode('ascii')
                    if c.rstrip() == 'END':
                        end = True
                        break
                    if c[8:10] == '= ':
                        v = c[10:].strip()
                        card[c[:8].strip()] = v[1:v.index("'", 1)].strip() if v[0] == "'" else v.split('/')[0].strip()
            na = int(card['NAXIS'])
            n = math.prod(int(card[f'NAXIS{i + 1}']) for i in range(na)) * abs(int(card['BITPIX'])) // 8 if na else 0
            if card.get('EXTNAME') == ext:
                names, fmts, offs, o = [], [], [], 0
                for i in range(1, int(card['TFIELDS']) + 1):
                    k, t = re.match(r'(\d*)([A-Z])', card[f'TFORM{i}']).groups()
                    k = int(k or 1)
                    t, s = TYPE[t]
                    names.append(card[f'TTYPE{i}'])
                    offs.append(o)
                    fmts.append(f'S{k}' if t == 'S' else t)
                    o += k * s
                assert o == int(card['NAXIS1'])
                return np.memmap(path, np.dtype({'names': names, 'formats': fmts, 'offsets': offs, 'itemsize': o}), 'r', p, (int(card['NAXIS2']),))
            p += (n + int(card.get('PCOUNT', 0)) + 2879) // 2880 * 2880
    sys.exit(f'{path}: no {ext} table')


def distance_table(om=OM, ol=OL, orad=OR, h0=H0):
    """(z, comoving Mly), trapezoid on a fine grid."""
    z = np.linspace(0, 4, 40001)
    f = 1 / np.sqrt(orad * (1 + z) ** 4 + om * (1 + z) ** 3 + ol)
    d = np.concatenate([[0], np.cumsum((f[1:] + f[:-1]) / 2 * np.diff(z))]) * 299792.458 / h0 * LY
    return z, d


ZT, DT = distance_table()


def dist(z):
    return np.interp(z, ZT, DT)


def catalogue(raw, name, extra=()):
    """Both halves of the sky of one sample, as plain float64 columns."""
    cols = ('TARGETID', 'RA', 'DEC', 'Z', 'WEIGHT_COMP') + extra
    parts = [fits_table(os.path.join(raw, f'{name}_{cap}_clustering.dat.fits'), 'LSS') for cap in ('NGC', 'SGC')]
    c = {k: np.concatenate([np.asarray(p[k]).astype('i8' if k == 'TARGETID' else 'f8') for p in parts]) for k in cols}
    c['r'] = dist(c['Z'])
    c['y'] = c['r'] * np.sin(np.radians(c['DEC']))
    return c


def take(c, k):
    return {n: v[k] for n, v in c.items()}


def xyz(c):
    cd = np.cos(np.radians(c['DEC'])) * c['r']
    a = np.radians(c['RA'])
    return np.stack([cd * np.cos(a), cd * np.sin(a), c['y']], 1)


def red_ridge(c):
    """g − r of the red sequence against redshift: the peak of the redder half of
    the colour histogram in each redshift bin, joined by a smooth cubic."""
    gr = -2.5 * np.log10(c['flux_g_dered'] / c['flux_r_dered'])
    zc, pk = [], []
    for a in np.arange(0.03, 0.49, 0.02):
        g = gr[(c['Z'] >= a) & (c['Z'] < a + 0.02)]
        h, e = np.histogram(g, np.arange(0, 2.4, 0.02))
        h = np.convolve(h, [1, 2, 3, 2, 1], 'same')
        lo = np.searchsorted(e, np.median(g))
        zc.append(a + 0.01)
        pk.append(e[lo + int(np.argmax(h[lo:]))] + 0.01)
    p = np.polyfit(zc, pk, 3)
    return gr - np.polyval(p, c['Z']), [round(float(x), 5) for x in p[::-1]], float(np.std(np.polyval(p, zc) - pk))


def crowding(allc, sel):
    """0–255 rank of the local density among galaxies at the same distance."""
    from scipy.spatial import cKDTree
    pts = xyz(allc)
    tree = cKDTree(pts, leafsize=32)
    d, i = tree.query(pts[sel], k=11, workers=-1)          # the first is itself
    rho = allc['WEIGHT_COMP'][i[:, 1:]].sum(1) / np.maximum(d[:, -1], 1e-3) ** 3
    order = np.lexsort((rho, allc['r'][sel]))
    r = allc['r'][sel][order]
    out = np.empty(len(r))
    rh = rho[order]
    n, w = len(r), 2000                                     # nearest 4,000 in distance
    step = 500
    for s in range(0, n, step):
        a, b = max(0, s - w), min(n, s + step + w)
        ref = np.sort(rh[a:b])
        out[s:s + step] = np.searchsorted(ref, rh[s:s + step], 'left') / (b - a)
    back = np.empty(n)
    back[order] = out
    return np.clip(np.round(back * 255), 0, 255).astype('u1')


def planes(v, nbytes):
    """Big-endian byte planes: sorted columns become long runs, which gzip removes."""
    v = v.astype('u4')
    return b''.join(((v >> (8 * k)) & 255).astype('u1').tobytes() for k in range(nbytes - 1, -1, -1))


def u(x, lo, hi, bits):
    q = np.round((x - lo) / (hi - lo) * (2 ** bits - 1))
    assert q.min() >= 0 and q.max() <= 2 ** bits - 1
    return q


def positions(c, zmax):
    return planes(u(c['RA'], 0, 360, 24), 3) + planes(u(c['DEC'], -90, 90, 24), 3) + planes(u(c['Z'], 0, zmax, 16), 2)


def by_ra(c):
    return take(c, np.lexsort((c['TARGETID'], c['RA'])))


def gz(b):
    f = io.BytesIO()
    with gzip.GzipFile('', 'wb', 9, f, mtime=0) as g:
        g.write(b)
    return f.getvalue()


def coverage(sheet):
    """Which directions round the equator DESI has observed: galaxies per half
    degree of RA between 1.5 and 4 Gly, against the median of the filled ones."""
    k = (sheet['r'] > 1500) & (sheet['r'] < 4000)
    h, _ = np.histogram(sheet['RA'][k], np.linspace(0, 360, 721))
    med = np.median(h[h > 0.25 * h.max()])
    seen = h > 0.12 * med
    gaps, i = [], 0
    roll = int(np.argmax(seen))                              # start inside a seen run
    s = np.roll(seen, -roll)
    while i < 720:
        if s[i]:
            i += 1
            continue
        j = i
        while j < 720 and not s[j]:
            j += 1
        if j - i >= 4:                                       # two degrees and wider
            gaps.append([(i + roll) % 720 / 2, (j + roll) % 720 / 2])
        i = j
    return sorted(gaps), float(seen.mean() * 360)


def finger(allc):
    """The clearest 'finger of God' in the near sheet: the direction with the most
    galaxies within 0.2° of one sightline and 45 Mly of one distance. A cluster is
    ~5 Mly across; its galaxies' own speeds smear it along the line of sight."""
    from scipy.spatial import cKDTree
    k = np.flatnonzero((np.abs(allc['y']) < 40) & (allc['r'] > 500) & (allc['r'] < 1300))
    a, d, r = np.radians(allc['RA'][k]), np.radians(allc['DEC'][k]), allc['r'][k]
    unit = np.stack([np.cos(d) * np.cos(a), np.cos(d) * np.sin(a), np.sin(d)], 1)
    q = np.concatenate([unit / math.radians(0.2), r[:, None] / 45], 1)
    tree = cKDTree(q)
    hit = np.array(tree.query_ball_point(q[int(np.argmax(tree.query_ball_point(q, 1, return_length=True)))], 1))
    rm = float(np.median(r[hit]))
    c = unit[hit].mean(0)
    # members come from every galaxy: the search strip's edge may cut the cluster
    p = xyz(allc)
    for _ in range(5):                                       # settle on the centre
        c /= np.linalg.norm(c)
        along = p @ c
        across = np.sqrt(np.maximum(0, allc['r'] ** 2 - along ** 2))
        core = (across < 5) & (np.abs(along - rm) < 60)
        c = (p[core] / allc['r'][core][:, None]).mean(0)
        rm = float(np.median(along[core]))
    return {'raDeg': round(math.degrees(math.atan2(c[1], c[0])) % 360, 3), 'decDeg': round(math.degrees(math.asin(c[2])), 3),
            'rMly': round(rm, 1), 'galaxies': int(core.sum()),
            'alongMly': round(float(np.std(along[core])), 2), 'acrossMly': round(float(np.sqrt((across[core] ** 2).mean() / 2)), 2)}


def voids(raw):
    """DESIVAST gives comoving Mpc/h for Ω_m 0.315: distance → redshift there,
    redshift → distance here, so spheres and galaxies share one ruler."""
    zt, dt = distance_table(0.315, 0.685, 0.0, 100.0)        # H0 100 ⇒ Mpc/h × LY
    rows = [np.array(fits_table(os.path.join(raw, f'DESIVAST_BGS_VOLLIM_VoidFinder_{cap}.fits'), 'MAXIMALS')) for cap in ('NGC', 'SGC')]
    v = np.concatenate([np.stack([a[k].astype('f8') for k in ('RA', 'DEC', 'R', 'RADIUS')], 1) for a in rows])
    v[:, 0] %= 360
    v = v[np.lexsort((v[:, 1], v[:, 0]))]
    z = np.interp(v[:, 2] * LY, dt, zt)
    scale = dist(z) / (v[:, 2] * LY)                         # ≈ 1/h
    return v[:, 0], v[:, 1], z, v[:, 3] * LY * scale


def build(raw):
    bgs = catalogue(raw, 'BGS_ANY', ('flux_g_dered', 'flux_r_dered'))
    delta, ridge, rms = red_ridge(bgs)
    bgs['colour'] = np.clip(np.round((delta + 1.2) / 2 * 255), 0, 255)
    mag = 22.5 - 2.5 * np.log10(bgs['flux_r_dered'])
    absm = mag - 5 * np.log10(bgs['r'] * (1 + bgs['Z']) / LY) - 25

    in_sheet = np.abs(bgs['y']) < SHEET_HALF
    in_vol = (bgs['r'] < VOL_R) & (absm < VOL_M) & (mag < VOL_MAG)
    want = np.flatnonzero(in_sheet | in_vol)
    crowd = np.zeros(len(bgs['r']), 'u1')
    crowd[want] = crowding(bgs, want)
    bgs['crowd'] = crowd

    files, sections = {}, {}

    def galaxies(name, parts, zmax, measured, half=None, **more):
        blob, secs = b'', []
        for label, c in parts:
            c = by_ra(c)
            secs.append({'sample': label, 'n': len(c['RA']), 'offset': len(blob)})
            blob += positions(c, zmax)
            if measured:
                blob += c['colour'].astype('u1').tobytes() + c['crowd'].tobytes()
        files[name] = gz(blob)
        sections[name] = {'zMax': zmax, 'measured': measured, 'halfMly': half, 'sections': secs, **more}

    sheet = take(bgs, in_sheet)
    galaxies('sheet.bin.gz', [('BGS', sheet)], Z_NEAR, True, SHEET_HALF)
    galaxies('volume.bin.gz', [('BGS', take(bgs, in_vol))], Z_NEAR, True, None, rMaxMly=VOL_R, absMag=VOL_M)

    seen, deep, rest = bgs['TARGETID'], [], [('BGS', bgs)]
    counts = {'BGS': len(seen)}
    for label, name in (('QSO', 'QSO'), ('LRG', 'LRG'), ('ELG', 'ELG_LOPnotqso')):
        c = catalogue(raw, name)
        c = take(c, ~np.isin(c['TARGETID'], seen))           # an object is counted once
        seen = np.concatenate([seen, c['TARGETID']])
        counts[label] = len(c['RA'])
        rest.append((label, c))
        deep.append((label, take(c, np.abs(c['y']) < DEEP_HALF)))
    galaxies('deep.bin.gz', deep[1:] + deep[:1], Z_FAR, False, DEEP_HALF)

    pool = {k: np.concatenate([c[k] for _, c in rest]) for k in ('TARGETID', 'RA', 'DEC', 'Z')}
    pick = np.sort(np.random.default_rng(SEED).choice(len(pool['RA']), MAP_N, replace=False))
    galaxies('map.bin.gz', [('ALL', take(pool, pick))], Z_FAR, False)

    ra, dec, z, rad = voids(raw)
    files['voids.bin.gz'] = gz(planes(u(ra, 0, 360, 16), 2) + planes(u(dec, -90, 90, 16), 2) + planes(u(z, 0, Z_NEAR, 16), 2) + planes(u(rad, 0, 400, 16), 2))

    gaps, seen_deg = coverage(sheet)
    index = {
        'title': 'DESI Data Release 1 — the galaxies on cosmic-web.html and galactic-map.html',
        'licence': 'CC BY 4.0', 'cite': ['arXiv:2503.14745', 'arXiv:2411.00148'],
        'sources': [{'file': k, 'url': S3 + p + k, 'sha256': s} for k, (p, s) in SOURCES.items()],
        'cosmology': {'H0': H0, 'omegaM': OM, 'omegaL': OL},
        'objects': {**counts, 'total': int(len(seen))},
        'files': sections,
        'voids': {'file': 'voids.bin.gz', 'n': len(ra), 'zMax': Z_NEAR, 'radiusMaxMly': 400},
        'colour': {'min': -1.2, 'span': 2, 'redAbove': -0.15, 'ridge': ridge, 'ridgeRms': round(rms, 4)},
        'coverage': {'observedDeg': seen_deg, 'gapsRaDeg': gaps},
        'finger': finger(bgs),
    }
    files['index.json'] = (json.dumps(index, indent=1, ensure_ascii=False) + '\n').encode()
    return files


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--raw', required=True, help='folder for the DESI files (1.25 GB)')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    os.makedirs(a.raw, exist_ok=True)
    fetch(a.raw)
    files = build(a.raw)
    if a.check:
        bad = [f for f, b in files.items() if not os.path.exists(os.path.join(OUT, f)) or open(os.path.join(OUT, f), 'rb').read() != b]
        print('DIFFERS: ' + ', '.join(bad) if bad else f'{len(files)} files reproduced byte for byte')
        sys.exit(1 if bad else 0)
    os.makedirs(OUT, exist_ok=True)
    for f, b in files.items():
        with open(os.path.join(OUT, f), 'wb') as o:
            o.write(b)
        print(f'{f:16s} {len(b):>9,d} bytes')


if __name__ == '__main__':
    main()
