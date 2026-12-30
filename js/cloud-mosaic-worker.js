/**
 * cloud-mosaic-worker.js — the cloud mosaic off the page's thread: fetching,
 * decoding and blending the satellite pictures (js/cloud-imagery.js cloudJob).
 * It holds no logic of its own; js/cloud-imagery.js runs the same function on
 * the page when a worker cannot be had.
 */
import { cloudJob } from './cloud-imagery.js';

self.onmessage = async ({ data: { id, op, job } }) => {
    try {
        const out = await cloudJob(op, job), px = out.data ?? out.result?.data;
        self.postMessage({ id, out }, px ? [px.buffer] : []);
    } catch (e) { self.postMessage({ id, error: String(e?.message ?? e) }); }
};
