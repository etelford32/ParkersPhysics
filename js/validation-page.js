/**
 * validation-page.js — renders validation.html's generated regions from the record
 * ════════════════════════════════════════════════════════════════════════════════
 * PURE (no DOM, no fs, no clock). Input: the parsed data/validation/record.json that
 * scripts/build-validation.mjs --measure wrote by RUNNING the gates. Output: HTML
 * strings for the page's <!-- VD:… --> regions. The page is pre-rendered (no JS on it),
 * so link unfurlers, crawlers and a reader without JavaScript see the same numbers.
 *
 * CHARTS are inline SVG drawn from the record's chart specs — the data files' own
 * numbers, never retyped. Colour follows the dataviz method: three categorical slots
 * validated on BOTH page surfaces (dark #0b0520: CVD ΔE 12.8, all ≥ 3:1; light #ffffff:
 * CVD ΔE 12.6, slots 2–3 under 3:1 ⇒ the relief rule — every series is direct-labelled
 * and every chart has a table view). One y axis per chart, never two. Text wears the
 * text inks; the series colour is only on the mark. Hover is the native <title> on each
 * point (the page carries no script).
 */
import { RECEIPTS, BEHIND, GROUPS, STATUS, num } from './validation-receipts.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const REPO = 'https://github.com/etelford32/ParkersPhysics/blob/main/tests/';

function receiptRow(r, rec, behind = false) {
    const got = rec.receipts[r.id];
    const gate = rec.gates[r.gate];
    const passing = gate && gate.ok;
    const status = passing ? r.status(got.values) : 'behind';
    const result = passing ? r.result(got.values)
        : `The test behind this number is failing at this measurement, so the number is withheld.`;
    return `    <article class="vd-row${status === 'behind' ? ' vd-row-behind' : ''}" data-receipt="${r.id}" data-status="${status}">
      <div class="vd-claim"><h3>${esc(r.claim)}</h3>${r.ref ? `<span class="vd-ref">Checked against: ${esc(r.ref)}</span>` : ''}</div>
      <p class="vd-res">${result}</p>
      <div class="vd-meta"><span class="vd-st vd-st-${status}">${STATUS[status]}</span><a href="${r.page}">${esc(r.pageLabel)}</a><a class="vd-gate" href="${REPO}${r.gate}.mjs">tests/${r.gate}.mjs${passing ? ` · passing · ${num(gate.seconds, 1)} s` : ' · FAILING'}</a></div>
    </article>`;
}

// ── charts ───────────────────────────────────────────────────────────────────
const W = 560, H = 290, M = { l: 62, r: 128, t: 14, b: 46 };
const PW = W - M.l - M.r, PH = H - M.t - M.b;

function niceTicks(lo, hi, count = 5) {
    const span = hi - lo, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw);
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-12; v += step) out.push(+v.toFixed(10));
    return out;
}

/** A chart spec → { svg, table }. Exported for the node gate. */
export function chartSvg(spec, id) {
    const log = spec.kind === 'log-lines';
    const all = spec.series.flatMap((s) => [...s.values, ...(s.band || []).flat()]).filter(Number.isFinite);
    let lo = Math.min(...all), hi = Math.max(...all);
    let yOf, ticks;
    if (log) {
        const a = Math.floor(Math.log10(lo)), b = Math.ceil(Math.log10(hi));
        yOf = (v) => M.t + PH * (1 - (Math.log10(v) - a) / (b - a));
        ticks = Array.from({ length: b - a + 1 }, (_, i) => 10 ** (a + i));
    } else {
        if (spec.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
        const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
        ticks = niceTicks(lo, hi);
        lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
        yOf = (v) => M.t + PH * (1 - (v - lo) / (hi - lo));
    }
    const nx = spec.xLabels.length;
    const xOf = (i) => M.l + (nx === 1 ? PW / 2 : (PW * i) / (nx - 1));
    const tickLabel = (v) => (log ? (v >= 1000 ? `${num(v / 1000, 0)} km` : v < 1 ? `${num(v * 100, 0)} cm` : `${num(v, 0)} m`) : num(v, 2).replace(/^-/, '−'));
    const grid = ticks.map((v) => `<line class="vd-grid" x1="${M.l}" x2="${M.l + PW}" y1="${yOf(v).toFixed(1)}" y2="${yOf(v).toFixed(1)}"/><text class="vd-axis" x="${M.l - 8}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end">${tickLabel(v)}</text>`).join('');
    const zero = !log && spec.zero ? `<line class="vd-zero" x1="${M.l}" x2="${M.l + PW}" y1="${yOf(0).toFixed(1)}" y2="${yOf(0).toFixed(1)}"/>` : '';
    const step = Math.max(1, Math.ceil(nx / 8));
    const xl = spec.xLabels.map((l, i) => (i % step === 0 || i === nx - 1)
        ? `<text class="vd-axis" x="${xOf(i).toFixed(1)}" y="${M.t + PH + 18}" text-anchor="middle">${esc(l)}</text>` : '').join('');
    const xTitle = spec.xTitle ? `<text class="vd-axis" x="${M.l + PW / 2}" y="${H - 6}" text-anchor="middle">${esc(spec.xTitle)}</text>` : '';
    // end labels, nudged apart by at least 16 px
    const ends = spec.series.map((s, k) => ({ k, y: yOf(s.values[s.values.length - 1]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;
    const endY = Object.fromEntries(ends.map((e) => [e.k, e.y]));
    const series = spec.series.map((s, k) => {
        const cls = `vd-s${k + 1}`;
        const band = s.band ? `<path class="vd-band ${cls}" d="M${s.band.map((b, i) => `${xOf(i).toFixed(1)},${yOf(b[1]).toFixed(1)}`).join('L')}L${s.band.map((b, i) => [i, b]).reverse().map(([i, b]) => `${xOf(i).toFixed(1)},${yOf(b[0]).toFixed(1)}`).join('L')}Z"/>` : '';
        const line = `<path class="vd-line ${cls}" d="M${s.values.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join('L')}"/>`;
        const pts = s.values.map((v, i) => `<circle class="vd-pt ${cls}" cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="4"><title>${esc(s.name)} · ${esc(spec.xLabels[i])}: ${log ? num(v, 3) + ' ' + (spec.unit || '') : num(v, 3).replace(/^-/, '−')}${s.band ? ` (95 %: ${num(s.band[i][0], 2)} to ${num(s.band[i][1], 2)})` : ''}</title></circle>`).join('');
        const lx = xOf(s.values.length - 1) + 12, ly = endY[k];
        const label = `<circle class="${cls} vd-key-dot" cx="${lx.toFixed(1)}" cy="${(ly - 4).toFixed(1)}" r="4"/><text class="vd-lbl" x="${(lx + 9).toFixed(1)}" y="${ly.toFixed(1)}">${esc(s.name)}</text>`;
        return band + line + pts + label;
    }).join('');
    const svg = `<svg class="vd-chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-t"><title id="${id}-t">${esc(spec.title)}</title>${grid}${zero}<text class="vd-axis vd-ytitle" transform="translate(14 ${M.t + PH / 2}) rotate(-90)" text-anchor="middle">${esc(spec.yLabel)}</text>${xl}${xTitle}${series}</svg>`;
    const head = `<tr><th scope="col">${esc(spec.xTitle || '')}</th>${spec.series.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}</tr>`;
    const rows = spec.xLabels.map((l, i) => `<tr><th scope="row">${esc(l)}</th>${spec.series.map((s) => `<td>${num(s.values[i], 4).replace(/^-/, '−')}${s.band ? ` <span class="vd-ci">(${num(s.band[i][0], 2).replace(/^-/, '−')} to ${num(s.band[i][1], 2).replace(/^-/, '−')})</span>` : ''}</td>`).join('')}</tr>`).join('');
    const legend = `<ul class="vd-legend">${spec.series.map((s, k) => `<li><span class="vd-key-sw vd-s${k + 1}"></span>${esc(s.name)}</li>`).join('')}</ul>`;
    return `<figure class="vd-figure" id="${id}">
      <figcaption>${esc(spec.title)}</figcaption>
      ${legend}
      <div class="vd-scroll">${svg}</div>
      <details class="vd-table"><summary>Show the numbers as a table</summary><table>${head}${rows}</table></details>
    </figure>`;
}

// ── page regions ─────────────────────────────────────────────────────────────
export function renderStats(rec) {
    const s = rec.suite, gates = Object.values(rec.gates);
    const passing = gates.filter((g) => g.ok).length;
    const d = new Date(rec.measuredAt);
    const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `<div class="vd-stats" aria-label="The test suite">
      <div><b>${passing}/${gates.length}</b><span>tests behind this page passing</span></div>
      <div><b>${num(s.nodeTests, 0)}</b><span>physics and data tests in the repo</span></div>
      <div><b>${num(s.browserSpecs, 0)}</b><span>browser tests</span></div>
      <div><b>${num(s.workflows, 0)}</b><span>CI workflows</span></div>
      <div><b>${num(s.kernels, 0)}</b><span>Rust → WebAssembly kernels</span></div>
      <p class="vd-stats-note">Measured ${date} at commit <code>${esc(rec.commit)}</code>${rec.dirty ? ' (with uncommitted changes)' : ''} by running every test linked below (${num(rec.totalSeconds, 0)} s on Node ${esc(rec.node)}). Nothing on this page is typed by hand.</p>
    </div>`;
}

export function renderGroups(rec) {
    return GROUPS.map((g) => {
        const rows = RECEIPTS.filter((r) => r.group === g.id);
        const charts = rows.filter((r) => rec.charts[r.id]).map((r) => chartSvg(rec.charts[r.id], `chart-${r.id}`)).join('\n');
        return `<section class="vd-group" aria-labelledby="g-${g.id}">
  <h2 id="g-${g.id}">${esc(g.title)}</h2>${g.sub ? `\n  <p class="vd-group-sub">${esc(g.sub)}</p>` : ''}
  <div class="vd-rows">
${rows.map((r) => receiptRow(r, rec)).join('\n')}
  </div>${charts ? `\n  ${charts}` : ''}
</section>`;
    }).join('\n\n');
}

export function renderBehind(rec) {
    const charts = BEHIND.filter((r) => rec.charts[r.id]).map((r) => chartSvg(rec.charts[r.id], `chart-${r.id}`)).join('\n');
    return `  <div class="vd-rows">
${BEHIND.map((r) => receiptRow(r, rec, true)).join('\n')}
  </div>${charts ? `\n  ${charts}` : ''}`;
}

/** Replace the page's generated regions. Throws if a region marker is missing. */
export function renderPage(html, rec) {
    const regions = { stats: renderStats(rec), groups: renderGroups(rec), behind: renderBehind(rec) };
    let out = html;
    for (const [k, body] of Object.entries(regions)) {
        const re = new RegExp(`(<!-- VD:${k}:start[^>]*-->)[\\s\\S]*?(<!-- VD:${k}:end -->)`);
        if (!re.test(out)) throw new Error(`validation.html has no VD:${k} region`);
        out = out.replace(re, (_, a, b) => `${a}\n${body}\n${b}`);
    }
    return out;
}
