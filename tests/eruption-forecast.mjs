// eruption-forecast.mjs — gate for js/eruption-forecast.js (eruption
// scenarios: CMEs that have not happened yet) and
// js/flux-rope/sun-rotation-model.js (the rotating Sun the Solar Flux Rope
// Simulator draws). Pure node:
//
//   node tests/eruption-forecast.mjs
//
// Runs on REAL NOAA region rows (tests/fixtures/noaa-regions-2026-11-09.json
// — the production snapshot whose newest day is zero-filled, so the
// carry-forward path is exercised) and on the committed flux-rope WASM.

import { readFileSync } from 'node:fs';
import {
    eruptionSources, expectedEruptions, drawScenario, scenarioSeed, mergeTrain,
    planScenarioEnsemble, flyPredicted, combineScenarioOdds, blendIndependent,
    earthDirectedAt, HORIZON_H, HALF_ANGLE_DEG, SPEED_CLAMP_KMS,
} from '../js/eruption-forecast.js';
import { CME_ASSOCIATION, bandRates } from '../js/cme-outlook.js';
import { regionAt, stonyhurstDriftDegPerDay } from '../js/hero-sun-model.js';
import { donkiToTrainPreset } from '../js/flux-rope-live.js';
import { loadFluxRopeKernel } from '../js/flux-rope-kernel.js';
import {
    sunOrientation, diskPoint, carringtonMeridians, helioDirection, rotationReadout,
    sunFrame, CARRINGTON_SYNODIC_DAYS,
} from '../js/flux-rope/sun-rotation-model.js';
import { ropeFrame } from '../js/flux-rope/view.js';

let failures = 0;
function check(label, ok, detail = '') {
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}

const rows = JSON.parse(readFileSync(new URL('./fixtures/noaa-regions-2026-11-09.json', import.meta.url))).regions;
const NOW = Date.parse('2026-11-09T12:00:00Z');
const DAY = 86400e3, HOUR = 3600e3;

console.log('§1 sources');
const src = eruptionSources(rows, NOW);
check('real rows give sources', src.ok && src.sources.length > 0, src.ok ? `${src.sources.length} regions` : src.reason);
{
    // SWPC zero-fills a new report day for hours: each region then keeps its
    // own last published odds, and the result says from which day.
    let newest = '';
    for (const r of rows) if (String(r.observed_date) > newest) newest = String(r.observed_date);
    const zeroToday = rows.map((r) => (String(r.observed_date) === newest
        ? { ...r, c_flare_probability: 0, m_flare_probability: 0, x_flare_probability: 0 } : r));
    const z = eruptionSources(zeroToday, NOW);
    check('a zero-filled newest day is carried forward, and says from when',
        z.ok && /^\d{4}-\d\d-\d\d$/.test(z.carriedFromDay ?? '') && z.carriedFromDay < newest
        && expectedEruptions(z.sources, { nowMs: NOW }).total > 0, String(z.carriedFromDay));
}
check('refuses with no rows (never a quiet Sun)', eruptionSources([], NOW).reason === 'no-regions');
check('refuses without a clock', eruptionSources(rows, NaN).reason === 'no-time');
{
    const zero = rows.map((r) => ({ ...r, c_flare_probability: 0, m_flare_probability: 0, x_flare_probability: 0 }));
    const z = eruptionSources(zero, NOW);
    check('all-zero odds launch nothing', z.ok && expectedEruptions(z.sources, { nowMs: NOW }).total === 0);
}
const S = src.sources;
{
    const s = S.slice().sort((a, b) => b.pCme24 - a.pCme24)[0];
    const br = bandRates(s.reg);
    check('CME rate = the outlook’s flare rate × its association',
        Math.abs(s.cmePerDay.M - br.M * CME_ASSOCIATION.M) < 1e-12 && Math.abs(s.cmePerDay.X - br.X * CME_ASSOCIATION.X) < 1e-12,
        `AR ${s.region}: ${s.cmePerDay.M.toFixed(3)} M + ${s.cmePerDay.X.toFixed(3)} X per day`);
    const now = regionAt(s.reg, NOW);
    check('a source’s position is where rotation has carried it NOW', s.lonDeg === now.lonDeg && s.latDeg === now.latDeg);
}

console.log('§2 scenario draws');
const seed = scenarioSeed(NOW, 0);
const sc = drawScenario(S, { nowMs: NOW, seed });
check('same seed ⇒ the same future', JSON.stringify(sc) === JSON.stringify(drawScenario(S, { nowMs: NOW, seed })));
check('another roll ⇒ another seed', scenarioSeed(NOW, 1) !== seed && scenarioSeed(NOW + 3 * HOUR, 0) === seed);
{
    // Mean count over many draws ≡ the expected count (Poisson).
    const exp = expectedEruptions(S, { nowMs: NOW });
    let n = 0; const K = 4000;
    let all = [];
    for (let k = 0; k < K; k++) { const ev = drawScenario(S, { nowMs: NOW, seed: 1000 + k }); n += ev.length; if (k < 400) all = all.concat(ev); }
    const mean = n / K, se = Math.sqrt(exp.total / K);
    check('mean drawn count = expected count', Math.abs(mean - exp.total) < 4 * se + 1e-9,
        `${mean.toFixed(3)} vs ${exp.total.toFixed(3)} (±${se.toFixed(3)})`);
    check('P(≥1) = 1 − e^−μ', Math.abs(exp.pAny - (1 - Math.exp(-exp.total))) < 1e-12);
    check('some futures erupt (the fixture is an active day)', all.length > 20, `${all.length} events in 400 draws`);
    check('every event is in the horizon and after now',
        all.every((e) => e.flareMs >= NOW && e.flareMs < NOW + HORIZON_H * HOUR));
    check('the rope leaves 21.5 R☉ after the flare (20.5 R☉ at its speed)',
        all.every((e) => Math.abs((Date.parse(e.timeIso) - e.flareMs) / 1000 - 20.5 * 695700 / e.speedKms) < 2 + 20.5 * 695700 * 0.5 / e.speedKms ** 2 * 1));
    check('speeds inside the clamp', all.every((e) => e.speedKms >= SPEED_CLAMP_KMS[0] && e.speedKms <= SPEED_CLAMP_KMS[1]));
    // THE ROTATION CLAIM: launch longitude is the region's at ITS flare time.
    const bySrc = new Map(S.map((s) => [s.region, s]));
    const worst = Math.max(...all.map((e) => Math.abs(e.lonDeg - regionAt(bySrc.get(e.region).reg, e.flareMs).lonDeg)));
    check('launched from where rotation carried the region at launch', worst <= 0.05 + 1e-9, `worst ${worst.toFixed(3)}°`);
    // Negative control: today's longitude instead — later launches are off by the drift.
    const late = all.filter((e) => e.flareMs - NOW > 2 * DAY);
    const worstFrozen = late.length ? Math.max(...late.map((e) => Math.abs(e.lonDeg - bySrc.get(e.region).lonDeg))) : 0;
    check('control: a Sun that does not rotate is > 20° wrong two days out', late.length > 0 && worstFrozen > 20,
        `${worstFrozen.toFixed(1)}° (drift ${stonyhurstDriftDegPerDay(15).toFixed(2)}°/day)`);
    check('nothing launches from behind the limb', all.every((e) => Math.abs(e.lonDeg) <= 90));
    check('Earth-directed is the cone rule', all.every((e) => e.earthDirected === earthDirectedAt(e.latDeg, e.lonDeg))
        && earthDirectedAt(0, HALF_ANGLE_DEG) && !earthDirectedAt(10, HALF_ANGLE_DEG));
    check('every event is marked predicted and names its region and class',
        all.every((e) => e.predicted === true && e.region && (e.band === 'M' || e.band === 'X') && /^pred-/.test(e.id)));
    // Stable as the clock advances: later now ⇒ the same events minus the passed ones.
    const a = drawScenario(S, { nowMs: NOW, seed: 1007, horizonH: 72 });
    const b = drawScenario(S, { nowMs: NOW + 6 * HOUR, seed: 1007, horizonH: 66 });
    const keep = a.filter((e) => e.flareMs >= NOW + 6 * HOUR).map((e) => e.id).join();
    check('a future does not reshuffle as the clock advances', keep === b.map((e) => e.id).join(), `${a.length} → ${b.length} events`);
    // Adding a region leaves the others' draws alone.
    const fewer = drawScenario(S.slice(1), { nowMs: NOW, seed: 1007 }).map((e) => e.id).join();
    check('streams are per region', fewer === a.filter((e) => e.region !== S[0].region).map((e) => e.id).join());
}

console.log('§3 the train');
{
    const cat = [1, 2, 3, 4].map((i) => ({ id: `c${i}`, timeIso: new Date(NOW - i * 5 * HOUR).toISOString(), speedKms: 800, latDeg: 0, lonDeg: 0, halfAngleDeg: 35, earthDirected: true }));
    const many = drawScenario(S.map((s) => ({ ...s, cmePerDay: { M: 3, X: 1 } })), { nowMs: NOW, seed: 5 });
    const m = mergeTrain(cat, many, 6);
    check('catalogued CMEs are never displaced', m.cmes.slice(0, 4).every((c, i) => c.id === cat[i].id) && m.cmes.length === 6);
    check('what is not drawn is counted', m.predictedShown === 2 && m.predictedDropped === many.length - 2);
    const preset = donkiToTrainPreset(m.cmes);
    check('predicted ropes come after every catalogued one', preset.cmes.slice(0, 4).every((c) => !c.predicted) && preset.cmes.slice(4).every((c) => c.predicted));
    check('a predicted CME is seeded exactly like a catalogued one at the same place',
        JSON.stringify(donkiToTrainPreset([{ ...m.cmes[4], predicted: undefined }]).ropes) === JSON.stringify(donkiToTrainPreset([m.cmes[4]]).ropes));
}

console.log('§4 odds over many futures (committed kernel)');
{
    const kernel = await loadFluxRopeKernel(readFileSync(new URL('../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url)));
    const hit = flyPredicted(kernel, [{ id: 'p', predicted: true, timeIso: new Date(NOW).toISOString(), speedKms: 1200, latDeg: 0, lonDeg: 0, halfAngleDeg: 40, earthDirected: true }]);
    const miss = flyPredicted(kernel, [{ id: 'q', predicted: true, timeIso: new Date(NOW).toISOString(), speedKms: 1200, latDeg: 0, lonDeg: 88, halfAngleDeg: 40, earthDirected: false }]);
    check('a head-on predicted CME mostly hits, a limb one mostly misses', hit.pHit > 0.4 && miss.pHit < 0.05,
        `${hit.pHit.toFixed(2)} vs ${miss.pHit.toFixed(2)}`);
    const plan = planScenarioEnsemble(S, { nowMs: NOW, seed: 7, draws: 60, maxFlown: 8 });
    const res = plan.flown.map((c, i) => flyPredicted(kernel, c, { seed: i + 1, members: 32 }));
    const odds = combineScenarioOdds(plan, res);
    check('odds are probabilities, ordered hit ≥ Bz<−10 is not required but ≤ P(any launch)',
        odds.pHit >= 0 && odds.pHit <= odds.pAnyLaunch + 1e-12 && odds.p10 <= odds.pAnyLaunch + 1e-12,
        `launch ${odds.pAnyLaunch.toFixed(2)} · hit ${odds.pHit.toFixed(3)} · Bz ${odds.p10.toFixed(3)}`);
    check('empty futures count as zero', combineScenarioOdds({ draws: 10, nonEmpty: 0, flown: [] }, []).pHit === 0);
    check('a quiet Sun plans nothing to fly',
        planScenarioEnsemble(S.map((s) => ({ ...s, cmePerDay: { M: 0, X: 0 } })), { nowMs: NOW }).nonEmpty === 0);
}
{
    const near = (a, b) => Math.abs(a - b) < 1e-12;
    check('blend: independent union, the ends unchanged', near(blendIndependent(0.2, 0.1), 0.28)
        && near(blendIndependent(0.3, 0), 0.3) && near(blendIndependent(0, 0.4), 0.4)
        && near(blendIndependent(NaN, 0.4), 0.4) && blendIndependent(1, 0.5) === 1);
}

console.log('§5 the rotating Sun');
{
    const t0 = Date.parse('2026-12-24T00:00:00Z');
    const a = sunOrientation(t0), b = sunOrientation(t0 + DAY);
    const d = ((b.l0Deg - a.l0Deg + 540) % 360) - 180;
    check('the central meridian’s Carrington longitude falls one grid turn per 27.2753 d',
        Math.abs(d + 360 / CARRINGTON_SYNODIC_DAYS) < 0.15, `${d.toFixed(3)}°/day`);
    check('B0 is inside ±7.25°', Math.abs(a.b0Deg) <= 7.26);
    const m = carringtonMeridians(a.l0Deg);
    check('the meridian at L0 is the central one', Math.abs(carringtonMeridians(a.l0Deg, 360)[0].stonyLonDeg - ((-a.l0Deg + 540) % 360 - 180)) < 1e-9 && m.length === 12);
    const c = diskPoint(a.b0Deg, 0, a.b0Deg);
    check('the sub-Earth point is the disc centre', Math.abs(c.x) < 1e-12 && Math.abs(c.y) < 1e-12 && Math.abs(c.z - 1) < 1e-12);
    check('west is to the right, north up, the far side hidden',
        diskPoint(0, 60, 0).x > 0 && diskPoint(40, 0, 0).y > 0 && !diskPoint(0, 120, 0).visible);
    const p = diskPoint(23, -41, 5);
    check('disc points are on the unit sphere', Math.abs(p.x ** 2 + p.y ** 2 + p.z ** 2 - 1) < 1e-12);
    // The 3-D direction IS the rope frame's launch direction (no conversion).
    const f = ropeFrame(37, -12, 0), h = helioDirection(-12, 37);
    check('a region’s direction ≡ the rope frame’s eDir', f.eDir.every((v, i) => Math.abs(v - h[i]) < 1e-12));
    const eq = rotationReadout(0), hi = rotationReadout(45);
    check('differential rotation: the equator turns faster', eq.siderealDays < hi.siderealDays && eq.siderealDays > 24 && eq.siderealDays < 26,
        `${eq.siderealDays.toFixed(2)} d at 0°, ${hi.siderealDays.toFixed(2)} d at 45°`);
    check('seen from Earth = sidereal − Earth’s orbit', Math.abs(eq.siderealDegPerDay - eq.synodicDegPerDay - 360 / 365.2564) < 1e-9);
    check('the equator keeps pace with the Carrington grid, 45° falls behind it',
        Math.abs(eq.vsGridDegPerDay) < 0.05 && hi.vsGridDegPerDay < -1,
        `${eq.vsGridDegPerDay.toFixed(3)} and ${hi.vsGridDegPerDay.toFixed(2)}°/day`);
    const reg = S[0].reg;
    const f0 = sunFrame([reg], NOW), f1 = sunFrame([reg], NOW + DAY);
    const moved = ((f1.regions[0].lonDeg - f0.regions[0].lonDeg + 540) % 360) - 180;
    check('a region in the frame moves west at its latitude’s rate',
        Math.abs(moved - stonyhurstDriftDegPerDay(reg.latDeg)) < 1e-9, `${moved.toFixed(2)}°/day at ${reg.latDeg}°`);
    check('control: it is not the grid’s rate', Math.abs(moved - 360 / CARRINGTON_SYNODIC_DAYS) > 0.01);
    check('odds ride the frame', sunFrame([reg], NOW, new Map([[reg.region, 0.3]])).regions[0].pCme24 === 0.3);
}

if (failures) { console.error(`\n${failures} FAILED`); process.exit(1); }
console.log('\neruption-forecast: all checks passed');
