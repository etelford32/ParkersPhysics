// tests/mercury-slope-thermal.mjs — plan M4: the regolith column on a real slope, under a real
// horizon (js/mercury/slope-thermal.js). Identities against thermal.js and shadow.js, closed
// forms, and the physics' DIRECTIONS, each with a negative control.
import * as ST from '../js/mercury/slope-thermal.js';
import * as TH from '../js/mercury/thermal.js';
import * as SH from '../js/mercury/shadow.js';
import { THERMAL, SIGMA_SB, SOLAR_CONSTANT_1AU } from '../js/mercury/orbit.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('FAIL', m); } };
const DEG = Math.PI / 180;
const flatProfile = (h) => ({ azStepDeg: 1, el: new Float32Array(360).fill(h * DEG) });

// ── 1. Level ground, no terrain: bit-identical to thermal.js ─────────────────
{
    const steps = 720, sun = TH.sunTable(steps);
    const a = TH.runColumn(30, 40, { steps, sun });
    // the hook with the facet law, level and no terrain
    const b = TH.runColumn(30, 40, { steps, sun, flux: (row) => {
        const S = SOLAR_CONSTANT_1AU / (row.rAU * row.rAU), { e, az } = ST.sunAtRow(30, 40, row);
        return S * (1 - THERMAL.bondAlbedo) * ST.facetDirect(e, az, row.angRadius, 0, null);
    } });
    let same = true; for (let i = 0; i < steps; i++) if (!Object.is(a.Ts[i], b.Ts[i])) same = false;
    ok(same, '1: the flux hook with the level facet law is bit-identical to the level column');
    const r = ST.siteThermal(30, 40, { steps });
    let same2 = true; for (let i = 0; i < steps; i++) if (!Object.is(r.Tsite[i], a.Ts[i]) || !Object.is(r.Tlevel[i], a.Ts[i])) same2 = false;
    ok(same2 && r.psi === 0, '1: siteThermal on level ground with no terrain IS thermal.js');
    // negative control: a 1e-9 tilt is no longer the level path
    const c = ST.siteThermal(30, 40, { steps, slopeDeg: 1e-6 });
    ok(!Object.is(c.Tsite[100], a.Ts[100]) || c.Tsite.some((v, i) => !Object.is(v, a.Ts[i])), '1 control: a tilted facet takes the facet path');
}

// ── 2. Level facet under terrain = M3's sunlight × (1 − A) ──────────────────
{
    let worst = 0;
    for (let k = 0; k < 4000; k++) {
        const a = (0.6 + 0.3 * ((k * 0.618) % 1)) * DEG, e = (-2 + 20 * ((k * 0.377) % 1)) * DEG, H = (-1 + 6 * ((k * 0.271) % 1)) * DEG;
        const m = ST.facetDirect(e, 1.0, a, H, null), m3 = TH.discInsolation(e, a) * SH.terrainShadow(e, H, a);
        worst = Math.max(worst, Math.abs(m - m3));
    }
    ok(worst < 1e-14, `2: level facet under terrain ≡ discInsolation × terrainShadow (worst ${worst.toExponential(1)})`);
}

// ── 3. A tilted facet with the whole disc up: μ = n·ŝ ──────────────────────────
{
    let worst = 0, n = 0;
    for (let k = 0; k < 3000; k++) {
        const b = 60 * ((k * 0.618) % 1), asp = 360 * ((k * 0.377) % 1), e = (5 + 80 * ((k * 0.271) % 1)) * DEG, az = 2 * Math.PI * ((k * 0.913) % 1);
        const nv = ST.facetNormal(b, asp), s = ST.sunENU(e, az), d = nv[0] * s[0] + nv[1] * s[1] + nv[2] * s[2];
        if (d < Math.sin(1.5 * DEG)) continue;
        n++; worst = Math.max(worst, Math.abs(ST.facetDirect(e, az, 0.8 * DEG, 0, nv) - d));
    }
    ok(n > 1000 && worst < 1e-12, `3: whole disc above both cuts ⇒ μ = n·ŝ (${n} cases, worst ${worst.toExponential(1)})`);
    // the facet's normal: tilted toward the aspect it faces
    const s = ST.facetNormal(30, 180);
    ok(Math.abs(s[1] + 0.5) < 1e-12 && Math.abs(s[2] - Math.cos(30 * DEG)) < 1e-12, '3: a 30° slope facing south tilts its normal south');
    // a facet facing away from a low Sun gets nothing, and the terrain can only take light away
    ok(ST.facetDirect(10 * DEG, Math.PI / 2, 0.8 * DEG, 0, ST.facetNormal(30, 270)) === 0, '3: a 30° west-facing facet gets no 10° morning Sun');
    ok(ST.facetDirect(3 * DEG, Math.PI / 2, 0.8 * DEG, 5 * DEG, ST.facetNormal(30, 90)) === 0, '3: a wall 5° high hides a 3° Sun from an east-facing facet too');
}

// ── 4. The ground view factor ────────────────────────────────────────────────
{
    ok(ST.groundViewFactor(0, null) === 0, '4: level ground with no terrain sees no ground');
    ok(Math.abs(ST.groundViewFactor(30, null) - (1 - Math.cos(30 * DEG)) / 2) < 1e-15, '4: a tilted plane sees (1 − cos β)/2 of ground');
    ok(Math.abs(ST.groundViewFactor(0, flatProfile(20)) - Math.sin(20 * DEG) ** 2) < 1e-6, '4: a uniform 20° horizon is sin²20° of the sky');
    ok(ST.groundViewFactor(30, flatProfile(20)) === Math.max((1 - Math.cos(30 * DEG)) / 2, ST.groundViewFactor(0, flatProfile(20))), '4: the larger of the two, never the sum');
}

// ── 5. Energy closes on a tilted, walled facet ───────────────────────────────
const steps = 1440;
const lvl = ST.siteThermal(60, 0, { steps });
const south = ST.siteThermal(60, 0, { steps, slopeDeg: 20, aspectDeg: 180 });
const north = ST.siteThermal(60, 0, { steps, slopeDeg: 20, aspectDeg: 0 });
ok(Math.abs(south.imbalance.site) < 2e-4 && Math.abs(north.imbalance.site) < 2e-4, `5: the facet column closes its energy (${south.imbalance.site.toExponential(1)}, ${north.imbalance.site.toExponential(1)})`);

// ── 6. Directions: equator-facing warmer, pole-facing colder, east peaks in the morning ─
ok(south.site.max > lvl.site.max + 30 && north.site.max < lvl.site.max - 30,
    `6: at 60° N a 20° south slope peaks hotter (${south.site.max.toFixed(0)} K) and a north slope cooler (${north.site.max.toFixed(0)} K) than level (${lvl.site.max.toFixed(0)} K)`);
// the noon equilibrium of the south facet: at local noon at perihelion the Sun is 30° up
// at 60° N, so the 20° south facet sees it 50° up — within a few K of (F/εσ)^¼ (the top layer
// stores little); the level column's own noon is the same law at 30°.
{
    const S = SOLAR_CONSTANT_1AU / (TH.sunTable(steps)[0].rAU ** 2), A = THERMAL.bondAlbedo, es = THERMAL.emissivity * SIGMA_SB;
    const Teq = (el) => Math.pow(S * (1 - A) * Math.sin(el * DEG) / es, 0.25);
    ok(Math.abs(south.site.max - Teq(50)) < 12 && Math.abs(lvl.site.max - Teq(30)) < 12,
        `6: noon peaks within 12 K of radiative equilibrium (${south.site.max.toFixed(0)} vs ${Teq(50).toFixed(0)}, ${lvl.site.max.toFixed(0)} vs ${Teq(30).toFixed(0)})`);
}
{
    // the local hour angle at the peak: east-facing before level, level before west-facing
    const peakH = (r) => {
        let best = 0; for (let s = 0; s < steps; s++) if (r.Tsite[s] > r.Tsite[best]) best = s;
        // the hottest noon is at perihelion; look near it only (first quarter of the day either side)
        return ((((r.lonDeg - r.lonSS[best]) % 360) + 540) % 360) - 180;
    };
    // at 90° E noon falls at aphelion, where the Sun crosses the sky steadily (at 0° E it hovers
    // near the meridian around perihelion and every facet peaks at h ≈ 0 — measured)
    const e = ST.siteThermal(0, 90, { steps, slopeDeg: 25, aspectDeg: 90 });
    const w = ST.siteThermal(0, 90, { steps, slopeDeg: 25, aspectDeg: 270 });
    const l = ST.siteThermal(0, 90, { steps });
    const he = peakH(e), hl = peakH(l), hw = peakH(w);
    ok(he < hl - 5 && hw > hl + 5, `6: the east slope peaks in the morning (h ${he.toFixed(1)}°), level near noon (${hl.toFixed(1)}°), west in the afternoon (${hw.toFixed(1)}°)`);
}

// ── 7. Walls: shade by day, warm the night (each with its control) ──────────────
{
    const walled = ST.siteThermal(0, 0, { steps, profile: flatProfile(15) });
    const noIR = ST.siteThermal(0, 0, { steps, profile: flatProfile(15), psiOverride: 0 });
    ok(walled.psi > 0.06 && walled.psi < 0.07, `7: a 15° rim is ${(100 * walled.psi).toFixed(1)} % of the sky`);
    // by day: with the disc wholly above the rim the floor gets the level ground's sunlight exactly;
    // wholly below it, none
    const sun = TH.sunTable(steps);
    let above = 0, below = 0, badA = 0, badB = 0;
    for (let s = 0; s < steps; s++) {
        const { e } = ST.sunAtRow(0, 0, sun[s]), a = sun[s].angRadius;
        if (e > 15 * DEG + a) { above++; if (!(Math.abs(noIR.Fsite[s] - noIR.Flevel[s]) <= 1e-9 * noIR.Flevel[s])) badA++; }
        else if (e < 15 * DEG - a && e > 0) { below++; if (noIR.Fsite[s] !== 0) badB++; }
    }
    ok(above > 100 && below > 20 && badA === 0 && badB === 0, `7: above the rim the floor gets level sunlight (${above} steps), below it none (${below} steps)`);
    // by night: the walls radiate down — the floor's night minimum is warmer than with Ψ forced to 0
    ok(walled.site.min > noIR.site.min + 3, `7: the walls warm the night floor (${walled.site.min.toFixed(1)} vs ${noIR.site.min.toFixed(1)} K with Ψ = 0, the control)`);
    // the night flux is exactly Ψ·ε²σT_g⁴ (no Sun, no scattered light)
    let worst = 0;
    for (let s = 0; s < steps; s++) if (walled.Flevel[s] === 0) {
        const Tg = walled.Tlevel[s], want = walled.psi * THERMAL.emissivity ** 2 * SIGMA_SB * Tg ** 4;
        worst = Math.max(worst, Math.abs(walled.Fsite[s] - want) / want);
    }
    ok(worst < 1e-12, `7: night flux on the floor ≡ Ψ·ε²σT_g⁴ (worst ${worst.toExponential(1)})`);
}

// ── 8. The depth temperature is read from the column's own record ──────────────
ok(south.depth.m > 0.25 && south.depth.m < 0.4 && south.depth.max - south.depth.min < south.site.max - south.site.min,
    `8: 0.3 m down the day's swing is smaller than at the surface (${(south.depth.max - south.depth.min).toFixed(0)} vs ${(south.site.max - south.site.min).toFixed(0)} K)`);

console.log(`mercury-slope-thermal: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
