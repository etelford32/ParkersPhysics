/**
 * tests/chicxulub-witness.mjs — "Stand there" (js/chicxulub/witness.js): what one person at one place would see, feel
 * and hear. Plain node, ~10 s. Each claim that could be wrong while looking right carries a negative control.
 */
import fs from 'node:fs';
import * as W from '../js/chicxulub/witness.js';
import * as M from '../js/chicxulub/impact-model.js';
import * as R from '../js/chicxulub/reconstruct.js';
import * as SM from '../js/chicxulub/scene-model.js';
import * as Q from '../js/chicxulub/seismic.js';
import * as AT from '../js/chicxulub/atmosphere.js';
import * as GL from '../js/chicxulub/glow.js';
import { gainsFor, MIX } from '../js/chicxulub/stage-sound.js';
import { markRows, halfWidth } from '../js/chicxulub/marks.js';

let checks = 0, failed = 0;
const ok = (c, m) => { checks++; if (!c) { failed++; console.log(`  ✗ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✓ ${m}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, rel = (a, b) => Math.abs(a / b - 1);
const section = (s) => console.log(`\n${s}`);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const RAD = Math.PI / 180, RE = M.R_EARTH / 1000, MU = 398600.4418;
const b = R.reconstructImpactor({ scenario: 'asteroid' });
const fwd = M.forward({ diameterKm: b.diameterKm.med, speedKms: b.speedKms.med, angleDeg: b.angleDeg.med, density: b.density.med });
const tl = SM.timeline(fwd, { fromAzimuthDeg: 45 }), quake = Q.impactQuake(fwd, { sourceDurationS: tl.formS }), dust = AT.dustModel(), cloud = W.debrisCloud();
const tanis = W.placeOf('tanis'), gulf = W.placeOf('gulf'), india = W.placeOf('deccan'), hourOf = (k) => W.HOURS.find((h) => h.key === k).hour;
const stories = new Map(), story = (p, h) => { const k = `${p}|${h}`; if (!stories.has(k)) stories.set(k, W.witness(p, { hour: hourOf(h), tl, quake, dust, cloud })); return stories.get(k); };

section('1. an independent check: the times DePalma et al. 2019 worked out for Tanis');
{
    const P = W.TANIS_PAPER, s = story('tanis', 'midday'), m = (x) => x / 60;
    ok(P.verified === true && P.pMin === 6 && P.sMin === 10 && P.rayleighMin === 13 && P.debrisTopMin.join() === '13,25', 'the paper\'s numbers, as read in the paper');
    ok(near(m(s.w.pS), P.pMin, 0.6) && near(m(s.w.sS), P.sMin, 0.6) && near(m(s.w.arrivalS), P.rayleighMin, 1), `P, S, surface waves at ${m(s.w.pS).toFixed(1)}, ${m(s.w.sS).toFixed(1)}, ${m(s.w.arrivalS).toFixed(1)} min against 6, 10, 13`);
    ok(near(m(s.pulse.startS), 13, 0.5) && near(m(s.pulse.endS), 25, 0.5), `rock reaches the top of the air ${m(s.pulse.startS).toFixed(1)}–${m(s.pulse.endS).toFixed(1)} min against 13–25`);
    const g = story('gulf', 'midday'); ok(!near(m(g.w.pS), 6, 0.6) && !near(m(g.pulse.startS), 13, 0.5), 'negative control: another place does not match the paper');
    ok(near(tanis.rKm, P.distanceKm, 60), `Tanis stands ${Math.round(tanis.rKm)} km away on the plate model; the paper says ~3,050`);
    ok(s.beads.firstS > s.pulse.startS && m(s.beads.p90S) < 6 * 60 && m(s.beads.halfS) > 45 && m(s.beads.halfS) < 130, `half of the beads are down ${(m(s.beads.halfS) / 60).toFixed(1)} h after impact (the paper: most within an hour or two)`);
}

section('2. the rock overhead');
{
    // every launch lands where it was sent: the closed form against the page's exact ballistic flight, both ways round
    let worst = 0; for (const [phi, g] of [[0.2, 30], [0.47, 45], [1.2, 60], [2.25, 40]]) { worst = Math.max(worst, rel(W.launchSpeed(phi, g * RAD) * 1000, M.ballisticFlight(phi * M.R_EARTH, { elevDeg: g }).speed)); }
    ok(worst < 1e-3, `launchSpeed is the page's own ballistic launch speed (worst ${(worst * 100).toFixed(3)} %)`);
    // the ellipse against a straight numerical integration of gravity
    const p = cloud.paths.find((q) => near(q.phi, 0.47, 0.01) && q.g > 0.8), t1 = p.flightS * 0.63; let x = [0, 0, RE], v = [p.v * Math.cos(p.g), 0, p.v * Math.sin(p.g)];
    const acc = (q) => { const r = Math.hypot(...q); return q.map((c) => -MU * c / r ** 3); }, n = 4000, dt = t1 / n;
    for (let i = 0; i < n; i++) { const a = acc(x); for (let k = 0; k < 3; k++) v[k] += a[k] * dt / 2; for (let k = 0; k < 3; k++) x[k] += v[k] * dt; const c = acc(x); for (let k = 0; k < 3; k++) v[k] += c[k] * dt / 2; }
    const w = cloud.where(p, t1); ok(near(w.hKm, Math.hypot(...x) - RE, 0.5) && near(w.theta * RE, Math.atan2(x[0], x[2]) * RE, 0.5), 'where a rock is on its ellipse matches a numerical integration to half a kilometre');
    ok(cloud.where(p, 0) === null && cloud.where(p, p.flightS + 1) === null, 'before launch and after landing it is not in the cloud');
    ok(rel(cloud.totalKg, GL.LAYER_KG_M2 * 4 * Math.PI * M.R_EARTH ** 2) < 1e-12 && rel(cloud.paths.reduce((a, q) => a + q.kg, 0), cloud.totalKg) < 1e-9, 'the cloud is exactly the worldwide 3 mm layer');
    for (const t of [200, 1500, 9000]) ok(rel(cloud.at(t).massOnGrid(), cloud.aloftKg) < 1e-9, `no rock is lost on the grid at ${t} s`);
    const aloft = [200, 1500, 9000, 40000].map((t) => cloud.at(t).aloftKg); ok(aloft.every((a, i) => i === 0 || a < aloft[i - 1]) && aloft[0] > 0.98 * cloud.totalKg, 'it empties as the rock lands');
    // opaque many times over, and the answer does not hang on how much there is
    const sunTau = (c, h, t) => { const s = W.sunAt(tanis, h, t), F = W.frameOf(tanis); return s.altDeg > 0 ? c.at(t).tau(F.at(), F.dir(W.dirOf(tanis, s.azDeg, s.altDeg))) : 0; };
    const out = (f, h = 12) => { const c = W.debrisCloud({ kgM2: GL.LAYER_KG_M2 * f }); let left = 1, at = null; for (let t = 30; t < 5000; t += 5) { const s = W.sunAt(tanis, h, t), q = W.sunThrough(c.at(t), tanis, W.dirOf(tanis, s.azDeg, s.altDeg)); left = Math.min(left, q); if (at == null && q < 0.01) at = t; } return { at, left }; };
    const thick = sunTau(cloud, 12, 400); ok(thick > 40 && thick < 120, `in front of the midday Sun at Tanis the rock is ${Math.round(thick)} times what would dim it by two thirds`);
    const full = out(1).at, tenth = out(0.1), hundredth = out(0.01);
    ok(near(full, 306, 25), `the midday Sun is gone at Tanis ${(full / 60).toFixed(1)} min after impact`);
    ok(tenth.at != null && tenth.at - full < 60, `with a tenth of the rock it still goes, ${tenth.at - full} s later`);
    ok(hundredth.at === null && hundredth.left > 0.3 && hundredth.left < 0.7, `negative control: with a hundredth it does not; ${(hundredth.left * 100).toFixed(0)} % of it stays (the page first said it would go)`);
    const s = story('tanis', 'midday'); ok(near(s.sunGoneS, full, 6) && s.sunGoneS < s.w.pS, 'so at midday the dark comes before the first tremor');
    ok(story('tanis', 'evening').sunGoneS > 2 * full, 'and near sunset, with the Sun low in the west, much later');
}

section('3. where things are: the horizon, the Sun, the glowing layer');
{
    // hiddenBelowKm against a sight-line walked along the ground
    const hid = (rKm) => { const d = rKm / RE; for (let h = 0; h < 5000; h += 0.25) { const top = [Math.sin(d) * (RE + h), Math.cos(d) * (RE + h)]; if (top[1] >= RE) return h; } return Infinity; };
    ok(near(W.hiddenBelowKm(994), hid(994), 0.3) && near(W.hiddenBelowKm(3019), hid(3019), 0.3) && W.hiddenBelowKm(14339) === Infinity, `the Earth hides the first ${W.hiddenBelowKm(3019).toFixed(0)} km above the crater from Tanis`);
    for (const p of W.PLACES) { const F = W.frameOf(p), dot = (a, c) => a.reduce((s, x, i) => s + x * c[i], 0); ok(near(dot(F.up, F.to), 0, 1e-12) && near(dot(F.up, F.right), 0, 1e-12) && near(dot(F.to, F.to), 1, 1e-12), `${p.key}: a square frame`); ok(W.dirOf(p, p.toCraterDeg + 90, 0)[1] > 0.999, `${p.key}: a quarter turn clockwise from the crater is to the right`); }
    ok(near(W.bearing(0, 0, 10, 0), 0, 1e-9) && near(W.bearing(0, 0, 0, 10), 90, 1e-9) && near(tanis.toCraterDeg, 180, 25) && gulf.toCraterDeg > 60 && gulf.toCraterDeg < 130, 'Tanis looks south to the crater, the Gulf shore east');
    const noon = (p) => { let best = -90; for (let h = 0; h < 24; h += 0.02) best = Math.max(best, W.sunAt(p, h).altDeg); return best; };
    ok(near(noon(tanis), 90 - (tanis.latDeg - W.declinationDeg()), 0.01), 'the highest Sun stands at 90° − latitude + declination'); ok(W.sunAt(tanis, 18.4).azDeg > 240 && W.sunAt(tanis, 8).azDeg < 120, 'evening Sun in the west, morning Sun in the east');
    const z = W.shellPoint(tanis, 90, 0); ok(near(z.rKm, tanis.rKm, 1e-6) && near(z.slantKm, GL.GLOW.shellKm, 1e-6) && near(z.slant, 1, 1e-9), 'straight up the glowing layer is 70 km away and above you');
    const h0 = W.shellPoint(tanis, 0, 0), h1 = W.shellPoint(tanis, 0, 180), reach = Math.acos(RE / (RE + GL.GLOW.shellKm)) * RE; ok(near(h0.rKm, tanis.rKm - reach, 0.01) && near(h1.rKm, tanis.rKm + reach, 0.01), `at the horizon it is ${Math.round(reach)} km nearer the crater, or farther from it`);
}

section('4. light and heat');
{
    ok(near(W.lumensPerWatt(5778), 93, 3) && W.lumensPerWatt(1600) > 0.12 && W.lumensPerWatt(1600) < 0.3, `the eye gets ${W.lumensPerWatt(1600).toFixed(2)} lumens from a watt at 1,600 K, ${W.lumensPerWatt(5778).toFixed(0)} from sunlight`);
    ok(near(W.lumensPerWatt(5778) / W.lumensPerWatt(1600), 500, 120), 'the page\'s "a five-hundredth of the light"');
    const s = story('tanis', 'midday'), pk = W.groundHeat(tanis.rKm, s.pulse.peakS); ok(near(pk.loWm2, 5000, 150) && near(pk.hiWm2, 15000, 450), 'at Tanis the peak heat is the published 5–15 kW/m²');
    ok(W.groundHeat(india.rKm, story('deccan', 'midday').pulse.peakS).hiWm2 < 1000, 'and in India less than sunlight');
    // an even layer must light the ground with exactly its own flux: the slant factor redistributes light, it makes none
    const t = s.pulse.peakS, lux = W.glowLux(tanis, t), flat = pk.midWm2 * W.lumensPerWatt(GL.GLOW.spheruleK); ok(rel(lux, flat) < 0.12, `the burning sky gives ${Math.round(lux)} lux, ${Math.round(flat)} if it were even`);
    const noon = s.at(-1).lux, burn = s.at(t); ok(noon > 60000 && noon < 130000 && burn.lux < 0.03 * noon && burn.cloud < 5, `noon is ${Math.round(noon)} lux; under the burning sky ${Math.round(burn.lux)}`);
    ok(s.at(s.beads.halfS).lux < 1e-3, 'when the glow is over there is no light at all');
    // day and night: the same rock, unseen under a high Sun, a lamp at night
    const n = story('tanis', 'night'); let day = 0, night = 0; for (let q = 100; q < 760; q += 60) { day = Math.max(day, s.at(q).cloud / Math.max(1, s.at(q).clearLux)); night = Math.max(night, n.at(q).cloud); }
    ok(day < 0.03 && night > 300 && night < 5000, `by day the rock adds ${(day * 100).toFixed(1)} % to the light, at night it is up to ${Math.round(night)} lux where the stars gave ${W.STARS.lux}`);
    // negative control: put the night's Sun straight under your feet and the Earth's shadow takes the light away
    const v = W.cloudLux(W.cloudView(cloud.at(300), tanis, [0, 0, -1])).lux; ok(v < 0.2 * W.cloudLux(W.cloudView(cloud.at(300), tanis, W.dirOf(tanis, W.sunAt(tanis, 23).azDeg, W.sunAt(tanis, 23).altDeg))).lux, `negative control: with the Sun under your feet ${v.toFixed(1)} lux`);
    ok(W.PLACES.map((p) => W.fireballSeen(tl, p, 60).visible).join() === 'false,true,false', 'the fireball clears the horizon at the Gulf shore only');
    const f = W.fireballSeen(tl, gulf, 60); ok(near(f.topDeg, Math.atan2(f.radiusKm - (1 - Math.cos(gulf.arcDeg * RAD)) * RE, RE * Math.sin(gulf.arcDeg * RAD)) / RAD, 1e-9) && f.share > 0 && f.share < 1, `${f.topDeg.toFixed(1)}° of it stand above the sea`);
    ok(W.eyeGain(10) > W.eyeGain(1000) && near((W.eyeGain(6) * 6) / (W.eyeGain(60000) * 60000), 1 / 12, 0.02), 'ten thousand times less light is drawn twelve times darker');
}

section('5. the fall through the air');
{
    const mu = AT.AIR.viscosity, rho = W.FALL.density, stokes = (d) => rho * 9.80665 * (d / 1000) ** 2 / (18 * mu), newton = (d) => Math.sqrt(4 * 9.80665 * d / 1000 * rho / (3 * 0.44 * AT.airDensity(0)));
    ok(rel(W.terminalSpeed(0.01), stokes(0.01)) < 0.02 && rel(W.terminalSpeed(60), newton(60)) < 0.01, 'dust sinks by Stokes\'s law, a fist-sized lump by the constant-drag law');
    ok(stokes(1) / W.terminalSpeed(1) > 5, 'negative control: Stokes\'s law is many times too fast for a millimetre bead'); ok(W.terminalSpeed(1, 60000) > 3 * W.terminalSpeed(1), 'thin air holds it less');
    ok(near(W.fallThroughAir(3) / 60, 22, 3) && near(W.fallThroughAir(0.3) / 3600, 3.7, 0.6), `3 mm beads take ${(W.fallThroughAir(3) / 60).toFixed(0)} min, 0.3 mm ones ${(W.fallThroughAir(0.3) / 3600).toFixed(1)} h; without air both would take 2 min`);
    for (const p of W.PLACES) {
        const f = story(p.key, 'midday').beads; let sum = 0, gap = false, seen = [], n = 6000, dt = (f.lastS - f.firstS) / n; for (let i = 0; i < n; i++) sum += f.at(f.firstS + (i + 0.5) * dt).kgM2S * dt;
        ok(rel(sum, f.kgM2) < 1e-3 && rel(f.at(f.lastS + 1).downKgM2, f.kgM2) < 1e-9, `${p.key}: everything that arrives lands (${f.depthMm.toFixed(0)} mm)`);
        for (let i = 0; i <= 80; i++) seen.push(f.at(f.p10S + (f.p90S - f.p10S) * i / 80).kgM2S); for (let i = 1; i < 80; i++) if (seen[i] < 0.6 * Math.min(Math.max(...seen.slice(0, i)), Math.max(...seen.slice(i + 1)))) gap = true;
        ok(!gap, `${p.key}: it falls without breaks (nine sizes of bead came down in nine separate showers)`);
    }
    const mm = W.PLACES.map((p) => story(p.key, 'midday').beads.depthMm); ok(near(mm[2], 3, 0.2) && mm[0] > 3 * mm[2] && mm[1] > 10 * mm[0], `far away it is the worldwide 3 mm layer, nearer the crater its blanket: ${mm.map((x) => Math.round(x)).join(', ')} mm`);
}

section('6. shaking, blast, water');
{
    const s = story('tanis', 'midday'), w = s.w; ok(W.shakeAt(w, w.pS - 1).velocityMs === 0 && W.shakeAt(w, w.pS + 20).waves === 'P' && W.shakeAt(w, w.sS + 20).waves === 'S' && W.shakeAt(w, w.arrivalS + w.trainS / 2).waves === 'surface', 'still, then P, S and surface waves in order');
    ok(rel(W.shakeAt(w, w.arrivalS + w.trainS / 2).velocityMs, w.velocityMs) < 1e-9, 'the strongest is seismic.js\'s own number');
    ok(W.treesDown(20) === 0 && near(W.treesDown(40), 0.3, 1e-9) && near(W.treesDown(62), 0.9, 1e-9) && W.treesDown(200) === 1, 'trees: 30 % at 40 m/s, 90 % at 62');
    ok(s.blast.at(s.blast.arrivalS - 1).windMs === 0 && rel(s.blast.at(s.blast.arrivalS).overpressurePa, s.blast.overpressurePa) < 1e-9 && s.blast.at(s.blast.arrivalS + s.blast.lastS + 1).overpressurePa === 0, `the blast comes at ${(s.blast.arrivalS / 3600).toFixed(2)} h, all at once, and passes`);
    let top = 0, peaks = 0, prev = 0, up = true; for (let t = 0; t < 4 * 3600; t += 10) { const m = W.waterAt(tanis, w, t).m; top = Math.max(top, m); if (m < prev && up && prev > 1) { peaks++; up = false; } if (m > prev) up = true; prev = m; }
    ok(near(top, W.TANIS_PAPER.runupM, 0.02) && peaks === W.TANIS_PAPER.surges, `the river comes up ${top.toFixed(1)} m, ${peaks} times`);
    const row = JSON.parse(read('data/chicxulub/tsunami-66.json')), G = W.GULF_ROW, near0 = row.runup.sites.filter((r) => r[0] === 0 && r[12] === 0).find((r) => r[1] === G.shoreDeg && r[2] === G.bearingRun);
    ok(near0 && near0[5] === G.rKm && near0[7] === G.runupM && near0[8] === G.inlandKm && near0[9] === G.depthM && near0[10] === G.flowMs && near0[11] === G.floodMin && row.meta.bearingShiftDeg === G.runBearingShiftDeg, 'the Gulf shore is a row of the tsunami run, number for number');
    ok(W.waterAt(gulf, w, G.floodMin * 60 - 1).m === 0 && W.waterAt(gulf, w, 3 * 3600).m === G.depthM, 'dry until the run floods it, then as deep as the run says');
}

section('7. the story and its clock, at every place and hour');
for (const p of W.PLACES) for (const h of W.HOURS) {
    const s = story(p.key, h.key), E = s.events, ids = E.map((e) => e.id), K = s.clock, k = `${p.key} ${h.key}`;
    ok(E.every((e, i) => Number.isFinite(e.t) && (i === 0 || e.t >= E[i - 1].t)) && new Set(ids).size === ids.length && ids[0] === 'impact' && E.length >= 9, `${k}: ${E.length} events in order`);
    ok(E.every((e) => e.title && e.label && e.text.length > 40 && !/NaN|undefined|null|Infinity/.test(`${e.title}${e.text}`)), `${k}: no hole in the words`);
    ok(ids.includes('sunout') === (s.sun0.altDeg > -0.8 && s.sunGoneS != null) && ids.includes('fire') === (p.key === 'gulf') && ids.includes('surge') === (p.key === 'tanis') && ids.includes('sea') === (p.key === 'gulf'), `${k}: only what can happen here`);
    let mono = true, inv = 0, prev = -1e9; for (let i = 0; i <= 400; i++) { const t = K.time(i / 400); if (t <= prev) mono = false; prev = t; inv = Math.max(inv, Math.abs(K.slider(t) - i / 400)); }
    ok(mono && inv < 1e-6 && K.time(0) === -W.LEAD_S && near(K.time(1), s.endS, 1e-6), `${k}: the clock runs one way and inverts`);
    const at = E.map((e) => K.slider(e.t)); ok(at.every((x, i) => i === 0 || x - at[i - 1] > 0.018 || E[i].t - E[i - 1].t < 2) && s.endS > E[E.length - 1].t, `${k}: every event gets its share of the slider`);
    ok(W.eventAt(s, -5).id === 'before' && W.eventAt(s, E[3].t + 0.01).id === E[3].id && W.eventAt(s, 1e9).id === E[E.length - 1].id, `${k}: the right words at the right time`);
}
ok(new Set(W.HOURS.map((h) => Math.round(story('tanis', h.key).sunGoneS ?? 0))).size === 4, 'the hour changes when the Sun goes');

{ const say = (h) => story('tanis', h).events.find((e) => e.id === 'sunout').text; ok(/day turns to night/.test(say('midday')) && /already glowing/.test(say('evening')), 'the Sun goes out into darkness at midday, into a glowing sky in the evening'); }

section('8. what it sounds like');
{
    const s = story('tanis', 'midday'), a = s.at(10), sky = s.at(1290), hail = s.at(s.beads.halfS), hit = s.at(s.blast.arrivalS + 1);
    ok(['rumble', 'beads', 'blast', 'wind', 'water'].every((k) => a.sound[k] === 0), 'ten seconds after the impact there is nothing to hear');
    ok(s.at(1290).heat.midWm2 > 1000 && sky.sound.beads === 0 && sky.sound.blast === 0 && sky.sound.wind === 0, 'nor from the burning sky');
    ok(hail.sound.beads > 0.4 && hit.sound.blast > 0.4 && s.at(s.blast.arrivalS - 1).sound.blast === 0, 'the beads and, hours late, the blast');
    const calm = gainsFor(a.sound, 'river'), storm = gainsFor(hit.sound, 'river'); ok(calm.rumble === 0 && calm.beads === 0 && calm.wind === 0 && calm.river > 0 && calm.surf === 0 && gainsFor(a.sound, 'shore').surf > 0, 'before anything arrives one hears the place: a river, or surf'); ok(storm.wind > 0.1 && storm.breeze < calm.breeze, 'the blast wind drowns the breeze');
    ok(Object.values(gainsFor({ rumble: 1, beads: 1, blast: 1, wind: 1, water: 1 }, 'shore')).slice(0, 6).every((g) => g >= 0 && g <= 1.3) && MIX.master < 1, 'no layer can run away');
    ok(gainsFor(hail.sound, 'shore', { under: true }).beads < 0.2 * gainsFor(hail.sound, 'shore').beads, 'under water the beads are gone');
}

section('9. the drawing computes nothing, and the page says what is what');
{
    const src = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    for (const f of ['js/chicxulub/stage-ground.js', 'js/chicxulub/stage-sound.js', 'js/chicxulub/stand.js']) ok(!/from '[^']*(impact-model|reconstruct|seismic|atmosphere|tsunami|dust-column|dust-zonal)\.js'/.test(src(f)), `${f} asks witness.js, not the physics`);
    ok(!/\bdocument\.|\bwindow\.|fetch\(|Date\.now|performance\./.test(src('js/chicxulub/witness.js')), 'witness.js is pure');
    const html = read('chicxulub.html').replace(/\s+/g, ' ');
    for (const t of ['this page\'s own calculation', 'The sound is synthesised', 'What is invented:', '5 to 15 kW/m²', 'With a tenth of the rock the midday Sun would still go out; with a hundredth it would only be dimmed by half', `one size of grain (${W.CLOUD.grainMm} mm)`, 'the hour is not, so it is yours to choose', 'would be nothing to see']) ok(html.includes(t), `the page says: ${t}`);
    ok(W.GROUND_HEAT.verified === 'search' && W.CLOUD.verified === false && W.SURGE.verified === false && W.LOUD.verified === false && W.EYE.verified === false, 'what is not checked is marked so');
}
section('10. the marks under the sliders (marks.js)');
{
    const ev = SM.timelineEvents(tl).map((e) => ({ id: e.id, label: e.label, x: e.slider })), clash = (list, rows) => { let n = 0; for (const a of list) for (const c of list) if (a.id < c.id && rows.get(a.id) >= 0 && rows.get(a.id) === rows.get(c.id) && Math.abs(a.x - c.x) < halfWidth(a.label) + halfWidth(c.label)) n++; return n; };
    for (const w of [330, 700, 1360]) { const at = ev.map((e) => ({ ...e, x: e.x * w })), r = markRows(at, w, ['contact', 'dark']); ok(clash(at, r) === 0 && r.get('contact') >= 0 && r.get('dark') >= 0, `${w} px: no two labels meet and the turning points keep theirs (${[...r.values()].filter((x) => x >= 0).length} of ${ev.length} named)`); }
    const flat = new Map(ev.map((e) => [e.id, 0])); ok(clash(ev.map((e) => ({ ...e, x: e.x * 330 })), flat) > 2, 'negative control: all in one row they run into each other on a phone');
}
console.log(`\n${checks - failed}/${checks} checks passed`); process.exit(failed ? 1 : 0);
