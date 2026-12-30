/**
 * EarthView's one menu (js/ev-menu-model.js) against the page's own markup:
 * no layer switch may be lost, listed twice, or left out of reach.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALL_IDS, FILLS, FILL_IDS, ROWS, PLACES, GROUPS, SETTINGS, TOOLS, LOOKS, LOOK_IDS, lookPatch, activeLook, groupPatch, groupOn, groupSummary, fillsToClear, drawn, searchMenu } from '../js/ev-menu-model.js';
import { firstSentences } from '../js/ev-menu.js';

let n = 0; const test = (name, f) => { f(); n++; console.log('  ✓', name); };
const html = readFileSync(new URL('../earth.html', import.meta.url), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const markup = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
const panel = markup.slice(markup.indexOf('<div id="layer-panel"'), markup.indexOf('<div id="loc-panel"'));
const boxes = [...markup.matchAll(/<input type="checkbox" id="(lyr-[a-z0-9-]+)"( checked)?/g)];
const dupes = (a) => a.filter((x, i) => a.indexOf(x) !== i);

test('every layer switch on the page is in the menu exactly once', () => {
    assert.equal(boxes.length, 75);
    assert.deepEqual(boxes.map((b) => b[1]).sort(), [...ALL_IDS].sort());
    assert.deepEqual(dupes(ALL_IDS), []);
    // Control: the same check sees a dropped layer.
    assert.notDeepEqual(boxes.map((b) => b[1]).sort(), ALL_IDS.filter((i) => i !== 'lyr-jet').sort());
});

test('each switch stands in the part of the markup the model says', () => {
    const inside = (id, open) => { const at = panel.indexOf(open); assert.ok(at > 0, open); let d = 0, end = at; for (const m of panel.slice(at).matchAll(/<(div|details)\b|<\/(div|details)>/g)) { d += m[1] ? 1 : -1; if (!d) { end = at + m.index; break; } } return panel.slice(at, end).includes(`id="${id}"`); };
    for (const id of FILL_IDS) assert.ok(inside(id, '<div id="evm-fills"'), id);
    for (const id of SETTINGS) assert.ok(inside(id, '<div class="evm-opts" id="evm-o-settings"'), id);
    for (const id of TOOLS) assert.ok(inside(id, '<details class="evm-fold" id="evm-tools"'), id);
    for (const g of GROUPS) {
        const opts = [...(g.members ?? []), ...(g.mods ?? [])];
        for (const id of opts) assert.ok(inside(id, `<div class="evm-opts" id="evm-o-${g.id}"`), `${g.id}: ${id}`);
        const head = panel.slice(panel.indexOf(`data-g="${g.id}"`)).slice(0, 1600);
        assert.ok(g.main ? head.includes(`id="${g.main}"`) : head.includes('evm-switch'), g.id);
        assert.equal(panel.includes(`aria-controls="evm-o-${g.id}"`), ROWS.includes(g) && opts.length > 0, g.id);
    }
    assert.equal(panel.match(/class="lyr-rd"/g).length, 9, 'the nine pointer readouts');
    assert.equal(panel.match(/data-l="lyr-/g).length, 74, 'one row each (the aurora contours sit in their own line)');
});

test('every tab has its pane inside the scrolling body, and the phone toolbar has the same five', () => {
    const tabs = [...panel.matchAll(/role="tab" id="evm-tab-(\w+)" data-tab="(\w+)" aria-controls="evm-pane-(\w+)"/g)].map((m) => { assert.ok(m[1] === m[2] && m[2] === m[3], m[0]); return m[1]; });
    assert.deepEqual(tabs, ['forecast', 'map', 'storms', 'space', 'data']);
    const bar = markup.slice(markup.indexOf('<div id="mobile-toolbar"'));
    assert.deepEqual([...bar.slice(0, bar.indexOf('</div>')).matchAll(/data-tab="(\w+)"/g)].map((m) => m[1]), tabs);
    // Each pane is a direct child of the menu's body: one that lands outside it does not scroll and hides the tabs.
    let d = 0, bodyAt = -1; const at = {};
    for (const m of panel.matchAll(/<div\b([^>]*)>|<\/div>/g)) {
        if (m[0] === '</div>') { d--; continue; }
        d++; if (bodyAt < 0 && /class="panel-body"/.test(m[1])) bodyAt = d;
        const id = m[1].match(/id="evm-pane-(\w+)"/)?.[1]; if (id) at[id] = d - bodyAt;
    }
    assert.deepEqual(at, Object.fromEntries(tabs.map((t) => [t, 1])));
    for (const id of ['info-panel', 'wx-panel', 'ip-g-badge', 'wx-status-dot', 'ip-rotate']) assert.equal(markup.split(`id="${id}"`).length, 2, id);
});

test('a fill with a colour key points at a key the page really paints', () => {
    for (const f of FILLS) if (f.key) assert.ok(markup.includes(`<canvas id="${f.key}"`), f.key);
});

// ── behaviour, on a plain set of boxes ──
const start = new Set(boxes.filter((b) => b[2]).map((b) => b[1]));
const world = (on = start) => { const s = new Set(on); const is = (id) => s.has(id); const apply = (p) => { for (const [id, v] of Object.entries(p)) v ? s.add(id) : s.delete(id); }; return { s, is, apply }; };

test('the page opens on the Space look, and each look is recognised after it is set', () => {
    assert.equal(activeLook(world().is), 'space');
    for (const k of Object.keys(LOOKS)) {
        const w = world(); w.apply(lookPatch(k)); assert.equal(activeLook(w.is), k);
        assert.equal(FILL_IDS.filter(w.is).length, LOOKS[k].fill ? 1 : 0);
        w.apply({ 'lyr-jet': true }); assert.equal(activeLook(w.is), null, 'a hand-made mix is no look');
    }
});
test('a look leaves settings, tools and modifiers alone', () => {
    for (const id of [...SETTINGS, ...TOOLS, ...GROUPS.flatMap((g) => g.mods ?? [])]) assert.ok(!LOOK_IDS.includes(id), id);
});
test('one colour at a time', () => {
    const w = world(); w.apply({ 'lyr-humidity': true, 'lyr-cape': true });
    assert.deepEqual(fillsToClear('lyr-cape', w.is), ['lyr-humidity']);
    assert.deepEqual(fillsToClear('lyr-wind', w.is), [], 'a layer on top clears nothing');
});
test('a group switch: starting set, all off, then what was on', () => {
    const g = ROWS.find((r) => r.id === 'wind'), w = world();
    w.apply(groupPatch(g, w.is)); assert.deepEqual(drawn(g).filter(w.is), ['lyr-wind']);
    w.apply({ 'lyr-jet': true }); const was = drawn(g).filter(w.is);
    w.apply(groupPatch(g, w.is)); assert.equal(groupOn(g, w.is), false);
    w.apply(groupPatch(g, w.is, was)); assert.deepEqual(drawn(g).filter(w.is), ['lyr-wind', 'lyr-jet']);
    const v = PLACES.find((p) => p.id === 'volcanoes');
    w.apply(groupPatch(v, w.is)); assert.ok(w.is('lyr-volcanoes') && w.is('lyr-volcanoes-active'));
    w.apply(groupPatch(v, w.is)); assert.ok(!w.is('lyr-volcanoes') && w.is('lyr-volcanoes-active'), 'a filter is kept');
    for (const x of GROUPS) if (x.members) assert.ok(x.start.length && x.start.every((i) => x.members.includes(i)), x.id);
});
test('the options line says what is on', () => {
    const g = ROWS.find((r) => r.id === 'wind'), w = world(), nm = (i) => i;
    assert.equal(groupSummary(g, w.is, nm), 'options');
    w.apply({ 'lyr-jet': true }); assert.equal(groupSummary(g, w.is, nm), 'lyr-jet');
    w.apply({ 'lyr-wind': true }); assert.equal(groupSummary(g, w.is, nm), '2 of 5');
    assert.equal(groupSummary(ROWS.find((r) => r.id === 'lights'), w.is, nm), '');
});
test('search: names first, then a place lookup, then mentions', () => {
    const items = [{ kind: 'layer', name: 'Humidity', text: 'Hidden below 30%: tan = dry' }, { kind: 'layer', name: 'Jet stream', text: 'winds at 10 km' }, { kind: 'place', name: 'São Paulo, Brazil' }, { kind: 'place', name: 'Denver, USA' }];
    const k = (q) => searchMenu(q, items).map((h) => (h.kind === 'geocode' ? '→' : h.name));
    assert.deepEqual(k('sao'), ['São Paulo, Brazil', '→']);
    assert.deepEqual(k('stream'), ['Jet stream', '→']);
    assert.deepEqual(k('winds'), ['→', 'Jet stream'], 'a mention never beats the place the reader typed');
    assert.deepEqual(k('hid'), ['→', 'Humidity']);
    assert.deepEqual(k('Granite Bay'), ['→']);
    assert.deepEqual(k('  '), []);
    assert.equal(searchMenu('Granite Bay ', items)[0].query, 'Granite Bay');
});
test('the note under a colour is whole sentences', () => {
    assert.equal(firstSentences('One. Two is long enough.', 10), 'One.');
    assert.equal(firstSentences('Scale 0.5 to 2.5 m/s. Then more.', 25), 'Scale 0.5 to 2.5 m/s.');
});
console.log(`ev-menu: ${n} passed`);
