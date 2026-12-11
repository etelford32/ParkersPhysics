// tests/composite-advisories.mjs — advisories are never computed on a
// SYNTHETIC weather frame (js/composite-indices.js advisoriesFor), and
// EarthView's hover passes the frame's own provenance.
//
// The scar (2026-12-11): with the weather grid down, EarthView fell back to a
// procedural circulation and its hover still printed "🔥 98 Fire Weather
// (FFWI)" at 68° N in polar night. The negative control is the ungated call:
// the same synthetic sample DOES produce advisories through computeAdvisories.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advisoriesFor, computeAdvisories } from '../js/composite-indices.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };

// Hot, dry and windy: fire weather + hot-dry-windy + heat on any honest index.
const HOT_DRY_WINDY = { tempC: 38, rhPct: 8, windMs: 14 };

ok('a real frame gets its advisories, exactly computeAdvisories', () => {
    const r = advisoriesFor(HOT_DRY_WINDY, { synthetic: false });
    assert.equal(r.withheld, null);
    assert.deepEqual(r.advisories, computeAdvisories(HOT_DRY_WINDY));
    assert.ok(r.advisories.some((a) => a.id === 'fire-weather'), 'fire weather fires on real data');
    assert.deepEqual(advisoriesFor(HOT_DRY_WINDY).advisories, r.advisories, 'default is a real frame');
});

ok('a synthetic frame gets NONE and says why; the ungated call is the control', () => {
    const r = advisoriesFor(HOT_DRY_WINDY, { synthetic: true });
    assert.deepEqual(r.advisories, []);
    assert.equal(r.withheld, 'synthetic');
    // Negative control: the same sample through the ungated kernel warns.
    assert.ok(computeAdvisories(HOT_DRY_WINDY).length > 0);
});

ok('EarthView hover gates on the frame\'s own demo flag (source check)', () => {
    const html = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    assert.doesNotMatch(html, /computeAdvisories\s*\(/, 'the hover must not call the ungated kernel');
    assert.match(html, /advisoriesFor\(\{[\s\S]{0,200}\}, \{ synthetic: wxSyn \}\)/);
    assert.match(html, /try \{ wxSyn = _lastWeatherSynthetic; \}/);
    assert.match(html, /_lastWeatherSynthetic = !!meta\?\.demo;/);
    assert.match(html, /let _lastWeatherSynthetic = true;/, 'nothing is a measurement before the first frame');
});

ok('every EarthView weather readout goes through the SIM label; no synthetic warning row', () => {
    const html = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    const a = html.indexOf('function _renderHoverReadouts(');
    const fn = html.slice(a, html.indexOf('\n}\n', a));
    // A weather row written by hand would skip the label (the bug this replaces).
    for (const icon of ['🌬', '🌡', '📊', '💧', '☁︎', '🌧', '🌫', '⇅']) {
        assert.doesNotMatch(fn, new RegExp(`class="ct-readout"><span class="ct-rd-icon">${icon}`),
            `${icon} row bypasses wxRow()`);
        assert.match(fn, new RegExp(`wxRow\\('${icon}'\\)`), `${icon} row missing`);
    }
    // The old "⚠ … advisories withheld" row is gone: a synthetic frame shows no
    // warning-styled row at all, only the neutral SIMULATED WEATHER header.
    assert.doesNotMatch(fn, /withheld/);
    assert.doesNotMatch(fn, /⚠/);
    assert.match(fn, /SIMULATED WEATHER/);
});

console.log(`composite-advisories: ${n} checks passed`);
