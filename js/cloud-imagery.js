/**
 * cloud-imagery.js — Live global cloud imagery from NASA GIBS.
 *
 * Produces a single THREE texture whose channels have FIXED physical
 * meaning (this changed — see below):
 *
 *   R = G = B  cloud fraction, 0–1 LINEAR (texture is tagged NoColorSpace;
 *              tagging it sRGB would have the GPU decode-warp the values)
 *   A          observation confidence. 1 = confidently observed, 0 = not
 *              observed (shader falls back to procedural / data-driven
 *              cover there). Disc edges arrive pre-feathered so the
 *              measured→procedural handoff is a gradient, never a line.
 *
 * ── Why pixels are normalized before compositing ────────────────────────
 * The previous implementation drew raw GIBS products (GeoColor RGB, three
 * IR brightness-temperature palettes, MODIS Cloud Optical Thickness)
 * straight onto one canvas. The shader read `.r` as cloudiness, but `.r`
 * meant something different in every product — daytime deserts read as
 * overcast in GeoColor, clear COT pixels read as "unobserved" and grew
 * dense procedural cloud, and every disc boundary was a hard seam between
 * two encodings. That compound artifact is the "vertical line of clouds"
 * this rewrite removes. All per-pixel math lives in js/cloud-mosaic-core.js
 * (pure, node-tested); this file is the canvas/THREE/network glue.
 *
 * ── Load-bearing details (scar tissue — do not "simplify") ──────────────
 *   • makeTexture sets flipY = false. GIBS canvases are row 0 = north and
 *     the shader convention (js/geo/coords.js) is v=0 ⇔ +90°N. THREE's
 *     Texture default flipY=true rendered the whole mosaic MIRRORED
 *     north/south — the same bug class fixed once before for
 *     earth-obs-feed.js (see the "#2 flipY MISMATCH" note in earth.html).
 *   • IR layers are preferred over GeoColor for every region. IR has no
 *     baked-in day/night terminator and one consistent cold-bright
 *     encoding, so the mosaic can't show a terminator seam mid-disc.
 *   • Sub-daily layers are requested with real UTC timestamps (floored to
 *     imaging cadence, lagged for GIBS ingest), walking back to date-only
 *     values as a compatibility net. Date-only alone pinned "live" clouds
 *     to a fixed reference granule — up to a day stale.
 *   • Every fetch attempt, fallback hop, and the final composite stats are
 *     collected into a `diag` object returned to the caller; satellite-feed
 *     ships it to telemetry (kind 'data_pipeline'). When this pipeline
 *     misbehaves in the field, that event is the evidence — keep it.
 *
 * Public API (unchanged shape, plus `timestampMs`, `regionTimes`,
 * `oldestTimestampMs` + `diag`):
 *   fetchCloudImagery(THREE, opts?) → Promise<{
 *       texture, mosaic, date, timestampMs, regionTimes, oldestTimestampMs,
 *       layers, regions, polar, url, diag
 *   } | null>
 *   `timestampMs` is the NEWEST disc's frame time (what the lead is measured
 *   from); `regionTimes` carries every disc's own time, and the compositor
 *   writes each disc's age behind the newest into the texture's G channel so
 *   the shaders advect each disc by its own lead (Phase 0.6 —
 *   js/cloud-time.js "EVERY DISC HAS ITS OWN TIME").
 *   A GIBS blank-200 (a transparent PNG for an out-of-range TIME) is NOT a
 *   hit: loadFirstCandidate reads a thumbnail and walks on (Phase 0.7).
 *   fetchLatestCloudImagery — legacy alias, same behaviour.
 *
 * Data source: GIBS (Global Imagery Browse Services) — NASA's public,
 * CORS-enabled imagery CDN. No API key. crossOrigin stays 'anonymous' —
 * the normalizer reads pixels back via getImageData, which a tainted
 * canvas would throw on.
 */

import {
    productKind, MosaicAccumulator, gibsTimeCandidates, toUtcDate, isBlankFrame,
    discCoversBounds, discOwnsBounds,
} from './cloud-mosaic-core.js';
import { discAges } from './cloud-time.js';
import { lookWeight, passTimeMs } from './ir-brightness.js';

const GIBS_BASE = 'https://wvs.earthdata.nasa.gov/api/v1/snapshot';

// ── Geostationary layer chain ────────────────────────────────────────────────
// Sub-satellite longitude lives on the layer: it centres the disc feather.
//
// THE IDS ARE NASA'S OWN (checked against GIBS' capabilities, 2026-12-27; gate:
// tests/ir-brightness.mjs). Until then every infrared id here carried a
// `_Brightness_Temperature` suffix that GIBS has never had, so each request
// failed: the Americas fell back to GeoColor — true colour, where bright land
// and thin haze both saturate — and Asia, Africa, Europe and the poles had no
// observation at all and were drawn from invented cover. GIBS publishes no
// Meteosat layer; Africa, Europe and the Indian Ocean come from VIIRS below.
// Infrared leads: it is the same measurement by day and by night.
const GEO_REGIONS = [
    {
        name: 'GOES-East',
        layers: [
            { id: 'GOES-East_ABI_Band13_Clean_Infrared', subLon: -75.2 },
            { id: 'GOES-East_ABI_GeoColor',              subLon: -75.2 },
        ],
    },
    {
        name: 'GOES-West',
        layers: [
            { id: 'GOES-West_ABI_Band13_Clean_Infrared', subLon: -137.2 },
            { id: 'GOES-West_ABI_GeoColor',              subLon: -137.2 },
        ],
    },
    {
        name: 'Himawari',
        layers: [
            { id: 'Himawari_AHI_Band13_Clean_Infrared',  subLon: 140.7 },
        ],
    },
];

// Polar-orbiter infrared: VIIRS band I5 (11.45 µm) sees the whole globe twice
// a day. Four composites (day and night, today and yesterday) and each pixel
// is drawn from its newest look, so nothing is older than about half a day plus the
// hours GIBS needs to publish.
const IR_FILL = { day: 'VIIRS_NOAA20_Brightness_Temp_BandI5_Day', night: 'VIIRS_NOAA20_Brightness_Temp_BandI5_Night' };

// Cloud optical thickness, only if no infrared fill loads at all. Transparent
// = "no cloud retrieved", which the normalizer treats as observed-clear at
// reduced confidence. (MODIS Terra's copy stopped on 2026-12-02.)
const POLAR_LAYERS = [
    'MODIS_Aqua_Cloud_Optical_Thickness',
    'VIIRS_NOAA20_Cloud_Optical_Thickness',
];
const MAX_FALLBACK_DAYS = 3;

// MODIS fallback chain (used when the mosaic fails entirely). TrueColor is
// the last-ditch option — its saturation gate helps with deserts but polar
// snow still reads cloud-like, hence its bottom-of-chain confidence.
const MODIS_FALLBACK_LAYERS = [
    'MODIS_Aqua_Cloud_Optical_Thickness',
    'VIIRS_NOAA20_Cloud_Optical_Thickness',
    'VIIRS_NOAA20_CorrectedReflectance_TrueColor',
];

const DEFAULT_WIDTH  = 2048;
const IMG_TIMEOUT_MS = 20000;
// Rows folded into the accumulator per event-loop turn. Normalizing five
// 2048×1024 images is ~10M pixel visits; chunking keeps the main thread
// responsive during the 10-minute refresh instead of freezing a frame.
const CHUNK_ROWS = 128;

function buildSnapshotUrl(time, layer, width, height, bbox = '-90,-180,90,180') {
    // PNG preserves the alpha channel GIBS uses to flag no-data pixels.
    // BBOX is EPSG:4326 in the service's lat-first order: minLat,minLon,maxLat,maxLon.
    const p = new URLSearchParams({
        REQUEST: 'GetSnapshot',
        TIME:    time,
        BBOX:    bbox,
        CRS:     'EPSG:4326',
        LAYERS:  layer,
        WRAP:    'day',
        FORMAT:  'image/png',
        WIDTH:   String(width),
        HEIGHT:  String(height),
    });
    return `${GIBS_BASE}?${p.toString()}`;
}

/** Load a cross-origin image → HTMLImageElement promise. Resolves null on failure. */
function loadImage(url) {
    return new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const to = setTimeout(() => {
            img.src = '';
            resolve(null);
        }, IMG_TIMEOUT_MS);
        img.onload  = () => { clearTimeout(to); resolve(img); };
        img.onerror = () => { clearTimeout(to); resolve(null); };
        img.src = url;
    });
}

// Thumbnail readback for the blank-200 check: 256×128 is 32k pixels, cheap
// enough to run on every candidate and coarse enough that it never holds a
// full 8 MB frame. Bilinear downsampling cannot turn a real frame's opaque
// disc into alpha 0, and a fully transparent PNG stays fully transparent.
const BLANK_PROBE_W = 256, BLANK_PROBE_H = 128;
let _blankProbe = null;
function isBlankSnapshot(image) {
    try {
        if (!_blankProbe) {
            _blankProbe = document.createElement('canvas');
            _blankProbe.width = BLANK_PROBE_W;
            _blankProbe.height = BLANK_PROBE_H;
        }
        const ctx = _blankProbe.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, BLANK_PROBE_W, BLANK_PROBE_H);
        ctx.drawImage(image, 0, 0, BLANK_PROBE_W, BLANK_PROBE_H);
        return isBlankFrame(ctx.getImageData(0, 0, BLANK_PROBE_W, BLANK_PROBE_H).data);
    } catch {
        // A tainted or unreadable canvas cannot prove blankness — treat the
        // frame as a hit, exactly the pre-check behaviour.
        return false;
    }
}

/**
 * Walk a candidate list of {layer, time} pairs, recording every attempt
 * into diag.attempts. Resolves the first REAL hit or null. A frame that
 * decodes to a (near-)fully transparent image is GIBS's "200 for a TIME we
 * do not have" and is recorded as a miss (`blank: true`) so the walk
 * continues to the next time / layer (Phase 0.7).
 */
async function loadFirstCandidate(candidates, width, height, diag, regionName) {
    for (const cand of candidates) {
        const url = buildSnapshotUrl(cand.time, cand.layerId, width, height);
        const t0  = performance.now();
        const image = await loadImage(url);
        const blank = !!image && isBlankSnapshot(image);
        const ms  = Math.round(performance.now() - t0);
        diag.attempts.push({
            region: regionName,
            layer:  shortLayerId(cand.layerId),
            time:   cand.time,
            ms,
            ok:     !!image && !blank,
            ...(blank ? { blank: true } : {}),
        });
        if (image && !blank) return { image, ...cand, url };
    }
    return null;
}

/** 'GOES-East_ABI_Band13_Clean_Infrared_Brightness_Temperature' → 'GOES-East…Band13…IR' is overkill; keep the tail trimmed. */
function shortLayerId(id) {
    return String(id).replace('_Brightness_Temperature', '_BT').slice(0, 64);
}

/**
 * Geo candidates: every layer at fresh timestamps first, then date-only.
 *
 * `explicit` = the caller asked for a SPECIFIC instant (the time scrubber,
 * via satellite-feed.js setTime). Then the ingest lag does not apply (it is
 * a property of "now"), the walk-back is one cadence at a time so the frame
 * lands as close to the request as the archive allows, and the date-only
 * net is OFF — a reference granule from an unknown hour must never be
 * labelled with the scrubbed time. A total miss is reported, not papered.
 */
function geoCandidates(region, baseDate, explicit = false) {
    const times = explicit
        ? gibsTimeCandidates(baseDate.getTime(), { lagMin: 0, backMin: [0, 10, 30], dateFallback: false })
        : gibsTimeCandidates(baseDate.getTime());
    const out = [];
    // The preferred layer at every time first: infrared an hour old beats a
    // fresh colour picture, which has to guess what is cloud.
    for (const layer of region.layers) {
        for (const t of times) {
            out.push({ layerId: layer.id, subLon: layer.subLon, time: t.time, timestampMs: t.timestampMs });
        }
    }
    // Bound the sequential fallback walk — a region whose layers are all
    // retired (layer-ID rot) should exhaust quickly and let the polar fill
    // cover its sector, not stall the whole refresh.
    return out.slice(0, 10);
}

/** Daily-composite candidates: today walking back MAX_FALLBACK_DAYS. */
function dailyCandidates(layerIds, baseDate) {
    const out = [];
    for (const id of layerIds) {
        for (let offset = 0; offset <= MAX_FALLBACK_DAYS; offset++) {
            const iso = toUtcDate(baseDate.getTime() - offset * 86400000);
            out.push({ layerId: id, subLon: null, time: iso, timestampMs: null });
        }
    }
    return out;
}

// Shared scratch canvas for pixel readback — one allocation per page, not
// per refresh. Sized lazily to the largest request seen.
let _scratch = null;
function readPixels(image, width, height) {
    if (!_scratch || _scratch.width < width || _scratch.height < height) {
        _scratch = document.createElement('canvas');
        _scratch.width  = width;
        _scratch.height = height;
    }
    const ctx = _scratch.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
}

/**
 * Fold one loaded region into the accumulator, chunked to keep frames alive.
 * `ageMin` = minutes this disc's frame sits behind the newest disc (0 for
 * the newest, for fill composites, and for a date-only frame of unknown hour).
 */
async function accumulateRegion(acc, hit, tier, width, height, ageMin = 0, lookW = null) {
    const kind = productKind(hit.layerId);
    const rgba = readPixels(hit.image, width, height);
    for (let row = 0; row < height; row += CHUNK_ROWS) {
        acc.addRegionRows(rgba, kind, hit.subLon, tier, row, Math.min(height, row + CHUNK_ROWS), ageMin, lookW);
        // Yield the main thread between chunks.
        await new Promise(r => setTimeout(r, 0));
    }
    return kind;
}

/**
 * Wrap the normalized mosaic buffer in a THREE.DataTexture.
 *
 * DataTexture (not canvas Texture) on purpose: it skips the canvas
 * premultiplied-alpha round trip that quantises RGB where the feathered
 * confidence alpha is low — exactly the disc-edge band we just smoothed.
 *
 * flipY stays false (DataTexture default): buffer row 0 is 90°N, matching
 * the shader's v=0 ⇔ north convention. Do NOT flip — see file header.
 *
 * NoColorSpace (linear) is deliberate: the channels are physical fractions,
 * not colours. Tagging sRGB would gamma-decode cloud fraction in-shader.
 */
function makeTexture(THREE, data, width, height) {
    const tex = new THREE.DataTexture(new Uint8Array(data.buffer), width, height, THREE.RGBAFormat);
    tex.wrapS      = THREE.RepeatWrapping;
    tex.wrapT      = THREE.ClampToEdgeWrapping;
    tex.minFilter  = THREE.LinearMipMapLinearFilter;
    tex.magFilter  = THREE.LinearFilter;
    tex.anisotropy = 8;
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
}

function newDiag(mode) {
    return {
        v: 2,
        mode,                    // 'mosaic' | 'modis' | 'none'
        attempts: [],            // every URL tried: {region, layer, time, ms, ok}
        regions:  [],            // per-region outcome: {name, layer, time, ageMin}
        polar:    null,
        composite: null,         // {coverage, meanCloudiness, gapMaxDeg, gapCenterLon}
        ms: 0,
    };
}

function ageMinutes(timestampMs, now) {
    return timestampMs == null ? null : Math.round((now - timestampMs) / 60000);
}

/** Every GIBS layer this module asks for (tests/ir-brightness.mjs holds them to NASA's own list). */
export const REQUESTED_LAYERS = Object.freeze([
    ...GEO_REGIONS.flatMap((r) => r.layers.map((l) => l.id)), ...Object.values(IR_FILL), ...POLAR_LAYERS, ...MODIS_FALLBACK_LAYERS,
]);

/** The VIIRS composites that can hold a look at or before `baseMs`. */
function irFillCandidates(baseMs) {
    const out = [];
    for (const back of [0, 1]) {
        const time = toUtcDate(baseMs - back * 86_400_000);
        for (const half of ['day', 'night']) out.push({ layerId: IR_FILL[half], time, half });
    }
    return out;
}
/** Per longitude, how much that composite's look counts at `baseMs`. */
const fillLookW = (f, baseMs, live) => (lon) => lookWeight(passTimeMs(f.time, f.half, lon, live ? baseMs : null), baseMs);

// ── Geostationary mosaic ─────────────────────────────────────────────────────

async function fetchGeostationaryMosaic(THREE, opts, diag) {
    const width  = Math.min(4096, Math.max(512, opts.width ?? DEFAULT_WIDTH));
    const height = opts.height ?? (width / 2 | 0);
    // An explicit `timestampMs` (the time scrubber) is a request for THAT
    // instant; `date` / nothing means "the freshest frame there is".
    const explicit = Number.isFinite(opts.timestampMs);
    const base   = explicit ? new Date(opts.timestampMs) : (opts.date ?? new Date());
    const now    = base.getTime();
    diag.requestedMs = explicit ? opts.timestampMs : null;

    const fillPromise = Promise.all(irFillCandidates(now).map((f) =>
        loadFirstCandidate([{ ...f, subLon: null, timestampMs: null }], width, height, diag, `VIIRS ${f.half}`)));
    const regionResults = await Promise.all(GEO_REGIONS.map(region =>
        loadFirstCandidate(geoCandidates(region, base, explicit), width, height, diag, region.name)
            .then(hit => hit ? { region, ...hit } : null)
    ));
    const irFills = (await fillPromise).filter(Boolean);
    const polarHit = irFills.length ? null : await loadFirstCandidate(
        dailyCandidates(POLAR_LAYERS, base), width, height, diag, 'Polar');

    const successful = regionResults.filter(Boolean);
    if (successful.length < 2 && !polarHit && !irFills.length) {
        // One lone disc leaves three quarters of the globe procedural —
        // the MODIS fallback reads better. Caller decides.
        return null;
    }

    // Every disc's own time, and the newest among them: the lead is measured
    // from the newest, each disc's age behind it rides the G channel.
    const regionTimes = successful.map(s => ({ name: s.region.name, time: s.time, timestampMs: s.timestampMs ?? null }));
    const ages = discAges(regionTimes);

    const acc = new MosaicAccumulator(width, height);
    for (const hit of successful) {
        const disc = ages.discs.find(d => d.name === hit.region.name);
        await accumulateRegion(acc, hit, 'primary', width, height, disc?.ageMin ?? 0);
        diag.regions.push({
            name:   hit.region.name,
            layer:  shortLayerId(hit.layerId),
            time:   hit.time,
            ageMin: ageMinutes(hit.timestampMs, now),
            behindNewestMin: disc?.ageMin ?? null,
        });
    }
    for (const f of irFills) await accumulateRegion(acc, f, 'fill', width, height, 0, fillLookW(f, now, !explicit));
    if (polarHit) await accumulateRegion(acc, polarHit, 'fill', width, height);
    const newestFill = irFills[0] ?? polarHit;
    if (newestFill) diag.polar = { layer: shortLayerId(newestFill.layerId), date: newestFill.time };

    const t0 = performance.now();
    const { data, stats, clearSky } = acc.finalize(null, { surfaceK: opts.surfaceK ?? null, whenMs: now });
    diag.composite = {
        clearSky:       stats.clearSkyBasis,
        coverage:       Number(stats.coverage.toFixed(3)),
        meanCloudiness: Number(stats.meanCloudiness.toFixed(3)),
        gapMaxDeg:      Number(stats.gapMaxDeg.toFixed(1)),
        gapCenterLon:   stats.gapCenterLon == null ? null : Number(stats.gapCenterLon.toFixed(1)),
        finalizeMs:     Math.round(performance.now() - t0),
    };

    return {
        texture:     makeTexture(THREE, data, width, height),
        // What this frame IS, per source — the regional window (Tier B,
        // fetchRegionalCloudImagery) re-asks for exactly these layers at
        // exactly these times, so the two can never show different instants.
        discs:       successful.map(s => ({
            name:        s.region.name,
            layerId:     s.layerId,
            subLon:      s.subLon,
            time:        s.time,
            timestampMs: s.timestampMs ?? null,
            ageMin:      ages.discs.find(d => d.name === s.region.name)?.ageMin ?? 0,
        })),
        fills:       irFills.length ? irFills.map((f) => ({ layerId: f.layerId, time: f.time, half: f.half }))
                         : polarHit ? [{ layerId: polarHit.layerId, time: polarHit.time }] : [],
        clearSky,                        // the regional window must judge cloud against the SAME ground
        whenMs:      now,
        live:        !explicit,
        mosaic:      true,
        date:        successful[0]?.time?.slice(0, 10) ?? toUtcDate(base),
        timestampMs: ages.newestMs,
        regionTimes,
        oldestTimestampMs: ages.oldest?.timestampMs ?? ages.newestMs,
        requestedMs: explicit ? opts.timestampMs : null,
        layers:      successful.map(s => `${s.region.name}=${s.layerId}`)
                        .concat(newestFill ? [`Polar=${newestFill.layerId}`] : []),
        regions:     successful.map(s => s.region.name),
        polar:       !!newestFill,
        url:         null,
        diag,
    };
}

// ── Single-layer MODIS fallback ──────────────────────────────────────────────

async function fetchSingleLayerFallback(THREE, opts, diag) {
    const width  = Math.min(4096, Math.max(512, opts.width ?? DEFAULT_WIDTH));
    const height = opts.height ?? (width / 2 | 0);
    const base   = opts.date ?? new Date();
    const layerIds = opts.layers ?? MODIS_FALLBACK_LAYERS;

    const hit = await loadFirstCandidate(
        dailyCandidates(layerIds, base), width, height, diag, 'MODIS');
    if (!hit) return null;

    // Same normalize→composite path as the mosaic so the shader always
    // receives one encoding, whichever pipeline produced the texture.
    const acc = new MosaicAccumulator(width, height);
    await accumulateRegion(acc, hit, 'fill', width, height);
    const { data, stats, clearSky } = acc.finalize(null, { surfaceK: opts.surfaceK ?? null, whenMs: base.getTime() });
    diag.mode = 'modis';
    diag.regions.push({ name: 'MODIS', layer: shortLayerId(hit.layerId), time: hit.time, ageMin: null });
    diag.composite = {
        coverage:       Number(stats.coverage.toFixed(3)),
        meanCloudiness: Number(stats.meanCloudiness.toFixed(3)),
        gapMaxDeg:      Number(stats.gapMaxDeg.toFixed(1)),
        gapCenterLon:   stats.gapCenterLon == null ? null : Number(stats.gapCenterLon.toFixed(1)),
    };

    return {
        texture:     makeTexture(THREE, data, width, height),
        discs:       [],
        fills:       [{ layerId: hit.layerId, time: hit.time }],
        clearSky,
        whenMs:      base.getTime(),
        mosaic:      false,
        date:        hit.time,
        timestampMs: null,
        regionTimes: [],
        oldestTimestampMs: null,
        layers:      [`MODIS=${hit.layerId}`],
        regions:     [],
        polar:       false,
        url:         hit.url,
        diag,
    };
}

// ── Regional window: Tier B of the cloud LOD ladder ─────────────────────────

/**
 * The same snapshots as the global frame, cropped to a regional box at the
 * instrument's resolution (plan from cloud-mosaic-core planRegionalDetail).
 * `discs` / `fills` / `clearSky` are the GLOBAL result's own: the window re-asks
 * for those layers at those times and folds them through the same decode and
 * compositor with the same per-disc ages, so it is a finer sample of the
 * frame on screen, never a different one. A disc whose feather cannot reach
 * the box is not fetched; the polar fill unless one disc owns the box.
 * Resolves null when nothing loaded or `isStale()` says the plan was
 * superseded mid-flight (images cannot be cancelled, results can be dropped).
 *
 * @param {object} THREE
 * @param {{ plan:object, discs:Array, fills:Array, clearSky:object|null, whenMs:number, live:boolean, isStale?:()=>boolean }} o
 */
export async function fetchRegionalCloudImagery(THREE, { plan, discs = [], fills = [], clearSky = null, whenMs = Date.now(), live = true, isStale = () => false }) {
    if (!plan) return null;
    const t0 = performance.now();
    const { width, height, bounds } = plan;
    const latMax = bounds.latMin + bounds.latSpan;
    const diag = { v: 1, mode: 'regional', key: plan.key, attempts: [], used: [], ms: 0 };

    // One image per source, stitched from the plan's segments (two when the
    // box straddles the antimeridian — a BBOX cannot run past ±180°).
    const loadSource = async (name, layerId, time) => {
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        for (const seg of plan.segments) {
            const bbox = `${bounds.latMin},${seg.lonMin},${latMax},${seg.lonMax}`;
            const url  = buildSnapshotUrl(time, layerId, seg.w, height, bbox);
            const t1   = performance.now();
            const img  = await loadImage(url);
            diag.attempts.push({ region: name, layer: shortLayerId(layerId), time, seg: seg.x0, ms: Math.round(performance.now() - t1), ok: !!img });
            if (!img) return null;
            ctx.drawImage(img, seg.x0, 0, seg.w, height);
        }
        const rgba = ctx.getImageData(0, 0, width, height).data;
        // Per-source pixel summary for the telemetry/debug diag: a source
        // that decodes to one value everywhere is the first thing to rule out.
        let r = 0, a = 0, m = 0;
        for (let o = 0; o < rgba.length; o += 4 * 101) { r += rgba[o]; a += rgba[o + 3]; m++; }
        (diag.srcStats ??= {})[name] = { meanR: Math.round(r / m), meanA: Math.round(a / m) };
        return isBlankFrame(rgba, { stride: 16 }) ? null : rgba;
    };

    const wanted = discs.filter(d => discCoversBounds(bounds, d.subLon));
    const jobs = wanted.map(d => loadSource(d.name, d.layerId, d.time).then(rgba => rgba && { d, rgba }));
    // The discs' feather is only fully opaque near their centres; the fill
    // shows through everywhere else, so it is needed unless a disc owns the box.
    const covered = wanted.some(d => discOwnsBounds(bounds, d.subLon));
    const fillJobs = covered ? [] : fills.map(f => loadSource(`Polar ${f.half ?? ''} ${f.time}`, f.layerId, f.time).then(rgba => rgba && { f, rgba }));
    const [hits, fillHits] = await Promise.all([Promise.all(jobs), Promise.all(fillJobs)]);
    if (isStale()) return null;
    const got = hits.filter(Boolean);
    const gotFills = fillHits.filter(Boolean);
    if (!got.length && !gotFills.length) { diag.ms = Math.round(performance.now() - t0); return { texture: null, diag }; }

    const acc = new MosaicAccumulator(width, height, bounds);
    for (const { d, rgba } of got) {
        const kind = productKind(d.layerId);
        for (let row = 0; row < height; row += CHUNK_ROWS) {
            acc.addRegionRows(rgba, kind, d.subLon, 'primary', row, Math.min(height, row + CHUNK_ROWS), d.ageMin ?? 0);
            await new Promise(r => setTimeout(r, 0));
            if (isStale()) return null;
        }
        diag.used.push(d.name);
    }
    for (const { f, rgba: fillRgba } of gotFills) {
        const kind = productKind(f.layerId);
        const lookW = f.half ? fillLookW(f, whenMs, live) : null;
        for (let row = 0; row < height; row += CHUNK_ROWS) {
            acc.addRegionRows(fillRgba, kind, null, 'fill', row, Math.min(height, row + CHUNK_ROWS), 0, lookW);
            await new Promise(r => setTimeout(r, 0));
            if (isStale()) return null;
        }
        if (!diag.used.includes('Polar')) diag.used.push('Polar');
    }
    const { data } = acc.finalize(null, { clearSky, whenMs });

    // Only ever MAGNIFIED (it is fetched for the footprint it covers), so no
    // mipmaps — which also keeps the shader's in-branch tap derivative-free.
    const tex = new THREE.DataTexture(new Uint8Array(data.buffer), width, height, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    // The accumulator's row 0 is the box's NORTH edge (like every GIBS
    // frame) while the shared insetUV convention puts v = 0 at latMin —
    // the SOUTH edge. flipY reverses the rows on upload so v = 1 lands on
    // the north edge (the u_weather DataTexture and the imagery inset do
    // the same). Without it the window draws upside down, which a
    // longitude-only pattern cannot show — tests/cloud-regional.spec.js
    // carries a latitude-asymmetric stub for exactly that.
    tex.flipY = true;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;   // physical fractions, not colours (see makeTexture)
    tex.needsUpdate = true;
    diag.ms = Math.round(performance.now() - t0);
    return { texture: tex, bounds, plan, used: diag.used, diag };
}

// ── Public entry point ───────────────────────────────────────────────────────

/**
 * Try mosaic first, fall back to single-layer MODIS, return null only on
 * total failure (the returned diag rides on the result; on total failure
 * pass opts.onDiag to still receive it for telemetry).
 */
export async function fetchCloudImagery(THREE, opts = {}) {
    const t0   = performance.now();
    const diag = newDiag('mosaic');

    let result = null;
    try {
        result = await fetchGeostationaryMosaic(THREE, opts, diag);
        // The single-layer MODIS net is a DAILY composite: fine as the
        // last resort for "live", wrong under an explicit scrubbed instant
        // (an hourly label over a day-long average). An explicit request
        // that the geostationary archive cannot serve is reported as a miss
        // and the caller (satellite-feed.js) maps it to 'unavailable'.
        if (!result && !Number.isFinite(opts.timestampMs)) {
            result = await fetchSingleLayerFallback(THREE, opts, diag);
        }
    } finally {
        if (!result) diag.mode = 'none';
        diag.ms = Math.round(performance.now() - t0);
        try { opts.onDiag?.(diag); } catch { /* diagnostics must never break the feed */ }
    }
    return result;
}

/**
 * Legacy alias retained for callers that pre-date the mosaic. Behaviour is
 * the same as fetchCloudImagery — try mosaic first, fall back to MODIS.
 */
export async function fetchLatestCloudImagery(THREE, opts = {}) {
    return fetchCloudImagery(THREE, opts);
}
