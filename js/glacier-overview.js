/**
 * glacier-overview.js — Glacier Watch's global overview: a 3D globe carrying every tracked
 * glacier, with the list beside it. It is the first panel on glacier-watch.html.
 *
 * A RENDERER. It computes nothing about glaciers:
 *   • the markers, flowlines and their motion states are EarthView's own Glaciers layer
 *     (js/earth-glacier-layer.js — imported, never copied), fed data/glaciers/summary.json,
 *     which the engine derives from the archive. So a state here is the mid-glacier gauge's
 *     AS OF that glacier's archive date; the legend and every tooltip say so, and the page
 *     below adds the pairs published since.
 *   • "All glaciers" is EarthView's RGI 7.0 layer (js/earth-glacier-catalog-layer.js),
 *     imported only when switched on — nothing of the 274 531-glacier inventory is fetched
 *     before that.
 *   • rows, grouping, camera flights and the frame are js/glacier-overview-model.js (PURE).
 *
 * Camera rules (the site's): camera.up stays +Y and OrbitControls is built ONCE; the page
 * may START a flight or the slow spin, never HOLD the camera — any drag, wheel or pinch
 * ends both. The wheel zooms only after the globe has been pressed and until the pointer
 * leaves it: this panel opens the page, and a wheel that zoomed the globe would trap a
 * reader scrolling past. THE WHEEL IS THE PANEL'S OWN (captured before OrbitControls): eased in
 * ln(distance) and ANCHORED — the ground under the pointer stays under it (model `zoomStep` /
 * `turnBy`; api.zoomAnchored = false is the A/B). Flights are `flightPlan`: longer for a longer
 * turn, pulling back mid-way on a long one. The pixel ratio is capped at 2. (A wheel that zoomed would trap a
 * reader who is scrolling past it (the + / − buttons always work). A tap is a pointerup
 * within 6 px / 600 ms on event.timeStamp. Rendering stops while the panel is off screen.
 *
 * The map is NASA's Blue Marble (assets/earth, archival — not today's snow or cloud); the
 * rim glow is display. Marker size is fixed in pixels; flow dots' rate is log-compressed
 * (the layer's one disclosed dishonesty).
 *
 * Test hook: the object mountOverview returns (page: window.__glacierWatch.overview).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EarthGlacierLayer, STATE_STYLE, SUMMARY_URL, INDEX_URL } from './earth-glacier-layer.js';
import { IceSheetLayer, RAMP_MAX, rampPos, iceRampColor } from './glacier-ice-sheets.js';
import { fmtArea } from './ice-sheet-flow.js';
import * as M from './glacier-overview-model.js';

const FOV = 32, MIN_DIST = 1.14, MAX_DIST = 9, FOCUS_FRAC = 0.7;   // a selected glacier is framed at 0.7 of the whole-Earth distance for this frame's shape
const SPIN_RAD_S = 0.045;            // one turn in ~2.3 min — display
const HOME = { lat: 38, lon: -52 };  // opens on the North Atlantic: Alaska to the Alps in view
// Named views: where the camera stands (over lat/lon) and how close, as a share of the whole-Earth distance.
const VIEWS = {
    earth: { label: 'Whole Earth', frac: 1 },
    arctic: { label: 'Greenland', lat: 72, lon: -40, frac: 0.6 },
    antarctica: { label: 'Antarctica', lat: -89.2, lon: 0, frac: 0.66 },      // stood just off the pole on the Greenwich meridian, which then runs up the screen as on Antarctic maps
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const GLYPH = { faster: '▲', slower: '▼', normal: '●', undetectable: '○', unknown: '○' };

const CSS = `
#gw-overview .gw-go-wrap { display:flex; flex-direction:column; gap:10px; } #gw-overview .gw-go-wrap > * { margin:0; min-width:0; }
#gw-overview .gw-go-grid { display:grid; grid-template-columns:minmax(0, 1fr) 340px; gap:12px; }
#gw-go-globe { position:relative; height:clamp(400px, 60vh, 760px); border-radius:10px; overflow:hidden; border:1px solid var(--gw-line);
  background:radial-gradient(ellipse at 50% 46%, #0d1a33 0%, #060b17 58%, #03060d 100%); }
#gw-go-globe canvas { display:block; width:100%; height:100%; touch-action:none; cursor:grab; }
#gw-go-globe canvas.gw-go-hit { cursor:pointer; }
#gw-go-tools { z-index:4; top:10px; right:10px; display:flex; gap:6px; flex-wrap:wrap; padding:5px; justify-content:flex-end; max-width:calc(100% - 20px); }
#gw-go-legend { display:flex; flex-wrap:wrap; gap:8px 28px; align-items:flex-start; padding:8px 12px; border:1px solid var(--gw-line); border-radius:9px; background:rgba(20,30,52,.35); color:var(--gw-ink-2); font-size:.72rem; line-height:1.6; }
#gw-go-legend:empty { display:none; }
#gw-go-legend > div { min-width:0; flex:0 1 auto; }
#gw-go-legend b { color:var(--gw-ink); }
#gw-go-legend small { color:var(--gw-ink-3); font-size:inherit; }
#gw-go-legend canvas { display:block; width:220px; max-width:100%; height:9px; border-radius:2px; margin:4px 0 2px; }
#gw-go-legend .tk { display:flex; justify-content:space-between; width:220px; max-width:100%; font-variant-numeric:tabular-nums; }
#gw-go-legend i.hatch { display:inline-block; width:14px; height:9px; margin-right:5px; border-radius:2px; background:repeating-linear-gradient(135deg, #8f9eb3 0 3px, #5c6b85 3px 5px); }
.gw-go-seg { display:inline-flex; gap:4px; flex-wrap:wrap; justify-content:flex-end; }
#gw-go-stats { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:8px; }
.gw-go-stat { text-align:left; font:inherit; color:var(--gw-ink-2); background:rgba(20,30,52,.5); border:1px solid var(--gw-line); border-radius:9px; padding:8px 11px; cursor:pointer; min-height:44px; min-width:0; font-size:.7rem; line-height:1.45; }
.gw-go-stat:hover, .gw-go-stat:focus-visible { border-color:rgba(143,211,255,.5); outline:none; }
.gw-go-stat b { display:block; color:var(--gw-ink); font-size:.98rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.gw-go-stat u { text-decoration:none; display:block; color:var(--gw-accent); font-size:.66rem; letter-spacing:.05em; text-transform:uppercase; }
.gw-go-stat[data-state="down"] b { color:var(--gw-ink-3); font-size:.8rem; }
.gw-go-keys { display:flex; gap:4px 12px; flex-wrap:wrap; }
.gw-go-keys span { white-space:nowrap; }
.gw-go-keys i, .gw-go-row i { display:inline-block; width:9px; height:9px; transform:rotate(45deg); margin-right:6px; border:1.5px solid var(--c, #8a94a6); background:var(--c, #8a94a6); }
.gw-go-keys i[data-fill="0"], .gw-go-row i[data-fill="0"] { background:transparent; }
.gw-go-keys i.dot { transform:none; border-radius:50%; border:0; }
#gw-go-card { z-index:4; top:10px; left:10px; padding:10px 12px; width:min(300px, calc(100% - 20px)); line-height:1.5; font-size:.74rem; }
#gw-go-card[hidden], #gw-go-tip[hidden], #gw-go-mark[hidden] { display:none; }
#gw-go-card b.n { display:block; color:var(--gw-ink); font-size:.92rem; }
#gw-go-card .s { display:block; margin:5px 0 2px; font-weight:600; } #gw-go-card .ph { display:none; color:var(--gw-ink); }
#gw-go-card .big { color:var(--gw-ink); font-size:1.1rem; font-weight:700; }
#gw-go-card button, #gw-go-card a.go { margin-top:8px; width:100%; justify-content:center; border-color:rgba(143,211,255,.5); color:var(--gw-accent); }
#gw-go-card a.go { font:inherit; font-size:.74rem; background:rgba(14,24,44,.9); border:1px solid rgba(143,211,255,.5); border-radius:6px; padding:6px 10px; min-height:34px; display:inline-flex; align-items:center; text-decoration:none; box-sizing:border-box; }
#gw-go-card button.cl { position:absolute; top:6px; right:6px; width:28px; min-height:28px; height:28px; margin:0; padding:0; border-color:transparent; background:transparent; color:var(--gw-ink-3); font-size:1rem; }
#gw-go-card button.cl:hover { color:var(--gw-ink); } #gw-go-card b.n { padding-right:22px; }
#gw-go-pin { position:absolute; left:0; top:0; pointer-events:none; z-index:2; } #gw-go-pin[hidden] { display:none; }
#gw-go-pin::before { content:''; position:absolute; left:-9px; top:-9px; width:18px; height:18px; border-radius:50%; border:2px solid #ffd166; box-shadow:0 0 0 1.5px rgba(3,6,13,.85), inset 0 0 0 1.5px rgba(3,6,13,.85); }
#gw-go-pin::after { content:''; position:absolute; left:-2px; top:-2px; width:4px; height:4px; border-radius:50%; background:#ffd166; }
#gw-go-tip { position:absolute; z-index:3; pointer-events:none; background:rgba(4,8,16,.95); border:1px solid var(--gw-line); border-radius:6px; padding:6px 9px;
  font-size:.72rem; color:var(--gw-ink); line-height:1.45; max-width:280px; }
#gw-go-tip.pin { pointer-events:auto; } #gw-go-tip a { color:var(--gw-accent); } #gw-go-tip small { color:var(--gw-ink-3); }
#gw-go-mark { position:absolute; left:0; top:0; pointer-events:none; z-index:2; }
#gw-go-mark::before { content:''; position:absolute; left:-15px; top:-15px; width:30px; height:30px; border-radius:50%; border:2px solid #fff; box-shadow:0 0 0 1.5px rgba(3,6,13,.8), inset 0 0 0 1.5px rgba(3,6,13,.8); }
#gw-go-mark span { position:absolute; left:20px; top:-11px; white-space:nowrap; font-size:.74rem; font-weight:600; color:#fff; background:rgba(4,8,16,.85); border:1px solid var(--gw-line); border-radius:5px; padding:2px 7px; }
#gw-go-side { display:flex; flex-direction:column; min-width:0; height:clamp(400px, 60vh, 760px); }
#gw-go-side-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; flex-wrap:wrap; }
#gw-go-side-head b { font-size:.86rem; }
#gw-go-sort { font:inherit; font-size:.76rem; color:var(--gw-ink); background:rgba(10,16,30,.8); border:1px solid var(--gw-line); border-radius:6px; padding:5px 8px; min-height:34px; }
#gw-go-list { flex:1 1 auto; overflow-y:auto; overscroll-behavior:contain; padding-right:4px; scrollbar-width:thin; }
.gw-go-group { font-size:.68rem; letter-spacing:.04em; text-transform:uppercase; color:var(--gw-ink-3); margin:10px 2px 4px; }
.gw-go-group:first-child { margin-top:0; }
.gw-go-row { display:grid; grid-template-columns:auto minmax(0, 1fr) auto; align-items:center; gap:0 4px; width:100%; min-height:44px; text-align:left; font:inherit; color:var(--gw-ink);
  background:rgba(20,30,52,.5); border:1px solid transparent; border-radius:8px; padding:6px 9px; margin-bottom:3px; cursor:pointer; }
.gw-go-row:hover, .gw-go-row:focus-visible { border-color:rgba(143,211,255,.5); outline:none; }
.gw-go-row[aria-pressed="true"] { border-color:var(--gw-accent); background:rgba(40,70,110,.6); }
.gw-go-row .t { min-width:0; } .gw-go-row .t b { display:block; font-size:.8rem; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gw-go-row .t span { display:block; font-size:.68rem; color:var(--gw-ink-3); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gw-go-row .v { font-size:.72rem; color:var(--gw-ink-2); text-align:right; white-space:nowrap; padding-left:6px; font-variant-numeric:tabular-nums; }
.gw-go-row .v em { font-style:normal; color:var(--c); margin-right:3px; }
#gw-go-empty { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; text-align:center; padding:24px; color:var(--gw-ink-2); font-size:.8rem; }
@media (max-width: 1000px) { #gw-overview .gw-go-grid { grid-template-columns:minmax(0, 1fr); } #gw-go-side { height:auto; } #gw-go-list { max-height:46vh; }
  #gw-go-globe { height:clamp(340px, 58vh, 620px); } #gw-go-stats { grid-template-columns:repeat(2, minmax(0, 1fr)); } }
@media (max-width: 700px) {
  #gw-go-card { top:auto; bottom:8px; left:8px; right:8px; width:auto; padding:7px 10px; display:grid; grid-template-columns:minmax(0, 1fr) auto; column-gap:10px; align-items:center; }
  #gw-go-card .x, #gw-go-card br { display:none; } #gw-go-card b.n, #gw-go-card .s { grid-column:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } #gw-go-card .s { margin:0; }
  #gw-go-card .big, #gw-go-card .mid { display:none; } #gw-go-card .ph { display:inline; }
  #gw-go-card button, #gw-go-card a.go { grid-column:2; grid-row:1 / span 2; margin:0; width:auto; min-height:44px; white-space:nowrap; max-width:46vw; overflow:hidden; text-overflow:ellipsis; } #gw-go-card button.cl { display:none; }
  #gw-go-tools { left:8px; right:8px; top:8px; max-width:none; flex-wrap:nowrap; justify-content:flex-start; overflow-x:auto; scrollbar-width:none; padding:4px; gap:4px; }
  #gw-go-tools::-webkit-scrollbar { display:none; } .gw-go-seg { flex:0 0 auto; flex-wrap:nowrap; }
  #gw-go-tools button { padding:6px 9px; font-size:.7rem; white-space:nowrap; }
  #gw-go-legend { order:3; font-size:.68rem; gap:6px 18px; }
  #gw-go-globe { height:clamp(360px, 62svh, 560px); }
  #gw-go-stats { display:flex; overflow-x:auto; scrollbar-width:none; margin-inline:-2px; } .gw-go-stat { flex:0 0 46%; } #gw-go-stats { order:4; } #gw-go-note { order:5; } }
`;

function webgl() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }

/**
 * @param {HTMLElement} host   the #gw-overview section
 * @param {object} deps { fetchJson(url), onSelect(id), onExplore(id), reducedMotion? }
 */
export function mountOverview(host, { fetchJson, onSelect, onExplore, reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches } = {}) {
    if (!document.getElementById('gw-go-css')) { const st = document.createElement('style'); st.id = 'gw-go-css'; st.textContent = CSS; document.head.appendChild(st); }
    host.innerHTML = `<div class="gw-go-wrap">
      <div class="gw-go-head"><h2 style="margin:0">Around the world <small id="gw-go-sub">loading the tracked glaciers…</small></h2></div>
      <div id="gw-go-stats" role="group" aria-label="The ice at a glance"></div>
      <div class="gw-go-grid">
        <div id="gw-go-globe">
          <div class="gw-ov" id="gw-go-tools">
            <span class="gw-go-seg" role="group" aria-label="View">
              <button data-view="earth" title="Show the whole Earth">Whole Earth</button>
              <button data-view="arctic" title="Greenland and the Arctic">Greenland</button>
              <button data-view="antarctica" title="Antarctica and the South Pole">Antarctica</button>
            </span>
            <span class="gw-go-seg">
              <button id="gw-go-spin" aria-pressed="false" title="Turn the globe slowly">Spin</button>
              <button id="gw-go-zin" title="Zoom in" aria-label="Zoom in">+</button>
              <button id="gw-go-zout" title="Zoom out" aria-label="Zoom out">−</button>
            </span>
            <span class="gw-go-seg" role="group" aria-label="Layers">
              <button id="gw-go-tracked" aria-pressed="true" title="The glaciers this site tracks every few days">Tracked</button>
              <button id="gw-go-ice" aria-pressed="true" title="Measured surface flow of the Antarctic and Greenland ice sheets (NASA ITS_LIVE)">Ice-sheet flow</button>
              <button id="gw-go-all" aria-pressed="false" title="Every glacier in the Randolph Glacier Inventory 7.0 (loads about 2 MB)">All 274,531 glaciers</button>
            </span>
          </div>
          <div class="gw-ov" id="gw-go-card" hidden aria-live="polite"></div>
          <div id="gw-go-mark" hidden><span></span></div>
          <div id="gw-go-pin" hidden></div>
          <div id="gw-go-tip" hidden></div>
        </div>
        <div id="gw-go-side">
          <div id="gw-go-side-head"><b id="gw-go-count">Tracked glaciers</b>
            <label class="gw-sr" for="gw-go-sort">Order the list</label>
            <select id="gw-go-sort"><option value="region">By region</option><option value="speed">Fastest first</option><option value="name">A–Z</option></select></div>
          <div id="gw-go-list" role="group" aria-label="Tracked glaciers"></div>
        </div>
      </div>
      <div id="gw-go-legend" aria-label="Key to the globe"></div>
      <div class="gw-note" id="gw-go-note"></div></div>`;
    const $ = (id) => host.querySelector('#' + id);
    const api = { rows: [], selected: null, summary: null, status: 'loading', spinning: false, has3d: false };

    // ── the list + card (work without WebGL) ─────────────────────────────────
    const color = (s) => STATE_STYLE[s]?.color ?? '#8a94a6', fill = (s) => STATE_STYLE[s]?.fill ?? 0;
    function renderList() {
        const groups = M.groupRows(api.rows, $('gw-go-sort').value);
        $('gw-go-list').innerHTML = groups.map(g => (g.label ? `<div class="gw-go-group">${esc(g.label)} · ${g.rows.length}</div>` : '') + g.rows.map(r =>
            `<button class="gw-go-row" data-id="${esc(r.id)}" aria-pressed="${r.id === api.selected}" style="--c:${color(r.state)}" title="${esc(STATE_STYLE[r.state]?.label ?? r.state)}">` +
            `<i data-fill="${fill(r.state)}"></i><span class="t"><b>${esc(r.shortName)}</b><span>${esc(r.region)} · ${esc(r.kind)}</span></span>` +
            `<span class="v">${r.speed ? `<em>${GLYPH[r.state]}</em>${esc(r.speed)}` : r.state === 'unknown' ? 'no recent pairs' : 'below detection'}</span></button>`).join('')).join('');
    }
    function renderCard() {
        const r = api.rows.find(q => q.id === api.selected), el = $('gw-go-card');
        if (api.place) { el.hidden = false; el.innerHTML = placeCard(api.place); return; }
        if (!r) { el.hidden = true; return; }
        const mb = M.massBalanceText(r.massBalance);
        el.hidden = false;
        el.innerHTML = `<b class="n">${esc(r.name)}</b><span class="x">${esc(r.region)} · ${esc(r.country)} · ${esc(r.kind)}</span>` +
            `<span class="s" style="color:${color(r.state)}">${GLYPH[r.state]} ${esc(r.stateText || STATE_STYLE[r.state]?.label || r.state)}${r.speed ? `<span class="ph"> · ${esc(r.speed)}</span>` : ''}</span>` +
            (r.speed ? `<span class="big">${esc(r.speed)}</span><span class="mid"> mid-glacier</span><span class="x">, latest pair${r.latestEnd ? ` (to ${esc(r.latestEnd)})` : ''}</span><br>` : '') +
            `<span class="x">${mb ? `Field mass balance ${esc(mb)}<br>` : ''}Flowline ${r.flowlineKm.toFixed(1)} km · ${r.lat.toFixed(2)}°, ${r.lon.toFixed(2)}°<br></span>` +
            `<span class="x" style="color:var(--gw-ink-3)">State as of ${esc(r.asOf)} (the archive); the page below adds newer pairs.</span>` +
            `<button id="gw-go-explore">Explore this glacier ↓</button>`;
    }
    // a place the reader clicked that is not a tracked glacier: a point on an ice sheet, or an inventory glacier
    function placeCard(h) {
        const near = M.nearestRow(api.rows, h.lat, h.lon), close = `<button class="cl" id="gw-go-place-x" aria-label="Close" title="Close">×</button>`;
        const nearBtn = near ? `<button id="gw-go-near" data-id="${esc(near.row.id)}">${near.km < 150 ? 'Tracked here' : 'Nearest tracked'}: ${esc(near.row.shortName)} · ${near.km < 10 ? near.km.toFixed(1) : Math.round(near.km).toLocaleString('en-US')} km</button>` : '';
        const where = `${Math.abs(h.lat).toFixed(2)}° ${h.lat < 0 ? 'S' : 'N'}, ${Math.abs(h.lon).toFixed(2)}° ${h.lon < 0 ? 'W' : 'E'}`;
        if (h.kind === 'ice') {
            if (h.model) {
                const d = h.model.text;
                return close + `<b class="n">${esc(h.name)}</b><span class="x">${where} · <b style="color:#e9c46a">modelled</b></span>` +
                    `<span class="s" style="color:var(--gw-ink)"><span class="big">${esc(d.speed)}</span><span class="mid"> toward ${esc(d.toward)} on the map · modelled</span><span class="ph">${esc(d.speed)} · modelled</span></span>` +
                    `<span class="x" style="color:var(--gw-ink-3)">${h.gap ? `No satellite coverage south of ${Math.abs(h.gapEdgeLat).toFixed(1)}° S: ITS_LIVE's satellites do not pass over the pole. ` : `ITS_LIVE has no speed here. `}${esc(d.method)} ${esc(d.score)}</span>` + nearBtn;
            }
            const line = h.gap ? `No satellite coverage south of ${Math.abs(h.gapEdgeLat).toFixed(1)}° S`
                : Number.isFinite(h.v) ? `<span class="big">${esc(M.fmtSpeed(h.v))}</span><span class="mid"> mean surface speed</span><span class="ph">${esc(M.fmtSpeed(h.v))} · ${esc(h.classLabel)}</span>` : 'Ice not measured here';
            return close + `<b class="n">${esc(h.name)}</b><span class="x">${where}${h.gap ? '' : ` · ${esc(h.classLabel)}`}</span>` +
                `<span class="s" style="color:var(--gw-ink)">${line}</span>` +
                `<span class="x" style="color:var(--gw-ink-3)">${h.gap ? `The satellites behind NASA ITS_LIVE do not pass over the pole, so this mosaic is empty here. It is ice, but its speed is not in this product, and none is drawn.`
                    : Number.isFinite(h.v) ? `Observed multi-year mean (NASA ITS_LIVE), not today's speed.` : `ITS_LIVE's mask holds ice here but the mosaic has no speed for it.`}</span>` + nearBtn;
        }
        const a = h.area_km2, v = h.speed && (h.speed.state === 'moving' || h.speed.state === 'partly') ? `${h.speed.state === 'moving' ? 'typical' : 'fastest ice'} ${M.fmtSpeed(h.speed.state === 'moving' ? h.speed.med : h.speed.p98)}` : h.speed?.state === 'below' ? 'motion below what the satellites resolve' : '';
        return close + `<b class="n">${esc(h.name || 'Unnamed glacier')}</b><span class="x">${esc(h.subregion || h.region || '')} · ${where}</span>` +
            `<span class="s" style="color:var(--gw-ink)">${a >= 10 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2)} km²<span class="mid"> · median elevation ${Math.round(h.zmed).toLocaleString('en-US')} m</span></span>` +
            `<span class="x">${v ? `${esc(v)} (ITS_LIVE 2014–24 mean)<br>` : ''}<span style="color:var(--gw-ink-3)">${esc(h.rgi_id)} · Randolph Glacier Inventory 7.0 — an inventory, not a measurement of today.</span></span>` +
            `<a class="go" id="gw-go-record" href="glacier-watch.html?rgi=${encodeURIComponent(h.rgi_id)}">Open its inventory record ↓</a>`;
    }
    api.place = null;
    api.setPlace = (h, { fly = true } = {}) => {
        api.place = h || null; renderCard();
        if (h && fly && api.flyToPoint) api.flyToPoint(h.lat, h.lon);
    };
    let renderLegend = function () {
        const c = M.stateCounts(api.rows), s = api.summary;
        const older = s ? s.glaciers.filter(g => g.as_of && g.as_of !== s.as_of).length : 0;
        $('gw-go-legend').innerHTML = `<div><b>Tracked glaciers</b> <small>· motion at mid-glacier against each one's own seasonal rhythm${s ? ` · as of ${esc(s.as_of)}${older ? ` (${older} older)` : ''}` : ''}</small><div class="gw-go-keys">` +
            M.STATE_ORDER.filter(k => c[k]).map(k => `<span><i data-fill="${fill(k)}" style="--c:${color(k)}"></i>${esc(STATE_STYLE[k].label)} · ${c[k]}</span>`).join('') + `</div></div>` +
            (api.iceState === 'loaded' && api.ice?.visible ? `<div><b>Ice-sheet surface speed</b> <small>· observed mean (ITS_LIVE), log scale</small><canvas id="gw-go-ramp" width="220" height="9"></canvas>` +
                `<div class="tk"><span>1 m/yr</span><span>10</span><span>100</span><span>≥ ${M.fmtSpeed(RAMP_MAX)}</span></div></div>` +
                `<div><span><i class="hatch"></i>${api.ice.model && api.ice.showModel ? 'hatched: flow modelled, not measured' : 'ice not measured'} <small>· dashed circle at the South Pole: south of it the satellites do not see</small></span><br><small>dark line: where grounded ice goes afloat · streaks: measured direction, pace compressed</small></div>` : '') +
            (api.catState === 'loaded' ? `<div class="gw-go-keys"><span><i class="dot" style="--c:#6da7ec"></i>dots: every glacier in RGI 7.0, by median elevation (pale = higher)</span></div>` : '');
    };
    const paintRamp = () => { const c = $('gw-go-ramp'); if (!c) return; const g = c.getContext('2d');
        for (let i = 0; i < 220; i++) { const [r, gg, b] = iceRampColor(rampPos(Math.pow(RAMP_MAX, i / 219))); g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`; g.fillRect(i, 0, 1, 9); } };
    const _renderLegend = renderLegend; renderLegend = () => { _renderLegend(); paintRamp(); };
    // the four tiles: each is a number already computed elsewhere (summary, the ice-sheet kernel's stats, RGI's own total)
    function renderStats() {
        const c = M.stateCounts(api.rows), st = api.ice?.stats || {};
        const sheet = (id, view, label) => {
            const q = st[id];
            if (!q) return `<button class="gw-go-stat" data-view="${view}" data-state="${api.iceState === 'error' ? 'down' : 'wait'}"><u>${label}</u><b>${api.iceState === 'error' ? 'flow map unavailable' : 'loading the flow map…'}</b>NASA ITS_LIVE mean surface velocity</button>`;
            return `<button class="gw-go-stat" data-view="${view}"><u>${label}</u><b>${esc(fmtArea(q.ice))}</b>of ice in ITS_LIVE's mask${q.floating > 1 ? `, ${(100 * q.floating / q.ice).toFixed(0)} % afloat` : ''} · ` +
                `${(100 * q.fast[1].km2 / q.measured).toFixed(0)} % flows faster than 100 m/yr · ` +
                (api.ice.gaps[id] ? `${esc(fmtArea(api.ice.gaps[id].km2))} round the pole is beyond its satellites` : `the fastest 1 % above ${esc(M.fmtSpeed(q.p99))}`) + `</button>`;
        };
        $('gw-go-stats').innerHTML =
            `<button class="gw-go-stat" data-view="earth"><u>Tracked from orbit</u><b>${api.rows.length || '—'} glaciers</b>${api.rows.length ? `${c.faster} faster and ${c.slower} slower than usual for the season · ${c.undetectable} too slow to resolve` : 'loading…'}</button>` +
            sheet('antarctica', 'antarctica', 'Antarctica') + sheet('greenland', 'arctic', 'Greenland') +
            `<button class="gw-go-stat" data-layer="all"><u>Every glacier</u><b>274,531 glaciers</b>706,744 km² in the Randolph Glacier Inventory 7.0 · show them on the globe</button>`;
    }
    $('gw-go-stats').addEventListener('click', (e) => {
        const b = e.target.closest('.gw-go-stat'); if (!b) return;
        if (b.dataset.view) api.view?.(b.dataset.view);
        if (b.dataset.layer === 'all' && $('gw-go-all').getAttribute('aria-pressed') !== 'true') $('gw-go-all').click();
    });
    renderStats();
    $('gw-go-sort').addEventListener('change', renderList);
    $('gw-go-list').addEventListener('click', (e) => { const b = e.target.closest('.gw-go-row'); if (b) onSelect?.(b.dataset.id); });
    $('gw-go-card').addEventListener('click', (e) => { if (e.target.closest('#gw-go-explore')) onExplore?.(api.selected); });

    api.setSelected = (id, { fly = true, reveal = false } = {}) => {
        api.selected = id; api.place = null;
        for (const b of $('gw-go-list').querySelectorAll('.gw-go-row')) b.setAttribute('aria-pressed', String(b.dataset.id === id));
        if (reveal) {       // scroll the LIST only (scrollIntoView would also move the page when the list is off screen)
            const b = $('gw-go-list').querySelector('.gw-go-row[aria-pressed="true"]'), L = $('gw-go-list');
            if (b) { const br = b.getBoundingClientRect(), lr = L.getBoundingClientRect(), top = br.top - lr.top + L.scrollTop;
                if (br.top < lr.top || br.bottom > lr.bottom) L.scrollTop = top - (L.clientHeight - br.height) / 2; }
        }
        renderCard();
        const r = api.rows.find(q => q.id === id);
        if (!r) { api.pendingFly = fly; return; }           // the summary has not landed yet: remembered, done when it does
        if (fly && api.focus) api.focus(r, true);
    };

    // ── data ─────────────────────────────────────────────────────────────────
    const summaryP = fetchJson(SUMMARY_URL);
    summaryP.then((s) => {
        if (s?.format !== 'glacier-watch-summary-v1') throw new Error('unexpected summary format');
        api.summary = s; api.rows = M.overviewRows(s); api.status = 'loaded';
        $('gw-go-count').textContent = `${api.rows.length} tracked glaciers`;
        $('gw-go-sub').textContent = `${api.rows.length} glaciers measured from orbit · states as of ${s.as_of}`;
        renderList(); renderLegend(); renderStats();
        if (api.selected) api.setSelected(api.selected, { fly: !!api.pendingFly, reveal: true });
    }).catch((e) => {
        api.status = 'error';
        $('gw-go-sub').textContent = 'the overview could not load';
        $('gw-go-list').innerHTML = `<div class="gw-empty">The tracked-glacier summary could not be loaded (${esc(e.message)}). The glacier list further down still works.</div>`;
    });
    $('gw-go-note').innerHTML = `Drag to turn the globe, pinch or use + / − to zoom (once you have pressed the globe the wheel zooms too, toward the pointer; with the globe focused the arrow keys turn it); click a marker or a name to open that glacier below; click anywhere on an ice sheet — or, with all glaciers shown, on any glacier — for what is measured there; double-click to zoom in on a spot. ` +
        `Each diamond is a tracked glacier at its mid-glacier gauge; hollow means its motion is below what a 120 m satellite grid resolves, not a state. ` +
        `Markers are a fixed size on screen, not the glacier's size. The colour over Antarctica and Greenland is the measured mean surface speed of the ice (NASA ITS_LIVE, ~3.8 km and ~1.9 km cells); ` +
        `the streaks follow the measured flow direction, but their pace — like the dots on each flowline — is log-compressed so that slow ice visibly moves: faster ice is drawn faster, not in proportion. ` +
        `Round the South Pole (inside the dashed circle, and the hatched patches beside it) no satellite in that product measured the ice, so the flow drawn there is a model — down the slope of the ice surface, with the speed filled in smoothly from the measured ice round it — and is hatched and labelled wherever it appears; click it for how it was checked. ` +
        `The map is NASA's Blue Marble — archival, not today's snow or cloud.`;

    // ── the globe ────────────────────────────────────────────────────────────
    const box = $('gw-go-globe');
    if (!webgl()) {
        box.insertAdjacentHTML('beforeend', `<div id="gw-go-empty">The 3D globe needs WebGL, which this browser does not offer. The list beside it works without it.</div>`);
        $('gw-go-tools').remove();
        api.iceState = 'error'; renderStats();
        return api;
    }
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch (e) { box.insertAdjacentHTML('beforeend', `<div id="gw-go-empty">The 3D globe could not start (${esc(e.message)}).</div>`); return api; }
    api.has3d = true;
    const dpr = Math.min(2, window.devicePixelRatio || 1);       // the glacier layers size and pick in device pixels at this ratio; capped at 2 (a 3× phone drew 2.25× the pixels for no visible gain)
    renderer.setPixelRatio(dpr); renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement; box.insertBefore(canvas, box.firstChild);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 40);
    const vec = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    const geoToXYZ = (lat, lon) => vec(M.geoDir(lat, lon));

    const globeMat = new THREE.MeshBasicMaterial({ color: 0x16304f });
    const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), globeMat);
    scene.add(globe);
    new THREE.TextureLoader().load(`/assets/earth/${Math.min(innerWidth, innerHeight) * dpr > 1100 ? 'day-2k' : 'day-1k'}.webp`, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        globeMat.map = tex; globeMat.color.set(0xb4bccb); globeMat.needsUpdate = true; api.mapLoaded = true;
    }, undefined, () => { api.mapLoaded = false; });   // no map ⇒ a plain ocean-blue ball; the markers still stand where they should

    // rim glow (display): brightness from each sightline's closest approach b to the centre
    const SHELL = 1.16;
    scene.add(Object.assign(new THREE.Mesh(new THREE.SphereGeometry(SHELL, 64, 48), new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uShell: { value: SHELL } },
        vertexShader: `varying vec3 vN; varying vec3 vP; void main() { vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = mv.xyz; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uShell; varying vec3 vN; varying vec3 vP;
            void main() {
                float mu = clamp(dot(normalize(vN), normalize(-vP)), 0.0, 1.0);
                float b = uShell * sqrt(1.0 - mu * mu);
                float outer = clamp((uShell - b) / (uShell - 1.0), 0.0, 1.0);
                float a = b >= 1.0 ? outer * outer * 0.55 : 0.55 * b * b * b * b * b * b * b * b * 0.5;
                gl_FragColor = vec4(vec3(0.36, 0.62, 1.0) * a, a);
            }`,
    })), { renderOrder: 2 }));

    const layer = new EarthGlacierLayer(THREE, {
        geoToXYZ, fetchJson: (u) => (u === SUMMARY_URL ? summaryP : fetchJson(u)),
        onStatus: (st, info) => { api.layerStatus = st; if (st === 'error') $('gw-go-sub').textContent = `the markers could not load (${info.error})`; },
    });
    scene.add(layer.group); layer.setVisible(true);
    api.layer = layer; api.camera = camera; api.renderer = renderer;

    // the ice sheets' measured flow (js/ice-sheet-flow.js) — fetched once the globe has drawn, never before
    const small = Math.min(innerWidth, innerHeight) < 700;
    const ice = new IceSheetLayer(THREE, { geoToXYZ, fetchJson, tracers: small ? { antarctica: 2800, greenland: 900 } : { antarctica: 6000, greenland: 1800 },
        onStatus: (st, info) => { api.iceState = st; if (st === 'error') { api.iceError = info.error; $('gw-go-ice').title = `The ice-sheet flow map could not load (${info.error})`; $('gw-go-ice').setAttribute('aria-pressed', 'false'); }
            renderStats(); renderLegend(); } });
    if (new URLSearchParams(location.search).get('gapmodel') === '0') ice.showModel = false;      // the A/B: the hole as plain unmeasured ice
    ice.setFlow(!reducedMotion);
    scene.add(ice.group); api.ice = ice;
    $('gw-go-ice').onclick = () => { const on = $('gw-go-ice').getAttribute('aria-pressed') !== 'true'; if (on && ice.status === 'error') return;
        $('gw-go-ice').setAttribute('aria-pressed', String(on)); ice.setVisible(on); if (on) ice.load(); renderLegend(); };

    const controls = new OrbitControls(camera, canvas);           // built once; camera.up is +Y for good
    controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.12;
    controls.minDistance = MIN_DIST; controls.maxDistance = MAX_DIST; controls.zoomSpeed = 0.8; controls.enableZoom = false;
    api.controls = controls;

    let fly = null, zoomTo = null, zoomAnchor = null, armed = false, last = performance.now(), visible = true, raf = 0, hover = null, pinned = false;
    // On a wide frame the card covers the left edge, so the principal point is moved right
    // (setViewOffset — picking and projection read the same matrix) and the whole-Earth distance is fitted
    // to the width that is left.
    let shiftPx = 0;
    const homeDist = () => { const v = FOV * Math.PI / 360, h = Math.atan(Math.tan(v) * (box.clientWidth - 2 * shiftPx) / box.clientHeight); return Math.min(MAX_DIST, 1.05 / Math.sin(Math.min(v, h))); };
    const camState = () => { const d = camera.position.length(); return { dir: [camera.position.x / d, camera.position.y / d, camera.position.z / d], dist: d }; };
    const place = (s) => { camera.position.set(s.dir[0] * s.dist, s.dir[1] * s.dist, s.dir[2] * s.dist); camera.lookAt(0, 0, 0); };
    const flyTo = (to, animate = true) => {
        setSpin(false);
        if (!animate || reducedMotion) { fly = null; place(to); return; }
        const from = camState();
        fly = { from, to, t0: performance.now(), plan: M.flightPlan(from, to, MAX_DIST) };
        zoomTo = null;
    };
    function setSpin(on) { api.spinning = !!on; $('gw-go-spin').setAttribute('aria-pressed', String(api.spinning)); }
    controls.addEventListener('start', () => { fly = null; zoomTo = null; zoomAnchor = null; setSpin(false); });   // a hand on the globe ends any motion the page started
    // centre the glacier (latitude held inside ±72° so a polar site is not seen pole-on); never zoom OUT a reader who is already closer
    api.focus = (r, animate) => flyTo({ dir: M.geoDir(Math.max(-72, Math.min(72, r.lat)), r.lon), dist: Math.min(camState().dist, FOCUS_FRAC * homeDist()) }, animate);
    api.flyToPoint = (lat, lon, k = 0.5, animate = true) => flyTo({ dir: M.geoDir(Math.max(-88.5, Math.min(88.5, lat)), lon), dist: Math.max(MIN_DIST + 0.06, Math.min(camState().dist, k * homeDist())) }, animate);
    api.home = (animate = true) => flyTo({ dir: camState().dir, dist: homeDist() }, animate);
    api.view = (name, animate = true) => {
        const v = VIEWS[name]; if (!v) return;
        api.viewName = name;
        flyTo({ dir: v.lat == null ? camState().dir : M.geoDir(v.lat, v.lon), dist: Math.max(MIN_DIST + 0.1, v.frac * homeDist()) }, animate);
    };
    // the ground (unit vector) under a client point, or null off the disc
    const _gr = new THREE.Raycaster(), _gn = new THREE.Vector2(), _gs = new THREE.Sphere(new THREE.Vector3(), 1), _gp = new THREE.Vector3();
    const groundAt = (cx, cy) => {
        const r = canvas.getBoundingClientRect(); _gn.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
        camera.updateMatrixWorld(); _gr.setFromCamera(_gn, camera);
        return _gr.ray.intersectSphere(_gs, _gp) ? [_gp.x, _gp.y, _gp.z] : null;
    };
    api.groundAt = groundAt; api.zoomAnchored = true;      // false = zoom about the centre (the A/B and the browser gate's control)
    // THE WHEEL IS THIS PANEL'S OWN (captured before OrbitControls sees it): it zooms toward the ground under
    // the pointer. Unarmed — the globe not yet pressed — the event is left alone and the page scrolls.
    box.addEventListener('wheel', (e) => {
        if (!armed || e.target !== canvas) return;
        e.preventDefault(); e.stopPropagation();
        fly = null; setSpin(false);
        const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1, step = Math.max(-3, Math.min(3, e.deltaY * unit / 100)) * (e.ctrlKey ? 3 : 1);
        const base = zoomTo ? zoomTo.dist : camState().dist;
        zoomTo = { dist: Math.max(MIN_DIST, Math.min(MAX_DIST, base * Math.exp(step * M.ZOOM.perNotch))), at: null };
        if (!zoomAnchor || Math.hypot(e.clientX - zoomAnchor.cx, e.clientY - zoomAnchor.cy) > 3) { const p = groundAt(e.clientX, e.clientY); zoomAnchor = p ? { cx: e.clientX, cy: e.clientY, p } : null; }
    }, { capture: true, passive: false });
    api.zoomState = () => ({ armed, zooming: !!zoomTo, anchor: zoomAnchor });
    // keys, when the globe has focus: arrows turn, + / − zoom, Home is the whole Earth
    canvas.tabIndex = 0; canvas.setAttribute('aria-label', 'Globe of the tracked glaciers. Arrow keys turn it, plus and minus zoom, Home shows the whole Earth.');
    canvas.addEventListener('keydown', (e) => {
        const s = camState(), stepRad = 0.14 * Math.min(1, (s.dist - 1) / 2.6 + 0.08);
        let [lat, lon] = M.dirToLatLon(...s.dir), hit = true;
        if (e.key === 'ArrowLeft') lon -= stepRad * 57.3; else if (e.key === 'ArrowRight') lon += stepRad * 57.3;
        else if (e.key === 'ArrowUp') lat = Math.min(88.5, lat + stepRad * 57.3); else if (e.key === 'ArrowDown') lat = Math.max(-88.5, lat - stepRad * 57.3);
        else if (e.key === '+' || e.key === '=') { zoomBy(0.72); e.preventDefault(); return; }
        else if (e.key === '-' || e.key === '_') { zoomBy(1 / 0.72); e.preventDefault(); return; }
        else if (e.key === 'Home') { api.view('earth'); e.preventDefault(); return; }
        else hit = false;
        if (!hit) return;
        e.preventDefault(); setSpin(false); fly = null; zoomTo = null;
        const from = camState(), to = { dir: M.geoDir(lat, lon), dist: s.dist };
        fly = { from, to, t0: performance.now(), plan: { ms: 220, lift: 0 } };
    });
    const zoomBy = (k) => flyTo({ dir: camState().dir, dist: Math.max(MIN_DIST, Math.min(MAX_DIST, camState().dist * k)) });
    for (const b of host.querySelectorAll('#gw-go-tools [data-view]')) b.onclick = () => api.view(b.dataset.view);
    $('gw-go-tracked').onclick = () => { const on = $('gw-go-tracked').getAttribute('aria-pressed') !== 'true'; $('gw-go-tracked').setAttribute('aria-pressed', String(on)); layer.setVisible(on); };
    $('gw-go-spin').onclick = () => { fly = null; setSpin(!api.spinning); };
    $('gw-go-zin').onclick = () => zoomBy(0.72); $('gw-go-zout').onclick = () => zoomBy(1 / 0.72);

    function resize() {
        const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return;
        const wasHome = !api.sized || Math.abs(camState().dist - api.homeDist) < 1e-3;
        renderer.setSize(w, h, false); camera.aspect = w / h;
        shiftPx = w >= 900 ? Math.round(w * 0.11) : 0;
        if (shiftPx) camera.setViewOffset(w, h, -shiftPx, 0, w, h); else camera.clearViewOffset();
        camera.updateProjectionMatrix();
        const d = homeDist();
        if (!api.sized) place({ dir: M.geoDir(HOME.lat, HOME.lon), dist: d });
        else if (wasHome && !fly) place({ dir: camState().dir, dist: d });
        api.homeDist = d; api.sized = true;
    }
    new ResizeObserver(resize).observe(box); resize();

    // "All glaciers": EarthView's RGI 7.0 layer, imported and fetched only on the first press
    let cat = null;
    $('gw-go-all').onclick = async () => {
        const b = $('gw-go-all'), on = b.getAttribute('aria-pressed') !== 'true';
        b.setAttribute('aria-pressed', String(on));
        if (!cat && on) {
            b.textContent = 'All glaciers: loading…';
            try {
                const { EarthGlacierCatalogLayer } = await import('./earth-glacier-catalog-layer.js');
                cat = new EarthGlacierCatalogLayer(THREE, { geoToXYZ, onStatus: (st, info) => {
                    api.catState = st;
                    b.textContent = st === 'loaded' ? `All ${info.count.toLocaleString('en-US')} glaciers` : st === 'error' ? 'All glaciers: unavailable' : 'All glaciers: loading…';
                    if (st === 'error') { b.setAttribute('aria-pressed', 'false'); b.title = `The inventory could not load (${info.error})`; }
                    renderLegend();
                } });
                scene.add(cat.group); api.catalog = cat;
            } catch (e) { b.textContent = 'All glaciers: unavailable'; b.setAttribute('aria-pressed', 'false'); return; }
        }
        cat?.setVisible(on && b.getAttribute('aria-pressed') === 'true');
        if (!on) { api.catState = cat?.cat ? 'hidden' : api.catState; renderLegend(); } else if (cat?.cat) { api.catState = 'loaded'; renderLegend(); }
    };

    // ── picking: in pixels, by the layers' own rule ──────────────────────────
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), unitSphere = new THREE.Sphere(new THREE.Vector3(), 1), hitP = new THREE.Vector3();
    api.pickAt = (cx, cy, pickPx) => {
        const r = canvas.getBoundingClientRect();
        ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
        camera.updateMatrixWorld(); ray.setFromCamera(ndc, camera);
        const t = layer.getHovered(ray, pickPx);
        if (t) return { kind: 'tracked', ...t };
        const c = cat?.visible ? cat.getHovered(ray) : null;
        if (c) return { kind: 'catalog', ...c };
        if (ice.visible && ice.status === 'loaded' && ray.ray.intersectSphere(unitSphere, hitP)) {      // analytic: the ray meets the globe
            const [lat, lon] = M.dirToLatLon(hitP.x, hitP.y, hitP.z), h = ice.sample(lat, lon);
            if (h) return { kind: 'ice', lat, lon, ...h };
        }
        return null;
    };
    const tip = $('gw-go-tip');
    function showTip(h, cx, cy, pin = false) {
        pinned = pin; tip.classList.toggle('pin', pin);
        if (!h) { tip.hidden = true; return; }
        if (h.kind === 'tracked') {
            const g = h.glacier, sp = M.speedText(g);
            tip.innerHTML = `<b>${esc(g.name)}</b><br>${esc(g.region)} · ${esc(g.country)}<br><span style="color:${color(h.state)}">${GLYPH[h.state]} ${esc(h.mid?.text || h.stateLabel)}</span>${sp ? ` · ${esc(sp)}` : ''}<br><small>as of ${esc(h.asOf)} · click to open</small>`;
        } else if (h.kind === 'ice') {
            if (h.model) { const d = h.model.text; tip.innerHTML = `<b>${esc(h.name)}</b><br><b>${esc(d.speed)}</b> toward ${esc(d.toward)} · <b style="color:#e9c46a">modelled</b>, not measured<br><small>${h.gap ? `no satellite coverage south of ${Math.abs(h.gapEdgeLat).toFixed(1)}° S` : 'no ITS_LIVE speed here'} · ${h.lat.toFixed(2)}°, ${h.lon.toFixed(2)}° · click for how it was checked</small>`; }
            else if (h.gap) tip.innerHTML = `<b>${esc(h.name)}</b><br>not covered: this ITS_LIVE mosaic has no data south of ${Math.abs(h.gapEdgeLat).toFixed(1)}° S<br><small>${h.lat.toFixed(2)}°, ${h.lon.toFixed(2)}° · beyond its satellites' orbits · click for more</small>`;
            else tip.innerHTML = `<b>${esc(h.name)}</b><br>${Number.isFinite(h.v) ? `<b>${esc(M.fmtSpeed(h.v))}</b> mean surface speed (observed)` : 'ice not measured here'}<br>${esc(h.classLabel)}<br><small>${h.lat.toFixed(2)}°, ${h.lon.toFixed(2)}° · NASA ITS_LIVE · click to explore here</small>`;
        } else {
            const v = h.speed && (h.speed.state === 'moving' || h.speed.state === 'partly') ? ` · ${h.speed.state === 'moving' ? 'median' : 'fastest ice'} ${M.fmtSpeed(h.speed.state === 'moving' ? h.speed.med : h.speed.p98)}` : '';
            tip.innerHTML = `<b>${esc(h.name || 'Unnamed glacier')}</b><br>${esc(h.subregion || h.region || '')}<br>${h.area_km2 >= 10 ? h.area_km2.toFixed(0) : h.area_km2.toFixed(2)} km² · median elevation ${Math.round(h.zmed)} m${v}<br>` +
                (pin ? `<a href="glacier-watch.html?rgi=${encodeURIComponent(h.rgi_id)}">Open its inventory record →</a>` : `<small>${esc(h.rgi_id)} · RGI 7.0 inventory${h.tracked ? ' · tracked: click to open' : ' · click for its card'}</small>`);
        }
        tip.hidden = false;
        const r = box.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
        tip.style.left = Math.max(4, Math.min(r.width - tip.offsetWidth - 6, x + 14)) + 'px';
        tip.style.top = Math.max(4, y - tip.offsetHeight - 10 > 4 ? y - tip.offsetHeight - 10 : y + 16) + 'px';
    }
    function setHover(h) {
        hover = h;
        layer.setHighlight(h?.kind === 'tracked' ? h.index : -1);
        cat?.setHighlight(h?.kind === 'catalog' ? h.index : -1);
        canvas.classList.toggle('gw-go-hit', !!h);
    }
    let down = null;
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; controls.enableZoom = true; armed = true; if (pinned) showTip(null); });
    canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { controls.enableZoom = false; armed = false; zoomAnchor = null; setHover(null); if (!pinned) showTip(null); } });
    canvas.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || e.buttons) return;
        const h = api.pickAt(e.clientX, e.clientY);
        setHover(h); if (!pinned) showTip(h, e.clientX, e.clientY);
    });
    canvas.addEventListener('pointerup', (e) => {
        const d = down; down = null;
        if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || e.timeStamp - d.t > 600) return;   // a drag belongs to the camera
        const h = api.pickAt(e.clientX, e.clientY, e.pointerType === 'mouse' ? undefined : 24);     // a finger is given a wider reach
        showTip(null);
        if (!h) { if (api.place) api.setPlace(null); return; }
        if (h.kind === 'tracked') onSelect?.(h.glacier.id);
        else if (h.tracked) onSelect?.(h.tracked);
        else api.setPlace(h);                       // a point on an ice sheet, or an inventory glacier: its card, and the globe flies there
    });
    // double-click / double-tap zooms toward the point under it
    canvas.addEventListener('dblclick', (e) => {
        const r = canvas.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        camera.updateMatrixWorld(); ray.setFromCamera(ndc, camera);
        if (!ray.ray.intersectSphere(unitSphere, hitP)) return;
        const [lat, lon] = M.dirToLatLon(hitP.x, hitP.y, hitP.z);
        flyTo({ dir: M.geoDir(Math.max(-88.5, Math.min(88.5, lat)), lon), dist: Math.max(MIN_DIST + 0.03, camState().dist * 0.6) });
    });
    $('gw-go-card').addEventListener('click', (e) => {
        if (e.target.closest('#gw-go-place-x')) api.setPlace(null);
        const n = e.target.closest('#gw-go-near'); if (n) onSelect?.(n.dataset.id);
    });

    // ── the frame ────────────────────────────────────────────────────────────
    const mark = $('gw-go-mark'), wp = new THREE.Vector3();
    function placeMark() {
        const r = api.rows.find(q => q.id === api.selected);
        if (!r) { mark.hidden = true; return; }
        wp.copy(geoToXYZ(r.lat, r.lon)).multiplyScalar(1.005);
        const facing = wp.dot(camera.position) - wp.lengthSq() > 0.12 * camera.position.length();   // near side, and not on the very limb
        if (!facing) { mark.hidden = true; return; }
        wp.project(camera);
        const mx = (wp.x + 1) / 2 * box.clientWidth, my = (1 - wp.y) / 2 * box.clientHeight, tb = $('gw-go-tools');
        if (my < tb.offsetTop + tb.offsetHeight + 16 || my > box.clientHeight - 16) { mark.hidden = true; return; }    // never drawn under the toolbar or across the frame's edge
        mark.hidden = false; mark.firstElementChild.textContent = r.shortName;
        mark.style.transform = `translate(${mx.toFixed(1)}px, ${my.toFixed(1)}px)`;
    }
    const pin = $('gw-go-pin'), pw = new THREE.Vector3();
    function placePin() {
        const h = api.place;
        if (!h) { pin.hidden = true; return; }
        pw.copy(geoToXYZ(h.lat, h.lon)).multiplyScalar(1.004);
        if (pw.dot(camera.position) - pw.lengthSq() <= 0.05 * camera.position.length()) { pin.hidden = true; return; }
        pw.project(camera);
        pin.hidden = false; pin.style.transform = `translate(${((pw.x + 1) / 2 * box.clientWidth).toFixed(1)}px, ${((1 - pw.y) / 2 * box.clientHeight).toFixed(1)}px)`;
    }
    api.project = (id) => {
        const r = api.rows.find(q => q.id === id); if (!r) return null;
        const p = geoToXYZ(r.lat, r.lon).multiplyScalar(1.005), facing = p.dot(camera.position) - p.lengthSq() > 0;
        camera.updateMatrixWorld(); p.project(camera);
        const b = canvas.getBoundingClientRect();
        return { x: b.left + (p.x + 1) / 2 * b.width, y: b.top + (1 - p.y) / 2 * b.height, facing };
    };
    api.frames = 0;
    function frame(now) {
        raf = 0;
        if (!visible || document.hidden) return;
        const dt = Math.min(0.1, (now - last) / 1000); last = now;
        if (fly) {
            const u = (now - fly.t0) / fly.plan.ms;
            place(M.flightAt(fly.from, fly.to, u, fly.plan));
            if (u >= 1) fly = null;
        } else if (zoomTo) {
            // the wheel: an eased step in ln(distance), then the camera is turned about the centre so the ground
            // that was under the pointer when the wheel started is still under it (twice: re-levelling the horizon
            // after the first turn leaves a small error)
            const s = camState(), d = M.zoomStep(s.dist, zoomTo.dist, now - (zoomTo.at ?? now)); zoomTo.at = now;
            place({ dir: s.dir, dist: d });
            if (zoomAnchor && api.zoomAnchored) for (let k = 0; k < 2; k++) {
                const q = groundAt(zoomAnchor.cx, zoomAnchor.cy); if (!q) break;
                const dir = M.turnBy(camState().dir, q, zoomAnchor.p);
                if (Math.abs(dir[1]) > M.ZOOM.pole) break;
                place({ dir, dist: d });
            }
            if (d === zoomTo.dist) zoomTo = null;
        } else if (api.spinning) {
            const s = camState(), a = -SPIN_RAD_S * dt, c = Math.cos(a), sn = Math.sin(a);
            place({ dir: [s.dir[0] * c + s.dir[2] * sn, s.dir[1], -s.dir[0] * sn + s.dir[2] * c], dist: s.dist });
        }
        controls.rotateSpeed = Math.max(0.06, Math.min(1, (camera.position.length() - 1) / 2.6));
        controls.update();
        const ps = M.pixelScale(canvas.height, FOV);
        layer.tick(now / 1000, ps); cat?.tick(now / 1000, ps); ice.tick(dt);
        if (api.frames === 3) ice.load();
        renderer.render(scene, camera);
        placeMark(); placePin();
        api.frames++;
        raf = requestAnimationFrame(frame);
    }
    const kick = () => { if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es.some(e => e.isIntersecting); kick(); }).observe(box);
    document.addEventListener('visibilitychange', kick);
    setSpin(!reducedMotion);
    kick();
    return api;
}
