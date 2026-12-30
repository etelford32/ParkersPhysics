#!/usr/bin/env python3
"""gfs.py — ingest one NOAA GFS run into the Climalytix point-tile archive.

    python3 scripts/climalytix_ingest/gfs.py                 # newest complete run
    python3 scripts/climalytix_ingest/gfs.py --run 2026110700 --max-lead 24 --out /tmp/cx

CLIMALYTIX_PLAN.md §17 (P-1). Runs on GitHub Actions
(.github/workflows/climalytix-ingest.yml), zero GPU, public data only: the
NOAA Open Data Dissemination copy of GFS on AWS (noaa-gfs-bdp-pds — public,
no key, no egress fee). Per lead it reads the `.idx` sidecar, fetches only
the nine messages in tiles.GFS_VARS by HTTP Range (idx.py), decodes them with
ECMWF's eccodes, puts each into the canonical orientation (grid.py), converts
to the stored unit, de-accumulates precipitation, quantises into one
cube[nj, ni, var, time], then writes point tiles → manifest → latest pointer
(store.py's commit order) and prunes runs past --keep. The same decoded fields
are also written once more as whole-globe files for EarthView (globe.py).

A lead that cannot be read is a GAP recorded in the manifest's `missing`,
never a zero and never a repeated frame. More than --max-missing-frac of the
cube missing refuses to publish (exit 2): a run that is mostly holes must not
replace a good one as `latest`.

A RUN THAT PUBLISHED NOTHING MUST NOT LOOK LIKE ONE THAT DID (2026-11-16: the
scheduled job was green for its first seven days while writing every tile to
the runner's temp dir, because the R2 secrets were never set for Actions).
Four guards, all in this file:
  --require-r2       no R2 credentials is exit 4, not a dry run. The schedule
                     passes it; a dry run is something you ask for by hand.
  preflight          one put / get / delete round trip BEFORE any download, so
                     a wrong key or bucket fails in seconds (exit 4), not after
                     3 GB of tiles.
  --skip-if-current  the chosen run is already `latest` and its manifest is
                     readable ⇒ exit 0 without re-uploading. This is what makes
                     a second daily schedule a cheap catch-up. (A run whose
                     manifest predates the globe layout is published again.)
  read-back          after the pointer is written, the pointer, the manifest
                     and the first and last tile are read back from the store
                     and checked (exit 5 on a mismatch).
The last stdout line is always one JSON object with `status`
(published | skipped) — the workflow reads the run from it.

EXIT CODES: 0 published or skipped · 2 refused (too many holes / nothing
decoded) · 3 no complete run upstream · 4 store not usable · 5 read-back
failed.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import gzip
import json
import sys
import time
import urllib.error
import urllib.request

import numpy as np

import globe as GL
import grid as G
import idx as I
import store as S
import tiles as T

BUCKET_URL = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'
ARCHIVE_ROOT = 'climalytix/nwp/gfs'
GENERATOR = 'scripts/climalytix_ingest/gfs.py v1'


def file_url(run, grid_id, lead):
    ymd, hh = run.strftime('%Y%m%d'), run.strftime('%H')
    return f'{BUCKET_URL}/gfs.{ymd}/{hh}/atmos/gfs.t{hh}z.pgrb2.{grid_id}.f{lead:03d}'


def http_get(url, rng=None, retries=4, timeout=60):
    req = urllib.request.Request(url, headers={'Range': rng} if rng else {})
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            err = e
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            err = e
        if attempt < retries:
            time.sleep(2 ** (attempt + 1))
    raise RuntimeError(f'GET {url} failed: {err}')


def http_exists(url):
    req = urllib.request.Request(url, method='HEAD')
    try:
        with urllib.request.urlopen(req, timeout=30):
            return True
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return False
        raise


def newest_complete_run(grid_id, max_lead, now=None, lookback_h=48):
    """The newest run whose LAST lead's idx exists (NOAA writes in lead order)."""
    now = now or dt.datetime.now(dt.timezone.utc)
    t = now.replace(minute=0, second=0, microsecond=0)
    t -= dt.timedelta(hours=t.hour % 6)
    for _ in range(lookback_h // 6 + 1):
        if http_exists(file_url(t, grid_id, max_lead) + '.idx'):
            return t
        t -= dt.timedelta(hours=6)
    return None


def fetch_lead(run, grid_id, lead, step):
    """Download one lead: its idx and every message this run needs from it.
    Returns {'lead', 'inst': {var_id: bytes}, 'win': {(var_id, (a,b)): bytes},
    'plans': {var_id: plan | None}, 'err'}. Windowed vars ('acc' amounts and
    'ave' means, idx.py §2–3) each carry their OWN plan — there used to be one
    slot, which was right only while precipitation was the sole windowed var."""
    url = file_url(run, grid_id, lead)
    out = {'lead': lead, 'inst': {}, 'win': {}, 'plans': {}, 'err': None}
    text = http_get(url + '.idx')
    if text is None:
        out['err'] = 'idx-missing'
        return out
    entries = I.parse_idx(text.decode('ascii', 'replace'))
    wanted = []
    for v in T.GFS_VARS:
        var, level = v['grib']
        if v['kind'] == 'inst':
            e = I.find_instant(entries, var, level, lead)
            if e:
                wanted.append(('inst', v['id'], e))
        else:
            plan = I.plan_accumulation(entries, var, level, lead, step, kind=v['kind'])
            out['plans'][v['id']] = plan
            if plan:
                wanted.append(('win', (v['id'], plan['take']), plan['entry']))
    for v in GL.EXTRA:                     # the globe layout's own messages (globe.py)
        e = I.find_instant(entries, *v['grib'], lead)
        if e:
            wanted.append(('inst', v['id'], e))
    for start, end, members in I.merge_ranges([w[2] for w in wanted]):
        blob = http_get(url, I.range_header(start, end))
        if blob is None:
            continue
        for kind, key, e in wanted:
            if e in members:
                lo = e['offset'] - start
                hi = None if e['end'] is None else e['end'] - start
                (out['inst'] if kind == 'inst' else out['win'])[key] = blob[lo:hi]
    return out


def decode(msg_bytes, ec):
    h = ec.codes_new_from_message(msg_bytes)
    try:
        return G.from_handle(h, ec)
    finally:
        ec.codes_release(h)


def run_ingest(args):
    import eccodes as ec

    run = (dt.datetime.strptime(args.run, '%Y%m%d%H').replace(tzinfo=dt.timezone.utc)
           if args.run else newest_complete_run(args.grid, args.max_lead))
    if run is None:
        print('no complete GFS run found in the lookback window', file=sys.stderr)
        return 3
    leads = list(range(0, args.max_lead + 1, args.step))
    run_iso = run.strftime('%Y-%m-%dT%H:%MZ')
    run_ms = int(run.timestamp() * 1000)
    prefix = f"{ARCHIVE_ROOT}/{args.grid}/{run.strftime('%Y%m%dT%HZ')}"
    store, why_local = S.open_store(args.out)
    print(f'GFS {run_iso} {args.grid} leads 0..{args.max_lead} step {args.step} → {store.kind}'
          + (f' ({why_local}: dry run into {args.out})' if why_local else ''))
    if why_local and getattr(args, 'require_r2', False):
        miss = S.r2_missing()
        print(f'{why_local}: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET must all be set '
              f'— refusing to call a dry run an ingest. EMPTY in this job: {", ".join(miss)} '
              f'({4 - len(miss)} of 4 received)', file=sys.stderr)
        return 4
    pointer_key = f'{ARCHIVE_ROOT}/{args.grid}/latest.json.gz'
    try:
        preflight(store, f'{ARCHIVE_ROOT}/{args.grid}/_preflight/')
    except Exception as e:                                   # noqa: BLE001 — any store error is the same answer
        print(f'store_preflight_failed: {type(e).__name__}: {str(e)[:300]}', file=sys.stderr)
        return 4
    if getattr(args, 'skip_if_current', False):
        cur = read_pointer(store, pointer_key)
        # A run published before the globe layout existed is not "already done".
        if cur and cur.get('runMs') == run_ms and 'globe' in (read_manifest(store, cur.get('manifest', '')) or {}):
            print(f'  {run_iso} is already published as latest — nothing to do')
            print(json.dumps({'status': 'skipped', 'run': run_iso, 'store': store.kind}))
            return 0

    nvar, ntime = len(T.GFS_VARS), len(leads)
    cube = meta = None
    missing, clipped, notes = [], {v['id']: 0 for v in T.GFS_VARS}, []
    prev_take = {}      # var_id → {window: decoded field} from the PREVIOUS lead
    var_index = {v['id']: k for k, v in enumerate(T.GFS_VARS)}
    win_vars = [v for v in T.GFS_VARS if v['kind'] != 'inst']
    t0 = time.time()
    globe_missing, globe_bytes, globe_jobs = [], 0, []

    def put_globe(spec, field, L):
        # Files before the manifest, like the tiles: without a manifest nobody reads them.
        n = 0
        for k, b in GL.files(field, spec, prefix, L):
            store.put(k, b)
            n += len(b)
        return n

    with cf.ThreadPoolExecutor(max_workers=args.workers) as pool, \
            cf.ThreadPoolExecutor(max_workers=args.workers) as globe_pool:
        futures = [pool.submit(fetch_lead, run, args.grid, L, args.step) for L in leads]
        for ti, fut in enumerate(futures):        # decode in LEAD ORDER (de-accumulation needs it)
            got = fut.result()
            L = got['lead']
            if got['err']:
                missing += [{'var': v['id'], 'leadH': L, 'reason': got['err']} for v in T.GFS_VARS]
                globe_missing += [[v['id'], L] for v in GL.GLOBE_VARS]
                prev_take = {}
                continue
            drawn = set()
            for v in T.GFS_VARS:
                k = var_index[v['id']]
                field = None
                if v['kind'] == 'inst':
                    raw = got['inst'].get(v['id'])
                    if raw is None:
                        missing.append({'var': v['id'], 'leadH': L, 'reason': 'not-in-file'})
                        continue
                    field, m = decode(raw, ec)
                else:
                    plan = got['plans'].get(v['id'])
                    raw = got['win'].get((v['id'], plan['take'])) if plan else None
                    if raw is None:
                        missing.append({'var': v['id'], 'leadH': L,
                                        'reason': 'no-window' if L == 0 else 'window-missing'})
                        prev_take.pop(v['id'], None)
                        continue
                    cum, m = decode(raw, ec)
                    before = prev_take.get(v['id'], {})
                    if plan['minus'] is None or plan['minus'] in before:
                        field = I.step_value(cum, plan['take'], before.get(plan['minus']), plan['minus'],
                                             v['kind'], args.step)
                        if v.get('floor') is not None:
                            neg = int(np.count_nonzero(field < v['floor'] - v['scale'] * 5))
                            if neg:
                                notes.append(f"{v['id']} lead {L}h: {neg} cells below {v['floor']} after "
                                             f"de-{'accumulation' if v['kind'] == 'acc' else 'averaging'} (clamped)")
                            field = np.maximum(field, v['floor'])
                    else:
                        missing.append({'var': v['id'], 'leadH': L, 'reason': 'window-unavailable'})
                    prev_take[v['id']] = {plan['take']: cum}
                    if field is None:
                        continue
                if meta is None:
                    meta = m
                    cube = np.full((m['nj'], m['ni'], nvar, ntime), T.NODATA, dtype='<i2')
                elif (m['ni'], m['nj'], m['lat0'], m['lon0'], m['dlat'], m['dlon']) != \
                        (meta['ni'], meta['nj'], meta['lat0'], meta['lon0'], meta['dlat'], meta['dlon']):
                    raise RuntimeError(f'grid changed at {v["id"]} lead {L}: {m} vs {meta}')
                field = T.convert(field, v['convert'])
                q, c = T.quantise(field, v['scale'], v['offset'])
                clipped[v['id']] += c
                cube[:, :, k, ti] = q
                if v['id'] in GL.BY_SOURCE:
                    globe_jobs.append(globe_pool.submit(put_globe, GL.BY_SOURCE[v['id']], field, L))
                    drawn.add(GL.BY_SOURCE[v['id']]['id'])
            for v in GL.EXTRA:
                raw = got['inst'].get(v['id'])
                if raw is not None:
                    globe_jobs.append(globe_pool.submit(put_globe, v, decode(raw, ec)[0], L))
                    drawn.add(v['id'])
            globe_missing += [[v['id'], L] for v in GL.GLOBE_VARS if v['id'] not in drawn]
            while len(globe_jobs) > 64:            # bound the fields held in memory; raises a failed upload
                globe_bytes += globe_jobs.pop(0).result()
            print(f'  f{L:03d} decoded ({time.time() - t0:.0f}s)', flush=True)
        globe_bytes += sum(j.result() for j in globe_jobs)
    print(f'  globe files: {globe_bytes / 1e6:.0f} MB, {len(globe_missing)} var-leads absent')

    if cube is None:
        print('nothing decoded — refusing to publish', file=sys.stderr)
        return 2
    frac = len(missing) / (nvar * ntime)
    expected_missing = len(win_vars)   # no windowed var has a window at f000, by definition
    if len(missing) > expected_missing and frac > args.max_missing_frac:
        print(f'{len(missing)} var-leads missing ({frac:.1%}) > {args.max_missing_frac:.0%} — refusing to publish',
              file=sys.stderr)
        return 2

    n = args.tile
    trs, tcs = T.tile_grid(meta['nj'], meta['ni'], n)
    jobs = [(tr, tc) for tr in range(trs) for tc in range(tcs)]
    total = 0

    def put_tile(job):
        tr, tc = job
        b = T.tile_bytes(cube, tr, tc, n)
        store.put(T.tile_key(prefix, tr, tc), b)
        return len(b)

    with cf.ThreadPoolExecutor(max_workers=args.upload_workers) as pool:
        for nbytes in pool.map(put_tile, jobs):
            total += nbytes
    print(f'  {len(jobs)} tiles, {total / 1e6:.0f} MB written ({time.time() - t0:.0f}s)')

    times = [run_ms + L * 3_600_000 for L in leads]
    for v in win_vars:
        what = 'amount' if v['kind'] == 'acc' else 'mean'
        notes.insert(0, f"{v['id']} at lead L is the {args.step} h {what} over (L-{args.step}, L]; "
                        'readers stamp it at the interval START so day sums land in the right day')
    man = T.manifest(
        source='gfs', grid_id=args.grid, run_iso=run_iso, run_ms=run_ms, meta=meta, n=n,
        vars_=T.GFS_VARS, times_ms=times, leads_h=leads, prefix=prefix, missing=missing,
        clipped=clipped, generator=GENERATOR,
        created_iso=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), notes=notes,
    )
    man['globe'] = GL.manifest(meta, prefix, leads, globe_missing, globe_bytes)
    man['intervalH'] = {v['id']: args.step for v in win_vars}
    man['upstream'] = f'{BUCKET_URL}/gfs.{run.strftime("%Y%m%d")}/{run.strftime("%H")}/atmos (NOAA ODP, public domain)'
    store.put(f'{prefix}/manifest.json.gz', S.gz(T.dumps(man)), 'application/gzip')
    pointer = {'schema': 'climalytix.latest.v1', 'run': run_iso, 'runMs': run_ms,
               'manifest': f'{prefix}/manifest.json.gz', 'writtenAt': man['createdAt']}
    store.put(pointer_key, S.gz(T.dumps(pointer)), 'application/gzip')
    print(f'  published {prefix} as latest')

    problems = read_back(store, pointer_key, pointer, [T.tile_key(prefix, *jobs[0]), T.tile_key(prefix, *jobs[-1])],
                         len(T.tile_bytes(cube, *jobs[0], n)), len(T.tile_bytes(cube, *jobs[-1], n)))
    if problems:
        for p in problems:
            print(f'read_back_failed: {p}', file=sys.stderr)
        return 5      # before prune: a store we cannot read back must not cost us the previous run
    print('  read back: pointer, manifest, first and last tile')

    prune(store, f'{ARCHIVE_ROOT}/{args.grid}/', prefix + '/', args.keep)
    print(json.dumps({'status': 'published', 'run': run_iso, 'store': store.kind, 'tiles': len(jobs), 'bytes': total,
                      'missing': len(missing), 'clipped': sum(clipped.values()),
                      'seconds': round(time.time() - t0)}))
    return 0


def preflight(store, prefix):
    """Write, read and delete one small object. Raises on any failure, so a
    wrong key / bucket / endpoint is found before the downloads start."""
    key, body = f'{prefix}probe', b'climalytix ingest preflight'
    store.put(key, body, 'text/plain')
    if store.get(key) != body:
        raise RuntimeError('wrote a probe object and read something else back')
    store.delete_prefix(prefix)


def read_pointer(store, key):
    """The `latest` pointer as a dict, or None (absent or unreadable)."""
    try:
        raw = store.get(key)
        return json.loads(gzip.decompress(raw)) if raw else None
    except (OSError, ValueError):
        return None


def read_manifest(store, key):
    """A run's manifest as a dict, or None."""
    return read_pointer(store, key) if key else None


def read_back(store, pointer_key, pointer, tile_keys, *tile_sizes):
    """What a READER would find, checked against what was just written.
    Returns a list of problems (empty = the run is really there)."""
    problems = []
    got = read_pointer(store, pointer_key)
    if not got or got.get('runMs') != pointer['runMs'] or got.get('manifest') != pointer['manifest']:
        return [f'latest pointer reads {got!r}, expected run {pointer["run"]}']
    raw = store.get(pointer['manifest'])
    try:
        man = json.loads(gzip.decompress(raw)) if raw else None
    except (OSError, ValueError):
        man = None
    if not man or man.get('runMs') != pointer['runMs']:
        problems.append(f'manifest {pointer["manifest"]} missing or for another run')
    for key, size in zip(tile_keys, tile_sizes):
        b = store.get(key)
        if b is None or len(b) != size:
            problems.append(f'tile {key}: {"missing" if b is None else f"{len(b)} bytes"}, expected {size}')
    return problems


def prune(store, root, current, keep):
    """Keep the newest `keep` PUBLISHED runs (current included); delete older
    runs and any orphan (no manifest) older than the current run. Never the
    current run, never anything newer than it (a concurrent ingest)."""
    runs = [p for p in store.list_prefixes(root) if p[len(root):-1][:8].isdigit()]
    older = [p for p in runs if p < current]
    published = [p for p in older if store.get(f'{p}manifest.json.gz') is not None]
    survivors = set(sorted(published)[-(keep - 1):]) if keep > 1 else set()
    for p in older:
        if p not in survivors:
            store.delete_prefix(p)
            print(f'  pruned {p}')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--run', help='YYYYMMDDHH (default: newest complete run)')
    ap.add_argument('--grid', default='0p25', choices=['0p25', '0p50', '1p00'])
    ap.add_argument('--max-lead', type=int, default=240)
    ap.add_argument('--step', type=int, default=3)
    ap.add_argument('--tile', type=int, default=20, help='cells per tile edge (ni must divide)')
    ap.add_argument('--keep', type=int, default=2, help='published runs to keep')
    ap.add_argument('--workers', type=int, default=8, help='parallel lead downloads')
    ap.add_argument('--upload-workers', type=int, default=32)
    ap.add_argument('--max-missing-frac', type=float, default=0.05)
    ap.add_argument('--out', default='climalytix-out', help='local dir when R2 is not configured')
    ap.add_argument('--require-r2', action='store_true',
                    help='exit 4 instead of a local dry run when the R2_* secrets are not set')
    ap.add_argument('--skip-if-current', action='store_true',
                    help='exit 0 without uploading when the chosen run is already published as latest')
    return run_ingest(ap.parse_args(argv))


if __name__ == '__main__':
    sys.exit(main())
