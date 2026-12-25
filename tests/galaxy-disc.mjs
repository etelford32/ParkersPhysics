// Galaxy Map disc light (js/galaxy-disc.js) — the kernel shares ONE spiral
// (the measured arms, js/galaxy-arms.js) with the page's particle builders. Run: node tests/galaxy-disc.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DISC, discLight, GALAXY_DISC_GLSL } from '../js/galaxy-disc.js';
import { ARM_SEGMENTS, segmentRadius, segmentWidth, armsAt, SUN_R } from '../js/galaxy-arms.js';

const page = readFileSync(new URL('../galactic-map.html', import.meta.url), 'utf8');
let n = 0;
const ok = (name) => { n++; console.log('  ok  ' + name); };

// 1. One spiral: the light and the page's particles both read the measured
//    arms (js/galaxy-arms.js); neither holds a spiral law of its own.
{
    assert.match(page, new RegExp(`BAR_ANGLE\\s+= ${DISC.barAngleDeg} \\* Math.PI / 180`), 'bar angle');
    assert.equal(DISC.sunR, SUN_R);
    assert.ok(page.includes(`const SUN_GC = new THREE.Vector3(${SUN_R},`), 'the Sun radius is the page\'s');
    for (const dead of ['ARM_STARTS', 'ORION_OFFSET', 'ORION_OFF', 'MAX_WINDING', 'Math.tan(13 * Math.PI / 180)']) {
        assert.ok(!page.includes(dead), 'the old spiral law is gone from the page: ' + dead);
    }
    assert.ok((page.match(/sampleArm\(\)/g) || []).length >= 3, 'particles, dust lanes and star-forming regions sample the arms');
    assert.ok(!('pitchDeg' in DISC) && !('armStarts' in DISC), 'no spiral constants in DISC');
    ok('light and particles share the measured arms; no second spiral law');
}

// 2. The Sun is INSIDE the Local arm's ridge, within its width — as measured
//    (it used to be placed exactly on an invented "Orion" ridge).
{
    const near = armsAt(DISC.sunR, 0).near;
    assert.equal(near.chainName, 'Local');
    assert.ok(near.d < -600 && near.d > -2000, `Sun ${near.d.toFixed(0)} ly from the Local ridge`);
    assert.ok(Math.abs(near.d) < 1.5 * near.w);
    ok(`Sun ${(-near.d).toFixed(0)} ly inside the Local arm's ridge (width ${near.w.toFixed(0)} ly)`);
}

// 3. The light peaks on every ridge the particles are placed on, and its
//    sign convention holds: + outside, − inside.
{
    let checked = 0;
    for (const s of ARM_SEGMENTS) for (const u of [0.3, 0.6]) {
        const b = s.b0 + u * (s.b1 - s.b0), r = segmentRadius(s, b);
        if (r < 14000 || r > 40000) continue;
        const at = (dr) => armsAt((r + dr) * Math.cos(b), (r + dr) * Math.sin(b));
        const on = at(0), out = at(400), inn = at(-400);
        assert.ok(Math.abs(on.near.d) < 1e-6 * r, 'ridge distance ' + on.near.d);
        assert.ok(out.near.d > 300 && out.near.d < 420, 'outside is positive: ' + out.near.d);
        assert.ok(inn.near.d < -300 && inn.near.d > -420, 'inside is negative: ' + inn.near.d);
        assert.ok(on.ridge > out.ridge && on.ridge > inn.ridge, 'ridge light peaks on the ridge');
        checked++;
    }
    assert.ok(checked > 15);
    ok(`arm light peaks on the measured ridges (${checked} points); + outside, − inside`);
}

// 4. The dust lane lies on the INNER edge of an arm, the light on the ridge.
{
    const s = ARM_SEGMENTS.find(q => q.chainName === 'Perseus' && q.kind === 'measured');
    const b = s.b0 + 0.5 * (s.b1 - s.b0), r = segmentRadius(s, b), w = segmentWidth(s, r);
    const at = (dr) => discLight((r + dr) * Math.cos(b), (r + dr) * Math.sin(b));
    const ridge = at(0), inner = at(-1.2 * w / s.cosPsi), outer = at(1.2 * w);
    assert.ok(inner.dust > 3 * ridge.dust && inner.dust > 3 * outer.dust, 'lane inside the ridge');
    assert.ok(ridge.young > inner.young, 'young light peaks on the ridge');
    assert.ok(ridge.hiiRidge > 0.9);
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
    assert.equal(GALAXY_DISC_GLSL.split('void gdArms(').length, 2, 'the arms are the generated measured ones');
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
