// Gate for the Galaxy Map's MEASURED spiral arms (js/galaxy-arms.js over
// js/galaxy-arms-data.js, baked from Reid et al. 2019 by
// scripts/build-galaxy-arms.py).
//
//   node tests/galaxy-arms.mjs
//
// The checks are consequences, not copies:
//   1. the table as baked (shape; the arm table's own source counts);
//   2. the published spirals, in the map's frame, are tangent to the Sun's
//      sightline at the longitudes the PAPER lists (its column 3) — with the
//      winding mirrored (the map's old sense) as the negative control;
//   3. the parallax sources fall on the arm the authors assign them to — same
//      control;
//   4. the two joins are not arbitrary: the Outer arm's own fitted spiral,
//      wound on one turn, arrives at Norma; both joins' pitch angles match the
//      measured pitch next to them;
//   5. no two arms cross;
//   6. the generated GLSL, transliterated back to JS, is armsAt();
//   7. the particle sampler puts points on the ridges, mostly on measured or
//      joined stretches;
//   8. the page reads this module and the bake is not stale in shape.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REID2019 } from '../js/galaxy-arms-data.js';
import {
    ARM_SEGMENTS, ARM_CHAINS, MASERS, RULES, LY_PER_KPC, SUN_R, GALAXY_ARMS_GLSL,
    publishedRadiusKpc, tangencyLongitude, armsAt, sampleArm, segmentRadius, segmentWidth, ridgePoint,
} from '../js/galaxy-arms.js';

const page = readFileSync(new URL('../galactic-map.html', import.meta.url), 'utf8');
const RAD = Math.PI / 180;
let n = 0;
const ok = (name) => { n++; console.log('  ok  ' + name); };
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
// seeded generator, so the gate is the same every run
const rng = (seed) => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

// 1 ─ the table
{
    assert.equal(REID2019.r0Kpc, 8.15);
    assert.deepEqual(REID2019.arms.map(a => a.name), ['3-kpc(N)', 'Norma', 'Sct-Cen', 'Sgr-Car', 'Local', 'Perseus', 'Outer']);
    assert.equal(REID2019.masers.length, 199);
    const count = (code) => REID2019.masers.filter(m => m[5] === code).length;
    // the arm table's own N for the arms whose sources were all kept
    for (const [code, name] of [['Per', 'Perseus'], ['Loc', 'Local'], ['Out', 'Outer']]) {
        assert.equal(count(code), REID2019.arms.find(a => a.name === name).n, name + ' source count');
    }
    for (const m of REID2019.masers) assert.ok(m[3] > 0 && m[4] > 0 && m[1] >= 0 && m[1] < 360 && Math.abs(m[2]) < 25);   // Orion is at b = −19°
    assert.match(REID2019.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Math.abs(LY_PER_KPC / 3261.56 - 1) < 0.005, 'the map\'s scale is within 0.5 % of a kiloparsec');
    ok(`table: 7 arms, ${REID2019.masers.length} parallax sources; the arm table's source counts hold`);
}

// 2 ─ tangencies
{
    const mirrored = (name) => {          // the old winding sense: R grows with β
        let best = 360;
        for (let b = -1; b >= -170; b -= 0.02) {
            const R = publishedRadiusKpc(name, -b), x = R * Math.cos(b * RAD), z = R * Math.sin(b * RAD);
            let l = Math.atan2(z, REID2019.r0Kpc - x) / RAD; if (l < 0) l += 360;
            if (l < best) best = l;
        }
        return best;
    };
    let worst = 0, worstMirror = Infinity;
    for (const a of REID2019.arms) {
        if (a.tangencyDeg == null) continue;
        const l = tangencyLongitude(a.name);
        worst = Math.max(worst, Math.abs(l - a.tangencyDeg));
        worstMirror = Math.min(worstMirror, Math.abs(mirrored(a.name) - a.tangencyDeg));
    }
    console.log('MEASURE tangency_worst_deg ' + worst.toFixed(2));
    assert.ok(worst < 0.6, `tangent longitudes match the paper's (worst ${worst.toFixed(2)} deg)`);
    assert.ok(worstMirror > 3, `control: arms wound the other way miss every tangency (best ${worstMirror.toFixed(1)} deg)`);
    ok(`the four fourth-quadrant tangencies come out within ${worst.toFixed(2)} deg of the paper's`);
}

// 3 ─ the sources lie on their arms
{
    const own = { Per: 'Perseus', Loc: 'Local', Out: 'Norma–Outer', Nor: 'Norma–Outer', ScN: 'Scutum–Centaurus', ScF: 'Scutum–Centaurus',
                  SgN: 'Sagittarius–Carina', SgF: 'Sagittarius–Carina', OSC: 'Scutum–Centaurus' };
    const score = (flip) => {
        let same = 0, tot = 0; const dev = [];
        for (const m of MASERS) {
            if (!own[m.arm] || m.fracErr > RULES.maserMaxFracErr) continue;
            const a = armsAt(m.x, flip * m.z).near;
            tot++; if (a.chainName === own[m.arm]) { same++; dev.push(Math.abs(a.d) / (a.w / Math.SQRT2)); }
        }
        return { same, tot, med: median(dev) };
    };
    const s = score(1), c = score(-1);
    console.log(`MEASURE sources_on_own_arm ${s.same}/${s.tot}`);
    assert.ok(s.tot > 140 && s.same / s.tot > 0.85, `${s.same} of ${s.tot} sources are nearest their own arm`);
    assert.ok(s.med < 1.3, `median distance ${s.med.toFixed(2)} arm widths (sigma)`);
    assert.ok(c.same / c.tot < 0.6, `control: with the disc mirrored only ${c.same} of ${c.tot}`);
    ok(`${s.same} of ${s.tot} sources nearest their assigned arm, median ${s.med.toFixed(2)} sigma off its ridge (mirrored: ${c.same})`);
}

// 4 ─ the joins
{
    const N = REID2019.arms.find(a => a.name === 'Norma'), O = REID2019.arms.find(a => a.name === 'Outer'), S = REID2019.arms.find(a => a.name === 'Sct-Cen');
    const wound = publishedRadiusKpc('Outer', N.betaKinkDeg + 360);
    assert.ok(Math.abs(wound / N.rKinkKpc - 1) < 0.06, `Outer wound one turn is at ${wound.toFixed(2)} kpc; Norma's kink is at ${N.rKinkKpc}`);
    const joins = ARM_SEGMENTS.filter(s => s.kind === 'joined');
    assert.equal(joins.length, 2);
    // every kind is present, and a 'measured' segment lies inside its arm's parallax range
    const kinds = new Set(ARM_SEGMENTS.map(s => s.kind));
    assert.deepEqual([...kinds].sort(), ['constrained', 'extended', 'joined', 'measured']);
    for (const s of ARM_SEGMENTS) {
        if (s.kind !== 'measured') continue;
        const a = REID2019.arms.find(q => q.name === s.arm), turn = s.b0 / RAD > 300 ? 360 : 0;
        assert.ok(s.b0 / RAD - turn >= a.betaRangeDeg[0] - 1e-9 && s.b1 / RAD - turn <= a.betaRangeDeg[1] + 1e-9, 'measured within the data: ' + s.arm);
    }
    assert.ok(RULES.amp.extended < 0.7 * RULES.amp.measured, 'extrapolated stretches are drawn fainter');
    const psi = (s) => Math.atan(s.t) / RAD;
    const jo = joins.find(s => s.chainName === 'Norma–Outer'), js = joins.find(s => s.chainName === 'Scutum–Centaurus');
    assert.ok(Math.abs(psi(jo) - O.pitchAboveDeg) < O.pitchAboveErr, `Outer→Norma join pitch ${psi(jo).toFixed(1)} vs measured ${O.pitchAboveDeg}±${O.pitchAboveErr}`);
    assert.ok(Math.abs(psi(js) - S.pitchBelowDeg) < S.pitchBelowErr, `Sct–Cen→OSC join pitch ${psi(js).toFixed(1)} vs measured ${S.pitchBelowDeg}±${S.pitchBelowErr}`);
    // chains are continuous
    for (let i = 1; i < ARM_SEGMENTS.length; i++) {
        const a = ARM_SEGMENTS[i - 1], b = ARM_SEGMENTS[i];
        if (a.chain !== b.chain) continue;
        assert.ok(Math.abs(a.b1 - b.b0) < 1e-12 && Math.abs(segmentRadius(a, a.b1) / segmentRadius(b, b.b0) - 1) < 1e-9, 'continuous at ' + a.chainName);
    }
    ok(`joins follow the measured pitch (Outer→Norma ${psi(jo).toFixed(1)}° vs ${O.pitchAboveDeg}°, Sct–Cen→OSC ${psi(js).toFixed(1)}° vs ${S.pitchBelowDeg}°); Outer wound on lands at ${wound.toFixed(2)} kpc`);
}

// 5 ─ no two arms cross
{
    let closest = Infinity, where = '';
    for (const s of ARM_SEGMENTS) for (let u = 0; u <= 1; u += 0.02) {
        const b = s.b0 + u * (s.b1 - s.b0), r = segmentRadius(s, b), x = r * Math.cos(b), z = r * Math.sin(b);
        const lnr = Math.log(r), th = Math.atan2(z, x);
        for (const q of ARM_SEGMENTS) {
            if (q.chain === s.chain) continue;
            const bb = q.b0 + (((th - q.b0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
            if (bb > q.b1) continue;
            const d = Math.abs((lnr - q.lnR0 + (bb - q.b0) * q.t) * r * q.cosPsi);
            if (d < closest) { closest = d; where = `${s.chainName} / ${q.chainName} at ${(r / LY_PER_KPC).toFixed(1)} kpc`; }
        }
    }
    console.log(`MEASURE arms_closest_ly ${closest.toFixed(0)}`);
    assert.ok(closest > 1500, `closest approach of two arms ${closest.toFixed(0)} ly (${where})`);
    ok(`no two arms cross (closest ${closest.toFixed(0)} ly: ${where})`);
}

// 6 ─ the GLSL is armsAt()
{
    assert.ok(!GALAXY_ARMS_GLSL.includes('`') && !/\b(flat|patch)\b/.test(GALAXY_ARMS_GLSL));
    let js = GALAXY_ARMS_GLSL
        .replace(/void gaSeg\([^)]*\) \{/, 'function gaSeg(d, w, a, S) {')
        .replace(/void gdArms\([^)]*\) \{/, 'function gdArms(r, th) { const S = { arm: 0, lane: 0, ridge: 0 };')
        .replace(/float gaSm\(float t\)/, 'function gaSm(t)')
        .replace('arm = 0.0; lane = 0.0; ridge = 0.0;', '')
        .replace(/, arm, lane, ridge\);/g, ', S);')
        .replace(/\b(arm|lane|ridge) \+=/g, 'S.$1 +=')
        .replace(/\bfloat (\w+) =/g, 'let $1 =').replace(/\bfloat (\w+);/g, 'let $1;')
        .replace(/\b(abs|exp|log|max)\(/g, 'Math.$1(');
    js = js.slice(0, js.lastIndexOf('}')) + 'return S; }';
    const fn = new Function('clamp', 'mod', js + '\nreturn gdArms;')(
        (x, a, b) => Math.min(b, Math.max(a, x)), (a, b) => a - b * Math.floor(a / b));
    const rand = rng(7);
    let worst = 0;
    for (let i = 0; i < 6000; i++) {
        const r = 8000 + rand() * 46000, th = (rand() * 2 - 1) * Math.PI;
        const g = fn(r, th), k = armsAt(r * Math.cos(th), r * Math.sin(th));
        for (const key of ['arm', 'lane', 'ridge']) worst = Math.max(worst, Math.abs(g[key] - k[key]));
    }
    assert.ok(worst < 1e-5, 'GLSL vs kernel: ' + worst);   // constants are printed to 9 digits
    // control: the transliteration is live — a moved segment is seen
    const moved = new Function('clamp', 'mod', js.replace(/\(lnr - /, '(0.01 + lnr - ') + '\nreturn gdArms;')(
        (x, a, b) => Math.min(b, Math.max(a, x)), (a, b) => a - b * Math.floor(a / b));
    let diff = 0;
    for (let i = 0; i < 2000; i++) { const r = 30000 + rand() * 14000, th = (rand() * 2 - 1) * Math.PI; diff = Math.max(diff, Math.abs(moved(r, th).ridge - armsAt(r * Math.cos(th), r * Math.sin(th)).ridge)); }
    assert.ok(diff > 0.01, 'control: a shifted segment changes the result');
    ok(`generated GLSL equals the kernel at 6,000 points (worst ${worst.toExponential(1)})`);
}

// 7 ─ the sampler
{
    const rand = rng(11), kinds = {};
    let worst = 0;
    for (let i = 0; i < 4000; i++) {
        const a = sampleArm(rand);
        kinds[a.kind] = (kinds[a.kind] || 0) + 1;
        // on a ridge, and the across-arm vector is a unit vector pointing outward
        const s = ARM_SEGMENTS.find(q => q.chain === a.chain && a.beta >= q.b0 && a.beta <= q.b1);
        worst = Math.max(worst, Math.abs(segmentRadius(s, a.beta) - a.r) / a.r, Math.abs(Math.hypot(a.nx, a.nz) - 1));
        assert.ok(a.nx * a.x + a.nz * a.z > 0, 'across-arm vector points outward');
        const out = armsAt(a.x + a.nx * 300, a.z + a.nz * 300);
        if (out.near.chain === a.chain) assert.ok(Math.abs(out.near.d - 300) < 12, 'a step across the arm is a step in d: ' + out.near.d);
        assert.ok(a.w === segmentWidth(s, a.r));
    }
    assert.ok(worst < 1e-9);
    const known = (kinds.measured + kinds.joined) / 4000;
    assert.ok(kinds.measured > 800 && known > 0.5, `share on measured or joined stretches ${known.toFixed(2)}`);
    assert.ok(kinds.constrained > 100);
    for (const c of ARM_CHAINS) assert.ok(ridgePoint(c.index, c.name === 'Local' ? 10 : 30), c.name + ' has a ridge point');
    ok(`sampler: ${kinds.measured} measured, ${kinds.joined} joined, ${kinds.extended} extended of 4,000 — all on a ridge`);
}

// 8 ─ the page
{
    assert.match(page, /import \{ sampleArm, ridgePoint, ARM_CHAINS, ARM_SEGMENTS, MASERS, RULES as ARM_RULES \} from '\.\/js\/galaxy-arms\.js'/);
    assert.ok(page.includes('id="tog-masers"') && !/id="tog-masers"[^>]*checked/.test(page), 'the sources layer has a switch, off by default');
    assert.ok(!page.includes('void gdArms('), 'the page retypes no arm law');
    assert.equal(SUN_R, 26673);
    ok('the page reads the measured arms; the sources switch is off by default');
}

console.log(`galaxy-arms: ${n} checks passed`);
