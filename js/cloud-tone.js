/**
 * cloud-tone.js — how THICK a cloud is, and how bright and how solid that
 * makes it. PURE (no DOM, no three.js).
 *
 * Until 2026-12-28 the cloud mosaic said "is there cloud" and both renderers
 * read that number as thickness, so a cold thin veil and a storm core were the
 * same solid white (46–59 % of bright cloud near white on the page, 8 % in the
 * photograph). The mosaic's red channel is now one physical number: the light a
 * cloud sends back beyond what the clear ground would, 0–1 (its REFLECTANCE).
 *
 *   by day    measured: the visible picture less clear ground (js/vis-cloud.js)
 *   at night  estimated from how much colder than the ground the top is, by the
 *             curve below. Cold is not thick: that curve is an average.
 *
 * THE CURVE was measured: median reflectance against coldness on GOES-East and
 * GOES-West, 2026-12-26 19:00 UTC, sunlit pixels (tests/cloud-tone.mjs carries
 * the medians). The two satellites agree to 0.05 at most depths. One hour of
 * one day, so `verified: false`.
 *
 * FROM REFLECTANCE TO PICTURE. A sheet that sends back e of the light lets
 * about 1 − e through, and light that shows the ground has crossed it twice:
 * the ground is left with (1 − e)². So the sheet's opacity is 1 − (1 − e)² and
 * its own brightness per unit of opacity is e ÷ that = 1 / (2 − e): thin cloud
 * is dim AND see-through, a storm core bright and solid, from one number.
 *
 * `white` is a display choice: the level a perfect white cloud under an
 * overhead Sun has before the page's tone curve.
 */
export const CLOUD_TONE = Object.freeze({
    power: 0.42,                 // stored code = reflectance^power: a quarter of full scale is where cloud begins
    veil: 0.06,                  // least reflectance of a cloud infrared is sure of and the picture barely shows
    white: 0.88,
    sea:  Object.freeze({ clearK: 2, sheet: 0.24, sheetK: 5,  perK: 0.0058 }),
    land: Object.freeze({ clearK: 5, sheet: 0.18, sheetK: 12, perK: 0.0058 }),
    verified: false,
});
const clamp01 = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);

/** Reflectance (0–1) → the mosaic's stored value (0–1), and back. */
export const toneCode = (e) => (e > 0 ? Math.min(1, e) ** CLOUD_TONE.power : 0);
export const toneReflectance = (code) => (code > 0 ? code ** (1 / CLOUD_TONE.power) : 0);

/**
 * Typical reflectance of a cloud whose top is `coldK` colder than clear ground
 * (or sea) would read. A sheet soon reaches 0.2–0.3; only the height of a storm
 * takes it further.
 */
export function typicalReflectance(coldK, sea = false) {
    const p = sea ? CLOUD_TONE.sea : CLOUD_TONE.land, d = coldK - p.clearK;
    if (!(d > 0)) return 0;
    const x = d / p.sheetK;
    return clamp01(p.sheet * (1 - Math.exp(sea ? -x * x : -x)) + p.perK * d);
}

/** How much of the ground a cloud of reflectance e hides. */
export const toneAlpha = (e) => 1 - (1 - clamp01(e)) ** 2;
/** Its brightness per unit of opacity, 1/2 (a wisp) to 1 (a storm core). */
export const toneGain = (e) => 1 / (2 - clamp01(e));

const f = (x) => { const s = String(Number(x.toPrecision(8))); return /[.e]/.test(s) ? s : `${s}.0`; };
/** GLSL twins. NO BACKTICKS. */
export const CLOUD_TONE_GLSL = /* glsl */`
float ctReflectance(float code) { return pow(clamp(code, 0.0, 1.0), ${f(1 / CLOUD_TONE.power)}); }
float ctAlpha(float e) { return 1.0 - (1.0 - e) * (1.0 - e); }
float ctGain(float e) { return ${f(CLOUD_TONE.white)} / (2.0 - e); }
// A model deck knows its cover, not its thickness: read the cover as opacity.
float ctFromAlpha(float a) { return 1.0 - sqrt(max(1.0 - clamp(a, 0.0, 1.0), 0.0)); }
`;
