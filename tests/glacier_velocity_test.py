"""
tests/glacier_velocity_test.py — scripts/build-glacier-velocity.py, offline
═══════════════════════════════════════════════════════════════════════════
The velocity bake reads ITS_LIVE (S3) and GLO-30 (S3) and ran with no gate of its own: tests/glacier-
engine.mjs checks what it COMMITTED, not that the code produces it. This runs the baker's own
functions with no network:

  1. the pieces — granule names → dates / scene keys, month prefixes, the pair cap, int16 encoding,
     the NaN-aware smoothing and bilinear sampler, the RK2 streamline on a rotating field;
  2. sample_pair on a REAL ITS_LIVE pair crop (tests/fixtures/glaciers/its-live-pair-crop.*) ≡ the
     values the fixture pins (the same numbers the live JS reader is held to in glacier-engine.mjs),
     with wrong-projection and outside-the-granule controls;
  3. bake() END TO END on a synthetic glacier: ITS_LIVE (catalogue, composite Zarr, pair listing and
     sampling) is stubbed in memory, the projection is a local equirectangular one, and the SURFACE
     goes through the real GLO-30 TileSet on synthetic PixelIsPoint tiles. It checks the flowline
     (seeded at the fastest grounded ice, traced along the flow, edge to edge, resampled evenly), the
     climatology / annual / field / surface it samples, the pairs it keeps and REJECTS, that the
     JS engine decodes what it writes, and the incremental refresh (an unchanged line reuses every
     pair; a line moved by 0.1 m re-reads them all);
  4. the rules that each fixed a real glacier, each with a NEGATIVE CONTROL: a below-detection glacier
     is traced down the SURFACE (reverse the DEM and the line reverses); a seed is never in a calving
     lagoon (SEED_MIN_Z off ⇒ it is); a NAMED seed picks the trunk.

Usage: python3 tests/glacier_velocity_test.py    (numpy, numcodecs, h5py, tifffile, imagecodecs; node for §3's JS join)
"""
import base64, datetime as dt, importlib.util, io, json, math, os, shutil, subprocess, sys, tempfile
import numpy as np
import h5py
import tifffile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
spec = importlib.util.spec_from_file_location('glacier_velocity', os.path.join(ROOT, 'scripts', 'build-glacier-velocity.py'))
V = importlib.util.module_from_spec(spec); spec.loader.exec_module(V)

FAILS = 0
def ok(cond, msg):
    global FAILS
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond: FAILS += 1
def section(t): print('\n' + t)

# ═══════════════════════════════════════════════════════════════════════════════════════════
section('1. the pieces')
L8 = 'LC08_L1TP_067017_20230809_20230812_02_T1_X_LC09_L1TP_067017_20230817_20230818_02_T1_G0120V02_P045.nc'
S2 = 'S2B_MSIL1C_20261027T211559_N0513_R143_T06VWN_20261027T230415_X_S2B_MSIL1C_20261106T211659_N0513_R143_T06VWN_20261106T212521_G0120V02_P081.nc'
S1 = 'S1A_IW_SLC__1SDV_20261001T155422_20261001T155449_061234_07A1B2_1F3E_X_S1A_IW_SLC__1SDV_20261013T155422_20261013T155449_061409_07A7C9_9B2D_G0120V02_P062.nc'
ok(V.pair_dates(L8) == (dt.date(2023, 8, 9), dt.date(2023, 8, 17), 45), 'Landsat granule: dates from field 4, valid-pixel % from P###')
ok(V.pair_dates(S2) == (dt.date(2026, 10, 27), dt.date(2026, 11, 6), 81), 'Sentinel-2 granule (the real Columbia pair): dates from the first T stamp')
ok(V.pair_dates(S1) == (dt.date(2026, 10, 1), dt.date(2026, 10, 13), 62), 'Sentinel-1 granule')
ok(V.pair_dates('something_else.nc') is None and V.pair_dates(L8.replace('G0120V02', 'G0240V02')) is None, 'a name not in the v02 120 m pattern is not a pair')
ok(V.scene_key(L8) == 'L067017' and V.scene_key(S2) == 'T06VWN' and V.scene_key(S1) is None, 'scene keys: Landsat path/row, S2 MGRS tile, S1 none (footprint-tested)')
ok(V.month_prefixes(dt.date(2025, 11, 20), dt.date(2026, 2, 1)) == ['202511', '202512', '202601', '202602'], 'month prefixes across a year boundary')
rt = V.unb64(V.b64([1.4, -2.6, np.nan, 40000, -40000]))
ok(rt[0] == 1 and rt[1] == -3 and np.isnan(rt[2]) and rt[3] == 32767 and rt[4] == -32767, 'int16 encode/decode (NaN ↔ −32768, clamp ±32767) — the JS engine\'s convention')
# the pair cap: spread over weeks, newest first, more valid pixels × longer baseline preferred in a week
cut = dt.date(2026, 1, 1)
found = {}
for w in range(10):
    for k, (pct, days) in enumerate([(90, 30), (30, 30), (90, 5)]):
        d1 = cut + dt.timedelta(days=7 * w + 1); found[f'w{w}k{k}.nc'] = ('u', 'sentinel2', d1, d1 + dt.timedelta(days=days), pct)
pick = V.select_pairs(found, cut, cut + dt.timedelta(days=80), 10)
ok(len(pick) == 10 and sorted({n[1:n.index('k')] for n, _ in pick}) == [str(w) for w in range(10)], 'cap of 10 over 10 weeks: one pair per week')
ok(all(n.endswith('k0.nc') for n, _ in pick), 'within a week the 90 %, 30-day pair wins over 30 % and over a 5-day baseline')
ok([v[3] for _, v in pick] == sorted([v[3] for _, v in pick], reverse=True), 'kept newest first')
# smoothing: a constant survives gaps; a far-from-data cell stays NaN
a = np.full((30, 30), 7.0); a[10:13, 10:13] = np.nan; a[:, 25:] = np.nan
s = V.gauss_smooth(a, 1.5)
ok(np.allclose(s[np.isfinite(s)], 7.0) and np.isfinite(s[11, 11]) and np.isnan(s[5, 29]), 'gauss_smooth: normalised by the data weight (a constant stays constant across a hole), NaN far from data')
p = np.add.outer(3.0 * np.arange(6), 5.0 * np.arange(6))
ok(abs(V.bilinear(p, 2.3, 1.6) - (3 * 2.3 + 5 * 1.6)) < 1e-12 and math.isnan(V.bilinear(p, 5.2, 0)), 'bilinear exact on a plane; NaN past the last node')
p[3, 2] = np.nan
ok(abs(V.bilinear(p, 2.5, 1.5) - np.nanmean(p[2:4, 1:3])) < 1e-12, 'bilinear with a NaN corner: mean of the finite corners')
# RK2 streamline on a solid-body rotation (map y = −i): it must stay on its circle, and the sign
# chooses the sense of travel
n = 81; c = 40.0
I, J = np.mgrid[0:n, 0:n].astype(float)
X, Y = J - c, c - I
vx, vy = -Y * 10, X * 10                       # counter-clockwise in map axes
ice = np.ones((n, n), bool)
pts, _ = V.trace(vx, vy, ice, vx, vy, 40, 60, +1, 1.0, max_steps=600)
r = [math.hypot(j - c, c - i) for i, j in pts]
ok(len(pts) == 601 and max(abs(x - 20) for x in r) < 0.2, f'RK2 on a rotation: 600 half-pixel steps stay on the r = 20 px circle (max drift {max(abs(x - 20) for x in r):.3f} px)')
i1, j1 = pts[3]
ok(i1 < 40 and abs(j1 - 60) < 0.2, 'sign +1 follows the flow (counter-clockwise from the east point = north = −i)')
pts_b, _ = V.trace(vx, vy, ice, vx, vy, 40, 60, -1, 1.0, max_steps=3)
ok(pts_b[-1][0] > 40, 'sign −1 goes upstream')
ice2 = ice.copy(); ice2[:, :] = False; ice2[30:50, 55:65] = True
pts_c, _ = V.trace(vx, vy, ice2, vx, vy, 40, 60, +1, 1.0)
ok(len(pts_c) < 30 and all(ice2[int(round(i)), int(round(j))] for i, j in pts_c), 'stops at the ice edge, never steps off the mask')
pts_d, _ = V.trace(vx, vy, ice, vx, vy, 40, 60, +1, 250.0)
ok(len(pts_d) == 1, 'stops where the speed is below vstop (here 200 < 250 m/yr at r = 20 px)')

# ═══════════════════════════════════════════════════════════════════════════════════════════
section('2. sample_pair on a REAL ITS_LIVE pair (the 3×3 median, majority rule)')
FX = json.load(open(os.path.join(HERE, 'fixtures', 'glaciers', 'its-live-pair-crop.json')))
src = os.path.join(HERE, 'fixtures', 'glaciers', 'its-live-pair-crop.h5')
bio = io.BytesIO()
with h5py.File(src, 'r') as f, h5py.File(bio, 'w') as g:          # the crop + the mapping group a real granule carries
    for k in ('x', 'y', 'v', 'v_error'): g.create_dataset(k, data=f[k][:])
    g.create_group('mapping').attrs['spatial_epsg'] = 3413
GRANULE = bio.getvalue()
real_http = V.http
V.http = lambda url, rng=None, tries=4: GRANULE
(r_v, r_e), why, nb = V.sample_pair('mem://pair', FX['x'], FX['y'], 3413)
want = np.array([np.nan if v is None else v for v in FX['v']], float)
same_gaps = np.array_equal(np.isnan(r_v), np.isnan(want))
ok(why is None and nb == len(GRANULE) and same_gaps and np.nanmax(np.abs(r_v - want)) == 0,
   f'{np.isfinite(want).sum()} values identical to the pinned ones, gaps identical (the numbers the live JS reader is held to)')
ok(np.all(np.isfinite(r_e[np.isfinite(r_v)])), 'v_error sampled wherever v is')
r2, why2, _ = V.sample_pair('mem://pair', FX['x'], FX['y'], 32606)
ok(r2 is None and why2 == 'epsg 3413', 'NEGATIVE CONTROL: a granule in another projection is refused, not sampled')
r3, why3, _ = V.sample_pair('mem://pair', [x + 600e3 for x in FX['x']], FX['y'], 3413)
ok(r3 is None and why3 == 'outside', 'NEGATIVE CONTROL: points outside the granule → "outside"')
# the majority rule, where the real crop never tests it: a point with 4 of its 9 pixels valid is a gap,
# 5 of 9 is the median of those five; the −32767 fill is never a value
gx = 1000.0 + 120 * np.arange(12); gy = 5000.0 - 120 * np.arange(12)
gv = np.full((1, 12, 12), 400, np.int16); ge = np.full((1, 12, 12), 9, np.int16)
def put(ci, cj, vals):
    blk = np.array(vals, np.int16).reshape(3, 3); gv[0, ci - 1:ci + 2, cj - 1:cj + 2] = blk
put(3, 3, [-32767, 10, -32767, 20, -32767, 30, -32767, 40, -32767])          # 4 valid
put(3, 8, [-32767, 10, -32767, 20, 50, 30, -32767, 40, -32767])              # 5 valid → median 30
put(8, 3, [-32767] * 9)                                                      # none
bio2 = io.BytesIO()
with h5py.File(bio2, 'w') as g:
    g.create_dataset('x', data=gx); g.create_dataset('y', data=gy); g.create_dataset('v', data=gv); g.create_dataset('v_error', data=ge)
    g.create_group('mapping').attrs['spatial_epsg'] = 3413
V.http = lambda url, rng=None, tries=4: bio2.getvalue()
(sv, se), _, _ = V.sample_pair('mem://synthetic', [gx[3], gx[8], gx[3], gx[8]], [gy[3], gy[3], gy[8], gy[8]], 3413)
ok(np.isnan(sv[0]) and np.isnan(se[0]), '4 of 9 pixels valid → a gap (the majority rule)')
ok(sv[1] == 30 and se[1] == 9, '5 of 9 valid → the median of the five (30), fill −32767 ignored')
ok(np.isnan(sv[2]) and sv[3] == 400, 'all-fill → a gap; a clean 3×3 → its value')
V.http = real_http

# ═══════════════════════════════════════════════════════════════════════════════════════════
section('3. bake() end to end on a synthetic glacier')
LAT_C, LON_C = 46.5, 7.5
KX, KY = 111320.0 * math.cos(math.radians(LAT_C)), 111320.0
RES, NG = 120.0, 121
GX = (np.arange(NG) - 60) * RES                # composite x, west → east
GY = (60 - np.arange(NG)) * RES                # composite y, north → south (ITS_LIVE order)
GEOKEYS = json.load(open(os.path.join(HERE, 'fixtures', 'glaciers', 'glo30-N46E007-crop.json')))['tags']['GeoKeyDirectoryTag']

def fwd_tr(lon, lat): return (np.asarray(lon) - LON_C) * KX, (np.asarray(lat) - LAT_C) * KY
def inv_tr(x, y): return np.asarray(x) / KX + LON_C, np.asarray(y) / KY + LAT_C
class _T:
    def __init__(self, f): self.f = f
    def transform(self, a, b): return self.f(a, b)
V.transformer = lambda epsg: (_T(fwd_tr), _T(inv_tr))

TMP = tempfile.mkdtemp()
def dem_cache(zfun, name):
    """One synthetic GLO-30 file (N46 E007, 1/360°, PixelIsPoint) with z = zfun(x, y) at its nodes."""
    d = os.path.join(TMP, name); os.makedirs(d, exist_ok=True)
    m = 360; lon = 7 + np.arange(m) / m; lat = 47 - np.arange(m) / m
    xx, yy = fwd_tr(*np.meshgrid(lon, lat))
    extra = [(33550, 'd', 3, (1 / m, 1 / m, 0.0), True), (33922, 'd', 6, (0.0, 0.0, 0.0, 7.0, 47.0, 0.0), True),
             (34735, 'H', len(GEOKEYS), tuple(GEOKEYS), True)]
    tifffile.imwrite(os.path.join(d, V.ELEV.tile_name_ij(46, 7) + '.tif'), np.asarray(zfun(xx, yy), np.float32), extratags=extra)
    return d
DEM_DOWN_EAST = dem_cache(lambda x, y: 1500 - 0.1 * x, 'down-east')

YEARS = list(range(2014, 2026))
TIME = np.array([(dt.date(yr, 7, 1) - V.EPOCH).days for yr in YEARS], float)
ICE = (np.abs(GY)[:, None] <= 1500) & (np.abs(GX)[None, :] <= 5000)
def speed(x, y, peak=300.0, x0=0.0): return peak * np.exp(-((x - x0) / 4000) ** 2) * (0.4 + 0.6 * np.cos(np.pi * np.clip(y / 3000, -0.5, 0.5)))

class Store:                                   # the composite Zarr, in memory
    def __init__(self, arrays): self.a = arrays; self.meta = {}
    def read(self, k, sel=None): return np.array(self.a[k][tuple(sel)] if sel else self.a[k])
def make_world(peak=300.0, x0=0.0):
    v = np.where(ICE, speed(GX[None, :], GY[:, None], peak, x0), np.nan)
    comp = Store(dict(x=GX, y=GY, time=TIME, vx0=v, vy0=np.zeros_like(v), v0=v, landice=ICE.astype(np.uint8),
                      v_amp=np.where(ICE, 0.1 * v, 32767.0), v_phase=np.where(ICE, 150.0, 32767.0), dv_dt=np.where(ICE, 2.5, np.nan),
                      v=np.stack([v * (1 + 0.01 * k) for k in range(len(YEARS))])))
    return {'mem://comp': comp, 'mem://cube': Store({})}
CATALOG = dict(features=[dict(geometry=dict(coordinates=[[[7, 46], [8, 46], [8, 47], [7, 47]]]),
                              properties=dict(datacube_exist=1, granule_count=10, epsg=3413,
                                              composite_zarr_url='mem://comp', zarr_url='mem://cube'))])
TODAY = dt.date.today()
PAIRS = {}
for k in range(12):
    d2 = TODAY - dt.timedelta(days=10 + 25 * k); d1 = d2 - dt.timedelta(days=12)
    tag = 'outside' if k == 3 else 'sparse' if k == 7 else 'ok'
    PAIRS[f'S2A_{tag}_{k:02d}.nc'] = (f'mem://{tag}/{k}', 'sentinel2', d1, d2, 80)
CALLS = []
def fake_sample(url, xs, ys, epsg):
    CALLS.append(url)
    if '/outside/' in url: return None, 'outside', 100
    xs, ys = np.asarray(xs), np.asarray(ys)
    if '/sparse/' in url: return (np.full(len(xs), np.nan), np.full(len(xs), np.nan)), None, 100
    return (speed(xs, ys) * 1.05, np.full(len(xs), 5.0)), None, 1000
V.discover_scenes = lambda cube, lon, lat, hint: [dict(sensor='sentinel2', folder='32N', key='T32TMS')]
V.list_pairs = lambda scenes, lon, lat, cutoff, today, workers=12: dict(PAIRS)
V.sample_pair = fake_sample
G = dict(id='synth', name='Synthetic Glacier', region='Test', country='—', lat=LAT_C, lon=LON_C, win_km=6, seek_km=8,
         kind='land-terminating', note='synthetic')

def run(g=G, world=None, dem=DEM_DOWN_EAST, prev=None):
    stores = world or make_world()
    V.Zarr = lambda url: stores[url]
    CALLS.clear()
    return V.bake(g, CATALOG, 365, 40, 4, lambda m: None, dem, prev=prev)

index, detail = run()
fl = index['flowline']
fx, fy = np.array(fl['x']), np.array(fl['y'])
nn = fl['n']
ok(index['epsg'] == 3413 and index['composite'] == 'mem://comp', 'covering tile found by point-in-polygon; its EPSG and composite recorded')
ok(nn == 60 and all(len(fl[k]) == nn for k in ('lat', 'lon', 'x', 'y', 's_m')), f'flowline resampled to N_FLOW = {nn} points, every array length n')
ok(np.all(np.diff(fx) > 0) and np.abs(fy).max() < 30, f'runs along the flow (west → east, the downstream direction) on the centre line (|y| ≤ {np.abs(fy).max():.1f} m)')
ok(fx[0] < -4700 and fx[-1] > 4700 and 9400 < fl['length_m'] < 10100, f'edge to edge of the ice: {fx[0]:.0f} → {fx[-1]:.0f} m, {fl["length_m"] / 1000:.2f} km')
ds = np.diff(fl['s_m'])
ok(fl['s_m'][0] == 0 and fl['s_m'][-1] in (fl['length_m'], fl['length_m'] - 1, fl['length_m'] + 1) and ds.max() - ds.min() <= 1, 'evenly spaced in arc length, s_m ends at length_m')
ok(fl['traced'] == 'v' * nn and fl['velocity_traceable'], 'traced by velocity everywhere ("v")')
ok(abs(fx[fl['seed_index']]) < 300, f'seeded at the fastest ice (x = {fx[fl["seed_index"]]:.0f} m; the peak is at 0)')
lon_b, lat_b = inv_tr(fx, fy)
ok(np.allclose(lon_b, fl['lon'], atol=1e-5) and np.allclose(lat_b, fl['lat'], atol=1e-5), 'lat/lon are the projection of x/y')
v0 = V.unb64(index['climatology']['v0'])
ok(np.nanmax(np.abs(v0 - speed(fx, fy))) <= 1.5, f'climatology v0 = the composite at the points (max |Δ| {np.nanmax(np.abs(v0 - speed(fx, fy))):.2f} m/yr)')
ok(np.allclose(V.unb64(index['climatology']['phase_doy']), 150) and np.allclose(V.unb64(index['climatology']['trend']), 25), 'seasonal phase sampled; trend stored ×10')
ann = detail['annual']
ok(ann['years'] == YEARS and ann['partial_last'] and index['annual_span'] == [2014, 2025], 'annual series 2014–2025, last year flagged partial')
ok(np.nanmax(np.abs(V.unb64(ann['v'][5]) - 1.05 * speed(fx, fy))) <= 1.5, 'annual values sampled from the right year')
# the field + its surface (GLO-30 through the PixelIsPoint TileSet)
F = detail['field']
fz = V.unb64(F['z']).reshape(F['ny'], F['nx'])
zx = F['x0'] + F['dx'] * np.arange(F['nx'])
ok(F['nx'] == 101 and F['ny'] == 101 and F['dy'] < 0, 'field: the 101 × 101 window at full resolution, y descending')
ok(np.abs(fz - (1500 - 0.1 * zx)[None, :]).max() <= 0.5, f'surface z = the DEM at the field nodes (max |Δ| {np.abs(fz - (1500 - 0.1 * zx)[None, :]).max():.2f} m)')
# pairs
kept = detail['pairs']
ok(index['pairs_listed'] == 12 and index['pairs_sampled'] == 12 and len(kept) == 10 and index['pairs_count'] == 10, '12 listed, 12 sampled, 10 kept')
ok(detail['rejected'] == {'S2A_outside_03': 'outside', 'S2A_sparse_07': 'sparse'} and detail['skipped'] == {'outside': 1, 'sparse': 1},
   'the outside and sparse granules are REMEMBERED as rejected (deterministic), and counted')
ok([(q['d1'], q['d2']) for q in kept] == sorted((q['d1'], q['d2']) for q in kept), 'pairs sorted by date')
pv = V.unb64(kept[0]['v'])
ok(np.nanmax(np.abs(pv - 1.05 * speed(fx, fy))) <= 0.6 and np.allclose(V.unb64(index['climatology']['pair_err']), 5), 'each pair holds its samples AT the flowline points; pair_err = the median pair error')
# the JS engine reads what the baker writes
out = os.path.join(TMP, 'out'); os.makedirs(out)
json.dump(dict(format='glacier-watch-v1', source='test', nodata=V.NODATA, glaciers=[index]), open(os.path.join(out, 'glaciers.json'), 'w'))
json.dump(detail, open(os.path.join(out, 'synth.json'), 'w'))
js = f"""
import * as E from {json.dumps('file://' + os.path.abspath(os.path.join(ROOT, 'js', 'glacier-engine.js')))};
import fs from 'node:fs';
const [g] = E.decodeIndex(JSON.parse(fs.readFileSync({json.dumps(os.path.join(out, 'glaciers.json'))})));
const d = E.decodeDetail(JSON.parse(fs.readFileSync({json.dumps(os.path.join(out, 'synth.json'))})));
E.attachDetail(g, d);
console.log(JSON.stringify({{ n: g.flowline.n, v0: Array.from(g.climatology.v0), years: g.annual.years, pairs: d.pairs.length,
  fieldOk: d.field.vx.length === d.field.nx * d.field.ny, z0: d.field.z[0] }}));
"""
try:
    res = json.loads(subprocess.run(['node', '--input-type=module', '-e', js], capture_output=True, text=True, check=True).stdout)
    ok(res['n'] == nn and np.allclose(res['v0'], v0) and res['years'] == YEARS and res['pairs'] == 10 and res['fieldOk'] and res['z0'] == fz[0, 0],
       'js/glacier-engine.js decodes the baked index + detail to the same numbers')
except (OSError, subprocess.CalledProcessError) as e:
    ok(False, f'node could not decode the bake: {getattr(e, "stderr", e)}')
# the incremental refresh
prev = (json.loads(json.dumps(index)), json.loads(json.dumps(detail)))
index2, detail2 = run(prev=prev)
ok(CALLS == [] and index2['pairs_reused'] == 12, 'unchanged flowline: NO granule re-read (10 kept + 2 rejected all reused)')
ok(detail2['pairs'] == kept and detail2['rejected'] == detail['rejected'] and index2['flowline'] == fl, 'the re-bake is the same archive')
moved = json.loads(json.dumps(index)); moved['flowline']['x'][17] = round(moved['flowline']['x'][17] + 0.1, 1)
index3, _ = run(prev=(moved, prev[1]))
ok(len(CALLS) == 12 and index3['pairs_reused'] == 0, 'NEGATIVE CONTROL: one point moved by 0.1 m → every granule re-read (stored samples would be at the wrong place)')

# ═══════════════════════════════════════════════════════════════════════════════════════════
section('4. the rules that each fixed a real glacier')
# below detection (South Cascade / Storglaciären): the line comes from the SURFACE
slow, _ = run(world=make_world(peak=0.6))
sl = slow['flowline']; sx = np.array(sl['x'])
ok(not sl['velocity_traceable'] and set(sl['traced']) == {'t'}, 'below V_TRACE_MIN: not velocity-traceable, every point traced on the surface ("t")')
ok(np.all(np.diff(sx) > 0) and sl['length_m'] > 8000, f'it runs DOWN the surface (west → east here), {sl["length_m"] / 1000:.1f} km')
DEM_DOWN_WEST = dem_cache(lambda x, y: 1500 + 0.1 * x, 'down-west')
slow_w, _ = run(world=make_world(peak=0.6), dem=DEM_DOWN_WEST)
ok(np.all(np.diff(slow_w['flowline']['x']) < 0), 'CONTROL: reverse the DEM and the line reverses (it is the surface that draws it)')
fast_w, _ = run(dem=DEM_DOWN_WEST)
ok(np.all(np.diff(fast_w['flowline']['x']) > 0), '…while a velocity-traced line follows the FLOW, whatever the surface says')
# a calving lagoon (Breiðamerkurjökull): the fastest pixel sits below SEED_MIN_Z
DEM_LAGOON = dem_cache(lambda x, y: np.where(x > 3500, 10.0, 1500 - 0.1 * x), 'lagoon')
lag, _ = run(world=make_world(x0=4300), dem=DEM_LAGOON)
def seed_z(ix):
    f = ix['flowline']; k = f['seed_index']
    return f['x'][k], float(V.ELEV.dem_grid(np.array([f['lat'][k]]), np.array([f['lon'][k]]), DEM_LAGOON)[0])
seed_x, z1 = seed_z(lag)
ok(z1 > V.SEED_MIN_Z and seed_x < 3800, f'fastest ice in a lagoon at 10 m (peak x = 4300): the seed stays on grounded ice (x = {seed_x:.0f} m, z = {z1:.0f} m)')
keep = V.SEED_MIN_Z; V.SEED_MIN_Z = -1e9
lag2, _ = run(world=make_world(x0=4300), dem=DEM_LAGOON)
V.SEED_MIN_Z = keep
seed_x2, z2 = seed_z(lag2)
ok(z2 < V.SEED_MIN_Z and seed_x2 > 4000, f'NEGATIVE CONTROL: SEED_MIN_Z off → seeded in the lagoon (x = {seed_x2:.0f} m, z = {z2:.0f} m)')
# a named trunk seed (Fedchenko): the nearest on-ice pixel to the stated point
lon_s, lat_s = inv_tr(-2000.0, 600.0)
named, _ = run(g=dict(G, seed=(float(lat_s), float(lon_s))))
nf = named['flowline']; k = nf['seed_index']
ok(abs(nf['x'][k] + 2000) < 200, f'a NAMED seed starts the line there (x = {nf["x"][k]:.0f} m, asked −2000)')

shutil.rmtree(TMP, ignore_errors=True)
print(f'\n{"FAIL" if FAILS else "PASS"} — {FAILS} failure(s)')
sys.exit(1 if FAILS else 0)
