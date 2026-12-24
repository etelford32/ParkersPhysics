/**
 * sky.js — the sky from the ground of a modelled planet. PURE (no DOM, no
 * three.js, no fetch, no ambient time). The renderer (sky-view.js) draws only
 * what this returns.
 *
 * WHAT IT IS
 *   Stand on the surface at one place and look up. Four things are computed:
 *
 *   1. THE STAR'S PLACE — spherical astronomy, exact: altitude and azimuth
 *      from latitude, the star's declination (asin(sin ε sin λ), the seasons
 *      kernel's λ: π/2 = northern summer) and the hour angle; on a planet that
 *      keeps one face to its star, from where the place lies relative to the
 *      substellar point (latitude 0, longitude 0 — model.js insolationWeight's
 *      own frame). Its angular size is 2·asin(R★/d), nothing else.
 *
 *   2. THE AIR'S OPTICAL DEPTH — Rayleigh scattering by the gas itself.
 *      The column is N = p/(g·m) molecules per m² (hydrostatic, exact); the
 *      cross-section is Earth air's, SOLVED from the measured sea-level
 *      optical depth at 550 nm (SKY.tau550Earth), times a per-gas factor
 *      (SKY.gases, by mean molecular mass), and falls as λ⁻⁴.
 *
 *   3. THE SKY'S LIGHT — the star is a blackbody at its own temperature,
 *      scaled to the starlight the planet receives. For each wavelength:
 *        · the DIRECT beam e^(−τ/μ₀);
 *        · SINGLE scattering through a plane-parallel layer, in closed form
 *            I = F·P(Θ)/4π · μ₀/(μ₀−μ) · (e^(−τ/μ₀) − e^(−τ/μ)),
 *          P = ¾(1+cos²Θ) — exact for one scattering (gated against a
 *          numerical integration through the layer);
 *        · what is scattered MORE than once, as an even glow that makes the
 *          total light reaching the ground equal the Eddington two-stream
 *          transmission of a non-absorbing layer
 *            T = (2/3 + μ₀ + (2/3 − μ₀)e^(−τ/μ₀)) / (4/3 + τ).
 *          The shape of that glow (even over the sky) is an ASSUMPTION; its
 *          amount is the closed form. On Earth it is a small part of the sky;
 *          under thick air it is nearly all of it, and the result says so
 *          (`thick`).
 *
 *   4. COLOUR — the spectrum is weighed with the CIE 1931 observer (the
 *      Wyman, Sloan & Shirley 2013 analytic fit) and turned into sRGB. Y is
 *      in real units (×683 lm/W), so illuminance is in lux and can be set
 *      beside Earth's.
 *
 *   plus THE HORIZON: the terrain's elevation angle around the compass, from
 *   the geology grid's own heights on the SPHERE (a target at arc θ and
 *   radius r₁ seen from radius r₀ stands at atan2(r₁cos θ − r₀, r₁ sin θ)),
 *   so a distant range sinks below the curve as it should.
 *
 * WHAT IT IS NOT
 *   · No clouds, dust, haze or fog: Mars's real sky is coloured by dust and
 *     Venus's by its cloud deck — neither is here. Gas only.
 *   · No absorption (ozone's Chappuis band, water vapour, CO₂ bands, the
 *     star's own spectral lines — an M dwarf is far from a blackbody in the
 *     visible).
 *   · No twilight: plane-parallel air has no light once the star's centre is
 *     below the horizon. Below ~2° altitude the slant path is overstated.
 *   · No refraction, so the star is not lifted or flattened at the horizon.
 *   · The horizon sees only relief wider than a grid cell (~1° of arc).
 *   · The colour is what a HUMAN eye with a daylight-balanced camera would
 *     record. No adaptation to the star's colour is applied.
 *
 * EVERY coefficient here is from memory (`verified: false`, EXOPLANET_PLAN.md
 * §4 row 54). What checks them is consequence: a 5772 K blackbody at Earth's
 * distance comes out near the measured ~130 klx; 6500 K and 2856 K blackbodies
 * land on their known chromaticities (D65-like, illuminant A); Earth's zenith
 * comes out blue and its low Sun red with nothing fitted to either.
 */

import { latLonToXYZ } from './geology.js';

export const SKY = Object.freeze({
    verified: false,
    /** Rayleigh optical depth of Earth's air at sea level, 550 nm (Bodhaine et al. 1999 give ~0.097). */
    tau550Earth: 0.097,
    earth: Object.freeze({ pressureBar: 1.01325, gravity: 9.80665, mu: 28.97, teffK: 5772 }),
    /** Rayleigh cross-section per molecule relative to air, by mean molecular mass (H₂/He · H₂O · air · CO₂). */
    gases: Object.freeze([[2.3, 0.21], [18, 0.75], [28.97, 1], [44, 2.6]]),
    exponent: 4,
    lambdaNm: Object.freeze([380, 730, 14]),        // from, to, step
    lmPerW: 683,
    solarConstant: 1361,                             // W m⁻² at S = 1 (model.js S_EARTH)
    /** the air is called thick once more light arrives scattered-again than scattered-once */
    thickTau: 1,
    sunAngularDeg: 0.533,
    muFloor: 0.02,
});

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const H = 6.62607015e-34, C = 2.99792458e8, KB = 1.380649e-23, SIGMA = 5.670374419e-8;
const AMU = 1.66053906660e-27;
const R_SUN_AU = 6.957e8 / 1.495978707e11;

// ── 1. where the star is ────────────────────────────────────────────────
/** The star's declination at solar longitude λ (π/2 = northern summer). Degrees in, radians out. */
export const declination = (obliquityDeg, lambda) => Math.asin(Math.sin(obliquityDeg * D2R) * Math.sin(lambda));

/**
 * Altitude and azimuth of the star (radians in; degrees out). Hour angle 0 is
 * local noon and grows through the afternoon. Azimuth is clockwise from north
 * (east = 90°).
 */
export function starAltAz(lat, decl, hourAngle) {
    const sl = Math.sin(lat), cl = Math.cos(lat), sd = Math.sin(decl), cd = Math.cos(decl);
    const sinAlt = sl * sd + cl * cd * Math.cos(hourAngle);
    const az = Math.atan2(-cd * Math.sin(hourAngle), sd * cl - cd * sl * Math.cos(hourAngle));
    return { altDeg: Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D, azDeg: ((az * R2D) % 360 + 360) % 360 };
}

/** The share of the day the star's centre is above a flat horizon (0 … 1). */
export function dayFraction(lat, decl) {
    const x = -Math.tan(lat) * Math.tan(decl);
    return x >= 1 ? 0 : x <= -1 ? 1 : Math.acos(x) / Math.PI;
}

/** A planet that keeps one face to its star: the star hangs at one point of the sky for ever. */
export function lockedAltAz(lat, lon) {
    const sinAlt = Math.cos(lat) * Math.cos(lon);
    const az = Math.atan2(-Math.sin(lon), -Math.sin(lat) * Math.cos(lon));
    return { altDeg: Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D, azDeg: ((az * R2D) % 360 + 360) % 360 };
}

/** The star's angular diameter in the sky, degrees. */
export const angularDiameterDeg = (starRadiusSun, aAU) => 2 * Math.asin(Math.min(1, starRadiusSun * R_SUN_AU / aAU)) * R2D;

// ── 2. the air ──────────────────────────────────────────────────────────
/** Rayleigh cross-section per molecule relative to air, log-interpolated in mean molecular mass. */
export function rayleighFactor(mu) {
    const g = SKY.gases;
    if (!(mu > 0)) return 0;
    if (mu <= g[0][0]) return g[0][1];
    for (let i = 1; i < g.length; i++) {
        if (mu <= g[i][0]) {
            const t = Math.log(mu / g[i - 1][0]) / Math.log(g[i][0] / g[i - 1][0]);
            return Math.exp(Math.log(g[i - 1][1]) * (1 - t) + Math.log(g[i][1]) * t);
        }
    }
    return g[g.length - 1][1];
}

/** Molecules above one square metre of ground (hydrostatic). */
export const columnNumber = (pressureBar, gravity, mu) => pressureBar > 0 && gravity > 0 && mu > 0 ? pressureBar * 1e5 / (gravity * mu * AMU) : 0;

/** Earth air's cross-section at 550 nm, m² per molecule — solved from SKY.tau550Earth. */
export const SIGMA_AIR_550 = SKY.tau550Earth / columnNumber(SKY.earth.pressureBar, SKY.earth.gravity, SKY.earth.mu);

/** The gas's vertical Rayleigh optical depth at 550 nm. */
export function airColumn({ pressureBar, gravity, mu }) {
    const N = columnNumber(pressureBar, gravity, mu), f = rayleighFactor(mu);
    return { columnNumber: N, rayleighFactor: f, tau550: N * f * SIGMA_AIR_550 };
}
/** The pressure at a height above the reference level, for an isothermal column of scale height H (both km). */
export const pressureAt = (pressureBar, heightKm, scaleHeightKm) => (scaleHeightKm > 0 ? pressureBar * Math.exp(-heightKm / scaleHeightKm) : pressureBar);
export const tauAt = (tau550, lambdaNm) => tau550 * Math.pow(550 / lambdaNm, SKY.exponent);

// ── 3. light ────────────────────────────────────────────────────────────
/** Planck spectral radiance B_λ, W m⁻² sr⁻¹ m⁻¹. */
export function planck(lambdaM, T) {
    const x = H * C / (lambdaM * KB * T);
    return x > 700 ? 0 : 2 * H * C * C / (lambdaM ** 5) / Math.expm1(x);
}

/** One scattering through a plane-parallel layer, per unit of beam flux, per steradian. */
export function singleScatter(tau, mu0, mu, cosTheta) {
    if (!(tau > 0) || !(mu0 > 0)) return 0;
    const m = Math.max(mu, SKY.muFloor), P = 0.75 * (1 + cosTheta * cosTheta) / (4 * Math.PI);
    const a = Math.exp(-tau / mu0), d = mu0 - m;
    if (Math.abs(d) < 1e-6) return P * (tau / mu0) * a;
    return P * mu0 / d * (a - Math.exp(-tau / m));
}

/** Eddington transmission of a non-absorbing layer over dark ground: light reaching the ground ÷ light arriving. */
export function eddingtonTransmission(tau, mu0) {
    if (!(tau > 0)) return 1;
    return (2 / 3 + mu0 + (2 / 3 - mu0) * Math.exp(-tau / mu0)) / (4 / 3 + tau);
}

// ── 4. colour (CIE 1931 2° observer, Wyman–Sloan–Shirley 2013 fit) ──────
const lobe = (x, m, s1, s2) => { const t = (x - m) / (x < m ? s1 : s2); return Math.exp(-0.5 * t * t); };
export const cmf = nm => [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
];
export const chromaticity = ([X, Y, Z]) => { const s = X + Y + Z; return s > 0 ? [X / s, Y / s] : [0, 0]; };
export const xyzToLinearSrgb = ([X, Y, Z]) => [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.2040 * Y + 1.0570 * Z,
];
const encode = v => v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
/**
 * DISPLAY: a linear colour → an sRGB triple 0…255 at a given exposure. Colours
 * outside the screen's gamut are pulled toward grey at constant luminance; the
 * highlight roll-off is 1 − e^(−x). Not physics.
 */
export function displayRgb(xyz, exposure) {
    let [r, g, b] = xyzToLinearSrgb(xyz);
    const lo = Math.min(r, g, b), Y = xyz[1];
    if (lo < 0 && Y > 0) { const k = Y / (Y - lo); r = Y + (r - Y) * k; g = Y + (g - Y) * k; b = Y + (b - Y) * k; }
    return displayLinear([r, g, b], exposure);
}
/** DISPLAY: linear sRGB light → 0…255 at an exposure (roll-off 1 − e^(−x), then the sRGB curve). */
export function displayLinear(rgb, exposure) {
    return rgb.map(v => Math.round(255 * encode(1 - Math.exp(-Math.max(0, v) * exposure))));
}
const decode = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
/**
 * The light a matte ground sends back (Lambert: albedo × light ÷ π), as linear
 * sRGB in cd m⁻². `albedoSrgb` is the renderer's own surface colour (an sRGB
 * pick, 0…1), so the ground's HUE is display; its lighting is the model's.
 */
export function groundRadiance(st, albedoSrgb) {
    const E = xyzToLinearSrgb(st.groundXyz);
    return E.map((v, i) => Math.max(0, v) * decode(albedoSrgb[i]) / Math.PI);
}
/** Mix two display colours (0…255) — display only. */
export const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
/** How many photographic stops brighter (+) or dimmer (−) one luminance is than another. */
export const stopsBetween = (a, b) => (a > 0 && b > 0 ? Math.log2(a / b) : null);

const GRID = (() => {
    const [a, b, s] = SKY.lambdaNm, lam = [], bar = [];
    for (let nm = a; nm <= b + 1e-9; nm += s) { lam.push(nm); bar.push(cmf(nm)); }
    return { lam, bar, dLam: s * 1e-9 };
})();
/** The wavelengths the sky is computed on (nm). */
export const WAVELENGTHS = Object.freeze(GRID.lam.slice());

/** Weigh a spectrum (per metre of wavelength, on WAVELENGTHS) with the observer: XYZ with Y in lumen-units. */
export function spectrumToXyz(spec) {
    let X = 0, Y = 0, Z = 0;
    for (let i = 0; i < spec.length; i++) { const c = GRID.bar[i], v = spec[i]; X += v * c[0]; Y += v * c[1]; Z += v * c[2]; }
    const k = SKY.lmPerW * GRID.dLam;
    return [X * k, Y * k, Z * k];
}

/** The star's light arriving at the top of the air, W m⁻² per metre of wavelength, on WAVELENGTHS. */
export function beamSpectrum(teffK, S) {
    const k = S * SKY.solarConstant * Math.PI / (SIGMA * teffK ** 4);
    return GRID.lam.map(nm => k * planck(nm * 1e-9, teffK));
}

// hemisphere quadrature for the once-scattered light that reaches the ground
const QUAD = (() => {
    const nMu = 6, nPhi = 8, pts = [];
    for (let i = 0; i < nMu; i++) {
        const mu = (i + 0.5) / nMu;
        for (let j = 0; j < nPhi; j++) pts.push({ mu, s: Math.sqrt(1 - mu * mu), cphi: Math.cos((j + 0.5) / nPhi * Math.PI), w: mu * (1 / nMu) * (2 * Math.PI / nPhi) });
    }
    return pts;
})();

/**
 * Everything about the sky that does not depend on where you look: the air's
 * depth, the direct beam, the light on the ground, and the even glow of light
 * scattered more than once.
 */
export function skyState({ teffK, S, pressureBar, gravity, mu, starAltDeg }) {
    const air = airColumn({ pressureBar, gravity, mu });
    const up = starAltDeg > 0, mu0 = up ? Math.max(Math.sin(starAltDeg * D2R), SKY.muFloor) : 0;
    const F = beamSpectrum(teffK, S), n = F.length;
    const tau = GRID.lam.map(nm => tauAt(air.tau550, nm));
    const direct = new Array(n).fill(0), ground = new Array(n).fill(0), glow = new Array(n).fill(0);
    let once = 0, again = 0;
    if (up) {
        const s0 = Math.sqrt(1 - mu0 * mu0);
        for (let i = 0; i < n; i++) {
            const t = tau[i], beam = Math.exp(-t / mu0);
            direct[i] = F[i] * beam;
            if (!(t > 0)) { ground[i] = F[i] * mu0; continue; }
            let ss = 0;
            for (const q of QUAD) ss += q.w * singleScatter(t, mu0, q.mu, mu0 * q.mu + s0 * q.s * q.cphi);
            ss *= F[i];                                             // once-scattered flux on level ground
            const total = F[i] * mu0 * eddingtonTransmission(t, mu0);
            const more = Math.max(0, total - direct[i] * mu0 - ss);
            glow[i] = more / Math.PI;                                // an even radiance carrying the rest
            ground[i] = direct[i] * mu0 + ss + more;
            once += ss * GRID.bar[i][1]; again += more * GRID.bar[i][1];
        }
    }
    const top = spectrumToXyz(F), dXyz = spectrumToXyz(direct), gXyz = spectrumToXyz(ground);
    return {
        air, tau550: air.tau550, airless: !(air.tau550 > 1e-6), night: !up, starAltDeg, mu0,
        thick: again > once * SKY.thickTau && again > 0, againShare: once + again > 0 ? again / (once + again) : 0,
        F, tau, direct, glow,
        topXyz: top, directXyz: dXyz, groundXyz: gXyz,
        topLux: top[1], directLux: dXyz[1] * mu0, groundLux: gXyz[1], diffuseLux: Math.max(0, gXyz[1] - dXyz[1] * mu0),
        /** the direct beam's share that survives the air, in visible light */
        beamKept: top[1] > 0 ? dXyz[1] / top[1] : 0,
    };
}

/** The sky's colour and brightness in one direction: XYZ with Y in cd m⁻². `dAzDeg` is measured from the star's azimuth. */
export function skyRadiance(st, altDeg, dAzDeg) {
    if (st.night || st.airless) return [0, 0, 0];
    const a = Math.max(altDeg, 0) * D2R, a0 = st.starAltDeg * D2R;
    const mu = Math.sin(a), cosT = Math.sin(a) * Math.sin(a0) + Math.cos(a) * Math.cos(a0) * Math.cos(dAzDeg * D2R);
    const spec = new Array(st.F.length);
    for (let i = 0; i < spec.length; i++) spec[i] = st.F[i] * singleScatter(st.tau[i], st.mu0, mu, cosT) + st.glow[i];
    return spectrumToXyz(spec);
}

let _earth = null;
/** Earth under an overhead Sun through this same model — the yardstick the page quotes against. */
export function earthReference() {
    if (!_earth) {
        const e = SKY.earth, air = { teffK: e.teffK, S: 1, pressureBar: e.pressureBar, gravity: e.gravity, mu: e.mu };
        const st = skyState({ ...air, starAltDeg: 90 });
        _earth = { groundLux: st.groundLux, topLux: st.topLux, zenithNit: skyRadiance(skyState({ ...air, starAltDeg: 60 }), 90, 0)[1], tau550: st.tau550 };
    }
    return _earth;
}

/** DISPLAY: the exposure that puts a given luminance at mid-bright on screen. */
export const exposureFor = luminance => luminance > 0 ? 1.1 / luminance : 1;

// ── 5. the horizon ──────────────────────────────────────────────────────
/** Step `dist` radians along bearing `brg` (clockwise from north) from (lat, lon). */
export function stepAlong(lat, lon, brg, dist) {
    const sl = Math.sin(lat), cl = Math.cos(lat), sd = Math.sin(dist), cd = Math.cos(dist);
    const lat2 = Math.asin(Math.max(-1, Math.min(1, sl * cd + cl * sd * Math.cos(brg))));
    const lon2 = lon + Math.atan2(Math.sin(brg) * sd * cl, cd - sl * Math.sin(lat2));
    return [lat2, ((lon2 + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI];
}

/** Elevation angle (rad) of a point at arc θ and radius r1, seen from radius r0. Exact on the sphere. */
export const elevationOf = (r0, r1, theta) => Math.atan2(r1 * Math.cos(theta) - r0, r1 * Math.sin(theta));

/**
 * The terrain's elevation angle around the compass.
 *   heightAt(lat, lon) → km above the reference sphere (the sea where there is one; may be negative)
 * Returns { azDeg[], elevDeg[], distKm[], dipDeg, reachKm, cellKm }: per azimuth
 * the highest thing in view (never below the smooth sphere's own horizon).
 */
export function horizonProfile({ heightAt, lat, lon, radiusKm, eyeM = 2, nAz = 72, reachDeg = 12, stepDeg = 0.5 }) {
    const h0 = heightAt(lat, lon), r0 = radiusKm + h0 + eyeM / 1000;
    const dip = -Math.acos(Math.min(1, (radiusKm + h0) / r0)) || 0;       // the horizon of level ground at the site's own height
    const azDeg = [], elevDeg = [], distKm = [];
    for (let k = 0; k < nAz; k++) {
        const brg = k / nAz * 2 * Math.PI;
        let best = dip, at = 0;
        for (let th = stepDeg; th <= reachDeg + 1e-9; th += stepDeg) {
            const [la, lo] = stepAlong(lat, lon, brg, th * D2R);
            const h = heightAt(la, lo);
            const e = elevationOf(r0, radiusKm + h, th * D2R);
            if (e > best) { best = e; at = th * D2R * radiusKm; }
        }
        azDeg.push(k / nAz * 360); elevDeg.push(best * R2D); distKm.push(at);
    }
    return { azDeg, elevDeg, distKm, dipDeg: dip * R2D, reachKm: reachDeg * D2R * radiusKm, cellKm: stepDeg * 2 * D2R * radiusKm, groundKm: h0 };
}

/** The horizon's elevation at any azimuth (degrees), interpolated round the compass. */
export function horizonAt(prof, azDeg) {
    const n = prof.azDeg.length, f = ((azDeg % 360) + 360) % 360 / 360 * n, i = Math.floor(f) % n, t = f - Math.floor(f);
    return prof.elevDeg[i] * (1 - t) + prof.elevDeg[(i + 1) % n] * t;
}

/** The star's whole path through one day at a place: `n` samples of { hour (0…1 of the day), altDeg, azDeg }. */
export function dayPath(lat, decl, n = 96) {
    const out = [];
    for (let i = 0; i <= n; i++) { const f = i / n; out.push({ day: f, ...starAltAz(lat, decl, (f - 0.5) * 2 * Math.PI) }); }
    return out;
}

/** Unit vector toward the star in the planet's own frame for a locked planet (the substellar point). */
export const SUBSTELLAR = Object.freeze(latLonToXYZ(0, 0));
