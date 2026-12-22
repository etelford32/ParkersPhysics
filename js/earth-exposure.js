/**
 * earth-exposure.js — EarthView's eye adaptation for views from inside the
 * atmosphere (EARTHVIEW_TERRAIN_ZOOM_PLAN.md item 4.5). PURE: no DOM, no
 * three.js, no clock; node-gated by tests/earth-exposure.mjs.
 *
 * THE PROBLEM. EarthView's exposure is one number (earth.html TONE_EXPOSURE
 * 1.15) tuned for a sunlit globe seen from orbit. From a camera 2 km up at
 * dusk the same number draws the ground nearly black — the eye at dusk has
 * opened up and the screen has not.
 *
 * THE RULE: THE EXPOSURE FOLLOWS THE LIGHT AT THE CAMERA, NEVER THE FRAME.
 * The Sun page's controller (js/sun-post.js) meters the frame mean and had to
 * learn, at length, that a brighter frame is not a brighter Sun — framing
 * moves the mean by 2.5–4.5 EV with nothing having changed. Here there is a
 * better input than the frame: the model already knows how much light falls
 * on the ground at the camera (earth-sky.js `sunTransmittance` — the same
 * slant-path beam and Earth's-shadow edge the sky and haze are drawn with —
 * plus the surface model's skylight and night floor). So the exposure is a
 * function of WHERE the camera is and WHERE the Sun is, and of nothing in the
 * picture: turning the camera, looking at the sky or at a dark valley, cannot
 * change it. That is the "never let framing change brightness" requirement
 * met by construction, and the browser gate checks it with a frame-mean meter
 * as the negative control.
 *
 * ADAPTATION IS PARTIAL AND ONE-SIDED. The eye does not adapt fully (a dusk
 * scene still looks like dusk), so the gain is (E_ref/E)^GAMMA, GAMMA 0.5, and
 * it only ever BRIGHTENS: at and above the reference light (the Sun 30° up)
 * the gain is exactly 1, so every daylight view — and every number the
 * daylight gates measured — is unchanged. It is capped at MAX_GAIN (×4, two
 * stops): night stays night. GAMMA, MAX_GAIN and the reference are DISPLAY
 * choices, disclosed in the LOD readout, not measurements of the eye.
 *
 * IT TAKES TIME. Getting darker the eye opens over TAU_OPEN_S, getting
 * brighter it closes over TAU_CLOSE_S (faster, as eyes do; both display
 * choices), in log gain on WALL time (`adaptGain` — exact exponential, so a
 * slow renderer and a fast one land in the same place).
 *
 * ORBIT IS UNTOUCHED. The gain is applied as gain^w with w the sky's own
 * inside weight (earth-sky.js `insideWeight`: 1 below 60 km, 0 above 100 km),
 * so from orbit the exposure is TONE_EXPOSURE exactly.
 */
import { sunTransmittance, skyIrradiance, insideWeight, EARTH_SKY } from './earth-sky.js';
import { SURFACE_LIGHT } from './earth-surface-light.js';

export const EXPOSURE = Object.freeze({
    gamma: 0.5,          // partial adaptation: half the log-ratio (display choice)
    maxGain: 4,          // two stops at most: night stays night (display choice)
    refMu: 0.5,          // reference light: the Sun 30° up at the camera
    tauOpenS: 3.0,       // darker scene → gain rises (eye opens; display choice)
    tauCloseS: 0.6,      // brighter scene → gain falls (eye closes; display choice)
});

const Y = [0.2126, 0.7152, 0.0722];
const lum = (c) => Y[0] * c[0] + Y[1] * c[1] + Y[2] * c[2];
const len = (v) => Math.hypot(v[0], v[1], v[2]);

/**
 * The light the camera's surroundings receive at point p (km, Earth-centred)
 * from a Sun in unit direction L, relative to the zenith beam at sea level
 * (the surface model's unit): direct beam × the Sun's height above the
 * APPARENT horizon (its cosine rescaled so the dip of the horizon is 0 and the
 * zenith 1 — on the ground that is exactly cos(zenith), the light on level
 * ground; aloft it keeps the beam a camera above the sunset still sees) +
 * skylight + the night floor. Luminance.
 */
export function groundIlluminance(p, L) {
    const r = len(p);
    const mu = (p[0] * L[0] + p[1] * L[1] + p[2] * L[2]) / r;
    const muH = -Math.sqrt(Math.max(1 - (EARTH_SKY.R / r) ** 2, 0));
    const h = Math.min(1, Math.max(0, (mu - muH) / (1 - muH)));
    const beam = h > 0 ? h * lum(sunTransmittance(p, L)) : 0;
    return beam + lum(skyIrradiance(mu)) + SURFACE_LIGHT.nightFloor;
}

let _ref = null;
/** The reference light: sea level, the Sun at refMu. */
export function referenceIlluminance() {
    if (_ref == null) {
        const mu = EXPOSURE.refMu;
        _ref = groundIlluminance([0, 0, EARTH_SKY.R], [Math.sqrt(1 - mu * mu), 0, mu]);
    }
    return _ref;
}

/** The fully adapted gain for light E (≥ 1, ≤ maxGain). */
export function targetGain(E) {
    const g = Math.pow(referenceIlluminance() / Math.max(E, 1e-9), EXPOSURE.gamma);
    return Math.min(EXPOSURE.maxGain, Math.max(1, g));
}

/** Target gain at the camera (p km, L unit). No view direction on purpose. */
export function cameraTarget(p, L) {
    const hKm = len(p) - EARTH_SKY.R;
    const E = groundIlluminance(p, L);
    return { E, hKm, gain: targetGain(E), weight: insideWeight(hKm) };
}

/** One adaptation step: log gain relaxes toward the target over dtS (wall s). */
export function adaptGain(current, target, dtS) {
    if (!(dtS > 0)) return current;
    const tau = target > current ? EXPOSURE.tauOpenS : EXPOSURE.tauCloseS;
    const k = Math.exp(-dtS / tau);
    return Math.exp(Math.log(target) + (Math.log(current) - Math.log(target)) * k);
}

/** The exposure the page applies: base × gain^weight (exactly base from orbit). */
export function appliedExposure(base, gain, weight) {
    return weight > 0 ? base * Math.pow(gain, weight) : base;
}
