// node tests/focus-footprint.mjs — the camera ground-footprint tracker (js/focus-footprint.js)
// Two bugs it pins, each with the old constant as the negative control:
//  · below 3.2 km (1.0005 R) no footprint was computed, so every window froze at its 3.2 km state;
//  · a move had to exceed 0.5° (~55 km) to count, so a close-up pan never re-planned.
import assert from 'node:assert/strict';
import { FocusFootprint, MIN_ALT_R, MIN_MOVE_DEG } from '../js/focus-footprint.js';

class V { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    clone() { return new V(this.x, this.y, this.z); } copy(o) { this.x = o.x; this.y = o.y; this.z = o.z; return this; }
    length() { return Math.hypot(this.x, this.y, this.z); } }
const D = Math.PI / 180, R_KM = 6371;
const at = (lat, lon, altKm) => { const r = 1 + altKm / R_KM;
    return new V(r * Math.cos(lat * D) * Math.cos(lon * D), r * Math.sin(lat * D), -r * Math.cos(lat * D) * Math.sin(lon * D)); };
const events = [];
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.document = { dispatchEvent: (e) => events.push(e.detail) };
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };

const cam = { position: at(39.75, -105, 500), fov: 40, aspect: 1.6 };
const fp = new FocusFootprint({ camera: cam, earthObject: { worldToLocal: (v) => v }, minIntervalMs: 0 });

check('a camera 2 km and 300 m up has a footprint, ~0.02° and ~0.003° across (it froze below 3.2 km)', () => {
    cam.position = at(39.75, -105, 2); fp.tick(1);
    const a = fp.getFootprint();
    assert.ok(a && a.spanLatDeg > 0.01 && a.spanLatDeg < 0.03, `span ${a?.spanLatDeg}`);
    cam.position = at(39.75, -105, 0.3); fp.tick(2);
    const b = fp.getFootprint();
    assert.ok(b.spanLatDeg < 0.005 && b.spanLatDeg > 0.001);
    assert.ok(Math.abs(b.centerLat - 39.75) < 1e-6 && Math.abs(b.centerLon + 105) < 1e-6);
    // control: the old 1.0005 R margin computes nothing at 2 km
    assert.ok(!(1 + 2 / R_KM > 1.0005));
    assert.ok(1 + 0.3 / R_KM > 1 + MIN_ALT_R);
});

check('a close-up pan of a fifth of the span re-publishes (the 0.5° floor needed ~55 km)', () => {
    cam.position = at(39.75, -105, 2); fp.invalidate(); events.length = 0;
    fp.tick(10);
    assert.equal(events.length, 1);
    const span = events[0].spanLatDeg;
    cam.position = at(39.75 + span * 0.3, -105, 2); fp.tick(20);
    assert.equal(events.length, 2, 'a 0.3-span pan at 2 km is a move');
    cam.position = at(39.75 + span * 0.35, -105, 2); fp.tick(30);
    assert.equal(events.length, 2, 'a 0.05-span nudge is not');
    // control: under the old floor the 0.3-span pan (~2 km of ground) was not a move
    assert.ok(span * 0.3 < 0.5);
    assert.ok(MIN_MOVE_DEG < span * 0.2);
});

check('far out nothing changes: a 1° nudge at 5000 km is not a move', () => {
    cam.position = at(20, 0, 5000); fp.invalidate(); events.length = 0;
    fp.tick(100);
    cam.position = at(21, 0, 5000); fp.tick(200);
    assert.equal(events.length, 1);
});

console.log(`\nfocus-footprint: ${passed} checks passed`);
