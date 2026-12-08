/**
 * nav-flicker.mjs — PURE scoring of a nav-probe record (tests/helpers/
 * nav-probe.mjs). No DOM, no browser: the same function scores a Playwright
 * run, a real Safari/Edge/Chrome/Firefox run over WebDriver, and the
 * synthetic records in tests/nav-flicker.mjs (which include NEGATIVE CONTROLS
 * proving each rule fires on the bug it exists for).
 *
 * A FLICKER is something a person would see go wrong while their pointer is
 * still on the menu they asked for. Four kinds, each a bug this nav shipped:
 *
 *   close-under-pointer — the dropdown under the pointer stopped being open
 *        (class removed OR the whole nav rebuilt without it) and no mark says
 *        the test meant it (`click-close`). The 2026-12 rebuild bug.
 *   bounce             — a dropdown closed and reopened within `bounceMs`.
 *        The hover-then-click toggle (open → click closes → hover reopens)
 *        and the old touch compatibility-mousemove race both look like this.
 *   fade-under-pointer — the panel under the pointer had reached full
 *        opacity and then dropped below `dipBelow` while the pointer stayed
 *        on it, with no close event (a restored panel replaying its fade-in
 *        from 0 is exactly this — its class never changed).
 *   rebuild-while-open — the nav's children were replaced while a menu was
 *        open. Not itself visible, but it is what caused the first kind; a
 *        rebuild that restores correctly is reported as a NOTE, not a flicker.
 *
 * `opts.allow` lists mark kinds that legitimise a close at about that time
 * (within `markSlackMs` after the mark).
 */

export const DEFAULTS = Object.freeze({
    bounceMs: 500,
    dipBelow: 0.9,
    fullAt: 0.99,
    markSlackMs: 400,
    allow: ['click-close', 'leave', 'escape'],
});

function nearMark(t, marks, kinds, slack) {
    return marks.some(m => kinds.includes(m.kind) && t >= m.t - 1 && t <= m.t + slack);
}

/**
 * @param {{events:Array, samples:Array, marks?:Array, rebuilds?:number}} rec
 * @param {Partial<typeof DEFAULTS>} [opts]
 * @returns {{ ok:boolean, flickers:Array, notes:Array, stats:object }}
 */
export function analyzeNavRecord(rec, opts = {}) {
    const o = { ...DEFAULTS, ...opts };
    const events = [...(rec.events || [])].sort((a, b) => a.t - b.t);
    const samples = [...(rec.samples || [])].sort((a, b) => a.t - b.t);
    const marks = rec.marks || [];
    const flickers = [];
    const notes = [];

    // 1. close under the pointer
    for (const e of events) {
        if (e.open) continue;
        if (e.under && e.under === e.id && !nearMark(e.t, marks, o.allow, o.markSlackMs)) {
            flickers.push({ kind: 'close-under-pointer', id: e.id, t: e.t });
        }
    }

    // 2. bounce: close followed by reopen of the same id within bounceMs
    for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.open) continue;
        if (nearMark(e.t, marks, o.allow, o.markSlackMs)) continue;
        const re = events.find(f => f.open && f.id === e.id && f.t > e.t && f.t - e.t <= o.bounceMs);
        if (re) flickers.push({ kind: 'bounce', id: e.id, t: e.t, gapMs: Math.round(re.t - e.t) });
    }

    // 3. fade under the pointer: per id, once full while under the pointer,
    //    a later sample under the same pointer below dipBelow with the id
    //    still open (or not), and no close event / allowed mark in between.
    const peak = new Map();     // id -> time it was last seen at full opacity under the pointer
    const reported = new Set();
    for (const s of samples) {
        const id = s.under;
        if (!id) { peak.clear(); continue; }
        for (const k of [...peak.keys()]) if (k !== id) peak.delete(k);
        const op = s.op?.[id] ?? 0;
        if (op >= o.fullAt) { peak.set(id, s.t); continue; }
        if (peak.has(id) && op < o.dipBelow) {
            const since = peak.get(id);
            const closed = events.some(e => !e.open && e.id === id && e.t >= since - 1 && e.t <= s.t + 1);
            const allowed = nearMark(s.t, marks, o.allow, o.markSlackMs);
            const key = `${id}@${Math.round(s.t / 100)}`;
            if (!allowed && !reported.has(key)) {
                reported.add(key);
                // A dip that coincides with a close event is already counted
                // as a close; report it only when the class never changed.
                if (!closed) flickers.push({ kind: 'fade-under-pointer', id, t: s.t, opacity: op });
            }
            peak.delete(id);
        }
    }

    // 4. rebuilds while open
    if ((rec.rebuilds || 0) > 0) {
        notes.push({ kind: 'rebuild', count: rec.rebuilds });
    }

    // De-duplicate bounce entries that duplicate a close-under-pointer at the
    // same instant: keep both kinds (they are different evidence) but not
    // the same kind twice at one t.
    const seen = new Set();
    const uniq = flickers.filter(f => {
        const k = `${f.kind}|${f.id}|${Math.round(f.t)}`;
        if (seen.has(k)) return false;
        seen.add(k); return true;
    });

    const frameGaps = [];
    for (let i = 1; i < samples.length; i++) frameGaps.push(samples[i].t - samples[i - 1].t);
    frameGaps.sort((a, b) => a - b);
    const p95 = frameGaps.length ? frameGaps[Math.floor(frameGaps.length * 0.95)] : null;

    return {
        ok: uniq.length === 0,
        flickers: uniq,
        notes,
        stats: { events: events.length, samples: samples.length, frameP95Ms: p95 && Math.round(p95) },
    };
}

/**
 * Was dropdown `id` open (class) AND visible (opacity ≥ fullAt) in the last
 * sample at or before time t? The scenario runner uses it to check an
 * EXPECTED state at the end of a path from the record rather than by a
 * second, racy DOM query.
 */
export function openAt(rec, id, t = Infinity, fullAt = DEFAULTS.fullAt) {
    const s = [...(rec.samples || [])].filter(x => x.t <= t).pop();
    if (!s) return false;
    return s.open.includes(id) && (s.op?.[id] ?? 0) >= fullAt;
}
