/**
 * storm-watch-model.js — the ONE copy of how Storm Watch reads a storm feed
 *
 * PURE: no DOM, no fetch, no ambient clock. Shared by the EarthView modal
 * (js/storm-watch-panel.js) and the full page (storm-watch.html via
 * js/storm-watch-page.js) so the two can never disagree about what a storm
 * is called, how it ranks, or — the part that has broken before — what an
 * empty list MEANS. Gate: `node tests/storm-watch-model.mjs`.
 *
 * THE RULE THIS MODULE EXISTS TO HOLD (2026-09 scar, js/storm-feed.js header):
 * feed health and "are there storms" are DIFFERENT questions. An empty list
 * from a dead feed is not a quiet ocean, and an empty list from a feed that
 * saw only some basins is only a claim about those basins. `feedSummary`
 * answers both questions separately and every surface prints its sentences.
 *
 * Input is the `storm-update` event detail StormFeed publishes:
 *   { status: 'connecting'|'live'|'partial'|'stale'|'offline',
 *     storms, missingBasins, note, sources, updatedMs, stale, coverage }
 */

// Saffir–Simpson lower bounds for sustained wind (knots), Cat 1..5.
export const CATEGORY_CUTOFFS_KT = Object.freeze([64, 83, 96, 113, 137]);

// Classification → display label + tint. Tints walk warm as the storm
// intensifies; the intensity bar reuses the same gradient.
export const CLASS_META = Object.freeze({
    TD:  { label: 'Tropical Depression',    tint: '#3a8acb' },
    TS:  { label: 'Tropical Storm',         tint: '#3ec1b8' },
    HU:  { label: 'Hurricane',              tint: '#f59f3b' },
    TY:  { label: 'Typhoon',                tint: '#f08020' },
    STY: { label: 'Super Typhoon',          tint: '#e64545' },
    MH:  { label: 'Major Hurricane',        tint: '#d8345f' },
    // JTWC/EONET vocabulary for Southern Hemisphere + Indian Ocean systems
    // (api/storms.js merges NASA EONET for the basins NHC doesn't cover).
    TC:  { label: 'Tropical Cyclone',       tint: '#e08030' },
    SD:  { label: 'Subtropical Depression', tint: '#5a7fb0' },
    SS:  { label: 'Subtropical Storm',      tint: '#4aa8a0' },
    EX:  { label: 'Post-Tropical',          tint: '#8a8fa8' },
});

export const BASIN_LABEL = Object.freeze({
    ATLANTIC: 'Atlantic',
    EPAC:     'East Pacific',
    CPAC:     'Central Pacific',
    WPAC:     'West Pacific',
    IO:       'Indian Ocean',
    SH:       'Southern Hemisphere',
});

// Which upstream watches which basin. MIRRORS api/_lib/storms.js
// BASIN_COVERAGE (the gate pins the two together) — the page uses it to
// draw the per-basin coverage table, the route to compute missingBasins.
export const BASIN_SOURCE = Object.freeze({
    ATLANTIC: 'nhc', EPAC: 'nhc', CPAC: 'nhc',
    WPAC: 'eonet', IO: 'eonet', SH: 'eonet',
});
export const SOURCE_LABEL = Object.freeze({ nhc: 'NOAA NHC', eonet: 'NASA EONET (JTWC)' });

export const KT_TO_MPH = 1.150779;
export const KT_TO_KMH = 1.852;

export function categoryFromKt(kt) {
    if (!Number.isFinite(kt)) return null;
    let cat = 0;
    for (let i = 0; i < CATEGORY_CUTOFFS_KT.length; i++) {
        if (kt >= CATEGORY_CUTOFFS_KT[i]) cat = i + 1;
    }
    return cat;   // 0 = below hurricane strength
}

/** 16-point compass label from degrees-from-north. */
export function bearingLabel(deg) {
    if (!Number.isFinite(deg)) return '—';
    const dirs = ['N','NNE','NE','ENE','E','ESE','SE','SSE',
                  'S','SSW','SW','WSW','W','WNW','NW','NNW'];
    return dirs[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}

/** Escape upstream strings that land in innerHTML. */
export function escapeHtml(v) {
    return String(v ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function formatLatLon(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '—';
    // A projected track may carry an UNWRAPPED longitude (185 across the
    // date line); it is printed as 175° W, never "185.0° E".
    const L = wrapLon(lon, 0);
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = L >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(1)}° ${ns}, ${Math.abs(L).toFixed(1)}° ${ew}`;
}

// ── time + interaction helpers (shared by the page and the modal) ─────────

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/**
 * "Mon 01 Dec 14:05 UTC" (sep ' ') or "Mon 01 Dec · 14:05 UTC" (sep ' · ').
 * Hand-rolled, not Intl: deterministic across locales (some Linux + Node
 * combinations print "Sept", which made the fixed-width readout jitter).
 */
export function formatUtc(ms, { sep = ' ' } = {}) {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${DOW[d.getUTCDay()]} ${p2(d.getUTCDate())} ${MON[d.getUTCMonth()]}${sep}`
         + `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} UTC`;
}

/** The instant a storm's projection starts: its own fix, else the feed's fetch time. */
export function fixInstantMs(storm, fallbackMs = null) {
    const t = Date.parse(storm?.lastUpdate);
    if (Number.isFinite(t)) return t;
    return Number.isFinite(fallbackMs) ? fallbackMs : null;
}

/** A scrub hour: whole hours in [0, max]; anything unreadable is 0 (now). */
export function clampHour(h, max) {
    const v = Math.round(+h);
    if (!Number.isFinite(v)) return 0;
    return Math.max(0, Math.min(max, v));
}

/** The scrubber's two captions — hours are after EACH storm's own fix. */
export function scrubCaptions(h) {
    return h === 0
        ? { readout: 'now (latest fix)', mapSub: 'positions at latest fix' }
        : { readout: `+${h} h after each storm's latest fix`, mapSub: `projected +${h} h` };
}

/** The row hour closest to h (ties keep the earlier row); null for no rows. */
export function nearestHour(hours, h) {
    let best = null;
    for (const r of hours) {
        if (!Number.isFinite(r)) continue;
        if (best === null || Math.abs(r - h) < Math.abs(best - h)) best = r;
    }
    return best;
}

/** The marker nearest (x, y) strictly within radius px, else null. */
export function pickMarker(markers, x, y, radius) {
    let best = null, bd = radius;
    for (const m of markers) {
        const d = Math.hypot(m.x - x, m.y - y);
        if (d < bd) { bd = d; best = m; }
    }
    return best;
}

/**
 * Whether a track segment may be drawn as a line on a map w px wide. A jump
 * of half the map or more is a wrap across the map's edge — drawing it would
 * streak a line across the whole map.
 */
export function segmentContinuous(a, b, w) {
    return Math.abs(a.x - b.x) < w / 2;
}

/**
 * EarthView's phone sheet: the CSS `bottom` (px from the bottom of the
 * initial containing block) that puts the sheet's lower edge ON the toolbar's
 * top. The panel mounts on <body>, so its bottom counts from the FIRST
 * viewport, while the toolbar's rect is viewport-relative — hence scrollY.
 * Null for a toolbar that is not laid out (display:none on desktop).
 */
export function sheetBottomPx({ clientHeight, toolbarTop, toolbarHeight, scrollY = 0 }) {
    if (!(toolbarHeight > 0) || !Number.isFinite(toolbarTop) || !Number.isFinite(clientHeight)) return null;
    return Math.round(clientHeight - (toolbarTop + (Number.isFinite(scrollY) ? scrollY : 0)));
}

/** Most intense first; a storm with no finite intensity is never ranked. */
export function rankStorms(storms, max = Infinity) {
    return (Array.isArray(storms) ? storms : [])
        .filter(s => s && Number.isFinite(s.intensityKt))
        .slice()
        .sort((a, b) => b.intensityKt - a.intensityKt)
        .slice(0, max);
}

/** Display facts for one storm — every surface draws these, none derives its own. */
export function stormFacts(s) {
    const kt   = Number.isFinite(s?.intensityKt) ? s.intensityKt : null;
    const cat  = categoryFromKt(kt);
    const meta = CLASS_META[s?.classification] ?? { label: s?.classification || 'Storm', tint: '#888' };
    const mv   = Number.isFinite(s?.movementKt) && s.movementKt > 0;
    return {
        id:       s?.id ?? '',
        name:     String(s?.name ?? 'Unnamed').toLowerCase(),
        code:     s?.classification ?? '?',
        label:    meta.label,
        tint:     meta.tint,
        kt,
        mph:      kt == null ? null : Math.round(kt * KT_TO_MPH),
        kmh:      kt == null ? null : Math.round(kt * KT_TO_KMH),
        category: cat || null,            // null below hurricane strength
        // Intensity bar: 0..1 over 0..160 kt (Cat 5 sits at ~0.86+).
        barFrac:  kt == null ? 0 : Math.max(0, Math.min(1, kt / 160)),
        pressure: Number.isFinite(s?.pressureHpa) ? Math.round(s.pressureHpa) : null,
        basin:    BASIN_LABEL[s?.basin] ?? s?.basin ?? '—',
        position: formatLatLon(+s?.lat, +s?.lon),
        motionKt: mv ? Math.round(s.movementKt) : null,
        motionDir: mv ? bearingLabel(s.movementDir) : null,
        // The ↑ glyph points north; rotate it to the heading.
        arrowDeg: mv ? (((s.movementDir % 360) + 360) % 360) : 0,
        source:   s?.source === 'nhc' ? 'NOAA NHC' : s?.source === 'eonet' ? 'NASA EONET (JTWC)' : '—',
        lastUpdate: Number.isFinite(Date.parse(s?.lastUpdate)) ? Date.parse(s.lastUpdate) : null,
    };
}

/**
 * Everything a surface needs to say about the feed, as separate claims.
 *   feedDown  — we could not observe the ocean at all (stale | offline)
 *   partial   — we saw only some basins
 *   countLabel — '' | 'N active' | 'N visible' | 'N last known'
 *   health     — null | { kind: 'down'|'partial', title, text }
 *   empty      — the sentence to print when nothing is ranked
 */
export function feedSummary(detail) {
    const status   = detail?.status ?? 'connecting';
    const all      = Array.isArray(detail?.storms) ? detail.storms : [];
    const missing  = Array.isArray(detail?.missingBasins) ? detail.missingBasins : [];
    const feedDown = status === 'offline' || status === 'stale';
    const partial  = status === 'partial';
    const basinNames = missing.map(b => BASIN_LABEL[b] ?? b).join(', ');
    const n = all.length;

    const countLabel = !n ? ''
        : feedDown ? `${n} last known`
        : partial  ? `${n} visible`
        :            `${n} active`;

    let health = null;
    if (feedDown) {
        health = {
            kind: 'down', title: 'Storm feeds unreachable.',
            text: detail?.note || 'NOAA NHC and NASA EONET did not respond.',
            lastKnownMs: n && Number.isFinite(detail?.updatedMs) ? detail.updatedMs : null,
        };
    } else if (partial) {
        health = {
            kind: 'partial', title: 'Partial coverage.',
            text: detail?.note || `${basinNames} not covered.`,
            lastKnownMs: null,
        };
    }

    let empty;
    if (feedDown) {
        empty = 'No storm data — the NHC and EONET feeds are unreachable. '
              + 'This is not a report that the tropics are quiet.';
    } else if (status === 'connecting') {
        empty = 'Contacting storm feeds…';
    } else if (partial) {
        const seen = missing.length ? `the ${basinNames} feed is down` : 'one feed is down';
        empty = `No active cyclones in the basins we can currently see — ${seen}.`;
    } else {
        empty = 'No active tropical cyclones worldwide right now. 🌊';
    }

    return { status, feedDown, partial, missing, count: n, countLabel, health, empty };
}

/**
 * Per-basin coverage rows: which feed watches it, did that feed answer,
 * and how many storms it holds now. A basin whose feed is down says
 * 'unknown', never 0.
 */
export function basinCoverage(detail) {
    const storms  = Array.isArray(detail?.storms) ? detail.storms : [];
    const missing = new Set(detail?.missingBasins ?? []);
    const status  = detail?.status ?? 'connecting';
    const allDown = status === 'offline' || status === 'stale';
    return Object.keys(BASIN_SOURCE).map(basin => {
        const src = BASIN_SOURCE[basin];
        const ok  = status === 'connecting' ? null : !(allDown || missing.has(basin));
        const count = storms.filter(s => s?.basin === basin).length;
        return {
            basin, label: BASIN_LABEL[basin], source: src, sourceLabel: SOURCE_LABEL[src],
            ok,
            count: ok ? count : null,
            lastKnown: ok ? null : (count || null),
        };
    });
}

/** Saffir–Simpson ladder rows for the page's legend (lower bound in kt and mph). */
export function saffirSimpsonRows() {
    return CATEGORY_CUTOFFS_KT.map((kt, i) => ({
        category: i + 1, kt, mph: Math.round(kt * KT_TO_MPH),
        upperKt: CATEGORY_CUTOFFS_KT[i + 1] != null ? CATEGORY_CUTOFFS_KT[i + 1] - 1 : null,
    }));
}

// ── Map geometry (equirectangular, for the page's 2D map) ─────────────────

/** Wrap a longitude into [centre−180, centre+180). */
export function wrapLon(lon, centre = 0) {
    let d = ((lon - centre + 180) % 360 + 360) % 360 - 180;
    return centre + d;
}

/**
 * A map VIEW: centre (cLon, cLat) and the longitude span the width covers.
 * The map is 2:1, so the latitude span is half the longitude span. The
 * world view is { cLon: c, cLat: 0, spanLon: 360 }.
 */
export function worldView(centreLon = 0) { return { cLon: centreLon, cLat: 0, spanLon: 360 }; }

/** lat/lon → pixel on a w×h equirectangular map showing `view`. */
export function projectView(lat, lon, w, h, view) {
    const spanLat = view.spanLon / 2;
    return {
        x: ((wrapLon(lon, view.cLon) - view.cLon) / view.spanLon) * w + w / 2,
        y: ((view.cLat - lat) / spanLat) * h + h / 2,
    };
}

/** Pixel → lat/lon (inverse of projectView). */
export function unprojectView(x, y, w, h, view) {
    return {
        lat: view.cLat - ((y - h / 2) / h) * (view.spanLon / 2),
        lon: wrapLon(view.cLon + ((x - w / 2) / w) * view.spanLon, 0),
    };
}

/** lat/lon → pixel on a w×h world map centred on `centreLon`. */
export function project(lat, lon, w, h, centreLon = 0) {
    return projectView(lat, lon, w, h, worldView(centreLon));
}

/**
 * The smallest 2:1 view holding every point (storm positions, track points,
 * and their cone radii — pass those as extra points), padded, never
 * narrower than MIN_SPAN_LON and never past the poles. Longitudes are
 * unwrapped about their circular mean so a date-line cluster stays small.
 */
export const FIT_MIN_SPAN_LON = 50;
export function fitView(points, { pad = 1.25, minSpan = FIT_MIN_SPAN_LON } = {}) {
    const pts = (points ?? []).filter(p => Number.isFinite(+p?.lat) && Number.isFinite(+p?.lon));
    if (!pts.length) return worldView(0);
    const c0 = mapCentreLon(pts);
    const lons = pts.map(p => wrapLon(+p.lon, c0));
    const lats = pts.map(p => +p.lat);
    const lo = Math.min(...lons), hi = Math.max(...lons);
    const la = Math.min(...lats), lb = Math.max(...lats);
    let spanLon = Math.max(minSpan, (hi - lo) * pad, (lb - la) * pad * 2);
    if (spanLon >= 200) return worldView(c0);         // a near-world crop reads worse than the world
    spanLon = Math.min(360, spanLon);
    const half = spanLon / 4;                                   // half the latitude span
    const cLat = Math.max(-90 + half, Math.min(90 - half, (la + lb) / 2));
    return { cLon: wrapLon((lo + hi) / 2, 0), cLat, spanLon };
}

/**
 * Pick the map's central longitude so the storms sit away from the seam.
 * With no storms, 0 (Greenwich). Otherwise the circular mean of their
 * longitudes, rounded to 10° so the map does not jitter as a storm moves.
 */
export function mapCentreLon(storms) {
    const pts = (storms ?? []).filter(s => Number.isFinite(+s?.lon));
    if (!pts.length) return 0;
    let x = 0, y = 0;
    for (const s of pts) { const r = +s.lon * Math.PI / 180; x += Math.cos(r); y += Math.sin(r); }
    if (Math.hypot(x, y) < 1e-6 * pts.length) return 0;
    const mean = Math.atan2(y, x) * 180 / Math.PI;
    const c = Math.round(mean / 10) * 10;
    return c === -180 ? 180 : c;
}

/** Cone radius in degrees of latitude / longitude at a point (NM → deg). */
export function errorRadiusDeg(errorNm, lat) {
    const dLat = errorNm / 60;
    const c = Math.max(0.05, Math.cos(lat * Math.PI / 180));
    return { dLat, dLon: dLat / c };
}
