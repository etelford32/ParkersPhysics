// Gate for the Galaxy Map's REAL outskirts (js/galaxy-outskirts-data.js, baked
// by scripts/build-galaxy-outskirts.py): the Milky Way's globular clusters
// and the Sagittarius stream's track.
//
//   node tests/galaxy-outskirts.mjs
//
// What it holds:
//   1. the table's shape and ranges;
//   2. the bake's ONE conversion (ICRS -> galactic) against the three clusters
//      whose (l, b) galactic-map.html's own catalogue carries, typed
//      independently — with a mirrored longitude as the negative control;
//   3. two consequences nobody typed: the clusters crowd the galactic centre,
//      and the stream's track passes through M54 (NGC 6715), the core of the
//      dwarf galaxy the stream is being pulled out of, at M54's own distance;
//   4. the page draws from the table and holds no random cluster generator.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GALAXY_OUTSKIRTS as O } from '../js/galaxy-outskirts-data.js';

const page = readFileSync(new URL('../galactic-map.html', import.meta.url), 'utf8');
const rad = Math.PI / 180;
const sep = (l1, b1, l2, b2) => {
    const s = Math.sin(b1 * rad) * Math.sin(b2 * rad) + Math.cos(b1 * rad) * Math.cos(b2 * rad) * Math.cos((l1 - l2) * rad);
    return Math.acos(Math.max(-1, Math.min(1, s))) / rad;
};
let n = 0;
const ok = (name) => { n++; console.log('  ok  ' + name); };

// 1 ─ shape
{
    const g = O.globulars.rows;
    assert.equal(g.length, 161);
    assert.equal(new Set(g.map(r => r[0])).size, g.length, 'names are unique');
    for (const [name, l, b, d] of g) {
        assert.ok(l >= 0 && l < 360 && b >= -90 && b <= 90, name + ' on the sky');
        assert.ok(d > 4000 && d < 600000, name + ' distance in light-years');
    }
    const t = O.sgrTrack.rows;
    assert.ok(t.length > 400 && t.length === Math.ceil(O.sgrTrack.pointsInSource / O.sgrTrack.step) + (((O.sgrTrack.pointsInSource - 1) % O.sgrTrack.step) ? 1 : 0));
    for (let i = 1; i < t.length; i++) {
        assert.ok(sep(t[i][0], t[i][1], t[i - 1][0], t[i - 1][1]) < 2, 'the track is a continuous line on the sky');
    }
    assert.equal(O.sgrTrack.width, null, 'the source gives no width, and none is claimed');
    for (const s of [O.globulars, O.sgrTrack]) assert.match(s.sha256, /^[0-9a-f]{64}$/);
    ok(`table: ${g.length} clusters, ${t.length} track points`);
}

// 2 ─ the conversion, against the page's own catalogue
{
    const typed = (id) => {
        const i = page.indexOf(`id: '${id}'`);
        assert.ok(i > 0, id + ' is in the page catalogue');
        const m = /l:\s*([\d.]+),\s*b:\s*(-?[\d.]+)/.exec(page.slice(i, i + 400));
        return [Number(m[1]), Number(m[2])];
    };
    const byName = Object.fromEntries(O.globulars.rows.map(r => [r[0], r]));
    let worst = 0, worstMirror = Infinity;
    for (const [id, name] of [['omega_cen', 'NGC5139'], ['47_tuc', 'NGC104'], ['m13', 'NGC6205']]) {
        const [l, b] = typed(id), r = byName[name];
        worst = Math.max(worst, sep(l, b, r[1], r[2]));
        worstMirror = Math.min(worstMirror, sep(l, b, 360 - r[1], r[2]));
    }
    console.log('MEASURE conversion_worst_deg ' + worst.toFixed(4));
    assert.ok(worst < 0.03, `baked (l, b) match the page's typed ones (worst ${worst.toFixed(4)} deg)`);
    assert.ok(worstMirror > 20, 'control: a mirrored longitude is tens of degrees off');
    // and the catalogue's Sagittarius dwarf stands where its own core (M54)
    // is measured to be — it was typed 25 % too near until 2026-12-25.
    {
        const i = page.indexOf("id: 'sag_dwarf'");
        const d = Number(/dist:\s*([\d_]+)/.exec(page.slice(i, i + 400))[1].replace(/_/g, ''));
        const m54 = byName.NGC6715;
        assert.ok(Math.abs(d / m54[3] - 1) < 0.05, `Sgr dSph at ${d} ly vs M54 at ${m54[3]} ly`);
    }
    ok(`ICRS -> galactic agrees with the page catalogue to ${worst.toFixed(4)} deg`);
}

// 3 ─ consequences
{
    const SUN = 26673;   // ly from the centre, the page's own
    const rgc = O.globulars.rows.map(([, l, b, d]) => {
        const x = SUN - d * Math.cos(b * rad) * Math.cos(l * rad), z = d * Math.cos(b * rad) * Math.sin(l * rad), y = d * Math.sin(b * rad);
        return Math.hypot(x, y, z);
    }).sort((a, b) => a - b);
    const med = rgc[rgc.length >> 1];
    console.log('MEASURE globular_median_rgc_ly ' + Math.round(med));
    assert.ok(med < 25000, `half the clusters lie within ${Math.round(med)} ly of the centre`);
    const m54 = O.globulars.rows.find(r => r[0] === 'NGC6715');
    let best = [Infinity, 0];
    for (const [l, b, d] of O.sgrTrack.rows) {
        const s = sep(l, b, m54[1], m54[2]);
        if (s < best[0]) best = [s, d];
    }
    console.log(`MEASURE sgr_track_to_m54_deg ${best[0].toFixed(2)}`);
    assert.ok(best[0] < 2.5, `the stream's track passes ${best[0].toFixed(2)} deg from M54`);
    assert.ok(Math.abs(best[1] / m54[3] - 1) < 0.15, `and at M54's distance (${Math.round(best[1])} vs ${m54[3]} ly)`);
    ok(`clusters crowd the centre (median ${Math.round(med)} ly); the track runs through M54 (${best[0].toFixed(2)} deg)`);
}

// 4 ─ the page draws from the table
{
    assert.match(page, /import \{ GALAXY_OUTSKIRTS \} from '\.\/js\/galaxy-outskirts-data\.js'/);
    const i = page.indexOf('(function buildGlobularClusters()'), j = page.indexOf('})();', i);
    const src = page.slice(i, j);
    assert.ok(i > 0 && /GALAXY_OUTSKIRTS\.globulars/.test(src), 'clusters come from the table');
    assert.ok(!/Math\.acos\(2 \* Math\.random\(\) - 1\)/.test(src), 'no random cluster positions');
    const k = page.indexOf('(function buildSgrStream()'), m = page.indexOf('})();', k);
    assert.ok(/GALAXY_OUTSKIRTS\.sgrTrack/.test(page.slice(k, m)), 'the stream follows the track');
    ok('the page reads the table: no invented cluster positions, no analytic stream ellipse');
}

console.log(`galaxy-outskirts: ${n} checks passed`);
