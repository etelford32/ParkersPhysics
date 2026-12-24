// node tests/s2-showcase.mjs — the 10 m mosaic's pre-built SHOWCASE places (js/s2-showcase.js).
// The claim that matters: a camera anywhere within the wander radius of a place asks
// ONLY for tiles the bake built. Checked by sampling the CLIENT'S OWN planner
// (planInset with the fine inset's s2 options) — the tile list is derived, not typed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHOWCASE_PLACES, SHOWCASE_WANDER_DEG, showcaseTiles, showcaseLink, pickPlaces, tilesAround } from '../js/s2-showcase.js';
import { planInset } from '../js/earth-detail-inset.js';
import { S2_ACTIVATE_SPAN_DEG, S2_MAX_TILES_ACROSS } from '../js/earth-fine-inset.js';
import { S2_ZOOMS, validTile } from '../js/s2-mosaic.js';
import { parseAtParam } from '../js/earth-regions.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const D = Math.PI / 180;
const S2_OPTS = { activateSpanDeg: S2_ACTIVATE_SPAN_DEG, maxTilesAcross: S2_MAX_TILES_ACROSS, maxLevel: Math.max(...S2_ZOOMS) };

// Seeded sampler (mulberry32) so a failure reproduces.
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** The footprint focus-footprint.js would publish for a camera over (lat, lon). */
function footprint(lat, lon, spanLat, aspect) {
    const cos = Math.max(0.2, Math.cos(lat * D));
    const spanLon = spanLat * aspect / cos;
    return { spanLatDeg: spanLat, spanLonDeg: spanLon, latMin: lat - spanLat / 2, latMax: lat + spanLat / 2,
        lonMin: ((lon - spanLon / 2 + 540) % 360) - 180, centerLat: lat, centerLon: lon };
}
/** Every tile the client would ask the route for, for this footprint (null = not the 10 m tier). */
function asked(fp) {
    const p = planInset(fp, S2_OPTS);
    if (!p || p.z < Math.min(...S2_ZOOMS)) return null;
    const n = Math.round(360 / (288 / 2 ** p.z)), out = [];
    for (let r = 0; r < p.nRows; r++) for (let c = 0; c < p.nCols; c++) out.push(`${p.z}/${p.rowMin + r}/${(p.colStart + c) % n}`);
    return out;
}
function misses(place, opts) {
    const have = new Set(showcaseTiles(place, opts).map((t) => `${t.z}/${t.row}/${t.col}`));
    const rand = rng(7 + Math.round(place.lat * 1000));
    let n10 = 0, missing = 0;
    for (let i = 0; i < 4000; i++) {
        const a = rand() * 2 * Math.PI, r = SHOWCASE_WANDER_DEG * Math.sqrt(rand());
        const lat = place.lat + r * Math.sin(a), lon = place.lon + r * Math.cos(a) / Math.cos(place.lat * D);
        const fp = footprint(lat, lon, 0.004 + rand() * (S2_ACTIVATE_SPAN_DEG - 0.004), 0.45 + rand() * 2.0);
        const tiles = asked(fp);
        if (!tiles) continue;
        n10++;
        for (const k of tiles) if (!have.has(k)) missing++;
    }
    return { n10, missing };
}

check('every camera within the wander radius asks only for baked tiles (4000 sampled footprints per place, the client\'s own planInset)', () => {
    for (const p of SHOWCASE_PLACES) {
        const m = misses(p);
        assert.ok(m.n10 > 1500, `${p.id}: only ${m.n10} samples reached the 10 m tier`);
        assert.equal(m.missing, 0, `${p.id}: ${m.missing} asked tiles not baked`);
    }
});

check('negative control: a ring of half a tile (the first draft\'s view/2 rule) misses tiles the client asks for', () => {
    let total = 0;
    for (const p of SHOWCASE_PLACES) total += misses(p, { reachTiles: 0.5 }).missing;
    assert.ok(total > 100, `control missed only ${total}`);
});

check('tiles are valid, both levels present, no duplicates, and a place costs under 120 tiles', () => {
    for (const p of SHOWCASE_PLACES) {
        const t = showcaseTiles(p), keys = t.map((x) => `${x.z}/${x.row}/${x.col}`);
        assert.equal(new Set(keys).size, keys.length, p.id);
        for (const x of t) assert.ok(validTile(x.z, x.row, x.col), `${p.id} ${x.z}/${x.row}/${x.col}`);
        for (const z of S2_ZOOMS) assert.ok(t.some((x) => x.z === z), `${p.id} has level ${z}`);
        assert.ok(t.length < 120, `${p.id}: ${t.length}`);
    }
});

check('the date line wraps (a ring at 179.99° E takes columns from both edges)', () => {
    const t = tilesAround(0, 179.99, 12, 0.1), n = Math.round(360 / (288 / 4096));
    assert.ok(t.some((x) => x.col === n - 1) && t.some((x) => x.col === 0));
});

check('each deep link parses with EarthView\'s own ?at= reader and lands on the place at 6 km', () => {
    const ids = new Set();
    for (const p of SHOWCASE_PLACES) {
        assert.ok(!ids.has(p.id)); ids.add(p.id);
        const qs = new URLSearchParams(showcaseLink(p).split('?')[1]);
        assert.equal(qs.get('cam'), 'map');
        const a = parseAtParam(qs.get('at'), { minDist: 1, maxDist: 2 });   // earth.html's ground-camera reading
        assert.ok(Math.abs(a.lat - p.lat) < 1e-4 && Math.abs(a.lon - p.lon) < 1e-4);
        assert.ok(Math.abs((a.dist - 1) * 6371 - 6) < 1e-9);
    }
});

check('negative control: read the orbit camera\'s way (floor 25 km + 0.01 R) the link lands ~89 km up — above the 10 m tier', () => {
    const a = parseAtParam(new URLSearchParams(showcaseLink(SHOWCASE_PLACES[0]).split('?')[1]).get('at'), { minDist: 1.004 + 0.01 });
    assert.ok((a.dist - 1) * 6371 > 80);
    const page = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    assert.match(page, /camQ === 'map' \|\| camQ === 'fly'/, 'earth.html reads &cam=');
});

check('an unknown place id throws (a typo must not silently bake nothing); none = all', () => {
    assert.throws(() => pickPlaces(['denver', 'nowhere']), /unknown showcase place "nowhere"/);
    assert.equal(pickPlaces([]).length, SHOWCASE_PLACES.length);
});

check('ONE build: the route and the bake both go through api/_lib/s2-tile.js', () => {
    const route = readFileSync(new URL('../api/imagery/s2.js', import.meta.url), 'utf8');
    const bake = readFileSync(new URL('../scripts/build-s2-showcase.mjs', import.meta.url), 'utf8');
    for (const src of [route, bake]) {
        assert.match(src, /from '\.\.\/(_lib|api\/_lib)\/s2-tile\.js'/);
        assert.doesNotMatch(src, /encodePng|putObject|buildS2Tile\(/);
    }
});

console.log(`\ns2-showcase: ${passed} checks passed`);
