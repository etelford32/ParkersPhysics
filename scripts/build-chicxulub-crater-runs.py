#!/usr/bin/env python3
"""
build-chicxulub-crater-runs.py — the published 3-D shock-physics crater, read off its own movies.

SOURCE   Collins et al. 2020, "A steeply-inclined trajectory for the Chicxulub impact",
         Nature Communications 11, 1480 (doi 10.1038/s41467-020-15269-x), CC BY 4.0:
         Supplementary Movies 1-4 (iSALE-3D, 12 km/s at 90/60/45/30 degrees: the cross-section
         through the plane of the trajectory, one frame every 5 s for 600 s) and Supplementary
         Table 1 (impactor radii, transient and final crater sizes). Read from the PMC
         open-access bucket (pmc-oa-opendata.s3.amazonaws.com), sha256-pinned.

WHAT IS READ
  1. THE GROUND, every 0.5 km along the plane, every 5 s: in each column the rock is followed UP
     from the bottom of the frame until there is 1 km of sky above it. So the ground is the
     continuous rock (walls included), and a thrown-out sheet leaning over it is not. "Sky" is
     lighter than half-way from rock to white, which is where the authors' own surface line sits.
     The frames stop at +25 km: a wall that reaches the top of the frame is stored as 25 and
     listed (`clipped`), never extended.
  2. THE ROCK IN SECTION for the 60-degree run, on a 0.25 km raster: sky, sediment, crust, mantle,
     melt, and the tracked rock that becomes the peak ring, plus how much of each cell the
     authors' deforming black grid covers (it shows how the rock moved).
  3. Where the body is at first contact, from the first frame.
  4. Table 1, parsed from the PDF and compared with the copy typed below (it must match).

The frames' scale is not assumed: it is fitted to the axis ticks and must give the printed limits.
No frame is smoothed or repaired.

OUTPUT  js/chicxulub/crater-runs-data.js       the ground, four runs (GENERATED: never hand-edit)
        data/chicxulub/crater-section.bin.gz   the 60-degree rock section
        data/chicxulub/crater-section.json     its header
Both are derived from the CC BY 4.0 material above; the credit travels in the files.

NEEDS   ffmpeg, pdftotext, numpy.  USE  python3 scripts/build-chicxulub-crater-runs.py [--check] [--src DIR]
        --src DIR keeps/uses the downloaded files.  --check rebuilds and compares byte for byte.
"""
import argparse, base64, concurrent.futures as cf, gzip, hashlib, io, json, os, re, subprocess, sys, tempfile, urllib.request
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_JS = os.path.join(ROOT, 'js/chicxulub/crater-runs-data.js')
OUT_BIN = os.path.join(ROOT, 'data/chicxulub/crater-section.bin.gz')
OUT_JSON = os.path.join(ROOT, 'data/chicxulub/crater-section.json')
BASE = 'https://pmc-oa-opendata.s3.amazonaws.com/PMC7251121.1/41467_2020_15269_MOESM%d_ESM.%s'
FILES = {
    'table.pdf': (BASE % (1, 'pdf'), '1aedb01a45745b1fb7afb2bf45f7dc74903616b70090e8320dcb342c0d0fe89b'),
    'm90.mov': (BASE % (3, 'mov'), '91b577cf9da451d3204dfaa595d8aae6b78505682f31f9369d89d2d109f4293b'),
    'm60.mov': (BASE % (4, 'mov'), '502e613a55aa26d84ebd1e5a635d01a3682f4e9f012f50b4b27e4852def71995'),
    'm45.mov': (BASE % (5, 'mov'), '579d562bc7cc378ee2115459b816fb6596844839fea4a9bd12442b0ad58350d4'),
    'm30.mov': (BASE % (6, 'mov'), '9adbc27a3aa9fdce88cc289053109b3f3bcffa85fdcacb955889430b89e92898'),
}

# Supplementary Table 1 as printed (columns 90, 60, 45, 30 degrees). The bake re-reads the PDF and fails on any difference.
ANGLES = [90, 60, 45, 30]
TABLE = {
    'radius12': [8, 8.5, 9, 10.5], 'radius20': [6, 6.5, 7, 8],
    'cross12': [130, 134, 133, 133], 'along12': [130, 138, 142, 152], 'peakRing12': [67, 67, 68, 71], 'transient12': [72, 80, 83, 91],
    'cross20': [120, 129, 137, 133], 'along20': [120, 129, 132, 145], 'peakRing20': [67, 68, 68, 68], 'transient20': [74, 81, 84, 85],
    'peakRingOffset12': [0, -5.2, -4.1, -4.2],
}
W, H, STEP_S, NF = 7200, 4050, 5, 121
XLIM, ZLIM = (-85.0, 85.0), (-45.0, 25.0)
DX = 0.5                                              # km between ground samples
QUANT = 0.05                                          # km per stored step (a tenth of the simulation's 0.5 km cell)
GROUND_T = list(range(5, 301, 5)) + [320, 340, 360, 400, 450, 500, 600]
SEC_T = list(range(0, 121, 5)) + list(range(130, 301, 10)) + [600]
CELL = 0.25                                           # km, section raster
SKY, SED, CRUST, MANTLE, MELT, RING = range(6)


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def fetch(src):
    os.makedirs(src, exist_ok=True)
    def one(item):
        name, (url, pin) = item
        p = os.path.join(src, name)
        if not os.path.exists(p):
            with urllib.request.urlopen(url, timeout=120) as r, open(p + '.part', 'wb') as f:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
            os.rename(p + '.part', p)
        got = sha(p)
        if got != pin:
            sys.exit(f'{name}: sha256 {got} is not the pinned file')
    with cf.ThreadPoolExecutor(5) as ex:
        list(ex.map(one, FILES.items()))


def check_table(src):
    txt = subprocess.run(['pdftotext', '-layout', os.path.join(src, 'table.pdf'), '-'], capture_output=True, text=True, check=True).stdout
    lines = txt.splitlines()
    def row(label, nth=0):
        hits = [l for l in lines if l.strip().startswith(label)]
        return [float(x) for x in re.findall(r'-?\d+(?:\.\d*)?', hits[nth].split(']')[-1])]
    want = {
        'radius12': row('Impactor radius (for 12'), 'radius20': row('Impactor radius (for 20'),
        'cross12': row('Apparent crossrange', 0), 'cross20': row('Apparent crossrange', 1),
        'along12': row('Apparent alongrange', 0), 'along20': row('Apparent alongrange', 1),
        'peakRing12': row('Peak ring diameter', 0), 'peakRing20': row('Peak ring diameter', 1),
        'transient12': row('Transient crater diameter', 0), 'transient20': row('Transient crater diameter', 1),
        'peakRingOffset12': row('Peak ring centre offset', 0),
    }
    for k, v in want.items():
        if [float(x) for x in TABLE[k]] != v:
            sys.exit(f'Table 1 {k}: the PDF says {v}, this script says {TABLE[k]}')


def frames(path, want):
    """Yield (index, Y, U, V) at half size: Y is the mean of each 2x2 block, so all three share a grid."""
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], stdout=subprocess.PIPE)
    n = W * H * 3 // 2
    want = set(want)
    for i in range(NF):
        buf = p.stdout.read(n)
        if len(buf) != n:
            sys.exit(f'{path}: frame {i} is short')
        if i not in want:
            continue
        a = np.frombuffer(buf, np.uint8)
        y = a[:W * H].reshape(H, W).astype(np.uint16)
        y = ((y[0::2, 0::2] + y[1::2, 0::2] + y[0::2, 1::2] + y[1::2, 1::2] + 2) // 4).astype(np.uint8)
        c = a[W * H:].reshape(2, H // 2, W // 2)
        yield i, y, c[0], c[1]
    p.stdout.close(); p.wait()


def fit_axes(y):
    """The plot box and its scale, from the frame lines and the tick marks (never from an assumed scale)."""
    dark = y < 70
    cols = np.where(dark[500:1500].mean(0) > 0.98)[0]
    x0, x1 = cols[0], cols[-1]
    rows = np.where(dark[:, x0 + 8:x1 - 8].mean(1) > 0.98)[0]
    y0, y1 = rows[0], rows[-1]
    def centres(mask):
        idx = np.where(mask)[0]
        return [g.mean() for g in np.split(idx, np.where(np.diff(idx) > 3)[0] + 1)] if len(idx) else []
    tx = centres(dark[y1 + 6, x0 - 4:x1 + 5]); tz = centres(dark[y0 - 4:y1 + 5, x0 - 7])
    if len(tx) != 9 or len(tz) != 7:
        sys.exit(f'axis ticks: found {len(tx)} and {len(tz)}, expected 9 and 7')
    ax, bx = np.polyfit(np.array(tx) + x0 - 4, np.arange(-80, 81, 20), 1)
    az, bz = np.polyfit(np.array(tz) + y0 - 4, np.arange(20, -41, -10), 1)
    for got, wantv in ((ax * x0 + bx, XLIM[0]), (ax * x1 + bx, XLIM[1]), (az * y0 + bz, ZLIM[1]), (az * y1 + bz, ZLIM[0])):
        if abs(got - wantv) > 0.15:
            sys.exit(f'axis fit gives {got:.2f} where the frame ends at {wantv}')
    return dict(x0=int(x0), x1=int(x1), y0=int(y0), y1=int(y1), ax=ax, bx=bx, az=az, bz=bz)


def grey(u, v):
    return (np.abs(u.astype(np.int16) - 128) < 14) & (np.abs(v.astype(np.int16) - 128) < 14)


def read_ground(y, u, v, B, xs):
    sky = (y >= 183) & grey(u, v)                     # video levels: white 235, crust ~126, half-way ~181
    k = B['az']                                       # km per row (negative)
    need = int(round(1.0 / -k))                       # 1 km of sky
    lo, hi = B['y0'] + 5, B['y1'] - 5
    out, clipped = [], []
    for x in xs:
        c = int(round((x - B['bx']) / B['ax']))
        c = min(max(c, B['x0'] + 6), B['x1'] - 6)
        col = sky[lo:hi, c - 2:c + 3].mean(1) > 0.5
        up = col[::-1]                                # from the bottom of the frame upward
        run = np.convolve(up.astype(np.int32), np.ones(need, np.int32), 'valid')
        hit = np.where(run == need)[0]
        if len(hit) == 0:
            out.append(ZLIM[1]); clipped.append(True); continue
        row = hi - 1 - hit[0]                         # first sky row above the rock
        out.append(k * (row + 0.5) + B['bz']); clipped.append(False)
    return np.array(out), np.array(clipped)


def read_section(y, u, v, B):
    nx, nz = int(round((XLIM[1] - XLIM[0]) / CELL)), int(round((ZLIM[1] - ZLIM[0]) / CELL))
    U, V, Y = u.astype(np.int16) - 128, v.astype(np.int16) - 128, y.astype(np.int16)
    g = (np.abs(U) < 14) & (np.abs(V) < 14)
    cls = np.full(y.shape, 255, np.uint8)
    cls[g & (Y >= 183)] = SKY
    cls[g & (Y >= 96) & (Y < 183)] = CRUST
    cls[g & (Y >= 48) & (Y < 96)] = MANTLE
    cls[(V > 60) & (U < 0)] = MELT
    cls[(V > 14) & (V <= 60) & (U < -14)] = SED
    cls[(U > 14) & (V < 6)] = RING
    ink = g & (Y < 60)
    # the edge of a black dot on grey crust passes through mantle's grey: pixels touching ink do not vote
    near = ink.copy()
    for ax_ in (0, 1):
        for s in (-1, 1, -2, 2):
            near |= np.roll(ink, s, ax_)
    vote = cls.copy(); vote[near & (cls != MELT) & (cls != SED) & (cls != RING)] = 255
    ci = ((np.arange(y.shape[1]) * B['ax'] + B['bx'] - XLIM[0]) / CELL)
    ri = ((ZLIM[1] - (np.arange(y.shape[0]) * B['az'] + B['bz'])) / CELL)
    cs, rs = slice(B['x0'] + 5, B['x1'] - 4), slice(B['y0'] + 5, B['y1'] - 4)
    ci, ri = np.clip(np.floor(ci[cs]).astype(int), 0, nx - 1), np.clip(np.floor(ri[rs]).astype(int), 0, nz - 1)
    flat = (ri[:, None] * nx + ci[None, :]).ravel()
    counts = np.zeros((6, nz * nx), np.int32)
    vv = vote[rs, cs].ravel()
    for k in range(6):
        counts[k] = np.bincount(flat[vv == k], minlength=nz * nx)
    tot = np.bincount(flat, minlength=nz * nx)
    inkc = np.bincount(flat[ink[rs, cs].ravel()], minlength=nz * nx)
    best = counts.argmax(0).astype(np.uint8); none = counts.sum(0) == 0
    out = best.reshape(nz, nx); none = none.reshape(nz, nx)
    # a cell that is all ink takes its neighbours' majority
    for _ in range(12):
        if not none.any():
            break
        votes = np.zeros((6, nz, nx), np.int32)
        for dz, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            o, m = np.roll(out, (dz, dx), (0, 1)), ~np.roll(none, (dz, dx), (0, 1))
            for k in range(6):
                votes[k] += (o == k) & m
        ok = none & (votes.sum(0) > 0)
        out = np.where(ok, votes.argmax(0).astype(np.uint8), out); none = none & ~ok
    # the clock printed in the frame's top right corner ("T = 100 s") is not rock: no rock ever reaches x > 55, z > 18 km
    zc, xc = ZLIM[1] - CELL * (np.arange(nz) + 0.5), XLIM[0] + CELL * (np.arange(nx) + 0.5)
    out[(zc[:, None] > 18) & (xc[None, :] > 55)] = SKY
    level = np.minimum(3, (4 * inkc / np.maximum(1, tot)).astype(int)).reshape(nz, nx).astype(np.uint8)
    level[out == SKY] = 0
    return out | (level << 3)


def first_contact(y, u, v, B):
    """x of the body's centre and its radius in the first frame: the grey disc standing on the sediment."""
    g = grey(u, v) & (y < 183)
    top, z0 = int((22 - B['bz']) / B['az']), int((0.6 - B['bz']) / B['az'])
    a = g[top:z0, B['x0'] + 6:int((55 - B['bx']) / B['ax'])]
    cols = np.where(a.sum(0) > 4)[0]
    xa, xb = (cols[0] + B['x0'] + 6) * B['ax'] + B['bx'], (cols[-1] + B['x0'] + 6) * B['ax'] + B['bx']
    return round((xa + xb) / 2, 2), round((xb - xa) / 2, 2)


def one_run(args):
    path, angle = args
    xs = np.arange(XLIM[0], XLIM[1] + 1e-9, DX)
    want = {t // STEP_S for t in GROUND_T} | {0} | ({t // STEP_S for t in SEC_T} if angle == 60 else set())
    B = None; ground, clip, sec, contact = {}, {}, {}, None
    for i, y, u, v in frames(path, want):
        if B is None:
            B = fit_axes(y); contact = first_contact(y, u, v, B)
        t = i * STEP_S
        if t in GROUND_T:
            ground[t], clip[t] = read_ground(y, u, v, B, xs)
        if angle == 60 and t in SEC_T:
            sec[t] = read_section(y, u, v, B)
    return angle, B, contact, ground, clip, sec


def varint(vals):
    out = bytearray()
    for v in vals:
        z = (int(v) << 1) ^ (int(v) >> 31)
        while z >= 128:
            out.append(z & 127 | 128); z >>= 7
        out.append(z)
    return bytes(out)


def build(src):
    fetch(src); check_table(src)
    with cf.ProcessPoolExecutor(4) as ex:
        runs = {r[0]: r for r in ex.map(one_run, [(os.path.join(src, f'm{a}.mov'), a) for a in ANGLES])}
    recs = []
    for k, a in enumerate(ANGLES):
        _, B, contact, ground, clip, _ = runs[a]
        if abs(contact[1] - TABLE['radius12'][k]) > 0.6:
            sys.exit(f'{a} deg: the body in frame 0 measures {contact[1]} km in radius, Table 1 says {TABLE["radius12"][k]}')
        rows = np.array([np.round(ground[t] / QUANT).astype(int) for t in GROUND_T])
        body = varint(np.diff(np.concatenate([np.zeros((len(rows), 1), int), rows], 1), axis=1).ravel())
        clipped = {t: [round(float(XLIM[0] + DX * j), 1) for j in (np.where(clip[t])[0][[0, -1]] if clip[t].any() else [])] for t in GROUND_T if clip[t].any()}
        recs.append(dict(angleDeg=a, speedKms=12, diameterKm=2 * TABLE['radius12'][k], transientKm=TABLE['transient12'][k],
                         crossKm=TABLE['cross12'][k], alongKm=TABLE['along12'][k], peakRingKm=TABLE['peakRing12'][k], peakRingOffsetKm=TABLE['peakRingOffset12'][k],
                         contactXKm=contact[0], clippedS=clipped, ground=base64.b64encode(body).decode()))
    table20 = [dict(angleDeg=a, speedKms=20, diameterKm=2 * TABLE['radius20'][k], transientKm=TABLE['transient20'][k], crossKm=TABLE['cross20'][k], alongKm=TABLE['along20'][k], peakRingKm=TABLE['peakRing20'][k]) for k, a in enumerate(ANGLES)]
    js = io.StringIO()
    js.write('''/**
 * chicxulub/crater-runs-data.js — GENERATED by scripts/build-chicxulub-crater-runs.py. Never hand-edit.
 * The ground's surface in four published 3-D shock-physics runs of this impact, read off the authors' own movies.
 * Collins et al. 2020, "A steeply-inclined trajectory for the Chicxulub impact", Nature Communications 11, 1480,
 * doi 10.1038/s41467-020-15269-x, CC BY 4.0 (Supplementary Movies 1-4, Supplementary Table 1). Changes: the free
 * surface was sampled every 0.5 km along the plane of the trajectory and rounded to 0.05 km.
 * x runs along the trajectory plane, km from the final crater's centre: NEGATIVE = downrange (where the body was
 * heading), positive = uprange (where it came from). Heights are km above the old ground. The frames stop at +25 km:
 * `clippedS` lists, per frame, the span of x where rock reaches the top of the frame and the true height is unknown.
 * Decoded only by js/chicxulub/crater-runs.js.
 */
''')
    js.write('export const CRATER_RUNS = ' + json.dumps(dict(
        doi='10.1038/s41467-020-15269-x', licence='CC BY 4.0', x0Km=XLIM[0], dxKm=DX, nx=int(round((XLIM[1] - XLIM[0]) / DX)) + 1,
        quantKm=QUANT, topKm=ZLIM[1], timesS=GROUND_T, cellKm=0.5, crustKm=33, sedimentKm=3, runs=recs, table20=table20), separators=(',', ':'), ensure_ascii=False) + ';\n')
    sec = runs[60][5]; stack = np.stack([sec[t] for t in SEC_T])
    raw = stack.astype(np.uint8).tobytes()
    b = io.BytesIO()
    with gzip.GzipFile(fileobj=b, mode='wb', compresslevel=9, mtime=0) as f:
        f.write(raw)
    head = json.dumps(dict(
        source='Collins et al. 2020, Nature Communications 11, 1480, doi 10.1038/s41467-020-15269-x, Supplementary Movie 2 (60 degrees, 12 km/s, 17 km body), CC BY 4.0. Changes: classified by colour onto a 0.25 km raster.',
        generatedBy='scripts/build-chicxulub-crater-runs.py', angleDeg=60, transientKm=80, x0Km=XLIM[0], topKm=ZLIM[1], cellKm=CELL,
        nx=int(stack.shape[2]), nz=int(stack.shape[1]), timesS=SEC_T, classes=['sky', 'sediment', 'crust', 'mantle', 'melt', 'peak-ring rock'],
        byte='low 3 bits: class; next 2 bits: how much of the cell the tracer grid covers (0-3)', order='frame, row from the top down, column from downrange to uprange',
        sha256=hashlib.sha256(raw).hexdigest()), indent=1) + '\n'
    return js.getvalue().encode(), b.getvalue(), head.encode()


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--check', action='store_true'); ap.add_argument('--src')
    a = ap.parse_args()
    tmp = None if a.src else tempfile.TemporaryDirectory()
    js, binz, head = build(a.src or tmp.name)
    bad = 0
    for path, data in ((OUT_JS, js), (OUT_BIN, binz), (OUT_JSON, head)):
        if a.check:
            same = os.path.exists(path) and open(path, 'rb').read() == data
            if not same and path.endswith('.gz') and os.path.exists(path):      # zlib builds differ: the raster itself is what must match
                same = gzip.decompress(open(path, 'rb').read()) == gzip.decompress(data)
            print(('ok   ' if same else 'DIFF ') + os.path.relpath(path, ROOT)); bad += not same
        else:
            with open(path, 'wb') as f:
                f.write(data)
            print(f'wrote {os.path.relpath(path, ROOT)} ({len(data):,} bytes)')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
