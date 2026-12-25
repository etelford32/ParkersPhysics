// Galaxy Map disc light (js/galaxy-disc.js) — the kernel shares ONE spiral
// with the page's particle builders. Run: node tests/galaxy-disc.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DISC, armDistance, armStart, armWidth, discLight, GALAXY_DISC_GLSL } from '../js/galaxy-disc.js';

const page = readFileSync(new URL('../galactic-map.html', import.meta.url), 'utf8');
let n = 0;
const ok = (name) => { n++; console.log('  ok  ' + name); };

// 1. The constants are the page's own (source text).
{
    assert.ok(page.includes(`Math.tan(${DISC.pitchDeg} * Math.PI / 180)`), 'pitch');
    assert.match(page, new RegExp(`const R0\\s+= ${DISC.R0};`), 'R0');
    assert.ok(page.includes('const ORION_OFFSET = -(Math.PI + 10.252 - 2*Math.PI);'), 'Orion offset');
    assert.equal(DISC.orionOffset, -(Math.PI + 10.252 - 2 * Math.PI));
    assert.match(page, new RegExp(`BAR_ANGLE\\s+= ${DISC.barAngleDeg} \\* Math.PI / 180`), 'bar angle');
    assert.ok(page.includes('if (arm === 2) startAngle += ORION_OFFSET'), 'Orion arm index');
    assert.equal(DISC.orionArm, 2);
    ok('spiral constants match galactic-map.html');
}

// 2. The Sun sits on the Orion ridge; without the offset it does not.
{
    const d = armDistance(DISC.sunR, 0, DISC.orionArm);
    assert.ok(Math.abs(d) < 100, `Sun ${d.toFixed(1)} ly off the Orion ridge`);
    const raw = (() => {            // negative control: arm 2 with no offset
        const r = DISC.sunR, PITCH = Math.tan(DISC.pitchDeg * Math.PI / 180);
        let ph = 0 - DISC.armStarts[2] - Math.log(r / DISC.R0) / PITCH;
        ph -= 2 * Math.PI * Math.floor((ph + Math.PI) / (2 * Math.PI));
        return -ph * r * Math.sin(DISC.pitchDeg * Math.PI / 180);
    })();
    assert.ok(Math.abs(raw) > 1000, `control: un-offset arm is ${raw.toFixed(0)} ly away`);
    ok(`Sun on the Orion ridge (${d.toFixed(1)} ly; un-offset control ${raw.toFixed(0)} ly)`);
}

// 3. Every arm's ridge is where the particles are placed: r = R0·exp(PITCH·W)
//    at angle start + W. Distance 0 there; sign + outside, − inside.
{
    const PITCH = Math.tan(DISC.pitchDeg * Math.PI / 180);
    let worst = 0;
    for (let k = 0; k < 4; k++) for (let W = 6; W <= 12.5; W += 0.37) {
        const r = DISC.R0 * Math.exp(PITCH * W), a = armStart(k) + W;
        worst = Math.max(worst, Math.abs(armDistance(r * Math.cos(a), r * Math.sin(a), k)));
        const out = armDistance((r + 400) * Math.cos(a), (r + 400) * Math.sin(a), k);
        const inn = armDistance((r - 400) * Math.cos(a), (r - 400) * Math.sin(a), k);
        assert.ok(out > 300 && out < 420, 'outside is positive, ~cos(pitch)·400: ' + out);
        assert.ok(inn < -300 && inn > -420, 'inside is negative: ' + inn);
    }
    assert.ok(worst < 1e-6 * DISC.sunR, 'ridge distance ' + worst);
    ok('arm ridges are the particle builder\'s curves; + outside, − inside');
}

// 4. The dust lane lies on the INNER edge of an arm, the light on the ridge.
{
    const PITCH = Math.tan(DISC.pitchDeg * Math.PI / 180);
    const W = 9.6, k = 1, r = DISC.R0 * Math.exp(PITCH * W), a = armStart(k) + W, w = armWidth(r);
    const at = (dr) => discLight((r + dr) * Math.cos(a), (r + dr) * Math.sin(a));
    const ridge = at(0), inner = at(-0.9 * w / Math.cos(DISC.pitchDeg * Math.PI / 180)), outer = at(0.9 * w);
    assert.ok(inner.dust > 3 * ridge.dust && inner.dust > 3 * outer.dust, 'lane inside the ridge');
    assert.ok(ridge.young > inner.young, 'young light peaks on the ridge');
    assert.ok(ridge.hiiRidge > 0.95);
    ok(`dust lane on the inner edge (dust ${inner.dust.toFixed(2)} inside vs ${ridge.dust.toFixed(2)} ridge, ${outer.dust.toFixed(2)} outside)`);
}

// 5. Bulge brightest, light falls outward, nothing past the edge, bar elongated.
{
    const c = discLight(0, 0).old, s = discLight(DISC.sunR, 0).old;
    assert.ok(c > 5 * s, 'centre ≫ Sun radius');
    const e = discLight(DISC.edgeOut + 10, 0);
    assert.equal(e.old, 0); assert.equal(e.young, 0);
    const ba = DISC.barAngleDeg * Math.PI / 180;
    const along = discLight(7000 * Math.cos(ba), 7000 * Math.sin(ba)).old;
    const across = discLight(-7000 * Math.sin(ba), 7000 * Math.cos(ba)).old;
    assert.ok(along > 1.5 * across, `bar: ${along.toFixed(3)} along vs ${across.toFixed(3)} across`);
    ok(`bulge, edge and bar (along/across at 7 kly = ${(along / across).toFixed(2)})`);
}

// 6. The shader is generated and is the page's only copy.
{
    assert.ok(!GALAXY_DISC_GLSL.includes('`'), 'no backtick in the GLSL');
    assert.ok(GALAXY_DISC_GLSL.includes(String(DISC.discScale) + '.0'), 'disc scale interpolated');
    assert.ok(GALAXY_DISC_GLSL.includes('k == ' + DISC.orionArm), 'Orion arm interpolated');
    assert.ok(!/\b(flat|patch)\b/.test(GALAXY_DISC_GLSL), 'no reserved GLSL words');
    assert.ok(page.includes("import { GALAXY_DISC_GLSL, DISC as GALAXY_DISC } from './js/galaxy-disc.js';"));
    assert.ok(!page.includes('vec3 galaxyDiscLight(') && !page.includes('vec3 galaxyDiscVolume(') && !page.includes('void gdPlane('),
        'the page retypes no disc law');
    assert.equal(GALAXY_DISC_GLSL.split('void gdPlane(').length, 2, 'one plane law, read by both the sheet and the volume');
    ok('GLSL generated from DISC; the page holds no second copy');
}
// 7. The volume's vertical profiles are normalised, so looking straight down
//    returns the plane terms: exp(-|y|/h)/(2h) integrates to 1, the dust
//    Gaussian to 1, and the bulge's column through the centre to its face-on
//    value (2·Γ(7/3) = 2.381 for the exp(-m^0.75) law).
{
    const V = DISC.vertical;
    const quad = (fn, a, b, nn = 200000) => { let s = 0; const h = (b - a) / nn; for (let i = 0; i < nn; i++) s += fn(a + (i + 0.5) * h); return s * h; };
    for (const h of [V.young, V.old, V.hii]) {
        assert.ok(GALAXY_DISC_GLSL.includes(`/ ${2 * h}.0`), 'profile ' + h + ' is normalised in the shader');
        assert.ok(Math.abs(quad(y => Math.exp(-Math.abs(y) / h) / (2 * h), -40 * h, 40 * h) - 1) < 1e-6);
    }
    assert.ok(Math.abs(quad(y => Math.exp(-((y / V.dust) ** 2)) / (V.dust * Math.sqrt(Math.PI)), -8 * V.dust, 8 * V.dust) - 1) < 1e-9);
    const col = quad(u => Math.exp(-Math.pow(Math.abs(u), 0.75)), -400, 400, 800000);
    assert.ok(Math.abs(col - 2.38) < 0.01, 'bulge column constant ' + col.toFixed(4));
    assert.ok(GALAXY_DISC_GLSL.includes(String(+(V.bulgeQ * DISC.bulgeR * 2.38).toPrecision(9))), 'bulge normalisation interpolated');
    assert.ok(V.thinHalf > 2.5 * V.old && V.half > 3 * V.bulgeQ * DISC.bulgeR, 'march bounds hold the profiles');
    ok(`vertical profiles integrate to the plane terms (bulge column ${col.toFixed(3)})`);
}
console.log(`galaxy-disc: ${n} checks passed`);
