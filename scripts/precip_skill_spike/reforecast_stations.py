"""Choose the reforecast-era gauges and extract their 2000-2019 PRCP (plan P1 slice 2).

  python reforecast_stations.py GHCNDIR OUTDIR

Rule (the operational bake's, moved to the reforecast years): a GHCN-Daily station whose
QC-passed PRCP covers >= 80 % of 2000-01-01 .. 2019-12-31, then ONE station per 2-degree
box (seeded shuffle, random_state=1, then sorted by id).

Writes OUTDIR/stations.npy (float64 [NS, 2] lat, lon), OUTDIR/stations.txt (ids, one per
line, the row order of stations.npy) and OUTDIR/obs.npy (float32 [7305 days, NS] mm,
NaN = no QC-passed report). scripts/build-precip-calibration.py re-derives the station
list from GHCN and refuses to run if it differs from stations.txt.
"""
import os, sys, numpy as np, pandas as pd
GHCN, OUT = sys.argv[1], sys.argv[2]
YEARS = range(2000, 2020)
DAYS = pd.date_range("2000-01-01", "2019-12-31")
os.makedirs(OUT, exist_ok=True)


def read(y):
    return pd.read_csv(os.path.join(GHCN, f"{y}.prcp.tsv"), sep="\t", names=["id", "d", "v"],
                       dtype={"id": str, "d": str, "v": np.int32})


def select(GHCN):
    cnt = None
    for y in YEARS:
        c = read(y).groupby("id").size()
        cnt = c if cnt is None else cnt.add(c, fill_value=0)
    cand = cnt[cnt / len(DAYS) >= 0.8].index
    meta = pd.read_fwf(os.path.join(GHCN, "ghcnd-stations.txt"), colspecs=[(0, 11), (12, 20), (21, 30)],
                       names=["id", "lat", "lon"], header=None)
    m = meta.set_index("id").loc[cand].reset_index()
    m["box"] = (np.floor((m.lat + 90) / 2) * 1000 + np.floor((m.lon + 180) / 2)).astype(int)
    return m.sample(frac=1, random_state=1).drop_duplicates("box").sort_values("id").reset_index(drop=True)


if __name__ == "__main__":
    m = select(GHCN)
    idx = {s: i for i, s in enumerate(m.id)}
    obs = np.full((len(DAYS), len(m)), np.nan, np.float32)
    for y in YEARS:
        df = read(y); df = df[df.id.isin(idx)]
        pos = (pd.to_datetime(df.d, format="%Y%m%d") - DAYS[0]).dt.days.values
        obs[pos, df.id.map(idx).values] = df.v.values / 10.0
    np.save(os.path.join(OUT, "stations.npy"), np.c_[m.lat.values, m.lon.values].astype(np.float64))
    open(os.path.join(OUT, "stations.txt"), "w").write("\n".join(m.id) + "\n")
    np.save(os.path.join(OUT, "obs.npy"), obs)
    print("stations", len(m), "coverage", float(np.mean(~np.isnan(obs))))
