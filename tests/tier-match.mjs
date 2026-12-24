// node tests/tier-match.mjs — the colour-matching kernel (js/tier-match.js).
import assert from 'node:assert/strict';
import {
    pairBlocks, poolPairs, fitTierMatch, applyTierMatch, matchDeltaE, srgbToLab, deltaE76,
    MIN_BLOCKS, fitToneCurve, applyToneCurve, blockMedianDeltaE, lutMap, invertFit,
} from '../js/tier-match.js';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
function t(name, fn) {
    try { fn(); pass++; console.log('  ✓', name); }
    catch (e) { fail++; console.log('  ✗', name, '\n   ', e.message); }
}

// A smooth, colourful "ground" in lat/lon: the truth both tiers photograph.
function ground(lat, lon) {
    const a = Math.sin(lat * 900) * Math.cos(lon * 700), b = Math.sin((lat + lon) * 400);
    return [110 + 60 * a + 20 * b, 120 + 40 * b - 30 * a, 90 + 50 * Math.cos(lon * 1100)];
}
// Render a picture of `bounds` at w×h; `look` maps true colour → recorded colour.
function render(bounds, w, h, look, extra = null) {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const lat = bounds.latMin + bounds.latSpan * (1 - (y + 0.5) / h);
        const lon = bounds.lonMin + bounds.lonSpan * (x + 0.5) / w;
        let v = look(ground(lat, lon));
        if (extra) v = extra(x, y, v);
        const i = (y * w + x) * 4;
        d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; d[i + 3] = v[3] ?? 255;
    }
    return { data: d, w, h, bounds };
}
const ident = (v) => v;
const G = [1.25, 0.85, 1.1], O = [-20, 18, -5];
const distort = (v) => v.map((x, ch) => (x - O[ch]) / G[ch]);       // so that G·fine + O = truth

const coarseB = { latMin: 39.70, latSpan: 0.10, lonMin: -105.05, lonSpan: 0.10 };
const fineB   = { latMin: 39.72, latSpan: 0.05, lonMin: -105.03, lonSpan: 0.05 };
const coarse = render(coarseB, 256, 256, ident);                      // ~43 m pixels
const cloud = (x, y, v) => ((Math.floor(x / 96) + 3 * Math.floor(y / 96)) % 5 === 0 ? [235, 238, 240] : v);

console.log('tier-match');

t('pairBlocks puts each fine block over the coarse pixels of the same ground', () => {
    const fine = render(fineB, 512, 512, ident);
    const p = pairBlocks(fine, coarse, 16);
    assert.equal(p.n, 32 * 32);
    // block means of a 43 m picture over 4×4 of its pixel centres vs the fine block:
    // only the sampling of a fast-varying test ground separates them
    let worst = 0;
    for (let i = 0; i < p.n; i++) worst += deltaE76(srgbToLab(p.f[i*3], p.f[i*3+1], p.f[i*3+2]), srgbToLab(p.c[i*3], p.c[i*3+1], p.c[i*3+2]));
    worst /= p.n;
    assert.ok(worst < 3, `same ground, same colour: mean block ΔE ${worst.toFixed(2)}`);
    // control: the fine window placed 0.01° off — blocks no longer agree
    const off = pairBlocks({ ...fine, bounds: { ...fineB, lonMin: fineB.lonMin + 0.01 } }, coarse, 16);
    let mean = 0; for (let i = 0; i < off.n; i++) mean += deltaE76(srgbToLab(off.f[i*3], off.f[i*3+1], off.f[i*3+2]), srgbToLab(off.c[i*3], off.c[i*3+1], off.c[i*3+2]));
    assert.ok(mean / off.n > 3 * worst, `control (misplaced) mean ΔE ${(mean / off.n).toFixed(1)}`);
});

t('a transparent pixel on either side keeps its block out', () => {
    const fine = render(fineB, 512, 512, ident, (x, y, v) => (x < 64 ? [...v, 0] : v));
    const p = pairBlocks(fine, coarse, 16);
    assert.equal(p.n, 32 * 28);
    const holey = { ...coarse, data: coarse.data.slice() };
    for (let i = 3; i < holey.data.length; i += 4) holey.data[i] = 0;
    assert.equal(pairBlocks(render(fineB, 512, 512, ident), holey, 16).n, 0);
});

t('the antimeridian: a window west of 180° pairs with a coarse picture whose lonMin is east of it', () => {
    const cB = { latMin: 10, latSpan: 0.1, lonMin: -180.02, lonSpan: 0.1 };
    const cB2 = { ...cB, lonMin: 179.98 };
    const c1 = render(cB, 128, 128, ident), c2 = { ...c1, bounds: cB2 };
    const fB = { latMin: 10.02, latSpan: 0.04, lonMin: 179.99, lonSpan: 0.04 };
    const fine = render({ ...fB, lonMin: -180.01 }, 256, 256, ident);
    const a = pairBlocks({ ...fine, bounds: fB }, c2, 16), b = pairBlocks({ ...fine, bounds: { ...fB, lonMin: -180.01 } }, c1, 16);
    assert.equal(a.n, b.n); assert.ok(a.n > 0);
    for (let i = 0; i < a.c.length; i++) assert.ok(Math.abs(a.c[i] - b.c[i]) < 1e-4);
});

t('recovers a planted gain/offset through clouds that only the fine tier has', () => {
    const fine = render(fineB, 512, 512, distort, cloud);
    const p = pairBlocks(fine, coarse, 16);
    const fit = fitTierMatch(p);
    assert.ok(fit.ok, fit.reason);
    for (let ch = 0; ch < 3; ch++) {
        assert.ok(Math.abs(fit.gain[ch] - G[ch]) < 0.03, `gain[${ch}] ${fit.gain[ch].toFixed(3)} vs ${G[ch]}`);
        assert.ok(Math.abs(fit.offset[ch] - O[ch]) < 4, `offset[${ch}] ${fit.offset[ch].toFixed(1)} vs ${O[ch]}`);
    }
    assert.ok(fit.before > 5 && fit.after < 3, `ΔE ${fit.before.toFixed(1)} → ${fit.after.toFixed(1)}`);
    assert.ok(fit.kept < p.n && fit.kept > 0.7 * p.n, `trimmed the cloud blocks: kept ${fit.kept}/${p.n}`);
    // NEGATIVE CONTROL: plain least squares chases the clouds
    const naive = fitTierMatch(p, { robust: false });
    const clear = pairBlocks(render(fineB, 512, 512, distort), coarse, 16);
    const nFit = naive.ok ? naive : { ...naive, ...naive.fitted };     // the line it WOULD draw
    const eR = matchDeltaE(clear, fit).after, eN = matchDeltaE(clear, nFit).after;
    assert.ok(naive.ok === false || eN > 2 * eR, 'control kept');
    assert.ok(eN > 3 * eR, `on clear ground: robust ΔE ${eR.toFixed(2)}, plain least squares ${eN.toFixed(2)}`);
    console.log(`    MEASURE tier_match_synth_before ${fit.before.toFixed(2)}`);
    console.log(`    MEASURE tier_match_synth_after ${fit.after.toFixed(2)}`);
});

t('applyTierMatch moves the fine picture onto the coarse colour and keeps its detail', () => {
    const fine = render(fineB, 512, 512, distort);
    const fit = fitTierMatch(pairBlocks(fine, coarse, 16));
    const before = fine.data.slice();
    applyTierMatch(fine.data, fit);
    const truth = render(fineB, 512, 512, ident);
    let worst = 0;
    for (let i = 0; i < truth.data.length; i += 4) worst = Math.max(worst, Math.abs(fine.data[i] - truth.data[i]), Math.abs(fine.data[i + 1] - truth.data[i + 1]));
    assert.ok(worst <= 4, `per-pixel error ${worst} levels after matching`);
    for (let i = 3; i < before.length; i += 4) assert.equal(fine.data[i], before[i]);
});

t('one pool for several tiles gives them ONE transform', () => {
    const half = (lonMin) => render({ ...fineB, lonMin, lonSpan: 0.025 }, 256, 512, distort);
    const a = pairBlocks(half(fineB.lonMin), coarse, 16), b = pairBlocks(half(fineB.lonMin + 0.025), coarse, 16);
    const pooled = fitTierMatch(poolPairs([a, b]));
    const whole = fitTierMatch(pairBlocks(render(fineB, 512, 512, distort), coarse, 16));
    for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(pooled.gain[ch] - whole.gain[ch]) < 0.01);
});

t('refuses rather than pulls toward a bad match', () => {
    // too few blocks
    const tiny = pairBlocks(render(fineB, 64, 64, distort), coarse, 16);
    assert.ok(tiny.n < MIN_BLOCKS);
    assert.equal(fitTierMatch(tiny).reason, 'too-few-blocks');
    // a different scene altogether (most blocks disagree): never a fit
    const other = render(fineB, 512, 512, (v) => [255 - v[1], v[2], 255 - v[0]], (x, y, v) => (((x >> 5) + (y >> 5)) % 2 ? [v[0] * 0.3, v[1] * 1.9, 30] : v));
    const r = fitTierMatch(pairBlocks(other, coarse, 16));
    assert.equal(r.ok, false, `got a fit: gain ${r.gain}`);
    assert.deepEqual(r.gain, [1, 1, 1]);
    // an implausible stretch
    // an INVERTED relation (a snow-bright day under a dark city, measured over Denver): never a colour
    const wild = fitTierMatch(pairBlocks(render(fineB, 512, 512, (v) => v.map(x => 255 - x)), coarse, 16));
    assert.ok(wild.fitted.gain.every(g => g < 0), `fitted ${wild.fitted.gain}`);
    assert.equal(wild.reason, 'implausible');
    // a refused fit leaves the pixels alone
    const px = new Uint8ClampedArray([10, 20, 30, 255]);
    applyTierMatch(px, wild);
    assert.deepEqual([...px], [10, 20, 30, 255]);
});

t('srgbToLab: white, black and a known red', () => {
    const w = srgbToLab(255, 255, 255), k = srgbToLab(0, 0, 0), r = srgbToLab(255, 0, 0);
    assert.ok(Math.abs(w[0] - 100) < 0.05 && Math.hypot(w[1], w[2]) < 0.05);
    assert.ok(Math.abs(k[0]) < 1e-9);
    assert.ok(Math.abs(r[0] - 53.24) < 0.1 && Math.abs(r[1] - 80.09) < 0.2 && Math.abs(r[2] - 67.20) < 0.2);
});

// ── match UP: the pooled tone curve ──
// A planted S-shaped, SATURATING tone curve (what a TCI stretch does), with
// 15 % of blocks replaced by cloud in the reference only.
function lcg(seed) { let x = seed >>> 0; return () => ((x = (1664525 * x + 1013904223) >>> 0) / 2 ** 32); }
const planted = (ch, v) => Math.min(255, 255 / (1 + Math.exp(-(v - (110 + 10 * ch)) / (28 + 4 * ch))));
function curvePairs(seed, n, cloudy = 0.15) {
    const r = lcg(seed), f = new Float32Array(3 * n), c = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
        const base = 20 + 210 * r(), isCloud = r() < cloudy;
        for (let ch = 0; ch < 3; ch++) {
            const v = Math.max(0, Math.min(255, base + 25 * (r() - 0.5)));
            f[i * 3 + ch] = v;
            c[i * 3 + ch] = isCloud ? 245 : planted(ch, v) + 3 * (r() - 0.5);
        }
    }
    return { f, c, n };
}

t('fitToneCurve recovers a planted saturating curve through clouds; a line cannot (negative control)', () => {
    const train = [curvePairs(1, 6000), curvePairs(2, 6000)], held = curvePairs(3, 6000, 0);
    const fit = fitToneCurve(train);
    assert.ok(fit.ok);
    let worst = 0;
    for (let ch = 0; ch < 3; ch++) for (let v = 30; v <= 225; v++) worst = Math.max(worst, Math.abs(fit.lut[ch][v] - planted(ch, v)));
    assert.ok(worst < 4, `curve within 4 levels of the planted one over the data range (worst ${worst.toFixed(1)})`);
    const viaCurve = blockMedianDeltaE(held, lutMap(fit.lut));
    const line = fitTierMatch(poolPairs(train), { estimator: 'moments' });
    const g = line.fitted?.gain || line.gain, o = line.fitted?.offset || line.offset;
    const viaLine = blockMedianDeltaE(held, (ch, v) => g[ch] * v + o[ch]);
    console.log(`    MEASURE tone_curve_synth_curve ${viaCurve.toFixed(2)}`);
    console.log(`    MEASURE tone_curve_synth_line ${viaLine.toFixed(2)}`);
    assert.ok(viaCurve < 1.5, `held-out ΔE through the curve ${viaCurve.toFixed(2)}`);
    assert.ok(viaLine > 2 * viaCurve, `a line is worse (${viaLine.toFixed(2)})`);
});

t('fitToneCurve is monotone even when the bin medians are not; applyToneCurve leaves alpha alone', () => {
    const p = curvePairs(4, 4000);
    for (let i = 0; i < p.n; i++) if (Math.round(p.f[i * 3]) >= 100 && Math.round(p.f[i * 3]) < 110) p.c[i * 3] = 10;   // a dip
    const fit = fitToneCurve([p]);
    for (let ch = 0; ch < 3; ch++) for (let v = 1; v < 256; v++) assert.ok(fit.lut[ch][v] >= fit.lut[ch][v - 1], `ch ${ch} non-decreasing at ${v}`);
    const d = new Uint8ClampedArray([100, 100, 100, 7, 200, 50, 0, 255]);
    applyToneCurve(d, fit.lut);
    assert.equal(d[3], 7); assert.equal(d[7], 255);
    assert.equal(d[0], fit.lut[0][100]); assert.equal(d[5], fit.lut[1][50]);
    assert.equal(fitToneCurve([{ f: new Float32Array(3), c: new Float32Array(3), n: 1 }]).ok, false);
});

t('invertFit undoes a fit; the moments estimator is symmetric (moved↔reference gives the inverse)', () => {
    const p = curvePairs(5, 3000, 0);
    for (let i = 0; i < p.n * 3; i++) p.c[i] = 1.4 * p.f[i] - 20 + 2 * Math.sin(i);      // a line, no saturation
    const a = fitTierMatch(p, { estimator: 'moments' }), b = fitTierMatch({ f: p.c, c: p.f, n: p.n }, { estimator: 'moments' });
    const inv = invertFit(a);
    for (let ch = 0; ch < 3; ch++) {
        assert.ok(Math.abs(inv.gain[ch] - b.gain[ch]) < 0.01, `gain ${inv.gain[ch]} vs ${b.gain[ch]}`);
        assert.ok(Math.abs(inv.offset[ch] - b.offset[ch]) < 1.5, `offset ${inv.offset[ch]} vs ${b.offset[ch]}`);
    }
});

t('js/tier-looks-data.js is the bake of the stored REAL pairs (scripts/build-tier-looks.mjs --check)', () => {
    execFileSync(process.execPath, [new URL('../scripts/build-tier-looks.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
});

console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
if (fail) process.exit(1);
