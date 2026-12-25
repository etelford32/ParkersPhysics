// tests/stage-sun-fusion.mjs — the join between the Stage's modelled Sun and
// the SDO frames (js/stage/sun-fusion.js). PURE; real frames from
// tests/fixtures/sdo (never hand-edit them). Every claim has a control.
// Run: node tests/stage-sun-fusion.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    LOOKS, AGE, MAG, REL_MAX, ROT_A, ROT_B, SUN_FUSION_GLSL,
    observerBasis, deRotate, diskUV, geomUniform, ageWeight, limbTrust, obsRel,
    magSigned, magStrength, offAxisWeight, frameReachRsun, analyseFrame, provenance, EUV_LIMB_TOLERANCE,
} from '../js/stage/sun-fusion.js';
import { helioUnit, regionAt, stonyhurstDriftDegPerDay, wrap180 } from '../js/hero-sun-model.js';
import { diffRotFactor, measureDisk, srgbToLinear, luminance, limbLaw, DISK_FRACTION, CHANNELS }
    from '../js/sun-observed.js';
import { decodePng, toGray } from '../scripts/lib/sdo-synth.mjs';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
const DEG = Math.PI / 180, DAY = 86400e3;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

test('the looks name real proxy channels', () => {
    for (const L of Object.values(LOOKS)) assert.ok(CHANNELS[L.channel], `channel ${L.channel}`);
});

test('frame: west is image RIGHT, north is UP, disc centre is the sub-Earth point', () => {
    const g = geomUniform({ cx: 0.5, cy: 0.5, r: 0.465 });
    const b = observerBasis(0);
    const c = diskUV(helioUnit(0, 0), b, g);
    near(c.u, 0.5, 1e-12, 'centre u'); near(c.v, 0.5, 1e-12, 'centre v'); near(c.mu, 1, 1e-12, 'centre faces Earth');
    assert.ok(diskUV(helioUnit(0, 40), b, g).u > 0.5, 'W40 is right of centre');
    assert.ok(diskUV(helioUnit(0, -40), b, g).u < 0.5, 'E40 is left of centre');
    assert.ok(diskUV(helioUnit(40, 0), b, g).v > 0.5, 'N40 is above centre (v up)');
    near(diskUV(helioUnit(0, 90), b, g).u, 0.5 + 0.465, 1e-12, 'the W limb is one disc radius right');
    assert.ok(diskUV(helioUnit(0, 120), b, g).mu < 0, 'past the limb: Earth did not see it');
    // NEGATIVE CONTROL — the mapping this replaced (u = 0.5 − y): mirrored.
    const old = (p) => 0.5 - p[1] * 0.485;
    assert.ok(old(helioUnit(0, 40)) < 0.5, 'control: the old sampler put W40 LEFT of centre');
    // An off-centre, y-down measured geometry flips only v.
    const g2 = geomUniform({ cx: 0.51, cy: 0.48, r: 0.39 });
    assert.deepEqual(g2, [0.51, 0.52, 0.39]);
});

test('observer: at B0 the disc centre is (B0, 0), not the equator', () => {
    for (const b0 of [-7.25, -2.1, 0, 4, 7.25]) {
        const b = observerBasis(b0), g = [0.5, 0.5, 0.465];
        const c = diskUV(helioUnit(b0, 0), b, g);
        near(c.u, 0.5, 1e-12, `u at B0 ${b0}`); near(c.v, 0.5, 1e-12, `v at B0 ${b0}`);
        // The basis is orthonormal and right-handed (w × n = o).
        const { o, w, n: nn } = b;
        const cr = [w[1] * nn[2] - w[2] * nn[1], w[2] * nn[0] - w[0] * nn[2], w[0] * nn[1] - w[1] * nn[0]];
        for (let i = 0; i < 3; i++) near(cr[i], o[i], 1e-12, 'w × n = o');
        // The north pole tips toward the observer when B0 > 0.
        near(diskUV([0, 0, 1], b, g).mu, Math.sin(b0 * DEG), 1e-12, 'pole visibility');
    }
    // Control: ignoring B0 = −7.25° misplaces the equator's centre point by sin(7.25°) R.
    near(diskUV(helioUnit(0, 0), observerBasis(-7.25), [0.5, 0.5, 1]).v - 0.5, Math.sin(7.25 * DEG), 1e-12,
        'the equator sits ABOVE centre when Earth is south of it');
});

test('rotation: one law — its coefficients are read back from diffRotFactor', () => {
    for (let lat = -80; lat <= 80; lat += 7) {
        const s2 = Math.sin(lat * DEG) ** 2;
        near(1 - ROT_A * s2 - ROT_B * s2 * s2, diffRotFactor(lat * DEG), 1e-12, `lat ${lat}`);
    }
});

test('time: a de-rotated point is where regionAt says the region WAS', () => {
    for (const [lat, lon0] of [[0, -30], [15, 10], [-28, 55], [42, -70], [-60, 5]]) {
        const reg = { latDeg: lat, lonDeg: lon0, anchorMs: 0 };
        for (const dt of [-3, -0.5, 0.25, 1, 4.5]) {
            const at = regionAt(reg, dt * DAY);
            const back = deRotate(helioUnit(at.latDeg, at.lonDeg), dt);
            const want = helioUnit(lat, lon0);
            for (let i = 0; i < 3; i++) near(back[i], want[i], 1e-12, `lat ${lat} dt ${dt}`);
        }
    }
    // NEGATIVE CONTROL — a rigid (equatorial) rate misplaces a 42° feature
    // by the differential rotation: > 4° in three days.
    const lat = 42, dt = 3;
    const at = regionAt({ latDeg: lat, lonDeg: 0, anchorMs: 0 }, dt * DAY);
    const rigidLon = wrap180(at.lonDeg - stonyhurstDriftDegPerDay(0) * dt);
    assert.ok(Math.abs(rigidLon) > 4, `control: rigid de-rotation is ${rigidLon.toFixed(1)} deg off`);
});

test('GLSL twin: sfDeRot / sfLaw / sfRel transliterated back and run against the JS', () => {
    // Constants.
    const consts = {};
    for (const m of SUN_FUSION_GLSL.matchAll(/const float (\w+) = ([-0-9.e]+);/g)) consts[m[1]] = Number(m[2]);
    const body = (name) => {
        const m = new RegExp(`(?:float|vec3) ${name}\\(([^)]*)\\) \\{([\\s\\S]*?)\\n    \\}`).exec(SUN_FUSION_GLSL);
        assert.ok(m, `GLSL function ${name} found`);
        const args = m[1].split(',').map((a) => a.trim().split(' ').pop());
        const js = m[2]
            .replace(/\bfloat (\w+) =/g, 'let $1 =')
            .replace(/return vec3\(([^;]*)\);/, 'return [$1];')
            .replace(/\bp\.x\b/g, 'p[0]').replace(/\bp\.y\b/g, 'p[1]').replace(/\bp\.z\b/g, 'p[2]')
            .replace(/\b(cos|sin|max|min)\(/g, 'Math.$1(')
            .replace(/\bclamp\(/g, 'clamp(');
        return new Function(...Object.keys(consts), 'clamp', 'sfLaw', ...args, js);
    };
    const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
    const cv = Object.values(consts);
    const sfLaw = (mu, u1, u2) => body('sfLaw')(...cv, clamp, null, mu, u1, u2);
    const sfDeRot = (p, dt) => body('sfDeRot')(...cv, clamp, null, p, dt);
    const sfRel = (L, mu, i0, u1, u2) => body('sfRel')(...cv, clamp, sfLaw, L, mu, i0, u1, u2);
    for (const [lat, lon, dt] of [[10, 20, 1.5], [-45, -60, -2], [70, 5, 5]]) {
        const a = sfDeRot(helioUnit(lat, lon), dt), b = deRotate(helioUnit(lat, lon), dt);
        for (let i = 0; i < 3; i++) near(a[i], b[i], 2e-8, 'sfDeRot');
    }
    const cal = { I0: 0.62, u1: 1.3, u2: -0.35 };
    for (const mu of [1, 0.8, 0.4, 0.12, -0.2]) {
        near(sfLaw(mu, cal.u1, cal.u2), limbLaw(mu, cal.u1, cal.u2), 1e-9, 'sfLaw');
        for (const L of [0.02, 0.3, 0.6, 3]) near(sfRel(L, mu, cal.I0, cal.u1, cal.u2), obsRel(L, mu, cal), 1e-9, 'sfRel');
    }
    assert.equal(obsRel(50, 1, cal), REL_MAX, 'a flare kernel is capped');
});

test('age: a frame is an observation of ITS day', () => {
    assert.equal(ageWeight(0), 1); assert.equal(ageWeight(AGE.fullDays), 1);
    assert.equal(ageWeight(-AGE.fullDays), 1, 'symmetric');
    assert.equal(ageWeight(AGE.zeroDays), 0); assert.equal(ageWeight(30), 0);
    assert.equal(ageWeight(NaN), 0, 'no frame time, no weight');
    let prev = 1;
    for (let d = 0; d <= 8; d += 0.25) { const w = ageWeight(d); assert.ok(w <= prev + 1e-12, 'monotone'); prev = w; }
    assert.ok(limbTrust(1) === 1 && limbTrust(0.05) === 0 && limbTrust(0.2) > 0 && limbTrust(0.2) < 1);
    assert.ok(offAxisWeight(Math.cos(5 * DEG)) === 1 && offAxisWeight(Math.cos(70 * DEG)) === 0);
});

// ── REAL FRAMES ────────────────────────────────────────────────────────────
const REAL = JSON.parse(readFileSync(new URL('./fixtures/sdo/real-manifest.json', import.meta.url), 'utf8'));
const frame = (ch) => {
    const img = decodePng(readFileSync(new URL(`./fixtures/sdo/${REAL.frames[ch].thumb}`, import.meta.url)));
    const rgba = img.rgba ?? (() => {
        const o = new Uint8Array(img.width * img.height * 4);
        for (let i = 0, j = 0; i < img.rgb.length; i += 3, j += 4) { o[j] = img.rgb[i]; o[j + 1] = img.rgb[i + 1]; o[j + 2] = img.rgb[i + 2]; o[j + 3] = 255; }
        return o;
    })();
    const gray = new Float32Array(img.width * img.height);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    return { measured: measureDisk(gray, img.width, img.height), rgba, size: img.width };
};
void toGray;

test('REAL HMI continuum: measured geometry, a limb law that flattens the quiet disc', () => {
    const read = frame('white');
    const a = analyseFrame(read, 'white');
    assert.equal(a.geom.source, 'measured', 'the HMI limb is a clean step: measured');
    near(a.geom.r, DISK_FRACTION.hmi, 0.01, 'HMI disc fraction');
    assert.ok(a.cal.ok, `the frame's own limb law fits (resid ${a.cal.resid.toFixed(3)})`);
    // Quiet-Sun structure is 1 at every μ; dividing by I0 alone (no limb law) is the control.
    const R = a.geom.r * read.size, cx = a.geom.cx * read.size, cy = a.geom.cy * read.size;
    for (const mu of [0.95, 0.7, 0.45, 0.3]) {
        const rad = Math.sqrt(1 - mu * mu) * R, rel = [], flat = [];
        for (let k = 0; k < 180; k++) {
            const th = k * 2 * DEG;
            const x = Math.round(cx + Math.cos(th) * rad), y = Math.round(cy + Math.sin(th) * rad);
            const i = (y * read.size + x) * 4;
            const L = luminance(srgbToLinear(read.rgba[i]), srgbToLinear(read.rgba[i + 1]), srgbToLinear(read.rgba[i + 2]));
            rel.push(obsRel(L, mu, a.cal)); flat.push(L / a.cal.I0);
        }
        near(median(rel), 1, 0.06, `obsRel on quiet Sun at mu ${mu}`);
        if (mu <= 0.45) assert.ok(median(flat) < 0.85, `control: without the limb law mu ${mu} reads ${median(flat).toFixed(2)} — a dark ring, not quiet Sun`);
    }
    console.log(`MEASURE hmi_disc_fraction ${a.geom.r.toFixed(4)}  limb_fit_resid ${a.cal.resid.toFixed(4)}`);
});

test('REAL AIA 171: the disc is 0.39 of the frame and the frame carries sky to 1.28 R', () => {
    const hmi = analyseFrame(frame('white'), 'white').geom;
    const read = frame('171');
    const a = analyseFrame(read, '171', { hmiR: hmi.r });
    // The EUV limb is a fuzzy bright shelf: on this real frame its own edge
    // measurement is ~5 % out — and would pass the 12 % rule. The same hour's
    // HMI radius, scaled by the plate scales, is the reference.
    assert.equal(a.geom.source, 'hmi-scaled', 'the AIA disc comes from the HMI limb');
    near(a.geom.r, hmi.r * DISK_FRACTION.aia / DISK_FRACTION.hmi, 1e-12, 'plate-scale ratio');
    near(a.geom.r, DISK_FRACTION.aia, 0.008, 'within 2 % of the nominal AIA fraction (the Sun-Earth distance)');
    assert.ok(read.measured.ok && Math.abs(read.measured.r - a.geom.r) / a.geom.r > EUV_LIMB_TOLERANCE,
        `control: the frame's own EUV edge reads ${read.measured.r.toFixed(3)}, ${(100 * (read.measured.r / a.geom.r - 1)).toFixed(1)} % out`);
    assert.equal(analyseFrame(read, '171').geom.source, 'fallback', 'no HMI frame ⇒ the nominal fraction, not the fuzzy edge');
    const good = { ...read, measured: { ...read.measured, r: a.geom.r * 1.01 } };
    assert.equal(analyseFrame(good, '171', { hmiR: hmi.r }).geom.source, 'measured', 'an EUV edge that agrees is used');
    near(a.reachRsun, 1.28, 0.05, 'on-axis reach');
    console.log(`MEASURE aia_disc_fraction ${a.geom.r.toFixed(4)} (own edge ${read.measured.r.toFixed(4)})`);
    assert.equal(a.cal, null, 'no photometric fusion is claimed for an EUV frame');
    // Control: the fraction the old renderer assumed for every frame.
    assert.ok(Math.abs(0.485 - a.geom.r) / a.geom.r > 0.2, 'control: 0.485 is > 20 % from the AIA disc');
    near(frameReachRsun({ cx: 0.5, cy: 0.5, r: DISK_FRACTION.hmi }), 0.5 / DISK_FRACTION.hmi, 1e-12, 'HMI reach');
});

test('REAL HMI magnetogram: quiet Sun is ZERO field — and the sRGB curve is the old bug', () => {
    const read = frame('mag');
    const a = analyseFrame(read, 'mag');
    const R = a.geom.r * read.size, cx = a.geom.cx * read.size, cy = a.geom.cy * read.size;
    const raw = [], decoded = [];
    for (let k = 0; k < 4000; k++) {
        const rr = Math.sqrt((k + 0.5) / 4000) * 0.8 * R, th = k * 2.399963;
        const x = Math.round(cx + Math.cos(th) * rr), y = Math.round(cy + Math.sin(th) * rr);
        const v = read.rgba[(y * read.size + x) * 4];
        raw.push(magSigned(v / 255)); decoded.push(magSigned(srgbToLinear(v)));
    }
    near(median(raw), 0, 0.06, 'median signed level, read as data');
    assert.equal(magStrength(median(raw)), 0, 'quiet Sun draws no polarity');
    const strong = raw.filter((m) => magStrength(m) > 0.5).length / raw.length;
    assert.ok(strong > 0.002 && strong < 0.35, `some field, not all field (${(strong * 100).toFixed(1)} %)`);
    // NEGATIVE CONTROL — through the sRGB decode (what the Stage did), zero
    // field reads strongly "away" and the whole disc is tinted.
    assert.ok(median(decoded) < -0.4, `control: sRGB-decoded quiet Sun reads ${median(decoded).toFixed(2)}`);
    assert.ok(magStrength(median(decoded)) > 0.5, 'control: … which draws as field everywhere');
    assert.ok(MAG.floor < MAG.full);
    console.log(`MEASURE mag_quiet_level ${median(raw).toFixed(3)}  (sRGB-decoded: ${median(decoded).toFixed(3)})`);
});

test('provenance: the chip never claims an observation that is not drawn', () => {
    const frames = { white: { ok: true, fused: true }, 171: { ok: true }, mag: { ok: false } };
    assert.match(provenance({ look: 'visible', frames, dtDays: 0 }).text, /^OBSERVED · SDO\/HMI \+ synthesised granulation$/);
    assert.match(provenance({ look: 'visible', frames, dtDays: 1 }).text, /carried by rotation/);
    assert.equal(provenance({ look: 'visible', frames, dtDays: 9 }).observed, false, 'a nine-day-old frame is not today');
    assert.match(provenance({ look: 'euv', frames, dtDays: 0 }).text, /AIA 171/);
    assert.equal(provenance({ look: 'mag', frames, dtDays: 0 }).observed, false, 'feed down ⇒ MODEL');
    assert.equal(provenance({ look: 'visible', frames: { white: { ok: true, fused: false } }, dtDays: 0 }).observed, false,
        'an uncalibrated frame is not fused, and is not claimed');
    assert.equal(provenance({ look: 'visible', frames: {}, dtDays: NaN }).text, 'MODEL · no SDO frame');
    assert.equal(provenance({ look: 'nonsense', frames, dtDays: 0 }).observed, true, 'unknown look ⇒ visible');
});

console.log(`stage-sun-fusion: ALL PASS (${n} tests)`);
