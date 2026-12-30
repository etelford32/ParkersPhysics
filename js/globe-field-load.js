/** globe-field-load.js — one field from the route to what the page uses; the same function in the worker and on the page. */
import { decodeField, halfTexels, latticeMean, filePath } from './globe-field.js';

async function gunzip(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;            // the host has already undone it
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export async function prepare(index, v, lead, res, base = globalThis.location?.origin ?? '') {
    const r = await fetch(base + filePath({ run: index.runId, var: v, lead, res }), { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const field = decodeField(index, v, res, await gunzip(await r.arrayBuffer()));
    // GFS has a value everywhere. A field with gaps is a damaged file, not a hole to draw round.
    if (field.gaps) throw new Error(`${field.gaps} gaps`);
    return { field, half: halfTexels(field), lattice: latticeMean(field) };
}
