"""Pull GEFS v12 35-day precipitation from NOAA's public AWS bucket (noaa-gefs-pds)
by byte range: the APCP message only, every 6-h bucket f006..f840 (140 messages,
~100 KB each), 0.5 deg. One .npy per (init, member): float16 [140, 361, 720] mm per
6 h, row 0 = 90N, col 0 = 0E (GEFS native order, checked against eccodes lat/lon).

  python fetch_gefs.py OUTDIR MEMBER YYYYMMDD [YYYYMMDD ...]
  MEMBER: avg (ensemble mean) | c00 | p01..p30
"""
import os, sys, re, urllib.request, concurrent.futures as cf, numpy as np, eccodes, time
B = "https://noaa-gefs-pds.s3.amazonaws.com"
STEPS = list(range(6, 841, 6))
out, mem, dates = sys.argv[1], sys.argv[2], sys.argv[3:]
pre = "geavg" if mem == "avg" else ("gec00" if mem == "c00" else "ge" + mem)
os.makedirs(out, exist_ok=True)

def get(url, rng=None, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={rng[0]}-{rng[1]}"} if rng else {})
            with urllib.request.urlopen(req, timeout=60) as r: return r.read()
        except Exception as e:
            if k == tries - 1: raise
            time.sleep(1 + 2 * k)

def one(d, s):
    u = f"{B}/gefs.{d}/00/atmos/pgrb2ap5/{pre}.t00z.pgrb2a.0p50.f{s:03d}"
    lines = get(u + ".idx").decode().splitlines()
    for i, ln in enumerate(lines):
        if ":APCP:surface:" in ln:
            a, b = int(ln.split(":")[1]), int(lines[i + 1].split(":")[1]) - 1
            want = f"{s-6}-{s} hour acc"
            if want not in ln: raise RuntimeError(f"{u}: unexpected window {ln}")
            break
    else: raise RuntimeError(f"no APCP in {u}")
    g = eccodes.codes_new_from_message(get(u, (a, b)))
    try:
        ni, nj = eccodes.codes_get(g, "Ni"), eccodes.codes_get(g, "Nj")
        assert (ni, nj) == (720, 361) and eccodes.codes_get(g, "latitudeOfFirstGridPointInDegrees") == 90.0
        v = eccodes.codes_get_values(g).reshape(nj, ni)
    finally: eccodes.codes_release(g)
    return s, np.clip(v, 0, None).astype(np.float16)

with cf.ThreadPoolExecutor(24) as ex:
    for d in dates:
        f = os.path.join(out, f"{d}_{mem}.npy")
        if os.path.exists(f): continue
        t0 = time.time(); arr = np.zeros((len(STEPS), 361, 720), np.float16)
        try:
            for s, v in ex.map(lambda s: one(d, s), STEPS): arr[STEPS.index(s)] = v
        except Exception as e:
            print(d, mem, "FAILED", e, flush=True); continue
        np.save(f + ".tmp.npy", arr); os.replace(f + ".tmp.npy", f)
        print(d, mem, f"{time.time()-t0:.1f}s", flush=True)
