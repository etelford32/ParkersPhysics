"""Precipitation skill spike: how accurate can a 1-35 day precipitation forecast be?

Forecast : GEFS v12 ensemble mean (fetch_gefs.py), 00Z inits every 7 days
           2025-01-01 .. 2026-09-30, 6-h buckets to 840 h, 0.5 deg.
Truth    : GHCN-Daily rain gauges (ghcn_prcp.py), QC-passed PRCP only.
Baseline : each gauge's OWN 2016-2024 climatology for the same time of year (+-15 d).

Everything that is FITTED (the gauge's reporting-day offset, the calibration) is
fitted on one year and scored on the other (2-fold by calendar year) -- no number
here is scored on the data that fitted it.

  python spike.py GEFSDIR GHCNDIR OUT.json [MEMBERDIR]
"""
import os, sys, json, glob, datetime as dt, numpy as np, pandas as pd
GEFS, GHCN, OUTF = sys.argv[1], sys.argv[2], sys.argv[3]
MEMDIR = sys.argv[4] if len(sys.argv) > 4 else None
STEPS = np.arange(6, 841, 6)
NLEAD = 35
SHIFTS = [-24, -18, -12, -6, 0, 6, 12, 18]     # window start, h after 00Z of the obs date
WET = 1.0
rng = np.random.default_rng(1)

# ── stations ────────────────────────────────────────────────────────────────
meta = pd.read_fwf(os.path.join(GHCN, "ghcnd-stations.txt"), colspecs=[(0, 11), (12, 20), (21, 30)],
                   names=["id", "lat", "lon"], header=None)
def load(years):
    fs = [os.path.join(GHCN, f"{y}.prcp.tsv") for y in years]
    df = pd.concat([pd.read_csv(f, sep="\t", names=["id", "d", "v"], dtype={"id": str, "d": str, "v": np.int32}) for f in fs])
    df["v"] = df["v"] / 10.0
    return df
ver = load([2025, 2026])
ver = ver[(ver.d >= "20250101") & (ver.d <= "20261105")]
days_v = pd.date_range("2025-01-01", "2026-11-05")
cov = ver.groupby("id").size() / len(days_v)
cand = cov[cov >= 0.9].index
cl = load(range(2016, 2025)); cl = cl[cl.id.isin(cand)]
covc = cl.groupby("id").size() / (9 * 365.25)
cand = covc[covc >= 0.8].index
m = meta.set_index("id").loc[cand].reset_index()
# thin to one gauge per 2-deg box so the dense US network does not dominate
m["box"] = (np.floor((m.lat + 90) / 2) * 1000 + np.floor((m.lon + 180) / 2)).astype(int)
m = m.sample(frac=1, random_state=1).drop_duplicates("box").sort_values("id").reset_index(drop=True)
ids = list(m.id); NS = len(ids); print("stations", NS, flush=True)
idx = {s: i for i, s in enumerate(ids)}

def matrix(df, days):
    a = np.full((len(days), NS), np.nan, np.float32)
    df = df[df.id.isin(idx)]
    di = pd.to_datetime(df.d, format="%Y%m%d")
    pos = ((di - days[0]).dt.days).values
    ok = (pos >= 0) & (pos < len(days))
    a[pos[ok], df.id.map(idx).values[ok]] = df.v.values[ok]
    return a
OBS = matrix(ver, days_v)                                    # [day, st]
days_c = pd.date_range("2016-01-01", "2024-12-31")
CL = matrix(cl, days_c)

# climatology by day of year, +-15 d window, over 2016-2024
doy_c = days_c.dayofyear.values - 1
def clim_stats():
    wetf = np.zeros((366, NS)); mean = np.zeros((366, NS))
    wk = np.full((len(days_c), NS), np.nan)
    c = np.cumsum(np.nan_to_num(CL), 0); n = np.cumsum(~np.isnan(CL), 0)
    s7 = c[6:] - np.vstack([np.zeros((1, NS)), c[:-7]]); n7 = n[6:] - np.vstack([np.zeros((1, NS)), n[:-7]])
    wk[:len(s7)] = np.where(n7 == 7, s7, np.nan)
    wkm = np.zeros((366, NS)); wkq = np.zeros((366, 2, NS))
    for d in range(366):
        sel = np.abs(((doy_c - d + 183) % 366) - 183) <= 15
        x = CL[sel]
        wetf[d] = np.nanmean(x >= WET, 0) if True else 0
        wetf[d] = np.nansum(x >= WET, 0) / np.maximum(np.sum(~np.isnan(x), 0), 1)
        mean[d] = np.nanmean(x, 0)
        w = wk[sel]; wkm[d] = np.nanmean(w, 0); wkq[d] = np.nanquantile(w, [1/3, 2/3], 0)
    return wetf, mean, wkm, wkq
WETF, MEAN, WKM, WKQ = clim_stats()
print("climatology done", flush=True)

# ── forecasts sampled at the gauges ─────────────────────────────────────────
lat, lon = m.lat.values, m.lon.values % 360
fi = (90 - lat) / 0.5; fj = lon / 0.5
i0 = np.clip(np.floor(fi).astype(int), 0, 359); j0 = np.floor(fj).astype(int) % 720; j1 = (j0 + 1) % 720
wi = fi - i0; wj = fj - np.floor(fj)
def sample(arr):
    a = arr.astype(np.float32)
    return ((1 - wi) * (1 - wj) * a[:, i0, j0] + (1 - wi) * wj * a[:, i0, j1]
            + wi * (1 - wj) * a[:, i0 + 1, j0] + wi * wj * a[:, i0 + 1, j1])
def load_init(path):
    return sample(np.load(path, mmap_mode="r"))             # [140, NS] mm per 6 h

files = sorted(glob.glob(os.path.join(GEFS, "*_avg.npy")))
inits = [pd.Timestamp(os.path.basename(f)[:8]) for f in files]
F6 = np.stack([load_init(f) for f in files])                 # [init, 140, NS]
print("forecasts", F6.shape, flush=True)

def daily(f6, shift):
    """Forecast 24-h totals for obs-days; obs-day k (k=1..) window starts at
    init + (k-1) d + shift h ... must lie inside 0..840 h."""
    c = np.concatenate([np.zeros((f6.shape[0], 1, NS), np.float32), np.cumsum(f6, 1)], 1)   # c[:, t/6]
    out = np.full((f6.shape[0], NLEAD + 1, NS), np.nan, np.float32)
    for k in range(0, NLEAD + 1):
        a = k * 24 + shift; b = a + 24
        if a < 0 or b > 840: continue
        out[:, k] = c[:, b // 6] - c[:, a // 6]
    return out                                               # index k = obs date init+k days
def obs_for(inits_, k):
    di = np.array([(t + pd.Timedelta(days=int(k)) - days_v[0]).days for t in inits_])
    ok = (di >= 0) & (di < len(days_v))
    o = np.full((len(inits_), NS), np.nan, np.float32); o[ok] = OBS[di[ok]]
    return o
def doy_for(inits_, k):
    return np.array([(t + pd.Timedelta(days=int(k))).dayofyear - 1 for t in inits_])

yr = np.array([t.year for t in inits])
# reporting-day offset per gauge, chosen on lead-1/2 correlation in the OTHER year
D = {s: daily(F6, s) for s in SHIFTS}
def best_shift(train):
    sc = []
    for s in SHIFTS:
        r = []
        for k in (1, 2):
            f = D[s][train, k]; o = obs_for([inits[i] for i in np.where(train)[0]], k)
            f = np.where(np.isnan(o), np.nan, f)
            fa = f - np.nanmean(f, 0); oa = o - np.nanmean(o, 0)
            r.append(np.nansum(fa * oa, 0) / np.sqrt(np.nansum(fa**2, 0) * np.nansum(oa**2, 0) + 1e-9))
        sc.append(np.mean(r, 0))
    return np.array(SHIFTS)[np.argmax(np.array(sc), 0)]
shift_by_fold = {y: best_shift(yr != y) for y in (2025, 2026)}

def fc_daily(i, k):                                         # forecast for init i, obs-day k, using held-out shift
    sh = shift_by_fold[yr[i]]
    return np.array([D[s][i, k, j] if True else 0 for j, s in enumerate(sh)], np.float32)
# vectorised version
FD = np.full((len(inits), NLEAD + 1, NS), np.nan, np.float32)
for i in range(len(inits)):
    sh = shift_by_fold[yr[i]]
    for s in SHIFTS:
        sel = sh == s; FD[i, :, sel] = D[s][i][:, sel].T
OD = np.stack([obs_for(inits, k) for k in range(NLEAD + 1)], 1)          # [init, k, NS]
DOY = np.stack([doy_for(inits, k) for k in range(NLEAD + 1)], 1)         # [init, k]
CW = WETF[DOY]                                                          # clim wet prob [init,k,NS]
CM = MEAN[DOY]

def ets(f, o, thr):
    fy, oy = f >= thr, o >= thr
    h = np.sum(fy & oy); fa = np.sum(fy & ~oy); mi = np.sum(~fy & oy); n = f.size
    hr = (h + fa) * (h + mi) / n
    return float((h - hr) / (h + fa + mi - hr)) if (h + fa + mi - hr) > 0 else float("nan")

def logit(p): p = np.clip(p, 1e-3, 1 - 1e-3); return np.log(p / (1 - p))
def fit_logistic(X, y, it=50):
    w = np.zeros(X.shape[1])
    for _ in range(it):
        p = 1 / (1 + np.exp(-X @ w)); g = X.T @ (y - p); H = (X * (p * (1 - p))[:, None]).T @ X + 1e-6 * np.eye(len(w))
        w += np.linalg.solve(H, g)
    return w
def bss(p, y, pc):
    return float(1 - np.mean((p - y) ** 2) / np.mean((pc - y) ** 2))

def boot_ci(fn, groups, n=200):
    """block bootstrap over INITS (a whole forecast is one block); fn gets ROW
    indices, duplicates included."""
    u = np.unique(groups); rows = {g: np.where(groups == g)[0] for g in u}; vals = []
    for _ in range(n):
        pick = rng.choice(u, len(u)); sel = np.concatenate([rows[g] for g in pick])
        vals.append(fn(sel))
    return [float(np.nanpercentile(vals, 2.5)), float(np.nanpercentile(vals, 97.5))]

res = {"stations": NS, "inits": len(inits), "init_range": [str(inits[0].date()), str(inits[-1].date())],
       "wet_threshold_mm": WET, "daily": [], "weekly": []}

# ── DAILY scores by lead ───────────────────────────────────────────────────
for k in range(1, NLEAD + 1):
    f, o, cw, cm = FD[:, k], OD[:, k], CW[:, k], CM[:, k]
    ok = ~np.isnan(f) & ~np.isnan(o) & ~np.isnan(cw)
    if ok.sum() < 1000: continue
    ii = np.broadcast_to(np.arange(len(inits))[:, None], f.shape)
    fo, oo, cwo, cmo, io = f[ok], o[ok], cw[ok], cm[ok], ii[ok]
    yo = (oo >= WET).astype(float)
    # calibrated P(wet): logistic on [1, log1p(f), logit(clim)] fitted on the other year
    p = np.zeros_like(fo)
    for y in (2025, 2026):
        tr = yr[io] != y; te = ~tr
        X = np.c_[np.ones(len(fo)), np.log1p(fo), logit(cwo)]
        w = fit_logistic(X[tr], yo[tr]); p[te] = 1 / (1 + np.exp(-X[te] @ w))
    # calibrated amount: quantile-map forecast onto the observed distribution (other year)
    q = np.linspace(0.01, 0.99, 99); qm = np.zeros_like(fo)
    for y in (2025, 2026):
        tr = yr[io] != y; te = ~tr
        qm[te] = np.interp(fo[te], np.quantile(fo[tr], q), np.quantile(oo[tr], q))
    spear = pd.Series(fo).rank().corr(pd.Series(oo).rank())
    r = {"lead_day": k, "n": int(ok.sum()),
         "obs_wet_freq": float(yo.mean()),
         "ets_1mm_raw": ets(fo, oo, 1.0), "ets_10mm_raw": ets(fo, oo, 10.0),
         "ets_1mm_qm": ets(qm, oo, 1.0), "ets_10mm_qm": ets(qm, oo, 10.0),
         "spearman": float(spear),
         "anomaly_corr_log": float(np.corrcoef(np.log1p(fo) - np.log1p(cmo), np.log1p(oo) - np.log1p(cmo))[0, 1]),
         "bss_wet_calibrated": bss(p, yo, cwo),
         "bss_wet_calibrated_ci95": boot_ci(lambda s: bss(p[s], yo[s], cwo[s]), io) if k in (1, 2, 3, 5, 7, 10, 14, 21, 28, 35) else None,
         "mae_qm": float(np.mean(np.abs(qm - oo))), "mae_clim_mean": float(np.mean(np.abs(cmo - oo))),
         "mae_zero": float(np.mean(np.abs(oo))),
         "hit_rate_wet_p50": float(np.mean((p >= 0.5) == (yo > 0.5))),
         "hit_rate_wet_clim": float(np.mean((cwo >= 0.5) == (yo > 0.5)))}
    res["daily"].append(r); print(k, {a: round(b, 3) for a, b in r.items() if isinstance(b, float)}, flush=True)

# ── WEEKLY totals ───────────────────────────────────────────────────────────
for wkn in range(5):
    ks = range(1 + 7 * wkn, 8 + 7 * wkn)
    f = np.sum([FD[:, k] for k in ks], 0); o = np.sum([OD[:, k] for k in ks], 0)   # nan propagates
    d0 = DOY[:, ks[0]]
    cmw = WKM[d0]; q1, q2 = WKQ[d0][:, 0], WKQ[d0][:, 1]
    ok = ~np.isnan(f) & ~np.isnan(o) & ~np.isnan(cmw) & ~np.isnan(q1)
    ii = np.broadcast_to(np.arange(len(inits))[:, None], f.shape)
    fo, oo, cmo, q1o, q2o, io = f[ok], o[ok], cmw[ok], q1[ok], q2[ok], ii[ok]
    cat_o = (oo > q1o).astype(int) + (oo > q2o)
    # forecast categories: forecast's own terciles (other year), per lead, pooled -> rank-based
    above = np.zeros_like(fo); below = np.zeros_like(fo)
    fa_rel = np.log1p(fo) - np.log1p(cmo)
    for y in (2025, 2026):
        tr = yr[io] != y; te = ~tr
        X = np.c_[np.ones(len(fo)), fa_rel]
        wa = fit_logistic(X[tr], (cat_o[tr] == 2).astype(float)); wb = fit_logistic(X[tr], (cat_o[tr] == 0).astype(float))
        above[te] = 1 / (1 + np.exp(-X[te] @ wa)); below[te] = 1 / (1 + np.exp(-X[te] @ wb))
    near = np.clip(1 - above - below, 0, 1)
    P = np.c_[below, near, above]; P /= P.sum(1, keepdims=True)
    O = np.eye(3)[cat_o]
    rps = np.mean(np.sum((np.cumsum(P, 1) - np.cumsum(O, 1)) ** 2, 1))
    rps_c = np.mean(np.sum((np.cumsum(np.full_like(P, 1/3), 1) - np.cumsum(O, 1)) ** 2, 1))
    hit = np.mean(np.argmax(P, 1) == cat_o)
    acc = np.corrcoef(np.log1p(fo) - np.log1p(cmo), np.log1p(oo) - np.log1p(cmo))[0, 1]
    def rpss_sel(mm):
        a = np.mean(np.sum((np.cumsum(P[mm], 1) - np.cumsum(O[mm], 1)) ** 2, 1))
        b = np.mean(np.sum((np.cumsum(np.full_like(P[mm], 1/3), 1) - np.cumsum(O[mm], 1)) ** 2, 1))
        return 1 - a / b
    fl, ol = np.log1p(fo) - np.log1p(cmo), np.log1p(oo) - np.log1p(cmo)
    la = lat[np.broadcast_to(np.arange(NS)[None, :], f.shape)[ok]]; lo_ = lon[np.broadcast_to(np.arange(NS)[None, :], f.shape)[ok]]
    regions = {"tropics": np.abs(la) < 23.5, "nh_extratropics": la >= 23.5, "sh_extratropics": la <= -23.5,
               "conus": (la > 24) & (la < 50) & (lo_ > 235) & (lo_ < 294)}
    reg = {}
    for nm, rm in regions.items():
        if rm.sum() < 500: continue
        reg[nm] = {"n": int(rm.sum()), "anomaly_corr_log": float(np.corrcoef(fl[rm], ol[rm])[0, 1]), "rpss_tercile": float(rpss_sel(np.where(rm)[0]))}
    r = {"week": wkn + 1, "regions": reg,
         "anomaly_corr_ci95": boot_ci(lambda s_: np.corrcoef(fl[s_], ol[s_])[0, 1], io), "days": f"{ks[0]}-{ks[-1]}", "n": int(ok.sum()),
         "anomaly_corr_log": float(acc), "spearman_total": float(pd.Series(fo).rank().corr(pd.Series(oo).rank())),
         "rpss_tercile": float(1 - rps / rps_c), "rpss_ci95": boot_ci(rpss_sel, io),
         "tercile_hit_rate": float(hit), "tercile_hit_rate_chance": 1/3,
         "mae_total_raw": float(np.mean(np.abs(fo - oo))), "mae_total_clim": float(np.mean(np.abs(cmo - oo)))}
    res["weekly"].append(r); print(r, flush=True)

# ── PERFECT-MODEL CEILING (MEMDIR): one member plays the truth, the mean of the
# others is the forecast. Signal/noise split gives the infinite-ensemble limit.
if MEMDIR:
    mf = sorted(glob.glob(os.path.join(MEMDIR, "*.npy")))
    byinit = {}
    for f_ in mf:
        d_, mm_ = os.path.basename(f_)[:-4].split("_"); byinit.setdefault(d_, []).append(f_)
    byinit = {d_: v for d_, v in byinit.items() if len(v) >= 5}
    pm = {"inits": len(byinit), "members_per_init": int(np.median([len(v) for v in byinit.values()])), "daily": [], "weekly": []}
    E = {}
    for d_, fs_ in byinit.items():
        e = np.stack([daily(sample(np.load(f_, mmap_mode="r"))[None], 0)[0] for f_ in fs_])   # [mem, k, NS]
        E[d_] = (e, np.array([(pd.Timestamp(d_) + pd.Timedelta(days=k)).dayofyear - 1 for k in range(NLEAD + 1)]))
    def ceiling(get):           # get(e, doy) -> anomaly array [mem, NS]
        xs = [get(e, dd) for e, dd in E.values()]
        M = xs[0].shape[0]
        a = np.concatenate([x for x in xs], 1)                      # [mem, cases]
        a = a[:, ~np.any(np.isnan(a), 0)]
        noise = np.mean(np.var(a, 0, ddof=1)); em = a.mean(0); sig = max(np.var(em, ddof=1) - noise / M, 0)
        # actual leave-one-out score with M-1 member mean
        r = np.mean([np.corrcoef(a[j], np.delete(a, j, 0).mean(0))[0, 1] for j in range(M)])
        return {"r_loo_mean_of_others": float(r), "r_infinite_ensemble": float(np.sqrt(sig / (sig + noise))),
                "signal_to_noise": float(sig / noise), "cases": int(a.shape[1])}
    for k in (1, 2, 3, 5, 7, 10, 14, 21, 28):
        x = ceiling(lambda e, dd: np.log1p(e[:, k]) - np.log1p(MEAN[dd[k]]))
        x["lead_day"] = k; pm["daily"].append(x); print("PM day", x, flush=True)
    for wkn in range(4):
        ks = list(range(1 + 7 * wkn, 8 + 7 * wkn))
        x = ceiling(lambda e, dd: np.log1p(e[:, ks].sum(1)) - np.log1p(WKM[dd[ks[0]]]))
        x["week"] = wkn + 1; pm["weekly"].append(x); print("PM week", x, flush=True)
    res["perfect_model"] = pm

res["shift_hist"] = {str(s): int(np.sum(shift_by_fold[2025] == s)) for s in SHIFTS}
json.dump(res, open(OUTF, "w"), indent=1)
print("wrote", OUTF)
