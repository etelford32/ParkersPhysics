#!/usr/bin/env python3
"""
build-ice-sheet-flow.py — the two ice sheets' surface flow, for Glacier Watch's globe.

WHAT IT BAKES. NASA ITS_LIVE v2's STATIC velocity mosaics (the 2014–2022-era mean surface
velocity; Gardner et al., doi:10.5067/JQ6337239C96) for Antarctica (RGI19A, EPSG:3031) and
Greenland (RGI05A, EPSG:3413), read from the cloud-optimised GeoTIFFs on the public bucket
its-live-data.s3.amazonaws.com — at one of each file's OWN overview levels, never resampled
here:

    Antarctica   overview 5   1432 x 1197   ~3.84 km a pixel
    Greenland    overview 4    833 x 1458   ~1.92 km a pixel

Five files per sheet: v, vx, vy (float32 m/yr, nodata -32767), landice and floatingice
(uint8 0/1). Each overview is a handful of 512 x 512 LZW tiles fetched by HTTP Range
(~15 MB in all — the full-resolution files are 5 GB each and are never downloaded).

OUTPUT (data/glaciers/icesheets/):
    <sheet>.bin.gz    three uint8 planes, rows north-to-south in the projection's y:
                        speed   0 = no measurement; else 1 + round(254 * log10(max(v,1)) / LOG_MAX)
                        dir     round(atan2(vy, vx) / 2pi * 256) mod 256   (projection frame, +y up)
                        class   0 = no ice, 1 = grounded ice, 2 = floating ice (ice shelf / tongue)
    index.json        the grids' georeference (read from each file's own GeoTIFF tags), the
                      encoding, each source file's size + ETag, and the output hashes

js/ice-sheet-flow.js is the ONE reader. HOW ITS_LIVE BUILT ITS OVERVIEWS (average / nearest)
is not stated in the files; tests/ice-sheet-flow.mjs checks the result against the tracked
glaciers' own archive instead (speed at their gauges, flow direction along their flowlines).

    python3 scripts/build-ice-sheet-flow.py            # bake
    python3 scripts/build-ice-sheet-flow.py --check    # re-read the bucket, compare byte for byte

stdlib + numpy. The LZW decoder is the Mercury baker's (imported, one copy).
"""
import argparse, gzip, hashlib, importlib.util, json, math, os, struct, sys, urllib.request
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'glaciers', 'icesheets')
BUCKET = 'https://its-live-data.s3.amazonaws.com/velocity_mosaic/v2/static/cog'
LOG_MAX = 4.3            # speed byte 255 = 10^4.3 = 19 953 m/yr (Jakobshavn's fastest ice is ~14 km/yr)
NODATA = -32767.0
SHEETS = [
    dict(id='antarctica', name='Antarctic Ice Sheet', rgi='RGI19A', level=5, epsg=3031),
    dict(id='greenland', name='Greenland Ice Sheet', rgi='RGI05A', level=4, epsg=3413),
]

_spec = importlib.util.spec_from_file_location('mercury_surface', os.path.join(HERE, 'build-mercury-surface.py'))
_m = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(_m)
lzw_decode = _m.lzw_decode


def http(url, a=None, n=None, head=False):
    req = urllib.request.Request(url, method='HEAD' if head else 'GET')
    if a is not None: req.add_header('Range', f'bytes={a}-{a + n - 1}')
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return dict(r.headers) if head else r.read()
        except Exception as e:      # noqa: BLE001 — retried, then raised
            if attempt == 3: raise
    return None


class Tiff:
    """Just enough BigTIFF: the IFD chain and its tags, by byte range."""
    T = {1: 'B', 2: 'c', 3: 'H', 4: 'I', 8: 'h', 9: 'i', 11: 'f', 12: 'd', 16: 'Q', 17: 'q'}

    def __init__(self, url):
        self.url = url
        self.buf = http(url, 0, 65536)
        assert self.buf[:2] == b'II' and struct.unpack('<H', self.buf[2:4])[0] == 43, 'expected a little-endian BigTIFF'
        off = struct.unpack('<Q', self.buf[8:16])[0]
        self.ifds = []
        while off:
            n = struct.unpack('<Q', self.get(off, 8))[0]
            ent = self.get(off + 8, n * 20 + 8)
            tags = {}
            for i in range(n):
                e = ent[i * 20:(i + 1) * 20]
                tag, typ = struct.unpack('<HH', e[:4]); cnt = struct.unpack('<Q', e[4:12])[0]
                tags[tag] = (typ, cnt, e[12:20])
            self.ifds.append(tags)
            off = struct.unpack('<Q', ent[n * 20:n * 20 + 8])[0]

    def get(self, o, n):
        return self.buf[o:o + n] if o + n <= len(self.buf) else http(self.url, o, n)

    def val(self, k, tag):
        typ, cnt, raw = self.ifds[k][tag]
        f = self.T[typ]; sz = struct.calcsize('<' + f) * cnt
        data = raw[:sz] if sz <= 8 else self.get(struct.unpack('<Q', raw)[0], sz)
        if typ == 2: return data.rstrip(b'\0').decode('latin1')
        return struct.unpack('<' + f * cnt, data)

    def read_level(self, k, dtype):
        w, h = self.val(k, 256)[0], self.val(k, 257)[0]
        tw, th = self.val(k, 322)[0], self.val(k, 323)[0]
        assert self.val(k, 259)[0] == 5, 'expected LZW'
        assert 317 not in self.ifds[k] or self.val(k, 317)[0] == 1, 'expected no predictor'
        offs, cnts = self.val(k, 324), self.val(k, 325)
        nx, ny = math.ceil(w / tw), math.ceil(h / th)
        assert len(offs) == nx * ny
        out = np.zeros((ny * th, nx * tw), dtype=dtype)
        for j in range(ny):
            for i in range(nx):
                t = j * nx + i
                if cnts[t] == 0: continue
                raw = lzw_decode(http(self.url, offs[t], cnts[t]))
                out[j * th:(j + 1) * th, i * tw:(i + 1) * tw] = np.frombuffer(raw[:tw * th * np.dtype(dtype).itemsize], dtype=dtype).reshape(th, tw)
        return out[:h, :w]


def bake_sheet(s, log):
    files, planes, geo = {}, {}, None
    for var, dtype in [('v', '<f4'), ('vx', '<f4'), ('vy', '<f4'), ('landice', 'u1'), ('floatingice', 'u1')]:
        url = f'{BUCKET}/ITS_LIVE_velocity_120m_{s["rgi"]}_0000_v02_{var}.tif'
        hd = http(url, head=True)
        t = Tiff(url)
        k = s['level']
        planes[var] = t.read_level(k, dtype)
        w0, h0 = t.val(0, 256)[0], t.val(0, 257)[0]
        sx, sy, _ = t.val(0, 33550); tp = t.val(0, 33922)
        keys = t.val(0, 34735)
        epsg = next(keys[i + 3] for i in range(4, len(keys), 4) if keys[i] == 3072)      # ProjectedCSTypeGeoKey
        raster = next((keys[i + 3] for i in range(4, len(keys), 4) if keys[i] == 1025), 1)
        assert epsg == s['epsg'], f'{var}: EPSG {epsg}'
        assert tp[0] == 0 and tp[1] == 0, 'tie point is not the top-left pixel'
        # RasterPixelIsArea (1): the tie point is the pixel's top-left CORNER; IsPoint (2): its centre
        x_left = tp[3] - (sx / 2 if raster == 2 else 0); y_top = tp[4] + (sy / 2 if raster == 2 else 0)
        h, w = planes[var].shape
        g = dict(nx=w, ny=h, x_left_m=x_left, y_top_m=y_top, dx_m=w0 * sx / w, dy_m=h0 * sy / h, full_nx=w0, full_ny=h0, full_dx_m=sx)
        assert geo is None or geo == g, f'{var}: grid differs from the others'
        geo = g
        files[var] = dict(url=url, bytes=int(hd.get('Content-Length', 0)), etag=hd.get('ETag', '').strip('"'), last_modified=hd.get('Last-Modified'))
        log(f'  {s["id"]} {var}: {w} x {h} @ {geo["dx_m"]:.1f} m')
    v, vx, vy = planes['v'], planes['vx'], planes['vy']
    ok = (v != NODATA) & (vx != NODATA) & (vy != NODATA) & np.isfinite(v) & (v >= 0)
    speed = np.zeros(v.shape, np.uint8)
    lv = np.log10(np.maximum(v[ok].astype(np.float64), 1.0)) / LOG_MAX
    speed[ok] = 1 + np.rint(254 * np.clip(lv, 0, 1)).astype(np.uint8)
    direction = np.zeros(v.shape, np.uint8)
    ang = np.arctan2(vy[ok].astype(np.float64), vx[ok].astype(np.float64)) / (2 * math.pi) * 256
    direction[ok] = (np.rint(ang).astype(np.int64) % 256).astype(np.uint8)
    cls = np.zeros(v.shape, np.uint8)
    cls[planes['landice'] > 0] = 1
    cls[planes['floatingice'] > 0] = 2
    blob = speed.tobytes() + direction.tobytes() + cls.tobytes()
    return dict(id=s['id'], name=s['name'], epsg=s['epsg'], overview_level=s['level'], grid=geo, files=files,
                measured_cells=int(ok.sum()), ice_cells=int((cls > 0).sum())), blob


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    log = lambda m: print(m, file=sys.stderr)
    os.makedirs(OUT, exist_ok=True)
    index = dict(format='ice-sheet-flow-v1',
                 source=dict(product='NASA ITS_LIVE v2 static velocity mosaics (cloud-optimised GeoTIFF overviews)', doi='10.5067/JQ6337239C96',
                             bucket=BUCKET, note='mean surface velocity; each overview level is the file\'s own, not resampled here'),
                 encoding=dict(planes=['speed', 'dir', 'class'], log_max=LOG_MAX,
                               speed='0 = no measurement; else v = 10^((b-1)/254*log_max) m/yr (b = 1 means <= 1 m/yr)',
                               dir='b/256 of a turn, counter-clockwise from the projection\'s +x, +y up',
                               cls='0 no ice, 1 grounded ice, 2 floating ice'),
                 sheets=[])
    bad = 0
    for s in SHEETS:
        meta, blob = bake_sheet(s, log)
        gz = gzip.compress(blob, 9, mtime=0)
        meta['file'] = f'{s["id"]}.bin.gz'; meta['sha256'] = hashlib.sha256(gz).hexdigest(); meta['raw_sha256'] = hashlib.sha256(blob).hexdigest(); meta['gz_bytes'] = len(gz)
        path = os.path.join(OUT, meta['file'])
        if a.check:
            have = open(path, 'rb').read() if os.path.exists(path) else b''
            same = hashlib.sha256(have).hexdigest() == meta['sha256']
            log(f'{s["id"]}: {"matches" if same else "DIFFERS from"} the committed file'); bad += not same
        else:
            open(path, 'wb').write(gz)
            log(f'{s["id"]}: {len(gz) / 1e6:.2f} MB gz · {meta["measured_cells"]} measured cells of {meta["ice_cells"]} ice cells')
        index['sheets'].append(meta)
    ipath = os.path.join(OUT, 'index.json')
    text = json.dumps(index, indent=1) + '\n'
    if a.check:
        same = os.path.exists(ipath) and open(ipath).read() == text
        log(f'index.json: {"matches" if same else "DIFFERS"}'); bad += not same
        sys.exit(1 if bad else 0)
    open(ipath, 'w').write(text)


if __name__ == '__main__':
    main()
