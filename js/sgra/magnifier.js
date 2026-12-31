/**
 * magnifier.js — the round lens in the star view: the plasma at the hole, enlarged
 * ════════════════════════════════════════════════════════════════════════
 * At the scale of the stars the glowing gas round the hole is a small part of one dot. This draws the
 * SAME simulation as the page's first screen (hole-view.js, hole-runs.js) in a round window, seen by the
 * star view's OWN camera: same side, same tilt, north the same way up. It is what more magnifying power
 * at the same eye would show, and the enlargement is printed. Nothing else in the view is enlarged.
 *
 * TWO CLOCKS. The plasma turns in minutes to hours and the stars in years, so no one speed shows both
 * moving. The lens keeps its own pace, printed under it, and follows the page's clock only when that
 * runs at a speed the plasma can be watched at (LENS_RATE).
 *
 * The top half is PURE (gate: node tests/sgra-camera.mjs); the rest is a RENDERER.
 */
import { createSeen } from './hole-view.js';
import { loadIndex, openRun, feed, onFrames } from './hole-runs.js';
import { frameAt } from './hole-data.js';
import { RG_MUAS, RG_CM, TG_S } from './flow.js';

/** Width of what the lens shows, GM/c². */
export const LENS_RG = 26;
export const LENS_AU = LENS_RG * RG_CM / 1.495978707e13;
/** Seconds of the simulation per second. The page's own clock is followed between lo and hi. */
export const LENS_RATE = Object.freeze({ own: 180, lo: 30, hi: 3600 });
/** The lens fades in between these view heights (μas): closer in, the hole needs no lens. */
export const LENS_FROM = Object.freeze([1100, 2000]);

/** How many times larger than the picture round it the lens draws things. span: view height in μas; H, d: heights of view and lens on screen. */
export const enlargement = (span, H, d) => (d / (LENS_RG * RG_MUAS)) / (H / span);
export const timesText = (x) => { const p = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 1); return (Math.round(x / p) * p).toLocaleString('en-US'); };
export const lensRate = (rate) => (rate >= LENS_RATE.lo && rate <= LENS_RATE.hi ? rate : LENS_RATE.own);
export const rateText = (r) => (r < 60 ? `${Math.round(r)} s` : `${+(r / 60).toPrecision(2)} min`);
export const CAPTION_H = 84;
/** Where the lens stands in a view W × H: right-hand side, clear of the note in the top left corner [right, bottom] and of the compass. */
export function placeLens(W, H, note = [0, 0]) {
    const edge = W < 520 ? 10 : 18; let d = Math.min(300, 0.46 * H, (W < 520 ? 0.36 : 0.42) * W), top = 14; if (note[0] > W - d - edge - 8) top = note[1] + 10; d = Math.max(90, Math.min(d, H - 84 - CAPTION_H - top)); return { d, x: W - d / 2 - edge, y: top + d / 2 };
}
/** The two straight lines that touch both circles from outside: [[x0, y0, x1, y1] × 2], or none when one holds the other. */
export function tangents([x0, y0, r0], [x1, y1, r1]) {
    const L = Math.hypot(x1 - x0, y1 - y0); if (L <= Math.abs(r1 - r0)) return []; const a = Math.atan2(y1 - y0, x1 - x0), b = Math.acos((r0 - r1) / L);
    return [a + b, a - b].map((t) => [x0 + r0 * Math.cos(t), y0 + r0 * Math.sin(t), x1 + r1 * Math.cos(t), y1 + r1 * Math.sin(t)]);
}
const soft01 = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
export const lensShown = (span) => soft01(...LENS_FROM, span);

/** box: the element that holds the lens (a canvas and [data-l] texts). */
export function createMagnifier(box, { detail } = {}) {
    const canvas = box.querySelector('canvas'), say = (k, t) => { const e = box.querySelector(`[data-l="${k}"]`); if (e.textContent !== t) e.textContent = t; }, M = { t: 0, on: 0, at: null, times: 0, rate: LENS_RATE.own, run: null, best: false, failed: false };
    let INDEX = null, asked = 0, last = 0, slow = 0, drawn = '', seen = null, tried = false;
    function get(name) { // the run for this spin, once its list is here
        if (!INDEX) { if (performance.now() < asked) return null; asked = performance.now() + 15000; loadIndex().then((j) => { INDEX = j; M.failed = false; }).catch(() => { M.failed = true; }); return null; }
        return openRun(INDEX, INDEX.runs[name] ? name : 'fast');
    }
    const paint = (r, v) => { seen.size(M.at.d, M.at.d, window.devicePixelRatio || 1); return seen.draw({ run: r, t: M.t, axes: v.axes, u: v.u, span: LENS_RG, peak: r.peak, nu: 230e9, sky: 0, stars: [], best: M.best }); };
    onFrames.add(() => { drawn = ''; });
    return {
        M, get seen() { return seen; },
        covers: (x, y) => M.on > 0 && !!M.at && Math.hypot(x - M.at.x, y - M.at.y) < M.at.d / 2 + 3,
        /** Box the star names keep out of. */
        keepOut: () => (M.on > 0 && M.at ? [[M.at.x - M.at.d / 2 - 6, M.at.y - M.at.d / 2 - 6, M.at.d + 12, M.at.d + CAPTION_H + 10]] : []),
        /** Lay it out for this view and draw its lead-in lines from the hole into the stars' overlay. */
        mark(cx, W, H, span, show, note) {
            const was = M.on; M.on = show && !(tried && !seen) ? lensShown(span) : 0; box.hidden = !(M.on > 0); if (box.hidden) return; if (!was) drawn = ''; const p = M.at = placeLens(W, H, note); box.style.opacity = M.on; box.style.left = `${p.x - p.d / 2}px`; box.style.top = `${p.y - p.d / 2}px`; box.style.width = `${p.d}px`; canvas.style.height = `${p.d}px`; M.times = enlargement(span, H, p.d);
            const r0 = Math.max(12, LENS_RG * RG_MUAS / 2 * H / span); cx.save(); cx.globalAlpha = M.on; cx.lineWidth = 1; cx.strokeStyle = 'rgba(255,190,130,.75)'; cx.beginPath(); cx.arc(W / 2, H / 2, r0, 0, 7); cx.stroke(); cx.strokeStyle = 'rgba(255,190,130,.42)'; for (const [a, b, c, d] of tangents([W / 2, H / 2, r0], [p.x, p.y, p.d / 2])) { cx.beginPath(); cx.moveTo(a, b); cx.lineTo(c, d); cx.stroke(); } cx.restore();
        },
        /** Draw moment t (GM/c³) now, whatever the pace (tests, stills). Resolves true once it is on the lens. */
        async still(t, v) { const q = frameAt(M.run, t); await M.run.want(q.k); await M.run.want(q.next); M.t = t; drawn = ''; return paint(M.run, v); },
        /** v: {axes: camera right, up, toward in the hole's frame, u: 1/distance (c²/GM), spin, rate: the page's seconds per second, frozen} */
        tick(now, v) {
            const dt = Math.min(0.25, (now - last) / 1000 || 0); last = now; if (!(M.on > 0) || now < slow) return; if (!tried) { tried = true; try { seen = createSeen(canvas, { detail }); } catch { seen = null; } if (seen) seen.fine = seen.soft ? 0.6 : 1; } if (!seen) { box.hidden = true; M.on = 0; return; }
            const r = get(v.spin === 0 ? 'still' : 'fast'), rate = M.rate = lensRate(v.rate); say('times', `enlarged ${timesText(M.times)} times${M.at.d > 200 ? `, ${LENS_AU.toFixed(1)} AU across` : ''}`); if (!r) { say('pace', M.failed ? 'It did not load. Trying again soon.' : 'Loading…'); return; } M.run = r;
            const q = frameAt(r, M.t); feed(r, q.k); if (!r.get(q.k)) { say('pace', r.failed ? 'It did not load. Trying again soon.' : 'Loading…'); return; } if (!v.frozen) { const t = M.t + dt * rate / TG_S, n = frameAt(r, t); if (r.get(n.k) && r.get(n.next)) M.t = t % (r.frames * r.every); } say('pace', v.frozen ? 'paused' : `${rateText(rate)} pass each second`);
            const key = `${r.name}|${M.t.toFixed(4)}|${v.axes.flat().map((x) => x.toFixed(5))}|${M.at.d.toFixed(1)}`; if (key === drawn) return; const t0 = performance.now(); if (paint(r, v)) drawn = key; if (seen.soft) slow = now + (performance.now() - t0) * 3;
        },
    };
}
