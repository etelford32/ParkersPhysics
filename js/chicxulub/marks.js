/**
 * chicxulub/marks.js — the event marks under a time slider: which of them have
 * room for their words, and in which of three rows. PURE (tests/chicxulub-witness.mjs §10);
 * used by the page's own clock and by the ground view's.
 */

/** Half the width (px) of a label in the marks' small type, with a little air. */
export const halfWidth = (label) => 3.1 * label.length + 7;
/**
 * `events`: [{ id, label, x }], x in px along a slider `wide` px across. `first`: ids placed before the others, the turning
 * points of the story. Returns id → row 0–2, or −1 where no row has room (such a mark keeps its tick and loses its words).
 */
export function markRows(events, wide, first = []) {
    const rank = (id) => (first.indexOf(id) + 1) || 99, rows = [[], [], []], out = new Map();
    for (const e of [...events].sort((a, b) => rank(a.id) - rank(b.id) || a.x - b.x)) {
        const h = halfWidth(e.label), row = e.x + h > wide + 16 || e.x - h < -30 ? -1 : rows.findIndex((r) => r.every(([a, b]) => e.x + h < a || e.x - h > b));
        if (row >= 0) rows[row].push([e.x - h, e.x + h]);
        out.set(e.id, row);
    }
    return out;
}
