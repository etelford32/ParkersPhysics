// node tests/nav-flicker.mjs — PURE gate for the nav flicker analyzer and the
// human-like pointer paths (tests/helpers/nav-flicker.mjs, nav-paths.mjs).
// Each rule is shown to FIRE on a synthetic record of the bug it exists for
// (negative control) and to stay quiet on the correct behaviour.
import assert from 'node:assert/strict';
import { analyzeNavRecord, openAt } from './helpers/nav-flicker.mjs';
import { humanPath, pathThrough, minJerk, rng, wiggleIn, pathInside } from './helpers/nav-paths.mjs';
import { NAV_PROBE_SOURCE } from './helpers/nav-probe.mjs';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

// Build a record: frames every 16 ms, a function says what is open / opacity / under.
function record(ms, frame, events = [], marks = [], rebuilds = 0) {
    const samples = [];
    for (let tt = 0; tt <= ms; tt += 16) samples.push({ t: tt, ...frame(tt) });
    return { samples, events, marks, rebuilds };
}

t('a clean hover-open-read record passes', () => {
    const rec = record(1000, (tt) => ({ open: tt >= 100 ? ['a'] : [], op: tt >= 100 ? { a: Math.min(1, (tt - 100) / 200) } : {}, under: 'a' }),
        [{ t: 100, id: 'a', open: true, under: 'a' }]);
    const r = analyzeNavRecord(rec);
    assert.equal(r.ok, true, JSON.stringify(r.flickers));
    assert.equal(openAt(rec, 'a'), true);
});

t('CONTROL: a close under the pointer is a flicker', () => {
    const rec = record(800, (tt) => ({ open: tt < 400 ? ['a'] : [], op: tt < 400 ? { a: 1 } : {}, under: 'a' }),
        [{ t: 0, id: 'a', open: true, under: 'a' }, { t: 400, id: 'a', open: false, under: 'a' }]);
    const r = analyzeNavRecord(rec);
    assert.equal(r.ok, false);
    assert.ok(r.flickers.some(f => f.kind === 'close-under-pointer' && f.id === 'a'));
    assert.equal(openAt(rec, 'a'), false);
});

t('a close under the pointer right after a click-close mark is deliberate', () => {
    const rec = record(800, () => ({ open: [], op: {}, under: 'a' }),
        [{ t: 400, id: 'a', open: false, under: 'a' }], [{ t: 395, kind: 'click-close' }]);
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('a close after the pointer LEFT is not a flicker', () => {
    const rec = record(800, (tt) => ({ open: tt < 600 ? ['a'] : [], op: tt < 600 ? { a: 1 } : {}, under: tt < 300 ? 'a' : null }),
        [{ t: 600, id: 'a', open: false, under: null }]);
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('CONTROL: close + reopen within 500 ms is a bounce (the hover-then-click toggle)', () => {
    const rec = record(900, () => ({ open: ['a'], op: { a: 1 }, under: null }),
        [{ t: 300, id: 'a', open: false, under: 'b' }, { t: 340, id: 'a', open: true, under: 'b' }]);
    const r = analyzeNavRecord(rec);
    assert.ok(r.flickers.some(f => f.kind === 'bounce' && f.gapMs === 40), JSON.stringify(r.flickers));
});

t('close + reopen 2 s apart is two decisions, not a bounce', () => {
    const rec = record(3000, () => ({ open: [], op: {}, under: null }),
        [{ t: 300, id: 'a', open: false, under: null }, { t: 2300, id: 'a', open: true, under: null }]);
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('CONTROL: a panel that fades under a still pointer with no class change is a flicker', () => {
    // The restored-panel-replays-its-fade bug: open throughout, opacity 1 → 0.2 → 1.
    const rec = record(900, (tt) => ({ open: ['a'], op: { a: tt > 400 && tt < 600 ? 0.2 : 1 }, under: 'a' }), [], [], 1);
    const r = analyzeNavRecord(rec);
    assert.ok(r.flickers.some(f => f.kind === 'fade-under-pointer'), JSON.stringify(r.flickers));
    assert.ok(r.notes.some(x => x.kind === 'rebuild'));
});

t('a fade-in that never reached full opacity is not a dip', () => {
    const rec = record(400, (tt) => ({ open: ['a'], op: { a: Math.min(0.98, tt / 300) }, under: 'a' }));
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('moving to a sibling: the old panel fading is not under the pointer', () => {
    const rec = record(800, (tt) => ({ open: tt < 500 ? ['a', 'b'] : ['b'], op: { a: tt < 300 ? 1 : 0.3, b: 1 }, under: tt < 250 ? 'a' : 'b' }),
        [{ t: 500, id: 'a', open: false, under: 'b' }]);
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('minimum-jerk profile: endpoints, symmetry, monotone', () => {
    assert.equal(minJerk(0), 0); assert.equal(minJerk(1), 1);
    assert.ok(Math.abs(minJerk(0.5) - 0.5) < 1e-12);
    for (let i = 1; i <= 100; i++) assert.ok(minJerk(i / 100) >= minJerk((i - 1) / 100));
});

t('humanPath: deterministic per seed, lands exactly, ~60 Hz steps, speed ~pxPerMs', () => {
    const a = humanPath({ x: 0, y: 0 }, { x: 600, y: 200 }, { seed: 3 });
    const b = humanPath({ x: 0, y: 0 }, { x: 600, y: 200 }, { seed: 3 });
    const c = humanPath({ x: 0, y: 0 }, { x: 600, y: 200 }, { seed: 4 });
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.deepEqual(a.at(-1), { x: 600, y: 200, dt: 16 });
    const ms = a.reduce((s, p) => s + p.dt, 0);
    const dist = Math.hypot(600, 200);
    assert.ok(Math.abs(ms - dist / 1.2) < 20, `duration ${ms}`);
    // Never a jump bigger than a fast hand moves in one frame.
    let prev = { x: 0, y: 0 };
    for (const p of a) { assert.ok(Math.hypot(p.x - prev.x, p.y - prev.y) < 40); prev = p; }
});

t('a chip → panel path stays inside chip ∪ panel (no detour over a sibling)', () => {
    const chip = { left: 177, top: 10, width: 70, height: 29 };
    const panel = { left: 177, top: 39, width: 626, height: 590 };
    const p = humanPath({ x: 205, y: 25 }, { x: 785, y: 611 }, { seed: 1, pxPerMs: 1.8, bow: 0.04 });
    assert.ok(pathInside(p, [chip, panel], 1));
    // CONTROL: a path along the bar row crosses the sibling chips.
    const q = humanPath({ x: 205, y: 25 }, { x: 785, y: 30 }, { seed: 2 });
    assert.equal(pathInside(q, [chip, panel], 1), false);
});

t('pathThrough and wiggleIn stay where asked', () => {
    const rect = { left: 100, top: 100, width: 200, height: 100 };
    const pts = wiggleIn(rect, { seed: 9, points: 6 });
    assert.equal(pts.length, 6);
    for (const q of pts) assert.ok(q.x >= 112 && q.x <= 288 && q.y >= 112 && q.y <= 188);
    const p = pathThrough([{ x: 0, y: 0 }, ...pts]);
    assert.deepEqual({ x: p.at(-1).x, y: p.at(-1).y }, { x: Math.round(pts.at(-1).x * 10) / 10, y: Math.round(pts.at(-1).y * 10) / 10 });
    const r = rng(1); const v = [r(), r(), r()]; assert.ok(v.every(x => x >= 0 && x < 1));
});

// ── touch / burger rules (2026-12) ──────────────────────────────────────────
t('an open burger panel holding the scroll lock passes; closing both together passes', () => {
    const rec = record(800, (tt) => ({ open: tt < 500 ? ['__menu'] : [], op: {}, h: {}, under: null, lock: tt < 500 }),
        [{ t: 500, id: '__menu', open: false, under: null }], [{ t: 495, kind: 'click-close' }]);
    assert.equal(analyzeNavRecord(rec).ok, true, JSON.stringify(analyzeNavRecord(rec).flickers));
});

t('CONTROL: a scroll lock left on after the panel is gone is a lock-mismatch (the orphaned lock)', () => {
    const rec = record(800, (tt) => ({ open: tt < 300 ? ['__menu'] : [], op: {}, h: {}, under: null, lock: true }),
        [{ t: 300, id: '__menu', open: false, under: '__menu' }]);
    const r = analyzeNavRecord(rec);
    assert.ok(r.flickers.some(f => f.kind === 'lock-mismatch'), JSON.stringify(r.flickers));
    assert.ok(r.flickers.some(f => f.kind === 'close-under-pointer' && f.id === '__menu'));
});

t('a one-frame lock/panel disagreement (handler order) is not a mismatch', () => {
    const rec = record(400, (tt) => ({ open: tt >= 160 ? ['__menu'] : [], op: {}, h: {}, under: null, lock: tt >= 176 }));
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('records without a lock field (desktop / pre-2026-12) skip the lock rule', () => {
    const rec = record(400, () => ({ open: ['__menu'], op: {}, under: null }));
    assert.equal(analyzeNavRecord(rec).ok, true);
});

t('an accordion growing open and staying settled passes', () => {
    const rec = record(1200, (tt) => ({ open: ['a'], op: { a: 1 }, h: { a: Math.min(600, Math.round(tt * 2.2)) }, under: 'a' }),
        [{ t: 0, id: 'a', open: true, under: 'a' }]);
    assert.equal(analyzeNavRecord(rec).ok, true, JSON.stringify(analyzeNavRecord(rec).flickers));
});

t('CONTROL: a settled accordion shrinking while open is shrink-while-open', () => {
    const rec = record(1200, (tt) => ({ open: ['a'], op: { a: 1 }, h: { a: tt < 600 ? 600 : 120 }, under: 'a' }),
        [{ t: 0, id: 'a', open: true, under: 'a' }]);
    const r = analyzeNavRecord(rec);
    const f = r.flickers.filter(x => x.kind === 'shrink-while-open');
    assert.equal(f.length, 1, JSON.stringify(r.flickers));        // reported once, not every frame
    assert.match(f[0].detail, /600 → 120/);
});

t('collapsing an accordion on purpose is not a shrink (the class goes first, then the height)', () => {
    // The nav removes .open and THEN the grid transition runs, so the probe
    // stops recording h for that id at the instant it closes.
    const rec = record(1200, (tt) => ({ open: tt < 600 ? ['a'] : [], op: { a: 1 }, h: tt < 600 ? { a: 600 } : {}, under: 'a' }),
        [{ t: 600, id: 'a', open: false, under: 'a' }], [{ t: 596, kind: 'click-close' }]);
    const r = analyzeNavRecord(rec);
    assert.equal(r.ok, true, JSON.stringify(r.flickers));
});

t('the probe source is plain ES2017 an engine can eval (Safari runs it verbatim)', () => {
    assert.ok(!/=>|\bconst\b|\blet\b|`|\?\.|\?\?/.test(NAV_PROBE_SOURCE), 'probe must avoid arrows/let/const/template/optional chaining');
    new Function(`return ${NAV_PROBE_SOURCE}`); // parses
});

console.log(`\n${n} checks passed`);
