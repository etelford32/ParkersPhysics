/**
 * night-lights.js — city lights from NASA's Black Marble. PURE (no DOM, no three).
 *
 * The night map is a 2016 PICTURE (GIBS `VIIRS_Black_Marble`, a yearly composite
 * from the Suomi-NPP satellite), and every surface that names it says so. Two copies of
 * it are drawn: the whole planet at ~10 km (assets/earth/lights-bm.webp, baked by
 * scripts/build-earthview-maps.py) and, close in, a window of the same layer at
 * 500 m, cut with js/earth-detail-inset.js like the daily imagery.
 *
 * Black Marble paints lamps in warm white over a moonlit ground in blue. That
 * ground is not light coming off the Earth tonight (js/moonlight.js draws the
 * real Moon's), so `lampLight` takes it out by its blue: on ground with no lamp
 * red is 0.56 of blue, on a lamp red is at least blue. The baker's `lamp_light`
 * is the same function in Python; tests/night-lights.mjs holds the two together
 * on real pixels.
 *
 * Both textures hold ONE channel, the square root of lamp light: a byte then has
 * enough steps in the dim outskirts, and the shader squares it back.
 */

export const NIGHT_LIGHTS = Object.freeze({
    year: 2016,
    groundBlue: 0.56,       // red ÷ blue of the moonlit ground, measured on the layer (0.50–0.58)
    groundFloor: 3,         // display counts left over the darkest sea
    // The window: below this footprint the 10 km map runs out.
    activateSpanDeg: 26,
    maxTilesAcross: 4,
});

/** GIBS layer descriptor for EarthDetailInset. 500 m is matrix level 7. */
export const NIGHT_LAYER = Object.freeze({
    id: 'VIIRS_Black_Marble', matrixSet: '500m', maxLevel: 7, ext: 'png', time: '2016-01-01',
});

const N = NIGHT_LIGHTS;
const TOP = 255 * (1 - N.groundBlue) - N.groundFloor;

/** Lamp light 0‥1 (linear) of one display pixel (bytes). */
export function lampLight(r, g, b) {
    const c = Math.min(1, Math.max(0, (r - N.groundBlue * b - N.groundFloor) / TOP));
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** The stored byte (√ coding), and back. */
export const lampByte = (light) => Math.round(Math.sqrt(light) * 255);
export const lampFromByte = (byte) => (byte / 255) ** 2;

/** An RGBA picture of the layer → the one-channel lamp texture's bytes. */
export function lampPlane(rgba) {
    const out = new Uint8Array(rgba.length >> 2);
    for (let i = 0, k = 0; i < rgba.length; i += 4, k++) {
        const r = rgba[i], b = rgba[i + 2];
        if (r - N.groundBlue * b > N.groundFloor) out[k] = lampByte(lampLight(r, rgba[i + 1], b));
    }
    return out;
}
