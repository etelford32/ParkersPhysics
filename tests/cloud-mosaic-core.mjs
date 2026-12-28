#!/usr/bin/env node
/**
 * cloud-mosaic-core.mjs
 *
 * Pure-Node smoke test for js/cloud-mosaic-core.js — the pixel math behind
 * the GIBS cloud mosaic (normalization, disc feathering, two-tier weighted
 * compositing, coverage analysis, snapshot TIME candidates).
 *
 * The regressions locked in here are exactly the ones that produced the
 * "vertical line of clouds" artifact on earth.html:
 *   1. Product decode: IR colour → kelvin → contrast with the ground
 *      (js/ir-brightness.js; its own gate is ir-brightness.mjs), GeoColor deserts NOT cloud,
 *      COT-transparent = observed-clear (never "unobserved").
 *   2. Disc feather: full weight at nadir, smooth C0 fade, zero past 76°,
 *      antimeridian wrap for the Himawari disc.
 *   3. Compositing: overlapping discs blend without a hard step; stale
 *      fill never dilutes fresh primary data; disc gaps stay honest.
 *   4. Gap finder: a synthetic uncovered lune is located and measured.
 *   5. TIME candidates: freshest-first real timestamps, date-only tail.
 *
 * Exits 0 on pass, non-zero on failure.
 */

import assert from 'node:assert/strict';

const {
    productKind, cloudinessFromPixel, discWeight,
    MosaicAccumulator, widestLowArc, gibsTimeCandidates, toUtcDate,
    cloudTopHeightKm, IR_BT_WARM_K, IR_BT_COLD_K,
    isBlankFrame, blankFrameStats, BLANK_ALPHA_FLOOR, BLANK_MIN_OPAQUE_FRACTION,
} = await import('../js/cloud-mosaic-core.js');
const { encodeAgeCode } = await import('../js/cloud-time.js');
const { decodePng, irPixel, SYNTHETIC_IR, SYNTHETIC_COT } = await import('./helpers/cloud-source.mjs');

let pass = 0, fail = 0;
function check(name, fn) {
    try { fn(); pass++; console.log('  ✓', name); }
    catch (e) { fail++; console.error('  ✗', name, '\n     ', e.message); }
}

const px = [0, 0];

// Tiny 36×18 globe (10°/px). Helper paints a full-frame product.
const W = 36, H = 18;
function flatImage(r, g, b, a) {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { d[i*4] = r; d[i*4+1] = g; d[i*4+2] = b; d[i*4+3] = a; }
    return d;
}
const colOfLon = lon => Math.min(W - 1, Math.floor(((lon + 180) / 360) * W));
const rowOfLat = lat => Math.min(H - 1, Math.floor(((90 - lat) / 180) * H));
const alphaAt = (out, lon, lat) => out.data[(rowOfLat(lat) * W + colOfLon(lon)) * 4 + 3];
const grayAt  = (out, lon, lat) => out.data[(rowOfLat(lat) * W + colOfLon(lon)) * 4];

/** A flat infrared picture of one temperature, in band 13's own colours. */
const ir = (k) => flatImage(...irPixel(k));
/** Warm sea (298 K at 2 m) under everything. */
const WARM = { surfaceK: () => 298 };
const COLD = 215;

// ── 1. Product classification ───────────────────────────────────────────────
check('productKind classifies the live layer chains', () => {
    assert.equal(productKind('GOES-East_ABI_GeoColor'), 'geocolor');
    assert.equal(productKind('GOES-East_ABI_Band13_Clean_Infrared'), 'ir');
    assert.equal(productKind('VIIRS_NOAA20_Brightness_Temp_BandI5_Day'), 'viirs');
    assert.equal(productKind('MODIS_Terra_Cloud_Optical_Thickness'), 'cot');
    assert.equal(productKind('MODIS_Terra_CorrectedReflectance_TrueColor'), 'truecolor');
    assert.equal(productKind('Some_Future_Layer'), 'truecolor'); // conservative default
});

// ── 2. Per-pixel decode ──────────────────────────────────────────────────────
check('IR: cold top = cloud, ground at its own temperature = clear, both fully observed', () => {
    const read = (k) => { const acc = new MosaicAccumulator(W, H); acc.addRegion(ir(k), 'ir', 0, 'primary');
        const o = acc.finalize(null, WARM); return [grayAt(o, 0, 0), alphaAt(o, 0, 0)]; };
    assert.ok(read(215)[0] > 245, `deep convection should read overcast, got ${read(215)[0]}`);
    assert.ok(read(296)[0] < 12, `warm sea should read clear, got ${read(296)[0]}`);
    assert.equal(read(215)[1], 255);
    assert.equal(read(296)[1], 255, 'clear-sky IR is still a confident observation');
});

check('GeoColor: white cloud reads high, Sahara tan reads low', () => {
    cloudinessFromPixel(240, 242, 245, 255, 'geocolor', px);
    const cloud = px[0];
    cloudinessFromPixel(210, 180, 140, 255, 'geocolor', px);   // desert tan
    const desert = px[0];
    assert.ok(cloud > 0.85, `white cloud should read >0.85, got ${cloud}`);
    assert.ok(desert < 0.45, `desert should read <0.45, got ${desert}`);
    assert.ok(cloud > 2 * desert, 'cloud must clearly dominate desert');
});

check('COT: transparent = observed CLEAR at reduced confidence (the wedge fix)', () => {
    cloudinessFromPixel(0, 0, 0, 0, 'cot', px);
    assert.equal(px[0], 0, 'no retrieval decodes as clear');
    assert.ok(px[1] > 0.3 && px[1] < 0.6,
        `no-retrieval confidence should be moderate (got ${px[1]}) — 0 would ` +
        'hand clear skies back to the procedural cloud generator');
    cloudinessFromPixel(200, 200, 200, 255, 'cot', px);
    assert.ok(px[0] > 0.8, 'thick retrieval reads cloudy');
});

check('non-COT transparent pixels are genuinely unobserved (conf 0)', () => {
    const none = new MosaicAccumulator(W, H);
    none.addRegion(flatImage(0, 0, 0, 0), 'ir', 0, 'primary');
    none.addRegion(flatImage(0, 0, 0, 255), 'viirs', null, 'fill');   // VIIRS paints no-data black
    assert.equal(alphaAt(none.finalize(null, WARM), 0, 0), 0);
    cloudinessFromPixel(0, 0, 0, 0, 'geocolor', px);
    assert.equal(px[1], 0);
});

// ── 3. Disc feather ─────────────────────────────────────────────────────────
check('discWeight: 1 at nadir, 0 past the limb, smooth in between', () => {
    assert.equal(discWeight(1, 0), 1, 'sub-satellite point');
    assert.equal(discWeight(1, 80), 0, '80° off-nadir is past the feather');
    const mid = discWeight(1, 68);
    assert.ok(mid > 0.05 && mid < 0.95, `feather band should be partial, got ${mid}`);
    // Monotone decrease across the feather band — no ripples that would
    // re-introduce rings at the disc edge.
    let prev = 1.01;
    for (let d = 55; d <= 78; d += 1) {
        const w = discWeight(1, d);
        assert.ok(w <= prev + 1e-9, `weight must not increase (${d}°)`);
        prev = w;
    }
});

check('discWeight uses great-circle angle (latitude tightens the disc)', () => {
    const eq  = discWeight(Math.cos(0), 55);
    const hi  = discWeight(Math.cos(65 * Math.PI / 180), 55);
    assert.ok(eq > hi, 'same Δlon must weigh less at 65° latitude than at the equator');
});

// ── 4. Compositor ───────────────────────────────────────────────────────────
check('two overlapping discs blend without a hard confidence step', () => {
    const acc = new MosaicAccumulator(W, H);
    const img = ir(COLD);          // overcast IR
    acc.addRegion(img, 'ir', -75, 'primary');
    acc.addRegion(img, 'ir', 0, 'primary');
    const out = acc.finalize(null, WARM);
    // Scan the equator row between the two sub-satellite points: alpha must
    // never jump more than the feather's per-10°-pixel slope allows. The old
    // source-over compositor jumped 255 → 0 in one pixel at the disc edge.
    const j = rowOfLat(0);
    let maxStep = 0;
    for (let i = colOfLon(-75); i < colOfLon(0); i++) {
        const a0 = out.data[(j * W + i) * 4 + 3];
        const a1 = out.data[(j * W + i + 1) * 4 + 3];
        maxStep = Math.max(maxStep, Math.abs(a1 - a0));
    }
    assert.ok(maxStep < 200, `confidence step between discs too hard: ${maxStep}/255`);
    assert.equal(alphaAt(out, -75, 0), 255, 'nadir fully confident');
});

check('fresh primary data is not diluted by stale fill (two-tier rule)', () => {
    const acc = new MosaicAccumulator(W, H);
    acc.addRegion(ir(COLD), 'ir', 0, 'primary');   // overcast disc
    acc.addRegion(flatImage(0, 0, 0, 0), 'cot', null, 'fill');          // MODIS says clear everywhere
    const out = acc.finalize(null, WARM);
    const atNadir = grayAt(out, 0, 0);
    assert.ok(atNadir > 230,
        `disc nadir must stay overcast despite clear fill underneath, got ${atNadir}/255`);
    // Far outside the disc the fill's observed-clear should rule.
    assert.ok(grayAt(out, 180, 0) < 10, 'antipode reads clear from fill');
    const antipodeConf = alphaAt(out, 180, 0);
    assert.ok(antipodeConf > 60 && antipodeConf < 200,
        `antipode confidence should be the fill's moderate value, got ${antipodeConf}`);
});

check('Himawari-style disc wraps the antimeridian', () => {
    const acc = new MosaicAccumulator(W, H);
    acc.addRegion(ir(COLD), 'ir', 140.7, 'primary');
    const out = acc.finalize(null, WARM);
    assert.ok(alphaAt(out, -170, 0) > 200,
        'a 140.7°E disc must still be confident at 170°W (49° away through the antimeridian)');
    assert.equal(alphaAt(out, -40, 0), 0, 'the far side of the globe is unobserved');
});

check('coverage stats + gap finder locate an uncovered lune', () => {
    const acc = new MosaicAccumulator(W, H);
    // Discs at -137, -75 and 141 — the Meteosat sector (~0–60°E) left dark,
    // simulating the layer-ID-rot failure that painted the original wedge.
    const img = ir(COLD);
    for (const subLon of [-137, -75, 141]) acc.addRegion(img, 'ir', subLon, 'primary');
    const { stats } = acc.finalize(null, WARM);
    assert.ok(stats.coverage > 0.4 && stats.coverage < 0.98,
        `partial coverage expected, got ${stats.coverage}`);
    assert.ok(stats.gapMaxDeg >= 20, `should report a wide gap, got ${stats.gapMaxDeg}°`);
    assert.ok(stats.gapCenterLon > 0 && stats.gapCenterLon < 90,
        `gap centre should fall in the missing Meteosat sector, got ${stats.gapCenterLon}°`);
});

// ── 4b. Cloud-top height channel (Phase 2.3) ────────────────────────────────
/** B's code for a temperature. */
const CODE = (k) => 255 * (IR_BT_WARM_K - k) / (IR_BT_WARM_K - IR_BT_COLD_K);
const blueAt = (out, lon, lat) => out.data[(rowOfLat(lat) * W + colOfLon(lon)) * 4 + 2];

check('IR discs write top-coldness into B; non-IR products leave B at 0', () => {
    const acc = new MosaicAccumulator(W, H);
    acc.addRegion(ir(COLD), 'ir', 0, 'primary');       // cold tops
    const out = acc.finalize(null, WARM);
    assert.ok(Math.abs(blueAt(out, 0, 0) - CODE(COLD)) <= 2, `coldness of ${COLD} K, got ${blueAt(out, 0, 0)}`);
    assert.equal(blueAt(out, -110, 0), 0, 'outside the disc: no IR estimate');

    const geo = new MosaicAccumulator(W, H);
    geo.addRegion(flatImage(240, 242, 245, 255), 'geocolor', 0, 'primary'); // bright RGB cloud
    const outGeo = geo.finalize(null, WARM);
    assert.equal(blueAt(outGeo, 0, 0), 0, 'GeoColor carries no BT signal');
    assert.ok(outGeo.data[(rowOfLat(0) * W + colOfLon(0)) * 4] > 200,
        'GeoColor cloudiness (R) still composites normally');
});

check('warm-top IR (low deck) reads low coldness; overlapping discs blend B', () => {
    const acc = new MosaicAccumulator(W, H);
    acc.addRegion(ir(280), 'ir', -75, 'primary');
    acc.addRegion(ir(COLD), 'ir', 0, 'primary');
    const out = acc.finalize(null, WARM);
    const warmOnly = blueAt(out, -110, 0);   // deep in the −75° disc only
    const coldOnly = blueAt(out, 35, 0);     // deep in the 0° disc only
    const mid      = blueAt(out, -37, 0);    // overlap → weighted between
    assert.ok(Math.abs(warmOnly - CODE(280)) <= 2, `280 K top, got ${warmOnly}`);
    assert.ok(Math.abs(coldOnly - CODE(COLD)) <= 2);
    assert.ok(mid > warmOnly && mid < coldOnly,
        `overlap must blend between the discs, got ${mid}`);
});

check('cloudTopHeightKm decodes the coldness axis against a 2 m reference', () => {
    // coldness 1 → BT 195 K = −78.15 °C. T2m 25 °C → (25 + 78.15)/6.5 ≈ 15.87 km.
    const deep = cloudTopHeightKm(1, 25);
    assert.ok(Math.abs(deep - (25 - (IR_BT_COLD_K - 273.15)) / 6.5) < 1e-9);
    assert.ok(deep > 15 && deep < 16.5, `deep convection ≈ 15.9 km, got ${deep}`);
    // coldness 0 → no estimate (accumulator writes 0 for "no IR").
    assert.equal(cloudTopHeightKm(0, 25), null);
    assert.equal(cloudTopHeightKm(0.5, NaN), null);
    // Warm shallow top over a cold surface clamps at 0, never negative.
    assert.equal(cloudTopHeightKm(0.05, -40), 0);
    // Constants sanity — the CLOUD_FRAG ramp (26.85 − b·105 °C) must match.
    assert.ok(Math.abs((IR_BT_WARM_K - 273.15) - 26.85) < 1e-9);
    assert.equal(IR_BT_WARM_K - IR_BT_COLD_K, 105);
});

// ── 4c. Disc age channel (Phase 0.6) ────────────────────────────────────────
const greenAt = (out, lon, lat) => out.data[(rowOfLat(lat) * W + colOfLon(lon)) * 4 + 1];

check('G carries each disc\'s age behind the newest; the newest disc and fill-only pixels read 0', () => {
    const acc = new MosaicAccumulator(W, H);
    const img = ir(COLD);
    acc.addRegion(img, 'ir', -75, 'primary', 0);     // the newest disc
    acc.addRegion(img, 'ir', 140, 'primary', 30);    // 30 min behind
    acc.addRegion(flatImage(0, 0, 0, 0), 'cot', null, 'fill');
    const out = acc.finalize(null, WARM);
    assert.equal(greenAt(out, -75, 0), 0, 'newest disc: age 0');
    assert.equal(greenAt(out, 140, 0), encodeAgeCode(30), '30 min → code 15');
    assert.equal(greenAt(out, 30, 0), 0, 'fill-only pixel (no primary disc) carries no age');
    // R is still cloudiness — G no longer duplicates it.
    assert.ok(grayAt(out, 140, 0) > 230);
    assert.notEqual(greenAt(out, 140, 0), grayAt(out, 140, 0));
    // The B (IR coldness) and A (confidence) channels are untouched by the age.
    assert.ok(Math.abs(blueAt(out, 140, 0) - CODE(COLD)) <= 2);
    assert.equal(alphaAt(out, 140, 0), 255);
});

check('overlapping discs of different ages blend the age by weight; a legacy call without ageMin is age 0', () => {
    const acc = new MosaicAccumulator(W, H);
    const img = ir(COLD);
    acc.addRegion(img, 'ir', -75, 'primary', 0);
    acc.addRegion(img, 'ir', 0, 'primary', 60);
    const out = acc.finalize(null, WARM);
    const mid = greenAt(out, -37, 0);
    assert.ok(mid > 0 && mid < encodeAgeCode(60), `overlap blends between 0 and ${encodeAgeCode(60)}, got ${mid}`);
    assert.equal(greenAt(out, 35, 0), encodeAgeCode(60));
    const legacy = new MosaicAccumulator(W, H);
    legacy.addRegion(img, 'ir', 0, 'primary');
    assert.equal(greenAt(legacy.finalize(null, WARM), 0, 0), 0);
});

// ── 4d. Blank-200 detector (Phase 0.7) ──────────────────────────────────────
check('a transparent PNG (GIBS out-of-range 200) is blank; a real IR disc and a sparse COT composite are not', () => {
    // The synthetic fixtures the browser gates serve: a banded IR frame and
    // a fully transparent COT frame, decoded from real PNG bytes.
    const cot = decodePng(SYNTHETIC_COT);
    assert.equal(isBlankFrame(cot.data), true, 'all-alpha-0 PNG is a blank-200');
    assert.equal(blankFrameStats(cot.data).opaqueFraction, 0);
    const ir = decodePng(SYNTHETIC_IR);
    assert.equal(isBlankFrame(ir.data), false);
    assert.equal(blankFrameStats(ir.data).opaqueFraction, 1);
    // A COT composite with retrievals on 2 % of pixels is a REAL frame.
    const sparse = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i += 50) sparse[i * 4 + 3] = 255;
    assert.equal(isBlankFrame(sparse), false, 'sparse retrievals are not blank');
    assert.ok(Math.abs(blankFrameStats(sparse).opaqueFraction - Math.ceil(W * H / 50) / (W * H)) < 1e-9);
    // Alpha just under the floor is transparent; stride sampling agrees.
    const faint = new Uint8ClampedArray(W * H * 4).fill(BLANK_ALPHA_FLOOR - 1);
    assert.equal(isBlankFrame(faint), true);
    assert.equal(isBlankFrame(ir.data, { stride: 7 }), false);
    assert.equal(BLANK_MIN_OPAQUE_FRACTION, 0.001);
});

check('widestLowArc handles wrap-around and all-covered/all-gap edges', () => {
    assert.equal(widestLowArc([1, 1, 1, 1], 0.3).lenBands, 0);
    assert.equal(widestLowArc([0, 0, 0, 0], 0.3).lenBands, 4);
    const r = widestLowArc([0.1, 1, 1, 1, 1, 1, 0.1, 0.1], 0.3);   // wraps 6,7,0
    assert.equal(r.lenBands, 3);
    assert.equal(r.center, 7);
});

// ── 5. TIME candidates ──────────────────────────────────────────────────────
check('gibsTimeCandidates: freshest-first timestamps, date-only tail', () => {
    const now = Date.UTC(2026, 6, 12, 14, 18, 33);   // 2026-07-12T14:18:33Z
    const c = gibsTimeCandidates(now);
    assert.equal(c[0].time, '2026-07-12T13:50:00Z', 'floor(now − 20 min lag) to 10-min cadence');
    assert.equal(c[1].time, '2026-07-12T13:20:00Z');
    assert.equal(c[2].time, '2026-07-12T12:20:00Z');
    assert.equal(c[3].time, '2026-07-12', 'date-only compatibility net');
    assert.equal(c[4].time, '2026-07-11');
    assert.equal(c[3].timestampMs, null);
    for (let i = 1; i < 3; i++) {
        assert.ok(c[i].timestampMs < c[i - 1].timestampMs, 'strictly older as we walk back');
    }
});

check('gibsTimeCandidates: explicit replay target — no lag, no date-only fallback', () => {
    // A scrubbed instant is a REQUEST for that instant. The ingest lag is a
    // property of "now", not of an archived frame, and the date-only tail
    // would hand back a frame from an unknown hour under a labelled time.
    const target = Date.UTC(2026, 6, 12, 9, 47, 12);   // 2026-07-12T09:47:12Z
    const c = gibsTimeCandidates(target, { lagMin: 0, backMin: [0, 10, 30], dateFallback: false });
    assert.equal(c.length, 3, 'exactly the timestamped walk-back, nothing date-only');
    assert.equal(c[0].time, '2026-07-12T09:40:00Z', 'floor to cadence with no lag');
    assert.equal(c[1].time, '2026-07-12T09:30:00Z');
    assert.equal(c[2].time, '2026-07-12T09:10:00Z');
    assert.ok(c.every(x => x.timestampMs != null));
});

check('toUtcDate formats in UTC', () => {
    assert.equal(toUtcDate(Date.UTC(2026, 0, 2, 0, 30)), '2026-01-02');
});

// ─────────────────────────────────────────────────────────────────────────────
console.log(`\ncloud-mosaic-core: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
