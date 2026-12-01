#!/usr/bin/env python3
"""
seafloor_multibeam_test.py — the multibeam decoder in scripts/build-seafloor-multibeam.py, on two REAL
NCEI swath files (tests/fixtures/seafloor/mb/: RR1412 EM122, TN309 EM302; never hand-edit), checked
against MB-System's own .inf and .fnv for the same file — the bake's own acceptance test, offline:

    python3 tests/seafloor_multibeam_test.py

Each file must pass, and each NEGATIVE CONTROL must fail it: a mirrored heading (rotation sign), a
depth scale off by 1 %, and the opposite edge convention to the one the file uses.
"""
import gzip, importlib.util, os, sys
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location('mb', os.path.join(ROOT, 'scripts', 'build-seafloor-multibeam.py'))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
FX = os.path.join(ROOT, 'tests', 'fixtures', 'seafloor', 'mb')
n = 0
def ok(c, msg):
    global n
    if not c: raise SystemExit('FAIL: ' + msg)
    n += 1; print('  ok', msg)

for stem, rule in [('0574_20141119_122902_revelle.all.mb58', 'non-null beams'), ('0554_20140512_215947_TGT.all.mb58', 'good beams')]:
    fbt = gzip.open(os.path.join(FX, stem + '.fbt.gz')).read()
    inf = M.inf_numbers(open(os.path.join(FX, stem + '.inf'), encoding='latin1').read())
    fnv = open(os.path.join(FX, stem + '.fnv'), encoding='latin1').read()
    recs = list(M.decode_fbt(fbt))
    good, ck = M.verify(recs, inf, fnv)
    ok(good and ck['edge_rule'] == rule, f'{stem}: passes against MB-System ({ck["good"]} good beams, edges {ck["edge_median_m"]} m by {rule})')
    ok(ck['good'] == inf['good'] and ck['flagged'] == inf['flagged'] and ck['flagged'] > 0, f'{stem}: beam counts equal the .inf (incl. {ck["flagged"]} flagged)')
    mirrored = [dict(r, hd=-r['hd']) for r in recs]
    ok(not M.verify(mirrored, inf, fnv)[0], f'{stem}: NEGATIVE CONTROL mirrored heading is refused')
    scaled = [dict(r, z=(r['z'] - r['sd']) * 1.01 + r['sd']) for r in recs]
    ok(not M.verify(scaled, inf, fnv)[0], f'{stem}: NEGATIVE CONTROL depth scale ×1.01 is refused')
    other = [p for p in M.EDGE_RULES if p[0] != rule]
    saved = M.EDGE_RULES; M.EDGE_RULES = tuple(other)
    ok(not M.verify(recs, inf, fnv)[0], f'{stem}: NEGATIVE CONTROL the other edge convention alone is refused')
    M.EDGE_RULES = saved
try:
    list(M.decode_fbt(b'nn' + b'\0' * 200)); ok(False, 'older record version must raise')
except ValueError:
    ok(True, "the older 'nn' record version is refused, never guessed")
print(f'{n} checks passed')
