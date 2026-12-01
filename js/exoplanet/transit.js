// js/exoplanet/transit.js — what a planet does to its star's light (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-transit.mjs` checks it.
//
// Most of the planets on the page were FOUND this way: they pass in front of
// their star and dim it. This kernel draws that dip for the planet the page
// is showing, and the second, much smaller dip half an orbit later when the
// planet goes behind the star (the secondary eclipse, where its own light is
// what disappears).
//
//   GEOMETRY (exact, for a circular orbit): impact parameter
//     b = (a / R⋆) cos i, the total duration T14 and the flat-bottom duration
//     T23 from Seager & Mallén-Ornelas (2003) eq. 3, and the planet–star
//     separation in stellar radii at any time.
//   THE DIP: the starlight the planet's disc covers, integrated over the
//     covered part of the stellar disc ring by ring with a quadratic
//     limb-darkening law. With the limb darkening switched off it is the
//     exact lens-shaped overlap area of two circles (gated against the closed
//     form, which is how the integrator is checked).
//   LIMB DARKENING: ONE quadratic law, u1 = 0.44, u2 = 0.23 — roughly the
//     Sun's in visible light, used for every star and DISCLOSED as such. Real
//     coefficients depend on the star's temperature and the band; a cool M
//     dwarf in the infrared is darkened less. `LIMB.verified` is false.
//   THE SECONDARY ECLIPSE: reflected light (geometric albedo × (Rp/a)²) plus
//     thermal emission from the day side at one wavelength, k² · B_λ(T_day) /
//     B_λ(T⋆) — Planck, exact for blackbodies, which neither body is.
//
// ECCENTRICITY: the catalogue rarely gives the argument of periastron ω, so
// the timing here is the circular-orbit one, and the page says so for any
// planet with e > 0.05.

export const LIMB = { u1: 0.44, u2: 0.23, verified: false, note: 'a Sun-like visible-light law, used for every star' };

const R_SUN_M = 6.957e8;
const AU_M = 1.495978707e11;
const R_EARTH_M = 6.371e6;

/** Exact area of overlap of a unit circle and a circle of radius k at centre distance z. */
export function overlapArea(z, k) {
    if (z >= 1 + k) return 0;
    if (z <= 1 - k) return Math.PI * k * k;               // planet wholly on the disc
    if (z <= k - 1) return Math.PI;                       // (k > 1: star wholly covered)
    const k0 = Math.acos(Math.min(1, Math.max(-1, (k * k + z * z - 1) / (2 * k * z))));
    const k1 = Math.acos(Math.min(1, Math.max(-1, (1 - k * k + z * z) / (2 * z))));
    return k * k * k0 + k1 - 0.5 * Math.sqrt(Math.max(0, 4 * z * z - (1 + z * z - k * k) ** 2));
}

/** Quadratic limb-darkening intensity at radius r on the unit disc. */
export function intensity(r, u1 = LIMB.u1, u2 = LIMB.u2) {
    const mu = Math.sqrt(Math.max(0, 1 - r * r));
    return 1 - u1 * (1 - mu) - u2 * (1 - mu) ** 2;
}
/** Total disc flux ∫ I 2πr dr in closed form. */
export function totalFlux(u1 = LIMB.u1, u2 = LIMB.u2) {
    return Math.PI * (1 - u1 / 3 - u2 / 6);
}

/**
 * Fraction of the star's light blocked at separation z (stellar radii) by a
 * planet of radius ratio k. Integrated over rings of the stellar disc: the
 * ring at radius r contributes I(r) · (the length of that ring inside the
 * planet's disc). The substitution r = r0 + (r1 − r0)·(1 − cos θ)/2 puts the
 * samples densely at both ends, where the arc length has square-root edges.
 */
export function blockedFraction(z, k, { u1 = LIMB.u1, u2 = LIMB.u2, n = 400 } = {}) {
    if (!(k > 0) || z >= 1 + k) return 0;
    const r0 = Math.max(0, z - k), r1 = Math.min(1, z + k);
    let s = 0;
    for (let i = 0; i < n; i++) {
        const th = Math.PI * (i + 0.5) / n;
        const r = r0 + (r1 - r0) * (1 - Math.cos(th)) / 2;
        const dr = (r1 - r0) * Math.sin(th) / 2 * (Math.PI / n);
        let arc;
        if (z === 0 || r <= k - z) arc = 2 * Math.PI * r;         // whole ring inside the planet
        else if (r < z - k) arc = 0;
        else {
            const c = (r * r + z * z - k * k) / (2 * r * z);
            arc = c >= 1 ? 0 : c <= -1 ? 2 * Math.PI * r : 2 * r * Math.acos(c);
        }
        s += intensity(r, u1, u2) * arc * dr;
    }
    return s / totalFlux(u1, u2);
}

/**
 * Transit geometry for a circular orbit. Returns null when there is no
 * geometry to speak of (no orbit / no star size). `transits` is false when
 * the inclination is known and the planet misses the disc as seen from Earth.
 */
export function transitGeometry({ aAU, periodDays, starRadiusSun, rE, incDeg = null }) {
    if (!(aAU > 0 && periodDays > 0 && starRadiusSun > 0 && rE > 0)) return null;
    const aR = (aAU * AU_M) / (starRadiusSun * R_SUN_M);
    const k = (rE * R_EARTH_M) / (starRadiusSun * R_SUN_M);
    const incKnown = Number.isFinite(incDeg);
    const i = (incKnown ? incDeg : 90) * Math.PI / 180;
    const b = aR * Math.cos(i);
    const transits = Math.abs(b) < 1 + k;
    const dur = (kk) => {
        const x = (1 + kk) ** 2 - b * b;
        if (x <= 0) return 0;
        const s = Math.sqrt(x) / (aR * Math.sin(i));
        return (periodDays / Math.PI) * Math.asin(Math.min(1, s));
    };
    const t14 = transits ? dur(k) : 0;
    const t23 = transits && Math.abs(b) < 1 - k ? (periodDays / Math.PI) * Math.asin(Math.min(1, Math.sqrt((1 - k) ** 2 - b * b) / (aR * Math.sin(i)))) : 0;
    return { aR, k, b: Math.abs(b), incKnown, incDeg: incKnown ? incDeg : 90, transits, t14Days: t14, t23Days: t23, periodDays };
}

/** Planet–star separation (stellar radii, sky plane) at time t days from mid-transit. */
export function separation(geom, tDays) {
    const phi = 2 * Math.PI * tDays / geom.periodDays;
    const i = geom.incDeg * Math.PI / 180;
    const x = geom.aR * Math.sin(phi);
    const y = geom.aR * Math.cos(phi) * Math.cos(i);
    return Math.hypot(x, y);
}

/**
 * The light curve across a transit: `n` samples over ±span·T14/2 (or ±3 h
 * when the planet does not transit, so the chart still has an axis).
 */
export function lightCurve(geom, { n = 241, span = 1.6, u1 = LIMB.u1, u2 = LIMB.u2 } = {}) {
    if (!geom) return null;
    const half = geom.t14Days > 0 ? span * geom.t14Days / 2 : 0.125;
    const t = [], flux = [];
    let depth = 0;
    for (let j = 0; j < n; j++) {
        const tt = -half + (2 * half * j) / (n - 1);
        const z = separation(geom, tt);
        // only the near side of the orbit passes in front (cos φ > 0)
        const front = Math.cos(2 * Math.PI * tt / geom.periodDays) > 0;
        const d = front ? blockedFraction(z, geom.k, { u1, u2, n: 200 }) : 0;
        t.push(tt); flux.push(1 - d);
        depth = Math.max(depth, d);
    }
    return { tDays: t, flux, depth, halfSpanDays: half };
}

// Planck's law in relative units at wavelength λ (metres).
const HC_K = 6.62607015e-34 * 2.99792458e8 / 1.380649e-23;    // hc/k, m·K
export function planckRel(lambdaM, T) {
    if (!(T > 0)) return 0;
    return 1 / (lambdaM ** 5 * Math.expm1(HC_K / (lambdaM * T)));
}

/**
 * Secondary-eclipse depths. Reflected: A_g (R_p/a)², with the geometric
 * albedo of a Lambert sphere A_g = (2/3) A_Bond (an ASSUMPTION about how the
 * surface scatters). Thermal: k² B_λ(T_day)/B_λ(T⋆) at the given wavelength.
 */
export function eclipseDepth({ k, aR, bondAlbedo, dayK, teffK, lambdaUm }) {
    const lam = lambdaUm * 1e-6;
    const reflected = (2 / 3) * bondAlbedo * (k / aR) ** 2;
    const thermal = k * k * planckRel(lam, dayK) / planckRel(lam, teffK);
    return { reflected, thermal, total: reflected + thermal, lambdaUm };
}
