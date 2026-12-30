#!/usr/bin/env python3
"""Bake the 20 measured positions of the star S301, for sagittarius.html.

    python3 scripts/build-sgra-s301-points.py [--src DIR] [--check]

The discovery paper (arXiv:2607.12664) prints no table of positions, but its
Figure 2 is vector art: every dot, error bar and axis tick is a drawn shape with
its own coordinates. This reads them out and turns them into dates and offsets.
CHECKS, all of which must hold or nothing is written:
  * every night whose date the paper prints (Extended Data Table 1) must come out
    within 0.004 years; the printed date is then the one kept;
  * the same date must come out of both panels (east and north);
  * the paper's own fit has 34 degrees of freedom and 6 unknowns: 20 points.
Needs `pdftocairo` (poppler-utils). --src: a directory holding 2607.12664.src.
Output: js/sgra/s301-points.js (GENERATED - never hand-edit).
"""
import argparse, hashlib, io, json, os, re, subprocess, sys, tarfile, tempfile, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'js', 'sgra', 's301-points.js')
AID = '2607.12664'
SHA = 'ff540a7817743587ad91d4ddddf1d197f87708197bb7ba23c6b2cf7a08b9d0b3'  # Fig2.pdf


def shapes(svg):
    dots, lines = [], []
    for p in re.findall(r'<path ([^>]*?)/>', svg):
        at = lambda k: (re.search(r'(?<![\w-])' + k + r'="([^"]*)"', p) or [None, ''])[1]
        m = [1, 0, 0, 1, 0, 0]
        if at('transform'):
            m = [float(x) for x in re.search(r'matrix\(([^)]*)\)', at('transform')).group(1).split(',')]
        ops = [(c, [float(x) for x in a.split()]) for c, a in re.findall(r'([MLCZ])([^MLCZ]*)', at('d'))]
        xy = [(m[0] * a[-2] + m[2] * a[-1] + m[4], m[1] * a[-2] + m[3] * a[-1] + m[5]) for _, a in ops if a]
        if not xy:
            continue
        xs, ys = [q[0] for q in xy], [q[1] for q in xy]
        if at('fill').startswith('rgb(83.5') and any(c == 'C' for c, _ in ops) and max(xs) - min(xs) < 2.5:
            dots.append(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2))
        elif at('stroke') and at('fill') in ('', 'none') and len(xy) == 2:
            lines.append(xy)
    return dots, lines


def build(src):
    data = open(os.path.join(src, AID + '.src'), 'rb').read() if src else urllib.request.urlopen('https://arxiv.org/e-print/' + AID, timeout=180).read()
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:*') as tf:
        files = {os.path.normpath(m.name): tf.extractfile(m).read() for m in tf.getmembers() if m.isfile() and m.name.endswith(('Fig2.pdf', '.tex'))}
    fig = files['Fig2.pdf']; got = hashlib.sha256(fig).hexdigest()
    if got != SHA:
        sys.exit(f'Fig2.pdf: sha256 {got} is not the pinned {SHA}')
    with tempfile.TemporaryDirectory() as d:
        open(os.path.join(d, 'f.pdf'), 'wb').write(fig)
        subprocess.run(['pdftocairo', '-svg', os.path.join(d, 'f.pdf'), os.path.join(d, 'f.svg')], check=True, stderr=subprocess.DEVNULL)
        dots, lines = shapes(open(os.path.join(d, 'f.svg')).read())
    # five groups of 20 dots: east, its misses, north, its misses (small dots), then the sky map (large, dropped above)
    assert len(dots) == 80, len(dots)
    east, north = dots[:20], dots[40:60]
    tick = lambda horizontal: [l for l in lines if abs(l[0][horizontal] - l[1][horizontal]) < 1e-6 and abs(abs(l[0][1 - horizontal] - l[1][1 - horizontal]) - 3.49) < 0.05]
    xt = sorted({round(l[0][0], 3) for l in tick(0)})
    left, right = [x for x in xt if x < 200], [x for x in xt if x > 230 and abs((x - 241.777) / 10.8825 - round((x - 241.777) / 10.8825)) < 0.02]
    assert len(left) == len(right) == 15, (left, right)  # one tick a year, 2016 to 2030
    year = lambda x, t: 2016 + 14 * (x - t[0]) / (t[-1] - t[0])
    ys = lambda x0, top: sorted({round(l[0][1], 3) for l in tick(1) if abs(max(l[0][0], l[1][0]) - x0) < 0.2 and l[0][1] < top})
    e, n = ys(left[0], 366), ys(right[0], 366)
    assert len(e) == 5 and len(n) == 4, (e, n)  # east 0, -20 … -80 mas downward; north 60 … 0
    dra, dde = (lambda y: -80 * (y - e[0]) / (e[-1] - e[0])), (lambda y: 60 * (n[-1] - y) / (n[-1] - n[0]))
    miss = [l for l in tick(1) if l[0][1] > 366 and abs(max(l[0][0], l[1][0]) - left[0]) < 0.2]
    my = sorted({round(l[0][1], 3) for l in miss}); assert len(my) == 3, my
    per = (my[2] - my[0]) / 5  # misses: 2.5, 0, -2.5 mas
    def bar(x):
        c = [abs(l[0][1] - l[1][1]) for l in lines if abs(l[0][0] - l[1][0]) < 1e-6 and abs(l[0][0] - x) < 0.03 and min(l[0][1], l[1][1]) > 366 and max(l[0][1], l[1][1]) < 402]
        return round(min(c) / 2 / per, 3)
    rows = []
    for a, b in zip(east, north):
        t1, t2 = year(a[0], left), year(b[0], right); assert abs(t1 - t2) < 0.003, (t1, t2)
        rows.append([round((t1 + t2) / 2, 3), round(dra(a[1]), 2), round(dde(b[1]), 2), bar(a[0]), bar(b[0])])
    printed = sorted(float(x) for x in re.findall(r'20\d\d-\d\d-\d\d(?:\.\.\d\d)? & (20\d\d\.\d{4}) &', files['sn-article.tex'].decode('utf-8', 'replace')))
    off = max(min(abs(r[0] - t) for r in rows) for t in printed)
    assert off < 0.004 and len(rows) == 20, (off, len(rows))
    for r in rows:
        r[0] = next((t for t in printed if abs(t - r[0]) < 0.0021), r[0])
    assert len({r[0] for r in rows}) == 20, rows
    print(f'{len(rows)} points; {len(printed)} printed nights matched to {off:.4f} yr')
    return ('// GENERATED by scripts/build-sgra-s301-points.py from the vector art of Figure 2 of arXiv:2607.12664\n'
            '// (GRAVITY+ Collaboration 2026). Never hand-edit. [year, east mas, north mas, error east, error north]\n'
            'export const S301_POINTS = Object.freeze([\n' + ''.join('    ' + json.dumps(r) + ',\n' for r in rows) + ']);\n')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--check', action='store_true'); ap.add_argument('--src'); a = ap.parse_args()
    js = build(a.src)
    if a.check:
        sys.exit('js/sgra/s301-points.js is stale') if open(OUT).read() != js else print('s301-points.js is current')
    else:
        open(OUT, 'w').write(js); print('wrote', os.path.relpath(OUT, ROOT))
