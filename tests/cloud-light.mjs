// tests/cloud-light.mjs — the cloud march's light model (js/cloud-light.js).
// Run: node tests/cloud-light.mjs
//
// The slant factors are gated against an INDEPENDENT oracle (a numerical
// integration of the same exponential atmosphere along the ray), the colour
// laws by identities and orderings, and the generated GLSL by transliterating
// it back to JS. Each claim carries a negative control.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../js/cloud-light.js';
import { SURFACE_LIGHT as S, cityLights, darkness } from '../js/earth-surface-light.js';

const C = L.CLOUD_LIGHT;
let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);

// ── 1. The Chapman approximation against quadrature ──────────────────────────
// Column of exp(-z/H) along a ray from altitude h at cosine mu, ÷ the vertical
// column above h. Integrated to 60 scale heights of path, 1 % of H per step.
function slantQuad(mu, hKm, HKm) {
    const r0 = C.rEarthKm + hKm, ds = HKm / 200;
    let sum = 0;
    for (let s = ds / 2; s < 4000; s += ds) {
        const r = Math.sqrt(r0 * r0 + s * s + 2 * r0 * s * mu);
        const z = r - C.rEarthKm;
        if (z < -1e-6) return NaN;                         // hit the ground
        const d = Math.exp(-(z - hKm) / HKm);
        sum += d * ds;
        if (z - hKm > 40 * HKm) break;
    }
    return sum / HKm;
}
let worst = 0, worstNaive = 0;
for (const H of [C.hRayleighKm, C.hAerosolKm]) {
    for (const h of [0, 2, 6, 12]) {
        for (const mu of [1, 0.7, 0.4, 0.2, 0.1, 0.05, 0.02, 0]) {
            const q = slantQuad(mu, h, H);
            worst = Math.max(worst, rel(L.chapman(mu, h, H), q));
            worstNaive = Math.max(worstNaive, rel(1 / Math.max(mu, 1e-3), q));
        }
    }
}
console.log(`MEASURE chapman_worst_rel ${worst.toFixed(4)}`);
assert.ok(worst < 0.02, `Chapman approximation within 2 % of the integral (worst ${worst})`);
{
    // NEGATIVE CONTROL: the unfitted join c/(c·mu + 1) is far outside that.
    const c = Math.sqrt(1.5707963 * C.rEarthKm / C.hRayleighKm);
    assert.ok(rel(c / (c * 0.1 + 1), slantQuad(0.1, 0, C.hRayleighKm)) > 0.1, 'the unfitted join is caught');
}
assert.ok(worstNaive > 5, 'NEGATIVE CONTROL: plane-parallel 1/mu misses the horizon by far more');
ok(`slant factor of an exponential layer: worst ${(worst * 100).toFixed(1)} % vs quadrature (1/mu: ×${worstNaive.toFixed(0)})`);

// ── 2. A Sun below the horizon: the chord through the tangent point ─────────
{
    let w = 0;
    for (const h of [6, 10, 13]) {
        for (const mu of [-0.01, -0.02, -0.03, -0.04]) {
            const tk = L.tangentKmReal(h, mu);
            if (tk < 0.5) continue;
            const H = C.hRayleighKm;
            const q = slantQuad(mu, h, H);                             // ÷ vertical column above h
            const ours = (2 * Math.exp(-tk / H) * L.chapman(0, tk, H) - Math.exp(-h / H) * L.chapman(-mu, h, H)) / Math.exp(-h / H);
            w = Math.max(w, rel(ours, q));
            const oneSided = L.chapman(0, h, H);                       // control: hold the horizon value
            assert.ok(rel(oneSided, q) > rel(ours, q), 'the chord beats holding the horizon value');
        }
    }
    assert.ok(w < 0.10, `below-horizon chord within 10 % (worst ${w})`);
    ok(`below the horizon: tangent chord within ${(w * 100).toFixed(1)} % of quadrature`);
}

// ── 3. The Sun's colour ──────────────────────────────────────────────────────
for (const h of [0.5, 3, 10]) {
    const z = L.sunColour(h, 1);
    assert.ok(z.every(v => Math.abs(v - 1) < 1e-12), 'an overhead Sun is white at every altitude');
    // continuous through the horizon
    const a = L.sunColour(h, 1e-6), b = L.sunColour(h, -1e-6, h);
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-3), 'continuous through mu = 0');
    let prev = [1, 1, 1];
    for (const mu of [0.8, 0.5, 0.3, 0.15, 0.07, 0.02, 0]) {
        const c = L.sunColour(h, mu);
        assert.ok(c[0] >= c[1] && c[1] >= c[2], `red ≥ green ≥ blue at mu ${mu}`);
        assert.ok(c.every((v, i) => v <= prev[i] + 1e-12), 'dimmer as the Sun sinks');
        assert.ok(c[2] / c[0] <= prev[2] / prev[0] + 1e-12, 'and redder');
        prev = c;
    }
}
{
    const low = L.sunColour(1, 0.03), high = L.sunColour(11, 0.03);
    assert.ok(high.every((v, i) => v > low[i]), 'a high cloud keeps more of the beam than a low one');
    assert.ok(high[2] / high[0] > low[2] / low[0], 'and is less red');
    // below the horizon a deeper tangent is redder and dimmer
    const t8 = L.sunColour(11, -0.03, 8), t3 = L.sunColour(11, -0.03, 3);
    assert.ok(t3[0] < t8[0] && t3[2] / t3[0] < t8[2] / t8[0], 'a lower tangent height reddens further');
    console.log(`MEASURE sun_colour_low_cloud_horizon ${L.sunColour(1, 0).map(v => v.toFixed(3)).join(' ')}`);
    console.log(`MEASURE sun_colour_cirrus_horizon ${L.sunColour(11, 0).map(v => v.toFixed(3)).join(' ')}`);
}
ok('sun colour: white overhead, monotone reddening, altitude ordering, continuous through the horizon');

// ── 4. Skylight, night floor, city glow, air in front ───────────────────────
{
    const noon = L.skyAmbient(1, 1), old = C.skyHigh;
    assert.ok(noon.every((v, i) => rel(v, old[i] + C.night[i] * C.nightTopGain) < 1e-12), 'noon skylight is the old level + the floor');
    const night = L.skyAmbient(-0.6, 0);
    assert.deepEqual(night, [...C.night], 'deep night is exactly the floor');
    assert.ok(night[2] > night[1] && night[1] > night[0], 'the night floor is blue');
    assert.ok(Math.max(...L.skyAmbient(-0.6, 1)) < 0.03, 'and faint: a night cloud is not a grey veil');
    const tw = L.skyAmbient(-0.05, 0.5), day = L.skyAmbient(0.6, 0.5);
    assert.ok(tw[2] / tw[0] > day[2] / day[0], 'twilight skylight is bluer than daylight');
    assert.deepEqual(L.cityGlow(0, 1, 0), [0, 0, 0], 'no lamps, no glow');
    assert.deepEqual(L.cityGlow(1, 0, 0), [0, 0, 0], 'no glow in daylight');
    const g0 = L.cityGlow(1, 1, 0), g1 = L.cityGlow(1, 1, 1);
    assert.ok(g0[0] > g0[2] && g1[0] < g0[0], 'lamp light is warm and strongest on the underside');
    const nadir = L.airInFront(3, 1, 0.6, -0.6, [1, 1, 1]);
    assert.ok(nadir.trans.every(v => v === 1) && nadir.add.every(v => v === 0), 'a cloud seen straight down is unchanged');
    const limb = L.airInFront(3, 0.05, 0.6, -0.6, [1, 1, 1]);
    assert.ok(limb.add[2] > limb.add[0] && limb.trans[2] < limb.trans[0], 'toward the limb the air adds blue and removes blue');
    const hi = L.airInFront(11, 0.05, 0.6, -0.6, [1, 1, 1]);
    assert.ok(hi.add[2] < limb.add[2], 'less air in front of a high cloud');
    assert.ok(L.airInFront(3, 0.05, -0.3, -0.6, [1, 1, 1]).add.every(v => v === 0), 'no haze light on the night side');
}
ok('skylight, night floor, city glow and the air in front');

// ── 5. The GLSL twin, transliterated ─────────────────────────────────────────
{
    const src = L.CLOUD_LIGHT_GLSL.split('//VEC3')[0];
    const js = src
        .replace(/\bfloat\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, name, args) => `function ${name}(${args.replace(/\bfloat\s+/g, '')}) {`)
        .replace(/\bconst\s+float\s+/g, 'const ')
        .replace(/\bfloat\s+/g, 'let ')
        .replace(/\b(exp|sqrt|pow|max|min)\(/g, 'Math.$1(')
        .replace(/\bclamp\(/g, '__clamp(').replace(/\bsmoothstep\(/g, '__smooth(');
    const names = [...src.matchAll(/\bfloat\s+(cl\w+)\s*\(/g)].map(m => m[1]);
    assert.ok(names.length >= 10, 'GLSL functions found');
    const pre = 'const __clamp = (x, a, b) => Math.min(Math.max(x, a), b); const __smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };';
    const G = new Function(`${pre}\n${js}; return { ${names.join(', ')} };`)();
    for (let i = 0; i < 400; i++) {
        const h = 14 * ((i * 0.6180339887) % 1), mu = -0.08 + 1.08 * ((i * 0.4142135623) % 1);
        const up = (i * 0.7548776662) % 1, tk = mu < 0 ? h * ((i * 0.3247) % 1) : h;
        const sc = L.sunColour(h, mu, tk), sky = L.skyAmbient(mu, up);
        const air = L.airInFront(h, Math.abs(mu), mu, 2 * up - 1, sc);
        for (let c = 0; c < 3; c++) {
            assert.ok(rel(G.clSunCol1(S.tauR[c], S.tauO3[c], h, mu, tk), sc[c]) < 1e-5, `sun colour ch${c} h${h} mu${mu}`);
            assert.ok(rel(G.clSky1(C.skyLow[c], C.skyHigh[c], C.twilightTint[c], C.night[c], mu, up), sky[c]) < 1e-5, 'sky');
            assert.ok(Math.abs(G.clAirTrans1(S.tauR[c], h, Math.abs(mu)) - air.trans[c]) < 1e-6, 'air trans');
            assert.ok(Math.abs(G.clAirAdd1(S.tauR[c], h, Math.abs(mu), mu, 2 * up - 1, sc[c]) - air.add[c]) < 1e-6, 'air add');
        }
        const red = up * up * 0.6;
        assert.ok(Math.abs(G.clLampFraction(red) - cityLights(red)) < 1e-6, 'lamp fraction ≡ the surface model');
        assert.ok(Math.abs(G.clDarkness(mu) - darkness(mu)) < 1e-6, 'darkness ≡ the surface model');
        assert.ok(Math.abs(G.clCityK(up, 1, 0.3) * S.lamp[0] - L.cityGlow(up, 1, 0.3)[0]) < 1e-6, 'city glow');
    }
    // The vec3 wrappers pass each channel of the right constant.
    const v = L.CLOUD_LIGHT_GLSL.split('//VEC3')[1];
    for (const ch of ['r', 'g', 'b']) {
        assert.ok(v.includes(`clSunCol1(CL_TAU_R.${ch}, CL_TAU_O3.${ch},`), `sun colour wrapper ${ch}`);
        assert.ok(v.includes(`clSky1(CL_SKY_LOW.${ch}, CL_SKY_HIGH.${ch}, CL_TWILIGHT.${ch}, CL_NIGHT.${ch},`), `sky wrapper ${ch}`);
    }
    assert.ok(!L.CLOUD_LIGHT_GLSL.includes('`'), 'no backtick in the GLSL');
    // NEGATIVE CONTROL: a retyped scale height drifts and is caught.
    const D = new Function(`${pre}\n${js.replace('CL_H_R    = 8.000000', 'CL_H_R    = 7.000000')}; return clSunCol1;`)();
    assert.ok(rel(D(S.tauR[2], S.tauO3[2], 3, 0.05, 3), L.sunColour(3, 0.05)[2]) > 0.02, 'a retyped scale height is caught');
}
ok('generated GLSL ≡ the kernel (transliterated), with a drifted constant caught');

// ── 6. The march uses the generated text and types no light constant ────────
{
    const vol = readFileSync(new URL('../js/cloud-volume.js', import.meta.url), 'utf8');
    assert.ok(vol.includes('${CLOUD_LIGHT_GLSL}'), 'cloud-volume.js interpolates CLOUD_LIGHT_GLSL');
    assert.ok(!/float\s+clChapman\s*\(/.test(vol), 'and holds no second copy');
}
ok('cloud-volume.js interpolates the one copy');
console.log(`\ncloud-light: ${n} groups passed`);
