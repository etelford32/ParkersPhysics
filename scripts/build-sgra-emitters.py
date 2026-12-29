#!/usr/bin/env python3
"""Bake what the stars round Sagittarius A* give off, for sagittarius.html.

    python3 scripts/build-sgra-emitters.py             # download, verify, write
    python3 scripts/build-sgra-emitters.py --check     # fail if the module is stale
    python3 scripts/build-sgra-emitters.py --src DIR   # DIR/<arxiv id>.src already downloaded

Read from the papers' OWN LaTeX sources (arxiv.org/e-print), sha256-pinned:

  * Habibi et al. 2017 (arXiv:1708.06353): temperature, size, brightness and mass
    of eight S-stars from their spectra.
  * Cuadra et al. 2008 (arXiv:0705.0769), Table 1: wind speed and mass loss of the
    30 massive stars whose winds feed the hole.
  * Paumard et al. 2006 (arXiv:astro-ph/0601268), Table 2: where those stars are
    and how they move.

DEPTH. How far in front of or behind the hole a feeding star is has not been
measured. As in Cuadra 2008 and Ressler 2018: stars of the clockwise disc take the
depth Paumard's table gives them; the others take the depth that makes their orbit
as round as possible. Two of them would be unbound, so their speed along the line
of sight is eased inside its published error first. `z` says which rule was used.
IRS 16SW is S97, whose orbit is measured.

Output: js/sgra/emitters-data.js (GENERATED - never hand-edit). Stdlib only.
"""
import argparse, hashlib, importlib.util, json, math, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'js', 'sgra', 'emitters-data.js')
spec = importlib.util.spec_from_file_location('sgra_stars', os.path.join(ROOT, 'scripts', 'build-sgra-stars.py'))
stars = importlib.util.module_from_spec(spec); spec.loader.exec_module(stars)
SHA = {
    '1708.06353/sstars_paper.tex': '3858b5965eb7815e1e653880b5c2b1131f48fca5d15ac088d4bb1768820b3935',
    '0705.0769/paper.tex': '0ce7e48faa7e450702ddbb98aae33f87f1c87cee9c035b3a029b3a6fb6f33d96',
    'astro-ph/0601268/tab2.tex': 'be02cca79198fbfcd076fcc2e5d630000961cd1000e1a98ebe54b5316466ec0c',
}
EPOCH = 2005.0          # the table's positions carry no date; the paper's data end in 2005. ASSUMED
R0_VEL = 8000.0         # "assuming R0 = 8 kpc for vx and vy" (the table's own note)
KM_S = 149597870.7 / 31557600.0     # 1 AU/yr
GAUSS = (0.01720209895 * 365.25) ** 2


def pc_source(aid, src):
    return stars.source(aid.replace('/', '_') if src else aid, src)


def habibi(tex):
    a = tex.index('\\label{tabs:paramsTable}'); body = tex[a:tex.index('\\end{table*}', a)]
    out = {}
    for line in body.split('\\\\'):
        c = [x.strip() for x in line.replace('\\hline', '').split('&')]
        if not re.match(r'^S\d+$', c[0]) or len(c) < 10:
            continue
        def pm(s):
            m = re.match(r'^\$\s*([\d.]+)\^\{\+\s*([\d.]+)\s*\}_\{-\s*([\d.]+)\s*\}\$$', s)
            return [float(m.group(1)), float(m.group(2)), float(m.group(3))]
        out[c[0]] = dict(T=pm(c[1]), logg=pm(c[2]), logL=pm(c[3]), R=pm(c[4]), M=pm(c[5]))
    assert len(out) == 8, out.keys()
    return out


def cuadra(tex):
    a = tex.index('Mass-losing stars and wind properties'); body = tex[a:tex.index('\\end{tabular}', a)]
    out = {}
    for line in body.split('\\\\'):
        c = [x.strip() for x in line.replace('\\hline', '').split('&')]
        if len(c) != 5 or not c[0].isdigit():
            continue
        m = re.match(r'^([\d.]+)\$\\times 10\^\{(-?\d+)\}\$$', c[3])
        out[int(c[0])] = dict(name=c[1].replace('--', ''), vw=float(c[2]), mdot=float(m.group(1)) * 10 ** int(m.group(2)), note=int(c[4]))
    assert len(out) == 30, len(out)
    return out


def paumard(tex):
    out = {}
    for line in tex.split('\\\\'):
        c = [re.sub(r'\\tablenotemark\{\w\}', '', x).strip() for x in line.replace('\\startdata', '').split('&')]
        m = re.match(r'^E(\d+)(?::(.*))?$', c[0])
        if not m or len(c) < 20:
            continue
        f = lambda s: None if 'nodata' in s else float(s)
        out[int(m.group(1))] = dict(label=(m.group(2) or '').strip(), x=f(c[2]), y=f(c[3]), z=f(c[4]), zErr=f(c[5]), mK=f(c[6]), vx=f(c[7]), vy=f(c[9]), vz=f(c[11]), vzErr=f(c[12]), type=c[17])
    return out


def elements(n, e, a, vn, ve, va, gm, epoch):
    """State [N, E, away] in AU, AU/yr -> the elements js/sgra/orbits.js reads."""
    r = math.sqrt(n * n + e * e + a * a); v2 = vn * vn + ve * ve + va * va
    h = (e * va - a * ve, a * vn - n * va, n * ve - e * vn); H = math.sqrt(sum(k * k for k in h))
    A = 1 / (2 / r - v2 / gm); rv = n * vn + e * ve + a * va
    ev = [((v2 - gm / r) * p - rv * q) / gm for p, q in ((n, vn), (e, ve), (a, va))]; ec = math.sqrt(sum(k * k for k in ev))
    # basis(): P x Q = (sin O sin i, -cos O sin i, cos i) in [N, E, away]
    i = math.acos(max(-1, min(1, h[2] / H))); O = math.atan2(h[0], -h[1])
    c, s = math.cos(O), math.sin(O); up = (-s * math.cos(i), c * math.cos(i), math.sin(i))
    w = math.atan2(sum(p * q for p, q in zip(ev, up)), ev[0] * c + ev[1] * s)
    P = 2 * math.pi * math.sqrt(A ** 3 / gm); E = math.atan2(rv / math.sqrt(gm * A), 1 - r / A); M = E - ec * math.sin(E)
    return dict(a=A, e=ec, i=math.degrees(i) % 360, node=math.degrees(O) % 360, arg=math.degrees(w) % 360, tPeri=epoch - M / (2 * math.pi) * P, P=P)


def ecc(n, e, a, vn, ve, va, gm):
    h2 = (e * va - a * ve) ** 2 + (a * vn - n * va) ** 2 + (n * ve - e * vn) ** 2
    en = (vn * vn + ve * ve + va * va) / 2 - gm / math.sqrt(n * n + e * e + a * a)
    return math.sqrt(max(0, 1 + 2 * en * h2 / gm ** 2)) if en < 0 else 1 + en


def build(src):
    tex = {}
    for key, want in SHA.items():
        aid, member = key.rsplit('/', 1); raw = pc_source(aid, src)[member]; got = hashlib.sha256(raw).hexdigest()
        if got != want:
            sys.exit(f'{key}: sha256 {got} is not the pinned {want}')
        tex[aid] = raw.decode('utf-8', 'replace')
    data = open(stars.OUT).read()
    mass = json.loads(re.search(r'SGRA_MASS_MSUN = Object.freeze\((\[.*?\])\)', data).group(1))[0]
    dist = json.loads(re.search(r'SGRA_DIST_PC = Object.freeze\((\[.*?\])\)', data).group(1))[0]
    gm = GAUSS * mass; H, W, X = habibi(tex['1708.06353']), cuadra(tex['0705.0769']), paumard(tex['astro-ph/0601268'])
    rows = []
    for k, w in W.items():
        p = X[k]; name = {40: 'IRS 16SE2', 41: 'IRS 33E', 48: 'IRS 13E4', 51: 'IRS 13E2'}.get(k) or (('IRS ' + w['name']) if w['name'] and w['name'][0].isdigit() else w['name'] or f'E{k}')
        o = dict(id=k, name=name, type=p['type'].replace(' ?', '').replace('?', ''), mK=p['mK'], vw=w['vw'], mdot=float('%.4g' % w['mdot']))
        if k == 23:  # IRS 16SW is S97, orbit in stars-data.js
            rows.append(dict(o, orbit='S97', z='measured')); continue
        n, e = p['y'] * dist, p['x'] * dist; vn, ve, va = p['vy'] * dist / R0_VEL / KM_S, p['vx'] * dist / R0_VEL / KM_S, p['vz'] / KM_S
        if p['z'] is not None:
            a, how = p['z'] * dist, 'disc'
        else:
            for k2 in range(11):  # two stars read as unbound; their line-of-sight speed is eased toward 0 inside its own error
                va2 = va - math.copysign(min(abs(va), k2 / 10 * p['vzErr'] / KM_S), va)
                best = min(range(-6000, 6001), key=lambda q: ecc(n, e, q * 0.005 * dist, vn, ve, va2, gm)); a, how = best * 0.005 * dist, 'roundest' if k2 == 0 else 'eased'
                if ecc(n, e, a, vn, ve, va2, gm) < 0.95:
                    break
            va = va2
        el = elements(n, e, a, vn, ve, va, gm, EPOCH)
        if not 0 <= el['e'] < 1:
            sys.exit(f'{name}: unbound')
        rows.append(dict(o, z=how, aAs=[round(el['a'] / dist, 5), 0], e=[round(el['e'], 5), 0], iDeg=[round(el['i'], 3), 0], nodeDeg=[round(el['node'], 3), 0], argDeg=[round(el['arg'], 3), 0], tPeri=[round(el['tPeri'], 2), 0], periodYr=[round(el['P'], 2), 0]))
    js = ('// GENERATED by scripts/build-sgra-emitters.py from the LaTeX sources of arXiv:1708.06353 (Habibi et al. 2017),\n'
          '// arXiv:0705.0769 (Cuadra et al. 2008) and arXiv:astro-ph/0601268 (Paumard et al. 2006). Never hand-edit.\n'
          '// ATMOSPHERES: [value, +error, -error]: T kelvin, logg cgs, logL and R, M in Suns.\n'
          '// FEEDERS: vw km/s, mdot Suns a year; orbit elements as in stars-data.js (errors 0 = not worked out).\n'
          '// z: where its depth comes from: "disc" (Paumard\'s table), "roundest" (assumed: the least eccentric orbit), "eased" (the same, its line-of-sight speed reduced inside its error), "measured".\n')
    js += 'export const ATMOSPHERES = Object.freeze({\n' + ''.join(f'    {k}: {json.dumps(v)},\n' for k, v in H.items()) + '});\n'
    js += 'export const FEEDERS = Object.freeze([\n' + ''.join('    ' + json.dumps(r) + ',\n' for r in rows) + ']);\n'
    return js


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--check', action='store_true'); ap.add_argument('--src'); a = ap.parse_args()
    js = build(a.src)
    if a.check:
        sys.exit('js/sgra/emitters-data.js is stale') if open(OUT).read() != js else print('emitters-data.js is current')
    else:
        open(OUT, 'w').write(js); print('wrote', os.path.relpath(OUT, ROOT), js.count('"vw"'), 'feeding stars')
