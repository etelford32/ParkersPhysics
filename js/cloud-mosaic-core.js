/**
 * cloud-mosaic-core.js — pure pixel math for the GIBS cloud mosaic.
 *
 * THREE-free and DOM-free on purpose (same pattern as js/temp-ramp.js):
 * js/cloud-imagery.js wraps these functions in canvas/texture glue, and
 * tests/cloud-mosaic-core.mjs exercises them byte-for-byte under Node.
 *
 * WHY THIS MODULE EXISTS — the "line of clouds" post-mortem
 * ─────────────────────────────────────────────────────────
 * The original mosaic drew four RAW GIBS products (GeoColor RGB, three
 * different IR brightness-temperature palettes, MODIS Cloud Optical
 * Thickness) onto one canvas with source-over and let the shader read
 * `.r` as "cloudiness". That coagulated several unrelated encodings into
 * one channel:
 *
 *   • GeoColor daytime deserts (Sahara tan, r≈0.82) read as ~full cloud,
 *     while the SAME ground 20° east — inside the Meteosat IR disc —
 *     read as clear. The product boundary rendered as a sharp
 *     cloud/no-cloud line following the disc edge: the visible seam.
 *   • Disc edges were hard cut (alpha 1 → 0 in one pixel), so wherever
 *     coverage ended, the shader snapped from measured data to
 *     procedural fill (base density 0.72) in a single fragment — a
 *     drawn-on line, widest at high latitude where discs diverge.
 *   • MODIS Cloud Optical Thickness is transparent where NO CLOUD was
 *     retrieved, so "clear sky" and "not observed" were both alpha=0.
 *     The shader treats alpha=0 as unobserved → dense procedural fill.
 *     Net effect: the CLEARER the real sky, the CLOUDIER the render —
 *     any disc gap or COT-clear lune rendered as a wedge of fake cloud
 *     with hard edges.
 *
 * The fix implemented here: normalize every product to one physical
 * quantity — cloudiness in [0,1] plus an observation confidence — BEFORE
 * compositing, feather geostationary disc edges by view angle, and blend
 * overlaps by weight instead of paint order. The output texture's red
 * channel IS cloud fraction (linear, no sRGB) and alpha IS confidence.
 *
 * Exports:
 *   productKind(layerId)                  → 'ir' | 'ahi' | 'viirs' | 'geocolor' | 'cot' | 'truecolor'
 *                                           (infrared decodes in js/ir-brightness.js)
 *   cloudinessFromPixel(r,g,b,a,kind,out) → writes [cloudiness, confidence] into out
 *   discWeight(cosLat, dLonDeg)           → feathered geostationary view weight
 *   MosaicAccumulator                     → two-tier (primary/fill) weighted compositor
 *   blankFrameStats / isBlankFrame        → the GIBS blank-200 detector (below)
 *   gibsTimeCandidates(nowMs, opts)       → freshest-first TIME values for sub-daily layers
 *   toUtcDate(ms|Date)                    → 'YYYY-MM-DD'
 *
 * Output channels (finalize): R cloudiness · G disc AGE (minutes behind the
 * newest disc, cloud-time.js encodeAgeCode — Phase 0.6; G used to duplicate
 * R) · B IR top-coldness · A confidence.
 */

import { encodeAgeCode } from './cloud-time.js';
import { decodeRow, mendRow, clearSkyAt, clearSkyGrid, cloudinessFromContrast, cloudinessOverSea, seaClearK, seaTempK, openSea, gridAt, slantK, cosViewOf, irPaletteOf } from './ir-brightness.js';
import { compositeKelvin, COMPOSITE } from './gmgsi.js';

// ── Product classification ───────────────────────────────────────────────────
// Layer IDs are the only reliable signal for how to decode a snapshot's
// pixels. Anything unrecognized decodes with the conservative truecolor
// rules (low confidence) rather than being trusted as cloudiness.
export function productKind(layerId) {
    const id = String(layerId || '');
    if (/GeoColor/i.test(id))                     return 'geocolor';
    const ir = irPaletteOf(id);
    if (ir) return ir === 'abi' ? 'ir' : ir;
    if (/Cloud_Optical_Thickness/i.test(id))      return 'cot';
    return 'truecolor';
}

// Decode calibration, per product family. Grouped here so a recalibration
// (e.g. GIBS changes an IR palette) is a one-line diff verified by tests.
export const PRODUCT_PARAMS = {
    // Infrared has no entry here: its colours are turned back into kelvin
    // (js/ir-brightness.js) and compared with the ground in finalize().
    // GeoColor: true-colour by day, blue-tinted IR + city lights by night.
    // Clouds are bright AND unsaturated; deserts/snowfields are bright but
    // saturated, so saturation gates the luminance signal. This is an
    // inference, not a measurement → confidence discount.
    geocolor:  { lumClear: 0.35, lumOvercast: 0.80, satZero: 0.45, satRange: 0.30, confScale: 0.90 },
    // MODIS Cloud Optical Thickness: transparent = NO RETRIEVAL, which for
    // a daily global composite mostly means "clear sky", not "unseen".
    // Treat transparent as clear at reduced confidence (clearConf) so clear
    // regions stop being handed to the procedural cloud generator — that
    // inversion (clear sky → dense fake cloud) was a root cause of the
    // wedge artifact. Retrieval pixels decode by palette luminance.
    cot:       { lumClear: 0.05, lumOvercast: 0.65, confScale: 0.80, clearConf: 0.45 },
    // Corrected-reflectance true colour: last-ditch fallback. Bright
    // deserts/snow partially gate via saturation but polar snow is
    // achromatic like cloud — hence the lowest confidence of the family.
    truecolor: { lumClear: 0.35, lumOvercast: 0.80, satZero: 0.45, satRange: 0.30, confScale: 0.70 },
};

const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
/** 0–1 → a channel byte, the way finalize() writes it. */
export const encodeUnit = (x) => Math.round(clamp01(x) * 255);

/**
 * Decode one RGBA pixel (0–255 channels) of a GIBS product into
 * [cloudiness 0–1, confidence 0–1], written into `out` (length-2 array;
 * caller reuses it — this runs per pixel on 2M-pixel images, so no
 * allocation per call).
 */
export function cloudinessFromPixel(r, g, b, a, kind, out) {
    const p = PRODUCT_PARAMS[kind] || PRODUCT_PARAMS.truecolor;
    const alpha = a / 255;

    if (kind === 'cot' && alpha < 0.03) {
        // No retrieval in a daily composite ≈ observed clear (see header).
        out[0] = 0;
        out[1] = p.clearConf;
        return out;
    }
    if (alpha < 0.03) {
        // Genuinely unobserved (outside disc, swath gap in non-COT product).
        out[0] = 0;
        out[1] = 0;
        return out;
    }

    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    let c = clamp01((lum - p.lumClear) / (p.lumOvercast - p.lumClear));

    if (p.satZero !== undefined) {
        // RGB products: clouds are achromatic. Colour saturation gates the
        // luminance signal linearly — full weight at satZero−satRange and
        // below, zero at satZero and above — so bright-but-tinted ground
        // (Sahara tan, snow-melt sediment) stops reading as overcast.
        const mx = Math.max(r, g, b) / 255;
        const mn = Math.min(r, g, b) / 255;
        const sat = mx > 1e-3 ? (mx - mn) / mx : 0;
        c = clamp01(c * clamp01((p.satZero - sat) / p.satRange));
    }

    out[0] = c;
    out[1] = alpha * p.confScale;
    return out;
}

// ── IR brightness temperature → cloud-top height (Phase 2.3) ─────────────────
// IR display palettes map luminance linearly cold=bright; the decode's
// (lum − lumClear)/(lumOvercast − lumClear) normalisation is therefore also a
// "top coldness" axis. These constants anchor that axis in Kelvin so the
// client can convert coldness → brightness temperature → height via a
// standard-lapse assumption against the 2 m surface temperature it already
// holds in the weather grid. Keep in lockstep with the 26.85 − b·105 ramp in
// CLOUD_FRAG (js/earth-skin.js).
export const IR_BT_WARM_K = 300;   // coldness 0 → warm surface / low top
export const IR_BT_COLD_K = 195;   // coldness 1 → overshooting deep convection

/**
 * Estimated cloud-top height (km) from a mosaic B-channel coldness sample
 * and the co-located 2 m temperature. Returns null when there is no IR
 * estimate (coldness ≤ 0 — the accumulator writes 0 for "no IR saw this
 * pixel", and a genuinely ~300 K top is below any interesting height
 * anyway). Clamped to [0, 18] km.
 *
 * @param {number} coldness01     mosaic B channel, 0..1
 * @param {number} surfaceTempC   2 m temperature at the same point, °C
 * @param {number} [lapseKPerKm]  assumed environmental lapse rate
 */
export function cloudTopHeightKm(coldness01, surfaceTempC, lapseKPerKm = 6.5) {
    if (!(coldness01 > 0) || !Number.isFinite(surfaceTempC)) return null;
    const btC = (IR_BT_WARM_K - coldness01 * (IR_BT_WARM_K - IR_BT_COLD_K)) - 273.15;
    return Math.max(0, Math.min(18, (surfaceTempC - btC) / lapseKPerKm));
}

// ── Geostationary disc feather ───────────────────────────────────────────────
// View angle θ from the sub-satellite point: cosθ = cos(lat)·cos(Δlon).
// Full weight inside 60°, eased to zero by 76° — past ~70° the pixels are
// limb-smeared parallax junk that GIBS reprojection stretches into exactly
// the kind of bright arc the old hard-cut compositor showed as a seam.
const FEATHER_FULL_DEG = 60;
const FEATHER_ZERO_DEG = 76;
const COS_FULL = Math.cos(FEATHER_FULL_DEG * Math.PI / 180);
const COS_ZERO = Math.cos(FEATHER_ZERO_DEG * Math.PI / 180);

/**
 * @param {number} cosLat  cos(latitude) — precomputed per row by the caller
 * @param {number} dLonDeg longitude offset from sub-satellite point, degrees
 *                         (caller wraps into [-180, 180])
 * @returns weight in [0,1], smooth (C¹) across the feather band
 */
export function discWeight(cosLat, dLonDeg) {
    const cosTheta = cosLat * Math.cos(dLonDeg * Math.PI / 180);
    if (cosTheta >= COS_FULL) return 1;
    if (cosTheta <= COS_ZERO) return 0;
    const t = (cosTheta - COS_ZERO) / (COS_FULL - COS_ZERO);
    return t * t * (3 - 2 * t);   // smoothstep
}

// ── Two-tier weighted compositor ─────────────────────────────────────────────
// Primary tier: geostationary discs — fresh (~10-min), radiometrically
// trustworthy, feather-weighted. Fill tier: polar-orbiter daily composites —
// stale but global. Fill only shows through where primary weight runs out,
// with a smooth crossfade, so a stale daily pixel can never dilute a fresh
// disc pixel (a straight weighted mean would have pulled every disc value
// toward yesterday's MODIS by ~30%).
const IR_FILL_CONF = 0.92;          // a VIIRS look is a measurement, up to ~half a day old
const isInfrared = (kind) => kind === 'ir' || kind === 'viirs' || kind === 'ahi';
export const PRIMARY_SATURATION = 0.6;   // primary weight at which fill is fully masked

/** The whole-globe grid every mosaic used before regional detail existed. */
export const GLOBAL_BOUNDS = Object.freeze({ lonMin: -180, latMin: -90, lonSpan: 360, latSpan: 180 });

export class MosaicAccumulator {
    /**
     * @param {number} width
     * @param {number} height
     * @param {{lonMin:number, latMin:number, lonSpan:number, latSpan:number}} [bounds]
     *   The equirectangular box the grid covers (row 0 = its NORTH edge).
     *   Defaults to the whole globe, with the SAME arithmetic the global grid
     *   always used (−90 + 180 is exactly 90), so the global mosaic is bit-
     *   identical. A regional box (Tier B, planRegionalDetail) may run past
     *   +180° in longitude when it straddles the antimeridian; discWeight's
     *   dLon wrap absorbs that. The finalize() band statistics assume the
     *   whole globe and are only meaningful there (diagnostics, not pixels).
     */
    constructor(width, height, bounds = GLOBAL_BOUNDS) {
        this.width  = width;
        this.height = height;
        this.bounds = bounds;
        const n = width * height;
        this._pcw = new Float32Array(n);   // primary Σ(cloudiness·w)
        this._pw  = new Float32Array(n);   // primary Σw
        this._fcw = new Float32Array(n);   // fill Σ(cloudiness·w)
        this._fw  = new Float32Array(n);   // fill Σw
        // Infrared: kelvin, not cloudiness (see _addInfraredRows). The blended
        // temperature also fills the output's B channel (cloud-top height).
        this._pkw   = new Float32Array(n);   // primary Σ(K·w)
        this._pirw  = new Float32Array(n);   // primary Σw, infrared only
        this._fkw   = new Float32Array(n);   // fill Σ(K·w)
        this._firw  = new Float32Array(n);   // fill Σw, infrared only
        // Disc AGE accumulation (Phase 0.6): Σ(ageMin·w) over PRIMARY discs,
        // normalised by the primary weight sum at finalize and written to G
        // so the shaders can advect each disc by its own lead
        // (js/cloud-time.js, "EVERY DISC HAS ITS OWN TIME").
        this._acw = new Float32Array(n);
        this._faw = new Float32Array(n);     // the same for the fill tier: Σ(ageMin·w)
        // Row/col geometry caches shared by every addRegionRows call.
        const latMax = bounds.latMin + bounds.latSpan;
        this._cosLat = new Float32Array(height);
        for (let j = 0; j < height; j++) {
            const lat = latMax - ((j + 0.5) * bounds.latSpan) / height;   // row 0 = north
            this._cosLat[j] = Math.cos(lat * Math.PI / 180);
        }
        this._lon = new Float32Array(width);
        for (let i = 0; i < width; i++) {
            this._lon[i] = bounds.lonMin + ((i + 0.5) * bounds.lonSpan) / width;
        }
    }

    /**
     * Fold rows [rowStart, rowEnd) of an equirectangular RGBA image into the
     * accumulator. Row-ranged so the browser glue can chunk the work across
     * idle slices instead of blocking the main thread for the full image.
     *
     * @param {Uint8ClampedArray} rgba   width×height×4, row 0 = 90°N
     * @param {string} kind              productKind() result
     * @param {number|null} subLonDeg    sub-satellite longitude for disc
     *                                   feathering; null = no feather (polar
     *                                   orbiter composites are already global)
     * @param {'primary'|'fill'} tier
     * @param {number} rowStart
     * @param {number} rowEnd
     * @param {number} [ageMin=0]        minutes this product's frame sits behind
     *                                   the NEWEST primary disc (Phase 0.6);
     *                                   accumulated for the primary tier only
     */
    addRegionRows(rgba, kind, subLonDeg, tier, rowStart, rowEnd, ageMin = 0, lookW = null) {
        const { width } = this;
        const primary = tier === 'primary';
        const cw = primary ? this._pcw : this._fcw;
        const w  = primary ? this._pw  : this._fw;
        const acw = this._acw;
        const age = primary && Number.isFinite(ageMin) && ageMin > 0 ? ageMin : 0;
        if (isInfrared(kind)) return this._addInfraredRows(rgba, kind, subLonDeg, primary, rowStart, rowEnd, age, lookW);
        const px = [0, 0];
        for (let j = rowStart; j < rowEnd; j++) {
            const cosLat = this._cosLat[j];
            let idx = j * width;
            let o = idx * 4;
            for (let i = 0; i < width; i++, idx++, o += 4) {
                cloudinessFromPixel(rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3], kind, px);
                let weight = px[1];
                if (weight <= 0) continue;
                if (subLonDeg !== null && subLonDeg !== undefined) {
                    let dLon = this._lon[i] - subLonDeg;
                    dLon = ((dLon + 540) % 360) - 180;    // wrap: Himawari disc crosses ±180°
                    weight *= discWeight(cosLat, dLon);
                    if (weight <= 0) continue;
                }
                cw[idx] += px[0] * weight;
                w[idx]  += weight;
                if (age > 0) acw[idx] += age * weight;
            }
        }
    }

    // Infrared keeps TEMPERATURE, not cloudiness: whether a pixel is cloud
    // depends on the ground, which is only known once every source is in.
    // Primary discs average by weight. Fill passes are ~12 h apart, so they are
    // weighted by `lookW(lon)` (lookWeight: the newest one dominates) — a plain
    // mean of a storm and where it was half a day earlier is two half-storms.
    _addInfraredRows(rgba, kind, subLonDeg, primary, rowStart, rowEnd, age, lookW) {
        const { width } = this;
        const palette = kind === 'ir' ? 'abi' : kind;
        const disc = subLonDeg !== null && subLonDeg !== undefined;
        const row = () => new Float32Array(width), mended = row();
        let up = null, cur = null, down = null;
        const read = (j, out) => (j < 0 || j >= this.height ? null : decodeRow(palette, rgba, width, j, out));
        const look = primary ? null : Float32Array.from(this._lon, (lon) => lookW ? lookW(lon) : 1);
        for (let j = rowStart; j < rowEnd; j++) {
            const cosLat = this._cosLat[j];
            let idx = j * width;
            const edge = primary ? null : this._edgeFade(rgba, j, palette);
            if (cur === null) { up = read(j - 1, row()); cur = read(j, row()); down = read(j + 1, row()); }
            else { const spare = up ?? row(); up = cur; cur = down; down = read(j + 1, spare); }
            mendRow(up, cur, down, mended);
            for (let i = 0; i < width; i++, idx++) {
                let k = mended[i];
                if (k === 0) continue;
                if (primary) {
                    let weight = rgba[idx * 4 + 3] / 255;
                    if (disc) {
                        const dLon = ((this._lon[i] - subLonDeg + 540) % 360) - 180;
                        weight *= discWeight(cosLat, dLon);
                        if (weight <= 0) continue;
                        k = slantK(k, cosViewOf(cosLat * Math.cos((dLon * Math.PI) / 180)));
                    }
                    this._pkw[idx] += k * weight;
                    this._pirw[idx] += weight;
                    if (age > 0) this._acw[idx] += age * weight;
                } else {
                    const w = look[i] * edge[i];
                    this._fkw[idx] += k * w;
                    this._firw[idx] += w;
                }
            }
        }
    }

    /**
     * NOAA's hourly world composite (js/gmgsi.js): R = infrared code, B = how
     * sure. It is hours fresher than the polar passes and covers Africa, Europe
     * and the Indian Ocean, so where it saw anything it outweighs them; they
     * keep the poles and its holes.
     */
    addCompositeRows(rgb, rowStart, rowEnd, ageMin = 0) {
        const near = (this._compositeCos ??= Float32Array.from(this._lon, (lon) =>
            Math.max(...COMPOSITE.satLons.map((s) => Math.cos(((lon - s) * Math.PI) / 180)))));
        for (let idx = rowStart * this.width, o = idx * 4; idx < rowEnd * this.width; idx++, o += 4) {
            const k = compositeKelvin(rgb[o]), sure = rgb[o + 2] / 255;
            if (k === 0 || sure === 0) continue;
            const w = COMPOSITE.overPasses * sure ** 3, j = (idx / this.width) | 0;
            this._fkw[idx] += slantK(k, cosViewOf(this._cosLat[j] * near[idx - j * this.width])) * w;
            this._firw[idx] += w;
            this._faw[idx] += Math.max(0, ageMin) * w;
        }
    }

    // A pass ends where the orbit had got to, in a straight line. Fading its
    // last ~4° of the row lets the older look underneath take over smoothly;
    // where there is no older look the weights cancel and nothing changes.
    _edgeFade(rgba, j, palette) {
        const { width } = this, reach = Math.max(1, Math.round((4 * width) / this.bounds.lonSpan));
        const wrap = this.bounds.lonSpan >= 360;
        const f = (this._edge ??= new Float32Array(width)).fill(1);
        const gap = (i) => { const o = (j * width + i) * 4; return rgba[o + 3] < 8 || (palette === 'viirs' && rgba[o] + rgba[o + 1] + rgba[o + 2] < 6); };
        for (const dir of [1, -1]) {
            let run = reach;
            for (let n = wrap ? -reach : 0; n < width; n++) {
                const i = ((dir > 0 ? n : width - 1 - n) % width + width) % width;
                run = gap(i) ? 0 : run + 1;
                if (run <= reach) f[i] = Math.min(f[i], (run / reach) ** 3 + 1e-4);
            }
        }
        return f;
    }

    /** The warm end of what this mosaic saw, per block (js/ir-brightness.js). */
    clearSky(opts) {
        const { width, height } = this;
        const latMax = this.bounds.latMin + this.bounds.latSpan;
        const step = Math.max(1, Math.round(width / 1024));
        return clearSkyGrid((visit) => {
            for (let j = 0; j < height; j += step) {
                const lat = latMax - ((j + 0.5) * this.bounds.latSpan) / height;
                for (let i = 0, idx = j * width; i < width; i += step, idx += step) {
                    const w = this._pirw[idx];
                    if (w > 0.2) visit(lat, this._lon[i], this._pkw[idx] / w);
                    else if (this._firw[idx] > 0) visit(lat, this._lon[i], this._fkw[idx] / this._firw[idx]);
                }
            }
        }, opts);
    }

    /** Convenience for tests / single-shot callers. */
    addRegion(rgba, kind, subLonDeg, tier, ageMin = 0, lookW = null) {
        this.addRegionRows(rgba, kind, subLonDeg, tier, 0, this.height, ageMin, lookW);
    }

    /**
     * Resolve the two tiers into an RGBA texture buffer:
     *   R = cloudiness·255      (LINEAR — the texture must be sampled
     *                            with no sRGB decode; see makeTexture)
     *   G = disc age code       (primary-weighted mean minutes behind the
     *                            newest disc, encodeAgeCode; 0 for the
     *                            newest disc and for polar passes, whose
     *                            hour varies along the row — the shaders
     *                            add it to the frame lead)
     *   B = IR top-coldness·255 (cloud-top-height proxy — 0 where no IR
     *                            product saw the pixel OR the top is warm;
     *                            decode via cloudTopHeightKm / the ramp in
     *                            CLOUD_FRAG. Shaders reading cloudiness must
     *                            keep using .r)
     *   A = observation confidence·255 (the shader's satData mask)
     *
     * Returns { data, stats } where stats feeds the telemetry event:
     *   coverage      fraction of pixels with confidence > 0.15
     *   meanCloudiness confidence-weighted mean cloud fraction
     *   bandCoverage  72×5° longitude bands, mean confidence within ±60° lat
     *   gapMaxDeg     widest contiguous low-coverage arc (the "wedge finder" —
     *                 names the exact lon span the user sees as fake cloud)
     *   gapCenterLon  centre longitude of that arc
     */
    finalize(existing, { clearSky = null, surfaceK = null, seaTemp = null, whenMs = Date.now() } = {}) {
        const { width, height } = this;
        const ref = clearSky ?? this.clearSky({ surfaceK, whenMs });
        const latMax = this.bounds.latMin + this.bounds.latSpan;
        const n = width * height;
        const data = existing || new Uint8ClampedArray(n * 4);

        const BANDS = 72;
        const bandW = new Float64Array(BANDS);
        const bandN = new Float64Array(BANDS);
        const latLo = Math.ceil(height * (1 / 6));    // ±60° lat window:
        const latHi = Math.floor(height * (5 / 6));   // rows h/6 .. 5h/6

        let covered = 0, cwSum = 0, wSum = 0;
        for (let idx = 0, o = 0; idx < n; idx++, o += 4) {
            const irw = this._pirw[idx], fk = this._firw[idx] > 0 ? this._fkw[idx] / this._firw[idx] : 0;
            // A saturation-gated colour picture is a guess, infrared a
            // measurement: colour only counts where no infrared looked.
            const colourOnly = irw < this._pw[idx];
            const pw = colourOnly ? this._pw[idx] : irw;
            const fw = fk > 0 ? IR_FILL_CONF : this._fw[idx];
            let c = 0, conf = 0, bt = 0, age = 0;
            if (pw > 0 || fw > 0) {
                const t  = pw >= PRIMARY_SATURATION ? 1 : pw / PRIMARY_SATURATION;
                let refK = 0, seaRefK = 0, sea = 0;
                if (irw > 0 || fk > 0) {
                    const j = (idx / width) | 0, lat = latMax - ((j + 0.5) * this.bounds.latSpan) / height, lon = this._lon[idx - j * width];
                    refK = clearSkyAt(ref, lat, lon);
                    const sst = seaTemp ? gridAt(seaTemp, lat, lon) : 0;
                    sea = openSea(sst);
                    if (sea > 0) seaRefK = seaClearK(seaTempK(sst), refK);
                }
                const cloudOf = (k) => (sea > 0 ? sea * cloudinessOverSea(seaRefK, k) : 0) + (sea < 1 ? (1 - sea) * cloudinessFromContrast(refK, k) : 0);
                const pk = !colourOnly && irw > 0 ? this._pkw[idx] / irw : 0;
                const cp = pk > 0 ? cloudOf(pk) : pw > 0 ? this._pcw[idx] / pw : 0;
                const cf = fk > 0 ? cloudOf(fk) : fw > 0 ? this._fcw[idx] / fw : 0;
                c    = t * cp + (1 - t) * (fw > 0 ? cf : cp);
                conf = Math.min(1, pw + fw * (1 - t));
                const k = pk > 0 ? (fk > 0 ? t * pk + (1 - t) * fk : pk) : (t < 1 ? fk : 0);
                if (k > 0) bt = clamp01((IR_BT_WARM_K - k) / (IR_BT_WARM_K - IR_BT_COLD_K));
                age = (pw > 0 ? (t * this._acw[idx]) / pw : 0) + (fk > 0 ? ((1 - t) * this._faw[idx]) / this._firw[idx] : 0);
            }
            data[o] = Math.round(c * 255);
            data[o + 1] = age > 0 ? encodeAgeCode(age) : 0;
            data[o + 2] = Math.round(bt * 255);
            data[o + 3] = Math.round(conf * 255);

            if (conf > 0.15) covered++;
            cwSum += c * conf;
            wSum  += conf;

            const j = (idx / width) | 0;
            if (j >= latLo && j < latHi) {
                const band = Math.min(BANDS - 1, (((idx % width) * BANDS) / width) | 0);
                bandW[band] += conf;
                bandN[band]++;
            }
        }

        const bandCoverage = new Array(BANDS);
        for (let b = 0; b < BANDS; b++) {
            bandCoverage[b] = bandN[b] > 0 ? bandW[b] / bandN[b] : 0;
        }
        const gap = widestLowArc(bandCoverage, 0.3);

        return {
            data,
            clearSky: ref,
            stats: {
                clearSkyBasis:  ref.basis,
                coverage:       covered / n,
                meanCloudiness: wSum > 0 ? cwSum / wSum : 0,
                bandCoverage,
                gapMaxDeg:      gap.lenBands * (360 / BANDS),
                gapCenterLon:   gap.lenBands > 0
                    ? -180 + (gap.center + 0.5) * (360 / BANDS)
                    : null,
            },
        };
    }
}

// ── Regional detail: Tier B of the cloud LOD ladder ──────────────────────────
// EARTHVIEW_LOD_UX_PLAN.md §5.3. The global mosaic is one 2048×1024 frame,
// ~20 km per pixel at every zoom: zoomed to a region, one texel spans tens of
// screen pixels and the weather is a blur. Tier B asks the SAME snapshot
// service for the SAME layers at the SAME frame times — only the BBOX
// shrinks to the camera footprint — and runs the result through the SAME
// decode + compositor, so the window is a finer SAMPLE of the field already
// on screen (plan §9.4: a layer's Tier-B field is never a re-tuned one). The
// geostationary IR bands are 2 km at nadir (~0.018°), which is where the
// pixel budget stops buying detail.
// The window's MARGIN is derived, not typed: what the camera actually shows
// (the footprint ÷ focus-footprint's own SPAN_MARGIN overscan) must sit in
// the window's FULL-WEIGHT interior after the worst centre snap — the shared
// insetWeight feather fades the outer FEATHER_FRAC of each edge, and the
// snap moves the centre by up to half a snap cell. Typed at 1.1 it let the
// view's edge reach the fade (caught by tests/cloud-regional.mjs §2).
const FOOTPRINT_OVERSCAN = 1.25;   // js/focus-footprint.js SPAN_MARGIN (the test pins the mirror)
const FEATHER_FRAC       = 0.12;   // js/geo/inset.glsl.js insetWeight smoothstep(0, 0.12, …) (pinned too)
const SNAP_FRAC          = 0.125;  // centre snapped to ⅛ of the window: small pans reuse it

export const REGIONAL_DETAIL = Object.freeze({
    activateSpanDeg: 45,     // footprint lat span at/below which Tier B runs (the imagery inset's threshold)
    nativeDegPerPx:  0.018,  // ABI / AHI / SEVIRI IR band 13 at nadir — finer pixels add nothing
    minSpanDeg:      3,      // smallest window (the √2 span ladder starts here)
    footprintOverscan: FOOTPRINT_OVERSCAN,
    featherFrac:     FEATHER_FRAC,
    snapFrac:        SNAP_FRAC,
    // viewport/(1 − 2·feather − snap) ≈ 1.26 × the footprint
    margin:          (1 / FOOTPRINT_OVERSCAN) / (1 - 2 * FEATHER_FRAC - SNAP_FRAC),
    maxPx:           2048,   // per axis — one tile-sized upload, ~16 MB of RGBA readback at worst
    minPx:           64,
    // The daylight picture is 1 km, twice as fine as the infrared, and is fetched
    // and kept that way (visibleScale).
    visibleFiner:    2,
    visibleMaxPx:    2048,   // 4096 where the page draws the wide mosaic (js/satellite-feed.js)
});

const _wrap180 = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** The √2 ladder of window spans, so a slow zoom refetches at most every √2. */
export function ladderSpanDeg(spanDeg, minSpanDeg = REGIONAL_DETAIL.minSpanDeg) {
    const x = Math.max(minSpanDeg, Number.isFinite(spanDeg) ? spanDeg : minSpanDeg);
    return minSpanDeg * Math.pow(2, Math.ceil(2 * Math.log2(x / minSpanDeg) - 1e-9) / 2);
}

/**
 * Camera footprint (js/focus-footprint.js detail) → the regional window to
 * fetch, or null above the activation span. Returns
 *   { bounds:{lonMin, latMin, lonSpan, latSpan}, width, height, degPerPx,
 *     segments:[{lonMin, lonMax, x0, w}], key }
 * `bounds` is the insetUV convention (lonMin in [−180, 180), spans in
 * degrees). A window that straddles the antimeridian comes back as TWO
 * segments the glue draws side by side into one image, because the
 * snapshot service's BBOX cannot run past ±180°.
 */
export function planRegionalDetail(fp, opts = {}) {
    const o = { ...REGIONAL_DETAIL, ...opts };
    if (!fp || !Number.isFinite(fp.spanLatDeg) || fp.spanLatDeg > o.activateSpanDeg) return null;
    const r3 = (x) => Math.round(x * 1000) / 1000;
    const latSpan = r3(Math.min(180, ladderSpanDeg(fp.spanLatDeg * o.margin, o.minSpanDeg)));
    const lonSpan = r3(Math.min(360, ladderSpanDeg(Math.max(fp.spanLonDeg ?? 0, fp.spanLatDeg) * o.margin, o.minSpanDeg)));
    const sLat = latSpan * o.snapFrac, sLon = lonSpan * o.snapFrac;
    const cLat = Math.round(fp.centerLat / sLat) * sLat;
    const cLon = Math.round(fp.centerLon / sLon) * sLon;
    // Rounded ONCE, so the BBOX the glue requests and the bounds the shader
    // maps through are the same numbers.
    const r = r3;
    const latMin = r(Math.max(-90, Math.min(90 - latSpan, cLat - latSpan / 2)));
    const lonMin = r(lonSpan >= 360 ? -180 : _wrap180(cLon - lonSpan / 2));
    // One degree-per-pixel for both axes (square texels on the sphere's
    // chart), never finer than the instrument and never past maxPx.
    const degPerPx = Math.max(o.nativeDegPerPx, Math.max(lonSpan, latSpan) / o.maxPx);
    const width  = Math.max(o.minPx, Math.round(lonSpan / degPerPx));
    const height = Math.max(o.minPx, Math.round(latSpan / degPerPx));
    const lonMax = lonMin + lonSpan;
    let segments;
    if (lonMax <= 180 + 1e-9) {
        segments = [{ lonMin, lonMax: Math.min(180, lonMax), x0: 0, w: width }];
    } else {
        const w1 = Math.max(1, Math.min(width - 1, Math.round(width * (180 - lonMin) / lonSpan)));
        segments = [
            { lonMin, lonMax: 180, x0: 0, w: w1 },
            { lonMin: -180, lonMax: lonMax - 360, x0: w1, w: width - w1 },
        ];
    }
    return {
        bounds: { lonMin, latMin, lonSpan, latSpan },
        width, height, degPerPx, segments,
        key: `${latMin},${lonMin},${r(latSpan)},${r(lonSpan)},${width}x${height}`,
    };
}

/** The window's daylight picture: how many of its pixels to one infrared pixel, ≥ 1. */
export function visibleScale(plan, maxPx = REGIONAL_DETAIL.visibleMaxPx) {
    return Math.max(1, Math.min(REGIONAL_DETAIL.visibleFiner, maxPx / Math.max(plan.width, plan.height)));
}

/**
 * Does a geostationary disc centred at subLonDeg see any of the box? The
 * same feather the compositor weights with (discWeight > 0), sampled on a
 * 9×9 lattice of the box — a disc that cannot contribute a pixel is not
 * fetched.
 */
export function discCoversBounds(bounds, subLonDeg, n = 9) {
    if (!Number.isFinite(subLonDeg)) return true;
    for (let a = 0; a < n; a++) {
        const lat = bounds.latMin + (bounds.latSpan * a) / (n - 1);
        const cosLat = Math.cos(lat * Math.PI / 180);
        for (let b = 0; b < n; b++) {
            const lon = bounds.lonMin + (bounds.lonSpan * b) / (n - 1);
            const dLon = ((lon - subLonDeg + 540) % 360) - 180;
            if (discWeight(cosLat, dLon) > 0) return true;
        }
    }
    return false;
}

/** True when this one disc masks the fill everywhere in the box, so no fill pass is needed there. */
export function discOwnsBounds(bounds, subLonDeg, n = 9) {
    if (!Number.isFinite(subLonDeg)) return false;
    for (let a = 0; a < n; a++) {
        const cosLat = Math.cos((bounds.latMin + (bounds.latSpan * a) / (n - 1)) * Math.PI / 180);
        for (let b = 0; b < n; b++) {
            const dLon = ((bounds.lonMin + (bounds.lonSpan * b) / (n - 1) - subLonDeg + 540) % 360) - 180;
            if (discWeight(cosLat, dLon) < PRIMARY_SATURATION) return false;
        }
    }
    return true;
}

// GLSL: ONE copy of how a shader reads the cloud mosaic — the global frame
// through the seam-safe UV (normalToUVMip, js/geo/coords.glsl.js) with the
// regional window blended over it by the shared inset feather. Requires
// GEO_GLSL + INSET_GLSL_HELPERS before it and `u_satellite` declared. The
// window has no mipmaps (it is only ever MAGNIFIED: it activates at the
// footprint size it was fetched for), so the branch's implicit derivatives
// do not matter. NO BACKTICKS in here.
export const SAT_DETAIL_GLSL = /* glsl */`
uniform sampler2D u_sat_detail;           // Tier-B window, same RGBA encoding as u_satellite
uniform highp vec4 u_sat_detail_bounds;   // lonMin, latMin, lonSpan, latSpan (degrees)
uniform float u_sat_detail_on;
// SAT_TAP: a surface shader lets the GPU choose the mip. A RAY MARCH must not:
// it defines SAT_TAP with an explicit level first, because neighbouring pixels
// of a jittered march stand at different depths, their "derivative" is noise,
// and the frame came back a few hundred km blurred (2026-12-27).
#ifndef SAT_TAP
#define SAT_TAP(tex, n) texture2D(tex, normalToUVMip(n))
#endif
vec4 sampleSat(vec3 n) {
    vec4 s = SAT_TAP(u_satellite, n);
    if (u_sat_detail_on > 0.5) {
        vec2  uvP = insetUV(normalToUV(n), u_sat_detail_bounds);
        float w   = insetWeight(uvP);
        if (w > 0.001) s = mix(s, texture2D(u_sat_detail, uvP), w);
    }
    return s;
}
`;

// ── Blank-frame detector (Phase 0.7) ─────────────────────────────────────────
// GIBS answers a TIME outside a layer's archive with HTTP 200 and a fully
// transparent PNG. `loadImage` treated any onload as a hit, so a blank disc
// ended the fallback walk and contributed nothing — the region went
// procedural while diag said it had loaded. A real frame of ANY product has
// opaque pixels: IR / GeoColor discs are opaque across the whole disc, and a
// MODIS Cloud Optical Thickness composite retrieves wherever there is cloud
// (over half the planet). The floor below is three orders of magnitude under
// that, so it cannot mistake a quiet day for an empty archive.
export const BLANK_MIN_OPAQUE_FRACTION = 0.001;
export const BLANK_ALPHA_FLOOR = 8;   // 8-bit alpha below this is "transparent"

/**
 * Fraction of pixels whose alpha clears BLANK_ALPHA_FLOOR, over an optional
 * stride (the browser glue reads a 256×128 thumbnail, so stride 1 there).
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {{stride?:number}} [o]
 * @returns {{ opaqueFraction:number, sampled:number }}
 */
export function blankFrameStats(rgba, { stride = 1 } = {}) {
    const step = Math.max(1, stride | 0) * 4;
    let sampled = 0, opaque = 0;
    for (let o = 3; o < rgba.length; o += step) {
        sampled++;
        if (rgba[o] >= BLANK_ALPHA_FLOOR) opaque++;
    }
    return { opaqueFraction: sampled ? opaque / sampled : 0, sampled };
}

/** True when the frame is (near-)fully transparent — a blank-200 miss. */
export function isBlankFrame(rgba, { stride = 1, minOpaqueFraction = BLANK_MIN_OPAQUE_FRACTION } = {}) {
    return blankFrameStats(rgba, { stride }).opaqueFraction < minOpaqueFraction;
}

/**
 * Widest circular run of bands below `threshold`. Exported for tests.
 * Returns { lenBands, center } with center as a (possibly fractional)
 * band index in [0, bands.length).
 */
export function widestLowArc(bands, threshold) {
    const n = bands.length;
    let best = { lenBands: 0, center: 0 };
    let runStart = -1, runLen = 0;
    // Walk 2n so a run wrapping the array end is seen contiguously.
    for (let k = 0; k < 2 * n; k++) {
        if (bands[k % n] < threshold) {
            if (runLen === 0) runStart = k;
            runLen++;
            if (runLen >= n) { runLen = n; break; }   // fully uncovered
        } else {
            runLen = 0;
        }
        if (runLen > best.lenBands) {
            best = { lenBands: runLen, center: (runStart + (runLen - 1) / 2) % n };
        }
    }
    if (runLen === n) best = { lenBands: n, center: n / 2 };
    return best;
}

// ── Snapshot TIME candidates ─────────────────────────────────────────────────

/** Format a Date (or epoch ms) as YYYY-MM-DD in UTC. */
export function toUtcDate(d) {
    const dt = typeof d === 'number' ? new Date(d) : d;
    const y  = dt.getUTCFullYear();
    const m  = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
}

function toUtcStamp(ms) {
    const d = new Date(ms);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${toUtcDate(d)}T${hh}:${mm}:00Z`;
}

/**
 * TIME values to try for a sub-daily (geostationary) layer, freshest first.
 *
 * The legacy pipeline sent date-only TIME values, which GIBS resolves to a
 * fixed reference granule for the day — so "live" clouds were up to a day
 * stale and carried whatever terminator the reference time baked in. Real
 * timestamps (floored to the imaging cadence, lagged for GIBS ingest) fix
 * that; the date-only values stay at the tail as a compatibility net, so
 * the worst case equals the old behaviour, never worse.
 *
 * @returns [{ time, timestampMs|null }]  timestampMs null ⇒ date-only
 */
export function gibsTimeCandidates(nowMs, {
    cadenceMin = 10, lagMin = 20, backMin = [0, 30, 90],
    // Date-only candidates return the day's REFERENCE granule — whichever
    // frame GIBS pins as the daily default, at an unknown hour. That is an
    // acceptable last resort for "live" (a day-old cloud field beats a
    // procedural one) but a lie for an explicit REPLAY instant: the page
    // would label a frame from the wrong hour with the scrubbed time. The
    // time-aware feed therefore passes dateFallback:false and reports the
    // miss instead (js/cloud-time.js 'unavailable').
    dateFallback = true,
} = {}) {
    const cadMs = cadenceMin * 60000;
    const base  = Math.floor((nowMs - lagMin * 60000) / cadMs) * cadMs;
    const out = [];
    const seen = new Set();
    for (const back of backMin) {
        const t = base - back * 60000;
        const s = toUtcStamp(t);
        if (!seen.has(s)) { seen.add(s); out.push({ time: s, timestampMs: t }); }
    }
    if (dateFallback) {
        for (const dayBack of [0, 1]) {
            const s = toUtcDate(nowMs - dayBack * 86400000);
            if (!seen.has(s)) { seen.add(s); out.push({ time: s, timestampMs: null }); }
        }
    }
    return out;
}
