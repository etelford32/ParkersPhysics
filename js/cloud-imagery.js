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
 *   • BY DAY THE VISIBLE PICTURE IS ADDED (js/vis-cloud.js, 2026-12-28): each
 *     disc's red-band frame of the same minute, judged against the clear ground
 *     there (NASA's daily albedo) — infrared alone misses the low sheets. Over
 *     sea the infrared is judged against NASA's daily sea temperature.
 *   • Africa, Europe and the Indian Ocean come from NOAA's hourly composite
 *     through our own /api/imagery/gmgsi (js/gmgsi.js); the polar passes keep
 *     the poles and its holes, and stand in when it is down.
 *   • Everything but the texture runs in a worker (js/cloud-mosaic-worker.js),
 *     inline when there is none.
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
    discCoversBounds, discOwnsBounds, visibleScale, GLOBAL_BOUNDS,
} from './cloud-mosaic-core.js';
import { discAges } from './cloud-time.js';
import { lookWeight, passTimeMs, buildSeaTemp, REF } from './ir-brightness.js';
import { visCodingOf, looksVisible, buildGround, visibleFolder } from './vis-cloud.js';
import { COMPOSITE, compositeHours, hourMs } from './gmgsi.js';
import { MOTION, motionPicture, trackMotion, motionTexels } from './cloud-motion.js';
import { subSolarPoint } from './sun-altitude.js';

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
// Infrared leads: it is the same measurement by day and by night. `visible` is
// the red band of the same satellite, used where the Sun is up.
const GEO_REGIONS = [
    {
        name: 'GOES-East', visible: 'GOES-East_ABI_Band2_Red_Visible_1km',
        layers: [
            { id: 'GOES-East_ABI_Band13_Clean_Infrared', subLon: -75.2 },
            { id: 'GOES-East_ABI_GeoColor',              subLon: -75.2 },
        ],
    },
    {
        name: 'GOES-West', visible: 'GOES-West_ABI_Band2_Red_Visible_1km',
        layers: [
            { id: 'GOES-West_ABI_Band13_Clean_Infrared', subLon: -137.2 },
            { id: 'GOES-West_ABI_GeoColor',              subLon: -137.2 },
        ],
    },
    {
        name: 'Himawari', visible: 'Himawari_AHI_Band3_Red_Visible_1km',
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

// What clear ground looks like today: how bright the land is, how warm the sea.
// Both are a day or so behind, which is nothing for ground.
const GROUND_LAYERS = { albedo: 'MODIS_Combined_L3_Black_Sky_Albedo_Daily', sea: 'GHRSST_L4_MUR25_Sea_Surface_Temperature' };
const GROUND_W = 2048, SEA_W = 1024;
const WATER_URL = new URL('../assets/earth/water-2k.webp', import.meta.url).href;
const COMPOSITE_ROUTE = '/api/imagery/gmgsi', COMPOSITE_TIMEOUT_MS = 15_000;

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
/** The infrared is 2 km at best and read at 2048; only the visible picture gains from a wider mosaic. */
const IR_WIDTH = 2048;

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

const canvasOf = (w, h) => {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
};

/** Load an image, here or in a worker. Resolves null on failure; `say.status` then tells a 404 from an outage. */
async function loadImage(url, timeoutMs = IMG_TIMEOUT_MS, say = null) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), timeoutMs);
    try {
        const r = await fetch(url, { signal: stop.signal });
        if (say) say.status = r.status;
        if (!r.ok) return null;
        const blob = await r.blob();
        // Untouched values: no colour management, no multiplying by alpha.
        try { return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
        catch { return await createImageBitmap(blob); }
    } catch { return null; } finally { clearTimeout(t); }
}

// Thumbnail readback for the blank-200 check: 256×128 is 32k pixels, cheap
// enough to run on every candidate and coarse enough that it never holds a
// full 8 MB frame. Bilinear downsampling cannot turn a real frame's opaque
// disc into alpha 0, and a fully transparent PNG stays fully transparent.
const BLANK_PROBE_W = 256, BLANK_PROBE_H = 128;
let _blankProbe = null;
/** `visible`: also refuse a picture that is not grey (the service answering with something else). */
function isBlankSnapshot(image, visible = false) {
    try {
        _blankProbe ??= canvasOf(BLANK_PROBE_W, BLANK_PROBE_H);
        const ctx = _blankProbe.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, BLANK_PROBE_W, BLANK_PROBE_H);
        ctx.drawImage(image, 0, 0, BLANK_PROBE_W, BLANK_PROBE_H);
        const px = ctx.getImageData(0, 0, BLANK_PROBE_W, BLANK_PROBE_H).data;
        return isBlankFrame(px) || (visible && !looksVisible(px));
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
        const blank = !!image && isBlankSnapshot(image, !!visCodingOf(cand.layerId));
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
        _scratch = canvasOf(width, height);
    }
    const ctx = _scratch.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
}

/** RGBA pixels enlarged (bilinear). */
function enlarge(px, w, h, W, H) {
    const a = canvasOf(w, h), b = canvasOf(W, H).getContext('2d', { willReadFrequently: true });
    a.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(px), w, h), 0, 0);
    b.drawImage(a, 0, 0, W, H);
    return b.getImageData(0, 0, W, H).data;
}

/** The image as if it were W×H, a band of rows at a time — a 4096-wide picture whole is 33 MB. */
function rowReader(image, W, H) {
    const c = canvasOf(W, CHUNK_ROWS), ctx = c.getContext('2d', { willReadFrequently: true });
    return (j0, j1) => {
        const n = j1 - j0;
        ctx.clearRect(0, 0, W, n);
        ctx.drawImage(image, 0, (j0 * image.height) / H, image.width, (n * image.height) / H, 0, 0, W, n);
        return ctx.getImageData(0, 0, W, n).data;
    };
}

// ── The ground under the cloud ───────────────────────────────────────────────
let _ground = null;          // { key, promise } — one a day
/** { ground, sea, dates } for the day of `baseMs`; either may be null when its picture did not load. */
function loadGround(baseMs, diag) {
    const key = toUtcDate(baseMs);
    if (_ground?.key === key) return _ground.promise;
    const daily = (id) => [1, 2, 3, 4, 5].map((back) => ({ layerId: id, time: toUtcDate(baseMs - back * 86_400_000) }));
    const promise = (async () => {
        const [water, albedo, sea] = await Promise.all([
            loadImage(WATER_URL),
            loadFirstCandidate(daily(GROUND_LAYERS.albedo), GROUND_W, GROUND_W / 2, diag, 'Ground brightness'),
            loadFirstCandidate(daily(GROUND_LAYERS.sea), SEA_W, SEA_W / 2, diag, 'Sea temperature'),
        ]);
        const read = (im, w) => Uint8ClampedArray.from(readPixels(im, w, w / 2));
        return {
            ground: water ? buildGround(albedo ? read(albedo.image, GROUND_W) : null, read(water, GROUND_W), GROUND_W, GROUND_W / 2) : null,
            sea: sea ? buildSeaTemp(read(sea.image, SEA_W), SEA_W, SEA_W / 2) : null,
            dates: { albedo: albedo?.time ?? null, sea: sea?.time ?? null },
        };
    })();
    _ground = { key, promise };
    // A failed day is asked for again next time.
    promise.then((g) => { if (!g.ground || !g.sea) _ground = null; }, () => { _ground = null; });
    return promise;
}

/** NOAA's composite for the hour at or before `baseMs`: { image, hour, timestampMs } or null. */
async function loadComposite(baseMs, explicit, diag) {
    const until = performance.now() + COMPOSITE_TIMEOUT_MS;
    for (const hour of compositeHours(baseMs, explicit)) {
        const t0 = performance.now(), say = {};
        const image = await loadImage(new URL(`${COMPOSITE_ROUTE}?t=${hour}`, self.location.origin).href, Math.max(1, until - t0), say);
        const ok = !!image && !isBlankSnapshot(image);
        diag.attempts.push({ region: 'NOAA composite', layer: 'GMGSI', time: hour, ms: Math.round(performance.now() - t0), ok });
        if (ok) return { image, hour, timestampMs: hourMs(hour) };
        // Only "not published yet" is worth an older hour; an outage must not hold up the other clouds.
        if (say.status !== 404 && say.status !== 200) return null;
    }
    return null;
}

/** The clouds' drift over the hour that ends at `hour` (js/cloud-motion.js); motion null when either picture is missing. */
async function measureMotion(hour) {
    const t0 = performance.now(), before = new Date(hourMs(hour) - 3_600_000).toISOString().slice(0, 13);
    const read = async (h) => {
        const im = await loadImage(new URL(`${COMPOSITE_ROUTE}?t=${h}`, self.location.origin).href, 2 * COMPOSITE_TIMEOUT_MS);
        if (!im) return null;
        const W = MOTION.w * 2, H = MOTION.h * 2, p = motionPicture(readPixels(im, W, H), W, H);
        im.close?.();
        return p;
    };
    const [a, b] = await Promise.all([read(before), read(hour)]);
    const m = a && b ? trackMotion(a, b, 3600) : null;
    return { motion: m && { hour, cols: m.cols, rows: m.rows, tracked: m.tracked, texels: motionTexels(m) }, diag: { ms: Math.round(performance.now() - t0) } };
}

/** Can this satellite see enough daylight for its visible picture to be worth fetching? */
function sunReaches(subLon, whenMs) {
    const d = Math.abs(((subLon - subSolarPoint(new Date(whenMs)).lon + 540) % 360) - 180);
    return d < 135;
}
/** The disc's visible frame: the infrared's own minute, or up to 30 minutes before it. */
function loadVisible(region, hit, width, height, diag) {
    if (!region.visible || !Number.isFinite(hit?.timestampMs) || !sunReaches(hit.subLon, hit.timestampMs)) return null;
    const cands = [0, 10, 20, 30].map((back) => {
        const ms = hit.timestampMs - back * 60_000;
        return { layerId: region.visible, subLon: hit.subLon, time: new Date(ms).toISOString().slice(0, 19) + 'Z', timestampMs: ms };
    });
    return loadFirstCandidate(cands, width, height, diag, `${region.name} visible`);
}

/** 2 m temperature as a small grid (what a worker can be sent) and back to a function. */
export function surfaceToGrid(surfaceK) {
    if (!surfaceK) return null;
    const { cols, rows } = REF, g = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        g[j * cols + i] = surfaceK(90 - ((j + 0.5) * 180) / rows, -180 + ((i + 0.5) * 360) / cols) ?? NaN;
    }
    return g;
}
export function surfaceFromGrid(g) {
    if (!g) return null;
    const { cols, rows } = REF;
    return (lat, lon) => {
        const x = ((lon + 180) / 360) * cols - 0.5, y = Math.min(rows - 1, Math.max(0, ((90 - lat) / 180) * rows - 0.5));
        const xf = Math.floor(x + 1e-6), y0 = Math.floor(y + 1e-6), fx = Math.max(0, x - xf), fy = Math.max(0, y - y0);
        const a = ((xf % cols) + cols) % cols, b = (a + 1) % cols, y1 = Math.min(rows - 1, y0 + 1);
        const v = (g[y0 * cols + a] * (1 - fx) + g[y0 * cols + b] * fx) * (1 - fy) + (g[y1 * cols + a] * (1 - fx) + g[y1 * cols + b] * fx) * fy;
        return Number.isFinite(v) ? v : null;
    };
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
    ...GEO_REGIONS.flatMap((r) => [...r.layers.map((l) => l.id), r.visible]), ...Object.values(GROUND_LAYERS), ...Object.values(IR_FILL), ...POLAR_LAYERS, ...MODIS_FALLBACK_LAYERS,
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

/** Everything up to the texture; no THREE, so it runs in a worker. */
async function buildMosaic(opts, diag) {
    const outW = Math.min(4096, Math.max(512, opts.width ?? DEFAULT_WIDTH)), outH = opts.height ?? (outW / 2 | 0);
    const width = Math.min(outW, IR_WIDTH), height = outW === width ? outH : (width / 2 | 0);
    // An explicit `timestampMs` (the time scrubber) is a request for THAT
    // instant; `date` / nothing means "the freshest frame there is".
    const explicit = Number.isFinite(opts.timestampMs);
    const base   = explicit ? new Date(opts.timestampMs) : (opts.date ?? new Date(opts.nowMs ?? Date.now()));
    const now    = base.getTime();
    diag.requestedMs = explicit ? opts.timestampMs : null;

    const wantVisible = opts.visible !== false;
    const compositePromise = loadComposite(now, explicit, diag);
    const groundPromise = loadGround(now, diag);
    const fillPromise = Promise.all(irFillCandidates(now).map((f) =>
        loadFirstCandidate([{ ...f, subLon: null, timestampMs: null }], width, height, diag, `VIIRS ${f.half}`)));
    const regionResults = await Promise.all(GEO_REGIONS.map(region =>
        loadFirstCandidate(geoCandidates(region, base, explicit), width, height, diag, region.name)
            .then(async hit => hit ? { region, ...hit, vis: wantVisible ? await loadVisible(region, hit, outW, outH, diag) : null } : null)
    ));
    const [composite, under] = [await compositePromise, await groundPromise];
    const irFills = (await fillPromise).filter(Boolean);
    const polarHit = irFills.length || composite ? null : await loadFirstCandidate(
        dailyCandidates(POLAR_LAYERS, base), width, height, diag, 'Polar');

    const successful = regionResults.filter(Boolean);
    if (successful.length < 2 && !polarHit && !irFills.length && !composite) {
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
    let compRGB = null;
    if (composite) {
        compRGB = Uint8ClampedArray.from(readPixels(composite.image, width, height));
        const age = ages.newestMs == null ? 0 : (ages.newestMs - composite.timestampMs) / 60_000;
        acc.addCompositeRows(compRGB, 0, height, age);
        diag.regions.push({ name: 'NOAA composite', layer: 'GMGSI', time: composite.hour, ageMin: ageMinutes(composite.timestampMs, now), behindNewestMin: Math.round(age) });
    }
    const newestFill = irFills[0] ?? polarHit;
    if (newestFill) diag.polar = { layer: shortLayerId(newestFill.layerId), date: newestFill.time };

    const t0 = performance.now();
    const surfaceK = opts.surfaceK ?? null;
    let { data, stats, clearSky } = acc.finalize(null, { surfaceK, seaTemp: under.sea, whenMs: now });
    let visibleShare = 0;
    if (wantVisible && under.ground && (successful.some(s => s.vis) || compRGB)) {
        const folded = new Uint8ClampedArray(outW * outH * 4);
        const folder = visibleFolder({
            out: folded, W: outW, H: outH, ir: { data, w: width, h: height }, bounds: GLOBAL_BOUNDS, ground: under.ground, sea: under.sea, surfaceK,
            discs: successful.map(s => ({ subLon: s.subLon, timeMs: s.vis?.timestampMs ?? null, coding: s.vis ? visCodingOf(s.vis.layerId) : null, rows: s.vis ? rowReader(s.vis.image, outW, outH) : null })),
            fill: composite ? { rows: rowReader(composite.image, outW, outH), timeMs: composite.timestampMs, subLons: COMPOSITE.satLons } : null,
        });
        for (let j = 0; j < outH; j += CHUNK_ROWS) {
            folder.rows(j, Math.min(outH, j + CHUNK_ROWS));
            await new Promise(r => setTimeout(r, 0));
        }
        data = folded;
        ({ visibleShare } = folder.stats());
    }
    const dataW = data.length === outW * outH * 4 ? outW : width, dataH = dataW === outW ? outH : height;
    for (const h of [...successful, ...successful.map(s => s.vis), ...irFills, polarHit, composite]) h?.image?.close?.();
    diag.composite = {
        width:          dataW,
        visibleShare:   Number(visibleShare.toFixed(3)),
        ground:         under.dates,
        clearSky:       stats.clearSkyBasis,
        coverage:       Number(stats.coverage.toFixed(3)),
        meanCloudiness: Number(stats.meanCloudiness.toFixed(3)),
        gapMaxDeg:      Number(stats.gapMaxDeg.toFixed(1)),
        gapCenterLon:   stats.gapCenterLon == null ? null : Number(stats.gapCenterLon.toFixed(1)),
        finalizeMs:     Math.round(performance.now() - t0),
    };

    return {
        data, width: dataW, height: dataH,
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
            visible:     s.vis ? { layerId: s.vis.layerId, time: s.vis.time, timestampMs: s.vis.timestampMs } : null,
        })),
        composite:   composite ? { hour: composite.hour, timestampMs: composite.timestampMs,
            ageMin: ages.newestMs == null ? 0 : (ages.newestMs - composite.timestampMs) / 60_000 } : null,
        fills:       irFills.length ? irFills.map((f) => ({ layerId: f.layerId, time: f.time, half: f.half }))
                         : polarHit ? [{ layerId: polarHit.layerId, time: polarHit.time }] : [],
        clearSky,                        // the regional window must judge cloud against the SAME ground
        whenMs:      now,
        live:        !explicit,
        mosaic:      true,
        date:        successful[0]?.time?.slice(0, 10) ?? toUtcDate(base),
        timestampMs: ages.newestMs ?? composite?.timestampMs ?? null,
        regionTimes,
        oldestTimestampMs: ages.oldest?.timestampMs ?? ages.newestMs ?? composite?.timestampMs ?? null,
        requestedMs: explicit ? opts.timestampMs : null,
        layers:      successful.flatMap(s => [`${s.region.name}=${s.layerId}`, ...(s.vis ? [`${s.region.name} by day=${s.vis.layerId}`] : [])])
                        .concat(composite ? [`Africa, Europe, Indian Ocean=NOAA GMGSI ${composite.hour}Z`] : [])
                        .concat(newestFill ? [`Polar=${newestFill.layerId}`] : []),
        regions:     successful.map(s => s.region.name),
        polar:       !!newestFill,
        url:         null,
        diag,
    };
}

// ── Single-layer MODIS fallback ──────────────────────────────────────────────

async function buildSingleLayer(opts, diag) {
    const width  = Math.min(4096, Math.max(512, opts.width ?? DEFAULT_WIDTH));
    const height = opts.height ?? (width / 2 | 0);
    const base   = opts.date ?? new Date(opts.nowMs ?? Date.now());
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
        data, width, height,
        discs:       [],
        composite:   null,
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
 * `discs` / `fills` / `composite` / `clearSky` are the GLOBAL result's own: the
 * window re-asks for those layers at those times and folds them through the
 * same decode and compositor with the same per-disc ages, so it is a finer
 * sample of the frame on screen, never a different one. A disc whose feather
 * cannot reach the box is not fetched; the fills unless one disc owns the box.
 * Returns { data: null } when nothing loaded.
 */
async function buildRegional({ plan, discs = [], fills = [], composite = null, clearSky = null, whenMs = Date.now(), live = true, surfaceK = null, visible = true, visibleMaxPx }, diag) {
    const { width, height, bounds } = plan;
    // By day the window is as fine as the visible picture; the infrared stays at its
    // own size (its colours are a table: they must be decoded before they are blended).
    const fine = visible && discs.some(d => d.visible && discCoversBounds(bounds, d.subLon)) ? visibleScale(plan, visibleMaxPx) : 1;
    const visW = Math.round(width * fine), visH = Math.round(height * fine);
    const latMax = bounds.latMin + bounds.latSpan;
    const tick = () => new Promise(r => setTimeout(r, 0));

    // One image per source, stitched from the plan's segments (two when the
    // box straddles the antimeridian — a BBOX cannot run past ±180°).
    const loadSource = async (name, layerId, time, W = width, H = height) => {
        const k = W / width;
        const ctx = canvasOf(W, H).getContext('2d', { willReadFrequently: true });
        for (const seg of plan.segments) {
            const bbox = `${bounds.latMin},${seg.lonMin},${latMax},${seg.lonMax}`;
            const x0 = Math.round(seg.x0 * k), w = Math.round((seg.x0 + seg.w) * k) - x0;
            const url  = buildSnapshotUrl(time, layerId, w, H, bbox);
            const t1   = performance.now();
            const img  = await loadImage(url);
            diag.attempts.push({ region: name, layer: shortLayerId(layerId), time, seg: seg.x0, ms: Math.round(performance.now() - t1), ok: !!img });
            if (!img) return null;
            ctx.drawImage(img, x0, 0, w, H);
        }
        const rgba = ctx.getImageData(0, 0, W, H).data;
        // Per-source pixel summary for the telemetry/debug diag: a source
        // that decodes to one value everywhere is the first thing to rule out.
        let r = 0, a = 0, m = 0;
        for (let o = 0; o < rgba.length; o += 4 * 101) { r += rgba[o]; a += rgba[o + 3]; m++; }
        (diag.srcStats ??= {})[name] = { meanR: Math.round(r / m), meanA: Math.round(a / m) };
        return isBlankFrame(rgba, { stride: 16 }) || (visCodingOf(layerId) && !looksVisible(rgba, 16)) ? null : rgba;
    };
    // NOAA's composite has no finer version: the window is cut out of the hour already in use.
    const cutComposite = async () => {
        const img = await loadImage(new URL(`${COMPOSITE_ROUTE}?t=${composite.hour}`, self.location.origin).href, COMPOSITE_TIMEOUT_MS);
        if (!img) return null;
        const ctx = canvasOf(width, height).getContext('2d', { willReadFrequently: true });
        for (const seg of plan.segments) {
            const kx = img.width / 360, ky = img.height / 180;
            ctx.drawImage(img, (seg.lonMin + 180) * kx, (90 - latMax) * ky, (seg.lonMax - seg.lonMin) * kx, bounds.latSpan * ky, seg.x0, 0, seg.w, height);
        }
        return ctx.getImageData(0, 0, width, height).data;
    };

    const wanted = discs.filter(d => discCoversBounds(bounds, d.subLon));
    const covered = wanted.some(d => discOwnsBounds(bounds, d.subLon));
    const [hits, fillHits, comp, under] = await Promise.all([
        Promise.all(wanted.map(async (d) => {
            const [rgba, vis] = await Promise.all([loadSource(d.name, d.layerId, d.time),
                visible && d.visible ? loadSource(`${d.name} visible`, d.visible.layerId, d.visible.time, visW, visH) : null]);
            return rgba && { d, rgba, vis };
        })),
        // The discs' feather is only fully opaque near their centres; the fills
        // show through everywhere else, so they are needed unless a disc owns the box.
        Promise.all((covered ? [] : fills).map(f => loadSource(`Polar ${f.half ?? ''} ${f.time}`, f.layerId, f.time).then(rgba => rgba && { f, rgba }))),
        covered || !composite ? null : cutComposite(),
        loadGround(whenMs, diag),
    ]);
    const got = hits.filter(Boolean), gotFills = fillHits.filter(Boolean);
    if (!got.length && !gotFills.length && !comp) return { data: null, used: [] };

    const acc = new MosaicAccumulator(width, height, bounds), used = [];
    for (const { d, rgba } of got) {
        const kind = productKind(d.layerId);
        for (let row = 0; row < height; row += CHUNK_ROWS) {
            acc.addRegionRows(rgba, kind, d.subLon, 'primary', row, Math.min(height, row + CHUNK_ROWS), d.ageMin ?? 0);
            await tick();
        }
        used.push(d.name);
    }
    for (const { f, rgba: fillRgba } of gotFills) {
        const kind = productKind(f.layerId);
        const lookW = f.half ? fillLookW(f, whenMs, live) : null;
        for (let row = 0; row < height; row += CHUNK_ROWS) {
            acc.addRegionRows(fillRgba, kind, null, 'fill', row, Math.min(height, row + CHUNK_ROWS), 0, lookW);
            await tick();
        }
        if (!used.includes('Polar')) used.push('Polar');
    }
    if (comp) { acc.addCompositeRows(comp, 0, height, composite.ageMin); used.push('NOAA composite'); }
    let { data } = acc.finalize(null, { clearSky, seaTemp: under.sea, whenMs });
    if (visible && under.ground && (got.some(g => g.vis) || comp)) {
        const band = (px) => (px ? (j0, j1) => px.subarray(j0 * visW * 4, j1 * visW * 4) : null);
        const folded = new Uint8ClampedArray(visW * visH * 4);
        // NOAA's composite, if it fills in here, is no finer than the infrared: enlarged with it.
        const compFine = comp && fine > 1 ? enlarge(comp, width, height, visW, visH) : comp;
        const folder = visibleFolder({
            out: folded, W: visW, H: visH, ir: { data, w: width, h: height }, bounds, ground: under.ground, sea: under.sea, surfaceK,
            discs: got.map(({ d, vis }) => ({ subLon: d.subLon, timeMs: vis ? d.visible.timestampMs : null, coding: vis ? visCodingOf(d.visible.layerId) : null, rows: band(vis) })),
            fill: comp ? { rows: band(compFine), timeMs: composite.timestampMs, subLons: COMPOSITE.satLons } : null,
        });
        for (let row = 0; row < visH; row += CHUNK_ROWS) { folder.rows(row, Math.min(visH, row + CHUNK_ROWS)); await tick(); }
        data = folded;
        diag.visibleShare = Number(folder.stats().visibleShare.toFixed(3));
        return { data, used, width: visW, height: visH };
    }
    return { data, used, width, height };
}

/**
 * @param {object} THREE
 * @param {{ plan:object, discs:Array, fills:Array, composite:object|null, clearSky:object|null, whenMs:number, live:boolean, isStale?:()=>boolean }} o
 * Resolves null when `isStale()` says the plan was superseded mid-flight
 * (images cannot be cancelled, results can be dropped).
 */
export async function fetchRegionalCloudImagery(THREE, { plan, isStale = () => false, surfaceK = null, ...src }) {
    if (!plan) return null;
    const t0 = performance.now();
    const { bounds } = plan;
    const job = { plan, ...src, surface: surfaceToGrid(surfaceK) };
    const r = await runJob('regional', job);
    if (isStale()) return null;
    const { width, height } = r;
    const diag = { ...r.diag, used: r.used, width, height, ms: Math.round(performance.now() - t0) };
    if (!r.data) return { texture: null, diag };

    // Only ever MAGNIFIED (it is fetched for the footprint it covers), so no
    // mipmaps — which also keeps the shader's in-branch tap derivative-free.
    const tex = new THREE.DataTexture(new Uint8Array(r.data.buffer), width, height, THREE.RGBAFormat);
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
    return { texture: tex, bounds, plan, used: r.used, diag };
}

// ── The jobs, and where they run ─────────────────────────────────────────────

/** One job, start to finish, with nothing in it a worker cannot do or send back. */
export async function cloudJob(op, job) {
    if (op === 'motion') return measureMotion(job.hour);
    const surfaceK = surfaceFromGrid(job.surface);
    if (op === 'regional') {
        const diag = { v: 2, mode: 'regional', key: job.plan.key, attempts: [], ms: 0 };
        return { ...(await buildRegional({ ...job, surfaceK }, diag)), diag };
    }
    const t0 = performance.now(), diag = newDiag('mosaic'), opts = { ...job, surfaceK };
    let result = null;
    try {
        result = await buildMosaic(opts, diag);
        // The single-layer MODIS net is a DAILY composite: fine as the
        // last resort for "live", wrong under an explicit scrubbed instant
        // (an hourly label over a day-long average). An explicit request
        // that the geostationary archive cannot serve is reported as a miss
        // and the caller (satellite-feed.js) maps it to 'unavailable'.
        if (!result && !Number.isFinite(opts.timestampMs)) result = await buildSingleLayer(opts, diag);
    } catch (e) { diag.error = String(e?.message ?? e); }
    if (!result) diag.mode = 'none';
    diag.ms = Math.round(performance.now() - t0);
    return { result: result && { ...result, diag: undefined }, diag };
}

let _worker = null, _workerDead = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined', _nextId = 1;
const _waiting = new Map();
function workerDied(why) {
    _workerDead = true;
    for (const w of _waiting.values()) w.reject(new Error(why));
    _waiting.clear();
    try { _worker?.terminate(); } catch { /* already gone */ }
    _worker = null;
}
/** In the worker when there is one; here when there is not, or it fails (`?cloudworker=0` is the A/B). */
async function runJob(op, job) {
    if (!_workerDead && new URLSearchParams(self.location?.search ?? '').get('cloudworker') !== '0') {
        try {
            if (!_worker) {
                _worker = new Worker(new URL('./cloud-mosaic-worker.js', import.meta.url), { type: 'module' });
                _worker.onmessage = ({ data: m }) => { const w = _waiting.get(m.id); _waiting.delete(m.id); if (m.error) w?.reject(new Error(m.error)); else w?.resolve(m.out); };
                _worker.onerror = (e) => workerDied(e?.message || 'cloud worker error');
            }
            const out = await new Promise((resolve, reject) => { const id = _nextId++; _waiting.set(id, { resolve, reject }); _worker.postMessage({ id, op, job }); });
            out.diag.where = 'worker';
            return out;
        } catch (e) { console.warn('[clouds] working on the main thread instead:', e?.message ?? e); }
    }
    const out = await cloudJob(op, job);
    out.diag.where = 'page';
    return out;
}

// ── Public entry point ───────────────────────────────────────────────────────

/**
 * Try mosaic first, fall back to single-layer MODIS, return null only on
 * total failure (the returned diag rides on the result; on total failure
 * pass opts.onDiag to still receive it for telemetry).
 */
export async function fetchCloudImagery(THREE, opts = {}) {
    const { surfaceK = null, onDiag, ...rest } = opts;
    const { result, diag } = await runJob('mosaic', { ...rest, nowMs: Date.now(), surface: surfaceToGrid(surfaceK) });   // the page's clock, not the worker's
    try { onDiag?.(diag); } catch { /* diagnostics must never break the feed */ }
    if (!result) return null;
    const { data, width, height, ...hit } = result;
    return { ...hit, diag, texture: makeTexture(THREE, data, width, height) };
}

/**
 * Legacy alias retained for callers that pre-date the mosaic. Behaviour is
 * the same as fetchCloudImagery — try mosaic first, fall back to MODIS.
 */
export async function fetchLatestCloudImagery(THREE, opts = {}) {
    return fetchCloudImagery(THREE, opts);
}

/** Measured cloud motion for the hour of NOAA's composite: { hour, cols, rows, texels (RGBA8), tracked } or null. */
export async function fetchCloudMotion(hour) {
    return (await runJob('motion', { hour })).motion;
}
