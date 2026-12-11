/**
 * earth-climalytix-link.js — the ONE hand-off between EarthView and Climalytix, PURE.
 * ═══════════════════════════════════════════════════════════════════════════
 * EarthView is the globe; Climalytix is the per-place analysis (terrain,
 * sun and shade, slope winds, the site's own time series). They read the SAME
 * elevation tiles (js/dem-tiles.js → /api/climalytix/dem, cached immutable),
 * so a place opened from one is already loaded in the other.
 *
 *   EarthView → Climalytix: `climalytixUrl` — Climalytix's own contract,
 *     `?lat&lon&name` (js/climalytix/page.js `resolveSite`). Offered only once
 *     the camera is REGIONAL or closer (`offerClimalytix`): from orbit "this
 *     area" is a hemisphere, not a place.
 *   Climalytix → EarthView: `earthViewUrl` — EarthView's `?at=lat,lon,altKm`
 *     (js/earth-regions.js `parseAtParam`), at an altitude that frames about
 *     the Climalytix map's own span.
 *
 * Coordinates are rounded to 4 decimals (~11 m) so links stay short and the
 * same place gives the same link.
 */

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Climalytix opened at a place. `name` optional (Climalytix prints the coordinates without one). */
export function climalytixUrl({ lat, lon, name } = {}, base = 'climalytix.html') {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const q = new URLSearchParams({ lat: String(r4(Math.max(-90, Math.min(90, lat)))), lon: String(r4(wrap(lon))) });
    if (name) q.set('name', String(name).slice(0, 80));
    return `${base}?${q}`;
}

/** EarthView flown to a place, `altKm` above it (default frames ~8° of ground, the Climalytix map's span). */
export function earthViewUrl({ lat, lon, altKm = 900 } = {}, base = 'earth.html') {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const a = Math.max(30, Math.min(20000, Math.round(altKm)));
    return `${base}?at=${r4(lat)},${r4(wrap(lon))},${a}`;
}

/** Offer the hand-off only when the view is a place, not a hemisphere (EarthView's tier ids). */
export function offerClimalytix(tierId) {
    return tierId === 'regional' || tierId === 'local';
}
