/**
 * api/_lib/climalytix-r2.js — the Climalytix point-tile archive in R2, read side.
 *
 * ONE copy of the latest-pointer → manifest lookup (cached per isolate) and
 * of the byte-range GET, shared by /api/climalytix/nwp (a site) and
 * /api/climalytix/nwp-field (an area). The format itself is described in
 * scripts/climalytix_ingest/tiles.py and read by js/climalytix/point-tile.js.
 */
import { getGzText } from './r2-archive.js';
import { getSignedUrl } from './r2-client.js';
import { SCHEMA, NWP_SOURCES } from '../../js/climalytix/point-tile.js';

export const NWP_ROOT = NWP_SOURCES.gfs.root;
export const GRIDS = new Set(['0p25', '0p50', '1p00']);
const MANIFEST_TTL_MS = 10 * 60_000;
export const CACHE_TTL = 1800;
export const CACHE_SWR = 3600;

const cache = new Map();   // `${source}/${grid}` → { at, man }

export function _resetCache() { cache.clear(); }

export async function manifestFor(grid, now, source = 'gfs') {
    const ck = `${source}/${grid}`;
    const hit = cache.get(ck);
    if (hit && now - hit.at < MANIFEST_TTL_MS) return hit.man;
    const root = NWP_SOURCES[source]?.root;
    if (!root) throw new Error(`unknown source ${source}`);
    const ptr = await getGzText(`${root}/${grid}/latest.json.gz`);
    if (!ptr) return null;
    const { manifest } = JSON.parse(ptr);
    const text = await getGzText(manifest);
    if (!text) throw new Error(`manifest ${manifest} missing`);
    const man = JSON.parse(text);
    if (man.schema !== SCHEMA) throw new Error(`unknown tile schema ${man.schema}`);
    cache.set(ck, { at: now, man });
    return man;
}

export async function getRange(key, [start, end]) {
    const url = await getSignedUrl(key, { expiresIn: 300 });
    const res = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal: AbortSignal.timeout(10_000) });
    if (res.status !== 206 && res.status !== 200) throw new Error(`tile range HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    // A server that ignores Range answers 200 with the whole object.
    return res.status === 200 ? buf.subarray(start, end) : buf;
}

