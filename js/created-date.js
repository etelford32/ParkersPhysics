/**
 * created-date.js — how a simulation's creation date is written, everywhere
 *
 * Simulations carry `created: 'YYYY-MM-DD'` (js/simulations-catalog.js, and
 * repeated per item in js/nav.js). It replaced the "NEW" badge, which never
 * said how new and was never taken off. This is the ONE formatter, so the
 * menu, the hub pages and simulations.html print the same string.
 *
 * Formatted from the string's own parts, never through `new Date(iso)`:
 * a bare ISO date parses as UTC midnight, and toLocale…() in a timezone west
 * of Greenwich would print the day BEFORE. Fixed English month names keep
 * the generated pages byte-stable whatever machine builds them.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const CREATED_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** '2026-12-01' → 'Dec 1, 2026'; anything else → ''. */
export function formatCreated(iso) {
    const m = CREATED_RE.exec(String(iso ?? ''));
    if (!m) return '';
    const month = MONTHS[Number(m[2]) - 1];
    const day = Number(m[3]);
    if (!month || day < 1 || day > 31) return '';
    return `${month} ${day}, ${m[1]}`;
}
