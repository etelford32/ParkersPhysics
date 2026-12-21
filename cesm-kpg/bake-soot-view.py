#!/usr/bin/env python3
"""Bake CESM's soot into a 3-D volume the globe renderer can raymarch.

  bake-soot-view.py <soot-initial-file> <out-dir> [<soot-run-dir> [<control-run-dir>]]

For the starting state and every 6-hourly record of tape 2 it writes, on the
model's own lat/lon grid:
  - soot MASS CONCENTRATION (kg/m³ = SOOT01 × ρ, ρ = p / (R_d T)) resampled
    from the model's 66 hybrid levels onto TRUE height above the surface,
    0–NZ km at 1 km, heights from the hypsometric equation on the model's own
    T and surface pressure (the same law CAM uses; Z3 is not in the starting
    file, so it is not used for any record — one rule for every frame);
    stored as uint8 log10 between LOG_LO and LOG_HI (0 = none);
  - with a control run, the surface sunlight RATIO soot/control (FSDS), 0–1,
    uint8 — the darkening the MODEL computed, drawn on the ground;
  - the TROPOPAUSE height of every column, by the WMO lapse-rate rule (the
    lowest level above 500 hPa where the lapse rate falls to 2 K/km and stays
    at or below it, on average, for the 2 km above) on the model's own T —
    uint8 in 0.25 km steps (0 = not found);
  - with a control run, the soot-minus-control SHORTWAVE HEATING (QRS, K/day)
    and TEMPERATURE (K) on the same height grid, uint8 with 128 = no
    difference and a fixed linear scale per field (in the json, printed).
Writes soot-view.json (grid, times, encoding, totals) + soot-view.bin.
Nothing here is invented: the renderer only decides how to draw it.
"""
import glob, json, os, sys
import numpy as np
import netCDF4 as nc

ic_file, out = sys.argv[1], sys.argv[2]
run_dir = sys.argv[3] if len(sys.argv) > 3 else None
ctl_dir = sys.argv[4] if len(sys.argv) > 4 else None
os.makedirs(out, exist_ok=True)
R_D, G = 287.04, 9.80616
NZ, DZ = 64, 1000.0                      # 0–64 km at 1 km
LOG_LO, LOG_HI = -12.0, -5.0             # kg/m³, the uint8 log range

ic = nc.Dataset(ic_file)
lat = ic['lat'][:].astype('f8'); lon = ic['lon'][:].astype('f8')
hyai, hybi = ic['hyai'][:].astype('f8'), ic['hybi'][:].astype('f8')
hyam, hybm = ic['hyam'][:].astype('f8'), ic['hybm'][:].astype('f8')
P0 = 1e5

def heights(T, ps):
    """mid-level heights above the surface (lev, lat, lon), top→bottom like the model"""
    pi = hyai[:, None, None] * P0 + hybi[:, None, None] * ps[None]
    dz = R_D * T / G * np.log(pi[1:] / pi[:-1])
    zi = np.concatenate([np.cumsum(dz[::-1], axis=0)[::-1], np.zeros((1,) + ps.shape)])
    return 0.5 * (zi[1:] + zi[:-1])

def to_height(f, zm, below):
    """a mid-level field (lev, lat, lon) -> (NZ, lat, lon) on the true-height grid; 0 above the model top"""
    zt = (np.arange(NZ) + 0.5) * DZ
    zf, ff = zm[::-1].reshape(len(zm), -1), f[::-1].reshape(len(zm), -1)
    out = np.zeros((NZ, zf.shape[1]))
    for j in range(zf.shape[1]):
        out[:, j] = np.interp(zt, zf[:, j], ff[:, j], left=ff[0, j] if below else 0.0, right=0.0)
    return out.reshape((NZ,) + f.shape[1:])

def tropopause(T, ps):
    """WMO lapse-rate tropopause height (m) per column; NaN where none is found"""
    zm = heights(T, ps)
    pm = hyam[:, None, None] * P0 + hybm[:, None, None] * ps[None]
    z, t, p = zm[::-1], T[::-1], pm[::-1]                 # bottom → top
    lapse = -(t[1:] - t[:-1]) / np.maximum(z[1:] - z[:-1], 1.0) * 1e3   # K/km between levels
    zmid = 0.5 * (z[1:] + z[:-1])
    out = np.full(ps.shape, np.nan)
    nl = lapse.shape[0]
    for a in range(ps.shape[0]):
        for b in range(ps.shape[1]):
            for k in range(nl):
                if p[k + 1, a, b] > 5e4 or lapse[k, a, b] > 2.0:
                    continue
                zk = zmid[k, a, b]
                top = np.searchsorted(z[:, a, b], z[k, a, b] + 2000.0)
                top = min(top, nl)
                if z[min(top, nl), a, b] - z[k, a, b] <= 0:
                    continue
                mean = -(t[top, a, b] - t[k, a, b]) / (z[top, a, b] - z[k, a, b]) * 1e3
                if mean <= 2.0:
                    out[a, b] = zk; break
    return out

def enc_trop(zt):
    return np.where(np.isfinite(zt), np.clip(np.round(zt / 250.0), 1, 255), 0).astype(np.uint8)

def enc_div(x, scale):
    return np.clip(np.round(128 + 127 * x / scale), 1, 255).astype(np.uint8)

def volume(soot, T, ps):
    """soot mmr, T (lev, lat, lon), ps (lat, lon) -> kg/m³ on (NZ, lat, lon) above the SURFACE"""
    pi = hyai[:, None, None] * P0 + hybi[:, None, None] * ps[None]
    pm = hyam[:, None, None] * P0 + hybm[:, None, None] * ps[None]
    # interface heights above the surface, bottom interface = 0, integrating up
    dz = R_D * T / G * np.log(pi[1:] / pi[:-1])           # layer thickness, top→bottom order
    zi = np.concatenate([np.cumsum(dz[::-1], axis=0)[::-1], np.zeros((1,) + ps.shape)])
    zm = 0.5 * (zi[1:] + zi[:-1])
    rho = pm / (R_D * T)
    c = soot * rho                                        # kg/m³ at mid-levels
    zt = (np.arange(NZ) + 0.5) * DZ
    outv = np.zeros((NZ,) + ps.shape)
    # mid-level heights decrease with index; interpolate per column on ascending z
    zf, cf = zm[::-1].reshape(len(zm), -1), c[::-1].reshape(len(zm), -1)
    flat = outv.reshape(NZ, -1)
    for j in range(zf.shape[1]):
        flat[:, j] = np.interp(zt, zf[:, j], cf[:, j], left=cf[0, j], right=0.0)
    mass = (soot * (pi[1:] - pi[:-1]) / G)                # kg/m² per layer
    return outv, mass.sum(axis=0)

def encode(c):
    lg = np.log10(np.maximum(c, 1e-30))
    q = np.clip((lg - LOG_LO) / (LOG_HI - LOG_LO), 0, 1) * 254 + 1
    return np.where(c > 10 ** LOG_LO, q, 0).astype(np.uint8)

dlat = lat[1] - lat[0]; R = 6.37122e6
band = np.sin(np.deg2rad(np.clip(lat + dlat / 2, -90, 90))) - np.sin(np.deg2rad(np.clip(lat - dlat / 2, -90, 90)))
cell = 2 * np.pi * R**2 / len(lon) * band

frames, hours, totals, peaks, ratios, trops, anoms = [], [], [], [], [], [], []
T0, PS0 = ic['T'][0].astype('f8'), ic['PS'][0].astype('f8')
v, col = volume(ic['SOOT01'][0].astype('f8'), T0, PS0)
frames.append(encode(v)); hours.append(0.0); totals.append(float((col * cell[:, None]).sum())); peaks.append(float(v.max()))
ratios.append(None); trops.append(enc_trop(tropopause(T0, PS0)))
anoms.append(None)

if run_dir:
    fs = sorted(glob.glob(os.path.join(run_dir, '*.cam.h1.*.nc')))
    ds = [nc.Dataset(f) for f in fs]
    cat = lambda d, k: np.concatenate([x[k][:] for x in d]).astype('f8')
    S, T, PS, tt = cat(ds, 'SOOT01'), cat(ds, 'T'), cat(ds, 'PS'), cat(ds, 'time')
    # tape times count days from the run's own start (RUN_STARTDATE); the starting-state file's
    # 'time' is on another calendar origin, so it is never used. The t = 0 record (zero-width
    # bounds) repeats the starting state and is skipped.
    unit = ds[0]['time'].units
    assert unit.startswith('days since 2013-01-01'), unit
    t0 = 0.0
    if ctl_dir:
        cs = [nc.Dataset(f) for f in sorted(glob.glob(os.path.join(ctl_dir, '*.cam.h1.*.nc')))]
        Fi, Fc = cat(ds, 'FSDS'), cat(cs, 'FSDS')
        Qi, Qc, Tc = cat(ds, 'QRS'), cat(cs, 'QRS'), cat(cs, 'T')
        n = min(len(tt), len(Fc))
    else:
        n = len(tt)
    for i in range(n):
        if tt[i] <= 0: continue
        v, col = volume(S[i], T[i], PS[i])
        frames.append(encode(v)); hours.append(round((tt[i] - t0) * 24, 2))
        totals.append(float((col * cell[:, None]).sum())); peaks.append(float(v.max()))
        trops.append(enc_trop(tropopause(T[i], PS[i])))
        if ctl_dir:
            r = np.where(Fc[i] > 5, Fi[i] / np.maximum(Fc[i], 1e-9), 1.0)
            ratios.append((np.clip(r, 0, 1) * 255).astype(np.uint8))
            zm = heights(T[i], PS[i])
            anoms.append((to_height((Qi[i] - Qc[i]) * 86400.0, zm, True), to_height(T[i] - Tc[i], zm, True)))
        else:
            ratios.append(None); anoms.append(None)

# one fixed linear scale per anomaly field: the 99.5th percentile of |x| over every frame (printed)
have = [a for a in anoms if a is not None]
scales = {}
if have:
    scales['heat_K_day'] = float(np.percentile(np.abs(np.concatenate([a[0].ravel() for a in have])), 99.5)) or 1.0
    scales['dT_K'] = float(np.percentile(np.abs(np.concatenate([a[1].ravel() for a in have])), 99.5)) or 1.0
blob = bytearray()
offsets = []
for f, r, tp, an in zip(frames, ratios, trops, anoms):
    offsets.append(dict(volume=len(blob))); blob += f.tobytes()
    offsets[-1]['tropopause'] = len(blob); blob += tp.tobytes()
    if r is not None:
        offsets[-1]['sunlight'] = len(blob); blob += r.tobytes()
    if an is not None:
        offsets[-1]['heat'] = len(blob); blob += enc_div(an[0], scales['heat_K_day']).tobytes()
        offsets[-1]['dT'] = len(blob); blob += enc_div(an[1], scales['dT_K']).tobytes()
open(os.path.join(out, 'soot-view.bin'), 'wb').write(bytes(blob))
meta = dict(source='CESM 2.1.3 WACCM4 + CARMA bc_strat; SOOT01 × ρ resampled to height above the surface',
  nlon=len(lon), nlat=len(lat), nz=NZ, dz_m=DZ, lon0=float(lon[0]), dlon=float(lon[1] - lon[0]),
  lat0=float(lat[0]), dlat=float(dlat), log_lo=LOG_LO, log_hi=LOG_HI,
  start='2013-01-01T00:00:00Z', hours=hours, airborne_Tg=[t / 1e9 for t in totals], peak_kg_m3=peaks,
  frames=offsets, has_sunlight_ratio=bool(ctl_dir), anomaly_scales=scales,
  tropopause_note='WMO lapse-rate rule on the model T (2 K/km, 2 km), 0.25 km units, 0 = none',
  sunlight_note='FSDS soot ÷ FSDS control, 6-h mean, clipped 0–1; 1 where the control has < 5 W/m² (night)')
json.dump(meta, open(os.path.join(out, 'soot-view.json'), 'w'), indent=1)
print(f'{len(frames)} frames, {len(blob)/1e6:.1f} MB; airborne {totals[0]/1e9:.3f} → {totals[-1]/1e9:.3f} Tg; peak {max(peaks):.2e} kg/m3')
