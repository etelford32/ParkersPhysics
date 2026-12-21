"""ECMWF vs GEFS vs both: the rain bake-off (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md §8 P4).

Same test as spike.py, same gauges, same rules — only the forecast changes:
  G   GEFS v12 published 31-member mean           (fetch_gefs.py ... avg)
  E   ECMWF IFS ensemble, mean of its 50 perturbed members (fetch_ecmwf.py)
  B   the two means averaged, equal weight         (nothing fitted)
  GE  both as separate predictors in the logistic  (the weights are fitted)
Every probability is calibrated by the SAME logistic the shipped product uses
(spike.py: [1, log1p(f), logit(normal)]; GE adds a second log1p term), fitted on
one calendar year and scored on the other. The gauge's reporting-day offset is
chosen ONCE, from GEFS on the other year (as spike.py does), and used for every
model — it is a property of the gauge, not of the forecast, so no model is
handed an offset tuned to itself.

ECMWF open data runs to 360 h, so this covers days 1-13 (every reporting offset
fits inside 360 h; day 14 does not for gauges that report after 00Z) and two
weekly windows: days 1-7 and days 8-13 (6 days, said so).

Station selection, normals and sampling are COPIED from spike.py so the G column
reproduces the published spike (BSS day 1 0.387 pooled) — that is this script's
check that it is scoring the same thing; it says so if it does not.

Paired 95 % intervals are a block bootstrap over inits on the DIFFERENCE
(model - GEFS): one forecast date is one block for both models.

  python bakeoff.py GEFSDIR ECMWFDIR GHCNDIR OUT.json
"""
import os, sys, json, glob, numpy as np, pandas as pd
GEFS, ECM, GHCN, OUTF = sys.argv[1:5]
NB = 60                                   # 6-h buckets 0-360 h
NLEAD = 13
SHIFTS = [-24, -18, -12, -6, 0, 6, 12, 18]
WET, HEAVY = 1.0, 10.0
rng = np.random.default_rng(1)

# ── stations (spike.py, verbatim in effect) ────────────────────────────────
meta = pd.read_fwf(os.path.join(GHCN, "ghcnd-stations.txt"), colspecs=[(0, 11), (12, 20), (21, 30)],
                   names=["id", "lat", "lon"], header=None)
def load(years):
    df = pd.concat([pd.read_csv(os.path.join(GHCN, f"{y}.prcp.tsv"), sep="\t", names=["id", "d", "v"],
                                dtype={"id": str, "d": str, "v": np.int32}) for y in years])
    df["v"] = df["v"] / 10.0
    return df
ver = load([2025, 2026]); ver = ver[(ver.d >= "20250101") & (ver.d <= "20261105")]
days_v = pd.date_range("2025-01-01", "2026-11-05")
cov = ver.groupby("id").size() / len(days_v)
cand = cov[cov >= 0.9].index
cl = load(range(2016, 2025)); cl = cl[cl.id.isin(cand)]
covc = cl.groupby("id").size() / (9 * 365.25)
cand = covc[covc >= 0.8].index
m = meta.set_index("id").loc[cand].reset_index()
m["box"] = (np.floor((m.lat + 90) / 2) * 1000 + np.floor((m.lon + 180) / 2)).astype(int)
m = m.sample(frac=1, random_state=1).drop_duplicates("box").sort_values("id").reset_index(drop=True)
ids = list(m.id); NS = len(ids); idx = {s: i for i, s in enumerate(ids)}
print("stations", NS, flush=True)

def matrix(df, days):
    a = np.full((len(days), NS), np.nan, np.float32)
    df = df[df.id.isin(idx)]
    pos = ((pd.to_datetime(df.d, format="%Y%m%d") - days[0]).dt.days).values
    ok = (pos >= 0) & (pos < len(days))
    a[pos[ok], df.id.map(idx).values[ok]] = df.v.values[ok]
    return a
OBS = matrix(ver, days_v)
days_c = pd.date_range("2016-01-01", "2024-12-31"); CL = matrix(cl, days_c); doy_c = days_c.dayofyear.values - 1
WETF = np.zeros((366, NS)); MEAN = np.zeros((366, NS)); HVF = np.zeros((366, NS))
wk = np.full((len(days_c), NS), np.nan)
c = np.cumsum(np.nan_to_num(CL), 0); n = np.cumsum(~np.isnan(CL), 0)
def runsum(L):
    s = c[L - 1:] - np.vstack([np.zeros((1, NS)), c[:-L]]); k = n[L - 1:] - np.vstack([np.zeros((1, NS)), n[:-L]])
    out = np.full((len(days_c), NS), np.nan); out[:len(s)] = np.where(k == L, s, np.nan); return out
W7, W6 = runsum(7), runsum(6)
WKQ = {7: np.zeros((366, 2, NS)), 6: np.zeros((366, 2, NS))}; WKM = {7: np.zeros((366, NS)), 6: np.zeros((366, NS))}
for d in range(366):
    sel = np.abs(((doy_c - d + 183) % 366) - 183) <= 15
    x = CL[sel]; nn = np.maximum(np.sum(~np.isnan(x), 0), 1)
    WETF[d] = np.nansum(x >= WET, 0) / nn; HVF[d] = np.nansum(x >= HEAVY, 0) / nn; MEAN[d] = np.nanmean(x, 0)
    for L, Wl in ((7, W7), (6, W6)):
        w = Wl[sel]; WKM[L][d] = np.nanmean(w, 0); WKQ[L][d] = np.nanquantile(w, [1/3, 2/3], 0)
print("climatology done", flush=True)

# ── forecasts at the gauges ────────────────────────────────────────────────
lat, lon = m.lat.values, m.lon.values % 360
fi = (90 - lat) / 0.5; fj = lon / 0.5
i0 = np.clip(np.floor(fi).astype(int), 0, 359); j0 = np.floor(fj).astype(int) % 720; j1 = (j0 + 1) % 720
wi = fi - i0; wj = fj - np.floor(fj)
def sample(arr):
    a = arr[:NB].astype(np.float32)
    return ((1 - wi) * (1 - wj) * a[:, i0, j0] + (1 - wi) * wj * a[:, i0, j1]
            + wi * (1 - wj) * a[:, i0 + 1, j0] + wi * wj * a[:, i0 + 1, j1])
dates = sorted(set(os.path.basename(f)[:8] for f in glob.glob(os.path.join(GEFS, "*_avg.npy")))
             & set(os.path.basename(f)[:8] for f in glob.glob(os.path.join(ECM, "*_ens.npy"))))
inits = [pd.Timestamp(d) for d in dates]
FG = np.stack([sample(np.load(os.path.join(GEFS, f"{d}_avg.npy"), mmap_mode="r")) for d in dates])
FE = np.stack([sample(np.load(os.path.join(ECM, f"{d}_ens.npy"), mmap_mode="r")) for d in dates])
print("inits", len(inits), "both models", FG.shape, FE.shape, flush=True)
yr = np.array([t.year for t in inits])

def daily(f6, shift):
    cc = np.concatenate([np.zeros((f6.shape[0], 1, NS), np.float32), np.cumsum(f6, 1)], 1)
    out = np.full((f6.shape[0], NLEAD + 1, NS), np.nan, np.float32)
    for k in range(NLEAD + 1):
        a = k * 24 + shift; b = a + 24
        if a < 0 or b > NB * 6: continue
        out[:, k] = cc[:, b // 6] - cc[:, a // 6]
    return out
def obs_for(k):
    di = np.array([(t + pd.Timedelta(days=int(k)) - days_v[0]).days for t in inits])
    ok = (di >= 0) & (di < len(days_v)); o = np.full((len(inits), NS), np.nan, np.float32); o[ok] = OBS[di[ok]]
    return o
DG = {s: daily(FG, s) for s in SHIFTS}; DE = {s: daily(FE, s) for s in SHIFTS}
def best_shift(train):                       # from GEFS only, the other year (spike.py's rule)
    sc = []
    for s in SHIFTS:
        r = []
        for k in (1, 2):
            f = DG[s][train, k]; o = obs_for(k)[train]
            f = np.where(np.isnan(o), np.nan, f); fa = f - np.nanmean(f, 0); oa = o - np.nanmean(o, 0)
            r.append(np.nansum(fa * oa, 0) / np.sqrt(np.nansum(fa**2, 0) * np.nansum(oa**2, 0) + 1e-9))
        sc.append(np.mean(r, 0))
    return np.array(SHIFTS)[np.argmax(np.array(sc), 0)]
shift_by_fold = {y: best_shift(yr != y) for y in (2025, 2026)}
def apply_shift(D):
    out = np.full((len(inits), NLEAD + 1, NS), np.nan, np.float32)
    for i in range(len(inits)):
        sh = shift_by_fold[yr[i]]
        for s in SHIFTS:
            sel = sh == s; out[i, :, sel] = D[s][i][:, sel].T
    return out
G, E = apply_shift(DG), apply_shift(DE)
O = np.stack([obs_for(k) for k in range(NLEAD + 1)], 1)
DOY = np.stack([np.array([(t + pd.Timedelta(days=k)).dayofyear - 1 for t in inits]) for k in range(NLEAD + 1)], 1)

def logit(p): p = np.clip(p, 1e-3, 1 - 1e-3); return np.log(p / (1 - p))
def fit_logistic(X, y, it=50):
    w = np.zeros(X.shape[1])
    for _ in range(it):
        p = 1 / (1 + np.exp(-X @ w)); g = X.T @ (y - p); H = (X * (p * (1 - p))[:, None]).T @ X + 1e-6 * np.eye(len(w))
        w += np.linalg.solve(H, g)
    return w
def oos(X, y, io, zones=None):
    """2-fold by year; with zones, a separate fit per latitude zone (the shipped rule)."""
    p = np.zeros(len(y)); groups = [np.ones(len(y), bool)] if zones is None else zones
    for zm in groups:
        for yy in (2025, 2026):
            tr = zm & (yr[io] != yy); te = zm & (yr[io] == yy)
            if te.sum() == 0: continue
            w = fit_logistic(X[tr], y[tr]); p[te] = 1 / (1 + np.exp(-X[te] @ w))
    return p
def bss(p, y, pc): return float(1 - np.mean((p - y) ** 2) / np.mean((pc - y) ** 2))
def paired_ci(fn, io, n=400):
    u = np.unique(io); rows = {g: np.where(io == g)[0] for g in u}; v = []
    for _ in range(n):
        sel = np.concatenate([rows[g] for g in rng.choice(u, len(u))]); v.append(fn(sel))
    return [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))]

res = {"what": "rain bake-off: GEFS mean vs ECMWF ENS mean vs both, at rain gauges, out of sample by year",
       "stations": NS, "inits": len(inits), "init_range": [dates[0], dates[-1]],
       "note": "G must reproduce spike.py's pooled day-1 BSS 0.387 (results-2026-12-01.json)", "daily": [], "weekly": []}
MODELS = ["G", "E", "B", "GE"]
for k in range(1, NLEAD + 1):
    g, e, o, cw, ch, cm = G[:, k], E[:, k], O[:, k], WETF[DOY[:, k]], HVF[DOY[:, k]], MEAN[DOY[:, k]]
    ok = ~np.isnan(g) & ~np.isnan(e) & ~np.isnan(o)
    io = np.broadcast_to(np.arange(len(inits))[:, None], g.shape)[ok]
    la = np.broadcast_to(lat[None, :], g.shape)[ok]
    zones = [np.abs(la) < 23.5, la >= 23.5, la <= -23.5]
    g, e, o, cw, ch, cm = g[ok], e[ok], o[ok], cw[ok], ch[ok], cm[ok]
    one = np.ones(len(o))
    X = {"G": np.c_[one, np.log1p(g), logit(cw)], "E": np.c_[one, np.log1p(e), logit(cw)],
         "B": np.c_[one, np.log1p((g + e) / 2), logit(cw)], "GE": np.c_[one, np.log1p(g), np.log1p(e), logit(cw)]}
    Xh = {kk: np.c_[v[:, :-1], logit(ch)] for kk, v in X.items()}
    yw, yh = (o >= WET).astype(float), (o >= HEAVY).astype(float)
    row = {"lead_day": k, "n": int(len(o)), "obs_wet_freq": float(yw.mean())}
    P = {}
    for mname in MODELS:
        pw = oos(X[mname], yw, io); pz = oos(X[mname], yw, io, zones); ph = oos(Xh[mname], yh, io)
        P[mname] = (pw, pz, ph)
        f = {"G": g, "E": e, "B": (g + e) / 2}.get(mname)
        row[mname] = {"bss_wet": bss(pw, yw, cw), "bss_wet_zoned": bss(pz, yw, cw),
                      "bss_heavy": bss(ph, yh, ch),
                      "anomaly_corr_log": None if f is None else float(np.corrcoef(np.log1p(f) - np.log1p(cm), np.log1p(o) - np.log1p(cm))[0, 1])}
    for mname in ("E", "B", "GE"):
        pm_, pg_ = P[mname][1], P["G"][1]
        row[mname]["minus_G_zoned"] = row[mname]["bss_wet_zoned"] - row["G"]["bss_wet_zoned"]
        row[mname]["minus_G_zoned_ci95"] = paired_ci(lambda s: bss(pm_[s], yw[s], cw[s]) - bss(pg_[s], yw[s], cw[s]), io)
    res["daily"].append(row)
    print(k, {mn: (round(row[mn]["bss_wet_zoned"], 3), row[mn].get("anomaly_corr_log") and round(row[mn]["anomaly_corr_log"], 3)) for mn in MODELS},
          {mn: [round(x, 3) for x in row[mn]["minus_G_zoned_ci95"]] for mn in ("E", "B", "GE")}, flush=True)

# ── weekly windows: days 1-7 and days 8-13 ────────────────────────────────
for name, ks, L in (("days 1-7", range(1, 8), 7), ("days 8-13", range(8, 14), 6)):
    ks = list(ks)
    g = np.sum([G[:, k] for k in ks], 0); e = np.sum([E[:, k] for k in ks], 0); o = np.sum([O[:, k] for k in ks], 0)
    d0 = DOY[:, ks[0]]; cmw = WKM[L][d0]; q1, q2 = WKQ[L][d0][:, 0], WKQ[L][d0][:, 1]
    ok = ~np.isnan(g) & ~np.isnan(e) & ~np.isnan(o) & ~np.isnan(q1) & ~np.isnan(cmw)
    io = np.broadcast_to(np.arange(len(inits))[:, None], g.shape)[ok]
    g, e, o, cmw, q1, q2 = g[ok], e[ok], o[ok], cmw[ok], q1[ok], q2[ok]
    cat = (o > q1).astype(int) + (o > q2); Oc = np.eye(3)[cat]
    one = np.ones(len(o))
    feats = {"G": [np.log1p(g) - np.log1p(cmw)], "E": [np.log1p(e) - np.log1p(cmw)],
             "B": [np.log1p((g + e) / 2) - np.log1p(cmw)], "GE": [np.log1p(g) - np.log1p(cmw), np.log1p(e) - np.log1p(cmw)]}
    row = {"window": name, "n": int(len(o))}; RP = {}
    for mname, fs in feats.items():
        Xw = np.c_[one, *fs]
        ab, be = oos(Xw, (cat == 2).astype(float), io), oos(Xw, (cat == 0).astype(float), io)
        Pp = np.c_[be, np.clip(1 - ab - be, 0, 1), ab]; Pp /= Pp.sum(1, keepdims=True)
        rps = np.sum((np.cumsum(Pp, 1) - np.cumsum(Oc, 1)) ** 2, 1)
        rpc = np.sum((np.cumsum(np.full_like(Pp, 1/3), 1) - np.cumsum(Oc, 1)) ** 2, 1)
        RP[mname] = (rps, rpc)
        row[mname] = {"rpss": float(1 - rps.mean() / rpc.mean()),
                      "anomaly_corr_log": None if mname == "GE" else float(np.corrcoef(fs[0], np.log1p(o) - np.log1p(cmw))[0, 1])}
    for mname in ("E", "B", "GE"):
        a_, b_ = RP[mname][0], RP["G"][0]; c_ = RP["G"][1]
        row[mname]["minus_G"] = row[mname]["rpss"] - row["G"]["rpss"]
        row[mname]["minus_G_ci95"] = paired_ci(lambda s: (1 - a_[s].mean() / c_[s].mean()) - (1 - b_[s].mean() / c_[s].mean()), io)
    res["weekly"].append(row); print(name, {mn: round(row[mn]["rpss"], 4) for mn in MODELS},
                                     {mn: [round(x, 4) for x in row[mn]["minus_G_ci95"]] for mn in ("E", "B", "GE")}, flush=True)

g1 = res["daily"][0]["G"]["bss_wet"]
res["reproduces_spike_day1"] = {"G_pooled_bss_day1": g1, "spike": 0.387, "ok": abs(g1 - 0.387) < 0.01}
print("G day-1 pooled BSS", round(g1, 4), "vs spike 0.387", "OK" if res["reproduces_spike_day1"]["ok"] else "DOES NOT REPRODUCE", flush=True)
json.dump(res, open(OUTF, "w"), indent=1); print("wrote", OUTF)
