// js/exoplanet/steam.js — the steam atmosphere of a runaway greenhouse, and the
// air's total pressure as the history changes what is in it. PURE.
//
// THE STEAM ATMOSPHERE. Above the runaway limit an ocean cannot stay liquid:
// a moist atmosphere cannot radiate more than the Simpson–Nakajima limit,
// F_lim ≈ 282 W m⁻² (Goldblatt et al. 2013; Kopparapu et al. 2013), so once
// the sunlight it absorbs passes F_lim the surface heats until the oceans are
// air. It stops heating where the thermal emission escapes through the
// near-infrared window again — around 1500 K in Goldblatt et al.'s
// calculation — so the surface settles near that temperature for as long as
// the steam is thick enough to hold the limit:
//
//     ε_w σ (T⁴ − T_w⁴) = absorbed − F_lim
//
// The ALBEDO of the steam atmosphere is DERIVED, not typed: the page's
// runaway limit (Kopparapu's S_eff for THIS star) is by definition where the
// absorbed light equals F_lim, so absorbed − F_lim = F_lim·(S/S_runaway − 1)
// exactly (`excessW`, gated). Every number here was written from memory
// (`SOURCES`, verified: false) — the plateau near T_w is the robust part and
// barely depends on ε_w (an excess of 100 W m⁻² moves 1500 K by under 1 K).
//
// The ocean in the air: a column h of water weighs ρ g h, so Earth's ~2.6 km
// is ~250 bar of steam — above water's critical pressure, and at 1500 K far
// above its critical temperature, so there is no surface water at all. A
// column below `STEAM.thickBar` is no longer optically thick: the limit no
// longer holds and the climate goes back to the energy-balance model.
//
// THE AIR'S TOTAL PRESSURE. The page's background gas (N₂ for an Earth-like
// air) is held; what the history ADDS to it is CO₂ beyond today's and, in a
// runaway, the steam. Pressures add as WEIGHTS (column masses) and the mean
// molecular mass is the mass-weighted harmonic mean — the right mean for
// given mass fractions. `airColumn` is the one place this is done; with the
// CO₂ at today's level it returns the background exactly.

export const STEAM = {
    limitW: 282,            // Simpson–Nakajima OLR limit, W m⁻²
    windowK: 1500,          // surface temperature at which the window reopens
    windowRangeK: [1400, 1600], // what the two sources say (SOURCES) — the plateau's honest spread
    windowEmissivity: 0.5,  // ε_w: how much of σT⁴ above T_w escapes
    thickBar: 1,            // steam column below which the limit no longer holds
    muSteam: 18.015, muCO2: 44.01,
};
export const SOURCES = [
    { what: 'Simpson–Nakajima limit 282 W m⁻²', ref: 'Goldblatt et al. 2013, Nature Geosci. 6, 661; Kopparapu et al. 2013, ApJ 765, 131', verified: 'search',
      evidence: '282 W m⁻² quoted from the Nature Geosci. abstract in search results (2026-12-09); the paper\'s 294 W m⁻² max absorbed solar flux was corrected to 286 in the published version — not used here' },
    { what: 'post-runaway surface ~1500 K (near-IR window), range 1400–1600 K', ref: 'Goldblatt & Watson 2012, Phil. Trans. R. Soc. A 370, 4197 (~1400 K); Goldblatt et al. 2013 (~1600 K)', verified: 'search',
      evidence: 'search results quote "warming ceases only after the surface reaches approximately 1400 K" (2012) and a window transition near 1600 K (2013 text); the sources do not agree on one number, so 1500 K is the midpoint and the plateau moves ~1:1 with it — the page prints the range (STEAM.windowRangeK)' },
    { what: 'window emissivity 0.5, thick column 1 bar', ref: 'model choices (the plateau barely depends on them)', verified: false },
];

const SIGMA = 5.670374419e-8;
const G0 = 9.80665, RHO_W = 1000;

/** Absorbed − emitted-at-the-limit, W m⁻²: F_lim·(S/S_runaway − 1). */
export function excessW(S, runawayS) {
    if (!(S > 0) || !(runawayS > 0) || !Number.isFinite(runawayS)) return 0;
    return STEAM.limitW * (S / runawayS - 1);
}

/** The steam atmosphere's Bond albedo implied by the limit at this star's runaway S. */
export function steamAlbedo(runawayS, S0 = 1361) {
    return 1 - 4 * STEAM.limitW / (S0 * runawayS);
}

/** Weight of a global water layer `gelM` metres deep, in bar, at surface gravity `g` (m s⁻²). */
export function columnBar(gelM, g = G0) {
    return RHO_W * (g || G0) * Math.max(0, gelM || 0) / 1e5;
}

/** The surface temperature of a thick steam atmosphere with `excess` W m⁻² to lose. */
export function steamSurfaceK(excess) {
    return (STEAM.windowK ** 4 + Math.max(0, excess) / (STEAM.windowEmissivity * SIGMA)) ** 0.25;
}

/**
 * The steam climate at one instant, or null when there is none (below the
 * runaway limit). `thick: false` means the column is too thin to hold the
 * limit and the energy-balance model applies.
 */
export function steamClimate({ S, runawayS, gelM, gravity }) {
    const excess = excessW(S, runawayS);
    if (!(excess > 0)) return null;
    const bar = columnBar(gelM, gravity);
    if (!(bar >= STEAM.thickBar)) return { thick: false, bar, excess };
    return { thick: true, bar, excess, surfaceK: steamSurfaceK(excess), albedo: steamAlbedo(runawayS) };
}

/**
 * The air's total pressure and mean molecular mass: the background held,
 * plus CO₂ beyond `pCO2Ref` and any steam.
 *   { bgBar, bgMu, pCO2?, pCO2Ref?, steamBar? } → { bar, mu }
 */
export function airColumn({ bgBar, bgMu, pCO2 = null, pCO2Ref = 0, steamBar = 0 }) {
    const parts = [[Math.max(0, bgBar || 0), bgMu]];
    if (pCO2 != null) parts.push([Math.max(pCO2 - pCO2Ref, -0.9 * Math.max(0, bgBar || 0)), STEAM.muCO2]);
    if (steamBar > 0) parts.push([steamBar, STEAM.muSteam]);
    if (parts.length === 1 || parts.slice(1).every(([w]) => w === 0)) return { bar: parts[0][0], mu: bgMu };
    const bar = parts.reduce((s, [w]) => s + w, 0);
    if (!(bar > 0)) return { bar: 0, mu: bgMu };
    let inv = 0;
    for (const [w, mu] of parts) if (mu > 0) inv += (w / bar) / mu;
    return { bar, mu: inv > 0 ? 1 / inv : bgMu };
}
