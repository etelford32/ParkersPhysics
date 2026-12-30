#!/usr/bin/env python3
"""climalytix_ingest_test.py — gate for scripts/climalytix_ingest/ (P-1).

    python3 tests/climalytix_ingest_test.py            # run the gate
    python3 tests/climalytix_ingest_test.py --write    # (re)write the tile fixture

Every fixture under tests/fixtures/climalytix/gfs/ is a REAL NOAA file (GFS
2026-11-07 00z, fetched 2026-11-08 from noaa-gfs-bdp-pds): seven .idx
sidecars and one 1.00° TMP 2 m message. Never hand-edit them. The tile
fixture under tests/fixtures/climalytix/tile/ is WRITTEN by tiles.py from that
message and DECODED by tests/climalytix-point-tile.mjs — the two languages are
pinned to the same bytes. Each check that guards a silent failure carries its
negative control.
"""

import gzip
import json
import pathlib
import sys

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts' / 'climalytix_ingest'))

import grid as G      # noqa: E402
import idx as I       # noqa: E402
import tiles as T     # noqa: E402

FIX = ROOT / 'tests' / 'fixtures' / 'climalytix'
GFS = FIX / 'gfs'
TILE = FIX / 'tile'
MSG = GFS / 'gfs.20261107.t00z.1p00.f006.TMP-2m.grib2'

passed = 0


def ok(name):
    def wrap(fn):
        global passed
        fn()
        passed += 1
        print(f'  ✓ {name}')
        return fn
    return wrap


def idx_text(lead, grid='0p25'):
    return gzip.decompress((GFS / f'gfs.t00z.pgrb2.{grid}.f{lead:03d}.idx.gz').read_bytes()).decode()


print('climalytix ingest (python)')


@ok('idx: the real offsets, and a range is exactly one stored message')
def _():
    e25 = I.parse_idx(idx_text(6))
    tmp = I.find_instant(e25, 'TMP', '2 m above ground', 6)
    assert tmp['offset'] == 411290056, tmp
    assert tmp['end'] == next(e['offset'] for e in e25 if e['n'] == '582'), 'end = next message offset'
    e1 = I.parse_idx(idx_text(6, '1p00'))
    tmp1 = I.find_instant(e1, 'TMP', '2 m above ground', 6)
    assert tmp1['offset'] == 34479317, tmp1
    assert tmp1['end'] - tmp1['offset'] == MSG.stat().st_size, 'the range is exactly the stored message'
    # Negative control: reading one byte past the next offset is NOT the message.
    assert tmp1['end'] + 1 - tmp1['offset'] != MSG.stat().st_size
    assert e25[-1]['end'] is None and I.range_header(10, None) == 'bytes=10-'
    assert I.range_header(10, 20) == 'bytes=10-19'


@ok('idx: instantaneous vs bucket-average fields are told apart; f000 is the analysis')
def _():
    e = I.parse_idx(idx_text(6))
    tc = I.find_instant(e, 'TCDC', 'entire atmosphere', 6)
    assert tc['fcst'] == '6 hour fcst', tc
    first = next(x for x in e if x['var'] == 'TCDC' and x['level'] == 'entire atmosphere')
    assert first is tc, 'on THIS file the instant happens to come first…'
    later = [x for x in e if x['var'] == 'TCDC' and x['level'] == 'entire atmosphere'][1]
    assert later['fcst'] == '0-6 hour ave fcst', '…and the average is the other one'
    assert I.find_instant(I.parse_idx(idx_text(0)), 'TMP', '2 m above ground', 0)['fcst'] == 'anl'
    assert I.find_instant(I.parse_idx(idx_text(0)), 'APCP', 'surface', 0) is None


@ok('idx: precipitation de-accumulation plan across the real reset buckets')
def _():
    def plan(L):
        p = I.plan_accumulation(I.parse_idx(idx_text(L)), 'APCP', 'surface', L, 3)
        return p and (p['take'], p['minus'])
    assert plan(0) is None
    assert plan(3) == ((0, 3), None)
    assert plan(6) == ((0, 6), (0, 3))
    assert plan(9) == ((6, 9), None), 'f009 carries 6-9 AND 0-9: the latest start wins'
    assert plan(12) == ((6, 12), (6, 9))
    assert plan(237) == ((234, 237), None)
    assert plan(240) == ((234, 240), (234, 237)), 'the 0-10 day window is ignored'
    # Negative control: first APCP match at f012 is a 6-hour window, not 3.
    first = next(x for x in I.parse_idx(idx_text(12)) if x['var'] == 'APCP')
    assert I.describe(first['fcst'])[1:] == (6, 12)
    assert I.describe('0-10 day acc fcst') == ('acc', 0, 240)


@ok('idx: touching messages merge into one range request')
def _():
    e = I.parse_idx(idx_text(6))
    dpt = I.find_instant(e, 'DPT', '2 m above ground', 6)
    rh = I.find_instant(e, 'RH', '2 m above ground', 6)
    tmp = I.find_instant(e, 'TMP', '2 m above ground', 6)
    r = I.merge_ranges([rh, tmp, dpt])
    assert [(s, len(m)) for s, _, m in r] == [(tmp['offset'], 1), (dpt['offset'], 2)]
    assert r[1][1] == rh['end']


def load_message():
    import eccodes as ec
    h = ec.codes_new_from_message(MSG.read_bytes())
    return ec, h


@ok('decode: every value sits on the message’s own packing lattice')
def _():
    ec, h = load_message()
    vals = ec.codes_get_values(h)
    res = G.packing_residual(vals, reference=ec.codes_get(h, 'referenceValue'),
                             binary_scale=ec.codes_get(h, 'binaryScaleFactor'),
                             decimal_scale=ec.codes_get(h, 'decimalScaleFactor'))
    assert res < 1e-6, res
    # Negative control: a value nudged by a quarter step leaves the lattice.
    bad = G.packing_residual(vals + 0.0025, reference=ec.codes_get(h, 'referenceValue'),
                             binary_scale=ec.codes_get(h, 'binaryScaleFactor'),
                             decimal_scale=ec.codes_get(h, 'decimalScaleFactor'))
    assert bad > 0.2, bad
    assert 200 < vals.min() and vals.max() < 330, 'a real 2 m temperature field in K'


def eccodes_truth(ec, h):
    """{(lat, lon) → value} from eccodes' OWN coordinate arrays."""
    lats = np.round(ec.codes_get_array(h, 'latitudes'), 6)
    lons = np.round(ec.codes_get_array(h, 'longitudes') % 360.0, 6)
    vals = ec.codes_get_values(h)
    return {(la, lo): v for la, lo, v in zip(lats, lons, vals)}


def check_orientation(ec, h, ignore_flags=False):
    field, meta = G.orient(ec.codes_get_values(h), **G.handle_keys(h, ec), ignore_flags=ignore_flags)
    truth = eccodes_truth(ec, h)
    lat, lon = G.cell_coords(meta)
    bad = 0
    for r in range(0, meta['nj'], 7):
        for c in range(0, meta['ni'], 11):
            v = truth.get((round(lat[r], 6), round(lon[c], 6)))   # no such point = misplaced
            if v is None or abs(v - field[r, c]) > 1e-3:
                bad += 1
    return bad, field, meta


def reshaped(ec, h, *, south_first=False, west_going=False, column_major=False):
    """A clone of the real message whose STORAGE order differs but whose
    physical field (value at each lat/lon) is the same."""
    field, meta = G.orient(ec.codes_get_values(h), **G.handle_keys(h, ec))
    g = field
    if south_first:
        g = g[::-1, :]
    if west_going:
        g = g[:, ::-1]
    flat = g.T.ravel() if column_major else g.ravel()
    c = ec.codes_clone(h)
    ec.codes_set(c, 'packingType', 'grid_simple')
    lat_n, lat_s = meta['lat0'], meta['lat0'] - meta['dlat'] * (meta['nj'] - 1)
    lon_w, lon_e = meta['lon0'], meta['lon0'] + meta['dlon'] * (meta['ni'] - 1)
    ec.codes_set(c, 'jScansPositively', int(south_first))
    ec.codes_set(c, 'iScansNegatively', int(west_going))
    ec.codes_set(c, 'jPointsAreConsecutive', int(column_major))
    ec.codes_set(c, 'latitudeOfFirstGridPointInDegrees', lat_s if south_first else lat_n)
    ec.codes_set(c, 'latitudeOfLastGridPointInDegrees', lat_n if south_first else lat_s)
    ec.codes_set(c, 'longitudeOfFirstGridPointInDegrees', lon_e if west_going else lon_w)
    ec.codes_set(c, 'longitudeOfLastGridPointInDegrees', lon_w if west_going else lon_e)
    ec.codes_set_values(c, flat.astype(np.float64))
    return c, field


@ok('orientation: canonical cells match eccodes’ own coordinates under every scan mode')
def _():
    ec, h = load_message()
    bad, field0, _ = check_orientation(ec, h)
    assert bad == 0, bad
    for mode in ({'south_first': True}, {'west_going': True}, {'column_major': True},
                 {'south_first': True, 'west_going': True, 'column_major': True}):
        c, ref = reshaped(ec, h, **mode)
        bad, field, meta = check_orientation(ec, c)
        assert bad == 0, (mode, bad)
        assert meta['lat0'] == 90.0 and meta['lon0'] == 0.0, (mode, meta)
        assert np.max(np.abs(field - ref)) < 0.01, f'{mode}: same physical field, same canonical grid'
        # Negative control: ignoring the scan flags misplaces the field.
        bad_ctl, _, _ = check_orientation(ec, c, ignore_flags=True)
        assert bad_ctl > 100, (mode, 'the flag-ignoring reader must fail', bad_ctl)


@ok('tiles: quantised round trip is exact to scale/2; gaps stay gaps; clipping is counted')
def _():
    rng = np.random.default_rng(7)
    f = rng.normal(10, 15, (9, 12))
    f[3, 4] = np.nan
    q, clipped = T.quantise(f, 0.01, 0.0)
    back = T.dequantise(q, 0.01, 0.0)
    fin = np.isfinite(f)
    assert np.max(np.abs(back[fin] - f[fin])) <= 0.005 + 1e-12
    assert np.isnan(back[3, 4]) and q[3, 4] == T.NODATA and clipped == 0
    _, c2 = T.quantise(np.array([400.0, -400.0, 1.0]), 0.01, 0.0)
    assert c2 == 2, 'out-of-range values are counted, never silently wrapped'
    q0, _ = T.quantise(np.array([0.0]), 0.01, 0.0)
    assert q0[0] == 0 and q0[0] != T.NODATA, 'zero is a value, not a gap'


def tile_cube(field_c):
    """The cross-language fixture cube: 3 vars × 4 times on the real 1° grid.
    var0 = real 2 m temperature (°C) + t, var1 = row index + t/4, var2 = column
    index — so a layout error in the reader shows up as a wrong ROW or COLUMN,
    not as a plausible temperature."""
    nj, ni = field_c.shape
    rows = np.broadcast_to(np.arange(nj)[:, None], (nj, ni)).astype(float)
    cols = np.broadcast_to(np.arange(ni)[None, :], (nj, ni)).astype(float)
    spec = [('tempC', 0.01, 0.0), ('row', 0.25, 0.0), ('col', 1.0, 0.0)]
    cube = np.empty((nj, ni, 3, 4), dtype='<i2')
    deq = np.empty((nj, ni, 3, 4))
    for t in range(4):
        for k, (vid, s, o) in enumerate(spec):
            src = field_c + t if k == 0 else rows + t / 4 if k == 1 else cols
            if k == 0 and t == 3:
                src = src.copy()
                src[60, 100] = np.nan      # one planted gap
            q, _ = T.quantise(src, s, o)
            cube[:, :, k, t] = q
            deq[:, :, k, t] = T.dequantise(q, s, o)
    return spec, cube, deq


POINTS = [
    {'name': 'Boulder', 'lat': 40.015, 'lon': -105.27},
    # The grid runs 0..359°E, so its SEAM is Greenwich (359 → 0), not the
    # dateline — the dateline is mid-grid and the pair there must just agree.
    {'name': 'dateline west side', 'lat': -17.7, 'lon': 179.6},
    {'name': 'dateline east side', 'lat': -17.7, 'lon': -179.6},
    {'name': 'seam west side (Greenwich −0.4°)', 'lat': 51.48, 'lon': -0.4},
    {'name': 'seam east side (Greenwich +0.4°)', 'lat': 51.48, 'lon': 0.4},
    {'name': 'exact node', 'lat': 10.0, 'lon': 20.0},
    {'name': 'South Pole', 'lat': -90.0, 'lon': 0.0},
    {'name': 'North Pole', 'lat': 90.0, 'lon': 123.0},
    {'name': 'next to the planted gap', 'lat': 29.5, 'lon': 100.5},
]


def build_tile_fixture():
    import eccodes as ec
    _, h = load_message()
    field, meta = G.from_handle(h, ec)
    spec, cube, deq = tile_cube(field - 273.15)
    n = 20
    files = {}
    expected = []
    for p in POINTS:
        lon = p['lon'] % 360.0
        y = (meta['lat0'] - p['lat']) / meta['dlat']
        x = ((lon - meta['lon0']) % 360.0) / meta['dlon']
        r = min(max(int(np.floor(y)), 0), meta['nj'] - 2)
        c = int(np.floor(x)) % meta['ni']
        tr, tc = r // n, c // n
        files.setdefault((tr, tc), T.tile_bytes(cube, tr, tc, n))
        vals = [[T.bilinear(deq[:, :, k, t], meta, p['lat'], lon) for t in range(4)] for k in range(3)]
        expected.append(p | {'tile': [tr, tc],
                             'values': [[None if np.isnan(v) else round(v, 9) for v in row] for row in vals]})
    man = T.manifest(source='gfs-fixture', grid_id='1p00', run_iso='2026-11-07T00:00Z',
                     run_ms=1_794_009_600_000, meta=meta, n=n,
                     vars_=[{'id': vid, 'unit': '-', 'quantity': 'index', 'agg': 'mean', 'scale': s,
                             'offset': o, 'kind': 'inst', 'grib': ('-', '-')} for vid, s, o in spec],
                     times_ms=[1_794_009_600_000 + 3_600_000 * 3 * t for t in range(4)],
                     leads_h=[0, 3, 6, 9], prefix='fixture', missing=[], clipped={},
                     generator='tests/climalytix_ingest_test.py', created_iso='2026-11-08T00:00:00Z')
    node = (90 - 10) * 1 // 1, 20
    truth_k = float(eccodes_truth(ec, h)[(10.0, 20.0)]) - 273.15
    return man, files, expected, {'nodeTempC': round(truth_k, 6), 'nodeRowCol': list(node)}


@ok('tile fixture: the committed bytes are exactly what tiles.py writes today')
def _():
    man, files, expected, extra = build_tile_fixture()
    if '--write' in sys.argv:
        TILE.mkdir(parents=True, exist_ok=True)
        for old in TILE.glob('*.i16'):
            old.unlink()
        for (tr, tc), b in files.items():
            (TILE / f'r{tr:02d}-c{tc:02d}.i16').write_bytes(b)
        (TILE / 'manifest.json').write_text(json.dumps(man, indent=1, sort_keys=True) + '\n')
        (TILE / 'expected.json').write_text(json.dumps({'points': expected, **extra}, indent=1) + '\n')
        print('    (fixture written)')
    for (tr, tc), b in files.items():
        assert (TILE / f'r{tr:02d}-c{tc:02d}.i16').read_bytes() == b, f'tile r{tr}-c{tc} drifted'
    assert json.loads((TILE / 'manifest.json').read_text()) == json.loads(json.dumps(man))
    got = json.loads((TILE / 'expected.json').read_text())
    assert got['points'] == json.loads(json.dumps(expected))
    # The node value through the tiles is eccodes' value to the stated precision.
    p = next(e for e in expected if e['name'] == 'exact node')
    assert abs(p['values'][0][0] - extra['nodeTempC']) <= 0.005 + 1e-9, (p['values'][0][0], extra)
    # The two sides of the grid's seam are read from DIFFERENT tiles (the west
    # one through the wrapped halo) and still form one continuous field.
    def by(n):
        return next(e for e in expected if e['name'].startswith(n))
    w, e_ = by('seam west'), by('seam east')
    assert w['tile'] == [1, 17] and e_['tile'] == [1, 0], (w['tile'], e_['tile'])
    for k in (0, 1):
        assert abs(w['values'][k][0] - e_['values'][k][0]) < 3, (k, 'neighbours 0.8° apart')
    assert abs(by('dateline west')['values'][0][0] - by('dateline east')['values'][0][0]) < 3
    gap = next(e for e in expected if e['name'] == 'next to the planted gap')
    assert gap['values'][0][3] is None and gap['values'][0][2] is not None, 'a gap corner is a gap'


GLOBE = TILE.parent / 'globe'


@ok('globe layout: the committed files are what globe.py writes today, from the real message, and decode back exactly')
def _():
    import eccodes as ec
    import globe as GL
    _, h = load_message()
    field, meta = G.from_handle(h, ec)
    field = field - 273.15
    spec = GL.BY_SOURCE['tempC']
    files = dict(GL.files(field, spec, 'fixture', 6))
    assert sorted(files) == ['fixture/g/0p25/tempC-f006.bin.gz', 'fixture/g/0p50/tempC-f006.bin.gz']
    q, _ = T.quantise(field, spec['scale'], spec['offset'])
    for k, blob in files.items():
        want = q if '0p25' in k else q[::2, ::2]
        assert np.array_equal(GL.decode(blob, *want.shape), want), k
    # NODATA and full-range steps survive the wrapping differences.
    wild = np.array([[-32768, 32767, -32768], [5, -32768, 32767]], dtype='<i2')
    assert np.array_equal(GL.decode(GL.encode(wild), 2, 3), wild)
    deq = T.dequantise(q, spec['scale'], spec['offset'])
    pts = [p | {'tempC': round(T.bilinear(deq, meta, p['lat'], p['lon'] % 360.0), 9)} for p in POINTS]
    # (the names are the 0.25 degree run's; this fixture's grid is the message's own 1 degree)
    index = GL.manifest(meta, 'fixture', [6], [], sum(map(len, files.values())))
    if '--write' in sys.argv:
        GLOBE.mkdir(parents=True, exist_ok=True)
        for k, b in files.items():
            (GLOBE / k.split('/g/')[1].replace('/', '-')).write_bytes(b)
        (GLOBE / 'expected.json').write_text(json.dumps({'globe': index, 'points': pts}, indent=1, sort_keys=True) + '\n')
        print('    (globe fixture written)')
    for k, b in files.items():
        got = (GLOBE / k.split('/g/')[1].replace('/', '-')).read_bytes()
        assert gzip.decompress(got) == gzip.decompress(b), f'{k} drifted'
    got = json.loads((GLOBE / 'expected.json').read_text())
    assert got['points'] == json.loads(json.dumps(pts))
    assert {k: v for k, v in got['globe'].items() if k != 'bytes'} == {k: v for k, v in json.loads(json.dumps(index)).items() if k != 'bytes'}


@ok('globe layout: every message of its own is in the real forecast files')
def _():
    import globe as GL
    for lead in (3, 6):
        e = I.parse_idx(idx_text(lead))
        for v in GL.EXTRA:
            assert I.find_instant(e, *v['grib'], lead), (lead, v['id'])
    ids = [v['id'] for v in GL.GLOBE_VARS]
    assert len(set(ids)) == len(ids) == 15
    assert all(v['from'] in {x['id'] for x in T.GFS_VARS} for v in GL.GLOBE_VARS if 'from' in v)


@ok('tiles: every halo stencil — including the seam column — lives in one tile')
def _():
    nj, ni, n = 181, 360, 20
    trs, tcs = T.tile_grid(nj, ni, n)
    assert (trs, tcs) == (9, 18)
    rows, cols = T.tile_rows_cols(trs - 1, tcs - 1, nj, ni, n)
    assert rows[-1] == nj - 1 and cols[-1] == 0, 'last tile row reaches the pole; last column wraps to 0'
    for r in (0, 19, 20, nj - 2):
        for c in (0, 19, 20, ni - 1):
            rr, cc = T.tile_rows_cols(r // n, c // n, nj, ni, n)
            assert r + 1 in rr and (c + 1) % ni in cc, (r, c)
    try:
        T.tile_grid(721, 1441, 20)
        raise AssertionError('a non-dividing tile size must be refused')
    except ValueError:
        pass



@ok('§19 T4 fluxes: SHTFL is planned as a bucket MEAN on the real files, the reset and the 120 h change included')
def _():
    want = {3: ((0, 3), None), 6: ((0, 6), (0, 3)), 9: ((6, 9), None), 12: ((6, 12), (6, 9)),
            237: ((234, 237), None), 240: ((234, 240), (234, 237))}
    for lead, (take, minus) in want.items():
        e = I.parse_idx(idx_text(lead))
        p = I.plan_accumulation(e, 'SHTFL', 'surface', lead, 3, kind='ave')
        assert p and p['take'] == take and p['minus'] == minus, (lead, p)
        assert p['entry']['fcst'] == f'{take[0]}-{take[1]} hour ave fcst'
        # NEGATIVE CONTROL: planned as an amount, SHTFL has no window at all.
        assert I.plan_accumulation(e, 'SHTFL', 'surface', lead, 3, kind='acc') is None
    assert I.plan_accumulation(I.parse_idx(idx_text(0)), 'SHTFL', 'surface', 0, 3, kind='ave') is None


@ok('§19 T4 fluxes: an average is de-averaged through its integral, never by subtraction')
def _():
    m1, m2 = 120.0, 340.0                 # true 3 h means over (0,3] and (3,6]
    avg06, avg03 = (m1 + m2) / 2, m1      # what the f006 and f003 files carry
    assert I.step_value(avg06, (0, 6), avg03, (0, 3), 'ave', 3) == m2
    assert I.step_value(m1, (6, 9), None, None, 'ave', 3) == m1
    # NEGATIVE CONTROL: the amount rule on means gives (m2 - m1)/2, not m2.
    assert I.step_value(avg06, (0, 6), avg03, (0, 3), 'acc', 3) != m2
    arr = I.step_value(np.array([avg06, 0.0]), (0, 6), np.array([avg03, 0.0]), (0, 3), 'ave', 3)
    assert arr.tolist() == [m2, 0.0], 'works on arrays (the worker passes whole fields)'
    try:
        I.step_value(1.0, (0, 6), 1.0, (0, 2), 'ave', 3)
        raise AssertionError('mismatched windows must raise')
    except ValueError:
        pass


@ok('§19 T4/T5 vars: every GFS_VARS entry resolves on f003/f006 the way the worker asks; f000 lacks only the windows')
def _():
    for lead in (3, 6):
        e = I.parse_idx(idx_text(lead))
        for v in T.GFS_VARS:
            var, level = v['grib']
            found = (I.find_instant(e, var, level, lead) if v['kind'] == 'inst'
                     else I.plan_accumulation(e, var, level, lead, 3, kind=v['kind']))
            assert found, (lead, v['id'])
    e0 = I.parse_idx(idx_text(0))
    absent = [v['id'] for v in T.GFS_VARS if v['kind'] == 'inst'
              and not I.find_instant(e0, *v['grib'], 0)]
    assert absent == ['gustMs'] or absent == [], f'analysis lacks {absent}'
    wins = [v['id'] for v in T.GFS_VARS if v['kind'] != 'inst']
    assert wins == ['precipMm', 'shflxWm2'], wins
    # T5: DZDT (geometric w) is selected, never VVEL (ω, Pa/s) — they share the levels.
    e6 = I.parse_idx(idx_text(6))
    for lvl in ('850 mb', '700 mb', '500 mb'):
        assert I.find_instant(e6, 'DZDT', lvl, 6)['var'] == 'DZDT'
        assert I.find_instant(e0, 'DZDT', lvl, 0), f'DZDT {lvl} is in the analysis too'
    assert [v['grib'][0] for v in T.GFS_VARS if v['id'].startswith('wMs')] == ['DZDT'] * 3
    # T6: SURFACE-based CAPE/CIN/LFTX — the 90/180/255 mb-above-ground variants share the names.
    for name in ('CAPE', 'CIN', 'LFTX'):
        for e, L in ((e0, 0), (e6, 6)):
            hit = I.find_instant(e, name, 'surface', L)
            assert hit and hit['var'] == name and hit['level'] == 'surface', (name, L)
    assert [v['grib'] for v in T.GFS_VARS[-3:]] == [('CAPE', 'surface'), ('CIN', 'surface'), ('LFTX', 'surface')]
    ids = [v['id'] for v in T.GFS_VARS]
    assert ids[:9] == ['tempC', 'dewC', 'rhPct', 'uMs', 'vMs', 'gustMs', 'mslHpa', 'precipMm', 'cloudPct'], \
        'APPEND ONLY: the on-disk var index of existing archives must not move'
    by = {v['id']: v for v in T.GFS_VARS}
    for vid, lo, hi in (('psfcHpa', 480.0, 1085.0), ('shflxWm2', -800.0, 1500.0), ('hpblM', 0.0, 6500.0),
                        ('wMs700', -30.0, 30.0), ('capeJkg', 0.0, 9000.0), ('cinJkg', -2000.0, 0.0),
                        ('liK', -20.0, 40.0)):
        q, c = T.quantise(np.array([lo, hi]), by[vid]['scale'], by[vid]['offset'])
        assert c == 0, f'{vid} clips inside its physical range'
        back = T.dequantise(q, by[vid]['scale'], by[vid]['offset'])
        assert np.allclose(back, [lo, hi], atol=by[vid]['scale'] / 2)



@ok('§19 T4 worker end to end: real idx files f000–f012, stubbed bytes — every var lands, windows de-windowed per var')
def _():
    """Runs gfs.run_ingest itself (planning on the REAL .idx sidecars, the
    per-variable window bookkeeping, quantisation, tiling, the manifest) with
    only HTTP and the GRIB decoder stubbed: each message's bytes carry its
    own offset, and the stub decodes it to a CLOSED-FORM field. The windowed
    vars must come back as the true 3 h values — precip 6 mm per step, the
    flux 10·L W/m² — which only holds if each var keeps its OWN previous
    window (the old single-slot bookkeeping is what this guards)."""
    import os
    import tempfile
    import types
    import gfs as W
    leads = (0, 3, 6, 9, 12)
    entries = {L: I.parse_idx(idx_text(L)) for L in leads}
    NI, NJ = 8, 5
    meta = {'ni': NI, 'nj': NJ, 'lat0': 90.0, 'dlat': 45.0, 'lon0': 0.0, 'dlon': 45.0}

    def lead_of(url):
        return int(url.split('.f')[-1][:3])

    def http_get(url, rng=None, retries=4, timeout=60):
        L = lead_of(url.replace('.idx', ''))
        if rng is None:
            return idx_text(L).encode()
        s0, _, e0 = rng[len('bytes='):].partition('-')
        s0 = int(s0)
        n = (int(e0) + 1 - s0) if e0 else 4096
        blob = bytearray(n)
        for e in entries[L]:
            if s0 <= e['offset'] < s0 + n:
                o = e['offset'] - s0
                blob[o:o + 10] = e['offset'].to_bytes(8, 'little') + L.to_bytes(2, 'little')
        return bytes(blob)

    def true_value(e, L):
        var, kind = e['var'], I.describe(e['fcst'])
        if kind[0] in ('anl', 'inst'):
            if var == 'DZDT':                                 # m/s: realistic, signed, level-dependent
                return 0.01 * L - 0.05 if e['level'] == '700 mb' else 0.02
            if e['level'] == 'surface' and var in ('CAPE', 'CIN', 'LFTX'):
                return {'CAPE': 1000.0 + 100 * L, 'CIN': -5.0 * L, 'LFTX': 3.0 - 0.5 * L}[var]
            return 90000.0 + 10 * L if var in ('PRMSL', 'PRES') else 200.0 + L
        _, a, b = kind
        if var == 'APCP':
            return 2.0 * (b - a)                              # 2 mm/h
        if var == 'SHTFL':                                    # true 3 h mean over (h-3, h] is 10·h
            return float(np.mean([10.0 * h for h in range(a + 3, b + 1, 3)]))
        raise AssertionError(f'unexpected window var {var}')

    def decode(msg, ec):
        off, L = int.from_bytes(msg[:8], 'little'), int.from_bytes(msg[8:10], 'little')
        e = next(x for x in entries[L] if x['offset'] == off)
        return np.full((NJ, NI), true_value(e, L), dtype=np.float32), dict(meta)

    saved = (W.http_get, W.decode, {k: os.environ.pop(k) for k in list(os.environ) if k.startswith('R2_')})
    W.http_get, W.decode = http_get, decode
    try:
        with tempfile.TemporaryDirectory() as out:
            args = types.SimpleNamespace(run='2026110700', grid='0p25', max_lead=12, step=3, tile=4, keep=2,
                                         workers=2, upload_workers=2, max_missing_frac=0.05, out=out)
            assert W.run_ingest(args) == 0
            root = pathlib.Path(out) / W.ARCHIVE_ROOT / '0p25' / '20261107T00Z'
            man = json.loads(gzip.decompress((root / 'manifest.json.gz').read_bytes()))
            ids = [v['id'] for v in man['vars']]
            assert ids == [v['id'] for v in T.GFS_VARS]
            assert man['intervalH'] == {'precipMm': 3, 'shflxWm2': 3}, man['intervalH']
            miss = {(m['var'], m['leadH']) for m in man['missing']}
            assert miss == {('precipMm', 0), ('shflxWm2', 0), ('gustMs', 0)} or \
                miss == {('precipMm', 0), ('shflxWm2', 0)}, miss
            raw = np.frombuffer((root / 't' / 'r00-c00.i16').read_bytes(), dtype='<i2')
            nv, nt = len(ids), len(leads)
            cell = raw[:nv * nt].reshape(nv, nt)              # local row 0, col 0
            by = {v['id']: (k, v) for k, v in enumerate(T.GFS_VARS)}

            def series(vid):
                k, v = by[vid]
                return T.dequantise(cell[k], v['scale'], v['offset'])
            assert np.isnan(series('shflxWm2')[0]) and np.isnan(series('precipMm')[0])
            assert np.allclose(series('shflxWm2')[1:], [30, 60, 90, 120], atol=0.05), series('shflxWm2')
            assert np.allclose(series('precipMm')[1:], [6, 6, 6, 6], atol=0.005), series('precipMm')
            assert np.allclose(series('hpblM'), [200 + L for L in leads], atol=0.5)
            assert np.allclose(series('psfcHpa'), [900 + 0.1 * L for L in leads], atol=0.01)
            assert np.allclose(series('tempC'), [200 + L - 273.15 for L in leads], atol=0.005)
            assert np.allclose(series('wMs700'), [0.01 * L - 0.05 for L in leads], atol=0.0005), series('wMs700')
            assert man['clipped']['wMs700'] == 0 and man['clipped']['wMs850'] == 0
            assert np.allclose(series('capeJkg'), [1000 + 100 * L for L in leads], atol=0.5), series('capeJkg')
            assert np.allclose(series('cinJkg'), [-5.0 * L for L in leads], atol=0.05), series('cinJkg')
            assert np.allclose(series('liK'), [3.0 - 0.5 * L for L in leads], atol=0.005), series('liK')
            assert all(man['clipped'][k] == 0 for k in ('capeJkg', 'cinJkg', 'liK'))

            # The whole-globe files of the same run: every variable at every lead, the 3 h rain
            # de-accumulated like the tiles', and what is absent is listed, not written as zero.
            import globe as GL
            g = man['globe']
            assert g['leadsH'] == list(leads) and g['res']['0p25'] == {'ni': NI, 'nj': NJ, 'deg': 45.0}
            absent = {tuple(x) for x in g['missing']}
            assert ('precipMm', 0) in absent and all(L == 0 for _, L in absent), absent

            def whole(vid, L, res='0p25'):
                b = Path_g(root, res, vid, L)
                r = g['res'][res]
                v = next(x for x in g['vars'] if x['id'] == vid)
                return T.dequantise(GL.decode(b.read_bytes(), r['nj'], r['ni']), v['scale'], v['offset'])

            def Path_g(rt, res, vid, L):
                return rt / 'g' / res / f'{vid}-f{L:03d}.bin.gz'
            for L in leads[1:]:
                assert np.allclose(whole('precipMm', L), 6, atol=0.03) and np.allclose(whole('tempC', L), 200 + L - 273.15, atol=0.11)
                assert np.allclose(whole('u250', L), 200 + L, atol=0.26) and whole('mslHpa', L, '0p50').shape == (3, 4)
            assert not Path_g(root, '0p25', 'precipMm', 0).exists(), 'a missing field has no file'

            # ── publish guards (2026-11-16: seven green scheduled runs that
            # wrote every tile to the runner's temp dir and published nothing) ──
            import contextlib
            import io
            import store as S

            def quiet(a):
                buf, err = io.StringIO(), io.StringIO()
                with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(err):
                    code = W.run_ingest(a)
                return code, buf.getvalue(), err.getvalue()

            # 1. no R2 credentials + --require-r2 is exit 4, and it says which secrets
            args.require_r2 = True
            code, _, err = quiet(args)
            assert code == 4 and 'R2_BUCKET' in err and 'r2_not_configured' in err, (code, err)
            assert '(0 of 4 received)' in err, err
            os.environ['R2_BUCKET'] = 'b'                     # three missing: named, and the set one is not
            code, _, err = quiet(args)
            del os.environ['R2_BUCKET']
            assert code == 4 and '(1 of 4 received)' in err and 'EMPTY in this job: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (' in err, err
            args.require_r2 = False

            # A run published before the globe layout existed is published again, not skipped.
            args.skip_if_current = True
            code, out_, _ = quiet(args)
            assert code == 0 and '"status": "skipped"' in out_, out_
            old = {k: v for k, v in man.items() if k != 'globe'}
            (root / 'manifest.json.gz').write_bytes(gzip.compress(json.dumps(old).encode()))
            code, out_, _ = quiet(args)
            assert code == 0 and '"status": "published"' in out_, out_
            args.skip_if_current = False

            # 2. the run is already `latest`: skipped, and NOTHING upstream is read
            def no_network(*a, **k):
                raise AssertionError('skip-if-current must not fetch')
            W.http_get, args.skip_if_current = no_network, True
            code, out_text, _ = quiet(args)
            last = json.loads(out_text.strip().splitlines()[-1])
            assert code == 0 and last == {'status': 'skipped', 'run': '2026-11-07T00:00Z', 'store': 'local'}, last
            # negative control: a DIFFERENT run is not skipped (it reaches the network stub)
            args.run = '2026110706'
            try:
                quiet(args)
                raise SystemExit('a new run was skipped as current')
            except AssertionError as e:
                assert 'must not fetch' in str(e)
            args.run, args.skip_if_current, W.http_get = '2026110700', False, http_get

            # 3. read-back sees what a reader would: intact → no problems;
            #    a missing tile, a short tile and a pointer for another run each fail
            st = S.LocalStore(out)
            pkey = f'{W.ARCHIVE_ROOT}/0p25/latest.json.gz'
            ptr = W.read_pointer(st, pkey)
            first = root / 't' / 'r00-c00.i16'
            tkey, size = f'{W.ARCHIVE_ROOT}/0p25/20261107T00Z/t/r00-c00.i16', first.stat().st_size
            assert W.read_back(st, pkey, ptr, [tkey], size) == []
            keep_bytes = first.read_bytes()
            first.write_bytes(keep_bytes[:-2])
            assert 'expected' in W.read_back(st, pkey, ptr, [tkey], size)[0]
            first.unlink()
            assert 'missing' in W.read_back(st, pkey, ptr, [tkey], size)[0]
            first.write_bytes(keep_bytes)
            other = dict(ptr, runMs=ptr['runMs'] + 1)
            assert 'latest pointer reads' in W.read_back(st, pkey, other, [tkey], size)[0]

            # 4. a store that cannot round-trip an object fails the preflight
            #    BEFORE any download (exit 4), and leaves no probe behind
            W.preflight(st, f'{W.ARCHIVE_ROOT}/0p25/_preflight/')
            assert not (pathlib.Path(out) / W.ARCHIVE_ROOT / '0p25' / '_preflight').exists()

            class Denied(S.LocalStore):
                def put(self, *a, **k):
                    raise PermissionError('AccessDenied')
            real_open, W.http_get = S.open_store, no_network
            S.open_store = lambda d: (Denied(d), None)
            try:
                code, _, err = quiet(args)
            finally:
                S.open_store = real_open
            assert code == 4 and 'store_preflight_failed' in err and 'AccessDenied' in err, (code, err)
    finally:
        W.http_get, W.decode = saved[0], saved[1]
        os.environ.update(saved[2])


@ok('GEFS worker end to end: real GEFS idx files, stubbed bytes — mean + 5 members, 6 h buckets, no resetting window accepted')
def _():
    """gefs.run_ingest on the REAL GEFS 2026-12-06 00z .idx sidecars (geavg, gec00,
    gep01 at f006/f012 — p02..p04 reuse gep01's, which differ only in the ENS=
    field), HTTP and the decoder stubbed. Each member decodes to its own closed-form
    value, so a member written into the wrong var slot or lead fails. Negative
    control: a GFS-style RESETTING window (f012 = "0-12 hour acc") must become a
    gap with its reason — GEFS buckets are 6 h at every lead, and subtracting a
    window the worker never planned for would be a guess."""
    import os
    import tempfile
    import types
    import gefs as W
    gdir = FIX / 'gefs'
    assert len(T.GEFS_VARS) == 6 and T.GEFS_VARS[0]['id'] == 'precipMm' and T.GEFS_VARS[0]['member'] == 'avg'
    assert [v['id'] for v in T.GEFS_VARS[1:]] == ['precipMm_c00', 'precipMm_p01', 'precipMm_p02', 'precipMm_p03', 'precipMm_p04']
    assert W.file_url(__import__('datetime').datetime(2026, 12, 6), 'avg', 840).endswith(
        'gefs.20261206/00/atmos/pgrb2ap5/geavg.t00z.pgrb2a.0p50.f840')
    member_ix = {m: i for i, m in enumerate(T.GEFS_MEMBERS)}

    def idx_for(url, resetting=False):
        name = url.rsplit('/', 1)[1].replace('.idx', '')
        pre, _, rest = name.partition('.')
        src = pre if pre in ('geavg', 'gec00') else 'gep01'
        text = gzip.decompress((gdir / f'{src}.{rest}.idx.gz').read_bytes()).decode()
        if resetting and rest.endswith('f012'):
            text = text.replace('APCP:surface:6-12 hour acc', 'APCP:surface:0-12 hour acc')
        return text

    def make_get(resetting):
        def http_get(url, rng=None, retries=4, timeout=60):
            if rng is None:
                return idx_for(url, resetting).encode()
            name = url.rsplit('/', 1)[1]
            mem = name.split('.')[0][2:]
            L = int(name.split('.f')[-1])
            return (member_ix[mem].to_bytes(1, 'little') + L.to_bytes(2, 'little')).ljust(64, b'\0')
        return http_get

    NI, NJ = 8, 5
    meta = {'ni': NI, 'nj': NJ, 'lat0': 90.0, 'dlat': 45.0, 'lon0': 0.0, 'dlon': 45.0}

    def decode(msg, ec):
        k, L = msg[0], int.from_bytes(msg[1:3], 'little')
        return np.full((NJ, NI), 1.0 + 10 * k + 0.25 * L, dtype=np.float32), dict(meta)

    saved = (W.G0.http_get, W.G0.decode, {k: os.environ.pop(k) for k in list(os.environ) if k.startswith('R2_')})
    W.G0.decode = decode
    try:
        for resetting in (False, True):
            W.G0.http_get = make_get(resetting)
            with tempfile.TemporaryDirectory() as out:
                args = types.SimpleNamespace(run='2026120600', max_lead=12, tile=4, keep=2, workers=3,
                                             upload_workers=2, max_missing_frac=0.6, out=out)
                assert W.run_ingest(args) == 0
                root = pathlib.Path(out) / W.ARCHIVE_ROOT / '0p50' / '20261206T00Z'
                man = json.loads(gzip.decompress((root / 'manifest.json.gz').read_bytes()))
                assert man['leadsH'] == [6, 12] and man['source'] == 'gefs' and man['grid'] == '0p50'
                assert man['intervalH'] == {v['id']: 6 for v in T.GEFS_VARS}
                assert man['members']['precipMm'] == 'avg' and man['members']['precipMm_p04'] == 'p04'
                raw = np.frombuffer((root / 't' / 'r00-c00.i16').read_bytes(), dtype='<i2')
                cell = T.dequantise(raw[:6 * 2].reshape(6, 2), 0.01, 0.0)
                if not resetting:
                    assert man['missing'] == []
                    want = np.array([[1 + 10 * k + 0.25 * L for L in (6, 12)] for k in range(6)])
                    assert np.allclose(cell, want, atol=0.005), cell
                else:
                    assert {(m['var'], m['leadH']) for m in man['missing']} == {(v['id'], 12) for v in T.GEFS_VARS}
                    assert all(m['reason'].startswith('unexpected-window') for m in man['missing'])
                    assert np.all(np.isnan(cell[:, 1])) and np.allclose(cell[:, 0], [1 + 10 * k + 1.5 for k in range(6)])
        # a 06z run is refused: only 00z reaches 840 h
        args.run = '2026120606'
        assert W.run_ingest(args) == 3
    finally:
        W.G0.http_get, W.G0.decode = saved[0], saved[1]
        os.environ.update(saved[2])


ECFIX = FIX / 'ecmwf'


@ok('ECMWF index: exactly the 50 perturbed tp members are read — the 2025 control and every tprate line are not')
def _():
    """The REAL tp + tprate lines of two ECMWF open-data indexes (2025-01-01 24 h, which
    still carries the control; 2026-09-30 6 h, which does not). tprate is the near-miss
    name. Negative controls: a 49-member index and a duplicated member are refused."""
    import ecmwf as W
    for name, ncf in (('20250101000000-24h', 1), ('20260930000000-6h', 0)):
        text = gzip.decompress((ECFIX / f'{name}-enfo-ef.tp.index.gz').read_bytes()).decode()
        rows = [json.loads(l) for l in text.splitlines()]
        assert sum(r['param'] == 'tp' and r['type'] == 'cf' for r in rows) == ncf
        assert any(r['param'] == 'tprate' for r in rows)
        rng = W.tp_ranges(text)
        assert len(rng) == 50 and all(b >= a for a, b in rng)
        pf = {(int(r['_offset']), int(r['_offset']) + int(r['_length']) - 1)
              for r in rows if r['param'] == 'tp' and r['type'] == 'pf'}
        assert set(rng) == pf
    lines = text.splitlines()
    tp_pf = [l for l in lines if '"param": "tp"' in l and '"type": "pf"' in l]
    for bad in ('\n'.join(tp_pf[:-1]), '\n'.join(tp_pf[:-1] + [tp_pf[0]])):
        try:
            W.tp_ranges(bad)
        except ValueError:
            continue
        raise AssertionError('a short or duplicated member list was accepted')


@ok('ECMWF grid: 0.25 deg from 180E -> 0.5 deg from 0E, by subsampling, a planted cell lands on its longitude')
def _():
    """A canonical 0.25 deg field as grid.orient returns ECMWF's (lon0 180): plant a value
    at 37.5N 90.5E and at 10S 200E. After half_degree they must sit at those lat/lon on
    GEFS's 0.5 deg layout (row 0 = 90N, col 0 = 0E). Negative control: the same field
    taken as if column 0 were 0E puts the 90.5E cell at 270.5E."""
    import ecmwf as W
    meta = {'ni': 1440, 'nj': 721, 'lat0': 90.0, 'dlat': 0.25, 'lon0': 180.0, 'dlon': 0.25}
    f = np.zeros((721, 1440), np.float32)
    def put(lat, lon, v):
        f[int(round((90 - lat) / 0.25)), int(round(((lon - 180) % 360) / 0.25))] = v
    put(37.5, 90.5, 7.0); put(-10.0, 200.0, 3.0)
    out, m = W.half_degree(f, meta)
    assert out.shape == (361, 720) and m == {'ni': 720, 'nj': 361, 'lat0': 90.0, 'dlat': 0.5, 'lon0': 0.0, 'dlon': 0.5}
    assert out[int((90 - 37.5) / 0.5), int(90.5 / 0.5)] == 7.0
    assert out[int((90 + 10) / 0.5), int(200 / 0.5)] == 3.0
    assert out.sum() == 10.0, 'subsampled, never averaged'
    wrong = f[::2, ::2]
    assert wrong[int((90 - 37.5) / 0.5), int(270.5 / 0.5)] == 7.0
    try:
        W.half_degree(f[::2, ::2], {**meta, 'ni': 720, 'nj': 361, 'dlat': 0.5, 'dlon': 0.5})
    except ValueError:
        pass
    else:
        raise AssertionError('a grid that is not ECMWF 0.25 deg was accepted')


@ok('ECMWF accumulations: 6 h amounts are differences of the means, clamped at 0, and a missing step costs BOTH neighbours')
def _():
    import ecmwf as W
    z = lambda v: np.full((2, 2), v, float)
    means = {0: z(0), 6: z(0.002), 12: z(0.0019999), 24: z(0.010)}
    a = W.six_hour_amounts(means, [6, 12, 18, 24])
    assert np.allclose(a[6], 2.0) and np.all(a[12] == 0.0)
    assert a[18] is None and a[24] is None, 'no 18 h step: neither (12,18] nor (18,24] may be guessed'


@ok('ECMWF worker end to end: real index lines, stubbed bytes — the 50-member mean, 6 h buckets, gaps named')
def _():
    """ecmwf.run_ingest with HTTP and the decoder stubbed: every member m at step L
    decodes to (L/1000)*(1 + (m - 25.5)/100) m, so the 50-member mean is exactly L/1000
    and each 6 h bucket is 6 mm. Then the 12 h step's index is withheld: the 6-12 and
    12-18 buckets must both be gaps with reasons, the run still publishes (2 of 3
    missing is under the 0.7 threshold set here) and the 0-6 bucket is untouched."""
    import os
    import tempfile
    import types
    import ecmwf as W
    text = gzip.decompress((ECFIX / '20260930000000-6h-enfo-ef.tp.index.gz').read_bytes()).decode()
    pf = [json.loads(l) for l in text.splitlines() if '"param": "tp"' in l and '"type": "pf"' in l]
    by_off = {int(r['_offset']): int(r['number']) for r in pf}

    def make_get(drop):
        def http_get(url, rng=None, retries=4, timeout=60):
            L = int(__import__('re').search(r'-(\d+)h-enfo-ef', url).group(1))
            if url.endswith('.index'):
                return None if L in drop else text.replace('"step": "6"', f'"step": "{L}"').encode()
            a = int(rng.split('=')[1].split('-')[0])
            return json.dumps({'m': by_off[a], 'L': L}).encode()
        return http_get

    class FakeEc:
        def codes_new_from_message(self, raw): return json.loads(raw)
        def codes_release(self, h): pass
        def codes_get(self, h, k): return {'shortName': 'tp', 'units': 'm', 'stepRange': f"0-{h['L']}"}[k]

    def from_handle(h, ec):
        v = (h['L'] / 1000.0) * (1 + (h['m'] - 25.5) / 100.0)
        return (np.full((721, 1440), v, np.float32),
                {'ni': 1440, 'nj': 721, 'lat0': 90.0, 'dlat': 0.25, 'lon0': 180.0, 'dlon': 0.25})

    saved = (W.G0.http_get, W.Gr.from_handle, {k: os.environ.pop(k) for k in list(os.environ) if k.startswith('R2_')})
    W.Gr.from_handle = from_handle
    import sys as _s
    _s.modules['eccodes'] = FakeEc()
    try:
        for drop in (set(), {12}):
            W.G0.http_get = make_get(drop)
            with tempfile.TemporaryDirectory() as out:
                args = types.SimpleNamespace(run='2026093000', max_lead=18, tile=20, keep=2, workers=3,
                                             upload_workers=2, max_missing_frac=0.7, out=out)
                assert W.run_ingest(args) == 0
                root = pathlib.Path(out) / W.ARCHIVE_ROOT / '0p50' / '20260930T00Z'
                man = json.loads(gzip.decompress((root / 'manifest.json.gz').read_bytes()))
                assert man['source'] == 'ecmwf' and man['grid'] == '0p50' and man['leadsH'] == [6, 12, 18]
                assert (man['lon0'], man['dlon'], man['ni'], man['nj']) == (0.0, 0.5, 720, 361)
                assert man['vars'][0]['id'] == 'precipMm' and 'CC BY 4.0' in man['licence']
                raw = np.frombuffer((root / 't' / 'r00-c00.i16').read_bytes(), dtype='<i2')
                cell = T.dequantise(raw[:3], 0.01, 0.0)
                if not drop:
                    assert man['missing'] == [] and np.allclose(cell, 6.0, atol=0.005), cell
                else:
                    assert {(m['leadH'], m['reason']) for m in man['missing']} == {
                        (12, 'index-missing'), (18, 'neighbour-step-missing')}
                    assert np.isclose(cell[0], 6.0, atol=0.005) and np.isnan(cell[1]) and np.isnan(cell[2])
        args.run = '2026093012'
        assert W.run_ingest(args) == 3, 'only the 00z run is ingested'
    finally:
        W.G0.http_get, W.Gr.from_handle = saved[0], saved[1]
        _s.modules.pop('eccodes', None)
        os.environ.update(saved[2])


GWFIX = ROOT / 'tests' / 'fixtures' / 'precip' / 'gauge-weeks'


def build_gauge_weeks_fixture():
    """A synthetic GEFS cube on a coarse 15° grid, every lead 6..840 h, with planted gaps,
    run through gauge_weeks.py for a spread of REAL gauges (every 211th, plus the ones
    nearest the date line and the 6-h local-shift boundaries at 45° W and 135° W)."""
    import gauge_weeks as GW
    g = GW.load_gauges()
    lon = np.array(g['lon'])
    pick = set(range(0, len(lon), 211))
    for target in (179.9, -179.9, -45.0, -135.0, 45.0, 135.0):
        pick |= set(np.argsort(np.abs(lon - target))[:2].tolist())
    pick = sorted(pick)
    sub = {k: [g[k][i] for i in pick] for k in ('ids', 'lat', 'lon', 'wkm')} | {'samples': g['samples'], 'sha': g['sha']}
    meta = {'ni': 24, 'nj': 13, 'lat0': 90.0, 'dlat': 15.0, 'lon0': 0.0, 'dlon': 15.0}
    leads = list(range(6, 841, 6))
    jj, ii, tt = np.meshgrid(np.arange(13), np.arange(24), np.arange(len(leads)), indexing='ij')
    q = ((jj * 37 + ii * 101 + tt * 53 + jj * ii * tt) % 500).astype('<i2')     # 0 .. 4.99 mm per 6 h
    cube = q[:, :, None, :].copy()
    cube[6, 7, 0, 40] = T.NODATA              # one gap mid-month at one node
    cube[3, 20, 0, 100] = T.NODATA            # and one in week 3 or 4
    run_ms = 1_796_515_200_000                # 2026-12-06T00:00Z
    prod = GW.gauge_weeks(cube, meta, leads, run_ms, sub)
    man = T.manifest(source='gefs', grid_id='fixture15', run_iso='2026-12-06T00:00Z', run_ms=run_ms, meta=meta,
                     n=24, vars_=[{'id': 'precipMm', 'unit': 'mm', 'quantity': 'precip', 'agg': 'sum', 'scale': 0.01,
                                   'offset': 0.0, 'kind': 'acc', 'grib': ('APCP', 'surface')}],
                     times_ms=[run_ms + L * 3_600_000 for L in leads], leads_h=leads, prefix='fixture',
                     missing=[], clipped={}, generator='tests/climalytix_ingest_test.py',
                     created_iso='2026-12-09T00:00:00Z')
    man['intervalH'] = {'precipMm': 6}
    return man, T.tile_bytes(cube, 0, 0, 24), prod


@ok('gauge weeks: the committed cross-language fixture is exactly what gauge_weeks.py writes today')
def _():
    import gauge_weeks as GW
    man, tile, prod = build_gauge_weeks_fixture()
    if '--write' in sys.argv:
        GWFIX.mkdir(parents=True, exist_ok=True)
        (GWFIX / 'r00-c00.i16').write_bytes(tile)
        (GWFIX / 'manifest.json').write_text(json.dumps(man, indent=1, sort_keys=True) + '\n')
        (GWFIX / 'product.json').write_text(json.dumps(prod, sort_keys=True) + '\n')
        print('    (gauge-weeks fixture written)')
    assert (GWFIX / 'r00-c00.i16').read_bytes() == tile
    assert json.loads((GWFIX / 'manifest.json').read_text()) == json.loads(json.dumps(man))
    assert json.loads((GWFIX / 'product.json').read_text()) == json.loads(json.dumps(prod))
    assert prod['n'] >= 60 and [w['from'] for w in prod['weeks']] == ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']
    # the planted gaps make SOME weeks null (never 0), and only those
    nulls = sum(x is None for row in prod['fc'] for x in row)
    assert 0 < nulls < prod['n'], nulls
    assert all(x is None or x > 0 for row in prod['fc'] for x in row)
    # negative control: the shift rule matters — with every gauge on UTC days the totals move
    lon = np.array(prod['lon'])
    assert set(GW.local_shift_h(lon).tolist()) >= {-12, -6, 0, 6, 12}
    saved = GW.local_shift_h
    try:
        GW.local_shift_h = lambda lon: np.zeros(len(lon), dtype=int)
        _, _, utc = build_gauge_weeks_fixture()
    finally:
        GW.local_shift_h = saved
    assert utc['fc'] != prod['fc'], 'UTC days must change some totals'
    assert utc['clim'] == prod['clim']
    # the last lead a week-4 total needs is inside 840 h
    assert GW.last_lead_needed() <= 840


print(f'\n{passed} passed')
