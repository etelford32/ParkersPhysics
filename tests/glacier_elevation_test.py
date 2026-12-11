"""
tests/glacier_elevation_test.py — where scripts/build-glacier-elevation.py samples Copernicus GLO-30
═══════════════════════════════════════════════════════════════════════════════════════════════════
GLO-30 files are RasterPixelIsPoint (GTRasterTypeGeoKey 1025 = 2): pixel (0, 0)'s CENTRE is on the
tiepoint, the square's north-west corner. Until 2026-12-11 the baker read them as PixelIsArea and
sampled half a pixel west and north of every point. This gate pins:

  1. the raster type read from the REAL file's own GeoKeyDirectoryTag (fixture: the tags + a 24 x 24
     crop of Copernicus_DSM_COG_10_N46_00_E007_00_DEM.tif, sha-pinned, never hand-edited);
  2. a point on a real pixel centre returns THAT pixel's value exactly — NEGATIVE CONTROL: the old
     −0.5 rule returns a neighbour average instead;
  3. on a plane, the sampled position is the asked position to 1 mm — NEGATIVE CONTROL: the old rule
     lands ½ pixel north (≈15.4 m) and ½ pixel west (≈10.7 m at 46.5° N);
  4. which file owns a point (a file's top row is ON its northern degree line, so an integer
     latitude belongs to the file below), and the one-pixel strips against the southern / eastern
     lines interpolate across files — including a southern neighbour with a different column count
     (GLO-30 narrows its longitude step at 50°, 60°…) and a missing (ocean) neighbour, which is NaN.

Usage: python3 tests/glacier_elevation_test.py      (numpy, tifffile, imagecodecs — no network)
"""
import importlib.util, json, math, os, sys, tempfile
import numpy as np
import tifffile

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('glacier_elevation', os.path.join(HERE, '..', 'scripts', 'build-glacier-elevation.py'))
E = importlib.util.module_from_spec(spec); spec.loader.exec_module(E)

FAILS = 0
def ok(cond, msg):
    global FAILS
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond: FAILS += 1

FIX = json.load(open(os.path.join(HERE, 'fixtures', 'glaciers', 'glo30-N46E007-crop.json')))
GEOKEYS = FIX['tags']['GeoKeyDirectoryTag']
M_PER_DEG = 6371008.8 * math.pi / 180

def write_tile(path, z, lon0, lat0, dlon, dlat, geokeys=GEOKEYS):
    extratags = [(33550, 'd', 3, (dlon, dlat, 0.0), True),
                 (33922, 'd', 6, (0.0, 0.0, 0.0, lon0, lat0, 0.0), True),
                 (34735, 'H', len(geokeys), tuple(geokeys), True),
                 (34736, 'd', 2, tuple(FIX['tags']['GeoDoubleParamsTag']), True),
                 (34737, 's', 0, FIX['tags']['GeoAsciiParamsTag'], True)]
    tifffile.imwrite(path, np.asarray(z, np.float32), extratags=extratags)

def geokeys_with_type(t):
    g = list(GEOKEYS); k = g.index(1025); g[k + 3] = t; return g

print('\n1. the raster type is read from the file')
ok(FIX['tags']['ModelTiepointTag'][3:5] == [7.0, 47.0] and FIX['shape'] == [3600, 3600], 'real N46E007: tiepoint (7, 47), 3600 x 3600 at 1/3600°')
ok(E.raster_type(GEOKEYS) == E.PIXEL_IS_POINT, 'real N46E007 GeoKeyDirectoryTag: GTRasterTypeGeoKey = 2, RasterPixelIsPoint')
ok(E.raster_type(geokeys_with_type(1)) == E.PIXEL_IS_AREA, 'a file declaring 1 reads as PixelIsArea')
no_key = [1, 1, 0, 1, 1024, 0, 1, 2]
ok(E.raster_type(no_key) == E.PIXEL_IS_AREA, 'absent key: the GeoTIFF default, PixelIsArea')

tmp = tempfile.mkdtemp()
cr = FIX['crop']; n, dl = cr['n'], FIX['tags']['ModelPixelScaleTag'][0]
z = np.array(cr['z'], np.float32)
lon0, lat0 = 7.0 + cr['col0'] * dl, 47.0 - cr['row0'] * dl          # the crop's own pixel (0, 0) centre
write_tile(os.path.join(tmp, 'crop.tif'), z, lon0, lat0, dl, dl)
T = E.Tile('crop', tmp)
ok(T.raster_type == E.PIXEL_IS_POINT and T.offset == 0.0, 'the baker reads the crop (real tags) as PixelIsPoint, offset 0')

print('\n2. a real pixel centre returns that pixel')
r, c = np.mgrid[1:n - 2, 1:n - 2]
lat, lon = lat0 - r * dl, lon0 + c * dl
got = T.sample_many(lat, lon)
err = np.nanmax(np.abs(got - z[r, c]))
ok(np.isfinite(got).all() and err < 1e-6, f'{got.size} real pixel centres reproduced exactly (max |Δ| {err:.2e} m)')
T.offset = 0.5                                                     # NEGATIVE CONTROL: the rule until 2026-12-11
old = T.sample_many(lat, lon); T.offset = 0.0
avg = (z[r - 1, c - 1] + z[r - 1, c] + z[r, c - 1] + z[r, c]) / 4
ok(np.nanmax(np.abs(old - z[r, c])) > 1.0 and np.nanmax(np.abs(old - avg)) < 1e-3,
   f'control: the old −0.5 rule returns the mean of the pixel and its N/W/NW neighbours (max {np.nanmax(np.abs(old - z[r, c])):.1f} m off the pixel)')

print('\n3. the sampled POSITION, on a plane')
LATP, LONP = np.mgrid[0:n, 0:n].astype(float)
write_tile(os.path.join(tmp, 'plane-lat.tif'), lat0 - LATP * dl, lon0, lat0, dl, dl)
write_tile(os.path.join(tmp, 'plane-lon.tif'), lon0 + LONP * dl - 7.0, lon0, lat0, dl, dl)
# float32 storage of a plane in degrees: ~4e-6° at 46, so differences are taken against the stored plane
Pa, Po = E.Tile('plane-lat', tmp), E.Tile('plane-lon', tmp)
rng = np.random.default_rng(7)
qlat = lat0 - rng.uniform(2, n - 3, 400) * dl; qlon = lon0 + rng.uniform(2, n - 3, 400) * dl
zlat = lambda q: np.float64(np.float32(q))
def displacement(offset):
    Pa.offset = Po.offset = offset
    dn = (Pa.sample_many(qlat, qlon) - qlat) * M_PER_DEG
    de = (Po.sample_many(qlat, qlon) + 7.0 - qlon) * M_PER_DEG * np.cos(np.radians(qlat))
    Pa.offset = Po.offset = 0.0
    return dn, de
# exact reference: the bilinear plane through the float32 nodes, at the asked point
ref_n = np.interp(qlat, (lat0 - np.arange(n) * dl)[::-1], np.float32(lat0 - np.arange(n) * dl)[::-1].astype(float))
dn, de = displacement(0.0)
float_n = np.abs(ref_n - qlat).max() * M_PER_DEG
ok(np.abs(dn).max() < float_n + 0.01 and np.abs(de).max() < 0.5, f'PixelIsPoint: sampled where asked (north {np.abs(dn).max():.2f} m, east {np.abs(de).max():.2f} m; float32 storage of the plane alone is {float_n:.2f} m)')
dn0, de0 = displacement(0.5)
half_n, half_e = 0.5 * dl * M_PER_DEG, 0.5 * dl * M_PER_DEG * math.cos(math.radians(46.53))
ok(abs(np.median(dn0) - half_n) < 0.5 and abs(np.median(de0) + half_e) < 0.5,
   f'control: the old rule samples {np.median(dn0):.1f} m NORTH and {-np.median(de0):.1f} m WEST (½ pixel = {half_n:.1f} m / {half_e:.1f} m at 46.5° N)')

print('\n4. which file owns a point, and the strips between files')
ok(E.tile_of(46.0, 7.0) == (45, 7) and E.tile_name(46.0, 7.0).endswith('N45_00_E007_00_DEM'), 'an integer latitude is the top row of the file BELOW it (N45)')
ok(E.tile_of(46.00001, 7.99999) == (46, 7), 'just north of 46° and just west of 8°: N46 E007')
ok(E.tile_of(-0.5, -70.2) == (-1, -71) and E.tile_name(-0.5, -70.2).endswith('S01_00_W071_00_DEM'), 'southern / western hemisphere: S01 W071')
ok(E.tile_of(-1.0, -71.0) == (-2, -71), 'an integer southern latitude also goes to the file below')
# a 2 x 2 block of synthetic 1° files on a plane in degrees; the south row has TWICE the columns
cache = os.path.join(tmp, 'mosaic'); os.makedirs(cache)
A, B = 1000.0, 500.0
plane = lambda la, lo: A * (la - 45) + B * (lo - 7)
for la, lo, nr, nc in ((46, 7, 10, 5), (46, 8, 10, 5), (45, 7, 10, 10), (45, 8, 10, 10)):
    dla, dlo = 1 / nr, 1 / nc
    LA = la + 1 - np.arange(nr)[:, None] * dla; LO = lo + np.arange(nc)[None, :] * dlo
    write_tile(os.path.join(cache, E.tile_name_ij(la, lo) + '.tif'), plane(LA, LO + 0 * LA), lo, la + 1, dlo, dla)
ts = E.TileSet(cache)
pts = np.array([[46.5, 7.5], [46.05, 7.3], [46.0, 7.3], [46.02, 7.9], [46.5, 7.95], [46.03, 7.97], [45.95, 7.9], [46.0, 8.0]])
got = ts.sample_many(pts[:, 0], pts[:, 1])
ok(np.allclose(got, plane(pts[:, 0], pts[:, 1]), atol=1e-2),
   'plane recovered everywhere, incl. the strip above 46° (against a 10-column south file), the strip west of 8°, and their corner')
old = E.Tile(E.tile_name_ij(46, 7), cache).sample_many(np.array([46.05]), np.array([7.3]))
ok(np.isnan(old[0]), 'control: the file alone has no value in its southern strip (the stitching is what fills it)')
# a missing south-east / east file (ocean): the strip is NaN, never invented
os.remove(os.path.join(cache, E.tile_name_ij(46, 8) + '.tif')); os.remove(os.path.join(cache, E.tile_name_ij(45, 8) + '.tif'))
ts2 = E.TileSet(cache)
g2 = ts2.sample_many(np.array([46.5, 46.5, 46.05]), np.array([7.5, 7.95, 7.3]))
ok(np.isclose(g2[0], plane(46.5, 7.5)) and np.isnan(g2[1]) and np.isclose(g2[2], plane(46.05, 7.3)),
   'east file missing: the strip west of 8° is NaN; the rest unchanged')
g3 = E.dem_grid(np.array([[46.5, 46.05]]), np.array([[7.5, 7.3]]), cache)
ok(g3.shape == (1, 2) and np.allclose(g3, [plane(46.5, 7.5), plane(46.05, 7.3)]), 'dem_grid (the velocity baker\'s surface) goes through the same TileSet, any shape')

print(f'\n{"FAIL" if FAILS else "PASS"} — {FAILS} failure(s)')
sys.exit(1 if FAILS else 0)
