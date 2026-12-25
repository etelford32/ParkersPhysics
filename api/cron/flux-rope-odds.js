/**
 * Vercel cron: /api/cron/flux-rope-odds   (daily 06:50 UT, after
 * validation-rerun 06:30 has resolved the day's L1 truth)
 *
 * Locks what the Solar Flux Rope Simulator (flux-rope-live.html) SHOWS, so
 * it can be scored (FLUX_ROPE_AAA_PLAN.md step A1). Two things, each with
 * its own failure, neither touching the flux-rope-v1 ledger:
 *
 *   1. SHADOW `flux-rope-v1-width` in cme_arrival_forecasts — the shared
 *      provider on the same train with the spec §23 rope width
 *      (axisFromWidth), locked under the SAME guards as flux-rope-v1
 *      (filterLockableRows, needsNewIssue) and compared with it on the same
 *      events by validation-rerun (`metrics.shadowWidth`).
 *
 *   2. THE PAGE'S HEADLINE ODDS in cme_outlook_issues — three rows a day
 *      (catalogued · predicted · blended), resolved here ~10.5 days later
 *      against cme_l1_observations. Rules: js/flux-rope-page-odds.js (PURE,
 *      node-gated). No new table: the outlook table's key and columns fit,
 *      and every reader of it filters on model_id.
 *
 * WHY ITS OWN CRON: validation-rerun already uses ~50 of its 60 s. The
 * 200-future Monte Carlo here is ~3 s of kernel time plus two provider
 * runs; inside that cron it would starve the record-before-predict ledger.
 *
 * The numbers are computed the way the page computes them: catalogued =
 * the Earth-relevant train through the provider (assimilating live L1) on
 * the width shape, or — nothing Earth-relevant in flight — every CME in
 * flight in any direction, or 0 with nothing in flight at all; predicted =
 * eruption-forecast.js's own plan/fly/combine with the page's seeds.
 *
 * NODE runtime, (req, res) signature — a returned Response is ignored.
 */

import { readFile } from 'node:fs/promises';
import { serverKey, bearerFor } from '../_lib/supabase-keys.js';
import { fetchWithTimeout } from '../_lib/responses.js';
import { normalizeSolarRegions } from '../_lib/noaa-regions.js';
import { fetchDonkiCatalog } from './validation-rerun.js';
import { rtEventId, needsNewIssue } from '../../js/validation-scoring.js';
import {
    fluxRopeForecastRows, arrivalQuantilesH, filterLockableRows,
} from '../../js/flux-rope-validation.js';
import {
    WIDTH_MODEL_ID, PAGE_ODDS_MODELS, PAGE_ODDS, RESOLVE_AFTER_MS,
    pageOddsRows, cataloguedLockable, resolvePageOddsRow,
} from '../../js/flux-rope-page-odds.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const WATCHDOG_MS = 50_000;
const DAY = 86.4e6, H = 3600e3;
const SWPC = 'https://services.swpc.noaa.gov';
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = serverKey();
const CRON_SECRET = process.env.CRON_SECRET || '';
const ODDS_IDS = Object.values(PAGE_ODDS_MODELS);

function isAuthorized(req) {
    const hdr = req.headers?.authorization ?? '';
    if (CRON_SECRET && hdr === `Bearer ${CRON_SECRET}`) return true;
    return !!req.headers?.['x-vercel-cron'];
}

const sbHeaders = { apikey: SUPABASE_KEY, ...bearerFor(SUPABASE_KEY), 'Content-Type': 'application/json' };
const enc = encodeURIComponent;
const inList = (ids) => `in.(${ids.map(enc).join(',')})`;
const iso = (ms) => new Date(ms).toISOString();
const short = (e, n = 160) => String(e?.message || e).slice(0, n);

async function sbGet(path) {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${path}`, { timeoutMs: 10_000, headers: sbHeaders });
    if (!res.ok) throw new Error(`GET ${path.split('?')[0]} ${res.status}`);
    return res.json();
}
/** Every row, page by page (PostgREST caps a response at 1000). `path` carries its own order=. */
async function sbGetAll(path, { pageSize = 1000, maxRows = 10_000 } = {}) {
    const out = [];
    for (let offset = 0; offset < maxRows; offset += pageSize) {
        const page = await sbGet(`${path}&limit=${pageSize}&offset=${offset}`);
        out.push(...page);
        if (page.length < pageSize) break;
    }
    return out;
}
async function sbWrite(method, path, body, prefer = 'return=minimal') {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${path}`, {
        method, timeoutMs: 10_000, headers: { ...sbHeaders, Prefer: prefer }, body: JSON.stringify(body),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`${method} ${path.split('?')[0]} ${res.status}: ${text.slice(0, 160)}`);
    }
}

/** Ids of ledger events that already have L1 truth (arrived or ruled out). */
async function resolvedIds(eventIds) {
    if (!eventIds.length) return new Set();
    const rows = await sbGet(`cme_l1_observations?event_id=${inList(eventIds)}&select=event_id`);
    return new Set(rows.map((r) => r.event_id));
}

async function lockWidthShadow(fc, flares, nowMs, trainSeed) {
    if (fc.idle) return { idle: fc.reason, locked: 0 };
    const eff = fc.preset.ropes.map((_, i) => ({
        wEffKms: fc.kernel.ropeWEffKms(i), gammaEffPerKm: fc.kernel.ropeGammaEff(i),
    }));
    const rows = fluxRopeForecastRows({
        eventIdFor: (id) => rtEventId(id),
        cmes: fc.cmes, ropes: fc.preset.ropes, eff,
        sigV0Kms: fc.preset.spreads?.sigV0Kms ?? 100,
        launchMs: fc.launchMs, seed: trainSeed(fc.cmes), summary: fc.summary,
        arrivalQH: arrivalQuantilesH(fc.prior.arrivalH),
        sigmaNt: fc.sigmaNt, sheathDeltaNt: fc.sheathDeltaNt,
        noiseSigmaNt: fc.noise?.ok ? fc.noise.sigmaNt : null,
        flares, modelId: WIDTH_MODEL_ID,
    });
    if (!rows.length) return { locked: 0 };
    const ids = rows.map((r) => r.event_id);
    const [existing, seen, registered] = await Promise.all([
        sbGet(`cme_arrival_forecasts?event_id=${inList(ids)}&model_id=eq.${WIDTH_MODEL_ID}` +
            '&select=event_id,predicted_arrival_utc&order=issued_at.desc'),
        resolvedIds(ids),
        sbGet(`cme_events?event_id=${inList(ids)}&select=event_id`),
    ]);
    // cme_arrival_forecasts.event_id REFERENCES cme_events (measured on
    // production 2026-12-25). The events are registered by validation-rerun
    // 20 min earlier; a CME NASA catalogued in between, or a day that run
    // failed, has no row yet — it is left for tomorrow and COUNTED, because
    // one unregistered event would otherwise fail the whole insert.
    const known = new Set(registered.map((r) => r.event_id));
    const latest = new Map();
    for (const r of existing) if (!latest.has(r.event_id)) latest.set(r.event_id, Date.parse(r.predicted_arrival_utc));
    // The SAME honesty guards as flux-rope-v1: no postdictions, nothing for
    // an event whose shock is already on the record.
    const guard = filterLockableRows(rows, { nowMs, resolvedEventIds: seen });
    const lockable = guard.rows.filter((r) => known.has(r.event_id));
    const toInsert = lockable.filter((r) =>
        needsNewIssue(latest.get(r.event_id) ?? null, Date.parse(r.predicted_arrival_utc)));
    if (toInsert.length) await sbWrite('POST', 'cme_arrival_forecasts', toInsert);
    return { locked: toInsert.length, dropped: guard.dropped, ropes: rows.length,
        unregistered: guard.rows.length - lockable.length };
}

async function resolvePending(nowMs) {
    const out = { resolved: 0, pending: 0 };
    const cutoff = iso(nowMs - RESOLVE_AFTER_MS);
    const pending = await sbGet(`cme_outlook_issues?model_id=${inList(ODDS_IDS)}&resolved_at=is.null` +
        `&issued_at=lte.${enc(cutoff)}&issued_at=gte.${enc(iso(nowMs - 60 * DAY))}` +
        '&select=id,model_id,issued_at,inputs&order=issued_at.asc&limit=300');
    if (!pending.length) return out;
    const issued = pending.map((r) => Date.parse(r.issued_at));
    // Every ledger event that could matter: launched from a week before the
    // oldest issue (train members) to the end of the newest launch window.
    const t0 = iso(Math.min(...issued) - 8 * DAY);
    const t1 = iso(Math.max(...issued) + PAGE_ODDS.horizonH * H);
    const evs = await sbGetAll(`cme_events?launch_time_utc=gte.${enc(t0)}&launch_time_utc=lte.${enc(t1)}` +
        '&select=event_id,launch_time_utc&order=launch_time_utc.asc');
    const ids = evs.map((e) => e.event_id);
    const obs = ids.length ? await sbGetAll(`cme_l1_observations?event_id=${inList(ids)}` +
        '&select=event_id,arrived,shock_arrival_utc,observed_bz_min_nt&order=event_id.asc') : [];
    const obsById = new Map(obs.map((o) => [o.event_id, o]));
    const events = evs.map((e) => {
        const o = obsById.get(e.event_id);
        return {
            eventId: e.event_id, launchMs: Date.parse(e.launch_time_utc),
            arrived: o ? o.arrived === true : null,
            shockMs: o?.shock_arrival_utc ? Date.parse(o.shock_arrival_utc) : NaN,
            minBzNt: Number.isFinite(o?.observed_bz_min_nt) ? o.observed_bz_min_nt : null,
        };
    });
    for (const row of pending) {
        const r = resolvePageOddsRow({ row, events, nowMs });
        if (r.status === 'resolved') {
            await sbWrite('PATCH', `cme_outlook_issues?id=eq.${row.id}`, {
                obs_arrival: r.obsArrival, obs_geo: r.obsGeo,
                resolved_at: iso(nowMs), resolve_note: r.note ?? null,
            });
            out.resolved++;
        } else {
            out.pending++;
            if (r.note !== 'too-early') {
                await sbWrite('PATCH', `cme_outlook_issues?id=eq.${row.id}`, { resolve_note: r.note });
            }
        }
    }
    return out;
}

async function run(req) {
    const started = Date.now();
    if (!isAuthorized(req)) return { status: 401, body: { error: 'unauthorized' } };
    if (!SUPABASE_URL || !SUPABASE_KEY) return { status: 503, body: { ok: false, reason: 'supabase_not_configured' } };
    const nowMs = Date.now();
    const body = { ok: true, width: { reason: 'not_run' }, odds: { reason: 'not_run' }, resolve: { reason: 'not_run' } };

    // Resolution first: it needs only Supabase, and must not wait on NASA.
    try { body.resolve = await resolvePending(nowMs); }
    catch (e) { body.resolve = { reason: `resolve_failed: ${short(e)}` }; }

    const [{ computeFluxRopeForecast, trainSeed }, live, EF, { loadFluxRopeKernel }] = await Promise.all([
        import('../../js/flux-rope-forecast.js'),
        import('../../js/flux-rope-live.js'),
        import('../../js/eruption-forecast.js'),
        import('../../js/flux-rope-kernel.js'),
    ]);
    const getJson = async (url, timeoutMs) => {
        const r = await fetchWithTimeout(url, { timeoutMs, headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
    };
    const [donki, rtsw, regions, wasm] = await Promise.all([
        fetchDonkiCatalog(nowMs - 8 * DAY, nowMs).catch((e) => ({ error: short(e) })),
        Promise.all([getJson(`${SWPC}/json/rtsw/rtsw_mag_1m.json`, 12_000), getJson(`${SWPC}/json/rtsw/rtsw_wind_1m.json`, 12_000)])
            .then(([mag, wind]) => live.rtswDriver(mag, wind)).catch(() => null),   // prior-only is honest
        getJson(`${SWPC}/json/solar_regions.json`, 8_000)
            .then((raw) => normalizeSolarRegions(raw).regions).catch((e) => ({ error: short(e) })),
        readFile(new URL('../../js/flux-rope-wasm/flux_rope_core.wasm', import.meta.url)),
    ]);
    body.donki = donki.error ? `failed: ${donki.error}` : donki.sources;

    let wSum = 0, wN = 0;
    for (const s of rtsw?.samples ?? []) if (Number.isFinite(s.v)) { wSum += s.v; wN++; }
    const ambientWKms = wN ? Math.round(wSum / wN) : 400;

    // ── The CMEs in flight ───────────────────────────────────────────────
    let catalogued = { reason: 'catalogue-down' };
    if (donki.error) {
        body.width = { reason: 'catalogue-down' };
    } else {
        const cmes = donki.rows.map((c) => ({
            id: c.id, timeIso: iso(c.launchMs), speedKms: c.speed, latDeg: c.lat, lonDeg: c.lon,
            halfAngleDeg: Number.isFinite(c.half) ? c.half : 30,
            earthDirected: Number.isFinite(c.half) && Math.hypot(c.lat, c.lon) <= c.half,
        }));
        try {
            const fc = await computeFluxRopeForecast({
                sources: { cmes, rtsw, wasm, flares: donki.flares }, nowMs, axisFromWidth: true,
            });
            try { body.width = await lockWidthShadow(fc, donki.flares, nowMs, trainSeed); }
            catch (e) { body.width = { reason: `width_failed: ${short(e)}` }; }
            if (!fc.idle) {
                catalogued = {
                    basis: 'earth-train', pHit: fc.summary.pHit, p10: fc.summary.p10, p20: fc.summary.p20,
                    eventIds: fc.cmes.map((c) => rtEventId(c.id)), train: fc.cmes.map((c) => c.id),
                    assimilated: (fc.nObs ?? 0) > 0,
                };
            } else {
                // Nothing Earth-relevant: what the page then flies — every
                // CME in flight in any direction (never the provider's job).
                const kernel = await loadFluxRopeKernel(wasm);
                const sel = live.selectTrainCmes(cmes, { nowMs, maxRopes: kernel.maxRopes, scope: 'all' });
                if (!sel.length) {
                    catalogued = { basis: 'none-in-flight', pHit: 0, p10: 0, p20: 0, eventIds: [], train: [], assimilated: false };
                } else {
                    const o = EF.flyPredicted(kernel, sel, { ambientWKms, seed: trainSeed(sel), axisFromWidth: true });
                    catalogued = { basis: 'all-directions', ...o,
                        eventIds: sel.map((c) => rtEventId(c.id)), train: sel.map((c) => c.id), assimilated: false };
                }
            }
            const lockable = cataloguedLockable(catalogued.eventIds, await resolvedIds(catalogued.eventIds));
            if (!lockable.ok) catalogued = { reason: lockable.reason };
        } catch (e) {
            catalogued = { reason: `catalogued_failed: ${short(e)}` };
        }
    }

    // ── Eruptions not yet seen (the page's own plan / fly / combine). This
    //    half needs only the region feed: a DONKI outage does not stop it.
    let predicted = { reason: 'regions-down' };
    if (!regions.error) {
        try {
            const src = EF.eruptionSources(regions, nowMs);
            if (!src.ok) predicted = { reason: src.reason };
            else {
                const kernel = await loadFluxRopeKernel(wasm);
                const seed = EF.scenarioSeed(nowMs, 0);
                const plan = EF.planScenarioEnsemble(src.sources, {
                    nowMs, horizonH: PAGE_ODDS.horizonH, seed, maxRopes: kernel.maxRopes,
                });
                const flown = plan.flown.map((ev, i) =>
                    EF.flyPredicted(kernel, ev, { ambientWKms, seed: i + 1, axisFromWidth: true }));
                const exp = EF.expectedEruptions(src.sources, { nowMs, horizonH: PAGE_ODDS.horizonH });
                predicted = {
                    ...EF.combineScenarioOdds(plan, flown), seed,
                    expected: Number.isFinite(exp?.total) ? exp.total : null,
                    regions: src.sources.map((s) => ({ region: s.region, p_cme_24h: Math.round(s.pCme24 * 1e4) / 1e4 })),
                    carriedFromDay: src.carriedFromDay ?? null,
                };
            }
        } catch (e) {
            predicted = { reason: `predicted_failed: ${short(e)}` };
        }
    }

    const { rows, skipped } = pageOddsRows({ nowMs, catalogued, predicted, blend: EF.blendIndependent });
    try {
        if (rows.length) {
            // ignore-duplicates on the key: the day's FIRST issue is the record.
            await sbWrite('POST', 'cme_outlook_issues?on_conflict=model_id,issue_day,valid_day', rows,
                'resolution=ignore-duplicates,return=minimal');
        }
        body.odds = {
            issued: Object.fromEntries(rows.map((r) => [r.inputs.kind, [r.p_arrival, r.p_geo]])),
            skipped, basis: catalogued.basis ?? null,
        };
    } catch (e) {
        body.odds = { reason: `odds_insert_failed: ${short(e)}`, skipped };
    }
    body.dur_ms = Date.now() - started;
    // ONE structured line a run — the only trace a cron leaves.
    console.log('flux-rope-odds ' + JSON.stringify(body));
    return { status: 200, body };
}

export default async function handler(req, res) {
    let timer;
    const watchdog = new Promise((resolve) => {
        timer = setTimeout(() => resolve({
            status: 504, body: { ok: false, reason: 'worker_timeout', budget_ms: WATCHDOG_MS },
        }), WATCHDOG_MS);
    });
    try {
        const out = await Promise.race([run(req), watchdog]);
        res.status(out.status ?? 200).json(out.body ?? {});
    } catch (e) {
        console.error('flux-rope-odds:', short(e, 300));
        res.status(502).json({ ok: false, reason: short(e, 300) });
    } finally {
        clearTimeout(timer);
    }
}
