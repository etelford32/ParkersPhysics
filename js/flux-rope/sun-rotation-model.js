/**
 * js/flux-rope/sun-rotation-model.js — the rotating Sun of the Solar Flux
 * Rope Simulator. PURE geometry; the renderer (sun-rotation-view.js) draws
 * only these numbers. Node gate: tests/sun-rotation-model.mjs.
 *
 * It computes NO rotation law of its own:
 *   · the Sun's orientation from Earth (B0, P, the Carrington longitude L0
 *     of the central meridian) is `sun-observed.js solarEphemeris` (Meeus
 *     ch. 29, pinned there against example 29.a);
 *   · a surface feature's motion is `hero-sun-model.regionAt` — Snodgrass
 *     differential rotation at the feature's own latitude, minus Earth's
 *     orbital motion (the site's ONE law, shared with the CME outlook).
 *
 * TWO DIFFERENT ROTATIONS ARE DRAWN, ON PURPOSE:
 *   · the Carrington GRID turns rigidly (one turn per 27.2753 d seen from
 *     Earth) — it is a coordinate system;
 *   · REGIONS turn at their latitude's rate — an equatorial region keeps
 *     pace with the grid (to 0.01°/day), a 45° one falls 1.7°/day behind. `rotationReadout` gives both.
 *
 * Frame: Stonyhurst longitude is WEST-positive (the site's convention) and
 * is the flux-rope kernel's launch longitude, so a region's direction in the
 * heliosphere view is the rope frame's own eDir — no conversion exists.
 * The view treats heliographic latitude as ecliptic latitude (as the kernel
 * does for DONKI's cone fits); the 7.25° tilt is drawn on the disc only.
 */

import { solarEphemeris } from '../sun-observed.js';
import { stonyhurstDriftDegPerDay, wrap180, EARTH_ORBIT_DEG_PER_DAY, regionAt } from '../hero-sun-model.js';

const DEG = Math.PI / 180;

/** Synodic Carrington rotation (days) — the grid's rate. */
export const CARRINGTON_SYNODIC_DAYS = 27.2753;

/** The Sun's orientation as seen from Earth at `tMs`. */
export function sunOrientation(tMs) {
    const e = solarEphemeris(new Date(tMs));
    return { b0Deg: e.b0Deg, pDeg: e.pDeg, l0Deg: e.l0Deg, carringtonRotation: e.carringtonRotation };
}

/**
 * Orthographic disc position of a heliographic point seen from Earth,
 * solar north up, WEST to the right. x, y in solar radii; `z` > 0 = on the
 * visible hemisphere (z is the cosine of the angle from disc centre, μ).
 */
export function diskPoint(latDeg, stonyLonDeg, b0Deg = 0) {
    const phi = latDeg * DEG, lam = stonyLonDeg * DEG, b0 = b0Deg * DEG;
    const x = Math.cos(phi) * Math.sin(lam);
    const y = Math.sin(phi) * Math.cos(b0) - Math.cos(phi) * Math.cos(lam) * Math.sin(b0);
    const z = Math.sin(phi) * Math.sin(b0) + Math.cos(phi) * Math.cos(lam) * Math.cos(b0);
    return { x, y, z, visible: z > 0 };
}

/** Stonyhurst longitude of a Carrington meridian when the central one is L0. */
export function carringtonToStonyhurst(carrLonDeg, l0Deg) {
    return wrap180(carrLonDeg - l0Deg);
}

/** The Carrington meridians every `stepDeg`, with where each stands now. */
export function carringtonMeridians(l0Deg, stepDeg = 30) {
    const out = [];
    for (let c = 0; c < 360; c += stepDeg) out.push({ carrLonDeg: c, stonyLonDeg: carringtonToStonyhurst(c, l0Deg) });
    return out;
}

/**
 * Unit direction of (lat, Stonyhurst lon) in the heliosphere view's frame
 * (+x toward Earth, +y west, +z north) — the rope frame's eDir expression.
 */
export function helioDirection(latDeg, stonyLonDeg) {
    const phi = latDeg * DEG, lam = stonyLonDeg * DEG;
    return [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)];
}

/** Rotation rates at a latitude: what the surface does and what the grid does. */
export function rotationReadout(latDeg) {
    const synodic = stonyhurstDriftDegPerDay(latDeg);          // deg/day seen from Earth
    const sidereal = synodic + EARTH_ORBIT_DEG_PER_DAY;
    const grid = 360 / CARRINGTON_SYNODIC_DAYS;
    return {
        synodicDegPerDay: synodic,
        siderealDegPerDay: sidereal,
        siderealDays: 360 / sidereal,
        synodicDays: 360 / synodic,
        gridDegPerDay: grid,
        vsGridDegPerDay: synodic - grid,                       // + = gains on the Carrington grid
    };
}

/**
 * Everything the renderer needs at one instant: orientation, the grid, and
 * each region where it stands NOW (`regions` are hero-sun-model
 * latestRegions records; `odds` maps region → P(CME in 24 h), optional).
 */
export function sunFrame(regions, tMs, odds = null) {
    const o = sunOrientation(tMs);
    return {
        ...o,
        meridians: carringtonMeridians(o.l0Deg),
        regions: (regions ?? []).map((reg) => {
            const pos = regionAt(reg, tMs);
            return {
                region: reg.region,
                latDeg: pos.latDeg,
                lonDeg: pos.lonDeg,
                earthFacing: pos.earthFacing,
                area: reg.area,
                complex: !!reg.complex,
                pCme24: odds?.get?.(reg.region) ?? null,
                disk: diskPoint(pos.latDeg, pos.lonDeg, o.b0Deg),
                dir: helioDirection(pos.latDeg, pos.lonDeg),
            };
        }),
    };
}
