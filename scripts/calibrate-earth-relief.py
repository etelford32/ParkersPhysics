#!/usr/bin/env python3
"""
calibrate-earth-relief.py — metres per level of EarthView's global relief map.

js/earth-terrain-patch.js raises its mesh by the global relief map (the
three-globe earth-topology.png; the same image as assets/earth/relief-2k.webp)
in METRES, so it needs the map's scale. This script MEASURES it: it fetches all
64 AWS Terrain Tiles at zoom 3 (256·8 = 2048 px around the equator — the map's
own 0.176° resolution), samples them at every second land pixel of the map, and
fits metres = k · level through the origin (sea level is 0 on this map).

Measured 2026-12-11: k = 25.14 m per level (n = 323 112, rms 108 m; the
per-band slope is 26.4 / 25.3 / 25.2 / 25.1 / 25.1 for levels 1–19 / 20–59 /
60–119 / 120–199 / 200–255), so TOPO_M_PER_UNIT = 25.14 · 255 ≈ 6411.

    python3 scripts/calibrate-earth-relief.py [--tiles DIR]

Needs numpy + Pillow and s3.amazonaws.com (or --tiles with t_<x>_<y>.png).
"""
import math
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RELIEF = ROOT / "assets" / "earth" / "relief-2k.webp"
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/3/{x}/{y}.png"


def main() -> None:
    tiles = None
    if "--tiles" in sys.argv:
        tiles = Path(sys.argv[sys.argv.index("--tiles") + 1])
    else:
        tiles = Path(tempfile.mkdtemp(prefix="z3-"))
        for x in range(8):
            for y in range(8):
                urllib.request.urlretrieve(URL.format(x=x, y=y), tiles / f"t_{x}_{y}.png")

    mosaic = np.zeros((2048, 2048))
    for x in range(8):
        for y in range(8):
            a = np.asarray(Image.open(tiles / f"t_{x}_{y}.png").convert("RGB")).astype(np.float64)
            mosaic[y * 256:(y + 1) * 256, x * 256:(x + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

    rel = np.asarray(Image.open(RELIEF).convert("L")).astype(np.float64)
    H, W = rel.shape
    v, h = [], []
    for i in range(H):
        lat = 90 - (i + 0.5) / H * 180
        if abs(lat) > 85:
            continue
        la = math.radians(lat)
        yi = min(2047, int((1 - math.log(math.tan(la) + 1 / math.cos(la)) / math.pi) / 2 * 2048))
        for j in range(0, W, 2):
            if rel[i, j] > 0 and mosaic[yi, j] > 0:
                v.append(rel[i, j]); h.append(mosaic[yi, j])
    v, h = np.array(v), np.array(h)
    k = (v * h).sum() / (v * v).sum()
    rms = math.sqrt(((h - k * v) ** 2).mean())
    print(f"n={len(v)}  metres per level k={k:.3f}  rms={rms:.0f} m  full scale={k * 255:.0f} m")
    for lo, hi in ((1, 20), (20, 60), (60, 120), (120, 200), (200, 256)):
        m = (v >= lo) & (v < hi)
        print(f"  levels {lo:3d}–{hi - 1:3d}: n={m.sum():6d}  median m/level={np.median(h[m] / v[m]):.2f}")


if __name__ == "__main__":
    main()
