#!/usr/bin/env python3
"""
build-seafloor-srtm15.py — SRTM15+ V2.7 → the sea floor's 15″ tile archive (R2) + what has been MEASURED.

    python3 scripts/build-seafloor-srtm15.py --raw <dir>                     # repo outputs only (needs the two .nc files)
    python3 scripts/build-seafloor-srtm15.py --raw <dir> --tiles <dir>       # + tiles to a local directory
    python3 scripts/build-seafloor-srtm15.py --raw <dir> --r2 --require-r2   # + tiles to Cloudflare R2 (the workflow)
    python3 scripts/build-seafloor-srtm15.py --raw <dir> --check             # rebuild the repo outputs, byte-compare
    python3 scripts/build-seafloor-srtm15.py --download --raw <dir>          # fetch + sha-check the sources first

SOURCE (SEA_FLOOR_EARTH_PLAN.md S1/S2): Tozer et al. (2019) SRTM15+, version V2.7 (April 2025) from
topex.ucsd.edu/pub/srtm15_plus — the base layer of GEBCO_2025 — and its SOURCE-ID grid SID_V2.7,
which records for every 15″ ocean cell WHICH data set fixed its depth (0 = predicted from satellite
gravity). Both are netCDF-4, 86400 × 43200 pixel-registered cells, row 0 = SOUTH (flipped once here).
Licence: the README's own statement is that the data "are derived from public domain sources and these
data are also in the public domain" (written in its 2014 section and not repeated for V2.x — recorded
in data/seafloor/SOURCES.md as stated, not as a ruling). Cite Tozer et al. 2019 (Earth and Space
Science, doi:10.1029/2019EA000658) and the README.

WHAT IT WRITES
  repo  data/seafloor/world.bin.gz          the globe's 0.25° relief, now from SRTM15+: each cell is the
                                            MEAN of its 60 × 60 15″ cells (a display grid — the old bake was
                                            bilinear on ETOPO1 tiles; disclosed in index.json)
        data/seafloor/coverage-world.bin.gz 0.125° cells: plane A = measured share of the cell's OCEAN 15″
                                            cells (0..250, 255 = no ocean), plane B = ocean share of the cell
                                            (0..250), plane C = the dominant measured CLASS (0..5, 255 = none)
        data/seafloor/coverage.json         the area-weighted numbers (world / ocean basin / depth band /
                                            latitude band, at the 15″, 1′ and 5′ definitions), the class
                                            rule and its counts, the ocean-tile bitmap, the SRTM15-vs-ETOPO1
                                            comparison at the 28 sites
  R2    seafloor/srtm15/v2.7/15s/<ty>/<tx>.bin.gz   one per 1° × 1° tile that holds ocean: gzip of
                                            240×240 int16 LE elevation (m, row 0 north) then 240×240 uint8
                                            class — js/seafloor/srtm15-tile.js reads it
        seafloor/srtm15/v2.7/manifest.json.gz      written LAST (a run without it does not exist to a reader)

THE CLASS RULE (`CLASS_OF_CATEGORY`): the SID metadata file (sid_filelist_metadata.txt.V2.4 — the only
list published; V2.7 carries ids added since, counted separately as 'unlisted') names each data set's
provider category. A category maps to a class only where the file's own text says what the data are
(…/multibeam/…, 'trackline', chart products); everything else is 'survey, type not stated'. A LAKE
source is not ocean and is excluded from every ocean number. 'Measured' = a non-zero SID on an ocean
cell; charts & compilations are counted inside it AND reported separately, because a digitised chart
contour is not a sounding.

OCEAN = a 15″ cell whose SRTM15+ elevation is below 0 m and whose source is not a lake. Below-sea-level
land basins (the Caspian, the Dead Sea) therefore count as ocean unless their source is a lake — a
~0.1 % effect, disclosed.

BASINS are OUR approximate rule (not IHO): Arctic north of 66.5°, Southern south of 60°S, and between
them a multi-source flood fill on the 0.25° ocean mask from three seeds with barrier meridians south
of Africa (20°E), Tasmania (147°E) and Cape Horn (67.3°W). Fronts meet where they meet (the
Indonesian seas are split by it). Unreached water (the Caspian) is 'isolated'.
"""
import argparse, base64, collections, gzip, hashlib, io, json, math, os, re, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'seafloor')
BASE_URL = 'https://topex.ucsd.edu/pub/srtm15_plus/'
SOURCES = {   # name → (bytes, sha256), pinned 2026-11-29
    'SID_V2.7.nc': (266233488, 'cd4f433438e8b90697950a10f789497f4adfbaa7f70d9a4ba287cd1b68dd3172'),
    'SRTM15_V2.7.nc': (6558708000, 'd8d1c2bbec955919ef585a3f25f653eb2d79136d074d7a065a38cb5352784772'),
    'sid_filelist_metadata.txt.V2.4': (1306819, '5157fe1a10df0a8a2d71e0863c9a3ab1e5b85261296966dbffa6900295e8c42e'),
}
VERSION = 'v2.7'
BAKED = '2026-11-29'   # the date the repo outputs were baked; pinned so --check is byte-stable on any later day
N_LON, N_LAT, PER_DEG = 86400, 43200, 240
TILE = 240                       # 1° at 15″
R2_ROOT = f'seafloor/srtm15/{VERSION}'
SCHEMA = 'seafloor-srtm15-tile-v1'
WORLD_STEP, WORLD_QUANT_M = 0.25, 10
COV_STEP = 0.125
R_EARTH_KM = 6371.0088

CLASSES = ['multibeam', 'single-beam track', 'charts & compilations', 'survey, type not stated', 'unlisted (added after V2.4)', 'lake']
C_MB, C_SB, C_CHART, C_OTHER, C_UNLISTED, C_LAKE = range(6)
C_PRED, C_LAND = 254, 255        # class byte for predicted-from-gravity ocean and for land
CLASS_OF_CATEGORY = {
    'US_multi': C_MB, 'US_multi2': C_MB, 'NGDC': C_MB, 'JAMSTEC': C_MB, 'JAMSTEC2': C_MB, 'IFREMER': C_MB,
    'IFREMER2': C_MB, 'CCOM': C_MB, 'GEOMAR': C_MB, '3DGBR': C_MB, 'NOAA': C_MB, 'NAVO': C_MB,
    'NOAA_geodas': C_SB,
    'GEBCO': C_CHART, 'NGA': C_CHART, 'NGA2': C_CHART, 'DNC': C_CHART,
    'lakes': C_LAKE,
}
NAME_OVERRIDES = [(re.compile(r'^ibcao_multi'), C_MB), (re.compile(r'^ibcao_(single|olex)'), C_SB)]
DEPTH_BANDS = [(0, 200, 'shelf (0–200 m)'), (200, 2000, 'slope (200–2000 m)'), (2000, 4000, 'rise and ridge (2–4 km)'),
               (4000, 6000, 'abyss (4–6 km)'), (6000, 12000, 'hadal (below 6 km)')]
LAT_BAND_DEG = 15
BASINS = ['Pacific', 'Atlantic', 'Indian', 'Southern', 'Arctic', 'isolated']
SEEDS = {'Pacific': (0.0, -150.0), 'Atlantic': (0.0, -30.0), 'Indian': (-20.0, 80.0)}
BARRIERS = [(20.0, -90, -34.0), (147.0, -90, -38.0), (-67.3, -90, -55.9)]   # (lon, lat_min, lat_max): no crossing


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''): h.update(b)
    return h.hexdigest()


def fetch(raw, name):
    import urllib.request
    p = os.path.join(raw, name)
    if not os.path.exists(p):
        print('downloading', name, flush=True)
        urllib.request.urlretrieve(BASE_URL + name, p + '.part'); os.replace(p + '.part', p)
    return p


def verify(raw):
    for name, (size, digest) in SOURCES.items():
        p = os.path.join(raw, name)
        if not os.path.exists(p): raise SystemExit(f'missing {p} (use --download)')
        if size is not None and os.path.getsize(p) != size: raise SystemExit(f'{name}: {os.path.getsize(p)} bytes, pinned {size}')
        if digest is not None:
            got = sha256(p)
            if got != digest: raise SystemExit(f'{name}: sha256 {got} != pinned {digest}')


def class_table(raw):
    """SID → class byte for every id the V2.4 list names (65536 entries; unlisted ids → C_UNLISTED)."""
    lut = np.full(65537, C_UNLISTED, dtype=np.uint8)
    counts = collections.Counter(); cats = collections.Counter()
    for line in open(os.path.join(raw, 'sid_filelist_metadata.txt.V2.4'), encoding='utf-8', errors='replace'):
        f = line.split()
        if len(f) < 4 or not f[0].isdigit(): continue
        sid, name, cat = int(f[0]), f[1], f[3]
        c = CLASS_OF_CATEGORY.get(cat, C_OTHER)
        for rx, cc in NAME_OVERRIDES:
            if rx.match(name): c = cc
        if sid <= 65536: lut[sid] = c
        counts[CLASSES[c]] += 1; cats[cat] += 1
    return lut, dict(counts), dict(cats)


def basin_map(ocean_any):
    """0.25° basin index (BASINS order; 255 = land) by the multi-source flood fill described in the header."""
    ny, nx = ocean_any.shape
    lat = 90 - (np.arange(ny) + 0.5) * WORLD_STEP
    lon = -180 + (np.arange(nx) + 0.5) * WORLD_STEP
    out = np.full((ny, nx), 255, dtype=np.uint8)
    arctic = lat > 66.5; south = lat < -60
    out[arctic[:, None] & ocean_any] = BASINS.index('Arctic')
    out[south[:, None] & ocean_any] = BASINS.index('Southern')
    band = ~(arctic | south)
    # crossing between columns i and i+1 is blocked where a barrier meridian falls between their centres
    blocked = np.zeros((ny, nx), dtype=bool)   # blocked[j, i]: no move between i and (i+1) % nx
    for blon, la0, la1 in BARRIERS:
        i = int(math.floor((blon + 180) / WORLD_STEP - 0.5)) % nx
        rows = (lat >= la0) & (lat <= la1)
        blocked[rows, i] = True
    frontier = collections.deque()
    for b, (sla, slo) in SEEDS.items():
        j = int((90 - sla) / WORLD_STEP); i = int((slo + 180) / WORLD_STEP)
        assert ocean_any[j, i], f'seed {b} on land'
        out[j, i] = BASINS.index(b); frontier.append((j, i))
    while frontier:
        j, i = frontier.popleft(); b = out[j, i]
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            jj = j + dj
            if jj < 0 or jj >= ny or not band[jj]: continue
            ii = (i + di) % nx
            if di == 1 and blocked[j, i]: continue
            if di == -1 and blocked[j, ii]: continue
            if out[jj, ii] != 255 or not ocean_any[jj, ii]: continue
            out[jj, ii] = b; frontier.append((jj, ii))
    out[band[:, None] & ocean_any & (out == 255)] = BASINS.index('isolated')
    return out


def band(fz, fs, lut, ty):
    """One 1° row of tiles (ty = 0 is 89–90°N): elevation (int32, row 0 north), SID, class per cell. THE classification."""
    north = 90 - ty
    r1 = (north + 90) * PER_DEG; r0 = r1 - TILE        # file rows [r0, r1) are south-first
    elev = np.rint(np.asarray(fz[r0:r1, :])[::-1]).astype(np.int32)
    s = np.asarray(fs[r0:r1, :])[::-1].astype(np.int64)
    s[(s < 0) | (s > 65536)] = 0
    cls_of = lut[s]
    lake = (s > 0) & (cls_of == C_LAKE)
    ocean = (elev < 0) & ~lake
    meas = ocean & (s > 0)
    cls = np.where(meas, cls_of, np.where(ocean, C_PRED, C_LAND)).astype(np.uint8)
    cls[lake] = C_LAKE
    return elev, s, cls_of, ocean, meas, cls


def tile_bytes(elev, cls):
    raw = elev.astype('<i2').tobytes() + cls.astype(np.uint8).tobytes()
    return gzip.compress(raw, compresslevel=6, mtime=0)


def gz_json(obj):
    return gzip.compress(json.dumps(obj, separators=(',', ':')).encode(), mtime=0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', default=os.path.join(ROOT, 'scripts', '.cache', 'seafloor-srtm15'))
    ap.add_argument('--download', action='store_true')
    ap.add_argument('--tiles', default='', help='write tiles to this local directory')
    ap.add_argument('--r2', action='store_true', help='write tiles to Cloudflare R2 (R2_* env)')
    ap.add_argument('--require-r2', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--no-verify', action='store_true', help='skip the sha256 check (development only)')
    ap.add_argument('--rows', default='', help='ty range a:b for a partial tile run (no repo outputs)')
    a = ap.parse_args()
    os.makedirs(a.raw, exist_ok=True)
    if a.download:
        for name in SOURCES: fetch(a.raw, name)
    if not a.no_verify: verify(a.raw)
    import h5py

    store = None
    if a.r2 or a.require_r2:
        sys.path.insert(0, os.path.join(ROOT, 'scripts', 'climalytix_ingest'))
        from store import r2_env, r2_missing, R2Store
        env = r2_env()
        if not env:
            if a.require_r2: print('R2 not configured; missing:', ', '.join(r2_missing()), file=sys.stderr); sys.exit(4)
        else:
            store = R2Store(env)
            probe = f'{R2_ROOT}/_probe.txt'; store.put(probe, b'ok')
            if store.get(probe) != b'ok': print('R2 round-trip failed', file=sys.stderr); sys.exit(5)
    elif a.tiles:
        sys.path.insert(0, os.path.join(ROOT, 'scripts', 'climalytix_ingest'))
        from store import LocalStore
        store = LocalStore(a.tiles)

    lut, class_counts, cat_counts = class_table(a.raw)
    fz = h5py.File(os.path.join(a.raw, 'SRTM15_V2.7.nc'), 'r')['z']
    fs = h5py.File(os.path.join(a.raw, 'SID_V2.7.nc'), 'r')['z']
    assert fz.shape == (N_LAT, N_LON) and fs.shape == (N_LAT, N_LON), (fz.shape, fs.shape)

    ty_range = range(180)
    partial = False
    if a.rows:
        lo, hi = map(int, a.rows.split(':')); ty_range = range(lo, hi); partial = True

    wy, wx = int(180 / WORLD_STEP), int(360 / WORLD_STEP)
    cy, cx = int(180 / COV_STEP), int(360 / COV_STEP)
    world_sum = np.zeros((wy, wx), dtype=np.float64)
    # 0.125° accumulators: ocean count, measured count, per-class measured count
    cov_ocean = np.zeros((cy, cx), dtype=np.int32); cov_meas = np.zeros((cy, cx), dtype=np.int32)
    cov_cls = np.zeros((6, cy, cx), dtype=np.int32)
    # 0.25° area accumulators for basin sums: ocean area, measured area, measured area per class
    q_ocean = np.zeros((wy, wx)); q_meas = np.zeros((wy, wx)); q_cls = np.zeros((6, wy, wx))
    dep = {lbl: [0.0, 0.0] for _, _, lbl in DEPTH_BANDS}
    latb = collections.OrderedDict()
    coarse = {'15s': [0.0, 0.0], '1m': [0.0, 0.0], '5m': [0.0, 0.0]}
    unlisted_ids = set()
    ocean_tiles = np.zeros((180, 360), dtype=bool)
    hist_class = np.zeros(256, dtype=np.int64)
    deepest = (0, None)
    pool = ThreadPoolExecutor(16) if store else None
    pending = []
    n_tiles = 0; tile_bytes_total = 0
    t0 = time.time()
    lat_cell = 1 / PER_DEG
    for ty in ty_range:
        north = 90 - ty
        elev, s, cls_of, ocean, meas, cls = band(fz, fs, lut, ty)
        if (meas & (cls_of == C_UNLISTED)).any(): unlisted_ids.update(np.unique(s[meas & (cls_of == C_UNLISTED)]).tolist())
        hist_class += np.bincount(cls.ravel(), minlength=256)
        # exact area of each 15″ row (km²): R² Δλ (sin φ2 − sin φ1)
        phi_n = np.radians(north - np.arange(TILE) * lat_cell); phi_s = np.radians(north - (np.arange(TILE) + 1) * lat_cell)
        row_area = (R_EARTH_KM ** 2) * math.radians(lat_cell) * (np.sin(phi_n) - np.sin(phi_s))
        A = row_area[:, None]
        ocean_area = (ocean * A).sum(); meas_area = (meas * A).sum()
        # depth bands
        depth = -elev
        for lo, hi, lbl in DEPTH_BANDS:
            m = ocean & (depth >= lo) & (depth < hi) if lo > 0 else ocean & (depth < hi)
            dep[lbl][0] += (m * A).sum(); dep[lbl][1] += ((m & meas) * A).sum()
        lb = int(math.floor((north - 0.5) / LAT_BAND_DEG)) * LAT_BAND_DEG
        key = f'{lb}..{lb + LAT_BAND_DEG}'
        latb.setdefault(key, [0.0, 0.0]); latb[key][0] += ocean_area; latb[key][1] += meas_area
        coarse['15s'][0] += ocean_area; coarse['15s'][1] += meas_area
        for k, f in (('1m', 4), ('5m', 20)):
            blk = meas.reshape(TILE // f, f, N_LON // f, f).any(axis=(1, 3))
            touched = np.repeat(np.repeat(blk, f, axis=0), f, axis=1)
            coarse[k][0] += ocean_area; coarse[k][1] += ((ocean & touched) * A).sum()
        # world grid (block mean over 60×60) and 0.25° area sums
        f = int(WORLD_STEP * PER_DEG); jw = ty * (TILE // f)
        world_sum[jw:jw + TILE // f] = elev.reshape(TILE // f, f, N_LON // f, f).mean(axis=(1, 3))
        q_ocean[jw:jw + TILE // f] = (ocean * A).reshape(TILE // f, f, N_LON // f, f).sum(axis=(1, 3))
        q_meas[jw:jw + TILE // f] = (meas * A).reshape(TILE // f, f, N_LON // f, f).sum(axis=(1, 3))
        for c in range(6):
            q_cls[c, jw:jw + TILE // f] = (((cls == c) & meas) * A).reshape(TILE // f, f, N_LON // f, f).sum(axis=(1, 3))
        g = int(COV_STEP * PER_DEG); jc = ty * (TILE // g)
        cov_ocean[jc:jc + TILE // g] = ocean.reshape(TILE // g, g, N_LON // g, g).sum(axis=(1, 3))
        cov_meas[jc:jc + TILE // g] = meas.reshape(TILE // g, g, N_LON // g, g).sum(axis=(1, 3))
        for c in range(6):
            cov_cls[c, jc:jc + TILE // g] = ((cls == c) & meas).reshape(TILE // g, g, N_LON // g, g).sum(axis=(1, 3))
        # tiles
        has = ocean.reshape(TILE, 360, TILE).any(axis=(0, 2))
        ocean_tiles[ty] = has
        if elev.min() < deepest[0]:
            j, i = np.unravel_index(np.argmin(elev), elev.shape)
            deepest = (int(elev[j, i]), (round(north - (j + 0.5) * lat_cell, 5), round(-180 + (i + 0.5) * lat_cell, 5)))
        if store:
            for tx in range(360):   # EVERY tile, land included: a missing tile is then always an error
                b = tile_bytes(np.clip(elev[:, tx * TILE:(tx + 1) * TILE], -32768, 32767), cls[:, tx * TILE:(tx + 1) * TILE])
                n_tiles += 1; tile_bytes_total += len(b)
                pending.append(pool.submit(store.put, f'{R2_ROOT}/15s/{ty}/{tx}.bin.gz', b, 'application/gzip'))
            for p in pending: p.result()
            pending = []
        if ty % 10 == 0: print(f'  ty {ty:3d} ({north:+d}°)  {time.time() - t0:6.0f} s  tiles {n_tiles}', flush=True)

    if partial:
        print('partial run: no repo outputs written'); return

    # ── repo outputs ────────────────────────────────────────────────────────
    outputs = {}
    q = np.rint(world_sum / WORLD_QUANT_M).astype(np.int32)
    d = q.copy(); d[:, 1:] = q[:, 1:] - q[:, :-1]; d[1:, 0] = q[1:, 0] - q[:-1, 0]
    if np.abs(d).max() > 32767: raise SystemExit('world delta overflows int16')
    b2 = np.frombuffer(d.astype('<i2').tobytes(), dtype=np.uint8).reshape(-1, 2)
    outputs['world.bin.gz'] = gzip.compress(np.concatenate([b2[:, 0], b2[:, 1]]).tobytes(), compresslevel=9, mtime=0)

    A_frac = np.where(cov_ocean > 0, np.rint(250 * cov_meas / np.maximum(cov_ocean, 1)), 255).astype(np.uint8)
    per_cell = (COV_STEP * PER_DEG) ** 2
    B_share = np.rint(250 * cov_ocean / per_cell).astype(np.uint8)
    dom = np.argmax(cov_cls, axis=0).astype(np.uint8); dom[cov_meas == 0] = 255
    outputs['coverage-world.bin.gz'] = gzip.compress(A_frac.tobytes() + B_share.tobytes() + dom.tobytes(), compresslevel=9, mtime=0)

    ocean_any = q_ocean > 0
    bm = basin_map(ocean_any)
    basins = {}
    for k, name in enumerate(BASINS):
        m = bm == k
        basins[name] = dict(ocean_km2=round(float(q_ocean[m].sum())), measured_km2=round(float(q_meas[m].sum())),
                            fraction=round(float(q_meas[m].sum() / max(q_ocean[m].sum(), 1)), 5))

    frac = lambda o, m: round(m / o, 5) if o else None
    tot_o, tot_m = coarse['15s']
    cls_km2 = {CLASSES[c]: round(float(q_cls[c].sum())) for c in range(5)}
    cov = dict(
        format='seafloor-coverage-v1', baked=BAKED,
        source=f'SRTM15+ {VERSION.upper()} + SID_{VERSION.upper()} (Tozer et al. 2019; topex.ucsd.edu/pub/srtm15_plus)',
        definition='A 15″ ocean cell is MEASURED when SRTM15+ took its depth from a data set (non-zero source id) rather than predicting it from satellite gravity. Ocean = elevation below 0 m and not a lake source. Areas are exact spherical cell areas on R = 6371.0088 km.',
        world=dict(ocean_km2=round(tot_o), measured_km2=round(tot_m), fraction=frac(tot_o, tot_m),
                   measured_without_charts_km2=round(tot_m - cls_km2['charts & compilations']),
                   fraction_without_charts=frac(tot_o, tot_m - cls_km2['charts & compilations'])),
        by_cell_size={k: dict(cell=k, fraction=frac(o, m), note=n) for (k, (o, m)), n in zip(coarse.items(), [
            'a 15″ (~460 m) cell counts only if a source fixed it',
            'share of ocean area lying in 1′ (~1.85 km) cells that contain at least one measured 15″ cell',
            'share of ocean area lying in 5′ (~9 km) cells that contain at least one measured 15″ cell'])},
        by_class_km2=cls_km2,
        by_depth=[dict(band=lbl, ocean_km2=round(o), measured_km2=round(m), fraction=frac(o, m)) for lbl, (o, m) in dep.items()],
        by_latitude=[dict(band=k, ocean_km2=round(o), measured_km2=round(m), fraction=frac(o, m)) for k, (o, m) in latb.items()],
        by_basin=basins,
        basin_rule='Ours, approximate (not IHO): Arctic > 66.5°N, Southern < 60°S, between them a multi-source flood fill on the 0.25° ocean mask from (0,-150) Pacific, (0,-30) Atlantic, (-20,80) Indian, with barrier meridians 20°E south of 34°S, 147°E south of 38°S, 67.3°W south of 55.9°S.',
        classes=CLASSES, class_rule=dict(by_category={k: CLASSES[v] for k, v in CLASS_OF_CATEGORY.items()}, otherwise=CLASSES[C_OTHER],
                                          name_overrides=['ibcao_multi* → multibeam', 'ibcao_single*/ibcao_olex* → single-beam track'],
                                          metadata='sid_filelist_metadata.txt.V2.4 (the only list published)', listed_ids_by_class=class_counts, listed_ids_by_category=cat_counts),
        unlisted_source_ids=len(unlisted_ids),
        deepest_cell=dict(elevation_m=deepest[0], lat=deepest[1][0], lon=deepest[1][1]),
        coverage_grid=dict(file='coverage-world.bin.gz', step_deg=COV_STEP, nx=cx, ny=cy, north=90, west=-180, cell='centre',
                           planes=['measured share of the cell\'s ocean 15″ cells ×250 (255 = no ocean)', 'ocean share of the cell ×250', 'dominant measured class index (255 = none)']),
        tiles=dict(root=R2_ROOT, schema=SCHEMA, tile_deg=1, px=TILE, count=180 * 360, with_ocean=int(ocean_tiles.sum()),
                   ocean_bitmap=base64.b64encode(np.packbits(ocean_tiles.ravel())).decode(), bitmap='180 rows (row 0 = 89..90°N) × 360 cols (col 0 = 180..179°W), packbits MSB first'),
    )
    cov['sites'] = site_comparison(fz)
    outputs['coverage.json'] = (json.dumps(cov, indent=1) + '\n').encode()

    idx_path = os.path.join(OUT, 'index.json')
    index = json.load(open(idx_path))
    index['world'] = dict(file='world.bin.gz', encoding='q-delta-rows-shuffled', quant_m=WORLD_QUANT_M, step_deg=WORLD_STEP, nx=wx, ny=wy,
                          north=90, west=-180, cell='centre', source=f'SRTM15+ {VERSION.upper()}', reduce='mean of the 60 × 60 15″ cells',
                          bytes=len(outputs['world.bin.gz']))
    outputs['index.json'] = (json.dumps(index, indent=1) + '\n').encode()

    if a.check:
        bad = [k for k, v in outputs.items() if open(os.path.join(OUT, k), 'rb').read() != v]
        if bad: raise SystemExit('stale: ' + ', '.join(bad))
        print('ok: repo outputs reproduce byte-for-byte')
    else:
        for k, v in outputs.items(): open(os.path.join(OUT, k), 'wb').write(v)
        print('wrote', ', '.join(f'{k} ({len(v)/1024:.0f} KB)' for k, v in outputs.items()))
    if store:
        man = dict(schema=SCHEMA, version=VERSION, baked=cov['baked'], tiles=n_tiles, bytes=tile_bytes_total, tile_deg=1, px=TILE,
                   ocean_bitmap=cov['tiles']['ocean_bitmap'], sources={k: v[1] for k, v in SOURCES.items()})
        store.put(f'{R2_ROOT}/manifest.json.gz', gz_json(man), 'application/gzip')
        back = store.get(f'{R2_ROOT}/manifest.json.gz')
        if not back or json.loads(gzip.decompress(back))['tiles'] != n_tiles: print('manifest read-back failed', file=sys.stderr); sys.exit(5)
        print(f'published {n_tiles} tiles ({tile_bytes_total / 1e9:.2f} GB) + manifest to {getattr(store, "kind", "?")}')
    print(f'world: {100 * cov["world"]["fraction"]:.2f} % of the ocean floor measured at 15″ ({time.time() - t0:.0f} s)')


def site_comparison(fz):
    """SRTM15+ against the ETOPO1-based site windows: the deepest 15″ cell inside each baked window."""
    index = json.load(open(os.path.join(OUT, 'index.json')))
    rows = []
    for s in index['sites']:
        south = s['north'] - (s['ny'] - 1) * s['step_deg']; east = s['west'] + (s['nx'] - 1) * s['step_deg']
        r0 = max(0, int(math.floor((south + 90) * PER_DEG))); r1 = min(N_LAT, int(math.ceil((s['north'] + 90) * PER_DEG)) + 1)
        c0 = int(math.floor((s['west'] + 180) * PER_DEG)); c1 = int(math.ceil((east + 180) * PER_DEG)) + 1
        if c0 >= 0 and c1 <= N_LON: blk = np.asarray(fz[r0:r1, c0:c1])
        else: blk = np.concatenate([np.asarray(fz[r0:r1, c0 % N_LON:]), np.asarray(fz[r0:r1, :c1 % N_LON])], axis=1) if c0 < 0 else np.concatenate([np.asarray(fz[r0:r1, c0:]), np.asarray(fz[r0:r1, :c1 - N_LON])], axis=1)
        j, i = np.unravel_index(np.argmin(blk), blk.shape)
        neg = blk[blk < 0]
        rows.append(dict(id=s['id'], etopo1_deepest_m=s['deepest']['depth_m'], srtm15_deepest_m=int(-round(float(blk[j, i]))),
                         srtm15_deepest_at=[round((r0 + j + 0.5) / PER_DEG - 90, 5), round(((c0 + i + 0.5) / PER_DEG + 180) % 360 - 180, 5)],
                         etopo1_median_m=s.get('median_depth_m'), srtm15_median_m=int(-round(float(np.median(neg)))) if neg.size else None))
    return rows


if __name__ == '__main__':
    main()
