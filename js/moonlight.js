/**
 * moonlight.js — the real Moon's light on the night side. PURE (no DOM, no three).
 *
 * WHERE the Moon stands is js/geomag/geospace.js `moonGei` (the site's one lunar
 * position, Meeus ch. 47); HOW BRIGHT it is follows from its phase through
 * js/skyview/sky-engine.js `moonMagnitude` (Allen's phase law, with distance).
 * Nothing about either is retyped here.
 *
 * THE LEVEL IS A DISPLAY CHOICE, and this is the whole of it. Full moonlight is
 * 400 000 times weaker than the Sun, so a camera that shows it has opened up,
 * as it has for the city lights. `full` puts a white cloud under a full, overhead
 * Moon at a twentieth to a tenth of a bright city, which is about what the VIIRS
 * night camera records of the two (from memory). The step down with phase is the
 * real one to the power `adapt`: 0.5 is half the change in stops, the same partial
 * adaptation js/earth-exposure.js uses. A quarter Moon gives about a third of a
 * full one, a thin crescent a few hundredths, a new Moon nothing.
 */
import { moonGei, sunGeiWithDistance, AU_KM } from './geomag/geospace.js';
import { moonMagnitude } from './skyview/sky-engine.js';

export const MOONLIGHT = Object.freeze({
    full: 0.15,                                      // light on a surface facing a full Moon, × its albedo (zenith Sun = 1)
    adapt: 0.5,
    tint: Object.freeze([0.80, 0.92, 1.10]),         // silver: the eye's night blue, not the Moon's own (slightly warm) colour
    verified: false,
});

/** Phase angle (deg): the Sun–Moon–Earth angle, 0 at full, 180 at new. */
export function phaseAngleDeg(moonU, moonKm, sunU, sunKm) {
    const c = moonU[0] * sunU[0] + moonU[1] * sunU[1] + moonU[2] * sunU[2];
    const s = Math.hypot(moonU[1] * sunU[2] - moonU[2] * sunU[1], moonU[2] * sunU[0] - moonU[0] * sunU[2], moonU[0] * sunU[1] - moonU[1] * sunU[0]);
    return Math.atan2(sunKm * s, moonKm - sunKm * c) * 180 / Math.PI;
}

/** Moonlight relative to a full Moon at its mean distance. */
export function relativeLight(alphaDeg, distKm) {
    if (alphaDeg >= 179) return 0;
    return Math.pow(10, -0.4 * (moonMagnitude(alphaDeg, distKm) - moonMagnitude(0, 384400)));
}

/**
 * The Moon at a moment: `u` its direction (equatorial frame of date, x toward the
 * equinox, z north), `alphaDeg`, `lit` the lit fraction of its disc, `light`
 * relative to full, and `level`, what the shaders multiply an albedo by.
 */
export function moonAt(date) {
    const m = moonGei(date), s = sunGeiWithDistance(date);
    const alphaDeg = phaseAngleDeg(m.u, m.distKm, s.u, s.distAU * AU_KM);
    const light = relativeLight(alphaDeg, m.distKm);
    return {
        u: m.u, distKm: m.distKm, alphaDeg, lit: (1 + Math.cos(alphaDeg * Math.PI / 180)) / 2, light,
        level: MOONLIGHT.full * Math.pow(light, MOONLIGHT.adapt),
    };
}

const f = (x) => Number(x).toFixed(6);
/** Shared by the ground and the clouds. u_moon = world direction to the Moon, and `level`. NO BACKTICKS. */
export const MOON_GLSL = /* glsl */`
uniform highp vec4 u_moon;
const vec3 MOON_TINT = vec3(${MOONLIGHT.tint.map(f).join(', ')});
// Moonlight takes over as the lamps do: after civil twilight, never by day.
vec3 moonOn(float cosTilt, float dark) { return MOON_TINT * (u_moon.w * max(cosTilt, 0.0) * dark); }
`;
