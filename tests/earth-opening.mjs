/** EarthView's opening camera (js/earth-opening.js): the day–night line inside the disc, from the reader's side. */
import assert from 'node:assert/strict';
import { OPENING, openingView, clockLon, litShare } from '../js/earth-opening.js';

let n = 0; const test = (name, f) => { f(); n++; console.log('  ✓', name); };
const D = Math.PI / 180, wrap = (d) => ((d + 540) % 360 + 360) % 360 - 180;
const v = (lat, lon) => [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
/** Where the day–night line crosses the disc's middle row, as a share of its radius (0 centre, 1 edge). */
const lineAt = (offDeg) => Math.cos(offDeg * D);

test('the day–night line crosses well inside the disc in every season, and most of it is lit', () => {
    for (const decl of [-23.4, 0, 23.4]) for (let sunLon = -180; sunLon < 180; sunLon += 15) for (const readerLat of [null, 40, -33]) {
        const o = openingView({ sunLon, readerLon: 10, readerLat });
        const phase = Math.acos(dot(v(o.lat, o.lon), v(decl, sunLon))) / D;
        assert.ok(litShare(phase) > 0.58 && litShare(phase) < 0.82, `${phase.toFixed(0)}° lit ${litShare(phase).toFixed(2)}`);
    }
    assert.ok(lineAt(OPENING.offDeg) < 0.5);
    // Control: the opening before this one (40°) put the line at 77 % of the way to the edge.
    assert.ok(lineAt(40) > 0.75);
});

test('the side is the reader\'s: the nearer of the two, never the farther', () => {
    let evening = 0, morning = 0;
    for (let sunLon = -180; sunLon < 180; sunLon += 7) for (let readerLon = -180; readerLon < 180; readerLon += 7) {
        const o = openingView({ sunLon, readerLon }), other = wrap(2 * sunLon - o.lon);
        assert.ok(Math.abs(wrap(readerLon - o.lon)) <= Math.abs(wrap(readerLon - other)) + 1e-9);
        assert.ok(Math.abs(Math.abs(wrap(o.lon - sunLon)) - OPENING.offDeg) < 1e-9);
        // Evening is east of the Sun's own longitude: the Sun has already passed.
        assert.equal(o.side, wrap(o.lon - sunLon) > 0 ? 'evening' : 'morning');
        o.side === 'evening' ? evening++ : morning++;
    }
    assert.ok(Math.abs(evening - morning) / (evening + morning) < 0.05, 'control: a rule that always picks one side fails here');
});

test('a clock stands for a longitude when no place is known', () => {
    assert.equal(clockLon(0), 0);
    assert.equal(clockLon(420), -105);      // Denver, winter: getTimezoneOffset() is +420
    assert.equal(clockLon(-540), 135);      // Tokyo
    assert.equal(clockLon(-780), -165);     // Tonga, past the date line
    assert.ok(Math.abs(wrap(-clockLon(420) - -105)) > 90, 'control: the sign the other way is another ocean');
});
console.log(`earth-opening: ${n} checks passed`);
