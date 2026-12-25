/**
 * flux-rope-page-odds.js — the Solar Flux Rope Simulator's headline odds,
 * LOCKED once a day and SCORED against what arrived (FLUX_ROPE_AAA_PLAN.md
 * step A1). PURE: no DOM, no fetch, no ambient time. The cron
 * (api/cron/flux-rope-odds.js) writes the rows, the route
 * (/api/flux-rope/odds-skill) scores them, the page draws the table.
 *
 * WHY THIS EXISTS. flux-rope-live.html prints three probabilities nothing
 * had ever checked: the odds from the CMEs in flight flown on the §23 width
 * shape, the odds from eruptions not yet seen (eruption-forecast.js), and
 * the two joined as independent. The scored ledger (flux-rope-v1) flies the
 * circle and knows nothing about predicted eruptions. Until these rows
 * have resolved, none of the three may be quoted as a forecast.
 *
 * WHAT IS LOCKED — three rows a day in `cme_outlook_issues` (the outlook's
 * own table; its readers all filter on model_id, and its key
 * (model_id, issue_day, valid_day) with ignore-duplicates makes the day's
 * FIRST issue the record). valid_day = issue_day; lead_days = 0; the window
 * is in `inputs`.
 *
 *   frl-odds-catalogued-v1   P(a CME of the train in flight arrives at L1)
 *   frl-odds-predicted-v0    P(a CME launched in the next 72 h arrives)
 *   frl-odds-blended-v0      1 − (1 − a)(1 − b), the page's headline
 *   p_geo on each            the same event AND its observed min Bz < −10 nT
 *
 * THE EVENTS (each is exactly what its number claims — nothing wider):
 *   catalogued  an observed arrival, AFTER the issue, of a CME that was in
 *               the modelled train at issue time.
 *   predicted   an observed arrival of a CME LAUNCHED in (issue, issue+72 h].
 *   blended     either.
 * An arrival of a CME that launched before the issue and was not in the
 * train (a glancing CME, or one DONKI catalogued late) belongs to neither
 * and is not counted — the same rule cme-outlook.js resolves with.
 *
 * HONESTY RULES (each gated in tests/flux-rope-page-odds.mjs):
 *   · No catalogued/blended row is locked when a train CME already has L1
 *     truth: the provider has assimilated that shock, so its P(hit) is a
 *     postdiction (filterLockableRows' rule, applied to the train).
 *   · A row resolves only when EVERY CME it depends on has resolved truth;
 *     an unresolved one keeps the row pending, never "no arrival".
 *   · A train CME with no ledger event was never Earth-relevant (the ledger
 *     registers every CME within half-width + 20° of Earth) and counts as
 *     not arriving. The count is carried in the resolution note.
 *   · Truth is the ledger's cme_l1_observations — the same shocks, the same
 *     min Bz — never a second detector.
 *   · Skill is against the SAMPLE base rate of the same rows, and no
 *     verdict is given below MIN_SCORED rows.
 */

import { brierByLead } from './cme-outlook.js';

export const WIDTH_MODEL_ID = 'flux-rope-v1-width';

export const PAGE_ODDS_MODELS = Object.freeze({
    catalogued: 'frl-odds-catalogued-v1',
    predicted: 'frl-odds-predicted-v0',
    blended: 'frl-odds-blended-v0',
});
export const PAGE_ODDS_KINDS = Object.freeze(Object.keys(PAGE_ODDS_MODELS));

const H = 3600e3, DAY = 86.4e6;

export const PAGE_ODDS = Object.freeze({
    horizonH: 72,        // predicted launches counted (eruption-forecast HORIZON_H)
    transitH: 132,       // longest transit flown (flyPredicted's tail)
    settleH: 48,         // the ledger's own truth resolution lag after passage
    geoBzNt: -10,        // p_geo threshold (the page's "below −10 nT")
    geoGiveUpDays: 21,   // an arrival whose Bz never resolves: obs_geo = null
    minScored: 30,       // rows before any ahead/behind verdict
});

/** ms after the issue at which a row may resolve. */
export const RESOLVE_AFTER_MS = (PAGE_ODDS.horizonH + PAGE_ODDS.transitH + PAGE_ODDS.settleH) * H;

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const clamp01 = (p) => Math.min(1, Math.max(0, p));
const r4 = (x) => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : null);

/**
 * The day's rows. `catalogued` / `predicted` are either the numbers or a
 * `{ reason }` — a half that could not be computed is NOT locked as 0, and
 * the blend is locked only when both halves are numbers.
 *
 * @param {object} a
 * @param {number} a.nowMs
 * @param {{pHit,p10,p20,basis,eventIds,train,assimilated}|{reason}} a.catalogued
 *        basis: 'earth-train' | 'all-directions' | 'none-in-flight'
 * @param {{pHit,p10,p20,draws,flown,pAnyLaunch,expected,seed,regions,carriedFromDay}|{reason}} a.predicted
 * @param {(a:number,b:number)=>number} a.blend   eruption-forecast blendIndependent
 * @param {string} [a.shape]  'width' (§23, what the page flies) | 'circle'
 * @returns {{ rows: object[], skipped: object }}
 */
export function pageOddsRows({ nowMs, catalogued, predicted, blend, shape = 'width' }) {
    const rows = [], skipped = {};
    const ok = (h) => h && !h.reason && Number.isFinite(h.pHit) && Number.isFinite(h.p10);
    const day = isoDay(nowMs);
    const base = {
        issued_at: new Date(nowMs).toISOString(), issue_day: day, valid_day: day,
        lead_days: 0, lower_bound: false,
    };
    const catIn = ok(catalogued) ? {
        basis: catalogued.basis, event_ids: catalogued.eventIds ?? [], train: catalogued.train ?? [],
        assimilated: catalogued.assimilated === true,
        p_hit: r4(catalogued.pHit), p10: r4(catalogued.p10), p20: r4(catalogued.p20),
    } : null;
    const predIn = ok(predicted) ? {
        p_hit: r4(predicted.pHit), p10: r4(predicted.p10), p20: r4(predicted.p20),
        draws: predicted.draws, flown: predicted.flown, p_any_launch: r4(predicted.pAnyLaunch),
        seed: predicted.seed ?? null, regions: predicted.regions ?? [],
        ...(predicted.carriedFromDay ? { carried_from_day: predicted.carriedFromDay } : {}),
    } : null;
    const common = { horizon_h: PAGE_ODDS.horizonH, transit_h: PAGE_ODDS.transitH, shape };
    if (catIn) {
        rows.push({ ...base, model_id: PAGE_ODDS_MODELS.catalogued,
            p_arrival: clamp01(catalogued.pHit), p_geo: clamp01(catalogued.p10), expected: null,
            inputs: { kind: 'catalogued', ...common, catalogued: catIn } });
    } else skipped.catalogued = catalogued?.reason ?? 'not-computed';
    if (predIn) {
        rows.push({ ...base, model_id: PAGE_ODDS_MODELS.predicted,
            p_arrival: clamp01(predicted.pHit), p_geo: clamp01(predicted.p10),
            expected: Number.isFinite(predicted.expected) ? predicted.expected : null,
            inputs: { kind: 'predicted', ...common, predicted: predIn } });
    } else skipped.predicted = predicted?.reason ?? 'not-computed';
    if (catIn && predIn) {
        rows.push({ ...base, model_id: PAGE_ODDS_MODELS.blended,
            p_arrival: clamp01(blend(catalogued.pHit, predicted.pHit)),
            p_geo: clamp01(blend(catalogued.p10, predicted.p10)), expected: null,
            inputs: { kind: 'blended', ...common, assumes: 'independent',
                catalogued: catIn, predicted: predIn } });
    } else skipped.blended = !catIn ? `catalogued: ${skipped.catalogued}` : `predicted: ${skipped.predicted}`;
    return { rows, skipped };
}

/**
 * May the catalogued half be locked? Not once any CME of the train has L1
 * truth (arrived OR ruled out): the forecast has seen it.
 */
export function cataloguedLockable(eventIds, resolvedEventIds) {
    const seen = (eventIds ?? []).filter((id) => resolvedEventIds?.has(id));
    return seen.length ? { ok: false, reason: 'train-already-resolved', seen } : { ok: true };
}

function geoOf(hits, { nowMs, issuedMs }) {
    if (!hits.length) return { obsGeo: false };
    if (hits.some((e) => Number.isFinite(e.minBzNt) && e.minBzNt < PAGE_ODDS.geoBzNt)) return { obsGeo: true };
    if (hits.every((e) => Number.isFinite(e.minBzNt))) return { obsGeo: false };
    if (nowMs >= issuedMs + RESOLVE_AFTER_MS + PAGE_ODDS.geoGiveUpDays * DAY) {
        return { obsGeo: null, note: 'bz-unresolved' };
    }
    return { pending: 'bz-pending' };
}

/**
 * Resolve one locked row against the ledger's truth.
 *
 * @param {object} a
 * @param {{model_id, issued_at, inputs}} a.row
 * @param {Array<{eventId, launchMs, arrived:(boolean|null), shockMs, minBzNt}>} a.events
 *        every ledger event that could matter; arrived null = truth not resolved yet
 * @param {number} a.nowMs
 * @returns {{status:'pending', note} | {status:'resolved', obsArrival, obsGeo, note?}}
 */
export function resolvePageOddsRow({ row, events = [], nowMs }) {
    const issuedMs = Date.parse(row?.issued_at);
    const kind = row?.inputs?.kind;
    if (!Number.isFinite(issuedMs) || !PAGE_ODDS_KINDS.includes(kind)) {
        return { status: 'pending', note: 'unreadable-row' };
    }
    if (!(nowMs >= issuedMs + RESOLVE_AFTER_MS)) return { status: 'pending', note: 'too-early' };
    const byId = new Map(events.map((e) => [e.eventId, e]));
    const members = [];
    let unregistered = 0;
    if (kind !== 'predicted') {
        for (const id of row.inputs.catalogued?.event_ids ?? []) {
            const e = byId.get(id);
            if (e) members.push(e); else unregistered++;
        }
    }
    const inTrain = new Set(members.map((e) => e.eventId));
    const launched = kind === 'catalogued' ? [] : events.filter((e) => !inTrain.has(e.eventId)
        && Number.isFinite(e.launchMs) && e.launchMs > issuedMs
        && e.launchMs <= issuedMs + PAGE_ODDS.horizonH * H);
    const depends = [...members, ...launched];
    if (depends.some((e) => typeof e.arrived !== 'boolean')) return { status: 'pending', note: 'truth-pending' };
    // An arrival counts only AFTER the issue (a train CME that had already
    // hit is refused at lock time; this is the second line of defence).
    const hits = depends.filter((e) => e.arrived === true
        && Number.isFinite(e.shockMs) && e.shockMs > issuedMs);
    const geo = geoOf(hits, { nowMs, issuedMs });
    if (geo.pending) return { status: 'pending', note: geo.pending };
    const notes = [geo.note, unregistered ? `${unregistered} train CME(s) never Earth-relevant` : null]
        .filter(Boolean);
    return {
        status: 'resolved', obsArrival: hits.length > 0, obsGeo: geo.obsGeo,
        ...(notes.length ? { note: notes.join('; ') } : {}),
    };
}

// ── Scoring ────────────────────────────────────────────────────────────────

export const RELIABILITY_EDGES = Object.freeze([0, 0.1, 0.25, 0.5, 0.75, 1]);

/** Forecast probability binned against what happened. Empty bins are kept (n 0). */
export function reliabilityBins(pairs, edges = RELIABILITY_EDGES) {
    const bins = [];
    for (let i = 0; i + 1 < edges.length; i++) bins.push({ lo: edges[i], hi: edges[i + 1], n: 0, sumP: 0, events: 0 });
    for (const { p, obs } of pairs ?? []) {
        if (!Number.isFinite(p) || typeof obs !== 'boolean') continue;
        let i = bins.findIndex((b, k) => p >= b.lo && (p < b.hi || k === bins.length - 1));
        if (i < 0) i = p < edges[0] ? 0 : bins.length - 1;
        bins[i].n++; bins[i].sumP += p; bins[i].events += obs ? 1 : 0;
    }
    return bins.map((b) => ({
        lo: b.lo, hi: b.hi, n: b.n,
        meanP: b.n ? b.sumP / b.n : null, obsRate: b.n ? b.events / b.n : null,
    }));
}

function scoreQuantity(pairs) {
    const ok = (pairs ?? []).filter((x) => Number.isFinite(x.p) && typeof x.obs === 'boolean');
    if (!ok.length) return { n: 0, events: 0, baseRate: null, brier: null, brierClim: null, bss: null, verdict: 'none-resolved', bins: reliabilityBins([]) };
    const baseRate = ok.filter((x) => x.obs).length / ok.length;
    // ONE Brier implementation: the outlook's (lead 0 for every row here).
    const [b] = brierByLead(ok.map((x) => ({ lead_days: 0, p: x.p, obs: x.obs })), baseRate);
    return {
        n: b.n, events: b.events, baseRate, brier: b.brier, brierClim: b.brierClim, bss: b.bss,
        // Below minScored — or with no event (or only events) on the record —
        // a skill score is noise, and says so.
        verdict: b.n < PAGE_ODDS.minScored ? 'too-few'
            : (b.events === 0 || b.events === b.n) ? 'no-contrast'
            : b.bss > 0 ? 'ahead-of-base-rate' : 'behind-base-rate',
        bins: reliabilityBins(ok),
    };
}

/**
 * Score the record. `rows` = cme_outlook_issues rows of the three models
 * (resolved and pending), each with `basis` = inputs.catalogued.basis.
 *
 * `paired` compares catalogued-alone with the blend on the SAME issue days —
 * the question the blend exists to answer: does adding eruptions not yet
 * seen make the headline better or worse?
 */
export function scorePageOdds(rows) {
    const out = { models: {}, paired: null };
    const idOf = Object.fromEntries(Object.entries(PAGE_ODDS_MODELS).map(([k, v]) => [v, k]));
    const byKind = { catalogued: [], predicted: [], blended: [] };
    for (const r of rows ?? []) { const k = idOf[r?.model_id]; if (k) byKind[k].push(r); }
    for (const kind of PAGE_ODDS_KINDS) {
        const all = byKind[kind];
        // A catalogued row locked with nothing in flight is 0 % against a
        // certain "no" — true, and worth nothing as evidence. It is counted
        // (`trivial`) and left out of the catalogued score; the blend keeps
        // those days, because there the blend IS the predicted half.
        const trivial = kind === 'catalogued'
            ? all.filter((r) => r.basis === 'none-in-flight').length : 0;
        const done = all.filter((r) => r.resolved_at != null && typeof r.obs_arrival === 'boolean'
            && !(kind === 'catalogued' && r.basis === 'none-in-flight'));
        out.models[kind] = {
            trivial,
            modelId: PAGE_ODDS_MODELS[kind],
            locked: all.length, resolved: done.length,
            pending: all.filter((r) => r.resolved_at == null).length,
            firstIssueDay: all.reduce((m, r) => (m === null || r.issue_day < m ? r.issue_day : m), null),
            lastIssueDay: all.reduce((m, r) => (m === null || r.issue_day > m ? r.issue_day : m), null),
            hit: scoreQuantity(done.map((r) => ({ p: r.p_arrival, obs: r.obs_arrival }))),
            geo: scoreQuantity(done.filter((r) => typeof r.obs_geo === 'boolean')
                .map((r) => ({ p: r.p_geo, obs: r.obs_geo }))),
        };
    }
    const doneBy = (kind) => new Map(byKind[kind]
        .filter((r) => r.resolved_at != null && typeof r.obs_arrival === 'boolean')
        .map((r) => [r.issue_day, r]));
    const cat = doneBy('catalogued'), bl = doneBy('blended');
    const days = [...cat.keys()].filter((d) => bl.has(d));
    if (days.length) {
        // The catalogued half is scored here on the BLEND's event (either
        // kind of arrival): that is the headline it would have been.
        const sq = (p, o) => (p - (o ? 1 : 0)) ** 2;
        let a = 0, b = 0;
        for (const d of days) { const o = bl.get(d).obs_arrival; a += sq(cat.get(d).p_arrival, o); b += sq(bl.get(d).p_arrival, o); }
        out.paired = {
            n: days.length, brierCataloguedAlone: a / days.length, brierBlended: b / days.length,
            verdict: days.length < PAGE_ODDS.minScored ? 'too-few'
                : b < a ? 'blend-better' : b > a ? 'blend-worse' : 'equal',
        };
    }
    return out;
}

/** fresh ≤ 26 h · stale ≤ 50 h · expired — the daily lock's own freshness. */
export function oddsFreshness(newestIssuedMs, nowMs) {
    if (!Number.isFinite(newestIssuedMs)) return { state: 'expired', ageH: null };
    const ageH = (nowMs - newestIssuedMs) / H;
    return { state: ageH <= 26 ? 'fresh' : ageH <= 50 ? 'stale' : 'expired', ageH };
}

/**
 * The production probe's rule (scripts/check-flux-rope-odds.mjs): given
 * /api/flux-rope/odds-skill's whole body, the list of things that are wrong.
 * Empty = the daily lock is running. A QUIET SUN PASSES — "nothing in flight,
 * 1 % from eruptions not yet seen" is a healthy record; no lock today is not.
 * A half that could not be computed (regions feed down) is allowed for ONE
 * day; missing on the newest lock AND absent for > 50 h it is a problem.
 */
export function checkOddsPayload(payload, nowMs) {
    const problems = [];
    const d = payload?.data;
    if (!d || typeof d !== 'object') return ['the route returned no data block'];
    const reasons = Array.isArray(payload.reasons) ? payload.reasons : [];
    if (reasons.includes('no_issue_locked') || !d.updated) {
        return ['no daily odds have ever been locked (the 06:50 UT cron has not run on this deployment)'];
    }
    const fresh = oddsFreshness(Date.parse(d.updated), nowMs);
    if (fresh.state !== 'fresh') {
        problems.push(`the newest lock is ${fresh.ageH.toFixed(1)} h old (limit 26 h) — the daily cron did not run or locked nothing`);
    }
    if (payload.freshness !== fresh.state) {
        problems.push(`the route says freshness '${payload.freshness}' but its newest lock makes it '${fresh.state}'`);
    }
    const latest = d.latest ?? {};
    for (const kind of PAGE_ODDS_KINDS) {
        const r = latest[kind];
        if (!r) { problems.push(`no '${kind}' odds have been locked in the look-back window`); continue; }
        const ageH = (nowMs - Date.parse(r.issued_at)) / H;
        if (!(ageH <= 50)) problems.push(`'${kind}' odds were last locked ${Number.isFinite(ageH) ? ageH.toFixed(0) + ' h' : 'at an unreadable time'} ago — that half has not been computable for two days`);
        for (const [name, v] of [['p_hit', r.p_hit], ['p10', r.p10]]) {
            if (v !== null && v !== undefined && !(Number.isFinite(v) && v >= 0 && v <= 1)) {
                problems.push(`'${kind}' ${name} is ${v}, not a probability`);
            }
        }
        if (!Number.isFinite(r.p_hit)) problems.push(`'${kind}' has no P(hit)`);
    }
    if (!d.score || typeof d.score !== 'object') problems.push('the route returned no score block');
    return problems;
}

// ── What a page prints (pure; flux-rope-live.html draws it) ────────────────

const KIND_LABEL = Object.freeze({
    catalogued: 'CMEs in flight', predicted: 'Eruptions not yet seen', blended: 'Headline (both)',
});
const VERDICT_TEXT = Object.freeze({
    'none-resolved': 'none resolved yet',
    'too-few': 'too few to judge',
    'no-contrast': 'no contrast yet',
    'ahead-of-base-rate': 'ahead of the base rate',
    'behind-base-rate': 'behind the base rate',
});

/**
 * The record as rows of plain values for a table, plus the sentences under
 * it. `data` is /api/flux-rope/odds-skill's `data`. Returns null without a
 * score (the page then says the record is unavailable — never an empty table).
 */
export function recordTable(data) {
    const models = data?.score?.models;
    if (!models) return null;
    const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '—');
    const rows = PAGE_ODDS_KINDS.map((kind) => {
        const m = models[kind];
        return {
            kind, label: KIND_LABEL[kind], locked: m.locked, resolved: m.hit.n, arrivals: m.hit.events,
            brier: f3(m.hit.brier), baseRate: f3(m.hit.brierClim),
            verdict: m.hit.verdict, verdictText: VERDICT_TEXT[m.hit.verdict] ?? m.hit.verdict,
            geoResolved: m.geo.n, geoBrier: f3(m.geo.brier), geoBaseRate: f3(m.geo.brierClim),
            geoVerdictText: VERDICT_TEXT[m.geo.verdict] ?? m.geo.verdict,
        };
    });
    const anyLocked = rows.some((r) => r.locked > 0);
    const need = data.min_scored ?? PAGE_ODDS.minScored;
    const most = Math.max(...rows.map((r) => r.resolved));
    const status = !anyLocked ? 'No odds have been locked yet — the first daily lock starts the record.'
        : most === 0 ? `Locked daily since ${models.blended.firstIssueDay ?? models.predicted.firstIssueDay ?? models.catalogued.firstIssueDay}; the first days resolve about ${data.resolve_after_days ?? 10.5} days after they were locked.`
        : most < need ? `${most} day${most === 1 ? '' : 's'} resolved so far; a verdict needs ${need}.`
        : 'Enough days have resolved to judge.';
    const p = data.score.paired;
    const paired = !p ? null
        : p.verdict === 'too-few'
            ? `Adding the predicted eruptions: ${p.n} day${p.n === 1 ? '' : 's'} compared so far (Brier ${f3(p.brierBlended)} with, ${f3(p.brierCataloguedAlone)} without) — too few to judge.`
            : `Adding the predicted eruptions made the headline ${p.verdict === 'blend-better' ? 'better' : p.verdict === 'blend-worse' ? 'worse' : 'no different'} over ${p.n} days (Brier ${f3(p.brierBlended)} with, ${f3(p.brierCataloguedAlone)} without).`;
    const c = data.width_shadow?.comparison;
    const width = c && c.events > 0
        ? `Rope width against the circle, on the same ${c.events} arrived CME${c.events === 1 ? '' : 's'}: Brier for Bz below −10 nT ${f3(c.width?.brier10)} with the width, ${f3(c.v1?.brier10)} with the circle${c.events < 10 ? ' — too few to switch on' : ''}.`
        : 'Rope width against the circle: no arrival has been scored on both shapes yet.';
    return { rows, status, paired, width, trivial: models.catalogued.trivial ?? 0 };
}
