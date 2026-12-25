#!/usr/bin/env python3
"""Bake the Galaxy Map's REAL outskirts: the Milky Way's globular clusters and
the Sagittarius stream's track.

    python3 scripts/build-galaxy-outskirts.py            # download, verify, write
    python3 scripts/build-galaxy-outskirts.py --check    # fail if the module is stale
    python3 scripts/build-galaxy-outskirts.py --galpy <sdist> --galstreams <sdist>

Sources (both BSD-3-Clause packages on PyPI, sha256-pinned below; the
catalogues' own hosts are not reachable from the build machine):

  * galpy 1.12.2, galpy/orbit/named_objects.json, collection
    'MWglobularclusters' — 161 clusters with ICRS position and distance from
    Vasiliev & Baumgardt 2021 (arXiv:2102.09568) / Baumgardt et al.
    (arXiv:1811.01507, arXiv:2105.09526), as galpy records them.
  * galstreams 1.2.1 (Mateu 2023), track.st.Sagittarius.antoja2020.ecsv — the
    Sagittarius stream's celestial track with distance, from Antoja et al.
    2020 (Gaia DR2 RR Lyrae), as galstreams records it. The file gives NO
    width for the stream; the page's width is a display choice.

What this script adds is ONE conversion: ICRS (ra, dec) -> galactic (l, b),
with the standard J2000 rotation (north galactic pole 192.85948 deg,
+27.12825 deg; l of the north celestial pole 122.93192 deg). The node gate
checks it against the three clusters whose (l, b) the page's own catalogue
already carries (typed independently), with the transposed matrix as the
negative control.

Output: js/galaxy-outskirts-data.js (GENERATED - never hand-edit).
Stdlib only. Nothing is downloaded with --galpy/--galstreams given.
"""
import argparse, hashlib, io, json, math, os, subprocess, sys, tarfile, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'js', 'galaxy-outskirts-data.js')

GALPY = dict(name='galpy', version='1.12.2',
             sha256='6b3353fba93d4c2ccbe4253a6754e2b27c00f48dd5c6fcfd2df0c9368dae8298',
             member='galpy-1.12.2/galpy/orbit/named_objects.json')
GALSTREAMS = dict(name='galstreams', version='1.2.1',
                  sha256='bb98b85fe346e317b2a8e97868d0a2f4398b117227195819ffcbe5a3826483e2',
                  member='galstreams-1.2.1/galstreams/tracks/track.st.Sagittarius.antoja2020.ecsv')

KPC_LY = 3261.5637769          # light-years per kiloparsec
TRACK_STEP = 50                # keep every 50th of the track's 28,000 points

# ICRS -> galactic, J2000.
_A0, _D0, _L0 = math.radians(192.85948), math.radians(27.12825), math.radians(122.93192)


def to_galactic(ra_deg, dec_deg):
    a, d = math.radians(ra_deg), math.radians(dec_deg)
    sb = math.sin(d) * math.sin(_D0) + math.cos(d) * math.cos(_D0) * math.cos(a - _A0)
    b = math.asin(max(-1.0, min(1.0, sb)))
    y = math.cos(d) * math.sin(a - _A0)
    x = math.sin(d) * math.cos(_D0) - math.cos(d) * math.sin(_D0) * math.cos(a - _A0)
    l = (_L0 - math.atan2(y, x)) % (2 * math.pi)
    return math.degrees(l), math.degrees(b)


def fetch(src, given):
    """Return the sdist's bytes, sha256-checked."""
    if given:
        data = open(given, 'rb').read()
    else:
        tmp = tempfile.mkdtemp(prefix='outskirts-')
        subprocess.run([sys.executable, '-m', 'pip', 'download', '--no-deps', '--no-binary', ':all:',
                        '-d', tmp, f"{src['name']}=={src['version']}"],
                       check=True, stdout=subprocess.DEVNULL)
        files = [f for f in os.listdir(tmp) if f.endswith('.tar.gz')]
        if len(files) != 1:
            sys.exit(f"expected one sdist for {src['name']}, found {files}")
        data = open(os.path.join(tmp, files[0]), 'rb').read()
    got = hashlib.sha256(data).hexdigest()
    if got != src['sha256']:
        sys.exit(f"{src['name']} {src['version']}: sha256 {got} is not the pinned {src['sha256']}")
    return data


def member(data, name):
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tf:
        f = tf.extractfile(name)
        if f is None:
            sys.exit(f'{name} is not in the archive')
        return f.read().decode('utf-8')


def build(galpy_bytes, gs_bytes):
    named = json.loads(member(galpy_bytes, GALPY['member']))
    names = named['_collections']['MWglobularclusters']
    clusters = []
    for n in names:
        o = named[n]
        l, b = to_galactic(o['ra'], o['dec'])
        clusters.append([n, round(l, 3), round(b, 3), round(o['distance'] * KPC_LY)])
    clusters.sort(key=lambda c: c[0])

    rows = [ln.strip().split(',') for ln in member(gs_bytes, GALSTREAMS['member']).splitlines()
            if ln and not ln.startswith('#')]
    head, rows = rows[0], rows[1:]
    if head[:3] != ['ra', 'dec', 'distance']:
        sys.exit(f'unexpected track columns: {head}')
    keep = list(range(0, len(rows), TRACK_STEP))
    if keep[-1] != len(rows) - 1:
        keep.append(len(rows) - 1)
    track = []
    for i in keep:
        l, b = to_galactic(float(rows[i][0]), float(rows[i][1]))
        track.append([round(l, 3), round(b, 3), round(float(rows[i][2]) * KPC_LY)])

    body = {
        'globulars': {
            'source': 'galpy 1.12.2 named_objects.json (MWglobularclusters): Vasiliev & Baumgardt 2021, arXiv:2102.09568; Baumgardt et al., arXiv:1811.01507, arXiv:2105.09526',
            'license': 'BSD-3-Clause (galpy)',
            'sha256': GALPY['sha256'],
            'columns': ['name', 'l_deg', 'b_deg', 'dist_ly'],
            'rows': clusters,
        },
        'sgrTrack': {
            'source': 'galstreams 1.2.1 (Mateu 2023) track.st.Sagittarius.antoja2020: Antoja et al. 2020, Gaia DR2 RR Lyrae',
            'license': 'BSD-3-Clause (galstreams)',
            'sha256': GALSTREAMS['sha256'],
            'columns': ['l_deg', 'b_deg', 'dist_ly'],
            'pointsInSource': len(rows),
            'step': TRACK_STEP,
            'width': None,            # the source gives none
            'rows': track,
        },
    }
    text = ('// GENERATED by scripts/build-galaxy-outskirts.py - never hand-edit.\n'
            '// Real positions for the Galaxy Map: the Milky Way\'s globular clusters and the\n'
            '// Sagittarius stream\'s track, converted from ICRS to galactic (l, b) and\n'
            '// light-years. Sources, licences and pins are in the object itself.\n'
            'export const GALAXY_OUTSKIRTS = ' + json.dumps(body, separators=(',', ':'), ensure_ascii=False)
            .replace('],[', '],\n[') + ';\n')
    return text, len(clusters), len(track)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--galpy')
    ap.add_argument('--galstreams')
    a = ap.parse_args()
    text, nc, nt = build(fetch(GALPY, a.galpy), fetch(GALSTREAMS, a.galstreams))
    if a.check:
        cur = open(OUT, encoding='utf-8').read() if os.path.exists(OUT) else ''
        if cur != text:
            sys.exit('js/galaxy-outskirts-data.js is stale: run scripts/build-galaxy-outskirts.py')
        print(f'galaxy outskirts: up to date ({nc} clusters, {nt} track points)')
        return
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(text)
    print(f'wrote {os.path.relpath(OUT, ROOT)}: {nc} clusters, {nt} track points, {len(text)} bytes')


if __name__ == '__main__':
    main()
