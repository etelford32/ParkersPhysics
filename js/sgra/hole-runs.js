/**
 * hole-runs.js — fetches the black-hole simulation once for everything on the page that shows it
 * ════════════════════════════════════════════════════════════════════════
 * Used by the first screen (hole-page.js) and by the magnifier in the star view (magnifier.js), so a
 * piece of the run is downloaded and unpacked once. What is in the files: hole-data.js.
 */
import { unpack, bursts } from './hole-data.js';

export const BASE = new URL('../../data/sgra/hole/', import.meta.url);
let index = null; const runs = new Map();
/** Called whenever new frames are in. */
export const onFrames = new Set();
export async function gunzip(res) { const b = new Uint8Array(await res.arrayBuffer()); if (b[0] !== 0x1f || b[1] !== 0x8b) return b; return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
/** The list of runs. A failure is not remembered: asking again tries again. */
export function loadIndex() { return (index ||= fetch(new URL('index.json', BASE)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).catch((e) => { index = null; throw e; })); }
/** One run, with get(k) → frame or undefined and want(k) → fetch the piece that holds it (a failed one again after 5 s). */
export function openRun(INDEX, name) {
    if (runs.has(name)) return runs.get(name); const m = INDEX.runs[name], fr = new Array(m.frames), asked = new Map(); const run = { ...m, name, v: Float64Array.from(m.v), turn: Float64Array.from(m.turn), get: (k) => fr[k], bursts: bursts(m.curve.field), loaded: 0, failed: false,
        want(k) { const n = Math.floor(k / m.piece); if (!asked.has(n)) asked.set(n, fetch(new URL(m.files[n], BASE)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return gunzip(r); }).then((raw) => { unpack(raw, m.spec).forEach((f, i) => { fr[n * m.piece + i] = f; run.loaded++; }); run.failed = false; for (const f of onFrames) f(run); }).catch(() => { run.failed = true; setTimeout(() => asked.delete(n), 5000); })); return asked.get(n); } };
    runs.set(name, run); return run;
}
/** Keep the piece being played and the next two on their way. */
export function feed(run, k) { for (let n = 0; n < 3; n++) run.want((k + n * run.piece) % run.frames); }
