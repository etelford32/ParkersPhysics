#!/usr/bin/env python3
"""build-sgra-eht.py: the EHT's own 2017 Sgr A* visibilities, averaged for a web page.

  python3 -I scripts/build-sgra-eht.py DIR [--check]

DIR holds the public calibrated files ER6_SGRA_2017_{096,097}_lo_hops_netcal-LMTcal_StokesI.uvfits
(EHT Collaboration, doi:10.25739/m140-ct59, Open Data Commons PDDL; the same files are in
Zenodo record 10004402). Writes data/sgra/eht-2017.json:
  amp    [day, UT hour, station a, station b, u, v (Glambda), |V| (Jy), sigma]   10-minute averages
  clo    [day, UT hour, a, b, c, uab, vab, ubc, vbc, closure phase deg, sigma]   10-minute averages
  sites  station code -> [latitude, east longitude], from the files' own antenna table
|V| is debiased (mean |V|^2 less the noise). Nothing is fitted or selected here except
that the zero-length baselines are left out of clo.
"""
import hashlib, itertools, json, math, os, sys
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'sgra', 'eht-2017.json')
FILES = {96: 'ER6_SGRA_2017_096_lo_hops_netcal-LMTcal_StokesI.uvfits', 97: 'ER6_SGRA_2017_097_lo_hops_netcal-LMTcal_StokesI.uvfits'}
BIN_MIN = 10


def header(b, o):
    H = {}
    while True:
        block = b[o:o + 2880].decode('ascii', 'replace'); o += 2880; end = False
        for i in range(0, 2880, 80):
            c = block[i:i + 80]
            if c.strip() == 'END': end = True; break
            if c[8:10] == '= ':
                v = c[10:].split(' /')[0].strip(); v = v.strip("'").strip() if v.startswith("'") else v
                try: v = float(v)
                except ValueError: pass
                H.setdefault(c[:8].strip(), v)
        if end: return H, o


def read(fn):
    b = open(fn, 'rb').read(); H, o = header(b, 0)
    nax = [int(H['NAXIS%d' % i]) for i in range(2, int(H['NAXIS']) + 1)]; pc, gc, n = int(H['PCOUNT']), int(H['GCOUNT']), int(np.prod(nax))
    dt = {-32: '>f4', -64: '>f8'}[int(H['BITPIX'])]; size = (pc + n) * gc * abs(int(H['BITPIX'])) // 8
    d = np.frombuffer(b, dt, count=(pc + n) * gc, offset=o).reshape(gc, pc + n).astype(float); o += (size + 2879) // 2880 * 2880
    par = {}
    for i in range(1, pc + 1): par.setdefault(str(H['PTYPE%d' % i])[:4], []).append(d[:, i - 1] * H.get('PSCAL%d' % i, 1) + H.get('PZERO%d' % i, 0))
    freq = next(H['CRVAL%d' % i] for i in range(2, int(H['NAXIS']) + 1) if H.get('CTYPE%d' % i) == 'FREQ')
    X = d[:, pc:].reshape(gc, -1, 3); w = np.where(np.isfinite(X[:, :, 0]), np.clip(X[:, :, 2], 0, None), 0); W = w.sum(1); ok = W > 0
    z = np.where(w > 0, X[:, :, 0] + 1j * X[:, :, 1], 0); z = (z * w).sum(1)[ok] / W[ok]
    ants = {}
    while o + 2880 <= len(b):
        E, o = header(b, o)
        if E.get('XTENSION') == 'BINTABLE' and str(E.get('EXTNAME', '')).startswith('AIPS AN'):
            rl, nr, off, cols = int(E['NAXIS1']), int(E['NAXIS2']), 0, {}
            for k in range(1, int(E['TFIELDS']) + 1):
                f = str(E['TFORM%d' % k]); num = int(''.join(c for c in f if c.isdigit()) or 1); t = [c for c in f if c.isalpha()][0]
                by = {'A': 1, 'D': 8, 'E': 4, 'J': 4, 'I': 2, 'L': 1, 'B': 1}[t]; cols[E['TTYPE%d' % k]] = (off, num, t); off += num * by
            for r in range(nr):
                row = b[o + r * rl:o + (r + 1) * rl]; g = lambda c: row[cols[c][0]:]
                name = g('ANNAME')[:cols['ANNAME'][1]].decode().strip('\0 '); xyz = np.frombuffer(g('STABXYZ')[:24], '>f8'); no = int(np.frombuffer(g('NOSTA')[:4], '>i4')[0])
                ants[no] = (name, xyz)
        o += (int(E['NAXIS1'] * E['NAXIS2'] + E.get('PCOUNT', 0)) + 2879) // 2880 * 2880
    t = sum(par['DATE']) + (sum(par['_DAT']) if '_DAT' in par else 0)
    get = lambda p: next(v for k, v in par.items() if k.startswith(p))[0]
    return dict(z=z, s=1 / np.sqrt(W[ok]), u=get('UU')[ok] * freq / 1e9, v=get('VV')[ok] * freq / 1e9, t=t[ok], bl=get('BASE')[ok], freq=freq, ants=ants)


def geodetic(x):
    a, f = 6378137.0, 1 / 298.257223563; e2 = f * (2 - f); p = math.hypot(x[0], x[1]); la = math.atan2(x[2], p * (1 - e2))
    for _ in range(6): N = a / math.sqrt(1 - e2 * math.sin(la) ** 2); la = math.atan2(x[2] + e2 * N * math.sin(la), p)
    return [round(math.degrees(la), 3), round(math.degrees(math.atan2(x[1], x[0])), 3)]


def main():
    src = [a for a in sys.argv[1:] if not a.startswith('--')][0]; out = {'amp': [], 'clo': [], 'sites': {}, 'sha256': {}}
    for day, fn in FILES.items():
        p = os.path.join(src, fn); out['sha256'][fn] = hashlib.sha256(open(p, 'rb').read()).hexdigest(); D = read(p); out['freqGHz'] = round(D['freq'] / 1e9, 3)
        name = {k: v[0] for k, v in D['ants'].items()}
        for k, (nm, xyz) in D['ants'].items(): out['sites'][nm] = geodetic(xyz)
        hr = ((D['t'] - 0.5) % 1) * 24; A = np.floor(D['bl'] / 256).astype(int); B = np.round(D['bl'] - 256 * A).astype(int); k = np.floor(hr * 60 / BIN_MIN).astype(int)
        for q in sorted(set(zip(k, A, B))):
            m = (k == q[0]) & (A == q[1]) & (B == q[2]); a2 = np.mean(np.abs(D['z'][m]) ** 2) - 2 * np.mean(D['s'][m] ** 2); a = math.sqrt(max(a2, 0))
            e = math.hypot(math.sqrt(np.mean(D['s'][m] ** 2) / m.sum()), np.std(np.abs(D['z'][m])) / math.sqrt(m.sum()))
            out['amp'].append([day, round(hr[m].mean(), 2), name[q[1]], name[q[2]], round(D['u'][m].mean(), 4), round(D['v'][m].mean(), 4), float('%.3g' % a), float('%.2g' % e)])
        tk = np.round(D['t'] * 86400 / 5).astype(np.int64); at = {}
        for i in range(len(tk)): at.setdefault(tk[i], {})[(A[i], B[i])] = i
        clo = {}
        for tt, g in at.items():
            st = sorted({s for p in g for s in p})
            for a, b, c in itertools.combinations(st, 3):
                if not ((a, b) in g and (b, c) in g and (a, c) in g): continue
                i, j, l = g[(a, b)], g[(b, c)], g[(a, c)]
                if min(math.hypot(D['u'][x], D['v'][x]) for x in (i, j, l)) < 0.1: continue
                clo.setdefault((k[i], a, b, c), []).append((D['z'][i] * D['z'][j] * np.conj(D['z'][l]), i, j))
        for q, L in sorted(clo.items()):
            if len(L) < 6: continue
            B3 = np.array([x[0] for x in L]); mean = B3.mean(); ph = np.angle(mean, deg=True); err = np.degrees(np.std((B3 * np.conj(mean) / abs(mean)).imag) / math.sqrt(len(L)) / abs(mean)); i = [x[1] for x in L]; j = [x[2] for x in L]
            if err > 25: continue
            out['clo'].append([day, round(hr[i].mean(), 2), name[q[1]], name[q[2]], name[q[3]]] + [round(float(D[x][y].mean()), 4) for x, y in (('u', i), ('v', i), ('u', j), ('v', j))] + [round(float(ph), 1), round(float(max(err, 0.1)), 1)])
    txt = '{"source":"EHT Collaboration, calibrated 2017 Sgr A* data, doi:10.25739/m140-ct59, Open Data Commons PDDL","binMin":%d,"freqGHz":%s,\n"sha256":%s,\n"sites":%s,\n"amp":[\n%s],\n"clo":[\n%s]}\n' % (
        BIN_MIN, out['freqGHz'], json.dumps(out['sha256']), json.dumps(dict(sorted(out['sites'].items()))), ',\n'.join(json.dumps(r, separators=(',', ':')) for r in out['amp']), ',\n'.join(json.dumps(r, separators=(',', ':')) for r in out['clo']))
    if '--check' in sys.argv:
        ok = open(OUT).read() == txt; print('eht-2017.json is current' if ok else 'eht-2017.json is STALE'); sys.exit(0 if ok else 1)
    os.makedirs(os.path.dirname(OUT), exist_ok=True); open(OUT, 'w').write(txt); print(len(out['amp']), 'amplitudes,', len(out['clo']), 'closure phases,', len(txt), 'bytes', out['sites'])


main()
