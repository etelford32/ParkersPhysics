// tests/mercury-polar.mjs — Mercury's poles (js/mercury/polar.js; plan M5).
// The projection against its own trig and scale factor; the polar march against the global
// equirectangular march on the SAME analytic terrain (two independent samplings of one shape);
// closed forms for the Sun at the pole and a walled pit; and the shipped maps against M1's
// independently baked global DEM, MESSENGER's own images (permanently dark floors are dark in
// them) and the bake's recorded frame check — each with a control that must fail.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import * as P from '../js/mercury/polar.js';
import * as LIT from '../js/mercury/polar-literature.js';
import * as SH from '../js/mercury/shadow.js';
import * as S from '../js/mercury/surface.js';
import * as TH from '../js/mercury/thermal.js';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.error('FAIL', msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);
const DEG = Math.PI / 180, R = P.R_M;

/** A polar grid filled from an analytic height f(lat, lon) (m). */
function polarGrid(pole, f, { capDeg = 72, cell = 500 } = {}) {
    const G = P.gridGeometry(pole, capDeg, cell);
    G.z = new Float32Array(G.n * G.n); G.offGrid = 0;
    for (let j = 0; j < G.n; j++) for (let i = 0; i < G.n; i++) {
        const [x, y] = P.nodeXY(G, i, j), { lat, lon } = P.stereoInverse(pole, x, y);
        G.z[j * G.n + i] = Math.abs(lat) >= capDeg - 0.5 ? f(lat, lon) : -1e4;
    }
    return G;
}
/** A global equirectangular grid (shadow.js's) from the same f. */
function globalGrid(nx, ny, f) {
    const z = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = f(90 - (j + 0.5) * 180 / ny, -180 + (i + 0.5) * 360 / nx);
    return { nx, ny, z };
}
const arcDeg = (la1, lo1, la2, lo2) => {
    const a = Math.sin(la1 * DEG) * Math.sin(la2 * DEG) + Math.cos(la1 * DEG) * Math.cos(la2 * DEG) * Math.cos((lo2 - lo1) * DEG);
    return Math.acos(Math.max(-1, Math.min(1, a))) / DEG;
};

// ── 1. The projection ────────────────────────────────────────────────────────
{
    let worst = 0, worstLL = 0;
    for (let q = 0; q < 2000; q++) {
        const pole = q % 2 ? 1 : -1, la = pole * (60 + 30 * ((q * 0.618) % 1)), lo = -180 + 360 * ((q * 0.4142) % 1);
        const [x, y] = P.stereoForward(pole, la, lo);
        // the trig form: ρ = 2R tan(c/2), north x = ρ sin λ, y = −ρ cos λ; south y = +ρ cos λ
        const c = (90 - Math.abs(la)) * DEG, rho = 2 * R * Math.tan(c / 2);
        worst = Math.max(worst, Math.hypot(x - rho * Math.sin(lo * DEG), y - pole * -rho * Math.cos(lo * DEG)));
        const back = P.stereoInverse(pole, x, y);
        worstLL = Math.max(worstLL, Math.abs(back.lat - la), Math.abs(((back.lon - lo + 540) % 360) - 180));
    }
    ok(worst < 1e-6, `algebraic projection = the trig form (worst ${worst.toExponential(2)} m)`);
    ok(worstLL < 1e-9, `inverse round trip (worst ${worstLL.toExponential(2)}°)`);
    // GDAL's convention, written down: north 90° E → +x, 0° E → −y; south 0° E → +y
    const [x90] = P.stereoForward(1, 85, 90), [, y0] = P.stereoForward(1, 85, 0), [, ys0] = P.stereoForward(-1, -85, 0);
    ok(x90 > 0 && y0 < 0 && ys0 > 0, 'north 90° E → +x, 0° E → −y; south 0° E → +y');
    // the scale factor: a short ground step against the map step it makes
    for (const la of [72, 80, 89.5]) {
        const d = 0.001, [x1, y1] = P.stereoForward(1, la, 30), [x2, y2] = P.stereoForward(1, la + d, 30);
        const kNum = Math.hypot(x2 - x1, y2 - y1) / (d * DEG * R);
        near(kNum, P.stereoScale(la + d / 2), 1e-6, `scale factor at ${la}°`);
    }
}

// ── 2. The polar march sees what the global march sees, on the same terrain ──
// A Gaussian hill and a ring wall at 84° N, sampled once into the polar grid (500 m) and once into
// the equirectangular grid (0.025°, 1.06 km) — two different samplings, one shape.
{
    const hill = (la, lo) => 3000 * Math.exp(-((arcDeg(la, lo, 84, 40) / 0.6) ** 2));
    const G = polarGrid(1, hill), g = globalGrid(14400, 7200, hill);
    // smooth outside the hill: both report the tangent plane
    near(P.polarHorizon(G, 88, -120, 200), 0, 1e-12, 'smooth sphere far from the hill: polar horizon 0');
    let worst = 0;
    for (const [la, lo, az] of [[83, 40, 0], [84, 30, 87], [82.5, 45, 13], [85.2, 55, 210], [83.5, 20, 60]]) {
        const hp = P.polarHorizon(G, la, lo, az), hg = SH.horizonToward(g, la, lo, az);
        worst = Math.max(worst, Math.abs(hp - hg));
    }
    ok(worst < 0.05 * DEG, `polar vs global march toward a 3 km hill: worst ${(worst / DEG).toFixed(4)}°`);
    // closed form: the hill's top seen from a point θ away along the meridian
    const la0 = 82, θ = (84 - la0) * DEG, top = Math.atan2((R + 3000) * Math.cos(θ) - R, (R + 3000) * Math.sin(θ));
    const H = P.polarHorizon(G, la0, 40, 0);
    ok(H >= top - 1e-4 && H < top + 0.3 * DEG, `the hill's top from 2° away: ${(H / DEG).toFixed(3)}° (top ${(top / DEG).toFixed(3)}°, shoulders may stand higher)`);
    // the floor and ceiling only clamp
    const free = P.polarHorizon(G, la0, 40, 0);
    near(P.polarHorizon(G, la0, 40, 0, { floor: free + 0.01, ceil: Infinity }), free + 0.01, 1e-12, 'a floor above the horizon is returned as the floor');
    const c = P.polarHorizon(G, la0, 40, 0, { ceil: free - 0.01 });
    ok(c >= free - 0.01 && c <= free + 1e-12, 'a ceiling below the horizon stops the march at or above it');
}

// ── 3. The Sun at the pole on a smooth sphere: half the disc, always ───────────
{
    const G = polarGrid(1, () => 0), day = P.solarDayTable();
    const r = P.nodeSun(G, 90, 0, day);
    near(r.sunlit, 0.5, 1e-12, 'at the pole of a smooth sphere the Sun is half up all day: sunlit 0.5');
    ok(!r.psr, 'the pole of a smooth sphere is not permanently dark');
    // away from the pole the result equals the plain level-ground mean of discVisibleFraction
    for (const la of [85, 81]) {
        const q = P.nodeSun(G, la, 33, day);
        let m = 0;
        for (let s = 0; s < day.steps; s++) m += TH.discVisibleFraction(SH.sunAt(la, 33, day.lonSS[s]).e, day.a[s]);
        near(q.sunlit, m / day.steps, 1e-12, `level ground at ${la}°: sunlit = the mean of the disc's visible share`);
    }
}

// ── 4. A walled pit at the pole: permanently dark iff the wall stands above the raised Sun ──
// A ring wall of height Hw at angular distance d from the pole. From the pole the Sun's centre
// is at most δ high (declination) and its radius ≤ a_max, so the pole is dark iff the wall's
// elevation el = atan2((R+Hw)cos d − R, (R+Hw) sin d) ≥ a_max + δ (exact within the grid's sampling).
{
    const d = 0.5, ring = (Hw) => (la, lo) => (Math.abs((90 - la) - d) < 0.06 ? Hw : 0);
    const el = (Hw) => Math.atan2((R + Hw) * Math.cos(d * DEG) - R, (R + Hw) * Math.sin(d * DEG)) / DEG;
    const m = P.POLAR.aMaxDeg + P.POLAR.declMaxDeg, day = P.solarDayTable(240);
    const high = 900, low = 250;           // el ≈ 2.2° and ≈ 0.4°
    ok(el(high) > m + 0.3 && el(low) < m - 0.3, `the two walls straddle the margin (${el(high).toFixed(2)}°, ${el(low).toFixed(2)}° vs ${m.toFixed(3)}°)`);
    const rh = P.nodeSun(polarGrid(1, ring(high)), 90, 0, day), rl = P.nodeSun(polarGrid(1, ring(low)), 90, 0, day);
    ok(rh.psr && rh.sunlit === 0, 'a wall above the raised Sun: the pole is permanently dark');
    ok(!rl.psr && rl.sunlit > 0, `control: a wall below it lets the Sun in (sunlit ${rl.sunlit.toFixed(3)})`);
    // the same high wall around a point at 80°: the Sun there climbs 10°, far above the wall
    const lat0 = 80, ring80 = (la, lo) => (Math.abs(arcDeg(la, lo, lat0, 0) - d) < 0.06 ? high : 0);
    const r80 = P.nodeSun(polarGrid(1, ring80), lat0, 0, day);
    ok(!r80.psr && r80.sunlit > 0.2, `control: the same pit at 80° is sunlit (${r80.sunlit.toFixed(3)})`);
}

// ── 5. Encoding and areas ────────────────────────────────────────────────────
{
    ok(P.encodeSunlit(true, 0.7) === 0 && P.encodeSunlit(false, 0) === 1 && P.encodeSunlit(false, 1e-6) === 1, 'sunlit byte: 0 ⇔ permanent shadow, a lit cell never rounds to 0');
    ok(P.decodeSunlit(0).psr && !P.decodeSunlit(1).psr && P.decodeSunlit(255).frac === 1, 'sunlit byte decodes');
    const M = P.gridGeometry(1, 80, 1000), nn = M.n * M.n, raw = new Uint8Array(nn * 5);
    const dv = new DataView(raw.buffer);
    for (let j = 0; j < M.n; j++) for (let i = 0; i < M.n; i++) {
        const k = j * M.n + i, [x, y] = P.nodeXY(M, i, j), { lat } = P.stereoInverse(1, x, y);
        dv.setInt16(2 * k, lat >= 80 ? 0 : P.ELEV_NONE, true); raw[2 * nn + k] = 128;
    }
    const st = P.polarStats(P.decodePolar({ pole: 'north', n: M.n, cellM: 1000, radiusM: R, mapDeg: 80 }, raw), [80, 85]);
    for (const b of st) near(b.areaKm2 / P.capAreaKm2(b.latDeg), 1, 0.003, `map area poleward of ${b.latDeg}° = the spherical cap`);
}

// ── 6. The shipped maps ──────────────────────────────────────────────────────
{
    const meta = JSON.parse(fs.readFileSync(new URL('../data/mercury/polar.json', import.meta.url)));
    const sm = JSON.parse(fs.readFileSync(new URL('../data/mercury/surface.json', import.meta.url)));
    const dem = S.decodeDem(sm.dem, zlib.gunzipSync(fs.readFileSync(new URL('../data/mercury/' + sm.dem.file, import.meta.url))));
    for (const name of ['north', 'south']) {
        const pm = meta.poles[name], gz = fs.readFileSync(new URL('../data/mercury/' + pm.file, import.meta.url));
        const raw = zlib.gunzipSync(gz);
        ok(crypto.createHash('sha256').update(raw).digest('hex') === pm.rawSha256, `${name}: bytes are the baked ones`);
        const Mp = P.decodePolar(pm, new Uint8Array(raw));
        // (a) heights against M1's independently baked 5.3 km DEM, box-meaned to match; the map
        //     read MIRRORED (x → −x) is the control. The NORTH's heights are MLA's (the bake's
        //     header says why), which agree with DEM v2 to r 0.94 at 80–84° and drift apart toward
        //     the pole where DEM v2 is smooth — so the north is held to M1 over 80–84° only.
        const pole = Mp.pole, a = [], b = [], c = [];
        const span = pm.checks.heights && /MLA/.test(pm.checks.heights.source) ? 3.5 : 7.5;
        for (let q = 0; q < 3000; q++) {
            const la = pole * (80.5 + span * ((q * 0.618034) % 1)), lo = -180 + 360 * ((q * 0.414214) % 1);
            const box = (sgn) => {
                let s = 0, n = 0;
                for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
                    const [x, y] = P.stereoForward(pole, la, lo);
                    const i = Math.round(sgn * x / Mp.cell + Mp.half) + dx, j = Math.round(Mp.half - y / Mp.cell) + dy;
                    const k = j * Mp.n + i; if (Mp.elev[k] === P.ELEV_NONE) continue; s += Mp.elev[k]; n++;
                }
                return n ? s / n : NaN;
            };
            const v = box(1), w = box(-1), g = S.elevationAt(dem, la, lo);
            if (Number.isFinite(v) && Number.isFinite(w)) { a.push(v); b.push(g); c.push(w); }
        }
        const r = pearson(a, b), rc = pearson(c, b);
        ok(r > (span < 7 ? 0.9 : 0.95), `${name}: map heights vs M1's global DEM r = ${r.toFixed(4)} (80.5–${80.5 + span}°)`);
        ok(rc < r - 0.3, `${name}: control — the map mirrored, r = ${rc.toFixed(4)}`);
        // (b) the frame of the MOSAIC, as the bake measured it: the 750 nm polar mosaic against the
        //     tiled LOI global mosaic; mirrored and quarter-turned projections must fail
        const f = pm.checks.frame;
        // (weak on its own — the 750 nm mosaic carries its images' shading, the LOI does not —
        //  so (c) below, which reads the basemap itself, carries the orientation too)
        ok(f['as-read'].r > 0.15 && f['as-read'].n > 3000, `${name}: polar mosaic vs LOI r = ${f['as-read'].r} (n ${f['as-read'].n})`);
        ok(f.mirror.r < f['as-read'].r - 0.15 && f.quarter.r < f['as-read'].r - 0.15, `${name}: controls fail (mirror ${f.mirror.r}, quarter ${f.quarter.r})`);
        // (c) permanently dark cells are dark in MESSENGER's images; the same cells turned 180° are not
        const dk = pm.checks.darkness;
        ok(dk.psrN > 100 && dk.psrMedianDn < 0.5 * dk.allMedianDn, `${name}: permanent-shadow cells image at median ${dk.psrMedianDn} DN vs ${dk.allMedianDn} overall (n ${dk.psrN})`);
        ok(dk.turnedMedianDn > 0.5 * dk.allMedianDn && dk.mirroredMedianDn > 0.5 * dk.allMedianDn && dk.psrMedianDn < 0.3 * Math.min(dk.turnedMedianDn, dk.mirroredMedianDn),
            `${name}: controls — the same cells turned 180° (${dk.turnedMedianDn} DN) or mirrored (${dk.mirroredMedianDn} DN) are not dark`);
        // (d) permanent shadow sits in topographic lows: lower than the 5 km neighbourhood, far more often than all cells
        let lowP = 0, nP = 0, lowA = 0, nA = 0;
        for (let j = 5; j < Mp.n - 5; j++) for (let i = 5; i < Mp.n - 5; i++) {
            const k = j * Mp.n + i; if (Mp.elev[k] === P.ELEV_NONE || (Mp.flags[k] & 1)) continue;
            let s = 0, n = 0;
            for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) { const e = Mp.elev[k + dy * Mp.n + dx]; if (e !== P.ELEV_NONE) { s += e; n++; } }
            const low = Mp.elev[k] < s / n;
            nA++; if (low) lowA++;
            if (Mp.sunlit[k] === 0) { nP++; if (low) lowP++; }
        }
        ok(nP > 0 && lowP / nP > 0.85 && lowP / nP > lowA / nA + 0.25, `${name}: permanent shadow lies low (${(100 * lowP / nP).toFixed(1)}% vs ${(100 * lowA / nA).toFixed(1)}% of all cells)`);
        // (e) the stats re-derive from the bytes
        const st = P.polarStats(Mp);
        for (const b0 of pm.stats) {
            const b1 = st.find((x) => x.latDeg === b0.latDeg);
            near(b1.psrKm2, b0.psrKm2, 0.06, `${name}: permanent shadow poleward of ${b0.latDeg}° re-derives`);
            near(b1.areaKm2 / P.capAreaKm2(b0.latDeg), 1, 0.003, `${name}: mapped area poleward of ${b0.latDeg}° is the cap`);
        }
        ok(pm.checks.offGridSamples === 0, `${name}: no march left the height grid`);
        // (f) THE PUBLISHED COLD TRAPS (js/mercury/polar-literature.js — Deutsch 2016 / Chabot 2018 as
        //     reprinted): our shadow near each trap against its area. The score re-derives from the
        //     bytes; in every band our shadow is far more than the same circles mirrored or turned.
        const ts = P.trapScore(Mp, LIT.TRAPS[name]);
        ts.bands.forEach((bb, q) => {
            const rec = pm.checks.traps.bands[q];
            near(bb.oursKm2, rec.oursKm2, 0.5, `${name}: trap score ${bb.latFrom}–${bb.latTo}° re-derives (${Math.round(bb.oursKm2)} of ${Math.round(bb.publishedKm2)} km²)`);
            ok(bb.oursKm2 > 1.5 * Math.max(bb.mirroredKm2, bb.turnedKm2),
                `${name}: ${bb.latFrom}–${bb.latTo}° shadow sits on the published traps (${Math.round(bb.oursKm2)} vs mirrored ${Math.round(bb.mirroredKm2)}, turned ${Math.round(bb.turnedKm2)} km²)`);
        });
        const [lowB, highB] = ts.bands;
        if (name === 'north') {
            // MLA's heights: most of the published shadow is found (on DEM v2 it was 16 % / 14 %)
            ok(highB.recall > 0.8 && lowB.recall > 0.5, `north: published shadow recovered — ${(100 * lowB.recall).toFixed(0)} % at 80–84°, ${(100 * highB.recall).toFixed(0)} % at 84–90°`);
        } else {
            // MEASURED, pinned as measured: DEM v2 at the south pole finds a small part of the published
            // shadow (no MLA grid exists there). A better source must trip this and be re-pinned.
            ok(highB.recall < 0.3 && lowB.recall < 0.3, `south: the shortfall is still the measured one — ${(100 * lowB.recall).toFixed(0)} % at 80–84°, ${(100 * highB.recall).toFixed(0)} % at 84–90°`);
        }
    }
    // polar.js scores against the literature; it must never be fed by it
    ok(!/polar-literature/.test(fs.readFileSync(new URL('../js/mercury/polar.js', import.meta.url), 'utf8')), 'polar.js does not import the published table');
    // the north's relief is measured; the south's has planar interpolations near the pole (said on the page)
    ok(meta.poles.north.checks.planarFlaggedPct < 0.5 && meta.poles.south.checks.planarFlaggedPct > meta.poles.north.checks.planarFlaggedPct,
        `planar interpolation: north ${meta.poles.north.checks.planarFlaggedPct}%, south ${meta.poles.south.checks.planarFlaggedPct}% of the map`);
}

function pearson(a, b) {
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
    const cov = sab / n - sa / n * sb / n;
    return cov / Math.sqrt((saa / n - (sa / n) ** 2) * (sbb / n - (sb / n) ** 2));
}

console.log(`mercury-polar: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
