"""
scripts/build-glacier-elevation.py — surface elevation along every Glacier Watch flowline
════════════════════════════════════════════════════════════════════════════════════════
Reads the flowlines baked by scripts/build-glacier-velocity.py (data/glaciers/glaciers.json)
and samples the Copernicus GLO-30 DEM (public S3, copernicus-dem-30m — reachable from the
build sandbox) at every point, bilinearly. Writes data/glaciers/elevation.json.

Why: the daily melt index (js/glacier-weather.js) asks Open-Meteo for temperature AT the
glacier's own altitude (its `elevation=` parameter applies the lapse-rate correction), and the
page draws the longitudinal profile. GLO-30 is a ~2011–2015 TanDEM-X surface — the ice has
thinned since, by tens of metres on the fastest-changing tongues; that is disclosed with the
profile, and it is irrelevant at the precision a degree-day index needs.

Usage: python scripts/build-glacier-elevation.py [--index data/glaciers/glaciers.json]
                                                 [--out data/glaciers/elevation.json] [--cache DIR]
Dependencies: numpy, tifffile, imagecodecs.
Citation: Copernicus DEM — GLO-30 (2021) © DLR e.V. 2010–2014 and © Airbus 2014–2018,
provided under COPERNICUS by the European Union and ESA; all rights reserved. Free use with
this attribution.
"""
import argparse, json, math, os, ssl, urllib.request
import numpy as np
import tifffile

URL = 'https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif'
_CA = os.environ.get('SSL_CERT_FILE') or ('/root/.ccr/ca-bundle.crt' if os.path.exists('/root/.ccr/ca-bundle.crt') else None)
_CTX = ssl.create_default_context(cafile=_CA) if _CA else ssl.create_default_context()

# ── Which pixel is where ───────────────────────────────────────────────────────────────────────
# The GLO-30 COGs carry GTRasterTypeGeoKey (1025) = 2, RasterPixelIsPoint, with ModelTiepoint
# (lon0, lat0) = the square's NORTH-WEST CORNER: pixel (0, 0)'s CENTRE sits on the corner, row r is
# at lat0 − r·dlat and column c at lon0 + c·dlon (measured on the real N46E007 file, 2026-12-11:
# geokeys …1025, 0, 1, 2…, tiepoint (7, 47), 3600 × 3600 at 1/3600°). So a file's top row lies ON
# its northern degree line and its bottom row one pixel north of the southern one — the southern
# line belongs to the next file down; likewise its first column is ON its western line.
# Until 2026-12-11 this baker read the files as PixelIsArea (index = coordinate/step − 0.5) and every
# sample was taken half a pixel WEST and NORTH of where it was asked: ~15 m north–south, ~11 m
# east–west at 46°N. PixelIsArea is still honoured (the −0.5) should a file ever declare it.
# tests/glacier_elevation_test.py pins both, with the old rule as the negative control.
GT_RASTER_TYPE = 1025
PIXEL_IS_AREA, PIXEL_IS_POINT = 1, 2

def raster_type(geokeys):
    """GTRasterTypeGeoKey from a GeoKeyDirectoryTag array (header 4 shorts, then 4 per key)."""
    g = list(geokeys)
    for k in range(int(g[3])):
        kid, loc, cnt, val = g[4 + 4 * k: 8 + 4 * k]
        if kid == GT_RASTER_TYPE:
            if loc != 0 or cnt != 1: raise ValueError('GTRasterTypeGeoKey stored out of line')
            return int(val)
    return PIXEL_IS_AREA            # the GeoTIFF default when the key is absent

def tile_name_ij(la, lo):
    return 'Copernicus_DSM_COG_10_{}{:02d}_00_{}{:03d}_00_DEM'.format('N' if la >= 0 else 'S', abs(la), 'E' if lo >= 0 else 'W', abs(lo))

def tile_of(lat, lon):
    """(la, lo) of the GLO-30 file whose PixelIsPoint grid holds (lat, lon): its north row is ON la + 1,
    so a point exactly on an integer latitude belongs to the file BELOW it (ceil − 1); its west column
    is ON lo (floor)."""
    return int(math.ceil(lat)) - 1, int(math.floor(lon))

def tile_name(lat, lon):
    return tile_name_ij(*tile_of(lat, lon))

class Tile:
    def __init__(self, name, cache):
        path = os.path.join(cache, name + '.tif')
        if not os.path.exists(path):
            with urllib.request.urlopen(URL.format(n=name), context=_CTX, timeout=180) as r, open(path, 'wb') as f:
                f.write(r.read())
        with tifffile.TiffFile(path) as t:
            p = t.pages[0]
            self.z = p.asarray().astype(float)
            tie = p.tags['ModelTiepointTag'].value; sc = p.tags['ModelPixelScaleTag'].value
            self.raster_type = raster_type(p.tags['GeoKeyDirectoryTag'].value)
        if tuple(tie[:3]) != (0.0, 0.0, 0.0): raise ValueError(name + ': tiepoint is not at pixel (0, 0)')
        self.lon0, self.lat0, self.dlon, self.dlat = tie[3], tie[4], sc[0], sc[1]
        self.offset = 0.5 if self.raster_type == PIXEL_IS_AREA else 0.0
        self.ext = None             # z with one row / column more, from the south / east files (TileSet)

    def index(self, lat, lon):
        """Fractional (row, column) of a point in this file's own grid."""
        return (self.lat0 - lat) / self.dlat - self.offset, (lon - self.lon0) / self.dlon - self.offset

    def sample_many(self, lat, lon):
        """Vectorised bilinear sample inside this file alone (plus its stitched edge, if a TileSet built
        one); NaN outside."""
        lat = np.asarray(lat, float); lon = np.asarray(lon, float)
        z = self.ext if self.ext is not None else self.z
        fi, fj = self.index(lat, lon)
        i = np.floor(fi).astype(int); j = np.floor(fj).astype(int)
        ok = (i >= 0) & (j >= 0) & (i + 1 < z.shape[0]) & (j + 1 < z.shape[1])
        out = np.full(lat.shape, np.nan)
        ii, jj = i[ok], j[ok]
        a, b = fj[ok] - jj, fi[ok] - ii
        out[ok] = z[ii, jj] * (1 - a) * (1 - b) + z[ii, jj + 1] * a * (1 - b) + z[ii + 1, jj] * (1 - a) * b + z[ii + 1, jj + 1] * a * b
        return out

    def sample(self, lat, lon):
        return float(self.sample_many(np.array([lat]), np.array([lon]))[0])

class TileSet:
    """Every GLO-30 file a bake touches, keyed by (la, lo). A point in the last pixel strip above a
    file's southern line (or west of its eastern one) interpolates against the NEXT file's top row
    (first column), so each file is extended by one row from the file below and one column from the
    file to the east. The row below can have a different column count (GLO-30 narrows its longitude
    step at 50°, 60°, 70°, 80°), so it is interpolated linearly along that row at this file's column
    longitudes; a missing neighbour (ocean) leaves the strip NaN. PixelIsPoint only — a PixelIsArea
    file keeps its own pixels and is NaN in its half-pixel rim, as before."""
    def __init__(self, cache):
        self.cache, self.tiles = cache, {}
        os.makedirs(cache, exist_ok=True)

    def raw(self, la, lo):
        k = (la, lo)
        if k not in self.tiles:
            try: self.tiles[k] = Tile(tile_name_ij(la, lo), self.cache)
            except Exception: self.tiles[k] = None              # ocean tiles do not exist in GLO-30
        return self.tiles[k]

    def get(self, la, lo):
        """The file, extended by its south row / east column (downloading the neighbours only now)."""
        t = self.raw(la, lo)
        if t is None or t.ext is not None or t.raster_type != PIXEL_IS_POINT: return t
        nr, nc = t.z.shape
        ext = np.full((nr + 1, nc + 1), np.nan); ext[:nr, :nc] = t.z
        s, e, se = self.raw(la - 1, lo), self.raw(la, lo + 1), self.raw(la - 1, lo + 1)
        corner = se.z[0, 0] if se is not None else np.nan       # (la, lo + 1) is (0, 0) of the SE file
        if e is not None and e.z.shape[0] == nr: ext[:nr, nc] = e.z[:, 0]
        if s is not None:
            slon = s.lon0 + s.dlon * np.arange(s.z.shape[1])
            ext[nr, :nc] = np.interp(t.lon0 + t.dlon * np.arange(nc), np.append(slon, lo + 1.0), np.append(s.z[0], corner))
        ext[nr, nc] = corner
        t.ext = ext
        return t

    def sample_many(self, lat, lon):
        lat = np.asarray(lat, float); lon = np.asarray(lon, float)
        out = np.full(lat.shape, np.nan)
        la = (np.ceil(lat) - 1).astype(int); lo = np.floor(lon).astype(int)
        for key in set(zip(la.ravel().tolist(), lo.ravel().tolist())):
            t = self.raw(*key)
            if t is None: continue
            m = (la == key[0]) & (lo == key[1])
            fi, fj = t.index(lat[m], lon[m])        # neighbours are fetched only when a point needs them
            if np.any(np.floor(fi) + 1 >= t.z.shape[0]) or np.any(np.floor(fj) + 1 >= t.z.shape[1]): t = self.get(*key)
            out[m] = t.sample_many(lat[m], lon[m])
        return out

def dem_grid(lat, lon, cache):
    """GLO-30 elevation at every (lat, lon) of a grid (any shape), across as many tiles as it touches."""
    return TileSet(cache).sample_many(lat, lon)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--index', default='data/glaciers/glaciers.json')
    ap.add_argument('--out', default='data/glaciers/elevation.json')
    ap.add_argument('--cache', default='scripts/.cache/glo30')
    a = ap.parse_args()
    idx = json.load(open(a.index))
    ts, out = TileSet(a.cache), {}
    for g in idx['glaciers']:
        fl = g['flowline']
        z = ts.sample_many(fl['lat'], fl['lon']).tolist()
        need = {tile_of(la, lo) for la, lo in zip(fl['lat'], fl['lon'])}
        if any(ts.raw(*k) is None for k in need):      # a flowline on land never sits in a missing file
            raise SystemExit(f"{g['id']}: GLO-30 file(s) unavailable: " + ', '.join(tile_name_ij(*k) for k in sorted(need) if ts.raw(*k) is None))
        z = [None if not math.isfinite(v) else round(v, 1) for v in z]
        fin = [v for v in z if v is not None]
        out[g['id']] = dict(z_m=z, zmin=min(fin) if fin else None, zmax=max(fin) if fin else None,
                            tiles=sorted({tile_name(la, lo) for la, lo in zip(fl['lat'], fl['lon'])}))
        print(g['id'].ljust(15), f"{out[g['id']]['zmin']}–{out[g['id']]['zmax']} m", flush=True)
    json.dump(dict(format='glacier-watch-elev-v1', source='Copernicus DEM GLO-30 (copernicus-dem-30m S3), bilinear at the flowline points, read as RasterPixelIsPoint (pixel centre on the tiepoint)',
                   epoch='TanDEM-X acquisitions 2011–2015 (surface has thinned since on fast-changing tongues)',
                   citation='Copernicus DEM GLO-30 © DLR e.V. 2010–2014 and © Airbus 2014–2018, provided under COPERNICUS by the EU and ESA',
                   glaciers=out), open(a.out, 'w'), separators=(',', ':'))

if __name__ == '__main__':
    main()
