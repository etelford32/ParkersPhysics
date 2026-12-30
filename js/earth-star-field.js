/**
 * earth-star-field.js — the real sky behind EarthView's planet: SkyView's own star
 * list (data/skyview/sky-catalog.json, 5,044 Hipparcos stars to magnitude 6),
 * at their measured places, brightness and colour. PURE
 * (tests/earth-stars.mjs); js/earth-stars.js only draws it.
 *
 * Until 2026-12-28 these were 5,000 random square dots of one size.
 *
 * FRAME: EarthView's world axes are the equator of the date: +X the vernal
 * equinox, +Y the north pole, −Z right ascension 6 h (earth.html
 * sunDirectionEquatorial). The catalogue is J2000; the 0.37° the equinox has
 * moved since is not applied (less than the Moon's width, and no page reads a
 * star's position from here).
 *
 * WHAT IS DISPLAY: how brightness is compressed (`STAR`), the dot's size, and
 * that stars show at all beside a sunlit Earth (a camera exposed for the
 * planet records none).
 *
 * If the list does not arrive the sky is empty: no star is ever invented.
 */
export const STAR = Object.freeze({
    level: 0.85,         // linear light of a magnitude-1 star (1 = a white cloud in full sun)
    slope: 0.55,         // of the magnitude scale kept: 1 would make a 6th-magnitude star 100× fainter than a 1st
    floor: 0.07,
    sizePx: [1.5, 4.2],  // CSS pixels across, faint to Sirius
});

const D = Math.PI / 180;

/** Unit vector (EarthView world axes) of a place on the sky, degrees. PURE. */
export function starDirection(raDeg, decDeg) {
    const c = Math.cos(decDeg * D);
    return [c * Math.cos(raDeg * D), Math.sin(decDeg * D), -c * Math.sin(raDeg * D)];
}

/** Colour temperature (K) from a star's B − V (Ballesteros 2012). PURE. */
export function starTemperature(bv) {
    const b = Math.min(2, Math.max(-0.4, Number.isFinite(bv) ? bv : 0.6));
    return 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
}

/** Linear RGB of a blackbody at T with its brightest channel 1 (Planck at three wavelengths, white at the Sun's 5772 K). PURE. */
export function starColour(T) {
    const at = (nm, t) => 1 / (Math.exp(14387769 / (nm * t)) - 1);
    const c = [612, 549, 465].map((nm) => at(nm, T) / at(nm, 5772)), m = Math.max(...c);
    return c.map((x) => x / m);
}

/** Drawn light and size of a star of this magnitude. PURE. */
export function starLook(mag) {
    const light = Math.max(STAR.floor, STAR.level * 10 ** (-0.4 * STAR.slope * (mag - 1)));
    const t = Math.min(1, Math.max(0, (6 - mag) / 7.44));
    return { light, sizePx: STAR.sizePx[0] + (STAR.sizePx[1] - STAR.sizePx[0]) * t * t };
}

/** The catalogue's `stars` columns → draw-ready arrays. PURE. */
export function starField(stars) {
    const n = stars.mag.length, position = new Float32Array(n * 3), colour = new Float32Array(n * 3), size = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        position.set(starDirection(stars.ra[i], stars.dec[i]), i * 3);
        const look = starLook(stars.mag[i]), c = starColour(starTemperature(stars.bv?.[i]));
        for (let k = 0; k < 3; k++) colour[i * 3 + k] = c[k] * look.light;
        size[i] = look.sizePx;
    }
    return { n, position, colour, size };
}
