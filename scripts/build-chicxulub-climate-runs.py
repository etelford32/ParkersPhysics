#!/usr/bin/env python3
"""
The published climate runs of the Chicxulub winter, read off one figure (plan §AI).

  Morgan, J. V., Bralower, T. J., Brugger, J. & Wünnemann, K. (2022), "The Chicxulub impact and its environmental
  consequences", Nature Reviews Earth & Environment 3, 338–354. Accepted copy: par.nsf.gov/servlets/purl/10349743

  Fig. 4a   eight runs of three climate models: the change of global mean surface temperature, one point a year, 0–20 yr
            (Tabor et al. 2020; Senel et al. 2021; Brugger et al. 2021). The curves are VECTOR lines in the PDF with one vertex
            a year, so the numbers are the authors' own, to the width of the PDF's rounding (~0.01 °C).
  Fig. 4b,c surface air temperature before the impact and in year 3, the coldest (Brugger et al. 2021, 100 Gt of sulfur,
            115 Gt of carbon; CC BY 4.0): 16 × 24 cells of flat colour, matched to the figure's own colour bar.

    python3 scripts/build-chicxulub-climate-runs.py --pdf par1.pdf [--check]

  LAND_SHARE  how much of each cell is land on the page's own map of 66 million years ago (data/chicxulub/paleodem-66.json.gz,
            Scotese & Wright 2018, CC BY 4.0): the two geographies are not the same, and this says which cells are safely one or the other.

Needs poppler's pdftocairo and Pillow. Writes js/chicxulub/climate-runs-data.js. The PDF is sha-pinned and not committed.
"""
import argparse, gzip, hashlib, io, json, math, re, subprocess, sys, tempfile, os
SHA = 'f6b8dfba7873346e9650a4bfffd92b713e9b6d06174d1dc029bd233641eae685'
PAGE = 10
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'js', 'chicxulub', 'climate-runs-data.js')
RUNS = [  # in the order the figure draws them: colour, dashed or solid, id
    ('0,33,59', False, 'tabor-sulfate'), ('0,0,0', False, 'tabor-soot'), ('78,27,27', False, 'tabor-dust'),
    ('0,45,70', True, 'senel-sulfate'), ('0,0,0', True, 'senel-soot'), ('78,27,27', True, 'senel-dust'),
    ('64,33,60', False, 'brugger-1615'), ('27,76,75', False, 'brugger-115')]

def attr(a, k):
    m = re.search(r'(?:^|\s)%s="([^"]*)"' % k, a); return m and m.group(1)

def rgb(s):
    m = re.match(r'rgb\(([\d.]+)%, ([\d.]+)%, ([\d.]+)%\)', s or ''); return m and tuple(float(x) for x in m.groups())

def matrix(s):
    return [float(x) for x in re.findall(r'-?\d+\.?\d*(?:e-?\d+)?', s)] if s else [1, 0, 0, 1, 0, 0]

def read(pdf):
    raw = open(pdf, 'rb').read(); got = hashlib.sha256(raw).hexdigest()
    if got != SHA: sys.exit(f'the PDF is not the one this was read from: {got}')
    with tempfile.TemporaryDirectory() as d:
        svg = os.path.join(d, 'p.svg'); subprocess.run(['pdftocairo', '-svg', '-f', str(PAGE), '-l', str(PAGE), pdf, svg], check=True)
        subprocess.run(['pdftocairo', '-png', '-r', '600', '-f', str(PAGE), '-l', str(PAGE), '-singlefile', pdf, os.path.join(d, 'p')], check=True)
        box = subprocess.run(['pdftotext', '-bbox', '-f', str(PAGE), '-l', str(PAGE), pdf, '-'], check=True, capture_output=True, text=True).stdout
        from PIL import Image
        im = Image.open(os.path.join(d, 'p.png')).convert('RGB'); im.load(); return open(svg).read(), im, box

def points(d): n = [float(x) for x in re.findall(r'-?\d+\.?\d*(?:e-?\d+)?', d)]; return list(zip(n[0::2], n[1::2]))

def curves(svg):
    lines, ticks = [], []
    for m in re.finditer(r'<path ([^>]*)/>', svg):
        a = m.group(1)
        if attr(a, 'fill') != 'none': continue
        A = matrix(attr(a, 'transform')); p = [(A[0] * x + A[2] * y + A[4], A[1] * x + A[3] * y + A[5]) for x, y in points(attr(a, 'd'))]
        if len(p) == 21 and p[0][0] < 180 and p[-1][0] > 540 and max(y for _, y in p) < 170: lines.append((rgb(attr(a, 'stroke')), attr(a, 'stroke-dasharray') is not None, p))
        if len(p) == 2 and abs(p[0][1] - p[1][1]) < 0.01 and abs(p[0][0] - 174.418) < 0.01 and 3 < abs(p[1][0] - p[0][0]) < 4: ticks.append(p[0][1])
    ticks = sorted(ticks)                                   # 0, −10, −20 °C from the top down
    assert len(ticks) == 3 and abs((ticks[2] - ticks[1]) - (ticks[1] - ticks[0])) < 0.01, ticks
    per = (ticks[2] - ticks[0]) / 20; out = {}
    assert len(lines) == len(RUNS), len(lines)
    for (c, dash, p), (want, wd, key) in zip(lines, RUNS):
        assert ','.join(str(int(x + 0.5)) for x in c) == want and dash == wd, (c, dash, key)
        yr = (p[-1][0] - p[0][0]) / 20; assert all(abs((x - p[0][0]) / yr - i) < 0.01 for i, (x, _) in enumerate(p)), key
        out[key] = [round((ticks[0] - y) / per, 2) + 0.0 for _, y in p]
    return out

def maps(svg, im, box):
    cells = []
    for m in re.finditer(r'<path ([^>]*)/>', svg):
        a = m.group(1); c = rgb(attr(a, 'fill'))
        if not c or attr(a, 'transform'): continue
        p = points(attr(a, 'd'))[:4]; x0, x1, y0, y1 = min(q[0] for q in p), max(q[0] for q in p), min(q[1] for q in p), max(q[1] for q in p)
        if 11 < x1 - x0 < 11.7 and 3.6 < y1 - y0 < 3.95 and 225 < y0 < 320: cells.append((x0, y0, c))
    k = 600 / 72; out = []
    words = [(float(a), float(b), w.replace('–', '-')) for a, b, w in re.findall(r'<word xMin="([\d.]+)" yMin="346\.\d+" xMax="([\d.]+)"[^>]*>([^<]*)</word>', box)]
    for lo, hi in ((150, 350), (360, 560)):
        w = {int(t): (a + b) / 2 for a, b, t in words if lo < a < hi and re.match(r'^-?\d+$', t)}
        # the minus signs are wider than the digits they shift: the ticks are where 0 and ±20 are evenly spaced, read off 0, 20, 40
        per = (w[40] - w[0]) / 40; bar = []
        for px in range(int((w[0] - 49 * per) * k), int((w[0] + 49 * per) * k) + 1): bar.append(((px / k - w[0]) / per, im.getpixel((px, int(340.4 * k)))))
        part = [c for c in cells if lo < c[0] < hi]; assert len(part) == 384, len(part)
        xs = sorted({round(c[0], 0) for c in part}); ys = sorted({round(c[1], 0) for c in part}); grid = [[None] * 16 for _ in range(24)]; worst = 0
        X = [min(c[0] for c in part) + i * 11.355 for i in range(16)]; Y = [min(c[1] for c in part) + j * 3.785 for j in range(24)]
        for x, y, c in part:
            i = min(range(16), key=lambda q: abs(X[q] - x)); j = min(range(24), key=lambda q: abs(Y[q] - y)); v = tuple(x * 2.55 for x in c)
            d = [sum((a - b) ** 2 for a, b in zip(v, q)) for _, q in bar]; e = min(d); worst = max(worst, e ** 0.5); near = [t for (t, _), q in zip(bar, d) if q <= e + 0.5]
            assert grid[j][i] is None; grid[j][i] = round(sum(near) / len(near), 1) + 0.0
        assert worst < 6, worst; out.append((grid, worst))
    return out

def land_share():
    d = json.load(gzip.open(os.path.join(os.path.dirname(os.path.dirname(OUT)), '..', 'data', 'chicxulub', 'paleodem-66.json.gz'))); g = d['meta']['grid']; z = d['z']
    assert g['lat0'] == 90 and g['lon0'] == -180 and g['stepDeg'] == 1 and len(z) == g['nLat'] * g['nLon']
    out = []
    for r in range(24):
        row = []
        for c in range(16):
            s = w = 0
            for a in range(8):                               # nodes on a cell's edge count half on each side
                la = 90 - 7.5 * r - a - (0 if r % 2 == 0 else 0.5)
                if la < 90 - 7.5 * (r + 1) - 1e-9: continue
                ka = math.cos(math.radians(la)) * (0.5 if a == 0 and r % 2 == 0 else 1)
                for b in range(45):
                    lo = 22.5 * c + (b + 0.5) / 2; j = int(round((lo + 180) % 360)); s += ka * (z[int(round(90 - la)) * g['nLon'] + j] > 0); w += ka
            row.append(round(s / w, 2))
        out.append(row)
    return out

def text(cur, mp, land):
    o = io.StringIO(); w = o.write
    w('/**\n * GENERATED by scripts/build-chicxulub-climate-runs.py (--check) — never edit by hand.\n * Read off Fig. 4 of Morgan et al. 2022, Nat. Rev. Earth Environ. 3, 338 (accepted copy: par.nsf.gov 10349743).\n'
      ' * GLOBAL_YEARLY: change of global mean surface temperature, °C, years 0–20 (Fig. 4a, one vertex a year).\n'
      ' * MAP_BEFORE / MAP_COLDEST: surface air temperature, °C, before and in year 3 (Fig. 4b,c, adapted there from Brugger et al. 2021, CC BY 4.0):\n'
      ' * 24 rows from 90° N down in 7.5° steps, 16 columns from 0° E in 22.5° steps, on that model\'s own geography of 66 million years ago.\n */\n')
    w('export const GLOBAL_YEARLY = Object.freeze({\n'); [w(f"    '{k}': [{', '.join(f'{x:g}' for x in v)}],\n") for k, v in cur.items()]; w('});\n')
    for name, (g, _) in zip(('MAP_BEFORE', 'MAP_COLDEST'), mp): w(f'export const {name} = Object.freeze([\n'); [w(f"    [{', '.join(f'{x:g}' for x in r)}],\n") for r in g]; w(']);\n')
    w('/** Share of land in each cell on the page\'s own map (PaleoDEM, Scotese & Wright 2018, CC BY 4.0). */\nexport const LAND_SHARE = Object.freeze([\n'); [w(f"    [{', '.join(f'{x:g}' for x in r)}],\n") for r in land]; w(']);\n')
    return o.getvalue()

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--pdf', required=True); ap.add_argument('--check', action='store_true'); a = ap.parse_args()
    svg, im, box = read(a.pdf); cur, mp = curves(svg), maps(svg, im, box); t = text(cur, mp, land_share())
    if a.check:
        same = open(OUT).read() == t; print('in sync' if same else 'DIFFERS'); sys.exit(0 if same else 1)
    open(OUT, 'w').write(t); print(f'wrote {OUT}: {len(cur)} curves, 2 maps, colour match within {max(m[1] for m in mp):.1f} of 255')
main()
