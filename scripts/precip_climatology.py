"""precip_climatology.py — the ONE definition of a gauge's precipitation normals.

Imported by scripts/build-precip-calibration.py (the coefficients were fitted against
normals computed by THIS function) and scripts/build-precip-normals.py (the normals the
product serves at inference). Change it and both bakes move together — the calibration
bake's --check then fails until it is re-baked, which is the point.
"""
import numpy as np

WET, HEAVY = 1.0, 10.0


def climatology(CL, days, NS):
    """Each gauge's normals by day of year, +-15 d: wet / heavy frequency, mean,
    7-day-total mean and terciles. CL [days, NS] mm, NaN = missing."""
    doy = days.dayofyear.values - 1
    WETF = np.zeros((366, NS)); HVYF = np.zeros((366, NS)); MEAN = np.zeros((366, NS))
    c = np.cumsum(np.nan_to_num(CL), 0); n = np.cumsum(~np.isnan(CL), 0)
    s7 = c[6:] - np.vstack([np.zeros((1, NS)), c[:-7]]); n7 = n[6:] - np.vstack([np.zeros((1, NS)), n[:-7]])
    WK = np.full((len(days), NS), np.nan); WK[:len(s7)] = np.where(n7 == 7, s7, np.nan)
    # a 7-day window must be 7 CONSECUTIVE calendar days (a fold's training years have holes)
    brk = np.r_[0, np.cumsum(np.diff(days.values).astype("timedelta64[D]").astype(int) != 1)]
    jj = np.arange(len(days) - 6)
    WK[jj[brk[jj + 6] != brk[jj]]] = np.nan
    WKM = np.zeros((366, NS)); WKQ = np.zeros((366, 2, NS))
    for d in range(366):
        sel = np.abs(((doy - d + 183) % 366) - 183) <= 15
        x = CL[sel]; cnt = np.maximum(np.sum(~np.isnan(x), 0), 1)
        WETF[d] = np.nansum(x >= WET, 0) / cnt; HVYF[d] = np.nansum(x >= HEAVY, 0) / cnt
        MEAN[d] = np.nanmean(x, 0)
        w = WK[sel]; WKM[d] = np.nanmean(w, 0); WKQ[d] = np.nanquantile(w, [1 / 3, 2 / 3], 0)
    return {"wet": WETF, "heavy": HVYF, "mean": MEAN, "wkm": WKM, "wkq": WKQ}
