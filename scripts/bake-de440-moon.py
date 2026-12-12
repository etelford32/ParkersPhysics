"""Bake JPL DE440's own Moon: its geocentric position, its ORIENTATION (the
physical librations of the lunar mantle) and Earth's nutation, 2025-2036.

    python3 scripts/bake-de440-moon.py DIR            # DIR holds the JPL files below; write
    python3 scripts/bake-de440-moon.py DIR --check    # rebuild, compare byte for byte

DIR must contain, from https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de440/ :
    header.440      the layout and constants
    ascp01950.440   the Chebyshev records for 1950-2050
    testpo.440      JPL's own test points for checking any reader of these files
Each is pinned by SHA-256; a moved file is refused.

The ASCII ephemeris carries what the binary de440s.bsp the lab already bakes
from does NOT: item 13, the Euler angles (phi, theta, psi) of the Moon's
principal-axis frame relative to the ICRF, and item 12, Earth's nutation in
longitude and obliquity (the IAU 1980 series DE440 was fitted with). Item 10
is the geocentric Moon, the same coefficients as the SPK's, which lets the
gate check this reader against the lab's other, independent decoding.

The Chebyshev records are COPIED VERBATIM (no refit, no resampling): every
32-day record that overlaps 2025-01-01 .. 2036-01-01, keeping only items 10,
12 and 13. Writes:
  data/moon/de440-moon.f64    per record: JD start, JD end, then the Moon
                              (3 x 8 sub-intervals x 13), nutation (2 x 4 x 10)
                              and libration (3 x 4 x 10) coefficients, as
                              little-endian float64, in the file's own order
  data/moon/de440-moon.json   the layout, the constants used, the hashes
  tests/fixtures/de440-moon/testpo.json
                              every JPL test point inside the window for the
                              geocentric Moon (10 from 3), nutation (14) and
                              libration (15): the reader's oracle
Stdlib only.
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

SHA = {
    'header.440': '0f4636b663e6f00af9efa2b605ef23635489f56b23dd1a5e3821d3acc6ac3359',
    'ascp01950.440': 'e24f6356225f7d912e35af2ebc5f9bcf6fb0425c53aa92b5d7243cb063477286',
    'testpo.440': '45084a7f406b8e41032e7d99dd8042d4df97a9f752a68c06d1a27af16693429f',
}
JD_FROM, JD_TO = 2460676.5, 2464693.5          # 2025-01-01 .. 2036-01-01 TDB
ITEMS = {'moon': (10, 3), 'nutation': (12, 2), 'libration': (13, 3)}   # DE item number, components
OUT_BIN = Path('data/moon/de440-moon.f64')
OUT_META = Path('data/moon/de440-moon.json')
OUT_TEST = Path('tests/fixtures/de440-moon/testpo.json')


def read(d, name):
    b = (Path(d) / name).read_bytes()
    got = hashlib.sha256(b).hexdigest()
    if got != SHA[name]:
        sys.exit(f'{name}: sha256 {got} != pinned {SHA[name]}: refusing to bake')
    return b.decode('ascii')


def num(s):
    return float(s.replace('D', 'E'))


def groups(header):
    out, cur = {}, None
    for line in header.splitlines():
        if line.startswith('GROUP'):
            cur = int(line.split()[1]); out[cur] = []
        elif cur is not None:
            out[cur].extend(line.split())
    return out


def bake(d):
    header, asc, testpo = read(d, 'header.440'), read(d, 'ascp01950.440'), read(d, 'testpo.440')
    g = groups(header)
    ncoeff = int(header.split('NCOEFF=')[1].split()[0])
    names = g[1040][1:]
    vals = [num(v) for v in g[1041][1:1 + int(g[1041][0])]]
    const = dict(zip(names, vals))
    ptr = [int(x) for x in g[1050]]
    n = len(ptr) // 3
    start, ncoef, nsub = ptr[:n], ptr[n:2 * n], ptr[2 * n:]
    layout = {k: dict(item=it, start=start[it - 1], ncoef=ncoef[it - 1], nsub=nsub[it - 1], ncomp=nc)
              for k, (it, nc) in ITEMS.items()}
    if layout['libration']['ncoef'] == 0:
        sys.exit('this ephemeris carries no librations')

    toks = asc.split()
    recs, i = [], 0
    while i < len(toks):
        _, cnt = int(toks[i]), int(toks[i + 1]); i += 2
        if cnt != ncoeff:
            sys.exit(f'record with {cnt} coefficients, expected {ncoeff}')
        c = [num(t) for t in toks[i:i + cnt]]; i += cnt
        if c[1] > JD_FROM and c[0] < JD_TO:
            row = [c[0], c[1]]
            for k in ITEMS:
                L = layout[k]
                a = L['start'] - 1
                row.extend(c[a:a + L['ncoef'] * L['nsub'] * L['ncomp']])
            recs.append(row)
    for a, b in zip(recs, recs[1:]):
        if a[1] != b[0]:
            sys.exit('records are not contiguous')
    width = len(recs[0])
    blob = b''.join(struct.pack('<%dd' % width, *r) for r in recs)

    tests = []
    for line in testpo.splitlines():
        p = line.split()
        if len(p) != 7 or p[0] != '440':
            continue
        jd, t, c, x = float(p[2]), int(p[3]), int(p[4]), int(p[5])
        if not (recs[0][0] <= jd <= recs[-1][1]):
            continue
        if (t, c) in ((10, 3), (14, 0), (15, 0)):
            tests.append(dict(jd=jd, target=t, center=c, coord=x, value=p[6]))

    meta = {
        'source': {
            'what': 'JPL DE440, ASCII Chebyshev records copied verbatim (items 10 Moon geocentric, 12 nutation, 13 lunar mantle libration)',
            'from': 'https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de440/',
            'sha256': SHA,
        },
        'jdFrom': recs[0][0], 'jdTo': recs[-1][1], 'records': len(recs), 'width': width,
        'intervalDays': recs[0][1] - recs[0][0],
        'order': list(ITEMS), 'layout': layout,
        'units': 'moon km (geocentric, ICRF); nutation and libration radians; time TDB Julian date',
        'AU_km': const['AU'], 'EMRAT': const['EMRAT'],
    }
    return (blob,
            (json.dumps(meta, indent=1) + '\n').encode(),
            (json.dumps({'AU_km': const['AU'], 'note': 'JPL testpo.440 rows inside the baked window: target 10 centre 3 (geocentric Moon, AU and AU/day), 14 (nutation, rad and rad/day), 15 (libration, rad and rad/day). Values are the strings JPL printed.', 'rows': tests}, indent=0) + '\n').encode())


def main(argv):
    if not argv:
        sys.exit(__doc__)
    outs = dict(zip((OUT_BIN, OUT_META, OUT_TEST), bake(argv[0])))
    if '--check' in argv:
        bad = [str(p) for p, b in outs.items() if not p.exists() or p.read_bytes() != b]
        if bad:
            sys.exit('differs from a fresh bake: ' + ', '.join(bad))
        print('de440-moon: reproduced byte for byte')
        return
    for p, b in outs.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b)
        print(f'wrote {p} ({len(b)} bytes)')


if __name__ == '__main__':
    main(sys.argv[1:])
