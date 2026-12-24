#!/usr/bin/env python3
"""Real bytes for tests/mercury-tiles.mjs (MERCURY_MESSENGER_PLAN.md M2).

The close-up route (api/mercury/tile.js over js/mercury/cog.js) reads two USGS cloud-optimised
GeoTIFFs on the public bucket asc-pds-services. This script saves, from the bucket:
  - the pieces of the TILED MDIS LOI mosaic the JS reader needs to open it and read ONE tile
    (header, its georeference block — stored after the 518 KB tile tables — the two 4 KB table
    blocks holding that tile, and the tile's LZW bytes), plus the same 256 x 256 pixels read a
    SECOND way, by plain byte ranges from the UNCOMPRESSED LOI file;
  - the DEM COG's first 16 KB (every IFD and tile table) and the first 48 KB of one full-
    resolution LZW tile (LZW is sequential: a prefix decodes the tile's first rows), plus those
    rows read by plain byte ranges from the UNCOMPRESSED DEM (clon 180, 0.5 m per DN).
Output: tests/fixtures/mercury/tiles.bin (the pieces, concatenated) + tiles.json (the index,
the references' sha256, and how they were read). Never hand-edit them.

  python3 scripts/build-mercury-tile-fixtures.py          write the fixtures
  python3 scripts/build-mercury-tile-fixtures.py --check  re-read the bucket, compare byte for byte

stdlib + numpy. Reuses the M1 baker's reader (TIFF header, byte ranges, LZW).
"""
import gzip, hashlib, importlib.util, json, os, struct, sys, concurrent.futures as cf
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('surface_baker', os.path.join(HERE, 'build-mercury-surface.py'))
b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)

OUT = os.path.join(HERE, '..', 'tests', 'fixtures', 'mercury')
LOI_TILED = 'mosaic/Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_256ppd.tif'
LOI_TILE = (60, 237)          # row, column of 1° tiles: 30–29° N, 57–58° E (Rachmaninoff's floor)
DEM_TILE = (7, 25)            # row, column of 8° tiles at 64 px/°: 34–26° N, 20–28° E
DEM_PREFIX = 48 * 1024
HEADER = 16384
BLOCK = 1024                  # table entries per block: js/mercury/cog.js TABLE_BLOCK


def tile_tables(key):
    head = b.get(key, 0, (1 << 20) - 1)
    t = b.ifds(head)[0]
    return head, t, b.value_ref(t, 324)[1], b.value_ref(t, 325)[1]


def build():
    pieces = []        # (label, key, at, bytes)
    # ── LOI, tiled ────────────────────────────────────────────────────────────────────
    head, t, offs_at, cnts_at = tile_tables(LOI_TILED)
    ty, tx = LOI_TILE
    k = ty * 360 + tx
    blk = k // BLOCK
    geo_at = b.value_ref(t, 33550)[1]
    pieces.append(('loi-header', LOI_TILED, 0, head[:HEADER]))
    pieces.append(('loi-geo', LOI_TILED, geo_at, b.get(LOI_TILED, geo_at, geo_at + 8191)))
    for lab, at in (('loi-offsets-block', offs_at), ('loi-counts-block', cnts_at)):
        a = at + blk * BLOCK * 4
        pieces.append((lab, LOI_TILED, a, b.get(LOI_TILED, a, a + BLOCK * 4 - 1)))
    off = b.tagval(head, t, 324)[k]; cnt = b.tagval(head, t, 325)[k]
    pieces.append(('loi-tile', LOI_TILED, off, b.get(LOI_TILED, off, off + cnt - 1)))
    start, _, _ = b.strip_layout(b.LOI_KEY, 92160, 46080, 1)

    def loi_row(r):
        o = start + (ty * 256 + r) * 92160 + tx * 256
        return b.get(b.LOI_KEY, o, o + 255)
    with cf.ThreadPoolExecutor(16) as ex:
        loi_ref = b''.join(ex.map(loi_row, range(256)))
    # ── DEM COG ───────────────────────────────────────────────────────────────────────
    dhead, dt, _, _ = tile_tables(b.COG_KEY)
    dy, dx = DEM_TILE
    dk = dy * 45 + dx
    doff = b.tagval(dhead, dt, 324)[dk]
    pieces.append(('dem-header', b.COG_KEY, 0, dhead[:HEADER]))
    prefix = b.get(b.COG_KEY, doff, doff + DEM_PREFIX - 1)
    pieces.append(('dem-tile-prefix', b.COG_KEY, doff, prefix))
    rows = len(b.lzw_decode(prefix)) // 1024 - 1          # complete rows the prefix holds, less one for safety
    s0, _, _ = b.strip_layout(b.DEM_KEY, 23040, 11520, 2)
    col = (dx * 512 + 11520) % 23040                        # the uncompressed DEM starts at 0° E

    def dem_row(r):
        o = s0 + ((dy * 512 + r) * 23040 + col) * 2
        return b.get(b.DEM_KEY, o, o + 1023)
    with cf.ThreadPoolExecutor(16) as ex:
        dem_ref = b''.join(ex.map(dem_row, range(rows)))
    blob = bytearray()
    index = []
    for lab, key, at, data in pieces:
        index.append(dict(label=lab, key=key, at=at, length=len(data), pos=len(blob), sha256=hashlib.sha256(data).hexdigest()))
        blob += data
    refs = {
        'loi': dict(read='uncompressed ' + b.LOI_KEY + ' by byte ranges', rows=256, cols=256, dtype='uint8',
                    tile=list(LOI_TILE), sha256=hashlib.sha256(loi_ref).hexdigest(), pos=len(blob)),
    }
    blob += gzip.compress(loi_ref, mtime=0)
    refs['loi']['gz_length'] = len(blob) - refs['loi']['pos']
    refs['dem'] = dict(read='uncompressed ' + b.DEM_KEY + ' by byte ranges, 0.5 m per DN, clon 180', rows=rows, cols=512,
                       dtype='int16', tile=list(DEM_TILE), tile_index=dk, sha256=hashlib.sha256(dem_ref).hexdigest(), pos=len(blob))
    blob += gzip.compress(dem_ref, mtime=0)
    refs['dem']['gz_length'] = len(blob) - refs['dem']['pos']
    meta = dict(generated_by='scripts/build-mercury-tile-fixtures.py', bucket=b.BUCKET, pieces=index, references=refs,
                loi_tile_index=k, note='REAL bytes from the USGS bucket. Never hand-edit; re-run the script.')
    return bytes(blob), meta


def main():
    blob, meta = build()
    js = json.dumps(meta, indent=1) + '\n'
    pb, pj = os.path.join(OUT, 'tiles.bin'), os.path.join(OUT, 'tiles.json')
    if '--check' in sys.argv:
        ok = open(pb, 'rb').read() == blob and open(pj).read() == js
        print('mercury tile fixtures:', 'identical' if ok else 'DIFFER')
        sys.exit(0 if ok else 1)
    os.makedirs(OUT, exist_ok=True)
    open(pb, 'wb').write(blob)
    open(pj, 'w').write(js)
    print(f'wrote {pb} ({len(blob)} bytes) and {pj}')


if __name__ == '__main__':
    main()
