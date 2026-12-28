/**
 * chicxulub/glow.js — what GLOWS after the impact, and how brightly. PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * The stage draws three hot things: the fireball and the plume it vents, the
 * molten lining of the open cavity, and the sky itself while thrown-out rock
 * falls back through the upper air. This module gives each a TEMPERATURE or a
 * FLUX; the colour then follows from Planck's law, never from a colour pick.
 *
 * 1. COLOUR OF A HOT BODY — exact. Planck × the CIE 1931 observer → linear
 *    sRGB (exoplanet/sky.js's `planck`, `cmf`, `xyzToLinearSrgb`: the site's
 *    ONE copy, imported). Out-of-gamut reds are pulled toward grey at constant
 *    luminance. The gate holds 6500 K and 2856 K to their known chromaticities.
 *
 * 2. THE FIREBALL'S TEMPERATURE — a SKETCH on two anchors (`GLOW.verified`
 *    false). It starts as shock-heated vapour (T0, recalled order of magnitude:
 *    the real first second is hotter still), relaxes to the scaling law's own
 *    transparency temperature T* (impact-model.js SCALING.fireballTempK) as it
 *    grows to its full radius, and then cools as it fades with radiated power
 *    ∝ T⁴ following the stage's fade. `fireballDurationS` is Collins et al.'s
 *    own law for how long a fireball radiates at T*: η·E / (2π R_f² σ T*⁴).
 *    For an impact this size it is far outside the law's calibration (the
 *    fireball is taller than the atmosphere) and is printed as such.
 *
 * 3. THE SKY ON FIRE — re-entering ejecta. Rock thrown out on ballistic paths
 *    comes back into the top of the atmosphere at the SPEED IT LEFT WITH and
 *    gives up that kinetic energy as heat ~70 km up (Melosh et al. 1990).
 *    What is derived here: the speed and the arrival time at each distance are
 *    the exact Kepler flight (impact-model.js `ballisticFlight`), and the pulse
 *    at one place lasts from the flattest launch's arrival to the steepest's
 *    (launch elevations `elevLoDeg`–`elevHiDeg`, assumed). What is assumed:
 *    the mass per area is the global layer's (3 mm at 50 % porosity — the
 *    evidence table's row and impact-model.js `reentryHeating`'s own default),
 *    spread EVENLY, all of it fine enough to stop high up. So the flux is the
 *    energy arriving at the TOP of the atmosphere — an UPPER bound on what the
 *    ground received (half is radiated upward; early spherules shade later
 *    ones: Goldin & Melosh 2009). Its time-mean equals `reentryHeating`'s own
 *    number when given the same speed and duration (gated as an identity).
 *    Close to the crater the fall is slow (≈1 km/s at 100 km) and the pulse is
 *    weak; the blanket there is coarse rubble that lands rather than glows.
 *
 * 4. THE CAVITY'S LINING — a SKETCH: the stage's melt glow (scene-model.js
 *    `meltGlow`, 0–1) read as a temperature between the Draper point, where
 *    rock stops glowing visibly, and a superheated melt.
 */

import { planck, cmf, xyzToLinearSrgb } from '../exoplanet/sky.js';
import { ballisticFlight, reentryHeating, fireballRadius, SCALING, SIGMA_SB, R_EARTH } from './impact-model.js';
import { SKETCH } from './scene-model.js';

export const GLOW = Object.freeze({
    verified: false,
    fireballT0K: 12000,        // shock-heated vapour as the fireball first shows (recalled order of magnitude)
    smokeK: 1100,              // the fireball's last visible glow
    draperK: 800,              // below this rock gives no visible glow
    meltHotK: 3400,            // superheated melt and vapour lining the cavity at contact
    spheruleK: 1600,           // re-entering spherules at peak heating (Goldin & Melosh 2009, recalled)
    layerMm: 3, porosity: 0.5, layerDensity: 2500,   // the global layer (reentryHeating's defaults)
    elevLoDeg: 30, elevHiDeg: 60,                    // launch elevations that reach one place (assumed)
    shellKm: 70,               // where the spherules stop and glow (recalled)
});

// ── 1. colour ───────────────────────────────────────────────────────────────
/** Linear sRGB of a blackbody at T (K), scaled so its largest channel is 1, with its relative luminance Y. */
export function blackbodyRgb(T) {
    let X = 0, Y = 0, Z = 0;
    for (let nm = 380; nm <= 780; nm += 5) {
        const B = planck(nm * 1e-9, T), c = cmf(nm);
        X += B * c[0]; Y += B * c[1]; Z += B * c[2];
    }
    let [r, g, b] = xyzToLinearSrgb([X, Y, Z]);
    const lo = Math.min(r, g, b);
    if (lo < 0 && Y > 0) { const k = Y / (Y - lo); r = Y + (r - Y) * k; g = Y + (g - Y) * k; b = Y + (b - Y) * k; }
    const m = Math.max(r, g, b, 1e-300);
    return { rgb: [Math.max(0, r / m), Math.max(0, g / m), Math.max(0, b / m)], xyz: [X, Y, Z], Y };
}
export const LUT_RANGE_K = Object.freeze([600, 12600]);
/** n blackbody colours evenly spaced in temperature over LUT_RANGE_K (RGBA floats; A = 1) — the stage's colour ramp. */
export function blackbodyLut(n = 128) {
    const out = new Float32Array(n * 4), [a, b] = LUT_RANGE_K;
    for (let i = 0; i < n; i++) { const c = blackbodyRgb(a + (b - a) * i / (n - 1)).rgb; out.set([c[0], c[1], c[2], 1], 4 * i); }
    return out;
}
/** Radiated power relative to a body at Tref (Stefan–Boltzmann). */
export const radiance4 = (T, Tref) => (T / Tref) ** 4;

// ── 2. the fireball ─────────────────────────────────────────────────────────
/** Collins et al.'s duration of irradiation at T*: η·E / (2π R_f² σ T*⁴), seconds. */
export function fireballDurationS(energyJ) {
    const Rf = fireballRadius(energyJ);
    return SCALING.luminousEfficiency * energyJ / (2 * Math.PI * Rf * Rf * SIGMA_SB * SCALING.fireballTempK ** 4);
}
/** The fireball's temperature at t s after contact (K): T0 → T* as it grows, then cooling with the fade (power ∝ T⁴). */
export function fireballTemperatureK(t) {
    if (!(t > 0)) return GLOW.fireballT0K;
    const Ts = SCALING.fireballTempK;
    const grow = Ts + (GLOW.fireballT0K - Ts) * Math.exp(-t / SKETCH.fireballRiseS);
    const fade = Math.exp(-t / SKETCH.fireballFadeS) ** 0.25;
    return Math.max(GLOW.smokeK, grow * fade);
}

/**
 * THE CAMERA'S IRIS (display, `verified: false`). A fireball out-shines the daylit ground thousands of times over; drawn at
 * daylight exposure it is a white blob that hides the one thing the reader came to see. So the stage closes down while the
 * fireball fills the picture and opens again as it fades, as any camera or eye would: gain = 1 / (1 + stops-worth of glare).
 * `cover` is how much of the view the fireball takes (0–1, the stage's own geometry); its fade and temperature are the kernel's.
 */
export const IRIS = Object.freeze({ verified: false, close: 3.4, coverAt: 0.35 });
export function irisGain(opacity, temperatureK, cover) {
    // how bright it still is: its fade × T⁴ against the 3000 K at which it turns transparent
    const bright = Math.max(0, Math.min(1, opacity)) * Math.min(1, radiance4(temperatureK, SCALING.fireballTempK));
    const glare = bright * bright * (3 - 2 * bright) * Math.min(1, Math.max(0, cover) / IRIS.coverAt);
    return 1 / (1 + IRIS.close * glare);
}

// ── 3. re-entering ejecta ───────────────────────────────────────────────────
export const LAYER_KG_M2 = GLOW.layerMm / 1000 * GLOW.layerDensity * (1 - GLOW.porosity);
const _pulse = new Map();
/**
 * The re-entry pulse at great-circle distance rKm: when it starts, peaks and
 * ends (s after impact), the speed the rock comes back at, the energy per
 * square metre and the peak flux at the top of the atmosphere. null inside
 * 50 km (the crater) and where no ballistic path reaches.
 */
export function reentryPulse(rKm) {
    const key = Math.round(rKm * 10);
    if (_pulse.has(key)) return _pulse.get(key);
    let out = null;
    if (rKm >= 50) {
        // every launch elevation in the assumed range that can reach this distance (steep and flat paths stop short of the far side)
        const mid = ballisticFlight(rKm * 1000); let startS = Infinity, endS = 0, n = 0;
        for (let el = GLOW.elevLoDeg; el <= GLOW.elevHiDeg + 1e-9; el += 5) {
            const f = ballisticFlight(rKm * 1000, { elevDeg: el });
            if (f) { n++; startS = Math.min(startS, f.timeS); endS = Math.max(endS, f.timeS); }
        }
        if (mid && n >= 2 && endS > startS) {
            const jM2 = 0.5 * LAYER_KG_M2 * mid.speed * mid.speed;
            // a raised-cosine pulse over [start, end]: its peak is twice its mean
            out = { startS, peakS: (startS + endS) / 2, endS, durationS: endS - startS, speedKms: mid.speed / 1000, jM2, meanWm2: jM2 / (endS - startS), peakWm2: 2 * jM2 / (endS - startS), paths: n };
        }
    }
    _pulse.set(key, out);
    return out;
}
/** Flux at the top of the atmosphere (W/m²) at distance rKm, t s after impact. */
export function reentryFluxAt(rKm, t) {
    const p = reentryPulse(rKm);
    if (!p || t <= p.startS || t >= p.endS) return 0;
    return p.meanWm2 * (1 - Math.cos(2 * Math.PI * (t - p.startS) / p.durationS));
}
export const HALF_KM = Math.PI * R_EARTH / 1000;
/** The flux along the ground from the crater to the antipode at time t: n values (W/m²), evenly spaced in distance. */
export function reentryProfile(t, n = 256, out = new Float32Array(n)) {
    for (let i = 0; i < n; i++) out[i] = reentryFluxAt((i + 0.5) / n * HALF_KM, t);
    return out;
}
/** The pulse's largest flux anywhere at time t, and where (km). */
export function reentryPeakAt(t, n = 256) {
    const f = reentryProfile(t, n); let k = 0;
    for (let i = 1; i < n; i++) if (f[i] > f[k]) k = i;
    return { wm2: f[k], rKm: (k + 0.5) / n * HALF_KM, solar: f[k] / 1361 };
}
/** When the last of the pulse has ended everywhere it reaches (s). */
export function reentryEndS() {
    let end = 0;
    for (let km = 100; km < HALF_KM; km += 100) { const p = reentryPulse(km); if (p) end = Math.max(end, p.endS); }
    return end;
}
/** DISPLAY: how bright the glowing sky is drawn for a flux (0–1): 1 − e^(−F/F_show). Not physics. */
export const REENTRY_SHOW = Object.freeze({ wm2: 60000 });
export const reentryShow = (wm2) => 1 - Math.exp(-wm2 / REENTRY_SHOW.wm2);
/** The same flux as a brightness temperature: the blackbody that would radiate it (K). */
export const brightnessTemperatureK = (wm2) => (wm2 > 0 ? (wm2 / SIGMA_SB) ** 0.25 : 0);

// ── 4. the cavity ───────────────────────────────────────────────────────────
/** The lining's temperature for a melt glow g (0–1), K. */
export const meltTemperatureK = (g) => GLOW.draperK + (GLOW.meltHotK - GLOW.draperK) * Math.max(0, Math.min(1, g));

export { reentryHeating };
