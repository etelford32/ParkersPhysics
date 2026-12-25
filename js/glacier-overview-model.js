/**
 * glacier-overview-model.js — the PURE half of Glacier Watch's global overview
 * (the globe + list that open the page; renderer: js/glacier-overview.js).
 *
 * It computes NOTHING about glaciers. Every number in a row is copied from
 * data/glaciers/summary.json, which scripts/build-glacier-summary.mjs derives from the
 * archive with js/glacier-engine.js — so a row's motion state is the mid-glacier gauge's,
 * AS OF that glacier's archive date, exactly as EarthView's Glaciers layer shows it.
 * What this module adds is presentation geometry and grouping:
 *
 *   geoDir / dirToLatLon   the site's canonical globe frame (+X Greenwich, +Y north,
 *                          −Z = 90° E — js/geo/coords.js; three's SphereGeometry with an
 *                          equirectangular map is already in it)
 *   slerpDir / flightAt    a camera flight that turns about the globe's centre (a straight
 *                          chord between two views dips through the planet)
 *   pixelScale             drawing-buffer pixels per radian (what the glacier layers pick with)
 *   WORLD_AREAS / areaOf   which part of the world a glacier is listed under (by country —
 *                          a LISTING choice, not a glaciological region; RGI's own regions
 *                          are in the catalogue further down the page)
 *   overviewRows / groupRows / stateCounts   the list
 *
 * A below-detection glacier's "latest speed" is noise by the engine's own rule, so a row
 * never prints one (speedText returns null there) — the page's "below what the satellites
 * resolve" rule.
 */

const D2R = Math.PI / 180;

/** Unit vector for a latitude / east-positive longitude (degrees), canonical frame. */
export function geoDir(latDeg, lonDeg) {
    const la = latDeg * D2R, lo = lonDeg * D2R, c = Math.cos(la);
    return [c * Math.cos(lo), Math.sin(la), -c * Math.sin(lo)];
}

/** Inverse of geoDir: any non-zero vector → [lat, lon] in degrees. */
export function dirToLatLon(x, y, z) {
    const r = Math.hypot(x, y, z) || 1;
    return [Math.asin(Math.max(-1, Math.min(1, y / r))) / D2R, Math.atan2(-z, x) / D2R];
}

/** Great-circle interpolation between two unit vectors (t in 0…1). Antipodal inputs turn about +Y. */
export function slerpDir(a, b, t) {
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const om = Math.acos(dot);
    if (om < 1e-9) return [...b];
    if (Math.PI - om < 1e-6) {
        // antipodal: no unique great circle — go round the axis most perpendicular to a
        const ax = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const k = [a[1] * ax[2] - a[2] * ax[1], a[2] * ax[0] - a[0] * ax[2], a[0] * ax[1] - a[1] * ax[0]];
        const n = Math.hypot(...k), th = Math.PI * t, c = Math.cos(th), s = Math.sin(th);
        const u = k.map(v => v / n);
        // Rodrigues about u (u ⟂ a)
        return [a[0] * c + (u[1] * a[2] - u[2] * a[1]) * s, a[1] * c + (u[2] * a[0] - u[0] * a[2]) * s, a[2] * c + (u[0] * a[1] - u[1] * a[0]) * s];
    }
    const s = Math.sin(om), wa = Math.sin((1 - t) * om) / s, wb = Math.sin(t * om) / s;
    return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb];
}

const smooth = (t) => t * t * (3 - 2 * t);

/**
 * A camera flight sampled at u in 0…1: direction on the great circle, distance in log
 * (so a zoom reads evenly), eased. Both ends are exact. Returns { dir, dist }.
 */
export function flightAt(from, to, u, plan = null) {
    const t = u <= 0 ? 0 : u >= 1 ? 1 : smooth(u);
    const lift = plan?.lift > 0 ? plan.lift * Math.sin(Math.PI * t) : 0;      // 0 at both ends: the ends stay exact
    return { dir: slerpDir(from.dir, to.dir, t), dist: Math.exp(Math.log(from.dist) * (1 - t) + Math.log(to.dist) * t + lift) };
}

export const FLIGHT = Object.freeze({
    minMs: 650, maxMs: 2100,      // a short hop is quick, a flight to the far side takes its time (display)
    liftFrom: 0.5,                // radians of turn below which the camera does not pull back at all
    liftMax: 0.55,                // ln of the most the distance is multiplied by at mid-flight (×1.73, for a half turn)
});

/**
 * How a flight between two camera states is flown: its duration grows with the angle turned and with the
 * zoom change, and a long turn PULLS BACK in the middle (the globe is seen whole while it turns under the
 * camera, instead of the surface streaking past a close camera). `maxDist` caps the pull-back.
 * Returns { ms, lift } for flightAt. A flight that turns less than FLIGHT.liftFrom has lift 0 — exactly the
 * straight log-distance flight.
 */
export function flightPlan(from, to, maxDist = Infinity) {
    const dot = Math.max(-1, Math.min(1, from.dir[0] * to.dir[0] + from.dir[1] * to.dir[1] + from.dir[2] * to.dir[2]));
    const om = Math.acos(dot), zoom = Math.abs(Math.log(to.dist / from.dist));
    const ms = Math.round(Math.min(FLIGHT.maxMs, FLIGHT.minMs + 950 * (om / Math.PI) + 380 * Math.min(1.5, zoom)));
    let lift = om <= FLIGHT.liftFrom ? 0 : FLIGHT.liftMax * (om - FLIGHT.liftFrom) / (Math.PI - FLIGHT.liftFrom);
    // never past the camera's farthest distance: the mid-flight distance is √(from·to)·e^lift
    const mid = Math.sqrt(from.dist * to.dist);
    if (Number.isFinite(maxDist)) lift = Math.max(0, Math.min(lift, Math.log(Math.max(maxDist, Math.max(from.dist, to.dist)) / mid)));
    // closer than both ends already? then no pull-back is needed below the higher end
    return { ms, lift };
}

/** Rodrigues: v turned by the rotation (about the centre) that carries unit vector `a` onto unit vector `b` the short way. */
export function turnBy(v, a, b) {
    const k = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const s = Math.hypot(...k), c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (s < 1e-12) return [...v];
    const u = k.map(x => x / s), d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return [v[0] * c + x[0] * s + u[0] * d * (1 - c), v[1] * c + x[1] * s + u[1] * d * (1 - c), v[2] * c + x[2] * s + u[2] * d * (1 - c)];
}

export const ZOOM = Object.freeze({ tauMs: 130, perNotch: 0.16, pole: 0.9995 });   // easing time, ln(distance) per 100 wheel units, how near the pole the anchor may carry the camera

/** One eased step of a zoom in ln(distance): exact exponential, so it lands on its target whatever the frame rate. */
export function zoomStep(dist, target, dtMs, tauMs = ZOOM.tauMs) {
    const k = 1 - Math.exp(-Math.max(0, dtMs) / tauMs), l = Math.log(dist) + (Math.log(target) - Math.log(dist)) * k;
    return Math.abs(Math.log(target) - l) < 1e-4 ? target : Math.exp(l);
}

/**
 * The point of the unit globe under a view ray, or null where the ray misses it. `eye` and `ray` (unit) in world space.
 * (The page's picks use three's Ray; this is the same sphere test for the gate and for the zoom anchor's check.)
 */
export function globePoint(eye, ray) {
    const b = eye[0] * ray[0] + eye[1] * ray[1] + eye[2] * ray[2], c = eye[0] * eye[0] + eye[1] * eye[1] + eye[2] * eye[2] - 1, d = b * b - c;
    if (d < 0) return null;
    const t = -b - Math.sqrt(d); if (t <= 0) return null;
    return [eye[0] + ray[0] * t, eye[1] + ray[1] * t, eye[2] + ray[2] * t];
}

/** Drawing-buffer pixels per radian at the camera, for a vertical field of view in degrees. */
export function pixelScale(bufferHeightPx, fovDeg) {
    return (bufferHeightPx / 2) / Math.tan(fovDeg * D2R / 2);
}

// ── the list ─────────────────────────────────────────────────────────────────
export const WORLD_AREAS = [
    { id: 'north-america', label: 'Alaska & western Canada', countries: ['USA', 'Canada'] },
    { id: 'greenland', label: 'Greenland', countries: ['Greenland'] },
    { id: 'nordic', label: 'Iceland, Scandinavia & Svalbard', countries: ['Iceland', 'Norway', 'Sweden', 'Norway (Svalbard)'] },
    { id: 'alps', label: 'The Alps', countries: ['Switzerland', 'Austria', 'France', 'Italy'] },
    { id: 'central-asia', label: 'Caucasus & Central Asia', countries: ['Russia', 'Kazakhstan', 'Kyrgyzstan', 'Tajikistan', 'China'] },
    { id: 'himalaya', label: 'Himalaya & Karakoram', countries: ['Nepal', 'India', 'Pakistan', 'Bhutan'] },
    { id: 'andes', label: 'The Andes & Patagonia', countries: ['Argentina', 'Bolivia', 'Chile', 'Peru', 'Ecuador', 'Colombia'] },
    { id: 'new-zealand', label: 'New Zealand', countries: ['New Zealand'] },
    { id: 'antarctica', label: 'Antarctica', countries: ['Antarctica'] },
];
export const OTHER_AREA = { id: 'other', label: 'Elsewhere', countries: [] };

export function areaOf(country) {
    return WORLD_AREAS.find(a => a.countries.includes(country)) || OTHER_AREA;
}

export const STATE_ORDER = ['faster', 'slower', 'normal', 'undetectable', 'unknown'];

/** The state a glacier is listed (and drawn) with: its MID-glacier gauge's, from the summary. */
export function midGauge(g) { return (g.gauges || []).find(q => q.id === 'middle') || null; }
export function stateOf(g) { return midGauge(g)?.state ?? 'unknown'; }

export function fmtSpeed(v) {
    return !Number.isFinite(v) ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} km/yr` : `${v.toFixed(0)} m/yr`;
}

/** The latest mid-glacier speed as text — null where the engine says it cannot be resolved. */
export function speedText(g) {
    const m = midGauge(g), s = stateOf(g);
    if (!m || s === 'undetectable' || s === 'unknown' || !Number.isFinite(m.v_latest)) return null;
    return fmtSpeed(m.v_latest);
}

/** One row per glacier, copied from the summary (no arithmetic on the measurements). */
export function overviewRows(summary) {
    return (summary?.glaciers || []).map((g, index) => {
        const m = midGauge(g), state = stateOf(g), area = areaOf(g.country);
        return {
            index, id: g.id, name: g.name, shortName: g.name.replace(/ \(.*\)/, ''), region: g.region, country: g.country, kind: g.kind,
            lat: g.lat, lon: g.lon, area: area.id, areaLabel: area.label,
            state, stateText: m?.text ?? null, speed: speedText(g), vLatest: speedText(g) ? m.v_latest : null,
            latestEnd: m?.latest_end ?? null, asOf: g.as_of ?? summary.as_of, flowlineKm: g.flowline_km,
            massBalance: g.mass_balance ?? null,
        };
    });
}

const byName = (a, b) => a.shortName.localeCompare(b.shortName, 'en', { sensitivity: 'base' });

/**
 * Rows arranged for the list. sort: 'region' (WORLD_AREAS order, names inside),
 * 'speed' (resolved speeds fastest first, then the unresolved by name), 'name'.
 * Returns [{ id, label, rows }] — one unlabeled group for the flat sorts.
 */
export function groupRows(rows, sort = 'region') {
    if (sort === 'name') return [{ id: 'all', label: null, rows: [...rows].sort(byName) }];
    if (sort === 'speed') {
        const fast = rows.filter(r => r.vLatest != null).sort((a, b) => b.vLatest - a.vLatest || byName(a, b));
        const rest = rows.filter(r => r.vLatest == null).sort(byName);
        return [{ id: 'resolved', label: 'Speed resolved from orbit', rows: fast }, { id: 'unresolved', label: 'Too slow for the satellites to resolve, or no recent pairs', rows: rest }].filter(g => g.rows.length);
    }
    const out = [];
    for (const a of [...WORLD_AREAS, OTHER_AREA]) {
        const rs = rows.filter(r => r.area === a.id).sort(byName);
        if (rs.length) out.push({ id: a.id, label: a.label, rows: rs });
    }
    return out;
}

export function stateCounts(rows) {
    const c = Object.fromEntries(STATE_ORDER.map(s => [s, 0]));
    for (const r of rows) c[r.state] = (c[r.state] || 0) + 1;
    return c;
}

/** Great-circle distance in km on the 6371 km sphere (haversine). */
export function distanceKm(lat1, lon1, lat2, lon2) {
    const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** The tracked glacier nearest a point: { row, km } or null. */
export function nearestRow(rows, lat, lon) {
    let best = null;
    for (const r of rows || []) { const km = distanceKm(lat, lon, r.lat, r.lon); if (!best || km < best.km) best = { row: r, km }; }
    return best;
}

/** Mass-balance line for the card, or null. Never bridges a gap: quotes the unbroken run only. */
export function massBalanceText(mb) {
    if (!mb || !Number.isFinite(mb.last)) return null;
    const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(Math.abs(v) >= 10 ? 1 : 2);
    const cum = Number.isFinite(mb.cumulative) && mb.cumulative_since ? ` · ${sign(mb.cumulative)} m w.e. since ${mb.cumulative_since}` : '';
    return `${sign(mb.last)} m w.e. in ${mb.ends}${cum}`;
}
