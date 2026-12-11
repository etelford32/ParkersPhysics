// js/exoplanet/evolution.js — plates that move through time (PURE).
//
// No DOM, no three.js. `node tests/exoplanet-history.mjs` checks it.
//
// The snapshot (geology.js) knows where the plates ARE; this module moves
// them. It carries the geology's STATE — which plate owns each cell, where
// the continental crust is, how old the ocean floor is, how thick the
// mountain belts are — forward in fixed steps, and hands any instant back to
// geology.js `reliefFromState`, so the past is drawn by the same code as the
// present. What happens in one step (`stepPlates`):
//
//   DRIFT — every plate turns rigidly about its own Euler pole by ω·dt. Each
//     cell asks every plate that could reach it "which of your cells lands
//     here?" (a backward, semi-Lagrangian rotation, so nothing is splatted
//     and no holes appear from the grid itself).
//   GAPS ARE RIDGES — a cell no plate reaches has opened between plates: it
//     becomes NEW ocean floor (age dt/2, the step's mean — disclosed), given
//     to the nearest plate, so plates grow at their ridges.
//   OVERLAPS ARE CONVERGENCE — when two plates claim one cell, one goes
//     under: continental crust never sinks (it is too buoyant), so it wins
//     over ocean floor and grows an ARC; two ocean floors: the OLDER, denser
//     one sinks (the younger side grows an arc); two continents COLLIDE —
//     neither sinks, and the crust that would overlap thickens into a range
//     (`OROGEN.buildKmPerMyr`). That is how mountains RISE.
//   MOUNTAINS WEAR DOWN — accumulated thickening relaxes with an e-folding
//     time (`OROGEN.decayMyr`, ~150 Myr — erosion plus the root's isostatic
//     rebound, a single number FROM MEMORY). Old ranges are carried with
//     their plate as they fade.
//   CONTINENTS GROW — arc crust is the seed of continents. The total
//     continental area follows a growth curve (`GROWTH`, the shape is an
//     ASSUMPTION: e-folding 1 Gyr, normalised so TODAY's fraction is the
//     reader's), and the cells with the longest arc history are the ones
//     promoted. So WHERE continents grow emerges from the plates; HOW MUCH
//     is the curve's.
//   COHESION — a lone continental cell folds back into the ocean floor and a
//     hole walled in by continent fills (a majority rule on the 8 neighbours):
//     continental crust is a raft, not grains.
//   PLATES REORGANISE — rigid plates on fixed poles cannot run forever; every
//     150–300 Myr (seeded) the boundaries are redrawn with new poles (a
//     Wilson cycle). New boundaries prefer ocean floor — continental crust
//     costs `REORG.continentalCost`× more to cross — so continents mostly
//     ride whole, and sometimes rift.
//
// It is a KINEMATIC model: plates move because they are told to, not
// because slabs pull them; nothing here knows mantle convection. Speeds are
// the snapshot's (1–10 cm/yr), continent-heavy plates move slower.

import { rng, makeNoise, rotate, floodPlates, plateRoughness, cellOfGrid } from './geology.js';

export const OROGEN = { buildKmPerMyr: 1.2, maxKm: 40, decayMyr: 150 };
export const GROWTH = { tauGyr: 1, startFraction: 0.04 };
export const REORG = { minMyr: 150, maxMyr: 300, continentalCost: 3 };
export const SOURCES = {
    orogen: { cite: 'orogenic roots relax over ~10⁸ yr (erosion + isostatic rebound) — a single e-folding time written from memory', verified: false },
    growth: { cite: 'continental growth curves are debated (Hawkesworth & Kemp 2006; Dhuime et al. 2012); the shape here is an assumption', verified: false },
    reorg: { cite: 'plate reorganisations every ~10⁸ yr, supercontinent cycles ~400–600 Myr — schematic', verified: false },
};

function rotMatrix(axis, angle) {
    const [x, y, z] = axis, c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    return [
        t * x * x + c, t * x * y - s * z, t * x * z + s * y,
        t * x * y + s * z, t * y * y + c, t * y * z - s * x,
        t * x * z - s * y, t * y * z + s * x, t * z * z + c,
    ];
}

/** The fraction of TODAY's continental area present at age t (Gyr), 1 at tNow. */
export function growthFraction(tGyr, tNowGyr) {
    const f = t => 1 - Math.exp(-Math.max(t, 0) / GROWTH.tauGyr);
    const g = f(tGyr) / f(tNowGyr);
    return Math.min(1, Math.max(GROWTH.startFraction, g));
}

/** Plate speeds: the snapshot's, slowed by the plate's continental share. */
function setSpeeds(plates, plate, continental, grid, R) {
    const area = new Float64Array(plates.length), cont = new Float64Array(plates.length);
    for (let k = 0; k < grid.n; k++) { const a = grid.area[(k / grid.width) | 0]; area[plate[k]] += a; if (continental[k]) cont[plate[k]] += a; }
    for (const p of plates) {
        const share = area[p.id] > 0 ? cont[p.id] / area[p.id] : 0;
        p.area = area[p.id];
        p.speedCm = p.baseSpeedCm * (1 - 0.6 * share);
        p.omega = p.speedCm / (R * 1e5);
    }
}

/**
 * Start a history from the snapshot's first state (geology.js
 * `initialState`, built with the starting continental fraction).
 */
export function startHistory(st, { ageMyr = null } = {}) {
    const { grid } = st;
    const n = grid.n;
    const plates = st.plates.map(p => ({ ...p, pole: [...p.pole], baseSpeedCm: p.speedCm }));
    const plate = Uint8Array.from(st.plate);
    const continental = Uint8Array.from(st.continental);
    const age = new Float32Array(n);
    if (ageMyr) for (let k = 0; k < n; k++) age[k] = continental[k] ? 0 : ageMyr[k];
    const s = { st, grid, R: st.R, plates, plate, continental, age, orogen: new Float32Array(n), arc: new Float32Array(n),
        tMyr: 0, epoch: 0, nextReorgMyr: 0, rand: rng(st.seed + 33.3), stats: { collisions: 0, subducted: 0, created: 0, reorgs: 0 } };
    s.nextReorgMyr = REORG.minMyr + (REORG.maxMyr - REORG.minMyr) * s.rand();
    setSpeeds(plates, plate, continental, grid, st.R);
    return s;
}

/** Redraw the plate boundaries (new seeds, poles, speeds); crust is kept. */
export function reorganise(s) {
    const { grid, plates, continental, rand } = s;
    s.epoch++;
    const N = makeNoise(s.st.seed + 101 * s.epoch);
    const rough = plateRoughness(grid, N);
    for (let k = 0; k < grid.n; k++) if (continental[k]) rough[k] *= REORG.continentalCost;
    const newPlates = plates.map((p, id) => {
        const z = 2 * rand() - 1, th = 2 * Math.PI * rand(), r = Math.sqrt(1 - z * z);
        const pz = 2 * rand() - 1, pth = 2 * Math.PI * rand(), ps = Math.sqrt(1 - pz * pz);
        return { id, seedCell: cellOfGrid(grid, r * Math.cos(th), z, r * Math.sin(th)), growth: 0.55 + 0.9 * rand(),
            pole: [ps * Math.cos(pth), pz, ps * Math.sin(pth)], baseSpeedCm: 1 + 9 * rand(), continentBias: p.continentBias };
    });
    const plate = new Int32Array(grid.n).fill(-1);
    floodPlates(grid, newPlates, rough, plate);
    s.plates = newPlates;
    s.plate = Uint8Array.from(plate);
    setSpeeds(newPlates, s.plate, continental, grid, s.R);
    s.stats.reorgs++;
    s.nextReorgMyr = s.tMyr + REORG.minMyr + (REORG.maxMyr - REORG.minMyr) * rand();
}

/**
 * Advance the state by dtMyr. `targetFraction` is the continental area the
 * growth curve wants at the new time (share of the sphere).
 */
export function stepPlates(s, dtMyr, { targetFraction = null } = {}) {
    const { grid, plates } = s;
    const { n, xyz, nb, area, width } = grid;
    const oldPlate = s.plate, oldCont = s.continental, oldAge = s.age, oldOro = s.orogen, oldArc = s.arc;
    const plate = new Uint8Array(n).fill(255), continental = new Uint8Array(n);
    const age = new Float32Array(n), orogen = new Float32Array(n), arc = new Float32Array(n);
    // per-plate inverse rotation and a bounding cap (centre + angular radius)
    const inv = plates.map(p => rotMatrix(p.pole, -p.omega * dtMyr * 1e6));
    const caps = plates.map(() => ({ c: [0, 0, 0], cos: 1 }));
    for (let k = 0; k < n; k++) { const c = caps[oldPlate[k]].c; c[0] += xyz[3 * k]; c[1] += xyz[3 * k + 1]; c[2] += xyz[3 * k + 2]; }
    for (const cp of caps) { const l = Math.hypot(...cp.c) || 1; cp.c = cp.c.map(v => v / l); }
    for (let k = 0; k < n; k++) {
        const cp = caps[oldPlate[k]];
        const d = xyz[3 * k] * cp.c[0] + xyz[3 * k + 1] * cp.c[1] + xyz[3 * k + 2] * cp.c[2];
        if (d < cp.cos) cp.cos = d;
    }
    // the cap after the plate's own rotation, widened by the move and a cell
    const fwd = plates.map((p, i) => {
        const c = rotate(caps[i].c, p.pole, p.omega * dtMyr * 1e6);
        const ang = Math.acos(Math.max(-1, Math.min(1, caps[i].cos))) + 2 * Math.PI / width * 1.5;
        return { c, cos: ang >= Math.PI ? -2 : Math.cos(ang) };
    });
    const loss = { subducted: 0, collided: 0, created: 0 };
    const cand = [];
    for (let k = 0; k < n; k++) {
        const x = xyz[3 * k], y = xyz[3 * k + 1], z = xyz[3 * k + 2];
        cand.length = 0;
        for (let p = 0; p < plates.length; p++) {
            const f = fwd[p];
            if (x * f.c[0] + y * f.c[1] + z * f.c[2] < f.cos) continue;
            const m = inv[p];
            const sx = m[0] * x + m[1] * y + m[2] * z, sy = m[3] * x + m[4] * y + m[5] * z, sz = m[6] * x + m[7] * y + m[8] * z;
            const c = cellOfGrid(grid, sx, sy, sz);
            if (oldPlate[c] === p) cand.push(c);
        }
        if (!cand.length) continue;                                  // a gap: filled below
        let w = cand[0];
        if (cand.length > 1) {
            // who stays on top: continents never sink; between ocean floors the younger stays up
            let bothCont = 0;
            for (let i = 1; i < cand.length; i++) {
                const a = cand[i];
                const ca = oldCont[a], cw = oldCont[w];
                if (ca && cw) { bothCont++; if (oldOro[a] > oldOro[w]) w = a; }
                else if (ca && !cw) w = a;
                else if (!ca && !cw && oldAge[a] < oldAge[w]) w = a;
            }
            if (bothCont) { orogen[k] = OROGEN.buildKmPerMyr * dtMyr; loss.collided++; }
            else { arc[k] = dtMyr; loss.subducted += cand.length - 1; }
        }
        plate[k] = oldPlate[w];
        continental[k] = oldCont[w];
        age[k] = oldCont[w] ? 0 : oldAge[w] + dtMyr;
        orogen[k] += oldOro[w];
        arc[k] += oldArc[w];
    }
    // gaps: new ocean floor, given to the nearest plate (breadth-first)
    let frontier = [];
    for (let k = 0; k < n; k++) if (plate[k] !== 255) frontier.push(k);
    while (frontier.length) {
        const next = [];
        for (const k of frontier) for (let m = 0; m < 8; m++) {
            const q = nb[8 * k + m];
            if (q < 0 || plate[q] !== 255) continue;
            plate[q] = plate[k]; age[q] = dtMyr / 2; loss.created++; next.push(q);
        }
        frontier = next;
    }
    // mountains wear down; the belt is capped
    const decay = Math.exp(-dtMyr / OROGEN.decayMyr);
    for (let k = 0; k < n; k++) orogen[k] = Math.min(OROGEN.maxKm, orogen[k] * decay);
    // COHESION: continental crust is one buoyant raft, not loose grains — a
    // lone continental cell (≤ 1 continental neighbour) is folded back into
    // the ocean floor and an ocean cell walled in by continent (≥ 6 of 8) is
    // filled. Without it the arc promotion leaves a salt-and-pepper crust
    // (seen on the first renders). The growth curve below restores the area.
    {
        const flip = [];
        for (let k = 0; k < n; k++) {
            let c = 0, m8 = 0;
            for (let m = 0; m < 8; m++) { const q = nb[8 * k + m]; if (q < 0) continue; m8++; c += continental[q]; }
            if (continental[k] && c <= 1) flip.push(k);
            else if (!continental[k] && c >= 6 && m8 >= 6) flip.push(k);
        }
        for (const k of flip) { continental[k] ^= 1; age[k] = 0; if (!continental[k]) orogen[k] = 0; }
    }
    // continents grow at arcs toward the curve
    if (targetFraction != null) {
        let contA = 0, tot = 0;
        for (let k = 0; k < n; k++) { const a = area[(k / width) | 0]; tot += a; if (continental[k]) contA += a; }
        let deficit = targetFraction * tot - contA;
        if (deficit > 0) {
            const idx = [];
            // arcs that are already against a continent accrete first (terranes dock onto margins)
            const touch = k => { let c = 0; for (let m = 0; m < 8; m++) { const q = nb[8 * k + m]; if (q >= 0) c += continental[q]; } return c; };
            const score = new Map();
            for (let k = 0; k < n; k++) if (!continental[k] && arc[k] > 0) { idx.push(k); score.set(k, arc[k] + 40 * touch(k)); }
            idx.sort((a, b) => score.get(b) - score.get(a));
            for (const k of idx) { if (deficit <= 0) break; continental[k] = 1; age[k] = 0; deficit -= area[(k / width) | 0]; }
            if (deficit > 0) {
                // no arc left to promote: oceanic cells beside continents (accreted margins), oldest first
                const edge = [];
                for (let k = 0; k < n; k++) if (!continental[k]) for (let m = 0; m < 8; m++) { const q = nb[8 * k + m]; if (q >= 0 && continental[q]) { edge.push(k); break; } }
                edge.sort((a, b) => age[b] - age[a]);
                for (const k of edge) { if (deficit <= 0) break; continental[k] = 1; age[k] = 0; deficit -= area[(k / width) | 0]; }
            }
        }
    }
    Object.assign(s, { plate, continental, age, orogen, arc });
    s.tMyr += dtMyr;
    s.stats.collisions += loss.collided; s.stats.subducted += loss.subducted; s.stats.created += loss.created;
    setSpeeds(plates, plate, continental, grid, s.R);
    if (s.tMyr >= s.nextReorgMyr) reorganise(s);
    return loss;
}

/** A compact copy of the state (for a time-line of snapshots). */
export function snapshotOf(s) {
    return {
        tMyr: s.tMyr,
        plates: s.plates.map(p => ({ id: p.id, pole: [...p.pole], omega: p.omega, speedCm: p.speedCm, continentBias: p.continentBias, seedCell: p.seedCell, growth: p.growth })),
        plate: Uint8Array.from(s.plate), continental: Uint8Array.from(s.continental),
        age: Float32Array.from(s.age), orogen: Float32Array.from(s.orogen),
    };
}

/** Rebuild a geology state (for geology.js `reliefFromState`) from a snapshot. */
export function stateFromSnapshot(st0, snap) {
    const area = st0.grid.area, w = st0.grid.width;
    let contA = 0, tot = 0;
    for (let k = 0; k < snap.plate.length; k++) { const a = area[(k / w) | 0]; tot += a; if (snap.continental[k]) contA += a; }
    return {
        ...st0, t0: undefined,
        plates: snap.plates.map(p => ({ ...p, area: 0 })),
        plate: snap.plate, nPlates: snap.plates.length,
        continental: snap.continental, fc: contA / tot,
        carried: { age: snap.age, orogen: snap.orogen },
    };
}

/** Area share of continental crust. */
export function continentalShare(s) {
    const { area, width } = s.grid;
    let c = 0, t = 0;
    for (let k = 0; k < s.continental.length; k++) { const a = area[(k / width) | 0]; t += a; if (s.continental[k]) c += a; }
    return c / t;
}
