#!/usr/bin/env python3
"""gefs.py — ingest one NOAA GEFS v12 00z run (35 days of precipitation, the
ensemble mean AND five members) into the Climalytix point-tile archive.

    python3 scripts/climalytix_ingest/gefs.py                       # newest complete 00z run
    python3 scripts/climalytix_ingest/gefs.py --run 2026120600 --max-lead 48 --out /tmp/cx

WHY (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md P1, "members in the ingest"): the precipitation
outlook (js/precip-outlook.js, data/precip/calibration.json) was fitted on the GEFS v12
ensemble MEAN — the operational candidate on the published 31-member mean (`geavg`), the
reforecast candidate on the mean of c00 + p01..p04 — and the reforecast measured a
member-SPREAD term worth +0.012 BSS on days 1-5 that cannot ship until members exist at
inference. This worker stores exactly those: `geavg` and the five members the reforecast
has every day, so the mean the coefficients were fitted on and the spread term's input
are both in OUR archive. Nothing here substitutes for the other: the 5-member mean is
NOT the 31-member mean (readers that need the published mean read `precipMm`).

WHAT IS READ: noaa-gefs-pds on AWS (NOAA Open Data Dissemination, public domain, no key),
the pgrb2ap5 0.5-degree files, by HTTP Range against each file's .idx sidecar — ONE
message per file (APCP surface). GEFS buckets are 6 h at EVERY lead (f012 = "6-12 hour
acc", measured on 2026-12-06: no resetting buckets as in GFS), so the plan's `minus` is
always None; a file that carries anything else is a gap, never a guess.

ONLY 00z REACHES DAY 35 (measured 2026-12-08: 06/12/18z stop at f384), and the f840
files of run D land at about 02:30 (members) / 03:30 (geavg) UT on D+1 — so the archive's
newest run is always ~1 day old when published. Its freshness limits are therefore its
own (point-tile.js `RUN_LIMITS.gefs`), not GFS's 30 h.

Everything else is gfs.py's: the cube, quantisation, tile layout, commit order (tiles →
manifest → pointer → read-back → prune), the four publish guards and the exit codes.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import json
import sys
import time

import numpy as np

import gauge_weeks as GW
import gfs as G0
import idx as I
import store as S
import tiles as T

BUCKET_URL = 'https://noaa-gefs-pds.s3.amazonaws.com'
ARCHIVE_ROOT = 'climalytix/nwp/gefs'
GENERATOR = 'scripts/climalytix_ingest/gefs.py v1'
GRID = '0p50'
STEP_H = 6
CYCLE_H = 0          # the only cycle that runs to 840 h


def file_url(run, member, lead):
    ymd = run.strftime('%Y%m%d')
    pre = 'geavg' if member == 'avg' else f'ge{member}'
    return f'{BUCKET_URL}/gefs.{ymd}/{CYCLE_H:02d}/atmos/pgrb2ap5/{pre}.t{CYCLE_H:02d}z.pgrb2a.0p50.f{lead:03d}'


def newest_complete_run(max_lead, now=None, lookback_days=3):
    """The newest 00z run whose LAST lead's idx exists for EVERY stored member."""
    now = now or dt.datetime.now(dt.timezone.utc)
    t = now.replace(hour=0, minute=0, second=0, microsecond=0)
    for _ in range(lookback_days + 1):
        if all(G0.http_exists(file_url(t, v['member'], max_lead) + '.idx') for v in T.GEFS_VARS):
            return t
        t -= dt.timedelta(days=1)
    return None


def fetch_one(run, v, lead):
    """One member's 6-h amount ending at `lead`: (var_id, lead, bytes | None, reason)."""
    url = file_url(run, v['member'], lead)
    text = G0.http_get(url + '.idx')
    if text is None:
        return v['id'], lead, None, 'idx-missing'
    entries = I.parse_idx(text.decode('ascii', 'replace'))
    var, level = v['grib']
    plan = I.plan_accumulation(entries, var, level, lead, STEP_H, kind='acc')
    if plan is None:
        return v['id'], lead, None, 'no-window'
    if plan['minus'] is not None:
        return v['id'], lead, None, f'unexpected-window {plan["take"]}'
    e = plan['entry']
    blob = G0.http_get(url, I.range_header(e['offset'], e['end']))
    return v['id'], lead, blob, None if blob is not None else 'range-missing'


def run_ingest(args):
    import eccodes as ec

    if args.run:
        run = dt.datetime.strptime(args.run, '%Y%m%d%H').replace(tzinfo=dt.timezone.utc)
        if run.hour != CYCLE_H:
            print(f'GEFS reaches 840 h only from the {CYCLE_H:02d}z cycle', file=sys.stderr)
            return 3
    else:
        run = newest_complete_run(args.max_lead)
    if run is None:
        print('no complete GEFS 00z run found in the lookback window', file=sys.stderr)
        return 3
    leads = list(range(STEP_H, args.max_lead + 1, STEP_H))
    run_iso = run.strftime('%Y-%m-%dT%H:%MZ')
    run_ms = int(run.timestamp() * 1000)
    prefix = f"{ARCHIVE_ROOT}/{GRID}/{run.strftime('%Y%m%dT%HZ')}"
    store, why_local = S.open_store(args.out)
    print(f'GEFS {run_iso} {GRID} leads {STEP_H}..{args.max_lead} step {STEP_H}, '
          f'{len(T.GEFS_VARS)} fields → {store.kind}' + (f' ({why_local}: dry run into {args.out})' if why_local else ''))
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

    nvar, ntime = len(T.GEFS_VARS), len(leads)
    var_index = {v['id']: k for k, v in enumerate(T.GEFS_VARS)}
    lead_index = {L: i for i, L in enumerate(leads)}
    by_id = {v['id']: v for v in T.GEFS_VARS}
    cube = meta = None
    missing, clipped, notes = [], {v['id']: 0 for v in T.GEFS_VARS}, []
    t0 = time.time()
    done = 0
    with cf.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(fetch_one, run, v, L) for L in leads for v in T.GEFS_VARS]
        for fut in cf.as_completed(futs):
            vid, L, raw, why = fut.result()
            done += 1
            if raw is None:
                missing.append({'var': vid, 'leadH': L, 'reason': why})
                continue
            field, m = G0.decode(raw, ec)
            if meta is None:
                meta = m
                cube = np.full((m['nj'], m['ni'], nvar, ntime), T.NODATA, dtype='<i2')
            elif (m['ni'], m['nj'], m['lat0'], m['lon0'], m['dlat'], m['dlon']) != \
                    (meta['ni'], meta['nj'], meta['lat0'], meta['lon0'], meta['dlat'], meta['dlon']):
                raise RuntimeError(f'grid changed at {vid} lead {L}: {m} vs {meta}')
            v = by_id[vid]
            neg = int(np.count_nonzero(field < v['floor'] - v['scale'] * 5))
            if neg:
                notes.append(f'{vid} lead {L}h: {neg} cells below {v["floor"]} (clamped)')
            q, c = T.quantise(np.maximum(field, v['floor']), v['scale'], v['offset'])
            clipped[vid] += c
            cube[:, :, var_index[vid], lead_index[L]] = q
            if done % 60 == 0:
                print(f'  {done}/{len(futs)} messages ({time.time() - t0:.0f}s)', flush=True)

    if cube is None:
        print('nothing decoded — refusing to publish', file=sys.stderr)
        return 2
    frac = len(missing) / (nvar * ntime)
    if frac > args.max_missing_frac:
        print(f'{len(missing)} var-leads missing ({frac:.1%}) > {args.max_missing_frac:.0%} — refusing to publish',
              file=sys.stderr)
        return 2
    missing.sort(key=lambda r: (r['leadH'], var_index[r['var']]))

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

    # The rain-gauge product (gauge_weeks.py): the four weekly totals and normals at every
    # gauge, for EarthView's Rain odds layer. Only a run long enough to hold week 4.
    products = {}
    if leads[-1] >= GW.last_lead_needed():
        gw = GW.gauge_weeks(cube, meta, leads, run_ms, GW.load_gauges(), var_k=var_index['precipMm'],
                            scale=by_id['precipMm']['scale'], offset=by_id['precipMm']['offset'])
        gw.update({'source': 'gefs', 'grid': GRID, 'run': run_iso, 'runMs': run_ms, 'generator': GENERATOR})
        key = f'{prefix}/gauge-weeks.json.gz'
        store.put(key, S.gz(T.dumps(gw)), 'application/gzip')
        products['gaugeWeeks'] = key
        nulls = sum(x is None for row in gw['fc'] for x in row)
        print(f'  gauge weeks: {gw["n"]} gauges x {GW.WEEKS} weeks, {nulls} gaps → {key}')
    else:
        notes.append(f'no gauge-weeks product: the run stops at {leads[-1]} h, week 4 needs {GW.last_lead_needed()} h')

    notes.insert(0, f'every var at lead L is the {STEP_H} h amount over (L-{STEP_H}, L]; '
                    'readers stamp it at the interval START so day sums land in the right day')
    notes.insert(1, 'precipMm is the PUBLISHED 31-member ensemble mean (geavg); precipMm_c00 .. _p04 are the '
                    'control and the first four perturbed members — the five the GEFS v12 reforecast carries '
                    'every day. Their mean is NOT the 31-member mean.')
    man = T.manifest(
        source='gefs', grid_id=GRID, run_iso=run_iso, run_ms=run_ms, meta=meta, n=n,
        vars_=T.GEFS_VARS, times_ms=[run_ms + L * 3_600_000 for L in leads], leads_h=leads, prefix=prefix,
        missing=missing, clipped=clipped, generator=GENERATOR,
        created_iso=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), notes=notes,
    )
    man['intervalH'] = {v['id']: STEP_H for v in T.GEFS_VARS}
    man['members'] = {v['id']: v['member'] for v in T.GEFS_VARS}
    man['products'] = products
    man['upstream'] = f'{BUCKET_URL}/gefs.{run.strftime("%Y%m%d")}/00/atmos/pgrb2ap5 (NOAA ODP, public domain)'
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
    ap.add_argument('--max-lead', type=int, default=840)
    ap.add_argument('--tile', type=int, default=20, help='cells per tile edge (720 must divide)')
    ap.add_argument('--keep', type=int, default=2, help='published runs to keep')
    ap.add_argument('--workers', type=int, default=16, help='parallel message downloads')
    ap.add_argument('--upload-workers', type=int, default=32)
    ap.add_argument('--max-missing-frac', type=float, default=0.02)
    ap.add_argument('--out', default='climalytix-out', help='local dir when R2 is not configured')
    ap.add_argument('--require-r2', action='store_true')
    ap.add_argument('--skip-if-current', action='store_true')
    return run_ingest(ap.parse_args(argv))


if __name__ == '__main__':
    sys.exit(main())
