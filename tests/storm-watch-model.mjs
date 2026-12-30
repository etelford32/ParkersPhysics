// tests/storm-watch-model.mjs — gate for js/storm-watch-model.js
//
// The ONE copy of how Storm Watch reads a storm feed, shared by the EarthView
// modal and storm-watch.html. What this pins:
//   1. The three claims stay three: a dead feed never says "no storms", a
//      partial feed names the basins it cannot see, only a full live feed
//      may print the quiet-ocean sentence.
//   2. The basin → source table MIRRORS api/_lib/storms.js BASIN_COVERAGE.
//   3. Ranking, Saffir–Simpson boundaries, the map projection and seam
//      handling, against closed-form cases.
//   4. Both surfaces import the model and carry no private copy of the
//      classification table (source text).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../js/storm-watch-model.js';
import { BASIN_COVERAGE } from '../api/_lib/storms.js';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

// ── 1. the three claims ───────────────────────────────────────────────────
const storm = (id, kt, basin = 'ATLANTIC') => ({ id, name: `STORM ${id}`, basin, classification: 'HU',
    lat: 20, lon: -60, intensityKt: kt, movementDir: 270, movementKt: 10 });

{
    const quiet = M.feedSummary({ status: 'live', storms: [], missingBasins: [] });
    ok(/No active tropical cyclones worldwide/.test(quiet.empty), 'live + empty is the quiet ocean');
    eq(quiet.health, null, 'no health banner when live');
    eq(quiet.countLabel, '', 'no count when empty');

    for (const status of ['stale', 'offline']) {
        const d = M.feedSummary({ status, storms: [], missingBasins: [], note: 'both down' });
        ok(d.feedDown, `${status} is feedDown`);
        ok(!/worldwide/.test(d.empty), `${status} must NEVER print the quiet-ocean sentence`);
        ok(/not a report that the tropics are quiet/.test(d.empty), `${status} says absence is not evidence`);
        eq(d.health.kind, 'down');
        eq(d.health.text, 'both down', 'the route note is carried');
    }
    const lastKnown = M.feedSummary({ status: 'stale', storms: [storm('a', 80)], updatedMs: 1000 });
    eq(lastKnown.countLabel, '1 last known');
    eq(lastKnown.health.lastKnownMs, 1000, 'stale with storms reports when they were seen');

    const part = M.feedSummary({ status: 'partial', storms: [], missingBasins: ['WPAC', 'IO', 'SH'] });
    ok(part.partial && !part.feedDown);
    ok(/West Pacific, Indian Ocean, Southern Hemisphere feed is down/.test(part.empty), part.empty);
    ok(!/worldwide/.test(part.empty), 'partial must not claim the whole planet');
    eq(M.feedSummary({ status: 'partial', storms: [storm('a', 50)] }).countLabel, '1 visible');
    eq(M.feedSummary({ status: 'live', storms: [storm('a', 50), storm('b', 60)] }).countLabel, '2 active');
    eq(M.feedSummary(null).empty, 'Contacting storm feeds…', 'no detail yet is connecting');
}

// ── 2. basin table mirrors the route ─────────────────────────────────────
for (const [src, basins] of Object.entries(BASIN_COVERAGE)) {
    for (const b of basins) eq(M.BASIN_SOURCE[b], src, `${b} watched by ${src}`);
}
eq(Object.keys(M.BASIN_SOURCE).length, BASIN_COVERAGE.nhc.length + BASIN_COVERAGE.eonet.length);
{
    const rows = M.basinCoverage({ status: 'partial', missingBasins: ['WPAC', 'IO', 'SH'],
        storms: [storm('a', 90, 'ATLANTIC'), storm('b', 90, 'WPAC')] });
    const by = Object.fromEntries(rows.map(r => [r.basin, r]));
    eq(by.ATLANTIC.count, 1); eq(by.EPAC.count, 0, 'a seen basin with nothing in it is 0');
    eq(by.WPAC.ok, false); eq(by.WPAC.count, null, 'an unseen basin is unknown, never 0');
    eq(by.WPAC.lastKnown, 1);
    ok(M.basinCoverage({ status: 'stale', storms: [] }).every(r => r.ok === false && r.count === null),
        'every basin unknown when the feed is down');
    ok(M.basinCoverage(null).every(r => r.ok === null), 'connecting: not yet known');
}

// ── 3. ranking, categories, facts ────────────────────────────────────────
{
    const r = M.rankStorms([storm('a', 50), storm('b', NaN), storm('c', 140), storm('d', 90)]);
    eq(r.map(s => s.id), ['c', 'd', 'a'], 'most intense first, non-finite never ranked');
    eq(M.rankStorms([storm('a', 50), storm('c', 140)], 1).map(s => s.id), ['c']);
    eq([63, 64, 82, 83, 95, 96, 112, 113, 136, 137].map(M.categoryFromKt), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
    eq(M.categoryFromKt(NaN), null);
    eq([0, 11, 12, 90, 180, 270, 349, 360, -90].map(M.bearingLabel),
        ['N', 'N', 'NNE', 'E', 'S', 'W', 'N', 'N', 'W']);
    const f = M.stormFacts({ ...storm('x', 100), pressureHpa: 951.4, name: 'HURRICANE IMELDA' });
    eq(f.category, 3); eq(f.mph, 115); eq(f.kmh, 185); eq(f.pressure, 951);
    eq(f.name, 'hurricane imelda'); eq(f.label, 'Hurricane'); eq(f.motionDir, 'W'); eq(f.arrowDeg, 270);
    eq(M.stormFacts({ ...storm('y', 40), movementKt: 0 }).motionKt, null, 'no motion is not 0 kt toward N');
    eq(M.stormFacts({ ...storm('z', 40), intensityKt: null }).mph, null);
    eq(M.escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    const ss = M.saffirSimpsonRows();
    eq(ss.map(r => r.kt), [64, 83, 96, 113, 137]);
    eq(ss[0].upperKt, 82); eq(ss[4].upperKt, null);
}

// ── 4. map geometry ──────────────────────────────────────────────────────
{
    eq(M.project(90, 0, 360, 180, 0), { x: 180, y: 0 });
    eq(M.project(-90, -180, 360, 180, 0), { x: 0, y: 180 });
    eq(M.project(0, 170, 360, 180, 180), { x: 170, y: 90 }, 'centred on the date line, 170°E sits left of centre');
    eq(M.project(0, -170, 360, 180, 180), { x: 190, y: 90 }, '…and 170°W right of it — no seam');
    eq(M.wrapLon(190, 0), -170); eq(M.wrapLon(-190, 0), 170); eq(M.wrapLon(10, 180), 10); eq(M.wrapLon(-10, 180), 350);
    eq(M.mapCentreLon([]), 0);
    eq(M.mapCentreLon([{ lon: 170 }, { lon: -170 }]), 180, 'circular mean across the date line, not 0');
    eq(M.mapCentreLon([{ lon: -60 }, { lon: -80 }]), -70);
    const e = M.errorRadiusDeg(60, 60);
    ok(Math.abs(e.dLat - 1) < 1e-12 && Math.abs(e.dLon - 2) < 1e-9, '60 NM = 1° lat; ×1/cos60 in lon');
}

// ── 5. one copy (source text) ────────────────────────────────────────────
for (const file of ['js/storm-watch-panel.js', 'js/storm-watch-page.js']) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    ok(/from '\.\/storm-watch-model\.js'/.test(src), `${file} imports the model`);
    ok(!/const CLASS_META\s*=/.test(src), `${file} carries no private classification table`);
    ok(!/['`]No active tropical cyclones worldwide/.test(src), `${file} does not retype the empty-state sentences`);
}
{
    const panel = readFileSync(new URL('../js/storm-watch-panel.js', import.meta.url), 'utf8');
    ok(/html\.theme-light:not\(\.evm-dark\) #\$\{PANEL_ID\} \.sw-name/.test(panel),
        'the modal carries a light-theme colour for the storm name (it was unreadable on white)');
    ok(!/style="font-size:9\.5px;color:#aab;"/.test(panel), 'no inline dark-only colour on the card line');
    ok(/href="storm-watch\.html"/.test(panel), 'the modal links to the full page');
}

console.log(`✅ storm-watch-model: ${n} checks passed`);

// ── 6. fitted view ───────────────────────────────────────────────────────
{
    const M2 = await import('../js/storm-watch-model.js');
    const w = 1000, h = 500;
    // projectView ∘ unprojectView is the identity
    const v = { cLon: 175, cLat: 15, spanLon: 60 };
    for (const [lat, lon] of [[15, 175], [30, -170], [0, 160]]) {
        const p = M2.projectView(lat, lon, w, h, v);
        const q = M2.unprojectView(p.x, p.y, w, h, v);
        assert.ok(Math.abs(q.lat - lat) < 1e-9 && Math.abs(M2.wrapLon(q.lon - lon, 0)) < 1e-9, 'round trip');
        n++;
    }
    eq(M2.projectView(15, 175, w, h, v), { x: 500, y: 250 }, 'centre maps to the middle');
    eq(M2.project(0, 0, w, h, 0), M2.projectView(0, 0, w, h, M2.worldView(0)), 'world view is the special case');
    // fitting a date-line cluster stays small and holds every point
    const pts = [{ lat: 10, lon: 170 }, { lat: 20, lon: -175 }, { lat: 14, lon: 178 }];
    const f = M2.fitView(pts);
    ok(f.spanLon <= 60, `date-line cluster fits a small view, got span ${f.spanLon}`);
    for (const p of pts) {
        const q = M2.projectView(p.lat, p.lon, w, h, f);
        ok(q.x > 0 && q.x < w && q.y > 0 && q.y < h, 'every point inside the fitted map');
    }
    eq(M2.fitView([{ lat: 10, lon: 0 }]).spanLon, M2.FIT_MIN_SPAN_LON, 'one storm gets the minimum span, not a point');
    eq(M2.fitView([{ lat: 10, lon: -170 }, { lat: -20, lon: 10 }]).spanLon, 360, 'a spread-out set falls back to the world');
    eq(M2.fitView([]), M2.worldView(0));
    const polar = M2.fitView([{ lat: 85, lon: 0 }]);
    ok(polar.cLat + polar.spanLon / 4 <= 90 + 1e-9, 'never past the pole');
    console.log(`✅ storm-watch-model (fitted view): ${n} checks passed`);
}
