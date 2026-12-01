#!/usr/bin/env python3
"""
build-seafloor-multibeam.py — the ship instrument's real soundings (SEA_FLOOR_EARTH_PLAN.md S4).

    python3 scripts/build-seafloor-multibeam.py --cache <dir> --raw <srtm15 dir>           # bake
    python3 scripts/build-seafloor-multibeam.py --cache <dir> --raw <srtm15 dir> --check   # byte-compare

WHAT IT READS
  NOAA NCEI's multibeam archive on the public AWS bucket noaa-dcdb-bathymetry-pds (mb/ships/<ship>/
  <cruise>/…/generated/): for each swath file MB-System's own three products —
    .fbt  the beams, MB-System format 71 (MBF_MBLDEOIH), record version 'V4'
    .fnv  the navigation, ASCII, with BOTH swath edges per ping
    .inf  the file's statistics (good/flagged beam counts, depth limits)
  plus SRTM15+ V2.7 and its source-ID grid (the files build-seafloor-srtm15.py reads).

WHICH CRUISE
  The SRTM15+ source list names the cruise behind each measured 15″ cell (`<CRUISE>.cm`, category NGDC /
  US_multi / US_multi2), and those names ARE the bucket's directory names. For each site the cruise is
  the V4-format cruise SRTM15+ credits with the most measured cells within ±0.5° of the site (survey in
  `CRUISES`, decided 2026-11-30, pinned). A site whose cruises are all in the older 'nn' record version
  — or not on the bucket — is left out and says so (`skipped`); that format is REFUSED, never guessed.

THE DECODER IS CHECKED AGAINST MB-SYSTEM, FILE BY FILE, OR THE FILE IS REFUSED
  V4 layout (big-endian; worked out from the bytes 2026-11-30, every rule below is checked per file):
    'V4' | f64 time | f64 lon | f64 lat | f64 sonar depth | f64 altitude | f32 heading, speed, roll,
    pitch, heave, beam x-width, beam l-width | i16 nbath, namp, nss, spare | f32 depth scale, distance
    scale | 4 bytes | u8 flag[nbath] | i16 bath[nbath] | i16 amp[namp] | i16 across[nbath] |
    i16 along[nbath] | 6·nss bytes of sidescan
  depth = bath·depth_scale + sonar depth; a beam is GOOD when its flag is 0, NULL when it is 1
  (counted as the .inf's 'zero beams'), FLAGGED otherwise (e.g. 129 = sonar-flagged).
  Per file: good, null and flagged beam counts must EQUAL the .inf's; the depth limits must agree with the
  .inf's to 2 depth quanta; 99 % of pings' outermost beams (non-null or good, whichever convention the .fnv used), placed with
  MB-System's own mb_coor_scale and heading rotation, must land on the .fnv's swath edges to 3 distance
  quanta (on the first file: 5 cm). One failure refuses the file and the reason is recorded.

WHAT IT WRITES (data/seafloor/)
  <id>.mb.bin.gz       struct-of-arrays, little-endian, counts in the index:
    cells (15″ cells of the site's 1′ window, row 0 north, a cell kept when a good beam fell in it):
      u32 cell index (J·nx15 + I) | u32 first ping ordinal | i16 mean depth (m, down) | u16 beams (capped)
      | i16 SRTM15+ elevation (m) | u8 flags (bit0 SRTM15+ says measured, bit1 SRTM15+ credits THIS cruise)
    pings (every `stride`-th ping): u32 ordinal | u32 seconds since the first ping | i32 lon·1e6 |
      i32 lat·1e6 | u16 heading·100 | i16 nadir depth | i16 port across, port depth, stbd across,
      stbd depth (m; the outermost GOOD beams)
    fans (FAN_COUNT pings evenly through the window): u32 ordinal, then FAN_BEAMS × (i16 across, i16
      depth), good beams decimated evenly, −32768 = none
  multibeam-index.json  cruises, pinned files (key, bytes, sha256), the per-file checks, the sites
                        left out, and the Python reference numbers the JS kernel is gated against.
"""
import argparse, concurrent.futures as cf, gzip, hashlib, json, math, os, re, struct, sys, urllib.request
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'seafloor')
BUCKET = 'https://noaa-dcdb-bathymetry-pds.s3.amazonaws.com/'
BAKED = '2026-11-30'
# site → (cruise as SRTM15+ names it, bucket prefix). Surveyed 2026-11-30 (see header); the older 'nn'
# record version (KRUS03RR, MGL0909, KM0201, DELV01RR, NBP0406, NBP0304C, KN172L16) is refused.
CRUISES = {
    'mariana':     ('COOK06MV', 'mb/ships/melville/COOK06MV/'),
    'philippine':  ('RR1107',   'mb/ships/roger_revelle/RR1107/'),
    'kuril':       ('MR00-K06', 'mb/ships/mirai/MR00-K06/'),
    'kermadec':    ('TN309',    'mb/ships/thomas_g._thompson/TN309/'),
    'izu-bonin':   ('RR1412',   'mb/ships/roger_revelle/RR1412/'),
    'puerto-rico': ('EX1502L2', 'mb/ships/okeanos_explorer/EX1502L2/'),
    'romanche':    ('KNOX15RR', 'mb/ships/roger_revelle/KNOX15RR/'),
    'hellenic':    ('AT18-14',  'mb/ships/atlantis/AT18-14/'),
    'sohm':        ('AR23-01',  'mb/ships/neil_armstrong/AR23-01/'),
    'argentine':   ('NBP1406',  'mb/ships/nathaniel_b._palmer/NBP1406/'),
    'ne-pacific':  ('HLY17TB',  'mb/ships/healy/HLY17TB/'),
    'sulu':        ('MGLN30MV', 'mb/ships/melville/MGLN30MV/'),
}
CAP_BYTES = 60_000_000   # per site: files whose .inf bounds meet the site window, nearest the deepest point first
PER15 = 240
PING_CAP = 6000
FAN_COUNT = 160
FAN_BEAMS = 96
NULL16 = -32768
# The .fnv's swath edges are the outermost beams under ONE of two conventions, depending on how the file
# was flagged (measured 2026-11-30: EX1502L2's sonar-flagged 129 beams count, TN309/AR23-01/HLY17TB's
# 65-flagged ones do not); a file passes when either convention lands ≥ EDGE_SHARE of its pings on the
# .fnv edges to 3 distance quanta — two conventions cannot both match by accident to centimetres.
EDGE_RULES = (('non-null beams', lambda fl: fl != 1), ('good beams', lambda fl: fl == 0))
EDGE_SHARE = 0.99
NULL_FLAG = 1          # MB-System's null beam (the .inf's 'zero beams'); 0 = good; anything else = flagged


def sha256b(b): return hashlib.sha256(b).hexdigest()


def fetch(cache, key):
    p = os.path.join(cache, key.replace('/', '__'))
    if not os.path.exists(p):
        for attempt in range(4):
            try:
                data = urllib.request.urlopen(BUCKET + key, timeout=120).read(); break
            except Exception:
                if attempt == 3: raise
        open(p + '.part', 'wb').write(data); os.replace(p + '.part', p)
    return open(p, 'rb').read()


def list_all(prefix):
    import urllib.parse
    keys, tok = [], None
    while True:
        u = BUCKET + '?list-type=2&prefix=' + prefix + ('&continuation-token=' + urllib.parse.quote(tok) if tok else '')
        x = urllib.request.urlopen(u, timeout=60).read().decode()
        keys += list(zip(re.findall(r'<Key>([^<]*)</Key>', x), map(int, re.findall(r'<Size>(\d+)</Size>', x))))
        m = re.search(r'<NextContinuationToken>([^<]*)', x)
        if not m: return keys
        tok = m.group(1)


# ── MB-System format 71, record version V4 ─────────────────────────────────────────────────────────
def decode_fbt(d):
    """Yields one dict per V4 record; raises on any record version it does not know."""
    p = 0
    while p < len(d):
        rid = d[p:p + 2]
        if rid == b'cc': p += 130; continue
        if rid == b'##': p += 4 + struct.unpack('>h', d[p + 2:p + 4])[0]; continue
        if rid != b'V4': raise ValueError(f'record version {rid!r} at byte {p}: only V4 is decoded')
        t, lon, lat, sd, alt = struct.unpack('>5d', d[p + 2:p + 42])
        hd = struct.unpack('>f', d[p + 42:p + 46])[0]
        nb, na, ns = struct.unpack('>3h', d[p + 70:p + 76])
        ds, xs = struct.unpack('>2f', d[p + 78:p + 86])
        q = p + 90
        fl = np.frombuffer(d, np.uint8, nb, q); q += nb
        bath = np.frombuffer(d, '>i2', nb, q).astype(np.float64); q += 2 * nb + 2 * na
        ac = np.frombuffer(d, '>i2', nb, q).astype(np.float64); q += 2 * nb
        al = np.frombuffer(d, '>i2', nb, q).astype(np.float64); q += 2 * nb + 6 * ns
        if q > len(d): raise ValueError('truncated record')
        yield dict(t=t, lon=lon, lat=lat, sd=sd, hd=hd, fl=fl, z=bath * ds + sd, x=ac * xs, y=al * xs, ds=ds, xs=xs)
        p = q


def coor_scale(lat):
    """MB-System mb_coor_scale: metres → degrees of longitude and latitude."""
    r = math.radians(lat)
    return (1 / abs(111412.84 * math.cos(r) - 93.5 * math.cos(3 * r) + 0.118 * math.cos(5 * r)),
            1 / abs(111132.92 - 559.82 * math.cos(2 * r) + 1.175 * math.cos(4 * r) + 0.0023 * math.cos(6 * r)))


def beam_lonlat(r, x, y):
    mx, my = coor_scale(r['lat'])
    hx, hy = math.sin(math.radians(r['hd'])), math.cos(math.radians(r['hd']))
    return r['lon'] + hy * mx * x + hx * mx * y, r['lat'] - hx * my * x + hy * my * y


def inf_numbers(t):
    sec = t.split('Bathymetry Data', 1)[1].split('Amplitude Data', 1)[0] if 'Amplitude Data' in t else t.split('Bathymetry Data', 1)[1]
    g = lambda n, s=t: float(re.search(n + r':\s+([-\d.]+)', s).group(1))
    return dict(good=int(g('Number of Good Beams', sec)), flagged=int(g('Number of Flagged Beams', sec)), zero=int(g('Number of Zero Beams', sec)),
                zmin=g('Minimum Depth'), zmax=g('Maximum Depth'),
                lon0=g('Minimum Longitude'), lon1=g('Maximum Longitude'), lat0=g('Minimum Latitude'), lat1=g('Maximum Latitude'),
                fmt=re.search(r'Format name:\s+(\S+)', t).group(1), desc=re.search(r'Informal Description:\s+(.*)', t).group(1).strip(),
                start=re.search(r'Start of Data:\s*\nTime:\s+(\d+) (\d+) (\d+)', t).groups())


def verify(recs, inf, fnv_text):
    """The file's own MB-System products against our decode. Returns (ok, checks)."""
    fl = np.concatenate([r['fl'] for r in recs]) if recs else np.zeros(0, np.uint8)
    good = int((fl == 0).sum()); null = int((fl == NULL_FLAG).sum()); flagged = int(len(fl) - good - null)
    zs = np.concatenate([r['z'][r['fl'] == 0] for r in recs if (r['fl'] == 0).any()]) if good else np.zeros(0)
    dq = max(r['ds'] for r in recs) if recs else 0
    xq = max(r['xs'] for r in recs) if recs else 0
    ck = dict(good=good, inf_good=inf['good'], null=null, inf_zero=inf['zero'], flagged=flagged, inf_flagged=inf['flagged'])
    if good != inf['good']: return False, ck | dict(reason='good-beam count differs from the .inf')
    if flagged != inf['flagged']: return False, ck | dict(reason='flagged-beam count differs from the .inf')
    if null != inf['zero']: return False, ck | dict(reason='null-beam count differs from the .inf')
    if good:
        ck['zmin_err'] = round(abs(zs.min() - inf['zmin']), 4); ck['zmax_err'] = round(abs(zs.max() - inf['zmax']), 4)
        if max(ck['zmin_err'], ck['zmax_err']) > 2 * dq + 0.01: return False, ck | dict(reason='depth limits differ from the .inf')
    nav = {}
    for line in fnv_text.splitlines():
        f = line.split()
        if len(f) >= 19: nav[round(float(f[6]), 3)] = f
    tol = 3 * xq + 0.01
    best = None
    for rule, pick in EDGE_RULES:
        errs = []
        for r in recs:
            f = nav.get(round(r['t'], 3))
            nn = pick(r['fl'])
            if f is None or not nn.any(): continue
            x, y = r['x'][nn], r['y'][nn]
            i, j = int(np.argmin(x)), int(np.argmax(x))
            blon, blat = beam_lonlat(r, x[[i, j]], y[[i, j]])
            mx, my = coor_scale(r['lat'])
            errs.append(max(abs(blon[0] - float(f[15])) / mx, abs(blat[0] - float(f[16])) / my,
                            abs(blon[1] - float(f[17])) / mx, abs(blat[1] - float(f[18])) / my))
        e = np.array(errs) if errs else np.array([np.inf])
        share = float((e <= tol).mean())
        if best is None or share > best[1]: best = (rule, share, len(errs), float(np.median(e)), float(e.max()))
    rule, share, n, med, worst = best
    ck.update(edge_rule=rule, edge_pings=n, edge_within=round(share, 4), edge_median_m=round(med, 4), edge_max_m=round(worst, 2))
    if n < 0.9 * len(recs): return False, ck | dict(reason='fewer than 90 % of pings found in the .fnv')
    if share < EDGE_SHARE: return False, ck | dict(reason='swath edges differ from the .fnv')
    return True, ck


def load_b15():
    import importlib.util
    spec = importlib.util.spec_from_file_location('b15', os.path.join(ROOT, 'scripts', 'build-seafloor-srtm15.py'))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


def sid_of(raw):
    out = {}
    for line in open(os.path.join(raw, 'sid_filelist_metadata.txt.V2.4'), encoding='utf-8', errors='replace'):
        f = line.split()
        if len(f) >= 4 and f[0].isdigit():
            nm = re.sub(r'(_ed)?\.cm$', '', f[1]).upper()
            out.setdefault(nm, int(f[0]))
    return out


def bake_site(site, cruise, prefix, cache, fz, fs, sid_map, pool, listing=None):
    meta = site
    north, west, step = meta['north'], meta['west'], meta['step_deg']
    nx15, ny15 = meta['nx'] * 4, meta['ny'] * 4
    dlat, dlon = meta['deepest']['lat'], meta['deepest']['lon']
    keys = listing if listing is not None else list_all(prefix)
    size = dict(keys)
    infs = sorted(k for k, _ in keys if k.endswith('.inf'))
    texts = dict(zip(infs, pool.map(lambda k: fetch(cache, k).decode('latin1'), infs)))
    cand = []
    for k in infs:
        try: n = inf_numbers(texts[k])
        except (AttributeError, IndexError): continue          # an .inf with no data (an empty swath file)
        east, south = west + meta['nx'] * step, north - meta['ny'] * step
        if n['lon1'] < west or n['lon0'] > east or n['lat1'] < south or n['lat0'] > north: continue
        fb = k[:-4] + '.fbt'
        if fb not in size: continue
        cx, cy = (n['lon0'] + n['lon1']) / 2, (n['lat0'] + n['lat1']) / 2
        cand.append((math.hypot((cx - dlon) * math.cos(math.radians(dlat)), cy - dlat), k, fb, n))
    cand.sort()
    chosen, tot = [], 0
    for dist, k, fb, n in cand:
        if tot + size[fb] > CAP_BYTES and chosen: continue
        chosen.append((k, fb, n)); tot += size[fb]
    chosen.sort(key=lambda c: c[1])
    files, recs_all = [], []
    blobs = list(pool.map(lambda c: (fetch(cache, c[1]), fetch(cache, c[1][:-4] + '.fnv')), chosen))
    for (k, fb, n), (fbt, fnv) in zip(chosen, blobs):
        entry = dict(key=fb, bytes=len(fbt), sha256=sha256b(fbt), fnv_sha256=sha256b(fnv), inf_sha256=sha256b(texts[k].encode('latin1')))
        try:
            recs = list(decode_fbt(fbt))
            ok, ck = verify(recs, n, fnv.decode('latin1'))
        except ValueError as e:
            ok, ck, recs = False, dict(reason=str(e)), []
        entry['check'] = ck; entry['accepted'] = ok
        files.append(entry)
        if ok: recs_all += [r for r in recs if r['lon'] != 0 or r['lat'] != 0]
    recs_all.sort(key=lambda r: r['t'])
    if not recs_all: return None, dict(id=meta['id'], cruise=cruise, files=files)
    first = chosen[0][2]['start'] if chosen else None
    # ── bin every good beam onto the window's 15″ cells ─────────────────────────────────────────────
    ncell = nx15 * ny15
    sumz = np.zeros(ncell); cnt = np.zeros(ncell, np.int64); firstp = np.full(ncell, np.iinfo(np.int64).max, np.int64)
    pings = []
    for o, r in enumerate(recs_all):
        g = r['fl'] == 0
        if not g.any(): pings.append(None); continue
        lon, lat = beam_lonlat(r, r['x'][g], r['y'][g])
        fi = np.floor(((lon - west) % 360) * PER15).astype(np.int64)
        fj = np.floor((north - lat) * PER15).astype(np.int64)
        inside = (fi >= 0) & (fi < nx15) & (fj >= 0) & (fj < ny15)
        c = (fj * nx15 + fi)[inside]
        np.add.at(sumz, c, r['z'][g][inside]); np.add.at(cnt, c, 1)
        np.minimum.at(firstp, c, o)
        x, z = r['x'][g], r['z'][g]
        i, j, k0 = int(np.argmin(x)), int(np.argmax(x)), int(np.argmin(np.abs(x)))
        pings.append((x[i], z[i], x[j], z[j], z[k0], bool(inside.any())))
    hit = np.nonzero(cnt)[0]
    # SRTM15+ at those cells
    r0 = int(round((90 - north) * PER15)); c0 = int(round((west + 180) * PER15)) % (360 * PER15)
    rows = np.arange(ny15); cols = (c0 + np.arange(nx15)) % (360 * PER15)
    lo, hi = cols.min(), cols.max() + 1
    srow0 = 180 * PER15 - (r0 + ny15)   # file rows are south-first
    zz = np.asarray(fz[srow0:srow0 + ny15, lo:hi])[::-1][:, cols - lo]
    ss = np.asarray(fs[srow0:srow0 + ny15, lo:hi]).astype(np.int64)[::-1][:, cols - lo]
    sid = sid_map.get(cruise.upper())
    flags = ((ss.ravel()[hit] > 0).astype(np.uint8)) | (((ss.ravel()[hit] == sid) if sid else np.zeros(len(hit), bool)).astype(np.uint8) << 1)
    mean = sumz[hit] / cnt[hit]
    cells = dict(idx=hit.astype('<u4'), first=firstp[hit].astype('<u4'), depth=np.clip(np.rint(mean), -32767, 32767).astype('<i2'),
                 count=np.minimum(cnt[hit], 65535).astype('<u2'), srtm=np.clip(np.rint(zz.ravel()[hit]), -32767, 32767).astype('<i2'), flags=flags.astype(np.uint8))
    # ── the ping track (only pings with a beam in the window), thinned ──────────────────────────────
    inw = [o for o, p in enumerate(pings) if p and p[5]]
    stride = max(1, math.ceil(len(inw) / PING_CAP))
    sel = inw[::stride]
    t0 = recs_all[inw[0]]['t'] if inw else recs_all[0]['t']
    P = dict(ord=np.array(sel, '<u4'), t=np.array([round(recs_all[o]['t'] - t0) for o in sel], '<u4'),
             lon=np.array([round(recs_all[o]['lon'] * 1e6) for o in sel], '<i4'), lat=np.array([round(recs_all[o]['lat'] * 1e6) for o in sel], '<i4'),
             hdg=np.array([round((recs_all[o]['hd'] % 360) * 100) % 36000 for o in sel], '<u2'),
             nadir=np.array([round(pings[o][4]) for o in sel], '<i2'),
             px=np.array([round(pings[o][0]) for o in sel], '<i2'), pz=np.array([round(pings[o][1]) for o in sel], '<i2'),
             sx=np.array([round(pings[o][2]) for o in sel], '<i2'), sz=np.array([round(pings[o][3]) for o in sel], '<i2'))
    # ── fans ────────────────────────────────────────────────────────────────────────────────────────
    fsel = [inw[int(round(i))] for i in np.linspace(0, len(inw) - 1, min(FAN_COUNT, len(inw)))] if inw else []
    fan_ord = np.array(fsel, '<u4'); fan = np.full((len(fsel), FAN_BEAMS, 2), NULL16, '<i2')
    for a, o in enumerate(fsel):
        r = recs_all[o]; g = np.nonzero(r['fl'] == 0)[0]
        pick = g[np.round(np.linspace(0, len(g) - 1, min(FAN_BEAMS, len(g)))).astype(int)]
        fan[a, :len(pick), 0] = np.rint(r['x'][pick]); fan[a, :len(pick), 1] = np.rint(r['z'][pick])
    raw = b''.join(cells[k].tobytes() for k in ('idx', 'first', 'depth', 'count', 'srtm', 'flags'))
    raw += b''.join(P[k].tobytes() for k in ('ord', 't', 'lon', 'lat', 'hdg', 'nadir', 'px', 'pz', 'sx', 'sz'))
    raw += fan_ord.tobytes() + np.ascontiguousarray(fan[:, :, 0]).tobytes() + np.ascontiguousarray(fan[:, :, 1]).tobytes()
    # Python reference numbers the JS kernel must reproduce from the same bytes
    srtm_depth = -cells['srtm'].astype(np.float64)
    ocean = cells['srtm'] < 0
    res = (cells['depth'].astype(np.float64) - srtm_depth)[ocean]
    ref = dict(cells=int(len(hit)), ocean_cells=int(ocean.sum()), median_residual_m=round(float(np.median(res)), 3) if len(res) else None,
               mad_m=round(float(1.4826 * np.median(np.abs(res - np.median(res)))), 3) if len(res) else None,
               srtm_measured=int((cells['flags'] & 1).sum()), srtm_credited=int(((cells['flags'] >> 1) & 1).sum()))
    ship = prefix.split('/')[2].replace('_', ' ').replace('. ', '. ').title()
    row = dict(id=meta['id'], cruise=cruise, ship=ship, prefix=prefix, srtm15_sid=sid, sonar=n['fmt'] if chosen else None,
               sonar_description=chosen[0][2]['desc'] if chosen else None, start=f"{first[2]}-{first[0]}-{first[1]}" if first else None,
               file=f"{meta['id']}.mb.bin.gz", nx15=nx15, ny15=ny15, north=north, west=west, step15_deg=round(1 / PER15, 10),
               t0=round(t0, 3), pings_total=len(recs_all), pings_in_window=len(inw), ping_stride=stride,
               n_cells=int(len(hit)), n_pings=len(sel), n_fans=len(fsel), fan_beams=FAN_BEAMS,
               beams_good=int(sum(int((r['fl'] == 0).sum()) for r in recs_all)),
               files=files, reference=ref)
    return gzip.compress(raw, compresslevel=9, mtime=0), row


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', required=True); ap.add_argument('--raw', required=True)
    ap.add_argument('--check', action='store_true'); ap.add_argument('--no-verify', action='store_true')
    ap.add_argument('--only')
    a = ap.parse_args()
    import h5py
    os.makedirs(a.cache, exist_ok=True)
    B = load_b15()
    if not a.no_verify: B.verify(a.raw)
    fz = h5py.File(os.path.join(a.raw, 'SRTM15_V2.7.nc'), 'r')['z']
    fs = h5py.File(os.path.join(a.raw, 'SID_V2.7.nc'), 'r')['z']
    sids = sid_of(a.raw)
    index = json.load(open(os.path.join(OUT, 'index.json')))
    sites = {s['id']: s for s in index['sites']}
    prev = {}
    pth = os.path.join(OUT, 'multibeam-index.json')
    if os.path.exists(pth): prev = {r['id']: r for r in json.load(open(pth))['sites']}
    outputs, rows, skipped = {}, [], []
    pool = cf.ThreadPoolExecutor(12)
    for sid_name in sorted(sites):
        if sid_name not in CRUISES:
            skipped.append(dict(id=sid_name, reason='no V4-format NCEI multibeam cruise among the ones SRTM15+ credits here')); continue
        if a.only and sid_name != a.only:
            if sid_name in prev: rows.append(prev[sid_name]); outputs[prev[sid_name]['file']] = open(os.path.join(OUT, prev[sid_name]['file']), 'rb').read()
            continue
        cruise, prefix = CRUISES[sid_name]
        listing = None
        if a.check and sid_name in prev:   # the pinned files, not today's listing
            p = prev[sid_name]; listing = [(f['key'], f['bytes']) for f in p['files']] + [(f['key'][:-4] + '.inf', 0) for f in p['files']]
        blob, row = bake_site(sites[sid_name], cruise, prefix, a.cache, fz, fs, sids, pool, listing)
        if blob is None:
            skipped.append(dict(id=sid_name, reason=f'{cruise}: no file passed the MB-System checks', files=row['files'])); continue
        if a.check and sid_name in prev:
            for f, g in zip(row['files'], prev[sid_name]['files']):
                if f['sha256'] != g['sha256']: raise SystemExit(f"{f['key']}: bytes moved since the pin")
        outputs[row['file']] = blob; rows.append(row)
        acc = sum(f['accepted'] for f in row['files'])
        print(f"{sid_name:12s} {cruise:9s} files {acc}/{len(row['files'])}  pings {row['pings_in_window']:6d}  cells {row['n_cells']:7d}  "
              f"residual {row['reference']['median_residual_m']} ± {row['reference']['mad_m']} m  credited {row['reference']['srtm_credited']}  ({len(blob) / 1024:.0f} KB)", flush=True)
    rows.sort(key=lambda r: r['id'])
    doc = dict(format='seafloor-multibeam-v1', baked=BAKED, source='NOAA NCEI multibeam archive, noaa-dcdb-bathymetry-pds (MB-System format 71 .fbt + .fnv + .inf)',
               srtm15_pins={k: v[1] for k, v in B.SOURCES.items()},
               record='MB-System format 71 (MBF_MBLDEOIH), record version V4 only; each file checked against its own .inf and .fnv',
               cap_bytes=CAP_BYTES, ping_cap=PING_CAP, fan_count=FAN_COUNT,
               layout=dict(cells=['u32 idx', 'u32 first', 'i16 depth', 'u16 count', 'i16 srtm', 'u8 flags'],
                           pings=['u32 ord', 'u32 t', 'i32 lon_e6', 'i32 lat_e6', 'u16 hdg_c', 'i16 nadir', 'i16 px', 'i16 pz', 'i16 sx', 'i16 sz'],
                           fans=['u32 ord', f'i16 across[{FAN_BEAMS}]', f'i16 depth[{FAN_BEAMS}]']),
               sites=rows, skipped=skipped)
    outputs['multibeam-index.json'] = (json.dumps(doc, indent=1) + '\n').encode()
    if a.check:
        bad = [k for k, v in outputs.items() if open(os.path.join(OUT, k), 'rb').read() != v]
        if bad: raise SystemExit('stale: ' + ', '.join(bad))
        print('ok: reproduces byte-for-byte')
    else:
        for k, v in outputs.items(): open(os.path.join(OUT, k), 'wb').write(v)
        print(f'wrote {len(rows)} sites, skipped {len(skipped)}; {sum(len(v) for v in outputs.values()) / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
