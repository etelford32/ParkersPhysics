/**
 * home-title-variants.js — the homepage launchpad's headline copy, per variant
 * ═══════════════════════════════════════════════════════════════════════════
 * PURE data. The experiment is `home_title_v3` in js/experiments.js (ids here
 * must match its variants — tests/home-launchpad.mjs gates both directions).
 * index.html's inline title script applies one of these to #hero's <h1> and
 * sub line; `control` is ALSO the static markup, so a visitor with no
 * JavaScript, or in the control arm, sees exactly the static line.
 *
 * v2 (2026-11-25, owner: "the title is terrible"): `home_title` tested the old
 * 2026-07 line "Watch space weather happen. Live." — a dashboard slogan on a
 * page that is now a door into simulations — against two abstract challengers
 * ("From Earth's core to the cosmic web", "the working universe"). All three
 * were retired unconcluded; v2 is a new experiment id so no exposure from the
 * old copy is ever charted against the new. Every v2 line says what you can
 * DO in the first minute, with things the page can show.
 *
 *   a    the headline's first line
 *   b    the second, accented line (kept short — it is the punch)
 *   sub  one sentence under it. `{n}` becomes the live simulation count.
 *
 * v3 (2026-12-20, owner: re-brand on "physics you can check"): the brand
 * line becomes the claim the site can actually back — every simulation names
 * its model and is tested against independent references, collected on
 * validation.html. `control` is the new line (and the static markup); the
 * single challenger `explore` is v2's control copy UNCHANGED, so the chart
 * says whether the re-brand costs launchpad clicks. v2 is paused, kept for
 * admin history; its lines were never edited. The control sub's link to
 * validation.html carries NO data-funnel-cta on purpose: it would count as a
 * launchpad CTA click in one arm only and bias the primary metric.
 *
 * Copy rules (CLAUDE.md §7): physics-first, name real things the site runs,
 * no "AI-powered" framing, and nothing a page cannot back up — every noun in
 * these lines is a page in js/simulations-catalog.js.
 */
export const TITLE_EXPERIMENT = 'home_title_v3';

export const TITLE_VARIANTS = Object.freeze({
    control: {
        a: 'Physics you can',
        b: 'check.',
        sub: 'The Sun, Earth, Mars and deep space — <em>{n} simulations on live NASA and NOAA data</em>, built on published models — and every check against JPL, NOAA and real storms is in the open. Free, in your browser. <a href="validation.html">See the receipts →</a>',
    },
    explore: {
        a: 'Explore the universe',
        b: 'as it is right now.',
        sub: 'Fly over Mars, watch today’s Sun erupt, follow a solar storm out to Earth — <em>{n} simulations running on live NASA and NOAA data</em>. Free, in your browser.',
    },
});

/** Copy for a variant id; anything unknown is `control`. */
export function titleFor(variant, count) {
    const v = TITLE_VARIANTS[variant] || TITLE_VARIANTS.control;
    const n = Number.isFinite(count) && count > 0 ? String(count) : 'dozens of';
    return { a: v.a, b: v.b, sub: v.sub.replace('{n}', n) };
}
