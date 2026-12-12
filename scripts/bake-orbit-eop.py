"""Bake the Earth-orientation table the Orbit Precision Lab's laser-ranging panel reads.

    python3 scripts/bake-orbit-eop.py                 # download the pinned wheel, write
    python3 scripts/bake-orbit-eop.py --whl FILE      # use a local copy of the wheel
    python3 scripts/bake-orbit-eop.py --check         # rebuild, compare byte for byte

SOURCE: the IERS Rapid Service / Prediction Centre's finals2000A.all (IERS
Bulletin A: polar motion x_p, y_p and UT1 - UTC, daily at 0h UTC, observed
values followed by about a year of PREDICTIONS), as redistributed in the
astropy-iers-data wheel on PyPI. maia.usno.navy.mil and the IERS servers are
not reachable from the build machine; PyPI is, and the wheel is pinned by its
SHA-256, so a moved file is refused rather than silently baked.

Writes data/orbit-precision/eop.json: one row per day from 2025-01-01 to the
last row that carries UT1 - UTC, as integers (micro-arcseconds, 0.1 microseconds)
with Bulletin A's own stated errors and the I(ERS)/P(rediction) flags, so the
page can say whether a value is observed or predicted and how far ahead.
Stdlib only.
"""
import hashlib
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

WHEEL_URL = ('https://files.pythonhosted.org/packages/73/b9/'
             'dcd9c404ed0bec0d2116871090487bad72c930cdc27d8f9581a557f3e4e5/'
             'astropy_iers_data-0.2026.12.7.0.34.41-py3-none-any.whl')
WHEEL_SHA256 = 'd62c8c16777a81da28b21774d03f89a89a678b2c99eefd49fabe36b33d7ac8c3'
MEMBER = 'astropy_iers_data/data/finals2000A.all'
OUT = Path('data/orbit-precision/eop.json')
MJD0 = 60676            # 2025-01-01, the start of the live seed table


def load_wheel(argv):
    if '--whl' in argv:
        data = Path(argv[argv.index('--whl') + 1]).read_bytes()
    else:
        with urllib.request.urlopen(WHEEL_URL, timeout=60) as r:
            data = r.read()
    got = hashlib.sha256(data).hexdigest()
    if got != WHEEL_SHA256:
        sys.exit(f'wheel sha256 {got} != pinned {WHEEL_SHA256}: refusing to bake')
    return data


def fnum(line, a, b):
    """Fixed-column field (1-based inclusive byte range) as float, or None if blank."""
    s = line[a - 1:b].strip()
    return float(s) if s else None


def bake(wheel):
    with zipfile.ZipFile(io.BytesIO(wheel)) as z:
        raw = z.read(MEMBER)
    rows = []
    for line in raw.decode('ascii').splitlines():
        if len(line) < 78:
            continue
        mjd = fnum(line, 8, 15)
        if mjd is None or mjd < MJD0:
            continue
        ut1 = fnum(line, 59, 68)
        if ut1 is None:
            break                                   # end of Bulletin A predictions
        rows.append(dict(
            mjd=int(round(mjd)),
            pmFlag=line[16], ut1Flag=line[57],
            xp=fnum(line, 19, 27), exp=fnum(line, 28, 36),
            yp=fnum(line, 38, 46), eyp=fnum(line, 47, 55),
            ut1=ut1, eut1=fnum(line, 69, 78),
        ))
    if not rows:
        sys.exit('no rows after 2025-01-01')
    for i, r in enumerate(rows):
        if r['mjd'] != MJD0 + i:
            sys.exit(f'row {i}: MJD {r["mjd"]} breaks the daily sequence')
        if r['pmFlag'] not in 'IP' or r['ut1Flag'] not in 'IP':
            sys.exit(f'MJD {r["mjd"]}: unexpected flag')
    # A leap second shows as a ~1 s jump in UT1 - UTC; the page interpolates
    # linearly, so none may fall inside the table (the gate re-checks this).
    for a, b in zip(rows, rows[1:]):
        if abs(b['ut1'] - a['ut1']) > 0.5:
            sys.exit(f'leap second between MJD {a["mjd"]} and {b["mjd"]}: teach the page to unwrap it')
    last_obs = max((r['mjd'] for r in rows if r['ut1Flag'] == 'I'), default=None)
    uas = lambda v: int(round(v * 1e6))           # arcsec -> micro-arcseconds
    tus = lambda v: int(round(v * 1e7))           # seconds -> 0.1 microseconds
    doc = {
        'source': {
            'what': 'IERS Bulletin A (finals2000A.all): polar motion and UT1 - UTC, daily at 0h UTC',
            'via': 'astropy-iers-data 0.2026.12.7.0.34.41 (PyPI wheel)',
            'wheelSha256': WHEEL_SHA256,
            'fileSha256': hashlib.sha256(raw).hexdigest(),
            'units': 'xp, yp, exp, eyp: micro-arcseconds; ut1, eut1: 0.1 microseconds (UT1 - UTC)',
        },
        'mjd0': MJD0, 'n': len(rows), 'lastObservedMjd': last_obs,
        'pmFlag': ''.join(r['pmFlag'] for r in rows),
        'ut1Flag': ''.join(r['ut1Flag'] for r in rows),
        'xp': [uas(r['xp']) for r in rows], 'yp': [uas(r['yp']) for r in rows],
        'exp': [uas(r['exp']) for r in rows], 'eyp': [uas(r['eyp']) for r in rows],
        'ut1': [tus(r['ut1']) for r in rows], 'eut1': [tus(r['eut1']) for r in rows],
    }
    return (json.dumps(doc, separators=(',', ':')) + '\n').encode()


def main(argv):
    out = bake(load_wheel(argv))
    if '--check' in argv:
        if OUT.read_bytes() != out:
            sys.exit(f'{OUT} differs from a fresh bake')
        print(f'{OUT}: reproduced byte for byte')
        return
    OUT.write_bytes(out)
    print(f'wrote {OUT} ({len(out)} bytes)')


if __name__ == '__main__':
    main(sys.argv[1:])
