#!/usr/bin/env python3
"""
build-mercury-surface.py — bake MESSENGER's Mercury for mercury.html (MERCURY_MESSENGER_PLAN.md M0 + M1).

Sources (USGS Astrogeology's public bucket, asc-pds-services; both UNCOMPRESSED GeoTIFFs, one
row per strip, so the whole file is streamed once and its md5 checked against the bucket's own):

  DEM    mosaic/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif      int16, 23040×11520, 0.5 m/DN,
         heights above the 2439.4 km sphere, clon 180 (first column at 0° E)
  ALBEDO mosaic/Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_166m.tif   uint8, 92160×46080,
         MDIS low-incidence basemap (Sun high ⇒ mostly albedo), clon 0 (first column at 180° W)

Outputs (data/mercury/), on ONE grid convention: rows north → south, columns from 180° W east:
  dem-8ppd.bin.gz     2880×1440 BOX MEANS of 8×8 source pixels, metres, 'q-delta-rows-shuffled'
                      (the sea-floor world grid's encoding, read by js/seafloor/bathy.js decodeWorld)
  albedo-10ppd.jpg    3840×1920 BOX MEANS of 24×24 source pixels (zeros = no data, excluded)
  surface.json        sources, md5s, grid metadata, raw-grid sha256s and the MEASUREMENTS below

Measurements, recorded and gated (tests/mercury-surface.mjs):
  * cog_check — the SAME DEM read a second, independent way: the bucket's cloud-optimised copy
    (LZW, 512² tiles, clon 0, its own georeference) at its 1440×720 overview, LZW-decoded here,
    correlated with our grid reduced 2×2. The best column lag must be 0 — a half-turn (the two
    files' clon differ by 180°) or an off-by-a-pixel shift would show here.
  * features — where the global minimum and a few named basins sit (coordinates FROM MEMORY,
    verified: false).
  * shading — whether the LOI mosaic still carries topographic shading: correlation of its
    high-passed brightness with the DEM's east and north slope.

  python3 scripts/build-mercury-surface.py          # bake (streams ~4.8 GB, ~5 min)
  python3 scripts/build-mercury-surface.py --check  # rebuild in memory and compare
"""
import argparse, gzip, hashlib, io, json, os, struct, sys, urllib.request
import concurrent.futures as cf
import numpy as np

BUCKET = 'https://asc-pds-services.s3.us-west-2.amazonaws.com/'
DEM_KEY = 'mosaic/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif'
LOI_KEY = 'mosaic/Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_166m.tif'
COG_KEY = 'wms_basemaps3/Mercury/Messenger/Mercury_Messenger_USGS_DEM_Global_665m_v2_32bit_clon0_cog_noOffset.tif'
R_MERCURY_M = 2439400.0

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'mercury')
DEM_F, ALB_F = 8, 24
CHUNK = 32 << 20


def get(key, a=None, b=None):
    h = {} if a is None else {'Range': f'bytes={a}-{b}'}
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(BUCKET + key, headers=h), timeout=120) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 — retried, then raised
            err = e
    raise RuntimeError(f'{key} {a}-{b}: {err}')


def size_of(key):
    with urllib.request.urlopen(urllib.request.Request(BUCKET + key, method='HEAD'), timeout=60) as r:
        return int(r.headers['Content-Length'])


# ── TIFF header ─────────────────────────────────────────────────────────────────────────
def ifds(buf):
    """All IFDs of a little-endian TIFF or BigTIFF: list of {tag: (type, count, raw-value-bytes, big)}."""
    if buf[:4] == b'II*\x00':
        big, off = False, struct.unpack('<I', buf[4:8])[0]
    elif buf[:4] == b'II+\x00':
        big, off = True, struct.unpack('<Q', buf[8:16])[0]
    else:
        raise ValueError('not a little-endian TIFF')
    out = []
    while off:
        if big:
            n = struct.unpack('<Q', buf[off:off + 8])[0]; p, es = off + 8, 20
        else:
            n = struct.unpack('<H', buf[off:off + 2])[0]; p, es = off + 2, 12
        tags = {}
        for i in range(n):
            e = buf[p + es * i: p + es * (i + 1)]
            if big:
                tag, typ, cnt = struct.unpack('<HHQ', e[:12]); v = e[12:20]
            else:
                tag, typ, cnt = struct.unpack('<HHI', e[:8]); v = e[8:12]
            tags[tag] = (typ, cnt, v, big)
        out.append(tags)
        q = p + es * n
        off = struct.unpack('<Q', buf[q:q + 8])[0] if big else struct.unpack('<I', buf[q:q + 4])[0]
    return out


SIZES = {2: (1, 's'), 3: (2, 'H'), 4: (4, 'I'), 12: (8, 'd'), 16: (8, 'Q')}


def value_ref(tags, tag):
    """(inline bytes or None, file offset or None, element format, count)."""
    typ, cnt, v, big = tags[tag]
    sz, fmt = SIZES[typ]
    if sz * cnt <= len(v):
        return v[:sz * cnt], None, fmt, cnt
    return None, struct.unpack('<Q' if big else '<I', v)[0], fmt, cnt


def tagval(buf, tags, tag):
    raw, off, fmt, cnt = value_ref(tags, tag)
    if raw is None:
        raw = buf[off: off + SIZES[[k for k, v in SIZES.items() if v[1] == fmt][0]][0] * cnt]
    if fmt == 's':
        return raw.decode('latin1').rstrip('\x00')
    vals = struct.unpack('<' + fmt * cnt, raw)
    return vals[0] if cnt == 1 else list(vals)


def strip_layout(key, width, height, bps):
    """Uncompressed, one row per strip, strips contiguous — checked, never assumed."""
    head = get(key, 0, 1 << 20)
    t = ifds(head)[0]
    assert tagval(head, t, 256) == width and tagval(head, t, 257) == height, 'size'
    assert tagval(head, t, 259) == 1, 'compressed'
    assert tagval(head, t, 278) == 1, 'rows per strip'
    raw, o, fmt, cnt = value_ref(t, 273)
    sz = SIZES[[k for k, v in SIZES.items() if v[1] == fmt][0]][0]
    offs = struct.unpack('<' + fmt * cnt, raw if raw is not None else get(key, o, o + sz * cnt - 1))
    row = width * bps
    assert all(offs[i + 1] - offs[i] == row for i in range(cnt - 1)), 'strips not contiguous'
    scale = tagval(head, t, 33550)
    tie = tagval(head, t, 33922)
    return offs[0], scale, tie


def stream_rows(key, start, row_bytes, rows, rows_per_block, md5):
    """Yield blocks of `rows_per_block` rows, in order, while md5-ing the WHOLE file."""
    total = size_of(key)
    ranges = [(a, min(a + CHUNK, total) - 1) for a in range(0, total, CHUNK)]
    buf = bytearray()
    pos = 0                       # file offset of buf[0]
    emitted = 0
    blk = rows_per_block * row_bytes
    with cf.ThreadPoolExecutor(8) as ex:
        futs = [ex.submit(get, key, a, b) for a, b in ranges[:8]]
        nxt = 8
        while futs:
            data = futs.pop(0).result()
            if nxt < len(ranges):
                futs.append(ex.submit(get, key, *ranges[nxt])); nxt += 1
            md5.update(data)
            buf += data
            while emitted < rows and pos + len(buf) >= start + emitted * row_bytes + blk:
                a = start + emitted * row_bytes - pos
                yield bytes(buf[a:a + blk])
                emitted += rows_per_block
                cut = start + emitted * row_bytes - pos
                del buf[:cut]; pos += cut
    assert emitted == rows, f'{key}: {emitted} of {rows} rows'


# ── DEM ─────────────────────────────────────────────────────────────────────────────────
def bake_dem(log):
    W, H = 23040, 11520
    start, scale, tie = strip_layout(DEM_KEY, W, H, 2)
    assert abs(scale[0] - 665.243153) < 1e-3 and abs(tie[3] + 7663601.119167) < 1, 'georeference moved'
    md5 = hashlib.md5()
    out = np.zeros((H // DEM_F, W // DEM_F), np.float64)
    for j, blk in enumerate(stream_rows(DEM_KEY, start, W * 2, H, DEM_F, md5)):
        a = np.frombuffer(blk, '<i2').reshape(DEM_F, W).astype(np.float64)
        assert not (a == -32768).any(), 'nodata in DEM'
        out[j] = a.reshape(DEM_F, W // DEM_F, DEM_F).mean(axis=(0, 2)) * 0.5
        if j % 180 == 0:
            log(f'  DEM row {j * DEM_F}/{H}')
    # clon 180: first column at 0° E → roll so the first column starts at 180° W.
    out = np.roll(out, out.shape[1] // 2, axis=1)
    return out, md5.hexdigest()


# ── LOI albedo ──────────────────────────────────────────────────────────────────────────
def bake_albedo(log):
    W, H = 92160, 46080
    start, scale, tie = strip_layout(LOI_KEY, W, H, 1)
    assert abs(tie[3] + 7663601.119167) < 1, 'georeference moved'   # clon 0: first column at 180° W
    md5 = hashlib.md5()
    out = np.zeros((H // ALB_F, W // ALB_F), np.float64)
    zeros = 0
    for j, blk in enumerate(stream_rows(LOI_KEY, start, W, H, ALB_F, md5)):
        a = np.frombuffer(blk, np.uint8).reshape(ALB_F, W // ALB_F, ALB_F).astype(np.float64)
        good = (a > 0)
        n = good.sum(axis=(0, 2))
        zeros += int((~good).sum())
        s = a.sum(axis=(0, 2))
        out[j] = np.where(n > 0, s / np.maximum(n, 1), np.nan)
        if j % 240 == 0:
            log(f'  LOI row {j * ALB_F}/{H}')
    return out, md5.hexdigest(), zeros / (W * H)


# ── The second read: the COG overview, LZW ──────────────────────────────────────────────
def lzw_decode(data):
    """TIFF LZW (MSB-first codes, early change)."""
    out = bytearray()
    table = [bytes([i]) for i in range(256)] + [b'', b'']
    bitpos, nbits, prev = 0, 9, None
    total = len(data) * 8
    while bitpos + nbits <= total:
        byte = bitpos >> 3
        chunk = int.from_bytes(data[byte:byte + 4].ljust(4, b'\0'), 'big')
        code = (chunk >> (32 - (bitpos & 7) - nbits)) & ((1 << nbits) - 1)
        bitpos += nbits
        if code == 256:
            table = table[:258]; nbits = 9; prev = None; continue
        if code == 257:
            break
        if prev is None:
            s = table[code]
        else:
            s = table[code] if code < len(table) else prev + prev[:1]
            table.append(prev + s[:1])
        out += s
        prev = s
        n = len(table) + 1
        nbits = 12 if n >= 2048 else 11 if n >= 1024 else 10 if n >= 512 else 9
    return bytes(out)


def cog_overview(target_w):
    head = get(COG_KEY, 0, (1 << 20) - 1)
    for t in ifds(head):
        w, h = tagval(head, t, 256), tagval(head, t, 257)
        if w != target_w:
            continue
        assert tagval(head, t, 259) == 5 and tagval(head, t, 258) == 16, 'not LZW int16'
        tw, th = tagval(head, t, 322), tagval(head, t, 323)
        offs, cnts = tagval(head, t, 324), tagval(head, t, 325)
        offs = offs if isinstance(offs, list) else [offs]
        cnts = cnts if isinstance(cnts, list) else [cnts]
        nx = -(-w // tw)
        img = np.zeros((-(-h // th) * th, nx * tw), np.int16)
        for k, (o, c) in enumerate(zip(offs, cnts)):
            raw = lzw_decode(get(COG_KEY, o, o + c - 1))
            tile = np.frombuffer(raw[:tw * th * 2], '<i2').reshape(th, tw)
            img[(k // nx) * th:(k // nx + 1) * th, (k % nx) * tw:(k % nx + 1) * tw] = tile
        return img[:h, :w]
    raise RuntimeError(f'no {target_w}-wide overview in the COG')


def cog_check(dem):
    ov = cog_overview(dem.shape[1] // 2).astype(np.float64)        # clon 0: first column at 180° W
    ours = dem.reshape(dem.shape[0] // 2, 2, dem.shape[1] // 2, 2).mean(axis=(1, 3))
    a = ours - ours.mean(); b0 = ov - ov.mean()
    best = None
    for lag in list(range(-3, 4)) + [ours.shape[1] // 2]:
        b = np.roll(b0, lag, axis=1)
        r = float((a * b).sum() / np.sqrt((a * a).sum() * (b * b).sum()))
        if best is None or r > best[1]:
            best = (lag, r)
    r0 = float((a * b0).sum() / np.sqrt((a * a).sum() * (b0 * b0).sum()))
    rh = float((a * np.roll(b0, ours.shape[1] // 2, 1)).sum() / np.sqrt((a * a).sum() * (b0 * b0).sum()))
    slope = float((a * b0).sum() / (b0 * b0).sum())
    return dict(overview=f'{ov.shape[1]}x{ov.shape[0]}', best_lag_cols=best[0], r_at_lag0=round(r0, 5),
                r_half_turn=round(rh, 5), metres_per_cog_dn=round(slope, 4))


# ── Measurements ────────────────────────────────────────────────────────────────────────
FEATURES = [  # name, lat °N, lon °E, radius km — centres FROM MEMORY (IAU gazetteer not reachable)
    ('Rachmaninoff', 27.6, 57.6, 145.0),
    ('Rembrandt', -33.2, 87.6, 357.0),
    ('Caloris', 30.5, 189.8, 775.0),
    ('Beethoven', -20.0, 236.0, 315.0),
]


def lonlat(dem, j, i):
    ny, nx = dem.shape
    return 90 - (j + 0.5) * 180 / ny, -180 + (i + 0.5) * 360 / nx


def gc_km(la1, lo1, la2, lo2):
    p1, p2, dl = np.radians(la1), np.radians(la2), np.radians(lo2 - lo1)
    c = np.sin(p1) * np.sin(p2) + np.cos(p1) * np.cos(p2) * np.cos(dl)
    return float(np.degrees(np.arccos(np.clip(c, -1, 1))) * R_MERCURY_M / 1e3 * np.pi / 180)


def features(dem):
    ny, nx = dem.shape
    jj, ii = np.unravel_index(np.argmin(dem), dem.shape)
    la, lo = lonlat(dem, jj, ii)
    res = dict(global_min=dict(m=round(float(dem.min()), 1), lat=round(la, 2), lon=round(lo, 2)),
               global_max=dict(m=round(float(dem.max()), 1)), basins=[])
    lat = 90 - (np.arange(ny) + 0.5) * 180 / ny
    lon = -180 + (np.arange(nx) + 0.5) * 360 / nx
    LA, LO = np.meshgrid(lat, lon, indexing='ij')
    for name, flat, flon, rkm in FEATURES:
        flon_w = ((flon + 180) % 360) - 180
        p1, p2 = np.radians(flat), np.radians(LA)
        d = np.degrees(np.arccos(np.clip(np.sin(p1) * np.sin(p2) + np.cos(p1) * np.cos(p2) * np.cos(np.radians(LO - flon_w)), -1, 1))) * np.pi / 180 * R_MERCURY_M / 1e3
        inside = dem[d < 0.6 * rkm].mean()
        ring = dem[(d > 1.2 * rkm) & (d < 2.0 * rkm)].mean()
        res['basins'].append(dict(name=name, lat=flat, lon=flon, radius_km=rkm,
                                  mean_inside_m=round(float(inside), 1), mean_ring_m=round(float(ring), 1),
                                  dist_global_min_km=round(gc_km(flat, flon_w, la, lo), 1)))
    return res


def shading(dem, alb):
    """Does the LOI mosaic still carry topographic shading? Compare on a common 960×480 grid."""
    d = dem.reshape(480, 3, 960, 3).mean(axis=(1, 3))
    a = np.nan_to_num(alb, nan=np.nanmean(alb)).reshape(480, 4, 960, 4).mean(axis=(1, 3))
    lat = np.radians(90 - (np.arange(480) + 0.5) * 180 / 480)[:, None]
    step = np.radians(360 / 960) * R_MERCURY_M
    dx = (np.roll(d, -1, 1) - np.roll(d, 1, 1)) / (2 * step * np.cos(lat))
    dy = np.zeros_like(d); dy[1:-1] = (d[:-2] - d[2:]) / (2 * step)
    hp = a - (np.roll(a, 1, 1) + np.roll(a, -1, 1) + np.roll(np.roll(a, 1, 0), 0, 1) + np.roll(a, -1, 0)) / 4
    band = slice(48, 432)                                   # |lat| < 72°
    def r(x, y):
        x = x[band].ravel(); y = y[band].ravel(); x = x - x.mean(); y = y - y.mean()
        return round(float((x * y).sum() / np.sqrt((x * x).sum() * (y * y).sum())), 4)
    return dict(grid='960x480, |lat|<72', r_highpass_vs_east_slope=r(hp, dx), r_highpass_vs_north_slope=r(hp, dy),
                r_brightness_vs_height=r(a, d))


# ── Encoding ────────────────────────────────────────────────────────────────────────────
def encode_dem(z):
    """'q-delta-rows-shuffled' with quant 1 m: per-row deltas (first column delta to the previous
    row's first column), low bytes then high bytes."""
    q = np.rint(z).astype(np.int64)
    d = np.empty_like(q)
    d[:, 1:] = q[:, 1:] - q[:, :-1]
    d[:, 0] = np.diff(np.concatenate([[0], q[:, 0]]))
    assert d.min() >= -32768 and d.max() <= 32767
    b = d.astype('<i2').ravel().view(np.uint8).reshape(-1, 2)
    raw = np.concatenate([b[:, 0], b[:, 1]]).tobytes()
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode='wb', compresslevel=9, mtime=0) as g:
        g.write(raw)
    return out.getvalue(), q.astype(np.int16)


def albedo_u8(alb):
    """Brightness as published. A cell with NO valid source pixel takes the nearest valid cell of
    its column toward the equator (the gaps are polar: no low-incidence coverage there) — counted,
    and the latitude where filling starts is recorded so the page can say so."""
    a = alb.copy()
    ny = a.shape[0]
    fill = np.isnan(a)
    for half in (range(ny // 2 - 1, -1, -1), range(ny // 2, ny)):
        prev = None
        for j in half:
            if prev is not None:
                m = np.isnan(a[j]); a[j, m] = a[prev, m]
            prev = j
    rows = np.where(fill.any(axis=1))[0]
    lat = lambda j: 90 - (j + 0.5) * 180 / ny
    north = [lat(j) for j in rows if j < ny // 2]
    south = [lat(j) for j in rows if j >= ny // 2]
    band = dict(filled_cells=int(fill.sum()),
                filled_equatorward_limit_north=round(min(north), 3) if north else None,
                filled_equatorward_limit_south=round(max(south), 3) if south else None,
                filled_share_poleward_of_80=round(float(fill[(np.abs([lat(j) for j in range(ny)]) > 80)].mean()), 4))
    return np.clip(np.rint(a), 0, 255).astype(np.uint8), band


def jpeg(u8):
    from PIL import Image, __version__ as pv
    b = io.BytesIO()
    Image.fromarray(u8, 'L').save(b, 'JPEG', quality=85, optimize=True, progressive=False)
    return b.getvalue(), pv


def build(log):
    log('DEM …')
    dem, dem_md5 = bake_dem(log)
    log('LOI …')
    alb, loi_md5, zero_frac = bake_albedo(log)
    log('COG check …')
    cog = cog_check(dem)
    dem_bytes, q = encode_dem(dem)
    a8, filled = albedo_u8(alb)
    jpg, pil = jpeg(a8)
    meta = dict(
        generated_by='scripts/build-mercury-surface.py',
        licence='NASA / USGS — US government works (public domain)',
        credit='NASA / Johns Hopkins APL / Carnegie Institution of Washington; USGS Astrogeology (DEM: Becker et al. 2016)',
        sources=dict(
            dem=dict(url=BUCKET + DEM_KEY, md5=dem_md5, product='USGS MESSENGER global DEM v2, 64 ppd (665 m/px), 0.5 m/DN above 2439.4 km'),
            albedo=dict(url=BUCKET + LOI_KEY, md5=loi_md5, product='MESS-H-MDIS-5-RDR-LOI-V1.0, 256 ppd (166 m/px), uint8',
                        zero_fraction=round(zero_frac, 6))),
        grid=dict(rows='north to south', first_column_west_edge_lon=-180.0, lat='planetocentric', lon='east-positive',
                  radius_km=R_MERCURY_M / 1e3),
        dem=dict(file='dem-8ppd.bin.gz', encoding='q-delta-rows-shuffled', quant_m=1, nx=q.shape[1], ny=q.shape[0],
                 step_deg=360 / q.shape[1], polar_cap_deg=0, box=f'{DEM_F}x{DEM_F} source pixels',
                 raw_sha256=hashlib.sha256(q.astype('<i2').tobytes()).hexdigest(),
                 file_sha256=hashlib.sha256(dem_bytes).hexdigest(),
                 min_m=int(q.min()), max_m=int(q.max())),
        albedo=dict(file='albedo-10ppd.jpg', nx=a8.shape[1], ny=a8.shape[0], step_deg=360 / a8.shape[1],
                    box=f'{ALB_F}x{ALB_F} source pixels, zeros excluded', gaps=filled,
                    median_dn=int(np.median(a8)), mean_dn=round(float(a8.mean()), 2),
                    raw_sha256=hashlib.sha256(a8.tobytes()).hexdigest(),
                    file_sha256=hashlib.sha256(jpg).hexdigest(), jpeg='quality 85', pillow=pil),
        cog_check=cog, features=features(dem), shading=shading(dem, alb))
    return meta, dem_bytes, jpg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    log = lambda s: print(s, file=sys.stderr, flush=True)
    meta, dem_bytes, jpg = build(log)
    mpath = os.path.join(OUT, 'surface.json')
    if args.check:
        old = json.load(open(mpath))
        bad = []
        if open(os.path.join(OUT, 'dem-8ppd.bin.gz'), 'rb').read() != dem_bytes: bad.append('dem bytes')
        for k in ('dem', 'albedo'):
            if old[k]['raw_sha256'] != meta[k]['raw_sha256']: bad.append(f'{k} raw grid')
        for k in ('dem', 'albedo'):
            if old['sources'][k]['md5'] != meta['sources'][k]['md5']: bad.append(f'{k} source moved')
        if old['albedo']['pillow'] == meta['albedo']['pillow'] and open(os.path.join(OUT, 'albedo-10ppd.jpg'), 'rb').read() != jpg:
            bad.append('albedo jpeg bytes')
        if json.dumps({k: old[k] for k in ('cog_check', 'features', 'shading')}, sort_keys=True) != \
           json.dumps({k: meta[k] for k in ('cog_check', 'features', 'shading')}, sort_keys=True):
            bad.append('measurements')
        print('check:', 'OK' if not bad else 'DRIFT ' + ', '.join(bad))
        sys.exit(1 if bad else 0)
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'dem-8ppd.bin.gz'), 'wb').write(dem_bytes)
    open(os.path.join(OUT, 'albedo-10ppd.jpg'), 'wb').write(jpg)
    json.dump(meta, open(mpath, 'w'), indent=2)
    print(json.dumps({k: meta[k] for k in ('cog_check', 'features', 'shading')}, indent=2))
    print('dem', len(dem_bytes), 'B; albedo', len(jpg), 'B')


if __name__ == '__main__':
    main()
