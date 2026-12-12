// How the Orbit Precision Lab's 3D view turns Earth and the Sun
// (js/orbit-precision/orient.js). Each check is against an INDEPENDENT
// number — Meeus's worked examples and his separate solar-coordinate
// derivation (js/sun-observed.js) — or an identity, and the ones that pin a
// convention carry a negative control.
//
//   node tests/orbit-precision-orient.mjs
import assert from 'node:assert/strict';
import * as OR from '../js/orbit-precision/orient.js';
import { earthToJ2000, siderealAngle, geodeticToEcef } from '../js/orbit-precision/observe.js';
import { precessionMatrix } from '../js/orbit-precision/forces.js';
import { gmstRad } from '../js/neo-space.js';
import { solarEphemeris } from '../js/sun-observed.js';
import { vsop87Earth } from '../js/earth-orbit.js';

const DEG = Math.PI / 180, ARCSEC = DEG / 3600, SEC = 2 * Math.PI / 86400;
const jdOf = ms => ms / 864e5 + 2440587.5;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const ang = (a, b) => Math.atan2(Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]), dot(a, b));

// ── 1. Earth: Greenwich APPARENT sidereal time, Meeus example 12.a ──
// 1987 Apr 10, 0h UT: GMST 13h10m46.3668s, GAST 13h10m46.1351s (his full
// nutation; ours is the 4-term series, so the equation of the equinoxes is
// held to 0.01 s).
{
    const jd = 2446895.5, g = siderealAngle(jd, jd + 55.2 / 86400);
    const want = (13 * 3600 + 10 * 60 + 46.1351) * SEC, wantM = (13 * 3600 + 10 * 60 + 46.3668) * SEC;
    assert.ok(Math.abs(g.gmst - wantM) / SEC < 2e-3, `GMST off by ${((g.gmst - wantM) / SEC).toFixed(4)} s`);
    assert.ok(Math.abs(g.gast - want) / SEC < 0.01, `GAST off by ${((g.gast - want) / SEC).toFixed(4)} s`);
    // Negative control: GMST (the view's old angle) misses GAST by the equation of the equinoxes.
    assert.ok(Math.abs(g.gmst - want) / SEC > 0.2);
    assert.equal(g.source, 'iau1980-4term');
}

// ── 2. Earth axes: the ranging chain, and how it differs from the old view ──
{
    const old = (jdUt1, jdTdb) => {                       // the view's formula until 2026-12-12
        const g = gmstRad(jdUt1), cg = Math.cos(g), sg = Math.sin(g), P = precessionMatrix(jdTdb), out = [];
        for (const v of [[cg, sg, 0], [-sg, cg, 0], [0, 0, 1]]) for (let k = 0; k < 3; k++) out.push(P[0][k] * v[0] + P[1][k] * v[1] + P[2][k] * v[2]);
        return out;
    };
    const jd = jdOf(Date.UTC(2026, 11, 12, 6)), tdb = jd + 69.184 / 86400;
    const a = OR.earthAxes(jd, tdb, { nutation: false }), b = old(jd, tdb);
    for (let i = 0; i < 9; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-15, 'nutation:false must be the old formula exactly');
    // Default (GAST + nutation): the Greenwich axis moves by nutation only, ≤ 20″.
    const n = OR.earthAxes(jd, tdb), dx = ang(n.slice(0, 3), b.slice(0, 3)) / ARCSEC;
    assert.ok(dx > 1 && dx < 20, `nutation moves Greenwich by ${dx.toFixed(2)}″`);
    // Columns are an orthonormal right-handed triad.
    const x = n.slice(0, 3), y = n.slice(3, 6), z = n.slice(6, 9);
    assert.ok(Math.abs(dot(x, y)) < 1e-14 && Math.abs(dot(y, z)) < 1e-14 && Math.abs(dot(x, z)) < 1e-14);
    const xy = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    assert.ok(ang(xy, z) < 1e-14);
    // Every column is earthToJ2000 of a unit axis: the station and the drawn Earth are one frame.
    const st = geodeticToEcef(34.2, -118.17, 0).up, r = earthToJ2000(st, jd, tdb);
    const v = [0, 1, 2].map(k => st[0] * x[k] + st[1] * y[k] + st[2] * z[k]);
    assert.ok(ang(r, v) < 1e-15);
    // UT1: half a second of UT1 − UTC turns Greenwich by 0.5 × 15.041″ about the pole.
    const u = OR.earthAxes(jd + 0.5 / 86400, tdb), turn = ang(u.slice(0, 3), x) / ARCSEC;
    assert.ok(Math.abs(turn - 0.5 * 15.0411 * Math.cos(0)) < 0.02, `0.5 s of UT1 turns ${turn.toFixed(4)}″`);
    // Polar motion moves the drawn pole by its own size (0.2″ here), and nothing at UT1 = 0 changes otherwise.
    const p = OR.earthAxes(jd, tdb, { polar: [0.2 * ARCSEC, 0] }), dp = ang(p.slice(6, 9), z) / ARCSEC;
    assert.ok(Math.abs(dp - 0.2) < 1e-6, `polar motion moved the pole ${dp}″`);
}

// ── 3. Sun: the IAU model against Meeus ch. 29 (an independent derivation) ──
// The geocentric Sun is VSOP87D (ecliptic of date) turned to J2000 equatorial.
const sunJ2000 = jd => {
    const e = vsop87Earth(jd), T = (jd - 2451545) / 36525, eps = (23.4392911 - 0.0130042 * T) * DEG;
    const v = [-e.x_AU, -e.y_AU, -e.z_AU];
    const q = [v[0], v[1] * Math.cos(eps) - v[2] * Math.sin(eps), v[1] * Math.sin(eps) + v[2] * Math.cos(eps)];
    const P = precessionMatrix(jd);
    return [0, 1, 2].map(k => (P[0][k] * q[0] + P[1][k] * q[1] + P[2][k] * q[2]) * 1.495978707e11);
};
{
    let worst = { l0: 0, b0: 0, p: 0 };
    for (const iso of ['1992-10-13T00:00:00Z', '2024-04-08T18:00:00Z', '2025-03-01T00:00:00Z', '2025-06-21T00:00:00Z',
        '2025-09-10T00:00:00Z', '2026-12-12T00:00:00Z', '2030-01-01T00:00:00Z']) {
        const ms = Date.parse(iso), jd = jdOf(ms) + 69.184 / 86400, s = sunJ2000(jd);
        const lt = Math.hypot(...s) / 299792458 / 86400;
        const a = OR.sunAspect(s, jd - lt), m = solarEphemeris(new Date(ms));
        const d0 = ((a.l0Deg - m.l0Deg + 540) % 360) - 180;
        worst = { l0: Math.max(worst.l0, Math.abs(d0)), b0: Math.max(worst.b0, Math.abs(a.b0Deg - m.b0Deg)), p: Math.max(worst.p, Math.abs(a.pDeg - m.pDeg)) };
    }
    // L0 to 0.1° (Meeus's θ rate is the same 25.38 d; the residual is his
    // apparent λ vs our light-time), B0 to 0.01°, P to 0.25° (ours is from
    // J2000 north, his from north of date: precession turns it).
    assert.ok(worst.l0 < 0.1, `L0 worst ${worst.l0.toFixed(3)}°`);
    assert.ok(worst.b0 < 0.01, `B0 worst ${worst.b0.toFixed(4)}°`);
    assert.ok(worst.p < 0.25, `P worst ${worst.p.toFixed(3)}°`);
    // Meeus example 29.a's own published values (1992 Oct 13.0): L0 238.63, B0 +5.99, P +26.27.
    const jd = 2448908.5 + 69.184 / 86400, s = sunJ2000(jd), a = OR.sunAspect(s, jd - 0.00575);
    assert.ok(Math.abs(a.l0Deg - 238.63) < 0.1 && Math.abs(a.b0Deg - 5.99) < 0.02 && Math.abs(a.pDeg - 26.27) < 0.1,
        `29.a: L0 ${a.l0Deg.toFixed(3)} B0 ${a.b0Deg.toFixed(3)} P ${a.pDeg.toFixed(3)}`);
    // The rigid rate is the Carrington sidereal period.
    assert.ok(Math.abs(360 / OR.SUN_IAU.wDot - 25.38) < 1e-3);
    // The body axes are orthonormal and z is the published pole.
    const ax = OR.sunAxes(jd), x = ax.slice(0, 3), y = ax.slice(3, 6), z = ax.slice(6, 9);
    assert.ok(Math.abs(dot(x, y)) < 1e-14 && Math.abs(dot(x, z)) < 1e-14 && ang(z, OR.sunPole()) < 1e-15);
}

// ── 4. Stonyhurst → J2000: NOAA's positions land where an observer sees them ──
{
    const jd = jdOf(Date.UTC(2026, 11, 12)) + 69.184 / 86400, s = sunJ2000(jd), e = s.map(v => -v / Math.hypot(...s));
    const c = OR.stonyhurstToJ2000(0, 0, s);
    const a = OR.sunAspect(s, jd);
    // Disc centre faces Earth, tilted by B0.
    assert.ok(Math.abs(ang(c, e) / DEG - Math.abs(a.b0Deg)) < 1e-9);
    // Stonyhurst lon 0 IS the Carrington central meridian L0 (same instant).
    const ax = OR.sunAxes(jd), lon = Math.atan2(dot(c, ax.slice(3, 6)), dot(c, ax.slice(0, 3))) / DEG;
    assert.ok(Math.abs(((lon - a.l0Deg + 540) % 360) - 180) < 1e-9);
    // WEST-positive: a W60 region is on the sky-WEST limb side (smaller RA than
    // the Sun's centre); E60 on the east. The east-positive reading — the
    // mirror NOAA's feed was once parsed with — is the negative control.
    const raOf = v => Math.atan2(v[1], v[0]);
    const R = 6.957e8, onSky = d => s.map((v, i) => v + R * d[i]);
    const dRa = lon => (((raOf(onSky(OR.stonyhurstToJ2000(0, lon, s))) - raOf(s)) / DEG + 540) % 360) - 180;
    assert.ok(dRa(60) < -0.1 && dRa(-60) > 0.1, `W60 dRA ${dRa(60).toFixed(3)}°, E60 ${dRa(-60).toFixed(3)}°`);
    // A northern region is toward the Sun's own pole.
    assert.ok(dot(OR.stonyhurstToJ2000(30, 0, s), OR.sunPole()) > Math.sin(25 * DEG));
}

// ── 5. Region size: a cap holding the reported area ──
{
    assert.ok(Math.abs(OR.spotRadiusRad(1e6) - Math.PI / 2) < 1e-12, 'a million MSH is the whole hemisphere');
    assert.equal(OR.spotRadiusRad(0), 0);
    const r = OR.spotRadiusRad(500);
    assert.ok(Math.abs(r - Math.sqrt(2e-6 * 500)) / r < 1e-3, 'small caps: ρ ≈ √(2A·1e-6)');
}

console.log('Earth and Sun orientation: GAST, ranging frame, UT1, polar motion, IAU Sun vs Meeus, Stonyhurst and region size checks passed');
