/**
 * frame-governor.js — what EarthView draws with the time a frame has
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE (no DOM, no three.js, no clock of its own). The page feeds it the
 * interval between frames; it answers which ONE step to add or drop. Gate:
 * `node tests/frame-governor.mjs`, which plays GPUs and monitors through it.
 *
 * WHY IT EXISTS (measured 2026-12-27)
 * The page used to climb only while frames arrived in under 15 ms. A frame
 * interval can never be shorter than the monitor's own period, and a 60 Hz
 * monitor's is 16.7 ms, so on an ordinary screen that was never true: the 3-D
 * clouds never switched on, and anything shed during the busy first seconds
 * (sharpness, glow, cloud detail) was gone for the whole visit. Only 75 Hz
 * and faster screens ever saw the page as designed.
 *
 * An interval cannot show how much room is LEFT at 60 Hz, only that nothing
 * was missed. So climbing is a TRIAL: hold the beat for a while, add one step,
 * and if the beat is lost soon after, take it back and wait much longer before
 * asking again (and after two failures of the 3-D clouds, stop asking). That
 * bound is what keeps two different-looking planets from alternating — the
 * "clouds keep regressing" report of 2026-09.
 *
 * STATE is a set of steps over ONE order, cheapest-to-keep first:
 *   up   → the first step that is missing
 *   down → the last step that is present
 */

export const GOV = Object.freeze({
    emaK: 0.1,             // smoothing of the frame interval, per frame
    evalMs: 600,           // at most one decision this often
    downMs: 22,            // slower than ~45 fps: shed
    upMs: 17.6,            // keeps up with a 60 Hz monitor (16.7 ms + jitter)
    upHoldMs: 1500,        // …for this long, without a break, before climbing
    upMinFrames: 60,
    failWithinMs: 8000,    // a step dropped this soon after it was added FAILED
    retryMs: 30_000,       // first wait after a failure, ×4 each time
    retryMaxMs: 600_000,
    ignoreMs: 1500,        // a longer gap is a hidden tab, not a slow frame
});

/**
 * @param {{id:string, on?:boolean, maxFails?:number}[]} steps  in order,
 *   cheapest to keep first. `on`: present at the start. `maxFails`: after this
 *   many failed trials the step is not tried again this visit.
 */
export function createFrameGovernor(steps, opts = {}) {
    const G = { ...GOV, ...opts };
    const S = steps.map(s => ({ id: s.id, on: s.on !== false, maxFails: s.maxFails ?? Infinity,
                                addedAt: -Infinity, fails: 0, notBefore: -Infinity }));
    let ema = 1000 / 60, lastEval = -Infinity, okSince = null, okFrames = 0;

    /**
     * @param {number} intervalMs  since the previous frame
     * @param {number} nowMs       any monotonic clock
     * @returns {null | { dir: 'up'|'down', id: string }}
     */
    function tick(intervalMs, nowMs) {
        if (!(intervalMs > 0) || intervalMs > G.ignoreMs) return null;
        ema += (intervalMs - ema) * G.emaK;
        if (ema <= G.upMs) { if (okSince === null) { okSince = nowMs; okFrames = 0; } okFrames++; }
        else okSince = null;
        if (nowMs - lastEval < G.evalMs) return null;
        lastEval = nowMs;
        if (ema > G.downMs) {
            const s = S.findLast(x => x.on);
            if (!s) return null;
            s.on = false;
            if (nowMs - s.addedAt <= G.failWithinMs) {
                s.fails++;
                s.notBefore = nowMs + Math.min(G.retryMaxMs, G.retryMs * 4 ** (s.fails - 1));
            }
            return { dir: 'down', id: s.id };
        }
        if (okSince !== null && nowMs - okSince >= G.upHoldMs && okFrames >= G.upMinFrames) {
            const s = S.find(x => !x.on);
            // The cheapest missing step decides: nothing dearer is tried past it.
            if (!s || s.fails >= s.maxFails || nowMs < s.notBefore) return null;
            s.on = true; s.addedAt = nowMs; okSince = null;
            return { dir: 'up', id: s.id };
        }
        return null;
    }
    return {
        tick,
        has: (id) => !!S.find(s => s.id === id)?.on,
        state: () => ({ emaMs: ema, on: S.filter(s => s.on).map(s => s.id),
                        off: S.filter(s => !s.on).map(s => ({ id: s.id, fails: s.fails })) }),
    };
}

/**
 * EarthView's steps, cheapest to keep first.
 * @param {object} o
 * @param {boolean} o.tiers      the governor owns the flat clouds' detail tiers
 * @param {boolean} o.march      the 3-D clouds may be tried on this device
 * @param {boolean} o.bloom      the glow pass is wanted
 * @param {number}  o.pxSteps    quarter steps of pixel ratio above the floor
 */
export function earthSteps({ tiers = true, march = true, bloom = true, pxSteps = 0 } = {}) {
    const s = [];
    if (tiers) s.push({ id: 'tier1' }, { id: 'tier0' });
    // The 3-D clouds outrank glow and extra sharpness, at their cheapest
    // budget; their finer budgets come last of all.
    if (march) s.push({ id: 'march1', on: false, maxFails: 2 });
    if (bloom) s.push({ id: 'bloom' });
    for (let i = 1; i <= pxSteps; i++) s.push({ id: 'px' + i });
    if (march) s.push({ id: 'march2', on: false, maxFails: 3 }, { id: 'march3', on: false, maxFails: 3 });
    return s;
}
