// tests/flux-rope-page-odds.mjs — the rules by which the Solar Flux Rope
// Simulator's headline odds are LOCKED and SCORED (js/flux-rope-page-odds.js,
// FLUX_ROPE_AAA_PLAN.md A1). Pure; the last section runs the resolver and
// the scorer on REAL production ledger rows (tests/fixtures/
// flux-rope-ledger-2026-09.json — never hand-edit).
//
//   node tests/flux-rope-page-odds.mjs

import { readFileSync } from 'node:fs';
import {
    PAGE_ODDS_MODELS, PAGE_ODDS, RESOLVE_AFTER_MS, WIDTH_MODEL_ID,
    pageOddsRows, cataloguedLockable, resolvePageOddsRow,
    reliabilityBins, scorePageOdds, oddsFreshness, recordTable,
} from '../js/flux-rope-page-odds.js';
import { blendIndependent, HORIZON_H } from '../js/eruption-forecast.js';
import { FLUX_ROPE_MODEL_ID } from '../js/flux-rope-validation.js';
import { rtEventId } from '../js/validation-scoring.js';

let failures = 0, n = 0;
function check(label, ok, detail = '') {
    n++;
    if (ok) console.log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`);
    else { failures++; console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const near = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol;
const H = 3600e3, DAY = 86.4e6;
const T0 = Date.parse('2026-12-25T06:50:00Z');

console.log('1 · what is locked');
check('the horizon is the eruption forecast\'s own', PAGE_ODDS.horizonH === HORIZON_H);
check('three distinct model ids, none the scored ledger\'s',
    new Set(Object.values(PAGE_ODDS_MODELS)).size === 3
    && !Object.values(PAGE_ODDS_MODELS).includes(FLUX_ROPE_MODEL_ID) && WIDTH_MODEL_ID !== FLUX_ROPE_MODEL_ID);
const CAT = { basis: 'earth-train', pHit: 0.6, p10: 0.3, p20: 0.1, eventIds: ['PP-RT-A', 'PP-RT-B'], train: ['A', 'B'], assimilated: true };
const PRED = { pHit: 0.05, p10: 0.04, p20: 0.01, draws: 200, flown: 40, pAnyLaunch: 0.8, expected: 1.6, seed: 7, regions: [{ region: 4901, p_cme_24h: 0.3 }] };
{
    const { rows, skipped } = pageOddsRows({ nowMs: T0, catalogued: CAT, predicted: PRED, blend: blendIndependent });
    check('both halves ⇒ three rows, one per model', rows.length === 3
        && rows.map((r) => r.model_id).join() === Object.values(PAGE_ODDS_MODELS).join() && !Object.keys(skipped).length);
    check('every row has the same keys (PostgREST refuses a mixed-key batch)',
        new Set(rows.map((r) => Object.keys(r).sort().join())).size === 1);
    check('one issue a day: valid_day = issue_day, lead 0',
        rows.every((r) => r.issue_day === '2026-12-25' && r.valid_day === r.issue_day && r.lead_days === 0));
    const b = rows[2];
    check('the blend is 1 − (1 − a)(1 − b) on both quantities',
        near(b.p_arrival, 1 - 0.4 * 0.95) && near(b.p_geo, 1 - 0.7 * 0.96), `${b.p_arrival} · ${b.p_geo}`);
    check('…and is not the sum (negative control)', !near(b.p_arrival, 0.65));
    check('the blend row carries both halves and the assumption', b.inputs.assumes === 'independent'
        && b.inputs.catalogued.event_ids.length === 2 && b.inputs.predicted.draws === 200);
    check('the page\'s shape is recorded', rows.every((r) => r.inputs.shape === 'width'));
}
{
    const { rows, skipped } = pageOddsRows({ nowMs: T0, catalogued: CAT, predicted: { reason: 'no-probabilities' }, blend: blendIndependent });
    check('a half that could not be computed is NOT locked as 0', rows.length === 1
        && rows[0].inputs.kind === 'catalogued' && skipped.predicted === 'no-probabilities' && /predicted/.test(skipped.blended));
    const r2 = pageOddsRows({ nowMs: T0, catalogued: { reason: 'train-already-resolved' }, predicted: PRED, blend: blendIndependent });
    check('…and without the catalogued half there is no blend', r2.rows.length === 1 && r2.rows[0].inputs.kind === 'predicted');
}
check('a train whose CME already has L1 truth is refused (a postdiction)',
    cataloguedLockable(['a', 'b'], new Set(['b'])).ok === false && cataloguedLockable(['a', 'b'], new Set(['c'])).ok === true
    && cataloguedLockable([], new Set()).ok === true);

console.log('2 · what counts as the event');
const rowOf = (kind, extra = {}) => ({
    model_id: PAGE_ODDS_MODELS[kind], issued_at: new Date(T0).toISOString(),
    inputs: { kind, catalogued: { event_ids: ['PP-RT-A', 'PP-RT-B'], basis: 'earth-train' }, ...extra },
});
const LATE = T0 + RESOLVE_AFTER_MS + H;
const ev = (eventId, launchH, arrived, shockH = NaN, minBzNt = null) =>
    ({ eventId, launchMs: T0 + launchH * H, arrived, shockMs: T0 + shockH * H, minBzNt });
const A_HIT = ev('PP-RT-A', -30, true, 40, -14), B_MISS = ev('PP-RT-B', -10, false);
const res = (kind, events, nowMs = LATE) => resolvePageOddsRow({ row: rowOf(kind), events, nowMs });
check('nothing resolves before horizon + transit + settle', res('catalogued', [A_HIT, B_MISS], T0 + RESOLVE_AFTER_MS - H).note === 'too-early'
    && near(RESOLVE_AFTER_MS / DAY, 10.5));
{
    const r = res('catalogued', [A_HIT, B_MISS]);
    check('a train CME arrives after the issue ⇒ hit, and its Bz < −10 ⇒ geo', r.status === 'resolved' && r.obsArrival === true && r.obsGeo === true);
    const r2 = res('catalogued', [ev('PP-RT-A', -30, true, 40, -6), B_MISS]);
    check('…arrives with Bz −6 ⇒ hit, not geo', r2.obsArrival === true && r2.obsGeo === false);
    const r3 = res('catalogued', [ev('PP-RT-A', -30, false), B_MISS]);
    check('no train CME arrives ⇒ no hit', r3.status === 'resolved' && r3.obsArrival === false && r3.obsGeo === false);
    const r4 = res('catalogued', [ev('PP-RT-A', -30, null), B_MISS]);
    check('one unresolved train CME keeps the row pending — never "no arrival"', r4.status === 'pending' && r4.note === 'truth-pending');
    const r5 = res('catalogued', [ev('PP-RT-A', -30, true, -2, -20), B_MISS]);
    check('a shock BEFORE the issue is not a hit of this forecast', r5.obsArrival === false);
    const r6 = res('catalogued', [B_MISS]);
    check('a train CME the ledger never registered counts as not arriving, and the note says so',
        r6.status === 'resolved' && r6.obsArrival === false && /never Earth-relevant/.test(r6.note));
    const r7 = res('catalogued', [A_HIT, B_MISS, ev('PP-RT-NEW', 20, true, 80, -30)]);
    check('a CME launched AFTER the issue does not count for the catalogued row', r7.obsArrival === true && r7.obsGeo === true
        && res('catalogued', [ev('PP-RT-A', -30, false), B_MISS, ev('PP-RT-NEW', 20, true, 80, -30)]).obsArrival === false);
}
{
    const NEW = ev('PP-RT-NEW', 20, true, 80, -12);
    check('predicted: a CME launched inside the 72 h arrives ⇒ hit', res('predicted', [A_HIT, NEW]).obsArrival === true);
    check('…a train CME arriving is NOT a predicted hit', res('predicted', [A_HIT, B_MISS]).obsArrival === false);
    check('…a launch at +73 h is outside the claim (negative control: +71 h counts)',
        res('predicted', [ev('PP-RT-X', 73, true, 140, -30)]).obsArrival === false
        && res('predicted', [ev('PP-RT-X', 71, true, 140, -30)]).obsArrival === true);
    check('…a CME launched before the issue but not in the train belongs to neither',
        res('predicted', [ev('PP-RT-OLD', -5, true, 50, -30)]).obsArrival === false
        && res('blended', [ev('PP-RT-A', -30, false), B_MISS, ev('PP-RT-OLD', -5, true, 50, -30)]).obsArrival === false);
    check('…an unresolved launch in the window keeps it pending', res('predicted', [ev('PP-RT-X', 30, null)]).status === 'pending');
    check('blended: either kind of arrival', res('blended', [ev('PP-RT-A', -30, false), B_MISS, NEW]).obsArrival === true
        && res('blended', [A_HIT, B_MISS]).obsArrival === true
        && res('blended', [ev('PP-RT-A', -30, false), B_MISS]).obsArrival === false);
    const bzUnknown = [ev('PP-RT-A', -30, true, 40, null), B_MISS];
    check('an arrival whose Bz is not measured yet waits, then resolves with geo unknown',
        res('catalogued', bzUnknown).note === 'bz-pending'
        && res('catalogued', bzUnknown, LATE + (PAGE_ODDS.geoGiveUpDays + 1) * DAY).obsGeo === null);
}

console.log('3 · the score');
const rec = (kind, day, p, obs, extra = {}) => ({
    model_id: PAGE_ODDS_MODELS[kind], issue_day: day, p_arrival: p, p_geo: p / 2,
    obs_arrival: obs, obs_geo: obs === null ? null : false, resolved_at: obs === null ? null : 'x', basis: 'earth-train', ...extra,
});
{
    const rows = [rec('catalogued', '2026-01-01', 0.8, true), rec('catalogued', '2026-01-02', 0.2, false),
        rec('catalogued', '2026-01-03', 0.6, false), rec('catalogued', '2026-01-04', 0.5, null),
        rec('catalogued', '2026-01-05', 0, false, { basis: 'none-in-flight' })];
    const s = scorePageOdds(rows).models.catalogued;
    const bs = (0.04 + 0.04 + 0.36) / 3, clim = ((1 - 1 / 3) ** 2 + 2 * (1 / 3) ** 2) / 3;
    check('Brier and the base-rate reference are the hand numbers', near(s.hit.brier, bs) && near(s.hit.brierClim, clim)
        && near(s.hit.bss, 1 - bs / clim), `${s.hit.brier.toFixed(4)} vs ${s.hit.brierClim.toFixed(4)}`);
    check('pending rows are counted, never scored', s.locked === 5 && s.pending === 1 && s.resolved === 3);
    check('a nothing-in-flight row (0 % vs a certain no) is left out of the catalogued score', s.trivial === 1 && s.hit.n === 3);
    const naive = (0.04 + 0.04 + 0.36 + 0) / 4;
    check('…counting it would have flattered the score (negative control)', naive < s.hit.brier);
    check('below 30 resolved rows no verdict is given', s.hit.verdict === 'too-few' && PAGE_ODDS.minScored === 30);
    check('reliability bins hold every scored row once', s.hit.bins.reduce((a, b) => a + b.n, 0) === 3
        && s.hit.bins.find((b) => b.lo === 0.75).obsRate === 1);
}
{
    const many = (f) => Array.from({ length: 40 }, (_, i) => rec('predicted', `2026-02-${String(i + 1).padStart(2, '0')}`, f(i), i % 4 === 0));
    const perfect = scorePageOdds(many((i) => (i % 4 === 0 ? 1 : 0))).models.predicted.hit;
    const base = scorePageOdds(many(() => 0.25)).models.predicted.hit;
    const wrong = scorePageOdds(many((i) => (i % 4 === 0 ? 0 : 1))).models.predicted.hit;
    check('a perfect record scores BSS 1 and is called ahead', near(perfect.bss, 1) && perfect.verdict === 'ahead-of-base-rate');
    check('quoting the base rate every day scores BSS 0 — not ahead (negative control)', near(base.bss, 0) && base.verdict === 'behind-base-rate');
    check('an inverted record is behind', wrong.bss < 0 && wrong.verdict === 'behind-base-rate');
    const none = scorePageOdds(Array.from({ length: 40 }, (_, i) => rec('predicted', `d${i}`, 0.05, false))).models.predicted.hit;
    check('a record with no event on it gives no verdict', none.verdict === 'no-contrast' && none.bss === null);
}
{
    const rows = [];
    for (let i = 0; i < 4; i++) {
        const d = `2026-03-0${i + 1}`, o = i === 0;
        rows.push(rec('catalogued', d, 0.1, false), rec('blended', d, i === 0 ? 0.7 : 0.15, o));
    }
    const p = scorePageOdds(rows).paired;
    check('paired: catalogued-alone and the blend on the SAME days against the blend\'s event',
        p.n === 4 && near(p.brierCataloguedAlone, (0.81 + 3 * 0.01) / 4) && near(p.brierBlended, (0.09 + 3 * 0.0225) / 4) && p.verdict === 'too-few');
}
check('bins: p = 1 lands in the last bin, p = 0 in the first',
    reliabilityBins([{ p: 1, obs: true }, { p: 0, obs: false }]).map((b) => b.n).join() === '1,0,0,0,1');
check('freshness is the age of the newest lock', oddsFreshness(T0, T0 + 20 * H).state === 'fresh'
    && oddsFreshness(T0, T0 + 30 * H).state === 'stale' && oddsFreshness(T0, T0 + 60 * H).state === 'expired'
    && oddsFreshness(NaN, T0).state === 'expired');

console.log('3b · what the page prints');
{
    check('no score ⇒ no table (the page says the record is unavailable)', recordTable(null) === null && recordTable({}) === null);
    const empty = recordTable({ score: scorePageOdds([]), min_scored: 30, resolve_after_days: 10.5 });
    check('nothing locked yet says so, with three rows of zeros and no verdict', empty.rows.length === 3
        && empty.rows.every((r) => r.locked === 0 && r.brier === '—' && r.verdictText === 'none resolved yet')
        && /first daily lock/.test(empty.status) && empty.paired === null && /no arrival has been scored/.test(empty.width));
    const locked = recordTable({ score: scorePageOdds([rec('blended', '2026-12-26', 0.3, null), rec('predicted', '2026-12-26', 0.1, null)]),
        min_scored: 30, resolve_after_days: 10.5 });
    check('locked but unresolved says when the first days resolve', /since 2026-12-26/.test(locked.status) && /10\.5 days/.test(locked.status));
    const w = recordTable({ score: scorePageOdds([]), width_shadow: { comparison: { events: 3, width: { brier10: 0.2 }, v1: { brier10: 0.4 } } } });
    check('a width comparison under 10 arrivals is printed as too few to switch on', /same 3 arrived CMEs/.test(w.width)
        && /0\.200 with the width, 0\.400 with the circle/.test(w.width) && /too few to switch on/.test(w.width));
}

console.log('4 · the same rules on the REAL 2026-09 ledger (flux-rope-v1, circle shape)');
{
    const fx = JSON.parse(readFileSync(new URL('./fixtures/flux-rope-ledger-2026-09.json', import.meta.url), 'utf8'));
    const obsById = new Map(fx.observations.map((o) => [o.event_id, o]));
    const launchOf = new Map(fx.locks.map((l) => [l.event_id, Date.parse(l.inputs.launch)]));
    const events = fx.observations.map((o) => ({
        eventId: o.event_id, launchMs: launchOf.get(o.event_id) ?? NaN, arrived: o.arrived === true,
        shockMs: o.shock_arrival_utc ? Date.parse(o.shock_arrival_utc) : NaN,
        minBzNt: null,
    }));
    // One "catalogued" issue per day the cron wrote a lock: the day's own
    // locked p_hit and the train it was computed for.
    const byDay = new Map();
    for (const l of fx.locks) {
        const d = l.issued_at.slice(0, 10);
        if (!byDay.has(d) || l.issued_at > byDay.get(d).issued_at) byDay.set(d, l);
    }
    const scoredRows = []; let refused = 0;
    for (const [day, l] of [...byDay].sort()) {
        const issuedMs = Date.parse(l.issued_at);
        const ids = l.inputs.train.map(rtEventId);
        // What the ledger already knew at issue time: shocks before it.
        const seen = new Set(ids.filter((id) => {
            const o = obsById.get(id);
            return o?.arrived && Date.parse(o.shock_arrival_utc) < issuedMs;
        }));
        if (!cataloguedLockable(ids, seen).ok) { refused++; continue; }
        const { rows } = pageOddsRows({ nowMs: issuedMs, shape: 'circle', blend: blendIndependent, predicted: { reason: 'not-archived' },
            catalogued: { basis: 'earth-train', pHit: l.inputs.p_hit, p10: l.inputs.p10, p20: l.inputs.p20, eventIds: ids, train: l.inputs.train } });
        const row = rows[0];
        const r = resolvePageOddsRow({ row, events, nowMs: issuedMs + 40 * DAY });
        if (r.status !== 'resolved') continue;
        scoredRows.push({ ...row, basis: 'earth-train', obs_arrival: r.obsArrival, obs_geo: r.obsGeo, resolved_at: 'x' });
        console.log(`      ${day}  P(hit) ${(row.p_arrival * 100).toFixed(0).padStart(3)} %  train ${ids.length}  → ${r.obsArrival ? 'ARRIVED' : 'no arrival'}`);
    }
    const s = scorePageOdds(scoredRows).models.catalogued;
    check('the real record has lock days, and post-shock days are refused', byDay.size === 12 && refused >= 1, `${byDay.size} lock days, ${refused} refused`);
    check('every lockable real day resolves', s.resolved === byDay.size - refused && s.pending === 0);
    check('real days carry both outcomes', s.hit.events > 0 && s.hit.events < s.hit.n);
    check('a real score exists and is not yet a verdict (too few days)', Number.isFinite(s.hit.brier) && s.hit.verdict === 'too-few');
    console.log(`MEASURE real_circle_days ${s.hit.n}`);
    console.log(`MEASURE real_circle_arrival_days ${s.hit.events}`);
    console.log(`MEASURE real_circle_brier_hit ${s.hit.brier.toFixed(4)}`);
    console.log(`MEASURE real_circle_brier_base_rate ${s.hit.brierClim.toFixed(4)}`);
    console.log(`MEASURE real_circle_bss ${s.hit.bss.toFixed(3)}`);
}

// ── 5. The production probe's rule, and that it is scheduled after the cron ──
{
    const { checkOddsPayload } = await import('../js/flux-rope-page-odds.js');
    const now = Date.parse('2026-12-26T07:40:00Z');
    const at = (h) => new Date(now - h * 3600e3).toISOString();
    const lat = (h, p = 0.01) => ({ issue_day: '2026-12-26', issued_at: at(h), p_hit: p, p10: p });
    const good = () => ({ freshness: 'fresh', data: { updated: at(0.8), score: { models: {} },
        latest: { catalogued: { ...lat(0.8, 0), basis: 'none-in-flight' }, predicted: lat(0.8), blended: lat(0.8) } } });
    check('a quiet Sun locked 50 min ago passes', checkOddsPayload(good(), now).length === 0);
    check('never locked is a problem (and says the cron has not run)',
        /cron has not run/.test(checkOddsPayload({ freshness: 'expired', reasons: ['no_issue_locked'], data: { updated: null } }, now)[0] ?? ''));
    const late = good(); late.data.updated = at(30); late.freshness = 'stale';
    for (const k of Object.keys(late.data.latest)) late.data.latest[k].issued_at = at(30);
    check('yesterday\'s lock only is a problem', checkOddsPayload(late, now).some((p) => /30\.0 h old/.test(p)));
    const lying = good(); lying.freshness = 'stale';
    check('a route whose freshness disagrees with its own newest lock is a problem', checkOddsPayload(lying, now).length === 1);
    const half = good(); half.data.latest.predicted = lat(30);
    check('one half missing for a day is allowed (regions feed down)', checkOddsPayload(half, now).length === 0);
    const dead = good(); dead.data.latest.predicted = lat(80); dead.data.latest.blended = null;
    const pd = checkOddsPayload(dead, now);
    check('a half missing for two days, or never locked, is a problem', pd.length === 2, pd.join(' | '));
    const bad = good(); bad.data.latest.blended.p_hit = 1.4;
    check('a probability outside [0, 1] is a problem', checkOddsPayload(bad, now).some((p) => /not a probability/.test(p)));
    check('no data block is a problem', checkOddsPayload({}, now).length === 1);

    const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    const cron = vercel.crons.find((c) => c.path === '/api/cron/flux-rope-odds');
    const wf = readFileSync(new URL('../.github/workflows/cme-ledger-daily.yml', import.meta.url), 'utf8');
    const m = wf.match(/cron:\s*'(\d+) (\d+) \* \* \*'/);
    const [cm, ch] = (cron?.schedule ?? '').split(' ').map(Number);
    check('flux-rope-odds is a DAILY cron', /^\d+ \d+ \* \* \*$/.test(cron?.schedule ?? ''), cron?.schedule);
    check('the daily probe runs ≥ 45 min after it', m && (Number(m[2]) * 60 + Number(m[1])) - (ch * 60 + cm) >= 45, m?.[0]);
    check('…and runs scripts/check-flux-rope-odds.mjs even if the ledger probe failed',
        /if: always\(\)\s*\n\s*run: node scripts\/check-flux-rope-odds\.mjs/.test(wf));
}

console.log(failures ? `\nflux-rope-page-odds: ${failures} of ${n} FAILED` : `\nflux-rope-page-odds: all ${n} checks passed`);
process.exit(failures ? 1 : 0);
