"""Pull GEFS v12 REFORECAST precipitation (NOAA's public bucket noaa-gefs-retrospective)
at a fixed list of gauges. Plan: EARTHVIEW_PRECIP_OUTLOOK_PLAN.md P1 slice 2.

  python fetch_reforecast.py OUTDIR STATIONS.npy YYYYMMDD [YYYYMMDD ...]

STATIONS.npy is float64 [NS, 2] (lat, lon east-positive). For each init, the members
c00 + p01..p04 (every reforecast day has these five; Wednesdays have eleven) are read
whole — APCP complex-packed GRIB cannot be subset — and only the 6-hour buckets
(0-6, 6-12 .. 834-840 h: 140, the same set the operational spike reads) are kept.

GRIDS, MEASURED: days 1-10 are 0.25 deg (1440 x 721), days 10-35 0.5 deg (720 x 361),
both row 0 = 90N, col 0 = 0E. The 0.25 deg field is SUBSAMPLED to the 0.5 deg nodes
([::2, ::2] — the same lattice points, never averaged) so every lead is sampled the way
the operational 0.5 deg pgrb2ap5 fields are: bilinear between 0.5 deg nodes.

Writes OUTDIR/YYYYMMDD.npy: float16 [5 members, 140, NS] mm per 6 h.
"""
import os, sys, time, urllib.request, concurrent.futures as cf, numpy as np, eccodes

B = "https://noaa-gefs-retrospective.s3.amazonaws.com/GEFSv12/reforecast"
MEMBERS = ["c00", "p01", "p02", "p03", "p04"]
out, stf, dates = sys.argv[1], sys.argv[2], sys.argv[3:]
os.makedirs(out, exist_ok=True)
st = np.load(stf); lat, lon = st[:, 0], st[:, 1] % 360
fi = (90 - lat) / 0.5; fj = lon / 0.5
i0 = np.clip(np.floor(fi).astype(int), 0, 359); j0 = np.floor(fj).astype(int) % 720; j1 = (j0 + 1) % 720
wi = fi - i0; wj = fj - np.floor(fj)

def sample(a):
    return ((1 - wi) * (1 - wj) * a[i0, j0] + (1 - wi) * wj * a[i0, j1]
            + wi * (1 - wj) * a[i0 + 1, j0] + wi * wj * a[i0 + 1, j1])

def get(url, tries=5):
    for k in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=120) as r: return r.read()
        except Exception:
            if k == tries - 1: raise
            time.sleep(1 + 3 * k)

def member(d, m):
    res = np.full((140, len(lat)), np.nan, np.float32)
    for part, step in (("Days:1-10", 2), ("Days:10-35", 1)):
        u = f"{B}/{d[:4]}/{d}00/{m}/{part}/apcp_sfc_{d}00_{m}.grib2"
        idx = get(u + ".idx").decode().splitlines(); data = get(u)
        offs = [int(l.split(":")[1]) for l in idx] + [len(data)]
        for n, l in enumerate(idx):
            win = l.split(":")[5].split(" ")[0]          # e.g. "6-12"
            a, b = (int(x) for x in win.split("-"))
            if b - a != 6 or a % 6: continue
            g = eccodes.codes_new_from_message(data[offs[n]:offs[n + 1]])
            try:
                ni, nj = eccodes.codes_get(g, "Ni"), eccodes.codes_get(g, "Nj")
                assert eccodes.codes_get(g, "latitudeOfFirstGridPointInDegrees") == 90.0
                v = eccodes.codes_get_values(g).reshape(nj, ni)
            finally: eccodes.codes_release(g)
            if step == 2: assert (ni, nj) == (1440, 721); v = v[::2, ::2]
            else: assert (ni, nj) == (720, 361)
            res[b // 6 - 1] = sample(np.clip(v, 0, None))
    return res

with cf.ProcessPoolExecutor(int(os.environ.get("RF_PROCS", "4"))) as ex:
    for d in dates:
        f = os.path.join(out, f"{d}.npy")
        if os.path.exists(f): continue
        t0 = time.time()
        try:
            arr = np.stack(list(ex.map(member, [d] * 5, MEMBERS)))
        except Exception as e:
            print(d, "FAILED", repr(e)[:200], flush=True); continue
        miss = int(np.isnan(arr[0, :, 0]).sum())
        if miss: print(d, "INCOMPLETE", miss, "buckets", flush=True); continue
        np.save(f + ".tmp.npy", arr.astype(np.float16)); os.replace(f + ".tmp.npy", f)
        print(d, f"{time.time()-t0:.1f}s", flush=True)
