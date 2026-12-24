/**
 * stage/sun-fusion.js — how TODAY'S OBSERVED SUN is laid onto the Stage's
 * modelled one (space-weather.html → the Stage's Sun). PURE: no DOM, no
 * three.js, no fetch — `node tests/stage-sun-fusion.mjs`.
 * ═══════════════════════════════════════════════════════════════════════════
 * The Stage draws the site's live Sun (js/hero-sun.js: NOAA regions, loops,
 * HEK prominences, the analytic corona). This module is the join that puts
 * the latest SDO frame on the hemisphere Earth actually sees:
 *
 *   FRAME      the flux-rope frame the Stage and hero-sun-model share:
 *              +x Sun→Earth, +y WEST (the direction of rotation), +z solar
 *              north. Seen from Earth with north up, +y is on the RIGHT —
 *              west, as on every north-up solar image.
 *
 *              The renderer this replaced sampled the photo at u = 0.5 − y:
 *              MIRRORED east–west against the Stage's own active-region
 *              markers and CME directions (which were right). It also assumed
 *              the disc fills 0.97 of every frame; HMI's fills 0.93 and AIA's
 *              0.78 (sun-observed.js DISK_FRACTION), so the AIA corona was
 *              drawn 20 % too small with the off-limb sky wrapped onto the
 *              sphere. Geometry is now MEASURED per frame (measureDisk) and
 *              the test pins west = right.
 *
 *   OBSERVER   Earth sits at heliographic latitude B0 (±7.25° over the year),
 *              so the disc centre of a north-up frame is (B0, 0), not the
 *              equator. `observerBasis` is that view; a region the model
 *              places at its true heliographic (lat, lon) then lands on its
 *              own sunspot in the image.
 *
 *   TIME       a frame is a snapshot. Under the τ scrubber the surface it
 *              shows is CARRIED by rotation — each latitude at its own
 *              synodic rate, the SAME law that carries the NOAA regions
 *              (hero-sun-model `stonyhurstDriftDegPerDay`), so image spots
 *              and modelled regions stay locked — and its weight fades with
 *              age (`ageWeight`): spots evolve, and a week-old picture is not
 *              an observation of that day.
 *
 *   LEVEL      a browse JPEG's level and colour table are display choices,
 *              not radiometry (the sun.html fusion lesson). The white-light
 *              frame contributes STRUCTURE only: `obsRel` = its luminance
 *              over its OWN fitted limb law (sun-observed.js calibrateDisk),
 *              drawn on the model's photosphere. An uncalibrated frame is
 *              not fused at all.
 *
 * What is display, said once: below the frame's resolution a share
 * (`DETAIL`) of the model's granulation is kept on the observed hemisphere
 * (synthesised, and the Stage's chip says so); the unobserved hemisphere's
 * texture is damped by `FAR_TEXTURE` beside a frame so the two halves do not
 * differ in grain; the EUV and magnetic looks draw the frame AS PUBLISHED.
 */

import { diffRotFactor, resolveDiskGeometry, calibrateDisk, limbLaw, DISK_FRACTION, CHANNELS } from '../sun-observed.js';
import { stonyhurstDriftDegPerDay, SIDEREAL_EQ_DEG_PER_DAY, EARTH_ORBIT_DEG_PER_DAY } from '../hero-sun-model.js';
import { CAPTION_V, CAPTION_FEATHER } from '../sun-offlimb.js';

const DEG = Math.PI / 180;

/** The three looks of the Stage's Sun, and the proxy channel each draws. */
export const LOOKS = Object.freeze({
    visible: { channel: 'white', label: 'Visible', title: 'White light — SDO/HMI continuum fused onto the model photosphere' },
    euv:     { channel: '171',   label: 'EUV 171 Å', title: 'Extreme ultraviolet — SDO/AIA 171 Å, the ~1 MK corona, as published' },
    mag:     { channel: 'mag',   label: 'Magnetic', title: 'SDO/HMI line-of-sight magnetogram — field toward (warm) / away (blue)' },
});

/** Full weight to `fullDays` from the frame's time, none past `zeroDays`. */
export const AGE = Object.freeze({ fullDays: 2, zeroDays: 6 });
/** Earth-view μ over which a white-light frame is trusted (below: foreshortened mush). */
export const LIMB_TRUST = Object.freeze({ lo: 0.10, hi: 0.28 });
/** obsRel ceiling: a white-light flare kernel or a JPEG ring must not blow out. */
export const REL_MAX = 1.6;
/** Share of the model's granulation contrast kept under an observed frame (display). */
export const DETAIL = 0.30;
/** Model texture contrast on the UNOBSERVED half while a frame is drawn (display). */
export const FAR_TEXTURE = 0.5;
/** Magnetogram display: |signed level| below `floor` is quiet Sun, `full` saturates. */
export const MAG = Object.freeze({ floor: 0.05, full: 0.60 });
/** How far off the Sun–Earth line the plane-of-sky EUV ring is drawn (cosines). */
export const OFF_AXIS = Object.freeze({ fullDeg: 12, zeroDeg: 55 });

// The two coefficients of the site's ONE differential-rotation law, read back
// from diffRotFactor (1 − a·s² − b·s⁴) rather than typed a second time.
const F45 = diffRotFactor(45 * DEG), F90 = diffRotFactor(90 * DEG);
/** s² coefficient of the rotation law. */
export const ROT_A = 4 * (1 - F45) - (1 - F90);
/** s⁴ coefficient of the rotation law. */
export const ROT_B = (1 - F90) - ROT_A;

const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

/**
 * Earth's view of the Sun in the Stage frame: `o` the direction to the
 * observer, `w` sky-west (image right), `n` sky-north (image up).
 */
export function observerBasis(b0Deg = 0) {
    const b = (Number.isFinite(b0Deg) ? b0Deg : 0) * DEG;
    return { o: [Math.cos(b), 0, Math.sin(b)], w: [0, 1, 0], n: [-Math.sin(b), 0, Math.cos(b)] };
}

/**
 * Where the surface point now at unit `p` was `dtDays` earlier (dt = τ − the
 * frame's time): turned back about +z by its own latitude's synodic drift.
 */
export function deRotate(p, dtDays, out = [0, 0, 0]) {
    const s2 = p[2] * p[2];
    const rate = SIDEREAL_EQ_DEG_PER_DAY * (1 - ROT_A * s2 - ROT_B * s2 * s2) - EARTH_ORBIT_DEG_PER_DAY;
    const a = -rate * dtDays * DEG;
    const c = Math.cos(a), s = Math.sin(a);
    const x = c * p[0] - s * p[1], y = s * p[0] + c * p[1];
    out[0] = x; out[1] = y; out[2] = p[2];
    return out;
}

/**
 * Texture coordinates of a surface point AT THE FRAME'S TIME (already
 * de-rotated). `geom` is `geomUniform`'s [cx, cyUp, r]. `mu` is the cosine of
 * the angle to the observer: > 0 means Earth saw it.
 */
export function diskUV(pObs, basis, geom) {
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return {
        u: geom[0] + dot(pObs, basis.w) * geom[2],
        v: geom[1] + dot(pObs, basis.n) * geom[2],
        mu: dot(pObs, basis.o),
    };
}

/** measureDisk / resolveDiskGeometry fractions (y DOWN) → [cx, cy UP, r] for a flipY texture. */
export function geomUniform(geom) {
    return [geom.cx, 1 - geom.cy, geom.r];
}

/** 1 within AGE.fullDays of the frame, 0 past AGE.zeroDays (either side of it). */
export function ageWeight(dtDays) {
    if (!Number.isFinite(dtDays)) return 0;
    return 1 - smooth(AGE.fullDays, AGE.zeroDays, Math.abs(dtDays));
}

/** White-light trust toward the Earth-view limb. */
export function limbTrust(mu) {
    return smooth(LIMB_TRUST.lo, LIMB_TRUST.hi, mu);
}

/**
 * The white-light frame's dimensionless structure: its LINEAR luminance over
 * its own fitted envelope. 1 on quiet Sun at any μ; a spot is < 1.
 */
export function obsRel(L, mu, cal) {
    const rel = L / (cal.I0 * limbLaw(mu, cal.u1, cal.u2));
    return Math.max(0, Math.min(REL_MAX, rel));
}

/** Magnetogram byte level (0..1, zero field at mid-grey) → signed −1..1. */
export function magSigned(v) {
    return (v - 0.5) * 2;
}

/** Display strength of a signed magnetogram level: 0 quiet, 1 saturated. */
export function magStrength(m) {
    return smooth(MAG.floor, MAG.full, Math.abs(m));
}

/** Weight of the plane-of-sky EUV ring for a view `cosSep` off the Sun–Earth line. */
export function offAxisWeight(cosSep) {
    return smooth(Math.cos(OFF_AXIS.zeroDeg * DEG), Math.cos(OFF_AXIS.fullDeg * DEG), cosSep);
}

/**
 * How far from disc centre (solar radii) a frame carries sky ON ITS AXES:
 * the half-frame over the disc radius. AIA: 1.28; HMI: 1.08.
 */
export function frameReachRsun(geom) {
    const half = Math.min(geom.cx, 1 - geom.cx, geom.cy, 1 - geom.cy);
    return half / geom.r;
}

/** How far an EUV frame's own limb measurement may sit from its reference radius and still be used. */
export const EUV_LIMB_TOLERANCE = 0.03;

/**
 * An AIA frame's disc from the SAME HOUR's HMI measurement: the two
 * telescopes share a vantage, so the radii differ by the plate scales alone
 * (DISK_FRACTION.aia / DISK_FRACTION.hmi). Browse frames are disc-centred.
 */
export function aiaGeometryFromHmi(hmiR) {
    return { cx: 0.5, cy: 0.5, r: hmiR * DISK_FRACTION.aia / DISK_FRACTION.hmi, source: 'hmi-scaled' };
}

/**
 * Everything the renderer needs from one decoded frame. `read` is
 * sun-observed `readFrame`'s result ({ measured, rgba, size }).
 *   geom      the disc in the frame. HMI (white light, magnetogram): its
 *             limb is a clean step to black — MEASURED ('measured'), else
 *             the instrument's nominal fraction ('fallback'), the 12 % rule.
 *             AIA: the EUV limb is a bright, fuzzy shelf, and its own
 *             measurement was 6 % out on a real 171 Å frame (0.414 against
 *             0.393 — a sixth of a region's width at the limb, and inside
 *             the 12 % rule). So the reference is the same hour's HMI radius
 *             scaled by the plate scales (`opt.hmiR`, 'hmi-scaled'), else the
 *             nominal fraction; the frame's own edge is used only when it
 *             agrees with that reference to EUV_LIMB_TOLERANCE.
 *   cal       photometric envelope — white light only; `cal.ok` gates fusion
 */
export function analyseFrame(read, channel, { hmiR = NaN } = {}) {
    let geom = resolveDiskGeometry(read?.measured ?? null, channel);
    if (CHANNELS[String(channel)]?.instrument === 'aia') {
        const ref = Number.isFinite(hmiR) && hmiR > 0 ? aiaGeometryFromHmi(hmiR)
            : { cx: 0.5, cy: 0.5, r: DISK_FRACTION.aia, source: 'fallback' };
        const own = read?.measured;
        geom = own && own.ok && Math.abs(own.r - ref.r) / ref.r < EUV_LIMB_TOLERANCE
            ? { cx: own.cx, cy: own.cy, r: own.r, source: 'measured' } : ref;
    }
    let cal = null;
    if (channel === 'white' && read?.rgba) cal = calibrateDisk(read.rgba, read.size, read.size, geom);
    return { geom, cal, reachRsun: frameReachRsun(geom) };
}

/**
 * What the Stage may say it is drawing. Pure text rule, so the chip cannot
 * claim an observation that is not on screen.
 * @param {{look:string, frames:object, dtDays:number}} s  frames[channel] = { ok, fused?, observedMs? }
 */
export function provenance(s) {
    const look = LOOKS[s.look] ? s.look : 'visible';
    const fr = s.frames?.[LOOKS[look].channel];
    const w = ageWeight(s.dtDays);
    if (!fr || !fr.ok) return { observed: false, text: 'MODEL · no SDO frame' };
    if (look === 'visible' && !fr.fused) return { observed: false, text: 'MODEL · SDO frame uncalibrated' };
    if (w <= 0.01) return { observed: false, text: 'MODEL · SDO frame out of date at this time' };
    const name = look === 'visible' ? 'SDO/HMI' : look === 'euv' ? 'SDO/AIA 171 Å' : 'SDO/HMI magnetogram';
    const carried = Math.abs(s.dtDays) > 0.02 ? ' · carried by rotation' : '';
    const detail = look === 'visible' ? ' + synthesised granulation' : '';
    return { observed: true, text: `OBSERVED · ${name}${detail}${carried}` };
}

const f = (x) => {
    const t = String(+Number(x).toPrecision(9));
    return /[.e]/.test(t) ? t : t + '.0';
};

/**
 * The GLSL twin of this module, generated from its constants (never retype a
 * number into a shader). Scalar-only bodies so the node gate can transliterate
 * them back. No backticks inside.
 */
export const SUN_FUSION_GLSL = /* glsl */`
    const float SF_SID = ${f(SIDEREAL_EQ_DEG_PER_DAY)};
    const float SF_ORB = ${f(EARTH_ORBIT_DEG_PER_DAY)};
    const float SF_ROT_A = ${f(ROT_A)};
    const float SF_ROT_B = ${f(ROT_B)};
    const float SF_MU_LO = ${f(LIMB_TRUST.lo)};
    const float SF_MU_HI = ${f(LIMB_TRUST.hi)};
    const float SF_REL_MAX = ${f(REL_MAX)};
    const float SF_DETAIL = ${f(DETAIL)};
    const float SF_FAR_TEXTURE = ${f(FAR_TEXTURE)};
    const float SF_MAG_FLOOR = ${f(MAG.floor)};
    const float SF_MAG_FULL = ${f(MAG.full)};
    const float SF_OFF_LO = ${f(Math.cos(OFF_AXIS.zeroDeg * DEG))};
    const float SF_OFF_HI = ${f(Math.cos(OFF_AXIS.fullDeg * DEG))};
    const float SF_CAPTION_LO = ${f(CAPTION_V)};
    const float SF_CAPTION_HI = ${f(CAPTION_V + CAPTION_FEATHER)};
    vec3 sfDeRot(vec3 p, float dtDays) {
        float s2 = p.z * p.z;
        float rate = SF_SID * (1.0 - SF_ROT_A * s2 - SF_ROT_B * s2 * s2) - SF_ORB;
        float a = -rate * dtDays * 0.017453292519943295;
        float c = cos(a);
        float s = sin(a);
        return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
    }
    float sfLaw(float mu, float u1, float u2) {
        float x = 1.0 - clamp(mu, 0.0, 1.0);
        return max(0.02, 1.0 - u1 * x - u2 * x * x);
    }
    float sfRel(float L, float mu, float i0, float u1, float u2) {
        return clamp(L / (i0 * sfLaw(mu, u1, u2)), 0.0, SF_REL_MAX);
    }
`;

export { stonyhurstDriftDegPerDay };
