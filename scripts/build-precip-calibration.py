"""Bake the precipitation-outlook calibration (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md P1).

    python3 scripts/build-precip-calibration.py RFDIR GEFSDIR GHCNDIR [ECMWFDIR] [--check]

RFDIR    the GEFS v12 REFORECAST at the reforecast-era gauges:
         scripts/precip_skill_spike/reforecast_stations.py -> stations.npy/.txt, obs.npy
         scripts/precip_skill_spike/fetch_reforecast.py    -> fc/YYYYMMDD.npy
         (float16 [5 members, 140 six-hour buckets, NS] mm; Wednesday 00Z inits 2000-2019)
GEFSDIR  the spike's OPERATIONAL GEFS v12 ensemble-mean grids (fetch_gefs.py:
         YYYYMMDD_avg.npy, float16 [140, 361, 720] mm per 6 h), 92 weekly inits 2025-26
GHCNDIR  the GHCN-Daily extracts (ghcn_prcp.py) + ghcnd-stations.txt
ECMWFDIR (optional) the ECMWF IFS ensemble's 50-member-mean grids for the same inits
         (scripts/precip_skill_spike/fetch_ecmwf.py: YYYYMMDD_ens.npy, float16
         [60, 361, 720] mm per 6 h to 360 h). With it, the operational set is the inits
         BOTH models have, and ECMWF is a THIRD candidate (below).

Writes
  data/precip/calibration.json                  the coefficients js/precip-outlook.js evaluates
  tests/fixtures/precip/calibration-check.json  inputs + THIS script's outputs (the JS gate)

THE MODEL (unchanged in form from slice 1 — js/precip-outlook.js evaluates exactly this):
  daily P(>=1 mm), P(>=10 mm) = sigma(w . [1, log1p(ensemble-mean daily total),
  logit(the place's normal frequency)]), per lead day, per latitude zone where the
  zone split wins out of sample; the daily amount is a quantile map; weekly terciles
  are two logistics on log1p(ens week) - log1p(normal week mean).

TWO CANDIDATE TRAINING SETS, AND HOW ONE IS CHOSEN (per lead day and per week):
  "reforecast"   20 years (2000-2019) of the reforecast's 5-member mean at ~1460
                 long-record gauges. Its own skill is 4-FOLD OUT OF SAMPLE by 5-year
                 block — the normals, the gauge's reporting-day offset and every fit
                 come from the other 15 years.
  "operational"  slice 1: 2025-26 operational 31-member mean at 837 gauges, 2-fold by
                 calendar year.
  The product runs on OPERATIONAL forecasts, so the deciding score is each candidate
  on the 2025-26 operational pairs, both out of sample there: the reforecast fit never
  saw them; the operational fit is the 2-fold score. The better one per lead/week
  ships and the skill_oos stored beside it is that operational-era score (the
  reforecast's own 20-year score is kept in skill_reforecast). Choosing by the same
  numbers that are reported is a mild optimism; both candidates' numbers are stored
  so it can be judged.
  "ecmwf"        (with ECMWFDIR) the ECMWF ensemble mean at the same operational gauges,
                 inits and reporting offsets (chosen from GEFS, as the bake-off did),
                 2-fold by calendar year — the same score as "operational". It is
                 offered for lead days 1-13 and week 1 only: ECMWF open data stops at
                 360 h, so a local day 14 is not inside it everywhere. When it wins, the
                 better GEFS candidate is kept beside it as `fallback` (its coefficients,
                 amount map and its OWN out-of-sample skill) so a reader with no ECMWF
                 run can still be answered — on GEFS, and saying so. `forecast` names
                 the model a row's coefficients were fitted on.
  A member-SPREAD term (share of the 5 members >= 1 mm) is MEASURED on the reforecast
  only (skill_reforecast.spread_gain_oos) and NOT shipped: nothing at inference
  supplies members yet.

--check re-fits from the same inputs and fails unless both outputs are reproduced
exactly (the inputs are identified by a digest of the arrays read, so a moved input is
reported as such rather than as drift).
"""
import os, sys, json, glob, hashlib, numpy as np, pandas as pd
from precip_climatology import climatology, WET, HEAVY   # ONE copy, shared with build-precip-normals.py

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
CHECK = "--check" in sys.argv
if len(ARGS) not in (3, 4):
    sys.exit(__doc__)
RF, GEFS, GHCN = ARGS[:3]
ECM = ARGS[3] if len(ARGS) == 4 else None
ECMWF_MAX_LEAD = 13                 # every reporting offset's day fits inside 360 h
ECMWF_WEEKS = (1,)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "precip", "calibration.json")
FIX = os.path.join(ROOT, "tests", "fixtures", "precip", "calibration-check.json")

STEPS_H = 840
NLEAD = 35
DAILY_LEADS = range(1, 11)          # the product shows NO daily values past day 10 (plan §5)
SKILL_LEADS = range(1, 15)          # skill is recorded a little further, to show where it ends
WEEKS = range(1, 5)
SHIFTS = [-24, -18, -12, -6, 0, 6, 12, 18]
QGRID = np.round(np.linspace(0.01, 0.99, 99), 2)
ZONES = {"tropics": (-23.5, 23.5), "nh_extratropics": (23.5, 90.1), "sh_extratropics": (-90.1, -23.5)}
TILT_STEPS = [0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70]
TILT_HIT_TARGET = 0.50   # the called tercile right at least half the time (chance is a third)
TILT_SHARE_MIN = 0.05    # ... on at least one week in twenty, or the headline is a rarity, not a rule
RF_FOLDS = [(2000, 2004), (2005, 2009), (2010, 2014), (2015, 2019)]


# ── shared machinery ─────────────────────────────────────────────────────────
def logit(p):
    p = np.clip(p, 1e-3, 1 - 1e-3); return np.log(p / (1 - p))
def sigm(z): return 1 / (1 + np.exp(-z))
def fit_logistic(X, y, it=60):
    w = np.zeros(X.shape[1])
    for _ in range(it):
        p = sigm(X @ w); g = X.T @ (y - p)
        H = (X * (p * (1 - p))[:, None]).T @ X + 1e-6 * np.eye(len(w))
        step = np.linalg.solve(H, g); w += step
        if np.max(np.abs(step)) < 1e-12: break
    return w
def brier_ss(p, y, pc): return float(1 - np.mean((p - y) ** 2) / np.mean((pc - y) ** 2))
def zone_of(la):
    return np.select([np.abs(la) < 23.5, la >= 23.5], ["tropics", "nh_extratropics"], "sh_extratropics")
def X_of(f, clim): return np.c_[np.ones(len(f)), np.log1p(f), logit(clim)]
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


def daily(f6, shift):
    """6-h buckets [N, 140, S] -> calendar-day totals [N, NLEAD+1, S] for ONE shift."""
    cc = np.concatenate([np.zeros((f6.shape[0], 1, f6.shape[2]), np.float32), np.cumsum(f6, 1, dtype=np.float32)], 1)
    out = np.full((f6.shape[0], NLEAD + 1, f6.shape[2]), np.nan, np.float32)
    for k in range(NLEAD + 1):
        a = k * 24 + shift; b = a + 24
        if 0 <= a and b <= STEPS_H:
            out[:, k] = cc[:, b // 6] - cc[:, a // 6]
    return out


class Data:
    """One verification set: forecasts at gauges + truth + per-gauge reporting shift."""
    def __init__(self, F6, inits, OBS, obs_day0, lat, members=None):
        self.inits, self.lat, self.members = inits, lat, members
        self.NS = F6.shape[2]
        self.year = np.array([t.year for t in inits])
        self.D = {s: daily(F6, s) for s in SHIFTS}
        di = np.array([[(t + pd.Timedelta(days=k) - obs_day0).days for k in range(NLEAD + 1)] for t in inits])
        ok = (di >= 0) & (di < len(OBS))
        self.OD = np.full((len(inits), NLEAD + 1, self.NS), np.nan, np.float32)
        self.OD[ok] = OBS[di[ok]]
        self.DOY = np.stack([[(t + pd.Timedelta(days=k)).dayofyear - 1 for t in inits] for k in range(NLEAD + 1)], 1)

    def best_shift(self, train):
        sc = []
        for s in SHIFTS:
            r = []
            for k in (1, 2):
                f = self.D[s][train, k]; o = self.OD[train, k]; f = np.where(np.isnan(o), np.nan, f)
                fa = f - np.nanmean(f, 0); oa = o - np.nanmean(o, 0)
                r.append(np.nansum(fa * oa, 0) / np.sqrt(np.nansum(fa ** 2, 0) * np.nansum(oa ** 2, 0) + 1e-9))
            sc.append(np.mean(r, 0))
        return np.array(SHIFTS)[np.argmax(np.array(sc), 0)]

    def assemble(self, shift_of_init, members=True):
        """Daily ensemble-mean totals [I, NLEAD+1, NS] and, with members, the share of
        members >= WET at the same shift."""
        FD = np.full((len(self.inits), NLEAD + 1, self.NS), np.nan, np.float32)
        WF = None if self.members is None or not members else np.full_like(FD, np.nan)
        for i in range(len(self.inits)):
            sh = shift_of_init(i)
            for s in SHIFTS:
                sel = sh == s
                if not sel.any(): continue
                FD[i, :, sel] = self.D[s][i][:, sel].T
                if WF is not None:
                    dm = daily(self.members[i][:, :, sel].astype(np.float32), s)   # [5, NLEAD+1, nsel]
                    WF[i, :, sel] = np.mean(dm >= WET, 0).T
        return FD, WF


class Pairs(dict):
    """Flattened pairs at one lead; .lat is the gauge latitudes their 's' indexes."""
    def sub(self, m):
        p = Pairs({k: v[m] for k, v in self.items()}); p.lat = self.lat; return p


def daily_pairs(dat, FD, WF, clim_of, k):
    """(forecast, obs, normals, init idx, station idx[, wet share]) at lead k.
    clim_of(i) -> the climatology dict for init i (fold-specific)."""
    f, o, d = FD[:, k], dat.OD[:, k], dat.DOY[:, k]
    cw = np.stack([clim_of(i)["wet"][d[i]] for i in range(len(dat.inits))])
    ch = np.stack([clim_of(i)["heavy"][d[i]] for i in range(len(dat.inits))])
    mn = np.stack([clim_of(i)["mean"][d[i]] for i in range(len(dat.inits))])
    ok = ~np.isnan(f) & ~np.isnan(o)
    ii = np.broadcast_to(np.arange(len(dat.inits))[:, None], f.shape)
    ss = np.broadcast_to(np.arange(dat.NS)[None, :], f.shape)
    r = Pairs({"f": f[ok], "o": o[ok], "cw": cw[ok], "ch": ch[ok], "mn": mn[ok], "i": ii[ok], "s": ss[ok]})
    if WF is not None: r["wf"] = WF[:, k][ok]
    r.lat = dat.lat
    return r


def weekly_pairs(dat, FD, clim_of, w):
    ks = range(1 + 7 * (w - 1), 8 + 7 * (w - 1))
    f = np.sum([FD[:, k] for k in ks], 0); o = np.sum([dat.OD[:, k] for k in ks], 0); d0 = dat.DOY[:, ks[0]]
    cm = np.stack([clim_of(i)["wkm"][d0[i]] for i in range(len(dat.inits))])
    q = np.stack([clim_of(i)["wkq"][d0[i]] for i in range(len(dat.inits))])
    q1, q2 = q[:, 0], q[:, 1]
    ok = ~np.isnan(f) & ~np.isnan(o) & ~np.isnan(cm) & ~np.isnan(q1)
    ii = np.broadcast_to(np.arange(len(dat.inits))[:, None], f.shape)
    ss = np.broadcast_to(np.arange(dat.NS)[None, :], f.shape)
    cat = (o > q1).astype(int) + (o > q2)
    return f[ok], cm[ok], cat[ok], ii[ok], ss[ok]


def fit_daily(pr, zoned, which):
    yv = (pr["o"] >= (WET if which == "wet" else HEAVY)).astype(float)
    X = X_of(pr["f"], pr["cw" if which == "wet" else "ch"])
    if not zoned: return {"all": fit_logistic(X, yv)}
    z = zone_of(pr.lat[pr["s"]])
    return {zn: fit_logistic(X[z == zn], yv[z == zn]) for zn in ZONES}
def predict_daily(coef, pr, which):
    X = X_of(pr["f"], pr["cw" if which == "wet" else "ch"])
    if "all" in coef: return sigm(X @ coef["all"])
    z = zone_of(pr.lat[pr["s"]]); p = np.zeros(len(X))
    for zn, w in coef.items(): p[z == zn] = sigm(X[z == zn] @ w)
    return p


# ── 1. the reforecast ────────────────────────────────────────────────────────
rf_ids = open(os.path.join(RF, "stations.txt")).read().split()
rf_st = np.load(os.path.join(RF, "stations.npy")); rf_lat = rf_st[:, 0]
rf_obs = np.load(os.path.join(RF, "obs.npy"))
rf_days = pd.date_range("2000-01-01", "2019-12-31")
assert rf_obs.shape == (len(rf_days), len(rf_ids)) and rf_st.shape == (len(rf_ids), 2)
files = sorted(glob.glob(os.path.join(RF, "fc", "*.npy")))
rf_inits = [pd.Timestamp(os.path.basename(f)[:8]) for f in files]
RM = np.stack([np.load(f) for f in files])                       # [I, 5, 140, NS] float16
RF6 = RM.mean(1, dtype=np.float32)
print("reforecast", RM.shape, flush=True)
rf = Data(RF6, rf_inits, rf_obs, rf_days[0], rf_lat, members=RM)
del RF6
fold_of = np.array([next(n for n, (a, b) in enumerate(RF_FOLDS) if a <= y <= b) for y in rf.year])
CL_ALL = climatology(rf_obs, rf_days, rf.NS)
CL_FOLD = []
for a, b in RF_FOLDS:
    keep = (rf_days.year < a) | (rf_days.year > b)
    CL_FOLD.append(climatology(rf_obs[keep], rf_days[keep], rf.NS))
print("reforecast climatology done", flush=True)
SH_RF_ALL = rf.best_shift(np.ones(len(rf_inits), bool))
SH_RF_FOLD = [rf.best_shift(fold_of != n) for n in range(len(RF_FOLDS))]
RFD_ALL, _ = rf.assemble(lambda i: SH_RF_ALL, members=False)
RFD_OOS, RWF_OOS = rf.assemble(lambda i: SH_RF_FOLD[fold_of[i]])
print("reforecast assembled", flush=True)

# ── 2. the operational archive (slice 1's data, unchanged) ───────────────────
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
op_ids = list(m.id); op_idx = {s: i for i, s in enumerate(op_ids)}
op_lat, op_lon = m.lat.values, m.lon.values % 360
def matrix(df, days):
    a = np.full((len(days), len(op_ids)), np.nan, np.float32)
    df = df[df.id.isin(op_idx)]
    pos = ((pd.to_datetime(df.d, format="%Y%m%d") - days[0]).dt.days).values
    ok = (pos >= 0) & (pos < len(days))
    a[pos[ok], df.id.map(op_idx).values[ok]] = df.v.values[ok]
    return a
OP_OBS = matrix(ver, days_v)
days_c = pd.date_range("2016-01-01", "2024-12-31")
OP_CL = climatology(matrix(cl, days_c), days_c, len(op_ids))
del ver, cl
fi = (90 - op_lat) / 0.5; fj = op_lon / 0.5
i0 = np.clip(np.floor(fi).astype(int), 0, 359); j0 = np.floor(fj).astype(int) % 720; j1 = (j0 + 1) % 720
wi = fi - i0; wj = fj - np.floor(fj)
def sample(a):
    a = a.astype(np.float32)
    return ((1 - wi) * (1 - wj) * a[:, i0, j0] + (1 - wi) * wj * a[:, i0, j1]
            + wi * (1 - wj) * a[:, i0 + 1, j0] + wi * wj * a[:, i0 + 1, j1])
op_files = sorted(glob.glob(os.path.join(GEFS, "*_avg.npy")))
if ECM:   # the operational set is the inits BOTH models have, so every candidate is scored on the same pairs
    have = {os.path.basename(f)[:8] for f in glob.glob(os.path.join(ECM, "*_ens.npy"))}
    op_files = [f for f in op_files if os.path.basename(f)[:8] in have]
op_inits = [pd.Timestamp(os.path.basename(f)[:8]) for f in op_files]
OF6 = np.stack([sample(np.load(f, mmap_mode="r")) for f in op_files])
op = Data(OF6, op_inits, OP_OBS, days_v[0], op_lat)
SH_OP_ALL = op.best_shift(np.ones(len(op_inits), bool))
SH_OP_FOLD = {y: op.best_shift(op.year != y) for y in (2025, 2026)}
OFD_ALL, _ = op.assemble(lambda i: SH_OP_ALL)
OFD_OOS, _ = op.assemble(lambda i: SH_OP_FOLD[op.year[i]])
print("operational", OF6.shape, flush=True)
EF6 = ec = None
if ECM:
    # 60 buckets to 360 h, padded with NaN to the bake's 140 so the same daily() applies;
    # a day reaching past 360 h comes out NaN (cumsum carries the NaN), never a short day.
    EF6 = np.full_like(OF6, np.nan)
    EF6[:, :60] = np.stack([sample(np.load(os.path.join(ECM, os.path.basename(f)[:8] + "_ens.npy"), mmap_mode="r"))[:60]
                            for f in op_files])
    ec = Data(EF6, op_inits, OP_OBS, days_v[0], op_lat)
    # the GAUGE's reporting offset, chosen from GEFS — one offset per gauge for every model
    EFD_ALL, _ = ec.assemble(lambda i: SH_OP_ALL)
    EFD_OOS, _ = ec.assemble(lambda i: SH_OP_FOLD[ec.year[i]])
    print("ecmwf", EF6.shape, flush=True)

h = hashlib.sha256()
for a in (RM, rf_obs, OF6, OP_OBS, OP_CL["wkq"]) + ((EF6[:, :60],) if ECM else ()): h.update(np.ascontiguousarray(a).data)
h.update("\n".join(rf_ids).encode())
digest = h.hexdigest()
print("inputs", digest[:16], flush=True)

rf_clim_all = lambda i: CL_ALL
rf_clim_oos = lambda i: CL_FOLD[fold_of[i]]
op_clim = lambda i: OP_CL

def ecmwf_daily(k, oo, yop, hop, oyr, pc):
    """The ECMWF candidate at lead k on EXACTLY the GEFS pairs `oo` (same inits, gauges,
    offsets, truth), 2-fold by year, pooled or zoned by its own out-of-sample score.
    None when the pairs differ (a day past 360 h somewhere) — then it is no candidate."""
    if not ECM or k > ECMWF_MAX_LEAD:
        return None
    eo = daily_pairs(ec, EFD_OOS, None, op_clim, k)
    if len(eo["o"]) != len(oo["o"]) or not (np.array_equal(eo["i"], oo["i"]) and np.array_equal(eo["s"], oo["s"])):
        return None
    best = None
    for zoned in (False, True):
        pw = np.zeros(len(yop)); ph = np.zeros(len(yop)); qa = np.zeros(len(yop))
        for y in (2025, 2026):
            tr, te = oyr != y, oyr == y
            ptr, pte = eo.sub(tr), eo.sub(te)
            pw[te] = predict_daily(fit_daily(ptr, zoned, "wet"), pte, "wet")
            ph[te] = predict_daily(fit_daily(ptr, zoned, "heavy"), pte, "heavy")
            qa[te] = np.interp(eo["f"][te], np.quantile(eo["f"][tr], QGRID), np.quantile(eo["o"][tr], QGRID))
        sc = brier_ss(pw, yop, oo["cw"])
        if best is None or sc > best["bss"]: best = {"bss": sc, "zoned": zoned, "pw": pw, "ph": ph, "qa": qa}
    zm = zone_of(op_lat[oo["s"]]); pw, ph = best["pw"], best["ph"]
    best["skill"] = {
        "bss_wet": round(best["bss"], 4),
        "bss_wet_by_zone": {z: round(brier_ss(pw[zm == z], yop[zm == z], oo["cw"][zm == z]), 4) for z in ZONES},
        "bss_wet_no_forecast_control": round(brier_ss(pc, yop, oo["cw"]), 4),
        "bss_heavy": round(brier_ss(ph, hop, oo["ch"]), 4),
        "hit_rate_wet": round(float(np.mean((pw >= 0.5) == (yop > 0.5))), 4),
        "hit_rate_wet_normal": round(float(np.mean((oo["cw"] >= 0.5) == (yop > 0.5))), 4),
        "mae_amount_mm": round(float(np.mean(np.abs(best["qa"] - oo["o"]))), 3),
        "mae_normal_mm": round(float(np.mean(np.abs(oo["mn"] - oo["o"]))), 3)}
    if k in DAILY_LEADS:
        ea = daily_pairs(ec, EFD_ALL, None, op_clim, k)
        best["coef"] = {w: fit_daily(ea, best["zoned"], w) for w in ("wet", "heavy")}
        best["amap"] = (np.quantile(ea["f"], QGRID), np.quantile(ea["o"], QGRID))
    return best


# ── 3. daily ─────────────────────────────────────────────────────────────────
cal = {"version": 3 if ECM else 2, "daily": [], "weekly": []}
for k in SKILL_LEADS:
    # 3a. the reforecast, 4-fold out of sample: pooled vs zoned, and the spread term
    po = daily_pairs(rf, RFD_OOS, RWF_OOS, rf_clim_oos, k)
    fo_ = fold_of[po["i"]]
    yo = (po["o"] >= WET).astype(float); ho = (po["o"] >= HEAVY).astype(float)
    res = {}
    for zoned in (False, True):
        pw = np.zeros(len(yo)); ph = np.zeros(len(yo))
        for n in range(len(RF_FOLDS)):
            tr, te = fo_ != n, fo_ == n
            ptr, pte = po.sub(tr), po.sub(te)
            pw[te] = predict_daily(fit_daily(ptr, zoned, "wet"), pte, "wet")
            ph[te] = predict_daily(fit_daily(ptr, zoned, "heavy"), pte, "heavy")
        res[zoned] = (brier_ss(pw, yo, po["cw"]), brier_ss(ph, ho, po["ch"]))
    rf_zoned = res[True][0] > res[False][0]
    # the spread term: [1, log1p f, logit normal, logit((share*5 + .5)/6)], pooled
    Xs = np.c_[X_of(po["f"], po["cw"]), logit((po["wf"] * 5 + 0.5) / 6)]
    ps = np.zeros(len(yo)); qmo = np.zeros(len(yo))
    for n in range(len(RF_FOLDS)):
        tr, te = fo_ != n, fo_ == n
        ps[te] = sigm(Xs[te] @ fit_logistic(Xs[tr], yo[tr]))
        qmo[te] = np.interp(po["f"][te], np.quantile(po["f"][tr], QGRID), np.quantile(po["o"][tr], QGRID))
    skill_rf = {"bss_wet": round(res[rf_zoned][0], 4), "bss_heavy": round(res[rf_zoned][1], 4),
                "zoned": bool(rf_zoned), "spread_gain_oos": round(brier_ss(ps, yo, po["cw"]) - res[False][0], 4),
                "hit_rate_wet_normal": round(float(np.mean((po["cw"] >= 0.5) == (yo > 0.5))), 4),
                "mae_amount_mm": round(float(np.mean(np.abs(qmo - po["o"]))), 3),
                "mae_normal_mm": round(float(np.mean(np.abs(po["mn"] - po["o"]))), 3), "n": int(len(yo))}

    # 3b. the reforecast fit on all 20 years, scored on 2025-26 operational pairs
    pa = daily_pairs(rf, RFD_ALL, None, rf_clim_all, k)
    rcoef = {w: fit_daily(pa, rf_zoned, w) for w in ("wet", "heavy")}
    ramap = (np.quantile(pa["f"], QGRID), np.quantile(pa["o"], QGRID))
    oo = daily_pairs(op, OFD_OOS, None, op_clim, k)
    yop = (oo["o"] >= WET).astype(float); hop = (oo["o"] >= HEAVY).astype(float)
    r_pw, r_ph = predict_daily(rcoef["wet"], oo, "wet"), predict_daily(rcoef["heavy"], oo, "heavy")
    r_qa = np.interp(oo["f"], *ramap)

    # 3c. the operational fit (slice 1), 2-fold by calendar year
    oyr = op.year[oo["i"]]
    best = None
    for zoned in (False, True):
        pw = np.zeros(len(yop)); ph = np.zeros(len(yop)); qa = np.zeros(len(yop))
        for y in (2025, 2026):
            tr, te = oyr != y, oyr == y
            ptr, pte = oo.sub(tr), oo.sub(te)
            pw[te] = predict_daily(fit_daily(ptr, zoned, "wet"), pte, "wet")
            ph[te] = predict_daily(fit_daily(ptr, zoned, "heavy"), pte, "heavy")
            qa[te] = np.interp(oo["f"][te], np.quantile(oo["f"][tr], QGRID), np.quantile(oo["o"][tr], QGRID))
        s = brier_ss(pw, yop, oo["cw"])
        if best is None or s > best[0]: best = (s, zoned, pw, ph, qa)
    o_bss, o_zoned, o_pw, o_ph, o_qa = best
    r_bss = brier_ss(r_pw, yop, oo["cw"])
    src = "reforecast" if r_bss >= o_bss else "operational"
    pw, ph = (r_pw, r_ph) if src == "reforecast" else (o_pw, o_ph)
    r_mae = float(np.mean(np.abs(r_qa - oo["o"]))); o_mae = float(np.mean(np.abs(o_qa - oo["o"])))
    # The amount map follows the probability model. NOT chosen by MAE: MAE rewards a map
    # that leans dry (a scrambled forecast mapped onto the gauges' distribution "beat"
    # the real one on MAE in the stub run) — it is reported, never used to choose.
    amt_src = src
    # The forecast-free control: [1, logit(normal)] fitted 2-fold on the same pairs. Its
    # BSS is what a "forecast" scores from the normals being out of date alone.
    Xc = np.c_[np.ones(len(yop)), logit(oo["cw"])]; pc = np.zeros(len(yop))
    for y in (2025, 2026):
        tr, te = oyr != y, oyr == y
        pc[te] = sigm(Xc[te] @ fit_logistic(Xc[tr], yop[tr]))
    zm = zone_of(op_lat[oo["s"]])
    row = {"lead_day": k, "source": src, "amount_source": amt_src, "n_oos": int(len(yop)),
           "obs_wet_freq": round(float(yop.mean()), 4),
           "zoned": bool(rf_zoned if src == "reforecast" else o_zoned),
           "skill_oos": {
               "bss_wet": round(brier_ss(pw, yop, oo["cw"]), 4),
               "bss_wet_reforecast_fit": round(r_bss, 4),
               "bss_wet_operational_fit": round(o_bss, 4),
               "bss_wet_by_zone": {z: round(brier_ss(pw[zm == z], yop[zm == z], oo["cw"][zm == z]), 4) for z in ZONES},
               "bss_wet_no_forecast_control": round(brier_ss(pc, yop, oo["cw"]), 4),
               "bss_heavy": round(brier_ss(ph, hop, oo["ch"]), 4),
               "bss_heavy_reforecast_fit": round(brier_ss(r_ph, hop, oo["ch"]), 4),
               "bss_heavy_operational_fit": round(brier_ss(o_ph, hop, oo["ch"]), 4),
               "hit_rate_wet": round(float(np.mean((pw >= 0.5) == (yop > 0.5))), 4),
               "hit_rate_wet_normal": round(float(np.mean((oo["cw"] >= 0.5) == (yop > 0.5))), 4),
               "mae_amount_mm": round(r_mae if amt_src == "reforecast" else o_mae, 3),
               "mae_amount_mm_reforecast_map": round(r_mae, 3),
               "mae_amount_mm_operational_map": round(o_mae, 3),
               "mae_normal_mm": round(float(np.mean(np.abs(oo["mn"] - oo["o"]))), 3)},
           "skill_reforecast": skill_rf}
    if k in DAILY_LEADS:
        if src == "reforecast":
            coef = rcoef
        else:
            ao = daily_pairs(op, OFD_ALL, None, op_clim, k)
            coef = {w: fit_daily(ao, o_zoned, w) for w in ("wet", "heavy")}
        row["wet"] = {z: [round(float(v), 6) for v in w] for z, w in coef["wet"].items()}
        row["heavy"] = {z: [round(float(v), 6) for v in w] for z, w in coef["heavy"].items()}
        if amt_src == "reforecast":
            fq, oq = ramap
        else:
            ao = daily_pairs(op, OFD_ALL, None, op_clim, k)
            fq, oq = np.quantile(ao["f"], QGRID), np.quantile(ao["o"], QGRID)
        row["amount_map"] = {"fcst_mm": [round(float(v), 3) for v in fq], "obs_mm": [round(float(v), 3) for v in oq]}
    row["forecast"] = "gefs"
    e = ecmwf_daily(k, oo, yop, hop, oyr, pc)
    if e is not None:
        row["skill_oos"]["bss_wet_ecmwf_fit"] = round(e["bss"], 4)
        if e["bss"] > row["skill_oos"]["bss_wet"]:
            # ECMWF wins: it becomes the row, and the GEFS answer is kept whole as the fallback
            fb = {kk: row[kk] for kk in ("source", "zoned", "skill_oos", "wet", "heavy", "amount_map", "forecast") if kk in row}
            gefs_fit = {kk: row["skill_oos"][kk] for kk in ("bss_wet_reforecast_fit", "bss_wet_operational_fit")}
            row.update({"source": "ecmwf", "amount_source": "ecmwf", "zoned": bool(e["zoned"]), "forecast": "ecmwf",
                        "skill_oos": {**e["skill"], **gefs_fit, "bss_wet_ecmwf_fit": round(e["bss"], 4),
                                      "bss_wet_gefs": fb["skill_oos"]["bss_wet"]}})
            if "coef" in e:
                row["wet"] = {z: [round(float(v), 6) for v in w] for z, w in e["coef"]["wet"].items()}
                row["heavy"] = {z: [round(float(v), 6) for v in w] for z, w in e["coef"]["heavy"].items()}
                row["amount_map"] = {"fcst_mm": [round(float(v), 3) for v in e["amap"][0]],
                                     "obs_mm": [round(float(v), 3) for v in e["amap"][1]]}
                row["fallback"] = fb
    cal["daily"].append(row)
    print("day", k, row.get("forecast"), row["source"], "| ecmwf fit", row["skill_oos"].get("bss_wet_ecmwf_fit"), "| op-era bss", row["skill_oos"]["bss_wet"], "(rf fit", round(r_bss, 4), "op fit", round(o_bss, 4),
          "control", row["skill_oos"]["bss_wet_no_forecast_control"], ") rf-oos", skill_rf["bss_wet"], "spread +", skill_rf["spread_gain_oos"],
          "| mae rf", round(r_mae, 3), "op", round(o_mae, 3), flush=True)

# ── 4. weekly ────────────────────────────────────────────────────────────────
for w in WEEKS:
    fo, cmo, cato, io, so = weekly_pairs(rf, RFD_OOS, rf_clim_oos, w)
    X = wk_X(fo, cmo); P = np.zeros((len(fo), 3)); fo_ = fold_of[io]
    for n in range(len(RF_FOLDS)):
        tr, te = fo_ != n, fo_ == n
        P[te] = terciles(X[te], fit_logistic(X[tr], (cato[tr] == 2).astype(float)),
                         fit_logistic(X[tr], (cato[tr] == 0).astype(float)))
    zr = zone_of(rf_lat[so])
    skill_rf = {"rpss": round(rpss(P, cato), 4), "n": int(len(fo)),
                "rpss_by_zone": {z: round(rpss(P[zr == z], cato[zr == z]), 4) for z in ZONES}}
    fa, cma, cata, _, _ = weekly_pairs(rf, RFD_ALL, rf_clim_all, w)
    Xa = wk_X(fa, cma)
    r_ab = (fit_logistic(Xa, (cata == 2).astype(float)), fit_logistic(Xa, (cata == 0).astype(float)))
    fo, cmo, cato, io, so = weekly_pairs(op, OFD_OOS, op_clim, w)
    X = wk_X(fo, cmo); Po = np.zeros((len(fo), 3)); oyr = op.year[io]
    for y in (2025, 2026):
        tr, te = oyr != y, oyr == y
        Po[te] = terciles(X[te], fit_logistic(X[tr], (cato[tr] == 2).astype(float)),
                          fit_logistic(X[tr], (cato[tr] == 0).astype(float)))
    Pr = terciles(X, *r_ab)
    # the forecast-free control: intercepts only, 2-fold — the tercile odds the normals'
    # drift alone earns (the 2016-2024 terciles are not 2025-26's)
    Pc = np.zeros((len(fo), 3)); X1 = np.ones((len(fo), 1))
    for y in (2025, 2026):
        tr, te = oyr != y, oyr == y
        Pc[te] = terciles(X1[te], fit_logistic(X1[tr], (cato[tr] == 2).astype(float)),
                          fit_logistic(X1[tr], (cato[tr] == 0).astype(float)))
    src = "reforecast" if rpss(Pr, cato) >= rpss(Po, cato) else "operational"
    P = Pr if src == "reforecast" else Po
    if src == "reforecast":
        ab = r_ab
    else:
        fa, cma, cata, _, _ = weekly_pairs(op, OFD_ALL, op_clim, w)
        Xa = wk_X(fa, cma)
        ab = (fit_logistic(Xa, (cata == 2).astype(float)), fit_logistic(Xa, (cata == 0).astype(float)))
    tilt = P.max(1) >= 0.40; zm = zone_of(op_lat[so])
    # THE HEADLINE RULE, measured (plan §5): how often the most likely tercile is the one
    # observed, by how likely it was called — out of sample, the same P scored above. A week
    # gets a headline ("Odds tilt wetter") only from the smallest threshold at which the top
    # tercile is right at least TILT_HIT_TARGET of the time on at least TILT_SHARE_MIN of the
    # weeks; a week where no threshold earns that gets the three odds and no headline.
    top, hit = P.max(1), np.argmax(P, 1) == cato
    reliab = [{"p_min": t, "share": round(float(np.mean(top >= t)), 4),
               "hit_rate": round(float(np.mean(hit[top >= t])), 4) if np.any(top >= t) else None}
              for t in TILT_STEPS]
    tilt_min = next((r["p_min"] for r in reliab if r["hit_rate"] is not None
                     and r["hit_rate"] >= TILT_HIT_TARGET and r["share"] >= TILT_SHARE_MIN), None)
    row = {"week": w, "days": f"{1 + 7 * (w - 1)}-{7 * w}", "source": src, "n_oos": int(len(fo)),
           "above": [round(float(v), 6) for v in ab[0]], "below": [round(float(v), 6) for v in ab[1]],
           "skill_oos": {"rpss": round(rpss(P, cato), 4),
                         "rpss_reforecast_fit": round(rpss(Pr, cato), 4),
                         "rpss_operational_fit": round(rpss(Po, cato), 4),
                         "rpss_no_forecast_control": round(rpss(Pc, cato), 4),
                         "rpss_by_zone": {z: round(rpss(P[zm == z], cato[zm == z]), 4) for z in ZONES},
                         "tercile_hit_rate": round(float(np.mean(np.argmax(P, 1) == cato)), 4),
                         "tilt_share": round(float(tilt.mean()), 4),
                         "tilt_hit_rate": round(float(np.mean(np.argmax(P[tilt], 1) == cato[tilt])), 4) if tilt.any() else None},
           "top_tercile_reliability": reliab, "tilt_min": tilt_min,
           "skill_reforecast": skill_rf}
    row["forecast"] = "gefs"
    if ECM and w in ECMWF_WEEKS:
        efo, ecmo, ecato, eio, eso = weekly_pairs(ec, EFD_OOS, op_clim, w)
        if len(efo) == len(fo) and np.array_equal(eio, io) and np.array_equal(eso, so) and np.array_equal(ecato, cato):
            Xe = wk_X(efo, ecmo); Pe = np.zeros((len(efo), 3))
            for y in (2025, 2026):
                tr, te = oyr != y, oyr == y
                Pe[te] = terciles(Xe[te], fit_logistic(Xe[tr], (cato[tr] == 2).astype(float)),
                                  fit_logistic(Xe[tr], (cato[tr] == 0).astype(float)))
            row["skill_oos"]["rpss_ecmwf_fit"] = round(rpss(Pe, cato), 4)
            if rpss(Pe, cato) > rpss(P, cato):
                fb = {kk: row[kk] for kk in ("source", "above", "below", "skill_oos", "top_tercile_reliability", "tilt_min", "forecast")}
                efa, ecma, ecata, _, _ = weekly_pairs(ec, EFD_ALL, op_clim, w)
                Xa = wk_X(efa, ecma)
                eab = (fit_logistic(Xa, (ecata == 2).astype(float)), fit_logistic(Xa, (ecata == 0).astype(float)))
                etop, ehit = Pe.max(1), np.argmax(Pe, 1) == cato
                erel = [{"p_min": t, "share": round(float(np.mean(etop >= t)), 4),
                         "hit_rate": round(float(np.mean(ehit[etop >= t])), 4) if np.any(etop >= t) else None}
                        for t in TILT_STEPS]
                etilt = Pe.max(1) >= 0.40
                row.update({"source": "ecmwf", "forecast": "ecmwf",
                            "above": [round(float(v), 6) for v in eab[0]], "below": [round(float(v), 6) for v in eab[1]],
                            "skill_oos": {"rpss": round(rpss(Pe, cato), 4),
                                          "rpss_reforecast_fit": row["skill_oos"]["rpss_reforecast_fit"],
                                          "rpss_operational_fit": row["skill_oos"]["rpss_operational_fit"],
                                          "rpss_ecmwf_fit": round(rpss(Pe, cato), 4), "rpss_gefs": fb["skill_oos"]["rpss"],
                                          "rpss_no_forecast_control": row["skill_oos"]["rpss_no_forecast_control"],
                                          "rpss_by_zone": {z: round(rpss(Pe[zm == z], cato[zm == z]), 4) for z in ZONES},
                                          "tercile_hit_rate": round(float(np.mean(ehit)), 4),
                                          "tilt_share": round(float(etilt.mean()), 4),
                                          "tilt_hit_rate": round(float(np.mean(ehit[etilt])), 4) if etilt.any() else None},
                            "top_tercile_reliability": erel,
                            "tilt_min": next((r["p_min"] for r in erel if r["hit_rate"] is not None
                                              and r["hit_rate"] >= TILT_HIT_TARGET and r["share"] >= TILT_SHARE_MIN), None),
                            "fallback": fb})
    cal["weekly"].append(row)
    print("week", w, row["forecast"], "| ecmwf fit", row["skill_oos"].get("rpss_ecmwf_fit"), "|", src, row["skill_oos"]["rpss"], "(rf fit", row["skill_oos"]["rpss_reforecast_fit"],
          "op fit", row["skill_oos"]["rpss_operational_fit"], "control", row["skill_oos"]["rpss_no_forecast_control"], ") rf-oos", skill_rf["rpss"], flush=True)

# SKILL DOES NOT COME BACK WITH LEAD. Each week's threshold is read on the same pairs it is
# scored on, and the pairs are spatially correlated, so a hit rate a point either side of
# TILT_HIT_TARGET is noise (measured: week 3 at 0.45 → 49.7 %, week 4 → 51.4 %). A later week
# may never be called more readily than an earlier one: thresholds are non-decreasing, and
# after the first week that earns no headline no later week gets one.
def monotone_tilts(rows):
    floor, stopped = 0.0, False
    for r in rows:
        t = r["tilt_min"]
        if stopped or t is None:
            if t is not None:
                r["tilt_min_measured"] = t
            r["tilt_min"] = None
            stopped = True
            continue
        if t < floor:
            r["tilt_min_measured"], r["tilt_min"] = t, floor
        floor = r["tilt_min"]
monotone_tilts(cal["weekly"])

cal["training"] = {
    "forecast": "GEFS v12 ensemble MEAN, 0.5 deg, 00Z, weekly inits",
    "candidates": {
        "reforecast": {"inits": [str(rf_inits[0].date()), str(rf_inits[-1].date())], "n_inits": len(rf_inits),
                       "members": "c00 + p01..p04 (5)", "n_gauges": rf.NS,
                       "normals": "each gauge's own, from the training years only (+-15 d)",
                       "skill": "4-fold out of sample by 5-year block " + ", ".join(f"{a}-{b}" for a, b in RF_FOLDS)},
        "operational": {"inits": [str(op_inits[0].date()), str(op_inits[-1].date())], "n_inits": len(op_inits),
                        "members": "31 (the published mean)", "n_gauges": op.NS,
                        "normals": "each gauge's own 2016-2024 (+-15 d)",
                        "skill": "2-fold out of sample by calendar year"}},
    "inits": [str(op_inits[0].date()), str(op_inits[-1].date())],
    **({"ecmwf": {"forecast": "ECMWF IFS ensemble, mean of the 50 perturbed members (open data, CC BY 4.0), "
                              "0.25 deg subsampled to the 0.5 deg nodes, 00Z, the same inits as operational",
                  "n_inits": len(op_inits), "lead_days": [1, ECMWF_MAX_LEAD], "weeks": list(ECMWF_WEEKS),
                  "offsets": "each gauge's reporting offset chosen from GEFS (the gauge's, not the model's)",
                  "skill": "2-fold out of sample by calendar year, on the same pairs as operational",
                  "fallback": "where ECMWF wins, `fallback` keeps the better GEFS candidate whole, with its own skill"}}
       if ECM else {}),
    "choice": "per lead day / week, the candidate that scores better ON THE OPERATIONAL 2025-26 PAIRS "
              "(the product runs on operational forecasts); row.source says which",
    "truth": "GHCN-Daily PRCP, QC-passed, one gauge per 2-degree box", "wet_mm": WET, "heavy_mm": HEAVY,
    "skill": "skill_oos is the shipped coefficients' out of sample score on 2025-26 operational forecasts; "
             "skill_reforecast is the reforecast fit's own 20-year out of sample score",
    "not_yet": "ensemble spread (measured on the reforecast: skill_reforecast.spread_gain_oos - needs members "
               "at inference); MJO/ENSO terms",
    "zones": {z: list(b) for z, b in ZONES.items()},
    "inputs_sha256": digest,
}

# ── the JS gate's fixture: evaluated here, re-evaluated by js/precip-outlook.js ─
rng = np.random.default_rng(7)
cases = []
for r0 in cal["daily"]:
    if "wet" not in r0: continue
    for model, r in (("primary", r0),) + ((("fallback", r0["fallback"]),) if "fallback" in r0 else ()):
        for _ in range(6):
            f = float(np.round(rng.choice([0, 0.2, 1.5, 4, 12, 40]) * rng.uniform(0.5, 1.5), 3))
            cw = float(np.round(rng.uniform(0.03, 0.7), 4)); ch = float(np.round(cw * rng.uniform(0.05, 0.4), 4))
            la = float(np.round(rng.uniform(-60, 70), 2))
            z = str(zone_of(np.array([la]))[0])
            key = z if r["zoned"] else "all"
            pw = float(sigm(np.dot(r["wet"][key], [1, np.log1p(f), logit(cw)])))
            ph = float(sigm(np.dot(r["heavy"][key], [1, np.log1p(f), logit(ch)])))
            amt = float(np.interp(f, r["amount_map"]["fcst_mm"], r["amount_map"]["obs_mm"]))
            cases.append({"kind": "daily", "lead": r0["lead_day"], "model": model, "forecast": r["forecast"], "lat": la,
                          "ensMeanMm": f, "climWet": cw, "climHeavy": ch, "pWet": pw, "pHeavy": ph, "amountMm": amt})
for r0 in cal["weekly"]:
    for model, r in (("primary", r0),) + ((("fallback", r0["fallback"]),) if "fallback" in r0 else ()):
        for _ in range(6):
            f = float(np.round(rng.choice([0, 3, 15, 40, 120]) * rng.uniform(0.5, 1.5), 3))
            cm = float(np.round(rng.uniform(2, 60), 3))
            P = terciles(wk_X(np.array([f]), np.array([cm])), np.array(r["above"]), np.array(r["below"]))[0]
            cases.append({"kind": "weekly", "week": r0["week"], "model": model, "forecast": r["forecast"],
                          "ensWeekMm": f, "climWeekMm": cm,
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
