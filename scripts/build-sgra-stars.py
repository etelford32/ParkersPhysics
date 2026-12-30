#!/usr/bin/env python3
"""Bake the measured S-star orbits round Sagittarius A* for sagittarius.html.

    python3 scripts/build-sgra-stars.py             # download, verify, write
    python3 scripts/build-sgra-stars.py --check     # fail if the module is stale
    python3 scripts/build-sgra-stars.py --src DIR   # DIR/<arxiv id>.src already downloaded

Every number is read from a paper's OWN LaTeX source (arxiv.org/e-print), whose
table file is sha256-pinned. Nothing is typed:

  * GRAVITY Collaboration 2024 (arXiv:2409.12261): mass and distance of Sgr A*,
    and the OSCULATING elements of S2, S29, S38 and S55 with their errors.
  * Gillessen et al. 2017 (arXiv:1611.09144), Table 3: elements, spectral class
    and K magnitude of 40 stars. The four above are taken from the 2024 fit;
    S111 is unbound and is left out.
  * GRAVITY+ Collaboration 2026 (arXiv:2607.12664), Extended Data Table 2: S301,
    the star that passes closest. No spectrum has been taken of it, so nobody
    knows which of two mirror-image orbits it is on: the first is the row, the
    second is `alt`. `expect` is what the paper infers from its brightness alone.
    The paper does not say which date the elements describe. It is worked out here:
    they fit its 20 measured points (chi-square 27 for 39 of the 40 numbers, the
    paper's own 25.9) only as the orbit BEFORE the pass of 2023, any date on that
    leg alike, so tOsc is the farthest point of it; read as the orbit after the pass
    they miss by 15,000. tests/sgra-s301.mjs holds both.

It also holds the hand-written measurements in js/sgra/constraints.js to the
same sources: each row names a file and an exact string that must stand in it.

Output: js/sgra/stars-data.js (GENERATED - never hand-edit). Stdlib only.
"""
import argparse, hashlib, io, json, os, re, subprocess, sys, tarfile, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'js', 'sgra', 'stars-data.js')
# sha256 of each .tex file read
SHA = {
    '2409.12261/aa_submission.tex': 'e50cd934aa1d03f759525e7216981ac768c236959b88f7130e08cf175e8d8f08',
    '2607.12664/sn-article.tex': 'c2361686f0c4cf125d283fa0452180495823e15a391810d8c47d7ed492f744e2',
    '1611.09144/paper.tex': '5d1919a632f9b0d665bb1015ee20997a4c42984f06b56fe2897908b3f05e170a',
}


def source(aid, src):
    if src:
        data = open(os.path.join(src, aid.replace('/', '_') + '.src'), 'rb').read()
    else:
        data = urllib.request.urlopen('https://arxiv.org/e-print/' + aid, timeout=180).read()
    out = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:*') as tf:
        for m in tf.getmembers():
            if m.isfile() and m.name.endswith('.tex'):
                out[os.path.normpath(m.name)] = tf.extractfile(m).read()
    return out


def num(s):
    s = s.replace('$', '').replace('{', '').replace('}', '').replace('\\', ' ').strip()
    m = re.match(r'^([-+]?[\d.]*)\s*(?:times)?\s*(?:10\^([-+]?\d+))?$', s)
    if not m or (not m.group(1) and not m.group(2)):
        raise ValueError(s)
    return float(m.group(1) or 1) * 10 ** int(m.group(2) or 0)


def gravity24(tex):
    a = tex.index('parameter & value & error & prior & error')
    body = tex[a:tex.index('\\end{table}', a)]
    out, star = {'frame': {}}, None
    keys = {'a': 'aAs', 'e': 'e', 'i': 'iDeg', '\\Omega': 'nodeDeg', '\\omega': 'argDeg', 't_{peri}': 'tPeri'}
    for line in body.split('\\\\'):
        m = re.search(r'\\textbf\{(S\d+)\}', line)
        if m:
            star = m.group(1); out[star] = {}
        c = [x.strip() for x in line.replace('\\hline', ' ').split('&')]
        if len(c) < 3:
            continue
        k = re.match(r'^\$([^$]+)\$', c[0])
        if not k:
            continue
        k = k.group(1).strip()
        if star is None and k in ('M_\\bullet', 'R_0'):
            out['frame'][k] = [num(c[1]), num(c[2])]
        elif star and k in keys:
            err = c[2].strip()
            # S29's epoch error is printed as "\\times 10^{-4}" with no digit in front: read as 1e-4.
            out[star][keys[k]] = [num(c[1]), float('%.6g' % num(re.sub(r'^\$\\times', '$1\\\\times', err)))]
    conv = re.search(r'i\.e\., ([\d.]+) for S2, ([\d.]+) for S29, ([\d.]+) for S38, and ([\d.]+) for S55', tex)
    for s, t in zip(('S2', 'S29', 'S38', 'S55'), conv.groups()):
        out[s]['tOsc'] = float(t)
        assert set(out[s]) == set(keys.values()) | {'tOsc'}, (s, out[s])
    return out


def gillessen17(tex):
    a = tex.index("Star& $a$['']")
    rows, out = tex[a:tex.index('\\end{tabular}', a)].split('\\\\')[1:], {}
    for r in rows:
        c = [x.strip().strip('$').strip() for x in r.replace('\\hline', '').split('&')]
        if len(c) != 11:
            continue
        pm = lambda s: [float(x) for x in s.split('\\pm')]
        if 'N.A' in c[7]:
            continue  # S111: hyperbolic, no period
        out[c[0]] = dict(aAs=pm(c[1]), e=pm(c[2]), iDeg=pm(c[3]), nodeDeg=pm(c[4]), argDeg=pm(c[5]),
                         tPeri=pm(c[6]), periodYr=pm(c[7]), sp=c[8] or None, mK=float(c[9]))
    return out


def s301(tex):
    a = tex.index('Best-fit orbit parameters for S301'); body = tex[a:tex.index('\\end{tabular}', a)]
    keys, one, two = {'a': 'aAs', 'e': 'e', 'i': 'iDeg', '\\Omega': 'nodeDeg', '\\omega': 'argDeg', 't_P': 'tPeri', 'P': 'period'}, {}, {}
    for line in body.replace('\\hline', ' ').split('\\\\'):
        c = [x.strip() for x in line.split('&')]
        k = keys.get(c[0].replace('$', ' ').split()[0]) if c[0].strip() else None
        if k and len(c) == 5:
            one[k], two[k] = [num(c[1]), num(c[2])], [num(c[3]), num(c[4])]
    assert set(one) == set(keys.values()), one
    assert one['aAs'] == two['aAs'] and one['period'] == two.pop('period'); period = one.pop('period')
    one['aAs'] = [round(v / 1000, 7) for v in one['aAs']]; two.pop('aAs')
    mk = float(re.search(r'\$m_K=([\d.]+) \\pm 0\.3\$ S301 is', tex).group(1)); lum = float(re.search(r'it has \$L=([\d.]+)\\,L_\\odot\$', tex).group(1))
    rad = [float(x) for x in re.search(r"S301's radius is between \$\\sim ([\d.]+)\\,R_\\odot\$ and \$\\sim([\d.]+)", tex).groups()]; mass = float(re.search(r'corresponding to a mass of just below \$([\d.]+)', tex).group(1))
    return dict(name='S301', ref='gravityplus2026', sp=None, mK=mk, **one, periodErr=period[1], tOsc=round(one['tPeri'][0] - period[0] / 2, 2), alt=two, expect=dict(L=lum, R=rad, M=mass, type='F'))


def build(src):
    tex = {}
    for key, want in SHA.items():
        aid, member = key.split('/', 1)
        raw = source(aid, src)[member]
        got = hashlib.sha256(raw).hexdigest()
        if got != want:
            sys.exit(f'{key}: sha256 {got} is not the pinned {want}')
        tex[aid] = raw.decode('utf-8', 'replace')
    g, old = gravity24(tex['2409.12261']), gillessen17(tex['1611.09144'])
    assert len(old) == 39, len(old)
    stars = []
    for name, o in old.items():
        row = dict(name=name, ref='gillessen2017', sp=o['sp'], mK=o['mK'])
        if name in g:
            row.update(ref='gravity2024', **g[name])
        else:
            row.update({k: v for k, v in o.items() if k not in ('sp', 'mK')})
        stars.append(row)
    stars.append(s301(tex['2607.12664']))
    stars.sort(key=lambda s: (s['ref'] == 'gillessen2017', s['aAs'][0]))
    f = g['frame']
    head = ('// GENERATED by scripts/build-sgra-stars.py from the LaTeX sources of arXiv:2409.12261 (GRAVITY 2024),\n'
            '// arXiv:2607.12664 (S301, GRAVITY+ 2026) and arXiv:1611.09144 (Gillessen et al. 2017). Never hand-edit: run the script, or --check it.\n'
            '// [value, 1-sigma error]. aAs arcsec, angles degrees, times Julian years. GRAVITY rows are\n'
            '// osculating elements at tOsc and carry no period (it follows from the mass and distance).\n'
            '// S301: `alt` is the other orbit it may be on; `expect` is inferred from its brightness, not seen.\n')
    js = head + f"export const SGRA_MASS_MSUN = Object.freeze({json.dumps([round(f['M_' + chr(92) + 'bullet'][0] * 1e6), round(f['M_' + chr(92) + 'bullet'][1] * 1e6)])});\n"
    js += f"export const SGRA_DIST_PC = Object.freeze({json.dumps(f['R_0'])});\n"
    js += 'export const STARS = Object.freeze([\n' + ''.join('    ' + json.dumps(s) + ',\n' for s in stars) + ']);\n'
    return js


def check_constraints(src):
    out = subprocess.run(['node', '--input-type=module', '-e',
                          "import('./js/sgra/constraints.js').then(m=>console.log(JSON.stringify(m.QUOTES)))"],
                         cwd=ROOT, capture_output=True, text=True)
    if out.returncode:
        sys.exit(out.stderr)
    quotes, cache, bad = json.loads(out.stdout), {}, 0
    for q in quotes:
        if q['arxiv'] not in cache:
            cache[q['arxiv']] = {k: re.sub(r'\s+', ' ', v.decode('utf-8', 'replace')) for k, v in source(q['arxiv'], src).items()}
        body = cache[q['arxiv']].get(q['file'], '')
        if re.sub(r'\s+', ' ', q['find']) not in body:
            bad += 1
            print('NOT FOUND', q['id'], q['arxiv'], q['file'], q['find'])
    print(f'{len(quotes) - bad}/{len(quotes)} quoted measurements stand in their papers')
    return bad


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--src')
    a = ap.parse_args()
    js = build(a.src)
    if a.check:
        bad = check_constraints(a.src)
        if open(OUT).read() != js:
            sys.exit('js/sgra/stars-data.js is stale')
        sys.exit(1 if bad else print('stars-data.js is current') or 0)
    open(OUT, 'w').write(js)
    print('wrote', os.path.relpath(OUT, ROOT), js.count('"name"'), 'stars')
