/**
 * station-traffic.js — who is arriving at, docked to and leaving the ISS and
 * Tiangong, read from the public element sets alone.  PURE: no DOM, no fetch,
 * no ambient time; the propagator is injected.
 *
 * WHAT IT CAN AND CANNOT KNOW
 * ───────────────────────────
 * The input is CelesTrak's `stations` group (mean elements, one set per
 * catalogued object).  Nothing in it says "docked", "port", "burn planned" or
 * "crew aboard".  Every status here is therefore a statement about GEOMETRY:
 *
 *   at-station   within CLASSIFY.atStationKm of the station's own position and
 *                in its plane — docked, berthed or in close formation.  Mean
 *                elements cannot tell those apart, and the page says so.
 *   approaching  in the station's plane and CLOSING in phase, so that coasting
 *                (no burns) it would reach the station's phase within
 *                CLASSIFY.approachDays.  A real rendezvous is a planned
 *                sequence of burns: the ETA is a coasting estimate.
 *   departing    in the plane, OPENING in phase, still within
 *                CLASSIFY.departPhaseDeg of the station.
 *   phasing      in the plane, neither of the above (far away in phase, or a
 *                drift so slow it will take longer than the horizon).
 *   reentering   perigee below CLASSIFY.reentryPerigeeKm, wherever it is.
 *   elsewhere    not in either station's plane — a free-flying mission.
 *
 * Phase is the angle from the station to the vehicle measured along the
 * STATION's orbit (positive = vehicle ahead).  It changes at the difference of
 * the two mean motions, so "closing" is sign(phase) ≠ sign(n_v − n_s) — a
 * lower (faster) vehicle behind the station is catching up; a higher one ahead
 * is being caught.  Both are closing, both are physics, neither knows intent.
 *
 * The relative position is in the station's LVLH frame: R̂ radial (up),
 * Î in-track (ĥ × R̂, the direction of motion for a circular orbit) and ĥ the
 * orbit normal.  Velocity comes from a central difference of the injected
 * propagator (±0.5 s), so a positions-only propagator is enough.
 *
 * THE THRESHOLDS ARE CHOSEN; ONE REAL SNAPSHOT HAS BEEN MEASURED
 * (`CLASSIFY.verified: false`).  CelesTrak's `stations` group of 2026-12-21
 * (17 objects): every vehicle docked at the ISS (Soyuz MS-29, Progress MS-34/
 * 35/36, Crew Dragon 13, Cygnus NG-25) carries the ISS's OWN element set —
 * same epoch, same numbers — so its range is exactly 0; Tianzhou-10 and
 * Shenzhou-24 share one set 15 h older than Tianhe's and sit 0.82 km from it.
 * So "docked" in the catalogue mostly means "given the station's elements",
 * which `sharedElements` reports as a fact.  30 km / 0.6° are far wider than
 * that scatter; they are kept wide for vehicles in free flight near the
 * station, which this snapshot did not contain.  Re-measure on a day with a
 * vehicle arriving or leaving before tightening anything.
 *
 * Name recognition is a CANDIDATE LIST (CelesTrak's object names are written
 * by the 18th SDS and are not a published schema).  A name the list misses is
 * still classified by geometry and reported in `unrecognised`, never dropped.
 */

export const MU_KM3_S2 = 398600.8;      // WGS-72, the constant SGP4 elements are fitted with
export const R_EQ_KM = 6378.135;        // WGS-72 equatorial radius (orbit height = a − R_eq)

export const CLASSIFY = Object.freeze({
    atStationKm:       30,     // range at or under which a vehicle is "with the station"
    planeTolDeg:       0.6,    // orbit-normal angle under which two orbits share a plane
    approachDays:      3,      // coasting ETA horizon for "approaching"
    departPhaseDeg:    60,     // opening and within this phase ⇒ "departing"
    reentryPerigeeKm:  160,    // perigee below this ⇒ "reentering"
    staleDays:         3,      // element set older than this is flagged
    verified:          false,
});

export const STATUS = Object.freeze({
    'at-station':  { label: 'At the station',  note: 'Docked, berthed or in close formation — elements cannot tell which.' },
    'approaching': { label: 'Approaching',     note: 'In the station’s plane and closing in phase.' },
    'departing':   { label: 'Departing',       note: 'In the station’s plane and opening in phase.' },
    'phasing':     { label: 'In the plane',    note: 'In the station’s plane, not near it in phase.' },
    'reentering':  { label: 'Re-entering',     note: 'Perigee low enough that the air will take it within days.' },
    'elsewhere':   { label: 'Elsewhere',       note: 'Not in either station’s plane.' },
});

export const STATIONS = Object.freeze([
    Object.freeze({ id: 'iss', label: 'ISS', name: 'International Space Station', norad: 25544,
        names: [/^ISS \(ZARYA\)$/i], modulePrefix: /^ISS \(/i,
        // Modules CelesTrak names WITHOUT the station prefix (measured 2026-12-21:
        // "POISK" is the MRM-2 module, listed beside "ISS (NAUKA)").
        moduleNames: [/^POISK$/i] }),
    Object.freeze({ id: 'css', label: 'Tiangong', name: 'Tiangong (China Space Station)', norad: 48274,
        names: [/^CSS \(TIANHE\)$/i], modulePrefix: /^CSS \(/i, moduleNames: [] }),
]);

/** Visiting-vehicle families.  ORDER MATTERS: crew Dragon before Dragon. */
export const VEHICLE_FAMILIES = Object.freeze([
    { id: 'crew-dragon',  label: 'Crew Dragon',  role: 'crew',  operator: 'SpaceX',     home: 'iss',
      names: [/^CREW DRAGON\b/i, /^DRAGON\b.*\bCREW\b/i, /^SPX-CREW/i] },
    { id: 'cargo-dragon', label: 'Cargo Dragon', role: 'cargo', operator: 'SpaceX',     home: 'iss',
      names: [/^DRAGON\b/i, /^CRS-\d+/i, /^SPX-\d+/i] },
    { id: 'starliner',    label: 'Starliner',    role: 'crew',  operator: 'Boeing',     home: 'iss',
      names: [/^STARLINER\b/i, /^CST-100\b/i, /^BOE-?(OFT|CFT)/i] },
    { id: 'cygnus',       label: 'Cygnus',       role: 'cargo', operator: 'Northrop Grumman', home: 'iss',
      names: [/^CYGNUS\b/i, /^NG-\d+/i] },
    { id: 'htv-x',        label: 'HTV-X',        role: 'cargo', operator: 'JAXA',       home: 'iss',
      names: [/^HTV-?X/i] },
    { id: 'dream-chaser', label: 'Dream Chaser', role: 'cargo', operator: 'Sierra Space', home: 'iss',
      names: [/^DREAM CHASER\b/i, /^TENACITY\b/i] },
    { id: 'soyuz',        label: 'Soyuz',        role: 'crew',  operator: 'Roscosmos',  home: 'iss',
      names: [/^SOYUZ[- ]?MS/i, /^SOYUZ\b/i] },
    { id: 'progress',     label: 'Progress',     role: 'cargo', operator: 'Roscosmos',  home: 'iss',
      names: [/^PROGRESS[- ]?MS/i, /^PROGRESS\b/i] },
    // A Shenzhou leaves its ORBITAL MODULE in orbit when it comes home
    // ("SZ-21 MODULE", measured 2026-12-21) — a discarded part, not a
    // spacecraft.  Before the Shenzhou pattern, which would take it.
    { id: 'shenzhou-om',  label: 'Shenzhou orbital module', role: 'left in orbit', operator: 'CMSA', home: 'css',
      names: [/^(SHENZHOU|SZ)-?\s*\d+\b.*\bMODULE\b/i] },
    { id: 'shenzhou',     label: 'Shenzhou',     role: 'crew',  operator: 'CMSA',       home: 'css',
      names: [/^SHENZHOU\b/i, /^SZ-\d+/i] },
    { id: 'tianzhou',     label: 'Tianzhou',     role: 'cargo', operator: 'CMSA',       home: 'css',
      names: [/^TIANZHOU\b/i, /^TZ-\d+/i] },
].map(Object.freeze));

// ── vectors ─────────────────────────────────────────────────────────────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };
const DEG = 180 / Math.PI;

/** Mean semi-major axis (km) from a mean motion in rev/day. */
export function semiMajorAxisKm(revPerDay) {
    const n = revPerDay * 2 * Math.PI / 86400;
    return Math.cbrt(MU_KM3_S2 / (n * n));
}

/** Which station a record IS (by NORAD id first, then by name), or null. */
export function stationOf(rec) {
    for (const s of STATIONS) {
        if (Number(rec?.norad_id) === s.norad) return s;
    }
    const name = String(rec?.name ?? '').trim();
    for (const s of STATIONS) if (s.names.some((re) => re.test(name))) return s;
    return null;
}

/**
 * What a name says the object is: a vehicle family, a station module, or
 * 'other'.  Station core records are handled by stationOf, not here.
 */
export function classifyName(name) {
    const n = String(name ?? '').trim();
    for (const s of STATIONS) {
        if ((s.modulePrefix.test(n) || s.moduleNames.some((re) => re.test(n)))
            && !/\bDEB\b|\bOBJECT\b/i.test(n)) {
            return { kind: 'module', station: s.id, family: null };
        }
    }
    for (const f of VEHICLE_FAMILIES) {
        if (f.names.some((re) => re.test(n))) return { kind: 'vehicle', station: f.home, family: f };
    }
    return { kind: 'other', station: null, family: null };
}

/** Position + velocity at an instant through a positions-only propagator. */
export function stateAt(positionAt, rec, ms) {
    const r = positionAt(rec, ms);
    const rp = positionAt(rec, ms + 500);
    const rm = positionAt(rec, ms - 500);
    if (!isVec(r) || !isVec(rp) || !isVec(rm)) return null;
    return { r, v: [(rp[0] - rm[0]), (rp[1] - rm[1]), (rp[2] - rm[2])] };   // km/s (Δt = 1 s)
}
function isVec(a) { return Array.isArray(a) && a.length >= 3 && a.every((x) => Number.isFinite(x)); }

/**
 * The vehicle relative to the station: LVLH components (km), range, range
 * rate (km/s, + = opening), the angle between the orbit planes and the phase.
 */
export function relativeState(station, vehicle) {
    const R = unit(station.r);
    const H = unit(cross(station.r, station.v));
    const I = cross(H, R);
    const d = sub(vehicle.r, station.r);
    const dv = sub(vehicle.v, station.v);
    const range = norm(d);
    const hv = cross(vehicle.r, vehicle.v);
    const planeDeg = Math.atan2(norm(cross(H, hv)), dot(H, hv)) * DEG;
    const phaseDeg = Math.atan2(dot(cross(station.r, vehicle.r), H), dot(station.r, vehicle.r)) * DEG;
    return {
        radialKm: dot(d, R),
        inTrackKm: dot(d, I),
        crossKm: dot(d, H),
        rangeKm: range,
        rangeRateKmS: range > 0 ? dot(d, dv) / range : 0,
        planeDeg,
        phaseDeg,
    };
}

/**
 * Status of one vehicle relative to one station.  `rel` from relativeState;
 * mean motions (rev/day) from the element sets.
 */
export function classifyGeometry(rel, { nVehicle, nStation, perigeeKm }, C = CLASSIFY) {
    const phaseRateDegDay = (nVehicle - nStation) * 360;
    let status, etaDays = null;
    if (Number.isFinite(perigeeKm) && perigeeKm < C.reentryPerigeeKm) status = 'reentering';
    else if (!(rel.planeDeg <= C.planeTolDeg)) status = 'elsewhere';
    else if (rel.rangeKm <= C.atStationKm) status = 'at-station';
    else {
        const closing = rel.phaseDeg * phaseRateDegDay < 0;
        if (closing) {
            etaDays = -rel.phaseDeg / phaseRateDegDay;
            status = etaDays <= C.approachDays ? 'approaching' : 'phasing';
        } else {
            status = Math.abs(rel.phaseDeg) <= C.departPhaseDeg ? 'departing' : 'phasing';
        }
    }
    return { status, etaDays, phaseRateDegDay };
}

/**
 * Coasting range history/forecast between a vehicle and a station: SGP4 on
 * both element sets, no burns.  Returns {t (ms), rangeKm}[] and the closest
 * approach (refined between samples on range²).
 */
export function rangeTrack(positionAt, stationRec, vehicleRec, t0Ms, hours = 48, stepMin = 2) {
    const pts = [];
    const n = Math.round(hours * 60 / stepMin);
    for (let i = 0; i <= n; i++) {
        const t = t0Ms + i * stepMin * 60000;
        const a = positionAt(stationRec, t), b = positionAt(vehicleRec, t);
        pts.push({ t, rangeKm: isVec(a) && isVec(b) ? norm(sub(b, a)) : null });
    }
    // The parabola is fitted to RANGE SQUARED: |d|² is smooth through a close
    // pass (exactly quadratic for straight-line relative motion) while |d|
    // has a V-shaped minimum that a parabola through it overshoots.
    let best = null;
    for (let i = 1; i < pts.length - 1; i++) {
        const [a, b, c] = [pts[i - 1].rangeKm, pts[i].rangeKm, pts[i + 1].rangeKm];
        if (a == null || b == null || c == null || !(b <= a && b <= c)) continue;
        const [p, q, r] = [a * a, b * b, c * c];
        const den = p - 2 * q + r;
        const off = den > 0 ? Math.max(-1, Math.min(1, 0.5 * (p - r) / den)) : 0;
        const val = Math.sqrt(Math.max(0, q - 0.25 * (p - r) * off));
        if (!best || val < best.rangeKm) best = { t: pts[i].t + off * stepMin * 60000, rangeKm: val, edge: null };
    }
    // A pair that only opens (or only closes) has no interior minimum: the
    // closest point in the window is an END, and it says which.
    for (const [i, edge] of [[0, 'start'], [pts.length - 1, 'end']]) {
        const p = pts[i];
        if (p && p.rangeKm != null && (!best || p.rangeKm < best.rangeKm)) best = { t: p.t, rangeKm: p.rangeKm, edge };
    }
    return { points: pts, closest: best };
}

/**
 * The whole picture at one instant.
 *   records     normalized OMM records (api/_lib/omm.js shape)
 *   nowMs       the instant
 *   positionAt  (rec, ms) → [x,y,z] km TEME, or null
 */
const ELEMENT_KEYS = ['epoch_ms', 'mean_motion', 'eccentricity', 'inclination', 'raan', 'arg_perigee', 'mean_anomaly'];

/** True when two records carry the same element set (same epoch and elements). */
export function sameElements(a, b) {
    if (!a || !b) return false;
    return ELEMENT_KEYS.every((k) => Number.isFinite(a[k]) && a[k] === b[k]);
}

export function trafficSnapshot(records, nowMs, positionAt, C = CLASSIFY) {
    const recs = Array.isArray(records) ? records : [];
    const stations = [];
    for (const def of STATIONS) {
        const rec = recs.find((r) => stationOf(r) === def);
        if (!rec) { stations.push({ ...pick(def), rec: null, state: null, visitors: [], modules: [] }); continue; }
        const state = stateAt(positionAt, rec, nowMs);
        stations.push({
            ...pick(def), rec, state,
            orbitHeightKm: semiMajorAxisKm(rec.mean_motion) - R_EQ_KM,
            ageDays: ageOf(rec, nowMs),
            visitors: [], modules: [],
        });
    }
    const elsewhere = [];
    const unrecognised = [];
    let otherCount = 0;

    for (const rec of recs) {
        if (stationOf(rec)) continue;
        const id = classifyName(rec.name);
        if (id.kind === 'module') {
            const st = stations.find((s) => s.id === id.station);
            if (st) st.modules.push(rec.name);
            continue;
        }
        const state = stateAt(positionAt, rec, nowMs);
        if (!state) continue;

        // Compare against every station with a state; keep the best match:
        // a shared plane beats none, then the nearer range.
        let best = null;
        for (const st of stations) {
            if (!st.state) continue;
            const rel = relativeState(st.state, state);
            const geo = classifyGeometry(rel, {
                nVehicle: rec.mean_motion, nStation: st.rec.mean_motion, perigeeKm: rec.perigee_km,
            }, C);
            const inPlane = rel.planeDeg <= C.planeTolDeg;
            if (!best || (inPlane && !best.inPlane) || (inPlane === best.inPlane && rel.rangeKm < best.rel.rangeKm)) {
                best = { st, rel, geo, inPlane };
            }
        }
        if (!best) continue;
        const ageDays = ageOf(rec, nowMs);
        const row = {
            name: rec.name,
            norad: rec.norad_id,
            family: id.family ? { id: id.family.id, label: id.family.label, role: id.family.role, operator: id.family.operator } : null,
            station: best.inPlane ? best.st.id : null,
            status: best.geo.status,
            etaDays: best.geo.etaDays,
            phaseRateDegDay: best.geo.phaseRateDegDay,
            ...best.rel,
            dOrbitHeightKm: semiMajorAxisKm(rec.mean_motion) - semiMajorAxisKm(best.st.rec.mean_motion),
            perigeeKm: rec.perigee_km ?? null,
            apogeeKm: rec.apogee_km ?? null,
            ageDays,
            stale: ageDays > C.staleDays,
            // A docked vehicle whose set is OLDER than the station's may be a
            // copy of an earlier station set, or simply not refitted since.
            olderThanStation: ageDays - (best.st.ageDays ?? 0) > 1,
            // The catalogue gave this object the station's OWN element set
            // (what CelesTrak does for docked vehicles — measured 2026-12-21).
            sharedElements: sameElements(rec, best.st.rec),
            rec,
        };
        if (id.kind === 'vehicle') {
            if (best.inPlane || row.status === 'reentering') best.st.visitors.push(row);
            else elsewhere.push(row);
        } else {
            otherCount++;
            // An unnamed object at, or moving near, a station is worth seeing.
            if (best.inPlane && ['at-station', 'approaching', 'departing'].includes(row.status)) {
                best.st.visitors.push(row);
                unrecognised.push(rec.name);
            }
        }
    }
    const order = ['at-station', 'approaching', 'departing', 'reentering', 'phasing', 'elsewhere'];
    for (const st of stations) {
        st.visitors.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.rangeKm - b.rangeKm);
    }
    return { nowMs, stations, elsewhere, otherCount, unrecognised };
}

function pick(def) { return { id: def.id, label: def.label, name: def.name, norad: def.norad }; }
function ageOf(rec, nowMs) {
    const ep = Number.isFinite(rec?.epoch_ms) ? rec.epoch_ms : Date.parse(rec?.epoch);
    return Number.isFinite(ep) ? (nowMs - ep) / 86400000 : NaN;
}

/** Human-readable ETA ("3 h 20 min", "1.6 days"). */
export function formatEta(days) {
    if (!Number.isFinite(days)) return '—';
    const h = days * 24;
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
    if (h < 48) { const H = Math.floor(h); const M = Math.round((h - H) * 60); return M ? `${H} h ${M} min` : `${H} h`; }
    return `${days.toFixed(1)} days`;
}

/** Range with a sensible unit. */
export function formatRange(km) {
    if (!Number.isFinite(km)) return '—';
    if (km < 1) return `${Math.round(km * 1000)} m`;
    if (km < 100) return `${km.toFixed(1)} km`;
    return `${Math.round(km).toLocaleString('en-US')} km`;
}
