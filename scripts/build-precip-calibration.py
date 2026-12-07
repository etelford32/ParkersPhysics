"""Bake the precipitation-outlook calibration (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md P1).

    python3 scripts/build-precip-calibration.py GEFSDIR GHCNDIR [--check]

GEFSDIR holds the spike's GEFS v12 ensemble-mean arrays (scripts/precip_skill_spike/
fetch_gefs.py: YYYYMMDD_avg.npy, float16 [140, 361, 720] mm per 6 h), GHCNDIR the
GHCN-Daily extracts (scripts/precip_skill_spike/ghcn_prcp.py + ghcnd-stations.txt).

Writes
  data/precip/calibration.json                  the coefficients js/precip-outlook.js evaluates
  tests/fixtures/precip/calibration-check.json  inputs + THIS script's outputs (the JS gate)

WHAT THIS IS, HONESTLY (it is printed in the JSON's `training` block too):
  * the spike's model, unchanged in form — daily P(>=1 mm) and P(>=10 mm) are a logistic
    on [1, log1p(ensemble-mean daily total), logit(the place's normal wet-day frequency)],
    the daily amount is a quantile map of the ensemble mean onto the observed
    distribution, weekly terciles are two logistics on the standardised log anomaly;
  * fitted on GEFS v12 OPERATIONAL forecasts, 92 weekly 00Z inits 2025-01..2026-09,
    against 837 GHCN gauges (one per 2-degree box). Twenty years of reforecasts is the
    plan's target training set and is NOT this bake;
  * the SHIPPED coefficients are fitted on both years; every SKILL number stored beside
    them is the 2-fold OUT-OF-SAMPLE score (fit on one calendar year, score the other) —
    never the in-sample one. A zone split is kept only where it wins out of sample.
  * each gauge's reporting-day offset is fitted (the spike's rule) — at inference a
    gridded forecast has no offset; the calibration was fitted on offset-corrected pairs
    so it describes a calendar-day total.

--check re-fits from the same inputs and fails unless both outputs are reproduced
exactly (the inputs are identified by a digest of the sampled arrays, so a moved input
is reported as such rather than as drift).
"""
import os, sys, json, glob, hashlib, numpy as np, pandas as pd

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
CHECK = "--check" in sys.argv
if len(ARGS) != 2:
    sys.exit(__doc__)
GEFS, GHCN = ARGS
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "precip", "calibration.json")
FIX = os.path.join(ROOT, "tests", "fixtures", "precip", "calibration-check.json")

STEPS_H = 840
NLEAD = 35
DAILY_LEADS = range(1, 11)          # the product shows NO daily values past day 10 (plan §5)
SKILL_LEADS = range(1, 15)          # skill is recorded a little further, to show where it ends
WEEKS = range(1, 5)
SHIFTS = [-24, -18, -12, -6, 0, 6, 12, 18]
WET, HEAVY = 1.0, 10.0
QGRID = np.round(np.linspace(0.01, 0.99, 99), 2)
ZONES = {"tropics": (-23.5, 23.5), "nh_extratropics": (23.5, 90.1), "sh_extratropics": (-90.1, -23.5)}

# ── stations + climatology (the spike's selection, unchanged) ─────────────────
meta = pd.read_fwf(os.path.join(GHCN, "ghcnd-stations.txt"), colspecs=[(0, 11), (12, 20), (21, 30)],
                   names=["id", "lat", "lon"], header=None)
def load(years):
    df = pd.concat([pd.read_csv(os.path.join(GHCN, f"{y}.prcp.tsv"), sep="\t", names=["id", "d", "v"],
                                dtype={"id": str, "d": str, "v": np.int32}) for y in years])
    df["v"] = df["v"] / 10.0
    return df
ver = load([2025, 2026]); ver = ver[(ver.d >= "20250101") & (ver.d <= "20261105")]
days_v = pd.date_range("2025-01-01", "2026-11-05")
cov = ver.groupby("id").size() / len(days_v); cand = cov[cov >= 0.9].index
cl = load(range(2016, 2025)); cl = cl[cl.id.isin(cand)]
covc = cl.groupby("id").size() / (9 * 365.25); cand = covc[covc >= 0.8].index
m = meta.set_index("id").loc[cand].reset_index()
m["box"] = (np.floor((m.lat + 90) / 2) * 1000 + np.floor((m.lon + 180) / 2)).astype(int)
m = m.sample(frac=1, random_state=1).drop_duplicates("box").sort_values("id").reset_index(drop=True)
ids = list(m.id); NS = len(ids); idx = {s: i for i, s in enumerate(ids)}
lat, lon = m.lat.values, m.lon.values % 360
print("stations", NS, flush=True)

def matrix(df, days):
    a = np.full((len(days), NS), np.nan, np.float32)
    df = df[df.id.isin(idx)]
    pos = ((pd.to_datetime(df.d, format="%Y%m%d") - days[0]).dt.days).values
    ok = (pos >= 0) & (pos < len(days))
    a[pos[ok], df.id.map(idx).values[ok]] = df.v.values[ok]
    return a
OBS = matrix(ver, days_v)
days_c = pd.date_range("2016-01-01", "2024-12-31"); CL = matrix(cl, days_c)
doy_c = days_c.dayofyear.values - 1
WETF = np.zeros((366, NS)); HVYF = np.zeros((366, NS)); MEAN = np.zeros((366, NS))
c = np.cumsum(np.nan_to_num(CL), 0); n = np.cumsum(~np.isnan(CL), 0)
s7 = c[6:] - np.vstack([np.zeros((1, NS)), c[:-7]]); n7 = n[6:] - np.vstack([np.zeros((1, NS)), n[:-7]])
WK = np.full((len(days_c), NS), np.nan); WK[:len(s7)] = np.where(n7 == 7, s7, np.nan)
WKM = np.zeros((366, NS)); WKQ = np.zeros((366, 2, NS))
for d in range(366):
    sel = np.abs(((doy_c - d + 183) % 366) - 183) <= 15
    x = CL[sel]; cnt = np.maximum(np.sum(~np.isnan(x), 0), 1)
    WETF[d] = np.nansum(x >= WET, 0) / cnt; HVYF[d] = np.nansum(x >= HEAVY, 0) / cnt
    MEAN[d] = np.nanmean(x, 0)
    w = WK[sel]; WKM[d] = np.nanmean(w, 0); WKQ[d] = np.nanquantile(w, [1 / 3, 2 / 3], 0)
print("climatology done", flush=True)

# ── forecasts at the gauges ──────────────────────────────────────────────────
fi = (90 - lat) / 0.5; fj = lon / 0.5
i0 = np.clip(np.floor(fi).astype(int), 0, 359); j0 = np.floor(fj).astype(int) % 720; j1 = (j0 + 1) % 720
wi = fi - i0; wj = fj - np.floor(fj)
def sample(a):
    a = a.astype(np.float32)
    return ((1 - wi) * (1 - wj) * a[:, i0, j0] + (1 - wi) * wj * a[:, i0, j1]
            + wi * (1 - wj) * a[:, i0 + 1, j0] + wi * wj * a[:, i0 + 1, j1])
files = sorted(glob.glob(os.path.join(GEFS, "*_avg.npy")))
inits = [pd.Timestamp(os.path.basename(f)[:8]) for f in files]
F6 = np.stack([sample(np.load(f, mmap_mode="r")) for f in files])
yr = np.array([t.year for t in inits])
digest = hashlib.sha256(F6.tobytes() + OBS.tobytes() + CL.tobytes()).hexdigest()
print("forecasts", F6.shape, "inputs", digest[:16], flush=True)

def daily(f6, shift):
    cc = np.concatenate([np.zeros((f6.shape[0], 1, NS), np.float32), np.cumsum(f6, 1)], 1)
    out = np.full((f6.shape[0], NLEAD + 1, NS), np.nan, np.float32)
    for k in range(NLEAD + 1):
        a = k * 24 + shift; b = a + 24
        if 0 <= a and b <= STEPS_H:
            out[:, k] = cc[:, b // 6] - cc[:, a // 6]
    return out
def obs_for(k):
    di = np.array([(t + pd.Timedelta(days=int(k)) - days_v[0]).days for t in inits])
    ok = (di >= 0) & (di < len(days_v)); o = np.full((len(inits), NS), np.nan, np.float32); o[ok] = OBS[di[ok]]
    return o
D = {s: daily(F6, s) for s in SHIFTS}
OD = np.stack([obs_for(k) for k in range(NLEAD + 1)], 1)
DOY = np.stack([[(t + pd.Timedelta(days=k)).dayofyear - 1 for t in inits] for k in range(NLEAD + 1)], 1)

def best_shift(train):
    sc = []
    for s in SHIFTS:
        r = []
        for k in (1, 2):
            f = D[s][train, k]; o = OD[train, k]; f = np.where(np.isnan(o), np.nan, f)
            fa = f - np.nanmean(f, 0); oa = o - np.nanmean(o, 0)
            r.append(np.nansum(fa * oa, 0) / np.sqrt(np.nansum(fa ** 2, 0) * np.nansum(oa ** 2, 0) + 1e-9))
        sc.append(np.mean(r, 0))
    return np.array(SHIFTS)[np.argmax(np.array(sc), 0)]
def assemble(shift_of_init):
    FD = np.full((len(inits), NLEAD + 1, NS), np.nan, np.float32)
    for i in range(len(inits)):
        sh = shift_of_init(i)
        for s in SHIFTS:
            sel = sh == s; FD[i, :, sel] = D[s][i][:, sel].T
    return FD
SH_ALL = best_shift(np.ones(len(inits), bool))
SH_FOLD = {y: best_shift(yr != y) for y in (2025, 2026)}
FD_ALL = assemble(lambda i: SH_ALL)                 # the shipped fit's pairs
FD_OOS = assemble(lambda i: SH_FOLD[yr[i]])         # the held-out scoring's pairs

# ── fitting ──────────────────────────────────────────────────────────────────
def logit(p):
    p = np.clip(p, 1e-3, 1 - 1e-3); return np.log(p / (1 - p))
def sigm(z): return 1 / (1 + np.exp(-z))
def fit_logistic(X, y, it=60):
    w = np.zeros(X.shape[1])
    for _ in range(it):
        p = sigm(X @ w); g = X.T @ (y - p)
        H = (X * (p * (1 - p))[:, None]).T @ X + 1e-6 * np.eye(len(w))
        w += np.linalg.solve(H, g)
    return w
def brier_ss(p, y, pc): return float(1 - np.mean((p - y) ** 2) / np.mean((pc - y) ** 2))
def zone_of(la):
    return np.select([np.abs(la) < 23.5, la >= 23.5], ["tropics", "nh_extratropics"], "sh_extratropics")
ZONE = zone_of(lat)

def daily_rows(FD, k):
    f, o = FD[:, k], OD[:, k]; d = DOY[:, k]
    cw, ch = WETF[d], HVYF[d]
    ok = ~np.isnan(f) & ~np.isnan(o)
    ii = np.broadcast_to(np.arange(len(inits))[:, None], f.shape)
    ss = np.broadcast_to(np.arange(NS)[None, :], f.shape)
    return f[ok], o[ok], cw[ok], ch[ok], ii[ok], ss[ok]
def X_of(f, clim): return np.c_[np.ones(len(f)), np.log1p(f), logit(clim)]

cal = {"version": 1, "daily": [], "weekly": []}
for k in SKILL_LEADS:
    fa, oa, cwa, cha, _, sa = daily_rows(FD_ALL, k)
    fo, oo, cwo, cho, io, so = daily_rows(FD_OOS, k)
    yo, ho = (oo >= WET).astype(float), (oo >= HEAVY).astype(float)
    # out of sample: pooled vs per-zone, for both thresholds
    oos = {}
    for name, yv, clim in (("wet", yo, cwo), ("heavy", ho, cho)):
        X = X_of(fo, clim); pp = np.zeros_like(fo); pz = np.zeros_like(fo)
        for y in (2025, 2026):
            tr, te = yr[io] != y, yr[io] == y
            pp[te] = sigm(X[te] @ fit_logistic(X[tr], yv[tr]))
            for z in ZONES:
                trz, tez = tr & (ZONE[so] == z), te & (ZONE[so] == z)
                pz[tez] = sigm(X[tez] @ fit_logistic(X[trz], yv[trz]))
        oos[name] = {"pooled": brier_ss(pp, yv, clim), "zoned": brier_ss(pz, yv, clim),
                     "pooled_by_zone": {z: brier_ss(pp[ZONE[so] == z], yv[ZONE[so] == z], clim[ZONE[so] == z]) for z in ZONES},
                     "zoned_by_zone": {z: brier_ss(pz[ZONE[so] == z], yv[ZONE[so] == z], clim[ZONE[so] == z]) for z in ZONES},
                     "p": (pp, pz)}
    qmo = np.zeros_like(fo)
    for y in (2025, 2026):
        tr, te = yr[io] != y, yr[io] == y
        qmo[te] = np.interp(fo[te], np.quantile(fo[tr], QGRID), np.quantile(oo[tr], QGRID))
    zoned = oos["wet"]["zoned"] > oos["wet"]["pooled"]
    pw = oos["wet"]["p"][1 if zoned else 0]
    row = {"lead_day": k, "n_oos": int(len(fo)), "obs_wet_freq": round(float(yo.mean()), 4),
           "zoned": bool(zoned),
           "skill_oos": {
               "bss_wet": round(oos["wet"]["zoned" if zoned else "pooled"], 4),
               "bss_wet_pooled": round(oos["wet"]["pooled"], 4),
               "bss_wet_zoned": round(oos["wet"]["zoned"], 4),
               "bss_wet_by_zone": {z: round(v, 4) for z, v in oos["wet"]["zoned_by_zone" if zoned else "pooled_by_zone"].items()},
               "bss_heavy": round(oos["heavy"]["zoned" if zoned else "pooled"], 4),
               "hit_rate_wet": round(float(np.mean((pw >= 0.5) == (yo > 0.5))), 4),
               "hit_rate_wet_normal": round(float(np.mean((cwo >= 0.5) == (yo > 0.5))), 4),
               "mae_amount_mm": round(float(np.mean(np.abs(qmo - oo))), 3),
               "mae_normal_mm": round(float(np.mean(np.abs(MEAN[DOY[:, k]][~np.isnan(FD_OOS[:, k]) & ~np.isnan(OD[:, k])] - oo))), 3)}}
    if k in DAILY_LEADS:
        ya, ha = (oa >= WET).astype(float), (oa >= HEAVY).astype(float)
        def coefs(yv, clim):
            X = X_of(fa, clim)
            if not zoned:
                return {"all": [round(float(v), 6) for v in fit_logistic(X, yv)]}
            return {z: [round(float(v), 6) for v in fit_logistic(X[ZONE[sa] == z], yv[ZONE[sa] == z])] for z in ZONES}
        row["wet"] = coefs(ya, cwa); row["heavy"] = coefs(ha, cha)
        row["amount_map"] = {"fcst_mm": [round(float(v), 3) for v in np.quantile(fa, QGRID)],
                             "obs_mm": [round(float(v), 3) for v in np.quantile(oa, QGRID)]}
    cal["daily"].append(row)
    print("day", k, row["skill_oos"]["bss_wet"], "zoned" if zoned else "pooled", flush=True)

def weekly_rows(FD, w):
    ks = range(1 + 7 * (w - 1), 8 + 7 * (w - 1))
    f = np.sum([FD[:, k] for k in ks], 0); o = np.sum([OD[:, k] for k in ks], 0); d0 = DOY[:, ks[0]]
    cm, q1, q2 = WKM[d0], WKQ[d0][:, 0], WKQ[d0][:, 1]
    ok = ~np.isnan(f) & ~np.isnan(o) & ~np.isnan(cm) & ~np.isnan(q1)
    ii = np.broadcast_to(np.arange(len(inits))[:, None], f.shape)
    ss = np.broadcast_to(np.arange(NS)[None, :], f.shape)
    cat = (o > q1).astype(int) + (o > q2)
    return f[ok], cm[ok], cat[ok], ii[ok], ss[ok]
def wk_X(f, cm): return np.c_[np.ones(len(f)), np.log1p(f) - np.log1p(cm)]
def terciles(Xv, wa, wb):
    a, b = sigm(Xv @ wa), sigm(Xv @ wb)
    P = np.c_[b, np.clip(1 - a - b, 0, 1), a]
    return P / P.sum(1, keepdims=True)
def rpss(P, cat):
    O = np.eye(3)[cat]
    r = np.mean(np.sum((np.cumsum(P, 1) - np.cumsum(O, 1)) ** 2, 1))
    rc = np.mean(np.sum((np.cumsum(np.full_like(P, 1 / 3), 1) - np.cumsum(O, 1)) ** 2, 1))
    return float(1 - r / rc)
for w in WEEKS:
    fo, cmo, cato, io, so = weekly_rows(FD_OOS, w)
    X = wk_X(fo, cmo); P = np.zeros((len(fo), 3))
    for y in (2025, 2026):
        tr, te = yr[io] != y, yr[io] == y
        P[te] = terciles(X[te], fit_logistic(X[tr], (cato[tr] == 2).astype(float)),
                         fit_logistic(X[tr], (cato[tr] == 0).astype(float)))
    tilt = P.max(1) >= 0.40
    fa, cma, cata, _, _ = weekly_rows(FD_ALL, w)
    Xa = wk_X(fa, cma)
    row = {"week": w, "days": f"{1 + 7 * (w - 1)}-{7 * w}", "n_oos": int(len(fo)),
           "above": [round(float(v), 6) for v in fit_logistic(Xa, (cata == 2).astype(float))],
           "below": [round(float(v), 6) for v in fit_logistic(Xa, (cata == 0).astype(float))],
           "skill_oos": {"rpss": round(rpss(P, cato), 4),
                         "rpss_by_zone": {z: round(rpss(P[ZONE[so] == z], cato[ZONE[so] == z]), 4) for z in ZONES},
                         "tercile_hit_rate": round(float(np.mean(np.argmax(P, 1) == cato)), 4),
                         "tilt_share": round(float(tilt.mean()), 4),
                         "tilt_hit_rate": round(float(np.mean(np.argmax(P[tilt], 1) == cato[tilt])), 4) if tilt.any() else None}}
    cal["weekly"].append(row)
    print("week", w, row["skill_oos"], flush=True)

cal["training"] = {
    "forecast": "GEFS v12 operational ensemble MEAN, 0.5 deg, 00Z, weekly inits",
    "inits": [str(inits[0].date()), str(inits[-1].date())], "n_inits": len(inits),
    "truth": "GHCN-Daily PRCP, QC-passed, one gauge per 2-degree box", "n_gauges": NS,
    "normals": "each gauge's own 2016-2024, +-15 d", "wet_mm": WET, "heavy_mm": HEAVY,
    "skill": "every skill_oos number is 2-fold out of sample by calendar year; coefficients are fitted on both years",
    "not_yet": "GEFS reforecasts 2000-2019 (the plan's training set); ensemble spread; MJO/ENSO terms",
    "zones": {z: list(b) for z, b in ZONES.items()},
    "inputs_sha256": digest,
}

# ── the JS gate's fixture: evaluated here, re-evaluated by js/precip-outlook.js ─
rng = np.random.default_rng(7)
cases = []
for r in cal["daily"]:
    if "wet" not in r: continue
    for _ in range(6):
        f = float(np.round(rng.choice([0, 0.2, 1.5, 4, 12, 40]) * rng.uniform(0.5, 1.5), 3))
        cw = float(np.round(rng.uniform(0.03, 0.7), 4)); ch = float(np.round(cw * rng.uniform(0.05, 0.4), 4))
        la = float(np.round(rng.uniform(-60, 70), 2))
        z = str(zone_of(np.array([la]))[0])
        cw_key = z if r["zoned"] else "all"
        pw = float(sigm(np.dot(r["wet"][cw_key], [1, np.log1p(f), logit(cw)])))
        ph = float(sigm(np.dot(r["heavy"][cw_key], [1, np.log1p(f), logit(ch)])))
        amt = float(np.interp(f, r["amount_map"]["fcst_mm"], r["amount_map"]["obs_mm"]))
        cases.append({"kind": "daily", "lead": r["lead_day"], "lat": la, "ensMeanMm": f, "climWet": cw,
                      "climHeavy": ch, "pWet": pw, "pHeavy": ph, "amountMm": amt})
for r in cal["weekly"]:
    for _ in range(6):
        f = float(np.round(rng.choice([0, 3, 15, 40, 120]) * rng.uniform(0.5, 1.5), 3))
        cm = float(np.round(rng.uniform(2, 60), 3))
        P = terciles(wk_X(np.array([f]), np.array([cm])), np.array(r["above"]), np.array(r["below"]))[0]
        cases.append({"kind": "weekly", "week": r["week"], "ensWeekMm": f, "climWeekMm": cm,
                      "below": float(P[0]), "near": float(P[1]), "above": float(P[2])})
fixture = {"note": "written by scripts/build-precip-calibration.py - never hand-edit", "cases": cases}

text = json.dumps(cal, indent=1) + "\n"
ftext = json.dumps(fixture, indent=1) + "\n"
if CHECK:
    bad = [p for p, t in ((OUT, text), (FIX, ftext)) if not os.path.exists(p) or open(p).read() != t]
    if bad:
        old = json.load(open(OUT)) if os.path.exists(OUT) else {}
        if old.get("training", {}).get("inputs_sha256") != digest:
            sys.exit(f"--check: the INPUTS differ from the bake's ({digest[:16]} vs "
                     f"{old.get('training', {}).get('inputs_sha256', 'none')[:16]}) - not a drift")
        sys.exit("--check: drift in " + ", ".join(os.path.relpath(p, ROOT) for p in bad))
    print("--check ok"); sys.exit(0)
os.makedirs(os.path.dirname(OUT), exist_ok=True); os.makedirs(os.path.dirname(FIX), exist_ok=True)
open(OUT, "w").write(text); open(FIX, "w").write(ftext)
print("wrote", os.path.relpath(OUT, ROOT), "and", os.path.relpath(FIX, ROOT))
