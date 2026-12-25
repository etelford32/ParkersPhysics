#!/usr/bin/env python3
"""Bake the Milky Way's MEASURED spiral arms for the Galaxy Map.

    python3 scripts/build-galaxy-arms.py            # download, verify, write
    python3 scripts/build-galaxy-arms.py --check    # fail if the module is stale
    python3 scripts/build-galaxy-arms.py --src <e-print tarball>

Source: Reid et al. 2019, "Trigonometric Parallaxes of High-mass Star Forming
Regions: Our View of the Milky Way" (ApJ 885, 131; arXiv:1910.03357) - the
paper's OWN LaTeX source from arxiv.org/e-print, sha256-pinned. Two tables
are read from it and nothing is typed:

  * Table 2 "Spiral Arm Characteristics": per arm the kink azimuth and
    radius, the pitch angle either side of the kink, the azimuth range the
    parallax data cover and the arm's Gaussian width (R0 = 8.15 kpc).
  * Table 1 "Parallaxes & Proper Motions of High-mass Star Forming Regions":
    each source's galactic coordinates (from its G-name, 0.01 deg), its
    parallax and the arm the authors assign it to.

The spiral form (their Section 4): ln(R/R_kink) = -(beta - beta_kink) tan(psi),
beta = galactocentric azimuth, 0 toward the Sun, increasing in the direction
of Galactic rotation.

Output: js/galaxy-arms-data.js (GENERATED - never hand-edit). Stdlib only.
"""
import argparse, hashlib, io, json, os, re, sys, tarfile, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'js', 'galaxy-arms-data.js')
URL = 'https://arxiv.org/e-print/1910.03357'
SHA256 = '8908d5ac920a057a2cf10a6a2237d7994206eb8c109474df8470c52b5f259137'
MEMBER = 'Reid_arXiv.tex'


def fetch(given):
    data = open(given, 'rb').read() if given else urllib.request.urlopen(URL, timeout=120).read()
    got = hashlib.sha256(data).hexdigest()
    if got != SHA256:
        sys.exit(f'arXiv e-print sha256 {got} is not the pinned {SHA256}')
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:*') as tf:
        return tf.extractfile(MEMBER).read().decode('utf-8', 'replace')


def clean(cell):
    c = re.sub(r'\\phantom\{\d\}|\\p(?![a-z])', '', cell).replace('$', '').replace('\\\\', '')
    return c.strip()


def pm(cell):
    """'3.52\\pm0.26' -> (3.52, 0.26); '15' -> (15.0, None)."""
    c = clean(cell)
    if '\\pm' in c:
        a, b = c.split('\\pm')
        return float(a), float(b)
    return float(c), None


def table(tex, caption):
    i = tex.index('\\tablecaption{' + caption)
    a = tex.index('\\startdata', i) + len('\\startdata')
    b = tex.index('\\enddata', a)
    rows = []
    for ln in tex[a:b].splitlines():
        ln = ln.strip()
        if not ln or ln.startswith('%') or '&' not in ln:
            continue
        rows.append([c for c in ln.split('&')])
    return rows


def build(tex):
    m = re.search(r'The models assume \$\\Ro=([\d.]+)\$ kpc', tex)
    if not m:
        sys.exit('R0 statement not found in the arm table notes')
    r0 = float(m.group(1))

    arms = []
    for r in table(tex, 'Spiral Arm Characteristics'):
        if len(r) != 9:
            sys.exit(f'arm row has {len(r)} cells: {r}')
        lo, hi = [float(x) for x in clean(r[3]).split('\\rightarrow')]
        bk, bk_e = pm(r[4]); rk, rk_e = pm(r[5]); p1, p1_e = pm(r[6]); p2, p2_e = pm(r[7]); w, w_e = pm(r[8])
        tang = clean(r[2])
        arms.append({'name': clean(r[0]), 'n': int(clean(r[1])),
                     'tangencyDeg': None if tang == '...' else float(tang),
                     'betaRangeDeg': [lo, hi],
                     'betaKinkDeg': bk, 'betaKinkErr': bk_e,
                     'rKinkKpc': rk, 'rKinkErr': rk_e,
                     'pitchBelowDeg': p1, 'pitchBelowErr': p1_e,
                     'pitchAboveDeg': p2, 'pitchAboveErr': p2_e,
                     'widthKpc': w, 'widthErr': w_e})
    if [a['name'] for a in arms] != ['3-kpc(N)', 'Norma', 'Sct-Cen', 'Sgr-Car', 'Local', 'Perseus', 'Outer']:
        sys.exit('unexpected arm list: ' + str([a['name'] for a in arms]))

    masers = []
    for r in table(tex, 'Parallaxes \\& Proper Motions of High-mass Star Forming Regions'):
        if len(r) != 10:
            sys.exit(f'maser row has {len(r)} cells: {r}')
        g = re.match(r'G(\d+\.\d+)([+-])(\d+\.\d+)$', clean(r[0]).replace(' ', ''))
        if not g:
            sys.exit('unreadable source name: ' + r[0])
        l = float(g.group(1)); b = float(g.group(3)) * (1 if g.group(2) == '+' else -1)
        par, par_e = pm(r[4])
        masers.append([clean(r[0]).replace(' ', ''), l, b, par, par_e, clean(r[8])])
    if len(masers) < 190:
        sys.exit(f'only {len(masers)} maser rows read')

    body = {
        'source': 'Reid et al. 2019, ApJ 885, 131 (arXiv:1910.03357): Table 2 (spiral arm characteristics) and Table 1 (parallaxes), read from the paper\'s LaTeX source',
        'sha256': SHA256,
        'r0Kpc': r0,
        'form': 'ln(R/R_kink) = -(beta - beta_kink) tan(psi); beta = 0 toward the Sun, increasing with Galactic rotation; psi = pitchBelow for beta <= beta_kink, pitchAbove beyond',
        'arms': arms,
        'maserColumns': ['name', 'l_deg', 'b_deg', 'parallax_mas', 'parallax_err_mas', 'arm'],
        'masers': masers,
    }
    text = ('// GENERATED by scripts/build-galaxy-arms.py - never hand-edit.\n'
            '// The Milky Way\'s measured spiral arms: Reid et al. 2019\'s fitted arm table and\n'
            '// the parallax sources it was fitted to, as printed in the paper.\n'
            'export const REID2019 = ' + json.dumps(body, separators=(',', ':'), ensure_ascii=False)
            .replace('},{', '},\n{').replace('],[', '],\n[') + ';\n')
    return text, len(arms), len(masers)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--src')
    a = ap.parse_args()
    text, na, nm = build(fetch(a.src))
    if a.check:
        cur = open(OUT, encoding='utf-8').read() if os.path.exists(OUT) else ''
        if cur != text:
            sys.exit('js/galaxy-arms-data.js is stale: run scripts/build-galaxy-arms.py')
        print(f'galaxy arms: up to date ({na} arms, {nm} parallax sources)')
        return
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(text)
    print(f'wrote {os.path.relpath(OUT, ROOT)}: {na} arms, {nm} parallax sources, {len(text)} bytes')


if __name__ == '__main__':
    main()
