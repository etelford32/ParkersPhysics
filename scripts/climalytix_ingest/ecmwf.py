#!/usr/bin/env python3
"""ecmwf.py — ingest one ECMWF IFS ensemble 00z run (15 days of precipitation, the
mean of the 50 perturbed members) into the Climalytix point-tile archive.

    python3 scripts/climalytix_ingest/ecmwf.py                       # newest complete 00z run
    python3 scripts/climalytix_ingest/ecmwf.py --run 2026122000 --max-lead 48 --out /tmp/cx

WHY (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md P4, the bake-off of 2026-12-21): scored with the
SAME calibration at the same 834 gauges, out of sample by year, ECMWF's ensemble mean
beat GEFS's at every lead 1-13 with the paired 95 % interval above zero everywhere
(BSS(>=1 mm) day 1 0.392 -> 0.429, day 5 0.194 -> 0.249, day 10 0.025 -> 0.046), and
the GEFS + ECMWF average did NOT beat ECMWF alone. So the daily outlook moves to this
archive; GEFS stays for what ECMWF's open data does not reach (past 360 h).

WHAT IS READ: ECMWF open data (CC BY 4.0 — credit "ECMWF" wherever it is shown), the
Google Cloud mirror `storage.googleapis.com/ecmwf-open-data`. The AWS mirror
(`ecmwf-forecasts`) answered "SlowDown" to every request from a build machine
(measured 2026-12-21), so it is not used. Each step's file is ~5-7 GB of every field;
its JSON `.index` gives each message's byte range, and only `tp` is read — the 50
PERTURBED members (type pf). The control (cf) is in the 2025 files and NOT the 2026
ones (measured on 20260930), so it is left out on every date: the archive's mean is the
mean the bake-off scored (scripts/precip_skill_spike/fetch_ecmwf.py, the same rule).

FOUR CONVERSIONS, each checked as a message is decoded:
  * tp is ACCUMULATED from step 0 in METRES -> the 6-h amount over (L-6, L] is the
    difference of consecutive steps' MEANS, x 1000, clamped at 0 (GRIB packing leaves
    a few -1e-7 m);
  * the open-data grid starts at 180E -> rolled half way round so column 0 is 0E;
  * 0.25 deg -> 0.5 deg by SUBSAMPLING the 0.5 deg nodes (never averaging): the grid
    the calibration's sampling assumed, and GEFS's, so the two archives share a
    layout and the point reader needs nothing new;
  * a step whose index does not carry exactly 50 pf tp messages is a GAP, never a
    smaller mean.

TIMING (measured on the Google mirror 2026-12-19/20): the 00z run's 6 h file lands
~07:40 UT and its 360 h file ~08:28 UT, so the run is complete ~8.5 h after run time.
The workflow runs at 09:17 UT with a 14:17 UT catch-up. Freshness limits are its own
(point-tile.js RUN_LIMITS.ecmwf).

Everything else is gfs.py's: the cube, quantisation, tile layout, commit order (tiles ->
manifest -> pointer -> read-back -> prune), the publish guards and the exit codes.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import json
import sys
import time

import numpy as np

import gfs as G0
import grid as Gr
import store as S
import tiles as T

BUCKET_URL = 'https://storage.googleapis.com/ecmwf-open-data'
ARCHIVE_ROOT = 'climalytix/nwp/ecmwf'
GENERATOR = 'scripts/climalytix_ingest/ecmwf.py v1'
GRID = '0p50'
STEP_H = 6
CYCLE_H = 0
NMEM = 50


def base_url(run, lead):
    ymd = run.strftime('%Y%m%d')
    return f'{BUCKET_URL}/{ymd}/{CYCLE_H:02d}z/ifs/0p25/enfo/{ymd}{CYCLE_H:02d}0000-{lead}h-enfo-ef'


def newest_complete_run(max_lead, now=None, lookback_days=3):
    """The newest 00z run whose LAST lead's index exists (ECMWF writes in step order)."""
    now = now or dt.datetime.now(dt.timezone.utc)
    t = now.replace(hour=0, minute=0, second=0, microsecond=0)
    for _ in range(lookback_days + 1):
        if G0.http_exists(base_url(t, max_lead) + '.index'):
            return t
        t -= dt.timedelta(days=1)
    return None


def tp_ranges(index_text):
    """The byte ranges of the perturbed members' tp messages in one step's index.
    Returns a list of (start, end inclusive) or raises with what was found."""
    rows = []
    for line in index_text.splitlines():
        if '"tp"' not in line:
            continue
        r = json.loads(line)
        if r.get('param') == 'tp' and r.get('levtype') == 'sfc' and r.get('type') == 'pf':
            rows.append((int(r['_offset']), int(r['_offset']) + int(r['_length']) - 1, r.get('number')))
    if len(rows) != NMEM or len({n for *_, n in rows}) != NMEM:
        raise ValueError(f'{len(rows)} pf tp messages, want {NMEM} distinct members')
    return [(a, b) for a, b, _ in rows]


def half_degree(field, meta):
    """A canonical 0.25 deg global field (grid.orient: rows N->S from 90, columns east
    from lon0) -> the 0.5 deg nodes with column 0 at 0E. Checked, never guessed."""
    if (meta['ni'], meta['nj'], meta['dlat'], meta['dlon'], meta['lat0']) != (1440, 721, 0.25, 0.25, 90.0):
        raise ValueError(f'unexpected ECMWF grid {meta}')
    shift = int(round(meta['lon0'] / 0.25)) % 1440      # columns from 0E to lon0
    field = np.roll(field, shift, axis=1)                # column 0 is now 0E
    out = np.ascontiguousarray(field[::2, ::2])
    return out, {'ni': 720, 'nj': 361, 'lat0': 90.0, 'dlat': 0.5, 'lon0': 0.0, 'dlon': 0.5}


def step_mean(run, lead, ec):
    """The 50-member mean accumulation (m) at `lead` on the 0.5 deg grid, or
    (None, reason)."""
    url = base_url(run, lead)
    text = G0.http_get(url + '.index')
    if text is None:
        return None, 'index-missing'
    try:
        rng = tp_ranges(text.decode('utf-8', 'replace'))
    except ValueError as e:
        return None, str(e)
    acc = None
    for a, b in rng:
        raw = G0.http_get(url + '.grib2', f'bytes={a}-{b}')
        if raw is None:
            return None, 'range-missing'
        h = ec.codes_new_from_message(raw)
        try:
            if ec.codes_get(h, 'shortName') != 'tp' or ec.codes_get(h, 'units') != 'm':
                return None, 'not-tp'
            sr = ec.codes_get(h, 'stepRange')
            if sr != f'0-{lead}':
                return None, f'stepRange {sr}'
            field, meta = Gr.from_handle(h, ec)
        finally:
            ec.codes_release(h)
        f, _ = half_degree(field, meta)
        acc = f.astype(np.float64) if acc is None else acc + f
    return acc / NMEM, None


def six_hour_amounts(means, leads):
    """mm per 6 h over (L-6, L] from the accumulated means (m) at 0, 6, ... A bucket
    whose either end is missing is NaN — never a longer window passed off as 6 h."""
    out = {}
    for L in leads:
        a, b = means.get(L - STEP_H), means.get(L)
        out[L] = None if a is None or b is None else np.maximum(b - a, 0.0) * 1000.0
    return out


def run_ingest(args):
    import eccodes as ec

    if args.run:
        run = dt.datetime.strptime(args.run, '%Y%m%d%H').replace(tzinfo=dt.timezone.utc)
        if run.hour != CYCLE_H:
            print(f'only the {CYCLE_H:02d}z ECMWF ensemble is ingested (the calibration was fitted on it)', file=sys.stderr)
            return 3
    else:
        run = newest_complete_run(args.max_lead)
    if run is None:
        print('no complete ECMWF 00z ensemble run found in the lookback window', file=sys.stderr)
        return 3
    leads = list(range(STEP_H, args.max_lead + 1, STEP_H))
    run_iso = run.strftime('%Y-%m-%dT%H:%MZ')
    run_ms = int(run.timestamp() * 1000)
    prefix = f"{ARCHIVE_ROOT}/{GRID}/{run.strftime('%Y%m%dT%HZ')}"
    store, why_local = S.open_store(args.out)
    print(f'ECMWF ENS {run_iso} {GRID} leads {STEP_H}..{args.max_lead} step {STEP_H}, '
          f'{NMEM}-member mean → {store.kind}' + (f' ({why_local}: dry run into {args.out})' if why_local else ''))
    if why_local and getattr(args, 'require_r2', False):
        miss = S.r2_missing()
        print(f'{why_local}: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET must all be set '
              f'— refusing to call a dry run an ingest. EMPTY in this job: {", ".join(miss)} '
              f'({4 - len(miss)} of 4 received)', file=sys.stderr)
        return 4
    pointer_key = f'{ARCHIVE_ROOT}/{GRID}/latest.json.gz'
    try:
        G0.preflight(store, f'{ARCHIVE_ROOT}/{GRID}/_preflight/')
    except Exception as e:                                   # noqa: BLE001
        print(f'store_preflight_failed: {type(e).__name__}: {str(e)[:300]}', file=sys.stderr)
        return 4
    if getattr(args, 'skip_if_current', False):
        cur = G0.read_pointer(store, pointer_key)
        if cur and cur.get('runMs') == run_ms and store.get(cur.get('manifest', '')) is not None:
            print(f'  {run_iso} is already published as latest — nothing to do')
            print(json.dumps({'status': 'skipped', 'run': run_iso, 'store': store.kind}))
            return 0

    t0 = time.time()
    means, missing = {0: np.zeros((361, 720))}, []
    with cf.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(step_mean, run, L, ec): L for L in leads}
        for k, fut in enumerate(cf.as_completed(futs), 1):
            L = futs[fut]
            m, why = fut.result()
            if m is None:
                missing.append({'var': 'precipMm', 'leadH': L, 'reason': why})
            else:
                means[L] = m
            if k % 10 == 0:
                print(f'  {k}/{len(leads)} steps ({time.time() - t0:.0f}s)', flush=True)
    amounts = six_hour_amounts(means, leads)
    # a missing accumulation step costs the bucket on EITHER side of it
    lost = [L for L in leads if amounts[L] is None and not any(r['leadH'] == L for r in missing)]
    missing += [{'var': 'precipMm', 'leadH': L, 'reason': 'neighbour-step-missing'} for L in lost]
    frac = len(missing) / len(leads)
    if frac > args.max_missing_frac or len(missing) == len(leads):
        print(f'{len(missing)} of {len(leads)} leads missing ({frac:.1%}) > {args.max_missing_frac:.0%} — refusing to publish',
              file=sys.stderr)
        return 2
    missing.sort(key=lambda r: r['leadH'])

    meta = {'ni': 720, 'nj': 361, 'lat0': 90.0, 'dlat': 0.5, 'lon0': 0.0, 'dlon': 0.5}
    v = T.ECMWF_VARS[0]
    cube = np.full((361, 720, 1, len(leads)), T.NODATA, dtype='<i2')
    clipped = {v['id']: 0}
    for i, L in enumerate(leads):
        if amounts[L] is None:
            continue
        q, c = T.quantise(amounts[L], v['scale'], v['offset'])
        clipped[v['id']] += c
        cube[:, :, 0, i] = q

    n = args.tile
    trs, tcs = T.tile_grid(meta['nj'], meta['ni'], n)
    jobs = [(tr, tc) for tr in range(trs) for tc in range(tcs)]
    total = 0

    def put_tile(job):
        b = T.tile_bytes(cube, *job, n)
        store.put(T.tile_key(prefix, *job), b)
        return len(b)

    with cf.ThreadPoolExecutor(max_workers=args.upload_workers) as pool:
        for nbytes in pool.map(put_tile, jobs):
            total += nbytes
    print(f'  {len(jobs)} tiles, {total / 1e6:.0f} MB written ({time.time() - t0:.0f}s)')

    notes = [f'every var at lead L is the {STEP_H} h amount over (L-{STEP_H}, L]; '
             'readers stamp it at the interval START so day sums land in the right day',
             f'precipMm is the mean of the {NMEM} PERTURBED members of the ECMWF IFS ensemble (the control is '
             'absent from the 2026 open-data files and is left out on every date), subsampled from 0.25 deg '
             'to the 0.5 deg nodes, differenced from tp accumulations',
             'Source: ECMWF open data, CC BY 4.0 — credit ECMWF']
    man = T.manifest(
        source='ecmwf', grid_id=GRID, run_iso=run_iso, run_ms=run_ms, meta=meta, n=n,
        vars_=T.ECMWF_VARS, times_ms=[run_ms + L * 3_600_000 for L in leads], leads_h=leads, prefix=prefix,
        missing=missing, clipped=clipped, generator=GENERATOR,
        created_iso=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), notes=notes,
    )
    man['intervalH'] = {v['id']: STEP_H}
    man['members'] = {v['id']: f'mean of {NMEM} perturbed'}
    man['licence'] = 'CC BY 4.0 (ECMWF open data)'
    man['upstream'] = f'{BUCKET_URL}/{run.strftime("%Y%m%d")}/00z/ifs/0p25/enfo (ECMWF open data, CC BY 4.0)'
    store.put(f'{prefix}/manifest.json.gz', S.gz(T.dumps(man)), 'application/gzip')
    pointer = {'schema': 'climalytix.latest.v1', 'run': run_iso, 'runMs': run_ms,
               'manifest': f'{prefix}/manifest.json.gz', 'writtenAt': man['createdAt']}
    store.put(pointer_key, S.gz(T.dumps(pointer)), 'application/gzip')
    print(f'  published {prefix} as latest')

    problems = G0.read_back(store, pointer_key, pointer, [T.tile_key(prefix, *jobs[0]), T.tile_key(prefix, *jobs[-1])],
                            len(T.tile_bytes(cube, *jobs[0], n)), len(T.tile_bytes(cube, *jobs[-1], n)))
    if problems:
        for p in problems:
            print(f'read_back_failed: {p}', file=sys.stderr)
        return 5
    print('  read back: pointer, manifest, first and last tile')
    G0.prune(store, f'{ARCHIVE_ROOT}/{GRID}/', prefix + '/', args.keep)
    print(json.dumps({'status': 'published', 'run': run_iso, 'store': store.kind, 'tiles': len(jobs), 'bytes': total,
                      'missing': len(missing), 'clipped': sum(clipped.values()),
                      'seconds': round(time.time() - t0)}))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--run', help='YYYYMMDDHH, 00z only (default: newest complete)')
    ap.add_argument('--max-lead', type=int, default=360)
    ap.add_argument('--tile', type=int, default=20, help='cells per tile edge (720 must divide)')
    ap.add_argument('--keep', type=int, default=2, help='published runs to keep')
    ap.add_argument('--workers', type=int, default=24, help='parallel steps (each reads its 50 messages in turn)')
    ap.add_argument('--upload-workers', type=int, default=32)
    ap.add_argument('--max-missing-frac', type=float, default=0.02)
    ap.add_argument('--out', default='climalytix-out', help='local dir when R2 is not configured')
    ap.add_argument('--require-r2', action='store_true')
    ap.add_argument('--skip-if-current', action='store_true')
    return run_ingest(ap.parse_args(argv))


if __name__ == '__main__':
    sys.exit(main())
