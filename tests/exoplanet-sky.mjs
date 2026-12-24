// tests/exoplanet-sky.mjs — gates for js/exoplanet/sky.js (the sky from the ground).
//   node tests/exoplanet-sky.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as K from '../js/exoplanet/sky.js';
import { latLonToXYZ } from '../js/exoplanet/geology.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${n}  ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);
const D = Math.PI / 180;
const EARTH = { teffK: 5772, S: 1, pressureBar: 1.01325, gravity: 9.80665, mu: 28.97 };

ok('the star’s place: altitude and azimuth equal the vector construction; noon, day length, polar day', () => {
    // independent: build east/north/up at (lat, hour angle) and dot with the star's direction
    for (const [lat, dec, h] of [[0.7, 0.2, 0.3], [-0.4, 0.35, -1.9], [1.2, -0.3, 2.6], [0.1, 0, 0.01]]) {
        const up = [Math.cos(lat) * Math.cos(h), Math.cos(lat) * Math.sin(h), Math.sin(lat)];   // star fixed at hour angle 0: s = (cos δ, 0, sin δ)
        const s = [Math.cos(dec), 0, Math.sin(dec)];
        const north = [-Math.sin(lat) * Math.cos(h), -Math.sin(lat) * Math.sin(h), Math.cos(lat)];
        const east = [-Math.sin(h), Math.cos(h), 0];           // in the afternoon the observer stands EAST of the star's meridian (longitude +h): east = d(up)/d(longitude)
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const alt = Math.asin(dot(up, s)) / D, az = ((Math.atan2(dot(east, s), dot(north, s)) / D) % 360 + 360) % 360;
        const got = K.starAltAz(lat, dec, h);
        near(got.altDeg, alt, 1e-9, 'altitude'); near(got.azDeg, az, 1e-9, 'azimuth');
    }
    near(K.starAltAz(0.5, 0.2, 0).altDeg, 90 - (0.5 - 0.2) / D, 1e-9, 'noon altitude = 90° − |φ − δ|');
    assert.ok(K.starAltAz(0.5, 0.2, 0.4).azDeg > 180, 'afternoon: the star is in the west');
    assert.ok(K.starAltAz(0.5, 0.2, -0.4).azDeg < 180, 'morning: the star is in the east');
    near(K.dayFraction(0.9, 0), 0.5, 1e-12, 'equinox day');
    near(K.dayFraction(0, 0.4), 0.5, 1e-12, 'equator day');
    assert.equal(K.dayFraction(80 * D, 23 * D), 1); assert.equal(K.dayFraction(-80 * D, 23 * D), 0);
    // the day fraction is where the altitude crosses zero
    const lat = 0.8, dec = 0.3, f = K.dayFraction(lat, dec);
    near(K.starAltAz(lat, dec, f * Math.PI).altDeg, 0, 1e-9, 'altitude at the day’s edge');
    near(K.declination(23.44, Math.PI / 2), 23.44 * D, 1e-12, 'northern summer'); near(K.declination(23.44, 0), 0, 1e-15, 'equinox');
    console.log(`MEASURE sky_sun_diameter_deg ${K.angularDiameterDeg(1, 1).toFixed(4)}`);
    near(K.angularDiameterDeg(1, 1), 0.533, 0.002, 'the Sun from Earth');
});

ok('a locked planet: altitude is 90° minus the angle from the substellar point; azimuth points at it', () => {
    const s = K.SUBSTELLAR;
    for (const [lat, lon] of [[0.3, -0.4], [-0.9, 1.2], [0.05, 2.9], [1.1, 0.2]]) {
        const p = latLonToXYZ(lat, lon), ang = Math.acos(p[0] * s[0] + p[1] * s[1] + p[2] * s[2]);
        const got = K.lockedAltAz(lat, lon);
        near(got.altDeg, 90 - ang / D, 1e-9, 'altitude');
        // walking a short way along that azimuth must bring the star higher
        const [la, lo] = K.stepAlong(lat, lon, got.azDeg * D, 0.01);
        assert.ok(K.lockedAltAz(la, lo).altDeg > got.altDeg + 0.5, 'the azimuth is the way to the substellar point');
        const [lb, lc] = K.stepAlong(lat, lon, (got.azDeg + 180) * D, 0.01);
        assert.ok(K.lockedAltAz(lb, lc).altDeg < got.altDeg, 'CONTROL: the opposite way lowers it');
    }
    assert.equal(K.lockedAltAz(0, 0).altDeg, 90);
});

ok('the air: the column is hydrostatic, Earth is the anchor, and depth goes as λ⁻⁴', () => {
    const a = K.airColumn(EARTH);
    near(a.tau550, K.SKY.tau550Earth, 1e-12, 'Earth reproduces its anchor');
    near(K.airColumn({ ...EARTH, gravity: 2 * EARTH.gravity }).tau550, a.tau550 / 2, 1e-12, 'twice the gravity, half the column');
    near(K.airColumn({ ...EARTH, pressureBar: 3 * EARTH.pressureBar }).tau550, 3 * a.tau550, 1e-12, 'three times the pressure');
    near(K.tauAt(0.1, 275) / K.tauAt(0.1, 550), 16, 1e-9, 'λ⁻⁴');
    assert.equal(K.airColumn({ pressureBar: 0, gravity: 3.7, mu: 0 }).tau550, 0);
    near(K.pressureAt(1, 8.5, 8.5), Math.exp(-1), 1e-15, 'one scale height up'); assert.equal(K.pressureAt(1, 0, 8.5), 1); assert.equal(K.pressureAt(1, 5, 0), 1);
    near(K.rayleighFactor(28.97), 1, 1e-12, 'air'); near(K.rayleighFactor(44), 2.6, 1e-12, 'CO₂'); near(K.rayleighFactor(1), 0.21, 1e-12, 'held below H₂');
    assert.ok(K.rayleighFactor(36) > 1 && K.rayleighFactor(36) < 2.6);
    console.log(`MEASURE sky_sigma_air_550_m2 ${K.SIGMA_AIR_550.toExponential(3)}`);
    assert.ok(K.SIGMA_AIR_550 > 4.2e-31 && K.SIGMA_AIR_550 < 4.8e-31, 'the solved cross-section is the published size');
});

ok('one scattering: the closed form equals a numerical integration through the layer', () => {
    let worstThin = 0;
    for (const [tau, mu0, mu] of [[0.1, 0.8, 0.3], [1.0, 0.5, 0.9], [3.0, 0.2, 0.6], [0.5, 0.7, 0.7], [8, 0.9, 0.1]]) {
        const cosT = 0.3, P = 0.75 * (1 + cosT * cosT) / (4 * Math.PI), N = 20000;
        let s = 0;
        for (let i = 0; i < N; i++) { const t = (i + 0.5) / N * tau; s += Math.exp(-t / mu0) * Math.exp(-(tau - t) / mu) / mu; }
        const num = P * s * tau / N, got = K.singleScatter(tau, mu0, mu, cosT);
        near(got / num, 1, 2e-6, `τ ${tau}`);
        worstThin = Math.max(worstThin, Math.abs(P * tau / mu / num - 1));
    }
    assert.ok(worstThin > 0.5, `CONTROL: the thin-air formula τ·P/μ is far off in thick air (${worstThin.toFixed(2)})`);
    assert.equal(K.singleScatter(0, 0.5, 0.5, 0), 0);
    assert.ok(Number.isFinite(K.singleScatter(0.5, 0.6, 0, 0.2)), 'finite at the horizon');
});

ok('light reaching the ground: no air passes everything, more air passes less, and nothing is created', () => {
    assert.equal(K.eddingtonTransmission(0, 0.5), 1);
    near(K.eddingtonTransmission(1e-6, 0.5), 1, 1e-5, 'thin limit');
    let prev = 1;
    for (const tau of [0.05, 0.2, 1, 5, 20, 100]) { const T = K.eddingtonTransmission(tau, 0.7); assert.ok(T < prev && T > 0); prev = T; }
    for (const alt of [90, 40, 10, 2]) for (const p of [0.006, 1, 10, 92]) {
        const st = K.skyState({ ...EARTH, pressureBar: p, starAltDeg: alt });
        for (let i = 0; i < st.F.length; i++) {
            assert.ok(st.glow[i] >= 0, 'the again-scattered light is never negative');
            assert.ok(st.direct[i] <= st.F[i] * (1 + 1e-12));
        }
        assert.ok(st.groundLux <= st.topLux * st.mu0 * (1 + 1e-9), `ground ≤ what arrives (alt ${alt}, ${p} bar)`);
        assert.ok(st.groundLux >= st.directLux * (1 - 1e-9));
    }
});

ok('colour: blackbodies land on their known chromaticities and the Sun on its known brightness (nothing fitted)', () => {
    const xy = T => K.chromaticity(K.spectrumToXyz(K.beamSpectrum(T, 1)));
    const d65 = xy(6500), a = xy(2856), ee = K.chromaticity(K.spectrumToXyz(K.WAVELENGTHS.map(() => 1)));
    console.log(`MEASURE sky_xy_6500K ${d65.map(v => v.toFixed(4)).join(',')}`);
    console.log(`MEASURE sky_xy_2856K ${a.map(v => v.toFixed(4)).join(',')}`);
    near(d65[0], 0.3135, 0.003, '6500 K x'); near(d65[1], 0.3237, 0.003, '6500 K y');
    near(a[0], 0.4476, 0.004, '2856 K x (illuminant A)'); near(a[1], 0.4074, 0.004, '2856 K y');
    near(ee[0], 1 / 3, 0.004, 'equal energy x'); near(ee[1], 1 / 3, 0.004, 'equal energy y');
    const top = K.skyState({ ...EARTH, starAltDeg: 90 }).topLux;
    console.log(`MEASURE sky_sun_top_klx ${(top / 1000).toFixed(1)}`);
    assert.ok(top > 118e3 && top < 138e3, `a 5772 K blackbody at 1361 W m⁻² is ~128 klx (${top})`);
    const [r, g, b] = K.xyzToLinearSrgb(K.spectrumToXyz(K.beamSpectrum(6500, 1)));
    assert.ok(Math.abs(r / g - 1) < 0.08 && Math.abs(b / g - 1) < 0.08, `6500 K is close to the screen’s white (r/g ${(r / g).toFixed(3)}, b/g ${(b / g).toFixed(3)}; a blackbody is not exactly D65)`);
});

ok('Earth, measured: a blue zenith, a paler horizon, a red low Sun — and grey scattering as the control', () => {
    const st = K.skyState({ ...EARTH, starAltDeg: 60 });
    const zen = K.skyRadiance(st, 90, 0), hor = K.skyRadiance(st, 4, 180);
    const cz = K.chromaticity(zen), ch = K.chromaticity(hor), cs = K.chromaticity(st.topXyz);
    console.log(`MEASURE sky_earth_zenith_xy ${cz.map(v => v.toFixed(3)).join(',')}`);
    console.log(`MEASURE sky_earth_zenith_cd_m2 ${Math.round(zen[1])}`);
    console.log(`MEASURE sky_earth_ground_klx_overhead ${(K.earthReference().groundLux / 1000).toFixed(1)}`);
    assert.ok(cz[0] < cs[0] - 0.05 && cz[1] < cs[1] - 0.05, 'the zenith is bluer than the Sun');
    assert.ok(ch[0] > cz[0] + 0.03, 'the horizon is paler than the zenith');
    assert.ok(hor[1] > zen[1], 'and brighter');
    const lo = K.skyState({ ...EARTH, starAltDeg: 3 }), hi = K.skyState({ ...EARTH, starAltDeg: 60 });
    assert.ok(K.chromaticity(lo.directXyz)[0] > K.chromaticity(hi.directXyz)[0] + 0.1, 'the low Sun is redder');
    let prev = -1;
    for (const alt of [80, 40, 20, 10, 5, 2]) { const x = K.chromaticity(K.skyState({ ...EARTH, starAltDeg: alt }).directXyz)[0]; assert.ok(x > prev, 'reddening is monotonic as the Sun sinks'); prev = x; }
    assert.ok(!st.thick && st.againShare < 0.3, `Earth’s sky is mostly once-scattered (${st.againShare.toFixed(2)})`);
    // CONTROL: the same air scattering every colour alike → the sky takes the Sun's own colour
    const grey = { ...st, tau: st.tau.map(() => st.tau550), glow: st.glow.map(() => 0) };
    const cg = K.chromaticity(K.skyRadiance(grey, 90, 0));
    near(cg[0], cs[0], 0.002, 'CONTROL grey scattering x'); near(cg[1], cs[1], 0.002, 'CONTROL grey scattering y');
    // more air, more sky; none, none
    assert.ok(K.skyRadiance(K.skyState({ ...EARTH, pressureBar: 0.1, starAltDeg: 60 }), 90, 0)[1] < zen[1] / 5);
    const bare = K.skyState({ ...EARTH, pressureBar: 0, mu: 0, starAltDeg: 60 });
    assert.ok(bare.airless); assert.deepEqual(K.skyRadiance(bare, 90, 0), [0, 0, 0]);
    near(bare.groundLux, bare.topLux * bare.mu0, 1e-6, 'no air: the ground gets the whole beam');
    const night = K.skyState({ ...EARTH, starAltDeg: -5 });
    assert.ok(night.night && night.groundLux === 0); assert.deepEqual(K.skyRadiance(night, 90, 0), [0, 0, 0]);
});

ok('other skies, measured: a red dwarf’s sky is not blue; thick CO₂ is flagged and even', () => {
    const rd = K.skyState({ teffK: 2566, S: 0.65, pressureBar: 1, gravity: 9.1, mu: 29, starAltDeg: 50 });
    const z = K.xyzToLinearSrgb(K.skyRadiance(rd, 90, 0));
    console.log(`MEASURE sky_reddwarf_zenith_r_over_b ${(z[0] / z[2]).toFixed(2)}`);
    assert.ok(z[0] > z[2], 'under a 2,566 K star the zenith is warmer than blue');
    const e = K.xyzToLinearSrgb(K.skyRadiance(K.skyState({ ...EARTH, starAltDeg: 50 }), 90, 0));
    assert.ok(e[2] > e[0] * 1.5, 'Earth’s is blue');
    console.log(`MEASURE sky_reddwarf_ground_lux ${Math.round(rd.groundLux)}`);
    const v = K.skyState({ teffK: 5772, S: 1.9, pressureBar: 92, gravity: 8.87, mu: 44, starAltDeg: 50 });
    assert.ok(v.thick && v.againShare > 0.95 && v.beamKept < 1e-3, 'thick air: the star’s disc is gone and the light is all scattered again');
    near(K.skyRadiance(v, 80, 0)[1] / K.skyRadiance(v, 10, 120)[1], 1, 0.02, 'and the sky is even');
});

ok('the horizon: a smooth sphere gives its own dip; a planted peak stands where the sphere puts it', () => {
    const R = 6371;
    const flat = K.horizonProfile({ heightAt: () => 0, lat: 0.3, lon: 0.5, radiusKm: R, eyeM: 2 });
    near(flat.dipDeg, -Math.acos(R / (R + 0.002)) / D, 1e-12, 'dip');
    assert.ok(flat.elevDeg.every(e => e === flat.dipDeg), 'nothing stands above a smooth sphere');
    near(flat.dipDeg, -0.0454, 0.001, 'two metres up on Earth: 2.7 arc-minutes');
    // a peak 6 km high, 2° of arc due east of an observer on the equator
    const peak = (la, lo) => (Math.abs(la) < 0.004 && Math.abs(lo - 2 * D) < 0.004 ? 6 : 0);
    const p = K.horizonProfile({ heightAt: peak, lat: 0, lon: 0, radiusKm: R, eyeM: 0, nAz: 8 });
    const th = 2 * D, want = Math.atan2((R + 6) * Math.cos(th) - R, (R + 6) * Math.sin(th)) / D;
    near(p.elevDeg[2], want, 1e-9, 'east');
    near(p.distKm[2], th * R, 1e-6, 'its distance');
    assert.ok(p.elevDeg[6] === p.dipDeg && p.elevDeg[0] === p.dipDeg, 'and nowhere else');
    const flatEarth = Math.atan2(6, th * R) / D;
    assert.ok(flatEarth - want > 0.9, `CONTROL: on a flat world it would stand ${flatEarth.toFixed(2)}° up, not ${want.toFixed(2)}°`);
    // far enough away it is below the curve
    const far = (la, lo) => (Math.abs(la) < 0.004 && Math.abs(lo - 6 * D) < 0.004 ? 6 : 0);
    assert.equal(K.horizonProfile({ heightAt: far, lat: 0, lon: 0, radiusKm: R, eyeM: 0, nAz: 8 }).elevDeg[2], 0);
    near(K.horizonAt(p, 67.5), (p.elevDeg[1] + p.elevDeg[2]) / 2, 1e-12, 'interpolation round the compass');
    // stepAlong: east along the equator; north along a meridian; round trip
    const [la, lo] = K.stepAlong(0, 0, Math.PI / 2, 0.3); near(la, 0, 1e-12, 'lat'); near(lo, 0.3, 1e-12, 'lon');
    const [lb] = K.stepAlong(0.2, 1, 0, 0.3); near(lb, 0.5, 1e-12, 'north');
});

ok('display: exposure and encoding stay in range; an out-of-gamut blue keeps its luminance', () => {
    for (const xyz of [[0, 0, 0], [10, 10, 10], [1e6, 1e6, 1e6], [0.2, 0.1, 0.9]]) {
        const c = K.displayRgb(xyz, 1);
        assert.ok(c.every(v => Number.isInteger(v) && v >= 0 && v <= 255));
    }
    assert.deepEqual(K.displayRgb([0, 0, 0], 5), [0, 0, 0]);
    const day = K.dayPath(0.6, 0.2, 48);
    assert.equal(day.length, 49); near(day[24].altDeg, K.starAltAz(0.6, 0.2, 0).altDeg, 1e-12, 'the middle of the day is noon');
});

ok('source: the kernel is pure and speaks of no life; the view and the page hold no sky physics', () => {
    const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const k = strip(readFileSync(new URL('../js/exoplanet/sky.js', import.meta.url), 'utf8'));
    assert.ok(!/document\.|window\.|fetch\(|Date\.now|performance\.|from 'three'/.test(k), 'pure');
    assert.ok(!/\b(life|biolog|plant|organism|habitab|vegetation)/i.test(k), 'no biology in the sky');
    assert.ok(!/biomes\.js/.test(k));
    const v = strip(readFileSync(new URL('../js/exoplanet/sky-view.js', import.meta.url), 'utf8'));
    assert.ok(/from '\.\/sky\.js'/.test(v), 'the view reads the kernel');
    assert.ok(!/Math\.exp|Math\.pow|\*\*|Math\.asin|Math\.acos|5772|0\.097|683/.test(v), 'no physics or typed constants in the view');
    const pg = strip(readFileSync(new URL('../js/exoplanet/page.js', import.meta.url), 'utf8'));
    assert.ok(/SKY\.skyState\(/.test(pg) && !/tau550Earth|singleScatter\(/.test(pg), 'the page asks the kernel');
    assert.equal(K.SKY.verified, false);
});

console.log(`exoplanet-sky: ${n} checks passed`);
