/**
 * page.js — sea-floor.html's controller. DOM + drawing only: every number it prints comes from
 * page-model.js (`siteSummaries`, `siteDetail`), which assembles the PURE kernels. Do not grow
 * physics here (tests/seafloor-kernels.mjs greps this file for it).
 *
 * State is one object `S`; `select(id)` loads a site's grid, `refresh()` re-derives the detail and
 * redraws every panel. Tables update rows IN PLACE where the row set is unchanged.
 */
import { SEAFLOOR_SITES } from './sites.js';
import { loadIndex, loadCasts, loadGrid, loadWorld, loadDiveGrid, loadCoverage, loadPlates, loadSlabs, loadWideGrid, loadAgeIndex, loadAgeGrid, loadSedimentIndex, loadSedimentGrid, loadPatchGrid } from './load.js';
import { PATCH_ALT_KM as GLOBE_PATCH_ALT_KM } from './globe-view.js';
import { publishedFor, compareWithPublished, compareTwoThickness } from './trench-literature.js';
import { sectionTwoThickness, summarizeTwoThickness, twoThicknessSections, brokenDepth } from './broken-plate.js';
import { trenchModel, plateSetting, motionLabel, boundarySegments, flexureHeight, flexureReference, quotedThickness, FAMILY_STYLE } from './trench-model.js';
import { siteSummaries, siteDetail, KIND_STYLE, DEPTH_RAMP, depthColor, fmt, sitePoint, customSite, castsNear, cameraReport, ambientColor, worldTexture, gridTexture } from './page-model.js';
import { BEAMS } from './sounder.js';
import { MODEL_GAP_WARN_M } from './profile.js';
import { GRID_VERTICAL_UNCERTAINTY_M, sampleDepth, worldElevationAt } from './bathy.js';
import { DIVE_MAX_LAT } from './free-dive.js';
import { coverageTexture, coverageAt, CLASSES as COV_CLASSES, CLASS_COLORS, PREDICTED_COLOR, MEASURED_FLOOR } from './coverage.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NS = 'http://www.w3.org/2000/svg';
const S = { index: null, casts: null, world: null, rows: [], grids: new Map(), id: null, at: null, castId: null, beam: BEAMS[2].deg, nominal: 1500, detail: null, stage: null, globe: null, mode: 'globe', custom: null, pick: null, diveWhenReady: false, plates: null, slabs: null, tectonics: 'loading', trench: null, trenchKey: '', station: 0, two: null, twoKey: '', layers: { age: { index: null, grids: new Map() }, sed: { index: null, grids: new Map() } }, wides: new Map(), sort: { key: 'gridDepth', dir: -1 }, pingShown: false, cov: null, covTex: null };
window.__seaFloor = S;

// ── tiny SVG helpers ─────────────────────────────────────────────────────────
function el(name, attrs = {}, text = null) { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
function ticks(lo, hi, n = 5) {
    const span = hi - lo; if (!(span > 0)) return [lo];
    const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = [1, 2, 2.5, 5, 10].find((k) => k * p >= raw) * p;
    const out = []; for (let v = Math.ceil(lo / m - 1e-9) * m; v <= hi + 1e-9; v += m) out.push(Math.abs(v) < 1e-12 ? 0 : v); return out;
}
const tickText = (v, step) => { const d = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9)); return v.toFixed(d); };
function shape(kind, x, y, r, attrs = {}) {
    const st = KIND_STYLE[kind];
    const base = { fill: st.color, stroke: '#0b1120', 'stroke-width': 2, ...attrs };
    if (st.shape === 'circle') return el('circle', { cx: x, cy: y, r, ...base });
    if (st.shape === 'square') return el('rect', { x: x - r * 0.9, y: y - r * 0.9, width: r * 1.8, height: r * 1.8, ...base });
    const pts = st.shape === 'triangle' ? [[x, y - r * 1.15], [x + r, y + r * 0.85], [x - r, y + r * 0.85]] : [[x, y - r * 1.2], [x + r * 1.2, y], [x, y + r * 1.2], [x - r * 1.2, y]];
    return el('polygon', { points: pts.map((p) => p.join(',')).join(' '), ...base });
}
function kindKeys() {
    return Object.entries(KIND_STYLE).map(([k, st]) => {
        const svg = el('svg', { width: 14, height: 14, viewBox: '0 0 14 14' }); svg.appendChild(shape(k, 7, 7, 4.5, { 'stroke-width': 0 }));
        return `<span>${svg.outerHTML}${esc(st.label)}</span>`;
    }).join('');
}
const tip = (node, html, e) => { node.innerHTML = html; node.hidden = false; const w = node.offsetWidth, h = node.offsetHeight; node.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, e.clientX + 14)) + 'px'; node.style.top = Math.max(6, Math.min(window.innerHeight - h - 6, e.clientY + 14)) + 'px'; };

/** The current selection: a named site, or the open-ocean point last dived at. */
function cur() {
    if (S.id === 'custom' && S.custom) return { site: S.custom.site, meta: S.custom.meta, grid: S.custom.grid, casts: castsNear(S.casts, S.custom.site.lat, S.custom.site.lon) };
    return { site: SEAFLOOR_SITES.find((s) => s.id === S.id), meta: S.index.sites.find((m) => m.id === S.id), grid: S.grids.get(S.id), casts: S.casts && S.casts.sites[S.id] ? S.casts.sites[S.id].casts : [] };
}
const kindLabel = (site) => site.kind === 'custom' ? 'Open ocean' : KIND_STYLE[site.kind].label;

// ── boot ─────────────────────────────────────────────────────────────────────
async function boot() {
    for (const b of BEAMS) $('sf-beam').add(new Option(b.label, b.deg, false, b.deg === S.beam));
    try {
        S.index = await loadIndex();
        $('sf-chip-bathy').dataset.state = 'ok';
        $('sf-chip-bathy').textContent = `Bathymetry: globe ${S.index.world.source || 'ETOPO1'} · ${S.index.sites.length} site windows ETOPO1 1′`;
        $('sf-baked').textContent = S.index.baked || 'recorded in the data index';
    } catch (e) {
        $('sf-chip-bathy').dataset.state = 'down'; $('sf-chip-bathy').textContent = 'Bathymetry: could not be loaded';
        $('sf-table-note').textContent = 'The bathymetry index could not be loaded, so nothing can be shown. Nothing is substituted.';
        return;
    }
    try {
        S.casts = await loadCasts();
        const n = Object.values(S.casts.sites).reduce((a, s) => a + s.casts.length, 0);
        $('sf-chip-casts').dataset.state = 'ok'; $('sf-chip-casts').textContent = `Temperature casts: ${n} from NOAA World Ocean Database`;
    } catch (e) {
        S.casts = null; $('sf-chip-casts').dataset.state = 'down'; $('sf-chip-casts').textContent = 'Temperature casts: could not be loaded';
    }
    S.rows = siteSummaries(S.index, S.casts);
    renderTable(); renderCompare();
    $('sf-map-keys').innerHTML = kindKeys() + `<span class="sf-ramp">0 m <canvas id="sf-ramp" width="140" height="8"></canvas> 11 km deep</span>`;
    drawRamp();
    drawMap();
    wire();
    import('./gravity-view.js').then((m) => { S.gravity = m.mountGravity({ $, esc, fmt }); S.gravity.show(S.id === 'custom' ? null : S.id); }).catch((e) => { $('sf-grav-world').textContent = 'The gravity panel could not start.'; console.warn('gravity view:', e && e.message); });
    import('./ship-view.js').then((m) => { S.ship = m.mountShip({ $, esc, fmt, column: () => (S.id !== 'custom' && S.detail ? S.detail.column : null) }); S.ship.show(S.id === 'custom' ? null : S.id); }).catch((e) => { $('sf-ship-world').textContent = 'The ship panel could not start.'; console.warn('ship view:', e && e.message); });
    import('./survey-view.js').then((m) => {
        S.survey = m.mountSurvey({ $, esc, fmt, getCov: () => S.cov && S.cov.grid, getWorld: () => S.world, getGlobe: () => S.globe,
            setGlobeLayer: (layer) => { S.layerOverride = layer; applyGlobeLayer(); }, armTool: (fn) => { S.tool = fn; }, showGlobe: () => { if (S.globe && S.mode !== 'globe') setMode('globe'); } });
    }).catch((e) => { $('sf-sv-head').textContent = 'The survey panel could not start.'; console.warn('survey view:', e && e.message); });
    loadCoverage().then((c) => { S.cov = c; window.__seaFloorCoverage = c; $('sf-measured').disabled = !!S.layerOverride; if (S.survey) S.survey.onCoverage(); renderCoverage(); applyGlobeLayer(); renderReadout(); })
        .catch((e) => { S.cov = null; $('sf-cov-sub').textContent = 'could not be loaded'; $('sf-cov-head').textContent = 'The coverage data could not be loaded, so nothing is shown here. Nothing is substituted.'; console.warn('coverage:', e && e.message); });
    const q = new URLSearchParams(location.search), want = q.get('site'), at = (q.get('at') || '').split(',').map(Number);
    select(S.rows.some((r) => r.id === want) ? want : 'mariana', { show: S.rows.some((r) => r.id === want) });
    loadWorld(S.index).then(async (w) => {
        S.world = w; drawMap();
        const m = await import('./globe.js');
        S.globe = m.createGlobe($('sf-globe-host'), { onPickPoint: pickPoint, onPickSite: (id, o) => select(id, { show: o.double }), onHover: globeHover, onDive: diveAt,
            onView: (v) => { S.globeView = v; if (S.mode === 'globe') stageNote(); }, loadPatch: (plan) => loadPatchGrid(plan), patchTexture: gridTexture });
        if (!S.globe) { globeDown(); return; }
        window.__seaFloorGlobe = S.globe;
        S.globe.setWorld(w, worldTexture(w)); S.globe.setSites(S.rows); S.globe.setSelected(S.id); pushBoundaries(); applyGlobeLayer();
        stageNote();
        if (at.length === 2 && at.every(Number.isFinite)) diveAt({ lat: at[0], lon: at[1] });
    }).catch((e) => { console.warn('sea-floor globe unavailable:', e && e.message); globeDown(); });
    // the plate model and the slabs are the Inner Earth page's own files; either may fail on its own
    Promise.allSettled([loadPlates(), loadSlabs()]).then(([pl, sl]) => {
        S.plates = pl.status === 'fulfilled' ? pl.value : null; S.slabs = sl.status === 'fulfilled' ? sl.value : null;
        S.tectonics = S.plates ? 'ok' : 'down';
        if (S.plates) {
            for (const r of S.rows) r.motion = motionLabel(plateSetting(S.plates, r.lat, r.lon));
            $('sf-table').tBodies[0].dataset.order = ''; renderTable(); pushBoundaries();
        } else { $('sf-plates').disabled = true; }
        if (S.detail) { computeTrench(); renderPlates(); pushStage(false); }
    });
    import('./stage.js').then((m) => {
        S.stage = m.createStage($('sf-stage-host'), { onPick: (p) => { S.at = p; S.pingShown = false; refresh(); }, onCamera: renderHud, ambient: ambientColor });
        if (!S.stage) { $('sf-stage-fallback').hidden = false; return; }
        window.__seaFloorStage = S.stage;
        pushStage(true);
    }).catch(() => { $('sf-stage-fallback').hidden = false; });
}
/** No globe (no WebGL, or the planet grid failed to load): the sea-floor block and the flat map still work. */
function globeDown() { $('sf-mode-globe').disabled = true; $('sf-dive-here').disabled = true; if (S.mode === 'globe') setMode('local'); }

function wire() {
    $('sf-beam').addEventListener('change', (e) => { S.beam = +e.target.value; S.pingShown = false; refresh(); });
    $('sf-nominal').addEventListener('change', (e) => { S.nominal = +e.target.value; refresh(); });
    $('sf-cast').addEventListener('change', (e) => { S.castId = +e.target.value; refresh(); });
    $('sf-exag').addEventListener('input', (e) => { $('sf-exag-val').textContent = e.target.value + '×'; S.stage && S.stage.setExaggeration(+e.target.value); stageNote(); });
    for (const b of document.querySelectorAll('#sf-stage-tools [data-view]')) b.addEventListener('click', () => S.stage && S.stage.view(b.dataset.view));
    $('sf-reset-point').addEventListener('click', () => { S.at = null; S.pingShown = false; refresh(); });
    $('sf-ping').addEventListener('click', firePing);
    $('sf-mode-globe').addEventListener('click', () => setMode('globe'));
    $('sf-mode-local').addEventListener('click', () => setMode('local'));
    $('sf-globe-exag').addEventListener('input', (e) => { $('sf-globe-exag-val').textContent = e.target.value + '×'; S.globe && S.globe.setExaggeration(+e.target.value); stageNote(); });
    $('sf-water').addEventListener('change', (e) => { S.globe && S.globe.setWater(e.target.checked); });
    $('sf-measured').addEventListener('change', () => { applyGlobeLayer(); renderReadout(); stageNote(); });
    $('sf-plates').addEventListener('change', (e) => { S.globe && S.globe.setBoundariesVisible(e.target.checked); });
    $('sf-dive-here').addEventListener('click', () => { if (S.pick) diveAt(S.pick); else { setMode('local'); diveNow(); } });
    $('sf-dive').addEventListener('click', () => { if (S.stage && S.stage.state.underwater) S.stage.view('oblique'); else diveNow(); });
    const map = $('sf-map');
    map.addEventListener('pointermove', (e) => { const r = mapHit(e); if (r) tip($('sf-map-tip'), mapTip(r), e); else $('sf-map-tip').hidden = true; map.style.cursor = r ? 'pointer' : 'default'; });
    map.addEventListener('pointerleave', () => { $('sf-map-tip').hidden = true; });
    map.addEventListener('click', (e) => { const r = mapHit(e); if (r) select(r.id, { show: true }); });
    new ResizeObserver(() => drawMap()).observe($('sf-map-wrap'));
    let rt = 0; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.detail) { renderSection(); renderColumn(); } renderCompare(); }, 150); });
}

// ── world map ────────────────────────────────────────────────────────────────
const MAP_LAT = 84;                                   // drawn ±84°: the Mercator source ends at 85° (see index.world)
let mapImg = null;
function mapXY(lat, lon, w, h) { return [(lon + 180) / 360 * w, (MAP_LAT - lat) / (2 * MAP_LAT) * h]; }
function drawMap() {
    const c = $('sf-map'), wrap = $('sf-map-wrap'), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, wrap.clientWidth), h = Math.max(100, wrap.clientHeight);
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#060b16'; g.fillRect(0, 0, w, h);
    if (S.world) {
        if (!mapImg) {
            const W = S.world, j0 = Math.round((90 - MAP_LAT) / W.step), rows = W.ny - 2 * j0;
            const off = document.createElement('canvas'); off.width = W.nx; off.height = rows;
            const og = off.getContext('2d'), im = og.createImageData(W.nx, rows);
            for (let j = 0; j < rows; j++) for (let i = 0; i < W.nx; i++) {
                const col = depthColor(-W.z[(j + j0) * W.nx + i]), k = (j * W.nx + i) * 4;
                // the map sits behind markers: the ramp is drawn at reduced lightness so the site marks carry the contrast
                im.data[k] = col[0] * 0.62; im.data[k + 1] = col[1] * 0.62; im.data[k + 2] = col[2] * 0.62; im.data[k + 3] = 255;
            }
            og.putImageData(im, 0, 0); mapImg = off;
        }
        g.imageSmoothingEnabled = true; g.drawImage(mapImg, 0, 0, w, h);
    }
    for (const r of S.rows) {
        const [x, y] = mapXY(r.lat, r.lon, w, h), st = KIND_STYLE[r.kind], sel = r.id === S.id, rad = sel ? 7 : 5;
        g.beginPath();
        if (st.shape === 'circle') g.arc(x, y, rad, 0, 6.2832);
        else if (st.shape === 'square') g.rect(x - rad * 0.9, y - rad * 0.9, rad * 1.8, rad * 1.8);
        else if (st.shape === 'triangle') { g.moveTo(x, y - rad * 1.15); g.lineTo(x + rad, y + rad * 0.85); g.lineTo(x - rad, y + rad * 0.85); g.closePath(); }
        else { g.moveTo(x, y - rad * 1.2); g.lineTo(x + rad * 1.2, y); g.lineTo(x, y + rad * 1.2); g.lineTo(x - rad * 1.2, y); g.closePath(); }
        g.fillStyle = st.color; g.fill(); g.lineWidth = sel ? 2.5 : 1.5; g.strokeStyle = sel ? '#ffffff' : '#0b1120'; g.stroke();
        if (sel) { g.font = '600 11px system-ui'; g.fillStyle = '#fff'; g.textBaseline = 'middle'; const right = x < w - 150; g.textAlign = right ? 'left' : 'right'; g.fillText(r.deep || r.name, x + (right ? 11 : -11), y); }
    }
}
function mapHit(e) {
    const r = $('sf-map').getBoundingClientRect(); let best = null, bd = 16;
    for (const row of S.rows) { const [x, y] = mapXY(row.lat, row.lon, r.width, r.height); const d = Math.hypot(e.clientX - r.left - x, e.clientY - r.top - y); if (d < bd) { bd = d; best = row; } }
    return best;
}
function tempCell(r) { return r.floorKind ? `${fmt.t(r.floorT)} <span class="sf-badge" data-kind="${r.floorKind}">${fmt.kind(r.floorKind)}</span>` : '<small>no cast nearby</small>'; }
function mapTip(r) { return `<b>${esc(r.deep ? `${r.deep} · ${r.name}` : r.name)}</b><br><small>${esc(KIND_STYLE[r.kind].label)} · ${esc(r.ocean)}</small><br>${fmt.m(r.gridDepth)} <small>${r.kind === 'plain' ? 'typical floor' : 'deepest grid cell'}</small><br>Bottom water ${tempCell(r)}`; }
function drawRamp() {
    const c = $('sf-ramp'); if (!c) return; const g = c.getContext('2d'), max = DEPTH_RAMP[DEPTH_RAMP.length - 1][0];
    for (let x = 0; x < c.width; x++) { const k = depthColor(Math.max(1, x / (c.width - 1) * max)); g.fillStyle = `rgb(${k[0]},${k[1]},${k[2]})`; g.fillRect(x, 0, 1, c.height); }
}

// ── table ────────────────────────────────────────────────────────────────────
const COLS = [
    { key: 'name', label: 'Site', text: (r) => `${esc(r.name)}${r.deep ? ` <small>${esc(r.deep)}</small>` : ''}` },
    { key: 'kind', label: 'Type', text: (r) => esc(KIND_STYLE[r.kind].label) },
    { key: 'motion', label: 'Plates', val: (r) => (r.motion ? r.motion.text : ''), text: (r) => r.motion ? `${esc(r.motion.text)} <small>${esc(r.motion.detail)}</small>` : '<small>—</small>' },
    { key: 'gridDepth', label: 'Depth (grid)', n: 1, text: (r) => `${fmt.m(r.gridDepth)}${r.kind === 'plain' ? ' <small>typical</small>' : ''}` },
    { key: 'published', label: 'Commonly quoted', n: 1, text: (r) => r.published ? `${fmt.m(r.published)} <small>unchecked</small>` : '<small>—</small>' },
    { key: 'floorDbar', label: 'Pressure', n: 1, text: (r) => `${Math.round(r.floorDbar / 10.1325 + 1).toLocaleString('en-US')} atm` },
    { key: 'floorT', label: 'Bottom temperature', n: 1, text: tempCell },
    { key: 'castDepth', label: 'Deepest cast', n: 1, val: (r) => r.cast ? r.cast.maxDepth : -1, text: (r) => r.cast ? `${fmt.m(r.cast.maxDepth)} <small>${esc(r.cast.date.slice(0, 4))}</small>` : '<small>—</small>' },
];
function renderTable() {
    const head = $('sf-table').tHead, body = $('sf-table').tBodies[0];
    if (!head.rows.length) {
        const tr = head.insertRow();
        for (const c of COLS) { const th = document.createElement('th'); th.textContent = c.label; th.dataset.key = c.key; if (c.n) th.className = 'n'; th.tabIndex = 0; th.addEventListener('click', () => { S.sort = { key: c.key, dir: S.sort.key === c.key ? -S.sort.dir : (c.n ? -1 : 1) }; renderTable(); }); tr.appendChild(th); }
    }
    for (const th of head.rows[0].cells) th.setAttribute('aria-sort', th.dataset.key === S.sort.key ? (S.sort.dir > 0 ? 'ascending' : 'descending') : 'none');
    const col = COLS.find((c) => c.key === S.sort.key), val = col.val || ((r) => r[col.key]);
    const rows = S.rows.slice().sort((a, b) => { const x = val(a), y = val(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * S.sort.dir; });
    const order = rows.map((r) => r.id).join('|');
    if (body.dataset.order !== order) {
        body.textContent = '';
        for (const r of rows) { const tr = body.insertRow(); tr.dataset.id = r.id; tr.tabIndex = 0; for (const c of COLS) { const td = tr.insertCell(); if (c.n) td.className = 'n'; td.innerHTML = c.text(r); } tr.addEventListener('click', () => select(r.id, { show: true })); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') select(r.id, { show: true }); }); }
        body.dataset.order = order;
    }
    for (const tr of body.rows) tr.setAttribute('aria-selected', tr.dataset.id === S.id ? 'true' : 'false');
    const measured = S.rows.filter((r) => r.floorKind === 'measured').length, model = S.rows.filter((r) => r.floorKind === 'model').length, none = S.rows.length - measured - model;
    $('sf-table-note').innerHTML = `Depth is each window's deepest grid cell (± about ${GRID_VERTICAL_UNCERTAINTY_M} m for a grid of this kind); for an abyssal plain it is the window's typical floor. `
        + `Bottom temperature is <b>measured</b> at ${measured} site${measured === 1 ? '' : 's'} (a cast reached the grid's floor), <b>modelled</b> at ${model} (continued below the deepest cast)`
        + (none ? `, and absent at ${none} where no archived cast within 150 km reaches 2 km.` : '.')
        + (S.casts ? '' : ' <b>The cast archive could not be loaded, so no temperatures are shown.</b>');
}

// ── selection ────────────────────────────────────────────────────────────────
async function select(id, { show = false } = {}) {
    if (!S.rows.some((r) => r.id === id)) return;
    S.id = id; S.at = null; S.castId = null; S.pingShown = false; S.pick = null;
    const site = SEAFLOOR_SITES.find((s) => s.id === id), row = S.rows.find((r) => r.id === id);
    titles(site, row.lat, row.lon);
    renderTable(); drawMap();
    if (S.gravity) S.gravity.show(id);
    if (S.ship) S.ship.show(id);
    if (S.globe) { S.globe.setSelected(id); if (S.mode === 'globe' && !show) S.globe.flyTo(row.lat, row.lon); }
    const u = new URL(location.href); u.searchParams.set('site', id); u.searchParams.delete('at'); history.replaceState(null, '', u);
    if (!S.grids.has(id)) {
        try { S.grids.set(id, await loadGrid(S.index.sites.find((m) => m.id === id))); }
        catch (e) { if (S.id === id) { S.detail = null; $('sf-stage-readout').textContent = 'This site\'s bathymetry could not be loaded.'; $('sf-sound-body').innerHTML = '<div class="sf-empty">This site\'s bathymetry could not be loaded.</div>'; } return; }
    }
    if (S.id !== id) return;
    refresh(true);
    if (show) setMode('local');
}
function titles(site, lat, lon) {
    $('sf-site-title').textContent = site.kind === 'custom' ? 'Open ocean' : (site.deep ? `${site.deep}, ${site.name}` : site.name);
    $('sf-site-sub').textContent = `${kindLabel(site)}${site.ocean ? ' · ' + site.ocean : ''} · ${fmt.latlon(lat, lon)}`;
}

// ── the globe: read a depth anywhere, dive anywhere ──────────────────────────
function pickPoint(p) {
    if (S.tool) { S.tool(p); return; }               // a panel's drawing tool (the survey line) owns the click while armed
    S.pick = p; S.globe && S.globe.setSelected(S.id, p); renderReadout();
}
function globeHover(h, e) {
    const tipEl = $('sf-map-tip');
    if (!h) { tipEl.hidden = true; return; }
    if (h.site) { tip(tipEl, mapTip(S.rows.find((r) => r.id === h.site)) + '<br><small>click to select · double-click to go there</small>', e); return; }
    const el = h.elevation;
    const grid = esc(h.grid || '25 km overview grid');
    tip(tipEl, `${fmt.latlon(h.point.lat, h.point.lon)}<br>${el < 0 ? `<b>${fmt.m(-el)}</b> deep <small>${grid}</small>` : `land, ${fmt.m(el)} above sea level <small>${grid}</small>`}`, e);
}
let diveSeq = 0;
async function diveAt(p) {
    const seq = ++diveSeq, say = (t) => { $('sf-stage-readout').innerHTML = t; };
    if (Math.abs(p.lat) > DIVE_MAX_LAT) { say(`Dives stop at ${DIVE_MAX_LAT}° of latitude: the sea-floor tiles end near the poles.`); return; }
    if (S.world && worldElevationAt(S.world, p.lat, p.lon) >= 0) { S.pick = p; S.globe && S.globe.setSelected(S.id, p); say(`${fmt.latlon(p.lat, p.lon)} is land. Pick a point on the ocean to dive.`); return; }
    S.pick = p; S.globe && S.globe.setSelected(S.id, p);
    say(`Reading the sea floor at ${fmt.latlon(p.lat, p.lon)}…`);
    if (S.globe && S.mode === 'globe') S.globe.flyTo(p.lat, p.lon, 1.6, 1100);
    let got;
    try { got = await loadDiveGrid(p.lat, p.lon); }
    catch (e) { if (seq === diveSeq) say(`The sea floor at ${fmt.latlon(p.lat, p.lon)} could not be read just now, so there is nothing to dive into. Nothing is drawn in its place.`); return; }
    if (seq !== diveSeq) return;
    if (!(sampleDepth(got.grid, p.lat, p.lon) > 0)) { say(`${fmt.latlon(p.lat, p.lon)} is land on the detailed grid. Pick a point further from the coast.`); return; }
    S.custom = { site: customSite(p.lat, p.lon), meta: got.meta, grid: got.grid, source: got.source, survey: got.survey, fallback: got.fallback };
    window.__seaFloorDive = { source: got.source, survey: got.survey, fallback: got.fallback };
    S.id = 'custom'; S.at = null; S.castId = null; S.pingShown = false; S.pick = null;
    if (S.gravity) S.gravity.show(null);
    if (S.ship) S.ship.show(null);
    titles(S.custom.site, p.lat, p.lon); renderTable(); drawMap();
    S.globe && S.globe.setSelected(null, p);
    const u = new URL(location.href); u.searchParams.delete('site'); u.searchParams.set('at', `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`); history.replaceState(null, '', u);
    refresh(true);
    setMode('local'); diveNow();
}
/** Fly under the surface at the sounding point (as soon as the block is on screen). */
function diveNow() {
    if (!S.stage || !S.detail || !(S.detail.point.depth > 0)) { S.diveWhenReady = true; return; }
    S.diveWhenReady = false;
    const ax = S.detail.axis;
    requestAnimationFrame(() => S.stage.dive({ lat: S.detail.point.lat, lon: S.detail.point.lon, depth: S.detail.point.depth, alongDeg: ax && ax.defined ? ax.azimuthDeg : null }));
}
function setMode(m) {
    if (m === 'globe' && (!S.globe)) m = 'local';
    S.mode = m; $('sf-stage').dataset.mode = m;
    $('sf-mode-globe').setAttribute('aria-pressed', m === 'globe'); $('sf-mode-local').setAttribute('aria-pressed', m === 'local');
    $('sf-dive-hud').hidden = m !== 'local';
    if (m === 'globe' && S.detail) S.globe.flyTo(S.detail.point.lat, S.detail.point.lon);
    renderReadout(); stageNote();
}
function renderHud(cam) {
    const hud = $('sf-dive-hud'), c = cur();
    if (!S.detail || !c.grid) return;
    const r = cameraReport(S.detail, c.grid, cam);
    $('sf-dive').textContent = r.underwater ? 'Surface ▲' : 'Dive ▼';
    if (!r.underwater) { hud.innerHTML = `You are <b>${fmt.m(-cam.depthM)}</b> above the sea surface. <small>Press Dive, or zoom in, to go under.</small>`; return; }
    hud.innerHTML = `<span class="sf-zone">${esc(r.zone.name)}</span> <small>${esc(r.zone.note)}</small><br>`
        + `You are <b>${fmt.m(r.depthM)}</b> below the surface`
        + (r.aboveFloorM != null ? `, <b>${fmt.m(Math.max(0, r.aboveFloorM))}</b> above the sea floor` : '') + `<br>`
        + `Pressure <b>${Math.round(r.atm).toLocaleString('en-US')} atm</b> · ${fmt.light(r.light)}<br>`
        + (r.t != null ? `Water <b>${fmt.t(r.t)}</b> <small>${fmt.kind(r.tKind)}, from the cast at the sounding point${r.kmFromPoint > 30 ? `, which is ${Math.round(r.kmFromPoint)} km from you` : ''}</small>`
            : `<small>${S.detail.column ? 'No temperature at this depth: the column here does not reach it.' : 'No temperature: no archived cast within 150 km of this point.'}</small>`);
}
function refresh(newSite = false) {
    const c = cur();
    if (!c.grid) return;
    const args = { site: c.site, meta: c.meta, grid: c.grid, casts: c.casts, beamDeg: S.beam, nominal: S.nominal, castId: S.castId };
    S.detail = siteDetail({ ...args, at: S.at });
    if (S.detail.land) { S.at = null; S.detail = siteDetail({ ...args, at: null }); }
    if (S.detail.land) return;
    computeTrench();
    renderCastPicker(); renderSection(); renderSound(); renderColumn(); renderPlates(); renderReadout(); pushStage(newSite);
    if (S.ship && newSite) S.ship.refreshColumn();
    if (S.diveWhenReady) diveNow();
}
function pushStage(newSite) {
    if (!S.stage || !S.detail) return;
    const d = S.detail, c = cur();
    if (newSite) S.stage.setGrid(c.grid, sitePoint(c.site, c.meta));
    S.stage.setCasts(d.casts.map((k) => ({ ...k, selected: d.cast && k.wod_cast === d.cast.wod_cast })));
    S.stage.setMarks({ section: d.section, point: d.point, beamDeg: S.beam, hit: S.pingShown && d.echo ? d.echo.hit : null });
    const t = S.trench, w = c.meta;
    S.stage.setPlates(S.plates ? {
        styles: FAMILY_STYLE,
        segments: boundarySegments(S.plates).filter((g) => Math.abs(g.lat1 - (w.north - 2)) < 3.5 && Math.abs(((g.lon1 - (w.west + (w.nx - 1) * w.step_deg / 2) + 540) % 360) - 180) < 8),
        arrow: t && t.setting.near && t.setting.downBearingDeg != null ? { lat: d.point.lat, lon: d.point.lon, bearingDeg: t.setting.downBearingDeg } : null,
    } : null);
    stageNote();
}
function stageNote() {
    if (S.mode === 'globe') {
        const x = +$('sf-globe-exag').value, v = S.globeView, drawn = v ? v.drawnExaggeration : x, low = drawn < x - 0.05;
        const rel = low ? `Relief exaggerated <b>${drawn < 10 ? drawn.toFixed(1) : Math.round(drawn)}×</b> at this height (${x}× set; it eases toward true scale as you come down, so the ground stays below you)`
            : `Relief exaggerated <b>${x}×</b>${x === 1 ? ' (true scale: the deepest trench is 0.17 % of Earth\'s radius)' : ''}`;
        const p = v && v.patch;
        const grid = p ? `Up close the globe reads a finer grid: <b>${p.gridKm < 1 ? (p.gridKm * 1000).toFixed(0) + ' m' : p.gridKm.toFixed(1) + ' km'}</b> here, from ${esc(p.label)}${p.fallback ? ' (the 15″ archive could not be read)' : ''}.`
            : `The globe's grid is about 25 km; zoom in below ${GLOBE_PATCH_ALT_KM.toLocaleString('en-US')} km and finer data fades in.`;
        $('sf-stage-note').innerHTML = `${rel}; darker blue is deeper. Drag to turn, scroll to zoom toward the cursor${v ? ` (now ${v.altKm < 100 ? v.altKm.toFixed(0) : Math.round(v.altKm).toLocaleString('en-US')} km up)` : ''}. `
            + `Click the ocean to read its depth, then <b>Dive here</b> (or double-click) to go under the surface at that spot. Marked sites have real temperature casts. Untick Water to drain the ocean. ${grid} A dive loads 1.8 km detail.`;
        return;
    }
    const x = +$('sf-exag').value;
    $('sf-stage-note').innerHTML = `Vertical scale exaggerated <b>${x}×</b>${x === 1 ? ' (true scale)' : ''}. Drag to orbit, scroll to zoom, W A S D or the arrow keys to travel along the sea floor (click the view first), click the sea floor to move the sounding point. `
        + `Under water the sea is drawn clear, with a light haze for distance, and the floor is lit artificially: real sea water lets you see only tens of metres, and below about 1,000 m there is no sunlight. The background colour follows the light at your depth. `
        + `Coloured strings are real casts (pale = warm, dark = cold); the white line is the cross-section. Grid cells are about 1.8 km.`;
}
function renderReadout() {
    const out = $('sf-stage-readout');
    if (S.mode === 'globe') {
        if (S.pick && S.world) {
            const el = worldElevationAt(S.world, S.pick.lat, S.pick.lon);
            out.innerHTML = el < 0 ? `<b>${fmt.m(-el)}</b> deep at ${fmt.latlon(S.pick.lat, S.pick.lon)} <small>25 km overview grid</small><br>${covLine(S.pick.lat, S.pick.lon)}<small>Press <b>Dive here</b> to load the detailed sea floor and go under.</small>`
                : `${fmt.latlon(S.pick.lat, S.pick.lon)} is land, ${fmt.m(el)} above sea level. <small>Pick a point on the ocean.</small>`;
            return;
        }
        if (!S.detail) { out.textContent = ''; return; }
    }
    const d = S.detail; if (!d) return;
    const p = d.point, site = cur().site;
    out.innerHTML = `<b>${fmt.m(p.depth)}</b> deep at ${fmt.latlon(p.lat, p.lon)} <small>${p.custom ? 'your point' : (site.kind === 'plain' ? 'window centre' : 'deepest grid cell')}</small><br>`
        + (d.floor ? `Bottom water ${fmt.t(d.floor.t)} <small>${fmt.kind(d.floor.kind)}</small> · ` : `${S.casts ? 'No cast within 150 km' : 'Casts not loaded'} · `)
        + (d.pressure ? `${Math.round(d.pressure.atm).toLocaleString('en-US')} atm` : '')
        + (p.custom && S.custom ? `<br><small>${diveSourceLine(S.custom)}</small>` : '');
}

// ── plates: boundaries, the bending plate, the slab ─────────────────────────
function pushBoundaries() {
    if (!S.globe || !S.plates) return;
    S.globe.setBoundaries(boundarySegments(S.plates), FAMILY_STYLE);
    $('sf-plate-keys').innerHTML = Object.values(FAMILY_STYLE).map((f) => `<span><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="${f.hex}" stroke-width="2.5"/></svg>${esc(f.label)}</span>`).join('') + '<span><small>plate boundaries: Bird 2003</small></span>';
}
function computeTrench() {
    const c = cur(), id = S.custom ? null : S.id, w = id ? S.wides.get(id) : null;
    const wide = w && w !== 'loading' && w !== 'down' ? w : null, ok = S.plates && S.detail && !S.detail.land;
    // five stations × several fits is ~0.1 s: recomputed only when the point, the grids or the plate models change
    const key = ok ? [S.custom ? 'c' : S.id, S.detail.point.lat, S.detail.point.lon, !!wide, !!S.slabs].join('|') : '';
    if (key && key === S.trenchKey && S.trench) return;
    if (key !== S.trenchKey) S.station = 0;
    S.trenchKey = key;
    S.trench = ok ? trenchModel({ plates: S.plates, slabs: S.slabs, grid: c.grid, detail: S.detail, wide }) : null;
    scheduleTwoThickness();
    // the wide window is fetched only for a site that has one, only once the plate model says a plate bends here
    if (id && c.meta && c.meta.wide && !S.wides.has(id) && S.trench && S.trench.profile) {
        S.wides.set(id, 'loading');
        loadWideGrid(c.meta).then((g) => S.wides.set(id, g || 'down'), () => S.wides.set(id, 'down')).then(() => { if (!S.custom && S.id === id && S.detail) { computeTrench(); renderPlates(); } });
    }
}
// THE TWO-THICKNESS PLATE (broken-plate.js) costs ~0.3 s a section, so it runs one section per task after the
// one-thickness answer is already on the page, and re-renders as each lands; a new point abandons the old run.
// It runs on the AGE-CORRECTED profile (broken-plate.js sectionTwoThickness) once the site's age window has
// settled — loaded, absent or down — so it never computes twice; a down window falls back to the line reference.
// the two baked fields the two-thickness fit reads — the sea floor's AGE (Seton et al. 2020) and its SEDIMENT
// (GlobSed) — load the same way: an index once, then the site's window; each settles to ok / none / down
const FIELD_LAYERS = {
    age: { loadIndex: loadAgeIndex, loadGrid: loadAgeGrid },
    sed: { loadIndex: loadSedimentIndex, loadGrid: loadSedimentGrid },
};
function layerState(name) {
    const id = S.custom ? null : S.id, L = S.layers[name];
    if (!id) return { grid: null, state: 'none' };
    if (L.index === null || L.index === 'loading') return { grid: null, state: 'loading' };
    if (L.index === 'down') return { grid: null, state: 'down' };
    if (!L.index.sites.some((m) => m.id === id)) return { grid: null, state: 'none' };
    const g = L.grids.get(id);
    return g === undefined || g === 'loading' ? { grid: null, state: 'loading' } : g === 'down' ? { grid: null, state: 'down' } : { grid: g, state: 'ok' };
}
function requestLayer(name) {
    const id = S.custom ? null : S.id, L = S.layers[name], F = FIELD_LAYERS[name], done = () => { if (!S.custom && S.id === id && S.detail) { scheduleTwoThickness(); renderPlates(); } };
    if (L.index === null) { L.index = 'loading'; F.loadIndex().then((ix) => { L.index = ix; }, () => { L.index = 'down'; }).then(() => { requestLayer(name); done(); }); return; }
    if (!id || typeof L.index !== 'object' || !L.index.sites.some((m) => m.id === id) || L.grids.has(id)) return;
    L.grids.set(id, 'loading');
    F.loadGrid(L.index, id).then((g) => L.grids.set(id, g || 'down'), () => L.grids.set(id, 'down')).then(done);
}
function scheduleTwoThickness() {
    const secs = twoThicknessSections(S.trench), age = layerState('age'), sed = layerState('sed');
    if (secs.length && (age.state === 'loading' || sed.state === 'loading')) { requestLayer('age'); requestLayer('sed'); S.twoKey = ''; S.two = { pending: secs.length, stations: [], waiting: 'age' }; return; }
    const key = S.trenchKey + '|' + age.state + '|' + sed.state;
    if (key === S.twoKey) return;
    S.twoKey = key; S.two = secs.length ? { pending: secs.length, stations: [], age: age.state, sed: sed.state } : null;
    const done = [];
    const step = (i) => {
        if (S.twoKey !== key) return;
        if (i >= secs.length) { S.two = { ...summarizeTwoThickness(done, !S.trench.along), age: age.state, sed: sed.state }; renderPlates(); return; }
        const sec = secs[i];
        done.push({ offsetKm: sec.offsetKm, fit: sectionTwoThickness(sec, { ageGrid: age.grid, sedGrid: sed.grid }) });
        S.two = { pending: secs.length - done.length, stations: done.slice(), age: age.state, sed: sed.state };
        setTimeout(() => step(i + 1), 0);
    };
    if (secs.length) setTimeout(() => step(0), 30);
}
const compass = (deg) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const WHY = {
    'mid-plate': 'This point is inside a plate, far from any boundary, so there is no trench to model here.',
    'no-axis': 'The sea floor in this window has no clear deepest line, so there is no trench cross-section to model.',
    'not-subduction': 'In Bird\'s model no plate sinks at this boundary, so there is no bending plate to fit.',
    'side-unknown': 'The plate map does not separate the two sides of this cross-section cleanly, so the sinking plate\'s side is not known and nothing is fitted.',
    'no-profile': 'The parallel sections do not overlap enough here to stack.',
    'profile-too-short': 'This window does not reach far enough seaward of the trench (110 km is needed) to see the plate bend.',
};
const REASON = {
    'no-better-than-a-slope': 'the curve fits little better than a straight slope',
    'rise-outside-the-data': 'the outer rise would lie beyond the edge of this window',
    'no-rise': 'no outer rise stands above the sea floor',
    'rise-implausibly-high': 'the fitted rise is implausibly high',
    'at-search-bound': 'the best fit sits at the edge of the range searched',
    'far-field-not-in-the-data': 'the window ends before the sea floor levels out beyond the rise',
    'far-field-not-level': 'the sea floor beyond the rise does not return to a level (seamounts or a sloping plate)',
    'rise-within-the-scatter': 'the rise is no bigger than the scatter of the depths',
    'slope-implausible': 'the fit needs a steeper regional slope than a cooling plate has',
    'too-much-masked': 'more than a fifth of the profile would have to be left out as seamounts',
    'not-stable-with-reach': 'the answer changes when the farthest quarter of the profile is left out',
    'one-thickness-is-enough': 'a single thickness fits as well',
    'unbent-at-search-floor': 'the unbent plate runs to the thinnest value searched',
    'break-at-search-bound': 'the break sits at the edge of the range searched',
};
function renderPlates() {
    const facts = $('sf-plates-facts'), t = S.trench;
    for (const id of ['sf-flex-chart', 'sf-deep-chart', 'sf-flex-stations', 'sf-flex-keys', 'sf-deep-keys', 'sf-flex-read', 'sf-deep-read', 'sf-plates-note']) $(id).textContent = '';
    if (S.tectonics !== 'ok') { $('sf-plates-sub').textContent = ''; facts.innerHTML = `<div class="sf-empty">${S.tectonics === 'loading' ? 'Loading the plate model…' : 'The plate model could not be loaded, so no plate motions or slabs are shown. Nothing is substituted.'}</div>`; return; }
    if (!t) { facts.innerHTML = '<div class="sf-empty">No sounding point.</div>'; return; }
    const s = t.setting, lab = motionLabel(s), q0 = quotedThickness(t);
    const lit = S.detail && !S.detail.land ? compareWithPublished(t, q0, publishedFor(S.detail.point.lat, S.detail.point.lon, S.custom ? null : S.id)) : null;
    $('sf-plates-sub').textContent = s.near ? `${s.left.name} and ${s.right.name} plates` : (s.plateHere ? `inside the ${s.plateHere.name} plate` : '');
    const rows = [];
    rows.push(['Nearest boundary', `${esc(s.className)} <small>${Math.round(s.km).toLocaleString('en-US')} km away · ${esc(s.left.name)} / ${esc(s.right.name)}</small>`]);
    if (s.near) {
        rows.push(['Relative motion', `<b>${Math.round(s.speed)} mm/yr</b> <small>one plate past the other</small>`]);
        if (s.family === 'subduction' || s.family === 'closing') rows.push(['Head-on part', `${Math.round(Math.max(0, s.closing))} mm/yr <small>plus ${Math.round(Math.abs(s.along))} mm/yr sideways; ${Math.round(s.obliquityDeg)}° off head-on</small>`]);
        if (s.down) rows.push(['Sinking plate', `${esc(s.down.name)} <small>moving ${compass(s.downBearingDeg)} under the ${esc(s.over.name)} plate</small>`]);
        if (s.ageMa != null) rows.push(['Sea-floor age at the boundary', `${Math.round(s.ageMa)} million years <small>Bird's table</small>`]);
        else if (lit && lit.ageMa != null) rows.push(['Sea-floor age', `${Math.round(lit.ageMa)} million years <small>${lit.ageSource === 'garcia' ? 'Garcia et al. 2019, from the Müller age grid' : 'Zhang et al. 2018'}</small>`]);
        if (s.closing > 1) rows.push(['In a million years', `${Math.round(s.closing)} km of sea floor consumed here`]);
    }
    if (t.slab) {
        const sl = t.slab;
        rows.push(['Subducted plate', `${esc(sl.name || sl.code)} slab <small>USGS Slab2</small>`]);
        if (sl.dipDeg != null) rows.push(['Dip at 100 km depth', `${Math.round(sl.dipDeg)}°${sl.reaches100AtKm != null ? ` <small>reached ${Math.round(sl.reaches100AtKm)} km landward of this point</small>` : ''}`]);
        rows.push(['Mapped down to', `${Math.round(sl.maxDepthKm)} km`]);
    } else if (S.slabs && s.near && s.family === 'subduction') rows.push(['Subducted plate', '<small>no Slab2 surface along this line</small>']);
    else if (!S.slabs) rows.push(['Subducted plate', '<small>the slab model could not be loaded</small>']);
    const al = t.along, st = al ? (al.stations.find((o) => o.offsetKm === S.station) || al.stations.find((o) => o.offsetKm === 0)) : null;
    const view = st ? { profile: st.profile, flexure: st.flexure, why: st.flexure ? null : 'profile-too-short', station: st } : t, f = view.flexure, q = quotedThickness(t);
    if (q && !q.single) {
        const r = [Math.round(q.teMin), Math.round(q.teMax)];
        rows.push(['Effective plate thickness', `<b>${Math.round(q.teKm)} km</b> <small>of the bent plate near the trench; median of the ${q.good} of ${q.of} cross-sections that pass, along ${q.spanKm} km of trench; they range ${r[0]}–${r[1]} km${q.teMax > 2 * q.teMin ? ', so it varies strongly along the trench' : ''}</small>`]);
    } else if (al && t.flexure) rows.push(['Effective plate thickness', `not quoted <small>${al.good === 0 ? 'none' : `only ${al.good}`} of ${al.stations.length} cross-sections along the trench pass${al.good === 0 ? '' : '; three are needed'}</small>`]);
    else if (q) rows.push(['Effective plate thickness', `<b>${q.teKm.toFixed(0)} km</b> <small>from this one cross-section${Math.round(q.teMin) !== Math.round(q.teMax) ? `; ${Math.round(q.teMin)}–${Math.round(q.teMax)} km when its farthest quarter is left out` : ''}</small>`]);
    if (lit && lit.bracket && s.family === 'subduction') {
        const parts = []; if (lit.garcia) parts.push(`${lit.garcia.teKm.toFixed(0)} km (Garcia et al. 2019)`); if (lit.zhang) parts.push(`${lit.zhang.temKm.min === lit.zhang.temKm.max ? lit.zhang.temKm.min.toFixed(0) : `${lit.zhang.temKm.min.toFixed(0)}–${lit.zhang.temKm.max.toFixed(0)}`} km (Zhang et al. 2018)`);
        rows.push(['Published, near the trench', `${parts.join(' · ')}${lit.inside === true ? ' <small>ours falls within the published range</small>' : lit.inside === false ? ' <small>ours falls outside the published range</small>' : ''}`]);
        if (lit.unbentKm) rows.push(['Published, before it bends', `${lit.unbentKm.min === lit.unbentKm.max ? lit.unbentKm.min : `${lit.unbentKm.min}–${lit.unbentKm.max}`} km <small>Zhang et al. 2018; the plate weakens as it bends</small>`]);
    }
    // ── the plate with two thicknesses: what the published studies fit, measured here ──
    const two = S.two && S.two.stations ? S.two : null, here = two ? two.stations.find((o) => o.offsetKm === (st ? st.offsetKm : 0)) : null, bf = here && here.fit;
    const iv = (a) => a ? (a[3] ? `${Math.round(a[0])} km or more` : `${Math.round(a[0])}–${Math.round(a[1])} km`) : '—';
    if (s.family === 'subduction' && t.profile) {
        const REF2 = { ok: 'with the sea floor\'s cooling subsidence removed (ages: Seton et al. 2020)', down: 'on a straight regional slope: the sea-floor age window could not be loaded', none: 'on a straight regional slope: no sea-floor ages are stored for this point' };
        const SED2 = { ok: ' and the sediment\'s weight taken off (GlobSed)', down: '; the sediment window could not be loaded, so sediment is NOT removed', none: '; no sediment map is stored for this point, so sediment is not removed' };
        if (two && two.waiting === 'age') rows.push(['Weaker near the trench?', '<small>loading the sea-floor ages…</small>']);
        else if (two && two.pending) rows.push(['Weaker near the trench?', `<small>fitting a plate with two thicknesses… ${two.stations.length} of ${two.stations.length + two.pending} sections</small>`]);
        else if (two && two.fitted) {
            const head = `a second thickness fits significantly better at <b>${two.needed} of ${two.fitted}</b> ${two.fitted === 1 ? 'section' : 'cross-sections'}; both thicknesses are pinned down at ${two.accepted} <small>(fitted ${REF2[two.age] || REF2.none}${two.age === 'ok' ? (SED2[two.sed] || SED2.none) : ''})</small>`;
            rows.push(['Weaker near the trench?', two.quotable
                ? `${head}. <b>${Math.round(two.temKm)} km</b> near the trench <small>(${Math.round(two.temMin)}–${Math.round(two.temMax)} km), for the first ${Math.round(two.xrKm)} km (${Math.round(two.xrMin)}–${Math.round(two.xrMax)}); before it bends ${two.teMKm ? `<b>${Math.round(two.teMKm)} km</b>` : `at least ${Math.round(two.teMLowerMin)}–${Math.round(two.teMLowerMax)} km, by section`}</small>`
                : `${head} <small>— three are needed to quote the site</small>`]);
        }
        if (bf && bf.accepted) {
            rows.push([st && st.offsetKm ? 'Two thicknesses, this section' : 'Two thicknesses', `<b>${Math.round(bf.temKm)} km</b> for the first ${bf.xrKm} km <small>(${iv(bf.intervals.tem)}; break ${iv(bf.intervals.xr)})</small>, then <b>${bf.teMStatus === 'measured' ? Math.round(bf.teMKm) + ' km' : 'at least ' + Math.round(bf.intervals.teM[0]) + ' km'}</b> <small>${bf.teMStatus === 'measured' ? '(' + iv(bf.intervals.teM) + ')' : 'the data do not close the upper end'}; misfit ${Math.round(bf.uniform.rms)} → ${Math.round(bf.rms)} m</small>`]);
            if (bf.thermal) { const th = bf.thermal; rows.push(['Unbent plate and temperature', `a cooling plate ${Math.round(th.ageMa)} million years old is colder than 600 °C down to <b>${Math.round(th.isothermsKm[600])} km</b> and than 300 °C down to ${Math.round(th.isothermsKm[300])} km <small>half-space model, a comparison only${th.aboveHot ? '; the fit asks for more than that, so read the unbent thickness with care' : ''}</small>`]); }
            const c2 = compareTwoThickness(bf, publishedFor(S.detail.point.lat, S.detail.point.lon, S.custom ? null : S.id));
            if (c2) { const r = (v) => v.min === v.max ? `${Math.round(v.min)}` : `${Math.round(v.min)}–${Math.round(v.max)}`, mk = (b) => b ? 'inside ours' : '<b>outside ours</b>';
                rows.push(['Published, two thicknesses', `${r(c2.tem)} km then ${r(c2.teM)} km, break at ${r(c2.xr)} km <small>Zhang et al. 2018 · ${mk(c2.temInside)}, ${mk(c2.teMInside)}, ${mk(c2.xrInside)}</small>`]); }
        } else if (bf && bf.needed) rows.push([st && st.offsetKm ? 'Two thicknesses, this section' : 'Two thicknesses', `fits better (misfit ${Math.round(bf.uniform.rms)} → ${Math.round(bf.rms)} m) but not quoted <small>${bf.reasons.filter((r) => r !== 'unbent-not-bounded').map((r) => REASON[r] || r).join('; ')}</small>`]);
        else if (bf) rows.push([st && st.offsetKm ? 'Two thicknesses, this section' : 'Two thicknesses', '<small>one thickness explains this section as well as two</small>']);
    }
    if (bf && bf.ageRange) {   // our own age grid under the profile replaces the published table's single age for the site
        const ageRow = [st && st.offsetKm ? 'Sea-floor age, this section' : 'Sea-floor age under the profile', `${Math.round(bf.ageRange[0])}–${Math.round(bf.ageRange[1])} million years <small>Seton et al. 2020</small>`];
        const k = rows.findIndex((r) => r[0] === 'Sea-floor age'); if (k >= 0) rows[k] = ageRow; else rows.push(ageRow);
    }
    if (bf && bf.sediment) rows.push([st && st.offsetKm ? 'Sediment, this section' : 'Sediment on the plate', `${Math.round(bf.sediment.range[0])}–${Math.round(bf.sediment.range[1])} m <small>GlobSed; its weight taken off before the fit (Zhang et al. 2018, ρ 2000 kg/m³)</small>`]);
    if (f && f.quality === 'good') {
        rows.push([st && st.offsetKm ? 'Outer rise, this section' : 'Outer rise', `<b>${Math.round(f.wb)} m</b> high, ${Math.round(f.xb)} km seaward of the trench <small>modelled fit</small>`]);
        rows.push(['Regional slope', `${Math.abs(f.slope) < 0.05 ? 'level' : `${Math.abs(f.slope).toFixed(1)} m per km, ${f.slope > 0 ? 'deepening' : 'shoaling'} seaward`} <small>fitted with the rise</small>`]);
    }
    facts.innerHTML = `<dl class="sf-dl">${rows.map((r) => `<dt>${r[0]}</dt><dd>${r[1]}</dd>`).join('')}</dl>`;
    const bar = $('sf-flex-stations');
    if (al && al.stations.length > 1) {
        bar.innerHTML = '<span>Along the trench:</span>' + al.stations.map((o) => { const g = o.flexure && o.flexure.quality === 'good';
            return `<button type="button" data-station="${o.offsetKm}" class="${g ? 'ok' : ''}" aria-pressed="${o === st}" title="${g ? 'passes every test' : 'rejected'}"><i></i>${o.offsetKm === 0 ? 'here' : (o.offsetKm > 0 ? '+' : '−') + Math.abs(o.offsetKm) + ' km'}${g ? ` · ${Math.round(o.flexure.elastic.teKm)} km` : ''}</button>`; }).join('');
        for (const b of bar.querySelectorAll('button')) b.addEventListener('click', () => { S.station = +b.dataset.station; renderPlates(); });
    }
    renderFlex(view, bf); renderDeep(t);
    const notes = [];
    if (s.orogen) notes.push('Bird flags this stretch as lying in a zone of diffuse deformation, where rigid-plate rates are least reliable.');
    if (s.near && s.obliquityDeg > 70 && s.family !== 'sliding') notes.push('The plates here move almost parallel to the boundary: it is mostly sliding, not closing.');
    $('sf-plates-note').innerHTML = notes.join(' ');
}
function renderFlex(t, bf = null) {
    const host = $('sf-flex-chart'), f = t.flexure;
    if (!t.profile) { host.innerHTML = `<div class="sf-empty">${WHY[t.why] || 'No bending-plate model here.'}</div>`; return; }
    const pts = t.profile.filter((p) => p.depth != null && p.x >= -30);
    const W = Math.max(300, host.clientWidth || 520), H = 280, m = { l: 50, r: 12, t: 10, b: 32 };
    const xMax = Math.max(...pts.map((p) => p.x)), xMin = -30;
    const far = pts.filter((p) => p.x >= 20), lo = Math.min(...far.map((p) => p.depth)) - 250, hi = Math.max(...pts.map((p) => p.depth)) + 100;
    const x = (v) => m.l + (v - xMin) / (xMax - xMin) * (W - m.l - m.r), y = (d) => m.t + (Math.min(hi, Math.max(lo, d)) - lo) / (hi - lo) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Depth seaward of the trench with the elastic-plate fit' });
    const tk = ticks(lo, hi, 5);
    for (const v of tk) { svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--sf-grid)' })); svg.appendChild(el('text', { x: m.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, `${(v / 1000).toFixed(1)} km`)); }
    for (const v of ticks(0, xMax, 5)) svg.appendChild(el('text', { x: x(v), y: H - m.b + 14, 'text-anchor': 'middle' }, `${v} km`));
    svg.appendChild(el('text', { x: W - m.r, y: H - 4, 'text-anchor': 'end' }, 'distance seaward of the trench axis'));
    const good = f && f.quality === 'good';
    if (f) {
        svg.appendChild(el('line', { x1: x(0), x2: x(xMax), y1: y(flexureReference(0, f)), y2: y(flexureReference(xMax, f)), stroke: '#8f98ad', 'stroke-dasharray': '2 4' }));
        const curve = []; for (let v = 0; v <= xMax; v += 2) curve.push(`${x(v).toFixed(1)},${y(flexureReference(v, f) - flexureHeight(v, f)).toFixed(1)}`);
        svg.appendChild(el('path', { d: 'M' + curve.join('L'), fill: 'none', stroke: 'var(--sf-s2)', 'stroke-width': 2, 'stroke-dasharray': good ? '' : '5 4', 'stroke-opacity': good ? 1 : 0.6 }));
    }
    if (bf && (bf.accepted || bf.needed)) {
        const c2 = []; for (let v = 0; v <= Math.min(xMax, bf.reachKm); v += 2) c2.push(`${x(v).toFixed(1)},${y(brokenDepth(bf, v)).toFixed(1)}`);
        svg.appendChild(el('path', { d: 'M' + c2.join('L'), fill: 'none', stroke: 'var(--sf-s3)', 'stroke-width': 2, 'stroke-dasharray': bf.accepted ? '' : '5 4', 'stroke-opacity': bf.accepted ? 1 : 0.6, class: 'sf-two' }));
        svg.appendChild(el('line', { x1: x(bf.xrKm), x2: x(bf.xrKm), y1: m.t, y2: H - m.b, stroke: 'var(--sf-s3)', 'stroke-opacity': .5, 'stroke-dasharray': '1 3' }));
        svg.appendChild(el('text', { x: x(bf.xrKm) + 4, y: H - m.b - 6 }, 'break'));
    }
    for (const r of (f ? f.masked : [])) svg.appendChild(el('rect', { x: x(r.x0 - 1), y: m.t, width: Math.max(2, x(r.x1 + 1) - x(r.x0 - 1)), height: H - m.t - m.b, fill: '#8f98ad', 'fill-opacity': .16, class: 'sf-masked' }));
    let d = '', pen = false; for (const p of t.profile) { if (p.depth == null || p.x < xMin) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.depth).toFixed(1)}`; pen = true; }
    svg.appendChild(el('path', { d, fill: 'none', stroke: 'var(--sf-s1)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    if (good) { svg.appendChild(el('circle', { cx: x(f.xb), cy: y(flexureReference(f.xb, f) - f.wb), r: 4.5, fill: 'var(--sf-s2)', stroke: '#0b1120', 'stroke-width': 2 })); svg.appendChild(el('text', { x: x(f.xb), y: y(flexureReference(f.xb, f) - f.wb) - 9, 'text-anchor': 'middle', class: 't-strong' }, `outer rise, ${Math.round(f.wb)} m`)); }
    const cross = el('line', { y1: m.t, y2: H - m.b, stroke: '#e3eaf6', 'stroke-opacity': .5, visibility: 'hidden' }); svg.appendChild(cross);
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }); svg.appendChild(hit);
    const firstWide = t.profile.find((p) => p.src === 'wide' && p.depth != null && p.x > 0), wst = S.custom ? null : S.wides.get(S.id);
    const tail = firstWide ? (firstWide.x < 20 ? ' <small>This cross-section is read from the wider, coarser window (3.7 km grid).</small>' : ` <small>Beyond ${Math.round(firstWide.x)} km the profile is read from a wider, coarser window (3.7 km grid).</small>`) : wst === 'loading' ? ' <small>Loading the wider window…</small>' : wst === 'down' ? ' <small>The wider window could not be loaded; this is the near field only.</small>' : '';
    const base0 = !f ? esc(WHY[t.why] || '') : good
        ? `The curve fits to <b>${Math.round(f.rms)} m</b>; a straight slope fits to ${Math.round(f.lineRms)} m and a flat floor to ${Math.round(f.flatRms)} m.${f.maskedKm ? ` ${Math.round(f.maskedKm)} km left out as seamounts.` : ''}`
        : `<b>${t.station && t.station.offsetKm ? 'This cross-section is rejected' : 'No stiffness is quoted here'}:</b> ${f.reasons.map((r) => REASON[r] || r).join('; ')}. <small>The dashed curve is the rejected fit.</small>`;
    const two = bf && (bf.accepted || bf.needed) ? ` <span>${bf.reference === 'age' ? (bf.sediment ? 'With sediment unloaded and cooling subsidence removed, a' : 'With cooling subsidence removed, a') : 'A'} plate ${Math.round(bf.temKm)} km thick near the trench and ${bf.teMStatus === 'lower-bound' ? 'at least ' + Math.round(bf.intervals.teM[0]) : Math.round(bf.teMKm)} km beyond ${bf.xrKm} km fits to <b>${Math.round(bf.rms)} m</b>${bf.accepted ? '' : ' (not quoted)'}.</span>` : '';
    const base = base0 + two + tail;
    $('sf-flex-read').innerHTML = base;
    hit.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(), xv = ((e.clientX - r.left) / r.width * W - m.l) / (W - m.l - m.r) * (xMax - xMin) + xMin; let b = pts[0]; for (const p of pts) if (Math.abs(p.x - xv) < Math.abs(b.x - xv)) b = p;
        cross.setAttribute('x1', x(b.x)); cross.setAttribute('x2', x(b.x)); cross.setAttribute('visibility', 'visible');
        $('sf-flex-read').innerHTML = `${Math.round(b.x)} km: <b>${fmt.m(b.depth)}</b> measured <small>median of ${b.n} sections${b.src === 'wide' ? ', wide 3.7 km grid' : ''}</small>${f && b.x >= 0 ? ` · ${fmt.m(flexureReference(b.x, f) - flexureHeight(b.x, f))} ${good ? 'model' : 'rejected fit'}` : ''}`; });
    hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); $('sf-flex-read').innerHTML = base; });
    host.appendChild(svg);
    const ln = (c, dash, label) => `<span><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="${c}" stroke-width="2" ${dash ? `stroke-dasharray="${dash}"` : ''}/></svg>${label}</span>`;
    $('sf-flex-keys').innerHTML = ln('var(--sf-s1)', '', 'Sea floor, median of nine sections') + (f ? ln('var(--sf-s2)', good ? '' : '5 4', good ? 'Elastic-plate model' : 'Elastic-plate fit (rejected)') + ln('#8f98ad', '2 4', 'Undisturbed sea floor in the fit') + (bf && (bf.accepted || bf.needed) ? ln('var(--sf-s3)', bf.accepted ? '' : '5 4', `Two thicknesses${bf.accepted ? '' : ' (not quoted)'}`) : '') + (f.masked.length ? '<span><svg width="14" height="10"><rect width="14" height="10" fill="#8f98ad" fill-opacity=".3"/></svg>Left out as seamounts</span>' : '') : '');
}
function renderDeep(t) {
    const host = $('sf-deep-chart'), sl = t.slab;
    if (!sl) { host.innerHTML = `<div class="sf-empty">${!S.slabs ? 'The slab model could not be loaded.' : t.why === 'mid-plate' ? 'No plate sinks near this point.' : 'No mapped slab lies along this cross-section.'}</div>`; return; }
    const slab = sl.profile.filter((p) => p.depthKm != null);
    const xMin = Math.min(-150, Math.floor(Math.min(...slab.map((p) => p.x)) / 50) * 50), xMax = 100, zMax = Math.min(700, Math.max(150, Math.ceil(Math.max(...slab.map((p) => p.depthKm)) / 50) * 50));
    const W = Math.max(300, host.clientWidth || 520), m = { l: 44, r: 12, t: 10, b: 32 }, kmPx = (W - m.l - m.r) / (xMax - xMin), H = Math.round(m.t + m.b + zMax * kmPx);
    const x = (v) => m.l + (v - xMin) * kmPx, y = (z) => m.t + z * kmPx;                        // ONE scale for both axes: true proportions
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'True-scale cross-section with the subducted plate' });
    for (let z = 0; z <= zMax; z += zMax > 300 ? 100 : 50) { svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: y(z), y2: y(z), stroke: 'var(--sf-grid)' })); svg.appendChild(el('text', { x: m.l - 6, y: y(z) + 3, 'text-anchor': 'end' }, z === 0 ? '0' : `${z} km`)); }
    const xs = (xMax - xMin) > 450 ? 200 : 100;
    for (let v = Math.ceil(xMin / xs) * xs; v < xMax; v += xs) svg.appendChild(el('text', { x: x(v), y: H - m.b + 14, 'text-anchor': 'middle' }, v === 0 ? 'trench' : `${Math.abs(v)} km`));
    svg.appendChild(el('text', { x: m.l, y: H - 4 }, '← landward')); svg.appendChild(el('text', { x: W - m.r, y: H - 4, 'text-anchor': 'end' }, 'seaward →'));
    if (t.profile) { let d = '', pen = false; for (const p of t.profile) { if (p.depth == null || p.x < xMin || p.x > xMax) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.depth / 1000).toFixed(1)}`; pen = true; } if (d) svg.appendChild(el('path', { d, fill: 'none', stroke: 'var(--sf-s1)', 'stroke-width': 2 })); }
    svg.appendChild(el('path', { d: 'M' + slab.map((p) => `${x(p.x).toFixed(1)},${y(p.depthKm).toFixed(1)}`).join('L'), fill: 'none', stroke: FAMILY_STYLE.subduction.hex, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
    const mid = slab[Math.floor(slab.length / 2)]; svg.appendChild(el('text', { x: x(mid.x) + 10, y: y(mid.depthKm) + 14, class: 't-strong' }, 'top of the sinking plate'));
    host.appendChild(svg);
    const ln = (c, label) => `<span><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="${c}" stroke-width="2.5"/></svg>${label}</span>`;
    $('sf-deep-keys').innerHTML = ln('var(--sf-s1)', 'Sea floor (this page\'s grid)') + ln(FAMILY_STYLE.subduction.hex, 'Top of the subducted plate (USGS Slab2)');
    $('sf-deep-read').innerHTML = `At true scale the deepest trench on Earth is a notch.` + (sl.dipDeg != null ? ` The plate goes down at about <b>${Math.round(sl.dipDeg)}°</b> at 100 km depth.` : '');
}

// ── sounding ─────────────────────────────────────────────────────────────────
function firePing() {
    const d = S.detail; if (!d) return;
    S.pingShown = true; renderSound(); pushStage(false);
    if (S.stage && d.echo) S.stage.ping({ lat: d.point.lat, lon: d.point.lon, depth: d.point.depth, hit: d.echo.hit.offKm > 0.05 ? d.echo.hit : null });
}
function renderSound() {
    const d = S.detail, out = [];
    $('sf-sound-sub').textContent = `${fmt.latlon(d.point.lat, d.point.lon)} · grid depth ${fmt.m(d.point.depth)}`;
    if (d.ping) {
        const g = d.ping, short = g.depthM < d.point.depth - 1;
        out.push(`<div class="sf-inst"><h3>1 · Echo time <small>a sounder measures seconds, not metres</small></h3>
          <div class="sf-big">${g.twoWayS.toFixed(3)} s <small style="font-size:.72rem;font-weight:400;color:var(--sf-ink-3)">there and back${short ? ` to ${fmt.m(g.depthM)}` : ''}</small></div>
          <dl class="sf-dl"><dt>At an assumed ${g.nominal.toFixed(0)} m/s</dt><dd>${fmt.m(g.naiveDepth)} <small>${Math.abs(Math.round(g.errorM)).toLocaleString('en-US')} m too ${g.errorM < 0 ? 'shallow' : 'deep'}</small></dd>
          <dt>Real mean sound speed</dt><dd>${g.meanSpeed.toFixed(1)} m/s <small>from this column's temperature, salinity and pressure</small></dd>
          <dt>Corrected depth</dt><dd>${fmt.m(g.depthM)} <small>± ${Math.round(g.speedUncertaintyM)} m from the sound-speed formula alone</small></dd></dl>
          ${short ? `<div class="sf-note">The column here ends at ${fmt.m(g.depthM)}; the echo is timed only through water the column describes.</div>` : ''}</div>`);
    } else out.push(`<div class="sf-inst"><h3>1 · Echo time</h3><div class="sf-empty">No temperature cast near this point, so there is no sound-speed profile to time an echo through. Nothing is assumed in its place.</div></div>`);
    if (d.echo) {
        const e = d.echo, side = e.hit.offKm > 0.05;
        out.push(`<div class="sf-inst"><h3>2 · Beam <small>the first echo comes from the nearest sea floor in the cone</small></h3>
          <dl class="sf-dl"><dt>Footprint at this depth</dt><dd>${fmt.km(e.footprintM / 1000, e.footprintM < 2000 ? 2 : 1)} across <small>${e.beamDeg}° beam</small></dd>
          <dt>First return</dt><dd>${side ? `${fmt.m(e.apparentDepth)} <small>a side echo from ${fmt.km(e.hit.offKm)} away, ${Math.abs(Math.round(e.biasM)).toLocaleString('en-US')} m too shallow</small>` : `${fmt.m(e.apparentDepth)} <small>from directly below: no side echo on this grid</small>`}</dd></dl>
          <div class="sf-note">${S.pingShown ? (side ? 'The orange line in the 3D block is that side echo.' : 'The pulse went straight down and back.') : 'Press <b>Ping</b> on the 3D block to watch it.'}</div></div>`);
    }
    if (d.pressure) out.push(`<div class="sf-inst"><h3>3 · Pressure gauge <small>how landers and submersibles do it</small></h3>
          <dl class="sf-dl"><dt>Pressure on the floor</dt><dd>${Math.round(d.pressure.dbar).toLocaleString('en-US')} dbar <small>${d.pressure.MPa.toFixed(1)} MPa · ${Math.round(d.pressure.atm).toLocaleString('en-US')} atmospheres</small></dd>
          <dt>Converts back to</dt><dd>${fmt.m(d.pressure.depthM)} <small>standard-ocean formula, good to about 0.1–0.2 %</small></dd></dl></div>`);
    $('sf-sound-body').innerHTML = out.join('');
}

// ── cross-section ────────────────────────────────────────────────────────────
function renderSection() {
    const d = S.detail, host = $('sf-section-chart'), W = Math.max(320, host.clientWidth || 560), H = 300, m = { l: 52, r: 12, t: 10, b: 32 };
    const sec = d.section.filter((p) => p.depth != null);
    $('sf-section-sub').textContent = `240 km along bearing ${Math.round(d.sectionAzimuth)}°${d.axis && d.axis.defined ? ', across the deepest line' : ''}`;
    host.textContent = '';
    if (sec.length < 3) { host.innerHTML = '<div class="sf-empty">The section leaves this window.</div>'; return; }
    const maxD = Math.max(1000, Math.ceil(Math.max(...sec.map((p) => p.depth)) / 1000) * 1000), minD = Math.min(0, Math.floor(Math.min(...sec.map((p) => p.depth)) / 1000) * 1000);
    const x = (s) => m.l + (s + 120) / 240 * (W - m.l - m.r), y = (dep) => m.t + (dep - minD) / (maxD - minD) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Depth along the cross-section' });
    for (const v of ticks(minD, maxD, 5)) { svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--sf-grid)' })); svg.appendChild(el('text', { x: m.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, v === 0 ? 'sea level' : `${(v / 1000).toFixed(0)} km`)); }
    for (const v of [-100, -50, 0, 50, 100]) svg.appendChild(el('text', { x: x(v), y: H - m.b + 14, 'text-anchor': 'middle' }, `${v} km`));
    svg.appendChild(el('rect', { x: m.l, y: y(Math.max(0, minD)), width: W - m.l - m.r, height: y(maxD) - y(Math.max(0, minD)), fill: 'rgba(57,135,229,.10)' }));
    let path = `M${x(sec[0].s)},${y(maxD)}`; for (const p of sec) path += `L${x(p.s).toFixed(1)},${y(p.depth).toFixed(1)}`; path += `L${x(sec[sec.length - 1].s)},${y(maxD)}Z`;
    svg.appendChild(el('path', { d: path, fill: '#1c2740', stroke: 'none' }));
    svg.appendChild(el('path', { d: 'M' + sec.map((p) => `${x(p.s).toFixed(1)},${y(p.depth).toFixed(1)}`).join('L'), fill: 'none', stroke: 'var(--sf-s1)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    if (maxD > 6000) { svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: y(6000), y2: y(6000), stroke: '#8f98ad', 'stroke-dasharray': '3 4' })); svg.appendChild(el('text', { x: W - m.r - 2, y: y(6000) - 4, 'text-anchor': 'end' }, 'hadal zone below 6 km')); }
    svg.appendChild(el('line', { x1: x(0), x2: x(0), y1: y(Math.max(0, minD)), y2: y(d.point.depth), stroke: '#9fe8ff' }));
    svg.appendChild(el('circle', { cx: x(0), cy: y(d.point.depth), r: 4.5, fill: '#9fe8ff', stroke: '#0b1120', 'stroke-width': 2 }));
    const cross = el('line', { y1: m.t, y2: H - m.b, stroke: '#e3eaf6', 'stroke-opacity': .5, visibility: 'hidden' }); svg.appendChild(cross);
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }); svg.appendChild(hit);
    const ve = ((W - m.l - m.r) / 240) / ((H - m.t - m.b) / ((maxD - minD) / 1000));
    const base = `Deepest on this line ${fmt.m(Math.max(...sec.map((p) => p.depth)))} · steepest slope ${d.steepest.deg.toFixed(0)}° <small>between 1 km samples</small>`;
    $('sf-section-read').innerHTML = base;
    hit.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(), sx = (e.clientX - r.left) / r.width * W, s = (sx - m.l) / (W - m.l - m.r) * 240 - 120; let b = sec[0]; for (const p of sec) if (Math.abs(p.s - s) < Math.abs(b.s - s)) b = p; cross.setAttribute('x1', x(b.s)); cross.setAttribute('x2', x(b.s)); cross.setAttribute('visibility', 'visible'); $('sf-section-read').innerHTML = `${b.s.toFixed(0)} km: <b>${fmt.m(b.depth)}</b> <small>${fmt.latlon(b.lat, b.lon)}</small>`; });
    hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); $('sf-section-read').innerHTML = base; });
    host.appendChild(svg);
    $('sf-section-note').innerHTML = `Drawn ${(1 / ve).toFixed(0)}× taller than true scale. `
        + (d.axis && d.axis.defined ? `The line runs across the direction along which the floor is deepest. ` : `No clear trench axis in this window, so the line runs east–west. `)
        + `Within this window ${Math.round(d.hyps.hadalAreaKm2).toLocaleString('en-US')} km² of floor lies below 6 km.`;
}

// ── water column: three small multiples on ONE depth axis ────────────────────
function renderCastPicker() {
    const d = S.detail, sel = $('sf-cast'), ids = d.casts.map((c) => c.wod_cast).join('|');
    if (sel.dataset.ids !== S.id + ':' + ids) {
        sel.textContent = '';
        for (const c of d.casts.slice().sort((a, b) => b.max_depth_m - a.max_depth_m)) sel.add(new Option(`${c.date} · to ${Math.round(c.max_depth_m).toLocaleString('en-US')} m · ${Math.round(c.km)} km away`, c.wod_cast));
        sel.dataset.ids = S.id + ':' + ids;
    }
    sel.disabled = !d.casts.length;
    if (d.cast) sel.value = d.cast.wod_cast;
    const c = d.cast;
    $('sf-cast-meta').innerHTML = c ? `<small>${esc(c.platform ? c.platform.split('(')[0].trim() : 'platform not recorded')}${c.country ? ', ' + esc(c.country) : ''} · ${c.dataset === 'ctd' ? 'CTD' : c.dataset === 'pfl' ? 'profiling float' : 'bottle cast'} · WOD cast ${c.wod_cast}</small>` : '';
}
function renderColumn() {
    const d = S.detail, host = $('sf-column-chart'); host.textContent = '';
    $('sf-column-table').textContent = '';
    if (!d.column) {
        $('sf-column-sub').textContent = ''; $('sf-column-keys').textContent = ''; $('sf-column-read').textContent = '';
        host.innerHTML = `<div class="sf-empty">${S.casts ? (S.id === 'custom' ? 'No archived cast in this page\'s set lies within 150 km of this point, so there is no temperature profile here. Nothing is invented in its place.' : 'No archived cast within 150 km of this site reaches 2 km depth, so there is no profile to show. Nothing is invented in its place.') : 'The cast archive could not be loaded.'}</div>`;
        $('sf-column-note').textContent = ''; return;
    }
    const col = d.column, L = col.levels.filter((l) => l.z <= d.reach + 1e-6), hasS = col.salinity !== 'assumed';
    const W = Math.max(320, host.clientWidth || 900), narrow = W < 640, H = narrow ? 420 : 380, m = { l: 50, r: 10, t: 22, b: 30 }, gap = 26;
    const panels = [
        { key: 't', title: 'Temperature, °C', color: 'var(--sf-s1)' },
        ...(hasS ? [{ key: 's', title: 'Salinity', color: 'var(--sf-s4)' }] : []),
        { key: 'c', title: 'Sound speed, m/s', color: 'var(--sf-s2)' },
    ];
    const pw = (W - m.l - m.r - gap * (panels.length - 1)) / panels.length;
    const maxZ = Math.max(1000, Math.ceil(d.floorDepth / 1000) * 1000), y = (z) => m.t + z / maxZ * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Temperature, salinity and sound speed against depth' });
    for (const v of ticks(0, maxZ, 6)) svg.appendChild(el('text', { x: m.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, v === 0 ? '0' : `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} km`));
    const scales = [];
    panels.forEach((p, k) => {
        const x0 = m.l + k * (pw + gap);
        // temperature panel: the deep sea is the subject, so the axis is the range BELOW 1 km (the warm surface runs off-scale and says so)
        const src = p.key === 't' ? L.filter((l) => l.z >= 1000) : (p.key === 's' ? L.filter((l) => l.sKind === 'measured') : L);
        let vals = src.map((l) => l[p.key]); if (p.key === 't') vals = vals.concat(src.map((l) => l.theta));
        let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.08 || 0.05; lo -= pad; hi += pad;
        const x = (v) => x0 + (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * pw;
        scales.push({ p, x0, x, lo, hi });
        svg.appendChild(el('rect', { x: x0, y: m.t, width: pw, height: H - m.t - m.b, fill: 'rgba(140,190,255,.03)', stroke: 'var(--sf-grid)' }));
        svg.appendChild(el('text', { x: x0, y: 12, class: 't-strong' }, p.title + (p.key === 't' ? ' (scale set below 1 km)' : '')));
        const tk = ticks(lo, hi, narrow ? 2 : 4), step = tk.length > 1 ? tk[1] - tk[0] : 1;
        for (const v of tk) { svg.appendChild(el('line', { x1: x(v), x2: x(v), y1: m.t, y2: H - m.b, stroke: 'var(--sf-grid)' })); svg.appendChild(el('text', { x: x(v), y: H - m.b + 14, 'text-anchor': 'middle' }, tickText(v, step))); }
        for (const v of ticks(0, maxZ, 6)) svg.appendChild(el('line', { x1: x0, x2: x0 + pw, y1: y(v), y2: y(v), stroke: 'var(--sf-grid)' }));
        if (d.floorDepth <= maxZ) svg.appendChild(el('line', { x1: x0, x2: x0 + pw, y1: y(d.floorDepth), y2: y(d.floorDepth), stroke: '#8f98ad', 'stroke-width': 1.5 }));
        const line = (pts, attrs) => pts.length > 1 && svg.appendChild(el('path', { d: 'M' + pts.map((l) => `${x(l[attrs.f || p.key]).toFixed(1)},${y(l.z).toFixed(1)}`).join('L'), fill: 'none', 'stroke-linejoin': 'round', ...attrs.a }));
        const meas = L.filter((l) => l.kind === 'measured'), mod = L.filter((l) => l.kind === 'model');
        if (p.key === 't') line(L, { f: 'theta', a: { stroke: 'var(--sf-s3)', 'stroke-width': 1.5 } });
        if (p.key === 's') line(meas.filter((l) => l.sKind === 'measured'), { a: { stroke: p.color, 'stroke-width': 2 } });
        else {
            line(meas, { a: { stroke: p.color, 'stroke-width': 2 } });
            if (mod.length) line([meas[meas.length - 1], ...mod], { a: { stroke: p.color, 'stroke-width': 2, 'stroke-dasharray': '5 4' } });
        }
    });
    const tx = scales[0], bottom = L[L.length - 1];
    svg.appendChild(el('circle', { cx: tx.x(bottom.t), cy: y(bottom.z), r: 4.5, fill: 'var(--sf-s1)', stroke: '#0b1120', 'stroke-width': 2 }));
    svg.appendChild(el('text', { x: tx.x(bottom.t) + (tx.x(bottom.t) > tx.x0 + pw * 0.6 ? -8 : 8), y: y(bottom.z) - 6, 'text-anchor': tx.x(bottom.t) > tx.x0 + pw * 0.6 ? 'end' : 'start', class: 't-strong' }, `${bottom.t.toFixed(2)} °C at the floor`));
    if (d.tMin && !d.tMin.atFloor && d.tMin.z <= d.reach) { svg.appendChild(el('circle', { cx: tx.x(d.tMin.t), cy: y(d.tMin.z), r: 3.5, fill: '#0b1120', stroke: 'var(--sf-s1)', 'stroke-width': 2 })); svg.appendChild(el('text', { x: tx.x(d.tMin.t) + 8, y: y(d.tMin.z) + 3 }, `coldest ${d.tMin.t.toFixed(2)} °C`)); }
    const cross = el('line', { x1: m.l, x2: W - m.r, stroke: '#e3eaf6', 'stroke-opacity': .5, visibility: 'hidden' }); svg.appendChild(cross);
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }); svg.appendChild(hit);
    const base = `Bottom water <b>${fmt.t(d.floor.t)}</b> <small>${fmt.kind(d.floor.kind)}</small>` + (d.tMin && !d.tMin.atFloor ? ` · coldest ${fmt.t(d.tMin.t)} at ${fmt.m(d.tMin.z)}, <b>${(bottom.t - d.tMin.t).toFixed(2)} °C warmer at the floor</b>` : '') + (d.sofar && d.sofar.interior ? ` · sound channel at ${fmt.m(d.sofar.z)}` : '');
    $('sf-column-read').innerHTML = base;
    hit.addEventListener('pointermove', (e) => {
        const r = svg.getBoundingClientRect(), z = ((e.clientY - r.top) / r.height * H - m.t) / (H - m.t - m.b) * maxZ; let b = L[0]; for (const l of L) if (Math.abs(l.z - z) < Math.abs(b.z - z)) b = l;
        cross.setAttribute('y1', y(b.z)); cross.setAttribute('y2', y(b.z)); cross.setAttribute('visibility', 'visible');
        $('sf-column-read').innerHTML = `${fmt.m(b.z)} <small>${b.kind === 'model' ? 'modelled' : 'measured'}</small>: <b>${fmt.t(b.t, 3)}</b> · potential ${fmt.t(b.theta, 3)}${hasS ? ` · salinity ${b.s.toFixed(3)}${b.sKind === 'measured' ? '' : ' <small>(' + b.sKind + ')</small>'}` : ''} · sound ${b.c.toFixed(1)} m/s · ${Math.round(b.p).toLocaleString('en-US')} dbar`;
    });
    hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); $('sf-column-read').innerHTML = base; });
    host.appendChild(svg);
    $('sf-column-sub').textContent = `measured to ${fmt.m(Math.min(col.measuredTo, d.reach))}${d.floor.kind === 'model' ? `, modelled for the last ${fmt.m(d.reach - col.measuredTo)}` : ', all the way to the floor'}`;
    const ln = (c, dash, label) => `<span><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="${c}" stroke-width="2" ${dash ? 'stroke-dasharray="5 4"' : ''}/></svg>${label}</span>`;
    $('sf-column-keys').innerHTML = ln('var(--sf-s1)', 0, 'Temperature, measured') + (d.floor.kind === 'model' ? ln('var(--sf-s1)', 1, 'Temperature, modelled (adiabat)') : '') + ln('var(--sf-s3)', 0, 'Potential temperature (compression removed)') + ln('#8f98ad', 0, 'Sea floor');
    const notes = [];
    notes.push(`The blue line is what a thermometer reads. The green line removes the heating from compression: where it runs straight down, the water is one mass and the blue line's warming with depth is pressure alone.`);
    if (d.withheld) { const w = d.withheld; notes.push(`<b>Model check on this cast:</b> hiding everything below ${fmt.m(w.cutDepth)} and predicting it, the adiabat is off by ${w.rms.adiabat.toFixed(3)} °C (rms over ${w.n} levels); holding temperature constant is off by ${w.rms.isothermal.toFixed(3)} °C, and extending the gradient above the cut by ${w.rms.gradient.toFixed(3)} °C.` + (w.rms.adiabat > w.rms.isothermal ? ` <b>Here the model loses:</b> the water below the cut is a different, colder mass, which the adiabat cannot know about.` : '')); }
    if (col.flags.includes('model-from-shallow')) notes.push(`<b>Caution:</b> this cast stops at ${fmt.m(col.measuredTo)}, above where deep water is reliably one mass. On real casts the model started this shallow is often too warm, because colder bottom water can lie underneath.`);
    if (col.flags.includes('long-model-gap')) notes.push(`<b>Caution:</b> more than ${fmt.m(MODEL_GAP_WARN_M)} of this column is modelled. Different water may lie below the cast.`);
    if (col.flags.includes('cast-deeper-than-grid')) notes.push(`This cast went deeper than the grid's floor here. The cast is the finer measurement; the grid cell is an average over about 1.8 km.`);
    if (col.flags.includes('outside-fitted-range')) notes.push(`Part of this column lies outside the range the seawater formulas were fitted on (0–40 °C, to 10,000 dbar); values there are a small extrapolation.`);
    if (col.salinity === 'assumed') notes.push(`This cast carries no usable salinity; 34.7 is assumed for sound speed and the adiabat.`); else if (col.salinity === 'partly') notes.push(`Salinity is missing at some levels and is bridged between measured ones.`);
    if (d.cast && d.cast.kmFromPoint > 30) notes.push(`The cast was taken ${Math.round(d.cast.kmFromPoint)} km from this point on ${d.cast.date}.`);
    $('sf-column-note').innerHTML = notes.join(' ');
    const step = Math.max(1, Math.ceil(L.length / 60));
    $('sf-column-table').innerHTML = `<table><thead><tr><th>Depth m</th><th>dbar</th><th>T °C</th><th>θ °C</th><th>Salinity</th><th>Sound m/s</th><th>Kind</th></tr></thead><tbody>`
        + L.filter((l, i) => i % step === 0 || i === L.length - 1).map((l) => `<tr><td>${l.z.toFixed(0)}</td><td>${l.p.toFixed(0)}</td><td>${l.t.toFixed(3)}</td><td>${l.theta.toFixed(3)}</td><td>${l.s.toFixed(3)}${l.sKind === 'measured' ? '' : '*'}</td><td>${l.c.toFixed(1)}</td><td>${l.kind}</td></tr>`).join('') + `</tbody></table>`;
}

// ── compare: floor temperature against depth ─────────────────────────────────
function renderCompare() {
    const host = $('sf-compare-chart'); host.textContent = '';
    const rows = S.rows.filter((r) => r.floorKind);
    $('sf-compare-keys').innerHTML = kindKeys() + '<span><svg width="14" height="14"><circle cx="7" cy="7" r="4.5" fill="none" stroke="#aab6cc" stroke-width="1.5" stroke-dasharray="2 2"/></svg>hollow = modelled bottom temperature</span>';
    if (!rows.length) { host.innerHTML = '<div class="sf-empty">No bottom temperatures to compare.</div>'; $('sf-compare-note').textContent = ''; return; }
    const W = Math.max(320, host.clientWidth || 900), H = 340, m = { l: 46, r: 16, t: 12, b: 34 };
    const cold = rows.filter((r) => r.floorT < 5), lo = Math.floor(Math.min(...rows.map((r) => r.floorT)) - 0.3), hi = Math.ceil(Math.max(...cold.map((r) => r.floorT)) + 0.3);
    const x = (z) => m.l + (z - 4000) / (11500 - 4000) * (W - m.l - m.r), y = (t) => m.t + (hi - Math.min(hi, t)) / (hi - lo) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Bottom temperature against depth for every site' });
    for (const v of ticks(lo, hi, 5)) { svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--sf-grid)' })); svg.appendChild(el('text', { x: m.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, `${v} °C`)); }
    for (let v = 4000; v <= 11000; v += 1000) svg.appendChild(el('text', { x: x(v), y: H - m.b + 14, 'text-anchor': 'middle' }, `${v / 1000} km`));
    svg.appendChild(el('text', { x: W - m.r, y: H - 4, 'text-anchor': 'end' }, 'depth of the floor'));
    const labelled = new Set(W < 560 ? ['mariana', 'south-sandwich', 'weddell', 'cayman'] : ['mariana', 'tonga', 'puerto-rico', 'south-sandwich', 'weddell', 'banda', 'cayman']);
    const warm = rows.filter((r) => r.floorT >= hi);
    let offN = 0;
    for (const r of rows) {
        const off = r.floorT >= hi, cx = x(Math.max(4000, r.gridDepth)), cy = off ? m.t + 4 + 16 * offN++ : y(r.floorT), st = KIND_STYLE[r.kind];
        const mk = shape(r.kind, cx, cy, 5.5, r.floorKind === 'model' ? { fill: '#0b1120', stroke: st.color, 'stroke-width': 2 } : {});
        const t = el('title', {}, `${r.name}: ${fmt.t(r.floorT)} ${fmt.kind(r.floorKind)} at ${fmt.m(r.gridDepth)}`); mk.appendChild(t);
        mk.style.cursor = 'pointer'; mk.addEventListener('click', () => { select(r.id, { show: true }); $('sf-stage-panel').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        mk.addEventListener('pointermove', (e) => tip($('sf-chart-tip'), mapTip(r), e)); mk.addEventListener('pointerleave', () => { $('sf-chart-tip').hidden = true; });
        svg.appendChild(mk);
        if (labelled.has(r.id) || off) svg.appendChild(el('text', { x: cx + (cx > W - 120 ? -9 : 9), y: cy + (cx > W - 120 ? -7 : 3), 'text-anchor': cx > W - 120 ? 'end' : 'start', class: 't-strong' }, (r.deep || r.name).replace(' Abyssal Plain', ' plain') + (off ? ` ${r.floorT.toFixed(1)} °C ↑` : '')));
    }
    host.appendChild(svg);
    $('sf-compare-note').innerHTML = `Open-ocean trenches climb to the right: their floors are warmer than the abyssal plains above them, by compression alone. `
        + (warm.length ? `${warm.map((r) => esc(r.name)).join(' and ')} sit${warm.length === 1 ? 's' : ''} off the top of the scale: a shallow sill keeps cold deep water out, so the basin fills with the warmer water at sill depth. ` : '')
        + `Polar sites sit lowest. Filled marks are measured; hollow marks are continued by the model.`;
}

boot();

// ── what has been measured (SEA_FLOOR_EARTH_PLAN.md S2) ──────────────────────
const pct = (f, d = 1) => f == null ? '—' : `${(100 * f).toFixed(d)} %`;
const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
function covLine(lat, lon) {
    if (!S.cov) return '';
    const c = coverageAt(S.cov.grid, lat, lon);
    if (c.measured == null) return '';
    return `<small>This 14 km cell: <b>${pct(c.measured, 0)}</b> of its sea floor measured by a ship${c.cls != null && c.measured > 0 ? ` (mostly ${esc(COV_CLASSES[c.cls])})` : ''}; the rest is predicted from satellite gravity.</small><br>`;
}
function diveSourceLine(c) {
    if (c.source === 'srtm15') {
        const v = c.survey;
        return `Depth from SRTM15+ V2.7 (15″, ~460 m cells, sampled onto a 1′ grid). `
            + (v && v.measuredShare != null ? `${pct(v.measuredShare, 0)} of the sea floor in this window was measured by a ship; the rest is predicted from satellite gravity. ` : '')
            + (v && v.deepest15s ? `Deepest 15″ cell: ${fmt.m(v.deepest15s.depth_m)}.` : '');
    }
    return `Depth from ETOPO1 (1′) — the 15″ SRTM15+ archive could not be read just now${c.fallback ? ` (${esc(c.fallback)})` : ''}, so this is the older, coarser grid.`;
}
function applyGlobeLayer() {
    if (!S.globe || !S.world) return;
    const ov = S.layerOverride;
    $('sf-measured').disabled = !S.cov || !!ov;
    if (ov) {                                         // the survey panel's priority / plan layer
        S.globe.setTexture(ov.rgba, ov.nx, ov.ny);
        S.globe.setWater(false); $('sf-water').disabled = true;
        $('sf-cov-keys').hidden = false; $('sf-cov-keys').innerHTML = ov.keys;
        return;
    }
    const on = !!(S.cov && $('sf-measured').checked);
    if (on) {
        if (!S.covTex) S.covTex = coverageTexture(S.cov.grid);
        S.globe.setTexture(S.covTex, S.cov.grid.nx, S.cov.grid.ny);
    } else S.globe.setTexture(worldTexture(S.world), S.world.nx, S.world.ny, { detail: true });
    // the translucent water shell tints the dark 'predicted' ocean blue, i.e. reads as measured: off while the layer is on
    S.globe.setWater(!on && $('sf-water').checked); $('sf-water').disabled = on;
    const keys = $('sf-cov-keys');
    keys.hidden = !on;
    if (on) keys.innerHTML = COV_CLASSES.slice(0, 5).map((n, k) => `<span><i class="sf-swatch" style="background:${rgb(CLASS_COLORS[k])}"></i>${esc(n)}</span>`).join('')
        + `<span><i class="sf-swatch" style="background:${rgb(PREDICTED_COLOR)};outline:1px solid var(--sf-line)"></i>predicted from satellite gravity</span>`
        + `<span><small>brightness = the measured share of each 14 km cell; any cell a sounding touched starts at ${Math.round(100 * MEASURED_FLOOR)} % so a single track still shows</small></span>`;
}
function bars(el, rows) {
    $(el).innerHTML = rows.map((r) => `<div class="sf-bar" title="${esc(r.title || '')}"><span>${esc(r.label)}</span><span class="sf-bar-track"><span class="sf-bar-fill" style="display:block;width:${Math.max(0, Math.min(100, 100 * (r.f || 0))).toFixed(2)}%${r.color ? `;background:${r.color}` : ''}"></span></span><span class="sf-bar-val">${r.text || pct(r.f)}</span></div>`).join('');
}
function renderCoverage() {
    const d = S.cov.doc, w = d.world;
    const km2 = (v) => `${(v / 1e6).toFixed(1)} million km²`;
    $('sf-cov-sub').textContent = `${d.source} · baked ${d.baked}`;
    $('sf-cov-head').innerHTML = `<b class="big">${pct(w.fraction)}</b> of the ocean floor has had its depth fixed by a ship or a survey — ${km2(w.measured_km2)} of ${km2(w.ocean_km2)}. `
        + `Everywhere else the depth is <b>predicted</b> from the shape of the sea surface measured by satellite altimeters, which blurs anything much smaller than a few kilometres. `
        + `Leaving out charts and compilations (not soundings in their own right) it is <b>${pct(w.fraction_without_charts)}</b>.`;
    bars('sf-cov-depth', d.by_depth.map((r) => ({ label: r.band, f: r.fraction, title: `${km2(r.ocean_km2)} of sea floor in this band` })));
    bars('sf-cov-basin', Object.entries(d.by_basin).filter(([, r]) => r.ocean_km2 > 1e5).map(([k, r]) => ({ label: k === 'isolated' ? 'not connected (Caspian)' : k, f: r.fraction, title: `${km2(r.ocean_km2)} of sea floor` })));
    const latLbl = (v) => v === 0 ? '0°' : `${Math.abs(v)}°${v > 0 ? 'N' : 'S'}`;
    bars('sf-cov-lat', d.by_latitude.slice().reverse().map((r) => { const [a, b] = r.band.split('..').map(Number); return { label: `${latLbl(b)} – ${latLbl(a)}`, f: r.fraction }; }));
    bars('sf-cov-size', [['15s', '15″ cells (~460 m)'], ['1m', '1′ cells (~1.9 km)'], ['5m', '5′ cells (~9 km)']].map(([k, l]) => ({ label: l, f: d.by_cell_size[k].fraction, title: d.by_cell_size[k].note })));
    bars('sf-cov-class', COV_CLASSES.slice(0, 5).map((n, k) => ({ label: n, f: d.by_class_km2[n] / w.ocean_km2, color: rgb(CLASS_COLORS[k]) })));
    $('sf-cov-note').innerHTML = `<b>How this is counted.</b> SRTM15+ (Tozer et al. 2019), the grid GEBCO is built on, records for every 15″ cell of ocean (about 460 m) which data set fixed its depth, or that none did and it was predicted from satellite gravity. `
        + `We add up the true area of every cell. The answer depends on the cell size: the same soundings "cover" more of the ocean when a cell counts as measured if any sounding touched it, so coarser cells give larger numbers — all three are shown above, and a figure quoted without its cell size is not comparable. `
        + `What measured it comes from the source list's own provider names (${esc(d.class_rule.metadata)}; ${d.unlisted_source_ids.toLocaleString('en-US')} source ids in V2.7 are newer than that list and are counted as "unlisted"). `
        + `The oceans are our own approximate split (${esc(d.basin_rule)}), not the official boundaries. Lakes are left out; land below sea level (the Caspian, the Dead Sea) is counted as ocean, about 0.1 %.`;
    $('sf-cov-sites').innerHTML = `<table><thead><tr><th>Site</th><th>Old 1′ grid deepest</th><th>SRTM15+ 15″ deepest</th><th>Difference</th></tr></thead><tbody>`
        + d.sites.map((r) => { const row = S.rows.find((x) => x.id === r.id); return `<tr><td>${esc(row ? row.name : r.id)}</td><td>${fmt.m(r.etopo1_deepest_m)}</td><td>${fmt.m(r.srtm15_deepest_m)}</td><td>${r.srtm15_deepest_m - r.etopo1_deepest_m > 0 ? '+' : ''}${(r.srtm15_deepest_m - r.etopo1_deepest_m).toLocaleString('en-US')} m</td></tr>`; }).join('')
        + `</tbody></table><p class="sf-note">The 28 site windows, their trench fits and the published comparisons still run on the old 1′ grid: moving them to SRTM15+ re-measures every fitted number on the page, which is its own piece of work. The globe and dives anywhere use SRTM15+ now.</p>`;
}
