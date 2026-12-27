// Unit conversions for the TON 618 observatory.
//
// Internal code runs in geometrized units: G = c = M = 1. One unit of length
// is M (the mass in geometric units). The horizon is at r = 2 (M). Users see
// SI-ish labels (r_s, AU, light-hours, light-years) in the HUD.
//
// THE MASS IS TYPED ONCE, HERE, AS THE PAPERS PRINT IT (log10 M/M_sun). Every
// size, period, temperature and luminosity on the page follows from it by
// formula. The prose that has to carry the number as text (meta tags, the nav,
// the catalogue, galactic-map.html) is held to this file by
// tests/ton618-mass.mjs.
//
// BOTH PUBLISHED MASSES ARE ONE MEASUREMENT. Shemmer et al. 2004 measured the
// H-beta line (FWHM 10,527 km/s) and the 5100 A luminosity (log 47.31) of
// TON 618. Their own scaling gives log M = 10.82. Ge et al. 2019 (Table 2)
// list log M = 10.610, citing Shemmer for the data, and Vestergaard &
// Peterson 2006's H-beta scaling on Shemmer's two numbers gives exactly that.
// So the lower value is a later CALIBRATION, not a new observation, and
// neither is a C IV mass: Ge et al. is a paper about the C IV line's
// blueshift, but the masses it tabulates are H-beta ones. (Read from the
// arXiv sources of all three papers, 2026-12-27.)
export const HBETA_MEASUREMENT = Object.freeze({
    fwhmKms:  10527,    // Shemmer et al. 2004, Table 2, "best fit" FWHM(H-beta)
    logL5100: 47.31,    // Shemmer et al. 2004, Table 2, log lambda L_lambda(5100) [erg/s]
});

export const MASS_ESTIMATES = Object.freeze({
    ge2019: Object.freeze({
        logM: 10.610, digits: 3,     // Table 2, three decimals in log M
        cite: 'Ge et al. 2019',
        url:  'https://arxiv.org/abs/1903.08830',
        // Vestergaard & Peterson 2006, eq. 5
        scaling: ({ fwhmKms, logL5100 }) =>
            6.91 + 2 * Math.log10(fwhmKms / 1000) + 0.5 * (logL5100 - 44),
    }),
    shemmer2004: Object.freeze({
        logM: 10.82, digits: 2,      // Table 2, two decimals in log M
        cite: 'Shemmer et al. 2004',
        url:  'https://arxiv.org/abs/astro-ph/0406559',
        // Shemmer et al. 2004, eq. 1
        scaling: ({ fwhmKms, logL5100 }) =>
            Math.log10(6.2e6) + 2 * Math.log10(fwhmKms / 1000) + 0.6 * (logL5100 - 44),
    }),
});

// Vestergaard & Peterson 2006 (abstract): absolute uncertainty of a mass from
// one of these scalings is "typically around a factor of 4".
export const MASS_UNCERTAINTY_FACTOR = 4;

// The mass the observatory runs on (M_sun).
export const TON618_MASS_SOLAR = 10 ** MASS_ESTIMATES.ge2019.logM;
export const G_SI              = 6.67430e-11;    // m^3 kg^-1 s^-2
export const C_SI              = 2.99792458e8;   // m / s
export const M_SUN_KG          = 1.98892e30;     // kg
export const AU_M              = 1.495978707e11; // m
export const LIGHT_HOUR_M      = C_SI * 3600;
export const LIGHT_YEAR_M      = C_SI * 3600 * 24 * 365.25;

// Schwarzschild radius r_s = 2GM/c², in meters, for a mass in M_sun.
export const schwarzschildRadiusM = (massSolar) =>
    2 * G_SI * massSolar * M_SUN_KG / (C_SI * C_SI);

// Schwarzschild radius in meters for TON 618.
export const R_S_METERS = schwarzschildRadiusM(TON618_MASS_SOLAR);

// Geometric mass unit M in meters = r_s / 2.
export const M_METERS = R_S_METERS / 2;

// 1 kpc in meters; M expressed in kpc.
// The Phase 2.1 LAB raymarch needs this as a shader uniform so density
// profiles can be specified in physically-meaningful kpc units while the
// integrator stays in geometric M.
export const KPC_M    = 3.0857e19;
export const M_IN_KPC = M_METERS / KPC_M;

// Convert a length in geometric units (r_geom, i.e. multiples of M) to human scales.
export function formatLength(r_geom) {
    const meters = r_geom * M_METERS;
    const rs     = r_geom / 2;              // r in units of r_s
    const au     = meters / AU_M;
    const lh     = meters / LIGHT_HOUR_M;
    const ly     = meters / LIGHT_YEAR_M;
    return { rs, au, lh, ly, meters };
}

// Horizon and photon-sphere radii for Schwarzschild (M = 1).
export const R_HORIZON_GEOM    = 2.0;
export const R_PHOTON_SPHERE   = 3.0;
// Apparent photon-ring radius at infinity = b_crit = 3 sqrt(3) M = 5.19615... M
// In r_s units that is 3 sqrt(3) / 2 = 2.5981...
export const B_CRIT_GEOM       = 3 * Math.sqrt(3);
export const PHOTON_RING_RS    = B_CRIT_GEOM / 2;

// What the page prints about the mass: each published estimate to the digits
// its paper gives, and the horizon radius that follows from it.
const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export function massRows() {
    return Object.entries(MASS_ESTIMATES).map(([id, e]) => {
        const solar = 10 ** e.logM;
        const [mantissa, exp] = solar.toExponential(e.digits - 1).split('e+');
        const rsAu = schwarzschildRadiusM(solar) / AU_M;
        return {
            id, cite: e.cite, url: e.url, solar, rsAu,
            mass:     `${mantissa}×10${[...exp].map((d) => SUPERSCRIPT[d]).join('')} M☉`,
            billions: `${Number((solar / 1e9).toPrecision(e.digits))} billion`,
            rs:       `${Number(rsAu.toPrecision(2)).toLocaleString('en-US')} AU`,
        };
    });
}
