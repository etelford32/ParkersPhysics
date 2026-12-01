/**
 * survey-view.js — sea-floor.html's "The plan to measure the rest" panel (SEA_FLOOR_EARTH_PLAN.md S5).
 * A RENDERER: every number is js/seafloor/survey.js's, run on data/seafloor/survey-inputs.json (the
 * baked unmeasured areas + the swath law measured on the real cruises) and the coverage grid the page
 * already holds. It computes no physics; every assumption is a control and printed beside its answer.
 */
import { oceanPlan, fleetTimeline, surveyLine, priorityField, priorityTexture, planOrder, decodeGravError,
    DEFAULTS, PLATFORMS, NOT_PLATFORMS, PUBLISHED, PRIORITY_COLORS } from './survey.js';
import { coverageTexture } from './coverage.js';

const BASE = 'data/seafloor/';
const SURVEYED = [25, 158, 112];       // --sf-s3, validated on #0b1120
const LINE_HEX = 0xffd166, EDGE_HEX = 0x8fd3ff;

async function gunzip(buf) {
    const u8 = new Uint8Array(buf);
    if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export function mountSurvey({ $, esc, fmt, getCov, getWorld, getGlobe, setGlobeLayer, armTool, showGlobe = () => {} }) {
    const S = { inputs: null, gerr: null, pf: null, order: null, timeline: null, line: null, a: null, failed: false, layer: 'off' };
    const ready = fetch(BASE + 'survey-inputs.json').then((r) => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
        .then((i) => { S.inputs = i; renderPlan(); renderFleet(); }, (e) => { S.failed = true; $('sf-sv-head').textContent = 'The survey inputs could not be loaded, so nothing is planned here. Nothing is substituted.'; console.warn('survey:', e.message); });
    const gerrReady = fetch(BASE + 'survey-grav-error.bin.gz').then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`)))
        .then(async (b) => { S.gerr = decodeGravError(await gunzip(b)); }, (e) => { S.gerr = null; console.warn('survey gravity error:', e.message); });

    const num = (id) => +$(id).value;
    const opts = () => ({ overlap: num('sf-sv-overlap') / 100, speedKn: num('sf-sv-speed'), surveyDaysPerYear: num('sf-sv-days'), transitShare: num('sf-sv-transit') / 100, kHz: $('sf-sv-law').value, minDepthM: $('sf-sv-shelf').checked ? 0 : 200 });
    for (const id of ['sf-sv-overlap', 'sf-sv-speed', 'sf-sv-days', 'sf-sv-transit', 'sf-sv-law', 'sf-sv-shelf']) $(id).addEventListener('input', () => { renderPlan(); renderFleet(); });
    for (const id of ['sf-sv-ships', 'sf-sv-usvs', 'sf-sv-order']) $(id).addEventListener('input', renderFleet);
    $('sf-sv-year').addEventListener('input', () => { renderYear(); if (S.layer === 'plan') applyLayer(); });
    for (const r of document.querySelectorAll('input[name="sf-sv-layer"]')) r.addEventListener('change', () => { S.layer = r.value; if (r.value !== 'off') showGlobe(); applyLayer(); });
    $('sf-sv-draw').addEventListener('click', () => {
        if (S.armed) { S.armed = false; armTool(null); syncDraw(); return; }
        S.armed = true; S.a = null; armTool(onPick); syncDraw(); showGlobe();
        $('sf-sv-line').innerHTML = 'Click the globe where the survey line starts.';
    });
    $('sf-sv-clear').addEventListener('click', () => { S.line = null; S.a = null; const g = getGlobe(); g && g.setOverlay([]); $('sf-sv-line').innerHTML = ''; window.__seaFloorSurveyLine = null; });

    function syncDraw() { $('sf-sv-draw').textContent = S.armed ? 'Cancel' : 'Draw a survey line'; $('sf-sv-draw').setAttribute('aria-pressed', S.armed); }

    function renderPlan() {
        if (!S.inputs) return;
        const o = opts(), p = oceanPlan(S.inputs, o);
        if (o.kHz === '30kHz') p.note = '30 kHz systems lose range fast in deep water (measured on two cruises).';
        $('sf-sv-overlap-v').textContent = `${Math.round(o.overlap * 100)} %`; $('sf-sv-speed-v').textContent = `${o.speedKn} kn`;
        $('sf-sv-days-v').textContent = `${o.surveyDaysPerYear} d`; $('sf-sv-transit-v').textContent = `${Math.round(o.transitShare * 100)} %`;
        $('sf-sv-plan').innerHTML = `<div class="sf-sv-big"><b>${Math.round(p.shipYears).toLocaleString('en-US')}</b> ship-years</div>`
            + `to sweep the <b>${(p.unmeasuredKm2 / 1e6).toFixed(0)} million km²</b> of sea floor ${o.minDepthM ? 'deeper than 200 m ' : ''}that no ship has measured, with one ship working ${o.surveyDaysPerYear} days a year. `
            + `That is ${Math.round(p.shipDays).toLocaleString('en-US')} ship-days of surveying, at the swath widths real ${o.kHz.replace('kHz', ' kHz')} multibeams achieved on the cruises above. `
            + `<b>${Math.round(p.heldTimeShare * 100)} % of that time</b> (${Math.round(p.heldShipYears).toLocaleString('en-US')} ship-years) goes on the ${Math.round(p.heldShare * 100)} % of the area at depths those cruises never sailed — mostly shallow slopes, where a swath is narrow — and there the width is HELD at the nearest measured depth, not measured. <small>Shallow-water multibeams are rated for wider swaths than the deep-water ones these cruises carried, so this part is probably an over-estimate; no cruise here measured it.</small>${p.note ? ' <small>' + p.note + '</small>' : ''}`;
        bandsChart(p);
        const pub = PUBLISHED.map((r) => `<li>${esc(r.cite)}: ${esc(r.claim)} <span class="sf-badge" title="from memory, not checked against the paper">unchecked</span></li>`).join('');
        $('sf-sv-pub').innerHTML = `<b>For comparison</b> (quoted, not fitted):<ul>${pub}</ul><small>Ours uses the swath widths ships actually achieved (about 2–3 × the depth for a 12 kHz system), not a sonar's rated maximum; a narrower swath means more lines and more years.</small>`;
        window.__seaFloorSurvey = { ...(window.__seaFloorSurvey || {}), plan: { shipYears: p.shipYears, unmeasuredKm2: p.unmeasuredKm2, heldShare: p.heldShare, heldTimeShare: p.heldTimeShare } };
    }

    function bandsChart(p) {
        const byKm = new Map();
        for (const r of p.rows) { const k = Math.floor(r.fromM / 1000); byKm.set(k, (byKm.get(k) || 0) + r.days / p.assumptions.surveyDaysPerYear); }
        const ks = [...byKm.keys()].sort((a, b) => a - b), max = Math.max(...byKm.values(), 1);
        const W = 360, H = 150, L = 30, B = 22, bw = (W - L - 6) / ks.length;
        let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ship-years needed in each kilometre of depth">`;
        ks.forEach((k, n) => {
            const v = byKm.get(k), h = (H - B - 8) * v / max, x = L + n * bw;
            svg += `<rect x="${(x + 1).toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="var(--sf-s1)"><title>${k}–${k + 1} km deep: ${Math.round(v)} ship-years</title></rect>`;
            if (k % 2 === 0) svg += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="sf-ax">${k}</text>`;
        });
        svg += `<text x="${W - 4}" y="${H - 8}" text-anchor="end" class="sf-ax">km deep</text><text x="${W - 4}" y="12" text-anchor="end" class="sf-ax">ship-years per km of depth (tallest ${Math.round(max)})</text></svg>`;
        $('sf-sv-bands').innerHTML = svg;
    }

    function fleet() { return [{ platform: 'ship', count: num('sf-sv-ships') }, { platform: 'usv', count: num('sf-sv-usvs') }]; }
    function renderFleet() {
        if (!S.inputs) return;
        const o = opts();
        $('sf-sv-ships-v').textContent = num('sf-sv-ships'); $('sf-sv-usvs-v').textContent = num('sf-sv-usvs');
        S.timeline = fleetTimeline(S.inputs, fleet(), { order: $('sf-sv-order').value, overlap: o.overlap, transitShare: o.transitShare, minDepthM: o.minDepthM, years: 60 });
        const T = S.timeline.series, W = 360, H = 170, L = 34, B = 22;
        const X = (y) => L + y / 60 * (W - L - 8), Y = (f) => 8 + (1 - f) * (H - 8 - B);
        let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of the sea floor measured against years">`;
        for (const f of [0, 0.25, 0.5, 0.75, 1]) svg += `<line x1="${L}" x2="${W - 8}" y1="${Y(f)}" y2="${Y(f)}" stroke="var(--sf-line)" opacity="0.5"/><text x="${L - 4}" y="${Y(f) + 3}" text-anchor="end" class="sf-ax">${f * 100}%</text>`;
        for (const y of [0, 10, 20, 30, 40, 50, 60]) svg += `<text x="${X(y)}" y="${H - 8}" text-anchor="middle" class="sf-ax">${y}</text>`;
        svg += `<polyline fill="none" stroke="var(--sf-s3)" stroke-width="2.2" points="${T.map((s) => `${X(s.year).toFixed(1)},${Y(s.fraction).toFixed(1)}`).join(' ')}"/>`;
        svg += `<line id="sf-sv-cursor" x1="0" x2="0" y1="8" y2="${H - B}" stroke="var(--sf-ink-2)" stroke-dasharray="3 3"/>`;
        $('sf-sv-time').innerHTML = svg + '</svg>';
        $('sf-sv-fleet-note').innerHTML = S.timeline.fleet.filter((f) => f.count > 0).map((f) => `${f.count} × ${esc(f.label)} <small>(${f.speedKn} kn, ${f.surveyDaysPerYear} days a year — ${esc(f.note)})</small>`).join('<br>')
            + `<br><small>Not counted: ${NOT_PLATFORMS.map((p) => `${esc(p.label)} — ${esc(p.why)}`).join('; ')}.</small>`;
        renderYear();
        if (S.layer === 'plan') applyLayer();
    }
    function renderYear() {
        if (!S.timeline) return;
        const y = num('sf-sv-year'), s = S.timeline.series[Math.min(y, S.timeline.series.length - 1)];
        $('sf-sv-year-v').textContent = `year ${y}`;
        const c = document.getElementById('sf-sv-cursor'); if (c) { const x = 34 + y / 60 * (360 - 42); c.setAttribute('x1', x); c.setAttribute('x2', x); }
        $('sf-sv-time-read').innerHTML = `After <b>${y}</b> years: <b>${(s.fraction * 100).toFixed(0)} %</b> of the sea floor measured (today ${(S.timeline.series[0].fraction * 100).toFixed(0)} %, at 15″ cells)`
            + (S.timeline.doneYear ? `; everything ${S.timeline.minDepthM ? 'deeper than 200 m ' : ''}done in year <b>${S.timeline.doneYear}</b>.` : `; not finished in 60 years.`);
        window.__seaFloorSurvey = { ...(window.__seaFloorSurvey || {}), year: y, fraction: s.fraction, doneYear: S.timeline.doneYear };
    }

    async function ensurePriority() {
        if (S.pf) return S.pf;
        await gerrReady;
        const cov = getCov(), world = getWorld();
        if (!S.gerr || !cov || !world) return null;
        S.pf = priorityField(cov, world, S.gerr);
        return S.pf;
    }
    async function applyLayer() {
        const note = $('sf-sv-layer-note');
        if (S.layer === 'off') { setGlobeLayer(null); note.textContent = ''; return; }
        const pf = await ensurePriority(), cov = getCov();
        if (!pf) { note.textContent = !S.gerr ? 'The gravity-error grid could not be loaded, so the priority map cannot be drawn.' : 'The coverage grid or the globe is still loading.'; setGlobeLayer(null); return; }
        if (S.layer === 'priority') {
            if (!S.prioTex) S.prioTex = priorityTexture(cov, pf);
            setGlobeLayer({ rgba: S.prioTex, nx: cov.nx, ny: cov.ny, keys: `<span class="sf-ramp">low <span class="sf-sv-ramp"></span> high</span><span><small>priority = unmeasured share × the satellite gravity's own error × depth — a ranking, not an error in metres (linear to its 99th percentile)</small></span>` });
            note.innerHTML = 'Bright = where a ship would most improve on the satellite prediction: deep, unmeasured, and where the gravity field itself is noisy.';
            window.__seaFloorSurvey = { ...(window.__seaFloorSurvey || {}), layer: 'priority', p99: pf.p99 };
            return;
        }
        if (!S.order) S.order = planOrder(cov, getWorld(), pf, S.inputs.bandM, 0);
        if (!S.baseTex) S.baseTex = coverageTexture(cov);
        const y = num('sf-sv-year'), s = S.timeline.series[Math.min(y, S.timeline.series.length - 1)], done = s.bandDone;
        const rgba = new Uint8ClampedArray(S.baseTex);
        let painted = 0;
        for (let k = 0; k < S.order.band.length; k++) {
            const b = S.order.band[k];
            if (b < 0 || b >= done.length) continue;
            if (S.order.rank[k] < done[b]) { rgba[4 * k] = SURVEYED[0]; rgba[4 * k + 1] = SURVEYED[1]; rgba[4 * k + 2] = SURVEYED[2]; painted++; }
        }
        setGlobeLayer({ rgba, nx: cov.nx, ny: cov.ny, keys: `<span><i class="sf-swatch" style="background:rgb(${SURVEYED})"></i>surveyed by year ${y} in this plan</span><span><small>today's measured cells as in the Measured layer; within each depth band the plan takes the highest-priority cells first — that order is an assumption</small></span>` });
        note.innerHTML = `The plan at year ${y}: ${painted.toLocaleString('en-US')} grid cells newly surveyed.`;
        window.__seaFloorSurvey = { ...(window.__seaFloorSurvey || {}), layer: 'plan', painted };
    }

    function onPick(p) {
        if (!S.a) { S.a = p; $('sf-sv-line').innerHTML = `Start ${fmt.latlon(p.lat, p.lon)}. Click where it ends.`; return; }
        const a = S.a, b = p; S.a = null; S.armed = false; armTool(null); syncDraw();
        const cov = getCov(), world = getWorld(), o = opts();
        if (!world || !S.inputs) { $('sf-sv-line').textContent = 'The world grid is still loading.'; return; }
        const law = S.inputs.swathLaw.law[o.kHz];
        const r = surveyLine(world, cov, a, b, { law, speedKn: o.speedKn });
        S.line = r;
        const edge = (side) => r.pts.filter((q) => q.depth != null).map((q, n, arr) => {
            const nb = arr[Math.min(arr.length - 1, n + 1)], pb = arr[Math.max(0, n - 1)];
            const dx = (nb.lon - pb.lon) * Math.cos(q.lat * Math.PI / 180), dy = nb.lat - pb.lat, L = Math.hypot(dx, dy) || 1;
            const off = side * q.swathM / 2 / 111195;     // degrees of arc on the perpendicular
            return { lat: q.lat + off * (-dx / L), lon: q.lon + off * (dy / L) / Math.max(Math.cos(q.lat * Math.PI / 180), 0.05) };
        });
        const g = getGlobe();
        g && g.setOverlay([{ pts: r.pts, hex: LINE_HEX }, { pts: edge(1), hex: EDGE_HEX }, { pts: edge(-1), hex: EDGE_HEX }]);
        $('sf-sv-line').innerHTML = `<b>${Math.round(r.lengthKm).toLocaleString('en-US')} km</b> (${Math.round(r.oceanKm).toLocaleString('en-US')} over water) · <b>${(r.days).toFixed(1)} days</b> at ${o.speedKn} kn · swath sweeps <b>${Math.round(r.sweptKm2).toLocaleString('en-US')} km²</b>, of which <b>${Math.round(r.newKm2).toLocaleString('en-US')} km²</b> (${r.sweptKm2 > 0 ? Math.round(100 * r.newKm2 / r.sweptKm2) : 0} %) has never been measured.`
            + (r.heldKm > 0 ? ` <small>${Math.round(r.heldKm)} km of it is at depths the measured swath law does not reach (held).</small>` : '');
        window.__seaFloorSurveyLine = { lengthKm: r.lengthKm, sweptKm2: r.sweptKm2, newKm2: r.newKm2, days: r.days };
    }

    return { ready, onCoverage() { S.pf = null; S.order = null; S.prioTex = null; S.baseTex = null; if (S.layer !== 'off') applyLayer(); } };
}
