/**
 * climalytix/precip-view.js — the Rain outlook card on climalytix.html. It DRAWS and
 * FETCHES; every number is js/climalytix/precip-site.js (which is precip-outlook.js +
 * precip-normals.js) on three inputs:
 *
 *   · /api/climalytix/nwp?source=gefs  OUR GEFS archive (31-member mean + 5 members)
 *   · data/precip/normals/             the nearest long-record rain gauge's normals
 *   · data/precip/calibration.json     the coefficients and their measured skill
 *
 * RULES (EARTHVIEW_PRECIP_OUTLOOK_PLAN.md §5, enforced upstream; this only shows them):
 *   · Daily odds for days 1–10 only; weeks 1–4 as wetter / near / drier than normal.
 *   · Every value carries its out-of-sample skill (the cell's title + the chip line).
 *   · A refusal is shown as a refusal with its reason — never a 0, never a stand-in.
 *     The archive down ⇒ the card says so; nothing from another source is drawn.
 *   · The members' count is RAW and labelled so; it is not a probability.
 *   · Markup is rebuilt only when data or units change; there are no inputs inside.
 */

import { nwpPath } from './point-tile.js';
import { shardsNear, nearestGauge, NORMAL_MAX_KM } from '../precip-normals.js';
import { buildPrecipOutlook, isoDate } from './precip-site.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pc = (p) => (p == null ? '—' : `${Math.round(p * 100)} %`);
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return `${WD[d.getUTCDay()]} ${d.getUTCDate()}`; };
const REASONS = {
    'beyond-daily-skill': 'no daily skill this far out',
    'no-forecast': 'forecast missing for this day',
    'no-normal': `no long-record rain gauge within ${NORMAL_MAX_KM} km`,
    'beyond-weekly-range': 'beyond week 4',
    'no-calibration': 'calibration not loaded',
};
const ARCHIVE_REASONS = {
    r2_not_configured: 'our archive is not published yet',
    no_run_published: 'no GEFS run has been ingested yet',
};

const cache = new Map();
function getJson(url) {
    if (!cache.has(url)) {
        cache.set(url, fetch(url, { headers: { Accept: 'application/json' } })
            .then((r) => (r.ok ? r.json() : null)).catch(() => null)
            .then((j) => { if (!j) cache.delete(url); return j; }));
    }
    return cache.get(url);
}

/** The nearest gauge's normals for a site: { gauge, samples, index } or { gauge: null }. */
export async function loadNormals(site, base = 'data/precip') {
    const index = await getJson(`${base}/normals/index.json`);
    if (!index) return { gauge: null, samples: null, index: null, failed: true };
    const names = shardsNear(site.lat, site.lon, { available: Object.keys(index.shards || {}) });
    const shards = await Promise.all(names.map((n) => getJson(`${base}/normals/${n}.json`)));
    if (shards.some((s) => !s)) return { gauge: null, samples: index.samples, index, failed: true };
    return { gauge: nearestGauge(shards, site.lat, site.lon), samples: index.samples, index };
}

export function mountPrecipOutlook(root, deps) {
    const body = root.querySelector('#cx-rain-body');
    const P = { token: 0, site: null, state: 'idle', model: null, why: '', normalsFailed: false };

    async function setSite(site) {
        const token = ++P.token;
        Object.assign(P, { site, state: site ? 'loading' : 'idle', model: null, why: '', normalsFailed: false });
        render();
        if (!site) return;
        const [nwp, normals, cal] = await Promise.all([
            fetch(nwpPath({ ...site, source: 'gefs' }), { headers: { Accept: 'application/json' } })
                .then((r) => (r.ok ? r.json() : null)).catch(() => null),
            loadNormals(site),
            getJson('data/precip/calibration.json'),
        ]);
        if (token !== P.token) return;
        const today = isoDate(Date.now() + localOffsetS(site) * 1000);
        P.model = buildPrecipOutlook({ body: nwp, site, gauge: normals.gauge, samples: normals.samples, cal, today });
        P.normalsFailed = !!normals.failed;
        P.state = P.model.state;
        P.why = P.model.state === 'down' ? (P.model.reasons || [])[0] || 'unavailable' : '';
        render();
    }

    const localOffsetS = (site) => {
        const o = deps.utcOffsetS?.();
        return Number.isFinite(o) && o !== 0 ? o : Math.round(site.lon / 15) * 3600;
    };
    const mm = (v) => (v == null ? '—' : deps.fmtText('precip', v));

    function dayCell(d) {
        const o = d.outlook;
        const title = [`${d.date} · lead day ${d.lead} (${d.word})`, d.skillText,
            d.normalWet != null ? `Normal chance of a ≥1 mm day: ${pc(d.normalWet)}` : null].filter(Boolean).join('\n');
        if (!o.ok) {
            return `<li class="cx-rn-day" data-lead="${d.lead}" data-state="refused" title="${esc(title)}">`
                + `<span class="cx-rn-d">${esc(dayLabel(d.date))}</span><span class="cx-rn-refuse">${esc(REASONS[o.reason] || o.reason)}</span></li>`;
        }
        const h = Math.round(o.pWet * 100);
        return `<li class="cx-rn-day" data-lead="${d.lead}" data-state="ok" data-word="${d.word}" title="${esc(title)}">`
            + `<span class="cx-rn-d">${esc(dayLabel(d.date))}</span>`
            + `<span class="cx-rn-bar" aria-hidden="true"><span style="height:${h}%"></span>`
            + (d.normalWet != null ? `<i style="bottom:${Math.round(d.normalWet * 100)}%"></i>` : '') + `</span>`
            + `<span class="cx-rn-p" data-k="wet">${pc(o.pWet)}</span>`
            + `<span class="cx-rn-h" data-k="heavy">${o.pHeavy == null ? '' : `<small>≥ 10 mm</small> ${pc(o.pHeavy)}`}</span>`
            + `<span class="cx-rn-a" data-k="amount">${o.pWet >= 0.5 ? `~${esc(mm(o.amountMm))}` : ''}</span></li>`;
    }

    function weekRow(w) {
        const o = w.outlook;
        const span = `${dayLabel(w.from)} – ${dayLabel(w.to)}`;
        if (!o.ok) {
            return `<li class="cx-rn-week" data-week="${w.week}" data-state="refused"><span class="cx-rn-wk">Week ${w.week}</span>`
                + `<span class="cx-rn-span">${esc(span)}</span><span class="cx-rn-refuse">${esc(REASONS[o.reason] || o.reason)}</span></li>`;
        }
        const seg = (k, p) => `<span class="cx-rn-t" data-t="${k}" style="flex-basis:${(p * 100).toFixed(1)}%"></span>`;
        const bare = (v) => mm(v).replace(/\s\S+$/, '');        // the number without its unit
        const normal = w.normalRange ? `normal week ${bare(w.normalRange[0])}–${mm(w.normalRange[1])}` : '';
        return `<li class="cx-rn-week" data-week="${w.week}" data-state="ok" data-tilt="${o.tilt ?? 'none'}" title="${esc(w.skillText)}">`
            + `<span class="cx-rn-wk">Week ${w.week}</span><span class="cx-rn-span">${esc(span)}</span>`
            + `<span class="cx-rn-tri" role="img" aria-label="${esc(`Drier ${pc(o.below)}, near normal ${pc(o.near)}, wetter ${pc(o.above)}`)}">`
            + seg('below', o.below) + seg('near', o.near) + seg('above', o.above) + `</span>`
            + `<span class="cx-rn-phrase">${esc(o.phrase)}</span>`
            + `<span class="cx-rn-nums">drier ${pc(o.below)} · near ${pc(o.near)} · wetter ${pc(o.above)}</span>`
            + `<span class="cx-rn-normal">${esc(normal)}</span></li>`;
    }

    function render() {
        root.dataset.state = P.state;
        deps.onState?.(state());
        if (P.state === 'idle') { body.innerHTML = ''; return; }
        if (P.state === 'loading') { body.innerHTML = '<p class="cx-rn-wait">Loading the GEFS ensemble and the local rain normal…</p>'; return; }
        if (P.state === 'down') {
            const why = ARCHIVE_REASONS[P.why] || String(P.why).replace(/:.*$/, '').replace(/_/g, ' ');
            body.innerHTML = `<p class="cx-rn-down" data-why="${esc(P.why)}">Rain outlook unavailable: ${esc(why)}. Nothing is substituted for our archive.</p>`;
            return;
        }
        const m = P.model;
        const g = m.gauge;
        const gaugeLine = g
            ? `Normals from rain gauge <b>${esc(g.id)}</b>, ${esc(deps.fmtText('distance', g.km * 1000))} away (GHCN-Daily, 2016–2024).`
            : P.normalsFailed ? 'The gauge normals did not load — the odds need them, so none are shown.'
                : `<b>No long-record rain gauge within ${NORMAL_MAX_KM} km</b> — the odds are relative to a local normal, so none are shown here. The ensemble totals are below.`;
        const fresh = m.freshness === 'fresh' ? '' : ` <span class="cx-rn-stale">(${esc(m.freshness)})</span>`;
        const days = m.days.filter((d) => !d.past);
        const raw = m.days.filter((d) => !d.past && d.ensMeanMm != null)
            .map((d) => `<li><span>${esc(dayLabel(d.date))}</span> ${esc(mm(d.ensMeanMm))}`
                + (d.membersWet ? ` · ${d.membersWet.wet} of ${d.membersWet.of} members ≥ 1 mm` : '') + '</li>').join('');
        const run = new Date(m.runMs);
        const runText = Number.isFinite(m.runMs) ? `${WD[run.getUTCDay()]} ${run.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][run.getUTCMonth()]} 00 UTC` : m.run;
        body.innerHTML = `<p class="cx-rn-lead">Calibrated odds of rain from the GEFS ensemble run of ${esc(runText)}${fresh}. ${gaugeLine}</p>`
            + `<h3 class="cx-rn-h3">Next days <span>chance of ≥ 1 mm · tick = the normal</span></h3>`
            + `<ol class="cx-rn-days">${days.map(dayCell).join('')}</ol>`
            + `<p class="cx-rn-chip">${esc(days[0]?.skillText ?? '')}${days.length ? ' · days 6–10 are an outlook: skill falls to near the normal by day 10' : ''}</p>`
            + `<h3 class="cx-rn-h3">Weeks ahead <span>vs this place's normal for the week</span></h3>`
            + `<ol class="cx-rn-weeks">${m.weeks.map(weekRow).join('')}</ol>`
            + `<details class="cx-rn-more"><summary>How this is made</summary>`
            + `<p>GEFS v12 (NOAA's 31-member ensemble), ingested into our archive daily. A day is the site's local calendar day to the nearest 6 hours; the calibration was fitted on each gauge's own reporting day. Odds come from logistic fits on the ensemble mean and the local normal, scored out of sample on 2025–26 forecasts against ~840 rain gauges — every skill line is that score. There are no daily odds past day 10 because there is no measured skill there; weeks 3–4 carry only a small edge over the normal.</p>`
            + (raw ? `<p class="cx-rn-rawh">The ensemble itself (raw — not calibrated, no track record):</p><ul class="cx-rn-raw">${raw}</ul>` : '')
            + `</details>`;
    }

    function state() {
        const m = P.model;
        return {
            state: P.state, why: P.why, run: m?.run ?? null, gauge: m?.gauge?.id ?? null,
            days: m?.days?.map((d) => ({ lead: d.lead, date: d.date, past: d.past, ok: d.outlook.ok, reason: d.outlook.reason ?? null,
                pWet: d.outlook.pWet ?? null, membersWet: d.membersWet })) ?? [],
            weeks: m?.weeks?.map((w) => ({ week: w.week, ok: w.outlook.ok, reason: w.outlook.reason ?? null, tilt: w.outlook.tilt ?? null })) ?? [],
        };
    }

    return { setSite, refresh: render, get state() { return state(); } };
}
