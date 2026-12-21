"""Pull the ECMWF IFS ensemble's precipitation (open data, CC BY 4.0) for the
bake-off against GEFS (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md §8 P4).

Source: ECMWF open data, mirrored on Google Cloud (`storage.googleapis.com/
ecmwf-open-data`). The AWS mirror (`ecmwf-forecasts`) answers "SlowDown" to every
request from here (measured 2026-12-21), so it is not used. Each step file is
~4.7 GB of everything; the JSON `.index` beside it gives the byte range of each
message, and only `tp` is read: the 50 PERTURBED members (pf), ~0.8 MB each, at
0.25 deg. The control (cf) is in the 2025 files and NOT in the 2026 ones
(measured: 20260930 carries 50 tp messages, all pf), so it is left out
everywhere — the same 50-member mean on every date.

What is written matches fetch_gefs.py so spike-style code can read both: one
.npy per init, float16 [60, 361, 720] = mm per 6-h bucket f000-006 .. f354-360,
0.5 deg, row 0 = 90N, col 0 = 0E. Three things are done to get there, each
checked when the message is decoded:
  * tp is ACCUMULATED from step 0 in METRES -> difference consecutive 6-h steps,
    x 1000, clipped at 0 (GRIB packing makes a few -1e-7 m);
  * the open-data grid starts at 180E (longitudeOfFirstGridPoint 180, last
    179.75) -> rolled by 180 deg so column 0 is 0E;
  * 0.25 deg -> 0.5 deg by SUBSAMPLING every other node (the 0.5 deg nodes are
    0.25 deg nodes), the rule fetch_reforecast.py uses, never averaging.
The ensemble MEAN is the mean of the 50 perturbed members (GEFS: its published 31-member
mean). The fraction of members with >= 1 mm in each 6-h bucket is NOT kept: a
day's wet share needs per-member daily sums, out of scope for a first bake-off.

  python fetch_ecmwf.py OUTDIR YYYYMMDD [YYYYMMDD ...]
"""
import os, sys, json, urllib.request, concurrent.futures as cf, numpy as np, eccodes, time
B = "https://storage.googleapis.com/ecmwf-open-data"
STEPS = list(range(0, 361, 6))                 # accumulations at these steps -> 60 buckets
out, dates = sys.argv[1], sys.argv[2:]
os.makedirs(out, exist_ok=True)
NMEM = 50

def get(url, rng=None, tries=6):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={rng[0]}-{rng[1]}"} if rng else {})
            with urllib.request.urlopen(req, timeout=90) as r: return r.read()
        except Exception:
            if k == tries - 1: raise
            time.sleep(1 + 2 * k)

def base(d, s):
    return f"{B}/{d}/00z/ifs/0p25/enfo/{d}000000-{s}h-enfo-ef"

def ranges(d, s):
    rows = [json.loads(l) for l in get(base(d, s) + ".index").decode().splitlines() if '"param": "tp"' in l]
    rows = [r for r in rows if r["levtype"] == "sfc" and r["type"] == "pf"]
    if len(rows) != NMEM: raise RuntimeError(f"{d} {s}h: {len(rows)} tp messages, want {NMEM}")
    return [(int(r["_offset"]), int(r["_offset"]) + int(r["_length"]) - 1) for r in rows]

def decode(buf, d, s):
    g = eccodes.codes_new_from_message(buf)
    try:
        assert eccodes.codes_get(g, "shortName") == "tp"
        assert eccodes.codes_get(g, "units") == "m"
        assert (eccodes.codes_get(g, "Ni"), eccodes.codes_get(g, "Nj")) == (1440, 721)
        assert eccodes.codes_get(g, "latitudeOfFirstGridPointInDegrees") == 90.0
        assert eccodes.codes_get(g, "longitudeOfFirstGridPointInDegrees") == 180.0
        assert eccodes.codes_get(g, "iScansNegatively") == 0 and eccodes.codes_get(g, "jScansPositively") == 0
        sr = eccodes.codes_get(g, "stepRange")
        if s and sr != f"0-{s}": raise RuntimeError(f"{d} {s}h: stepRange {sr}")
        v = eccodes.codes_get_values(g).reshape(721, 1440)
    finally:
        eccodes.codes_release(g)
    v = np.roll(v, -720, axis=1)                # col 0 = 0E
    return v[::2, ::2]                          # 0.5 deg nodes: [361, 720]

def step_mean(d, s):
    """Ensemble-mean accumulation (m) at step s, plus the member count."""
    if s == 0: return s, np.zeros((361, 720)), NMEM
    acc = np.zeros((361, 720)); n = 0
    for rng in ranges(d, s):
        acc += decode(get(base(d, s) + ".grib2", rng), d, s); n += 1
    return s, acc / n, n

with cf.ThreadPoolExecutor(int(os.environ.get("ECMWF_JOBS", "24"))) as ex:
    for d in dates:
        f = os.path.join(out, f"{d}_ens.npy")
        if os.path.exists(f): continue
        t0 = time.time(); acc = {}
        try:
            for s, a, n in ex.map(lambda s: step_mean(d, s), STEPS): acc[s] = a
        except Exception as e:
            print(d, "FAILED", e, flush=True); continue
        arr = np.stack([np.clip(acc[STEPS[i + 1]] - acc[STEPS[i]], 0, None) * 1000.0
                        for i in range(len(STEPS) - 1)]).astype(np.float16)
        np.save(f + ".tmp.npy", arr); os.replace(f + ".tmp.npy", f)
        print(d, f"{time.time()-t0:.1f}s", f"day1-global-mean {arr[:4].astype(np.float32).sum(0).mean():.2f} mm", flush=True)
