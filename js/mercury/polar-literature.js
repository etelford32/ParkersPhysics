/**
 * polar-literature.js — PUBLISHED permanently shadowed areas at Mercury's poles (PURE data).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * The CHECK on js/mercury/polar.js's own map — never an input to it (polar.js must not import
 * this file; tests/mercury-polar.mjs greps for that).
 *
 * TRAPS are the major cold traps around each pole as listed in Steckloff et al. (2026,
 * arXiv:2606.05024, Tables A1 and A2), which reprint them from Deutsch et al. (2016, Icarus 280,
 * 158–171: north, MLA altimetry and MDIS imaging) and Chabot et al. (2018, JGR Planets 123,
 * 666–681: south, high-resolution illumination). Each is a CIRCLE OF EQUAL AREA — a centre and the
 * radius of a circle with the shadowed area, not the outline — so a score compares AREAS near a
 * centre, never pixel outlines. Longitudes are east, 0–360°.
 *
 * verified: 'search' — copied from the printed tables of the reprint (read 2026-12-21), NOT from
 * the original papers (their hosts are not reachable from the build machine). TOTALS are quoted
 * in arXiv:2204.11825 (§1, "Exogenous delivery of water to Mercury"), citing Chabot et al.
 * (2012, GRL 39, L09204) and Neumann et al. (2013, Science 339, 296); the latitude range they
 * cover is NOT stated there, so they are printed beside our numbers, never gated against one
 * band of ours.
 */

export const SOURCE = Object.freeze({
    traps: 'Steckloff et al. 2026 (arXiv:2606.05024) Tables A1–A2, from Deutsch et al. 2016 (north) and Chabot et al. 2018 (south)',
    totals: 'arXiv:2204.11825 §1, citing Chabot et al. 2012 and Neumann et al. 2013',
    verified: 'search',
});

// [latitude °, longitude °E, equal-area radius km, id]
export const TRAPS = Object.freeze({
    north: Object.freeze([
        [87.76, 79.56, 21.62, 'NP 3'], [88.8, 149.27, 21.07, 'NP 2'], [88.48, 233.65, 15.98, 'NP 1'],
        [85.95, 319.55, 13.54, 'NP 10'], [89.53, 183.29, 11.56, 'NP 5'], [86.04, 227.55, 11.25, 'NP 11'],
        [85.85, 188.3, 10.87, 'NP 18'], [84.76, 64.12, 10.66, 'NP 85'], [84.87, 353.75, 9.12, 'NP 99'],
        [82.66, 110.16, 9.01, 'NP 72'], [84.81, 59.21, 8.98, 'NP 84'], [82.54, 317.34, 8.81, 'NP 105'],
        [82.77, 208.77, 8.55, 'NP 145'], [83.18, 310.2, 8.54, 'NP 101'], [81.72, 207.72, 8.54, 'NP 147'],
        [82.23, 342.49, 7.94, 'NP 104'], [87.65, 211.47, 7.93, 'NP 12'], [84.8, 68.69, 7.63, 'NP 87'],
        [80.45, 142.96, 7.49, 'NP 186'], [78.45, 204.78, 7.42, 'NP 190'],
    ]),
    south: Object.freeze([
        [-86.45, 69.33, 23.03, 'SP 271'], [-87.5, 202.48, 20.11, 'SP 184'], [-87.12, 352.97, 19.79, 'SP 270'],
        [-86.2, 286.1, 19.49, 'SP 152'], [-87.5, 222.44, 15.99, 'SP 183'], [-81.92, 81.39, 14.16, 'SP 388'],
        [-87.6, 296.51, 13.60, 'SP 81'], [-87.84, 184.84, 12.61, 'SP 185'], [-87.46, 173.88, 12.32, 'SP 186'],
        [-84.8, 69.04, 12.26, 'SP 275'], [-84.2, 81.58, 12.02, 'SP 282'], [-87.2, 277.73, 11.25, 'SP 246'],
        [-83.97, 75.33, 11.06, 'SP 284'], [-84.86, 345.84, 10.75, 'SP 310'], [-85.44, 17.01, 10.70, 'SP 318'],
        [-81.16, 152.17, 10.56, 'SP 375'], [-83.68, 292.8, 10.18, 'SP 343'], [-83.75, 160.08, 9.65, 'SP 198'],
        [-80.19, 77.32, 9.62, 'SP 392'], [-82.63, 290.8, 9.54, 'SP 354'],
    ]),
});

// Total permanently shadowed area, km² (range or value ± error), region not stated in the quote.
export const TOTALS = Object.freeze({
    north: Object.freeze({ lowKm2: 12500, highKm2: 14600 }),
    south: Object.freeze({ km2: 43000, errKm2: 14000 }),
});
