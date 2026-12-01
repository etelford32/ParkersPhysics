// js/exoplanet/catalog.js — the ONE reader of data/exoplanets/catalog.json (PURE).
//
// The file is baked by scripts/build-exoplanet-catalog.mjs from the Open
// Exoplanet Catalogue and is COLUMNAR ({ columns, rows }) to keep it small.
// This module expands it, converts the catalogue's Jupiter units to the
// kernel's Earth units ONCE (with model.js's ratios, which come from the
// catalogue's own Earth row), and searches it. It estimates nothing: missing
// values stay null and the kernel decides what to model.

import { ME_PER_MJ, RE_PER_RJ } from './model.js';

function expand({ columns, rows }) {
    return rows.map(r => {
        const o = {};
        for (let i = 0; i < columns.length; i++) o[columns[i]] = r[i];
        return o;
    });
}

export function decodeCatalog(json) {
    if (!json || !json.planets || !json.stars) throw new Error('not an exoplanet catalogue');
    const stars = expand(json.stars);
    const planets = expand(json.planets).map((p, i) => ({ ...p, id: i, host: stars[p.star] }));
    const byName = new Map();
    for (const p of planets) {
        byName.set(norm(p.name), p);
        for (const a of p.aliases || []) if (!byName.has(norm(a))) byName.set(norm(a), p);
    }
    const featured = (json.featured || []).map(f => ({ display: f.display, planet: byName.get(norm(f.name)) }))
        .filter(f => f.planet);
    return { source: json.source, stars, planets, featured, byName };
}

export function norm(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[’'`]/g, '').replace(/\s+/g, ' ').trim();
}

export function findPlanet(cat, name) {
    return cat.byName.get(norm(name)) || null;
}

/**
 * Up to `limit` planets matching a query: exact name first, then names that
 * START with it, then names that contain it; ties go to the nearer system.
 */
export function searchPlanets(cat, query, limit = 12) {
    const q = norm(query);
    if (!q) return [];
    const scored = [];
    for (const p of cat.planets) {
        const names = [p.name, ...(p.aliases || [])].map(norm);
        let s = 0;
        for (const n of names) {
            if (n === q) s = Math.max(s, 3);
            else if (n.startsWith(q)) s = Math.max(s, 2);
            else if (n.includes(q)) s = Math.max(s, 1);
        }
        if (s) scored.push({ p, s, d: p.host?.distancePc ?? 1e9 });
    }
    scored.sort((a, b) => b.s - a.s || a.d - b.d || a.p.name.localeCompare(b.p.name));
    return scored.slice(0, limit).map(x => x.p);
}

/** The kernel's inputs for one catalogue planet, in Earth / solar units. */
export function modelInputs(p) {
    const h = p.host || {};
    return {
        planet: {
            massME: p.massMJ > 0 ? p.massMJ * ME_PER_MJ : null,
            radiusRE: p.radiusRJ > 0 ? p.radiusRJ * RE_PER_RJ : null,
            massIsMinimum: p.massType === 'msini',
            aAU: p.semiMajorAU,
            periodDays: p.periodDays,
            e: p.eccentricity,
        },
        star: {
            teffK: h.teffK,
            massSun: h.massSun,
            radiusSun: h.radiusSun,
            ageGyr: h.ageGyr,
        },
    };
}

/** Error bars in Earth units (null when the catalogue gives none). */
export function sizeErrors(p) {
    return {
        massME: p.massErrMJ ? p.massErrMJ.map(v => v * ME_PER_MJ) : null,
        radiusRE: p.radiusErrRJ ? p.radiusErrRJ.map(v => v * RE_PER_RJ) : null,
    };
}
