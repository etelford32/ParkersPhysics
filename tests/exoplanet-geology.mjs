// tests/exoplanet-geology.mjs — the Exoplanet Simulator's procedural geology (js/exoplanet/geology.js)
//
//   node tests/exoplanet-geology.mjs
//
// The surface is INVENTED from a seed, so nothing here checks a planet against
// an observation. What is checked is that the processes are the processes:
// identities (plate kinematics, Airy isostasy, the water load, sea level from
// the inventory, mass conservation in erosion, the lapse rate keeping the
// climate's mean), the emergent shapes they must produce (hotspot chains
// downstream of the plume, a bimodal hypsometry only where there are two
// kinds of crust, ridges shallower than old floor, trenches deepest), and a
// negative control for each that puts the wrong rule back and must fail.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../js/exoplanet/geology.js';
import * as M from '../js/exoplanet/model.js';
import { subsidenceDepth } from '../js/seafloor/age.js';

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);
const W = 180, H = 90;
const earthLike = seed => G.buildGeology({ seed, gravity: 9.80665, radiusEarth: 1, regime: 'mobile', gelM: G.EARTH_GEL_M, runoffAt: la => (Math.abs(la) < 1.1 ? 1 : 0), width: W, height: H });

console.log('exoplanet-geology');

t('plate velocity is ω × r: full speed 90° from the pole, zero at it', () => {
    const pole = [0, 1, 0], R = 6371, v = 5;                  // 5 cm/yr at the equator
    const omega = v / (R * 1e5);
    const eq = G.plateVelocity(pole, omega, [1, 0, 0], R);
    close(Math.hypot(...eq), v, 1e-12, 'equator speed');
    close(Math.hypot(...G.plateVelocity(pole, omega, [0, 1, 0], R)), 0, 1e-15, 'pole speed');
    close(eq[0] * 1 + eq[1] * 0 + eq[2] * 0, 0, 1e-15, 'tangent to the sphere');
});

t('boundaries: approach, separation and shear, and n flips the sense (negative control)', () => {
    const n = [0, 0, 1];
    assert.equal(G.classifyBoundary([0, 0, 3], [0, 0, -2], n).kind, 'convergent');
    assert.equal(G.classifyBoundary([0, 0, -3], [0, 0, 2], n).kind, 'divergent');
    assert.equal(G.classifyBoundary([4, 0, 0], [-4, 0, 0], n).kind, 'transform');
    const c = G.classifyBoundary([1, 0, 3], [0, 0, -2], n);
    close(c.approach, 5, 1e-12, 'approach rate'); close(c.shear, 1, 1e-12, 'shear rate');
    // control: the normal pointing the wrong way reads a collision as a ridge
    assert.equal(G.classifyBoundary([0, 0, 3], [0, 0, -2], [0, 0, -1]).kind, 'divergent');
});

t('Airy isostasy and the water load reproduce the closed-form continental freeboard', () => {
    const D = G.DENSITY, C = G.CRUST_KM;
    // a continent and a mature ocean floor, dry, relative to a ridge crest
    const cont = G.oceanFloorDryKm(1000) + G.airyHeightKm(C.continental, D.continental) - G.airyHeightKm(C.oceanic, D.oceanic);
    const oldDry = G.oceanFloorDryKm(1000);
    // flood the old floor to its GDH1 (water-loaded) depth
    const wOld = subsidenceDepth(1000) / 1000;
    const sea = oldDry + wOld / G.WATER_LOAD_FACTOR;
    const freeboard = cont - sea;
    // equal mass in a continental column and a water-loaded ocean column
    const closed = (C.continental * (D.mantle - D.continental) - wOld * (D.mantle - D.water) - C.oceanic * (D.mantle - D.oceanic)) / D.mantle;
    close(freeboard, closed, 1e-12, 'continent above sea level');
    assert.ok(freeboard > 0.3 && freeboard < 1.2, `Earth-like freeboard ${freeboard} km`);
});

t('the water load turns the dry floor back into GDH1 depths at every age', () => {
    const sea = 2.6 / G.WATER_LOAD_FACTOR;          // the crest (dry 0) sits 2.6 km under water
    for (const age of [0, 5, 20, 50, 120]) close((sea - G.oceanFloorDryKm(age)) * G.WATER_LOAD_FACTOR, subsidenceDepth(age) / 1000, 1e-12, `age ${age}`);
});

t('sea level holds exactly the inventory (with the water’s load), both branches', () => {
    const grid = G.makeGrid(60, 30);
    const h = new Float64Array(grid.n).map((_, k) => Math.sin(k * 0.37) * 3);
    for (const gel of [0.5, 2.62, 10]) {
        const S = G.solveSeaLevel(h, grid.area, gel, { width: grid.width });
        let v = 0; for (let k = 0; k < grid.n; k++) v += Math.max(S - h[k], 0) * grid.area[(k / grid.width) | 0];
        close(v * G.WATER_LOAD_FACTOR, gel, 1e-9, `GEL ${gel}`);
    }
    assert.equal(G.solveSeaLevel(h, grid.area, 0, { width: grid.width }), null);
    let A = 0; for (let j = 0; j < grid.height; j++) A += grid.area[j] * grid.width;
    close(A, 1, 1e-12, 'cell areas sum to the sphere');
});

t('deterministic per seed; a different seed is a different planet', () => {
    const a = earthLike(11), b = earthLike(11), c = earthLike(12);
    assert.deepEqual(Array.from(a.surf.slice(0, 500)), Array.from(b.surf.slice(0, 500)));
    assert.notDeepEqual(Array.from(a.plate), Array.from(c.plate));
});

t('every cell belongs to one plate, and every plate is one connected piece', () => {
    const g = earthLike(4);
    assert.ok(g.plate.every(p => p >= 0 && p < g.stats.plates));
    const { nb, n } = g.grid;
    const pieces = new Array(g.stats.plates).fill(0), seen = new Uint8Array(n);
    for (let k0 = 0; k0 < n; k0++) {
        if (seen[k0]) continue;
        pieces[g.plate[k0]]++;
        const st = [k0]; seen[k0] = 1;
        while (st.length) { const k = st.pop(); for (let m = 0; m < 8; m++) { const q = nb[8 * k + m]; if (q >= 0 && !seen[q] && g.plate[q] === g.plate[k0]) { seen[q] = 1; st.push(q); } } }
    }
    assert.ok(pieces.every(c => c === 1), `pieces per plate ${pieces}`);
});

t('hotspot chains: each edifice is the plume carried by its own plate, older downstream', () => {
    const g = earthLike(7);
    let checked = 0;
    for (const v of g.volcanoes) {
        const pl = g.plates[v.plate];
        if (!(pl.omega > 0) || v.chain.length < 3) continue;
        const r0 = v.chain[0].r;
        for (const e of v.chain) {
            const want = G.rotate(r0, pl.pole, pl.omega * e.ageMyr * 1e6);
            close(Math.hypot(want[0] - e.r[0], want[1] - e.r[1], want[2] - e.r[2]), 0, 1e-12, 'carried position');
        }
        // the plate moves the oldest edifice away along its own velocity
        const vel = G.plateVelocity(pl.pole, pl.omega, r0, 6371);
        const old = v.chain[v.chain.length - 1].r;
        const along = (old[0] - r0[0]) * vel[0] + (old[1] - r0[1]) * vel[1] + (old[2] - r0[2]) * vel[2];
        assert.ok(along > 0, 'the chain trails downstream');
        // control: rotating the other way puts it upstream
        const wrong = G.rotate(r0, pl.pole, -pl.omega * 60e6);
        assert.ok((wrong[0] - r0[0]) * vel[0] + (wrong[1] - r0[1]) * vel[1] + (wrong[2] - r0[2]) * vel[2] < 0);
        assert.ok(v.chain[0].hKm > v.chain[v.chain.length - 1].hKm, 'young edifices are the tallest');
        checked++;
    }
    assert.ok(checked > 0, 'no moving plume to check');
});

t('the strength cap: a stagnant-lid shield stops at 10 km × g⊕/g, and it scales as 1/g', () => {
    const mk = (g, cap) => G.buildGeology({ seed: 5, gravity: g, radiusEarth: 0.6, regime: 'stagnant', gelM: 0, width: W, height: H, cap });
    const mars = mk(3.71), earth = mk(9.80665);
    const tall = geo => Math.max(...geo.volcanoes.map(v => v.chain[0].hKm));
    close(tall(mars), G.strengthCapKm(3.71), 1e-9, 'Mars-gravity shield at the cap');
    close(tall(earth), G.strengthCapKm(9.80665), 1e-9, 'Earth-gravity shield at the cap');
    close(tall(mars) / tall(earth), 9.80665 / 3.71, 1e-9, 'height ∝ 1/g');
    close(G.strengthCapKm(3.71), 26.4, 0.05, 'Mars cap ≈ Olympus Mons height above its plains (22–26 km)');
    // control: with no cap a billion years of one plume builds an impossible pile
    assert.ok(tall(mk(3.71, false)) > 2 * G.strengthCapKm(3.71));
    assert.ok(mars.volcanoes[0].chain[0].capped);
});

t('erosion conserves mass, only lowers the land, and needs rain', () => {
    const g = earthLike(3);
    assert.ok(g.stats.erodedKm3 > 0);
    close(g.stats.depositedKm3 / g.stats.erodedKm3, 1, 1e-9, 'deposited = eroded');
    const dry = G.buildGeology({ seed: 3, gravity: 9.80665, radiusEarth: 1, regime: 'mobile', gelM: G.EARTH_GEL_M, width: W, height: H });
    assert.equal(dry.stats.erodedKm3, 0);
    assert.equal(dry.rivers.length, 0);
    assert.ok(g.stats.highest.km < dry.stats.highest.km, 'rain wears the highest peak down');
    assert.ok(g.rivers.length > 20, 'rivers appear where it rains');
});

t('the lapse rate keeps the climate’s area-mean exactly; mountains are colder', () => {
    const g = earthLike(9);
    const flat = () => 280;
    const adj = G.lapseAdjust(flat, g, 6.5);
    let mean = 0;
    for (let j = 0; j < g.height; j++) for (let i = 0; i < g.width; i++) mean += adj(g.grid.lat[j], g.grid.lon[i]) * g.grid.area[j];
    close(mean, 280, 1e-9, 'area mean');
    const hi = g.stats.highest;
    assert.ok(adj(hi.lat, hi.lon) < 280 - 6.5 * 2, 'the highest peak is colder');
    const lr = G.lapseRate({ gravity: 9.80665, pressureBar: 1, water: true });
    close(lr.gamma, 6.5, 1e-12, 'moist lapse on Earth');
    assert.equal(G.lapseRate({ gravity: 9.8, pressureBar: 0 }).kPerKm, 0, 'airless: none');
});

t('EMERGENT: plates with two kinds of crust give a bimodal hypsometry; a stagnant lid does not', () => {
    for (const seed of [2, 6, 13]) {
        const p = G.hypsometryPeaks(earthLike(seed).stats.hypsometry);
        assert.equal(p.length, 2, `seed ${seed}: peaks ${JSON.stringify(p)}`);
        assert.ok(p[1].km - p[0].km > 2.5, 'continents stand kilometres above the ocean floor');
        const s = G.hypsometryPeaks(G.buildGeology({ seed, gravity: 8.87, radiusEarth: 0.95, regime: 'stagnant', gelM: 0, width: W, height: H }).stats.hypsometry);
        assert.equal(s.length, 1, `stagnant seed ${seed}: ${JSON.stringify(s)}`);
    }
    // control: plates with NO continents are one level again
    const p0 = G.hypsometryPeaks(G.buildGeology({ seed: 2, gravity: 9.80665, radiusEarth: 1, regime: 'mobile', gelM: G.EARTH_GEL_M, continentalFraction: 0, width: W, height: H }).stats.hypsometry);
    assert.equal(p0.length, 1, JSON.stringify(p0));
});

t('EMERGENT: ridges are shallow, old floor deep, trenches deepest; Earth’s water gives an Earth-like ocean (measured)', () => {
    for (const seed of [1, 8, 21]) {
        const g = earthLike(seed);
        const mean = u => { let s = 0, a = 0; for (let k = 0; k < g.grid.n; k++) if (g.unit[k] === u && g.ocean[k]) { const w = g.grid.area[(k / W) | 0]; s += g.surf[k] * w; a += w; } return a ? s / a : null; };
        const ridge = mean(1), abyss = mean(0), trench = mean(2);
        assert.ok(ridge > abyss, `seed ${seed}: ridge ${ridge} above abyss ${abyss}`);
        if (trench != null) assert.ok(trench < abyss, `seed ${seed}: trench ${trench} below abyss ${abyss}`);
        const s = g.stats;
        // measured on this model, not targets: Earth is 0.71 and 3.7 km
        assert.ok(s.oceanFraction > 0.55 && s.oceanFraction < 0.85, `ocean ${s.oceanFraction}`);
        assert.ok(s.meanOceanDepthKm > 3 && s.meanOceanDepthKm < 4.5, `depth ${s.meanOceanDepthKm}`);
        assert.ok(s.boundaryKm.convergent > 0 && s.boundaryKm.divergent > 0);
    }
});

t('textures share the climate texture’s layout: row 0 north, u = 0 at −180°', () => {
    const g = earthLike(5);
    const tx = G.geologyTextures(g, lat => (lat > 0 ? 0 : 1));
    assert.equal(tx.data[0], 0, 'first row is northern');                 // class 0 ×40 in R
    assert.equal(tx.data[4 * (W * (H - 1))], 40, 'last row is southern');
    for (let k = 0; k < g.grid.n; k += 97) {
        assert.equal(tx.data[4 * k + 1], g.unit[k] * 16);
        assert.equal(!!(tx.data[4 * k + 2] & 1), !!g.ocean[k]);
        assert.equal(tx.elevKm[k], Math.fround(g.surf[k]));
    }
    close(g.grid.lon[0], -Math.PI + Math.PI / W, 1e-12, 'u = 0 is −180°');
});

t('the default regime is a labelled assumption', () => {
    assert.equal(G.defaultRegime({ massEarth: 1, liquidWater: true, moltenFraction: 0 }).regime, 'mobile');
    assert.equal(G.defaultRegime({ massEarth: 0.82, liquidWater: false, moltenFraction: 0 }).regime, 'stagnant');
    assert.equal(G.defaultRegime({ massEarth: 0.1, liquidWater: true, moltenFraction: 0 }).regime, 'stagnant');
    assert.equal(G.defaultRegime({ massEarth: 8, liquidWater: false, moltenFraction: 0.9 }).regime, 'magma');
});

t('the reader’s seeding controls: plate and plume counts are honoured, and "automatic" is bit-identical', () => {
    const b = { seed: 4, gravity: 9.80665, radiusEarth: 1, regime: 'mobile', gelM: G.EARTH_GEL_M, width: W, height: H };
    const a = G.buildGeology(b), a2 = G.buildGeology({ ...b, nPlates: null, nPlumes: null, continentClump: 0 });
    assert.deepEqual(Array.from(a2.surf), Array.from(a.surf), 'nulls / clump 0 change nothing');
    assert.equal(G.buildGeology({ ...b, nPlates: 3 }).stats.plates, 3);
    assert.equal(G.buildGeology({ ...b, nPlates: 33 }).stats.plates, 33);
    assert.equal(G.buildGeology({ ...b, nPlumes: 0 }).volcanoes.length, 0);
    assert.equal(G.buildGeology({ ...b, nPlumes: 11 }).volcanoes.length, 11);
    assert.equal(G.buildGeology({ ...b, regime: 'stagnant', nPlates: 9 }).stats.plates, 1, 'a stagnant lid stays one plate');
});

t('a supercontinent clump gathers the continental crust into one piece (measured; clump 0 is the control)', () => {
    const largestShare = g => {
        const { nb, n, area, width } = g.grid; const seen = new Uint8Array(n); let best = 0, tot = 0;
        for (let k0 = 0; k0 < n; k0++) {
            if (seen[k0] || !g.continental[k0]) continue;
            let a = 0; const st = [k0]; seen[k0] = 1;
            while (st.length) { const k = st.pop(); a += area[(k / width) | 0]; for (let m = 0; m < 8; m++) { const q = nb[8 * k + m]; if (q >= 0 && !seen[q] && g.continental[q]) { seen[q] = 1; st.push(q); } } }
            tot += a; best = Math.max(best, a);
        }
        return best / tot;
    };
    const off = [], on = [];
    for (const seed of [1, 2, 4, 6]) {
        const b = { seed, gravity: 9.80665, radiusEarth: 1, regime: 'mobile', gelM: G.EARTH_GEL_M, continentalFraction: 0.33, width: W, height: H };
        off.push(largestShare(G.buildGeology(b)));
        on.push(largestShare(G.buildGeology({ ...b, continentClump: 0.85 })));
    }
    assert.ok(on.every(v => v > 0.95), `clumped: ${on}`);
    assert.ok(off.filter(v => v < 0.6).length >= 3, `control is scattered: ${off}`);
});

t('world types are bundles of existing inputs, each one valid, and their water does what it says', () => {
    const ids = G.WORLD_TYPES.map(w => w.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids[0], 'auto');
    for (const w of G.WORLD_TYPES.slice(1)) {
        assert.ok(w.atmosphere in M.ATMOSPHERES, `${w.id} atmosphere ${w.atmosphere}`);
        assert.ok(w.water in G.GEL_PRESETS, `${w.id} water ${w.water}`);
        assert.ok(w.regime in G.REGIMES, `${w.id} regime ${w.regime}`);
        assert.equal(w.water === 'none', w.gelM === 0, `${w.id}: no water ⇔ no inventory`);
    }
    const mk = id => { const w = G.WORLD_TYPES.find(x => x.id === id); return G.buildGeology({ seed: 3, gravity: 9.80665, radiusEarth: 1, width: W, height: H, ...w }); };
    assert.ok(mk('ocean').stats.oceanFraction > 0.999, 'an ocean world drowns everything');
    assert.ok(mk('desert').stats.oceanFraction < 0.1, 'a desert world has seas only in its deepest basins');
    assert.equal(mk('mars').seaKm, null);
    assert.equal(mk('supercontinent').stats.continents, 1);
});

t('one copy of the cooling law: geology imports GDH1 from the Sea Floor kernel', () => {
    const src = readFileSync(new URL('../js/exoplanet/geology.js', import.meta.url), 'utf8');
    assert.match(src, /import \{ subsidenceDepth, SUBSIDENCE \} from '\.\.\/seafloor\/age\.js'/);
    assert.ok(!/5651|2473|0\.0278/.test(src), 'GDH1 coefficients retyped');
});

t('continent size and where the land sits: off is bit-identical, on does what it says (measured; the unset field is the control)', () => {
    const b = { gravity: 9.80665, radiusEarth: 1, regime: 'mobile', gelM: G.EARTH_GEL_M, erosionSteps: 0, continentalFraction: 0.33, width: W, height: H };
    const polarShare = g => { let p = 0, a = 0; for (let j = 0; j < g.height; j++) for (let i = 0; i < g.width; i++) if (!g.ocean[j * g.width + i]) { a += g.grid.area[j]; if (Math.abs(g.grid.lat[j]) > Math.PI / 4) p += g.grid.area[j]; } return p / a; };
    const rows = [];
    for (const seed of [1, 2, 3, 4]) {
        const plain = G.initialState({ ...b, seed }), same = G.initialState({ ...b, seed, continentGrain: 1, continentLatBias: 0 });
        assert.deepEqual(same.continental, plain.continental, 'grain 1 and bias 0 leave the crust field untouched');
        const g0 = G.buildGeology({ ...b, seed }), fine = G.buildGeology({ ...b, seed, continentGrain: 2.4 }), broad = G.buildGeology({ ...b, seed, continentGrain: 0.5 });
        const pol = G.buildGeology({ ...b, seed, continentLatBias: 0.8 }), eq = G.buildGeology({ ...b, seed, continentLatBias: -0.8 });
        rows.push({ n0: g0.stats.landMasses.count, fine: fine.stats.landMasses.count, top0: g0.stats.landMasses.largestShareOfLand, topFine: fine.stats.landMasses.largestShareOfLand,
            p0: polarShare(g0), pol: polarShare(pol), eq: polarShare(eq), contBroad: broad.stats.continents, cont0: g0.stats.continents, contFine: fine.stats.continents });
        // the census adds up to the land, largest first
        const lm = g0.stats.landMasses;
        assert.ok(Math.abs(lm.land - g0.stats.landFraction) < 1e-9, 'the pieces add up to the land');
        for (let i = 1; i < lm.list.length; i++) assert.ok(lm.list[i].share <= lm.list[i - 1].share);
    }
    for (const r of rows) {
        assert.ok(r.fine > 1.8 * r.n0 && r.contFine > r.cont0, `finer grain, more land masses: ${JSON.stringify(r)}`);
        assert.ok(r.topFine < r.top0 + 0.02, `… and no single one dominating more: ${JSON.stringify(r)}`);
        assert.ok(r.contBroad <= r.cont0, `broader grain, fewer large land masses: ${JSON.stringify(r)}`);
        assert.ok(r.pol > 0.65 && r.eq < 0.1 && r.p0 > 0.15 && r.p0 < 0.5, `latitude bias moves the land (control ${r.p0.toFixed(2)}): ${JSON.stringify(r)}`);
    }
    console.log(`    MEASURE land masses  seeded ${rows.map(r => r.n0).join('/')} · finer ×2.4 ${rows.map(r => r.fine).join('/')} · land poleward of 45°: seeded ${rows.map(r => (r.p0 * 100).toFixed(0)).join('/')} %, polar ${rows.map(r => (r.pol * 100).toFixed(0)).join('/')} %, equatorial ${rows.map(r => (r.eq * 100).toFixed(0)).join('/')} %`);
});

console.log(`${passed} passed`);
