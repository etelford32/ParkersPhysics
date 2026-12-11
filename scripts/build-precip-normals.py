"""Bake the rain-gauge NORMALS the precipitation outlook needs at inference
(EARTHVIEW_PRECIP_OUTLOOK_PLAN.md — "a current normal", the open item of slice 2).

    python3 scripts/build-precip-normals.py GHCNDIR [--check]

GHCNDIR  the GHCN-Daily PRCP extracts (scripts/precip_skill_spike/ghcn_prcp.py:
         YYYY.prcp.tsv, id \\t yyyymmdd \\t tenths of mm, QC-passed) + ghcnd-stations.txt

WHY GAUGE NORMALS, AND WHY THESE YEARS. js/precip-outlook.js takes the place's normal
frequency of a >= 1 mm day (and >= 10 mm) and its normal 7-day total as PREDICTORS: the
coefficients in data/precip/calibration.json were fitted against each gauge's own normal
from scripts/precip_climatology.py over 2016-2024 (the operational fit) — so the normal
served here is THE SAME FUNCTION over THE SAME YEARS. A gridded reanalysis normal would
be a different predictor (ERA5's wet-day frequency runs well above a gauge's: drizzle)
and the calibration would be applied off its own training distribution.

SELECTION: the operational bake's rule — QC-passed PRCP on >= 80 % of 2016-2024 — with
NO one-per-2-degree thinning (that was for independence in training; here a nearer gauge
is simply a better normal). Gauges closer together than one 0.25-degree box add little,
so ONE per 0.25-degree box (~28 km) is kept — a normal varies little over that, and finer made the US shards ~0.7 MB each on the wire: the one with the most reports, ties by id.

STORAGE: every SAMPLE_DAYS day of year (index 0, 5, ... 365, circular with period 366),
interpolated linearly by the reader (js/precip-normals.js). The normal is already a
31-day boxcar, so sampling it every 5 days loses almost nothing — the error against the
exact daily value is MEASURED here over every gauge and day and written to index.json
(the gate fails if it grows). Quantised: frequencies in 1/1000, totals in 0.1 mm.
Shards are 10 x 10-degree boxes, data/precip/normals/<S|N>xx<W|E>xxx.json.

Writes data/precip/normals/index.json + shards and
tests/fixtures/precip/normals-check.json (exact daily values + this script's own
interpolations for a sample of gauges: the JS reader must reproduce them).
--check rebuilds in memory and fails unless every file is byte-identical.
"""
import os, sys, json, hashlib, numpy as np, pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from precip_climatology import climatology, WET, HEAVY  # noqa: E402

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
CHECK = "--check" in sys.argv
if len(ARGS) != 1:
    sys.exit(__doc__)
GHCN = ARGS[0]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTDIR = os.path.join(ROOT, "data", "precip", "normals")
FIX = os.path.join(ROOT, "tests", "fixtures", "precip", "normals-check.json")

YEARS = range(2016, 2025)
DAYS = pd.date_range("2016-01-01", "2024-12-31")
MIN_COVERAGE = 0.8
BOX_DEG = 0.25
SHARD_DEG = 10
SAMPLE_DAYS = 5
SAMPLES = list(range(0, 366, SAMPLE_DAYS))          # 0 .. 365, 74 samples
CHUNK = 2500


def shard_name(lat, lon):
    la = int(np.floor(lat / SHARD_DEG) * SHARD_DEG); lo = int(np.floor(lon / SHARD_DEG) * SHARD_DEG)
    return f"{'S' if la < 0 else 'N'}{abs(la):02d}{'W' if lo < 0 else 'E'}{abs(lo):03d}"


def interp_doy(samples, d):
    """The reader's rule, mirrored: circular linear interpolation, period 366."""
    xs = SAMPLES + [366]
    j = max(i for i, x in enumerate(xs) if x <= d)
    if xs[j] == d or j == len(xs) - 1:
        return samples[j % len(SAMPLES)]
    a, b = samples[j], samples[(j + 1) % len(SAMPLES)]
    t = (d - xs[j]) / (xs[j + 1] - xs[j])
    return a + (b - a) * t


def main():
    df = pd.concat([pd.read_csv(os.path.join(GHCN, f"{y}.prcp.tsv"), sep="\t", names=["id", "d", "v"],
                                dtype={"id": str, "d": str, "v": np.int32}) for y in YEARS])
    cnt = df.groupby("id").size()
    cand = cnt[cnt / (len(YEARS) * 365.25) >= MIN_COVERAGE]
    meta = pd.read_fwf(os.path.join(GHCN, "ghcnd-stations.txt"), colspecs=[(0, 11), (12, 20), (21, 30), (31, 37)],
                       names=["id", "lat", "lon", "elev"], header=None).set_index("id")
    m = meta.loc[cand.index].reset_index()
    m["n"] = cand.values
    m["box"] = (np.floor((m.lat + 90) / BOX_DEG).astype(int) * 10000 + np.floor((m.lon + 180) / BOX_DEG).astype(int))
    m = m.sort_values(["box", "n", "id"], ascending=[True, False, True]).drop_duplicates("box")
    m = m.sort_values("id").reset_index(drop=True)
    print(f"candidates {len(cand)}, kept one per {BOX_DEG} deg box: {len(m)}", flush=True)
    idx = {s: i for i, s in enumerate(m.id)}
    df = df[df.id.isin(idx)]
    pos = (pd.to_datetime(df.d, format="%Y%m%d") - DAYS[0]).dt.days.values
    col = df.id.map(idx).values; val = df.v.values / 10.0
    del df

    NS = len(m)
    Q = {k: np.zeros((len(SAMPLES), NS), np.int32) for k in ("wet", "heavy", "wkm", "q1", "q2")}
    err = {"wet": [], "heavy": [], "wkm": []}
    fixture_ids = list(range(0, NS, max(1, NS // 12)))[:12]   # evenly through the id order (one per ~1400 gauges)
    exact_fix = {}
    order = np.argsort(col, kind="stable")
    col_s, pos_s, val_s = col[order], pos[order], val[order]
    for c0 in range(0, NS, CHUNK):
        c1 = min(NS, c0 + CHUNK)
        lo, hi = np.searchsorted(col_s, c0), np.searchsorted(col_s, c1)
        CL = np.full((len(DAYS), c1 - c0), np.nan, np.float32)
        CL[pos_s[lo:hi], col_s[lo:hi] - c0] = val_s[lo:hi]
        C = climatology(CL, DAYS, c1 - c0)
        q = {"wet": np.round(C["wet"] * 1000), "heavy": np.round(C["heavy"] * 1000), "wkm": np.round(C["wkm"] * 10),
             "q1": np.round(C["wkq"][:, 0] * 10), "q2": np.round(C["wkq"][:, 1] * 10)}
        for k in Q:   # a normal that could not be formed (no complete 7-day window) is -1 → null on the wire
            Q[k][:, c0:c1] = np.where(np.isfinite(q[k][SAMPLES]), q[k][SAMPLES], -1).astype(np.int32)
        # The sampling error, measured against the EXACT daily normal (in served units).
        for k, scale in (("wet", 1000), ("heavy", 1000), ("wkm", 10)):
            exact = C[k] if k != "wkm" else C["wkm"]
            xs = np.array(SAMPLES + [366]); S = np.vstack([q[k][SAMPLES], q[k][[0]]]) / scale
            for d in range(366):
                j = np.searchsorted(xs, d, side="right") - 1
                t = (d - xs[j]) / (xs[j + 1] - xs[j])
                est = S[j] + (S[j + 1] - S[j]) * t
                e = np.abs(est - exact[d]); err[k].append(e[np.isfinite(e)])
        for s in fixture_ids:
            if c0 <= s < c1:
                exact_fix[s] = {k: [None if not np.isfinite(x) else round(float(x), 6) for x in C[k][:, s - c0]]
                                for k in ("wet", "heavy", "wkm")}
        print(f"  gauges {c0}..{c1}", flush=True)

    shards = {}
    for i, r in m.iterrows():
        shards.setdefault(shard_name(r.lat, r.lon), []).append(i)
    files = {}
    for name, ii in sorted(shards.items()):
        files[f"{name}.json"] = json.dumps({
            "ids": [m.id[i] for i in ii], "lat": [float(m.lat[i]) for i in ii], "lon": [float(m.lon[i]) for i in ii],
            "elev": [None if m.elev[i] <= -999 else float(m.elev[i]) for i in ii],
            **{k: [[None if x < 0 else int(x) for x in Q[k][:, i]] for i in ii] for k in Q},
        }, separators=(",", ":"))
    h = hashlib.sha256()
    for y in YEARS:
        h.update(open(os.path.join(GHCN, f"{y}.prcp.tsv"), "rb").read(1 << 20))   # identifies the extract
    errs = {k: np.concatenate(v) for k, v in err.items()}
    incomplete = int(np.sum((Q["wkm"] < 0).any(0)))
    index = {
        "version": 1, "schema": "precip-normals.v1",
        "period": [str(DAYS[0].date()), str(DAYS[-1].date())],
        "rule": f"GHCN-Daily PRCP QC-passed on >= {int(MIN_COVERAGE * 100)} % of the period; one gauge per {BOX_DEG} deg box (most reports, ties by id)",
        "definition": "scripts/precip_climatology.py: day of year +-15 d; wet = share of days >= 1 mm, heavy >= 10 mm; wkm = mean 7-day total starting that day; q1/q2 = its terciles",
        "same_as_calibration": "the operational fit's normals in data/precip/calibration.json (2016-2024, the same function)",
        "units": {"wet": "1/1000", "heavy": "1/1000", "wkm": "0.1 mm", "q1": "0.1 mm", "q2": "0.1 mm"},
        "samples": SAMPLES, "period_days": 366, "interpolation": "linear, circular (period 366), on the day-of-year index (dayofyear - 1)",
        "sampling_error": {k: {"median": round(float(np.median(v)), 4), "p99": round(float(np.quantile(v, 0.99)), 4),
                               "max": round(float(np.max(v)), 4)} for k, v in errs.items()},
        "shard_deg": SHARD_DEG, "n_gauges": NS,
        "n_gauges_with_missing_weekly_normal": incomplete,
        "shards": {n: len(ii) for n, ii in sorted(shards.items())},
        "source": "NOAA NCEI GHCN-Daily (public domain)",
        "inputs_sha256_head": h.hexdigest(),
    }
    files["index.json"] = json.dumps(index, separators=(",", ":"), sort_keys=True)
    fix = {"samples": SAMPLES, "gauges": []}
    for s in fixture_ids:
        g = {"id": m.id[s], "lat": float(m.lat[s]), "lon": float(m.lon[s]), "exact": exact_fix[s], "read": []}
        for d in (0, 3, 61, 180, 182, 300, 362, 365):
            g["read"].append({"doy": d, **{k: (None if (Q[k][:, s] < 0).any() else
                                               round(float(interp_doy((Q[k][:, s] / (1000 if k in ("wet", "heavy") else 10)).tolist(), d)), 9))
                                           for k in Q}})
        fix["gauges"].append(g)
    fixture = json.dumps(fix, separators=(",", ":"), sort_keys=True)

    if CHECK:
        bad = [n for n, b in files.items() if open(os.path.join(OUTDIR, n)).read() != b]
        bad += [] if open(FIX).read() == fixture else ["normals-check.json"]
        on_disk = set(os.listdir(OUTDIR)) - set(files)
        if bad or on_disk:
            sys.exit(f"--check FAILED: differs {bad[:10]} (of {len(bad)}), stray {sorted(on_disk)[:10]}")
        print(f"--check ok: {len(files)} files reproduced")
        return
    os.makedirs(OUTDIR, exist_ok=True)
    for n in os.listdir(OUTDIR):
        if n not in files:
            os.remove(os.path.join(OUTDIR, n))
    for n, b in files.items():
        open(os.path.join(OUTDIR, n), "w").write(b)
    os.makedirs(os.path.dirname(FIX), exist_ok=True)
    open(FIX, "w").write(fixture)
    tot = sum(len(b) for b in files.values())
    print(f"wrote {len(files)} files, {tot / 1e6:.1f} MB; sampling error {index['sampling_error']}")


if __name__ == "__main__":
    main()
